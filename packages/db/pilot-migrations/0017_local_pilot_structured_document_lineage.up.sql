BEGIN;

DO $structured_document_lineage_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  report_relation regclass;
BEGIN
  report_relation := CASE
    WHEN pilot_schema_name ~ '^[a-z][a-z0-9_]{0,62}$'
    THEN pg_catalog.to_regclass(
      pg_catalog.format('%I.local_pilot_asq3_reports', pilot_schema_name)
    )
    ELSE NULL
  END;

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
         '0016_local_pilot_child_growth_journals.up.sql'
       ]::text[]
    OR report_relation IS NULL
    OR (SELECT relation.relrowsecurity IS NOT TRUE
               OR relation.relforcerowsecurity IS NOT TRUE
        FROM pg_catalog.pg_class AS relation
        WHERE relation.oid = report_relation)
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute AS attribute
      WHERE attribute.attrelid = report_relation
        AND attribute.attname IN (
          'lineage_root_id', 'corrects_id', 'revision_number', 'is_current'
        )
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
        AND routine.proname IN (
          'pa_local_pilot_structured_document_lineage_guard',
          'pa_local_pilot_structured_document_handoff_guard'
        )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot structured-document lineage migration requires the exact prior contract';
  END IF;
END;
$structured_document_lineage_contract$;

LOCK TABLE local_pilot_asq3_reports IN ACCESS EXCLUSIVE MODE;

-- The owner remains subject to FORCE RLS. Temporarily remove FORCE inside this
-- transaction so every retained row is deterministically backfilled.
ALTER TABLE local_pilot_asq3_reports NO FORCE ROW LEVEL SECURITY;

ALTER TABLE local_pilot_asq3_reports
  ADD COLUMN lineage_root_id uuid,
  ADD COLUMN corrects_id uuid,
  ADD COLUMN revision_number integer,
  ADD COLUMN is_current boolean;

ALTER TABLE local_pilot_asq3_reports
  DISABLE TRIGGER local_pilot_asq3_report_transition_guard;

UPDATE local_pilot_asq3_reports
SET lineage_root_id = id,
    corrects_id = NULL,
    revision_number = 1,
    is_current = (status = 'confirmed');

ALTER TABLE local_pilot_asq3_reports
  ENABLE TRIGGER local_pilot_asq3_report_transition_guard;

ALTER TABLE local_pilot_asq3_reports
  ALTER COLUMN lineage_root_id SET NOT NULL,
  ALTER COLUMN revision_number SET NOT NULL,
  ALTER COLUMN is_current SET NOT NULL,
  ADD CONSTRAINT local_pilot_asq3_reports_lineage_shape_check
    CHECK (
      (
        corrects_id IS NULL
        AND lineage_root_id = id
        AND revision_number = 1
      )
      OR (
        corrects_id IS NOT NULL
        AND corrects_id <> id
        AND lineage_root_id <> id
        AND revision_number BETWEEN 2 AND 2147483647
      )
    ),
  ADD CONSTRAINT local_pilot_asq3_reports_current_status_check
    CHECK (NOT is_current OR status = 'confirmed'),
  ADD CONSTRAINT local_pilot_asq3_reports_lineage_root_fk
    FOREIGN KEY (household_id, lineage_root_id)
    REFERENCES local_pilot_asq3_reports (household_id, id),
  ADD CONSTRAINT local_pilot_asq3_reports_corrects_fk
    FOREIGN KEY (household_id, corrects_id)
    REFERENCES local_pilot_asq3_reports (household_id, id),
  ADD CONSTRAINT local_pilot_asq3_reports_lineage_revision_unique
    UNIQUE (household_id, lineage_root_id, revision_number);

CREATE UNIQUE INDEX local_pilot_asq3_reports_corrects_unique
  ON local_pilot_asq3_reports (household_id, corrects_id)
  WHERE corrects_id IS NOT NULL
    AND status IN ('draft', 'confirmed');

CREATE UNIQUE INDEX local_pilot_asq3_reports_current_unique
  ON local_pilot_asq3_reports (household_id, lineage_root_id)
  WHERE is_current;

