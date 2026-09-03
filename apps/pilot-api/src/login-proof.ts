import { createHmac, randomBytes, timingSafeEqual, type Hmac } from 'node:crypto';
import { TextDecoder } from 'node:util';

import {
  LOCAL_PILOT_LOGIN_PROOF_ISSUANCE_CLOCK_SKEW_MS,
  LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
  issueLocalPilotLoginProof,
  LocalPilotRuntimeDatabaseBundle,
  type LocalPilotDatabaseCoordinates,
  type LocalPilotLoginProofRecord,
  type MigrationConnectionProvider,
} from '@parenting-assistant/db';

import type { LocalPilotPrincipal } from './session-codec.js';

const TOKEN_PREFIX = 'palp1';
const TOKEN_VERSION = 1;
const MAX_PROOF_LIFETIME_MS = 15 * 60 * 1_000;
const DEFAULT_PROOF_LIFETIME_MS = 10 * 60 * 1_000;
const MAX_MEMBER_VERSION = 2_147_483_647;
const BASE64URL_32_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/u;
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const LOOPBACK_AUDIENCE_PATTERN = /^https:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const SIGNATURE_SUBKEY_PURPOSE = Buffer.from('local-pilot-login-proof-signature-key:v1', 'ascii');
const FINGERPRINT_SUBKEY_PURPOSE = Buffer.from(
  'local-pilot-login-proof-jti-fingerprint-key:v1',
  'ascii',
);
const SIGNATURE_PURPOSE = Buffer.from('local-pilot-login-proof-signature:v1', 'ascii');
const FINGERPRINT_PURPOSE = Buffer.from('local-pilot-login-proof-jti-fingerprint:v1', 'ascii');
const TOKEN_PREFIX_BYTES = Buffer.from(TOKEN_PREFIX, 'ascii');
const TOKEN_VERSION_BYTES = Buffer.from([TOKEN_VERSION]);
const KEY_DERIVATION_PURPOSE = Buffer.from('local-pilot-login-proof-key-derivation:v1', 'ascii');

export const LOCAL_PILOT_LOGIN_PROOF_KEY_BYTES = 32 as const;
export const LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE = 'durable_atomic_one_time' as const;

export type LocalPilotLoginProofConsumptionInput = Readonly<{
  proof: string;
  purpose: typeof LOCAL_PILOT_LOGIN_PROOF_PURPOSE;
  audience: string;
}>;

export type HmacLocalPilotLoginProofCodecOptions = Readonly<{
  /** Dedicated proof key; the caller retains and must clear its source copy. */
  signingKey: Uint8Array;
  ttlMs?: number;
  notBeforeDelayMs?: number;
  now?: () => Date;
  entropy?: (bytes: number) => Uint8Array;
}>;

export type RegisteredLocalPilotLoginProofInput = Readonly<{
  codec: HmacLocalPilotLoginProofCodec;
  provider: MigrationConnectionProvider;
  coordinates: LocalPilotDatabaseCoordinates;
  principal: LocalPilotPrincipal;
  memberVersion: number;
  audience: string;
}>;

export type RegisteredLocalPilotLoginProof = Readonly<{
  proof: string;
  expiresAt: string;
}>;

export type DbBackedLocalPilotProofConsumerOptions = Readonly<{
  codec: HmacLocalPilotLoginProofCodec;
  runtimeDatabase: LocalPilotRuntimeDatabaseBundle;
}>;

export class LocalPilotLoginProofCodecError extends Error {
  readonly code = 'LOCAL_PILOT_LOGIN_PROOF_CODEC_FAILED';

  constructor() {
    super('Local pilot login proof codec failed');
    this.name = 'LocalPilotLoginProofCodecError';
  }
}

export class LocalPilotProofConsumerError extends Error {
  readonly code = 'LOCAL_PILOT_PROOF_CONSUMER_FAILED';

  constructor() {
    super('Local pilot proof consumer failed');
    this.name = 'LocalPilotProofConsumerError';
  }
}

