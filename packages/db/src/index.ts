import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

import { requireHouseholdScope } from './scope.js';

export { MissingHouseholdScopeError, requireHouseholdScope } from './scope.js';

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
}

/** Minimal transaction boundary used by repositories and idempotent consumers. */
export interface TransactionPort {
  withTransaction<T>(
    operation: (client: Queryable) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
}

const TRANSACTION_CLEANUP_TIMEOUT_MS = 5_000;
const ABORTED_CONNECTION_ERROR = 'Database transaction connection was aborted';

export async function withTransaction<T>(
  pool: Pool,
  operation: (client: Queryable) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const cancellation = new TransactionCancellation(pool, signal);
  let client: PoolClient;
  try {
    cancellation.throwIfAborted();
    const connecting = pool.connect();
    try {
      client = await cancellation.race(connecting);
    } catch (error) {
      if (cancellation.aborted) {
        void connecting.then(
          (lateClient) => {
            try {
              lateClient.release(new Error(ABORTED_CONNECTION_ERROR));
            } catch {
              // The caller has already observed cancellation. Avoid an
              // unhandled rejection if an invalid pool implementation hands
              // out an already-released client.
            }
          },
          () => undefined,
        );
      }
      throw error;
    }
  } catch (error) {
    cancellation.dispose();
    throw error;
  }

  cancellation.attach(client);
  let releaseError: Error | undefined;
  try {
    try {
      await cancellation.query(client, 'BEGIN');
    } catch (error) {
      if (cancellation.isolated) {
        releaseError = new Error(ABORTED_CONNECTION_ERROR);
        const isolationFailure = await cancellation.waitForIsolation();
        if (isolationFailure !== undefined) {
          throw new AggregateError(
            [cancellation.reason, isolationFailure],
            'Database transaction abort and connection cleanup both failed',
          );
        }
        throw cancellation.reason;
      }
      if (cancellation.aborted) throw cancellation.reason;
      releaseError = connectionFailure(error);
      throw error;
    }

    try {
      cancellation.throwIfAborted();
      const transaction = cancellation.queryable(client);
      const result = await cancellation.race(Promise.resolve().then(() => operation(transaction)));
      // This is the last cancellation point. Once COMMIT is synchronously
      // entered, its PostgreSQL result owns the transaction outcome; a later
      // AbortSignal must not tear down an in-flight commit.
      cancellation.beginCommit();
      await client.query('COMMIT');
      return result;
    } catch (transactionError) {
      const effectiveError =
        cancellation.aborted && !cancellation.commitStarted
          ? cancellation.reason
          : transactionError;
      if (cancellation.isolated) {
        releaseError = new Error(ABORTED_CONNECTION_ERROR);
        const isolationFailure = await cancellation.waitForIsolation();
        if (isolationFailure !== undefined) {
          throw new AggregateError(
            [effectiveError, isolationFailure],
            'Database transaction abort and connection cleanup both failed',
          );
        }
        throw effectiveError;
      }

      try {
        await rollbackWithinDeadline(client, cancellation);
      } catch (rollbackError) {
        releaseError = connectionFailure(rollbackError);
        cancellation.isolate(releaseError);
        await cancellation.waitForIsolation();
        throw new AggregateError(
          [effectiveError, rollbackError],
          'Database transaction and rollback both failed',
        );
      }
      throw effectiveError;
    }
  } finally {
    cancellation.dispose();
    // pg-pool removes rather than reuses a client when release receives an
    // error. This is mandatory after BEGIN/ROLLBACK failure because transaction
    // state is unknown and must never return to the shared pool.
    if (!cancellation.released) client.release(releaseError);
  }
}

type AbortOutcome = Readonly<{ kind: 'aborted' }>;

class TransactionCancellation {
  readonly #pool: Pool;
  readonly #signal: AbortSignal | undefined;
  readonly #abortOutcome: Promise<AbortOutcome>;
  readonly #resolveAbort: (() => void) | undefined;
  #client: PoolClient | undefined;
  #activeQueries = 0;
  #aborted = false;
  #reason: unknown;
  #acceptAbort = true;
  #commitStarted = false;
  #released = false;
  #isolation: Promise<Error | undefined> | undefined;

