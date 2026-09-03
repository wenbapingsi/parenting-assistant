import { timingSafeEqual } from 'node:crypto';

import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';

const MAX_CIPHERTEXT_BYTES = 16 * 1024;
// A PAF2 envelope consumes at most 64 bytes: magic, key-ID length, the
// bounded key ID, nonce, and authentication tag. Request limits apply to the
// final canonical JSON envelope because JSON escaping is content-dependent.
export const LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES = MAX_CIPHERTEXT_BYTES - 64;
export const LOCAL_PILOT_TURN_REPLY_MAX_BYTES = MAX_CIPHERTEXT_BYTES - 64;
export const LOCAL_PILOT_TURN_RECENT_LIMIT_MAX = 20 as const;

const PAF2_MAGIC = Buffer.from('PAF2', 'ascii');
const PAF2_MINIMUM_BYTES = 4 + 1 + 1 + 12 + 16;
const PAF2_KEY_ID_MAX_BYTES = 31;
const PAF2_KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/u;
const TURN_ID_FINGERPRINT_PURPOSE = 'local-pilot-turn-id:v1';
const REQUEST_FINGERPRINT_PURPOSE = 'local-pilot-turn-request-fingerprint:v1';
const REQUEST_PROTECTION_PURPOSE = 'local-pilot-turn-request:v1';
const REPLY_PROTECTION_PURPOSE = 'local-pilot-turn-reply:v1';

export const LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE = 'local-pilot-local-reply-policy:v1' as const;

export type LocalPilotTurnPrincipal = PrincipalTransactionScope;

export type StoreLocalPilotTurnInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  /** Trusted host-generated UUIDv7 idempotency coordinate; never client selected. */
  requestId: string;
  request: string;
}>;

export type StoreResolvedLocalPilotTurnInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  /** Trusted host-generated UUIDv7 idempotency coordinate; never client selected. */
  requestId: string;
  request: string;
  /** Already resolved outside the repository transaction. */
  reply: string;
}>;

export type ListRecentLocalPilotTurnsInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  /** Newest-first result count. */
  limit: number;
}>;

export type LocalPilotTurnReplyPolicyInput = Readonly<{
  request: string;
  signal?: AbortSignal;
}>;

/**
 * Reviewed compositions supply one code-owned, deterministic and local-only
 * implementation. The marker documents that contract; structural typing alone
 * cannot prove purity or the absence of effects in an injected function.
 */
export interface LocalPilotTurnReplyPolicy {
  readonly purpose: typeof LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE;
  evaluate(input: LocalPilotTurnReplyPolicyInput): Promise<string>;
}

export type FindExactLocalPilotTurnInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  requestId: string;
}>;

export type LocalPilotTurn = Readonly<{
  turnId: string;
  requestId: string;
  householdId: string;
  memberId: string;
  visibility: 'member_private';
  request: string;
  reply: string;
  createdAt: string;
}>;

export type StoredLocalPilotTurn = LocalPilotTurn & Readonly<{ replayed: boolean }>;

export type PgLocalPilotTurnRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
  replyPolicy: LocalPilotTurnReplyPolicy;
}>;

export class LocalPilotTurnValidationError extends Error {
  readonly code = 'LOCAL_PILOT_TURN_INVALID';

  constructor() {
    super('Local pilot turn input is invalid');
    this.name = 'LocalPilotTurnValidationError';
  }
}

export class LocalPilotTurnAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_AUTHORITY_UNAVAILABLE';

  constructor() {
    super('Local pilot principal authority is unavailable');
    this.name = 'LocalPilotTurnAuthorityError';
  }
}

export class LocalPilotTurnReplayConflictError extends Error {
  readonly code = 'LOCAL_PILOT_TURN_REPLAY_CONFLICT';

  constructor() {
    super('Local pilot turn replay conflicts with the stored turn');
    this.name = 'LocalPilotTurnReplayConflictError';
  }
}

export class LocalPilotTurnPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_TURN_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot turn persistence failed');
    this.name = 'LocalPilotTurnPersistenceError';
  }
}

