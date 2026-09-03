import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  IdempotentOutboxConsumer,
  OutboxConsumerFailureRepository,
  OutboxRepository,
  OutboxValidationError,
  type HouseholdTransactionPort,
  type Queryable,
} from './index.js';

const foundationUp = await sql('../migrations/0001_trusted_text_foundation.up.sql');
const foundationDown = await sql('../migrations/0001_trusted_text_foundation.down.sql');
const outboxUp = await sql('../migrations/0002_transactional_outbox.up.sql');
const outboxDown = await sql('../migrations/0002_transactional_outbox.down.sql');
const reconciliationUp = await sql('../migrations/0005_outbox_delivery_reconciliation.up.sql');
const reconciliationDown = await sql('../migrations/0005_outbox_delivery_reconciliation.down.sql');
const failureUp = await sql('../migrations/0006_outbox_consumer_failures.up.sql');
const failureDown = await sql('../migrations/0006_outbox_consumer_failures.down.sql');

describe('durable outbox consumer failure migration', () => {
  it('is transactional, tenant-bound, payload-free, bounded, and allowlisted', () => {
    expect(failureUp.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(failureDown.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    const compact = failureUp.replaceAll(/\s+/gu, ' ');
    expect(compact).toContain('PRIMARY KEY (household_id, outbox_event_id, consumer_name)');
    expect(compact).toContain(
      'FOREIGN KEY (household_id, outbox_event_id) REFERENCES outbox_events (household_id, id) ON DELETE CASCADE',
    );
    expect(compact).toContain("status IN ('retrying', 'dead')");
    expect(compact).toContain('attempt_count BETWEEN 1 AND 25');
    expect(compact).toContain("status = 'retrying' AND attempt_count < max_attempts");
    expect(compact).toContain("status = 'dead' AND attempt_count <= max_attempts");
    expect(compact).toContain("'QUEUE_HANDLER_TIMEOUT'");
    expect(compact).toContain("'QUEUE_WORKER_STALLED'");

    const tableBody = failureUp.match(
      /CREATE TABLE outbox_consumer_failures \(([\s\S]*?)\n\);/u,
    )?.[1];
    expect(tableBody).toBeDefined();
    expect(tableBody).not.toMatch(
      /\b(?:payload|exception_text|message_body|stack|summary|external_identity)\s+(?:text|jsonb|bytea)/iu,
    );
  });

  it('locks before the fail-closed downgrade check and reverses only an empty table', () => {
    expect(failureDown).toContain('LOCK TABLE outbox_consumer_failures IN ACCESS EXCLUSIVE MODE');
    expect(failureDown.indexOf('LOCK TABLE')).toBeLessThan(failureDown.indexOf('IF EXISTS'));
    expect(failureDown).toContain("ERRCODE = '55000'");
    expect(failureDown).toContain('DROP TABLE IF EXISTS outbox_consumer_failures');
  });
});

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];

describe.skipIf(liveDatabaseUrl === undefined)(
  'durable outbox consumer failures on PostgreSQL',
  () => {
    it('persists terminal state, isolates tenants, clears on success, and blocks unsafe downgrade', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const client = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_consumer_failure_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      const householdId = '00000000-0000-7000-8000-000000000001';
      const otherHouseholdId = '00000000-0000-7000-8000-000000000002';
      const eventId = '00000000-0000-7000-8000-000000000011';
      const secondEventId = '00000000-0000-7000-8000-000000000012';
      const aggregateId = '00000000-0000-7000-8000-000000000021';
      const secondAggregateId = '00000000-0000-7000-8000-000000000022';
      const consumerName = 'conversation.consumer.v1';

      await client.connect();
      try {
        await client.query(`CREATE SCHEMA ${quotedSchema}`);
        await client.query(`SET search_path TO ${quotedSchema}`);
        await client.query(foundationUp);
        await client.query(outboxUp);
        await client.query(reconciliationUp);
        await client.query(failureUp);
        await installRuntimePublisherLeaseKind(client);
        await client.query('INSERT INTO households (id) VALUES ($1), ($2)', [
          householdId,
          otherHouseholdId,
        ]);

        const transactions = transactionPortForClient(client);
        const outbox = new OutboxRepository(client);
        const failures = new OutboxConsumerFailureRepository(transactions);
        await outbox.enqueue({
          id: eventId,
          householdId,
          queueName: 'conversation',
          eventName: 'channel.message.received.v1',
          aggregateType: 'inbound_event',
          aggregateId,
          idempotencyKey: 'consumer-failure.event-1',
          payload: { inboundEventId: aggregateId },
          maxAttempts: 3,
        });
        const lease = await outbox.claimBatch({
          householdId,
          queueName: 'conversation',
          workerId: 'publisher.worker.v1',
        });
        expect(lease).toHaveLength(1);
        await expect(outbox.markPublished(lease[0]!)).resolves.toBe(true);

        await expect(
          failures.recordFailure({
            householdId,
            outboxEventId: eventId,
            consumerName,
            queueName: 'conversation',
            eventName: 'channel.message.tampered.v1',
            attempt: 1,
            maxAttempts: 3,
            kind: 'permanent',
            errorCode: 'QUEUE_EVENT_NOT_FOUND',
          }),
        ).rejects.toBeInstanceOf(OutboxValidationError);

        await expect(
          failures.recordFailure({
            householdId,
            outboxEventId: eventId,
            consumerName,
            queueName: 'conversation',
            eventName: 'channel.message.received.v1',
            attempt: 1,
            maxAttempts: 3,
            kind: 'retryable',
            errorCode: 'QUEUE_HANDLER_TIMEOUT',
          }),
        ).resolves.toMatchObject({ status: 'retrying', attempt: 1 });
        await expect(
          failures.recordFailure({
            householdId,
            outboxEventId: eventId,
            consumerName,
            queueName: 'conversation',
            eventName: 'channel.message.received.v1',
            attempt: 1,
            maxAttempts: 3,
            kind: 'permanent',
            errorCode: 'QUEUE_EVENT_NOT_AUTHORIZED',
          }),
        ).resolves.toMatchObject({ status: 'dead', attempt: 1 });
        await expect(failures.listOperatorFailures(householdId)).resolves.toMatchObject([
          { householdId, outboxEventId: eventId, consumerName, status: 'dead' },
        ]);
        await expect(failures.listOperatorFailures(otherHouseholdId)).resolves.toEqual([]);

        const eventState = await client.query<{ status: string }>(
          'SELECT status FROM outbox_events WHERE household_id = $1 AND id = $2',
          [householdId, eventId],
        );
        expect(eventState.rows[0]?.status).toBe('published');

        const tenantViolation = await captureDatabaseError(
          client.query(
            `INSERT INTO outbox_consumer_failures
               (household_id, outbox_event_id, consumer_name, status,
                attempt_count, max_attempts, error_code)
             VALUES ($1, $2, $3, 'dead', 1, 3, 'QUEUE_HANDLER_TIMEOUT')`,
            [otherHouseholdId, eventId, consumerName],
          ),
        );
        expect(tenantViolation).toMatchObject({
          code: '23503',
          constraint: 'outbox_consumer_failure_event_household_fk',
        });

        const consumer = new IdempotentOutboxConsumer(transactions);
        await expect(
          consumer.consumeOnce(
            {
              householdId,
              outboxEventId: eventId,
              queueName: 'conversation',
              eventName: 'channel.message.received.v1',
              consumerName,
            },
            async () => undefined,
          ),
        ).resolves.toBe('processed');
        await expect(failures.listOperatorFailures(householdId)).resolves.toEqual([]);

        await outbox.enqueue({
          id: secondEventId,
          householdId,
          queueName: 'conversation',
          eventName: 'channel.message.received.v1',
          aggregateType: 'inbound_event',
          aggregateId: secondAggregateId,
          idempotencyKey: 'consumer-failure.event-2',
          payload: { inboundEventId: secondAggregateId },
          maxAttempts: 3,
        });
        await expect(
          failures.recordFailure({
            householdId,
            outboxEventId: secondEventId,
            consumerName,
            queueName: 'conversation',
            eventName: 'channel.message.received.v1',
            attempt: 1,
            maxAttempts: 3,
            kind: 'retryable',
            errorCode: 'QUEUE_HANDLER_TIMEOUT',
          }),
        ).rejects.toBeInstanceOf(OutboxValidationError);
        const secondLease = await outbox.claimBatch({
          householdId,
          queueName: 'conversation',
          workerId: 'publisher.worker.v1',
        });
        await outbox.markPublished(secondLease[0]!);
        await failures.recordFailure({
          householdId,
          outboxEventId: secondEventId,
          consumerName,
          queueName: 'conversation',
          eventName: 'channel.message.received.v1',
          attempt: 3,
          maxAttempts: 3,
          kind: 'retryable',
          errorCode: 'QUEUE_HANDLER_TIMEOUT',
        });

        const downgradeFailure = await captureDatabaseError(client.query(failureDown));
        expect(downgradeFailure).toMatchObject({ code: '55000' });
        await client.query('ROLLBACK');
        await expect(
          failures.clearFailure({ householdId, outboxEventId: secondEventId, consumerName }),
        ).resolves.toBe(true);
        await uninstallRuntimePublisherLeaseKind(client);
        await client.query(failureDown);
        await client.query(reconciliationDown);
        await client.query(outboxDown);
        await client.query(foundationDown);
      } finally {
        await client.query('ROLLBACK');
        await client.query('SET search_path TO public');
        await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await client.end();
      }
    });
  },
);

async function sql(relativePath: string): Promise<string> {
  return await readFile(new URL(relativePath, import.meta.url), 'utf8');
}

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

function transactionPortForClient(client: Client): HouseholdTransactionPort {
  return {
    async withHouseholdTransaction<T>(
      householdId: string,
      operation: (transaction: Queryable) => Promise<T>,
    ): Promise<T> {
      await client.query('BEGIN');
      try {
        await client.query(`SELECT set_config('app.household_id', $1, true)`, [householdId]);
        const result = await operation(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    },
  };
}

async function captureDatabaseError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return error;
  }
}