type CodecState = {
  readonly signatureKey: Buffer;
  readonly fingerprintKey: Buffer;
  readonly ttlMs: number;
  readonly notBeforeDelayMs: number;
  readonly now: () => Date;
  readonly entropy: (bytes: number) => Uint8Array;
  owner: object | undefined;
  disposed: boolean;
};

type ProofClaims = readonly [
  version: 1,
  audience: string,
  purpose: typeof LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
  householdId: string,
  memberId: string,
  memberVersion: number,
  jti: string,
  issuedAtMs: number,
  notBeforeMs: number,
  expiresAtMs: number,
];

type PreparedProof = Readonly<{
  proof: string;
  record: LocalPilotLoginProofRecord;
}>;

const CODEC_STATES = new WeakMap<HmacLocalPilotLoginProofCodec, CodecState>();

/**
 * Canonical symmetric proof codec for the uncomposed local pilot.
 *
 * One supplied 32-byte proof secret is copied and expanded into distinct
 * signature and JTI-fingerprint subkeys. This module never loads a secret from
 * an environment or filesystem. Cryptographic validity is not authorization:
 * the DB-backed consumer must also redeem the exact durable record once.
 */
export class HmacLocalPilotLoginProofCodec {
  readonly #brand = true;

  constructor(options: HmacLocalPilotLoginProofCodecOptions) {
    try {
      const candidate = exactPlainDataRecord(options, [
        'signingKey',
        'ttlMs',
        'notBeforeDelayMs',
        'now',
        'entropy',
      ]);
      if (!Object.hasOwn(candidate, 'signingKey')) throw new LocalPilotLoginProofCodecError();
      const signingKey = candidate['signingKey'];
      const ttlMs = candidate['ttlMs'];
      const notBeforeDelayMs = candidate['notBeforeDelayMs'];
      const now = candidate['now'];
      const entropy = candidate['entropy'];
      if (
        !(signingKey instanceof Uint8Array) ||
        signingKey.byteLength !== LOCAL_PILOT_LOGIN_PROOF_KEY_BYTES ||
        (ttlMs !== undefined && typeof ttlMs !== 'number') ||
        (notBeforeDelayMs !== undefined && typeof notBeforeDelayMs !== 'number') ||
        (now !== undefined && typeof now !== 'function') ||
        (entropy !== undefined && typeof entropy !== 'function')
      ) {
        throw new LocalPilotLoginProofCodecError();
      }
      const normalizedTtl = validTtl(ttlMs ?? DEFAULT_PROOF_LIFETIME_MS);
      const normalizedDelay = validNotBeforeDelay(notBeforeDelayMs ?? 0, normalizedTtl);
      const masterCopy = Buffer.from(signingKey);
      let signatureKey: Buffer | undefined;
      let fingerprintKey: Buffer | undefined;
      try {
        signatureKey = deriveSubkey(masterCopy, SIGNATURE_SUBKEY_PURPOSE);
        fingerprintKey = deriveSubkey(masterCopy, FINGERPRINT_SUBKEY_PURPOSE);
      } catch {
        signatureKey?.fill(0);
        fingerprintKey?.fill(0);
        throw new LocalPilotLoginProofCodecError();
      } finally {
        masterCopy.fill(0);
      }
      if (signatureKey === undefined || fingerprintKey === undefined) {
        signatureKey?.fill(0);
        fingerprintKey?.fill(0);
        throw new LocalPilotLoginProofCodecError();
      }
      CODEC_STATES.set(this, {
        signatureKey,
        fingerprintKey,
        ttlMs: normalizedTtl,
        notBeforeDelayMs: normalizedDelay,
        now: (now as (() => Date) | undefined) ?? (() => new Date()),
        entropy:
          (entropy as ((bytes: number) => Uint8Array) | undefined) ??
          ((bytes) => cryptoEntropy(bytes)),
        owner: undefined,
        disposed: false,
      });
      Object.freeze(this);
    } catch (error) {
      if (error instanceof LocalPilotLoginProofCodecError) throw error;
      throw new LocalPilotLoginProofCodecError();
    }
  }

