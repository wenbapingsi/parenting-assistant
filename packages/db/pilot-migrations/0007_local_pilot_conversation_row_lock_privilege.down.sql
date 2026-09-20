BEGIN;

DO $conversation_row_lock_teardown$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  conversation_relation regclass;
BEGIN
  conversation_relation := CASE
    WHEN pilot_schema_name ~ '^[a-z][a-z0-9_]{0,62}$'
    THEN pg_catalog.to_regclass(
      pg_catalog.format('%I.local_pilot_conversations', pilot_schema_name)
    )
    ELSE NULL
  END;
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
         '0007_local_pilot_conversation_row_lock_privilege.up.sql'
       ]::text[]
    OR conversation_relation IS NULL
    OR NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_policy AS policy
      WHERE policy.polrelid = conversation_relation
        AND policy.polname = 'local_pilot_conversations_self_lock'
        AND policy.polcmd = 'w'
        AND policy.polpermissive
        AND policy.polroles = ARRAY[runtime_role_name::pg_catalog.regrole]::oid[]
        AND pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid, false) = 'false'
    )
    OR pg_catalog.has_table_privilege(
      runtime_role_name, conversation_relation, 'UPDATE'
    )
    OR NOT pg_catalog.has_column_privilege(
      runtime_role_name, conversation_relation, 'id', 'UPDATE'
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute AS attribute
      WHERE attribute.attrelid = conversation_relation
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped
        AND attribute.attname <> 'id'
        AND pg_catalog.has_column_privilege(
          runtime_role_name, conversation_relation, attribute.attnum, 'UPDATE'
        )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot conversation row-lock privilege teardown identity is unsafe';
  END IF;
END;
$conversation_row_lock_teardown$;

LOCK TABLE local_pilot_conversations IN ACCESS EXCLUSIVE MODE;

DO $revoke_conversation_row_lock_privilege$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  EXECUTE pg_catalog.format(
    'DROP POLICY local_pilot_conversations_self_lock ON %I.local_pilot_conversations',
    pilot_schema_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE UPDATE(id) ON TABLE %1$I.local_pilot_conversations FROM %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$revoke_conversation_row_lock_privilege$;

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
  function_definition := pg_catalog.replace(function_definition, 'SELECT count(*) = 7', 'SELECT count(*) = 6');
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0006_local_pilot_child_profile_lifecycle.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0007_local_pilot_conversation_row_lock_privilege.up.sql'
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
