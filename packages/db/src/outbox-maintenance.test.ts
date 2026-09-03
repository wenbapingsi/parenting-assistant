import { describe, expect, it, vi } from 'vitest';

import {
  OutboxRepository,
  OutboxValidationError,
  PgOutboxMaintenanceRepository,
  publishServiceOutbox,
  reconcileServiceOutbox,
} from './index.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const outboxEventId = '00000000-0000-7000-8000-000000000002';
const leasedUntil = new Date('2026-08-17T03:00:30.000Z');

function leaseRow() {
  return {
    id: outboxEventId,
    household_id: householdId,
    queue_name: 'conversation',
    event_name: 'channel.message.received.v1',
    attempt_count: 2,
    max_attempts: 5,
    lease_owner: 'runtime.worker-1',
    lease_token: 'a'.repeat(64),
    leased_until: leasedUntil,
  };
}

describe('service-wide outbox maintenance repository', () => {
  it('recovers a bounded global batch of expired publisher leases', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        { status: 'publish_uncertain' },
        { status: 'published' },
        { status: 'publish_uncertain' },
      ],
      rowCount: 3,
    });
    const repository = new PgOutboxMaintenanceRepository({ query });

    await expect(repository.recoverExpiredPublisherLeases('conversation', 20)).resolves.toEqual({
      publishUncertain: 2,
    });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("status = 'publishing'");
    expect(sql).toContain('WITH household_candidates AS MATERIALIZED');
    expect(sql).toContain("household.status = 'active'");
    expect(sql).toContain('FOR UPDATE OF household SKIP LOCKED');
    expect(sql).toContain('ORDER BY household.id, event.leased_until, event.id');
    expect(sql).toContain('FOR UPDATE OF event SKIP LOCKED');
    expect(sql).toContain('LIMIT $2');
    expect(sql.indexOf('FOR UPDATE OF household SKIP LOCKED')).toBeLessThan(
      sql.indexOf('LIMIT $2'),
    );
    expect(sql).toContain("event.publisher_lease_kind = 'reconcile'");
    expect(sql).toContain("THEN 'published'");
    expect(sql).toContain("ELSE 'publish_uncertain'");
    expect(sql).not.toContain('reconciliation_attempt_count =');
    expect(sql).not.toMatch(/WHERE household_id = \$\d/u);
    expect(query.mock.calls[0]?.[1]).toEqual(['conversation', 20]);
  });

  it('marks an exact retained failed job published but exposes it as terminal', async () => {
    const database = { query: vi.fn() };
    const maintenance = new PgOutboxMaintenanceRepository(database);
    const outbox = new OutboxRepository(database);
    vi.spyOn(maintenance, 'recoverExpiredPublisherLeases').mockResolvedValue({
      publishUncertain: 0,
    });
    vi.spyOn(maintenance, 'claimPublishable').mockResolvedValue([
      {
        eventId: outboxEventId,
        householdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        attemptCount: 1,
        maxAttempts: 5,
        leaseOwner: 'runtime.worker-1',
        leaseToken: 'a'.repeat(64),
        leasedUntil: leasedUntil.toISOString(),
      },
    ]);
    const finalize = vi
      .spyOn(outbox, 'finalizePublishedReconciliation')
      .mockResolvedValue('terminal');
    const recordFailure = vi.spyOn(outbox, 'recordFailure');

    await expect(
      publishServiceOutbox({
        maintenance,
        outbox,
        queue: {
          publish: vi.fn(async () => ({
            outcome: 'terminal' as const,
            retainedState: 'failed' as const,
            attemptsMade: 1,
            maxAttempts: 5,
          })),
        },
        queueName: 'conversation',
        consumerName: 'conversation.consumer.v1',
        workerId: 'runtime.worker-1',
      }),
    ).resolves.toMatchObject({ claimed: 1, terminal: 1, published: 0, duplicate: 0 });
    expect(finalize).toHaveBeenCalledOnce();
    expect(recordFailure).not.toHaveBeenCalled();
  });

  it('keeps ambiguous queue acknowledgement in publish_uncertain without leaking errors', async () => {
    const database = { query: vi.fn() };
    const maintenance = new PgOutboxMaintenanceRepository(database);
    const outbox = new OutboxRepository(database);
    vi.spyOn(maintenance, 'recoverExpiredPublisherLeases').mockResolvedValue({
      publishUncertain: 0,
    });
    vi.spyOn(maintenance, 'claimPublishable').mockResolvedValue([
      {
        eventId: outboxEventId,
        householdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        attemptCount: 1,
        maxAttempts: 5,
        leaseOwner: 'runtime.worker-1',
        leaseToken: 'a'.repeat(64),
        leasedUntil: leasedUntil.toISOString(),
      },
    ]);
    const privateError = 'redis://operator:secret@example.test/private-child';
    const recordFailure = vi.spyOn(outbox, 'recordFailure').mockResolvedValue('publish_uncertain');

    await expect(
      publishServiceOutbox({
        maintenance,
        outbox,
        queue: { publish: vi.fn().mockRejectedValue(new Error(privateError)) },
        queueName: 'conversation',
        consumerName: 'conversation.consumer.v1',
        workerId: 'runtime.worker-1',
      }),
    ).resolves.toMatchObject({ claimed: 1, uncertain: 1 });
    expect(recordFailure.mock.calls[0]?.[1]).toEqual({
      kind: 'uncertain',
      errorCode: 'QUEUE_PUBLISH_UNCERTAIN',
      operatorSafeSummary: 'Queue acceptance could not be confirmed',
    });
    expect(JSON.stringify(recordFailure.mock.calls)).not.toContain(privateError);
  });

  it('reconciles globally with the stable reference and surfaces terminal retention', async () => {
    const database = { query: vi.fn() };
    const maintenance = new PgOutboxMaintenanceRepository(database);
    const outbox = new OutboxRepository(database);
    vi.spyOn(maintenance, 'flagReceiptGaps').mockResolvedValue(2);
    vi.spyOn(maintenance, 'claimPublishedWithoutConsumption').mockResolvedValue([
      {
        eventId: outboxEventId,
        householdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        attemptCount: 1,
        maxAttempts: 5,
        leaseOwner: 'runtime.reconciler-1',
        leaseToken: 'a'.repeat(64),
        leasedUntil: leasedUntil.toISOString(),
      },
    ]);
    vi.spyOn(outbox, 'finalizePublishedReconciliation').mockResolvedValue('terminal');

    await expect(
      reconcileServiceOutbox({
        maintenance,
        outbox,
        queue: {
          publish: vi.fn(async () => ({
            outcome: 'terminal' as const,
            retainedState: 'failed' as const,
            attemptsMade: 1,
            maxAttempts: 5,
          })),
        },
        queueName: 'conversation',
        consumerName: 'conversation.consumer.v1',
        workerId: 'runtime.reconciler-1',
      }),
    ).resolves.toMatchObject({ claimed: 1, terminal: 1, flagged: 2 });
  });

  it('claims only ID-only service work and fences the publisher lease', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [leaseRow()], rowCount: 1 });
    const repository = new PgOutboxMaintenanceRepository({ query });

    await expect(
      repository.claimPublishable({
        queueName: 'conversation',
        workerId: 'runtime.worker-1',
        limit: 10,
        leaseMs: 45_000,
      }),
    ).resolves.toEqual([
      {
        eventId: outboxEventId,
        householdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        attemptCount: 2,
        maxAttempts: 5,
        leaseOwner: 'runtime.worker-1',
        leaseToken: 'a'.repeat(64),
        leasedUntil: leasedUntil.toISOString(),
      },
    ]);
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('WITH household_candidates AS MATERIALIZED');
    expect(sql).toContain("status IN ('pending', 'publish_uncertain', 'retry_wait')");
    expect(sql).toContain("household.status = 'active'");
    expect(sql).toContain('FOR UPDATE OF household SKIP LOCKED');
    expect(sql).toContain('ORDER BY household.id, event.available_at, event.created_at, event.id');
    expect(sql).toContain('FOR UPDATE OF event SKIP LOCKED');
    expect(sql.indexOf('FOR UPDATE OF household SKIP LOCKED')).toBeLessThan(
      sql.indexOf('LIMIT $2'),
    );
    expect(sql).toContain('outbox_consumer_failures');
    expect(sql).not.toContain('failure.status');
    expect(sql).toContain("publisher_lease_kind = 'publish'");
    expect(sql).not.toMatch(/payload|message_body|external_user/iu);
    expect(query.mock.calls[0]?.[1]).toEqual([
      'conversation',
      10,
      'runtime.worker-1',
      expect.stringMatching(/^[a-f0-9]{64}$/u),
      45_000,
    ]);
  });

  it('uses the PostgreSQL clock and a fixed route when reconciling receipts', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [leaseRow()], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 2 });
    const repository = new PgOutboxMaintenanceRepository({ query });
    const options = {
      queueName: 'conversation',
      consumerName: 'conversation.consumer.v1',
      workerId: 'runtime.reconciler-1',
      graceMs: 120_000,
      maxReconciliations: 3,
      limit: 15,
      leaseMs: 30_000,
    } as const;

    await expect(repository.claimPublishedWithoutConsumption(options)).resolves.toHaveLength(1);
    await expect(repository.flagReceiptGaps(options)).resolves.toBe(2);

    for (const call of query.mock.calls) {
      const sql = String(call[0]);
      expect(sql).toContain("clock_timestamp() - ($2::integer * interval '1 millisecond')");
      expect(sql).toContain('outbox_consumptions');
      expect(sql).toContain("household.status = 'active'");
      expect(sql).toContain('consumer_name = $4');
      expect(sql).toContain('WITH household_candidates AS MATERIALIZED');
      expect(sql).toContain('FOR UPDATE OF household SKIP LOCKED');
      expect(sql).toContain('ORDER BY household.id, event.published_at, event.id');
      expect(sql).toContain('FOR UPDATE OF event SKIP LOCKED');
      expect(sql).not.toContain('payload');
    }
    const claimSql = String(query.mock.calls[0]?.[0]);
    expect(claimSql.indexOf('FOR UPDATE OF household SKIP LOCKED')).toBeLessThan(
      claimSql.indexOf('LIMIT $5'),
    );
    expect(claimSql).toContain('outbox_consumer_failures');
    expect(claimSql).not.toContain('failure.status');
    expect(claimSql).not.toContain('reconciliation_attempt_count + 1');
    expect(claimSql).toContain("publisher_lease_kind = 'reconcile'");
    expect(query.mock.calls[0]?.[1]).toEqual([
      'conversation',
      120_000,
      3,
      'conversation.consumer.v1',
      15,
      'runtime.reconciler-1',
      expect.stringMatching(/^[a-f0-9]{64}$/u),
      30_000,
    ]);
  });

  it('rejects unbounded or caller-controlled routes before SQL', async () => {
    const query = vi.fn();
    const repository = new PgOutboxMaintenanceRepository({ query });

    await expect(
      repository.claimPublishable({
        queueName: '../all',
        workerId: 'runtime.worker-1',
      }),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    await expect(
      repository.claimPublishedWithoutConsumption({
        queueName: 'conversation',
        consumerName: 'private child text',
        workerId: 'runtime.worker-1',
        graceMs: 1,
      }),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(query).not.toHaveBeenCalled();
  });
});
