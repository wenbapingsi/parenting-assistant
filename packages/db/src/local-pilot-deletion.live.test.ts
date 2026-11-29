import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client, Pool, type QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  applyLocalPilotSqlMigrations,
  consumeLocalPilotLoginProof,
  issueLocalPilotLoginProof,
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  LocalPilotDeletionAuthorityError,
  LocalPilotDeletionConflictError,
  type LocalPilotLoginProofRecord,
  type LocalPilotDatabaseCoordinates,
  LocalPilotPrincipalTransactionPort,
  LocalPilotTurnAuthorityError,
  type LocalPilotTurnReplyPolicy,
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
  PgLocalPilotChildProfileRepository,
  PgLocalPilotHouseholdDeletionRepository,
  PgLocalPilotTurnRepository,
  provisionLocalPilotHousehold,
} from './index.js';
import {
  rollbackMemberAuthority,
  rollbackGrowthAuthority,
  restorePreAccountTestFixture,
  rollbackMemberGovernance,
  rollbackReportAuthority,
} from './local-pilot-member-authority.test-support.js';

declare const LOCAL_LIVE_URL: unique symbol;
declare const SAFE_SQL_IDENTIFIER: unique symbol;
type LocalLiveDatabaseUrl = string & Readonly<{ [LOCAL_LIVE_URL]: true }>;
type SafeSqlIdentifier = string & Readonly<{ [SAFE_SQL_IDENTIFIER]: true }>;

const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];
const liveDatabaseUrl =
  configuredLiveDatabaseUrl === undefined || configuredLiveDatabaseUrl === ''
    ? undefined
    : validatedLocalLiveDatabaseUrl(configuredLiveDatabaseUrl);

const HOUSEHOLD = '00000000-0000-7000-8000-000000000061';
const HUSBAND = '00000000-0000-7000-8000-000000000062';
const WIFE = '00000000-0000-7000-8000-000000000063';
const REQUEST_ID = '00000000-0000-7000-8000-000000000601';
const WIFE_REQUEST_ID = '00000000-0000-7000-8000-000000000602';
const CONFLICT_REQUEST_ID = '00000000-0000-7000-8000-000000000603';
const PROOF_FIRST_HOUSEHOLD = '00000000-0000-7000-8000-000000000071';
const PROOF_FIRST_HUSBAND = '00000000-0000-7000-8000-000000000072';
const PROOF_FIRST_WIFE = '00000000-0000-7000-8000-000000000073';
const PROOF_FIRST_DELETION = '00000000-0000-7000-8000-000000000611';
const TURN_FIRST_HOUSEHOLD = '00000000-0000-7000-8000-0000000000a1';
const TURN_FIRST_HUSBAND = '00000000-0000-7000-8000-0000000000a2';
const TURN_FIRST_WIFE = '00000000-0000-7000-8000-0000000000a3';
const TURN_FIRST_DELETION = '00000000-0000-7000-8000-000000000612';
const TURN_FIRST_TURN = '00000000-0000-7000-8000-000000000613';
const RACING_HOUSEHOLD = '00000000-0000-7000-8000-000000000081';
const RACING_HUSBAND = '00000000-0000-7000-8000-000000000082';
const RACING_WIFE = '00000000-0000-7000-8000-000000000083';
const RACING_DELETION_A = '00000000-0000-7000-8000-000000000621';
const RACING_DELETION_B = '00000000-0000-7000-8000-000000000622';
const FENCED_TURN = '00000000-0000-7000-8000-000000000623';
const PROGRESS_HOUSEHOLD = '00000000-0000-7000-8000-000000000091';
const PROGRESS_HUSBAND = '00000000-0000-7000-8000-000000000092';
const PROGRESS_WIFE = '00000000-0000-7000-8000-000000000093';
const PROGRESS_TURN = '00000000-0000-7000-8000-000000000631';

