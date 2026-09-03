BEGIN;

-- Join the exact migration-runner lock domain before reading identity or
-- catalog state. This transaction-scoped acquisition is re-entrant when the
-- supported runner already owns the matching session lock, and serializes a
-- directly reviewed pristine downgrade with every cooperating offline
-- migrator for this schema.
SELECT pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtext('parenting-assistant.sql-migrations.v1'),
  pg_catalog.hashtext(pg_catalog.current_schema())
);

DO $deletion_teardown_identity$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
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
       <> current_user::pg_catalog.regrole THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion teardown identity is unsafe';
  END IF;
END;
$deletion_teardown_identity$;

-- Take the exact product-table locks before reading any catalog shape. This
-- closes the table/policy/trigger/column/index/constraint attestation-to-drop
-- window for the one offline migrator identity.
LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_login_proofs,
  local_pilot_turns,
  local_pilot_deletion_requests
IN ACCESS EXCLUSIVE MODE;

DO $deletion_teardown_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  runtime_role_oid oid;
BEGIN
  SELECT role.oid INTO runtime_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = runtime_role_name;

  IF pilot_schema_name IS NULL
    OR runtime_role_name IS NULL
    OR pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[]
    OR current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR (SELECT namespace.nspowner
        FROM pg_catalog.pg_namespace AS namespace
        WHERE namespace.nspname = pilot_schema_name)
       <> current_user::pg_catalog.regrole
    OR runtime_role_oid IS NULL
    OR (SELECT count(*)
        FROM pg_catalog.pg_class AS relation
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace) <> 17
    OR (SELECT count(*)
        FROM pg_catalog.pg_type AS type_row
        WHERE type_row.typnamespace = pilot_schema_name::pg_catalog.regnamespace) <> 12
    OR (SELECT count(*)
        FROM pg_catalog.pg_class AS relation
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND relation.relname IN (
            'local_pilot_households',
            'local_pilot_members',
            'local_pilot_login_proofs',
            'local_pilot_turns',
            'local_pilot_deletion_requests'
          )
          AND relation.relkind = 'r'
          AND relation.relowner = current_user::pg_catalog.regrole
          AND relation.relrowsecurity
          AND relation.relforcerowsecurity) <> 5
    OR (SELECT count(*) = 6
               AND count(*) FILTER (
                 WHERE attribute.attnum = 1 AND attribute.attname = 'request_id'
                   AND attribute.atttypid = 'uuid'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 2 AND attribute.attname = 'household_id'
                   AND attribute.atttypid = 'uuid'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 3
                   AND attribute.attname = 'requested_by_member_id'
                   AND attribute.atttypid = 'uuid'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 4 AND attribute.attname = 'status'
                   AND attribute.atttypid = 'text'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 5 AND attribute.attname = 'stop_use_epoch'
                   AND attribute.atttypid = 'bigint'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 6 AND attribute.attname = 'stopped_at'
                   AND attribute.atttypid = 'timestamptz'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND bool_and(attribute.attidentity = '')
               AND bool_and(attribute.attgenerated = '')
               AND bool_and(default_value.oid IS NULL)
        FROM pg_catalog.pg_attribute AS attribute
        JOIN pg_catalog.pg_class AS relation ON relation.oid = attribute.attrelid
        LEFT JOIN pg_catalog.pg_attrdef AS default_value
          ON default_value.adrelid = relation.oid
         AND default_value.adnum = attribute.attnum
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND relation.relname = 'local_pilot_deletion_requests'
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped) IS NOT TRUE
    OR (SELECT count(*) = 6
               AND count(*) FILTER (
                 WHERE constraint_row.conname = 'local_pilot_deletion_requests_actor_fk'
                   AND constraint_row.contype = 'f'
                   AND pg_catalog.pg_get_constraintdef(constraint_row.oid, true) =
                     'FOREIGN KEY (household_id, requested_by_member_id) REFERENCES local_pilot_members(household_id, id)'
               ) = 1
               AND count(*) FILTER (
                 WHERE constraint_row.conname = 'local_pilot_deletion_requests_epoch_check'
                   AND constraint_row.contype = 'c'
                   AND pg_catalog.pg_get_constraintdef(constraint_row.oid, true) =
                     'CHECK (stop_use_epoch >= 1 AND stop_use_epoch <= ''9223372036854775807''::bigint)'
               ) = 1
               AND count(*) FILTER (
                 WHERE constraint_row.conname =
                         'local_pilot_deletion_requests_household_unique'
                   AND constraint_row.contype = 'u'
                   AND pg_catalog.pg_get_constraintdef(constraint_row.oid, true) =
                     'UNIQUE (household_id)'
               ) = 1
               AND count(*) FILTER (
                 WHERE constraint_row.conname = 'local_pilot_deletion_requests_id_uuidv7'
                   AND constraint_row.contype = 'c'
                   AND pg_catalog.pg_get_constraintdef(constraint_row.oid, true) =
                     'CHECK (SUBSTRING(request_id::text FROM 15 FOR 1) = ''7''::text AND (SUBSTRING(request_id::text FROM 20 FOR 1) = ANY (ARRAY[''8''::text, ''9''::text, ''a''::text, ''b''::text])))'
               ) = 1
               AND count(*) FILTER (
                 WHERE constraint_row.conname = 'local_pilot_deletion_requests_pkey'
                   AND constraint_row.contype = 'p'
                   AND pg_catalog.pg_get_constraintdef(constraint_row.oid, true) =
                     'PRIMARY KEY (request_id)'
               ) = 1
               AND count(*) FILTER (
                 WHERE constraint_row.conname = 'local_pilot_deletion_requests_status_check'
                   AND constraint_row.contype = 'c'
                   AND pg_catalog.pg_get_constraintdef(constraint_row.oid, true) =
                     'CHECK (status = ''stop_use_committed''::text)'
               ) = 1
               AND bool_and(constraint_row.convalidated)
               AND bool_and(NOT constraint_row.condeferrable)
               AND bool_and(NOT constraint_row.condeferred)
        FROM pg_catalog.pg_constraint AS constraint_row
        JOIN pg_catalog.pg_class AS relation ON relation.oid = constraint_row.conrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND relation.relname = 'local_pilot_deletion_requests') IS NOT TRUE
    OR (SELECT count(*) = 2
               AND count(*) FILTER (
                 WHERE index_relation.relname =
                         'local_pilot_deletion_requests_household_unique'
                   AND NOT index_row.indisprimary AND index_row.indisunique
                   AND pg_catalog.pg_get_indexdef(index_row.indexrelid) = pg_catalog.format(
                     'CREATE UNIQUE INDEX local_pilot_deletion_requests_household_unique ON %I.local_pilot_deletion_requests USING btree (household_id)',
                     pilot_schema_name
                   )
               ) = 1
               AND count(*) FILTER (
                 WHERE index_relation.relname = 'local_pilot_deletion_requests_pkey'
                   AND index_row.indisprimary AND index_row.indisunique
                   AND pg_catalog.pg_get_indexdef(index_row.indexrelid) = pg_catalog.format(
                     'CREATE UNIQUE INDEX local_pilot_deletion_requests_pkey ON %I.local_pilot_deletion_requests USING btree (request_id)',
                     pilot_schema_name
                   )
               ) = 1
               AND bool_and(index_row.indisvalid)
               AND bool_and(index_row.indisready)
               AND bool_and(index_row.indislive)
        FROM pg_catalog.pg_index AS index_row
        JOIN pg_catalog.pg_class AS relation ON relation.oid = index_row.indrelid
        JOIN pg_catalog.pg_class AS index_relation
          ON index_relation.oid = index_row.indexrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND relation.relname = 'local_pilot_deletion_requests') IS NOT TRUE
    OR (SELECT count(*)
        FROM pg_catalog.pg_proc AS routine
        WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace) <> 7
    OR (SELECT count(*)
        FROM pg_catalog.pg_proc AS routine
        WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
          AND routine.proname IN (
            'pa_local_pilot_request_household_deletion',
            'pa_local_pilot_reject_deletion_receipt_mutation',
            'pa_local_pilot_validate_stop_use_transition'
          )
          AND routine.proowner = current_user::pg_catalog.regrole) <> 3
    OR (SELECT count(*) = 1
               AND bool_and(routine.prosecdef)
               AND bool_and(routine.proisstrict)
               AND bool_and(routine.proretset)
               AND bool_and(routine.pronargs = 1)
               AND bool_and(routine.prorettype = 'record'::pg_catalog.regtype)
               AND bool_and(routine.provolatile = 'v')
               AND bool_and(routine.proparallel = 'u')
               AND bool_and(routine.proconfig = ARRAY['search_path=pg_catalog']::text[])
               AND bool_and(pg_catalog.pg_get_function_identity_arguments(routine.oid) =
                 'p_request_id uuid')
               AND bool_and(pg_catalog.pg_get_function_result(routine.oid) =
                 'TABLE(result_request_id uuid, result_household_id uuid, result_requested_by_member_id uuid, result_status text, result_stop_use_epoch bigint, result_stopped_at timestamp with time zone, result_replayed boolean)')
               AND bool_and(pg_catalog.strpos(
                 routine.prosrc, 'pg_catalog.current_setting(''role'') <> ''none'''
               ) > 0)
               AND bool_and(pg_catalog.strpos(
                 routine.prosrc, 'stopped_at_value := clock_timestamp()'
               ) > 0)
               AND bool_and(pg_catalog.strpos(
                 routine.prosrc, 'actor_husband_count <> 1'
               ) > 0)
               AND bool_and(pg_catalog.strpos(
                 routine.prosrc, 'GET DIAGNOSTICS affected_rows = ROW_COUNT'
               ) > 0)
               AND bool_and(
                 pg_catalog.md5(
                   pg_catalog.replace(
                     pg_catalog.replace(
                       pg_catalog.btrim(pg_catalog.regexp_replace(
                         routine.prosrc, '[[:space:]]+', ' ', 'g'
                       )),
                       pilot_schema_name,
                       '__pilot_schema__'
                     ),
                     runtime_role_name,
                     '__pilot_runtime__'
                   )
                 ) = '68ad81415f8ff0e409513bd81020fef4'
               )
        FROM pg_catalog.pg_proc AS routine
        WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
          AND routine.proname = 'pa_local_pilot_request_household_deletion') IS NOT TRUE
    OR (SELECT count(*) = 2
               AND bool_and(NOT routine.prosecdef)
               AND bool_and(NOT routine.proisstrict)
               AND bool_and(NOT routine.proretset)
               AND bool_and(routine.pronargs = 0)
               AND bool_and(routine.prorettype = 'trigger'::pg_catalog.regtype)
               AND bool_and(routine.provolatile = 'v')
               AND bool_and(routine.proparallel = 'u')
               AND bool_and(routine.proconfig = ARRAY['search_path=pg_catalog']::text[])
               AND count(*) FILTER (
                 WHERE routine.proname =
                         'pa_local_pilot_reject_deletion_receipt_mutation'
                   AND pg_catalog.md5(pg_catalog.btrim(pg_catalog.regexp_replace(
                     routine.prosrc, '[[:space:]]+', ' ', 'g'
                   ))) = '820318b6c58af7ea87a9ab68ae76df80'
               ) = 1
               AND count(*) FILTER (
                 WHERE routine.proname = 'pa_local_pilot_validate_stop_use_transition'
                   AND pg_catalog.md5(pg_catalog.btrim(pg_catalog.regexp_replace(
                     routine.prosrc, '[[:space:]]+', ' ', 'g'
                   ))) = '866a112dc208c3c93ecafe5b28f96260'
               ) = 1
        FROM pg_catalog.pg_proc AS routine
        WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
          AND routine.proname IN (
            'pa_local_pilot_reject_deletion_receipt_mutation',
            'pa_local_pilot_validate_stop_use_transition'
          )) IS NOT TRUE
    OR (SELECT count(*)
        FROM pg_catalog.pg_policy AS policy
        JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace) <> 21
    OR (SELECT count(*)
        FROM pg_catalog.pg_policy AS policy
        JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND policy.polname IN (
            'local_pilot_deletion_requests_function_select',
            'local_pilot_deletion_requests_function_insert',
            'local_pilot_households_deletion_function_select',
            'local_pilot_households_deletion_function_update',
            'local_pilot_members_deletion_function_select',
            'local_pilot_members_deletion_function_update'
          )) <> 6
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_policy AS policy
      JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND policy.polname IN (
          'local_pilot_deletion_requests_function_select',
          'local_pilot_deletion_requests_function_insert',
          'local_pilot_households_deletion_function_select',
          'local_pilot_households_deletion_function_update',
          'local_pilot_members_deletion_function_select',
          'local_pilot_members_deletion_function_update'
        )
        AND (
          NOT policy.polpermissive
          OR policy.polroles <> ARRAY[current_user::pg_catalog.regrole]::oid[]
          OR (
            policy.polname = 'local_pilot_deletion_requests_function_select'
            AND (
              policy.polcmd <> 'r'
              OR relation.relname <> 'local_pilot_deletion_requests'
              OR policy.polqual IS NULL
              OR policy.polwithcheck IS NOT NULL
            )
          )
          OR (
            policy.polname = 'local_pilot_deletion_requests_function_insert'
            AND (
              policy.polcmd <> 'a'
              OR relation.relname <> 'local_pilot_deletion_requests'
              OR policy.polqual IS NOT NULL
              OR policy.polwithcheck IS NULL
            )
          )
          OR (
            policy.polname = 'local_pilot_households_deletion_function_select'
            AND (
              policy.polcmd <> 'r'
              OR relation.relname <> 'local_pilot_households'
              OR policy.polqual IS NULL
              OR policy.polwithcheck IS NOT NULL
            )
          )
          OR (
            policy.polname = 'local_pilot_households_deletion_function_update'
            AND (
              policy.polcmd <> 'w'
              OR relation.relname <> 'local_pilot_households'
              OR policy.polqual IS NULL
              OR policy.polwithcheck IS NULL
            )
          )
          OR (
            policy.polname = 'local_pilot_members_deletion_function_select'
            AND (
              policy.polcmd <> 'r'
              OR relation.relname <> 'local_pilot_members'
              OR policy.polqual IS NULL
              OR policy.polwithcheck IS NOT NULL
            )
          )
          OR (
            policy.polname = 'local_pilot_members_deletion_function_update'
            AND (
              policy.polcmd <> 'w'
              OR relation.relname <> 'local_pilot_members'
              OR policy.polqual IS NULL
              OR policy.polwithcheck IS NULL
            )
          )
        )
    )
    OR (SELECT
          count(*) FILTER (
            WHERE policy.polname = 'local_pilot_deletion_requests_function_select'
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name))',
                current_user, runtime_role_name
              )
          ) = 1
          AND count(*) FILTER (
            WHERE policy.polname = 'local_pilot_deletion_requests_function_insert'
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (requested_by_member_id = pa_local_pilot_current_member_id()) AND (status = %L::text) AND (stop_use_epoch = 1))',
                current_user, runtime_role_name, 'stop_use_committed'
              )
          ) = 1
          AND count(*) FILTER (
            WHERE policy.polname = 'local_pilot_households_deletion_function_select'
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (stop_use_epoch = 1))',
                current_user, runtime_role_name, 'deleting'
              )
          ) = 1
          AND count(*) FILTER (
            WHERE policy.polname = 'local_pilot_households_deletion_function_update'
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (stop_use_epoch = 0))',
                current_user, runtime_role_name, 'active'
              )
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (stop_use_epoch = 1))',
                current_user, runtime_role_name, 'deleting'
              )
          ) = 1
          AND count(*) FILTER (
            WHERE policy.polname = 'local_pilot_members_deletion_function_select'
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (revoked_at IS NOT NULL))',
                current_user, runtime_role_name, 'revoked'
              )
          ) = 1
          AND count(*) FILTER (
            WHERE policy.polname = 'local_pilot_members_deletion_function_update'
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = %L::text))',
                current_user, runtime_role_name, 'active'
              )
              AND pg_catalog.btrim(pg_catalog.regexp_replace(
                pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                '[[:space:]]+', ' ', 'g'
              )) = pg_catalog.format(
                '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (revoked_at IS NOT NULL))',
                current_user, runtime_role_name, 'revoked'
              )
          ) = 1
        FROM pg_catalog.pg_policy AS policy
        JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND policy.polname IN (
            'local_pilot_deletion_requests_function_select',
            'local_pilot_deletion_requests_function_insert',
            'local_pilot_households_deletion_function_select',
            'local_pilot_households_deletion_function_update',
            'local_pilot_members_deletion_function_select',
            'local_pilot_members_deletion_function_update'
          )) IS NOT TRUE
    OR (SELECT count(*)
        FROM pg_catalog.pg_trigger AS trigger
        JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND NOT trigger.tgisinternal) <> 2
    OR (SELECT count(*)
        FROM pg_catalog.pg_trigger AS trigger
        JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND NOT trigger.tgisinternal
          AND trigger.tgname IN (
            'local_pilot_deletion_requests_immutable',
            'local_pilot_households_stop_use_transition'
          )) <> 2
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_trigger AS trigger
      JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
      JOIN pg_catalog.pg_proc AS routine ON routine.oid = trigger.tgfoid
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND NOT trigger.tgisinternal
        AND (
          trigger.tgenabled <> 'O'
          OR trigger.tgnargs <> 0
          OR (
            trigger.tgname = 'local_pilot_deletion_requests_immutable'
            AND (
              relation.relname <> 'local_pilot_deletion_requests'
              OR routine.proname <> 'pa_local_pilot_reject_deletion_receipt_mutation'
              OR trigger.tgtype <> 27
            )
          )
          OR (
            trigger.tgname = 'local_pilot_households_stop_use_transition'
            AND (
              relation.relname <> 'local_pilot_households'
              OR routine.proname <> 'pa_local_pilot_validate_stop_use_transition'
              OR trigger.tgtype <> 19
              OR trigger.tgattr::text <> '2 3'
            )
          )
        )
    )
    OR (SELECT count(*)
        FROM pg_catalog.pg_proc AS routine
        CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
        WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
          AND routine.proname = 'pa_local_pilot_request_household_deletion'
          AND privilege.grantee <> routine.proowner
          AND privilege.grantee = runtime_role_oid
          AND privilege.privilege_type = 'EXECUTE'
          AND NOT privilege.is_grantable) <> 1
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
      WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
        AND routine.proname IN (
          'pa_local_pilot_request_household_deletion',
          'pa_local_pilot_reject_deletion_receipt_mutation',
          'pa_local_pilot_validate_stop_use_transition'
        )
        AND privilege.grantee <> routine.proowner
        AND NOT (
          routine.proname = 'pa_local_pilot_request_household_deletion'
          AND privilege.grantee = runtime_role_oid
          AND privilege.privilege_type = 'EXECUTE'
          AND NOT privilege.is_grantable
        )
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname = 'local_pilot_deletion_requests'
        AND privilege.grantee <> relation.relowner
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion teardown catalog is unsafe';
  END IF;
