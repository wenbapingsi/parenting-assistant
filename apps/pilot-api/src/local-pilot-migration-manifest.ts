// Reviewed ordered names shared by bootstrap, incremental upgrades and offline recovery.
// The checksummed receipt is validated against this manifest separately.
export const LOCAL_PILOT_MIGRATION_NAMES = Object.freeze([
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
  '0029_local_pilot_report_object_writes.up.sql',
  '0030_local_pilot_knowledge_catalog.up.sql',
  '0031_local_pilot_background_jobs.up.sql',
  '0032_local_pilot_report_uploads.up.sql',
  '0033_local_pilot_report_review.up.sql',
  '0034_local_pilot_push_subscriptions.up.sql',
  '0035_local_pilot_push_dispatch.up.sql',
  '0036_local_pilot_web_rate_limit.up.sql',
] as const);

type MigrationTuple<Names extends readonly string[], Entry> = {
  readonly [Index in keyof Names]: Entry;
};

export type LocalPilotMigrationTuple<Entry> = MigrationTuple<
  typeof LOCAL_PILOT_MIGRATION_NAMES,
  Entry
>;
