import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  createLocalPilotRuntimeDatabaseBundle,
  LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
  LOCAL_PILOT_RUNTIME_APPLICATION_NAME,
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
} from './index.js';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotRuntimeContract,
  LocalPilotMigrationError,
  LocalPilotPrincipalTransactionPort,
  LocalPilotRuntimeAttestationError,
  type LocalPilotDatabaseCoordinates,
} from './local-pilot-database.js';
import {
  rollbackMemberAuthority,
  rollbackGrowthAuthority,
  restorePreAccountTestFixture,
  rollbackMemberGovernance,
  rollbackReportAuthority,
} from './local-pilot-member-authority.test-support.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;

const HOUSEHOLD_A = '00000000-0000-7000-8000-000000000001';
const HOUSEHOLD_B = '00000000-0000-7000-8000-000000000002';
const MEMBER_A = '00000000-0000-7000-8000-000000000011';
const MEMBER_A_OTHER = '00000000-0000-7000-8000-000000000012';
const MEMBER_B = '00000000-0000-7000-8000-000000000013';
const MIGRATION_HOUSEHOLD = '00000000-0000-7000-8000-0000000000a1';
const MIGRATION_MEMBER = '00000000-0000-7000-8000-0000000000a2';
const TURN_A = '00000000-0000-7000-8000-000000000101';
const TURN_A_OTHER = '00000000-0000-7000-8000-000000000102';
const TURN_OWN_INSERT = '00000000-0000-7000-8000-000000000103';
const TURN_CROSS_INSERT = '00000000-0000-7000-8000-000000000104';
const ASQ_REPORT_A = '00000000-0000-7000-8000-000000000105';
const HEALTH_CORRECTION_ROOT = '00000000-0000-7000-8000-000000000114';
const HEALTH_CORRECTION = '00000000-0000-7000-8000-000000000115';
const HEALTH_REPORT = '00000000-0000-7000-8000-000000000113';
const ASQ_REPORT_A_RETEST = '00000000-0000-7000-8000-000000000106';
const BOOK_A = '00000000-0000-7000-8000-000000000107';
const READING_EVENT_A = '00000000-0000-7000-8000-000000000108';
const PRESENTATION_LIMIT_TURN = '00000000-0000-7000-8000-000000000109';
const ASQ_CORRECTION_ROOT = '00000000-0000-7000-8000-000000000110';
const ASQ_CORRECTION_ABANDONED = '00000000-0000-7000-8000-000000000111';
const ASQ_CORRECTION_RETRY = '00000000-0000-7000-8000-000000000112';
const PRESENTATION_LIMIT_CONVERSATION = '00000000-0000-7000-8000-000000000209';
const PRESENTATION_LIMIT_PROVIDER_CONFIGURATION = '00000000-0000-8000-8000-000000000309';