  verify(input: LocalPilotLoginProofConsumptionInput): LocalPilotLoginProofRecord | undefined {
    const state = activeCodecState(this);
    return verifyProof(state, input);
  }

  dispose(): void {
    const state = CODEC_STATES.get(this);
    if (state === undefined || state.disposed) return;
    if (state.owner !== undefined) throw new LocalPilotLoginProofCodecError();
    disposeCodecState(state);
  }

  static isRuntimeInstance(value: unknown): value is HmacLocalPilotLoginProofCodec {
    try {
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.getPrototypeOf(value) === HmacLocalPilotLoginProofCodec.prototype &&
        #brand in value &&
        value.#brand === true &&
        CODEC_STATES.get(value)?.disposed === false &&
        CODEC_STATES.get(value)?.owner === undefined &&
        Object.isFrozen(value)
      );
    } catch {
      return false;
    }
  }
}

/**
 * Offline-only issuance boundary. The bearer is kept module-local until the
 * direct issuer role has registered its exact public claim record. A false DB
 * result returns no bearer; this helper performs no file, CLI, UI, or delivery
 * operation.
 */
export async function issueRegisteredLocalPilotLoginProof(
  input: RegisteredLocalPilotLoginProofInput,
  signal?: AbortSignal,
): Promise<RegisteredLocalPilotLoginProof | undefined> {
  try {
    validSignal(signal);
    signal?.throwIfAborted();
    const candidate = exactPlainDataRecord(input, [
      'codec',
      'provider',
      'coordinates',
      'principal',
      'memberVersion',
      'audience',
    ]);
    const codec = candidate['codec'];
    const provider = candidate['provider'];
    const coordinates = candidate['coordinates'];
    if (
      !Object.hasOwn(candidate, 'codec') ||
      !Object.hasOwn(candidate, 'provider') ||
      !Object.hasOwn(candidate, 'coordinates') ||
      !Object.hasOwn(candidate, 'principal') ||
      !Object.hasOwn(candidate, 'memberVersion') ||
      !Object.hasOwn(candidate, 'audience') ||
      !HmacLocalPilotLoginProofCodec.isRuntimeInstance(codec) ||
      !isConnectionProvider(provider)
    ) {
      throw new LocalPilotLoginProofCodecError();
    }
    return await withIssuanceCodec(
      codec,
      async (codecState): Promise<RegisteredLocalPilotLoginProof | undefined> => {
        const prepared = prepareProof(
          codecState,
          candidate['principal'] as LocalPilotPrincipal,
          candidate['memberVersion'] as number,
          candidate['audience'] as string,
        );
        const registered = await issueLocalPilotLoginProof(
          provider,
          coordinates as LocalPilotDatabaseCoordinates,
          prepared.record,
          signal,
        );
        if (!registered) return undefined;
        return Object.freeze({ proof: prepared.proof, expiresAt: prepared.record.expiresAt });
      },
    );
  } catch (error) {
    if (error instanceof LocalPilotLoginProofCodecError) throw error;
    throw new LocalPilotLoginProofCodecError();
  }
}

type ConsumerState = {
  readonly codec: HmacLocalPilotLoginProofCodec;
  readonly runtimeDatabase: LocalPilotRuntimeDatabaseBundle;
  disposed: boolean;
};

const CONSUMER_STATES = new WeakMap<DbBackedLocalPilotProofConsumer, ConsumerState>();

/**
 * Durable adapter: verify locally first, then atomically redeem in PostgreSQL.
 * Construction transfers codec ownership; disposing this adapter clears it.
 */
export class DbBackedLocalPilotProofConsumer {
  readonly #brand = true;

