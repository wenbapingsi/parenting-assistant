BEGIN;

DO $asq3_teardown$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  report_relation regclass;
BEGIN
  report_relation := CASE
    WHEN pilot_schema_name ~ '^[a-z][a-z0-9_]{0,62}$'
    THEN pg_catalog.to_regclass(pg_catalog.format('%I.local_pilot_asq3_reports', pilot_schema_name))
    ELSE NULL
  END;
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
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
    OR NOT pg_catalog.has_table_privilege(runtime_role_name, report_relation, 'SELECT')
    OR pg_catalog.has_table_privilege(runtime_role_name, report_relation, 'DELETE') THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot ASQ-3 report teardown identity is unsafe';
  END IF;
END;
$asq3_teardown$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_asq3_reports
IN ACCESS EXCLUSIVE MODE;

ALTER TABLE local_pilot_asq3_reports NO FORCE ROW LEVEL SECURITY;

DO $asq3_downgrade_guard$
BEGIN
  IF EXISTS (SELECT 1 FROM local_pilot_asq3_reports) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot ASQ-3 report teardown refuses retained report data';
  END IF;
END;
$asq3_downgrade_guard$;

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
    pilot_schema_name, current_user
  );
  SELECT pg_catalog.pg_get_functiondef(function_oid) INTO function_definition;

  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, 'SELECT count(*) = 8', 'SELECT count(*) = 7');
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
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
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge completion source drift';
  END IF;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name, current_user
  );
END;
$restore_purge_function$;

DROP TRIGGER local_pilot_asq3_report_transition_guard ON local_pilot_asq3_reports;
DROP FUNCTION pa_local_pilot_asq3_report_transition_guard();
DROP TABLE local_pilot_asq3_reports;

COMMIT;
