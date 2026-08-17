import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import {
  IdempotentOutboxConsumer,
  OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
  OutboxConsumerFailureRepository,
  OutboxRepository,
  PgOutboxMaintenanceRepository,
  PgOutboxRepairRepository,
  PgTransactionPort,
  applySqlMigrations,
  createPool,
  publishAvailable,
  publishServiceOutbox,
  reconcileServiceOutbox,
  type EnqueuedOutboxEvent,
  type PrepareOutboxRepairInput,
  type Queryable,
} from '@parenting-assistant/db';
import {
  BullMqOutboxQueuePort,
  BullMqOutboxRepairQueuePort,
  QueueRegistry,
  executeOutboxRepair,
  redisConnectionFromUrl,
  type OutboxRepairQueuePort,
} from '@parenting-assistant/queue';
import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim() || undefined;
const liveRedisUrl = process.env['PA_REDIS_TEST_URL']?.trim() || undefined;
const liveDependenciesConfigured = liveDatabaseUrl !== undefined && liveRedisUrl !== undefined;

const QUEUE_NAME = 'conversation' as const;
const EVENT_NAME = 'recovery.synthetic.v1';
const CONSUMER_NAME = 'recovery.consumer';
const MIGRATION_DIRECTORY = fileURLToPath(
  new URL('../../../packages/db/migrations', import.meta.url),
);
const MIGRATION_0008_DOWN = fileURLToPath(
  new URL(
    '../../../packages/db/migrations/0008_runtime_recovery_and_operator_repairs.down.sql',
    import.meta.url,
  ),
);
const CRASH_FIXTURE = fileURLToPath(
  new URL('../test/fixtures/service-publisher-crash.mjs', import.meta.url),
);

type DatabasePool = ReturnType<typeof createPool>;

interface RecoveryHarness {
  readonly suffix: string;
  readonly schema: string;
  readonly namespace: string;
  readonly keyPrefix: string;
  readonly householdId: string;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly db: DatabasePool;
  readonly transactions: PgTransactionPort;
  readonly outbox: OutboxRepository;
  readonly maintenance: PgOutboxMaintenanceRepository;
  readonly registry: QueueRegistry;
  readonly queue: BullMqOutboxQueuePort;
  deferCleanup(cleanup: () => Promise<void>): void;
  preventDestructiveCleanup(): void;
}

