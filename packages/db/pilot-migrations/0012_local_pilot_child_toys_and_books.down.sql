BEGIN;

DO $child_resources_teardown$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[]
    OR current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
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
         '0012_local_pilot_child_toys_and_books.up.sql'
       ]::text[]
    OR NOT pg_catalog.has_table_privilege(
      runtime_role_name,
      pg_catalog.to_regclass(pg_catalog.format('%I.local_pilot_child_toys', pilot_schema_name)),
      'SELECT'
    )
    OR NOT pg_catalog.has_table_privilege(
      runtime_role_name,
      pg_catalog.to_regclass(pg_catalog.format('%I.local_pilot_child_books', pilot_schema_name)),
      'SELECT'
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child resource teardown identity is unsafe';
  END IF;
END;
$child_resources_teardown$;

DO $grant_child_resource_teardown_lock_privileges$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  relation_name text;
  relation_names constant text[] := ARRAY[
    'local_pilot_child_toys',
    'local_pilot_child_toy_ability_links',
    'local_pilot_child_toy_challenges',
    'local_pilot_child_toy_play_events',
    'local_pilot_child_books',
    'local_pilot_child_book_goals',
    'local_pilot_child_book_reading_events'
  ];
BEGIN
  FOREACH relation_name IN ARRAY relation_names LOOP
    EXECUTE pg_catalog.format(
      'GRANT SELECT, DELETE ON TABLE %1$I.%2$I TO %3$I',
      pilot_schema_name, relation_name, current_user
    );
  END LOOP;
END;
$grant_child_resource_teardown_lock_privileges$;

LOCK TABLE
  local_pilot_child_toy_play_events,
  local_pilot_child_toy_ability_links,
  local_pilot_child_toy_challenges,
  local_pilot_child_toys,
  local_pilot_child_book_reading_events,
  local_pilot_child_book_goals,
  local_pilot_child_books
IN ACCESS EXCLUSIVE MODE;

ALTER TABLE local_pilot_child_toy_play_events NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_ability_links NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_challenges NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toys NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_book_reading_events NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_book_goals NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_books NO FORCE ROW LEVEL SECURITY;

DO $child_resources_empty$
BEGIN
  IF EXISTS (SELECT 1 FROM local_pilot_child_toys)
    OR EXISTS (SELECT 1 FROM local_pilot_child_toy_ability_links)
    OR EXISTS (SELECT 1 FROM local_pilot_child_toy_challenges)
    OR EXISTS (SELECT 1 FROM local_pilot_child_toy_play_events)
    OR EXISTS (SELECT 1 FROM local_pilot_child_books)
    OR EXISTS (SELECT 1 FROM local_pilot_child_book_goals)
    OR EXISTS (SELECT 1 FROM local_pilot_child_book_reading_events) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child resource teardown refuses retained data';
  END IF;
END;
$child_resources_empty$;

DO $restore_child_resource_purge$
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
    function_definition, 'SELECT count(*) = 12', 'SELECT count(*) = 11'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0011_local_pilot_asq3_report_deletion.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0012_local_pilot_child_toys_and_books.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  -- The remaining fragments are exact inverses of the up migration. Refuse drift.
  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toys AS toy
          WHERE toy.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_ability_links AS ability_link
          WHERE ability_link.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_challenges AS challenge
          WHERE challenge.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_play_events AS play_event
          WHERE play_event.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_books AS book
          WHERE book.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_goals AS book_goal
          WHERE book_goal.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge coordinate source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$DELETE FROM %1$I.local_pilot_asq3_reports AS asq3_report
        WHERE asq3_report.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := old_fragment || pg_catalog.format(
    $$
        DELETE FROM %1$I.local_pilot_child_toy_play_events AS play_event
        WHERE play_event.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_toy_ability_links AS ability_link
        WHERE ability_link.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_toy_challenges AS challenge
        WHERE challenge.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_toys AS toy
        WHERE toy.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_book_reading_events AS reading_event
        WHERE reading_event.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_book_goals AS book_goal
        WHERE book_goal.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_books AS book
        WHERE book.household_id = p_household_id;$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, new_fragment, old_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge delete source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toys AS toy
          WHERE toy.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_ability_links AS ability_link
          WHERE ability_link.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_challenges AS challenge
          WHERE challenge.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_play_events AS play_event
          WHERE play_event.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_books AS book
          WHERE book.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_goals AS book_goal
          WHERE book_goal.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id = p_household_id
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
$restore_child_resource_purge$;

DROP TABLE local_pilot_child_toy_play_events;
DROP TABLE local_pilot_child_toy_ability_links;
DROP TABLE local_pilot_child_toy_challenges;
DROP TABLE local_pilot_child_toys;
DROP TABLE local_pilot_child_book_reading_events;
DROP TABLE local_pilot_child_book_goals;
DROP TABLE local_pilot_child_books;

COMMIT;
