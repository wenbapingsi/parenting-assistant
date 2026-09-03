import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { QueryResult, QueryResultRow } from 'pg';

const MIGRATION_FILENAME = /^(\d{4})_[a-z0-9]+(?:_[a-z0-9]+)*\.up\.sql$/u;
const CHECKSUM = /^[0-9a-f]{64}$/u;
const LOCK_NAMESPACE = 'parenting-assistant.sql-migrations.v1';
const TRANSACTION_CONTROL =
  /^(?:BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE\s+SAVEPOINT|PREPARE\s+TRANSACTION)\b/iu;

export interface MigrationClient {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
  release(error?: Error | boolean): void | Promise<void>;
}

export interface MigrationConnectionProvider {
  connect(): Promise<MigrationClient>;
}

export type SqlMigrationState = 'applied' | 'pending';

export type SqlMigrationStatusEntry = Readonly<{
  name: string;
  checksum: string;
  state: SqlMigrationState;
  appliedAt?: Date;
}>;

export type SqlMigrationStatus = Readonly<{
  migrations: readonly SqlMigrationStatusEntry[];
  appliedCount: number;
  pendingCount: number;
}>;

type MigrationFile = Readonly<{
  name: string;
  checksum: string;
  body: string;
}>;

type AppliedMigrationRow = QueryResultRow & {
  name: string;
  checksum: string;
  applied_at: Date | string;
};

export class SqlMigrationIntegrityError extends Error {
  readonly code = 'SQL_MIGRATION_INTEGRITY_FAILED';

  constructor(message: string) {
    super(message);
    this.name = 'SqlMigrationIntegrityError';
  }
}

/**
 * Reads the ledger while holding the same session lock used by `applySqlMigrations`.
 * The call creates only the empty ledger table; it never applies or rolls back a
 * product migration.
 */
export async function getSqlMigrationStatus(
  provider: MigrationConnectionProvider,
  migrationDirectory: string,
): Promise<SqlMigrationStatus> {
  const files = await loadMigrationFiles(migrationDirectory);
  return await withMigrationSession(provider, async (client) => {
    await ensureLedger(client);
    return await readAndValidateStatus(client, files);
  });
}

/**
 * Applies each pending migration exactly once. Product SQL and its ledger row
 * commit in one transaction, even though repository migration files retain
 * their explicit outer `BEGIN`/`COMMIT` boundary for direct review/testing.
 */
export async function applySqlMigrations(
  provider: MigrationConnectionProvider,
  migrationDirectory: string,
): Promise<string[]> {
  const files = await loadMigrationFiles(migrationDirectory);
  return await withMigrationSession(provider, async (client) => {
    await ensureLedger(client);
    const status = await readAndValidateStatus(client, files);
    const applied: string[] = [];
    for (const migration of files.slice(status.appliedCount)) {
      await applyMigration(client, migration);
      applied.push(migration.name);
    }
    return applied;
  });
}

async function withMigrationSession<T>(
  provider: MigrationConnectionProvider,
  operation: (client: MigrationClient) => Promise<T>,
): Promise<T> {
  const client = await provider.connect();
  let locked = false;
  let outcome: Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: unknown }>;
  try {
    await client.query(`SELECT pg_advisory_lock(hashtext($1), hashtext(current_schema()))`, [
      LOCK_NAMESPACE,
    ]);
    locked = true;
    outcome = { ok: true, value: await operation(client) };
  } catch (error) {
    outcome = { ok: false, error };
  }

  let unlockError: unknown;
  if (locked) {
    try {
      const unlock = await client.query<{ unlocked: boolean } & QueryResultRow>(
        `SELECT pg_advisory_unlock(hashtext($1), hashtext(current_schema())) AS unlocked`,
        [LOCK_NAMESPACE],
      );
      if (unlock.rows[0]?.unlocked !== true) {
        unlockError = new Error('SQL migration advisory lock was not owned by its session');
      }
    } catch (error) {
      unlockError = error;
    }
  }

  let clientReleaseError: unknown;
  try {
    const unsafeSessionError = unlockError ?? (outcome.ok ? undefined : outcome.error);
    await client.release(
      unsafeSessionError === undefined ? undefined : connectionFailure(unsafeSessionError),
    );
  } catch (error) {
    clientReleaseError = error;
  }
  const cleanupErrors: unknown[] = [];
  if (unlockError !== undefined) cleanupErrors.push(unlockError);
  if (clientReleaseError !== undefined) cleanupErrors.push(clientReleaseError);
  if (!outcome.ok) {
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [outcome.error, ...cleanupErrors],
        'SQL migration operation and session cleanup both failed',
      );
    }
    throw outcome.error;
  }
  if (cleanupErrors.length > 0) {
    throw new AggregateError(cleanupErrors, 'SQL migration session cleanup failed');
  }
  return outcome.value;
}

