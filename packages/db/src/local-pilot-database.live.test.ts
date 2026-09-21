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

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;

const HOUSEHOLD_A = '00000000-0000-7000-8000-000000000001';
const HOUSEHOLD_B = '00000000-0000-7000-8000-000000000002';
const MEMBER_A = '00000000-0000-7000-8000-000000000011';
const MEMBER_A_OTHER = '00000000-0000-7000-8000-000000000012';
const MEMBER_B = '00000000-0000-7000-8000-000000000013';
const TURN_A = '00000000-0000-7000-8000-000000000101';
const TURN_A_OTHER = '00000000-0000-7000-8000-000000000102';
const TURN_OWN_INSERT = '00000000-0000-7000-8000-000000000103';
const TURN_CROSS_INSERT = '00000000-0000-7000-8000-000000000104';
const ASQ_REPORT_A = '00000000-0000-7000-8000-000000000105';
const ASQ_REPORT_A_RETEST = '00000000-0000-7000-8000-000000000106';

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
            normalized_sha256: '4535f67b711a80d83d81dfbb070cdc2d3b1605ec1151cbab24c0cddb1e1b4a47',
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
            await expect(
              runtimeBundle.asq3Reports.confirmDraft({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                reportId: ASQ_REPORT_A,
                expectedVersion: 1,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_ASQ3_REPORT_AUTHORITY_UNAVAILABLE' });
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
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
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
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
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
            ).resolves.toMatchObject({ version: 2, status: 'superseded' });

            const profileDraft = await runtimeBundle.childProfiles.saveDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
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
              const directHusbandConfirmFailure = await captureFailure(
                directProfileTransactions.withPrincipalTransaction(
                  { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                  async (transaction) =>
                    await transaction.query(
                      `UPDATE local_pilot_child_profile_revisions
                       SET status = 'confirmed', confirmed_by_member_id = $3,
                           confirmed_at = statement_timestamp(),
                           updated_at = statement_timestamp()
                       WHERE household_id = $1 AND version = $2 AND status = 'draft'`,
                      [HOUSEHOLD_A, 1, MEMBER_A],
                    ),
                ),
              );
              expect(directHusbandConfirmFailure).toMatchObject({ code: '23514' });
            } finally {
              await directProfilePool.end();
            }
            await expect(
              runtimeBundle.childProfiles.getState({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
              }),
            ).resolves.toMatchObject({ version: 1, draft: { status: 'draft' } });
            await expect(
              runtimeBundle.childProfiles.confirmDraft({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                expectedVersion: 1,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_CHILD_PROFILE_AUTHORITY_UNAVAILABLE' });
            const profileConfirmed = await runtimeBundle.childProfiles.confirmDraft({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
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
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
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
            await expect(
              runtimeBundle.childProfiles.deactivateConfirmed({
                principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
                expectedVersion: 1,
              }),
            ).rejects.toMatchObject({ code: 'LOCAL_PILOT_CHILD_PROFILE_AUTHORITY_UNAVAILABLE' });
            const deactivated = await runtimeBundle.childProfiles.deactivateConfirmed({
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A_OTHER },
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
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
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
              principal: { householdId: HOUSEHOLD_A, memberId: MEMBER_A },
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
            await fixtureAdmin.query(
              `DELETE FROM local_pilot_child_profile_revisions
               WHERE household_id = $1 AND status = 'superseded'`,
              [HOUSEHOLD_A],
            );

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
             AND policy.polname = 'local_pilot_child_profiles_wife_confirm'`,
          [schemaName],
        );
        await migrator.query(
          `ALTER POLICY local_pilot_child_profiles_wife_confirm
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
          `ALTER POLICY local_pilot_child_profiles_wife_confirm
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

async function seedPilotData(migrator: Client): Promise<void> {
  await migrator.query(
    `INSERT INTO local_pilot_households (id)
     VALUES ($1), ($2)`,
    [HOUSEHOLD_A, HOUSEHOLD_B],
  );
  await migrator.query(
    `INSERT INTO local_pilot_members (id, household_id, relationship)
     VALUES
       ($1, $2, 'husband'),
       ($3, $2, 'wife'),
       ($4, $5, 'husband')`,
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
