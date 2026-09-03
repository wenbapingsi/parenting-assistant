BEGIN;

DO $teardown_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  runtime_role_oid oid;
  issuer_role_oid oid;
  schema_owner oid;
  database_owner oid;
  migration_role pg_catalog.pg_roles%ROWTYPE;
  relation_contract_ok boolean;
  policy_contract_ok boolean;
  table_acl_contract_ok boolean;
  column_acl_contract_ok boolean;
  function_acl_contract_ok boolean;
  schema_acl_contract_ok boolean;
  proof_authority_expression text;
  household_self_expression text;
  member_self_expression text;
  turn_self_expression text;
  proof_issue_expression text;
  proof_consume_select_expression text;
  proof_consume_update_using_expression text;
  proof_consume_update_check_expression text;
BEGIN
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR pilot_schema_name LIKE 'pg\_%' ESCAPE '\'
    OR pilot_schema_name IN ('public', 'information_schema')
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name LIKE 'pg\_%' ESCAPE '\'
    OR runtime_role_name = 'public'
    OR issuer_role_name IS NULL
    OR issuer_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR issuer_role_name LIKE 'pg\_%' ESCAPE '\'
    OR issuer_role_name = 'public'
    OR issuer_role_name = runtime_role_name
    OR pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[] THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot teardown coordinates are missing or inconsistent';
  END IF;

  SELECT role.oid
  INTO runtime_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = runtime_role_name;

  SELECT role.oid
  INTO issuer_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = issuer_role_name;

  SELECT namespace.nspowner
  INTO schema_owner
  FROM pg_catalog.pg_namespace AS namespace
  WHERE namespace.nspname = pilot_schema_name;

  SELECT database.datdba
  INTO database_owner
  FROM pg_catalog.pg_database AS database
  WHERE database.datname = pg_catalog.current_database();

  SELECT role.*
  INTO migration_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = current_user;

  IF current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR schema_owner IS NULL
    OR schema_owner <> current_user::pg_catalog.regrole
    OR database_owner IS NULL
    OR database_owner <> current_user::pg_catalog.regrole
    OR NOT migration_role.rolcanlogin
    OR migration_role.rolsuper
    OR migration_role.rolbypassrls
    OR migration_role.rolcreatedb
    OR migration_role.rolcreaterole
    OR migration_role.rolinherit
    OR migration_role.rolreplication
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members AS membership
      WHERE membership.member IN (
              runtime_role_oid,
              issuer_role_oid,
              current_user::pg_catalog.regrole,
              schema_owner,
              database_owner
            )
         OR membership.roleid IN (
              runtime_role_oid,
              issuer_role_oid,
              current_user::pg_catalog.regrole,
              schema_owner,
              database_owner
            )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot teardown role graph is unsafe';
  END IF;

  proof_authority_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (SESSION_USER = ANY (ARRAY[%L::name, %L::name])) AND (status = %L::text))',
    current_user,
    issuer_role_name,
    runtime_role_name,
    'active'
  );
  household_self_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_households.id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = %L::text)))))',
    runtime_role_name,
    'active',
    'active'
  );
  member_self_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (id = pa_local_pilot_current_member_id()) AND (status = %L::text))',
    runtime_role_name,
    'active'
  );
  turn_self_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (member_id = pa_local_pilot_current_member_id()) AND (visibility = %L::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_turns.household_id) AND (household.status = %L::text)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_turns.household_id) AND (member.id = local_pilot_turns.member_id) AND (member.status = %L::text)))))',
    runtime_role_name,
    'member_private',
    'active',
    'active'
  );
  proof_issue_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text) AND (consumed_at IS NULL))',
    current_user,
    issuer_role_name,
    'local_pilot_login'
  );
  proof_consume_select_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text))',
    current_user,
    runtime_role_name,
    'local_pilot_login'
  );
  proof_consume_update_using_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text) AND (consumed_at IS NULL))',
    current_user,
    runtime_role_name,
    'local_pilot_login'
  );
  proof_consume_update_check_expression := pg_catalog.format(
    '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text) AND (consumed_at IS NOT NULL))',
    current_user,
    runtime_role_name,
    'local_pilot_login'
  );

  SELECT count(*) = 4
         AND bool_and(relation.relowner = current_user::pg_catalog.regrole)
         AND bool_and(relation.relrowsecurity)
         AND bool_and(relation.relforcerowsecurity)
  INTO relation_contract_ok
  FROM pg_catalog.pg_class AS relation
  WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
    AND relation.relkind IN ('r', 'p')
    AND relation.relname IN (
      'local_pilot_households',
      'local_pilot_login_proofs',
      'local_pilot_members',
      'local_pilot_turns'
    );

  WITH expected(
    policy_name,
    relation_name,
    command_name,
    role_oids,
    using_expression,
    check_expression
  ) AS (
    VALUES
      (
        'local_pilot_households_migrator_provision_insert',
        'local_pilot_households',
        'a',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        NULL::text,
        '((CURRENT_USER = SESSION_USER) AND (status = ''active''::text) AND (stop_use_epoch = 0))'
      ),
      (
        'local_pilot_households_proof_authority_select',
        'local_pilot_households',
        'r',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        proof_authority_expression,
        NULL::text
      ),
      (
        'local_pilot_households_proof_authority_lock',
        'local_pilot_households',
        'w',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        proof_authority_expression,
        'false'
      ),
      (
        'local_pilot_households_active_member_select',
        'local_pilot_households',
        'r',
        ARRAY[runtime_role_oid]::oid[],
        household_self_expression,
        NULL::text
      ),
      (
        'local_pilot_households_active_member_lock',
        'local_pilot_households',
        'w',
        ARRAY[runtime_role_oid]::oid[],
        household_self_expression,
        'false'
      ),
      (
        'local_pilot_members_migrator_provision_insert',
        'local_pilot_members',
        'a',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        NULL::text,
        '((CURRENT_USER = SESSION_USER) AND (relationship = ANY (ARRAY[''husband''::text, ''wife''::text])) AND (status = ''active''::text) AND (version = 1) AND (revoked_at IS NULL))'
      ),
      (
        'local_pilot_members_proof_authority_select',
        'local_pilot_members',
        'r',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        proof_authority_expression,
        NULL::text
      ),
      (
        'local_pilot_members_proof_authority_lock',
        'local_pilot_members',
        'w',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        proof_authority_expression,
        'false'
      ),
      (
        'local_pilot_members_self_select',
        'local_pilot_members',
        'r',
        ARRAY[runtime_role_oid]::oid[],
        member_self_expression,
        NULL::text
      ),
      (
        'local_pilot_members_self_lock',
        'local_pilot_members',
        'w',
        ARRAY[runtime_role_oid]::oid[],
        member_self_expression,
        'false'
      ),
      (
        'local_pilot_login_proofs_issue',
        'local_pilot_login_proofs',
        'a',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        NULL::text,
        proof_issue_expression
      ),
      (
        'local_pilot_login_proofs_consume_select',
        'local_pilot_login_proofs',
        'r',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        proof_consume_select_expression,
        NULL::text
      ),
      (
        'local_pilot_login_proofs_consume_update',
        'local_pilot_login_proofs',
        'w',
        ARRAY[current_user::pg_catalog.regrole]::oid[],
        proof_consume_update_using_expression,
        proof_consume_update_check_expression
      ),
      (
        'local_pilot_turns_self_select',
        'local_pilot_turns',
        'r',
        ARRAY[runtime_role_oid]::oid[],
        turn_self_expression,
        NULL::text
      ),
      (
        'local_pilot_turns_self_insert',
        'local_pilot_turns',
        'a',
        ARRAY[runtime_role_oid]::oid[],
        NULL::text,
        turn_self_expression
      )
  ), actual AS (
    SELECT policy.polname AS policy_name,
           relation.relname AS relation_name,
           policy.polcmd::text AS command_name,
           policy.polroles AS role_oids,
           pg_catalog.btrim(pg_catalog.regexp_replace(
             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
             '[[:space:]]+', ' ', 'g'
           )) AS using_expression,
           pg_catalog.btrim(pg_catalog.regexp_replace(
             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
             '[[:space:]]+', ' ', 'g'
           )) AS check_expression
    FROM pg_catalog.pg_policy AS policy
    JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
    WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
      AND relation.relname IN (
        'local_pilot_households',
        'local_pilot_login_proofs',
        'local_pilot_members',
        'local_pilot_turns'
      )
  )
  SELECT count(*) = 15
         AND bool_and(EXISTS (
           SELECT 1
           FROM expected
           WHERE expected.policy_name = actual.policy_name
             AND expected.relation_name = actual.relation_name
             AND expected.command_name = actual.command_name
             AND expected.role_oids = actual.role_oids
             AND expected.using_expression
                   IS NOT DISTINCT FROM actual.using_expression
             AND expected.check_expression
                   IS NOT DISTINCT FROM actual.check_expression
         ))
  INTO policy_contract_ok
  FROM actual;

  SELECT count(*) = 3
         AND bool_and(privilege.grantee = runtime_role_oid)
         AND bool_and(privilege.privilege_type = 'SELECT')
         AND bool_and(NOT privilege.is_grantable)
  INTO table_acl_contract_ok
  FROM pg_catalog.pg_class AS relation
  CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
  WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
    AND relation.relname IN (
      'local_pilot_households',
      'local_pilot_members',
      'local_pilot_turns'
    )
    AND privilege.grantee <> relation.relowner;

  SELECT count(*) = 8
         AND bool_and(privilege.grantee = runtime_role_oid)
         AND bool_and(NOT privilege.is_grantable)
         AND bool_and(
           (
             relation.relname IN ('local_pilot_households', 'local_pilot_members')
             AND attribute.attname = 'id'
             AND privilege.privilege_type = 'UPDATE'
           )
           OR (
             relation.relname = 'local_pilot_turns'
             AND attribute.attname IN (
               'id',
               'household_id',
               'member_id',
               'request_fingerprint',
               'request_ciphertext',
               'reply_ciphertext'
             )
             AND privilege.privilege_type = 'INSERT'
           )
         )
  INTO column_acl_contract_ok
  FROM pg_catalog.pg_class AS relation
  JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
  CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
  WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
    AND relation.relname IN (
      'local_pilot_households',
      'local_pilot_members',
      'local_pilot_turns'
    )
    AND privilege.grantee <> relation.relowner;

  SELECT count(*) = 4
         AND bool_and(privilege.grantee IN (runtime_role_oid, issuer_role_oid))
         AND bool_and(privilege.privilege_type = 'EXECUTE')
         AND bool_and(NOT privilege.is_grantable)
  INTO function_acl_contract_ok
  FROM pg_catalog.pg_proc AS routine
  CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
  WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
    AND routine.proname IN (
      'pa_local_pilot_current_household_id',
      'pa_local_pilot_current_member_id',
      'pa_local_pilot_issue_login_proof',
      'pa_local_pilot_consume_login_proof'
    )
    AND privilege.grantee <> routine.proowner;

  SELECT count(*) = 2
         AND bool_and(privilege.grantee IN (runtime_role_oid, issuer_role_oid))
         AND bool_and(privilege.privilege_type = 'USAGE')
         AND bool_and(NOT privilege.is_grantable)
  INTO schema_acl_contract_ok
  FROM pg_catalog.pg_namespace AS namespace
  CROSS JOIN LATERAL pg_catalog.aclexplode(namespace.nspacl) AS privilege
  WHERE namespace.nspname = pilot_schema_name
    AND privilege.grantee <> namespace.nspowner;

  IF runtime_role_oid IS NULL
    OR issuer_role_oid IS NULL
    OR relation_contract_ok IS DISTINCT FROM true
    OR policy_contract_ok IS DISTINCT FROM true
    OR table_acl_contract_ok IS DISTINCT FROM true
    OR column_acl_contract_ok IS DISTINCT FROM true
    OR function_acl_contract_ok IS DISTINCT FROM true
    OR schema_acl_contract_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot teardown owner or policy contract is inconsistent';
  END IF;
