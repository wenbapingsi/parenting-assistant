BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM '34acd75c2d5057bdba75717e0029e76e2ae213355d11421a1131db8b91c12507'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='background jobs require exact predecessor'; END IF;
END;
$preflight$;

CREATE TABLE local_pilot_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL, member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('synthetic_document','synthetic_health')),
  source_id uuid NOT NULL, source_version integer NOT NULL CHECK (source_version > 0),
  target_id uuid NOT NULL, idempotency_key uuid NOT NULL, input_fingerprint bytea NOT NULL CHECK (octet_length(input_fingerprint)=32),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','uncertain','succeeded','failed')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 3),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_token uuid, lease_until timestamptz, deadline timestamptz, result_ref uuid,
  reason text CHECK (reason IN ('authority_changed','lease_expired','transient','permanent','outcome_unknown','not_executed')),
  FOREIGN KEY (household_id,member_id) REFERENCES local_pilot_members(household_id,id),
  UNIQUE (household_id,member_id,kind,idempotency_key),
  CHECK ((status='running' AND lease_token IS NOT NULL AND lease_until IS NOT NULL AND deadline IS NOT NULL AND lease_until<=deadline)
      OR (status<>'running' AND lease_token IS NULL AND lease_until IS NULL AND deadline IS NULL)),
  CHECK ((status='succeeded') = (result_ref IS NOT NULL))
);
CREATE INDEX local_pilot_jobs_due ON local_pilot_jobs(kind,available_at,id) WHERE status='queued';
CREATE INDEX local_pilot_jobs_expired ON local_pilot_jobs(kind,lease_until,id) WHERE status='running';

CREATE TABLE local_pilot_job_attempts (
  job_id uuid NOT NULL REFERENCES local_pilot_jobs ON DELETE CASCADE,
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 3),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  operation_id uuid UNIQUE, intended_at timestamptz, evidence_ref uuid, fenced_proof uuid,
  PRIMARY KEY (job_id,attempt), CHECK ((operation_id IS NULL) = (intended_at IS NULL)),
  CHECK (fenced_proof IS NULL OR (evidence_ref IS NOT NULL AND fenced_proof <> evidence_ref))
);

-- The worker receives no table privileges. Bind the owner's locked source reads to the exact
-- tuple selected by the job function. Clear the private row coordinates before returning.
CREATE FUNCTION pa_job_authorized(h uuid,m uuid,k text,s uuid,v integer) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE allowed boolean;
BEGIN
  PERFORM set_config('app.job_household',h::text,true),set_config('app.job_member',m::text,true),
          set_config('app.job_source',s::text,true);
  PERFORM 1 FROM local_pilot_households WHERE id=h AND status='active' AND stop_use_epoch=0 FOR SHARE;
  IF FOUND THEN
    PERFORM 1 FROM local_pilot_members WHERE household_id=h AND id=m AND status='active'
      AND revoked_at IS NULL AND role IN ('primary_guardian','co_guardian') FOR SHARE;
    IF FOUND AND s IS NOT NULL THEN
      PERFORM 1 FROM local_pilot_asq3_reports WHERE household_id=h AND id=s AND version=v
        AND (status='draft' OR (status='confirmed' AND is_current))
        AND document_type=CASE k WHEN 'synthetic_document' THEN 'asq3_report' WHEN 'synthetic_health' THEN 'child_health_exam' END
        FOR SHARE;
    END IF;
  END IF;
  allowed := FOUND;
  PERFORM set_config('app.job_household','',true),set_config('app.job_member','',true),set_config('app.job_source','',true);
  RETURN allowed;
END $$;

CREATE FUNCTION pa_job_snapshot(j local_pilot_jobs,with_token boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id',j.id,'household_id',j.household_id,'member_id',j.member_id,'kind',j.kind,
    'source_id',j.source_id,'source_version',j.source_version,'target_id',j.target_id,
    'status',j.status,'attempt',j.attempt,'result_ref',j.result_ref,'operation_id',a.operation_id)
    || CASE WHEN with_token THEN jsonb_build_object('lease_token',j.lease_token) ELSE '{}'::jsonb END
    FROM (SELECT 1) seed LEFT JOIN local_pilot_job_attempts a ON (a.job_id,a.attempt)=(j.id,j.attempt)
$$;

