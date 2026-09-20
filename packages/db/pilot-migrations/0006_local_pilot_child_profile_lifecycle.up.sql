BEGIN;

DO $lifecycle_contract$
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
         '0003_local_pilot_purge_restore.up.sql',
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql'
       ]::text[]
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute AS attribute
      JOIN pg_catalog.pg_class AS relation ON relation.oid = attribute.attrelid
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND (
          (relation.relname = 'local_pilot_child_profile_revisions'
           AND attribute.attname IN (
             'retirement_reason', 'retired_at', 'retired_by_member_id'
           ))
          OR (relation.relname = 'local_pilot_turns'
              AND attribute.attname = 'child_profile_version_used')
        )
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child profile lifecycle migration requires the exact prior contract';
  END IF;
END;
$lifecycle_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_turns,
  local_pilot_child_profile_revisions
IN SHARE ROW EXCLUSIVE MODE;

-- The owner is subject to FORCE RLS. Disable it only for the lossless legacy
-- backfill in this transaction; every failure restores FORCE automatically.
ALTER TABLE local_pilot_child_profile_revisions NO FORCE ROW LEVEL SECURITY;

ALTER TABLE local_pilot_child_profile_revisions
  ADD COLUMN retirement_reason text,
  ADD COLUMN retired_at timestamptz,
  ADD COLUMN retired_by_member_id uuid;

UPDATE local_pilot_child_profile_revisions
SET retirement_reason = 'legacy_superseded',
    retired_at = updated_at
WHERE status = 'superseded';

