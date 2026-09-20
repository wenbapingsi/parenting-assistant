BEGIN;

DO $conversation_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
BEGIN
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR issuer_role_name IS NULL
    OR issuer_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR maintenance_role_name IS NULL
    OR maintenance_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[]
    OR current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR (SELECT namespace.nspowner
        FROM pg_catalog.pg_namespace AS namespace
        WHERE namespace.nspname = pilot_schema_name)
       <> current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(migration.name ORDER BY migration.name)
        FROM schema_migrations AS migration)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql',
         '0003_local_pilot_purge_restore.up.sql',
         '0004_local_pilot_child_profiles.up.sql'
       ]::text[]
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname = 'local_pilot_conversations'
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute AS attribute
      JOIN pg_catalog.pg_class AS relation ON relation.oid = attribute.attrelid
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname = 'local_pilot_turns'
        AND attribute.attname IN (
          'conversation_id', 'reply_source', 'provider_metadata',
          'provider_failure_code', 'feedback', 'feedback_reason', 'feedback_at'
        )
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot conversation migration requires the exact prior contract';
  END IF;
END;
$conversation_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_login_proofs,
  local_pilot_turns,
  local_pilot_deletion_requests,
  local_pilot_purge_receipts,
  local_pilot_child_profile_revisions
IN SHARE ROW EXCLUSIVE MODE;

-- The schema owner is subject to FORCE RLS. Disable it only inside this
-- transaction so every V4 turn is visible to the lossless backfill. Any
-- failure rolls this setting back with the migration.
ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY;

CREATE TABLE local_pilot_conversations (
  id uuid PRIMARY KEY
    CONSTRAINT local_pilot_conversations_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  household_id uuid NOT NULL,
  member_id uuid NOT NULL,
  visibility text NOT NULL DEFAULT 'member_private'
    CONSTRAINT local_pilot_conversations_visibility_check
    CHECK (visibility = 'member_private'),
  provider_id text NOT NULL
    CONSTRAINT local_pilot_conversations_provider_id_check
    CHECK (provider_id IN ('openai', 'minimax', 'qwen', 'glm', 'kimi', 'legacy')),
  provider_configuration_id uuid,
  model text NOT NULL
    CONSTRAINT local_pilot_conversations_model_check
    CHECK (
      octet_length(model) BETWEEN 1 AND 255
      AND model !~ '[[:cntrl:]]'
    ),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_conversations_member_id_unique
    UNIQUE (household_id, member_id, id),
  CONSTRAINT local_pilot_conversations_member_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_conversations_binding_check
    CHECK (
      (
        provider_id = 'legacy'
        AND provider_configuration_id IS NULL
        AND model = 'legacy'
      )
      OR (
        provider_id IN ('openai', 'minimax', 'qwen', 'glm', 'kimi')
        AND provider_configuration_id IS NOT NULL
        AND model <> 'legacy'
      )
    )
);

CREATE INDEX local_pilot_conversations_member_created_idx
  ON local_pilot_conversations (household_id, member_id, created_at DESC, id DESC);

-- Every V4 turn is retained byte-for-byte and receives one isolated legacy
-- conversation. A legacy binding is never eligible for provider context.
INSERT INTO local_pilot_conversations
  (id, household_id, member_id, provider_id, provider_configuration_id, model, created_at)
SELECT turn.id, turn.household_id, turn.member_id, 'legacy', NULL, 'legacy', turn.created_at
FROM local_pilot_turns AS turn;

ALTER TABLE local_pilot_turns
  ADD COLUMN conversation_id uuid,
  ADD COLUMN reply_source text,
  ADD COLUMN provider_metadata jsonb,
  ADD COLUMN provider_failure_code text,
  ADD COLUMN feedback text,
  ADD COLUMN feedback_reason text,
  ADD COLUMN feedback_at timestamptz;

UPDATE local_pilot_turns
SET conversation_id = id,
    reply_source = 'legacy';

