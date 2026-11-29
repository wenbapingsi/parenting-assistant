import {
  rollbackMemberAuthority,
  rollbackGrowthAuthority,
  restorePreAccountTestFixture,
  rollbackMemberGovernance,
  rollbackReportAuthority,
} from './local-pilot-member-authority.test-support.js';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  applyLocalPilotSqlMigrations,
  type LocalPilotDatabaseCoordinates,
  LocalPilotPrincipalTransactionPort,
  PgIsolatedPrincipalTransactionPort,
  PgLocalPilotHouseholdDeletionRepository,
  PgLocalPilotMemberGovernanceRepository,
  provisionLocalPilotHousehold,
} from './index.js';
import {
  applyLocalPilotPurgeWatermark,
  LocalPilotPurgeAttestationError,
  LocalPilotPurgePersistenceError,
} from './local-pilot-purge.js';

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

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000041';
const HUSBAND_ID = '00000000-0000-7000-8000-000000000042';
const WIFE_ID = '00000000-0000-7000-8000-000000000043';
const DELETION_REQUEST_ID = '00000000-0000-7000-8000-000000000711';
const PURGE_REQUEST_ID = '00000000-0000-7000-8000-000000000712';
const RESTORE_DELETION_REQUEST_ID = '00000000-0000-7000-8000-000000000721';
const RESTORE_PURGE_REQUEST_ID = '00000000-0000-7000-8000-000000000722';
const TURN_ID = '00000000-0000-7000-8000-000000000731';
const ASQ_REPORT_ID = '00000000-0000-7000-8000-000000000732';
const FINGERPRINT = 'a'.repeat(64);
const REQUEST_FINGERPRINT = 'b'.repeat(64);

