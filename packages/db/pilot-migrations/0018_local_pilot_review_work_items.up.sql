BEGIN;

DO $review_work_items_contract$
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
         '0017_local_pilot_structured_document_lineage.up.sql'
       ]::text[]
    OR pg_catalog.to_regclass(
         pg_catalog.format('%I.local_pilot_review_work_items', pilot_schema_name)
       ) IS NOT NULL
    OR pg_catalog.to_regclass(
         pg_catalog.format('%I.local_pilot_review_work_item_reads', pilot_schema_name)
       ) IS NOT NULL
    OR pg_catalog.to_regclass(
         pg_catalog.format('%I.local_pilot_review_reconcile_leases', pilot_schema_name)
       ) IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot review work-item migration requires the exact prior contract';
  END IF;
END;
$review_work_items_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_deletion_requests,
  local_pilot_purge_receipts
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE local_pilot_review_work_items (
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  item_id uuid NOT NULL
    CONSTRAINT local_pilot_review_work_items_item_id_uuidv7
    CHECK (
      substring(item_id::text FROM 15 FOR 1) = '7'
      AND substring(item_id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  subject_kind text NOT NULL
    CONSTRAINT local_pilot_review_work_items_subject_kind_check
    CHECK (subject_kind IN (
      'child_profile', 'asq3_report', 'health_exam', 'knowledge_source'
    )),
  subject_id uuid NOT NULL,
  subject_version integer NOT NULL
    CONSTRAINT local_pilot_review_work_items_subject_version_check
    CHECK (subject_version BETWEEN 1 AND 2147483647),
  action text NOT NULL
    CONSTRAINT local_pilot_review_work_items_action_check
    CHECK (action IN (
      'confirm_child_profile',
      'review_asq3_report',
      'review_health_exam',
      'publish_knowledge_source',
      'resume_knowledge_publication',
      'retry_knowledge_cleanup',
      'repair_knowledge_index'
    )),
  required_role text NOT NULL
    CONSTRAINT local_pilot_review_work_items_required_role_check
    CHECK (required_role IN ('family_steward', 'system_admin')),
  CONSTRAINT local_pilot_review_work_items_action_role_check
    CHECK (
      (
        action IN (
          'confirm_child_profile', 'review_asq3_report', 'review_health_exam'
        )
        AND required_role = 'family_steward'
      )
      OR (
        action IN (
          'publish_knowledge_source',
          'resume_knowledge_publication',
          'retry_knowledge_cleanup',
          'repair_knowledge_index'
        )
        AND required_role = 'system_admin'
      )
    ),
  CONSTRAINT local_pilot_review_work_items_subject_action_check
    CHECK (
      (subject_kind = 'child_profile' AND action = 'confirm_child_profile')
      OR (subject_kind = 'asq3_report' AND action = 'review_asq3_report')
      OR (subject_kind = 'health_exam' AND action = 'review_health_exam')
      OR (
        subject_kind = 'knowledge_source'
        AND action IN (
          'publish_knowledge_source',
          'resume_knowledge_publication',
          'retry_knowledge_cleanup',
          'repair_knowledge_index'
        )
      )
    ),
  status text NOT NULL
    CONSTRAINT local_pilot_review_work_items_status_check
    CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  closed_at timestamptz,
  CONSTRAINT local_pilot_review_work_items_pkey PRIMARY KEY (household_id, item_id),
  CONSTRAINT local_pilot_review_work_items_identity_unique
    UNIQUE (household_id, subject_kind, subject_id, subject_version, action),
  CONSTRAINT local_pilot_review_work_items_lifecycle_check
    CHECK (
      (status = 'open' AND closed_at IS NULL)
      OR (status = 'closed' AND closed_at IS NOT NULL)
    ),
  CONSTRAINT local_pilot_review_work_items_time_check
    CHECK (
      created_at <= updated_at
      AND (closed_at IS NULL OR (created_at <= closed_at AND closed_at <= updated_at))
    )
);

CREATE INDEX local_pilot_review_work_items_inbox_idx
  ON local_pilot_review_work_items (
    household_id, status, updated_at DESC, item_id DESC
  );

CREATE TABLE local_pilot_review_work_item_reads (
  -- The managed insert path proves an open parent row in the same statement.
  -- Parent rows have no runtime DELETE path; purge deletes markers first. An
  -- FK here would require granting runtime a mutable parent-key privilege for
  -- PostgreSQL's internal KEY SHARE lock, weakening the minimal-write boundary.
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  item_id uuid NOT NULL,
  member_id uuid NOT NULL,
  read_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_review_work_item_reads_pkey
    PRIMARY KEY (household_id, item_id, member_id),
  CONSTRAINT local_pilot_review_work_item_reads_member_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES local_pilot_members (household_id, id)
);

CREATE TABLE local_pilot_review_reconcile_leases (
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  generation integer NOT NULL
    CONSTRAINT local_pilot_review_reconcile_leases_generation_check
    CHECK (generation BETWEEN 1 AND 2147483647),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_review_reconcile_leases_pkey PRIMARY KEY (household_id)
);

REVOKE ALL ON TABLE
  local_pilot_review_work_items,
  local_pilot_review_work_item_reads,
  local_pilot_review_reconcile_leases
FROM PUBLIC;

DO $review_work_item_policies$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  migration_role_name text := current_user;
BEGIN
  EXECUTE pg_catalog.format(
    'REVOKE ALL ON TABLE %1$I.local_pilot_review_work_items, %1$I.local_pilot_review_work_item_reads, %1$I.local_pilot_review_reconcile_leases FROM %2$I, %3$I, %4$I, %5$I',
    pilot_schema_name, runtime_role_name, migration_role_name,
    pg_catalog.current_setting('app.local_pilot_issuer_role', true), maintenance_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_work_items_runtime_select
      ON %1$I.local_pilot_review_work_items
      FOR SELECT TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_items.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_items.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_reconcile_leases_runtime_select
      ON %1$I.local_pilot_review_reconcile_leases
      FOR SELECT TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_reconcile_leases.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_reconcile_leases.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_reconcile_leases_runtime_insert
      ON %1$I.local_pilot_review_reconcile_leases
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND generation = 1
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_reconcile_leases.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_reconcile_leases.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_reconcile_leases_runtime_update
      ON %1$I.local_pilot_review_reconcile_leases
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_reconcile_leases.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_reconcile_leases.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_reconcile_leases.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_reconcile_leases.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_work_items_runtime_insert
      ON %1$I.local_pilot_review_work_items
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND status = 'open' AND closed_at IS NULL
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_items.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_items.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_work_items_runtime_update
      ON %1$I.local_pilot_review_work_items
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_items.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_items.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_items.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_items.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_work_item_reads_runtime_select
      ON %1$I.local_pilot_review_work_item_reads
      FOR SELECT TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_item_reads.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_item_reads.household_id
            AND member.id = local_pilot_review_work_item_reads.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_work_item_reads_runtime_insert
      ON %1$I.local_pilot_review_work_item_reads
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_item_reads.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_item_reads.household_id
            AND member.id = local_pilot_review_work_item_reads.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_work_items AS item
          WHERE item.household_id = local_pilot_review_work_item_reads.household_id
            AND item.item_id = local_pilot_review_work_item_reads.item_id
            AND item.status = 'open'
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_review_work_item_reads_runtime_update
      ON %1$I.local_pilot_review_work_item_reads
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_item_reads.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_item_reads.household_id
            AND member.id = local_pilot_review_work_item_reads.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_work_items AS item
          WHERE item.household_id = local_pilot_review_work_item_reads.household_id
            AND item.item_id = local_pilot_review_work_item_reads.item_id
            AND item.status = 'open'
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND member_id = %1$I.pa_local_pilot_current_member_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_review_work_item_reads.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_review_work_item_reads.household_id
            AND member.id = local_pilot_review_work_item_reads.member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_work_items AS item
          WHERE item.household_id = local_pilot_review_work_item_reads.household_id
            AND item.item_id = local_pilot_review_work_item_reads.item_id
            AND item.status = 'open'
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_review_work_items_purge_function_select ON %1$I.local_pilot_review_work_items FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_review_work_items_purge_function_delete ON %1$I.local_pilot_review_work_items FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_review_work_item_reads_purge_function_select ON %1$I.local_pilot_review_work_item_reads FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_review_work_item_reads_purge_function_delete ON %1$I.local_pilot_review_work_item_reads FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_review_reconcile_leases_purge_function_select ON %1$I.local_pilot_review_reconcile_leases FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_review_reconcile_leases_purge_function_delete ON %1$I.local_pilot_review_reconcile_leases FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );

  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE %1$I.local_pilot_review_work_items, %1$I.local_pilot_review_work_item_reads, %1$I.local_pilot_review_reconcile_leases TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,item_id,subject_kind,subject_id,subject_version,action,required_role,status), UPDATE(required_role,status,updated_at,closed_at) ON TABLE %1$I.local_pilot_review_work_items TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,item_id,member_id), UPDATE(read_at) ON TABLE %1$I.local_pilot_review_work_item_reads TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,generation), UPDATE(generation,updated_at) ON TABLE %1$I.local_pilot_review_reconcile_leases TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, DELETE ON TABLE %1$I.local_pilot_review_work_items, %1$I.local_pilot_review_work_item_reads, %1$I.local_pilot_review_reconcile_leases TO %2$I',
    pilot_schema_name, migration_role_name
  );
END;
$review_work_item_policies$;

ALTER TABLE local_pilot_review_work_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_review_work_items FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_review_work_item_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_review_work_item_reads FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_review_reconcile_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_review_reconcile_leases FORCE ROW LEVEL SECURITY;

DO $extend_review_work_item_purge$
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
    function_definition, 'SELECT count(*) = 17', 'SELECT count(*) = 18'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0017_local_pilot_structured_document_lineage.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0018_local_pilot_review_work_items.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_work_items AS review_item
          WHERE review_item.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_work_item_reads AS read_marker
          WHERE read_marker.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge coordinate source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$DELETE FROM %1$I.local_pilot_child_growth_journals AS growth_journal
        WHERE growth_journal.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := old_fragment || pg_catalog.format(
    $$
        DELETE FROM %1$I.local_pilot_review_work_item_reads AS read_marker
        WHERE read_marker.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_review_work_items AS review_item
        WHERE review_item.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
        WHERE review_lease.household_id = p_household_id;$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge delete source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_work_items AS review_item
          WHERE review_item.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_work_item_reads AS read_marker
          WHERE read_marker.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id = p_household_id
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
    pilot_schema_name, current_user
  );
END;
$extend_review_work_item_purge$;

COMMIT;
