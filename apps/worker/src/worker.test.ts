import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LeasedJob } from '@parenting-assistant/db/background-jobs';
import { PermanentJobError, runWorker, runWorkerOnce, type JobHandler } from './worker.js';
import { startBackgroundWorker } from './start.js';

const job: LeasedJob = {
  id: 'id',
  kind: 'test',
  sourceId: 'source',
  targetId: 'target',
  sourceVersion: 1,
  householdId: 'household',
  memberId: 'member',
  status: 'running',
  attempt: 1,
  leaseToken: 'token',
  resultRef: null,
  operationId: null,
};

function fixture(mode: JobHandler['mode'] = 'local') {
  const shutdown = new AbortController();
  const queue = {
    recover: vi.fn(async () => 0),
    claim: vi.fn(async (): Promise<LeasedJob | null> => job),
    renew: vi.fn(async () => true),
    intent: vi.fn(async (): Promise<string | null> => 'operation'),
    finish: vi.fn(async () => true),
    fail: vi.fn(async () => true),
  };
  const execute = vi.fn<JobHandler['execute']>(async () => 'result');
  const handlers = new Map([['test', { mode, execute }]]);
  return {
    options: {
      queue,
      handlers,
      signal: shutdown.signal,
      leaseMs: 30,
      timeoutMs: 100,
      shutdownGraceMs: 5,
    },
    queue,
    execute,
    shutdown,
  };
}

describe('background worker', () => {
  afterEach(() => vi.useRealTimers());
  it('only recovers and claims registered types, then publishes a local result', async () => {
    const { options, queue, execute } = fixture();
    await expect(runWorkerOnce(options)).resolves.toBe(true);
    expect(queue.recover).toHaveBeenCalledWith(['test']);
    expect(queue.claim).toHaveBeenCalledWith(['test'], 30, 100);
    expect(queue.intent).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledOnce();
    expect(queue.finish).toHaveBeenCalledWith(job, 'result');
  });
  it('leaves completion to the atomic domain transaction', async () => {
    const { options, queue, execute } = fixture('transactional');
    await runWorkerOnce(options);
    expect(execute).toHaveBeenCalledOnce();
    expect(queue.renew).toHaveBeenCalled();
    expect(queue.intent).not.toHaveBeenCalled();
    expect(queue.finish).not.toHaveBeenCalled();
  });
  it('persists external intent before each first dispatch and fails without publishing a missing receipt', async () => {
    const { options, queue, execute } = fixture('external');
    execute.mockImplementation(async ({ operationId }) => {
      expect(queue.intent).toHaveBeenCalledWith(job);
      expect(operationId).toBe('operation');
      throw new Error('receipt missing');
    });
    await runWorkerOnce(options);
    expect(execute).toHaveBeenCalledOnce();
    expect(queue.fail).toHaveBeenCalledWith(job, true);
    expect(queue.finish).not.toHaveBeenCalled();
  });
  it('records the external intent and leaves settlement to the private sender', async () => {
    const { options, queue, execute } = fixture('external-transactional');
    await runWorkerOnce(options);
    expect(queue.intent).toHaveBeenCalledWith(job);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ operationId: 'operation' }));
    expect(queue.finish).not.toHaveBeenCalled();
  });
  it('never invokes a handler if the database refuses the external intent', async () => {
    const { options, queue, execute } = fixture('external');
    queue.intent.mockResolvedValue(null);
    await runWorkerOnce(options);
    expect(execute).not.toHaveBeenCalled();
    expect(queue.finish).not.toHaveBeenCalled();
  });
  it('rechecks source authority after claiming and before local processing', async () => {
    const { options, queue, execute } = fixture();
    queue.renew.mockResolvedValue(false);
    await runWorkerOnce(options);
    expect(queue.renew).toHaveBeenCalledWith(job, options.leaseMs);
    expect(execute).not.toHaveBeenCalled();
    expect(queue.finish).not.toHaveBeenCalled();
  });
  it('classifies permanent errors separately from recoverable failures', async () => {
    const { options, queue, execute } = fixture();
    execute.mockRejectedValue(new PermanentJobError());
    await runWorkerOnce(options);
    expect(queue.fail).toHaveBeenCalledWith(job, false);
  });
  it('aborts a stalled attempt even when the DB cannot answer the heartbeat and ignores a late result', async () => {
    vi.useFakeTimers();
    const { options, queue, execute } = fixture();
    let complete: ((ref: string) => void) | undefined;
    execute.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          complete = resolve;
        }),
    );
    queue.renew.mockResolvedValueOnce(true).mockImplementation(() => new Promise(() => {}));
    const result = runWorkerOnce(options);
    await vi.advanceTimersByTimeAsync(31);
    await expect(result).resolves.toBe(true);
    expect(execute.mock.calls[0]?.[0].signal.aborted).toBe(true);
    complete?.('obsolete');
    expect(queue.finish).not.toHaveBeenCalled();
  });
  it('renews a slow handler but stops at the absolute deadline', async () => {
    vi.useFakeTimers();
    const { options, queue, execute } = fixture();
    execute.mockImplementation(() => new Promise(() => {}));
    const result = runWorkerOnce(options);
    await vi.advanceTimersByTimeAsync(101);
    await result;
    expect(queue.renew.mock.calls.length).toBeGreaterThan(2);
    expect(queue.finish).not.toHaveBeenCalled();
    expect(queue.fail).toHaveBeenCalledWith(job, true);
  });
  it('stops claiming immediately on shutdown, allows a bounded drain, then fences ignored signals', async () => {
    vi.useFakeTimers();
    const { options, queue, execute, shutdown } = fixture();
    execute.mockImplementation(() => new Promise(() => {}));
    const running = runWorker(options);
    await vi.advanceTimersByTimeAsync(1);
    shutdown.abort();
    expect(execute.mock.calls[0]?.[0].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(6);
    await running;
    expect(queue.claim).toHaveBeenCalledOnce();
    expect(queue.finish).not.toHaveBeenCalled();
  });
  it('does not dispatch if shutdown arrives after persisting intent', async () => {
    const { options, queue, execute, shutdown } = fixture('external');
    queue.intent.mockImplementation(async () => {
      shutdown.abort();
      return 'operation';
    });
    await runWorkerOnce(options);
    expect(execute).not.toHaveBeenCalled();
    expect(queue.fail).toHaveBeenCalledWith(job, true);
  });
  it('requires an explicit deployment grant and never connects without enabled handlers', async () => {
    const {
      options: { handlers, signal },
    } = fixture();
    await expect(startBackgroundWorker({ env: {}, handlers, signal })).resolves.toBe('disabled');
    const env = { PA_WORKER_ENABLED: 'true' };
    await expect(startBackgroundWorker({ env, handlers: new Map(), signal })).resolves.toBe(
      'no_handlers',
    );
    await expect(startBackgroundWorker({ env, handlers, signal })).rejects.toThrow(
      'WORKER_AUTHORIZATION_MISSING',
    );
  });
});
