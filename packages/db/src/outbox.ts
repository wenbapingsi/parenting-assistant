import { createHash, randomBytes } from 'node:crypto';

import type { Queryable, TransactionPort } from './index.js';
import { requireHouseholdScope } from './scope.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const QUEUE_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_.-]{2,127}\.v[1-9][0-9]*$/;
const AGGREGATE_TYPE_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const CONSUMER_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
const MAX_PAYLOAD_BYTES = 16_384;

export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export type JsonObject = Readonly<{ [key: string]: JsonValue }>;

export type OutboxStatus =
  'pending' | 'publishing' | 'published' | 'retry_wait' | 'dead' | 'failed_permanent';

export class OutboxValidationError extends Error {
  readonly code = 'OUTBOX_VALIDATION_FAILED';

  constructor(message: string) {
    super(message);
    this.name = 'OutboxValidationError';
  }
}

export class OutboxIdempotencyConflictError extends Error {
  readonly code = 'OUTBOX_IDEMPOTENCY_CONFLICT';

  constructor() {
    super('The outbox idempotency key already represents a different event');
    this.name = 'OutboxIdempotencyConflictError';
  }
}

export interface EnqueueOutboxEventInput {
  readonly id: string;
  readonly householdId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly idempotencyKey: string;
  readonly payload: JsonObject;
  readonly maxAttempts?: number;
  readonly availableAt?: Date;
}

export interface EnqueuedOutboxEvent {
  readonly id: string;
  readonly householdId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly idempotencyKey: string;
  readonly payloadFingerprint: string;
  readonly status: OutboxStatus;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly availableAt: string;
  readonly createdAt: string;
}

export interface EnqueueOutboxEventResult {
  readonly deduplicated: boolean;
  readonly event: EnqueuedOutboxEvent;
}

export interface OutboxLease {
  readonly eventId: string;
  readonly householdId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly leaseOwner: string;
  readonly leaseToken: string;
  readonly leasedUntil: string;
}

export interface ClaimOutboxOptions {
  readonly householdId: string;
  readonly queueName: string;
  readonly workerId: string;
  readonly limit?: number;
  readonly leaseMs?: number;
}

export interface OutboxFailure {
  readonly kind: 'retryable' | 'permanent';
  readonly errorCode: string;
  /** Must be an operator-safe category summary, never an exception or payload excerpt. */
  readonly operatorSafeSummary: string;
  readonly retryAfterMs?: number;
}

export interface RecoveredLeaseCount {
  readonly retryWait: number;
  readonly dead: number;
}

export interface OperatorVisibleOutboxFailure {
  readonly eventId: string;
  readonly householdId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly status: 'dead' | 'failed_permanent';
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly errorCode: string | undefined;
  readonly operatorSafeSummary: string | undefined;
  readonly lastFailedAt: string | undefined;
  readonly updatedAt: string;
}

interface StoredEventRow {
  readonly id: string;
  readonly household_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly idempotency_key: string;
  readonly payload_fingerprint: string;
  readonly status: OutboxStatus;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly available_at: Date | string;
  readonly created_at: Date | string;
}

interface LeaseRow {
  readonly id: string;
  readonly household_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly lease_owner: string;
  readonly lease_token: string;
  readonly leased_until: Date | string;
}

interface StatusRow {
  readonly status: OutboxStatus;
}

interface OperatorFailureRow {
  readonly id: string;
  readonly household_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly status: 'dead' | 'failed_permanent';
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly last_error_code: string | null;
  readonly last_error_summary: string | null;
  readonly last_failed_at: Date | string | null;
  readonly updated_at: Date | string;
}

/**
 * PostgreSQL transactional-outbox repository.
 *
 * Bind this repository to the transaction client that performs the domain
 * write. Calling enqueue on a pool outside that transaction does not provide
 * atomic domain-write/outbox semantics.
 */
export class OutboxRepository {
  constructor(private readonly db: Queryable) {}

