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
         '0021_local_pilot_growth_authority.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'member governance migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- revision orders all changes for one household. The latest proposal also serves as its
-- pending handoff, so any intervening change invalidates the earlier confirmation.
CREATE TABLE local_pilot_member_role_events (
  household_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  actor_member_id uuid NOT NULL,
  target_member_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('set_co_guardian','set_caregiver','grant_admin',
    'remove_admin','revoke','propose_primary','confirm_primary')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (household_id, revision),
  FOREIGN KEY (household_id, actor_member_id) REFERENCES local_pilot_members (household_id, id),
  FOREIGN KEY (household_id, target_member_id) REFERENCES local_pilot_members (household_id, id)
);
ALTER TABLE local_pilot_member_role_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_member_role_events FORCE ROW LEVEL SECURITY;

DO $access$
DECLARE
  owner_name text := current_user;
  runtime_name text := current_setting('app.local_pilot_runtime_role');
  maintenance_name text := current_setting('app.local_pilot_maintenance_role');
  scope text := format('current_user = %L AND session_user = %L AND household_id = %I.pa_local_pilot_current_household_id()', owner_name, runtime_name, current_schema());
  purge text := format('current_user = %L AND session_user = %L', owner_name, maintenance_name);
BEGIN
  EXECUTE format('REVOKE ALL ON local_pilot_member_role_events FROM PUBLIC, %I, %I, %I, %I',
    owner_name, runtime_name, maintenance_name, current_setting('app.local_pilot_issuer_role'));
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON local_pilot_member_role_events TO %I',owner_name);
  EXECUTE format('CREATE POLICY role_events_read ON local_pilot_member_role_events FOR SELECT TO %I USING (%s)',owner_name,scope);
  EXECUTE format('CREATE POLICY role_events_append ON local_pilot_member_role_events FOR INSERT TO %I WITH CHECK (%s AND actor_member_id = %I.pa_local_pilot_current_member_id())',owner_name,scope,current_schema());
  EXECUTE format('CREATE POLICY role_events_purge_read ON local_pilot_member_role_events FOR SELECT TO %I USING (%s)',owner_name,purge);
  EXECUTE format('CREATE POLICY role_events_purge_delete ON local_pilot_member_role_events FOR DELETE TO %I USING (%s)',owner_name,purge);
  EXECUTE format('CREATE POLICY member_governance_update ON local_pilot_members FOR UPDATE TO %I USING (%s AND status = ''active'' AND revoked_at IS NULL) WITH CHECK (%s AND status = ''active'' AND revoked_at IS NULL)',owner_name,scope,scope);
END;
$access$;

DO $functions$
DECLARE
  s text := current_schema();
  r text := current_setting('app.local_pilot_runtime_role');