describe.skipIf(liveDatabaseUrl === undefined)(
  'exact local-pilot payload purge and restore on PostgreSQL 17',
  () => {
    it('purges stopped payload, preserves mismatch atomically, and re-clears exact replay', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('live URL disappeared');
      await withPilotDatabase(liveDatabaseUrl, 'normal', async (pilot) => {
        await provisionFixture(pilot);
        await seedPayload(pilot.migratorUrl, 1);
        await grantAdminFixture(pilot, true);
        expect(await observeState(pilot.migratorUrl)).toMatchObject({
          profile_count: 1,
          asq_report_count: 1,
          review_item_count: 1,
          review_read_count: 1,
          review_lease_count: 1,
          role_event_count: 2,
          account_count: 2,
        });

        const runtimePool = new Pool({ connectionString: pilot.runtimeUrl, max: 1 });
        let stoppedAt: string;
        try {
          const deletion = new PgLocalPilotHouseholdDeletionRepository(
            new LocalPilotPrincipalTransactionPort(
              new PgIsolatedPrincipalTransactionPort(runtimePool),
              pilot.coordinates,
            ),
          );
          const receipt = await deletion.requestHouseholdDeletion({
            principal: { householdId: HOUSEHOLD_ID, memberId: HUSBAND_ID },
            requestId: DELETION_REQUEST_ID,
          });
          stoppedAt = receipt.stoppedAt;
        } finally {
          await runtimePool.end();
        }
        const purgedAt = await databaseMillisecondNow(pilot.migratorUrl);

        const watermark = Object.freeze({
          purgeRequestId: PURGE_REQUEST_ID,
          householdId: HOUSEHOLD_ID,
          deletionRequestId: DELETION_REQUEST_ID,
          requestedByMemberId: HUSBAND_ID,
          stopUseEpoch: 1 as const,
          purgeEpoch: 1,
          watermarkSequence: 2 as const,
          stoppedAt,
          purgedAt,
        });
        const first = await applyThroughMaintenance(pilot, watermark);
        expect(first.status).toBe('active_payload_purged');
        expect(first.watermarkSequence).toBe(2);
        expect(await observeState(pilot.migratorUrl)).toMatchObject({
          household_status: 'deleted',
          account_count: 0,
          stop_use_epoch: '1',
          member_count: 2,
          revoked_count: 2,
          version_two_count: 2,
          deletion_count: 1,
          purge_count: 1,
          proof_count: 0,
          profile_count: 0,
          asq_report_count: 0,
          turn_count: 0,
          review_item_count: 0,
          review_read_count: 0,
          review_lease_count: 0,
          role_event_count: 0,
        });
        await expectImmutableTruncatesRejected(pilot.migratorUrl);

        await expectWrongAuthoritiesRejected(pilot, watermark);
        await seedPayload(pilot.migratorUrl, 2);
        const mismatchedStoppedAt = new Date(Date.parse(watermark.stoppedAt) - 1).toISOString();
        await expect(
          applyThroughMaintenance(pilot, { ...watermark, stoppedAt: mismatchedStoppedAt }),
        ).rejects.toEqual(new LocalPilotPurgePersistenceError());
        const afterConflict = await observeState(pilot.migratorUrl);
        expect(afterConflict).toMatchObject({
          proof_count: 1,
          profile_count: 1,
          asq_report_count: 1,
          turn_count: 1,
          purge_count: 1,
          review_item_count: 1,
          review_read_count: 1,
          review_lease_count: 1,
          role_event_count: 1,
        });
        expect(new Date(afterConflict.purged_at ?? 0).toISOString()).toBe(first.purgedAt);

        const replayed = await applyThroughMaintenance(pilot, watermark);
        expect(replayed).toEqual(first);
        expect(await observeState(pilot.migratorUrl)).toMatchObject({
          household_status: 'deleted',
          proof_count: 0,
          profile_count: 0,
          asq_report_count: 0,
          turn_count: 0,
          purge_count: 1,
          review_item_count: 0,
          review_read_count: 0,
          review_lease_count: 0,
          role_event_count: 0,
        });
        await expectPurgedDownRefused(pilot);
      });
    });

    it('replays stop-use only from the exact fixed active backup before purging', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('live URL disappeared');
      await withPilotDatabase(liveDatabaseUrl, 'restore', async (pilot) => {
        await provisionFixture(pilot);
        await seedPayload(pilot.migratorUrl, 1);
        await grantAdminFixture(pilot);
        // Restore an active snapshot that still contains a registered credential and a live browser cookie.
        const issuer = new Pool({ connectionString: pilot.issuerUrl, max: 1 });
        const runtime = new Pool({ connectionString: pilot.runtimeUrl, max: 1 });
        const claim = randomBytes(32).toString('hex');
        const session = randomBytes(32).toString('hex');
        const web = async (action: string, args: Record<string, unknown>) =>
          (
            await runtime.query<{ result: { accountId: string; memberId: string } | null }>(
              'SELECT pa_local_pilot_web_passkey($1, $2) AS result',
              [action, args],
            )
          ).rows[0]?.result;
        const recovery = randomBytes(32).toString('hex');
        const recoveredSession = randomBytes(32).toString('hex');
        const replacementCode = randomBytes(32).toString('hex');
        const reissuedCode = randomBytes(32).toString('hex');
        const recoveryAction = async (
          action: 'recover' | 'recovery' | 'replacement' | 'replaceRecovery',
          args: Record<string, unknown>,
        ) =>
          (
            await runtime.query<{ result: { accountId: string; generation?: number } | null }>(
              'SELECT pa_local_pilot_web_recovery($1,$2) AS result',
              [action, args],
            )
          ).rows[0]?.result;
        try {
          const review = new LocalPilotPrincipalTransactionPort(
            new PgIsolatedPrincipalTransactionPort(runtime),
            pilot.coordinates,
          );
          await review.withPrincipalTransaction(
            { householdId: HOUSEHOLD_ID, memberId: HUSBAND_ID },
            async (tx) => {
              const result = await tx.query<{ status: string }>(
                "SELECT pa_local_pilot_admin_conversation_review('list',$1,null,null)->>'status' AS status",
                [WIFE_ID],
              );
              expect(result.rows[0]?.status).toBe('ok');
            },
          );
          expect((await observeState(pilot.migratorUrl)).private_review_count).toBe(1);
          await issuer.query('SELECT pa_local_pilot_manage_account_claim($1,$2,$3,$4)', [
            HOUSEHOLD_ID,
            WIFE_ID,
            'issue',
            Buffer.from(claim, 'hex'),
          ]);
          const principal = await web('claim', { claim });
          expect(
            await web('register', {
              claim,
              accountId: principal?.accountId,
              credentialId: 'restored-id',
              publicKey: 'restored-key',
              counter: 0,
              recovery,
              session,
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            }),
          ).toMatchObject({ memberId: WIFE_ID });
          expect(await web('session', { session })).toMatchObject({ memberId: WIFE_ID });
          const rebind = {
            accountId: principal?.accountId,
            previousRecovery: recovery,
            credentialId: 'replacement-id',
            publicKey: 'replacement-key',
            counter: 0,
            recovery: replacementCode,
            session: recoveredSession,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            recoveryExpiresAt: new Date(Date.now() + 90_000).toISOString(),
          };
          expect(
            await recoveryAction('recover', {
              ...rebind,
              recoveryExpiresAt: new Date(0).toISOString(),
            }),
          ).toBeNull();
          expect(await recoveryAction('recover', rebind)).toMatchObject({
            accountId: principal?.accountId,
          });
          expect(await web('session', { session })).toBeNull();
          expect(await web('credential', { credentialId: 'restored-id' })).toBeNull();
          expect(await recoveryAction('recovery', { recovery })).toBeNull();
          expect(await web('session', { session: recoveredSession })).toMatchObject({
            accountId: principal?.accountId,
          });
          expect(await recoveryAction('recovery', { recovery: replacementCode })).toMatchObject({
            accountId: principal?.accountId,
          });
          const replacement = await recoveryAction('replacement', { session: recoveredSession });
          expect(replacement).toMatchObject({
            accountId: principal?.accountId,
            credentialId: rebind.credentialId,
          });
          const reissue = {
            session: recoveredSession,
            accountId: principal?.accountId,
            credentialId: rebind.credentialId,
            publicKey: rebind.publicKey,
            counter: 0,
            recoveryExpiresAt: rebind.recoveryExpiresAt,
            generation: replacement?.generation,
            previousCounter: 0,
            recovery: reissuedCode,
          };
          expect(
            await recoveryAction('replaceRecovery', { ...reissue, publicKey: 'wrong-key' }),
          ).toBeNull();
          expect(await recoveryAction('replaceRecovery', reissue)).toMatchObject({
            accountId: principal?.accountId,
          });
          // At counter zero, a valid old assertion must still lose to a completed replacement.
          expect(
            await recoveryAction('replaceRecovery', {
              ...reissue,
              recovery: randomBytes(32).toString('hex'),
            }),
          ).toBeNull();
          expect(await recoveryAction('recovery', { recovery: replacementCode })).toBeNull();
          expect(await recoveryAction('recovery', { recovery: reissuedCode })).toMatchObject({
            accountId: principal?.accountId,
          });
          expect(await web('session', { session: recoveredSession })).toMatchObject({
            accountId: principal?.accountId,
          });
          const stoppedAt = await databaseMillisecondNow(pilot.migratorUrl);
          const purgedAt = await databaseMillisecondNow(pilot.migratorUrl);
          const watermark = Object.freeze({
            purgeRequestId: RESTORE_PURGE_REQUEST_ID,
            householdId: HOUSEHOLD_ID,
            deletionRequestId: RESTORE_DELETION_REQUEST_ID,
            requestedByMemberId: HUSBAND_ID,
            stopUseEpoch: 1 as const,
            purgeEpoch: 1,
            watermarkSequence: 2 as const,
            stoppedAt,
            purgedAt,
          });

          await expectRawWrongActorRejected(pilot, watermark);
          expect(await observeState(pilot.migratorUrl)).toMatchObject({
            household_status: 'active',
            stop_use_epoch: '0',
            deletion_count: 0,
            purge_count: 0,
            proof_count: 1,
            turn_count: 1,
          });

          const purged = await applyThroughMaintenance(pilot, watermark);
          expect(purged).toMatchObject({
            purgeRequestId: RESTORE_PURGE_REQUEST_ID,
            deletionRequestId: RESTORE_DELETION_REQUEST_ID,
            status: 'active_payload_purged',
            watermarkSequence: 2,
          });
          const final = await observeState(pilot.migratorUrl);
          expect(final).toMatchObject({
            household_status: 'deleted',
            stop_use_epoch: '1',
            member_count: 2,
            revoked_count: 2,
            version_two_count: 2,
            deletion_count: 1,
            purge_count: 1,
            proof_count: 0,
            turn_count: 0,
            deletion_request_id: RESTORE_DELETION_REQUEST_ID,
            purge_request_id: RESTORE_PURGE_REQUEST_ID,
            role_event_count: 0,
            private_review_count: 0,
            purge_epoch: '1',
            watermark_sequence: '2',
          });
          expect(final.account_count).toBe(0);
          expect(await web('credential', { credentialId: 'restored-id' })).toBeNull();
          expect(await web('session', { session })).toBeNull();
          expect(await web('session', { session: recoveredSession })).toBeNull();
          expect(await web('credential', { credentialId: 'replacement-id' })).toBeNull();
          expect(await recoveryAction('recovery', { recovery: reissuedCode })).toBeNull();
        } finally {
          await Promise.all([issuer.end(), runtime.end()]);
        }
      });
    });

    it('upgrades an already purged 0022 household and replays its original receipt without new accounts', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('live URL disappeared');
      await withPilotDatabase(liveDatabaseUrl, 'oldreceipt', async (pilot) => {
        await provisionFixture(pilot);
        const owner = new Client({ connectionString: pilot.migratorUrl });
        await owner.connect();
        try {
          await bindDownSession(owner, pilot.coordinates);
          await restorePreAccountTestFixture(owner);
        } finally {
          await owner.end();
        }
        const stoppedAt = await databaseMillisecondNow(pilot.migratorUrl);
        const purgedAt = await databaseMillisecondNow(pilot.migratorUrl);
        const watermark = {
          purgeRequestId: PURGE_REQUEST_ID,
          householdId: HOUSEHOLD_ID,
          deletionRequestId: DELETION_REQUEST_ID,
          requestedByMemberId: HUSBAND_ID,
          stopUseEpoch: 1,
          purgeEpoch: 1,
          watermarkSequence: 2,
          stoppedAt,
          purgedAt,
        } as const;
        // Generate the receipt with the actual 0022 procedure before upgrading this database.
        const maintenance = new Client({ connectionString: pilot.maintenanceUrl });
        await maintenance.connect();
        try {
          const original = await maintenance.query<{
            result_status: string;
            result_purge_request_id: string;
          }>('SELECT * FROM pa_local_pilot_apply_purge_watermark($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
            PURGE_REQUEST_ID,
            HOUSEHOLD_ID,
            DELETION_REQUEST_ID,
            HUSBAND_ID,
            1,
            1,
            2,
            stoppedAt,
            purgedAt,
          ]);
          expect(original.rows).toMatchObject([
            { result_status: 'active_payload_purged', result_purge_request_id: PURGE_REQUEST_ID },
          ]);
        } finally {
          await maintenance.end();
        }
        const migrationPool = new Pool({ connectionString: pilot.migratorUrl, max: 1 });
        try {
          await expect(
            applyLocalPilotSqlMigrations(migrationPool, pilot.coordinates),
          ).resolves.toEqual([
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
        const upgraded = await observeState(pilot.migratorUrl);
        expect(upgraded).toMatchObject({
          household_status: 'deleted',
          revoked_count: 2,
          account_count: 0,
          purge_count: 1,
        });
        await expect(applyThroughMaintenance(pilot, watermark)).resolves.toMatchObject({
          ...watermark,
          status: 'active_payload_purged',
        });
        expect(await observeState(pilot.migratorUrl)).toEqual(upgraded);
      });
    });

    it('rejects a receipt-shaped no-op routine body before payload mutation', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('live URL disappeared');
      await withPilotDatabase(liveDatabaseUrl, 'body_drift', async (pilot) => {
        await provisionFixture(pilot);
        await seedPayload(pilot.migratorUrl, 1);
        const stoppedAt = await databaseMillisecondNow(pilot.migratorUrl);
        const purgedAt = await databaseMillisecondNow(pilot.migratorUrl);
        await replacePurgeRoutineWithReceiptShapedNoop(pilot);

        await expect(
          applyThroughMaintenance(
            pilot,
            Object.freeze({
              purgeRequestId: PURGE_REQUEST_ID,
              householdId: HOUSEHOLD_ID,
              deletionRequestId: DELETION_REQUEST_ID,
              requestedByMemberId: HUSBAND_ID,
              stopUseEpoch: 1 as const,
              purgeEpoch: 1,
              watermarkSequence: 2 as const,
              stoppedAt,
              purgedAt,
            }),
          ),
        ).rejects.toEqual(new LocalPilotPurgeAttestationError());

        expect(await observeState(pilot.migratorUrl)).toMatchObject({
          household_status: 'active',
          stop_use_epoch: '0',
          deletion_count: 0,
          purge_count: 0,
          proof_count: 1,
          turn_count: 1,
        });
      });
    });

    it('rejects purge policy and immutable-trigger drift before payload mutation', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('live URL disappeared');
      await withPilotDatabase(liveDatabaseUrl, 'catalog_drift', async (pilot) => {
        await provisionFixture(pilot);
        await seedPayload(pilot.migratorUrl, 1);
        const stoppedAt = await databaseMillisecondNow(pilot.migratorUrl);
        const purgedAt = await databaseMillisecondNow(pilot.migratorUrl);
        const watermark = Object.freeze({
          purgeRequestId: PURGE_REQUEST_ID,
          householdId: HOUSEHOLD_ID,
          deletionRequestId: DELETION_REQUEST_ID,
          requestedByMemberId: HUSBAND_ID,
          stopUseEpoch: 1 as const,
          purgeEpoch: 1,
          watermarkSequence: 2 as const,
          stoppedAt,
          purgedAt,
        });
        const migrator = new Client({ connectionString: pilot.migratorUrl });
        await migrator.connect();
        try {
          const policy = await migrator.query<{ using_expression: string }>(
            `SELECT pg_catalog.pg_get_expr(policy.polqual, policy.polrelid)
                    AS using_expression
             FROM pg_catalog.pg_policy AS policy
             JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
             WHERE relation.relnamespace = $1::pg_catalog.regnamespace
               AND policy.polname = 'local_pilot_turns_purge_function_delete'`,
            [pilot.coordinates.schemaName],
          );
          const usingExpression = policy.rows[0]?.using_expression;
          if (policy.rows.length !== 1 || typeof usingExpression !== 'string') {
            throw new Error('purge policy disappeared');
          }
          await migrator.query(
            `ALTER POLICY local_pilot_turns_purge_function_delete
             ON local_pilot_turns USING (false)`,
          );
          await expect(applyThroughMaintenance(pilot, watermark)).rejects.toEqual(
            new LocalPilotPurgeAttestationError(),
          );
          await migrator.query(
            `ALTER POLICY local_pilot_turns_purge_function_delete
             ON local_pilot_turns USING (${usingExpression})`,
          );

          await migrator.query(
            `ALTER TABLE local_pilot_purge_receipts
             DISABLE TRIGGER local_pilot_purge_receipts_immutable`,
          );
          await expect(applyThroughMaintenance(pilot, watermark)).rejects.toEqual(
            new LocalPilotPurgeAttestationError(),
          );
          await migrator.query(
            `ALTER TABLE local_pilot_purge_receipts
             ENABLE TRIGGER local_pilot_purge_receipts_immutable`,
          );
        } finally {
          await migrator.end();
        }

        expect(await observeState(pilot.migratorUrl)).toMatchObject({
          household_status: 'active',
          stop_use_epoch: '0',
          deletion_count: 0,
          purge_count: 0,
          proof_count: 1,
          turn_count: 1,
        });
      });
    });

    it('allows pristine 0003 down but removes no payload or authority evidence', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('live URL disappeared');
      await withPilotDatabase(liveDatabaseUrl, 'down', async (pilot) => {
        const [
          sql,
          profileSql,
          conversationSql,
          lifecycleSql,
          rowLockSql,
          asq3Sql,
          guidedWorkflowSql,
          structuredDocumentSql,
          asq3DeletionSql,
          childResourcesSql,
          childResourceOwnerPrivilegesSql,
          healthExamDeletionSql,
          presentationFailureCodeSql,
          childGrowthJournalsSql,
          structuredDocumentLineageSql,
          reviewWorkItemsSql,
        ] = await Promise.all([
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
          readFile(
            new URL(
              '../pilot-migrations/0018_local_pilot_review_work_items.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
        ]);
        const client = new Client({ connectionString: pilot.migratorUrl });
        await client.connect();
        try {
          await bindDownSession(client, pilot.coordinates);
          await restorePreAccountTestFixture(client);
          await rollbackMemberGovernance(client);
          await rollbackGrowthAuthority(client);
          await rollbackReportAuthority(client);
          await rollbackMemberAuthority(client);
          await expect(client.query(reviewWorkItemsSql)).resolves.toBeDefined();
          const reviewWorkItemsLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0018_local_pilot_review_work_items.up.sql'`,
          );
          expect(reviewWorkItemsLedger.rowCount).toBe(1);
          await expect(client.query(structuredDocumentLineageSql)).resolves.toBeDefined();
          const structuredDocumentLineageLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0017_local_pilot_structured_document_lineage.up.sql'`,
          );
          expect(structuredDocumentLineageLedger.rowCount).toBe(1);
          await expect(client.query(childGrowthJournalsSql)).resolves.toBeDefined();
          const childGrowthJournalsLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0016_local_pilot_child_growth_journals.up.sql'`,
          );
          expect(childGrowthJournalsLedger.rowCount).toBe(1);
          await expect(client.query(presentationFailureCodeSql)).resolves.toBeDefined();
          const presentationFailureCodeLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0015_local_pilot_presentation_failure_code.up.sql'`,
          );
          expect(presentationFailureCodeLedger.rowCount).toBe(1);
          await expect(client.query(healthExamDeletionSql)).resolves.toBeDefined();
          const healthExamDeletionLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0014_local_pilot_health_exam_deletion.up.sql'`,
          );
          expect(healthExamDeletionLedger.rowCount).toBe(1);
          await expect(client.query(childResourceOwnerPrivilegesSql)).resolves.toBeDefined();
          const childResourceOwnerPrivilegesLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0013_local_pilot_child_resource_owner_privileges.up.sql'`,
          );
          expect(childResourceOwnerPrivilegesLedger.rowCount).toBe(1);
          await expect(client.query(childResourcesSql)).resolves.toBeDefined();
          const childResourcesLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0012_local_pilot_child_toys_and_books.up.sql'`,
          );
          expect(childResourcesLedger.rowCount).toBe(1);
          await expect(client.query(asq3DeletionSql)).resolves.toBeDefined();
          const asq3DeletionLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0011_local_pilot_asq3_report_deletion.up.sql'`,
          );
          expect(asq3DeletionLedger.rowCount).toBe(1);
          await expect(client.query(structuredDocumentSql)).resolves.toBeDefined();
          const structuredDocumentLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0010_local_pilot_structured_document_kinds.up.sql'`,
          );
          expect(structuredDocumentLedger.rowCount).toBe(1);
          await expect(client.query(guidedWorkflowSql)).resolves.toBeDefined();
          const guidedWorkflowLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0009_local_pilot_asq3_guided_workflow.up.sql'`,
          );
          expect(guidedWorkflowLedger.rowCount).toBe(1);
          await expect(client.query(asq3Sql)).resolves.toBeDefined();
          const asq3Ledger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0008_local_pilot_asq3_reports.up.sql'`,
          );
          expect(asq3Ledger.rowCount).toBe(1);
          await expect(client.query(rowLockSql)).resolves.toBeDefined();
          const rowLockLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0007_local_pilot_conversation_row_lock_privilege.up.sql'`,
          );
          expect(rowLockLedger.rowCount).toBe(1);
          await expect(client.query(lifecycleSql)).resolves.toBeDefined();
          const lifecycleLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0006_local_pilot_child_profile_lifecycle.up.sql'`,
          );
          expect(lifecycleLedger.rowCount).toBe(1);
          await expect(client.query(conversationSql)).resolves.toBeDefined();
          const conversationLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0005_local_pilot_conversations.up.sql'`,
          );
          expect(conversationLedger.rowCount).toBe(1);
          await expect(client.query(profileSql)).resolves.toBeDefined();
          const profileLedger = await client.query(
            `DELETE FROM schema_migrations
             WHERE name = '0004_local_pilot_child_profiles.up.sql'`,
          );
          expect(profileLedger.rowCount).toBe(1);
          await expect(client.query(sql)).resolves.toBeDefined();
          const removed = await client.query<{ removed: boolean }>(
            `SELECT
               pg_catalog.to_regclass('local_pilot_purge_receipts') IS NULL
               AND pg_catalog.to_regprocedure(
                     'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'
                   ) IS NULL AS removed`,
          );
          expect(removed.rows).toEqual([{ removed: true }]);
        } finally {
          await client.end();
        }
      });
    });
  },
);

