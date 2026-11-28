import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  unlink,
} from 'node:fs/promises';
import { posix } from 'node:path';
import { promisify } from 'node:util';

import { Client, Pool, type ClientConfig, type PoolConfig } from 'pg';

import {
  isLocalRealTextPilotSecretFiles,
  loadLocalRealTextPilotSecretFiles,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC,
} from '@parenting-assistant/config';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotIssuerContract,
  assertLocalPilotRuntimeContract,
  provisionLocalPilotHousehold,
  type LocalPilotDatabaseCoordinates,
  type LocalPilotLoginProofRecord,
} from '@parenting-assistant/db';

import {
  HmacLocalPilotLoginProofCodec,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';
import {
  assertLocalPilotInitializationNonce,
  createLocalPilotOfflineReceipt,
  isExactLocalPilotRootBindOwnership,
  isExactLocalPilotRootBindPath,
  LOCAL_PILOT_MIGRATIONS,
  LOCAL_PILOT_OFFLINE_INIT_FAILED,
  LOCAL_PILOT_OFFLINE_OUTPUT_COMPLETE_BASENAME,
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
  localPilotReceiptSha256,
  parseLocalPilotOfflineReceipt,
  renderLocalPilotOutputComplete,
  renderLocalPilotPgdataCompletionMarker,
} from './offline-synthetic-contract.js';
import {
  createExactLocalPilotSyntheticHttpsHost,
  type LocalPilotSyntheticHttpsHost,
} from './synthetic-https-host.js';

const execFileAsync = promisify(execFile);
const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const OUTPUT_ROOT = '/output';
const RUNTIME_SECRET_ROOT = '/output/runtime-secrets';
const RECOVERY_SECRET_ROOT = '/output/recovery-secrets';
const RECOVERY_SOCKET_DIRECTORY = '/run/parenting-pilot-recovery/postgresql';
const PROOF_ROOT = '/output/one-time-proofs';
const PROOF_BASENAMES = Object.freeze([
  'husband-unused.proof',
  'husband.proof',
  'wife.proof',
] as const);
const RECEIPT_PATH = '/output/receipt.json';
const COMPLETE_PATH = posix.join(OUTPUT_ROOT, LOCAL_PILOT_OFFLINE_OUTPUT_COMPLETE_BASENAME);
const PUBLISHED_ROOT = '/published';
const PUBLISHED_RECEIPT_PATH = '/published/receipt.json';
const PUBLISHED_COMPLETE_PATH = '/published/COMPLETE';
const PGDATA = '/var/lib/postgresql/data';
const PGDATA_HBA_PATH = '/var/lib/postgresql/data/pg_hba.conf';
const PGDATA_CONFIG_PATH = '/var/lib/postgresql/data/postgresql.conf';
const SOCKET_DIRECTORY = '/run/parenting-pilot-init/socket';
const TLS_STAGING_DIRECTORY = '/run/parenting-pilot-init/tls';
const POSTGRES_CONTROL = '/usr/lib/postgresql/17/bin/pg_controldata';
const POSTGRES_ADMIN_ROLE = 'postgres';
const POSTGRES_UID = 999;
const POSTGRES_GID = 999;
const MAX_PROOF_BYTES = 768;
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const BASE64URL_32_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const PROOF_PATTERN = /^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const FRESH_INITDB_HBA_BYTES = 5_715;
const FRESH_INITDB_HBA_SHA256 = '370b5193c366173c8746e4275450e1b8797042fc1990b37b5f0ad299604ec0ce';
const FRESH_INITDB_CONFIG_BYTES = 30_956;
const FRESH_INITDB_CONFIG_SHA256 =
  '1132bd00e74089857ae5ce58648baf0969a5311774c1ace5faedbffa796f5a88';
const SEALED_PGDATA_HBA =
  'local all all reject\n' + 'host all all 0.0.0.0/0 reject\n' + 'host all all ::/0 reject\n';
const SEALED_PGDATA_CONFIG =
  "data_directory = '/var/lib/postgresql/data'\n" +
  "hba_file = '/var/lib/postgresql/data/pg_hba.conf'\n" +
  "listen_addresses = ''\n" +
  'port = 5432\n' +
  'max_connections = 4\n' +
  "password_encryption = 'scram-sha-256'\n" +
  'ssl = off\n' +
  "shared_preload_libraries = ''\n" +
  "unix_socket_directories = '/run/parenting-pilot-sealed-disabled'\n" +
  "unix_socket_group = ''\n" +
  'unix_socket_permissions = 0700\n' +
  'logging_collector = off\n' +
  'log_connections = off\n' +
  'log_disconnections = off\n' +
  "log_statement = 'none'\n" +
  'log_min_error_statement = panic\n' +
  'log_min_messages = panic\n';

const COORDINATES = Object.freeze({
  issuerRole: PROFILE.coordinates.issuerRole,
  maintenanceRole: PROFILE.coordinates.maintenanceRole,
  runtimeRole: PROFILE.coordinates.runtimeRole,
  schemaName: PROFILE.coordinates.schemaName,
}) satisfies LocalPilotDatabaseCoordinates;

const SECRET_BASENAMES = Object.freeze(
  LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.map(({ basename }) => basename),
);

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

type PreparedProofs = Readonly<{
  husband: Readonly<{
    proof: string;
    expiresAt: string;
    record: LocalPilotLoginProofRecord;
  }>;
  husbandUnused: Readonly<{
    proof: string;
    expiresAt: string;
    record: LocalPilotLoginProofRecord;
  }>;
  wife: Readonly<{
    proof: string;
    expiresAt: string;
    record: LocalPilotLoginProofRecord;
  }>;
}>;

export async function prepareLocalPilotSyntheticOfflineInitialization(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<void> {
  try {
    assertLocalPilotInitializationNonce(initializationNonce);
    assertWorkerIdentity(outputUid, outputGid);
    await assertExactDirectory(OUTPUT_ROOT, outputUid, outputGid, 0o700, []);
    await assertExactDirectory(TLS_STAGING_DIRECTORY, outputUid, outputGid, 0o700, []);

    await mkdir(RUNTIME_SECRET_ROOT, { mode: 0o700 });
    await mkdir(RECOVERY_SECRET_ROOT, { mode: 0o700 });
    await mkdir(PROOF_ROOT, { mode: 0o700 });
    await assertExactDirectory(RUNTIME_SECRET_ROOT, outputUid, outputGid, 0o700, []);
    await assertExactDirectory(RECOVERY_SECRET_ROOT, outputUid, outputGid, 0o700, []);
    await assertExactDirectory(PROOF_ROOT, outputUid, outputGid, 0o700, []);

    const material = generateDistinctMaterial();
    const runtimeUrl = createRuntimeDatabaseUrl(material.runtimePassword);
    const recoveryUrl = createRecoveryDatabaseUrl(material.maintenancePassword);
    await writeRuntimeSecretFiles(material, runtimeUrl, outputUid, outputGid);
    await writePrivateFile(
      posix.join(RECOVERY_SECRET_ROOT, 'database-url'),
      recoveryUrl,
      outputUid,
      outputGid,
    );
    const proofCodec = await attestSecretBundleAndCreateProofCodec();
    try {
      const proofs = await initializeDatabaseAndIssueProofs(material, proofCodec);
      await writePrivateFile(
        posix.join(PROOF_ROOT, 'husband-unused.proof'),
        proofs.husbandUnused.proof,
        outputUid,
        outputGid,
      );
      await writePrivateFile(
        posix.join(PROOF_ROOT, 'husband.proof'),
        proofs.husband.proof,
        outputUid,
        outputGid,
      );
      await writePrivateFile(
        posix.join(PROOF_ROOT, 'wife.proof'),
        proofs.wife.proof,
        outputUid,
        outputGid,
      );
      const receipt = JSON.stringify(
        createLocalPilotOfflineReceipt(
          initializerImageId,
          initializationNonce,
          proofs.husband.expiresAt,
          proofs.husbandUnused.expiresAt,
          proofs.wife.expiresAt,
        ),
      );
      await writePrivateFile(RECEIPT_PATH, receipt, outputUid, outputGid);
      await fsyncDirectory(RUNTIME_SECRET_ROOT);
      await fsyncDirectory(RECOVERY_SECRET_ROOT);
      await fsyncDirectory(PROOF_ROOT);
      await fsyncDirectory(OUTPUT_ROOT);
      await assertWrittenProofs(proofCodec, proofs, outputUid, outputGid);
      await assertPreparedOutput(initializerImageId, initializationNonce, outputUid, outputGid);
    } finally {
      proofCodec.dispose();
    }
  } catch {
    throw new Error(LOCAL_PILOT_OFFLINE_INIT_FAILED);
  }
}

async function assertWrittenProofs(
  codec: HmacLocalPilotLoginProofCodec,
  expected: PreparedProofs,
  outputUid: number,
  outputGid: number,
): Promise<void> {
  for (const [name, prepared] of [
    ['husband-unused', expected.husbandUnused],
    ['husband', expected.husband],
    ['wife', expected.wife],
  ] as const) {
    const proof = await readStableExactFile(
      posix.join(PROOF_ROOT, `${name}.proof`),
      outputUid,
      outputGid,
      0o400,
      MAX_PROOF_BYTES,
    );
    if (proof !== prepared.proof) fail();
    const record = verifyIssuedProof(codec, proof, prepared.expiresAt, prepared.record.memberId);
    if (!sameProofRecord(record, prepared.record)) fail();
  }
}

function sameProofRecord(
  left: LocalPilotLoginProofRecord,
  right: LocalPilotLoginProofRecord,
): boolean {
  return (
    left.jtiFingerprint === right.jtiFingerprint &&
    left.householdId === right.householdId &&
    left.memberId === right.memberId &&
    left.memberVersion === right.memberVersion &&
    left.purpose === right.purpose &&
    left.audience === right.audience &&
    left.issuedAt === right.issuedAt &&
    left.notBefore === right.notBefore &&
    left.expiresAt === right.expiresAt
  );
}

/** Called as root only after the bootstrap PostgreSQL postmaster has stopped cleanly. */
export async function sealLocalPilotSyntheticOfflineOutput(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<void> {
  try {
    assertRootMarkerWriter();
    assertOutputIdentity(outputUid, outputGid);
    const receipt = await assertPreparedOutputFromRootBind(
      initializerImageId,
      initializationNonce,
      outputUid,
      outputGid,
    );
    await assertCleanStoppedPgdata();
    await sealFreshInitdbDefaultConfiguration(initializationNonce);
    await assertSealedPgdataDefaultConfiguration();
    const receiptSha256 = localPilotReceiptSha256(receipt);
    await writeRootBindPrivateFile(
      COMPLETE_PATH,
      renderLocalPilotOutputComplete(initializerImageId, initializationNonce, receiptSha256),
      outputUid,
      outputGid,
    );
    await fsyncDirectory(OUTPUT_ROOT);
    await assertSealedOutput(initializerImageId, initializationNonce, outputUid, outputGid);
  } catch {
    throw new Error(LOCAL_PILOT_OFFLINE_INIT_FAILED);
  }
}

/**
 * Runs in a second network-none container after host-side atomic publication
 * and parent-directory fsync. It is the sole writer of the final PGDATA marker.
 */
export async function writeLocalPilotSyntheticPgdataCompletionMarker(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<void> {
  try {
    assertRootMarkerWriter();
    assertOutputIdentity(outputUid, outputGid);
    await assertExactRootBindDirectory(PUBLISHED_ROOT, outputUid, outputGid, 0o700, [
      'COMPLETE',
      'one-time-proofs',
      'receipt.json',
      'recovery-secrets',
      'runtime-secrets',
    ]);
    const receipt = await readStableExactRootBindFile(
      PUBLISHED_RECEIPT_PATH,
      outputUid,
      outputGid,
      0o400,
      16_384,
    );
    parseLocalPilotOfflineReceipt(receipt, initializerImageId, initializationNonce);
    const receiptSha256 = localPilotReceiptSha256(receipt);
    if (!matchesEntirePattern(SHA256_PATTERN, receiptSha256)) fail();
    const complete = await readStableExactRootBindFile(
      PUBLISHED_COMPLETE_PATH,
      outputUid,
      outputGid,
      0o400,
      1_024,
    );
    if (
      complete !==
      renderLocalPilotOutputComplete(initializerImageId, initializationNonce, receiptSha256)
    ) {
      fail();
    }
    await assertCleanStoppedPgdata();
    await assertSealedPgdataDefaultConfiguration();
    const markerPath = posix.join(PGDATA, LOCAL_PILOT_PGDATA_COMPLETION_BASENAME);
    const marker = renderLocalPilotPgdataCompletionMarker(
      initializerImageId,
      initializationNonce,
      receiptSha256,
    );
    await writeAtomicPgdataMarker(markerPath, `${markerPath}.${initializationNonce}.tmp`, marker);
    await fsyncDirectory(PGDATA);
    const markerBytes = Buffer.byteLength(marker);
    await assertCleanStoppedPgdata(markerBytes);
    await assertSealedPgdataDefaultConfiguration();
    const installed = await readStableExactFile(
      markerPath,
      POSTGRES_UID,
      POSTGRES_GID,
      0o400,
      markerBytes,
    );
    if (installed !== marker) fail();
  } catch {
    throw new Error(LOCAL_PILOT_OFFLINE_INIT_FAILED);
  }
}

async function writeRuntimeSecretFiles(
  material: GeneratedMaterial,
  runtimeUrl: string,
  outputUid: number,
  outputGid: number,
): Promise<void> {
  await writePrivateFile(
    posix.join(RUNTIME_SECRET_ROOT, 'database-url'),
    runtimeUrl,
    outputUid,
    outputGid,
  );
  await writePrivateFile(
    posix.join(RUNTIME_SECRET_ROOT, 'paf2-keyring.json'),
    JSON.stringify({
      activeKeyId: 'pilot_key_v1',
      fingerprintKeyId: 'pilot_key_v1',
      keys: [{ keyId: 'pilot_key_v1', masterKey: material.paf2MasterKey }],
    }),
    outputUid,
    outputGid,
  );
  await writePrivateFile(
    posix.join(RUNTIME_SECRET_ROOT, 'proof-signing-key'),
    material.proofSigningKey,
    outputUid,
    outputGid,
  );
  await writePrivateFile(
    posix.join(RUNTIME_SECRET_ROOT, 'request-id-key'),
    material.requestIdKey,
    outputUid,
    outputGid,
  );
  await writePrivateFile(
    posix.join(RUNTIME_SECRET_ROOT, 'session-signing-key'),
    material.sessionSigningKey,
    outputUid,
    outputGid,
  );
  const tls = await generateExactTlsPair();
  try {
    await writePrivateFile(
      posix.join(RUNTIME_SECRET_ROOT, 'tls-certificate.pem'),
      tls.certificate,
      outputUid,
      outputGid,
    );
    await writePrivateFile(
      posix.join(RUNTIME_SECRET_ROOT, 'tls-private-key.pem'),
      tls.privateKey,
      outputUid,
      outputGid,
    );
  } finally {
    tls.certificate.fill(0);
    tls.privateKey.fill(0);
  }
}

async function generateExactTlsPair(): Promise<
  Readonly<{
    certificate: Buffer;
    privateKey: Buffer;
  }>
> {
  const certificatePath = posix.join(TLS_STAGING_DIRECTORY, 'certificate.pem');
  const privateKeyPath = posix.join(TLS_STAGING_DIRECTORY, 'private-key.pem');
  await execFileAsync(
    '/usr/bin/openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-sha256',
      '-subj',
      '/CN=parenting-pilot-synthetic',
      '-days',
      '30',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'keyUsage=critical,digitalSignature',
      '-addext',
      'extendedKeyUsage=serverAuth',
      '-keyout',
      privateKeyPath,
      '-out',
      certificatePath,
    ],
    {
      cwd: TLS_STAGING_DIRECTORY,
      env: exactChildEnvironment(),
      timeout: 10_000,
      maxBuffer: 16_384,
    },
  );
  await chmod(certificatePath, 0o400);
  await chmod(privateKeyPath, 0o400);
  return Object.freeze({
    certificate: Buffer.from(await readFile(certificatePath)),
    privateKey: Buffer.from(await readFile(privateKeyPath)),
  });
}

async function attestSecretBundleAndCreateProofCodec(): Promise<HmacLocalPilotLoginProofCodec> {
  const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: RUNTIME_SECRET_ROOT });
  if (!isLocalRealTextPilotSecretFiles(secrets)) fail();
  let host: LocalPilotSyntheticHttpsHost | undefined;
  let codec: HmacLocalPilotLoginProofCodec | undefined;
  try {
    host = createExactLocalPilotSyntheticHttpsHost(secrets);
    codec = new HmacLocalPilotLoginProofCodec({ signingKey: secrets.proofSigningKey });
    secrets.dispose();
    await host.dispose();
    host = undefined;
    return codec;
  } catch {
    try {
      await host?.dispose();
    } catch {
      // The public initializer still emits one fixed failure.
    }
    codec?.dispose();
    secrets.dispose();
    fail();
  }
}

async function initializeDatabaseAndIssueProofs(
  material: GeneratedMaterial,
  proofCodec: HmacLocalPilotLoginProofCodec,
): Promise<PreparedProofs> {
  assertFixedIdentifiers();
  const admin = new Client(databaseClientConfig(POSTGRES_ADMIN_ROLE, undefined, 'postgres'));
  let adminConnected = false;
  try {
    await admin.connect();
    adminConnected = true;
    await assertFreshCluster(admin);
    await createDirectRole(admin, PROFILE.coordinates.migratorRole, material.migratorPassword);
    await createDirectRole(admin, PROFILE.coordinates.issuerRole, material.issuerPassword);
    await createDirectRole(
      admin,
      PROFILE.coordinates.maintenanceRole,
      material.maintenancePassword,
    );
    await createDirectRole(admin, PROFILE.coordinates.runtimeRole, material.runtimePassword);
    await admin.query(
      `CREATE DATABASE ${sqlIdentifier(PROFILE.deployment.databaseName)}
         OWNER ${sqlIdentifier(PROFILE.coordinates.migratorRole)}`,
    );
    await admin.query(
      `REVOKE CONNECT, TEMPORARY ON DATABASE ${sqlIdentifier(
        PROFILE.deployment.databaseName,
      )} FROM PUBLIC`,
    );
    await admin.query(
      `GRANT CONNECT ON DATABASE ${sqlIdentifier(PROFILE.deployment.databaseName)}
         TO ${sqlIdentifier(PROFILE.coordinates.migratorRole)},
            ${sqlIdentifier(PROFILE.coordinates.issuerRole)},
            ${sqlIdentifier(PROFILE.coordinates.maintenanceRole)},
            ${sqlIdentifier(PROFILE.coordinates.runtimeRole)}`,
    );

    await bootstrapSchema(material.migratorPassword);
    await migrateAndProvision(material.migratorPassword);
    const proofs = await issueFixedProofs(proofCodec, material.issuerPassword);
    await attestDirectServiceRoles(
      material.issuerPassword,
      material.maintenancePassword,
      material.runtimePassword,
    );
    await assertFinalAdminBoundary(admin, proofs);
    await admin.query('CHECKPOINT');
    await admin.query(`ALTER ROLE ${sqlIdentifier(POSTGRES_ADMIN_ROLE)} NOLOGIN PASSWORD NULL`);
    const sealed = await admin.query<{ sealed: boolean }>(
      `SELECT NOT rolcanlogin AND rolpassword IS NULL AS sealed
       FROM pg_catalog.pg_authid
       WHERE rolname = $1`,
      [POSTGRES_ADMIN_ROLE],
    );
    if (sealed.rows.length !== 1 || sealed.rows[0]?.sealed !== true) fail();
    await admin.query('CHECKPOINT');
    return proofs;
  } finally {
    if (adminConnected) await admin.end().catch(() => undefined);
  }
}

async function assertFreshCluster(admin: Client): Promise<void> {
  const boundary = await admin.query<{ clean: boolean }>(
    `SELECT
       current_user = session_user
       AND current_user = $1
       AND pg_catalog.current_setting('role') = 'none'
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = ANY($2::text[])
       )
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_database WHERE datname = $3
       ) AS clean`,
    [
      POSTGRES_ADMIN_ROLE,
      [
        PROFILE.coordinates.migratorRole,
        PROFILE.coordinates.issuerRole,
        PROFILE.coordinates.maintenanceRole,
        PROFILE.coordinates.runtimeRole,
      ],
      PROFILE.deployment.databaseName,
    ],
  );
  if (boundary.rows.length !== 1 || boundary.rows[0]?.clean !== true) fail();
}

async function createDirectRole(admin: Client, role: string, password: string): Promise<void> {
  if (!matchesEntirePattern(BASE64URL_32_PATTERN, password)) fail();
  await admin.query(
    `CREATE ROLE ${sqlIdentifier(role)}
       WITH LOGIN PASSWORD ${sqlLiteral(password)}
       NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
       NOINHERIT NOREPLICATION`,
  );
}

async function bootstrapSchema(migratorPassword: string): Promise<void> {
  const migrator = new Client(
    databaseClientConfig(
      PROFILE.coordinates.migratorRole,
      migratorPassword,
      PROFILE.deployment.databaseName,
    ),
  );
  await migrator.connect();
  try {
    await migrator.query(
      `CREATE SCHEMA ${sqlIdentifier(PROFILE.coordinates.schemaName)}
         AUTHORIZATION ${sqlIdentifier(PROFILE.coordinates.migratorRole)}`,
    );
    await migrator.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  } finally {
    await migrator.end();
  }
}

async function migrateAndProvision(migratorPassword: string): Promise<void> {
  const pool = new Pool(
    databasePoolConfig(
      PROFILE.coordinates.migratorRole,
      migratorPassword,
      PROFILE.deployment.databaseName,
      PROFILE.coordinates.schemaName,
    ),
  );
  try {
    const applied = await applyLocalPilotSqlMigrations(pool, COORDINATES);
    if (
      applied.length !== LOCAL_PILOT_MIGRATIONS.length ||
      applied.some((name, index) => name !== LOCAL_PILOT_MIGRATIONS[index]?.name)
    ) {
      fail();
    }
    const provisioned = await provisionLocalPilotHousehold(pool, COORDINATES, {
      householdId: PROFILE.principals.householdId,
      husbandMemberId: PROFILE.principals.husbandMemberId,
      wifeMemberId: PROFILE.principals.wifeMemberId,
    });
    if (
      provisioned.state !== 'created' ||
      provisioned.householdId !== PROFILE.principals.householdId ||
      provisioned.husbandMemberId !== PROFILE.principals.husbandMemberId ||
      provisioned.wifeMemberId !== PROFILE.principals.wifeMemberId
    ) {
      fail();
    }
  } finally {
    await pool.end();
  }
}

async function issueFixedProofs(
  codec: HmacLocalPilotLoginProofCodec,
  issuerPassword: string,
): Promise<PreparedProofs> {
  const pool = new Pool(
    databasePoolConfig(
      PROFILE.coordinates.issuerRole,
      issuerPassword,
      PROFILE.deployment.databaseName,
      PROFILE.coordinates.schemaName,
    ),
  );
  try {
    const husband = await issueRegisteredLocalPilotLoginProof({
      codec,
      provider: pool,
      coordinates: COORDINATES,
      principal: {
        householdId: PROFILE.principals.householdId,
        memberId: PROFILE.principals.husbandMemberId,
      },
      memberVersion: 1,
      audience: PROFILE.audience,
    });
    const husbandUnused = await issueRegisteredLocalPilotLoginProof({
      codec,
      provider: pool,
      coordinates: COORDINATES,
      principal: {
        householdId: PROFILE.principals.householdId,
        memberId: PROFILE.principals.husbandMemberId,
      },
      memberVersion: 1,
      audience: PROFILE.audience,
    });
    const wife = await issueRegisteredLocalPilotLoginProof({
      codec,
      provider: pool,
      coordinates: COORDINATES,
      principal: {
        householdId: PROFILE.principals.householdId,
        memberId: PROFILE.principals.wifeMemberId,
      },
      memberVersion: 1,
      audience: PROFILE.audience,
    });
    if (
      husband === undefined ||
      husbandUnused === undefined ||
      wife === undefined ||
      new Set([husband.proof, husbandUnused.proof, wife.proof]).size !== 3 ||
      !matchesEntirePattern(PROOF_PATTERN, husband.proof) ||
      !matchesEntirePattern(PROOF_PATTERN, husbandUnused.proof) ||
      !matchesEntirePattern(PROOF_PATTERN, wife.proof)
    ) {
      fail();
    }
    const husbandRecord = verifyIssuedProof(
      codec,
      husband.proof,
      husband.expiresAt,
      PROFILE.principals.husbandMemberId,
    );
    const husbandUnusedRecord = verifyIssuedProof(
      codec,
      husbandUnused.proof,
      husbandUnused.expiresAt,
      PROFILE.principals.husbandMemberId,
    );
    const wifeRecord = verifyIssuedProof(
      codec,
      wife.proof,
      wife.expiresAt,
      PROFILE.principals.wifeMemberId,
    );
    if (
      new Set([
        husbandRecord.jtiFingerprint,
        husbandUnusedRecord.jtiFingerprint,
        wifeRecord.jtiFingerprint,
      ]).size !== 3
    ) {
      fail();
    }
    return Object.freeze({
      husband: Object.freeze({
        proof: husband.proof,
        expiresAt: husband.expiresAt,
        record: husbandRecord,
      }),
      husbandUnused: Object.freeze({
        proof: husbandUnused.proof,
        expiresAt: husbandUnused.expiresAt,
        record: husbandUnusedRecord,
      }),
      wife: Object.freeze({ proof: wife.proof, expiresAt: wife.expiresAt, record: wifeRecord }),
    });
  } finally {
    await pool.end();
  }
}

function verifyIssuedProof(
  codec: HmacLocalPilotLoginProofCodec,
  proof: string,
  expiresAt: string,
  memberId: string,
): LocalPilotLoginProofRecord {
  const record = codec.verify({
    proof,
    purpose: 'local_pilot_login',
    audience: PROFILE.audience,
  });
  if (
    record === undefined ||
    !matchesEntirePattern(SHA256_PATTERN, record.jtiFingerprint) ||
    record.householdId !== PROFILE.principals.householdId ||
    record.memberId !== memberId ||
    record.memberVersion !== 1 ||
    record.purpose !== 'local_pilot_login' ||
    record.audience !== PROFILE.audience ||
    record.expiresAt !== expiresAt
  ) {
    fail();
  }
  return record;
}

async function attestDirectServiceRoles(
  issuerPassword: string,
  maintenancePassword: string,
  runtimePassword: string,
): Promise<void> {
  const issuer = new Client(
    databaseClientConfig(
      PROFILE.coordinates.issuerRole,
      issuerPassword,
      PROFILE.deployment.databaseName,
      PROFILE.coordinates.schemaName,
    ),
  );
  const runtime = new Client(
    databaseClientConfig(
      PROFILE.coordinates.runtimeRole,
      runtimePassword,
      PROFILE.deployment.databaseName,
      PROFILE.coordinates.schemaName,
    ),
  );
  const maintenance = new Client(
    databaseClientConfig(
      PROFILE.coordinates.maintenanceRole,
      maintenancePassword,
      PROFILE.deployment.databaseName,
      PROFILE.coordinates.schemaName,
    ),
  );
  try {
    await issuer.connect();
    await assertLocalPilotIssuerContract(issuer, COORDINATES);
    await maintenance.connect();
    const maintenanceIdentity = await maintenance.query<{ identity_ok: boolean }>(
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
      fail();
    }
    await runtime.connect();
    await assertLocalPilotRuntimeContract(runtime, COORDINATES);
  } finally {
    await runtime.end().catch(() => undefined);
    await maintenance.end().catch(() => undefined);
    await issuer.end().catch(() => undefined);
  }
}

async function assertFinalAdminBoundary(admin: Client, proofs: PreparedProofs): Promise<void> {
  const result = await admin.query<{
    roles_ok: boolean;
    database_ok: boolean;
    cluster_ok: boolean;
  }>(
    `SELECT
       (
         SELECT count(*) = 4
                AND bool_and(role.rolcanlogin)
                AND bool_and(NOT role.rolsuper)
                AND bool_and(NOT role.rolbypassrls)
                AND bool_and(NOT role.rolcreatedb)
                AND bool_and(NOT role.rolcreaterole)
                AND bool_and(NOT role.rolinherit)
                AND bool_and(NOT role.rolreplication)
                AND bool_and(role.rolpassword LIKE 'SCRAM-SHA-256$%')
                AND count(DISTINCT role.rolpassword) = 4
         FROM pg_catalog.pg_authid AS role
         WHERE role.rolname = ANY($1::text[])
       ) AS roles_ok,
       (
         SELECT count(*) = 1
                AND bool_and(pg_catalog.pg_get_userbyid(database.datdba) = $2)
                AND bool_and(NOT database.datistemplate)
                AND bool_and(database.datallowconn)
         FROM pg_catalog.pg_database AS database
         WHERE database.datname = $3
       ) AS database_ok,
       NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_roles AS role
         WHERE role.rolname NOT LIKE 'pg\\_%' ESCAPE '\\'
           AND role.rolname <> ALL($4::text[])
       )
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_database AS database
         WHERE NOT database.datistemplate
           AND database.datname <> ALL($5::text[])
       )
       AND NOT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_auth_members AS membership
         JOIN pg_catalog.pg_roles AS granted ON granted.oid = membership.roleid
         JOIN pg_catalog.pg_roles AS member ON member.oid = membership.member
         WHERE granted.rolname = ANY($4::text[])
            OR member.rolname = ANY($4::text[])
       ) AS cluster_ok`,
    [
      [
        PROFILE.coordinates.migratorRole,
        PROFILE.coordinates.issuerRole,
        PROFILE.coordinates.maintenanceRole,
        PROFILE.coordinates.runtimeRole,
      ],
      PROFILE.coordinates.migratorRole,
      PROFILE.deployment.databaseName,
      [
        POSTGRES_ADMIN_ROLE,
        PROFILE.coordinates.migratorRole,
        PROFILE.coordinates.issuerRole,
        PROFILE.coordinates.maintenanceRole,
        PROFILE.coordinates.runtimeRole,
      ],
      ['postgres', PROFILE.deployment.databaseName],
    ],
  );
  const state = result.rows[0];
  if (
    result.rows.length !== 1 ||
    state?.roles_ok !== true ||
    state.database_ok !== true ||
    state.cluster_ok !== true
  ) {
    fail();
  }

  const observer = new Client(
    databaseClientConfig(POSTGRES_ADMIN_ROLE, undefined, PROFILE.deployment.databaseName),
  );
  await observer.connect();
  try {
    const authority = await observer.query<{ authority_ok: boolean }>(
      `SELECT
         (
           SELECT count(*) = 1
                  AND bool_and(household.id = $1)
                  AND bool_and(household.status = 'active')
                  AND bool_and(household.stop_use_epoch = 0)
           FROM ${sqlIdentifier(PROFILE.coordinates.schemaName)}.local_pilot_households AS household
         )
         AND (
           SELECT count(*) = 2
                  AND count(*) FILTER (
                    WHERE member.id = $2
                      AND member.household_id = $1
                      AND member.relationship = 'husband'
                  ) = 1
                  AND count(*) FILTER (
                    WHERE member.id = $3
                      AND member.household_id = $1
                      AND member.relationship = 'wife'
                  ) = 1
                  AND bool_and(member.status = 'active')
                  AND bool_and(member.version = 1)
                  AND bool_and(member.revoked_at IS NULL)
           FROM ${sqlIdentifier(PROFILE.coordinates.schemaName)}.local_pilot_members AS member
         )
         AND (
           SELECT count(*) = 3
                  AND count(DISTINCT proof.jti_fingerprint) = 3
                  AND count(*) FILTER (
                    WHERE proof.jti_fingerprint = $5
                      AND proof.member_id = $2
                      AND proof.household_id = $1
                      AND proof.member_version = $6
                      AND proof.purpose = $7
                      AND proof.audience = $4
                      AND proof.issued_at = $8::timestamptz
                      AND proof.not_before = $9::timestamptz
                      AND proof.expires_at = $10::timestamptz
                  ) = 1
                  AND count(*) FILTER (
                    WHERE proof.jti_fingerprint = $11
                      AND proof.member_id = $2
                      AND proof.household_id = $1
                      AND proof.member_version = $12
                      AND proof.purpose = $13
                      AND proof.audience = $4
                      AND proof.issued_at = $14::timestamptz
                      AND proof.not_before = $15::timestamptz
                      AND proof.expires_at = $16::timestamptz
                  ) = 1
                  AND count(*) FILTER (
                    WHERE proof.jti_fingerprint = $17
                      AND proof.member_id = $3
                      AND proof.household_id = $1
                      AND proof.member_version = $18
                      AND proof.purpose = $19
                      AND proof.audience = $4
                      AND proof.issued_at = $20::timestamptz
                      AND proof.not_before = $21::timestamptz
                      AND proof.expires_at = $22::timestamptz
                  ) = 1
                  AND bool_and(proof.consumed_at IS NULL)
                  AND bool_and(proof.issued_at <= proof.not_before)
                  AND bool_and(proof.not_before <= statement_timestamp())
                  AND bool_and(proof.not_before < proof.expires_at)
                  AND bool_and(statement_timestamp() < proof.expires_at)
           FROM ${sqlIdentifier(PROFILE.coordinates.schemaName)}.local_pilot_login_proofs AS proof
         )
         AND (SELECT count(*) = 0 FROM ${sqlIdentifier(PROFILE.coordinates.schemaName)}.local_pilot_turns)
         AS authority_ok`,
      [
        PROFILE.principals.householdId,
        PROFILE.principals.husbandMemberId,
        PROFILE.principals.wifeMemberId,
        PROFILE.audience,
        proofs.husband.record.jtiFingerprint,
        proofs.husband.record.memberVersion,
        proofs.husband.record.purpose,
        proofs.husband.record.issuedAt,
        proofs.husband.record.notBefore,
        proofs.husband.record.expiresAt,
        proofs.husbandUnused.record.jtiFingerprint,
        proofs.husbandUnused.record.memberVersion,
        proofs.husbandUnused.record.purpose,
        proofs.husbandUnused.record.issuedAt,
        proofs.husbandUnused.record.notBefore,
        proofs.husbandUnused.record.expiresAt,
        proofs.wife.record.jtiFingerprint,
        proofs.wife.record.memberVersion,
        proofs.wife.record.purpose,
        proofs.wife.record.issuedAt,
        proofs.wife.record.notBefore,
        proofs.wife.record.expiresAt,
      ],
    );
    if (authority.rows.length !== 1 || authority.rows[0]?.authority_ok !== true) fail();
  } finally {
    await observer.end();
  }
}

function generateDistinctMaterial(): GeneratedMaterial {
  const values = Array.from({ length: 8 }, () => randomBase64Url32());
  if (new Set(values).size !== values.length) fail();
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
    fail();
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
    const value = bytes.toString('base64url');
    if (!matchesEntirePattern(BASE64URL_32_PATTERN, value)) fail();
    return value;
  } finally {
    bytes.fill(0);
  }
}