CREATE FUNCTION pa_job_enqueue(k text,s uuid,v integer,ikey uuid,dest uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE h uuid := pa_local_pilot_current_household_id(); m uuid := pa_local_pilot_current_member_id();
  fingerprint bytea; result uuid;
BEGIN
  IF k IS NULL OR k NOT IN ('synthetic_document','synthetic_health') OR s IS NULL OR v IS NULL OR v<1 OR ikey IS NULL OR dest IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid background job'; END IF;
  IF NOT pa_job_authorized(h,m,k,NULL,NULL) THEN RAISE insufficient_privilege; END IF;
  fingerprint := sha256(convert_to(concat_ws('|',k,s::text,v::text,dest::text),'UTF8'));
  IF EXISTS (SELECT FROM local_pilot_jobs WHERE (household_id,member_id,kind,idempotency_key)=(h,m,k,ikey)
                AND input_fingerprint<>fingerprint) THEN
    RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='background job inputs conflict'; END IF;
  IF NOT pa_job_authorized(h,m,k,s,v) THEN RAISE insufficient_privilege; END IF;
  INSERT INTO local_pilot_jobs(household_id,member_id,kind,source_id,source_version,target_id,idempotency_key,input_fingerprint)
    VALUES (h,m,k,s,v,dest,ikey,fingerprint)
    ON CONFLICT (household_id,member_id,kind,idempotency_key) DO UPDATE SET idempotency_key=excluded.idempotency_key
      WHERE local_pilot_jobs.input_fingerprint=excluded.input_fingerprint RETURNING id INTO result;
  IF result IS NULL THEN RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='background job inputs conflict'; END IF;
  RETURN result;
END $$;

CREATE FUNCTION pa_job_get(job uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE j local_pilot_jobs%ROWTYPE;
BEGIN
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job AND household_id=pa_local_pilot_current_household_id()
    AND member_id=pa_local_pilot_current_member_id();
  IF FOUND AND pa_job_authorized(j.household_id,j.member_id,j.kind,j.source_id,j.source_version) THEN
    RETURN pa_job_snapshot(j,false); END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION pa_job_claim(kinds text[],lease_ms integer,timeout_ms integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE j local_pilot_jobs%ROWTYPE; t timestamptz;
BEGIN
  IF lease_ms IS NULL OR lease_ms NOT BETWEEN 1 AND 300000 OR timeout_ms IS NULL OR timeout_ms NOT BETWEEN lease_ms AND 3600000
    THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid lease bounds'; END IF;
  SELECT * INTO j FROM local_pilot_jobs WHERE kind=ANY(kinds) AND status='queued' AND available_at<=clock_timestamp()
    ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  t := clock_timestamp();
  UPDATE local_pilot_jobs SET status='running',attempt=attempt+1,lease_token=gen_random_uuid(),reason=NULL,
    lease_until=t+lease_ms*interval '1 millisecond',deadline=t+timeout_ms*interval '1 millisecond'
    WHERE id=j.id RETURNING * INTO j;
  INSERT INTO local_pilot_job_attempts(job_id,attempt) VALUES (j.id,j.attempt);
  RETURN pa_job_snapshot(j,true);
END $$;

-- Invoked with the job row already locked. Once an intent exists, only reconciliation can requeue.
CREATE FUNCTION pa_job_settle(j local_pilot_jobs,why text,can_retry boolean,allow_requeue_after_proof boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE next_status text;
BEGIN
  IF NOT allow_requeue_after_proof AND EXISTS (SELECT FROM local_pilot_job_attempts WHERE job_id=j.id AND attempt=j.attempt
      AND operation_id IS NOT NULL) THEN
    next_status := 'uncertain'; why := 'outcome_unknown';
  ELSIF can_retry AND j.attempt<3 THEN next_status := 'queued';
  ELSE next_status := 'failed'; END IF;
  UPDATE local_pilot_jobs SET status=next_status,reason=why,lease_token=NULL,lease_until=NULL,deadline=NULL,
    available_at=CASE WHEN next_status='queued' THEN clock_timestamp()
      + least(1000,100*power(2,j.attempt-1)*(1+random()/2))*interval '1 millisecond' ELSE available_at END
    WHERE id=j.id;
END $$;

CREATE FUNCTION pa_job_recover(kinds text[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE j local_pilot_jobs%ROWTYPE; recovered integer := 0;
BEGIN
  FOR j IN SELECT * FROM local_pilot_jobs WHERE kind=ANY(kinds) AND status='running' AND lease_until<=clock_timestamp()
      ORDER BY lease_until,id LIMIT 64 FOR UPDATE SKIP LOCKED LOOP
    PERFORM pa_job_settle(j,'lease_expired',true);
    recovered := recovered+1;
  END LOOP;
  RETURN recovered;
END $$;

-- Lock authority rows in household/member/report order before taking the job lock. This is
-- the same order as purge/business writes. Check database time *after* every blocking lock.
CREATE FUNCTION pa_job_change(job uuid,n integer,token uuid,action text,ref uuid,ms integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE j local_pilot_jobs%ROWTYPE; authorized boolean; t timestamptz; operation uuid;
BEGIN
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job;
  IF NOT FOUND OR (j.status,j.attempt,j.lease_token) IS DISTINCT FROM ('running'::text,n,token) THEN RETURN NULL; END IF;
  authorized := pa_job_authorized(j.household_id,j.member_id,j.kind,j.source_id,j.source_version);
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job FOR UPDATE;
  t := clock_timestamp();
  IF NOT FOUND OR (j.status,j.attempt,j.lease_token) IS DISTINCT FROM ('running'::text,n,token) OR j.lease_until<=t THEN RETURN NULL; END IF;
  IF NOT authorized THEN PERFORM pa_job_settle(j,'authority_changed',false); RETURN NULL; END IF;
  CASE action
    WHEN 'renew' THEN
      IF ms IS NULL OR ms NOT BETWEEN 1 AND 300000 THEN RETURN NULL; END IF;
      UPDATE local_pilot_jobs SET lease_until=least(j.deadline,t+ms*interval '1 millisecond') WHERE id=job;
    WHEN 'intent' THEN
      UPDATE local_pilot_job_attempts SET operation_id=gen_random_uuid(),intended_at=t
        WHERE job_id=job AND attempt=n AND operation_id IS NULL RETURNING operation_id INTO operation;
      RETURN operation;
    WHEN 'finish' THEN
      IF ref IS NULL THEN RETURN NULL; END IF;
      UPDATE local_pilot_job_attempts SET evidence_ref=ref WHERE job_id=job AND attempt=n;
      UPDATE local_pilot_jobs SET status='succeeded',result_ref=ref,lease_token=NULL,lease_until=NULL,deadline=NULL WHERE id=job;
    WHEN 'retry' THEN PERFORM pa_job_settle(j,'transient',true);
    WHEN 'fail' THEN PERFORM pa_job_settle(j,'permanent',false);
    ELSE RETURN NULL;
  END CASE;
  RETURN job;
END $$;

CREATE FUNCTION pa_job_renew(job uuid,n integer,token uuid,lease_ms integer) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT pa_job_change(job,n,token,'renew',NULL,lease_ms) IS NOT NULL
$$;
CREATE FUNCTION pa_job_intent(job uuid,n integer,token uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT pa_job_change(job,n,token,'intent',NULL,NULL)
$$;
CREATE FUNCTION pa_job_finish(job uuid,n integer,token uuid,result_ref uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT pa_job_change(job,n,token,'finish',result_ref,NULL) IS NOT NULL
$$;
CREATE FUNCTION pa_job_fail(job uuid,n integer,token uuid,retryable boolean) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT pa_job_change(job,n,token,CASE WHEN retryable THEN 'retry' ELSE 'fail' END,NULL,NULL) IS NOT NULL
$$;

CREATE FUNCTION pa_job_reconcile(job uuid,n integer,op uuid,dest uuid,outcome text,evidence uuid,fence uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE j local_pilot_jobs%ROWTYPE; allowed boolean;
BEGIN
  IF evidence IS NULL OR op IS NULL OR dest IS NULL OR outcome IS NULL OR outcome NOT IN ('succeeded','not_executed')
    OR (outcome='succeeded' AND fence IS NOT NULL) OR (outcome='not_executed' AND (fence IS NULL OR fence=evidence)) THEN RETURN false; END IF;
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job AND target_id=dest;
  IF NOT FOUND OR j.status<>'uncertain' OR j.attempt<>n THEN RETURN false; END IF;
  allowed := pa_job_authorized(j.household_id,j.member_id,j.kind,j.source_id,j.source_version);
  PERFORM 1 FROM local_pilot_jobs WHERE id=job AND status='uncertain' AND attempt=n AND target_id=dest FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE local_pilot_job_attempts SET evidence_ref=evidence,fenced_proof=fence
    WHERE job_id=job AND attempt=n AND operation_id=op AND evidence_ref IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT allowed THEN
    -- The operation is accounted for; no authorization remains to publish or retry.
    UPDATE local_pilot_jobs SET status='failed',reason='authority_changed' WHERE id=job;
  ELSIF outcome='succeeded' THEN
    UPDATE local_pilot_jobs SET status='succeeded',reason=NULL,result_ref=evidence WHERE id=job;
  ELSE
    PERFORM pa_job_settle(j,'not_executed',true,true);
  END IF;
  RETURN true;
END $$;

DO $access$
DECLARE
  worker text := nullif(current_setting('app.local_pilot_worker_role',true),'');
  rt text := current_setting('app.local_pilot_runtime_role');
  callers text;
  item record;
BEGIN
  IF worker IS NOT NULL AND (worker IN (current_user,rt,current_setting('app.local_pilot_maintenance_role'),current_setting('app.local_pilot_issuer_role'))
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=worker AND rolcanlogin AND NOT
      (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member=worker::regrole OR roleid=worker::regrole)) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='invalid dedicated worker login'; END IF;

  FOR item IN SELECT p.oid::regprocedure AS routine,p.proname,p.proacl,p.proowner FROM pg_proc p
      WHERE p.pronamespace=current_schema()::regnamespace AND left(p.proname,7)='pa_job_' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',item.routine,current_schema());
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',item.routine);
    IF EXISTS (SELECT FROM aclexplode(item.proacl) WHERE grantee NOT IN (0,item.proowner)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected background job default routine grants'; END IF;
    IF item.proname IN ('pa_job_get','pa_job_enqueue') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',item.routine,rt);
    ELSIF worker IS NOT NULL AND item.proname IN ('pa_job_claim','pa_job_recover','pa_job_renew','pa_job_intent',
         'pa_job_finish','pa_job_fail','pa_job_reconcile') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',item.routine,worker);
    END IF;
  END LOOP;
  IF worker IS NOT NULL THEN EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I',current_schema(),worker); END IF;

  FOR item IN SELECT oid::regclass AS rel,relowner,relacl FROM pg_class WHERE relnamespace=current_schema()::regnamespace
    AND relname IN ('local_pilot_jobs','local_pilot_job_attempts') LOOP
    IF EXISTS (SELECT FROM aclexplode(item.relacl) WHERE grantee<>item.relowner) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected background job default table grants'; END IF;
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',item.rel);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',item.rel);
    EXECUTE format('CREATE POLICY job_owner ON %s TO %I USING (true) WITH CHECK (true)',item.rel,current_user);
  END LOOP;

  callers := format($scope$session_user <> current_user
    AND ((session_user=%L AND current_setting('app.household_id',true)=current_setting('app.job_household',true)
          AND current_setting('app.member_id',true)=current_setting('app.job_member',true))
         OR has_function_privilege(session_user,%L,'EXECUTE'))$scope$,
    rt,format('%I.pa_job_claim(text[],integer,integer)',current_schema()));
  FOR item IN SELECT * FROM (VALUES
    ('local_pilot_households',$q$id::text=current_setting('app.job_household',true)$q$),
    ('local_pilot_members',$q$household_id::text=current_setting('app.job_household',true) AND id::text=current_setting('app.job_member',true)$q$),
    ('local_pilot_asq3_reports',$q$household_id::text=current_setting('app.job_household',true) AND id::text=current_setting('app.job_source',true)$q$)
  ) AS subjects(rel,predicate) LOOP
    EXECUTE format('CREATE POLICY job_source_select ON %I FOR SELECT TO %I USING (%s AND %s)',item.rel,current_user,callers,item.predicate);
    EXECUTE format('CREATE POLICY job_source_lock ON %I FOR UPDATE TO %I USING (%s AND %s) WITH CHECK(false)',item.rel,current_user,callers,item.predicate);
  END LOOP;
END;
$access$;

DO $purge$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  old_gate text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0030_local_pilot_knowledge_catalog.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  new_gate text := old_gate || replace(replace(E'\n                       '||old_gate,'0030','0031'),'knowledge_catalog','background_jobs');
  old_delete text := format('DELETE FROM %I.local_pilot_asq3_reports AS asq3_report',current_schema());
  new_delete text := format('DELETE FROM %I.local_pilot_jobs WHERE household_id=p_household_id;',current_schema())
    || E'\n        ' || old_delete;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 30')=0 OR strpos(definition,old_gate)=0 OR strpos(definition,old_delete)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(replace(definition,'SELECT count(*) = 30','SELECT count(*) = 31'),old_gate,new_gate),old_delete,new_delete);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge$;

COMMIT;
