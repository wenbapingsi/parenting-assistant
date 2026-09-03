BEGIN;

-- This migration belongs to the future standalone local-pilot database only.
-- The caller must bind all coordinates explicitly before execution:
--
--   SET app.local_pilot_schema = '<dedicated empty schema>';
--   SET app.local_pilot_runtime_role = '<externally bootstrapped direct login role>';
--   SET app.local_pilot_issuer_role = '<externally bootstrapped direct login role>';
--   SET search_path TO <the same dedicated empty schema>;
--
-- It is deliberately outside packages/db/migrations so the default API,
-- worker, and retained-synthetic migration runner can never discover it.
DO $bootstrap_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  runtime_role pg_catalog.pg_roles%ROWTYPE;
  issuer_role pg_catalog.pg_roles%ROWTYPE;
  migration_role pg_catalog.pg_roles%ROWTYPE;
  schema_owner oid;
  database_owner oid;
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
    OR issuer_role_name = runtime_role_name THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot bootstrap coordinates are missing or unsafe';
  END IF;

  IF pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[] THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot migration requires one explicitly bound search path';
  END IF;

  SELECT role.*
  INTO runtime_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = runtime_role_name;

  IF NOT FOUND
    OR NOT runtime_role.rolcanlogin
    OR runtime_role.rolsuper
    OR runtime_role.rolbypassrls
    OR runtime_role.rolcreatedb
    OR runtime_role.rolcreaterole
    OR runtime_role.rolinherit
    OR runtime_role.rolreplication THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot runtime role does not satisfy the external bootstrap contract';
  END IF;

  SELECT role.*
  INTO issuer_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = issuer_role_name;

  IF NOT FOUND
    OR NOT issuer_role.rolcanlogin
    OR issuer_role.rolsuper
    OR issuer_role.rolbypassrls
    OR issuer_role.rolcreatedb
    OR issuer_role.rolcreaterole
    OR issuer_role.rolinherit
    OR issuer_role.rolreplication THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot issuer role does not satisfy the external bootstrap contract';
  END IF;

  IF runtime_role.rolname = current_user
    OR issuer_role.rolname = current_user
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members AS membership
      WHERE membership.member IN (
              runtime_role.oid,
              issuer_role.oid,
              current_user::pg_catalog.regrole
            )
         OR membership.roleid IN (
              runtime_role.oid,
              issuer_role.oid,
              current_user::pg_catalog.regrole
            )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot roles must be direct identities without membership edges';
  END IF;

  SELECT namespace.nspowner
  INTO schema_owner
  FROM pg_catalog.pg_namespace AS namespace
  WHERE namespace.nspname = pilot_schema_name;

  SELECT role.*
  INTO migration_role
  FROM pg_catalog.pg_roles AS role
  WHERE role.rolname = current_user;

  SELECT database.datdba
  INTO database_owner
  FROM pg_catalog.pg_database AS database
  WHERE database.datname = pg_catalog.current_database();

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
    OR pg_catalog.pg_has_role(runtime_role.oid, schema_owner, 'MEMBER')
    OR pg_catalog.pg_has_role(runtime_role.oid, database_owner, 'MEMBER')
    OR pg_catalog.pg_has_role(issuer_role.oid, schema_owner, 'MEMBER')
    OR pg_catalog.pg_has_role(issuer_role.oid, database_owner, 'MEMBER')
    OR pg_catalog.has_database_privilege(
      runtime_role.oid,
      pg_catalog.current_database(),
      'CREATE'
    )
    OR NOT pg_catalog.has_database_privilege(
      runtime_role.oid,
      pg_catalog.current_database(),
      'CONNECT'
    )
    OR pg_catalog.has_database_privilege(
      runtime_role.oid,
      pg_catalog.current_database(),
      'TEMP'
    )
    OR pg_catalog.has_schema_privilege(runtime_role.oid, pilot_schema_name, 'CREATE')
    OR pg_catalog.has_database_privilege(
      issuer_role.oid,
      pg_catalog.current_database(),
      'CREATE'
    )
    OR NOT pg_catalog.has_database_privilege(
      issuer_role.oid,
      pg_catalog.current_database(),
      'CONNECT'
    )
    OR pg_catalog.has_database_privilege(
      issuer_role.oid,
      pg_catalog.current_database(),
      'TEMP'
    )
    OR pg_catalog.has_schema_privilege(issuer_role.oid, pilot_schema_name, 'CREATE')
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_parameter_acl AS parameter_acl
      WHERE pg_catalog.has_parameter_privilege(
              runtime_role.oid,
              parameter_acl.parname,
              'SET'
            )
         OR pg_catalog.has_parameter_privilege(
              runtime_role.oid,
              parameter_acl.parname,
              'ALTER SYSTEM'
            )
         OR pg_catalog.has_parameter_privilege(
              issuer_role.oid,
              parameter_acl.parname,
              'SET'
            )
         OR pg_catalog.has_parameter_privilege(
              issuer_role.oid,
              parameter_acl.parname,
              'ALTER SYSTEM'
            )
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND (
          pg_catalog.pg_has_role(runtime_role.oid, relation.relowner, 'MEMBER')
          OR pg_catalog.pg_has_role(issuer_role.oid, relation.relowner, 'MEMBER')
        )
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
        AND (
          pg_catalog.pg_has_role(runtime_role.oid, routine.proowner, 'MEMBER')
          OR pg_catalog.pg_has_role(issuer_role.oid, routine.proowner, 'MEMBER')
        )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot service role has owner or create authority';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(
      (SELECT namespace.nspacl
       FROM pg_catalog.pg_namespace AS namespace
       WHERE namespace.nspname = pilot_schema_name)
    ) AS privilege
    WHERE privilege.grantee <> schema_owner
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot schema has a pre-existing non-owner grant';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS ledger
    WHERE ledger.relnamespace = pilot_schema_name::pg_catalog.regnamespace
      AND ledger.relname = 'schema_migrations'
      AND (
        ledger.relkind <> 'r'
        OR ledger.relowner <> current_user::pg_catalog.regrole
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(ledger.relacl) AS privilege
          WHERE privilege.grantee <> ledger.relowner
        )
      )
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot migration ledger ownership or ACL is unsafe';
  END IF;

  -- A managed migration ledger is the sole object allowed to pre-exist. This
  -- prevents accidental activation over the default application repository.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND NOT (relation.relkind IN ('r', 'p') AND relation.relname = 'schema_migrations')
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS routine
    WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot migration requires a dedicated empty schema';
  END IF;

  -- Do not take over a pre-existing direct schema grant. The down migration
  -- may therefore revoke exactly the USAGE grant installed below.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(
      (SELECT namespace.nspacl
       FROM pg_catalog.pg_namespace AS namespace
       WHERE namespace.nspname = pilot_schema_name)
    ) AS privilege
    WHERE privilege.grantee IN (runtime_role.oid, issuer_role.oid)
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot service role has a pre-existing direct schema grant';
  END IF;
