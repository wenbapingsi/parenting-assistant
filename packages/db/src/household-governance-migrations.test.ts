import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

const foundationUp = await migration('0001_trusted_text_foundation.up.sql');
const foundationDown = await migration('0001_trusted_text_foundation.down.sql');
const outboxUp = await migration('0002_transactional_outbox.up.sql');
const outboxDown = await migration('0002_transactional_outbox.down.sql');
const governanceUp = await migration('0003_household_governance.up.sql');
const governanceDown = await migration('0003_household_governance.down.sql');

describe('household governance migration static contract', () => {
  it('terminates every PL/pgSQL block body before its dollar quote', () => {
    expect(governanceUp).not.toMatch(/\bEND\s*\n\$(?:migration|function)\$/u);
    expect(governanceDown).not.toMatch(/\bEND\s*\n\$(?:migration|function)\$/u);
    expect(governanceUp.match(/\bEND;\s*\n\$(?:migration|function)\$/gu)).toHaveLength(3);
    expect(governanceDown.match(/\bEND;\s*\n\$migration\$/gu)).toHaveLength(1);
  });
  it('is transaction-bounded and structurally reversible', () => {
    expect(governanceUp.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(governanceDown.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);

    const createdTables = captures(governanceUp, /CREATE TABLE\s+([a-z_]+)/g);
    const droppedTables = captures(governanceDown, /DROP TABLE IF EXISTS\s+([a-z_]+)/g);
    expect(createdTables).toEqual([
      'household_initializations',
      'household_invitations',
      'invitation_redemptions',
      'login_handoffs',
      'management_sessions',
    ]);
    expect(droppedTables).toEqual(createdTables.toReversed());

    const createdIndexes = captures(governanceUp, /CREATE INDEX\s+([a-z_]+)/g);
    const droppedIndexes = captures(governanceDown, /DROP INDEX IF EXISTS\s+([a-z_]+)/g);
    expect(droppedIndexes).toEqual(createdIndexes.toReversed());
    expect(governanceUp).toContain('CREATE FUNCTION pa_revoke_member_access()');
    expect(governanceDown).toContain('DROP FUNCTION IF EXISTS pa_revoke_member_access();');
  });

  it('locks the bootstrap foundation before checking emptiness in one fixed order', () => {
    expect(lockedTables(governanceUp)).toEqual([
      'households',
      'users',
      'household_memberships',
      'channel_identities',
      'children',
    ]);
    expect(lockedTables(governanceDown)).toEqual([
      'households',
      'users',
      'household_memberships',
      'channel_identities',
      'children',
      'household_initializations',
      'household_invitations',
      'invitation_redemptions',
      'login_handoffs',
      'management_sessions',
    ]);
    expect(governanceUp.indexOf('LOCK TABLE')).toBeLessThan(governanceUp.indexOf('DO $migration$'));
    expect(governanceDown.indexOf('LOCK TABLE')).toBeLessThan(
      governanceDown.indexOf('DO $migration$'),
    );
  });

  it('uses UUIDv7, UTC timestamps, version checks, and household-bound foreign keys', () => {
    for (const table of [
      'household_invitations',
      'invitation_redemptions',
      'login_handoffs',
      'management_sessions',
    ]) {
      expect(governanceUp).toMatch(
        new RegExp(
          `CREATE TABLE ${table} \\([\\s\\S]*?id uuid PRIMARY KEY CONSTRAINT [a-z0-9_]+ CHECK \\(pa_is_uuid_v7\\(id\\)\\)`,
        ),
      );
    }
    expect(governanceUp).not.toMatch(/\btimestamp\b/i);
    expect(compact(governanceUp)).toContain(
      'FOREIGN KEY (household_id, member_id) REFERENCES household_memberships (household_id, user_id)',
    );
    expect(compact(governanceUp)).toContain(
      'CONSTRAINT channel_identities_governance_member_unique UNIQUE (household_id, user_id, id)',
    );
    expect(compact(governanceUp)).toContain(
      'FOREIGN KEY (household_id, member_id, binding_id) REFERENCES channel_identities (household_id, user_id, id)',
    );
    expect(governanceUp).toContain('version integer NOT NULL CHECK (version > 0)');
    expect(governanceUp).toContain(
      'membership_version integer NOT NULL CHECK (membership_version > 0)',
    );
  });

  it('removes plaintext channel locators and requires protected values plus keyed fingerprints', () => {
    const sql = compact(governanceUp);
    expect(sql).toContain('DROP COLUMN account_id');
    expect(sql).toContain('DROP COLUMN external_user_fingerprint');
    expect(sql).toContain('ADD COLUMN account_id_ciphertext bytea NOT NULL');
    expect(sql).toContain('ADD COLUMN address_fingerprint text NOT NULL');
    expect(sql).toContain(
      'ADD CONSTRAINT channel_identities_address_unique UNIQUE (channel, address_fingerprint)',
    );
    expect(governanceUp).toContain('stage and explicitly re-protect legacy data before migration');
    expect(governanceDown).toContain('protected governance data must be explicitly staged');
  });

  it('encrypts the initialization payload fingerprint and refuses every non-empty legacy foundation', () => {
    const sql = compact(governanceUp);
    expect(sql).toContain('payload_fingerprint_ciphertext bytea NOT NULL');
    expect(sql).not.toMatch(/\bpayload_fingerprint text\b/u);
    expect(sql).toContain('octet_length(payload_fingerprint_ciphertext) BETWEEN 1 AND 4096');
    expect(sql).toContain('EXISTS (SELECT 1 FROM households LIMIT 1)');
    expect(sql).toContain('EXISTS (SELECT 1 FROM users LIMIT 1)');
    expect(sql).toContain('EXISTS (SELECT 1 FROM household_memberships LIMIT 1)');
    expect(sql).toContain('EXISTS (SELECT 1 FROM channel_identities LIMIT 1)');
    expect(sql).toContain('EXISTS (SELECT 1 FROM children LIMIT 1)');
    expect(sql).not.toContain("relationship text NOT NULL DEFAULT 'other_caregiver'");
    expect(governanceUp).toContain('0003 is bootstrap-only');
  });

  it('invalidates all member credentials inside the membership revocation transaction', () => {
    const triggerBody = governanceUp.match(
      /CREATE FUNCTION pa_revoke_member_access\(\)([\s\S]*?)CREATE TRIGGER revoke_member_access/,
    )?.[1];
    expect(triggerBody).toBeDefined();
    expect(triggerBody).toContain('UPDATE channel_identities');
    expect(triggerBody).toContain('UPDATE login_handoffs');
    expect(triggerBody).toContain('UPDATE management_sessions');
    expect(triggerBody).toContain('household_id = NEW.household_id');
    expect(triggerBody).toContain('user_id = NEW.user_id');
    expect(triggerBody).toContain('member_id = NEW.user_id');
    expect(governanceUp).toContain('AFTER UPDATE OF status ON household_memberships');
  });
});

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];

