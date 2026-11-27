import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdtemp, open, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { promisify } from 'node:util';

import { Client, Pool, type ClientConfig, type PoolConfig, type QueryResultRow } from 'pg';

import {
  isLocalRealTextPilotSecretFiles,
  loadLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE,
  LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC,
} from '@parenting-assistant/config';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotIssuerContract,
  assertLocalPilotMaintenanceCatalogContract,
  assertLocalPilotRuntimeContract,
  provisionLocalPilotHousehold,
  type LocalPilotDatabaseCoordinates,
} from '@parenting-assistant/db';

import {
  HmacLocalPilotLoginProofCodec,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';

const execFileAsync = promisify(execFile);
const PROFILE = LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE;
const MIGRATOR_ROLE = 'parenting_alpha_migrator_v1';
const INPUT_KEYS = ['adminDatabaseUrl', 'proofRoot', 'secretRoot'] as const;
const EXPECTED_MIGRATIONS = Object.freeze([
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
] as const);
const PROOF_FILES = Object.freeze(['husband.proof', 'wife.proof'] as const);
const TARGET_BASENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/u;
const PROOF_PATTERN = /^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u;
const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const ADMIN_DATABASE = 'postgres';
const KEY_ID = 'alpha_key_v1';
const MAX_PROOF_LIFETIME_MS = 15 * 60 * 1_000;
const BOOTSTRAP_ADVISORY_LOCK = 'parenting-assistant.local-real-text-alpha-bootstrap.v1';

export const LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_ERROR_CODE =
  'LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_FAILED' as const;

export const LOCAL_REAL_TEXT_ALPHA_PRINCIPALS = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000061',
  husbandMemberId: '00000000-0000-7000-8000-000000000062',
  wifeMemberId: '00000000-0000-7000-8000-000000000063',
});

export type LocalRealTextAlphaBootstrapInput = Readonly<{
  adminDatabaseUrl: string;
  proofRoot: string;
  secretRoot: string;
}>;

export type LocalRealTextAlphaBootstrapResult = Readonly<{
  status: 'ok';
  profile: typeof PROFILE.profile;
  secretRoot: string;
  proofRoot: string;
  proofs: Readonly<{
    husband: Readonly<{ file: 'husband.proof'; expiresAt: string }>;
    wife: Readonly<{ file: 'wife.proof'; expiresAt: string }>;
  }>;
}>;

type GeneratedMaterial = Readonly<{
  migratorPassword: string;
  issuerPassword: string;
  maintenancePassword: string;
  runtimePassword: string;
  paf2MasterKey: string;
  proofSigningKey: string;
  requestIdKey: string;
  sessionSigningKey: string;
}>;

type PreparedProof = Readonly<{ proof: string; expiresAt: string }>;
type PreparedProofs = Readonly<{ husband: PreparedProof; wife: PreparedProof }>;

type PreparedDatabase = Readonly<{
  proofs: PreparedProofs;
  complete(): Promise<void>;
  rollback(): Promise<void>;
}>;

type DirectoryIdentity = Readonly<{
  path: string;
  dev: bigint;
  ino: bigint;
}>;

type AlphaBootstrapDatabaseInput = Readonly<{
  adminDatabaseUrl: string;
  material: GeneratedMaterial;
}>;

export type LocalRealTextAlphaBootstrapDependencies = Readonly<{
  initializeDatabaseAndIssueProofs(input: AlphaBootstrapDatabaseInput): Promise<PreparedDatabase>;
  writeTlsPair(secretStagingRoot: string): Promise<void>;
  attestSecretRoot(secretStagingRoot: string, runtimeDatabaseUrl: string): Promise<void>;
  randomBase64Url32(): string;
}>;

export class LocalRealTextAlphaBootstrapError extends Error {
  readonly code = LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_ERROR_CODE;

  constructor() {
    super(LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_ERROR_CODE);
    this.name = 'LocalRealTextAlphaBootstrapError';
  }
}

const DEFAULT_DEPENDENCIES = Object.freeze({
  initializeDatabaseAndIssueProofs,
  writeTlsPair,
  attestSecretRoot,
  randomBase64Url32,
}) satisfies LocalRealTextAlphaBootstrapDependencies;

