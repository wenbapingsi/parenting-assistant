import { randomBytes } from 'node:crypto';
import { isAbsolute, normalize, sep } from 'node:path';

import { Client, Pool, type ClientConfig, type PoolConfig, type QueryResultRow } from 'pg';

import {
  loadLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE,
} from '@parenting-assistant/config';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotRuntimeContract,
  type LocalPilotDatabaseCoordinates,
} from '@parenting-assistant/db';

const PROFILE = LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE;
const ADMIN_DATABASE = 'postgres';
const MIGRATOR_ROLE = 'parenting_alpha_migrator_v1';
const INPUT_KEYS = ['adminDatabaseUrl', 'secretRoot'] as const;
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/u;
const UPGRADE_ADVISORY_LOCK = 'parenting-assistant.local-real-text-alpha-upgrade.v1';
const BASE_MIGRATIONS = Object.freeze([
  '0001_local_pilot_rls_contract.up.sql',
  '0002_local_pilot_deletion_stop_use.up.sql',
  '0003_local_pilot_purge_restore.up.sql',
] as const);
const CHILD_PROFILE_MIGRATION = '0004_local_pilot_child_profiles.up.sql' as const;
const CONVERSATION_MIGRATION = '0005_local_pilot_conversations.up.sql' as const;
const CHILD_PROFILE_LIFECYCLE_MIGRATION =
  '0006_local_pilot_child_profile_lifecycle.up.sql' as const;
const CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION =
  '0007_local_pilot_conversation_row_lock_privilege.up.sql' as const;
const ASQ3_REPORTS_MIGRATION = '0008_local_pilot_asq3_reports.up.sql' as const;
const ASQ3_GUIDED_WORKFLOW_MIGRATION = '0009_local_pilot_asq3_guided_workflow.up.sql' as const;
const STRUCTURED_DOCUMENT_KINDS_MIGRATION =
  '0010_local_pilot_structured_document_kinds.up.sql' as const;
const CHILD_PROFILE_MIGRATIONS = Object.freeze([
  ...BASE_MIGRATIONS,
  CHILD_PROFILE_MIGRATION,
] as const);
const CONVERSATION_MIGRATIONS = Object.freeze([
  ...CHILD_PROFILE_MIGRATIONS,
  CONVERSATION_MIGRATION,
] as const);
const CHILD_PROFILE_LIFECYCLE_MIGRATIONS = Object.freeze([
  ...CONVERSATION_MIGRATIONS,
  CHILD_PROFILE_LIFECYCLE_MIGRATION,
] as const);
const CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATIONS = Object.freeze([
  ...CHILD_PROFILE_LIFECYCLE_MIGRATIONS,
  CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION,
] as const);
const ASQ3_REPORTS_MIGRATIONS = Object.freeze([
  ...CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATIONS,
  ASQ3_REPORTS_MIGRATION,
] as const);
const ASQ3_GUIDED_WORKFLOW_MIGRATIONS = Object.freeze([
  ...ASQ3_REPORTS_MIGRATIONS,
  ASQ3_GUIDED_WORKFLOW_MIGRATION,
] as const);
const CURRENT_MIGRATIONS = Object.freeze([
  ...ASQ3_GUIDED_WORKFLOW_MIGRATIONS,
  STRUCTURED_DOCUMENT_KINDS_MIGRATION,
] as const);
const UPGRADEABLE_MIGRATIONS = Object.freeze([
  CHILD_PROFILE_MIGRATION,
  CONVERSATION_MIGRATION,
  CHILD_PROFILE_LIFECYCLE_MIGRATION,
  CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION,
  ASQ3_REPORTS_MIGRATION,
  ASQ3_GUIDED_WORKFLOW_MIGRATION,
  STRUCTURED_DOCUMENT_KINDS_MIGRATION,
] as const);
const COORDINATES = Object.freeze({
  issuerRole: PROFILE.coordinates.issuerRole,
  maintenanceRole: PROFILE.coordinates.maintenanceRole,
  runtimeRole: PROFILE.coordinates.runtimeRole,
  schemaName: PROFILE.coordinates.schemaName,
}) satisfies LocalPilotDatabaseCoordinates;