describe.skipIf(liveDatabaseUrl === undefined)(
  'exact local-pilot deletion stop-use on PostgreSQL 17',
  () => {
    it('commits one husband-only fence, revokes both members, and replays across processes', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('live URL disappeared');
      const suffix = randomBytes(8).toString('hex');
      const databaseName = safeSqlIdentifier(`pa_pilot_delete_${suffix}`);
      const schemaName = safeSqlIdentifier(`pilot_delete_${suffix}`);
      const migratorRole = safeSqlIdentifier(`pilot_delete_migrator_${suffix}`);
      const issuerRole = safeSqlIdentifier(`pilot_delete_issuer_${suffix}`);
      const maintenanceRole = safeSqlIdentifier(`pilot_delete_maintenance_${suffix}`);
      const runtimeRole = safeSqlIdentifier(`pilot_delete_runtime_${suffix}`);
      const migratorPassword = `migrator_${randomBytes(18).toString('hex')}`;
      const issuerPassword = `issuer_${randomBytes(18).toString('hex')}`;
      const maintenancePassword = `maintenance_${randomBytes(18).toString('hex')}`;
      const runtimePassword = `runtime_${randomBytes(18).toString('hex')}`;
      const coordinates = Object.freeze({
        issuerRole,
        maintenanceRole,
        runtimeRole,
        schemaName,
      }) satisfies LocalPilotDatabaseCoordinates;
      const admin = new Client({ connectionString: liveDatabaseUrl });
      let adminConnected = false;
      let databaseCreated = false;
      let migratorCreated = false;
      let issuerCreated = false;
      let maintenanceCreated = false;
      let runtimeCreated = false;

      try {
        await admin.connect();
        adminConnected = true;
        for (const [role, password] of [
          [migratorRole, migratorPassword],
          [issuerRole, issuerPassword],
          [maintenanceRole, maintenancePassword],
          [runtimeRole, runtimePassword],
        ] as const) {
          await admin.query(
            `CREATE ROLE ${role} WITH LOGIN PASSWORD ${sqlLiteral(password)}
             NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
             NOINHERIT NOREPLICATION`,
          );
          if (role === migratorRole) migratorCreated = true;
          if (role === issuerRole) issuerCreated = true;
          if (role === maintenanceRole) maintenanceCreated = true;
          if (role === runtimeRole) runtimeCreated = true;
        }
        await admin.query(`CREATE DATABASE ${databaseName} OWNER ${migratorRole}`);
        databaseCreated = true;
        await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${databaseName} FROM PUBLIC`);
        await admin.query(
          `GRANT CONNECT ON DATABASE ${databaseName}
           TO ${migratorRole}, ${issuerRole}, ${maintenanceRole}, ${runtimeRole}`,
        );

        const migratorUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          migratorRole,
          migratorPassword,
          schemaName,
        );
        const runtimeUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
        );
        const issuerUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          issuerRole,
          issuerPassword,
          schemaName,
        );
        const bootstrap = new Client({
          connectionString: credentialDatabaseUrl(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            safeSqlIdentifier('pg_catalog'),
          ),
        });
        await bootstrap.connect();
        try {
          await bootstrap.query(`CREATE SCHEMA ${schemaName} AUTHORIZATION ${migratorRole}`);
          await bootstrap.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC`);
        } finally {
          await bootstrap.end();
        }

        const migrationPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(applyLocalPilotSqlMigrations(migrationPool, coordinates)).resolves.toEqual([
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
          ]);
        } finally {
          await migrationPool.end();
        }
        const [
          downSql,
          purgeDownSql,
          profileDownSql,
          conversationDownSql,
          lifecycleDownSql,
          rowLockDownSql,
          asq3DownSql,
          guidedWorkflowDownSql,
          structuredDocumentDownSql,
          asq3DeletionDownSql,
          childResourcesDownSql,
          childResourceOwnerPrivilegesDownSql,
          healthExamDeletionDownSql,
          presentationFailureCodeDownSql,
          childGrowthJournalsDownSql,
          structuredDocumentLineageDownSql,
        ] = await Promise.all([
          readFile(
            new URL(
              '../pilot-migrations/0002_local_pilot_deletion_stop_use.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL('../pilot-migrations/0003_local_pilot_purge_restore.down.sql', import.meta.url),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0004_local_pilot_child_profiles.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL('../pilot-migrations/0005_local_pilot_conversations.down.sql', import.meta.url),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0006_local_pilot_child_profile_lifecycle.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0007_local_pilot_conversation_row_lock_privilege.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL('../pilot-migrations/0008_local_pilot_asq3_reports.down.sql', import.meta.url),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0009_local_pilot_asq3_guided_workflow.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0010_local_pilot_structured_document_kinds.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0011_local_pilot_asq3_report_deletion.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0012_local_pilot_child_toys_and_books.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0013_local_pilot_child_resource_owner_privileges.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0014_local_pilot_health_exam_deletion.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0015_local_pilot_presentation_failure_code.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0016_local_pilot_child_growth_journals.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
          readFile(
            new URL(
              '../pilot-migrations/0017_local_pilot_structured_document_lineage.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
        ]);
        await provePristineDownAndReinstall(
          migratorUrl,
          downSql,
          purgeDownSql,
          profileDownSql,
          conversationDownSql,
          lifecycleDownSql,
          rowLockDownSql,
          asq3DownSql,
          guidedWorkflowDownSql,
          structuredDocumentDownSql,
          asq3DeletionDownSql,
          childResourcesDownSql,
          childResourceOwnerPrivilegesDownSql,
          healthExamDeletionDownSql,
          presentationFailureCodeDownSql,
          childGrowthJournalsDownSql,
          structuredDocumentLineageDownSql,
          coordinates,
        );
        await removePristinePurgeExpansion(
          migratorUrl,
          purgeDownSql,
          profileDownSql,
          conversationDownSql,
          lifecycleDownSql,
          rowLockDownSql,
          asq3DownSql,
          guidedWorkflowDownSql,
          structuredDocumentDownSql,
          asq3DeletionDownSql,
          childResourcesDownSql,
          childResourceOwnerPrivilegesDownSql,
          healthExamDeletionDownSql,
          presentationFailureCodeDownSql,
          childGrowthJournalsDownSql,
          structuredDocumentLineageDownSql,
          coordinates,
        );

        await expectDownRefusesCatalogDrift(
          migratorUrl,
          downSql,
          coordinates,
          `ALTER TABLE local_pilot_deletion_requests ALTER COLUMN stopped_at DROP NOT NULL`,
          `ALTER TABLE local_pilot_deletion_requests ALTER COLUMN stopped_at SET NOT NULL`,
        );
        await expectDownRefusesCatalogDrift(
          migratorUrl,
          downSql,
          coordinates,
          `ALTER TABLE local_pilot_deletion_requests
             DROP CONSTRAINT local_pilot_deletion_requests_status_check,
             ADD CONSTRAINT local_pilot_deletion_requests_status_check
               CHECK (status IN ('stop_use_committed', 'drifted'))`,
          `ALTER TABLE local_pilot_deletion_requests
             DROP CONSTRAINT local_pilot_deletion_requests_status_check,
             ADD CONSTRAINT local_pilot_deletion_requests_status_check
               CHECK (status = 'stop_use_committed')`,
        );
        await expectDownRefusesCatalogDrift(
          migratorUrl,
          downSql,
          coordinates,
          `ALTER FUNCTION pa_local_pilot_request_household_deletion(uuid) SECURITY INVOKER`,
          `ALTER FUNCTION pa_local_pilot_request_household_deletion(uuid) SECURITY DEFINER`,
        );
        await expectDownRefusesCatalogDrift(
          migratorUrl,
          downSql,
          coordinates,
          `ALTER POLICY local_pilot_deletion_requests_function_select
             ON local_pilot_deletion_requests USING (false)`,
          `ALTER POLICY local_pilot_deletion_requests_function_select
             ON local_pilot_deletion_requests USING (
               current_user = ${sqlLiteral(migratorRole)}
               AND session_user = ${sqlLiteral(runtimeRole)}
          )`,
        );

        const purgeMigrationPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(
            applyLocalPilotSqlMigrations(purgeMigrationPool, coordinates),
          ).resolves.toEqual([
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
          ]);
        } finally {
          await purgeMigrationPool.end();
        }

        const provisioningPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await provisionLocalPilotHousehold(provisioningPool, coordinates, {
            householdId: HOUSEHOLD,
            husbandMemberId: HUSBAND,
            wifeMemberId: WIFE,
          });
        } finally {
          await provisioningPool.end();
        }

        await proveConcurrentStopUseLinearization({
          administratorUrl: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
          coordinates,
          issuerUrl,
          runtimeUrl,
          suffix,
        });

        const unusedProofs = [liveProof(1), liveProof(2)] as const;
        const issuerPool = new Pool({ connectionString: issuerUrl, max: 1 });
        try {
          for (const proof of unusedProofs) {
            await expect(issueLocalPilotLoginProof(issuerPool, coordinates, proof)).resolves.toBe(
              true,
            );
          }
        } finally {
          await issuerPool.end();
        }

        const runtimePool = new Pool({ connectionString: runtimeUrl, max: 1 });
        const repository = repositoryFor(runtimePool, coordinates);
        const profileProtector = new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'deletion-profile-live',
          fingerprintKeyId: 'deletion-profile-live',
          keys: [{ keyId: 'deletion-profile-live', masterKey: Buffer.alloc(32, 41) }],
        });
        const profileRepository = new PgLocalPilotChildProfileRepository({
          transactionPort: new LocalPilotPrincipalTransactionPort(
            new PgIsolatedPrincipalTransactionPort(runtimePool),
            coordinates,
          ),
          fieldProtector: profileProtector,
        });
        await expect(
          profileRepository.saveDraft({
            principal: { householdId: HOUSEHOLD, memberId: WIFE },
            expectedVersion: 0,
            profile: {
              nickname: '小满',
              birthDate: '2024-05-20',
              observedAt: '2026-09-01',
              interests: ['积木'],
              routineNotes: '',
            },
          }),
        ).resolves.toMatchObject({ version: 1, draft: { status: 'draft' } });
        await expectRuntimeSelfRoleCannotInvokeDeletion(runtimePool, runtimeRole, REQUEST_ID);
        await expect(
          repository.requestHouseholdDeletion({
            principal: { householdId: HOUSEHOLD, memberId: WIFE },
            requestId: WIFE_REQUEST_ID,
          }),
        ).rejects.toEqual(new LocalPilotDeletionAuthorityError());

        const grantFixture = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
        });
        await grantFixture.connect();
        try {
          await grantFixture.query(
            'UPDATE local_pilot_members SET system_admin = (id = $2) WHERE household_id = $1',
            [HOUSEHOLD, WIFE],
          );
          for (const memberId of [HUSBAND, WIFE]) {
            await expect(
              repository.requestHouseholdDeletion({
                principal: { householdId: HOUSEHOLD, memberId },
                requestId: REQUEST_ID,
              }),
            ).rejects.toEqual(new LocalPilotDeletionAuthorityError());
          }
          await grantFixture.query(
            'UPDATE local_pilot_members SET system_admin = (id = $2) WHERE household_id = $1',
            [HOUSEHOLD, HUSBAND],
          );
        } finally {
          await grantFixture.end();
        }
        const created = await repository.requestHouseholdDeletion({
          principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
          requestId: REQUEST_ID,
        });
        expect(created).toMatchObject({
          requestId: REQUEST_ID,
          householdId: HOUSEHOLD,
          requestedByMemberId: HUSBAND,
          status: 'stop_use_committed',
          stopUseEpoch: 1,
          replayed: false,
        });
        expect(new Date(created.stoppedAt).toISOString()).toBe(created.stoppedAt);
        await expect(
          profileRepository.getState({
            principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
          }),
        ).rejects.toMatchObject({ code: 'LOCAL_PILOT_CHILD_PROFILE_AUTHORITY_UNAVAILABLE' });
        await expect(
          profileRepository.saveDraft({
            principal: { householdId: HOUSEHOLD, memberId: WIFE },
            expectedVersion: 1,
            profile: {
              nickname: '小满',
              birthDate: '2024-05-20',
              observedAt: '2026-09-02',
              interests: ['积木'],
              routineNotes: '停止使用后不得写入',
            },
          }),
        ).rejects.toMatchObject({ code: 'LOCAL_PILOT_CHILD_PROFILE_AUTHORITY_UNAVAILABLE' });
        const stoppedDirectUpdate = await new LocalPilotPrincipalTransactionPort(
          new PgIsolatedPrincipalTransactionPort(runtimePool),
          coordinates,
        ).withPrincipalTransaction(
          { householdId: HOUSEHOLD, memberId: HUSBAND },
          async (transaction) =>
            await transaction.query(
              `UPDATE local_pilot_child_profile_revisions
               SET status = 'superseded', updated_at = statement_timestamp()
               WHERE household_id = $1 AND status = 'draft'`,
              [HOUSEHOLD],
            ),
        );
        expect(stoppedDirectUpdate.rowCount).toBe(0);
        profileProtector.dispose();
        await expect(
          repository.requestHouseholdDeletion({
            principal: { householdId: HOUSEHOLD, memberId: WIFE },
            requestId: REQUEST_ID,
          }),
        ).rejects.toEqual(new LocalPilotDeletionAuthorityError());
        await expect(
          repository.requestHouseholdDeletion({
            principal: { householdId: HOUSEHOLD, memberId: WIFE },
            requestId: WIFE_REQUEST_ID,
          }),
        ).rejects.toEqual(new LocalPilotDeletionAuthorityError());
        for (const proof of unusedProofs) {
          await expect(
            consumeLocalPilotLoginProof(runtimePool, coordinates, proof),
          ).resolves.toBeUndefined();
        }
        await expect(
          repository.requestHouseholdDeletion({
            principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
            requestId: CONFLICT_REQUEST_ID,
          }),
        ).rejects.toEqual(new LocalPilotDeletionConflictError());
        await expect(
          runtimePool.query('SELECT * FROM local_pilot_deletion_requests'),
        ).rejects.toEqual(expect.any(Error));
        await expect(
          runtimePool.query(`UPDATE local_pilot_households SET status = 'active'`),
        ).rejects.toEqual(expect.any(Error));
        await expect(runtimePool.query(`SET ROLE ${migratorRole}`)).rejects.toEqual(
          expect.any(Error),
        );
        await runtimePool.end();

        // A fresh physical Pool/process can recover an uncertain HTTP outcome
        // by replaying the same durable request ID and server-owned receipt.
        const restartedPool = new Pool({ connectionString: runtimeUrl, max: 1 });
        try {
          await expect(
            repositoryFor(restartedPool, coordinates).requestHouseholdDeletion({
              principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
              requestId: REQUEST_ID,
            }),
          ).resolves.toEqual({ ...created, replayed: true });
        } finally {
          await restartedPool.end();
        }

        const inspection = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
        });
        await inspection.connect();
        try {
          const state = await inspection.query<DeletionStateRow>(
            `SELECT household.status, household.stop_use_epoch::text,
                    member.id, member.relationship, member.status AS member_status,
                    member.version, member.revoked_at, request.request_id,
                    request.requested_by_member_id, request.status AS request_status,
                    request.stop_use_epoch::text AS request_epoch, request.stopped_at
             FROM local_pilot_households AS household
             JOIN local_pilot_members AS member ON member.household_id = household.id
             JOIN local_pilot_deletion_requests AS request
               ON request.household_id = household.id
             WHERE household.id = $1
             ORDER BY member.id`,
            [HOUSEHOLD],
          );
          expect(state.rows).toHaveLength(2);
          expect(state.rows.map((row) => row['relationship'])).toEqual(['husband', 'wife']);
          for (const row of state.rows) {
            expect(row).toMatchObject({
              status: 'deleting',
              stop_use_epoch: '1',
              member_status: 'revoked',
              version: 2,
              request_id: REQUEST_ID,
              requested_by_member_id: HUSBAND,
              request_status: 'stop_use_committed',
              request_epoch: '1',
            });
            expect(new Date(row['revoked_at'].valueOf()).toISOString()).toBe(created.stoppedAt);
            expect(new Date(row['stopped_at'].valueOf()).toISOString()).toBe(created.stoppedAt);
          }
          await expect(
            inspection.query(
              `UPDATE local_pilot_deletion_requests SET stopped_at = clock_timestamp()`,
            ),
          ).rejects.toEqual(expect.any(Error));
          const retainedProfile = await inspection.query<{ status: string }>(
            `SELECT status FROM local_pilot_child_profile_revisions WHERE household_id = $1`,
            [HOUSEHOLD],
          );
          expect(retainedProfile.rows).toEqual([{ status: 'draft' }]);
        } finally {
          await inspection.end();
        }
      } finally {
        if (adminConnected) {
          if (databaseCreated) {
            await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`).catch(() => undefined);
          }
          if (runtimeCreated) await admin.query(`DROP ROLE ${runtimeRole}`).catch(() => undefined);
          if (maintenanceCreated) {
            await admin.query(`DROP ROLE ${maintenanceRole}`).catch(() => undefined);
          }
          if (issuerCreated) await admin.query(`DROP ROLE ${issuerRole}`).catch(() => undefined);
          if (migratorCreated) {
            await admin.query(`DROP ROLE ${migratorRole}`).catch(() => undefined);
          }
          await admin.end().catch(() => undefined);
        }
      }
    }, 120_000);
  },
);

describe('local-pilot deletion PostgreSQL wait-graph proof', () => {
  it('admits only target backends that transitively reach the explicit blocker', () => {
    expect(
      targetBackendsBehindBlocker(
        [
          { application_name: 'target', blocker_pids: [91], pid: 71 },
          { application_name: 'target', blocker_pids: [71], pid: 72 },
          { application_name: 'other', blocker_pids: [91], pid: 73 },
          { application_name: 'target', blocker_pids: [75], pid: 74 },
          { application_name: 'other', blocker_pids: [74], pid: 75 },
          { application_name: 'other', blocker_pids: [], pid: 91 },
        ],
        'target',
        91,
      ),
    ).toEqual([71, 72]);
  });
});

type ConcurrentStopUseOptions = Readonly<{
  administratorUrl: string;
  coordinates: LocalPilotDatabaseCoordinates;
  issuerUrl: string;
  runtimeUrl: string;
  suffix: string;
}>;

type ObservedOutcome<T> =
  Readonly<{ ok: true; value: T }> | Readonly<{ error: unknown; ok: false }>;

type ObservedAttempt<T> = Readonly<{
  outcome: Promise<ObservedOutcome<T>>;
  settled: () => boolean;
}>;

async function proveConcurrentStopUseLinearization(
  options: ConcurrentStopUseOptions,
): Promise<void> {
  const deletionApplication = `pilot_delete_race_${options.suffix}`;
  const progressApplication = `pilot_delete_progress_${options.suffix}`;
  const issuerApplication = `pilot_delete_issuer_lock_${options.suffix}`;
  const blockerApplication = `pilot_delete_barrier_${options.suffix}`;
  const observer = boundedClient(
    options.administratorUrl,
    `pilot_delete_observer_${options.suffix}`,
  );
  const proofFirstIssuer = boundedClient(options.issuerUrl, issuerApplication);
  const raceBlocker = boundedClient(options.administratorUrl, blockerApplication);
  const deletionPool = boundedPool(options.runtimeUrl, deletionApplication, 2);
  const progressRuntimePool = boundedPool(options.runtimeUrl, progressApplication, 1);
  const issuerPool = boundedPool(options.issuerUrl, `pilot_delete_issuer_${options.suffix}`, 1);
  const deletionRepository = repositoryFor(deletionPool, options.coordinates);
  const fieldProtector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'deletion-live',
    fingerprintKeyId: 'deletion-live',
    keys: [{ keyId: 'deletion-live', masterKey: Buffer.alloc(32, 37) }],
  });
  const turnRepository = new PgLocalPilotTurnRepository({
    transactionPort: new LocalPilotPrincipalTransactionPort(
      new PgIsolatedPrincipalTransactionPort(progressRuntimePool),
      options.coordinates,
    ),
    fieldProtector,
    replyPolicy: Object.freeze({
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async () => 'synthetic progress-isolation reply',
    }),
  });
  const turnFirstPause = new DeletionLivePausingReplyPolicy();
  const turnFirstRepository = new PgLocalPilotTurnRepository({
    transactionPort: new LocalPilotPrincipalTransactionPort(
      new PgIsolatedPrincipalTransactionPort(progressRuntimePool),
      options.coordinates,
    ),
    fieldProtector,
    replyPolicy: turnFirstPause.port,
  });
  const pendingOutcomes: Promise<unknown>[] = [];
  let observerConnected = false;
  let issuerConnected = false;
  let blockerConnected = false;
  let issuerTransactionOpen = false;
  let blockerTransactionOpen = false;

  try {
    await observer.connect();
    observerConnected = true;
    await proofFirstIssuer.connect();
    issuerConnected = true;
    await raceBlocker.connect();
    blockerConnected = true;

    await observer.query(
      `INSERT INTO local_pilot_households (id)
       VALUES ($1), ($2), ($3), ($4)`,
      [PROOF_FIRST_HOUSEHOLD, TURN_FIRST_HOUSEHOLD, RACING_HOUSEHOLD, PROGRESS_HOUSEHOLD],
    );
    await observer.query(
      `INSERT INTO local_pilot_members (id, household_id, relationship, role, system_admin)
       VALUES
         ($1, $2, 'husband', 'co_guardian', true),
         ($3, $2, 'wife', 'primary_guardian', false),
         ($4, $5, 'husband', 'co_guardian', true),
         ($6, $5, 'wife', 'primary_guardian', false),
         ($7, $8, 'husband', 'co_guardian', true),
         ($9, $8, 'wife', 'primary_guardian', false),
         ($10, $11, 'husband', 'co_guardian', true),
         ($12, $11, 'wife', 'primary_guardian', false)`,
      [
        PROOF_FIRST_HUSBAND,
        PROOF_FIRST_HOUSEHOLD,
        PROOF_FIRST_WIFE,
        TURN_FIRST_HUSBAND,
        TURN_FIRST_HOUSEHOLD,
        TURN_FIRST_WIFE,
        RACING_HUSBAND,
        RACING_HOUSEHOLD,
        RACING_WIFE,
        PROGRESS_HUSBAND,
        PROGRESS_HOUSEHOLD,
        PROGRESS_WIFE,
      ],
    );

    // The real issuer routine has completed its proof write but deliberately
    // keeps its household/member FOR UPDATE locks until COMMIT. The deletion
    // must line up behind that physical connection and cannot publish a
    // receipt first.
    const proofFirst = liveProof(11, PROOF_FIRST_HOUSEHOLD, PROOF_FIRST_HUSBAND);
    await proofFirstIssuer.query('BEGIN');
    issuerTransactionOpen = true;
    const issuerPid = await backendPid(proofFirstIssuer);
    await expect(issueProofInOpenTransaction(proofFirstIssuer, proofFirst)).resolves.toBe(true);
    const proofFirstDeletion = observeAttempt(
      deletionRepository.requestHouseholdDeletion({
        principal: {
          householdId: PROOF_FIRST_HOUSEHOLD,
          memberId: PROOF_FIRST_HUSBAND,
        },
        requestId: PROOF_FIRST_DELETION,
      }),
    );
    pendingOutcomes.push(proofFirstDeletion.outcome);
    await expectBlockedBackends(observer, deletionApplication, issuerPid, 1);
    expect(proofFirstDeletion.settled()).toBe(false);
    await expect(receiptCount(observer, PROOF_FIRST_HOUSEHOLD)).resolves.toBe(0);

    await proofFirstIssuer.query('COMMIT');
    issuerTransactionOpen = false;
    const proofFirstOutcome = await proofFirstDeletion.outcome;
    if (!proofFirstOutcome.ok) throw proofFirstOutcome.error;
    expect(proofFirstOutcome.value).toMatchObject({
      householdId: PROOF_FIRST_HOUSEHOLD,
      requestId: PROOF_FIRST_DELETION,
      replayed: false,
    });
    await expect(
      consumeLocalPilotLoginProof(progressRuntimePool, options.coordinates, proofFirst),
    ).resolves.toBeUndefined();

    // The turn repository reaches this explicit barrier only after acquiring
    // household-then-member FOR SHARE locks. Its write therefore commits
    // before the waiting deletion can transition the same authority root.
    const turnFirst = observeAttempt(
      turnFirstRepository.store({
        principal: { householdId: TURN_FIRST_HOUSEHOLD, memberId: TURN_FIRST_HUSBAND },
        requestId: TURN_FIRST_TURN,
        request: 'synthetic turn-first linearization request',
      }),
    );
    pendingOutcomes.push(turnFirst.outcome);
    await turnFirstPause.reached;
    const turnBackendPid = await backendPidForApplication(observer, progressApplication);
    const turnFirstDeletion = observeAttempt(
      deletionRepository.requestHouseholdDeletion({
        principal: {
          householdId: TURN_FIRST_HOUSEHOLD,
          memberId: TURN_FIRST_HUSBAND,
        },
        requestId: TURN_FIRST_DELETION,
      }),
    );
    pendingOutcomes.push(turnFirstDeletion.outcome);
    await expectBlockedBackends(observer, deletionApplication, turnBackendPid, 1);
    expect(turnFirst.settled()).toBe(false);
    expect(turnFirstDeletion.settled()).toBe(false);
    await expect(receiptCount(observer, TURN_FIRST_HOUSEHOLD)).resolves.toBe(0);
    turnFirstPause.release();
    const turnFirstOutcome = await turnFirst.outcome;
    if (!turnFirstOutcome.ok) throw turnFirstOutcome.error;
    expect(turnFirstOutcome.value).toMatchObject({
      requestId: TURN_FIRST_TURN,
      replayed: false,
    });
    const turnFirstDeletionOutcome = await turnFirstDeletion.outcome;
    if (!turnFirstDeletionOutcome.ok) throw turnFirstDeletionOutcome.error;
    expect(turnFirstDeletionOutcome.value).toMatchObject({
      householdId: TURN_FIRST_HOUSEHOLD,
      requestId: TURN_FIRST_DELETION,
      replayed: false,
    });

    // Pre-position an unused proof before the deletion-first matrix so both
    // fresh issuance and consumption of an already committed proof can be
    // shown to obey the same stop-use fence.
    const racingProof = liveProof(12, RACING_HOUSEHOLD, RACING_HUSBAND);
    await expect(
      issueLocalPilotLoginProof(issuerPool, options.coordinates, racingProof),
    ).resolves.toBe(true);

    // The administrator row lock is an explicit start barrier. Both runtime
    // calls reach the same authority row on distinct PostgreSQL backends. An
    // unrelated household must still issue a proof and persist a turn before
    // this barrier is released.
    await raceBlocker.query('BEGIN');
    blockerTransactionOpen = true;
    const blockerPid = await backendPid(raceBlocker);
    await raceBlocker.query(
      `SELECT id
       FROM local_pilot_households
       WHERE id = $1
       FOR UPDATE`,
      [RACING_HOUSEHOLD],
    );
    const deletionA = observeAttempt(
      deletionRepository.requestHouseholdDeletion({
        principal: { householdId: RACING_HOUSEHOLD, memberId: RACING_HUSBAND },
        requestId: RACING_DELETION_A,
      }),
    );
    const deletionB = observeAttempt(
      deletionRepository.requestHouseholdDeletion({
        principal: { householdId: RACING_HOUSEHOLD, memberId: RACING_HUSBAND },
        requestId: RACING_DELETION_B,
      }),
    );
    pendingOutcomes.push(deletionA.outcome, deletionB.outcome);
    const blockedPids = await expectBlockedBackends(observer, deletionApplication, blockerPid, 2);
    expect(new Set(blockedPids).size).toBe(2);
    expect(deletionA.settled()).toBe(false);
    expect(deletionB.settled()).toBe(false);

    const progressProof = liveProof(13, PROGRESS_HOUSEHOLD, PROGRESS_HUSBAND);
    await expect(
      issueLocalPilotLoginProof(issuerPool, options.coordinates, progressProof),
    ).resolves.toBe(true);
    const progressTurn = await turnRepository.store({
      principal: { householdId: PROGRESS_HOUSEHOLD, memberId: PROGRESS_HUSBAND },
      requestId: PROGRESS_TURN,
      request: 'synthetic unrelated-household progress request',
    });
    expect(progressTurn).toMatchObject({ requestId: PROGRESS_TURN, replayed: false });
    expect(deletionA.settled()).toBe(false);
    expect(deletionB.settled()).toBe(false);

    await raceBlocker.query('COMMIT');
    blockerTransactionOpen = false;
    const [outcomeA, outcomeB] = await Promise.all([deletionA.outcome, deletionB.outcome]);
    expect(outcomeA.ok).not.toBe(outcomeB.ok);
    const winner = outcomeA.ok ? outcomeA.value : outcomeB.ok ? outcomeB.value : undefined;
    const loser = outcomeA.ok ? outcomeB : outcomeA;
    if (winner === undefined || loser.ok) {
      throw new Error('concurrent deletion outcome invariant failed');
    }
    expect(loser.error).toEqual(new LocalPilotDeletionConflictError());
    expect(winner).toMatchObject({
      householdId: RACING_HOUSEHOLD,
      requestedByMemberId: RACING_HUSBAND,
      replayed: false,
    });
    await expect(
      deletionRepository.requestHouseholdDeletion({
        principal: { householdId: RACING_HOUSEHOLD, memberId: RACING_HUSBAND },
        requestId: winner.requestId,
      }),
    ).resolves.toEqual({ ...winner, replayed: true });
    await expect(receiptsForHousehold(observer, RACING_HOUSEHOLD)).resolves.toEqual([
      { request_id: winner.requestId },
    ]);

    const postDeletionProof = liveProof(14, RACING_HOUSEHOLD, RACING_HUSBAND);
    await expect(
      issueLocalPilotLoginProof(issuerPool, options.coordinates, postDeletionProof),
    ).resolves.toBe(false);
    await expect(
      consumeLocalPilotLoginProof(progressRuntimePool, options.coordinates, racingProof),
    ).resolves.toBeUndefined();
    await expect(
      turnRepository.store({
        principal: { householdId: RACING_HOUSEHOLD, memberId: RACING_HUSBAND },
        requestId: FENCED_TURN,
        request: 'synthetic post-deletion request must remain fenced',
      }),
    ).rejects.toEqual(new LocalPilotTurnAuthorityError());

    await expect(
      consumeLocalPilotLoginProof(progressRuntimePool, options.coordinates, progressProof),
    ).resolves.toEqual({
      householdId: PROGRESS_HOUSEHOLD,
      memberId: PROGRESS_HUSBAND,
      memberVersion: 1,
    });
  } finally {
    turnFirstPause.release();
    if (issuerTransactionOpen) {
      await proofFirstIssuer.query('ROLLBACK').catch(() => undefined);
    }
    if (blockerTransactionOpen) {
      await raceBlocker.query('ROLLBACK').catch(() => undefined);
    }
    await Promise.all(pendingOutcomes).catch(() => undefined);
    await issuerPool.end().catch(() => undefined);
    await progressRuntimePool.end().catch(() => undefined);
    await deletionPool.end().catch(() => undefined);
    if (blockerConnected) await raceBlocker.end().catch(() => undefined);
    if (issuerConnected) await proofFirstIssuer.end().catch(() => undefined);
    if (observerConnected) await observer.end().catch(() => undefined);
  }
}

function repositoryFor(pool: Pool, coordinates: LocalPilotDatabaseCoordinates) {
  return new PgLocalPilotHouseholdDeletionRepository(
    new LocalPilotPrincipalTransactionPort(
      new PgIsolatedPrincipalTransactionPort(pool),
      coordinates,
    ),
  );
}

function boundedClient(connectionString: string, applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 5_000,
    idle_in_transaction_session_timeout: 20_000,
    lock_timeout: 15_000,
    query_timeout: 20_000,
    statement_timeout: 18_000,
  });
}

function boundedPool(connectionString: string, applicationName: string, max: number): Pool {
  return new Pool({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 5_000,
    idle_in_transaction_session_timeout: 20_000,
    lock_timeout: 15_000,
    max,
    query_timeout: 20_000,
    statement_timeout: 18_000,
  });
}

function observeAttempt<T>(operation: Promise<T>): ObservedAttempt<T> {
  let isSettled = false;
  const outcome = operation.then<ObservedOutcome<T>, ObservedOutcome<T>>(
    (value) => {
      isSettled = true;
      return Object.freeze({ ok: true, value });
    },
    (error: unknown) => {
      isSettled = true;
      return Object.freeze({ error, ok: false });
    },
  );
  return Object.freeze({ outcome, settled: () => isSettled });
}

class DeletionLivePausingReplyPolicy {
  readonly reached: Promise<void>;
  readonly port: LocalPilotTurnReplyPolicy;
  readonly #release: Promise<void>;
  #markReached!: () => void;
  #resume!: () => void;
  #released = false;

  constructor() {
    this.reached = new Promise((resolve) => {
      this.#markReached = resolve;
    });
    this.#release = new Promise((resolve) => {
      this.#resume = resolve;
    });
    this.port = Object.freeze({
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async () => {
        this.#markReached();
        await this.#release;
        return 'synthetic turn-first linearization reply';
      },
    });
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    this.#resume();
  }
}

async function backendPid(client: Client): Promise<number> {
  const result = await client.query<{ backend_pid: number }>(
    `SELECT pg_catalog.pg_backend_pid() AS backend_pid`,
  );
  const pid = result.rows[0]?.backend_pid;
  if (!Number.isSafeInteger(pid) || (pid ?? 0) <= 0) {
    throw new Error('live test backend PID is invalid');
  }
  return pid!;
}

async function backendPidForApplication(
  observer: Client,
  applicationName: string,
): Promise<number> {
  const result = await observer.query<{ backend_pid: number }>(
    `SELECT activity.pid AS backend_pid
     FROM pg_catalog.pg_stat_activity AS activity
     WHERE activity.application_name = $1
       AND activity.state = 'idle in transaction'`,
    [applicationName],
  );
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new Error('turn barrier did not expose one physical PostgreSQL backend');
  }
  const pid = result.rows[0]!.backend_pid;
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error('turn barrier backend PID is invalid');
  }
  return pid;
}

async function issueProofInOpenTransaction(
  client: Client,
  proof: LocalPilotLoginProofRecord,
): Promise<boolean> {
  const result = await client.query<{ issued: boolean }>(
    `SELECT pa_local_pilot_issue_login_proof(
       $1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9::timestamptz
     ) AS issued`,
    [
      proof.jtiFingerprint,
      proof.householdId,
      proof.memberId,
      proof.memberVersion,
      proof.purpose,
      proof.audience,
      proof.issuedAt,
      proof.notBefore,
      proof.expiresAt,
    ],
  );
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new Error('live proof barrier result is invalid');
  }
  return result.rows[0]!.issued;
}

async function expectBlockedBackends(
  observer: Client,
  applicationName: string,
  blockerPid: number,
  expectedCount: number,
): Promise<readonly number[]> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const result = await observer.query<WaitGraphRow>(
      `SELECT activity.pid,
              activity.application_name,
              pg_catalog.pg_blocking_pids(activity.pid) AS blocker_pids
       FROM pg_catalog.pg_stat_activity AS activity
       WHERE activity.datname = pg_catalog.current_database()`,
    );
    // PostgreSQL lock queues can report the second waiter as soft-blocked by
    // the first waiter instead of directly by the row-lock holder. Traverse
    // only this database's bounded wait graph, then retain only exact target
    // application PIDs that reach the explicit blocker.
    const blockedPids = targetBackendsBehindBlocker(result.rows, applicationName, blockerPid);
    if (blockedPids.length === expectedCount) return Object.freeze([...blockedPids]);
    // Timing never decides the race: each poll reads PostgreSQL's actual wait
    // graph, and the relevant row lock remains held until this helper returns.
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`expected ${expectedCount} deletion backend(s) behind the explicit row lock`);
}

type WaitGraphRow = Readonly<{
  application_name: string;
  blocker_pids: number[];
  pid: number;
}>;

function targetBackendsBehindBlocker(
  rows: readonly WaitGraphRow[],
  applicationName: string,
  blockerPid: number,
): readonly number[] {
  const graph = new Map(rows.map((row) => [row.pid, row.blocker_pids] as const));
  return rows
    .filter(
      (row) =>
        row.application_name === applicationName &&
        transitivelyReachesBlocker(row.pid, blockerPid, graph, new Set(), graph.size + 1),
    )
    .map((row) => row.pid)
    .toSorted((left, right) => left - right);
}

function transitivelyReachesBlocker(
  pid: number,
  blockerPid: number,
  graph: ReadonlyMap<number, readonly number[]>,
  visited: Set<number>,
  remaining: number,
): boolean {
  if (remaining === 0 || visited.has(pid)) return false;
  visited.add(pid);
  for (const blockedBy of graph.get(pid) ?? []) {
    if (blockedBy === blockerPid) return true;
    if (transitivelyReachesBlocker(blockedBy, blockerPid, graph, visited, remaining - 1)) {
      return true;
    }
  }
  return false;
}

async function receiptCount(observer: Client, householdId: string): Promise<number> {
  const result = await observer.query<{ receipt_count: number }>(
    `SELECT count(*)::integer AS receipt_count
     FROM local_pilot_deletion_requests
     WHERE household_id = $1`,
    [householdId],
  );
  return result.rows[0]?.receipt_count ?? -1;
}

async function receiptsForHousehold(
  observer: Client,
  householdId: string,
): Promise<readonly Readonly<{ request_id: string }>[]> {
  const result = await observer.query<{ request_id: string }>(
    `SELECT request_id::text
     FROM local_pilot_deletion_requests
     WHERE household_id = $1
     ORDER BY request_id`,
    [householdId],
  );
  return result.rows;
}

async function expectRuntimeSelfRoleCannotInvokeDeletion(
  pool: Pool,
  runtimeRole: SafeSqlIdentifier,
  requestId: string,
): Promise<void> {
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `SELECT
         pg_catalog.set_config('app.household_id', $1, true),
         pg_catalog.set_config('app.member_id', $2, true)`,
      [HOUSEHOLD, HUSBAND],
    );
    // SET ROLE to the session user's own role is permitted by PostgreSQL and
    // reaches the definer routine with current_setting('role') != 'none'.
    await client.query(`SET ROLE ${runtimeRole}`);
    const guarded = await client.query(
      `SELECT * FROM pa_local_pilot_request_household_deletion($1)`,
      [requestId],
    );
    expect(guarded.rowCount).toBe(0);
    expect(guarded.rows).toEqual([]);
    await client.query('ROLLBACK');
    transactionOpen = false;
  } finally {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

type DeletionStateRow = QueryResultRow &
  Readonly<{
    status: string;
    stop_use_epoch: string;
    id: string;
    relationship: string;
    member_status: string;
    version: number;
    revoked_at: Date;
    request_id: string;
    requested_by_member_id: string;
    request_status: string;
    request_epoch: string;
    stopped_at: Date;
  }>;

function liveProof(
  sequence: number,
  householdId: string = HOUSEHOLD,
  memberId: string = HUSBAND,
): LocalPilotLoginProofRecord {
  const now = Date.now();
  return Object.freeze({
    jtiFingerprint: sequence.toString(16).padStart(64, '0'),
    householdId,
    memberId,
    memberVersion: 1,
    purpose: 'local_pilot_login' as const,
    audience: 'https://127.0.0.1:3443',
    issuedAt: new Date(now - 2_000).toISOString(),
    notBefore: new Date(now - 2_000).toISOString(),
    expiresAt: new Date(now + 10 * 60_000).toISOString(),
  });
}

async function expectDownRefusesCatalogDrift(
  migratorUrl: string,
  downSql: string,
  coordinates: LocalPilotDatabaseCoordinates,
  mutate: string,
  restore: string,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    await bindReviewedDeletionDownSession(client, coordinates);
    await client.query(mutate);
    await expect(client.query(downSql)).rejects.toEqual(expect.any(Error));
    await client.query('ROLLBACK');
    await client.query(restore);
  } finally {
    await client.end();
  }
}

async function provePristineDownAndReinstall(
  migratorUrl: string,
  downSql: string,
  purgeDownSql: string,
  profileDownSql: string,
  conversationDownSql: string,
  lifecycleDownSql: string,
  rowLockDownSql: string,
  asq3DownSql: string,
  guidedWorkflowDownSql: string,
  structuredDocumentDownSql: string,
  asq3DeletionDownSql: string,
  childResourcesDownSql: string,
  childResourceOwnerPrivilegesDownSql: string,
  healthExamDeletionDownSql: string,
  presentationFailureCodeDownSql: string,
  childGrowthJournalsDownSql: string,
  structuredDocumentLineageDownSql: string,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    await bindReviewedDeletionDownSession(client, coordinates);
    await removeLatestGrowthJournalMigrations(
      client,
      structuredDocumentLineageDownSql,
      childGrowthJournalsDownSql,
      presentationFailureCodeDownSql,
      healthExamDeletionDownSql,
    );
    await expect(client.query(childResourceOwnerPrivilegesDownSql)).resolves.toBeDefined();
    const childResourceOwnerPrivilegesLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0013_local_pilot_child_resource_owner_privileges.up.sql'`,
    );
    expect(childResourceOwnerPrivilegesLedger.rowCount).toBe(1);
    await expect(client.query(childResourcesDownSql)).resolves.toBeDefined();
    const childResourcesLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0012_local_pilot_child_toys_and_books.up.sql'`,
    );
    expect(childResourcesLedger.rowCount).toBe(1);
    await expect(client.query(asq3DeletionDownSql)).resolves.toBeDefined();
    const asq3DeletionLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0011_local_pilot_asq3_report_deletion.up.sql'`,
    );
    expect(asq3DeletionLedger.rowCount).toBe(1);
    await expect(client.query(structuredDocumentDownSql)).resolves.toBeDefined();
    const structuredDocumentLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0010_local_pilot_structured_document_kinds.up.sql'`,
    );
    expect(structuredDocumentLedger.rowCount).toBe(1);
    await expect(client.query(guidedWorkflowDownSql)).resolves.toBeDefined();
    const guidedWorkflowLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0009_local_pilot_asq3_guided_workflow.up.sql'`,
    );
    expect(guidedWorkflowLedger.rowCount).toBe(1);
    await expect(client.query(asq3DownSql)).resolves.toBeDefined();
    const asq3Ledger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0008_local_pilot_asq3_reports.up.sql'`,
    );
    expect(asq3Ledger.rowCount).toBe(1);
    await expect(client.query(rowLockDownSql)).resolves.toBeDefined();
    const rowLockLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0007_local_pilot_conversation_row_lock_privilege.up.sql'`,
    );
    expect(rowLockLedger.rowCount).toBe(1);
    await expect(client.query(lifecycleDownSql)).resolves.toBeDefined();
    const lifecycleLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0006_local_pilot_child_profile_lifecycle.up.sql'`,
    );
    expect(lifecycleLedger.rowCount).toBe(1);
    await expect(client.query(conversationDownSql)).resolves.toBeDefined();
    const conversationLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0005_local_pilot_conversations.up.sql'`,
    );
    expect(conversationLedger.rowCount).toBe(1);
    await expect(client.query(profileDownSql)).resolves.toBeDefined();
    const profileLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0004_local_pilot_child_profiles.up.sql'`,
    );
    expect(profileLedger.rowCount).toBe(1);
    await expect(client.query(purgeDownSql)).resolves.toBeDefined();
    const purgeLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0003_local_pilot_purge_restore.up.sql'`,
    );
    expect(purgeLedger.rowCount).toBe(1);
    await expect(client.query(downSql)).resolves.toBeDefined();
    const v1 = await client.query<{ v1_ok: boolean }>(
      `SELECT
         pg_catalog.to_regclass('local_pilot_deletion_requests') IS NULL
         AND pg_catalog.to_regprocedure(
               'pa_local_pilot_request_household_deletion(uuid)'
             ) IS NULL
         AND (
           SELECT count(*) = 14
           FROM pg_catalog.pg_class AS relation
           WHERE relation.relnamespace = current_schema()::pg_catalog.regnamespace
         )
         AND (
           SELECT count(*) = 4
           FROM pg_catalog.pg_proc AS routine
           WHERE routine.pronamespace = current_schema()::pg_catalog.regnamespace
         )
         AND (
           SELECT count(*) = 15
           FROM pg_catalog.pg_policy AS policy
           JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
           WHERE relation.relnamespace = current_schema()::pg_catalog.regnamespace
         ) AS v1_ok`,
    );
    expect(v1.rows).toEqual([{ v1_ok: true }]);
    const ledger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0002_local_pilot_deletion_stop_use.up.sql'`,
    );
    expect(ledger.rowCount).toBe(1);
  } finally {
    await client.end();
  }

  const pool = new Pool({ connectionString: migratorUrl, max: 1 });
  try {
    await expect(applyLocalPilotSqlMigrations(pool, coordinates)).resolves.toEqual([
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
    ]);
  } finally {
    await pool.end();
  }
}

