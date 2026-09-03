BEGIN;

-- Join the supported migration runner before inspecting a destructive down
-- target. The lock is re-entrant when the runner already owns its session lock.
SELECT pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtext('parenting-assistant.sql-migrations.v1'),
  pg_catalog.hashtext(pg_catalog.current_schema())
);

DO $purge_teardown_identity$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role',
    true
  );
  maintenance_role pg_catalog.pg_roles%ROWTYPE;
BEGIN
  SELECT role.* INTO maintenance_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = maintenance_role_name;

  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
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
    OR maintenance_role.oid IS NULL
    OR NOT maintenance_role.rolcanlogin
    OR maintenance_role.rolsuper
    OR maintenance_role.rolbypassrls
    OR maintenance_role.rolcreatedb
    OR maintenance_role.rolcreaterole
    OR maintenance_role.rolinherit
    OR maintenance_role.rolreplication
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_db_role_setting AS role_setting
      WHERE role_setting.setrole = maintenance_role.oid
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot purge teardown identity is unsafe';
  END IF;
END;
$purge_teardown_identity$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_login_proofs,
  local_pilot_turns,
  local_pilot_deletion_requests,
  local_pilot_purge_receipts
IN ACCESS EXCLUSIVE MODE;

DO $purge_teardown_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role',
    true
  );
  maintenance_role_oid oid;
