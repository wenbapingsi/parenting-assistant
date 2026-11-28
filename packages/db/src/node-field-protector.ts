import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

import {
  FieldProtectionIntegrityError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';

const PAF1_ENVELOPE_MAGIC = Buffer.from('PAF1', 'ascii');
const PAF2_ENVELOPE_MAGIC = Buffer.from('PAF2', 'ascii');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MASTER_KEY_BYTES = 32;
const MAX_PLAINTEXT_BYTES = 1024 * 1024;
const MAX_KEYRING_ENTRIES = 32;
// Existing protected-body ports reserve at most 64 bytes beyond plaintext.
// PAF2 uses 33 fixed bytes plus the key ID, so 31 keeps that boundary intact.
const MAX_KEY_ID_BYTES = 31;
const KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
const HKDF_SALT = Buffer.from('parenting-assistant.field-protection.v1', 'utf8');

export class InvalidFieldProtectionKeyError extends Error {
  readonly code = 'FIELD_PROTECTION_KEY_INVALID';

  constructor() {
    super('Field protection key configuration is invalid');
    this.name = 'InvalidFieldProtectionKeyError';
  }
}

/**
 * Node crypto implementation for the P1 single-key deployment boundary. Its
 * availability does not by itself approve a production deployment or key policy.
 *
 * Ciphertext uses AES-256-GCM with a fresh 96-bit nonce. HKDF separates the
 * encryption and deterministic HMAC keys. GCM additional authenticated data
 * binds ciphertext to its purpose and supplied immutable record coordinates.
 * The `PAF1` envelope is versioned so future key-ring migration can reject or
 * route old material.
 */
export class NodeAes256GcmFieldProtector implements FieldProtector {
  readonly #encryptionKey: Buffer;
  readonly #fingerprintKey: Buffer;

  constructor(masterKey: Uint8Array) {
    if (masterKey.byteLength !== MASTER_KEY_BYTES) {
      throw new InvalidFieldProtectionKeyError();
    }
    const key = Buffer.from(masterKey);
    this.#encryptionKey = deriveKey(key, 'aes-256-gcm');
    this.#fingerprintKey = deriveKey(key, 'hmac-sha256');
    key.fill(0);
  }

  async protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    const input = Buffer.from(plaintext, 'utf8');
    if (input.byteLength > MAX_PLAINTEXT_BYTES) {
      input.fill(0);
      throw new FieldProtectionIntegrityError();
    }
    const nonce = randomBytes(NONCE_BYTES);
    try {
      const cipher = createCipheriv('aes-256-gcm', this.#encryptionKey, nonce, {
        authTagLength: TAG_BYTES,
      });
      cipher.setAAD(contextAad(context));
      const encrypted = Buffer.concat([cipher.update(input), cipher.final()]);
      const tag = cipher.getAuthTag();
      return new Uint8Array(Buffer.concat([PAF1_ENVELOPE_MAGIC, nonce, tag, encrypted]));
    } catch (error) {
      if (error instanceof FieldProtectionIntegrityError) throw error;
      throw new FieldProtectionIntegrityError();
    } finally {
      input.fill(0);
    }
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    const envelope = Buffer.from(ciphertext);
    return revealPaf1(envelope, context, this.#encryptionKey);
  }

  async keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    return keyedFingerprint(plaintext, purpose, this.#fingerprintKey);
  }
}

export type NodeFieldProtectionKeyringEntry = Readonly<{
  keyId: string;
  masterKey: Uint8Array;
}>;

export type NodeFieldProtectionKeyringOptions = Readonly<{
  /** Key used for every new PAF2 envelope. */
  activeKeyId: string;
  /**
   * The one key used for deterministic fingerprints. Changing this identifier
   * requires a separately reviewed database rewrite; no legacy-key lookup occurs.
   */
  fingerprintKeyId: string;
  /** The sole key allowed to decrypt key-id-less PAF1 envelopes. */
  paf1DecryptionKeyId?: string;
  keys: readonly NodeFieldProtectionKeyringEntry[];
}>;

export type Base64UrlFieldProtectionKeyringEntry = Readonly<{
  keyId: string;
  masterKey: string;
}>;

export type Base64UrlFieldProtectionKeyringOptions = Readonly<{
  activeKeyId: string;
  fingerprintKeyId: string;
  paf1DecryptionKeyId?: string;
  keys: readonly Base64UrlFieldProtectionKeyringEntry[];
}>;

type DerivedKeyMaterial = Readonly<{
  encryptionKey: Buffer;
  fingerprintKey: Buffer;
}>;

