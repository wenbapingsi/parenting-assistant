import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  lstat,
  mkdtemp,
  open,
  readdir,
  realpath,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';

import { Client, Pool, type ClientConfig, type QueryResultRow } from 'pg';

import {
  loadLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE,
} from '@parenting-assistant/config';
import { type LocalPilotDatabaseCoordinates } from '@parenting-assistant/db';

import {
  HmacLocalPilotLoginProofCodec,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from './real-text-alpha-bootstrap.js';

const PROFILE = LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE;
const ADMIN_DATABASE = 'postgres';
const MIGRATOR_ROLE = 'parenting_alpha_migrator_v1';
const INPUT_KEYS = ['adminDatabaseUrl', 'member', 'proofRoot', 'secretRoot'] as const;
const PROOF_FILES = Object.freeze(['husband.proof', 'wife.proof'] as const);
const TARGET_BASENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/u;
const PROOF_PATTERN = /^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u;
const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const MAX_PROOF_LIFETIME_MS = 15 * 60 * 1_000;
const REISSUE_ADVISORY_LOCK = 'parenting-assistant.local-real-text-alpha-proof-reissue.v1';

export const LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE =
  'LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_FAILED' as const;

export type LocalRealTextAlphaProofMember = 'husband' | 'wife';

export type LocalRealTextAlphaProofReissueInput = Readonly<{
  adminDatabaseUrl: string;
  member: LocalRealTextAlphaProofMember;
  proofRoot: string;
  secretRoot: string;
}>;

export type LocalRealTextAlphaProofReissueResult = Readonly<{
  status: 'ok';
  profile: typeof PROFILE.profile;
  member: LocalRealTextAlphaProofMember;
  proofRoot: string;
  proof: Readonly<{
    file: `${LocalRealTextAlphaProofMember}.proof`;
    expiresAt: string;
  }>;
}>;

export type LocalRealTextAlphaPreparedProof = Readonly<{
  proof: string;
  expiresAt: string;
}>;

type OwnedProofMaterial = Readonly<{
  databaseUrl: string;
  proofSigningKey: Uint8Array;
  dispose(): void;
}>;

type IssueProofInput = Readonly<{
  adminDatabaseUrl: string;
  member: LocalRealTextAlphaProofMember;
  proofSigningKey: Uint8Array;
}>;

export type LocalRealTextAlphaProofReissueDependencies = Readonly<{
  loadProofMaterial(secretRoot: string): Promise<OwnedProofMaterial>;
  issueProof(input: IssueProofInput): Promise<LocalRealTextAlphaPreparedProof>;
}>;

type DirectoryIdentity = Readonly<{
  dev: bigint;
  ino: bigint;
}>;

type MemberCoordinates = Readonly<{
  householdId: string;
  memberId: string;
}>;

export class LocalRealTextAlphaProofReissueError extends Error {
  readonly code = LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE;

  constructor() {
    super(LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE);
    this.name = 'LocalRealTextAlphaProofReissueError';
  }
}

const DEFAULT_DEPENDENCIES = Object.freeze({
  loadProofMaterial: async (secretRoot: string) =>
    await loadLocalRealTextPilotSecretFiles({ secretRoot }),
  issueProof: issueProofWithTemporaryIssuerCredential,
}) satisfies LocalRealTextAlphaProofReissueDependencies;

/**
 * Registers and publishes one fresh local bearer proof without recreating the
 * database or expanding runtime authority. The result never contains bearer
 * material, database credentials, or signing keys.
 */
export async function reissueLocalRealTextAlphaProof(
  input: LocalRealTextAlphaProofReissueInput,
  dependencies: LocalRealTextAlphaProofReissueDependencies = DEFAULT_DEPENDENCIES,
): Promise<LocalRealTextAlphaProofReissueResult> {
  let proofSigningKey: Uint8Array | undefined;
  try {
    const normalized = await normalizeInput(input);
    const safeDependencies = exactDependencies(dependencies);
    const material = await safeDependencies.loadProofMaterial(normalized.secretRoot);
    try {
      assertRuntimeDatabaseUrl(material.databaseUrl);
      if (
        !(material.proofSigningKey instanceof Uint8Array) ||
        material.proofSigningKey.length !== 32
      ) {
        invalid();
      }
      proofSigningKey = Uint8Array.from(material.proofSigningKey);
    } finally {
      material.dispose();
    }

    const proof = normalizeProof(
      await safeDependencies.issueProof({
        adminDatabaseUrl: normalized.adminDatabaseUrl,
        member: normalized.member,
        proofSigningKey,
      }),
    );
    const file = `${normalized.member}.proof` as const;
    await replaceProofFile(normalized.proofRoot, file, proof.proof);

    return Object.freeze({
      status: 'ok',
      profile: PROFILE.profile,
      member: normalized.member,
      proofRoot: normalized.proofRoot,
      proof: Object.freeze({ file, expiresAt: proof.expiresAt }),
    });
  } catch {
    throw new LocalRealTextAlphaProofReissueError();
  } finally {
    proofSigningKey?.fill(0);
  }
}

async function issueProofWithTemporaryIssuerCredential(
  input: IssueProofInput,
): Promise<LocalRealTextAlphaPreparedProof> {
  const coordinates = Object.freeze({
    issuerRole: PROFILE.coordinates.issuerRole,
    maintenanceRole: PROFILE.coordinates.maintenanceRole,
    runtimeRole: PROFILE.coordinates.runtimeRole,
    schemaName: PROFILE.coordinates.schemaName,
  }) satisfies LocalPilotDatabaseCoordinates;
  const principal = memberCoordinates(input.member);
  const admin = new Client(
    clientConfig(targetDatabaseUrl(input.adminDatabaseUrl), 'pg_catalog', 'proof-reissue-admin'),
  );
  let connected = false;
  let lockHeld = false;
  let temporaryPasswordInstalled = false;
  let issuerPool: Pool | undefined;
  let issued: LocalRealTextAlphaPreparedProof | undefined;
  let failed = false;
  try {
    await admin.connect();
    connected = true;
    await assertAdminBoundary(admin);
    const lock = await admin.query<{ locked: boolean } & QueryResultRow>(
      `SELECT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtext($1)) AS locked`,
      [REISSUE_ADVISORY_LOCK],
    );
    if (lock.rows.length !== 1 || lock.rows[0]?.locked !== true) invalid();
    lockHeld = true;

    const memberVersion = await eligibleMemberVersion(admin, principal);
    const temporaryPassword = randomBase64Url32();
    await admin.query(
      `ALTER ROLE "${PROFILE.coordinates.issuerRole}" PASSWORD ${sqlPassword(temporaryPassword)}`,
    );
    temporaryPasswordInstalled = true;

    const issuerUrl = credentialDatabaseUrl(
      input.adminDatabaseUrl,
      PROFILE.coordinates.issuerRole,
      temporaryPassword,
      PROFILE.deployment.databaseName,
    );
    issuerPool = new Pool(clientConfig(issuerUrl, PROFILE.coordinates.schemaName, 'proof-reissue'));
    const codec = new HmacLocalPilotLoginProofCodec({
      signingKey: input.proofSigningKey,
      ttlMs: MAX_PROOF_LIFETIME_MS,
    });
    try {
      issued = await issueRegisteredLocalPilotLoginProof({
        codec,
        provider: issuerPool,
        coordinates,
        principal,
        memberVersion,
        audience: PROFILE.audience,
      });
      if (issued === undefined) invalid();
    } finally {
      codec.dispose();
    }
  } catch {
    failed = true;
  }

  if (issuerPool !== undefined) {
    await issuerPool.end().catch(() => {
      failed = true;
    });
  }
  if (connected && temporaryPasswordInstalled) {
    await admin.query(`ALTER ROLE "${PROFILE.coordinates.issuerRole}" PASSWORD NULL`).catch(() => {
      failed = true;
    });
  }
  if (connected && lockHeld) {
    const unlocked = await admin
      .query<{ unlocked: boolean } & QueryResultRow>(
        `SELECT pg_catalog.pg_advisory_unlock(pg_catalog.hashtext($1)) AS unlocked`,
        [REISSUE_ADVISORY_LOCK],
      )
      .catch(() => undefined);
    if (unlocked?.rows.length !== 1 || unlocked.rows[0]?.unlocked !== true) failed = true;
  }
  if (connected) {
    await admin.end().catch(() => {
      failed = true;
    });
  }
  if (failed || issued === undefined) invalid();
  return issued;
}

async function eligibleMemberVersion(admin: Client, principal: MemberCoordinates): Promise<number> {
  const activeProof = await admin.query<{ active_proof: boolean } & QueryResultRow>(
    `SELECT EXISTS (
       SELECT 1
       FROM "${PROFILE.coordinates.schemaName}".local_pilot_login_proofs
       WHERE household_id = $1::uuid
         AND member_id = $2::uuid
         AND consumed_at IS NULL
         AND expires_at > pg_catalog.statement_timestamp()
     ) AS active_proof`,
    [principal.householdId, principal.memberId],
  );
  if (activeProof.rows.length !== 1 || activeProof.rows[0]?.active_proof !== false) invalid();

  const member = await admin.query<{ version: unknown } & QueryResultRow>(
    `SELECT version
     FROM "${PROFILE.coordinates.schemaName}".local_pilot_members
     WHERE household_id = $1::uuid
       AND id = $2::uuid
       AND status = 'active'`,
    [principal.householdId, principal.memberId],
  );
  const version = member.rows[0]?.version;
  if (
    member.rows.length !== 1 ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    version > 2_147_483_647
  ) {
    invalid();
  }
  return version;
}

async function assertAdminBoundary(client: Client): Promise<void> {
  const result = await client.query<{ boundary_ok: boolean } & QueryResultRow>(
    `SELECT current_user = session_user
            AND pg_catalog.current_setting('role') = 'none'
            AND pg_catalog.current_setting('search_path') = 'pg_catalog'
            AND pg_catalog.current_database() = $1
            AND role.rolsuper
            AND role.rolcreatedb
            AND role.rolcreaterole
            AND database_owner.rolname = $2
            AS boundary_ok
     FROM pg_catalog.pg_roles AS role
     JOIN pg_catalog.pg_database AS database
       ON database.datname = pg_catalog.current_database()
     JOIN pg_catalog.pg_roles AS database_owner
       ON database_owner.oid = database.datdba
     WHERE role.rolname = current_user`,
    [PROFILE.deployment.databaseName, MIGRATOR_ROLE],
  );
  if (result.rows.length !== 1 || result.rows[0]?.boundary_ok !== true) invalid();
}

function memberCoordinates(member: LocalRealTextAlphaProofMember): MemberCoordinates {
  return Object.freeze({
    householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
    memberId:
      member === 'husband'
        ? LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
        : LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId,
  });
}

async function normalizeInput(
  input: LocalRealTextAlphaProofReissueInput,
): Promise<LocalRealTextAlphaProofReissueInput> {
  const record = exactRecord(input, INPUT_KEYS);
  const adminDatabaseUrl = normalizeAdminDatabaseUrl(record['adminDatabaseUrl']);
  const member = record['member'];
  if (member !== 'husband' && member !== 'wife') invalid();
  const secretRoot = normalizeRootPath(record['secretRoot']);
  const proofRoot = normalizeRootPath(record['proofRoot']);
  const secretToProof = relative(secretRoot, proofRoot);
  const proofToSecret = relative(proofRoot, secretRoot);
  if (
    secretRoot === proofRoot ||
    !secretToProof.startsWith(`..${sep}`) ||
    !proofToSecret.startsWith(`..${sep}`)
  ) {
    invalid();
  }
  await assertCanonicalDirectory(secretRoot);
  await assertProofRoot(proofRoot);
  return Object.freeze({ adminDatabaseUrl, member, proofRoot, secretRoot });
}

function normalizeRootPath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !isAbsolute(value) ||
    normalize(value) !== value ||
    value.endsWith(sep) ||
    !TARGET_BASENAME.test(basename(value))
  ) {
    invalid();
  }
  return value;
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