async function removePristinePurgeExpansion(
  migratorUrl: string,
  purgeDownSql: string,
  profileDownSql: string,
  conversationDownSql: string,
  lifecycleDownSql: string,
  rowLockDownSql: string,
  asq3DownSql: string,
  guidedWorkflowDownSql: string,
  structuredDocumentDownSql: string,
  asq3DeletionDownSql: string,
  childResourcesDownSql: string,
  childResourceOwnerPrivilegesDownSql: string,
  healthExamDeletionDownSql: string,
  presentationFailureCodeDownSql: string,
  childGrowthJournalsDownSql: string,
  structuredDocumentLineageDownSql: string,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    await bindReviewedDeletionDownSession(client, coordinates);
    await removeLatestGrowthJournalMigrations(
      client,
      structuredDocumentLineageDownSql,
      childGrowthJournalsDownSql,
      presentationFailureCodeDownSql,
      healthExamDeletionDownSql,
    );
    await expect(client.query(childResourceOwnerPrivilegesDownSql)).resolves.toBeDefined();
    const childResourceOwnerPrivilegesLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0013_local_pilot_child_resource_owner_privileges.up.sql'`,
    );
    expect(childResourceOwnerPrivilegesLedger.rowCount).toBe(1);
    await expect(client.query(childResourcesDownSql)).resolves.toBeDefined();
    const childResourcesLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0012_local_pilot_child_toys_and_books.up.sql'`,
    );
    expect(childResourcesLedger.rowCount).toBe(1);
    await expect(client.query(asq3DeletionDownSql)).resolves.toBeDefined();
    const asq3DeletionLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0011_local_pilot_asq3_report_deletion.up.sql'`,
    );
    expect(asq3DeletionLedger.rowCount).toBe(1);
    await expect(client.query(structuredDocumentDownSql)).resolves.toBeDefined();
    const structuredDocumentLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0010_local_pilot_structured_document_kinds.up.sql'`,
    );
    expect(structuredDocumentLedger.rowCount).toBe(1);
    await expect(client.query(guidedWorkflowDownSql)).resolves.toBeDefined();
    const guidedWorkflowLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0009_local_pilot_asq3_guided_workflow.up.sql'`,
    );
    expect(guidedWorkflowLedger.rowCount).toBe(1);
    await expect(client.query(asq3DownSql)).resolves.toBeDefined();
    const asq3Ledger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0008_local_pilot_asq3_reports.up.sql'`,
    );
    expect(asq3Ledger.rowCount).toBe(1);
    await expect(client.query(rowLockDownSql)).resolves.toBeDefined();
    const rowLockLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0007_local_pilot_conversation_row_lock_privilege.up.sql'`,
    );
    expect(rowLockLedger.rowCount).toBe(1);
    await expect(client.query(lifecycleDownSql)).resolves.toBeDefined();
    const lifecycleLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0006_local_pilot_child_profile_lifecycle.up.sql'`,
    );
    expect(lifecycleLedger.rowCount).toBe(1);
    await expect(client.query(conversationDownSql)).resolves.toBeDefined();
    const conversationLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0005_local_pilot_conversations.up.sql'`,
    );
    expect(conversationLedger.rowCount).toBe(1);
    await expect(client.query(profileDownSql)).resolves.toBeDefined();
    const profileLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0004_local_pilot_child_profiles.up.sql'`,
    );
    expect(profileLedger.rowCount).toBe(1);
    await expect(client.query(purgeDownSql)).resolves.toBeDefined();
    const ledger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0003_local_pilot_purge_restore.up.sql'`,
    );
    expect(ledger.rowCount).toBe(1);
  } finally {
    await client.end();
  }
}