CREATE FUNCTION pa_local_pilot_structured_document_lineage_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $lineage_guard$
DECLARE
  parent_report local_pilot_asq3_reports%ROWTYPE;
  latest_revision integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.lineage_root_id IS DISTINCT FROM OLD.lineage_root_id
      OR NEW.corrects_id IS DISTINCT FROM OLD.corrects_id
      OR NEW.revision_number IS DISTINCT FROM OLD.revision_number THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'structured document lineage metadata is immutable';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.corrects_id IS NULL THEN
    IF NEW.lineage_root_id IS DISTINCT FROM NEW.id
      OR NEW.revision_number IS DISTINCT FROM 1
      OR NEW.status IS DISTINCT FROM 'draft'
      OR NEW.is_current IS DISTINCT FROM false THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'invalid structured document root lineage';
    END IF;
    RETURN NEW;
  END IF;

  SELECT parent.*
  INTO parent_report
  FROM local_pilot_asq3_reports AS parent
  WHERE parent.household_id = NEW.household_id
    AND parent.id = NEW.corrects_id
  FOR UPDATE;

  IF NOT FOUND
    OR parent_report.status IS DISTINCT FROM 'confirmed'
    OR parent_report.is_current IS DISTINCT FROM true
    OR parent_report.document_type IS DISTINCT FROM NEW.document_type
    OR parent_report.schema_id IS DISTINCT FROM NEW.schema_id
    OR parent_report.lineage_root_id IS DISTINCT FROM NEW.lineage_root_id
    OR NEW.status IS DISTINCT FROM 'draft'
    OR NEW.is_current IS DISTINCT FROM false THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'invalid structured document correction lineage';
  END IF;

  SELECT report.revision_number
  INTO latest_revision
  FROM local_pilot_asq3_reports AS report
  WHERE report.household_id = NEW.household_id
    AND report.lineage_root_id = NEW.lineage_root_id
  ORDER BY report.revision_number DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND
    OR latest_revision >= 2147483647
    OR NEW.revision_number::bigint IS DISTINCT FROM latest_revision::bigint + 1 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'invalid structured document correction revision';
  END IF;

  RETURN NEW;
END;
$lineage_guard$;

REVOKE ALL ON FUNCTION pa_local_pilot_structured_document_lineage_guard() FROM PUBLIC;

CREATE TRIGGER local_pilot_structured_document_lineage_guard
BEFORE INSERT OR UPDATE ON local_pilot_asq3_reports
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_structured_document_lineage_guard();

CREATE OR REPLACE FUNCTION pa_local_pilot_asq3_report_transition_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $transition_guard$
DECLARE
  actor_member_id uuid := pa_local_pilot_current_member_id();
  actor_is_wife boolean;
  payload_changed boolean :=
    NEW.report_ciphertext IS DISTINCT FROM OLD.report_ciphertext
    OR NEW.source_media_type IS DISTINCT FROM OLD.source_media_type
    OR NEW.source_byte_size IS DISTINCT FROM OLD.source_byte_size
    OR NEW.source_fingerprint IS DISTINCT FROM OLD.source_fingerprint
    OR NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext;
