import { Queue, Worker, type ConnectionOptions, type Job, type JobsOptions } from 'bullmq';

import {
  parseQueueRegistryConfig,
  QueueClassSchema,
  type OutboxQueuePayload,
  type QueueClass,
  type QueuePolicy,
  type QueueRegistryConfigInput,
} from './contracts.js';
import { QueueAdapterConfigurationError, QueueAdapterLifecycleError } from './errors.js';

export interface QueueClient {
  add(name: string, data: OutboxQueuePayload, options: JobsOptions): Promise<RetainedQueueJob>;
  getJob(jobId: string): Promise<RetainedQueueJob | undefined>;
  waitUntilReady(): Promise<unknown>;
  close(): Promise<void>;
}

export interface RetainedQueueJob {
  readonly id?: string;
  readonly name?: string;
  readonly data?: unknown;
  readonly state: RetainedQueueJobState;
  /** BullMQ's persisted number of failed attempts. Never trusted without validation. */
  readonly attemptsMade: unknown;
  /** BullMQ's immutable, job-scoped retry budget (`job.opts.attempts`). */
  readonly maxAttempts: unknown;
}

export type RetainedQueueJobState =
  'waiting' | 'delayed' | 'active' | 'completed' | 'failed' | 'unknown';

export interface IncomingQueueJob {
  readonly id?: string;
  readonly name: string;
  readonly data: unknown;
  readonly attemptsMade: number;
  /** BullMQ's immutable, job-scoped retry budget (`job.opts.attempts`). */
  readonly maxAttempts: unknown;
}

export type QueueProcessor = (
  job: IncomingQueueJob,
  token?: string,
  signal?: AbortSignal,
) => Promise<void>;

export interface QueueWorkerClient {
  start(): void;
  waitUntilReady(): Promise<unknown>;
  pause(doNotWaitActive?: boolean): Promise<void>;
  cancelAllJobs(reason?: string): void;
  close(force?: boolean): Promise<void>;
  onFailed(listener: (job: IncomingQueueJob | undefined) => Promise<void>): void;
}

export interface QueueClientFactoryInput {
  readonly physicalName: string;
  readonly keyPrefix: string;
  readonly connection: ConnectionOptions;
}

export interface QueueWorkerFactoryInput extends QueueClientFactoryInput {
  readonly workerName: string;
  readonly policy: QueuePolicy;
  readonly processor: QueueProcessor;
}

export type QueueClientFactory = (input: QueueClientFactoryInput) => QueueClient;
export type QueueWorkerFactory = (input: QueueWorkerFactoryInput) => QueueWorkerClient;

export interface QueueRegistryOptions {
  readonly connection: ConnectionOptions;
  readonly config: QueueRegistryConfigInput;
  readonly queueFactory?: QueueClientFactory;
  readonly workerFactory?: QueueWorkerFactory;
}

export interface QueueReadiness {
  readonly ready: boolean;
  readonly code: 'READY' | 'QUEUE_NOT_READY';
}

interface RegisteredQueue {
  readonly queueClass: QueueClass;
  readonly physicalName: string;
  readonly policy: QueuePolicy;
  readonly client: QueueClient;
}

// QueuePolicySchema allows at most 25 persisted delivery attempts and five
// stalled recoveries. Keep this worker-wide safety ceiling independent of the
// current deployment policy so a reduced policy cannot terminate a retained
// job whose immutable opts.attempts budget is larger.
const MAX_STARTED_ATTEMPTS = 30;

type DependencyErrorSubscription = (listener: () => void) => void;

/**
 * BullMQ falls back to writing dependency errors to stderr when no `error`
 * listener is present. This listener intentionally accepts no error argument,
 * so credentials or job data carried by the dependency error cannot cross the
 * adapter boundary.
 */
export function installSafeDependencyErrorListener(
  subscribe: DependencyErrorSubscription,
  onDependencyError: () => void = () => undefined,
): void {
  subscribe(() => {
    try {
      onDependencyError();
    } catch {
      // Observability and health notifications must not alter queue behavior.
    }
  });
}

function productionQueueFactory(input: QueueClientFactoryInput): QueueClient {
  const queue = new Queue<OutboxQueuePayload, void, string>(input.physicalName, {
    connection: input.connection,
    prefix: input.keyPrefix,
  });
  installSafeDependencyErrorListener((listener) => {
    queue.on('error', listener);
  });
  return {
    add: async (name, data, options) =>
      await retainedQueueJob(await queue.add(name, data, options)),
    getJob: async (jobId) => {
      const job = await queue.getJob(jobId);
      return job === undefined ? undefined : await retainedQueueJob(job);
    },
    waitUntilReady: async () => await fixedDependencyReadiness(() => queue.waitUntilReady()),
    close: async () => await queue.close(),
  };
}