function assertRuntimeDatabaseUrl(value: unknown): void {
  if (typeof value !== 'string') invalid();
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'postgresql:' ||
      url.hostname !== PROFILE.deployment.host ||
      Number(url.port) !== PROFILE.deployment.port ||
      url.pathname !== `/${PROFILE.deployment.databaseName}` ||
      decodeURIComponent(url.username) !== PROFILE.coordinates.runtimeRole ||
      decodeURIComponent(url.password).length === 0 ||
      url.search !== '' ||
      url.hash !== ''
    ) {
      invalid();
    }
  } catch (error) {
    if (error instanceof LocalRealTextAlphaProofReissueError) throw error;
    invalid();
  }
}

function targetDatabaseUrl(adminDatabaseUrl: string): string {
  const url = new URL(adminDatabaseUrl);
  url.pathname = `/${PROFILE.deployment.databaseName}`;
  return url.toString();
}

function credentialDatabaseUrl(
  adminDatabaseUrl: string,
  username: string,
  password: string,
  database: string,
): string {
  const url = new URL(adminDatabaseUrl);
  url.username = username;
  url.password = password;
  url.pathname = `/${database}`;
  return url.toString();
}

function clientConfig(
  connectionString: string,
  searchPath: string,
  applicationSuffix: string,
): ClientConfig {
  return {
    connectionString,
    options: `-c search_path=${searchPath}`,
    application_name: `parenting-assistant-local-real-text-alpha-${applicationSuffix}-v1`,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 30_000,
    query_timeout: 35_000,
    lock_timeout: 10_000,
    idle_in_transaction_session_timeout: 30_000,
    ssl: false,
  };
}