  async enqueue(input: EnqueueOutboxEventInput): Promise<EnqueueOutboxEventResult> {
    const normalized = normalizeEnqueueInput(input);
    const inserted = await this.db.query<StoredEventRow>(
      `INSERT INTO outbox_events
        (id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
         idempotency_key, payload_fingerprint, payload, max_attempts, available_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)
       ON CONFLICT (household_id, idempotency_key) DO NOTHING
       RETURNING id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
                 idempotency_key, payload_fingerprint, status, attempt_count, max_attempts,
                 available_at, created_at`,
      [
        normalized.id,
        normalized.householdId,
        normalized.queueName,
        normalized.eventName,
        normalized.aggregateType,
        normalized.aggregateId,
        normalized.idempotencyKey,
        normalized.payloadFingerprint,
        normalized.canonicalPayload,
        normalized.maxAttempts,
        normalized.availableAt,
      ],
    );
    const insertedRow = inserted.rows[0];
    if (insertedRow !== undefined) {
      return Object.freeze({ deduplicated: false, event: mapStoredEvent(insertedRow) });
    }

    const existing = await this.db.query<StoredEventRow>(
      `SELECT id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
              idempotency_key, payload_fingerprint, status, attempt_count, max_attempts,
              available_at, created_at
       FROM outbox_events
       WHERE household_id = $1 AND idempotency_key = $2`,
      [normalized.householdId, normalized.idempotencyKey],
    );
    const existingRow = existing.rows[0];
    if (existingRow === undefined || !sameLogicalEvent(existingRow, normalized)) {
      throw new OutboxIdempotencyConflictError();
    }
    return Object.freeze({ deduplicated: true, event: mapStoredEvent(existingRow) });
  }

  async recoverExpiredLeases(householdId: string, queueName: string): Promise<RecoveredLeaseCount> {
    const scope = requireHouseholdScope(householdId);
    assertUuidV7(scope, 'householdId');
    assertPattern(queueName, QUEUE_NAME_PATTERN, 'queueName');
    const recovered = await this.db.query<StatusRow>(
      `UPDATE outbox_events
       SET status = CASE WHEN attempt_count >= max_attempts THEN 'dead' ELSE 'retry_wait' END,
           available_at = clock_timestamp(),
           lease_owner = NULL,
           lease_token = NULL,
           leased_until = NULL,
           last_error_code = 'WORKER_LEASE_EXPIRED',
           last_error_summary = 'Worker lease expired before acknowledgement',
           last_failed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE household_id = $1
         AND queue_name = $2
         AND status = 'publishing'
         AND leased_until <= clock_timestamp()
       RETURNING status`,
      [scope, queueName],
    );
    let retryWait = 0;
    let dead = 0;
    for (const row of recovered.rows) {
      if (row.status === 'dead') {
        dead += 1;
      } else if (row.status === 'retry_wait') {
        retryWait += 1;
      }
    }
    return Object.freeze({ retryWait, dead });
  }

  async claimBatch(options: ClaimOutboxOptions): Promise<readonly OutboxLease[]> {
    const normalized = normalizeClaimOptions(options);
    const leaseToken = randomBytes(32).toString('hex');
    const claimed = await this.db.query<LeaseRow>(
      `WITH candidates AS (
         SELECT id
         FROM outbox_events
         WHERE household_id = $1
           AND queue_name = $2
           AND status IN ('pending', 'retry_wait')
           AND available_at <= clock_timestamp()
           AND attempt_count < max_attempts
         ORDER BY available_at, created_at, id
         FOR UPDATE SKIP LOCKED
         LIMIT $3
       )
       UPDATE outbox_events AS event
       SET status = 'publishing',
           attempt_count = event.attempt_count + 1,
           lease_owner = $4,
           lease_token = $5,
           leased_until = clock_timestamp() + ($6::integer * interval '1 millisecond'),
           updated_at = clock_timestamp()
       FROM candidates
       WHERE event.id = candidates.id
       RETURNING event.id, event.household_id, event.queue_name, event.event_name,
                 event.attempt_count, event.max_attempts, event.lease_owner,
                 event.lease_token, event.leased_until`,
      [
        normalized.householdId,
        normalized.queueName,
        normalized.limit,
        normalized.workerId,
        leaseToken,
        normalized.leaseMs,
      ],
    );
    return Object.freeze(claimed.rows.map(mapLease));
  }

