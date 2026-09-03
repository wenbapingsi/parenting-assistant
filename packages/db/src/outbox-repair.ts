import { randomBytes } from 'node:crypto';

import type { Queryable, TransactionPort } from './index.js';
import { OutboxValidationError, type MinimalOutboxQueueJob } from './outbox.js';
import { requireHouseholdScope } from './scope.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const QUEUE_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/u;
const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_.-]{2,127}\.v[1-9][0-9]*$/u;
const CONSUMER_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/u;

export const OUTBOX_REPAIR_SYSTEM_PRINCIPAL = 'system:recovery-worker' as const;

export type RepairQueueState =
  'absent' | 'waiting' | 'delayed' | 'active' | 'completed' | 'failed' | 'unknown';

export type OutboxRepairStatus =
  | 'prepared'
  | 'requeued'
  | 'terminalized'
  | 'observed_consumed'
  | 'observed_runnable'
  | 'manual_review';

export type OutboxRepairStrategy = 'requeue_if_absent' | 'terminalize';

export interface PrepareOutboxRepairInput {
  readonly repairId: string;
  readonly requestId: string;
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly consumerName: string;
  readonly actorKind: 'system';
  readonly actorReference: typeof OUTBOX_REPAIR_SYSTEM_PRINCIPAL;
  readonly repairOwner: typeof OUTBOX_REPAIR_SYSTEM_PRINCIPAL;
  readonly leaseMs?: number;
}

export interface PreparedOutboxRepair {
  readonly repairId: string;
  readonly requestId: string;
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly consumerName: string;
  readonly strategy: OutboxRepairStrategy;
  readonly status: OutboxRepairStatus;
  readonly repairToken: string;
  readonly repairExpiresAt: string | undefined;
  readonly observedQueueState: RepairQueueState | 'not_inspected' | undefined;
  readonly job: MinimalOutboxQueueJob;
}

export interface FinalizeOutboxRepairInput {
  readonly repairId: string;
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly consumerName: string;
  readonly repairToken: string;
  readonly observedQueueState: RepairQueueState;
  /** True only after the exact canonical absent job was accepted by Redis. */
  readonly queueRequeued: boolean;
}

export interface OutboxRepairCandidate {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly queueName: string;
  readonly eventName: string;
  readonly consumerName: string;
  readonly reasonCode: 'CONSUMER_RECEIPT_MISSING' | 'DURABLE_CONSUMER_FAILURE';
}

interface RepairRow {
  readonly id: string;
  readonly request_id: string;
  readonly household_id: string;
  readonly outbox_event_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly consumer_name: string;
  readonly actor_kind: 'system';
  readonly actor_reference: typeof OUTBOX_REPAIR_SYSTEM_PRINCIPAL;
  readonly repair_owner: typeof OUTBOX_REPAIR_SYSTEM_PRINCIPAL;
  readonly lease_ms: number;
  readonly strategy: OutboxRepairStrategy;
  readonly status: OutboxRepairStatus;
  readonly observed_queue_state: RepairQueueState | 'not_inspected' | null;
  readonly repair_token: string;
  readonly repair_expires_at: Date | string | null;
  readonly lease_expired?: boolean | null;
}

interface EventRepairRow {
  readonly id: string;
  readonly household_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly last_error_code: string | null;
}

interface FailureReferenceRow {
  readonly attempt_count: number;
  readonly max_attempts: number;
}

interface RepairCandidateRow {
  readonly household_id: string;
  readonly outbox_event_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly consumer_name: string;
  readonly reason_code: 'CONSUMER_RECEIPT_MISSING' | 'DURABLE_CONSUMER_FAILURE';
  readonly updated_at: Date | string;
}

/**
 * Audited repair state for a PostgreSQL receipt gap. This repository never
 * talks to Redis. Callers must commit prepareRepair, inspect/mutate the exact
 * canonical queue reference, and then fence the observation through finalize.
 */
export class PgOutboxRepairRepository {
  constructor(private readonly transactions: TransactionPort) {}

