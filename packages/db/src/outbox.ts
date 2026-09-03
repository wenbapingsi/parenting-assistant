import { createHash, randomBytes } from 'node:crypto';

import type { HouseholdTransactionPort, Queryable } from './index.js';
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
  | 'pending'
  | 'publishing'
  | 'published'
  | 'publish_uncertain'
  | 'retry_wait'
  | 'dead'
  | 'failed_permanent';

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

export interface ClaimPublishedReconciliationOptions extends ClaimOutboxOptions {
  readonly consumerName: string;
  readonly olderThan: Date;
  readonly maxReconciliations?: number;
}

export interface OutboxFailure {
  readonly kind: 'retryable' | 'uncertain' | 'permanent';
  readonly errorCode: string;
  /** Must be an operator-safe category summary, never an exception or payload excerpt. */
  readonly operatorSafeSummary: string;
  readonly retryAfterMs?: number;
}

export interface RecoveredLeaseCount {
  readonly publishUncertain: number;
}

export interface OperatorVisibleOutboxFailure {
  readonly eventId: string;
  readonly householdId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly status: 'published' | 'publish_uncertain' | 'dead' | 'failed_permanent';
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

interface ReconciliationFinalizationRow {
  readonly outcome: PublishedReconciliationFinalization;
}

interface OperatorFailureRow {
  readonly id: string;
  readonly household_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly status: 'published' | 'publish_uncertain' | 'dead' | 'failed_permanent';
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly last_error_code: string | null;
  readonly last_error_summary: string | null;
  readonly last_failed_at: Date | string | null;
  readonly updated_at: Date | string;
}

interface ConsumableEventRow {
  readonly id: string;
  readonly household_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly payload: unknown;
  readonly payload_fingerprint: string;
  readonly status: OutboxStatus;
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
      `WITH active_household AS MATERIALIZED (
         SELECT household.id
         FROM households AS household
         WHERE household.id = $1
           AND household.status = 'active'
         FOR UPDATE OF household
       )
       UPDATE outbox_events AS event
       SET status = CASE
             WHEN event.publisher_lease_kind = 'reconcile' THEN 'published'
             ELSE 'publish_uncertain'
           END,
           available_at = clock_timestamp(),
           lease_owner = NULL,
           lease_token = NULL,
           leased_until = NULL,
           publisher_lease_kind = NULL,
           published_at = CASE
             WHEN event.publisher_lease_kind = 'reconcile' THEN clock_timestamp()
             ELSE NULL
           END,
           last_error_code = CASE
             WHEN event.publisher_lease_kind = 'reconcile' THEN 'QUEUE_RECONCILIATION_FAILED'
             ELSE 'PUBLISH_ACK_UNCERTAIN'
           END,
           last_error_summary = CASE
             WHEN event.publisher_lease_kind = 'reconcile'
               THEN 'Queue reconciliation lease expired before observation'
             ELSE 'Publisher lease expired before durable acknowledgement'
           END,
           last_failed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       FROM active_household AS household
       WHERE event.household_id = household.id
         AND event.queue_name = $2
         AND event.status = 'publishing'
         AND event.leased_until <= clock_timestamp()
       RETURNING event.status`,
      [scope, queueName],
    );
    return Object.freeze({
      publishUncertain: recovered.rows.filter((row) => row.status === 'publish_uncertain').length,
    });
  }

  async claimBatch(options: ClaimOutboxOptions): Promise<readonly OutboxLease[]> {
    const normalized = normalizeClaimOptions(options);
    const leaseToken = randomBytes(32).toString('hex');
    const claimed = await this.db.query<LeaseRow>(
      `WITH active_household AS MATERIALIZED (
         SELECT household.id
         FROM households AS household
         WHERE household.id = $1
           AND household.status = 'active'
         FOR UPDATE OF household
       ), candidates AS (
         SELECT event.id
         FROM outbox_events AS event
         JOIN active_household AS household
           ON household.id = event.household_id
         WHERE event.household_id = $1
           AND event.queue_name = $2
           AND event.status IN ('pending', 'publish_uncertain', 'retry_wait')
           AND event.available_at <= clock_timestamp()
           AND event.attempt_count < event.max_attempts
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
           )
         ORDER BY event.available_at, event.created_at, event.id
         FOR UPDATE OF event SKIP LOCKED
         LIMIT $3
       )
       UPDATE outbox_events AS event
       SET status = 'publishing',
           attempt_count = event.attempt_count + 1,
           lease_owner = $4,
           lease_token = $5,
           leased_until = clock_timestamp() + ($6::integer * interval '1 millisecond'),
           publisher_lease_kind = 'publish',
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

  /**
   * Reclaims rows which PostgreSQL recorded as published but whose expected
   * consumer receipt is still absent after a grace period. The stable outbox ID
   * remains the queue job ID, so a Redis loss can be repaired without creating a
   * second logical job.
   */
  async claimPublishedWithoutConsumption(
    options: ClaimPublishedReconciliationOptions,
  ): Promise<readonly OutboxLease[]> {
    const normalized = normalizeReconciliationOptions(options);
    const leaseToken = randomBytes(32).toString('hex');
    const claimed = await this.db.query<LeaseRow>(
      `WITH active_household AS MATERIALIZED (
         SELECT household.id
         FROM households AS household
         WHERE household.id = $1
           AND household.status = 'active'
         FOR UPDATE OF household
       ), candidates AS (
         SELECT event.id
         FROM outbox_events AS event
         JOIN active_household AS household
           ON household.id = event.household_id
         WHERE event.household_id = $1
           AND event.queue_name = $2
           AND event.status = 'published'
           AND event.published_at <= $3
           AND event.reconciliation_attempt_count < $4
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = event.household_id
               AND consumption.outbox_event_id = event.id
               AND consumption.consumer_name = $5
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
               AND failure.consumer_name = $5
           )
         ORDER BY event.published_at, event.id
         FOR UPDATE OF event SKIP LOCKED
         LIMIT $6
       )
       UPDATE outbox_events AS event
       SET status = 'publishing',
           published_at = NULL,
           lease_owner = $7,
           lease_token = $8,
           leased_until = clock_timestamp() + ($9::integer * interval '1 millisecond'),
           publisher_lease_kind = 'reconcile',
           updated_at = clock_timestamp()
       FROM candidates
       WHERE event.id = candidates.id
       RETURNING event.id, event.household_id, event.queue_name, event.event_name,
                 event.attempt_count, event.max_attempts, event.lease_owner,
                 event.lease_token, event.leased_until`,
      [
        normalized.householdId,
        normalized.queueName,
        normalized.olderThan,
        normalized.maxReconciliations,
        normalized.consumerName,
        normalized.limit,
        normalized.workerId,
        leaseToken,
        normalized.leaseMs,
      ],
    );
    return Object.freeze(claimed.rows.map(mapLease));
  }

  /**
   * Finalizes one exact reconciliation lease from a trusted queue observation.
   * Claiming does not consume reconciliation budget: only a newly re-added
   * absent job (`published`) or an observed completed job increments it.
   */
  async finalizePublishedReconciliation(
    lease: OutboxLease,
    consumerName: string,
    queueResult: OutboxQueuePublishResult | undefined,
  ): Promise<PublishedReconciliationFinalization | undefined> {
    validateLease(lease);
    assertPattern(consumerName, CONSUMER_NAME_PATTERN, 'consumerName');
    const observation = reconciliationObservation(queueResult);
    const terminalAttempt =
      queueResult?.retainedState === 'failed' ? Math.max(1, queueResult.attemptsMade) : 1;
    const terminalMaxAttempts =
      queueResult?.retainedState === 'failed' ? queueResult.maxAttempts : 1;
    const result = await this.db.query<ReconciliationFinalizationRow>(
      `WITH locked AS MATERIALIZED (
         SELECT event.household_id, event.id
         FROM outbox_events AS event
         WHERE event.household_id = $1
           AND event.id = $2
           AND event.queue_name = $3
           AND event.event_name = $4
           AND event.status = 'publishing'
           AND event.attempt_count = $5
           AND event.max_attempts = $6
           AND event.lease_owner = $7
           AND event.lease_token = $8
           AND event.leased_until > clock_timestamp()
           AND (event.publisher_lease_kind = 'reconcile' OR $10 = 'failed')
         FOR UPDATE
       ), receipt AS MATERIALIZED (
         SELECT 1
         FROM outbox_consumptions AS consumption
         JOIN locked
           ON locked.household_id = consumption.household_id
          AND locked.id = consumption.outbox_event_id
         WHERE consumption.consumer_name = $9
         LIMIT 1
       ), existing_failure AS MATERIALIZED (
         SELECT 1
         FROM outbox_consumer_failures AS failure
         JOIN locked
           ON locked.household_id = failure.household_id
          AND locked.id = failure.outbox_event_id
         WHERE failure.consumer_name = $9
         LIMIT 1
       ), deleted_failure AS (
         DELETE FROM outbox_consumer_failures AS failure
         USING locked
         WHERE failure.household_id = locked.household_id
           AND failure.outbox_event_id = locked.id
           AND failure.consumer_name = $9
           AND EXISTS (SELECT 1 FROM receipt)
         RETURNING 1
       ), written_failure AS (
         INSERT INTO outbox_consumer_failures
           (household_id, outbox_event_id, consumer_name, status,
            attempt_count, max_attempts, error_code,
            first_failed_at, last_failed_at, updated_at)
         SELECT locked.household_id, locked.id, $9, 'dead', $11, $12,
                'QUEUE_REPAIR_TERMINAL', statement_timestamp(),
                statement_timestamp(), statement_timestamp()
         FROM locked
         WHERE $10 = 'failed'
           AND NOT EXISTS (SELECT 1 FROM receipt)
         ON CONFLICT (household_id, outbox_event_id, consumer_name) DO UPDATE
         SET status = 'dead',
             attempt_count = GREATEST(
               outbox_consumer_failures.attempt_count,
               EXCLUDED.attempt_count
             ),
             max_attempts = GREATEST(
               outbox_consumer_failures.max_attempts,
               EXCLUDED.max_attempts
             ),
             error_code = 'QUEUE_REPAIR_TERMINAL',
             last_failed_at = statement_timestamp(),
             updated_at = statement_timestamp()
         RETURNING 1
       ), updated AS (
         UPDATE outbox_events AS event
         SET status = 'published',
             published_at = clock_timestamp(),
             lease_owner = NULL,
             lease_token = NULL,
             leased_until = NULL,
             publisher_lease_kind = NULL,
             reconciliation_attempt_count = CASE
               WHEN EXISTS (SELECT 1 FROM receipt) THEN 0
               WHEN $10 = 'counted'
                AND NOT EXISTS (SELECT 1 FROM existing_failure)
                AND NOT EXISTS (SELECT 1 FROM written_failure)
                 THEN event.reconciliation_attempt_count + 1
               ELSE event.reconciliation_attempt_count
             END,
             last_reconciled_at = CASE
               WHEN EXISTS (SELECT 1 FROM receipt) THEN NULL
               WHEN $10 = 'counted'
                AND NOT EXISTS (SELECT 1 FROM existing_failure)
                AND NOT EXISTS (SELECT 1 FROM written_failure)
                 THEN clock_timestamp()
               ELSE event.last_reconciled_at
             END,
             last_error_code = CASE
               WHEN EXISTS (SELECT 1 FROM receipt) THEN NULL
               WHEN (
                 EXISTS (SELECT 1 FROM existing_failure)
                 OR EXISTS (SELECT 1 FROM written_failure)
               ) AND event.last_error_code = 'CONSUMER_RECEIPT_MISSING' THEN NULL
               WHEN $10 = 'unconfirmed' THEN 'QUEUE_RECONCILIATION_FAILED'
               ELSE event.last_error_code
             END,
             last_error_summary = CASE
               WHEN EXISTS (SELECT 1 FROM receipt) THEN NULL
               WHEN (
                 EXISTS (SELECT 1 FROM existing_failure)
                 OR EXISTS (SELECT 1 FROM written_failure)
               ) AND event.last_error_code = 'CONSUMER_RECEIPT_MISSING' THEN NULL
               WHEN $10 = 'unconfirmed'
                 THEN 'Queue reconciliation outcome could not be confirmed'
               ELSE event.last_error_summary
             END,
             last_failed_at = CASE
               WHEN EXISTS (SELECT 1 FROM receipt) THEN NULL
               WHEN $10 = 'unconfirmed' THEN clock_timestamp()
               ELSE event.last_failed_at
             END,
             updated_at = clock_timestamp()
         FROM locked
         WHERE event.household_id = locked.household_id
           AND event.id = locked.id
         RETURNING 1
       )
       SELECT CASE
         WHEN EXISTS (SELECT 1 FROM receipt) THEN 'consumed'
         WHEN EXISTS (SELECT 1 FROM existing_failure)
           OR EXISTS (SELECT 1 FROM written_failure) THEN 'terminal'
         WHEN $10 = 'runnable' THEN 'observed_runnable'
         WHEN $10 = 'counted' THEN 'reconciled'
         ELSE 'unconfirmed'
       END AS outcome
       FROM updated`,
      [
        lease.householdId,
        lease.eventId,
        lease.queueName,
        lease.eventName,
        lease.attemptCount,
        lease.maxAttempts,
        lease.leaseOwner,
        lease.leaseToken,
        consumerName,
        observation,
        terminalAttempt,
        terminalMaxAttempts,
      ],
    );
    const outcome = result.rows[0]?.outcome;
    return outcome === undefined ? undefined : validatedReconciliationFinalization(outcome);
  }

  async flagPublishedReconciliationExhausted(
    options: ClaimPublishedReconciliationOptions,
  ): Promise<number> {
    const normalized = normalizeReconciliationOptions(options);
    const failed = await this.db.query(
      `WITH active_household AS MATERIALIZED (
         SELECT household.id
         FROM households AS household
         WHERE household.id = $1
           AND household.status = 'active'
         FOR UPDATE OF household
       ), candidates AS (
         SELECT event.id
         FROM outbox_events AS event
         JOIN active_household AS household
           ON household.id = event.household_id
         WHERE event.household_id = $1
           AND event.queue_name = $2
           AND event.status = 'published'
           AND event.published_at <= $3
           AND event.reconciliation_attempt_count >= $4
           AND event.last_error_code IS DISTINCT FROM 'CONSUMER_RECEIPT_MISSING'
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = event.household_id
               AND consumption.outbox_event_id = event.id
               AND consumption.consumer_name = $5
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
               AND failure.consumer_name = $5
           )
         ORDER BY event.published_at, event.id
         FOR UPDATE OF event SKIP LOCKED
         LIMIT $6
       )
       UPDATE outbox_events AS event
       SET last_error_code = 'CONSUMER_RECEIPT_MISSING',
           last_error_summary = 'Published queue job exhausted receipt reconciliation',
           last_failed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       FROM candidates
       WHERE event.id = candidates.id`,
      [
        normalized.householdId,
        normalized.queueName,
        normalized.olderThan,
        normalized.maxReconciliations,
        normalized.consumerName,
        normalized.limit,
      ],
    );
    return failed.rowCount ?? 0;
  }

  async markPublished(lease: OutboxLease): Promise<boolean> {
    validateLease(lease);
    const result = await this.db.query(
      `UPDATE outbox_events
       SET status = 'published',
           lease_owner = NULL,
           lease_token = NULL,
           leased_until = NULL,
           publisher_lease_kind = NULL,
           last_error_code = NULL,
           last_error_summary = NULL,
           last_failed_at = NULL,
           published_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE household_id = $1
         AND id = $2
         AND status = 'publishing'
         AND publisher_lease_kind = 'publish'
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
             WHEN $5 = 'uncertain' THEN 'publish_uncertain'
             WHEN attempt_count >= max_attempts THEN 'dead'
             ELSE 'retry_wait'
           END,
           available_at = CASE
             WHEN $5 IN ('retryable', 'uncertain')
               AND ($5 = 'uncertain' OR attempt_count < max_attempts)
               THEN GREATEST($8::timestamptz, clock_timestamp())
             ELSE available_at
           END,
           lease_owner = NULL,
           lease_token = NULL,
           leased_until = NULL,
           publisher_lease_kind = NULL,
           last_error_code = $6,
           last_error_summary = $7,
           last_failed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE household_id = $1
         AND id = $2
         AND status = 'publishing'
         AND publisher_lease_kind = 'publish'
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

  async listOperatorIssues(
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
       WHERE household_id = $1
         AND (
           status IN ('dead', 'failed_permanent')
           OR (status = 'publish_uncertain' AND attempt_count >= max_attempts)
           OR (status = 'published' AND last_error_code = 'CONSUMER_RECEIPT_MISSING')
         )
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

export type OutboxQueueRetainedState = 'waiting' | 'delayed' | 'active' | 'completed' | 'failed';

export interface OutboxQueuePublishResult {
  /** `terminal` means Redis retained the exact canonical job in failed state. */
  readonly outcome: 'published' | 'duplicate' | 'terminal';
  readonly retainedState: OutboxQueueRetainedState;
  readonly attemptsMade: number;
  readonly maxAttempts: number;
}

export type PublishedReconciliationFinalization =
  'consumed' | 'observed_runnable' | 'reconciled' | 'terminal' | 'unconfirmed';

/** Persists queue acceptance, including an exact durable dead record for a retained failed job. */
export async function finalizeOutboxQueuePublication(
  repository: OutboxRepository,
  lease: OutboxLease,
  consumerName: string,
  result: OutboxQueuePublishResult,
): Promise<'published' | 'duplicate' | 'terminal' | undefined> {
  const validated = validateOutboxQueuePublishResult(result);
  if (validated.retainedState !== 'failed') {
    return (await repository.markPublished(lease)) ? validated.outcome : undefined;
  }
  const finalized = await repository.finalizePublishedReconciliation(
    lease,
    consumerName,
    validated,
  );
  if (finalized === 'terminal') return 'terminal';
  if (finalized === 'consumed') return 'duplicate';
  return undefined;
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
  readonly consumerName: string;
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
  readonly terminal: number;
  readonly publishUncertain: number;
  readonly retryWait: number;
  readonly dead: number;
  readonly failedPermanent: number;
  readonly leaseLost: number;
  readonly recovered: RecoveredLeaseCount;
}

export interface ReconcilePublishedOptions {
  readonly repository: OutboxRepository;
  readonly queue: OutboxQueuePort;
  readonly householdId: string;
  readonly queueName: string;
  readonly consumerName: string;
  readonly workerId: string;
  readonly olderThan: Date;
  readonly limit?: number;
  readonly leaseMs?: number;
  readonly maxReconciliations?: number;
}

export interface ReconcilePublishedResult {
  readonly claimed: number;
  readonly republished: number;
  readonly duplicate: number;
  readonly terminal: number;
  readonly leaseLost: number;
  readonly publishFailed: number;
  readonly exhausted: number;
}

/**
 * Claims one queue class and publishes ID-only jobs. If the process crashes
 * after queue acceptance but before markPublished, lease recovery republishes
 * the same job ID and the queue must return `duplicate`.
 */
export async function publishAvailable(
  options: PublishAvailableOptions,
): Promise<PublishAvailableResult> {
  assertPattern(options.consumerName, CONSUMER_NAME_PATTERN, 'consumerName');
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
    terminal: 0,
    publishUncertain: 0,
    retryWait: 0,
    dead: 0,
    failedPermanent: 0,
    leaseLost: 0,
  };

  await Promise.all(
    claimed.map(async (lease) => {
      const job = outboxQueueJob(lease);
      let published: OutboxQueuePublishResult;
      try {
        published = validateOutboxQueuePublishResult(
          await options.queue.publish(lease.queueName, job),
        );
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
        } else if (status === 'publish_uncertain') {
          counters.publishUncertain += 1;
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
        const finalized = await finalizeOutboxQueuePublication(
          options.repository,
          lease,
          options.consumerName,
          published,
        );
        if (finalized === undefined) {
          counters.leaseLost += 1;
        } else if (finalized === 'duplicate') {
          counters.duplicate += 1;
        } else if (finalized === 'terminal') {
          counters.terminal += 1;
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

/**
 * Repairs the durable-published/ephemeral-queue failure window. This is not a
 * replacement for normal publication: run it after a conservative grace period
 * and map each queue to the consumer that commits its PostgreSQL receipt.
 */
export async function reconcilePublishedButUnconsumed(
  options: ReconcilePublishedOptions,
): Promise<ReconcilePublishedResult> {
  const claimOptions: ClaimPublishedReconciliationOptions = {
    householdId: options.householdId,
    queueName: options.queueName,
    consumerName: options.consumerName,
    workerId: options.workerId,
    olderThan: options.olderThan,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
    ...(options.maxReconciliations === undefined
      ? {}
      : { maxReconciliations: options.maxReconciliations }),
  };
  const exhausted = await options.repository.flagPublishedReconciliationExhausted(claimOptions);
  const claimed = await options.repository.claimPublishedWithoutConsumption(claimOptions);
  const counters = {
    republished: 0,
    duplicate: 0,
    terminal: 0,
    leaseLost: 0,
    publishFailed: 0,
  };

  await Promise.all(
    claimed.map(async (lease) => {
      const job = outboxQueueJob(lease);
      let published: OutboxQueuePublishResult;
      try {
        published = validateOutboxQueuePublishResult(
          await options.queue.publish(lease.queueName, job),
        );
      } catch {
        try {
          const finalized = await options.repository.finalizePublishedReconciliation(
            lease,
            options.consumerName,
            undefined,
          );
          if (finalized === undefined) counters.leaseLost += 1;
          else if (finalized === 'terminal') counters.terminal += 1;
          else if (finalized === 'consumed') counters.duplicate += 1;
          else counters.publishFailed += 1;
        } catch {
          counters.leaseLost += 1;
        }
        return;
      }

      try {
        const finalized = await options.repository.finalizePublishedReconciliation(
          lease,
          options.consumerName,
          published,
        );
        if (finalized === undefined) {
          counters.leaseLost += 1;
        } else if (finalized === 'terminal') {
          counters.terminal += 1;
        } else if (
          finalized === 'consumed' ||
          finalized === 'observed_runnable' ||
          published.outcome === 'duplicate'
        ) {
          counters.duplicate += 1;
        } else if (finalized === 'reconciled') {
          counters.republished += 1;
        } else {
          counters.publishFailed += 1;
        }
      } catch {
        counters.leaseLost += 1;
      }
    }),
  );

  return Object.freeze({ claimed: claimed.length, ...counters, exhausted });
}

export interface ConsumeOutboxOnceInput {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly consumerName: string;
}

export interface ConsumableOutboxEvent {
  readonly id: string;
  readonly householdId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload: JsonObject;
}

export type LoadConsumableOutboxEventInput = Readonly<{
  householdId: string;
  outboxEventId: string;
  queueName: string;
  eventName: string;
}>;

/** Loads sensitive event metadata inside the consumer's authorized transaction. */
export class OutboxEventLoader {
  constructor(private readonly db: Queryable) {}

  async load(input: LoadConsumableOutboxEventInput): Promise<ConsumableOutboxEvent> {
    const scope = requireHouseholdScope(input.householdId);
    assertUuidV7(scope, 'householdId');
    assertUuidV7(input.outboxEventId, 'outboxEventId');
    assertPattern(input.queueName, QUEUE_NAME_PATTERN, 'queueName');
    assertPattern(input.eventName, EVENT_NAME_PATTERN, 'eventName');
    const result = await this.db.query<ConsumableEventRow>(
      `SELECT id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
              payload, payload_fingerprint, status
       FROM outbox_events
       WHERE household_id = $1
         AND id = $2
         AND queue_name = $3
         AND event_name = $4
         AND status IN ('publishing', 'published', 'publish_uncertain')
       FOR UPDATE`,
      [scope, input.outboxEventId, input.queueName, input.eventName],
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new OutboxValidationError('outbox event is unavailable in the authorized household');
    }
    const payload = parseJsonObject(row.payload);
    const fingerprint = createHash('sha256').update(canonicalizeJson(payload)).digest('hex');
    if (fingerprint !== row.payload_fingerprint) {
      throw new OutboxValidationError('outbox event payload integrity check failed');
    }
    return Object.freeze({
      id: row.id,
      householdId: row.household_id,
      queueName: row.queue_name,
      eventName: row.event_name,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      payload: Object.freeze(payload),
    });
  }
}

export type ConsumeOutboxOnceResult = 'processed' | 'duplicate';

/**
 * The receipt and handler database writes commit together. The handler must
 * use the supplied transaction and must not perform non-idempotent external
 * effects; those belong in another outbox event.
 */
export class IdempotentOutboxConsumer {
  constructor(private readonly transactions: HouseholdTransactionPort) {}

  async consumeOnce(
    input: ConsumeOutboxOnceInput,
    handler: (event: ConsumableOutboxEvent, transaction: Queryable) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<ConsumeOutboxOnceResult> {
    const householdId = requireHouseholdScope(input.householdId);
    assertUuidV7(householdId, 'householdId');
    const outboxEventId = input.outboxEventId;
    const queueName = input.queueName;
    const eventName = input.eventName;
    const consumerName = input.consumerName;
    assertUuidV7(outboxEventId, 'outboxEventId');
    assertPattern(queueName, QUEUE_NAME_PATTERN, 'queueName');
    assertPattern(eventName, EVENT_NAME_PATTERN, 'eventName');
    assertPattern(consumerName, CONSUMER_NAME_PATTERN, 'consumerName');

    return this.transactions.withHouseholdTransaction(
      householdId,
      async (transaction) => {
        // This validation is intentionally inseparable from first-time receipt
        // insertion. A caller cannot acknowledge an arbitrary outbox ID without
        // proving its household, route, status and payload integrity.
        const event = await new OutboxEventLoader(transaction).load({
          householdId,
          outboxEventId,
          queueName,
          eventName,
        });
        const receipt = await transaction.query(
          `INSERT INTO outbox_consumptions (household_id, outbox_event_id, consumer_name)
           VALUES ($1, $2, $3)
           ON CONFLICT (household_id, consumer_name, outbox_event_id) DO NOTHING`,
          [householdId, outboxEventId, consumerName],
        );
        if (receipt.rowCount !== 1) {
          await clearConsumerFailure(transaction, householdId, outboxEventId, consumerName);
          await normalizeConsumedOutboxStatus(transaction, householdId, outboxEventId);
          return 'duplicate';
        }
        await handler(event, transaction);
        await clearConsumerFailure(transaction, householdId, outboxEventId, consumerName);
        await normalizeConsumedOutboxStatus(transaction, householdId, outboxEventId);
        return 'processed';
      },
      signal === undefined ? {} : { signal },
    );
  }
}

async function clearConsumerFailure(
  transaction: Queryable,
  householdId: string,
  outboxEventId: string,
  consumerName: string,
): Promise<void> {
  const result = await transaction.query(
    `DELETE FROM outbox_consumer_failures
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3`,
    [householdId, outboxEventId, consumerName],
  );
  if (result.rowCount !== null && result.rowCount > 1) {
    throw new OutboxValidationError('consumer failure cleanup was not uniquely scoped');
  }
}

async function normalizeConsumedOutboxStatus(
  transaction: Queryable,
  householdId: string,
  outboxEventId: string,
): Promise<void> {
  const result = await transaction.query(
    `UPDATE outbox_events
     SET status = 'published',
         published_at = COALESCE(published_at, clock_timestamp()),
         lease_owner = NULL,
         lease_token = NULL,
         leased_until = NULL,
         publisher_lease_kind = NULL,
         last_error_code = NULL,
         last_error_summary = NULL,
         last_failed_at = NULL,
         updated_at = clock_timestamp()
     WHERE household_id = $1
       AND id = $2
       AND status IN ('publishing', 'published', 'publish_uncertain')`,
    [householdId, outboxEventId],
  );
  if (result.rowCount !== null && result.rowCount > 1) {
    throw new OutboxValidationError('outbox consumption status update was not uniquely scoped');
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

function normalizeReconciliationOptions(
  options: ClaimPublishedReconciliationOptions,
): Required<ClaimPublishedReconciliationOptions> {
  const claim = normalizeClaimOptions(options);
  assertPattern(options.consumerName, CONSUMER_NAME_PATTERN, 'consumerName');
  return Object.freeze({
    ...claim,
    consumerName: options.consumerName,
    olderThan: validDate(options.olderThan, 'olderThan'),
    maxReconciliations: boundedInteger(
      options.maxReconciliations ?? 3,
      1,
      10,
      'maxReconciliations',
    ),
  });
}

function outboxQueueJob(lease: OutboxLease): MinimalOutboxQueueJob {
  return Object.freeze({
    id: lease.eventId,
    type: lease.eventName,
    payload: Object.freeze({
      householdId: lease.householdId,
      outboxEventId: lease.eventId,
    }),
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
  if (
    failure.kind !== 'retryable' &&
    failure.kind !== 'uncertain' &&
    failure.kind !== 'permanent'
  ) {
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

export function validateOutboxQueuePublishResult(result: unknown): OutboxQueuePublishResult {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    throw new OutboxValidationError('queue publisher returned an invalid outcome');
  }
  const candidate = result as Partial<Record<keyof OutboxQueuePublishResult, unknown>>;
  if (
    candidate.outcome !== 'published' &&
    candidate.outcome !== 'duplicate' &&
    candidate.outcome !== 'terminal'
  ) {
    throw new OutboxValidationError('queue publisher returned an invalid outcome');
  }
  if (
    candidate.retainedState !== 'waiting' &&
    candidate.retainedState !== 'delayed' &&
    candidate.retainedState !== 'active' &&
    candidate.retainedState !== 'completed' &&
    candidate.retainedState !== 'failed'
  ) {
    throw new OutboxValidationError('queue publisher returned an invalid retained state');
  }
  if (typeof candidate.maxAttempts !== 'number' || typeof candidate.attemptsMade !== 'number') {
    throw new OutboxValidationError('queue publisher returned an invalid attempt budget');
  }
  const maxAttempts = boundedInteger(candidate.maxAttempts, 1, 25, 'queue maxAttempts');
  const attemptsMade = boundedInteger(candidate.attemptsMade, 0, maxAttempts, 'queue attemptsMade');
  if (candidate.outcome === 'terminal' && candidate.retainedState !== 'failed') {
    throw new OutboxValidationError('terminal queue outcome is not retained as failed');
  }
  if (
    candidate.outcome === 'published' &&
    candidate.retainedState !== 'waiting' &&
    candidate.retainedState !== 'delayed' &&
    candidate.retainedState !== 'active'
  ) {
    throw new OutboxValidationError('published queue outcome is not runnable');
  }
  return Object.freeze({
    outcome: candidate.outcome,
    retainedState: candidate.retainedState,
    attemptsMade,
    maxAttempts,
  });
}

function reconciliationObservation(
  result: OutboxQueuePublishResult | undefined,
): 'runnable' | 'counted' | 'failed' | 'unconfirmed' {
  if (result === undefined) return 'unconfirmed';
  const validated = validateOutboxQueuePublishResult(result);
  if (validated.retainedState === 'failed') return 'failed';
  if (validated.outcome === 'published' || validated.retainedState === 'completed') {
    return 'counted';
  }
  return 'runnable';
}

function validatedReconciliationFinalization(value: string): PublishedReconciliationFinalization {
  if (
    value !== 'consumed' &&
    value !== 'observed_runnable' &&
    value !== 'reconciled' &&
    value !== 'terminal' &&
    value !== 'unconfirmed'
  ) {
    throw new OutboxValidationError('reconciliation finalization returned an invalid outcome');
  }
  return value;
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
    const entries = Object.entries(value).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalizeJson(item, seen)}`)
      .join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

function parseJsonObject(value: unknown): JsonObject {
  if (!isJsonObject(value)) {
    throw new OutboxValidationError('outbox event payload is not a valid JSON object');
  }
  // PostgreSQL's JSON parser owns this object. Clone through canonical JSON so
  // callers cannot mutate driver-owned nested structures after validation.
  const cloned: unknown = JSON.parse(canonicalizeJson(value));
  if (!isJsonObject(cloned)) {
    throw new OutboxValidationError('outbox event payload is not a valid JSON object');
  }
  return cloned;
}

function isJsonObject(value: unknown): value is JsonObject {
  return isRecord(value) && Object.values(value).every((item) => isJsonValue(item, new WeakSet()));
}

function isJsonValue(value: unknown, seen: WeakSet<object>): value is JsonValue {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return true;
  }
  if (typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.every((item) => isJsonValue(item, seen));
    }
    return isRecord(value) && Object.values(value).every((item) => isJsonValue(item, seen));
  } finally {
    seen.delete(value);
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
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

function defaultFailureClassifier(error: unknown): OutboxFailure {
  const code = safeErrorCode(error);
  if (code === 'QUEUE_JOB_ID_CONFLICT' || code === 'QUEUE_JOB_CONTRACT_INVALID') {
    return Object.freeze({
      kind: 'permanent',
      errorCode: code,
      operatorSafeSummary: 'Queue rejected the canonical outbox job identity',
    });
  }
  return Object.freeze({
    kind: 'uncertain',
    errorCode: 'QUEUE_PUBLISH_UNCERTAIN',
    operatorSafeSummary: 'Queue acceptance could not be confirmed',
  });
}

function safeErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as Readonly<{ code?: unknown }>).code;
  return typeof code === 'string' && ERROR_CODE_PATTERN.test(code) ? code : undefined;
}
