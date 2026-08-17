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

    try {
      let resolveConsumed: (() => void) | undefined;
      const consumed = new Promise<void>((resolve) => {
        resolveConsumed = resolve;
      });
      worker = new BullMqOutboxWorker({
        registry,
        queueClass: 'conversation',
        workerName: 'conversation.live-test',
        consumerName: 'conversation.consumer.v1',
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
          expect(delivery).toMatchObject({ householdId, outboxEventId });
          resolveConsumed?.();
          return 'processed';
        }),
      });
      await expect(worker.readiness()).resolves.toEqual({ ready: true, code: 'READY' });
      await expect(
        publisher.publish('conversation', {
          id: outboxEventId,
          type: 'channel.message.received.v1',
          payload: { householdId, outboxEventId },
        }),
      ).resolves.toMatchObject({ outcome: 'published', maxAttempts: 5 });
      await consumed;
      await expect(
        publisher.publish('conversation', {
          id: outboxEventId,
          type: 'channel.message.received.v1',
          payload: { householdId, outboxEventId },
        }),
      ).resolves.toMatchObject({
        outcome: 'duplicate',
        maxAttempts: 5,
      });
    } finally {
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
