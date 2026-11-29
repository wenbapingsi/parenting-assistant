BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM '779b128ba824344977b9745ffad9dd614cf2bfd2051fc051aafa1cdb546f17f6'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report review migration requires exact predecessor'; END IF;
END;
$preflight$;

ALTER TABLE local_pilot_report_uploads
  DROP CONSTRAINT local_pilot_report_uploads_status_check,
  ADD CONSTRAINT local_pilot_report_uploads_status_check CHECK (status IN ('issued','planned','confirmed','expired','cancelled','filed')),
  ADD COLUMN review_version integer NOT NULL DEFAULT 1 CHECK (review_version > 0),
  ADD COLUMN parse_outcome text CHECK (parse_outcome IN ('matched','type_mismatch','no_fields')),
  ADD COLUMN candidate_ciphertext bytea CHECK (octet_length(candidate_ciphertext) BETWEEN 35 AND 32768
    AND substring(candidate_ciphertext FROM 1 FOR 4)=decode('50414632','hex')),
  ADD COLUMN saved_fingerprint text CHECK (saved_fingerprint ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT report_review_result CHECK ((candidate_ciphertext IS NOT NULL) = (parse_outcome IS NOT DISTINCT FROM 'matched')
    AND (parse_outcome IS NULL OR status='confirmed')),
  ADD CONSTRAINT report_review_filed CHECK ((status='filed') = (saved_fingerprint IS NOT NULL)
    AND (status<>'filed' OR (slot IS NULL AND job_id IS NULL AND final_version IS NOT NULL)));

-- Only the original custodian login may resolve object coordinates. The worker supplies its
-- lease to that local service. Recheck time after locking the authority, receipt and job.
CREATE FUNCTION pa_review_source(job uuid,n integer,token uuid,source_version integer)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u local_pilot_report_uploads; j local_pilot_jobs; rid uuid;
BEGIN
  IF session_user<>current_user OR current_setting('role')<>'none' THEN RAISE insufficient_privilege; END IF;
  SELECT source_id INTO rid FROM local_pilot_jobs WHERE id=job AND kind='report_upload_parse';
  IF NOT FOUND THEN RETURN NULL; END IF;
  u := pa_upload_locked(rid,true);
  SELECT * INTO j FROM local_pilot_jobs WHERE id=job AND kind='report_upload_parse' FOR UPDATE;
  IF u.id IS NULL OR j.id IS NULL OR u.status<>'confirmed' OR u.parse_outcome IS NOT NULL
    OR (j.household_id,j.member_id,j.source_id,j.target_id,j.source_version,j.id,j.attempt,j.lease_token,j.status)
       IS DISTINCT FROM (u.household_id,u.member_id,u.id,u.report_id,source_version,u.job_id,n,token,'running'::text)
    OR j.lease_until<=clock_timestamp() OR u.review_expires_at<=clock_timestamp() THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',u.id,'reportId',u.report_id,'householdId',u.household_id,'memberId',u.member_id,
    'documentType',u.document_type,'mediaType',u.media_type,'plainLength',u.plain_length,'sourceFingerprint',u.source_fingerprint,
    'backendId',u.backend_id,'namespaceId',u.namespace_id,'finalKey',u.final_key,'finalVersion',u.final_version,
    'finalLength',u.final_length,'finalSha256',u.final_sha256,'reviewVersion',u.review_version);
END $$;

CREATE FUNCTION pa_review_complete(job uuid,n integer,token uuid,source_version integer,expected_review_version integer,
  outcome text,candidate bytea) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE binding jsonb := pa_review_source(job,n,token,source_version); rid uuid := (binding->>'id')::uuid; leased_until timestamptz;
BEGIN
  IF binding IS NULL OR (binding->>'reviewVersion')::integer IS DISTINCT FROM expected_review_version THEN RETURN false; END IF;
  IF outcome IS NULL OR outcome NOT IN ('matched','no_fields','type_mismatch') OR (outcome='matched')<>(candidate IS NOT NULL)
    THEN RAISE invalid_parameter_value; END IF;
  SELECT lease_until INTO leased_until FROM local_pilot_jobs WHERE id=job;
  IF pa_job_change(job,n,token,'finish',rid,NULL) IS NULL THEN RETURN false; END IF;
  UPDATE local_pilot_report_uploads SET parse_outcome=outcome,candidate_ciphertext=candidate,review_version=review_version+1
    WHERE id=rid AND least(review_expires_at,leased_until)>clock_timestamp();
  IF NOT FOUND THEN RAISE object_not_in_prerequisite_state; END IF;
  RETURN true;
END $$;