/**
 * Fresh-only local Alpha bootstrap. It creates a dedicated database and four
 * direct-login roles, provisions exactly one household/two members, registers
 * one proof per spouse, and publishes two private roots. No bearer or database
 * credential is returned; the CLI reports only paths and proof expiries.
 */
export async function bootstrapLocalRealTextAlpha(
  input: LocalRealTextAlphaBootstrapInput,
  dependencies: LocalRealTextAlphaBootstrapDependencies = DEFAULT_DEPENDENCIES,
): Promise<LocalRealTextAlphaBootstrapResult> {
  let secretStagingRoot: string | undefined;
  let proofStagingRoot: string | undefined;
  let publishedSecretRoot: DirectoryIdentity | undefined;
  let publishedProofRoot: DirectoryIdentity | undefined;
  let preparedDatabase: PreparedDatabase | undefined;
  try {
    const normalized = await normalizeInput(input);
    const safeDependencies = exactDependencies(dependencies);
    const material = generateDistinctMaterial(safeDependencies.randomBase64Url32);
    const runtimeDatabaseUrl = databaseUrl(
      normalized.adminDatabaseUrl,
      PROFILE.coordinates.runtimeRole,
      material.runtimePassword,
      PROFILE.deployment.databaseName,
    );

    secretStagingRoot = await createStagingRoot(normalized.secretRoot);
    proofStagingRoot = await createStagingRoot(normalized.proofRoot);
    await writeSecretBundle(secretStagingRoot, runtimeDatabaseUrl, material);
    await safeDependencies.writeTlsPair(secretStagingRoot);
    await assertExactPublishedDirectory(
      secretStagingRoot,
      LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.map(({ basename: name }) => name),
    );
    await safeDependencies.attestSecretRoot(secretStagingRoot, runtimeDatabaseUrl);

    preparedDatabase = normalizePreparedDatabase(
      await safeDependencies.initializeDatabaseAndIssueProofs({
        adminDatabaseUrl: normalized.adminDatabaseUrl,
        material,
      }),
    );
    const normalizedProofs = normalizeProofs(preparedDatabase.proofs);
    await writePrivateFile(join(proofStagingRoot, 'husband.proof'), normalizedProofs.husband.proof);
    await writePrivateFile(join(proofStagingRoot, 'wife.proof'), normalizedProofs.wife.proof);
    await assertExactPublishedDirectory(proofStagingRoot, PROOF_FILES);

    // Proofs are unusable without the separately published runtime bundle, so
    // publish them first and make the secret-root rename the completion point.
    await assertTargetAbsent(normalized.proofRoot);
    const proofIdentity = await directoryIdentity(proofStagingRoot);
    await rename(proofStagingRoot, normalized.proofRoot);
    publishedProofRoot = Object.freeze({ ...proofIdentity, path: normalized.proofRoot });
    proofStagingRoot = undefined;
    await assertTargetAbsent(normalized.secretRoot);
    const secretIdentity = await directoryIdentity(secretStagingRoot);
    await rename(secretStagingRoot, normalized.secretRoot);
    publishedSecretRoot = Object.freeze({ ...secretIdentity, path: normalized.secretRoot });
    secretStagingRoot = undefined;

    await assertExactPublishedDirectory(normalized.secretRoot, [
      ...LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.map(({ basename: name }) => name),
    ]);
    await assertExactPublishedDirectory(normalized.proofRoot, PROOF_FILES);
    await preparedDatabase.complete();
    preparedDatabase = undefined;
    return Object.freeze({
      status: 'ok',
      profile: PROFILE.profile,
      secretRoot: normalized.secretRoot,
      proofRoot: normalized.proofRoot,
      proofs: Object.freeze({
        husband: Object.freeze({
          file: 'husband.proof' as const,
          expiresAt: normalizedProofs.husband.expiresAt,
        }),
        wife: Object.freeze({
          file: 'wife.proof' as const,
          expiresAt: normalizedProofs.wife.expiresAt,
        }),
      }),
    });
  } catch {
    let databaseRolledBack = true;
    if (preparedDatabase !== undefined) {
      try {
        await preparedDatabase.rollback();
      } catch {
        databaseRolledBack = false;
      }
    }
    // If database cleanup is blocked, preserve already-published access
    // material for explicit operator recovery. Never erase the only runtime
    // credential while the dedicated database may still exist.
    if (databaseRolledBack) {
      await removePublishedRoot(publishedSecretRoot);
      await removePublishedRoot(publishedProofRoot);
    }
    await removeStagingRoot(secretStagingRoot);
    await removeStagingRoot(proofStagingRoot);
    throw new LocalRealTextAlphaBootstrapError();
  }
}

