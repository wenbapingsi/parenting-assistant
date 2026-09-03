BEGIN;

-- This standalone expansion adds one recovery-only authority. The maintenance
-- role is an externally bootstrapped direct LOGIN identity which is never
-- mounted into the API composition. Before this migration it has only database
-- CONNECT; this transaction adds schema USAGE and one SECURITY DEFINER EXECUTE.
DO $purge_bootstrap_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting('app.local_pilot_maintenance_role', true);
  maintenance_role pg_catalog.pg_roles%ROWTYPE;
  migration_role pg_catalog.pg_roles%ROWTYPE;
  schema_owner oid;
BEGIN
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR pilot_schema_name LIKE 'pg\_%' ESCAPE '\'
    OR pilot_schema_name IN ('public', 'information_schema')
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name LIKE 'pg\_%' ESCAPE '\'
    OR issuer_role_name IS NULL
    OR issuer_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR issuer_role_name LIKE 'pg\_%' ESCAPE '\'
    OR maintenance_role_name IS NULL
    OR maintenance_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR maintenance_role_name LIKE 'pg\_%' ESCAPE '\'
    OR maintenance_role_name IN ('public', runtime_role_name, issuer_role_name)
    OR runtime_role_name = issuer_role_name
    OR pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[] THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot purge migration coordinates are unsafe';
  END IF;

  SELECT role.* INTO maintenance_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = maintenance_role_name;
  SELECT role.* INTO migration_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = current_user;
  SELECT namespace.nspowner INTO schema_owner
  FROM pg_catalog.pg_namespace AS namespace
  WHERE namespace.nspname = pilot_schema_name;

  IF current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR schema_owner IS NULL
    OR schema_owner <> current_user::pg_catalog.regrole
    OR (SELECT database.datdba
        FROM pg_catalog.pg_database AS database
        WHERE database.datname = pg_catalog.current_database())
       <> current_user::pg_catalog.regrole
    OR NOT migration_role.rolcanlogin
    OR migration_role.rolsuper
    OR migration_role.rolbypassrls
    OR migration_role.rolcreatedb
    OR migration_role.rolcreaterole
    OR migration_role.rolinherit
    OR migration_role.rolreplication
    OR maintenance_role.oid IS NULL
    OR NOT maintenance_role.rolcanlogin
    OR maintenance_role.rolsuper
    OR maintenance_role.rolbypassrls
    OR maintenance_role.rolcreatedb
    OR maintenance_role.rolcreaterole
    OR maintenance_role.rolinherit
    OR maintenance_role.rolreplication
    OR maintenance_role.oid = current_user::pg_catalog.regrole
    OR NOT pg_catalog.has_database_privilege(
      maintenance_role.oid,
      pg_catalog.current_database(),
      'CONNECT'
    )
    OR pg_catalog.has_database_privilege(
      maintenance_role.oid,
      pg_catalog.current_database(),
      'CREATE'
    )
    OR pg_catalog.has_database_privilege(
      maintenance_role.oid,
      pg_catalog.current_database(),
      'TEMP'
    )
    OR pg_catalog.has_schema_privilege(maintenance_role.oid, pilot_schema_name, 'USAGE')
    OR pg_catalog.has_schema_privilege(maintenance_role.oid, pilot_schema_name, 'CREATE')
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members AS membership
      WHERE membership.member IN (
              maintenance_role.oid,
              current_user::pg_catalog.regrole,
              runtime_role_name::pg_catalog.regrole,
              issuer_role_name::pg_catalog.regrole
            )
         OR membership.roleid IN (
              maintenance_role.oid,
              current_user::pg_catalog.regrole,
              runtime_role_name::pg_catalog.regrole,
              issuer_role_name::pg_catalog.regrole
            )
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_parameter_acl AS parameter_acl
      WHERE pg_catalog.has_parameter_privilege(
              maintenance_role.oid,
              parameter_acl.parname,
              'SET'
            )
         OR pg_catalog.has_parameter_privilege(
              maintenance_role.oid,
              parameter_acl.parname,
              'ALTER SYSTEM'
            )
    )
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace AS namespace
      WHERE namespace.nspowner = maintenance_role.oid
    )
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class AS relation
      WHERE relation.relowner = maintenance_role.oid
    )
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc AS routine
      WHERE routine.proowner = maintenance_role.oid
    )
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_type AS type_row
      WHERE type_row.typowner = maintenance_role.oid
    )
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_db_role_setting AS role_setting
      WHERE role_setting.setrole = maintenance_role.oid
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_default_acl AS default_acl
      CROSS JOIN LATERAL pg_catalog.aclexplode(default_acl.defaclacl) AS privilege
      WHERE default_acl.defaclrole = current_user::pg_catalog.regrole
        AND default_acl.defaclobjtype IN ('r', 'S', 'f')
        AND default_acl.defaclnamespace IN (
          0,
          pilot_schema_name::pg_catalog.regnamespace
        )
        AND privilege.grantee NOT IN (0, current_user::pg_catalog.regrole)
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND (
          pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'SELECT')
          OR pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'INSERT')
          OR pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'UPDATE')
          OR pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'DELETE')
          OR pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'TRUNCATE')
          OR pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'REFERENCES')
          OR pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'TRIGGER')
          OR pg_catalog.has_table_privilege(maintenance_role.oid, relation.oid, 'MAINTAIN')
          OR pg_catalog.has_any_column_privilege(maintenance_role.oid, relation.oid, 'SELECT')
          OR pg_catalog.has_any_column_privilege(maintenance_role.oid, relation.oid, 'INSERT')
          OR pg_catalog.has_any_column_privilege(maintenance_role.oid, relation.oid, 'UPDATE')
          OR pg_catalog.has_any_column_privilege(maintenance_role.oid, relation.oid, 'REFERENCES')
        )
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
        AND pg_catalog.has_function_privilege(maintenance_role.oid, routine.oid, 'EXECUTE')
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot maintenance identity is unsafe';
  END IF;

  IF (SELECT count(*)
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relkind IN ('r', 'p')
        AND relation.relname IN (
          'schema_migrations',
          'local_pilot_households',
          'local_pilot_members',
          'local_pilot_login_proofs',
          'local_pilot_turns',
          'local_pilot_deletion_requests'
        )) <> 6
    OR (SELECT pg_catalog.array_agg(migration.name ORDER BY migration.name)
        FROM schema_migrations AS migration)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql'
       ]::text[]
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname = 'local_pilot_purge_receipts'
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
        AND routine.proname IN (
          'pa_local_pilot_apply_purge_watermark',
          'pa_local_pilot_reject_purge_receipt_mutation'
        )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot purge migration requires the exact prior contract';
  END IF;