BEGIN
  SELECT role.oid INTO maintenance_role_oid
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = maintenance_role_name;

  IF maintenance_role_oid IS NULL
    OR (SELECT count(*)
        FROM pg_catalog.pg_class AS relation
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND relation.relkind = 'r') <> 7
    OR (SELECT count(*)
        FROM pg_catalog.pg_class AS relation
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND relation.relname IN (
            'local_pilot_households',
            'local_pilot_members',
            'local_pilot_login_proofs',
            'local_pilot_turns',
            'local_pilot_deletion_requests',
            'local_pilot_purge_receipts'
          )
          AND relation.relkind = 'r'
          AND relation.relowner = current_user::pg_catalog.regrole
          AND relation.relrowsecurity
          AND relation.relforcerowsecurity) <> 6
    OR (SELECT count(*) = 10
               AND count(*) FILTER (
                 WHERE attribute.attnum = 1 AND attribute.attname = 'purge_request_id'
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
                   AND attribute.attname = 'deletion_request_id'
                   AND attribute.atttypid = 'uuid'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 4
                   AND attribute.attname = 'requested_by_member_id'
                   AND attribute.atttypid = 'uuid'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 5 AND attribute.attname = 'stop_use_epoch'
                   AND attribute.atttypid = 'bigint'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 6 AND attribute.attname = 'purge_epoch'
                   AND attribute.atttypid = 'bigint'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 7 AND attribute.attname = 'watermark_sequence'
                   AND attribute.atttypid = 'bigint'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 8 AND attribute.attname = 'status'
                   AND attribute.atttypid = 'text'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 9 AND attribute.attname = 'stopped_at'
                   AND attribute.atttypid = 'timestamptz'::pg_catalog.regtype
                   AND attribute.attnotnull
               ) = 1
               AND count(*) FILTER (
                 WHERE attribute.attnum = 10 AND attribute.attname = 'purged_at'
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
          AND relation.relname = 'local_pilot_purge_receipts'
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped) IS NOT TRUE
    OR (SELECT count(*)
        FROM pg_catalog.pg_constraint AS constraint_row
        JOIN pg_catalog.pg_class AS relation ON relation.oid = constraint_row.conrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND relation.relname = 'local_pilot_purge_receipts'
          AND constraint_row.conname IN (
            'local_pilot_purge_receipts_pkey',
            'local_pilot_purge_receipts_purge_request_id_uuidv7',
            'local_pilot_purge_receipts_status_check',
            'local_pilot_purge_receipts_stop_use_epoch_check',
            'local_pilot_purge_receipts_purge_epoch_check',
            'local_pilot_purge_receipts_watermark_sequence_check',
            'local_pilot_purge_receipts_household_unique',
            'local_pilot_purge_receipts_actor_fk',
            'local_pilot_purge_receipts_deletion_request_fk',
            'local_pilot_purge_receipts_time_check'
          )) <> 10
    OR NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.oid =
        (pg_catalog.quote_ident(pilot_schema_name) ||
         '.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)')::pg_catalog.regprocedure
        AND routine.proowner = current_user::pg_catalog.regrole
        AND routine.prosecdef
        AND routine.provolatile = 'v'
        AND routine.proisstrict
        AND routine.proparallel = 'u'
        AND routine.proconfig = ARRAY['search_path=pg_catalog']::text[]
        AND routine.prokind = 'f'
        AND routine.proretset
        AND routine.prorettype = 'record'::pg_catalog.regtype
        AND pg_catalog.pg_get_function_identity_arguments(routine.oid) =
          'p_purge_request_id uuid, p_household_id uuid, p_deletion_request_id uuid, p_requested_by_member_id uuid, p_stop_use_epoch bigint, p_purge_epoch bigint, p_watermark_sequence bigint, p_stopped_at timestamp with time zone, p_purged_at timestamp with time zone'
        AND pg_catalog.pg_get_function_result(routine.oid) =
          'TABLE(result_purge_request_id uuid, result_household_id uuid, result_deletion_request_id uuid, result_requested_by_member_id uuid, result_stop_use_epoch bigint, result_purge_epoch bigint, result_watermark_sequence bigint, result_status text, result_stopped_at timestamp with time zone, result_purged_at timestamp with time zone)'
    )
    OR (SELECT count(*)
        FROM pg_catalog.pg_proc AS routine
        WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace) <> 9
    OR NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.oid =
        (pg_catalog.quote_ident(pilot_schema_name) ||
         '.pa_local_pilot_reject_purge_receipt_mutation()')::pg_catalog.regprocedure
        AND routine.proowner = current_user::pg_catalog.regrole
        AND NOT routine.prosecdef
        AND NOT routine.proisstrict
        AND NOT routine.proretset
        AND routine.pronargs = 0
        AND routine.prorettype = 'trigger'::pg_catalog.regtype
        AND routine.provolatile = 'v'
        AND routine.proparallel = 'u'
        AND routine.proconfig = ARRAY['search_path=pg_catalog']::text[]
        AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
        AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
        AND pg_catalog.md5(pg_catalog.btrim(pg_catalog.regexp_replace(
              routine.prosrc, '[[:space:]]+', ' ', 'g'
            ))) = '89bb95805c2155a7f7078635e88c7f23'
    )
    OR NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.oid =
        (pg_catalog.quote_ident(pilot_schema_name) ||
         '.pa_local_pilot_reject_deletion_receipt_mutation()')::pg_catalog.regprocedure
        AND routine.proowner = current_user::pg_catalog.regrole
        AND NOT routine.prosecdef
        AND NOT routine.proisstrict
        AND NOT routine.proretset
        AND routine.pronargs = 0
        AND routine.prorettype = 'trigger'::pg_catalog.regtype
        AND routine.provolatile = 'v'
        AND routine.proparallel = 'u'
        AND routine.proconfig = ARRAY['search_path=pg_catalog']::text[]
        AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
        AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
        AND pg_catalog.md5(pg_catalog.btrim(pg_catalog.regexp_replace(
              routine.prosrc, '[[:space:]]+', ' ', 'g'
            ))) = '820318b6c58af7ea87a9ab68ae76df80'
    )
    OR (SELECT count(*)
        FROM pg_catalog.pg_policy AS policy
        JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace) <> 35
    OR (SELECT count(*)
        FROM pg_catalog.pg_policy AS policy
        JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND policy.polname IN (
            'local_pilot_purge_receipts_function_select',
            'local_pilot_purge_receipts_function_lock',
            'local_pilot_purge_receipts_function_insert',
            'local_pilot_households_purge_function_select',
            'local_pilot_households_purge_function_update',
            'local_pilot_members_purge_function_select',
            'local_pilot_members_purge_function_update',
            'local_pilot_deletion_requests_purge_function_select',
            'local_pilot_deletion_requests_purge_function_lock',
            'local_pilot_deletion_requests_purge_function_insert',
            'local_pilot_login_proofs_purge_function_select',
            'local_pilot_login_proofs_purge_function_delete',
            'local_pilot_turns_purge_function_select',
            'local_pilot_turns_purge_function_delete'
          )
          AND policy.polpermissive
          AND policy.polroles = ARRAY[current_user::pg_catalog.regrole]::oid[]) <> 14
    OR (SELECT count(*)
        FROM pg_catalog.pg_trigger AS trigger
        JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND NOT trigger.tgisinternal) <> 5
    OR (SELECT count(*)
        FROM pg_catalog.pg_trigger AS trigger
        JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
        WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
          AND NOT trigger.tgisinternal
          AND trigger.tgname IN (
            'local_pilot_deletion_requests_immutable',
            'local_pilot_households_stop_use_transition',
            'local_pilot_deletion_requests_immutable_truncate',
            'local_pilot_purge_receipts_immutable',
            'local_pilot_purge_receipts_immutable_truncate'
          )) <> 5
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
          OR (
            trigger.tgname = 'local_pilot_deletion_requests_immutable_truncate'
            AND (
              relation.relname <> 'local_pilot_deletion_requests'
              OR routine.proname <> 'pa_local_pilot_reject_deletion_receipt_mutation'
              OR trigger.tgtype <> 34
            )
          )
          OR (
            trigger.tgname = 'local_pilot_purge_receipts_immutable'
            AND (
              relation.relname <> 'local_pilot_purge_receipts'
              OR routine.proname <> 'pa_local_pilot_reject_purge_receipt_mutation'
              OR trigger.tgtype <> 27
            )
          )
          OR (
            trigger.tgname = 'local_pilot_purge_receipts_immutable_truncate'
            AND (
              relation.relname <> 'local_pilot_purge_receipts'
              OR routine.proname <> 'pa_local_pilot_reject_purge_receipt_mutation'
              OR trigger.tgtype <> 34
            )
          )
        )
    )
    OR NOT pg_catalog.has_schema_privilege(
      maintenance_role_oid,
      pilot_schema_name,
      'USAGE'
    )
    OR pg_catalog.has_schema_privilege(
      maintenance_role_oid,
      pilot_schema_name,
      'CREATE'
    )
    OR NOT pg_catalog.has_function_privilege(
      maintenance_role_oid,
      (pg_catalog.quote_ident(pilot_schema_name) ||
       '.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)')::pg_catalog.regprocedure,
      'EXECUTE'
    )
    OR (SELECT count(*) = 1
               AND bool_and(privilege.grantee = maintenance_role_oid)
               AND bool_and(privilege.privilege_type = 'EXECUTE')
               AND bool_and(NOT privilege.is_grantable)
        FROM pg_catalog.pg_proc AS target_routine
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          COALESCE(
            target_routine.proacl,
            pg_catalog.acldefault('f', target_routine.proowner)
          )
        ) AS privilege
        WHERE target_routine.oid =
          (pg_catalog.quote_ident(pilot_schema_name) ||
           '.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)')::pg_catalog.regprocedure
       ) IS NOT TRUE
    OR pg_catalog.has_function_privilege(
      maintenance_role_oid,
      (pg_catalog.quote_ident(pilot_schema_name) ||
       '.pa_local_pilot_reject_purge_receipt_mutation()')::pg_catalog.regprocedure,
      'EXECUTE'
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND (
          pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'SELECT')
          OR pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'INSERT')
          OR pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'UPDATE')
          OR pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'DELETE')
          OR pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'TRUNCATE')
          OR pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'REFERENCES')
          OR pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'TRIGGER')
          OR pg_catalog.has_table_privilege(maintenance_role_oid, relation.oid, 'MAINTAIN')
          OR pg_catalog.has_any_column_privilege(maintenance_role_oid, relation.oid, 'SELECT')
          OR pg_catalog.has_any_column_privilege(maintenance_role_oid, relation.oid, 'INSERT')
          OR pg_catalog.has_any_column_privilege(maintenance_role_oid, relation.oid, 'UPDATE')
          OR pg_catalog.has_any_column_privilege(maintenance_role_oid, relation.oid, 'REFERENCES')
        )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot purge teardown contract is unsafe';
  END IF;
