BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM '69e833abbdd74f8255ade375279e3c5b3f7076c9c0c99148b5dc0ef37694de25'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='web rate limit requires exact ledger'; END IF;
END;
$preflight$;

LOCK TABLE local_pilot_web_rate_limits IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_web_rate_limits WHERE expires_at > clock_timestamp()) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='wait for active rate limit windows before downgrade';
  END IF;
END $guard$;
DROP FUNCTION pa_web_rate_limit_consume(text,integer);
DROP TABLE local_pilot_web_rate_limits;

DO $purge$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  old_gate text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0035_local_pilot_push_dispatch.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  new_gate text := old_gate || replace(replace(E'\n                       '||old_gate,'0035','0036'),'push_dispatch','web_rate_limit');
  definition text; had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 36')=0 OR strpos(definition,new_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 36','SELECT count(*) = 35'),new_gate,old_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END $purge$;

COMMIT;
