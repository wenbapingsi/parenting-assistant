BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR pg_catalog.current_schemas(false)::text[] IS DISTINCT FROM
       ARRAY[pg_catalog.current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = current_schema())
       IS DISTINCT FROM current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(name ORDER BY name) FROM schema_migrations)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql',
         '0003_local_pilot_purge_restore.up.sql',
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql',
         '0006_local_pilot_child_profile_lifecycle.up.sql',
         '0007_local_pilot_conversation_row_lock_privilege.up.sql',
         '0008_local_pilot_asq3_reports.up.sql',
         '0009_local_pilot_asq3_guided_workflow.up.sql',
         '0010_local_pilot_structured_document_kinds.up.sql',
         '0011_local_pilot_asq3_report_deletion.up.sql',
         '0012_local_pilot_child_toys_and_books.up.sql',
         '0013_local_pilot_child_resource_owner_privileges.up.sql',
         '0014_local_pilot_health_exam_deletion.up.sql',
         '0015_local_pilot_presentation_failure_code.up.sql',
         '0016_local_pilot_child_growth_journals.up.sql',
         '0017_local_pilot_structured_document_lineage.up.sql',
         '0018_local_pilot_review_work_items.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'member authority migration requires exact prior schema';
  END IF;
END;
$preflight$;

LOCK TABLE local_pilot_households, local_pilot_members, local_pilot_child_profile_revisions
IN ACCESS EXCLUSIVE MODE;
ALTER TABLE local_pilot_households NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY;

ALTER TABLE local_pilot_members
  ALTER COLUMN relationship DROP NOT NULL,
  ADD COLUMN role text,
  ADD COLUMN system_admin boolean NOT NULL DEFAULT false;

DO $backfill$
DECLARE
  member_count bigint;
  mapped_count bigint;
BEGIN
  SELECT count(*) INTO member_count FROM local_pilot_members;
  UPDATE local_pilot_members
  SET role = CASE relationship WHEN 'wife' THEN 'primary_guardian'
                               WHEN 'husband' THEN 'co_guardian' END,
      system_admin = relationship = 'husband';
  GET DIAGNOSTICS mapped_count = ROW_COUNT;
  IF mapped_count <> member_count THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'member authority backfill is incomplete';
  END IF;
END;
$backfill$;

ALTER TABLE local_pilot_members
  ALTER COLUMN role SET NOT NULL,
  ADD CONSTRAINT local_pilot_members_role_check
    CHECK (role IN ('primary_guardian', 'co_guardian', 'caregiver')),
  ADD CONSTRAINT local_pilot_members_admin_check
    CHECK (NOT system_admin OR role <> 'caregiver');

CREATE UNIQUE INDEX local_pilot_members_active_primary_idx
  ON local_pilot_members (household_id) WHERE status = 'active' AND role = 'primary_guardian';

-- Terminal households keep revoked members' historical roles. Check only live families.
DO $verify$
BEGIN
  IF EXISTS (
    SELECT household.id FROM local_pilot_households household
    LEFT JOIN local_pilot_members member ON member.household_id = household.id
    WHERE household.status = 'active'
    GROUP BY household.id
    HAVING count(*) FILTER (WHERE member.status = 'active' AND member.role = 'primary_guardian') <> 1
        OR count(*) FILTER (WHERE member.status = 'active' AND member.system_admin) = 0
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'legacy active household lacks valid guardian authority';
  END IF;
END;
$verify$;

ALTER TABLE local_pilot_members FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_households FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION pa_local_pilot_child_profile_transition_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $transition_guard$
DECLARE
  actor_member_id uuid := pa_local_pilot_current_member_id();
  actor_role text;
BEGIN
  IF NEW.household_id IS DISTINCT FROM OLD.household_id
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.profile_ciphertext IS DISTINCT FROM OLD.profile_ciphertext
    OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
  END IF;

  SELECT member.role
  INTO actor_role
  FROM local_pilot_members AS member
  WHERE member.household_id = OLD.household_id
    AND member.id = actor_member_id
    AND member.status = 'active'
    AND member.revoked_at IS NULL;

  IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
    IF (actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))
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
      OR (NEW.retirement_reason = 'discarded_draft' AND actor_role IS DISTINCT FROM 'primary_guardian')
      OR NEW.retired_at IS NULL
      OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
    IF (actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))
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

DROP POLICY local_pilot_child_profiles_wife_confirm ON local_pilot_child_profile_revisions;

DO $lifecycle$
DECLARE
  pilot_schema_name text := pg_catalog.current_schema();
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role');
BEGIN
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_profiles_guardian_confirm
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
            AND member.role IN ('primary_guardian', 'co_guardian')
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
            AND member.role IN ('primary_guardian', 'co_guardian')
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
END;
$lifecycle$;

-- An existing request is replayed by its original actor before testing current grants.
DO $deletion_authority$
DECLARE
  pilot_schema_name text := pg_catalog.current_schema();
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role');
BEGIN
  EXECUTE pg_catalog.format(
    $ddl$
      CREATE OR REPLACE FUNCTION %1$I.pa_local_pilot_request_household_deletion(p_request_id uuid)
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
            WHERE locked.id = member_scope AND locked.relationship = 'husband' AND locked.system_admin
          )::integer
        INTO locked_member_count, locked_husband_count, locked_wife_count, actor_husband_count
        FROM (
          SELECT member.id, member.relationship, member.system_admin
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
$deletion_authority$;

DO $extend_member_authority_purge$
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
  function_definition := pg_catalog.replace(
    function_definition, 'SELECT count(*) = 18', 'SELECT count(*) = 19'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0018_local_pilot_review_work_items.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0019_local_pilot_member_authority.up.sql'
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
$extend_member_authority_purge$;

COMMIT;