END;
$bootstrap_contract$;

CREATE FUNCTION pa_local_pilot_current_household_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
  SELECT CASE
    WHEN configured.scope ~
      '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      THEN configured.scope::uuid
    ELSE NULL
  END
  FROM (
    SELECT pg_catalog.current_setting('app.household_id', true) AS scope
  ) AS configured
$function$;

CREATE FUNCTION pa_local_pilot_current_member_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
  SELECT CASE
    WHEN configured.scope ~
      '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      THEN configured.scope::uuid
    ELSE NULL
  END
  FROM (
    SELECT pg_catalog.current_setting('app.member_id', true) AS scope
  ) AS configured
$function$;

CREATE TABLE local_pilot_households (
  id uuid PRIMARY KEY
    CONSTRAINT local_pilot_households_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT local_pilot_households_status_check
    CHECK (status IN ('active', 'deleting', 'deleted')),
  stop_use_epoch bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_households_stop_use_check
    CHECK (
      (status = 'active' AND stop_use_epoch = 0)
      OR (
        status IN ('deleting', 'deleted')
        AND stop_use_epoch BETWEEN 1 AND 9223372036854775807
      )
    ),
  CONSTRAINT local_pilot_households_time_check CHECK (created_at <= updated_at)
);

CREATE TABLE local_pilot_members (
  id uuid PRIMARY KEY
    CONSTRAINT local_pilot_members_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  relationship text NOT NULL
    CONSTRAINT local_pilot_members_relationship_check
    CHECK (relationship IN ('husband', 'wife')),
  status text NOT NULL DEFAULT 'active'
    CONSTRAINT local_pilot_members_status_check
    CHECK (status IN ('active', 'revoked')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_members_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT local_pilot_members_household_relationship_unique
    UNIQUE (household_id, relationship),
  CONSTRAINT local_pilot_members_revocation_check
    CHECK (
      (status = 'active' AND revoked_at IS NULL)
      OR (status = 'revoked' AND revoked_at IS NOT NULL)
    ),
  CONSTRAINT local_pilot_members_time_check
    CHECK (created_at <= updated_at AND (revoked_at IS NULL OR created_at <= revoked_at))
);

CREATE TABLE local_pilot_login_proofs (
  jti_fingerprint text PRIMARY KEY
    CONSTRAINT local_pilot_login_proofs_jti_fingerprint_check
    CHECK (jti_fingerprint ~ '^[a-f0-9]{64}$'),
  household_id uuid NOT NULL,
  member_id uuid NOT NULL,
  member_version integer NOT NULL
    CONSTRAINT local_pilot_login_proofs_member_version_check
    CHECK (member_version > 0),
  purpose text NOT NULL
    CONSTRAINT local_pilot_login_proofs_purpose_check
    CHECK (purpose = 'local_pilot_login'),
  audience text NOT NULL
    CONSTRAINT local_pilot_login_proofs_audience_check
    CHECK (
      audience ~ '^https://127[.]0[.]0[.]1:[1-9][0-9]{0,4}$'
      AND substring(audience FROM '[0-9]+$')::integer BETWEEN 1 AND 65535
    ),
  issued_at timestamptz NOT NULL,
  not_before timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  persisted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_login_proofs_member_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_login_proofs_time_check
    CHECK (
      issued_at <= not_before
      AND not_before < expires_at
      AND expires_at <= issued_at + interval '15 minutes'
      AND (
        consumed_at IS NULL
        OR (not_before <= consumed_at AND consumed_at < expires_at)
      )
    )
);

CREATE TABLE local_pilot_turns (
  id uuid PRIMARY KEY
    CONSTRAINT local_pilot_turns_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  household_id uuid NOT NULL,
  member_id uuid NOT NULL,
  visibility text NOT NULL DEFAULT 'member_private'
    CONSTRAINT local_pilot_turns_visibility_check
    CHECK (visibility = 'member_private'),
  request_fingerprint text NOT NULL
    CONSTRAINT local_pilot_turns_request_fingerprint_check
    CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  request_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_turns_request_ciphertext_check
    CHECK (octet_length(request_ciphertext) BETWEEN 1 AND 16384),
  reply_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_turns_reply_ciphertext_check
    CHECK (octet_length(reply_ciphertext) BETWEEN 1 AND 16384),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_turns_request_unique
    UNIQUE (household_id, member_id, request_fingerprint),
  CONSTRAINT local_pilot_turns_member_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES local_pilot_members (household_id, id)
);

CREATE INDEX local_pilot_turns_member_created_idx
  ON local_pilot_turns (household_id, member_id, created_at DESC, id);

DO $proof_functions$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  EXECUTE pg_catalog.format(
    $ddl$
      CREATE FUNCTION %1$I.pa_local_pilot_issue_login_proof(
        p_jti_fingerprint text,
        p_household_id uuid,
        p_member_id uuid,
        p_member_version integer,
        p_purpose text,
        p_audience text,
        p_issued_at timestamptz,
        p_not_before timestamptz,
        p_expires_at timestamptz
      )
      RETURNS boolean
      LANGUAGE plpgsql
      VOLATILE
      STRICT
      PARALLEL UNSAFE
      SECURITY DEFINER
      SET search_path = pg_catalog
      AS $function$
      DECLARE
        inserted_rows integer;
        issuance_time_value timestamptz := statement_timestamp();
      BEGIN
        IF current_user <> pg_catalog.pg_get_userbyid(
             (SELECT routine.proowner
              FROM pg_catalog.pg_proc AS routine
              WHERE routine.oid =
                '%1$I.pa_local_pilot_issue_login_proof(text,uuid,uuid,integer,text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure)
           )
          OR session_user <> %2$L THEN
          RETURN false;
        END IF;

        IF p_issued_at < issuance_time_value - interval '30 seconds'
          OR p_issued_at > issuance_time_value + interval '30 seconds'
          OR p_not_before > issuance_time_value + interval '30 seconds'
          OR p_expires_at <= issuance_time_value THEN
          RETURN false;
        END IF;

        PERFORM 1
        FROM %1$I.local_pilot_households AS household
        WHERE household.id = p_household_id
          AND household.status = 'active'
        FOR UPDATE;
        IF NOT FOUND THEN RETURN false; END IF;

        PERFORM 1
        FROM %1$I.local_pilot_members AS member
        WHERE member.household_id = p_household_id
          AND member.id = p_member_id
          AND member.status = 'active'
          AND member.version = p_member_version
        FOR UPDATE;
        IF NOT FOUND THEN RETURN false; END IF;

        INSERT INTO %1$I.local_pilot_login_proofs (jti_fingerprint,
          household_id,
          member_id,
          member_version,
          purpose,
          audience,
          issued_at,
          not_before,
          expires_at) VALUES (p_jti_fingerprint,
          p_household_id,
          p_member_id,
          p_member_version,
          p_purpose,
          p_audience,
          p_issued_at,
          p_not_before,
          p_expires_at)
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS inserted_rows = ROW_COUNT;
        RETURN inserted_rows = 1;
      END;
      $function$
    $ddl$,
    pilot_schema_name,
    issuer_role_name
  );

  EXECUTE pg_catalog.format(
    $ddl$
      CREATE FUNCTION %1$I.pa_local_pilot_consume_login_proof(
        p_jti_fingerprint text,
        p_household_id uuid,
        p_member_id uuid,
        p_member_version integer,
        p_purpose text,
        p_audience text,
        p_issued_at timestamptz,
        p_not_before timestamptz,
        p_expires_at timestamptz
      )
      RETURNS TABLE (
        principal_household_id uuid,
        principal_member_id uuid,
        principal_member_version integer
      )
      LANGUAGE plpgsql
      VOLATILE
      STRICT
      PARALLEL UNSAFE
      SECURITY DEFINER
      SET search_path = pg_catalog
      AS $function$
      DECLARE
        consumed_at_value timestamptz := statement_timestamp();
      BEGIN
        IF current_user <> pg_catalog.pg_get_userbyid(
             (SELECT routine.proowner
              FROM pg_catalog.pg_proc AS routine
              WHERE routine.oid =
                '%1$I.pa_local_pilot_consume_login_proof(text,uuid,uuid,integer,text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure)
           )
          OR session_user <> %2$L THEN
          RETURN;
        END IF;

        PERFORM 1
        FROM %1$I.local_pilot_households AS household
        WHERE household.id = p_household_id
          AND household.status = 'active'
        FOR UPDATE;
        IF NOT FOUND THEN RETURN; END IF;

        PERFORM 1
        FROM %1$I.local_pilot_members AS member
        WHERE member.household_id = p_household_id
          AND member.id = p_member_id
          AND member.status = 'active'
          AND member.version = p_member_version
        FOR UPDATE;
        IF NOT FOUND THEN RETURN; END IF;

        RETURN QUERY
        UPDATE %1$I.local_pilot_login_proofs AS proof
        SET consumed_at = consumed_at_value
        WHERE proof.jti_fingerprint = p_jti_fingerprint
          AND proof.household_id = p_household_id
          AND proof.member_id = p_member_id
          AND proof.member_version = p_member_version
          AND proof.purpose = p_purpose
          AND proof.audience = p_audience
          AND proof.issued_at = p_issued_at
          AND proof.not_before = p_not_before
          AND proof.expires_at = p_expires_at
          AND proof.consumed_at IS NULL
          AND proof.issued_at <= consumed_at_value
          AND proof.not_before <= consumed_at_value
          AND consumed_at_value < proof.expires_at
        RETURNING proof.household_id, proof.member_id, proof.member_version;
      END;
      $function$
    $ddl$,
    pilot_schema_name,
    runtime_role_name
  );
END;
$proof_functions$;

COMMENT ON TABLE local_pilot_households IS
  'Standalone local-pilot authority root. Provisioning and stop-use mutation are intentionally outside the runtime grant surface.';
COMMENT ON TABLE local_pilot_members IS
  'Standalone two-member pilot authority. The runtime can read only its active authenticated member row.';
COMMENT ON TABLE local_pilot_login_proofs IS
  'Durable one-time login proof ledger. Stores only a purpose-bound keyed JTI fingerprint and public claims; raw JTI, bearer proof, signature, credential, and family text are prohibited.';
COMMENT ON TABLE local_pilot_turns IS
  'Member-private encrypted local request/reply pairs. No prompt, provider, channel, queue, or outbox metadata is stored.';
COMMENT ON COLUMN local_pilot_turns.request_fingerprint IS
  'Reserved for a versioned, context-bound keyed fingerprint; an unkeyed family-text digest is prohibited.';

REVOKE ALL ON FUNCTION pa_local_pilot_current_household_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_current_member_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_issue_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION pa_local_pilot_consume_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON TABLE local_pilot_households FROM PUBLIC;
REVOKE ALL ON TABLE local_pilot_members FROM PUBLIC;
REVOKE ALL ON TABLE local_pilot_login_proofs FROM PUBLIC;
REVOKE ALL ON TABLE local_pilot_turns FROM PUBLIC;

-- ALTER DEFAULT PRIVILEGES can inject a third-party ACL even into an otherwise
-- empty schema. Refuse that inherited authority before installing the one
-- reviewed runtime grant matrix.
DO $new_object_acl_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
    WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
      AND relation.relname IN (
        'local_pilot_households',
        'local_pilot_login_proofs',
        'local_pilot_members',
        'local_pilot_turns'
      )
      AND privilege.grantee <> relation.relowner
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS routine
    CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
    WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
      AND routine.proname IN (
        'pa_local_pilot_current_household_id',
        'pa_local_pilot_current_member_id',
        'pa_local_pilot_issue_login_proof',
        'pa_local_pilot_consume_login_proof'
      )
      AND privilege.grantee <> routine.proowner
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot objects inherited an unreviewed non-owner ACL';
  END IF;
END;
$new_object_acl_contract$;

DO $policy_and_grants$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  migration_role_name text := current_user;
BEGIN
  -- FORCE RLS also applies to the non-superuser table owner. These two
  -- owner-only INSERT policies are the complete durable provisioning surface:
  -- they do not grant SELECT/UPDATE/DELETE, do not apply to turns, and reject
  -- inherited or SET ROLE substitution. The offline provisioner still
  -- has to prove an empty dedicated database and insert exactly one fixed pair
  -- inside one locked, one-shot transaction.
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_migrator_provision_insert
      ON %1$I.local_pilot_households
      FOR INSERT
      TO %2$I
      WITH CHECK (
        current_user = session_user
        AND status = 'active'
        AND stop_use_epoch = 0
      )
    $policy$,
    pilot_schema_name,
    migration_role_name
  );

  -- These owner policies are reachable only inside the two exact SECURITY
  -- DEFINER routines because their session_user remains the direct issuer or
  -- runtime identity. A direct migrator session has session_user=current_user
  -- and therefore receives no proof authority beyond spouse provisioning.
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_proof_authority_select
      ON %1$I.local_pilot_households
      FOR SELECT
      TO %2$I
      USING (
        current_user = %2$L
        AND session_user IN (%3$L, %4$L)
        AND status = 'active'
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    issuer_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_proof_authority_lock
      ON %1$I.local_pilot_households
      FOR UPDATE
      TO %2$I
      USING (
        current_user = %2$L
        AND session_user IN (%3$L, %4$L)
        AND status = 'active'
      )
      WITH CHECK (false)
    $policy$,
    pilot_schema_name,
    migration_role_name,
    issuer_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_proof_authority_select
      ON %1$I.local_pilot_members
      FOR SELECT
      TO %2$I
      USING (
        current_user = %2$L
        AND session_user IN (%3$L, %4$L)
        AND status = 'active'
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    issuer_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_proof_authority_lock
      ON %1$I.local_pilot_members
      FOR UPDATE
      TO %2$I
      USING (
        current_user = %2$L
        AND session_user IN (%3$L, %4$L)
        AND status = 'active'
      )
      WITH CHECK (false)
    $policy$,
    pilot_schema_name,
    migration_role_name,
    issuer_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_login_proofs_issue
      ON %1$I.local_pilot_login_proofs
      FOR INSERT
      TO %2$I
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND purpose = 'local_pilot_login'
        AND consumed_at IS NULL
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    issuer_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_login_proofs_consume_select
      ON %1$I.local_pilot_login_proofs
      FOR SELECT
      TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND purpose = 'local_pilot_login'
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_login_proofs_consume_update
      ON %1$I.local_pilot_login_proofs
      FOR UPDATE
      TO %2$I
      USING (
        current_user = %2$L
        AND session_user = %3$L
        AND purpose = 'local_pilot_login'
        AND consumed_at IS NULL
      )
      WITH CHECK (
        current_user = %2$L
        AND session_user = %3$L
        AND purpose = 'local_pilot_login'
        AND consumed_at IS NOT NULL
      )
    $policy$,
    pilot_schema_name,
    migration_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_migrator_provision_insert
      ON %1$I.local_pilot_members
      FOR INSERT
      TO %2$I
      WITH CHECK (
        current_user = session_user
        AND relationship IN ('husband', 'wife')
        AND status = 'active'
        AND version = 1
        AND revoked_at IS NULL
      )
    $policy$,
    pilot_schema_name,
    migration_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_self_select
      ON %1$I.local_pilot_members
      FOR SELECT
      TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND id = %1$I.pa_local_pilot_current_member_id()
        AND status = 'active'
      )
    $policy$,
    pilot_schema_name,
    runtime_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_active_member_select
      ON %1$I.local_pilot_households
      FOR SELECT
      TO %2$I
      USING (
        current_user = %3$L
        AND id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'active'
        AND EXISTS (
          SELECT 1
          FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_households.id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active'
        )
      )
    $policy$,
    pilot_schema_name,
    runtime_role_name,
    runtime_role_name
  );

  -- PostgreSQL row locks require UPDATE privilege. The runtime receives only
  -- UPDATE(id), and this UPDATE policy exposes the active row to the lock
  -- command while making every actual new-row check unconditionally false.
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_members_self_lock
      ON %1$I.local_pilot_members
      FOR UPDATE
      TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND id = %1$I.pa_local_pilot_current_member_id()
        AND status = 'active'
      )
      WITH CHECK (false)
    $policy$,
    pilot_schema_name,
    runtime_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_households_active_member_lock
      ON %1$I.local_pilot_households
      FOR UPDATE
      TO %2$I
      USING (
        current_user = %3$L
        AND id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'active'
        AND EXISTS (
          SELECT 1
          FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_households.id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active'
        )
      )
      WITH CHECK (false)
    $policy$,
    pilot_schema_name,
    runtime_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_turns_self_select
      ON %1$I.local_pilot_turns
      FOR SELECT
      TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND EXISTS (
          SELECT 1
          FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_turns.household_id
            AND household.status = 'active'
        )
        AND EXISTS (
          SELECT 1
          FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_turns.household_id
            AND member.id = local_pilot_turns.member_id
            AND member.status = 'active'
        )
      )
    $policy$,
    pilot_schema_name,
    runtime_role_name,
    runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_turns_self_insert
      ON %1$I.local_pilot_turns
      FOR INSERT
      TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND visibility = 'member_private'
        AND EXISTS (
          SELECT 1
          FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_turns.household_id
            AND household.status = 'active'
        )
        AND EXISTS (
          SELECT 1
          FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_turns.household_id
            AND member.id = local_pilot_turns.member_id
            AND member.status = 'active'
        )
      )
    $policy$,
    pilot_schema_name,
    runtime_role_name,
    runtime_role_name
  );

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
    'REVOKE ALL ON TABLE %1$I.local_pilot_households, %1$I.local_pilot_members, %1$I.local_pilot_login_proofs, %1$I.local_pilot_turns FROM %2$I',
    pilot_schema_name,
    issuer_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON FUNCTION %1$I.pa_local_pilot_current_household_id(), %1$I.pa_local_pilot_current_member_id(), %1$I.pa_local_pilot_issue_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz), %1$I.pa_local_pilot_consume_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) FROM %2$I',
    pilot_schema_name,
    issuer_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT USAGE ON SCHEMA %I TO %I, %I',
    pilot_schema_name,
    runtime_role_name,
    issuer_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_current_household_id(), %1$I.pa_local_pilot_current_member_id() TO %2$I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE %1$I.local_pilot_households, %1$I.local_pilot_members TO %2$I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT UPDATE(id) ON TABLE %1$I.local_pilot_households, %1$I.local_pilot_members TO %2$I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE %I.local_pilot_turns TO %I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(id, household_id, member_id, request_fingerprint, request_ciphertext, reply_ciphertext) ON TABLE %I.local_pilot_turns TO %I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_consume_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) TO %2$I',
    pilot_schema_name,
    runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_issue_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) TO %2$I',
    pilot_schema_name,
    issuer_role_name
  );
END;
$policy_and_grants$;

ALTER TABLE local_pilot_households ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_households FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_login_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_login_proofs FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY;

COMMIT;
