import { WORKER_ROLE_CTES } from './local-pilot-worker-catalog.js';
import {
  PRIVATE_REVIEW_COLUMNS,
  PRIVATE_REVIEW_CONSTRAINTS,
  PRIVATE_REVIEW_INDEXES,
} from './local-pilot-private-review-catalog.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { QueryResult, QueryResultRow } from 'pg';

import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  ACCOUNT_COLUMNS,
  ACCOUNT_CONSTRAINTS,
  ACCOUNT_INDEXES,
  ACCOUNT_POLICIES,
  ACCOUNT_TRIGGERS,
  CLAIM_CONSTRAINTS,
  CLAIM_INDEXES,
  CLAIM_POLICIES,
  CLAIM_COLUMNS,
  CLAIM_TRIGGERS,
  RECOVERY_COLUMNS,
  WEB_COLUMNS,
  WEB_CONSTRAINTS,
  RECOVERY_INDEXES,
  WEB_INDEXES,
  RECOVERY_POLICIES,
  WEB_POLICIES,
} from './local-pilot-account-catalog.js';
import {
  JOB_CATALOG_CTES,
  JOB_CATALOG_SHA256,
  REPORT_UPLOAD_CATALOG_SHA256,
  REPORT_REVIEW_CATALOG_SHA256,
  PUSH_CATALOG_SHA256,
  KNOWLEDGE_CATALOG_CTES,
  KNOWLEDGE_CATALOG_SHA256,
  REPORT_OBJECT_CATALOG_CTES,
  REPORT_OBJECT_CATALOG_SHA256,
  REVIEW_REPORT_OBJECT_CATALOG_SHA256,
} from './local-pilot-report-object-catalog.js';
import {
  REPORT_SOURCE_COLUMNS,
  REPORT_SOURCE_CONSTRAINTS,
  REPORT_SOURCE_INDEXES,
} from './local-pilot-report-source-catalog.js';
import type {
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionOptions,
  PrincipalTransactionPort,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import {
  applySqlMigrations,
  type MigrationClient,
  type MigrationConnectionProvider,
} from './sql-migrations.js';

const COORDINATE_KEYS = ['issuerRole', 'maintenanceRole', 'runtimeRole', 'schemaName'] as const;
const PROVISIONING_DESCRIPTOR_KEYS = ['householdId', 'husbandMemberId', 'wifeMemberId'] as const;
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const PILOT_MIGRATION_DIRECTORY = fileURLToPath(new URL('../pilot-migrations/', import.meta.url));
const PILOT_CONTRACT_MIGRATIONS = Object.freeze([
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
] as const);
const UNSAFE_CONNECTION = new Error('Local pilot database connection is unsafe');
const PROVISIONING_LOCK = 'parenting-assistant.local-pilot-provisioning.v1';
const ONE_SHOT_PROVISIONING_CONNECTION = new Error(
  'Local pilot provisioning connection is one-shot',
);

const PROFILE_EXPECTED_COLUMNS = Object.freeze([
  ['local_pilot_child_profile_revisions', '1', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_child_profile_revisions', '2', 'version', 'integer', 'true', null, '', ''],
  ['local_pilot_child_profile_revisions', '3', 'status', 'text', 'true', null, '', ''],
  ['local_pilot_child_profile_revisions', '4', 'profile_ciphertext', 'bytea', 'true', null, '', ''],
  [
    'local_pilot_child_profile_revisions',
    '5',
    'created_by_member_id',
    'uuid',
    'true',
    null,
    '',
    '',
  ],
  [
    'local_pilot_child_profile_revisions',
    '6',
    'confirmed_by_member_id',
    'uuid',
    'false',
    null,
    '',
    '',
  ],
  [
    'local_pilot_child_profile_revisions',
    '7',
    'created_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  [
    'local_pilot_child_profile_revisions',
    '8',
    'updated_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  [
    'local_pilot_child_profile_revisions',
    '9',
    'confirmed_at',
    'timestamp with time zone',
    'false',
    null,
    '',
    '',
  ],
  ['local_pilot_deletion_requests', '1', 'request_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_deletion_requests', '2', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_deletion_requests', '3', 'requested_by_member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_deletion_requests', '4', 'status', 'text', 'true', null, '', ''],
  ['local_pilot_deletion_requests', '5', 'stop_use_epoch', 'bigint', 'true', null, '', ''],
  [
    'local_pilot_deletion_requests',
    '6',
    'stopped_at',
    'timestamp with time zone',
    'true',
    null,
    '',
    '',
  ],
  ['local_pilot_households', '1', 'id', 'uuid', 'true', null, '', ''],
  ['local_pilot_households', '2', 'status', 'text', 'true', "'active'::text", '', ''],
  ['local_pilot_households', '3', 'stop_use_epoch', 'bigint', 'true', '0', '', ''],
  [
    'local_pilot_households',
    '4',
    'created_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  [
    'local_pilot_households',
    '5',
    'updated_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  ['local_pilot_login_proofs', '1', 'jti_fingerprint', 'text', 'true', null, '', ''],
  ['local_pilot_login_proofs', '2', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_login_proofs', '3', 'member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_login_proofs', '4', 'member_version', 'integer', 'true', null, '', ''],
  ['local_pilot_login_proofs', '5', 'purpose', 'text', 'true', null, '', ''],
  ['local_pilot_login_proofs', '6', 'audience', 'text', 'true', null, '', ''],
  ['local_pilot_login_proofs', '7', 'issued_at', 'timestamp with time zone', 'true', null, '', ''],
  ['local_pilot_login_proofs', '8', 'not_before', 'timestamp with time zone', 'true', null, '', ''],
  ['local_pilot_login_proofs', '9', 'expires_at', 'timestamp with time zone', 'true', null, '', ''],
  [
    'local_pilot_login_proofs',
    '10',
    'consumed_at',
    'timestamp with time zone',
    'false',
    null,
    '',
    '',
  ],
  [
    'local_pilot_login_proofs',
    '11',
    'persisted_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  ['local_pilot_members', '1', 'id', 'uuid', 'true', null, '', ''],
  ['local_pilot_members', '2', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_members', '3', 'relationship', 'text', 'true', null, '', ''],
  ['local_pilot_members', '4', 'status', 'text', 'true', "'active'::text", '', ''],
  ['local_pilot_members', '5', 'version', 'integer', 'true', '1', '', ''],
  ['local_pilot_members', '6', 'revoked_at', 'timestamp with time zone', 'false', null, '', ''],
  [
    'local_pilot_members',
    '7',
    'created_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  [
    'local_pilot_members',
    '8',
    'updated_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  ['local_pilot_purge_receipts', '1', 'purge_request_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_purge_receipts', '2', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_purge_receipts', '3', 'deletion_request_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_purge_receipts', '4', 'requested_by_member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_purge_receipts', '5', 'stop_use_epoch', 'bigint', 'true', null, '', ''],
  ['local_pilot_purge_receipts', '6', 'purge_epoch', 'bigint', 'true', null, '', ''],
  ['local_pilot_purge_receipts', '7', 'watermark_sequence', 'bigint', 'true', null, '', ''],
  ['local_pilot_purge_receipts', '8', 'status', 'text', 'true', null, '', ''],
  [
    'local_pilot_purge_receipts',
    '9',
    'stopped_at',
    'timestamp with time zone',
    'true',
    null,
    '',
    '',
  ],
  [
    'local_pilot_purge_receipts',
    '10',
    'purged_at',
    'timestamp with time zone',
    'true',
    null,
    '',
    '',
  ],
  ['local_pilot_turns', '1', 'id', 'uuid', 'true', null, '', ''],
  ['local_pilot_turns', '2', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_turns', '3', 'member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_turns', '4', 'visibility', 'text', 'true', "'member_private'::text", '', ''],
  ['local_pilot_turns', '5', 'request_fingerprint', 'text', 'true', null, '', ''],
  ['local_pilot_turns', '6', 'request_ciphertext', 'bytea', 'true', null, '', ''],
  ['local_pilot_turns', '7', 'reply_ciphertext', 'bytea', 'true', null, '', ''],
  [
    'local_pilot_turns',
    '8',
    'created_at',
    'timestamp with time zone',
    'true',
    'statement_timestamp()',
    '',
    '',
  ],
  ['schema_migrations', '1', 'name', 'text', 'true', null, '', ''],
  ['schema_migrations', '2', 'checksum', 'text', 'true', null, '', ''],
  [
    'schema_migrations',
    '3',
    'applied_at',
    'timestamp with time zone',
    'true',
    'clock_timestamp()',
    '',
    '',
  ],
] as const);

const PROFILE_EXPECTED_CONSTRAINTS = Object.freeze([
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_ciphertext_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (octet_length(profile_ciphertext) >= 1 AND octet_length(profile_ciphertext) <= 16384)',
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_confirmation_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = 'confirmed'::text AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL OR (status = ANY (ARRAY['draft'::text, 'superseded'::text])) AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL)",
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_confirmer_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, confirmed_by_member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_creator_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, created_by_member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_household_id_fkey',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (household_id, version)',
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_status_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = ANY (ARRAY['draft'::text, 'confirmed'::text, 'superseded'::text]))",
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_time_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (created_at <= updated_at AND (confirmed_at IS NULL OR created_at <= confirmed_at AND confirmed_at <= updated_at))',
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_version_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (version >= 1 AND version <= 2147483647)',
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_actor_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, requested_by_member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_epoch_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (stop_use_epoch >= 1 AND stop_use_epoch <= '9223372036854775807'::bigint)",
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_household_unique',
    'u',
    'false',
    'false',
    'true',
    'UNIQUE (household_id)',
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_id_uuidv7',
    'c',
    'false',
    'false',
    'true',
    "CHECK (SUBSTRING(request_id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(request_id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (request_id)',
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_status_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = 'stop_use_committed'::text)",
  ],
  [
    'local_pilot_households',
    'local_pilot_households_id_uuidv7',
    'c',
    'false',
    'false',
    'true',
    "CHECK (SUBSTRING(id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
  ],
  [
    'local_pilot_households',
    'local_pilot_households_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (id)',
  ],
  [
    'local_pilot_households',
    'local_pilot_households_status_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = ANY (ARRAY['active'::text, 'deleting'::text, 'deleted'::text]))",
  ],
  [
    'local_pilot_households',
    'local_pilot_households_stop_use_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = 'active'::text AND stop_use_epoch = 0 OR (status = ANY (ARRAY['deleting'::text, 'deleted'::text])) AND stop_use_epoch >= 1 AND stop_use_epoch <= '9223372036854775807'::bigint)",
  ],
  [
    'local_pilot_households',
    'local_pilot_households_time_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (created_at <= updated_at)',
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_audience_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (audience ~ '^https://127[.]0[.]0[.]1:[1-9][0-9]{0,4}$'::text AND \"substring\"(audience, '[0-9]+$'::text)::integer >= 1 AND \"substring\"(audience, '[0-9]+$'::text)::integer <= 65535)",
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_jti_fingerprint_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (jti_fingerprint ~ '^[a-f0-9]{64}$'::text)",
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_member_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_member_version_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (member_version > 0)',
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (jti_fingerprint)',
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_purpose_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (purpose = 'local_pilot_login'::text)",
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_time_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (issued_at <= not_before AND not_before < expires_at AND expires_at <= (issued_at + '00:15:00'::interval) AND (consumed_at IS NULL OR not_before <= consumed_at AND consumed_at < expires_at))",
  ],
  [
    'local_pilot_members',
    'local_pilot_members_household_id_fkey',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_household_id_unique',
    'u',
    'false',
    'false',
    'true',
    'UNIQUE (household_id, id)',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_household_relationship_unique',
    'u',
    'false',
    'false',
    'true',
    'UNIQUE (household_id, relationship)',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_id_uuidv7',
    'c',
    'false',
    'false',
    'true',
    "CHECK (SUBSTRING(id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
  ],
  [
    'local_pilot_members',
    'local_pilot_members_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (id)',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_relationship_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (relationship = ANY (ARRAY['husband'::text, 'wife'::text]))",
  ],
  [
    'local_pilot_members',
    'local_pilot_members_revocation_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = 'active'::text AND revoked_at IS NULL OR status = 'revoked'::text AND revoked_at IS NOT NULL)",
  ],
  [
    'local_pilot_members',
    'local_pilot_members_status_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = ANY (ARRAY['active'::text, 'revoked'::text]))",
  ],
  [
    'local_pilot_members',
    'local_pilot_members_time_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (created_at <= updated_at AND (revoked_at IS NULL OR created_at <= revoked_at))',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_version_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (version > 0)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_actor_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, requested_by_member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_deletion_request_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (deletion_request_id) REFERENCES local_pilot_deletion_requests(request_id)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_household_unique',
    'u',
    'false',
    'false',
    'true',
    'UNIQUE (household_id)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (purge_request_id)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_purge_epoch_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (purge_epoch = 1)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_purge_request_id_uuidv7',
    'c',
    'false',
    'false',
    'true',
    "CHECK (SUBSTRING(purge_request_id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(purge_request_id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_status_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = 'active_payload_purged'::text)",
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_stop_use_epoch_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (stop_use_epoch = 1)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_time_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (stopped_at <= purged_at)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_watermark_sequence_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (watermark_sequence = 2)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_id_uuidv7',
    'c',
    'false',
    'false',
    'true',
    "CHECK (SUBSTRING(id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_member_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (id)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_reply_ciphertext_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (octet_length(reply_ciphertext) >= 1 AND octet_length(reply_ciphertext) <= 16384)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_request_ciphertext_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (octet_length(request_ciphertext) >= 1 AND octet_length(request_ciphertext) <= 16384)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_request_fingerprint_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'::text)",
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_request_unique',
    'u',
    'false',
    'false',
    'true',
    'UNIQUE (household_id, member_id, request_fingerprint)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_visibility_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (visibility = 'member_private'::text)",
  ],
  [
    'schema_migrations',
    'schema_migrations_checksum_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (checksum ~ '^[0-9a-f]{64}$'::text)",
  ],
  [
    'schema_migrations',
    'schema_migrations_name_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (name ~ '^[0-9]{4}_[a-z0-9]+(_[a-z0-9]+)*\\.up\\.sql$'::text)",
  ],
  [
    'schema_migrations',
    'schema_migrations_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (name)',
  ],
] as const);

const PROFILE_EXPECTED_INDEXES = Object.freeze([
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_one_confirmed_idx',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    "CREATE UNIQUE INDEX local_pilot_child_profile_revisions_one_confirmed_idx ON <schema>.local_pilot_child_profile_revisions USING btree (household_id) WHERE (status = 'confirmed'::text)",
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_one_draft_idx',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    "CREATE UNIQUE INDEX local_pilot_child_profile_revisions_one_draft_idx ON <schema>.local_pilot_child_profile_revisions USING btree (household_id) WHERE (status = 'draft'::text)",
  ],
  [
    'local_pilot_child_profile_revisions',
    'local_pilot_child_profile_revisions_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_child_profile_revisions_pkey ON <schema>.local_pilot_child_profile_revisions USING btree (household_id, version)',
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_household_unique',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_deletion_requests_household_unique ON <schema>.local_pilot_deletion_requests USING btree (household_id)',
  ],
  [
    'local_pilot_deletion_requests',
    'local_pilot_deletion_requests_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_deletion_requests_pkey ON <schema>.local_pilot_deletion_requests USING btree (request_id)',
  ],
  [
    'local_pilot_households',
    'local_pilot_households_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_households_pkey ON <schema>.local_pilot_households USING btree (id)',
  ],
  [
    'local_pilot_login_proofs',
    'local_pilot_login_proofs_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_login_proofs_pkey ON <schema>.local_pilot_login_proofs USING btree (jti_fingerprint)',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_household_id_unique',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_members_household_id_unique ON <schema>.local_pilot_members USING btree (household_id, id)',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_household_relationship_unique',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_members_household_relationship_unique ON <schema>.local_pilot_members USING btree (household_id, relationship)',
  ],
  [
    'local_pilot_members',
    'local_pilot_members_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_members_pkey ON <schema>.local_pilot_members USING btree (id)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_household_unique',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_purge_receipts_household_unique ON <schema>.local_pilot_purge_receipts USING btree (household_id)',
  ],
  [
    'local_pilot_purge_receipts',
    'local_pilot_purge_receipts_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_purge_receipts_pkey ON <schema>.local_pilot_purge_receipts USING btree (purge_request_id)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_member_created_idx',
    'p',
    'false',
    'false',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE INDEX local_pilot_turns_member_created_idx ON <schema>.local_pilot_turns USING btree (household_id, member_id, created_at DESC, id)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_turns_pkey ON <schema>.local_pilot_turns USING btree (id)',
  ],
  [
    'local_pilot_turns',
    'local_pilot_turns_request_unique',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_turns_request_unique ON <schema>.local_pilot_turns USING btree (household_id, member_id, request_fingerprint)',
  ],
  [
    'schema_migrations',
    'schema_migrations_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX schema_migrations_pkey ON <schema>.schema_migrations USING btree (name)',
  ],
] as const);

const CONVERSATION_EXPECTED_COLUMNS = Object.freeze(
  [
    ...PROFILE_EXPECTED_COLUMNS,
    ['local_pilot_conversations', '1', 'id', 'uuid', 'true', null, '', ''],
    ['local_pilot_conversations', '2', 'household_id', 'uuid', 'true', null, '', ''],
    ['local_pilot_conversations', '3', 'member_id', 'uuid', 'true', null, '', ''],
    [
      'local_pilot_conversations',
      '4',
      'visibility',
      'text',
      'true',
      "'member_private'::text",
      '',
      '',
    ],
    ['local_pilot_conversations', '5', 'provider_id', 'text', 'true', null, '', ''],
    ['local_pilot_conversations', '6', 'provider_configuration_id', 'uuid', 'false', null, '', ''],
    ['local_pilot_conversations', '7', 'model', 'text', 'true', null, '', ''],
    [
      'local_pilot_conversations',
      '8',
      'created_at',
      'timestamp with time zone',
      'true',
      'statement_timestamp()',
      '',
      '',
    ],
    ['local_pilot_turns', '9', 'conversation_id', 'uuid', 'true', null, '', ''],
    ['local_pilot_turns', '10', 'reply_source', 'text', 'true', null, '', ''],
    ['local_pilot_turns', '11', 'provider_metadata', 'jsonb', 'false', null, '', ''],
    ['local_pilot_turns', '12', 'provider_failure_code', 'text', 'false', null, '', ''],
    ['local_pilot_turns', '13', 'feedback', 'text', 'false', null, '', ''],
    ['local_pilot_turns', '14', 'feedback_reason', 'text', 'false', null, '', ''],
    ['local_pilot_turns', '15', 'feedback_at', 'timestamp with time zone', 'false', null, '', ''],
  ].sort(compareColumnCatalogEntries),
);

const CONVERSATION_EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...PROFILE_EXPECTED_CONSTRAINTS,
    [
      'local_pilot_conversations',
      'local_pilot_conversations_binding_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (provider_id = 'legacy'::text AND provider_configuration_id IS NULL AND model = 'legacy'::text OR (provider_id = ANY (ARRAY['openai'::text, 'minimax'::text, 'qwen'::text, 'glm'::text, 'kimi'::text])) AND provider_configuration_id IS NOT NULL AND model <> 'legacy'::text)",
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_id_uuidv7',
      'c',
      'false',
      'false',
      'true',
      "CHECK (SUBSTRING(id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_member_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_member_id_unique',
      'u',
      'false',
      'false',
      'true',
      'UNIQUE (household_id, member_id, id)',
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_model_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (octet_length(model) >= 1 AND octet_length(model) <= 255 AND model !~ '[[:cntrl:]]'::text)",
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_pkey',
      'p',
      'false',
      'false',
      'true',
      'PRIMARY KEY (id)',
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_provider_id_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (provider_id = ANY (ARRAY['openai'::text, 'minimax'::text, 'qwen'::text, 'glm'::text, 'kimi'::text, 'legacy'::text]))",
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_visibility_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (visibility = 'member_private'::text)",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_conversation_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, member_id, conversation_id) REFERENCES local_pilot_conversations(household_id, member_id, id) ON DELETE CASCADE',
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_feedback_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (feedback IS NULL AND feedback_reason IS NULL AND feedback_at IS NULL OR feedback IS NOT NULL AND feedback = 'helpful'::text AND feedback_reason IS NULL AND feedback_at IS NOT NULL OR feedback IS NOT NULL AND feedback = 'not_helpful'::text AND feedback_at IS NOT NULL AND (feedback_reason IS NULL OR (feedback_reason = ANY (ARRAY['incorrect'::text, 'not_relevant'::text, 'unclear'::text, 'too_generic'::text, 'unsafe'::text, 'other'::text]))))",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_feedback_reason_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (feedback_reason IS NULL OR (feedback_reason = ANY (ARRAY['incorrect'::text, 'not_relevant'::text, 'unclear'::text, 'too_generic'::text, 'unsafe'::text, 'other'::text])))",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_feedback_time_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (feedback_at IS NULL OR created_at <= feedback_at)',
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_legacy_singleton_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (reply_source <> 'legacy'::text OR conversation_id = id)",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_provenance_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK ((reply_source = ANY (ARRAY['legacy'::text, 'local_safety'::text, 'local_policy'::text])) AND provider_metadata IS NULL AND provider_failure_code IS NULL OR reply_source = 'provider'::text AND provider_metadata IS NOT NULL AND provider_failure_code IS NULL OR reply_source = 'provider_fallback'::text AND provider_metadata IS NULL AND provider_failure_code IS NOT NULL)",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_provider_failure_code_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (provider_failure_code IS NULL OR (provider_failure_code = ANY (ARRAY['authentication_failed'::text, 'rate_limited'::text, 'timeout'::text, 'configuration_invalid'::text, 'upstream_rejected'::text, 'invalid_output'::text, 'upstream_unavailable'::text, 'intent_mismatch'::text, 'post_safety_rejected'::text])))",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_provider_metadata_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (provider_metadata IS NULL OR jsonb_typeof(provider_metadata) = 'object'::text AND octet_length(provider_metadata::text) >= 2 AND octet_length(provider_metadata::text) <= 4096 AND provider_metadata ?& ARRAY['provider'::text, 'model'::text, 'version'::text, 'region'::text, 'retention'::text, 'latencyMs'::text, 'correlationId'::text] AND (provider_metadata - ARRAY['provider'::text, 'model'::text, 'version'::text, 'region'::text, 'retention'::text, 'latencyMs'::text, 'inputUnits'::text, 'outputUnits'::text, 'correlationId'::text, 'upstreamRequestId'::text]) = '{}'::jsonb AND jsonb_typeof(provider_metadata -> 'provider'::text) = 'string'::text AND octet_length(provider_metadata ->> 'provider'::text) >= 1 AND octet_length(provider_metadata ->> 'provider'::text) <= 64 AND jsonb_typeof(provider_metadata -> 'model'::text) = 'string'::text AND octet_length(provider_metadata ->> 'model'::text) >= 1 AND octet_length(provider_metadata ->> 'model'::text) <= 255 AND jsonb_typeof(provider_metadata -> 'version'::text) = 'string'::text AND octet_length(provider_metadata ->> 'version'::text) >= 1 AND octet_length(provider_metadata ->> 'version'::text) <= 255 AND jsonb_typeof(provider_metadata -> 'region'::text) = 'string'::text AND octet_length(provider_metadata ->> 'region'::text) >= 1 AND octet_length(provider_metadata ->> 'region'::text) <= 64 AND jsonb_typeof(provider_metadata -> 'retention'::text) = 'string'::text AND octet_length(provider_metadata ->> 'retention'::text) >= 1 AND octet_length(provider_metadata ->> 'retention'::text) <= 64 AND jsonb_typeof(provider_metadata -> 'latencyMs'::text) = 'number'::text AND (provider_metadata ->> 'latencyMs'::text) ~ '^(0|[1-9][0-9]{0,9})$'::text AND ((provider_metadata ->> 'latencyMs'::text)::bigint) <= 2147483647 AND jsonb_typeof(provider_metadata -> 'correlationId'::text) = 'string'::text AND (provider_metadata ->> 'correlationId'::text) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'::text AND (NOT provider_metadata ? 'inputUnits'::text OR jsonb_typeof(provider_metadata -> 'inputUnits'::text) = 'number'::text AND (provider_metadata ->> 'inputUnits'::text) ~ '^(0|[1-9][0-9]{0,9})$'::text AND ((provider_metadata ->> 'inputUnits'::text)::bigint) <= 2147483647) AND (NOT provider_metadata ? 'outputUnits'::text OR jsonb_typeof(provider_metadata -> 'outputUnits'::text) = 'number'::text AND (provider_metadata ->> 'outputUnits'::text) ~ '^(0|[1-9][0-9]{0,9})$'::text AND ((provider_metadata ->> 'outputUnits'::text)::bigint) <= 2147483647) AND (NOT provider_metadata ? 'upstreamRequestId'::text OR jsonb_typeof(provider_metadata -> 'upstreamRequestId'::text) = 'string'::text AND octet_length(provider_metadata ->> 'upstreamRequestId'::text) >= 1 AND octet_length(provider_metadata ->> 'upstreamRequestId'::text) <= 255 AND (provider_metadata ->> 'upstreamRequestId'::text) !~ '[[:cntrl:]]'::text))",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_reply_source_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (reply_source = ANY (ARRAY['legacy'::text, 'local_safety'::text, 'local_policy'::text, 'provider'::text, 'provider_fallback'::text]))",
    ],
  ].sort(compareNamedCatalogEntries),
);

const CONVERSATION_EXPECTED_INDEXES = Object.freeze(
  [
    ...PROFILE_EXPECTED_INDEXES,
    [
      'local_pilot_conversations',
      'local_pilot_conversations_member_created_idx',
      'p',
      'false',
      'false',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE INDEX local_pilot_conversations_member_created_idx ON <schema>.local_pilot_conversations USING btree (household_id, member_id, created_at DESC, id DESC)',
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_member_id_unique',
      'p',
      'false',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_conversations_member_id_unique ON <schema>.local_pilot_conversations USING btree (household_id, member_id, id)',
    ],
    [
      'local_pilot_conversations',
      'local_pilot_conversations_pkey',
      'p',
      'true',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_conversations_pkey ON <schema>.local_pilot_conversations USING btree (id)',
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_conversation_created_idx',
      'p',
      'false',
      'false',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE INDEX local_pilot_turns_conversation_created_idx ON <schema>.local_pilot_turns USING btree (household_id, member_id, conversation_id, created_at, id)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const EXPECTED_COLUMNS = Object.freeze(
  [
    ...CONVERSATION_EXPECTED_COLUMNS,
    [
      'local_pilot_child_profile_revisions',
      '10',
      'retirement_reason',
      'text',
      'false',
      null,
      '',
      '',
    ],
    [
      'local_pilot_child_profile_revisions',
      '11',
      'retired_at',
      'timestamp with time zone',
      'false',
      null,
      '',
      '',
    ],
    [
      'local_pilot_child_profile_revisions',
      '12',
      'retired_by_member_id',
      'uuid',
      'false',
      null,
      '',
      '',
    ],
    ['local_pilot_turns', '16', 'child_profile_version_used', 'integer', 'false', null, '', ''],
  ].sort(compareColumnCatalogEntries),
);

const EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...CONVERSATION_EXPECTED_CONSTRAINTS.filter(
      ([relationName, constraintName]) =>
        relationName !== 'local_pilot_child_profile_revisions' ||
        ![
          'local_pilot_child_profile_revisions_confirmation_check',
          'local_pilot_child_profile_revisions_time_check',
        ].includes(constraintName),
    ),
    [
      'local_pilot_child_profile_revisions',
      'local_pilot_child_profile_revisions_confirmation_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (status = 'draft'::text AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL OR status = 'confirmed'::text AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL OR status = 'superseded'::text AND (confirmed_by_member_id IS NULL AND confirmed_at IS NULL OR confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL))",
    ],
    [
      'local_pilot_child_profile_revisions',
      'local_pilot_child_profile_revisions_retired_by_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, retired_by_member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      'local_pilot_child_profile_revisions',
      'local_pilot_child_profile_revisions_retirement_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK ((status = ANY (ARRAY['draft'::text, 'confirmed'::text])) AND retirement_reason IS NULL AND retired_at IS NULL AND retired_by_member_id IS NULL OR status = 'superseded'::text AND retirement_reason = 'legacy_superseded'::text AND retired_at IS NOT NULL AND retired_by_member_id IS NULL OR status = 'superseded'::text AND (retirement_reason = ANY (ARRAY['replaced_draft'::text, 'discarded_draft'::text])) AND retired_at IS NOT NULL AND retired_by_member_id IS NOT NULL AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL OR status = 'superseded'::text AND (retirement_reason = ANY (ARRAY['replaced_confirmed'::text, 'deactivated_confirmed'::text])) AND retired_at IS NOT NULL AND retired_by_member_id IS NOT NULL AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)",
    ],
    [
      'local_pilot_child_profile_revisions',
      'local_pilot_child_profile_revisions_retirement_reason_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (retirement_reason IS NULL OR (retirement_reason = ANY (ARRAY['replaced_draft'::text, 'replaced_confirmed'::text, 'discarded_draft'::text, 'deactivated_confirmed'::text, 'legacy_superseded'::text])))",
    ],
    [
      'local_pilot_child_profile_revisions',
      'local_pilot_child_profile_revisions_time_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (created_at <= updated_at AND (confirmed_at IS NULL OR created_at <= confirmed_at AND confirmed_at <= updated_at) AND (retired_at IS NULL OR created_at <= retired_at AND retired_at <= updated_at) AND (confirmed_at IS NULL OR retired_at IS NULL OR confirmed_at <= retired_at))',
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_child_profile_provenance_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (child_profile_version_used IS NULL OR (reply_source = ANY (ARRAY['provider'::text, 'provider_fallback'::text])))",
    ],
    [
      'local_pilot_turns',
      'local_pilot_turns_child_profile_version_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (child_profile_version_used IS NULL OR child_profile_version_used >= 1 AND child_profile_version_used <= 2147483647)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const EXPECTED_INDEXES = CONVERSATION_EXPECTED_INDEXES;

const ASQ3_EXPECTED_COLUMNS = Object.freeze(
  [
    ...EXPECTED_COLUMNS,
    ['local_pilot_asq3_reports', '1', 'household_id', 'uuid', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '2', 'id', 'uuid', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '3', 'version', 'integer', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '4', 'status', 'text', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '5', 'report_ciphertext', 'bytea', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '6', 'source_media_type', 'text', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '7', 'source_byte_size', 'integer', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '8', 'source_fingerprint', 'text', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '9', 'source_ciphertext', 'bytea', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '10', 'created_by_member_id', 'uuid', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '11', 'confirmed_by_member_id', 'uuid', 'false', null, '', ''],
    ['local_pilot_asq3_reports', '12', 'retirement_reason', 'text', 'false', null, '', ''],
    ['local_pilot_asq3_reports', '13', 'retired_by_member_id', 'uuid', 'false', null, '', ''],
    [
      'local_pilot_asq3_reports',
      '14',
      'created_at',
      'timestamp with time zone',
      'true',
      'statement_timestamp()',
      '',
      '',
    ],
    [
      'local_pilot_asq3_reports',
      '15',
      'updated_at',
      'timestamp with time zone',
      'true',
      'statement_timestamp()',
      '',
      '',
    ],
    [
      'local_pilot_asq3_reports',
      '16',
      'confirmed_at',
      'timestamp with time zone',
      'false',
      null,
      '',
      '',
    ],
    [
      'local_pilot_asq3_reports',
      '17',
      'retired_at',
      'timestamp with time zone',
      'false',
      null,
      '',
      '',
    ],
  ].sort(compareColumnCatalogEntries),
);

const STRUCTURED_DOCUMENT_EXPECTED_COLUMNS = Object.freeze(
  [
    ...ASQ3_EXPECTED_COLUMNS,
    [
      'local_pilot_asq3_reports',
      '18',
      'document_type',
      'text',
      'true',
      "'asq3_report'::text",
      '',
      '',
    ],
    [
      'local_pilot_asq3_reports',
      '19',
      'schema_id',
      'text',
      'true',
      "'asq3-report/v1'::text",
      '',
      '',
    ],
  ].sort(compareColumnCatalogEntries),
);

const ASQ3_EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...EXPECTED_CONSTRAINTS,
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_confirmation_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (status = 'draft'::text AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL OR status = 'confirmed'::text AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL OR status = 'superseded'::text AND (confirmed_by_member_id IS NULL AND confirmed_at IS NULL OR confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL))",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_confirmer_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, confirmed_by_member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_creator_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, created_by_member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_household_id_fkey',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_id_uuidv7',
      'c',
      'false',
      'false',
      'true',
      "CHECK (SUBSTRING(id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_pkey',
      'p',
      'false',
      'false',
      'true',
      'PRIMARY KEY (household_id, id)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_report_ciphertext_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (octet_length(report_ciphertext) >= 1 AND octet_length(report_ciphertext) <= 32768)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_retired_by_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, retired_by_member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_retirement_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK ((status = ANY (ARRAY['draft'::text, 'confirmed'::text])) AND retirement_reason IS NULL AND retired_at IS NULL AND retired_by_member_id IS NULL OR status = 'superseded'::text AND retirement_reason = 'discarded_draft'::text AND retired_at IS NOT NULL AND retired_by_member_id IS NOT NULL AND confirmed_by_member_id IS NULL AND confirmed_at IS NULL OR status = 'superseded'::text AND retirement_reason = 'deactivated_confirmed'::text AND retired_at IS NOT NULL AND retired_by_member_id IS NOT NULL AND confirmed_by_member_id IS NOT NULL AND confirmed_at IS NOT NULL)",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_retirement_reason_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (retirement_reason IS NULL OR (retirement_reason = ANY (ARRAY['discarded_draft'::text, 'deactivated_confirmed'::text])))",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_source_byte_size_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (source_byte_size >= 1 AND source_byte_size <= 8388608)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_source_ciphertext_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (octet_length(source_ciphertext) >= 43 AND octet_length(source_ciphertext) <= 12582912 AND SUBSTRING(source_ciphertext FROM 1 FOR 5) = decode('5041535131'::text, 'hex'::text) AND get_byte(source_ciphertext, 5) >= 1 AND get_byte(source_ciphertext, 5) <= 16)",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_source_fingerprint_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (octet_length(source_fingerprint) >= 16 AND octet_length(source_fingerprint) <= 256 AND source_fingerprint !~ '[[:cntrl:]]'::text)",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_source_media_type_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (source_media_type = ANY (ARRAY['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text]))",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_status_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (status = ANY (ARRAY['draft'::text, 'confirmed'::text, 'superseded'::text]))",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_time_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (created_at <= updated_at AND (confirmed_at IS NULL OR created_at <= confirmed_at AND confirmed_at <= updated_at) AND (retired_at IS NULL OR created_at <= retired_at AND retired_at <= updated_at) AND (confirmed_at IS NULL OR retired_at IS NULL OR confirmed_at <= retired_at))',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_version_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (version >= 1 AND version <= 2147483647)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const STRUCTURED_DOCUMENT_EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...ASQ3_EXPECTED_CONSTRAINTS,
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_document_type_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (document_type = ANY (ARRAY['asq3_report'::text, 'child_health_exam'::text]))",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_schema_id_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (document_type = 'asq3_report'::text AND schema_id = 'asq3-report/v1'::text OR document_type = 'child_health_exam'::text AND schema_id = 'child-health-exam/v1'::text)",
    ],
  ].sort(compareNamedCatalogEntries),
);

type ChildResourceCatalogSpec = Readonly<{
  table: string;
  columns: readonly (readonly [string, string, boolean, string | null])[];
  constraints: readonly (readonly [string, string, string])[];
  indexes: readonly (readonly [string, boolean, string])[];
}>;

const CHILD_RESOURCE_CATALOG_SPECS: readonly ChildResourceCatalogSpec[] = Object.freeze([
  childResourceCatalogSpec('local_pilot_child_toys', undefined, 'archived_at'),
  childResourceCatalogSpec('local_pilot_child_toy_ability_links', [
    'toy_id',
    'local_pilot_child_toys',
    'toy',
  ]),
  childResourceCatalogSpec(
    'local_pilot_child_toy_challenges',
    ['toy_id', 'local_pilot_child_toys', 'toy'],
    'retired_at',
  ),
  childResourceCatalogSpec(
    'local_pilot_child_toy_play_events',
    ['toy_id', 'local_pilot_child_toys', 'toy'],
    undefined,
    ['challenge_id', 'local_pilot_child_toy_challenges', 'challenge'],
    true,
  ),
  childResourceCatalogSpec('local_pilot_child_books', undefined, 'archived_at'),
  childResourceCatalogSpec(
    'local_pilot_child_book_goals',
    ['book_id', 'local_pilot_child_books', 'book'],
    'retired_at',
  ),
  childResourceCatalogSpec(
    'local_pilot_child_book_reading_events',
    ['book_id', 'local_pilot_child_books', 'book'],
    undefined,
    ['goal_id', 'local_pilot_child_book_goals', 'goal'],
    true,
  ),
]);

const CHILD_RESOURCE_EXPECTED_COLUMNS = Object.freeze(
  [
    ...STRUCTURED_DOCUMENT_EXPECTED_COLUMNS,
    ...CHILD_RESOURCE_CATALOG_SPECS.flatMap(({ table, columns }) =>
      columns.map(([name, type, notNull, defaultValue], index) => [
        table,
        String(index + 1),
        name,
        type,
        String(notNull),
        defaultValue,
        '',
        '',
      ]),
    ),
  ].sort(compareColumnCatalogEntries),
);

const CHILD_RESOURCE_EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...STRUCTURED_DOCUMENT_EXPECTED_CONSTRAINTS,
    ...CHILD_RESOURCE_CATALOG_SPECS.flatMap(({ table, constraints }) =>
      constraints.map(([name, type, definition]) => [
        table,
        name,
        type,
        'false',
        'false',
        'true',
        definition,
      ]),
    ),
  ].sort(compareNamedCatalogEntries),
);

