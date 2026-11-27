import {
  chmod,
  lstat,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE } from '@parenting-assistant/config';

import { LOCAL_PILOT_MIGRATION_NAMES } from './local-pilot-migration-manifest.js';
import {
  bootstrapLocalRealTextAlpha,
  type LocalRealTextAlphaBootstrapDependencies,
} from './real-text-alpha-bootstrap.js';

const ADMIN_URL = 'postgresql://parenting:local-admin@127.0.0.1:5432/postgres';
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => {
      await rm(root, { recursive: true, force: true });
    }),
  );
});

describe('local real-text Alpha bootstrap', () => {
  it('publishes exact private secret/proof roots without returning bearer material', async () => {
    const parent = await privateTemporaryParent();
    const secretRoot = join(parent, 'alpha-secrets');
    const proofRoot = join(parent, 'alpha-proofs');
    let generatedRuntimeUrl = '';
    const dependencies = fakeDependencies({
      async attest(root, runtimeUrl) {
        generatedRuntimeUrl = runtimeUrl;
        expect(root).not.toBe(secretRoot);
        expect((await lstat(root)).mode & 0o7777).toBe(0o700);
        expect((await readdir(root)).sort()).toEqual([
          'database-url',
          'paf2-keyring.json',
          'proof-signing-key',
          'request-id-key',
          'session-signing-key',
          'tls-certificate.pem',
          'tls-private-key.pem',
        ]);
      },
    });

    const result = await bootstrapLocalRealTextAlpha(
      { adminDatabaseUrl: ADMIN_URL, proofRoot, secretRoot },
      dependencies,
    );

    expect(result).toEqual({
      status: 'ok',
      profile: 'local-real-text-alpha-v1',
      secretRoot,
      proofRoot,
      proofs: {
        husband: { file: 'husband.proof', expiresAt: '2099-01-01T00:00:00.000Z' },
        wife: { file: 'wife.proof', expiresAt: '2099-01-01T00:01:00.000Z' },
      },
    });
    expect(JSON.stringify(result)).not.toContain('palp1.');
    expect(JSON.stringify(result)).not.toContain('local-admin');
    expect((await lstat(secretRoot)).mode & 0o7777).toBe(0o700);
    expect((await lstat(proofRoot)).mode & 0o7777).toBe(0o700);
    expect((await readdir(proofRoot)).sort()).toEqual(['husband.proof', 'wife.proof']);
    expect(await readFile(join(proofRoot, 'husband.proof'), 'utf8')).toBe(proof('a'));
    expect(await readFile(join(proofRoot, 'wife.proof'), 'utf8')).toBe(proof('b'));
    for (const basename of await readdir(secretRoot)) {
      expect((await lstat(join(secretRoot, basename))).mode & 0o7777).toBe(0o400);
    }
    for (const basename of await readdir(proofRoot)) {
      expect((await lstat(join(proofRoot, basename))).mode & 0o7777).toBe(0o400);
    }
    const runtimeUrl = new URL(generatedRuntimeUrl);
    expect(runtimeUrl.username).toBe(LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.coordinates.runtimeRole);
    expect(runtimeUrl.hostname).toBe('127.0.0.1');
    expect(runtimeUrl.port).toBe('5432');
    expect(runtimeUrl.pathname).toBe('/parenting_alpha_v1');
    expect(runtimeUrl.search).toBe('');
  });

  it('rejects an unsafe admin URL and pre-existing targets before using dependencies', async () => {
    const parent = await privateTemporaryParent();
    const secretRoot = join(parent, 'alpha-secrets');
    const proofRoot = join(parent, 'alpha-proofs');
    const dependencies = fakeDependencies();

    await expect(
      bootstrapLocalRealTextAlpha(
        {
          adminDatabaseUrl: ADMIN_URL.replace('127.0.0.1', 'localhost'),
          proofRoot,
          secretRoot,
        },
        dependencies,
      ),
    ).rejects.toMatchObject({ code: 'LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_FAILED' });
    expect(dependencies.initializeDatabaseAndIssueProofs).not.toHaveBeenCalled();

    await writeFile(secretRoot, 'occupied', { mode: 0o600 });
    await expect(
      bootstrapLocalRealTextAlpha(
        { adminDatabaseUrl: ADMIN_URL, proofRoot, secretRoot },
        dependencies,
      ),
    ).rejects.toMatchObject({ code: 'LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_FAILED' });
    expect(dependencies.initializeDatabaseAndIssueProofs).not.toHaveBeenCalled();
  });

  it('removes unpublished staging roots when database initialization fails', async () => {
    const parent = await privateTemporaryParent();
    const secretRoot = join(parent, 'alpha-secrets');
    const proofRoot = join(parent, 'alpha-proofs');
    const dependencies = fakeDependencies();
    vi.mocked(dependencies.initializeDatabaseAndIssueProofs).mockRejectedValueOnce(
      new Error('contains an internal credential that must not escape'),
    );

    await expect(
      bootstrapLocalRealTextAlpha(
        { adminDatabaseUrl: ADMIN_URL, proofRoot, secretRoot },
        dependencies,
      ),
    ).rejects.toEqual(
      expect.objectContaining({
        message: 'LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_FAILED',
        code: 'LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_FAILED',
      }),
    );
    expect(await readdir(parent)).toEqual([]);
  });

  it('rolls back the new database and removes both published roots when completion fails', async () => {
    const parent = await privateTemporaryParent();
    const secretRoot = join(parent, 'alpha-secrets');
    const proofRoot = join(parent, 'alpha-proofs');
    const rollback = vi.fn(async () => undefined);
    const dependencies = fakeDependencies({
      complete: async () => {
        throw new Error('completion failed');
      },
      rollback,
    });

    await expect(
      bootstrapLocalRealTextAlpha(
        { adminDatabaseUrl: ADMIN_URL, proofRoot, secretRoot },
        dependencies,
      ),
    ).rejects.toMatchObject({ code: 'LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_FAILED' });
    expect(rollback).toHaveBeenCalledOnce();
    expect(await readdir(parent)).toEqual([]);
  });

  it('preserves published recovery material when database rollback is blocked', async () => {
    const parent = await privateTemporaryParent();
    const secretRoot = join(parent, 'alpha-secrets');
    const proofRoot = join(parent, 'alpha-proofs');
    const dependencies = fakeDependencies({
      complete: async () => {
        throw new Error('completion failed');
      },
      rollback: async () => {
        throw new Error('database cleanup blocked');
      },
    });

    await expect(
      bootstrapLocalRealTextAlpha(
        { adminDatabaseUrl: ADMIN_URL, proofRoot, secretRoot },
        dependencies,
      ),
    ).rejects.toMatchObject({ code: 'LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_FAILED' });
    expect((await readdir(parent)).sort()).toEqual(['alpha-proofs', 'alpha-secrets']);
    expect(await readFile(join(secretRoot, 'database-url'), 'utf8')).toContain(
      '@127.0.0.1:5432/parenting_alpha_v1',
    );
    expect(await readFile(join(proofRoot, 'husband.proof'), 'utf8')).toBe(proof('a'));
  });

  it('pins fresh database creation and non-forcing reverse cleanup SQL', async () => {
    const source = await readFile(
      new URL('./real-text-alpha-bootstrap.ts', import.meta.url),
      'utf8',
    );
    expect(source).toMatch(
      /CREATE DATABASE \$\{sqlIdentifier\(PROFILE\.deployment\.databaseName\)\}\s+OWNER \$\{sqlIdentifier\(MIGRATOR_ROLE\)\}\s+TEMPLATE template0/u,
    );
    expect(source).not.toMatch(/DROP DATABASE[^`]*WITH \(FORCE\)/u);
    const cleanup = functionBody(source, 'rollbackCreatedDatabase');
    expect(cleanup.indexOf('DROP DATABASE')).toBeLessThan(cleanup.indexOf('createdRoles].reverse'));
    expect(cleanup).not.toContain('.catch(() =>');
  });

  it('pins the fresh-install migration contract through 0026', async () => {
    const source = await readFile(
      new URL('./real-text-alpha-bootstrap.ts', import.meta.url),
      'utf8',
    );
    const installed = await readdir(
      new URL('../../../packages/db/pilot-migrations/', import.meta.url),
    );
    expect(LOCAL_PILOT_MIGRATION_NAMES).toEqual(
      installed.filter((name) => name.endsWith('.up.sql')).sort(),
    );
    expect(LOCAL_PILOT_MIGRATION_NAMES).toHaveLength(26);
    expect(LOCAL_PILOT_MIGRATION_NAMES.at(-1)).toBe(
      '0026_local_pilot_admin_conversation_review.up.sql',
    );
    expect(source).toContain('name !== LOCAL_PILOT_MIGRATION_NAMES[index]');
  });

  it('pins named-curve EC encoding for browser-compatible TLS handshakes', async () => {
    const source = await readFile(
      new URL('./real-text-alpha-bootstrap.ts', import.meta.url),
      'utf8',
    );
    const tlsGenerator = functionBody(source, 'writeTlsPair');

    expect(tlsGenerator).toMatch(
      /'ec_paramgen_curve:P-256',\s*'-pkeyopt',\s*'ec_param_enc:named_curve'/u,
    );
  });
});

function fakeDependencies(
  options: Readonly<{
    attest?: (root: string, runtimeUrl: string) => Promise<void>;
    complete?: () => Promise<void>;
    rollback?: () => Promise<void>;
  }> = {},
): LocalRealTextAlphaBootstrapDependencies {
  let randomIndex = 1;
  return Object.freeze({
    randomBase64Url32: vi.fn(() => Buffer.alloc(32, randomIndex++).toString('base64url')),
    writeTlsPair: vi.fn(async (root: string) => {
      await writeFile(join(root, 'tls-certificate.pem'), 'test-certificate', { mode: 0o400 });
      await writeFile(join(root, 'tls-private-key.pem'), 'test-private-key', { mode: 0o400 });
      await chmod(join(root, 'tls-certificate.pem'), 0o400);
      await chmod(join(root, 'tls-private-key.pem'), 0o400);
    }),
    attestSecretRoot: vi.fn(options.attest ?? (async () => undefined)),
    initializeDatabaseAndIssueProofs: vi.fn(async () => ({
      proofs: {
        husband: { proof: proof('a'), expiresAt: '2099-01-01T00:00:00.000Z' },
        wife: { proof: proof('b'), expiresAt: '2099-01-01T00:01:00.000Z' },
      },
      complete: vi.fn(options.complete ?? (async () => undefined)),
      rollback: vi.fn(options.rollback ?? (async () => undefined)),
    })),
  });
}

function proof(fill: string): string {
  return `palp1.${fill.repeat(180)}.${fill.repeat(43)}`;
}

async function privateTemporaryParent(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'pa-alpha-bootstrap-test-'));
  const root = await realpath(created);
  await chmod(root, 0o700);
  roots.push(root);
  return root;
}

function functionBody(source: string, name: string): string {
  const match = new RegExp(`async function ${name}\\([^)]*\\): Promise<void> \\{`, 'u').exec(
    source,
  );
  if (match === null) throw new Error(`Missing function ${name}`);
  const start = match.index + match[0].length;
  let depth = 1;
  for (let offset = start; offset < source.length; offset += 1) {
    if (source[offset] === '{') depth += 1;
    if (source[offset] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, offset);
  }
  throw new Error(`Unterminated function ${name}`);
}
