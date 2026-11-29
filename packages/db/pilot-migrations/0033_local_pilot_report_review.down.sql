BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM 'bca9e2cae099acc732d2d6e67f713b4ee4fbfb6e0f9c717de400da2115c4bde9'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report review migration requires exact predecessor'; END IF;
END;
$preflight$;

LOCK TABLE local_pilot_report_uploads IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_report_uploads WHERE parse_outcome IS NOT NULL OR saved_fingerprint IS NOT NULL
              OR candidate_ciphertext IS NOT NULL OR status='filed') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='preserve pending review results and filed receipts before downgrade';
  END IF;
END
$guard$;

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
    IF strpos(definition,step.replacement)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
    EXECUTE replace(definition,step.replacement,step.prior);
  END LOOP;
END
$routines$;

DROP FUNCTION pa_review_file(uuid,integer,boolean,text,bytea),pa_review_read(uuid,text),
  pa_review_adopt(local_pilot_asq3_reports,text),pa_review_complete(uuid,integer,uuid,integer,integer,text,bytea),
  pa_review_source(uuid,integer,uuid,integer);
ALTER TABLE local_pilot_report_uploads
  DROP CONSTRAINT report_review_result,DROP CONSTRAINT report_review_filed,
  DROP COLUMN candidate_ciphertext,DROP COLUMN saved_fingerprint,DROP COLUMN parse_outcome,DROP COLUMN review_version,
  DROP CONSTRAINT local_pilot_report_uploads_status_check,
  ADD CONSTRAINT local_pilot_report_uploads_status_check CHECK (status IN ('issued','planned','confirmed','expired','cancelled'));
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
  IF strpos(definition,'SELECT count(*) = 33')=0 OR strpos(definition,new_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 33','SELECT count(*) = 32'),new_gate,old_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge$;

COMMIT;