BEGIN
  IF NEW.household_id IS DISTINCT FROM OLD.household_id
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.document_type IS DISTINCT FROM OLD.document_type
    OR NEW.schema_id IS DISTINCT FROM OLD.schema_id
    OR NEW.lineage_root_id IS DISTINCT FROM OLD.lineage_root_id
    OR NEW.corrects_id IS DISTINCT FROM OLD.corrects_id
    OR NEW.revision_number IS DISTINCT FROM OLD.revision_number
    OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
  END IF;

  SELECT member.relationship = 'wife'
  INTO actor_is_wife
  FROM local_pilot_members AS member
  WHERE member.household_id = OLD.household_id
    AND member.id = actor_member_id
    AND member.status = 'active'
    AND member.revoked_at IS NULL;

  -- Correction confirmation first retires only the predecessor's current
  -- marker. Its confirmed evidence, version and timestamps remain immutable.
  IF OLD.status = 'confirmed'
    AND NEW.status = 'confirmed'
    AND OLD.is_current
    AND NOT NEW.is_current THEN
    IF actor_is_wife IS DISTINCT FROM true
      OR NEW.version IS DISTINCT FROM OLD.version
      OR payload_changed
      OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
      OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
      OR NEW.retirement_reason IS DISTINCT FROM OLD.retirement_reason
      OR NEW.retired_at IS DISTINCT FROM OLD.retired_at
      OR NEW.retired_by_member_id IS DISTINCT FROM OLD.retired_by_member_id
      OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
      OR NOT EXISTS (
        SELECT 1
        FROM local_pilot_asq3_reports AS correction
        WHERE correction.household_id = OLD.household_id
          AND correction.corrects_id = OLD.id
          AND correction.lineage_root_id = OLD.lineage_root_id
          AND correction.document_type = OLD.document_type
          AND correction.schema_id = OLD.schema_id
          AND correction.status = 'draft'
          AND NOT correction.is_current
      ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR OLD.is_current
      OR NEW.is_current
      OR NEW.confirmed_by_member_id IS NOT NULL
      OR NEW.confirmed_at IS NOT NULL
      OR NEW.retirement_reason IS NOT NULL
      OR NEW.retired_at IS NOT NULL
      OR NEW.retired_by_member_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
    END IF;
    RETURN NEW;
  END IF;

  IF payload_changed THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR OLD.is_current
      OR NOT NEW.is_current
      OR actor_is_wife IS DISTINCT FROM true
      OR NEW.confirmed_by_member_id IS DISTINCT FROM actor_member_id
      OR NEW.confirmed_at IS NULL
      OR NEW.retirement_reason IS NOT NULL
      OR NEW.retired_at IS NOT NULL
      OR NEW.retired_by_member_id IS NOT NULL
      OR (
        NEW.corrects_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM local_pilot_asq3_reports AS parent
          WHERE parent.household_id = NEW.household_id
            AND parent.id = NEW.corrects_id
            AND parent.status = 'confirmed'
            AND NOT parent.is_current
            AND parent.document_type = NEW.document_type
            AND parent.schema_id = NEW.schema_id
            AND parent.lineage_root_id = NEW.lineage_root_id
        )
      ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'superseded' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR OLD.is_current
      OR NEW.is_current
      OR NEW.confirmed_by_member_id IS NOT NULL
      OR NEW.confirmed_at IS NOT NULL
      OR NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'
      OR NEW.retired_at IS NULL
      OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
    IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
      OR NOT OLD.is_current
      OR NEW.is_current
      OR actor_is_wife IS DISTINCT FROM true
      OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
      OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
      OR NEW.retirement_reason IS DISTINCT FROM 'deactivated_confirmed'
      OR NEW.retired_at IS NULL
      OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
END;
$transition_guard$;

CREATE FUNCTION pa_local_pilot_structured_document_handoff_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $handoff_guard$
BEGIN
  IF OLD.status = 'confirmed'
    AND NEW.status = 'confirmed'
    AND OLD.is_current
    AND NOT NEW.is_current
    AND NOT EXISTS (
      SELECT 1
      FROM local_pilot_asq3_reports AS correction
      WHERE correction.household_id = OLD.household_id
        AND correction.corrects_id = OLD.id
        AND correction.lineage_root_id = OLD.lineage_root_id
        AND correction.document_type = OLD.document_type
        AND correction.schema_id = OLD.schema_id
        AND correction.status = 'confirmed'
        AND correction.is_current
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'structured document correction handoff is incomplete';
  END IF;
  RETURN NULL;
END;
$handoff_guard$;

REVOKE ALL ON FUNCTION pa_local_pilot_structured_document_handoff_guard() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER local_pilot_structured_document_handoff_guard
AFTER UPDATE ON local_pilot_asq3_reports
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_structured_document_handoff_guard();

DO $structured_document_lineage_policies$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_asq3_reports_lineage_lock
      ON %1$I.local_pilot_asq3_reports
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND (
          (status = 'confirmed' AND is_current)
          OR (
            corrects_id IS NOT NULL
            AND status = 'superseded'
            AND NOT is_current
            AND confirmed_by_member_id IS NULL
            AND confirmed_at IS NULL
            AND retirement_reason = 'discarded_draft'
            AND retired_at IS NOT NULL
            AND retired_by_member_id IS NOT NULL
          )
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_asq3_reports.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_asq3_reports.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (false)
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
END;
$structured_document_lineage_policies$;

DO $structured_document_lineage_privileges$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
BEGIN
  EXECUTE pg_catalog.format(
    'GRANT INSERT(lineage_root_id,corrects_id,revision_number,is_current), UPDATE(is_current) ON TABLE %1$I.local_pilot_asq3_reports TO %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$structured_document_lineage_privileges$;

ALTER TABLE local_pilot_asq3_reports FORCE ROW LEVEL SECURITY;

DO $extend_structured_document_lineage_purge$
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
    function_definition, 'SELECT count(*) = 16', 'SELECT count(*) = 17'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0016_local_pilot_child_growth_journals.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0017_local_pilot_structured_document_lineage.up.sql'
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
$extend_structured_document_lineage_purge$;

COMMIT;