ALTER TABLE local_pilot_child_profile_revisions
  DROP CONSTRAINT local_pilot_child_profile_revisions_confirmation_check,
  DROP CONSTRAINT local_pilot_child_profile_revisions_time_check,
  ADD CONSTRAINT local_pilot_child_profile_revisions_retired_by_fk
    FOREIGN KEY (household_id, retired_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  ADD CONSTRAINT local_pilot_child_profile_revisions_confirmation_check
    CHECK (
      (status = 'draft' AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL)
      OR (status = 'confirmed' AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)
      OR (
        status = 'superseded'
        AND (
          (confirmed_by_member_id IS NULL AND confirmed_at IS NULL)
          OR (confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)
        )
      )
    ),
  ADD CONSTRAINT local_pilot_child_profile_revisions_retirement_reason_check
    CHECK (
      retirement_reason IS NULL
      OR retirement_reason IN (
        'replaced_draft', 'replaced_confirmed', 'discarded_draft',
        'deactivated_confirmed', 'legacy_superseded'
      )
    ),
  ADD CONSTRAINT local_pilot_child_profile_revisions_retirement_check
    CHECK (
      (
        status IN ('draft', 'confirmed')
        AND retirement_reason IS NULL
        AND retired_at IS NULL
        AND retired_by_member_id IS NULL
      )
      OR (
        status = 'superseded'
        AND retirement_reason = 'legacy_superseded'
        AND retired_at IS NOT NULL
        AND retired_by_member_id IS NULL
      )
      OR (
        status = 'superseded'
        AND retirement_reason IN ('replaced_draft', 'discarded_draft')
        AND retired_at IS NOT NULL
        AND retired_by_member_id IS NOT NULL
        AND confirmed_by_member_id IS NULL
        AND confirmed_at IS NULL
      )
      OR (
        status = 'superseded'
        AND retirement_reason IN ('replaced_confirmed', 'deactivated_confirmed')
        AND retired_at IS NOT NULL
        AND retired_by_member_id IS NOT NULL
        AND confirmed_by_member_id IS NOT NULL
        AND confirmed_at IS NOT NULL
      )
    ),
  ADD CONSTRAINT local_pilot_child_profile_revisions_time_check
    CHECK (
      created_at <= updated_at
      AND (confirmed_at IS NULL OR (created_at <= confirmed_at AND confirmed_at <= updated_at))
      AND (retired_at IS NULL OR (created_at <= retired_at AND retired_at <= updated_at))
      AND (confirmed_at IS NULL OR retired_at IS NULL OR confirmed_at <= retired_at)
    );

ALTER TABLE local_pilot_turns
  ADD COLUMN child_profile_version_used integer,
  ADD CONSTRAINT local_pilot_turns_child_profile_version_check
    CHECK (
      child_profile_version_used IS NULL
      OR child_profile_version_used BETWEEN 1 AND 2147483647
    ),
  ADD CONSTRAINT local_pilot_turns_child_profile_provenance_check
    CHECK (
      child_profile_version_used IS NULL
      OR reply_source IN ('provider', 'provider_fallback')
    );

CREATE FUNCTION pa_local_pilot_child_profile_transition_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $transition_guard$
DECLARE
  actor_member_id uuid := pa_local_pilot_current_member_id();
  actor_is_wife boolean;
BEGIN
  IF NEW.household_id IS DISTINCT FROM OLD.household_id
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.profile_ciphertext IS DISTINCT FROM OLD.profile_ciphertext
    OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
  END IF;

  SELECT member.relationship = 'wife'
  INTO actor_is_wife
  FROM local_pilot_members AS member
  WHERE member.household_id = OLD.household_id
    AND member.id = actor_member_id
    AND member.status = 'active'
    AND member.revoked_at IS NULL;

  IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
    IF actor_is_wife IS DISTINCT FROM true
      OR NEW.confirmed_by_member_id IS DISTINCT FROM actor_member_id
      OR NEW.confirmed_at IS NULL
      OR NEW.retirement_reason IS NOT NULL
      OR NEW.retired_at IS NOT NULL
      OR NEW.retired_by_member_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'superseded' THEN
    IF NEW.confirmed_by_member_id IS NOT NULL
      OR NEW.confirmed_at IS NOT NULL
      OR NEW.retirement_reason NOT IN ('replaced_draft', 'discarded_draft')
      OR NEW.retired_at IS NULL
      OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
    IF actor_is_wife IS DISTINCT FROM true
      OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
      OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
      OR NEW.retirement_reason NOT IN ('replaced_confirmed', 'deactivated_confirmed')
      OR NEW.retired_at IS NULL
      OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
END;
$transition_guard$;

REVOKE ALL ON FUNCTION pa_local_pilot_child_profile_transition_guard() FROM PUBLIC;

CREATE TRIGGER local_pilot_child_profile_transition_guard
BEFORE UPDATE ON local_pilot_child_profile_revisions
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_child_profile_transition_guard();

DO $lifecycle_policies$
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
        AND retirement_reason IS NULL AND retired_at IS NULL
        AND retired_by_member_id IS NULL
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
        AND retirement_reason IN ('replaced_draft', 'discarded_draft')
        AND retired_at IS NOT NULL
        AND retired_by_member_id = %1$I.pa_local_pilot_current_member_id()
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
          (
            status = 'confirmed'
            AND confirmed_by_member_id = %1$I.pa_local_pilot_current_member_id()
            AND confirmed_at IS NOT NULL
            AND retirement_reason IS NULL AND retired_at IS NULL
            AND retired_by_member_id IS NULL
          )
          OR (
            status = 'superseded'
            AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL
            AND retirement_reason IN ('replaced_confirmed', 'deactivated_confirmed')
            AND retired_at IS NOT NULL
            AND retired_by_member_id = %1$I.pa_local_pilot_current_member_id()
          )
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'GRANT UPDATE(retirement_reason, retired_at, retired_by_member_id) ON TABLE %1$I.local_pilot_child_profile_revisions TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(child_profile_version_used) ON TABLE %1$I.local_pilot_turns TO %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$lifecycle_policies$;

ALTER TABLE local_pilot_child_profile_revisions FORCE ROW LEVEL SECURITY;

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
  function_definition := pg_catalog.replace(function_definition, 'SELECT count(*) = 5', 'SELECT count(*) = 6');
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