END;
$teardown_contract$;

LOCK TABLE
  local_pilot_turns,
  local_pilot_login_proofs,
  local_pilot_members,
  local_pilot_households
IN ACCESS EXCLUSIVE MODE;

-- The non-superuser table owner is subject to FORCE RLS. Temporarily restoring
-- normal owner visibility is safe only after the exclusive locks. A non-empty
-- failure rolls this DDL back with the surrounding transaction, restoring the
-- FORCE flags and every row before the caller can observe the error.
ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_login_proofs NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_households NO FORCE ROW LEVEL SECURITY;

DO $empty_boundary$
BEGIN
  IF EXISTS (SELECT 1 FROM local_pilot_turns LIMIT 1)
    OR EXISTS (SELECT 1 FROM local_pilot_login_proofs LIMIT 1)
    OR EXISTS (SELECT 1 FROM local_pilot_members LIMIT 1)
    OR EXISTS (SELECT 1 FROM local_pilot_households LIMIT 1) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot data must be explicitly purged before contract teardown';
  END IF;
END;
$empty_boundary$;

DROP POLICY local_pilot_turns_self_insert ON local_pilot_turns;
DROP POLICY local_pilot_turns_self_select ON local_pilot_turns;
DROP POLICY local_pilot_login_proofs_consume_update ON local_pilot_login_proofs;
DROP POLICY local_pilot_login_proofs_consume_select ON local_pilot_login_proofs;
DROP POLICY local_pilot_login_proofs_issue ON local_pilot_login_proofs;
DROP POLICY local_pilot_members_migrator_provision_insert ON local_pilot_members;
DROP POLICY local_pilot_households_migrator_provision_insert ON local_pilot_households;
DROP POLICY local_pilot_members_proof_authority_lock ON local_pilot_members;
DROP POLICY local_pilot_members_proof_authority_select ON local_pilot_members;
DROP POLICY local_pilot_households_proof_authority_lock ON local_pilot_households;
DROP POLICY local_pilot_households_proof_authority_select ON local_pilot_households;
DROP POLICY local_pilot_households_active_member_lock ON local_pilot_households;
DROP POLICY local_pilot_households_active_member_select ON local_pilot_households;
DROP POLICY local_pilot_members_self_lock ON local_pilot_members;
DROP POLICY local_pilot_members_self_select ON local_pilot_members;

DO $revoke_runtime$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
BEGIN
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE %1$I.local_pilot_households, %1$I.local_pilot_members, %1$I.local_pilot_login_proofs, %1$I.local_pilot_turns FROM %2$I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION %1$I.pa_local_pilot_current_household_id(), %1$I.pa_local_pilot_current_member_id(), %1$I.pa_local_pilot_issue_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz), %1$I.pa_local_pilot_consume_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) FROM %2$I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION %1$I.pa_local_pilot_issue_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) FROM %2$I',
    pilot_schema_name,
    issuer_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE USAGE ON SCHEMA %I FROM %I, %I',
    pilot_schema_name,
    runtime_role_name,
    issuer_role_name
  );
END;
$revoke_runtime$;

DROP INDEX local_pilot_turns_member_created_idx;
DROP FUNCTION pa_local_pilot_consume_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz);
DROP FUNCTION pa_local_pilot_issue_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz);
DROP FUNCTION pa_local_pilot_current_member_id();
DROP FUNCTION pa_local_pilot_current_household_id();
DROP TABLE local_pilot_turns;
DROP TABLE local_pilot_login_proofs;
DROP TABLE local_pilot_members;
DROP TABLE local_pilot_households;

COMMIT;