  constructor(options: DbBackedLocalPilotProofConsumerOptions) {
    try {
      const candidate = exactPlainDataRecord(options, ['codec', 'runtimeDatabase']);
      if (
        !Object.hasOwn(candidate, 'codec') ||
        !Object.hasOwn(candidate, 'runtimeDatabase') ||
        !HmacLocalPilotLoginProofCodec.isRuntimeInstance(candidate['codec']) ||
        !LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(candidate['runtimeDatabase'])
      ) {
        throw new LocalPilotProofConsumerError();
      }
      const codec = candidate['codec'];
      const codecState = activeCodecState(codec);
      CONSUMER_STATES.set(this, {
        codec,
        runtimeDatabase: candidate['runtimeDatabase'],
        disposed: false,
      });
      codecState.owner = this;
      Object.freeze(this);
    } catch (error) {
      if (error instanceof LocalPilotProofConsumerError) throw error;
      throw new LocalPilotProofConsumerError();
    }
  }

  get consumptionGuarantee(): typeof LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE {
    return LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE;
  }

  async consume(
    input: LocalPilotLoginProofConsumptionInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotPrincipal | undefined> {
    const state = activeConsumerState(this);
    try {
      validSignal(signal);
      signal?.throwIfAborted();
      const record = verifyProof(activeOwnedCodecState(state.codec, this), input);
      if (record === undefined) return undefined;
      signal?.throwIfAborted();
      const consumed = await state.runtimeDatabase.consumeLoginProof(record, signal);
      if (consumed === undefined) return undefined;
      if (!isExactConsumedPrincipal(consumed, record)) {
        throw new LocalPilotProofConsumerError();
      }
      return Object.freeze({ householdId: record.householdId, memberId: record.memberId });
    } catch (error) {
      if (error instanceof LocalPilotProofConsumerError) throw error;
      throw new LocalPilotProofConsumerError();
    }
  }

  dispose(): void {
    const state = CONSUMER_STATES.get(this);
    if (state === undefined || state.disposed) return;
    disposeOwnedCodec(state.codec, this);
    state.disposed = true;
  }

  static isRuntimeInstance(value: unknown): value is DbBackedLocalPilotProofConsumer {
    try {
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.getPrototypeOf(value) === DbBackedLocalPilotProofConsumer.prototype &&
        #brand in value &&
        value.#brand === true &&
        CONSUMER_STATES.get(value)?.disposed === false &&
        CODEC_STATES.get(CONSUMER_STATES.get(value)?.codec as HmacLocalPilotLoginProofCodec)
          ?.owner === value &&
        Object.isFrozen(value)
      );
    } catch {
      return false;
    }
  }

  /** Proves identity binding to the same exact active DB bundle used by turns. */
  static isBoundToRuntimeDatabase(
    value: unknown,
    runtimeDatabase: unknown,
  ): value is DbBackedLocalPilotProofConsumer {
    try {
      return (
        DbBackedLocalPilotProofConsumer.isRuntimeInstance(value) &&
        LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(runtimeDatabase) &&
        CONSUMER_STATES.get(value)?.runtimeDatabase === runtimeDatabase
      );
    } catch {
      return false;
    }
  }
}