const PRESENTATION_FAILURE_EXPECTED_CONSTRAINTS = Object.freeze(
  CHILD_RESOURCE_EXPECTED_CONSTRAINTS.map((entry) =>
    entry[0] === 'local_pilot_turns' && entry[1] === 'local_pilot_turns_provider_failure_code_check'
      ? [
          'local_pilot_turns',
          'local_pilot_turns_provider_failure_code_check',
          'c',
          'false',
          'false',
          'true',
          "CHECK (provider_failure_code IS NULL OR (provider_failure_code = ANY (ARRAY['authentication_failed'::text, 'rate_limited'::text, 'timeout'::text, 'configuration_invalid'::text, 'upstream_rejected'::text, 'invalid_output'::text, 'presentation_limit_exceeded'::text, 'upstream_unavailable'::text, 'intent_mismatch'::text, 'post_safety_rejected'::text])))",
        ]
      : entry,
  ).sort(compareNamedCatalogEntries),
);

const CHILD_GROWTH_JOURNAL_EXPECTED_COLUMNS = Object.freeze(
  [
    ...CHILD_RESOURCE_EXPECTED_COLUMNS,
    ...[
      ['household_id', 'uuid', true, null],
      ['id', 'uuid', true, null],
      ['observed_on', 'date', true, null],
      ['version', 'integer', true, null],
      ['status', 'text', true, null],
      ['payload_ciphertext', 'bytea', true, null],
      ['idempotency_key', 'text', true, null],
      ['created_by_member_id', 'uuid', true, null],
      ['created_at', 'timestamp with time zone', true, 'statement_timestamp()'],
      ['updated_at', 'timestamp with time zone', true, 'statement_timestamp()'],
      ['archived_at', 'timestamp with time zone', false, null],
    ].map(([name, type, notNull, defaultValue], index) => [
      'local_pilot_child_growth_journals',
      String(index + 1),
      name,
      type,
      String(notNull),
      defaultValue,
      '',
      '',
    ]),
  ].sort(compareColumnCatalogEntries),
);

const STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_COLUMNS = Object.freeze(
  [
    ...CHILD_GROWTH_JOURNAL_EXPECTED_COLUMNS,
    ['local_pilot_asq3_reports', '20', 'lineage_root_id', 'uuid', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '21', 'corrects_id', 'uuid', 'false', null, '', ''],
    ['local_pilot_asq3_reports', '22', 'revision_number', 'integer', 'true', null, '', ''],
    ['local_pilot_asq3_reports', '23', 'is_current', 'boolean', 'true', null, '', ''],
  ].sort(compareColumnCatalogEntries),
);

const REVIEW_WORK_ITEM_EXPECTED_COLUMNS = Object.freeze(
  [
    ...STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_COLUMNS,
    ...[
      ['household_id', 'uuid', true, null],
      ['generation', 'integer', true, null],
      ['updated_at', 'timestamp with time zone', true, 'statement_timestamp()'],
    ].map(([name, type, notNull, defaultValue], index) => [
      'local_pilot_review_reconcile_leases',
      String(index + 1),
      name,
      type,
      String(notNull),
      defaultValue,
      '',
      '',
    ]),
    ...[
      ['household_id', 'uuid', true, null],
      ['item_id', 'uuid', true, null],
      ['subject_kind', 'text', true, null],
      ['subject_id', 'uuid', true, null],
      ['subject_version', 'integer', true, null],
      ['action', 'text', true, null],
      ['required_role', 'text', true, null],
      ['status', 'text', true, null],
      ['created_at', 'timestamp with time zone', true, 'statement_timestamp()'],
      ['updated_at', 'timestamp with time zone', true, 'statement_timestamp()'],
      ['closed_at', 'timestamp with time zone', false, null],
    ].map(([name, type, notNull, defaultValue], index) => [
      'local_pilot_review_work_items',
      String(index + 1),
      name,
      type,
      String(notNull),
      defaultValue,
      '',
      '',
    ]),
    ...[
      ['household_id', 'uuid', true, null],
      ['item_id', 'uuid', true, null],
      ['member_id', 'uuid', true, null],
      ['read_at', 'timestamp with time zone', true, 'statement_timestamp()'],
    ].map(([name, type, notNull, defaultValue], index) => [
      'local_pilot_review_work_item_reads',
      String(index + 1),
      name,
      type,
      String(notNull),
      defaultValue,
      '',
      '',
    ]),
  ].sort(compareColumnCatalogEntries),
);

const CHILD_GROWTH_JOURNAL_EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...PRESENTATION_FAILURE_EXPECTED_CONSTRAINTS,
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_creator_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, created_by_member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_household_id_fkey',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_id_uuidv7',
      'c',
      'false',
      'false',
      'true',
      "CHECK (SUBSTRING(id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_idempotency_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (octet_length(idempotency_key) >= 16 AND octet_length(idempotency_key) <= 128 AND idempotency_key ~ '^[A-Za-z0-9_-]+$'::text)",
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_idempotency_unique',
      'u',
      'false',
      'false',
      'true',
      'UNIQUE (household_id, created_by_member_id, idempotency_key)',
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_lifecycle_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (status = 'active'::text AND archived_at IS NULL OR status = 'archived'::text AND archived_at IS NOT NULL)",
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_payload_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (octet_length(payload_ciphertext) >= 43 AND octet_length(payload_ciphertext) <= 65536 AND SUBSTRING(payload_ciphertext FROM 1 FOR 4) = decode('50414632'::text, 'hex'::text))",
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_pkey',
      'p',
      'false',
      'false',
      'true',
      'PRIMARY KEY (household_id, id)',
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_status_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (status = ANY (ARRAY['active'::text, 'archived'::text]))",
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_time_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (created_at <= updated_at AND (archived_at IS NULL OR created_at <= archived_at AND archived_at <= updated_at))',
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_version_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (version >= 1 AND version <= 2147483647)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...CHILD_GROWTH_JOURNAL_EXPECTED_CONSTRAINTS,
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_corrects_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, corrects_id) REFERENCES local_pilot_asq3_reports(household_id, id)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_current_status_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (NOT is_current OR status = 'confirmed'::text)",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_lineage_revision_unique',
      'u',
      'false',
      'false',
      'true',
      'UNIQUE (household_id, lineage_root_id, revision_number)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_lineage_root_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, lineage_root_id) REFERENCES local_pilot_asq3_reports(household_id, id)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_lineage_shape_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (corrects_id IS NULL AND lineage_root_id = id AND revision_number = 1 OR corrects_id IS NOT NULL AND corrects_id <> id AND lineage_root_id <> id AND revision_number >= 2 AND revision_number <= 2147483647)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_structured_document_handoff_guard',
      't',
      'true',
      'true',
      'true',
      'TRIGGER DEFERRABLE INITIALLY DEFERRED',
    ],
  ].sort(compareNamedCatalogEntries),
);

const REVIEW_WORK_ITEM_EXPECTED_CONSTRAINTS = Object.freeze(
  [
    ...STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_CONSTRAINTS,
    [
      'local_pilot_review_reconcile_leases',
      'local_pilot_review_reconcile_leases_generation_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (generation >= 1 AND generation <= 2147483647)',
    ],
    [
      'local_pilot_review_reconcile_leases',
      'local_pilot_review_reconcile_leases_household_id_fkey',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
    ],
    [
      'local_pilot_review_reconcile_leases',
      'local_pilot_review_reconcile_leases_pkey',
      'p',
      'false',
      'false',
      'true',
      'PRIMARY KEY (household_id)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_action_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (action = ANY (ARRAY['confirm_child_profile'::text, 'review_asq3_report'::text, 'review_health_exam'::text, 'publish_knowledge_source'::text, 'resume_knowledge_publication'::text, 'retry_knowledge_cleanup'::text, 'repair_knowledge_index'::text]))",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_action_role_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK ((action = ANY (ARRAY['confirm_child_profile'::text, 'review_asq3_report'::text, 'review_health_exam'::text])) AND required_role = 'family_steward'::text OR (action = ANY (ARRAY['publish_knowledge_source'::text, 'resume_knowledge_publication'::text, 'retry_knowledge_cleanup'::text, 'repair_knowledge_index'::text])) AND required_role = 'system_admin'::text)",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_household_id_fkey',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_identity_unique',
      'u',
      'false',
      'false',
      'true',
      'UNIQUE (household_id, subject_kind, subject_id, subject_version, action)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_item_id_uuidv7',
      'c',
      'false',
      'false',
      'true',
      "CHECK (SUBSTRING(item_id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(item_id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_lifecycle_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (status = 'open'::text AND closed_at IS NULL OR status = 'closed'::text AND closed_at IS NOT NULL)",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_pkey',
      'p',
      'false',
      'false',
      'true',
      'PRIMARY KEY (household_id, item_id)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_required_role_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (required_role = ANY (ARRAY['family_steward'::text, 'system_admin'::text]))",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_status_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (status = ANY (ARRAY['open'::text, 'closed'::text]))",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_subject_kind_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (subject_kind = ANY (ARRAY['child_profile'::text, 'asq3_report'::text, 'health_exam'::text, 'knowledge_source'::text]))",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_subject_action_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (subject_kind = 'child_profile'::text AND action = 'confirm_child_profile'::text OR subject_kind = 'asq3_report'::text AND action = 'review_asq3_report'::text OR subject_kind = 'health_exam'::text AND action = 'review_health_exam'::text OR subject_kind = 'knowledge_source'::text AND (action = ANY (ARRAY['publish_knowledge_source'::text, 'resume_knowledge_publication'::text, 'retry_knowledge_cleanup'::text, 'repair_knowledge_index'::text])))",
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_subject_version_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (subject_version >= 1 AND subject_version <= 2147483647)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_time_check',
      'c',
      'false',
      'false',
      'true',
      'CHECK (created_at <= updated_at AND (closed_at IS NULL OR created_at <= closed_at AND closed_at <= updated_at))',
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_household_id_fkey',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_member_fk',
      'f',
      'false',
      'false',
      'true',
      'FOREIGN KEY (household_id, member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_pkey',
      'p',
      'false',
      'false',
      'true',
      'PRIMARY KEY (household_id, item_id, member_id)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const ASQ3_EXPECTED_INDEXES = Object.freeze(
  [
    ...EXPECTED_INDEXES,
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_household_created_idx',
      'p',
      'false',
      'false',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE INDEX local_pilot_asq3_reports_household_created_idx ON <schema>.local_pilot_asq3_reports USING btree (household_id, created_at DESC, id DESC)',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_pkey',
      'p',
      'true',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_asq3_reports_pkey ON <schema>.local_pilot_asq3_reports USING btree (household_id, id)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const CHILD_RESOURCE_EXPECTED_INDEXES = Object.freeze(
  [
    ...ASQ3_EXPECTED_INDEXES,
    ...CHILD_RESOURCE_CATALOG_SPECS.flatMap(({ table, indexes }) =>
      indexes.map(([name, unique, definition]) => [
        table,
        name,
        'p',
        String(name.endsWith('_pkey')),
        String(unique),
        'true',
        'true',
        'true',
        'false',
        'true',
        'false',
        'false',
        'false',
        definition,
      ]),
    ),
  ].sort(compareNamedCatalogEntries),
);

const CHILD_GROWTH_JOURNAL_EXPECTED_INDEXES = Object.freeze(
  [
    ...CHILD_RESOURCE_EXPECTED_INDEXES,
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_household_observed_idx',
      'p',
      'false',
      'false',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE INDEX local_pilot_child_growth_journals_household_observed_idx ON <schema>.local_pilot_child_growth_journals USING btree (household_id, observed_on DESC, created_at DESC, id DESC)',
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_idempotency_unique',
      'p',
      'false',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_child_growth_journals_idempotency_unique ON <schema>.local_pilot_child_growth_journals USING btree (household_id, created_by_member_id, idempotency_key)',
    ],
    [
      'local_pilot_child_growth_journals',
      'local_pilot_child_growth_journals_pkey',
      'p',
      'true',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_child_growth_journals_pkey ON <schema>.local_pilot_child_growth_journals USING btree (household_id, id)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_INDEXES = Object.freeze(
  [
    ...CHILD_GROWTH_JOURNAL_EXPECTED_INDEXES,
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_corrects_unique',
      'p',
      'false',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      "CREATE UNIQUE INDEX local_pilot_asq3_reports_corrects_unique ON <schema>.local_pilot_asq3_reports USING btree (household_id, corrects_id) WHERE ((corrects_id IS NOT NULL) AND (status = ANY (ARRAY['draft'::text, 'confirmed'::text])))",
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_current_unique',
      'p',
      'false',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_asq3_reports_current_unique ON <schema>.local_pilot_asq3_reports USING btree (household_id, lineage_root_id) WHERE is_current',
    ],
    [
      'local_pilot_asq3_reports',
      'local_pilot_asq3_reports_lineage_revision_unique',
      'p',
      'false',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_asq3_reports_lineage_revision_unique ON <schema>.local_pilot_asq3_reports USING btree (household_id, lineage_root_id, revision_number)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const REVIEW_WORK_ITEM_EXPECTED_INDEXES = Object.freeze(
  [
    ...STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_INDEXES,
    [
      'local_pilot_review_reconcile_leases',
      'local_pilot_review_reconcile_leases_pkey',
      'p',
      'true',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_review_reconcile_leases_pkey ON <schema>.local_pilot_review_reconcile_leases USING btree (household_id)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_identity_unique',
      'p',
      'false',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_review_work_items_identity_unique ON <schema>.local_pilot_review_work_items USING btree (household_id, subject_kind, subject_id, subject_version, action)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_inbox_idx',
      'p',
      'false',
      'false',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE INDEX local_pilot_review_work_items_inbox_idx ON <schema>.local_pilot_review_work_items USING btree (household_id, status, updated_at DESC, item_id DESC)',
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_pkey',
      'p',
      'true',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_review_work_items_pkey ON <schema>.local_pilot_review_work_items USING btree (household_id, item_id)',
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_pkey',
      'p',
      'true',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'CREATE UNIQUE INDEX local_pilot_review_work_item_reads_pkey ON <schema>.local_pilot_review_work_item_reads USING btree (household_id, item_id, member_id)',
    ],
  ].sort(compareNamedCatalogEntries),
);

const MEMBER_AUTHORITY_COLUMNS = Object.freeze(
  [
    ...REVIEW_WORK_ITEM_EXPECTED_COLUMNS.map((entry) =>
      entry[0] === 'local_pilot_members' && entry[2] === 'relationship'
        ? ['local_pilot_members', '3', 'relationship', 'text', 'false', null, '', '']
        : entry,
    ),
    ['local_pilot_members', '9', 'role', 'text', 'true', null, '', ''],
    ['local_pilot_members', '10', 'system_admin', 'boolean', 'true', 'false', '', ''],
  ].sort(compareColumnCatalogEntries),
);

const MEMBER_AUTHORITY_CONSTRAINTS = Object.freeze(
  [
    ...REVIEW_WORK_ITEM_EXPECTED_CONSTRAINTS,
    [
      'local_pilot_members',
      'local_pilot_members_admin_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (NOT system_admin OR role <> 'caregiver'::text)",
    ],
    [
      'local_pilot_members',
      'local_pilot_members_role_check',
      'c',
      'false',
      'false',
      'true',
      "CHECK (role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text, 'caregiver'::text]))",
    ],
  ].sort(compareNamedCatalogEntries),
);

const MEMBER_AUTHORITY_INDEXES = Object.freeze(
  [
    ...REVIEW_WORK_ITEM_EXPECTED_INDEXES,
    [
      'local_pilot_members',
      'local_pilot_members_active_primary_idx',
      'p',
      'false',
      'true',
      'true',
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      "CREATE UNIQUE INDEX local_pilot_members_active_primary_idx ON <schema>.local_pilot_members USING btree (household_id) WHERE ((status = 'active'::text) AND (role = 'primary_guardian'::text))",
    ],
  ].sort(compareNamedCatalogEntries),
);

const GOVERNANCE_COLUMNS: readonly (readonly (string | null)[])[] = [
  ['local_pilot_member_role_events', '1', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_member_role_events', '2', 'revision', 'integer', 'true', null, '', ''],
  ['local_pilot_member_role_events', '3', 'actor_member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_member_role_events', '4', 'target_member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_member_role_events', '5', 'action', 'text', 'true', null, '', ''],
  [
    'local_pilot_member_role_events',
    '6',
    'occurred_at',
    'timestamp with time zone',
    'true',
    'clock_timestamp()',
    '',
    '',
  ],
];
const GOVERNANCE_CONSTRAINTS: readonly (readonly string[])[] = [
  [
    'local_pilot_member_role_events',
    'local_pilot_member_role_event_household_id_actor_member_id_fkey',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, actor_member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_member_role_events',
    'local_pilot_member_role_event_household_id_target_member_i_fkey',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, target_member_id) REFERENCES local_pilot_members(household_id, id)',
  ],
  [
    'local_pilot_member_role_events',
    'local_pilot_member_role_events_action_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (action = ANY (ARRAY['set_co_guardian'::text, 'set_caregiver'::text, 'grant_admin'::text, 'remove_admin'::text, 'revoke'::text, 'propose_primary'::text, 'confirm_primary'::text]))",
  ],
  [
    'local_pilot_member_role_events',
    'local_pilot_member_role_events_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (household_id, revision)',
  ],
  [
    'local_pilot_member_role_events',
    'local_pilot_member_role_events_revision_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (revision > 0)',
  ],
];
const GOVERNANCE_INDEXES: readonly (readonly string[])[] = [
  [
    'local_pilot_member_role_events',
    'local_pilot_member_role_events_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_member_role_events_pkey ON <schema>.local_pilot_member_role_events USING btree (household_id, revision)',
  ],
];

function compareColumnCatalogEntries(left: readonly unknown[], right: readonly unknown[]): number {
  const relation = String(left[0]).localeCompare(String(right[0]));
  return relation === 0 ? Number(left[1]) - Number(right[1]) : relation;
}

function compareNamedCatalogEntries(left: readonly unknown[], right: readonly unknown[]): number {
  const relation = String(left[0]).localeCompare(String(right[0]));
  return relation === 0 ? String(left[1]).localeCompare(String(right[1])) : relation;
}

function childResourceCatalogSpec(
  table: string,
  parent?: readonly [column: string, table: string, label: string],
  lifecycleAt?: 'archived_at' | 'retired_at',
  reference?: readonly [column: string, table: string, label: string],
  occurredOn = false,
): ChildResourceCatalogSpec {
  const columns: Array<readonly [string, string, boolean, string | null]> = [
    ['household_id', 'uuid', true, null],
    ...(parent === undefined ? [] : ([[parent[0], 'uuid', true, null]] as const)),
    ['id', 'uuid', true, null],
    ...(reference === undefined ? [] : ([[reference[0], 'uuid', false, null]] as const)),
    ...(occurredOn ? ([['occurred_on', 'date', true, null]] as const) : []),
    ['version', 'integer', true, null],
    ...(lifecycleAt === undefined ? [] : ([['status', 'text', true, null]] as const)),
    ['payload_ciphertext', 'bytea', true, null],
    ['idempotency_key', 'text', true, null],
    ['created_by_member_id', 'uuid', true, null],
    ['created_at', 'timestamp with time zone', true, 'statement_timestamp()'],
    ['updated_at', 'timestamp with time zone', true, 'statement_timestamp()'],
    ...(lifecycleAt === undefined
      ? []
      : ([[lifecycleAt, 'timestamp with time zone', false, null]] as const)),
  ];
  const keyColumns = parent === undefined ? 'household_id, id' : `household_id, ${parent[0]}, id`;
  const constraints: Array<readonly [string, string, string]> = [
    ...(parent === undefined
      ? ([
          [
            `${table}_household_id_fkey`,
            'f',
            'FOREIGN KEY (household_id) REFERENCES local_pilot_households(id)',
          ],
        ] as const)
      : ([
          [
            `${table}_${parent[2].replace(/s$/u, '')}_fk`,
            'f',
            `FOREIGN KEY (household_id, ${parent[0]}) REFERENCES ${parent[1]}(household_id, id) ON DELETE CASCADE`,
          ],
        ] as const)),
    [
      `${table}_id_uuidv7`,
      'c',
      "CHECK (SUBSTRING(id::text FROM 15 FOR 1) = '7'::text AND (SUBSTRING(id::text FROM 20 FOR 1) = ANY (ARRAY['8'::text, '9'::text, 'a'::text, 'b'::text])))",
    ],
    [`${table}_version_check`, 'c', 'CHECK (version >= 1 AND version <= 2147483647)'],
    [
      `${table}_payload_check`,
      'c',
      "CHECK (octet_length(payload_ciphertext) >= 43 AND octet_length(payload_ciphertext) <= 65536 AND SUBSTRING(payload_ciphertext FROM 1 FOR 4) = decode('50414632'::text, 'hex'::text))",
    ],
    [
      `${table}_idempotency_check`,
      'c',
      "CHECK (octet_length(idempotency_key) >= 16 AND octet_length(idempotency_key) <= 128 AND idempotency_key ~ '^[A-Za-z0-9_-]+$'::text)",
    ],
    [`${table}_pkey`, 'p', `PRIMARY KEY (${keyColumns})`],
    [
      `${table}_creator_fk`,
      'f',
      'FOREIGN KEY (household_id, created_by_member_id) REFERENCES local_pilot_members(household_id, id)',
    ],
    [
      `${table}_idempotency_unique`,
      'u',
      'UNIQUE (household_id, created_by_member_id, idempotency_key)',
    ],
    ...(reference === undefined || parent === undefined
      ? []
      : ([
          [
            `${table}_${reference[2]}_fk`,
            'f',
            `FOREIGN KEY (household_id, ${parent[0]}, ${reference[0]}) REFERENCES ${reference[1]}(household_id, ${parent[0]}, id)`,
          ],
        ] as const)),
    ...(lifecycleAt === undefined
      ? []
      : ([
          [
            `${table}_status_check`,
            'c',
            lifecycleAt === 'archived_at'
              ? "CHECK (status = ANY (ARRAY['active'::text, 'archived'::text]))"
              : "CHECK (status = ANY (ARRAY['active'::text, 'retired'::text]))",
          ],
          [
            `${table}_lifecycle_check`,
            'c',
            lifecycleAt === 'archived_at'
              ? "CHECK (status = 'active'::text AND archived_at IS NULL OR status = 'archived'::text AND archived_at IS NOT NULL)"
              : "CHECK (status = 'active'::text AND retired_at IS NULL OR status = 'retired'::text AND retired_at IS NOT NULL)",
          ],
        ] as const)),
    [
      `${table}_time_check`,
      'c',
      lifecycleAt === undefined
        ? 'CHECK (created_at <= updated_at)'
        : `CHECK (created_at <= updated_at AND (${lifecycleAt} IS NULL OR created_at <= ${lifecycleAt} AND ${lifecycleAt} <= updated_at))`,
    ],
  ];
  const customIndex = `${table}_${parent === undefined ? 'household' : 'parent'}_created_idx`;
  const indexes: Array<readonly [string, boolean, string]> = [
    [
      `${table}_pkey`,
      true,
      `CREATE UNIQUE INDEX ${table}_pkey ON <schema>.${table} USING btree (${keyColumns})`,
    ],
    [
      `${table}_idempotency_unique`,
      true,
      `CREATE UNIQUE INDEX ${table}_idempotency_unique ON <schema>.${table} USING btree (household_id, created_by_member_id, idempotency_key)`,
    ],
    [
      customIndex,
      false,
      `CREATE INDEX ${customIndex} ON <schema>.${table} USING btree (${parent === undefined ? 'household_id' : `household_id, ${parent[0]}`}, ${occurredOn ? 'occurred_on DESC, ' : ''}created_at DESC, id DESC)`,
    ],
  ];
  return Object.freeze({
    table,
    columns: Object.freeze(columns),
    constraints: Object.freeze(constraints),
    indexes: Object.freeze(indexes),
  });
}

const isDeletionCatalogEntry = (entry: readonly unknown[]): boolean =>
  entry[0] === 'local_pilot_deletion_requests';
const isPurgeCatalogEntry = (entry: readonly unknown[]): boolean =>
  entry[0] === 'local_pilot_purge_receipts';
const isChildProfileCatalogEntry = (entry: readonly unknown[]): boolean =>
  entry[0] === 'local_pilot_child_profile_revisions';
const PURGE_EXPECTED_COLUMNS = Object.freeze(
  PROFILE_EXPECTED_COLUMNS.filter(notChildProfileCatalogEntry),
);
const PURGE_EXPECTED_CONSTRAINTS = Object.freeze(
  PROFILE_EXPECTED_CONSTRAINTS.filter(notChildProfileCatalogEntry),
);
const PURGE_EXPECTED_INDEXES = Object.freeze(
  PROFILE_EXPECTED_INDEXES.filter(notChildProfileCatalogEntry),
);
const STOP_USE_EXPECTED_COLUMNS = Object.freeze(
  PURGE_EXPECTED_COLUMNS.filter(notPurgeCatalogEntry),
);
const STOP_USE_EXPECTED_CONSTRAINTS = Object.freeze(
  PURGE_EXPECTED_CONSTRAINTS.filter(notPurgeCatalogEntry),
);
const STOP_USE_EXPECTED_INDEXES = Object.freeze(
  PURGE_EXPECTED_INDEXES.filter(notPurgeCatalogEntry),
);
const LEGACY_EXPECTED_COLUMNS = Object.freeze(
  STOP_USE_EXPECTED_COLUMNS.filter(notDeletionCatalogEntry),
);
const LEGACY_EXPECTED_CONSTRAINTS = Object.freeze(
  STOP_USE_EXPECTED_CONSTRAINTS.filter(notDeletionCatalogEntry),
);
const LEGACY_EXPECTED_INDEXES = Object.freeze(
  STOP_USE_EXPECTED_INDEXES.filter(notDeletionCatalogEntry),
);

function notDeletionCatalogEntry(entry: readonly unknown[]): boolean {
  return !isDeletionCatalogEntry(entry);
}

function notPurgeCatalogEntry(entry: readonly unknown[]): boolean {
  return !isPurgeCatalogEntry(entry);
}

function notChildProfileCatalogEntry(entry: readonly unknown[]): boolean {
  return !isChildProfileCatalogEntry(entry);
}

export type LocalPilotDatabaseCoordinates = Readonly<{
  issuerRole: string;
  maintenanceRole: string;
  runtimeRole: string;
  schemaName: string;
}>;

export type LocalPilotProvisioningDescriptor = Readonly<{
  householdId: string;
  husbandMemberId: string;
  wifeMemberId: string;
}>;

export type LocalPilotProvisioningResult = Readonly<{
  state: 'created';
  householdId: string;
  husbandMemberId: string;
  wifeMemberId: string;
}>;

export class LocalPilotMigrationError extends Error {
  readonly code = 'LOCAL_PILOT_MIGRATION_FAILED';

  constructor() {
    super('Local pilot database migration failed');
    this.name = 'LocalPilotMigrationError';
  }
}

export type ManagedPilotPreflightCode =
  | 'MANAGED_PILOT_TARGET_INVALID'
  | 'MANAGED_PILOT_OWNER_OR_MEMBERSHIP_INVALID'
  | 'MANAGED_PILOT_ROLE_OR_ACL_INVALID'
  | 'MANAGED_PILOT_CATALOG_INVALID'
  | 'MANAGED_PILOT_LEDGER_INVALID'
  | 'MANAGED_PILOT_PREFLIGHT_FAILED';

export class ManagedPilotPreflightError extends Error {
  constructor(readonly code: ManagedPilotPreflightCode) {
    super(code);
    this.name = 'ManagedPilotPreflightError';
  }
}

export class LocalPilotRuntimeAttestationError extends Error {
  readonly code = 'LOCAL_PILOT_RUNTIME_ATTESTATION_FAILED';

  constructor() {
    super('Local pilot runtime database attestation failed');
    this.name = 'LocalPilotRuntimeAttestationError';
  }
}

export class LocalPilotIssuerAttestationError extends Error {
  readonly code = 'LOCAL_PILOT_ISSUER_ATTESTATION_FAILED';

  constructor() {
    super('Local pilot issuer database attestation failed');
    this.name = 'LocalPilotIssuerAttestationError';
  }
}

export class LocalPilotMaintenanceCatalogAttestationError extends Error {
  readonly code = 'LOCAL_PILOT_MAINTENANCE_CATALOG_ATTESTATION_FAILED';

  constructor() {
    super('Local pilot maintenance catalog attestation failed');
    this.name = 'LocalPilotMaintenanceCatalogAttestationError';
  }
}

export class LocalPilotProvisioningError extends Error {
  readonly code = 'LOCAL_PILOT_PROVISIONING_FAILED';

  constructor() {
    super('Local pilot household provisioning failed');
    this.name = 'LocalPilotProvisioningError';
  }
}

/**
 * Applies only the standalone pilot migration set. The first SQL on the one
 * acquired client binds the dedicated schema and both externally provisioned
 * service roles; ledger and advisory-lock SQL cannot run before that binding.
 */
export async function applyLocalPilotSqlMigrations(
  provider: MigrationConnectionProvider,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<readonly string[]> {
  try {
    const normalized = normalizeCoordinates(coordinates);
    const boundProvider = new BoundLocalPilotMigrationProvider(provider, normalized);
    return Object.freeze(await applySqlMigrations(boundProvider, PILOT_MIGRATION_DIRECTORY));
  } catch {
    throw new LocalPilotMigrationError();
  }
}

/** Checks a platform-prepared database without creating a migration ledger. */
export async function assertManagedPilotMigrationPreflight(
  provider: MigrationConnectionProvider,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  let normalized: LocalPilotDatabaseCoordinates;
  try {
    normalized = normalizeCoordinates(coordinates);
  } catch {
    throw new ManagedPilotPreflightError('MANAGED_PILOT_TARGET_INVALID');
  }
  try {
    const client = await provider.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await bindMigrationSession(client, normalized, true);
      await assertIndependentPilotDatabase(client, normalized.schemaName);
      const extraPrivileges = await client.query<{ privileges_ok: boolean }>(
        `SELECT ${ownerOnlySchemaAclSql('public_schema.oid', 'public_schema.nspowner')}
           AND NOT EXISTS (
             SELECT FROM pg_catalog.pg_parameter_acl
             WHERE pg_catalog.has_parameter_privilege(current_user, parname, 'SET')
                OR pg_catalog.has_parameter_privilege(current_user, parname, 'ALTER SYSTEM')
           )
           AND NOT EXISTS (
             SELECT FROM pg_catalog.pg_default_acl AS defaults
             CROSS JOIN LATERAL pg_catalog.aclexplode(defaults.defaclacl) AS privilege
             WHERE defaults.defaclrole = current_user::pg_catalog.regrole
               AND defaults.defaclnamespace = 0
               AND privilege.grantee <> defaults.defaclrole
               AND NOT EXISTS (
                 SELECT FROM pg_catalog.aclexplode(pg_catalog.acldefault(
                   -- pg_default_acl uses S for sequences; acldefault uses s.
                   CASE defaults.defaclobjtype WHEN 'S' THEN 's'::pg_catalog."char"
                     ELSE defaults.defaclobjtype END, defaults.defaclrole
                 )) AS built_in
                 WHERE built_in.grantee = privilege.grantee
                   AND built_in.privilege_type = privilege.privilege_type
                   AND (NOT privilege.is_grantable OR built_in.is_grantable)
               )
           ) AS privileges_ok
         FROM pg_catalog.pg_namespace AS public_schema WHERE public_schema.nspname = 'public'`,
      );
      if (extraPrivileges.rows.length !== 1 || extraPrivileges.rows[0]?.privileges_ok !== true) {
        throw new ManagedPilotPreflightError('MANAGED_PILOT_ROLE_OR_ACL_INVALID');
      }
      await client.query('ROLLBACK');
    } finally {
      // Closing the one-shot session also rolls back a failed transaction and its settings.
      await client.release(true);
    }
  } catch (error) {
    if (error instanceof ManagedPilotPreflightError) throw error;
    if (error === UNSAFE_CONNECTION)
      throw new ManagedPilotPreflightError('MANAGED_PILOT_CATALOG_INVALID');
    throw new ManagedPilotPreflightError('MANAGED_PILOT_PREFLIGHT_FAILED');
  }
}

/**
 * Creates the complete authority root for the future standalone local pilot.
 *
 * This is an offline migrator-only primitive, not an application entrypoint or
 * authenticator. It accepts no names, proofs, credentials, text, third member,
 * channel, provider, or session state. The exact installed contract must live
 * in an otherwise empty dedicated database. Any pre-existing pilot row is a
 * fixed failure and is never adopted, overwritten, deleted, or replayed.
 */
export async function provisionLocalPilotHousehold(
  provider: MigrationConnectionProvider,
  coordinates: LocalPilotDatabaseCoordinates,
  descriptor: LocalPilotProvisioningDescriptor,
): Promise<LocalPilotProvisioningResult> {
  let client: MigrationClient | undefined;
  let transactionOpen = false;
  let commitStarted = false;
  let failure = false;
  let result: LocalPilotProvisioningResult | undefined;

  try {
    const normalizedCoordinates = normalizeCoordinates(coordinates);
    const normalizedDescriptor = normalizeProvisioningDescriptor(descriptor);
    client = await provider.connect();
    await bindMigrationSession(client, normalizedCoordinates);
    await assertInstalledSchemaContract(client, normalizedCoordinates);
    await assertExactPilotMigrationLedger(client);

    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    transactionOpen = true;
    await client.query(`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1))`, [
      PROVISIONING_LOCK,
    ]);
    await client.query(
      `LOCK TABLE
         local_pilot_households,
         local_pilot_members,
         local_pilot_login_proofs,
         local_pilot_conversations,
         local_pilot_turns,
         local_pilot_deletion_requests,
         local_pilot_purge_receipts,
         local_pilot_child_profile_revisions,
         local_pilot_asq3_reports,
         local_pilot_child_toys,
         local_pilot_child_toy_ability_links,
         local_pilot_child_toy_challenges,
         local_pilot_child_toy_play_events,
         local_pilot_child_books,
         local_pilot_child_book_goals,
         local_pilot_child_book_reading_events,
         local_pilot_child_growth_journals,
         local_pilot_private_review_audit,
         local_pilot_member_role_events,
         local_pilot_accounts
       IN ACCESS EXCLUSIVE MODE`,
    );
    await assertInstalledSchemaContract(client, normalizedCoordinates);
    await assertExactPilotMigrationLedger(client);
    await assertIndependentPilotDatabase(client, normalizedCoordinates.schemaName);

    // FORCE RLS correctly applies to the owner. Exclusive table locks make the
    // temporary owner-visibility window unobservable; rollback restores every
    // flag atomically if any emptiness or integrity check fails.
    await setPilotForceRls(client, false);
    await assertEmptyPilotAuthority(client);
    await setPilotForceRls(client, true);

    const householdInsert = await client.query(
      `INSERT INTO local_pilot_households (id)
       VALUES ($1)`,
      [normalizedDescriptor.householdId],
    );
    if (householdInsert.command !== 'INSERT' || householdInsert.rowCount !== 1) {
      throw UNSAFE_CONNECTION;
    }
    const memberInsert = await client.query(
      `INSERT INTO local_pilot_members (id, household_id, relationship, role, system_admin)
       VALUES
         ($1, $2, 'husband', 'co_guardian', true),
         ($3, $2, 'wife', 'primary_guardian', false)`,
      [
        normalizedDescriptor.husbandMemberId,
        normalizedDescriptor.householdId,
        normalizedDescriptor.wifeMemberId,
      ],
    );
    if (memberInsert.command !== 'INSERT' || memberInsert.rowCount !== 2) {
      throw UNSAFE_CONNECTION;
    }

    await setPilotForceRls(client, false);
    await assertExactProvisionedAuthority(client, normalizedDescriptor);
    await setPilotForceRls(client, true);
    await assertInstalledSchemaContract(client, normalizedCoordinates);
    await assertExactPilotMigrationLedger(client);
    await assertIndependentPilotDatabase(client, normalizedCoordinates.schemaName);

    commitStarted = true;
    transactionOpen = false;
    const committed = await client.query('COMMIT');
    if (committed.command !== 'COMMIT') throw UNSAFE_CONNECTION;
    result = Object.freeze({ state: 'created' as const, ...normalizedDescriptor });
  } catch {
    failure = true;
    if (client !== undefined && transactionOpen && !commitStarted) {
      try {
        const rolledBack = await client.query('ROLLBACK');
        if (rolledBack.command !== 'ROLLBACK') failure = true;
      } catch {
        failure = true;
      }
    }
  }

  if (client !== undefined) {
    try {
      await client.release(ONE_SHOT_PROVISIONING_CONNECTION);
    } catch {
      failure = true;
    }
  }
  if (failure || result === undefined) throw new LocalPilotProvisioningError();
  return result;
}

/**
 * Read-only startup proof for a connection authenticated directly as the
 * candidate runtime role. It never SET ROLEs, changes search_path, or supplies
 * principal scope. A successful result is an environment contract, not user
 * authentication or release approval.
 */
export async function assertLocalPilotRuntimeContract(
  database: Queryable,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  try {
    const normalized = normalizeCoordinates(coordinates);
    const result = await database.query<{ contract_ok: boolean }>(
      runtimeAttestationSql(),
      runtimeAttestationValues(normalized, true),
    );
    if (result.rows.length !== 1 || result.rows[0]?.contract_ok !== true) failRuntime();
  } catch {
    throw new LocalPilotRuntimeAttestationError();
  }
}

/** Read-only exact-catalog proof for the separately credentialed offline issuer. */
export async function assertLocalPilotIssuerContract(
  database: Queryable,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  try {
    const normalized = normalizeCoordinates(coordinates);
    const catalog = await database.query<{ contract_ok: boolean }>(
      runtimeAttestationSql(),
      runtimeAttestationValues(normalized, false),
    );
    if (catalog.rows.length !== 1 || catalog.rows[0]?.contract_ok !== true) {
      throw UNSAFE_CONNECTION;
    }
    const identity = await database.query<{ identity_ok: boolean }>(
      `SELECT current_user = session_user
              AND current_user = $1
              AND pg_catalog.current_setting('role') = 'none'
              AND pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($2)
              AND pg_catalog.current_schemas(false)::text[] = ARRAY[$2]::text[]
              AND NULLIF(pg_catalog.current_setting('app.household_id', true), '') IS NULL
              AND NULLIF(pg_catalog.current_setting('app.member_id', true), '') IS NULL
              AS identity_ok`,
      [normalized.issuerRole, normalized.schemaName],
    );
    if (identity.rows.length !== 1 || identity.rows[0]?.identity_ok !== true) {
      throw UNSAFE_CONNECTION;
    }
  } catch {
    throw new LocalPilotIssuerAttestationError();
  }
}

/**
 * Read-only full-catalog proof for the direct recovery-only maintenance login.
 * The destructive routine caller performs its separate exact session-user
 * check in the same transaction immediately after this proof.
 */
export async function assertLocalPilotMaintenanceCatalogContract(
  database: Queryable,
  coordinates: LocalPilotDatabaseCoordinates,
  contract:
    | 'report-object-writes'
    | 'knowledge-catalog'
    | 'background-jobs'
    | 'report-uploads'
    | 'report-review'
    | 'push-subscriptions' = 'push-subscriptions',
): Promise<void> {
  try {
    const normalized = normalizeCoordinates(coordinates);
    const catalog = await database.query<{ contract_ok: boolean }>(
      runtimeAttestationSql(),
      runtimeAttestationValues(normalized, false, contract),
    );
    if (catalog.rows.length !== 1 || catalog.rows[0]?.contract_ok !== true) {
      throw UNSAFE_CONNECTION;
    }
  } catch {
    throw new LocalPilotMaintenanceCatalogAttestationError();
  }
}

/**
 * Adds a same-transaction runtime-session check to an existing principal
 * transaction port. The wrapped port establishes transaction-local principal
 * settings first; this wrapper then verifies the same connection before the
 * caller's operation. Neither layer authenticates the supplied principal.
 */
export class LocalPilotPrincipalTransactionPort implements PrincipalTransactionPort {
  readonly #coordinates: LocalPilotDatabaseCoordinates;
  readonly #transactions: IsolatedPrincipalTransactionPort;

  constructor(
    transactions: IsolatedPrincipalTransactionPort,
    coordinates: LocalPilotDatabaseCoordinates,
  ) {
    try {
      if (
        typeof transactions !== 'object' ||
        transactions === null ||
        transactions.connectionDisposition !== 'destroy' ||
        typeof transactions.withPrincipalTransaction !== 'function'
      ) {
        failRuntime();
      }
      this.#transactions = transactions;
      this.#coordinates = normalizeCoordinates(coordinates);
    } catch {
      throw new LocalPilotRuntimeAttestationError();
    }
  }

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
    options: PrincipalTransactionOptions = {},
  ): Promise<T> {
    let operationStarted = false;
    try {
      return await this.#transactions.withPrincipalTransaction(
        scope,
        async (transaction) => {
          await assertBoundRuntimeSession(transaction, this.#coordinates, scope);
          options.signal?.throwIfAborted();
          operationStarted = true;
          return await operation(transaction);
        },
        options,
      );
    } catch (error) {
      if (!operationStarted) throw new LocalPilotRuntimeAttestationError();
      throw error;
    }
  }
}

class BoundLocalPilotMigrationProvider implements MigrationConnectionProvider {
  constructor(
    private readonly provider: MigrationConnectionProvider,
    private readonly coordinates: LocalPilotDatabaseCoordinates,
  ) {}

  async connect(): Promise<MigrationClient> {
    let client: MigrationClient | undefined;
    try {
      client = await this.provider.connect();
      await bindMigrationSession(client, this.coordinates);
      return new BoundLocalPilotMigrationClient(client, this.coordinates);
    } catch (error) {
      if (client !== undefined) {
        try {
          await client.release(connectionFailure(error));
        } catch {
          // The public caller receives one fixed migration error. A failed
          // release cannot make this connection reusable.
        }
      }
      throw error;
    }
  }
}

class BoundLocalPilotMigrationClient implements MigrationClient {
  #released = false;

  constructor(
    private readonly client: MigrationClient,
    private readonly coordinates: LocalPilotDatabaseCoordinates,
  ) {}

  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    return this.client.query<R>(text, values);
  }

  async release(error?: Error | boolean): Promise<void> {
    if (this.#released) throw UNSAFE_CONNECTION;
    this.#released = true;
    if (error !== undefined) {
      await this.client.release(error);
      return;
    }

    try {
      await assertInstalledSchemaContract(this.client, this.coordinates);
      await this.client.query(`RESET app.local_pilot_issuer_role`);
      await this.client.query(`RESET app.local_pilot_maintenance_role`);
      await this.client.query(`RESET app.local_pilot_runtime_role`);
      await this.client.query(`RESET app.local_pilot_schema`);
      await this.client.query(`SELECT pg_catalog.set_config('search_path', 'pg_catalog', false)`);
      const verified = await this.client.query<{
        coordinates_cleared: boolean;
        neutral_search_path: boolean;
      }>(
        `SELECT
           NULLIF(pg_catalog.current_setting('app.local_pilot_runtime_role', true), '') IS NULL
             AND NULLIF(pg_catalog.current_setting('app.local_pilot_issuer_role', true), '') IS NULL
             AND NULLIF(
               pg_catalog.current_setting('app.local_pilot_maintenance_role', true), ''
             ) IS NULL
             AND NULLIF(pg_catalog.current_setting('app.local_pilot_schema', true), '') IS NULL
             AS coordinates_cleared,
           pg_catalog.current_schemas(false)::text[] = ARRAY['pg_catalog']::text[]
             AS neutral_search_path`,
      );
      if (
        verified.rows.length !== 1 ||
        verified.rows[0]?.coordinates_cleared !== true ||
        verified.rows[0]?.neutral_search_path !== true
      ) {
        throw UNSAFE_CONNECTION;
      }
    } catch (cleanupError) {
      try {
        await this.client.release(connectionFailure(cleanupError));
      } catch {
        // Preserve the cleanup failure; the connection was never released as
        // reusable by this wrapper.
      }
      throw cleanupError;
    }

    // Migrator connections are intentionally one-shot even after successful
    // neutralization. This removes any dependence on undocumented session
    // state or an indeterminate driver cleanup outcome.
    await this.client.release(UNSAFE_CONNECTION);
  }
}

async function assertExactPilotMigrationLedger(client: MigrationClient): Promise<void> {
  await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS);
}

async function assertExactStopUsePilotMigrationLedger(client: MigrationClient): Promise<void> {
  await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 2));
}

async function assertExactLegacyPilotMigrationLedger(client: MigrationClient): Promise<void> {
  await assertExactPilotMigrationLedgerNames(client, [PILOT_CONTRACT_MIGRATIONS[0]]);
}

async function assertExactPilotMigrationLedgerNames(
  client: MigrationClient,
  names: readonly string[],
): Promise<void> {
  const expected: Array<readonly [string, string]> = [];
  for (const name of names) {
    const migration = await readFile(`${PILOT_MIGRATION_DIRECTORY}${name}`, 'utf8');
    expected.push([name, createHash('sha256').update(migration, 'utf8').digest('hex')]);
  }
  const ledger = await client.query<{ ledger_ok: boolean }>(
    `SELECT COALESCE(
              pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_array(ledger.name, ledger.checksum)
                ORDER BY ledger.name
              ),
              '[]'::jsonb
            ) = $1::jsonb
            AND COALESCE(bool_and(ledger.applied_at <= clock_timestamp()), false)
            AS ledger_ok
     FROM schema_migrations AS ledger`,
    [JSON.stringify(expected)],
  );
  if (ledger.rows.length !== 1 || ledger.rows[0]?.ledger_ok !== true) {
    throw new ManagedPilotPreflightError('MANAGED_PILOT_LEDGER_INVALID');
  }
}

async function assertIndependentPilotDatabase(
  client: MigrationClient,
  schemaName: string,
): Promise<void> {
  const boundary = await client.query<{ boundary_ok: boolean }>(
    `WITH target_schema AS (
       SELECT namespace.oid
       FROM pg_catalog.pg_namespace AS namespace
       WHERE namespace.nspname = $1
     ),
     public_schema AS (
       SELECT namespace.oid
       FROM pg_catalog.pg_namespace AS namespace
       WHERE namespace.nspname = 'public'
     )
     SELECT (
       current_user = session_user
       AND pg_catalog.pg_get_userbyid(
             (SELECT database.datdba
              FROM pg_catalog.pg_database AS database
              WHERE database.datname = pg_catalog.current_database())
           ) = current_user
       AND (SELECT count(*) FROM target_schema) = 1
       AND (SELECT count(*) FROM public_schema) = 1
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_namespace AS namespace
         WHERE namespace.oid <> (SELECT oid FROM target_schema)
           AND namespace.nspname <> 'public'
           AND namespace.nspname <> 'information_schema'
           AND namespace.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
       )
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_class AS relation
         WHERE relation.relnamespace = (SELECT oid FROM public_schema)
       )
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_proc AS routine
         WHERE routine.pronamespace = (SELECT oid FROM public_schema)
       )
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_type AS type_row
         WHERE type_row.typnamespace = (SELECT oid FROM public_schema)
       )
       AND ${noAuxiliarySchemaObjectsSql('(SELECT oid FROM public_schema)')}
     ) AS boundary_ok`,
    [schemaName],
  );
  if (boundary.rows.length !== 1 || boundary.rows[0]?.boundary_ok !== true) {
    throw UNSAFE_CONNECTION;
  }
}

async function setPilotForceRls(client: MigrationClient, force: boolean): Promise<void> {
  const action = force ? 'FORCE' : 'NO FORCE';
  for (const relation of [
    'local_pilot_households',
    'local_pilot_members',
    'local_pilot_login_proofs',
    'local_pilot_conversations',
    'local_pilot_turns',
    'local_pilot_deletion_requests',
    'local_pilot_purge_receipts',
    'local_pilot_child_profile_revisions',
    'local_pilot_asq3_reports',
    'local_pilot_child_toys',
    'local_pilot_child_toy_ability_links',
    'local_pilot_child_toy_challenges',
    'local_pilot_child_toy_play_events',
    'local_pilot_child_books',
    'local_pilot_child_book_goals',
    'local_pilot_child_book_reading_events',
    'local_pilot_child_growth_journals',
    'local_pilot_review_work_items',
    'local_pilot_review_work_item_reads',
    'local_pilot_review_reconcile_leases',
    'local_pilot_member_role_events',
    'local_pilot_private_review_audit',
    'local_pilot_accounts',
  ] as const) {
    const altered = await client.query(`ALTER TABLE ${relation} ${action} ROW LEVEL SECURITY`);
    if (altered.command !== 'ALTER') throw UNSAFE_CONNECTION;
  }
}

async function assertEmptyPilotAuthority(client: MigrationClient): Promise<void> {
  const empty = await client.query<{ empty_boundary: boolean }>(
    `SELECT
       NOT EXISTS (SELECT 1 FROM local_pilot_households LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_members LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_login_proofs LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_conversations LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_turns LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_deletion_requests LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_purge_receipts LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_profile_revisions LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_asq3_reports LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toys LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toy_ability_links LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toy_challenges LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toy_play_events LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_books LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_book_goals LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_book_reading_events LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_growth_journals LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_review_work_items LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_review_work_item_reads LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_review_reconcile_leases LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_private_review_audit LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_member_role_events LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_accounts LIMIT 1)
       AS empty_boundary`,
  );
  if (empty.rows.length !== 1 || empty.rows[0]?.empty_boundary !== true) {
    throw UNSAFE_CONNECTION;
  }
}

async function assertExactProvisionedAuthority(
  client: MigrationClient,
  descriptor: LocalPilotProvisioningDescriptor,
): Promise<void> {
  const exact = await client.query<{ exact_authority: boolean }>(
    `SELECT
       (
         SELECT count(*) = 1
                AND bool_and(household.id = $1)
                AND bool_and(household.status = 'active')
                AND bool_and(household.stop_use_epoch = 0)
                AND bool_and(household.created_at <= household.updated_at)
         FROM local_pilot_households AS household
       )
       AND (
         SELECT count(*) = 2
                AND count(*) FILTER (
                      WHERE member.id = $2
                        AND member.household_id = $1
                        AND member.relationship = 'husband' AND member.role = 'co_guardian' AND member.system_admin
                    ) = 1
                AND count(*) FILTER (
                      WHERE member.id = $3
                        AND member.household_id = $1
                        AND member.relationship = 'wife' AND member.role = 'primary_guardian' AND NOT member.system_admin
                    ) = 1
                AND bool_and(member.status = 'active')
                AND bool_and(member.version = 1)
                AND bool_and(member.revoked_at IS NULL)
                AND bool_and(member.created_at <= member.updated_at)
         FROM local_pilot_members AS member
       )
       AND NOT EXISTS (SELECT 1 FROM local_pilot_login_proofs LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_conversations LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_turns LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_deletion_requests LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_purge_receipts LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_profile_revisions LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_asq3_reports LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toys LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toy_ability_links LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toy_challenges LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_toy_play_events LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_books LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_book_goals LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_book_reading_events LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_child_growth_journals LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_review_work_items LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_review_work_item_reads LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_review_reconcile_leases LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_private_review_audit LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM local_pilot_member_role_events LIMIT 1)
       AND (
         SELECT count(*) = 2
                AND count(*) FILTER (WHERE account.member_id = $2) = 1
                AND count(*) FILTER (WHERE account.member_id = $3) = 1
                AND bool_and(account.household_id = $1 AND account.status = 'pending' AND account.auth_version = 1)
         FROM local_pilot_accounts AS account
       )
       AS exact_authority`,
    [descriptor.householdId, descriptor.husbandMemberId, descriptor.wifeMemberId],
  );
  if (exact.rows.length !== 1 || exact.rows[0]?.exact_authority !== true) {
    throw UNSAFE_CONNECTION;
  }
}

function normalizeProvisioningDescriptor(
  descriptor: LocalPilotProvisioningDescriptor,
): LocalPilotProvisioningDescriptor {
  if (!isExactRecord(descriptor, PROVISIONING_DESCRIPTOR_KEYS)) throw UNSAFE_CONNECTION;
  const { householdId, husbandMemberId, wifeMemberId } = descriptor;
  if (
    typeof householdId !== 'string' ||
    typeof husbandMemberId !== 'string' ||
    typeof wifeMemberId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(householdId) ||
    !OPAQUE_ID_PATTERN.test(husbandMemberId) ||
    !OPAQUE_ID_PATTERN.test(wifeMemberId) ||
    new Set([householdId, husbandMemberId, wifeMemberId]).size !== 3
  ) {
    throw UNSAFE_CONNECTION;
  }
  return Object.freeze({ householdId, husbandMemberId, wifeMemberId });
}

async function assertInstalledSchemaContract(
  client: MigrationClient,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  const result = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false),
  );
  if (result.rows.length !== 1 || result.rows[0]?.contract_ok !== true) {
    throw UNSAFE_CONNECTION;
  }
}

async function bindMigrationSession(
  client: MigrationClient,
  coordinates: LocalPilotDatabaseCoordinates,
  verifyBootstrapLedger = false,
): Promise<void> {
  await client.query(
    `SELECT
       pg_catalog.set_config('search_path', pg_catalog.quote_ident($1), false),
       pg_catalog.set_config('app.local_pilot_schema', $1, false),
       pg_catalog.set_config('app.local_pilot_runtime_role', $2, false),
       pg_catalog.set_config('app.local_pilot_issuer_role', $3, false),
       pg_catalog.set_config('app.local_pilot_maintenance_role', $4, false)`,
    [
      coordinates.schemaName,
      coordinates.runtimeRole,
      coordinates.issuerRole,
      coordinates.maintenanceRole,
    ],
  );
  const verified = await client.query<{
    empty_schema_ok: boolean;
    exact_path: boolean;
    exact_role: boolean;
    exact_schema: boolean;
    ledger_only_schema_ok: boolean;
    migration_role_ok: boolean;
    runtime_role_ok: boolean;
    issuer_role_ok: boolean;
    maintenance_role_ok: boolean;
  }>(migrationBootstrapAttestationSql(), [
    coordinates.schemaName,
    coordinates.runtimeRole,
    coordinates.issuerRole,
    coordinates.maintenanceRole,
    JSON.stringify(
      EXPECTED_COLUMNS.filter(([relationName]) => relationName === 'schema_migrations'),
    ),
    JSON.stringify(
      EXPECTED_CONSTRAINTS.filter(([relationName]) => relationName === 'schema_migrations'),
    ),
    JSON.stringify(
      EXPECTED_INDEXES.filter(([relationName]) => relationName === 'schema_migrations'),
    ),
  ]);
  const state = verified.rows[0];
  if (verified.rows.length !== 1 || !state) {
    throw new ManagedPilotPreflightError('MANAGED_PILOT_TARGET_INVALID');
  }
  if (state.migration_role_ok !== true) {
    throw new ManagedPilotPreflightError('MANAGED_PILOT_OWNER_OR_MEMBERSHIP_INVALID');
  }
  if (state.exact_path !== true || state.exact_schema !== true || state.exact_role !== true) {
    throw new ManagedPilotPreflightError('MANAGED_PILOT_TARGET_INVALID');
  }
  if (
    state.runtime_role_ok !== true ||
    state.issuer_role_ok !== true ||
    state.maintenance_role_ok !== true
  ) {
    throw new ManagedPilotPreflightError('MANAGED_PILOT_ROLE_OR_ACL_INVALID');
  }
  if (state.empty_schema_ok) return;
  if (state.ledger_only_schema_ok) {
    if (verifyBootstrapLedger) {
      const ledger = await client.query<{ empty_ledger: boolean }>(
        'SELECT NOT EXISTS (SELECT FROM schema_migrations) AS empty_ledger',
      );
      if (ledger.rows.length !== 1 || ledger.rows[0]?.empty_ledger !== true) {
        throw new ManagedPilotPreflightError('MANAGED_PILOT_LEDGER_INVALID');
      }
    }
    return;
  }

  const current = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false),
  );
  if (current.rows.length === 1 && current.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedger(client);
    return;
  }

  const review = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'report-review'),
  );
  if (review.rows.length === 1 && review.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 33));
    return;
  }

  const uploads = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'report-uploads'),
  );
  if (uploads.rows.length === 1 && uploads.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 32));
    return;
  }

  const jobs = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'background-jobs'),
  );
  if (jobs.rows.length === 1 && jobs.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 31));
    return;
  }

  const knowledge = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'knowledge-catalog'),
  );
  if (knowledge.rows.length === 1 && knowledge.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 30));
    return;
  }

  const objectWritesV29 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'report-object-writes'),
  );
  if (objectWritesV29.rows.length === 1 && objectWritesV29.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 29));
    return;
  }

  const sourceLocationsV28 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'report-source-locations'),
  );
  if (sourceLocationsV28.rows.length === 1 && sourceLocationsV28.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 28));
    return;
  }

  const webRecoveryV27 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'web-recovery'),
  );
  if (webRecoveryV27.rows.length === 1 && webRecoveryV27.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 27));
    return;
  }

  const privateReviewV26 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'private-review'),
  );
  if (privateReviewV26.rows.length === 1 && privateReviewV26.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 26));
    return;
  }

  const passkeysV25 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'web-passkeys'),
  );
  if (passkeysV25.rows.length === 1 && passkeysV25.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 25));
    return;
  }

  const claimsV24 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'account-claims'),
  );
  if (claimsV24.rows.length === 1 && claimsV24.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 24));
    return;
  }

  const accountsV23 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'member-accounts'),
  );
  if (accountsV23.rows.length === 1 && accountsV23.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 23));
    return;
  }

  const governanceV22 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'member-governance'),
  );
  if (governanceV22.rows.length === 1 && governanceV22.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 22));
    return;
  }

  const growthAuthorityV21 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'growth-authority'),
  );
  if (growthAuthorityV21.rows.length === 1 && growthAuthorityV21.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 21));
    return;
  }

  const reportAuthorityV20 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'report-authority'),
  );
  if (reportAuthorityV20.rows.length === 1 && reportAuthorityV20.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 20));
    return;
  }

  const memberAuthorityV19 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'member-authority'),
  );
  if (memberAuthorityV19.rows.length === 1 && memberAuthorityV19.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 19));
    return;
  }

  const reviewWorkItemsV18 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'review-work-items'),
  );
  if (reviewWorkItemsV18.rows.length === 1 && reviewWorkItemsV18.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 18));
    return;
  }

  const structuredDocumentLineageV17 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'structured-document-lineage'),
  );
  if (
    structuredDocumentLineageV17.rows.length === 1 &&
    structuredDocumentLineageV17.rows[0]?.contract_ok === true
  ) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 17));
    return;
  }

  const childGrowthJournalsV16 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'child-growth-journals'),
  );
  if (
    childGrowthJournalsV16.rows.length === 1 &&
    childGrowthJournalsV16.rows[0]?.contract_ok === true
  ) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 16));
    return;
  }

  const presentationFailureCodeV15 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'presentation-failure-code'),
  );
  if (
    presentationFailureCodeV15.rows.length === 1 &&
    presentationFailureCodeV15.rows[0]?.contract_ok === true
  ) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 15));
    return;
  }

  const healthExamDeletionV14 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'health-exam-deletion'),
  );
  if (
    healthExamDeletionV14.rows.length === 1 &&
    healthExamDeletionV14.rows[0]?.contract_ok === true
  ) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 14));
    return;
  }

  const childResourcesV13 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'child-resources'),
  );
  if (childResourcesV13.rows.length === 1 && childResourcesV13.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 13));
    return;
  }

  const childResourcesV12 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'child-resources-v12'),
  );
  if (childResourcesV12.rows.length === 1 && childResourcesV12.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 12));
    return;
  }

  const asq3Deletion = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'asq3-deletion'),
  );
  if (asq3Deletion.rows.length === 1 && asq3Deletion.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 11));
    return;
  }

  const structuredDocuments = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'structured-documents'),
  );
  if (structuredDocuments.rows.length === 1 && structuredDocuments.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 10));
    return;
  }

  const asq3Guided = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'asq3-guided'),
  );
  if (asq3Guided.rows.length === 1 && asq3Guided.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 9));
    return;
  }

  const asq3 = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'asq3'),
  );
  if (asq3.rows.length === 1 && asq3.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 8));
    return;
  }

  const conversationRowLock = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'conversation-row-lock'),
  );
  if (conversationRowLock.rows.length === 1 && conversationRowLock.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 7));
    return;
  }

  const lifecycle = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'lifecycle'),
  );
  if (lifecycle.rows.length === 1 && lifecycle.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 6));
    return;
  }

  const conversation = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'conversation'),
  );
  if (conversation.rows.length === 1 && conversation.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 5));
    return;
  }

  const profile = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'profile'),
  );
  if (profile.rows.length === 1 && profile.rows[0]?.contract_ok === true) {
    await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 4));
    return;
  }

  const installed = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'purge'),
  );
  if (installed.rows.length === 1 && installed.rows[0]?.contract_ok === true) {
    if (verifyBootstrapLedger) {
      await assertExactPilotMigrationLedgerNames(client, PILOT_CONTRACT_MIGRATIONS.slice(0, 3));
    }
    return;
  }

  const stopUse = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'stop-use'),
  );
  if (stopUse.rows.length === 1 && stopUse.rows[0]?.contract_ok === true) {
    await assertExactStopUsePilotMigrationLedger(client);
    return;
  }

  const legacy = await client.query<{ contract_ok: boolean }>(
    runtimeAttestationSql(),
    runtimeAttestationValues(coordinates, false, 'legacy'),
  );
  if (legacy.rows.length !== 1 || legacy.rows[0]?.contract_ok !== true) throw UNSAFE_CONNECTION;
  await assertExactLegacyPilotMigrationLedger(client);
}

