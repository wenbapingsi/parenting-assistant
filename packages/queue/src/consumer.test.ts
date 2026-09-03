import { describe, expect, it, vi } from 'vitest';

import {
  IdempotentOutboxConsumer,
  type HouseholdTransactionPort,
  type Queryable,
} from '@parenting-assistant/db';

import {
  PermanentQueueHandlerError,
  RetryableQueueHandlerError,
  createTransactionalOutboxHandler,
  type OutboxQueueDelivery,
} from './index.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const outboxEventId = '00000000-0000-7000-8000-000000000002';
const aggregateId = '00000000-0000-7000-8000-000000000003';

function delivery(signal: AbortSignal, overrides: Partial<OutboxQueueDelivery> = {}) {
  return {
    queueClass: 'conversation',
    eventName: 'channel.message.received.v1',
    householdId,
    outboxEventId,
    attempt: 1,
    signal,
    ...overrides,
  } as const;
}

function transactionHarness() {
  let receiptCommitted = false;
  let domainWrites = 0;
  const queries: string[] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const transactionPort: HouseholdTransactionPort = {
    async withHouseholdTransaction(_householdId, operation, options = {}) {
      signals.push(options.signal);
      let stagedReceipt = receiptCommitted;
      let stagedWrites = domainWrites;
      const query = vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('INSERT INTO outbox_consumptions')) {
          if (stagedReceipt) return { rows: [], rowCount: 0 };
          stagedReceipt = true;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE outbox_events')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('DELETE FROM outbox_consumer_failures')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM outbox_events')) {
          return {
            rows: [
              {
                id: outboxEventId,
                household_id: householdId,
                queue_name: 'conversation',
                event_name: 'channel.message.received.v1',
                aggregate_type: 'inbound_event',
                aggregate_id: aggregateId,
                payload: { messageId: 'msg-1' },
                payload_fingerprint:
                  'c8479e3ee50534cb67d8c517a2bf942b7a2e0b69429e373d14543e56c6d0dddf',
                status: 'published',
              },
            ],
            rowCount: 1,
          };
        }
        stagedWrites += 1;
        return { rows: [], rowCount: 1 };
      });
      const result = await operation({ query } as unknown as Queryable);
      receiptCommitted = stagedReceipt;
      domainWrites = stagedWrites;
      return result;
    },
  };
  return {
    consumer: new IdempotentOutboxConsumer(transactionPort),
    queries,
    receiptCommitted: () => receiptCommitted,
    domainWrites: () => domainWrites,
    signals,
  };
}

describe('transactional outbox queue handler', () => {
  it('loads by household scope and commits the receipt with database effects once', async () => {
    const harness = transactionHarness();
    const handler = createTransactionalOutboxHandler({
      consumer: harness.consumer,
      queueClass: 'conversation',
      consumerName: 'conversation.consumer.v1',
      handlers: {
        'channel.message.received.v1': async (event, transaction) => {
          expect(event.payload).toEqual({ messageId: 'msg-1' });
          await transaction.query('UPDATE synthetic_domain_state SET version = version + 1');
        },
      },
    });
    const signal = new AbortController().signal;

    await expect(handler(delivery(signal))).resolves.toBe('processed');
    await expect(handler(delivery(signal))).resolves.toBe('duplicate');

    expect(harness.receiptCommitted()).toBe(true);
    expect(harness.domainWrites()).toBe(1);
    expect(harness.signals).toEqual([signal, signal]);
    expect(
      harness.queries.some(
        (sql) =>
          sql.includes('queue_name = $3') &&
          sql.includes('event_name = $4') &&
          sql.includes("status IN ('publishing', 'published'"),
      ),
    ).toBe(true);
  });

  it('rolls back a late handler result when the worker signal was aborted', async () => {
    const harness = transactionHarness();
    const controller = new AbortController();
    const handler = createTransactionalOutboxHandler({
      consumer: harness.consumer,
      queueClass: 'conversation',
      consumerName: 'conversation.consumer.v1',
      handlers: {
        'channel.message.received.v1': async (_event, transaction) => {
          await transaction.query('UPDATE synthetic_domain_state SET version = version + 1');
          controller.abort();
        },
      },
    });

    await expect(handler(delivery(controller.signal))).rejects.toBeInstanceOf(
      RetryableQueueHandlerError,
    );
    expect(harness.receiptCommitted()).toBe(false);
    expect(harness.domainWrites()).toBe(0);
  });

  it('permanently rejects a queue or event route mismatch before business writes', async () => {
    const harness = transactionHarness();
    const businessHandler = vi.fn();
    const handler = createTransactionalOutboxHandler({
      consumer: harness.consumer,
      queueClass: 'conversation',
      consumerName: 'conversation.consumer.v1',
      handlers: { 'channel.message.received.v1': businessHandler },
    });

    await expect(
      handler(delivery(new AbortController().signal, { queueClass: 'document' })),
    ).rejects.toBeInstanceOf(PermanentQueueHandlerError);
    expect(businessHandler).not.toHaveBeenCalled();
    expect(harness.queries).toHaveLength(0);
  });
});
