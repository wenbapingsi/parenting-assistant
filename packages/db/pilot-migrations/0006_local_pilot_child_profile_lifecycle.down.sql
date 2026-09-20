BEGIN;

DO $lifecycle_teardown$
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
       <> current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(migration.name ORDER BY migration.name)
        FROM schema_migrations AS migration)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql',
         '0003_local_pilot_purge_restore.up.sql',
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql',
         '0006_local_pilot_child_profile_lifecycle.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child profile lifecycle teardown identity is unsafe';
  END IF;
END;
$lifecycle_teardown$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_turns,
  local_pilot_child_profile_revisions
IN ACCESS EXCLUSIVE MODE;

-- The schema owner is subject to FORCE RLS. Disable it only inside this
-- transaction so the losslessness guard sees every household and member.
ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_profile_revisions NO FORCE ROW LEVEL SECURITY;

DO $lifecycle_downgrade_guard$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM local_pilot_turns AS turn
    WHERE turn.child_profile_version_used IS NOT NULL
  ) OR EXISTS (
    SELECT 1
    FROM local_pilot_child_profile_revisions AS profile
    WHERE (profile.status IN ('draft', 'confirmed') AND (
             profile.retirement_reason IS NOT NULL
             OR profile.retired_at IS NOT NULL
             OR profile.retired_by_member_id IS NOT NULL
           ))
       OR (profile.status = 'superseded' AND (
             profile.retirement_reason IS DISTINCT FROM 'legacy_superseded'
             OR profile.retired_at IS DISTINCT FROM profile.updated_at
             OR profile.retired_by_member_id IS NOT NULL
             OR profile.confirmed_by_member_id IS NOT NULL
             OR profile.confirmed_at IS NOT NULL
           ))
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child profile lifecycle teardown refuses post-lifecycle data';
  END IF;
END;
$lifecycle_downgrade_guard$;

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
  function_definition := pg_catalog.replace(function_definition, 'SELECT count(*) = 6', 'SELECT count(*) = 5');
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0005_local_pilot_conversations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0006_local_pilot_child_profile_lifecycle.up.sql'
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

DROP TRIGGER local_pilot_child_profile_transition_guard
  ON local_pilot_child_profile_revisions;
DROP FUNCTION pa_local_pilot_child_profile_transition_guard();

DO $restore_profile_policies_and_grants$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  DROP POLICY local_pilot_child_profiles_household_insert
    ON local_pilot_child_profile_revisions;
  DROP POLICY local_pilot_child_profiles_draft_supersede
    ON local_pilot_child_profile_revisions;
  DROP POLICY local_pilot_child_profiles_wife_confirm
    ON local_pilot_child_profile_revisions;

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
    'REVOKE UPDATE(retirement_reason, retired_at, retired_by_member_id) ON TABLE %1$I.local_pilot_child_profile_revisions FROM %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'REVOKE INSERT(child_profile_version_used) ON TABLE %1$I.local_pilot_turns FROM %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$restore_profile_policies_and_grants$;

ALTER TABLE local_pilot_child_profile_revisions
  DROP CONSTRAINT local_pilot_child_profile_revisions_retired_by_fk,
  DROP CONSTRAINT local_pilot_child_profile_revisions_confirmation_check,
  DROP CONSTRAINT local_pilot_child_profile_revisions_retirement_reason_check,
  DROP CONSTRAINT local_pilot_child_profile_revisions_retirement_check,
  DROP CONSTRAINT local_pilot_child_profile_revisions_time_check;

ALTER TABLE local_pilot_child_profile_revisions
  DROP COLUMN retirement_reason,
  DROP COLUMN retired_at,
  DROP COLUMN retired_by_member_id,
  ADD CONSTRAINT local_pilot_child_profile_revisions_confirmation_check
    CHECK (
      (status = 'confirmed' AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)
      OR (
        status IN ('draft', 'superseded')
        AND confirmed_by_member_id IS NULL
        AND confirmed_at IS NULL
      )
    ),
  ADD CONSTRAINT local_pilot_child_profile_revisions_time_check
    CHECK (
      created_at <= updated_at
      AND (confirmed_at IS NULL OR (created_at <= confirmed_at AND confirmed_at <= updated_at))
    );

ALTER TABLE local_pilot_turns
  DROP CONSTRAINT local_pilot_turns_child_profile_version_check,
  DROP CONSTRAINT local_pilot_turns_child_profile_provenance_check,
  DROP COLUMN child_profile_version_used;

ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_profile_revisions FORCE ROW LEVEL SECURITY;

COMMIT;
