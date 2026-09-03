import { describe, expect, it, vi } from 'vitest';

import {
  OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
  OutboxValidationError,
  PgOutboxRepairRepository,
  type PrepareOutboxRepairInput,
  type Queryable,
  type TransactionPort,
} from './index.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const outboxEventId = '00000000-0000-7000-8000-000000000002';
const repairId = '00000000-0000-7000-8000-000000000003';
const requestId = '00000000-0000-7000-8000-000000000004';
const secondRepairId = '00000000-0000-7000-8000-000000000005';
const secondRequestId = '00000000-0000-7000-8000-000000000006';
const secondOutboxEventId = '00000000-0000-7000-8000-000000000007';
const queueName = 'conversation';
const eventName = 'channel.message.received.v1';
const consumerName = 'conversation.consumer.v1';
const repairToken = 'a'.repeat(64);
const expiresAt = new Date('2099-08-17T03:05:00.000Z');

function eventRow(lastErrorCode: string | null = 'CONSUMER_RECEIPT_MISSING') {
  return {
    id: outboxEventId,
    household_id: householdId,
    queue_name: queueName,
    event_name: eventName,
    last_error_code: lastErrorCode,
  };
}

function repairRow(
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    id: repairId,
    request_id: requestId,
    household_id: householdId,
    outbox_event_id: outboxEventId,
    queue_name: queueName,
    event_name: eventName,
    consumer_name: consumerName,
    actor_kind: 'system',
    actor_reference: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    repair_owner: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    lease_ms: 300_000,
    strategy: 'requeue_if_absent',
    status: 'prepared',
    observed_queue_state: null,
    repair_token: repairToken,
    repair_expires_at: expiresAt,
    lease_expired: false,
    ...overrides,
  };
}

function prepareInput() {
  return {
    repairId,
    requestId,
    householdId,
    outboxEventId,
    queueName,
    eventName,
    consumerName,
    actorKind: 'system' as const,
    actorReference: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    repairOwner: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    leaseMs: 300_000,
  };
}

function finalizeInput(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    repairId,
    householdId,
    outboxEventId,
    queueName,
    eventName,
    consumerName,
    repairToken,
    observedQueueState: 'absent' as const,
    queueRequeued: true,
    ...overrides,
  };
}

function harness(...responses: readonly unknown[]) {
  const query = vi.fn();
  for (const response of responses) query.mockResolvedValueOnce(response);
  const transactions: TransactionPort = {
    async withTransaction<T>(operation: (transaction: Queryable) => Promise<T>): Promise<T> {
      return await operation({ query });
    },
  };
  return { query, repository: new PgOutboxRepairRepository(transactions) };
}

