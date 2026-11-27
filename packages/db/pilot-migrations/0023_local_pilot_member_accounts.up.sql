BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR pg_catalog.current_setting('role') <> 'none'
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
         '0018_local_pilot_review_work_items.up.sql',
         '0019_local_pilot_member_authority.up.sql',
         '0020_local_pilot_report_authority.up.sql',
         '0021_local_pilot_growth_authority.up.sql',
         '0022_local_pilot_member_governance.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='account binding migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- One transaction freezes the member set and household lifecycle during the backfill.
-- The direct non-superuser owner sees all rows only until FORCE is restored below.
LOCK TABLE local_pilot_households, local_pilot_members IN ACCESS EXCLUSIVE MODE;
ALTER TABLE local_pilot_households NO FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY;

CREATE TABLE local_pilot_accounts (
  account_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  household_id uuid NOT NULL,
  member_id uuid NOT NULL,
  status text NOT NULL
    CONSTRAINT local_pilot_accounts_status_check CHECK (status IN ('pending','active','disabled')),
  auth_version integer NOT NULL DEFAULT 1
    CONSTRAINT local_pilot_accounts_auth_version_check CHECK (auth_version > 0),
  CONSTRAINT local_pilot_accounts_household_member_key UNIQUE (household_id, member_id),
  CONSTRAINT local_pilot_accounts_member_fk FOREIGN KEY (household_id, member_id)
    REFERENCES local_pilot_members (household_id, id) ON DELETE CASCADE
);

INSERT INTO local_pilot_accounts (household_id, member_id, status)
SELECT member.household_id, member.id,
       CASE WHEN household.status = 'active' AND household.stop_use_epoch = 0
                  AND member.status = 'active' AND member.revoked_at IS NULL
            THEN 'pending' ELSE 'disabled' END
FROM local_pilot_members member JOIN local_pilot_households household ON member.household_id = household.id
WHERE household.status <> 'deleted';

ALTER TABLE local_pilot_households FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_members FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_accounts FORCE ROW LEVEL SECURITY;

DO $access$
DECLARE
  owner_name text := current_user;
  maintenance_name text := current_setting('app.local_pilot_maintenance_role');
  during_trigger text := 'pg_catalog.pg_trigger_depth() > 0';
  during_provision text := during_trigger
    || ' AND pg_catalog.pg_has_role(session_user, current_user, ''USAGE'')'
    || ' AND id::text = pg_catalog.current_setting(''app.local_pilot_account_parent'', true)'
    || ' AND status = ''active'' AND stop_use_epoch = 0';
BEGIN
  EXECUTE format('REVOKE ALL ON local_pilot_accounts FROM PUBLIC, %I, %I, %I, %I',
    owner_name, current_setting('app.local_pilot_runtime_role'),
    current_setting('app.local_pilot_issuer_role'), maintenance_name);
  EXECUTE format('GRANT SELECT, INSERT, DELETE, UPDATE(status, auth_version) ON local_pilot_accounts TO %I', owner_name);
  EXECUTE format('CREATE POLICY account_trigger_read ON local_pilot_accounts FOR SELECT TO %I USING (%s)', owner_name, during_trigger);
  EXECUTE format('CREATE POLICY account_trigger_insert ON local_pilot_accounts FOR INSERT TO %I WITH CHECK (%s AND status IN (''pending'',''disabled'') AND auth_version = 1)', owner_name, during_trigger);
  EXECUTE format('CREATE POLICY account_trigger_disable ON local_pilot_accounts FOR UPDATE TO %I USING (%s AND status <> ''disabled'') WITH CHECK (%s AND status = ''disabled'')', owner_name, during_trigger, during_trigger);
  EXECUTE format('CREATE POLICY account_purge_read ON local_pilot_accounts FOR SELECT TO %I USING (session_user = %L)', owner_name, maintenance_name);
  EXECUTE format('CREATE POLICY account_purge_delete ON local_pilot_accounts FOR DELETE TO %I USING (session_user = %L)', owner_name, maintenance_name);
  -- Fresh provisioning is deliberately INSERT-only. Only its member trigger needs
  -- a shared lock on a still-active parent; it does not grant the owner a general roster read.
  EXECUTE format('CREATE POLICY account_provision_household_read ON local_pilot_households FOR SELECT TO %I USING (%s)', owner_name, during_provision);
  EXECUTE format('CREATE POLICY account_provision_household_lock ON local_pilot_households FOR UPDATE TO %I USING (%s) WITH CHECK (false)', owner_name, during_provision);