async function assertBoundRuntimeSession(
  transaction: Queryable,
  coordinates: LocalPilotDatabaseCoordinates,
  scope: PrincipalTransactionScope,
): Promise<void> {
  const result = await transaction.query<{ contract_ok: boolean }>(
    `SELECT
       current_user = session_user
       AND current_user = $1
       AND pg_catalog.current_setting('role') = 'none'
       AND pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($2)
       AND pg_catalog.current_schemas(false)::text[] = ARRAY[$2]::text[]
       AND NULLIF(pg_catalog.current_setting('app.household_id', true), '') = $3
       AND NULLIF(pg_catalog.current_setting('app.member_id', true), '') = $4
       AS contract_ok`,
    [coordinates.runtimeRole, coordinates.schemaName, scope.householdId, scope.memberId],
  );
  if (result.rows.length !== 1 || result.rows[0]?.contract_ok !== true) failRuntime();
}

function migrationBootstrapAttestationSql(): string {
  return `WITH migration_role AS (
            SELECT role.*
            FROM pg_catalog.pg_roles AS role
            WHERE role.oid = current_user::pg_catalog.regrole
          ),
          runtime_role AS (
            SELECT role.*
            FROM pg_catalog.pg_roles AS role
            WHERE role.rolname = $2
          ),
          issuer_role AS (
            SELECT role.*
            FROM pg_catalog.pg_roles AS role
            WHERE role.rolname = $3
          ),
          maintenance_role AS (
            SELECT role.*
            FROM pg_catalog.pg_roles AS role
            WHERE role.rolname = $4
          ),
          target_schema AS (
            SELECT namespace.*
            FROM pg_catalog.pg_namespace AS namespace
            WHERE namespace.nspname = $1
          ),
          target_database AS (
            SELECT database.*
            FROM pg_catalog.pg_database AS database
            WHERE database.datname = pg_catalog.current_database()
          ),
          ${WORKER_ROLE_CTES}
          SELECT
            pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($1)
              AND pg_catalog.current_schemas(false)::text[] = ARRAY[$1]::text[]
              AS exact_path,
            pg_catalog.current_setting('app.local_pilot_schema', true) = $1
              AS exact_schema,
            pg_catalog.current_setting('app.local_pilot_runtime_role', true) = $2
              AND pg_catalog.current_setting('app.local_pilot_issuer_role', true) = $3
              AND pg_catalog.current_setting('app.local_pilot_maintenance_role', true) = $4
              AS exact_role,
            current_user = session_user
              AND pg_catalog.current_setting('role') = 'none'
              AND migration.rolcanlogin
              AND NOT migration.rolsuper
              AND NOT migration.rolbypassrls
              AND NOT migration.rolcreatedb
              AND NOT migration.rolcreaterole
              AND NOT migration.rolinherit
              AND NOT migration.rolreplication
              AND schema.nspowner = migration.oid
              AND database.datdba = migration.oid
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_auth_members AS membership
                WHERE membership.member IN (
                        migration.oid,
                        schema.nspowner,
                        database.datdba,
                        runtime.oid,
                        issuer.oid,
                        maintenance.oid
                      )
                   OR membership.roleid IN (
                        migration.oid,
                        schema.nspowner,
                        database.datdba,
                        runtime.oid,
                        issuer.oid,
                        maintenance.oid
                      )
              )
              AS migration_role_ok,
            (SELECT ok FROM worker_boundary) AND runtime.rolcanlogin
              AND runtime.oid <> migration.oid
              AND runtime.oid <> issuer.oid
              AND runtime.oid <> schema.nspowner
              AND runtime.oid <> database.datdba
              AND NOT runtime.rolsuper
              AND NOT runtime.rolbypassrls
              AND NOT runtime.rolcreatedb
              AND NOT runtime.rolcreaterole
              AND NOT runtime.rolinherit
              AND NOT runtime.rolreplication
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_auth_members AS membership
                WHERE membership.member = runtime.oid OR membership.roleid = runtime.oid
              )
              AND NOT pg_catalog.pg_has_role(runtime.oid, schema.nspowner, 'MEMBER')
              AND NOT pg_catalog.pg_has_role(runtime.oid, database.datdba, 'MEMBER')
              AND pg_catalog.has_database_privilege(runtime.oid, database.oid, 'CONNECT')
              AND NOT pg_catalog.has_database_privilege(runtime.oid, database.oid, 'CREATE')
              AND NOT pg_catalog.has_database_privilege(runtime.oid, database.oid, 'TEMP')
              AND NOT pg_catalog.has_schema_privilege(runtime.oid, schema.oid, 'CREATE')
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_parameter_acl AS parameter_acl
                WHERE pg_catalog.has_parameter_privilege(
                        runtime.oid,
                        parameter_acl.parname,
                        'SET'
                      )
                   OR pg_catalog.has_parameter_privilege(
                        runtime.oid,
                        parameter_acl.parname,
                        'ALTER SYSTEM'
                      )
              )
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_db_role_setting AS role_setting
                WHERE role_setting.setrole = runtime.oid
              )
              AND (
                SELECT count(*) = 1
                       AND bool_and(privilege.privilege_type = 'CONNECT')
                       AND bool_and(NOT privilege.is_grantable)
                FROM pg_catalog.aclexplode(database.datacl) AS privilege
                WHERE privilege.grantee = runtime.oid
              )
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.aclexplode(database.datacl) AS privilege
                WHERE privilege.grantee = 0
                   OR privilege.grantee NOT IN (
                        runtime.oid,
                        issuer.oid,
                        maintenance.oid,
                        schema.nspowner,
                        database.datdba
                      ) AND privilege.grantee NOT IN (SELECT oid FROM worker_role)
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_namespace AS other_schema
                WHERE other_schema.oid <> schema.oid
                  AND other_schema.nspname <> 'pg_catalog'
                  AND other_schema.nspname <> 'information_schema'
                  AND other_schema.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
                  AND (
                    pg_catalog.has_schema_privilege(runtime.oid, other_schema.oid, 'USAGE')
                    OR pg_catalog.has_schema_privilege(runtime.oid, other_schema.oid, 'CREATE')
                  )
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
                WHERE privilege.grantee = runtime.oid
                  AND relation.relnamespace <> schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
                CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
                WHERE privilege.grantee = runtime.oid
                  AND relation.relnamespace <> schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_proc AS routine
                CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
                WHERE privilege.grantee = runtime.oid
                  AND routine.pronamespace <> schema.oid
              )
              AS runtime_role_ok,
            issuer.rolcanlogin
              AND issuer.oid <> migration.oid
              AND issuer.oid <> runtime.oid
              AND issuer.oid <> schema.nspowner
              AND issuer.oid <> database.datdba
              AND NOT issuer.rolsuper
              AND NOT issuer.rolbypassrls
              AND NOT issuer.rolcreatedb
              AND NOT issuer.rolcreaterole
              AND NOT issuer.rolinherit
              AND NOT issuer.rolreplication
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_auth_members AS membership
                WHERE membership.member IN (runtime.oid, issuer.oid)
                   OR membership.roleid IN (runtime.oid, issuer.oid)
              )
              AND NOT pg_catalog.pg_has_role(issuer.oid, schema.nspowner, 'MEMBER')
              AND NOT pg_catalog.pg_has_role(issuer.oid, database.datdba, 'MEMBER')
              AND pg_catalog.has_database_privilege(issuer.oid, database.oid, 'CONNECT')
              AND NOT pg_catalog.has_database_privilege(issuer.oid, database.oid, 'CREATE')
              AND NOT pg_catalog.has_database_privilege(issuer.oid, database.oid, 'TEMP')
              AND NOT pg_catalog.has_schema_privilege(issuer.oid, schema.oid, 'CREATE')
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_parameter_acl AS parameter_acl
                WHERE pg_catalog.has_parameter_privilege(
                        issuer.oid,
                        parameter_acl.parname,
                        'SET'
                      )
                   OR pg_catalog.has_parameter_privilege(
                        issuer.oid,
                        parameter_acl.parname,
                        'ALTER SYSTEM'
                      )
              )
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_db_role_setting AS role_setting
                WHERE role_setting.setrole = issuer.oid
              )
              AND (
                SELECT count(*) = 1
                       AND bool_and(privilege.privilege_type = 'CONNECT')
                       AND bool_and(NOT privilege.is_grantable)
                FROM pg_catalog.aclexplode(database.datacl) AS privilege
                WHERE privilege.grantee = issuer.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_namespace AS other_schema
                WHERE other_schema.oid <> schema.oid
                  AND other_schema.nspname <> 'pg_catalog'
                  AND other_schema.nspname <> 'information_schema'
                  AND other_schema.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
                  AND (
                    pg_catalog.has_schema_privilege(issuer.oid, other_schema.oid, 'USAGE')
                    OR pg_catalog.has_schema_privilege(issuer.oid, other_schema.oid, 'CREATE')
                  )
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
                WHERE privilege.grantee = issuer.oid
                  AND relation.relnamespace <> schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
                CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
                WHERE privilege.grantee = issuer.oid
                  AND relation.relnamespace <> schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_proc AS routine
                CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
                WHERE privilege.grantee = issuer.oid
                  AND routine.pronamespace <> schema.oid
              )
              AS issuer_role_ok,
            maintenance.rolcanlogin
              AND maintenance.oid <> migration.oid
              AND maintenance.oid <> runtime.oid
              AND maintenance.oid <> issuer.oid
              AND maintenance.oid <> schema.nspowner
              AND maintenance.oid <> database.datdba
              AND NOT maintenance.rolsuper
              AND NOT maintenance.rolbypassrls
              AND NOT maintenance.rolcreatedb
              AND NOT maintenance.rolcreaterole
              AND NOT maintenance.rolinherit
              AND NOT maintenance.rolreplication
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_auth_members AS membership
                WHERE membership.member = maintenance.oid
                   OR membership.roleid = maintenance.oid
              )
              AND NOT pg_catalog.pg_has_role(maintenance.oid, schema.nspowner, 'MEMBER')
              AND NOT pg_catalog.pg_has_role(maintenance.oid, database.datdba, 'MEMBER')
              AND pg_catalog.has_database_privilege(maintenance.oid, database.oid, 'CONNECT')
              AND NOT pg_catalog.has_database_privilege(maintenance.oid, database.oid, 'CREATE')
              AND NOT pg_catalog.has_database_privilege(maintenance.oid, database.oid, 'TEMP')
              AND NOT pg_catalog.has_schema_privilege(maintenance.oid, schema.oid, 'CREATE')
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_parameter_acl AS parameter_acl
                WHERE pg_catalog.has_parameter_privilege(
                        maintenance.oid,
                        parameter_acl.parname,
                        'SET'
                      )
                   OR pg_catalog.has_parameter_privilege(
                        maintenance.oid,
                        parameter_acl.parname,
                        'ALTER SYSTEM'
                      )
              )
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_db_role_setting AS role_setting
                WHERE role_setting.setrole = maintenance.oid
              )
              AND (
                SELECT count(*) = 1
                       AND bool_and(privilege.privilege_type = 'CONNECT')
                       AND bool_and(NOT privilege.is_grantable)
                FROM pg_catalog.aclexplode(database.datacl) AS privilege
                WHERE privilege.grantee = maintenance.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_namespace AS other_schema
                WHERE other_schema.oid <> schema.oid
                  AND other_schema.nspname <> 'pg_catalog'
                  AND other_schema.nspname <> 'information_schema'
                  AND other_schema.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
                  AND (
                    pg_catalog.has_schema_privilege(maintenance.oid, other_schema.oid, 'USAGE')
                    OR pg_catalog.has_schema_privilege(maintenance.oid, other_schema.oid, 'CREATE')
                  )
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
                WHERE privilege.grantee = maintenance.oid
                  AND relation.relnamespace <> schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
                CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
                WHERE privilege.grantee = maintenance.oid
                  AND relation.relnamespace <> schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_proc AS routine
                CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
                WHERE privilege.grantee = maintenance.oid
                  AND routine.pronamespace <> schema.oid
              )
              AS maintenance_role_ok,
            NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_class AS relation
              WHERE relation.relnamespace = schema.oid
            )
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_proc AS routine
                WHERE routine.pronamespace = schema.oid
              )
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_type AS type_row
                WHERE type_row.typnamespace = schema.oid
              )
              AND ${noAuxiliarySchemaObjectsSql('schema.oid')}
              AND ${ownerOnlySchemaAclSql('schema.oid', 'schema.nspowner')}
              AS empty_schema_ok,
            (
              SELECT count(*) = 2
                     AND bool_and(relation.relowner = migration.oid)
                     AND bool_and(relation.relpersistence = 'p')
                     AND count(*) FILTER (
                       WHERE relation.relname = 'schema_migrations'
                         AND relation.relkind = 'r'
                         AND NOT relation.relrowsecurity
                         AND NOT relation.relforcerowsecurity
                     ) = 1
                     AND count(*) FILTER (
                       WHERE relation.relname = 'schema_migrations_pkey'
                         AND relation.relkind = 'i'
                     ) = 1
              FROM pg_catalog.pg_class AS relation
              WHERE relation.relnamespace = schema.oid
            )
              AND (
                SELECT count(*) = 2
                       AND bool_and(type_row.typowner = migration.oid)
                       AND bool_and(type_row.typname IN (
                         'schema_migrations', '_schema_migrations'
                       ))
                FROM pg_catalog.pg_type AS type_row
                WHERE type_row.typnamespace = schema.oid
              )
              AND NOT EXISTS (
                SELECT 1 FROM pg_catalog.pg_proc AS routine
                WHERE routine.pronamespace = schema.oid
              )
              AND (
                SELECT COALESCE(
                         pg_catalog.jsonb_agg(
                           pg_catalog.jsonb_build_array(
                             relation.relname,
                             attribute.attnum::text,
                             attribute.attname,
                             pg_catalog.format_type(attribute.atttypid, attribute.atttypmod),
                             attribute.attnotnull::text,
                             pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid),
                             attribute.attidentity::text,
                             attribute.attgenerated::text
                           )
                           ORDER BY relation.relname, attribute.attnum
                         ),
                         '[]'::jsonb
                       ) = $5::jsonb
                FROM pg_catalog.pg_class AS relation
                JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
                LEFT JOIN pg_catalog.pg_attrdef AS default_value
                  ON default_value.adrelid = relation.oid
                 AND default_value.adnum = attribute.attnum
                WHERE relation.relnamespace = schema.oid
                  AND relation.relkind = 'r'
                  AND attribute.attnum > 0
                  AND NOT attribute.attisdropped
              )
              AND (
                SELECT COALESCE(
                         pg_catalog.jsonb_agg(
                           pg_catalog.jsonb_build_array(
                             relation.relname,
                             constraint_row.conname,
                             constraint_row.contype::text,
                             constraint_row.condeferrable::text,
                             constraint_row.condeferred::text,
                             constraint_row.convalidated::text,
                             pg_catalog.pg_get_constraintdef(constraint_row.oid, true)
                           )
                           ORDER BY relation.relname, constraint_row.conname
                         ),
                         '[]'::jsonb
                       ) = $6::jsonb
                FROM pg_catalog.pg_constraint AS constraint_row
                JOIN pg_catalog.pg_class AS relation ON relation.oid = constraint_row.conrelid
                WHERE relation.relnamespace = schema.oid
              )
              AND (
                SELECT COALESCE(
                         pg_catalog.jsonb_agg(
                           pg_catalog.jsonb_build_array(
                             table_relation.relname,
                             index_relation.relname,
                             index_relation.relpersistence::text,
                             index_row.indisprimary::text,
                             index_row.indisunique::text,
                             index_row.indisvalid::text,
                             index_row.indisready::text,
                             index_row.indislive::text,
                             index_row.indisexclusion::text,
                             index_row.indimmediate::text,
                             index_row.indisclustered::text,
                             index_row.indisreplident::text,
                             index_row.indnullsnotdistinct::text,
                             pg_catalog.replace(
                               pg_catalog.pg_get_indexdef(index_row.indexrelid),
                               ' ON ' || pg_catalog.quote_ident($1) || '.',
                               ' ON <schema>.'
                             )
                           )
                           ORDER BY table_relation.relname, index_relation.relname
                         ),
                         '[]'::jsonb
                       ) = $7::jsonb
                FROM pg_catalog.pg_index AS index_row
                JOIN pg_catalog.pg_class AS index_relation
                  ON index_relation.oid = index_row.indexrelid
                JOIN pg_catalog.pg_class AS table_relation
                  ON table_relation.oid = index_row.indrelid
                WHERE table_relation.relnamespace = schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_trigger AS trigger
                JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
                WHERE relation.relnamespace = schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_rewrite AS rewrite_rule
                JOIN pg_catalog.pg_class AS relation ON relation.oid = rewrite_rule.ev_class
                WHERE relation.relnamespace = schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_inherits AS inheritance
                JOIN pg_catalog.pg_class AS child_relation
                  ON child_relation.oid = inheritance.inhrelid
                JOIN pg_catalog.pg_class AS parent_relation
                  ON parent_relation.oid = inheritance.inhparent
                WHERE child_relation.relnamespace = schema.oid
                   OR parent_relation.relnamespace = schema.oid
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_policy AS policy
                JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
                WHERE relation.relnamespace = schema.oid
              )
              AND ${noAuxiliarySchemaObjectsSql('schema.oid')}
              AND ${ownerOnlySchemaAclSql('schema.oid', 'schema.nspowner')}
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
                WHERE relation.relnamespace = schema.oid
                  AND privilege.grantee <> relation.relowner
              )
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_class AS relation
                JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
                CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
                WHERE relation.relnamespace = schema.oid
                  AND privilege.grantee <> relation.relowner
              )
              AS ledger_only_schema_ok
          FROM migration_role AS migration
          CROSS JOIN runtime_role AS runtime
          CROSS JOIN issuer_role AS issuer
          CROSS JOIN maintenance_role AS maintenance
          CROSS JOIN target_schema AS schema
          CROSS JOIN target_database AS database`;
}