export const LOCAL_REAL_TEXT_ALPHA_UPGRADE_ERROR_CODE =
  'LOCAL_REAL_TEXT_ALPHA_UPGRADE_FAILED' as const;

export type LocalRealTextAlphaUpgradeInput = Readonly<{
  adminDatabaseUrl: string;
  secretRoot: string;
}>;

export type LocalRealTextAlphaUpgradeResult = Readonly<{
  status: 'ok';
  state: 'upgraded' | 'current';
  appliedCount: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
}>;

type OwnedRuntimeConnection = Readonly<{
  databaseUrl: string;
  dispose(): void;
}>;

type UpgradeDatabaseInput = Readonly<{
  adminDatabaseUrl: string;
  runtimeDatabaseUrl: string;
}>;

export type LocalRealTextAlphaUpgradeDependencies = Readonly<{
  loadRuntimeConnection(secretRoot: string): Promise<OwnedRuntimeConnection>;
  upgradeDatabase(input: UpgradeDatabaseInput): Promise<readonly string[]>;
}>;

export class LocalRealTextAlphaUpgradeError extends Error {
  readonly code = LOCAL_REAL_TEXT_ALPHA_UPGRADE_ERROR_CODE;

  constructor() {
    super(LOCAL_REAL_TEXT_ALPHA_UPGRADE_ERROR_CODE);
    this.name = 'LocalRealTextAlphaUpgradeError';
  }
}

const DEFAULT_DEPENDENCIES = Object.freeze({
  loadRuntimeConnection,
  upgradeDatabase: upgradeDatabaseWithTemporaryMigratorCredential,
}) satisfies LocalRealTextAlphaUpgradeDependencies;

/**
 * Advances an existing fixed local Alpha installation from migration 0003 through 0009 to 0010.
 * Re-running against the exact 0010 contract is an attested no-op. The result contains no database
 * URL, credential, secret-root path, or family profile data.
 */
export async function upgradeLocalRealTextAlpha(
  input: LocalRealTextAlphaUpgradeInput,
  dependencies: LocalRealTextAlphaUpgradeDependencies = DEFAULT_DEPENDENCIES,
): Promise<LocalRealTextAlphaUpgradeResult> {
  try {
    const normalized = normalizeInput(input);
    const safeDependencies = exactDependencies(dependencies);
    const runtime = await safeDependencies.loadRuntimeConnection(normalized.secretRoot);
    try {
      const runtimeDatabaseUrl = normalizeRuntimeDatabaseUrl(runtime.databaseUrl);
      const applied = normalizeAppliedMigrations(
        await safeDependencies.upgradeDatabase({
          adminDatabaseUrl: normalized.adminDatabaseUrl,
          runtimeDatabaseUrl,
        }),
      );
      return Object.freeze({
        status: 'ok' as const,
        state: applied.length === 0 ? ('current' as const) : ('upgraded' as const),
        appliedCount: applied.length as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7,
      });
    } finally {
      runtime.dispose();
    }
  } catch {
    throw new LocalRealTextAlphaUpgradeError();
  }
}

async function loadRuntimeConnection(secretRoot: string): Promise<OwnedRuntimeConnection> {
  return await loadLocalRealTextPilotSecretFiles({ secretRoot });
}

