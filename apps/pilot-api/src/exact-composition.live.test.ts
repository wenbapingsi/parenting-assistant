import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  isLocalRealTextPilotSecretFiles,
  loadLocalRealTextPilotSecretFiles,
} from '@parenting-assistant/config';
import {
  applyLocalPilotSqlMigrations,
  createLocalPilotRuntimeDatabaseBundle,
  NodeAes256GcmKeyringFieldProtector,
  provisionLocalPilotHousehold,
  type LocalPilotDatabaseCoordinates,
  type LocalPilotRuntimeDatabaseBundle,
} from '@parenting-assistant/db';

import { buildLocalPilotApp } from './app.js';
import { buildExactUnlistenedLocalPilotApp } from './exact-composition.js';
import {
  DbBackedLocalPilotProofConsumer,
  HmacLocalPilotLoginProofCodec,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';
import { createLocalPilotLocalReplyPolicy } from './local-reply-policy.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';

declare const LOCAL_LIVE_URL: unique symbol;
declare const SAFE_SQL_IDENTIFIER: unique symbol;
type LocalLiveDatabaseUrl = string & Readonly<{ [LOCAL_LIVE_URL]: true }>;
type SafeSqlIdentifier = string & Readonly<{ [SAFE_SQL_IDENTIFIER]: true }>;

const execFileAsync = promisify(execFile);
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];
const liveDatabaseUrl =
  configuredLiveDatabaseUrl === undefined || configuredLiveDatabaseUrl === ''
    ? undefined
    : validatedLocalLiveDatabaseUrl(configuredLiveDatabaseUrl);

const AUDIENCE = 'https://127.0.0.1:3443';
const HOST = '127.0.0.1:3443';
const HOUSEHOLD = '00000000-0000-7000-8000-000000000031';
const HUSBAND = '00000000-0000-7000-8000-000000000032';
const WIFE = '00000000-0000-7000-8000-000000000033';
const SYNTHETIC_TEXT = '合成路由隔离测试文字，不包含家庭资料。';
const FIXED_LOCAL_REPLY = '这条文字已仅保存在本地。当前试点未接入生成模型，暂不提供普通内容回答。';
const IDEMPOTENCY_KEY = Buffer.alloc(32, 17).toString('base64url');
const DELETION_IDEMPOTENCY_KEY = Buffer.alloc(32, 18).toString('base64url');

describe('local-pilot route-to-PostgreSQL live-test URL guard', () => {
  it('accepts only the fixed loopback PostgreSQL base boundary', () => {
    expect(
      validatedLocalLiveDatabaseUrl(
        'postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting',
      ),
    ).toBe('postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting');
  });
});