CREATE FUNCTION pa_review_read(rid uuid,saved_input text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE u local_pilot_report_uploads := pa_upload_locked(rid); current_status text := u.status; job_status text;
BEGIN
  IF u.id IS NULL THEN RETURN NULL; END IF;
  IF u.status='filed' AND NOT EXISTS (SELECT FROM local_pilot_asq3_reports WHERE household_id=u.household_id AND id=u.report_id)
    THEN RETURN NULL; END IF;
  IF u.status IN ('issued','planned','confirmed') AND coalesce(u.review_expires_at,u.ticket_expires_at)<=clock_timestamp()
    THEN current_status:='expired'; END IF;
  IF current_status='confirmed' THEN SELECT status INTO job_status FROM local_pilot_jobs WHERE id=u.job_id; END IF;
  RETURN jsonb_build_object('id',u.id,'reportId',u.report_id,'documentType',u.document_type,'status',current_status,
    'reviewVersion',u.review_version,'jobStatus',job_status,'outcome',CASE WHEN current_status='confirmed' THEN u.parse_outcome END,
    'candidateCiphertext',CASE WHEN current_status='confirmed' THEN encode(u.candidate_ciphertext,'hex') END,
    'savedMatch',CASE WHEN current_status='filed' THEN u.saved_fingerprint=saved_input END);
END $$;

-- Invoked inside the existing report triggers, before and after the normal runtime/RLS INSERT.
-- No caller can substitute a locator or supply a second copy of the source. The GUC selects
-- a receipt; authority, expected version, source binding and draft shape are checked here.
CREATE FUNCTION pa_review_adopt(r local_pilot_asq3_reports, phase text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u local_pilot_report_uploads := pa_upload_locked(nullif(current_setting('app.review_receipt',true),'')::uuid);
  fp text := current_setting('app.review_fingerprint',true);
BEGIN
  IF u.id IS NULL OR u.status<>'confirmed' OR u.review_expires_at<=clock_timestamp()
    OR u.review_version::text IS DISTINCT FROM current_setting('app.review_version',true)
    OR current_setting('app.review_ack',true) IS DISTINCT FROM 'true' OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$'
    OR (r.household_id,r.created_by_member_id,r.document_type,r.id,r.source_media_type,r.source_byte_size,r.source_fingerprint)
       IS DISTINCT FROM (u.household_id,u.member_id,u.document_type,u.report_id,u.media_type,u.plain_length,u.source_fingerprint)
    OR r.source_ciphertext IS NOT NULL OR r.status<>'draft' OR r.version<>1 OR r.lineage_root_id<>r.id OR r.corrects_id IS NOT NULL
    OR r.is_current OR r.revision_number<>1 OR octet_length(r.report_ciphertext) NOT BETWEEN 35 AND 32768
    OR substring(r.report_ciphertext FROM 1 FOR 4)<>decode('50414632','hex')
    THEN RAISE object_not_in_prerequisite_state; END IF;
  IF phase='BEFORE' THEN
    -- Serialize competing adoptions so two receipts for the same original cannot both win.
    PERFORM pg_advisory_xact_lock(hashtextextended(u.household_id::text || u.document_type,33));
    IF (SELECT count(*) FROM local_pilot_asq3_reports WHERE household_id=u.household_id AND document_type=u.document_type)>=256
      THEN RAISE program_limit_exceeded; END IF;
    IF EXISTS (SELECT FROM local_pilot_asq3_reports WHERE household_id=u.household_id AND document_type=u.document_type
                 AND source_fingerprint=u.source_fingerprint) THEN RAISE unique_violation; END IF;
  ELSIF phase='AFTER' THEN
    INSERT INTO local_pilot_report_blob_sources(household_id,report_id,document_type,source_fingerprint,source_byte_size,
      source_generation,backend_id,namespace_id,object_key,object_version,object_format,ciphertext_byte_length,ciphertext_sha256)
      VALUES(u.household_id,u.report_id,u.document_type,u.source_fingerprint,u.plain_length,1,u.backend_id,u.namespace_id,
        u.final_key,u.final_version,'PASQ1',u.final_length,u.final_sha256);
    DELETE FROM local_pilot_jobs WHERE id=u.job_id AND kind='report_upload_parse' AND source_id=u.id;
    UPDATE local_pilot_report_uploads SET status='filed',saved_fingerprint=fp,slot=NULL,job_id=NULL,parse_outcome=NULL,
      candidate_ciphertext=NULL,review_version=review_version+1 WHERE id=u.id AND review_expires_at>clock_timestamp();
    IF NOT FOUND THEN RAISE object_not_in_prerequisite_state; END IF;
  ELSE RAISE invalid_parameter_value; END IF;
END $$;

CREATE FUNCTION pa_review_file(rid uuid,expected_review_version integer,reviewed boolean,saved_input text,report_ciphertext bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE state jsonb := pa_review_read(rid,saved_input); source jsonb; report uuid; doc text;
BEGIN
  IF state IS NULL THEN RETURN NULL; END IF;
  IF reviewed IS DISTINCT FROM true OR expected_review_version IS NULL OR expected_review_version<1
    OR saved_input IS NULL OR saved_input !~ '^[0-9a-f]{64}$' OR report_ciphertext IS NULL
    OR octet_length(report_ciphertext) NOT BETWEEN 35 AND 32768 OR substring(report_ciphertext FROM 1 FOR 4)<>decode('50414632','hex')
    THEN RAISE invalid_parameter_value; END IF;
  IF state->>'status'='filed' THEN
    IF (state->>'savedMatch')::boolean IS TRUE THEN RETURN state; END IF;
    RAISE unique_violation;
  END IF;
  IF state->>'status'<>'confirmed' OR (state->>'reviewVersion')::integer<>expected_review_version
    THEN RAISE object_not_in_prerequisite_state; END IF;
  source := pa_upload_get(rid); report := (source->>'reportId')::uuid; doc := source->>'documentType';
  PERFORM set_config('app.review_receipt',rid::text,true),set_config('app.review_version',expected_review_version::text,true),
    set_config('app.review_fingerprint',saved_input,true),set_config('app.review_ack','true',true);
  INSERT INTO local_pilot_asq3_reports(household_id,id,lineage_root_id,corrects_id,revision_number,is_current,version,status,
    report_ciphertext,source_media_type,source_byte_size,source_fingerprint,source_ciphertext,created_by_member_id,document_type,schema_id)
    VALUES((source->>'householdId')::uuid,report,report,NULL,1,false,1,'draft',report_ciphertext,source->>'mediaType',
      (source->>'plainLength')::integer,source->>'sourceFingerprint',NULL,(source->>'memberId')::uuid,doc,
      CASE doc WHEN 'asq3_report' THEN 'asq3-report/v1' ELSE 'child-health-exam/v1' END);
  PERFORM set_config('app.review_receipt','',true),set_config('app.review_version','',true),
    set_config('app.review_fingerprint','',true),set_config('app.review_ack','',true);
  RETURN pa_review_read(rid,saved_input);
END $$;

DO $acl$
DECLARE fn record;
BEGIN
  FOR fn IN SELECT oid::regprocedure signature,proname,proacl,proowner FROM pg_proc WHERE pronamespace=current_schema()::regnamespace
              AND starts_with(proname,'pa_review_') LOOP
    IF EXISTS (SELECT FROM aclexplode(fn.proacl) WHERE grantee NOT IN (0,fn.proowner)) THEN RAISE insufficient_privilege; END IF;
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',fn.signature,current_schema());
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn.signature);
    IF fn.proname IN ('pa_review_read','pa_review_file') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn.signature,current_setting('app.local_pilot_runtime_role'));
    END IF;
  END LOOP;
END
$acl$;

-- Retain prior routine ownership, privileges and search paths across replacement.
DO $routines$
DECLARE step record; definition text;
BEGIN
  FOR step IN SELECT * FROM (VALUES
    ('pa_job_finish(uuid,integer,uuid,uuid)',$old$SELECT pa_job_change(job,n,token,'finish',result_ref,NULL) IS NOT NULL$old$,$new$SELECT CASE WHEN EXISTS (SELECT FROM local_pilot_jobs WHERE id=job AND kind='report_upload_parse') THEN false
    ELSE pa_job_change(job,n,token,'finish',result_ref,NULL) IS NOT NULL END$new$),
    ('pa_upload_close(local_pilot_report_uploads,text)',$old$SET status=terminal,planned_ciphertext=NULL$old$,$new$SET status=terminal,parse_outcome=NULL,candidate_ciphertext=NULL,review_version=review_version+1,planned_ciphertext=NULL$new$),
    ('pa_local_pilot_report_object_mutation()',$old$      IF operation_id IS NULL THEN$old$,$new$      IF TG_OP='INSERT' AND NEW.source_ciphertext IS NULL AND operation_id IS NULL
        AND nullif(current_setting('app.review_receipt',true),'') IS NOT NULL THEN
        PERFORM pa_review_adopt(NEW,TG_WHEN);
        RETURN NEW;
      END IF;
      IF operation_id IS NULL THEN$new$),
    ('pa_local_pilot_report_object_location_guard()',$old$      -- A direct removal of an object-only locator$old$,$new$      IF pg_trigger_depth()<2 AND EXISTS (SELECT FROM local_pilot_report_uploads u WHERE u.status='filed'
        AND (u.household_id,u.report_id,u.final_key)=(OLD.household_id,OLD.report_id,OLD.object_key)) THEN
        RAISE object_not_in_prerequisite_state;
      END IF;
      -- A direct removal of an object-only locator$new$)
  ) AS changes(routine,prior,replacement) LOOP
    definition := pg_get_functiondef(step.routine::regprocedure);
    IF strpos(definition,step.prior)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
    EXECUTE replace(definition,step.prior,step.replacement);
  END LOOP;
END
$routines$;
DO $purge$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  old_gate text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0032_local_pilot_report_uploads.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  new_gate text := old_gate || replace(replace(E'\n                       '||old_gate,'0032','0033'),'report_uploads','report_review');
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 32')=0 OR strpos(definition,old_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 32','SELECT count(*) = 33'),old_gate,new_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge$;

COMMIT;
