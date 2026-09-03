BEGIN;

-- This is an append-only expansion of the exact standalone local-pilot
-- contract. The migration runner binds all three coordinates before entering
-- this transaction; repeat the security-sensitive identity checks here so the
-- SQL cannot be applied safely through a looser caller.
DO $deletion_bootstrap_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  runtime_role pg_catalog.pg_roles%ROWTYPE;
  migration_role pg_catalog.pg_roles%ROWTYPE;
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
    OR issuer_role_name IN ('public', runtime_role_name)
    OR pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[] THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion migration coordinates are unsafe';
  END IF;

  SELECT role.* INTO runtime_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = runtime_role_name;
  SELECT role.* INTO migration_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = current_user;

  IF current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR NOT migration_role.rolcanlogin
    OR migration_role.rolsuper
    OR migration_role.rolbypassrls
    OR migration_role.rolcreatedb
    OR migration_role.rolcreaterole
    OR migration_role.rolinherit
    OR migration_role.rolreplication
    OR runtime_role.oid IS NULL
    OR NOT runtime_role.rolcanlogin
    OR runtime_role.rolsuper
    OR runtime_role.rolbypassrls
    OR runtime_role.rolcreatedb
    OR runtime_role.rolcreaterole
    OR runtime_role.rolinherit
    OR runtime_role.rolreplication
    OR runtime_role.oid = current_user::pg_catalog.regrole
    OR (SELECT namespace.nspowner
        FROM pg_catalog.pg_namespace AS namespace
        WHERE namespace.nspname = pilot_schema_name)
       <> current_user::pg_catalog.regrole
    OR (SELECT database.datdba
        FROM pg_catalog.pg_database AS database
        WHERE database.datname = pg_catalog.current_database())
       <> current_user::pg_catalog.regrole
    OR pg_catalog.pg_has_role(runtime_role.oid, current_user, 'MEMBER')
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members AS membership
      WHERE membership.member IN (runtime_role.oid, current_user::pg_catalog.regrole)
         OR membership.roleid IN (runtime_role.oid, current_user::pg_catalog.regrole)
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion migration identity is unsafe';
  END IF;

  IF (SELECT count(*)
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relkind IN ('r', 'p')
        AND relation.relname IN (
          'schema_migrations',
          'local_pilot_households',
          'local_pilot_login_proofs',
          'local_pilot_members',
          'local_pilot_turns'
        )) <> 5
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname = 'local_pilot_deletion_requests'
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
        AND routine.proname IN (
          'pa_local_pilot_request_household_deletion',
          'pa_local_pilot_reject_deletion_receipt_mutation',
          'pa_local_pilot_validate_stop_use_transition'
        )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion migration requires the exact prior contract';
  END IF;
END;
$deletion_bootstrap_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_login_proofs,
  local_pilot_turns
IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE local_pilot_households NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY;
DO $pristine_deletion_state$
BEGIN
  IF EXISTS (
    SELECT 1 FROM local_pilot_households
    WHERE status <> 'active' OR stop_use_epoch <> 0
    LIMIT 1
  ) OR EXISTS (
    SELECT 1 FROM local_pilot_members
    WHERE status <> 'active' OR revoked_at IS NOT NULL
    LIMIT 1
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion migration refuses pre-existing stop-use state';
  END IF;
END;
$pristine_deletion_state$;
ALTER TABLE local_pilot_households FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members FORCE ROW LEVEL SECURITY;

CREATE TABLE local_pilot_deletion_requests (
  request_id uuid PRIMARY KEY
    CONSTRAINT local_pilot_deletion_requests_id_uuidv7
    CHECK (
      substring(request_id::text FROM 15 FOR 1) = '7'
      AND substring(request_id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  household_id uuid NOT NULL,
  requested_by_member_id uuid NOT NULL,
  status text NOT NULL
    CONSTRAINT local_pilot_deletion_requests_status_check
    CHECK (status = 'stop_use_committed'),
  stop_use_epoch bigint NOT NULL
    CONSTRAINT local_pilot_deletion_requests_epoch_check
    CHECK (stop_use_epoch BETWEEN 1 AND 9223372036854775807),
  stopped_at timestamptz NOT NULL,
  CONSTRAINT local_pilot_deletion_requests_household_unique UNIQUE (household_id),
  CONSTRAINT local_pilot_deletion_requests_actor_fk
    FOREIGN KEY (household_id, requested_by_member_id)
    REFERENCES local_pilot_members (household_id, id)
);

COMMENT ON TABLE local_pilot_deletion_requests IS
  'Immutable body-free receipt for the one local-pilot stop-use transaction. No reason, request body, client timestamp, prompt, credential, token, provider, channel, audit metadata, or family text is stored.';

DO $deletion_functions$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  EXECUTE pg_catalog.format(
    $ddl$
      CREATE FUNCTION %1$I.pa_local_pilot_reject_deletion_receipt_mutation()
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
          MESSAGE = 'local pilot deletion receipt is immutable';
      END;
      $function$
    $ddl$,
    pilot_schema_name
  );

  EXECUTE pg_catalog.format(
    $ddl$
      CREATE FUNCTION %1$I.pa_local_pilot_validate_stop_use_transition()
      RETURNS trigger
      LANGUAGE plpgsql
      VOLATILE
      PARALLEL UNSAFE
      SECURITY INVOKER
      SET search_path = pg_catalog
      AS $function$
      BEGIN
        IF OLD.status = 'active' THEN
          IF NEW.status = 'active' AND NEW.stop_use_epoch = 0 THEN RETURN NEW; END IF;
          IF NEW.status = 'deleting'
            AND OLD.stop_use_epoch = 0
            AND NEW.stop_use_epoch = 1 THEN RETURN NEW; END IF;
        ELSIF OLD.status = 'deleting'
          AND NEW.status IN ('deleting', 'deleted')
          AND NEW.stop_use_epoch = OLD.stop_use_epoch THEN
          RETURN NEW;
        ELSIF OLD.status = 'deleted'
          AND NEW.status = 'deleted'
          AND NEW.stop_use_epoch = OLD.stop_use_epoch THEN
          RETURN NEW;
        END IF;
        RAISE EXCEPTION USING
          ERRCODE = '55000',
          MESSAGE = 'local pilot stop-use transition is invalid';
      END;
      $function$
    $ddl$,
    pilot_schema_name
  );

  EXECUTE pg_catalog.format(
    $ddl$
      CREATE FUNCTION %1$I.pa_local_pilot_request_household_deletion(p_request_id uuid)
      RETURNS TABLE (
        result_request_id uuid,
        result_household_id uuid,
        result_requested_by_member_id uuid,
        result_status text,
        result_stop_use_epoch bigint,
        result_stopped_at timestamptz,
        result_replayed boolean
      )
      LANGUAGE plpgsql
      VOLATILE
      STRICT
      PARALLEL UNSAFE
      SECURITY DEFINER
      SET search_path = pg_catalog
      AS $function$
      DECLARE
        household_scope uuid := %1$I.pa_local_pilot_current_household_id();
        member_scope uuid := %1$I.pa_local_pilot_current_member_id();
        existing_request %1$I.local_pilot_deletion_requests%%ROWTYPE;
        locked_member_count integer;
        locked_husband_count integer;
        locked_wife_count integer;
        actor_husband_count integer;
        transitioned_epoch bigint;
        stopped_at_value timestamptz;
        affected_rows integer;
      BEGIN
        IF current_user <> pg_catalog.pg_get_userbyid(
             (SELECT routine.proowner
              FROM pg_catalog.pg_proc AS routine
              WHERE routine.oid =
                '%1$I.pa_local_pilot_request_household_deletion(uuid)'::pg_catalog.regprocedure)
          )
          OR session_user <> %2$L
          OR pg_catalog.current_setting('role') <> 'none'
          OR household_scope IS NULL
          OR member_scope IS NULL THEN
          RETURN;
        END IF;

        SELECT request.* INTO existing_request
        FROM %1$I.local_pilot_deletion_requests AS request
        WHERE request.request_id = p_request_id;
        IF FOUND THEN
          IF existing_request.household_id <> household_scope THEN
            RAISE EXCEPTION USING
              ERRCODE = '23505',
              MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
          END IF;
          IF existing_request.requested_by_member_id <> member_scope THEN RETURN; END IF;
          RETURN QUERY SELECT
            existing_request.request_id,
            existing_request.household_id,
            existing_request.requested_by_member_id,
            existing_request.status,
            existing_request.stop_use_epoch,
            existing_request.stopped_at,
            true;
          RETURN;
        END IF;

        SELECT request.* INTO existing_request
        FROM %1$I.local_pilot_deletion_requests AS request
        WHERE request.household_id = household_scope;
        IF FOUND THEN
          IF existing_request.requested_by_member_id <> member_scope THEN RETURN; END IF;
          RAISE EXCEPTION USING
            ERRCODE = '23505',
            MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
        END IF;

        PERFORM 1
        FROM %1$I.local_pilot_households AS household
        WHERE household.id = household_scope
          AND household.status = 'active'
          AND household.stop_use_epoch = 0
        FOR UPDATE;
        IF NOT FOUND THEN
          SELECT request.* INTO existing_request
          FROM %1$I.local_pilot_deletion_requests AS request
          WHERE request.request_id = p_request_id;
          IF FOUND AND existing_request.household_id <> household_scope THEN
            RAISE EXCEPTION USING
              ERRCODE = '23505',
              MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
          ELSIF FOUND AND existing_request.requested_by_member_id <> member_scope THEN
            RETURN;
          ELSIF FOUND THEN
            RETURN QUERY SELECT
              existing_request.request_id,
              existing_request.household_id,
              existing_request.requested_by_member_id,
              existing_request.status,
              existing_request.stop_use_epoch,
              existing_request.stopped_at,
              true;
            RETURN;
          END IF;
          SELECT request.* INTO existing_request
          FROM %1$I.local_pilot_deletion_requests AS request
          WHERE request.household_id = household_scope;
          IF FOUND THEN
            IF existing_request.requested_by_member_id <> member_scope THEN RETURN; END IF;
            RAISE EXCEPTION USING
              ERRCODE = '23505',
              MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
          END IF;
          RETURN;
        END IF;

        SELECT
          count(*)::integer,
          count(*) FILTER (WHERE locked.relationship = 'husband')::integer,
          count(*) FILTER (WHERE locked.relationship = 'wife')::integer,
          count(*) FILTER (
            WHERE locked.id = member_scope AND locked.relationship = 'husband'
          )::integer
        INTO locked_member_count, locked_husband_count, locked_wife_count, actor_husband_count
        FROM (
          SELECT member.id, member.relationship
          FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = household_scope
            AND member.status = 'active'
          ORDER BY member.id
          FOR UPDATE
        ) AS locked;

        IF locked_member_count <> 2
          OR locked_husband_count <> 1
          OR locked_wife_count <> 1
          OR actor_husband_count <> 1 THEN
          RETURN;
        END IF;

        stopped_at_value := clock_timestamp();

        UPDATE %1$I.local_pilot_households AS household
        SET status = 'deleting',
            stop_use_epoch = household.stop_use_epoch + 1,
            updated_at = stopped_at_value
        WHERE household.id = household_scope
          AND household.status = 'active'
          AND household.stop_use_epoch = 0;
        GET DIAGNOSTICS affected_rows = ROW_COUNT;
        IF affected_rows <> 1 THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot stop-use transition failed';
        END IF;
        transitioned_epoch := 1;

        INSERT INTO %1$I.local_pilot_deletion_requests
          (request_id, household_id, requested_by_member_id, status,
           stop_use_epoch, stopped_at)
        VALUES
          (p_request_id, household_scope, member_scope, 'stop_use_committed',
           transitioned_epoch, stopped_at_value);

        UPDATE %1$I.local_pilot_members AS member
        SET status = 'revoked',
            version = member.version + 1,
            revoked_at = stopped_at_value,
            updated_at = stopped_at_value
        WHERE member.household_id = household_scope
          AND member.status = 'active';
        GET DIAGNOSTICS affected_rows = ROW_COUNT;
        IF affected_rows <> 2 THEN
          RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'local pilot member revocation failed';
        END IF;

        RETURN QUERY SELECT
          p_request_id,
          household_scope,
          member_scope,
          'stop_use_committed'::text,
          transitioned_epoch,
          stopped_at_value,
          false;
      END;
      $function$
    $ddl$,
    pilot_schema_name,
    runtime_role_name
  );
END;
$deletion_functions$;

CREATE TRIGGER local_pilot_deletion_requests_immutable
BEFORE UPDATE OR DELETE ON local_pilot_deletion_requests
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_reject_deletion_receipt_mutation();

CREATE TRIGGER local_pilot_households_stop_use_transition
BEFORE UPDATE OF status, stop_use_epoch ON local_pilot_households
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_validate_stop_use_transition();

REVOKE ALL ON TABLE local_pilot_deletion_requests FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_reject_deletion_receipt_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_validate_stop_use_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_request_household_deletion(uuid) FROM PUBLIC;

DO $deletion_policy_and_grants$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  migration_role_name text := current_user;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
    WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
      AND relation.relname = 'local_pilot_deletion_requests'
      AND privilege.grantee <> relation.relowner
  ) OR EXISTS (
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
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot deletion objects inherited an unreviewed ACL';
  END IF;

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_deletion_requests_function_select
      ON %1$I.local_pilot_deletion_requests
      FOR SELECT TO %2$I
      USING (current_user = %2$L AND session_user = %3$L)
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_deletion_requests_function_insert
      ON %1$I.local_pilot_deletion_requests
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND requested_by_member_id = %1$I.pa_local_pilot_current_member_id()
        AND status = 'stop_use_committed'
        AND stop_use_epoch = 1
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_deletion_function_select
      ON %1$I.local_pilot_households
      FOR SELECT TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'deleting'
        AND stop_use_epoch = 1
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_deletion_function_select
      ON %1$I.local_pilot_members
      FOR SELECT TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'revoked'
        AND revoked_at IS NOT NULL
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_deletion_function_update
      ON %1$I.local_pilot_households
      FOR UPDATE TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'active'
        AND stop_use_epoch = 0
      )
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'deleting'
        AND stop_use_epoch = 1
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_deletion_function_update
      ON %1$I.local_pilot_members
      FOR UPDATE TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'active'
      )
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'revoked'
        AND revoked_at IS NOT NULL
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE %1$I.local_pilot_deletion_requests FROM %2$I, %3$I',
    pilot_schema_name,
    runtime_role_name,
    issuer_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION %1$I.pa_local_pilot_reject_deletion_receipt_mutation(), %1$I.pa_local_pilot_validate_stop_use_transition(), %1$I.pa_local_pilot_request_household_deletion(uuid) FROM %2$I, %3$I',
    pilot_schema_name,
    runtime_role_name,
    issuer_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_request_household_deletion(uuid) TO %2$I',
    pilot_schema_name,
    runtime_role_name
  );
END;
$deletion_policy_and_grants$;

ALTER TABLE local_pilot_deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_deletion_requests FORCE ROW LEVEL SECURITY;

COMMIT;
