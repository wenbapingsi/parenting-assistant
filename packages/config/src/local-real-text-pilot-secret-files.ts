import { createPrivateKey, createPublicKey, timingSafeEqual, X509Certificate } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { posix } from 'node:path';
import { TextDecoder } from 'node:util';
import { isUint8Array } from 'node:util/types';
import { FileKeyProvider, type KeyProvider } from './field-key-provider.js';

export const LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE =
  'LOCAL_REAL_TEXT_PILOT_SECRET_FILES_INVALID' as const;

const ERROR_MESSAGE = LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
const BASE64URL_32_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const DATABASE_URL_MAX_BYTES = 2_048;
const KEYRING_MAX_BYTES = 16_384;
const SIGNING_KEY_MAX_BYTES = 128;
const REQUEST_ID_KEY_MAX_BYTES = 128;
const TLS_CERTIFICATE_MAX_BYTES = 131_072;
const TLS_PRIVATE_KEY_MAX_BYTES = 65_536;
const MAX_KEYRING_KEYS = 32;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');

export const LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC = Object.freeze([
  Object.freeze({ basename: 'database-url', maxBytes: DATABASE_URL_MAX_BYTES }),
  Object.freeze({ basename: 'paf2-keyring.json', maxBytes: KEYRING_MAX_BYTES }),
  Object.freeze({ basename: 'proof-signing-key', maxBytes: SIGNING_KEY_MAX_BYTES }),
  Object.freeze({ basename: 'request-id-key', maxBytes: REQUEST_ID_KEY_MAX_BYTES }),
  Object.freeze({ basename: 'session-signing-key', maxBytes: SIGNING_KEY_MAX_BYTES }),
  Object.freeze({ basename: 'tls-certificate.pem', maxBytes: TLS_CERTIFICATE_MAX_BYTES }),
  Object.freeze({ basename: 'tls-private-key.pem', maxBytes: TLS_PRIVATE_KEY_MAX_BYTES }),
] as const);

const SECRET_FILES = LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC;
const NON_KEYRING_FILES = SECRET_FILES.filter((file) => file.basename !== 'paf2-keyring.json');

type SecretBasename = (typeof SECRET_FILES)[number]['basename'];

const SECRET_FILE_STATES = new WeakMap<
  LocalRealTextPilotSecretFiles,
  Readonly<{ active: boolean }>
>();

export class LocalRealTextPilotSecretFilesError extends Error {
  readonly code = LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE;

  constructor() {
    super(ERROR_MESSAGE);
    this.name = 'LocalRealTextPilotSecretFilesError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{ name: string; code: typeof LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return `${this.name}: ${this.code}`;
  }
}

export type LocalRealTextPilotPaf2KeyringEntry = Readonly<{
  readonly keyId: string;
  readonly masterKey: Uint8Array;
}>;

export type LocalRealTextPilotPaf2Keyring = Readonly<{
  readonly activeKeyId: string;
  readonly fingerprintKeyId: string;
  readonly keys: readonly LocalRealTextPilotPaf2KeyringEntry[];
}>;

/**
 * Owns every returned byte buffer. `dispose()` zeroes those buffers and is
 * idempotent; all later getters fail closed. A database URL must be represented
 * as a JavaScript string for `pg`, so a value copied out before disposal cannot
 * be zeroed by JavaScript. The same limitation applies to temporary JSON and
 * base64 strings, and no wrapper can zero a caller-made copy of any returned
 * secret. Callers must avoid logging, serializing, or retaining those values.
 * Every byte getter is a borrowed view owned by this bundle. A composition
 * factory must let reviewed consumers synchronously copy the bytes, then call
 * `dispose()` on both success and construction failure. It must not retain a
 * borrowed view after disposal.
 *
 * The root is an application-owned, same-euid tmpfs-style custody boundary:
 * its mode is exactly 0700 and each fixed regular file is exactly 0400 or 0600.
 * Docker Desktop's fixed source directory remains root-owned 0755 even when
 * its secret files are same-euid/same-egid 0400, so the synthetic HTTPS
 * composition uses a separately reviewed bootstrap into this stricter shape.
 */
