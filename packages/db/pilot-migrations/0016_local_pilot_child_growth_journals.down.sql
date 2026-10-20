BEGIN;

DO $child_growth_journals_teardown$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  journal_relation regclass;
BEGIN
  journal_relation := CASE
    WHEN pilot_schema_name ~ '^[a-z][a-z0-9_]{0,62}$'
    THEN pg_catalog.to_regclass(
      pg_catalog.format('%I.local_pilot_child_growth_journals', pilot_schema_name)
    )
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
         '0008_local_pilot_asq3_reports.up.sql',
         '0009_local_pilot_asq3_guided_workflow.up.sql',
         '0010_local_pilot_structured_document_kinds.up.sql',
         '0011_local_pilot_asq3_report_deletion.up.sql',
         '0012_local_pilot_child_toys_and_books.up.sql',
         '0013_local_pilot_child_resource_owner_privileges.up.sql',
         '0014_local_pilot_health_exam_deletion.up.sql',
         '0015_local_pilot_presentation_failure_code.up.sql',
         '0016_local_pilot_child_growth_journals.up.sql'
       ]::text[]
    OR journal_relation IS NULL
    OR (SELECT relation.relkind
        FROM pg_catalog.pg_class AS relation
        WHERE relation.oid = journal_relation) <> 'r'
    OR (SELECT relation.relowner
        FROM pg_catalog.pg_class AS relation
        WHERE relation.oid = journal_relation)
       <> current_user::pg_catalog.regrole
    OR (SELECT relation.relrowsecurity IS NOT TRUE
               OR relation.relforcerowsecurity IS NOT TRUE
        FROM pg_catalog.pg_class AS relation
        WHERE relation.oid = journal_relation)
    OR NOT pg_catalog.has_table_privilege(runtime_role_name, journal_relation, 'SELECT')
    OR NOT pg_catalog.has_table_privilege(runtime_role_name, journal_relation, 'DELETE')
    OR NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_trigger AS trigger_row
      WHERE trigger_row.tgrelid = journal_relation
        AND trigger_row.tgname = 'local_pilot_child_growth_journal_transition_guard'
        AND NOT trigger_row.tgisinternal
    )
    OR (SELECT count(*)
        FROM pg_catalog.pg_policy AS policy
        WHERE policy.polrelid = journal_relation
          AND policy.polname IN (
            'local_pilot_child_growth_journals_runtime_select',
            'local_pilot_child_growth_journals_runtime_insert',
            'local_pilot_child_growth_journals_runtime_update',
            'local_pilot_child_growth_journals_runtime_delete',
            'local_pilot_child_growth_journals_purge_function_select',
            'local_pilot_child_growth_journals_purge_function_delete'
          )) <> 6 THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child growth-journal teardown identity is unsafe';
  END IF;
END;
$child_growth_journals_teardown$;

LOCK TABLE local_pilot_child_growth_journals IN ACCESS EXCLUSIVE MODE;

-- The table is FORCE RLS and the migrator is also its owner. Disable FORCE
-- only inside this transaction so retained evidence cannot be hidden from the
-- downgrade guard. Any later failure restores FORCE atomically.
ALTER TABLE local_pilot_child_growth_journals NO FORCE ROW LEVEL SECURITY;

DO $child_growth_journals_empty$
BEGIN
  IF EXISTS (SELECT 1 FROM local_pilot_child_growth_journals) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child growth-journal teardown refuses retained data';
  END IF;
END;
$child_growth_journals_empty$;

DO $restore_child_growth_journal_purge$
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
    function_definition, 'SELECT count(*) = 16', 'SELECT count(*) = 15'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0015_local_pilot_presentation_failure_code.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0016_local_pilot_child_growth_journals.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge coordinate source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$DELETE FROM %1$I.local_pilot_child_books AS book
        WHERE book.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := old_fragment || pg_catalog.format(
    $$
        DELETE FROM %1$I.local_pilot_child_growth_journals AS growth_journal
        WHERE growth_journal.household_id = p_household_id;$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge delete source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id = p_household_id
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
$restore_child_growth_journal_purge$;

DROP TRIGGER local_pilot_child_growth_journal_transition_guard
  ON local_pilot_child_growth_journals;
DROP FUNCTION pa_local_pilot_child_growth_journal_transition_guard();
DROP TABLE local_pilot_child_growth_journals;

COMMIT;
