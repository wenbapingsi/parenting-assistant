import { MockChannelAdapter } from '@parenting-assistant/channels';
import {
  assertLocalDurableConfiguration,
  assertPersistentSyntheticConfiguration,
  LOCAL_DURABLE_MAINTENANCE_MODE,
  LOCAL_DURABLE_QUEUE_NAMESPACE,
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
  LOCAL_DURABLE_SYNTHETIC_MARKER,
  LOCAL_DURABLE_SYNTHETIC_PROFILE,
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

type SyntheticWorkerProfile = Readonly<{
  runtimeName: 'persistent-synthetic' | 'local-durable';
  householdId: string;
  channel: 'mock';
  adapterId: string;
  adapterVersion: string;
  accountId: string;
  marker: Readonly<{
    id: string;
    profileVersion: string;
    canary: string;
    canaryPurpose: string;
    canaryFieldName: string;
  }>;
  markerTable: 'persistent_synthetic_runtime_marker' | 'local_durable_synthetic_marker';
  sinkUrl: string;
  sinkToken: string;
  sinkHostname: '127.0.0.1' | 'mock-channel';
  sinkReadinessPath: '/health' | '/ready';
  queueNamespace: string;
  queueKeyPrefix: string;
  maintenanceMode: 'running' | 'paused';
  databaseRejectedCode:
    'PERSISTENT_SYNTHETIC_DATABASE_REJECTED' | 'LOCAL_DURABLE_DATABASE_REJECTED';
}>;

type SyntheticDatabaseProfile = Pick<
  SyntheticWorkerProfile,
  'householdId' | 'marker' | 'markerTable' | 'databaseRejectedCode'
>;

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

// The manual local loop intentionally exercises the exact same queue/lease
// timing chain as the cross-process acceptance runtime.
export const LOCAL_DURABLE_CONVERSATION_POLICY = PERSISTENT_SYNTHETIC_CONVERSATION_POLICY;
export const LOCAL_DURABLE_DELIVERY_POLICY = PERSISTENT_SYNTHETIC_DELIVERY_POLICY;
export const LOCAL_DURABLE_DELIVERY_TIMING = PERSISTENT_SYNTHETIC_DELIVERY_TIMING;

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
  readonly #maintenanceMode: 'running' | 'paused';
  readonly #profile: SyntheticWorkerProfile;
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
    maintenanceMode: 'running' | 'paused';
    profile: SyntheticWorkerProfile;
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
    this.#profile = input.profile;
  }

  static async create(config: RuntimeConfig): Promise<PersistentSyntheticWorkerRuntime> {
    assertPersistentSyntheticConfiguration(config);
    return await PersistentSyntheticWorkerRuntime.#createWithProfile(
      config,
      persistentSyntheticWorkerProfile(config),
    );
  }

  static async createLocalDurable(
    config: RuntimeConfig,
  ): Promise<PersistentSyntheticWorkerRuntime> {
    assertLocalDurableConfiguration(config);
    return await PersistentSyntheticWorkerRuntime.#createWithProfile(
      config,
      localDurableWorkerProfile(config),
    );
  }

  static async #createWithProfile(
    config: RuntimeConfig,
    profile: SyntheticWorkerProfile,
  ): Promise<PersistentSyntheticWorkerRuntime> {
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
      await assertSyntheticWorkerDatabase(database, protector, profile);
      const transport = new LoopbackSyntheticChannelTransport({
        endpoint: profile.sinkUrl,
        token: profile.sinkToken,
        allowedHostname: profile.sinkHostname,
        readinessPath: profile.sinkReadinessPath,
      });
      const adapter = new MockChannelAdapter({
        secret: config.MOCK_CHANNEL_SECRET,
        accountId: profile.accountId,
        adapterId: profile.adapterId,
        channel: profile.channel,
        transport,
      });
      registry = new QueueRegistry({
        connection: redisConnectionFromUrl(redisUrl),
        config: {
          namespace: profile.queueNamespace,
          keyPrefix: profile.queueKeyPrefix,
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
      const workerId = syntheticWorkerId(profile.runtimeName);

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
            route.adapterId !== profile.adapterId ||
            route.adapterVersion !== profile.adapterVersion ||
            route.channel !== profile.channel ||
            route.accountId !== profile.accountId
          ) {
            return undefined;
          }
          return Object.freeze({ ...route, adapter });
        },
        windowPolicy: {
          evaluate(input) {
            return input.adapterId === profile.adapterId &&
              input.adapterVersion === profile.adapterVersion &&
              input.channel === profile.channel &&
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
        maintenanceMode: profile.maintenanceMode,
        profile,
      });
      if (profile.maintenanceMode === 'running') {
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
        assertSyntheticWorkerDatabase(this.#database, this.#protector, this.#profile).then(
          () => true,
        ),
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
    await assertSyntheticWorkerDatabase(this.#database, this.#protector, this.#profile);
    await this.#deliveryRepository.recoverExpiredLeases(this.#profile.householdId, 25);
    await this.#publishAndReconcile('conversation', TRANSACTIONAL_CONVERSATION_CONSUMER);
    await this.#publishAndReconcile(OUTBOUND_DELIVERY_QUEUE, AUTHORIZED_DELIVERY_CONSUMER);
    this.#lastMaintenanceAt = Date.now();
  }

  async #publishAndReconcile(queueName: 'conversation' | 'delivery', consumerName: string) {
    await publishAvailable({
      repository: this.#outbox,
      queue: this.#queue,
      householdId: this.#profile.householdId,
      queueName,
      consumerName,
      workerId: `${this.#workerId}.publisher.${queueName}`,
      limit: 25,
      leaseMs: 2_000,
    });
    await reconcilePublishedButUnconsumed({
      repository: this.#outbox,
      queue: this.#queue,
      householdId: this.#profile.householdId,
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
      throw new AggregateError(failures, 'Synthetic worker shutdown failed');
    }
  }
}

export type LocalDurableWorkerReadiness = Readonly<{
  ready: boolean;
  code: 'READY' | 'LOCAL_DURABLE_WORKER_NOT_READY';
}>;

/** Public local profile facade; the underlying queue/lease runtime is shared. */
export class LocalDurableWorkerRuntime {
  readonly #runtime: PersistentSyntheticWorkerRuntime;

  private constructor(runtime: PersistentSyntheticWorkerRuntime) {
    this.#runtime = runtime;
  }

  static async create(config: RuntimeConfig): Promise<LocalDurableWorkerRuntime> {
    return new LocalDurableWorkerRuntime(
      await PersistentSyntheticWorkerRuntime.createLocalDurable(config),
    );
  }

  async readiness(): Promise<LocalDurableWorkerReadiness> {
    const readiness = await this.#runtime.readiness();
    return readiness.ready
      ? { ready: true, code: 'READY' }
      : { ready: false, code: 'LOCAL_DURABLE_WORKER_NOT_READY' };
  }

  async close(): Promise<void> {
    await this.#runtime.close();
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
  await assertSyntheticWorkerDatabase(database, protector, persistentSyntheticDatabaseProfile());
}

export async function assertLocalDurableDatabase(
  database: Queryable,
  protector: FieldProtector,
): Promise<void> {
  await assertSyntheticWorkerDatabase(database, protector, localDurableDatabaseProfile());
}

async function assertSyntheticWorkerDatabase(
  database: Queryable,
  protector: FieldProtector,
  profile: SyntheticDatabaseProfile,
): Promise<void> {
  try {
    const marker = await database.query<{
      profile_version: string;
      household_id: string;
      canary_ciphertext: Uint8Array;
    }>(
      `SELECT profile_version, household_id, canary_ciphertext
       FROM ${profile.markerTable}
       WHERE id = $1`,
      [profile.marker.id],
    );
    const households = await database.query<{ total: string; foreign_total: string }>(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE id <> $1)::text AS foreign_total
       FROM households`,
      [profile.householdId],
    );
    const markerRow = marker.rows[0];
    if (
      marker.rows.length !== 1 ||
      markerRow?.profile_version !== profile.marker.profileVersion ||
      markerRow.household_id !== profile.householdId ||
      households.rows[0]?.total !== '1' ||
      households.rows[0]?.foreign_total !== '0'
    ) {
      throw new Error('marker mismatch');
    }
    const canary = await protector.revealString(markerRow.canary_ciphertext, {
      purpose: profile.marker.canaryPurpose,
      householdId: profile.householdId,
      recordId: profile.householdId,
      fieldName: profile.marker.canaryFieldName,
    });
    if (canary !== profile.marker.canary) throw new Error('canary mismatch');
  } catch {
    throw new Error(profile.databaseRejectedCode);
  }
}

function persistentSyntheticDatabaseProfile(): SyntheticDatabaseProfile {
  return {
    householdId: PERSISTENT_SYNTHETIC_PROFILE.householdId,
    marker: PERSISTENT_SYNTHETIC_MARKER,
    markerTable: 'persistent_synthetic_runtime_marker',
    databaseRejectedCode: 'PERSISTENT_SYNTHETIC_DATABASE_REJECTED',
  };
}

function localDurableDatabaseProfile(): SyntheticDatabaseProfile {
  return {
    householdId: LOCAL_DURABLE_SYNTHETIC_PROFILE.householdId,
    marker: LOCAL_DURABLE_SYNTHETIC_MARKER,
    markerTable: 'local_durable_synthetic_marker',
    databaseRejectedCode: 'LOCAL_DURABLE_DATABASE_REJECTED',
  };
}

function persistentSyntheticWorkerProfile(config: RuntimeConfig): SyntheticWorkerProfile {
  return {
    ...persistentSyntheticDatabaseProfile(),
    runtimeName: 'persistent-synthetic',
    channel: PERSISTENT_SYNTHETIC_PROFILE.channel,
    adapterId: PERSISTENT_SYNTHETIC_PROFILE.adapterId,
    adapterVersion: PERSISTENT_SYNTHETIC_PROFILE.adapterVersion,
    accountId: PERSISTENT_SYNTHETIC_PROFILE.accountId,
    sinkUrl: requiredProfileValue(config.PA_SYNTHETIC_SINK_URL),
    sinkToken: requiredProfileValue(config.PA_SYNTHETIC_SINK_TOKEN),
    sinkHostname: '127.0.0.1',
    sinkReadinessPath: '/health',
    queueNamespace: config.PA_SYNTHETIC_QUEUE_NAMESPACE,
    queueKeyPrefix: config.PA_SYNTHETIC_QUEUE_KEY_PREFIX,
    maintenanceMode: config.PA_SYNTHETIC_MAINTENANCE_MODE,
  };
}

function localDurableWorkerProfile(config: RuntimeConfig): SyntheticWorkerProfile {
  // Never read PA_SYNTHETIC_* controls here. Those knobs belong exclusively to
  // the random-namespace P1.3 acceptance profile and cannot pause or redirect
  // this stable local queue across process restarts.
  return {
    ...localDurableDatabaseProfile(),
    runtimeName: 'local-durable',
    channel: LOCAL_DURABLE_SYNTHETIC_PROFILE.channel,
    adapterId: 'mock-wechat',
    adapterVersion: '1',
    accountId: LOCAL_DURABLE_SYNTHETIC_PROFILE.members[0].accountId,
    sinkUrl: requiredProfileValue(config.PA_LOCAL_DURABLE_SINK_URL),
    sinkToken: requiredProfileValue(config.PA_LOCAL_DURABLE_SINK_TOKEN),
    sinkHostname: config.PA_LOCAL_DURABLE_DEPLOYMENT === 'compose' ? 'mock-channel' : '127.0.0.1',
    sinkReadinessPath: '/ready',
    queueNamespace: LOCAL_DURABLE_QUEUE_NAMESPACE,
    queueKeyPrefix: LOCAL_DURABLE_QUEUE_NAMESPACE,
    maintenanceMode: LOCAL_DURABLE_MAINTENANCE_MODE,
  };
}

function requiredProfileValue(value: string | undefined): string {
  if (value === undefined) throw new Error('SYNTHETIC_WORKER_CONFIGURATION_INVARIANT_FAILED');
  return value;
}

function syntheticWorkerId(runtimeName: SyntheticWorkerProfile['runtimeName']): string {
  return `${runtimeName}-${process.pid}-${Date.now().toString(36)}`;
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