/**
 * Versioned AES-256-GCM keyring for explicit encryption-key rotation.
 *
 * New ciphertext uses PAF2 and carries a canonical, authenticated key ID. PAF2
 * decryption resolves exactly that ID. PAF1 can use only the explicitly selected
 * legacy key because its envelope has no key ID. Neither path tries every key.
 * Fingerprints likewise use exactly `fingerprintKeyId`; rotating that role is a
 * database migration, not a decryption fallback.
 */
export class NodeAes256GcmKeyringFieldProtector implements FieldProtector {
  readonly #brand = true;
  readonly #activeKeyId: string;
  readonly #fingerprintKeyId: string;
  readonly #paf1DecryptionKeyId: string | undefined;
  readonly #keys: ReadonlyMap<string, DerivedKeyMaterial>;
  #disposed = false;

  constructor(options: NodeFieldProtectionKeyringOptions) {
    const parsed = parseKeyringOptions(options);
    this.#activeKeyId = parsed.activeKeyId;
    this.#fingerprintKeyId = parsed.fingerprintKeyId;
    this.#paf1DecryptionKeyId = parsed.paf1DecryptionKeyId;
    this.#keys = parsed.keys;
    Object.freeze(this);
  }

  get activeKeyId(): string {
    return this.#activeKeyId;
  }

  get fingerprintKeyId(): string {
    return this.#fingerprintKeyId;
  }

  get paf1DecryptionKeyId(): string | undefined {
    return this.#paf1DecryptionKeyId;
  }

  async protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    this.#assertActive();
    const active = this.#keys.get(this.activeKeyId);
    if (active === undefined) throw new InvalidFieldProtectionKeyError();
    const input = Buffer.from(plaintext, 'utf8');
    if (input.byteLength > MAX_PLAINTEXT_BYTES) {
      input.fill(0);
      throw new FieldProtectionIntegrityError();
    }
    const keyIdBytes = Buffer.from(this.activeKeyId, 'ascii');
    const header = Buffer.concat([
      PAF2_ENVELOPE_MAGIC,
      Buffer.from([keyIdBytes.byteLength]),
      keyIdBytes,
    ]);
    const nonce = randomBytes(NONCE_BYTES);
    try {
      const cipher = createCipheriv('aes-256-gcm', active.encryptionKey, nonce, {
        authTagLength: TAG_BYTES,
      });
      // Authenticate the raw serialized header, not a reconstructed key ID. This
      // makes header substitution fail even if an unsafe deployment somehow
      // reused master material under two identifiers.
      cipher.setAAD(paf2Aad(header, context));
      const encrypted = Buffer.concat([cipher.update(input), cipher.final()]);
      const tag = cipher.getAuthTag();
      return new Uint8Array(Buffer.concat([header, nonce, tag, encrypted]));
    } catch (error) {
      if (error instanceof FieldProtectionIntegrityError) throw error;
      throw new FieldProtectionIntegrityError();
    } finally {
      input.fill(0);
    }
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    this.#assertActive();
    const envelope = Buffer.from(ciphertext);
    if (hasEnvelopeMagic(envelope, PAF2_ENVELOPE_MAGIC)) {
      return this.#revealPaf2(envelope, context);
    }
    if (hasEnvelopeMagic(envelope, PAF1_ENVELOPE_MAGIC)) {
      const legacyKeyId = this.paf1DecryptionKeyId;
      const legacy = legacyKeyId === undefined ? undefined : this.#keys.get(legacyKeyId);
      if (legacy === undefined) throw new FieldProtectionIntegrityError();
      return revealPaf1(envelope, context, legacy.encryptionKey);
    }
    throw new FieldProtectionIntegrityError();
  }

  async keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    this.#assertActive();
    const material = this.#keys.get(this.fingerprintKeyId);
    if (material === undefined) throw new InvalidFieldProtectionKeyError();
    return keyedFingerprint(plaintext, purpose, material.fingerprintKey);
  }

  /** Clears every derived key copy owned by this keyring. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const material of this.#keys.values()) {
      material.encryptionKey.fill(0);
      material.fingerprintKey.fill(0);
    }
  }

  /** Rejects structural lookalikes, forged prototypes, subclasses and disposed keyrings. */
  static isRuntimeInstance(value: unknown): value is NodeAes256GcmKeyringFieldProtector {
    try {
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.getPrototypeOf(value) === NodeAes256GcmKeyringFieldProtector.prototype &&
        #brand in value &&
        value.#brand === true &&
        value.#disposed === false &&
        Object.isFrozen(value)
      );
    } catch {
      return false;
    }
  }

  #assertActive(): void {
    if (this.#disposed) throw new InvalidFieldProtectionKeyError();
  }

  #revealPaf2(envelope: Buffer, context: FieldProtectionContext): string {
    const parsed = parsePaf2Envelope(envelope);
    const material = this.#keys.get(parsed.keyId);
    if (material === undefined) throw new FieldProtectionIntegrityError();
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        material.encryptionKey,
        envelope.subarray(parsed.nonceStart, parsed.tagStart),
        { authTagLength: TAG_BYTES },
      );
      decipher.setAAD(paf2Aad(envelope.subarray(0, parsed.nonceStart), context));
      decipher.setAuthTag(envelope.subarray(parsed.tagStart, parsed.contentStart));
      return decodePlaintext(
        Buffer.concat([decipher.update(envelope.subarray(parsed.contentStart)), decipher.final()]),
      );
    } catch {
      throw new FieldProtectionIntegrityError();
    }
  }
}