  constructor(pool: Pool, signal: AbortSignal | undefined) {
    this.#pool = pool;
    this.#signal = signal;
    let resolveAbort: (() => void) | undefined;
    this.#abortOutcome = new Promise((resolve) => {
      resolveAbort = () => resolve({ kind: 'aborted' });
    });
    this.#resolveAbort = resolveAbort;
    signal?.addEventListener('abort', this.#onAbort, { once: true });
    if (signal?.aborted === true) this.#onAbort();
  }

  get aborted(): boolean {
    return this.#aborted;
  }

  get reason(): unknown {
    return this.#reason;
  }

  get isolated(): boolean {
    return this.#isolation !== undefined;
  }

  get commitStarted(): boolean {
    return this.#commitStarted;
  }

  get released(): boolean {
    return this.#released;
  }

  attach(client: PoolClient): void {
    this.#client = client;
  }

  queryable(client: PoolClient): Queryable {
    return Object.freeze({
      query: async <R extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: readonly unknown[],
      ): Promise<QueryResult<R>> => await this.query<R>(client, text, values),
    });
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    client: PoolClient,
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.throwIfAborted();
    this.#activeQueries += 1;
    let query: Promise<QueryResult<R>>;
    try {
      query = client.query<R>(text, values as unknown[] | undefined);
    } catch (error) {
      this.#activeQueries -= 1;
      if (this.#aborted) throw this.#reason;
      throw error;
    }
    try {
      return await this.race(query);
    } finally {
      this.#activeQueries -= 1;
    }
  }

  async race<T>(operation: Promise<T>): Promise<T> {
    this.throwIfAborted();
    const outcome = await Promise.race([
      operation.then(
        (value) => ({ kind: 'resolved' as const, value }),
        (error: unknown) => ({ kind: 'rejected' as const, error }),
      ),
      this.#abortOutcome,
    ]);
    if (outcome.kind === 'aborted') throw this.#reason;
    if (outcome.kind === 'rejected') throw outcome.error;
    return outcome.value;
  }