describe.skipIf(liveDatabaseUrl === undefined)(
  'standalone local-pilot credentialed database primitives on PostgreSQL 17',
  () => {
    it('migrates with direct credentials, attests fail closed, and isolates principal RLS data', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const suffix = randomBytes(8).toString('hex');
      const databaseName = `pa_pilot_credential_${suffix}`;
      const externalSchemaName = `pilot_external_${suffix}`;
      const schemaName = `pilot_${suffix}`;
      const missingSchemaName = `missing_${suffix}`;
      const migratorRole = `pilot_migrator_${suffix}`;
      const issuerRole = `pilot_issuer_${suffix}`;
      const maintenanceRole = `pilot_maintenance_${suffix}`;
      const runtimeRole = `pilot_runtime_${suffix}`;
      const ownerMemberRole = `pilot_owner_member_${suffix}`;
      const migratorPassword = `migrator_secret_canary_${randomBytes(18).toString('hex')}`;
      const issuerPassword = `issuer_secret_canary_${randomBytes(18).toString('hex')}`;
      const maintenancePassword = `maintenance_secret_canary_${randomBytes(18).toString('hex')}`;
      const runtimePassword = `runtime_secret_canary_${randomBytes(18).toString('hex')}`;
      const ownerMemberPassword = `owner_member_secret_canary_${randomBytes(18).toString('hex')}`;
      const wrongPassword = `wrong_secret_canary_${randomBytes(18).toString('hex')}`;
      const secrets = [
        migratorPassword,
        issuerPassword,
        maintenancePassword,
        runtimePassword,
        ownerMemberPassword,
        wrongPassword,
      ] as const;
      const coordinates = Object.freeze({ issuerRole, maintenanceRole, runtimeRole, schemaName });
      const admin = new Client({ connectionString: liveDatabaseUrl });
      let adminConnected = false;
      let databaseCreated = false;
      let migratorCreated = false;
      let issuerCreated = false;
      let maintenanceCreated = false;
      let runtimeCreated = false;
      let ownerMemberCreated = false;
      let migrator: Client | undefined;
      let fixtureAdmin: Client | undefined;
      let runtimePool: Pool | undefined;

      try {
        await admin.connect();
        adminConnected = true;
        const adminIdentity = await admin.query<{ role_name: string }>(
          `SELECT current_user AS role_name`,
        );
        const highPrivilegeRuntimeRole = adminIdentity.rows[0]!.role_name;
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
        await admin.query(
          `CREATE ROLE ${ownerMemberRole}
             WITH LOGIN PASSWORD ${sqlLiteral(ownerMemberPassword)}
             NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
             INHERIT NOREPLICATION`,
        );
        ownerMemberCreated = true;
        await admin.query(`CREATE DATABASE ${databaseName} OWNER ${migratorRole}`);
        databaseCreated = true;
        await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${databaseName} FROM PUBLIC`);
        await admin.query(
          `GRANT CONNECT ON DATABASE ${databaseName} TO ${migratorRole}, ${issuerRole}, ${maintenanceRole}, ${runtimeRole}`,
        );

        const wrongPasswordFailure = await captureClientConnectFailure(
          new Client({
            connectionString: credentialDatabaseUrl(
              liveDatabaseUrl,
              databaseName,
              runtimeRole,
              wrongPassword,
              schemaName,
            ),
          }),
        );
        expect(wrongPasswordFailure).toBeDefined();
        expectSecretsRedacted(wrongPasswordFailure, secrets);

        const bootstrap = new Client({
          connectionString: credentialDatabaseUrl(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            'pg_catalog',
          ),
        });
        await bootstrap.connect();
        try {
          await expectDirectIdentity(bootstrap, migratorRole);
          await bootstrap.query(`CREATE SCHEMA ${schemaName} AUTHORIZATION ${migratorRole}`);
          await bootstrap.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC`);

          const initialSchemaAcl = await readSchemaAcl(bootstrap, schemaName);
          for (const [grantedRole, memberRole] of [
            [migratorRole, ownerMemberRole],
            [ownerMemberRole, migratorRole],
          ] as const) {
            await admin.query(`GRANT ${grantedRole} TO ${memberRole} WITH ADMIN OPTION`);
            try {
              const membership = await readMembershipEdge(admin, grantedRole, memberRole);
              expect(membership).toMatchObject({ admin_option: true });
              expect(typeof membership?.inherit_option).toBe('boolean');
              expect(typeof membership?.set_option).toBe('boolean');
              await expectRejectedMigrationAttempt(
                liveDatabaseUrl,
                databaseName,
                migratorRole,
                migratorPassword,
                schemaName,
                coordinates,
                secrets,
              );
              await expectNoLedgerOrSchemaAclChange(bootstrap, schemaName, initialSchemaAcl);
            } finally {
              await admin.query(`REVOKE ${grantedRole} FROM ${memberRole}`);
            }
          }
          await expectRejectedMigrationAttempt(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            schemaName,
            {
              issuerRole,
              maintenanceRole,
              runtimeRole: `missing_runtime_${suffix}`,
              schemaName,
            },
            secrets,
          );
          await expectNoLedgerOrSchemaAclChange(bootstrap, schemaName, initialSchemaAcl);

          await expectRejectedMigrationAttempt(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            schemaName,
            { issuerRole, maintenanceRole, runtimeRole: highPrivilegeRuntimeRole, schemaName },
            secrets,
          );
          await expectNoLedgerOrSchemaAclChange(bootstrap, schemaName, initialSchemaAcl);

          await bootstrap.query(
            `CREATE TABLE ${schemaName}.local_pilot_intruder (id integer PRIMARY KEY)`,
          );
          const intruderAcl = await bootstrap.query<{ acl: string | null }>(
            `SELECT relation.relacl::text AS acl
             FROM pg_catalog.pg_class AS relation
             WHERE relation.oid = $1::pg_catalog.regclass`,
            [`${schemaName}.local_pilot_intruder`],
          );
          await expectRejectedMigrationAttempt(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            schemaName,
            coordinates,
            secrets,
          );
          await expectNoLedgerOrSchemaAclChange(bootstrap, schemaName, initialSchemaAcl);
          const intruderAfter = await bootstrap.query<{ acl: string | null }>(
            `SELECT relation.relacl::text AS acl
             FROM pg_catalog.pg_class AS relation
             WHERE relation.oid = $1::pg_catalog.regclass`,
            [`${schemaName}.local_pilot_intruder`],
          );
          expect(intruderAfter.rows).toEqual(intruderAcl.rows);
          await bootstrap.query(`DROP TABLE ${schemaName}.local_pilot_intruder`);

          // The runtime can be made to resolve the target schema temporarily,
          // but it is not the schema owner and must fail before the migration
          // runner creates or reads its ledger.
          await bootstrap.query(`GRANT USAGE ON SCHEMA ${schemaName} TO ${runtimeRole}`);
          const wrongMigratorPool = new Pool({
            connectionString: credentialDatabaseUrl(
              liveDatabaseUrl,
              databaseName,
              runtimeRole,
              runtimePassword,
              schemaName,
            ),
            max: 1,
          });
          try {
            const failure = await captureFailure(
              applyLocalPilotSqlMigrations(wrongMigratorPool, coordinates),
            );
            expectFixedMigrationFailure(failure, secrets);
          } finally {
            await wrongMigratorPool.end();
          }
          const ledger = await bootstrap.query<{ ledger: string | null }>(
            `SELECT pg_catalog.to_regclass($1) AS ledger`,
            [`${schemaName}.schema_migrations`],
          );
          expect(ledger.rows).toEqual([{ ledger: null }]);
          await bootstrap.query(`REVOKE USAGE ON SCHEMA ${schemaName} FROM ${runtimeRole}`);
        } finally {
          await bootstrap.end();
        }

        const invalidCoordinatesPool = new Pool({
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
          const failure = await captureFailure(
            applyLocalPilotSqlMigrations(invalidCoordinatesPool, {
              issuerRole,
              maintenanceRole,
              runtimeRole,
              schemaName: missingSchemaName,
            }),
          );
          expectFixedMigrationFailure(failure, secrets);
        } finally {
          await invalidCoordinatesPool.end();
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

        migrator = new Client({
          connectionString: credentialDatabaseUrl(
            liveDatabaseUrl,
            databaseName,
            migratorRole,
            migratorPassword,
            schemaName,
          ),
        });
        await migrator.connect();
        await expectDirectIdentity(migrator, migratorRole);

        const installedPurgeFunction = await migrator.query<{
          definition_is_present: boolean;
          normalized_sha256: string;
        }>(
          `SELECT pg_catalog.pg_get_functiondef(routine.oid) IS NOT NULL AS definition_is_present,
                  pg_catalog.encode(
                    pg_catalog.sha256(
                      pg_catalog.convert_to(
                        pg_catalog.replace(
                          pg_catalog.replace(
                            pg_catalog.replace(
                              pg_catalog.btrim(pg_catalog.regexp_replace(
                                routine.prosrc, '[[:space:]]+', ' ', 'g'
                              )),
                              $1 || '.',
                              '<schema>.'
                            ),
                            pg_catalog.quote_literal($2),
                            '<maintenance>'
                          ),
                          pg_catalog.quote_literal(pg_catalog.pg_get_userbyid(namespace.nspowner)),
                          '<owner>'
                        ),
                        'UTF8'
                      )
                    ),
                    'hex'
                  ) AS normalized_sha256
           FROM pg_catalog.pg_proc AS routine
           JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = routine.pronamespace
           WHERE namespace.nspname = $1
             AND routine.proname = 'pa_local_pilot_apply_purge_watermark'`,
          [schemaName, maintenanceRole],
        );
        expect(installedPurgeFunction.rows).toEqual([
          {
            definition_is_present: true,
            normalized_sha256: '94c8b907930d8012083a0980575c483d7e0d5c2147d7d449b8f4657c86f0bb43',
          },
        ]);
        const installedState = await readInstalledMigrationState(migrator, schemaName);
        const rerunPool = new Pool({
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
          await expect(applyLocalPilotSqlMigrations(rerunPool, coordinates)).resolves.toEqual([]);
          expect(rerunPool.totalCount).toBe(0);
        } finally {
          await rerunPool.end();
        }
        await expect(readInstalledMigrationState(migrator, schemaName)).resolves.toEqual(
          installedState,
        );

        fixtureAdmin = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
        });
        await fixtureAdmin.connect();
        await seedPilotData(fixtureAdmin);
        for (const [role, systemAdmin, code] of [
          ['primary_guardian', false, '23505'],
          ['caregiver', true, '23514'],
          ['unknown', false, '23514'],
        ] as const) {
          await expect(
            fixtureAdmin.query(
              'INSERT INTO local_pilot_members (id, household_id, role, system_admin) VALUES ($1,$2,$3,$4)',
              [MIGRATION_MEMBER, HOUSEHOLD_A, role, systemAdmin],
            ),
          ).rejects.toMatchObject({ code });
        }

        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        await admin.query(
          `ALTER ROLE ${maintenanceRole} IN DATABASE ${databaseName}
           SET statement_timeout = '1s'`,
        );
        try {
          const roleSettingFailure = await captureFailure(
            directRuntimeContract(
              liveDatabaseUrl,
              databaseName,
              runtimeRole,
              runtimePassword,
              schemaName,
              coordinates,
            ),
          );
          expectFixedRuntimeFailure(roleSettingFailure, secrets);
        } finally {
          await admin.query(
            `ALTER ROLE ${maintenanceRole} IN DATABASE ${databaseName}
             RESET statement_timeout`,
          );
        }
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        const runtimeBundleUrl = credentialDatabaseUrlWithoutOptions(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
        );
        const parsedRuntimeBundleUrl = new URL(runtimeBundleUrl);
        const runtimeBundleProtector = new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'pilot-active',
          fingerprintKeyId: 'pilot-fingerprint',
          keys: [
            { keyId: 'pilot-active', masterKey: Buffer.alloc(32, 71) },
            { keyId: 'pilot-fingerprint', masterKey: Buffer.alloc(32, 72) },
          ],
        });
        try {
          const runtimeBundle = await createLocalPilotRuntimeDatabaseBundle({
            databaseUrl: runtimeBundleUrl,
            coordinates,
            deployment: {
              host: parsedRuntimeBundleUrl.hostname,
              port: Number(parsedRuntimeBundleUrl.port),
              databaseName,
            },
            fieldProtector: runtimeBundleProtector,
            replyPolicy: Object.freeze({
              purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
              evaluate: async () => 'fixed local live reply',
            }),
          });
          try {
            const own = { householdId: HOUSEHOLD_A, memberId: MEMBER_A };
            await expect(runtimeBundle.turns.getActiveMemberAuthority(own)).resolves.toEqual({
              role: 'co_guardian',
              systemAdmin: true,
            });
            await expect(
              runtimeBundle.turns.getActiveMemberAuthority({
                householdId: HOUSEHOLD_B,
                memberId: MEMBER_A,
              }),
            ).resolves.toBeUndefined();
            const asqSource = Buffer.concat([
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
              Buffer.from('postgresql-17-live-asq3-source'),
            ]);
            const asqReport = {
              questionnaireIntervalMonths: 12 as const,
              assessmentDate: '2025-05-20',
              domains: {
                communication: { score: 45, result: 'on_schedule' as const },
                grossMotor: { score: 35, result: 'monitoring' as const },
                fineMotor: { score: 30, result: 'monitoring' as const },
                problemSolving: { score: 50, result: 'on_schedule' as const },
                personalSocial: { score: 25, result: 'below_cutoff' as const },
              },
              notes: 'PostgreSQL 17 live lifecycle',
            };
            await expect(
              runtimeBundle.asq3Reports.createDraft({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                reportId: ASQ_REPORT_A,
                report: asqReport,
                source: {
                  filename: 'asq3-live.png',
                  mediaType: 'image/png',
                  bytes: new Uint8Array(asqSource),
                },
              }),
            ).resolves.toMatchObject({ reportId: ASQ_REPORT_A, version: 1, status: 'draft' });
            await fixtureAdmin.query(
              "UPDATE local_pilot_members SET role = 'caregiver', system_admin = false WHERE id = $1",
              [MEMBER_A],
            );
            await expect(
              runtimeBundle.asq3Reports.confirmDraft({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                reportId: ASQ_REPORT_A,
                expectedVersion: 1,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_ASQ3_REPORT_AUTHORITY_UNAVAILABLE' });
            await expect(
              runtimeBundle.asq3Reports.getSource({ principal: own, reportId: ASQ_REPORT_A }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_ASQ3_REPORT_AUTHORITY_UNAVAILABLE' });
            await fixtureAdmin.query(
              "UPDATE local_pilot_members SET role = 'co_guardian', system_admin = true WHERE id = $1",
              [MEMBER_A],
            );
            await expect(
              runtimeBundle.asq3Reports.list({
                principal: { householdId: HOUSEHOLD_B, memberId: MEMBER_B },
              }),
            ).resolves.toEqual([]);
            await expect(
              runtimeBundle.asq3Reports.getSource({
                principal: { householdId: HOUSEHOLD_B, memberId: MEMBER_B },
                reportId: ASQ_REPORT_A,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_ASQ3_REPORT_NOT_FOUND' });
            const confirmedAsq = await runtimeBundle.asq3Reports.confirmDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              reportId: ASQ_REPORT_A,
              expectedVersion: 1,
            });
            expect(confirmedAsq).toMatchObject({
              reportId: ASQ_REPORT_A,
              version: 2,
              status: 'confirmed',
              report: asqReport,
            });
            const downloadedAsq = await runtimeBundle.asq3Reports.getSource({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              reportId: ASQ_REPORT_A,
            });
            expect(Buffer.from(downloadedAsq.bytes)).toEqual(asqSource);
            await expect(
              runtimeBundle.asq3Reports.deactivateConfirmed({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                reportId: ASQ_REPORT_A,
                expectedVersion: 2,
              }),
            ).resolves.toMatchObject({ version: 3, status: 'superseded' });
            await runtimeBundle.asq3Reports.createDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              reportId: ASQ_REPORT_A_RETEST,
              report: { ...asqReport, assessmentDate: '2025-05-27' },
              source: {
                filename: 'asq3-live-retest.png',
                mediaType: 'image/png',
                bytes: new Uint8Array(asqSource),
              },
            });
            await expect(
              runtimeBundle.asq3Reports.discardDraft({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                reportId: ASQ_REPORT_A_RETEST,
                expectedVersion: 1,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_ASQ3_REPORT_AUTHORITY_UNAVAILABLE' });

            await expect(
              runtimeBundle.asq3Reports.discardDraft({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
                reportId: ASQ_REPORT_A_RETEST,
                expectedVersion: 1,
              }),
            ).resolves.toMatchObject({ version: 2, status: 'superseded' });

            const correctionRootDraft = await runtimeBundle.asq3Reports.createDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              reportId: ASQ_CORRECTION_ROOT,
              report: {
                ...asqReport,
                assessmentDate: '2025-06-01',
                notes: '修订链真实数据库根记录',
              },
              source: {
                filename: 'asq3-correction-root.png',
                mediaType: 'image/png',
                bytes: new Uint8Array(asqSource),
              },
            });
            const correctionRoot = await runtimeBundle.asq3Reports.confirmDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              reportId: ASQ_CORRECTION_ROOT,
              expectedVersion: correctionRootDraft.version,
            });
            await fixtureAdmin.query(
              "UPDATE local_pilot_members SET role = 'caregiver', system_admin = false WHERE id = $1",
              [MEMBER_A],
            );
            const correctionInput = {
              principal: own,
              reportId: ASQ_CORRECTION_ABANDONED,
              correctsReportId: ASQ_CORRECTION_ROOT,
              expectedVersion: correctionRoot.version,
              report: { ...correctionRoot.report, notes: '新原件对应的观察' },
            };
            await expect(
              runtimeBundle.asq3Reports.createCorrectionDraft(correctionInput),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_ASQ3_REPORT_AUTHORITY_UNAVAILABLE' });
            const abandonedCorrection = await runtimeBundle.asq3Reports.createCorrectionDraft({
              ...correctionInput,
              source: {
                filename: 'replacement.png',
                mediaType: 'image/png',
                bytes: new Uint8Array(asqSource),
              },
            });
            await fixtureAdmin.query(
              "UPDATE local_pilot_members SET role = 'co_guardian', system_admin = true WHERE id = $1",
              [MEMBER_A],
            );
            await expect(
              runtimeBundle.asq3Reports.discardDraft({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
                reportId: ASQ_CORRECTION_ABANDONED,
                expectedVersion: abandonedCorrection.version,
              }),
            ).resolves.toMatchObject({
              revisionNumber: 2,
              status: 'superseded',
              retirementReason: 'discarded_draft',
              isCurrent: false,
            });
            const retryCorrection = await runtimeBundle.asq3Reports.createCorrectionDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              reportId: ASQ_CORRECTION_RETRY,
              correctsReportId: ASQ_CORRECTION_ROOT,
              expectedVersion: correctionRoot.version,
              report: {
                ...correctionRoot.report,
                notes: '主监护人创建、辅助监护人确认的第二次修正',
              },
            });
            expect(retryCorrection).toMatchObject({
              lineageRootId: ASQ_CORRECTION_ROOT,
              correctsId: ASQ_CORRECTION_ROOT,
              revisionNumber: 3,
              status: 'draft',
              isCurrent: false,
            });
            // A successor can be confirmed by someone other than the predecessor's confirmer.
            const originalAsq = await readReportEvidence(fixtureAdmin, ASQ_CORRECTION_ROOT);
            expect(originalAsq).toMatchObject({ confirmer: MEMBER_A_OTHER, is_current: true });
            await expect(
              runtimeBundle.asq3Reports.confirmDraft({
                principal: own,
                reportId: ASQ_CORRECTION_RETRY,
                expectedVersion: retryCorrection.version,
              }),
            ).resolves.toMatchObject({
              lineageRootId: ASQ_CORRECTION_ROOT,
              correctsId: ASQ_CORRECTION_ROOT,
              revisionNumber: 3,
              status: 'confirmed',
              isCurrent: true,
            });
            await expect(readReportEvidence(fixtureAdmin, ASQ_CORRECTION_ROOT)).resolves.toEqual({
              ...originalAsq,
              is_current: false,
            });
            await expect(
              readReportEvidence(fixtureAdmin, ASQ_CORRECTION_RETRY),
            ).resolves.toMatchObject({ confirmer: MEMBER_A, is_current: true });

            const lineageGuardPool = new Pool({
              connectionString: credentialDatabaseUrl(
                liveDatabaseUrl,
                databaseName,
                runtimeRole,
                runtimePassword,
                schemaName,
              ),
              max: 1,
            });
            try {
              const lineageTransactions = new LocalPilotPrincipalTransactionPort(
                new PgIsolatedPrincipalTransactionPort(lineageGuardPool),
                coordinates,
              );
              const otherHousehold = { householdId: HOUSEHOLD_B, memberId: MEMBER_B };
              const primary = { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER };
              const sourceAvailable = (principal: typeof own, documentType: string) =>
                lineageTransactions.withPrincipalTransaction(
                  principal,
                  async (transaction) =>
                    (
                      await transaction.query<{ visible: boolean }>(
                        'SELECT pa_local_pilot_read_report_source($1,$2) IS NOT NULL AS visible',
                        [ASQ_CORRECTION_ROOT, documentType],
                      )
                    ).rows[0]?.visible,
                );
              for (const guardian of [own, primary]) {
                await expect(sourceAvailable(guardian, 'asq3_report')).resolves.toBe(true);
                await expect(
                  lineageTransactions.withPrincipalTransaction(guardian, (transaction) =>
                    transaction.query(
                      'SELECT source_ciphertext FROM local_pilot_asq3_reports WHERE id = $1',
                      [ASQ_CORRECTION_ROOT],
                    ),
                  ),
                ).rejects.toMatchObject({ code: '42501' });
              }
              await expect(sourceAvailable(own, 'child_health_exam')).resolves.toBe(false);
              await expect(sourceAvailable(otherHousehold, 'asq3_report')).resolves.toBe(false);
              await fixtureAdmin.query(
                "UPDATE local_pilot_members SET role = 'caregiver', system_admin = false WHERE id = $1",
                [own.memberId],
              );
              await expect(sourceAvailable(own, 'asq3_report')).resolves.toBe(false);
              await fixtureAdmin.query(
                "UPDATE local_pilot_members SET role = 'co_guardian', system_admin = true, status = 'revoked', revoked_at = now() WHERE id = $1",
                [own.memberId],
              );
              await expect(sourceAvailable(own, 'asq3_report')).resolves.toBe(false);
              await fixtureAdmin.query(
                "UPDATE local_pilot_members SET status = 'active', revoked_at = null WHERE id = $1",
                [own.memberId],
              );
              const directLeafDelete = await lineageTransactions.withPrincipalTransaction(
                primary,
                (transaction) =>
                  transaction.query(
                    'DELETE FROM local_pilot_asq3_reports WHERE id = $1 RETURNING id',
                    [ASQ_CORRECTION_RETRY],
                  ),
              );
              expect(directLeafDelete.rowCount).toBe(0);
              const historicalDeactivationFailure = await captureFailure(
                lineageTransactions.withPrincipalTransaction(
                  { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
                  async (transaction) =>
                    await transaction.query(
                      `UPDATE local_pilot_asq3_reports
                       SET status = 'superseded', version = version + 1,
                           is_current = false,
                           retirement_reason = 'deactivated_confirmed',
                           retired_at = statement_timestamp(),
                           retired_by_member_id = $3,
                           updated_at = statement_timestamp()
                       WHERE household_id = $1 AND id = $2 AND status = 'confirmed'`,
                      [HOUSEHOLD_A, ASQ_CORRECTION_ROOT, MEMBER_A_OTHER],
                    ),
                ),
              );
              expect(historicalDeactivationFailure).toMatchObject({ code: '23514' });
            } finally {
              await lineageGuardPool.end();
            }

            const healthDraft = await runtimeBundle.healthExams.createDraft({
              principal: own,
              examId: HEALTH_REPORT,
              exam: {
                examDate: '2025-06-01',
                ageMonths: 12,
                measurements: {
                  heightCm: 75,
                  weightKg: 9.5,
                  headCircumferenceCm: 45,
                  teethCount: 6,
                },
                assessment: '合成体检记录',
                followUpDate: null,
              },
              source: {
                filename: 'exam.png',
                mediaType: 'image/png',
                bytes: new Uint8Array(asqSource),
              },
            });
            const healthConfirmed = await runtimeBundle.healthExams.confirmDraft({
              principal: own,
              examId: HEALTH_REPORT,
              expectedVersion: healthDraft.version,
            });
            const primaryGuardian = { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER };
            const healthRoot = await runtimeBundle.healthExams.createDraft({
              principal: own,
              examId: HEALTH_CORRECTION_ROOT,
              exam: healthDraft.exam,
              source: {
                filename: 'initial.png',
                mediaType: 'image/png',
                bytes: new Uint8Array(asqSource),
              },
            });
            const oldExam = await runtimeBundle.healthExams.confirmDraft({
              principal: own,
              examId: healthRoot.examId,
              expectedVersion: healthRoot.version,
            });
            const originalExam = await readReportEvidence(fixtureAdmin, oldExam.examId);
            expect(originalExam).toMatchObject({ confirmer: MEMBER_A, is_current: true });
            const correctedExam = await runtimeBundle.healthExams.createCorrectionDraft({
              principal: primaryGuardian,
              examId: HEALTH_CORRECTION,
              correctsExamId: oldExam.examId,
              expectedVersion: oldExam.version,
              exam: { ...oldExam.exam, assessment: '合成体检修订' },
            });
            await runtimeBundle.healthExams.confirmDraft({
              principal: primaryGuardian,
              examId: correctedExam.examId,
              expectedVersion: correctedExam.version,
            });
            await expect(readReportEvidence(fixtureAdmin, oldExam.examId)).resolves.toEqual({
              ...originalExam,
              is_current: false,
            });
            await expect(
              readReportEvidence(fixtureAdmin, correctedExam.examId),
            ).resolves.toMatchObject({ confirmer: MEMBER_A_OTHER, is_current: true });
            const healthInactive = await runtimeBundle.healthExams.deactivateConfirmed({
              principal: own,
              examId: HEALTH_REPORT,
              expectedVersion: healthConfirmed.version,
            });
            await expect(
              runtimeBundle.healthExams.deleteExam({
                principal: own,
                examId: HEALTH_REPORT,
                expectedVersion: healthInactive.version,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_HEALTH_EXAM_AUTHORITY_UNAVAILABLE' });
            await expect(
              runtimeBundle.healthExams.deleteExam({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
                examId: HEALTH_REPORT,
                expectedVersion: healthInactive.version,
              }),
            ).resolves.toBeUndefined();

            const profileDraft = await runtimeBundle.childProfiles.saveDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              expectedVersion: 0,
              profile: {
                nickname: '小满',
                birthDate: '2024-05-20',
                observedAt: '2026-09-01',
                interests: ['音乐', '积木'],
                routineNotes: '午睡后喝水',
              },
            });
            expect(profileDraft).toMatchObject({
              version: 1,
              draft: { status: 'draft', profile: { nickname: '小满' } },
            });
            const directProfilePool = new Pool({
              connectionString: credentialDatabaseUrl(
                liveDatabaseUrl,
                databaseName,
                runtimeRole,
                runtimePassword,
                schemaName,
              ),
              max: 1,
            });
            try {
              const directProfileTransactions = new LocalPilotPrincipalTransactionPort(
                new PgIsolatedPrincipalTransactionPort(directProfilePool),
                coordinates,
              );
              await expect(
                directProfileTransactions.withPrincipalTransaction(
                  { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                  async (transaction) =>
                    await transaction.query(
                      'UPDATE local_pilot_members SET role = $2, system_admin = true WHERE id = $1',
                      [MEMBER_A, 'primary_guardian'],
                    ),
                ),
              ).rejects.toMatchObject({ code: '42501' });
              const forgedConfirmationFailure = await captureFailure(
                directProfileTransactions.withPrincipalTransaction(
                  { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                  async (transaction) =>
                    await transaction.query(
                      `UPDATE local_pilot_child_profile_revisions
                       SET status = 'confirmed', confirmed_by_member_id = $3,
                           confirmed_at = statement_timestamp(),
                           updated_at = statement_timestamp()
                       WHERE household_id = $1 AND version = $2 AND status = 'draft'`,
                      [HOUSEHOLD_A, 1, MEMBER_A_OTHER],
                    ),
                ),
              );
              expect(forgedConfirmationFailure).toMatchObject({ code: '23514' });
            } finally {
              await directProfilePool.end();
            }
            await expect(
              runtimeBundle.childProfiles.getState({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              }),
            ).resolves.toMatchObject({ version: 1, draft: { status: 'draft' } });
            const profileConfirmed = await runtimeBundle.childProfiles.confirmDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              expectedVersion: 1,
            });
            expect(profileConfirmed).toMatchObject({
              version: 1,
              confirmed: { status: 'confirmed', profile: { nickname: '小满' } },
            });
            await expect(
              runtimeBundle.childProfiles.getConfirmed({
                householdId: HOUSEHOLD_A,
                memberId: MEMBER_A,
              }),
            ).resolves.toEqual(profileConfirmed.confirmed);

            const replacementDraft = await runtimeBundle.childProfiles.saveDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              expectedVersion: 1,
              profile: {
                nickname: '小满',
                birthDate: '2024-05-20',
                observedAt: '2026-09-02',
                interests: ['音乐', '积木', '绘本'],
                routineNotes: '午睡后喝水，晚上读绘本',
              },
            });
            expect(replacementDraft).toMatchObject({
              version: 2,
              draft: { version: 2, status: 'draft' },
              confirmed: { version: 1, status: 'confirmed' },
              history: [
                { version: 2, status: 'draft' },
                { version: 1, status: 'confirmed' },
              ],
            });
            const deactivated = await runtimeBundle.childProfiles.deactivateConfirmed({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              expectedVersion: 1,
            });
            expect(deactivated).toMatchObject({
              version: 2,
              draft: { version: 2, status: 'draft' },
              history: [
                { version: 2, status: 'draft' },
                {
                  version: 1,
                  status: 'superseded',
                  retirementReason: 'deactivated_confirmed',
                },
              ],
            });
            expect(deactivated).not.toHaveProperty('confirmed');
            await expect(
              runtimeBundle.childProfiles.deactivateConfirmed({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
                expectedVersion: 1,
              }),
            ).resolves.toEqual(deactivated);
            const discarded = await runtimeBundle.childProfiles.discardDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              expectedVersion: 2,
            });
            expect(discarded).toMatchObject({
              version: 2,
              history: [
                { version: 2, status: 'superseded', retirementReason: 'discarded_draft' },
                {
                  version: 1,
                  status: 'superseded',
                  retirementReason: 'deactivated_confirmed',
                },
              ],
            });
            expect(discarded).not.toHaveProperty('draft');
            expect(discarded).not.toHaveProperty('confirmed');

            await runtimeBundle.childProfiles.saveDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              expectedVersion: 2,
              profile: {
                nickname: '小满',
                birthDate: '2024-05-20',
                observedAt: '2026-09-03',
                interests: ['音乐', '积木', '绘本'],
                routineNotes: '用于验证无损降级拒绝',
              },
            });
            await runtimeBundle.childProfiles.confirmDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              expectedVersion: 3,
            });

            const sharedBook = await runtimeBundle.books.create({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              bookId: BOOK_A,
              idempotencyKey: 'live-book-create-01',
              book: {
                title: '共享阅读回归绘本',
                subtitle: null,
                authors: ['Live Test Author'],
                translators: [],
                illustrators: [],
                publisher: null,
                publishedOn: null,
                edition: null,
                binding: null,
                pageCount: null,
                language: 'zh-CN',
                isbn10: null,
                isbn13: null,
                series: null,
                volumeNumber: null,
                subjects: [],
                bookType: '绘本',
                recommendedAge: { minimumMonths: 12, maximumMonths: 48 },
                description: null,
                coverUrl: null,
                acquiredOn: null,
                acquisitionMethod: null,
                tags: [],
                notes: null,
                catalogSource: null,
                fieldSources: [],
              },
            });
            expect(sharedBook).toMatchObject({
              bookId: BOOK_A,
              version: 1,
              status: 'active',
              book: { title: '共享阅读回归绘本' },
            });

            const readingEventData = Object.freeze({
              occurredOn: '2025-05-21',
              goalId: null,
              readingMode: 'co_reading' as const,
              observationStage: 'exploring' as const,
              comprehensionSignals: Object.freeze(['recognition'] as const),
              notes: '丈夫记录，妻子可读取',
            });
            const sharedReadingEvent = await runtimeBundle.books.createReadingEvent({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              bookId: BOOK_A,
              eventId: READING_EVENT_A,
              idempotencyKey: 'live-reading-event-01',
              data: readingEventData,
            });
            expect(sharedReadingEvent).toMatchObject({
              eventId: READING_EVENT_A,
              bookId: BOOK_A,
              version: 1,
              event: readingEventData,
            });
            expect(sharedReadingEvent.event.occurredOn).toBe('2025-05-21');

            const spouseReadingEvents = await runtimeBundle.books.listReadingEvents({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              bookId: BOOK_A,
            });
            expect(spouseReadingEvents.items).toHaveLength(1);
            expect(spouseReadingEvents.items[0]).toMatchObject({
              eventId: READING_EVENT_A,
              bookId: BOOK_A,
              event: readingEventData,
            });
            expect(spouseReadingEvents.items[0]?.event.occurredOn).toBe('2025-05-21');

            await expect(
              runtimeBundle.books.deleteBook({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
                bookId: BOOK_A,
                expectedVersion: 1,
                confirmCascade: true,
              }),
            ).resolves.toBeUndefined();
            await fixtureAdmin.query(
              `DELETE FROM local_pilot_child_profile_revisions
               WHERE household_id = $1 AND status = 'superseded'`,
              [HOUSEHOLD_A],
            );

            const reviewCandidates = [ASQ_REPORT_A, ASQ_REPORT_A_RETEST, ASQ_CORRECTION_ROOT].map(
              (subjectId) => ({
                subjectKind: 'health_exam' as const,
                subjectId,
                subjectVersion: 1,
                action: 'review_health_exam' as const,
                requiredRole: 'family_steward' as const,
              }),
            );
            const reviewPrincipal = { householdId: HOUSEHOLD_A, memberId: MEMBER_A };
            const staleReviewLease = await runtimeBundle.reviewWorkItems.claimSnapshot({
              principal: reviewPrincipal,
            });
            const reviewLease = await runtimeBundle.reviewWorkItems.claimSnapshot({
              principal: reviewPrincipal,
            });
            expect(reviewLease.leaseId).toBe(staleReviewLease.leaseId + 1);
            await expect(
              runtimeBundle.reviewWorkItems.reconcile({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                leaseId: reviewLease.leaseId,
                candidates: reviewCandidates,
                completeSubjectKinds: ['health_exam'],
              }),
            ).resolves.toMatchObject({
              applied: true,
              changedCount: 3,
              closedCount: 0,
              openCount: 3,
            });
            await expect(
              runtimeBundle.reviewWorkItems.reconcile({
                principal: reviewPrincipal,
                leaseId: staleReviewLease.leaseId,
                candidates: [],
                completeSubjectKinds: ['health_exam'],
              }),
            ).resolves.toEqual({ applied: false, changedCount: 0, closedCount: 0, openCount: 3 });
            const firstReviewPage = await runtimeBundle.reviewWorkItems.list({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              status: 'open',
              limit: 1,
            });
            expect(firstReviewPage.items).toHaveLength(1);
            if (firstReviewPage.nextCursor === undefined) {
              throw new Error('expected first review page cursor');
            }
            const secondReviewPage = await runtimeBundle.reviewWorkItems.list({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              status: 'open',
              limit: 1,
              cursor: firstReviewPage.nextCursor,
            });
            expect(secondReviewPage.items).toHaveLength(1);
            if (secondReviewPage.nextCursor === undefined) {
              throw new Error('expected second review page cursor');
            }
            const thirdReviewPage = await runtimeBundle.reviewWorkItems.list({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              status: 'open',
              limit: 1,
              cursor: secondReviewPage.nextCursor,
            });
            expect(thirdReviewPage.items).toHaveLength(1);
            expect(thirdReviewPage.nextCursor).toBeUndefined();
            expect(
              new Set(
                [firstReviewPage, secondReviewPage, thirdReviewPage].flatMap(({ items }) =>
                  items.map(({ itemId }) => itemId),
                ),
              ).size,
            ).toBe(3);

            const firstReviewItemId = firstReviewPage.items[0]!.itemId;
            await runtimeBundle.reviewWorkItems.markRead({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              itemId: firstReviewItemId,
            });
            await runtimeBundle.reviewWorkItems.markRead({
              principal: reviewPrincipal,
              itemId: firstReviewItemId,
            });
            const husbandReviews = await runtimeBundle.reviewWorkItems.list({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              status: 'open',
            });
            const wifeReviews = await runtimeBundle.reviewWorkItems.list({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
              status: 'open',
            });
            expect(
              husbandReviews.items.find(({ itemId }) => itemId === firstReviewItemId)?.isRead,
            ).toBe(true);
            expect(
              wifeReviews.items.find(({ itemId }) => itemId === firstReviewItemId)?.isRead,
            ).toBe(false);
            const directReviewPool = new Pool({
              connectionString: credentialDatabaseUrl(
                liveDatabaseUrl,
                databaseName,
                runtimeRole,
                runtimePassword,
                schemaName,
              ),
              max: 1,
            });
            try {
              const directReviews = new LocalPilotPrincipalTransactionPort(
                new PgIsolatedPrincipalTransactionPort(directReviewPool),
                coordinates,
              );
              for (const [householdId, itemId, memberId] of [
                [HOUSEHOLD_A, TURN_CROSS_INSERT, MEMBER_A],
                [HOUSEHOLD_A, firstReviewItemId, MEMBER_A_OTHER],
                [HOUSEHOLD_B, firstReviewItemId, MEMBER_A],
              ]) {
                await expect(
                  directReviews.withPrincipalTransaction(
                    reviewPrincipal,
                    async (transaction) =>
                      await transaction.query(
                        `INSERT INTO local_pilot_review_work_item_reads
                       (household_id, item_id, member_id) VALUES ($1, $2, $3)`,
                        [householdId, itemId, memberId],
                      ),
                  ),
                ).rejects.toMatchObject({ code: '42501' });
              }
              await expect(
                directReviews.withPrincipalTransaction(
                  reviewPrincipal,
                  async (transaction) =>
                    await transaction.query(
                      `UPDATE local_pilot_review_work_items SET subject_version = 2
                   WHERE household_id = $1 AND item_id = $2`,
                      [HOUSEHOLD_A, firstReviewItemId],
                    ),
                ),
              ).rejects.toMatchObject({ code: '42501' });
              await expect(
                directReviews.withPrincipalTransaction(
                  reviewPrincipal,
                  async (transaction) =>
                    await transaction.query(
                      `DELETE FROM local_pilot_review_reconcile_leases WHERE household_id = $1`,
                      [HOUSEHOLD_A],
                    ),
                ),
              ).rejects.toMatchObject({ code: '42501' });
            } finally {
              await directReviewPool.end();
            }
            const latestReviewLease = await runtimeBundle.reviewWorkItems.claimSnapshot({
              principal: reviewPrincipal,
            });
            await expect(
              runtimeBundle.reviewWorkItems.reconcile({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                leaseId: latestReviewLease.leaseId,
                candidates: [],
                completeSubjectKinds: ['health_exam'],
              }),
            ).resolves.toMatchObject({
              applied: true,
              changedCount: 0,
              closedCount: 3,
              openCount: 0,
            });
            await expect(
              runtimeBundle.reviewWorkItems.reconcile({
                principal: reviewPrincipal,
                leaseId: reviewLease.leaseId,
                candidates: reviewCandidates,
                completeSubjectKinds: ['health_exam'],
              }),
            ).resolves.toEqual({ applied: false, changedCount: 0, closedCount: 0, openCount: 0 });
            await expect(
              runtimeBundle.reviewWorkItems.markRead({
                principal: reviewPrincipal,
                itemId: firstReviewItemId,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_REVIEW_WORK_ITEM_NOT_FOUND' });

            const now = Date.now();
            await expect(
              runtimeBundle.consumeLoginProof({
                jtiFingerprint: '9'.repeat(64),
                householdId: HOUSEHOLD_A,
                memberId: MEMBER_A,
                memberVersion: 1,
                purpose: LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
                audience: 'https://127.0.0.1:3443',
                issuedAt: new Date(now).toISOString(),
                notBefore: new Date(now).toISOString(),
                expiresAt: new Date(now + 60_000).toISOString(),
              }),
            ).resolves.toBeUndefined();

            await expect(
              runtimeBundle.turns.storeResolved({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                requestId: PRESENTATION_LIMIT_TURN,
                request: '展示上限回退持久化测试',
                reply: '固定本地回退回答',
                newConversation: {
                  conversationId: PRESENTATION_LIMIT_CONVERSATION,
                  providerId: 'qwen',
                  providerConfigurationId: PRESENTATION_LIMIT_PROVIDER_CONFIGURATION,
                  model: 'qwen-plus',
                },
                replySource: 'provider_fallback',
                providerFailureCode: 'presentation_limit_exceeded',
              }),
            ).resolves.toMatchObject({
              requestId: PRESENTATION_LIMIT_TURN,
              replySource: 'provider_fallback',
              providerFailureCode: 'presentation_limit_exceeded',
            });
          } finally {
            await runtimeBundle.dispose();
          }
          const runtimeSessions = await fixtureAdmin.query<{ session_count: string }>(
            `SELECT count(*)::text AS session_count
             FROM pg_catalog.pg_stat_activity AS activity
             WHERE activity.datname = $1
               AND activity.application_name = $2`,
            [databaseName, LOCAL_PILOT_RUNTIME_APPLICATION_NAME],
          );
          expect(runtimeSessions.rows[0]?.session_count).toBe('0');
        } finally {
          runtimeBundleProtector.dispose();
        }

        await fixtureAdmin.query(`DELETE FROM local_pilot_asq3_reports`);
        const [
          reviewWorkItemsDownSql,
          structuredDocumentLineageDownSql,
          childGrowthJournalsDownSql,
          presentationFailureCodeDownSql,
          healthExamDeletionDownSql,
          childResourceOwnerPrivilegesDownSql,
          childResourcesDownSql,
          asq3DeletionDownSql,
          structuredDocumentDownSql,
          guidedWorkflowDownSql,
          asq3DownSql,
          conversationRowLockDownSql,
          lifecycleDownSql,
          conversationDownSql,
          profileDownSql,
        ] = await Promise.all([
          readFile(
            new URL(
              '../pilot-migrations/0018_local_pilot_review_work_items.down.sql',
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
              '../pilot-migrations/0016_local_pilot_child_growth_journals.down.sql',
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
              '../pilot-migrations/0014_local_pilot_health_exam_deletion.down.sql',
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
              '../pilot-migrations/0012_local_pilot_child_toys_and_books.down.sql',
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
              '../pilot-migrations/0010_local_pilot_structured_document_kinds.down.sql',
              import.meta.url,
            ),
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
            new URL('../pilot-migrations/0008_local_pilot_asq3_reports.down.sql', import.meta.url),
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
            new URL(
              '../pilot-migrations/0006_local_pilot_child_profile_lifecycle.down.sql',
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
              '../pilot-migrations/0004_local_pilot_child_profiles.down.sql',
              import.meta.url,
            ),
            'utf8',
          ),
        ]);
        await migrator.query(
          `SELECT
             pg_catalog.set_config('app.local_pilot_schema', $1, false),
             pg_catalog.set_config('app.local_pilot_runtime_role', $2, false),
             pg_catalog.set_config('app.local_pilot_issuer_role', $3, false),
             pg_catalog.set_config('app.local_pilot_maintenance_role', $4, false)`,
          [schemaName, runtimeRole, issuerRole, maintenanceRole],
        );
        await restorePreAccountTestFixture(migrator);
        await rollbackMemberGovernance(migrator);
        await rollbackGrowthAuthority(migrator);
        await rollbackReportAuthority(migrator);
        // Only a lossless projection may restore the former two-member schema.
        await fixtureAdmin.query(
          'UPDATE local_pilot_members SET system_admin = true WHERE id = $1',
          [MEMBER_A_OTHER],
        );
        await expect(rollbackMemberAuthority(migrator)).rejects.toMatchObject({ code: '55000' });
        await migrator.query('ROLLBACK');
        await fixtureAdmin.query(
          'UPDATE local_pilot_members SET system_admin = false WHERE id = $1',
          [MEMBER_A_OTHER],
        );
        await rollbackMemberAuthority(migrator);
        // An active but incomplete legacy household aborts all of 0019. A stopped family
        // keeps its member coordinate, revocation timestamp and version through backfill.
        await fixtureAdmin.query('INSERT INTO local_pilot_households (id) VALUES ($1)', [
          MIGRATION_HOUSEHOLD,
        ]);
        const upgradeFrom18Pool = new Pool({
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
          await expect(
            applyLocalPilotSqlMigrations(upgradeFrom18Pool, coordinates),
          ).rejects.toBeInstanceOf(LocalPilotMigrationError);
          await expect(
            migrator.query(`SELECT EXISTS (
            SELECT FROM schema_migrations WHERE name LIKE '0019%') AS applied,
            EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'local_pilot_members'::regclass AND attname = 'role') AS column_added,
            (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'local_pilot_members'::regclass) AS forced`),
          ).resolves.toMatchObject({
            rows: [{ applied: false, column_added: false, forced: true }],
          });
          await fixtureAdmin.query(
            "UPDATE local_pilot_households SET status = 'deleting', stop_use_epoch = 1 WHERE id = $1",
            [MIGRATION_HOUSEHOLD],
          );
          await fixtureAdmin.query(
            `INSERT INTO local_pilot_members
            (id, household_id, relationship, status, version, created_at, updated_at, revoked_at)
            VALUES ($1,$2,'husband','revoked',2,'2025-01-01','2025-01-02','2025-01-02')`,
            [MIGRATION_MEMBER, MIGRATION_HOUSEHOLD],
          );
          await expect(
            applyLocalPilotSqlMigrations(upgradeFrom18Pool, coordinates),
          ).resolves.toEqual([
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
          await expect(
            applyLocalPilotSqlMigrations(upgradeFrom18Pool, coordinates),
          ).resolves.toEqual([]);
          await expect(
            fixtureAdmin.query(
              `SELECT household_id, role, system_admin, status, version,
            revoked_at = '2025-01-02'::timestamptz AS preserved FROM local_pilot_members WHERE id = $1`,
              [MIGRATION_MEMBER],
            ),
          ).resolves.toMatchObject({
            rows: [
              {
                household_id: MIGRATION_HOUSEHOLD,
                role: 'co_guardian',
                system_admin: true,
                status: 'revoked',
                version: 2,
                preserved: true,
              },
            ],
          });
        } finally {
          await upgradeFrom18Pool.end();
        }
        await restorePreAccountTestFixture(migrator);
        await rollbackMemberGovernance(migrator);
        await rollbackGrowthAuthority(migrator);
        await rollbackReportAuthority(migrator);
        await rollbackMemberAuthority(migrator);
        await migrator.query(reviewWorkItemsDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0018_local_pilot_review_work_items.up.sql'`,
        );
        const upgradeFrom17Pool = new Pool({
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
          await expect(
            applyLocalPilotSqlMigrations(upgradeFrom17Pool, coordinates),
          ).resolves.toEqual([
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
          await upgradeFrom17Pool.end();
        }
        await restorePreAccountTestFixture(migrator);
        await rollbackMemberGovernance(migrator);
        await rollbackGrowthAuthority(migrator);
        await rollbackReportAuthority(migrator);
        await rollbackMemberAuthority(migrator);
        await migrator.query(reviewWorkItemsDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0018_local_pilot_review_work_items.up.sql'`,
        );
        await migrator.query(structuredDocumentLineageDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0017_local_pilot_structured_document_lineage.up.sql'`,
        );
        await migrator.query(childGrowthJournalsDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0016_local_pilot_child_growth_journals.up.sql'`,
        );
        const presentationDowngradeFailure = await captureFailure(
          migrator.query(presentationFailureCodeDownSql),
        );
        expect(presentationDowngradeFailure).toBeInstanceOf(Error);
        if (!(presentationDowngradeFailure instanceof Error)) {
          throw new Error('expected presentation downgrade failure');
        }
        expect(presentationDowngradeFailure.message).toContain(
          'local pilot presentation failure-code downgrade refuses existing evidence',
        );
        await migrator.query('ROLLBACK');
        await expect(
          migrator.query<{ count: string }>(
            `SELECT count(*)::text AS count
             FROM schema_migrations
             WHERE name = '0015_local_pilot_presentation_failure_code.up.sql'`,
          ),
        ).resolves.toMatchObject({ rows: [{ count: '1' }] });
        await fixtureAdmin.query(
          `DELETE FROM local_pilot_turns
           WHERE provider_failure_code = 'presentation_limit_exceeded'`,
        );
        await fixtureAdmin.query(
          `DELETE FROM local_pilot_conversations
           WHERE id = $1`,
          [PRESENTATION_LIMIT_CONVERSATION],
        );
        await migrator.query(presentationFailureCodeDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0015_local_pilot_presentation_failure_code.up.sql'`,
        );
        await migrator.query(healthExamDeletionDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0014_local_pilot_health_exam_deletion.up.sql'`,
        );
        await migrator.query(childResourceOwnerPrivilegesDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0013_local_pilot_child_resource_owner_privileges.up.sql'`,
        );
        await migrator.query(childResourcesDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0012_local_pilot_child_toys_and_books.up.sql'`,
        );
        await migrator.query(asq3DeletionDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0011_local_pilot_asq3_report_deletion.up.sql'`,
        );
        await migrator.query(structuredDocumentDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0010_local_pilot_structured_document_kinds.up.sql'`,
        );
        await migrator.query(guidedWorkflowDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0009_local_pilot_asq3_guided_workflow.up.sql'`,
        );
        await migrator.query(asq3DownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0008_local_pilot_asq3_reports.up.sql'`,
        );
        await migrator.query(conversationRowLockDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0007_local_pilot_conversation_row_lock_privilege.up.sql'`,
        );
        await migrator.query(lifecycleDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0006_local_pilot_child_profile_lifecycle.up.sql'`,
        );
        await migrator.query(conversationDownSql);
        await migrator.query(
          `DELETE FROM schema_migrations
           WHERE name = '0005_local_pilot_conversations.up.sql'`,
        );
        await expect(migrator.query(profileDownSql)).rejects.toEqual(expect.any(Error));
        await migrator.query('ROLLBACK');
        const refusedDownState = await migrator.query<{ preserved: boolean }>(
          `SELECT pg_catalog.to_regclass('local_pilot_child_profile_revisions') IS NOT NULL
                  AND pg_catalog.to_regprocedure(
                    'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'
                  ) IS NOT NULL
                  AND EXISTS (
                    SELECT 1 FROM schema_migrations
                    WHERE name = '0004_local_pilot_child_profiles.up.sql'
                  )
                  AND (
                    SELECT relation.relforcerowsecurity
                    FROM pg_catalog.pg_class AS relation
                    WHERE relation.oid =
                      'local_pilot_child_profile_revisions'::pg_catalog.regclass
                  ) AS preserved`,
        );
        expect(refusedDownState.rows).toEqual([{ preserved: true }]);
        const retainedProfiles = await fixtureAdmin.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM local_pilot_child_profile_revisions`,
        );
        expect(retainedProfiles.rows).toEqual([{ count: '1' }]);
        const restoreCurrentPool = new Pool({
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
          await expect(
            applyLocalPilotSqlMigrations(restoreCurrentPool, coordinates),
          ).resolves.toEqual([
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
          await restoreCurrentPool.end();
        }
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        const roleGraphCatalogState = await readInstalledMigrationState(migrator, schemaName);
        const roleGraphAuthorityState = await readPilotAuthorityState(fixtureAdmin);
        for (const [grantedRole, memberRole] of [
          [migratorRole, ownerMemberRole],
          [ownerMemberRole, migratorRole],
        ] as const) {
          await admin.query(`GRANT ${grantedRole} TO ${memberRole} WITH ADMIN OPTION`);
          try {
            const membership = await readMembershipEdge(admin, grantedRole, memberRole);
            expect(membership).toMatchObject({ admin_option: true });
            expect(typeof membership?.inherit_option).toBe('boolean');
            expect(typeof membership?.set_option).toBe('boolean');
            const roleGraphDriftFailure = await captureFailure(
              directRuntimeContract(
                liveDatabaseUrl,
                databaseName,
                runtimeRole,
                runtimePassword,
                schemaName,
                coordinates,
              ),
            );
            expectFixedRuntimeFailure(roleGraphDriftFailure, secrets);
            await expectRejectedMigrationAttempt(
              liveDatabaseUrl,
              databaseName,
              migratorRole,
              migratorPassword,
              schemaName,
              coordinates,
              secrets,
            );
            await expect(readInstalledMigrationState(migrator, schemaName)).resolves.toEqual(
              roleGraphCatalogState,
            );
            await expect(readPilotAuthorityState(fixtureAdmin)).resolves.toEqual(
              roleGraphAuthorityState,
            );
          } finally {
            await admin.query(`REVOKE ${grantedRole} FROM ${memberRole}`);
          }
          await expectDirectRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          );
        }

        const recoveredRoleGraphPool = new Pool({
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
          await expect(
            applyLocalPilotSqlMigrations(recoveredRoleGraphPool, coordinates),
          ).resolves.toEqual([]);
          expect(recoveredRoleGraphPool.totalCount).toBe(0);
        } finally {
          await recoveredRoleGraphPool.end();
        }
        await expect(readInstalledMigrationState(migrator, schemaName)).resolves.toEqual(
          roleGraphCatalogState,
        );
        await expect(readPilotAuthorityState(fixtureAdmin)).resolves.toEqual(
          roleGraphAuthorityState,
        );

        const wrongRoleFailure = await captureFailure(
          assertLocalPilotRuntimeContract(migrator, coordinates),
        );
        expectFixedRuntimeFailure(wrongRoleFailure, secrets);

        const wrongPath = new Client({
          connectionString: credentialDatabaseUrl(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            'pg_catalog',
          ),
        });
        await wrongPath.connect();
        try {
          await expectDirectIdentity(wrongPath, runtimeRole);
          const wrongPathFailure = await captureFailure(
            assertLocalPilotRuntimeContract(wrongPath, coordinates),
          );
          expectFixedRuntimeFailure(wrongPathFailure, secrets);
        } finally {
          await wrongPath.end();
        }

        runtimePool = new Pool({
          connectionString: credentialDatabaseUrl(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
          ),
          max: 1,
        });
        const poisoned = await runtimePool.connect();
        let poisonedBackendPid: number;
        try {
          await poisoned.query(`SELECT pg_catalog.set_config('app.household_id', $1, false)`, [
            HOUSEHOLD_B,
          ]);
          await poisoned.query(`SELECT pg_catalog.set_config('app.member_id', $1, false)`, [
            MEMBER_B,
          ]);
          const backend = await poisoned.query<{ backend_pid: number }>(
            `SELECT pg_catalog.pg_backend_pid() AS backend_pid`,
          );
          poisonedBackendPid = backend.rows[0]!.backend_pid;
        } finally {
          poisoned.release();
        }

        const principalTransactions = new LocalPilotPrincipalTransactionPort(
          new PgIsolatedPrincipalTransactionPort(runtimePool),
          coordinates,
        );
        const visible = await principalTransactions.withPrincipalTransaction(
          { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
          async (transaction) => {
            const session = await transaction.query<{
              backend_pid: number;
              household_id: string;
              member_id: string;
            }>(
              `SELECT pg_catalog.pg_backend_pid() AS backend_pid,
                      pg_catalog.current_setting('app.household_id') AS household_id,
                      pg_catalog.current_setting('app.member_id') AS member_id`,
            );
            await transaction.query(
              `INSERT INTO local_pilot_conversations
                 (id, household_id, member_id, provider_id,
                  provider_configuration_id, model)
               VALUES ($1, $2, $3, 'qwen', $4, 'qwen-plus')`,
              [TURN_OWN_INSERT, HOUSEHOLD_A, MEMBER_A, '00000000-0000-8000-8000-000000000103'],
            );
            await transaction.query(
              `INSERT INTO local_pilot_turns
                 (id, household_id, member_id, request_fingerprint,
                  request_ciphertext, reply_ciphertext, conversation_id, reply_source)
               VALUES ($1, $2, $3, $4, $5, $6, $1, 'local_policy')`,
              [
                TURN_OWN_INSERT,
                HOUSEHOLD_A,
                MEMBER_A,
                'd'.repeat(64),
                Buffer.from('credential-live-own-request'),
                Buffer.from('credential-live-own-reply'),
              ],
            );
            const households = await transaction.query<{ id: string }>(
              `SELECT id FROM local_pilot_households ORDER BY id`,
            );
            const members = await transaction.query<{ id: string }>(
              `SELECT id FROM local_pilot_members ORDER BY id`,
            );
            const turns = await transaction.query<{ id: string }>(
              `SELECT id FROM local_pilot_turns ORDER BY id`,
            );
            return {
              session: session.rows[0],
              households: households.rows.map(({ id }) => id),
              members: members.rows.map(({ id }) => id),
              turns: turns.rows.map(({ id }) => id),
            };
          },
        );
        expect(visible).toEqual({
          session: {
            backend_pid: poisonedBackendPid,
            household_id: HOUSEHOLD_A,
            member_id: MEMBER_A,
          },
          households: [HOUSEHOLD_A],
          members: [MEMBER_A],
          turns: [TURN_A, TURN_OWN_INSERT],
        });

        const replacement = await runtimePool.connect();
        try {
          const backend = await replacement.query<{ backend_pid: number }>(
            `SELECT pg_catalog.pg_backend_pid() AS backend_pid`,
          );
          expect(backend.rows[0]!.backend_pid).not.toBe(poisonedBackendPid);
        } finally {
          replacement.release();
        }

        const crossMemberFailure = await captureFailure(
          principalTransactions.withPrincipalTransaction(
            { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
            async (transaction) => {
              await transaction.query(
                `INSERT INTO local_pilot_turns
                   (id, household_id, member_id, request_fingerprint,
                    request_ciphertext, reply_ciphertext, conversation_id, reply_source)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'legacy')`,
                [
                  TURN_CROSS_INSERT,
                  HOUSEHOLD_A,
                  MEMBER_A_OTHER,
                  'e'.repeat(64),
                  Buffer.from('credential-live-cross-request'),
                  Buffer.from('credential-live-cross-reply'),
                  TURN_A_OTHER,
                ],
              );
            },
          ),
        );
        expect(crossMemberFailure).toMatchObject({ code: '42501' });
        expectSecretsRedacted(crossMemberFailure, secrets);

        await migrator.query(
          `GRANT UPDATE (status) ON TABLE local_pilot_households TO ${runtimeRole}`,
        );
        const aclDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(aclDriftFailure, secrets);
        await migrator.query(
          `REVOKE UPDATE (status) ON TABLE local_pilot_households FROM ${runtimeRole}`,
        );
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        await migrator.query(`ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY`);
        const forceDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(forceDriftFailure, secrets);
        await migrator.query(`ALTER TABLE local_pilot_turns FORCE ROW LEVEL SECURITY`);
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        const turnPolicy = await migrator.query<{ using_expression: string }>(
          `SELECT pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) AS using_expression
           FROM pg_catalog.pg_policy AS policy
           JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
           WHERE relation.relnamespace = $1::pg_catalog.regnamespace
             AND policy.polname = 'local_pilot_turns_self_select'`,
          [schemaName],
        );
        await migrator.query(
          `ALTER POLICY local_pilot_turns_self_select
           ON local_pilot_turns USING (false)`,
        );
        const policyDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(policyDriftFailure, secrets);
        await migrator.query(
          `ALTER POLICY local_pilot_turns_self_select
           ON local_pilot_turns USING (${turnPolicy.rows[0]!.using_expression})`,
        );
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        const profilePolicy = await migrator.query<{
          check_expression: string;
          using_expression: string;
        }>(
          `SELECT pg_catalog.pg_get_expr(
                    policy.polqual, policy.polrelid
                  ) AS using_expression,
                  pg_catalog.pg_get_expr(
                    policy.polwithcheck, policy.polrelid
                  ) AS check_expression
           FROM pg_catalog.pg_policy AS policy
           JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
           WHERE relation.relnamespace = $1::pg_catalog.regnamespace
             AND policy.polname = 'local_pilot_child_profiles_guardian_confirm'`,
          [schemaName],
        );
        await migrator.query(
          `ALTER POLICY local_pilot_child_profiles_guardian_confirm
           ON local_pilot_child_profile_revisions
           USING (${profilePolicy.rows[0]!.using_expression})
           WITH CHECK (false)`,
        );
        const profilePolicyDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(profilePolicyDriftFailure, secrets);
        await migrator.query(
          `ALTER POLICY local_pilot_child_profiles_guardian_confirm
           ON local_pilot_child_profile_revisions
           USING (${profilePolicy.rows[0]!.using_expression})
           WITH CHECK (${profilePolicy.rows[0]!.check_expression})`,
        );
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        await migrator.query(`GRANT CONNECT ON DATABASE ${databaseName} TO PUBLIC`);
        const databaseAclDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(databaseAclDriftFailure, secrets);
        await migrator.query(`REVOKE CONNECT ON DATABASE ${databaseName} FROM PUBLIC`);
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        const helperDefinition = await migrator.query<{ function_definition: string }>(
          `SELECT pg_catalog.pg_get_functiondef(
                    'pa_local_pilot_current_member_id()'::pg_catalog.regprocedure
                  ) AS function_definition`,
        );
        await migrator.query(
          `CREATE OR REPLACE FUNCTION pa_local_pilot_current_member_id()
           RETURNS uuid
           LANGUAGE sql
           STABLE
           PARALLEL SAFE
           SET search_path = pg_catalog
           AS $function$
             SELECT NULL::uuid
           $function$`,
        );
        const helperBodyDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(helperBodyDriftFailure, secrets);
        await migrator.query(helperDefinition.rows[0]!.function_definition);
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        const issueDefinition = await migrator.query<{ function_definition: string }>(
          `SELECT pg_catalog.pg_get_functiondef(
                    'pa_local_pilot_issue_login_proof(text,uuid,uuid,integer,text,text,timestamptz,timestamptz,timestamptz)'::pg_catalog.regprocedure
                  ) AS function_definition`,
        );
        await migrator.query(
          `CREATE OR REPLACE FUNCTION pa_local_pilot_issue_login_proof(
             p_jti_fingerprint text,
             p_household_id uuid,
             p_member_id uuid,
             p_member_version integer,
             p_purpose text,
             p_audience text,
             p_issued_at timestamptz,
             p_not_before timestamptz,
             p_expires_at timestamptz
           ) RETURNS boolean
           LANGUAGE plpgsql VOLATILE STRICT PARALLEL UNSAFE SECURITY DEFINER
           SET search_path = pg_catalog
           AS $function$ BEGIN RETURN false; END; $function$`,
        );
        const proofBodyDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(proofBodyDriftFailure, secrets);
        await migrator.query(issueDefinition.rows[0]!.function_definition);
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        await migrator.query(
          `GRANT EXECUTE ON FUNCTION
             pa_local_pilot_consume_login_proof(text,uuid,uuid,integer,text,text,timestamptz,timestamptz,timestamptz)
           TO ${issuerRole}`,
        );
        const proofAclDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(proofAclDriftFailure, secrets);
        await migrator.query(
          `REVOKE EXECUTE ON FUNCTION
             pa_local_pilot_consume_login_proof(text,uuid,uuid,integer,text,text,timestamptz,timestamptz,timestamptz)
           FROM ${issuerRole}`,
        );
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        const proofPolicy = await migrator.query<{ using_expression: string }>(
          `SELECT pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) AS using_expression
           FROM pg_catalog.pg_policy AS policy
           JOIN pg_catalog.pg_class AS relation ON relation.oid = policy.polrelid
           WHERE relation.relnamespace = $1::pg_catalog.regnamespace
             AND policy.polname = 'local_pilot_login_proofs_consume_select'`,
          [schemaName],
        );
        await migrator.query(
          `ALTER POLICY local_pilot_login_proofs_consume_select
           ON local_pilot_login_proofs USING (false)`,
        );
        const proofPolicyDriftFailure = await captureFailure(
          directRuntimeContract(
            liveDatabaseUrl,
            databaseName,
            runtimeRole,
            runtimePassword,
            schemaName,
            coordinates,
          ),
        );
        expectFixedRuntimeFailure(proofPolicyDriftFailure, secrets);
        await migrator.query(
          `ALTER POLICY local_pilot_login_proofs_consume_select
           ON local_pilot_login_proofs USING (${proofPolicy.rows[0]!.using_expression})`,
        );
        await expectDirectRuntimeContract(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
          schemaName,
          coordinates,
        );

        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate: `ALTER TABLE local_pilot_turns ALTER COLUMN created_at DROP DEFAULT`,
          restore:
            `ALTER TABLE local_pilot_turns ALTER COLUMN created_at ` +
            `SET DEFAULT statement_timestamp()`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate: `ALTER TABLE local_pilot_turns ALTER COLUMN reply_ciphertext DROP NOT NULL`,
          restore: `ALTER TABLE local_pilot_turns ALTER COLUMN reply_ciphertext SET NOT NULL`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate:
            `ALTER TABLE local_pilot_turns ALTER COLUMN request_fingerprint ` +
            `TYPE varchar(64) USING request_fingerprint::varchar(64)`,
          restore:
            `ALTER TABLE local_pilot_turns ALTER COLUMN request_fingerprint ` +
            `TYPE text USING request_fingerprint::text`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate:
            `ALTER TABLE local_pilot_turns ` +
            `DROP CONSTRAINT local_pilot_turns_request_ciphertext_check, ` +
            `ADD CONSTRAINT local_pilot_turns_request_ciphertext_check ` +
            `CHECK (octet_length(request_ciphertext) BETWEEN 1 AND 32768)`,
          restore:
            `ALTER TABLE local_pilot_turns ` +
            `DROP CONSTRAINT local_pilot_turns_request_ciphertext_check, ` +
            `ADD CONSTRAINT local_pilot_turns_request_ciphertext_check ` +
            `CHECK (octet_length(request_ciphertext) BETWEEN 1 AND 16384)`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate:
            `DROP INDEX local_pilot_turns_member_created_idx; ` +
            `CREATE INDEX local_pilot_turns_member_created_idx ` +
            `ON local_pilot_turns (member_id, household_id, created_at DESC, id)`,
          restore:
            `DROP INDEX local_pilot_turns_member_created_idx; ` +
            `CREATE INDEX local_pilot_turns_member_created_idx ` +
            `ON local_pilot_turns (household_id, member_id, created_at DESC, id)`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate: `ALTER TABLE local_pilot_turns SET UNLOGGED`,
          restore: `ALTER TABLE local_pilot_turns SET LOGGED`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate:
            `CREATE RULE local_pilot_turns_delete_escape AS ` +
            `ON DELETE TO local_pilot_turns DO INSTEAD NOTHING`,
          restore: `DROP RULE local_pilot_turns_delete_escape ON local_pilot_turns`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
        await expectRuntimeCatalogDriftRejected({
          baseUrl: liveDatabaseUrl,
          coordinates,
          databaseName,
          migrator,
          mutate:
            `CREATE SCHEMA ${externalSchemaName} AUTHORIZATION ${migratorRole}; ` +
            `CREATE TABLE ${externalSchemaName}.inherited_turns () ` +
            `INHERITS (local_pilot_turns)`,
          restore: `DROP SCHEMA ${externalSchemaName} CASCADE`,
          runtimePassword,
          runtimeRole,
          schemaName,
          secrets,
        });
      } finally {
        if (runtimePool !== undefined) await runtimePool.end().catch(() => undefined);
        if (migrator !== undefined) await migrator.end().catch(() => undefined);
        if (fixtureAdmin !== undefined) await fixtureAdmin.end().catch(() => undefined);
        if (adminConnected) {
          if (databaseCreated) {
            await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`).catch(() => undefined);
          }
          if (ownerMemberCreated && migratorCreated) {
            await admin
              .query(`REVOKE ${migratorRole} FROM ${ownerMemberRole}`)
              .catch(() => undefined);
            await admin
              .query(`REVOKE ${ownerMemberRole} FROM ${migratorRole}`)
              .catch(() => undefined);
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
          if (ownerMemberCreated) {
            await admin.query(`DROP ROLE ${ownerMemberRole}`).catch(() => undefined);
          }
          await admin.end().catch(() => undefined);
        }
      }
    }, 120_000);
  },
);

