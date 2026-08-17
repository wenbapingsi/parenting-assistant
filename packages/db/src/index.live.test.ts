import { randomInt } from 'node:crypto';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import { createPool, withTransaction } from './index.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;

describe.skipIf(liveDatabaseUrl === undefined)('cancellable PostgreSQL transactions', () => {
  it('disconnects an active query and releases its transaction-scoped lock', async () => {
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
          if (backendPid === undefined) throw new Error('PostgreSQL did not return a backend pid');
          await database.query('SELECT pg_advisory_xact_lock($1)', [advisoryKey]);
          markSleepRequested?.();
          await database.query('SELECT pg_sleep(30)');
        },
        controller.signal,
      );
      // Keep a rejection handler attached if an earlier PostgreSQL assertion
      // fails before this test reaches the explicit cancellation assertion.
      void transaction.catch(() => undefined);

      await sleepRequested;
      await eventually(async () => {
        if (backendPid === undefined) return false;
        const result = await observer.query<{ active: boolean }>(
          `SELECT EXISTS (
             SELECT 1
             FROM pg_stat_activity
             WHERE pid = $1 AND state = 'active' AND query LIKE '%pg_sleep(30)%'
           ) AS active`,
          [backendPid],
        );
        return result.rows[0]?.active === true;
      });

      const rejection = expect(transaction).rejects.toBe(abortReason);
      controller.abort(abortReason);
      await rejection;

      await eventually(async () => {
        if (backendPid === undefined) return false;
        const result = await observer.query<{ connected: boolean }>(
          'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = $1) AS connected',
          [backendPid],
        );
        return result.rows[0]?.connected === false;
      });
      const lock = await observer.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS acquired',
        [advisoryKey],
      );
      expect(lock.rows[0]?.acquired).toBe(true);
      await observer.query('SELECT pg_advisory_unlock($1)', [advisoryKey]);

      expect(pool.totalCount).toBe(0);
      const replacement = await pool.query<{ pid: number }>(
        'SELECT pg_backend_pid()::integer AS pid',
      );
      expect(replacement.rows[0]?.pid).toBeGreaterThan(0);
    } finally {
      controller.abort(abortReason);
      await observer.end();
      await pool.end();
    }
  }, 15_000);
});

async function eventually(predicate: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error('PostgreSQL state did not converge in time');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