describe.skipIf(liveDatabaseUrl === undefined)(
  'household governance migration on PostgreSQL',
  () => {
    it('applies, cascades revocation, and rolls back in an isolated schema', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const client = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_governance_migration_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA ${quotedSchema}`);
        await client.query(`SET search_path TO ${quotedSchema}`);
        await client.query(foundationUp);
        await client.query(outboxUp);
        await client.query(governanceUp);

        const columns = await client.query<{ column_name: string }>(
          `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = 'channel_identities'`,
          [schema],
        );
        expect(columns.rows.map((row) => row.column_name)).not.toContain('account_id');
        expect(columns.rows.map((row) => row.column_name)).toContain('account_id_ciphertext');

        await seedRevocableAccess(client);
        await expectMismatchedBindingCredentialsRejected(client);
        await client.query(
          `UPDATE household_memberships
         SET status = 'revoked', version = version + 1,
             revoked_at = '2026-08-14T05:05:00.000Z'
         WHERE household_id = '00000000-0000-7000-8000-000000000001'
           AND user_id = '00000000-0000-7000-8000-000000000002'`,
        );
        for (const table of ['channel_identities', 'login_handoffs', 'management_sessions']) {
          const state = await client.query<{ status: string; revoked_at: Date | null }>(
            `SELECT status, revoked_at FROM ${table}
           WHERE household_id = '00000000-0000-7000-8000-000000000001'`,
          );
          expect(state.rows).toHaveLength(1);
          expect(state.rows[0]).toMatchObject({ status: 'revoked' });
          expect(state.rows[0]?.revoked_at).not.toBeNull();
        }

        await client.query('TRUNCATE households, users CASCADE');
        await client.query(governanceDown);
        await client.query(outboxDown);
        await client.query(foundationDown);
        const remaining = await client.query<{ table_name: string }>(
          `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = $1 AND table_type = 'BASE TABLE'`,
          [schema],
        );
        expect(remaining.rows).toEqual([]);
      } finally {
        await client.query('ROLLBACK');
        await client.query('SET search_path TO public');
        await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await client.end();
      }
    });

    it('refuses a non-empty 0001 foundation instead of inventing relationship or membership state', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const client = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_governance_legacy_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA ${quotedSchema}`);
        await client.query(`SET search_path TO ${quotedSchema}`);
        await client.query(foundationUp);
        await client.query(
          `INSERT INTO households (id)
           VALUES ('00000000-0000-7000-8000-000000000001');
           INSERT INTO users (id)
           VALUES ('00000000-0000-7000-8000-000000000002');
           INSERT INTO household_memberships
             (id, household_id, user_id, roles, status, revoked_at)
           VALUES
             ('00000000-0000-7000-8000-000000000003',
              '00000000-0000-7000-8000-000000000001',
              '00000000-0000-7000-8000-000000000002',
              ARRAY[]::text[], 'revoked', NULL)`,
        );

        const error = await captureDatabaseError(client.query(governanceUp));
        expect(error).toMatchObject({ code: 'P0001' });
        expect(String((error as { message?: unknown }).message)).toContain(
          '0003 is bootstrap-only',
        );
        await client.query('ROLLBACK');

        const relationship = await client.query<{ column_name: string }>(
          `SELECT column_name
           FROM information_schema.columns
           WHERE table_schema = $1
             AND table_name = 'household_memberships'
             AND column_name = 'relationship'`,
          [schema],
        );
        expect(relationship.rows).toEqual([]);
      } finally {
        await client.query('ROLLBACK');
        await client.query('SET search_path TO public');
        await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await client.end();
      }
    });

    it('waits for a concurrent legacy writer before deciding whether upgrade is safe', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const writer = new Client({ connectionString: liveDatabaseUrl });
      const migrator = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_governance_up_race_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      await Promise.all([writer.connect(), migrator.connect()]);
      try {
        await writer.query(`CREATE SCHEMA ${quotedSchema}`);
        await Promise.all([
          writer.query(`SET search_path TO ${quotedSchema}`),
          migrator.query(`SET search_path TO ${quotedSchema}`),
        ]);
        await migrator.query(foundationUp);
        await migrator.query(outboxUp);

        await writer.query('BEGIN');
        await writer.query(
          `INSERT INTO households (id)
             VALUES ('00000000-0000-7000-8000-000000000001')`,
        );
        const migratorPid = await backendPid(migrator);
        const migrationOutcome = captureDatabaseError(migrator.query(governanceUp));

        await waitUntilBlockedByAnotherBackend(writer, migratorPid);
        await writer.query('COMMIT');

        const error = await migrationOutcome;
        expect(error).toMatchObject({ code: 'P0001' });
        await migrator.query('ROLLBACK');
        const relationship = await migrator.query<{ column_name: string }>(
          `SELECT column_name
             FROM information_schema.columns
             WHERE table_schema = $1
               AND table_name = 'household_memberships'
               AND column_name = 'relationship'`,
          [schema],
        );
        expect(relationship.rows).toEqual([]);
      } finally {
        await Promise.all([writer.query('ROLLBACK'), migrator.query('ROLLBACK')]);
        await Promise.all([
          writer.query('SET search_path TO public'),
          migrator.query('SET search_path TO public'),
        ]);
        await writer.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await Promise.all([writer.end(), migrator.end()]);
      }
    }, 15_000);

    it('waits for a concurrent writer before deciding whether bootstrap rollback is safe', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const writer = new Client({ connectionString: liveDatabaseUrl });
      const migrator = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_governance_down_race_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      await Promise.all([writer.connect(), migrator.connect()]);
      try {
        await writer.query(`CREATE SCHEMA ${quotedSchema}`);
        await Promise.all([
          writer.query(`SET search_path TO ${quotedSchema}`),
          migrator.query(`SET search_path TO ${quotedSchema}`),
        ]);
        await migrator.query(foundationUp);
        await migrator.query(outboxUp);
        await migrator.query(governanceUp);

        await writer.query('BEGIN');
        await writer.query(
          `INSERT INTO households (id)
             VALUES ('00000000-0000-7000-8000-000000000001')`,
        );
        const migratorPid = await backendPid(migrator);
        const migrationOutcome = captureDatabaseError(migrator.query(governanceDown));

        await waitUntilBlockedByAnotherBackend(writer, migratorPid);
        await writer.query('COMMIT');

        const error = await migrationOutcome;
        expect(error).toMatchObject({ code: 'P0001' });
        await migrator.query('ROLLBACK');
        const relationship = await migrator.query<{ column_name: string }>(
          `SELECT column_name
             FROM information_schema.columns
             WHERE table_schema = $1
               AND table_name = 'household_memberships'
               AND column_name = 'relationship'`,
          [schema],
        );
        expect(relationship.rows).toEqual([{ column_name: 'relationship' }]);
      } finally {
        await Promise.all([writer.query('ROLLBACK'), migrator.query('ROLLBACK')]);
        await Promise.all([
          writer.query('SET search_path TO public'),
          migrator.query('SET search_path TO public'),
        ]);
        await writer.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await Promise.all([writer.end(), migrator.end()]);
      }
    }, 15_000);
  },
);