describe.skipIf(!liveDependenciesConfigured)('P1.2 PostgreSQL and Redis runtime recovery', () => {
  it('recovers a service publisher killed after Redis acceptance but before PostgreSQL ack', async () => {
    await withRecoveryHarness(async (harness) => {
      const event = await enqueueEvent(harness);
      const child = spawnCrashPublisher(harness);
      let childOperationError: unknown;
      let childOperationFailed = false;
      try {
        await waitForChildHandshake(child, 'QUEUE_ACCEPTED', 15_000);
        const leased = await loadOutboxRuntimeState(harness.db, event.id);
        expect(leased).toMatchObject({
          status: 'publishing',
          publisher_lease_kind: 'publish',
        });

        const exit = await killChild(child, 5_000);
        expect(exit.signal).toBe('SIGKILL');
      } catch (error) {
        childOperationFailed = true;
        childOperationError = error;
      }
      try {
        await ensureChildStopped(child);
      } catch (error) {
        harness.preventDestructiveCleanup();
        throw errorFromUnknown(error, 'Recovery child cleanup failed');
      }
      if (childOperationFailed) {
        throw errorFromUnknown(childOperationError, 'Recovery child operation failed');
      }

      await eventually(
        async () => {
          const state = await loadOutboxRuntimeState(harness.db, event.id);
          return state.lease_expired === true ? state : undefined;
        },
        'publisher lease did not expire under the PostgreSQL server clock',
        5_000,
      );

      const recovered = await publishServiceOutbox({
        maintenance: harness.maintenance,
        outbox: harness.outbox,
        queue: harness.queue,
        queueName: QUEUE_NAME,
        consumerName: CONSUMER_NAME,
        workerId: `recovery-parent-${harness.suffix}`,
        limit: 1,
        leaseMs: 1_000,
      });
      expect(recovered).toMatchObject({
        claimed: 1,
        duplicate: 1,
        recovered: { publishUncertain: 1 },
      });
      expect(await loadOutboxRuntimeState(harness.db, event.id)).toMatchObject({
        status: 'published',
        publisher_lease_kind: null,
        attempt_count: 2,
      });
      await expectCanonicalJob(harness, event.id);
    });
  }, 60_000);

  it('rebuilds a deleted Redis job and commits one receipt and one domain effect', async () => {
    await withRecoveryHarness(async (harness) => {
      const event = await enqueueEvent(harness);
      await harness.db.query(
        `CREATE TABLE recovery_domain_effects (
             outbox_event_id uuid PRIMARY KEY,
             applied_at timestamptz NOT NULL DEFAULT statement_timestamp()
           )`,
      );

      await expect(
        publishServiceOutbox({
          maintenance: harness.maintenance,
          outbox: harness.outbox,
          queue: harness.queue,
          queueName: QUEUE_NAME,
          consumerName: CONSUMER_NAME,
          workerId: `recovery-initial-${harness.suffix}`,
          limit: 1,
        }),
      ).resolves.toMatchObject({ claimed: 1, published: 1 });
      await removeExactJob(harness, event.id);
      await agePublishedEvent(harness.db, event.id);

      await expect(
        reconcileServiceOutbox({
          maintenance: harness.maintenance,
          outbox: harness.outbox,
          queue: harness.queue,
          queueName: QUEUE_NAME,
          consumerName: CONSUMER_NAME,
          workerId: `recovery-reconciler-${harness.suffix}`,
          graceMs: 10_000,
          limit: 1,
        }),
      ).resolves.toMatchObject({ claimed: 1, republished: 1 });
      await expectCanonicalJob(harness, event.id);

      const consumer = new IdempotentOutboxConsumer(harness.transactions);
      const consume = async () =>
        await consumer.consumeOnce(consumeInput(harness, event), async (_loaded, transaction) => {
          await transaction.query(
            'INSERT INTO recovery_domain_effects (outbox_event_id) VALUES ($1)',
            [event.id],
          );
        });
      await expect(consume()).resolves.toBe('processed');
      await expect(consume()).resolves.toBe('duplicate');

      const counts = await harness.db.query<{ effects: string; receipts: string }>(
        `SELECT
             (SELECT count(*)::text FROM recovery_domain_effects) AS effects,
             (SELECT count(*)::text
                FROM outbox_consumptions
               WHERE household_id = $1
                 AND outbox_event_id = $2
                 AND consumer_name = $3) AS receipts`,
        [harness.householdId, event.id, CONSUMER_NAME],
      );
      expect(counts.rows[0]).toEqual({ effects: '1', receipts: '1' });
    });
  }, 60_000);

  it('persists retained failed jobs as durable dead before Redis deletion', async () => {
    await withRecoveryHarness({ attempts: 1 }, async (harness) => {
      const first = await enqueueEvent(harness, {
        availableAt: new Date(Date.now() - 2_000),
      });
      const second = await enqueueEvent(harness, {
        availableAt: new Date(Date.now() - 1_000),
      });
      const directQueue = createDirectQueue(harness);
      harness.deferCleanup(async () => await directQueue.close());
      await Promise.all([
        addCanonicalJob(directQueue, harness, first, 1),
        addCanonicalJob(directQueue, harness, second, 1),
      ]);

      const failingWorker = createDirectWorker(harness, async () => {
        throw new Error('synthetic fixed failure');
      });
      harness.deferCleanup(async () => await failingWorker.close(true));
      await failingWorker.waitUntilReady();
      await Promise.all([
        waitForJobState(directQueue, first.id, 'failed'),
        waitForJobState(directQueue, second.id, 'failed'),
      ]);

      await expect(
        publishAvailable({
          repository: harness.outbox,
          queue: harness.queue,
          householdId: harness.householdId,
          queueName: QUEUE_NAME,
          consumerName: CONSUMER_NAME,
          workerId: `recovery-tenant-${harness.suffix}`,
          limit: 1,
        }),
      ).resolves.toMatchObject({ claimed: 1, terminal: 1 });
      await expect(
        publishServiceOutbox({
          maintenance: harness.maintenance,
          outbox: harness.outbox,
          queue: harness.queue,
          queueName: QUEUE_NAME,
          consumerName: CONSUMER_NAME,
          workerId: `recovery-service-${harness.suffix}`,
          limit: 1,
        }),
      ).resolves.toMatchObject({ claimed: 1, terminal: 1 });

      const failures = await harness.db.query<{
        outbox_event_id: string;
        status: string;
        attempt_count: number;
        max_attempts: number;
        error_code: string;
      }>(
        `SELECT outbox_event_id, status, attempt_count, max_attempts, error_code
             FROM outbox_consumer_failures
            WHERE household_id = $1 AND consumer_name = $2
            ORDER BY outbox_event_id`,
        [harness.householdId, CONSUMER_NAME],
      );
      expect(failures.rows).toHaveLength(2);
      expect(failures.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            outbox_event_id: first.id,
            status: 'dead',
            attempt_count: 1,
            max_attempts: 1,
            error_code: 'QUEUE_REPAIR_TERMINAL',
          }),
          expect.objectContaining({
            outbox_event_id: second.id,
            status: 'dead',
            attempt_count: 1,
            max_attempts: 1,
            error_code: 'QUEUE_REPAIR_TERMINAL',
          }),
        ]),
      );

      await Promise.all([removeExactJob(harness, first.id), removeExactJob(harness, second.id)]);
      const repairQueue = new BullMqOutboxRepairQueuePort(harness.registry);
      let addCalls = 0;
      const repaired = await executeOutboxRepair({
        repository: new PgOutboxRepairRepository(harness.transactions),
        queue: {
          inspect: async (queueName, job) => await repairQueue.inspect(queueName, job),
          publishAbsent: async (queueName, job) => {
            addCalls += 1;
            return await repairQueue.publishAbsent(queueName, job);
          },
        },
        input: repairInput(harness, first),
      });
      expect(repaired.status).toBe('terminalized');
      expect(addCalls).toBe(0);
      expect(await harness.registry.get(QUEUE_NAME).client.getJob(first.id)).toBeUndefined();
    });
  }, 60_000);
});

