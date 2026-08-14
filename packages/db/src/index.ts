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
  withTransaction<T>(operation: (client: Queryable) => Promise<T>): Promise<T>;
}

export async function withTransaction<T>(
  pool: Pool,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let releaseError: Error | undefined;
  try {
    try {
      await client.query('BEGIN');
    } catch (error) {
      releaseError = connectionFailure(error);
      throw error;
    }

    try {
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (transactionError) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        releaseError = connectionFailure(rollbackError);
        throw new AggregateError(
          [transactionError, rollbackError],
          'Database transaction and rollback both failed',
        );
      }
      throw transactionError;
    }
  } finally {
    // pg-pool removes rather than reuses a client when release receives an
    // error. This is mandatory after BEGIN/ROLLBACK failure because transaction
    // state is unknown and must never return to the shared pool.
    client.release(releaseError);
  }
}

function connectionFailure(error: unknown): Error {
  return error instanceof Error ? error : new Error('Database connection state is invalid');
}

export class PgTransactionPort implements TransactionPort {
  constructor(private readonly pool: Pool) {}

  async withTransaction<T>(operation: (client: Queryable) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, operation);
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
export * from './outbound-delivery.js';