async function migration(filename: string): Promise<string> {
  return readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8');
}

function captures(sql: string, pattern: RegExp): string[] {
  return [...sql.matchAll(pattern)].map((match) => {
    const value = match[1];
    if (value === undefined) throw new Error('Invalid static migration capture');
    return value;
  });
}

function compact(sql: string): string {
  return sql.replaceAll(/\s+/g, ' ').trim();
}

function lockedTables(sql: string): string[] {
  const tableList = sql.match(/LOCK TABLE\s+([\s\S]*?)\s+IN ACCESS EXCLUSIVE MODE;/u)?.[1];
  if (tableList === undefined) throw new Error('Migration must acquire bootstrap table locks');
  return tableList.split(',').map((table) => table.trim());
}

async function captureDatabaseError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}

async function backendPid(client: Client): Promise<number> {
  const result = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
  const pid = result.rows[0]?.pid;
  if (pid === undefined) throw new Error('PostgreSQL did not return a backend PID');
  return pid;
}

async function waitUntilBlockedByAnotherBackend(observer: Client, backend: number): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await observer.query<{ blocked: boolean }>(
      'SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked',
      [backend],
    );
    if (result.rows[0]?.blocked === true) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`PostgreSQL backend ${backend} did not wait for the concurrent writer`);
}

