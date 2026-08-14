import type {
  MinimalOutboxQueueJob,
  OutboxQueuePort,
  OutboxQueuePublishResult,
} from '@parenting-assistant/db';
import type { JobsOptions } from 'bullmq';

import { OutboxQueuePayloadSchema, OutboxReferenceJobSchema } from './contracts.js';
import { QueueJobContractError, QueueJobIdConflictError, QueuePublishError } from './errors.js';
import type { RetainedQueueJob } from './registry.js';
import type { QueueRegistry } from './registry.js';

export class BullMqOutboxQueuePort implements OutboxQueuePort {
  constructor(private readonly registry: QueueRegistry) {}

  async publish(
    queueName: string,
    candidate: MinimalOutboxQueueJob,
  ): Promise<OutboxQueuePublishResult> {
    const parsed = OutboxReferenceJobSchema.safeParse(candidate);
    if (!parsed.success) throw new QueueJobContractError();

    const registered = this.registry.get(queueName);
    const { id, type, payload } = parsed.data;
    try {
      const existing = await registered.client.getJob(id);
      if (existing !== undefined) {
        assertSameQueueReference(existing, id, type, payload);
        return Object.freeze({ outcome: 'duplicate' });
      }

      const options: JobsOptions = {
        jobId: id,
        attempts: registered.policy.attempts,
        backoff: {
          type: 'exponential',
          delay: registered.policy.backoffDelayMs,
        },
        removeOnComplete: {
          age: registered.policy.completedRetentionSeconds,
          count: registered.policy.completedRetentionCount,
        },
        removeOnFail: {
          age: registered.policy.failedRetentionSeconds,
          count: registered.policy.failedRetentionCount,
        },
        keepLogs: 0,
        stackTraceLimit: 0,
        sizeLimit: 256,
      };
      const added = await registered.client.add(type, Object.freeze(payload), options);
      // BullMQ constructs the add() return value from the caller's request even
      // when another writer wins the same jobId race. Validate both that result
      // and the value actually retained in Redis.
      assertSameQueueReference(added, id, type, payload);
      const retained = await registered.client.getJob(id);
      if (retained === undefined) throw new QueuePublishError();
      assertSameQueueReference(retained, id, type, payload);
      return Object.freeze({ outcome: 'published' });
    } catch (error) {
      if (error instanceof QueueJobContractError || error instanceof QueueJobIdConflictError) {
        throw error;
      }
      // Redis/BullMQ exception strings can contain connection details. The DB
      // outbox classifier receives only this fixed category.
      throw new QueuePublishError();
    }
  }
}

function assertSameQueueReference(
  retained: RetainedQueueJob,
  id: string,
  type: string,
  payload: Readonly<{ householdId: string; outboxEventId: string }>,
): void {
  const retainedPayload = OutboxQueuePayloadSchema.safeParse(retained.data);
  if (
    retained.id !== id ||
    retained.name !== type ||
    !retainedPayload.success ||
    retainedPayload.data.householdId !== payload.householdId ||
    retainedPayload.data.outboxEventId !== payload.outboxEventId
  ) {
    throw new QueueJobIdConflictError();
  }
}
