BEGIN;

DO $child_growth_journals_contract$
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
         '0015_local_pilot_presentation_failure_code.up.sql'
       ]::text[]
    OR pg_catalog.to_regclass(
         pg_catalog.format('%I.local_pilot_child_growth_journals', pilot_schema_name)
       ) IS NOT NULL
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      WHERE routine.pronamespace = pilot_schema_name::pg_catalog.regnamespace
        AND routine.proname = 'pa_local_pilot_child_growth_journal_transition_guard'
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child growth-journal migration requires the exact prior contract';
  END IF;
END;
$child_growth_journals_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_deletion_requests,
  local_pilot_purge_receipts
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE local_pilot_child_growth_journals (
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_growth_journals_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  observed_on date NOT NULL,
  version integer NOT NULL
    CONSTRAINT local_pilot_child_growth_journals_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  status text NOT NULL
    CONSTRAINT local_pilot_child_growth_journals_status_check
    CHECK (status IN ('active', 'archived')),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_growth_journals_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_growth_journals_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  archived_at timestamptz,
  CONSTRAINT local_pilot_child_growth_journals_pkey PRIMARY KEY (household_id, id),
  CONSTRAINT local_pilot_child_growth_journals_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_growth_journals_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_growth_journals_lifecycle_check
    CHECK (
      (status = 'active' AND archived_at IS NULL)
      OR (status = 'archived' AND archived_at IS NOT NULL)
    ),
  CONSTRAINT local_pilot_child_growth_journals_time_check
    CHECK (
      created_at <= updated_at
      AND (archived_at IS NULL OR (created_at <= archived_at AND archived_at <= updated_at))
    )
);

CREATE INDEX local_pilot_child_growth_journals_household_observed_idx
  ON local_pilot_child_growth_journals (
    household_id, observed_on DESC, created_at DESC, id DESC
  );

CREATE FUNCTION pa_local_pilot_child_growth_journal_transition_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $transition_guard$
BEGIN
  IF NEW.household_id IS DISTINCT FROM OLD.household_id
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.version IS DISTINCT FROM OLD.version + 1
    OR NEW.updated_at IS DISTINCT FROM statement_timestamp()
    OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'invalid child growth-journal transition';
  END IF;

  IF OLD.status = 'active' AND NEW.status = 'active' THEN
    IF NEW.archived_at IS NOT NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'invalid child growth-journal transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'active' AND NEW.status = 'archived' THEN
    IF NEW.observed_on IS DISTINCT FROM OLD.observed_on
      OR NEW.payload_ciphertext IS DISTINCT FROM OLD.payload_ciphertext
      OR NEW.archived_at IS DISTINCT FROM NEW.updated_at THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'invalid child growth-journal transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'archived' AND NEW.status = 'active' THEN
    IF NEW.observed_on IS DISTINCT FROM OLD.observed_on
      OR NEW.payload_ciphertext IS DISTINCT FROM OLD.payload_ciphertext
      OR NEW.archived_at IS NOT NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'invalid child growth-journal transition';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = '23514',
    MESSAGE = 'invalid child growth-journal transition';
END;
$transition_guard$;

REVOKE ALL ON FUNCTION pa_local_pilot_child_growth_journal_transition_guard() FROM PUBLIC;

CREATE TRIGGER local_pilot_child_growth_journal_transition_guard
BEFORE UPDATE ON local_pilot_child_growth_journals
FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_child_growth_journal_transition_guard();

REVOKE ALL ON TABLE local_pilot_child_growth_journals FROM PUBLIC;

DO $child_growth_journal_policies$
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
    'REVOKE ALL ON TABLE %1$I.local_pilot_child_growth_journals FROM %2$I, %3$I, %4$I, %5$I',
    pilot_schema_name, runtime_role_name, issuer_role_name, maintenance_role_name,
    migration_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_growth_journals_runtime_select
      ON %1$I.local_pilot_child_growth_journals
      FOR SELECT TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_growth_journals.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_growth_journals.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_growth_journals_runtime_insert
      ON %1$I.local_pilot_child_growth_journals
      FOR INSERT TO %2$I
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND created_by_member_id = %1$I.pa_local_pilot_current_member_id()
        AND version = 1 AND status = 'active' AND archived_at IS NULL
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_growth_journals.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_growth_journals.household_id
            AND member.id = local_pilot_child_growth_journals.created_by_member_id
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_growth_journals_runtime_update
      ON %1$I.local_pilot_child_growth_journals
      FOR UPDATE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_growth_journals.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_growth_journals.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
      WITH CHECK (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_growth_journals.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_growth_journals.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    $policy$
      CREATE POLICY local_pilot_child_growth_journals_runtime_delete
      ON %1$I.local_pilot_child_growth_journals
      FOR DELETE TO %2$I
      USING (
        current_user = %3$L
        AND household_id = %1$I.pa_local_pilot_current_household_id()
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_households AS household
          WHERE household.id = local_pilot_child_growth_journals.household_id
            AND household.status = 'active' AND household.stop_use_epoch = 0
        )
        AND EXISTS (
          SELECT 1 FROM %1$I.local_pilot_members AS member
          WHERE member.household_id = local_pilot_child_growth_journals.household_id
            AND member.id = %1$I.pa_local_pilot_current_member_id()
            AND member.status = 'active' AND member.revoked_at IS NULL
        )
      )
    $policy$,
    pilot_schema_name, runtime_role_name, runtime_role_name
  );

  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_child_growth_journals_purge_function_select ON %1$I.local_pilot_child_growth_journals FOR SELECT TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );
  EXECUTE pg_catalog.format(
    'CREATE POLICY local_pilot_child_growth_journals_purge_function_delete ON %1$I.local_pilot_child_growth_journals FOR DELETE TO %2$I USING (current_user = %2$L AND session_user = %3$L)',
    pilot_schema_name, migration_role_name, maintenance_role_name
  );

  EXECUTE pg_catalog.format(
    'GRANT SELECT, DELETE ON TABLE %1$I.local_pilot_child_growth_journals TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,id,observed_on,version,status,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(observed_on,version,status,payload_ciphertext,updated_at,archived_at) ON TABLE %1$I.local_pilot_child_growth_journals TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, DELETE ON TABLE %1$I.local_pilot_child_growth_journals TO %2$I',
    pilot_schema_name, migration_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT UPDATE(id) ON TABLE %1$I.local_pilot_child_growth_journals TO %2$I',
    pilot_schema_name, migration_role_name
  );
END;
$child_growth_journal_policies$;

ALTER TABLE local_pilot_child_growth_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_growth_journals FORCE ROW LEVEL SECURITY;

DO $extend_child_growth_journal_purge$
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
    function_definition, 'SELECT count(*) = 15', 'SELECT count(*) = 16'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0015_local_pilot_presentation_failure_code.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0016_local_pilot_child_growth_journals.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge coordinate source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$DELETE FROM %1$I.local_pilot_child_books AS book
        WHERE book.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := old_fragment || pg_catalog.format(
    $$
        DELETE FROM %1$I.local_pilot_child_growth_journals AS growth_journal
        WHERE growth_journal.household_id = p_household_id;$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge delete source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_growth_journals AS growth_journal
          WHERE growth_journal.household_id = p_household_id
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
$extend_child_growth_journal_purge$;

COMMIT;
