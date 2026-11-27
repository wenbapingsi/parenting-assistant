BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR pg_catalog.current_setting('role') <> 'none'
    OR pg_catalog.current_schemas(false)::text[] IS DISTINCT FROM
       ARRAY[pg_catalog.current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = current_schema())
       IS DISTINCT FROM current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(name ORDER BY name) FROM schema_migrations)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql',
         '0003_local_pilot_purge_restore.up.sql',
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql',
         '0006_local_pilot_child_profile_lifecycle.up.sql',
         '0007_local_pilot_conversation_row_lock_privilege.up.sql',
         '0008_local_pilot_asq3_reports.up.sql',
         '0009_local_pilot_asq3_guided_workflow.up.sql',
         '0010_local_pilot_structured_document_kinds.up.sql',
         '0011_local_pilot_asq3_report_deletion.up.sql',
         '0012_local_pilot_child_toys_and_books.up.sql',
         '0013_local_pilot_child_resource_owner_privileges.up.sql',
         '0014_local_pilot_health_exam_deletion.up.sql',
         '0015_local_pilot_presentation_failure_code.up.sql',
         '0016_local_pilot_child_growth_journals.up.sql',
         '0017_local_pilot_structured_document_lineage.up.sql',
         '0018_local_pilot_review_work_items.up.sql',
         '0019_local_pilot_member_authority.up.sql',
         '0020_local_pilot_report_authority.up.sql',
         '0021_local_pilot_growth_authority.up.sql',
         '0022_local_pilot_member_governance.up.sql',
         '0023_local_pilot_member_accounts.up.sql',
         '0024_local_pilot_account_claims.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='passkey migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- One first credential per account. Independent opaque device-session digests
-- live with their account so disable and household purge cover every device.
ALTER TABLE local_pilot_accounts
  ADD COLUMN credential_id text,
  ADD COLUMN credential_key text,
  ADD COLUMN credential_counter bigint,
  ADD COLUMN recovery_digest bytea,
  ADD COLUMN device_sessions jsonb NOT NULL DEFAULT '{}',
  ADD CONSTRAINT local_pilot_accounts_web_passkey_check CHECK (
    jsonb_typeof(device_sessions) = 'object' AND (
      (credential_id IS NULL AND credential_key IS NULL AND credential_counter IS NULL
       AND recovery_digest IS NULL AND device_sessions = '{}') OR
      (status <> 'pending' AND credential_id IS NOT NULL AND length(credential_id)<=1366 AND credential_id ~ '^[A-Za-z0-9_-]+$'
       AND credential_key IS NOT NULL AND credential_key ~ '^[A-Za-z0-9_-]+$' AND length(credential_key) <= 8192
       AND credential_counter IS NOT NULL AND credential_counter BETWEEN 0 AND 4294967295
       AND recovery_digest IS NOT NULL AND octet_length(recovery_digest) = 32)
    )
  );
CREATE UNIQUE INDEX local_pilot_accounts_credential_idx ON local_pilot_accounts(credential_id)
  WHERE credential_id IS NOT NULL;
CREATE INDEX local_pilot_accounts_device_sessions_idx ON local_pilot_accounts USING gin(device_sessions);

DO $install$
DECLARE
  s text := current_schema();
  runtime_name text := current_setting('app.local_pilot_runtime_role');
  scoped text := format('session_user = %L AND account_id::text = current_setting(''app.web_account'', true)',runtime_name);