type LocalPilotTurnRow = Readonly<{
  id: unknown;
  household_id: unknown;
  member_id: unknown;
  visibility: unknown;
  request_fingerprint: unknown;
  request_ciphertext: unknown;
  reply_ciphertext: unknown;
  created_at: unknown;
}>;

type NormalizedStoreInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  requestId: string;
  request: string;
  requestEnvelope: string;
}>;

type NormalizedStoreResolvedInput = NormalizedStoreInput & Readonly<{ reply: string }>;

type NormalizedListRecentInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  limit: number;
}>;

/**
 * Private request/reply persistence for the standalone local real-text pilot.
 *
 * This repository deliberately has no provider, channel, queue, outbox, audit,
 * or dynamic-Skill dependency. The supplied principal remains caller-derived
 * context; a future authenticated API must derive it server-side. Every method
 * starts its business transaction by locking household then self-member
 * authority, in that fixed order, before reply evaluation, content lookup or
 * cryptography.
 */
export class PgLocalPilotTurnRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;
  readonly #replyPolicy: LocalPilotTurnReplyPolicy;

  constructor(options: PgLocalPilotTurnRepositoryOptions) {
    const candidate = strictOptionsRecord(options);
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotTurnPersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
    this.#replyPolicy = validReplyPolicy(candidate.replyPolicy);
  }

  async store(
    input: StoreLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const normalized = normalizeStoreInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          throw new LocalPilotTurnAuthorityError();
        }
        signal?.throwIfAborted();

        const reply = await this.#evaluateReply(normalized.request, signal);
        signal?.throwIfAborted();
        return await this.#persistResolved(transaction, normalized, reply, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  /** Rechecks current authority and stores a reply already resolved outside this transaction. */
  async storeResolved(
    input: StoreResolvedLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const normalized = normalizeStoreResolvedInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          throw new LocalPilotTurnAuthorityError();
        }
        signal?.throwIfAborted();
        return await this.#persistResolved(transaction, normalized, normalized.reply, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  /** A point-in-time pre-provider check; storeResolved performs the authoritative recheck. */
  async hasActiveAuthority(
    principal: LocalPilotTurnPrincipal,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const normalized = validPrincipal(principal);
    return this.#transactions.withPrincipalTransaction(
      normalized,
      async (transaction) => {
        const active = await lockActiveAuthority(transaction, normalized);
        signal?.throwIfAborted();
        return active;
      },
      signal === undefined ? {} : { signal },
    );
  }

  /** Returns only the active principal's member-private turns, newest first. */
  async listRecent(
    input: ListRecentLocalPilotTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    const normalized = normalizeListRecentInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          return Object.freeze([] as LocalPilotTurn[]);
        }
        signal?.throwIfAborted();
        const rows = await listRecentRows(transaction, normalized.principal, normalized.limit);
        signal?.throwIfAborted();
        const turns: LocalPilotTurn[] = [];
        for (const row of rows) {
          const revealed = await this.#reveal(row, normalized.principal, undefined, signal);
          signal?.throwIfAborted();
          const derivedId = await this.#turnId(normalized.principal, revealed.requestId);
          signal?.throwIfAborted();
          if (!constantTimeTextEqual(derivedId, row.id)) {
            throw new LocalPilotTurnPersistenceError();
          }
          turns.push(
            Object.freeze({
              turnId: row.id,
              requestId: revealed.requestId,
              householdId: row.household_id,
              memberId: row.member_id,
              visibility: 'member_private' as const,
              request: revealed.request,
              reply: revealed.reply,
              createdAt: row.created_at,
            }),
          );
        }
        return Object.freeze(turns);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined> {
    const normalized = normalizeFindInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) return undefined;
        signal?.throwIfAborted();
        const turnId = await this.#turnId(normalized.principal, normalized.requestId);
        signal?.throwIfAborted();
        const row = await findExactRow(transaction, normalized.principal, turnId);
        signal?.throwIfAborted();
        if (row === undefined) return undefined;
        const revealed = await this.#reveal(
          row,
          normalized.principal,
          normalized.requestId,
          signal,
        );
        signal?.throwIfAborted();
        return Object.freeze({
          turnId: row.id,
          requestId: revealed.requestId,
          householdId: row.household_id,
          memberId: row.member_id,
          visibility: 'member_private' as const,
          request: revealed.request,
          reply: revealed.reply,
          createdAt: row.created_at,
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #persistResolved(
    transaction: Queryable,
    normalized: NormalizedStoreInput,
    reply: string,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const turnId = await this.#turnId(normalized.principal, normalized.requestId);
    signal?.throwIfAborted();
    const requestFingerprint = await this.#requestFingerprint(normalized);
    signal?.throwIfAborted();
    const requestCiphertext = await this.#protect(
      normalized.requestEnvelope,
      protectionContext(normalized.principal, turnId, 'request'),
    );
    signal?.throwIfAborted();
    const replyCiphertext = await this.#protect(
      reply,
      protectionContext(normalized.principal, turnId, 'reply'),
    );
    signal?.throwIfAborted();

    let inserted;
    try {
      inserted = await transaction.query<LocalPilotTurnRow>(
        `INSERT INTO local_pilot_turns
           (id, household_id, member_id, request_fingerprint,
            request_ciphertext, reply_ciphertext)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING
         RETURNING id, household_id, member_id, visibility,
                   request_fingerprint, request_ciphertext, reply_ciphertext, created_at`,
        [
          turnId,
          normalized.principal.householdId,
          normalized.principal.memberId,
          requestFingerprint,
          Buffer.from(requestCiphertext),
          Buffer.from(replyCiphertext),
        ],
      );
      signal?.throwIfAborted();
    } catch {
      signal?.throwIfAborted();
      throw new LocalPilotTurnPersistenceError();
    }

    if (inserted.rowCount === 1 && inserted.rows.length === 1) {
      const row = validStoredRow(inserted.rows[0], normalized.principal, turnId);
      if (
        !constantTimeTextEqual(row.request_fingerprint, requestFingerprint) ||
        !constantTimeBytesEqual(row.request_ciphertext, requestCiphertext) ||
        !constantTimeBytesEqual(row.reply_ciphertext, replyCiphertext)
      ) {
        throw new LocalPilotTurnPersistenceError();
      }
      return storedResult(normalized, reply, turnId, row.created_at, false);
    }
    if (inserted.rowCount !== 0 || inserted.rows.length !== 0) {
      throw new LocalPilotTurnPersistenceError();
    }

    // ON CONFLICT keeps the transaction usable. Re-read the exact ID under
    // the same authority locks and RLS context; never trust the losing
    // insert's randomized ciphertext as the authoritative value.
    const existing = await findExactRow(transaction, normalized.principal, turnId);
    signal?.throwIfAborted();
    if (existing === undefined) throw new LocalPilotTurnReplayConflictError();
    const revealed = await this.#reveal(
      existing,
      normalized.principal,
      normalized.requestId,
      signal,
    );
    signal?.throwIfAborted();
    if (
      !constantTimeTextEqual(existing.request_fingerprint, requestFingerprint) ||
      !constantTimeTextEqual(revealed.request, normalized.request)
    ) {
      throw new LocalPilotTurnReplayConflictError();
    }
    return storedResult(normalized, revealed.reply, turnId, existing.created_at, true);
  }

  async #turnId(principal: LocalPilotTurnPrincipal, requestId: string): Promise<string> {
    try {
      const fingerprint = await this.#protector.keyedFingerprint(
        JSON.stringify([1, principal.householdId, principal.memberId, requestId]),
        TURN_ID_FINGERPRINT_PURPOSE,
      );
      if (!FINGERPRINT_PATTERN.test(fingerprint)) throw new LocalPilotTurnPersistenceError();
      return derivedTurnId(requestId, fingerprint);
    } catch (error) {
      if (error instanceof LocalPilotTurnPersistenceError) throw error;
      throw new LocalPilotTurnPersistenceError();
    }
  }

  async #evaluateReply(request: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    try {
      const input = Object.freeze({
        request,
        ...(signal === undefined ? {} : { signal }),
      });
      const reply = await this.#replyPolicy.evaluate(input);
      signal?.throwIfAborted();
      return validPolicyReply(reply);
    } catch {
      // Only a host-owned fixed AbortSignal reason may cross this boundary.
      // Policy failures and malformed output always collapse to one DB error.
      signal?.throwIfAborted();
      throw new LocalPilotTurnPersistenceError();
    }
  }

  async #requestFingerprint(input: NormalizedStoreInput): Promise<string> {
    try {
      const fingerprint = await this.#protector.keyedFingerprint(
        JSON.stringify([
          1,
          input.principal.householdId,
          input.principal.memberId,
          input.requestId,
          input.request,
        ]),
        REQUEST_FINGERPRINT_PURPOSE,
      );
      if (!FINGERPRINT_PATTERN.test(fingerprint)) throw new LocalPilotTurnPersistenceError();
      return fingerprint;
    } catch (error) {
      if (error instanceof LocalPilotTurnPersistenceError) throw error;
      throw new LocalPilotTurnPersistenceError();
    }
  }

  async #protect(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    try {
      return validPaf2Ciphertext(await this.#protector.protectString(plaintext, context));
    } catch (error) {
      if (error instanceof LocalPilotTurnPersistenceError) throw error;
      throw new LocalPilotTurnPersistenceError();
    }
  }

  async #reveal(
    row: ValidLocalPilotTurnRow,
    principal: LocalPilotTurnPrincipal,
    expectedRequestId: string | undefined,
    signal?: AbortSignal,
  ): Promise<Readonly<{ requestId: string; request: string; reply: string }>> {
    try {
      signal?.throwIfAborted();
      const requestEnvelope = await this.#protector.revealString(
        row.request_ciphertext,
        protectionContext(principal, row.id, 'request'),
      );
      signal?.throwIfAborted();
      const reply = await this.#protector.revealString(
        row.reply_ciphertext,
        protectionContext(principal, row.id, 'reply'),
      );
      signal?.throwIfAborted();
      const request = parseRequestEnvelope(requestEnvelope, expectedRequestId);
      return Object.freeze({
        requestId: request.requestId,
        request: request.text,
        reply: validRevealedText(reply),
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof LocalPilotTurnPersistenceError) throw error;
      if (error instanceof FieldProtectionIntegrityError) {
        throw new LocalPilotTurnPersistenceError();
      }
      throw new LocalPilotTurnPersistenceError();
    }
  }
}