function createRuntimeDatabaseUrl(runtimePassword: string): string {
  const result = new URL(
    `postgresql://${PROFILE.coordinates.runtimeRole}:${runtimePassword}` +
      `@${PROFILE.deployment.host}:${PROFILE.deployment.port}` +
      `/${PROFILE.deployment.databaseName}`,
  ).toString();
  if (result.includes('?') || result.includes('#')) fail();
  return result;
}

function createRecoveryDatabaseUrl(maintenancePassword: string): string {
  const recoveryUrl = new URL(
    `postgresql://${PROFILE.coordinates.maintenanceRole}:${maintenancePassword}` +
      `@localhost/${PROFILE.deployment.databaseName}`,
  );
  recoveryUrl.searchParams.set('host', RECOVERY_SOCKET_DIRECTORY);
  const result = recoveryUrl.toString();
  if (
    result.includes('#') ||
    recoveryUrl.hostname !== 'localhost' ||
    recoveryUrl.port !== '' ||
    recoveryUrl.searchParams.size !== 1 ||
    recoveryUrl.searchParams.get('host') !== RECOVERY_SOCKET_DIRECTORY
  ) {
    fail();
  }
  return result;
}

function databaseClientConfig(
  user: string,
  password: string | undefined,
  database: string,
  searchPath = 'pg_catalog',
): ClientConfig {
  return {
    host: SOCKET_DIRECTORY,
    port: 5432,
    user,
    ...(password === undefined ? {} : { password }),
    database,
    options: `-c search_path=${searchPath}`,
    application_name: 'parenting-assistant-local-pilot-offline-init-v1',
    connectionTimeoutMillis: 2_000,
    statement_timeout: 15_000,
    query_timeout: 16_000,
    lock_timeout: 10_000,
    idle_in_transaction_session_timeout: 20_000,
    ssl: false,
  };
}

