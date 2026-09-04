import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TextDecoder } from 'node:util';

const SESSION_TOKEN_PREFIX = 'pa1';
const SESSION_SIGNATURE_PURPOSE = 'local-pilot-session:v1';
const SESSION_TTL_MAX_MS = 15 * 60 * 1_000;
const SESSION_TTL_DEFAULT_MS = 10 * 60 * 1_000;
const BASE64URL_16_PATTERN = /^[A-Za-z0-9_-]{22}$/u;
const BASE64URL_32_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

export type LocalPilotPrincipal = Readonly<{
  householdId: string;
  memberId: string;
}>;

export type LocalPilotIssuedSession = Readonly<{
  sessionToken: string;
  csrfToken: string;
  expiresAt: string;
}>;

export type LocalPilotAuthenticatedSession = Readonly<{
  principal: LocalPilotPrincipal;
  sessionId: string;
  csrfDigest: string;
  expiresAt: string;
}>;

export interface LocalPilotSessionCodec {
  issue(principal: LocalPilotPrincipal): LocalPilotIssuedSession;
  rotate(session: LocalPilotAuthenticatedSession): LocalPilotIssuedSession;
  authenticate(sessionToken: string): LocalPilotAuthenticatedSession | undefined;
  matchesCsrf(session: LocalPilotAuthenticatedSession, csrfToken: string): boolean;
  dispose?(): void;
}

export type HmacLocalPilotSessionCodecOptions = Readonly<{
  signingKey: Uint8Array;
  audience: string;
  ttlMs?: number;
  now?: () => Date;
  entropy?: (bytes: number) => Uint8Array;
}>;

type SessionClaims = readonly [
  version: 1,
  audience: string,
  sessionId: string,
  householdId: string,
  memberId: string,
  csrfDigest: string,
  issuedAtMs: number,
  expiresAtMs: number,
];

/**
 * Short, audience-bound local session codec. It authenticates session claims;
 * durable one-time proof consumption remains a separate mandatory boundary.
 */
export class HmacLocalPilotSessionCodec implements LocalPilotSessionCodec {
  readonly #brand = true;
  readonly #key: Buffer;
  readonly #audience: string;
  readonly #ttlMs: number;
  readonly #now: () => Date;
  readonly #entropy: (bytes: number) => Uint8Array;
  #disposed = false;

  constructor(options: HmacLocalPilotSessionCodecOptions) {
    const candidate = exactPlainDataRecord(options, [
      'signingKey',
      'audience',
      'ttlMs',
      'now',
      'entropy',
    ]);
    if (!Object.hasOwn(candidate, 'signingKey') || !Object.hasOwn(candidate, 'audience')) {
      throw new TypeError('Local pilot session codec options are invalid');
    }
    const signingKey = candidate['signingKey'];
    const audience = candidate['audience'];
    const ttlMs = candidate['ttlMs'];
    const now = candidate['now'];
    const entropy = candidate['entropy'];
    if (!(signingKey instanceof Uint8Array) || signingKey.byteLength !== 32) {
      throw new TypeError('Local pilot session signing key is invalid');
    }
    if (typeof audience !== 'string') {
      throw new TypeError('Local pilot session audience is invalid');
    }
    if (ttlMs !== undefined && typeof ttlMs !== 'number') {
      throw new TypeError('Local pilot session TTL is invalid');
    }
    if (now !== undefined && typeof now !== 'function') {
      throw new TypeError('Local pilot session clock is invalid');
    }
    if (entropy !== undefined && typeof entropy !== 'function') {
      throw new TypeError('Local pilot session entropy is invalid');
    }
    this.#audience = validAudience(audience);
    this.#ttlMs = validTtl(ttlMs ?? SESSION_TTL_DEFAULT_MS);
    this.#now = (now as (() => Date) | undefined) ?? (() => new Date());
    this.#entropy =
      (entropy as ((bytes: number) => Uint8Array) | undefined) ?? ((bytes) => randomBytes(bytes));
    this.#key = Buffer.from(signingKey);
    Object.freeze(this);
  }

