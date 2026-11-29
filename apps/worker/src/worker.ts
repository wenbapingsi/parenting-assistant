import { setTimeout as delay } from 'node:timers/promises';
import type { LeasedJob, PgBackgroundJobQueue } from '@parenting-assistant/db/background-jobs';

type Queue = Pick<
  PgBackgroundJobQueue,
  'recover' | 'claim' | 'renew' | 'intent' | 'finish' | 'fail'
>;

export interface JobHandler {
  mode: 'local' | 'external' | 'transactional' | 'external-transactional';
  // Local handlers compute a result reference. External handlers send once, with SDK retries disabled.
  // Transactional handlers settle their own attempt. All senders must observe signal before external I/O.
  execute(context: {
    job: LeasedJob;
    signal: AbortSignal;
    operationId: string | null;
  }): Promise<string>;
}
export class PermanentJobError extends Error {}

export interface WorkerOptions {
  queue: Queue;
  handlers: ReadonlyMap<string, JobHandler>;
  signal: AbortSignal;
  leaseMs?: number;
  timeoutMs?: number;
  shutdownGraceMs?: number;
  pollMs?: number;
}

function duration(value: number, max: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new Error('WORKER_DURATION_INVALID');
  return value;
}

async function interruptible<T>(signal: AbortSignal, work: () => Promise<T>) {
  signal.throwIfAborted();
  let stop!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    stop = () => reject(new Error('WORKER_ATTEMPT_INTERRUPTED'));
  });
  signal.addEventListener('abort', stop, { once: true });
  try {
    // Attach both outcomes before invoking user code, including handlers that throw synchronously.
    return await Promise.race([
      interrupted,
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return work();
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

async function processAttempt(
  options: WorkerOptions,
  leased: LeasedJob,
  handler: JobHandler,
  startedAt: number,
  leaseMs: number,
  timeoutMs: number,
  shutdownGraceMs: number,
) {
  const { queue, signal: shutdown } = options;
  const attempt = new AbortController();
  const signal = attempt.signal;
  const absoluteDeadline = startedAt + timeoutMs;
  let leaseDeadline = startedAt + leaseMs;
  const expire = () => attempt.abort();
  let leaseWatchdog = setTimeout(expire, Math.max(0, leaseDeadline - performance.now()));
  const timeout = setTimeout(expire, Math.max(0, absoluteDeadline - performance.now()));
  let shutdownTimer: NodeJS.Timeout | undefined;
  const drain = () => {
    shutdownTimer = setTimeout(expire, shutdownGraceMs);
  };
  shutdown.addEventListener('abort', drain, { once: true });
  // The lease uses database time. Start the local guard before the corresponding round trip.
  const checkLease = () => {
    if (performance.now() >= Math.min(leaseDeadline, absoluteDeadline)) expire();
    signal.throwIfAborted();
  };
  let renewing = false;
  async function renew() {
    if (renewing || signal.aborted) return;
    renewing = true;
    try {
      checkLease();
      const sentAt = performance.now();
      if (!(await queue.renew(leased, leaseMs))) {
        expire();
        return;
      }
      checkLease();
      leaseDeadline = sentAt + leaseMs;
      clearTimeout(leaseWatchdog);
      leaseWatchdog = setTimeout(expire, Math.max(0, leaseDeadline - performance.now()));
    } catch {
      expire();
    } finally {
      renewing = false;
    }
  }
  const heartbeat = setInterval(
    () => {
      void renew();
    },
    Math.max(1, Math.floor(leaseMs / 3)),
  );
  try {
    let resultRef: string;
    try {
      checkLease();
      shutdown.throwIfAborted();
      let operationId: string | null = null;
      if (handler.mode === 'local' || handler.mode === 'transactional') {
        // A claim contains only references. Recheck current source authority before local processing.
        if (!(await queue.renew(leased, leaseMs))) return;
      } else if (handler.mode === 'external' || handler.mode === 'external-transactional') {
        operationId = await queue.intent(leased);
        if (!operationId) return;
      } else {
        throw new PermanentJobError('WORKER_HANDLER_MODE_INVALID');
      }
      resultRef = await interruptible(signal, () => {
        checkLease();
        shutdown.throwIfAborted();
        return handler.execute({ job: leased, signal, operationId });
      });
      checkLease();
    } catch (error) {
      // PostgreSQL fences stale attempts and quarantines every already-committed external intent.
      await queue.fail(leased, !(error instanceof PermanentJobError));
      return;
    }
    // Transactional handlers commit the domain result and lease acknowledgement together.
    if (handler.mode === 'local' || handler.mode === 'external')
      await queue.finish(leased, resultRef);
  } finally {
    expire();
    clearInterval(heartbeat);
    clearTimeout(timeout);
    clearTimeout(leaseWatchdog);
    clearTimeout(shutdownTimer);
    shutdown.removeEventListener('abort', drain);
  }
}

export async function runWorkerOnce(options: WorkerOptions): Promise<boolean> {
  const { queue, handlers, signal } = options;
  const kinds = [...handlers.keys()];
  if (!kinds.length || signal.aborted) return false;
  const leaseMs = duration(options.leaseMs ?? 15000, 300000);
  const timeoutMs = duration(options.timeoutMs ?? 60000, 3600000);
  if (timeoutMs < leaseMs) throw new Error('WORKER_DURATION_INVALID');
  const shutdownGraceMs = duration(options.shutdownGraceMs ?? 3000, 30000);
  await queue.recover(kinds);
  if (signal.aborted) return false;
  const startedAt = performance.now();
  const leased = await queue.claim(kinds, leaseMs, timeoutMs);
  if (!leased) return false;
  const handler = handlers.get(leased.kind);
  if (!handler) throw new Error('WORKER_HANDLER_UNREGISTERED');
  await processAttempt(options, leased, handler, startedAt, leaseMs, timeoutMs, shutdownGraceMs);
  return true;
}

export async function runWorker(options: WorkerOptions): Promise<void> {
  const pollMs = duration(options.pollMs ?? 1000, 60000);
  while (options.handlers.size && !options.signal.aborted) {
    const worked = await runWorkerOnce(options);
    if (!worked && !options.signal.aborted) {
      try {
        await delay(pollMs, undefined, { signal: options.signal });
      } catch (error) {
        if (!options.signal.aborted) throw error;
      }
    }
  }
}