/** Accepts exactly one unpadded 32-byte base64url key. */
export function fieldProtectorFromBase64Url(value: string): NodeAes256GcmFieldProtector {
  const decoded = decodeBase64UrlMasterKey(value);
  try {
    return new NodeAes256GcmFieldProtector(decoded);
  } finally {
    decoded.fill(0);
  }
}

/** Builds a strict keyring from canonical, unpadded 32-byte base64url keys. */
export function fieldProtectorKeyringFromBase64Url(
  options: Base64UrlFieldProtectionKeyringOptions,
): NodeAes256GcmKeyringFieldProtector {
  const candidate = strictRecord(options, [
    'activeKeyId',
    'fingerprintKeyId',
    'paf1DecryptionKeyId',
    'keys',
  ]);
  requireOwn(candidate, 'activeKeyId');
  requireOwn(candidate, 'fingerprintKeyId');
  requireOwn(candidate, 'keys');
  const rawKeys = strictKeyArray(candidate['keys']);
  const decoded: Array<{ keyId: string; masterKey: Buffer }> = [];
  try {
    for (const rawEntry of rawKeys) {
      const entry = strictRecord(rawEntry, ['keyId', 'masterKey']);
      requireOwn(entry, 'keyId');
      requireOwn(entry, 'masterKey');
      decoded.push({
        keyId: validKeyId(entry['keyId']),
        masterKey: decodeBase64UrlMasterKey(entry['masterKey']),
      });
    }
    const paf1DecryptionKeyId = Object.hasOwn(candidate, 'paf1DecryptionKeyId')
      ? validKeyId(candidate['paf1DecryptionKeyId'])
      : undefined;
    return new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: validKeyId(candidate['activeKeyId']),
      fingerprintKeyId: validKeyId(candidate['fingerprintKeyId']),
      ...(paf1DecryptionKeyId === undefined ? {} : { paf1DecryptionKeyId }),
      keys: decoded,
    });
  } finally {
    for (const entry of decoded) entry.masterKey.fill(0);
  }
}

