import { randomBytes } from 'node:crypto';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLocalRealTextAlphaConfiguration,
  loadConfig,
  type LocalRealTextPilotSecretFiles,
} from '@parenting-assistant/config';
import {
  captureSameHostRedeploymentBinding,
  verifySameHostRedeploymentBinding,
} from './same-host-redeployment.js';

const mocks = vi.hoisted(() => ({
  loadSecrets: vi.fn(),
  databaseRows: [{ db: '10', schema: '20', relation: '30', born: '123' }],
}));
vi.mock('@parenting-assistant/config', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  loadLocalRealTextPilotSecretFiles: mocks.loadSecrets,
}));
vi.mock('pg', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Client: class {
    on() {}
    async connect() {}
    async query() {
      return { rows: mocks.databaseRows };
    }
    async end() {}
  },
}));
const url = 'postgresql://parenting_alpha_runtime_v1:test@127.0.0.1:5432/parenting_alpha_v1';
function configuration(root: string, binding?: string, overrides: NodeJS.ProcessEnv = {}) {
  const config = loadConfig({
    NODE_ENV: 'development',
    PORT: '3444',
    LOG_LEVEL: 'silent',
    PA_LOCAL_REAL_TEXT_ALPHA: 'true',
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: join(root, 'secrets'),
    DATABASE_URL: url,
    GENERATION_PROVIDER: 'local_admin',
    OCR_ENABLED: 'true',
    OCR_PROVIDER: 'local',
    PA_REPORT_BLOB_READ_ROOT: join(root, 'originals'),
    PA_REPORT_BLOB_BACKEND_ID: 'files',
    PA_REPORT_BLOB_NAMESPACE_ID: '88f9982d-5384-4d19-889b-648562de00bd',
    PA_REDEPLOYMENT_BINDING: binding,
    ...overrides,
  });
  assertLocalRealTextAlphaConfiguration(config);
  return config;
}

describe('same-host redeployment binding', () => {
  let root: string;
  let secrets: LocalRealTextPilotSecretFiles;
  let previousKey: Buffer;
  const directory = (suffix: string) => join(root, suffix);
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'pa-same-host-')));
    for (const name of [
      'originals',
      'secrets-provider-vault',
      'secrets-knowledge-catalog',
      'secrets-knowledge-catalog/objects',
    ]) {
      await mkdir(directory(name), { mode: 0o700 });
    }
    await writeFile(directory('secrets-provider-vault/generation-providers.json'), '{}', {
      mode: 0o600,
    });
    await writeFile(
      directory('secrets-knowledge-catalog/catalog.json'),
      JSON.stringify({ version: 2, catalogRevision: 0, governanceEnabled: false, sources: [] }),
      { mode: 0o600 },
    );
    previousKey = randomBytes(32);
    secrets = {
      databaseUrl: url,
      paf2Keyring: {
        activeKeyId: 'current',
        fingerprintKeyId: 'current',
        keys: [
          { keyId: 'past', masterKey: previousKey },
          { keyId: 'current', masterKey: randomBytes(32) },
        ],
      },
      proofSigningKey: randomBytes(32),
      sessionSigningKey: randomBytes(32),
      requestIdDerivationKey: randomBytes(32),
      tlsCertificate: Buffer.alloc(0),
      tlsPrivateKey: Buffer.alloc(0),
      dispose: vi.fn(),
    };
    mocks.databaseRows.splice(0, mocks.databaseRows.length, {
      db: '10',
      schema: '20',
      relation: '30',
      born: '123',
    });
    mocks.loadSecrets.mockReset().mockResolvedValue(secrets);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('allows new originals and replacement of provider settings on the same mounts', async () => {
    const binding = await captureSameHostRedeploymentBinding(configuration(root));
    expect(binding).toMatch(/^v1(?:\.[0-9a-f]{64}){6}$/u);
    await writeFile(directory('originals/new-original'), 'opaque');
    const next = directory('secrets-provider-vault/next');
    await writeFile(next, '{"settings":"updated"}', { mode: 0o600 });
    await rename(next, directory('secrets-provider-vault/generation-providers.json'));
    await verifySameHostRedeploymentBinding(configuration(root, binding), secrets);
  });

  it('detects loss of a historical key even when the active key and its ID are intact', async () => {
    const binding = await captureSameHostRedeploymentBinding(configuration(root));
    previousKey.fill(0);
    await expect(
      verifySameHostRedeploymentBinding(configuration(root, binding), secrets),
    ).rejects.toMatchObject({ code: 'PA_REDEPLOYMENT_KEYS_MISMATCH' });
  });

  it('retains the logical passkey domain and permits moving its internal listener', async () => {
    const domain = { PA_PUBLIC_ORIGIN: 'https://family.example.test' };
    const binding = await captureSameHostRedeploymentBinding(
      configuration(root, undefined, domain),
    );
    await verifySameHostRedeploymentBinding(
      configuration(root, binding, { ...domain, PA_LISTEN_PORT: '7555' }),
      secrets,
    );
    for (const environment of [
      { PA_PUBLIC_ORIGIN: 'https://elsewhere.example.test' },
      { PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true' },
    ]) {
      await expect(
        verifySameHostRedeploymentBinding(configuration(root, binding, environment), secrets),
      ).rejects.toMatchObject({ code: 'PA_REDEPLOYMENT_AUTH_MISMATCH' });
    }
  });

  it('preserves a stranded knowledge original when a stale catalog omits it', async () => {
    const binding = await captureSameHostRedeploymentBinding(configuration(root));
    const orphan = directory('secrets-knowledge-catalog/objects/' + 'a'.repeat(64) + '.txt');
    await writeFile(orphan, 'saved original', { mode: 0o600 });
    await expect(
      verifySameHostRedeploymentBinding(configuration(root, binding), secrets),
    ).rejects.toMatchObject({ code: 'PA_REDEPLOYMENT_KNOWLEDGE_MISMATCH' });
    expect(await readFile(orphan, 'utf8')).toBe('saved original');
  });

  it('checks the original household even when database and schema OIDs coincide', async () => {
    const binding = await captureSameHostRedeploymentBinding(configuration(root));
    mocks.databaseRows[0]!.born = '124';
    await expect(
      verifySameHostRedeploymentBinding(configuration(root, binding), secrets),
    ).rejects.toMatchObject({ code: 'PA_REDEPLOYMENT_DATABASE_MISMATCH' });
  });

  it('refuses a remounted originals root and a missing catalog without creating replacements', async () => {
    const binding = await captureSameHostRedeploymentBinding(configuration(root));
    const config = configuration(root, binding);
    await rename(directory('originals'), directory('previous'));
    await mkdir(directory('originals'), { mode: 0o700 });
    await expect(verifySameHostRedeploymentBinding(config, secrets)).rejects.toMatchObject({
      code: 'PA_REDEPLOYMENT_ORIGINALS_MISMATCH',
    });
    await rm(directory('originals'), { recursive: true });
    await rename(directory('previous'), directory('originals'));
    const catalog = directory('secrets-knowledge-catalog/catalog.json');
    await rm(catalog);
    await expect(verifySameHostRedeploymentBinding(config, secrets)).rejects.toMatchObject({
      code: 'PA_REDEPLOYMENT_KNOWLEDGE_MISMATCH',
    });
    await expect(access(catalog)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
