import type {
  FinalizeOutboxRepairInput,
  MinimalOutboxQueueJob,
  OutboxQueuePublishResult,
  PrepareOutboxRepairInput,
  PreparedOutboxRepair,
  RepairQueueState,
} from '@parenting-assistant/db';

import { OutboxQueuePayloadSchema } from './contracts.js';
import { QueueJobIdConflictError, QueueRepairError } from './errors.js';
import { BullMqOutboxQueuePort, validatedRetainedQueueObservation } from './publisher.js';
import type { QueueRegistry, RetainedQueueJob } from './registry.js';

export interface OutboxRepairQueuePort {
  inspect(queueName: string, job: MinimalOutboxQueueJob): Promise<RepairQueueState>;
  publishAbsent(queueName: string, job: MinimalOutboxQueueJob): Promise<OutboxQueuePublishResult>;
}

export class BullMqOutboxRepairQueuePort implements OutboxRepairQueuePort {
  readonly #publisher: BullMqOutboxQueuePort;

  constructor(private readonly registry: QueueRegistry) {
    this.#publisher = new BullMqOutboxQueuePort(registry);
  }

  async inspect(queueName: string, job: MinimalOutboxQueueJob): Promise<RepairQueueState> {
    try {
      const retained = await this.registry.get(queueName).client.getJob(job.id);
      if (retained === undefined) return 'absent';
      assertExactReference(retained, job);
      const observation = validatedRetainedQueueObservation(retained);
      if (observation === undefined) throw new QueueRepairError();
      return observation.retainedState;
    } catch (error) {
      if (error instanceof QueueJobIdConflictError || error instanceof QueueRepairError)
        throw error;
      throw new QueueRepairError();
    }
  }

  async publishAbsent(
    queueName: string,
    job: MinimalOutboxQueueJob,
  ): Promise<OutboxQueuePublishResult> {
    try {
      return await this.#publisher.publish(queueName, job);
    } catch (error) {
      if (error instanceof QueueJobIdConflictError) throw error;
      throw new QueueRepairError();
    }
  }
}

export interface ExecuteOutboxRepairOptions {
  readonly repository: OutboxRepairRepositoryPort;
  readonly queue: OutboxRepairQueuePort;
  readonly input: PrepareOutboxRepairInput;
}

export interface OutboxRepairRepositoryPort {
  prepareRepair(input: PrepareOutboxRepairInput): Promise<PreparedOutboxRepair>;
  finalizeRepair(input: FinalizeOutboxRepairInput): Promise<PreparedOutboxRepair>;
}

/**
 * Runs the three-phase repair saga: PostgreSQL intent, Redis observation or
 * mutation, PostgreSQL fenced finalization. A retained terminal job is never
 * retried automatically. A prior durable consumer failure is terminalized even
 * when Redis data has been lost, preventing physical attempt counters from
 * silently restarting under a different deployment policy.
 */
export async function executeOutboxRepair(
  options: ExecuteOutboxRepairOptions,
): Promise<PreparedOutboxRepair> {
  const prepared = await options.repository.prepareRepair(options.input);
  if (prepared.status !== 'prepared') return prepared;

  assertRepairLeaseActive(prepared);
  let observed = await options.queue.inspect(prepared.queueName, prepared.job);
  let queueRequeued = false;

  if (prepared.strategy === 'requeue_if_absent' && observed === 'absent') {
    assertRepairLeaseActive(prepared);
    const publication = await options.queue.publishAbsent(prepared.queueName, prepared.job);
    if (publication.outcome === 'published') {
      queueRequeued = true;
    } else if (publication.outcome === 'terminal') {
      observed = 'failed';
    } else {
      // The publisher already re-read and validated the exact retained job.
      // Preserve that atomic observation instead of introducing another race.
      observed = publication.retainedState;
    }
  }

  return await options.repository.finalizeRepair({
    repairId: prepared.repairId,
    householdId: prepared.householdId,
    outboxEventId: prepared.outboxEventId,
    queueName: prepared.queueName,
    eventName: prepared.eventName,
    consumerName: prepared.consumerName,
    repairToken: prepared.repairToken,
    observedQueueState: observed,
    queueRequeued,
  });
}

function assertRepairLeaseActive(prepared: PreparedOutboxRepair): void {
  const expiresAt = prepared.repairExpiresAt;
  const expiresAtMs = expiresAt === undefined ? Number.NaN : Date.parse(expiresAt);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    // Do not touch Redis with an expired or malformed PostgreSQL fence. The
    // repository expires the durable intent under its own database clock.
    throw new QueueRepairError('QUEUE_REPAIR_LEASE_EXPIRED');
  }
}

function assertExactReference(retained: RetainedQueueJob, job: MinimalOutboxQueueJob): void {
  const payload = OutboxQueuePayloadSchema.safeParse(retained.data);
  if (
    retained.id !== job.id ||
    retained.name !== job.type ||
    !payload.success ||
    payload.data.householdId !== job.payload.householdId ||
    payload.data.outboxEventId !== job.payload.outboxEventId
  ) {
    throw new QueueJobIdConflictError();
  }
}
