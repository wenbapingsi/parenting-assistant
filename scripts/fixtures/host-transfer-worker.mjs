// Spawned only by the private PG17 transfer rehearsal after its supervisor verifies the cutoff.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout, clearTimeout } from 'node:timers';
import { startBackgroundWorker } from '../../apps/worker/dist/start.js';

const [expectedDatabase, expectedSchema, expectedRole, ...jobs] = process.argv.slice(2);
const pending = new Set(jobs);
const accepted = [];
const stop = new globalThis.AbortController();
const timer = setTimeout(() => stop.abort(), 8000);
try {
  const outcome = await startBackgroundWorker({
    env: process.env,
    signal: stop.signal,
    authorizeConsumption: async ({ database, schema, role }) =>
      database === expectedDatabase && schema === expectedSchema && role === expectedRole,
    handlers: new Map([
      [
        'synthetic_document',
        {
          mode: 'external',
          execute: async ({ job, operationId, signal }) => {
            signal.throwIfAborted();
            assert.ok(operationId && pending.delete(job.id));
            accepted.push(job.id);
            if (!pending.size) stop.abort();
            return randomUUID();
          },
        },
      ],
    ]),
  });
  assert.equal(outcome, 'stopped');
  assert.equal(pending.size, 0);
  process.stdout.write(JSON.stringify(accepted));
} finally {
  clearTimeout(timer);
}
