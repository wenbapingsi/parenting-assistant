import { randomInt } from 'node:crypto';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import { createPool, withTransaction } from './index.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;
const ACTIVE_QUERY_SECONDS = 30;
// PoolClient.release(error) destroys the client socket immediately, but
// PostgreSQL is allowed to notice that disconnect only when the running
// statement next checks or writes to the socket. Cover the full synthetic
// statement duration without weakening the required backend/lock assertions.
const SERVER_DISCONNECT_TIMEOUT_MS = (ACTIVE_QUERY_SECONDS + 5) * 1_000;

describe.skipIf(liveDatabaseUrl === undefined)('cancellable PostgreSQL transactions', () => {
  it(
    'disconnects an active query and releases its transaction-scoped lock',
    async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }

      const pool = createPool(liveDatabaseUrl);
      const observer = new Client({ connectionString: liveDatabaseUrl });
      const controller = new AbortController();
      const abortReason = new Error('synthetic live cancellation');
      const advisoryKey = randomInt(1, 2_147_483_647);
      let backendPid: number | undefined;
      let markSleepRequested: (() => void) | undefined;
      const sleepRequested = new Promise<void>((resolve) => {
        markSleepRequested = resolve;
      });

      await observer.connect();
      try {
        const transaction = withTransaction(
          pool,
          async (database) => {
            const pidResult = await database.query<{ pid: number }>(
              'SELECT pg_backend_pid()::integer AS pid',
            );
            backendPid = pidResult.rows[0]?.pid;
            if (backendPid === undefined)
              throw new Error('PostgreSQL did not return a backend pid');
            await database.query('SELECT pg_advisory_xact_lock($1)', [advisoryKey]);
            markSleepRequested?.();
            await database.query('SELECT pg_sleep($1)', [ACTIVE_QUERY_SECONDS]);
          },
          controller.signal,
        );
        // Keep a rejection handler attached if an earlier PostgreSQL assertion
        // fails before this test reaches the explicit cancellation assertion.
        void transaction.catch(() => undefined);

        await sleepRequested;
        await eventually(
          async () => {
            if (backendPid === undefined) return false;
            const result = await observer.query<{ active: boolean }>(
              `SELECT EXISTS (
             SELECT 1
             FROM pg_stat_activity
             WHERE pid = $1 AND state = 'active' AND query LIKE 'SELECT pg_sleep($1)%'
           ) AS active`,
              [backendPid],
            );
            return result.rows[0]?.active === true;
          },
          5_000,
          'PostgreSQL did not expose the synthetic query as active',
        );

        const rejection = expect(transaction).rejects.toBe(abortReason);
        controller.abort(abortReason);
        await rejection;
        // The application-visible cancellation does not return until the bad
        // client has been removed from the pool. Server-side visibility may
        // lag, but the client must never be available for reuse during it.
        expect(pool.totalCount).toBe(0);

        await eventually(
          async () => {
            if (backendPid === undefined) return false;
            const result = await observer.query<{ connected: boolean }>(
              'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = $1) AS connected',
              [backendPid],
            );
            return result.rows[0]?.connected === false;
          },
          SERVER_DISCONNECT_TIMEOUT_MS,
          'PostgreSQL backend remained connected after the aborted pool client was destroyed',
        );
        const lock = await observer.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock($1) AS acquired',
          [advisoryKey],
        );
        expect(lock.rows[0]?.acquired).toBe(true);
        await observer.query('SELECT pg_advisory_unlock($1)', [advisoryKey]);

        const replacement = await pool.query<{ pid: number }>(
          'SELECT pg_backend_pid()::integer AS pid',
        );
        expect(replacement.rows[0]?.pid).toBeGreaterThan(0);
      } finally {
        controller.abort(abortReason);
        await observer.end();
        await pool.end();
      }
    },
    SERVER_DISCONNECT_TIMEOUT_MS + 10_000,
  );
});

async function eventually(
  predicate: () => Promise<boolean>,
  timeoutMs: number,
  failureMessage: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error(failureMessage);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