export type LocalRealTextPilotSecretFiles = Readonly<{
  readonly databaseUrl: string;
  readonly paf2Keyring: LocalRealTextPilotPaf2Keyring;
  readonly proofSigningKey: Uint8Array;
  readonly requestIdDerivationKey: Uint8Array;
  readonly sessionSigningKey: Uint8Array;
  readonly tlsCertificate: Buffer;
  readonly tlsPrivateKey: Buffer;
  dispose(): void;
}>;

/** Rejects structural lookalikes, forged prototypes, copies, and disposed bundles. */
export function isLocalRealTextPilotSecretFiles(
  value: unknown,
): value is LocalRealTextPilotSecretFiles {
  try {
    if (typeof value !== 'object' || value === null || !Object.isFrozen(value)) return false;
    const state = SECRET_FILE_STATES.get(value as LocalRealTextPilotSecretFiles);
    if (state?.active !== true) return false;
    for (const property of [
      'databaseUrl',
      'paf2Keyring',
      'proofSigningKey',
      'requestIdDerivationKey',
      'sessionSigningKey',
      'tlsCertificate',
      'tlsPrivateKey',
      'dispose',
    ]) {
      if (Object.getOwnPropertyDescriptor(value, property)?.enumerable !== false) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function loadLocalRealTextPilotSecretFiles(
  input: Readonly<{ secretRoot: string }>,
  keyProvider: KeyProvider = new FileKeyProvider(),
): Promise<LocalRealTextPilotSecretFiles> {
  const rawFiles = new Map<SecretBasename, Buffer>();
  let parsed: ParsedSecretFiles | undefined;
  try {
    const secretRoot = exactSecretRoot(input);
    const source = keyProvider.source;
    if (source !== 'file' && source !== 'kms-envelope') invalid();
    const expectedFiles = source === 'file' ? SECRET_FILES : NON_KEYRING_FILES;
    const effectiveUserId = posixEffectiveUserId();
    if ((await realpath(secretRoot)) !== secretRoot) invalid();
    const rootBefore = await lstat(secretRoot, { bigint: true });
    assertSecureRoot(rootBefore, effectiveUserId);
    assertExactSecretDirectory(await readdir(secretRoot), expectedFiles);

    for (const file of expectedFiles) {
      rawFiles.set(
        file.basename,
        await readSecureSecretFile(secretRoot, file.basename, file.maxBytes, effectiveUserId),
      );
    }

    const rootAfter = await lstat(secretRoot, { bigint: true });
    assertSecureRoot(rootAfter, effectiveUserId);
    assertSameIdentity(rootBefore, rootAfter);
    assertExactSecretDirectory(await readdir(secretRoot), expectedFiles);
    if ((await realpath(secretRoot)) !== secretRoot) invalid();

    const rawKeyring: unknown = await keyProvider.loadKeyring(() =>
      requiredRaw(rawFiles, 'paf2-keyring.json'),
    );
    if (!isUint8Array(rawKeyring)) invalid();
    try {
      parsed = parseSecretFiles(rawFiles, rawKeyring);
    } finally {
      // Release provider-owned plaintext before publishing the bundle; sanitize cleanup errors too.
      Uint8Array.prototype.fill.call(rawKeyring, 0);
    }
    return exposeOwnedSecrets(parsed);
  } catch {
    parsed?.clear();
    throw new LocalRealTextPilotSecretFilesError();
  } finally {
    for (const value of rawFiles.values()) value.fill(0);
    rawFiles.clear();
  }
}

function exactSecretRoot(input: unknown): string {
  if (typeof input !== 'object' || input === null) invalid();
  const prototype = Object.getPrototypeOf(input) as unknown;
  if (prototype !== Object.prototype && prototype !== null) invalid();
  const keys = Reflect.ownKeys(input);
  if (keys.length !== 1 || keys[0] !== 'secretRoot') invalid();
  const descriptor = Object.getOwnPropertyDescriptor(input, 'secretRoot');
  if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) invalid();
  const value: unknown = descriptor.value;
  if (typeof value !== 'string' || value.includes('\0') || !posix.isAbsolute(value)) invalid();
  if (value !== posix.normalize(value) || (value.length > 1 && value.endsWith('/'))) invalid();
  return value;
}

function posixEffectiveUserId(): number {
  if (
    process.platform === 'win32' ||
    typeof process.getuid !== 'function' ||
    typeof process.geteuid !== 'function' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0
  ) {
    invalid();
  }
  const realUserId = process.getuid();
  const effectiveUserId = process.geteuid();
  if (
    !Number.isSafeInteger(realUserId) ||
    !Number.isSafeInteger(effectiveUserId) ||
    realUserId !== effectiveUserId
  ) {
    invalid();
  }
  return effectiveUserId;
}

function assertSecureRoot(stats: BigIntStats, effectiveUserId: number): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(effectiveUserId) ||
    (stats.mode & 0o7777n) !== 0o700n
  ) {
    invalid();
  }
}

