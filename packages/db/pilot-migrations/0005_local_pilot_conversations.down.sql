BEGIN;

DO $conversation_teardown$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
BEGIN
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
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
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot conversation teardown identity is unsafe';
  END IF;
END;
$conversation_teardown$;

LOCK TABLE
  local_pilot_households,
  local_pilot_turns,
  local_pilot_conversations,
  local_pilot_child_profile_revisions
IN ACCESS EXCLUSIVE MODE;

-- The owner remains subject to FORCE RLS. Disable it only in this transaction
-- so the downgrade guard sees all members and households.
ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_conversations NO FORCE ROW LEVEL SECURITY;

DO $conversation_downgrade_guard$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM local_pilot_conversations AS conversation
    LEFT JOIN local_pilot_turns AS turn
      ON turn.household_id = conversation.household_id
     AND turn.member_id = conversation.member_id
     AND turn.id = conversation.id
     AND turn.conversation_id = conversation.id
    WHERE conversation.provider_id <> 'legacy'
       OR conversation.provider_configuration_id IS NOT NULL
       OR conversation.model <> 'legacy'
       OR turn.id IS NULL
  ) OR EXISTS (
    SELECT 1
    FROM local_pilot_turns AS turn
    WHERE turn.conversation_id <> turn.id
       OR turn.reply_source <> 'legacy'
       OR turn.provider_metadata IS NOT NULL
       OR turn.provider_failure_code IS NOT NULL
       OR turn.feedback IS NOT NULL
       OR turn.feedback_reason IS NOT NULL
       OR turn.feedback_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot conversation teardown refuses non-legacy conversation data';
  END IF;
END;
$conversation_downgrade_guard$;

DO $restore_purge_function$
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
    'SELECT count(*) = 5',
    'SELECT count(*) = 4'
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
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
$restore_purge_function$;

DO $restore_turn_policy_and_grants$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  DROP POLICY local_pilot_turns_self_feedback ON local_pilot_turns;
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
            AND household.status = 'active'
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_turns.household_id
            AND member.id = local_pilot_turns.member_id
            AND member.status = 'active'
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'REVOKE INSERT(conversation_id, reply_source, provider_metadata, provider_failure_code) ON TABLE %1$I.local_pilot_turns FROM %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE UPDATE(feedback, feedback_reason, feedback_at) ON TABLE %1$I.local_pilot_turns FROM %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$restore_turn_policy_and_grants$;

DROP INDEX local_pilot_turns_conversation_created_idx;

ALTER TABLE local_pilot_turns
  DROP CONSTRAINT local_pilot_turns_conversation_fk,
  DROP CONSTRAINT local_pilot_turns_reply_source_check,
  DROP CONSTRAINT local_pilot_turns_legacy_singleton_check,
  DROP CONSTRAINT local_pilot_turns_provider_failure_code_check,
  DROP CONSTRAINT local_pilot_turns_provider_metadata_check,
  DROP CONSTRAINT local_pilot_turns_provenance_check,
  DROP CONSTRAINT local_pilot_turns_feedback_reason_check,
  DROP CONSTRAINT local_pilot_turns_feedback_check,
  DROP CONSTRAINT local_pilot_turns_feedback_time_check,
  DROP COLUMN conversation_id,
  DROP COLUMN reply_source,
  DROP COLUMN provider_metadata,
  DROP COLUMN provider_failure_code,
  DROP COLUMN feedback,
  DROP COLUMN feedback_reason,
  DROP COLUMN feedback_at;

ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY;
DROP TABLE local_pilot_conversations;

COMMIT;