describe('audited outbox repair repository', () => {
  it('prepares an ID-only requeue intent when a receipt marker has no failure row', async () => {
    const context = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [repairRow()], rowCount: 1 },
    );

    await expect(context.repository.prepareRepair(prepareInput())).resolves.toMatchObject({
      repairId,
      requestId,
      householdId,
      outboxEventId,
      queueName,
      eventName,
      consumerName,
      strategy: 'requeue_if_absent',
      status: 'prepared',
      repairToken,
      job: {
        id: outboxEventId,
        type: eventName,
        payload: { householdId, outboxEventId },
      },
    });

    const eventLockSql = String(context.query.mock.calls[0]?.[0]);
    expect(eventLockSql).toContain('WITH active_household AS MATERIALIZED');
    expect(eventLockSql).toContain("household.status = 'active'");
    expect(eventLockSql).toContain('FOR UPDATE OF household');
    expect(eventLockSql).toContain('JOIN outbox_events AS event');
    expect(eventLockSql).toContain('FOR UPDATE OF event');
    expect(eventLockSql.indexOf('FOR UPDATE OF household')).toBeLessThan(
      eventLockSql.indexOf('FOR UPDATE OF event'),
    );
    expect(String(context.query.mock.calls[2]?.[0])).toContain('FROM outbox_consumptions');
    expect(String(context.query.mock.calls[3]?.[0])).toContain('FROM outbox_consumer_failures');
    const insertSql = String(context.query.mock.calls[5]?.[0]);
    expect(insertSql).toContain('INSERT INTO outbox_operator_repairs');
    expect(insertSql).not.toMatch(/payload|message_body|external_user|exception|stack/iu);
    expect(context.query.mock.calls[5]?.[1]).toEqual([
      repairId,
      requestId,
      householdId,
      outboxEventId,
      consumerName,
      queueName,
      eventName,
      'system',
      OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
      'CONSUMER_RECEIPT_MISSING',
      'requeue_if_absent',
      OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
      expect.stringMatching(/^[a-f0-9]{64}$/u),
      300_000,
    ]);
  });

  it('does not restart physical attempts when durable failure 4/5 survives Redis loss', async () => {
    const context = harness(
      { rows: [eventRow(null)], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [{ attempt_count: 4, max_attempts: 5 }], rowCount: 1 },
      { rows: [], rowCount: 0 },
      {
        rows: [repairRow({ strategy: 'terminalize' })],
        rowCount: 1,
      },
    );

    await expect(context.repository.prepareRepair(prepareInput())).resolves.toMatchObject({
      strategy: 'terminalize',
    });
    expect(context.query.mock.calls[5]?.[1]).toEqual(
      expect.arrayContaining(['DURABLE_CONSUMER_FAILURE', 'terminalize']),
    );
  });

  it('records a receipt-first repair and atomically clears stale failure markers', async () => {
    const context = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [{ '?column?': 1 }], rowCount: 1 },
      { rows: [], rowCount: 1 },
      { rows: [], rowCount: 1 },
      {
        rows: [
          repairRow({
            status: 'observed_consumed',
            observed_queue_state: 'not_inspected',
            repair_expires_at: null,
          }),
        ],
        rowCount: 1,
      },
    );

    await expect(context.repository.prepareRepair(prepareInput())).resolves.toMatchObject({
      status: 'observed_consumed',
      observedQueueState: 'not_inspected',
    });
    expect(String(context.query.mock.calls[3]?.[0])).toContain(
      'DELETE FROM outbox_consumer_failures',
    );
    expect(String(context.query.mock.calls[4]?.[0])).toContain('reconciliation_attempt_count = 0');
    expect(String(context.query.mock.calls[5]?.[0])).toContain(
      'INSERT INTO outbox_operator_repairs',
    );
  });

  it('fences an absent-job requeue and resets a marker even when no failure row exists', async () => {
    const context = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [repairRow()], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 1 },
      {
        rows: [
          repairRow({
            status: 'requeued',
            observed_queue_state: 'absent',
            repair_expires_at: null,
          }),
        ],
        rowCount: 1,
      },
    );

    await expect(context.repository.finalizeRepair(finalizeInput())).resolves.toMatchObject({
      status: 'requeued',
      observedQueueState: 'absent',
    });
    expect(String(context.query.mock.calls[0]?.[0])).toContain('FOR UPDATE');
    expect(String(context.query.mock.calls[1]?.[0])).toContain('repair_token = $7');
    expect(String(context.query.mock.calls[4]?.[0])).toContain('reconciliation_attempt_count = 0');
    expect(JSON.stringify(context.query.mock.calls)).not.toContain('QUEUE_REPAIR_TERMINAL');
  });

  it('terminalizes an old 4/5 failure instead of accepting a reset 1/3 generation', async () => {
    const prepared = repairRow({ strategy: 'terminalize' });
    const context = harness(
      { rows: [eventRow(null)], rowCount: 1 },
      { rows: [prepared], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [{ attempt_count: 4, max_attempts: 5 }], rowCount: 1 },
      { rows: [], rowCount: 1 },
      { rows: [], rowCount: 1 },
      {
        rows: [
          repairRow({
            strategy: 'terminalize',
            status: 'terminalized',
            observed_queue_state: 'absent',
            repair_expires_at: null,
          }),
        ],
        rowCount: 1,
      },
    );

    await expect(
      context.repository.finalizeRepair(
        finalizeInput({ observedQueueState: 'absent', queueRequeued: false }),
      ),
    ).resolves.toMatchObject({ status: 'terminalized' });
    const terminalSql = String(context.query.mock.calls[4]?.[0]);
    expect(terminalSql).toContain("status = 'dead'");
    expect(terminalSql).toContain("error_code = 'QUEUE_REPAIR_TERMINAL'");
    expect(context.query.mock.calls[4]?.[1]).toEqual([
      householdId,
      outboxEventId,
      consumerName,
      4,
      5,
    ]);
    expect(JSON.stringify(context.query.mock.calls)).not.toContain('max_attempts, 3');
  });

  it('lets a concurrently committed receipt win and removes stale failure state', async () => {
    const context = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [repairRow()], rowCount: 1 },
      { rows: [{ '?column?': 1 }], rowCount: 1 },
      { rows: [], rowCount: 1 },
      { rows: [], rowCount: 1 },
      {
        rows: [
          repairRow({
            status: 'observed_consumed',
            observed_queue_state: 'not_inspected',
            repair_expires_at: null,
          }),
        ],
        rowCount: 1,
      },
    );

    await expect(
      context.repository.finalizeRepair(
        finalizeInput({ observedQueueState: 'failed', queueRequeued: false }),
      ),
    ).resolves.toMatchObject({ status: 'observed_consumed' });
    expect(String(context.query.mock.calls[3]?.[0])).toContain(
      'DELETE FROM outbox_consumer_failures',
    );
    expect(JSON.stringify(context.query.mock.calls)).not.toContain('QUEUE_REPAIR_TERMINAL');
  });

  it('atomically terminalizes an expired same-request replay without returning prepared state', async () => {
    const expired = repairRow({
      lease_expired: true,
      repair_expires_at: new Date('2026-08-17T02:59:59.000Z'),
    });
    const context = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [expired], rowCount: 1 },
      {
        rows: [
          repairRow({
            status: 'manual_review',
            observed_queue_state: 'unknown',
            repair_expires_at: null,
            lease_expired: undefined,
          }),
        ],
        rowCount: 1,
      },
    );

    await expect(context.repository.prepareRepair(prepareInput())).resolves.toMatchObject({
      repairId,
      status: 'manual_review',
      repairExpiresAt: undefined,
    });
    const expiry = String(context.query.mock.calls[2]?.[0]);
    expect(expiry).toContain("SET status = 'manual_review'");
    expect(expiry).toContain('repair_expires_at <= clock_timestamp()');
    expect(JSON.stringify(context.query.mock.calls)).not.toContain(
      'INSERT INTO outbox_operator_repairs',
    );
  });

  it('binds request replay to every immutable coordinate before exposing its token', async () => {
    const exact = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [repairRow()], rowCount: 1 },
    );
    await expect(exact.repository.prepareRepair(prepareInput())).resolves.toMatchObject({
      status: 'prepared',
      repairToken,
    });

    for (const mismatch of [{ repairId: secondRepairId }, { leaseMs: 300_001 }] as const) {
      const context = harness(
        { rows: [eventRow()], rowCount: 1 },
        { rows: [repairRow()], rowCount: 1 },
      );
      await expect(
        context.repository.prepareRepair({ ...prepareInput(), ...mismatch }),
      ).rejects.toThrow('different immutable coordinates');
    }

    const tamperedPrincipal = harness(
      { rows: [eventRow()], rowCount: 1 },
      {
        rows: [repairRow({ actor_reference: 'system:other-worker' })],
        rowCount: 1,
      },
    );
    await expect(tamperedPrincipal.repository.prepareRepair(prepareInput())).rejects.toThrow(
      'different immutable coordinates',
    );
  });

  it('expires an old active repair under the event lock before a new request takes over', async () => {
    const expired = repairRow({
      lease_expired: true,
      repair_expires_at: new Date('2026-08-17T02:59:59.000Z'),
    });
    const replacement = repairRow({
      id: secondRepairId,
      request_id: secondRequestId,
      repair_token: 'b'.repeat(64),
    });
    const context = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [expired], rowCount: 1 },
      {
        rows: [
          repairRow({
            status: 'manual_review',
            observed_queue_state: 'unknown',
            repair_expires_at: null,
          }),
        ],
        rowCount: 1,
      },
      { rows: [replacement], rowCount: 1 },
    );

    await expect(
      context.repository.prepareRepair({
        ...prepareInput(),
        repairId: secondRepairId,
        requestId: secondRequestId,
      }),
    ).resolves.toMatchObject({ repairId: secondRepairId, status: 'prepared' });
    expect(String(context.query.mock.calls[5]?.[0])).toContain("SET status = 'manual_review'");
    expect(String(context.query.mock.calls[6]?.[0])).toContain(
      'INSERT INTO outbox_operator_repairs',
    );
  });

  it('closes a retained runnable repair without treating it as manual review', async () => {
    const context = harness(
      { rows: [eventRow()], rowCount: 1 },
      { rows: [repairRow()], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 1 },
      {
        rows: [
          repairRow({
            status: 'observed_runnable',
            observed_queue_state: 'waiting',
            repair_expires_at: null,
          }),
        ],
        rowCount: 1,
      },
    );

    await expect(
      context.repository.finalizeRepair(
        finalizeInput({ observedQueueState: 'waiting', queueRequeued: false }),
      ),
    ).resolves.toMatchObject({
      status: 'observed_runnable',
      observedQueueState: 'waiting',
    });
    expect(context.query.mock.calls[5]?.[1]).toEqual([
      repairId,
      repairToken,
      'observed_runnable',
      'waiting',
    ]);
  });

  it('discovers marker and failure candidates through separate bounded indexable branches', async () => {
    const context = harness(
      {
        rows: [
          {
            household_id: householdId,
            outbox_event_id: outboxEventId,
            queue_name: queueName,
            event_name: eventName,
            consumer_name: consumerName,
            reason_code: 'CONSUMER_RECEIPT_MISSING',
            updated_at: '2026-08-17T03:00:00.000Z',
          },
          {
            household_id: householdId,
            outbox_event_id: secondOutboxEventId,
            queue_name: queueName,
            event_name: eventName,
            consumer_name: consumerName,
            reason_code: 'CONSUMER_RECEIPT_MISSING',
            updated_at: '2026-08-17T02:59:00.000Z',
          },
        ],
        rowCount: 2,
      },
      {
        rows: [
          {
            household_id: householdId,
            outbox_event_id: outboxEventId,
            queue_name: queueName,
            event_name: eventName,
            consumer_name: consumerName,
            reason_code: 'DURABLE_CONSUMER_FAILURE',
            updated_at: '2026-08-17T03:00:00.000Z',
          },
        ],
        rowCount: 1,
      },
    );

    await expect(context.repository.listCandidates(queueName, consumerName, 10)).resolves.toEqual([
      expect.objectContaining({ outboxEventId: secondOutboxEventId }),
      expect.objectContaining({
        outboxEventId,
        reasonCode: 'DURABLE_CONSUMER_FAILURE',
      }),
    ]);
    const markerSql = String(context.query.mock.calls[0]?.[0]);
    const failureSql = String(context.query.mock.calls[1]?.[0]);
    expect(markerSql).toContain("event.last_error_code = 'CONSUMER_RECEIPT_MISSING'");
    expect(markerSql).not.toMatch(/\sOR\s/u);
    expect(failureSql).toContain('FROM outbox_consumer_failures AS failure');
    expect(failureSql).not.toMatch(/LEFT JOIN|\sOR\s/u);
    for (const sql of [markerSql, failureSql]) {
      expect(sql).toContain('JOIN households AS household');
      expect(sql).toContain("household.status = 'active'");
      expect(sql).toContain('repair.repair_expires_at > clock_timestamp()');
      expect(sql).toContain('LIMIT $3');
    }
  });

  it('rejects route spoofing and arbitrary actor text before starting a repair', async () => {
    const invalid = harness();
    await expect(
      invalid.repository.prepareRepair({
        ...prepareInput(),
        actorReference: 'private child diagnosis\nredis://secret',
      } as unknown as PrepareOutboxRepairInput),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(invalid.query).not.toHaveBeenCalled();

    const wrongRoute = harness({ rows: [], rowCount: 0 });
    await expect(
      wrongRoute.repository.prepareRepair({
        ...prepareInput(),
        eventName: 'channel.message.tampered.v1',
      }),
    ).rejects.toBeInstanceOf(OutboxValidationError);
    expect(wrongRoute.query).toHaveBeenCalledOnce();
  });
});
