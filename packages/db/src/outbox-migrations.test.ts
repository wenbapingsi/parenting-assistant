import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  IdempotentOutboxConsumer,
  OutboxIdempotencyConflictError,
  OutboxRepository,
  type HouseholdTransactionPort,
  type Queryable,
  type TransactionPort,
} from './index.js';

const foundationUp = await readFile(
  new URL('../migrations/0001_trusted_text_foundation.up.sql', import.meta.url),
  'utf8',
);
const foundationDown = await readFile(
  new URL('../migrations/0001_trusted_text_foundation.down.sql', import.meta.url),
  'utf8',
);
const outboxUp = await readFile(
  new URL('../migrations/0002_transactional_outbox.up.sql', import.meta.url),
  'utf8',
);
const outboxDown = await readFile(
  new URL('../migrations/0002_transactional_outbox.down.sql', import.meta.url),
  'utf8',
);
const reconciliationUp = await readFile(
  new URL('../migrations/0005_outbox_delivery_reconciliation.up.sql', import.meta.url),
  'utf8',
);
const reconciliationDown = await readFile(
  new URL('../migrations/0005_outbox_delivery_reconciliation.down.sql', import.meta.url),
  'utf8',
);
const consumerFailuresUp = await readFile(
  new URL('../migrations/0006_outbox_consumer_failures.up.sql', import.meta.url),
  'utf8',
);
const consumerFailuresDown = await readFile(
  new URL('../migrations/0006_outbox_consumer_failures.down.sql', import.meta.url),
  'utf8',
);

function compactSql(sql: string): string {
  return sql.replaceAll(/\s+/g, ' ').trim();
}

