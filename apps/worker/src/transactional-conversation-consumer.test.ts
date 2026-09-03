import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import {
  IdempotentOutboxConsumer,
  type HouseholdTransactionPort,
  type JsonObject,
  type Queryable,
} from '@parenting-assistant/db';
import {
  PermanentQueueHandlerError,
  RetryableQueueHandlerError,
  type OutboxQueueDelivery,
} from '@parenting-assistant/queue';
import { describe, expect, it, vi } from 'vitest';

import {
  CHANNEL_MESSAGE_RECEIVED_EVENT,
  createTransactionalConversationQueueHandler,
  type TransactionalConversationInput,
} from './transactional-conversation-consumer.js';

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const OUTBOX_EVENT_ID = '00000000-0000-7000-8000-000000000002';
const INBOUND_EVENT_ID = '00000000-0000-7000-8000-000000000003';
const MESSAGE_ID = '00000000-0000-7000-8000-000000000004';

type StoredEvent = Readonly<{
  eventName: string;
  aggregateType: string;
  aggregateId: string;
  payload: JsonObject;
}>;

function queueDelivery(
  signal: AbortSignal,
  overrides: Partial<OutboxQueueDelivery> = {},
): OutboxQueueDelivery {
  return Object.freeze({
    queueClass: 'conversation',
    eventName: CHANNEL_MESSAGE_RECEIVED_EVENT,
    householdId: HOUSEHOLD_ID,
    outboxEventId: OUTBOX_EVENT_ID,
    attempt: 1,
    signal,
    ...overrides,
  });
}

function createHarness(overrides: Partial<StoredEvent> = {}) {
  const event: StoredEvent = Object.freeze({
    eventName: CHANNEL_MESSAGE_RECEIVED_EVENT,
    aggregateType: 'inbound_event',
    aggregateId: INBOUND_EVENT_ID,
    payload: Object.freeze({
      inboundEventId: INBOUND_EVENT_ID,
      messageId: MESSAGE_ID,
    }),
    ...overrides,
  });
  let receiptCommitted = false;
  let domainWrites = 0;
  let queryCount = 0;
  const transactions: HouseholdTransactionPort = {
    async withHouseholdTransaction(_householdId, operation) {
      let stagedReceipt = receiptCommitted;
      let stagedWrites = domainWrites;
      const transaction = {
        query: vi.fn(async (sql: string) => {
          queryCount += 1;
          if (sql.includes('FROM outbox_events')) {
            return {
              rows: [
                {
                  id: OUTBOX_EVENT_ID,
                  household_id: HOUSEHOLD_ID,
                  queue_name: 'conversation',
                  event_name: event.eventName,
                  aggregate_type: event.aggregateType,
                  aggregate_id: event.aggregateId,
                  payload: event.payload,
                  payload_fingerprint: createHash('sha256')
                    .update(canonicalJson(event.payload))
                    .digest('hex'),
                  status: 'published',
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('INSERT INTO outbox_consumptions')) {
            if (stagedReceipt) return { rows: [], rowCount: 0 };
            stagedReceipt = true;
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('synthetic_')) stagedWrites += 1;
          return { rows: [], rowCount: 1 };
        }),
      } as unknown as Queryable;

      const result = await operation(transaction);
      receiptCommitted = stagedReceipt;
      domainWrites = stagedWrites;
      return result;
    },
  };

  return {
    consumer: new IdempotentOutboxConsumer(transactions),
    receiptCommitted: () => receiptCommitted,
    domainWrites: () => domainWrites,
    queryCount: () => queryCount,
  };
}

function canonicalJson(value: JsonObject): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))),
  );
}