  async markPublished(lease: OutboxLease): Promise<boolean> {
    validateLease(lease);
    const result = await this.db.query(
      `UPDATE outbox_events
       SET status = 'published',
           lease_owner = NULL,
           lease_token = NULL,
           leased_until = NULL,
           last_error_code = NULL,
           last_error_summary = NULL,
           published_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE household_id = $1
         AND id = $2
         AND status = 'publishing'
         AND lease_owner = $3
         AND lease_token = $4
         AND leased_until > clock_timestamp()`,
      [lease.householdId, lease.eventId, lease.leaseOwner, lease.leaseToken],
    );
    return result.rowCount === 1;
  }

  async recordFailure(
    lease: OutboxLease,
    failure: OutboxFailure,
    retryAt: Date,
  ): Promise<OutboxStatus | undefined> {
    validateLease(lease);
    validateFailure(failure);
    const normalizedRetryAt = validDate(retryAt, 'retryAt');
    const result = await this.db.query<StatusRow>(
      `UPDATE outbox_events
       SET status = CASE
             WHEN $5 = 'permanent' THEN 'failed_permanent'
             WHEN attempt_count >= max_attempts THEN 'dead'
             ELSE 'retry_wait'
           END,
           available_at = CASE
             WHEN $5 = 'retryable' AND attempt_count < max_attempts
               THEN GREATEST($8::timestamptz, clock_timestamp())
             ELSE available_at
           END,
           lease_owner = NULL,
           lease_token = NULL,
           leased_until = NULL,
           last_error_code = $6,
           last_error_summary = $7,
           last_failed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE household_id = $1
         AND id = $2
         AND status = 'publishing'
         AND lease_owner = $3
         AND lease_token = $4
         AND leased_until > clock_timestamp()
       RETURNING status`,
      [
        lease.householdId,
        lease.eventId,
        lease.leaseOwner,
        lease.leaseToken,
        failure.kind,
        failure.errorCode,
        failure.operatorSafeSummary,
        normalizedRetryAt,
      ],
    );
    return result.rows[0]?.status;
  }

  async listTerminalFailures(
    householdId: string,
    limit = 50,
  ): Promise<readonly OperatorVisibleOutboxFailure[]> {
    const scope = requireHouseholdScope(householdId);
    assertUuidV7(scope, 'householdId');
    const normalizedLimit = boundedInteger(limit, 1, 100, 'limit');
    const result = await this.db.query<OperatorFailureRow>(
      `SELECT id, household_id, queue_name, event_name, status, attempt_count,
              max_attempts, last_error_code, last_error_summary, last_failed_at, updated_at
       FROM outbox_events
       WHERE household_id = $1 AND status IN ('dead', 'failed_permanent')
       ORDER BY updated_at DESC, id DESC
       LIMIT $2`,
      [scope, normalizedLimit],
    );
    return Object.freeze(result.rows.map(mapOperatorFailure));
  }
}

export interface MinimalOutboxQueueJob {
  /** Stable queue idempotency key. It is always the canonical outbox event ID. */
  readonly id: string;
  readonly type: string;
  readonly payload: {
    readonly householdId: string;
    readonly outboxEventId: string;
  };
}

export interface OutboxQueuePublishResult {
  readonly outcome: 'published' | 'duplicate';
}

export interface OutboxQueuePort {
  publish(queueName: string, job: MinimalOutboxQueueJob): Promise<OutboxQueuePublishResult>;
}

export type OutboxFailureClassifier = (error: unknown) => OutboxFailure;

export interface PublishAvailableOptions {
  readonly repository: OutboxRepository;
  readonly queue: OutboxQueuePort;
  readonly householdId: string;
  readonly queueName: string;
  readonly workerId: string;
  readonly limit?: number;
  readonly leaseMs?: number;
  readonly baseRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly now?: () => Date;
  readonly classifyFailure?: OutboxFailureClassifier;
}

export interface PublishAvailableResult {
  readonly claimed: number;
  readonly published: number;
  readonly duplicate: number;
  readonly retryWait: number;
  readonly dead: number;
  readonly failedPermanent: number;
  readonly leaseLost: number;
  readonly recovered: RecoveredLeaseCount;
}

/**
 * Claims one queue class and publishes ID-only jobs. If the process crashes
 * after queue acceptance but before markPublished, lease recovery republishes
 * the same job ID and the queue must return `duplicate`.
 */