BEGIN
  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_member_governance_state(p_before integer DEFAULT NULL)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
    DECLARE
      h uuid := %1$I.pa_local_pilot_current_household_id();
      a uuid := %1$I.pa_local_pilot_current_member_id();
      actor %1$I.local_pilot_members%%ROWTYPE;
      latest %1$I.local_pilot_member_role_events%%ROWTYPE;
      roster jsonb := '[]';
      history jsonb := '[]';
      pending jsonb;
      next_before integer;
    BEGIN
      IF session_user <> %2$L OR current_setting('role') <> 'none' OR h IS NULL OR a IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member governance denied';
      END IF;
      PERFORM 1 FROM %1$I.local_pilot_households
        WHERE id=h AND status='active' AND stop_use_epoch=0 FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member governance denied'; END IF;
      SELECT * INTO actor FROM %1$I.local_pilot_members WHERE household_id=h AND id=a AND status='active' AND revoked_at IS NULL;
      IF NOT FOUND OR (NOT actor.system_admin AND actor.role <> 'primary_guardian') THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member governance denied';
      END IF;
      IF p_before < 1 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid audit cursor'; END IF;
      SELECT * INTO latest FROM %1$I.local_pilot_member_role_events WHERE household_id=h ORDER BY revision DESC LIMIT 1;
      IF latest.action = 'propose_primary' THEN
        SELECT jsonb_build_object('targetMemberId', id, 'revision',latest.revision,'relationship',relationship,'role',role)
          INTO pending FROM %1$I.local_pilot_members WHERE household_id=h AND id=latest.target_member_id AND status='active';
      END IF;
      IF actor.system_admin THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('memberId', id,'relationship',relationship,'role',role,
          'systemAdmin',system_admin,'status',status) ORDER BY created_at,id),'[]'::jsonb)
          INTO roster FROM %1$I.local_pilot_members WHERE household_id=h;
        SELECT coalesce(jsonb_agg(jsonb_build_object('revision',revision,'actorMemberId',actor_member_id,
          'targetMemberId',target_member_id,'action',action,'occurredAt',occurred_at) ORDER BY revision DESC),'[]'::jsonb),
          CASE WHEN min(revision)>1 THEN min(revision) END INTO history,next_before FROM
          (SELECT * FROM %1$I.local_pilot_member_role_events WHERE household_id=h AND (p_before IS NULL OR revision<p_before)
            ORDER BY revision DESC LIMIT 30) AS page;
      END IF;
      RETURN jsonb_build_object('viewerMemberId',a,'role',actor.role,'systemAdmin',actor.system_admin,
        'revision',coalesce(latest.revision,0),'members',roster,'audit',history,'pendingHandoff',pending,'nextBeforeRevision',next_before);
    END;
    $body$
  $ddl$,s,r);

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_apply_member_governance(p_action text,p_target uuid,p_expected integer)
    RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
    DECLARE
      h uuid := %1$I.pa_local_pilot_current_household_id();
      a uuid := %1$I.pa_local_pilot_current_member_id();
      actor %1$I.local_pilot_members%%ROWTYPE;
      target %1$I.local_pilot_members%%ROWTYPE;
      latest %1$I.local_pilot_member_role_events%%ROWTYPE;
      new_role text;
    BEGIN
      IF session_user <> %2$L OR current_setting('role') <> 'none' OR h IS NULL OR a IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member governance denied';
      END IF;
      IF p_expected IS NULL OR p_expected < 0 OR p_target IS NULL OR p_action IS NULL OR p_action NOT IN
        ('set_co_guardian','set_caregiver','grant_admin','remove_admin','revoke','propose_primary','confirm_primary') THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid member governance input';
      END IF;
      PERFORM 1 FROM %1$I.local_pilot_households WHERE id=h AND status='active' AND stop_use_epoch=0 FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member governance denied'; END IF;
      SELECT * INTO actor FROM %1$I.local_pilot_members WHERE household_id=h AND id=a AND status='active' AND revoked_at IS NULL FOR UPDATE;
      IF NOT FOUND OR (p_action='confirm_primary' AND actor.role <> 'primary_guardian')
        OR (p_action<>'confirm_primary' AND NOT actor.system_admin)
        OR (p_target=a AND p_action<>'propose_primary') THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member governance denied';
      END IF;
      SELECT * INTO latest FROM %1$I.local_pilot_member_role_events WHERE household_id=h ORDER BY revision DESC LIMIT 1;
      IF coalesce(latest.revision,0) <> p_expected THEN
        RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='member governance revision changed';
      END IF;
      SELECT * INTO target FROM %1$I.local_pilot_members WHERE household_id=h AND id=p_target
        AND status='active' AND revoked_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member governance denied'; END IF;
      CASE
        WHEN p_action IN ('set_caregiver','set_co_guardian') THEN
          new_role := CASE p_action WHEN 'set_caregiver' THEN 'caregiver' ELSE 'co_guardian' END;
          IF target.role='primary_guardian' OR (new_role='caregiver' AND target.system_admin) THEN
            RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member role protected';
          END IF;
          IF target.role=new_role THEN RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='role already set'; END IF;
          UPDATE %1$I.local_pilot_members SET role=new_role,updated_at=clock_timestamp() WHERE household_id=h AND id=p_target;
        WHEN p_action IN ('grant_admin','remove_admin') THEN
          IF target.role='caregiver' THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='guardian required'; END IF;
          IF target.system_admin=(p_action='grant_admin') THEN RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='administration already set'; END IF;
          UPDATE %1$I.local_pilot_members SET system_admin=(p_action='grant_admin'),updated_at=clock_timestamp() WHERE household_id=h AND id=p_target;
        WHEN p_action='revoke' THEN
          IF target.role='primary_guardian' OR target.system_admin THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='member protected'; END IF;
          UPDATE %1$I.local_pilot_members SET status='revoked',revoked_at=statement_timestamp(),updated_at=statement_timestamp(),version=version+1
            WHERE household_id=h AND id=p_target;
        WHEN p_action='propose_primary' THEN
          IF target.role='primary_guardian' THEN RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='already primary guardian'; END IF;
        WHEN p_action='confirm_primary' THEN
          IF latest.action IS DISTINCT FROM 'propose_primary' OR latest.target_member_id IS DISTINCT FROM p_target
            OR target.role='primary_guardian' OR NOT EXISTS (SELECT 1 FROM %1$I.local_pilot_members WHERE household_id=h
              AND id=latest.actor_member_id AND status='active' AND revoked_at IS NULL AND system_admin) THEN
            RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='handoff changed';
          END IF;
          UPDATE %1$I.local_pilot_members SET role='co_guardian',updated_at=clock_timestamp() WHERE household_id=h AND id=a;
          UPDATE %1$I.local_pilot_members SET role='primary_guardian',updated_at=clock_timestamp() WHERE household_id=h AND id=p_target;
      END CASE;
      IF (SELECT count(*) FROM %1$I.local_pilot_members WHERE household_id=h AND status='active' AND role='primary_guardian') <> 1
        OR NOT EXISTS (SELECT 1 FROM %1$I.local_pilot_members WHERE household_id=h AND status='active' AND system_admin) THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='household authority protected';
      END IF;
      INSERT INTO %1$I.local_pilot_member_role_events(household_id,revision,actor_member_id,target_member_id,action)
        VALUES (h,p_expected+1,a,p_target,p_action);
      RETURN p_expected+1;
    END;
    $body$
  $ddl$,s,r);

  EXECUTE format('REVOKE ALL ON FUNCTION %1$I.pa_local_pilot_member_governance_state(integer), %1$I.pa_local_pilot_apply_member_governance(text,uuid,integer) FROM PUBLIC, %2$I, %3$I, %4$I, %5$I',
    s,r,current_user,current_setting('app.local_pilot_issuer_role'),current_setting('app.local_pilot_maintenance_role'));
  EXECUTE format('GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_member_governance_state(integer), %1$I.pa_local_pilot_apply_member_governance(text,uuid,integer) TO %2$I',s,r);
END;
$functions$;

DO $stop_use$
DECLARE
  routine regprocedure := 'pa_local_pilot_request_household_deletion(uuid)'::regprocedure;
  definition text;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
  old_guard text := format($old$IF locked_member_count <> 2$old$,current_schema());
  new_guard text := format($new$IF locked_member_count <> 2 OR (SELECT count(*) FROM %1$I.local_pilot_members WHERE household_id = household_scope) <> 2$new$,current_schema());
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
    ($frag$SELECT count(*) = 21$frag$, $frag$SELECT count(*) = 22$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0021_local_pilot_growth_authority.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0021_local_pilot_growth_authority.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0022_local_pilot_member_governance.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$),
    ($frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id <> p_household_id
        )$frag$, $frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id <> p_household_id
        )$frag$),
    ($frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id = p_household_id
        )$frag$, $frag$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
          WHERE review_lease.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id = p_household_id
        )$frag$),
    ($frag$DELETE FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
        WHERE review_lease.household_id = p_household_id;$frag$, $frag$DELETE FROM %1$I.local_pilot_review_reconcile_leases AS review_lease
        WHERE review_lease.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_member_role_events AS role_event
        WHERE role_event.household_id = p_household_id;$frag$)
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