ALTER TABLE local_pilot_turns
  ALTER COLUMN conversation_id SET NOT NULL,
  ALTER COLUMN reply_source SET NOT NULL,
  ADD CONSTRAINT local_pilot_turns_conversation_fk
    FOREIGN KEY (household_id, member_id, conversation_id)
    REFERENCES local_pilot_conversations (household_id, member_id, id)
    ON DELETE CASCADE,
  ADD CONSTRAINT local_pilot_turns_reply_source_check
    CHECK (reply_source IN (
      'legacy', 'local_safety', 'local_policy', 'provider', 'provider_fallback'
    )),
  ADD CONSTRAINT local_pilot_turns_legacy_singleton_check
    CHECK (reply_source <> 'legacy' OR conversation_id = id),
  ADD CONSTRAINT local_pilot_turns_provider_failure_code_check
    CHECK (
      provider_failure_code IS NULL
      OR provider_failure_code IN (
        'authentication_failed', 'rate_limited', 'timeout', 'configuration_invalid',
        'upstream_rejected', 'invalid_output', 'upstream_unavailable',
        'intent_mismatch', 'post_safety_rejected'
      )
    ),
  ADD CONSTRAINT local_pilot_turns_provider_metadata_check
    CHECK (
      provider_metadata IS NULL
      OR (
        pg_catalog.jsonb_typeof(provider_metadata) = 'object'
        AND pg_catalog.octet_length(provider_metadata::text) BETWEEN 2 AND 4096
        AND provider_metadata ?& ARRAY[
          'provider', 'model', 'version', 'region', 'retention',
          'latencyMs', 'correlationId'
        ]
        AND provider_metadata - ARRAY[
          'provider', 'model', 'version', 'region', 'retention',
          'latencyMs', 'inputUnits', 'outputUnits', 'correlationId',
          'upstreamRequestId'
        ] = '{}'::jsonb
        AND pg_catalog.jsonb_typeof(provider_metadata -> 'provider') = 'string'
        AND pg_catalog.octet_length(provider_metadata ->> 'provider') BETWEEN 1 AND 64
        AND pg_catalog.jsonb_typeof(provider_metadata -> 'model') = 'string'
        AND pg_catalog.octet_length(provider_metadata ->> 'model') BETWEEN 1 AND 255
        AND pg_catalog.jsonb_typeof(provider_metadata -> 'version') = 'string'
        AND pg_catalog.octet_length(provider_metadata ->> 'version') BETWEEN 1 AND 255
        AND pg_catalog.jsonb_typeof(provider_metadata -> 'region') = 'string'
        AND pg_catalog.octet_length(provider_metadata ->> 'region') BETWEEN 1 AND 64
        AND pg_catalog.jsonb_typeof(provider_metadata -> 'retention') = 'string'
        AND pg_catalog.octet_length(provider_metadata ->> 'retention') BETWEEN 1 AND 64
        AND pg_catalog.jsonb_typeof(provider_metadata -> 'latencyMs') = 'number'
        AND (provider_metadata ->> 'latencyMs') ~ '^(0|[1-9][0-9]{0,9})$'
        AND (provider_metadata ->> 'latencyMs')::bigint <= 2147483647
        AND pg_catalog.jsonb_typeof(provider_metadata -> 'correlationId') = 'string'
        AND (provider_metadata ->> 'correlationId') ~
          '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (
          NOT provider_metadata ? 'inputUnits'
          OR (
            pg_catalog.jsonb_typeof(provider_metadata -> 'inputUnits') = 'number'
            AND (provider_metadata ->> 'inputUnits') ~ '^(0|[1-9][0-9]{0,9})$'
            AND (provider_metadata ->> 'inputUnits')::bigint <= 2147483647
          )
        )
        AND (
          NOT provider_metadata ? 'outputUnits'
          OR (
            pg_catalog.jsonb_typeof(provider_metadata -> 'outputUnits') = 'number'
            AND (provider_metadata ->> 'outputUnits') ~ '^(0|[1-9][0-9]{0,9})$'
            AND (provider_metadata ->> 'outputUnits')::bigint <= 2147483647
          )
        )
        AND (
          NOT provider_metadata ? 'upstreamRequestId'
          OR (
            pg_catalog.jsonb_typeof(provider_metadata -> 'upstreamRequestId') = 'string'
            AND pg_catalog.octet_length(provider_metadata ->> 'upstreamRequestId') BETWEEN 1 AND 255
            AND (provider_metadata ->> 'upstreamRequestId') !~ '[[:cntrl:]]'
          )
        )
      )
    ),
  ADD CONSTRAINT local_pilot_turns_provenance_check
    CHECK (
      (
        reply_source IN ('legacy', 'local_safety', 'local_policy')
        AND provider_metadata IS NULL
        AND provider_failure_code IS NULL
      )
      OR (
        reply_source = 'provider'
        AND provider_metadata IS NOT NULL
        AND provider_failure_code IS NULL
      )
      OR (
        reply_source = 'provider_fallback'
        AND provider_metadata IS NULL
        AND provider_failure_code IS NOT NULL
      )
    ),
  ADD CONSTRAINT local_pilot_turns_feedback_reason_check
    CHECK (
      feedback_reason IS NULL
      OR feedback_reason IN (
        'incorrect', 'not_relevant', 'unclear', 'too_generic', 'unsafe', 'other'
      )
    ),
  ADD CONSTRAINT local_pilot_turns_feedback_check
    CHECK (
      (feedback IS NULL AND feedback_reason IS NULL AND feedback_at IS NULL)
      OR (
        feedback IS NOT NULL
        AND feedback = 'helpful'
        AND feedback_reason IS NULL
        AND feedback_at IS NOT NULL
      )
      OR (
        feedback IS NOT NULL
        AND feedback = 'not_helpful'
        AND feedback_at IS NOT NULL
        AND (
          feedback_reason IS NULL
          OR feedback_reason IN (
            'incorrect', 'not_relevant', 'unclear', 'too_generic', 'unsafe', 'other'
          )
        )
      )
    ),
  ADD CONSTRAINT local_pilot_turns_feedback_time_check
    CHECK (feedback_at IS NULL OR created_at <= feedback_at);

CREATE INDEX local_pilot_turns_conversation_created_idx
  ON local_pilot_turns
  (household_id, member_id, conversation_id, created_at, id);

ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE local_pilot_conversations FROM PUBLIC;

