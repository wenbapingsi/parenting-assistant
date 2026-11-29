BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM '2c9d53cbfc19a2a602210854511df9271640e82764a171549586c90101fbeb38'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='push dispatch requires exact predecessor'; END IF;
END;
$preflight$;

ALTER TABLE local_pilot_job_attempts
  ADD COLUMN push_started_at timestamptz,
  ADD COLUMN push_lease_token uuid,
  ADD COLUMN push_outcome text CHECK (push_outcome IN ('accepted','invalid_address','not_performed','unknown')),
  ADD CONSTRAINT local_pilot_push_attempt_start CHECK (
    (push_lease_token IS NULL OR operation_id IS NOT NULL)
    AND (push_started_at IS NULL OR push_lease_token IS NOT NULL)
    AND (push_outcome IS NULL OR (push_lease_token IS NOT NULL AND (push_started_at IS NOT NULL OR push_outcome='not_performed'))));

-- Existing job routines run as the owner on behalf of the restricted worker.
-- Allow that owner to lock only the account selected by a job's registered target.
DO $account$
DECLARE scope text:=format($predicate$session_user<>current_user
  AND has_function_privilege(session_user,%L,'EXECUTE')
  AND account_id::text=current_setting('app.push_dispatch_account',true)$predicate$,
  format('%I.pa_job_claim(text[],integer,integer)',current_schema()));
BEGIN
  EXECUTE format('CREATE POLICY pa_push_worker_account_read ON local_pilot_accounts FOR SELECT TO %I USING(%s)',current_user,scope);
  EXECUTE format('CREATE POLICY pa_push_worker_account_lock ON local_pilot_accounts FOR UPDATE TO %I USING(%s) WITH CHECK(false)',current_user,scope);
END $account$;

-- Lock authority before the job, in the order used by report completion and revocation.
-- Return the original deadline so the caller checks time again after obtaining its job lock.
CREATE FUNCTION pa_push_deadline(j local_pilot_jobs) RETURNS timestamptz LANGUAGE plpgsql AS $$
DECLARE until_at timestamptz; account uuid;
BEGIN
  IF j.kind IS DISTINCT FROM 'report_review_push' OR NOT pa_upload_subject(j.household_id,j.member_id) THEN RETURN NULL; END IF;
  SELECT review_expires_at INTO until_at FROM local_pilot_report_uploads
    WHERE (id,household_id,member_id,review_version)=(j.source_id,j.household_id,j.member_id,j.source_version)
      AND status='confirmed' AND parse_outcome IS NOT NULL AND review_expires_at>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT account_id INTO account FROM local_pilot_push_subscriptions
    WHERE (generation,household_id,member_id)=(j.target_id,j.household_id,j.member_id) AND is_current AND disabled_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF current_user=session_user THEN
    IF pa_push_lock_account(j.household_id,j.member_id,account) IS NULL THEN RETURN NULL; END IF;
  ELSE
    PERFORM set_config('app.push_dispatch_account',account::text,true);
    PERFORM 1 FROM local_pilot_accounts WHERE (account_id,household_id,member_id)=(account,j.household_id,j.member_id)
      AND status='active' FOR SHARE;
    IF NOT FOUND THEN
      PERFORM set_config('app.push_dispatch_account','',true); RETURN NULL;
    END IF;
    PERFORM set_config('app.push_dispatch_account','',true);
  END IF;
  PERFORM 1 FROM local_pilot_push_subscriptions WHERE generation=j.target_id AND account_id=account
    AND is_current AND disabled_at IS NULL FOR SHARE;
  IF FOUND THEN RETURN until_at; END IF;
  RETURN NULL;
END $$;

