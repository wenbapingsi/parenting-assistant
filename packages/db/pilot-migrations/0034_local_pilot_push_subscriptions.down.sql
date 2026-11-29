BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM '2c9d53cbfc19a2a602210854511df9271640e82764a171549586c90101fbeb38'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='push subscriptions require exact predecessor'; END IF;
END;
$preflight$;

LOCK TABLE local_pilot_push_subscriptions,local_pilot_jobs IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_push_subscriptions)
    OR EXISTS (SELECT FROM local_pilot_jobs WHERE kind='report_review_push') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='preserve push subscription generations and delivery evidence before downgrade';
  END IF;
END $guard$;

DROP TRIGGER pa_push_review_changed ON local_pilot_report_uploads;
DROP TRIGGER pa_push_account_changed ON local_pilot_accounts;
DROP TRIGGER pa_push_check_identity ON local_pilot_push_subscriptions;
DROP POLICY pa_push_account_read ON local_pilot_accounts;
DROP POLICY pa_push_account_lock ON local_pilot_accounts;
DROP FUNCTION pa_push_review_changed(),pa_push_account_changed(),pa_push_check_identity(),
  pa_push_register(uuid,uuid,uuid,uuid,text,text,uuid,uuid,bytea,bytea),
  pa_push_revoke(uuid,uuid,uuid,uuid,text,text,uuid),pa_push_binding(uuid,uuid,uuid,uuid,text,text),
  pa_push_retire(local_pilot_push_subscriptions,boolean),pa_push_snapshot(local_pilot_push_subscriptions),
  pa_push_lock_account(uuid,uuid,uuid);
DROP TABLE local_pilot_push_subscriptions;
DROP INDEX local_pilot_job_review_push;
ALTER TABLE local_pilot_jobs DROP CONSTRAINT local_pilot_jobs_kind_check,
  ADD CONSTRAINT local_pilot_jobs_kind_check CHECK(kind IN ('synthetic_document','synthetic_health','report_upload_parse'));

-- F9 sending is a separate implementation. Even an explicit call by the existing
-- worker role cannot take a lease on a pending notification in this schema.
DO $claim$
DECLARE routine regprocedure:='pa_job_claim(text[],integer,integer)'::regprocedure;
  definition text:=pg_get_functiondef(routine);
  before_text text:=$old$WHERE kind=ANY(kinds) AND status='queued'$old$;
  after_text text:=$new$WHERE kind=ANY(kinds) AND kind<>'report_review_push' AND status='queued'$new$;
BEGIN
  IF strpos(definition,after_text)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
  EXECUTE replace(definition,after_text,before_text);
END $claim$;

-- Account deletion in the original purge transaction cascades to all generations;
-- the 0031 purge already removes every household job and its attempt evidence.
DO $purge$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  old_gate text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0033_local_pilot_report_review.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  new_gate text := old_gate || replace(replace(E'\n                       '||old_gate,'0033','0034'),'report_review','push_subscriptions');
  definition text; had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 34')=0 OR strpos(definition,new_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 34','SELECT count(*) = 33'),new_gate,old_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END $purge$;

COMMIT;