async function initializeDatabaseAndIssueProofs(
  input: AlphaBootstrapDatabaseInput,
): Promise<PreparedDatabase> {
  const coordinates = Object.freeze({
    issuerRole: PROFILE.coordinates.issuerRole,
    maintenanceRole: PROFILE.coordinates.maintenanceRole,
    runtimeRole: PROFILE.coordinates.runtimeRole,
    schemaName: PROFILE.coordinates.schemaName,
  }) satisfies LocalPilotDatabaseCoordinates;
  const admin = new Client(clientConfig(input.adminDatabaseUrl, 'pg_catalog'));
  let connected = false;
  let lockHeld = false;
  let databaseCreated = false;
  const createdRoles: string[] = [];
  try {
    await admin.connect();
    connected = true;
    const lock = await admin.query<{ locked: boolean } & QueryResultRow>(
      `SELECT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtext($1)) AS locked`,
      [BOOTSTRAP_ADVISORY_LOCK],
    );
    if (lock.rows.length !== 1 || lock.rows[0]?.locked !== true) invalid();
    lockHeld = true;
    await assertFreshAdminBoundary(admin);
    await createDirectRole(admin, MIGRATOR_ROLE, input.material.migratorPassword);
    createdRoles.push(MIGRATOR_ROLE);
    await createDirectRole(admin, PROFILE.coordinates.issuerRole, input.material.issuerPassword);
    createdRoles.push(PROFILE.coordinates.issuerRole);
    await createDirectRole(
      admin,
      PROFILE.coordinates.maintenanceRole,
      input.material.maintenancePassword,
    );
    createdRoles.push(PROFILE.coordinates.maintenanceRole);
    await createDirectRole(admin, PROFILE.coordinates.runtimeRole, input.material.runtimePassword);
    createdRoles.push(PROFILE.coordinates.runtimeRole);
    await admin.query(
      `CREATE DATABASE ${sqlIdentifier(PROFILE.deployment.databaseName)}
         OWNER ${sqlIdentifier(MIGRATOR_ROLE)}
         TEMPLATE template0`,
    );
    databaseCreated = true;
    await admin.query(
      `REVOKE CONNECT, TEMPORARY ON DATABASE ${sqlIdentifier(
        PROFILE.deployment.databaseName,
      )} FROM PUBLIC`,
    );
    await admin.query(
      `GRANT CONNECT ON DATABASE ${sqlIdentifier(PROFILE.deployment.databaseName)}
         TO ${sqlIdentifier(MIGRATOR_ROLE)},
            ${sqlIdentifier(PROFILE.coordinates.issuerRole)},
            ${sqlIdentifier(PROFILE.coordinates.maintenanceRole)},
            ${sqlIdentifier(PROFILE.coordinates.runtimeRole)}`,
    );
    const migratorUrl = databaseUrl(
      input.adminDatabaseUrl,
      MIGRATOR_ROLE,
      input.material.migratorPassword,
      PROFILE.deployment.databaseName,
    );
    await bootstrapSchema(migratorUrl);
    await migrateAndProvision(migratorUrl, coordinates);

    const proofKey = Buffer.from(input.material.proofSigningKey, 'base64url');
    const codec = new HmacLocalPilotLoginProofCodec({
      signingKey: proofKey,
      ttlMs: MAX_PROOF_LIFETIME_MS,
    });
    proofKey.fill(0);
    const issuerUrl = databaseUrl(
      input.adminDatabaseUrl,
      PROFILE.coordinates.issuerRole,
      input.material.issuerPassword,
      PROFILE.deployment.databaseName,
    );
    const issuerPool = new Pool(poolConfig(issuerUrl));
    try {
      const husband = await issueRegisteredLocalPilotLoginProof({
        codec,
        provider: issuerPool,
        coordinates,
        principal: {
          householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
          memberId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId,
        },
        memberVersion: 1,
        audience: PROFILE.audience,
      });
      const wife = await issueRegisteredLocalPilotLoginProof({
        codec,
        provider: issuerPool,
        coordinates,
        principal: {
          householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
          memberId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId,
        },
        memberVersion: 1,
        audience: PROFILE.audience,
      });
      if (husband === undefined || wife === undefined || husband.proof === wife.proof) invalid();
      await attestDirectRoles(input.adminDatabaseUrl, input.material, coordinates);
      return preparedDatabaseHandle(
        admin,
        Object.freeze({ husband, wife }),
        createdRoles,
        databaseCreated,
      );
    } finally {
      await issuerPool.end().catch(() => undefined);
      codec.dispose();
    }
  } catch {
    if (connected) {
      await rollbackCreatedDatabase(admin, createdRoles, databaseCreated, lockHeld).catch(
        () => undefined,
      );
      await admin.end().catch(() => undefined);
    }
    invalid();
  }
}