  async prepareRepair(input: PrepareOutboxRepairInput): Promise<PreparedOutboxRepair> {
    const normalized = normalizePrepare(input);
    return this.transactions.withTransaction(async (transaction) => {
      const event = await lockRepairableEvent(transaction, normalized);
      const existing = await findRepairByRequest(transaction, normalized.requestId);
      if (existing !== undefined) {
        assertSameRepair(existing, normalized);
        if (existing.status === 'prepared' && existing.lease_expired !== false) {
          return mapRepair(await expireRepair(transaction, existing));
        }
        return mapRepair(existing);
      }

      if (await hasReceipt(transaction, normalized)) {
        await clearFailureAndReceiptMarker(transaction, normalized);
        const row = await insertCompletedRepair(transaction, normalized, 'observed_consumed');
        return mapRepair(row);
      }

      const failure = await findFailure(transaction, normalized, true);
      if (event.last_error_code !== 'CONSUMER_RECEIPT_MISSING' && failure === undefined) {
        throw new OutboxValidationError('outbox event has no durable repair condition');
      }

      const active = await findActiveRepair(transaction, normalized);
      if (active !== undefined) {
        if (active.lease_expired !== true) {
          throw new OutboxValidationError('another outbox repair is already active');
        }
        await expireRepair(transaction, active);
      }

      const strategy: OutboxRepairStrategy =
        failure === undefined ? 'requeue_if_absent' : 'terminalize';
      const reasonCode =
        failure === undefined ? 'CONSUMER_RECEIPT_MISSING' : 'DURABLE_CONSUMER_FAILURE';
      const token = randomBytes(32).toString('hex');
      const inserted = await transaction.query<RepairRow>(
        `INSERT INTO outbox_operator_repairs
          (id, request_id, household_id, outbox_event_id, consumer_name,
           queue_name, event_name, actor_kind, actor_reference, reason_code,
           strategy, status, repair_owner, repair_token, lease_ms, repair_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                 $11, 'prepared', $12, $13, $14,
                 clock_timestamp() + ($14::integer * interval '1 millisecond'))
         RETURNING id, request_id, household_id, outbox_event_id, queue_name,
                   event_name, consumer_name, actor_kind, actor_reference,
                   repair_owner, lease_ms, strategy, status,
                   observed_queue_state, repair_token, repair_expires_at`,
        [
          normalized.repairId,
          normalized.requestId,
          normalized.householdId,
          normalized.outboxEventId,
          normalized.consumerName,
          normalized.queueName,
          normalized.eventName,
          normalized.actorKind,
          normalized.actorReference,
          reasonCode,
          strategy,
          normalized.repairOwner,
          token,
          normalized.leaseMs,
        ],
      );
      const row = inserted.rows[0];
      if (row === undefined) throw new OutboxValidationError('outbox repair was not prepared');
      return mapRepair(row);
    });
  }

  async finalizeRepair(input: FinalizeOutboxRepairInput): Promise<PreparedOutboxRepair> {
    const normalized = normalizeFinalize(input);
    return this.transactions.withTransaction(async (transaction) => {
      await lockRepairableEvent(transaction, normalized);
      const repair = await lockRepair(transaction, normalized);
      if (repair.status !== 'prepared') return mapRepair(repair);
      if (repair.lease_expired !== false) {
        throw new OutboxValidationError('outbox repair lease expired before finalization');
      }

      if (await hasReceipt(transaction, normalized)) {
        await clearFailureAndReceiptMarker(transaction, normalized);
        return mapRepair(
          await completeRepair(transaction, repair, 'observed_consumed', 'not_inspected'),
        );
      }

      const failure = await findFailure(transaction, normalized, true);
      if (
        repair.strategy === 'requeue_if_absent' &&
        normalized.observedQueueState === 'absent' &&
        normalized.queueRequeued &&
        failure === undefined
      ) {
        await clearReceiptMarker(transaction, normalized);
        return mapRepair(await completeRepair(transaction, repair, 'requeued', 'absent'));
      }

      if (
        !normalized.queueRequeued &&
        failure === undefined &&
        (normalized.observedQueueState === 'waiting' ||
          normalized.observedQueueState === 'delayed' ||
          normalized.observedQueueState === 'active')
      ) {
        await clearReceiptMarker(transaction, normalized);
        return mapRepair(
          await completeRepair(
            transaction,
            repair,
            'observed_runnable',
            normalized.observedQueueState,
          ),
        );
      }

      const terminalize =
        normalized.observedQueueState === 'failed' ||
        (repair.strategy === 'terminalize' && normalized.observedQueueState === 'absent');
      if (terminalize && !normalized.queueRequeued) {
        await writeTerminalFailure(transaction, normalized, failure);
        await clearReceiptMarker(transaction, normalized);
        return mapRepair(
          await completeRepair(transaction, repair, 'terminalized', normalized.observedQueueState),
        );
      }

      if (normalized.queueRequeued) {
        throw new OutboxValidationError('queue requeue evidence is inconsistent with repair state');
      }
      return mapRepair(
        await completeRepair(transaction, repair, 'manual_review', normalized.observedQueueState),
      );
    });
  }