async function lockActiveAuthority(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
): Promise<boolean> {
  let household;
  try {
    // Contractual first business query and lock order: household, then member.
    household = await transaction.query<{ id: string }>(
      `SELECT household.id
       FROM local_pilot_households AS household
       WHERE household.id = $1
         AND household.status = 'active'
         AND household.stop_use_epoch = 0
       FOR SHARE OF household`,
      [principal.householdId],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  if (household.rowCount !== 1 || household.rows.length !== 1) return false;

  let member;
  try {
    member = await transaction.query<{ id: string }>(
      `SELECT member.id
       FROM local_pilot_members AS member
       WHERE member.household_id = $1
         AND member.id = $2
         AND member.status = 'active'
         AND member.revoked_at IS NULL
       FOR SHARE OF member`,
      [principal.householdId, principal.memberId],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  return member.rowCount === 1 && member.rows.length === 1;
}

async function findExactRow(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  turnId: string,
): Promise<ValidLocalPilotTurnRow | undefined> {
  let result;
  try {
    result = await transaction.query<LocalPilotTurnRow>(
      `SELECT id, household_id, member_id, visibility,
              request_fingerprint, request_ciphertext, reply_ciphertext, created_at
       FROM local_pilot_turns
       WHERE household_id = $1 AND member_id = $2 AND id = $3
         AND visibility = 'member_private'`,
      [principal.householdId, principal.memberId, turnId],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotTurnPersistenceError();
  }
  return validStoredRow(result.rows[0], principal, turnId);
}

async function listRecentRows(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  limit: number,
): Promise<readonly ValidLocalPilotTurnRow[]> {
  let result;
  try {
    result = await transaction.query<LocalPilotTurnRow>(
      `SELECT id, household_id, member_id, visibility,
              request_fingerprint, request_ciphertext, reply_ciphertext, created_at
       FROM local_pilot_turns
       WHERE household_id = $1 AND member_id = $2
         AND visibility = 'member_private'
       ORDER BY created_at DESC, id DESC
       LIMIT $3`,
      [principal.householdId, principal.memberId, limit],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  if (result.rowCount !== result.rows.length || result.rows.length > limit) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze(result.rows.map((row) => validStoredRow(row, principal)));
}

type ValidLocalPilotTurnRow = Readonly<{
  id: string;
  household_id: string;
  member_id: string;
  visibility: 'member_private';
  request_fingerprint: string;
  request_ciphertext: Uint8Array;
  reply_ciphertext: Uint8Array;
  created_at: string;
}>;

function validStoredRow(
  candidate: LocalPilotTurnRow | undefined,
  principal: LocalPilotTurnPrincipal,
  turnId?: string,
): ValidLocalPilotTurnRow {
  if (
    candidate === undefined ||
    typeof candidate.id !== 'string' ||
    !OPAQUE_ID_PATTERN.test(candidate.id) ||
    (turnId !== undefined && candidate.id !== turnId) ||
    candidate.household_id !== principal.householdId ||
    candidate.member_id !== principal.memberId ||
    candidate.visibility !== 'member_private' ||
    typeof candidate.request_fingerprint !== 'string' ||
    !FINGERPRINT_PATTERN.test(candidate.request_fingerprint)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const createdAt = canonicalTimestamp(candidate.created_at);
  return Object.freeze({
    id: candidate.id,
    household_id: candidate.household_id,
    member_id: candidate.member_id,
    visibility: 'member_private' as const,
    request_fingerprint: candidate.request_fingerprint,
    request_ciphertext: validPaf2Ciphertext(candidate.request_ciphertext),
    reply_ciphertext: validPaf2Ciphertext(candidate.reply_ciphertext),
    created_at: createdAt,
  });
}

function protectionContext(
  principal: LocalPilotTurnPrincipal,
  turnId: string,
  fieldName: 'request' | 'reply',
): FieldProtectionContext {
  return Object.freeze({
    purpose: fieldName === 'request' ? REQUEST_PROTECTION_PURPOSE : REPLY_PROTECTION_PURPOSE,
    householdId: principal.householdId,
    memberId: principal.memberId,
    recordId: turnId,
    fieldName,
  });
}

function normalizeStoreInput(input: StoreLocalPilotTurnInput): NormalizedStoreInput {
  const candidate = strictInputRecord(input, ['principal', 'requestId', 'request']);
  const principal = validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal);
  const requestId = validUuid(candidate['requestId'] as string);
  const request = validInputText(
    candidate['request'] as string,
    LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  );
  return Object.freeze({
    principal,
    requestId,
    request,
    requestEnvelope: validRequestEnvelopeForProtection(requestId, request),
  });
}

function normalizeStoreResolvedInput(
  input: StoreResolvedLocalPilotTurnInput,
): NormalizedStoreResolvedInput {
  const candidate = strictInputRecord(input, ['principal', 'requestId', 'request', 'reply']);
  const principal = validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal);
  const requestId = validUuid(candidate['requestId'] as string);
  const request = validInputText(
    candidate['request'] as string,
    LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  );
  return Object.freeze({
    principal,
    requestId,
    request,
    requestEnvelope: validRequestEnvelopeForProtection(requestId, request),
    reply: validInputText(candidate['reply'] as string, LOCAL_PILOT_TURN_REPLY_MAX_BYTES),
  });
}

function normalizeListRecentInput(
  input: ListRecentLocalPilotTurnsInput,
): NormalizedListRecentInput {
  const candidate = strictInputRecord(input, ['principal', 'limit']);
  const limit = candidate['limit'];
  if (
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > LOCAL_PILOT_TURN_RECENT_LIMIT_MAX
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    limit,
  });
}

function normalizeFindInput(input: FindExactLocalPilotTurnInput): Readonly<{
  principal: LocalPilotTurnPrincipal;
  requestId: string;
}> {
  const candidate = strictInputRecord(input, ['principal', 'requestId']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    requestId: validUuid(candidate['requestId'] as string),
  });
}

function validPrincipal(value: LocalPilotTurnPrincipal): LocalPilotTurnPrincipal {
  const candidate = strictInputRecord(value, ['householdId', 'memberId']);
  return Object.freeze({
    householdId: validUuid(candidate['householdId'] as string),
    memberId: validUuid(candidate['memberId'] as string),
  });
}

function strictInputRecord(
  value: unknown,
  expectedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotTurnValidationError();
  }
  const candidate = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(candidate);
  if (ownKeys.some((key) => typeof key !== 'string')) {
    throw new LocalPilotTurnValidationError();
  }
  const actualKeys = (ownKeys as string[]).sort();
  const expected = [...expectedKeys].sort();
  if (
    actualKeys.length !== expected.length ||
    actualKeys.some((key, index) => key !== expected[index]) ||
    actualKeys.some((key) => !hasOwnDataProperty(candidate, key))
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return candidate;
}

function strictOptionsRecord(options: unknown): PgLocalPilotTurnRepositoryOptions {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LocalPilotTurnPersistenceError();
  }
  const ownKeys = Reflect.ownKeys(options);
  if (
    ownKeys.length !== 3 ||
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'transactionPort' && key !== 'fieldProtector' && key !== 'replyPolicy') ||
        !hasOwnDataProperty(options, key),
    ) ||
    !hasOwnDataProperty(options, 'transactionPort') ||
    !hasOwnDataProperty(options, 'fieldProtector') ||
    !hasOwnDataProperty(options, 'replyPolicy')
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return options as PgLocalPilotTurnRepositoryOptions;
}

function validReplyPolicy(value: unknown): LocalPilotTurnReplyPolicy {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotTurnPersistenceError();
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const ownKeys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    ownKeys.length !== 2 ||
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'purpose' && key !== 'evaluate') ||
        !hasOwnDataProperty(value, key),
    )
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const candidate = value as Record<string, unknown>;
  if (
    candidate['purpose'] !== LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE ||
    typeof candidate['evaluate'] !== 'function'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
    evaluate: candidate['evaluate'] as LocalPilotTurnReplyPolicy['evaluate'],
  });
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const property = Object.getOwnPropertyDescriptor(value, key);
  return property !== undefined && Object.hasOwn(property, 'value');
}