  issue(principalInput: LocalPilotPrincipal): LocalPilotIssuedSession {
    this.#assertActive();
    const principal = validPrincipal(principalInput);
    const issuedAtMs = validNow(this.#now());
    return this.#issue(principal, issuedAtMs, issuedAtMs + this.#ttlMs);
  }

  /**
   * Replaces the browser-held session ID and CSRF secret without extending the
   * proof-authorized session lifetime. The old stateless token remains bounded
   * by the same original expiry.
   */
  rotate(sessionInput: LocalPilotAuthenticatedSession): LocalPilotIssuedSession {
    this.#assertActive();
    const session = validAuthenticatedSession(sessionInput);
    const issuedAtMs = validNow(this.#now());
    const expiresAtMs = Date.parse(session.expiresAt);
    if (
      !Number.isSafeInteger(expiresAtMs) ||
      expiresAtMs <= issuedAtMs ||
      expiresAtMs - issuedAtMs > SESSION_TTL_MAX_MS
    ) {
      throw new Error('Local pilot authenticated session is invalid');
    }
    return this.#issue(session.principal, issuedAtMs, expiresAtMs);
  }

  #issue(
    principal: LocalPilotPrincipal,
    issuedAtMs: number,
    expiresAtMs: number,
  ): LocalPilotIssuedSession {
    const sessionId = canonicalEntropy(this.#entropy(16), 16);
    const csrfToken = canonicalEntropy(this.#entropy(32), 32);
    const csrfDigest = sha256Base64Url(csrfToken);
    const claims: SessionClaims = Object.freeze([
      1,
      this.#audience,
      sessionId,
      principal.householdId,
      principal.memberId,
      csrfDigest,
      issuedAtMs,
      expiresAtMs,
    ]);
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const signature = this.#sign(payload);
    return Object.freeze({
      sessionToken: `${SESSION_TOKEN_PREFIX}.${payload}.${signature}`,
      csrfToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
  }

  authenticate(sessionToken: string): LocalPilotAuthenticatedSession | undefined {
    this.#assertActive();
    if (
      typeof sessionToken !== 'string' ||
      sessionToken.length < 100 ||
      sessionToken.length > 768
    ) {
      return undefined;
    }
    const parts = sessionToken.split('.');
    const prefix = parts[0];
    const payload = parts[1];
    const suppliedSignature = parts[2];
    if (
      parts.length !== 3 ||
      prefix !== SESSION_TOKEN_PREFIX ||
      payload === undefined ||
      suppliedSignature === undefined ||
      !BASE64URL_32_PATTERN.test(suppliedSignature)
    ) {
      return undefined;
    }
    const expectedSignature = this.#sign(payload);
    if (!constantTimeBase64UrlEqual(suppliedSignature, expectedSignature)) return undefined;

    const claims = decodeClaims(payload);
    if (claims === undefined || claims[1] !== this.#audience) return undefined;
    const nowMs = validNow(this.#now());
    if (
      claims[6] > nowMs ||
      claims[7] <= nowMs ||
      claims[7] - claims[6] < 1 ||
      claims[7] - claims[6] > SESSION_TTL_MAX_MS
    ) {
      return undefined;
    }
    return Object.freeze({
      principal: Object.freeze({ householdId: claims[3], memberId: claims[4] }),
      sessionId: claims[2],
      csrfDigest: claims[5],
      expiresAt: new Date(claims[7]).toISOString(),
    });
  }

  matchesCsrf(session: LocalPilotAuthenticatedSession, csrfToken: string): boolean {
    this.#assertActive();
    if (!BASE64URL_32_PATTERN.test(csrfToken)) return false;
    return constantTimeBase64UrlEqual(sha256Base64Url(csrfToken), session.csrfDigest);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#key.fill(0);
  }

  /** Rejects structural lookalikes and forged prototypes at composition time. */
  static isRuntimeInstance(value: unknown): value is HmacLocalPilotSessionCodec {
    try {
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.getPrototypeOf(value) === HmacLocalPilotSessionCodec.prototype &&
        #brand in value &&
        value.#brand === true &&
        #disposed in value &&
        value.#disposed === false &&
        Object.isFrozen(value)
      );
    } catch {
      return false;
    }
  }

  #sign(payload: string): string {
    return createHmac('sha256', this.#key)
      .update(SESSION_SIGNATURE_PURPOSE, 'utf8')
      .update(Buffer.from([0]))
      .update(payload, 'ascii')
      .digest('base64url');
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('Local pilot session codec is closed');
  }
}

function decodeClaims(payload: string): SessionClaims | undefined {
  let bytes: Buffer | undefined;
  try {
    if (!/^[A-Za-z0-9_-]+$/u.test(payload)) return undefined;
    bytes = Buffer.from(payload, 'base64url');
    if (bytes.toString('base64url') !== payload) return undefined;
    const source = UTF8.decode(bytes);
    const decoded = JSON.parse(source) as unknown;
    if (!Array.isArray(decoded) || decoded.length !== 8 || JSON.stringify(decoded) !== source) {
      return undefined;
    }
    const values = decoded as unknown[];
    const [version, audience, sessionId, householdId, memberId, csrfDigest, issuedAt, expiresAt] =
      values;
    if (
      version !== 1 ||
      typeof audience !== 'string' ||
      !isAudience(audience) ||
      typeof sessionId !== 'string' ||
      !BASE64URL_16_PATTERN.test(sessionId) ||
      typeof householdId !== 'string' ||
      !UUID_V7_PATTERN.test(householdId) ||
      typeof memberId !== 'string' ||
      !UUID_V7_PATTERN.test(memberId) ||
      typeof csrfDigest !== 'string' ||
      !BASE64URL_32_PATTERN.test(csrfDigest) ||
      !Number.isSafeInteger(issuedAt) ||
      !Number.isSafeInteger(expiresAt)
    ) {
      return undefined;
    }
    return decoded as unknown as SessionClaims;
  } catch {
    return undefined;
  } finally {
    bytes?.fill(0);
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
    throw new TypeError('Local pilot principal is invalid');
  }
  return Object.freeze({ householdId, memberId });
}

function validAuthenticatedSession(
  value: LocalPilotAuthenticatedSession,
): LocalPilotAuthenticatedSession {
  const candidate = exactPlainDataRecord(value, [
    'principal',
    'sessionId',
    'csrfDigest',
    'expiresAt',
  ]);
  const principal = validPrincipal(candidate['principal'] as LocalPilotPrincipal);
  const sessionId = candidate['sessionId'];
  const csrfDigest = candidate['csrfDigest'];
  const expiresAt = candidate['expiresAt'];
  if (
    !Object.hasOwn(candidate, 'principal') ||
    !Object.hasOwn(candidate, 'sessionId') ||
    !Object.hasOwn(candidate, 'csrfDigest') ||
    !Object.hasOwn(candidate, 'expiresAt') ||
    typeof sessionId !== 'string' ||
    !BASE64URL_16_PATTERN.test(sessionId) ||
    typeof csrfDigest !== 'string' ||
    !BASE64URL_32_PATTERN.test(csrfDigest) ||
    typeof expiresAt !== 'string' ||
    !isCanonicalIsoInstant(expiresAt)
  ) {
    throw new TypeError('Local pilot authenticated session is invalid');
  }
  return Object.freeze({ principal, sessionId, csrfDigest, expiresAt });
}

function isCanonicalIsoInstant(value: string): boolean {
  const milliseconds = Date.parse(value);
  return Number.isSafeInteger(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function validAudience(value: string): string {
  if (!isAudience(value)) throw new TypeError('Local pilot session audience is invalid');
  return value;
}

function isAudience(value: string): boolean {
  if (typeof value !== 'string' || !/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value)) {
    return false;
  }
  const port = Number(value.slice(value.lastIndexOf(':') + 1));
  return Number.isSafeInteger(port) && port <= 65_535;
}

function validTtl(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1_000 || value > SESSION_TTL_MAX_MS) {
    throw new TypeError('Local pilot session TTL is invalid');
  }
  return value;
}

function validNow(value: Date): number {
  const milliseconds = value.valueOf();
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) {
    throw new Error('Local pilot session clock is invalid');
  }
  return milliseconds;
}

function canonicalEntropy(value: Uint8Array, expectedBytes: number): string {
  if (!(value instanceof Uint8Array) || value.byteLength !== expectedBytes) {
    throw new Error('Local pilot session entropy is unavailable');
  }
  const copy = Buffer.from(value);
  try {
    return copy.toString('base64url');
  } finally {
    copy.fill(0);
    value.fill(0);
  }
}

function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value, 'ascii').digest('base64url');
}

function constantTimeBase64UrlEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'ascii');
  const rightBytes = Buffer.from(right, 'ascii');
  try {
    return leftBytes.byteLength === rightBytes.byteLength && timingSafeEqual(leftBytes, rightBytes);
  } finally {
    leftBytes.fill(0);
    rightBytes.fill(0);
  }
}

function exactPlainDataRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Local pilot session input is invalid');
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
    throw new TypeError('Local pilot session input is invalid');
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}