function randomBase64Url32(): string {
  const bytes = randomBytes(32);
  try {
    return bytes.toString('base64url');
  } finally {
    bytes.fill(0);
  }
}

function sqlPassword(value: string): string {
  if (!BASE64URL_32.test(value)) invalid();
  return `'${value}'`;
}

async function replaceProofFile(
  proofRoot: string,
  file: (typeof PROOF_FILES)[number],
  proof: string,
): Promise<void> {
  const identity = await proofRootIdentity(proofRoot);
  let stagingRoot: string | undefined;
  try {
    stagingRoot = await mkdtemp(join(dirname(proofRoot), `.${basename(proofRoot)}.reissue-`));
    await chmod(stagingRoot, 0o700);
    const stagingFile = join(stagingRoot, file);
    await writePrivateFile(stagingFile, proof);
    await assertUnchangedProofRoot(proofRoot, identity);
    await rename(stagingFile, join(proofRoot, file));
    await assertUnchangedProofRoot(proofRoot, identity);
    await rmdir(stagingRoot);
    stagingRoot = undefined;
  } finally {
    await removeStagingRoot(stagingRoot);
  }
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

async function proofRootIdentity(path: string): Promise<DirectoryIdentity> {
  await assertProofRoot(path);
  const stats = await lstat(path, { bigint: true });
  return Object.freeze({ dev: stats.dev, ino: stats.ino });
}

async function assertUnchangedProofRoot(path: string, identity: DirectoryIdentity): Promise<void> {
  await assertProofRoot(path);
  const stats = await lstat(path, { bigint: true });
  if (stats.dev !== identity.dev || stats.ino !== identity.ino) invalid();
}

async function assertCanonicalDirectory(path: string): Promise<void> {
  const stats = await lstat(path, { bigint: true });
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== effectiveUserId() ||
    (stats.mode & 0o7777n) !== 0o700n ||
    (await realpath(path)) !== path
  ) {
    invalid();
  }
}