function databasePoolConfig(
  user: string,
  password: string,
  database: string,
  searchPath: string,
): PoolConfig {
  return {
    ...databaseClientConfig(user, password, database, searchPath),
    max: 1,
    min: 0,
    maxUses: 1,
    idleTimeoutMillis: 1_000,
    allowExitOnIdle: true,
  };
}

function sqlIdentifier(value: string): string {
  if (!matchesEntirePattern(DATABASE_IDENTIFIER, value)) fail();
  return `"${value}"`;
}

function sqlLiteral(value: string): string {
  if (!matchesEntirePattern(BASE64URL_32_PATTERN, value)) fail();
  return `'${value}'`;
}

function assertFixedIdentifiers(): void {
  for (const value of [
    PROFILE.deployment.databaseName,
    PROFILE.coordinates.migratorRole,
    PROFILE.coordinates.issuerRole,
    PROFILE.coordinates.maintenanceRole,
    PROFILE.coordinates.runtimeRole,
    PROFILE.coordinates.schemaName,
  ]) {
    if (!matchesEntirePattern(DATABASE_IDENTIFIER, value)) fail();
  }
}

async function assertPreparedOutput(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<string> {
  await assertExactDirectory(OUTPUT_ROOT, outputUid, outputGid, 0o700, [
    'one-time-proofs',
    'receipt.json',
    'recovery-secrets',
    'runtime-secrets',
  ]);
  return assertPreparedOutputContents(
    initializerImageId,
    initializationNonce,
    outputUid,
    outputGid,
  );
}

async function assertPreparedOutputFromRootBind(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<string> {
  await assertExactRootBindDirectory(OUTPUT_ROOT, outputUid, outputGid, 0o700, [
    'one-time-proofs',
    'receipt.json',
    'recovery-secrets',
    'runtime-secrets',
  ]);
  return assertPreparedOutputContentsFromRootBind(
    initializerImageId,
    initializationNonce,
    outputUid,
    outputGid,
  );
}

async function assertPreparedOutputContents(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<string> {
  await assertExactDirectory(RUNTIME_SECRET_ROOT, outputUid, outputGid, 0o700, [
    ...SECRET_BASENAMES,
  ]);
  await assertExactDirectory(RECOVERY_SECRET_ROOT, outputUid, outputGid, 0o700, ['database-url']);
  await assertExactFile(
    posix.join(RECOVERY_SECRET_ROOT, 'database-url'),
    outputUid,
    outputGid,
    0o400,
    2_048,
  );
  await assertExactDirectory(PROOF_ROOT, outputUid, outputGid, 0o700, PROOF_BASENAMES);
  for (const spec of LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC) {
    await assertExactFile(
      posix.join(RUNTIME_SECRET_ROOT, spec.basename),
      outputUid,
      outputGid,
      0o400,
      spec.maxBytes,
    );
  }
  for (const basename of PROOF_BASENAMES) {
    const proof = await readStableExactFile(
      posix.join(PROOF_ROOT, basename),
      outputUid,
      outputGid,
      0o400,
      MAX_PROOF_BYTES,
    );
    if (!matchesEntirePattern(PROOF_PATTERN, proof)) fail();
  }
  const receipt = await readStableExactFile(RECEIPT_PATH, outputUid, outputGid, 0o400, 16_384);
  parseLocalPilotOfflineReceipt(receipt, initializerImageId, initializationNonce);
  return receipt;
}

async function assertPreparedOutputContentsFromRootBind(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<string> {
  await assertExactRootBindDirectory(RUNTIME_SECRET_ROOT, outputUid, outputGid, 0o700, [
    ...SECRET_BASENAMES,
  ]);
  await assertExactRootBindDirectory(RECOVERY_SECRET_ROOT, outputUid, outputGid, 0o700, [
    'database-url',
  ]);
  await assertExactRootBindFile(
    posix.join(RECOVERY_SECRET_ROOT, 'database-url'),
    outputUid,
    outputGid,
    0o400,
    2_048,
  );
  await assertExactRootBindDirectory(PROOF_ROOT, outputUid, outputGid, 0o700, PROOF_BASENAMES);
  for (const spec of LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC) {
    await assertExactRootBindFile(
      posix.join(RUNTIME_SECRET_ROOT, spec.basename),
      outputUid,
      outputGid,
      0o400,
      spec.maxBytes,
    );
  }
  for (const basename of PROOF_BASENAMES) {
    const proof = await readStableExactRootBindFile(
      posix.join(PROOF_ROOT, basename),
      outputUid,
      outputGid,
      0o400,
      MAX_PROOF_BYTES,
    );
    if (!matchesEntirePattern(PROOF_PATTERN, proof)) fail();
  }
  const receipt = await readStableExactRootBindFile(
    RECEIPT_PATH,
    outputUid,
    outputGid,
    0o400,
    16_384,
  );
  parseLocalPilotOfflineReceipt(receipt, initializerImageId, initializationNonce);
  return receipt;
}

async function assertSealedOutput(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<void> {
  const receipt = await assertPreparedOutputWithCompleteFromRootBind(
    initializerImageId,
    initializationNonce,
    outputUid,
    outputGid,
  );
  const complete = await readStableExactRootBindFile(
    COMPLETE_PATH,
    outputUid,
    outputGid,
    0o400,
    1_024,
  );
  if (
    complete !==
    renderLocalPilotOutputComplete(
      initializerImageId,
      initializationNonce,
      localPilotReceiptSha256(receipt),
    )
  ) {
    fail();
  }
}

async function assertPreparedOutputWithCompleteFromRootBind(
  initializerImageId: string,
  initializationNonce: string,
  outputUid: number,
  outputGid: number,
): Promise<string> {
  await assertExactRootBindDirectory(OUTPUT_ROOT, outputUid, outputGid, 0o700, [
    'COMPLETE',
    'one-time-proofs',
    'receipt.json',
    'recovery-secrets',
    'runtime-secrets',
  ]);
  return assertPreparedOutputContentsFromRootBind(
    initializerImageId,
    initializationNonce,
    outputUid,
    outputGid,
  );
}

async function sealFreshInitdbDefaultConfiguration(initializationNonce: string): Promise<void> {
  assertLocalPilotInitializationNonce(initializationNonce);
  await replaceExactFreshInitdbFile(
    PGDATA_HBA_PATH,
    `${PGDATA_HBA_PATH}.${initializationNonce}.sealed.tmp`,
    FRESH_INITDB_HBA_BYTES,
    FRESH_INITDB_HBA_SHA256,
    SEALED_PGDATA_HBA,
    LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
    LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
  );
  await replaceExactFreshInitdbFile(
    PGDATA_CONFIG_PATH,
    `${PGDATA_CONFIG_PATH}.${initializationNonce}.sealed.tmp`,
    FRESH_INITDB_CONFIG_BYTES,
    FRESH_INITDB_CONFIG_SHA256,
    SEALED_PGDATA_CONFIG,
    LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
    LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  );
  await fsyncDirectory(PGDATA);
}

async function replaceExactFreshInitdbFile(
  finalPath: string,
  temporaryPath: string,
  freshBytes: number,
  freshSha256: string,
  sealed: string,
  sealedBytes: number,
  sealedSha256: string,
): Promise<void> {
  await assertExactFileDigest(finalPath, freshBytes, freshSha256);
  await assertPathAbsent(temporaryPath);
  await writePrivateFile(temporaryPath, sealed, POSTGRES_UID, POSTGRES_GID, 0o600);
  await fsyncDirectory(PGDATA);
  await assertExactFileDigest(finalPath, freshBytes, freshSha256);
  try {
    await rename(temporaryPath, finalPath);
  } catch {
    fail();
  }
  await fsyncDirectory(PGDATA);
  await assertPathAbsent(temporaryPath);
  await assertExactFileDigest(finalPath, sealedBytes, sealedSha256);
}

async function assertSealedPgdataDefaultConfiguration(): Promise<void> {
  if (
    Buffer.byteLength(SEALED_PGDATA_HBA, 'utf8') !== LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES ||
    createHash('sha256').update(SEALED_PGDATA_HBA, 'utf8').digest('hex') !==
      LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256 ||
    Buffer.byteLength(SEALED_PGDATA_CONFIG, 'utf8') !== LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES ||
    createHash('sha256').update(SEALED_PGDATA_CONFIG, 'utf8').digest('hex') !==
      LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256
  ) {
    fail();
  }
  await assertExactFileDigest(
    PGDATA_HBA_PATH,
    LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
    LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
  );
  await assertExactFileDigest(
    PGDATA_CONFIG_PATH,
    LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
    LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  );
}

async function assertExactFileDigest(
  path: string,
  expectedBytes: number,
  expectedSha256: string,
): Promise<void> {
  if (
    !Number.isSafeInteger(expectedBytes) ||
    expectedBytes < 1 ||
    !matchesEntirePattern(SHA256_PATTERN, expectedSha256)
  ) {
    fail();
  }
  const source = await readStableExactFile(path, POSTGRES_UID, POSTGRES_GID, 0o600, expectedBytes);
  if (
    Buffer.byteLength(source, 'utf8') !== expectedBytes ||
    createHash('sha256').update(source, 'utf8').digest('hex') !== expectedSha256
  ) {
    fail();
  }
}

async function assertCleanStoppedPgdata(markerBytes?: number): Promise<void> {
  await assertExactDirectoryMetadata(PGDATA, POSTGRES_UID, POSTGRES_GID, 0o700);
  const version = await readStableExactFile(
    posix.join(PGDATA, 'PG_VERSION'),
    POSTGRES_UID,
    POSTGRES_GID,
    0o600,
    16,
  );
  if (version !== '17\n' && version !== '17') fail();
  const autoConfig = await readStableExactFile(
    posix.join(PGDATA, 'postgresql.auto.conf'),
    POSTGRES_UID,
    POSTGRES_GID,
    0o600,
    1,
    true,
  );
  if (autoConfig !== '') fail();
  await assertPathAbsent(posix.join(PGDATA, 'postmaster.pid'));
  const markerPath = posix.join(PGDATA, LOCAL_PILOT_PGDATA_COMPLETION_BASENAME);
  if (markerBytes !== undefined) {
    await assertExactFile(markerPath, POSTGRES_UID, POSTGRES_GID, 0o400, markerBytes);
  } else {
    await assertPathAbsent(markerPath);
  }
  const control = await execFileAsync(POSTGRES_CONTROL, [PGDATA], {
    env: exactChildEnvironment(),
    timeout: 5_000,
    maxBuffer: 64 * 1_024,
  });
  if (!/^Database cluster state:\s+shut down$/mu.test(control.stdout)) fail();
}

async function writePrivateFile(
  path: string,
  value: string | Buffer,
  uid: number,
  gid: number,
  finalMode: 0o400 | 0o600 = 0o400,
): Promise<void> {
  const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
  let handle: FileHandle | undefined;
  try {
    if (bytes.byteLength < 1 || bytes.includes(0)) fail();
    handle = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    await writeAll(handle, bytes);
    await handle.sync();
    await handle.chown(uid, gid);
    await handle.chmod(finalMode);
    await handle.sync();
    const stats = await handle.stat({ bigint: true });
    assertFileMetadata(stats, uid, gid, finalMode, bytes.byteLength, false);
  } finally {
    bytes.fill(0);
    await handle?.close().catch(() => undefined);
  }
  await assertExactFile(path, uid, gid, finalMode, Number.MAX_SAFE_INTEGER);
}

async function writeRootBindPrivateFile(
  path: string,
  value: string | Buffer,
  uid: number,
  gid: number,
  finalMode: 0o400 | 0o600 = 0o400,
): Promise<void> {
  assertRootBindCompatibility(path, uid, gid);
  if (path !== COMPLETE_PATH) fail();
  const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
  let handle: FileHandle | undefined;
  try {
    if (bytes.byteLength < 1 || bytes.includes(0)) fail();
    handle = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    await writeAll(handle, bytes);
    await handle.sync();
    await handle.chown(uid, gid);
    await handle.chmod(finalMode);
    await handle.sync();
    const stats = await handle.stat({ bigint: true });
    assertRootBindFileMetadata(stats, uid, gid, finalMode, bytes.byteLength, false);
  } finally {
    bytes.fill(0);
    await handle?.close().catch(() => undefined);
  }
  await assertExactRootBindFile(path, uid, gid, finalMode, Number.MAX_SAFE_INTEGER);
}

async function writeAtomicPgdataMarker(
  markerPath: string,
  temporaryPath: string,
  marker: string,
): Promise<void> {
  await assertPathAbsent(markerPath);
  await assertPathAbsent(temporaryPath);
  await writePrivateFile(temporaryPath, marker, POSTGRES_UID, POSTGRES_GID);
  await fsyncDirectory(PGDATA);
  try {
    // link(2) is an atomic no-replace publication primitive: an existing fixed
    // marker makes this fail instead of being overwritten by rename(2).
    await link(temporaryPath, markerPath);
  } catch {
    await unlink(temporaryPath).catch(() => undefined);
    await fsyncDirectory(PGDATA).catch(() => undefined);
    fail();
  }
  await unlink(temporaryPath);
  await fsyncDirectory(PGDATA);
  await assertPathAbsent(temporaryPath);
}

async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = await handle.write(bytes, offset, bytes.byteLength - offset, offset);
    if (written.bytesWritten < 1) fail();
    offset += written.bytesWritten;
  }
}

async function readStableExactFile(
  path: string,
  uid: number,
  gid: number,
  mode: number,
  maxBytes: number,
  allowEmpty = false,
): Promise<string> {
  const linked = await lstat(path, { bigint: true });
  assertFileMetadata(linked, uid, gid, mode, maxBytes, allowEmpty);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    assertSameStableFile(linked, before);
    const bytes = await handle.readFile();
    try {
      const after = await handle.stat({ bigint: true });
      assertSameStableFile(before, after);
      if (
        bytes.includes(0) ||
        bytes.byteLength > maxBytes ||
        (!allowEmpty && bytes.byteLength < 1)
      ) {
        fail();
      }
      return bytes.toString('utf8');
    } finally {
      bytes.fill(0);
    }
  } finally {
    await handle.close();
  }
}

async function readStableExactRootBindFile(
  path: string,
  uid: number,
  gid: number,
  mode: number,
  maxBytes: number,
  allowEmpty = false,
): Promise<string> {
  assertRootBindCompatibility(path, uid, gid);
  const linked = await lstat(path, { bigint: true });
  assertRootBindFileMetadata(linked, uid, gid, mode, maxBytes, allowEmpty);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    assertSameStableFile(linked, before);
    const bytes = await handle.readFile();
    try {
      const after = await handle.stat({ bigint: true });
      assertSameStableFile(before, after);
      if (
        bytes.includes(0) ||
        bytes.byteLength > maxBytes ||
        (!allowEmpty && bytes.byteLength < 1)
      ) {
        fail();
      }
      return bytes.toString('utf8');
    } finally {
      bytes.fill(0);
    }
  } finally {
    await handle.close();
  }
}

async function assertExactDirectory(
  path: string,
  uid: number,
  gid: number,
  mode: number,
  expectedEntries: readonly string[],
): Promise<void> {
  await assertExactDirectoryMetadata(path, uid, gid, mode);
  const actual = (await readdir(path)).toSorted();
  if (actual.join('\n') !== [...expectedEntries].sort().join('\n')) fail();
}

async function assertExactRootBindDirectory(
  path: string,
  uid: number,
  gid: number,
  mode: number,
  expectedEntries: readonly string[],
): Promise<void> {
  assertRootBindCompatibility(path, uid, gid);
  const stats = await lstat(path, { bigint: true });
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    !isExactLocalPilotRootBindOwnership(stats.uid, stats.gid, uid, gid) ||
    (stats.mode & 0o7777n) !== BigInt(mode) ||
    mode !== 0o700 ||
    (await realpath(path)) !== path
  ) {
    fail();
  }
  const actual = (await readdir(path)).toSorted();
  if (actual.join('\n') !== [...expectedEntries].sort().join('\n')) fail();
}