END;
$deletion_teardown_contract$;

-- FORCE RLS applies to the non-superuser owner. The exclusive locks make this
-- temporary inspection window unobservable, and every failure rolls the flags
-- back together with the transaction.
ALTER TABLE local_pilot_households NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_deletion_requests NO FORCE ROW LEVEL SECURITY;

DO $deletion_pristine_state$
BEGIN
  IF EXISTS (SELECT 1 FROM local_pilot_deletion_requests LIMIT 1)
    OR EXISTS (
      SELECT 1 FROM local_pilot_households
      WHERE status <> 'active' OR stop_use_epoch <> 0
      LIMIT 1
    )
    OR EXISTS (
      SELECT 1 FROM local_pilot_members
      WHERE status <> 'active' OR revoked_at IS NOT NULL
      LIMIT 1
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion teardown refuses committed stop-use state';
  END IF;
END;
$deletion_pristine_state$;

ALTER TABLE local_pilot_households FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_deletion_requests FORCE ROW LEVEL SECURITY;

DROP POLICY local_pilot_deletion_requests_function_select
  ON local_pilot_deletion_requests;
DROP POLICY local_pilot_deletion_requests_function_insert
  ON local_pilot_deletion_requests;
DROP POLICY local_pilot_households_deletion_function_select
  ON local_pilot_households;
DROP POLICY local_pilot_households_deletion_function_update
  ON local_pilot_households;
DROP POLICY local_pilot_members_deletion_function_select
  ON local_pilot_members;
DROP POLICY local_pilot_members_deletion_function_update
  ON local_pilot_members;

DROP TRIGGER local_pilot_deletion_requests_immutable
  ON local_pilot_deletion_requests;
DROP TRIGGER local_pilot_households_stop_use_transition
  ON local_pilot_households;

REVOKE ALL ON FUNCTION pa_local_pilot_request_household_deletion(uuid)
  FROM PUBLIC;
DROP FUNCTION pa_local_pilot_request_household_deletion(uuid);
DROP FUNCTION pa_local_pilot_reject_deletion_receipt_mutation();
DROP FUNCTION pa_local_pilot_validate_stop_use_transition();
DROP TABLE local_pilot_deletion_requests;

COMMIT;