type PilotHarness = Readonly<{
  coordinates: LocalPilotDatabaseCoordinates;
  databaseName: SafeSqlIdentifier;
  issuerUrl: string;
  maintenanceRole: SafeSqlIdentifier;
  maintenanceUrl: string;
  migratorRole: SafeSqlIdentifier;
  migratorUrl: string;
  runtimeRole: SafeSqlIdentifier;
  runtimeUrl: string;
}>;

async function withPilotDatabase(
  administratorUrl: LocalLiveDatabaseUrl,
  label: string,
  operation: (pilot: PilotHarness) => Promise<void>,
): Promise<void> {
  const suffix = randomBytes(6).toString('hex');
  const databaseName = safeSqlIdentifier(`pa_purge_${label}_${suffix}`);
  const schemaName = safeSqlIdentifier(`purge_${label}_${suffix}`);
  const migratorRole = safeSqlIdentifier(`purge_migrator_${suffix}`);
  const issuerRole = safeSqlIdentifier(`purge_issuer_${suffix}`);
  const maintenanceRole = safeSqlIdentifier(`purge_maintenance_${suffix}`);
  const runtimeRole = safeSqlIdentifier(`purge_runtime_${suffix}`);
  const migratorPassword = `m_${randomBytes(18).toString('hex')}`;
  const issuerPassword = `i_${randomBytes(18).toString('hex')}`;
  const maintenancePassword = `x_${randomBytes(18).toString('hex')}`;
  const runtimePassword = `r_${randomBytes(18).toString('hex')}`;
  const coordinates = Object.freeze({
    issuerRole,
    maintenanceRole,
    runtimeRole,
    schemaName,
  }) satisfies LocalPilotDatabaseCoordinates;
  const admin = new Client({ connectionString: administratorUrl });
  let connected = false;
  let databaseCreated = false;
  const createdRoles: SafeSqlIdentifier[] = [];
  try {
    await admin.connect();
    connected = true;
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
      createdRoles.push(role);
    }
    await admin.query(`CREATE DATABASE ${databaseName} OWNER ${migratorRole}`);
    databaseCreated = true;
    await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${databaseName} FROM PUBLIC`);
    await admin.query(
      `GRANT CONNECT ON DATABASE ${databaseName}
       TO ${migratorRole}, ${issuerRole}, ${maintenanceRole}, ${runtimeRole}`,
    );

    const migratorUrl = credentialDatabaseUrl(
      administratorUrl,
      databaseName,
      migratorRole,
      migratorPassword,
      schemaName,
    );
    const issuerUrl = credentialDatabaseUrl(
      administratorUrl,
      databaseName,
      issuerRole,
      issuerPassword,
      schemaName,
    );
    const maintenanceUrl = credentialDatabaseUrl(
      administratorUrl,
      databaseName,
      maintenanceRole,
      maintenancePassword,
      schemaName,
    );
    const runtimeUrl = credentialDatabaseUrl(
      administratorUrl,
      databaseName,
      runtimeRole,
      runtimePassword,
      schemaName,
    );
    const bootstrap = new Client({
      connectionString: credentialDatabaseUrl(
        administratorUrl,
        databaseName,
        migratorRole,
        migratorPassword,
        safeSqlIdentifier('pg_catalog'),
      ),
    });
    await bootstrap.connect();
    try {
      await bootstrap.query(`CREATE SCHEMA ${schemaName} AUTHORIZATION ${migratorRole}`);
      await bootstrap.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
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
    await operation({
      coordinates,
      databaseName,
      issuerUrl,
      maintenanceRole,
      maintenanceUrl,
      migratorRole,
      migratorUrl,
      runtimeRole,
      runtimeUrl,
    });
  } finally {
    if (connected) {
      try {
        // pg-pool can resolve end() while an idle client's socket is still closing.
        // A normal DROP waits for disconnects and surfaces any leaked connection.
        if (databaseCreated) await admin.query(`DROP DATABASE ${databaseName}`);
        for (const role of createdRoles.toReversed()) await admin.query(`DROP ROLE ${role}`);
      } finally {
        await admin.end();
      }
    }
  }
}

async function provisionFixture(pilot: PilotHarness): Promise<void> {
  const pool = new Pool({ connectionString: pilot.migratorUrl, max: 1 });
  try {
    await provisionLocalPilotHousehold(pool, pilot.coordinates, {
      householdId: HOUSEHOLD_ID,
      husbandMemberId: HUSBAND_ID,
      wifeMemberId: WIFE_ID,
    });
  } finally {
    await pool.end();
  }
}

async function applyThroughMaintenance(
  pilot: PilotHarness,
  watermark: Parameters<typeof applyLocalPilotPurgeWatermark>[2],
) {
  const pool = new Pool({ connectionString: pilot.maintenanceUrl, max: 1 });
  try {
    return await applyLocalPilotPurgeWatermark(
      pool,
      {
        issuerRole: pilot.coordinates.issuerRole,
        maintenanceRole: pilot.maintenanceRole,
        runtimeRole: pilot.coordinates.runtimeRole,
        schemaName: pilot.coordinates.schemaName,
      },
      watermark,
    );
  } finally {
    await pool.end();
  }
}

async function replacePurgeRoutineWithReceiptShapedNoop(pilot: PilotHarness): Promise<void> {
  const client = new Client({ connectionString: pilot.migratorUrl });
  await client.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `GRANT EXECUTE ON FUNCTION ${pilot.coordinates.schemaName}.pa_local_pilot_apply_purge_watermark(
         uuid, uuid, uuid, uuid, bigint, bigint, bigint, timestamptz, timestamptz
       ) TO ${pilot.migratorRole}`,
    );
    await client.query(
      `CREATE OR REPLACE FUNCTION ${pilot.coordinates.schemaName}.pa_local_pilot_apply_purge_watermark(
         p_purge_request_id uuid,
         p_household_id uuid,
         p_deletion_request_id uuid,
         p_requested_by_member_id uuid,
         p_stop_use_epoch bigint,
         p_purge_epoch bigint,
         p_watermark_sequence bigint,
         p_stopped_at timestamptz,
         p_purged_at timestamptz
       )
       RETURNS TABLE (
         result_purge_request_id uuid,
         result_household_id uuid,
         result_deletion_request_id uuid,
         result_requested_by_member_id uuid,
         result_stop_use_epoch bigint,
         result_purge_epoch bigint,
         result_watermark_sequence bigint,
         result_status text,
         result_stopped_at timestamptz,
         result_purged_at timestamptz
       )
       LANGUAGE plpgsql
       VOLATILE
       STRICT
       PARALLEL UNSAFE
       SECURITY DEFINER
       SET search_path = pg_catalog
       AS $function$
       BEGIN
         RETURN QUERY SELECT
           p_purge_request_id,
           p_household_id,
           p_deletion_request_id,
           p_requested_by_member_id,
           p_stop_use_epoch,
           p_purge_epoch,
           p_watermark_sequence,
           'active_payload_purged'::text,
           p_stopped_at,
           p_purged_at;
       END;
       $function$`,
    );
    await client.query(
      `REVOKE ALL ON FUNCTION ${pilot.coordinates.schemaName}.pa_local_pilot_apply_purge_watermark(
         uuid, uuid, uuid, uuid, bigint, bigint, bigint, timestamptz, timestamptz
       ) FROM ${pilot.migratorRole}`,
    );
    await client.query('COMMIT');
    transactionOpen = false;
  } finally {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    await client.end();
  }
}

async function grantAdminFixture(pilot: PilotHarness, restoreInitialRoles = false): Promise<void> {
  const pool = new Pool({ connectionString: pilot.runtimeUrl });
  try {
    const repository = new PgLocalPilotMemberGovernanceRepository(
      new LocalPilotPrincipalTransactionPort(
        new PgIsolatedPrincipalTransactionPort(pool),
        pilot.coordinates,
      ),
    );
    const principal = { householdId: HOUSEHOLD_ID, memberId: HUSBAND_ID };
    const signal = new AbortController().signal;
    expect((await repository.read(principal, null, signal)).revision).toBe(0);
    await expect(
      repository.apply(principal, 'remove_admin', HUSBAND_ID, 0, signal),
    ).rejects.toMatchObject({ reason: 'denied' });
    await expect(repository.apply(principal, 'grant_admin', WIFE_ID, 0, signal)).resolves.toBe(1);
    if (restoreInitialRoles) {
      // The normal-path fixture subsequently checks 0019 down against its original role mapping.
      await expect(repository.apply(principal, 'remove_admin', WIFE_ID, 1, signal)).resolves.toBe(
        2,
      );
    }
  } finally {
    await pool.end();
  }
}

async function seedPayload(migratorUrl: string, memberVersion: 1 | 2): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `LOCK TABLE local_pilot_login_proofs, local_pilot_conversations, local_pilot_turns,
         local_pilot_child_profile_revisions, local_pilot_asq3_reports,
         local_pilot_review_work_items, local_pilot_review_work_item_reads,
         local_pilot_review_reconcile_leases
       IN ACCESS EXCLUSIVE MODE`,
    );
    if (memberVersion === 2) {
      // Reintroduce a synthetic audit row to model restored residual data on exact replay.
      await client.query('ALTER TABLE local_pilot_member_role_events NO FORCE ROW LEVEL SECURITY');
      await client.query(
        `INSERT INTO local_pilot_member_role_events(household_id,revision,actor_member_id,target_member_id,action)
        VALUES ($1,1,$2,$3,'grant_admin')`,
        [HOUSEHOLD_ID, HUSBAND_ID, WIFE_ID],
      );
      await client.query('ALTER TABLE local_pilot_member_role_events FORCE ROW LEVEL SECURITY');
    }
    await client.query('ALTER TABLE local_pilot_login_proofs NO FORCE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE local_pilot_conversations NO FORCE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY');
    await client.query(
      'ALTER TABLE local_pilot_child_profile_revisions NO FORCE ROW LEVEL SECURITY',
    );
    await client.query('ALTER TABLE local_pilot_asq3_reports NO FORCE ROW LEVEL SECURITY');
    for (const table of [
      'local_pilot_review_work_items',
      'local_pilot_review_work_item_reads',
      'local_pilot_review_reconcile_leases',
    ]) {
      await client.query(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
      await client.query(`GRANT INSERT ON TABLE ${table} TO CURRENT_USER`);
    }
    await client.query(
      `INSERT INTO local_pilot_review_work_items
         (household_id, item_id, subject_kind, subject_id, subject_version,
          action, required_role, status)
       VALUES ($1, $2, 'asq3_report', $3, 1, 'review_asq3_report', 'family_steward', 'open')`,
      [HOUSEHOLD_ID, ASQ_REPORT_ID, ASQ_REPORT_ID],
    );
    await client.query(
      `INSERT INTO local_pilot_review_work_item_reads (household_id, item_id, member_id)
       VALUES ($1, $2, $3)`,
      [HOUSEHOLD_ID, ASQ_REPORT_ID, HUSBAND_ID],
    );
    await client.query(
      `INSERT INTO local_pilot_review_reconcile_leases (household_id, generation) VALUES ($1, 1)`,
      [HOUSEHOLD_ID],
    );
    for (const table of [
      'local_pilot_review_work_items',
      'local_pilot_review_work_item_reads',
      'local_pilot_review_reconcile_leases',
    ]) {
      await client.query(`REVOKE INSERT ON TABLE ${table} FROM CURRENT_USER`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    await client.query(
      `INSERT INTO local_pilot_login_proofs
         (jti_fingerprint, household_id, member_id, member_version, purpose,
          audience, issued_at, not_before, expires_at, consumed_at)
       VALUES
         ($1, $2, $3, $4, 'local_pilot_login', 'https://127.0.0.1:3443',
          clock_timestamp() - interval '2 seconds',
          clock_timestamp() - interval '2 seconds',
          clock_timestamp() + interval '5 minutes', NULL)`,
      [FINGERPRINT, HOUSEHOLD_ID, HUSBAND_ID, memberVersion],
    );
    await client.query(
      `INSERT INTO local_pilot_conversations
         (id, household_id, member_id, provider_id, provider_configuration_id, model)
       VALUES ($1, $2, $3, 'legacy', NULL, 'legacy')`,
      [TURN_ID, HOUSEHOLD_ID, HUSBAND_ID],
    );
    await client.query(
      `INSERT INTO local_pilot_turns
         (id, household_id, member_id, visibility, request_fingerprint,
          request_ciphertext, reply_ciphertext, conversation_id, reply_source)
       VALUES ($1, $2, $3, 'member_private', $4, $5, $6, $1, 'legacy')`,
      [
        TURN_ID,
        HOUSEHOLD_ID,
        HUSBAND_ID,
        REQUEST_FINGERPRINT,
        Buffer.from('fixed-public-synthetic-request'),
        Buffer.from('fixed-public-synthetic-reply'),
      ],
    );
    await client.query(
      `INSERT INTO local_pilot_child_profile_revisions
         (household_id, version, status, profile_ciphertext, created_by_member_id)
       VALUES ($1, $2, 'draft', $3, $4)`,
      [
        HOUSEHOLD_ID,
        memberVersion,
        Buffer.concat([
          Buffer.from('PAF2', 'ascii'),
          Buffer.from([3]),
          Buffer.from('key', 'ascii'),
          Buffer.alloc(12, memberVersion),
          Buffer.alloc(16, memberVersion),
        ]),
        HUSBAND_ID,
      ],
    );
    const sourceCiphertext = Buffer.alloc(43, 0x41);
    sourceCiphertext.write('PASQ1', 0, 'ascii');
    sourceCiphertext[5] = 1;
    await client.query(
      `INSERT INTO local_pilot_asq3_reports
         (household_id, id, lineage_root_id, corrects_id, revision_number, is_current,
          version, status, report_ciphertext,
          source_media_type, source_byte_size, source_fingerprint,
          source_ciphertext, created_by_member_id)
       VALUES ($1, $2, $2, NULL, 1, false, 1, 'draft', $3, 'image/png', 8, $4, $5, $6)`,
      [
        HOUSEHOLD_ID,
        ASQ_REPORT_ID,
        Buffer.from('fixed-public-synthetic-asq3-report'),
        'c'.repeat(64),
        sourceCiphertext,
        HUSBAND_ID,
      ],
    );
    await client.query('ALTER TABLE local_pilot_login_proofs FORCE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE local_pilot_conversations FORCE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE local_pilot_child_profile_revisions FORCE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE local_pilot_asq3_reports FORCE ROW LEVEL SECURITY');
    await client.query('COMMIT');
    transactionOpen = false;
  } finally {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    await client.end();
  }
}

type StateRow = Readonly<{
  household_status: string | null;
  stop_use_epoch: string | null;
  member_count: number;
  revoked_count: number;
  version_two_count: number;
  deletion_count: number;
  purge_count: number;
  proof_count: number;
  profile_count: number;
  asq_report_count: number;
  review_item_count: number;
  review_read_count: number;
  review_lease_count: number;
  role_event_count: number;
  private_review_count: number;
  account_count: number;
  turn_count: number;
  deletion_request_id: string | null;
  purge_request_id: string | null;
  purge_epoch: string | null;
  watermark_sequence: string | null;
  purged_at: Date | null;
}>;

async function observeState(
  migratorUrl: string,
  profilesExpected = true,
  asqReportsExpected = true,
): Promise<StateRow> {
  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `LOCK TABLE local_pilot_households, local_pilot_members,
         local_pilot_login_proofs, local_pilot_turns,
         local_pilot_deletion_requests, local_pilot_purge_receipts
         ${profilesExpected ? ', local_pilot_child_profile_revisions' : ''}
         ${asqReportsExpected ? ', local_pilot_asq3_reports' : ''}
         ${profilesExpected ? ', local_pilot_review_work_items, local_pilot_review_work_item_reads, local_pilot_review_reconcile_leases' : ''}
       IN ACCESS EXCLUSIVE MODE`,
    );
    for (const relation of [
      'local_pilot_households',
      'local_pilot_members',
      'local_pilot_login_proofs',
      'local_pilot_turns',
      'local_pilot_deletion_requests',
      'local_pilot_purge_receipts',
      ...(profilesExpected ? ['local_pilot_child_profile_revisions'] : []),
      ...(profilesExpected
        ? [
            'local_pilot_review_work_items',
            'local_pilot_review_work_item_reads',
            'local_pilot_review_reconcile_leases',
            'local_pilot_private_review_audit',
            'local_pilot_member_role_events',
            'local_pilot_accounts',
          ]
        : []),
      ...(asqReportsExpected ? ['local_pilot_asq3_reports'] : []),
    ]) {
      await client.query(`ALTER TABLE ${relation} NO FORCE ROW LEVEL SECURITY`);
    }
    const state = await client.query<StateRow>(
      `SELECT
         (SELECT household.status FROM local_pilot_households AS household) AS household_status,
         (SELECT household.stop_use_epoch::text
          FROM local_pilot_households AS household) AS stop_use_epoch,
         (SELECT count(*)::integer FROM local_pilot_members) AS member_count,
         (SELECT count(*)::integer FROM local_pilot_members WHERE status = 'revoked')
           AS revoked_count,
         (SELECT count(*)::integer FROM local_pilot_members WHERE version = 2)
           AS version_two_count,
         (SELECT count(*)::integer FROM local_pilot_deletion_requests) AS deletion_count,
         (SELECT count(*)::integer FROM local_pilot_purge_receipts) AS purge_count,
         (SELECT count(*)::integer FROM local_pilot_login_proofs) AS proof_count,
         ${
           profilesExpected
             ? '(SELECT count(*)::integer FROM local_pilot_child_profile_revisions)'
             : '0::integer'
         } AS profile_count,
         ${
           asqReportsExpected
             ? '(SELECT count(*)::integer FROM local_pilot_asq3_reports)'
             : '0::integer'
         } AS asq_report_count,
         ${profilesExpected ? '(SELECT count(*)::integer FROM local_pilot_review_work_items)' : '0::integer'} AS review_item_count,
         ${profilesExpected ? '(SELECT count(*)::integer FROM local_pilot_review_work_item_reads)' : '0::integer'} AS review_read_count,
         ${profilesExpected ? '(SELECT count(*)::integer FROM local_pilot_review_reconcile_leases)' : '0::integer'} AS review_lease_count,
         ${profilesExpected ? '(SELECT count(*)::integer FROM local_pilot_private_review_audit)' : '0::integer'} AS private_review_count,
         ${profilesExpected ? '(SELECT count(*)::integer FROM local_pilot_member_role_events)' : '0::integer'} AS role_event_count,
         ${profilesExpected ? '(SELECT count(*)::integer FROM local_pilot_accounts)' : '0::integer'} AS account_count,
         (SELECT count(*)::integer FROM local_pilot_turns) AS turn_count,
         (SELECT request_id::text FROM local_pilot_deletion_requests) AS deletion_request_id,
         (SELECT purge_request_id::text FROM local_pilot_purge_receipts) AS purge_request_id,
         (SELECT purge_epoch::text FROM local_pilot_purge_receipts) AS purge_epoch,
         (SELECT watermark_sequence::text FROM local_pilot_purge_receipts)
           AS watermark_sequence,
         (SELECT purged_at FROM local_pilot_purge_receipts) AS purged_at`,
    );
    await client.query('ROLLBACK');
    transactionOpen = false;
    const row = state.rows[0];
    if (row === undefined) throw new Error('missing observed state');
    return row;
  } finally {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    await client.end();
  }
}

async function databaseMillisecondNow(migratorUrl: string): Promise<string> {
  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    const result = await client.query<{ now: Date }>(
      `SELECT pg_catalog.date_trunc('milliseconds', clock_timestamp()) AS now`,
    );
    const now = result.rows[0]?.now;
    if (!(now instanceof Date)) throw new Error('missing database clock');
    return now.toISOString();
  } finally {
    await client.end();
  }
}

async function expectImmutableTruncatesRejected(migratorUrl: string): Promise<void> {
  const client = new Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    for (const relation of [
      'local_pilot_deletion_requests',
      'local_pilot_purge_receipts',
    ] as const) {
      await expect(client.query(`TRUNCATE TABLE ${relation}`)).rejects.toEqual(expect.any(Error));
    }
  } finally {
    await client.end();
  }
}

async function expectWrongAuthoritiesRejected(
  pilot: PilotHarness,
  watermark: Parameters<typeof applyLocalPilotPurgeWatermark>[2],
): Promise<void> {
  for (const url of [pilot.runtimeUrl, pilot.issuerUrl, pilot.migratorUrl]) {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
      await expect(
        client.query(
          `SELECT * FROM pa_local_pilot_apply_purge_watermark(
             $1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz
           )`,
          [
            watermark.purgeRequestId,
            watermark.householdId,
            watermark.deletionRequestId,
            watermark.requestedByMemberId,
            watermark.stopUseEpoch,
            watermark.purgeEpoch,
            watermark.watermarkSequence,
            watermark.stoppedAt,
            watermark.purgedAt,
          ],
        ),
      ).rejects.toEqual(expect.any(Error));
    } finally {
      await client.end();
    }
  }

  const maintenance = new Client({ connectionString: pilot.maintenanceUrl });
  await maintenance.connect();
  try {
    await expect(maintenance.query('SELECT * FROM local_pilot_purge_receipts')).rejects.toEqual(
      expect.any(Error),
    );
    await maintenance.query('BEGIN');
    await maintenance.query(`SET ROLE ${pilot.maintenanceRole}`);
    await expect(
      maintenance.query(
        `SELECT * FROM pa_local_pilot_apply_purge_watermark(
           $1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz
         )`,
        [
          watermark.purgeRequestId,
          watermark.householdId,
          watermark.deletionRequestId,
          watermark.requestedByMemberId,
          watermark.stopUseEpoch,
          watermark.purgeEpoch,
          watermark.watermarkSequence,
          watermark.stoppedAt,
          watermark.purgedAt,
        ],
      ),
    ).rejects.toEqual(expect.any(Error));
    await maintenance.query('ROLLBACK');
  } finally {
    await maintenance.end();
  }

  const runtime = new Client({ connectionString: pilot.runtimeUrl });
  await runtime.connect();
  try {
    await expect(runtime.query(`SET ROLE ${pilot.maintenanceRole}`)).rejects.toEqual(
      expect.any(Error),
    );
  } finally {
    await runtime.end();
  }
}

async function expectRawWrongActorRejected(
  pilot: PilotHarness,
  watermark: Parameters<typeof applyLocalPilotPurgeWatermark>[2],
): Promise<void> {
  const client = new Client({ connectionString: pilot.maintenanceUrl });
  await client.connect();
  try {
    await expect(
      client.query(
        `SELECT * FROM pa_local_pilot_apply_purge_watermark(
           $1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz
         )`,
        [
          watermark.purgeRequestId,
          watermark.householdId,
          watermark.deletionRequestId,
          WIFE_ID,
          watermark.stopUseEpoch,
          watermark.purgeEpoch,
          watermark.watermarkSequence,
          watermark.stoppedAt,
          watermark.purgedAt,
        ],
      ),
    ).rejects.toEqual(expect.any(Error));
  } finally {
    await client.end();
  }
}

async function expectPurgedDownRefused(pilot: PilotHarness): Promise<void> {
  const [
    sql,
    profileSql,
    conversationSql,
    lifecycleSql,
    rowLockSql,
    asq3Sql,
    guidedWorkflowSql,
    structuredDocumentSql,
    asq3DeletionSql,
    childResourcesSql,
    childResourceOwnerPrivilegesSql,
    healthExamDeletionSql,
    presentationFailureCodeSql,
    childGrowthJournalsSql,
    structuredDocumentLineageSql,
    reviewWorkItemsSql,
  ] = await Promise.all([
    readFile(
      new URL('../pilot-migrations/0003_local_pilot_purge_restore.down.sql', import.meta.url),
      'utf8',
    ),
    readFile(
      new URL('../pilot-migrations/0004_local_pilot_child_profiles.down.sql', import.meta.url),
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
    readFile(
      new URL('../pilot-migrations/0018_local_pilot_review_work_items.down.sql', import.meta.url),
      'utf8',
    ),
  ]);
  const client = new Client({ connectionString: pilot.migratorUrl });
  await client.connect();
  try {
    await bindDownSession(client, pilot.coordinates);
    await restorePreAccountTestFixture(client);
    await rollbackMemberGovernance(client);
    await rollbackGrowthAuthority(client);
    await rollbackReportAuthority(client);
    await rollbackMemberAuthority(client);
    await expect(client.query(reviewWorkItemsSql)).resolves.toBeDefined();
    const reviewWorkItemsLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0018_local_pilot_review_work_items.up.sql'`,
    );
    expect(reviewWorkItemsLedger.rowCount).toBe(1);
    await expect(client.query(structuredDocumentLineageSql)).resolves.toBeDefined();
    const structuredDocumentLineageLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0017_local_pilot_structured_document_lineage.up.sql'`,
    );
    expect(structuredDocumentLineageLedger.rowCount).toBe(1);
    await expect(client.query(childGrowthJournalsSql)).resolves.toBeDefined();
    const childGrowthJournalsLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0016_local_pilot_child_growth_journals.up.sql'`,
    );
    expect(childGrowthJournalsLedger.rowCount).toBe(1);
    await expect(client.query(presentationFailureCodeSql)).resolves.toBeDefined();
    const presentationFailureCodeLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0015_local_pilot_presentation_failure_code.up.sql'`,
    );
    expect(presentationFailureCodeLedger.rowCount).toBe(1);
    await expect(client.query(healthExamDeletionSql)).resolves.toBeDefined();
    const healthExamDeletionLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0014_local_pilot_health_exam_deletion.up.sql'`,
    );
    expect(healthExamDeletionLedger.rowCount).toBe(1);
    await expect(client.query(childResourceOwnerPrivilegesSql)).resolves.toBeDefined();
    const childResourceOwnerPrivilegesLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0013_local_pilot_child_resource_owner_privileges.up.sql'`,
    );
    expect(childResourceOwnerPrivilegesLedger.rowCount).toBe(1);
    await expect(client.query(childResourcesSql)).resolves.toBeDefined();
    const childResourcesLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0012_local_pilot_child_toys_and_books.up.sql'`,
    );
    expect(childResourcesLedger.rowCount).toBe(1);
    await expect(client.query(asq3DeletionSql)).resolves.toBeDefined();
    const asq3DeletionLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0011_local_pilot_asq3_report_deletion.up.sql'`,
    );
    expect(asq3DeletionLedger.rowCount).toBe(1);
    await expect(client.query(structuredDocumentSql)).resolves.toBeDefined();
    const structuredDocumentLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0010_local_pilot_structured_document_kinds.up.sql'`,
    );
    expect(structuredDocumentLedger.rowCount).toBe(1);
    await expect(client.query(guidedWorkflowSql)).resolves.toBeDefined();
    const guidedWorkflowLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0009_local_pilot_asq3_guided_workflow.up.sql'`,
    );
    expect(guidedWorkflowLedger.rowCount).toBe(1);
    await expect(client.query(asq3Sql)).resolves.toBeDefined();
    const asq3Ledger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0008_local_pilot_asq3_reports.up.sql'`,
    );
    expect(asq3Ledger.rowCount).toBe(1);
    await expect(client.query(rowLockSql)).resolves.toBeDefined();
    const rowLockLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0007_local_pilot_conversation_row_lock_privilege.up.sql'`,
    );
    expect(rowLockLedger.rowCount).toBe(1);
    await expect(client.query(lifecycleSql)).resolves.toBeDefined();
    const lifecycleLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0006_local_pilot_child_profile_lifecycle.up.sql'`,
    );
    expect(lifecycleLedger.rowCount).toBe(1);
    await expect(client.query(conversationSql)).resolves.toBeDefined();
    const conversationLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0005_local_pilot_conversations.up.sql'`,
    );
    expect(conversationLedger.rowCount).toBe(1);
    await expect(client.query(profileSql)).resolves.toBeDefined();
    const profileLedger = await client.query(
      `DELETE FROM schema_migrations
       WHERE name = '0004_local_pilot_child_profiles.up.sql'`,
    );
    expect(profileLedger.rowCount).toBe(1);
    await expect(client.query(sql)).rejects.toEqual(expect.any(Error));
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }
  expect(await observeState(pilot.migratorUrl, false, false)).toMatchObject({
    household_status: 'deleted',
    purge_count: 1,
    proof_count: 0,
    turn_count: 0,
  });
}

async function bindDownSession(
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

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function safeSqlIdentifier(value: string): SafeSqlIdentifier {
  if (!DATABASE_IDENTIFIER.test(value)) throw new Error('unsafe purge live test identifier');
  return value as SafeSqlIdentifier;
}

function validatedLocalLiveDatabaseUrl(value: string): LocalLiveDatabaseUrl {
  const url = new URL(value);
  const port = Number(url.port);
  if (
    value !== value.trim() ||
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    !/^\/[a-z][a-z0-9_]{0,62}$/u.test(url.pathname) ||
    !DATABASE_IDENTIFIER.test(url.username) ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(url.password) ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('local pilot purge live test URL is unsafe');
  }
  return url.toString() as LocalLiveDatabaseUrl;
}