DO $conversation_policies$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  migration_role_name text := current_user;
BEGIN
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_conversations_self_select
      ON %1$I.local_pilot_conversations
      FOR SELECT TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_conversations.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_conversations.household_id
            AND member.id = local_pilot_conversations.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_conversations_self_insert
      ON %1$I.local_pilot_conversations
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND (
          (
            provider_id = 'legacy'
            AND provider_configuration_id IS NULL
            AND model = 'legacy'
          )
          OR (
            provider_id IN ('openai', 'minimax', 'qwen', 'glm', 'kimi')
            AND provider_configuration_id IS NOT NULL
            AND model <> 'legacy'
          )
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_conversations.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_conversations.household_id
            AND member.id = local_pilot_conversations.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_conversations_self_delete
      ON %1$I.local_pilot_conversations
      FOR DELETE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_conversations.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_conversations.household_id
            AND member.id = local_pilot_conversations.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_conversations_purge_function_select ON %1$I.local_pilot_conversations FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_conversations_purge_function_delete ON %1$I.local_pilot_conversations FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );

  DROP POLICY local_pilot_turns_self_insert ON local_pilot_turns;
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_turns_self_insert
      ON %1$I.local_pilot_turns
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_turns.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_turns.household_id
            AND member.id = local_pilot_turns.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_conversations AS conversation
          WHERE conversation.household_id = local_pilot_turns.household_id
            AND conversation.member_id = local_pilot_turns.member_id
            AND conversation.id = local_pilot_turns.conversation_id
            AND (
              (
                conversation.provider_id = 'legacy'
                AND reply_source = 'legacy'
                AND local_pilot_turns.id = conversation.id
              )
              OR (
                conversation.provider_id <> 'legacy'
                AND reply_source <> 'legacy'
                AND (
                  provider_metadata IS NULL
                  OR (
                    provider_metadata ->> 'provider' = conversation.provider_id
                    AND provider_metadata ->> 'model' = conversation.model
                  )
                )
              )
            )
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_turns_self_feedback
      ON %1$I.local_pilot_turns
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_turns.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_turns.household_id
            AND member.id = local_pilot_turns.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_conversations AS conversation
          WHERE conversation.household_id = local_pilot_turns.household_id
            AND conversation.member_id = local_pilot_turns.member_id
            AND conversation.id = local_pilot_turns.conversation_id
            AND conversation.provider_id <> 'legacy'
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_turns.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_turns.household_id
            AND member.id = local_pilot_turns.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_conversations AS conversation
          WHERE conversation.household_id = local_pilot_turns.household_id
            AND conversation.member_id = local_pilot_turns.member_id
            AND conversation.id = local_pilot_turns.conversation_id
            AND conversation.provider_id <> 'legacy'
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE %1$I.local_pilot_conversations FROM %2$I, %3$I, %4$I',
    pilot_schema_name, runtime_role_name, issuer_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, DELETE ON TABLE %1$I.local_pilot_conversations TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(id, household_id, member_id, provider_id, provider_configuration_id, model) ON TABLE %1$I.local_pilot_conversations TO %2$I',
    pilot_schema_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'REVOKE INSERT ON TABLE %1$I.local_pilot_turns FROM %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(id, household_id, member_id, request_fingerprint, request_ciphertext, reply_ciphertext, conversation_id, reply_source, provider_metadata, provider_failure_code) ON TABLE %1$I.local_pilot_turns TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT UPDATE(feedback, feedback_reason, feedback_at) ON TABLE %1$I.local_pilot_turns TO %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$conversation_policies$;

ALTER TABLE local_pilot_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_conversations FORCE ROW LEVEL SECURITY;

DO $extend_purge_function$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  function_oid regprocedure;
  function_definition text;
  previous_definition text;
  old_fragment text;
  new_fragment text;
BEGIN
  function_oid := (
    pg_catalog.quote_ident(pilot_schema_name) ||
    '.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'
  )::regprocedure;
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) TO %I',
    pilot_schema_name,
    current_user
  );
  SELECT pg_catalog.pg_get_functiondef(function_oid) INTO function_definition;

  previous_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    'SELECT count(*) = 4',
    'SELECT count(*) = 5'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0004_local_pilot_child_profiles.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0005_local_pilot_conversations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_profile_revisions AS profile
          WHERE profile.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_conversations AS conversation
          WHERE conversation.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_profile_revisions AS profile
          WHERE profile.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge coordinate source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$DELETE FROM %1$I.local_pilot_turns AS turn
        WHERE turn.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_profile_revisions AS profile
        WHERE profile.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$DELETE FROM %1$I.local_pilot_turns AS turn
        WHERE turn.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_conversations AS conversation
        WHERE conversation.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_profile_revisions AS profile
        WHERE profile.household_id = p_household_id;$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge delete source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_profile_revisions AS profile
          WHERE profile.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_conversations AS conversation
          WHERE conversation.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_profile_revisions AS profile
          WHERE profile.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge completion source drift';
  END IF;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name,
    current_user
  );
END;
$extend_purge_function$;

COMMIT;