function preparedDatabaseHandle(
  admin: Client,
  proofs: PreparedProofs,
  createdRoles: readonly string[],
  databaseCreated: boolean,
): PreparedDatabase {
  let active = true;
  const exactCreatedRoles = Object.freeze([...createdRoles]);
  return Object.freeze({
    proofs,
    async complete(): Promise<void> {
      if (!active) invalid();
      active = false;
      try {
        await releaseBootstrapLock(admin);
      } catch {
        // Closing the exact admin connection also releases its session lock.
        // Database initialization is already complete and remains usable.
      }
      try {
        await admin.end();
      } catch {
        // Completion never transitions back into destructive rollback after
        // the database and both output roots have been fully attested.
      }
    },
    async rollback(): Promise<void> {
      if (!active) invalid();
      active = false;
      let failed = false;
      await rollbackCreatedDatabase(admin, exactCreatedRoles, databaseCreated, true).catch(() => {
        failed = true;
      });
      await admin.end().catch(() => {
        failed = true;
      });
      if (failed) invalid();
    },
  });
}

async function rollbackCreatedDatabase(
  admin: Client,
  createdRoles: readonly string[],
  databaseCreated: boolean,
  lockHeld: boolean,
): Promise<void> {
  if (databaseCreated) {
    // Every pool/client opened by this invocation has already been closed.
    // An ordinary DROP is intentional: an unexpected remaining connection is
    // a cleanup blocker, never authority to terminate an unrelated session.
    await admin.query(`DROP DATABASE ${sqlIdentifier(PROFILE.deployment.databaseName)}`);
  }
  for (const role of [...createdRoles].reverse()) {
    // Stop on the first failed reverse dependency instead of broadening the
    // cleanup after PostgreSQL has reported an unexpected ownership state.
    await admin.query(`DROP ROLE ${sqlIdentifier(role)}`);
  }
  const absent = await admin.query<{ absent: boolean } & QueryResultRow>(
    `SELECT NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_database WHERE datname = $1
                )
                AND NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = ANY($2::text[])
                ) AS absent`,
    [PROFILE.deployment.databaseName, createdRoles],
  );
  if (absent.rows.length !== 1 || absent.rows[0]?.absent !== true) invalid();
  if (lockHeld) await releaseBootstrapLock(admin);
}

async function releaseBootstrapLock(admin: Client): Promise<void> {
  const unlocked = await admin.query<{ unlocked: boolean } & QueryResultRow>(
    `SELECT pg_catalog.pg_advisory_unlock(pg_catalog.hashtext($1)) AS unlocked`,
    [BOOTSTRAP_ADVISORY_LOCK],
  );
  if (unlocked.rows.length !== 1 || unlocked.rows[0]?.unlocked !== true) invalid();
}