async function ensureLedger(client: MigrationClient): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         checksum text NOT NULL CONSTRAINT schema_migrations_checksum_check
           CHECK (checksum ~ '^[0-9a-f]{64}$'),
         applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
         CONSTRAINT schema_migrations_name_check
           CHECK (name ~ '^[0-9]{4}_[a-z0-9]+(_[a-z0-9]+)*\\.up\\.sql$')
       )`,
    );
    await client.query('REVOKE ALL ON TABLE schema_migrations FROM PUBLIC');
    await client.query('COMMIT');
  } catch (error) {
    await rollback(client, error);
  }
}

async function readAndValidateStatus(
  client: MigrationClient,
  files: readonly MigrationFile[],
): Promise<SqlMigrationStatus> {
  const result = await client.query<AppliedMigrationRow>(
    `SELECT name, checksum, applied_at
     FROM schema_migrations
     ORDER BY name ASC`,
  );
  const appliedRows = result.rows;
  if (appliedRows.length > files.length) {
    throw new SqlMigrationIntegrityError('Applied migration is missing from the repository');
  }

  const migrations: SqlMigrationStatusEntry[] = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    if (file === undefined) throw new SqlMigrationIntegrityError('Migration order is invalid');
    const applied = appliedRows[index];
    if (applied === undefined) {
      migrations.push({ name: file.name, checksum: file.checksum, state: 'pending' });
      continue;
    }
    if (applied.name !== file.name) {
      throw new SqlMigrationIntegrityError(
        `Applied migrations are not a strict repository prefix at ${file.name}`,
      );
    }
    if (!CHECKSUM.test(applied.checksum) || applied.checksum !== file.checksum) {
      throw new SqlMigrationIntegrityError(`Migration checksum drift detected for ${file.name}`);
    }
    const appliedAt = dateFromDatabase(applied.applied_at, file.name);
    migrations.push({
      name: file.name,
      checksum: file.checksum,
      state: 'applied',
      appliedAt,
    });
  }

  return Object.freeze({
    migrations: Object.freeze(migrations),
    appliedCount: appliedRows.length,
    pendingCount: files.length - appliedRows.length,
  });
}

async function applyMigration(client: MigrationClient, migration: MigrationFile): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(migration.body);
    await client.query(
      `INSERT INTO schema_migrations (name, checksum)
       VALUES ($1, $2)`,
      [migration.name, migration.checksum],
    );
    await client.query('COMMIT');
  } catch (error) {
    await rollback(client, error);
  }
}

async function rollback(client: MigrationClient, primaryError: unknown): Promise<never> {
  try {
    await client.query('ROLLBACK');
  } catch (rollbackError) {
    throw new AggregateError(
      [primaryError, rollbackError],
      'SQL migration transaction and rollback both failed',
    );
  }
  throw primaryError;
}

async function loadMigrationFiles(migrationDirectory: string): Promise<readonly MigrationFile[]> {
  const entries = await readdir(migrationDirectory, { withFileTypes: true });
  const candidates = entries.filter((entry) => entry.name.endsWith('.up.sql'));
  const invalid = candidates.find(
    (entry) => !entry.isFile() || !MIGRATION_FILENAME.test(entry.name),
  );
  if (invalid !== undefined) {
    throw new SqlMigrationIntegrityError(`Invalid migration file: ${invalid.name}`);
  }
  const ordered = candidates
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, 'en'));
  if (ordered.length === 0) {
    throw new SqlMigrationIntegrityError('Migration directory contains no up migrations');
  }

  const files: MigrationFile[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const name = ordered[index];
    if (name === undefined) throw new SqlMigrationIntegrityError('Migration order is invalid');
    const match = MIGRATION_FILENAME.exec(name);
    const number = match?.[1];
    const expected = String(index + 1).padStart(4, '0');
    if (number !== expected) {
      throw new SqlMigrationIntegrityError(
        `Migration sequence must be contiguous; expected ${expected}, found ${number ?? name}`,
      );
    }
    const sql = await readFile(join(migrationDirectory, name), 'utf8');
    const body = extractMigrationBody(sql, name);
    files.push(
      Object.freeze({
        name,
        checksum: createHash('sha256').update(sql, 'utf8').digest('hex'),
        body,
      }),
    );
  }
  return Object.freeze(files);
}

function extractMigrationBody(sql: string, name: string): string {
  const sanitized = sanitizeSqlLiterals(sql, name);
  const statements: { start: number; end: number; normalized: string }[] = [];
  let statementStart = 0;
  for (let index = 0; index < sanitized.length; index += 1) {
    if (sanitized[index] !== ';') continue;
    const normalized = sanitized.slice(statementStart, index).trim();
    if (normalized.length > 0) statements.push({ start: statementStart, end: index, normalized });
    statementStart = index + 1;
  }
  if (sanitized.slice(statementStart).trim().length > 0) {
    throw new SqlMigrationIntegrityError(`Migration has an unterminated SQL statement: ${name}`);
  }
  const first = statements[0];
  const last = statements.at(-1);
  if (
    statements.length < 3 ||
    first?.normalized.toUpperCase() !== 'BEGIN' ||
    last?.normalized.toUpperCase() !== 'COMMIT'
  ) {
    throw new SqlMigrationIntegrityError(
      `Migration must have exactly one outer BEGIN/COMMIT boundary: ${name}`,
    );
  }
  for (const statement of statements.slice(1, -1)) {
    if (TRANSACTION_CONTROL.test(statement.normalized)) {
      throw new SqlMigrationIntegrityError(
        `Migration body contains transaction control outside its reviewed boundary: ${name}`,
      );
    }
  }
  const lastKeywordOffset = sanitized.slice(last.start, last.end).search(/\S/u);
  if (lastKeywordOffset < 0) {
    throw new SqlMigrationIntegrityError(`Migration transaction boundary is invalid: ${name}`);
  }
  const body = sql.slice(first.end + 1, last.start + lastKeywordOffset);
  if (body.trim().length === 0) {
    throw new SqlMigrationIntegrityError(`Migration body is empty: ${name}`);
  }
  return body;
}

/**
 * Replaces quoted/comment content with spaces while preserving character
 * offsets and top-level semicolons. Dollar-quoted PL/pgSQL is opaque, so its
 * procedural BEGIN/END blocks are not confused with SQL transaction control.
 */
function sanitizeSqlLiterals(sql: string, name: string): string {
  const output: string[] = Array.from({ length: sql.length }, (_unused, index) =>
    sql[index] === '\n' ? '\n' : ' ',
  );
  let state: 'normal' | 'single' | 'double' | 'line-comment' | 'block-comment' | 'dollar' =
    'normal';
  let blockDepth = 0;
  let dollarTag = '';
  for (let index = 0; index < sql.length; index += 1) {
    const character = sql[index];
    const next = sql[index + 1];
    if (state === 'normal') {
      if (character === "'") {
        state = 'single';
      } else if (character === '"') {
        state = 'double';
      } else if (character === '-' && next === '-') {
        state = 'line-comment';
        index += 1;
      } else if (character === '/' && next === '*') {
        state = 'block-comment';
        blockDepth = 1;
        index += 1;
      } else if (character === '$') {
        const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/u.exec(sql.slice(index))?.[0];
        if (tag !== undefined) {
          state = 'dollar';
          dollarTag = tag;
          index += tag.length - 1;
        } else {
          output[index] = character;
        }
      } else {
        output[index] = character ?? ' ';
      }
      continue;
    }
    if (state === 'single') {
      if (character === '\\' && next !== undefined) {
        index += 1;
      } else if (character === "'" && next === "'") {
        index += 1;
      } else if (character === "'") {
        state = 'normal';
      }
    } else if (state === 'double') {
      if (character === '"' && next === '"') {
        index += 1;
      } else if (character === '"') {
        state = 'normal';
      }
    } else if (state === 'line-comment') {
      if (character === '\n') state = 'normal';
    } else if (state === 'block-comment') {
      if (character === '/' && next === '*') {
        blockDepth += 1;
        index += 1;
      } else if (character === '*' && next === '/') {
        blockDepth -= 1;
        index += 1;
        if (blockDepth === 0) state = 'normal';
      }
    } else if (sql.startsWith(dollarTag, index)) {
      index += dollarTag.length - 1;
      dollarTag = '';
      state = 'normal';
    }
  }
  if (state !== 'normal' && state !== 'line-comment') {
    throw new SqlMigrationIntegrityError(`Migration contains unterminated quoted SQL: ${name}`);
  }
  return output.join('');
}

function dateFromDatabase(value: Date | string, name: string): Date {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new SqlMigrationIntegrityError(`Migration ledger timestamp is invalid for ${name}`);
  }
  return date;
}

function connectionFailure(error: unknown): Error {
  return error instanceof Error ? error : new Error('SQL migration connection state is invalid');
}