  async listCandidates(
    queueName: string,
    consumerName: string,
    limit = 50,
  ): Promise<readonly OutboxRepairCandidate[]> {
    const queue = machineName(queueName, QUEUE_NAME_PATTERN, 'queueName');
    const consumer = machineName(consumerName, CONSUMER_NAME_PATTERN, 'consumerName');
    const boundedLimit = boundedInteger(limit, 1, 100, 'limit');
    return this.transactions.withTransaction(async (transaction) => {
      const marker = await transaction.query<RepairCandidateRow>(
        `SELECT event.household_id,
                event.id AS outbox_event_id,
                event.queue_name,
                event.event_name,
                $2::text AS consumer_name,
                'CONSUMER_RECEIPT_MISSING'::text AS reason_code,
                event.updated_at
         FROM outbox_events AS event
         JOIN households AS household
           ON household.id = event.household_id
          AND household.status = 'active'
         WHERE event.queue_name = $1
           AND event.status IN ('published', 'publish_uncertain')
           AND event.last_error_code = 'CONSUMER_RECEIPT_MISSING'
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = event.household_id
               AND consumption.outbox_event_id = event.id
               AND consumption.consumer_name = $2
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_operator_repairs AS repair
             WHERE repair.household_id = event.household_id
               AND repair.outbox_event_id = event.id
               AND repair.consumer_name = $2
               AND repair.status = 'prepared'
               AND repair.repair_expires_at > clock_timestamp()
           )
         ORDER BY event.updated_at, event.household_id, event.id
         LIMIT $3`,
        [queue, consumer, boundedLimit],
      );

      const failure = await transaction.query<RepairCandidateRow>(
        `SELECT event.household_id,
                event.id AS outbox_event_id,
                event.queue_name,
                event.event_name,
                failure.consumer_name,
                'DURABLE_CONSUMER_FAILURE'::text AS reason_code,
                event.updated_at
         FROM outbox_consumer_failures AS failure
         JOIN outbox_events AS event
           ON event.household_id = failure.household_id
          AND event.id = failure.outbox_event_id
         JOIN households AS household
           ON household.id = event.household_id
          AND household.status = 'active'
         WHERE failure.consumer_name = $2
           AND failure.status IN ('retrying', 'dead')
           AND event.queue_name = $1
           AND event.status IN ('published', 'publish_uncertain')
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_consumptions AS consumption
             WHERE consumption.household_id = failure.household_id
               AND consumption.outbox_event_id = failure.outbox_event_id
               AND consumption.consumer_name = failure.consumer_name
           )
           AND NOT EXISTS (
             SELECT 1
             FROM outbox_operator_repairs AS repair
             WHERE repair.household_id = failure.household_id
               AND repair.outbox_event_id = failure.outbox_event_id
               AND repair.consumer_name = failure.consumer_name
               AND repair.status = 'prepared'
               AND repair.repair_expires_at > clock_timestamp()
           )
         ORDER BY event.updated_at, event.household_id, event.id
         LIMIT $3`,
        [queue, consumer, boundedLimit],
      );

      const deduplicated = new Map<string, RepairCandidateRow>();
      for (const row of marker.rows) deduplicated.set(repairCandidateKey(row), row);
      // Durable failure is the conservative reason when both indexed branches
      // discover the same exact route.
      for (const row of failure.rows) deduplicated.set(repairCandidateKey(row), row);
      const rows = [...deduplicated.values()].sort(compareRepairCandidates).slice(0, boundedLimit);
      return Object.freeze(
        rows.map((row) =>
          Object.freeze({
            householdId: row.household_id,
            outboxEventId: row.outbox_event_id,
            queueName: row.queue_name,
            eventName: row.event_name,
            consumerName: row.consumer_name,
            reasonCode: row.reason_code,
          }),
        ),
      );
    });
  }
}

