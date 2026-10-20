BEGIN;

DO $child_resource_owner_privilege_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  migration_role_name text := current_user;
  relation_name text;
  relation_oid regclass;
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
         '0005_local_pilot_conversations.up.sql',
         '0006_local_pilot_child_profile_lifecycle.up.sql',
         '0007_local_pilot_conversation_row_lock_privilege.up.sql',
         '0008_local_pilot_asq3_reports.up.sql',
         '0009_local_pilot_asq3_guided_workflow.up.sql',
         '0010_local_pilot_structured_document_kinds.up.sql',
         '0011_local_pilot_asq3_report_deletion.up.sql',
         '0012_local_pilot_child_toys_and_books.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child resource owner-privilege migration requires the exact prior contract';
  END IF;

  FOREACH relation_name IN ARRAY relation_names LOOP
    relation_oid := pg_catalog.to_regclass(
      pg_catalog.format('%I.%I', pilot_schema_name, relation_name)
    );
    IF relation_oid IS NULL
      OR (SELECT relation.relkind
          FROM pg_catalog.pg_class AS relation
          WHERE relation.oid = relation_oid) <> 'r'
      OR (SELECT relation.relowner
          FROM pg_catalog.pg_class AS relation
          WHERE relation.oid = relation_oid)
         <> current_user::pg_catalog.regrole
      OR (SELECT relation.relrowsecurity IS NOT TRUE
                 OR relation.relforcerowsecurity IS NOT TRUE
          FROM pg_catalog.pg_class AS relation
          WHERE relation.oid = relation_oid)
      OR (SELECT pg_catalog.array_agg(privilege.privilege_type ORDER BY privilege.privilege_type)
          FROM pg_catalog.pg_class AS relation
          CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
          WHERE relation.oid = relation_oid
            AND privilege.grantee = current_user::pg_catalog.regrole)
         IS NOT NULL
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.pg_attribute AS attribute
        CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
        WHERE attribute.attrelid = relation_oid
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
          AND privilege.grantee = current_user::pg_catalog.regrole
      ) THEN
      RAISE EXCEPTION USING
        ERRCODE = '55000',
        MESSAGE = 'local pilot child resource owner-privilege migration requires exact table ownership and ACLs';
    END IF;
  END LOOP;
END;
$child_resource_owner_privilege_contract$;

DO $grant_child_resource_owner_privileges$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  migration_role_name text := current_user;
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
      pilot_schema_name, relation_name, migration_role_name
    );
    EXECUTE pg_catalog.format(
      'GRANT UPDATE(id) ON TABLE %1$I.%2$I TO %3$I',
      pilot_schema_name, relation_name, migration_role_name
    );
  END LOOP;
END;
$grant_child_resource_owner_privileges$;

LOCK TABLE
  local_pilot_child_toy_play_events,
  local_pilot_child_toy_ability_links,
  local_pilot_child_toy_challenges,
  local_pilot_child_toys,
  local_pilot_child_book_reading_events,
  local_pilot_child_book_goals,
  local_pilot_child_books
IN ACCESS EXCLUSIVE MODE;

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
  function_definition := pg_catalog.replace(
    function_definition, 'SELECT count(*) = 12', 'SELECT count(*) = 13'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0012_local_pilot_child_toys_and_books.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0013_local_pilot_child_resource_owner_privileges.up.sql'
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