async function upgradeDatabaseWithTemporaryMigratorCredential(
  input: UpgradeDatabaseInput,
): Promise<readonly string[]> {
  const admin = new Client(
    clientConfig(targetDatabaseUrl(input.adminDatabaseUrl), 'pg_catalog', 'upgrade-admin'),
  );
  let connected = false;
  let lockHeld = false;
  let temporaryPasswordInstalled = false;
  let temporaryPassword: string | undefined;
  let migrationPool: Pool | undefined;
  let applied: readonly string[] | undefined;
  let failed = false;

  try {
    try {
      await admin.connect();
      connected = true;
      await assertAdminBoundary(admin);
      const lock = await admin.query<{ locked: boolean } & QueryResultRow>(
        `SELECT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtext($1)) AS locked`,
        [UPGRADE_ADVISORY_LOCK],
      );
      if (lock.rows.length !== 1 || lock.rows[0]?.locked !== true) invalid();
      lockHeld = true;

      const expectedMigrations = await assertSupportedMigrationLedger(admin);
      temporaryPassword = randomBase64Url32();
      // Treat a failed ALTER response as an ambiguous server outcome. Cleanup
      // must still try to retire this value before releasing the admin lock.
      temporaryPasswordInstalled = true;
      await alterMigratorPassword(admin, temporaryPassword);

      const migratorUrl = credentialDatabaseUrl(
        input.adminDatabaseUrl,
        MIGRATOR_ROLE,
        temporaryPassword,
        PROFILE.deployment.databaseName,
      );
      migrationPool = new Pool(poolConfig(migratorUrl, 'upgrade-migrator'));
      const migrationResult = await applyLocalPilotSqlMigrations(migrationPool, COORDINATES);
      const poolToClose = migrationPool;
      migrationPool = undefined;
      await poolToClose.end();

      if (!exactStringArray(migrationResult, expectedMigrations)) {
        invalid();
      }

      await attestRuntimeDatabase(input.runtimeDatabaseUrl);
      applied = Object.freeze([...migrationResult]);
    } catch {
      failed = true;
    }
  } finally {
    if (migrationPool !== undefined) {
      await migrationPool.end().catch(() => {
        failed = true;
      });
    }
    if (connected && temporaryPasswordInstalled) {
      try {
        const retiredPassword = distinctRandomBase64Url32(temporaryPassword);
        await alterMigratorPassword(admin, retiredPassword);
        temporaryPasswordInstalled = false;
      } catch {
        failed = true;
      }
    }
    temporaryPassword = undefined;
    if (connected && lockHeld) {
      const unlocked = await admin
        .query<{ unlocked: boolean } & QueryResultRow>(
          `SELECT pg_catalog.pg_advisory_unlock(pg_catalog.hashtext($1)) AS unlocked`,
          [UPGRADE_ADVISORY_LOCK],
        )
        .catch(() => undefined);
      if (unlocked?.rows.length !== 1 || unlocked.rows[0]?.unlocked !== true) failed = true;
    }
    if (connected) {
      await admin.end().catch(() => {
        failed = true;
      });
    }
  }

  if (failed || applied === undefined || temporaryPasswordInstalled) invalid();
  return applied;
}

async function assertAdminBoundary(client: Client): Promise<void> {
  const result = await client.query<{ boundary_ok: boolean } & QueryResultRow>(
    `SELECT current_user = session_user
            AND pg_catalog.current_setting('role') = 'none'
            AND pg_catalog.current_setting('search_path') = 'pg_catalog'
            AND pg_catalog.current_database() = $1
            AND administrator.rolsuper
            AND administrator.rolcreatedb
            AND administrator.rolcreaterole
            AND database_owner.rolname = $2
            AND migrator.rolcanlogin
            AND NOT migrator.rolsuper
            AND NOT migrator.rolbypassrls
            AND NOT migrator.rolcreatedb
            AND NOT migrator.rolcreaterole
            AND NOT migrator.rolinherit
            AND NOT migrator.rolreplication
            AS boundary_ok
     FROM pg_catalog.pg_roles AS administrator
     JOIN pg_catalog.pg_database AS database
       ON database.datname = pg_catalog.current_database()
     JOIN pg_catalog.pg_roles AS database_owner
       ON database_owner.oid = database.datdba
     JOIN pg_catalog.pg_roles AS migrator
       ON migrator.rolname = $2
     WHERE administrator.rolname = current_user`,
    [PROFILE.deployment.databaseName, MIGRATOR_ROLE],
  );
  if (result.rows.length !== 1 || result.rows[0]?.boundary_ok !== true) invalid();
}

