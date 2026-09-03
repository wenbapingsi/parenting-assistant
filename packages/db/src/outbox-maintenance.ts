import { randomBytes } from 'node:crypto';

import type { Queryable } from './index.js';
import {
  OutboxValidationError,
  finalizeOutboxQueuePublication,
  type OutboxLease,
  type OutboxQueuePort,
  type OutboxQueuePublishResult,
  type OutboxRepository,
  type RecoveredLeaseCount,
  validateOutboxQueuePublishResult,
} from './outbox.js';

const QUEUE_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/u;
const CONSUMER_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/u;
const WORKER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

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

export interface ServiceOutboxClaimOptions {
  readonly queueName: string;
  readonly workerId: string;
  readonly limit?: number;
  readonly leaseMs?: number;
}

export interface ServicePublishedReconciliationOptions extends ServiceOutboxClaimOptions {
  readonly consumerName: string;
  /** Server-clock grace period; callers cannot inject an absolute timestamp. */
  readonly graceMs?: number;
  readonly maxReconciliations?: number;
}

/**
 * Service-role maintenance for all households. It returns only canonical IDs,
 * queue/event names, and fencing metadata; event payloads remain in PostgreSQL.
 */
export class PgOutboxMaintenanceRepository {
  constructor(private readonly db: Queryable) {}

  async recoverExpiredPublisherLeases(
    queueName: string,
    limit = 100,
  ): Promise<RecoveredLeaseCount> {
    const queue = machineName(queueName, QUEUE_NAME_PATTERN, 'queueName');
    const boundedLimit = boundedInteger(limit, 1, 500, 'limit');
    const result = await this.db.query<{ readonly status: 'published' | 'publish_uncertain' }>(
      `WITH household_candidates AS MATERIALIZED (
         SELECT household.id AS household_id, event.id
         FROM outbox_events AS event
         JOIN households AS household
           ON household.id = event.household_id
          AND household.status = 'active'
         WHERE event.queue_name = $1
           AND event.status = 'publishing'
           AND event.leased_until <= clock_timestamp()
         ORDER BY household.id, event.leased_until, event.id
         FOR UPDATE OF household SKIP LOCKED
         LIMIT $2
       ), candidates AS (
         SELECT event.household_id, event.id
         FROM household_candidates AS selected
         JOIN outbox_events AS event
           ON event.household_id = selected.household_id
          AND event.id = selected.id
         WHERE event.status = 'publishing'
           AND event.leased_until <= clock_timestamp()
         ORDER BY event.household_id, event.leased_until, event.id
         FOR UPDATE OF event SKIP LOCKED
         LIMIT $2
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
             WHEN event.publisher_lease_kind = 'reconcile'
               THEN 'QUEUE_RECONCILIATION_FAILED'
             ELSE 'PUBLISH_ACK_UNCERTAIN'
           END,
           last_error_summary = CASE
             WHEN event.publisher_lease_kind = 'reconcile'
               THEN 'Queue reconciliation lease expired before observation'
             ELSE 'Publisher lease expired before durable acknowledgement'
           END,
           last_failed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       FROM candidates
       WHERE event.household_id = candidates.household_id
         AND event.id = candidates.id
         AND event.status = 'publishing'
         AND event.leased_until <= clock_timestamp()
       RETURNING event.status`,
      [queue, boundedLimit],
    );
    return Object.freeze({
      publishUncertain: result.rows.filter((row) => row.status === 'publish_uncertain').length,
    });
  }