async function assertFreshAdminBoundary(client: Client): Promise<void> {
  const result = await client.query<{ boundary_ok: boolean } & QueryResultRow>(
    `SELECT current_user = session_user
            AND pg_catalog.current_setting('role') = 'none'
            AND pg_catalog.current_database() = $1
            AND role.rolsuper
            AND role.rolcreatedb
            AND role.rolcreaterole
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = ANY($2::text[])
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_database WHERE datname = $3
            ) AS boundary_ok
     FROM pg_catalog.pg_roles AS role
     WHERE role.rolname = current_user`,
    [
      ADMIN_DATABASE,
      [
        MIGRATOR_ROLE,
        PROFILE.coordinates.issuerRole,
        PROFILE.coordinates.maintenanceRole,
        PROFILE.coordinates.runtimeRole,
      ],
      PROFILE.deployment.databaseName,
    ],
  );
  if (result.rows.length !== 1 || result.rows[0]?.boundary_ok !== true) invalid();
}

async function createDirectRole(client: Client, role: string, password: string): Promise<void> {
  await client.query(
    `CREATE ROLE ${sqlIdentifier(role)}
       WITH LOGIN PASSWORD ${sqlLiteral(password)}
       NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
       NOINHERIT NOREPLICATION`,
  );
}

async function bootstrapSchema(migratorUrl: string): Promise<void> {
  const client = new Client(clientConfig(migratorUrl, 'pg_catalog'));
  await client.connect();
  try {
    await client.query(
      `CREATE SCHEMA ${sqlIdentifier(PROFILE.coordinates.schemaName)}
         AUTHORIZATION ${sqlIdentifier(MIGRATOR_ROLE)}`,
    );
    await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function migrateAndProvision(
  migratorUrl: string,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  const migrationPool = new Pool(poolConfig(migratorUrl));
  try {
    const applied = await applyLocalPilotSqlMigrations(migrationPool, coordinates);
    if (
      applied.length !== EXPECTED_MIGRATIONS.length ||
      applied.some((name, index) => name !== EXPECTED_MIGRATIONS[index])
    ) {
      invalid();
    }
  } finally {
    await migrationPool.end().catch(() => undefined);
  }

  const provisioningPool = new Pool(poolConfig(migratorUrl));
  try {
    const provisioned = await provisionLocalPilotHousehold(
      provisioningPool,
      coordinates,
      LOCAL_REAL_TEXT_ALPHA_PRINCIPALS,
    );
    if (
      provisioned.state !== 'created' ||
      provisioned.householdId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId ||
      provisioned.husbandMemberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId ||
      provisioned.wifeMemberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId
    ) {
      invalid();
    }
  } finally {
    await provisioningPool.end().catch(() => undefined);
  }
}

async function attestDirectRoles(
  adminDatabaseUrl: string,
  material: GeneratedMaterial,
  coordinates: LocalPilotDatabaseCoordinates,
): Promise<void> {
  const issuer = new Client(
    clientConfig(
      databaseUrl(
        adminDatabaseUrl,
        PROFILE.coordinates.issuerRole,
        material.issuerPassword,
        PROFILE.deployment.databaseName,
      ),
      PROFILE.coordinates.schemaName,
    ),
  );
  const runtime = new Client(
    clientConfig(
      databaseUrl(
        adminDatabaseUrl,
        PROFILE.coordinates.runtimeRole,
        material.runtimePassword,
        PROFILE.deployment.databaseName,
      ),
      PROFILE.coordinates.schemaName,
    ),
  );
  const maintenance = new Client(
    clientConfig(
      databaseUrl(
        adminDatabaseUrl,
        PROFILE.coordinates.maintenanceRole,
        material.maintenancePassword,
        PROFILE.deployment.databaseName,
      ),
      PROFILE.coordinates.schemaName,
    ),
  );
  try {
    await issuer.connect();
    await assertLocalPilotIssuerContract(issuer, coordinates);
    await maintenance.connect();
    await assertLocalPilotMaintenanceCatalogContract(maintenance, coordinates);
    const maintenanceIdentity = await maintenance.query<{ identity_ok: boolean } & QueryResultRow>(
      `SELECT current_user = session_user
              AND current_user = $1
              AND pg_catalog.current_setting('role') = 'none'
              AND pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($2)
              AND pg_catalog.current_schemas(false)::text[] = ARRAY[$2]::text[]
              AS identity_ok`,
      [PROFILE.coordinates.maintenanceRole, PROFILE.coordinates.schemaName],
    );
    if (
      maintenanceIdentity.rows.length !== 1 ||
      maintenanceIdentity.rows[0]?.identity_ok !== true
    ) {
      invalid();
    }
    await runtime.connect();
    await assertLocalPilotRuntimeContract(runtime, coordinates);
  } finally {
    await runtime.end().catch(() => undefined);
    await maintenance.end().catch(() => undefined);
    await issuer.end().catch(() => undefined);
  }
}

async function writeSecretBundle(
  root: string,
  runtimeDatabaseUrl: string,
  material: GeneratedMaterial,
): Promise<void> {
  await writePrivateFile(join(root, 'database-url'), runtimeDatabaseUrl);
  await writePrivateFile(
    join(root, 'paf2-keyring.json'),
    JSON.stringify({
      activeKeyId: KEY_ID,
      fingerprintKeyId: KEY_ID,
      keys: [{ keyId: KEY_ID, masterKey: material.paf2MasterKey }],
    }),
  );
  await writePrivateFile(join(root, 'proof-signing-key'), material.proofSigningKey);
  await writePrivateFile(join(root, 'request-id-key'), material.requestIdKey);
  await writePrivateFile(join(root, 'session-signing-key'), material.sessionSigningKey);
}

async function writeTlsPair(root: string): Promise<void> {
  const certificate = join(root, 'tls-certificate.pem');
  const privateKey = join(root, 'tls-private-key.pem');
  await execFileAsync(
    '/usr/bin/openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-pkeyopt',
      'ec_param_enc:named_curve',
      '-nodes',
      '-sha256',
      '-subj',
      '/CN=parenting-local-real-text-alpha',
      '-days',
      '30',
      '-addext',
      'subjectAltName=IP:127.0.0.1,DNS:localhost',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'keyUsage=critical,digitalSignature',
      '-addext',
      'extendedKeyUsage=serverAuth',
      '-keyout',
      privateKey,
      '-out',
      certificate,
    ],
    {
      cwd: root,
      env: { LANG: 'C', LC_ALL: 'C', PATH: '/usr/bin:/bin' },
      timeout: 10_000,
      maxBuffer: 16_384,
    },
  );
  await chmod(certificate, 0o400);
  await chmod(privateKey, 0o400);
}

async function attestSecretRoot(root: string, runtimeDatabaseUrl: string): Promise<void> {
  const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: root });
  try {
    if (!isLocalRealTextPilotSecretFiles(secrets) || secrets.databaseUrl !== runtimeDatabaseUrl) {
      invalid();
    }
  } finally {
    secrets.dispose();
  }
}

