BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR current_setting('role') <> 'none'
    OR current_schemas(false)::text[] IS DISTINCT FROM ARRAY[current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM 'bca9e2cae099acc732d2d6e67f713b4ee4fbfb6e0f9c717de400da2115c4bde9'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='push subscriptions require exact predecessor'; END IF;
END;
$preflight$;

-- Account ACLs intentionally remove the owner's ordinary REFERENCES privilege.
-- Grant only the referenced column for FK creation and restore its prior ACL in this transaction.
DO $fk$
BEGIN
  IF has_column_privilege(current_user,'local_pilot_accounts','account_id','REFERENCES') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected account reference privilege';
  END IF;
  IF has_table_privilege(current_user,'local_pilot_accounts','TRIGGER') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected account trigger privilege';
  END IF;
  EXECUTE format('GRANT REFERENCES(account_id), TRIGGER ON local_pilot_accounts TO %I',current_user);
END $fk$;

-- Keep immutable generation identities even after destroying their routing material.
-- The current inactive generation is the compare-and-set coordinate for fresh consent.
CREATE TABLE local_pilot_push_subscriptions (
  generation uuid PRIMARY KEY,
  previous_generation uuid REFERENCES local_pilot_push_subscriptions(generation),
  household_id uuid NOT NULL, member_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES local_pilot_accounts(account_id) ON DELETE CASCADE,
  installation_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('sandbox','production')),
  topic text NOT NULL CHECK (octet_length(topic)<=255 AND topic COLLATE "C" ~ '^[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+$'),
  is_current boolean NOT NULL DEFAULT true,
  enabled_at timestamptz NOT NULL,
  disabled_at timestamptz,
  token_fingerprint bytea CHECK (octet_length(token_fingerprint)=32),
  token_ciphertext bytea CHECK (octet_length(token_ciphertext) BETWEEN 35 AND 4096
    AND substring(token_ciphertext FROM 1 FOR 4)=decode('50414632','hex')),
  CHECK (previous_generation IS DISTINCT FROM generation),
  CHECK ((disabled_at IS NULL)=(token_ciphertext IS NOT NULL) AND (disabled_at IS NULL)=(token_fingerprint IS NOT NULL)
    AND (is_current OR disabled_at IS NOT NULL))
);
DO $fk$
BEGIN
  EXECUTE format('REVOKE REFERENCES(account_id) ON local_pilot_accounts FROM %I',current_user);
END $fk$;
CREATE UNIQUE INDEX local_pilot_push_current_binding
  ON local_pilot_push_subscriptions(account_id,installation_id,environment,topic) WHERE is_current;
CREATE UNIQUE INDEX local_pilot_push_active_installation
  ON local_pilot_push_subscriptions(installation_id,environment,topic) WHERE disabled_at IS NULL;
CREATE UNIQUE INDEX local_pilot_push_active_address
  ON local_pilot_push_subscriptions(environment,topic,token_fingerprint) WHERE disabled_at IS NULL;
CREATE INDEX local_pilot_push_active_account
  ON local_pilot_push_subscriptions(account_id) WHERE disabled_at IS NULL;

ALTER TABLE local_pilot_jobs DROP CONSTRAINT local_pilot_jobs_kind_check,
  ADD CONSTRAINT local_pilot_jobs_kind_check CHECK(kind IN ('synthetic_document','synthetic_health','report_upload_parse','report_review_push'));
CREATE UNIQUE INDEX local_pilot_job_review_push ON local_pilot_jobs(household_id,member_id,source_id,source_version,target_id)
  WHERE kind='report_review_push';

-- Only the direct private custodian can register an installation or resolve its account.
-- The account lock serializes enrollment, recovery, revocation and review completion.
CREATE FUNCTION pa_push_lock_account(h uuid,m uuid,a uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE result uuid;
  prior_h text := current_setting('app.push_household',true); prior_m text := current_setting('app.push_member',true);
BEGIN
  IF session_user<>current_user OR current_setting('role')<>'none' THEN RAISE insufficient_privilege; END IF;
  IF h IS NULL OR m IS NULL OR NOT pa_upload_subject(h,m) THEN RETURN NULL; END IF;
  PERFORM set_config('app.push_household',h::text,true),set_config('app.push_member',m::text,true);
  SELECT account_id INTO result FROM local_pilot_accounts
    WHERE household_id=h AND member_id=m AND (a IS NULL OR account_id=a) AND status='active' FOR UPDATE;
  PERFORM set_config('app.push_household',coalesce(prior_h,''),true),set_config('app.push_member',coalesce(prior_m,''),true);
  RETURN result;
END $$;

-- Database-enforce the account/household/member triple, including rows created during recovery.
CREATE FUNCTION pa_push_check_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM local_pilot_accounts
      WHERE (account_id,household_id,member_id)=(NEW.account_id,NEW.household_id,NEW.member_id)) THEN
    RAISE foreign_key_violation;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pa_push_check_identity BEFORE INSERT OR UPDATE OF account_id,household_id,member_id
  ON local_pilot_push_subscriptions FOR EACH ROW EXECUTE FUNCTION pa_push_check_identity();

