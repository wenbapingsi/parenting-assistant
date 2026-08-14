import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

import {
  FieldProtectionIntegrityError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';

const ENVELOPE_MAGIC = Buffer.from('PAF1', 'ascii');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MASTER_KEY_BYTES = 32;
const MAX_PLAINTEXT_BYTES = 1024 * 1024;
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
      return new Uint8Array(Buffer.concat([ENVELOPE_MAGIC, nonce, tag, encrypted]));
    } catch (error) {
      if (error instanceof FieldProtectionIntegrityError) throw error;
      throw new FieldProtectionIntegrityError();
    } finally {
      input.fill(0);
    }
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    const envelope = Buffer.from(ciphertext);
    const minimumLength = ENVELOPE_MAGIC.byteLength + NONCE_BYTES + TAG_BYTES;
    if (
      envelope.byteLength < minimumLength ||
      !envelope.subarray(0, ENVELOPE_MAGIC.byteLength).equals(ENVELOPE_MAGIC)
    ) {
      throw new FieldProtectionIntegrityError();
    }
    const nonceStart = ENVELOPE_MAGIC.byteLength;
    const tagStart = nonceStart + NONCE_BYTES;
    const contentStart = tagStart + TAG_BYTES;
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.#encryptionKey,
        envelope.subarray(nonceStart, tagStart),
        { authTagLength: TAG_BYTES },
      );
      decipher.setAAD(contextAad(context));
      decipher.setAuthTag(envelope.subarray(tagStart, contentStart));
      const plaintext = Buffer.concat([
        decipher.update(envelope.subarray(contentStart)),
        decipher.final(),
      ]);
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
      } finally {
        plaintext.fill(0);
      }
    } catch {
      throw new FieldProtectionIntegrityError();
    }
  }

  async keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    const normalizedPurpose = validPurpose(purpose);
    return createHmac('sha256', this.#fingerprintKey)
      .update(normalizedPurpose, 'utf8')
      .update('\0', 'utf8')
      .update(plaintext, 'utf8')
      .digest('hex');
  }
}

/** Accepts exactly one unpadded 32-byte base64url key. */
export function fieldProtectorFromBase64Url(value: string): NodeAes256GcmFieldProtector {
  if (!/^[A-Za-z0-9_-]{43}$/u.test(value)) {
    throw new InvalidFieldProtectionKeyError();
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.byteLength !== MASTER_KEY_BYTES || decoded.toString('base64url') !== value) {
    decoded.fill(0);
    throw new InvalidFieldProtectionKeyError();
  }
  try {
    return new NodeAes256GcmFieldProtector(decoded);
  } finally {
    decoded.fill(0);
  }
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