function noAuxiliarySchemaObjectsSql(schemaOid: string): string {
  return `NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_collation AS object_row
            WHERE object_row.collnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_conversion AS object_row
            WHERE object_row.connamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_operator AS object_row
            WHERE object_row.oprnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_opclass AS object_row
            WHERE object_row.opcnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_opfamily AS object_row
            WHERE object_row.opfnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_ts_parser AS object_row
            WHERE object_row.prsnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_ts_dict AS object_row
            WHERE object_row.dictnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_ts_template AS object_row
            WHERE object_row.tmplnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_ts_config AS object_row
            WHERE object_row.cfgnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_statistic_ext AS object_row
            WHERE object_row.stxnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_extension AS object_row
            WHERE object_row.extnamespace = ${schemaOid}
          )
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_default_acl AS object_row
            WHERE object_row.defaclnamespace = ${schemaOid}
          )`;
}

function ownerOnlySchemaAclSql(schemaOid: string, ownerOid: string): string {
  return `NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_namespace AS namespace
            CROSS JOIN LATERAL pg_catalog.aclexplode(namespace.nspacl) AS privilege
            WHERE namespace.oid = ${schemaOid}
              AND privilege.grantee <> ${ownerOid}
          )`;
}

function runtimeAttestationValues(
  coordinates: LocalPilotDatabaseCoordinates,
  requireRuntimeIdentity: boolean,
  contractVersion:
    | 'legacy'
    | 'stop-use'
    | 'purge'
    | 'profile'
    | 'conversation'
    | 'lifecycle'
    | 'conversation-row-lock'
    | 'asq3'
    | 'asq3-guided'
    | 'structured-documents'
    | 'asq3-deletion'
    | 'child-resources-v12'
    | 'child-resources'
    | 'health-exam-deletion'
    | 'presentation-failure-code'
    | 'child-growth-journals'
    | 'structured-document-lineage'
    | 'review-work-items'
    | 'member-authority'
    | 'report-authority'
    | 'growth-authority'
    | 'member-governance'
    | 'member-accounts'
    | 'account-claims'
    | 'web-passkeys'
    | 'private-review'
    | 'web-recovery'
    | 'report-source-locations'
    | 'report-object-writes'
    | 'knowledge-catalog'
    | 'background-jobs'
    | 'report-uploads'
    | 'report-review'
    | 'push-subscriptions' = 'push-subscriptions',
): readonly unknown[] {
  const hasPush = contractVersion === 'push-subscriptions';
  const hasReview = hasPush || contractVersion === 'report-review';
  const hasUploads = hasReview || contractVersion === 'report-uploads';
  const hasJobs = hasUploads || contractVersion === 'background-jobs';
  const hasKnowledge = hasJobs || contractVersion === 'knowledge-catalog';
  const hasObjectWrites = hasKnowledge || contractVersion === 'report-object-writes';
  const hasReportSourceLocations = contractVersion === 'report-source-locations' || hasObjectWrites;
  const hasRecovery = contractVersion === 'web-recovery' || hasReportSourceLocations;
  const hasPrivateReview = contractVersion === 'private-review' || hasRecovery;
  const hasWebPasskeys = contractVersion === 'web-passkeys' || hasPrivateReview;
  const hasAccountClaims = contractVersion === 'account-claims' || hasWebPasskeys;
  const hasMemberAccounts = contractVersion === 'member-accounts' || hasAccountClaims;
  const hasMemberGovernance = contractVersion === 'member-governance' || hasMemberAccounts;
  const hasGrowthAuthority = contractVersion === 'growth-authority' || hasMemberGovernance;
  const hasReportAuthority = contractVersion === 'report-authority' || hasGrowthAuthority;
  const hasMemberAuthority = contractVersion === 'member-authority' || hasReportAuthority;
  const hasReviewWorkItems = contractVersion === 'review-work-items' || hasMemberAuthority;
  const hasStructuredDocumentLineage =
    contractVersion === 'structured-document-lineage' || hasReviewWorkItems;
  const hasChildGrowthJournals =
    contractVersion === 'child-growth-journals' || hasStructuredDocumentLineage;
  const hasChildResources =
    contractVersion === 'child-resources-v12' ||
    contractVersion === 'child-resources' ||
    contractVersion === 'health-exam-deletion' ||
    contractVersion === 'presentation-failure-code' ||
    hasChildGrowthJournals;
  const hasChildResourceOwnerPrivileges =
    contractVersion === 'child-resources' ||
    contractVersion === 'health-exam-deletion' ||
    contractVersion === 'presentation-failure-code' ||
    hasChildGrowthJournals;
  const hasHealthExamDeletion =
    contractVersion === 'health-exam-deletion' ||
    contractVersion === 'presentation-failure-code' ||
    hasChildGrowthJournals;
  const hasPresentationFailureCode =
    contractVersion === 'presentation-failure-code' || hasChildGrowthJournals;
  const hasStopUse = contractVersion !== 'legacy';
  const hasPurge =
    contractVersion === 'purge' ||
    contractVersion === 'profile' ||
    contractVersion === 'conversation' ||
    contractVersion === 'lifecycle' ||
    contractVersion === 'conversation-row-lock' ||
    contractVersion === 'asq3' ||
    contractVersion === 'asq3-guided' ||
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasProfiles =
    contractVersion === 'profile' ||
    contractVersion === 'conversation' ||
    contractVersion === 'lifecycle' ||
    contractVersion === 'conversation-row-lock' ||
    contractVersion === 'asq3' ||
    contractVersion === 'asq3-guided' ||
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasConversations =
    contractVersion === 'conversation' ||
    contractVersion === 'lifecycle' ||
    contractVersion === 'conversation-row-lock' ||
    contractVersion === 'asq3' ||
    contractVersion === 'asq3-guided' ||
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasLifecycle =
    contractVersion === 'lifecycle' ||
    contractVersion === 'conversation-row-lock' ||
    contractVersion === 'asq3' ||
    contractVersion === 'asq3-guided' ||
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasConversationRowLock =
    contractVersion === 'conversation-row-lock' ||
    contractVersion === 'asq3' ||
    contractVersion === 'asq3-guided' ||
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasAsq3 =
    contractVersion === 'asq3' ||
    contractVersion === 'asq3-guided' ||
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasAsq3Guided =
    contractVersion === 'asq3-guided' ||
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasStructuredDocuments =
    contractVersion === 'structured-documents' ||
    contractVersion === 'asq3-deletion' ||
    hasChildResources;
  const hasAsq3Deletion = contractVersion === 'asq3-deletion' || hasChildResources;
  const expectedColumns = hasMemberGovernance
    ? [
        ...MEMBER_AUTHORITY_COLUMNS,
        ...GOVERNANCE_COLUMNS,
        ...(hasMemberAccounts ? ACCOUNT_COLUMNS : []),
        ...(hasAccountClaims ? CLAIM_COLUMNS : []),
        ...(hasWebPasskeys ? WEB_COLUMNS : []),
        ...(hasRecovery ? RECOVERY_COLUMNS : []),
        ...(hasPrivateReview ? PRIVATE_REVIEW_COLUMNS : []),
        ...(hasReportSourceLocations ? REPORT_SOURCE_COLUMNS : []),
      ].sort(compareColumnCatalogEntries)
    : hasMemberAuthority
      ? MEMBER_AUTHORITY_COLUMNS
      : hasReviewWorkItems
        ? REVIEW_WORK_ITEM_EXPECTED_COLUMNS
        : hasStructuredDocumentLineage
          ? STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_COLUMNS
          : hasChildGrowthJournals
            ? CHILD_GROWTH_JOURNAL_EXPECTED_COLUMNS
            : hasChildResources
              ? CHILD_RESOURCE_EXPECTED_COLUMNS
              : hasStructuredDocuments
                ? STRUCTURED_DOCUMENT_EXPECTED_COLUMNS
                : hasAsq3
                  ? ASQ3_EXPECTED_COLUMNS
                  : hasLifecycle
                    ? EXPECTED_COLUMNS
                    : hasConversations
                      ? CONVERSATION_EXPECTED_COLUMNS
                      : hasProfiles
                        ? PROFILE_EXPECTED_COLUMNS
                        : hasPurge
                          ? PURGE_EXPECTED_COLUMNS
                          : hasStopUse
                            ? STOP_USE_EXPECTED_COLUMNS
                            : LEGACY_EXPECTED_COLUMNS;
  const expectedConstraints = hasMemberGovernance
    ? [
        ...MEMBER_AUTHORITY_CONSTRAINTS,
        ...GOVERNANCE_CONSTRAINTS,
        ...(hasMemberAccounts ? ACCOUNT_CONSTRAINTS : []),
        ...(hasAccountClaims ? CLAIM_CONSTRAINTS : []),
        ...(hasWebPasskeys ? WEB_CONSTRAINTS : []),
        ...(hasPrivateReview ? PRIVATE_REVIEW_CONSTRAINTS : []),
        ...(hasReportSourceLocations ? REPORT_SOURCE_CONSTRAINTS : []),
      ].sort(compareNamedCatalogEntries)
    : hasMemberAuthority
      ? MEMBER_AUTHORITY_CONSTRAINTS
      : hasReviewWorkItems
        ? REVIEW_WORK_ITEM_EXPECTED_CONSTRAINTS
        : hasStructuredDocumentLineage
          ? STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_CONSTRAINTS
          : hasChildGrowthJournals
            ? CHILD_GROWTH_JOURNAL_EXPECTED_CONSTRAINTS
            : hasPresentationFailureCode
              ? PRESENTATION_FAILURE_EXPECTED_CONSTRAINTS
              : hasChildResources
                ? CHILD_RESOURCE_EXPECTED_CONSTRAINTS
                : hasStructuredDocuments
                  ? STRUCTURED_DOCUMENT_EXPECTED_CONSTRAINTS
                  : hasAsq3
                    ? ASQ3_EXPECTED_CONSTRAINTS
                    : hasLifecycle
                      ? EXPECTED_CONSTRAINTS
                      : hasConversations
                        ? CONVERSATION_EXPECTED_CONSTRAINTS
                        : hasProfiles
                          ? PROFILE_EXPECTED_CONSTRAINTS
                          : hasPurge
                            ? PURGE_EXPECTED_CONSTRAINTS
                            : hasStopUse
                              ? STOP_USE_EXPECTED_CONSTRAINTS
                              : LEGACY_EXPECTED_CONSTRAINTS;
  const expectedIndexes = hasMemberGovernance
    ? [
        ...MEMBER_AUTHORITY_INDEXES,
        ...GOVERNANCE_INDEXES,
        ...(hasMemberAccounts ? ACCOUNT_INDEXES : []),
        ...(hasAccountClaims ? CLAIM_INDEXES : []),
        ...(hasWebPasskeys ? WEB_INDEXES : []),
        ...(hasRecovery ? RECOVERY_INDEXES : []),
        ...(hasPrivateReview ? PRIVATE_REVIEW_INDEXES : []),
        ...(hasReportSourceLocations ? REPORT_SOURCE_INDEXES : []),
      ].sort(compareNamedCatalogEntries)
    : hasMemberAuthority
      ? MEMBER_AUTHORITY_INDEXES
      : hasReviewWorkItems
        ? REVIEW_WORK_ITEM_EXPECTED_INDEXES
        : hasStructuredDocumentLineage
          ? STRUCTURED_DOCUMENT_LINEAGE_EXPECTED_INDEXES
          : hasChildGrowthJournals
            ? CHILD_GROWTH_JOURNAL_EXPECTED_INDEXES
            : hasChildResources
              ? CHILD_RESOURCE_EXPECTED_INDEXES
              : hasAsq3
                ? ASQ3_EXPECTED_INDEXES
                : hasConversations
                  ? EXPECTED_INDEXES
                  : hasProfiles
                    ? PROFILE_EXPECTED_INDEXES
                    : hasPurge
                      ? PURGE_EXPECTED_INDEXES
                      : hasStopUse
                        ? STOP_USE_EXPECTED_INDEXES
                        : LEGACY_EXPECTED_INDEXES;
  return [
    coordinates.runtimeRole,
    coordinates.schemaName,
    expectedHouseholdPolicyExpression(coordinates.runtimeRole),
    expectedMemberPolicyExpression(coordinates.runtimeRole),
    expectedTurnPolicyExpression(coordinates.runtimeRole),
    expectedPrincipalHelperBody('app.household_id'),
    expectedPrincipalHelperBody('app.member_id'),
    JSON.stringify(
      hasObjectWrites
        ? expectedColumns.map((column) =>
            column[0] === 'local_pilot_asq3_reports' && column[2] === 'source_ciphertext'
              ? [...column.slice(0, 4), 'false', ...column.slice(5)]
              : column,
          )
        : expectedColumns,
    ),
    JSON.stringify(expectedConstraints),
    JSON.stringify(expectedIndexes),
    expectedMigratorHouseholdProvisionExpression(),
    expectedMigratorMemberProvisionExpression(),
    requireRuntimeIdentity,
    coordinates.issuerRole,
    expectedIssueProofFunctionBody(coordinates.schemaName, coordinates.issuerRole),
    expectedConsumeProofFunctionBody(coordinates.schemaName, coordinates.runtimeRole),
    hasStopUse,
    expectedRequestDeletionFunctionBody(
      coordinates.schemaName,
      coordinates.runtimeRole,
      hasMemberAuthority,
      hasMemberGovernance,
    ),
    expectedRejectDeletionReceiptMutationBody(),
    expectedValidateStopUseTransitionBody(),
    coordinates.maintenanceRole,
    hasPurge,
    expectedApplyPurgeWatermarkFunctionBodySha256(
      hasProfiles,
      hasConversations,
      hasLifecycle,
      hasConversationRowLock,
      hasAsq3,
      hasAsq3Guided,
      hasStructuredDocuments,
      hasAsq3Deletion,
      hasChildResources,
      hasChildResourceOwnerPrivileges,
      hasHealthExamDeletion,
      hasPresentationFailureCode,
      hasChildGrowthJournals,
      hasStructuredDocumentLineage,
      hasReviewWorkItems,
      hasMemberAuthority,
      hasReportAuthority,
      hasGrowthAuthority,
      hasMemberGovernance,
      hasMemberAccounts,
      hasAccountClaims,
      hasWebPasskeys,
      hasPrivateReview,
      hasRecovery,
      hasReportSourceLocations,
      hasObjectWrites,
      hasKnowledge,
      hasJobs,
      hasUploads,
      hasReview,
      hasPush,
    ),
    expectedRejectPurgeReceiptMutationBody(),
    hasProfiles,
    expectedChildProfileSelectPolicyExpression(coordinates.runtimeRole),
    expectedChildProfileInsertPolicyExpression(coordinates.runtimeRole, hasLifecycle),
    expectedChildProfileDraftSupersedeUsingExpression(coordinates.runtimeRole),
    expectedChildProfileDraftSupersedeCheckExpression(coordinates.runtimeRole, hasLifecycle),
    expectedChildProfileWifeConfirmUsingExpression(coordinates.runtimeRole, hasMemberAuthority),
    expectedChildProfileWifeConfirmCheckExpression(
      coordinates.runtimeRole,
      hasLifecycle,
      hasMemberAuthority,
    ),
    hasConversations,
    expectedTurnInsertPolicyExpression(coordinates.runtimeRole),
    expectedConversationPolicyExpression(coordinates.runtimeRole),
    expectedConversationInsertPolicyExpression(coordinates.runtimeRole),
    expectedTurnFeedbackPolicyExpression(coordinates.runtimeRole),
    hasLifecycle,
    expectedChildProfileTransitionGuardBody(hasMemberAuthority),
    hasConversationRowLock,
    hasAsq3,
    expectedAsq3TransitionGuardBody(
      hasAsq3Guided,
      hasStructuredDocuments,
      hasStructuredDocumentLineage,
      hasReportAuthority,
    ),
    expectedAsq3SelectPolicyExpression(coordinates.runtimeRole),
    expectedAsq3InsertPolicyExpression(coordinates.runtimeRole),
    expectedAsq3DraftDiscardUsingExpression(coordinates.runtimeRole, hasReportAuthority),
    expectedAsq3DraftDiscardCheckExpression(coordinates.runtimeRole, hasReportAuthority),
    expectedAsq3WifeLifecycleUsingExpression(coordinates.runtimeRole, hasReportAuthority),
    expectedAsq3WifeLifecycleCheckExpression(coordinates.runtimeRole, hasReportAuthority),
    hasAsq3Guided,
    expectedAsq3DraftEditUsingExpression(coordinates.runtimeRole),
    expectedAsq3DraftEditCheckExpression(coordinates.runtimeRole),
    hasStructuredDocuments,
    hasAsq3Deletion,
    expectedReportDeletePolicyExpression(
      coordinates.runtimeRole,
      hasReportAuthority,
      'asq3_report',
    ),
    hasChildResources,
    JSON.stringify(expectedChildResourcePolicies(hasChildGrowthJournals, hasGrowthAuthority)),
    hasChildResourceOwnerPrivileges,
    hasHealthExamDeletion,
    expectedReportDeletePolicyExpression(
      coordinates.runtimeRole,
      hasReportAuthority,
      'child_health_exam',
    ),
    hasChildGrowthJournals,
    expectedChildGrowthJournalTransitionGuardBody(),
    hasStructuredDocumentLineage,
    expectedStructuredDocumentLineageGuardBody(hasReportAuthority),
    expectedStructuredDocumentHandoffGuardBody(),
    expectedAsq3LineageLockUsingExpression(coordinates.runtimeRole),
    hasReviewWorkItems,
    JSON.stringify(expectedReviewWorkItemPolicies()),
    hasMemberAuthority,
    hasMemberAuthority
      ? 'local_pilot_child_profiles_guardian_confirm'
      : 'local_pilot_child_profiles_wife_confirm',
    hasReportAuthority,
    compactExpectedSql(
      hasReportSourceLocations
        ? `
SELECT source.source_ciphertext
      FROM ${coordinates.schemaName}.local_pilot_asq3_reports AS report
      CROSS JOIN LATERAL ${coordinates.schemaName}.pa_local_pilot_resolve_report_source(report.id, report.document_type, report.version) AS source
      WHERE report.household_id::text = pg_catalog.current_setting('app.household_id', true)
        AND report.id = p_report_id AND report.document_type = p_document_type
        AND source.source_kind = 'postgres'
    `
        : `
SELECT report.source_ciphertext
      FROM ${coordinates.schemaName}.local_pilot_asq3_reports AS report
      JOIN ${coordinates.schemaName}.local_pilot_households AS household ON household.id = report.household_id
      JOIN ${coordinates.schemaName}.local_pilot_members AS member ON member.household_id = household.id
      WHERE session_user = '${coordinates.runtimeRole}'
        AND report.id = p_report_id AND report.document_type = p_document_type
        AND household.id::text = pg_catalog.current_setting('app.household_id', true)
        AND member.id::text = pg_catalog.current_setting('app.member_id', true)
        AND household.status = 'active' AND household.stop_use_epoch = 0
        AND member.status = 'active' AND member.revoked_at IS NULL
        AND member.role IN ('primary_guardian', 'co_guardian')
    `,
    ),
    hasGrowthAuthority,
    compactExpectedSql(`
BEGIN
  IF OLD.status <> 'active' OR NEW.status <> 'active' THEN
    IF NOT EXISTS (
      SELECT 1 FROM local_pilot_members AS member
      WHERE member.id = pa_local_pilot_current_member_id()
        AND member.household_id = NEW.household_id
        AND member.role = 'primary_guardian'
        AND member.status = 'active' AND member.revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'growth record lifecycle requires primary guardian';
    END IF;
  END IF;
  RETURN NEW;
END;
    `),
    hasMemberGovernance,
    hasMemberAccounts,
    JSON.stringify(
      [
        ...ACCOUNT_POLICIES,
        ...(hasAccountClaims ? CLAIM_POLICIES : []),
        ...(hasWebPasskeys ? WEB_POLICIES : []),
        ...(hasRecovery ? RECOVERY_POLICIES : []),
      ].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])),
    ),
    hasAccountClaims ? [...ACCOUNT_TRIGGERS, ...CLAIM_TRIGGERS] : ACCOUNT_TRIGGERS,
    hasAccountClaims,
    hasWebPasskeys,
    hasPrivateReview,
    hasRecovery,
    hasReportSourceLocations,
    hasObjectWrites,
    hasReview ? REVIEW_REPORT_OBJECT_CATALOG_SHA256 : REPORT_OBJECT_CATALOG_SHA256,
    hasKnowledge,
    KNOWLEDGE_CATALOG_SHA256,
    hasJobs,
    hasPush
      ? PUSH_CATALOG_SHA256
      : hasReview
        ? REPORT_REVIEW_CATALOG_SHA256
        : hasUploads
          ? REPORT_UPLOAD_CATALOG_SHA256
          : JOB_CATALOG_SHA256,
  ];
}

function expectedIssueProofFunctionBody(schemaName: string, issuerRole: string): string {
  return compactExpectedSql(`
    DECLARE inserted_rows integer;
    issuance_time_value timestamptz := statement_timestamp();
    BEGIN
      IF current_user <> pg_catalog.pg_get_userbyid(
           (SELECT routine.proowner FROM pg_catalog.pg_proc AS routine
            WHERE routine.oid = '${schemaName}.pa_local_pilot_issue_login_proof(text,uuid,uuid,integer,text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure)
         ) OR session_user <> '${issuerRole}' THEN RETURN false; END IF;
      IF p_issued_at < issuance_time_value - interval '30 seconds'
        OR p_issued_at > issuance_time_value + interval '30 seconds'
        OR p_not_before > issuance_time_value + interval '30 seconds'
        OR p_expires_at <= issuance_time_value THEN RETURN false; END IF;
      PERFORM 1 FROM ${schemaName}.local_pilot_households AS household
      WHERE household.id = p_household_id AND household.status = 'active' FOR UPDATE;
      IF NOT FOUND THEN RETURN false; END IF;
      PERFORM 1 FROM ${schemaName}.local_pilot_members AS member
      WHERE member.household_id = p_household_id AND member.id = p_member_id
        AND member.status = 'active' AND member.version = p_member_version FOR UPDATE;
      IF NOT FOUND THEN RETURN false; END IF;
      INSERT INTO ${schemaName}.local_pilot_login_proofs
        (jti_fingerprint, household_id, member_id, member_version, purpose, audience,
         issued_at, not_before, expires_at)
      VALUES (p_jti_fingerprint, p_household_id, p_member_id, p_member_version, p_purpose,
              p_audience, p_issued_at, p_not_before, p_expires_at)
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS inserted_rows = ROW_COUNT;
      RETURN inserted_rows = 1;
    END;
  `);
}

function expectedConsumeProofFunctionBody(schemaName: string, runtimeRole: string): string {
  return compactExpectedSql(`
    DECLARE consumed_at_value timestamptz := statement_timestamp();
    BEGIN
      IF current_user <> pg_catalog.pg_get_userbyid(
           (SELECT routine.proowner FROM pg_catalog.pg_proc AS routine
            WHERE routine.oid = '${schemaName}.pa_local_pilot_consume_login_proof(text,uuid,uuid,integer,text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone)'::pg_catalog.regprocedure)
         ) OR session_user <> '${runtimeRole}' THEN RETURN; END IF;
      PERFORM 1 FROM ${schemaName}.local_pilot_households AS household
      WHERE household.id = p_household_id AND household.status = 'active' FOR UPDATE;
      IF NOT FOUND THEN RETURN; END IF;
      PERFORM 1 FROM ${schemaName}.local_pilot_members AS member
      WHERE member.household_id = p_household_id AND member.id = p_member_id
        AND member.status = 'active' AND member.version = p_member_version FOR UPDATE;
      IF NOT FOUND THEN RETURN; END IF;
      RETURN QUERY UPDATE ${schemaName}.local_pilot_login_proofs AS proof
      SET consumed_at = consumed_at_value
      WHERE proof.jti_fingerprint = p_jti_fingerprint
        AND proof.household_id = p_household_id AND proof.member_id = p_member_id
        AND proof.member_version = p_member_version AND proof.purpose = p_purpose
        AND proof.audience = p_audience AND proof.issued_at = p_issued_at
        AND proof.not_before = p_not_before AND proof.expires_at = p_expires_at
        AND proof.consumed_at IS NULL AND proof.issued_at <= consumed_at_value
        AND proof.not_before <= consumed_at_value AND consumed_at_value < proof.expires_at
      RETURNING proof.household_id, proof.member_id, proof.member_version;
    END;
  `);
}

function expectedRequestDeletionFunctionBody(
  schemaName: string,
  runtimeRole: string,
  hasMemberAuthority: boolean,
  hasMemberGovernance: boolean,
): string {
  return compactExpectedSql(`
    DECLARE
      household_scope uuid := ${schemaName}.pa_local_pilot_current_household_id();
      member_scope uuid := ${schemaName}.pa_local_pilot_current_member_id();
      existing_request ${schemaName}.local_pilot_deletion_requests%ROWTYPE;
      locked_member_count integer;
      locked_husband_count integer;
      locked_wife_count integer;
      actor_husband_count integer;
      transitioned_epoch bigint;
      stopped_at_value timestamptz;
      affected_rows integer;
    BEGIN
      IF current_user <> pg_catalog.pg_get_userbyid(
           (SELECT routine.proowner FROM pg_catalog.pg_proc AS routine
            WHERE routine.oid = '${schemaName}.pa_local_pilot_request_household_deletion(uuid)'::pg_catalog.regprocedure)
         ) OR session_user <> '${runtimeRole}'
           OR pg_catalog.current_setting('role') <> 'none'
           OR household_scope IS NULL OR member_scope IS NULL
      THEN RETURN; END IF;
      SELECT request.* INTO existing_request
      FROM ${schemaName}.local_pilot_deletion_requests AS request
      WHERE request.request_id = p_request_id;
      IF FOUND THEN
        IF existing_request.household_id <> household_scope THEN
          RAISE EXCEPTION USING ERRCODE = '23505',
            MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
        END IF;
        IF existing_request.requested_by_member_id <> member_scope THEN RETURN; END IF;
        RETURN QUERY SELECT existing_request.request_id, existing_request.household_id,
          existing_request.requested_by_member_id, existing_request.status,
          existing_request.stop_use_epoch, existing_request.stopped_at, true;
        RETURN;
      END IF;
      SELECT request.* INTO existing_request
      FROM ${schemaName}.local_pilot_deletion_requests AS request
      WHERE request.household_id = household_scope;
      IF FOUND THEN
        IF existing_request.requested_by_member_id <> member_scope THEN RETURN; END IF;
        RAISE EXCEPTION USING ERRCODE = '23505',
          MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
      END IF;
      PERFORM 1 FROM ${schemaName}.local_pilot_households AS household
      WHERE household.id = household_scope AND household.status = 'active'
        AND household.stop_use_epoch = 0 FOR UPDATE;
      IF NOT FOUND THEN
        SELECT request.* INTO existing_request
        FROM ${schemaName}.local_pilot_deletion_requests AS request
        WHERE request.request_id = p_request_id;
        IF FOUND AND existing_request.household_id <> household_scope THEN
          RAISE EXCEPTION USING ERRCODE = '23505',
            MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
        ELSIF FOUND AND existing_request.requested_by_member_id <> member_scope THEN
          RETURN;
        ELSIF FOUND THEN
          RETURN QUERY SELECT existing_request.request_id, existing_request.household_id,
            existing_request.requested_by_member_id, existing_request.status,
            existing_request.stop_use_epoch, existing_request.stopped_at, true;
          RETURN;
        END IF;
        SELECT request.* INTO existing_request
        FROM ${schemaName}.local_pilot_deletion_requests AS request
        WHERE request.household_id = household_scope;
        IF FOUND THEN
          IF existing_request.requested_by_member_id <> member_scope THEN RETURN; END IF;
          RAISE EXCEPTION USING ERRCODE = '23505',
            MESSAGE = 'local pilot deletion request conflicts with committed stop-use';
        END IF;
        RETURN;
      END IF;
      SELECT count(*)::integer,
        count(*) FILTER (WHERE locked.relationship = 'husband')::integer,
        count(*) FILTER (WHERE locked.relationship = 'wife')::integer,
        count(*) FILTER (
          WHERE locked.id = member_scope AND locked.relationship = 'husband'${hasMemberAuthority ? ' AND locked.system_admin' : ''}
        )::integer
      INTO locked_member_count, locked_husband_count, locked_wife_count, actor_husband_count
      FROM (
        SELECT member.id, member.relationship${hasMemberAuthority ? ', member.system_admin' : ''}
        FROM ${schemaName}.local_pilot_members AS member
        WHERE member.household_id = household_scope AND member.status = 'active'
        ORDER BY member.id FOR UPDATE
      ) AS locked;
      IF locked_member_count <> 2${hasMemberGovernance ? ` OR (SELECT count(*) FROM ${schemaName}.local_pilot_members WHERE household_id = household_scope) <> 2` : ''} OR locked_husband_count <> 1
        OR locked_wife_count <> 1 OR actor_husband_count <> 1 THEN RETURN; END IF;
      stopped_at_value := clock_timestamp();
      UPDATE ${schemaName}.local_pilot_households AS household
      SET status = 'deleting', stop_use_epoch = household.stop_use_epoch + 1,
          updated_at = stopped_at_value
      WHERE household.id = household_scope AND household.status = 'active'
        AND household.stop_use_epoch = 0;
      GET DIAGNOSTICS affected_rows = ROW_COUNT;
      IF affected_rows <> 1 THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
          MESSAGE = 'local pilot stop-use transition failed';
      END IF;
      transitioned_epoch := 1;
      INSERT INTO ${schemaName}.local_pilot_deletion_requests
        (request_id, household_id, requested_by_member_id, status, stop_use_epoch, stopped_at)
      VALUES (p_request_id, household_scope, member_scope, 'stop_use_committed',
              transitioned_epoch, stopped_at_value);
      UPDATE ${schemaName}.local_pilot_members AS member
      SET status = 'revoked', version = member.version + 1,
          revoked_at = stopped_at_value, updated_at = stopped_at_value
      WHERE member.household_id = household_scope AND member.status = 'active';
      GET DIAGNOSTICS affected_rows = ROW_COUNT;
      IF affected_rows <> 2 THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
          MESSAGE = 'local pilot member revocation failed';
      END IF;
      RETURN QUERY SELECT p_request_id, household_scope, member_scope,
        'stop_use_committed'::text, transitioned_epoch, stopped_at_value, false;
    END;
  `);
}

function expectedRejectDeletionReceiptMutationBody(): string {
  return compactExpectedSql(`
    BEGIN
      RAISE EXCEPTION USING ERRCODE = '55000',
        MESSAGE = 'local pilot deletion receipt is immutable';
    END;
  `);
}

function expectedApplyPurgeWatermarkFunctionBodySha256(
  hasProfiles: boolean,
  hasConversations = false,
  hasLifecycle = false,
  hasConversationRowLock = false,
  hasAsq3 = false,
  hasAsq3Guided = false,
  hasStructuredDocuments = false,
  hasAsq3Deletion = false,
  hasChildResources = false,
  hasChildResourceOwnerPrivileges = false,
  hasHealthExamDeletion = false,
  hasPresentationFailureCode = false,
  hasChildGrowthJournals = false,
  hasStructuredDocumentLineage = false,
  hasReviewWorkItems = false,
  hasMemberAuthority = false,
  hasReportAuthority = false,
  hasGrowthAuthority = false,
  hasMemberGovernance = false,
  hasMemberAccounts = false,
  hasAccountClaims = false,
  hasWebPasskeys = false,
  hasPrivateReview = false,
  hasRecovery = false,
  hasReportSourceLocations = false,
  hasObjectWrites = false,
  hasKnowledge = false,
  hasJobs = false,
  hasUploads = false,
  hasReview = false,
  hasPush = false,
): string {
  if (hasPush) return '3f4f235bbcf58234bb619ae71fcf6c5770496d36c300cb41cc3cccd1d811ef67';
  if (hasReview) return 'cd97ba2e751ea7454213005e8a5c20f76604c4fa7d04f9ca2cec19ab0b0a954f';
  if (hasUploads) return 'fb200c246455413297d2a8c7b3f60987d7ff5bd739143634bd52c31b9704c3b5';
  if (hasJobs) return '9a392e967e5f942d85dc1817f8c5d591b0362eb0f13de83e7c37dec1d0011f62';
  if (hasKnowledge) return '618e6175d7c39240d1fa6f378dee14cedd8f47221f94f654ce1434d54460c436';
  if (hasObjectWrites) return 'ddd3d340685107e8edf245d3969598c590a07e63b7ae9fc674a774d74d16ac91';
  if (hasReportSourceLocations)
    return '6489d9a44181f55c7c070b2e4fa683885969c8152a440befe7aee0218925aba2';
  if (hasRecovery) return '5ebb8434a5fc5d38761000cb45b8114ffaaa363068df8a33350e67c3e8cae250';
  if (hasPrivateReview) return 'bc5baac22b5c67e471354ef2fb5fefb16a7f8ce385292fa81b3fdb3c2d9b1b92';
  if (hasWebPasskeys) return '2e23da7e78913c0a959910b5289d0f5dd855e9c9e343e899e70408628b69a655';
  if (hasAccountClaims) return 'acec0173925e776c5a81c287c7820e15c6a271fa4c33f0679fe5fcb4d1f39ad8';
  if (hasMemberAccounts) return '9f5f3f9f1eec6157668b3550499d60b4a05f3080a861a2787ab38cf140fae7de';
  if (hasMemberGovernance)
    return 'bab797067640e9b16249c966dd16f06724356d0f3a6511dcacd39d75554d3896';
  if (hasGrowthAuthority) return '8e51ea5748fd0e65d450bdd5e74da5572b776e6616e71c1c55c1aebc4eddf9ef';
  if (hasReportAuthority) return 'ae448a8c7406b4710007ea7c9c0139fa5a048b45703fd582d928d167d938480e';
  if (hasMemberAuthority) {
    return '8cddebf4bb3e13c58e8cf1e0770887aa99eba0260f0b1fd9ab6b4c1b3d6012d0';
  }
  if (hasReviewWorkItems) {
    return '08540d639bba355492bfd32a19461a8d79037d72ba78e5b1bf2b1e6df8fe6248';
  }
  if (hasStructuredDocumentLineage) {
    return '274659e6ce81efe8008f0fabaf55348e6d4d3c5f2d9f2202108e69a6da1299bd';
  }
  if (hasChildGrowthJournals) {
    return '91d96e7b53ab18414d8afc4aaef3ae2ead900f23ced478ba014b37a919670abb';
  }
  if (hasPresentationFailureCode) {
    return 'b80284f594d742d46843ea91228290ac6d7fadade8b5a3e4e7eee5a268418b55';
  }
  if (hasHealthExamDeletion) {
    return '16a38061c5026306267fc929a859d81aa36110afebe61a13db63555891ce663e';
  }
  if (hasChildResourceOwnerPrivileges) {
    return 'c21e03313d86e5ef6f253215af5a031419c6200111d0c09d52cda12884029c7f';
  }
  if (hasChildResources) {
    return '84f8242385744d07c6b03080b648275b531a4f7814b4a0d4f679fa4325415893';
  }
  if (hasAsq3Deletion) {
    return 'a745e7c91309ec1ef8ca1445e4f7aa8d0b685fcf8c7e631b28ef5b8ce3f4f50a';
  }
  if (hasStructuredDocuments) {
    return '4535f67b711a80d83d81dfbb070cdc2d3b1605ec1151cbab24c0cddb1e1b4a47';
  }
  if (hasAsq3Guided) {
    return 'ea1b6d1cd6bdf11b212495750e9a48438acb312127eb571524d392381675fb8e';
  }
  if (hasAsq3) {
    return '000385d7b0507a42b4b82da64f70a4fcb350e924e2eb79c3425f7653c887baf2';
  }
  if (hasConversationRowLock) {
    return '44e84fcaca4f25ede874d3615ee8a13c74dae149f02bd12eaf34e86667afaff8';
  }
  if (hasLifecycle) return '0be28bfbc2c8e72a8c44e84e1b9caeb98bbc1c3e397de0d3f30bf72b03a65c68';
  if (hasConversations) return 'fb1ca9213547c956e7d8430badadd631287f1c5c4e5d9b285fb514f6546bf5e8';
  return hasProfiles
    ? 'a45790628cfdd884fd2427b2beada6dfba571d827a43264ff359d48bf1f48b04'
    : '6ce4e4b80531568cdfe15d86d720a7bee40eacd27320870931b4fa58a9937485';
}

