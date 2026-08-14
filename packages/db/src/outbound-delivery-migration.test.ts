import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

const upSql = await readFile(
  new URL('../migrations/0007_durable_outbound_delivery.up.sql', import.meta.url),
  'utf8',
);
const downSql = await readFile(
  new URL('../migrations/0007_durable_outbound_delivery.down.sql', import.meta.url),
  'utf8',
);

function compact(sql: string): string {
  return sql.replaceAll(/\s+/g, ' ').trim();
}

function tableBody(table: string): string {
  const body = upSql.match(new RegExp(`CREATE TABLE ${table} \\(([\\s\\S]*?)\\n\\);`))?.[1];
  if (body === undefined) throw new Error(`Migration table ${table} was not found`);
  return compact(body);
}

describe('durable outbound delivery migration static contract', () => {
  it('locks and refuses an unsafe upgrade or downgrade with message state', () => {
    expect(upSql.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(downSql.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    for (const sql of [upSql, downSql]) {
      expect(compact(sql)).toContain(
        'LOCK TABLE inbound_events, outbound_messages, delivery_attempts, onboarding_outbound_messages IN ACCESS EXCLUSIVE MODE',
      );
      expect(sql).toContain('IF EXISTS (SELECT 1 FROM inbound_events LIMIT 1)');
      expect(sql).toContain('OR EXISTS (SELECT 1 FROM outbound_messages LIMIT 1)');
      expect(sql).toContain('OR EXISTS (SELECT 1 FROM onboarding_outbound_messages LIMIT 1)');
    }
  });

  it('persists the authenticated adapter route on inbound events', () => {
    const sql = compact(upSql);
    expect(sql).toContain('ADD COLUMN adapter_id text NOT NULL');
    expect(sql).toContain('ADD COLUMN adapter_version text NOT NULL');
    expect(sql).toContain(
      'UNIQUE (household_id, id, message_id, channel, adapter_id, adapter_version)',
    );
  });

  it('keeps reply text only in messages and binds every delivery coordinate', () => {
    const outbound = tableBody('outbound_messages');
    expect(outbound).not.toMatch(/payload_ciphertext|body_ciphertext/);
    expect(outbound).toContain('response_message_id uuid NOT NULL');
    expect(outbound).toContain('target_account_id_ciphertext bytea NOT NULL');
    expect(outbound).toContain('target_external_user_id_ciphertext bytea NOT NULL');
    expect(outbound).toContain('business_fingerprint text NOT NULL');
    expect(outbound).toContain('content_fingerprint text NOT NULL');
    expect(outbound).toContain(
      'FOREIGN KEY (household_id, source_inbound_message_id, member_id, binding_id) REFERENCES messages (household_id, id, member_id, channel_identity_id)',
    );
    expect(outbound).toContain(
      'FOREIGN KEY (household_id, response_message_id, member_id, binding_id) REFERENCES messages (household_id, id, member_id, channel_identity_id)',
    );
    expect(outbound).toContain(
      'FOREIGN KEY ( household_id, source_inbound_event_id, source_inbound_message_id, channel, adapter_id, adapter_version ) REFERENCES inbound_events',
    );
  });

  it('models leased/sending fencing and uncertain or blocked terminal outcomes', () => {
    const outbound = tableBody('outbound_messages');
    for (const status of [
      'pending',
      'leased',
      'sending',
      'retry_wait',
      'delivered',
      'failed_permanent',
      'blocked',
      'send_uncertain',
    ]) {
      expect(outbound).toContain(`'${status}'`);
    }
    expect(outbound).toContain('lease_outbox_event_id uuid');
    expect(outbound).toContain('lease_consumer_name text');
    expect(outbound).toContain('lease_owner text');
    expect(outbound).toContain('lease_token text');
    expect(outbound).toContain('lease_expires_at timestamptz');
    expect(outbound).toContain("lease_token IS NULL OR lease_token ~ '^[0-9a-f]{64}$'");
    expect(outbound).not.toContain('MATCH FULL');

    const attempts = tableBody('delivery_attempts');
    expect(attempts).toContain("'uncertain'");
    expect(attempts).toContain("'blocked'");
    expect(attempts).toContain('trigger_outbox_event_id uuid NOT NULL');
    expect(attempts).toContain('attempt_number integer NOT NULL');
    expect(attempts).toContain('lease_token text NOT NULL');
    expect(attempts).toContain(
      'UNIQUE (household_id, outbound_message_id, attempt_number, lease_token)',
    );
  });

  it('gives onboarding the same route version and fenced ambiguous-send states', () => {
    const sql = compact(upSql);
    expect(sql).toContain(
      'ALTER TABLE onboarding_outbound_messages ADD COLUMN adapter_id text NOT NULL, ADD COLUMN adapter_version text NOT NULL',
    );
    expect(sql).toContain("'sending'");
    expect(sql).toContain("'retry_wait'");
    expect(sql).toContain("'send_uncertain'");
    expect(sql).toContain('DROP CONSTRAINT onboarding_outbound_attempt_count_check');
    expect(downSql).toContain('ADD CONSTRAINT onboarding_outbound_attempt_count_check');
  });
});

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];

describe.skipIf(liveDatabaseUrl === undefined)(
  'durable outbound delivery migration on PostgreSQL',
  () => {
    it('applies on an empty messaging boundary and rolls back only while still empty', async () => {
      if (liveDatabaseUrl === undefined) throw new Error('database URL disappeared');
      const client = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_outbound_migration_${randomBytes(8).toString('hex')}`;
      const quoted = `"${schema}"`;
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA ${quoted}`);
        await client.query(`SET search_path TO ${quoted}`);
        for (const filename of [
          '0001_trusted_text_foundation.up.sql',
          '0002_transactional_outbox.up.sql',
          '0003_household_governance.up.sql',
          '0004_channel_ingress.up.sql',
          '0005_outbox_delivery_reconciliation.up.sql',
          '0006_outbox_consumer_failures.up.sql',
          '0007_durable_outbound_delivery.up.sql',
        ]) {
          await client.query(
            await readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8'),
          );
        }
        const columns = await client.query<{ column_name: string }>(
          `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = 'outbound_messages'`,
          [schema],
        );
        const names = columns.rows.map((row) => row.column_name);
        expect(names).toContain('response_message_id');
        expect(names).toContain('lease_token');
        expect(names).not.toContain('payload_ciphertext');

        await client.query(downSql);
        const legacyColumns = await client.query<{ column_name: string }>(
          `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = 'outbound_messages'`,
          [schema],
        );
        expect(legacyColumns.rows.map((row) => row.column_name)).toContain('payload_ciphertext');
      } finally {
        await client.query('SET search_path TO public');
        await client.query(`DROP SCHEMA IF EXISTS ${quoted} CASCADE`);
        await client.end();
      }
    });
  },
);