describe('transactional outbox migration static contract', () => {
  it('is transaction-bounded and restores its added objects on rollback', () => {
    expect(outboxUp.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(outboxDown.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(outboxUp).toContain('CREATE TABLE outbox_consumptions');
    expect(outboxDown).toContain('DROP TABLE IF EXISTS outbox_consumptions');

    for (const column of [
      'queue_name',
      'idempotency_key',
      'payload_fingerprint',
      'max_attempts',
      'lease_owner',
      'lease_token',
      'last_error_summary',
      'last_failed_at',
      'updated_at',
    ]) {
      expect(outboxUp).toMatch(new RegExp(`ADD COLUMN ${column}\\b`));
      expect(outboxDown).toMatch(new RegExp(`DROP COLUMN ${column}\\b`));
    }
  });

  it('enforces household idempotency, bounded attempts, and coherent terminal states', () => {
    const sql = compactSql(outboxUp);
    expect(sql).toContain(
      'CONSTRAINT outbox_events_idempotency_unique UNIQUE (household_id, idempotency_key)',
    );
    expect(sql).toContain("'retry_wait', 'dead', 'failed_permanent'");
    expect(sql).toContain('CHECK (max_attempts BETWEEN 1 AND 25)');
    expect(sql).toContain('CHECK (attempt_count <= max_attempts)');
    expect(sql).toContain("status IN ('pending', 'retry_wait') AND attempt_count < max_attempts");
    expect(sql).toContain("status = 'dead' AND attempt_count = max_attempts");
    expect(sql).toContain("status = 'publishing' AND lease_owner IS NOT NULL");
    expect(sql).toContain("status <> 'publishing' AND lease_owner IS NULL");
    expect(sql).toContain("status = 'published' AND published_at IS NOT NULL");
    expect(sql).toContain("CHECK (jsonb_typeof(payload) = 'object')");
    expect(sql).toContain('CHECK (octet_length(payload::text) <= 16384)');
    expect(sql).toContain(
      "status NOT IN ('retry_wait', 'dead', 'failed_permanent') OR ( last_error_code IS NOT NULL AND last_error_summary IS NOT NULL AND last_failed_at IS NOT NULL )",
    );
  });

  it('uses household-bound consumer receipts and queue-specific recovery indexes', () => {
    const sql = compactSql(outboxUp);
    expect(sql).toContain('PRIMARY KEY (household_id, consumer_name, outbox_event_id)');
    expect(sql).toContain(
      'CONSTRAINT outbox_consumption_event_household_fk FOREIGN KEY (household_id, outbox_event_id) REFERENCES outbox_events (household_id, id) ON DELETE CASCADE',
    );
    expect(sql).toContain(
      "CREATE INDEX outbox_claim_ready_idx ON outbox_events (household_id, queue_name, available_at, created_at, id) WHERE status IN ('pending', 'retry_wait')",
    );
    expect(sql).toContain(
      "CREATE INDEX outbox_expired_lease_idx ON outbox_events (household_id, queue_name, leased_until, id) WHERE status = 'publishing'",
    );
    const consumptionTable = outboxUp.match(
      /CREATE TABLE outbox_consumptions \(([\s\S]*?)\n\);/,
    )?.[1];
    expect(consumptionTable).toBeDefined();
    expect(consumptionTable).not.toContain('payload');
  });
});

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];

describe.skipIf(liveDatabaseUrl === undefined)('transactional outbox on PostgreSQL', () => {
  it('executes rollback, dedupe, queue isolation, lease recovery, finite retry, and consumption', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }

    const client = new Client({ connectionString: liveDatabaseUrl });
    const schema = `pa_outbox_${randomBytes(8).toString('hex')}`;
    const quotedSchema = `"${schema}"`;
    const householdId = '00000000-0000-7000-8000-000000000001';
    const otherHouseholdId = '00000000-0000-7000-8000-000000000002';
    const eventId = '00000000-0000-7000-8000-000000000011';
    const documentEventId = '00000000-0000-7000-8000-000000000012';
    const aggregateId = '00000000-0000-7000-8000-000000000021';
    const documentAggregateId = '00000000-0000-7000-8000-000000000022';

    await client.connect();
    try {
      await client.query(`CREATE SCHEMA ${quotedSchema}`);
      await client.query(`SET search_path TO ${quotedSchema}`);
      await client.query(foundationUp);
      await client.query(outboxUp);
      await client.query(reconciliationUp);
      await client.query(consumerFailuresUp);
      await installRuntimePublisherLeaseKind(client);
      await client.query(`INSERT INTO households (id) VALUES ($1), ($2)`, [
        householdId,
        otherHouseholdId,
      ]);
      await client.query('CREATE TEMP TABLE synthetic_domain_writes (event_id uuid PRIMARY KEY)');

      const transactions = transactionPortForClient(client);
      await expect(
        transactions.withTransaction(async (transaction) => {
          await transaction.query('INSERT INTO synthetic_domain_writes (event_id) VALUES ($1)', [
            eventId,
          ]);
          await new OutboxRepository(transaction).enqueue({
            id: eventId,
            householdId,
            queueName: 'conversation',
            eventName: 'channel.message.received.v1',
            aggregateType: 'inbound_event',
            aggregateId,
            idempotencyKey: 'channel.message.v1.rollback',
            payload: { inboundEventId: aggregateId },
            maxAttempts: 3,
          });
          throw new Error('rollback synthetic transaction');
        }),
      ).rejects.toThrow('rollback synthetic transaction');
      await expect(rowCount(client, 'synthetic_domain_writes')).resolves.toBe(0);
      await expect(rowCount(client, 'outbox_events')).resolves.toBe(0);

      const repository = new OutboxRepository(client);
      const input = {
        id: eventId,
        householdId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        aggregateType: 'inbound_event',
        aggregateId,
        idempotencyKey: 'channel.message.v1.event-1',
        payload: { inboundEventId: aggregateId },
        maxAttempts: 3,
      } as const;
      await expect(repository.enqueue(input)).resolves.toMatchObject({ deduplicated: false });
      await expect(repository.enqueue(input)).resolves.toMatchObject({ deduplicated: true });
      await expect(
        repository.enqueue({ ...input, payload: { inboundEventId: documentAggregateId } }),
      ).rejects.toBeInstanceOf(OutboxIdempotencyConflictError);

      await repository.enqueue({
        id: documentEventId,
        householdId,
        queueName: 'document',
        eventName: 'document.extraction.requested.v1',
        aggregateType: 'document',
        aggregateId: documentAggregateId,
        idempotencyKey: 'document.extraction.v1.document-1',
        payload: { documentId: documentAggregateId },
        maxAttempts: 5,
      });

      const firstLease = await repository.claimBatch({
        householdId,
        queueName: 'conversation',
        workerId: 'conversation.worker-1',
      });
      expect(firstLease).toHaveLength(1);
      expect(firstLease[0]).toMatchObject({ eventId, attemptCount: 1 });
      await expireLease(client, eventId);
      await expect(repository.recoverExpiredLeases(householdId, 'conversation')).resolves.toEqual({
        publishUncertain: 1,
      });

      const secondLease = await repository.claimBatch({
        householdId,
        queueName: 'conversation',
        workerId: 'conversation.worker-2',
      });
      expect(secondLease[0]).toMatchObject({ eventId, attemptCount: 2 });
      await expect(
        repository.recordFailure(
          secondLease[0]!,
          {
            kind: 'retryable',
            errorCode: 'QUEUE_TIMEOUT',
            operatorSafeSummary: 'Queue publisher timed out',
          },
          new Date(0),
        ),
      ).resolves.toBe('retry_wait');

      const finalLease = await repository.claimBatch({
        householdId,
        queueName: 'conversation',
        workerId: 'conversation.worker-3',
      });
      expect(finalLease[0]).toMatchObject({ eventId, attemptCount: 3 });
      await expireLease(client, eventId);
      await expect(repository.recoverExpiredLeases(householdId, 'conversation')).resolves.toEqual({
        publishUncertain: 1,
      });
      await expect(repository.listOperatorIssues(householdId)).resolves.toMatchObject([
        { eventId, status: 'publish_uncertain', errorCode: 'PUBLISH_ACK_UNCERTAIN' },
      ]);

      const unsafeReconciliationDowngrade = await captureDatabaseError(
        client.query(reconciliationDown),
      );
      expect(unsafeReconciliationDowngrade).toMatchObject({ code: '55000' });
      // The migration owns an explicit transaction. PostgreSQL leaves it
      // aborted after the fail-closed guard raises, so release its table lock
      // before continuing this live contract test.
      await client.query('ROLLBACK');

      const documentLease = await repository.claimBatch({
        householdId,
        queueName: 'document',
        workerId: 'document.worker-1',
      });
      expect(documentLease).toHaveLength(1);
      await expect(
        repository.recordFailure(
          documentLease[0]!,
          {
            kind: 'permanent',
            errorCode: 'UNSUPPORTED_DOCUMENT',
            operatorSafeSummary: 'Document type is unsupported',
          },
          new Date(0),
        ),
      ).resolves.toBe('failed_permanent');

      const crossHouseholdError = await captureDatabaseError(
        client.query(
          `INSERT INTO outbox_consumptions (household_id, outbox_event_id, consumer_name)
           VALUES ($1, $2, 'profile.projector.v1')`,
          [otherHouseholdId, eventId],
        ),
      );
      expect(crossHouseholdError).toMatchObject({
        code: '23503',
        constraint: 'outbox_consumption_event_household_fk',
      });

      const consumer = new IdempotentOutboxConsumer(transactions);
      const consumeInput = {
        householdId,
        outboxEventId: eventId,
        queueName: 'conversation',
        eventName: 'channel.message.received.v1',
        consumerName: 'profile.projector.v1',
      } as const;
      await expect(
        consumer.consumeOnce(consumeInput, async (_event, transaction) => {
          await transaction.query('INSERT INTO synthetic_domain_writes (event_id) VALUES ($1)', [
            eventId,
          ]);
        }),
      ).resolves.toBe('processed');
      await expect(consumer.consumeOnce(consumeInput, async () => undefined)).resolves.toBe(
        'duplicate',
      );
      const normalizedEvent = await client.query<{
        status: string;
        last_error_code: string | null;
      }>('SELECT status, last_error_code FROM outbox_events WHERE id = $1', [eventId]);
      expect(normalizedEvent.rows[0]).toEqual({ status: 'published', last_error_code: null });

      const rollbackConsumerName = 'profile.rollback-projector.v1';
      await expect(
        consumer.consumeOnce({ ...consumeInput, consumerName: rollbackConsumerName }, async () => {
          throw new Error('consumer crashed');
        }),
      ).rejects.toThrow('consumer crashed');
      const rollbackReceipt = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM outbox_consumptions
         WHERE household_id = $1 AND outbox_event_id = $2 AND consumer_name = $3`,
        [householdId, eventId, rollbackConsumerName],
      );
      expect(rollbackReceipt.rows[0]?.count).toBe('0');

      await uninstallRuntimePublisherLeaseKind(client);
      await client.query(consumerFailuresDown);
      await client.query(reconciliationDown);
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
});

function transactionPortForClient(client: Client): TransactionPort & HouseholdTransactionPort {
  const run = async <T>(
    operation: (transaction: Queryable) => Promise<T>,
    householdId?: string,
  ): Promise<T> => {
    await client.query('BEGIN');
    try {
      if (householdId !== undefined) {
        await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
      }
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  };
  return {
    withTransaction: async (operation) => await run(operation),
    withHouseholdTransaction: async (householdId, operation) => await run(operation, householdId),
  };
}

async function rowCount(client: Client, table: string): Promise<number> {
  if (!/^[a-z_]+$/.test(table)) {
    throw new TypeError('Unsafe test table name');
  }
  const result = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table}`,
  );
  return Number(result.rows[0]?.count ?? '0');
}

// This historical rollback fixture intentionally stops before migrations 0007
// and 0008. Install only the latest repository's lease-purpose dependency;
// the complete 0008 migration is exercised by its dedicated live fixture.
async function installRuntimePublisherLeaseKind(client: Client): Promise<void> {
  await client.query(
    `ALTER TABLE outbox_events
       ADD COLUMN publisher_lease_kind text,
       ADD CONSTRAINT outbox_events_publisher_lease_kind_check
         CHECK (
           (status = 'publishing'
             AND publisher_lease_kind IS NOT NULL
             AND publisher_lease_kind IN ('publish', 'reconcile'))
           OR (status <> 'publishing' AND publisher_lease_kind IS NULL)
         )`,
  );
}

async function uninstallRuntimePublisherLeaseKind(client: Client): Promise<void> {
  await client.query(
    `ALTER TABLE outbox_events
       DROP CONSTRAINT outbox_events_publisher_lease_kind_check,
       DROP COLUMN publisher_lease_kind`,
  );
}

async function expireLease(client: Client, outboxEventId: string): Promise<void> {
  await client.query(
    `UPDATE outbox_events
     SET leased_until = clock_timestamp() - interval '1 second'
     WHERE id = $1 AND status = 'publishing'`,
    [outboxEventId],
  );
}

async function captureDatabaseError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}
