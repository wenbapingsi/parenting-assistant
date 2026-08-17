import { createHash, createHmac, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  InMemoryMockTransport,
  MOCK_SIGNATURE_HEADERS,
  MockChannelAdapter,
  createMockWebhookSignature,
} from '@parenting-assistant/channels';
import {
  CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  FieldProtectionIntegrityError,
  IdempotentOutboxConsumer,
  OutboxConsumerFailureRepository,
  OutboxRepository,
  PgDeterministicReplyWriter,
  PgOutboundDeliveryRepository,
  PgTextWebhookIngress,
  PgTransactionPort,
  applySqlMigrations,
  canonicalizeChannelIdentityAddress,
  createPool,
  publishAvailable,
  type FieldProtectionContext,
  type FieldProtector,
  type Queryable,
} from '@parenting-assistant/db';
import {
  BullMqOutboxQueuePort,
  BullMqOutboxWorker,
  QueueRegistry,
  redisConnectionFromUrl,
} from '@parenting-assistant/queue';
import { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';

import {
  AUTHORIZED_DELIVERY_CONSUMER,
  OUTBOUND_DELIVERY_QUEUE,
  OUTBOUND_MESSAGE_REQUESTED_EVENT,
  createAuthorizedDeliveryQueueHandler,
} from './authorized-delivery-handler.js';
import { PgDeterministicConversationProcessor } from './persistent-conversation-processor.js';
import {
  CHANNEL_MESSAGE_RECEIVED_EVENT,
  TRANSACTIONAL_CONVERSATION_CONSUMER,
  createTransactionalConversationQueueHandler,
} from './transactional-conversation-consumer.js';

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim() || undefined;
const liveRedisUrl = process.env['PA_REDIS_TEST_URL']?.trim() || undefined;
const liveDependenciesConfigured = liveDatabaseUrl !== undefined && liveRedisUrl !== undefined;

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000101';
const MEMBER_ID = '00000000-0000-7000-8000-000000000102';
const BINDING_ID = '00000000-0000-7000-8000-000000000103';
const CHANNEL = 'mock';
const ADAPTER_ID = 'mock-wechat';
const ADAPTER_VERSION = '1';
const ACCOUNT_ID = 'synthetic-account';
const EXTERNAL_USER_ID = 'synthetic-user';
const EXTERNAL_EVENT_ID = 'synthetic-event';
const WEBHOOK_SECRET = 'synthetic-live-secret-at-least-16';
const SYNTHETIC_TEXT = '宝宝今天精神很好';
const MIGRATION_DIRECTORY = fileURLToPath(
  new URL('../../../packages/db/migrations', import.meta.url),
);

type DatabasePool = ReturnType<typeof createPool>;

describe.skipIf(!liveDependenciesConfigured)(
  'persistent synthetic text loop on explicit PostgreSQL and Redis',
  () => {
    it('persists, processes, authorizes, delivers, and deduplicates an ID-only loop', async () => {
      if (liveDatabaseUrl === undefined || liveRedisUrl === undefined) {
        throw new Error('Both PA_DB_MIGRATION_TEST_URL and PA_REDIS_TEST_URL are required');
      }

      const suffix = randomBytes(8).toString('hex');
      const schema = `pa_text_loop_${suffix}`;
      const namespace = `text_loop_${suffix}`;
      const keyPrefix = `text_loop_${suffix}`;
      assertSafeSchema(schema);

      const administrationPool = createPool(liveDatabaseUrl);
      let databasePool: DatabasePool | undefined;
      let registry: QueueRegistry | undefined;
      let conversationWorker: BullMqOutboxWorker | undefined;
      let deliveryWorker: BullMqOutboxWorker | undefined;
      let cleanupError: unknown;

      try {
        await administrationPool.query(`CREATE SCHEMA ${quoteIdentifier(schema)}`);
        databasePool = createPool(databaseUrlForSchema(liveDatabaseUrl, schema));
        const activeDatabasePool = databasePool;
        await applySqlMigrations(databasePool, MIGRATION_DIRECTORY);

        const protector = new TestFieldProtector();
        await seedBoundIdentity(databasePool, protector);

        const transactions = new PgTransactionPort(databasePool);
        const outboxRepository = new OutboxRepository(databasePool);
        const consumer = new IdempotentOutboxConsumer(transactions);
        const failureRepository = new OutboxConsumerFailureRepository(transactions);
        const transport = new InMemoryMockTransport();
        const adapter = new MockChannelAdapter({
          secret: WEBHOOK_SECRET,
          accountId: ACCOUNT_ID,
          adapterId: ADAPTER_ID,
          channel: CHANNEL,
          transport,
        });

        const connection = redisConnectionFromUrl(liveRedisUrl);
        registry = new QueueRegistry({
          connection,
          config: {
            namespace,
            keyPrefix,
            policies: {
              conversation: liveQueuePolicy(15_000),
              delivery: liveQueuePolicy(15_000),
            },
          },
        });
        const queue = new BullMqOutboxQueuePort(registry);

        const conversationHandler = createTransactionalConversationQueueHandler({
          consumer,
          processor: new PgDeterministicConversationProcessor({
            writer: new PgDeterministicReplyWriter({
              transactionPort: transactions,
              fieldProtector: protector,
            }),
          }),
        });
        conversationWorker = new BullMqOutboxWorker({
          registry,
          queueClass: 'conversation',
          workerName: 'persistent-text-loop.conversation',
          consumerName: TRANSACTIONAL_CONVERSATION_CONSUMER,
          handler: conversationHandler,
          failureRecorder: failureRepository,
          shutdownTimeoutMs: 15_000,
        });

        const deliveryHandler = createAuthorizedDeliveryQueueHandler({
          transactions,
          consumer,
          repository: new PgOutboundDeliveryRepository({
            transactionPort: transactions,
            fieldProtector: protector,
          }),
          resolveAdapter(route) {
            if (
              route.adapterId !== ADAPTER_ID ||
              route.adapterVersion !== ADAPTER_VERSION ||
              route.channel !== CHANNEL ||
              route.accountId !== ACCOUNT_ID
            ) {
              return undefined;
            }
            return Object.freeze({ ...route, adapter });
          },
          windowPolicy: { evaluate: () => ({ allowed: true }) },
          environment: 'test',
          outboundEnabled: true,
          workerId: `delivery-${suffix}`,
          leaseMs: 60_000,
        });
        deliveryWorker = new BullMqOutboxWorker({
          registry,
          queueClass: OUTBOUND_DELIVERY_QUEUE,
          workerName: 'persistent-text-loop.delivery',
          consumerName: AUTHORIZED_DELIVERY_CONSUMER,
          handler: deliveryHandler,
          failureRecorder: failureRepository,
          shutdownTimeoutMs: 15_000,
        });

        await expect(conversationWorker.readiness()).resolves.toEqual({
          ready: true,
          code: 'READY',
        });
        await expect(deliveryWorker.readiness()).resolves.toEqual({
          ready: true,
          code: 'READY',
        });

        const receivedAt = new Date();
        const webhook = signedWebhook(receivedAt);
        const normalized = await adapter.verifyAndNormalizeInbound(webhook);
        if (normalized.kind !== 'text') throw new Error('Synthetic webhook was not text');
        const ingress = new PgTextWebhookIngress({
          transactionPort: transactions,
          fieldProtector: protector,
        });

        const accepted = await ingress.acceptInbound(normalized);
        expect(accepted.duplicate).toBe(false);
        const duplicateWebhook = await adapter.verifyAndNormalizeInbound(webhook);
        if (duplicateWebhook.kind !== 'text') {
          throw new Error('Duplicate synthetic webhook was not text');
        }
        await expect(ingress.acceptInbound(duplicateWebhook)).resolves.toEqual({
          ...accepted,
          duplicate: true,
        });

        const conversationEvent = await loadOutboxEvent(
          databasePool,
          'conversation',
          CHANNEL_MESSAGE_RECEIVED_EVENT,
        );
        const conversationPublish = await publishAvailable({
          repository: outboxRepository,
          queue,
          householdId: HOUSEHOLD_ID,
          queueName: 'conversation',
          consumerName: TRANSACTIONAL_CONVERSATION_CONSUMER,
          workerId: `publisher-conversation-${suffix}`,
        });
        expect(conversationPublish.claimed).toBe(1);
        expect(publishFailureCount(conversationPublish)).toBe(0);
        expect(publishResolutionCount(conversationPublish)).toBe(1);
        await expectIdOnlyJob(
          registry,
          'conversation',
          conversationEvent.id,
          CHANNEL_MESSAGE_RECEIVED_EVENT,
        );

        const outbound = await eventually(async () => {
          const result = await activeDatabasePool.query<{
            id: string;
            business_fingerprint: string;
            expected_delivery_outbox_event_id: string;
          }>(
            `SELECT id, business_fingerprint, expected_delivery_outbox_event_id
                 FROM outbound_messages
                 WHERE household_id = $1`,
            [HOUSEHOLD_ID],
          );
          return result.rows[0];
        }, 'conversation worker did not create the outbound delivery ledger');

        const deliveryEvent = await loadOutboxEvent(
          databasePool,
          OUTBOUND_DELIVERY_QUEUE,
          OUTBOUND_MESSAGE_REQUESTED_EVENT,
        );
        expect(deliveryEvent.id).toBe(outbound.expected_delivery_outbox_event_id);
        const deliveryPublish = await publishAvailable({
          repository: outboxRepository,
          queue,
          householdId: HOUSEHOLD_ID,
          queueName: OUTBOUND_DELIVERY_QUEUE,
          consumerName: AUTHORIZED_DELIVERY_CONSUMER,
          workerId: `publisher-delivery-${suffix}`,
        });
        expect(deliveryPublish.claimed).toBe(1);
        expect(publishFailureCount(deliveryPublish)).toBe(0);
        expect(publishResolutionCount(deliveryPublish)).toBe(1);
        await expectIdOnlyJob(
          registry,
          OUTBOUND_DELIVERY_QUEUE,
          deliveryEvent.id,
          OUTBOUND_MESSAGE_REQUESTED_EVENT,
        );

        await eventually(async () => {
          const result = await activeDatabasePool.query<{ status: string }>(
            `SELECT status
                 FROM outbound_messages
                 WHERE household_id = $1 AND id = $2`,
            [HOUSEHOLD_ID, outbound.id],
          );
          return result.rows[0]?.status === 'delivered' ? true : undefined;
        }, 'authorized delivery worker did not record delivery');

        await expect(
          conversationHandler({
            queueClass: 'conversation',
            eventName: CHANNEL_MESSAGE_RECEIVED_EVENT,
            householdId: HOUSEHOLD_ID,
            outboxEventId: conversationEvent.id,
            attempt: 2,
            signal: new AbortController().signal,
          }),
        ).resolves.toBe('duplicate');
        await expect(
          deliveryHandler({
            queueClass: OUTBOUND_DELIVERY_QUEUE,
            eventName: OUTBOUND_MESSAGE_REQUESTED_EVENT,
            householdId: HOUSEHOLD_ID,
            outboxEventId: deliveryEvent.id,
            attempt: 2,
            signal: new AbortController().signal,
          }),
        ).resolves.toBe('duplicate');

        await expect(
          queue.publish('conversation', {
            id: conversationEvent.id,
            type: CHANNEL_MESSAGE_RECEIVED_EVENT,
            payload: {
              householdId: HOUSEHOLD_ID,
              outboxEventId: conversationEvent.id,
            },
          }),
        ).resolves.toMatchObject({ outcome: 'duplicate' });
        await expect(
          queue.publish(OUTBOUND_DELIVERY_QUEUE, {
            id: deliveryEvent.id,
            type: OUTBOUND_MESSAGE_REQUESTED_EVENT,
            payload: {
              householdId: HOUSEHOLD_ID,
              outboxEventId: deliveryEvent.id,
            },
          }),
        ).resolves.toMatchObject({ outcome: 'duplicate' });

        expect(transport.getAttemptCount(outbound.business_fingerprint)).toBe(1);
        expect(transport.getBusinessDeliveryCount(outbound.business_fingerprint)).toBe(1);
        await assertDurableUniqueness(databasePool, outbound.id);
      } finally {
        const cleanupResults = await Promise.allSettled([
          closeWorkers(conversationWorker, deliveryWorker),
        ]);
        if (registry !== undefined) {
          cleanupResults.push(await settle(() => registry?.close()));
        }
        cleanupResults.push(
          await settle(() =>
            cleanupRedisQueues(liveRedisUrl, namespace, keyPrefix, [
              'conversation',
              OUTBOUND_DELIVERY_QUEUE,
            ]),
          ),
        );
        if (databasePool !== undefined) {
          cleanupResults.push(await settle(() => databasePool?.end()));
        }
        cleanupResults.push(
          await settle(() =>
            administrationPool.query(`DROP SCHEMA ${quoteIdentifier(schema)} CASCADE`),
          ),
        );
        cleanupResults.push(await settle(() => administrationPool.end()));
        cleanupError = firstRejected(cleanupResults);
      }

      if (cleanupError !== undefined) throw cleanupFailure(cleanupError);
    }, 60_000);
  },
);

class TestFieldProtector implements FieldProtector {
  readonly #protected = new Map<string, string>();

  async protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    const coordinates = fieldProtectionCoordinates(context);
    const token = createHash('sha256')
      .update(JSON.stringify([coordinates, plaintext, this.#protected.size]), 'utf8')
      .digest('hex');
    this.#protected.set(JSON.stringify([token, coordinates]), plaintext);
    return new TextEncoder().encode(token);
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    const token = new TextDecoder('utf8', { fatal: true }).decode(ciphertext);
    const plaintext = this.#protected.get(
      JSON.stringify([token, fieldProtectionCoordinates(context)]),
    );
    if (plaintext === undefined) throw new FieldProtectionIntegrityError();
    return plaintext;
  }

  async keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    return createHmac('sha256', `test-only-secret:${purpose}`).update(plaintext).digest('hex');
  }
}

function fieldProtectionCoordinates(context: FieldProtectionContext): readonly unknown[] {
  return [
    context.purpose,
    context.recordId ?? null,
    context.householdId ?? null,
    context.memberId ?? null,
    context.channel ?? null,
    context.fieldName ?? null,
    context.relatedRecordIds === undefined ? null : [...context.relatedRecordIds],
  ];
}

async function seedBoundIdentity(db: Queryable, protector: FieldProtector): Promise<void> {
  const now = new Date();
  await db.query('INSERT INTO households (id, created_at, updated_at) VALUES ($1, $2, $2)', [
    HOUSEHOLD_ID,
    now,
  ]);
  await db.query('INSERT INTO users (id, created_at) VALUES ($1, $2)', [MEMBER_ID, now]);
  await db.query(
    `INSERT INTO household_memberships
      (id, household_id, user_id, roles, status, relationship, version, created_at, updated_at)
     VALUES ($1, $2, $1, ARRAY['family_steward'], 'active', 'father', 1, $3, $3)`,
    [MEMBER_ID, HOUSEHOLD_ID, now],
  );

  const address = {
    channel: CHANNEL,
    accountId: ACCOUNT_ID,
    externalUserId: EXTERNAL_USER_ID,
  };
  const addressFingerprint = await protector.keyedFingerprint(
    canonicalizeChannelIdentityAddress(address),
    CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  );
  const context = {
    recordId: BINDING_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: CHANNEL,
  } as const;
  const accountCiphertext = await protector.protectString(ACCOUNT_ID, {
    ...context,
    purpose: 'channel-identity-account-id:v1',
    fieldName: 'accountId',
  });
  const externalUserCiphertext = await protector.protectString(EXTERNAL_USER_ID, {
    ...context,
    purpose: 'channel-identity-external-user-id:v1',
    fieldName: 'externalUserId',
  });
  await db.query(
    `INSERT INTO channel_identities
      (id, household_id, user_id, channel, account_id_ciphertext,
       external_user_id_ciphertext, address_fingerprint, status, version, bound_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', 1, $8)`,
    [
      BINDING_ID,
      HOUSEHOLD_ID,
      MEMBER_ID,
      CHANNEL,
      Buffer.from(accountCiphertext),
      Buffer.from(externalUserCiphertext),
      addressFingerprint,
      now,
    ],
  );
}

function signedWebhook(receivedAt: Date) {
  const timestamp = Math.floor(receivedAt.valueOf() / 1_000).toString();
  const nonce = randomBytes(12).toString('hex');
  const rawBody = JSON.stringify({
    event_id: EXTERNAL_EVENT_ID,
    account_id: ACCOUNT_ID,
    user_id: EXTERNAL_USER_ID,
    type: 'text',
    text: SYNTHETIC_TEXT,
    sent_at: receivedAt.toISOString(),
  });
  return {
    rawBody,
    headers: {
      [MOCK_SIGNATURE_HEADERS.timestamp]: timestamp,
      [MOCK_SIGNATURE_HEADERS.nonce]: nonce,
      [MOCK_SIGNATURE_HEADERS.signature]: createMockWebhookSignature(
        WEBHOOK_SECRET,
        timestamp,
        nonce,
        rawBody,
      ),
    },
    receivedAt,
  };
}

function liveQueuePolicy(timeoutMs: number) {
  return {
    concurrency: 1,
    attempts: 3,
    timeoutMs,
    backoffDelayMs: 100,
    lockDurationMs: timeoutMs + 5_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 300,
    completedRetentionCount: 100,
    failedRetentionSeconds: 3_600,
    failedRetentionCount: 100,
  } as const;
}

async function loadOutboxEvent(db: Queryable, queueName: string, eventName: string) {
  return await eventually(async () => {
    const result = await db.query<{ id: string; status: string }>(
      `SELECT id, status
         FROM outbox_events
         WHERE household_id = $1 AND queue_name = $2 AND event_name = $3`,
      [HOUSEHOLD_ID, queueName, eventName],
    );
    return result.rows[0];
  }, `outbox event ${eventName} was not persisted`);
}

async function expectIdOnlyJob(
  registry: QueueRegistry,
  queueName: 'conversation' | 'delivery',
  outboxEventId: string,
  eventName: string,
): Promise<void> {
  const retained = await eventually(
    () => registry.get(queueName).client.getJob(outboxEventId),
    `retained ${queueName} job was not found`,
  );
  expect(retained).toMatchObject({ id: outboxEventId, name: eventName });
  expect(retained.data).toEqual({ householdId: HOUSEHOLD_ID, outboxEventId });
  expect(retained.data).not.toHaveProperty('messageId');
  expect(retained.data).not.toHaveProperty('outboundMessageId');
  expect(retained.data).not.toHaveProperty('text');
}

async function assertDurableUniqueness(db: Queryable, outboundMessageId: string): Promise<void> {
  const counts = await db.query<{
    callback_receipts: string;
    inbound_events: string;
    inbound_messages: string;
    outbound_messages: string;
    outbound_response_messages: string;
    outbox_events: string;
    consumptions: string;
    delivery_attempts: string;
    failures: string;
  }>(
    `SELECT
       (SELECT count(*)::text FROM channel_callback_receipts) AS callback_receipts,
       (SELECT count(*)::text FROM inbound_events) AS inbound_events,
       (SELECT count(*)::text FROM messages WHERE direction = 'inbound') AS inbound_messages,
       (SELECT count(*)::text FROM outbound_messages) AS outbound_messages,
       (SELECT count(*)::text FROM messages WHERE direction = 'outbound') AS outbound_response_messages,
       (SELECT count(*)::text FROM outbox_events) AS outbox_events,
       (SELECT count(*)::text FROM outbox_consumptions) AS consumptions,
       (SELECT count(*)::text FROM delivery_attempts) AS delivery_attempts,
       (SELECT count(*)::text FROM outbox_consumer_failures) AS failures`,
  );
  expect(counts.rows[0]).toEqual({
    callback_receipts: '1',
    inbound_events: '1',
    inbound_messages: '1',
    outbound_messages: '1',
    outbound_response_messages: '1',
    outbox_events: '2',
    consumptions: '2',
    delivery_attempts: '1',
    failures: '0',
  });

  const delivery = await db.query<{
    status: string;
    attempt_count: number;
    result: string;
  }>(
    `SELECT outbound.status, outbound.attempt_count, attempt.result
     FROM outbound_messages AS outbound
     JOIN delivery_attempts AS attempt
       ON attempt.household_id = outbound.household_id
      AND attempt.outbound_message_id = outbound.id
     WHERE outbound.household_id = $1 AND outbound.id = $2`,
    [HOUSEHOLD_ID, outboundMessageId],
  );
  expect(delivery.rows).toEqual([{ status: 'delivered', attempt_count: 1, result: 'delivered' }]);

  const receipts = await db.query<{ consumer_name: string; count: string }>(
    `SELECT consumer_name, count(*)::text AS count
     FROM outbox_consumptions
     GROUP BY consumer_name
     ORDER BY consumer_name`,
  );
  expect(receipts.rows).toEqual([
    { consumer_name: TRANSACTIONAL_CONVERSATION_CONSUMER, count: '1' },
    { consumer_name: AUTHORIZED_DELIVERY_CONSUMER, count: '1' },
  ]);
}

async function eventually<Value>(
  operation: () => Promise<Value | undefined>,
  failureMessage: string,
  timeoutMs = 15_000,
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
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(failureMessage, lastError === undefined ? undefined : { cause: lastError });
}

function publishFailureCount(result: {
  publishUncertain: number;
  retryWait: number;
  dead: number;
  failedPermanent: number;
}): number {
  return result.publishUncertain + result.retryWait + result.dead + result.failedPermanent;
}

function publishResolutionCount(result: {
  published: number;
  duplicate: number;
  leaseLost: number;
}): number {
  // A fast consumer may commit its PostgreSQL receipt before the publisher can
  // mark the same outbox lease, in which case publishAvailable reports leaseLost.
  return result.published + result.duplicate + result.leaseLost;
}

async function closeWorkers(
  conversationWorker: BullMqOutboxWorker | undefined,
  deliveryWorker: BullMqOutboxWorker | undefined,
): Promise<void> {
  const results = await Promise.allSettled([conversationWorker?.close(), deliveryWorker?.close()]);
  const error = firstRejected(results);
  if (error !== undefined) throw cleanupFailure(error);
}

async function cleanupRedisQueues(
  redisUrl: string,
  namespace: string,
  keyPrefix: string,
  queueNames: readonly ('conversation' | 'delivery')[],
): Promise<void> {
  const connection = redisConnectionFromUrl(redisUrl);
  for (const queueName of queueNames) {
    const physicalName = `${namespace}.${queueName}`;
    const cleanup = new Queue(physicalName, { connection, prefix: keyPrefix });
    try {
      await cleanup.waitUntilReady();
      await cleanup.obliterate({ force: true });
    } finally {
      await cleanup.close();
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
  if (!/^pa_text_loop_[0-9a-f]{16}$/u.test(schema)) {
    throw new TypeError('Unsafe live-test schema name');
  }
}

function quoteIdentifier(identifier: string): string {
  assertSafeSchema(identifier);
  return `"${identifier}"`;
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

function cleanupFailure(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error('Persistent text loop cleanup failed');
}