function prepareProof(
  state: CodecState,
  principalInput: LocalPilotPrincipal,
  memberVersionInput: number,
  audienceInput: string,
): PreparedProof {
  const principal = validPrincipal(principalInput);
  const memberVersion = validMemberVersion(memberVersionInput);
  const audience = validAudience(audienceInput);
  const issuedAtMs = validNow(state.now());
  const notBeforeMs = issuedAtMs + state.notBeforeDelayMs;
  const expiresAtMs = issuedAtMs + state.ttlMs;
  if (!Number.isSafeInteger(notBeforeMs) || !Number.isSafeInteger(expiresAtMs)) {
    throw new LocalPilotLoginProofCodecError();
  }
  const jti = canonicalEntropy(state.entropy(32));
  const jtiBytes = Buffer.from(jti, 'base64url');
  try {
    const claims: ProofClaims = Object.freeze([
      1,
      audience,
      LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
      principal.householdId,
      principal.memberId,
      memberVersion,
      jti,
      issuedAtMs,
      notBeforeMs,
      expiresAtMs,
    ]);
    const payloadBytes = Buffer.from(JSON.stringify(claims), 'utf8');
    try {
      const payload = payloadBytes.toString('base64url');
      const signature = signPayload(state.signatureKey, payload);
      const record = Object.freeze({
        jtiFingerprint: fingerprintJti(state.fingerprintKey, jtiBytes),
        householdId: principal.householdId,
        memberId: principal.memberId,
        memberVersion,
        purpose: LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
        audience,
        issuedAt: new Date(issuedAtMs).toISOString(),
        notBefore: new Date(notBeforeMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
      });
      return Object.freeze({ proof: `${TOKEN_PREFIX}.${payload}.${signature}`, record });
    } finally {
      payloadBytes.fill(0);
    }
  } finally {
    jtiBytes.fill(0);
  }
}

function verifyProof(
  state: CodecState,
  input: LocalPilotLoginProofConsumptionInput,
): LocalPilotLoginProofRecord | undefined {
  let payloadBytes: Buffer | undefined;
  let jtiBytes: Buffer | undefined;
  try {
    const candidate = exactPlainDataRecord(input, ['proof', 'purpose', 'audience']);
    const proof = candidate['proof'];
    const purpose = candidate['purpose'];
    const audience = candidate['audience'];
    if (
      typeof proof !== 'string' ||
      proof.length < 160 ||
      proof.length > 768 ||
      purpose !== LOCAL_PILOT_LOGIN_PROOF_PURPOSE ||
      typeof audience !== 'string' ||
      !isAudience(audience)
    ) {
      return undefined;
    }
    const parts = proof.split('.');
    const prefix = parts[0];
    const payload = parts[1];
    const suppliedSignature = parts[2];
    if (
      parts.length !== 3 ||
      prefix !== TOKEN_PREFIX ||
      payload === undefined ||
      suppliedSignature === undefined ||
      !/^[A-Za-z0-9_-]+$/u.test(payload) ||
      payload.length > 512 ||
      !BASE64URL_32_PATTERN.test(suppliedSignature)
    ) {
      return undefined;
    }
    const expectedSignature = signPayload(state.signatureKey, payload);
    if (!constantTimeAsciiEqual(suppliedSignature, expectedSignature)) return undefined;
    payloadBytes = Buffer.from(payload, 'base64url');
    if (payloadBytes.toString('base64url') !== payload) return undefined;
    const source = UTF8.decode(payloadBytes);
    const parsed = JSON.parse(source) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 10 || JSON.stringify(parsed) !== source) {
      return undefined;
    }
    const [
      version,
      claimAudience,
      claimPurpose,
      householdId,
      memberId,
      memberVersion,
      jti,
      issuedAtMs,
      notBeforeMs,
      expiresAtMs,
    ] = parsed as unknown[];
    const nowMs = validNow(state.now());
    if (
      version !== TOKEN_VERSION ||
      claimAudience !== audience ||
      claimPurpose !== purpose ||
      typeof householdId !== 'string' ||
      typeof memberId !== 'string' ||
      !UUID_V7_PATTERN.test(householdId) ||
      !UUID_V7_PATTERN.test(memberId) ||
      householdId === memberId ||
      !isMemberVersion(memberVersion) ||
      typeof jti !== 'string' ||
      !BASE64URL_32_PATTERN.test(jti) ||
      !Number.isSafeInteger(issuedAtMs) ||
      !Number.isSafeInteger(notBeforeMs) ||
      !Number.isSafeInteger(expiresAtMs) ||
      (issuedAtMs as number) > (notBeforeMs as number) ||
      (notBeforeMs as number) >= (expiresAtMs as number) ||
      (expiresAtMs as number) - (issuedAtMs as number) > MAX_PROOF_LIFETIME_MS ||
      (issuedAtMs as number) > nowMs ||
      (notBeforeMs as number) > nowMs ||
      nowMs >= (expiresAtMs as number)
    ) {
      return undefined;
    }
    jtiBytes = Buffer.from(jti, 'base64url');
    if (jtiBytes.byteLength !== 32 || jtiBytes.toString('base64url') !== jti) return undefined;
    const record = Object.freeze({
      jtiFingerprint: fingerprintJti(state.fingerprintKey, jtiBytes),
      householdId,
      memberId,
      memberVersion,
      purpose: LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
      audience,
      issuedAt: new Date(issuedAtMs as number).toISOString(),
      notBefore: new Date(notBeforeMs as number).toISOString(),
      expiresAt: new Date(expiresAtMs as number).toISOString(),
    });
    if (!FINGERPRINT_PATTERN.test(record.jtiFingerprint)) return undefined;
    return record;
  } catch (error) {
    if (error instanceof LocalPilotLoginProofCodecError) throw error;
    return undefined;
  } finally {
    payloadBytes?.fill(0);
    jtiBytes?.fill(0);
  }
}