async function assertProofRoot(path: string): Promise<void> {
  await assertCanonicalDirectory(path);
  const entries = (await readdir(path)).sort();
  const expected = [...PROOF_FILES].sort();
  if (
    entries.length !== expected.length ||
    entries.some((entry, index) => entry !== expected[index])
  ) {
    invalid();
  }
  for (const entry of entries) {
    const stats = await lstat(join(path, entry), { bigint: true });
    if (
      !stats.isFile() ||
      stats.isSymbolicLink() ||
      stats.nlink !== 1n ||
      stats.uid !== effectiveUserId() ||
      (stats.mode & 0o7777n) !== 0o400n ||
      stats.size < 1n
    ) {
      invalid();
    }
  }
}

async function removeStagingRoot(root: string | undefined): Promise<void> {
  if (root === undefined) return;
  try {
    if ((await realpath(root)) !== root || !basename(root).includes('.reissue-')) return;
    for (const file of PROOF_FILES) {
      await unlink(join(root, file)).catch(() => undefined);
    }
    await rmdir(root);
  } catch {
    // Keep the fixed public error and never broaden cleanup beyond known files.
  }
}

function effectiveUserId(): bigint {
  if (
    process.platform === 'win32' ||
    typeof process.getuid !== 'function' ||
    typeof process.geteuid !== 'function' ||
    process.getuid() !== process.geteuid()
  ) {
    invalid();
  }
  return BigInt(process.geteuid());
}

function normalizeProof(value: unknown): LocalRealTextAlphaPreparedProof {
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

function exactDependencies(value: unknown): LocalRealTextAlphaProofReissueDependencies {
  const record = exactRecord(value, ['issueProof', 'loadProofMaterial'] as const);
  if (
    typeof record['issueProof'] !== 'function' ||
    typeof record['loadProofMaterial'] !== 'function'
  ) {
    invalid();
  }
  return value as LocalRealTextAlphaProofReissueDependencies;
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

function invalid(): never {
  throw new LocalRealTextAlphaProofReissueError();
}