async function lockRepairableEvent(
  transaction: Queryable,
  input: Pick<
    PrepareOutboxRepairInput,
    'householdId' | 'outboxEventId' | 'queueName' | 'eventName'
  >,
): Promise<EventRepairRow> {
  const result = await transaction.query<EventRepairRow>(
    `WITH active_household AS MATERIALIZED (
       SELECT household.id
       FROM households AS household
       WHERE household.id = $1
         AND household.status = 'active'
       FOR UPDATE OF household
     )
     SELECT event.id, event.household_id, event.queue_name, event.event_name,
            event.last_error_code
     FROM active_household AS household
     JOIN outbox_events AS event
       ON event.household_id = household.id
     WHERE event.id = $2
       AND event.queue_name = $3
       AND event.event_name = $4
       AND event.status IN ('published', 'publish_uncertain')
     FOR UPDATE OF event`,
    [input.householdId, input.outboxEventId, input.queueName, input.eventName],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new OutboxValidationError('outbox repair event is unavailable on the exact route');
  }
  return row;
}

async function findRepairByRequest(
  transaction: Queryable,
  requestId: string,
): Promise<RepairRow | undefined> {
  const result = await transaction.query<RepairRow>(
    `SELECT id, request_id, household_id, outbox_event_id, queue_name,
            event_name, consumer_name, actor_kind, actor_reference,
            repair_owner, lease_ms, strategy, status,
            observed_queue_state, repair_token, repair_expires_at,
            repair_expires_at <= clock_timestamp() AS lease_expired
     FROM outbox_operator_repairs
     WHERE request_id = $1
     FOR UPDATE`,
    [requestId],
  );
  return result.rows[0];
}

