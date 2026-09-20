BEGIN;

DO $asq3_contract$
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
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql',
         '0006_local_pilot_child_profile_lifecycle.up.sql',
         '0007_local_pilot_conversation_row_lock_privilege.up.sql'
       ]::text[]
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname = 'local_pilot_asq3_reports'
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot ASQ-3 report migration requires the exact prior contract';
  END IF;
END;
$asq3_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_login_proofs,
  local_pilot_turns,
  local_pilot_conversations,
  local_pilot_child_profile_revisions,
  local_pilot_deletion_requests,
  local_pilot_purge_receipts
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE local_pilot_asq3_reports (
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  id uuid NOT NULL
    CONSTRAINT local_pilot_asq3_reports_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  version integer NOT NULL
    CONSTRAINT local_pilot_asq3_reports_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  status text NOT NULL
    CONSTRAINT local_pilot_asq3_reports_status_check
    CHECK (status IN ('draft', 'confirmed', 'superseded')),
  report_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_asq3_reports_report_ciphertext_check
    CHECK (octet_length(report_ciphertext) BETWEEN 1 AND 32768),
  source_media_type text NOT NULL
    CONSTRAINT local_pilot_asq3_reports_source_media_type_check
    CHECK (source_media_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  source_byte_size integer NOT NULL
    CONSTRAINT local_pilot_asq3_reports_source_byte_size_check
    CHECK (source_byte_size BETWEEN 1 AND 8388608),
  source_fingerprint text NOT NULL
    CONSTRAINT local_pilot_asq3_reports_source_fingerprint_check
    CHECK (
      octet_length(source_fingerprint) BETWEEN 16 AND 256
      AND source_fingerprint !~ '[[:cntrl:]]'
    ),
  source_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_asq3_reports_source_ciphertext_check
    CHECK (
      octet_length(source_ciphertext) BETWEEN 43 AND 12582912
      AND substring(source_ciphertext FROM 1 FOR 5) = decode('5041535131', 'hex')
      AND get_byte(source_ciphertext, 5) BETWEEN 1 AND 16
    ),
  created_by_member_id uuid NOT NULL,
  confirmed_by_member_id uuid,
  retirement_reason text,
  retired_by_member_id uuid,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  confirmed_at timestamptz,
  retired_at timestamptz,
  CONSTRAINT local_pilot_asq3_reports_pkey PRIMARY KEY (household_id, id),
  CONSTRAINT local_pilot_asq3_reports_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_asq3_reports_confirmer_fk
    FOREIGN KEY (household_id, confirmed_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_asq3_reports_retired_by_fk
    FOREIGN KEY (household_id, retired_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_asq3_reports_confirmation_check
    CHECK (
      (status = 'draft' AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL)
      OR (status = 'confirmed' AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)
      OR (
        status = 'superseded'
        AND (
          (confirmed_by_member_id IS NULL AND confirmed_at IS NULL)
          OR (confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)
        )
      )
    ),
  CONSTRAINT local_pilot_asq3_reports_retirement_reason_check
    CHECK (
      retirement_reason IS NULL
      OR retirement_reason IN ('discarded_draft', 'deactivated_confirmed')
    ),
  CONSTRAINT local_pilot_asq3_reports_retirement_check
    CHECK (
      (
        status IN ('draft', 'confirmed')
        AND retirement_reason IS NULL
        AND retired_at IS NULL
        AND retired_by_member_id IS NULL
      )
      OR (
        status = 'superseded'
        AND retirement_reason = 'discarded_draft'
        AND retired_at IS NOT NULL
        AND retired_by_member_id IS NOT NULL
        AND confirmed_by_member_id IS NULL
        AND confirmed_at IS NULL
      )
      OR (
        status = 'superseded'
        AND retirement_reason = 'deactivated_confirmed'
        AND retired_at IS NOT NULL
        AND retired_by_member_id IS NOT NULL
        AND confirmed_by_member_id IS NOT NULL
        AND confirmed_at IS NOT NULL
      )
    ),
  CONSTRAINT local_pilot_asq3_reports_time_check
    CHECK (
      created_at <= updated_at
      AND (confirmed_at IS NULL OR (created_at <= confirmed_at AND confirmed_at <= updated_at))
      AND (retired_at IS NULL OR (created_at <= retired_at AND retired_at <= updated_at))
      AND (confirmed_at IS NULL OR retired_at IS NULL OR confirmed_at <= retired_at)
    )
);

CREATE INDEX local_pilot_asq3_reports_household_created_idx
  ON local_pilot_asq3_reports (household_id, created_at DESC, id DESC);

REVOKE ALL ON TABLE local_pilot_asq3_reports FROM PUBLIC;

CREATE FUNCTION pa_local_pilot_asq3_report_transition_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $transition_guard$
DECLARE
  actor_member_id uuid := pa_local_pilot_current_member_id();
  actor_is_wife boolean;
BEGIN
  IF NEW.household_id IS DISTINCT FROM OLD.household_id
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.report_ciphertext IS DISTINCT FROM OLD.report_ciphertext
    OR NEW.source_media_type IS DISTINCT FROM OLD.source_media_type
    OR NEW.source_byte_size IS DISTINCT FROM OLD.source_byte_size
    OR NEW.source_fingerprint IS DISTINCT FROM OLD.source_fingerprint
    OR NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext
    OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
  END IF;

  SELECT member.relationship = 'wife'
  INTO actor_is_wife
  FROM local_pilot_members AS member
  WHERE member.household_id = OLD.household_id
    AND member.id = actor_member_id
    AND member.status = 'active'
    AND member.revoked_at IS NULL;

  IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR actor_is_wife IS DISTINCT FROM true
      OR NEW.confirmed_by_member_id IS DISTINCT FROM actor_member_id
      OR NEW.confirmed_at IS NULL
      OR NEW.retirement_reason IS NOT NULL
      OR NEW.retired_at IS NOT NULL
      OR NEW.retired_by_member_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'superseded' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR NEW.confirmed_by_member_id IS NOT NULL
      OR NEW.confirmed_at IS NOT NULL
      OR NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'
      OR NEW.retired_at IS NULL
      OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR actor_is_wife IS DISTINCT FROM true
      OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
      OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
      OR NEW.retirement_reason IS DISTINCT FROM 'deactivated_confirmed'
      OR NEW.retired_at IS NULL
      OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
END;
$transition_guard$;

REVOKE ALL ON FUNCTION pa_local_pilot_asq3_report_transition_guard() FROM PUBLIC;

CREATE TRIGGER local_pilot_asq3_report_transition_guard
BEFORE UPDATE ON local_pilot_asq3_reports
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_asq3_report_transition_guard();

DO $asq3_policies$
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
      CREATE POLICY local_pilot_asq3_reports_household_select
      ON %1$I.local_pilot_asq3_reports
      FOR SELECT TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_asq3_reports.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_asq3_reports.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_asq3_reports_household_insert
      ON %1$I.local_pilot_asq3_reports
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND created_by_member_id = %1$I.pa_local_pilot_current_member_id()
        AND version = 1 AND status = 'draft'
        AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL
        AND retirement_reason IS NULL AND retired_at IS NULL AND retired_by_member_id IS NULL
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_asq3_reports.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_asq3_reports.household_id
            AND member.id = local_pilot_asq3_reports.created_by_member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_asq3_reports_draft_discard
      ON %1$I.local_pilot_asq3_reports
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'draft'
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_asq3_reports.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_asq3_reports.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'superseded'
        AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL
        AND retirement_reason = 'discarded_draft'
        AND retired_at IS NOT NULL
        AND retired_by_member_id = %1$I.pa_local_pilot_current_member_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_asq3_reports.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_asq3_reports.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_asq3_reports_wife_lifecycle
      ON %1$I.local_pilot_asq3_reports
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status IN ('draft', 'confirmed')
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_asq3_reports.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_asq3_reports.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.relationship = 'wife'
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_asq3_reports.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_asq3_reports.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.relationship = 'wife'
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND (
          (
            status = 'confirmed'
            AND confirmed_by_member_id = %1$I.pa_local_pilot_current_member_id()
            AND confirmed_at IS NOT NULL
            AND retirement_reason IS NULL AND retired_at IS NULL AND retired_by_member_id IS NULL
          )
          OR (
            status = 'superseded'
            AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL
            AND retirement_reason = 'deactivated_confirmed'
            AND retired_at IS NOT NULL
            AND retired_by_member_id = %1$I.pa_local_pilot_current_member_id()
          )
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_asq3_reports_purge_function_select ON %1$I.local_pilot_asq3_reports FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_asq3_reports_purge_function_delete ON %1$I.local_pilot_asq3_reports FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE %1$I.local_pilot_asq3_reports FROM %2$I, %3$I, %4$I',
    pilot_schema_name, runtime_role_name, issuer_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE %1$I.local_pilot_asq3_reports TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id, id, version, status, report_ciphertext, source_media_type, source_byte_size, source_fingerprint, source_ciphertext, created_by_member_id) ON TABLE %1$I.local_pilot_asq3_reports TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT UPDATE(version, status, confirmed_by_member_id, retirement_reason, retired_by_member_id, updated_at, confirmed_at, retired_at) ON TABLE %1$I.local_pilot_asq3_reports TO %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$asq3_policies$;

ALTER TABLE local_pilot_asq3_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_asq3_reports FORCE ROW LEVEL SECURITY;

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
    pilot_schema_name, current_user
  );
  SELECT pg_catalog.pg_get_functiondef(function_oid) INTO function_definition;

  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, 'SELECT count(*) = 7', 'SELECT count(*) = 8');
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0007_local_pilot_conversation_row_lock_privilege.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0008_local_pilot_asq3_reports.up.sql'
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
          SELECT 1 FROM %1$I.local_pilot_conversations AS conversation
          WHERE conversation.household_id <> p_household_id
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
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id <> p_household_id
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
        DELETE FROM %1$I.local_pilot_conversations AS conversation
        WHERE conversation.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_profile_revisions AS profile
        WHERE profile.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := old_fragment || pg_catalog.format(
    $$
        DELETE FROM %I.local_pilot_asq3_reports AS asq3_report
        WHERE asq3_report.household_id = p_household_id;$$,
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
          SELECT 1 FROM %1$I.local_pilot_conversations AS conversation
          WHERE conversation.household_id = p_household_id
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
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id = p_household_id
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
    pilot_schema_name, current_user
  );
END;
$extend_purge_function$;

COMMIT;