async function seedRevocableAccess(client: Client): Promise<void> {
  await client.query(
    `INSERT INTO households (id) VALUES ('00000000-0000-7000-8000-000000000001');
     INSERT INTO users (id) VALUES ('00000000-0000-7000-8000-000000000002');
     INSERT INTO household_memberships
       (id, household_id, user_id, roles, relationship)
     VALUES
       ('00000000-0000-7000-8000-000000000003',
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-000000000002',
        ARRAY['caregiver'], 'other_caregiver');
     INSERT INTO channel_identities
       (id, household_id, user_id, channel, account_id_ciphertext,
        external_user_id_ciphertext, address_fingerprint)
     VALUES
       ('00000000-0000-7000-8000-000000000004',
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-000000000002',
        'mock', decode('01', 'hex'), decode('02', 'hex'),
        'opaque-keyed-fingerprint');
     INSERT INTO login_handoffs
       (id, household_id, member_id, binding_id, token_hash, membership_version,
        status, expires_at, created_at)
     VALUES
       ('00000000-0000-7000-8000-000000000005',
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-000000000002',
        '00000000-0000-7000-8000-000000000004',
        repeat('a', 64), 1, 'active',
        '2026-08-14T05:10:00.000Z', '2026-08-14T05:00:00.000Z');
     INSERT INTO management_sessions
       (id, household_id, member_id, binding_id, token_hash, csrf_token_hash,
        membership_version, status, expires_at, created_at)
     VALUES
       ('00000000-0000-7000-8000-000000000006',
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-000000000002',
        '00000000-0000-7000-8000-000000000004',
        repeat('b', 64), repeat('c', 64), 1, 'active',
        '2026-08-14T05:15:00.000Z', '2026-08-14T05:00:00.000Z');`,
  );
}

async function expectMismatchedBindingCredentialsRejected(client: Client): Promise<void> {
  await client.query(
    `INSERT INTO users (id) VALUES ('00000000-0000-7000-8000-000000000007');
     INSERT INTO household_memberships
       (id, household_id, user_id, roles, relationship)
     VALUES
       ('00000000-0000-7000-8000-000000000008',
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-000000000007',
        ARRAY['caregiver'], 'relative');`,
  );

  const handoffError = await captureDatabaseError(
    client.query(
      `INSERT INTO login_handoffs
         (id, household_id, member_id, binding_id, token_hash, membership_version,
          status, expires_at, created_at)
       VALUES
         ('00000000-0000-7000-8000-000000000009',
          '00000000-0000-7000-8000-000000000001',
          '00000000-0000-7000-8000-000000000007',
          '00000000-0000-7000-8000-000000000004',
          repeat('d', 64), 1, 'active',
          '2026-08-14T05:10:00.000Z', '2026-08-14T05:00:00.000Z')`,
    ),
  );
  expect(handoffError).toMatchObject({
    code: '23503',
    constraint: 'login_handoffs_binding_member_fk',
  });

  const sessionError = await captureDatabaseError(
    client.query(
      `INSERT INTO management_sessions
         (id, household_id, member_id, binding_id, token_hash, csrf_token_hash,
          membership_version, status, expires_at, created_at)
       VALUES
         ('00000000-0000-7000-8000-000000000010',
          '00000000-0000-7000-8000-000000000001',
          '00000000-0000-7000-8000-000000000007',
          '00000000-0000-7000-8000-000000000004',
          repeat('e', 64), repeat('f', 64), 1, 'active',
          '2026-08-14T05:15:00.000Z', '2026-08-14T05:00:00.000Z')`,
    ),
  );
  expect(sessionError).toMatchObject({
    code: '23503',
    constraint: 'management_sessions_binding_member_fk',
  });
}