function assertExactSecretDirectory(
  entries: readonly string[],
  expectedFiles: readonly (typeof SECRET_FILES)[number][],
): void {
  if (entries.length !== expectedFiles.length) invalid();
  const actual = new Set(entries);
  for (const { basename } of expectedFiles) {
    if (!actual.has(basename)) invalid();
  }
}

function assertSecureFile(stats: BigIntStats, effectiveUserId: number, maxBytes: number): void {
  const permissions = stats.mode & 0o7777n;
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(effectiveUserId) ||
    (permissions !== 0o400n && permissions !== 0o600n) ||
    stats.size < 1n ||
    stats.size > BigInt(maxBytes)
  ) {
    invalid();
  }
}

function assertSameIdentity(left: BigIntStats, right: BigIntStats): void {
  if (left.dev !== right.dev || left.ino !== right.ino) invalid();
}

function assertStableFile(left: BigIntStats, right: BigIntStats): void {
  assertSameIdentity(left, right);
  if (
    left.size !== right.size ||
    left.mode !== right.mode ||
    left.uid !== right.uid ||
    left.nlink !== right.nlink ||
    left.mtimeNs !== right.mtimeNs ||
    left.ctimeNs !== right.ctimeNs
  ) {
    invalid();
  }
}

async function readSecureSecretFile(
  secretRoot: string,
  basename: SecretBasename,
  maxBytes: number,
  effectiveUserId: number,
): Promise<Buffer> {
  const filePath = posix.join(secretRoot, basename);
  const linkStats = await lstat(filePath, { bigint: true });
  assertSecureFile(linkStats, effectiveUserId, maxBytes);

  const handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  const scratch = Buffer.alloc(maxBytes + 1);
  let result: Buffer | undefined;
  let failed = false;
  let failure: unknown;
  try {
    const before = await handle.stat({ bigint: true });
    assertSecureFile(before, effectiveUserId, maxBytes);
    assertSameIdentity(linkStats, before);

    let offset = 0;
    while (offset < scratch.byteLength) {
      const { bytesRead } = await handle.read(scratch, offset, scratch.byteLength - offset, null);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }

    const after = await handle.stat({ bigint: true });
    assertSecureFile(after, effectiveUserId, maxBytes);
    assertStableFile(before, after);
    if (offset < 1 || offset > maxBytes || BigInt(offset) !== after.size) invalid();
    result = Buffer.from(scratch.subarray(0, offset));
    if (result.includes(0)) {
      result.fill(0);
      invalid();
    }
  } catch (error) {
    failed = true;
    failure = error;
  }
  scratch.fill(0);
  try {
    await handle.close();
  } catch (error) {
    failed = true;
    failure = error;
    result?.fill(0);
  }
  if (failed) throw failure;
  if (result === undefined) invalid();
  return result;
}

type ParsedKeyring = Readonly<{
  activeKeyId: string;
  fingerprintKeyId: string;
  keys: readonly Readonly<{ keyId: string; masterKey: Uint8Array }>[];
}>;