function deriveSubkey(master: Uint8Array, purpose: Uint8Array): Buffer {
  const hmac = createHmac('sha256', master);
  updateFrame(hmac, 1, KEY_DERIVATION_PURPOSE);
  updateFrame(hmac, 2, purpose);
  updateFrame(hmac, 3, TOKEN_VERSION_BYTES);
  return hmac.digest();
}

function signPayload(key: Uint8Array, payload: string): string {
  const hmac = createHmac('sha256', key);
  const payloadBytes = Buffer.from(payload, 'ascii');
  let digest: Buffer | undefined;
  try {
    updateFrame(hmac, 1, SIGNATURE_PURPOSE);
    updateFrame(hmac, 2, TOKEN_PREFIX_BYTES);
    updateFrame(hmac, 3, TOKEN_VERSION_BYTES);
    updateFrame(hmac, 4, payloadBytes);
    digest = hmac.digest();
    return digest.toString('base64url');
  } finally {
    payloadBytes.fill(0);
    digest?.fill(0);
  }
}

function fingerprintJti(key: Uint8Array, jti: Uint8Array): string {
  const hmac = createHmac('sha256', key);
  updateFrame(hmac, 1, FINGERPRINT_PURPOSE);
  updateFrame(hmac, 2, TOKEN_VERSION_BYTES);
  updateFrame(hmac, 3, jti);
  const digest = hmac.digest();
  try {
    return digest.toString('hex');
  } finally {
    digest.fill(0);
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

function activeCodecState(codec: HmacLocalPilotLoginProofCodec): CodecState {
  const state = CODEC_STATES.get(codec);
  if (state === undefined || state.disposed || state.owner !== undefined) {
    throw new LocalPilotLoginProofCodecError();
  }
  return state;
}

function activeOwnedCodecState(
  codec: HmacLocalPilotLoginProofCodec,
  owner: DbBackedLocalPilotProofConsumer,
): CodecState {
  const state = CODEC_STATES.get(codec);
  if (state === undefined || state.disposed || state.owner !== owner) {
    throw new LocalPilotProofConsumerError();
  }
  return state;
}

async function withIssuanceCodec<T>(
  codec: HmacLocalPilotLoginProofCodec,
  operation: (state: CodecState) => Promise<T>,
): Promise<T> {
  const state = activeCodecState(codec);
  const owner = Object.freeze({});
  state.owner = owner;
  let completed = false;
  let result: T | undefined;
  let failure: unknown;
  try {
    result = await operation(state);
    completed = true;
  } catch (error) {
    failure = error;
  }
  const current = CODEC_STATES.get(codec);
  if (current !== state || state.disposed || state.owner !== owner) {
    throw new LocalPilotLoginProofCodecError();
  }
  state.owner = undefined;
  if (!completed) throw failure;
  return result as T;
}

function disposeOwnedCodec(
  codec: HmacLocalPilotLoginProofCodec,
  owner: DbBackedLocalPilotProofConsumer,
): void {
  const state = activeOwnedCodecState(codec, owner);
  disposeCodecState(state);
}

function disposeCodecState(state: CodecState): void {
  state.disposed = true;
  state.owner = undefined;
  state.signatureKey.fill(0);
  state.fingerprintKey.fill(0);
}

function activeConsumerState(consumer: DbBackedLocalPilotProofConsumer): ConsumerState {
  const state = CONSUMER_STATES.get(consumer);
  if (state === undefined || state.disposed) throw new LocalPilotProofConsumerError();
  return state;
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
    !UUID_V7_PATTERN.test(memberId) ||
    householdId === memberId
  ) {
    throw new LocalPilotLoginProofCodecError();
  }
  return Object.freeze({ householdId, memberId });
}

function validMemberVersion(value: number): number {
  if (!isMemberVersion(value)) throw new LocalPilotLoginProofCodecError();
  return value;
}

function isMemberVersion(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= MAX_MEMBER_VERSION
  );
}

