import {
  OutboxValidationError,
  type ConsumableOutboxEvent,
  type IdempotentOutboxConsumer,
  type Queryable,
} from '@parenting-assistant/db';

import type { QueueClass } from './contracts.js';
import {
  PermanentQueueHandlerError,
  QueueHandlerError,
  RetryableQueueHandlerError,
} from './errors.js';
import {
  defineIdempotentOutboxJobHandler,
  type IdempotentOutboxJobHandler,
  type OutboxQueueDelivery,
} from './worker.js';

export type TransactionalOutboxEventHandler = (
  event: ConsumableOutboxEvent,
  transaction: Queryable,
  signal: AbortSignal,
) => Promise<void>;

export type TransactionalOutboxHandlerMap = Readonly<
  Record<string, TransactionalOutboxEventHandler>
>;

export type TransactionalOutboxHandlerOptions = Readonly<{
  consumer: IdempotentOutboxConsumer;
  queueClass: QueueClass;
  consumerName: string;
  handlers: TransactionalOutboxHandlerMap;
}>;

/**
 * Composes a BullMQ delivery with the PostgreSQL receipt and event load. The
 * receipt, event-specific database effects, and final abort check share one
 * transaction. Handlers must not perform non-idempotent external effects.
 */
export function createTransactionalOutboxHandler(
  options: TransactionalOutboxHandlerOptions,
): IdempotentOutboxJobHandler {
  return defineIdempotentOutboxJobHandler(options.consumerName, async (delivery) => {
    assertDeliveryRoute(delivery, options.queueClass);
    const handler = options.handlers[delivery.eventName];
    if (handler === undefined) {
      throw new PermanentQueueHandlerError('QUEUE_HANDLER_PERMANENT_FAILURE');
    }

    try {
      return await options.consumer.consumeOnce(
        {
          householdId: delivery.householdId,
          outboxEventId: delivery.outboxEventId,
          queueName: delivery.queueClass,
          eventName: delivery.eventName,
          consumerName: options.consumerName,
        },
        async (event, transaction) => {
          assertNotAborted(delivery.signal);
          if (
            event.id !== delivery.outboxEventId ||
            event.householdId !== delivery.householdId ||
            event.queueName !== delivery.queueClass ||
            event.eventName !== delivery.eventName
          ) {
            throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
          }
          await handler(event, transaction, delivery.signal);
          // If BullMQ timed out while the handler was unwinding, force the
          // transaction to roll back instead of committing a late receipt.
          assertNotAborted(delivery.signal);
        },
        delivery.signal,
      );
    } catch (error) {
      if (error instanceof QueueHandlerError) throw error;
      if (error instanceof OutboxValidationError) {
        throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_FOUND');
      }
      throw new RetryableQueueHandlerError('QUEUE_HANDLER_EXCEPTION');
    }
  });
}

function assertDeliveryRoute(delivery: OutboxQueueDelivery, queueClass: QueueClass): void {
  if (delivery.queueClass !== queueClass) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
  }
}
