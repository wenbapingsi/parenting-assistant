import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  DatabaseTransactionCapabilityClosedError,
  PgTransactionPort,
  type Queryable,
} from './index.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;

describe.skipIf(liveDatabaseUrl === undefined)('household transaction PostgreSQL scope', () => {
  it('clears transaction-local scope after commit and rollback on a reused connection', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }

    const pool = new Pool({ connectionString: liveDatabaseUrl, max: 1 });
    const transactions = new PgTransactionPort(pool);
    const firstHousehold = '00000000-0000-7000-8000-000000000001';
    const secondHousehold = '00000000-0000-7000-8000-000000000002';
    try {
      let escaped: Queryable | undefined;
      const first = await transactions.withHouseholdTransaction(
        firstHousehold,
        async (database) => {
          escaped = database;
          return await readBackendScope(database);
        },
      );
      expect(first.scope).toBe(firstHousehold);
      const escapedQueryable = escaped;
      if (escapedQueryable === undefined) throw new Error('Scoped queryable was not captured');

      await expect(
        escapedQueryable.query('SELECT current_setting($1, true)', ['app.household_id']),
      ).rejects.toBeInstanceOf(DatabaseTransactionCapabilityClosedError);

      const afterCommit = await readBackendScope(pool);
      expect(afterCommit).toEqual({ pid: first.pid, scope: null });

      let rollbackPid: number | undefined;
      await expect(
        transactions.withHouseholdTransaction(secondHousehold, async (database) => {
          const observed = await readBackendScope(database);
          rollbackPid = observed.pid;
          expect(observed).toEqual({ pid: first.pid, scope: secondHousehold });
          await expect(
            escapedQueryable.query('SELECT current_setting($1, true)', ['app.household_id']),
          ).rejects.toBeInstanceOf(DatabaseTransactionCapabilityClosedError);
          throw new Error('synthetic scoped rollback');
        }),
      ).rejects.toThrow('synthetic scoped rollback');

      const afterRollback = await readBackendScope(pool);
      expect(rollbackPid).toBe(first.pid);
      expect(afterRollback).toEqual({ pid: first.pid, scope: null });
    } finally {
      await pool.end();
    }
  });

  it('does not leak household or member principal scope across a reused connection', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }

    const pool = new Pool({ connectionString: liveDatabaseUrl, max: 1 });
    const transactions = new PgTransactionPort(pool);
    const firstPrincipal = {
      householdId: '00000000-0000-7000-8000-000000000001',
      memberId: '00000000-0000-7000-8000-000000000011',
    } as const;
    const secondPrincipal = {
      householdId: '00000000-0000-7000-8000-000000000002',
      memberId: '00000000-0000-7000-8000-000000000012',
    } as const;
    try {
      let escaped: Queryable | undefined;
      const first = await transactions.withPrincipalTransaction(
        firstPrincipal,
        async (database) => {
          escaped = database;
          return await readBackendPrincipalScope(database);
        },
      );
      expect(Number.isInteger(first.pid)).toBe(true);
      expect(first).toEqual({
        pid: first.pid,
        householdScope: firstPrincipal.householdId,
        memberScope: firstPrincipal.memberId,
      });
      const escapedQueryable = escaped;
      if (escapedQueryable === undefined) throw new Error('Principal queryable was not captured');
      await expect(
        escapedQueryable.query('SELECT current_setting($1, true)', ['app.member_id']),
      ).rejects.toBeInstanceOf(DatabaseTransactionCapabilityClosedError);

      const afterCommit = await readBackendPrincipalScope(pool);
      expect(afterCommit).toEqual({
        pid: first.pid,
        householdScope: null,
        memberScope: null,
      });

      await expect(
        transactions.withPrincipalTransaction(secondPrincipal, async (database) => {
          expect(await readBackendPrincipalScope(database)).toEqual({
            pid: first.pid,
            householdScope: secondPrincipal.householdId,
            memberScope: secondPrincipal.memberId,
          });
          throw new Error('synthetic principal rollback');
        }),
      ).rejects.toThrow('synthetic principal rollback');

      const afterRollback = await readBackendPrincipalScope(pool);
      expect(afterRollback).toEqual({
        pid: first.pid,
        householdScope: null,
        memberScope: null,
      });
    } finally {
      await pool.end();
    }
  });
});

type ScopeQueryable = Readonly<{
  query<Row extends Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<Readonly<{ rows: Row[] }>>;
}>;

async function readBackendScope(database: ScopeQueryable): Promise<{
  pid: number;
  scope: string | null;
}> {
  const result = await database.query<{ pid: number; scope: string | null }>(
    `SELECT pg_backend_pid()::integer AS pid,
            NULLIF(current_setting('app.household_id', true), '') AS scope`,
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error('PostgreSQL did not return transaction scope');
  return row;
}

async function readBackendPrincipalScope(database: ScopeQueryable): Promise<{
  pid: number;
  householdScope: string | null;
  memberScope: string | null;
}> {
  const result = await database.query<{
    pid: number;
    householdScope: string | null;
    memberScope: string | null;
  }>(
    `SELECT pg_backend_pid()::integer AS pid,
            NULLIF(current_setting('app.household_id', true), '') AS "householdScope",
            NULLIF(current_setting('app.member_id', true), '') AS "memberScope"`,
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error('PostgreSQL did not return principal transaction scope');
  return row;
}
