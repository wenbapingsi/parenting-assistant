import { createHash, createHmac } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';
import {
  assertLocalRealTextAlphaConfiguration,
  assertServerDatabaseUrl,
  loadLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family,
  parseKnowledgeWebReadDeployment,
  parseReportBlobReadDeployment,
  parseServerConfig,
  type LocalRealTextAlphaRuntimeConfig,
  type LocalRealTextPilotSecretFiles,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import { readReportUploadSettings } from '@parenting-assistant/config/report-upload-settings';
import { buildPilotDatabaseConnectionOptions } from '@parenting-assistant/db';
import { createUnixKnowledgeWebReader } from './knowledge-web-read-socket.js';
import { openLocalAlphaKnowledgeSourceCatalog } from './local-knowledge-source-catalog.js';
import { LOCAL_ALPHA_PROVIDER_VAULT_BASENAME } from './local-provider-vault.js';

const components = ['DATABASE', 'KEYS', 'AUTH', 'ORIGINALS', 'PROVIDERS', 'KNOWLEDGE'] as const;
type Component = (typeof components)[number];
const tokenPattern = /^v1(?:\.[a-f0-9]{64}){6}$/u;

export class SameHostRedeploymentError extends Error {
  readonly code: string;

  constructor(component: Component | 'BINDING') {
    const code = 'PA_REDEPLOYMENT_' + component + '_MISMATCH';
    super(code);
    this.code = code;
  }
}

async function inspect<T>(component: Component, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch {
    throw new SameHostRedeploymentError(component);
  }
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function keyProof(key: Uint8Array, label: string) {
  return createHmac('sha256', key)
    .update('same-host-redeployment/v1/' + label)
    .digest('hex');
}

function keyDigest(secrets: LocalRealTextPilotSecretFiles) {
  const keyring = secrets.paf2Keyring;
  const masters = [...keyring.keys].sort((a, b) =>
    a.keyId < b.keyId ? -1 : a.keyId > b.keyId ? 1 : 0,
  );
  return digest([
    keyring.activeKeyId,
    keyring.fingerprintKeyId,
    masters.map(({ keyId, masterKey }) => [keyId, keyProof(masterKey, 'paf2/' + keyId)]),
  ]);
}

function authDigest(
  config: LocalRealTextAlphaRuntimeConfig,
  secrets: LocalRealTextPilotSecretFiles,
) {
  const { publicOrigin, webAuthDeployment } = parseServerConfig(config);
  return digest([
    publicOrigin,
    webAuthDeployment?.rpId ?? 'localhost',
    webAuthDeployment
      ? 'passkey'
      : config.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN
        ? 'local-quick-login'
        : 'local-proof',
    keyProof(secrets.proofSigningKey, 'proof'),
    keyProof(secrets.sessionSigningKey, 'session'),
    keyProof(secrets.requestIdDerivationKey, 'request'),
  ]);
}

// On the same host an application replacement can reuse a mounted directory at a different
// path. Its filesystem identity survives normal additions and atomic file replacements.
async function privateDirectory(path: string) {
  const stat = await lstat(path, { bigint: true });
  if (
    !stat.isDirectory() ||
    (await realpath(path)) !== path ||
    Number(stat.uid) !== process.geteuid?.() ||
    (stat.mode & 0o7777n) !== 0o700n
  )
    throw new Error();
  return [String(stat.dev), String(stat.ino)];
}

async function requirePersistedFile(path: string) {
  const stat = await lstat(path, { bigint: true });
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.size < 1n ||
    Number(stat.uid) !== process.geteuid?.() ||
    (stat.mode & 0o077n) !== 0n
  )
    throw new Error();
}

async function databaseDigest(config: RuntimeConfig, databaseUrl: string) {
  const server = parseServerConfig(config);
  assertServerDatabaseUrl(databaseUrl, server);
  if (databaseUrl !== config.DATABASE_URL) throw new Error();
  const { schemaName, runtimeRole } = server.coordinates;
  const db = new Client({
    ...buildPilotDatabaseConnectionOptions(databaseUrl, server.deployment.host),
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
    query_timeout: 6_000,
    options: '-c search_path=' + schemaName,
  });
  // pg also emits an error event when the transport dies between two awaited queries.
  db.on('error', () => {});
  try {
    await db.connect();
    await db.query('BEGIN READ ONLY');
    for (const member of [family.wifeMemberId, family.husbandMemberId]) {
      await db.query(
        `SELECT pg_catalog.set_config('app.household_id',$1,true),
        pg_catalog.set_config('app.member_id',$2,true)`,
        [family.householdId, member],
      );
      const result = await db.query<{ db: string; schema: string; relation: string; born: string }>(
        `SELECT d.oid::text AS db,n.oid::text AS schema,h.tableoid::text AS relation,
           extract(epoch FROM h.created_at)::text AS born
         FROM "${schemaName}".local_pilot_households h,pg_catalog.pg_database d,pg_catalog.pg_namespace n
         WHERE h.id=$1 AND d.datname=current_database() AND n.nspname=current_schema()
           AND n.nspname=$2 AND session_user=current_user AND current_user=$3`,
        [family.householdId, schemaName, runtimeRole],
      );
      if (result.rows.length === 1) {
        const { db: oid, schema, relation, born } = result.rows[0]!;
        return digest([server.deployment.databaseName, schemaName, oid, schema, relation, born]);
      }
    }
    throw new Error();
  } finally {
    await db.end();
  }
}

async function reportDigest(config: RuntimeConfig) {
  const storage = parseReportBlobReadDeployment(config);
  const uploads = config.PA_REPORT_UPLOAD_CONFIG
    ? await readReportUploadSettings(config.PA_REPORT_UPLOAD_CONFIG)
    : undefined;
  if (uploads && (!storage?.socketPath || uploads.namespaceId !== storage.namespaceId))
    throw new Error();
  if (!storage) return digest('postgres-inline');
  return digest([
    storage.backendId,
    storage.namespaceId,
    Boolean(storage.socketPath),
    await privateDirectory(storage.root),
    ...(uploads
      ? [
          [
            uploads.webOrigin,
            uploads.publicOrigin,
            await privateDirectory(uploads.root),
            keyProof(uploads.signingKey, 'upload-gateway'),
          ],
        ]
      : []),
  ]);
}

async function providerDigest(config: LocalRealTextAlphaRuntimeConfig) {
  if (config.GENERATION_PROVIDER !== 'local_admin') throw new Error();
  const root = config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT + '-provider-vault';
  const directory = await privateDirectory(root);
  await requirePersistedFile(join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME));
  return digest(directory);
}