async function findActiveRepair(
  transaction: Queryable,
  input: Pick<PrepareOutboxRepairInput, 'householdId' | 'outboxEventId' | 'consumerName'>,
): Promise<RepairRow | undefined> {
  const result = await transaction.query<RepairRow>(
    `SELECT id, request_id, household_id, outbox_event_id, queue_name,
            event_name, consumer_name, actor_kind, actor_reference,
            repair_owner, lease_ms, strategy, status,
            observed_queue_state, repair_token, repair_expires_at,
            repair_expires_at <= clock_timestamp() AS lease_expired
     FROM outbox_operator_repairs
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3
       AND status = 'prepared'
     FOR UPDATE`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  return result.rows[0];
}

async function lockRepair(
  transaction: Queryable,
  input: FinalizeOutboxRepairInput,
): Promise<RepairRow> {
  const result = await transaction.query<RepairRow>(
    `SELECT id, request_id, household_id, outbox_event_id, queue_name,
            event_name, consumer_name, actor_kind, actor_reference,
            repair_owner, lease_ms, strategy, status,
            observed_queue_state, repair_token, repair_expires_at,
            repair_expires_at <= clock_timestamp() AS lease_expired
     FROM outbox_operator_repairs
     WHERE id = $1
       AND household_id = $2
       AND outbox_event_id = $3
       AND queue_name = $4
       AND event_name = $5
       AND consumer_name = $6
       AND repair_token = $7
     FOR UPDATE`,
    [
      input.repairId,
      input.householdId,
      input.outboxEventId,
      input.queueName,
      input.eventName,
      input.consumerName,
      input.repairToken,
    ],
  );
  const row = result.rows[0];
  if (row === undefined) throw new OutboxValidationError('outbox repair fence was not found');
  return row;
}

async function hasReceipt(
  transaction: Queryable,
  input: Pick<PrepareOutboxRepairInput, 'householdId' | 'outboxEventId' | 'consumerName'>,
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

async function findFailure(
  transaction: Queryable,
  input: Pick<PrepareOutboxRepairInput, 'householdId' | 'outboxEventId' | 'consumerName'>,
  lock: boolean,
): Promise<FailureReferenceRow | undefined> {
  const result = await transaction.query<FailureReferenceRow>(
    `SELECT attempt_count, max_attempts
     FROM outbox_consumer_failures
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3
     ${lock ? 'FOR UPDATE' : ''}`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  return result.rows[0];
}

async function insertCompletedRepair(
  transaction: Queryable,
  input: Required<PrepareOutboxRepairInput>,
  status: Extract<OutboxRepairStatus, 'observed_consumed'>,
): Promise<RepairRow> {
  const token = randomBytes(32).toString('hex');
  const result = await transaction.query<RepairRow>(
    `INSERT INTO outbox_operator_repairs
      (id, request_id, household_id, outbox_event_id, consumer_name,
       queue_name, event_name, actor_kind, actor_reference, reason_code,
       strategy, status, observed_queue_state, repair_owner, repair_token,
       lease_ms, updated_at, completed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
             'CONSUMER_RECEIPT_MISSING', 'requeue_if_absent', $10,
             'not_inspected', $11, $12, $13, clock_timestamp(), clock_timestamp())
     RETURNING id, request_id, household_id, outbox_event_id, queue_name,
               event_name, consumer_name, actor_kind, actor_reference,
               repair_owner, lease_ms, strategy, status,
               observed_queue_state, repair_token, repair_expires_at`,
    [
      input.repairId,
      input.requestId,
      input.householdId,
      input.outboxEventId,
      input.consumerName,
      input.queueName,
      input.eventName,
      input.actorKind,
      input.actorReference,
      status,
      input.repairOwner,
      token,
      input.leaseMs,
    ],
  );
  const row = result.rows[0];
  if (row === undefined) throw new OutboxValidationError('completed repair audit was not stored');
  return row;
}

async function expireRepair(transaction: Queryable, repair: RepairRow): Promise<RepairRow> {
  const result = await transaction.query<RepairRow>(
    `UPDATE outbox_operator_repairs
     SET status = 'manual_review',
         observed_queue_state = 'unknown',
         repair_expires_at = NULL,
         updated_at = clock_timestamp(),
         completed_at = clock_timestamp()
     WHERE id = $1
       AND repair_token = $2
       AND status = 'prepared'
       AND repair_expires_at <= clock_timestamp()
     RETURNING id, request_id, household_id, outbox_event_id, queue_name,
               event_name, consumer_name, actor_kind, actor_reference,
               repair_owner, lease_ms, strategy, status,
               observed_queue_state, repair_token, repair_expires_at`,
    [repair.id, repair.repair_token],
  );
  const row = result.rows[0];
  if (row === undefined || result.rowCount !== 1) {
    throw new OutboxValidationError('expired outbox repair could not be fenced');
  }
  return row;
}

async function completeRepair(
  transaction: Queryable,
  repair: RepairRow,
  status: Exclude<OutboxRepairStatus, 'prepared'>,
  observedQueueState: RepairQueueState | 'not_inspected',
): Promise<RepairRow> {
  const result = await transaction.query<RepairRow>(
    `UPDATE outbox_operator_repairs
     SET status = $3,
         observed_queue_state = $4,
         repair_expires_at = NULL,
         updated_at = clock_timestamp(),
         completed_at = clock_timestamp()
     WHERE id = $1
       AND repair_token = $2
       AND status = 'prepared'
     RETURNING id, request_id, household_id, outbox_event_id, queue_name,
               event_name, consumer_name, actor_kind, actor_reference,
               repair_owner, lease_ms, strategy, status,
               observed_queue_state, repair_token, repair_expires_at`,
    [repair.id, repair.repair_token, status, observedQueueState],
  );
  const row = result.rows[0];
  if (row === undefined)
    throw new OutboxValidationError('outbox repair finalization lost its fence');
  return row;
}

async function writeTerminalFailure(
  transaction: Queryable,
  input: FinalizeOutboxRepairInput,
  failure: FailureReferenceRow | undefined,
): Promise<void> {
  const attempt = failure?.attempt_count ?? 1;
  const maxAttempts = failure?.max_attempts ?? 1;
  await transaction.query(
    `INSERT INTO outbox_consumer_failures
      (household_id, outbox_event_id, consumer_name, status,
       attempt_count, max_attempts, error_code,
       first_failed_at, last_failed_at, updated_at)
     VALUES ($1, $2, $3, 'dead', $4, $5, 'QUEUE_REPAIR_TERMINAL',
             statement_timestamp(), statement_timestamp(), statement_timestamp())
     ON CONFLICT (household_id, outbox_event_id, consumer_name) DO UPDATE
     SET status = 'dead',
         error_code = 'QUEUE_REPAIR_TERMINAL',
         last_failed_at = statement_timestamp(),
         updated_at = statement_timestamp()`,
    [input.householdId, input.outboxEventId, input.consumerName, attempt, maxAttempts],
  );
}

async function clearFailureAndReceiptMarker(
  transaction: Queryable,
  input: Pick<PrepareOutboxRepairInput, 'householdId' | 'outboxEventId' | 'consumerName'>,
): Promise<void> {
  await transaction.query(
    `DELETE FROM outbox_consumer_failures
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  await clearReceiptMarker(transaction, input);
}

async function clearReceiptMarker(
  transaction: Queryable,
  input: Pick<FinalizeOutboxRepairInput, 'householdId' | 'outboxEventId'>,
): Promise<void> {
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
    [input.householdId, input.outboxEventId],
  );
}

function normalizePrepare(input: PrepareOutboxRepairInput): Required<PrepareOutboxRepairInput> {
  return Object.freeze({
    repairId: uuidV7(input.repairId, 'repairId'),
    requestId: uuidV7(input.requestId, 'requestId'),
    householdId: householdUuid(input.householdId),
    outboxEventId: uuidV7(input.outboxEventId, 'outboxEventId'),
    queueName: machineName(input.queueName, QUEUE_NAME_PATTERN, 'queueName'),
    eventName: machineName(input.eventName, EVENT_NAME_PATTERN, 'eventName'),
    consumerName: machineName(input.consumerName, CONSUMER_NAME_PATTERN, 'consumerName'),
    actorKind: systemActorKind(input.actorKind),
    actorReference: systemPrincipal(input.actorReference, 'actorReference'),
    repairOwner: systemPrincipal(input.repairOwner, 'repairOwner'),
    leaseMs: boundedInteger(input.leaseMs ?? 300_000, 10_000, 900_000, 'leaseMs'),
  });
}

function normalizeFinalize(input: FinalizeOutboxRepairInput): FinalizeOutboxRepairInput {
  if (!/^[a-f0-9]{64}$/u.test(input.repairToken)) {
    throw new OutboxValidationError('repairToken is invalid');
  }
  if (!isQueueState(input.observedQueueState)) {
    throw new OutboxValidationError('observedQueueState is invalid');
  }
  return Object.freeze({
    repairId: uuidV7(input.repairId, 'repairId'),
    householdId: householdUuid(input.householdId),
    outboxEventId: uuidV7(input.outboxEventId, 'outboxEventId'),
    queueName: machineName(input.queueName, QUEUE_NAME_PATTERN, 'queueName'),
    eventName: machineName(input.eventName, EVENT_NAME_PATTERN, 'eventName'),
    consumerName: machineName(input.consumerName, CONSUMER_NAME_PATTERN, 'consumerName'),
    repairToken: input.repairToken,
    observedQueueState: input.observedQueueState,
    queueRequeued: input.queueRequeued === true,
  });
}

function assertSameRepair(repair: RepairRow, input: Required<PrepareOutboxRepairInput>): void {
  if (
    repair.id !== input.repairId ||
    repair.household_id !== input.householdId ||
    repair.outbox_event_id !== input.outboxEventId ||
    repair.queue_name !== input.queueName ||
    repair.event_name !== input.eventName ||
    repair.consumer_name !== input.consumerName ||
    repair.actor_kind !== input.actorKind ||
    repair.actor_reference !== input.actorReference ||
    repair.repair_owner !== input.repairOwner ||
    repair.lease_ms !== input.leaseMs
  ) {
    throw new OutboxValidationError('repair requestId is bound to different immutable coordinates');
  }
}

function repairCandidateKey(row: RepairCandidateRow): string {
  return `${row.household_id}:${row.outbox_event_id}:${row.consumer_name}`;
}

function compareRepairCandidates(left: RepairCandidateRow, right: RepairCandidateRow): number {
  const byTime =
    requiredTimestamp(left.updated_at, 'updated_at').valueOf() -
    requiredTimestamp(right.updated_at, 'updated_at').valueOf();
  if (byTime !== 0) return byTime;
  const byHousehold = left.household_id.localeCompare(right.household_id);
  return byHousehold !== 0
    ? byHousehold
    : left.outbox_event_id.localeCompare(right.outbox_event_id);
}

function mapRepair(row: RepairRow): PreparedOutboxRepair {
  return Object.freeze({
    repairId: row.id,
    requestId: row.request_id,
    householdId: row.household_id,
    outboxEventId: row.outbox_event_id,
    queueName: row.queue_name,
    eventName: row.event_name,
    consumerName: row.consumer_name,
    strategy: row.strategy,
    status: row.status,
    repairToken: row.repair_token,
    repairExpiresAt:
      row.repair_expires_at === null
        ? undefined
        : requiredTimestamp(row.repair_expires_at, 'repair_expires_at').toISOString(),
    observedQueueState: row.observed_queue_state ?? undefined,
    job: Object.freeze({
      id: row.outbox_event_id,
      type: row.event_name,
      payload: Object.freeze({
        householdId: row.household_id,
        outboxEventId: row.outbox_event_id,
      }),
    }),
  });
}

function householdUuid(value: string): string {
  return uuidV7(requireHouseholdScope(value), 'householdId');
}

function uuidV7(value: string, field: string): string {
  if (!UUID_V7_PATTERN.test(value)) throw new OutboxValidationError(`${field} must be UUIDv7`);
  return value;
}

function machineName(value: string, pattern: RegExp, field: string): string {
  if (!pattern.test(value)) throw new OutboxValidationError(`${field} is invalid`);
  return value;
}

function systemActorKind(value: string): 'system' {
  if (value !== 'system') {
    throw new OutboxValidationError('actorKind is invalid');
  }
  return value;
}

function systemPrincipal(value: string, field: string): typeof OUTBOX_REPAIR_SYSTEM_PRINCIPAL {
  if (value !== OUTBOX_REPAIR_SYSTEM_PRINCIPAL) {
    throw new OutboxValidationError(`${field} is invalid`);
  }
  return value;
}

function isQueueState(value: string): value is RepairQueueState {
  return (
    value === 'absent' ||
    value === 'waiting' ||
    value === 'delayed' ||
    value === 'active' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'unknown'
  );
}

function boundedInteger(value: number, minimum: number, maximum: number, field: string): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new OutboxValidationError(`${field} is outside the allowed range`);
  }
  return value;
}

function requiredTimestamp(value: Date | string | null, field: string): Date {
  if (value === null) throw new OutboxValidationError(`${field} is missing`);
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.valueOf())) throw new OutboxValidationError(`${field} is invalid`);
  return date;
}