describe.skipIf(!liveDependenciesConfigured)('P1.2 durable retry and repair recovery', () => {
  it('keeps an old 4/5 failure out of tenant and service auto-republication', async () => {
    await withRecoveryHarness({ attempts: 3 }, async (harness) => {
      const event = await enqueueEvent(harness);
      await markPublishedWithReceiptGap(harness.db, event.id, false);
      const failureRepository = new OutboxConsumerFailureRepository(harness.transactions);
      await expect(
        failureRepository.recordFailure({
          householdId: harness.householdId,
          outboxEventId: event.id,
          consumerName: CONSUMER_NAME,
          queueName: QUEUE_NAME,
          eventName: EVENT_NAME,
          attempt: 4,
          maxAttempts: 5,
          kind: 'retryable',
          errorCode: 'QUEUE_HANDLER_RETRYABLE_FAILURE',
        }),
      ).resolves.toMatchObject({ status: 'retrying', attempt: 4, maxAttempts: 5 });

      await expect(
        harness.outbox.claimPublishedWithoutConsumption({
          householdId: harness.householdId,
          queueName: QUEUE_NAME,
          consumerName: CONSUMER_NAME,
          workerId: `recovery-tenant-claim-${harness.suffix}`,
          olderThan: new Date(),
          limit: 1,
        }),
      ).resolves.toEqual([]);
      await expect(
        harness.maintenance.claimPublishedWithoutConsumption({
          queueName: QUEUE_NAME,
          consumerName: CONSUMER_NAME,
          workerId: `recovery-service-claim-${harness.suffix}`,
          graceMs: 10_000,
          limit: 1,
        }),
      ).resolves.toEqual([]);

      const uncertain = await harness.db.query(
        `UPDATE outbox_events
            SET status = 'publish_uncertain',
                published_at = NULL,
                available_at = clock_timestamp(),
                last_error_code = 'PUBLISH_ACK_UNCERTAIN',
                last_error_summary = 'Publisher lease expired before durable acknowledgement',
                last_failed_at = clock_timestamp(),
                updated_at = clock_timestamp()
          WHERE household_id = $1 AND id = $2 AND status = 'published'`,
        [harness.householdId, event.id],
      );
      expect(uncertain.rowCount).toBe(1);
      await expect(
        harness.outbox.claimBatch({
          householdId: harness.householdId,
          queueName: QUEUE_NAME,
          workerId: `recovery-tenant-publisher-${harness.suffix}`,
          limit: 1,
        }),
      ).resolves.toEqual([]);
      await expect(
        harness.maintenance.claimPublishable({
          queueName: QUEUE_NAME,
          workerId: `recovery-service-publisher-${harness.suffix}`,
          limit: 1,
        }),
      ).resolves.toEqual([]);
      expect(harness.registry.get(QUEUE_NAME).policy.attempts).toBe(3);
      expect(await harness.registry.get(QUEUE_NAME).client.getJob(event.id)).toBeUndefined();

      const repairQueue = new BullMqOutboxRepairQueuePort(harness.registry);
      let addCalls = 0;
      const repaired = await executeOutboxRepair({
        repository: new PgOutboxRepairRepository(harness.transactions),
        queue: {
          inspect: async (queueName, job) => await repairQueue.inspect(queueName, job),
          publishAbsent: async (queueName, job) => {
            addCalls += 1;
            return await repairQueue.publishAbsent(queueName, job);
          },
        },
        input: repairInput(harness, event),
      });
      expect(repaired.status).toBe('terminalized');
      expect(addCalls).toBe(0);

      const durable = await harness.db.query<{
        status: string;
        attempt_count: number;
        max_attempts: number;
        error_code: string;
      }>(
        `SELECT status, attempt_count, max_attempts, error_code
             FROM outbox_consumer_failures
            WHERE household_id = $1
              AND outbox_event_id = $2
              AND consumer_name = $3`,
        [harness.householdId, event.id, CONSUMER_NAME],
      );
      expect(durable.rows).toEqual([
        {
          status: 'dead',
          attempt_count: 4,
          max_attempts: 5,
          error_code: 'QUEUE_REPAIR_TERMINAL',
        },
      ]);
    });
  }, 60_000);

  it('requeues an absent receipt gap and converges after add-before-finalize failure', async () => {
    await withRecoveryHarness(async (harness) => {
      const ordinary = await enqueueEvent(harness);
      const crashed = await enqueueEvent(harness);
      await Promise.all([
        markPublishedWithReceiptGap(harness.db, ordinary.id, true),
        markPublishedWithReceiptGap(harness.db, crashed.id, true),
      ]);
      const repository = new PgOutboxRepairRepository(harness.transactions);
      const queue = new BullMqOutboxRepairQueuePort(harness.registry);

      const first = await executeOutboxRepair({
        repository,
        queue,
        input: repairInput(harness, ordinary),
      });
      expect(first).toMatchObject({ status: 'requeued', observedQueueState: 'absent' });
      await expectCanonicalJob(harness, ordinary.id);

      const replayInput = repairInput(harness, crashed);
      const crashAfterAdd: OutboxRepairQueuePort = {
        inspect: async (queueName, job) => await queue.inspect(queueName, job),
        publishAbsent: async (queueName, job) => {
          await queue.publishAbsent(queueName, job);
          throw new Error('synthetic add-before-finalize crash');
        },
      };
      await expect(
        executeOutboxRepair({ repository, queue: crashAfterAdd, input: replayInput }),
      ).rejects.toThrow('synthetic add-before-finalize crash');
      await expectCanonicalJob(harness, crashed.id);

      const replayed = await executeOutboxRepair({
        repository,
        queue,
        input: replayInput,
      });
      expect(replayed).toMatchObject({
        status: 'observed_runnable',
        observedQueueState: 'waiting',
      });
      const audits = await harness.db.query<{ count: string }>(
        `SELECT count(*)::text AS count
             FROM outbox_operator_repairs
            WHERE household_id = $1 AND outbox_event_id = $2`,
        [harness.householdId, crashed.id],
      );
      expect(audits.rows[0]?.count).toBe('1');
    });
  }, 60_000);

  it('does not consume reconciliation budget for active or delayed retained jobs', async () => {
    await withRecoveryHarness(async (harness) => {
      const active = await enqueueEvent(harness);
      const delayed = await enqueueEvent(harness);
      await Promise.all([
        markPublishedWithReceiptGap(harness.db, active.id, false, 2),
        markPublishedWithReceiptGap(harness.db, delayed.id, false, 2),
      ]);

      const directQueue = createDirectQueue(harness);
      harness.deferCleanup(async () => await directQueue.close());
      await addCanonicalJob(directQueue, harness, active, 3);
      await addCanonicalJob(directQueue, harness, delayed, 3, 60_000);

      let releaseActive: (() => void) | undefined;
      let markActive: (() => void) | undefined;
      const activeStarted = new Promise<void>((resolve) => {
        markActive = resolve;
      });
      const activeBlocked = new Promise<void>((resolve) => {
        releaseActive = resolve;
      });
      const worker = createDirectWorker(harness, async (job) => {
        if (job.id !== active.id) throw new Error('unexpected synthetic recovery job');
        markActive?.();
        await activeBlocked;
      });
      harness.deferCleanup(async () => {
        releaseActive?.();
        await worker.close(true);
      });
      await worker.waitUntilReady();
      await withTimeout(activeStarted, 10_000, 'active recovery job did not start');
      await waitForJobState(directQueue, delayed.id, 'delayed');

      await expect(
        reconcileServiceOutbox({
          maintenance: harness.maintenance,
          outbox: harness.outbox,
          queue: harness.queue,
          queueName: QUEUE_NAME,
          consumerName: CONSUMER_NAME,
          workerId: `recovery-runnable-${harness.suffix}`,
          graceMs: 10_000,
          maxReconciliations: 3,
          limit: 2,
        }),
      ).resolves.toMatchObject({ claimed: 2, duplicate: 2, republished: 0 });

      const states = await harness.db.query<{
        id: string;
        status: string;
        publisher_lease_kind: string | null;
        reconciliation_attempt_count: number;
        last_error_code: string | null;
      }>(
        `SELECT id, status, publisher_lease_kind,
                  reconciliation_attempt_count, last_error_code
             FROM outbox_events
            WHERE household_id = $1 AND id = ANY($2::uuid[])
            ORDER BY id`,
        [harness.householdId, [active.id, delayed.id]],
      );
      expect(states.rows).toHaveLength(2);
      for (const state of states.rows) {
        expect(state).toMatchObject({
          status: 'published',
          publisher_lease_kind: null,
          reconciliation_attempt_count: 2,
          last_error_code: null,
        });
      }
      expect(await directQueue.getJob(active.id).then((job) => job?.opts.attempts)).toBe(3);
      expect(await directQueue.getJob(delayed.id).then((job) => job?.opts.attempts)).toBe(3);
      releaseActive?.();
    });
  }, 60_000);
});

