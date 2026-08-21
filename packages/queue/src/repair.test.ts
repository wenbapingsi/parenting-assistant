import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  OutboxQueuePublishResult,
  PreparedOutboxRepair,
  RepairQueueState,
} from '@parenting-assistant/db';

import {
  BullMqOutboxRepairQueuePort,
  executeOutboxRepair,
  QueueRegistry,
  type OutboxRepairQueuePort,
  type OutboxRepairRepositoryPort,
  type QueueClient,
  type RetainedQueueJob,
} from './index.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const outboxEventId = '00000000-0000-7000-8000-000000000002';
const repairId = '00000000-0000-7000-8000-000000000003';
const requestId = '00000000-0000-7000-8000-000000000004';
const repairToken = 'a'.repeat(64);

function repair(overrides: Partial<PreparedOutboxRepair> = {}): PreparedOutboxRepair {
  return Object.freeze({
    repairId,
    requestId,
    householdId,
    outboxEventId,
    queueName: 'conversation',
    eventName: 'channel.message.received.v1',
    consumerName: 'conversation.consumer.v1',
    strategy: 'requeue_if_absent',
    status: 'prepared',
    repairToken,
    repairExpiresAt: '2099-08-17T03:05:00.000Z',
    observedQueueState: undefined,
    job: Object.freeze({
      id: outboxEventId,
      type: 'channel.message.received.v1',
      payload: Object.freeze({ householdId, outboxEventId }),
    }),
    ...overrides,
  });
}

function input() {
  return {
    repairId,
    requestId,
    householdId,
    outboxEventId,
    queueName: 'conversation',
    eventName: 'channel.message.received.v1',
    consumerName: 'conversation.consumer.v1',
    actorKind: 'system' as const,
    actorReference: 'system:recovery-worker' as const,
    repairOwner: 'system:recovery-worker' as const,
  };
}

function publication(
  outcome: OutboxQueuePublishResult['outcome'] = 'published',
  retainedState: OutboxQueuePublishResult['retainedState'] = 'waiting',
  attemptsMade = 0,
): OutboxQueuePublishResult {
  return Object.freeze({ outcome, retainedState, attemptsMade, maxAttempts: 5 });
}

function harness(prepared: PreparedOutboxRepair, states: readonly RepairQueueState[]) {
  const finalized = repair({ status: 'requeued', observedQueueState: 'absent' });
  const prepareRepair = vi.fn(async () => prepared);
  const finalizeRepair = vi.fn(async () => finalized);
  const repository: OutboxRepairRepositoryPort = { prepareRepair, finalizeRepair };
  const inspect = vi.fn<OutboxRepairQueuePort['inspect']>();
  for (const state of states) inspect.mockResolvedValueOnce(state);
  const publishAbsent = vi.fn<OutboxRepairQueuePort['publishAbsent']>(async () => publication());
  const queue: OutboxRepairQueuePort = { inspect, publishAbsent };
  return { repository, queue, finalized, prepareRepair, finalizeRepair, inspect, publishAbsent };
}

function retainedJob(overrides: Partial<RetainedQueueJob> = {}): RetainedQueueJob {
  return {
    id: outboxEventId,
    name: 'channel.message.received.v1',
    data: { householdId, outboxEventId },
    state: 'waiting',
    attemptsMade: 0,
    maxAttempts: 5,
    ...overrides,
  };
}