async function assertExactRootBindFile(
  path: string,
  uid: number,
  gid: number,
  mode: number,
  maxBytes: number,
): Promise<void> {
  assertRootBindCompatibility(path, uid, gid);
  const stats = await lstat(path, { bigint: true });
  assertRootBindFileMetadata(stats, uid, gid, mode, maxBytes, false);
}

function assertRootBindCompatibility(path: string, uid: number, gid: number): void {
  assertRootMarkerWriter();
  assertOutputIdentity(uid, gid);
  if (!isExactLocalPilotRootBindPath(path)) fail();
}

function assertRootBindFileMetadata(
  stats: BigIntStats,
  uid: number,
  gid: number,
  mode: number,
  maxBytes: number,
  allowEmpty: boolean,
): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    !isExactLocalPilotRootBindOwnership(stats.uid, stats.gid, uid, gid) ||
    (stats.mode & 0o7777n) !== BigInt(mode) ||
    stats.size > BigInt(maxBytes) ||
    (!allowEmpty && stats.size < 1n)
  ) {
    fail();
  }
}

async function assertExactDirectoryMetadata(
  path: string,
  uid: number,
  gid: number,
  mode: number,
): Promise<void> {
  const stats = await lstat(path, { bigint: true });
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== BigInt(mode) ||
    (await realpath(path)) !== path
  ) {
    fail();
  }
}