function expectedRejectPurgeReceiptMutationBody(): string {
  return compactExpectedSql(`
    BEGIN
      RAISE EXCEPTION USING ERRCODE = '55000',
        MESSAGE = 'local pilot purge receipt is immutable';
    END;
  `);
}

function expectedValidateStopUseTransitionBody(): string {
  return compactExpectedSql(`
    BEGIN
      IF OLD.status = 'active' THEN
        IF NEW.status = 'active' AND NEW.stop_use_epoch = 0 THEN RETURN NEW; END IF;
        IF NEW.status = 'deleting' AND OLD.stop_use_epoch = 0
          AND NEW.stop_use_epoch = 1 THEN RETURN NEW; END IF;
      ELSIF OLD.status = 'deleting' AND NEW.status IN ('deleting', 'deleted')
        AND NEW.stop_use_epoch = OLD.stop_use_epoch THEN RETURN NEW;
      ELSIF OLD.status = 'deleted' AND NEW.status = 'deleted'
        AND NEW.stop_use_epoch = OLD.stop_use_epoch THEN RETURN NEW;
      END IF;
      RAISE EXCEPTION USING ERRCODE = '55000',
        MESSAGE = 'local pilot stop-use transition is invalid';
    END;
  `);
}

function compactExpectedSql(sql: string): string {
  return sql.replaceAll(/\s+/gu, ' ').trim();
}

function expectedHouseholdPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (id = pa_local_pilot_current_household_id()) AND (status = 'active'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_households.id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text)))))`;
}

function expectedMemberPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (id = pa_local_pilot_current_member_id()) AND (status = 'active'::text))`;
}

function expectedTurnPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (member_id = pa_local_pilot_current_member_id()) AND (visibility = 'member_private'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_turns.household_id) AND (household.status = 'active'::text)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_turns.household_id) AND (member.id = local_pilot_turns.member_id) AND (member.status = 'active'::text)))))`;
}

function expectedTurnFeedbackPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (member_id = pa_local_pilot_current_member_id()) AND (visibility = 'member_private'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_turns.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_turns.household_id) AND (member.id = local_pilot_turns.member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))) AND (EXISTS ( SELECT 1 FROM local_pilot_conversations conversation WHERE ((conversation.household_id = local_pilot_turns.household_id) AND (conversation.member_id = local_pilot_turns.member_id) AND (conversation.id = local_pilot_turns.conversation_id) AND (conversation.provider_id <> 'legacy'::text)))))`;
}

function expectedTurnInsertPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (member_id = pa_local_pilot_current_member_id()) AND (visibility = 'member_private'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_turns.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_turns.household_id) AND (member.id = local_pilot_turns.member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))) AND (EXISTS ( SELECT 1 FROM local_pilot_conversations conversation WHERE ((conversation.household_id = local_pilot_turns.household_id) AND (conversation.member_id = local_pilot_turns.member_id) AND (conversation.id = local_pilot_turns.conversation_id) AND (((conversation.provider_id = 'legacy'::text) AND (local_pilot_turns.reply_source = 'legacy'::text) AND (local_pilot_turns.id = conversation.id)) OR ((conversation.provider_id <> 'legacy'::text) AND (local_pilot_turns.reply_source <> 'legacy'::text) AND ((local_pilot_turns.provider_metadata IS NULL) OR (((local_pilot_turns.provider_metadata ->> 'provider'::text) = conversation.provider_id) AND ((local_pilot_turns.provider_metadata ->> 'model'::text) = conversation.model)))))))))`;
}

function expectedConversationPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (member_id = pa_local_pilot_current_member_id()) AND (visibility = 'member_private'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_conversations.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_conversations.household_id) AND (member.id = local_pilot_conversations.member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedConversationInsertPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (member_id = pa_local_pilot_current_member_id()) AND (visibility = 'member_private'::text) AND (((provider_id = 'legacy'::text) AND (provider_configuration_id IS NULL) AND (model = 'legacy'::text)) OR ((provider_id = ANY (ARRAY['openai'::text, 'minimax'::text, 'qwen'::text, 'glm'::text, 'kimi'::text])) AND (provider_configuration_id IS NOT NULL) AND (model <> 'legacy'::text))) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_conversations.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_conversations.household_id) AND (member.id = local_pilot_conversations.member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildProfileSelectPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildProfileInsertPolicyExpression(
  runtimeRole: string,
  hasLifecycle: boolean,
): string {
  if (hasLifecycle) {
    return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (created_by_member_id = pa_local_pilot_current_member_id()) AND (status = 'draft'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (retirement_reason IS NULL) AND (retired_at IS NULL) AND (retired_by_member_id IS NULL) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = local_pilot_child_profile_revisions.created_by_member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
  }
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (created_by_member_id = pa_local_pilot_current_member_id()) AND (status = 'draft'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = local_pilot_child_profile_revisions.created_by_member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildProfileDraftSupersedeUsingExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = 'draft'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildProfileDraftSupersedeCheckExpression(
  runtimeRole: string,
  hasLifecycle: boolean,
): string {
  if (hasLifecycle) {
    return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = 'superseded'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (retirement_reason = ANY (ARRAY['replaced_draft'::text, 'discarded_draft'::text])) AND (retired_at IS NOT NULL) AND (retired_by_member_id = pa_local_pilot_current_member_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
  }
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = 'superseded'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildProfileWifeConfirmUsingExpression(
  runtimeRole: string,
  memberAuthority: boolean,
): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = ANY (ARRAY['draft'::text, 'confirmed'::text])) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND ${memberAuthority ? "(member.role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text]))" : "(member.relationship = 'wife'::text)"} AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildProfileWifeConfirmCheckExpression(
  runtimeRole: string,
  hasLifecycle: boolean,
  memberAuthority: boolean,
): string {
  if (hasLifecycle) {
    return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND ${memberAuthority ? "(member.role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text]))" : "(member.relationship = 'wife'::text)"} AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))) AND (((status = 'confirmed'::text) AND (confirmed_by_member_id = pa_local_pilot_current_member_id()) AND (confirmed_at IS NOT NULL) AND (retirement_reason IS NULL) AND (retired_at IS NULL) AND (retired_by_member_id IS NULL)) OR ((status = 'superseded'::text) AND (confirmed_by_member_id IS NOT NULL) AND (confirmed_at IS NOT NULL) AND (retirement_reason = ANY (ARRAY['replaced_confirmed'::text, 'deactivated_confirmed'::text])) AND (retired_at IS NOT NULL) AND (retired_by_member_id = pa_local_pilot_current_member_id()))))`;
  }
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_child_profile_revisions.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_child_profile_revisions.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND ${memberAuthority ? "(member.role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text]))" : "(member.relationship = 'wife'::text)"} AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))) AND (((status = 'superseded'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL)) OR ((status = 'confirmed'::text) AND (confirmed_by_member_id = pa_local_pilot_current_member_id()) AND (confirmed_at IS NOT NULL))))`;
}

function expectedChildProfileTransitionGuardBody(memberAuthority: boolean): string {
  return compactExpectedSql(`
    DECLARE
      actor_member_id uuid := pa_local_pilot_current_member_id();
      ${memberAuthority ? 'actor_role text;' : 'actor_is_wife boolean;'}
    BEGIN
      IF NEW.household_id IS DISTINCT FROM OLD.household_id
        OR NEW.version IS DISTINCT FROM OLD.version
        OR NEW.profile_ciphertext IS DISTINCT FROM OLD.profile_ciphertext
        OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR NEW.updated_at < OLD.updated_at THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
      END IF;

      SELECT ${memberAuthority ? 'member.role' : "member.relationship = 'wife'"}
      INTO ${memberAuthority ? 'actor_role' : 'actor_is_wife'}
      FROM local_pilot_members AS member
      WHERE member.household_id = OLD.household_id
        AND member.id = actor_member_id
        AND member.status = 'active'
        AND member.revoked_at IS NULL;

      IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
        IF ${memberAuthority ? "(actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))" : 'actor_is_wife IS DISTINCT FROM true'}
          OR NEW.confirmed_by_member_id IS DISTINCT FROM actor_member_id
          OR NEW.confirmed_at IS NULL
          OR NEW.retirement_reason IS NOT NULL
          OR NEW.retired_at IS NOT NULL
          OR NEW.retired_by_member_id IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
        END IF;
        RETURN NEW;
      END IF;

      IF OLD.status = 'draft' AND NEW.status = 'superseded' THEN
        IF NEW.confirmed_by_member_id IS NOT NULL
          OR NEW.confirmed_at IS NOT NULL
          OR NEW.retirement_reason NOT IN ('replaced_draft', 'discarded_draft')
          ${memberAuthority ? "OR (NEW.retirement_reason = 'discarded_draft' AND actor_role IS DISTINCT FROM 'primary_guardian')" : ''}
          OR NEW.retired_at IS NULL
          OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
        END IF;
        RETURN NEW;
      END IF;

      IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
        IF ${memberAuthority ? "(actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))" : 'actor_is_wife IS DISTINCT FROM true'}
          OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
          OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
          OR NEW.retirement_reason NOT IN ('replaced_confirmed', 'deactivated_confirmed')
          OR NEW.retired_at IS NULL
          OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
        END IF;
        RETURN NEW;
      END IF;

      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid child profile transition';
    END;
  `);
}

function expectedAsq3SelectPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedAsq3InsertPolicyExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (created_by_member_id = pa_local_pilot_current_member_id()) AND (version = 1) AND (status = 'draft'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (retirement_reason IS NULL) AND (retired_at IS NULL) AND (retired_by_member_id IS NULL) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = local_pilot_asq3_reports.created_by_member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedAsq3DraftDiscardUsingExpression(
  runtimeRole: string,
  reportAuthority = false,
): string {
  const actor = reportAuthority
    ? "((member.role = 'primary_guardian'::text) AND (member.status = 'active'::text))"
    : "(member.status = 'active'::text)";
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = 'draft'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND ${actor} AND (member.revoked_at IS NULL)))))`;
}

function expectedAsq3DraftDiscardCheckExpression(
  runtimeRole: string,
  reportAuthority = false,
): string {
  const actor = reportAuthority
    ? "((member.role = 'primary_guardian'::text) AND (member.status = 'active'::text))"
    : "(member.status = 'active'::text)";
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = 'superseded'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (retirement_reason = 'discarded_draft'::text) AND (retired_at IS NOT NULL) AND (retired_by_member_id = pa_local_pilot_current_member_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND ${actor} AND (member.revoked_at IS NULL)))))`;
}

function expectedAsq3WifeLifecycleUsingExpression(
  runtimeRole: string,
  reportAuthority = false,
): string {
  const actor = reportAuthority
    ? "member.role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text])"
    : "member.relationship = 'wife'::text";
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = ANY (ARRAY['draft'::text, 'confirmed'::text])) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (${actor}) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedAsq3WifeLifecycleCheckExpression(
  runtimeRole: string,
  reportAuthority = false,
): string {
  const actor = reportAuthority
    ? "member.role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text])"
    : "member.relationship = 'wife'::text";
  const attribution = reportAuthority
    ? '((is_current AND (confirmed_by_member_id = pa_local_pilot_current_member_id())) OR ((NOT is_current) AND (confirmed_by_member_id IS NOT NULL)))'
    : '(confirmed_by_member_id = pa_local_pilot_current_member_id())';
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (${actor}) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))) AND (((status = 'confirmed'::text) AND ${attribution} AND (confirmed_at IS NOT NULL) AND (retirement_reason IS NULL) AND (retired_at IS NULL) AND (retired_by_member_id IS NULL)) OR ((status = 'superseded'::text) AND (confirmed_by_member_id IS NOT NULL) AND (confirmed_at IS NOT NULL) AND (retirement_reason = 'deactivated_confirmed'::text) AND (retired_at IS NOT NULL) AND (retired_by_member_id = pa_local_pilot_current_member_id()))))`;
}

