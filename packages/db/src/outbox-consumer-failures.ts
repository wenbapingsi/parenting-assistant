import type { HouseholdTransactionPort, Queryable } from './index.js';
import { OutboxValidationError } from './outbox.js';
import { requireHouseholdScope } from './scope.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const CONSUMER_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/u;
const QUEUE_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/u;
const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_.-]{2,127}\.v[1-9][0-9]*$/u;
const CONSUMER_FAILURE_ERROR_CODES = new Set([
  'QUEUE_DEPENDENCY_UNAVAILABLE',
  'QUEUE_EVENT_NOT_FOUND',
  'QUEUE_EVENT_NOT_AUTHORIZED',
  'QUEUE_HANDLER_EXCEPTION',
  'QUEUE_HANDLER_PERMANENT_FAILURE',
  'QUEUE_HANDLER_RETRYABLE_FAILURE',
  'QUEUE_HANDLER_RESULT_INVALID',
  'QUEUE_HANDLER_TIMEOUT',
  'QUEUE_WORKER_ABORTED',
  'QUEUE_WORKER_STALLED',
]);

export type OutboxConsumerFailureKind = 'retryable' | 'permanent';
export type OutboxConsumerFailureStatus = 'retrying' | 'dead';

export interface RecordOutboxConsumerFailureInput {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly consumerName: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly kind: OutboxConsumerFailureKind;
  readonly errorCode: string;
}

export interface ClearOutboxConsumerFailureInput {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly consumerName: string;
}

export interface OutboxConsumerFailureState {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly consumerName: string;
  readonly status: OutboxConsumerFailureStatus;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly errorCode: string;
  readonly firstFailedAt: string;
  readonly lastFailedAt: string;
  readonly updatedAt: string;
}

export interface OutboxConsumerAlreadyConsumed {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly consumerName: string;
  readonly status: 'consumed';
}

export type OutboxConsumerFailureRecordResult =
  OutboxConsumerFailureState | OutboxConsumerAlreadyConsumed;

export interface OutboxConsumerFailureRecorder {
  recordFailure(
    input: RecordOutboxConsumerFailureInput,
  ): Promise<OutboxConsumerFailureRecordResult>;
}

interface FailureRow {
  readonly household_id: string;
  readonly outbox_event_id: string;
  readonly consumer_name: string;
  readonly status: OutboxConsumerFailureStatus;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly error_code: string;
  readonly first_failed_at: Date | string;
  readonly last_failed_at: Date | string;
  readonly updated_at: Date | string;
}

/**
 * Durable, payload-free consumer failure state. A higher attempt may replace a
 * retrying row, and an equal attempt may only upgrade it to dead. A dead row is
 * terminal and cannot be downgraded by a stale BullMQ delivery.
 */
export class OutboxConsumerFailureRepository implements OutboxConsumerFailureRecorder {
  constructor(private readonly transactions: HouseholdTransactionPort) {}

  async recordFailure(
    input: RecordOutboxConsumerFailureInput,
  ): Promise<OutboxConsumerFailureRecordResult> {
    const normalized = normalizeRecordInput(input);
    const status: OutboxConsumerFailureStatus =
      normalized.kind === 'permanent' || normalized.attempt >= normalized.maxAttempts
        ? 'dead'
        : 'retrying';
    return this.transactions.withHouseholdTransaction(
      normalized.householdId,
      async (transaction) => {
        await lockConsumableEvent(transaction, normalized);
        if (await hasConsumptionReceipt(transaction, normalized)) {
          await deleteFailure(transaction, normalized);
          return Object.freeze({
            householdId: normalized.householdId,
            outboxEventId: normalized.outboxEventId,
            consumerName: normalized.consumerName,
            status: 'consumed' as const,
          });
        }

        const recorded = await transaction.query<FailureRow>(
          `INSERT INTO outbox_consumer_failures
           (household_id, outbox_event_id, consumer_name, status,
            attempt_count, max_attempts, error_code,
            first_failed_at, last_failed_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 statement_timestamp(), statement_timestamp(), statement_timestamp())
         ON CONFLICT (household_id, outbox_event_id, consumer_name) DO UPDATE
         SET status = EXCLUDED.status,
             attempt_count = EXCLUDED.attempt_count,
             max_attempts = EXCLUDED.max_attempts,
             error_code = EXCLUDED.error_code,
             last_failed_at = statement_timestamp(),
             updated_at = statement_timestamp()
         WHERE outbox_consumer_failures.status = 'retrying'
           AND (
             EXCLUDED.attempt_count > outbox_consumer_failures.attempt_count
             OR (
               EXCLUDED.attempt_count = outbox_consumer_failures.attempt_count
               AND EXCLUDED.status = 'dead'
             )
           )
         RETURNING household_id, outbox_event_id, consumer_name, status,
                   attempt_count, max_attempts, error_code,
                   first_failed_at, last_failed_at, updated_at`,
          [
            normalized.householdId,
            normalized.outboxEventId,
            normalized.consumerName,
            status,
            normalized.attempt,
            normalized.maxAttempts,
            normalized.errorCode,
          ],
        );
        const row = recorded.rows[0] ?? (await selectFailure(transaction, normalized));
        if (row === undefined) {
          throw new OutboxValidationError('consumer failure state could not be recorded');
        }
        await transaction.query(
          `UPDATE outbox_events
         SET last_error_code = NULL,
             last_error_summary = NULL,
             last_failed_at = NULL,
             updated_at = clock_timestamp()
         WHERE household_id = $1
           AND id = $2
           AND last_error_code = 'CONSUMER_RECEIPT_MISSING'`,
          [normalized.householdId, normalized.outboxEventId],
        );
        return mapFailure(row);
      },
    );
  }