  async claimPublishable(options: ServiceOutboxClaimOptions): Promise<readonly OutboxLease[]> {
    const normalized = normalizeServiceClaim(options);
    const leaseToken = randomBytes(32).toString('hex');
    const result = await this.db.query<LeaseRow>(
      `WITH household_candidates AS MATERIALIZED (
         SELECT household.id AS household_id, event.id
         FROM outbox_events AS event
         JOIN households AS household
           ON household.id = event.household_id
          AND household.status = 'active'
         WHERE event.queue_name = $1
           AND event.status IN ('pending', 'publish_uncertain', 'retry_wait')
           AND event.available_at <= clock_timestamp()
           AND event.attempt_count < event.max_attempts
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
         )
         ORDER BY household.id, event.available_at, event.created_at, event.id
         FOR UPDATE OF household SKIP LOCKED
         LIMIT $2
       ), candidates AS (
         SELECT event.household_id, event.id
         FROM household_candidates AS selected
         JOIN outbox_events AS event
           ON event.household_id = selected.household_id
          AND event.id = selected.id
         WHERE event.status IN ('pending', 'publish_uncertain', 'retry_wait')
           AND event.available_at <= clock_timestamp()
           AND event.attempt_count < event.max_attempts
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
           )
         ORDER BY event.household_id, event.available_at, event.created_at, event.id
         FOR UPDATE OF event SKIP LOCKED
         LIMIT $2
       )
       UPDATE outbox_events AS event
       SET status = 'publishing',
           attempt_count = event.attempt_count + 1,
           lease_owner = $3,
           lease_token = $4,
           leased_until = clock_timestamp() + ($5::integer * interval '1 millisecond'),
           publisher_lease_kind = 'publish',
           updated_at = clock_timestamp()
       FROM candidates
       WHERE event.household_id = candidates.household_id
         AND event.id = candidates.id
       RETURNING event.id, event.household_id, event.queue_name, event.event_name,
                 event.attempt_count, event.max_attempts, event.lease_owner,
                 event.lease_token, event.leased_until`,
      [normalized.queueName, normalized.limit, normalized.workerId, leaseToken, normalized.leaseMs],
    );
    return Object.freeze(result.rows.map(mapLease));
  }

  async claimPublishedWithoutConsumption(
    options: ServicePublishedReconciliationOptions,
  ): Promise<readonly OutboxLease[]> {
    const normalized = normalizeServiceReconciliation(options);
    const leaseToken = randomBytes(32).toString('hex');
    const result = await this.db.query<LeaseRow>(
      `WITH household_candidates AS MATERIALIZED (
         SELECT household.id AS household_id, event.id
         FROM outbox_events AS event
         JOIN households AS household
           ON household.id = event.household_id
          AND household.status = 'active'
         WHERE event.queue_name = $1
           AND event.status = 'published'
           AND event.published_at <=
             clock_timestamp() - ($2::integer * interval '1 millisecond')
           AND event.reconciliation_attempt_count < $3
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = event.household_id
               AND consumption.outbox_event_id = event.id
               AND consumption.consumer_name = $4
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
               AND failure.consumer_name = $4
         )
         ORDER BY household.id, event.published_at, event.id
         FOR UPDATE OF household SKIP LOCKED
         LIMIT $5
       ), candidates AS (
         SELECT event.household_id, event.id
         FROM household_candidates AS selected
         JOIN outbox_events AS event
           ON event.household_id = selected.household_id
          AND event.id = selected.id
         WHERE event.status = 'published'
           AND event.published_at <=
             clock_timestamp() - ($2::integer * interval '1 millisecond')
           AND event.reconciliation_attempt_count < $3
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = event.household_id
               AND consumption.outbox_event_id = event.id
               AND consumption.consumer_name = $4
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
               AND failure.consumer_name = $4
           )
         ORDER BY event.household_id, event.published_at, event.id
         FOR UPDATE OF event SKIP LOCKED
         LIMIT $5
       )
       UPDATE outbox_events AS event
       SET status = 'publishing',
           published_at = NULL,
           lease_owner = $6,
           lease_token = $7,
           leased_until = clock_timestamp() + ($8::integer * interval '1 millisecond'),
           publisher_lease_kind = 'reconcile',
           updated_at = clock_timestamp()
       FROM candidates
       WHERE event.household_id = candidates.household_id
         AND event.id = candidates.id
       RETURNING event.id, event.household_id, event.queue_name, event.event_name,
                 event.attempt_count, event.max_attempts, event.lease_owner,
                 event.lease_token, event.leased_until`,
      [
        normalized.queueName,
        normalized.graceMs,
        normalized.maxReconciliations,
        normalized.consumerName,
        normalized.limit,
        normalized.workerId,
        leaseToken,
        normalized.leaseMs,
      ],
    );
    return Object.freeze(result.rows.map(mapLease));
  }

