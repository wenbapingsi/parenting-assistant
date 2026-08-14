import { UnrecoverableError } from 'bullmq';

import type { OutboxConsumerFailureRecorder } from '@parenting-assistant/db';

import {
  OutboxReferenceJobSchema,
  QueueHandlerOutcomeSchema,
  type QueueClass,
  type QueueHandlerOutcome,
} from './contracts.js';
import {
  PermanentQueueHandlerError,
  QueueAdapterConfigurationError,
  QueueAdapterLifecycleError,
  QueueHandlerError,
  RetryableQueueHandlerError,
  safeFailureMessage,
  type QueueFailureCode,
} from './errors.js';
import type {
  IncomingQueueJob,
  QueueReadiness,
  QueueRegistry,
  QueueWorkerClient,
} from './registry.js';

export interface OutboxQueueDelivery {
  readonly queueClass: QueueClass;
  readonly eventName: string;
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly attempt: number;
  readonly signal: AbortSignal;
}

/**
 * The handler must resolve through the PostgreSQL IdempotentOutboxConsumer.
 * BullMQ redelivery is expected and Redis does not own the consumption receipt.
 */
export type IdempotentOutboxJobHandler = ((
  delivery: OutboxQueueDelivery,
) => Promise<QueueHandlerOutcome>) & { readonly consumerName: string };

export function defineIdempotentOutboxJobHandler(
  consumerName: string,
  handler: (delivery: OutboxQueueDelivery) => Promise<QueueHandlerOutcome>,
): IdempotentOutboxJobHandler {
  if (!/^[a-z][a-z0-9_.-]{0,127}$/u.test(consumerName)) {
    throw new QueueAdapterConfigurationError();
  }
  Object.defineProperty(handler, 'consumerName', {
    value: consumerName,
    enumerable: true,
  });
  return handler as IdempotentOutboxJobHandler;
}

export interface SafeQueueEvent {
  readonly event:
    | 'queue.worker.ready'
    | 'queue.worker.not_ready'
    | 'queue.job.completed'
    | 'queue.job.duplicate'
    | 'queue.job.failed'
    | 'queue.job.dead';
  readonly queueClass: QueueClass;
  readonly jobType?: string;
  readonly jobId?: string;
  readonly attempt?: number;
  readonly errorCode?: QueueFailureCode;
}

export type SafeQueueEventSink = (event: SafeQueueEvent) => void;

export interface BullMqOutboxWorkerOptions {
  readonly registry: QueueRegistry;
  readonly queueClass: QueueClass;
  readonly workerName: string;
  /** Must be the same stable name used by the PostgreSQL consumption receipt. */
  readonly consumerName: string;
  readonly handler: IdempotentOutboxJobHandler;
  readonly failureRecorder: OutboxConsumerFailureRecorder;
  readonly onEvent?: SafeQueueEventSink;
  /** Shared deadline for stopping BullMQ and settling detached handlers. */
  readonly shutdownTimeoutMs?: number;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;
const MIN_SHUTDOWN_TIMEOUT_MS = 100;
const MAX_SHUTDOWN_TIMEOUT_MS = 900_000;
const PROCESSOR_FAILURE_MARKER_TTL_MS = 300_000;

interface ProcessorFailureMarker {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly unrecordedFailure?: Readonly<{
    kind: 'retryable' | 'permanent';
    errorCode: QueueFailureCode;
  }>;
}

export class BullMqOutboxWorker {
  readonly #registry: QueueRegistry;
  readonly #queueClass: QueueClass;
  readonly #consumerName: string;
  readonly #handler: IdempotentOutboxJobHandler;
  readonly #failureRecorder: OutboxConsumerFailureRecorder;
  readonly #onEvent: SafeQueueEventSink | undefined;
  readonly #client: QueueWorkerClient;
  readonly #timeoutMs: number;
  readonly #shutdownTimeoutMs: number;
  readonly #inFlightHandlers = new Set<Promise<void>>();
  readonly #handlerControllers = new Set<AbortController>();
  readonly #processorFailureMarkers = new Map<string, ProcessorFailureMarker>();
  #closed = false;
  #closePromise: Promise<void> | undefined;