describe.skipIf(!liveDependenciesConfigured)('P1.2 migration and receipt repair locking', () => {
  it('applies 0008, refuses unsafe downgrade with SQLSTATE 55000, then downs cleanly', async () => {
    await withRecoveryHarness(async (harness) => {
      const catalog = await harness.db.query<{
        repair_table: string | null;
        lease_kind_column: boolean;
      }>(
        `SELECT
           to_regclass('outbox_operator_repairs')::text AS repair_table,
           EXISTS (
             SELECT 1
             FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND table_name = 'outbox_events'
               AND column_name = 'publisher_lease_kind'
           ) AS lease_kind_column`,
      );
      expect(catalog.rows[0]).toEqual({
        repair_table: 'outbox_operator_repairs',
        lease_kind_column: true,
      });

      const event = await enqueueEvent(harness);
      await markPublishedWithReceiptGap(harness.db, event.id, false);
      await harness.db.query(
        `INSERT INTO outbox_consumer_failures
          (household_id, outbox_event_id, consumer_name, status,
           attempt_count, max_attempts, error_code,
           first_failed_at, last_failed_at, updated_at)
         VALUES ($1, $2, $3, 'dead', 1, 1, 'QUEUE_REPAIR_TERMINAL',
                 statement_timestamp(), statement_timestamp(), statement_timestamp())`,
        [harness.householdId, event.id, CONSUMER_NAME],
      );

      const down = await readFile(MIGRATION_0008_DOWN, 'utf8');
      const client = await harness.db.connect();
      let clientReleased = false;
      try {
        let failure: unknown;
        try {
          await client.query(down);
        } catch (error) {
          failure = error;
        }
        try {
          await client.query('ROLLBACK');
        } catch (error) {
          const rollbackError = errorFromUnknown(error, '0008 downgrade rollback failed');
          client.release(rollbackError);
          clientReleased = true;
          throw rollbackError;
        }
        expect(postgresErrorCode(failure)).toBe('55000');
      } finally {
        if (!clientReleased) client.release();
      }
      expect(
        await harness.db.query(`SELECT to_regclass('outbox_operator_repairs')::text AS name`),
      ).toMatchObject({ rows: [{ name: 'outbox_operator_repairs' }] });

      await harness.db.query(
        `DELETE FROM outbox_consumer_failures
          WHERE household_id = $1 AND outbox_event_id = $2 AND consumer_name = $3`,
        [harness.householdId, event.id, CONSUMER_NAME],
      );
      await harness.db.query(down);
      const removed = await harness.db.query<{
        repair_table: string | null;
        lease_kind_column: boolean;
      }>(
        `SELECT
           to_regclass('outbox_operator_repairs')::text AS repair_table,
           EXISTS (
             SELECT 1
             FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND table_name = 'outbox_events'
               AND column_name = 'publisher_lease_kind'
           ) AS lease_kind_column`,
      );
      expect(removed.rows[0]).toEqual({ repair_table: null, lease_kind_column: false });
    });
  }, 60_000);

  it('serializes receipt commit before repair and resolves the audit as consumed', async () => {
    await withRecoveryHarness(async (harness) => {
      const event = await enqueueEvent(harness);
      await markPublishedWithReceiptGap(harness.db, event.id, true);
      const consumer = new IdempotentOutboxConsumer(harness.transactions);
      let markHandlerEntered: (() => void) | undefined;
      let releaseHandler: (() => void) | undefined;
      const handlerEntered = new Promise<void>((resolve) => {
        markHandlerEntered = resolve;
      });
      const handlerBlocked = new Promise<void>((resolve) => {
        releaseHandler = resolve;
      });

      const consumption = consumer.consumeOnce(consumeInput(harness, event), async () => {
        markHandlerEntered?.();
        await handlerBlocked;
      });
      void consumption.catch(() => undefined);
      harness.deferCleanup(async () => {
        releaseHandler?.();
        await consumption.catch(() => undefined);
      });
      await withTimeout(handlerEntered, 10_000, 'consumer did not acquire the outbox event lock');

      const repairPromise = new PgOutboxRepairRepository(harness.transactions).prepareRepair(
        repairInput(harness, event),
      );
      let repairSettled = false;
      void repairPromise.then(
        () => {
          repairSettled = true;
        },
        () => {
          repairSettled = true;
        },
      );
      await delay(100);
      expect(repairSettled).toBe(false);

      releaseHandler?.();
      await expect(consumption).resolves.toBe('processed');
      await expect(repairPromise).resolves.toMatchObject({
        status: 'observed_consumed',
        observedQueueState: 'not_inspected',
      });
      const state = await harness.db.query<{
        receipts: string;
        failures: string;
        marker: string | null;
      }>(
        `SELECT
           (SELECT count(*)::text
              FROM outbox_consumptions
             WHERE household_id = $1 AND outbox_event_id = $2 AND consumer_name = $3) AS receipts,
           (SELECT count(*)::text
              FROM outbox_consumer_failures
             WHERE household_id = $1 AND outbox_event_id = $2 AND consumer_name = $3) AS failures,
           (SELECT last_error_code
              FROM outbox_events
             WHERE household_id = $1 AND id = $2) AS marker`,
        [harness.householdId, event.id, CONSUMER_NAME],
      );
      expect(state.rows[0]).toEqual({ receipts: '1', failures: '0', marker: null });
    });
  }, 60_000);
});

