import { randomUUID } from 'node:crypto';

import { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';

import {
  BullMqOutboxQueuePort,
  BullMqOutboxWorker,
  defineIdempotentOutboxJobHandler,
  QueueRegistry,
  redisConnectionFromUrl,
} from './index.js';

const liveRedisUrl = process.env['PA_REDIS_TEST_URL']?.trim() || undefined;
const householdId = '00000000-0000-7000-8000-000000000011';
const outboxEventId = '00000000-0000-7000-8000-000000000012';

describe.skipIf(liveRedisUrl === undefined)('BullMQ outbox adapter on explicit Redis', () => {
  it('publishes, consumes, and deduplicates a retained ID-only job', async () => {
    if (liveRedisUrl === undefined) throw new Error('PA_REDIS_TEST_URL is required');
    const connection = redisConnectionFromUrl(liveRedisUrl);
    const namespace = `live_${randomUUID().replaceAll('-', '')}`;
    const physicalName = `${namespace}.conversation`;
    const registry = new QueueRegistry({ connection, config: { namespace } });
    const publisher = new BullMqOutboxQueuePort(registry);
    let worker: BullMqOutboxWorker | undefined;
    let releaseHandler: (() => void) | undefined;
    const handlerBlocked = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });

    try {
      let resolveConsumed: ((delivery: unknown) => void) | undefined;
      const consumed = new Promise<unknown>((resolve) => {
        resolveConsumed = resolve;
      });
      let resolveCompleted: ((event: unknown) => void) | undefined;
      const completed = new Promise<unknown>((resolve) => {
        resolveCompleted = resolve;
      });
      await expect(
        publisher.publish('conversation', {
          id: outboxEventId,
          type: 'channel.message.received.v1',
          payload: { householdId, outboxEventId },
        }),
      ).resolves.toEqual({
        outcome: 'published',
        retainedState: 'waiting',
        attemptsMade: 0,
        maxAttempts: 5,
      });

      worker = new BullMqOutboxWorker({
        registry,
        queueClass: 'conversation',
        workerName: 'conversation.live-test',
        consumerName: 'conversation.consumer.v1',
        onEvent(event) {
          if (event.event === 'queue.job.completed') resolveCompleted?.(event);
        },
        failureRecorder: {
          async recordFailure(input) {
            const timestamp = new Date().toISOString();
            return {
              householdId: input.householdId,
              outboxEventId: input.outboxEventId,
              consumerName: input.consumerName,
              status:
                input.kind === 'permanent' || input.attempt >= input.maxAttempts
                  ? 'dead'
                  : 'retrying',
              attempt: input.attempt,
              maxAttempts: input.maxAttempts,
              errorCode: input.errorCode,
              firstFailedAt: timestamp,
              lastFailedAt: timestamp,
              updatedAt: timestamp,
            };
          },
        },
        handler: defineIdempotentOutboxJobHandler('conversation.consumer.v1', async (delivery) => {
          resolveConsumed?.(delivery);
          await handlerBlocked;
          return 'processed';
        }),
      });
      await expect(worker.readiness()).resolves.toEqual({ ready: true, code: 'READY' });
      await expect(consumed).resolves.toMatchObject({
        queueClass: 'conversation',
        eventName: 'channel.message.received.v1',
        householdId,
        outboxEventId,
        attempt: 1,
      });
      await expect(
        publisher.publish('conversation', {
          id: outboxEventId,
          type: 'channel.message.received.v1',
          payload: { householdId, outboxEventId },
        }),
      ).resolves.toEqual({
        outcome: 'duplicate',
        retainedState: 'active',
        attemptsMade: 0,
        maxAttempts: 5,
      });
      releaseHandler?.();
      await expect(completed).resolves.toEqual({
        event: 'queue.job.completed',
        queueClass: 'conversation',
        jobType: 'channel.message.received.v1',
        jobId: outboxEventId,
        attempt: 1,
      });
    } finally {
      releaseHandler?.();
      await worker?.close();
      await registry.close();
      const cleanup = new Queue(physicalName, { connection, prefix: 'parenting' });
      try {
        await cleanup.obliterate({ force: true });
      } finally {
        await cleanup.close();
      }
    }
  }, 20_000);
});
