import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';

import {
  MembershipRepository,
  MissingHouseholdScopeError,
  requireHouseholdScope,
  withTransaction,
  createPool,
} from './index.js';

describe('database scope and optimistic writes', () => {
  it('rejects a query without household scope', () => {
    expect(() => requireHouseholdScope('')).toThrow(MissingHouseholdScopeError);
    expect(() => requireHouseholdScope(undefined)).toThrow('explicit household scope');
  });

  it('always includes household, member, status, and version in revocation', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    const repository = new MembershipRepository({ query });

    await expect(repository.revoke('hh_12345678', 'usr_12345678', 3)).resolves.toBe(true);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain('household_id = $1');
    expect(query.mock.calls[0]?.[0]).toContain('user_id = $2');
    expect(query.mock.calls[0]?.[0]).toContain("status = 'active'");
    expect(query.mock.calls[0]?.[0]).toContain('version = $3');
    expect(query.mock.calls[0]?.[1]).toEqual(['hh_12345678', 'usr_12345678', 3]);
  });
});

describe('database transaction connection hygiene', () => {
  it('bounds statements and idle transactions below the conversation queue lease', async () => {
    const pool = createPool('postgresql://synthetic:synthetic@localhost:5432/synthetic');

    expect(pool.options.statement_timeout).toBe(30_000);
    expect(pool.options.query_timeout).toBe(35_000);
    expect(pool.options.idle_in_transaction_session_timeout).toBe(45_000);
    await pool.end();
  });

  it('destroys a client and preserves both failures when rollback fails', async () => {
    const operationError = new Error('operation failed');
    const rollbackError = new Error('rollback failed');
    const release = vi.fn();
    const query = vi.fn(async (sql: string) => {
      if (sql === 'ROLLBACK') throw rollbackError;
      return { rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    const failure = await withTransaction(pool, async () => {
      throw operationError;
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([operationError, rollbackError]);
    expect(release).toHaveBeenCalledWith(rollbackError);
  });

  it('destroys a client whose BEGIN fails without attempting rollback', async () => {
    const beginError = new Error('begin failed');
    const release = vi.fn();
    const query = vi.fn().mockRejectedValue(beginError);
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    await expect(withTransaction(pool, async () => undefined)).rejects.toBe(beginError);
    expect(query).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(beginError);
  });
});
