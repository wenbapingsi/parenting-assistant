import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import { PgIsolatedPrincipalTransactionPort } from './index.js';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotRuntimeContract,
  LocalPilotPrincipalTransactionPort,
  LocalPilotProvisioningError,
  LocalPilotRuntimeAttestationError,
  provisionLocalPilotHousehold,
} from './local-pilot-database.js';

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

const DESCRIPTOR = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000021',
  husbandMemberId: '00000000-0000-7000-8000-000000000022',
  wifeMemberId: '00000000-0000-7000-8000-000000000023',
});

describe.skipIf(liveDatabaseUrl === undefined)(
  'offline local-pilot provisioning with direct PostgreSQL 17 credentials',
  () => {
    it('creates only one spouse pair, rejects contaminated/non-empty reuse, and preserves runtime isolation', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const suffix = randomBytes(8).toString('hex');
      const databaseName = safeSqlIdentifier(`pa_pilot_provision_${suffix}`);
      const schemaName = safeSqlIdentifier(`pilot_provision_${suffix}`);
      const extraSchemaName = safeSqlIdentifier(`pilot_extra_${suffix}`);
      const migratorRole = safeSqlIdentifier(`pilot_provision_migrator_${suffix}`);
      const issuerRole = safeSqlIdentifier(`pilot_provision_issuer_${suffix}`);
      const maintenanceRole = safeSqlIdentifier(`pilot_provision_maintenance_${suffix}`);
      const runtimeRole = safeSqlIdentifier(`pilot_provision_runtime_${suffix}`);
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
      let runtimePool: Pool | undefined;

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
          `GRANT CONNECT ON DATABASE ${databaseName} TO ${migratorRole}, ${issuerRole}, ${maintenanceRole}, ${runtimeRole}`,
        );

        const migratorUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          migratorRole,
          migratorPassword,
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
          await expectDirectIdentity(bootstrap, migratorRole);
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
          expect(migrationPool.totalCount).toBe(0);
        } finally {
          await migrationPool.end();
        }

        const ledgerMutator = new Client({ connectionString: migratorUrl });
        await ledgerMutator.connect();
        let expectedChecksum: string;
        try {
          const ledger = await ledgerMutator.query<{ checksum: string }>(
            `SELECT checksum
             FROM schema_migrations
             WHERE name = '0001_local_pilot_rls_contract.up.sql'`,
          );
          expectedChecksum = ledger.rows[0]!.checksum;
          await ledgerMutator.query(
            `UPDATE schema_migrations
             SET checksum = $1
             WHERE name = '0001_local_pilot_rls_contract.up.sql'`,
            ['f'.repeat(64)],
          );
        } finally {
          await ledgerMutator.end();
        }
        const driftedLedgerPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(
            provisionLocalPilotHousehold(driftedLedgerPool, coordinates, DESCRIPTOR),
          ).rejects.toEqual(new LocalPilotProvisioningError());
          expect(driftedLedgerPool.totalCount).toBe(0);
        } finally {
          await driftedLedgerPool.end();
        }
        const ledgerRestorer = new Client({ connectionString: migratorUrl });
        await ledgerRestorer.connect();
        try {
          await ledgerRestorer.query(
            `UPDATE schema_migrations
             SET checksum = $1
             WHERE name = '0001_local_pilot_rls_contract.up.sql'`,
            [expectedChecksum],
          );
        } finally {
          await ledgerRestorer.end();
        }

        const contaminator = new Client({ connectionString: migratorUrl });
        await contaminator.connect();
        try {
          await expectDirectIdentity(contaminator, migratorRole);
          await contaminator.query(
            `CREATE SCHEMA ${extraSchemaName} AUTHORIZATION ${migratorRole}`,
          );
        } finally {
          await contaminator.end();
        }
        const contaminatedPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(
            provisionLocalPilotHousehold(contaminatedPool, coordinates, DESCRIPTOR),
          ).rejects.toEqual(new LocalPilotProvisioningError());
          expect(contaminatedPool.totalCount).toBe(0);
        } finally {
          await contaminatedPool.end();
        }

        const decontaminator = new Client({ connectionString: migratorUrl });
        await decontaminator.connect();
        try {
          await decontaminator.query(`DROP SCHEMA ${extraSchemaName}`);
        } finally {
          await decontaminator.end();
        }

        const provisioningPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(
            provisionLocalPilotHousehold(provisioningPool, coordinates, DESCRIPTOR),
          ).resolves.toEqual({ state: 'created', ...DESCRIPTOR });
          expect(provisioningPool.totalCount).toBe(0);
        } finally {
          await provisioningPool.end();
        }

        const retryPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(
            provisionLocalPilotHousehold(retryPool, coordinates, DESCRIPTOR),
          ).rejects.toEqual(new LocalPilotProvisioningError());
          expect(retryPool.totalCount).toBe(0);
        } finally {
          await retryPool.end();
        }

        const fixtureAdmin = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
        });
        await fixtureAdmin.connect();
        try {
          const authority = await fixtureAdmin.query<{
            households: string;
            members: string;
            proofs: string;
            turns: string;
          }>(
            `SELECT
               (SELECT count(*)::text FROM local_pilot_households) AS households,
               (SELECT count(*)::text FROM local_pilot_members) AS members,
               (SELECT count(*)::text FROM local_pilot_login_proofs) AS proofs,
               (SELECT count(*)::text FROM local_pilot_turns) AS turns`,
          );
          expect(authority.rows).toEqual([
            { households: '1', members: '2', proofs: '0', turns: '0' },
          ]);
          const accounts = await fixtureAdmin.query<{
            account_id: string;
            household_id: string;
            member_id: string;
            status: string;
            auth_version: number;
          }>(
            'SELECT account_id, household_id, member_id, status, auth_version FROM local_pilot_accounts ORDER BY member_id',
          );
          expect(accounts.rows).toMatchObject(
            [DESCRIPTOR.husbandMemberId, DESCRIPTOR.wifeMemberId].map((member_id) => ({
              member_id,
              household_id: DESCRIPTOR.householdId,
              status: 'pending',
              auth_version: 1,
            })),
          );
          const accountIds = accounts.rows.map((account) => account.account_id);
          expect(
            new Set([...accountIds, DESCRIPTOR.husbandMemberId, DESCRIPTOR.wifeMemberId]).size,
          ).toBe(4);
        } finally {
          await fixtureAdmin.end();
        }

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
          await expect(
            runtimeProbe.query('SELECT account_id FROM local_pilot_accounts'),
          ).rejects.toMatchObject({ code: '42501' });
          const owner = new Client({ connectionString: migratorUrl });
          await owner.connect();
          try {
            await owner.query(
              `SELECT pg_catalog.set_config('app.local_pilot_schema', $1, false),
                      pg_catalog.set_config('app.local_pilot_runtime_role', $2, false)`,
              [schemaName, runtimeRole],
            );
            const accountRollback = await readFile(
              new URL(
                '../pilot-migrations/0023_local_pilot_member_accounts.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            // Test the 0023 rollback against its exact catalog without committing the fixture rewind.
            const limitDown = await readFile(
              new URL(
                '../pilot-migrations/0036_local_pilot_web_rate_limit.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(limitDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0036_local_pilot_web_rate_limit.up.sql'",
            );
            const dispatchDown = await readFile(
              new URL(
                '../pilot-migrations/0035_local_pilot_push_dispatch.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(dispatchDown.replace(/^BEGIN;|COMMIT;\s*$/gu, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0035_local_pilot_push_dispatch.up.sql'",
            );
            const pushDown = await readFile(
              new URL(
                '../pilot-migrations/0034_local_pilot_push_subscriptions.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(pushDown.replace(/^BEGIN;|COMMIT;\s*$/gu, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0034_local_pilot_push_subscriptions.up.sql'",
            );
            const reviewDown = await readFile(
              new URL(
                '../pilot-migrations/0033_local_pilot_report_review.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(reviewDown.replace(/^BEGIN;|COMMIT;\s*$/gu, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0033_local_pilot_report_review.up.sql'",
            );
            const uploadsDown = await readFile(
              new URL(
                '../pilot-migrations/0032_local_pilot_report_uploads.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(uploadsDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0032_local_pilot_report_uploads.up.sql'",
            );
            const jobsDown = await readFile(
              new URL(
                '../pilot-migrations/0031_local_pilot_background_jobs.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(jobsDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0031_local_pilot_background_jobs.up.sql'",
            );
            const knowledgeDown = await readFile(
              new URL(
                '../pilot-migrations/0030_local_pilot_knowledge_catalog.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(knowledgeDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0030_local_pilot_knowledge_catalog.up.sql'",
            );
            const objectWritesDown = await readFile(
              new URL(
                '../pilot-migrations/0029_local_pilot_report_object_writes.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(objectWritesDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0029_local_pilot_report_object_writes.up.sql'",
            );
            const sourceLocationsDown = await readFile(
              new URL(
                '../pilot-migrations/0028_local_pilot_report_source_locations.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(sourceLocationsDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0028_local_pilot_report_source_locations.up.sql'",
            );
            const recoveryDown = await readFile(
              new URL(
                '../pilot-migrations/0027_local_pilot_web_account_recovery.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(recoveryDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0027_local_pilot_web_account_recovery.up.sql'",
            );
            const privateReviewDown = await readFile(
              new URL(
                '../pilot-migrations/0026_local_pilot_admin_conversation_review.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(privateReviewDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0026_local_pilot_admin_conversation_review.up.sql'",
            );
            const passkeyDown = await readFile(
              new URL(
                '../pilot-migrations/0025_local_pilot_web_passkeys.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(passkeyDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0025_local_pilot_web_passkeys.up.sql'",
            );
            const claimDown = await readFile(
              new URL(
                '../pilot-migrations/0024_local_pilot_account_claims.down.sql',
                import.meta.url,
              ),
              'utf8',
            );
            await owner.query(claimDown.replace(/COMMIT;\s*$/u, ''));
            await owner.query(
              "DELETE FROM schema_migrations WHERE name = '0024_local_pilot_account_claims.up.sql'",
            );
            await expect(owner.query(accountRollback)).rejects.toMatchObject({
              code: '55000',
              message: 'existing account bindings must be preserved',
            });
            await owner.query('ROLLBACK');
            await owner.query(
              'ALTER TABLE local_pilot_members DISABLE TRIGGER local_pilot_member_account_sync',
            );
            await expect(
              assertLocalPilotRuntimeContract(runtimeProbe, coordinates),
            ).rejects.toEqual(new LocalPilotRuntimeAttestationError());
            await owner.query(
              'ALTER TABLE local_pilot_members ENABLE TRIGGER local_pilot_member_account_sync',
            );
            await assertLocalPilotRuntimeContract(runtimeProbe, coordinates);
          } finally {
            await owner.end();
          }
          await expect(
            runtimeProbe.query(
              `INSERT INTO local_pilot_households (id)
               VALUES ('00000000-0000-7000-8000-000000000024')`,
            ),
          ).rejects.toMatchObject({ code: '42501' });
        } finally {
          await runtimeProbe.end();
        }

        runtimePool = new Pool({ connectionString: runtimeUrl, max: 1 });
        const principals = new LocalPilotPrincipalTransactionPort(
          new PgIsolatedPrincipalTransactionPort(runtimePool),
          coordinates,
        );
        for (const memberId of [DESCRIPTOR.husbandMemberId, DESCRIPTOR.wifeMemberId]) {
          await expect(
            principals.withPrincipalTransaction(
              { householdId: DESCRIPTOR.householdId, memberId },
              async (transaction) => {
                const members = await transaction.query<{
                  id: string;
                  relationship: string;
                  role: string;
                  system_admin: boolean;
                }>(
                  `SELECT id, relationship, role, system_admin FROM local_pilot_members ORDER BY id`,
                );
                return members.rows;
              },
            ),
          ).resolves.toEqual([
            {
              id: memberId,
              relationship: memberId === DESCRIPTOR.husbandMemberId ? 'husband' : 'wife',
              role: memberId === DESCRIPTOR.husbandMemberId ? 'co_guardian' : 'primary_guardian',
              system_admin: memberId === DESCRIPTOR.husbandMemberId,
            },
          ]);
          expect(runtimePool.totalCount).toBe(0);
        }
      } finally {
        if (runtimePool !== undefined) await runtimePool.end().catch(() => undefined);
        if (adminConnected) {
          try {
            // A released client can still be closing its PostgreSQL session. Ordinary DROP
            // waits for it to exit and reports a leak instead of terminating the client.
            if (databaseCreated) await admin.query(`DROP DATABASE ${databaseName}`);
            if (runtimeCreated) await admin.query(`DROP ROLE ${runtimeRole}`);
            if (maintenanceCreated) await admin.query(`DROP ROLE ${maintenanceRole}`);
            if (issuerCreated) await admin.query(`DROP ROLE ${issuerRole}`);
            if (migratorCreated) await admin.query(`DROP ROLE ${migratorRole}`);
          } finally {
            await admin.end();
          }
        }
      }
    }, 120_000);
  },
);

async function expectDirectIdentity(client: Client, expectedRole: string): Promise<void> {
  const identity = await client.query<{ current_role: string; session_role: string }>(
    `SELECT current_user AS current_role, session_user AS session_role`,
  );
  expect(identity.rows).toEqual([{ current_role: expectedRole, session_role: expectedRole }]);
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

function validatedLocalLiveDatabaseUrl(value: string): LocalLiveDatabaseUrl {
  let url: URL;
  try {
    if (value !== value.trim()) throw new Error();
    url = new URL(value);
  } catch {
    throw new Error('Local pilot provisioning live test database URL is unsafe');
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
    throw new Error('Local pilot provisioning live test database URL is unsafe');
  }
  return url.toString() as LocalLiveDatabaseUrl;
}

function safeSqlIdentifier(value: string): SafeSqlIdentifier {
  if (!DATABASE_IDENTIFIER.test(value)) {
    throw new Error('Local pilot provisioning live test SQL identifier is unsafe');
  }
  return value as SafeSqlIdentifier;
}