// Compare every stored predecessor field except the current-version marker without logging payloads.
async function readReportEvidence(client: Client, id: string) {
  const result = await client.query<{ confirmer: string; is_current: boolean; digest: string }>(
    `SELECT confirmed_by_member_id AS confirmer, is_current,
            pg_catalog.md5((pg_catalog.to_jsonb(report) - 'is_current')::text) AS digest
     FROM local_pilot_asq3_reports AS report WHERE household_id = $1 AND id = $2`,
    [HOUSEHOLD_A, id],
  );
  expect(result.rowCount).toBe(1);
  return result.rows[0]!;
}

async function seedPilotData(migrator: Client): Promise<void> {
  await migrator.query(
    `INSERT INTO local_pilot_households (id)
     VALUES ($1), ($2)`,
    [HOUSEHOLD_A, HOUSEHOLD_B],
  );
  await migrator.query(
    `INSERT INTO local_pilot_members (id, household_id, relationship, role, system_admin)
     VALUES
       ($1, $2, 'husband', 'co_guardian', true),
       ($3, $2, 'wife', 'primary_guardian', false),
       ($4, $5, 'husband', 'co_guardian', true),
       ('00000000-0000-7000-8000-00000000001e', $5, 'wife', 'primary_guardian', false)`,
    [MEMBER_A, HOUSEHOLD_A, MEMBER_A_OTHER, MEMBER_B, HOUSEHOLD_B],
  );
  await migrator.query(
    `INSERT INTO local_pilot_conversations
       (id, household_id, member_id, provider_id, provider_configuration_id, model)
     VALUES
       ($1, $2, $3, 'legacy', NULL, 'legacy'),
       ($4, $2, $5, 'legacy', NULL, 'legacy')`,
    [TURN_A, HOUSEHOLD_A, MEMBER_A, TURN_A_OTHER, MEMBER_A_OTHER],
  );
  await migrator.query(
    `INSERT INTO local_pilot_turns
       (id, household_id, member_id, request_fingerprint,
        request_ciphertext, reply_ciphertext, conversation_id, reply_source)
     VALUES
       ($1, $2, $3, $4, $5, $6, $1, 'legacy'),
       ($7, $2, $8, $9, $10, $11, $7, 'legacy')`,
    [
      TURN_A,
      HOUSEHOLD_A,
      MEMBER_A,
      'a'.repeat(64),
      Buffer.from('credential-live-a-request'),
      Buffer.from('credential-live-a-reply'),
      TURN_A_OTHER,
      MEMBER_A_OTHER,
      'b'.repeat(64),
      Buffer.from('credential-live-other-request'),
      Buffer.from('credential-live-other-reply'),
    ],
  );
}