function expectedAsq3LineageLockUsingExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (((status = 'confirmed'::text) AND is_current) OR ((corrects_id IS NOT NULL) AND (status = 'superseded'::text) AND (NOT is_current) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (retirement_reason = 'discarded_draft'::text) AND (retired_at IS NOT NULL) AND (retired_by_member_id IS NOT NULL))) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedReportDeletePolicyExpression(
  runtimeRole: string,
  reportAuthority: boolean,
  documentType: 'asq3_report' | 'child_health_exam',
): string {
  const actor = reportAuthority
    ? "member.role = 'primary_guardian'::text"
    : "member.relationship = 'wife'::text";
  const schemaId = documentType === 'asq3_report' ? 'asq3-report/v1' : 'child-health-exam/v1';
  const lineage = reportAuthority
    ? " AND ((corrects_id IS NULL) OR ((status = 'superseded'::text) AND (retirement_reason = 'discarded_draft'::text) AND (confirmed_at IS NULL)))"
    : '';
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (document_type = '${documentType}'::text) AND (schema_id = '${schemaId}'::text) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (${actor}) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL))))${lineage})`;
}

function expectedChildResourcePolicies(
  includeChildGrowthJournals = false,
  hasGrowthAuthority = false,
): readonly (readonly unknown[])[] {
  const purgeExpression =
    "((CURRENT_USER = '<owner>'::name) AND (SESSION_USER = '<maintenance>'::name))";
  const policies: Array<readonly unknown[]> = CHILD_RESOURCE_CATALOG_SPECS.flatMap(({ table }) => {
    const runtimeExpression = expectedChildResourceRuntimePolicyExpression(table);
    const insertExpression = expectedChildResourceInsertPolicyExpression(table);
    return [
      [table, `${table}_purge_delete`, 'd', '<owner>', purgeExpression, null],
      [table, `${table}_purge_select`, 'r', '<owner>', purgeExpression, null],
      [
        table,
        `${table}_runtime_delete`,
        'd',
        '<runtime>',
        expectedGrowthDeleteExpression(table, hasGrowthAuthority),
        null,
      ],
      [table, `${table}_runtime_insert`, 'a', '<runtime>', null, insertExpression],
      [table, `${table}_runtime_select`, 'r', '<runtime>', runtimeExpression, null],
      [table, `${table}_runtime_update`, 'w', '<runtime>', runtimeExpression, runtimeExpression],
    ] as const;
  });
  if (includeChildGrowthJournals) {
    const table = 'local_pilot_child_growth_journals';
    const runtimeExpression = expectedChildResourceRuntimePolicyExpression(table);
    const insertExpression = expectedChildGrowthJournalInsertPolicyExpression();
    policies.push(
      [
        table,
        'local_pilot_child_growth_journals_purge_function_delete',
        'd',
        '<owner>',
        purgeExpression,
        null,
      ],
      [
        table,
        'local_pilot_child_growth_journals_purge_function_select',
        'r',
        '<owner>',
        purgeExpression,
        null,
      ],
      [
        table,
        'local_pilot_child_growth_journals_runtime_delete',
        'd',
        '<runtime>',
        expectedGrowthDeleteExpression(table, hasGrowthAuthority),
        null,
      ],
      [
        table,
        'local_pilot_child_growth_journals_runtime_insert',
        'a',
        '<runtime>',
        null,
        insertExpression,
      ],
      [
        table,
        'local_pilot_child_growth_journals_runtime_select',
        'r',
        '<runtime>',
        runtimeExpression,
        null,
      ],
      [
        table,
        'local_pilot_child_growth_journals_runtime_update',
        'w',
        '<runtime>',
        runtimeExpression,
        runtimeExpression,
      ],
    );
  }
  return policies.sort(compareNamedCatalogEntries);
}

function expectedReviewWorkItemPolicies(): readonly (readonly unknown[])[] {
  const purgeExpression =
    "((CURRENT_USER = '<owner>'::name) AND (SESSION_USER = '<maintenance>'::name))";
  const itemRuntime = expectedChildResourceRuntimePolicyExpression('local_pilot_review_work_items');
  const markerRuntime = `((CURRENT_USER = '<runtime>'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (member_id = pa_local_pilot_current_member_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_review_work_item_reads.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_review_work_item_reads.household_id) AND (member.id = local_pilot_review_work_item_reads.member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
  const itemInsert = `((CURRENT_USER = '<runtime>'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = 'open'::text) AND (closed_at IS NULL) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_review_work_items.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_review_work_items.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
  const leaseTable = 'local_pilot_review_reconcile_leases';
  const markerWrite =
    markerRuntime.slice(0, -1) +
    ` AND (EXISTS ( SELECT 1 FROM local_pilot_review_work_items item WHERE ((item.household_id = local_pilot_review_work_item_reads.household_id) AND (item.item_id = local_pilot_review_work_item_reads.item_id) AND (item.status = 'open'::text)))))`;
  const leaseRuntime = expectedChildResourceRuntimePolicyExpression(leaseTable);
  const leaseInsert = leaseRuntime.replace('AND (EXISTS', 'AND (generation = 1) AND (EXISTS');
  return [
    [leaseTable, `${leaseTable}_purge_function_delete`, 'd', '<owner>', purgeExpression, null],
    [leaseTable, `${leaseTable}_purge_function_select`, 'r', '<owner>', purgeExpression, null],
    [leaseTable, `${leaseTable}_runtime_insert`, 'a', '<runtime>', null, leaseInsert],
    [leaseTable, `${leaseTable}_runtime_select`, 'r', '<runtime>', leaseRuntime, null],
    [leaseTable, `${leaseTable}_runtime_update`, 'w', '<runtime>', leaseRuntime, leaseRuntime],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_purge_function_delete',
      'd',
      '<owner>',
      purgeExpression,
      null,
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_purge_function_select',
      'r',
      '<owner>',
      purgeExpression,
      null,
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_runtime_insert',
      'a',
      '<runtime>',
      null,
      markerWrite,
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_runtime_select',
      'r',
      '<runtime>',
      markerRuntime,
      null,
    ],
    [
      'local_pilot_review_work_item_reads',
      'local_pilot_review_work_item_reads_runtime_update',
      'w',
      '<runtime>',
      markerWrite,
      markerWrite,
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_purge_function_delete',
      'd',
      '<owner>',
      purgeExpression,
      null,
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_purge_function_select',
      'r',
      '<owner>',
      purgeExpression,
      null,
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_runtime_insert',
      'a',
      '<runtime>',
      null,
      itemInsert,
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_runtime_select',
      'r',
      '<runtime>',
      itemRuntime,
      null,
    ],
    [
      'local_pilot_review_work_items',
      'local_pilot_review_work_items_runtime_update',
      'w',
      '<runtime>',
      itemRuntime,
      itemRuntime,
    ],
  ] as const;
}

function expectedChildResourceRuntimePolicyExpression(table: string): string {
  return `((CURRENT_USER = '<runtime>'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = ${table}.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = ${table}.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedGrowthDeleteExpression(table: string, hasGrowthAuthority: boolean): string {
  const scope = expectedChildResourceRuntimePolicyExpression(table);
  if (!hasGrowthAuthority) return scope;
  const actor =
    table === 'local_pilot_child_toy_ability_links'
      ? "(member.role = 'primary_guardian'::text)"
      : "(member.role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text]))";
  const allowed = scope.replace(
    "(member.status = 'active'::text)",
    `${actor} AND (member.status = 'active'::text)`,
  );
  if (table === 'local_pilot_child_growth_journals') return allowed;
  const roleAndHousehold = allowed.slice(0, -1);
  if (table === 'local_pilot_child_toys' || table === 'local_pilot_child_books') {
    return `${roleAndHousehold} AND (status = 'active'::text))`;
  }
  const parent = table.includes('_toy_') ? 'toy' : 'book';
  return `${roleAndHousehold} AND (EXISTS ( SELECT 1 FROM local_pilot_child_${parent}s parent WHERE ((parent.household_id = ${table}.household_id) AND (parent.id = ${table}.${parent}_id) AND (parent.status = 'active'::text)) FOR SHARE OF parent)))`;
}

function expectedChildResourceInsertPolicyExpression(table: string): string {
  return `((CURRENT_USER = '<runtime>'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (created_by_member_id = pa_local_pilot_current_member_id()) AND (version = 1) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = ${table}.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = ${table}.household_id) AND (member.id = ${table}.created_by_member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildGrowthJournalInsertPolicyExpression(): string {
  const table = 'local_pilot_child_growth_journals';
  return `((CURRENT_USER = '<runtime>'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (created_by_member_id = pa_local_pilot_current_member_id()) AND (version = 1) AND (status = 'active'::text) AND (archived_at IS NULL) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = ${table}.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = ${table}.household_id) AND (member.id = ${table}.created_by_member_id) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedChildGrowthJournalTransitionGuardBody(): string {
  return compactExpectedSql(`
    BEGIN
      IF NEW.household_id IS DISTINCT FROM OLD.household_id
        OR NEW.id IS DISTINCT FROM OLD.id
        OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
        OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR NEW.version IS DISTINCT FROM OLD.version + 1
        OR NEW.updated_at IS DISTINCT FROM statement_timestamp()
        OR NEW.updated_at < OLD.updated_at THEN
        RAISE EXCEPTION USING
          ERRCODE = '23514',
          MESSAGE = 'invalid child growth-journal transition';
      END IF;

      IF OLD.status = 'active' AND NEW.status = 'active' THEN
        IF NEW.archived_at IS NOT NULL THEN
          RAISE EXCEPTION USING
            ERRCODE = '23514',
            MESSAGE = 'invalid child growth-journal transition';
        END IF;
        RETURN NEW;
      END IF;

      IF OLD.status = 'active' AND NEW.status = 'archived' THEN
        IF NEW.observed_on IS DISTINCT FROM OLD.observed_on
          OR NEW.payload_ciphertext IS DISTINCT FROM OLD.payload_ciphertext
          OR NEW.archived_at IS DISTINCT FROM NEW.updated_at THEN
          RAISE EXCEPTION USING
            ERRCODE = '23514',
            MESSAGE = 'invalid child growth-journal transition';
        END IF;
        RETURN NEW;
      END IF;

      IF OLD.status = 'archived' AND NEW.status = 'active' THEN
        IF NEW.observed_on IS DISTINCT FROM OLD.observed_on
          OR NEW.payload_ciphertext IS DISTINCT FROM OLD.payload_ciphertext
          OR NEW.archived_at IS NOT NULL THEN
          RAISE EXCEPTION USING
            ERRCODE = '23514',
            MESSAGE = 'invalid child growth-journal transition';
        END IF;
        RETURN NEW;
      END IF;

      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'invalid child growth-journal transition';
    END;
  `);
}

function expectedStructuredDocumentLineageGuardBody(reportAuthority: boolean): string {
  return compactExpectedSql(`
    DECLARE
      ${reportAuthority ? 'parent_report record;' : 'parent_report local_pilot_asq3_reports%ROWTYPE;'}
      latest_revision integer;
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        IF NEW.lineage_root_id IS DISTINCT FROM OLD.lineage_root_id
          OR NEW.corrects_id IS DISTINCT FROM OLD.corrects_id
          OR NEW.revision_number IS DISTINCT FROM OLD.revision_number THEN
          RAISE EXCEPTION USING
            ERRCODE = '23514',
            MESSAGE = 'structured document lineage metadata is immutable';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.corrects_id IS NULL THEN
        IF NEW.lineage_root_id IS DISTINCT FROM NEW.id
          OR NEW.revision_number IS DISTINCT FROM 1
          OR NEW.status IS DISTINCT FROM 'draft'
          OR NEW.is_current IS DISTINCT FROM false THEN
          RAISE EXCEPTION USING
            ERRCODE = '23514',
            MESSAGE = 'invalid structured document root lineage';
        END IF;
        RETURN NEW;
      END IF;

      ${reportAuthority ? 'SELECT parent.status, parent.is_current, parent.document_type, parent.schema_id, parent.lineage_root_id' : 'SELECT parent.*'}
      INTO parent_report
      FROM local_pilot_asq3_reports AS parent
      WHERE parent.household_id = NEW.household_id
        AND parent.id = NEW.corrects_id
      FOR UPDATE;

      IF NOT FOUND
        OR parent_report.status IS DISTINCT FROM 'confirmed'
        OR parent_report.is_current IS DISTINCT FROM true
        OR parent_report.document_type IS DISTINCT FROM NEW.document_type
        OR parent_report.schema_id IS DISTINCT FROM NEW.schema_id
        OR parent_report.lineage_root_id IS DISTINCT FROM NEW.lineage_root_id
        OR NEW.status IS DISTINCT FROM 'draft'
        OR NEW.is_current IS DISTINCT FROM false THEN
        RAISE EXCEPTION USING
          ERRCODE = '23514',
          MESSAGE = 'invalid structured document correction lineage';
      END IF;

      SELECT report.revision_number
      INTO latest_revision
      FROM local_pilot_asq3_reports AS report
      WHERE report.household_id = NEW.household_id
        AND report.lineage_root_id = NEW.lineage_root_id
      ORDER BY report.revision_number DESC
      LIMIT 1
      FOR UPDATE;

      IF NOT FOUND
        OR latest_revision >= 2147483647
        OR NEW.revision_number::bigint IS DISTINCT FROM latest_revision::bigint + 1 THEN
        RAISE EXCEPTION USING
          ERRCODE = '23514',
          MESSAGE = 'invalid structured document correction revision';
      END IF;

      RETURN NEW;
    END;
  `);
}

function expectedStructuredDocumentHandoffGuardBody(): string {
  return compactExpectedSql(`
    BEGIN
      IF OLD.status = 'confirmed'
        AND NEW.status = 'confirmed'
        AND OLD.is_current
        AND NOT NEW.is_current
        AND NOT EXISTS (
          SELECT 1
          FROM local_pilot_asq3_reports AS correction
          WHERE correction.household_id = OLD.household_id
            AND correction.corrects_id = OLD.id
            AND correction.lineage_root_id = OLD.lineage_root_id
            AND correction.document_type = OLD.document_type
            AND correction.schema_id = OLD.schema_id
            AND correction.status = 'confirmed'
            AND correction.is_current
        ) THEN
        RAISE EXCEPTION USING
          ERRCODE = '23514',
          MESSAGE = 'structured document correction handoff is incomplete';
      END IF;
      RETURN NULL;
    END;
  `);
}

function expectedAsq3DraftEditUsingExpression(runtimeRole: string): string {
  return expectedAsq3DraftDiscardUsingExpression(runtimeRole);
}

function expectedAsq3DraftEditCheckExpression(runtimeRole: string): string {
  return `((CURRENT_USER = '${runtimeRole}'::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = 'draft'::text) AND (confirmed_by_member_id IS NULL) AND (confirmed_at IS NULL) AND (retirement_reason IS NULL) AND (retired_at IS NULL) AND (retired_by_member_id IS NULL) AND (EXISTS ( SELECT 1 FROM local_pilot_households household WHERE ((household.id = local_pilot_asq3_reports.household_id) AND (household.status = 'active'::text) AND (household.stop_use_epoch = 0)))) AND (EXISTS ( SELECT 1 FROM local_pilot_members member WHERE ((member.household_id = local_pilot_asq3_reports.household_id) AND (member.id = pa_local_pilot_current_member_id()) AND (member.status = 'active'::text) AND (member.revoked_at IS NULL)))))`;
}

function expectedAsq3TransitionGuardBody(
  hasGuidedWorkflow = false,
  hasStructuredDocuments = false,
  hasStructuredDocumentLineage = false,
  hasReportAuthority = false,
): string {
  if (hasStructuredDocumentLineage) {
    return compactExpectedSql(`
      DECLARE
        actor_member_id uuid := pa_local_pilot_current_member_id();
        ${hasReportAuthority ? 'actor_role text;' : 'actor_is_wife boolean;'}
        payload_changed boolean :=
          NEW.report_ciphertext IS DISTINCT FROM OLD.report_ciphertext
          OR NEW.source_media_type IS DISTINCT FROM OLD.source_media_type
          OR NEW.source_byte_size IS DISTINCT FROM OLD.source_byte_size
          OR NEW.source_fingerprint IS DISTINCT FROM OLD.source_fingerprint
          OR NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext;
      BEGIN
        IF NEW.household_id IS DISTINCT FROM OLD.household_id
          OR NEW.id IS DISTINCT FROM OLD.id
          OR NEW.document_type IS DISTINCT FROM OLD.document_type
          OR NEW.schema_id IS DISTINCT FROM OLD.schema_id
          OR NEW.lineage_root_id IS DISTINCT FROM OLD.lineage_root_id
          OR NEW.corrects_id IS DISTINCT FROM OLD.corrects_id
          OR NEW.revision_number IS DISTINCT FROM OLD.revision_number
          OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at
          OR NEW.updated_at < OLD.updated_at THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
        END IF;

        SELECT ${hasReportAuthority ? 'member.role' : "member.relationship = 'wife'"}
        INTO ${hasReportAuthority ? 'actor_role' : 'actor_is_wife'}
        FROM local_pilot_members AS member
        WHERE member.household_id = OLD.household_id
          AND member.id = actor_member_id
          AND member.status = 'active'
          AND member.revoked_at IS NULL;

        -- Correction confirmation first retires only the predecessor's current
        -- marker. Its confirmed evidence, version and timestamps remain immutable.
        IF OLD.status = 'confirmed'
          AND NEW.status = 'confirmed'
          AND OLD.is_current
          AND NOT NEW.is_current THEN
          IF ${hasReportAuthority ? "(actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))" : 'actor_is_wife IS DISTINCT FROM true'}
            OR NEW.version IS DISTINCT FROM OLD.version
            OR payload_changed
            OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
            OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
            OR NEW.retirement_reason IS DISTINCT FROM OLD.retirement_reason
            OR NEW.retired_at IS DISTINCT FROM OLD.retired_at
            OR NEW.retired_by_member_id IS DISTINCT FROM OLD.retired_by_member_id
            OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
            OR NOT EXISTS (
              SELECT 1
              FROM local_pilot_asq3_reports AS correction
              WHERE correction.household_id = OLD.household_id
                AND correction.corrects_id = OLD.id
                AND correction.lineage_root_id = OLD.lineage_root_id
                AND correction.document_type = OLD.document_type
                AND correction.schema_id = OLD.schema_id
                AND correction.status = 'draft'
                AND NOT correction.is_current
            ) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
          END IF;
          RETURN NEW;
        END IF;

        IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR OLD.is_current
            OR NEW.is_current
            OR NEW.confirmed_by_member_id IS NOT NULL
            OR NEW.confirmed_at IS NOT NULL
            OR NEW.retirement_reason IS NOT NULL
            OR NEW.retired_at IS NOT NULL
            OR NEW.retired_by_member_id IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
          END IF;
          RETURN NEW;
        END IF;

        IF payload_changed THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
        END IF;

        IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR OLD.is_current
            OR NOT NEW.is_current
            OR ${hasReportAuthority ? "(actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))" : 'actor_is_wife IS DISTINCT FROM true'}
            OR NEW.confirmed_by_member_id IS DISTINCT FROM actor_member_id
            OR NEW.confirmed_at IS NULL
            OR NEW.retirement_reason IS NOT NULL
            OR NEW.retired_at IS NOT NULL
            OR NEW.retired_by_member_id IS NOT NULL
            OR (
              NEW.corrects_id IS NOT NULL
              AND NOT EXISTS (
                SELECT 1
                FROM local_pilot_asq3_reports AS parent
                WHERE parent.household_id = NEW.household_id
                  AND parent.id = NEW.corrects_id
                  AND parent.status = 'confirmed'
                  AND NOT parent.is_current
                  AND parent.document_type = NEW.document_type
                  AND parent.schema_id = NEW.schema_id
                  AND parent.lineage_root_id = NEW.lineage_root_id
              )
            ) THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
          END IF;
          RETURN NEW;
        END IF;

        IF OLD.status = 'draft' AND NEW.status = 'superseded' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR OLD.is_current
            OR NEW.is_current
            OR NEW.confirmed_by_member_id IS NOT NULL
            OR NEW.confirmed_at IS NOT NULL
            ${hasReportAuthority ? "OR actor_role IS DISTINCT FROM 'primary_guardian'" : ''}
            OR NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'
            OR NEW.retired_at IS NULL
            OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
          END IF;
          RETURN NEW;
        END IF;

        IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR NOT OLD.is_current
            OR NEW.is_current
            OR ${hasReportAuthority ? "(actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))" : 'actor_is_wife IS DISTINCT FROM true'}
            OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
            OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
            OR NEW.retirement_reason IS DISTINCT FROM 'deactivated_confirmed'
            OR NEW.retired_at IS NULL
            OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
          END IF;
          RETURN NEW;
        END IF;

        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid structured document transition';
      END;
    `);
  }
  if (hasStructuredDocuments) {
    return expectedAsq3TransitionGuardBody(true, false)
      .replace(
        'OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id',
        'OR NEW.document_type IS DISTINCT FROM OLD.document_type OR NEW.schema_id IS DISTINCT FROM OLD.schema_id OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id',
      )
      .replaceAll('invalid ASQ-3 report transition', 'invalid structured document transition');
  }
  if (hasGuidedWorkflow) {
    return compactExpectedSql(`
      DECLARE
        actor_member_id uuid := pa_local_pilot_current_member_id();
        actor_is_wife boolean;
        payload_changed boolean :=
          NEW.report_ciphertext IS DISTINCT FROM OLD.report_ciphertext
          OR NEW.source_media_type IS DISTINCT FROM OLD.source_media_type
          OR NEW.source_byte_size IS DISTINCT FROM OLD.source_byte_size
          OR NEW.source_fingerprint IS DISTINCT FROM OLD.source_fingerprint
          OR NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext;
      BEGIN
        IF NEW.household_id IS DISTINCT FROM OLD.household_id
          OR NEW.id IS DISTINCT FROM OLD.id
          OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at
          OR NEW.updated_at < OLD.updated_at THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
        END IF;

        SELECT member.relationship = 'wife'
        INTO actor_is_wife
        FROM local_pilot_members AS member
        WHERE member.household_id = OLD.household_id
          AND member.id = actor_member_id
          AND member.status = 'active'
          AND member.revoked_at IS NULL;

        IF OLD.status = 'draft' AND NEW.status = 'draft' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR NEW.confirmed_by_member_id IS NOT NULL
            OR NEW.confirmed_at IS NOT NULL
            OR NEW.retirement_reason IS NOT NULL
            OR NEW.retired_at IS NOT NULL
            OR NEW.retired_by_member_id IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
          END IF;
          RETURN NEW;
        END IF;

        IF payload_changed THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
        END IF;

        IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR actor_is_wife IS DISTINCT FROM true
            OR NEW.confirmed_by_member_id IS DISTINCT FROM actor_member_id
            OR NEW.confirmed_at IS NULL
            OR NEW.retirement_reason IS NOT NULL
            OR NEW.retired_at IS NOT NULL
            OR NEW.retired_by_member_id IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
          END IF;
          RETURN NEW;
        END IF;

        IF OLD.status = 'draft' AND NEW.status = 'superseded' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR NEW.confirmed_by_member_id IS NOT NULL
            OR NEW.confirmed_at IS NOT NULL
            OR NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'
            OR NEW.retired_at IS NULL
            OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
          END IF;
          RETURN NEW;
        END IF;

        IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
          IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
            OR actor_is_wife IS DISTINCT FROM true
            OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
            OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
            OR NEW.retirement_reason IS DISTINCT FROM 'deactivated_confirmed'
            OR NEW.retired_at IS NULL
            OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
          END IF;
          RETURN NEW;
        END IF;

        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
      END;
    `);
  }
  return compactExpectedSql(`
    DECLARE
      actor_member_id uuid := pa_local_pilot_current_member_id();
      actor_is_wife boolean;
    BEGIN
      IF NEW.household_id IS DISTINCT FROM OLD.household_id
        OR NEW.id IS DISTINCT FROM OLD.id
        OR NEW.report_ciphertext IS DISTINCT FROM OLD.report_ciphertext
        OR NEW.source_media_type IS DISTINCT FROM OLD.source_media_type
        OR NEW.source_byte_size IS DISTINCT FROM OLD.source_byte_size
        OR NEW.source_fingerprint IS DISTINCT FROM OLD.source_fingerprint
        OR NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext
        OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR NEW.updated_at < OLD.updated_at THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
      END IF;

      SELECT member.relationship = 'wife'
      INTO actor_is_wife
      FROM local_pilot_members AS member
      WHERE member.household_id = OLD.household_id
        AND member.id = actor_member_id
        AND member.status = 'active'
        AND member.revoked_at IS NULL;

      IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
        IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
          OR actor_is_wife IS DISTINCT FROM true
          OR NEW.confirmed_by_member_id IS DISTINCT FROM actor_member_id
          OR NEW.confirmed_at IS NULL
          OR NEW.retirement_reason IS NOT NULL
          OR NEW.retired_at IS NOT NULL
          OR NEW.retired_by_member_id IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
        END IF;
        RETURN NEW;
      END IF;

      IF OLD.status = 'draft' AND NEW.status = 'superseded' THEN
        IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
          OR NEW.confirmed_by_member_id IS NOT NULL
          OR NEW.confirmed_at IS NOT NULL
          OR NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'
          OR NEW.retired_at IS NULL
          OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
        END IF;
        RETURN NEW;
      END IF;

      IF OLD.status = 'confirmed' AND NEW.status = 'superseded' THEN
        IF NEW.version::bigint IS DISTINCT FROM OLD.version::bigint + 1
          OR actor_is_wife IS DISTINCT FROM true
          OR NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id
          OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
          OR NEW.retirement_reason IS DISTINCT FROM 'deactivated_confirmed'
          OR NEW.retired_at IS NULL
          OR NEW.retired_by_member_id IS DISTINCT FROM actor_member_id THEN
          RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
        END IF;
        RETURN NEW;
      END IF;

      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid ASQ-3 report transition';
    END;
  `);
}

function expectedMigratorHouseholdProvisionExpression(): string {
  return `((CURRENT_USER = SESSION_USER) AND (status = 'active'::text) AND (stop_use_epoch = 0))`;
}

function expectedMigratorMemberProvisionExpression(): string {
  return `((CURRENT_USER = SESSION_USER) AND (relationship = ANY (ARRAY['husband'::text, 'wife'::text])) AND (status = 'active'::text) AND (version = 1) AND (revoked_at IS NULL))`;
}

function expectedPrincipalHelperBody(setting: 'app.household_id' | 'app.member_id'): string {
  return `SELECT CASE WHEN configured.scope ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN configured.scope::uuid ELSE NULL END FROM ( SELECT pg_catalog.current_setting('${setting}', true) AS scope ) AS configured`;
}

function runtimeAttestationSql(): string {
  return `WITH runtime_role AS (
            SELECT role.*
            FROM pg_catalog.pg_roles AS role
            WHERE role.rolname = $1
              AND (
                NOT $13::boolean
                OR (
                  role.oid = current_user::pg_catalog.regrole
                  AND current_user = session_user
                )
              )
          ),
          issuer_role AS (
            SELECT issuer.*
            FROM pg_catalog.pg_roles AS issuer
            WHERE issuer.rolname = $14
          ),
          maintenance_role AS (
            SELECT maintenance.*
            FROM pg_catalog.pg_roles AS maintenance
            WHERE maintenance.rolname = $21
          ),
          target_schema AS (
            SELECT namespace.*
            FROM pg_catalog.pg_namespace AS namespace
            WHERE namespace.nspname = $2
          ),
          target_database AS (
            SELECT database.*
            FROM pg_catalog.pg_database AS database
            WHERE database.datname = pg_catalog.current_database()
          ),
          owner_role AS (
            SELECT owner.*
            FROM pg_catalog.pg_roles AS owner
            WHERE owner.oid = (SELECT schema.nspowner FROM target_schema AS schema)
          ),
          ${WORKER_ROLE_CTES},
          ${JOB_CATALOG_CTES},
          ${REPORT_OBJECT_CATALOG_CTES},
          ${KNOWLEDGE_CATALOG_CTES},
          child_resource_relations(name) AS (
            VALUES
              ('local_pilot_child_toys'),
              ('local_pilot_child_toy_ability_links'),
              ('local_pilot_child_toy_challenges'),
              ('local_pilot_child_toy_play_events'),
              ('local_pilot_child_books'),
              ('local_pilot_child_book_goals'),
              ('local_pilot_child_book_reading_events')
            UNION ALL
            SELECT 'local_pilot_child_growth_journals' WHERE $59::boolean
          ),
          child_resource_objects(name) AS (
            SELECT name FROM child_resource_relations
            UNION ALL VALUES
              ('local_pilot_child_toys_pkey'),
              ('local_pilot_child_toys_idempotency_unique'),
              ('local_pilot_child_toys_household_created_idx'),
              ('local_pilot_child_toy_ability_links_pkey'),
              ('local_pilot_child_toy_ability_links_idempotency_unique'),
              ('local_pilot_child_toy_ability_links_parent_created_idx'),
              ('local_pilot_child_toy_challenges_pkey'),
              ('local_pilot_child_toy_challenges_idempotency_unique'),
              ('local_pilot_child_toy_challenges_parent_created_idx'),
              ('local_pilot_child_toy_play_events_pkey'),
              ('local_pilot_child_toy_play_events_idempotency_unique'),
              ('local_pilot_child_toy_play_events_parent_created_idx'),
              ('local_pilot_child_books_pkey'),
              ('local_pilot_child_books_idempotency_unique'),
              ('local_pilot_child_books_household_created_idx'),
              ('local_pilot_child_book_goals_pkey'),
              ('local_pilot_child_book_goals_idempotency_unique'),
              ('local_pilot_child_book_goals_parent_created_idx'),
              ('local_pilot_child_book_reading_events_pkey'),
              ('local_pilot_child_book_reading_events_idempotency_unique'),
              ('local_pilot_child_book_reading_events_parent_created_idx')
            UNION ALL
            SELECT growth_object.name
            FROM (VALUES
              ('local_pilot_child_growth_journals_pkey'),
              ('local_pilot_child_growth_journals_idempotency_unique'),
              ('local_pilot_child_growth_journals_household_observed_idx')
            ) AS growth_object(name)
            WHERE $59::boolean
          ),
          child_resource_types(name) AS (
            SELECT name FROM child_resource_relations
            UNION ALL SELECT '_' || name FROM child_resource_relations
          ),
          review_relations(name) AS (
            SELECT review_relation.name
            FROM (VALUES
              ('local_pilot_review_reconcile_leases'),
              ('local_pilot_review_work_items'),
              ('local_pilot_review_work_item_reads')
            ) AS review_relation(name)
            WHERE $65::boolean
          ),
          review_objects(name) AS (
            SELECT name FROM review_relations
            UNION ALL
            SELECT review_object.name
            FROM (VALUES
              ('local_pilot_review_reconcile_leases_pkey'),
              ('local_pilot_review_work_items_pkey'),
              ('local_pilot_review_work_items_identity_unique'),
              ('local_pilot_review_work_items_inbox_idx'),
              ('local_pilot_review_work_item_reads_pkey')
            ) AS review_object(name)
            WHERE $65::boolean
          ),
          review_types(name) AS (
            SELECT name FROM review_relations
            UNION ALL SELECT '_' || name FROM review_relations
          )
          SELECT (
            (NOT $82::boolean OR (SELECT sha256 FROM report_object_catalog) = $83::text)
            AND (NOT $84::boolean OR (SELECT sha256 FROM knowledge_catalog) = $85::text)
            AND (NOT $86::boolean OR (SELECT sha256 FROM job_catalog) = $87::text)
            AND (SELECT ok FROM worker_boundary)
            AND role.rolcanlogin
            AND issuer.rolcanlogin
            AND maintenance.rolcanlogin
            AND owner.rolcanlogin
            AND issuer.oid <> role.oid
            AND maintenance.oid <> role.oid
            AND maintenance.oid <> issuer.oid
            AND maintenance.oid <> schema.nspowner
            AND maintenance.oid <> database.datdba
            AND issuer.oid <> schema.nspowner
            AND issuer.oid <> database.datdba
            AND NOT issuer.rolsuper
            AND NOT issuer.rolbypassrls
            AND NOT issuer.rolcreatedb
            AND NOT issuer.rolcreaterole
            AND NOT issuer.rolinherit
            AND NOT issuer.rolreplication
            AND NOT maintenance.rolsuper
            AND NOT maintenance.rolbypassrls
            AND NOT maintenance.rolcreatedb
            AND NOT maintenance.rolcreaterole
            AND NOT maintenance.rolinherit
            AND NOT maintenance.rolreplication
            AND NOT owner.rolsuper
            AND NOT owner.rolbypassrls
            AND NOT owner.rolcreatedb
            AND NOT owner.rolcreaterole
            AND NOT owner.rolinherit
            AND NOT owner.rolreplication
            AND owner.oid = schema.nspowner
            AND owner.oid = database.datdba
            AND NOT role.rolsuper
            AND NOT role.rolbypassrls
            AND NOT role.rolcreatedb
            AND NOT role.rolcreaterole
            AND NOT role.rolinherit
            AND NOT role.rolreplication
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_db_role_setting AS role_setting
              WHERE role_setting.setrole IN (role.oid, issuer.oid, maintenance.oid)
            )
            AND pg_catalog.current_setting('role') = 'none'
            AND pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($2)
            AND pg_catalog.current_schemas(false)::text[] = ARRAY[$2]::text[]
            AND NULLIF(pg_catalog.current_setting('app.household_id', true), '') IS NULL
            AND NULLIF(pg_catalog.current_setting('app.member_id', true), '') IS NULL
            AND NOT pg_catalog.pg_has_role(role.oid, schema.nspowner, 'MEMBER')
            AND NOT pg_catalog.pg_has_role(role.oid, database.datdba, 'MEMBER')
            AND NOT pg_catalog.pg_has_role(issuer.oid, schema.nspowner, 'MEMBER')
            AND NOT pg_catalog.pg_has_role(issuer.oid, database.datdba, 'MEMBER')
            AND NOT pg_catalog.pg_has_role(maintenance.oid, schema.nspowner, 'MEMBER')
            AND NOT pg_catalog.pg_has_role(maintenance.oid, database.datdba, 'MEMBER')
            AND pg_catalog.has_database_privilege(role.oid, database.oid, 'CONNECT')
            AND NOT pg_catalog.has_database_privilege(role.oid, database.oid, 'CREATE')
            AND NOT pg_catalog.has_database_privilege(role.oid, database.oid, 'TEMP')
            AND NOT pg_catalog.has_schema_privilege(role.oid, schema.oid, 'CREATE')
            AND pg_catalog.has_database_privilege(issuer.oid, database.oid, 'CONNECT')
            AND NOT pg_catalog.has_database_privilege(issuer.oid, database.oid, 'CREATE')
            AND NOT pg_catalog.has_database_privilege(issuer.oid, database.oid, 'TEMP')
            AND pg_catalog.has_schema_privilege(issuer.oid, schema.oid, 'USAGE')
            AND NOT pg_catalog.has_schema_privilege(issuer.oid, schema.oid, 'CREATE')
            AND pg_catalog.has_database_privilege(maintenance.oid, database.oid, 'CONNECT')
            AND NOT pg_catalog.has_database_privilege(maintenance.oid, database.oid, 'CREATE')
            AND NOT pg_catalog.has_database_privilege(maintenance.oid, database.oid, 'TEMP')
            AND pg_catalog.has_schema_privilege(maintenance.oid, schema.oid, 'USAGE') = $22::boolean
            AND NOT pg_catalog.has_schema_privilege(maintenance.oid, schema.oid, 'CREATE')
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_auth_members AS membership
              WHERE membership.member IN (
                      role.oid,
                      issuer.oid,
                      maintenance.oid,
                      owner.oid,
                      schema.nspowner,
                      database.datdba
                    )
                 OR membership.roleid IN (
                      role.oid,
                      issuer.oid,
                      maintenance.oid,
                      owner.oid,
                      schema.nspowner,
                      database.datdba
                    )
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_parameter_acl AS parameter_acl
              WHERE pg_catalog.has_parameter_privilege(role.oid, parameter_acl.parname, 'SET')
                 OR pg_catalog.has_parameter_privilege(
                      role.oid,
                      parameter_acl.parname,
                      'ALTER SYSTEM'
                    )
                 OR pg_catalog.has_parameter_privilege(issuer.oid, parameter_acl.parname, 'SET')
                 OR pg_catalog.has_parameter_privilege(
                      issuer.oid,
                      parameter_acl.parname,
                      'ALTER SYSTEM'
                    )
                 OR pg_catalog.has_parameter_privilege(
                      maintenance.oid,
                      parameter_acl.parname,
                      'SET'
                    )
                 OR pg_catalog.has_parameter_privilege(
                      maintenance.oid,
                      parameter_acl.parname,
                      'ALTER SYSTEM'
                    )
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_namespace AS namespace
              WHERE namespace.nspowner = maintenance.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_class AS relation
              WHERE relation.relowner = maintenance.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_proc AS routine
              WHERE routine.proowner = maintenance.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_type AS type_row
              WHERE type_row.typowner = maintenance.oid
            )
            AND (
              SELECT count(*) = CASE WHEN $81::boolean THEN 90 WHEN $80::boolean THEN 87 WHEN $79::boolean THEN 86 WHEN $78::boolean THEN 84 WHEN $77::boolean THEN 82 WHEN $74::boolean THEN 81 WHEN $73::boolean THEN 78 WHEN $67::boolean THEN 76 WHEN $65::boolean THEN 75 WHEN $61::boolean THEN 67 WHEN $59::boolean THEN 64 WHEN $54::boolean THEN 60 WHEN $40::boolean THEN 32 WHEN $32::boolean THEN 29 WHEN $25::boolean THEN 24 WHEN $22::boolean THEN 20 WHEN $17::boolean THEN 17 ELSE 14 END
                     AND bool_and(relation.relowner = schema.nspowner)
                     AND bool_and(relation.relpersistence = 'p')
                     AND count(*) FILTER (
                       WHERE relation.relkind IN ('r', 'p')
                         AND (relation.relname = ANY(ARRAY[
                           'schema_migrations',
                           'local_pilot_asq3_reports',
                           'local_pilot_child_profile_revisions',
                           'local_pilot_conversations',
                           'local_pilot_deletion_requests',
                           'local_pilot_households',
                           'local_pilot_login_proofs',
                           'local_pilot_members',
                           'local_pilot_purge_receipts',
                           'local_pilot_turns'
                         ]::text[]) OR ($81::boolean AND relation.relname='local_pilot_report_blob_sources') OR ($79::boolean AND relation.relname = 'local_pilot_private_review_audit') OR ($74::boolean AND relation.relname = 'local_pilot_accounts') OR ($73::boolean AND relation.relname = 'local_pilot_member_role_events') OR ($54::boolean AND EXISTS (
                           SELECT 1 FROM child_resource_relations AS resource
                           WHERE resource.name = relation.relname
                         )) OR ($65::boolean AND EXISTS (
                           SELECT 1 FROM review_relations AS review
                           WHERE review.name = relation.relname
                         )))
                         AND ($17::boolean OR relation.relname <> 'local_pilot_deletion_requests')
                         AND ($22::boolean OR relation.relname <> 'local_pilot_purge_receipts')
                         AND ($25::boolean OR relation.relname <> 'local_pilot_child_profile_revisions')
                         AND ($32::boolean OR relation.relname <> 'local_pilot_conversations')
                         AND ($40::boolean OR relation.relname <> 'local_pilot_asq3_reports')
                     ) = CASE WHEN $81::boolean THEN 25 WHEN $79::boolean THEN 24 WHEN $74::boolean THEN 23 WHEN $73::boolean THEN 22 WHEN $65::boolean THEN 21 WHEN $59::boolean THEN 18 WHEN $54::boolean THEN 17 WHEN $40::boolean THEN 10 WHEN $32::boolean THEN 9 WHEN $25::boolean THEN 8 WHEN $22::boolean THEN 7 WHEN $17::boolean THEN 6 ELSE 5 END
                     AND count(*) FILTER (
                       WHERE relation.relkind = 'i'
                         AND (relation.relname = ANY(ARRAY[
                           'schema_migrations_pkey',
                           'local_pilot_asq3_reports_pkey',
                           'local_pilot_asq3_reports_household_created_idx',
                           'local_pilot_asq3_reports_corrects_unique',
                           'local_pilot_asq3_reports_current_unique',
                           'local_pilot_asq3_reports_lineage_revision_unique',
                           'local_pilot_child_profile_revisions_pkey',
                           'local_pilot_child_profile_revisions_one_draft_idx',
                           'local_pilot_child_profile_revisions_one_confirmed_idx',
                           'local_pilot_conversations_pkey',
                           'local_pilot_conversations_member_id_unique',
                           'local_pilot_conversations_member_created_idx',
                           'local_pilot_deletion_requests_pkey',
                           'local_pilot_deletion_requests_household_unique',
                           'local_pilot_households_pkey',
                           'local_pilot_login_proofs_pkey',
                           'local_pilot_members_pkey',
                           'local_pilot_members_household_id_unique',
                           'local_pilot_members_household_relationship_unique',
                           'local_pilot_purge_receipts_pkey',
                           'local_pilot_purge_receipts_household_unique',
                           'local_pilot_turns_pkey',
                           'local_pilot_turns_request_unique',
                           'local_pilot_turns_member_created_idx',
                           'local_pilot_turns_conversation_created_idx'
                         ]::text[]) OR ($54::boolean AND EXISTS (
                           SELECT 1 FROM child_resource_objects AS resource
                           WHERE resource.name = relation.relname
                             AND NOT EXISTS (
                               SELECT 1 FROM child_resource_relations AS child_table
                               WHERE child_table.name = resource.name
                             )
                         )) OR ($81::boolean AND relation.relname IN (
                           'local_pilot_report_blob_sources_pkey', 'local_pilot_report_blob_sources_object_unique'
                         )) OR ($80::boolean AND relation.relname='local_pilot_accounts_recovery_digest_idx') OR ($79::boolean AND relation.relname='local_pilot_private_review_household_idx') OR ($78::boolean AND relation.relname IN ('local_pilot_accounts_credential_idx','local_pilot_accounts_device_sessions_idx')) OR ($77::boolean AND relation.relname='local_pilot_accounts_claim_digest_idx') OR ($74::boolean AND relation.relname IN ('local_pilot_accounts_pkey','local_pilot_accounts_household_member_key')) OR ($73::boolean AND relation.relname = 'local_pilot_member_role_events_pkey') OR ($67::boolean AND relation.relname = 'local_pilot_members_active_primary_idx') OR ($65::boolean AND EXISTS (
                           SELECT 1 FROM review_objects AS review
                           WHERE review.name = relation.relname
                             AND NOT EXISTS (
                               SELECT 1 FROM review_relations AS review_table
                               WHERE review_table.name = review.name
                             )
                         )))
                         AND (
                           $17::boolean
                           OR relation.relname NOT IN (
                             'local_pilot_deletion_requests_pkey',
                             'local_pilot_deletion_requests_household_unique'
                           )
                         )
                         AND (
                           $22::boolean
                           OR relation.relname NOT IN (
                             'local_pilot_purge_receipts_pkey',
                             'local_pilot_purge_receipts_household_unique'
                           )
                         )
                         AND (
                           $25::boolean
                           OR relation.relname NOT IN (
                             'local_pilot_child_profile_revisions_pkey',
                             'local_pilot_child_profile_revisions_one_draft_idx',
                             'local_pilot_child_profile_revisions_one_confirmed_idx'
                           )
                         )
                         AND (
                           $32::boolean
                           OR relation.relname NOT IN (
                             'local_pilot_conversations_pkey',
                             'local_pilot_conversations_member_id_unique',
                             'local_pilot_conversations_member_created_idx',
                             'local_pilot_turns_conversation_created_idx'
                           )
                         )
                         AND (
                           $40::boolean
                           OR relation.relname NOT IN (
                             'local_pilot_asq3_reports_pkey',
                             'local_pilot_asq3_reports_household_created_idx'
                           )
                         )
                     ) = CASE WHEN $81::boolean THEN 65 WHEN $80::boolean THEN 63 WHEN $79::boolean THEN 62 WHEN $78::boolean THEN 61 WHEN $77::boolean THEN 59 WHEN $74::boolean THEN 58 WHEN $73::boolean THEN 56 WHEN $67::boolean THEN 55 WHEN $65::boolean THEN 54 WHEN $61::boolean THEN 49 WHEN $59::boolean THEN 46 WHEN $54::boolean THEN 43 WHEN $40::boolean THEN 22 WHEN $32::boolean THEN 20 WHEN $25::boolean THEN 16 WHEN $22::boolean THEN 13 WHEN $17::boolean THEN 11 ELSE 9 END
              FROM pg_catalog.pg_class AS relation
              WHERE relation.relnamespace = schema.oid
                AND (NOT $82::boolean OR relation.oid NOT IN (SELECT oid FROM report_object_relations))
                AND (NOT $84::boolean OR relation.oid NOT IN (SELECT oid FROM knowledge_relations))
                AND (NOT $86::boolean OR relation.oid NOT IN (SELECT oid FROM job_relations))
            )
            AND (
              SELECT count(*) = CASE WHEN $81::boolean THEN 50 WHEN $79::boolean THEN 48 WHEN $74::boolean THEN 46 WHEN $73::boolean THEN 44 WHEN $65::boolean THEN 42 WHEN $59::boolean THEN 36 WHEN $54::boolean THEN 34 WHEN $40::boolean THEN 20 WHEN $32::boolean THEN 18 WHEN $25::boolean THEN 16 WHEN $22::boolean THEN 14 WHEN $17::boolean THEN 12 ELSE 10 END
                     AND bool_and(type_row.typowner = schema.nspowner)
                     AND bool_and(type_row.typname = ANY(ARRAY[
                       'schema_migrations', '_schema_migrations',
                       'local_pilot_asq3_reports', '_local_pilot_asq3_reports',
                       'local_pilot_child_profile_revisions',
                       '_local_pilot_child_profile_revisions',
                       'local_pilot_conversations', '_local_pilot_conversations',
                       'local_pilot_deletion_requests', '_local_pilot_deletion_requests',
                       'local_pilot_households', '_local_pilot_households',
                       'local_pilot_login_proofs', '_local_pilot_login_proofs',
                       'local_pilot_members', '_local_pilot_members',
                       'local_pilot_purge_receipts', '_local_pilot_purge_receipts',
                       'local_pilot_turns', '_local_pilot_turns'
                     ]::text[]) OR ($81::boolean AND type_row.typname IN ('local_pilot_report_blob_sources','_local_pilot_report_blob_sources')) OR ($79::boolean AND type_row.typname IN ('local_pilot_private_review_audit','_local_pilot_private_review_audit')) OR ($74::boolean AND type_row.typname IN ('local_pilot_accounts','_local_pilot_accounts')) OR ($73::boolean AND type_row.typname IN ('local_pilot_member_role_events','_local_pilot_member_role_events')) OR ($54::boolean AND EXISTS (
                       SELECT 1 FROM child_resource_types AS resource
                       WHERE resource.name = type_row.typname
                     )) OR ($65::boolean AND EXISTS (
                       SELECT 1 FROM review_types AS review
                       WHERE review.name = type_row.typname
                     )))
                     AND bool_and(
                       $17::boolean
                       OR type_row.typname NOT IN (
                         'local_pilot_deletion_requests', '_local_pilot_deletion_requests'
                       )
                     )
                     AND bool_and(
                       $22::boolean
                       OR type_row.typname NOT IN (
                         'local_pilot_purge_receipts', '_local_pilot_purge_receipts'
                       )
                     )
                     AND bool_and(
                       $25::boolean
                       OR type_row.typname NOT IN (
                         'local_pilot_child_profile_revisions',
                         '_local_pilot_child_profile_revisions'
                       )
                     )
                     AND bool_and(
                       $32::boolean
                       OR type_row.typname NOT IN (
                         'local_pilot_conversations', '_local_pilot_conversations'
                       )
                     )
                     AND bool_and(
                       $40::boolean
                       OR type_row.typname NOT IN (
                         'local_pilot_asq3_reports', '_local_pilot_asq3_reports'
                       )
                     )
              FROM pg_catalog.pg_type AS type_row
              WHERE type_row.typnamespace = schema.oid
                AND (NOT $84::boolean OR type_row.oid NOT IN (SELECT oid FROM knowledge_types))
                AND (NOT $86::boolean OR type_row.oid NOT IN (SELECT oid FROM job_types))
                AND (NOT $82::boolean OR type_row.typname NOT IN
                  ('local_pilot_report_object_writes','_local_pilot_report_object_writes',
                   'local_pilot_report_object_cleanup','_local_pilot_report_object_cleanup',
                   'local_pilot_report_object_fence','_local_pilot_report_object_fence'))
            )
            AND (
              NOT $54::boolean
              OR (
                SELECT count(*) = CASE WHEN $59::boolean THEN 8 ELSE 7 END
                       AND bool_and(relation.relkind = 'r')
                       AND bool_and(relation.relpersistence = 'p')
                       AND bool_and(relation.relowner = schema.nspowner)
                       AND bool_and(relation.relrowsecurity)
                       AND bool_and(relation.relforcerowsecurity)
                FROM pg_catalog.pg_class AS relation
                JOIN child_resource_relations AS resource ON resource.name = relation.relname
                WHERE relation.relnamespace = schema.oid
              )
            )
            AND (
              NOT $56::boolean
              OR (
                SELECT count(*) = CASE WHEN $59::boolean THEN 8 ELSE 7 END
                       AND bool_and(
                         pg_catalog.has_table_privilege(
                           schema.nspowner, relation.oid, 'SELECT'
                         )
                       )
                       AND bool_and(
                         pg_catalog.has_table_privilege(
                           schema.nspowner, relation.oid, 'DELETE'
                         )
                       )
                       AND bool_and(
                         NOT pg_catalog.has_table_privilege(
                           schema.nspowner, relation.oid, 'INSERT'
                         )
                       )
                       AND bool_and(
                         NOT pg_catalog.has_table_privilege(
                           schema.nspowner, relation.oid, 'UPDATE'
                         )
                       )
                       AND bool_and(
                         (
                           SELECT pg_catalog.array_agg(
                             privilege.privilege_type ORDER BY privilege.privilege_type
                           )
                           FROM pg_catalog.aclexplode(relation.relacl) AS privilege
                           WHERE privilege.grantee = schema.nspowner
                         ) IS NOT DISTINCT FROM ARRAY['DELETE', 'SELECT']::text[]
                       )
                       AND bool_and(
                         NOT EXISTS (
                           SELECT 1
                           FROM pg_catalog.aclexplode(relation.relacl) AS privilege
                           WHERE privilege.grantee = schema.nspowner
                             AND privilege.is_grantable
                         )
                       )
                       AND bool_and(
                         pg_catalog.has_column_privilege(
                           schema.nspowner, relation.oid, 'id', 'UPDATE'
                         )
                       )
                       AND bool_and(
                         (
                           SELECT pg_catalog.array_agg(
                             privilege.privilege_type ORDER BY privilege.privilege_type
                           )
                           FROM pg_catalog.pg_attribute AS attribute
                           CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
                           WHERE attribute.attrelid = relation.oid
                             AND attribute.attnum > 0
                             AND NOT attribute.attisdropped
                             AND attribute.attname = 'id'
                             AND privilege.grantee = schema.nspowner
                         ) IS NOT DISTINCT FROM ARRAY['UPDATE']::text[]
                       )
                       AND bool_and(
                         NOT EXISTS (
                           SELECT 1
                           FROM pg_catalog.pg_attribute AS attribute
                           CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
                           WHERE attribute.attrelid = relation.oid
                             AND attribute.attnum > 0
                             AND NOT attribute.attisdropped
                             AND privilege.grantee = schema.nspowner
                             AND privilege.is_grantable
                         )
                       )
                       AND bool_and(
                         NOT EXISTS (
                           SELECT 1
                           FROM pg_catalog.pg_attribute AS attribute
                           CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
                           WHERE attribute.attrelid = relation.oid
                             AND attribute.attnum > 0
                             AND NOT attribute.attisdropped
                             AND attribute.attname <> 'id'
                             AND privilege.grantee = schema.nspowner
                         )
                       )
                FROM pg_catalog.pg_class AS relation
                JOIN child_resource_relations AS resource ON resource.name = relation.relname
                WHERE relation.relnamespace = schema.oid
              )
            )
            AND (NOT $74::boolean OR EXISTS (
              SELECT 1 FROM pg_catalog.pg_class AS a
              WHERE a.relnamespace = schema.oid AND a.relname = 'local_pilot_accounts'
                AND (SELECT pg_catalog.array_agg(acl.privilege_type ORDER BY acl.privilege_type)
                     FROM pg_catalog.aclexplode(a.relacl) acl
                     WHERE acl.grantee = schema.nspowner AND NOT acl.is_grantable)
                    = ARRAY['DELETE','INSERT','SELECT']::text[]
                AND NOT EXISTS (SELECT FROM pg_catalog.aclexplode(a.relacl) acl
                                WHERE acl.grantee <> schema.nspowner OR acl.is_grantable)
                AND (SELECT pg_catalog.array_agg(attr.attname::text ORDER BY attr.attname)
                     FROM pg_catalog.pg_attribute attr
                     CROSS JOIN LATERAL pg_catalog.aclexplode(attr.attacl) acl
                     WHERE attr.attrelid = a.oid AND acl.grantee = schema.nspowner
                       AND acl.privilege_type = 'UPDATE' AND NOT acl.is_grantable)
                    = CASE WHEN $80::boolean THEN ARRAY['auth_version','claim_digest','claim_expires_at','claim_generation','credential_counter','credential_id','credential_key','device_sessions','passkey_recovered_at','recovery_digest','status'] WHEN $78::boolean THEN ARRAY['auth_version','claim_digest','claim_expires_at','claim_generation','credential_counter','credential_id','credential_key','device_sessions','recovery_digest','status'] WHEN $77::boolean THEN ARRAY['auth_version','claim_digest','claim_expires_at','claim_generation','status'] ELSE ARRAY['auth_version','status'] END
                AND NOT EXISTS (
                  SELECT FROM pg_catalog.pg_attribute attr
                  CROSS JOIN LATERAL pg_catalog.aclexplode(attr.attacl) acl
                  WHERE attr.attrelid = a.oid AND (acl.grantee <> schema.nspowner
                    OR acl.privilege_type <> 'UPDATE' OR acl.is_grantable))
            ))
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_collation AS object_row
              WHERE object_row.collnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_conversion AS object_row
              WHERE object_row.connamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_operator AS object_row
              WHERE object_row.oprnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_opclass AS object_row
              WHERE object_row.opcnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_opfamily AS object_row
              WHERE object_row.opfnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_ts_parser AS object_row
              WHERE object_row.prsnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_ts_dict AS object_row
              WHERE object_row.dictnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_ts_template AS object_row
              WHERE object_row.tmplnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_ts_config AS object_row
              WHERE object_row.cfgnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_statistic_ext AS object_row
              WHERE object_row.stxnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_extension AS object_row
              WHERE object_row.extnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_default_acl AS object_row
              WHERE object_row.defaclnamespace = schema.oid
            )
            AND (
              SELECT COALESCE(
                       pg_catalog.jsonb_agg(
                         pg_catalog.jsonb_build_array(
                           relation.relname,
                           (
                             SELECT count(*)::text
                             FROM pg_catalog.pg_attribute AS logical_attribute
                             WHERE logical_attribute.attrelid = attribute.attrelid
                               AND logical_attribute.attnum > 0
                               AND NOT logical_attribute.attisdropped
                               AND logical_attribute.attnum <= attribute.attnum
                           ),
                           attribute.attname,
                           pg_catalog.format_type(attribute.atttypid, attribute.atttypmod),
                           attribute.attnotnull::text,
                           pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid),
                           attribute.attidentity::text,
                           attribute.attgenerated::text
                         )
                         ORDER BY relation.relname, attribute.attnum
                       ),
                       '[]'::jsonb
                     ) = $8::jsonb
              FROM pg_catalog.pg_class AS relation
              JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
              LEFT JOIN pg_catalog.pg_attrdef AS default_value
                ON default_value.adrelid = relation.oid
               AND default_value.adnum = attribute.attnum
              WHERE relation.relnamespace = schema.oid
                AND relation.relkind = 'r'
                AND (NOT $82::boolean OR relation.oid NOT IN (SELECT oid FROM report_object_tables))
                AND (NOT $84::boolean OR relation.oid NOT IN (SELECT oid FROM knowledge_tables))
                AND (NOT $86::boolean OR relation.oid NOT IN (SELECT oid FROM job_tables))
                AND attribute.attnum > 0
                AND NOT attribute.attisdropped
            )
            AND (
              SELECT COALESCE(
                       pg_catalog.jsonb_agg(
                         pg_catalog.jsonb_build_array(
                           relation.relname,
                           constraint_row.conname,
                           constraint_row.contype::text,
                           constraint_row.condeferrable::text,
                           constraint_row.condeferred::text,
                           constraint_row.convalidated::text,
                           pg_catalog.pg_get_constraintdef(constraint_row.oid, true)
                         )
                         ORDER BY relation.relname, constraint_row.conname
                       ),
                       '[]'::jsonb
                     ) = $9::jsonb
              FROM pg_catalog.pg_constraint AS constraint_row
              JOIN pg_catalog.pg_class AS relation ON relation.oid = constraint_row.conrelid
              WHERE relation.relnamespace = schema.oid
                AND (NOT $82::boolean OR relation.oid NOT IN (SELECT oid FROM report_object_tables))
                AND (NOT $84::boolean OR relation.oid NOT IN (SELECT oid FROM knowledge_tables))
                AND (NOT $86::boolean OR relation.oid NOT IN (SELECT oid FROM job_tables))
            )
            AND (
              SELECT COALESCE(
                       pg_catalog.jsonb_agg(
                         pg_catalog.jsonb_build_array(
                           table_relation.relname,
                           index_relation.relname,
                           index_relation.relpersistence::text,
                           index_row.indisprimary::text,
                           index_row.indisunique::text,
                           index_row.indisvalid::text,
                           index_row.indisready::text,
                           index_row.indislive::text,
                           index_row.indisexclusion::text,
                           index_row.indimmediate::text,
                           index_row.indisclustered::text,
                           index_row.indisreplident::text,
                           index_row.indnullsnotdistinct::text,
                           pg_catalog.replace(
                             pg_catalog.pg_get_indexdef(index_row.indexrelid),
                             ' ON ' || pg_catalog.quote_ident($2) || '.',
                             ' ON <schema>.'
                           )
                         )
                         ORDER BY table_relation.relname, index_relation.relname
                       ),
                       '[]'::jsonb
                     ) = $10::jsonb
              FROM pg_catalog.pg_index AS index_row
              JOIN pg_catalog.pg_class AS index_relation
                ON index_relation.oid = index_row.indexrelid
              JOIN pg_catalog.pg_class AS table_relation
                ON table_relation.oid = index_row.indrelid
              WHERE table_relation.relnamespace = schema.oid
                AND (NOT $82::boolean OR table_relation.oid NOT IN (SELECT oid FROM report_object_tables))
                AND (NOT $84::boolean OR table_relation.oid NOT IN (SELECT oid FROM knowledge_tables))
                AND (NOT $86::boolean OR table_relation.oid NOT IN (SELECT oid FROM job_tables))
            )
            AND (
              SELECT count(*) = CASE WHEN $81::boolean THEN 24 WHEN $79::boolean THEN 23 WHEN $74::boolean THEN 22 WHEN $73::boolean THEN 21 WHEN $65::boolean THEN 20 WHEN $59::boolean THEN 17 WHEN $54::boolean THEN 16 WHEN $40::boolean THEN 9 WHEN $32::boolean THEN 8 WHEN $25::boolean THEN 7 WHEN $22::boolean THEN 6 WHEN $17::boolean THEN 5 ELSE 4 END
                     AND bool_and(relation.relrowsecurity)
                     AND bool_and(relation.relforcerowsecurity)
                     AND bool_and(relation.relowner = schema.nspowner)
              FROM pg_catalog.pg_class AS relation
              WHERE relation.relnamespace = schema.oid
                AND relation.relname IN (
                  'local_pilot_households',
                  'local_pilot_asq3_reports',
                  'local_pilot_child_profile_revisions',
                  'local_pilot_conversations',
                  'local_pilot_deletion_requests',
                  'local_pilot_login_proofs',
                  'local_pilot_members',
                  'local_pilot_purge_receipts',
                  'local_pilot_turns',
                  'local_pilot_child_toys',
                  'local_pilot_child_toy_ability_links',
                  'local_pilot_child_toy_challenges',
                  'local_pilot_child_toy_play_events',
                  'local_pilot_child_books',
                  'local_pilot_child_book_goals',
                  'local_pilot_child_book_reading_events',
                  'local_pilot_child_growth_journals',
                  'local_pilot_review_work_items',
                  'local_pilot_review_work_item_reads',
                  'local_pilot_review_reconcile_leases',
                  'local_pilot_member_role_events', 'local_pilot_accounts','local_pilot_private_review_audit',
                  'local_pilot_report_blob_sources'
                )
                AND ($81::boolean OR relation.relname <> 'local_pilot_report_blob_sources')
                AND ($79::boolean OR relation.relname <> 'local_pilot_private_review_audit')
                AND ($74::boolean OR relation.relname <> 'local_pilot_accounts')
                AND ($73::boolean OR relation.relname <> 'local_pilot_member_role_events')
                AND ($17::boolean OR relation.relname <> 'local_pilot_deletion_requests')
                AND ($22::boolean OR relation.relname <> 'local_pilot_purge_receipts')
                AND ($25::boolean OR relation.relname <> 'local_pilot_child_profile_revisions')
                AND ($32::boolean OR relation.relname <> 'local_pilot_conversations')
                AND ($40::boolean OR relation.relname <> 'local_pilot_asq3_reports')
                AND ($59::boolean OR relation.relname <> 'local_pilot_child_growth_journals')
                AND ($65::boolean OR relation.relname NOT IN (
                  'local_pilot_review_work_items', 'local_pilot_review_work_item_reads',
                  'local_pilot_review_reconcile_leases'
                ))
            )
            AND (
              SELECT count(*) = CASE WHEN $81::boolean THEN 26 WHEN $80::boolean THEN 24 WHEN $79::boolean THEN 23 WHEN $78::boolean THEN 22 WHEN $77::boolean THEN 21 WHEN $74::boolean THEN 19 WHEN $73::boolean THEN 18 WHEN $71::boolean THEN 16 WHEN $69::boolean THEN 15 WHEN $61::boolean THEN 14 WHEN $59::boolean THEN 12 WHEN $40::boolean THEN 11 WHEN $37::boolean THEN 10 WHEN $22::boolean THEN 9 WHEN $17::boolean THEN 7 ELSE 4 END
                     AND bool_and(routine.proowner = schema.nspowner)
                     AND bool_and(routine.prokind = 'f')
                     AND bool_and(NOT routine.proleakproof)
                     AND (NOT $79::boolean OR count(*) FILTER (
                       WHERE routine.proname='pa_local_pilot_admin_conversation_review' AND routine.prosecdef
                         AND routine.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
                         AND language.lanname='plpgsql' AND routine.provolatile='v' AND routine.proparallel='u'
                         AND NOT routine.proretset AND NOT routine.proisstrict AND routine.pronargdefaults=0
                         AND routine.prorettype='jsonb'::pg_catalog.regtype AND pg_catalog.cardinality(routine.proacl)=1
                         AND pg_catalog.pg_get_function_identity_arguments(routine.oid)='p_action text, p_target uuid, p_conversation uuid, p_cursor uuid'
                         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                           pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc,'[[:space:]]+',' ','g')), $2 || '.', '<schema>.'),
                             pg_catalog.quote_literal(role.rolname), '<runtime>'), 'UTF8')), 'hex') =
                             '29ada1d29a7ccdc25e9dc8b0fe11c32b76c8825ff4c47438222c5abc06e545d2'
                     ) = 1)
                     AND (NOT $81::boolean OR count(*) FILTER (
                       WHERE routine.proname IN ('pa_local_pilot_resolve_report_source','pa_local_pilot_guard_registered_report_source')
                         AND routine.prosecdef AND routine.pronargdefaults=0 AND routine.proparallel='u'
                         AND routine.proconfig=ARRAY['search_path=pg_catalog']
                         AND (($82::boolean AND routine.proname='pa_local_pilot_resolve_report_source') OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                           pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc,'[[:space:]]+',' ','g')), $2 || '.', '<schema>.'),
                             pg_catalog.quote_literal(role.rolname), '<runtime>'), 'UTF8')), 'hex') =
                           CASE routine.proname WHEN 'pa_local_pilot_resolve_report_source'
                             THEN '44e88f8640f3b1c44efa6ec96346b7711d71331e7742a1e3c9542d95bec2c449'
                             ELSE '4bc28e03927f188aa2c70af7708a88766c4ef2b4a9516e26edd77042ee96fd00' END)
                         AND ((routine.proname='pa_local_pilot_resolve_report_source' AND language.lanname='sql'
                           AND routine.proisstrict AND routine.proretset AND routine.provolatile='s'
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid)='p_report_id uuid, p_document_type text, p_report_version integer'
                           AND pg_catalog.pg_get_function_result(routine.oid)='TABLE(source_kind text, source_generation integer, source_ciphertext bytea, backend_id text, namespace_id uuid, object_key uuid, object_version text, object_format text, ciphertext_byte_length integer, ciphertext_sha256 text)')
                         OR (routine.proname='pa_local_pilot_guard_registered_report_source' AND language.lanname='plpgsql'
                           AND NOT routine.proisstrict AND NOT routine.proretset AND routine.provolatile='v'
                           AND routine.pronargs=0 AND routine.prorettype='trigger'::pg_catalog.regtype))
                     ) = 2)
                     AND (NOT $80::boolean OR count(*) FILTER (
                       WHERE routine.proname='pa_local_pilot_web_recovery' AND routine.prosecdef
                         AND routine.proconfig=ARRAY['search_path=pg_catalog']
                         AND language.lanname='plpgsql' AND routine.provolatile='v' AND routine.proparallel='u'
                         AND NOT routine.proretset AND NOT routine.proisstrict AND routine.pronargdefaults=0
                         AND routine.prorettype='jsonb'::pg_catalog.regtype AND pg_catalog.cardinality(routine.proacl)=1
                         AND pg_catalog.pg_get_function_identity_arguments(routine.oid)='action text, args jsonb'
                         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                           pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc,'[[:space:]]+',' ','g')), $2 || '.', '<schema>.'),
                             pg_catalog.quote_literal(role.rolname), '<runtime>'), 'UTF8')), 'hex') =
                             'f42024919e14510a502213cfb77d95362f0bf595024df915ed07feb19b651055'
                     ) = 1)
                     AND (NOT $78::boolean OR count(*) FILTER (
                       WHERE routine.proname='pa_local_pilot_web_passkey' AND routine.prosecdef
                         AND language.lanname='plpgsql' AND routine.provolatile='v' AND routine.proparallel='u'
                         AND NOT routine.proretset AND NOT routine.proisstrict AND routine.pronargdefaults=0
                         AND routine.prorettype='jsonb'::pg_catalog.regtype AND pg_catalog.cardinality(routine.proacl)=1
                         AND pg_catalog.pg_get_function_identity_arguments(routine.oid)='action text, args jsonb'
                         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                           pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc,'[[:space:]]+',' ','g')), $2 || '.', '<schema>.'),
                             pg_catalog.quote_literal(role.rolname), '<runtime>'), 'UTF8')), 'hex') =
                             '68438d23d38ad1831533db6c1caae5845417694226bc630c33e79f54d9ae6d51'
                     ) = 1)
                     AND (NOT $77::boolean OR count(*) FILTER (
                       WHERE routine.proname IN ('pa_local_pilot_manage_account_claim','pa_local_pilot_clear_account_claim')
                         AND language.lanname='plpgsql' AND routine.provolatile='v' AND routine.proparallel='u'
                         AND NOT routine.proretset AND NOT routine.proisstrict AND routine.pronargdefaults=0
                         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                           pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc,'[[:space:]]+',' ','g')), $2 || '.', '<schema>.'),
                             pg_catalog.quote_literal(issuer.rolname), '<issuer>'), 'UTF8')), 'hex') =
                           CASE WHEN routine.proname='pa_local_pilot_manage_account_claim'
                             THEN '07c1720bef8953e13e9a9803bccec00e99a4ced78d38ef819ded7e485c73ee3c' ELSE '6c2f4c9df819996d1f49832ae9489ee2bc4e9e0a93dcf374cd153f464c5702e8' END
                         AND ((routine.proname='pa_local_pilot_manage_account_claim' AND routine.prosecdef
                               AND routine.prorettype='timestamptz'::pg_catalog.regtype
                               AND pg_catalog.pg_get_function_identity_arguments(routine.oid)='p_household_id uuid, p_member_id uuid, p_action text, p_digest bytea'
                               AND pg_catalog.cardinality(routine.proacl)=1)
                           OR (routine.proname='pa_local_pilot_clear_account_claim' AND NOT routine.prosecdef
                               AND routine.prorettype='trigger'::pg_catalog.regtype AND routine.pronargs=0
                               AND pg_catalog.cardinality(routine.proacl)=0))
                     ) = 2)
                     AND (NOT $74::boolean OR count(*) FILTER (
                       WHERE routine.proname = 'pa_local_pilot_sync_member_account'
                         AND routine.prorettype = 'trigger'::pg_catalog.regtype AND routine.pronargs = 0
                         AND NOT routine.proretset AND NOT routine.proisstrict AND routine.prosecdef
                         AND routine.provolatile = 'v' AND routine.proparallel = 'u'
                         AND language.lanname = 'plpgsql' AND pg_catalog.cardinality(routine.proacl) = 0
                         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                           pg_catalog.replace(pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g')), $2 || '.', '<schema>.'),
                           'UTF8')), 'hex') = '4adb90adad59e93ce25f97f0b4d054918a98c9c77239d86a7a4aa7f45741d0e6'
                     ) = 1)
                     AND (NOT $73::boolean OR count(*) FILTER (
                       WHERE routine.proname IN ('pa_local_pilot_member_governance_state','pa_local_pilot_apply_member_governance')
                         AND routine.prosecdef AND NOT routine.proretset AND NOT routine.proisstrict AND routine.provolatile='v'
                         AND language.lanname='plpgsql' AND routine.proparallel='u'
                         AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                           pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g')), $2 || '.', '<schema>.'),
                             pg_catalog.quote_literal(role.rolname), '<runtime>'), 'UTF8')), 'hex') =
                           CASE WHEN routine.proname = 'pa_local_pilot_member_governance_state' THEN '17d89b8afdb1d0aaccba31ef0a99ca1ff294198579f352c16547ba0db128ac4e' ELSE '67c580d04c12752801bc04fb83ca974739bcc876d118c73112ed686738e5540e' END
                         AND ((routine.proname='pa_local_pilot_member_governance_state'
                               AND pg_catalog.pg_get_function_identity_arguments(routine.oid)='p_before integer'
                               AND routine.pronargdefaults=1 AND pg_catalog.pg_get_expr(routine.proargdefaults,0)='NULL::integer'
                               AND routine.prorettype='jsonb'::pg_catalog.regtype)
                              OR (routine.proname='pa_local_pilot_apply_member_governance'
                               AND pg_catalog.pg_get_function_identity_arguments(routine.oid)='p_action text, p_target uuid, p_expected integer'
                               AND routine.pronargdefaults=0 AND routine.prorettype='integer'::pg_catalog.regtype))
                     ) = 2)
                     AND bool_and(
                       (routine.proname='pa_local_pilot_admin_conversation_review' AND routine.proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
                       OR (
                         routine.proname IN (
                           'pa_local_pilot_child_profile_transition_guard',
                           'pa_local_pilot_asq3_report_transition_guard',
                           'pa_local_pilot_child_growth_journal_transition_guard',
                           'pa_local_pilot_growth_lifecycle_guard',
                           'pa_local_pilot_structured_document_lineage_guard',
                           'pa_local_pilot_structured_document_handoff_guard'
                         )
                         AND routine.proconfig = ARRAY[
                           'search_path=' || pg_catalog.quote_ident($2)
                         ]::text[]
                       )
                       OR (
                         routine.proname NOT IN (
                           'pa_local_pilot_child_profile_transition_guard',
                           'pa_local_pilot_asq3_report_transition_guard',
                           'pa_local_pilot_child_growth_journal_transition_guard',
                           'pa_local_pilot_growth_lifecycle_guard',
                           'pa_local_pilot_structured_document_lineage_guard',
                           'pa_local_pilot_structured_document_handoff_guard'
                         )
                         AND routine.proconfig = ARRAY['search_path=pg_catalog']::text[]
                       )
                     )
                     AND (
                       NOT $71::boolean OR count(*) FILTER (
                         WHERE routine.proname = 'pa_local_pilot_growth_lifecycle_guard'
                           AND NOT routine.prosecdef AND NOT routine.proisstrict AND NOT routine.proretset
                           AND routine.pronargs = 0 AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND language.lanname = 'plpgsql' AND routine.provolatile = 'v' AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(routine.prosrc, '[[:space:]]+', ' ', 'g')) = $72
                       ) = 1
                     )
                     AND (
                       NOT $69::boolean OR count(*) FILTER (
                         WHERE routine.proname = 'pa_local_pilot_read_report_source'
                           AND routine.prosecdef AND routine.proisstrict AND NOT routine.proretset
                           AND routine.pronargs = 2 AND routine.prorettype = 'bytea'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = 'p_report_id uuid, p_document_type text'
                           AND language.lanname = 'sql' AND routine.provolatile = 's' AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(routine.prosrc, '[[:space:]]+', ' ', 'g')) = $70
                       ) = 1
                     )
                     AND count(*) FILTER (
                       WHERE routine.proname = 'pa_local_pilot_current_household_id'
                         AND NOT routine.prosecdef
                         AND NOT routine.proisstrict
                         AND NOT routine.proretset
                         AND routine.pronargs = 0
                         AND routine.prorettype = 'uuid'::pg_catalog.regtype
                         AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                         AND pg_catalog.pg_get_function_result(routine.oid) = 'uuid'
                         AND language.lanname = 'sql'
                         AND routine.provolatile = 's'
                         AND routine.proparallel = 's'
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           routine.prosrc, '[[:space:]]+', ' ', 'g'
                         )) = $6
                     ) = 1
                     AND count(*) FILTER (
                       WHERE routine.proname = 'pa_local_pilot_current_member_id'
                         AND NOT routine.prosecdef
                         AND NOT routine.proisstrict
                         AND NOT routine.proretset
                         AND routine.pronargs = 0
                         AND routine.prorettype = 'uuid'::pg_catalog.regtype
                         AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                         AND pg_catalog.pg_get_function_result(routine.oid) = 'uuid'
                         AND language.lanname = 'sql'
                         AND routine.provolatile = 's'
                         AND routine.proparallel = 's'
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           routine.prosrc, '[[:space:]]+', ' ', 'g'
                         )) = $7
                     ) = 1
                     AND count(*) FILTER (
                       WHERE routine.proname = 'pa_local_pilot_issue_login_proof'
                         AND routine.prosecdef
                         AND routine.proisstrict
                         AND NOT routine.proretset
                         AND routine.pronargs = 9
                         AND routine.prorettype = 'boolean'::pg_catalog.regtype
                         AND pg_catalog.pg_get_function_identity_arguments(routine.oid) =
                           'p_jti_fingerprint text, p_household_id uuid, p_member_id uuid, p_member_version integer, p_purpose text, p_audience text, p_issued_at timestamp with time zone, p_not_before timestamp with time zone, p_expires_at timestamp with time zone'
                         AND pg_catalog.pg_get_function_result(routine.oid) = 'boolean'
                         AND language.lanname = 'plpgsql'
                         AND routine.provolatile = 'v'
                         AND routine.proparallel = 'u'
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           routine.prosrc, '[[:space:]]+', ' ', 'g'
                         )) = $15
                     ) = 1
                     AND count(*) FILTER (
                       WHERE routine.proname = 'pa_local_pilot_consume_login_proof'
                         AND routine.prosecdef
                         AND routine.proisstrict
                         AND routine.proretset
                         AND routine.pronargs = 9
                         AND routine.prorettype = 'record'::pg_catalog.regtype
                         AND pg_catalog.pg_get_function_identity_arguments(routine.oid) =
                           'p_jti_fingerprint text, p_household_id uuid, p_member_id uuid, p_member_version integer, p_purpose text, p_audience text, p_issued_at timestamp with time zone, p_not_before timestamp with time zone, p_expires_at timestamp with time zone'
                         AND pg_catalog.pg_get_function_result(routine.oid) =
                           'TABLE(principal_household_id uuid, principal_member_id uuid, principal_member_version integer)'
                         AND language.lanname = 'plpgsql'
                         AND routine.provolatile = 'v'
                         AND routine.proparallel = 'u'
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           routine.prosrc, '[[:space:]]+', ' ', 'g'
                         )) = $16
                     ) = 1
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname = 'pa_local_pilot_request_household_deletion'
                           AND routine.prosecdef
                           AND routine.proisstrict
                           AND routine.proretset
                           AND routine.pronargs = 1
                           AND routine.prorettype = 'record'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) =
                             'p_request_id uuid'
                           AND pg_catalog.pg_get_function_result(routine.oid) =
                             'TABLE(result_request_id uuid, result_household_id uuid, result_requested_by_member_id uuid, result_status text, result_stop_use_epoch bigint, result_stopped_at timestamp with time zone, result_replayed boolean)'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $18
                       ) = 1
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname =
                                 'pa_local_pilot_reject_deletion_receipt_mutation'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $19
                       ) = 1
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname = 'pa_local_pilot_validate_stop_use_transition'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $20
                       ) = 1
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname = 'pa_local_pilot_apply_purge_watermark'
                           AND routine.prosecdef
                           AND routine.proisstrict
                           AND routine.proretset
                           AND routine.pronargs = 9
                           AND routine.prorettype = 'record'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) =
                             'p_purge_request_id uuid, p_household_id uuid, p_deletion_request_id uuid, p_requested_by_member_id uuid, p_stop_use_epoch bigint, p_purge_epoch bigint, p_watermark_sequence bigint, p_stopped_at timestamp with time zone, p_purged_at timestamp with time zone'
                           AND pg_catalog.pg_get_function_result(routine.oid) =
                             'TABLE(result_purge_request_id uuid, result_household_id uuid, result_deletion_request_id uuid, result_requested_by_member_id uuid, result_stop_use_epoch bigint, result_purge_epoch bigint, result_watermark_sequence bigint, result_status text, result_stopped_at timestamp with time zone, result_purged_at timestamp with time zone)'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.encode(
                             pg_catalog.sha256(
                               pg_catalog.convert_to(
                                 pg_catalog.replace(
                                   pg_catalog.replace(
                                     pg_catalog.replace(
                                       pg_catalog.btrim(pg_catalog.regexp_replace(
                                         routine.prosrc, '[[:space:]]+', ' ', 'g'
                                       )),
                                       $2 || '.',
                                       '<schema>.'
                                     ),
                                     pg_catalog.quote_literal($21),
                                     '<maintenance>'
                                   ),
                                   pg_catalog.quote_literal(
                                     pg_catalog.pg_get_userbyid(schema.nspowner)
                                   ),
                                   '<owner>'
                                 ),
                                 'UTF8'
                               )
                             ),
                             'hex'
                           ) = $23
                       ) = 1
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname =
                                 'pa_local_pilot_reject_purge_receipt_mutation'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $24
                       ) = 1
                     )
                     AND (
                       NOT $37::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname =
                                 'pa_local_pilot_child_profile_transition_guard'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $38
                       ) = 1
                     )
                     AND (
                       NOT $40::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname =
                                 'pa_local_pilot_asq3_report_transition_guard'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND ($82::boolean OR pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $41)
                       ) = 1
                     )
                     AND (
                       NOT $59::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname =
                                 'pa_local_pilot_child_growth_journal_transition_guard'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $60
                       ) = 1
                     )
                     AND (
                       NOT $61::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname =
                                 'pa_local_pilot_structured_document_lineage_guard'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $62
                       ) = 1
                     )
                     AND (
                       NOT $61::boolean
                       OR count(*) FILTER (
                         WHERE routine.proname =
                                 'pa_local_pilot_structured_document_handoff_guard'
                           AND NOT routine.prosecdef
                           AND NOT routine.proisstrict
                           AND NOT routine.proretset
                           AND routine.pronargs = 0
                           AND routine.prorettype = 'trigger'::pg_catalog.regtype
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) = ''
                           AND pg_catalog.pg_get_function_result(routine.oid) = 'trigger'
                           AND language.lanname = 'plpgsql'
                           AND routine.provolatile = 'v'
                           AND routine.proparallel = 'u'
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             routine.prosrc, '[[:space:]]+', ' ', 'g'
                           )) = $63
                       ) = 1
                     )
              FROM pg_catalog.pg_proc AS routine
              JOIN pg_catalog.pg_language AS language ON language.oid = routine.prolang
              WHERE routine.pronamespace = schema.oid
                AND (NOT $82::boolean OR routine.oid NOT IN (SELECT oid FROM report_object_new_routines))
                AND (NOT $84::boolean OR routine.oid NOT IN (SELECT oid FROM knowledge_routines))
                AND (NOT $86::boolean OR routine.oid NOT IN (SELECT oid FROM job_routines))
            )
            AND (
              (
                NOT $17::boolean
                AND NOT EXISTS (
                  SELECT 1
                  FROM pg_catalog.pg_trigger AS trigger
                  JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
                  WHERE relation.relnamespace = schema.oid AND NOT trigger.tgisinternal
                )
              )
              OR (
                $17::boolean
                AND (
                  SELECT count(*) = CASE WHEN $82::boolean THEN 18 WHEN $81::boolean THEN 19 WHEN $77::boolean THEN 18 WHEN $74::boolean THEN 17 WHEN $71::boolean THEN 15 WHEN $61::boolean THEN 10 WHEN $59::boolean THEN 8 WHEN $40::boolean THEN 7 WHEN $37::boolean THEN 6 WHEN $22::boolean THEN 5 ELSE 2 END
                         AND bool_and(NOT trigger.tgisinternal)
                         AND bool_and(trigger.tgenabled = 'O')
                         AND ($82::boolean OR NOT $81::boolean OR count(*) FILTER (
                           WHERE relation.relname='local_pilot_asq3_reports' AND routine.pronamespace=schema.oid
                             AND routine.proname='pa_local_pilot_guard_registered_report_source'
                             AND pg_catalog.pg_get_triggerdef(trigger.oid,true) =
                               'CREATE TRIGGER local_pilot_registered_report_source_guard BEFORE UPDATE OF source_media_type, source_byte_size, source_fingerprint, source_ciphertext ON local_pilot_asq3_reports FOR EACH ROW WHEN (old.source_media_type IS DISTINCT FROM new.source_media_type OR old.source_byte_size IS DISTINCT FROM new.source_byte_size OR old.source_fingerprint IS DISTINCT FROM new.source_fingerprint OR old.source_ciphertext IS DISTINCT FROM new.source_ciphertext) EXECUTE FUNCTION pa_local_pilot_guard_registered_report_source()'
                         ) = 1)
                         AND (NOT $74::boolean OR count(*) FILTER (
                           WHERE routine.pronamespace = schema.oid
                             AND (routine.proname = 'pa_local_pilot_sync_member_account' OR ($77::boolean AND routine.proname='pa_local_pilot_clear_account_claim'))
                             AND pg_catalog.replace(pg_catalog.pg_get_triggerdef(trigger.oid),
                               ' ON ' || pg_catalog.quote_ident($2) || '.', ' ON <schema>.') = ANY($76::text[])
                         ) = CASE WHEN $77::boolean THEN 3 ELSE 2 END)
                         AND (NOT $71::boolean OR count(*) FILTER (
                           WHERE trigger.tgname = 'growth_lifecycle_authority'
                             AND relation.relname IN ('local_pilot_child_toys','local_pilot_child_books',
                               'local_pilot_child_growth_journals','local_pilot_child_toy_challenges','local_pilot_child_book_goals')
                             AND routine.proname = 'pa_local_pilot_growth_lifecycle_guard'
                             AND trigger.tgtype = 19 AND trigger.tgnargs = 0 AND trigger.tgattr::text = ''
                             AND trigger.tgqual IS NULL AND NOT trigger.tgdeferrable
                         ) = 5)
                         AND count(*) FILTER (
                           WHERE trigger.tgname = 'local_pilot_deletion_requests_immutable'
                             AND relation.relname = 'local_pilot_deletion_requests'
                             AND routine.proname =
                                   'pa_local_pilot_reject_deletion_receipt_mutation'
                             AND trigger.tgtype = 27
                             AND trigger.tgnargs = 0
                         ) = 1
                         AND count(*) FILTER (
                           WHERE trigger.tgname = 'local_pilot_households_stop_use_transition'
                             AND relation.relname = 'local_pilot_households'
                             AND routine.proname = 'pa_local_pilot_validate_stop_use_transition'
                             AND trigger.tgtype = 19
                             AND trigger.tgnargs = 0
                             AND trigger.tgattr::text = '2 3'
                         ) = 1
                         AND (
                           NOT $22::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname = 'local_pilot_purge_receipts_immutable'
                               AND relation.relname = 'local_pilot_purge_receipts'
                               AND routine.proname =
                                     'pa_local_pilot_reject_purge_receipt_mutation'
                               AND trigger.tgtype = 27
                               AND trigger.tgnargs = 0
                           ) = 1
                         )
                         AND (
                           NOT $22::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname =
                                     'local_pilot_deletion_requests_immutable_truncate'
                               AND relation.relname = 'local_pilot_deletion_requests'
                               AND routine.proname =
                                     'pa_local_pilot_reject_deletion_receipt_mutation'
                               AND trigger.tgtype = 34
                               AND trigger.tgnargs = 0
                           ) = 1
                         )
                         AND (
                           NOT $22::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname =
                                     'local_pilot_purge_receipts_immutable_truncate'
                               AND relation.relname = 'local_pilot_purge_receipts'
                               AND routine.proname =
                                     'pa_local_pilot_reject_purge_receipt_mutation'
                               AND trigger.tgtype = 34
                               AND trigger.tgnargs = 0
                           ) = 1
                         )
                         AND (
                           NOT $37::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname =
                                     'local_pilot_child_profile_transition_guard'
                               AND relation.relname =
                                     'local_pilot_child_profile_revisions'
                               AND routine.proname =
                                     'pa_local_pilot_child_profile_transition_guard'
                               AND trigger.tgtype = 19
                               AND trigger.tgnargs = 0
                           ) = 1
                         )
                         AND (
                           NOT $40::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname =
                                     'local_pilot_asq3_report_transition_guard'
                               AND relation.relname = 'local_pilot_asq3_reports'
                               AND routine.proname =
                                     'pa_local_pilot_asq3_report_transition_guard'
                               AND trigger.tgtype = 19
                               AND trigger.tgnargs = 0
                           ) = 1
                         )
                         AND (
                           NOT $59::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname =
                                     'local_pilot_child_growth_journal_transition_guard'
                               AND relation.relname =
                                     'local_pilot_child_growth_journals'
                               AND routine.proname =
                                     'pa_local_pilot_child_growth_journal_transition_guard'
                               AND trigger.tgtype = 19
                               AND trigger.tgnargs = 0
                           ) = 1
                         )
                         AND (
                           NOT $61::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname =
                                     'local_pilot_structured_document_lineage_guard'
                               AND relation.relname = 'local_pilot_asq3_reports'
                               AND routine.proname =
                                     'pa_local_pilot_structured_document_lineage_guard'
                               AND trigger.tgtype = 23
                               AND trigger.tgnargs = 0
                               AND NOT trigger.tgdeferrable
                               AND NOT trigger.tginitdeferred
                           ) = 1
                         )
                         AND (
                           NOT $61::boolean
                           OR count(*) FILTER (
                             WHERE trigger.tgname =
                                     'local_pilot_structured_document_handoff_guard'
                               AND relation.relname = 'local_pilot_asq3_reports'
                               AND routine.proname =
                                     'pa_local_pilot_structured_document_handoff_guard'
                               AND trigger.tgtype = 17
                               AND trigger.tgnargs = 0
                               AND trigger.tgdeferrable
                               AND trigger.tginitdeferred
                           ) = 1
                         )
                  FROM pg_catalog.pg_trigger AS trigger
                  JOIN pg_catalog.pg_class AS relation ON relation.oid = trigger.tgrelid
                  JOIN pg_catalog.pg_proc AS routine ON routine.oid = trigger.tgfoid
                  WHERE relation.relnamespace = schema.oid AND NOT trigger.tgisinternal
                    AND (NOT $82::boolean OR trigger.oid NOT IN (SELECT oid FROM report_object_triggers))
                    AND (NOT $84::boolean OR trigger.oid NOT IN (SELECT oid FROM knowledge_triggers))
                AND (NOT $86::boolean OR trigger.oid NOT IN (SELECT oid FROM job_triggers))
                )
              )
            )
            AND NOT EXISTS (
              SELECT 1
              FROM pg_catalog.pg_rewrite AS rewrite_rule
              JOIN pg_catalog.pg_class AS relation ON relation.oid = rewrite_rule.ev_class
              WHERE relation.relnamespace = schema.oid
            )
            AND NOT EXISTS (
              SELECT 1
              FROM pg_catalog.pg_inherits AS inheritance
              JOIN pg_catalog.pg_class AS child_relation
                ON child_relation.oid = inheritance.inhrelid
              JOIN pg_catalog.pg_class AS parent_relation
                ON parent_relation.oid = inheritance.inhparent
              WHERE child_relation.relnamespace = schema.oid
                 OR parent_relation.relnamespace = schema.oid
            )
            AND (
              SELECT count(*) = CASE WHEN $81::boolean THEN 146 WHEN $80::boolean THEN 144 WHEN $79::boolean THEN 143 WHEN $78::boolean THEN 138 WHEN $77::boolean THEN 136 WHEN $74::boolean THEN 134 WHEN $73::boolean THEN 127 WHEN $69::boolean THEN 122 WHEN $65::boolean THEN 121 WHEN $61::boolean THEN 106 WHEN $59::boolean THEN 105 WHEN $57::boolean THEN 99 WHEN $54::boolean THEN 98 WHEN $52::boolean THEN 56 WHEN $48::boolean THEN 55 WHEN $40::boolean THEN 54 WHEN $39::boolean THEN 48 WHEN $32::boolean THEN 47 WHEN $25::boolean THEN 41 WHEN $22::boolean THEN 35 WHEN $17::boolean THEN 21 ELSE 15 END
                     AND bool_and(policy.polpermissive)
                     AND (NOT $81::boolean OR count(*) FILTER (
                       WHERE relation.relname='local_pilot_report_blob_sources' AND policy.polroles=ARRAY[schema.nspowner]::oid[]
                         AND ((policy.polcmd='*' AND policy.polname='report_blob_owner'
                           AND pg_catalog.pg_get_expr(policy.polqual,policy.polrelid)=pg_catalog.format(
                             '((CURRENT_USER = %1$L::name) AND (SESSION_USER = %1$L::name) AND (current_setting(''role''::text) = ''none''::text))',
                             pg_catalog.pg_get_userbyid(schema.nspowner))
                           AND pg_catalog.pg_get_expr(policy.polwithcheck,policy.polrelid)=pg_catalog.pg_get_expr(policy.polqual,policy.polrelid))
                         OR (policy.polcmd='r' AND policy.polname='report_blob_source_read' AND policy.polwithcheck IS NULL
                           AND pg_catalog.pg_get_expr(policy.polqual,policy.polrelid)=pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND ((household_id)::text = current_setting(''app.household_id''::text, true)))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), role.rolname)))
                     ) = 2)
                     AND (NOT $74::boolean OR (
                       SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
                         p.polname, r.relname, p.polcmd::text, p.polroles = ARRAY[schema.nspowner]::oid[],
                         pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.pg_get_expr(p.polqual, p.polrelid),
                           pg_catalog.quote_literal(role.rolname), '<runtime>'),
                           pg_catalog.quote_literal(maintenance.rolname), '<maintenance>'), pg_catalog.quote_literal(issuer.rolname), '<issuer>'),
                         pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid),
                           pg_catalog.quote_literal(role.rolname), '<runtime>'),
                           pg_catalog.quote_literal(maintenance.rolname), '<maintenance>'), pg_catalog.quote_literal(issuer.rolname), '<issuer>'))
                         ORDER BY r.relname, p.polname) = $75::jsonb
                       FROM pg_catalog.pg_policy AS p JOIN pg_catalog.pg_class AS r ON r.oid = p.polrelid
                       WHERE r.relnamespace = schema.oid
                         AND (NOT $86::boolean OR p.oid NOT IN (SELECT oid FROM job_policies))
                         AND (r.relname = 'local_pilot_accounts'
                         OR (r.relname = 'local_pilot_households' AND p.polname IN
                           ('account_provision_household_read','account_provision_household_lock')))
                     ))
                     AND (NOT $79::boolean OR (
                       SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                         pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.string_agg(
                           pg_catalog.jsonb_build_array(r.relname, p.polname, p.polcmd, p.polroles = ARRAY[schema.nspowner]::oid[],
                             pg_catalog.pg_get_expr(p.polqual,p.polrelid),pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid))::text,
                           E'\\n' ORDER BY r.relname, p.polname), pg_catalog.quote_literal(role.rolname), '<runtime>'),
                             pg_catalog.quote_literal(maintenance.rolname), '<maintenance>'),
                             pg_catalog.quote_literal(owner.rolname), '<owner>'), 'UTF8')), 'hex') = 'c34622f7f27133ae86d7348823aba7936a65b8f3d6fdc4eff2ea6c4d57d3d970'
                       FROM pg_catalog.pg_policy AS p JOIN pg_catalog.pg_class AS r ON r.oid=p.polrelid
                       WHERE r.relnamespace=schema.oid AND (r.relname='local_pilot_private_review_audit' OR p.polname='human_review')
                     ))
                     AND (NOT $73::boolean OR (
                       SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                         pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.string_agg(
                           pg_catalog.jsonb_build_array(r.relname, p.polname, p.polcmd, p.polroles = ARRAY[schema.nspowner]::oid[],
                             pg_catalog.pg_get_expr(p.polqual,p.polrelid),pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid))::text,
                           E'\\n' ORDER BY r.relname, p.polname), pg_catalog.quote_literal(role.rolname), '<runtime>'),
                             pg_catalog.quote_literal(maintenance.rolname), '<maintenance>'),
                             pg_catalog.quote_literal(owner.rolname), '<owner>'), 'UTF8')), 'hex') = 'c9e9378b6efa5ccf1683de51069439cefa46b63bc56039a2529ede00da454a66'
                       FROM pg_catalog.pg_policy AS p JOIN pg_catalog.pg_class AS r ON r.oid=p.polrelid
                       WHERE r.relnamespace=schema.oid AND (r.relname='local_pilot_member_role_events'
                         OR (r.relname='local_pilot_members' AND p.polname='member_governance_update'))
                     ))
                     AND bool_and(
                       policy.polroles = ARRAY[role.oid]::oid[]
                       OR policy.polroles = ARRAY[schema.nspowner]::oid[]
                     )
                     AND count(*) FILTER (
                       WHERE policy.polname =
                               'local_pilot_households_migrator_provision_insert'
                         AND policy.polcmd = 'a'
                         AND relation.relname = 'local_pilot_households'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND policy.polqual IS NULL
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = $11
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname =
                               'local_pilot_members_migrator_provision_insert'
                         AND policy.polcmd = 'a'
                         AND relation.relname = 'local_pilot_members'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND policy.polqual IS NULL
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = $12
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname =
                               'local_pilot_households_proof_authority_select'
                         AND policy.polcmd = 'r'
                         AND relation.relname = 'local_pilot_households'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = ANY (ARRAY[%L::name, %L::name])) AND (status = %L::text))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $14,
                           $1,
                           'active'
                         )
                         AND policy.polwithcheck IS NULL
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname =
                               'local_pilot_households_proof_authority_lock'
                         AND policy.polcmd = 'w'
                         AND relation.relname = 'local_pilot_households'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = ANY (ARRAY[%L::name, %L::name])) AND (status = %L::text))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $14,
                           $1,
                           'active'
                         )
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = 'false'
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname =
                               'local_pilot_members_proof_authority_select'
                         AND policy.polcmd = 'r'
                         AND relation.relname = 'local_pilot_members'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = ANY (ARRAY[%L::name, %L::name])) AND (status = %L::text))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $14,
                           $1,
                           'active'
                         )
                         AND policy.polwithcheck IS NULL
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname =
                               'local_pilot_members_proof_authority_lock'
                         AND policy.polcmd = 'w'
                         AND relation.relname = 'local_pilot_members'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = ANY (ARRAY[%L::name, %L::name])) AND (status = %L::text))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $14,
                           $1,
                           'active'
                         )
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = 'false'
                     ) = 1
                     AND (
                       NOT $69::boolean OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_reports_guardian_source'
                           AND policy.polcmd = 'r' AND policy.polpermissive AND policy.polwithcheck IS NULL
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND ((household_id)::text = current_setting(''app.household_id''::text, true)))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1
                           )
                       ) = 1
                     )
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_login_proofs_issue'
                         AND policy.polcmd = 'a'
                         AND relation.relname = 'local_pilot_login_proofs'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND policy.polqual IS NULL
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text) AND (consumed_at IS NULL))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $14,
                           'local_pilot_login'
                         )
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_login_proofs_consume_select'
                         AND policy.polcmd = 'r'
                         AND relation.relname = 'local_pilot_login_proofs'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $1,
                           'local_pilot_login'
                         )
                         AND policy.polwithcheck IS NULL
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_login_proofs_consume_update'
                         AND policy.polcmd = 'w'
                         AND relation.relname = 'local_pilot_login_proofs'
                         AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text) AND (consumed_at IS NULL))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $1,
                           'local_pilot_login'
                         )
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = pg_catalog.format(
                           '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (purpose = %L::text) AND (consumed_at IS NOT NULL))',
                           pg_catalog.pg_get_userbyid(schema.nspowner),
                           $1,
                           'local_pilot_login'
                         )
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_households_active_member_select'
                         AND policy.polcmd = 'r'
                         AND relation.relname = 'local_pilot_households'
                         AND policy.polroles = ARRAY[role.oid]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = $3
                         AND policy.polwithcheck IS NULL
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_households_active_member_lock'
                         AND policy.polcmd = 'w'
                         AND relation.relname = 'local_pilot_households'
                         AND policy.polroles = ARRAY[role.oid]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = $3
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = 'false'
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_members_self_select'
                         AND policy.polcmd = 'r'
                         AND relation.relname = 'local_pilot_members'
                         AND policy.polroles = ARRAY[role.oid]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = $4
                         AND policy.polwithcheck IS NULL
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_members_self_lock'
                         AND policy.polcmd = 'w'
                         AND relation.relname = 'local_pilot_members'
                         AND policy.polroles = ARRAY[role.oid]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = $4
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = 'false'
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_turns_self_select'
                         AND policy.polcmd = 'r'
                         AND relation.relname = 'local_pilot_turns'
                         AND policy.polroles = ARRAY[role.oid]::oid[]
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = $5
                         AND policy.polwithcheck IS NULL
                     ) = 1
                     AND count(*) FILTER (
                       WHERE policy.polname = 'local_pilot_turns_self_insert'
                         AND policy.polcmd = 'a'
                         AND relation.relname = 'local_pilot_turns'
                         AND policy.polroles = ARRAY[role.oid]::oid[]
                         AND policy.polqual IS NULL
                         AND pg_catalog.btrim(pg_catalog.regexp_replace(
                           pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                           '[[:space:]]+', ' ', 'g'
                         )) = CASE WHEN $32::boolean THEN $33 ELSE $5 END
                     ) = 1
                     AND (
                       NOT $32::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_turns_self_feedback'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_turns'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $36
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $36
                       ) = 1
                     )
                     AND (
                       NOT $32::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname IN (
                           'local_pilot_conversations_self_select',
                           'local_pilot_conversations_self_insert',
                           'local_pilot_conversations_self_delete',
                           'local_pilot_conversations_self_lock',
                           'local_pilot_conversations_purge_function_select',
                           'local_pilot_conversations_purge_function_delete'
                         )
                           AND relation.relname = 'local_pilot_conversations'
                           AND (
                             $39::boolean
                             OR policy.polname <> 'local_pilot_conversations_self_lock'
                           )
                       ) = CASE WHEN $39::boolean THEN 6 ELSE 5 END
                     )
                     AND (
                       NOT $39::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_conversations_self_lock'
                           AND policy.polcmd = 'w'
                           AND policy.polpermissive
                           AND relation.relname = 'local_pilot_conversations'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $34
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = 'false'
                       ) = 1
                     )
                     AND (
                       NOT $32::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_conversations_self_select'
                           AND policy.polcmd = 'r'
                           AND relation.relname = 'local_pilot_conversations'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $34
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $32::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_conversations_self_insert'
                           AND policy.polcmd = 'a'
                           AND relation.relname = 'local_pilot_conversations'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND policy.polqual IS NULL
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $35
                       ) = 1
                     )
                     AND (
                       NOT $32::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_conversations_self_delete'
                           AND policy.polcmd = 'd'
                           AND relation.relname = 'local_pilot_conversations'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $34
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $32::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname IN (
                           'local_pilot_conversations_purge_function_select',
                           'local_pilot_conversations_purge_function_delete'
                         )
                           AND relation.relname = 'local_pilot_conversations'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21
                           )
                           AND policy.polwithcheck IS NULL
                           AND (
                             (policy.polname =
                                  'local_pilot_conversations_purge_function_select'
                               AND policy.polcmd = 'r')
                             OR (policy.polname =
                                  'local_pilot_conversations_purge_function_delete'
                               AND policy.polcmd = 'd')
                           )
                       ) = 2
                     )
                     AND (
                       NOT $25::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname IN (
                           'local_pilot_child_profiles_household_select',
                           'local_pilot_child_profiles_household_insert',
                           'local_pilot_child_profiles_draft_supersede',
                           $68::text,
                           'local_pilot_child_profiles_purge_function_select',
                           'local_pilot_child_profiles_purge_function_delete'
                         )
                           AND relation.relname = 'local_pilot_child_profile_revisions'
                           AND (
                             (
                               policy.polroles = ARRAY[role.oid]::oid[]
                               AND (
                                 (policy.polname = 'local_pilot_child_profiles_household_select'
                                   AND policy.polcmd = 'r')
                                 OR (policy.polname = 'local_pilot_child_profiles_household_insert'
                                   AND policy.polcmd = 'a')
                                 OR (policy.polname IN (
                                       'local_pilot_child_profiles_draft_supersede',
                                       $68::text
                                     ) AND policy.polcmd = 'w')
                               )
                             )
                             OR (
                               policy.polroles = ARRAY[schema.nspowner]::oid[]
                               AND (
                                 (policy.polname =
                                      'local_pilot_child_profiles_purge_function_select'
                                   AND policy.polcmd = 'r')
                                 OR (policy.polname =
                                      'local_pilot_child_profiles_purge_function_delete'
                                   AND policy.polcmd = 'd')
                               )
                             )
                           )
                       ) = 6
                     )
                     AND (
                       NOT $25::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_child_profiles_household_select'
                           AND policy.polcmd = 'r'
                           AND relation.relname = 'local_pilot_child_profile_revisions'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $26
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $25::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_child_profiles_household_insert'
                           AND policy.polcmd = 'a'
                           AND relation.relname = 'local_pilot_child_profile_revisions'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND policy.polqual IS NULL
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $27
                       ) = 1
                     )
                     AND (
                       NOT $25::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_child_profiles_draft_supersede'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_child_profile_revisions'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $28
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $29
                       ) = 1
                     )
                     AND (
                       NOT $25::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = $68::text
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_child_profile_revisions'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $30
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $31
                       ) = 1
                     )
                     AND (
                       NOT $40::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname IN (
                           'local_pilot_asq3_reports_household_select',
                           'local_pilot_asq3_reports_household_insert',
                           'local_pilot_asq3_reports_draft_discard',
                           'local_pilot_asq3_reports_draft_edit',
                           (CASE WHEN $69::boolean THEN 'local_pilot_asq3_reports_guardian_lifecycle' ELSE 'local_pilot_asq3_reports_wife_lifecycle' END),
                           'local_pilot_asq3_reports_lineage_lock',
                           (CASE WHEN $69::boolean THEN 'local_pilot_asq3_reports_primary_delete' ELSE 'local_pilot_asq3_reports_wife_delete' END),
                           (CASE WHEN $69::boolean THEN 'local_pilot_health_exams_primary_delete' ELSE 'local_pilot_health_exams_wife_delete' END),
                           'local_pilot_asq3_reports_purge_function_select',
                           'local_pilot_asq3_reports_purge_function_delete'
                         )
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND (
                             (
                               policy.polroles = ARRAY[role.oid]::oid[]
                               AND (
                                 (policy.polname =
                                      'local_pilot_asq3_reports_household_select'
                                   AND policy.polcmd = 'r')
                                 OR (policy.polname =
                                      'local_pilot_asq3_reports_household_insert'
                                   AND policy.polcmd = 'a')
                                 OR (policy.polname IN (
                                       'local_pilot_asq3_reports_draft_discard',
                                       'local_pilot_asq3_reports_draft_edit',
                                       (CASE WHEN $69::boolean THEN 'local_pilot_asq3_reports_guardian_lifecycle' ELSE 'local_pilot_asq3_reports_wife_lifecycle' END),
                                       'local_pilot_asq3_reports_lineage_lock'
                                     ) AND policy.polcmd = 'w')
                                 OR (policy.polname IN (
                                      (CASE WHEN $69::boolean THEN 'local_pilot_asq3_reports_primary_delete' ELSE 'local_pilot_asq3_reports_wife_delete' END),
                                      (CASE WHEN $69::boolean THEN 'local_pilot_health_exams_primary_delete' ELSE 'local_pilot_health_exams_wife_delete' END)
                                    )
                                   AND policy.polcmd = 'd')
                               )
                             )
                             OR (
                               policy.polroles = ARRAY[schema.nspowner]::oid[]
                               AND (
                                 (policy.polname =
                                      'local_pilot_asq3_reports_purge_function_select'
                                   AND policy.polcmd = 'r')
                                 OR (policy.polname =
                                      'local_pilot_asq3_reports_purge_function_delete'
                                   AND policy.polcmd = 'd')
                               )
                             )
                           )
                       ) = CASE WHEN $61::boolean THEN 10 WHEN $57::boolean THEN 9 WHEN $52::boolean THEN 8 WHEN $48::boolean THEN 7 ELSE 6 END
                     )
                     AND (
                       NOT $52::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = (CASE WHEN $69::boolean THEN 'local_pilot_asq3_reports_primary_delete' ELSE 'local_pilot_asq3_reports_wife_delete' END)
                           AND policy.polcmd = 'd'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $53
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $57::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = (CASE WHEN $69::boolean THEN 'local_pilot_health_exams_primary_delete' ELSE 'local_pilot_health_exams_wife_delete' END)
                           AND policy.polcmd = 'd'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $58
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $40::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_asq3_reports_household_select'
                           AND policy.polcmd = 'r'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $42
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $48::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_asq3_reports_draft_edit'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $49
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $50
                       ) = 1
                     )
                     AND (
                       NOT $40::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_asq3_reports_household_insert'
                           AND policy.polcmd = 'a'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND policy.polqual IS NULL
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $43
                       ) = 1
                     )
                     AND (
                       NOT $40::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_asq3_reports_draft_discard'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $44
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $45
                       ) = 1
                     )
                     AND (
                       NOT $40::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = (CASE WHEN $69::boolean THEN 'local_pilot_asq3_reports_guardian_lifecycle' ELSE 'local_pilot_asq3_reports_wife_lifecycle' END)
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $46
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $47
                       ) = 1
                     )
                     AND (
                       NOT $61::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_asq3_reports_lineage_lock'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[role.oid]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = $64
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = 'false'
                       ) = 1
                     )
                     AND (
                       NOT $40::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname IN (
                           'local_pilot_asq3_reports_purge_function_select',
                           'local_pilot_asq3_reports_purge_function_delete'
                         )
                           AND relation.relname = 'local_pilot_asq3_reports'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21
                           )
                           AND policy.polwithcheck IS NULL
                           AND (
                             (policy.polname =
                                  'local_pilot_asq3_reports_purge_function_select'
                               AND policy.polcmd = 'r')
                             OR (policy.polname =
                                  'local_pilot_asq3_reports_purge_function_delete'
                               AND policy.polcmd = 'd')
                           )
                       ) = 2
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_deletion_requests_function_select'
                           AND policy.polcmd = 'r'
                           AND relation.relname = 'local_pilot_deletion_requests'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1
                           )
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_deletion_requests_function_insert'
                           AND policy.polcmd = 'a'
                           AND relation.relname = 'local_pilot_deletion_requests'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND policy.polqual IS NULL
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (requested_by_member_id = pa_local_pilot_current_member_id()) AND (status = %L::text) AND (stop_use_epoch = 1))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1,
                             'stop_use_committed'
                           )
                       ) = 1
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_households_deletion_function_select'
                           AND policy.polcmd = 'r'
                           AND relation.relname = 'local_pilot_households'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (stop_use_epoch = 1))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1, 'deleting'
                           )
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_members_deletion_function_select'
                           AND policy.polcmd = 'r'
                           AND relation.relname = 'local_pilot_members'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (revoked_at IS NOT NULL))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1, 'revoked'
                           )
                           AND policy.polwithcheck IS NULL
                       ) = 1
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_households_deletion_function_update'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_households'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (stop_use_epoch = 0))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1, 'active'
                           )
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (stop_use_epoch = 1))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1, 'deleting'
                           )
                       ) = 1
                     )
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_members_deletion_function_update'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_members'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = %L::text))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1, 'active'
                           )
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (household_id = pa_local_pilot_current_household_id()) AND (status = %L::text) AND (revoked_at IS NOT NULL))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $1, 'revoked'
                           )
                       ) = 1
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname IN (
                           'local_pilot_purge_receipts_function_select',
                           'local_pilot_households_purge_function_select',
                           'local_pilot_members_purge_function_select',
                           'local_pilot_deletion_requests_purge_function_select',
                           'local_pilot_login_proofs_purge_function_select',
                           'local_pilot_login_proofs_purge_function_delete',
                           'local_pilot_turns_purge_function_select',
                           'local_pilot_turns_purge_function_delete',
                           'local_pilot_child_profiles_purge_function_select',
                           'local_pilot_child_profiles_purge_function_delete',
                           'local_pilot_conversations_purge_function_select',
                           'local_pilot_conversations_purge_function_delete'
                         )
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21
                           )
                           AND policy.polwithcheck IS NULL
                           AND (
                             (policy.polcmd = 'r' AND (
                               (policy.polname = 'local_pilot_purge_receipts_function_select'
                                 AND relation.relname = 'local_pilot_purge_receipts')
                               OR (policy.polname = 'local_pilot_households_purge_function_select'
                                 AND relation.relname = 'local_pilot_households')
                               OR (policy.polname = 'local_pilot_members_purge_function_select'
                                 AND relation.relname = 'local_pilot_members')
                               OR (policy.polname =
                                     'local_pilot_deletion_requests_purge_function_select'
                                 AND relation.relname = 'local_pilot_deletion_requests')
                               OR (policy.polname =
                                     'local_pilot_login_proofs_purge_function_select'
                                 AND relation.relname = 'local_pilot_login_proofs')
                               OR (policy.polname = 'local_pilot_turns_purge_function_select'
                                 AND relation.relname = 'local_pilot_turns')
                               OR (policy.polname =
                                     'local_pilot_child_profiles_purge_function_select'
                                 AND relation.relname =
                                     'local_pilot_child_profile_revisions')
                               OR (policy.polname =
                                     'local_pilot_conversations_purge_function_select'
                                 AND relation.relname = 'local_pilot_conversations')
                             ))
                             OR (policy.polcmd = 'd' AND (
                               (policy.polname =
                                     'local_pilot_login_proofs_purge_function_delete'
                                 AND relation.relname = 'local_pilot_login_proofs')
                               OR (policy.polname = 'local_pilot_turns_purge_function_delete'
                                 AND relation.relname = 'local_pilot_turns')
                               OR (policy.polname =
                                     'local_pilot_child_profiles_purge_function_delete'
                                 AND relation.relname =
                                     'local_pilot_child_profile_revisions')
                               OR (policy.polname =
                                     'local_pilot_conversations_purge_function_delete'
                                 AND relation.relname = 'local_pilot_conversations')
                             ))
                           )
                       ) = CASE WHEN $32::boolean THEN 12 WHEN $25::boolean THEN 10 ELSE 8 END
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname IN (
                           'local_pilot_purge_receipts_function_lock',
                           'local_pilot_deletion_requests_purge_function_lock'
                         )
                           AND policy.polcmd = 'w'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND (
                             (policy.polname = 'local_pilot_purge_receipts_function_lock'
                               AND relation.relname = 'local_pilot_purge_receipts')
                             OR (policy.polname =
                                   'local_pilot_deletion_requests_purge_function_lock'
                               AND relation.relname = 'local_pilot_deletion_requests')
                           )
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21
                           )
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = 'false'
                       ) = 2
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_purge_receipts_function_insert'
                           AND policy.polcmd = 'a'
                           AND relation.relname = 'local_pilot_purge_receipts'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND policy.polqual IS NULL
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (status = %L::text) AND (stop_use_epoch = 1) AND (purge_epoch = 1) AND (watermark_sequence = 2) AND (stopped_at <= purged_at))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21,
                             'active_payload_purged'
                           )
                       ) = 1
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_households_purge_function_update'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_households'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (status = ANY (ARRAY[%L::text, %L::text, %L::text])) AND (stop_use_epoch = ANY (ARRAY[(0)::bigint, (1)::bigint])))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21,
                             'active', 'deleting', 'deleted'
                           )
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (status = ANY (ARRAY[%L::text, %L::text])) AND (stop_use_epoch = 1))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21,
                             'deleting', 'deleted'
                           )
                       ) = 1
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname = 'local_pilot_members_purge_function_update'
                           AND policy.polcmd = 'w'
                           AND relation.relname = 'local_pilot_members'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polqual, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (status = ANY (ARRAY[%L::text, %L::text])))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21,
                             'active', 'revoked'
                           )
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (status = %L::text) AND (revoked_at IS NOT NULL))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21, 'revoked'
                           )
                       ) = 1
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE policy.polname =
                                 'local_pilot_deletion_requests_purge_function_insert'
                           AND policy.polcmd = 'a'
                           AND relation.relname = 'local_pilot_deletion_requests'
                           AND policy.polroles = ARRAY[schema.nspowner]::oid[]
                           AND policy.polqual IS NULL
                           AND pg_catalog.btrim(pg_catalog.regexp_replace(
                             pg_catalog.pg_get_expr(policy.polwithcheck, policy.polrelid),
                             '[[:space:]]+', ' ', 'g'
                           )) = pg_catalog.format(
                             '((CURRENT_USER = %L::name) AND (SESSION_USER = %L::name) AND (status = %L::text) AND (stop_use_epoch = 1))',
                             pg_catalog.pg_get_userbyid(schema.nspowner), $21,
                             'stop_use_committed'
                           )
                       ) = 1
                     )
                     AND (
                       NOT $54::boolean
                       OR pg_catalog.jsonb_agg(
                         pg_catalog.jsonb_build_array(
                           relation.relname,
                           policy.polname,
                           policy.polcmd,
                           CASE
                             WHEN policy.polroles = ARRAY[role.oid]::oid[]
                               THEN '<runtime>'
                             WHEN policy.polroles = ARRAY[schema.nspowner]::oid[]
                               THEN '<owner>'
                             ELSE '<unexpected>'
                           END,
                           pg_catalog.replace(
                             pg_catalog.replace(
                               pg_catalog.replace(
                                 pg_catalog.btrim(pg_catalog.regexp_replace(
                                   pg_catalog.pg_get_expr(
                                     policy.polqual, policy.polrelid
                                   ),
                                   '[[:space:]]+', ' ', 'g'
                                 )),
                                 pg_catalog.quote_literal(role.rolname),
                                 '''<runtime>'''
                               ),
                               pg_catalog.quote_literal(
                                 pg_catalog.pg_get_userbyid(schema.nspowner)
                               ),
                               '''<owner>'''
                             ),
                             pg_catalog.quote_literal(maintenance.rolname),
                             '''<maintenance>'''
                           ),
                           pg_catalog.replace(
                             pg_catalog.replace(
                               pg_catalog.replace(
                                 pg_catalog.btrim(pg_catalog.regexp_replace(
                                   pg_catalog.pg_get_expr(
                                     policy.polwithcheck, policy.polrelid
                                   ),
                                   '[[:space:]]+', ' ', 'g'
                                 )),
                                 pg_catalog.quote_literal(role.rolname),
                                 '''<runtime>'''
                               ),
                               pg_catalog.quote_literal(
                                 pg_catalog.pg_get_userbyid(schema.nspowner)
                               ),
                               '''<owner>'''
                             ),
                             pg_catalog.quote_literal(maintenance.rolname),
                             '''<maintenance>'''
                           )
                         ) ORDER BY relation.relname, policy.polname
                       ) FILTER (
                         WHERE EXISTS (
                           SELECT 1 FROM child_resource_relations AS resource
                           WHERE resource.name = relation.relname
                         )
                       ) = $55::jsonb
                     )
                     AND (
                       NOT $65::boolean
                       OR pg_catalog.jsonb_agg(
                         pg_catalog.jsonb_build_array(
                           relation.relname,
                           policy.polname,
                           policy.polcmd,
                           CASE
                             WHEN policy.polroles = ARRAY[role.oid]::oid[]
                               THEN '<runtime>'
                             WHEN policy.polroles = ARRAY[schema.nspowner]::oid[]
                               THEN '<owner>'
                             ELSE '<unexpected>'
                           END,
                           pg_catalog.replace(
                             pg_catalog.replace(
                               pg_catalog.replace(
                                 pg_catalog.btrim(pg_catalog.regexp_replace(
                                   pg_catalog.pg_get_expr(
                                     policy.polqual, policy.polrelid
                                   ),
                                   '[[:space:]]+', ' ', 'g'
                                 )),
                                 pg_catalog.quote_literal(role.rolname),
                                 '''<runtime>'''
                               ),
                               pg_catalog.quote_literal(
                                 pg_catalog.pg_get_userbyid(schema.nspowner)
                               ),
                               '''<owner>'''
                             ),
                             pg_catalog.quote_literal(maintenance.rolname),
                             '''<maintenance>'''
                           ),
                           pg_catalog.replace(
                             pg_catalog.replace(
                               pg_catalog.replace(
                                 pg_catalog.btrim(pg_catalog.regexp_replace(
                                   pg_catalog.pg_get_expr(
                                     policy.polwithcheck, policy.polrelid
                                   ),
                                   '[[:space:]]+', ' ', 'g'
                                 )),
                                 pg_catalog.quote_literal(role.rolname),
                                 '''<runtime>'''
                               ),
                               pg_catalog.quote_literal(
                                 pg_catalog.pg_get_userbyid(schema.nspowner)
                               ),
                               '''<owner>'''
                             ),
                             pg_catalog.quote_literal(maintenance.rolname),
                             '''<maintenance>'''
                           )
                         ) ORDER BY relation.relname, policy.polname
                       ) FILTER (
                         WHERE EXISTS (
                           SELECT 1 FROM review_relations AS review
                           WHERE review.name = relation.relname
                         )
                       ) = $66::jsonb
                     )
              FROM pg_catalog.pg_policy AS policy
              JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
              WHERE relation.relnamespace = schema.oid
                AND (NOT $82::boolean OR policy.oid NOT IN (SELECT oid FROM report_object_policies))
                AND (NOT $84::boolean OR policy.oid NOT IN (SELECT oid FROM knowledge_policies))
                AND (NOT $86::boolean OR policy.oid NOT IN (SELECT oid FROM job_policies))
            )
            AND (
              SELECT count(*) = CASE WHEN $69::boolean THEN 26 WHEN $65::boolean THEN 27 WHEN $59::boolean THEN 24 WHEN $54::boolean THEN 22 WHEN $52::boolean THEN 8 WHEN $40::boolean THEN 7 WHEN $32::boolean THEN 6 WHEN $25::boolean THEN 4 ELSE 3 END
                     AND bool_and(privilege.grantee = role.oid)
                     AND bool_and(
                       (privilege.privilege_type = 'SELECT' AND (NOT $69::boolean OR relation.relname <> 'local_pilot_asq3_reports'))
                       OR (
                         relation.relname = 'local_pilot_conversations'
                         AND privilege.privilege_type = 'DELETE'
                       )
                       OR (
                         $52::boolean
                         AND relation.relname = 'local_pilot_asq3_reports'
                         AND privilege.privilege_type = 'DELETE'
                       )
                       OR (
                         $54::boolean
                         AND EXISTS (
                           SELECT 1 FROM child_resource_relations AS resource
                           WHERE resource.name = relation.relname
                         )
                         AND privilege.privilege_type IN ('SELECT', 'DELETE')
                       )
                       OR (
                         $65::boolean
                         AND EXISTS (
                           SELECT 1 FROM review_relations AS review
                           WHERE review.name = relation.relname
                         )
                         AND privilege.privilege_type = 'SELECT'
                       )
                     )
                     AND bool_and(NOT privilege.is_grantable)
                     AND bool_and(relation.relname IN (
                       'local_pilot_households',
                       'local_pilot_members',
                       'local_pilot_turns',
                       'local_pilot_asq3_reports',
                       'local_pilot_child_profile_revisions',
                       'local_pilot_conversations'
                     ) OR ($54::boolean AND EXISTS (
                       SELECT 1 FROM child_resource_relations AS resource
                       WHERE resource.name = relation.relname
                     )) OR ($65::boolean AND EXISTS (
                       SELECT 1 FROM review_relations AS review
                       WHERE review.name = relation.relname
                     )))
              FROM pg_catalog.pg_class AS relation
              CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
              WHERE relation.relnamespace = schema.oid
                AND privilege.grantee <> relation.relowner
            )
            AND (
              SELECT count(*) = CASE WHEN $69::boolean THEN 209 WHEN $65::boolean THEN 187 WHEN $61::boolean THEN 167 WHEN $59::boolean THEN 162 WHEN $54::boolean THEN 148 WHEN $51::boolean THEN 60 WHEN $48::boolean THEN 58 WHEN $40::boolean THEN 53 WHEN $39::boolean THEN 35 WHEN $37::boolean THEN 34 WHEN $32::boolean THEN 30 WHEN $25::boolean THEN 17 ELSE 8 END
                     AND bool_and(privilege.grantee = role.oid)
                     AND bool_and(NOT privilege.is_grantable)
                     AND bool_and(
                       (
                         $69::boolean AND relation.relname = 'local_pilot_asq3_reports'
                         AND attribute.attname <> 'source_ciphertext' AND privilege.privilege_type = 'SELECT'
                       )
                       OR (
                         relation.relname IN ('local_pilot_households', 'local_pilot_members')
                         AND attribute.attname = 'id'
                         AND privilege.privilege_type = 'UPDATE'
                       )
                       OR (
                         relation.relname = 'local_pilot_turns'
                         AND attribute.attname IN (
                           'id', 'household_id', 'member_id', 'request_fingerprint',
                           'request_ciphertext', 'reply_ciphertext'
                         )
                         AND privilege.privilege_type = 'INSERT'
                       )
                       OR (
                         $37::boolean
                         AND relation.relname = 'local_pilot_turns'
                         AND attribute.attname = 'child_profile_version_used'
                         AND privilege.privilege_type = 'INSERT'
                       )
                       OR (
                         relation.relname = 'local_pilot_turns'
                         AND attribute.attname IN (
                           'conversation_id', 'reply_source', 'provider_metadata',
                           'provider_failure_code'
                         )
                         AND privilege.privilege_type = 'INSERT'
                       )
                       OR (
                         relation.relname = 'local_pilot_turns'
                         AND attribute.attname IN (
                           'feedback', 'feedback_reason', 'feedback_at'
                         )
                         AND privilege.privilege_type = 'UPDATE'
                       )
                       OR (
                         relation.relname = 'local_pilot_conversations'
                         AND attribute.attname IN (
                           'id', 'household_id', 'member_id', 'provider_id',
                           'provider_configuration_id', 'model'
                         )
                         AND privilege.privilege_type = 'INSERT'
                       )
                       OR (
                         $39::boolean
                         AND relation.relname = 'local_pilot_conversations'
                         AND attribute.attname = 'id'
                         AND privilege.privilege_type = 'UPDATE'
                       )
                       OR (
                         relation.relname = 'local_pilot_child_profile_revisions'
                         AND (
                           (
                             attribute.attname IN (
                               'household_id', 'version', 'status', 'profile_ciphertext',
                               'created_by_member_id'
                             )
                             AND privilege.privilege_type = 'INSERT'
                           )
                           OR (
                             attribute.attname IN (
                               'status', 'confirmed_by_member_id', 'updated_at', 'confirmed_at'
                             )
                             AND privilege.privilege_type = 'UPDATE'
                           )
                           OR (
                             $37::boolean
                             AND attribute.attname IN (
                               'retirement_reason', 'retired_at', 'retired_by_member_id'
                             )
                             AND privilege.privilege_type = 'UPDATE'
                           )
                         )
                       )
                       OR (
                         $40::boolean
                         AND relation.relname = 'local_pilot_asq3_reports'
                         AND (
                           (
                             attribute.attname IN (
                               'household_id', 'id', 'version', 'status',
                               'report_ciphertext', 'source_media_type',
                               'source_byte_size', 'source_fingerprint',
                               'source_ciphertext', 'created_by_member_id',
                               'document_type', 'schema_id'
                             )
                             AND privilege.privilege_type = 'INSERT'
                           )
                           OR (
                             attribute.attname IN (
                               'version', 'status', 'confirmed_by_member_id',
                               'retirement_reason', 'retired_by_member_id',
                               'updated_at', 'confirmed_at', 'retired_at'
                             )
                             AND privilege.privilege_type = 'UPDATE'
                           )
                           OR (
                             $48::boolean
                             AND attribute.attname IN (
                               'report_ciphertext', 'source_media_type',
                               'source_byte_size', 'source_fingerprint',
                               'source_ciphertext'
                             )
                             AND privilege.privilege_type = 'UPDATE'
                           )
                           OR (
                             $61::boolean
                             AND (
                               (
                                 attribute.attname IN (
                                   'lineage_root_id', 'corrects_id',
                                   'revision_number', 'is_current'
                                 )
                                 AND privilege.privilege_type = 'INSERT'
                               )
                               OR (
                                 attribute.attname = 'is_current'
                                 AND privilege.privilege_type = 'UPDATE'
                               )
                             )
                           )
                         )
                       )
                       OR (
                         $54::boolean
                         AND EXISTS (
                           SELECT 1 FROM child_resource_relations AS resource
                           WHERE resource.name = relation.relname
                         )
                         AND (
                           (
                             privilege.privilege_type = 'INSERT'
                             AND attribute.attname IN (
                               'household_id', 'toy_id', 'book_id', 'id', 'challenge_id',
                               'goal_id', 'occurred_on', 'observed_on', 'version', 'status',
                               'payload_ciphertext', 'idempotency_key', 'created_by_member_id'
                             )
                           )
                           OR (
                             privilege.privilege_type = 'UPDATE'
                             AND attribute.attname IN (
                               'challenge_id', 'goal_id', 'occurred_on', 'observed_on', 'version',
                               'status', 'payload_ciphertext', 'updated_at', 'archived_at',
                               'retired_at'
                             )
                           )
                         )
                       )
                       OR (
                         $65::boolean
                         AND relation.relname = 'local_pilot_review_reconcile_leases'
                         AND (
                           (
                             privilege.privilege_type = 'INSERT'
                             AND attribute.attname IN ('household_id', 'generation')
                           )
                           OR (
                             privilege.privilege_type = 'UPDATE'
                             AND attribute.attname IN ('generation', 'updated_at')
                           )
                         )
                       )
                       OR (
                         $65::boolean
                         AND relation.relname = 'local_pilot_review_work_items'
                         AND (
                           (
                             privilege.privilege_type = 'INSERT'
                             AND attribute.attname IN (
                               'household_id', 'item_id', 'subject_kind', 'subject_id',
                               'subject_version', 'action', 'required_role', 'status'
                             )
                           )
                           OR (
                             privilege.privilege_type = 'UPDATE'
                             AND attribute.attname IN (
                               'required_role', 'status', 'updated_at', 'closed_at'
                             )
                           )
                         )
                       )
                       OR (
                         $65::boolean
                         AND relation.relname = 'local_pilot_review_work_item_reads'
                         AND (
                           (
                             privilege.privilege_type = 'INSERT'
                             AND attribute.attname IN ('household_id', 'item_id', 'member_id')
                           )
                           OR (
                             privilege.privilege_type = 'UPDATE'
                             AND attribute.attname = 'read_at'
                           )
                         )
                       )
                     )
              FROM pg_catalog.pg_class AS relation
              JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
              CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
              WHERE relation.relnamespace = schema.oid
                AND privilege.grantee <> relation.relowner
            )
            AND (
              SELECT count(*) = CASE WHEN $81::boolean THEN 14 WHEN $80::boolean THEN 13 WHEN $79::boolean THEN 12 WHEN $78::boolean THEN 11 WHEN $77::boolean THEN 10 WHEN $73::boolean THEN 9 WHEN $69::boolean THEN 7 WHEN $22::boolean THEN 6 WHEN $17::boolean THEN 5 ELSE 4 END
                     AND bool_and(privilege.grantee IN (
                       role.oid, issuer.oid, maintenance.oid
                     ))
                     AND bool_and(privilege.privilege_type = 'EXECUTE')
                     AND (NOT $79::boolean OR count(*) FILTER (WHERE privilege.grantee=role.oid AND routine.proname='pa_local_pilot_admin_conversation_review')=1)
                     AND (NOT $81::boolean OR count(*) FILTER (WHERE privilege.grantee=role.oid
                       AND routine.proname='pa_local_pilot_resolve_report_source')=1)
                     AND (NOT $80::boolean OR count(*) FILTER (WHERE privilege.grantee=role.oid AND routine.proname='pa_local_pilot_web_recovery')=1)
                     AND (NOT $78::boolean OR count(*) FILTER (WHERE privilege.grantee=role.oid AND routine.proname='pa_local_pilot_web_passkey')=1)
                     AND (NOT $77::boolean OR count(*) FILTER (WHERE privilege.grantee=issuer.oid AND routine.proname='pa_local_pilot_manage_account_claim')=1)
                     AND (NOT $73::boolean OR count(*) FILTER (WHERE privilege.grantee=role.oid
                       AND routine.proname IN ('pa_local_pilot_member_governance_state','pa_local_pilot_apply_member_governance')) = 2)
                     AND bool_and(NOT privilege.is_grantable)
                     AND count(*) FILTER (
                       WHERE privilege.grantee = role.oid
                         AND routine.proname IN (
                           'pa_local_pilot_current_household_id',
                           'pa_local_pilot_current_member_id'
                         )
                     ) = 2
                     AND (
                       NOT $69::boolean OR count(*) FILTER (
                         WHERE privilege.grantee = role.oid AND routine.proname = 'pa_local_pilot_read_report_source'
                       ) = 1
                     )
                     AND count(*) FILTER (
                       WHERE privilege.grantee = role.oid
                         AND routine.proname = 'pa_local_pilot_consume_login_proof'
                     ) = 1
                     AND count(*) FILTER (
                       WHERE privilege.grantee = issuer.oid
                         AND routine.proname = 'pa_local_pilot_issue_login_proof'
                     ) = 1
                     AND (
                       NOT $17::boolean
                       OR count(*) FILTER (
                         WHERE privilege.grantee = role.oid
                           AND routine.proname =
                                 'pa_local_pilot_request_household_deletion'
                       ) = 1
                     )
                     AND (
                       NOT $22::boolean
                       OR count(*) FILTER (
                         WHERE privilege.grantee = maintenance.oid
                           AND routine.proname = 'pa_local_pilot_apply_purge_watermark'
                           AND pg_catalog.pg_get_function_identity_arguments(routine.oid) =
                             'p_purge_request_id uuid, p_household_id uuid, p_deletion_request_id uuid, p_requested_by_member_id uuid, p_stop_use_epoch bigint, p_purge_epoch bigint, p_watermark_sequence bigint, p_stopped_at timestamp with time zone, p_purged_at timestamp with time zone'
                       ) = 1
                     )
              FROM pg_catalog.pg_proc AS routine
              CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
              WHERE routine.pronamespace = schema.oid
                AND privilege.grantee <> routine.proowner
                AND (NOT $86::boolean OR routine.oid NOT IN (SELECT oid FROM job_routines))
            )
            AND (
              SELECT count(*) = CASE WHEN $22::boolean THEN 3 ELSE 2 END
                     AND bool_and(privilege.grantee IN (
                       role.oid, issuer.oid, maintenance.oid
                     ))
                     AND bool_and(privilege.privilege_type = 'USAGE')
                     AND bool_and(NOT privilege.is_grantable)
              FROM pg_catalog.aclexplode(schema.nspacl) AS privilege
              WHERE privilege.grantee <> schema.nspowner
                AND privilege.grantee NOT IN (SELECT oid FROM worker_role)
            )
            AND (
              SELECT count(*) = 1
                     AND bool_and(privilege.grantee = role.oid)
                     AND bool_and(privilege.privilege_type = 'CONNECT')
                     AND bool_and(NOT privilege.is_grantable)
              FROM pg_catalog.aclexplode(database.datacl) AS privilege
              WHERE privilege.grantee = role.oid
            )
            AND (
              SELECT count(*) = 1
                     AND bool_and(privilege.privilege_type = 'CONNECT')
                     AND bool_and(NOT privilege.is_grantable)
              FROM pg_catalog.aclexplode(database.datacl) AS privilege
              WHERE privilege.grantee = issuer.oid
            )
            AND (
              SELECT count(*) = 1
                     AND bool_and(privilege.privilege_type = 'CONNECT')
                     AND bool_and(NOT privilege.is_grantable)
              FROM pg_catalog.aclexplode(database.datacl) AS privilege
              WHERE privilege.grantee = maintenance.oid
            )
            AND NOT EXISTS (
              SELECT 1
              FROM pg_catalog.aclexplode(database.datacl) AS privilege
              WHERE privilege.grantee = 0
                 OR privilege.grantee NOT IN (
                      role.oid,
                      issuer.oid,
                      maintenance.oid,
                      schema.nspowner,
                      database.datdba
                    ) AND privilege.grantee NOT IN (SELECT oid FROM worker_role)
            )
            AND NOT EXISTS (
              SELECT 1
              FROM pg_catalog.pg_namespace AS other_schema
              WHERE other_schema.oid <> schema.oid
                AND other_schema.nspname <> 'pg_catalog'
                AND other_schema.nspname <> 'information_schema'
                AND other_schema.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
                AND (
                  pg_catalog.has_schema_privilege(role.oid, other_schema.oid, 'USAGE')
                  OR pg_catalog.has_schema_privilege(role.oid, other_schema.oid, 'CREATE')
                  OR pg_catalog.has_schema_privilege(issuer.oid, other_schema.oid, 'USAGE')
                  OR pg_catalog.has_schema_privilege(issuer.oid, other_schema.oid, 'CREATE')
                  OR pg_catalog.has_schema_privilege(
                       maintenance.oid,
                       other_schema.oid,
                       'USAGE'
                     )
                  OR pg_catalog.has_schema_privilege(
                       maintenance.oid,
                       other_schema.oid,
                       'CREATE'
                     )
                )
            )
            AND NOT EXISTS (
              SELECT 1
              FROM pg_catalog.pg_class AS relation
              CROSS JOIN LATERAL pg_catalog.aclexplode(relation.relacl) AS privilege
              WHERE privilege.grantee IN (role.oid, issuer.oid, maintenance.oid)
                AND relation.relnamespace <> schema.oid
            )
            AND NOT EXISTS (
              SELECT 1
              FROM pg_catalog.pg_class AS relation
              JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
              CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS privilege
              WHERE privilege.grantee IN (role.oid, issuer.oid, maintenance.oid)
                AND relation.relnamespace <> schema.oid
            )
            AND NOT EXISTS (
              SELECT 1
              FROM pg_catalog.pg_proc AS routine
              CROSS JOIN LATERAL pg_catalog.aclexplode(routine.proacl) AS privilege
              WHERE privilege.grantee IN (role.oid, issuer.oid, maintenance.oid)
                AND routine.pronamespace <> schema.oid
            )
          ) AS contract_ok
          FROM runtime_role AS role
          CROSS JOIN issuer_role AS issuer
          CROSS JOIN maintenance_role AS maintenance
          CROSS JOIN owner_role AS owner
          CROSS JOIN target_schema AS schema
          CROSS JOIN target_database AS database`;
}

function normalizeCoordinates(
  coordinates: LocalPilotDatabaseCoordinates,
): LocalPilotDatabaseCoordinates {
  if (!isExactRecord(coordinates, COORDINATE_KEYS)) throw UNSAFE_CONNECTION;
  const { issuerRole, maintenanceRole, runtimeRole, schemaName } = coordinates;
  if (
    typeof issuerRole !== 'string' ||
    typeof maintenanceRole !== 'string' ||
    typeof runtimeRole !== 'string' ||
    typeof schemaName !== 'string' ||
    !DATABASE_IDENTIFIER.test(issuerRole) ||
    !DATABASE_IDENTIFIER.test(maintenanceRole) ||
    !DATABASE_IDENTIFIER.test(runtimeRole) ||
    !DATABASE_IDENTIFIER.test(schemaName) ||
    issuerRole === 'public' ||
    issuerRole.startsWith('pg_') ||
    maintenanceRole === 'public' ||
    maintenanceRole.startsWith('pg_') ||
    runtimeRole === 'public' ||
    runtimeRole.startsWith('pg_') ||
    new Set([issuerRole, maintenanceRole, runtimeRole]).size !== 3 ||
    schemaName === 'public' ||
    schemaName === 'information_schema' ||
    schemaName.startsWith('pg_')
  ) {
    throw UNSAFE_CONNECTION;
  }
  return Object.freeze({ issuerRole, maintenanceRole, runtimeRole, schemaName });
}

function isExactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): value is Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const actualKeys = Reflect.ownKeys(value);
  return (
    actualKeys.length === keys.length &&
    actualKeys.every(
      (key) =>
        typeof key === 'string' &&
        keys.includes(key) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  );
}

function connectionFailure(error: unknown): Error {
  return error instanceof Error ? error : UNSAFE_CONNECTION;
}

function failRuntime(): never {
  throw new LocalPilotRuntimeAttestationError();
}