async function assertExactFile(
  path: string,
  uid: number,
  gid: number,
  mode: number,
  maxBytes: number,
): Promise<void> {
  const stats = await lstat(path, { bigint: true });
  assertFileMetadata(stats, uid, gid, mode, maxBytes, false);
}

function assertFileMetadata(
  stats: BigIntStats,
  uid: number,
  gid: number,
  mode: number,
  maxBytes: number,
  allowEmpty: boolean,
): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== BigInt(mode) ||
    stats.size > BigInt(maxBytes) ||
    (!allowEmpty && stats.size < 1n)
  ) {
    fail();
  }
}

function assertSameStableFile(left: BigIntStats, right: BigIntStats): void {
  if (
    left.dev !== right.dev ||
    left.ino !== right.ino ||
    left.size !== right.size ||
    left.mode !== right.mode ||
    left.uid !== right.uid ||
    left.gid !== right.gid ||
    left.nlink !== right.nlink ||
    left.mtimeNs !== right.mtimeNs ||
    left.ctimeNs !== right.ctimeNs
  ) {
    fail();
  }
}

async function assertPathAbsent(path: string): Promise<void> {
  try {
    await lstat(path);
  } catch (error) {
    if (isMissingPathError(error)) return;
    throw error;
  }
  fail();
}