async function expectDirectIdentity(client: Client, expectedRole: string): Promise<void> {
  const identity = await client.query<{ current_role: string; session_role: string }>(
    `SELECT current_user AS current_role, session_user AS session_role`,
  );
  expect(identity.rows).toEqual([{ current_role: expectedRole, session_role: expectedRole }]);
}

async function expectDirectRuntimeContract(
  baseUrl: string,
  databaseName: string,
  runtimeRole: string,
  runtimePassword: string,
  searchPath: string,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  await expect(
    directRuntimeContract(
      baseUrl,
      databaseName,
      runtimeRole,
      runtimePassword,
      searchPath,
      coordinates,
    ),
  ).resolves.toBeUndefined();
}

async function directRuntimeContract(
  baseUrl: string,
  databaseName: string,
  runtimeRole: string,
  runtimePassword: string,
  searchPath: string,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  const runtime = new Client({
    connectionString: credentialDatabaseUrl(
      baseUrl,
      databaseName,
      runtimeRole,
      runtimePassword,
      searchPath,
    ),
  });
  await runtime.connect();
  try {
    await expectDirectIdentity(runtime, runtimeRole);
    await assertLocalPilotRuntimeContract(runtime, coordinates);
  } finally {
    await runtime.end();
  }
}

async function expectRuntimeCatalogDriftRejected(input: {
  baseUrl: string;
  coordinates: LocalPilotDatabaseCoordinates;
  databaseName: string;
  migrator: Client;
  mutate: string;
  restore: string;
  runtimePassword: string;
  runtimeRole: string;
  schemaName: string;
  secrets: readonly string[];
}): Promise<void> {
  await input.migrator.query(input.mutate);
  try {
    const failure = await captureFailure(
      directRuntimeContract(
        input.baseUrl,
        input.databaseName,
        input.runtimeRole,
        input.runtimePassword,
        input.schemaName,
        input.coordinates,
      ),
    );
    expectFixedRuntimeFailure(failure, input.secrets);
  } finally {
    await input.migrator.query(input.restore);
  }
  await expectDirectRuntimeContract(
    input.baseUrl,
    input.databaseName,
    input.runtimeRole,
    input.runtimePassword,
    input.schemaName,
    input.coordinates,
  );
}