type ParsedSecretFiles = {
  databaseUrl: string;
  readonly keyring: ParsedKeyring;
  readonly proofSigningKey: Uint8Array;
  readonly requestIdDerivationKey: Uint8Array;
  readonly sessionSigningKey: Uint8Array;
  readonly tlsCertificate: Buffer;
  readonly tlsPrivateKey: Buffer;
  clear(): void;
};

function parseSecretFiles(
  files: ReadonlyMap<SecretBasename, Buffer>,
  rawKeyring: Uint8Array,
): ParsedSecretFiles {
  let keyring: ParsedKeyring | undefined;
  let proofSigningKey: Uint8Array | undefined;
  let requestIdDerivationKey: Uint8Array | undefined;
  let sessionSigningKey: Uint8Array | undefined;
  let tlsCertificate: Buffer | undefined;
  let tlsPrivateKey: Buffer | undefined;
  try {
    let databaseUrl = parseDatabaseUrl(requiredRaw(files, 'database-url'));
    keyring = parsePaf2Keyring(rawKeyring);
    proofSigningKey = parseSigningKey(requiredRaw(files, 'proof-signing-key'));
    requestIdDerivationKey = parseSigningKey(requiredRaw(files, 'request-id-key'));
    sessionSigningKey = parseSigningKey(requiredRaw(files, 'session-signing-key'));
    assertDistinctBytes(proofSigningKey, sessionSigningKey);
    assertDistinctBytes(requestIdDerivationKey, proofSigningKey);
    assertDistinctBytes(requestIdDerivationKey, sessionSigningKey);
    for (const entry of keyring.keys) {
      assertDistinctBytes(proofSigningKey, entry.masterKey);
      assertDistinctBytes(requestIdDerivationKey, entry.masterKey);
      assertDistinctBytes(sessionSigningKey, entry.masterKey);
    }
    ({ certificate: tlsCertificate, privateKey: tlsPrivateKey } = parseTlsPair(
      requiredRaw(files, 'tls-certificate.pem'),
      requiredRaw(files, 'tls-private-key.pem'),
    ));
    const parsed: ParsedSecretFiles = {
      databaseUrl,
      keyring,
      proofSigningKey,
      requestIdDerivationKey,
      sessionSigningKey,
      tlsCertificate,
      tlsPrivateKey,
      clear(): void {
        // JavaScript strings cannot be overwritten in place. Disconnect the
        // disposed wrapper from the credential-bearing DSN so it no longer
        // keeps that string reachable for the wrapper's lifetime.
        parsed.databaseUrl = '';
        for (const entry of keyring?.keys ?? []) entry.masterKey.fill(0);
        proofSigningKey?.fill(0);
        requestIdDerivationKey?.fill(0);
        sessionSigningKey?.fill(0);
        tlsCertificate?.fill(0);
        tlsPrivateKey?.fill(0);
      },
    };
    // The returned state now owns the only intentional wrapper reference.
    databaseUrl = '';
    return parsed;
  } catch (error) {
    for (const entry of keyring?.keys ?? []) entry.masterKey.fill(0);
    proofSigningKey?.fill(0);
    requestIdDerivationKey?.fill(0);
    sessionSigningKey?.fill(0);
    tlsCertificate?.fill(0);
    tlsPrivateKey?.fill(0);
    throw error;
  }
}

function requiredRaw(files: ReadonlyMap<SecretBasename, Buffer>, basename: SecretBasename): Buffer {
  const value = files.get(basename);
  if (value === undefined) invalid();
  return value;
}

function decodeUtf8(value: Uint8Array): string {
  try {
    return UTF8.decode(value);
  } catch {
    invalid();
  }
}