  throwIfAborted(): void {
    if (this.#acceptAbort && this.#signal?.aborted === true && !this.#aborted) {
      this.#onAbort();
    }
    if (this.#aborted) throw this.#reason;
  }

  beginCommit(): void {
    this.throwIfAborted();
    this.#commitStarted = true;
    this.#acceptAbort = false;
    this.#signal?.removeEventListener('abort', this.#onAbort);
  }

  isolate(reason: Error = new Error(ABORTED_CONNECTION_ERROR)): void {
    if (this.#isolation !== undefined) return;
    const client = this.#client;
    if (client === undefined) return;
    // PoolClient.release(error) is node-postgres' public destruction API.
    // Listening before release lets us bound cleanup without reaching into
    // Client.connection, Pool._remove, or the undocumented cancel method.
    this.#released = true;
    this.#isolation = releaseAndWaitForRemoval(this.#pool, client, reason);
  }

  async waitForIsolation(): Promise<Error | undefined> {
    return this.#isolation === undefined ? undefined : await this.#isolation;
  }

  dispose(): void {
    this.#acceptAbort = false;
    this.#signal?.removeEventListener('abort', this.#onAbort);
  }

  readonly #onAbort = (): void => {
    if (!this.#acceptAbort || this.#aborted) return;
    this.#aborted = true;
    this.#reason = this.#signal?.reason;
    this.#resolveAbort?.();
    if (this.#activeQueries > 0) this.isolate();
  };
}

async function rollbackWithinDeadline(
  client: PoolClient,
  cancellation: TransactionCancellation,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Database transaction rollback timed out'));
    }, TRANSACTION_CLEANUP_TIMEOUT_MS);
    timer.unref();
  });
  try {
    const rollback = cancellation.aborted
      ? client.query('ROLLBACK')
      : cancellation.query(client, 'ROLLBACK');
    await Promise.race([rollback, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function releaseAndWaitForRemoval(
  pool: Pool,
  client: PoolClient,
  reason: Error,
): Promise<Error | undefined> {
  let markRemoved: (() => void) | undefined;
  const removed = new Promise<void>((resolve) => {
    markRemoved = resolve;
  });
  const onRemove = (removedClient: unknown): void => {
    if (removedClient === client) markRemoved?.();
  };
  pool.on('remove', onRemove);
  try {
    client.release(reason);
  } catch (error) {
    pool.removeListener('remove', onRemove);
    return Promise.resolve(connectionFailure(error));
  }

  return settlePoolRemoval(removed).finally(() => {
    pool.removeListener('remove', onRemove);
  });
}

async function settlePoolRemoval(removed: Promise<void>): Promise<Error | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Error>((resolve) => {
    timer = setTimeout(
      () => resolve(new Error('Database transaction connection cleanup timed out')),
      TRANSACTION_CLEANUP_TIMEOUT_MS,
    );
    timer.unref();
  });
  try {
    return await Promise.race([removed.then(() => undefined), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function connectionFailure(error: unknown): Error {
  return error instanceof Error ? error : new Error('Database connection state is invalid');
}

export class PgTransactionPort implements TransactionPort {
  constructor(private readonly pool: Pool) {}

  async withTransaction<T>(
    operation: (client: Queryable) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    return withTransaction(this.pool, operation, signal);
  }
}

export type MembershipRow = Readonly<{
  id: string;
  household_id: string;
  user_id: string;
  roles: string[];
  status: 'active' | 'revoked';
  version: number;
}>;

export class MembershipRepository {
  constructor(private readonly db: Queryable) {}

  async findActive(householdId: string, userId: string): Promise<MembershipRow | undefined> {
    const scope = requireHouseholdScope(householdId);
    const result = await this.db.query<MembershipRow>(
      `SELECT id, household_id, user_id, roles, status, version
       FROM household_memberships
       WHERE household_id = $1 AND user_id = $2 AND status = 'active'`,
      [scope, userId],
    );
    return result.rows[0];
  }

  async revoke(householdId: string, userId: string, expectedVersion: number): Promise<boolean> {
    const scope = requireHouseholdScope(householdId);
    const result = await this.db.query(
      `UPDATE household_memberships
       SET status = 'revoked', revoked_at = now(), updated_at = now(), version = version + 1
       WHERE household_id = $1 AND user_id = $2 AND status = 'active' AND version = $3`,
      [scope, userId, expectedVersion],
    );
    return result.rowCount === 1;
  }
}

export type MigrationClient = Pick<Queryable, 'query'>;

export async function applySqlMigrations(
  client: MigrationClient,
  migrationDirectory: string,
): Promise<string[]> {
  const files = (await readdir(migrationDirectory))
    .filter((file) => file.endsWith('.up.sql'))
    .sort((a, b) => a.localeCompare(b));
  const applied: string[] = [];
  for (const file of files) {
    const sql = await readFile(join(migrationDirectory, file), 'utf8');
    await client.query(sql);
    applied.push(file);
  }
  return applied;
}

export function createPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    // Application transactions must remain shorter than queue leases. These
    // server/driver bounds prevent an AbortSignal-ignorant query from keeping a
    // transaction and worker attempt alive indefinitely.
    statement_timeout: 30_000,
    query_timeout: 35_000,
    idle_in_transaction_session_timeout: 45_000,
  });
}

export * from './outbox.js';
export * from './outbox-consumer-failures.js';
export * from './node-field-protector.js';
export * from './field-protection.js';
export * from './channel-identity-address-lock.js';
export * from './household-governance.js';
export * from './channel-ingress.js';
export * from './channel-webhook-security-events.js';
export * from './outbound-delivery.js';
export * from './outbox-maintenance.js';
export * from './outbox-repair.js';
