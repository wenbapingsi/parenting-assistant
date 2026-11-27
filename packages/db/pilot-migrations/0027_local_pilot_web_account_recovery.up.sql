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
         '0024_local_pilot_account_claims.up.sql',
         '0025_local_pilot_web_passkeys.up.sql',
         '0026_local_pilot_admin_conversation_review.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='web recovery migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- Reuse the digest issued by 0025. Account-bound state is removed by the
-- existing household purge. The timestamp also protects post-recovery rollback.
ALTER TABLE local_pilot_accounts ADD COLUMN passkey_recovered_at timestamptz;
CREATE UNIQUE INDEX local_pilot_accounts_recovery_digest_idx ON local_pilot_accounts(recovery_digest)
  WHERE recovery_digest IS NOT NULL;

DO $install$
DECLARE
  s text := current_schema();
  runtime_name text := current_setting('app.local_pilot_runtime_role');
BEGIN
  EXECUTE format('GRANT UPDATE(passkey_recovered_at) ON local_pilot_accounts TO %I', current_user);
  EXECUTE format($policy$CREATE POLICY account_recovery_read ON local_pilot_accounts FOR SELECT TO %I
    USING (session_user = %L AND encode(recovery_digest, 'hex') = current_setting('app.web_recovery',true))$policy$,current_user,runtime_name);

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_web_recovery(action text, args jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
    DECLARE
      a %1$I.local_pilot_accounts%%ROWTYPE;
      old_digest text;
      new_digest text := args->>'recovery';
      credential text := args->>'credentialId';
      public_key text := args->>'publicKey';
      sid text := args->>'session';
      counter_value bigint;
      expires_at timestamptz;
      recovery_deadline timestamptz;
      now_at_lock timestamptz;
      principal jsonb;
      result jsonb;
      old_account_scope text := current_setting('app.web_account',true);
      old_session_scope text := current_setting('app.web_session',true);
      old_recovery_scope text := current_setting('app.web_recovery',true);
    BEGIN
      IF session_user <> %2$L OR current_setting('role') <> 'none' THEN
        RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='direct runtime required';
      END IF;
      IF action IN ('recovery','recover') THEN
        old_digest := CASE action WHEN 'recovery' THEN new_digest ELSE args->>'previousRecovery' END;
        IF old_digest IS NULL OR old_digest !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
        PERFORM set_config('app.web_recovery',old_digest,true);
        SELECT * INTO STRICT a FROM %1$I.local_pilot_accounts
          WHERE recovery_digest=decode(old_digest,'hex') AND status='active';
      ELSIF action IN ('replacement','replaceRecovery') THEN
        IF sid IS NULL OR sid !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
        PERFORM set_config('app.web_session',sid,true);
        SELECT * INTO STRICT a FROM %1$I.local_pilot_accounts
          WHERE device_sessions ? sid AND (device_sessions->>sid)::timestamptz>clock_timestamp() AND status='active';
      ELSE RETURN NULL;
      END IF;

      principal := jsonb_build_object('accountId',a.account_id,'householdId',a.household_id,'memberId',a.member_id);
      <<rebind>>
      BEGIN
        IF action='recovery' THEN result:=principal; EXIT rebind; END IF;
        IF action='replacement' THEN
          result:=principal || jsonb_build_object('credentialId',a.credential_id,'publicKey',a.credential_key,
                                                  'counter',a.credential_counter,'generation',a.auth_version);
          EXIT rebind;
        END IF;
        IF a.account_id::text IS DISTINCT FROM args->>'accountId'
          OR credential IS NULL OR length(credential)>1366 OR credential !~ '^[A-Za-z0-9_-]+$'
          OR public_key IS NULL OR length(public_key)>8192 OR public_key !~ '^[A-Za-z0-9_-]+$'
          OR new_digest IS NULL OR new_digest !~ '^[a-f0-9]{64}$'
          OR sid IS NULL OR sid !~ '^[a-f0-9]{64}$' THEN EXIT rebind; END IF;
        counter_value := (args->>'counter')::bigint;
        recovery_deadline := (args->>'recoveryExpiresAt')::timestamptz;
        IF counter_value IS NULL OR counter_value NOT BETWEEN 0 AND 4294967295 OR recovery_deadline IS NULL
          THEN EXIT rebind; END IF;

        -- Member revocation, household stop, sign-in, and recovery lock this same account.
        PERFORM set_config('app.web_account',a.account_id::text,true);
        SELECT * INTO a FROM %1$I.local_pilot_accounts WHERE account_id=a.account_id FOR UPDATE;
        now_at_lock := clock_timestamp();
        IF NOT FOUND OR a.status<>'active' OR a.recovery_digest=decode(new_digest,'hex')
          OR recovery_deadline <= now_at_lock OR recovery_deadline > now_at_lock+interval '2 minutes'
          THEN EXIT rebind; END IF;
        IF action='recover' THEN
          expires_at := (args->>'expiresAt')::timestamptz;
          IF a.recovery_digest IS DISTINCT FROM decode(old_digest,'hex')
            OR credential=a.credential_id OR public_key=a.credential_key OR a.device_sessions ? sid
            OR expires_at IS NULL OR expires_at <= now_at_lock OR expires_at > now_at_lock+interval '24 hours'
            THEN EXIT rebind; END IF;
          UPDATE %1$I.local_pilot_accounts
             SET credential_id=credential, credential_key=public_key, credential_counter=counter_value,
                 recovery_digest=decode(new_digest,'hex'), device_sessions=jsonb_build_object(sid,expires_at),
                 passkey_recovered_at=now_at_lock, auth_version=auth_version+1
           WHERE account_id=a.account_id;
          IF FOUND THEN result:=principal || jsonb_build_object('expiresAt',expires_at); END IF;
        ELSE
          -- The API verifies a fresh purpose-bound assertion for this session. A
          -- concurrent recovery or replacement must invalidate even zero-counter keys.
          IF NOT (a.device_sessions ? sid) OR (a.device_sessions->>sid)::timestamptz <= now_at_lock
            OR credential IS DISTINCT FROM a.credential_id OR public_key IS DISTINCT FROM a.credential_key
            OR a.auth_version IS DISTINCT FROM (args->>'generation')::integer
            OR a.credential_counter IS DISTINCT FROM (args->>'previousCounter')::bigint
            OR (counter_value <= a.credential_counter AND NOT (counter_value=0 AND a.credential_counter=0))
            THEN EXIT rebind; END IF;
          UPDATE %1$I.local_pilot_accounts SET credential_counter=counter_value, recovery_digest=decode(new_digest,'hex'),
                 passkey_recovered_at=now_at_lock, auth_version=auth_version+1 WHERE account_id=a.account_id;
          IF FOUND THEN result:=principal; END IF;
        END IF;
      END rebind;
      PERFORM set_config('app.web_account',coalesce(old_account_scope,''),true),
              set_config('app.web_session',coalesce(old_session_scope,''),true),
              set_config('app.web_recovery',coalesce(old_recovery_scope,''),true);
      RETURN result;
    EXCEPTION WHEN no_data_found OR too_many_rows OR unique_violation OR invalid_text_representation OR numeric_value_out_of_range
      OR invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
    END;
    $body$
  $ddl$,s,runtime_name);
  EXECUTE format('REVOKE ALL ON FUNCTION pa_local_pilot_web_recovery(text,jsonb) FROM PUBLIC,%I',current_user);
  EXECUTE format('GRANT EXECUTE ON FUNCTION pa_local_pilot_web_recovery(text,jsonb) TO %I',runtime_name);
END;
$install$;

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
    ($frag$SELECT count(*) = 26$frag$, $frag$SELECT count(*) = 27$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0026_local_pilot_admin_conversation_review.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0026_local_pilot_admin_conversation_review.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0027_local_pilot_web_account_recovery.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := format(edit.before_text, current_schema());
    edit.after_text := format(edit.after_text, current_schema());
    IF strpos(definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor recovery purge contract';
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