export async function publishAvailable(
  options: PublishAvailableOptions,
): Promise<PublishAvailableResult> {
  const baseRetryDelayMs = boundedInteger(
    options.baseRetryDelayMs ?? 1_000,
    1,
    3_600_000,
    'baseRetryDelayMs',
  );
  const maxRetryDelayMs = boundedInteger(
    options.maxRetryDelayMs ?? 300_000,
    baseRetryDelayMs,
    86_400_000,
    'maxRetryDelayMs',
  );
  const clock = options.now ?? (() => new Date());
  const classifyFailure = options.classifyFailure ?? defaultFailureClassifier;
  const recovered = await options.repository.recoverExpiredLeases(
    options.householdId,
    options.queueName,
  );
  const claimed = await options.repository.claimBatch({
    householdId: options.householdId,
    queueName: options.queueName,
    workerId: options.workerId,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
  });
  const counters = {
    published: 0,
    duplicate: 0,
    retryWait: 0,
    dead: 0,
    failedPermanent: 0,
    leaseLost: 0,
  };

  await Promise.all(
    claimed.map(async (lease) => {
      const job: MinimalOutboxQueueJob = Object.freeze({
        id: lease.eventId,
        type: lease.eventName,
        payload: Object.freeze({
          householdId: lease.householdId,
          outboxEventId: lease.eventId,
        }),
      });
      let published: OutboxQueuePublishResult;
      try {
        published = await options.queue.publish(lease.queueName, job);
        if (published.outcome !== 'published' && published.outcome !== 'duplicate') {
          throw new OutboxValidationError('queue publisher returned an invalid outcome');
        }
      } catch (error) {
        const failure = classifyFailure(error);
        validateFailure(failure);
        const delayMs = retryDelayMs(
          lease.attemptCount,
          baseRetryDelayMs,
          maxRetryDelayMs,
          failure.retryAfterMs,
        );
        const now = validDate(clock(), 'clock');
        const retryAt = new Date(now.valueOf() + delayMs);
        const status = await options.repository.recordFailure(lease, failure, retryAt);
        if (status === undefined) {
          counters.leaseLost += 1;
        } else if (status === 'retry_wait') {
          counters.retryWait += 1;
        } else if (status === 'dead') {
          counters.dead += 1;
        } else if (status === 'failed_permanent') {
          counters.failedPermanent += 1;
        }
        return;
      }

      // Once the queue may have accepted a job, never rewrite the row as a
      // publish failure. An acknowledgement error is recovered by lease expiry
      // and replay with the same queue job ID.
      try {
        const acknowledged = await options.repository.markPublished(lease);
        if (!acknowledged) {
          counters.leaseLost += 1;
        } else if (published.outcome === 'duplicate') {
          counters.duplicate += 1;
        } else {
          counters.published += 1;
        }
      } catch {
        counters.leaseLost += 1;
      }
    }),
  );

  return Object.freeze({ claimed: claimed.length, ...counters, recovered });
}

export interface ConsumeOutboxOnceInput {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly consumerName: string;
}

export type ConsumeOutboxOnceResult = 'processed' | 'duplicate';

/**
 * The receipt and handler database writes commit together. The handler must
 * use the supplied transaction and must not perform non-idempotent external
 * effects; those belong in another outbox event.
 */
export class IdempotentOutboxConsumer {
  constructor(private readonly transactions: TransactionPort) {}

  async consumeOnce(
    input: ConsumeOutboxOnceInput,
    handler: (transaction: Queryable) => Promise<void>,
  ): Promise<ConsumeOutboxOnceResult> {
    const householdId = requireHouseholdScope(input.householdId);
    assertUuidV7(householdId, 'householdId');
    assertUuidV7(input.outboxEventId, 'outboxEventId');
    assertPattern(input.consumerName, CONSUMER_NAME_PATTERN, 'consumerName');

    return this.transactions.withTransaction(async (transaction) => {
      const receipt = await transaction.query(
        `INSERT INTO outbox_consumptions (household_id, outbox_event_id, consumer_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (household_id, consumer_name, outbox_event_id) DO NOTHING`,
        [householdId, input.outboxEventId, input.consumerName],
      );
      if (receipt.rowCount !== 1) {
        return 'duplicate';
      }
      await handler(transaction);
      return 'processed';
    });
  }
}

