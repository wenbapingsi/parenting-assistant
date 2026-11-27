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
         '0023_local_pilot_member_accounts.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='claim migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- Keep an issued code on its account. Account-row locking orders reissues and
-- withdrawals; deleting the account with a purge also destroys its claim.
ALTER TABLE local_pilot_accounts
  ADD COLUMN claim_digest bytea,
  ADD COLUMN claim_expires_at timestamptz,
  ADD COLUMN claim_generation bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT local_pilot_accounts_claim_check CHECK (
    claim_generation >= 0 AND (
      (claim_digest IS NULL AND claim_expires_at IS NULL) OR
      (status = 'pending' AND claim_generation > 0 AND claim_digest IS NOT NULL
       AND pg_catalog.octet_length(claim_digest) = 32 AND claim_expires_at IS NOT NULL
       AND pg_catalog.isfinite(claim_expires_at))
    )
  );
CREATE UNIQUE INDEX local_pilot_accounts_claim_digest_idx
  ON local_pilot_accounts (claim_digest) WHERE claim_digest IS NOT NULL;

CREATE FUNCTION pa_local_pilot_clear_account_claim()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $body$
BEGIN
  NEW.claim_digest := NULL;
  NEW.claim_expires_at := NULL;
  RETURN NEW;
END;
$body$;
GRANT TRIGGER ON TABLE local_pilot_accounts TO CURRENT_USER;
CREATE TRIGGER local_pilot_clear_account_claim BEFORE UPDATE OF status ON local_pilot_accounts
  FOR EACH ROW WHEN (NEW.status <> 'pending' AND OLD.claim_digest IS NOT NULL)
  EXECUTE FUNCTION pa_local_pilot_clear_account_claim();
REVOKE TRIGGER ON TABLE local_pilot_accounts FROM CURRENT_USER;

DO $issuer$
DECLARE
  s text := current_schema();
  issuer text := current_setting('app.local_pilot_issuer_role');
  owner_name text := current_user;
  scoped text := format(
    'session_user = %L AND status = ''pending''
     AND household_id::text = pg_catalog.current_setting(''app.household_id'', true)
     AND member_id::text = pg_catalog.current_setting(''app.member_id'', true)', issuer);
BEGIN
  EXECUTE format('GRANT UPDATE (claim_digest, claim_expires_at, claim_generation) ON local_pilot_accounts TO %I', owner_name);
  EXECUTE format('CREATE POLICY account_claim_read ON local_pilot_accounts FOR SELECT TO %I USING (%s)',owner_name,scoped);
  EXECUTE format('CREATE POLICY account_claim_update ON local_pilot_accounts FOR UPDATE TO %I USING (%s) WITH CHECK (%s)',owner_name,scoped,scoped);

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_manage_account_claim(
      p_household_id uuid, p_member_id uuid, p_action text, p_digest bytea)
    RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
    DECLARE
      previous_household text := current_setting('app.household_id', true);
      previous_member text := current_setting('app.member_id', true);
      bound_account uuid;
      expires_at timestamptz;
    BEGIN
      IF session_user <> %2$L OR current_setting('role') <> 'none' THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='direct issuer required';
      END IF;
      IF p_household_id IS NULL OR p_member_id IS NULL OR p_action IS NULL
        OR p_action NOT IN ('issue','revoke')
        OR (p_action = 'issue' AND (p_digest IS NULL OR octet_length(p_digest) <> 32))
        OR (p_action = 'revoke' AND p_digest IS NOT NULL) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='claim operation unavailable';
      END IF;
      PERFORM set_config('app.household_id', p_household_id::text, true);
      PERFORM set_config('app.member_id', p_member_id::text, true);
      -- Follow the same household -> member -> account order as governance.
      PERFORM 1 FROM %1$I.local_pilot_households
        WHERE id=p_household_id AND status='active' AND stop_use_epoch=0 FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='claim operation unavailable'; END IF;
      PERFORM 1 FROM %1$I.local_pilot_members
        WHERE household_id=p_household_id AND id=p_member_id AND status='active'
          AND revoked_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='claim operation unavailable'; END IF;
      SELECT account_id INTO bound_account FROM %1$I.local_pilot_accounts
        WHERE household_id=p_household_id AND member_id=p_member_id AND status='pending' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='claim operation unavailable'; END IF;
      IF p_action = 'issue' THEN
        expires_at := clock_timestamp() + interval '15 minutes';
        UPDATE %1$I.local_pilot_accounts
          SET claim_digest=p_digest, claim_expires_at=expires_at, claim_generation=claim_generation+1
          WHERE account_id=bound_account AND claim_digest IS DISTINCT FROM p_digest;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='claim operation unavailable'; END IF;
      ELSE
        UPDATE %1$I.local_pilot_accounts SET claim_digest=NULL, claim_expires_at=NULL
          WHERE account_id=bound_account;
      END IF;
      PERFORM set_config('app.household_id', coalesce(previous_household,''), true);
      PERFORM set_config('app.member_id', coalesce(previous_member,''), true);
      RETURN expires_at;
    END;
    $body$
  $ddl$,s,issuer);
  EXECUTE format('REVOKE ALL ON FUNCTION pa_local_pilot_manage_account_claim(uuid,uuid,text,bytea), pa_local_pilot_clear_account_claim() FROM PUBLIC, %I, %I, %I, %I',
    owner_name, issuer, current_setting('app.local_pilot_runtime_role'),current_setting('app.local_pilot_maintenance_role'));
  EXECUTE format('GRANT EXECUTE ON FUNCTION pa_local_pilot_manage_account_claim(uuid,uuid,text,bytea) TO %I',issuer);
END;
$issuer$;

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
    ($frag$SELECT count(*) = 23$frag$, $frag$SELECT count(*) = 24$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0023_local_pilot_member_accounts.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0023_local_pilot_member_accounts.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0024_local_pilot_account_claims.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := format(edit.before_text, current_schema());
    edit.after_text := format(edit.after_text, current_schema());
    IF strpos(definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor claim purge contract';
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
