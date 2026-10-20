BEGIN;

DO $presentation_failure_code_teardown$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  turns_relation regclass;
  failure_constraint_definition text;
BEGIN
  turns_relation := CASE
    WHEN pilot_schema_name ~ '^[a-z][a-z0-9_]{0,62}$'
    THEN pg_catalog.to_regclass(
      pg_catalog.format('%I.local_pilot_turns', pilot_schema_name)
    )
    ELSE NULL
  END;
  IF turns_relation IS NOT NULL THEN
    SELECT pg_catalog.pg_get_constraintdef(constraint_row.oid, true)
    INTO failure_constraint_definition
    FROM pg_catalog.pg_constraint AS constraint_row
    WHERE constraint_row.conrelid = turns_relation
      AND constraint_row.conname = 'local_pilot_turns_provider_failure_code_check'
      AND constraint_row.contype = 'c';
  END IF;

  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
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
         '0008_local_pilot_asq3_reports.up.sql',
         '0009_local_pilot_asq3_guided_workflow.up.sql',
         '0010_local_pilot_structured_document_kinds.up.sql',
         '0011_local_pilot_asq3_report_deletion.up.sql',
         '0012_local_pilot_child_toys_and_books.up.sql',
         '0013_local_pilot_child_resource_owner_privileges.up.sql',
         '0014_local_pilot_health_exam_deletion.up.sql',
         '0015_local_pilot_presentation_failure_code.up.sql'
       ]::text[]
    OR turns_relation IS NULL
    OR failure_constraint_definition IS DISTINCT FROM
      'CHECK (provider_failure_code IS NULL OR (provider_failure_code = ANY (ARRAY[''authentication_failed''::text, ''rate_limited''::text, ''timeout''::text, ''configuration_invalid''::text, ''upstream_rejected''::text, ''invalid_output''::text, ''presentation_limit_exceeded''::text, ''upstream_unavailable''::text, ''intent_mismatch''::text, ''post_safety_rejected''::text])))'
  THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot presentation failure-code teardown identity is unsafe';
  END IF;
END;
$presentation_failure_code_teardown$;

LOCK TABLE local_pilot_turns IN ACCESS EXCLUSIVE MODE;

-- The table is FORCE RLS and the migrator is also its owner. Temporarily
-- disable FORCE inside this transaction so the evidence guard can actually
-- inspect every row; any later failure rolls this change back atomically.
ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY;

DO $presentation_failure_code_downgrade_guard$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM local_pilot_turns AS turn
    WHERE turn.provider_failure_code = 'presentation_limit_exceeded'
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot presentation failure-code downgrade refuses existing evidence';
  END IF;
END;
$presentation_failure_code_downgrade_guard$;

ALTER TABLE local_pilot_turns
  DROP CONSTRAINT local_pilot_turns_provider_failure_code_check,
  ADD CONSTRAINT local_pilot_turns_provider_failure_code_check
    CHECK (
      provider_failure_code IS NULL
      OR provider_failure_code IN (
        'authentication_failed', 'rate_limited', 'timeout', 'configuration_invalid',
        'upstream_rejected', 'invalid_output', 'upstream_unavailable',
        'intent_mismatch', 'post_safety_rejected'
      )
    );

ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY;

DO $restore_purge_ledger$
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
  function_definition := pg_catalog.replace(
    function_definition, 'SELECT count(*) = 15', 'SELECT count(*) = 14'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0014_local_pilot_health_exam_deletion.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0015_local_pilot_presentation_failure_code.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name, current_user
  );
END;
$restore_purge_ledger$;

COMMIT;
