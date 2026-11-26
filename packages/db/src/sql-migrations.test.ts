import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applySqlMigrations,
  getSqlMigrationStatus,
  SqlMigrationIntegrityError,
  type MigrationClient,
  type MigrationConnectionProvider,
} from './sql-migrations.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map(async (directory) => {
      await rm(directory, { recursive: true, force: true });
    }),
  );
});

describe('managed SQL migrations', () => {
  it('accepts every archived mainline migration with procedural SQL intact', async () => {
    const provider = new FakeMigrationProvider();
    const directory = fileURLToPath(
      new URL('../../../legacy/db-migrations-mainline', import.meta.url),
    );

    const applied = await applySqlMigrations(provider, directory);

    expect(applied).toHaveLength(12);
    expect(applied[0]).toBe('0001_trusted_text_foundation.up.sql');
    expect(applied.at(-1)).toBe('0012_household_deletion_stop_use.up.sql');
    expect(applied).not.toContain('0001_local_pilot_rls_contract.up.sql');
  });

  it('applies a strict prefix once and reports immutable checksums', async () => {
    const directory = await migrations([
      ['0001_foundation.up.sql', 'CREATE TABLE fixture_one (id integer);'],
      ['0002_runtime.up.sql', 'CREATE TABLE fixture_two (id integer);'],
    ]);
    const provider = new FakeMigrationProvider();

    await expect(applySqlMigrations(provider, directory)).resolves.toEqual([
      '0001_foundation.up.sql',
      '0002_runtime.up.sql',
    ]);
    await expect(applySqlMigrations(provider, directory)).resolves.toEqual([]);
    const status = await getSqlMigrationStatus(provider, directory);

    expect(status.appliedCount).toBe(2);
    expect(status.pendingCount).toBe(0);
    expect(status.migrations.map(({ name, state }) => ({ name, state }))).toEqual([
      { name: '0001_foundation.up.sql', state: 'applied' },
      { name: '0002_runtime.up.sql', state: 'applied' },
    ]);
    expect(status.migrations.every(({ checksum }) => /^[0-9a-f]{64}$/u.test(checksum))).toBe(true);
    expect(provider.clients).toHaveLength(3);
    for (const client of provider.clients) {
      expect(client.commands[0]).toContain('pg_advisory_lock');
      expect(client.commands.at(-1)).toContain('pg_advisory_unlock');
      expect(client.released).toBe(true);
    }
    expect(provider.clients[0]?.commands).not.toContain('BEGIN;');
    expect(provider.clients[0]?.commands).not.toContain('COMMIT;');
  });

  it('rolls migration SQL and its ledger insert back as one unit', async () => {
    const directory = await migrations([
      ['0001_foundation.up.sql', 'CREATE TABLE fixture_one (id integer);'],
      ['0002_runtime.up.sql', 'SELECT fail_runtime;'],
    ]);
    const provider = new FakeMigrationProvider();
    provider.failSql = 'SELECT fail_runtime;';

    await expect(applySqlMigrations(provider, directory)).rejects.toThrow('injected SQL failure');
    expect([...provider.ledger.keys()]).toEqual(['0001_foundation.up.sql']);
    expect(provider.clients[0]?.commands).toContain('ROLLBACK');

    provider.failSql = undefined;
    await expect(applySqlMigrations(provider, directory)).resolves.toEqual(['0002_runtime.up.sql']);
    expect([...provider.ledger.keys()]).toEqual(['0001_foundation.up.sql', '0002_runtime.up.sql']);
  });

  it('fails closed on checksum drift before applying later files', async () => {
    const directory = await migrations([
      ['0001_foundation.up.sql', 'CREATE TABLE fixture_one (id integer);'],
    ]);
    const provider = new FakeMigrationProvider();
    await applySqlMigrations(provider, directory);
    await writeMigration(
      directory,
      '0001_foundation.up.sql',
      'ALTER TABLE fixture_one ADD x text;',
    );
    await writeMigration(
      directory,
      '0002_runtime.up.sql',
      'CREATE TABLE fixture_two (id integer);',
    );

    await expect(applySqlMigrations(provider, directory)).rejects.toMatchObject({
      code: 'SQL_MIGRATION_INTEGRITY_FAILED',
      message: 'Migration checksum drift detected for 0001_foundation.up.sql',
    });
    expect(provider.ledger.has('0002_runtime.up.sql')).toBe(false);
  });

  it('fails closed when the applied ledger is not a repository prefix', async () => {
    const directory = await migrations([
      ['0001_foundation.up.sql', 'CREATE TABLE fixture_one (id integer);'],
      ['0002_runtime.up.sql', 'CREATE TABLE fixture_two (id integer);'],
    ]);
    const provider = new FakeMigrationProvider();
    provider.ledger.set('0002_runtime.up.sql', {
      checksum: 'a'.repeat(64),
      appliedAt: new Date(),
    });

    await expect(getSqlMigrationStatus(provider, directory)).rejects.toBeInstanceOf(
      SqlMigrationIntegrityError,
    );
  });

  it.each([
    {
      files: [['0002_gap.up.sql', 'SELECT 1;']] as const,
      message: 'Migration sequence must be contiguous',
    },
    {
      files: [['0001_Invalid.up.sql', 'SELECT 1;']] as const,
      message: 'Invalid migration file',
    },
  ])('rejects an invalid repository migration set: $message', async ({ files, message }) => {
    const directory = await migrations(files);
    const provider = new FakeMigrationProvider();

    await expect(applySqlMigrations(provider, directory)).rejects.toThrow(message);
    expect(provider.clients).toHaveLength(0);
  });

  it('requires a repository migration to retain its reviewed outer transaction', async () => {
    const directory = await makeDirectory();
    await writeFile(join(directory, '0001_foundation.up.sql'), 'SELECT 1;\n', 'utf8');

    await expect(applySqlMigrations(new FakeMigrationProvider(), directory)).rejects.toThrow(
      'exactly one outer BEGIN/COMMIT boundary',
    );
  });

  it('rejects transaction control hidden inside the migration body', async () => {
    const directory = await migrations([
      [
        '0001_foundation.up.sql',
        `CREATE TABLE fixture_one (id integer);
         COMMIT;
         CREATE TABLE escaped_transaction (id integer);
         BEGIN;`,
      ],
    ]);

    await expect(applySqlMigrations(new FakeMigrationProvider(), directory)).rejects.toThrow(
      'transaction control outside its reviewed boundary',
    );
  });

  it('allows procedural BEGIN/END inside dollar-quoted migration statements', async () => {
    const directory = await migrations([
      [
        '0001_foundation.up.sql',
        `DO $migration$
         BEGIN
           PERFORM 1;
         END;
         $migration$;`,
      ],
    ]);

    await expect(applySqlMigrations(new FakeMigrationProvider(), directory)).resolves.toEqual([
      '0001_foundation.up.sql',
    ]);
  });
});