END;
$purge_teardown_contract$;

-- Owner visibility is opened only behind the exact ACCESS EXCLUSIVE lock set.
-- A rollback restores FORCE automatically if any evidence refuses teardown.
ALTER TABLE local_pilot_households NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_purge_receipts NO FORCE ROW LEVEL SECURITY;

DO $purge_teardown_state$
BEGIN
  IF EXISTS (SELECT 1 FROM local_pilot_purge_receipts LIMIT 1)
    OR EXISTS (
      SELECT 1 FROM local_pilot_households
      WHERE status = 'deleted'
      LIMIT 1
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot purge evidence forbids schema downgrade';
  END IF;
END;
$purge_teardown_state$;

ALTER TABLE local_pilot_households FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_purge_receipts FORCE ROW LEVEL SECURITY;

DO $purge_revoke$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role',
    true
  );
BEGIN
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %1$I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %2$I',
    pilot_schema_name,
    maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE USAGE ON SCHEMA %1$I FROM %2$I',
    pilot_schema_name,
    maintenance_role_name
  );
END;
$purge_revoke$;

DROP POLICY local_pilot_purge_receipts_function_select
  ON local_pilot_purge_receipts;
DROP POLICY local_pilot_purge_receipts_function_lock
  ON local_pilot_purge_receipts;