interface RecoveryHarnessOptions {
  readonly attempts?: number;
}

type RecoveryOperation = (harness: RecoveryHarness) => Promise<void>;

async function withRecoveryHarness(operation: RecoveryOperation): Promise<void>;
async function withRecoveryHarness(
  options: RecoveryHarnessOptions,
  operation: RecoveryOperation,
): Promise<void>;
async function withRecoveryHarness(
  optionsOrOperation: RecoveryHarnessOptions | RecoveryOperation,
  possibleOperation?: RecoveryOperation,
): Promise<void> {
  if (liveDatabaseUrl === undefined || liveRedisUrl === undefined) {
    throw new Error('Both PA_DB_MIGRATION_TEST_URL and PA_REDIS_TEST_URL are required');
  }
  const options = typeof optionsOrOperation === 'function' ? {} : optionsOrOperation;
  const operation =
    typeof optionsOrOperation === 'function' ? optionsOrOperation : possibleOperation;
  if (operation === undefined) throw new TypeError('Recovery operation is required');

  const suffix = randomBytes(8).toString('hex');
  const schema = `pa_recovery_${suffix}`;
  const namespace = `recovery_${suffix}`;
  const keyPrefix = namespace;
  assertSafeSchema(schema);
  assertSafeNamespace(namespace, keyPrefix);
  const administration = createPool(liveDatabaseUrl);
  let database: DatabasePool | undefined;
  let registry: QueueRegistry | undefined;
  let primaryError: unknown;
  let schemaCreated = false;
  let destructiveCleanupAllowed = true;
  const deferredCleanups: Array<() => Promise<void>> = [];

  try {
    await administration.query(`CREATE SCHEMA ${quoteSchema(schema)}`);
    schemaCreated = true;
    const databaseUrl = databaseUrlForSchema(liveDatabaseUrl, schema);
    database = createPool(databaseUrl);
    await applySqlMigrations(database, MIGRATION_DIRECTORY);
    const householdId = uuidV7();
    const now = new Date();
    await database.query(
      'INSERT INTO households (id, created_at, updated_at) VALUES ($1, $2, $2)',
      [householdId, now],
    );

    registry = new QueueRegistry({
      connection: redisConnectionFromUrl(liveRedisUrl),
      config: {
        namespace,
        keyPrefix,
        policies: { conversation: liveQueuePolicy(options.attempts ?? 3) },
      },
    });
    const readiness = await registry.readiness();
    if (!readiness.ready) throw new Error('Recovery queue registry is not ready');
    const transactions = new PgTransactionPort(database);
    const outbox = new OutboxRepository(database);
    const harness: RecoveryHarness = {
      suffix,
      schema,
      namespace,
      keyPrefix,
      householdId,
      databaseUrl: liveDatabaseUrl,
      redisUrl: liveRedisUrl,
      db: database,
      transactions,
      outbox,
      maintenance: new PgOutboxMaintenanceRepository(database),
      registry,
      queue: new BullMqOutboxQueuePort(registry),
      deferCleanup(cleanup) {
        deferredCleanups.push(cleanup);
      },
      preventDestructiveCleanup() {
        destructiveCleanupAllowed = false;
      },
    };
    await operation(harness);
  } catch (error) {
    primaryError = error;
  }

  const cleanupResults: PromiseSettledResult<unknown>[] = [];
  for (const cleanup of [...deferredCleanups].reverse()) {
    cleanupResults.push(await settle(cleanup));
  }
  if (registry !== undefined) cleanupResults.push(await settle(() => registry?.close()));
  if (destructiveCleanupAllowed) {
    cleanupResults.push(await settle(() => cleanupRedisQueues(liveRedisUrl, namespace, keyPrefix)));
  }
  if (database !== undefined) cleanupResults.push(await settle(() => database?.end()));
  if (schemaCreated && destructiveCleanupAllowed) {
    cleanupResults.push(
      await settle(() => administration.query(`DROP SCHEMA ${quoteSchema(schema)} CASCADE`)),
    );
  }
  cleanupResults.push(await settle(() => administration.end()));

  if (primaryError !== undefined) {
    throw errorFromUnknown(primaryError, 'Recovery live-test operation failed');
  }
  const cleanupError = firstRejected(cleanupResults);
  if (cleanupError !== undefined) {
    throw new Error('Recovery live-test cleanup failed', { cause: cleanupError });
  }
}

