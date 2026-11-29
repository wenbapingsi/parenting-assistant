BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM '779b128ba824344977b9745ffad9dd614cf2bfd2051fc051aafa1cdb546f17f6'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='upload migration requires exact predecessor'; END IF;
END;
$preflight$;

LOCK TABLE local_pilot_jobs, local_pilot_report_uploads, local_pilot_report_upload_cleanup IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_report_uploads) OR EXISTS (SELECT FROM local_pilot_report_upload_cleanup)
    OR EXISTS (SELECT FROM local_pilot_jobs WHERE kind='report_upload_parse') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='preserve upload records and clean objects before downgrade';
  END IF;
END;
$guard$;

DROP POLICY upload_writer_select ON local_pilot_members;
DROP POLICY upload_writer_lock ON local_pilot_members;
DROP POLICY upload_writer_select ON local_pilot_households;
DROP POLICY upload_writer_lock ON local_pilot_households;
DROP FUNCTION pa_job_authorized(uuid,uuid,text,uuid,integer);
ALTER FUNCTION pa_upload_original_job_authorized(uuid,uuid,text,uuid,integer) RENAME TO pa_job_authorized;
ALTER TABLE local_pilot_jobs DROP CONSTRAINT local_pilot_jobs_kind_check,
  ADD CONSTRAINT local_pilot_jobs_kind_check CHECK(kind IN ('synthetic_document','synthetic_health'));

DROP FUNCTION pa_upload_issue(uuid,uuid,uuid,text,text,integer,text,text,bytea,text,text,uuid),
  pa_upload_get(uuid),pa_upload_list(),pa_upload_plan(uuid,text,text,bytea),
  pa_upload_publishable(uuid),pa_upload_published(uuid,text),pa_upload_confirm(uuid,text,uuid,uuid,text,integer,text),
  pa_upload_expire(integer),pa_upload_cleanup_due(text,uuid,integer),pa_upload_cleanup_done(uuid,text),pa_upload_cancel(uuid);
DROP FUNCTION pa_upload_purge(uuid),pa_upload_close(local_pilot_report_uploads,text),
  pa_upload_retire_objects(local_pilot_report_uploads,boolean),pa_upload_snapshot(local_pilot_report_uploads,boolean),
  pa_upload_locked(uuid,boolean),pa_upload_subject(uuid,uuid);
DROP TABLE local_pilot_report_uploads,local_pilot_report_upload_cleanup;

-- This handler has no permission to dispatch externally. Keep synthetic callers' original routine and ACL.
DO $intent$
DECLARE fn regprocedure := 'pa_job_intent(uuid,integer,uuid)'::regprocedure;
  original text := $part$SELECT pa_job_change(job,n,token,'intent',NULL,NULL)$part$;
  local_only text := $part$SELECT CASE WHEN EXISTS (SELECT FROM local_pilot_jobs WHERE id=job AND kind='report_upload_parse')
    THEN NULL ELSE pa_job_change(job,n,token,'intent',NULL,NULL) END$part$;
  def text := pg_get_functiondef(fn);
BEGIN
  IF strpos(def,local_only)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
  EXECUTE replace(def,local_only,original);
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
  IF strpos(definition,'SELECT count(*) = 32')=0 OR strpos(definition,new_gate)=0 OR strpos(definition,new_delete)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(replace(definition,'SELECT count(*) = 32','SELECT count(*) = 31'),new_gate,old_gate),new_delete,old_delete);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge$;

COMMIT;
