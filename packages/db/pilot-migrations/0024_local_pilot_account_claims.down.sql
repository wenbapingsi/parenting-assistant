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
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='claim migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- Even a withdrawn/expired code has issuance history that an older schema
-- cannot represent. An empty ledger of claims is the only lossless downgrade.
LOCK TABLE local_pilot_accounts IN ACCESS EXCLUSIVE MODE;
ALTER TABLE local_pilot_accounts NO FORCE ROW LEVEL SECURITY;
DO $claim_history$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_accounts WHERE claim_generation <> 0) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='existing claim history must be preserved';
  END IF;
END;
$claim_history$;
ALTER TABLE local_pilot_accounts FORCE ROW LEVEL SECURITY;

DROP TRIGGER local_pilot_clear_account_claim ON local_pilot_accounts;
DROP FUNCTION pa_local_pilot_clear_account_claim();
DROP FUNCTION pa_local_pilot_manage_account_claim(uuid,uuid,text,bytea);
DROP POLICY account_claim_update ON local_pilot_accounts;
DROP POLICY account_claim_read ON local_pilot_accounts;
DROP INDEX local_pilot_accounts_claim_digest_idx;
ALTER TABLE local_pilot_accounts DROP CONSTRAINT local_pilot_accounts_claim_check,
  DROP COLUMN claim_digest, DROP COLUMN claim_expires_at, DROP COLUMN claim_generation;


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
    ($frag$SELECT count(*) = 24$frag$, $frag$SELECT count(*) = 23$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0023_local_pilot_member_accounts.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0024_local_pilot_account_claims.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0023_local_pilot_member_accounts.up.sql'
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