async function normalizeInput(
  input: LocalRealTextAlphaBootstrapInput,
): Promise<LocalRealTextAlphaBootstrapInput> {
  const record = exactRecord(input, INPUT_KEYS);
  const adminDatabaseUrl = normalizeAdminDatabaseUrl(record['adminDatabaseUrl']);
  const secretRoot = await normalizeTargetRoot(record['secretRoot']);
  const proofRoot = await normalizeTargetRoot(record['proofRoot']);
  const secretToProof = relative(secretRoot, proofRoot);
  const proofToSecret = relative(proofRoot, secretRoot);
  if (
    secretRoot === proofRoot ||
    !secretToProof.startsWith(`..${sep}`) ||
    !proofToSecret.startsWith(`..${sep}`)
  ) {
    invalid();
  }
  return Object.freeze({ adminDatabaseUrl, proofRoot, secretRoot });
}

function normalizeAdminDatabaseUrl(value: unknown): string {
  if (typeof value !== 'string' || value.trim() !== value || value.includes('\0')) invalid();
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    invalid();
  }
  let username: string;
  let password: string;
  try {
    username = decodeURIComponent(parsed.username);
    password = decodeURIComponent(parsed.password);
  } catch {
    invalid();
  }
  if (
    parsed.protocol !== 'postgresql:' ||
    parsed.hostname !== PROFILE.deployment.host ||
    Number(parsed.port) !== PROFILE.deployment.port ||
    parsed.pathname !== `/${ADMIN_DATABASE}` ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    !DATABASE_IDENTIFIER.test(username) ||
    password.length < 1 ||
    password.length > 256 ||
    [...password].some((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint !== undefined && (codePoint <= 31 || codePoint === 127);
    })
  ) {
    invalid();
  }
  return parsed.toString();
}