function validAudience(value: string): string {
  if (!isAudience(value)) throw new LocalPilotLoginProofCodecError();
  return value;
}

function isAudience(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = LOOPBACK_AUDIENCE_PATTERN.exec(value);
  const port = Number(match?.[1]);
  return match !== null && Number.isSafeInteger(port) && port >= 1 && port <= 65_535;
}

function validTtl(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1_000 || value > MAX_PROOF_LIFETIME_MS) {
    throw new LocalPilotLoginProofCodecError();
  }
  return value;
}

function validNotBeforeDelay(value: number, ttlMs: number): number {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value >= ttlMs ||
    value > LOCAL_PILOT_LOGIN_PROOF_ISSUANCE_CLOCK_SKEW_MS
  ) {
    throw new LocalPilotLoginProofCodecError();
  }
  return value;
}

function validNow(value: Date): number {
  if (!(value instanceof Date)) throw new LocalPilotLoginProofCodecError();
  const milliseconds = value.valueOf();
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) {
    throw new LocalPilotLoginProofCodecError();
  }
  return milliseconds;
}

function canonicalEntropy(value: Uint8Array): string {
  if (!(value instanceof Uint8Array) || value.byteLength !== 32) {
    throw new LocalPilotLoginProofCodecError();
  }
  const copy = Buffer.from(value);
  try {
    return copy.toString('base64url');
  } finally {
    copy.fill(0);
    value.fill(0);
  }
}

function cryptoEntropy(bytes: number): Uint8Array {
  return randomBytes(bytes);
}

function constantTimeAsciiEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'ascii');
  const rightBytes = Buffer.from(right, 'ascii');
  try {
    return leftBytes.byteLength === rightBytes.byteLength && timingSafeEqual(leftBytes, rightBytes);
  } finally {
    leftBytes.fill(0);
    rightBytes.fill(0);
  }
}

function validSignal(signal: AbortSignal | undefined): void {
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new LocalPilotProofConsumerError();
  }
}

function isConnectionProvider(value: unknown): value is MigrationConnectionProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<MigrationConnectionProvider>).connect === 'function'
  );
}

function isExactConsumedPrincipal(value: unknown, record: LocalPilotLoginProofRecord): boolean {
  try {
    const candidate = exactPlainDataRecord(value, ['householdId', 'memberId', 'memberVersion']);
    return (
      candidate['householdId'] === record.householdId &&
      candidate['memberId'] === record.memberId &&
      candidate['memberVersion'] === record.memberVersion
    );
  } catch {
    return false;
  }
}

function exactPlainDataRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Local pilot proof input is invalid');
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
    throw new TypeError('Local pilot proof input is invalid');
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}
