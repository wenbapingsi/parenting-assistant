import { randomBytes } from 'node:crypto';

import { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  applyLocalPilotSqlMigrations,
  provisionLocalPilotHousehold,
  type LocalPilotDatabaseCoordinates,
} from './local-pilot-database.js';
import {
  consumeLocalPilotLoginProof,
  issueLocalPilotLoginProof,
  type LocalPilotLoginProofRecord,
} from './local-pilot-proofs.js';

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

const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000031',
  husbandMemberId: '00000000-0000-7000-8000-000000000032',
  wifeMemberId: '00000000-0000-7000-8000-000000000033',
});

describe.skipIf(liveDatabaseUrl === undefined)(
  'durable local-pilot login proofs on PostgreSQL 17',
  () => {
    it('uses split direct roles and atomically rejects concurrent and post-restart replay', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const suffix = randomBytes(8).toString('hex');
      const databaseName = safeSqlIdentifier(`pa_pilot_proof_${suffix}`);
      const schemaName = safeSqlIdentifier(`pilot_proof_${suffix}`);
      const migratorRole = safeSqlIdentifier(`pilot_proof_migrator_${suffix}`);
      const issuerRole = safeSqlIdentifier(`pilot_proof_issuer_${suffix}`);
      const maintenanceRole = safeSqlIdentifier(`pilot_proof_maintenance_${suffix}`);
      const runtimeRole = safeSqlIdentifier(`pilot_proof_runtime_${suffix}`);
      const migratorPassword = `migrator_secret_${randomBytes(18).toString('hex')}`;
      const issuerPassword = `issuer_secret_${randomBytes(18).toString('hex')}`;
      const maintenancePassword = `maintenance_secret_${randomBytes(18).toString('hex')}`;
      const runtimePassword = `runtime_secret_${randomBytes(18).toString('hex')}`;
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
        const issuerUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          issuerRole,
          issuerPassword,
          schemaName,
        );
        const runtimeUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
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
          expect(migrationPool.totalCount).toBe(0);
        } finally {
          await migrationPool.end();
        }

        const provisioningPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(
            provisionLocalPilotHousehold(provisioningPool, coordinates, PRINCIPAL),
          ).resolves.toEqual({ state: 'created', ...PRINCIPAL });
          expect(provisioningPool.totalCount).toBe(0);
        } finally {
          await provisioningPool.end();
        }

        const issuerPool = new Pool({ connectionString: issuerUrl, max: 1 });
        const concurrentRecord = liveRecord(1);
        try {
          await expect(
            issueLocalPilotLoginProof(issuerPool, coordinates, concurrentRecord),
          ).resolves.toBe(true);
          expect(issuerPool.totalCount).toBe(0);
          await expect(
            issueLocalPilotLoginProof(issuerPool, coordinates, concurrentRecord),
          ).resolves.toBe(false);
          expect(issuerPool.totalCount).toBe(0);
        } finally {
          await issuerPool.end();
        }

        // The ledger is now non-empty, so the migrator's empty SELECT below
        // proves FORCE-RLS denial rather than merely observing an empty table.
        await expectExactRoleSurfaces({
          issuerUrl,
          migratorUrl,
          runtimeUrl,
          coordinates,
        });

        const concurrentRuntimePool = new Pool({ connectionString: runtimeUrl, max: 2 });
        try {
          const outcomes = await Promise.all([
            consumeLocalPilotLoginProof(concurrentRuntimePool, coordinates, concurrentRecord),
            consumeLocalPilotLoginProof(concurrentRuntimePool, coordinates, concurrentRecord),
          ]);
          expect(outcomes.filter((outcome) => outcome !== undefined)).toEqual([
            {
              householdId: PRINCIPAL.householdId,
              memberId: PRINCIPAL.husbandMemberId,
              memberVersion: 1,
            },
          ]);
          expect(outcomes.filter((outcome) => outcome === undefined)).toHaveLength(1);
          expect(concurrentRuntimePool.totalCount).toBe(0);
        } finally {
          await concurrentRuntimePool.end();
        }

        // A physically new pool/connection simulates process restart. The
        // committed consumed_at state, not process memory, rejects the replay.
        const restartedRuntimePool = new Pool({ connectionString: runtimeUrl, max: 1 });
        try {
          await expect(
            consumeLocalPilotLoginProof(restartedRuntimePool, coordinates, concurrentRecord),
          ).resolves.toBeUndefined();
          expect(restartedRuntimePool.totalCount).toBe(0);
        } finally {
          await restartedRuntimePool.end();
        }

        const mismatchRecord = liveRecord(2);
        await issueOne(issuerUrl, coordinates, mismatchRecord);
        await expectConsumeNone(runtimeUrl, coordinates, {
          ...mismatchRecord,
          audience: 'https://127.0.0.1:3444',
        });
        await expectConsumeNone(runtimeUrl, coordinates, {
          ...mismatchRecord,
          memberVersion: 2,
        });
        await expectConsumeNone(runtimeUrl, coordinates, {
          ...mismatchRecord,
          expiresAt: new Date(Date.parse(mismatchRecord.expiresAt) - 1).toISOString(),
        });
        await expectConsumePrincipal(runtimeUrl, coordinates, mismatchRecord);

        const futureRecord = liveRecord(3, { notBeforeOffsetMs: 20_000 });
        await issueOne(issuerUrl, coordinates, futureRecord);
        await expectConsumeNone(runtimeUrl, coordinates, futureRecord);

        const farFutureIssuedRecord = liveRecord(4, { issuedAtOffsetMs: 60_000 });
        await expectIssueNone(issuerUrl, coordinates, farFutureIssuedRecord);

        const farFutureNotBeforeRecord = liveRecord(5, { notBeforeOffsetMs: 60_000 });
        await expectIssueNone(issuerUrl, coordinates, farFutureNotBeforeRecord);

        const expiredRecord = liveRecord(6, { expired: true });
        await expectIssueNone(issuerUrl, coordinates, expiredRecord);

        const revokedRecord = liveRecord(7, { memberId: PRINCIPAL.wifeMemberId });
        await issueOne(issuerUrl, coordinates, revokedRecord);
        const authorityAdmin = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
        });
        await authorityAdmin.connect();
        try {
          await authorityAdmin.query(
            `UPDATE local_pilot_members
             SET status = 'revoked', version = 2,
                 revoked_at = statement_timestamp(), updated_at = statement_timestamp()
             WHERE id = $1`,
            [PRINCIPAL.wifeMemberId],
          );
          await expectConsumeNone(runtimeUrl, coordinates, revokedRecord);
          await expectDurableProofRows(authorityAdmin, [
            concurrentRecord,
            mismatchRecord,
            futureRecord,
            revokedRecord,
          ]);
        } finally {
          await authorityAdmin.end();
        }
      } finally {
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

async function expectExactRoleSurfaces(
  input: Readonly<{
    issuerUrl: string;
    migratorUrl: string;
    runtimeUrl: string;
    coordinates: LocalPilotDatabaseCoordinates;
  }>,
): Promise<void> {
  const issuer = new Client({ connectionString: input.issuerUrl });
  await issuer.connect();
  try {
    const privileges = await issuer.query<{
      can_consume: boolean;
      can_issue: boolean;
      can_insert_proof: boolean;
      can_select_proof: boolean;
    }>(
      `SELECT
         pg_catalog.has_function_privilege(
           current_user,
           'pa_local_pilot_issue_login_proof(text,uuid,uuid,integer,text,text,timestamptz,timestamptz,timestamptz)',
           'EXECUTE'
         ) AS can_issue,
         pg_catalog.has_function_privilege(
           current_user,
           'pa_local_pilot_consume_login_proof(text,uuid,uuid,integer,text,text,timestamptz,timestamptz,timestamptz)',
           'EXECUTE'
         ) AS can_consume,
         pg_catalog.has_table_privilege(
           current_user, 'local_pilot_login_proofs', 'SELECT'
         ) AS can_select_proof,
         pg_catalog.has_table_privilege(
           current_user, 'local_pilot_login_proofs', 'INSERT'
         ) AS can_insert_proof`,
    );
    expect(privileges.rows).toEqual([
      {
        can_consume: false,
        can_insert_proof: false,
        can_issue: true,
        can_select_proof: false,
      },
    ]);
  } finally {
    await issuer.end();
  }

  const runtime = new Client({ connectionString: input.runtimeUrl });
  await runtime.connect();
  try {
    const privileges = await runtime.query<{
      can_consume: boolean;
      can_issue: boolean;
      can_insert_proof: boolean;
      can_select_proof: boolean;
    }>(
      `SELECT
         pg_catalog.has_function_privilege(
           current_user,
           'pa_local_pilot_issue_login_proof(text,uuid,uuid,integer,text,text,timestamptz,timestamptz,timestamptz)',
           'EXECUTE'
         ) AS can_issue,
         pg_catalog.has_function_privilege(
           current_user,
           'pa_local_pilot_consume_login_proof(text,uuid,uuid,integer,text,text,timestamptz,timestamptz,timestamptz)',
           'EXECUTE'
         ) AS can_consume,
         pg_catalog.has_table_privilege(
           current_user, 'local_pilot_login_proofs', 'SELECT'
         ) AS can_select_proof,
         pg_catalog.has_table_privilege(
           current_user, 'local_pilot_login_proofs', 'INSERT'
         ) AS can_insert_proof`,
    );
    expect(privileges.rows).toEqual([
      {
        can_consume: true,
        can_insert_proof: false,
        can_issue: false,
        can_select_proof: false,
      },
    ]);
  } finally {
    await runtime.end();
  }

  const migrator = new Client({ connectionString: input.migratorUrl });
  await migrator.connect();
  try {
    expect((await migrator.query(`SELECT * FROM local_pilot_login_proofs`)).rows).toEqual([]);
    const record = liveRecord(99);
    await expect(
      migrator.query(
        `INSERT INTO local_pilot_login_proofs (
           jti_fingerprint, household_id, member_id, member_version,
           purpose, audience, issued_at, not_before, expires_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [...recordValues(record)],
      ),
    ).rejects.toMatchObject({ code: '42501' });
    const ownerIssue = await migrator.query<{ issued: boolean }>(
      `SELECT pa_local_pilot_issue_login_proof(
         $1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9::timestamptz
       ) AS issued`,
      [...recordValues(record)],
    );
    expect(ownerIssue.rows).toEqual([{ issued: false }]);
    const ownerConsume = await migrator.query(
      `SELECT * FROM pa_local_pilot_consume_login_proof(
         $1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9::timestamptz
       )`,
      [...recordValues(record)],
    );
    expect(ownerConsume.rows).toEqual([]);
  } finally {
    await migrator.end();
  }
}

async function issueOne(
  issuerUrl: string,
  coordinates: LocalPilotDatabaseCoordinates,
  record: LocalPilotLoginProofRecord,
): Promise<void> {
  const pool = new Pool({ connectionString: issuerUrl, max: 1 });
  try {
    await expect(issueLocalPilotLoginProof(pool, coordinates, record)).resolves.toBe(true);
    expect(pool.totalCount).toBe(0);
  } finally {
    await pool.end();
  }
}

async function expectIssueNone(
  issuerUrl: string,
  coordinates: LocalPilotDatabaseCoordinates,
  record: LocalPilotLoginProofRecord,
): Promise<void> {
  const pool = new Pool({ connectionString: issuerUrl, max: 1 });
  try {
    await expect(issueLocalPilotLoginProof(pool, coordinates, record)).resolves.toBe(false);
    expect(pool.totalCount).toBe(0);
  } finally {
    await pool.end();
  }
}

async function expectConsumeNone(
  runtimeUrl: string,
  coordinates: LocalPilotDatabaseCoordinates,
  record: LocalPilotLoginProofRecord,
): Promise<void> {
  const pool = new Pool({ connectionString: runtimeUrl, max: 1 });
  try {
    await expect(consumeLocalPilotLoginProof(pool, coordinates, record)).resolves.toBeUndefined();
    expect(pool.totalCount).toBe(0);
  } finally {
    await pool.end();
  }
}

async function expectConsumePrincipal(
  runtimeUrl: string,
  coordinates: LocalPilotDatabaseCoordinates,
  record: LocalPilotLoginProofRecord,
): Promise<void> {
  const pool = new Pool({ connectionString: runtimeUrl, max: 1 });
  try {
    await expect(consumeLocalPilotLoginProof(pool, coordinates, record)).resolves.toEqual({
      householdId: record.householdId,
      memberId: record.memberId,
      memberVersion: record.memberVersion,
    });
    expect(pool.totalCount).toBe(0);
  } finally {
    await pool.end();
  }
}

async function expectDurableProofRows(
  admin: Client,
  records: readonly LocalPilotLoginProofRecord[],
): Promise<void> {
  const columns = await admin.query<{ column_name: string }>(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'local_pilot_login_proofs'
     ORDER BY ordinal_position`,
  );
  expect(columns.rows.map(({ column_name }) => column_name)).toEqual([
    'jti_fingerprint',
    'household_id',
    'member_id',
    'member_version',
    'purpose',
    'audience',
    'issued_at',
    'not_before',
    'expires_at',
    'consumed_at',
    'persisted_at',
  ]);
  expect(columns.rows.map(({ column_name }) => column_name).join(' ')).not.toMatch(
    /bearer|signature|credential|raw.*jti|family|text_body/iu,
  );

  const rows = await admin.query<{
    consumed: boolean;
    jti_fingerprint: string;
    purpose: string;
  }>(
    `SELECT jti_fingerprint, purpose, consumed_at IS NOT NULL AS consumed
     FROM local_pilot_login_proofs
     ORDER BY jti_fingerprint`,
  );
  expect(rows.rows).toHaveLength(records.length);
  expect(rows.rows.map(({ jti_fingerprint }) => jti_fingerprint)).toEqual(
    records.map(({ jtiFingerprint }) => jtiFingerprint).toSorted(),
  );
  expect(rows.rows.every(({ purpose }) => purpose === 'local_pilot_login')).toBe(true);
  expect(
    rows.rows.find(({ jti_fingerprint }) => jti_fingerprint === records[0]?.jtiFingerprint)
      ?.consumed,
  ).toBe(true);
}

function liveRecord(
  sequence: number,
  options: Readonly<{
    expired?: boolean;
    issuedAtOffsetMs?: number;
    memberId?: string;
    notBeforeOffsetMs?: number;
  }> = {},
): LocalPilotLoginProofRecord {
  const now = Date.now();
  const issuedAt = options.expired ? now - 10 * 60_000 : now + (options.issuedAtOffsetMs ?? -2_000);
  const notBefore = options.expired
    ? now - 10 * 60_000
    : now + (options.notBeforeOffsetMs ?? options.issuedAtOffsetMs ?? -2_000);
  const expiresAt = options.expired ? now - 5 * 60_000 : now + 10 * 60_000;
  return Object.freeze({
    jtiFingerprint: sequence.toString(16).padStart(64, '0'),
    householdId: PRINCIPAL.householdId,
    memberId: options.memberId ?? PRINCIPAL.husbandMemberId,
    memberVersion: 1,
    purpose: 'local_pilot_login',
    audience: 'https://127.0.0.1:3443',
    issuedAt: new Date(issuedAt).toISOString(),
    notBefore: new Date(notBefore).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
  });
}

function recordValues(record: LocalPilotLoginProofRecord): readonly unknown[] {
  return [
    record.jtiFingerprint,
    record.householdId,
    record.memberId,
    record.memberVersion,
    record.purpose,
    record.audience,
    record.issuedAt,
    record.notBefore,
    record.expiresAt,
  ];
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
  if (!DATABASE_IDENTIFIER.test(value)) throw new Error('Unsafe live test SQL identifier');
  return value as SafeSqlIdentifier;
}

function validatedLocalLiveDatabaseUrl(value: string): LocalLiveDatabaseUrl {
  let url: URL;
  try {
    if (value !== value.trim()) throw new Error();
    url = new URL(value);
  } catch {
    throw new Error('Local pilot proof live test database URL is unsafe');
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
    throw new Error('Local pilot proof live test database URL is unsafe');
  }
  return url.toString() as LocalLiveDatabaseUrl;
}