async function knowledgeDigest(config: LocalRealTextAlphaRuntimeConfig) {
  const binding = parseKnowledgeWebReadDeployment(config);
  if (binding) {
    await createUnixKnowledgeWebReader(binding).snapshot();
    return digest(['postgres', binding.catalogId, binding.access ?? 'read']);
  }
  const root = config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT + '-knowledge-catalog';
  const directory = await privateDirectory(root);
  const objects = await privateDirectory(join(root, 'objects'));
  await requirePersistedFile(join(root, 'catalog.json'));
  const catalog = await openLocalAlphaKnowledgeSourceCatalog({ root }, true);
  catalog.dispose();
  return digest(['file', directory, objects]);
}

async function inspectBindings(
  config: LocalRealTextAlphaRuntimeConfig,
  secrets: LocalRealTextPilotSecretFiles,
  expected?: string,
) {
  if (expected !== undefined && !tokenPattern.test(expected))
    throw new SameHostRedeploymentError('BINDING');
  const parts = expected?.split('.');
  const checks: Record<Component, () => Promise<string>> = {
    DATABASE: () => databaseDigest(config, config.PA_DATABASE_URL ?? secrets.databaseUrl),
    KEYS: async () => keyDigest(secrets),
    AUTH: async () => authDigest(config, secrets),
    ORIGINALS: () => reportDigest(config),
    PROVIDERS: () => providerDigest(config),
    KNOWLEDGE: () => knowledgeDigest(config),
  };
  const digests = ['v1'];
  for (const [index, component] of components.entries()) {
    const actual = await inspect(component, checks[component]);
    if (parts && actual !== parts[index + 1]) throw new SameHostRedeploymentError(component);
    digests.push(actual);
  }
  return digests.join('.');
}

/** Operator captures this on the known working deployment after storing provider settings. */
export async function captureSameHostRedeploymentBinding(config: RuntimeConfig): Promise<string> {
  assertLocalRealTextAlphaConfiguration(config);
  const secrets = await inspect('KEYS', () =>
    loadLocalRealTextPilotSecretFiles({ secretRoot: config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT }),
  );
  try {
    return await inspectBindings(config, secrets);
  } finally {
    secrets.dispose();
  }
}

export async function verifySameHostRedeploymentBinding(
  config: LocalRealTextAlphaRuntimeConfig,
  secrets: LocalRealTextPilotSecretFiles,
): Promise<void> {
  if (config.PA_REDEPLOYMENT_BINDING !== undefined) {
    await inspectBindings(config, secrets, config.PA_REDEPLOYMENT_BINDING);
  }
}