  async flagReceiptGaps(options: ServicePublishedReconciliationOptions): Promise<number> {
    const normalized = normalizeServiceReconciliation(options);
    const result = await this.db.query(
      `WITH household_candidates AS MATERIALIZED (
         SELECT household.id AS household_id, event.id
         FROM outbox_events AS event
         JOIN households AS household
           ON household.id = event.household_id
          AND household.status = 'active'
         WHERE event.queue_name = $1
           AND event.status = 'published'
           AND event.published_at <=
             clock_timestamp() - ($2::integer * interval '1 millisecond')
           AND event.reconciliation_attempt_count >= $3
           AND event.last_error_code IS DISTINCT FROM 'CONSUMER_RECEIPT_MISSING'
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = event.household_id
               AND consumption.outbox_event_id = event.id
               AND consumption.consumer_name = $4
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
               AND failure.consumer_name = $4
         )
         ORDER BY household.id, event.published_at, event.id
         FOR UPDATE OF household SKIP LOCKED
         LIMIT $5
       ), candidates AS (
         SELECT event.household_id, event.id
         FROM household_candidates AS selected
         JOIN outbox_events AS event
           ON event.household_id = selected.household_id
          AND event.id = selected.id
         WHERE event.status = 'published'
           AND event.published_at <=
             clock_timestamp() - ($2::integer * interval '1 millisecond')
           AND event.reconciliation_attempt_count >= $3
           AND event.last_error_code IS DISTINCT FROM 'CONSUMER_RECEIPT_MISSING'
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = event.household_id
               AND consumption.outbox_event_id = event.id
               AND consumption.consumer_name = $4
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumer_failures AS failure
             WHERE failure.household_id = event.household_id
               AND failure.outbox_event_id = event.id
               AND failure.consumer_name = $4
           )
         ORDER BY event.household_id, event.published_at, event.id
         FOR UPDATE OF event SKIP LOCKED
         LIMIT $5
       )
       UPDATE outbox_events AS event
       SET last_error_code = 'CONSUMER_RECEIPT_MISSING',
           last_error_summary = 'Published queue job exhausted receipt reconciliation',
           last_failed_at = clock_timestamp(),
           updated_at = clock_timestamp()
       FROM candidates
       WHERE event.household_id = candidates.household_id
         AND event.id = candidates.id`,
      [
        normalized.queueName,
        normalized.graceMs,
        normalized.maxReconciliations,
        normalized.consumerName,
        normalized.limit,
      ],
    );
    return result.rowCount ?? 0;
  }
}

export interface PublishServiceOutboxOptions extends ServiceOutboxClaimOptions {
  readonly maintenance: PgOutboxMaintenanceRepository;
  readonly outbox: OutboxRepository;
  readonly queue: OutboxQueuePort;
  readonly consumerName: string;
}

export interface PublishServiceOutboxResult {
  readonly claimed: number;
  readonly published: number;
  readonly duplicate: number;
  readonly terminal: number;
  readonly uncertain: number;
  readonly leaseLost: number;
  readonly recovered: RecoveredLeaseCount;
}

export async function publishServiceOutbox(
  options: PublishServiceOutboxOptions,
): Promise<PublishServiceOutboxResult> {
  machineName(options.consumerName, CONSUMER_NAME_PATTERN, 'consumerName');
  const recovered = await options.maintenance.recoverExpiredPublisherLeases(
    options.queueName,
    options.limit ?? 100,
  );
  const leases = await options.maintenance.claimPublishable(options);
  const counters = { published: 0, duplicate: 0, terminal: 0, uncertain: 0, leaseLost: 0 };

  await Promise.all(
    leases.map(async (lease) => {
      let result: OutboxQueuePublishResult;
      try {
        result = validateOutboxQueuePublishResult(
          await options.queue.publish(lease.queueName, {
            id: lease.eventId,
            type: lease.eventName,
            payload: { householdId: lease.householdId, outboxEventId: lease.eventId },
          }),
        );
      } catch {
        const status = await options.outbox.recordFailure(
          lease,
          {
            kind: 'uncertain',
            errorCode: 'QUEUE_PUBLISH_UNCERTAIN',
            operatorSafeSummary: 'Queue acceptance could not be confirmed',
          },
          new Date(),
        );
        if (status === undefined) counters.leaseLost += 1;
        else counters.uncertain += 1;
        return;
      }

      try {
        const outcome = await finalizeOutboxQueuePublication(
          options.outbox,
          lease,
          options.consumerName,
          result,
        );
        if (outcome === undefined) {
          counters.leaseLost += 1;
        } else {
          counters[outcome] += 1;
        }
      } catch {
        // Queue acceptance may already have happened. Lease expiry moves this
        // attempt to publish_uncertain and reuses the same stable job ID.
        counters.leaseLost += 1;
      }
    }),
  );

  return Object.freeze({ claimed: leases.length, ...counters, recovered });
}