function parseDatabaseUrl(raw: Buffer): string {
  const value = decodeUtf8(raw);
  if (
    value.length < 1 ||
    value.trim() !== value ||
    hasAsciiControlCharacters(value) ||
    Buffer.byteLength(value, 'utf8') > DATABASE_URL_MAX_BYTES
  ) {
    invalid();
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    invalid();
  }
  if (
    parsed.protocol !== 'postgresql:' ||
    parsed.username.length < 1 ||
    parsed.password.length < 1 ||
    parsed.hostname.length < 1 ||
    parsed.port.length < 1 ||
    parsed.pathname.length < 2 ||
    !/^\/[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/u.test(parsed.pathname) ||
    (value.includes('?') && parsed.search !== '?sslmode=verify-full') ||
    value.includes('#') ||
    parsed.hash.length > 0 ||
    parsed.href !== value
  ) {
    invalid();
  }
  let decodedUsername: string;
  let decodedPassword: string;
  try {
    decodedUsername = decodeURIComponent(parsed.username);
    decodedPassword = decodeURIComponent(parsed.password);
  } catch {
    invalid();
  }
  if (
    decodedUsername.length < 1 ||
    decodedPassword.length < 1 ||
    hasAsciiControlCharacters(decodedUsername) ||
    hasAsciiControlCharacters(decodedPassword)
  ) {
    invalid();
  }
  const port = Number(parsed.port);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) invalid();
  return value;
}

function hasAsciiControlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || codePoint === 127);
  });
}

export function parsePaf2Keyring(raw: Uint8Array): ParsedKeyring {
  if (raw.byteLength === 0 || raw.byteLength > KEYRING_MAX_BYTES) invalid();
  const source = decodeUtf8(raw);
  assertJsonHasNoDuplicateKeys(source);
  let decoded: unknown;
  try {
    decoded = JSON.parse(source) as unknown;
  } catch {
    invalid();
  }
  const object = strictRecord(decoded, ['activeKeyId', 'fingerprintKeyId', 'keys']);
  requireKeys(object, ['activeKeyId', 'fingerprintKeyId', 'keys']);
  const activeKeyId = parseKeyId(object['activeKeyId']);
  const fingerprintKeyId = parseKeyId(object['fingerprintKeyId']);
  const rawKeys = object['keys'];
  if (!Array.isArray(rawKeys) || rawKeys.length < 1 || rawKeys.length > MAX_KEYRING_KEYS) invalid();

  const entries: Array<{ keyId: string; masterKey: Uint8Array }> = [];
  try {
    for (const rawEntry of rawKeys) {
      const entry = strictRecord(rawEntry, ['keyId', 'masterKey']);
      requireKeys(entry, ['keyId', 'masterKey']);
      const keyId = parseKeyId(entry['keyId']);
      const masterKey = decodeCanonicalKey(entry['masterKey']);
      if (entries.some((existing) => existing.keyId === keyId)) {
        masterKey.fill(0);
        invalid();
      }
      for (const existing of entries) {
        if (
          masterKey.byteLength === existing.masterKey.byteLength &&
          timingSafeEqual(masterKey, existing.masterKey)
        ) {
          masterKey.fill(0);
          invalid();
        }
      }
      entries.push({ keyId, masterKey });
    }
    const ids = new Set(entries.map(({ keyId }) => keyId));
    for (const referenced of [activeKeyId, fingerprintKeyId]) {
      if (referenced !== undefined && !ids.has(referenced)) invalid();
    }
    return Object.freeze({
      activeKeyId,
      fingerprintKeyId,
      keys: Object.freeze(entries.map((entry) => Object.freeze(entry))),
    });
  } catch (error) {
    for (const entry of entries) entry.masterKey.fill(0);
    throw error;
  }
}

function strictRecord(value: unknown, allowedKeys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid();
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) invalid();
  const keys = Reflect.ownKeys(value);
  if (keys.some((key) => typeof key !== 'string' || !allowedKeys.includes(key))) invalid();
  return value as Record<string, unknown>;
}

function requireKeys(value: Record<string, unknown>, required: readonly string[]): void {
  if (required.some((key) => !Object.hasOwn(value, key))) invalid();
}

function parseKeyId(value: unknown): string {
  if (typeof value !== 'string' || !KEY_ID_PATTERN.test(value)) invalid();
  return value;
}

function parseSigningKey(raw: Buffer): Uint8Array {
  return decodeCanonicalKey(decodeUtf8(raw));
}