interface EnqueueEventOptions {
  readonly availableAt?: Date;
}

async function enqueueEvent(
  harness: RecoveryHarness,
  options: EnqueueEventOptions = {},
): Promise<EnqueuedOutboxEvent> {
  const id = uuidV7();
  const aggregateId = uuidV7();
  const result = await harness.outbox.enqueue({
    id,
    householdId: harness.householdId,
    queueName: QUEUE_NAME,
    eventName: EVENT_NAME,
    aggregateType: 'recovery_probe',
    aggregateId,
    idempotencyKey: `recovery:${id}`,
    payload: { aggregateId },
    maxAttempts: 5,
    ...(options.availableAt === undefined ? {} : { availableAt: options.availableAt }),
  });
  if (result.deduplicated) throw new Error('Synthetic recovery event unexpectedly deduplicated');
  return result.event;
}

async function markPublishedWithReceiptGap(
  db: Queryable,
  outboxEventId: string,
  marker: boolean,
  reconciliationAttempts = 0,
): Promise<void> {
  const result = await db.query(
    `UPDATE outbox_events
        SET status = 'published',
            attempt_count = GREATEST(attempt_count, 1),
            published_at = clock_timestamp() - interval '1 hour',
            publisher_lease_kind = NULL,
            lease_owner = NULL,
            lease_token = NULL,
            leased_until = NULL,
            reconciliation_attempt_count = $2,
            last_reconciled_at = CASE
              WHEN $2::integer > 0 THEN clock_timestamp() - interval '1 hour'
              ELSE NULL
            END,
            last_error_code = CASE
              WHEN $3::boolean THEN 'CONSUMER_RECEIPT_MISSING'
              ELSE NULL
            END,
            last_error_summary = CASE
              WHEN $3::boolean THEN 'Published queue job exhausted receipt reconciliation'
              ELSE NULL
            END,
            last_failed_at = CASE
              WHEN $3::boolean THEN clock_timestamp()
              ELSE NULL
            END,
            updated_at = clock_timestamp()
      WHERE id = $1`,
    [outboxEventId, reconciliationAttempts, marker],
  );
  if (result.rowCount !== 1) throw new Error('Synthetic outbox event was not made published');
}

async function agePublishedEvent(db: Queryable, outboxEventId: string): Promise<void> {
  const result = await db.query(
    `UPDATE outbox_events
        SET published_at = clock_timestamp() - interval '1 hour',
            updated_at = clock_timestamp()
      WHERE id = $1 AND status = 'published'`,
    [outboxEventId],
  );
  if (result.rowCount !== 1) throw new Error('Published outbox event could not be aged');
}

function consumeInput(harness: RecoveryHarness, event: EnqueuedOutboxEvent) {
  return {
    householdId: harness.householdId,
    outboxEventId: event.id,
    queueName: QUEUE_NAME,
    eventName: EVENT_NAME,
    consumerName: CONSUMER_NAME,
  } as const;
}

function repairInput(
  harness: RecoveryHarness,
  event: EnqueuedOutboxEvent,
): PrepareOutboxRepairInput {
  return Object.freeze({
    repairId: uuidV7(),
    requestId: uuidV7(),
    householdId: harness.householdId,
    outboxEventId: event.id,
    queueName: QUEUE_NAME,
    eventName: EVENT_NAME,
    consumerName: CONSUMER_NAME,
    actorKind: 'system',
    actorReference: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    repairOwner: OUTBOX_REPAIR_SYSTEM_PRINCIPAL,
    leaseMs: 60_000,
  });
}