async function normalizeTargetRoot(value: unknown): Promise<string> {
  if (
    typeof value !== 'string' ||
    !isAbsolute(value) ||
    normalize(value) !== value ||
    value.endsWith(sep) ||
    !TARGET_BASENAME.test(basename(value))
  ) {
    invalid();
  }
  const parent = dirname(value);
  const parentStats = await lstat(parent);
  if (!parentStats.isDirectory() || parentStats.isSymbolicLink()) invalid();
  if ((await realpath(parent)) !== parent) invalid();
  await assertTargetAbsent(value);
  return value;
}

async function assertTargetAbsent(path: string): Promise<void> {
  try {
    await lstat(path);
    invalid();
  } catch (error) {
    if (error instanceof LocalRealTextAlphaBootstrapError) throw error;
    if (!isNodeError(error) || error.code !== 'ENOENT') invalid();
  }
}

async function createStagingRoot(target: string): Promise<string> {
  const root = await mkdtemp(join(dirname(target), `.${basename(target)}.staging-`));
  await chmod(root, 0o700);
  const resolved = await realpath(root);
  if (resolved !== root) invalid();
  return root;
}

async function writePrivateFile(path: string, value: string): Promise<void> {
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o400);
  try {
    await handle.writeFile(value, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await chmod(path, 0o400);
}

async function assertExactPublishedDirectory(
  root: string,
  expectedFiles: readonly string[],
): Promise<void> {
  const rootStats = await stat(root);
  if (!rootStats.isDirectory() || (rootStats.mode & 0o7777) !== 0o700) invalid();
  const entries = (await readdir(root)).sort();
  const expected = [...expectedFiles].sort();
  if (
    entries.length !== expected.length ||
    entries.some((entry, index) => entry !== expected[index])
  ) {
    invalid();
  }
  for (const entry of entries) {
    const fileStats = await lstat(join(root, entry));
    if (
      !fileStats.isFile() ||
      fileStats.isSymbolicLink() ||
      fileStats.nlink !== 1 ||
      (fileStats.mode & 0o7777) !== 0o400 ||
      fileStats.size < 1
    ) {
      invalid();
    }
  }
}

async function directoryIdentity(path: string): Promise<DirectoryIdentity> {
  const stats = await lstat(path, { bigint: true });
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    (stats.mode & 0o7777n) !== 0o700n ||
    (await realpath(path)) !== path
  ) {
    invalid();
  }
  return Object.freeze({ path, dev: stats.dev, ino: stats.ino });
}

async function removePublishedRoot(identity: DirectoryIdentity | undefined): Promise<void> {
  if (identity === undefined) return;
  try {
    const current = await directoryIdentity(identity.path);
    if (current.dev !== identity.dev || current.ino !== identity.ino) return;
    await rm(identity.path, { recursive: true, force: false });
  } catch {
    // Never broaden cleanup beyond the exact directory created by this call.
  }
}

async function removeStagingRoot(root: string | undefined): Promise<void> {
  if (root === undefined) return;
  try {
    const stats = await lstat(root);
    if (
      !stats.isDirectory() ||
      stats.isSymbolicLink() ||
      !basename(root).includes('.staging-') ||
      (await realpath(root)) !== root
    ) {
      return;
    }
    await rm(root, { recursive: true, force: false });
  } catch {
    // Preserve the fixed public error and never broaden a cleanup target.
  }
}

function generateDistinctMaterial(random: () => string): GeneratedMaterial {
  const values = Array.from({ length: 8 }, () => random());
  if (values.some((value) => !BASE64URL_32.test(value)) || new Set(values).size !== values.length) {
    invalid();
  }
  const [
    migratorPassword,
    issuerPassword,
    maintenancePassword,
    runtimePassword,
    paf2MasterKey,
    proofSigningKey,
    requestIdKey,
    sessionSigningKey,
  ] = values;
  if (
    migratorPassword === undefined ||
    issuerPassword === undefined ||
    maintenancePassword === undefined ||
    runtimePassword === undefined ||
    paf2MasterKey === undefined ||
    proofSigningKey === undefined ||
    requestIdKey === undefined ||
    sessionSigningKey === undefined
  ) {
    invalid();
  }
  return Object.freeze({
    migratorPassword,
    issuerPassword,
    maintenancePassword,
    runtimePassword,
    paf2MasterKey,
    proofSigningKey,
    requestIdKey,
    sessionSigningKey,
  });
}

