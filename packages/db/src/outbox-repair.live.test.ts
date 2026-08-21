import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
  OutboxRepository,
  PgOutboxMaintenanceRepository,
  PgOutboxRepairRepository,
  type PrepareOutboxRepairInput,
  type Queryable,
  type TransactionPort,
} from './index.js';

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];
const householdId = '00000000-0000-7000-8000-000000000081';
const eventId = '00000000-0000-7000-8000-000000000082';
const aggregateId = '00000000-0000-7000-8000-000000000083';
const markerEventId = '00000000-0000-7000-8000-000000000084';
const markerAggregateId = '00000000-0000-7000-8000-000000000085';
const consumerName = 'conversation.consumer.v1';

describe.skipIf(liveDatabaseUrl === undefined)('live outbox repair fencing and plans', () => {
  it('excludes old retrying failures, fences expired takeover, and uses branch indexes', async () => {
    if (liveDatabaseUrl === undefined) throw new Error('database URL disappeared');
    const first = new Client({ connectionString: liveDatabaseUrl });
    const second = new Client({ connectionString: liveDatabaseUrl });
    const schema = `pa_outbox_repair_${randomBytes(8).toString('hex')}`;
    const quotedSchema = `"${schema}"`;
    await Promise.all([first.connect(), second.connect()]);
    try {
      await first.query(`CREATE SCHEMA ${quotedSchema}`);
      await Promise.all([
        first.query(`SET search_path TO ${quotedSchema}`),
        second.query(`SET search_path TO ${quotedSchema}`),
      ]);
      for (const filename of [
        '0001_trusted_text_foundation.up.sql',
        '0002_transactional_outbox.up.sql',
        '0003_household_governance.up.sql',
        '0004_channel_ingress.up.sql',
        '0005_outbox_delivery_reconciliation.up.sql',
        '0006_outbox_consumer_failures.up.sql',
        '0007_durable_outbound_delivery.up.sql',
        '0008_runtime_recovery_and_operator_repairs.up.sql',
      ]) {
        await first.query(
          await readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8'),
        );
      }
      await first.query('INSERT INTO households (id) VALUES ($1)', [householdId]);
      const outbox = new OutboxRepository(first);
      await publishFixture(outbox, first, eventId, aggregateId, 'failure-event');
      await first.query(
        `INSERT INTO outbox_consumer_failures
           (household_id, outbox_event_id, consumer_name, status,
            attempt_count, max_attempts, error_code)
         VALUES ($1, $2, $3, 'retrying', 4, 5, 'QUEUE_HANDLER_TIMEOUT')`,
        [householdId, eventId, consumerName],
      );

      await expect(
        outbox.claimPublishedWithoutConsumption({
          householdId,
          queueName: 'conversation',
          consumerName,
          workerId: 'tenant.reconciler',
          olderThan: new Date('2099-01-01T00:00:00.000Z'),
        }),
      ).resolves.toEqual([]);
      const maintenance = new PgOutboxMaintenanceRepository(first);
      await expect(
        maintenance.claimPublishedWithoutConsumption({
          queueName: 'conversation',
          consumerName,
          workerId: 'service.reconciler',
          graceMs: 10_000,
        }),
      ).resolves.toEqual([]);

      const firstTransactions = new ClientTransactionPort(first);
      const repair = new PgOutboxRepairRepository(firstTransactions);
      const original = repairInput(
        '00000000-0000-7000-8000-000000000086',
        '00000000-0000-7000-8000-000000000087',
      );
      await expect(repair.prepareRepair(original)).resolves.toMatchObject({ status: 'prepared' });
      await expirePrepared(first, original.repairId);
      await expect(repair.prepareRepair(original)).resolves.toMatchObject({
        status: 'manual_review',
        repairExpiresAt: undefined,
      });

      const abandoned = repairInput(
        '00000000-0000-7000-8000-000000000088',
        '00000000-0000-7000-8000-000000000089',
      );
      await repair.prepareRepair(abandoned);
      await expirePrepared(first, abandoned.repairId);
      const contenders = [
        new PgOutboxRepairRepository(firstTransactions).prepareRepair(
          repairInput(
            '00000000-0000-7000-8000-00000000008a',
            '00000000-0000-7000-8000-00000000008b',
          ),
        ),
        new PgOutboxRepairRepository(new ClientTransactionPort(second)).prepareRepair(
          repairInput(
            '00000000-0000-7000-8000-00000000008c',
            '00000000-0000-7000-8000-00000000008d',
          ),
        ),
      ];
      const settled = await Promise.allSettled(contenders);
      expect(settled.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(settled.filter((result) => result.status === 'rejected')).toHaveLength(1);

      await publishFixture(outbox, first, markerEventId, markerAggregateId, 'marker-event');
      await first.query(
        `UPDATE outbox_events
         SET last_error_code = 'CONSUMER_RECEIPT_MISSING',
             last_error_summary = 'Published queue job exhausted receipt reconciliation'
         WHERE household_id = $1 AND id = $2`,
        [householdId, markerEventId],
      );
      await first.query('SET enable_seqscan = off');
      const markerPlan = await first.query(
        `EXPLAIN (FORMAT JSON)
         SELECT event.household_id, event.id
         FROM outbox_events AS event
         WHERE event.queue_name = 'conversation'
           AND event.status IN ('published', 'publish_uncertain')
           AND event.last_error_code = 'CONSUMER_RECEIPT_MISSING'
         ORDER BY event.updated_at, event.household_id, event.id
         LIMIT 10`,
      );
      const failurePlan = await first.query(
        `EXPLAIN (FORMAT JSON)
         SELECT failure.household_id, failure.outbox_event_id
         FROM outbox_consumer_failures AS failure
         JOIN outbox_events AS event
           ON event.household_id = failure.household_id
          AND event.id = failure.outbox_event_id
         WHERE failure.consumer_name = $1
           AND failure.status IN ('retrying', 'dead')
           AND event.queue_name = 'conversation'
         LIMIT 10`,
        [consumerName],
      );
      expect(JSON.stringify(markerPlan.rows)).toContain('outbox_service_receipt_marker_repair_idx');
      expect(JSON.stringify(failurePlan.rows)).toContain(
        'outbox_consumer_failure_service_repair_idx',
      );
    } finally {
      await Promise.allSettled([
        first.query('SET search_path TO public'),
        second.query('SET search_path TO public'),
      ]);
      await first.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`).catch(() => undefined);
      await Promise.all([first.end(), second.end()]);
    }
  }, 30_000);
});

async function publishFixture(
  outbox: OutboxRepository,
  client: Client,
  id: string,
  aggregateId: string,
  idempotencyKey: string,
): Promise<void> {
  await outbox.enqueue({
    id,
    householdId,
    queueName: 'conversation',
    eventName: 'channel.message.received.v1',
    aggregateType: 'inbound_event',
    aggregateId,
    idempotencyKey,
    payload: { inboundEventId: aggregateId },
    maxAttempts: 5,
  });
  const lease = (
    await outbox.claimBatch({
      householdId,
      queueName: 'conversation',
      workerId: 'publisher.worker',
    })
  )[0];
  if (lease === undefined) throw new Error('live outbox lease unavailable');
  if (!(await outbox.markPublished(lease))) throw new Error('live outbox publish fence lost');
  await client.query(
    `UPDATE outbox_events
     SET published_at = clock_timestamp() - interval '1 hour'
     WHERE household_id = $1 AND id = $2`,
    [householdId, id],
  );
}

function repairInput(repairId: string, requestId: string): PrepareOutboxRepairInput {
  return {
    repairId,
    requestId,
    householdId,
    outboxEventId: eventId,
    queueName: 'conversation',
    eventName: 'channel.message.received.v1',
    consumerName,
    actorKind: 'system',
    actorReference: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    repairOwner: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    leaseMs: 10_000,
  };
}

async function expirePrepared(client: Client, repairId: string): Promise<void> {
  // Keep the synthetic expiry strictly after the immutable creation time while
  // advancing the PostgreSQL server clock far enough to make it unambiguously
  // expired. This preserves outbox_operator_repairs_time_check.
  await client.query('SELECT pg_sleep(0.01)');
  const result = await client.query<{ expired: boolean }>(
    `UPDATE outbox_operator_repairs
     SET repair_expires_at = created_at + interval '1 millisecond'
     WHERE id = $1 AND status = 'prepared'
     RETURNING repair_expires_at <= clock_timestamp() AS expired`,
    [repairId],
  );
  if (result.rowCount !== 1 || result.rows[0]?.expired !== true) {
    throw new Error('live outbox repair was not deterministically expired');
  }
}

class ClientTransactionPort implements TransactionPort {
  constructor(private readonly client: Client) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    await this.client.query('BEGIN');
    try {
      const result = await operation(this.client);
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}
