import { randomBytes } from 'node:crypto';

import { Client, Pool } from 'pg';
import { webPasskeyCommand } from './local-pilot-web-session-lock.js';
import {
  PgConversationExecutions,
  LocalPilotConversationBusyError,
  LocalPilotConversationCapacityError,
} from './local-pilot-conversation-execution.js';
import { describe, expect, it } from 'vitest';

import type { FieldProtectionContext, FieldProtector, Queryable } from './index.js';
import {
  DatabaseTransactionCapabilityClosedError,
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
} from './index.js';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotRuntimeContract,
  LocalPilotPrincipalTransactionPort,
} from './local-pilot-database.js';
import {
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnReplayConflictError,
  PgLocalPilotTurnRepository,
  type LocalPilotTurnReplyPolicy,
} from './local-pilot-turns.js';

declare const LOCAL_LIVE_URL: unique symbol;
declare const SAFE_SQL_IDENTIFIER: unique symbol;
type LocalLiveDatabaseUrl = string & Readonly<{ [LOCAL_LIVE_URL]: true }>;
type SafeSqlIdentifier = string & Readonly<{ [SAFE_SQL_IDENTIFIER]: true }>;

const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const PG_CATALOG = safeSqlIdentifier('pg_catalog');
const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];
const liveDatabaseUrl =
  configuredLiveDatabaseUrl === undefined || configuredLiveDatabaseUrl === ''
    ? undefined
    : validatedLocalLiveDatabaseUrl(configuredLiveDatabaseUrl);

const HOUSEHOLD = '00000000-0000-7000-8000-000000000001';
const OTHER_HOUSEHOLD = '00000000-0000-7000-8000-000000000002';
const DELETE_REPOSITORY_FIRST_HOUSEHOLD = '00000000-0000-7000-8000-000000000003';
const DELETE_BLOCKED_HOUSEHOLD = '00000000-0000-7000-8000-000000000004';
const HUSBAND = '00000000-0000-7000-8000-000000000011';
const WIFE = '00000000-0000-7000-8000-000000000012';
const OTHER_MEMBER = '00000000-0000-7000-8000-000000000013';
const DELETE_REPOSITORY_FIRST_MEMBER = '00000000-0000-7000-8000-000000000014';
const DELETE_BLOCKED_MEMBER = '00000000-0000-7000-8000-000000000015';
const TURN = '00000000-0000-7000-8000-000000000101';
const REVOKE_BLOCKED_TURN = '00000000-0000-7000-8000-000000000102';
const REVOKE_REPOSITORY_FIRST_TURN = '00000000-0000-7000-8000-000000000103';
const DELETE_REPOSITORY_FIRST_TURN = '00000000-0000-7000-8000-000000000104';
const DELETE_BLOCKED_TURN = '00000000-0000-7000-8000-000000000105';
const PROVIDER_PROFILE_TURN = '00000000-0000-7000-8000-000000000106';
const FORBIDDEN_CONVERSATION_ID = '00000000-0000-7000-8000-000000000107';
const GROWTH_JOURNAL = '00000000-0000-7000-8000-000000000108';
const PROVIDER_CONFIGURATION = '00000000-0000-8000-8000-000000000201';
const REQUEST = '真实数据入口仍未启用；这只是隔离数据库中的 live 测试文字。';
const REPLY = '本地固定回复已生成，没有调用模型、渠道、队列或网络。';

describe('local-pilot destructive live-test URL guard', () => {
  it('accepts only the fixed loopback PostgreSQL base boundary', () => {
    expect(
      validatedLocalLiveDatabaseUrl(
        'postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting',
      ),
    ).toBe('postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting');
  });

  it.each([
    'postgres://parenting:password@127.0.0.1:5432/parenting',
    'postgresql://parenting:password@localhost:5432/parenting',
    'postgresql://parenting:password@127.0.0.1:5433/parenting',
    'postgresql://other:password@127.0.0.1:5432/parenting',
    'postgresql://parenting:password@127.0.0.1:5432/other',
    'postgresql://parenting:password@127.0.0.1:5432/parenting?host=remote.example',
    'postgresql://parenting:password@127.0.0.1:5432/parenting?sslkey=/private/key',
    'postgresql://parenting:password@127.0.0.1:5432/parenting#override',
    ' postgresql://parenting:password@127.0.0.1:5432/parenting',
    'postgresql://parenting:@127.0.0.1:5432/parenting',
  ])('rejects an unsafe base URL without exposing it: %s', (candidate) => {
    const failure = captureFailure(() => validatedLocalLiveDatabaseUrl(candidate));
    expect(failure).toEqual(new Error('Local pilot live test database URL is unsafe'));
    expect(JSON.stringify(failure)).not.toContain(candidate);
  });
});