async function retainedQueueJob(
  job: Pick<
    Job<unknown, unknown, string>,
    'id' | 'name' | 'data' | 'getState' | 'attemptsMade' | 'opts'
  >,
): Promise<RetainedQueueJob> {
  let state: RetainedQueueJobState = 'unknown';
  try {
    state = normalizeRetainedJobState(await job.getState());
  } catch {
    // A state lookup is part of publication acknowledgement. Preserve an
    // explicit unknown result so callers never mistake it for a runnable job.
  }
  return Object.freeze({
    ...(job.id === undefined ? {} : { id: job.id }),
    name: job.name,
    data: job.data,
    state,
    attemptsMade: job.attemptsMade,
    maxAttempts: job.opts.attempts,
  });
}

function normalizeRetainedJobState(value: string): RetainedQueueJobState {
  if (value === 'waiting' || value === 'waiting-children' || value === 'prioritized') {
    return 'waiting';
  }
  if (value === 'delayed' || value === 'active' || value === 'completed' || value === 'failed') {
    return value;
  }
  return 'unknown';
}

function productionWorkerFactory(input: QueueWorkerFactoryInput): QueueWorkerClient {
  const worker = new Worker<unknown, void, string>(
    input.physicalName,
    async (job, token, signal) => await input.processor(incomingQueueJob(job), token, signal),
    {
      connection: input.connection,
      prefix: input.keyPrefix,
      name: input.workerName,
      concurrency: input.policy.concurrency,
      lockDuration: input.policy.lockDurationMs,
      maxStalledCount: input.policy.maxStalledCount,
      maxStartedAttempts: MAX_STARTED_ATTEMPTS,
      autorun: false,
      removeOnComplete: {
        age: input.policy.completedRetentionSeconds,
        count: input.policy.completedRetentionCount,
      },
      removeOnFail: {
        age: input.policy.failedRetentionSeconds,
        count: input.policy.failedRetentionCount,
      },
    },
  );
  return createSafeProductionWorkerClient({
    run: async () => await worker.run(),
    waitUntilReady: async () => await worker.waitUntilReady(),
    pause: async (doNotWaitActive) => await worker.pause(doNotWaitActive),
    cancelAllJobs: (reason) => worker.cancelAllJobs(reason),
    close: async (force) => await worker.close(force),
    subscribeToErrors(listener) {
      worker.on('error', listener);
    },
    subscribeToFailures(listener) {
      worker.on('failed', listener);
    },
  });
}

interface ProductionWorkerDependency {
  run(): Promise<void>;
  waitUntilReady(): Promise<unknown>;
  pause(doNotWaitActive?: boolean): Promise<void>;
  cancelAllJobs(reason?: string): void;
  close(force?: boolean): Promise<void>;
  subscribeToErrors(listener: () => void): void;
  subscribeToFailures(listener: (job: Job<unknown, void, string> | undefined) => void): void;
}

/** @internal Exported so the lifecycle boundary can be tested without Redis. */
export function createSafeProductionWorkerClient(
  dependency: ProductionWorkerDependency,
): QueueWorkerClient {
  let closing = false;
  let fatal = false;
  let started = false;

  installSafeDependencyErrorListener((listener) => {
    dependency.subscribeToErrors(listener);
  });

  return {
    start() {
      if (started || closing) return;
      started = true;
      try {
        void dependency.run().then(
          () => {
            if (!closing) fatal = true;
          },
          () => {
            if (!closing) fatal = true;
          },
        );
      } catch {
        if (!closing) fatal = true;
      }
    },
    async waitUntilReady() {
      if (fatal) throw new QueueAdapterLifecycleError('QUEUE_NOT_READY');
      const ready = await fixedDependencyReadiness(() => dependency.waitUntilReady());
      // The run loop can reject while the connection readiness probe is in
      // flight. It remains a permanent lifecycle failure for this instance.
      if (fatal) throw new QueueAdapterLifecycleError('QUEUE_NOT_READY');
      return ready;
    },
    pause: async (doNotWaitActive) => await dependency.pause(doNotWaitActive),
    cancelAllJobs: (reason) => dependency.cancelAllJobs(reason),
    async close(force) {
      // BullMQ normally rejects run() as part of an intentional close. Mark
      // the transition before calling close so that rejection is not fatal.
      closing = true;
      await dependency.close(force);
    },
    onFailed(listener) {
      dependency.subscribeToFailures((job) => {
        const reference = job === undefined ? undefined : incomingQueueJob(job);
        void listener(reference).catch(() => undefined);
      });
    },
  };
}

function incomingQueueJob(job: Job<unknown, void, string>): IncomingQueueJob {
  return {
    ...(job.id === undefined ? {} : { id: job.id }),
    name: job.name,
    data: job.data,
    attemptsMade: job.attemptsMade,
    // Do not default or clamp this value here. The worker validates the retry
    // budget persisted on the retained job before trusting its identifiers.
    maxAttempts: job.opts.attempts,
  };
}

async function fixedDependencyReadiness<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch {
    throw new QueueAdapterLifecycleError('QUEUE_NOT_READY');
  }
}