END;
$access$;

DO $functions$
DECLARE
  s text := current_schema();
BEGIN
  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_sync_member_account()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
    DECLARE
      previous_parent text;
    BEGIN
      IF TG_RELID = '%1$I.local_pilot_members'::regclass AND TG_NAME = 'local_pilot_member_account_sync' THEN
        IF TG_OP = 'INSERT' THEN
          -- Keep this row coordinate local to the lock, even inside a nested trigger.
          previous_parent := current_setting('app.local_pilot_account_parent', true);
          PERFORM set_config('app.local_pilot_account_parent', NEW.household_id::text, true);
          -- This lock also serializes creation against a concurrent household stop.
          PERFORM 1 FROM %1$I.local_pilot_households
            WHERE id = NEW.household_id AND status = 'active' AND stop_use_epoch = 0 FOR SHARE;
          IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='account provisioning requires an active household';
          END IF;
          PERFORM set_config('app.local_pilot_account_parent', coalesce(previous_parent, ''), true);
          INSERT INTO %1$I.local_pilot_accounts (household_id, member_id, status)
            VALUES (NEW.household_id, NEW.id, CASE WHEN NEW.status = 'active' THEN 'pending' ELSE 'disabled' END);
        ELSIF TG_OP = 'UPDATE' AND OLD.status <> NEW.status AND NEW.status = 'revoked' THEN
          UPDATE %1$I.local_pilot_accounts SET status = 'disabled', auth_version = auth_version + 1
            WHERE household_id = NEW.household_id AND member_id = NEW.id AND status <> 'disabled';
        END IF;
      ELSIF TG_RELID = '%1$I.local_pilot_households'::regclass AND TG_NAME = 'local_pilot_household_accounts_disable' AND TG_OP = 'UPDATE' THEN
        UPDATE %1$I.local_pilot_accounts SET status = 'disabled', auth_version = auth_version + 1
          WHERE household_id = NEW.id AND status <> 'disabled';
      ELSE
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='unexpected account trigger source';
      END IF;
      RETURN NULL;
    END;
    $body$
  $ddl$, s);
END;
$functions$;

CREATE TRIGGER local_pilot_member_account_sync
AFTER INSERT OR UPDATE OF status ON local_pilot_members FOR EACH ROW
EXECUTE FUNCTION pa_local_pilot_sync_member_account();
CREATE TRIGGER local_pilot_household_accounts_disable
AFTER UPDATE OF status ON local_pilot_households FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status <> 'active')
EXECUTE FUNCTION pa_local_pilot_sync_member_account();
DO $trigger_acl$
BEGIN
  EXECUTE format('REVOKE ALL ON FUNCTION pa_local_pilot_sync_member_account() FROM PUBLIC, %I, %I, %I, %I',
    current_user, current_setting('app.local_pilot_runtime_role'),
    current_setting('app.local_pilot_issuer_role'), current_setting('app.local_pilot_maintenance_role'));
END;
$trigger_acl$;

-- The watermark is also used against restored backups. Keep the legacy receipt
-- format while purging account identifiers and attesting the extended ledger.
DO $purge_ledger$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  edit record;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', routine, current_user);
  definition := pg_get_functiondef(routine);
  FOR edit IN SELECT * FROM (VALUES
    ($frag$SELECT count(*) = 22$frag$, $frag$SELECT count(*) = 23$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0022_local_pilot_member_governance.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0022_local_pilot_member_governance.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0023_local_pilot_member_accounts.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$),
    ($frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id <> p_household_id
        )$frag$, $frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_accounts AS account
          WHERE account.household_id <> p_household_id
        )$frag$),
    ($frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id = p_household_id
        )$frag$, $frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_accounts AS account
          WHERE account.household_id = p_household_id
        )$frag$),
    ($frag$DELETE FROM %1$I.local_pilot_member_role_events AS role_event
        WHERE role_event.household_id = p_household_id;$frag$, $frag$DELETE FROM %1$I.local_pilot_member_role_events AS role_event
        WHERE role_event.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_accounts AS account
        WHERE account.household_id = p_household_id;$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := format(edit.before_text, current_schema());
    edit.after_text := format(edit.after_text, current_schema());
    IF strpos(definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor account purge contract';
    END IF;
    definition := replace(definition, edit.before_text, edit.after_text);
  END LOOP;
  EXECUTE definition;
  IF NOT had_execute THEN
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I', routine, current_user);
  END IF;
END;
$purge_ledger$;

COMMIT;