function parseKeyringOptions(options: NodeFieldProtectionKeyringOptions): Readonly<{
  activeKeyId: string;
  fingerprintKeyId: string;
  paf1DecryptionKeyId: string | undefined;
  keys: ReadonlyMap<string, DerivedKeyMaterial>;
}> {
  const candidate = strictRecord(options, [
    'activeKeyId',
    'fingerprintKeyId',
    'paf1DecryptionKeyId',
    'keys',
  ]);
  requireOwn(candidate, 'activeKeyId');
  requireOwn(candidate, 'fingerprintKeyId');
  requireOwn(candidate, 'keys');
  const activeKeyId = validKeyId(candidate['activeKeyId']);
  const fingerprintKeyId = validKeyId(candidate['fingerprintKeyId']);
  const paf1DecryptionKeyId = Object.hasOwn(candidate, 'paf1DecryptionKeyId')
    ? validKeyId(candidate['paf1DecryptionKeyId'])
    : undefined;
  const rawKeys = strictKeyArray(candidate['keys']);

  const masters: Array<{ keyId: string; masterKey: Buffer }> = [];
  const derived: Array<{ keyId: string; material: DerivedKeyMaterial }> = [];
  let transferred = false;
  try {
    for (const rawEntry of rawKeys) {
      const entry = strictRecord(rawEntry, ['keyId', 'masterKey']);
      requireOwn(entry, 'keyId');
      requireOwn(entry, 'masterKey');
      const keyId = validKeyId(entry['keyId']);
      const rawMasterKey = entry['masterKey'];
      if (!(rawMasterKey instanceof Uint8Array) || rawMasterKey.byteLength !== MASTER_KEY_BYTES) {
        throw new InvalidFieldProtectionKeyError();
      }
      if (masters.some((existing) => existing.keyId === keyId)) {
        throw new InvalidFieldProtectionKeyError();
      }
      masters.push({ keyId, masterKey: Buffer.from(rawMasterKey) });
    }

    for (let left = 0; left < masters.length; left += 1) {
      for (let right = left + 1; right < masters.length; right += 1) {
        const leftKey = masters[left]?.masterKey;
        const rightKey = masters[right]?.masterKey;
        if (leftKey !== undefined && rightKey !== undefined && timingSafeEqual(leftKey, rightKey)) {
          throw new InvalidFieldProtectionKeyError();
        }
      }
    }

    const keyIds = new Set(masters.map((entry) => entry.keyId));
    for (const referenced of [activeKeyId, fingerprintKeyId, paf1DecryptionKeyId]) {
      if (referenced !== undefined && !keyIds.has(referenced)) {
        throw new InvalidFieldProtectionKeyError();
      }
    }

    for (const entry of masters) {
      let encryptionKey: Buffer | undefined;
      let fingerprintKey: Buffer | undefined;
      try {
        encryptionKey = deriveKey(entry.masterKey, 'aes-256-gcm');
        fingerprintKey = deriveKey(entry.masterKey, 'hmac-sha256');
        derived.push({
          keyId: entry.keyId,
          material: Object.freeze({ encryptionKey, fingerprintKey }),
        });
      } catch {
        encryptionKey?.fill(0);
        fingerprintKey?.fill(0);
        throw new InvalidFieldProtectionKeyError();
      }
    }
    const keys = new Map(derived.map(({ keyId, material }) => [keyId, material]));
    transferred = true;
    return {
      activeKeyId,
      fingerprintKeyId,
      paf1DecryptionKeyId,
      keys,
    };
  } finally {
    for (const entry of masters) entry.masterKey.fill(0);
    if (!transferred) {
      for (const { material } of derived) {
        material.encryptionKey.fill(0);
        material.fingerprintKey.fill(0);
      }
    }
  }
}

/** Structural check for opaque ciphertext stores. Authentication happens on reveal. */
export function isPaf2Envelope(envelope: Buffer): boolean {
  if (!hasEnvelopeMagic(envelope, PAF2_ENVELOPE_MAGIC)) return false;
  try {
    parsePaf2Envelope(envelope);
    return true;
  } catch {
    return false;
  }
}

function parsePaf2Envelope(envelope: Buffer): Readonly<{
  keyId: string;
  nonceStart: number;
  tagStart: number;
  contentStart: number;
}> {
  const keyIdLengthIndex = PAF2_ENVELOPE_MAGIC.byteLength;
  const keyIdLength = envelope[keyIdLengthIndex];
  if (keyIdLength === undefined || keyIdLength < 1 || keyIdLength > MAX_KEY_ID_BYTES) {
    throw new FieldProtectionIntegrityError();
  }
  const keyIdStart = keyIdLengthIndex + 1;
  const nonceStart = keyIdStart + keyIdLength;
  const tagStart = nonceStart + NONCE_BYTES;
  const contentStart = tagStart + TAG_BYTES;
  if (envelope.byteLength < contentStart) throw new FieldProtectionIntegrityError();
  const keyIdBytes = envelope.subarray(keyIdStart, nonceStart);
  const keyId = keyIdBytes.toString('ascii');
  if (
    !KEY_ID_PATTERN.test(keyId) ||
    keyIdBytes.byteLength !== Buffer.byteLength(keyId, 'ascii') ||
    !Buffer.from(keyId, 'ascii').equals(keyIdBytes)
  ) {
    throw new FieldProtectionIntegrityError();
  }
  return { keyId, nonceStart, tagStart, contentStart };
}

function revealPaf1(
  envelope: Buffer,
  context: FieldProtectionContext,
  encryptionKey: Buffer,
): string {
  const minimumLength = PAF1_ENVELOPE_MAGIC.byteLength + NONCE_BYTES + TAG_BYTES;
  if (envelope.byteLength < minimumLength || !hasEnvelopeMagic(envelope, PAF1_ENVELOPE_MAGIC)) {
    throw new FieldProtectionIntegrityError();
  }
  const nonceStart = PAF1_ENVELOPE_MAGIC.byteLength;
  const tagStart = nonceStart + NONCE_BYTES;
  const contentStart = tagStart + TAG_BYTES;
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      encryptionKey,
      envelope.subarray(nonceStart, tagStart),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(contextAad(context));
    decipher.setAuthTag(envelope.subarray(tagStart, contentStart));
    return decodePlaintext(
      Buffer.concat([decipher.update(envelope.subarray(contentStart)), decipher.final()]),
    );
  } catch {
    throw new FieldProtectionIntegrityError();
  }
}

