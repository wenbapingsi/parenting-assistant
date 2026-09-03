import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  IdempotentOutboxConsumer,
  OutboxEventLoader,
  OutboxIdempotencyConflictError,
  OutboxRepository,
  OutboxValidationError,
  publishAvailable,
  reconcilePublishedButUnconsumed,
  withTransaction,
  type HouseholdTransactionOptions,
  type HouseholdTransactionPort,
  type OutboxLease,
  type Queryable,
} from './index.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const aggregateId = '00000000-0000-7000-8000-000000000002';
const eventId = '00000000-0000-7000-8000-000000000003';
const now = new Date('2026-08-14T03:00:00.000Z');

function eventInput(payload: Readonly<Record<string, string | number>> = { messageId: 'msg-1' }) {
  return {
    id: eventId,
    householdId,
    queueName: 'conversation',
    eventName: 'channel.message.received.v1',
    aggregateType: 'inbound_event',
    aggregateId,
    idempotencyKey: 'channel.message.v1.event-1',
    payload,
    maxAttempts: 3,
    availableAt: now,
  } as const;
}

function storedRow(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    id: eventId,
    household_id: householdId,
    queue_name: 'conversation',
    event_name: 'channel.message.received.v1',
    aggregate_type: 'inbound_event',
    aggregate_id: aggregateId,
    idempotency_key: 'channel.message.v1.event-1',
    payload_fingerprint: 'c8479e3ee50534cb67d8c517a2bf942b7a2e0b69429e373d14543e56c6d0dddf',
    status: 'pending',
    attempt_count: 0,
    max_attempts: 3,
    available_at: now,
    created_at: now,
    ...overrides,
  };
}

function lease(overrides: Partial<OutboxLease> = {}): OutboxLease {
  return {
    eventId,
    householdId,
    queueName: 'conversation',
    eventName: 'channel.message.received.v1',
    attemptCount: 1,
    maxAttempts: 3,
    leaseOwner: 'conversation.worker-1',
    leaseToken: 'a'.repeat(64),
    leasedUntil: '2026-08-14T03:01:00.000Z',
    ...overrides,
  };
}