CREATE FUNCTION pa_push_snapshot(s local_pilot_push_subscriptions) RETURNS jsonb LANGUAGE sql STRICT AS $$
  SELECT jsonb_build_object('generation',s.generation,'active',s.disabled_at IS NULL)
$$;

CREATE FUNCTION pa_push_binding(h uuid,m uuid,a uuid,installation uuid,env text,app_topic text)
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  IF a IS NULL OR pa_push_lock_account(h,m,a) IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT pa_push_snapshot(s) FROM local_pilot_push_subscriptions s
    WHERE (account_id,installation_id,environment,topic)=(a,installation,env,app_topic) AND is_current);
END $$;

-- Callers hold the account row lock. A rotation supplies its own replacement;
-- a withdrawal issues a new inactive generation so a delayed rotation cannot re-enable it.
CREATE FUNCTION pa_push_retire(s local_pilot_push_subscriptions,withdraw boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE retired timestamptz:=clock_timestamp(); inactive uuid;
BEGIN
  UPDATE local_pilot_push_subscriptions SET is_current=false,disabled_at=coalesce(disabled_at,retired),
    token_fingerprint=NULL,token_ciphertext=NULL WHERE generation=s.generation AND is_current;
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
  UPDATE local_pilot_jobs SET status='failed',reason='authority_changed'
    WHERE kind='report_review_push' AND target_id=s.generation AND status='queued';
  IF withdraw THEN
    INSERT INTO local_pilot_push_subscriptions(generation,previous_generation,household_id,member_id,account_id,
      installation_id,environment,topic,enabled_at,disabled_at)
      VALUES(gen_random_uuid(),s.generation,s.household_id,s.member_id,s.account_id,s.installation_id,
        s.environment,s.topic,s.enabled_at,retired) RETURNING generation INTO inactive;
  END IF;
  RETURN inactive;
END $$;

CREATE FUNCTION pa_push_register(h uuid,m uuid,a uuid,installation uuid,env text,app_topic text,
  expected uuid,fresh uuid,fingerprint bytea,ciphertext bytea) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s local_pilot_push_subscriptions;
BEGIN
  IF a IS NULL OR installation IS NULL OR fresh IS NULL OR env IS NULL OR env NOT IN ('sandbox','production')
    OR app_topic IS NULL OR octet_length(app_topic)>255 OR app_topic COLLATE "C" !~ '^[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+$'
    OR fingerprint IS NULL OR octet_length(fingerprint)<>32 OR ciphertext IS NULL
    OR octet_length(ciphertext) NOT BETWEEN 35 AND 4096 OR substring(ciphertext FROM 1 FOR 4)<>decode('50414632','hex')
    OR pa_push_lock_account(h,m,a) IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM local_pilot_push_subscriptions WHERE
    (account_id,installation_id,environment,topic)=(a,installation,env,app_topic) AND is_current;
  IF s.generation IS NOT NULL AND s.disabled_at IS NULL AND s.token_fingerprint=fingerprint AND
    (expected=s.generation OR expected IS NOT DISTINCT FROM s.previous_generation) THEN RETURN pa_push_snapshot(s); END IF;
  IF expected IS DISTINCT FROM s.generation THEN RETURN NULL; END IF;
  IF s.generation IS NOT NULL THEN PERFORM pa_push_retire(s,false); END IF;
  INSERT INTO local_pilot_push_subscriptions(generation,previous_generation,household_id,member_id,account_id,
    installation_id,environment,topic,enabled_at,token_fingerprint,token_ciphertext)
    VALUES(fresh,expected,h,m,a,installation,env,app_topic,clock_timestamp(),fingerprint,ciphertext)
    RETURNING * INTO s;
  RETURN pa_push_snapshot(s);
EXCEPTION WHEN unique_violation THEN
  -- This block also rolls back retirement of the old address when a replacement conflicts.
  RETURN NULL;
END $$;

CREATE FUNCTION pa_push_revoke(h uuid,m uuid,a uuid,installation uuid,env text,app_topic text,expected uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s local_pilot_push_subscriptions;
BEGIN
  IF a IS NULL OR expected IS NULL OR pa_push_lock_account(h,m,a) IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM local_pilot_push_subscriptions WHERE
    (account_id,installation_id,environment,topic)=(a,installation,env,app_topic) AND is_current;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF s.disabled_at IS NOT NULL AND expected IN (s.generation,s.previous_generation) THEN RETURN pa_push_snapshot(s); END IF;
  IF s.generation<>expected OR s.disabled_at IS NOT NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('generation',pa_push_retire(s,true),'active',false);
END $$;

CREATE FUNCTION pa_push_account_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE s local_pilot_push_subscriptions;
BEGIN
  FOR s IN SELECT * FROM local_pilot_push_subscriptions
    WHERE account_id=OLD.account_id AND disabled_at IS NULL ORDER BY generation LOOP
    PERFORM pa_push_retire(s,true);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER pa_push_account_changed AFTER UPDATE OF status,credential_id ON local_pilot_accounts
  FOR EACH ROW WHEN (OLD.status='active' AND
    (NEW.status<>'active' OR OLD.credential_id IS DISTINCT FROM NEW.credential_id))
  EXECUTE FUNCTION pa_push_account_changed();
DO $restore_trigger$
BEGIN
  EXECUTE format('REVOKE TRIGGER ON local_pilot_accounts FROM %I',current_user);
END $restore_trigger$;

CREATE FUNCTION pa_push_review_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE a uuid;
BEGIN
  IF OLD.parse_outcome IS NOT NULL AND (NEW.status<>'confirmed' OR OLD.review_version<>NEW.review_version) THEN
    UPDATE local_pilot_jobs SET status='failed',reason='authority_changed'
      WHERE kind='report_review_push' AND household_id=OLD.household_id AND member_id=OLD.member_id
        AND source_id=OLD.id AND source_version=OLD.review_version AND status='queued';
  ELSIF OLD.parse_outcome IS NULL AND NEW.parse_outcome IS NOT NULL AND NEW.status='confirmed'
    AND NEW.review_version=OLD.review_version+1 AND current_setting('app.report_review_push_enqueue',true)='on' THEN
    a:=pa_push_lock_account(NEW.household_id,NEW.member_id,NULL);
    IF a IS NOT NULL AND NEW.review_expires_at>clock_timestamp() THEN
      INSERT INTO local_pilot_jobs(household_id,member_id,kind,source_id,source_version,target_id,idempotency_key,input_fingerprint)
        SELECT NEW.household_id,NEW.member_id,'report_review_push',NEW.id,NEW.review_version,s.generation,gen_random_uuid(),
          sha256(convert_to(concat_ws('|','report_review_push',NEW.id::text,NEW.review_version::text,s.generation::text),'UTF8'))
          FROM local_pilot_push_subscriptions s WHERE s.account_id=a AND s.disabled_at IS NULL
        ON CONFLICT (household_id,member_id,source_id,source_version,target_id) WHERE kind='report_review_push' DO NOTHING;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER pa_push_review_changed AFTER UPDATE OF parse_outcome,review_version,status ON local_pilot_report_uploads
  FOR EACH ROW EXECUTE FUNCTION pa_push_review_changed();

DO $access$
DECLARE item record; scope text := $predicate$session_user=current_user AND household_id::text=current_setting('app.push_household',true)
    AND member_id::text=current_setting('app.push_member',true)$predicate$;
BEGIN
  IF EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x
    WHERE c.oid='local_pilot_push_subscriptions'::regclass AND x.grantee<>c.relowner) THEN RAISE insufficient_privilege; END IF;
  ALTER TABLE local_pilot_push_subscriptions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE local_pilot_push_subscriptions FORCE ROW LEVEL SECURITY;
  EXECUTE format('CREATE POLICY pa_push_owner ON local_pilot_push_subscriptions TO %I USING(true) WITH CHECK(true)',current_user);
  EXECUTE format('CREATE POLICY pa_push_account_read ON local_pilot_accounts FOR SELECT TO %I USING(%s)',current_user,scope);
  EXECUTE format('CREATE POLICY pa_push_account_lock ON local_pilot_accounts FOR UPDATE TO %I USING(%s) WITH CHECK(false)',current_user,scope);
  FOR item IN SELECT oid::regprocedure fn,proacl,proowner FROM pg_proc WHERE pronamespace=current_schema()::regnamespace
    AND starts_with(proname,'pa_push_') LOOP
    IF EXISTS (SELECT FROM aclexplode(item.proacl) WHERE grantee NOT IN (0,item.proowner)) THEN RAISE insufficient_privilege; END IF;
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',item.fn,current_schema());
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',item.fn);
  END LOOP;
END $access$;

-- F9 sending is a separate implementation. Even an explicit call by the existing
-- worker role cannot take a lease on a pending notification in this schema.
DO $claim$
DECLARE routine regprocedure:='pa_job_claim(text[],integer,integer)'::regprocedure;
  definition text:=pg_get_functiondef(routine);
  before_text text:=$old$WHERE kind=ANY(kinds) AND status='queued'$old$;
  after_text text:=$new$WHERE kind=ANY(kinds) AND kind<>'report_review_push' AND status='queued'$new$;
BEGIN
  IF strpos(definition,before_text)=0 THEN RAISE object_not_in_prerequisite_state; END IF;
  EXECUTE replace(definition,before_text,after_text);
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
  IF strpos(definition,'SELECT count(*) = 33')=0 OR strpos(definition,old_gate)=0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract'; END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 33','SELECT count(*) = 34'),old_gate,new_gate);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END $purge$;

COMMIT;
