BEGIN;

DO $child_profile_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
BEGIN
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR issuer_role_name IS NULL
    OR issuer_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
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
    OR (SELECT pg_catalog.array_agg(migration.name ORDER BY migration.name)
        FROM schema_migrations AS migration)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql',
         '0003_local_pilot_purge_restore.up.sql'
       ]::text[]
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname = 'local_pilot_child_profile_revisions'
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child profile migration requires the exact prior contract';
  END IF;
END;
$child_profile_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_login_proofs,
  local_pilot_turns,
  local_pilot_deletion_requests,
  local_pilot_purge_receipts
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE local_pilot_child_profile_revisions (
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  version integer NOT NULL
    CONSTRAINT local_pilot_child_profile_revisions_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  status text NOT NULL
    CONSTRAINT local_pilot_child_profile_revisions_status_check
    CHECK (status IN ('draft', 'confirmed', 'superseded')),
  profile_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_profile_revisions_ciphertext_check
    CHECK (octet_length(profile_ciphertext) BETWEEN 1 AND 16384),
  created_by_member_id uuid NOT NULL,
  confirmed_by_member_id uuid,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  confirmed_at timestamptz,
  CONSTRAINT local_pilot_child_profile_revisions_pkey
    PRIMARY KEY (household_id, version),
  CONSTRAINT local_pilot_child_profile_revisions_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_profile_revisions_confirmer_fk
    FOREIGN KEY (household_id, confirmed_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_profile_revisions_confirmation_check
    CHECK (
      (status = 'confirmed' AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)
      OR (
        status IN ('draft', 'superseded')
        AND confirmed_by_member_id IS NULL
        AND confirmed_at IS NULL
      )
    ),
  CONSTRAINT local_pilot_child_profile_revisions_time_check
    CHECK (
      created_at <= updated_at
      AND (confirmed_at IS NULL OR (created_at <= confirmed_at AND confirmed_at <= updated_at))
    )
);

CREATE UNIQUE INDEX local_pilot_child_profile_revisions_one_draft_idx
  ON local_pilot_child_profile_revisions (household_id)
  WHERE status = 'draft';

CREATE UNIQUE INDEX local_pilot_child_profile_revisions_one_confirmed_idx
  ON local_pilot_child_profile_revisions (household_id)
  WHERE status = 'confirmed';

REVOKE ALL ON TABLE local_pilot_child_profile_revisions FROM PUBLIC;

DO $child_profile_policies$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  migration_role_name text := current_user;
BEGIN
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_profiles_household_select
      ON %1$I.local_pilot_child_profile_revisions
      FOR SELECT TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_profile_revisions.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_profile_revisions.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_profiles_household_insert
      ON %1$I.local_pilot_child_profile_revisions
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND created_by_member_id = %1$I.pa_local_pilot_current_member_id()
        AND status = 'draft'
        AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_profile_revisions.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_profile_revisions.household_id
            AND member.id = local_pilot_child_profile_revisions.created_by_member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_profiles_draft_supersede
      ON %1$I.local_pilot_child_profile_revisions
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'draft'
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_profile_revisions.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_profile_revisions.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'superseded'
        AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_profile_revisions.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_profile_revisions.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_profiles_wife_confirm
      ON %1$I.local_pilot_child_profile_revisions
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status IN ('draft', 'confirmed')
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_profile_revisions.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_profile_revisions.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.relationship = 'wife'
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_profile_revisions.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_profile_revisions.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.relationship = 'wife'
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND (
          (status = 'superseded' AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL)
          OR (
            status = 'confirmed'
            AND confirmed_by_member_id = %1$I.pa_local_pilot_current_member_id()
            AND confirmed_at IS NOT NULL
          )
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_child_profiles_purge_function_select ON %1$I.local_pilot_child_profile_revisions FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_child_profiles_purge_function_delete ON %1$I.local_pilot_child_profile_revisions FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );

  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE %1$I.local_pilot_child_profile_revisions FROM %2$I, %3$I, %4$I',
    pilot_schema_name, runtime_role_name, issuer_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE %1$I.local_pilot_child_profile_revisions TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id, version, status, profile_ciphertext, created_by_member_id) ON TABLE %1$I.local_pilot_child_profile_revisions TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT UPDATE(status, confirmed_by_member_id, updated_at, confirmed_at) ON TABLE %1$I.local_pilot_child_profile_revisions TO %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$child_profile_policies$;

ALTER TABLE local_pilot_child_profile_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_profile_revisions FORCE ROW LEVEL SECURITY;

-- Extend the already-attested maintenance function without introducing a
-- second destructive entry point. The exact source fragments make drift fail
-- closed before CREATE OR REPLACE can run.
DO $extend_purge_function$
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
    pilot_schema_name,
    current_user
  );
  SELECT pg_catalog.pg_get_functiondef(function_oid) INTO function_definition;

  previous_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition,
    'SELECT count(*) = 3',
    'SELECT count(*) = 4'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0003_local_pilot_purge_restore.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0004_local_pilot_child_profiles.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %I.local_pilot_turns AS turn
          WHERE turn.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_profile_revisions AS profile
          WHERE profile.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge coordinate source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$DELETE FROM %I.local_pilot_turns AS turn
        WHERE turn.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := old_fragment || pg_catalog.format(
    $$
        DELETE FROM %I.local_pilot_child_profile_revisions AS profile
        WHERE profile.household_id = p_household_id;$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge delete source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %I.local_pilot_turns AS turn
          WHERE turn.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_turns AS turn
          WHERE turn.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_profile_revisions AS profile
          WHERE profile.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge completion source drift';
  END IF;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name,
    current_user
  );
END;
$extend_purge_function$;

COMMIT;