  async clearFailure(input: ClearOutboxConsumerFailureInput): Promise<boolean> {
    const normalized = normalizeReference(input);
    return this.transactions.withHouseholdTransaction(
      normalized.householdId,
      async (transaction) => {
        await lockEvent(transaction, normalized);
        const cleared = await deleteFailure(transaction, normalized);
        if (cleared) {
          await transaction.query(
            `UPDATE outbox_events
           SET reconciliation_attempt_count = 0,
               last_reconciled_at = NULL,
               last_error_code = CASE
                 WHEN last_error_code = 'CONSUMER_RECEIPT_MISSING' THEN NULL
                 ELSE last_error_code
               END,
               last_error_summary = CASE
                 WHEN last_error_code = 'CONSUMER_RECEIPT_MISSING' THEN NULL
                 ELSE last_error_summary
               END,
               last_failed_at = CASE
                 WHEN last_error_code = 'CONSUMER_RECEIPT_MISSING' THEN NULL
                 ELSE last_failed_at
               END,
               updated_at = clock_timestamp()
           WHERE household_id = $1 AND id = $2`,
            [normalized.householdId, normalized.outboxEventId],
          );
        }
        return cleared;
      },
    );
  }

  async listOperatorFailures(
    householdId: string,
    limit = 50,
  ): Promise<readonly OutboxConsumerFailureState[]> {
    const scope = validatedHouseholdId(householdId);
    const boundedLimit = boundedInteger(limit, 1, 100, 'limit');
    return this.transactions.withHouseholdTransaction(scope, async (transaction) => {
      const result = await transaction.query<FailureRow>(
        `SELECT household_id, outbox_event_id, consumer_name, status,
                attempt_count, max_attempts, error_code,
                first_failed_at, last_failed_at, updated_at
         FROM outbox_consumer_failures
         WHERE household_id = $1
         ORDER BY (status = 'dead') DESC, last_failed_at DESC,
                  outbox_event_id, consumer_name
         LIMIT $2`,
        [scope, boundedLimit],
      );
      return Object.freeze(result.rows.map(mapFailure));
    });
  }
}

async function lockEvent(
  transaction: Queryable,
  input: ClearOutboxConsumerFailureInput,
): Promise<void> {
  const result = await transaction.query(
    `SELECT id
     FROM outbox_events
     WHERE household_id = $1 AND id = $2
     FOR UPDATE`,
    [input.householdId, input.outboxEventId],
  );
  if (result.rows[0] === undefined) {
    throw new OutboxValidationError('consumer failure event is unavailable in the household');
  }
}

async function lockConsumableEvent(
  transaction: Queryable,
  input: RecordOutboxConsumerFailureInput,
): Promise<void> {
  const result = await transaction.query(
    `SELECT id
     FROM outbox_events
     WHERE household_id = $1
       AND id = $2
       AND queue_name = $3
       AND event_name = $4
       AND status IN ('publishing', 'published', 'publish_uncertain')
     FOR UPDATE`,
    [input.householdId, input.outboxEventId, input.queueName, input.eventName],
  );
  if (result.rows[0] === undefined) {
    throw new OutboxValidationError(
      'consumer failure event is unavailable on the authorized route',
    );
  }
}

