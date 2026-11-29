import { createPool } from '@parenting-assistant/db';
import {
  PgBackgroundJobQueue,
  verifyWorkerLogin,
  type WorkerBinding,
  type PushClaimScope,
} from '@parenting-assistant/db/background-jobs';
import { runWorker, type JobHandler } from './worker.js';

export interface StartWorkerOptions {
  env: NodeJS.ProcessEnv;
  handlers: ReadonlyMap<string, JobHandler>;
  signal: AbortSignal;
  timeoutMs?: number;
  pushClaimScope?: PushClaimScope;
  // The launcher verifies the deployment (or the independently retained final transfer cutoff)
  // with its own privileges. Missing evidence keeps consumption closed.
  authorizeConsumption?: (binding: Readonly<WorkerBinding>) => Promise<boolean>;
}

export async function startBackgroundWorker({
  env,
  handlers,
  signal,
  authorizeConsumption,
  timeoutMs,
  pushClaimScope,
}: StartWorkerOptions) {
  if (env['PA_WORKER_ENABLED'] !== 'true' || signal.aborted) return 'disabled';
  if (!handlers.size) return 'no_handlers';
  if (!authorizeConsumption) throw new Error('WORKER_AUTHORIZATION_MISSING');
  const database = env['PA_WORKER_DATABASE'];
  const schema = env['PA_WORKER_SCHEMA'];
  const role = env['PA_WORKER_ROLE'];
  const url = env['PA_WORKER_DATABASE_URL'];
  if (!database || !schema || !role || !url) throw new Error('WORKER_BINDING_MISSING');
  const pool = createPool(url);
  const stop = new AbortController();
  const disconnected = () => stop.abort();
  pool.on('error', disconnected);
  const workerSignal = AbortSignal.any([signal, stop.signal]);
  // A startup authorization belongs to this connection. A reconnect starts from verification.
  const client = await pool.connect().catch(async (error: unknown) => {
    await pool.end();
    throw error;
  });
  client.on('error', disconnected);
  try {
    const queue = new PgBackgroundJobQueue(client, schema, pushClaimScope);
    await client.query('SET search_path TO pg_catalog');
    const binding = { database, schema, role };
    if (!(await verifyWorkerLogin(client, binding))) throw new Error('WORKER_BINDING_MISMATCH');
    if (workerSignal.aborted) return 'stopped';
    if (!(await authorizeConsumption(binding))) throw new Error('WORKER_AUTHORIZATION_DENIED');
    await runWorker({
      queue,
      handlers,
      signal: workerSignal,
      ...(timeoutMs !== undefined && { timeoutMs }),
    });
    if (stop.signal.aborted) throw new Error('WORKER_CONNECTION_LOST');
    return 'stopped';
  } finally {
    client.release(true);
    await pool.end();
  }
}
