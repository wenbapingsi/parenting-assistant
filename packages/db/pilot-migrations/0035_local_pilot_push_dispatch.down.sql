BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM 'd219ed43ea73bd9223f40c90691e4676a801454323db16007b0cc2b365030eb9'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='push dispatch requires exact predecessor'; END IF;
END;
$preflight$;

LOCK TABLE local_pilot_jobs,local_pilot_job_attempts IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_jobs WHERE kind='report_review_push' AND attempt>0) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='preserve attempted reminder deliveries before downgrade';
  END IF;
END $guard$;

DO $routines$
DECLARE step record; previous_routine text; definition text;
BEGIN
  FOR step IN SELECT * FROM (VALUES
    (0,'pa_job_reconcile(uuid,integer,uuid,uuid,text,uuid,uuid)',$before$IF NOT FOUND OR j.status<>'uncertain'$before$,$after$IF NOT FOUND OR j.kind='report_review_push' OR j.status<>'uncertain'$after$),
    (1,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$IF NOT authorized THEN$before$,$after$IF NOT authorized OR push_until<=t THEN$after$),
    (2,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$  authorized := pa_job_authorized(j.household_id,j.member_id,j.kind,j.source_id,j.source_version);$before$,$after$  IF j.kind='report_review_push' THEN
    IF action='finish' THEN RETURN NULL; END IF;
    push_until:=pa_push_deadline(j); authorized:=push_until IS NOT NULL;
  ELSE authorized := pa_job_authorized(j.household_id,j.member_id,j.kind,j.source_id,j.source_version); END IF;$after$),
    (3,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$t timestamptz; operation uuid;$before$,$after$t timestamptz; operation uuid; push_until timestamptz;$after$),
    (4,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$SET operation_id=gen_random_uuid(),intended_at=t$before$,$after$SET operation_id=gen_random_uuid(),intended_at=t,
        push_lease_token=CASE WHEN j.kind='report_review_push' THEN token END$after$),
    (5,'pa_job_claim(text[],integer,integer)',$before$  t := clock_timestamp();$before$,$after$  -- The claim already holds the job lock; take a nonblocking snapshot here.
  -- The subsequent intent locks all authority rows and rechecks before an address can be released.
  IF j.kind='report_review_push' AND NOT EXISTS (
    SELECT FROM local_pilot_report_uploads u JOIN local_pilot_push_subscriptions s
      ON (s.household_id,s.member_id)=(u.household_id,u.member_id)
    WHERE (u.id,u.household_id,u.member_id,u.review_version)=(j.source_id,j.household_id,j.member_id,j.source_version)
      AND u.status='confirmed' AND u.parse_outcome IS NOT NULL AND u.review_expires_at>clock_timestamp()
      AND s.generation=j.target_id AND s.is_current AND s.disabled_at IS NULL
  ) THEN PERFORM pa_job_settle(j,'authority_changed',false); RETURN NULL; END IF;
  t := clock_timestamp();$after$),
    (6,'pa_job_claim(text[],integer,integer)',$before$WHERE kind=ANY(kinds) AND kind<>'report_review_push' AND status='queued'$before$,$after$WHERE ((kind<>'report_review_push' AND kind=ANY(kinds)) OR
      (kind='report_review_push' AND EXISTS (
        SELECT FROM local_pilot_push_subscriptions sub
        WHERE (sub.generation,sub.household_id)=(local_pilot_jobs.target_id,local_pilot_jobs.household_id)
          AND ('report_review_push:'||sub.household_id||':'||sub.environment||':'||sub.topic)=ANY(kinds)))) AND status='queued'$after$),
    (7,'pa_job_recover(text[])',$before$WHERE kind=ANY(kinds) AND status='running'$before$,$after$WHERE ((kind<>'report_review_push' AND kind=ANY(kinds)) OR
      (kind='report_review_push' AND EXISTS (
        SELECT FROM local_pilot_push_subscriptions sub
        WHERE (sub.generation,sub.household_id)=(local_pilot_jobs.target_id,local_pilot_jobs.household_id)
          AND ('report_review_push:'||sub.household_id||':'||sub.environment||':'||sub.topic)=ANY(kinds)))) AND status='running'$after$)
   ) AS changes(ordinal,routine,prior,next_body) ORDER BY routine,ordinal LOOP
    IF previous_routine IS DISTINCT FROM step.routine THEN
      IF previous_routine IS NOT NULL THEN EXECUTE definition; END IF;
      previous_routine:=step.routine;
      definition:=pg_get_functiondef(step.routine::regprocedure);
    END IF;
    IF strpos(definition,step.next_body)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
    definition:=replace(definition,step.next_body,step.prior);
  END LOOP;
  EXECUTE definition;
END $routines$;

DROP FUNCTION pa_push_settle(uuid,integer,uuid,uuid,integer,uuid,text),
  pa_push_authorize_send(uuid,integer,uuid,uuid,integer,uuid),pa_push_begin(uuid,integer,uuid,uuid,integer,uuid),
  pa_push_dispatchable(uuid,integer,uuid,uuid,integer,uuid),pa_push_deadline(local_pilot_jobs);
DROP POLICY pa_push_worker_account_read ON local_pilot_accounts;
DROP POLICY pa_push_worker_account_lock ON local_pilot_accounts;
ALTER TABLE local_pilot_job_attempts DROP CONSTRAINT local_pilot_push_attempt_start,
  DROP COLUMN push_outcome,DROP COLUMN push_lease_token,DROP COLUMN push_started_at;

DO $purge$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  old_gate text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0034_local_pilot_push_subscriptions.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  new_gate text := old_gate || replace(replace(E'\n                       '||old_gate,'0034','0035'),'push_subscriptions','push_dispatch');
  definition text; had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 35')=0 OR strpos(definition,new_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 35','SELECT count(*) = 34'),new_gate,old_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END $purge$;

COMMIT;
