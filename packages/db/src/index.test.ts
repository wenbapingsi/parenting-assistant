import { EventEmitter } from 'node:events';

import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';

import {
  DatabaseTransactionCapabilityClosedError,
  DatabaseTransactionCommitOutcomeError,
  DatabaseTransactionOperationIncompleteError,
  DatabaseTransactionQueryFailedError,
  MembershipRepository,
  InvalidHouseholdTransactionScopeError,
  MissingHouseholdScopeError,
  PgTransactionPort,
  type Queryable,
  requireHouseholdScope,
  withHouseholdTransaction,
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
      return { command: sql, rows: [], rowCount: null };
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
        return Promise.resolve({ command: sql, rows: [], rowCount: null });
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
      return { command: sql, rows: [], rowCount: null };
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
      return Promise.resolve({ command: sql, rows: [], rowCount: null });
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
        return Promise.resolve({ command: sql, rows: [], rowCount: null });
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
      return { command: sql, rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    await expect(withTransaction(pool, async () => 'committed', controller.signal)).resolves.toBe(
      'committed',
    );
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('revokes an escaped query capability before releasing the pooled client', async () => {
    const release = vi.fn();
    const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
      void sql;
      void values;
      return { command: sql, rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;
    let escaped: Queryable | undefined;

    await withTransaction(pool, async (transaction) => {
      escaped = transaction;
      await transaction.query('SELECT inside_transaction()');
    });

    await expect(escaped?.query('SELECT escaped_after_commit()')).rejects.toEqual(
      new DatabaseTransactionCapabilityClosedError(),
    );
    expect(query.mock.calls.map(([sql]) => sql)).toEqual([
      'BEGIN',
      'SELECT inside_transaction()',
      'COMMIT',
    ]);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('destroys the connection when a callback returns with an unawaited query', async () => {
    const poolEvents = new EventEmitter();
    const unhandledRejections: unknown[] = [];
    const observeUnhandled = (reason: unknown): void => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', observeUnhandled);
    let rejectBackground: ((error: Error) => void) | undefined;
    const release = vi.fn((error?: Error) => {
      if (error !== undefined) {
        rejectBackground?.(error);
        queueMicrotask(() => poolEvents.emit('remove', client));
      }
    });
    const query = vi.fn((sql: string) => {
      if (sql === 'SELECT unawaited_query()') {
        return new Promise<{ rows: never[]; rowCount: null }>((_resolve, reject) => {
          rejectBackground = reject;
        });
      }
      return Promise.resolve({ command: sql, rows: [], rowCount: null });
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = Object.assign(poolEvents, {
      connect: vi.fn().mockResolvedValue(client),
    }) as unknown as Pool;

    try {
      await expect(
        withTransaction(pool, (transaction) => {
          void transaction.query('SELECT unawaited_query()');
          return Promise.resolve('returned too early');
        }),
      ).rejects.toEqual(new DatabaseTransactionOperationIncompleteError());
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'SELECT unawaited_query()']);
      expect(release).toHaveBeenCalledWith(expect.any(DatabaseTransactionOperationIncompleteError));
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', observeUnhandled);
    }
  });

  it.each(['ignored', 'caught'] as const)(
    'rolls back when a rapidly rejected business query is %s by the callback',
    async (handling) => {
      const queryError = new Error('synthetic SQL failure');
      const release = vi.fn();
      const query = vi.fn((sql: string) => {
        if (sql === 'SELECT bad_query()') return Promise.reject(queryError);
        return Promise.resolve({ command: sql, rows: [], rowCount: null });
      });
      const client = { query, release } as unknown as PoolClient;
      const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

      await expect(
        withTransaction(pool, async (transaction) => {
          const failedQuery = transaction.query('SELECT bad_query()');
          if (handling === 'caught') await expect(failedQuery).rejects.toBe(queryError);
          await new Promise<void>((resolve) => setImmediate(resolve));
          return 'must not commit';
        }),
      ).rejects.toEqual(new DatabaseTransactionQueryFailedError());

      expect(query.mock.calls.map(([sql]) => sql)).toEqual([
        'BEGIN',
        'SELECT bad_query()',
        'ROLLBACK',
      ]);
      expect(release).toHaveBeenCalledWith(undefined);
    },
  );

  it('destroys the client when PostgreSQL does not confirm a COMMIT outcome', async () => {
    const poolEvents = new EventEmitter();
    const release = vi.fn((error?: Error) => {
      if (error !== undefined) queueMicrotask(() => poolEvents.emit('remove', client));
    });
    const query = vi.fn(async (sql: string) => ({
      command: sql === 'COMMIT' ? 'ROLLBACK' : sql,
      rows: [],
      rowCount: null,
    }));
    const client = { query, release } as unknown as PoolClient;
    const pool = Object.assign(poolEvents, {
      connect: vi.fn().mockResolvedValue(client),
    }) as unknown as Pool;

    await expect(withTransaction(pool, async () => 'must not report success')).rejects.toEqual(
      new DatabaseTransactionCommitOutcomeError(),
    );
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(release).toHaveBeenCalledWith(expect.any(DatabaseTransactionCommitOutcomeError));
  });

  it('destroys an indeterminate client and never rolls back when COMMIT rejects', async () => {
    const commitError = new Error('commit acknowledgement lost');
    const poolEvents = new EventEmitter();
    const release = vi.fn((error?: Error) => {
      if (error !== undefined) queueMicrotask(() => poolEvents.emit('remove', client));
    });
    const query = vi.fn(async (sql: string) => {
      if (sql === 'COMMIT') throw commitError;
      return { command: sql, rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = Object.assign(poolEvents, {
      connect: vi.fn().mockResolvedValue(client),
    }) as unknown as Pool;

    await expect(withTransaction(pool, async () => 'indeterminate')).rejects.toBe(commitError);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(release).toHaveBeenCalledWith(commitError);
  });
});

describe('household transaction scope', () => {
  const householdId = '00000000-0000-7000-8000-000000000001';
  const scopeSql = `SELECT set_config('app.household_id', $1, true)`;

  it('sets a parameterized transaction-local scope before exposing the queryable', async () => {
    const release = vi.fn();
    const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
      void sql;
      void values;
      return { command: sql, rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;
    const operation = vi.fn(async (transaction: Queryable) => {
      expect(Object.keys(transaction)).toEqual(['query']);
      await transaction.query('SELECT tenant_business_operation($1)', ['safe-value']);
      return 'scoped';
    });

    await expect(
      new PgTransactionPort(pool).withHouseholdTransaction(householdId, operation),
    ).resolves.toBe('scoped');

    expect(query.mock.calls).toEqual([
      ['BEGIN', undefined],
      [scopeSql, [householdId]],
      ['SELECT tenant_business_operation($1)', ['safe-value']],
      ['COMMIT'],
    ]);
    expect(operation).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('rejects a pre-cancelled scoped transaction without acquiring a client', async () => {
    const abortReason = new Error('scope cancelled before acquisition');
    const controller = new AbortController();
    controller.abort(abortReason);
    const connect = vi.fn();
    const operation = vi.fn();
    const pool = { connect } as unknown as Pool;

    await expect(
      new PgTransactionPort(pool).withHouseholdTransaction(householdId, operation, {
        signal: controller.signal,
      }),
    ).rejects.toBe(abortReason);
    expect(connect).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', ''],
    ['whitespace', '   '],
    ['malformed', 'not-a-household-id'],
    ['uppercase', '00000000-0000-7000-8000-00000000000A'],
    ['UUIDv4', '00000000-0000-4000-8000-000000000001'],
  ])('rejects a %s scope before acquiring a client', async (_case, invalidHouseholdId) => {
    const connect = vi.fn();
    const operation = vi.fn();
    const pool = { connect } as unknown as Pool;

    await expect(withHouseholdTransaction(pool, invalidHouseholdId, operation)).rejects.toEqual(
      new InvalidHouseholdTransactionScopeError(),
    );
    expect(connect).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
  });

  it('rolls back and never invokes business code when setting scope fails', async () => {
    const scopeError = new Error('scope setup failed');
    const release = vi.fn();
    const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
      void values;
      if (sql === scopeSql) throw scopeError;
      return { command: sql, rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;
    const operation = vi.fn();

    await expect(withHouseholdTransaction(pool, householdId, operation)).rejects.toBe(scopeError);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', scopeSql, 'ROLLBACK']);
    expect(query.mock.calls[1]?.[1]).toEqual([householdId]);
    expect(operation).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('does not invoke business code when cancellation wins after scope SQL settles', async () => {
    const abortReason = new Error('cancelled after scope settled');
    const controller = new AbortController();
    const poolEvents = new EventEmitter();
    const release = vi.fn((error?: Error) => {
      if (error !== undefined) queueMicrotask(() => poolEvents.emit('remove', client));
    });
    const query = vi.fn((sql: string) => {
      if (sql === scopeSql) {
        return new Promise<{ command: string; rows: never[]; rowCount: null }>((resolve) => {
          resolve({ command: sql, rows: [], rowCount: null });
          queueMicrotask(() => controller.abort(abortReason));
        });
      }
      return Promise.resolve({ command: sql, rows: [], rowCount: null });
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = Object.assign(poolEvents, {
      connect: vi.fn().mockResolvedValue(client),
    }) as unknown as Pool;
    const operation = vi.fn();

    await expect(
      withHouseholdTransaction(pool, householdId, operation, { signal: controller.signal }),
    ).rejects.toBe(abortReason);

    expect(operation).not.toHaveBeenCalled();
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', scopeSql]);
    expect(release).toHaveBeenCalledWith(expect.any(Error));
  });

  it('rolls back scoped business failures through the legacy cancellation machinery', async () => {
    const operationError = new Error('scoped operation failed');
    const release = vi.fn();
    const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
      void sql;
      void values;
      return { command: sql, rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;

    await expect(
      withHouseholdTransaction(pool, householdId, async (transaction) => {
        await transaction.query('SELECT scoped_write()');
        throw operationError;
      }),
    ).rejects.toBe(operationError);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual([
      'BEGIN',
      scopeSql,
      'SELECT scoped_write()',
      'ROLLBACK',
    ]);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('does not carry committed or rolled-back scope into a reused connection', async () => {
    let transactionScope: string | undefined;
    const observedScopes: Array<string | undefined> = [];
    const release = vi.fn();
    const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
      if (sql === scopeSql) transactionScope = values?.[0] as string | undefined;
      if (sql === 'SELECT observed_scope()') observedScopes.push(transactionScope);
      if (sql === 'COMMIT' || sql === 'ROLLBACK') transactionScope = undefined;
      return { command: sql, rows: [], rowCount: null };
    });
    const client = { query, release } as unknown as PoolClient;
    const connect = vi.fn().mockResolvedValue(client);
    const pool = { connect } as unknown as Pool;
    const transactions = new PgTransactionPort(pool);

    await transactions.withHouseholdTransaction(householdId, async (transaction) => {
      await transaction.query('SELECT observed_scope()');
    });
    await transactions.withTransaction(async (transaction) => {
      await transaction.query('SELECT observed_scope()');
    });

    const rolledBackHousehold = '00000000-0000-7000-8000-000000000002';
    await expect(
      transactions.withHouseholdTransaction(rolledBackHousehold, async (transaction) => {
        await transaction.query('SELECT observed_scope()');
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');
    await transactions.withTransaction(async (transaction) => {
      await transaction.query('SELECT observed_scope()');
    });

    expect(observedScopes).toEqual([householdId, undefined, rolledBackHousehold, undefined]);
    expect(connect).toHaveBeenCalledTimes(4);
    expect(release).toHaveBeenCalledTimes(4);
  });
});