async function removeLatestGrowthJournalMigrations(
  client: Client,
  structuredDocumentLineageDownSql: string,
  childGrowthJournalsDownSql: string,
  presentationFailureCodeDownSql: string,
  healthExamDeletionDownSql: string,
): Promise<void> {
  await restorePreAccountTestFixture(client);
  await rollbackMemberGovernance(client);
  await rollbackGrowthAuthority(client);
  await rollbackReportAuthority(client);
  await rollbackMemberAuthority(client);
  const reviewWorkItemsDownSql = await readFile(
    new URL('../pilot-migrations/0018_local_pilot_review_work_items.down.sql', import.meta.url),
    'utf8',
  );
  for (const [sql, name] of [
    [reviewWorkItemsDownSql, '0018_local_pilot_review_work_items.up.sql'],
    [structuredDocumentLineageDownSql, '0017_local_pilot_structured_document_lineage.up.sql'],
    [childGrowthJournalsDownSql, '0016_local_pilot_child_growth_journals.up.sql'],
    [presentationFailureCodeDownSql, '0015_local_pilot_presentation_failure_code.up.sql'],
    [healthExamDeletionDownSql, '0014_local_pilot_health_exam_deletion.up.sql'],
  ] as const) {
    await expect(client.query(sql)).resolves.toBeDefined();
    const ledger = await client.query(`DELETE FROM schema_migrations WHERE name = $1`, [name]);
    expect(ledger.rowCount).toBe(1);
  }
}