-- Both send-boundary checks take fresh locks on the domain and the exact lease.
CREATE FUNCTION pa_push_dispatchable(job uuid,n integer,token uuid,op uuid,v integer,dest uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE j local_pilot_jobs; until_at timestamptz;
BEGIN
  IF session_user<>current_user OR current_setting('role')<>'none' THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job AND kind='report_review_push'
    AND (status,attempt,lease_token,source_version,target_id)=('running',n,token,v,dest);
  IF NOT FOUND THEN RETURN false; END IF;
  until_at:=pa_push_deadline(j);
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job AND
    (status,attempt,lease_token,source_version,target_id)=('running',n,token,v,dest) FOR UPDATE;
  IF NOT FOUND OR least(j.lease_until,j.deadline)<=clock_timestamp() THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT FROM local_pilot_job_attempts WHERE job_id=job AND attempt=n AND operation_id=op) THEN RETURN false; END IF;
  IF until_at IS NULL OR until_at<=clock_timestamp() THEN
    -- If begin has not won yet this operation provably never called the receiver.
    UPDATE local_pilot_job_attempts SET evidence_ref=gen_random_uuid(),fenced_proof=gen_random_uuid()
      WHERE job_id=job AND attempt=n AND push_started_at IS NULL AND evidence_ref IS NULL;
    IF FOUND THEN PERFORM pa_job_settle(j,'authority_changed',false,true); END IF;
    RETURN false;
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION pa_push_begin(job uuid,n integer,token uuid,op uuid,v integer,dest uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s local_pilot_push_subscriptions;
BEGIN
  IF NOT pa_push_dispatchable(job,n,token,op,v,dest) THEN RETURN NULL; END IF;
  UPDATE local_pilot_job_attempts SET push_started_at=clock_timestamp()
    WHERE job_id=job AND attempt=n AND operation_id=op AND push_lease_token=token AND push_started_at IS NULL AND evidence_ref IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO STRICT s FROM local_pilot_push_subscriptions WHERE generation=dest AND is_current AND disabled_at IS NULL;
  RETURN jsonb_build_object('generation',s.generation,'ciphertext',encode(s.token_ciphertext,'hex'),
    'installation',jsonb_build_object('householdId',s.household_id,'memberId',s.member_id,'accountId',s.account_id,'installationId',s.installation_id),
    'channel',jsonb_build_object('environment',s.environment,'topic',s.topic));
END $$;

CREATE FUNCTION pa_push_authorize_send(job uuid,n integer,token uuid,op uuid,v integer,dest uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF NOT pa_push_dispatchable(job,n,token,op,v,dest) THEN RETURN false; END IF;
  RETURN EXISTS(SELECT FROM local_pilot_job_attempts WHERE job_id=job AND attempt=n AND operation_id=op
                AND push_lease_token=token AND push_started_at IS NOT NULL AND push_outcome IS NULL);
END $$;

CREATE FUNCTION pa_push_settle(job uuid,n integer,token uuid,op uuid,v integer,dest uuid,outcome text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE j local_pilot_jobs; a local_pilot_job_attempts; s local_pilot_push_subscriptions;
  until_at timestamptz; evidence uuid:=gen_random_uuid();
BEGIN
  IF session_user<>current_user OR current_setting('role')<>'none' THEN RAISE insufficient_privilege; END IF;
  IF outcome IS NULL OR outcome NOT IN ('accepted','invalid_address','not_performed','unknown') THEN RETURN false; END IF;
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job AND kind='report_review_push' AND (source_version,target_id)=(v,dest);
  IF NOT FOUND THEN RETURN false; END IF;
  IF outcome='not_performed' THEN until_at:=pa_push_deadline(j);
  ELSIF outcome='invalid_address' THEN
    -- Lock the account before the subscription, even if the source report has already been filed.
    IF pa_push_lock_account(j.household_id,j.member_id,NULL) IS NOT NULL THEN
      SELECT * INTO s FROM local_pilot_push_subscriptions WHERE generation=dest AND
        (household_id,member_id)=(j.household_id,j.member_id) AND is_current AND disabled_at IS NULL FOR UPDATE;
    END IF;
  END IF;
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO a FROM local_pilot_job_attempts WHERE job_id=job AND attempt=n
    AND operation_id=op AND push_lease_token=token
    AND (push_started_at IS NOT NULL OR (outcome='not_performed' AND j.status='uncertain')) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF a.push_outcome=outcome THEN RETURN true; END IF;
  IF (a.push_outcome IS NOT NULL AND a.push_outcome<>'unknown') OR j.attempt<>n OR j.status NOT IN ('running','uncertain') THEN RETURN false; END IF;

  -- A verified receipt may arrive after recovery moved this exact attempt to uncertain.
  UPDATE local_pilot_job_attempts SET push_outcome=outcome,
    evidence_ref=CASE WHEN outcome<>'unknown' THEN evidence END,
    fenced_proof=CASE WHEN outcome='not_performed' THEN gen_random_uuid() END WHERE job_id=job AND attempt=n;
  IF outcome='accepted' THEN
    UPDATE local_pilot_jobs SET status='succeeded',reason=NULL,lease_token=NULL,lease_until=NULL,deadline=NULL,result_ref=evidence WHERE id=job;
  ELSIF outcome='invalid_address' THEN
    IF s.generation IS NOT NULL THEN PERFORM pa_push_retire(s,true); END IF;
    PERFORM pa_job_settle(j,'permanent',false,true);
  ELSIF outcome='unknown' THEN PERFORM pa_job_settle(j,'outcome_unknown',false);
  ELSE
    PERFORM pa_job_settle(j,'not_executed',coalesce(until_at>clock_timestamp(),false),true);
  END IF;
  RETURN true;
END $$;

DO $access$
DECLARE item record;
BEGIN
  FOR item IN SELECT p.oid::regprocedure fn,p.proowner,p.proacl FROM pg_proc p WHERE p.pronamespace=current_schema()::regnamespace AND
    p.proname IN ('pa_push_deadline','pa_push_dispatchable','pa_push_begin','pa_push_authorize_send','pa_push_settle') LOOP
    IF EXISTS (SELECT FROM aclexplode(item.proacl) WHERE grantee NOT IN (0,item.proowner)) THEN RAISE insufficient_privilege; END IF;
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',item.fn,current_schema());
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',item.fn);
  END LOOP;
END $access$;

DO $routines$
DECLARE step record; previous_routine text; definition text;
BEGIN
  FOR step IN SELECT * FROM (VALUES
    (0,'pa_job_recover(text[])',$before$WHERE kind=ANY(kinds) AND status='running'$before$,$after$WHERE ((kind<>'report_review_push' AND kind=ANY(kinds)) OR
      (kind='report_review_push' AND EXISTS (
        SELECT FROM local_pilot_push_subscriptions sub
        WHERE (sub.generation,sub.household_id)=(local_pilot_jobs.target_id,local_pilot_jobs.household_id)
          AND ('report_review_push:'||sub.household_id||':'||sub.environment||':'||sub.topic)=ANY(kinds)))) AND status='running'$after$),
    (1,'pa_job_claim(text[],integer,integer)',$before$WHERE kind=ANY(kinds) AND kind<>'report_review_push' AND status='queued'$before$,$after$WHERE ((kind<>'report_review_push' AND kind=ANY(kinds)) OR
      (kind='report_review_push' AND EXISTS (
        SELECT FROM local_pilot_push_subscriptions sub
        WHERE (sub.generation,sub.household_id)=(local_pilot_jobs.target_id,local_pilot_jobs.household_id)
          AND ('report_review_push:'||sub.household_id||':'||sub.environment||':'||sub.topic)=ANY(kinds)))) AND status='queued'$after$),
    (2,'pa_job_claim(text[],integer,integer)',$before$  t := clock_timestamp();$before$,$after$  -- The claim already holds the job lock; take a nonblocking snapshot here.
  -- The subsequent intent locks all authority rows and rechecks before an address can be released.
  IF j.kind='report_review_push' AND NOT EXISTS (
    SELECT FROM local_pilot_report_uploads u JOIN local_pilot_push_subscriptions s
      ON (s.household_id,s.member_id)=(u.household_id,u.member_id)
    WHERE (u.id,u.household_id,u.member_id,u.review_version)=(j.source_id,j.household_id,j.member_id,j.source_version)
      AND u.status='confirmed' AND u.parse_outcome IS NOT NULL AND u.review_expires_at>clock_timestamp()
      AND s.generation=j.target_id AND s.is_current AND s.disabled_at IS NULL
  ) THEN PERFORM pa_job_settle(j,'authority_changed',false); RETURN NULL; END IF;
  t := clock_timestamp();$after$),
    (3,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$SET operation_id=gen_random_uuid(),intended_at=t$before$,$after$SET operation_id=gen_random_uuid(),intended_at=t,
        push_lease_token=CASE WHEN j.kind='report_review_push' THEN token END$after$),
    (4,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$t timestamptz; operation uuid;$before$,$after$t timestamptz; operation uuid; push_until timestamptz;$after$),
    (5,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$  authorized := pa_job_authorized(j.household_id,j.member_id,j.kind,j.source_id,j.source_version);$before$,$after$  IF j.kind='report_review_push' THEN
    IF action='finish' THEN RETURN NULL; END IF;
    push_until:=pa_push_deadline(j); authorized:=push_until IS NOT NULL;
  ELSE authorized := pa_job_authorized(j.household_id,j.member_id,j.kind,j.source_id,j.source_version); END IF;$after$),
    (6,'pa_job_change(uuid,integer,uuid,text,uuid,integer)',$before$IF NOT authorized THEN$before$,$after$IF NOT authorized OR push_until<=t THEN$after$),
    (7,'pa_job_reconcile(uuid,integer,uuid,uuid,text,uuid,uuid)',$before$IF NOT FOUND OR j.status<>'uncertain'$before$,$after$IF NOT FOUND OR j.kind='report_review_push' OR j.status<>'uncertain'$after$)
   ) AS changes(ordinal,routine,prior,next_body) ORDER BY routine,ordinal LOOP
    IF previous_routine IS DISTINCT FROM step.routine THEN
      IF previous_routine IS NOT NULL THEN EXECUTE definition; END IF;
      previous_routine:=step.routine;
      definition:=pg_get_functiondef(step.routine::regprocedure);
    END IF;
    IF strpos(definition,step.prior)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
    definition:=replace(definition,step.prior,step.next_body);
  END LOOP;
  EXECUTE definition;
END $routines$;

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
  IF strpos(definition,'SELECT count(*) = 34')=0 OR strpos(definition,old_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 34','SELECT count(*) = 35'),old_gate,new_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END $purge$;

COMMIT;
