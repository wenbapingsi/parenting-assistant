import { createHmac, type Hmac } from 'node:crypto';

import type { LocalPilotPrincipal } from './session-codec.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const BASE64URL_32_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const DERIVATION_VERSION = 1;

export const LOCAL_PILOT_REQUEST_ID_PURPOSE = 'local-pilot-request-id:v1' as const;
export const LOCAL_PILOT_REQUEST_ID_KEY_BYTES = 32 as const;

const PURPOSE_BYTES = Buffer.from(LOCAL_PILOT_REQUEST_ID_PURPOSE, 'ascii');
const VERSION_BYTES = Buffer.from([DERIVATION_VERSION]);

export interface LocalPilotRequestIdDeriver {
  readonly purpose: typeof LOCAL_PILOT_REQUEST_ID_PURPOSE;
  derive(principal: LocalPilotPrincipal, idempotencyKey: string): Promise<string>;
  dispose(): void;
}

export type HmacLocalPilotRequestIdDeriverOptions = Readonly<{
  /**
   * A dedicated 32-byte secret. The composition root must obtain it from the
   * reviewed request-ID secret slot; it must not reuse a session or field key.
   * This class copies the bytes and never reads an environment or filesystem.
   */
  derivationKey: Uint8Array;
}>;

/**
 * Code-owned, principal-bound idempotency coordinate derivation.
 *
 * The HMAC preimage is a canonical sequence of tagged, uint32-length-prefixed
 * frames: purpose, version, household UUID bytes, member UUID bytes, and the
 * decoded 32-byte client key. The first 128 HMAC bits become a UUID whose
 * version and variant bits are fixed to UUIDv7.
 *
 * The UUID timestamp field is deliberately stable opaque PRF output. It is not
 * an event timestamp and MUST NOT be used for chronology, expiry, or ordering.
 */
export class HmacLocalPilotRequestIdDeriver implements LocalPilotRequestIdDeriver {
  readonly #key: Buffer;
  #disposed = false;

  constructor(options: HmacLocalPilotRequestIdDeriverOptions) {
    const candidate = exactPlainDataRecord(options, ['derivationKey']);
    if (!Object.hasOwn(candidate, 'derivationKey')) {
      throw new TypeError('Local pilot request ID deriver options are invalid');
    }
    const derivationKey = candidate['derivationKey'];
    if (
      !(derivationKey instanceof Uint8Array) ||
      derivationKey.byteLength !== LOCAL_PILOT_REQUEST_ID_KEY_BYTES
    ) {
      throw new TypeError('Local pilot request ID derivation key is invalid');
    }
    this.#key = Buffer.from(derivationKey);
    Object.freeze(this);
  }

  get purpose(): typeof LOCAL_PILOT_REQUEST_ID_PURPOSE {
    return LOCAL_PILOT_REQUEST_ID_PURPOSE;
  }

  async derive(principalInput: LocalPilotPrincipal, idempotencyKey: string): Promise<string> {
    this.#assertActive();
    const principal = validPrincipal(principalInput);
    const householdBytes = canonicalUuidBytes(principal.householdId);
    const memberBytes = canonicalUuidBytes(principal.memberId);
    const idempotencyBytes = canonicalIdempotencyBytes(idempotencyKey);
    let digest: Buffer | undefined;
    let coordinate: Buffer | undefined;
    try {
      const hmac = createHmac('sha256', this.#key);
      updateFrame(hmac, 1, PURPOSE_BYTES);
      updateFrame(hmac, 2, VERSION_BYTES);
      updateFrame(hmac, 3, householdBytes);
      updateFrame(hmac, 4, memberBytes);
      updateFrame(hmac, 5, idempotencyBytes);
      digest = hmac.digest();
      coordinate = Buffer.from(digest.subarray(0, 16));

      const versionByte = coordinate[6];
      const variantByte = coordinate[8];
      if (versionByte === undefined || variantByte === undefined) {
        throw new Error('Local pilot request ID derivation is unavailable');
      }
      coordinate[6] = (versionByte & 0x0f) | 0x70;
      coordinate[8] = (variantByte & 0x3f) | 0x80;
      return formatUuid(coordinate);
    } finally {
      householdBytes.fill(0);
      memberBytes.fill(0);
      idempotencyBytes.fill(0);
      digest?.fill(0);
      coordinate?.fill(0);
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#key.fill(0);
  }

  /** Rejects structural lookalikes and forged prototypes at composition time. */
  static isRuntimeInstance(value: unknown): value is HmacLocalPilotRequestIdDeriver {
    try {
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.getPrototypeOf(value) === HmacLocalPilotRequestIdDeriver.prototype &&
        #key in value &&
        #disposed in value &&
        value.#disposed === false &&
        Object.isFrozen(value)
      );
    } catch {
      return false;
    }
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('Local pilot request ID deriver is closed');
  }
}

function updateFrame(hmac: Hmac, tag: number, value: Uint8Array): void {
  const header = Buffer.alloc(5);
  try {
    header[0] = tag;
    header.writeUInt32BE(value.byteLength, 1);
    hmac.update(header);
    hmac.update(value);
  } finally {
    header.fill(0);
  }
}

function validPrincipal(value: LocalPilotPrincipal): LocalPilotPrincipal {
  const candidate = exactPlainDataRecord(value, ['householdId', 'memberId']);
  const householdId = candidate['householdId'];
  const memberId = candidate['memberId'];
  if (
    !Object.hasOwn(candidate, 'householdId') ||
    !Object.hasOwn(candidate, 'memberId') ||
    typeof householdId !== 'string' ||
    typeof memberId !== 'string' ||
    !UUID_V7_PATTERN.test(householdId) ||
    !UUID_V7_PATTERN.test(memberId)
  ) {
    throw new TypeError('Local pilot request ID principal is invalid');
  }
  return Object.freeze({ householdId, memberId });
}

function canonicalUuidBytes(value: string): Buffer {
  const bytes = Buffer.from(value.replaceAll('-', ''), 'hex');
  if (bytes.byteLength !== 16) {
    bytes.fill(0);
    throw new TypeError('Local pilot request ID principal is invalid');
  }
  return bytes;
}

function canonicalIdempotencyBytes(value: string): Buffer {
  if (typeof value !== 'string' || !BASE64URL_32_PATTERN.test(value)) {
    throw new TypeError('Local pilot idempotency key is invalid');
  }
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.byteLength !== 32 || bytes.toString('base64url') !== value) {
    bytes.fill(0);
    throw new TypeError('Local pilot idempotency key is invalid');
  }
  return bytes;
}

function formatUuid(bytes: Uint8Array): string {
  const hex = Buffer.from(bytes).toString('hex');
  const value =
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-` +
    `${hex.slice(16, 20)}-${hex.slice(20)}`;
  if (!UUID_V7_PATTERN.test(value)) {
    throw new Error('Local pilot request ID derivation is unavailable');
  }
  return value;
}

function exactPlainDataRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Local pilot request ID input is invalid');
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.some(
      (key) =>
        typeof key !== 'string' || !allowedKeys.includes(key) || !hasOwnDataProperty(value, key),
    )
  ) {
    throw new TypeError('Local pilot request ID input is invalid');
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}