async function hasConsumptionReceipt(
  transaction: Queryable,
  input: ClearOutboxConsumerFailureInput,
): Promise<boolean> {
  const result = await transaction.query(
    `SELECT 1
     FROM outbox_consumptions
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  return result.rows[0] !== undefined;
}

async function selectFailure(
  transaction: Queryable,
  input: ClearOutboxConsumerFailureInput,
): Promise<FailureRow | undefined> {
  const result = await transaction.query<FailureRow>(
    `SELECT household_id, outbox_event_id, consumer_name, status,
            attempt_count, max_attempts, error_code,
            first_failed_at, last_failed_at, updated_at
     FROM outbox_consumer_failures
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  return result.rows[0];
}

async function deleteFailure(
  transaction: Queryable,
  input: ClearOutboxConsumerFailureInput,
): Promise<boolean> {
  const result = await transaction.query(
    `DELETE FROM outbox_consumer_failures
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  if (result.rowCount !== null && result.rowCount > 1) {
    throw new OutboxValidationError('consumer failure cleanup was not uniquely scoped');
  }
  return result.rowCount === 1;
}

function normalizeRecordInput(
  input: RecordOutboxConsumerFailureInput,
): RecordOutboxConsumerFailureInput {
  const reference = normalizeReference(input);
  const attempt = boundedInteger(input.attempt, 1, 25, 'attempt');
  const maxAttempts = boundedInteger(input.maxAttempts, 1, 25, 'maxAttempts');
  if (attempt > maxAttempts) {
    throw new OutboxValidationError('attempt must not exceed maxAttempts');
  }
  if (input.kind !== 'retryable' && input.kind !== 'permanent') {
    throw new OutboxValidationError('consumer failure kind is invalid');
  }
  if (!CONSUMER_FAILURE_ERROR_CODES.has(input.errorCode)) {
    throw new OutboxValidationError('consumer failure errorCode is invalid');
  }
  if (!QUEUE_NAME_PATTERN.test(input.queueName)) {
    throw new OutboxValidationError('consumer failure queueName is invalid');
  }
  if (!EVENT_NAME_PATTERN.test(input.eventName)) {
    throw new OutboxValidationError('consumer failure eventName is invalid');
  }
  return Object.freeze({
    ...reference,
    attempt,
    maxAttempts,
    kind: input.kind,
    errorCode: input.errorCode,
    queueName: input.queueName,
    eventName: input.eventName,
  });
}

function normalizeReference(
  input: ClearOutboxConsumerFailureInput,
): ClearOutboxConsumerFailureInput {
  const householdId = validatedHouseholdId(input.householdId);
  if (!UUID_V7_PATTERN.test(input.outboxEventId)) {
    throw new OutboxValidationError('outboxEventId must be a canonical UUIDv7');
  }
  if (!CONSUMER_NAME_PATTERN.test(input.consumerName)) {
    throw new OutboxValidationError('consumerName is invalid');
  }
  return Object.freeze({
    householdId,
    outboxEventId: input.outboxEventId,
    consumerName: input.consumerName,
  });
}

function validatedHouseholdId(householdId: string): string {
  const scope = requireHouseholdScope(householdId);
  if (!UUID_V7_PATTERN.test(scope)) {
    throw new OutboxValidationError('householdId must be a canonical UUIDv7');
  }
  return scope;
}

function boundedInteger(value: number, minimum: number, maximum: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new OutboxValidationError(`${field} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

function mapFailure(row: FailureRow): OutboxConsumerFailureState {
  return Object.freeze({
    householdId: row.household_id,
    outboxEventId: row.outbox_event_id,
    consumerName: row.consumer_name,
    status: row.status,
    attempt: row.attempt_count,
    maxAttempts: row.max_attempts,
    errorCode: row.error_code,
    firstFailedAt: isoTimestamp(row.first_failed_at),
    lastFailedAt: isoTimestamp(row.last_failed_at),
    updatedAt: isoTimestamp(row.updated_at),
  });
}

function isoTimestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.valueOf())) {
    throw new OutboxValidationError('consumer failure timestamp is invalid');
  }
  return date.toISOString();
}
