BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM 'd219ed43ea73bd9223f40c90691e4676a801454323db16007b0cc2b365030eb9'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='web rate limit requires exact ledger'; END IF;
END;
$preflight$;

CREATE TABLE local_pilot_web_rate_limits (
  bucket_digest bytea PRIMARY KEY CHECK (octet_length(bucket_digest) = 32),
  hit_count integer NOT NULL CHECK (hit_count BETWEEN 1 AND 61),
  expires_at timestamptz NOT NULL
);
CREATE INDEX local_pilot_web_rate_limits_expiry ON local_pilot_web_rate_limits (expires_at);
ALTER TABLE local_pilot_web_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_web_rate_limits FORCE ROW LEVEL SECURITY;

DO $install$
DECLARE
  runtime_role name := current_setting('app.local_pilot_runtime_role');
BEGIN
  IF EXISTS (SELECT FROM pg_class t CROSS JOIN LATERAL aclexplode(t.relacl) acl
             WHERE t.oid = 'local_pilot_web_rate_limits'::regclass AND acl.grantee <> t.relowner) THEN
    RAISE insufficient_privilege;
  END IF;
  EXECUTE format('CREATE POLICY rate_limit_owner ON local_pilot_web_rate_limits TO %I USING (true) WITH CHECK (true)', current_user);

  EXECUTE format($definition$
    CREATE FUNCTION pa_web_rate_limit_consume(digest_hex text, window_ms integer)
    RETURNS TABLE(current_count integer, ttl_ms integer)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog, %I, pg_temp AS $consume$
    DECLARE
      bucket_key bytea;
      previous_count integer;
      deadline timestamptz;
      consumed_at timestamptz;
    BEGIN
      IF session_user <> %L OR current_setting('role') <> 'none' THEN
        RAISE insufficient_privilege;
      END IF;
      IF window_ms IS DISTINCT FROM 60000 OR digest_hex IS NULL OR octet_length(digest_hex) <> 64
        OR digest_hex COLLATE "C" !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid rate limit bucket';
      END IF;
      bucket_key := decode(digest_hex, 'hex');

      -- An expired row may be removed concurrently until this transaction owns it.
      -- Using an expired placeholder also keeps unique-index waits out of the new window.
      LOOP
        SELECT b.hit_count, b.expires_at INTO previous_count, deadline
          FROM local_pilot_web_rate_limits b WHERE b.bucket_digest = bucket_key FOR UPDATE;
        EXIT WHEN FOUND;
        INSERT INTO local_pilot_web_rate_limits (bucket_digest, hit_count, expires_at)
          VALUES (bucket_key, 1, '-infinity') ON CONFLICT (bucket_digest) DO NOTHING;
      END LOOP;

      consumed_at := clock_timestamp();
      IF deadline <= consumed_at THEN
        current_count := 1;
        deadline := consumed_at + interval '60 seconds';
      ELSE
        current_count := least(previous_count + 1, 61);
      END IF;
      UPDATE local_pilot_web_rate_limits SET hit_count = current_count, expires_at = deadline
        WHERE bucket_digest = bucket_key;

      -- Each request owns its live bucket before cleanup and skips rows held by other consumers.
      WITH expired AS (
        SELECT b.bucket_digest FROM local_pilot_web_rate_limits b
        WHERE b.expires_at <= consumed_at ORDER BY b.expires_at
        LIMIT 8 FOR UPDATE SKIP LOCKED
      )
      DELETE FROM local_pilot_web_rate_limits b USING expired
        WHERE b.bucket_digest = expired.bucket_digest;
      ttl_ms := least(window_ms, greatest(1, ceil(extract(epoch FROM (deadline - consumed_at)) * 1000)))::integer;
      RETURN NEXT;
    END $consume$
  $definition$, current_schema(), runtime_role);
  IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) acl
             WHERE p.oid = 'pa_web_rate_limit_consume(text,integer)'::regprocedure
               AND acl.grantee NOT IN (0, p.proowner)) THEN
    RAISE insufficient_privilege;
  END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION pa_web_rate_limit_consume(text,integer) FROM PUBLIC, %I', current_user);
  EXECUTE format('GRANT EXECUTE ON FUNCTION pa_web_rate_limit_consume(text,integer) TO %I', runtime_role);
END $install$;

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
  IF strpos(definition,'SELECT count(*) = 35')=0 OR strpos(definition,old_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 35','SELECT count(*) = 36'),old_gate,new_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END $purge$;

COMMIT;
