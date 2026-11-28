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
         '0028_local_pilot_report_source_locations.up.sql',
         '0029_local_pilot_report_object_writes.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report source migration requires exact prior schema';
  END IF;
END;
$preflight$;


LOCK TABLE local_pilot_asq3_reports,local_pilot_report_blob_sources,local_pilot_report_object_writes,local_pilot_report_object_cleanup,local_pilot_report_object_fence IN ACCESS EXCLUSIVE MODE;
-- SET NOT NULL scans the physical table, independently of row visibility.
DO $check$
BEGIN
  IF (SELECT count(*) FROM local_pilot_report_object_fence WHERE singleton) <> 1
    OR EXISTS (SELECT 1 FROM local_pilot_report_object_writes WHERE state <> 'reconciled')
    OR EXISTS (SELECT 1 FROM local_pilot_report_object_cleanup WHERE completed_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='restore and reconcile report objects before downgrade';
  END IF;
END;
$check$;
ALTER TABLE local_pilot_asq3_reports ALTER COLUMN source_ciphertext SET NOT NULL;

DROP TRIGGER report_object_supersede_intents ON local_pilot_asq3_reports;
DROP TRIGGER report_object_mutation_before ON local_pilot_asq3_reports;
DROP TRIGGER report_object_mutation_after ON local_pilot_asq3_reports;
DROP TRIGGER report_object_location_guard ON local_pilot_report_blob_sources;
DROP TRIGGER report_object_location_release ON local_pilot_report_blob_sources;
DROP TRIGGER report_object_cleanup_guard ON local_pilot_report_object_cleanup;
DROP TRIGGER report_object_intent_guard ON local_pilot_report_object_writes;
DROP FUNCTION pa_local_pilot_restore_report_object(uuid,uuid,integer,integer,uuid,text,bytea);
DROP FUNCTION pa_local_pilot_report_object_mutation();
DROP FUNCTION pa_local_pilot_report_object_location_guard();
DROP FUNCTION pa_local_pilot_report_object_intent_guard();
DROP FUNCTION pa_local_pilot_report_object_cleanup_guard();
DROP FUNCTION pa_local_pilot_fence_report_objects();
DROP POLICY report_object_private ON local_pilot_report_blob_sources;
DROP POLICY report_object_restore_select ON local_pilot_asq3_reports;
DROP POLICY report_object_restore_update ON local_pilot_asq3_reports;
DROP POLICY report_object_plan_read ON local_pilot_households;
DROP TABLE local_pilot_report_object_writes,local_pilot_report_object_cleanup,local_pilot_report_object_fence;
DO $restore$
DECLARE
  definition text := pg_get_functiondef('pa_local_pilot_asq3_report_transition_guard()'::regprocedure);
  added text := format($s$  IF current_user = %1$L AND session_user = %1$L AND OLD.id::text = current_setting('app.report_object_restore_id',true)
     AND (to_jsonb(OLD) - 'source_ciphertext') = (to_jsonb(NEW) - 'source_ciphertext') THEN
    RETURN NEW;
  END IF;
$s$,current_user);
  s text := current_schema();
  runtime_name text := current_setting('app.local_pilot_runtime_role');
BEGIN
  IF strpos(definition,added) = 0 THEN RAISE EXCEPTION 'unexpected report transition'; END IF;
  EXECUTE replace(definition,added,'');
  EXECUTE format($ddl$
    CREATE OR REPLACE FUNCTION %1$I.pa_local_pilot_resolve_report_source(
      p_report_id uuid, p_document_type text, p_report_version integer
    ) RETURNS TABLE (
      source_kind text, source_generation integer, source_ciphertext bytea,
      backend_id text, namespace_id uuid, object_key uuid, object_version text,
      object_format text, ciphertext_byte_length integer, ciphertext_sha256 text
    ) LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog
    AS $fn$
      SELECT CASE WHEN location.report_id IS NULL THEN 'postgres'::text ELSE 'blob'::text END,
             coalesce(location.source_generation, 0),
             CASE WHEN location.report_id IS NULL THEN report.source_ciphertext END,
             location.backend_id, location.namespace_id, location.object_key, location.object_version,
             location.object_format, location.ciphertext_byte_length, location.ciphertext_sha256
      FROM %1$I.local_pilot_asq3_reports AS report
      JOIN %1$I.local_pilot_households AS household ON household.id = report.household_id
      JOIN %1$I.local_pilot_members AS member ON member.household_id = household.id
      LEFT JOIN %1$I.local_pilot_report_blob_sources AS location
        ON location.household_id = report.household_id AND location.report_id = report.id
      WHERE session_user = %2$L AND pg_catalog.current_setting('role') = 'none'
        AND report.id = p_report_id AND report.document_type = p_document_type
        AND report.version = p_report_version
        AND household.id::text = pg_catalog.current_setting('app.household_id', true)
        AND member.id::text = pg_catalog.current_setting('app.member_id', true)
        AND household.status = 'active' AND household.stop_use_epoch = 0
        AND member.status = 'active' AND member.revoked_at IS NULL
        AND member.role IN ('primary_guardian', 'co_guardian')
        AND (location.report_id IS NULL OR (
          location.document_type = report.document_type
          AND location.source_fingerprint = report.source_fingerprint
          AND location.source_byte_size = report.source_byte_size
          AND location.ciphertext_byte_length = pg_catalog.octet_length(report.source_ciphertext)
          AND location.ciphertext_sha256 = pg_catalog.encode(pg_catalog.sha256(report.source_ciphertext), 'hex')
        ))
    $fn$
  $ddl$, s, runtime_name);
END;
$restore$;

CREATE TRIGGER local_pilot_registered_report_source_guard
BEFORE UPDATE OF source_media_type, source_byte_size, source_fingerprint, source_ciphertext
ON local_pilot_asq3_reports FOR EACH ROW
WHEN (OLD.source_media_type IS DISTINCT FROM NEW.source_media_type
   OR OLD.source_byte_size IS DISTINCT FROM NEW.source_byte_size
   OR OLD.source_fingerprint IS DISTINCT FROM NEW.source_fingerprint
   OR OLD.source_ciphertext IS DISTINCT FROM NEW.source_ciphertext)
EXECUTE FUNCTION pa_local_pilot_guard_registered_report_source();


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
    ($frag$SELECT count(*) = 29$frag$, $frag$SELECT count(*) = 28$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0028_local_pilot_report_source_locations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0029_local_pilot_report_object_writes.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0028_local_pilot_report_source_locations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
    ,($frag$PERFORM %1$I.pa_local_pilot_fence_report_objects();
        UPDATE %1$I.local_pilot_report_object_writes SET state='abandoned'
        WHERE household_id=p_household_id AND state IN ('planned','verified');
        DELETE FROM %1$I.local_pilot_asq3_reports AS asq3_report
        WHERE asq3_report.household_id = p_household_id;$frag$, $frag$DELETE FROM %1$I.local_pilot_asq3_reports AS asq3_report
        WHERE asq3_report.household_id = p_household_id;$frag$)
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