describe('transactional outbox repository', () => {
  it('canonicalizes payloads and inserts an application-generated UUIDv7 event', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [storedRow()], rowCount: 1 });
    const repository = new OutboxRepository({ query });

    const result = await repository.enqueue(eventInput({ z: 2, a: 'one' }));

    expect(result.deduplicated).toBe(false);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain('ON CONFLICT (household_id, idempotency_key)');
    expect(query.mock.calls[0]?.[1]).toEqual([
      eventId,
      householdId,
      'conversation',
      'channel.message.received.v1',
      'inbound_event',
      aggregateId,
      'channel.message.v1.event-1',
      expect.stringMatching(/^[0-9a-f]{64}$/),
      '{"a":"one","z":2}',
      3,
      now,
    ]);
  });

  it('canonicalizes canonically-equivalent Unicode keys by code unit, not locale', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [storedRow()], rowCount: 1 });
    const repository = new OutboxRepository({ query });
    const composed = '\u00e9';
    const decomposed = 'e\u0301';

    await repository.enqueue(eventInput({ [composed]: 'composed', [decomposed]: 'decomposed' }));
    await repository.enqueue(eventInput({ [decomposed]: 'decomposed', [composed]: 'composed' }));

    const calls = query.mock.calls as unknown as ReadonlyArray<
      readonly [sql: string, parameters: readonly unknown[]]
    >;
    const firstParameters = calls[0]?.[1];
    const secondParameters = calls[1]?.[1];
    expect(firstParameters?.[8]).toBe('{"é":"decomposed","é":"composed"}');
    expect(secondParameters?.[8]).toBe(firstParameters?.[8]);
    expect(secondParameters?.[7]).toBe(firstParameters?.[7]);
  });

  it('returns an identical prior event but rejects an idempotency collision', async () => {
    const matchingFingerprint = 'c8479e3ee50534cb67d8c517a2bf942b7a2e0b69429e373d14543e56c6d0dddf';
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [storedRow({ payload_fingerprint: matchingFingerprint })],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [storedRow({ payload_fingerprint: '0'.repeat(64) })],
        rowCount: 1,
      });
    const repository = new OutboxRepository({ query });

    await expect(repository.enqueue(eventInput())).resolves.toMatchObject({ deduplicated: true });
    await expect(repository.enqueue(eventInput())).rejects.toBeInstanceOf(
      OutboxIdempotencyConflictError,
    );
  });

  it('rejects malformed or oversized events before issuing SQL', async () => {
    const query = vi.fn();
    const repository = new OutboxRepository({ query });

    await expect(repository.enqueue({ ...eventInput(), id: 'uuid-v4' })).rejects.toBeInstanceOf(
      OutboxValidationError,
    );
    await expect(
      repository.enqueue({ ...eventInput(), payload: { value: 'x'.repeat(17_000) } }),
    ).rejects.toThrow('16384-byte');
    await expect(
      repository.enqueue({ ...eventInput(), eventName: 'unversioned.event' }),
    ).rejects.toThrow('eventName');
    expect(query).not.toHaveBeenCalled();
  });

  it('claims only one queue with skip-locked fencing and a bounded lease', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          id: eventId,
          household_id: householdId,
          queue_name: 'conversation',
          event_name: 'channel.message.received.v1',
          attempt_count: 2,
          max_attempts: 3,
          lease_owner: 'conversation.worker-1',
          lease_token: 'a'.repeat(64),
          leased_until: '2026-08-14T03:01:00.000Z',
        },
      ],
      rowCount: 1,
    });
    const repository = new OutboxRepository({ query });

    const claimed = await repository.claimBatch({
      householdId,
      queueName: 'conversation',
      workerId: 'conversation.worker-1',
      limit: 8,
      leaseMs: 15_000,
    });

    expect(claimed).toEqual([lease({ attemptCount: 2 })]);
    expect(query.mock.calls[0]?.[0]).toContain(
      "status IN ('pending', 'publish_uncertain', 'retry_wait')",
    );
    expect(query.mock.calls[0]?.[0]).toContain('WITH active_household AS MATERIALIZED');
    expect(query.mock.calls[0]?.[0]).toContain("household.status = 'active'");
    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE OF household');
    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE OF event SKIP LOCKED');
    expect(query.mock.calls[0]?.[0]).toContain('event.attempt_count < event.max_attempts');
    expect(query.mock.calls[0]?.[0]).toContain('outbox_consumer_failures');
    expect(query.mock.calls[0]?.[0]).not.toContain('failure.status');
    expect(query.mock.calls[0]?.[0]).toContain("publisher_lease_kind = 'publish'");
    expect(query.mock.calls[0]?.[1]).toEqual([
      householdId,
      'conversation',
      8,
      'conversation.worker-1',
      expect.stringMatching(/^[0-9a-f]{64}$/),
      15_000,
    ]);
  });

  it('recovers expired publisher leases without spending a crashed reconciliation budget', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        { status: 'publish_uncertain' },
        { status: 'published' },
        { status: 'publish_uncertain' },
      ],
      rowCount: 3,
    });
    const repository = new OutboxRepository({ query });

    await expect(repository.recoverExpiredLeases(householdId, 'document')).resolves.toEqual({
      publishUncertain: 2,
    });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('WITH active_household AS MATERIALIZED');
    expect(sql).toContain("household.status = 'active'");
    expect(sql).toContain('FOR UPDATE OF household');
    expect(sql).toContain("publisher_lease_kind = 'reconcile'");
    expect(sql).toContain("THEN 'published'");
    expect(sql).toContain("ELSE 'publish_uncertain'");
    expect(sql).toContain("THEN 'QUEUE_RECONCILIATION_FAILED'");
    expect(sql).not.toContain('reconciliation_attempt_count =');
    expect(sql).not.toContain('payload');
  });

  it('fences stale acknowledgements and classifies retry exhaustion separately from permanent failure', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ status: 'dead' }], rowCount: 1 });
    const repository = new OutboxRepository({ query });

    await expect(repository.markPublished(lease())).resolves.toBe(false);
    await expect(
      repository.recordFailure(
        lease({ attemptCount: 3 }),
        {
          kind: 'retryable',
          errorCode: 'QUEUE_TIMEOUT',
          operatorSafeSummary: 'Queue publisher timed out',
        },
        new Date('2026-08-14T03:00:05.000Z'),
      ),
    ).resolves.toBe('dead');

    const acknowledgeSql = String(query.mock.calls[0]?.[0]);
    expect(acknowledgeSql).toContain('household_id = $1');
    expect(acknowledgeSql).toContain("publisher_lease_kind = 'publish'");
    expect(acknowledgeSql).toContain('lease_token = $4');
    expect(acknowledgeSql).toContain('leased_until > clock_timestamp()');
    const failureSql = String(query.mock.calls[1]?.[0]);
    expect(failureSql).toContain("WHEN $5 = 'permanent' THEN 'failed_permanent'");
    expect(failureSql).toContain("WHEN $5 = 'uncertain' THEN 'publish_uncertain'");
    expect(failureSql).toContain("attempt_count >= max_attempts THEN 'dead'");
    expect(failureSql).toContain("publisher_lease_kind = 'publish'");
    expect(failureSql).not.toContain('payload');
  });

  it('lists only household-scoped, operator-safe failure metadata', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          id: eventId,
          household_id: householdId,
          queue_name: 'document',
          event_name: 'document.extraction.requested.v1',
          status: 'failed_permanent',
          attempt_count: 1,
          max_attempts: 5,
          last_error_code: 'UNSUPPORTED_FILE',
          last_error_summary: 'Document format is unsupported',
          last_failed_at: now,
          updated_at: now,
        },
      ],
      rowCount: 1,
    });
    const repository = new OutboxRepository({ query });

    const failures = await repository.listOperatorIssues(householdId);

    expect(failures[0]).toMatchObject({
      householdId,
      status: 'failed_permanent',
      errorCode: 'UNSUPPORTED_FILE',
    });
    expect(query.mock.calls[0]?.[0]).not.toContain('payload');
    expect(query.mock.calls[0]?.[0]).toContain("status = 'published'");
    expect(query.mock.calls[0]?.[1]).toEqual([householdId, 50]);
  });

  it('claims published jobs only when the expected consumer receipt is absent', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          id: eventId,
          household_id: householdId,
          queue_name: 'conversation',
          event_name: 'channel.message.received.v1',
          attempt_count: 1,
          max_attempts: 3,
          lease_owner: 'outbox.reconciler',
          lease_token: 'a'.repeat(64),
          leased_until: '2026-08-14T03:01:00.000Z',
        },
      ],
      rowCount: 1,
    });
    const repository = new OutboxRepository({ query });
    const olderThan = new Date('2026-08-14T02:55:00.000Z');

    await expect(
      repository.claimPublishedWithoutConsumption({
        householdId,
        queueName: 'conversation',
        consumerName: 'conversation.consumer.v1',
        workerId: 'outbox.reconciler',
        olderThan,
        limit: 7,
        leaseMs: 20_000,
        maxReconciliations: 4,
      }),
    ).resolves.toEqual([lease({ leaseOwner: 'outbox.reconciler' })]);

    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('WITH active_household AS MATERIALIZED');
    expect(sql).toContain("event.status = 'published'");
    expect(sql).toContain("household.status = 'active'");
    expect(sql).toContain('FOR UPDATE OF household');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('outbox_consumptions');
    expect(sql).toContain('outbox_consumer_failures');
    expect(sql).not.toContain('failure.status');
    expect(sql).not.toContain('reconciliation_attempt_count + 1');
    expect(sql).toContain("publisher_lease_kind = 'reconcile'");
    expect(sql).toContain('FOR UPDATE OF event SKIP LOCKED');
    expect(sql).not.toContain('event.payload');
    expect(query.mock.calls[0]?.[1]).toEqual([
      householdId,
      'conversation',
      olderThan,
      4,
      'conversation.consumer.v1',
      7,
      'outbox.reconciler',
      expect.stringMatching(/^[0-9a-f]{64}$/),
      20_000,
    ]);
  });

  it('flags exhausted receipt reconciliation without making a late job unconsumable', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 2 });
    const repository = new OutboxRepository({ query });

    await expect(
      repository.flagPublishedReconciliationExhausted({
        householdId,
        queueName: 'conversation',
        consumerName: 'conversation.consumer.v1',
        workerId: 'outbox.reconciler',
        olderThan: now,
      }),
    ).resolves.toBe(2);

    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).not.toContain("SET status = 'failed_permanent'");
    expect(sql).toContain("last_error_code = 'CONSUMER_RECEIPT_MISSING'");
    expect(sql).toContain("last_error_code IS DISTINCT FROM 'CONSUMER_RECEIPT_MISSING'");
    expect(sql).toContain("household.status = 'active'");
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('outbox_consumer_failures');
    expect(sql).toContain('FOR UPDATE OF event SKIP LOCKED');
    expect(sql).not.toContain('payload');
  });

  it.each([
    [
      'runnable duplicate',
      {
        outcome: 'duplicate' as const,
        retainedState: 'waiting' as const,
        attemptsMade: 0,
        maxAttempts: 5,
      },
      'runnable',
      'observed_runnable',
    ],
    [
      'completed duplicate',
      {
        outcome: 'duplicate' as const,
        retainedState: 'completed' as const,
        attemptsMade: 1,
        maxAttempts: 5,
      },
      'counted',
      'reconciled',
    ],
    [
      'newly restored absent job',
      {
        outcome: 'published' as const,
        retainedState: 'waiting' as const,
        attemptsMade: 0,
        maxAttempts: 5,
      },
      'counted',
      'reconciled',
    ],
  ])(
    'atomically finalizes a %s observation after receipt-first fencing',
    async (_case, queueResult, observation, outcome) => {
      const query = vi.fn().mockResolvedValue({ rows: [{ outcome }], rowCount: 1 });
      const repository = new OutboxRepository({ query });

      await expect(
        repository.finalizePublishedReconciliation(
          lease(),
          'conversation.consumer.v1',
          queueResult,
        ),
      ).resolves.toBe(outcome);

      const sql = String(query.mock.calls[0]?.[0]);
      expect(sql.indexOf('receipt AS MATERIALIZED')).toBeLessThan(
        sql.indexOf('written_failure AS'),
      );
      expect(sql).toContain('event.reconciliation_attempt_count + 1');
      expect(sql).toContain('ELSE event.last_reconciled_at');
      expect(sql).toContain('publisher_lease_kind = NULL');
      expect(sql).toContain("event.publisher_lease_kind = 'reconcile' OR $10 = 'failed'");
      expect(sql).toContain("WHEN EXISTS (SELECT 1 FROM receipt) THEN 'consumed'");
      const parameters = query.mock.calls[0]?.[1] as readonly unknown[] | undefined;
      expect(parameters?.[9]).toBe(observation);
    },
  );

  it('terminalizes retained failed state with a conservative valid durable attempt budget', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ outcome: 'terminal' }], rowCount: 1 });
    const repository = new OutboxRepository({ query });

    await expect(
      repository.finalizePublishedReconciliation(lease(), 'conversation.consumer.v1', {
        outcome: 'terminal',
        retainedState: 'failed',
        attemptsMade: 0,
        maxAttempts: 5,
      }),
    ).resolves.toBe('terminal');

    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("'QUEUE_REPAIR_TERMINAL'");
    expect(sql).toContain('GREATEST');
    const parameters = query.mock.calls[0]?.[1] as readonly unknown[] | undefined;
    expect(parameters?.slice(9)).toEqual(['failed', 1, 5]);
  });

  it('rejects an incomplete retained-state result before touching reconciliation state', async () => {
    const query = vi.fn();
    const repository = new OutboxRepository({ query });

    await expect(
      repository.finalizePublishedReconciliation(lease(), 'conversation.consumer.v1', {
        outcome: 'duplicate',
        retainedState: 'waiting',
      } as never),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('outbox publisher', () => {
  it('writes retained failed state through the exact consumer route before reporting terminal', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'recoverExpiredLeases').mockResolvedValue({ publishUncertain: 0 });
    vi.spyOn(repository, 'claimBatch').mockResolvedValue([lease()]);
    const finalize = vi
      .spyOn(repository, 'finalizePublishedReconciliation')
      .mockResolvedValue('terminal');

    await expect(
      publishAvailable({
        repository,
        queue: {
          publish: vi.fn().mockResolvedValue({
            outcome: 'terminal',
            retainedState: 'failed',
            attemptsMade: 1,
            maxAttempts: 5,
          }),
        },
        householdId,
        queueName: 'conversation',
        consumerName: 'conversation.consumer.v1',
        workerId: 'conversation.worker-1',
      }),
    ).resolves.toMatchObject({ claimed: 1, terminal: 1, published: 0 });
    expect(finalize).toHaveBeenCalledWith(
      expect.objectContaining({ eventId }),
      'conversation.consumer.v1',
      expect.objectContaining({ retainedState: 'failed' }),
    );
  });

  it('puts only opaque IDs on the queue and accepts queue-level duplicate acknowledgement', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'recoverExpiredLeases').mockResolvedValue({ publishUncertain: 1 });
    vi.spyOn(repository, 'claimBatch').mockResolvedValue([
      lease(),
      lease({ eventId: '00000000-0000-7000-8000-000000000004' }),
    ]);
    vi.spyOn(repository, 'markPublished').mockResolvedValue(true);
    const publish = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: 'published',
        retainedState: 'waiting',
        attemptsMade: 0,
        maxAttempts: 5,
      })
      .mockResolvedValueOnce({
        outcome: 'duplicate',
        retainedState: 'waiting',
        attemptsMade: 0,
        maxAttempts: 5,
      });

    const result = await publishAvailable({
      repository,
      queue: { publish },
      householdId,
      queueName: 'conversation',
      consumerName: 'conversation.consumer.v1',
      workerId: 'conversation.worker-1',
    });

    expect(result).toMatchObject({ claimed: 2, published: 1, duplicate: 1 });
    expect(publish.mock.calls[0]?.[0]).toBe('conversation');
    expect(publish.mock.calls[0]?.[1]).toEqual({
      id: eventId,
      type: 'channel.message.received.v1',
      payload: { householdId, outboxEventId: eventId },
    });
    expect(JSON.stringify(publish.mock.calls)).not.toContain('messageId');
  });

  it('records ambiguous queue acceptance without copying exception details', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'recoverExpiredLeases').mockResolvedValue({ publishUncertain: 0 });
    vi.spyOn(repository, 'claimBatch').mockResolvedValue([lease()]);
    const recordFailure = vi
      .spyOn(repository, 'recordFailure')
      .mockResolvedValue('publish_uncertain');
    const publish = vi.fn().mockRejectedValue(new Error('sensitive child message appeared here'));

    const result = await publishAvailable({
      repository,
      queue: { publish },
      householdId,
      queueName: 'conversation',
      consumerName: 'conversation.consumer.v1',
      workerId: 'conversation.worker-1',
      now: () => now,
      baseRetryDelayMs: 2_000,
    });

    expect(result.publishUncertain).toBe(1);
    expect(recordFailure.mock.calls[0]?.[1]).toEqual({
      kind: 'uncertain',
      errorCode: 'QUEUE_PUBLISH_UNCERTAIN',
      operatorSafeSummary: 'Queue acceptance could not be confirmed',
    });
    expect(recordFailure.mock.calls[0]?.[2]).toEqual(new Date('2026-08-14T03:00:02.000Z'));
    expect(JSON.stringify(recordFailure.mock.calls)).not.toContain('sensitive child');
  });

  it('leaves a queue-accepted event for lease recovery when acknowledgement storage fails', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'recoverExpiredLeases').mockResolvedValue({ publishUncertain: 0 });
    vi.spyOn(repository, 'claimBatch').mockResolvedValue([lease()]);
    vi.spyOn(repository, 'markPublished').mockRejectedValue(new Error('database unavailable'));
    const recordFailure = vi.spyOn(repository, 'recordFailure');

    const result = await publishAvailable({
      repository,
      queue: {
        publish: vi.fn().mockResolvedValue({
          outcome: 'published',
          retainedState: 'waiting',
          attemptsMade: 0,
          maxAttempts: 5,
        }),
      },
      householdId,
      queueName: 'conversation',
      consumerName: 'conversation.consumer.v1',
      workerId: 'conversation.worker-1',
    });

    expect(result).toMatchObject({ claimed: 1, leaseLost: 1, retryWait: 0 });
    expect(recordFailure).not.toHaveBeenCalled();
  });

  it('re-publishes a lost Redis job with the original ID and no event payload', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'flagPublishedReconciliationExhausted').mockResolvedValue(1);
    vi.spyOn(repository, 'claimPublishedWithoutConsumption').mockResolvedValue([lease()]);
    vi.spyOn(repository, 'finalizePublishedReconciliation').mockResolvedValue('reconciled');
    const publish = vi.fn().mockResolvedValue({
      outcome: 'published',
      retainedState: 'waiting',
      attemptsMade: 0,
      maxAttempts: 5,
    });

    const result = await reconcilePublishedButUnconsumed({
      repository,
      queue: { publish },
      householdId,
      queueName: 'conversation',
      consumerName: 'conversation.consumer.v1',
      workerId: 'outbox.reconciler',
      olderThan: new Date('2026-08-14T02:55:00.000Z'),
    });

    expect(result).toEqual({
      claimed: 1,
      republished: 1,
      duplicate: 0,
      terminal: 0,
      leaseLost: 0,
      publishFailed: 0,
      exhausted: 1,
    });
    expect(publish).toHaveBeenCalledWith('conversation', {
      id: eventId,
      type: 'channel.message.received.v1',
      payload: { householdId, outboxEventId: eventId },
    });
    expect(JSON.stringify(publish.mock.calls)).not.toContain('messageId');
  });
});

