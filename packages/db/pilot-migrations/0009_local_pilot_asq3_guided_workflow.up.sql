BEGIN;

DO $asq3_guided_workflow_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  report_relation regclass;
BEGIN
  report_relation := CASE
    WHEN pilot_schema_name ~ '^[a-z][a-z0-9_]{0,62}$'
    THEN pg_catalog.to_regclass(
      pg_catalog.format('%I.local_pilot_asq3_reports', pilot_schema_name)
    )
    ELSE NULL
  END;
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
         '0007_local_pilot_conversation_row_lock_privilege.up.sql',
         '0008_local_pilot_asq3_reports.up.sql'
       ]::text[]
    OR report_relation IS NULL
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy AS policy
      WHERE policy.polrelid = report_relation
        AND policy.polname = 'local_pilot_asq3_reports_draft_edit'
    )
    OR NOT pg_catalog.has_table_privilege(runtime_role_name, report_relation, 'SELECT')
    OR pg_catalog.has_table_privilege(runtime_role_name, report_relation, 'DELETE')
    OR pg_catalog.has_column_privilege(
      runtime_role_name, report_relation, 'report_ciphertext', 'UPDATE'
    )
    OR pg_catalog.has_column_privilege(
      runtime_role_name, report_relation, 'source_media_type', 'UPDATE'
    )
    OR pg_catalog.has_column_privilege(
      runtime_role_name, report_relation, 'source_byte_size', 'UPDATE'
    )
    OR pg_catalog.has_column_privilege(
      runtime_role_name, report_relation, 'source_fingerprint', 'UPDATE'
    )
    OR pg_catalog.has_column_privilege(
      runtime_role_name, report_relation, 'source_ciphertext', 'UPDATE'
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot ASQ-3 guided workflow migration requires the exact prior contract';
  END IF;
END;
$asq3_guided_workflow_contract$;

LOCK TABLE local_pilot_asq3_reports IN ACCESS EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION pa_local_pilot_asq3_report_transition_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $transition_guard$
DECLARE
  actor_member_id uuid := pa_local_pilot_current_member_id();
  actor_is_wife boolean;
  payload_changed boolean :=
    NEW.report_ciphertext IS DISTINCT FROM OLD.report_ciphertext
    OR NEW.source_media_type IS DISTINCT FROM OLD.source_media_type
    OR NEW.source_byte_size IS DISTINCT FROM OLD.source_byte_size
    OR NEW.source_fingerprint IS DISTINCT FROM OLD.source_fingerprint
    OR NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext;
BEGIN
  IF NEW.household_id IS DISTINCT FROM OLD.household_id
    OR NEW.id IS DISTINCT FROM OLD.id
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

  IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR NEW.confirmed_by_member_id IS NOT NULL
      OR NEW.confirmed_at IS NOT NULL
      OR NEW.retirement_reason IS NOT NULL
      OR NEW.retired_at IS NOT NULL
      OR NEW.retired_by_member_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
    END IF;
    RETURN NEW;
  END IF;

  IF payload_changed THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
  END IF;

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

DO $allow_asq3_draft_edit$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_asq3_reports_draft_edit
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
        AND status = 'draft'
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
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT UPDATE(report_ciphertext, source_media_type, source_byte_size, source_fingerprint, source_ciphertext) ON TABLE %1$I.local_pilot_asq3_reports TO %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$allow_asq3_draft_edit$;

DO $extend_purge_ledger$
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
  function_definition := pg_catalog.replace(function_definition, 'SELECT count(*) = 8', 'SELECT count(*) = 9');
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0008_local_pilot_asq3_reports.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0009_local_pilot_asq3_guided_workflow.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name, current_user
  );
END;
$extend_purge_ledger$;

COMMIT;
