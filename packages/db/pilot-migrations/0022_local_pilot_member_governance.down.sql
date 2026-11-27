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
         '0018_local_pilot_review_work_items.up.sql',
         '0019_local_pilot_member_authority.up.sql',
         '0020_local_pilot_report_authority.up.sql',
         '0021_local_pilot_growth_authority.up.sql',
         '0022_local_pilot_member_governance.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'member governance migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- A downgrade must not erase an authorization history or an outstanding handoff.
LOCK TABLE local_pilot_member_role_events IN ACCESS EXCLUSIVE MODE;
ALTER TABLE local_pilot_member_role_events NO FORCE ROW LEVEL SECURITY;
DO $history$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_member_role_events) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='member governance history must be preserved';
  END IF;
END;
$history$;

DROP FUNCTION pa_local_pilot_apply_member_governance(text,uuid,integer), pa_local_pilot_member_governance_state(integer);
DROP POLICY member_governance_update ON local_pilot_members;
DROP TABLE local_pilot_member_role_events;

DO $stop_use$
DECLARE
  routine regprocedure := 'pa_local_pilot_request_household_deletion(uuid)'::regprocedure;
  definition text;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
  old_guard text := format($old$IF locked_member_count <> 2 OR (SELECT count(*) FROM %1$I.local_pilot_members WHERE household_id = household_scope) <> 2$old$,current_schema());
  new_guard text := format($new$IF locked_member_count <> 2$new$,current_schema());
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,old_guard)=0 THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='stop-use member guard drift'; END IF;
  EXECUTE replace(definition,old_guard,new_guard);
  IF NOT had_execute THEN
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user);
  END IF;
END;
$stop_use$;

DO $purge_ledger$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  function_oid regprocedure;
  function_definition text;

  edit record;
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

  FOR edit IN SELECT * FROM (VALUES
    ($frag$SELECT count(*) = 22$frag$, $frag$SELECT count(*) = 21$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0021_local_pilot_growth_authority.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0022_local_pilot_member_governance.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0021_local_pilot_growth_authority.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$),
    ($frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id <> p_household_id
        )$frag$, $frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id <> p_household_id
        )$frag$),
    ($frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id = p_household_id
        )$frag$, $frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id = p_household_id
        )$frag$),
    ($frag$DELETE FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
        WHERE review_lease.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_member_role_events AS role_event
        WHERE role_event.household_id = p_household_id;$frag$, $frag$DELETE FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
        WHERE review_lease.household_id = p_household_id;$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := pg_catalog.format(edit.before_text, pilot_schema_name);
    edit.after_text := pg_catalog.format(edit.after_text, pilot_schema_name);
    IF pg_catalog.strpos(function_definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'unexpected predecessor purge function';
    END IF;
    function_definition := pg_catalog.replace(function_definition, edit.before_text, edit.after_text);
  END LOOP;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name, current_user
  );
END;
$purge_ledger$;

COMMIT;
