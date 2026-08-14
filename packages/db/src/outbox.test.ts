import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  IdempotentOutboxConsumer,
  OutboxIdempotencyConflictError,
  OutboxRepository,
  OutboxValidationError,
  publishAvailable,
  withTransaction,
  type OutboxLease,
  type TransactionPort,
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
    expect(query.mock.calls[0]?.[0]).toContain("status IN ('pending', 'retry_wait')");
    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE SKIP LOCKED');
    expect(query.mock.calls[0]?.[0]).toContain('attempt_count < max_attempts');
    expect(query.mock.calls[0]?.[1]).toEqual([
      householdId,
      'conversation',
      8,
      'conversation.worker-1',
      expect.stringMatching(/^[0-9a-f]{64}$/),
      15_000,
    ]);
  });

  it('recovers expired leases into retry or dead without exposing payloads', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ status: 'retry_wait' }, { status: 'dead' }, { status: 'retry_wait' }],
      rowCount: 3,
    });
    const repository = new OutboxRepository({ query });

    await expect(repository.recoverExpiredLeases(householdId, 'document')).resolves.toEqual({
      retryWait: 2,
      dead: 1,
    });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("attempt_count >= max_attempts THEN 'dead'");
    expect(sql).toContain("last_error_code = 'WORKER_LEASE_EXPIRED'");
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
    expect(acknowledgeSql).toContain('lease_token = $4');
    expect(acknowledgeSql).toContain('leased_until > clock_timestamp()');
    const failureSql = String(query.mock.calls[1]?.[0]);
    expect(failureSql).toContain("WHEN $5 = 'permanent' THEN 'failed_permanent'");
    expect(failureSql).toContain("attempt_count >= max_attempts THEN 'dead'");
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

    const failures = await repository.listTerminalFailures(householdId);

    expect(failures[0]).toMatchObject({
      householdId,
      status: 'failed_permanent',
      errorCode: 'UNSUPPORTED_FILE',
    });
    expect(query.mock.calls[0]?.[0]).not.toContain('payload');
    expect(query.mock.calls[0]?.[1]).toEqual([householdId, 50]);
  });
});

describe('outbox publisher', () => {
  it('puts only opaque IDs on the queue and accepts queue-level duplicate acknowledgement', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'recoverExpiredLeases').mockResolvedValue({ retryWait: 1, dead: 0 });
    vi.spyOn(repository, 'claimBatch').mockResolvedValue([
      lease(),
      lease({ eventId: '00000000-0000-7000-8000-000000000004' }),
    ]);
    vi.spyOn(repository, 'markPublished').mockResolvedValue(true);
    const publish = vi
      .fn()
      .mockResolvedValueOnce({ outcome: 'published' })
      .mockResolvedValueOnce({ outcome: 'duplicate' });

    const result = await publishAvailable({
      repository,
      queue: { publish },
      householdId,
      queueName: 'conversation',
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

  it('uses a finite retry transition and never copies an exception message into failure metadata', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'recoverExpiredLeases').mockResolvedValue({ retryWait: 0, dead: 0 });
    vi.spyOn(repository, 'claimBatch').mockResolvedValue([lease()]);
    const recordFailure = vi.spyOn(repository, 'recordFailure').mockResolvedValue('retry_wait');
    const publish = vi.fn().mockRejectedValue(new Error('sensitive child message appeared here'));

    const result = await publishAvailable({
      repository,
      queue: { publish },
      householdId,
      queueName: 'conversation',
      workerId: 'conversation.worker-1',
      now: () => now,
      baseRetryDelayMs: 2_000,
    });

    expect(result.retryWait).toBe(1);
    expect(recordFailure.mock.calls[0]?.[1]).toEqual({
      kind: 'retryable',
      errorCode: 'QUEUE_PUBLISH_EXCEPTION',
      operatorSafeSummary: 'Queue publisher returned an unclassified exception',
    });
    expect(recordFailure.mock.calls[0]?.[2]).toEqual(new Date('2026-08-14T03:00:02.000Z'));
    expect(JSON.stringify(recordFailure.mock.calls)).not.toContain('sensitive child');
  });

  it('leaves a queue-accepted event for lease recovery when acknowledgement storage fails', async () => {
    const repository = new OutboxRepository({ query: vi.fn() });
    vi.spyOn(repository, 'recoverExpiredLeases').mockResolvedValue({ retryWait: 0, dead: 0 });
    vi.spyOn(repository, 'claimBatch').mockResolvedValue([lease()]);
    vi.spyOn(repository, 'markPublished').mockRejectedValue(new Error('database unavailable'));
    const recordFailure = vi.spyOn(repository, 'recordFailure');

    const result = await publishAvailable({
      repository,
      queue: { publish: vi.fn().mockResolvedValue({ outcome: 'published' }) },
      householdId,
      queueName: 'conversation',
      workerId: 'conversation.worker-1',
    });

    expect(result).toMatchObject({ claimed: 1, leaseLost: 1, retryWait: 0 });
    expect(recordFailure).not.toHaveBeenCalled();
  });
});

describe('transaction and idempotent-consumer boundaries', () => {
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
    const transactions: TransactionPort = {
      async withTransaction(operation) {
        let receiptInTransaction = receiptCommitted;
        let writesInTransaction = domainWrites;
        const transaction = {
          query: vi.fn(async (sql: string) => {
            if (sql.includes('INSERT INTO outbox_consumptions')) {
              if (receiptInTransaction) {
                return { rows: [], rowCount: 0 };
              }
              receiptInTransaction = true;
              return { rows: [], rowCount: 1 };
            }
            writesInTransaction += 1;
            return { rows: [], rowCount: 1 };
          }),
        } as unknown as Parameters<typeof operation>[0];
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
      consumerName: 'profile.projector.v1',
    } as const;

    await expect(
      consumer.consumeOnce(input, async (transaction) => {
        await transaction.query('UPDATE synthetic_domain_state SET version = version + 1');
        throw new Error('simulated crash');
      }),
    ).rejects.toThrow('simulated crash');
    expect(receiptCommitted).toBe(false);
    expect(domainWrites).toBe(0);

    await expect(
      consumer.consumeOnce(input, async (transaction) => {
        await transaction.query('UPDATE synthetic_domain_state SET version = version + 1');
      }),
    ).resolves.toBe('processed');
    await expect(consumer.consumeOnce(input, async () => undefined)).resolves.toBe('duplicate');
    expect(receiptCommitted).toBe(true);
    expect(domainWrites).toBe(1);
  });
});