describe('transaction and idempotent-consumer boundaries', () => {
  it('loads and integrity-checks the event payload only inside an explicit household scope', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          id: eventId,
          household_id: householdId,
          queue_name: 'conversation',
          event_name: 'channel.message.received.v1',
          aggregate_type: 'inbound_event',
          aggregate_id: aggregateId,
          payload: { messageId: 'msg-1' },
          payload_fingerprint: 'c8479e3ee50534cb67d8c517a2bf942b7a2e0b69429e373d14543e56c6d0dddf',
          status: 'published',
        },
      ],
      rowCount: 1,
    });
    const loader = new OutboxEventLoader({ query });

    await expect(
      loader.load({
        householdId,
        outboxEventId: eventId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
      }),
    ).resolves.toEqual({
      id: eventId,
      householdId,
      queueName: 'conversation',
      eventName: 'channel.message.received.v1',
      aggregateType: 'inbound_event',
      aggregateId,
      payload: { messageId: 'msg-1' },
    });
    expect(query.mock.calls[0]?.[0]).toContain("status IN ('publishing', 'published'");
    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE');
    expect(query.mock.calls[0]?.[1]).toEqual([
      householdId,
      eventId,
      'conversation',
      'channel.message.received.v1',
    ]);

    query.mockResolvedValueOnce({
      rows: [
        {
          id: eventId,
          household_id: householdId,
          queue_name: 'conversation',
          event_name: 'channel.message.received.v1',
          aggregate_type: 'inbound_event',
          aggregate_id: aggregateId,
          payload: { messageId: 'tampered' },
          payload_fingerprint: '0'.repeat(64),
          status: 'published',
        },
      ],
      rowCount: 1,
    });
    await expect(
      loader.load({
        householdId,
        outboxEventId: eventId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
      }),
    ).rejects.toThrow('integrity');
  });

  it('rolls back and releases the PostgreSQL client when a transactional write fails', async () => {
    const commands: string[] = [];
    const query = vi.fn(async (sql: string) => {
      commands.push(sql);
      return { rows: [], rowCount: null };
    });
    const release = vi.fn();
    const fakePool = {
      connect: vi.fn().mockResolvedValue({ query, release }),
    } as unknown as Pool;

    await expect(
      withTransaction(fakePool, async () => {
        throw new Error('domain write failed');
      }),
    ).rejects.toThrow('domain write failed');

    expect(commands).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledOnce();
  });

  it('commits a consumer receipt with handler writes and retries after handler rollback', async () => {
    let receiptCommitted = false;
    let domainWrites = 0;
    const statusUpdates: string[] = [];
    const transactionEvents: string[][] = [];
    const transactionSignals: Array<AbortSignal | undefined> = [];
    const transactions: HouseholdTransactionPort = {
      async withHouseholdTransaction<T>(
        scope: string,
        operation: (transaction: Queryable) => Promise<T>,
        options: HouseholdTransactionOptions = {},
      ): Promise<T> {
        const events = [`scope:${scope}`];
        transactionEvents.push(events);
        transactionSignals.push(options.signal);
        let receiptInTransaction = receiptCommitted;
        let writesInTransaction = domainWrites;
        const transaction = {
          query: vi.fn(async (sql: string) => {
            events.push('query');
            if (sql.includes('FROM outbox_events')) {
              return {
                rows: [
                  {
                    id: eventId,
                    household_id: householdId,
                    queue_name: 'conversation',
                    event_name: 'channel.message.received.v1',
                    aggregate_type: 'inbound_event',
                    aggregate_id: aggregateId,
                    payload: { messageId: 'msg-1' },
                    payload_fingerprint:
                      'c8479e3ee50534cb67d8c517a2bf942b7a2e0b69429e373d14543e56c6d0dddf',
                    status: 'published',
                  },
                ],
                rowCount: 1,
              };
            }
            if (sql.includes('INSERT INTO outbox_consumptions')) {
              if (receiptInTransaction) {
                return { rows: [], rowCount: 0 };
              }
              receiptInTransaction = true;
              return { rows: [], rowCount: 1 };
            }
            if (sql.includes('UPDATE outbox_events')) {
              statusUpdates.push(sql);
              return { rows: [], rowCount: 1 };
            }
            if (sql.includes('DELETE FROM outbox_consumer_failures')) {
              return { rows: [], rowCount: 0 };
            }
            writesInTransaction += 1;
            return { rows: [], rowCount: 1 };
          }),
        } as unknown as Queryable;
        const result = await operation(transaction);
        receiptCommitted = receiptInTransaction;
        domainWrites = writesInTransaction;
        return result;
      },
    };
    const consumer = new IdempotentOutboxConsumer(transactions);
    const input = {
      householdId,
      outboxEventId: eventId,
      queueName: 'conversation',
      eventName: 'channel.message.received.v1',
      consumerName: 'profile.projector.v1',
    } as const;

    await expect(
      consumer.consumeOnce(input, async (_event, transaction) => {
        await transaction.query('UPDATE synthetic_domain_state SET version = version + 1');
        throw new Error('simulated crash');
      }),
    ).rejects.toThrow('simulated crash');
    expect(receiptCommitted).toBe(false);
    expect(domainWrites).toBe(0);

    const abortController = new AbortController();
    await expect(
      consumer.consumeOnce(
        input,
        async (_event, transaction) => {
          await transaction.query('UPDATE synthetic_domain_state SET version = version + 1');
        },
        abortController.signal,
      ),
    ).resolves.toBe('processed');
    await expect(consumer.consumeOnce(input, async () => undefined)).resolves.toBe('duplicate');
    expect(receiptCommitted).toBe(true);
    expect(domainWrites).toBe(1);
    expect(transactionEvents).toHaveLength(3);
    for (const events of transactionEvents) {
      expect(events.slice(0, 2)).toEqual([`scope:${householdId}`, 'query']);
    }
    expect(transactionSignals).toEqual([undefined, abortController.signal, undefined]);
    expect(statusUpdates).toHaveLength(2);
    expect(statusUpdates[0]).toContain(
      "status IN ('publishing', 'published', 'publish_uncertain')",
    );
  });

  it('rejects an invalid consumer household before opening a scoped transaction', async () => {
    const withHouseholdTransaction = vi.fn();
    const consumer = new IdempotentOutboxConsumer({ withHouseholdTransaction });

    await expect(
      consumer.consumeOnce(
        {
          householdId: 'not-a-household',
          outboxEventId: eventId,
          queueName: 'conversation',
          eventName: 'channel.message.received.v1',
          consumerName: 'profile.projector.v1',
        },
        async () => undefined,
      ),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(withHouseholdTransaction).not.toHaveBeenCalled();
  });
});