END;
$purge_bootstrap_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_login_proofs,
  local_pilot_turns,
  local_pilot_deletion_requests
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE local_pilot_purge_receipts (
  purge_request_id uuid PRIMARY KEY
    CONSTRAINT local_pilot_purge_receipts_purge_request_id_uuidv7
    CHECK (
      substring(purge_request_id::text FROM 15 FOR 1) = '7'
      AND substring(purge_request_id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  household_id uuid NOT NULL,
  deletion_request_id uuid NOT NULL,
  requested_by_member_id uuid NOT NULL,
  stop_use_epoch bigint NOT NULL
    CONSTRAINT local_pilot_purge_receipts_stop_use_epoch_check
    CHECK (stop_use_epoch = 1),
  purge_epoch bigint NOT NULL
    CONSTRAINT local_pilot_purge_receipts_purge_epoch_check
    CHECK (purge_epoch = 1),
  watermark_sequence bigint NOT NULL
    CONSTRAINT local_pilot_purge_receipts_watermark_sequence_check
    CHECK (watermark_sequence = 2),
  status text NOT NULL
    CONSTRAINT local_pilot_purge_receipts_status_check
    CHECK (status = 'active_payload_purged'),
  stopped_at timestamptz NOT NULL,
  purged_at timestamptz NOT NULL,
  CONSTRAINT local_pilot_purge_receipts_household_unique UNIQUE (household_id),
  CONSTRAINT local_pilot_purge_receipts_actor_fk
    FOREIGN KEY (household_id, requested_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_purge_receipts_deletion_request_fk
    FOREIGN KEY (deletion_request_id)
    REFERENCES local_pilot_deletion_requests (request_id),
  CONSTRAINT local_pilot_purge_receipts_time_check CHECK (stopped_at <= purged_at)
);

COMMENT ON TABLE local_pilot_purge_receipts IS
  'Immutable exact ten-field synthetic payload-purge receipt. It stores no body, ciphertext, count, fingerprint, proof, token, credential, archive path or digest, provider coordinate, reason, IP, header, client timestamp, or free-form metadata.';

DO $purge_functions$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role',
    true
  );
  migration_role_name text := current_user;
BEGIN
  EXECUTE pg_catalog.format(
    $ddl$
      CREATE FUNCTION %1$I.pa_local_pilot_reject_purge_receipt_mutation()
      RETURNS trigger
      LANGUAGE plpgsql
      VOLATILE
      PARALLEL UNSAFE
      SECURITY INVOKER
      SET search_path = pg_catalog
      AS $function$
      BEGIN
        RAISE EXCEPTION USING
          ERRCODE = '55000',
          MESSAGE = 'local pilot purge receipt is immutable';
      END;
      $function$
    $ddl$,
    pilot_schema_name
  );

  EXECUTE pg_catalog.format(
    $ddl$
      CREATE FUNCTION %1$I.pa_local_pilot_apply_purge_watermark(
        p_purge_request_id uuid,
        p_household_id uuid,
        p_deletion_request_id uuid,
        p_requested_by_member_id uuid,
        p_stop_use_epoch bigint,
        p_purge_epoch bigint,
        p_watermark_sequence bigint,
        p_stopped_at timestamptz,
        p_purged_at timestamptz
      )
      RETURNS TABLE (
        result_purge_request_id uuid,
        result_household_id uuid,
        result_deletion_request_id uuid,
        result_requested_by_member_id uuid,
        result_stop_use_epoch bigint,
        result_purge_epoch bigint,
        result_watermark_sequence bigint,
        result_status text,
        result_stopped_at timestamptz,
        result_purged_at timestamptz
      )
      LANGUAGE plpgsql
      VOLATILE
      STRICT
      PARALLEL UNSAFE
      SECURITY DEFINER
      SET search_path = pg_catalog
      AS $function$
      DECLARE
        existing_purge %1$I.local_pilot_purge_receipts%%ROWTYPE;
        deletion_receipt %1$I.local_pilot_deletion_requests%%ROWTYPE;
        household_state %1$I.local_pilot_households%%ROWTYPE;
        purge_found boolean := false;
        deletion_found boolean := false;
        purge_coordinate_count integer;
        deletion_coordinate_count integer;
        member_count integer;
        husband_count integer;
        wife_count integer;
        actor_husband_count integer;
        active_count integer;
        revoked_count integer;
        initial_version_count integer;
        stopped_version_count integer;
        stopped_time_count integer;
        created_before_stop_count integer;
        updated_before_stop_count integer;
        fixed_member_coordinate_count integer;
        affected_rows integer;
      BEGIN
        IF current_user <> %3$L
          OR current_user <> pg_catalog.pg_get_userbyid(
             (SELECT routine.proowner
              FROM pg_catalog.pg_proc AS routine
              WHERE routine.oid =
                '%1$I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure)
          )
          OR session_user <> %2$L
          OR pg_catalog.current_setting('role') <> 'none' THEN
          RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'local pilot purge maintenance authority is unavailable';
        END IF;

        IF NOT (SELECT count(*) = 3
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0001_local_pilot_rls_contract.up.sql'
                           AND migration.checksum =
                               '645e538a7ea6356b3283ac2d1e6421722a9a6b98befc324f050c157b58958fd7'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0002_local_pilot_deletion_stop_use.up.sql'
                           AND migration.checksum =
                               'c40e9f5e091bedeed9a722e32ab48b8b7d9c941e7662217c5ef2985532b7d3ae'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0003_local_pilot_purge_restore.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                FROM %1$I.schema_migrations AS migration)
          OR EXISTS (
            SELECT 1
            FROM %1$I.schema_migrations AS migration
            WHERE migration.applied_at > statement_timestamp()
          ) THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge migration ledger is unsafe';
        END IF;

        IF substring(p_purge_request_id::text FROM 15 FOR 1) <> '7'
          OR substring(p_purge_request_id::text FROM 20 FOR 1) NOT IN ('8', '9', 'a', 'b')
          OR substring(p_household_id::text FROM 15 FOR 1) <> '7'
          OR substring(p_household_id::text FROM 20 FOR 1) NOT IN ('8', '9', 'a', 'b')
          OR substring(p_deletion_request_id::text FROM 15 FOR 1) <> '7'
          OR substring(p_deletion_request_id::text FROM 20 FOR 1) NOT IN ('8', '9', 'a', 'b')
          OR substring(p_requested_by_member_id::text FROM 15 FOR 1) <> '7'
          OR substring(p_requested_by_member_id::text FROM 20 FOR 1) NOT IN ('8', '9', 'a', 'b')
          OR p_purge_request_id IN (
            p_household_id,
            p_deletion_request_id,
            p_requested_by_member_id
          )
          OR p_deletion_request_id IN (p_household_id, p_requested_by_member_id)
          OR p_household_id = p_requested_by_member_id
          OR p_household_id <> '00000000-0000-7000-8000-000000000041'::uuid
          OR p_requested_by_member_id <> '00000000-0000-7000-8000-000000000042'::uuid
          OR p_stop_use_epoch <> 1
          OR p_purge_epoch <> 1
          OR p_watermark_sequence <> 2
          OR NOT pg_catalog.isfinite(p_stopped_at)
          OR NOT pg_catalog.isfinite(p_purged_at)
          OR p_stopped_at <> pg_catalog.date_trunc('milliseconds', p_stopped_at)
          OR p_purged_at <> pg_catalog.date_trunc('milliseconds', p_purged_at)
          OR p_purged_at < p_stopped_at
          OR p_purged_at > pg_catalog.date_trunc('milliseconds', statement_timestamp()) THEN
          RAISE EXCEPTION USING
            ERRCODE = '22023',
            MESSAGE = 'local pilot purge watermark is invalid';
        END IF;

        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtext('parenting-assistant.local-pilot-purge-watermark.v1'),
          pg_catalog.hashtext(p_household_id::text)
        );

        -- Fixed root-to-leaf row-lock order: household, sorted members,
        -- deletion receipt coordinates, then purge receipt coordinates.
        SELECT household.* INTO household_state
        FROM %1$I.local_pilot_households AS household
        WHERE household.id = p_household_id
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge household is unavailable';
        END IF;
        IF (SELECT count(*) FROM %1$I.local_pilot_households) <> 1 THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge refuses unexpected household authority';
        END IF;

        SELECT
          count(*)::integer,
          count(*) FILTER (WHERE locked.relationship = 'husband')::integer,
          count(*) FILTER (WHERE locked.relationship = 'wife')::integer,
          count(*) FILTER (
            WHERE locked.id = p_requested_by_member_id
              AND locked.relationship = 'husband'
          )::integer,
          count(*) FILTER (WHERE locked.status = 'active')::integer,
          count(*) FILTER (WHERE locked.status = 'revoked')::integer,
          count(*) FILTER (WHERE locked.version = 1)::integer,
          count(*) FILTER (WHERE locked.version = 2)::integer,
          count(*) FILTER (
            WHERE pg_catalog.date_trunc('milliseconds', locked.revoked_at) = p_stopped_at
              AND pg_catalog.date_trunc('milliseconds', locked.updated_at) = p_stopped_at
          )::integer,
          count(*) FILTER (WHERE locked.created_at <= p_stopped_at)::integer,
          count(*) FILTER (WHERE locked.updated_at <= p_stopped_at)::integer,
          count(*) FILTER (
            WHERE (
              locked.id = '00000000-0000-7000-8000-000000000042'::uuid
              AND locked.relationship = 'husband'
            ) OR (
              locked.id = '00000000-0000-7000-8000-000000000043'::uuid
              AND locked.relationship = 'wife'
            )
          )::integer
        INTO member_count, husband_count, wife_count, actor_husband_count,
          active_count, revoked_count, initial_version_count, stopped_version_count,
          stopped_time_count, created_before_stop_count, updated_before_stop_count,
          fixed_member_coordinate_count
        FROM (
          SELECT member.*
          FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = p_household_id
          ORDER BY member.id
          FOR UPDATE
        ) AS locked;

        IF member_count <> 2
          OR husband_count <> 1
          OR wife_count <> 1
          OR actor_husband_count <> 1
          OR created_before_stop_count <> 2
          OR fixed_member_coordinate_count <> 2
          OR (SELECT count(*) FROM %1$I.local_pilot_members) <> 2 THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge member authority is inconsistent';
        END IF;

        SELECT count(*)::integer INTO deletion_coordinate_count
        FROM (
          SELECT request.request_id
          FROM %1$I.local_pilot_deletion_requests AS request
          WHERE request.request_id = p_deletion_request_id
             OR request.household_id = p_household_id
          ORDER BY request.request_id
          FOR UPDATE
        ) AS locked_deletion;

        SELECT request.* INTO deletion_receipt
        FROM %1$I.local_pilot_deletion_requests AS request
        WHERE request.request_id = p_deletion_request_id;
        deletion_found := FOUND;
        IF (SELECT count(*) FROM %1$I.local_pilot_deletion_requests)
             <> deletion_coordinate_count
          OR deletion_coordinate_count > 1
          OR (deletion_coordinate_count = 1 AND NOT deletion_found) THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge watermark conflicts with stop-use evidence';
        END IF;
        IF deletion_found THEN
          IF deletion_receipt.household_id <> p_household_id
            OR deletion_receipt.requested_by_member_id <> p_requested_by_member_id
            OR deletion_receipt.status <> 'stop_use_committed'
            OR deletion_receipt.stop_use_epoch <> p_stop_use_epoch
            OR pg_catalog.date_trunc('milliseconds', deletion_receipt.stopped_at)
               <> p_stopped_at THEN
            RAISE EXCEPTION USING
              ERRCODE = '55000',
              MESSAGE = 'local pilot purge watermark conflicts with stop-use evidence';
          END IF;
        END IF;

        SELECT count(*)::integer INTO purge_coordinate_count
        FROM (
          SELECT receipt.purge_request_id
          FROM %1$I.local_pilot_purge_receipts AS receipt
          WHERE receipt.purge_request_id = p_purge_request_id
             OR receipt.household_id = p_household_id
          ORDER BY receipt.purge_request_id
          FOR UPDATE
        ) AS locked_purge;

        SELECT receipt.* INTO existing_purge
        FROM %1$I.local_pilot_purge_receipts AS receipt
        WHERE receipt.purge_request_id = p_purge_request_id;
        purge_found := FOUND;
        IF (SELECT count(*) FROM %1$I.local_pilot_purge_receipts)
             <> purge_coordinate_count
          OR purge_coordinate_count > 1
          OR (purge_coordinate_count = 1 AND NOT purge_found) THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge watermark conflicts with durable evidence';
        END IF;
        IF purge_found THEN
          IF existing_purge.household_id <> p_household_id
            OR existing_purge.deletion_request_id <> p_deletion_request_id
            OR existing_purge.requested_by_member_id <> p_requested_by_member_id
            OR existing_purge.stop_use_epoch <> p_stop_use_epoch
            OR existing_purge.purge_epoch <> p_purge_epoch
            OR existing_purge.watermark_sequence <> p_watermark_sequence
            OR existing_purge.status <> 'active_payload_purged'
            OR existing_purge.stopped_at <> p_stopped_at
            OR existing_purge.purged_at <> p_purged_at
            OR NOT pg_catalog.isfinite(existing_purge.purged_at)
            OR existing_purge.purged_at < existing_purge.stopped_at
            OR existing_purge.purged_at
               <> pg_catalog.date_trunc('milliseconds', existing_purge.purged_at) THEN
            RAISE EXCEPTION USING
              ERRCODE = '55000',
              MESSAGE = 'local pilot purge watermark conflicts with durable evidence';
          END IF;
        END IF;

        IF purge_found THEN
          IF household_state.status <> 'deleted'
            OR household_state.stop_use_epoch <> 1
            OR NOT deletion_found
            OR revoked_count <> 2
            OR stopped_version_count <> 2
            OR stopped_time_count <> 2
            OR pg_catalog.date_trunc('milliseconds', household_state.updated_at)
               <> existing_purge.purged_at THEN
            RAISE EXCEPTION USING
              ERRCODE = '55000',
              MESSAGE = 'local pilot purge replay state is inconsistent';
          END IF;
        ELSIF household_state.status = 'active'
          AND household_state.stop_use_epoch = 0 THEN
          IF deletion_found
            OR active_count <> 2
            OR initial_version_count <> 2
            OR updated_before_stop_count <> 2
            OR household_state.created_at > p_stopped_at
            OR household_state.updated_at > p_stopped_at THEN
            RAISE EXCEPTION USING
              ERRCODE = '55000',
              MESSAGE = 'local pilot restored stop-use state is inconsistent';
          END IF;

          UPDATE %1$I.local_pilot_households AS household
          SET status = 'deleting',
              stop_use_epoch = 1,
              updated_at = p_stopped_at
          WHERE household.id = p_household_id
            AND household.status = 'active'
            AND household.stop_use_epoch = 0;
          GET DIAGNOSTICS affected_rows = ROW_COUNT;
          IF affected_rows <> 1 THEN
            RAISE EXCEPTION USING
              ERRCODE = '55000',
              MESSAGE = 'local pilot restored stop-use transition failed';
          END IF;

          INSERT INTO %1$I.local_pilot_deletion_requests
            (request_id, household_id, requested_by_member_id, status,
             stop_use_epoch, stopped_at)
          VALUES
            (p_deletion_request_id, p_household_id, p_requested_by_member_id,
             'stop_use_committed', 1, p_stopped_at);

          UPDATE %1$I.local_pilot_members AS member
          SET status = 'revoked',
              version = member.version + 1,
              revoked_at = p_stopped_at,
              updated_at = p_stopped_at
          WHERE member.household_id = p_household_id
            AND member.status = 'active'
            AND member.version = 1;
          GET DIAGNOSTICS affected_rows = ROW_COUNT;
          IF affected_rows <> 2 THEN
            RAISE EXCEPTION USING
              ERRCODE = '55000',
              MESSAGE = 'local pilot restored member revocation failed';
          END IF;
        ELSIF household_state.status = 'deleting'
          AND household_state.stop_use_epoch = 1 THEN
          IF NOT deletion_found
            OR revoked_count <> 2
            OR stopped_version_count <> 2
            OR stopped_time_count <> 2
            OR pg_catalog.date_trunc('milliseconds', household_state.updated_at)
               <> p_stopped_at THEN
            RAISE EXCEPTION USING
              ERRCODE = '55000',
              MESSAGE = 'local pilot purge stop-use state is inconsistent';
          END IF;
        ELSE
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge state transition is unavailable';
        END IF;

        IF EXISTS (
          SELECT 1 FROM %1$I.local_pilot_login_proofs AS proof
          WHERE proof.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id <> p_household_id
        ) THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge refuses unexpected payload coordinates';
        END IF;

        DELETE FROM %1$I.local_pilot_login_proofs AS proof
        WHERE proof.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_turns AS turn
        WHERE turn.household_id = p_household_id;

        IF EXISTS (
          SELECT 1 FROM %1$I.local_pilot_login_proofs AS proof
          WHERE proof.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id = p_household_id
        ) THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot active-content purge is incomplete';
        END IF;

        IF purge_found THEN
          RETURN QUERY SELECT existing_purge.*;
          RETURN;
        END IF;

        UPDATE %1$I.local_pilot_households AS household
        SET status = 'deleted',
            updated_at = p_purged_at
        WHERE household.id = p_household_id
          AND household.status = 'deleting'
          AND household.stop_use_epoch = 1;
        GET DIAGNOSTICS affected_rows = ROW_COUNT;
        IF affected_rows <> 1 THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot purge completion transition failed';
        END IF;

        INSERT INTO %1$I.local_pilot_purge_receipts
          (purge_request_id, household_id, deletion_request_id,
           requested_by_member_id, stop_use_epoch, purge_epoch,
           watermark_sequence, status, stopped_at, purged_at)
        VALUES
          (p_purge_request_id, p_household_id, p_deletion_request_id,
           p_requested_by_member_id, p_stop_use_epoch, p_purge_epoch,
           p_watermark_sequence, 'active_payload_purged', p_stopped_at,
           p_purged_at);

        RETURN QUERY SELECT
          p_purge_request_id,
          p_household_id,
          p_deletion_request_id,
          p_requested_by_member_id,
          p_stop_use_epoch,
          p_purge_epoch,
          p_watermark_sequence,
          'active_payload_purged'::text,
          p_stopped_at,
          p_purged_at;
      END;
      $function$
    $ddl$,
    pilot_schema_name,
    maintenance_role_name,
    migration_role_name
  );
END;
$purge_functions$;

CREATE TRIGGER local_pilot_purge_receipts_immutable
BEFORE UPDATE OR DELETE ON local_pilot_purge_receipts
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_reject_purge_receipt_mutation();

CREATE TRIGGER local_pilot_purge_receipts_immutable_truncate
BEFORE TRUNCATE ON local_pilot_purge_receipts
FOR EACH STATEMENT
EXECUTE FUNCTION pa_local_pilot_reject_purge_receipt_mutation();

CREATE TRIGGER local_pilot_deletion_requests_immutable_truncate
BEFORE TRUNCATE ON local_pilot_deletion_requests
FOR EACH STATEMENT
EXECUTE FUNCTION pa_local_pilot_reject_deletion_receipt_mutation();

REVOKE ALL ON TABLE local_pilot_purge_receipts FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_reject_purge_receipt_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_apply_purge_watermark(
  uuid, uuid, uuid, uuid, bigint, bigint, bigint, timestamptz, timestamptz
) FROM PUBLIC;

DO $purge_policy_and_grants$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting('app.local_pilot_maintenance_role', true);
  migration_role_name text := current_user;
BEGIN
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE %1$I.local_pilot_households, %1$I.local_pilot_members, %1$I.local_pilot_login_proofs, %1$I.local_pilot_turns, %1$I.local_pilot_deletion_requests, %1$I.local_pilot_purge_receipts FROM %2$I',
    pilot_schema_name,
    maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION %1$I.pa_local_pilot_reject_purge_receipt_mutation(), %1$I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %2$I, %3$I, %4$I, %5$I',
    pilot_schema_name,
    runtime_role_name,
    issuer_role_name,
    maintenance_role_name,
    migration_role_name
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_purge_receipts_function_select ON %1$I.local_pilot_purge_receipts FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_purge_receipts_function_lock
      ON %1$I.local_pilot_purge_receipts
      FOR UPDATE TO %2$I
      USING (current_user = %2$L AND session_user = %3$L)
      WITH CHECK (false)
    $policy$,
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_purge_receipts_function_insert
      ON %1$I.local_pilot_purge_receipts
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND status = 'active_payload_purged'
        AND stop_use_epoch = 1
        AND purge_epoch = 1
        AND watermark_sequence = 2
        AND stopped_at <= purged_at
      )
    $policy$,
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_households_purge_function_select ON %1$I.local_pilot_households FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_purge_function_update
      ON %1$I.local_pilot_households
      FOR UPDATE TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND status IN ('active', 'deleting', 'deleted')
        AND stop_use_epoch IN (0, 1)
      )
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND status IN ('deleting', 'deleted')
        AND stop_use_epoch = 1
      )
    $policy$,
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_members_purge_function_select ON %1$I.local_pilot_members FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_purge_function_update
      ON %1$I.local_pilot_members
      FOR UPDATE TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND status IN ('active', 'revoked')
      )
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND status = 'revoked'
        AND revoked_at IS NOT NULL
      )
    $policy$,
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_deletion_requests_purge_function_select ON %1$I.local_pilot_deletion_requests FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_deletion_requests_purge_function_lock
      ON %1$I.local_pilot_deletion_requests
      FOR UPDATE TO %2$I
      USING (current_user = %2$L AND session_user = %3$L)
      WITH CHECK (false)
    $policy$,
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_deletion_requests_purge_function_insert
      ON %1$I.local_pilot_deletion_requests
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND status = 'stop_use_committed'
        AND stop_use_epoch = 1
      )
    $policy$,
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_login_proofs_purge_function_select ON %1$I.local_pilot_login_proofs FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_login_proofs_purge_function_delete ON %1$I.local_pilot_login_proofs FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_turns_purge_function_select ON %1$I.local_pilot_turns FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_turns_purge_function_delete ON %1$I.local_pilot_turns FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );

  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA %1$I TO %2$I',
    pilot_schema_name,
    maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) TO %2$I',
    pilot_schema_name,
    maintenance_role_name
  );
END;
$purge_policy_and_grants$;

ALTER TABLE local_pilot_purge_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_purge_receipts FORCE ROW LEVEL SECURITY;

COMMIT;