async function assertSupportedMigrationLedger(admin: Client): Promise<readonly string[]> {
  const result = await admin.query<{ name: unknown } & QueryResultRow>(
    `SELECT name
     FROM "${PROFILE.coordinates.schemaName}".schema_migrations
     ORDER BY name ASC`,
  );
  const names = result.rows.map((row) => row.name);
  if (exactStringArray(names, CURRENT_MIGRATIONS)) return Object.freeze([]);
  if (exactStringArray(names, ASQ3_GUIDED_WORKFLOW_MIGRATIONS)) {
    return Object.freeze([STRUCTURED_DOCUMENT_KINDS_MIGRATION]);
  }
  if (exactStringArray(names, ASQ3_REPORTS_MIGRATIONS)) {
    return Object.freeze([ASQ3_GUIDED_WORKFLOW_MIGRATION, STRUCTURED_DOCUMENT_KINDS_MIGRATION]);
  }
  if (exactStringArray(names, CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATIONS)) {
    return Object.freeze([
      ASQ3_REPORTS_MIGRATION,
      ASQ3_GUIDED_WORKFLOW_MIGRATION,
      STRUCTURED_DOCUMENT_KINDS_MIGRATION,
    ]);
  }
  if (exactStringArray(names, CHILD_PROFILE_LIFECYCLE_MIGRATIONS)) {
    return Object.freeze([
      CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION,
      ASQ3_REPORTS_MIGRATION,
      ASQ3_GUIDED_WORKFLOW_MIGRATION,
      STRUCTURED_DOCUMENT_KINDS_MIGRATION,
    ]);
  }
  if (exactStringArray(names, CONVERSATION_MIGRATIONS)) {
    return Object.freeze([
      CHILD_PROFILE_LIFECYCLE_MIGRATION,
      CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION,
      ASQ3_REPORTS_MIGRATION,
      ASQ3_GUIDED_WORKFLOW_MIGRATION,
      STRUCTURED_DOCUMENT_KINDS_MIGRATION,
    ]);
  }
  if (exactStringArray(names, CHILD_PROFILE_MIGRATIONS)) {
    return Object.freeze([
      CONVERSATION_MIGRATION,
      CHILD_PROFILE_LIFECYCLE_MIGRATION,
      CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION,
      ASQ3_REPORTS_MIGRATION,
      ASQ3_GUIDED_WORKFLOW_MIGRATION,
      STRUCTURED_DOCUMENT_KINDS_MIGRATION,
    ]);
  }
  if (exactStringArray(names, BASE_MIGRATIONS)) {
    return Object.freeze([
      CHILD_PROFILE_MIGRATION,
      CONVERSATION_MIGRATION,
      CHILD_PROFILE_LIFECYCLE_MIGRATION,
      CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION,
      ASQ3_REPORTS_MIGRATION,
      ASQ3_GUIDED_WORKFLOW_MIGRATION,
      STRUCTURED_DOCUMENT_KINDS_MIGRATION,
    ]);
  }
  invalid();
}

async function alterMigratorPassword(admin: Client, password: string): Promise<void> {
  await admin.query(`ALTER ROLE "${MIGRATOR_ROLE}" PASSWORD ${sqlPassword(password)}`);
}

async function attestRuntimeDatabase(runtimeDatabaseUrl: string): Promise<void> {
  const pool = new Pool(poolConfig(runtimeDatabaseUrl, 'upgrade-attestation'));
  let failed = false;
  try {
    await assertLocalPilotRuntimeContract(pool, COORDINATES);
  } catch {
    failed = true;
  } finally {
    await pool.end().catch(() => {
      failed = true;
    });
  }
  if (failed) invalid();
}

