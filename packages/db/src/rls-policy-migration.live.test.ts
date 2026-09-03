import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;
const migrationNames = Object.freeze([
  '0001_trusted_text_foundation.up.sql',
  '0002_transactional_outbox.up.sql',
  '0003_household_governance.up.sql',
  '0004_channel_ingress.up.sql',
  '0005_outbox_delivery_reconciliation.up.sql',
  '0006_outbox_consumer_failures.up.sql',
  '0007_durable_outbound_delivery.up.sql',
  '0008_runtime_recovery_and_operator_repairs.up.sql',
  '0009_channel_webhook_security_events.up.sql',
  '0010_runtime_roles_and_rls_expand.up.sql',
]);
const migrations = await Promise.all(migrationNames.map(migration));
const expandUp = migrations.at(-1);
const expandDown = await migration('0010_runtime_roles_and_rls_expand.down.sql');

describe.skipIf(liveDatabaseUrl === undefined)('RLS expand checkpoint on PostgreSQL', () => {
  it('installs the inactive matrix, rolls it back, and blocks teardown after RLS activation', async () => {
    if (liveDatabaseUrl === undefined || expandUp === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }
    const client = new Client({ connectionString: liveDatabaseUrl });
    const schema = `pa_rls_expand_${randomBytes(8).toString('hex')}`;
    const quotedSchema = `"${schema}"`;
    await client.connect();
    try {
      await client.query(`CREATE SCHEMA ${quotedSchema}`);
      await client.query(`SET search_path TO ${quotedSchema}`);
      for (const sql of migrations) await client.query(sql);

      await expectPolicyInventory(client, schema, 30);
      const inactive = await client.query<{ inactive_count: string }>(
        `SELECT count(*)::text AS inactive_count
         FROM pg_catalog.pg_class AS relation
         JOIN pg_catalog.pg_namespace AS namespace
           ON namespace.oid = relation.relnamespace
         WHERE namespace.nspname = $1
           AND relation.relkind IN ('r', 'p')
           AND NOT relation.relrowsecurity
           AND NOT relation.relforcerowsecurity`,
        [schema],
      );
      expect(inactive.rows[0]?.inactive_count).toBe('25');
      await expectValidatedMessageConstraints(client, schema);

      const absentScope = await client.query<{ household_id: string | null }>(
        `SELECT pa_current_household_id()::text AS household_id`,
      );
      expect(absentScope.rows[0]?.household_id).toBeNull();
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.household_id', $1, true)`, [
        '00000000-0000-7000-8000-000000000001',
      ]);
      const validScope = await client.query<{ household_id: string | null }>(
        `SELECT pa_current_household_id()::text AS household_id`,
      );
      expect(validScope.rows[0]?.household_id).toBe('00000000-0000-7000-8000-000000000001');
      await client.query('ROLLBACK');

      await client.query(expandDown);
      await expectPolicyInventory(client, schema, 0);
      const helperAfterDown = await client.query<{ function_count: string }>(
        `SELECT count(*)::text AS function_count
         FROM pg_catalog.pg_proc AS procedure
         JOIN pg_catalog.pg_namespace AS namespace
           ON namespace.oid = procedure.pronamespace
         WHERE namespace.nspname = $1
           AND procedure.proname = 'pa_current_household_id'`,
        [schema],
      );
      expect(helperAfterDown.rows[0]?.function_count).toBe('0');
      await expectValidatedMessageConstraints(client, schema);

      await client.query(expandUp);
      await client.query('ALTER TABLE households ENABLE ROW LEVEL SECURITY');
      const downgradeFailure = await captureDatabaseError(client.query(expandDown));
      expect(downgradeFailure).toMatchObject({ code: '55000' });
      await client.query('ROLLBACK');
      await expectPolicyInventory(client, schema, 30);
    } finally {
      await client.query('ROLLBACK');
      await client.query('SET search_path TO public');
      await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
      await client.end();
    }
  });
});

async function expectPolicyInventory(
  client: Client,
  schema: string,
  expectedCount: number,
): Promise<void> {
  const policies = await client.query<{ policy_count: string }>(
    `SELECT count(*)::text AS policy_count
     FROM pg_catalog.pg_policies
     WHERE schemaname = $1
       AND policyname LIKE 'pa_%'`,
    [schema],
  );
  expect(policies.rows[0]?.policy_count).toBe(String(expectedCount));
}

async function expectValidatedMessageConstraints(client: Client, schema: string): Promise<void> {
  const constraints = await client.query<{ conname: string; convalidated: boolean }>(
    `SELECT boundary.conname, boundary.convalidated
     FROM pg_catalog.pg_constraint AS boundary
     JOIN pg_catalog.pg_class AS relation
       ON relation.oid = boundary.conrelid
     JOIN pg_catalog.pg_namespace AS namespace
       ON namespace.oid = relation.relnamespace
     WHERE namespace.nspname = $1
       AND relation.relname = 'messages'
       AND boundary.conname = ANY($2::text[])
     ORDER BY boundary.conname`,
    [schema, ['message_channel_identity_member_fk', 'message_conversation_member_fk']],
  );
  expect(constraints.rows).toEqual([
    { conname: 'message_channel_identity_member_fk', convalidated: true },
    { conname: 'message_conversation_member_fk', convalidated: true },
  ]);
}

async function migration(filename: string): Promise<string> {
  return readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8');
}

async function captureDatabaseError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}
