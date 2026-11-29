BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM 'a8fe56a7664463573f5d33172cd6349dc02851613436679cd725cb6aa07ae3e8'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='background jobs require exact predecessor'; END IF;
END;
$preflight$;

LOCK TABLE local_pilot_jobs,local_pilot_job_attempts IN ACCESS EXCLUSIVE MODE;
DO $guard$
DECLARE worker name;
BEGIN
  IF EXISTS (SELECT FROM local_pilot_jobs) OR EXISTS (SELECT FROM local_pilot_job_attempts) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='preserve background jobs and attempt evidence before downgrade'; END IF;
  FOR worker IN SELECT r.rolname FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    JOIN pg_roles r ON r.oid=a.grantee WHERE p.oid='pa_job_claim(text[],integer,integer)'::regprocedure
    AND a.grantee<>p.proowner AND a.privilege_type='EXECUTE' LOOP
    EXECUTE format('REVOKE USAGE ON SCHEMA %I FROM %I',current_schema(),worker);
  END LOOP;
END;
$guard$;

DROP POLICY job_source_lock ON local_pilot_households;
DROP POLICY job_source_select ON local_pilot_households;
DROP POLICY job_source_lock ON local_pilot_members;
DROP POLICY job_source_select ON local_pilot_members;
DROP POLICY job_source_lock ON local_pilot_asq3_reports;
DROP POLICY job_source_select ON local_pilot_asq3_reports;

DROP FUNCTION pa_job_renew(uuid,integer,uuid,integer),pa_job_intent(uuid,integer,uuid),
  pa_job_finish(uuid,integer,uuid,uuid),pa_job_fail(uuid,integer,uuid,boolean),
  pa_job_reconcile(uuid,integer,uuid,uuid,text,uuid,uuid),pa_job_claim(text[],integer,integer),pa_job_recover(text[]),
  pa_job_get(uuid),pa_job_enqueue(text,uuid,integer,uuid,uuid);
DROP FUNCTION pa_job_change(uuid,integer,uuid,text,uuid,integer),pa_job_snapshot(local_pilot_jobs,boolean),
  pa_job_settle(local_pilot_jobs,text,boolean,boolean),pa_job_authorized(uuid,uuid,text,uuid,integer);
DROP TABLE local_pilot_job_attempts,local_pilot_jobs;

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
  IF strpos(definition,'SELECT count(*) = 31')=0 OR strpos(definition,new_gate)=0 OR strpos(definition,new_delete)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(replace(definition,'SELECT count(*) = 31','SELECT count(*) = 30'),new_gate,old_gate),new_delete,old_delete);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge$;

COMMIT;