async function bindReviewedDeletionDownSession(
  client: Client,
  coordinates: LocalPilotDatabaseCoordinates,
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
  const identity = await client.query<{ identity_ok: boolean }>(
    `SELECT
       pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($1)
       AND pg_catalog.current_schema() = $1
       AND pg_catalog.current_schemas(false)::text[] = ARRAY[$1]::text[]
       AND pg_catalog.current_setting('app.local_pilot_schema', true) = $1
       AND pg_catalog.current_setting('app.local_pilot_runtime_role', true) = $2
       AND pg_catalog.current_setting('app.local_pilot_issuer_role', true) = $3
       AND pg_catalog.current_setting('app.local_pilot_maintenance_role', true) = $4
       AND current_user = session_user
       AND pg_catalog.current_setting('role') = 'none'
       AND (
         SELECT namespace.nspowner = current_user::pg_catalog.regrole
         FROM pg_catalog.pg_namespace AS namespace
         WHERE namespace.nspname = $1
       )
       AND (
         SELECT database.datdba = current_user::pg_catalog.regrole
         FROM pg_catalog.pg_database AS database
         WHERE database.datname = pg_catalog.current_database()
       ) AS identity_ok`,
    [
      coordinates.schemaName,
      coordinates.runtimeRole,
      coordinates.issuerRole,
      coordinates.maintenanceRole,
    ],
  );
  expect(identity.rows).toEqual([{ identity_ok: true }]);
}

