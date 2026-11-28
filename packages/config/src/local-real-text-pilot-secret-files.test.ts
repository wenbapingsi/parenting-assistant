import { execFile } from 'node:child_process';
import {
  chmod,
  chown,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect, promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { FileKeyProvider, KmsEnvelopeKeyProvider } from './field-key-provider.js';
import { SyntheticEnvelopeKms } from './kms-envelope.test-support.js';
import {
  isLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE,
  loadLocalRealTextPilotSecretFiles,
  LocalRealTextPilotSecretFilesError,
} from './local-real-text-pilot-secret-files.js';

const execFileAsync = promisify(execFile);

const KEY_A = Buffer.alloc(32, 11).toString('base64url');
const KEY_B = Buffer.alloc(32, 12).toString('base64url');
const PROOF_KEY = Buffer.alloc(32, 13).toString('base64url');
const SESSION_KEY = Buffer.alloc(32, 14).toString('base64url');
const REQUEST_ID_KEY = Buffer.alloc(32, 15).toString('base64url');
const DATABASE_URL = 'postgresql://pilot:secret@127.0.0.1:5432/pilot';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await chmod(root, 0o700).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});

describe('local real-text pilot secret-file reader', () => {
  it('loads only the fixed secure files and zeroes every owned byte buffer on dispose', async () => {
    const root = await validSecretRoot();
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: root });
    const keyring = secrets.paf2Keyring;
    const entries = keyring.keys;
    const masters = entries.map(({ masterKey }) => masterKey);
    const proof = secrets.proofSigningKey;
    const requestId = secrets.requestIdDerivationKey;
    const session = secrets.sessionSigningKey;
    const certificate = secrets.tlsCertificate;
    const privateKey = secrets.tlsPrivateKey;

    expect(secrets.databaseUrl).toBe(DATABASE_URL);
    expect(keyring.activeKeyId).toBe('enc-current');
    expect(keyring.fingerprintKeyId).toBe('fingerprint-current');
    expect(entries.map(({ keyId }) => keyId)).toEqual(['enc-current', 'fingerprint-current']);
    expect([...masters[0]!]).toEqual([...Buffer.alloc(32, 11)]);
    expect([...requestId]).toEqual([...Buffer.alloc(32, 15)]);
    expect(Object.isFrozen(secrets)).toBe(true);
    expect(Object.isFrozen(keyring)).toBe(true);
    expect(Object.isFrozen(entries)).toBe(true);
    const serialized = [
      JSON.stringify(secrets),
      inspect(secrets),
      JSON.stringify(keyring),
      inspect(entries[0]),
      JSON.stringify({ ...secrets }),
      JSON.stringify({ ...keyring }),
      JSON.stringify({ ...entries[0] }),
      JSON.stringify(Object.assign({}, secrets)),
    ].join('\n');
    expect(serialized).toContain('redacted');
    expect(serialized).not.toContain(DATABASE_URL);
    expect(serialized).not.toContain(KEY_A);
    expect(serialized).not.toContain(REQUEST_ID_KEY);
    expect(serialized).not.toContain('BEGIN CERTIFICATE');
    expect({ ...secrets }).toEqual({});
    expect({ ...keyring }).toEqual({});
    expect({ ...entries[0] }).toEqual({});

    secrets.dispose();
    secrets.dispose();

    for (const bytes of [...masters, proof, requestId, session, certificate, privateKey]) {
      expect(bytes.every((value) => value === 0)).toBe(true);
    }
    expect(() => secrets.databaseUrl).toThrow(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
    expect(() => secrets.paf2Keyring).toThrow(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
    expect(() => keyring.activeKeyId).toThrow(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
    expect(() => entries[0]!.masterKey).toThrow(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
  });

  it('brands only an active exact loader result and rejects lookalikes, copies, and prototypes', async () => {
    const root = await validSecretRoot();
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: root });

    expect(isLocalRealTextPilotSecretFiles(secrets)).toBe(true);
    expect(
      isLocalRealTextPilotSecretFiles(
        Object.freeze({
          databaseUrl: DATABASE_URL,
          paf2Keyring: secrets.paf2Keyring,
          proofSigningKey: secrets.proofSigningKey,
          requestIdDerivationKey: secrets.requestIdDerivationKey,
          sessionSigningKey: secrets.sessionSigningKey,
          tlsCertificate: secrets.tlsCertificate,
          tlsPrivateKey: secrets.tlsPrivateKey,
          dispose() {},
        }),
      ),
    ).toBe(false);
    expect(isLocalRealTextPilotSecretFiles(Object.freeze({ ...secrets }))).toBe(false);
    expect(isLocalRealTextPilotSecretFiles(Object.freeze(Object.create(secrets)) as unknown)).toBe(
      false,
    );
    expect(
      isLocalRealTextPilotSecretFiles(
        Object.freeze(Object.create(Reflect.getPrototypeOf(secrets))) as unknown,
      ),
    ).toBe(false);

    secrets.dispose();
    expect(isLocalRealTextPilotSecretFiles(secrets)).toBe(false);
  });

  it.each([
    { name: 'root permissions', mutate: async (root: string) => chmod(root, 0o755) },
    {
      name: 'file permissions',
      mutate: async (root: string) => chmod(join(root, 'database-url'), 0o644),
    },
    {
      name: 'empty file',
      mutate: async (root: string) => replace(root, 'database-url', ''),
    },
    {
      name: 'NUL byte',
      mutate: async (root: string) => replace(root, 'proof-signing-key', `${PROOF_KEY}\0`),
    },
    {
      name: 'oversized file',
      mutate: async (root: string) => replace(root, 'database-url', 'x'.repeat(2_049)),
    },
    {
      name: 'directory in place of file',
      mutate: async (root: string) => {
        await unlink(join(root, 'session-signing-key'));
        await mkdir(join(root, 'session-signing-key'), { mode: 0o700 });
      },
    },
    {
      name: 'unexpected extra secret',
      mutate: async (root: string) =>
        writeFile(join(root, 'migration-admin-url'), 'must-not-share-runtime-custody', {
          mode: 0o400,
        }),
    },
  ])('rejects $name with one fixed error', async ({ mutate }) => {
    const root = await validSecretRoot();
    await mutate(root);
    await expectInvalid(root);
  });

  it('rejects a file symlink, a hardlink, and a symlinked root', async () => {
    const symlinkRoot = await validSecretRoot();
    const symlinkExternalRoot = await emptySecureRoot('symlink-target');
    const external = join(symlinkExternalRoot, 'database-url-target');
    await writeFile(external, DATABASE_URL, { mode: 0o400 });
    await unlink(join(symlinkRoot, 'database-url'));
    await symlink(external, join(symlinkRoot, 'database-url'));
    expect(await readdir(symlinkRoot)).toHaveLength(7);
    await expectInvalid(symlinkRoot);

    const hardlinkRoot = await validSecretRoot();
    const hardlinkExternalRoot = await emptySecureRoot('hardlink-target');
    await link(join(hardlinkRoot, 'database-url'), join(hardlinkExternalRoot, 'database-url-copy'));
    expect(await readdir(hardlinkRoot)).toHaveLength(7);
    await expectInvalid(hardlinkRoot);

    const targetRoot = await validSecretRoot();
    const linkedRoot = `${targetRoot}-link`;
    roots.push(linkedRoot);
    await symlink(targetRoot, linkedRoot);
    await expectInvalid(linkedRoot);
  });

  it('rejects a file not owned by the effective user when ownership can be changed', async () => {
    const root = await validSecretRoot();
    if (typeof process.geteuid === 'function' && process.geteuid() === 0) {
      await chown(join(root, 'database-url'), 1, 1);
      await expectInvalid(root);
    } else {
      expect((await lstat(join(root, 'database-url'))).uid).toBe(process.geteuid?.());
    }
  });

  it.each([
    ['malformed JSON', '{'],
    [
      'extra JSON property',
      JSON.stringify({ ...validKeyring(), unexpected: 'secret-extra-property' }),
    ],
    [
      'PAF1 fallback property',
      JSON.stringify({ ...validKeyring(), paf1DecryptionKeyId: 'enc-current' }),
    ],
    [
      'duplicate JSON property',
      `{"activeKeyId":"enc-current","active\\u004beyId":"enc-current","fingerprintKeyId":"fingerprint-current","keys":${JSON.stringify(validKeyring().keys)}}`,
    ],
    [
      'duplicate key id',
      JSON.stringify({
        ...validKeyring(),
        keys: [
          { keyId: 'enc-current', masterKey: KEY_A },
          { keyId: 'enc-current', masterKey: KEY_B },
        ],
      }),
    ],
    [
      'duplicate key material',
      JSON.stringify({
        ...validKeyring(),
        keys: [
          { keyId: 'enc-current', masterKey: KEY_A },
          { keyId: 'fingerprint-current', masterKey: KEY_A },
        ],
      }),
    ],
    ['missing referenced key', JSON.stringify({ ...validKeyring(), activeKeyId: 'missing' })],
    [
      'noncanonical key material',
      JSON.stringify({
        ...validKeyring(),
        keys: [{ keyId: 'enc-current', masterKey: `${KEY_A}=` }],
      }),
    ],
  ])('rejects $0', async (_name, keyring) => {
    const root = await validSecretRoot();
    await replace(root, 'paf2-keyring.json', keyring);
    await expectInvalid(root);
  });

  it('rejects malformed URLs, reused signing/keyring material, and malformed TLS material', async () => {
    for (const [basename, value] of [
      ['database-url', 'https://pilot:secret@127.0.0.1:5432/pilot'],
      ['database-url', `${DATABASE_URL}\n`],
      ['request-id-key', PROOF_KEY],
      ['request-id-key', SESSION_KEY],
      ['request-id-key', KEY_A],
      ['request-id-key', Buffer.alloc(31, 15).toString('base64url')],
      ['session-signing-key', PROOF_KEY],
      ['proof-signing-key', KEY_A],
      [
        'tls-certificate.pem',
        '-----BEGIN CERTIFICATE-----\nnot-a-cert\n-----END CERTIFICATE-----\n',
      ],
      [
        'tls-private-key.pem',
        '-----BEGIN CERTIFICATE-----\nnot-a-private-key\n-----END CERTIFICATE-----\n',
      ],
    ] as const) {
      const root = await validSecretRoot();
      await replace(root, basename, value);
      await expectInvalid(root);
    }
  });

  it('loads a private bundle DSN requesting verified PostgreSQL TLS', async () => {
    const root = await validSecretRoot();
    const databaseUrl = DATABASE_URL + '?sslmode=verify-full';
    await replace(root, 'database-url', databaseUrl);
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: root });
    try {
      expect(secrets.databaseUrl).toBe(databaseUrl);
    } finally {
      secrets.dispose();
    }
  });

  it.each([
    `${DATABASE_URL}?sslmode=require`,
    `${DATABASE_URL}?sslmode=verify-full&host=other`,
    `${DATABASE_URL}?host=/tmp/attacker-socket`,
    `${DATABASE_URL}?sslkey=/tmp/attacker-key`,
    `${DATABASE_URL}?passfile=/tmp/attacker-passfile`,
    `${DATABASE_URL}#ignored-fragment`,
    'postgresql://pilot:secret@127.0.0.1:5432/',
    'postgresql://pilot:secret@127.0.0.1:5432/pilot/secondary',
  ])('rejects URL override, fragment, and non-single-database paths', async (databaseUrl) => {
    const root = await validSecretRoot();
    await replace(root, 'database-url', databaseUrl);
    await expectInvalid(root);
  });

  it('requires an exact absolute POSIX root input and never accepts inline secrets', async () => {
    for (const input of [
      {},
      { secretRoot: 'relative' },
      { secretRoot: '/tmp/../tmp' },
      { secretRoot: '/tmp', databaseUrl: DATABASE_URL },
      Object.assign(Object.create({ inherited: true }) as object, { secretRoot: '/tmp' }),
    ]) {
      await expect(
        loadLocalRealTextPilotSecretFiles(input as { secretRoot: string }),
      ).rejects.toThrow(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
    }
  });

  it('redacts filesystem paths, secret contents, causes, inspection, and JSON output', async () => {
    const root = await validSecretRoot('must-not-leak-root-name');
    const marker = 'must-not-leak-secret-content';
    await replace(root, 'database-url', marker);

    let caught: unknown;
    try {
      await loadLocalRealTextPilotSecretFiles({ secretRoot: root });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(LocalRealTextPilotSecretFilesError);
    expect(caught).not.toHaveProperty('cause');
    const rendered = [String(caught), inspect(caught), JSON.stringify(caught)].join('\n');
    expect(rendered).toContain(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
    expect(rendered).not.toContain(root);
    expect(rendered).not.toContain(marker);
  });

  it('rejects an absolute root reached through a symlinked ancestor', async () => {
    const root = await validSecretRoot();
    const parent = await mkdtemp(join(tmpdir(), 'pa-pilot-secret-ancestor-'));
    roots.push(parent);
    await chmod(parent, 0o700);
    const linkPath = join(parent, 'linked-root');
    await symlink(root, linkPath);
    await expectInvalid(linkPath);
  });

  it('keeps root/file identity checks and runtime wiring out of the preparation-only reader', async () => {
    const source = await readFile(
      new URL('./local-real-text-pilot-secret-files.ts', import.meta.url),
      'utf8',
    );
    expect(source).toContain('assertSameIdentity(rootBefore, rootAfter)');
    expect(source).toContain('(await realpath(secretRoot)) !== secretRoot');
    expect(
      source.match(/assertExactSecretDirectory\(await readdir\(secretRoot\), expectedFiles\)/gu),
    ).toHaveLength(2);
    expect(source).toContain('assertSameIdentity(linkStats, before)');
    expect(source).toContain('assertStableFile(before, after)');
    expect(source).toContain('constants.O_NOFOLLOW');
    expect(source).toContain('requestIdDerivationKey?.fill(0)');
    expect(source).toContain("parsed.databaseUrl = ''");
    expect(source).toContain('SECRET_FILE_STATES.get(value as LocalRealTextPilotSecretFiles)');
    expect(source).not.toMatch(/process\.env|RuntimeConfig|PA_LOCAL_REAL_TEXT_PILOT\b/u);
  });
});

describe('file and KMS envelope key sources', () => {
  it('accepts an explicit file source and requires the existing keyring on disk', async () => {
    const secretRoot = await validSecretRoot();
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot }, new FileKeyProvider());
    try {
      expect(secrets.paf2Keyring.fingerprintKeyId).toBe('fingerprint-current');
    } finally {
      secrets.dispose();
    }
    await unlink(join(secretRoot, 'paf2-keyring.json'));
    await expectInvalid(secretRoot);
  });

  it('unwraps once, clears the returned bytes immediately and releases borrowed keys on dispose', async () => {
    const secretRoot = await validSecretRoot('envelope-only', false);
    const kms = new SyntheticEnvelopeKms();
    const envelope = kms.seal(Buffer.from(JSON.stringify(validKeyring())));
    const secrets = await loadLocalRealTextPilotSecretFiles(
      { secretRoot },
      new KmsEnvelopeKeyProvider(kms.options(envelope)),
    );
    const masters = secrets.paf2Keyring.keys.map(({ masterKey }) => masterKey);
    try {
      expect(isLocalRealTextPilotSecretFiles(secrets)).toBe(true);
      expect(secrets.paf2Keyring.activeKeyId).toBe('enc-current');
      expect(masters.map((key) => Buffer.from(key).toString('base64url'))).toEqual([KEY_A, KEY_B]);
      expect(kms.unwrapCalls).toBe(1);
      expect(kms.lastPlaintext?.every((byte) => byte === 0)).toBe(true);
    } finally {
      secrets.dispose();
    }
    expect(masters.every((key) => key.every((byte) => byte === 0))).toBe(true);
    expect(isLocalRealTextPilotSecretFiles(secrets)).toBe(false);
  });

  it.each([
    {
      name: 'extra plaintext keyring',
      mutate: (root: string) =>
        writeFile(join(root, 'paf2-keyring.json'), JSON.stringify(validKeyring()), { mode: 0o400 }),
    },
    {
      name: 'extra file',
      mutate: (root: string) =>
        writeFile(join(root, 'unexpected'), 'synthetic extra file', { mode: 0o400 }),
    },
    {
      name: 'missing session key',
      mutate: (root: string) => unlink(join(root, 'session-signing-key')),
    },
    {
      name: 'unsafe file mode',
      mutate: (root: string) => chmod(join(root, 'proof-signing-key'), 0o644),
    },
    { name: 'unsafe directory mode', mutate: (root: string) => chmod(root, 0o755) },
  ])('rejects $name with the six-file KMS configuration', async ({ mutate }) => {
    const secretRoot = await validSecretRoot('envelope-layout', false);
    await mutate(secretRoot);
    const kms = new SyntheticEnvelopeKms();
    const envelope = kms.seal(Buffer.from(JSON.stringify(validKeyring())));
    await expect(
      loadLocalRealTextPilotSecretFiles(
        { secretRoot },
        new KmsEnvelopeKeyProvider(kms.options(envelope)),
      ),
    ).rejects.toThrow(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
  });

  type EnvelopeOptions = ReturnType<SyntheticEnvelopeKms['options']>;
  const upstreamErrorMarker = 'injected-sensitive-upstream-detail';
  it.each([
    { name: 'empty envelope', corrupt: () => ({ envelope: new Uint8Array(0) }) },
    {
      name: 'altered ciphertext',
      corrupt: ({ envelope }: EnvelopeOptions) => {
        const altered = Uint8Array.from(envelope);
        altered[altered.length - 1] = altered[altered.length - 1]! ^ 1;
        return { envelope: altered };
      },
    },
    { name: 'wrong wrapping key ID', corrupt: () => ({ wrappingKeyId: 'another-wrapping-key' }) },
    { name: 'wrong purpose', corrupt: () => ({ purpose: 'another-purpose' }) },
    {
      name: 'wrong wrapping key',
      corrupt: ({ envelope }: EnvelopeOptions) => ({
        unwrap: new SyntheticEnvelopeKms().options(envelope).unwrap,
      }),
    },
    {
      name: 'unavailable service',
      corrupt: () => ({
        unwrap: async () => {
          throw new Error(upstreamErrorMarker);
        },
      }),
    },
  ])('rejects $name without exposing the request or the upstream error', async ({ corrupt }) => {
    const secretRoot = await validSecretRoot('envelope-error', false);
    const kms = new SyntheticEnvelopeKms();
    const envelope = kms.seal(Buffer.from(JSON.stringify(validKeyring())));
    const original = kms.options(envelope);
    const options = { ...original, ...corrupt(original) };
    const load = async () =>
      loadLocalRealTextPilotSecretFiles({ secretRoot }, new KmsEnvelopeKeyProvider(options));
    const caught: unknown = await load().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(caught).toBeInstanceOf(LocalRealTextPilotSecretFilesError);
    const rendered = [String(caught), inspect(caught), JSON.stringify(caught)].join('\n');
    expect(caught).not.toHaveProperty('cause');
    expect(rendered).toContain(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
    for (const value of [upstreamErrorMarker, secretRoot, envelope.toString('hex'), KEY_A]) {
      expect(rendered).not.toContain(value);
    }
  });

  it.each([
    { name: 'text instead of bytes', result: () => 'wrong return type' },
    {
      name: 'a transferred byte view',
      result: () => {
        const bytes = Uint8Array.of(1, 2, 3);
        structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
        return bytes;
      },
    },
  ])('reports the standard loader error when a custom source returns $name', async ({ result }) => {
    const secretRoot = await validSecretRoot('invalid-provider-result', false);
    const received: unknown = result();
    await expect(
      loadLocalRealTextPilotSecretFiles(
        { secretRoot },
        { source: 'kms-envelope', loadKeyring: async () => received as Uint8Array },
      ),
    ).rejects.toMatchObject({
      name: 'LocalRealTextPilotSecretFilesError',
      code: LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE,
      message: LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE,
    });
  });

  it.each([
    ['malformed JSON', '{'],
    ['oversized plaintext', JSON.stringify(validKeyring()).padEnd(16_385, ' ')],
    ['unknown active key', JSON.stringify({ ...validKeyring(), activeKeyId: 'absent' })],
    ['unknown fingerprint key', JSON.stringify({ ...validKeyring(), fingerprintKeyId: 'absent' })],
    ...Object.entries({ proof: PROOF_KEY, requestId: REQUEST_ID_KEY, session: SESSION_KEY }).map(
      ([role, key]) =>
        [`cross-purpose key ${role}`, JSON.stringify(validKeyring()).replace(KEY_A, key)] as const,
    ),
  ] as const)('clears unwrapped bytes on rejection of %s', async (_name, keyring) => {
    const secretRoot = await validSecretRoot('envelope-parse', false);
    const kms = new SyntheticEnvelopeKms();
    const options = kms.options(kms.seal(Buffer.from(keyring)));
    await expect(
      loadLocalRealTextPilotSecretFiles({ secretRoot }, new KmsEnvelopeKeyProvider(options)),
    ).rejects.toThrow(LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE);
    expect(kms.lastPlaintext?.every((byte) => byte === 0)).toBe(true);
  });
});

function validKeyring() {
  return {
    activeKeyId: 'enc-current',
    fingerprintKeyId: 'fingerprint-current',
    keys: [
      { keyId: 'enc-current', masterKey: KEY_A },
      { keyId: 'fingerprint-current', masterKey: KEY_B },
    ],
  } as const;
}

async function validSecretRoot(suffix = 'valid', includeKeyringFile = true): Promise<string> {
  const root = await emptySecureRoot(suffix);
  const files = {
    'database-url': DATABASE_URL,
    ...(includeKeyringFile ? { 'paf2-keyring.json': JSON.stringify(validKeyring(), null, 2) } : {}),
    'proof-signing-key': PROOF_KEY,
    'request-id-key': REQUEST_ID_KEY,
    'session-signing-key': SESSION_KEY,
  } as const;
  for (const [basename, content] of Object.entries(files)) {
    await writeFile(join(root, basename), content, { mode: 0o400 });
    await chmod(join(root, basename), 0o400);
  }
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
      '/CN=localhost',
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

async function emptySecureRoot(suffix: string): Promise<string> {
  const createdRoot = await mkdtemp(join(tmpdir(), `pa-pilot-secret-${suffix}-`));
  const root = await realpath(createdRoot);
  roots.push(root);
  await chmod(root, 0o700);
  return root;
}

async function replace(root: string, basename: string, content: string): Promise<void> {
  const path = join(root, basename);
  await chmod(path, 0o600);
  await writeFile(path, content);
  await chmod(path, 0o400);
}

async function expectInvalid(root: string): Promise<void> {
  const before = await lstat(root);
  expect(before.isDirectory() || before.isSymbolicLink()).toBe(true);
  await expect(loadLocalRealTextPilotSecretFiles({ secretRoot: root })).rejects.toMatchObject({
    name: 'LocalRealTextPilotSecretFilesError',
    code: LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE,
    message: LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE,
  });
}