async function captureClientConnectFailure(client: Client): Promise<unknown> {
  try {
    await client.connect();
    return undefined;
  } catch (error) {
    return error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function captureFailure(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}

async function expectRejectedMigrationAttempt(
  baseUrl: string,
  databaseName: string,
  role: string,
  password: string,
  searchPath: string,
  coordinates: LocalPilotDatabaseCoordinates,
  secrets: readonly string[],
): Promise<void> {
  const pool = new Pool({
    connectionString: credentialDatabaseUrl(baseUrl, databaseName, role, password, searchPath),
    max: 1,
  });
  try {
    const failure = await captureFailure(applyLocalPilotSqlMigrations(pool, coordinates));
    expectFixedMigrationFailure(failure, secrets);
    expect(pool.totalCount).toBe(0);
  } finally {
    await pool.end();
  }
}

async function readSchemaAcl(client: Client, schemaName: string): Promise<string | null> {
  const result = await client.query<{ acl: string | null }>(
    `SELECT namespace.nspacl::text AS acl
     FROM pg_catalog.pg_namespace AS namespace
     WHERE namespace.nspname = $1`,
    [schemaName],
  );
  return result.rows[0]!.acl;
}

async function readMembershipEdge(
  client: Client,
  grantedRole: string,
  memberRole: string,
): Promise<
  Readonly<{ admin_option: boolean; inherit_option: boolean; set_option: boolean }> | undefined
> {
  const result = await client.query<{
    admin_option: boolean;
    inherit_option: boolean;
    set_option: boolean;
  }>(
    `SELECT membership.admin_option,
            membership.inherit_option,
            membership.set_option
     FROM pg_catalog.pg_auth_members AS membership
     JOIN pg_catalog.pg_roles AS granted_role ON granted_role.oid = membership.roleid
     JOIN pg_catalog.pg_roles AS member_role ON member_role.oid = membership.member
     WHERE granted_role.rolname = $1
       AND member_role.rolname = $2`,
    [grantedRole, memberRole],
  );
  if (result.rows.length > 1) throw new Error('Unexpected duplicate PostgreSQL role membership');
  return result.rows[0];
}

async function readPilotAuthorityState(client: Client): Promise<Readonly<Record<string, unknown>>> {
  const result = await client.query<Record<string, unknown>>(
    `SELECT
       (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(household) ORDER BY household.id)
        FROM local_pilot_households AS household) AS households,
       (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(member) ORDER BY member.id)
        FROM local_pilot_members AS member) AS members,
       (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(proof) ORDER BY proof.jti_fingerprint)
        FROM local_pilot_login_proofs AS proof) AS proofs,
       (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(turn_row) ORDER BY turn_row.id)
        FROM local_pilot_turns AS turn_row) AS turns`,
  );
  return Object.freeze({ ...result.rows[0] });
}

async function readInstalledMigrationState(
  client: Client,
  schemaName: string,
): Promise<Readonly<Record<string, unknown>>> {
  const result = await client.query<Record<string, unknown>>(
    `SELECT namespace.nspacl::text AS schema_acl,
            (
              SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ledger) ORDER BY ledger.name)
              FROM schema_migrations AS ledger
            ) AS ledger_rows,
            (
              SELECT pg_catalog.jsonb_agg(
                       pg_catalog.jsonb_build_array(relation.relname, relation.relacl::text)
                       ORDER BY relation.relname
                     )
              FROM pg_catalog.pg_class AS relation
              WHERE relation.relnamespace = namespace.oid
                AND relation.relkind = 'r'
            ) AS table_acls,
            (
              SELECT pg_catalog.jsonb_agg(
                       pg_catalog.jsonb_build_array(
                         relation.relname,
                         attribute.attname,
                         attribute.attacl::text
                       )
                       ORDER BY relation.relname, attribute.attnum
                     )
              FROM pg_catalog.pg_class AS relation
              JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid = relation.oid
              WHERE relation.relnamespace = namespace.oid
                AND attribute.attnum > 0
                AND NOT attribute.attisdropped
            ) AS column_acls,
            (
              SELECT pg_catalog.jsonb_agg(
                       pg_catalog.jsonb_build_array(routine.proname, routine.proacl::text)
                       ORDER BY routine.proname
                     )
              FROM pg_catalog.pg_proc AS routine
              WHERE routine.pronamespace = namespace.oid
            ) AS function_acls
     FROM pg_catalog.pg_namespace AS namespace
     WHERE namespace.nspname = $1`,
    [schemaName],
  );
  return Object.freeze({ ...result.rows[0] });
}

async function expectNoLedgerOrSchemaAclChange(
  client: Client,
  schemaName: string,
  expectedSchemaAcl: string | null,
): Promise<void> {
  const state = await client.query<{ acl: string | null; ledger: string | null }>(
    `SELECT namespace.nspacl::text AS acl,
            pg_catalog.to_regclass(pg_catalog.quote_ident($1) || '.schema_migrations')::text
              AS ledger
     FROM pg_catalog.pg_namespace AS namespace
     WHERE namespace.nspname = $1`,
    [schemaName],
  );
  expect(state.rows).toEqual([{ acl: expectedSchemaAcl, ledger: null }]);
}

function expectFixedMigrationFailure(error: unknown, secrets: readonly string[]): void {
  expect(error).toBeInstanceOf(LocalPilotMigrationError);
  expect(error).toMatchObject({
    code: 'LOCAL_PILOT_MIGRATION_FAILED',
    message: 'Local pilot database migration failed',
  });
  expectSecretsRedacted(error, secrets);
}

function expectFixedRuntimeFailure(error: unknown, secrets: readonly string[]): void {
  expect(error).toBeInstanceOf(LocalPilotRuntimeAttestationError);
  expect(error).toMatchObject({
    code: 'LOCAL_PILOT_RUNTIME_ATTESTATION_FAILED',
    message: 'Local pilot runtime database attestation failed',
  });
  expectSecretsRedacted(error, secrets);
}

function expectSecretsRedacted(error: unknown, secrets: readonly string[]): void {
  const surfaces = [String(error), JSON.stringify(error)];
  for (const surface of surfaces) {
    for (const secret of secrets) expect(surface).not.toContain(secret);
  }
}

function credentialDatabaseUrl(
  connectionString: string,
  databaseName: string,
  role: string,
  password: string,
  searchPath: string,
): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.username = role;
  url.password = password;
  url.searchParams.set('options', `-csearch_path=${searchPath}`);
  return url.toString();
}

function credentialDatabaseUrlWithoutOptions(
  connectionString: string,
  databaseName: string,
  role: string,
  password: string,
): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.username = role;
  url.password = password;
  url.search = '';
  url.hash = '';
  return url.toString();
}

function databaseUrlWithSearchPath(
  connectionString: string,
  databaseName: string,
  searchPath: string,
): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.searchParams.set('options', `-csearch_path=${searchPath}`);
  return url.toString();
}

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}