function validUuid(value: string): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotTurnValidationError();
  }
  return value;
}

function validInputText(value: string, maximumBytes: number): string {
  if (typeof value !== 'string') throw new LocalPilotTurnValidationError();
  const encoded = Buffer.from(value, 'utf8');
  try {
    if (
      encoded.byteLength < 1 ||
      encoded.byteLength > maximumBytes ||
      encoded.toString('utf8') !== value
    ) {
      throw new LocalPilotTurnValidationError();
    }
    return value;
  } finally {
    encoded.fill(0);
  }
}

function validRevealedText(value: string): string {
  try {
    return validInputText(value, LOCAL_PILOT_TURN_REPLY_MAX_BYTES);
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
}

function validPolicyReply(value: unknown): string {
  try {
    return validInputText(value as string, LOCAL_PILOT_TURN_REPLY_MAX_BYTES);
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
}

function validRequestEnvelopeForProtection(requestId: string, request: string): string {
  return validInputText(
    JSON.stringify([1, requestId, request]),
    LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  );
}

function parseRequestEnvelope(
  value: string,
  expectedRequestId?: string,
): Readonly<{ requestId: string; text: string }> {
  try {
    const canonicalCandidate = validInputText(
      value,
      LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
    );
    const parsed: unknown = JSON.parse(canonicalCandidate);
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 3 ||
      parsed[0] !== 1 ||
      typeof parsed[1] !== 'string' ||
      typeof parsed[2] !== 'string' ||
      JSON.stringify(parsed) !== canonicalCandidate
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const requestId = validUuid(parsed[1]);
    if (expectedRequestId !== undefined && !constantTimeTextEqual(requestId, expectedRequestId)) {
      throw new LocalPilotTurnPersistenceError();
    }
    return Object.freeze({
      requestId,
      text: validInputText(parsed[2], LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES),
    });
  } catch (error) {
    if (error instanceof LocalPilotTurnPersistenceError) throw error;
    throw new LocalPilotTurnPersistenceError();
  }
}

function derivedTurnId(requestId: string, fingerprint: string): string {
  const timestamp = `${requestId.slice(0, 8)}${requestId.slice(9, 13)}`;
  const randomA = fingerprint.slice(0, 3);
  const randomB = fingerprint.slice(3, 19);
  const firstRandomBNibble = Number.parseInt(randomB[0] ?? '', 16);
  if (
    timestamp.length !== 12 ||
    randomA.length !== 3 ||
    randomB.length !== 16 ||
    !Number.isInteger(firstRandomBNibble)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const variant = ((firstRandomBNibble & 0x3) | 0x8).toString(16);
  const remainingRandomB = randomB.slice(1);
  const turnId =
    `${timestamp.slice(0, 8)}-${timestamp.slice(8)}-7${randomA}-` +
    `${variant}${remainingRandomB.slice(0, 3)}-${remainingRandomB.slice(3)}`;
  if (!OPAQUE_ID_PATTERN.test(turnId)) throw new LocalPilotTurnPersistenceError();
  return turnId;
}

function validPaf2Ciphertext(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new LocalPilotTurnPersistenceError();
  const envelope = Buffer.from(value);
  const keyIdLength = envelope[4];
  if (
    envelope.byteLength < PAF2_MINIMUM_BYTES ||
    envelope.byteLength > MAX_CIPHERTEXT_BYTES ||
    !envelope.subarray(0, PAF2_MAGIC.byteLength).equals(PAF2_MAGIC) ||
    keyIdLength === undefined ||
    keyIdLength < 1 ||
    keyIdLength > PAF2_KEY_ID_MAX_BYTES ||
    envelope.byteLength < 4 + 1 + keyIdLength + 12 + 16
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const keyIdBytes = envelope.subarray(5, 5 + keyIdLength);
  const keyId = keyIdBytes.toString('ascii');
  if (
    keyIdBytes.byteLength !== Buffer.byteLength(keyId, 'ascii') ||
    !Buffer.from(keyId, 'ascii').equals(keyIdBytes) ||
    !PAF2_KEY_ID_PATTERN.test(keyId)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return new Uint8Array(envelope);
}

function canonicalTimestamp(value: unknown): string {
  if (!(value instanceof Date)) throw new LocalPilotTurnPersistenceError();
  const parsed = new Date(value.valueOf());
  if (Number.isNaN(parsed.valueOf())) throw new LocalPilotTurnPersistenceError();
  return parsed.toISOString();
}

function storedResult(
  input: NormalizedStoreInput,
  reply: string,
  turnId: string,
  createdAt: string,
  replayed: boolean,
): StoredLocalPilotTurn {
  return Object.freeze({
    turnId,
    requestId: input.requestId,
    householdId: input.principal.householdId,
    memberId: input.principal.memberId,
    visibility: 'member_private' as const,
    request: input.request,
    reply,
    createdAt,
    replayed,
  });
}

function constantTimeTextEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  try {
    return constantTimeBytesEqual(leftBytes, rightBytes);
  } finally {
    leftBytes.fill(0);
    rightBytes.fill(0);
  }
}

function constantTimeBytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  const maximum = Math.max(left.byteLength, right.byteLength, 1);
  const paddedLeft = Buffer.alloc(maximum);
  const paddedRight = Buffer.alloc(maximum);
  try {
    paddedLeft.set(left);
    paddedRight.set(right);
    return timingSafeEqual(paddedLeft, paddedRight) && left.byteLength === right.byteLength;
  } finally {
    paddedLeft.fill(0);
    paddedRight.fill(0);
  }
}