function adapterHarness() {
  const add = vi.fn<QueueClient['add']>(async () => retainedJob());
  const getJob = vi.fn<QueueClient['getJob']>(async () => retainedJob());
  const client: QueueClient = {
    add,
    getJob,
    waitUntilReady: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  const registry = new QueueRegistry({
    connection: { url: 'redis://explicit.test.invalid:6379/0' },
    config: { namespace: 'repair_test' },
    queueFactory: () => client,
  });
  return { adapter: new BullMqOutboxRepairQueuePort(registry), add, getJob };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('outbox repair saga', () => {
  it('commits an intent before recreating only an absent canonical job', async () => {
    const context = harness(repair(), ['absent']);

    await expect(
      executeOutboxRepair({ repository: context.repository, queue: context.queue, input: input() }),
    ).resolves.toBe(context.finalized);

    expect(context.prepareRepair).toHaveBeenCalledBefore(context.inspect);
    expect(context.inspect).toHaveBeenCalledWith('conversation', repair().job);
    expect(context.publishAbsent).toHaveBeenCalledWith('conversation', repair().job);
    expect(context.finalizeRepair).toHaveBeenCalledWith({
      repairId,
      householdId,
      outboxEventId,
      queueName: 'conversation',
      eventName: 'channel.message.received.v1',
      consumerName: 'conversation.consumer.v1',
      repairToken,
      observedQueueState: 'absent',
      queueRequeued: true,
    });
    expect(context.publishAbsent).toHaveBeenCalledBefore(context.finalizeRepair);
  });

  it('finalizes completed-without-receipt for manual review and failed as terminal', async () => {
    for (const [state, status] of [
      ['completed', 'manual_review'],
      ['failed', 'terminalized'],
    ] as const) {
      const context = harness(repair(), [state]);
      const finalized = repair({
        status,
        observedQueueState: state,
        repairExpiresAt: undefined,
      });
      context.finalizeRepair.mockResolvedValueOnce(finalized);

      await expect(
        executeOutboxRepair({
          repository: context.repository,
          queue: context.queue,
          input: input(),
        }),
      ).resolves.toBe(finalized);

      expect(context.publishAbsent).not.toHaveBeenCalled();
      expect(context.finalizeRepair).toHaveBeenCalledWith(
        expect.objectContaining({ observedQueueState: state, queueRequeued: false }),
      );
    }
  });

  it('terminalizes a surviving old retry budget after Redis data loss', async () => {
    const context = harness(repair({ strategy: 'terminalize' }), ['absent']);

    await executeOutboxRepair({
      repository: context.repository,
      queue: context.queue,
      input: input(),
    });

    expect(context.publishAbsent).not.toHaveBeenCalled();
    expect(context.finalizeRepair).toHaveBeenCalledWith(
      expect.objectContaining({ observedQueueState: 'absent', queueRequeued: false }),
    );
  });

  it.each(['waiting', 'delayed', 'active'] as const)(
    'converges an exact retained %s job without resetting its attempt budget',
    async (state) => {
      const observedRunnable = repair({
        status: 'observed_runnable',
        observedQueueState: state,
        repairExpiresAt: undefined,
      });
      const context = harness(repair(), [state]);
      context.finalizeRepair.mockResolvedValueOnce(observedRunnable);

      await expect(
        executeOutboxRepair({
          repository: context.repository,
          queue: context.queue,
          input: input(),
        }),
      ).resolves.toBe(observedRunnable);

      expect(context.publishAbsent).not.toHaveBeenCalled();
      expect(context.finalizeRepair).toHaveBeenCalledWith(
        expect.objectContaining({ observedQueueState: state, queueRequeued: false }),
      );
    },
  );

  it('uses the publisher retained observation when a concurrent writer wins the absent race', async () => {
    const context = harness(repair(), ['absent']);
    context.publishAbsent.mockResolvedValueOnce(publication('duplicate', 'active', 2));

    await executeOutboxRepair({
      repository: context.repository,
      queue: context.queue,
      input: input(),
    });

    expect(context.inspect).toHaveBeenCalledOnce();
    expect(context.finalizeRepair).toHaveBeenCalledWith(
      expect.objectContaining({ observedQueueState: 'active', queueRequeued: false }),
    );
  });

  it('replays a crash after Redis add as observed_runnable without publishing again', async () => {
    const prepared = repair();
    const observedRunnable = repair({
      status: 'observed_runnable',
      observedQueueState: 'waiting',
      repairExpiresAt: undefined,
    });
    const context = harness(prepared, ['absent', 'waiting']);
    context.finalizeRepair
      .mockRejectedValueOnce(new Error('postgres://operator:secret@example.test/finalize'))
      .mockResolvedValueOnce(observedRunnable);

    await expect(
      executeOutboxRepair({ repository: context.repository, queue: context.queue, input: input() }),
    ).rejects.toThrow();
    await expect(
      executeOutboxRepair({ repository: context.repository, queue: context.queue, input: input() }),
    ).resolves.toBe(observedRunnable);

    expect(context.publishAbsent).toHaveBeenCalledOnce();
    expect(context.finalizeRepair).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ observedQueueState: 'absent', queueRequeued: true }),
    );
    expect(context.finalizeRepair).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ observedQueueState: 'waiting', queueRequeued: false }),
    );
  });

  it('maps a retained terminal result from the publication race to failed without retrying it', async () => {
    const context = harness(repair(), ['absent']);
    context.publishAbsent.mockResolvedValueOnce(publication('terminal', 'failed', 5));

    await executeOutboxRepair({
      repository: context.repository,
      queue: context.queue,
      input: input(),
    });

    expect(context.publishAbsent).toHaveBeenCalledOnce();
    expect(context.finalizeRepair).toHaveBeenCalledWith(
      expect.objectContaining({ observedQueueState: 'failed', queueRequeued: false }),
    );
  });

  it('checks the PostgreSQL repair expiry before every Redis touch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-17T03:00:00.000Z'));
    const context = harness(repair({ repairExpiresAt: '2026-08-17T03:00:01.000Z' }), ['absent']);
    context.inspect.mockReset().mockImplementationOnce(async () => {
      vi.setSystemTime(new Date('2026-08-17T03:00:02.000Z'));
      return 'absent';
    });

    await expect(
      executeOutboxRepair({ repository: context.repository, queue: context.queue, input: input() }),
    ).rejects.toMatchObject({
      code: 'QUEUE_REPAIR_LEASE_EXPIRED',
      message: 'Queue repair lease expired',
    });
    expect(context.inspect).toHaveBeenCalledOnce();
    expect(context.publishAbsent).not.toHaveBeenCalled();
    expect(context.finalizeRepair).not.toHaveBeenCalled();
  });

  it.each([undefined, 'invalid', '2026-08-17T02:59:59.999Z'])(
    'does not inspect Redis with an expired or malformed repair fence (%s)',
    async (repairExpiresAt) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-08-17T03:00:00.000Z'));
      const context = harness(repair({ repairExpiresAt }), []);

      await expect(
        executeOutboxRepair({
          repository: context.repository,
          queue: context.queue,
          input: input(),
        }),
      ).rejects.toMatchObject({ code: 'QUEUE_REPAIR_LEASE_EXPIRED' });
      expect(context.inspect).not.toHaveBeenCalled();
      expect(context.publishAbsent).not.toHaveBeenCalled();
      expect(context.finalizeRepair).not.toHaveBeenCalled();
    },
  );

  it('does not touch Redis when idempotent prepare found a terminal audit result', async () => {
    const completed = repair({
      status: 'observed_consumed',
      observedQueueState: 'not_inspected',
      repairExpiresAt: undefined,
    });
    const context = harness(completed, []);

    await expect(
      executeOutboxRepair({ repository: context.repository, queue: context.queue, input: input() }),
    ).resolves.toBe(completed);
    expect(context.inspect).not.toHaveBeenCalled();
    expect(context.publishAbsent).not.toHaveBeenCalled();
    expect(context.finalizeRepair).not.toHaveBeenCalled();
  });
});