function credentialDatabaseUrl(
  connectionString: LocalLiveDatabaseUrl,
  databaseName: SafeSqlIdentifier,
  role: SafeSqlIdentifier,
  password: string,
  searchPath: SafeSqlIdentifier,
): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.username = role;
  url.password = password;
  url.searchParams.set('options', `-csearch_path=${searchPath}`);
  return url.toString();
}

function databaseUrlWithSearchPath(
  connectionString: LocalLiveDatabaseUrl,
  databaseName: SafeSqlIdentifier,
  searchPath: SafeSqlIdentifier,
): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.searchParams.set('options', `-csearch_path=${searchPath}`);
  return url.toString();
}

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function safeSqlIdentifier(value: string): SafeSqlIdentifier {
  if (!DATABASE_IDENTIFIER.test(value)) throw new Error('unsafe live test identifier');
  return value as SafeSqlIdentifier;
}

function validatedLocalLiveDatabaseUrl(value: string): LocalLiveDatabaseUrl {
  const url = new URL(value);
  if (
    value !== value.trim() ||
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    url.port !== '5432' ||
    url.pathname !== '/parenting' ||
    url.username !== 'parenting' ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(url.password) ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('local pilot deletion live test URL is unsafe');
  }
  return url.toString() as LocalLiveDatabaseUrl;
}