describe('transactional conversation queue consumer', () => {
  it('is the package default while direct-delivery legacy code requires an explicit subpath', async () => {
    const manifest = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as {
      main?: string;
      exports?: Readonly<Record<string, Readonly<{ default?: string }>>>;
    };

    expect(manifest.main).toBe('./dist/transactional-conversation-consumer.js');
    expect(manifest.exports?.['.']?.default).toBe('./dist/transactional-conversation-consumer.js');
    expect(manifest.exports?.['.']?.default).not.toContain('conversation-job-worker.js');
    expect(manifest.exports?.['./persistent-conversation-processor']?.default).toBe(
      './dist/persistent-conversation-processor.js',
    );
    expect(manifest.exports?.['./authorized-delivery-handler']?.default).toBe(
      './dist/authorized-delivery-handler.js',
    );
    expect(manifest.exports?.['./onboarding-delivery-dispatcher']?.default).toBe(
      './dist/onboarding-delivery-dispatcher.js',
    );
    expect(manifest.exports?.['./legacy-conversation-job-worker']?.default).toBe(
      './dist/conversation-job-worker.js',
    );
  });

  it('commits the processor effects once and gives it only verified transaction-local inputs', async () => {
    const harness = createHarness();
    const received: TransactionalConversationInput[] = [];
    const processor = {
      process: vi.fn(async (input: TransactionalConversationInput) => {
        received.push(input);
        await input.transaction.query('INSERT INTO synthetic_outbound_messages (id) VALUES ($1)', [
          MESSAGE_ID,
        ]);
      }),
    };
    const handler = createTransactionalConversationQueueHandler({
      consumer: harness.consumer,
      processor,
    });
    const signal = new AbortController().signal;

    await expect(handler(queueDelivery(signal))).resolves.toBe('processed');
    await expect(handler(queueDelivery(signal))).resolves.toBe('duplicate');

    expect(processor.process).toHaveBeenCalledTimes(1);
    expect(harness.receiptCommitted()).toBe(true);
    expect(harness.domainWrites()).toBe(1);
    expect(Object.keys(received[0] ?? {}).sort()).toEqual([
      'householdId',
      'inboundEventId',
      'messageId',
      'outboxEventId',
      'signal',
      'transaction',
    ]);
    expect(received[0]).toMatchObject({
      householdId: HOUSEHOLD_ID,
      outboxEventId: OUTBOX_EVENT_ID,
      inboundEventId: INBOUND_EVENT_ID,
      messageId: MESSAGE_ID,
      signal,
    });
    expect(Object.isFrozen(received[0])).toBe(true);
    expect(received[0]).not.toHaveProperty('channel');
    expect(received[0]).not.toHaveProperty('adapter');
    expect(received[0]).not.toHaveProperty('deliver');
  });

  it('permanently rejects strict-payload tampering without disclosing the payload', async () => {
    const sensitiveMarker = 'private-household-text-must-not-escape';
    const harness = createHarness({
      payload: Object.freeze({
        inboundEventId: INBOUND_EVENT_ID,
        messageId: MESSAGE_ID,
        unexpected: sensitiveMarker,
      }),
    });
    const processor = { process: vi.fn() };
    const handler = createTransactionalConversationQueueHandler({
      consumer: harness.consumer,
      processor,
    });

    const failure = await handler(queueDelivery(new AbortController().signal)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(PermanentQueueHandlerError);
    expect(String(failure)).not.toContain(sensitiveMarker);
    expect(processor.process).not.toHaveBeenCalled();
    expect(harness.receiptCommitted()).toBe(false);
    expect(harness.domainWrites()).toBe(0);
  });

  it('permanently rejects an unknown route before opening a database transaction', async () => {
    const harness = createHarness();
    const processor = { process: vi.fn() };
    const handler = createTransactionalConversationQueueHandler({
      consumer: harness.consumer,
      processor,
    });

    await expect(
      handler(
        queueDelivery(new AbortController().signal, {
          eventName: 'channel.message.unexpected.v1',
        }),
      ),
    ).rejects.toBeInstanceOf(PermanentQueueHandlerError);
    expect(processor.process).not.toHaveBeenCalled();
    expect(harness.queryCount()).toBe(0);
  });

  it('rolls back the receipt and processor writes when the attempt is aborted', async () => {
    const harness = createHarness();
    const controller = new AbortController();
    const processor = {
      async process(input: TransactionalConversationInput) {
        await input.transaction.query('UPDATE synthetic_state SET version = version + 1');
        controller.abort();
      },
    };
    const handler = createTransactionalConversationQueueHandler({
      consumer: harness.consumer,
      processor,
    });

    await expect(handler(queueDelivery(controller.signal))).rejects.toBeInstanceOf(
      RetryableQueueHandlerError,
    );
    expect(harness.receiptCommitted()).toBe(false);
    expect(harness.domainWrites()).toBe(0);
  });

  it('replaces an unknown processor exception with a safe retryable failure', async () => {
    const sensitiveMarker = 'provider-error-with-private-prompt';
    const harness = createHarness();
    const handler = createTransactionalConversationQueueHandler({
      consumer: harness.consumer,
      processor: {
        process: () => Promise.reject(new Error(sensitiveMarker)),
      },
    });

    const failure = await handler(queueDelivery(new AbortController().signal)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(RetryableQueueHandlerError);
    expect(String(failure)).not.toContain(sensitiveMarker);
    expect(harness.receiptCommitted()).toBe(false);
    expect(harness.domainWrites()).toBe(0);
  });
});
