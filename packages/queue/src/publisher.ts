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
        return retainedOutcome(existing);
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
      return retainedOutcome(retained, 'published');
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

function retainedOutcome(
  retained: RetainedQueueJob,
  acceptedOutcome: 'published' | 'duplicate' = 'duplicate',
): OutboxQueuePublishResult {
  const observation = validatedRetainedQueueObservation(retained);
  if (observation === undefined) throw new QueuePublishError();
  const outcome =
    observation.retainedState === 'failed'
      ? 'terminal'
      : observation.retainedState === 'completed'
        ? 'duplicate'
        : acceptedOutcome;
  return Object.freeze({
    outcome,
    ...observation,
  });
}

export interface RetainedQueueObservation {
  readonly retainedState: Exclude<RetainedQueueJob['state'], 'unknown'>;
  readonly attemptsMade: number;
  readonly maxAttempts: number;
}

/**
 * Validates values read from Redis before they cross the queue boundary. Both
 * counters are required and bounded together: accepting only one would allow a
 * corrupted retained job to reset or enlarge its durable retry budget.
 */
export function validatedRetainedQueueObservation(
  retained: RetainedQueueJob,
): RetainedQueueObservation | undefined {
  if (retained.state === 'unknown') return undefined;
  if (
    typeof retained.attemptsMade !== 'number' ||
    !Number.isSafeInteger(retained.attemptsMade) ||
    retained.attemptsMade < 0 ||
    typeof retained.maxAttempts !== 'number' ||
    !Number.isSafeInteger(retained.maxAttempts) ||
    retained.maxAttempts < 1 ||
    retained.maxAttempts > 25 ||
    retained.attemptsMade > retained.maxAttempts
  ) {
    return undefined;
  }
  return Object.freeze({
    retainedState: retained.state,
    attemptsMade: retained.attemptsMade,
    maxAttempts: retained.maxAttempts,
  });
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
