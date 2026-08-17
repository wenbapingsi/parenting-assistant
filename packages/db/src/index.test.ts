import { EventEmitter } from 'node:events';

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
    const query = vi.fn(async (sql: string) => {
      if (sql === 'ROLLBACK') throw rollbackError;
      return { rows: [], rowCount: null };
    });
    const events = new EventEmitter();
    const release = vi.fn((error?: Error | boolean) => {
      if (error !== undefined) events.emit('remove', client);
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = Object.assign(events, {
      connect: vi.fn().mockResolvedValue(client),
    }) as unknown as Pool;

    const failure = await withTransaction(pool, async () => {
      throw operationError;
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([operationError, rollbackError]);
    expect(release).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledWith(rollbackError);
  });

  it('bounds rollback cleanup before destroying an indeterminate client', async () => {
    vi.useFakeTimers();
    try {
      const operationError = new Error('operation failed before rollback timeout');
      let markRollbackStarted: (() => void) | undefined;
      const rollbackStarted = new Promise<void>((resolve) => {
        markRollbackStarted = resolve;
      });
      const query = vi.fn((sql: string) => {
        if (sql === 'ROLLBACK') {
          markRollbackStarted?.();
          return new Promise(() => undefined);
        }
        return Promise.resolve({ rows: [], rowCount: null });
      });
      const events = new EventEmitter();
      const release = vi.fn((error?: Error | boolean) => {
        if (error !== undefined) events.emit('remove', client);
      });
      const client = { query, release } as unknown as PoolClient;
      const pool = Object.assign(events, {
        connect: vi.fn().mockResolvedValue(client),
      }) as unknown as Pool;

      const failurePromise = withTransaction(pool, async () => {
        throw operationError;
      }).catch((error: unknown) => error);
      await rollbackStarted;
      await vi.advanceTimersByTimeAsync(5_000);
      const failure = await failurePromise;

      expect(failure).toBeInstanceOf(AggregateError);
      const errors = (failure as AggregateError).errors;
      expect(errors[0]).toBe(operationError);
      expect(errors[1]).toEqual(new Error('Database transaction rollback timed out'));
      expect(release).toHaveBeenCalledOnce();
      expect(release).toHaveBeenCalledWith(errors[1]);
    } finally {
      vi.useRealTimers();
    }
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

  it('rejects a pre-aborted transaction without acquiring a client', async () => {
    const abortReason = new Error('caller cancelled before acquisition');
    const controller = new AbortController();
    controller.abort(abortReason);
    const connect = vi.fn();
    const operation = vi.fn();
    const pool = { connect } as unknown as Pool;

    await expect(withTransaction(pool, operation, controller.signal)).rejects.toBe(abortReason);
    expect(connect).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
  });

  it('destroys a client that arrives after acquisition was cancelled', async () => {
    const abortReason = new Error('caller cancelled client acquisition');
    const controller = new AbortController();
    let provideClient: ((client: PoolClient) => void) | undefined;
    const connecting = new Promise<PoolClient>((resolve) => {
      provideClient = resolve;
    });
    const release = vi.fn();
    const client = { release } as unknown as PoolClient;
    const operation = vi.fn();
    const pool = { connect: vi.fn(() => connecting) } as unknown as Pool;
    const transaction = withTransaction(pool, operation, controller.signal);

    const rejection = expect(transaction).rejects.toBe(abortReason);
    controller.abort(abortReason);
    await rejection;
    provideClient?.(client);
    await connecting;
    await Promise.resolve();

    expect(operation).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(release.mock.calls[0]?.[0]).toEqual(
      new Error('Database transaction connection was aborted'),
    );
  });

  it('checks cancellation before each business query and rolls back before commit', async () => {
    const abortReason = new Error('caller cancelled between queries');
    const controller = new AbortController();
    const release = vi.fn();
    const query = vi.fn(async (sql: string) => {
      void sql;
      return { rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    const failure = await withTransaction(
      pool,
      async (transaction) => {
        controller.abort(abortReason);
        await expect(transaction.query('SELECT sensitive_business_write()')).rejects.toBe(
          abortReason,
        );
      },
      controller.signal,
    ).catch((error: unknown) => error);

    expect(failure).toBe(abortReason);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('destroys and poisons the pooled client when an active query is aborted', async () => {
    const abortReason = new Error('caller cancelled active query');
    const controller = new AbortController();
    let markQueryStarted: (() => void) | undefined;
    const queryStarted = new Promise<void>((resolve) => {
      markQueryStarted = resolve;
    });
    const query = vi.fn((sql: string) => {
      if (sql === 'SELECT pg_sleep(30)') {
        markQueryStarted?.();
        return new Promise(() => undefined);
      }
      return Promise.resolve({ rows: [], rowCount: null });
    });
    const events = new EventEmitter();
    const release = vi.fn((error?: Error | boolean) => {
      if (error !== undefined) events.emit('remove', client);
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = Object.assign(events, {
      connect: vi.fn().mockResolvedValue(client),
    }) as unknown as Pool;
    const transaction = withTransaction(
      pool,
      async (database) => await database.query('SELECT pg_sleep(30)'),
      controller.signal,
    );

    await queryStarted;
    const rejection = expect(transaction).rejects.toBe(abortReason);
    controller.abort(abortReason);
    controller.abort(new Error('duplicate abort must be ignored'));
    await rejection;

    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'SELECT pg_sleep(30)']);
    expect(release).toHaveBeenCalledOnce();
    expect(release.mock.calls[0]?.[0]).toEqual(
      new Error('Database transaction connection was aborted'),
    );
  });

  it('bounds connection cleanup and retains the original abort reason', async () => {
    vi.useFakeTimers();
    try {
      const abortReason = new Error('caller cancelled an unresponsive connection');
      const controller = new AbortController();
      let markQueryStarted: (() => void) | undefined;
      const queryStarted = new Promise<void>((resolve) => {
        markQueryStarted = resolve;
      });
      const query = vi.fn((sql: string) => {
        if (sql === 'SELECT pg_sleep(30)') {
          markQueryStarted?.();
          return new Promise(() => undefined);
        }
        return Promise.resolve({ rows: [], rowCount: null });
      });
      const events = new EventEmitter();
      const release = vi.fn();
      const client = { query, release } as unknown as PoolClient;
      const pool = Object.assign(events, {
        connect: vi.fn().mockResolvedValue(client),
      }) as unknown as Pool;
      const failurePromise = withTransaction(
        pool,
        async (database) => await database.query('SELECT pg_sleep(30)'),
        controller.signal,
      ).catch((error: unknown) => error);

      await queryStarted;
      controller.abort(abortReason);
      await vi.advanceTimersByTimeAsync(5_000);
      const failure = await failurePromise;

      expect(failure).toBeInstanceOf(AggregateError);
      expect((failure as AggregateError).errors).toEqual([
        abortReason,
        new Error('Database transaction connection cleanup timed out'),
      ]);
      expect(release).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats synchronous COMMIT entry as the cancellation linearization point', async () => {
    const abortReason = new Error('too late to cancel commit');
    const controller = new AbortController();
    const release = vi.fn();
    const query = vi.fn(async (sql: string) => {
      if (sql === 'COMMIT') controller.abort(abortReason);
      return { rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    await expect(withTransaction(pool, async () => 'committed', controller.signal)).resolves.toBe(
      'committed',
    );
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(release).toHaveBeenCalledWith(undefined);
  });
});