describe.skipIf(liveDatabaseUrl === undefined)(
  'exact unlistened pilot route composition with direct PostgreSQL 17 credentials',
  () => {
    it('binds proof/session/turns to one DB bundle and rejects replay, spouse crossing, revoke and delete', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const suffix = randomBytes(8).toString('hex');
      const databaseName = safeSqlIdentifier(`pa_pilot_route_${suffix}`);
      const schemaName = safeSqlIdentifier(`pilot_route_${suffix}`);
      const migratorRole = safeSqlIdentifier(`pilot_route_migrator_${suffix}`);
      const issuerRole = safeSqlIdentifier(`pilot_route_issuer_${suffix}`);
      const maintenanceRole = safeSqlIdentifier(`pilot_route_maintenance_${suffix}`);
      const runtimeRole = safeSqlIdentifier(`pilot_route_runtime_${suffix}`);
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
      const deployment = Object.freeze({
        host: '127.0.0.1',
        port: 5432,
        databaseName,
      });
      const admin = new Client({ connectionString: liveDatabaseUrl });
      let adminConnected = false;
      let databaseCreated = false;
      let migratorCreated = false;
      let issuerCreated = false;
      let maintenanceCreated = false;
      let runtimeCreated = false;
      let secretRoot: string | undefined;
      let issuerPool: Pool | undefined;
      let authorityAdmin: Client | undefined;
      let app: Awaited<ReturnType<typeof buildExactUnlistenedLocalPilotApp>> | undefined;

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

        const migratorUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          migratorRole,
          migratorPassword,
          schemaName,
        );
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

        const provisioningPool = new Pool({ connectionString: migratorUrl, max: 1 });
        try {
          await expect(
            provisionLocalPilotHousehold(provisioningPool, coordinates, {
              householdId: HOUSEHOLD,
              husbandMemberId: HUSBAND,
              wifeMemberId: WIFE,
            }),
          ).resolves.toEqual({
            state: 'created',
            householdId: HOUSEHOLD,
            husbandMemberId: HUSBAND,
            wifeMemberId: WIFE,
          });
        } finally {
          await provisioningPool.end();
        }

        const issuerUrl = credentialDatabaseUrl(
          liveDatabaseUrl,
          databaseName,
          issuerRole,
          issuerPassword,
          schemaName,
        );
        const runtimeUrl = credentialDatabaseUrlWithoutSearchPath(
          liveDatabaseUrl,
          databaseName,
          runtimeRole,
          runtimePassword,
        );
        secretRoot = await createExactSecretRoot(runtimeUrl);
        const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot });
        const issuerCodec = new HmacLocalPilotLoginProofCodec({
          signingKey: secrets.proofSigningKey,
        });
        issuerPool = new Pool({ connectionString: issuerUrl, max: 1 });
        const husbandProof = await registeredProof(issuerCodec, issuerPool, coordinates, HUSBAND);
        const wifeProof = await registeredProof(issuerCodec, issuerPool, coordinates, WIFE);
        const wifeRevokedProof = await registeredProof(issuerCodec, issuerPool, coordinates, WIFE);
        const husbandDeletedProof = await registeredProof(
          issuerCodec,
          issuerPool,
          coordinates,
          HUSBAND,
        );
        issuerCodec.dispose();

        app = await buildExactUnlistenedLocalPilotApp({
          audience: AUDIENCE,
          coordinates,
          deployment,
          secrets,
        });
        expect(isLocalRealTextPilotSecretFiles(secrets)).toBe(false);

        const ready = await app.inject({ method: 'GET', url: '/readyz', headers: { host: HOST } });
        expect(ready.statusCode).toBe(200);
        expect(ready.json()).toEqual({ status: 'ok' });

        const husbandLogin = await login(app, husbandProof);
        const wifeLogin = await login(app, wifeProof);
        expect(husbandLogin.statusCode).toBe(201);
        expect(wifeLogin.statusCode).toBe(201);
        expect((await login(app, husbandProof)).statusCode).toBe(401);
        const husbandCredentials = credentials(husbandLogin);
        const wifeCredentials = credentials(wifeLogin);

        const husbandCreated = await postTurn(app, husbandCredentials, SYNTHETIC_TEXT);
        const husbandReplay = await postTurn(app, husbandCredentials, SYNTHETIC_TEXT);
        const wifeCreated = await postTurn(app, wifeCredentials, SYNTHETIC_TEXT);
        expect(husbandCreated.statusCode).toBe(201);
        expect(husbandReplay.statusCode).toBe(200);
        expect(wifeCreated.statusCode).toBe(201);
        const husbandRequestId = husbandCreated.json<{ requestId: string }>().requestId;
        const wifeRequestId = wifeCreated.json<{ requestId: string }>().requestId;
        expect(husbandRequestId).toMatch(REQUEST_ID_PATTERN);
        expect(wifeRequestId).toMatch(REQUEST_ID_PATTERN);
        expect(husbandRequestId).not.toBe(wifeRequestId);
        expect(husbandReplay.json<{ requestId: string }>().requestId).toBe(husbandRequestId);

        const husbandOwn = await getTurn(app, husbandCredentials.cookie, husbandRequestId);
        expect(husbandOwn.statusCode).toBe(200);
        expect(husbandOwn.json()).toMatchObject({
          requestId: husbandRequestId,
          request: SYNTHETIC_TEXT,
        });
        expect((await getTurn(app, husbandCredentials.cookie, wifeRequestId)).statusCode).toBe(404);
        expect((await getTurn(app, wifeCredentials.cookie, husbandRequestId)).statusCode).toBe(404);

        authorityAdmin = new Client({
          connectionString: databaseUrlWithSearchPath(liveDatabaseUrl, databaseName, schemaName),
        });
        await authorityAdmin.connect();
        await expectPersistedRouteEvidence(authorityAdmin, [
          husbandProof,
          wifeProof,
          wifeRevokedProof,
          husbandDeletedProof,
        ]);
        const wifeForbidden = await requestDeletion(app, wifeCredentials);
        expect(wifeForbidden.statusCode).toBe(403);
        expect(wifeForbidden.json()).toEqual({
          requestId: expect.stringMatching(/\S/u) as unknown,
          code: 'forbidden',
          message: 'Request forbidden',
        });

        const stopped = await requestDeletion(app, husbandCredentials);
        const replayed = await requestDeletion(app, husbandCredentials);
        const wifeStillForbidden = await requestDeletion(app, wifeCredentials);
        expect(stopped.statusCode).toBe(201);
        expect(replayed.statusCode).toBe(200);
        expect(wifeStillForbidden.statusCode).toBe(403);
        expect(wifeStillForbidden.json()).toEqual({
          requestId: expect.stringMatching(/\S/u) as unknown,
          code: 'forbidden',
          message: 'Request forbidden',
        });
        const receipt = stopped.json<{
          requestId: string;
          status: string;
          stopUseEpoch: number;
          stoppedAt: string;
          replayed: boolean;
        }>();
        expect(receipt.requestId).toMatch(REQUEST_ID_PATTERN);
        expect(receipt).toMatchObject({
          status: 'stop_use_committed',
          stopUseEpoch: 1,
          replayed: false,
        });
        expect(new Date(receipt.stoppedAt).toISOString()).toBe(receipt.stoppedAt);
        expect(replayed.json()).toEqual({ ...receipt, replayed: true });
        expect(stopped.headers['set-cookie']).toContain('Max-Age=0');

        expect((await login(app, wifeRevokedProof)).statusCode).toBe(401);
        expect((await login(app, husbandDeletedProof)).statusCode).toBe(401);
        expect((await postTurn(app, husbandCredentials, '合成删除测试文字。')).statusCode).toBe(
          401,
        );
        expect((await postTurn(app, wifeCredentials, '合成删除后配偶测试文字。')).statusCode).toBe(
          401,
        );
        expect((await getTurn(app, husbandCredentials.cookie, husbandRequestId)).statusCode).toBe(
          404,
        );
        expect((await getTurn(app, wifeCredentials.cookie, wifeRequestId)).statusCode).toBe(404);
        const persistedDeletion = await authorityAdmin.query<{
          household_status: string;
          request_id: string;
          request_status: string;
          requested_by_member_id: string;
          revoked_members: string;
          stop_use_epoch: string;
          stopped_at: Date;
        }>(
          `SELECT request.request_id::text,
                  request.requested_by_member_id::text,
                  request.status AS request_status,
                  request.stop_use_epoch::text,
                  request.stopped_at,
                  household.status AS household_status,
                  (SELECT count(*)::text
                   FROM local_pilot_members AS member
                   WHERE member.household_id = request.household_id
                     AND member.status = 'revoked'
                     AND member.revoked_at = request.stopped_at) AS revoked_members
           FROM local_pilot_deletion_requests AS request
           JOIN local_pilot_households AS household ON household.id = request.household_id`,
        );
        expect(persistedDeletion.rows).toEqual([
          {
            household_status: 'deleting',
            request_id: receipt.requestId,
            request_status: 'stop_use_committed',
            requested_by_member_id: HUSBAND,
            revoked_members: '2',
            stop_use_epoch: '1',
            stopped_at: new Date(receipt.stoppedAt),
          },
        ]);
        await expectPersistedRouteEvidence(authorityAdmin, [
          husbandProof,
          wifeProof,
          wifeRevokedProof,
          husbandDeletedProof,
        ]);

        await app.close();
        app = undefined;
        await expectCrossBundleCompositionRejected(runtimeUrl, coordinates, deployment);
      } finally {
        await app?.close().catch(() => undefined);
        await authorityAdmin?.end().catch(() => undefined);
        await issuerPool?.end().catch(() => undefined);
        if (secretRoot !== undefined) {
          await rm(secretRoot, { recursive: true, force: false }).catch(() => undefined);
        }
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

async function registeredProof(
  codec: HmacLocalPilotLoginProofCodec,
  issuerPool: Pool,
  coordinates: LocalPilotDatabaseCoordinates,
  memberId: string,
): Promise<string> {
  const issued = await issueRegisteredLocalPilotLoginProof({
    codec,
    provider: issuerPool,
    coordinates,
    principal: { householdId: HOUSEHOLD, memberId },
    memberVersion: 1,
    audience: AUDIENCE,
  });
  if (issued === undefined) throw new Error('Expected registered synthetic proof');
  return issued.proof;
}

async function expectPersistedRouteEvidence(
  observer: Client,
  proofs: readonly string[],
): Promise<void> {
  const proofColumns = await observer.query<{ column_name: string }>(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'local_pilot_login_proofs'
     ORDER BY ordinal_position`,
  );
  expect(proofColumns.rows.map((row) => row.column_name)).toEqual([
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
  const proofRows = await observer.query<{
    jti_fingerprint: string;
    household_id: string;
    member_id: string;
    member_version: number;
    purpose: string;
    audience: string;
    issued_at: Date;
    not_before: Date;
    expires_at: Date;
    consumed_at: Date | null;
    persisted_at: Date;
  }>(`SELECT * FROM local_pilot_login_proofs ORDER BY jti_fingerprint`);
  expect(proofRows.rows).toHaveLength(4);
  expect(proofRows.rows.filter((row) => row.consumed_at !== null)).toHaveLength(2);
  expect(
    proofRows.rows.every(
      (row) =>
        row.purpose === 'local_pilot_login' &&
        row.audience === AUDIENCE &&
        row.household_id === HOUSEHOLD &&
        row.member_version === 1,
    ),
  ).toBe(true);
  const serializedProofRows = JSON.stringify(proofRows.rows);
  for (const proof of proofs) {
    const parts = proof.split('.');
    const payload = parts[1] ?? '';
    const signature = parts[2] ?? '';
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown[];
    const rawJti = claims[6];
    expect(serializedProofRows).not.toContain(proof);
    expect(serializedProofRows).not.toContain(signature);
    expect(typeof rawJti).toBe('string');
    expect(serializedProofRows).not.toContain(rawJti as string);
  }

  const turns = await observer.query<{
    request_fingerprint: string;
    request_ciphertext: Buffer;
    reply_ciphertext: Buffer;
  }>(
    `SELECT request_fingerprint, request_ciphertext, reply_ciphertext
     FROM local_pilot_turns ORDER BY member_id`,
  );
  expect(turns.rows).toHaveLength(2);
  for (const row of turns.rows) {
    expect(row.request_fingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(row.request_fingerprint).not.toContain(SYNTHETIC_TEXT);
    expect(row.request_ciphertext.subarray(0, 4).toString('ascii')).toBe('PAF2');
    expect(row.reply_ciphertext.subarray(0, 4).toString('ascii')).toBe('PAF2');
    expect(row.request_ciphertext.includes(Buffer.from(SYNTHETIC_TEXT, 'utf8'))).toBe(false);
    expect(row.reply_ciphertext.includes(Buffer.from(FIXED_LOCAL_REPLY, 'utf8'))).toBe(false);
  }
}

async function expectCrossBundleCompositionRejected(
  runtimeUrl: string,
  coordinates: LocalPilotDatabaseCoordinates,
  deployment: Readonly<{ host: string; port: number; databaseName: string }>,
): Promise<void> {
  const protectorA = fieldProtector(41);
  const protectorB = fieldProtector(42);
  let databaseA: LocalPilotRuntimeDatabaseBundle | undefined;
  let databaseB: LocalPilotRuntimeDatabaseBundle | undefined;
  let proofConsumer: DbBackedLocalPilotProofConsumer | undefined;
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(43),
    audience: AUDIENCE,
  });
  const requestIdDeriver = new HmacLocalPilotRequestIdDeriver({
    derivationKey: new Uint8Array(32).fill(44),
  });
  try {
    databaseA = await createLocalPilotRuntimeDatabaseBundle({
      databaseUrl: runtimeUrl,
      coordinates,
      deployment,
      fieldProtector: protectorA,
      replyPolicy: createLocalPilotLocalReplyPolicy(),
    });
    databaseB = await createLocalPilotRuntimeDatabaseBundle({
      databaseUrl: runtimeUrl,
      coordinates,
      deployment,
      fieldProtector: protectorB,
      replyPolicy: createLocalPilotLocalReplyPolicy(),
    });
    proofConsumer = new DbBackedLocalPilotProofConsumer({
      codec: new HmacLocalPilotLoginProofCodec({ signingKey: new Uint8Array(32).fill(45) }),
      runtimeDatabase: databaseB,
    });
    await expect(
      buildLocalPilotApp({
        audience: AUDIENCE,
        proofConsumer,
        sessionCodec,
        requestIdDeriver,
        runtimeDatabase: databaseA,
      }),
    ).rejects.toThrow(TypeError);
  } finally {
    proofConsumer?.dispose();
    sessionCodec.dispose();
    requestIdDeriver.dispose();
    if (databaseB !== undefined) await databaseB.dispose().catch(() => undefined);
    else protectorB.dispose();
    if (databaseA !== undefined) await databaseA.dispose().catch(() => undefined);
    else protectorA.dispose();
  }
}

function fieldProtector(fill: number): NodeAes256GcmKeyringFieldProtector {
  return new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'pilot_key',
    fingerprintKeyId: 'pilot_key',
    keys: [{ keyId: 'pilot_key', masterKey: new Uint8Array(32).fill(fill) }],
  });
}

async function createExactSecretRoot(runtimeUrl: string): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'pa-pilot-route-secret-'));
  const root = await realpath(created);
  await chmod(root, 0o700);
  await writeSecret(root, 'database-url', runtimeUrl);
  await writeSecret(
    root,
    'paf2-keyring.json',
    JSON.stringify({
      activeKeyId: 'pilot_key',
      fingerprintKeyId: 'pilot_key',
      keys: [{ keyId: 'pilot_key', masterKey: Buffer.alloc(32, 51).toString('base64url') }],
    }),
  );
  await writeSecret(root, 'proof-signing-key', Buffer.alloc(32, 52).toString('base64url'));
  await writeSecret(root, 'session-signing-key', Buffer.alloc(32, 53).toString('base64url'));
  await writeSecret(root, 'request-id-key', Buffer.alloc(32, 54).toString('base64url'));
  await execFileAsync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-subj',
      '/CN=127.0.0.1',
      '-days',
      '1',
      '-keyout',
      join(root, 'tls-private-key.pem'),
      '-out',
      join(root, 'tls-certificate.pem'),
    ],
    { timeout: 5_000 },
  );
  await chmod(join(root, 'tls-certificate.pem'), 0o400);
  await chmod(join(root, 'tls-private-key.pem'), 0o400);
  return root;
}

async function writeSecret(root: string, basename: string, value: string): Promise<void> {
  const path = join(root, basename);
  await writeFile(path, value, { mode: 0o600 });
  await chmod(path, 0o400);
}

function transportHeaders(includeOrigin: boolean): Record<string, string> {
  return {
    host: HOST,
    ...(includeOrigin ? { origin: AUDIENCE } : {}),
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  };
}

async function login(
  app: Awaited<ReturnType<typeof buildExactUnlistenedLocalPilotApp>>,
  proof: string,
) {
  return await app.inject({
    method: 'POST',
    url: '/pilot/v1/auth/sessions',
    headers: transportHeaders(true),
    payload: { proof },
  });
}

function credentials(response: Awaited<ReturnType<typeof login>>): Readonly<{
  cookie: string;
  csrfToken: string;
}> {
  const rendered = response.headers['set-cookie'];
  const cookie = (Array.isArray(rendered) ? rendered[0] : rendered)?.split(';')[0] ?? '';
  return Object.freeze({
    cookie,
    csrfToken: response.json<{ csrfToken: string }>().csrfToken,
  });
}

async function postTurn(
  app: Awaited<ReturnType<typeof buildExactUnlistenedLocalPilotApp>>,
  auth: Readonly<{ cookie: string; csrfToken: string }>,
  text: string,
) {
  return await app.inject({
    method: 'POST',
    url: '/pilot/v1/private-turns',
    headers: {
      ...transportHeaders(true),
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'idempotency-key': IDEMPOTENCY_KEY,
    },
    payload: { text },
  });
}

async function requestDeletion(
  app: Awaited<ReturnType<typeof buildExactUnlistenedLocalPilotApp>>,
  auth: Readonly<{ cookie: string; csrfToken: string }>,
) {
  return await app.inject({
    method: 'POST',
    url: '/pilot/v1/household/deletion-requests',
    headers: {
      ...transportHeaders(true),
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'idempotency-key': DELETION_IDEMPOTENCY_KEY,
    },
    payload: { confirmation: 'DELETE_HOUSEHOLD' },
  });
}

async function getTurn(
  app: Awaited<ReturnType<typeof buildExactUnlistenedLocalPilotApp>>,
  cookie: string,
  requestId: string,
) {
  return await app.inject({
    method: 'GET',
    url: `/pilot/v1/private-turns/${requestId}`,
    headers: { ...transportHeaders(false), cookie },
  });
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

function credentialDatabaseUrlWithoutSearchPath(
  connectionString: LocalLiveDatabaseUrl,
  databaseName: SafeSqlIdentifier,
  role: SafeSqlIdentifier,
  password: string,
): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  url.username = role;
  url.password = password;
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
    throw new Error('Local pilot route live test database URL is unsafe');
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
    throw new Error('Local pilot route live test database URL is unsafe');
  }
  return url.toString() as LocalLiveDatabaseUrl;
}
