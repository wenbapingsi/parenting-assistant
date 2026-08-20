import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  PgChannelWebhookSecurityEventRecorder,
  type Queryable,
  type TransactionPort,
} from './index.js';

const configuredLiveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim();
const liveDatabaseUrl = configuredLiveDatabaseUrl === '' ? undefined : configuredLiveDatabaseUrl;
const foundationUp = await migration('0001_trusted_text_foundation.up.sql');
const foundationDown = await migration('0001_trusted_text_foundation.down.sql');
const securityUp = await migration('0009_channel_webhook_security_events.up.sql');
const securityDown = await migration('0009_channel_webhook_security_events.down.sql');

describe.skipIf(liveDatabaseUrl === undefined)(
  'channel webhook security event aggregates on PostgreSQL',
  () => {
    it('atomically aggregates concurrent rejections and blocks a non-empty downgrade', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const first = new Client({ connectionString: liveDatabaseUrl });
      const second = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_webhook_security_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      await Promise.all([first.connect(), second.connect()]);
      try {
        await first.query(`CREATE SCHEMA ${quotedSchema}`);
        await Promise.all([
          first.query(`SET search_path TO ${quotedSchema}`),
          second.query(`SET search_path TO ${quotedSchema}`),
        ]);
        await first.query(foundationUp);
        await first.query(securityUp);

        const firstRecorder = new PgChannelWebhookSecurityEventRecorder({
          transactionPort: new ClientTransactionPort(first),
        });
        const secondRecorder = new PgChannelWebhookSecurityEventRecorder({
          transactionPort: new ClientTransactionPort(second),
        });
        for (let round = 0; round < 5; round += 1) {
          await Promise.all([
            firstRecorder.recordRejected({
              channel: 'mock_wechat',
              adapterId: 'mock_wechat',
              reasonCode: 'INVALID_SIGNATURE',
            }),
            secondRecorder.recordRejected({
              channel: 'mock_wechat',
              adapterId: 'mock_wechat',
              reasonCode: 'INVALID_SIGNATURE',
            }),
          ]);
        }

        const aggregate = await first.query<{
          channel: string;
          adapter_id: string;
          reason_code: string;
          bucket_started_at: Date;
          occurrence_count: string;
          first_seen_at: Date;
          last_seen_at: Date;
        }>(
          `SELECT channel, adapter_id, reason_code, bucket_started_at,
                  occurrence_count::text AS occurrence_count,
                  first_seen_at, last_seen_at
           FROM channel_webhook_security_events
           ORDER BY bucket_started_at`,
        );
        expect(aggregate.rows).not.toHaveLength(0);
        // A run beginning immediately before a minute boundary may correctly
        // create two buckets; it must still create at most one row per minute.
        expect(aggregate.rows.length).toBeLessThanOrEqual(2);
        expect(
          aggregate.rows.reduce((total, row) => total + BigInt(row.occurrence_count), 0n),
        ).toBe(10n);
        for (const row of aggregate.rows) {
          expect(row).toMatchObject({
            channel: 'mock_wechat',
            adapter_id: 'mock_wechat',
            reason_code: 'INVALID_SIGNATURE',
          });
          expect(row.bucket_started_at.valueOf() % 60_000).toBe(0);
          expect(row.first_seen_at.valueOf()).toBeLessThanOrEqual(row.last_seen_at.valueOf());
        }
        expect(new Set(aggregate.rows.map((row) => row.bucket_started_at.toISOString())).size).toBe(
          aggregate.rows.length,
        );

        const downgradeFailure = await captureDatabaseError(first.query(securityDown));
        expect(downgradeFailure).toMatchObject({ code: '55000' });
        await first.query('ROLLBACK');
        await first.query('TRUNCATE channel_webhook_security_events');
        await first.query(securityDown);
        await first.query(foundationDown);
      } finally {
        await Promise.all([first.query('ROLLBACK'), second.query('ROLLBACK')]);
        await Promise.all([
          first.query('SET search_path TO public'),
          second.query('SET search_path TO public'),
        ]);
        await first.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await Promise.all([first.end(), second.end()]);
      }
    });
  },
);

class ClientTransactionPort implements TransactionPort {
  constructor(private readonly client: Client) {}

  async withTransaction<T>(
    operation: (transaction: Queryable) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    throwIfAborted(signal);
    await this.client.query('BEGIN');
    try {
      const result = await operation(this.client);
      throwIfAborted(signal);
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw signal.reason;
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