  constructor(options: BullMqOutboxWorkerOptions) {
    this.#registry = options.registry;
    this.#queueClass = options.queueClass;
    if (!/^[a-z][a-z0-9_.-]{0,127}$/u.test(options.consumerName)) {
      throw new QueueAdapterConfigurationError();
    }
    if (options.handler.consumerName !== options.consumerName) {
      throw new QueueAdapterConfigurationError();
    }
    if (typeof options.failureRecorder?.recordFailure !== 'function') {
      throw new QueueAdapterConfigurationError();
    }
    this.#consumerName = options.consumerName;
    this.#handler = options.handler;
    this.#failureRecorder = options.failureRecorder;
    this.#onEvent = options.onEvent;
    const registered = options.registry.get(options.queueClass);
    this.#timeoutMs = registered.policy.timeoutMs;
    this.#shutdownTimeoutMs = boundedShutdownTimeout(options.shutdownTimeoutMs);
    this.#client = options.registry.createWorker(
      options.queueClass,
      options.workerName,
      (job, _token, signal) => this.#process(job, signal),
    );
    this.#client.onFailed((job) => {
      const observation = this.#recordExternalTerminalFailure(job);
      this.#inFlightHandlers.add(observation);
      void observation.finally(() => this.#inFlightHandlers.delete(observation));
      return observation;
    });
    this.#client.start();
  }

  async readiness(): Promise<QueueReadiness> {
    if (this.#closed) return Object.freeze({ ready: false, code: 'QUEUE_NOT_READY' });
    const readiness = await this.#registry.workerReadiness(this.#client);
    this.#emit({
      event: readiness.ready ? 'queue.worker.ready' : 'queue.worker.not_ready',
      queueClass: this.#queueClass,
    });
    return readiness;
  }

  async close(): Promise<void> {
    this.#closePromise ??= this.#closeWithinDeadline();
    return await this.#closePromise;
  }

  async #process(job: IncomingQueueJob, workerSignal: AbortSignal | undefined): Promise<void> {
    const parsed = OutboxReferenceJobSchema.safeParse({
      id: job.id,
      type: job.name,
      payload: job.data,
    });
    const maxAttempts = validJobAttemptBudget(job.maxAttempts);
    if (!parsed.success || maxAttempts === undefined) {
      const invalid = new PermanentQueueHandlerError('QUEUE_JOB_SCHEMA_INVALID');
      this.#emitFailure(job, invalid.code, true, false);
      throw new UnrecoverableError(safeFailureMessage(invalid.code));
    }

    // BullMQ persists `opts.attempts` with the job. It, rather than the
    // currently deployed registry policy, owns this delivery's retry budget.
    // This prevents a policy reduction from fencing a retained attempt as an
    // older PostgreSQL failure state and then silently exhausting in Redis.
    const attempt = Math.min(boundedAttempt(job.attemptsMade + 1), maxAttempts);
    const controller = new AbortController();
    const abortFromWorker = (): void => controller.abort();
    workerSignal?.addEventListener('abort', abortFromWorker, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;

    try {
      if (workerSignal?.aborted === true) {
        throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
      }
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new RetryableQueueHandlerError('QUEUE_HANDLER_TIMEOUT'));
        }, this.#timeoutMs);
        timer.unref();
      });
      const aborted = new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => {
            if (timedOut) {
              reject(new RetryableQueueHandlerError('QUEUE_HANDLER_TIMEOUT'));
            } else {
              reject(new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED'));
            }
          },
          { once: true },
        );
      });
      this.#handlerControllers.add(controller);
      const handlerPromise = Promise.resolve().then(() =>
        this.#handler(
          Object.freeze({
            queueClass: this.#queueClass,
            eventName: parsed.data.type,
            householdId: parsed.data.payload.householdId,
            outboxEventId: parsed.data.payload.outboxEventId,
            attempt,
            signal: controller.signal,
          }),
        ),
      );
      const handlerSettlement = handlerPromise.then(
        () => undefined,
        () => undefined,
      );
      this.#inFlightHandlers.add(handlerSettlement);
      void handlerSettlement.then(() => {
        this.#inFlightHandlers.delete(handlerSettlement);
        this.#handlerControllers.delete(controller);
      });
      const result = await Promise.race([handlerPromise, timeout, aborted]);
      const outcome = QueueHandlerOutcomeSchema.safeParse(result);
      if (!outcome.success) {
        throw new PermanentQueueHandlerError('QUEUE_HANDLER_RESULT_INVALID');
      }
      this.#emit({
        event: outcome.data === 'duplicate' ? 'queue.job.duplicate' : 'queue.job.completed',
        queueClass: this.#queueClass,
        jobType: parsed.data.type,
        jobId: parsed.data.id,
        attempt,
      });
    } catch (error) {
      const normalized = normalizeHandlerError(error);
      let durableStatus: 'retrying' | 'dead';
      try {
        const durable = await this.#failureRecorder.recordFailure({
          householdId: parsed.data.payload.householdId,
          outboxEventId: parsed.data.payload.outboxEventId,
          consumerName: this.#consumerName,
          queueName: this.#queueClass,
          eventName: parsed.data.type,
          attempt,
          maxAttempts,
          kind: normalized.retryable ? 'retryable' : 'permanent',
          errorCode: normalized.code,
        });
        assertDurableFailureReference(
          durable,
          parsed.data.payload.householdId,
          parsed.data.payload.outboxEventId,
          this.#consumerName,
        );
        if (durable.status !== 'retrying' && durable.status !== 'dead') {
          if (durable.status === 'consumed') {
            this.#emit({
              event: 'queue.job.duplicate',
              queueClass: this.#queueClass,
              jobType: parsed.data.type,
              jobId: parsed.data.id,
              attempt,
            });
            return;
          }
          throw new Error('invalid durable failure state');
        }
        durableStatus = durable.status;
      } catch {
        // A permanent handler result is not terminal until PostgreSQL records
        // it. Keep BullMQ retryable and expose only this fixed machine code.
        this.#emitFailure(job, 'QUEUE_FAILURE_RECORD_FAILED', false);
        this.#markProcessorFailure(parsed.data.id, attempt, {
          kind: normalized.retryable ? 'retryable' : 'permanent',
          errorCode: normalized.code,
        });
        throw new Error(safeFailureMessage('QUEUE_FAILURE_RECORD_FAILED'));
      }

      const terminal = durableStatus === 'dead';
      this.#emitFailure(job, normalized.code, terminal);
      this.#markProcessorFailure(parsed.data.id, attempt);
      if (terminal) {
        throw new UnrecoverableError(safeFailureMessage(normalized.code));
      }
      throw new Error(safeFailureMessage(normalized.code));
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      workerSignal?.removeEventListener('abort', abortFromWorker);
    }
  }

  #emitFailure(
    job: IncomingQueueJob,
    errorCode: QueueFailureCode,
    terminal: boolean,
    includeValidatedReference = true,
    observedAttempt?: number,
  ): void {
    const attempt = observedAttempt ?? boundedAttempt(job.attemptsMade + 1);
    this.#emit({
      event: terminal ? 'queue.job.dead' : 'queue.job.failed',
      queueClass: this.#queueClass,
      ...(includeValidatedReference && typeof job.name === 'string'
        ? { jobType: safeMachineValue(job.name) }
        : {}),
      ...(includeValidatedReference && typeof job.id === 'string'
        ? { jobId: safeMachineValue(job.id) }
        : {}),
      attempt,
      errorCode,
    });
  }

  #emit(event: SafeQueueEvent): void {
    if (this.#onEvent === undefined) return;
    try {
      this.#onEvent(Object.freeze(event));
    } catch {
      // Observability must never alter queue processing semantics.
    }
  }

  async #recordExternalTerminalFailure(job: IncomingQueueJob | undefined): Promise<void> {
    if (job === undefined) return;
    const parsed = OutboxReferenceJobSchema.safeParse({
      id: job.id,
      type: job.name,
      payload: job.data,
    });
    if (!parsed.success) return;
    const maxAttempts = validJobAttemptBudget(job.maxAttempts);
    if (maxAttempts === undefined) return;
    const attempt = Math.min(boundedAttempt(job.attemptsMade), maxAttempts);
    const marker = this.#takeProcessorFailureMarker(parsed.data.id, attempt);
    if (marker?.unrecordedFailure === undefined && marker !== undefined) return;
    if (marker?.unrecordedFailure !== undefined && attempt < maxAttempts) return;
    const failure = marker?.unrecordedFailure ?? {
      kind: 'permanent' as const,
      errorCode: 'QUEUE_WORKER_STALLED' as const,
    };
    try {
      const durable = await this.#failureRecorder.recordFailure({
        householdId: parsed.data.payload.householdId,
        outboxEventId: parsed.data.payload.outboxEventId,
        consumerName: this.#consumerName,
        queueName: this.#queueClass,
        eventName: parsed.data.type,
        attempt,
        maxAttempts,
        kind: failure.kind,
        errorCode: failure.errorCode,
      });
      assertDurableFailureReference(
        durable,
        parsed.data.payload.householdId,
        parsed.data.payload.outboxEventId,
        this.#consumerName,
      );
      if (durable.status === 'consumed') {
        this.#emit({
          event: 'queue.job.duplicate',
          queueClass: this.#queueClass,
          jobType: parsed.data.type,
          jobId: parsed.data.id,
          attempt,
        });
        return;
      }
      if (durable.status !== 'dead') throw new Error('invalid durable terminal state');
      this.#emitFailure(job, failure.errorCode, true, true, attempt);
    } catch {
      this.#emitFailure(job, 'QUEUE_FAILURE_RECORD_FAILED', false, true, attempt);
    }
  }

  #markProcessorFailure(
    jobId: string,
    attempt: number,
    unrecordedFailure?: ProcessorFailureMarker['unrecordedFailure'],
  ): void {
    const key = `${jobId}:${attempt}`;
    const prior = this.#processorFailureMarkers.get(key);
    if (prior !== undefined) clearTimeout(prior.timer);
    const expiry = setTimeout(
      () => this.#processorFailureMarkers.delete(key),
      PROCESSOR_FAILURE_MARKER_TTL_MS,
    );
    expiry.unref();
    this.#processorFailureMarkers.set(key, {
      timer: expiry,
      ...(unrecordedFailure === undefined ? {} : { unrecordedFailure }),
    });
  }

  #takeProcessorFailureMarker(jobId: string, attempt: number): ProcessorFailureMarker | undefined {
    const key = `${jobId}:${attempt}`;
    const marker = this.#processorFailureMarkers.get(key);
    if (marker === undefined) return undefined;
    clearTimeout(marker.timer);
    this.#processorFailureMarkers.delete(key);
    return marker;
  }

  async #closeWithinDeadline(): Promise<void> {
    this.#closed = true;
    const deadline = Date.now() + this.#shutdownTimeoutMs;
    let clean = await settlesBeforeDeadline(() => this.#client.pause(true), deadline);

    // Pausing with doNotWaitActive prevents new jobs from being fetched. Abort
    // every processor already admitted so its handler gets the same signal used
    // by timeout and transactional rollback checks.
    for (const controller of this.#handlerControllers) controller.abort();
    try {
      this.#client.cancelAllJobs('queue-worker-shutdown');
    } catch {
      clean = false;
    }

    const bullClosed = await settlesBeforeDeadline(() => this.#client.close(false), deadline);
    clean = clean && bullClosed;

    // A timeout may already have released the BullMQ processor while the
    // application handler continues unwinding. Those detached handlers remain
    // tracked until their actual promise settles.
    const handlersSettled = await settlesBeforeDeadline(
      () => Promise.all([...this.#inFlightHandlers]),
      deadline,
    );
    clean = clean && handlersSettled;

    if (!clean) throw new QueueAdapterLifecycleError('QUEUE_CLOSE_FAILED');
    for (const marker of this.#processorFailureMarkers.values()) clearTimeout(marker.timer);
    this.#processorFailureMarkers.clear();
  }
}

function normalizeHandlerError(error: unknown): QueueHandlerError {
  if (error instanceof QueueHandlerError) return error;
  return new RetryableQueueHandlerError('QUEUE_HANDLER_EXCEPTION');
}

function assertDurableFailureReference(
  durable: Readonly<{
    householdId: string;
    outboxEventId: string;
    consumerName: string;
  }>,
  householdId: string,
  outboxEventId: string,
  consumerName: string,
): void {
  if (
    durable.householdId !== householdId ||
    durable.outboxEventId !== outboxEventId ||
    durable.consumerName !== consumerName
  ) {
    throw new Error('invalid durable failure reference');
  }
}

function safeMachineValue(value: string): string {
  return /^[A-Za-z0-9._-]{1,128}$/u.test(value) ? value : 'invalid';
}

function boundedAttempt(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) return 1;
  return Math.min(value, 30);
}

function validJobAttemptBudget(value: unknown): number | undefined {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 25) {
    return undefined;
  }
  return value as number;
}

function boundedShutdownTimeout(value: number | undefined): number {
  const candidate = value ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  if (
    !Number.isSafeInteger(candidate) ||
    candidate < MIN_SHUTDOWN_TIMEOUT_MS ||
    candidate > MAX_SHUTDOWN_TIMEOUT_MS
  ) {
    throw new QueueAdapterConfigurationError();
  }
  return candidate;
}

async function settlesBeforeDeadline(
  operation: () => Promise<unknown>,
  deadline: number,
): Promise<boolean> {
  let observed: Promise<boolean>;
  try {
    observed = operation().then(
      () => true,
      () => false,
    );
  } catch {
    return false;
  }

  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    void observed;
    return false;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), remainingMs);
  });
  try {
    return await Promise.race([observed, expired]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