function normalizeInput(input: LocalRealTextAlphaUpgradeInput): LocalRealTextAlphaUpgradeInput {
  const record = exactRecord(input, INPUT_KEYS);
  const adminDatabaseUrl = normalizeAdminDatabaseUrl(record['adminDatabaseUrl']);
  const secretRoot = record['secretRoot'];
  if (
    typeof secretRoot !== 'string' ||
    !isAbsolute(secretRoot) ||
    normalize(secretRoot) !== secretRoot ||
    secretRoot.endsWith(sep)
  ) {
    invalid();
  }
  return Object.freeze({ adminDatabaseUrl, secretRoot });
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
    hasAsciiControlCharacters(password)
  ) {
    invalid();
  }
  return parsed.toString();
}

function normalizeRuntimeDatabaseUrl(value: unknown): string {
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
    parsed.pathname !== `/${PROFILE.deployment.databaseName}` ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.href !== value ||
    username !== PROFILE.coordinates.runtimeRole ||
    password.length < 1 ||
    password.length > 256 ||
    hasAsciiControlCharacters(password)
  ) {
    invalid();
  }
  return value;
}

function normalizeAppliedMigrations(
  value: readonly string[],
): readonly (
  | typeof CHILD_PROFILE_MIGRATION
  | typeof CONVERSATION_MIGRATION
  | typeof CHILD_PROFILE_LIFECYCLE_MIGRATION
  | typeof CONVERSATION_ROW_LOCK_PRIVILEGE_MIGRATION
  | typeof ASQ3_REPORTS_MIGRATION
  | typeof ASQ3_GUIDED_WORKFLOW_MIGRATION
  | typeof STRUCTURED_DOCUMENT_KINDS_MIGRATION
)[] {
  if (!Array.isArray(value)) invalid();
  if (value.length === 0) return Object.freeze([]);
  if (value.length > UPGRADEABLE_MIGRATIONS.length) invalid();
  const expected = UPGRADEABLE_MIGRATIONS.slice(UPGRADEABLE_MIGRATIONS.length - value.length);
  if (!exactStringArray(value, expected)) invalid();
  return Object.freeze(expected);
}

function exactDependencies(value: unknown): LocalRealTextAlphaUpgradeDependencies {
  const record = exactRecord(value, ['loadRuntimeConnection', 'upgradeDatabase'] as const);
  if (
    typeof record['loadRuntimeConnection'] !== 'function' ||
    typeof record['upgradeDatabase'] !== 'function'
  ) {
    invalid();
  }
  return value as LocalRealTextAlphaUpgradeDependencies;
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

function exactStringArray(value: readonly unknown[], expected: readonly string[]): boolean {
  return (
    value.length === expected.length && value.every((entry, index) => entry === expected[index])
  );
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
  databaseName: string,
): string {
  const url = new URL(adminDatabaseUrl);
  url.username = username;
  url.password = password;
  url.pathname = `/${databaseName}`;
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

function poolConfig(connectionString: string, applicationSuffix: string): PoolConfig {
  return {
    ...clientConfig(connectionString, PROFILE.coordinates.schemaName, applicationSuffix),
    max: 1,
    min: 0,
    maxUses: 1,
    idleTimeoutMillis: 1_000,
    allowExitOnIdle: true,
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

function distinctRandomBase64Url32(previous: string | undefined): string {
  const candidate = randomBase64Url32();
  if (candidate === previous) invalid();
  return candidate;
}

function sqlPassword(value: string): string {
  if (!BASE64URL_32.test(value)) invalid();
  return `'${value}'`;
}

function hasAsciiControlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || codePoint === 127);
  });
}

function invalid(): never {
  throw new LocalRealTextAlphaUpgradeError();
}
