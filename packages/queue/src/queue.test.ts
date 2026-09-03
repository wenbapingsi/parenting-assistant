import { UnrecoverableError, type ConnectionOptions, type JobsOptions } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  OutboxConsumerFailureState,
  RecordOutboxConsumerFailureInput,
} from '@parenting-assistant/db';

import {
  BullMqOutboxQueuePort,
  BullMqOutboxWorker,
  createSafeProductionWorkerClient,
  defineIdempotentOutboxJobHandler,
  installSafeDependencyErrorListener,
  PermanentQueueHandlerError,
  QueueAdapterConfigurationError,
  QueueHandlerOutcomeSchema,
  QueueJobContractError,
  QueuePolicySchema,
  QueueRegistry,
  RetryableQueueHandlerError,
  redisConnectionFromUrl,
  type IncomingQueueJob,
  type IdempotentOutboxJobHandler,
  type OutboxQueuePayload,
  type QueueClient,
  type QueueClientFactoryInput,
  type QueueProcessor,
  type RetainedQueueJobState,
  type QueueWorkerClient,
  type QueueWorkerFactoryInput,
  type SafeQueueEvent,
} from './index.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const outboxEventId = '00000000-0000-7000-8000-000000000002';
const secondEventId = '00000000-0000-7000-8000-000000000003';

function referenceJob(id = outboxEventId) {
  return {
    id,
    type: 'channel.message.received.v1',
    payload: { householdId, outboxEventId: id },
  } as const;
}

class FakeQueue implements QueueClient {
  readonly jobs = new Map<
    string,
    {
      id: string;
      name: string;
      data: OutboxQueuePayload;
      options: JobsOptions;
      state: RetainedQueueJobState;
      attemptsMade: unknown;
      maxAttempts: unknown;
    }
  >();
  readonly add = vi.fn(async (name: string, data: OutboxQueuePayload, options: JobsOptions) => {
    const id = String(options.jobId);
    const existing = this.jobs.get(id);
    if (existing !== undefined) return existing;
    const job = {
      id,
      name,
      data,
      options,
      state: 'waiting' as const,
      attemptsMade: 0,
      maxAttempts: options.attempts,
    };
    this.jobs.set(id, job);
    return job;
  });
  readonly getJob = vi.fn(async (jobId: string) => this.jobs.get(jobId));
  readonly waitUntilReady = vi.fn(async () => undefined);
  readonly close = vi.fn(async () => undefined);
}

class FakeWorker implements QueueWorkerClient {
  readonly start = vi.fn(() => undefined);
  readonly waitUntilReady = vi.fn(async () => undefined);
  readonly pause = vi.fn(async () => undefined);
  readonly cancelAllJobs = vi.fn(() => undefined);
  readonly close = vi.fn(async () => undefined);
  failedListener: ((job: IncomingQueueJob | undefined) => Promise<void>) | undefined;
  readonly onFailed = vi.fn((listener: (job: IncomingQueueJob | undefined) => Promise<void>) => {
    this.failedListener = listener;
  });

  constructor(readonly processor: QueueProcessor) {}

  async emitFailed(job: IncomingQueueJob | undefined): Promise<void> {
    await this.failedListener?.(job);
  }
}

interface TestHarness {
  readonly registry: QueueRegistry;
  readonly queues: ReadonlyMap<string, FakeQueue>;
  readonly workers: FakeWorker[];
  readonly queueFactoryInputs: QueueClientFactoryInput[];
  readonly workerFactoryInputs: QueueWorkerFactoryInput[];
}

function harness(
  config: ConstructorParameters<typeof QueueRegistry>[0]['config'] = { namespace: 'test' },
  connection: ConnectionOptions = { url: 'redis://explicit.test.invalid:6379/0' },
): TestHarness {
  const queues = new Map<string, FakeQueue>();
  const workers: FakeWorker[] = [];
  const queueFactoryInputs: QueueClientFactoryInput[] = [];
  const workerFactoryInputs: QueueWorkerFactoryInput[] = [];
  const registry = new QueueRegistry({
    connection,
    config,
    queueFactory: (input) => {
      queueFactoryInputs.push(input);
      const queue = new FakeQueue();
      queues.set(input.physicalName, queue);
      return queue;
    },
    workerFactory: (input) => {
      workerFactoryInputs.push(input);
      const worker = new FakeWorker(input.processor);
      workers.push(worker);
      return worker;
    },
  });
  return { registry, queues, workers, queueFactoryInputs, workerFactoryInputs };
}

function incoming(overrides: Partial<IncomingQueueJob> = {}): IncomingQueueJob {
  return {
    id: outboxEventId,
    name: 'channel.message.received.v1',
    data: { householdId, outboxEventId },
    attemptsMade: 0,
    maxAttempts: 5,
    ...overrides,
  };
}

function failureRecorder() {
  return {
    recordFailure: vi.fn(
      async (input: RecordOutboxConsumerFailureInput): Promise<OutboxConsumerFailureState> => {
        const timestamp = '2026-08-14T03:00:00.000Z';
        const status: OutboxConsumerFailureState['status'] =
          input.kind === 'permanent' || input.attempt >= input.maxAttempts ? 'dead' : 'retrying';
        return Object.freeze({
          householdId: input.householdId,
          outboxEventId: input.outboxEventId,
          consumerName: input.consumerName,
          status,
          attempt: input.attempt,
          maxAttempts: input.maxAttempts,
          errorCode: input.errorCode,
          firstFailedAt: timestamp,
          lastFailedAt: timestamp,
          updatedAt: timestamp,
        });
      },
    ),
  };
}