describe.skipIf(liveDatabaseUrl === undefined)(
  'local-pilot private turn repository with direct PostgreSQL 17 credentials',
  () => {
    it('persists PAF2 turns behind locked self authority and one-shot runtime sessions', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const suffix = randomBytes(8).toString('hex');
      const databaseName = safeSqlIdentifier(`pa_pilot_turn_${suffix}`);
      const schemaName = safeSqlIdentifier(`pilot_turn_${suffix}`);
      const migratorRole = safeSqlIdentifier(`pilot_turn_migrator_${suffix}`);
      const issuerRole = safeSqlIdentifier(`pilot_turn_issuer_${suffix}`);
      const maintenanceRole = safeSqlIdentifier(`pilot_turn_maintenance_${suffix}`);
      const runtimeRole = safeSqlIdentifier(`pilot_turn_runtime_${suffix}`);
      const migratorPassword = `migrator_secret_${randomBytes(18).toString('hex')}`;
      const issuerPassword = `issuer_secret_${randomBytes(18).toString('hex')}`;
      const maintenancePassword = `maintenance_secret_${randomBytes(18).toString('hex')}`;
      const runtimePassword = `runtime_secret_${randomBytes(18).toString('hex')}`;
      const coordinates = Object.freeze({ issuerRole, maintenanceRole, runtimeRole, schemaName });
      const admin = new Client({ connectionString: liveDatabaseUrl });
      let adminConnected = false;
      let databaseCreated = false;
      let migratorCreated = false;
      let issuerCreated = false;
      let maintenanceCreated = false;
      let runtimeCreated = false;
      let fixtureAdmin: Client | undefined;
      let runtimePool: Pool | undefined;
      let authorityMutator: Client | undefined;
      let pause: PausingReplyPolicy | undefined;
      let revealPause: PausingRevealProtector | undefined;

      try {
        await admin.connect();
        adminConnected = true;
        await admin.query(
          `CREATE ROLE ${migratorRole}
             WITH LOGIN PASSWORD ${sqlLiteral(migratorPassword)}
             NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
             NOINHERIT NOREPLICATION`,
        );
        migratorCreated = true;
        await admin.query(
          `CREATE ROLE ${issuerRole}
             WITH LOGIN PASSWORD ${sqlLiteral(issuerPassword)}
             NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
             NOINHERIT NOREPLICATION`,
        );
        issuerCreated = true;
        await admin.query(
          `CREATE ROLE ${maintenanceRole}
             WITH LOGIN PASSWORD ${sqlLiteral(maintenancePassword)}
             NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
             NOINHERIT NOREPLICATION`,
        );
        maintenanceCreated = true;
        await admin.query(
          `CREATE ROLE ${runtimeRole}
             WITH LOGIN PASSWORD ${sqlLiteral(runtimePassword)}
             NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
             NOINHERIT NOREPLICATION`,
        );
        runtimeCreated = true;
        await admin.query(`CREATE DATABASE ${databaseName} OWNER ${migratorRole}`);
        databaseCreated = true;
        await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${databaseName} FROM PUBLIC`);
        await admin.query(
          `GRANT CONNECT ON DATABASE ${databaseName}
             TO ${migratorRole}, ${issuerRole}, ${maintenanceRole}, ${runtimeRole}`,
        );

        const bootstrap = new Client({
          connectionString: credentialDatabaseUrl(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            PG_CATALOG,
          ),
        });
        await bootstrap.connect();
        try {
          await bootstrap.query(`CREATE SCHEMA ${schemaName} AUTHORIZATION ${migratorRole}`);
          await bootstrap.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC`);
        } finally {
          await bootstrap.end();
        }

        const migrationPool = new Pool({
          connectionString: credentialDatabaseUrl(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            schemaName,
          ),
          max: 1,
        });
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
          expect(migrationPool.totalCount).toBe(0);
        } finally {
          await migrationPool.end();
        }

        fixtureAdmin = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
        });
        await fixtureAdmin.connect();
        await fixtureAdmin.query(
          `INSERT INTO local_pilot_households (id) VALUES ($1), ($2), ($3), ($4)`,
          [HOUSEHOLD, OTHER_HOUSEHOLD, DELETE_REPOSITORY_FIRST_HOUSEHOLD, DELETE_BLOCKED_HOUSEHOLD],
        );
        await fixtureAdmin.query(
          `INSERT INTO local_pilot_members (id, household_id, relationship, role, system_admin)
           VALUES
             ($1, $2, 'husband', 'co_guardian', true),
             ($3, $2, 'wife', 'primary_guardian', false),
             ($4, $5, 'husband', 'co_guardian', true),
             ($6, $7, 'husband', 'co_guardian', true),
             ($8, $9, 'husband', 'co_guardian', true)`,
          [
            HUSBAND,
            HOUSEHOLD,
            WIFE,
            OTHER_MEMBER,
            OTHER_HOUSEHOLD,
            DELETE_REPOSITORY_FIRST_MEMBER,
            DELETE_REPOSITORY_FIRST_HOUSEHOLD,
            DELETE_BLOCKED_MEMBER,
            DELETE_BLOCKED_HOUSEHOLD,
          ],
        );

        const runtimeUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
        );
        const runtimeProbe = new Client({ connectionString: runtimeUrl });
        await runtimeProbe.connect();
        try {
          await assertLocalPilotRuntimeContract(runtimeProbe, coordinates);
        } finally {
          await runtimeProbe.end();
        }

        runtimePool = new Pool({ connectionString: runtimeUrl, max: 2 });
        const principalTransactions = new LocalPilotPrincipalTransactionPort(
          new PgIsolatedPrincipalTransactionPort(runtimePool),
          coordinates,
        );
        const initialProtector = keyringProtector('pilot-enc-a');
        const initialRepository = new PgLocalPilotTurnRepository({
          transactionPort: principalTransactions,
          fieldProtector: initialProtector,
          replyPolicy: fixedReplyPolicy(REPLY),
        });

        const stored = await initialRepository.store({
          principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
          requestId: TURN,
          request: REQUEST,
        });
        expect(stored).toMatchObject({ requestId: TURN, replayed: false });
        expect(stored.turnId).not.toBe(TURN);
        expect(stored.turnId.slice(0, 13)).toBe(TURN.slice(0, 13));
        expect(runtimePool.totalCount).toBe(0);

        const persisted = await fixtureAdmin.query<{
          request_ciphertext: Buffer;
          reply_ciphertext: Buffer;
          request_fingerprint: string;
        }>(
          `SELECT request_ciphertext, reply_ciphertext, request_fingerprint
           FROM local_pilot_turns WHERE id = $1`,
          [stored.turnId],
        );
        expect(persisted.rows).toHaveLength(1);
        const persistedRow = persisted.rows[0]!;
        for (const ciphertext of [persistedRow.request_ciphertext, persistedRow.reply_ciphertext]) {
          expect(ciphertext.subarray(0, 4).toString('ascii')).toBe('PAF2');
          expect(ciphertext.includes(Buffer.from(REQUEST, 'utf8'))).toBe(false);
          expect(ciphertext.includes(Buffer.from(REPLY, 'utf8'))).toBe(false);
          expect(ciphertext.byteLength).toBeLessThanOrEqual(16 * 1024);
        }
        expect(persistedRow.request_fingerprint).toMatch(/^[a-f0-9]{64}$/u);
        expect(persistedRow.request_fingerprint).not.toContain(REQUEST);

        // A new keyring object models restart. The active encryption key has
        // rotated, while the old key and exact fingerprint key remain present.
        const restartedProtector = new CountingProtector(keyringProtector('pilot-enc-b'));
        const restartedRepository = new PgLocalPilotTurnRepository({
          transactionPort: principalTransactions,
          fieldProtector: restartedProtector,
          replyPolicy: fixedReplyPolicy('rotated deterministic local reply'),
        });
        await expect(
          restartedRepository.findExact({
            principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
            requestId: TURN,
          }),
        ).resolves.toMatchObject({ request: REQUEST, reply: REPLY });
        expect(restartedProtector.revealCount).toBe(2);

        const replay = await restartedRepository.store({
          principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
          requestId: TURN,
          request: REQUEST,
        });
        expect(replay).toEqual({ ...stored, replayed: true });
        expect(replay.reply).toBe(REPLY);
        const conflictingRequest = `${REQUEST} conflict`;
        const failure = await restartedRepository
          .store({
            principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
            requestId: TURN,
            request: conflictingRequest,
          })
          .catch((error: unknown) => error);
        expect(failure).toEqual(new LocalPilotTurnReplayConflictError());
        expect(JSON.stringify(failure)).not.toContain(conflictingRequest);
        expect(
          (await fixtureAdmin.query(`SELECT count(*)::text AS count FROM local_pilot_turns`)).rows,
        ).toEqual([{ count: '1' }]);

        const beforeSpouseRead = restartedProtector.revealCount;
        await expect(
          restartedRepository.findExact({
            principal: { householdId: HOUSEHOLD, memberId: WIFE },
            requestId: TURN,
          }),
        ).resolves.toBeUndefined();
        expect(restartedProtector.revealCount).toBe(beforeSpouseRead);

        const spouseStored = await restartedRepository.store({
          principal: { householdId: HOUSEHOLD, memberId: WIFE },
          requestId: TURN,
          request: 'spouse-private same-request-id fixture',
        });
        const otherHouseholdStored = await restartedRepository.store({
          principal: { householdId: OTHER_HOUSEHOLD, memberId: OTHER_MEMBER },
          requestId: TURN,
          request: 'other-household same-request-id fixture',
        });
        expect(
          new Set([stored.turnId, spouseStored.turnId, otherHouseholdStored.turnId]).size,
        ).toBe(3);
        await expect(
          restartedRepository.findExact({
            principal: { householdId: HOUSEHOLD, memberId: WIFE },
            requestId: TURN,
          }),
        ).resolves.toMatchObject({
          turnId: spouseStored.turnId,
          request: 'spouse-private same-request-id fixture',
        });
        await expect(
          restartedRepository.findExact({
            principal: { householdId: OTHER_HOUSEHOLD, memberId: OTHER_MEMBER },
            requestId: TURN,
          }),
        ).resolves.toMatchObject({
          turnId: otherHouseholdStored.turnId,
          request: 'other-household same-request-id fixture',
        });
        await expect(
          restartedRepository.findExact({
            principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
            requestId: TURN,
          }),
        ).resolves.toMatchObject({ turnId: stored.turnId, request: REQUEST });

        let escaped: Queryable | undefined;
        await principalTransactions.withPrincipalTransaction(
          { householdId: HOUSEHOLD, memberId: HUSBAND },
          async (transaction) => {
            escaped = transaction;
            await transaction.query(`SELECT id FROM local_pilot_households WHERE id = $1`, [
              HOUSEHOLD,
            ]);
          },
        );
        if (escaped === undefined) throw new Error('principal transaction was not captured');
        await expect(
          escaped.query(`SELECT request_ciphertext FROM local_pilot_turns`),
        ).rejects.toEqual(new DatabaseTransactionCapabilityClosedError());
        expect(runtimePool.totalCount).toBe(0);

        const mutatorApplicationName = `pilot_turn_authority_${suffix}`;
        authorityMutator = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
          application_name: mutatorApplicationName,
        });
        await authorityMutator.connect();
        const mutatorBackend = await authorityMutator.query<{ backend_pid: number }>(
          `SELECT pg_catalog.pg_backend_pid() AS backend_pid`,
        );
        const mutatorBackendPid = mutatorBackend.rows[0]!.backend_pid;
        const authorityCountingProtector = new CountingProtector(keyringProtector('pilot-enc-b'));
        const authorityReplyPolicy = new CountingReplyPolicy('authority local reply');
        const authorityRepository = new PgLocalPilotTurnRepository({
          transactionPort: principalTransactions,
          fieldProtector: authorityCountingProtector,
          replyPolicy: authorityReplyPolicy.port,
        });

        // Revocation wins the race. Both store and find may observe the old
        // row in their first snapshot, but must block on the member row and
        // return without touching the protector after the revocation commits.
        await authorityMutator.query('BEGIN');
        await authorityMutator.query(
          `UPDATE local_pilot_members
           SET status = 'revoked', revoked_at = statement_timestamp(),
               version = version + 1, updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2`,
          [HOUSEHOLD, HUSBAND],
        );
        const beforeRevocationWins = authorityCountingProtector.operationCount;
        const rejectedStore = expect(
          authorityRepository.store({
            principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
            requestId: REVOKE_BLOCKED_TURN,
            request: 'revocation-first request',
          }),
        ).rejects.toEqual(new LocalPilotTurnAuthorityError());
        const hiddenFind = authorityRepository.findExact({
          principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
          requestId: TURN,
        });
        await expectRuntimeBlockedByMutator(fixtureAdmin, runtimeRole, mutatorBackendPid, 2);
        expect(authorityCountingProtector.operationCount).toBe(beforeRevocationWins);
        await authorityMutator.query('COMMIT');
        await rejectedStore;
        await expect(hiddenFind).resolves.toBeUndefined();
        expect(authorityCountingProtector.operationCount).toBe(beforeRevocationWins);
        expect(authorityReplyPolicy.callCount).toBe(0);
        await restoreActiveMember(fixtureAdmin);

        // The repository wins the reverse member race: both authority locks
        // are held by the time the local reply policy pauses, so revocation
        // must wait and no cryptography may start before the policy resolves.
        pause = new PausingReplyPolicy('repository-first revocation reply');
        const revocationFirstProtector = new CountingProtector(keyringProtector('pilot-enc-b'));
        const revocationFirstRepository = new PgLocalPilotTurnRepository({
          transactionPort: principalTransactions,
          fieldProtector: revocationFirstProtector,
          replyPolicy: pause.port,
        });
        const repositoryWinsRevocation = revocationFirstRepository.store({
          principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
          requestId: REVOKE_REPOSITORY_FIRST_TURN,
          request: 'repository-first revocation request',
        });
        await pause.reached;
        expect(pause.callCount).toBe(1);
        expect(revocationFirstProtector.operationCount).toBe(0);
        await authorityMutator.query('BEGIN');
        const blockedRevocation = authorityMutator.query(
          `UPDATE local_pilot_members
           SET status = 'revoked', revoked_at = statement_timestamp(),
               version = version + 1, updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2`,
          [HOUSEHOLD, HUSBAND],
        );
        await expectBlockedByRepositoryLock(fixtureAdmin, mutatorApplicationName);
        pause.release();
        await expect(repositoryWinsRevocation).resolves.toMatchObject({
          requestId: REVOKE_REPOSITORY_FIRST_TURN,
          replayed: false,
        });
        await expect(blockedRevocation).resolves.toMatchObject({ rowCount: 1 });
        await authorityMutator.query('COMMIT');
        const beforeCommittedRevocationRead = authorityCountingProtector.operationCount;
        await expect(
          authorityRepository.findExact({
            principal: { householdId: HOUSEHOLD, memberId: HUSBAND },
            requestId: REVOKE_REPOSITORY_FIRST_TURN,
          }),
        ).resolves.toBeUndefined();
        expect(authorityCountingProtector.operationCount).toBe(beforeCommittedRevocationRead);
        await restoreActiveMember(fixtureAdmin);

        // The repository also wins one deletion race at the household lock.
        pause = new PausingReplyPolicy('repository-first deletion reply');
        const deletionFirstProtector = new CountingProtector(keyringProtector('pilot-enc-b'));
        const deletionFirstRepository = new PgLocalPilotTurnRepository({
          transactionPort: principalTransactions,
          fieldProtector: deletionFirstProtector,
          replyPolicy: pause.port,
        });
        const repositoryWinsDeletion = deletionFirstRepository.store({
          principal: {
            householdId: DELETE_REPOSITORY_FIRST_HOUSEHOLD,
            memberId: DELETE_REPOSITORY_FIRST_MEMBER,
          },
          requestId: DELETE_REPOSITORY_FIRST_TURN,
          request: 'repository-first deletion request',
        });
        await pause.reached;
        expect(pause.callCount).toBe(1);
        expect(deletionFirstProtector.operationCount).toBe(0);
        await authorityMutator.query('BEGIN');
        const blockedDeletion = authorityMutator.query(
          `UPDATE local_pilot_households
           SET status = 'deleting', stop_use_epoch = 1,
               updated_at = statement_timestamp()
           WHERE id = $1`,
          [DELETE_REPOSITORY_FIRST_HOUSEHOLD],
        );
        await expectBlockedByRepositoryLock(fixtureAdmin, mutatorApplicationName);
        pause.release();
        await expect(repositoryWinsDeletion).resolves.toMatchObject({
          requestId: DELETE_REPOSITORY_FIRST_TURN,
          replayed: false,
        });
        await expect(blockedDeletion).resolves.toMatchObject({ rowCount: 1 });
        await authorityMutator.query('COMMIT');
        expect(runtimePool.totalCount).toBe(0);
        const beforeCommittedDeletionRead = authorityCountingProtector.operationCount;
        await expect(
          authorityRepository.findExact({
            principal: {
              householdId: DELETE_REPOSITORY_FIRST_HOUSEHOLD,
              memberId: DELETE_REPOSITORY_FIRST_MEMBER,
            },
            requestId: DELETE_REPOSITORY_FIRST_TURN,
          }),
        ).resolves.toBeUndefined();
        expect(authorityCountingProtector.operationCount).toBe(beforeCommittedDeletionRead);

        // Deletion wins the reverse race. The household FOR SHARE is the
        // repository's first business query, so both store and find block
        // there and enter no protector call after the deleting row commits.
        await authorityMutator.query('BEGIN');
        await authorityMutator.query(
          `UPDATE local_pilot_households
           SET status = 'deleting', stop_use_epoch = 1,
               updated_at = statement_timestamp()
           WHERE id = $1`,
          [DELETE_BLOCKED_HOUSEHOLD],
        );
        const beforeDeletionWins = authorityCountingProtector.operationCount;
        const deletionRejectedStore = expect(
          authorityRepository.store({
            principal: {
              householdId: DELETE_BLOCKED_HOUSEHOLD,
              memberId: DELETE_BLOCKED_MEMBER,
            },
            requestId: DELETE_BLOCKED_TURN,
            request: 'deletion-first request',
          }),
        ).rejects.toEqual(new LocalPilotTurnAuthorityError());
        const deletionHiddenFind = authorityRepository.findExact({
          principal: {
            householdId: DELETE_BLOCKED_HOUSEHOLD,
            memberId: DELETE_BLOCKED_MEMBER,
          },
          requestId: TURN,
        });
        await expectRuntimeBlockedByMutator(fixtureAdmin, runtimeRole, mutatorBackendPid, 2);
        expect(authorityCountingProtector.operationCount).toBe(beforeDeletionWins);
        await authorityMutator.query('COMMIT');
        await deletionRejectedStore;
        await expect(deletionHiddenFind).resolves.toBeUndefined();
        expect(authorityCountingProtector.operationCount).toBe(beforeDeletionWins);
        expect(authorityReplyPolicy.callCount).toBe(0);

        const providerTurn = await initialRepository.storeResolved({
          principal: { householdId: HOUSEHOLD, memberId: WIFE },
          requestId: PROVIDER_PROFILE_TURN,
          request: 'provider child profile provenance fixture',
          reply: 'provider child profile provenance reply',
          newConversation: {
            conversationId: PROVIDER_PROFILE_TURN,
            providerId: 'qwen',
            providerConfigurationId: PROVIDER_CONFIGURATION,
            model: 'qwen-plus',
          },
          replySource: 'provider',
          providerMetadata: {
            provider: 'qwen',
            model: 'qwen-plus',
            version: '2026-09',
            region: 'cn-beijing',
            retention: 'contractual',
            latencyMs: 25,
            correlationId: PROVIDER_PROFILE_TURN,
          },
          childProfileVersionUsed: 1,
          growthJournalContext: {
            status: 'retrieved',
            usedForGeneration: true,
            sources: [
              {
                journalId: GROWTH_JOURNAL,
                version: 2,
                observedOn: '2026-09-22',
                interestsCount: 1,
                hasRoutineNotes: true,
              },
            ],
          },
        });
        expect(providerTurn).toMatchObject({
          requestId: PROVIDER_PROFILE_TURN,
          replySource: 'provider',
          childProfileVersionUsed: 1,
          growthJournalContext: {
            status: 'retrieved',
            usedForGeneration: true,
            sources: [
              {
                journalId: GROWTH_JOURNAL,
                version: 2,
                observedOn: '2026-09-22',
              },
            ],
          },
          replayed: false,
        });

        const wifePrincipal = { householdId: HOUSEHOLD, memberId: WIFE } as const;
        await expect(
          initialRepository.listConversations({ principal: wifePrincipal, limit: 20 }),
        ).resolves.toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              conversationId: PROVIDER_PROFILE_TURN,
              providerId: 'qwen',
              model: 'qwen-plus',
              turnCount: 1,
            }),
          ]),
        );
        await expect(
          initialRepository.getConversation({
            principal: wifePrincipal,
            conversationId: PROVIDER_PROFILE_TURN,
          }),
        ).resolves.toMatchObject({
          conversationId: PROVIDER_PROFILE_TURN,
          providerId: 'qwen',
          model: 'qwen-plus',
          turnCount: 1,
        });
        await expect(
          initialRepository.getConversationFirstTurn({
            principal: wifePrincipal,
            conversationId: PROVIDER_PROFILE_TURN,
          }),
        ).resolves.toMatchObject({
          turnId: providerTurn.turnId,
          requestId: PROVIDER_PROFILE_TURN,
          conversationId: PROVIDER_PROFILE_TURN,
        });
        await expect(
          initialRepository.listConversationTurns({
            principal: wifePrincipal,
            conversationId: PROVIDER_PROFILE_TURN,
            limit: 4,
          }),
        ).resolves.toEqual([
          expect.objectContaining({
            turnId: providerTurn.turnId,
            requestId: PROVIDER_PROFILE_TURN,
          }),
        ]);
        await expect(
          initialRepository.listConversationContextTurns({
            principal: wifePrincipal,
            conversationId: PROVIDER_PROFILE_TURN,
            limit: 4,
          }),
        ).resolves.toEqual([
          expect.objectContaining({
            turnId: providerTurn.turnId,
            requestId: PROVIDER_PROFILE_TURN,
          }),
        ]);

        const conversationUpdatePrivileges = await principalTransactions.withPrincipalTransaction(
          wifePrincipal,
          async (transaction) =>
            await transaction.query<{
              id: boolean;
              model: boolean;
              provider_id: boolean;
              created_at: boolean;
            }>(
              `SELECT
                 pg_catalog.has_column_privilege(
                   current_user, 'local_pilot_conversations', 'id', 'UPDATE'
                 ) AS id,
                 pg_catalog.has_column_privilege(
                   current_user, 'local_pilot_conversations', 'model', 'UPDATE'
                 ) AS model,
                 pg_catalog.has_column_privilege(
                   current_user, 'local_pilot_conversations', 'provider_id', 'UPDATE'
                 ) AS provider_id,
                 pg_catalog.has_column_privilege(
                   current_user, 'local_pilot_conversations', 'created_at', 'UPDATE'
                 ) AS created_at`,
            ),
        );
        expect(conversationUpdatePrivileges.rows).toEqual([
          { id: true, model: false, provider_id: false, created_at: false },
        ]);

        for (const statement of [
          `UPDATE local_pilot_conversations SET model = 'forbidden-model' WHERE id = $1`,
          `UPDATE local_pilot_conversations SET provider_id = 'glm' WHERE id = $1`,
          `UPDATE local_pilot_conversations SET created_at = statement_timestamp() WHERE id = $1`,
        ]) {
          await expect(
            principalTransactions.withPrincipalTransaction(wifePrincipal, async (transaction) => {
              await transaction.query(statement, [PROVIDER_PROFILE_TURN]);
            }),
          ).rejects.toMatchObject({ code: '42501' });
        }
        await expect(
          principalTransactions.withPrincipalTransaction(wifePrincipal, async (transaction) => {
            await transaction.query(`UPDATE local_pilot_conversations SET id = id WHERE id = $1`, [
              PROVIDER_PROFILE_TURN,
            ]);
          }),
        ).rejects.toMatchObject({ code: '42501' });
        await expect(
          principalTransactions.withPrincipalTransaction(wifePrincipal, async (transaction) => {
            await transaction.query(`UPDATE local_pilot_conversations SET id = $1 WHERE id = $2`, [
              FORBIDDEN_CONVERSATION_ID,
              PROVIDER_PROFILE_TURN,
            ]);
          }),
        ).rejects.toMatchObject({ code: '42501' });
        const conversationIdentity = await fixtureAdmin.query<{ id: string }>(
          `SELECT id FROM local_pilot_conversations
           WHERE id = ANY($1::uuid[])
           ORDER BY id`,
          [[PROVIDER_PROFILE_TURN, FORBIDDEN_CONVERSATION_ID]],
        );
        expect(conversationIdentity.rows).toEqual([{ id: PROVIDER_PROFILE_TURN }]);

        revealPause = new PausingRevealProtector(initialProtector);
        const lockingReadRepository = new PgLocalPilotTurnRepository({
          transactionPort: principalTransactions,
          fieldProtector: revealPause,
          replyPolicy: fixedReplyPolicy('unused locking-read reply'),
        });
        const lockingRead = lockingReadRepository.getConversationFirstTurn({
          principal: wifePrincipal,
          conversationId: PROVIDER_PROFILE_TURN,
        });
        await Promise.race([
          revealPause.reached,
          lockingRead.then(
            () => {
              throw new Error('locking read completed before field reveal');
            },
            (error: unknown) => {
              throw error;
            },
          ),
        ]);
        await authorityMutator.query('BEGIN');
        const blockedConversationUpdate = authorityMutator.query(
          `UPDATE local_pilot_conversations
           SET model = 'temporarily-blocked-model'
           WHERE id = $1`,
          [PROVIDER_PROFILE_TURN],
        );
        try {
          await expectBlockedByRepositoryLock(fixtureAdmin, mutatorApplicationName);
          revealPause.release();
          await expect(lockingRead).resolves.toMatchObject({ turnId: providerTurn.turnId });
          await expect(blockedConversationUpdate).resolves.toMatchObject({ rowCount: 1 });
        } finally {
          revealPause.release();
          await lockingRead.catch(() => undefined);
          await blockedConversationUpdate.catch(() => undefined);
          await authorityMutator.query('ROLLBACK').catch(() => undefined);
        }

        const persistedProfileVersion = await fixtureAdmin.query<{
          child_profile_version_used: number | null;
        }>(
          `SELECT child_profile_version_used
           FROM local_pilot_turns WHERE id = $1`,
          [providerTurn.turnId],
        );
        expect(persistedProfileVersion.rows).toEqual([{ child_profile_version_used: 1 }]);
        await expect(
          fixtureAdmin.query(
            `UPDATE local_pilot_turns
             SET child_profile_version_used = 1
             WHERE id = $1`,
            [stored.turnId],
          ),
        ).rejects.toMatchObject({ code: '23514' });
        // Two independently bounded runtimes connected to the same family database.
        let beforeCommit: (() => Promise<void>) | undefined;
        const pools = ['f5_first', 'f5_second'].map(
          (application_name) =>
            new PgConversationExecutions(() => {
              const pool = new Pool({ connectionString: runtimeUrl, application_name, max: 4 });
              // Pause an actual COMMIT after the business write and final session SELECT.
              if (application_name === 'f5_second')
                pool.on('connect', (client) => {
                  client.query = new Proxy(client.query.bind(client), {
                    apply(method, self: Client, args: unknown[]): unknown {
                      if (args[0] === 'COMMIT' && beforeCommit) {
                        const pause = beforeCommit;
                        beforeCommit = undefined;
                        return pause().then(() => Reflect.apply(method, self, args) as unknown);
                      }
                      return Reflect.apply(method, self, args) as unknown;
                    },
                  });
                });
              return pool;
            }, coordinates),
        );
        const [serviceA, serviceB] = pools.map(
          (execution) =>
            new PgLocalPilotTurnRepository(
              {
                transactionPort: principalTransactions,
                fieldProtector: initialProtector,
                replyPolicy: fixedReplyPolicy(REPLY),
              },
              execution,
            ),
        ) as [PgLocalPilotTurnRepository, PgLocalPilotTurnRepository];
        const id = '00000000-0000-7000-8000-000000000fe5';
        const other = '00000000-0000-7000-8000-000000000fe6';
        const target = { principal: wifePrincipal, conversationId: id };
        const first = { ...target, requestId: id };
        const turn = {
          principal: wifePrincipal,
          requestId: id,
          request: REQUEST,
          reply: REPLY,
          newConversation: {
            conversationId: id,
            providerId: 'qwen' as const,
            providerConfigurationId: PROVIDER_CONFIGURATION,
            model: 'qwen-plus',
          },
          replySource: 'local_policy' as const,
        };
        const started = testLatch();
        const resume = testLatch();
        const staleFinished = testLatch();
        try {
          const releaseCapacity = testLatch();
          const slots = Array.from({ length: 4 }, (_, i) => {
            const entered = testLatch();
            const holding = serviceA.withConversationExecution(
              {
                ...target,
                conversationId: '00000000-0000-7000-8000-000000000fa' + i,
              },
              async () => {
                entered.resolve();
                await releaseCapacity.promise;
              },
            );
            return { entered, holding };
          });
          try {
            await Promise.all(
              slots.map(({ entered, holding }) => Promise.race([entered.promise, holding])),
            );
            await expect(
              serviceA.withConversationExecution(first, async () => {
                throw new Error('capacity must be checked before provider execution');
              }),
            ).rejects.toBeInstanceOf(LocalPilotConversationCapacityError);
          } finally {
            releaseCapacity.resolve();
            await Promise.all(slots.map(({ holding }) => holding));
          }
          const stale = serviceA.withConversationExecution(first, async () => {
            started.resolve();
            await resume.promise; // Deliberately ignore cancellation like a slow upstream.
            try {
              await expect(serviceA.storeResolved(turn)).rejects.toThrow();
            } finally {
              staleFinished.resolve();
            }
          });
          await Promise.race([started.promise, stale]);
          const compete = () => {
            throw new Error('competing provider was invoked');
          };
          await expect(
            serviceB.withConversationExecution({ ...first, conversationId: other }, compete),
          ).rejects.toBeInstanceOf(LocalPilotConversationBusyError);
          await expect(
            serviceB.withConversationExecution({ ...first, requestId: other }, compete),
          ).rejects.toBeInstanceOf(LocalPilotConversationBusyError);
          await expect(serviceB.withConversationExecution(target, compete)).rejects.toBeInstanceOf(
            LocalPilotConversationBusyError,
          );
          const { rows: locked } = await fixtureAdmin.query<{ pid: number; state: string }>(
            "SELECT pid,state FROM pg_stat_activity WHERE application_name='f5_first' AND datname=current_database()",
          );
          expect(locked).toHaveLength(1);
          expect(locked[0]?.state).toBe('idle');
          const lost = expect(stale).rejects.toBeInstanceOf(LocalPilotConversationCapacityError);
          await fixtureAdmin.query('SELECT pg_terminate_backend($1, 2000)', [locked[0]!.pid]);
          await lost;
          resume.resolve();
          await staleFinished.promise;
          expect(
            await serviceB.findExact({ principal: wifePrincipal, requestId: id }),
          ).toBeUndefined();
          const digest = 'c'.repeat(64);
          const session = { ...first, webSessionDigest: digest };
          const issueSession = () =>
            fixtureAdmin!.query(
              `UPDATE local_pilot_accounts SET status='active', credential_id='f5_ci_id',
               credential_key='f5_ci_key', credential_counter=1, recovery_digest=decode(repeat('ce',32),'hex'),
               device_sessions=jsonb_build_object($1::text,clock_timestamp()+interval '30 minutes')
               WHERE household_id=$2 AND member_id=$3`,
              [digest, HOUSEHOLD, WIFE],
            );
          expect((await issueSession()).rowCount).toBe(1);
          const revoker = new Client({
            connectionString: runtimeUrl,
            application_name: 'f5_revoker',
          });
          await revoker.connect();
          const logout = () =>
            revoker.query<{ result: unknown }>(webPasskeyCommand(schemaName, 'logout'), [
              'logout',
              JSON.stringify({ session: digest }),
            ]);
          const save = () =>
            serviceB.withConversationExecution(session, (signal) =>
              serviceB.storeResolved(turn, signal),
            );
          const resumeCommit = testLatch();
          try {
            // Logout owns the write lock first. The waiting commit must see the revoked session.
            await revoker.query('BEGIN');
            expect((await logout()).rows[0]?.result).toBeTruthy();
            const refused = expect(save()).rejects.toBeInstanceOf(LocalPilotTurnAuthorityError);
            try {
              await expectBlockedByRepositoryLock(fixtureAdmin, 'f5_second');
            } finally {
              await revoker.query('COMMIT');
            }
            await refused;
            expect(
              await serviceA.findExact({ principal: wifePrincipal, requestId: id }),
            ).toBeUndefined();

            // The final session check succeeds first. Logout now has to wait until COMMIT.
            await issueSession();
            const reached = testLatch();
            beforeCommit = () => {
              reached.resolve();
              return resumeCommit.promise;
            };
            const saving = save();
            await Promise.race([reached.promise, saving]);
            const loggingOut = logout();
            try {
              await expectBlockedByRepositoryLock(fixtureAdmin, 'f5_revoker');
            } finally {
              resumeCommit.resolve();
            }
            expect((await saving).reply).toBe(REPLY);
            expect((await loggingOut).rows[0]?.result).toBeTruthy();
          } finally {
            resumeCommit.resolve();
            await revoker.end();
          }
          expect(
            await serviceA.withConversationExecution(target, (signal) =>
              serviceA.deleteConversation(target, signal),
            ),
          ).toBe(true);
          expect(
            await serviceB.findExact({ principal: wifePrincipal, requestId: id }),
          ).toBeUndefined();
        } finally {
          resume.resolve();
          await Promise.all(pools.map((pool) => pool.close()));
        }
        expect(runtimePool.totalCount).toBe(0);
      } finally {
        pause?.release();
        revealPause?.release();
        if (authorityMutator !== undefined) {
          await authorityMutator.end().catch(() => undefined);
        }
        if (runtimePool !== undefined) await runtimePool.end().catch(() => undefined);
        if (fixtureAdmin !== undefined) await fixtureAdmin.end().catch(() => undefined);
        if (adminConnected) {
          if (databaseCreated) {
            await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`).catch(() => undefined);
          }
          if (runtimeCreated) {
            await admin.query(`DROP ROLE ${runtimeRole}`).catch(() => undefined);
          }
          if (maintenanceCreated) {
            await admin.query(`DROP ROLE ${maintenanceRole}`).catch(() => undefined);
          }
          if (issuerCreated) {
            await admin.query(`DROP ROLE ${issuerRole}`).catch(() => undefined);
          }
          if (migratorCreated) {
            await admin.query(`DROP ROLE ${migratorRole}`).catch(() => undefined);
          }
          await admin.end().catch(() => undefined);
        }
      }
    }, 120_000);
  },
);

class CountingProtector implements FieldProtector {
  protectCount = 0;
  revealCount = 0;
  fingerprintCount = 0;

  constructor(private readonly delegate: FieldProtector) {}

  get operationCount(): number {
    return this.protectCount + this.revealCount + this.fingerprintCount;
  }

  protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    this.protectCount += 1;
    return this.delegate.protectString(plaintext, context);
  }

  revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    this.revealCount += 1;
    return this.delegate.revealString(ciphertext, context);
  }

  keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    this.fingerprintCount += 1;
    return this.delegate.keyedFingerprint(plaintext, purpose);
  }
}

class PausingRevealProtector implements FieldProtector {
  readonly reached: Promise<void>;
  readonly #release: Promise<void>;
  #markReached!: () => void;
  #resume!: () => void;
  #released = false;

  constructor(private readonly delegate: FieldProtector) {
    this.reached = new Promise((resolve) => {
      this.#markReached = resolve;
    });
    this.#release = new Promise((resolve) => {
      this.#resume = resolve;
    });
  }

  protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    return this.delegate.protectString(plaintext, context);
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    this.#markReached();
    await this.#release;
    return await this.delegate.revealString(ciphertext, context);
  }

  keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    return this.delegate.keyedFingerprint(plaintext, purpose);
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    this.#resume();
  }
}

class CountingReplyPolicy {
  callCount = 0;
  readonly port: LocalPilotTurnReplyPolicy;

  constructor(private readonly reply: string) {
    this.port = Object.freeze({
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async () => {
        this.callCount += 1;
        return this.reply;
      },
    });
  }
}

class PausingReplyPolicy {
  callCount = 0;
  readonly reached: Promise<void>;
  readonly #release: Promise<void>;
  readonly port: LocalPilotTurnReplyPolicy;
  #markReached!: () => void;
  #resume!: () => void;
  #released = false;

  constructor(private readonly reply: string) {
    this.reached = new Promise((resolve) => {
      this.#markReached = resolve;
    });
    this.#release = new Promise((resolve) => {
      this.#resume = resolve;
    });
    this.port = Object.freeze({
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async () => {
        this.callCount += 1;
        this.#markReached();
        await this.#release;
        return this.reply;
      },
    });
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    this.#resume();
  }
}

function fixedReplyPolicy(reply: string) {
  return Object.freeze({
    purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
    evaluate: async () => reply,
  });
}

function keyringProtector(activeKeyId: 'pilot-enc-a' | 'pilot-enc-b') {
  return new NodeAes256GcmKeyringFieldProtector({
    activeKeyId,
    fingerprintKeyId: 'pilot-enc-a',
    keys: [
      { keyId: 'pilot-enc-a', masterKey: Buffer.alloc(32, 11) },
      { keyId: 'pilot-enc-b', masterKey: Buffer.alloc(32, 22) },
    ],
  });
}

async function expectBlockedByRepositoryLock(observer: Client, applicationName: string) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await observer.query<{ blocked: boolean }>(
      `SELECT pg_catalog.cardinality(pg_catalog.pg_blocking_pids(activity.pid)) > 0 AS blocked
       FROM pg_catalog.pg_stat_activity AS activity
       WHERE activity.application_name = $1`,
      [applicationName],
    );
    if (state.rows.some(({ blocked }) => blocked)) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('authority mutation did not block behind repository FOR SHARE lock');
}

async function expectRuntimeBlockedByMutator(
  observer: Client,
  runtimeRole: string,
  mutatorBackendPid: number,
  minimumCount: number,
) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await observer.query<{ blocked_count: number }>(
      `SELECT count(*)::integer AS blocked_count
       FROM pg_catalog.pg_stat_activity AS activity
       WHERE activity.usename = $1
         AND $2::integer = ANY(pg_catalog.pg_blocking_pids(activity.pid))`,
      [runtimeRole, mutatorBackendPid],
    );
    if ((state.rows[0]?.blocked_count ?? 0) >= minimumCount) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('repository transactions did not block behind authority mutation');
}

async function restoreActiveMember(administrator: Client): Promise<void> {
  const restored = await administrator.query(
    `UPDATE local_pilot_members
     SET status = 'active', revoked_at = NULL,
         version = version + 1, updated_at = statement_timestamp()
     WHERE household_id = $1 AND id = $2`,
    [HOUSEHOLD, HUSBAND],
  );
  expect(restored.rowCount).toBe(1);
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

function testLatch() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

function validatedLocalLiveDatabaseUrl(value: string): LocalLiveDatabaseUrl {
  let url: URL;
  try {
    if (value !== value.trim()) throw new Error();
    url = new URL(value);
  } catch {
    throw new Error('Local pilot live test database URL is unsafe');
  }
  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    url.port !== '5432' ||
    url.pathname !== '/parenting' ||
    url.username !== 'parenting' ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(url.password) ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('Local pilot live test database URL is unsafe');
  }
  return url.toString() as LocalLiveDatabaseUrl;
}

function safeSqlIdentifier(value: string): SafeSqlIdentifier {
  if (!DATABASE_IDENTIFIER.test(value)) {
    throw new Error('Local pilot live test SQL identifier is unsafe');
  }
  return value as SafeSqlIdentifier;
}

function captureFailure(operation: () => unknown): unknown {
  try {
    operation();
    return undefined;
  } catch (error) {
    return error;
  }
}