BEGIN
  EXECUTE format('GRANT UPDATE (credential_id,credential_key,credential_counter,recovery_digest,device_sessions) ON local_pilot_accounts TO %I',current_user);
  EXECUTE format($policy$CREATE POLICY account_web_read ON local_pilot_accounts FOR SELECT TO %I
    USING (%s OR (session_user = %L AND (encode(claim_digest,'hex') = current_setting('app.web_claim',true)
      OR credential_id = current_setting('app.web_credential',true)
      OR device_sessions ? current_setting('app.web_session',true))))$policy$,current_user,scoped,runtime_name);
  EXECUTE format('CREATE POLICY account_web_update ON local_pilot_accounts FOR UPDATE TO %I USING (%s) WITH CHECK (%s)',current_user,scoped,scoped);

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_web_passkey(action text, args jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
    DECLARE
      a %1$I.local_pilot_accounts%%ROWTYPE;
      claim text := args->>'claim';
      credential text := args->>'credentialId';
      sid text := args->>'session';
      exp timestamptz;
      next_counter bigint;
      devices jsonb;
      principal jsonb;
      result jsonb;
      old_account text := current_setting('app.web_account',true);
      old_claim text := current_setting('app.web_claim',true);
      old_credential text := current_setting('app.web_credential',true);
      old_session text := current_setting('app.web_session',true);
    BEGIN
      IF session_user <> %2$L OR current_setting('role') <> 'none' THEN
        RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='direct runtime required';
      END IF;
      -- Restore the caller's transaction scope after the operation.
      <<process>>
      BEGIN
      PERFORM set_config('app.web_account','',true), set_config('app.web_claim','',true),
              set_config('app.web_credential','',true), set_config('app.web_session','',true);
      CASE
        WHEN action IN ('claim','register') AND claim ~ '^[a-f0-9]{64}$' THEN
          PERFORM set_config('app.web_claim',claim,true);
          SELECT * INTO a FROM %1$I.local_pilot_accounts
            WHERE claim_digest=decode(claim,'hex') AND status='pending' AND claim_expires_at>clock_timestamp();
        WHEN action IN ('credential','login') AND length(credential)<=1366 AND credential ~ '^[A-Za-z0-9_-]+$' THEN
          PERFORM set_config('app.web_credential',credential,true);
          SELECT * INTO a FROM %1$I.local_pilot_accounts WHERE credential_id=credential AND status='active';
        WHEN action IN ('session','rotate','logout') AND sid ~ '^[a-f0-9]{64}$' THEN
          PERFORM set_config('app.web_session',sid,true);
          BEGIN
            SELECT * INTO STRICT a FROM %1$I.local_pilot_accounts WHERE device_sessions ? sid AND status='active';
          EXCEPTION WHEN no_data_found OR too_many_rows THEN EXIT process;
          END;
        ELSE EXIT process;
      END CASE;
      IF a.account_id IS NULL THEN EXIT process; END IF;
      principal := jsonb_build_object('accountId',a.account_id,'householdId',a.household_id,'memberId',a.member_id);
      IF action='claim' THEN result := principal; EXIT process; END IF;
      IF action='credential' THEN result := principal || jsonb_build_object('publicKey',a.credential_key,'counter',a.credential_counter); EXIT process; END IF;

      PERFORM set_config('app.web_account',a.account_id::text,true);
      IF action='session' THEN
        exp := (a.device_sessions->>sid)::timestamptz;
        IF exp>clock_timestamp() THEN result := principal || jsonb_build_object('expiresAt', exp); EXIT process; END IF;
        EXIT process;
      END IF;
      -- All mutations re-read the locked row. Thus parallel claim redemption,
      -- counter advances, rotation and logout observe the winner's update.
      SELECT * INTO a FROM %1$I.local_pilot_accounts WHERE account_id=a.account_id FOR UPDATE;
      IF NOT FOUND OR a.status='disabled' THEN EXIT process; END IF;
      IF action IN ('register','login') THEN
        exp := (args->>'expiresAt')::timestamptz;
        next_counter := (args->>'counter')::bigint;
        IF exp IS NULL OR exp<=clock_timestamp() OR exp>clock_timestamp()+interval '24 hours'
          OR sid IS NULL OR sid !~ '^[a-f0-9]{64}$' OR a.device_sessions ? sid
          OR next_counter IS NULL OR next_counter NOT BETWEEN 0 AND 4294967295 THEN EXIT process; END IF;
        -- Keep active devices bounded. At capacity a new sign-in displaces the
        -- oldest expiring session. Never rotate another device during a request.
        SELECT coalesce(jsonb_object_agg(key,value),'{}') || jsonb_build_object(sid,exp)
          INTO devices FROM (SELECT key,value FROM jsonb_each_text(a.device_sessions)
            WHERE value::timestamptz>clock_timestamp() ORDER BY value::timestamptz DESC,key LIMIT 31) kept;
        IF action='register' THEN
          IF a.status<>'pending' OR a.account_id::text IS DISTINCT FROM args->>'accountId'
            OR a.claim_digest IS DISTINCT FROM decode(claim,'hex') OR a.claim_expires_at<=clock_timestamp()
            OR credential IS NULL OR length(credential)>1366 OR credential !~ '^[A-Za-z0-9_-]+$'
            OR (args->>'publicKey') IS NULL OR (args->>'publicKey') !~ '^[A-Za-z0-9_-]+$'
            OR length(args->>'publicKey')>8192 OR (args->>'recovery') IS NULL
            OR (args->>'recovery') !~ '^[a-f0-9]{64}$' THEN EXIT process; END IF;
          UPDATE %1$I.local_pilot_accounts SET status='active', credential_id=credential,
            credential_key=args->>'publicKey', credential_counter=next_counter,
            recovery_digest=decode(args->>'recovery','hex'), device_sessions=devices WHERE account_id=a.account_id;
        ELSE
          IF a.status<>'active' OR a.credential_id IS DISTINCT FROM credential
            OR a.credential_counter IS DISTINCT FROM (args->>'previousCounter')::bigint
            OR (next_counter<=a.credential_counter AND NOT (next_counter=0 AND a.credential_counter=0))
            THEN EXIT process; END IF;
          UPDATE %1$I.local_pilot_accounts SET credential_counter=next_counter, device_sessions=devices
            WHERE account_id=a.account_id;
        END IF;
      ELSE
        IF a.status<>'active' OR NOT (a.device_sessions ? sid) THEN EXIT process; END IF;
        exp := (a.device_sessions->>sid)::timestamptz;
        IF exp<=clock_timestamp() THEN EXIT process; END IF;
        devices := a.device_sessions - sid;
        IF action='rotate' THEN
          IF (args->>'nextSession') IS NULL OR (args->>'nextSession') !~ '^[a-f0-9]{64}$'
            OR a.device_sessions ? (args->>'nextSession') THEN EXIT process; END IF;
          devices := devices || jsonb_build_object(args->>'nextSession',exp);
        END IF;
        UPDATE %1$I.local_pilot_accounts SET device_sessions=devices WHERE account_id=a.account_id;
      END IF;
      result := principal || jsonb_build_object('expiresAt',exp); EXIT process;
      END process;
      PERFORM set_config('app.web_account',coalesce(old_account,''),true),
              set_config('app.web_claim',coalesce(old_claim,''),true),
              set_config('app.web_credential',coalesce(old_credential,''),true),
              set_config('app.web_session',coalesce(old_session,''),true);
      RETURN result;
    EXCEPTION WHEN unique_violation OR invalid_text_representation OR numeric_value_out_of_range
      OR invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
    END;
    $body$
  $ddl$,s,runtime_name);
  EXECUTE format('REVOKE ALL ON FUNCTION pa_local_pilot_web_passkey(text,jsonb) FROM PUBLIC,%I,%I,%I,%I',current_user,runtime_name,current_setting('app.local_pilot_issuer_role'),current_setting('app.local_pilot_maintenance_role'));
  EXECUTE format('GRANT EXECUTE ON FUNCTION pa_local_pilot_web_passkey(text,jsonb) TO %I',runtime_name);
END;
$install$;

-- Bind the purge receipt to the exact installed migration ledger.
DO $purge_ledger$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  edit record;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', routine, current_user);
  definition := pg_get_functiondef(routine);
  FOR edit IN SELECT * FROM (VALUES
    ($frag$SELECT count(*) = 24$frag$, $frag$SELECT count(*) = 25$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0024_local_pilot_account_claims.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0024_local_pilot_account_claims.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0025_local_pilot_web_passkeys.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := format(edit.before_text, current_schema());
    edit.after_text := format(edit.after_text, current_schema());
    IF strpos(definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor passkey purge contract';
    END IF;
    definition := replace(definition, edit.before_text, edit.after_text);
  END LOOP;
  EXECUTE definition;
  IF NOT had_execute THEN
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I', routine, current_user);
  END IF;
END;
$purge_ledger$;

COMMIT;
