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
         '0026_local_pilot_admin_conversation_review.up.sql',
         '0027_local_pilot_web_account_recovery.up.sql',
         '0028_local_pilot_report_source_locations.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report source migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- Acquire locks in the same order as report updates and hold them until
-- commit. Never remove the only authoritative locator for a retained object.
LOCK TABLE local_pilot_asq3_reports, local_pilot_report_blob_sources IN ACCESS EXCLUSIVE MODE;
-- The owner must see every registration even if a read policy has drifted.
-- Aborting the transaction restores FORCE, along with all other preconditions.
ALTER TABLE local_pilot_report_blob_sources NO FORCE ROW LEVEL SECURITY;
DO $remove$
BEGIN
  IF EXISTS (SELECT 1 FROM local_pilot_report_blob_sources) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='restore registered report sources before rollback';
  END IF;

  -- Restore the exact body installed by 0020. CREATE OR REPLACE retains its
  -- owner, grants and OID for callers that already depend on it.
  EXECUTE format($ddl$
    CREATE OR REPLACE FUNCTION %1$I.pa_local_pilot_read_report_source(p_report_id uuid, p_document_type text)
    RETURNS bytea LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog
    AS $fn$
      SELECT report.source_ciphertext
      FROM %1$I.local_pilot_asq3_reports AS report
      JOIN %1$I.local_pilot_households AS household ON household.id = report.household_id
      JOIN %1$I.local_pilot_members AS member ON member.household_id = household.id
      WHERE session_user = %2$L
        AND report.id = p_report_id AND report.document_type = p_document_type
        AND household.id::text = pg_catalog.current_setting('app.household_id', true)
        AND member.id::text = pg_catalog.current_setting('app.member_id', true)
        AND household.status = 'active' AND household.stop_use_epoch = 0
        AND member.status = 'active' AND member.revoked_at IS NULL
        AND member.role IN ('primary_guardian', 'co_guardian')
    $fn$
  $ddl$, current_schema(), current_setting('app.local_pilot_runtime_role'));
END;
$remove$;
DROP TRIGGER local_pilot_registered_report_source_guard ON local_pilot_asq3_reports;
DROP FUNCTION pa_local_pilot_guard_registered_report_source();
DROP FUNCTION pa_local_pilot_resolve_report_source(uuid,text,integer);
DROP TABLE local_pilot_report_blob_sources;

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
    ($frag$SELECT count(*) = 28$frag$, $frag$SELECT count(*) = 27$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0027_local_pilot_web_account_recovery.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0028_local_pilot_report_source_locations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0027_local_pilot_web_account_recovery.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := format(edit.before_text, current_schema());
    edit.after_text := format(edit.after_text, current_schema());
    IF strpos(definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor report source purge contract';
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