function randomBase64Url32(): string {
  const bytes = randomBytes(32);
  try {
    return bytes.toString('base64url');
  } finally {
    bytes.fill(0);
  }
}

function normalizeProofs(value: PreparedProofs): PreparedProofs {
  const husband = normalizeProof(value?.husband);
  const wife = normalizeProof(value?.wife);
  if (husband.proof === wife.proof) invalid();
  return Object.freeze({ husband, wife });
}

function normalizePreparedDatabase(value: unknown): PreparedDatabase {
  const record = exactRecord(value, ['complete', 'proofs', 'rollback'] as const);
  if (typeof record['complete'] !== 'function' || typeof record['rollback'] !== 'function') {
    invalid();
  }
  return Object.freeze({
    proofs: normalizeProofs(record['proofs'] as PreparedProofs),
    complete: record['complete'] as () => Promise<void>,
    rollback: record['rollback'] as () => Promise<void>,
  });
}

function normalizeProof(value: unknown): PreparedProof {
  const record = exactRecord(value, ['expiresAt', 'proof'] as const);
  const proof = record['proof'];
  const expiresAt = record['expiresAt'];
  if (
    typeof proof !== 'string' ||
    !PROOF_PATTERN.test(proof) ||
    typeof expiresAt !== 'string' ||
    !CANONICAL_INSTANT.test(expiresAt) ||
    new Date(expiresAt).toISOString() !== expiresAt ||
    Date.parse(expiresAt) <= Date.now()
  ) {
    invalid();
  }
  return Object.freeze({ proof, expiresAt });
}

function exactDependencies(value: unknown): LocalRealTextAlphaBootstrapDependencies {
  const record = exactRecord(value, [
    'attestSecretRoot',
    'initializeDatabaseAndIssueProofs',
    'randomBase64Url32',
    'writeTlsPair',
  ] as const);
  if (
    typeof record['attestSecretRoot'] !== 'function' ||
    typeof record['initializeDatabaseAndIssueProofs'] !== 'function' ||
    typeof record['randomBase64Url32'] !== 'function' ||
    typeof record['writeTlsPair'] !== 'function'
  ) {
    invalid();
  }
  return value as LocalRealTextAlphaBootstrapDependencies;
}

function exactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid();
  const prototype: unknown = Object.getPrototypeOf(value);
  const actual = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    actual.length !== keys.length ||
    !actual.every(
      (key) =>
        typeof key === 'string' &&
        keys.includes(key) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  ) {
    invalid();
  }
  return value as Record<Keys[number], unknown>;
}

function databaseUrl(
  adminDatabaseUrl: string,
  user: string,
  password: string,
  databaseName: string,
): string {
  const url = new URL(adminDatabaseUrl);
  url.username = user;
  url.password = password;
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function clientConfig(connectionString: string, searchPath: string): ClientConfig {
  return {
    connectionString,
    options: `-c search_path=${searchPath}`,
    application_name: 'parenting-assistant-local-real-text-alpha-bootstrap-v1',
    connectionTimeoutMillis: 3_000,
    statement_timeout: 30_000,
    query_timeout: 35_000,
    lock_timeout: 10_000,
    idle_in_transaction_session_timeout: 30_000,
    ssl: false,
  };
}

function poolConfig(connectionString: string): PoolConfig {
  return {
    ...clientConfig(connectionString, PROFILE.coordinates.schemaName),
    max: 1,
    min: 0,
    maxUses: 1,
    idleTimeoutMillis: 1_000,
    allowExitOnIdle: true,
  };
}

function sqlIdentifier(value: string): string {
  if (!DATABASE_IDENTIFIER.test(value)) invalid();
  return `"${value}"`;
}

function sqlLiteral(value: string): string {
  if (!BASE64URL_32.test(value)) invalid();
  return `'${value}'`;
}

function isNodeError(value: unknown): value is NodeJS.ErrnoException {
  return value instanceof Error;
}

function invalid(): never {
  throw new LocalRealTextAlphaBootstrapError();
}
