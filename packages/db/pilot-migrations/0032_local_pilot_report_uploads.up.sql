BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM 'a8fe56a7664463573f5d33172cd6349dc02851613436679cd725cb6aa07ae3e8'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='upload migration requires exact predecessor'; END IF;
END;
$preflight$;

CREATE TABLE local_pilot_report_uploads (
  id uuid PRIMARY KEY, report_id uuid NOT NULL UNIQUE CHECK (substr(report_id::text,15,1)='7'),
  household_id uuid NOT NULL, member_id uuid NOT NULL, operation_id uuid NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('asq3_report','child_health_exam')),
  media_type text NOT NULL CHECK (media_type IN ('application/pdf','image/jpeg','image/png')),
  plain_length integer NOT NULL CHECK (plain_length BETWEEN 1 AND 8388608),
  cipher_sha256 text NOT NULL CHECK (cipher_sha256 ~ '^[0-9a-f]{64}$'),
  input_fingerprint text NOT NULL CHECK (input_fingerprint ~ '^[0-9a-f]{64}$'),
  iv text NOT NULL CHECK (iv ~ '^[A-Za-z0-9_-]{16}$'),
  wrapped_key bytea CHECK (octet_length(wrapped_key) BETWEEN 35 AND 2048 AND substring(wrapped_key FROM 1 FOR 4)=decode('50414632','hex')),
  slot smallint CHECK (slot BETWEEN 1 AND 16),
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','planned','confirmed','expired','cancelled')),
  ticket_expires_at timestamptz NOT NULL DEFAULT(clock_timestamp()+interval '10 minutes'), review_expires_at timestamptz,
  backend_id text NOT NULL CHECK (backend_id ~ '^[a-z][a-z0-9_-]{0,62}$'), namespace_id uuid NOT NULL,
  stage_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), final_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  stage_retired boolean NOT NULL DEFAULT false, stage_version text, final_version text, source_fingerprint text, planned_ciphertext bytea,
  final_sha256 text CHECK(final_sha256 ~ '^[0-9a-f]{64}$'), final_length integer CHECK(final_length BETWEEN 43 AND 12582912),
  job_id uuid UNIQUE, UNIQUE (household_id,member_id,operation_id), UNIQUE(household_id,slot),
  FOREIGN KEY (household_id,member_id) REFERENCES local_pilot_members(household_id,id),
  CHECK ((status='planned') = (planned_ciphertext IS NOT NULL)),
  CHECK ((status IN ('issued','planned')) = (wrapped_key IS NOT NULL)),
  CHECK (status<>'confirmed' OR (job_id IS NOT NULL AND final_version IS NOT NULL AND review_expires_at IS NOT NULL))
);
CREATE INDEX local_pilot_uploads_member ON local_pilot_report_uploads(household_id,member_id,ticket_expires_at DESC);
-- Survives household purge with opaque storage coordinates only. Stage keys remain
-- reserved until their signed URL expires and the uploader has drained accepted PUTs.
CREATE TABLE local_pilot_report_upload_cleanup (
  object_key uuid PRIMARY KEY, scope text NOT NULL CHECK(scope IN ('stage','final')),
  backend_id text NOT NULL, namespace_id uuid NOT NULL, object_version text,
  ciphertext_sha256 text NOT NULL, ciphertext_byte_length integer NOT NULL, due_at timestamptz NOT NULL, retry_after timestamptz
);
CREATE INDEX local_pilot_upload_cleanup_schedule ON local_pilot_report_upload_cleanup
  (backend_id,namespace_id,(greatest(due_at,retry_after)),object_key);

ALTER TABLE local_pilot_jobs DROP CONSTRAINT local_pilot_jobs_kind_check,
  ADD CONSTRAINT local_pilot_jobs_kind_check CHECK(kind IN ('synthetic_document','synthetic_health','report_upload_parse'));