function spawnCrashPublisher(harness: RecoveryHarness): ChildProcess {
  return spawn(process.execPath, [CRASH_FIXTURE], {
    detached: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PA_RECOVERY_CHILD_CONFIG: JSON.stringify({
        databaseUrl: harness.databaseUrl,
        redisUrl: harness.redisUrl,
        schema: harness.schema,
        namespace: harness.namespace,
        keyPrefix: harness.keyPrefix,
        consumerName: CONSUMER_NAME,
        workerId: `recovery-child-${harness.suffix}`,
        attempts: harness.registry.get(QUEUE_NAME).policy.attempts,
      }),
    },
  });
}

async function waitForChildHandshake(
  child: ChildProcess,
  expected: string,
  timeoutMs: number,
): Promise<void> {
  const stdout = child.stdout;
  const stderr = child.stderr;
  if (stdout === null || stderr === null) {
    throw new Error('Recovery child pipes were not created');
  }
  stdout.setEncoding('utf8');
  let buffered = '';
  let diagnosticBytes = 0;
  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timer);
      stdout.removeListener('data', onStdout);
      stderr.removeListener('data', onStderr);
      child.removeListener('error', onError);
      child.removeListener('exit', onExit);
    };
    const complete = (error?: Error): void => {
      cleanup();
      if (error === undefined) resolve();
      else reject(error);
    };
    const onStdout = (chunk: string | Buffer): void => {
      buffered += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (Buffer.byteLength(buffered, 'utf8') > 1_024) {
        complete(new Error('Recovery child emitted an oversized handshake'));
        return;
      }
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      if (lines.includes(expected)) complete();
    };
    const onStderr = (chunk: string | Buffer): void => {
      diagnosticBytes += Buffer.byteLength(chunk);
      if (diagnosticBytes > 1_024) {
        complete(new Error('Recovery child emitted oversized diagnostics'));
      }
    };
    const onError = (): void => complete(new Error('Recovery child failed to start'));
    const onExit = (): void => complete(new Error('Recovery child exited before its handshake'));
    const timer = setTimeout(
      () => complete(new Error('Recovery child handshake timed out')),
      timeoutMs,
    );
    timer.unref();
    stdout.on('data', onStdout);
    stderr.on('data', onStderr);
    child.once('error', onError);
    child.once('exit', onExit);
  });
}

async function killChild(
  child: ChildProcess,
  timeoutMs: number,
): Promise<Readonly<{ code: number | null; signal: NodeJS.Signals | null }>> {
  if (child.pid === undefined || !Number.isSafeInteger(child.pid) || child.pid <= 0) {
    throw new Error('Recovery child PID is invalid');
  }
  if (!child.kill('SIGKILL')) throw new Error('Recovery child could not be signalled');
  return await waitForChildExit(child, timeoutMs);
}

async function ensureChildStopped(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await killChild(child, 5_000);
}