describe('BullMQ repair queue boundary', () => {
  it.each([
    ['waiting', 0],
    ['delayed', 1],
    ['active', 2],
    ['completed', 3],
    ['failed', 5],
  ] as const)('returns an exact validated %s observation', async (state, attemptsMade) => {
    const context = adapterHarness();
    context.getJob.mockResolvedValueOnce(retainedJob({ state, attemptsMade }));

    await expect(context.adapter.inspect('conversation', repair().job)).resolves.toBe(state);
    expect(context.add).not.toHaveBeenCalled();
  });

  it.each([
    { state: 'unknown' as const },
    { attemptsMade: undefined },
    { attemptsMade: -1 },
    { attemptsMade: 1.5 },
    { attemptsMade: 6 },
    { maxAttempts: undefined },
    { maxAttempts: 0 },
    { maxAttempts: 26 },
  ])('maps polluted retained attempt/state data to a fixed repair error', async (pollution) => {
    const context = adapterHarness();
    context.getJob.mockResolvedValueOnce(retainedJob(pollution));

    await expect(context.adapter.inspect('conversation', repair().job)).rejects.toMatchObject({
      code: 'QUEUE_REPAIR_FAILED',
      message: 'Queue repair operation failed',
    });
  });

  it('maps raw Redis inspect errors to a fixed repair error', async () => {
    const context = adapterHarness();
    context.getJob.mockRejectedValueOnce(
      new Error('redis://operator:secret@example.test/private-inspect'),
    );

    const observed = context.adapter.inspect('conversation', repair().job);
    await expect(observed).rejects.toMatchObject({
      code: 'QUEUE_REPAIR_FAILED',
      message: 'Queue repair operation failed',
    });
    await expect(observed).rejects.not.toThrow(/operator|secret|private-inspect/u);
  });

  it('maps raw Redis publication errors to a fixed repair error', async () => {
    const context = adapterHarness();
    context.getJob.mockResolvedValueOnce(undefined);
    context.add.mockRejectedValueOnce(
      new Error('redis://operator:secret@example.test/private-publication'),
    );

    const published = context.adapter.publishAbsent('conversation', repair().job);
    await expect(published).rejects.toMatchObject({
      code: 'QUEUE_REPAIR_FAILED',
      message: 'Queue repair operation failed',
    });
    await expect(published).rejects.not.toThrow(/operator|secret|private-publication/u);
  });
});
