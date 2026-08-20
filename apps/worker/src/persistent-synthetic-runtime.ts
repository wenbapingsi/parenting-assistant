import { MockChannelAdapter } from '@parenting-assistant/channels';
import {
  assertPersistentSyntheticConfiguration,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import {
  IdempotentOutboxConsumer,
  OutboxConsumerFailureRepository,
  OutboxRepository,
  PgDeterministicReplyWriter,
  PgOutboundDeliveryRepository,
  PgTransactionPort,
  createPool,
  fieldProtectorFromBase64Url,
  publishAvailable,
  reconcilePublishedButUnconsumed,
  type FieldProtector,
  type Queryable,
} from '@parenting-assistant/db';
import {
  BullMqOutboxQueuePort,
  BullMqOutboxWorker,
  QueueRegistry,
  redisConnectionFromUrl,
  type QueuePolicy,
} from '@parenting-assistant/queue';
import {
  PERSISTENT_SYNTHETIC_MARKER,
  PERSISTENT_SYNTHETIC_PROFILE,
} from '@parenting-assistant/testkit';

import {
  AUTHORIZED_DELIVERY_CONSUMER,
  OUTBOUND_DELIVERY_QUEUE,
  createAuthorizedDeliveryQueueHandler,
  type DeliveryExecutionTiming,
} from './authorized-delivery-handler.js';
import { PgDeterministicConversationProcessor } from './persistent-conversation-processor.js';
import { LoopbackSyntheticChannelTransport } from './persistent-synthetic-transport.js';
import {
  TRANSACTIONAL_CONVERSATION_CONSUMER,
  createTransactionalConversationQueueHandler,
} from './transactional-conversation-consumer.js';

const MAINTENANCE_INTERVAL_MS = 100;
const MAINTENANCE_STALE_MS = 5_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;

export const PERSISTENT_SYNTHETIC_CONVERSATION_POLICY: QueuePolicy = Object.freeze({
  concurrency: 1,
  attempts: 3,
  timeoutMs: 2_000,
  backoffDelayMs: 250,
  lockDurationMs: 3_000,
  maxStalledCount: 1,
  completedRetentionSeconds: 300,
  completedRetentionCount: 1_000,
  failedRetentionSeconds: 3_600,
  failedRetentionCount: 1_000,
});

export const PERSISTENT_SYNTHETIC_DELIVERY_POLICY: QueuePolicy = Object.freeze({
  concurrency: 1,
  attempts: 3,
  timeoutMs: 1_500,
  backoffDelayMs: 4_000,
  lockDurationMs: 2_000,
  maxStalledCount: 1,
  completedRetentionSeconds: 300,
  completedRetentionCount: 1_000,
  failedRetentionSeconds: 3_600,
  failedRetentionCount: 1_000,
});

export const PERSISTENT_SYNTHETIC_DELIVERY_TIMING: DeliveryExecutionTiming = Object.freeze({
  transportTimeoutMs: 400,
  finalizationReserveMs: 400,
  handlerTimeoutMs: PERSISTENT_SYNTHETIC_DELIVERY_POLICY.timeoutMs,
  bullLockDurationMs: PERSISTENT_SYNTHETIC_DELIVERY_POLICY.lockDurationMs,
  leaseMs: 3_000,
});

export type PersistentSyntheticWorkerReadiness = Readonly<{
  ready: boolean;
  code: 'READY' | 'SYNTHETIC_MAINTENANCE_PAUSED' | 'SYNTHETIC_WORKER_NOT_READY';
}>;

export class PersistentSyntheticWorkerRuntime {
  readonly #database: ReturnType<typeof createPool>;
  readonly #registry: QueueRegistry;
  readonly #conversationWorker: BullMqOutboxWorker;
  readonly #deliveryWorker: BullMqOutboxWorker;
  readonly #outbox: OutboxRepository;
  readonly #queue: BullMqOutboxQueuePort;
  readonly #deliveryRepository: PgOutboundDeliveryRepository;
  readonly #transport: LoopbackSyntheticChannelTransport;
  readonly #protector: FieldProtector;
  readonly #workerId: string;
  readonly #maintenanceMode: RuntimeConfig['PA_SYNTHETIC_MAINTENANCE_MODE'];
  readonly #controller = new AbortController();
  #lastMaintenanceAt: number | undefined;
  #maintenanceLoop: Promise<void> | undefined;
  #closed = false;
  #closePromise: Promise<void> | undefined;

  private constructor(input: {
    database: ReturnType<typeof createPool>;
    registry: QueueRegistry;
    conversationWorker: BullMqOutboxWorker;
    deliveryWorker: BullMqOutboxWorker;
    outbox: OutboxRepository;
    queue: BullMqOutboxQueuePort;
    deliveryRepository: PgOutboundDeliveryRepository;
    transport: LoopbackSyntheticChannelTransport;
    protector: FieldProtector;
    workerId: string;
    maintenanceMode: RuntimeConfig['PA_SYNTHETIC_MAINTENANCE_MODE'];
  }) {
    this.#database = input.database;
    this.#registry = input.registry;
    this.#conversationWorker = input.conversationWorker;
    this.#deliveryWorker = input.deliveryWorker;
    this.#outbox = input.outbox;
    this.#queue = input.queue;
    this.#deliveryRepository = input.deliveryRepository;
    this.#transport = input.transport;
    this.#protector = input.protector;
    this.#workerId = input.workerId;
    this.#maintenanceMode = input.maintenanceMode;
  }

  static async create(config: RuntimeConfig): Promise<PersistentSyntheticWorkerRuntime> {
    assertPersistentSyntheticConfiguration(config);
    if (
      config.PA_SYNTHETIC_SINK_URL === undefined ||
      config.PA_SYNTHETIC_SINK_TOKEN === undefined
    ) {
      throw new TypeError('Persistent synthetic sink configuration is missing');
    }
    const databaseUrl = config.DATABASE_URL;
    const redisUrl = config.REDIS_URL;
    const fieldKey = config.FIELD_ENCRYPTION_KEY;
    if (databaseUrl === undefined || redisUrl === undefined || fieldKey === undefined) {
      throw new TypeError('Persistent synthetic dependencies are missing');
    }

    const database = createPool(databaseUrl);
    let registry: QueueRegistry | undefined;
    let conversationWorker: BullMqOutboxWorker | undefined;
    let deliveryWorker: BullMqOutboxWorker | undefined;
    try {
      const protector = fieldProtectorFromBase64Url(fieldKey);
      await assertPersistentSyntheticDatabase(database, protector);
      const transport = new LoopbackSyntheticChannelTransport({
        endpoint: config.PA_SYNTHETIC_SINK_URL,
        token: config.PA_SYNTHETIC_SINK_TOKEN,
      });
      const adapter = new MockChannelAdapter({
        secret: config.MOCK_CHANNEL_SECRET,
        accountId: PERSISTENT_SYNTHETIC_PROFILE.accountId,
        adapterId: PERSISTENT_SYNTHETIC_PROFILE.adapterId,
        channel: PERSISTENT_SYNTHETIC_PROFILE.channel,
        transport,
      });
      registry = new QueueRegistry({
        connection: redisConnectionFromUrl(redisUrl),
        config: {
          namespace: config.PA_SYNTHETIC_QUEUE_NAMESPACE,
          keyPrefix: config.PA_SYNTHETIC_QUEUE_KEY_PREFIX,
          policies: {
            conversation: PERSISTENT_SYNTHETIC_CONVERSATION_POLICY,
            delivery: PERSISTENT_SYNTHETIC_DELIVERY_POLICY,
          },
        },
      });
      const transactions = new PgTransactionPort(database);
      const outbox = new OutboxRepository(database);
      const queue = new BullMqOutboxQueuePort(registry);
      const consumer = new IdempotentOutboxConsumer(transactions);
      const failureRepository = new OutboxConsumerFailureRepository(transactions);
      const deliveryRepository = new PgOutboundDeliveryRepository({
        transactionPort: transactions,
        fieldProtector: protector,
      });
      const workerId = persistentWorkerId();

      const conversationHandler = createTransactionalConversationQueueHandler({
        consumer,
        processor: new PgDeterministicConversationProcessor({
          writer: new PgDeterministicReplyWriter({
            transactionPort: transactions,
            fieldProtector: protector,
          }),
        }),
      });
      conversationWorker = new BullMqOutboxWorker({
        registry,
        queueClass: 'conversation',
        workerName: `${workerId}.conversation`,
        consumerName: TRANSACTIONAL_CONVERSATION_CONSUMER,
        handler: conversationHandler,
        failureRecorder: failureRepository,
        shutdownTimeoutMs: SHUTDOWN_TIMEOUT_MS,
      });

      const deliveryHandler = createAuthorizedDeliveryQueueHandler({
        transactions,
        consumer,
        repository: deliveryRepository,
        resolveAdapter(route) {
          if (
            route.adapterId !== PERSISTENT_SYNTHETIC_PROFILE.adapterId ||
            route.adapterVersion !== PERSISTENT_SYNTHETIC_PROFILE.adapterVersion ||
            route.channel !== PERSISTENT_SYNTHETIC_PROFILE.channel ||
            route.accountId !== PERSISTENT_SYNTHETIC_PROFILE.accountId
          ) {
            return undefined;
          }
          return Object.freeze({ ...route, adapter });
        },
        windowPolicy: {
          evaluate(input) {
            return input.adapterId === PERSISTENT_SYNTHETIC_PROFILE.adapterId &&
              input.adapterVersion === PERSISTENT_SYNTHETIC_PROFILE.adapterVersion &&
              input.channel === PERSISTENT_SYNTHETIC_PROFILE.channel &&
              input.activeWindowPolicy === 'mock-always-open' &&
              input.deliveryKind === 'conversation_reply' &&
              input.sourceAuthority === 'inbound_received_at'
              ? { allowed: true }
              : { allowed: false, code: 'CHANNEL_WINDOW_UNKNOWN' };
          },
        },
        environment: 'test',
        outboundEnabled: true,
        workerId: `${workerId}.delivery`,
        timing: PERSISTENT_SYNTHETIC_DELIVERY_TIMING,
      });
      deliveryWorker = new BullMqOutboxWorker({
        registry,
        queueClass: OUTBOUND_DELIVERY_QUEUE,
        workerName: `${workerId}.delivery`,
        consumerName: AUTHORIZED_DELIVERY_CONSUMER,
        handler: deliveryHandler,
        failureRecorder: failureRepository,
        shutdownTimeoutMs: SHUTDOWN_TIMEOUT_MS,
      });

      const runtime = new PersistentSyntheticWorkerRuntime({
        database,
        registry,
        conversationWorker,
        deliveryWorker,
        outbox,
        queue,
        deliveryRepository,
        transport,
        protector,
        workerId,
        maintenanceMode: config.PA_SYNTHETIC_MAINTENANCE_MODE,
      });
      if (config.PA_SYNTHETIC_MAINTENANCE_MODE === 'running') {
        await runtime.#runMaintenanceOnce();
        runtime.#maintenanceLoop = runtime.#runMaintenanceLoop();
      }
      return runtime;
    } catch (error) {
      const cleanupFailures: unknown[] = [];
      for (const close of [
        () => conversationWorker?.close(),
        () => deliveryWorker?.close(),
        () => registry?.close(),
        () => database.end(),
      ]) {
        try {
          await close();
        } catch (cleanupError) {
          cleanupFailures.push(cleanupError);
        }
      }
      if (cleanupFailures.length > 0) {
        throw new AggregateError([error, ...cleanupFailures], 'Worker startup failed');
      }
      throw error;
    }
  }

  async readiness(): Promise<PersistentSyntheticWorkerReadiness> {
    if (this.#closed) return { ready: false, code: 'SYNTHETIC_WORKER_NOT_READY' };
    if (this.#maintenanceMode === 'paused') {
      return { ready: false, code: 'SYNTHETIC_MAINTENANCE_PAUSED' };
    }
    try {
      const [database, queue, conversation, delivery, sink] = await Promise.all([
        assertPersistentSyntheticDatabase(this.#database, this.#protector).then(() => true),
        this.#registry.readiness(),
        this.#conversationWorker.readiness(),
        this.#deliveryWorker.readiness(),
        boundedSinkReadiness(this.#transport),
      ]);
      const heartbeatFresh =
        this.#lastMaintenanceAt !== undefined &&
        Date.now() - this.#lastMaintenanceAt <= MAINTENANCE_STALE_MS;
      if (
        database &&
        queue.ready &&
        conversation.ready &&
        delivery.ready &&
        sink &&
        heartbeatFresh
      ) {
        return { ready: true, code: 'READY' };
      }
    } catch {
      // Readiness is disclosure-safe and never includes dependency details.
    }
    return { ready: false, code: 'SYNTHETIC_WORKER_NOT_READY' };
  }

  async close(): Promise<void> {
    this.#closePromise ??= this.#closeResources();
    return await this.#closePromise;
  }

  async #runMaintenanceLoop(): Promise<void> {
    while (!this.#controller.signal.aborted) {
      await waitForNextTick(this.#controller.signal, MAINTENANCE_INTERVAL_MS);
      if (this.#controller.signal.aborted) break;
      try {
        await this.#runMaintenanceOnce();
      } catch {
        // Keep retrying. Stale heartbeat makes readiness fail closed.
      }
    }
  }

  async #runMaintenanceOnce(): Promise<void> {
    if (this.#controller.signal.aborted) return;
    await assertPersistentSyntheticDatabase(this.#database, this.#protector);
    await this.#deliveryRepository.recoverExpiredLeases(
      PERSISTENT_SYNTHETIC_PROFILE.householdId,
      25,
    );
    await this.#publishAndReconcile('conversation', TRANSACTIONAL_CONVERSATION_CONSUMER);
    await this.#publishAndReconcile(OUTBOUND_DELIVERY_QUEUE, AUTHORIZED_DELIVERY_CONSUMER);
    this.#lastMaintenanceAt = Date.now();
  }

  async #publishAndReconcile(queueName: 'conversation' | 'delivery', consumerName: string) {
    await publishAvailable({
      repository: this.#outbox,
      queue: this.#queue,
      householdId: PERSISTENT_SYNTHETIC_PROFILE.householdId,
      queueName,
      consumerName,
      workerId: `${this.#workerId}.publisher.${queueName}`,
      limit: 25,
      leaseMs: 2_000,
    });
    await reconcilePublishedButUnconsumed({
      repository: this.#outbox,
      queue: this.#queue,
      householdId: PERSISTENT_SYNTHETIC_PROFILE.householdId,
      queueName,
      consumerName,
      workerId: `${this.#workerId}.reconcile.${queueName}`,
      limit: 25,
      leaseMs: 2_000,
      olderThan: new Date(Date.now() - 10_000),
      maxReconciliations: 3,
    });
  }

  async #closeResources(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#controller.abort();
    const failures: unknown[] = [];
    if (this.#maintenanceLoop !== undefined) {
      try {
        await this.#maintenanceLoop;
      } catch (error) {
        failures.push(error);
      }
    }
    for (const close of [
      () => this.#conversationWorker.close(),
      () => this.#deliveryWorker.close(),
      () => this.#registry.close(),
      () => this.#database.end(),
    ]) {
      try {
        await close();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, 'Persistent synthetic worker shutdown failed');
    }
  }
}

async function boundedSinkReadiness(
  transport: LoopbackSyntheticChannelTransport,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 500);
  timer.unref();
  try {
    return await transport.readiness(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function assertPersistentSyntheticDatabase(
  database: Queryable,
  protector: FieldProtector,
): Promise<void> {
  try {
    const marker = await database.query<{
      profile_version: string;
      household_id: string;
      canary_ciphertext: Uint8Array;
    }>(
      `SELECT profile_version, household_id, canary_ciphertext
       FROM persistent_synthetic_runtime_marker
       WHERE id = $1`,
      [PERSISTENT_SYNTHETIC_MARKER.id],
    );
    const households = await database.query<{ total: string; foreign_total: string }>(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE id <> $1)::text AS foreign_total
       FROM households`,
      [PERSISTENT_SYNTHETIC_PROFILE.householdId],
    );
    const markerRow = marker.rows[0];
    if (
      marker.rows.length !== 1 ||
      markerRow?.profile_version !== PERSISTENT_SYNTHETIC_MARKER.profileVersion ||
      markerRow.household_id !== PERSISTENT_SYNTHETIC_PROFILE.householdId ||
      households.rows[0]?.total !== '1' ||
      households.rows[0]?.foreign_total !== '0'
    ) {
      throw new Error('marker mismatch');
    }
    const canary = await protector.revealString(markerRow.canary_ciphertext, {
      purpose: PERSISTENT_SYNTHETIC_MARKER.canaryPurpose,
      householdId: PERSISTENT_SYNTHETIC_PROFILE.householdId,
      recordId: PERSISTENT_SYNTHETIC_PROFILE.householdId,
      fieldName: PERSISTENT_SYNTHETIC_MARKER.canaryFieldName,
    });
    if (canary !== PERSISTENT_SYNTHETIC_MARKER.canary) throw new Error('canary mismatch');
  } catch {
    throw new Error('PERSISTENT_SYNTHETIC_DATABASE_REJECTED');
  }
}

function persistentWorkerId(): string {
  return `synthetic-${process.pid}-${Date.now().toString(36)}`;
}

function waitForNextTick(signal: AbortSignal, delayMs: number): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    timer.unref();
    signal.addEventListener('abort', finish, { once: true });
  });
}