export interface ReconcileServiceOutboxOptions extends ServicePublishedReconciliationOptions {
  readonly maintenance: PgOutboxMaintenanceRepository;
  readonly outbox: OutboxRepository;
  readonly queue: OutboxQueuePort;
}

export interface ReconcileServiceOutboxResult {
  readonly claimed: number;
  readonly republished: number;
  readonly duplicate: number;
  readonly terminal: number;
  readonly publishUncertain: number;
  readonly leaseLost: number;
  readonly flagged: number;
}

export async function reconcileServiceOutbox(
  options: ReconcileServiceOutboxOptions,
): Promise<ReconcileServiceOutboxResult> {
  const flagged = await options.maintenance.flagReceiptGaps(options);
  const leases = await options.maintenance.claimPublishedWithoutConsumption(options);
  const counters = {
    republished: 0,
    duplicate: 0,
    terminal: 0,
    publishUncertain: 0,
    leaseLost: 0,
  };

  await Promise.all(
    leases.map(async (lease) => {
      let result: OutboxQueuePublishResult;
      try {
        result = validateOutboxQueuePublishResult(
          await options.queue.publish(lease.queueName, {
            id: lease.eventId,
            type: lease.eventName,
            payload: { householdId: lease.householdId, outboxEventId: lease.eventId },
          }),
        );
      } catch {
        try {
          const finalized = await options.outbox.finalizePublishedReconciliation(
            lease,
            options.consumerName,
            undefined,
          );
          if (finalized === undefined) counters.leaseLost += 1;
          else if (finalized === 'terminal') counters.terminal += 1;
          else if (finalized === 'consumed') counters.duplicate += 1;
          else counters.publishUncertain += 1;
        } catch {
          counters.leaseLost += 1;
        }
        return;
      }

      try {
        const finalized = await options.outbox.finalizePublishedReconciliation(
          lease,
          options.consumerName,
          result,
        );
        if (finalized === undefined) {
          counters.leaseLost += 1;
        } else if (finalized === 'terminal') {
          counters.terminal += 1;
        } else if (
          finalized === 'consumed' ||
          finalized === 'observed_runnable' ||
          result.outcome === 'duplicate'
        ) {
          counters.duplicate += 1;
        } else if (finalized === 'reconciled') {
          counters.republished += 1;
        } else {
          counters.publishUncertain += 1;
        }
      } catch {
        counters.leaseLost += 1;
      }
    }),
  );

  return Object.freeze({ claimed: leases.length, ...counters, flagged });
}

function normalizeServiceClaim(
  options: ServiceOutboxClaimOptions,
): Required<ServiceOutboxClaimOptions> {
  return Object.freeze({
    queueName: machineName(options.queueName, QUEUE_NAME_PATTERN, 'queueName'),
    workerId: machineName(options.workerId, WORKER_ID_PATTERN, 'workerId'),
    limit: boundedInteger(options.limit ?? 25, 1, 100, 'limit'),
    leaseMs: boundedInteger(options.leaseMs ?? 30_000, 1_000, 300_000, 'leaseMs'),
  });
}

function normalizeServiceReconciliation(
  options: ServicePublishedReconciliationOptions,
): Required<ServicePublishedReconciliationOptions> {
  const claim = normalizeServiceClaim(options);
  return Object.freeze({
    ...claim,
    consumerName: machineName(options.consumerName, CONSUMER_NAME_PATTERN, 'consumerName'),
    graceMs: boundedInteger(options.graceMs ?? 300_000, 10_000, 86_400_000, 'graceMs'),
    maxReconciliations: boundedInteger(
      options.maxReconciliations ?? 3,
      1,
      10,
      'maxReconciliations',
    ),
  });
}

function machineName(value: string, pattern: RegExp, field: string): string {
  if (!pattern.test(value)) throw new OutboxValidationError(`${field} is invalid`);
  return value;
}

function boundedInteger(value: number, minimum: number, maximum: number, field: string): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new OutboxValidationError(`${field} is outside the allowed range`);
  }
  return value;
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
    leasedUntil: timestamp(row.leased_until),
  });
}

function timestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.valueOf()))
    throw new OutboxValidationError('database timestamp is invalid');
  return date.toISOString();
}
