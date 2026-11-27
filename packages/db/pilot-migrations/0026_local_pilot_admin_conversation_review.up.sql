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
         '0022_local_pilot_member_governance.up.sql',
         '0023_local_pilot_member_accounts.up.sql',
         '0024_local_pilot_account_claims.up.sql',
         '0025_local_pilot_web_passkeys.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='private review migration requires exact prior schema';
  END IF;
END;
$preflight$;

CREATE TABLE local_pilot_private_review_audit (
  household_id uuid NOT NULL,
  actor_member_id uuid NOT NULL,
  target_member_id uuid,
  conversation_id uuid,
  action text NOT NULL CHECK (action IN ('list','search','detail')),
  outcome text NOT NULL CHECK (outcome IN ('ok','denied','not_found')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX local_pilot_private_review_household_idx ON local_pilot_private_review_audit (household_id);
ALTER TABLE local_pilot_private_review_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_private_review_audit FORCE ROW LEVEL SECURITY;

DO $access$
DECLARE
  s text := current_schema(); owner_name text := current_user;
  r text := current_setting('app.local_pilot_runtime_role');
  m text := current_setting('app.local_pilot_maintenance_role');
  scope text := format('current_user = %L AND session_user = %L AND household_id = %I.pa_local_pilot_current_household_id()',owner_name,r,s);
  purge text := format('current_user = %L AND session_user = %L',owner_name,m);
  relation text;
BEGIN
  EXECUTE format('REVOKE ALL ON local_pilot_private_review_audit FROM PUBLIC,%I,%I,%I,%I',owner_name,r,m,current_setting('app.local_pilot_issuer_role'));
  EXECUTE format('GRANT SELECT,INSERT,DELETE ON local_pilot_private_review_audit TO %I',owner_name);
  EXECUTE format('CREATE POLICY review_append ON local_pilot_private_review_audit FOR INSERT TO %I WITH CHECK (%s AND actor_member_id = %I.pa_local_pilot_current_member_id())',owner_name,scope,s);
  EXECUTE format('CREATE POLICY review_purge_read ON local_pilot_private_review_audit FOR SELECT TO %I USING (%s)',owner_name,purge);
  EXECUTE format('CREATE POLICY review_purge_delete ON local_pilot_private_review_audit FOR DELETE TO %I USING (%s)',owner_name,purge);
  FOREACH relation IN ARRAY ARRAY['local_pilot_conversations','local_pilot_turns'] LOOP
    EXECUTE format('CREATE POLICY human_review ON %I FOR SELECT TO %I USING (%s AND member_id <> %I.pa_local_pilot_current_member_id() AND visibility=''member_private'' AND EXISTS (SELECT 1 FROM %I.local_pilot_members actor WHERE actor.household_id=%I.household_id AND actor.id=%I.pa_local_pilot_current_member_id() AND actor.status=''active'' AND actor.revoked_at IS NULL AND actor.system_admin))',relation,owner_name,scope,s,s,relation,s);
  END LOOP;
  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_admin_conversation_review(p_action text,p_target uuid,p_conversation uuid,p_cursor uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
    DECLARE
      h uuid := %1$I.pa_local_pilot_current_household_id(); a uuid := %1$I.pa_local_pilot_current_member_id();
      outcome text := 'denied'; page jsonb := '[]'; more boolean := false;
      cursor_time timestamptz;
    BEGIN
      IF session_user <> %2$L OR current_setting('role') <> 'none' OR h IS NULL OR a IS NULL
        OR p_action IS NULL OR p_action NOT IN ('list','search','detail')
        OR (p_action='detail') <> (p_conversation IS NOT NULL)
        OR (p_action='detail' AND p_target IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid human review';
      END IF;
      -- Governance and stop-use take the same household lock exclusively.
      PERFORM 1 FROM %1$I.local_pilot_households WHERE id=h AND status='active' AND stop_use_epoch=0 FOR SHARE;
      IF NOT FOUND THEN RETURN jsonb_build_object('status','denied','rows',page,'more',false); END IF;
      <<review>>
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM %1$I.local_pilot_members WHERE household_id=h AND id=a
          AND status='active' AND revoked_at IS NULL AND system_admin) THEN EXIT review; END IF;
        outcome := 'not_found';
        IF p_target IS NOT NULL AND (p_target=a OR NOT EXISTS (SELECT 1 FROM %1$I.local_pilot_members WHERE household_id=h AND id=p_target)) THEN EXIT review; END IF;
        IF p_conversation IS NOT NULL AND NOT EXISTS (SELECT 1 FROM %1$I.local_pilot_conversations
          WHERE id=p_conversation AND household_id=h AND member_id=p_target) THEN EXIT review; END IF;
        IF p_cursor IS NOT NULL THEN
          SELECT t.created_at INTO cursor_time FROM %1$I.local_pilot_turns t
          WHERE t.id=p_cursor AND t.household_id=h AND t.member_id<>a AND (p_target IS NULL OR t.member_id=p_target)
            AND (p_conversation IS NULL OR t.conversation_id=p_conversation);
          IF NOT FOUND THEN EXIT review; END IF;
        END IF;
        WITH candidates AS MATERIALIZED (
          SELECT t.id,t.created_at,to_jsonb(t) AS turn,
                 CASE WHEN first.id<>t.id THEN to_jsonb(first) END AS first_turn, c.provider_id,c.model
          FROM %1$I.local_pilot_turns t
          JOIN %1$I.local_pilot_conversations c ON c.id=t.conversation_id AND c.household_id=t.household_id AND c.member_id=t.member_id
          CROSS JOIN LATERAL (SELECT f.* FROM %1$I.local_pilot_turns f
            WHERE f.household_id=t.household_id AND f.member_id=t.member_id AND f.conversation_id=t.conversation_id
            ORDER BY f.created_at,f.id LIMIT 1) first
          WHERE t.household_id=h AND t.member_id<>a AND (p_target IS NULL OR t.member_id=p_target)
            AND (p_conversation IS NULL OR c.id=p_conversation) AND (p_action<>'list' OR t.id=first.id)
            AND (p_cursor IS NULL OR (t.created_at,t.id)>(cursor_time,p_cursor))
          ORDER BY t.created_at,t.id LIMIT 13
        ) SELECT coalesce((SELECT jsonb_agg(to_jsonb(item) ORDER BY item.created_at,item.id) FROM
                     (SELECT * FROM candidates ORDER BY created_at,id LIMIT 12) item),'[]'::jsonb),
                 (SELECT count(*)>12 FROM candidates) INTO page,more;
        outcome := 'ok';
      END review;
      INSERT INTO %1$I.local_pilot_private_review_audit(household_id,actor_member_id,target_member_id,conversation_id,action,outcome)
        VALUES(h,a,p_target,p_conversation,p_action,outcome);
      RETURN jsonb_build_object('status',outcome,'rows',page,'more',more);
    END;
    $fn$;
  $ddl$,s,r);
  EXECUTE format('REVOKE ALL ON FUNCTION pa_local_pilot_admin_conversation_review(text,uuid,uuid,uuid) FROM PUBLIC,%I',owner_name);
  EXECUTE format('GRANT EXECUTE ON FUNCTION pa_local_pilot_admin_conversation_review(text,uuid,uuid,uuid) TO %I',r);
END;
$access$;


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
    ($frag$SELECT count(*) = 25$frag$, $frag$SELECT count(*) = 26$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0025_local_pilot_web_passkeys.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0025_local_pilot_web_passkeys.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0026_local_pilot_admin_conversation_review.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
,
    ($frag$SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id = p_household_id
        )$frag$, $frag$SELECT 1 FROM %1$I.local_pilot_member_role_events AS role_event
          WHERE role_event.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_private_review_audit AS audit
          WHERE audit.household_id = p_household_id
        )$frag$),
    ($frag$DELETE FROM %1$I.local_pilot_member_role_events AS role_event
        WHERE role_event.household_id = p_household_id;$frag$, $frag$DELETE FROM %1$I.local_pilot_member_role_events AS role_event
        WHERE role_event.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_private_review_audit WHERE household_id=p_household_id;$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := format(edit.before_text, current_schema());
    edit.after_text := format(edit.after_text, current_schema());
    IF strpos(definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor passkey purge contract';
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
