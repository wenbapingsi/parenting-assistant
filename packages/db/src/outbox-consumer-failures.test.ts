import { describe, expect, it, vi } from 'vitest';

import {
  OutboxConsumerFailureRepository,
  OutboxValidationError,
  type HouseholdTransactionPort,
  type Queryable,
} from './index.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const outboxEventId = '00000000-0000-7000-8000-000000000002';
const consumerName = 'conversation.consumer.v1';
const queueName = 'conversation';
const eventName = 'channel.message.received.v1';
const timestamp = new Date('2026-08-14T03:00:00.000Z');

function failureRow(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    household_id: householdId,
    outbox_event_id: outboxEventId,
    consumer_name: consumerName,
    status: 'retrying',
    attempt_count: 1,
    max_attempts: 3,
    error_code: 'QUEUE_HANDLER_TIMEOUT',
    first_failed_at: timestamp,
    last_failed_at: timestamp,
    updated_at: timestamp,
    ...overrides,
  };
}

function harness(...responses: ReadonlyArray<unknown>) {
  const events: string[] = [];
  const scopes: string[] = [];
  let responseIndex = 0;
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    void sql;
    void values;
    events.push('query');
    return responses[responseIndex++];
  });
  const transactions: HouseholdTransactionPort = {
    async withHouseholdTransaction<T>(
      scope: string,
      operation: (transaction: Queryable) => Promise<T>,
    ): Promise<T> {
      scopes.push(scope);
      events.push(`scope:${scope}`);
      return await operation({ query } as unknown as Queryable);
    },
  };
  return {
    events,
    query,
    scopes,
    repository: new OutboxConsumerFailureRepository(transactions),
  };
}