function durableHandler(
  handler: Parameters<typeof defineIdempotentOutboxJobHandler>[1],
  consumerName = 'conversation.consumer.v1',
): IdempotentOutboxJobHandler {
  return defineIdempotentOutboxJobHandler(consumerName, handler);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('queue registry and configuration', () => {
  it('consumes dependency errors without exposing their raw details', () => {
    const privateError = 'redis://operator:secret@example.test/private';
    const notifications: string[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let dependencyListener: ((error: unknown) => void) | undefined;

    installSafeDependencyErrorListener(
      (listener) => {
        dependencyListener = listener;
      },
      () => notifications.push('QUEUE_NOT_READY'),
    );
    dependencyListener?.(new Error(privateError));

    expect(notifications).toEqual(['QUEUE_NOT_READY']);
    expect(JSON.stringify(notifications)).not.toContain(privateError);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('makes an unexpected worker run rejection permanently not-ready', async () => {
    const privateError = 'redis://operator:secret@example.test/private';
    let rejectRun!: (reason: unknown) => void;
    const run = new Promise<void>((_resolve, reject) => {
      rejectRun = reject;
    });
    let dependencyErrorListener: ((error: unknown) => void) | undefined;
    const waitUntilReady = vi.fn(async () => 'ready');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const client = createSafeProductionWorkerClient({
      run: async () => await run,
      waitUntilReady,
      pause: async () => undefined,
      cancelAllJobs: () => undefined,
      close: async () => undefined,
      subscribeToErrors(listener) {
        dependencyErrorListener = listener;
      },
      subscribeToFailures: () => undefined,
    });

    // A dependency error event is recoverable and never exposes its argument.
    dependencyErrorListener?.(new Error(privateError));
    await expect(client.waitUntilReady()).resolves.toBe('ready');

    client.start();
    rejectRun(new Error(privateError));
    await Promise.resolve();
    await expect(client.waitUntilReady()).rejects.toMatchObject({
      code: 'QUEUE_NOT_READY',
      message: 'Queue dependency is not ready',
    });
    waitUntilReady.mockClear();
    await expect(client.waitUntilReady()).rejects.toMatchObject({
      code: 'QUEUE_NOT_READY',
      message: 'Queue dependency is not ready',
    });
    expect(consoleError).not.toHaveBeenCalled();
    expect(waitUntilReady).not.toHaveBeenCalled();
  });

  it('does not classify the run rejection caused by an intentional close as fatal', async () => {
    let rejectRun!: (reason: unknown) => void;
    const run = new Promise<void>((_resolve, reject) => {
      rejectRun = reject;
    });
    const client = createSafeProductionWorkerClient({
      run: async () => await run,
      waitUntilReady: async () => 'ready',
      pause: async () => undefined,
      cancelAllJobs: () => undefined,
      close: async () => {
        rejectRun(new Error('expected close rejection'));
        await Promise.resolve();
      },
      subscribeToErrors: () => undefined,
      subscribeToFailures: () => undefined,
    });

    client.start();
    await client.close();
    await Promise.resolve();
    await expect(client.waitUntilReady()).resolves.toBe('ready');
  });

  it('makes an unexpected worker run resolution permanently not-ready', async () => {
    let resolveRun!: () => void;
    const run = new Promise<void>((resolve) => {
      resolveRun = resolve;
    });
    const waitUntilReady = vi.fn(async () => 'ready');
    const client = createSafeProductionWorkerClient({
      run: async () => await run,
      waitUntilReady,
      pause: async () => undefined,
      cancelAllJobs: () => undefined,
      close: async () => undefined,
      subscribeToErrors: () => undefined,
      subscribeToFailures: () => undefined,
    });

    client.start();
    resolveRun();
    await Promise.resolve();
    await expect(client.waitUntilReady()).rejects.toMatchObject({ code: 'QUEUE_NOT_READY' });
    waitUntilReady.mockClear();
    await expect(client.waitUntilReady()).rejects.toMatchObject({ code: 'QUEUE_NOT_READY' });
    expect(waitUntilReady).not.toHaveBeenCalled();
  });

  it('creates one physical queue per task class with independently bounded policy', () => {
    const context = harness(
      {
        namespace: 'family_agent',
        policies: {
          conversation: {
            concurrency: 3,
            attempts: 2,
            timeoutMs: 2_000,
            backoffDelayMs: 100,
            lockDurationMs: 3_000,
            maxStalledCount: 1,
            completedRetentionSeconds: 60,
            completedRetentionCount: 20,
            failedRetentionSeconds: 3_600,
            failedRetentionCount: 20,
          },
        },
      },
      {
        url: 'redis://explicit.test.invalid:6379/0',
        maxRetriesPerRequest: 9,
        enableOfflineQueue: false,
        commandTimeout: 99_999,
      },
    );

    expect(context.queueFactoryInputs.map(({ physicalName }) => physicalName)).toEqual([
      'family_agent.conversation',
      'family_agent.generation',
      'family_agent.document',
      'family_agent.delivery',
      'family_agent.reminder',
      'family_agent.cleanup',
    ]);
    expect(context.registry.get('conversation').policy).toMatchObject({
      concurrency: 3,
      attempts: 2,
    });
    expect(context.registry.get('generation').policy).toMatchObject({
      concurrency: 2,
      attempts: 3,
      timeoutMs: 60_000,
      backoffDelayMs: 105_000,
    });
    expect(context.registry.get('document').policy.concurrency).toBe(2);
    expect(context.registry.get('delivery').policy.backoffDelayMs).toBe(75_000);
    expect(context.queueFactoryInputs[0]?.connection).toMatchObject({
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 5_000,
      commandTimeout: 10_000,
    });
    context.registry.createWorker('conversation', 'conversation.worker', async () => undefined);
    expect(context.workerFactoryInputs[0]?.connection).toMatchObject({
      maxRetriesPerRequest: null,
      connectTimeout: 5_000,
      enableOfflineQueue: true,
    });
    expect(context.workerFactoryInputs[0]?.connection).not.toHaveProperty('commandTimeout');
    expect(() => context.registry.get('arbitrary')).toThrow(QueueAdapterConfigurationError);
  });

  it('rejects unbounded or internally inconsistent timeout/retry policies', () => {
    expect(() =>
      QueuePolicySchema.parse({
        concurrency: 1,
        attempts: 26,
        timeoutMs: 2_000,
        backoffDelayMs: 100,
        lockDurationMs: 1_000,
        maxStalledCount: 1,
        completedRetentionSeconds: 60,
        completedRetentionCount: 20,
        failedRetentionSeconds: 3_600,
        failedRetentionCount: 20,
      }),
    ).toThrow();

    const context = harness();
    expect(
      () =>
        new BullMqOutboxWorker({
          registry: context.registry,
          queueClass: 'conversation',
          workerName: 'conversation.worker-1',
          consumerName: 'conversation.consumer.v1',
          failureRecorder: failureRecorder(),
          shutdownTimeoutMs: 99,
          handler: durableHandler(async () => 'processed'),
        }),
    ).toThrow(QueueAdapterConfigurationError);
    expect(context.workers).toHaveLength(0);
  });

  it('requires an explicit valid Redis URL instead of falling back to localhost', () => {
    expect(redisConnectionFromUrl('rediss://queue.example.test:6380/2')).toMatchObject({
      url: 'rediss://queue.example.test:6380/2',
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 5_000,
      commandTimeout: 10_000,
    });
    for (const invalid of [
      '',
      'http://queue.example.test',
      'redis://queue.example.test/not-a-db',
    ]) {
      expect(() => redisConnectionFromUrl(invalid)).toThrow(QueueAdapterConfigurationError);
    }
  });

  it('reports readiness without leaking dependency errors and closes every client once', async () => {
    const context = harness();
    const failing = context.queues.get('test.document');
    failing?.waitUntilReady.mockRejectedValueOnce(new Error('redis://user:secret@example.test'));

    await expect(context.registry.readiness()).resolves.toEqual({
      ready: false,
      code: 'QUEUE_NOT_READY',
    });
    await context.registry.close();
    await context.registry.close();
    for (const queue of context.queues.values()) expect(queue.close).toHaveBeenCalledOnce();
    expect(() => context.registry.get('conversation')).toThrow('Queue dependency is not ready');
  });
});

describe('BullMQ outbox publisher port', () => {
  it('publishes only the two opaque IDs and uses the outbox ID as stable jobId', async () => {
    const context = harness();
    const publisher = new BullMqOutboxQueuePort(context.registry);

    await expect(publisher.publish('conversation', referenceJob())).resolves.toEqual({
      outcome: 'published',
      retainedState: 'waiting',
      attemptsMade: 0,
      maxAttempts: 5,
    });
    const queue = context.queues.get('test.conversation');
    expect(queue?.add).toHaveBeenCalledWith(
      'channel.message.received.v1',
      { householdId, outboxEventId },
      expect.objectContaining({
        jobId: outboxEventId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1_000 },
        keepLogs: 0,
        stackTraceLimit: 0,
        sizeLimit: 256,
      }),
    );
    const publishedPayload = queue?.add.mock.calls[0]?.[1];
    expect(Object.keys(publishedPayload ?? {}).sort()).toEqual(['householdId', 'outboxEventId']);
    expect(JSON.stringify(publishedPayload)).not.toMatch(/transcript|external|content|text/i);
  });

  it('reports a retained stable job as duplicate without enqueueing it twice', async () => {
    const context = harness();
    const publisher = new BullMqOutboxQueuePort(context.registry);

    await publisher.publish('conversation', referenceJob());
    await expect(publisher.publish('conversation', referenceJob())).resolves.toEqual({
      outcome: 'duplicate',
      retainedState: 'waiting',
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(context.queues.get('test.conversation')?.add).toHaveBeenCalledOnce();
  });

  it('rejects a retained or concurrently-created job ID bound to different data', async () => {
    const context = harness();
    const publisher = new BullMqOutboxQueuePort(context.registry);
    const queue = context.queues.get('test.conversation');
    queue?.jobs.set(outboxEventId, {
      id: outboxEventId,
      name: 'channel.message.received.v1',
      data: { householdId, outboxEventId: secondEventId },
      options: {},
      state: 'waiting',
      attemptsMade: 0,
      maxAttempts: 5,
    });

    await expect(publisher.publish('conversation', referenceJob())).rejects.toMatchObject({
      code: 'QUEUE_JOB_ID_CONFLICT',
    });

    queue?.jobs.clear();
    queue?.add.mockImplementationOnce(async (name, data, options) => {
      const job = {
        id: String(options.jobId),
        name,
        data: { ...data, householdId: '00000000-0000-7000-8000-000000000009' },
        options,
        state: 'waiting' as const,
        attemptsMade: 0,
        maxAttempts: options.attempts,
      };
      queue.jobs.set(String(options.jobId), job);
      return job;
    });
    await expect(publisher.publish('conversation', referenceJob())).rejects.toMatchObject({
      code: 'QUEUE_JOB_ID_CONFLICT',
    });
  });

  it('reports an exact retained failed job as terminal instead of a successful duplicate', async () => {
    const context = harness();
    const publisher = new BullMqOutboxQueuePort(context.registry);
    const queue = context.queues.get('test.conversation');

    await publisher.publish('conversation', referenceJob());
    const retained = queue?.jobs.get(outboxEventId);
    if (retained === undefined) throw new Error('expected retained test job');
    retained.state = 'failed';
    retained.attemptsMade = 5;

    await expect(publisher.publish('conversation', referenceJob())).resolves.toEqual({
      outcome: 'terminal',
      retainedState: 'failed',
      attemptsMade: 5,
      maxAttempts: 5,
    });
    expect(queue?.add).toHaveBeenCalledOnce();
  });

  it('allows the same stable reference to be recreated after queue retention cleanup', async () => {
    const context = harness();
    const publisher = new BullMqOutboxQueuePort(context.registry);
    const queue = context.queues.get('test.conversation');

    await publisher.publish('conversation', referenceJob());
    queue?.jobs.clear();
    await expect(publisher.publish('conversation', referenceJob())).resolves.toEqual({
      outcome: 'published',
      retainedState: 'waiting',
      attemptsMade: 0,
      maxAttempts: 5,
    });
    expect(queue?.add).toHaveBeenCalledTimes(2);
    // A consumer seeing this recreation must return `duplicate` from the
    // PostgreSQL receipt; BullMQ retention is deliberately not authoritative.
  });

  it('reports a newly accepted job that completed before acknowledgement as a completed duplicate', async () => {
    const context = harness();
    const queue = context.queues.get('test.conversation');
    queue?.getJob.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
      id: outboxEventId,
      name: 'channel.message.received.v1',
      data: { householdId, outboxEventId },
      options: { attempts: 5 },
      state: 'completed',
      attemptsMade: 1,
      maxAttempts: 5,
    });

    await expect(
      new BullMqOutboxQueuePort(context.registry).publish('conversation', referenceJob()),
    ).resolves.toEqual({
      outcome: 'duplicate',
      retainedState: 'completed',
      attemptsMade: 1,
      maxAttempts: 5,
    });
    expect(queue?.add).toHaveBeenCalledOnce();
  });

  it('strictly rejects payload text, external identity, arbitrary fields, and mismatched IDs', async () => {
    const context = harness();
    const publisher = new BullMqOutboxQueuePort(context.registry);
    const candidates = [
      {
        ...referenceJob(),
        payload: { householdId, outboxEventId, messageText: 'private child text' },
      },
      { ...referenceJob(), externalUserId: 'wx-private-user' },
      { ...referenceJob(), id: secondEventId },
    ];

    for (const candidate of candidates) {
      await expect(
        publisher.publish('conversation', candidate as unknown as ReturnType<typeof referenceJob>),
      ).rejects.toBeInstanceOf(QueueJobContractError);
    }
    expect(context.queues.get('test.conversation')?.getJob).not.toHaveBeenCalled();
  });

  it('replaces dependency exception details with a fixed publication error', async () => {
    const context = harness();
    const queue = context.queues.get('test.conversation');
    queue?.add.mockRejectedValueOnce(new Error('redis://operator:password@example.test/private'));
    const publisher = new BullMqOutboxQueuePort(context.registry);

    await expect(publisher.publish('conversation', referenceJob())).rejects.toMatchObject({
      code: 'QUEUE_PUBLISH_FAILED',
      message: 'Queue publication failed',
    });
  });

  it.each([
    ['waiting', 'duplicate', 0],
    ['delayed', 'duplicate', 1],
    ['active', 'duplicate', 2],
    ['completed', 'duplicate', 3],
    ['failed', 'terminal', 5],
  ] as const)(
    'preserves validated %s retained state and its immutable attempt budget',
    async (state, outcome, attemptsMade) => {
      const context = harness();
      const publisher = new BullMqOutboxQueuePort(context.registry);
      const queue = context.queues.get('test.conversation');
      await publisher.publish('conversation', referenceJob());
      const retained = queue?.jobs.get(outboxEventId);
      if (retained === undefined) throw new Error('expected retained test job');
      retained.state = state;
      retained.attemptsMade = attemptsMade;

      await expect(publisher.publish('conversation', referenceJob())).resolves.toEqual({
        outcome,
        retainedState: state,
        attemptsMade,
        maxAttempts: 5,
      });
      expect(queue?.add).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['unknown state', { state: 'unknown' }],
    ['missing attemptsMade', { attemptsMade: undefined }],
    ['string attemptsMade', { attemptsMade: '4' }],
    ['negative attemptsMade', { attemptsMade: -1 }],
    ['fractional attemptsMade', { attemptsMade: 1.5 }],
    ['missing maxAttempts', { maxAttempts: undefined }],
    ['zero maxAttempts', { maxAttempts: 0 }],
    ['oversized maxAttempts', { maxAttempts: 26 }],
    ['attempts beyond budget', { attemptsMade: 6 }],
  ] as const)('fails closed on a retained job with %s', async (_label, pollution) => {
    const context = harness();
    const publisher = new BullMqOutboxQueuePort(context.registry);
    const queue = context.queues.get('test.conversation');
    await publisher.publish('conversation', referenceJob());
    const retained = queue?.jobs.get(outboxEventId);
    if (retained === undefined) throw new Error('expected retained test job');
    Object.assign(retained, pollution);

    await expect(publisher.publish('conversation', referenceJob())).rejects.toMatchObject({
      code: 'QUEUE_PUBLISH_FAILED',
      message: 'Queue publication failed',
    });
    expect(queue?.add).toHaveBeenCalledOnce();
  });

  it('replaces retained lookup exception details with a fixed publication error', async () => {
    const context = harness();
    const queue = context.queues.get('test.conversation');
    queue?.getJob.mockRejectedValueOnce(
      new Error('redis://operator:password@example.test/private-retained-lookup'),
    );

    await expect(
      new BullMqOutboxQueuePort(context.registry).publish('conversation', referenceJob()),
    ).rejects.toMatchObject({
      code: 'QUEUE_PUBLISH_FAILED',
      message: 'Queue publication failed',
    });
    expect(queue?.add).not.toHaveBeenCalled();
  });
});

describe('BullMQ outbox consumer worker adapter', () => {
  it('loads only an outbox reference and delegates durable dedupe to the handler', async () => {
    const context = harness();
    const receipts = new Set<string>();
    let domainWrites = 0;
    const events: SafeQueueEvent[] = [];
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      handler: durableHandler(async (delivery) => {
        expect(Object.keys(delivery).sort()).toEqual([
          'attempt',
          'eventName',
          'householdId',
          'outboxEventId',
          'queueClass',
          'signal',
        ]);
        const receiptKey = `${delivery.householdId}:${delivery.outboxEventId}`;
        if (receipts.has(receiptKey)) return 'duplicate';
        receipts.add(receiptKey);
        domainWrites += 1;
        return 'processed';
      }),
      onEvent: (event) => events.push(event),
    });
    const processor = context.workers[0]?.processor;
    expect(processor).toBeDefined();

    await processor?.(incoming());
    // Simulates Redis redelivery or recreation after completed-job retention.
    await processor?.(incoming({ attemptsMade: 1 }));

    expect(domainWrites).toBe(1);
    expect(events.map(({ event }) => event)).toEqual([
      'queue.job.completed',
      'queue.job.duplicate',
    ]);
  });

  it('turns malformed data into a permanent, content-free BullMQ failure', async () => {
    const context = harness();
    const events: SafeQueueEvent[] = [];
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      handler: durableHandler(async () => 'processed'),
      onEvent: (event) => events.push(event),
    });
    const processor = context.workers[0]?.processor;
    const privateText = 'my child private transcript';

    await expect(
      processor?.(incoming({ data: { householdId, outboxEventId, transcript: privateText } })),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(
      processor?.(incoming({ data: { householdId, outboxEventId, transcript: privateText } })),
    ).rejects.not.toThrow(privateText);
    expect(events.at(-1)).toMatchObject({
      event: 'queue.job.dead',
      errorCode: 'QUEUE_JOB_SCHEMA_INVALID',
    });
    expect(JSON.stringify(events)).not.toContain(privateText);
  });

  it('never echoes valid-looking untrusted job identifiers when the schema is invalid', async () => {
    const context = harness();
    const events: SafeQueueEvent[] = [];
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      handler: durableHandler(async () => 'processed'),
      onEvent: (event) => events.push(event),
    });

    await expect(
      context.workers[0]?.processor({
        id: 'AliceDiagnosis',
        name: 'PrivateChildText',
        data: { householdId, outboxEventId, extra: true },
        attemptsMade: 0,
        maxAttempts: 5,
      }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(events.at(-1)).toEqual({
      event: 'queue.job.dead',
      queueClass: 'conversation',
      attempt: 1,
      errorCode: 'QUEUE_JOB_SCHEMA_INVALID',
    });
    expect(JSON.stringify(events)).not.toMatch(/AliceDiagnosis|PrivateChildText/u);
  });

  it('sanitizes unknown exceptions and makes known permanent errors unrecoverable', async () => {
    const context = harness();
    const events: SafeQueueEvent[] = [];
    const handler = vi
      .fn()
      .mockRejectedValueOnce(new Error('private child content and redis password'))
      .mockRejectedValueOnce(new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED'));
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      handler: durableHandler(handler),
      onEvent: (event) => events.push(event),
    });
    const processor = context.workers[0]?.processor;

    const unknownFailure = await processor?.(incoming()).catch((error: unknown) => error);
    expect(unknownFailure).toMatchObject({
      message: expect.stringContaining('QUEUE_HANDLER_EXCEPTION') as string,
    });
    expect((unknownFailure as Error).message).not.toMatch(/private child|password/i);
    await expect(processor?.(incoming())).rejects.toBeInstanceOf(UnrecoverableError);
    expect(events).toEqual([
      expect.objectContaining({
        event: 'queue.job.failed',
        errorCode: 'QUEUE_HANDLER_EXCEPTION',
      }),
      expect.objectContaining({
        event: 'queue.job.dead',
        errorCode: 'QUEUE_EVENT_NOT_AUTHORIZED',
      }),
    ]);
  });

  it('awaits durable retry state and makes retry exhaustion terminal', async () => {
    const context = harness({
      namespace: 'durable_retry_test',
      policies: {
        conversation: {
          concurrency: 1,
          attempts: 2,
          timeoutMs: 1_000,
          backoffDelayMs: 100,
          lockDurationMs: 2_000,
          maxStalledCount: 1,
          completedRetentionSeconds: 60,
          completedRetentionCount: 20,
          failedRetentionSeconds: 3_600,
          failedRetentionCount: 20,
        },
      },
    });
    const recorder = failureRecorder();
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: recorder,
      handler: durableHandler(async () => {
        throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
      }),
    });
    const processor = context.workers[0]!.processor;

    await expect(processor(incoming({ maxAttempts: 2 }))).rejects.not.toBeInstanceOf(
      UnrecoverableError,
    );
    await expect(processor(incoming({ attemptsMade: 1, maxAttempts: 2 }))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(recorder.recordFailure).toHaveBeenNthCalledWith(1, {
      householdId,
      outboxEventId,
      consumerName: 'conversation.consumer.v1',
      queueName: 'conversation',
      eventName: 'channel.message.received.v1',
      attempt: 1,
      maxAttempts: 2,
      kind: 'retryable',
      errorCode: 'QUEUE_HANDLER_RETRYABLE_FAILURE',
    });
    expect(recorder.recordFailure).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ attempt: 2, maxAttempts: 2, kind: 'retryable' }),
    );
  });

  it('keeps a permanent handler failure retryable when durable recording fails', async () => {
    const context = harness();
    const events: SafeQueueEvent[] = [];
    const privateFailure = 'database password and private child content';
    const recordFailure = vi.fn().mockRejectedValue(new Error(privateFailure));
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: { recordFailure },
      handler: durableHandler(async () => {
        throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
      }),
      onEvent: (event) => events.push(event),
    });

    const failure = await context.workers[0]!.processor(incoming()).catch(
      (error: unknown) => error,
    );
    expect(failure).not.toBeInstanceOf(UnrecoverableError);
    expect(failure).toMatchObject({
      message: expect.stringContaining('QUEUE_FAILURE_RECORD_FAILED') as string,
    });
    expect(events.at(-1)).toMatchObject({
      event: 'queue.job.failed',
      errorCode: 'QUEUE_FAILURE_RECORD_FAILED',
    });
    expect(JSON.stringify({ failure, events })).not.toContain(privateFailure);
  });

  it('retries durable recording from the terminal failed event after a final-attempt outage', async () => {
    const context = harness({
      namespace: 'final_record_retry',
      policies: {
        conversation: {
          concurrency: 1,
          attempts: 1,
          timeoutMs: 1_000,
          backoffDelayMs: 100,
          lockDurationMs: 2_000,
          maxStalledCount: 1,
          completedRetentionSeconds: 60,
          completedRetentionCount: 20,
          failedRetentionSeconds: 3_600,
          failedRetentionCount: 20,
        },
      },
    });
    const events: SafeQueueEvent[] = [];
    let recordingAttempt = 0;
    const recordFailure = vi.fn(async (input: RecordOutboxConsumerFailureInput) => {
      recordingAttempt += 1;
      if (recordingAttempt === 1) throw new Error('postgres temporarily unavailable');
      const at = '2026-08-14T03:00:00.000Z';
      return {
        householdId: input.householdId,
        outboxEventId: input.outboxEventId,
        consumerName: input.consumerName,
        status: 'dead' as const,
        attempt: input.attempt,
        maxAttempts: input.maxAttempts,
        errorCode: input.errorCode,
        firstFailedAt: at,
        lastFailedAt: at,
        updatedAt: at,
      };
    });
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: { recordFailure },
      handler: durableHandler(async () => {
        throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
      }),
      onEvent: (event) => events.push(event),
    });
    const fake = context.workers[0]!;

    await expect(fake.processor(incoming({ maxAttempts: 1 }))).rejects.not.toBeInstanceOf(
      UnrecoverableError,
    );
    await fake.emitFailed(incoming({ attemptsMade: 1, maxAttempts: 1 }));
    expect(recordFailure).toHaveBeenCalledTimes(2);
    expect(recordFailure).toHaveBeenLastCalledWith(
      expect.objectContaining({
        attempt: 1,
        maxAttempts: 1,
        kind: 'permanent',
        errorCode: 'QUEUE_EVENT_NOT_AUTHORIZED',
      }),
    );
    expect(events.at(-1)).toMatchObject({
      event: 'queue.job.dead',
      errorCode: 'QUEUE_EVENT_NOT_AUTHORIZED',
    });
  });

  it('resolves a timeout/commit race as duplicate when the durable receipt already committed', async () => {
    const context = harness();
    const events: SafeQueueEvent[] = [];
    const recordFailure = vi.fn(async (input: RecordOutboxConsumerFailureInput) => ({
      householdId: input.householdId,
      outboxEventId: input.outboxEventId,
      consumerName: input.consumerName,
      status: 'consumed' as const,
    }));
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: { recordFailure },
      handler: durableHandler(async () => {
        throw new RetryableQueueHandlerError('QUEUE_HANDLER_TIMEOUT');
      }),
      onEvent: (event) => events.push(event),
    });

    await expect(context.workers[0]!.processor(incoming())).resolves.toBeUndefined();
    expect(events).toEqual([
      {
        event: 'queue.job.duplicate',
        queueClass: 'conversation',
        jobType: 'channel.message.received.v1',
        jobId: outboxEventId,
        attempt: 1,
      },
    ]);
  });

  it('durably observes a schema-valid terminal failure outside the processor boundary', async () => {
    const context = harness();
    const events: SafeQueueEvent[] = [];
    const recorder = failureRecorder();
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: recorder,
      handler: durableHandler(async () => 'processed'),
      onEvent: (event) => events.push(event),
    });

    await context.workers[0]!.emitFailed(incoming({ attemptsMade: 2 }));
    expect(recorder.recordFailure).toHaveBeenCalledWith({
      householdId,
      outboxEventId,
      consumerName: 'conversation.consumer.v1',
      queueName: 'conversation',
      eventName: 'channel.message.received.v1',
      attempt: 2,
      maxAttempts: 5,
      kind: 'permanent',
      errorCode: 'QUEUE_WORKER_STALLED',
    });
    expect(events.at(-1)).toMatchObject({
      event: 'queue.job.dead',
      errorCode: 'QUEUE_WORKER_STALLED',
    });
  });

  it('uses the retry budget persisted on a retained job across a policy reduction', async () => {
    const context = harness({
      namespace: 'retained_attempt_budget',
      policies: {
        conversation: {
          concurrency: 1,
          attempts: 3,
          timeoutMs: 1_000,
          backoffDelayMs: 100,
          lockDurationMs: 2_000,
          maxStalledCount: 1,
          completedRetentionSeconds: 60,
          completedRetentionCount: 20,
          failedRetentionSeconds: 3_600,
          failedRetentionCount: 20,
        },
      },
    });
    const recorder = failureRecorder();
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: recorder,
      handler: durableHandler(async () => {
        throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
      }),
    });

    await expect(
      context.workers[0]!.processor(incoming({ attemptsMade: 4, maxAttempts: 5 })),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(recorder.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ attempt: 5, maxAttempts: 5 }),
    );
  });

  it('rejects invalid persisted retry metadata without trusting job identifiers', async () => {
    const context = harness();
    const recorder = failureRecorder();
    const events: SafeQueueEvent[] = [];
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: recorder,
      handler: durableHandler(async () => 'processed'),
      onEvent: (event) => events.push(event),
    });

    await expect(
      context.workers[0]!.processor(incoming({ maxAttempts: 0 })),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(recorder.recordFailure).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual({
      event: 'queue.job.dead',
      queueClass: 'conversation',
      attempt: 1,
      errorCode: 'QUEUE_JOB_SCHEMA_INVALID',
    });
  });

  it('does not reclassify a processor-recorded retry when BullMQ emits failed', async () => {
    const context = harness();
    const recorder = failureRecorder();
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: recorder,
      handler: durableHandler(async () => {
        throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
      }),
    });

    await expect(context.workers[0]!.processor(incoming())).rejects.toThrow(
      'QUEUE_HANDLER_RETRYABLE_FAILURE',
    );
    await context.workers[0]!.emitFailed(incoming({ attemptsMade: 1 }));
    expect(recorder.recordFailure).toHaveBeenCalledTimes(1);
    expect(recorder.recordFailure).not.toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'QUEUE_WORKER_STALLED' }),
    );
  });

  it('keeps processor failure fencing until close drains BullMQ failed events', async () => {
    const context = harness();
    const recorder = failureRecorder();
    const worker = new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: recorder,
      handler: durableHandler(async () => {
        throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
      }),
    });
    const fake = context.workers[0]!;
    await expect(fake.processor(incoming())).rejects.toThrow('QUEUE_HANDLER_RETRYABLE_FAILURE');
    fake.close.mockImplementationOnce(async () => {
      await fake.emitFailed(incoming({ attemptsMade: 1 }));
    });

    await worker.close();
    expect(recorder.recordFailure).toHaveBeenCalledTimes(1);
    expect(recorder.recordFailure).not.toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'QUEUE_WORKER_STALLED' }),
    );
  });

  it('rejects a worker/receipt consumer-name mismatch before starting a worker', () => {
    const context = harness();
    expect(
      () =>
        new BullMqOutboxWorker({
          registry: context.registry,
          queueClass: 'conversation',
          workerName: 'conversation.worker-1',
          consumerName: 'different.consumer.v1',
          failureRecorder: failureRecorder(),
          handler: durableHandler(async () => 'processed'),
        }),
    ).toThrow(QueueAdapterConfigurationError);
    expect(context.workers).toHaveLength(0);
  });

  it('enforces the configured attempt timeout and aborts the handler signal', async () => {
    vi.useFakeTimers();
    const context = harness({
      namespace: 'timeout_test',
      policies: {
        conversation: {
          concurrency: 1,
          attempts: 2,
          timeoutMs: 100,
          backoffDelayMs: 100,
          lockDurationMs: 1_000,
          maxStalledCount: 1,
          completedRetentionSeconds: 60,
          completedRetentionCount: 20,
          failedRetentionSeconds: 3_600,
          failedRetentionCount: 20,
        },
      },
    });
    let observedSignal: AbortSignal | undefined;
    new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      handler: durableHandler(async ({ signal }) => {
        observedSignal = signal;
        return await new Promise<never>(() => undefined);
      }),
    });
    const processing = context.workers[0]?.processor(incoming());
    const rejection = expect(processing).rejects.toThrow('QUEUE_HANDLER_TIMEOUT');
    await vi.advanceTimersByTimeAsync(101);

    await rejection;
    expect(observedSignal?.aborted).toBe(true);
  });

  it('tracks a late handler after processor timeout and makes close wait for settlement', async () => {
    vi.useFakeTimers();
    const context = harness({
      namespace: 'late_handler_test',
      policies: {
        conversation: {
          concurrency: 1,
          attempts: 2,
          timeoutMs: 100,
          backoffDelayMs: 100,
          lockDurationMs: 1_000,
          maxStalledCount: 1,
          completedRetentionSeconds: 60,
          completedRetentionCount: 20,
          failedRetentionSeconds: 3_600,
          failedRetentionCount: 20,
        },
      },
    });
    let resolveLate!: (outcome: 'processed') => void;
    const worker = new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      shutdownTimeoutMs: 1_000,
      handler: durableHandler(
        async () =>
          await new Promise<'processed'>((resolve) => {
            resolveLate = resolve;
          }),
      ),
    });
    const processing = context.workers[0]!.processor(incoming());
    const processingFailure = expect(processing).rejects.toThrow('QUEUE_HANDLER_TIMEOUT');
    await vi.advanceTimersByTimeAsync(101);
    await processingFailure;

    let closeSettled = false;
    const closing = worker.close().then(() => {
      closeSettled = true;
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(context.workers[0]?.pause).toHaveBeenCalledWith(true);
    expect(context.workers[0]?.close).toHaveBeenCalledWith(false);
    expect(closeSettled).toBe(false);

    resolveLate('processed');
    await closing;
    expect(closeSettled).toBe(true);
  });

  it('stops intake, propagates shutdown abort, and waits for an abort-aware handler', async () => {
    const context = harness();
    let signalObserved = false;
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    const worker = new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      shutdownTimeoutMs: 1_000,
      handler: durableHandler(async ({ signal }) => {
        notifyStarted();
        return await new Promise<'processed'>((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              signalObserved = true;
              resolve('processed');
            },
            { once: true },
          );
        });
      }),
    });
    const processing = context.workers[0]!.processor(incoming());
    await started;
    const processingFailure = expect(processing).rejects.toThrow('QUEUE_WORKER_ABORTED');

    await worker.close();
    await processingFailure;

    const fake = context.workers[0]!;
    expect(signalObserved).toBe(true);
    expect(fake.pause).toHaveBeenCalledWith(true);
    expect(fake.cancelAllJobs).toHaveBeenCalledWith('queue-worker-shutdown');
    expect(fake.close).toHaveBeenCalledWith(false);
    expect(fake.pause.mock.invocationCallOrder[0]).toBeLessThan(
      fake.cancelAllJobs.mock.invocationCallOrder[0]!,
    );
    expect(fake.cancelAllJobs.mock.invocationCallOrder[0]).toBeLessThan(
      fake.close.mock.invocationCallOrder[0]!,
    );
  });

  it('fails close within a bounded deadline when a detached handler never settles', async () => {
    vi.useFakeTimers();
    const context = harness({
      namespace: 'stuck_handler_test',
      policies: {
        conversation: {
          concurrency: 1,
          attempts: 2,
          timeoutMs: 100,
          backoffDelayMs: 100,
          lockDurationMs: 1_000,
          maxStalledCount: 1,
          completedRetentionSeconds: 60,
          completedRetentionCount: 20,
          failedRetentionSeconds: 3_600,
          failedRetentionCount: 20,
        },
      },
    });
    const worker = new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'conversation',
      workerName: 'conversation.worker-1',
      consumerName: 'conversation.consumer.v1',
      failureRecorder: failureRecorder(),
      shutdownTimeoutMs: 100,
      handler: durableHandler(async () => await new Promise<never>(() => undefined)),
    });
    const processing = context.workers[0]!.processor(incoming());
    const processingFailure = expect(processing).rejects.toThrow('QUEUE_HANDLER_TIMEOUT');
    await vi.advanceTimersByTimeAsync(101);
    await processingFailure;

    const closeFailure = expect(worker.close()).rejects.toMatchObject({
      code: 'QUEUE_CLOSE_FAILED',
      message: 'Queue close failed',
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(101);
    await closeFailure;
    await expect(worker.close()).rejects.toMatchObject({ code: 'QUEUE_CLOSE_FAILED' });
  });

  it('exposes worker readiness and performs a graceful non-force close', async () => {
    const context = harness();
    const events: SafeQueueEvent[] = [];
    const worker = new BullMqOutboxWorker({
      registry: context.registry,
      queueClass: 'document',
      workerName: 'document.worker-1',
      consumerName: 'document.consumer.v1',
      failureRecorder: failureRecorder(),
      handler: durableHandler(
        async () => QueueHandlerOutcomeSchema.enum.processed,
        'document.consumer.v1',
      ),
      onEvent: (event) => events.push(event),
    });

    await expect(worker.readiness()).resolves.toEqual({ ready: true, code: 'READY' });
    await worker.close();
    await worker.close();
    expect(context.workers[0]?.close).toHaveBeenCalledOnce();
    expect(context.workers[0]?.close).toHaveBeenCalledWith(false);
    expect(events).toContainEqual({ event: 'queue.worker.ready', queueClass: 'document' });
  });
});