class FakeMigrationProvider implements MigrationConnectionProvider {
  readonly ledger = new Map<string, { checksum: string; appliedAt: Date }>();
  readonly clients: FakeMigrationClient[] = [];
  failSql: string | undefined;

  async connect(): Promise<MigrationClient> {
    const client = new FakeMigrationClient(this);
    this.clients.push(client);
    return client;
  }
}

class FakeMigrationClient implements MigrationClient {
  readonly commands: string[] = [];
  released = false;
  #pendingLedger: { name: string; checksum: string } | undefined;

  constructor(private readonly provider: FakeMigrationProvider) {}

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.commands.push(text.trim());
    if (text.trim() === this.provider.failSql) throw new Error('injected SQL failure');
    if (text.includes('pg_advisory_unlock')) {
      return result([{ unlocked: true }]) as unknown as QueryResult<R>;
    }
    if (text.includes('SELECT name, checksum, applied_at')) {
      return result(
        [...this.provider.ledger.entries()]
          .sort(([left], [right]) => left.localeCompare(right, 'en'))
          .map(([name, migration]) => ({
            name,
            checksum: migration.checksum,
            applied_at: migration.appliedAt,
          })),
      ) as unknown as QueryResult<R>;
    }
    if (text.includes('INSERT INTO schema_migrations')) {
      const name = values?.[0];
      const checksum = values?.[1];
      if (typeof name !== 'string' || typeof checksum !== 'string') {
        throw new Error('invalid fake ledger insert');
      }
      this.#pendingLedger = { name, checksum };
    } else if (text === 'COMMIT') {
      if (this.#pendingLedger !== undefined) {
        this.provider.ledger.set(this.#pendingLedger.name, {
          checksum: this.#pendingLedger.checksum,
          appliedAt: new Date('2026-01-01T00:00:00.000Z'),
        });
        this.#pendingLedger = undefined;
      }
    } else if (text === 'ROLLBACK') {
      this.#pendingLedger = undefined;
    }
    return result<R>([]);
  }

  release(): void {
    this.released = true;
  }
}

async function migrations(
  files: readonly (readonly [name: string, body: string])[],
): Promise<string> {
  const directory = await makeDirectory();
  await Promise.all(files.map(async ([name, body]) => await writeMigration(directory, name, body)));
  return directory;
}

async function makeDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pa-sql-migrations-'));
  temporaryDirectories.push(directory);
  return directory;
}

async function writeMigration(directory: string, name: string, body: string): Promise<void> {
  await writeFile(directory + '/' + name, `BEGIN;\n${body}\nCOMMIT;\n`, 'utf8');
}

function result<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
  return {
    command: 'SELECT',
    rowCount: rows.length,
    oid: 0,
    fields: [],
    rows,
  };
}