CREATE FUNCTION pa_upload_subject(h uuid,m uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE allowed boolean;
BEGIN
  PERFORM set_config('app.job_household',h::text,true),set_config('app.job_member',m::text,true);
  PERFORM 1 FROM local_pilot_households WHERE id=h AND status='active' AND stop_use_epoch=0 FOR SHARE;
  IF FOUND THEN
    PERFORM 1 FROM local_pilot_members WHERE household_id=h AND id=m AND status='active' AND revoked_at IS NULL FOR SHARE;
  END IF;
  allowed := FOUND;
  PERFORM set_config('app.job_household','',true),set_config('app.job_member','',true);
  RETURN allowed;
END $$;

ALTER FUNCTION pa_job_authorized(uuid,uuid,text,uuid,integer) RENAME TO pa_upload_original_job_authorized;
CREATE FUNCTION pa_job_authorized(h uuid,m uuid,k text,s uuid,v integer) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF k IS DISTINCT FROM 'report_upload_parse' THEN RETURN pa_upload_original_job_authorized(h,m,k,s,v); END IF;
  IF v IS DISTINCT FROM 1 OR NOT pa_upload_subject(h,m) THEN RETURN false; END IF;
  PERFORM 1 FROM local_pilot_report_uploads WHERE (household_id,member_id,id)=(h,m,s)
    AND status='confirmed' AND review_expires_at>clock_timestamp() FOR SHARE;
  RETURN FOUND;
END $$;

CREATE FUNCTION pa_upload_snapshot(u local_pilot_report_uploads, material boolean) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('id',u.id,'reportId',u.report_id,'householdId',u.household_id,'memberId',u.member_id,
    'operationId',u.operation_id,'documentType',u.document_type,'mediaType',u.media_type,'plainLength',u.plain_length,
    'cipherSha256',u.cipher_sha256,'iv',u.iv,'backendId',u.backend_id,'namespaceId',u.namespace_id,
    'stageKey',u.stage_key,'finalKey',u.final_key,'stageVersion',u.stage_version,'finalVersion',u.final_version,
    'finalLength',u.final_length,'finalSha256',u.final_sha256,'sourceFingerprint',u.source_fingerprint,
    'ticketExpiresAt',u.ticket_expires_at,'reviewExpiresAt',u.review_expires_at,'status',CASE
      WHEN u.status IN ('planned','issued','confirmed') AND coalesce(u.review_expires_at,u.ticket_expires_at)<=clock_timestamp()
      THEN 'expired' ELSE u.status END,'jobId',u.job_id,'wrappedKey',
    CASE WHEN material AND u.status='issued' AND u.ticket_expires_at>clock_timestamp() THEN encode(u.wrapped_key,'hex') END,
    'plannedCiphertext',CASE WHEN material AND u.status='planned' AND session_user=current_user AND current_setting('role')='none'
      AND u.ticket_expires_at>clock_timestamp() THEN encode(u.planned_ciphertext,'hex') END)
$$;
CREATE FUNCTION pa_upload_issue(rid uuid, report uuid, operation uuid, doc text, media text, bytes integer,
  digest text, nonce text, wrapped bytea, fingerprint text, backend text, ns uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE h uuid := pa_local_pilot_current_household_id(); m uuid := pa_local_pilot_current_member_id();
  u local_pilot_report_uploads; free_slot smallint;
BEGIN
  IF NOT pa_upload_subject(h,m) THEN RAISE insufficient_privilege; END IF;
  -- Serialize allocation and keep an independently unique, bounded slot per household.
  PERFORM pg_advisory_xact_lock(hashtextextended(h::text,32));
  SELECT * INTO u FROM local_pilot_report_uploads WHERE (household_id,member_id,operation_id)=(h,m,operation);
  IF FOUND THEN
    IF (u.document_type,u.media_type,u.plain_length,u.cipher_sha256,u.iv,u.input_fingerprint)
       IS DISTINCT FROM (doc,media,bytes,digest,nonce,fingerprint) THEN RAISE unique_violation; END IF;
    RETURN pa_upload_snapshot(u,false);
  END IF;
  UPDATE local_pilot_report_uploads old SET slot=NULL WHERE old.household_id=h AND old.slot IS NOT NULL
    AND old.status IN ('expired','cancelled') AND NOT EXISTS
    (SELECT FROM local_pilot_report_upload_cleanup c WHERE c.object_key IN (old.stage_key,old.final_key));
  SELECT n INTO free_slot FROM generate_series(1,16) n WHERE NOT EXISTS
    (SELECT FROM local_pilot_report_uploads WHERE household_id=h AND slot=n) ORDER BY n LIMIT 1;
  IF free_slot IS NULL THEN RAISE program_limit_exceeded; END IF;
  INSERT INTO local_pilot_report_uploads(id,report_id,household_id,member_id,operation_id,document_type,media_type,
    plain_length,cipher_sha256,iv,wrapped_key,input_fingerprint,backend_id,namespace_id,slot)
    VALUES(rid,report,h,m,operation,doc,media,bytes,digest,nonce,wrapped,fingerprint,backend,ns,free_slot) RETURNING * INTO u;
  RETURN pa_upload_snapshot(u,false);
END $$;
CREATE FUNCTION pa_upload_get(rid uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE h uuid:=pa_local_pilot_current_household_id(); m uuid:=pa_local_pilot_current_member_id(); u local_pilot_report_uploads;
BEGIN
  IF NOT pa_upload_subject(h,m) THEN RETURN NULL; END IF;
  SELECT * INTO u FROM local_pilot_report_uploads WHERE (id,household_id,member_id)=(rid,h,m);
  IF FOUND THEN RETURN pa_upload_snapshot(u,u.status='issued'); END IF;
  RETURN NULL;
END $$;
CREATE FUNCTION pa_upload_list() RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE h uuid:=pa_local_pilot_current_household_id(); m uuid:=pa_local_pilot_current_member_id();
BEGIN
  IF pa_upload_subject(h,m) THEN
    RETURN QUERY SELECT pa_upload_snapshot(u,false) FROM local_pilot_report_uploads u WHERE (household_id,member_id)=(h,m)
      AND status IN ('issued','planned','confirmed') AND coalesce(review_expires_at,ticket_expires_at)>clock_timestamp()
      ORDER BY ticket_expires_at DESC LIMIT 16;
  END IF;
END $$;

-- Lock household, member, receipt, then queue, consistently with purge/cancellation.
CREATE FUNCTION pa_upload_locked(rid uuid,writer boolean DEFAULT false) RETURNS local_pilot_report_uploads LANGUAGE plpgsql AS $$
DECLARE u local_pilot_report_uploads; h uuid; m uuid;
BEGIN
  IF writer THEN
    IF session_user<>current_user OR current_setting('role')<>'none' THEN RAISE insufficient_privilege; END IF;
    SELECT household_id,member_id INTO h,m FROM local_pilot_report_uploads WHERE id=rid;
  ELSE h:=pa_local_pilot_current_household_id(); m:=pa_local_pilot_current_member_id(); END IF;
  IF h IS NOT NULL AND pa_upload_subject(h,m) THEN
    SELECT * INTO u FROM local_pilot_report_uploads WHERE (id,household_id,member_id)=(rid,h,m) FOR UPDATE;
  END IF;
  RETURN u;
END $$;
CREATE FUNCTION pa_upload_plan(rid uuid,sv text,fp text,container bytea) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE u local_pilot_report_uploads := pa_upload_locked(rid);
BEGIN
  IF u.id IS NULL THEN RETURN NULL; END IF;
  IF u.status='confirmed' AND u.review_expires_at>clock_timestamp() THEN RETURN pa_upload_snapshot(u,false); END IF;
  IF u.status NOT IN ('issued','planned') OR u.ticket_expires_at<=clock_timestamp() THEN RAISE object_not_in_prerequisite_state; END IF;
  IF sv IS NULL OR octet_length(sv) NOT BETWEEN 1 AND 1024 OR sv='null' OR sv ~ '[[:cntrl:]]'
    OR fp IS NULL OR octet_length(fp) NOT BETWEEN 16 AND 256 OR fp ~ '[[:cntrl:]]'
    OR container IS NULL OR octet_length(container) NOT BETWEEN 43 AND 12582912
    OR substring(container FROM 1 FOR 5)<>decode('5041535131','hex') THEN RAISE invalid_parameter_value; END IF;
  IF u.status='issued' THEN
    UPDATE local_pilot_report_uploads SET status='planned',stage_version=sv,source_fingerprint=fp,planned_ciphertext=container,
      final_sha256=encode(sha256(container),'hex'),final_length=octet_length(container) WHERE id=rid RETURNING * INTO u;
  ELSIF (u.stage_version,u.source_fingerprint) IS DISTINCT FROM (sv,fp) THEN RAISE unique_violation; END IF;
  RETURN pa_upload_snapshot(u,false);
END $$;
-- The storage owner uses both helpers in ONE transaction around bounded, verified object I/O.
CREATE FUNCTION pa_upload_publishable(rid uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u local_pilot_report_uploads := pa_upload_locked(rid,true);
BEGIN
  IF u.status='planned' AND u.ticket_expires_at>clock_timestamp() THEN RETURN pa_upload_snapshot(u,true); END IF;
  RETURN NULL;
END $$;
CREATE FUNCTION pa_upload_published(rid uuid,v text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE u local_pilot_report_uploads := pa_upload_locked(rid,true);
BEGIN
  IF v IS NULL OR octet_length(v) NOT BETWEEN 1 AND 1024 OR v='null' OR v ~ '[[:cntrl:]]' THEN RAISE invalid_parameter_value; END IF;
  UPDATE local_pilot_report_uploads SET final_version=v WHERE id=u.id AND status='planned' AND ticket_expires_at>clock_timestamp()
    AND (final_version IS NULL OR final_version=v);
  RETURN FOUND;
END $$;
CREATE FUNCTION pa_upload_confirm(rid uuid, backend text, ns uuid, k uuid, v text, bytes integer, digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE u local_pilot_report_uploads := pa_upload_locked(rid); job uuid;
BEGIN
  IF u.id IS NULL THEN RETURN NULL; END IF;
  IF v IS NULL OR (u.backend_id,u.namespace_id,u.final_key,u.final_version,u.final_length,u.final_sha256)
    IS DISTINCT FROM (backend,ns,k,v,bytes,digest) THEN RAISE object_not_in_prerequisite_state; END IF;
  IF u.status='confirmed' AND u.review_expires_at>clock_timestamp() THEN RETURN pa_upload_snapshot(u,false); END IF;
  IF u.status<>'planned' OR u.ticket_expires_at<=clock_timestamp() THEN RAISE object_not_in_prerequisite_state; END IF;
  INSERT INTO local_pilot_jobs(household_id,member_id,kind,source_id,source_version,target_id,idempotency_key,input_fingerprint)
    VALUES(u.household_id,u.member_id,'report_upload_parse',u.id,1,u.report_id,u.id,decode(u.input_fingerprint,'hex')) RETURNING id INTO job;
  UPDATE local_pilot_report_uploads SET job_id=job,status='confirmed',wrapped_key=NULL,planned_ciphertext=NULL,
    review_expires_at=clock_timestamp()+interval '24 hours' WHERE id=u.id RETURNING * INTO u;
  PERFORM pa_upload_retire_objects(u,false);
  RETURN pa_upload_snapshot(u,false);
END $$;

CREATE FUNCTION pa_upload_retire_objects(u local_pilot_report_uploads,include_final boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT u.stage_retired THEN
    INSERT INTO local_pilot_report_upload_cleanup VALUES(u.stage_key,'stage',u.backend_id,u.namespace_id,
      u.stage_version,u.cipher_sha256,u.plain_length+16,u.ticket_expires_at);
    UPDATE local_pilot_report_uploads SET stage_retired=true WHERE id=u.id;
  END IF;
  IF include_final AND u.final_length IS NOT NULL AND u.status IN ('planned','confirmed') THEN
    INSERT INTO local_pilot_report_upload_cleanup VALUES(u.final_key,'final',u.backend_id,u.namespace_id,
      u.final_version,u.final_sha256,u.final_length,clock_timestamp());
  END IF;
END $$;
CREATE FUNCTION pa_upload_close(u local_pilot_report_uploads,terminal text) RETURNS local_pilot_report_uploads LANGUAGE plpgsql AS $$
BEGIN
  IF u.status IN ('issued','planned','confirmed') THEN
    PERFORM pa_upload_retire_objects(u,true);
    DELETE FROM local_pilot_jobs WHERE id=u.job_id AND kind='report_upload_parse' AND source_id=u.id;
    UPDATE local_pilot_report_uploads SET status=terminal,planned_ciphertext=NULL,wrapped_key=NULL,job_id=NULL
      WHERE id=u.id RETURNING * INTO u;
  END IF;
  RETURN u;
END $$;
CREATE FUNCTION pa_upload_cancel(rid uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE u local_pilot_report_uploads := pa_upload_locked(rid);
BEGIN
  IF u.id IS NULL THEN RETURN NULL; END IF;
  RETURN pa_upload_snapshot(pa_upload_close(u,'cancelled'), false);
END $$;
CREATE FUNCTION pa_upload_expire(batch integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE u local_pilot_report_uploads; n integer := 0;
BEGIN
  IF batch IS NULL OR batch NOT BETWEEN 1 AND 128 THEN RAISE invalid_parameter_value; END IF;
  FOR u IN SELECT * FROM local_pilot_report_uploads WHERE status IN ('issued','planned','confirmed')
      AND coalesce(review_expires_at,ticket_expires_at)<=clock_timestamp() ORDER BY ticket_expires_at,id LIMIT batch FOR UPDATE SKIP LOCKED LOOP
    PERFORM pa_upload_close(u,'expired'); n:=n+1;
  END LOOP;
  RETURN n;
END $$;
CREATE FUNCTION pa_upload_cleanup_due(backend text,ns uuid,batch integer) RETURNS SETOF local_pilot_report_upload_cleanup LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF batch IS NULL OR batch NOT BETWEEN 1 AND 128 THEN RAISE invalid_parameter_value; END IF;
  -- Preserve the signed expiry in due_at. Even if this invocation crashes, retried keys
  -- move behind previously eligible keys and another worker can continue the same binding.
  RETURN QUERY WITH ready AS (
    SELECT c.object_key FROM local_pilot_report_upload_cleanup c WHERE c.backend_id=backend AND c.namespace_id=ns
      AND greatest(c.due_at,c.retry_after)<=statement_timestamp()
    ORDER BY greatest(c.due_at,c.retry_after),c.object_key LIMIT batch FOR UPDATE SKIP LOCKED
  ) UPDATE local_pilot_report_upload_cleanup c SET retry_after=statement_timestamp()+interval '1 minute'
    FROM ready WHERE c.object_key=ready.object_key RETURNING c.*;
END $$;
CREATE FUNCTION pa_upload_cleanup_done(k uuid,v text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  DELETE FROM local_pilot_report_upload_cleanup WHERE object_key=k AND due_at<=clock_timestamp()
    AND (object_version IS NULL OR object_version=v);
  RETURN FOUND;
END $$;
CREATE FUNCTION pa_upload_purge(h uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u local_pilot_report_uploads;
BEGIN
  FOR u IN SELECT * FROM local_pilot_report_uploads WHERE household_id=h ORDER BY id FOR UPDATE LOOP
    PERFORM pa_upload_retire_objects(u,true);
  END LOOP;
  DELETE FROM local_pilot_report_uploads WHERE household_id=h;
END $$;

DO $acl$
DECLARE obj record; rt text:=current_setting('app.local_pilot_runtime_role'); mt text:=current_setting('app.local_pilot_maintenance_role');
BEGIN
  FOR obj IN SELECT c.oid::regclass rel,c.relacl,c.relowner FROM pg_class c WHERE c.relnamespace=current_schema()::regnamespace
    AND c.relname IN ('local_pilot_report_uploads','local_pilot_report_upload_cleanup') LOOP
    IF EXISTS (SELECT FROM aclexplode(obj.relacl) WHERE grantee<>obj.relowner) THEN RAISE insufficient_privilege; END IF;
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',obj.rel);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',obj.rel);
    EXECUTE format('CREATE POLICY upload_owner ON %s TO %I USING(true) WITH CHECK(true)',obj.rel,current_user);
  END LOOP;
  FOR obj IN SELECT p.oid::regprocedure fn,p.proname,p.proacl,p.proowner FROM pg_proc p
    WHERE p.pronamespace=current_schema()::regnamespace AND (starts_with(p.proname,'pa_upload_') OR p.proname='pa_job_authorized') LOOP
    IF EXISTS (SELECT FROM aclexplode(obj.proacl) WHERE grantee NOT IN(0,obj.proowner)) THEN RAISE insufficient_privilege; END IF;
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',obj.fn,current_schema());
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',obj.fn);
    IF obj.proname IN ('pa_upload_issue','pa_upload_get','pa_upload_list','pa_upload_plan','pa_upload_confirm','pa_upload_cancel') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',obj.fn,rt);
    ELSIF obj.proname IN ('pa_upload_expire','pa_upload_cleanup_due','pa_upload_cleanup_done') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',obj.fn,mt);
    END IF;
  END LOOP;
  FOR obj IN SELECT * FROM (VALUES ('local_pilot_households',$p$id::text=current_setting('app.job_household',true)$p$),
    ('local_pilot_members',$p$household_id::text=current_setting('app.job_household',true) AND id::text=current_setting('app.job_member',true)$p$)
    ) AS subjects(rel,predicate) LOOP
    EXECUTE format('CREATE POLICY upload_writer_select ON %I FOR SELECT TO %I USING(session_user=current_user AND %s)',obj.rel,current_user,obj.predicate);
    EXECUTE format('CREATE POLICY upload_writer_lock ON %I FOR UPDATE TO %I USING(session_user=current_user AND %s) WITH CHECK(false)',obj.rel,current_user,obj.predicate);
  END LOOP;
END;
$acl$;

-- This handler has no permission to dispatch externally. Keep synthetic callers' original routine and ACL.
DO $intent$
DECLARE fn regprocedure := 'pa_job_intent(uuid,integer,uuid)'::regprocedure;
  original text := $part$SELECT pa_job_change(job,n,token,'intent',NULL,NULL)$part$;
  local_only text := $part$SELECT CASE WHEN EXISTS (SELECT FROM local_pilot_jobs WHERE id=job AND kind='report_upload_parse')
    THEN NULL ELSE pa_job_change(job,n,token,'intent',NULL,NULL) END$part$;
  def text := pg_get_functiondef(fn);
BEGIN
  IF strpos(def,original)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
  EXECUTE replace(def,original,local_only);
END;
$intent$;

DO $purge$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  old_gate text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0031_local_pilot_background_jobs.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  new_gate text := old_gate || replace(replace(E'\n                       '||old_gate,'0031','0032'),'background_jobs','report_uploads');
  old_delete text := format('DELETE FROM %I.local_pilot_jobs WHERE household_id=p_household_id;',current_schema());
  new_delete text := format('PERFORM %I.pa_upload_purge(p_household_id);',current_schema()) || E'\n        ' || old_delete;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 31')=0 OR strpos(definition,old_gate)=0 OR strpos(definition,old_delete)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(replace(definition,'SELECT count(*) = 31','SELECT count(*) = 32'),old_gate,new_gate),old_delete,new_delete);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge$;

COMMIT;