function decodePlaintext(plaintext: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
  } finally {
    plaintext.fill(0);
  }
}

function keyedFingerprint(plaintext: string, purpose: string, fingerprintKey: Buffer): string {
  const normalizedPurpose = validPurpose(purpose);
  return createHmac('sha256', fingerprintKey)
    .update(normalizedPurpose, 'utf8')
    .update('\0', 'utf8')
    .update(plaintext, 'utf8')
    .digest('hex');
}

function paf2Aad(header: Buffer, context: FieldProtectionContext): Buffer {
  return Buffer.concat([header, contextAad(context)]);
}

function hasEnvelopeMagic(envelope: Buffer, magic: Buffer): boolean {
  return (
    envelope.byteLength >= magic.byteLength && envelope.subarray(0, magic.byteLength).equals(magic)
  );
}

function decodeBase64UrlMasterKey(value: unknown): Buffer {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(value)) {
    throw new InvalidFieldProtectionKeyError();
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.byteLength !== MASTER_KEY_BYTES || decoded.toString('base64url') !== value) {
    decoded.fill(0);
    throw new InvalidFieldProtectionKeyError();
  }
  return decoded;
}

function validKeyId(value: unknown): string {
  if (typeof value !== 'string' || !KEY_ID_PATTERN.test(value)) {
    throw new InvalidFieldProtectionKeyError();
  }
  return value;
}

function strictRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Readonly<Record<string, unknown>> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new InvalidFieldProtectionKeyError();
  }
  const record = value as Readonly<Record<string, unknown>>;
  const allowed = new Set(allowedKeys);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) {
      throw new InvalidFieldProtectionKeyError();
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      throw new InvalidFieldProtectionKeyError();
    }
  }
  return record;
}

function requireOwn(record: Readonly<Record<string, unknown>>, key: string): void {
  if (!Object.hasOwn(record, key)) throw new InvalidFieldProtectionKeyError();
}

function strictKeyArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_KEYRING_ENTRIES) {
    throw new InvalidFieldProtectionKeyError();
  }
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !/^(?:0|[1-9][0-9]*)$/u.test(key)) {
      throw new InvalidFieldProtectionKeyError();
    }
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index < 0 || index >= value.length) {
      throw new InvalidFieldProtectionKeyError();
    }
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) throw new InvalidFieldProtectionKeyError();
  }
  return value;
}

function deriveKey(masterKey: Buffer, purpose: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', masterKey, HKDF_SALT, Buffer.from(purpose, 'utf8'), MASTER_KEY_BYTES),
  );
}

function contextAad(context: FieldProtectionContext): Buffer {
  const purpose = validPurpose(context.purpose);
  const relatedRecordIds = validRelatedRecordIds(context.relatedRecordIds);
  for (const value of [
    context.householdId,
    context.memberId,
    context.channel,
    context.recordId,
    context.fieldName,
    ...relatedRecordIds,
  ]) {
    if (value !== undefined && (value.length < 1 || value.length > 256 || hasControl(value))) {
      throw new FieldProtectionIntegrityError();
    }
  }
  return Buffer.from(
    JSON.stringify([
      purpose,
      context.householdId ?? null,
      context.memberId ?? null,
      context.channel ?? null,
      context.recordId ?? null,
      context.fieldName ?? null,
      context.relatedRecordIds ?? null,
    ]),
    'utf8',
  );
}

function validRelatedRecordIds(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new FieldProtectionIntegrityError();
  const candidates: readonly unknown[] = value;
  if (candidates.length > 16 || candidates.some((candidate) => typeof candidate !== 'string')) {
    throw new FieldProtectionIntegrityError();
  }
  return candidates as readonly string[];
}

function validPurpose(purpose: string): string {
  if (purpose.length < 1 || purpose.length > 128 || hasControl(purpose)) {
    throw new FieldProtectionIntegrityError();
  }
  return purpose;
}

function hasControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0);
    if (code !== undefined && (code <= 0x1f || code === 0x7f)) return true;
  }
  return false;
}