async function waitForChildExit(
  child: ChildProcess,
  timeoutMs: number,
): Promise<Readonly<{ code: number | null; signal: NodeJS.Signals | null }>> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Object.freeze({ code: child.exitCode, signal: child.signalCode });
  }
  return await new Promise((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timer);
      child.removeListener('exit', onExit);
      child.removeListener('error', onError);
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      cleanup();
      resolve(Object.freeze({ code, signal }));
    };
    const onError = (): void => {
      cleanup();
      reject(new Error('Recovery child exit could not be observed'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Recovery child did not exit after SIGKILL'));
    }, timeoutMs);
    timer.unref();
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

async function loadOutboxRuntimeState(db: Queryable, outboxEventId: string) {
  const result = await db.query<{
    status: string;
    publisher_lease_kind: string | null;
    attempt_count: number;
    leased_until: Date | string | null;
    lease_expired: boolean;
  }>(
    `SELECT status, publisher_lease_kind, attempt_count, leased_until,
            COALESCE(leased_until <= clock_timestamp(), false) AS lease_expired
       FROM outbox_events
      WHERE id = $1`,
    [outboxEventId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error('Synthetic outbox runtime state disappeared');
  return row;
}

function createDirectQueue(harness: RecoveryHarness): Queue {
  assertSafeNamespace(harness.namespace, harness.keyPrefix);
  const queue = new Queue(`${harness.namespace}.${QUEUE_NAME}`, {
    connection: redisConnectionFromUrl(harness.redisUrl),
    prefix: harness.keyPrefix,
  });
  queue.on('error', () => undefined);
  return queue;
}

function createDirectWorker(
  harness: RecoveryHarness,
  processor: (job: Job) => Promise<void>,
): Worker {
  assertSafeNamespace(harness.namespace, harness.keyPrefix);
  const worker = new Worker(`${harness.namespace}.${QUEUE_NAME}`, processor, {
    connection: redisWorkerConnection(harness.redisUrl),
    prefix: harness.keyPrefix,
    concurrency: 1,
    lockDuration: 15_000,
    maxStalledCount: 1,
  });
  worker.on('error', () => undefined);
  return worker;
}

async function addCanonicalJob(
  queue: Queue,
  harness: RecoveryHarness,
  event: EnqueuedOutboxEvent,
  attempts: number,
  delayMs?: number,
): Promise<void> {
  await queue.add(
    EVENT_NAME,
    { householdId: harness.householdId, outboxEventId: event.id },
    {
      jobId: event.id,
      attempts,
      backoff: { type: 'exponential', delay: 100 },
      ...(delayMs === undefined ? {} : { delay: delayMs }),
      removeOnComplete: false,
      removeOnFail: false,
      keepLogs: 0,
      stackTraceLimit: 0,
    },
  );
}

async function waitForJobState(queue: Queue, jobId: string, expectedState: string): Promise<void> {
  await eventually(
    async () => {
      const job = await queue.getJob(jobId);
      if (job === undefined) return undefined;
      return (await job.getState()) === expectedState ? true : undefined;
    },
    `Redis job did not reach ${expectedState}`,
    15_000,
  );
}

async function expectCanonicalJob(harness: RecoveryHarness, outboxEventId: string): Promise<void> {
  const retained = await eventually(
    async () => await harness.registry.get(QUEUE_NAME).client.getJob(outboxEventId),
    'Canonical Redis job was not retained',
    10_000,
  );
  expect(retained).toMatchObject({ id: outboxEventId, name: EVENT_NAME });
  expect(retained.data).toEqual({
    householdId: harness.householdId,
    outboxEventId,
  });
  expect(retained.data).not.toHaveProperty('text');
  expect(retained.data).not.toHaveProperty('body');
  expect(retained.data).not.toHaveProperty('externalUserId');
}

async function removeExactJob(harness: RecoveryHarness, outboxEventId: string): Promise<void> {
  assertSafeNamespace(harness.namespace, harness.keyPrefix);
  const queue = createDirectQueue(harness);
  try {
    await queue.waitUntilReady();
    const job = await queue.getJob(outboxEventId);
    if (job === undefined || job.id !== outboxEventId) {
      throw new Error('Exact synthetic Redis job was not found');
    }
    const payload = job.data as { householdId?: unknown; outboxEventId?: unknown };
    if (payload.householdId !== harness.householdId || payload.outboxEventId !== outboxEventId) {
      throw new Error('Exact synthetic Redis job reference is invalid');
    }
    await job.remove();
  } finally {
    await queue.close();
  }
}

function liveQueuePolicy(attempts: number) {
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 25) {
    throw new TypeError('Invalid recovery queue attempt budget');
  }
  return {
    concurrency: 1,
    attempts,
    timeoutMs: 10_000,
    backoffDelayMs: 100,
    lockDurationMs: 15_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 300,
    completedRetentionCount: 100,
    failedRetentionSeconds: 3_600,
    failedRetentionCount: 100,
  } as const;
}

function redisWorkerConnection(redisUrl: string): ConnectionOptions {
  const base: Record<string, unknown> = { ...redisConnectionFromUrl(redisUrl) };
  delete base['commandTimeout'];
  delete base['enableOfflineQueue'];
  delete base['maxRetriesPerRequest'];
  return {
    ...base,
    maxRetriesPerRequest: null,
    enableOfflineQueue: true,
  };
}

async function cleanupRedisQueues(
  redisUrl: string,
  namespace: string,
  keyPrefix: string,
): Promise<void> {
  assertSafeNamespace(namespace, keyPrefix);
  const queueNames = ['conversation', 'document', 'delivery', 'reminder', 'cleanup'] as const;
  for (const queueName of queueNames) {
    const queue = new Queue(`${namespace}.${queueName}`, {
      connection: redisConnectionFromUrl(redisUrl),
      prefix: keyPrefix,
    });
    queue.on('error', () => undefined);
    try {
      await queue.waitUntilReady();
      await queue.obliterate({ force: true });
    } finally {
      await queue.close();
    }
  }
}

function databaseUrlForSchema(connectionString: string, schema: string): string {
  assertSafeSchema(schema);
  const url = new URL(connectionString);
  const priorOptions = url.searchParams.get('options');
  const searchPathOption = `-csearch_path=${schema}`;
  url.searchParams.set(
    'options',
    priorOptions === null ? searchPathOption : `${priorOptions} ${searchPathOption}`,
  );
  return url.toString();
}

function assertSafeSchema(schema: string): void {
  if (!/^pa_recovery_[0-9a-f]{16}$/u.test(schema)) {
    throw new TypeError('Unsafe recovery live-test schema');
  }
}

function quoteSchema(schema: string): string {
  assertSafeSchema(schema);
  return `"${schema}"`;
}

function assertSafeNamespace(namespace: string, keyPrefix: string): void {
  if (!/^recovery_[0-9a-f]{16}$/u.test(namespace) || keyPrefix !== namespace) {
    throw new TypeError('Unsafe recovery Redis namespace');
  }
}

function uuidV7(): string {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

function errorFromUnknown(error: unknown, message: string): Error {
  return error instanceof Error ? error : new Error(message);
}

async function eventually<Value>(
  operation: () => Promise<Value | undefined>,
  failureMessage: string,
  timeoutMs: number,
): Promise<Value> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await operation();
      if (value !== undefined) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(50);
  }
  throw new Error(failureMessage, lastError === undefined ? undefined : { cause: lastError });
}

async function withTimeout<Value>(
  operation: Promise<Value>,
  timeoutMs: number,
  failureMessage: string,
): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(failureMessage)), timeoutMs);
    timer.unref();
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

async function settle(operation: () => Promise<unknown> | undefined) {
  try {
    await operation();
    return { status: 'fulfilled', value: undefined } as const;
  } catch (reason) {
    return { status: 'rejected', reason } as const;
  }
}

function firstRejected(results: readonly PromiseSettledResult<unknown>[]): unknown {
  return results.find((result) => result.status === 'rejected')?.reason;
}