async function fsyncDirectory(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function assertWorkerIdentity(uid: number, gid: number): void {
  assertOutputIdentity(uid, gid);
  if (
    process.platform === 'win32' ||
    typeof process.geteuid !== 'function' ||
    typeof process.getegid !== 'function' ||
    process.geteuid() !== uid ||
    process.getegid() !== gid ||
    uid === 0 ||
    gid === 0 ||
    uid === POSTGRES_UID
  ) {
    fail();
  }
}

function assertRootMarkerWriter(): void {
  if (
    process.platform === 'win32' ||
    typeof process.geteuid !== 'function' ||
    typeof process.getegid !== 'function' ||
    process.geteuid() !== 0 ||
    process.getegid() !== 0
  ) {
    fail();
  }
}

function assertOutputIdentity(uid: number, gid: number): void {
  if (
    !Number.isSafeInteger(uid) ||
    !Number.isSafeInteger(gid) ||
    uid < 1 ||
    gid < 1 ||
    uid > 2_147_483_647 ||
    gid > 2_147_483_647
  ) {
    fail();
  }
}

function exactChildEnvironment(): NodeJS.ProcessEnv {
  return Object.freeze({
    HOME: '/nonexistent',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    TMPDIR: '/run/parenting-pilot-init/worker-tmp',
  });
}

function isMissingPathError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

function matchesEntirePattern(pattern: RegExp, value: string): boolean {
  return pattern.exec(value)?.[0] === value;
}

function fail(): never {
  throw new Error(LOCAL_PILOT_OFFLINE_INIT_FAILED);
}