DROP POLICY local_pilot_purge_receipts_function_insert
  ON local_pilot_purge_receipts;
DROP POLICY local_pilot_households_purge_function_select
  ON local_pilot_households;
DROP POLICY local_pilot_households_purge_function_update
  ON local_pilot_households;
DROP POLICY local_pilot_members_purge_function_select
  ON local_pilot_members;
DROP POLICY local_pilot_members_purge_function_update
  ON local_pilot_members;
DROP POLICY local_pilot_deletion_requests_purge_function_select
  ON local_pilot_deletion_requests;
DROP POLICY local_pilot_deletion_requests_purge_function_lock
  ON local_pilot_deletion_requests;
DROP POLICY local_pilot_deletion_requests_purge_function_insert
  ON local_pilot_deletion_requests;
DROP POLICY local_pilot_login_proofs_purge_function_select
  ON local_pilot_login_proofs;
DROP POLICY local_pilot_login_proofs_purge_function_delete
  ON local_pilot_login_proofs;
DROP POLICY local_pilot_turns_purge_function_select
  ON local_pilot_turns;
DROP POLICY local_pilot_turns_purge_function_delete
  ON local_pilot_turns;

DROP TRIGGER local_pilot_purge_receipts_immutable
  ON local_pilot_purge_receipts;
DROP TRIGGER local_pilot_purge_receipts_immutable_truncate
  ON local_pilot_purge_receipts;
DROP TRIGGER local_pilot_deletion_requests_immutable_truncate
  ON local_pilot_deletion_requests;
DROP FUNCTION pa_local_pilot_apply_purge_watermark(
  uuid, uuid, uuid, uuid, bigint, bigint, bigint, timestamptz, timestamptz
);
DROP FUNCTION pa_local_pilot_reject_purge_receipt_mutation();
DROP TABLE local_pilot_purge_receipts;

COMMIT;