interface NormalizedEnqueueInput {
  readonly id: string;
  readonly householdId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly idempotencyKey: string;
  readonly canonicalPayload: string;
  readonly payloadFingerprint: string;
  readonly maxAttempts: number;
  readonly availableAt: Date;
}

function normalizeEnqueueInput(input: EnqueueOutboxEventInput): NormalizedEnqueueInput {
  const householdId = requireHouseholdScope(input.householdId);
  assertUuidV7(input.id, 'id');
  assertUuidV7(householdId, 'householdId');
  assertUuidV7(input.aggregateId, 'aggregateId');
  assertPattern(input.queueName, QUEUE_NAME_PATTERN, 'queueName');
  assertPattern(input.eventName, EVENT_NAME_PATTERN, 'eventName');
  assertPattern(input.aggregateType, AGGREGATE_TYPE_PATTERN, 'aggregateType');
  assertPattern(input.idempotencyKey, IDEMPOTENCY_KEY_PATTERN, 'idempotencyKey');
  const canonicalPayload = canonicalizeJson(input.payload);
  if (Buffer.byteLength(canonicalPayload, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw new OutboxValidationError('payload exceeds the 16384-byte outbox limit');
  }
  const payloadFingerprint = createHash('sha256').update(canonicalPayload).digest('hex');
  return Object.freeze({
    id: input.id,
    householdId,
    queueName: input.queueName,
    eventName: input.eventName,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    idempotencyKey: input.idempotencyKey,
    canonicalPayload,
    payloadFingerprint,
    maxAttempts: boundedInteger(input.maxAttempts ?? 5, 1, 25, 'maxAttempts'),
    availableAt: validDate(input.availableAt ?? new Date(), 'availableAt'),
  });
}

function normalizeClaimOptions(options: ClaimOutboxOptions): Required<ClaimOutboxOptions> {
  const householdId = requireHouseholdScope(options.householdId);
  assertUuidV7(householdId, 'householdId');
  assertPattern(options.queueName, QUEUE_NAME_PATTERN, 'queueName');
  assertPattern(options.workerId, CONSUMER_NAME_PATTERN, 'workerId');
  return Object.freeze({
    householdId,
    queueName: options.queueName,
    workerId: options.workerId,
    limit: boundedInteger(options.limit ?? 25, 1, 100, 'limit'),
    leaseMs: boundedInteger(options.leaseMs ?? 30_000, 1_000, 900_000, 'leaseMs'),
  });
}

function validateLease(lease: OutboxLease): void {
  const householdId = requireHouseholdScope(lease.householdId);
  assertUuidV7(householdId, 'householdId');
  assertUuidV7(lease.eventId, 'eventId');
  assertPattern(lease.queueName, QUEUE_NAME_PATTERN, 'queueName');
  assertPattern(lease.eventName, EVENT_NAME_PATTERN, 'eventName');
  assertPattern(lease.leaseOwner, CONSUMER_NAME_PATTERN, 'leaseOwner');
  const attemptCount = boundedInteger(lease.attemptCount, 1, 25, 'attemptCount');
  const maxAttempts = boundedInteger(lease.maxAttempts, 1, 25, 'maxAttempts');
  if (attemptCount > maxAttempts) {
    throw new OutboxValidationError('attemptCount must not exceed maxAttempts');
  }
  if (!/^[0-9a-f]{64}$/.test(lease.leaseToken)) {
    throw new OutboxValidationError('leaseToken is invalid');
  }
  validDate(new Date(lease.leasedUntil), 'leasedUntil');
}

function validateFailure(failure: OutboxFailure): void {
  if (failure.kind !== 'retryable' && failure.kind !== 'permanent') {
    throw new OutboxValidationError('failure kind is invalid');
  }
  assertPattern(failure.errorCode, ERROR_CODE_PATTERN, 'errorCode');
  const summary = failure.operatorSafeSummary;
  if (summary.length < 1 || summary.length > 240 || containsControlCharacter(summary)) {
    throw new OutboxValidationError('operatorSafeSummary must be 1-240 printable characters');
  }
  if (failure.retryAfterMs !== undefined) {
    boundedInteger(failure.retryAfterMs, 0, 86_400_000, 'retryAfterMs');
  }
}

function sameLogicalEvent(row: StoredEventRow, input: NormalizedEnqueueInput): boolean {
  return (
    row.household_id === input.householdId &&
    row.queue_name === input.queueName &&
    row.event_name === input.eventName &&
    row.aggregate_type === input.aggregateType &&
    row.aggregate_id === input.aggregateId &&
    row.idempotency_key === input.idempotencyKey &&
    row.payload_fingerprint === input.payloadFingerprint
  );
}

function mapStoredEvent(row: StoredEventRow): EnqueuedOutboxEvent {
  return Object.freeze({
    id: row.id,
    householdId: row.household_id,
    queueName: row.queue_name,
    eventName: row.event_name,
    aggregateType: row.aggregate_type,
    aggregateId: row.aggregate_id,
    idempotencyKey: row.idempotency_key,
    payloadFingerprint: row.payload_fingerprint,
    status: row.status,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    availableAt: toIsoTimestamp(row.available_at, 'available_at'),
    createdAt: toIsoTimestamp(row.created_at, 'created_at'),
  });
}

function mapLease(row: LeaseRow): OutboxLease {
  return Object.freeze({
    eventId: row.id,
    householdId: row.household_id,
    queueName: row.queue_name,
    eventName: row.event_name,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    leaseOwner: row.lease_owner,
    leaseToken: row.lease_token,
    leasedUntil: toIsoTimestamp(row.leased_until, 'leased_until'),
  });
}

function mapOperatorFailure(row: OperatorFailureRow): OperatorVisibleOutboxFailure {
  return Object.freeze({
    eventId: row.id,
    householdId: row.household_id,
    queueName: row.queue_name,
    eventName: row.event_name,
    status: row.status,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    errorCode: row.last_error_code ?? undefined,
    operatorSafeSummary: row.last_error_summary ?? undefined,
    lastFailedAt:
      row.last_failed_at === null
        ? undefined
        : toIsoTimestamp(row.last_failed_at, 'last_failed_at'),
    updatedAt: toIsoTimestamp(row.updated_at, 'updated_at'),
  });
}

function canonicalizeJson(value: JsonValue, seen: WeakSet<object> = new WeakSet()): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new OutboxValidationError('payload numbers must be finite');
    }
    return JSON.stringify(value);
  }
  if (seen.has(value)) {
    throw new OutboxValidationError('payload must not contain circular references');
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items = value as readonly JsonValue[];
      return `[${items.map((item) => canonicalizeJson(item, seen)).join(',')}]`;
    }
    const prototype = Object.getPrototypeOf(value) as object | null;
    if (prototype !== Object.prototype && prototype !== null) {
      throw new OutboxValidationError('payload objects must be plain JSON objects');
    }
    const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalizeJson(item, seen)}`)
      .join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

function toIsoTimestamp(value: Date | string, field: string): string {
  return validDate(value instanceof Date ? value : new Date(value), field).toISOString();
}

function validDate(value: Date, field: string): Date {
  if (!Number.isFinite(value.valueOf())) {
    throw new OutboxValidationError(`${field} must be a valid date`);
  }
  return value;
}

function assertUuidV7(value: string, field: string): void {
  if (!UUID_V7_PATTERN.test(value)) {
    throw new OutboxValidationError(`${field} must be a canonical UUIDv7`);
  }
}

function assertPattern(value: string, pattern: RegExp, field: string): void {
  if (!pattern.test(value)) {
    throw new OutboxValidationError(`${field} is invalid`);
  }
}

function boundedInteger(value: number, minimum: number, maximum: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new OutboxValidationError(`${field} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

function containsControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)) {
      return true;
    }
  }
  return false;
}

function retryDelayMs(
  attemptCount: number,
  baseDelayMs: number,
  maximumDelayMs: number,
  requestedDelayMs: number | undefined,
): number {
  if (requestedDelayMs !== undefined) {
    return Math.min(maximumDelayMs, requestedDelayMs);
  }
  return Math.min(maximumDelayMs, baseDelayMs * 2 ** Math.max(0, attemptCount - 1));
}

function defaultFailureClassifier(): OutboxFailure {
  return Object.freeze({
    kind: 'retryable',
    errorCode: 'QUEUE_PUBLISH_EXCEPTION',
    operatorSafeSummary: 'Queue publisher returned an unclassified exception',
  });
}