function decodeCanonicalKey(value: unknown): Uint8Array {
  if (typeof value !== 'string' || !BASE64URL_32_PATTERN.test(value)) invalid();
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.byteLength !== 32 || decoded.toString('base64url') !== value) {
    decoded.fill(0);
    invalid();
  }
  try {
    return Uint8Array.from(decoded);
  } finally {
    decoded.fill(0);
  }
}

function assertDistinctBytes(left: Uint8Array, right: Uint8Array): void {
  if (left.byteLength === right.byteLength && timingSafeEqual(left, right)) invalid();
}

function parseTlsPair(
  certificateRaw: Buffer,
  privateKeyRaw: Buffer,
): Readonly<{ certificate: Buffer; privateKey: Buffer }> {
  const certificateText = decodeUtf8(certificateRaw);
  const privateKeyText = decodeUtf8(privateKeyRaw);
  if (
    !/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\r?\n?$/u.test(
      certificateText,
    ) ||
    !isPrivateKeyPem(privateKeyText)
  ) {
    invalid();
  }

  let certificatePublicKey: Buffer | undefined;
  let privatePublicKey: Buffer | undefined;
  try {
    const certificate = new X509Certificate(certificateRaw);
    const privateKey = createPrivateKey(privateKeyRaw);
    certificatePublicKey = certificate.publicKey.export({ format: 'der', type: 'spki' });
    privatePublicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
    if (
      certificatePublicKey.byteLength !== privatePublicKey.byteLength ||
      !timingSafeEqual(certificatePublicKey, privatePublicKey)
    ) {
      invalid();
    }
    return Object.freeze({
      certificate: Buffer.from(certificateRaw),
      privateKey: Buffer.from(privateKeyRaw),
    });
  } catch {
    return invalid();
  } finally {
    certificatePublicKey?.fill(0);
    privatePublicKey?.fill(0);
  }
}

function isPrivateKeyPem(value: string): boolean {
  const header = /^-----BEGIN (PRIVATE KEY|RSA PRIVATE KEY|EC PRIVATE KEY)-----\r?\n/u.exec(value);
  const label = header?.[1];
  if (header === null || label === undefined) return false;
  const footer = `-----END ${label}-----`;
  const withoutFinalNewline = value.endsWith('\r\n')
    ? value.slice(0, -2)
    : value.endsWith('\n')
      ? value.slice(0, -1)
      : value;
  if (!withoutFinalNewline.endsWith(footer)) return false;
  const body = withoutFinalNewline.slice(header[0].length, -footer.length);
  return body.length > 0 && /^[A-Za-z0-9+/=\r\n]+$/u.test(body);
}

