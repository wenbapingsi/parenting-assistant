BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR pg_catalog.current_schemas(false)::text[] IS DISTINCT FROM
       ARRAY[pg_catalog.current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = current_schema())
       IS DISTINCT FROM current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(name ORDER BY name) FROM schema_migrations)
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
         '0016_local_pilot_child_growth_journals.up.sql',
         '0017_local_pilot_structured_document_lineage.up.sql',
         '0018_local_pilot_review_work_items.up.sql',
         '0019_local_pilot_member_authority.up.sql',
         '0020_local_pilot_report_authority.up.sql',
         '0021_local_pilot_growth_authority.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'growth authority migration requires exact prior schema';
  END IF;
END;
$preflight$;


DO $permissions$
DECLARE
  resource text;
  predicate text;
BEGIN
  FOREACH resource IN ARRAY ARRAY[
    'local_pilot_child_toys', 'local_pilot_child_books', 'local_pilot_child_growth_journals',
    'local_pilot_child_toy_challenges', 'local_pilot_child_book_goals',
    'local_pilot_child_toy_play_events', 'local_pilot_child_book_reading_events',
    'local_pilot_child_toy_ability_links'
  ] LOOP
    -- 0012/0016 used identical active-family-and-member predicates for SELECT and DELETE.
    SELECT pg_catalog.pg_get_expr(polqual, polrelid) INTO STRICT predicate
    FROM pg_catalog.pg_policy WHERE polrelid = resource::regclass
      AND polname = resource || '_runtime_select' AND polcmd = 'r';
    EXECUTE pg_catalog.format('ALTER POLICY %I ON %I USING (%s)',
      resource || '_runtime_delete', resource, predicate);
    IF resource IN ('local_pilot_child_toys', 'local_pilot_child_books', 'local_pilot_child_growth_journals',
                    'local_pilot_child_toy_challenges', 'local_pilot_child_book_goals') THEN
      EXECUTE pg_catalog.format('DROP TRIGGER growth_lifecycle_authority ON %I', resource);
    END IF;
  END LOOP;
END;
$permissions$;

DROP FUNCTION pa_local_pilot_growth_lifecycle_guard();

DO $purge_ledger$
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
    function_definition, 'SELECT count(*) = 21', 'SELECT count(*) = 20'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0020_local_pilot_report_authority.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0021_local_pilot_growth_authority.up.sql'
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
$purge_ledger$;

COMMIT;