export function redisConnectionFromUrl(value: string): ConnectionOptions {
  try {
    const url = new URL(value);
    if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
      throw new QueueAdapterConfigurationError();
    }
    if (url.hostname.length === 0 || url.search.length > 0 || url.hash.length > 0) {
      throw new QueueAdapterConfigurationError();
    }
    if (url.pathname !== '' && url.pathname !== '/') {
      const database = url.pathname.slice(1);
      if (!/^(?:0|[1-9][0-9]{0,2})$/u.test(database) || Number(database) > 255) {
        throw new QueueAdapterConfigurationError();
      }
    }

    return Object.freeze({
      url: url.toString(),
      // Producers fail quickly during an outage. QueueRegistry derives a
      // separate maxRetriesPerRequest=null connection for blocking workers.
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 5_000,
      commandTimeout: 10_000,
    });
  } catch (error) {
    if (error instanceof QueueAdapterConfigurationError) throw error;
    throw new QueueAdapterConfigurationError();
  }
}

export class QueueRegistry {
  readonly #workerConnection: ConnectionOptions;
  readonly #keyPrefix: string;
  readonly #readinessTimeoutMs: number;
  readonly #queues = new Map<QueueClass, RegisteredQueue>();
  readonly #workerFactory: QueueWorkerFactory;
  #closed = false;

  constructor(options: QueueRegistryOptions) {
    if (
      options.connection === null ||
      typeof options.connection !== 'object' ||
      Array.isArray(options.connection)
    ) {
      throw new QueueAdapterConfigurationError();
    }

    const config = parseQueueRegistryConfig(options.config);
    const queueFactory = options.queueFactory ?? productionQueueFactory;
    this.#workerFactory = options.workerFactory ?? productionWorkerFactory;
    const producerConnection = Object.freeze({
      ...options.connection,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 5_000,
      commandTimeout: 10_000,
    });
    const workerConnectionBase: Record<string, unknown> = { ...options.connection };
    delete workerConnectionBase['commandTimeout'];
    delete workerConnectionBase['enableOfflineQueue'];
    delete workerConnectionBase['maxRetriesPerRequest'];
    this.#workerConnection = Object.freeze({
      ...workerConnectionBase,
      maxRetriesPerRequest: null,
      connectTimeout: 5_000,
      enableOfflineQueue: true,
    });
    this.#keyPrefix = config.keyPrefix;
    this.#readinessTimeoutMs = config.readinessTimeoutMs;

    for (const queueClass of QueueClassSchema.options) {
      const physicalName = `${config.namespace}.${queueClass}`;
      const policy = config.policies[queueClass];
      this.#queues.set(
        queueClass,
        Object.freeze({
          queueClass,
          physicalName,
          policy,
          client: queueFactory({
            physicalName,
            keyPrefix: config.keyPrefix,
            connection: producerConnection,
          }),
        }),
      );
    }
  }

  get(queueName: string): RegisteredQueue {
    this.#assertOpen();
    const queueClass = QueueClassSchema.safeParse(queueName);
    if (!queueClass.success) throw new QueueAdapterConfigurationError();
    const registered = this.#queues.get(queueClass.data);
    if (registered === undefined) throw new QueueAdapterConfigurationError();
    return registered;
  }

  createWorker(
    queueName: string,
    workerName: string,
    processor: QueueProcessor,
  ): QueueWorkerClient {
    const registered = this.get(queueName);
    if (!/^[a-z][a-z0-9_.-]{0,127}$/u.test(workerName)) {
      throw new QueueAdapterConfigurationError();
    }
    return this.#workerFactory({
      physicalName: registered.physicalName,
      keyPrefix: this.#keyPrefix,
      connection: this.#workerConnection,
      workerName,
      policy: registered.policy,
      processor,
    });
  }

  async readiness(): Promise<QueueReadiness> {
    if (this.#closed) return Object.freeze({ ready: false, code: 'QUEUE_NOT_READY' });
    try {
      await withTimeout(
        Promise.all([...this.#queues.values()].map(({ client }) => client.waitUntilReady())),
        this.#readinessTimeoutMs,
      );
      return Object.freeze({ ready: true, code: 'READY' });
    } catch {
      return Object.freeze({ ready: false, code: 'QUEUE_NOT_READY' });
    }
  }

  async workerReadiness(worker: QueueWorkerClient): Promise<QueueReadiness> {
    if (this.#closed) return Object.freeze({ ready: false, code: 'QUEUE_NOT_READY' });
    try {
      await withTimeout(worker.waitUntilReady(), this.#readinessTimeoutMs);
      return Object.freeze({ ready: true, code: 'READY' });
    } catch {
      return Object.freeze({ ready: false, code: 'QUEUE_NOT_READY' });
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const results = await Promise.allSettled(
      [...this.#queues.values()].map(({ client }) => client.close()),
    );
    this.#queues.clear();
    if (results.some((result) => result.status === 'rejected')) {
      throw new QueueAdapterLifecycleError('QUEUE_CLOSE_FAILED');
    }
  }

  #assertOpen(): void {
    if (this.#closed) throw new QueueAdapterLifecycleError('QUEUE_NOT_READY');
  }
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new QueueAdapterLifecycleError('QUEUE_NOT_READY')), timeoutMs);
    timer.unref();
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