function exposeOwnedSecrets(parsed: ParsedSecretFiles): LocalRealTextPilotSecretFiles {
  let disposed = false;
  const active = (): void => {
    if (disposed) invalid();
  };
  const entries = Object.freeze(
    parsed.keyring.keys.map((entry) => {
      const exposed = {} as LocalRealTextPilotPaf2KeyringEntry;
      Object.defineProperties(exposed, {
        keyId: {
          configurable: false,
          enumerable: false,
          get(): string {
            active();
            return entry.keyId;
          },
        },
        masterKey: {
          configurable: false,
          enumerable: false,
          get(): Uint8Array {
            active();
            return entry.masterKey;
          },
        },
      });
      defineRedactedSerialization(exposed, 'LocalRealTextPilotPaf2KeyringEntry');
      return Object.freeze(exposed);
    }),
  );
  const keyring = {} as LocalRealTextPilotPaf2Keyring;
  Object.defineProperties(keyring, {
    activeKeyId: {
      configurable: false,
      enumerable: false,
      get(): string {
        active();
        return parsed.keyring.activeKeyId;
      },
    },
    fingerprintKeyId: {
      configurable: false,
      enumerable: false,
      get(): string {
        active();
        return parsed.keyring.fingerprintKeyId;
      },
    },
    keys: {
      configurable: false,
      enumerable: false,
      get(): readonly LocalRealTextPilotPaf2KeyringEntry[] {
        active();
        return entries;
      },
    },
  });
  defineRedactedSerialization(keyring, 'LocalRealTextPilotPaf2Keyring');
  Object.freeze(keyring);

  const result = {} as LocalRealTextPilotSecretFiles;
  Object.defineProperties(result, {
    databaseUrl: {
      configurable: false,
      enumerable: false,
      get(): string {
        active();
        return parsed.databaseUrl;
      },
    },
    paf2Keyring: {
      configurable: false,
      enumerable: false,
      get(): LocalRealTextPilotPaf2Keyring {
        active();
        return keyring;
      },
    },
    proofSigningKey: {
      configurable: false,
      enumerable: false,
      get(): Uint8Array {
        active();
        return parsed.proofSigningKey;
      },
    },
    requestIdDerivationKey: {
      configurable: false,
      enumerable: false,
      get(): Uint8Array {
        active();
        return parsed.requestIdDerivationKey;
      },
    },
    sessionSigningKey: {
      configurable: false,
      enumerable: false,
      get(): Uint8Array {
        active();
        return parsed.sessionSigningKey;
      },
    },
    tlsCertificate: {
      configurable: false,
      enumerable: false,
      get(): Buffer {
        active();
        return parsed.tlsCertificate;
      },
    },
    tlsPrivateKey: {
      configurable: false,
      enumerable: false,
      get(): Buffer {
        active();
        return parsed.tlsPrivateKey;
      },
    },
    dispose: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: (): void => {
        if (disposed) return;
        parsed.clear();
        disposed = true;
        SECRET_FILE_STATES.set(result, Object.freeze({ active: false }));
      },
    },
  });
  defineRedactedSerialization(result, 'LocalRealTextPilotSecretFiles');
  Object.freeze(result);
  SECRET_FILE_STATES.set(result, Object.freeze({ active: true }));
  return result;
}

function defineRedactedSerialization(target: object, type: string): void {
  const rendered = `[${type} redacted]`;
  Object.defineProperties(target, {
    toJSON: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: (): Readonly<{ type: string; redacted: true }> =>
        Object.freeze({ type, redacted: true }),
    },
    [INSPECT_CUSTOM]: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: (): string => rendered,
    },
  });
}

function assertJsonHasNoDuplicateKeys(source: string): void {
  let index = 0;
  const whitespace = (): void => {
    while (/\s/u.test(source[index] ?? '')) index += 1;
  };
  const jsonString = (): string => {
    if (source[index] !== '"') invalid();
    const start = index;
    index += 1;
    let escaped = false;
    while (index < source.length) {
      const character = source[index];
      if (character === undefined) invalid();
      if (!escaped && character === '"') {
        index += 1;
        try {
          return JSON.parse(source.slice(start, index)) as string;
        } catch {
          invalid();
        }
      }
      if (!escaped && character === '\\') escaped = true;
      else escaped = false;
      index += 1;
    }
    invalid();
  };
  const value = (): void => {
    whitespace();
    const character = source[index];
    if (character === '{') {
      index += 1;
      whitespace();
      const names = new Set<string>();
      if (source[index] === '}') {
        index += 1;
        return;
      }
      while (true) {
        whitespace();
        const name = jsonString();
        if (names.has(name)) invalid();
        names.add(name);
        whitespace();
        if (source[index] !== ':') invalid();
        index += 1;
        value();
        whitespace();
        if (source[index] === '}') {
          index += 1;
          return;
        }
        if (source[index] !== ',') invalid();
        index += 1;
      }
    }
    if (character === '[') {
      index += 1;
      whitespace();
      if (source[index] === ']') {
        index += 1;
        return;
      }
      while (true) {
        value();
        whitespace();
        if (source[index] === ']') {
          index += 1;
          return;
        }
        if (source[index] !== ',') invalid();
        index += 1;
      }
    }
    if (character === '"') {
      jsonString();
      return;
    }
    const remainder = source.slice(index);
    const token = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u.exec(
      remainder,
    )?.[0];
    if (token === undefined) invalid();
    index += token.length;
  };
  value();
  whitespace();
  if (index !== source.length) invalid();
}

function invalid(): never {
  throw new LocalRealTextPilotSecretFilesError();
}