describe('durable outbox consumer failure repository', () => {
  it('locks the household event before checking receipts and recording a retry', async () => {
    const context = harness(
      { rows: [{ id: outboxEventId }], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [failureRow()], rowCount: 1 },
      { rows: [], rowCount: 0 },
    );

    await expect(
      context.repository.recordFailure({
        householdId,
        outboxEventId,
        consumerName,
        queueName,
        eventName,
        attempt: 1,
        maxAttempts: 3,
        kind: 'retryable',
        errorCode: 'QUEUE_HANDLER_TIMEOUT',
      }),
    ).resolves.toEqual({
      householdId,
      outboxEventId,
      consumerName,
      status: 'retrying',
      attempt: 1,
      maxAttempts: 3,
      errorCode: 'QUEUE_HANDLER_TIMEOUT',
      firstFailedAt: timestamp.toISOString(),
      lastFailedAt: timestamp.toISOString(),
      updatedAt: timestamp.toISOString(),
    });

    expect(context.events.slice(0, 2)).toEqual([`scope:${householdId}`, 'query']);
    expect(context.scopes).toEqual([householdId]);
    expect(String(context.query.mock.calls[0]?.[0])).toContain('FOR UPDATE');
    expect(String(context.query.mock.calls[1]?.[0])).toContain('FROM outbox_consumptions');
    const recordSql = String(context.query.mock.calls[2]?.[0]);
    expect(recordSql).toContain(
      'ON CONFLICT (household_id, outbox_event_id, consumer_name) DO UPDATE',
    );
    expect(recordSql).toContain('EXCLUDED.attempt_count > outbox_consumer_failures.attempt_count');
    expect(context.query.mock.calls[2]?.[1]).toEqual([
      householdId,
      outboxEventId,
      consumerName,
      'retrying',
      1,
      3,
      'QUEUE_HANDLER_TIMEOUT',
    ]);
    expect(String(context.query.mock.calls[3]?.[0])).toContain(
      "last_error_code = 'CONSUMER_RECEIPT_MISSING'",
    );
  });

  it('makes permanent and retry-budget-exhausted failures terminal', async () => {
    const permanent = harness(
      { rows: [{ id: outboxEventId }], rowCount: 1 },
      { rows: [], rowCount: 0 },
      {
        rows: [
          failureRow({
            status: 'dead',
            error_code: 'QUEUE_EVENT_NOT_AUTHORIZED',
          }),
        ],
        rowCount: 1,
      },
      { rows: [], rowCount: 0 },
    );
    await expect(
      permanent.repository.recordFailure({
        householdId,
        outboxEventId,
        consumerName,
        queueName,
        eventName,
        attempt: 1,
        maxAttempts: 3,
        kind: 'permanent',
        errorCode: 'QUEUE_EVENT_NOT_AUTHORIZED',
      }),
    ).resolves.toMatchObject({ status: 'dead', attempt: 1 });
    expect(permanent.query.mock.calls[2]?.[1]).toEqual([
      householdId,
      outboxEventId,
      consumerName,
      'dead',
      1,
      3,
      'QUEUE_EVENT_NOT_AUTHORIZED',
    ]);

    const exhausted = harness(
      { rows: [{ id: outboxEventId }], rowCount: 1 },
      { rows: [], rowCount: 0 },
      {
        rows: [failureRow({ status: 'dead', attempt_count: 3 })],
        rowCount: 1,
      },
      { rows: [], rowCount: 0 },
    );
    await expect(
      exhausted.repository.recordFailure({
        householdId,
        outboxEventId,
        consumerName,
        queueName,
        eventName,
        attempt: 3,
        maxAttempts: 3,
        kind: 'retryable',
        errorCode: 'QUEUE_HANDLER_TIMEOUT',
      }),
    ).resolves.toMatchObject({ status: 'dead', attempt: 3 });
    expect(exhausted.query.mock.calls[2]?.[1]).toEqual([
      householdId,
      outboxEventId,
      consumerName,
      'dead',
      3,
      3,
      'QUEUE_HANDLER_TIMEOUT',
    ]);
  });

  it('treats an already committed receipt as consumed and removes stale failure state', async () => {
    const context = harness(
      { rows: [{ id: outboxEventId }], rowCount: 1 },
      { rows: [{ '?column?': 1 }], rowCount: 1 },
      { rows: [], rowCount: 1 },
    );

    await expect(
      context.repository.recordFailure({
        householdId,
        outboxEventId,
        consumerName,
        queueName,
        eventName,
        attempt: 2,
        maxAttempts: 3,
        kind: 'permanent',
        errorCode: 'QUEUE_HANDLER_PERMANENT_FAILURE',
      }),
    ).resolves.toEqual({ householdId, outboxEventId, consumerName, status: 'consumed' });
    expect(context.query).toHaveBeenCalledTimes(3);
    expect(String(context.query.mock.calls[2]?.[0])).toContain(
      'DELETE FROM outbox_consumer_failures',
    );
    expect(JSON.stringify(context.query.mock.calls)).not.toContain('INSERT INTO');
  });

  it('opens clearFailure in the validated household before locking or deleting rows', async () => {
    const context = harness(
      { rows: [{ id: outboxEventId }], rowCount: 1 },
      { rows: [], rowCount: 1 },
      { rows: [], rowCount: 1 },
    );

    await expect(
      context.repository.clearFailure({ householdId, outboxEventId, consumerName }),
    ).resolves.toBe(true);

    expect(context.events.slice(0, 2)).toEqual([`scope:${householdId}`, 'query']);
    expect(context.scopes).toEqual([householdId]);
    expect(String(context.query.mock.calls[0]?.[0])).toContain('FOR UPDATE');
    expect(String(context.query.mock.calls[1]?.[0])).toContain(
      'DELETE FROM outbox_consumer_failures',
    );
  });

  it('rejects an event outside the trusted route or consumable status before writing', async () => {
    const context = harness({ rows: [], rowCount: 0 });

    await expect(
      context.repository.recordFailure({
        householdId,
        outboxEventId,
        consumerName,
        queueName,
        eventName: 'channel.message.tampered.v1',
        attempt: 1,
        maxAttempts: 3,
        kind: 'permanent',
        errorCode: 'QUEUE_EVENT_NOT_FOUND',
      }),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(context.query).toHaveBeenCalledOnce();
    const lockSql = String(context.query.mock.calls[0]?.[0]);
    expect(lockSql).toContain('queue_name = $3');
    expect(lockSql).toContain('event_name = $4');
    expect(lockSql).toContain("status IN ('publishing', 'published', 'publish_uncertain')");
    expect(context.query.mock.calls[0]?.[1]).toEqual([
      householdId,
      outboxEventId,
      queueName,
      'channel.message.tampered.v1',
    ]);
    expect(lockSql).not.toContain('outbox_consumer_failures');
  });

  it('lists only tenant-scoped machine metadata and rejects non-allowlisted codes', async () => {
    const context = harness({ rows: [failureRow({ status: 'dead' })], rowCount: 1 });

    await expect(context.repository.listOperatorFailures(householdId, 10)).resolves.toEqual([
      expect.objectContaining({
        householdId,
        status: 'dead',
        errorCode: 'QUEUE_HANDLER_TIMEOUT',
      }),
    ]);
    expect(context.query.mock.calls[0]?.[1]).toEqual([householdId, 10]);
    expect(context.events.slice(0, 2)).toEqual([`scope:${householdId}`, 'query']);
    expect(context.scopes).toEqual([householdId]);
    const sql = String(context.query.mock.calls[0]?.[0]);
    expect(sql).not.toMatch(/payload|exception|message_body|stack|summary/iu);

    const invalid = harness();
    await expect(
      invalid.repository.recordFailure({
        householdId,
        outboxEventId,
        consumerName,
        queueName,
        eventName,
        attempt: 1,
        maxAttempts: 3,
        kind: 'permanent',
        errorCode: 'PRIVATE_CHILD_DIAGNOSIS',
      }),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(invalid.query).not.toHaveBeenCalled();
    expect(invalid.scopes).toEqual([]);
  });

  it('rejects invalid record, clear, and list scopes before opening a transaction', async () => {
    const record = harness();
    await expect(
      record.repository.recordFailure({
        householdId: 'not-a-household',
        outboxEventId,
        consumerName,
        queueName,
        eventName,
        attempt: 1,
        maxAttempts: 3,
        kind: 'permanent',
        errorCode: 'QUEUE_EVENT_NOT_FOUND',
      }),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(record.events).toEqual([]);

    const clear = harness();
    await expect(
      clear.repository.clearFailure({
        householdId: 'not-a-household',
        outboxEventId,
        consumerName,
      }),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(clear.events).toEqual([]);

    const list = harness();
    await expect(list.repository.listOperatorFailures('not-a-household')).rejects.toBeInstanceOf(
      OutboxValidationError,
    );
    expect(list.events).toEqual([]);
  });
});
