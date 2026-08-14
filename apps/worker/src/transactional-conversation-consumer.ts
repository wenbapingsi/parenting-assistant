import { ChannelMessageReceivedEventSchema } from '@parenting-assistant/contracts';
import type { IdempotentOutboxConsumer, Queryable } from '@parenting-assistant/db';
import {
  PermanentQueueHandlerError,
  createTransactionalOutboxHandler,
  type IdempotentOutboxJobHandler,
  type TransactionalOutboxEventHandler,
} from '@parenting-assistant/queue';

export const CHANNEL_MESSAGE_RECEIVED_EVENT = 'channel.message.received.v1' as const;
export const TRANSACTIONAL_CONVERSATION_CONSUMER = 'conversation.processor.v1' as const;

export type TransactionalConversationInput = Readonly<{
  householdId: string;
  outboxEventId: string;
  inboundEventId: string;
  messageId: string;
  transaction: Queryable;
  signal: AbortSignal;
}>;

/**
 * Production conversation application boundary.
 *
 * Implementations may only make database changes through `transaction` and
 * must enqueue delivery through the transactional outbox. They must not call
 * a model provider, channel adapter, webhook, or any other external side
 * effect. Provider work that cannot be made transaction-local requires a
 * separate durable workflow; channel delivery is always a separate consumer.
 */
export interface TransactionalConversationProcessor {
  process(input: TransactionalConversationInput): Promise<void>;
}

export type TransactionalConversationConsumerOptions = Readonly<{
  consumer: IdempotentOutboxConsumer;
  processor: TransactionalConversationProcessor;
}>;

/**
 * Composes the production conversation route without granting it channel
 * delivery capabilities. PostgreSQL owns both the idempotency receipt and all
 * processor effects; a late abort therefore rolls back both together.
 */
export function createTransactionalConversationQueueHandler(
  options: TransactionalConversationConsumerOptions,
): IdempotentOutboxJobHandler {
  requireProcessor(options.processor);

  const handleChannelMessage: TransactionalOutboxEventHandler = async (
    event,
    transaction,
    signal,
  ) => {
    const parsed = ChannelMessageReceivedEventSchema.safeParse({
      id: event.id,
      type: event.eventName,
      payload: event.payload,
    });
    if (
      !parsed.success ||
      event.aggregateType !== 'inbound_event' ||
      event.aggregateId !== parsed.data.payload.inboundEventId
    ) {
      // Never include validation issues or payload excerpts: the outbox row
      // may have been corrupted and could contain household-sensitive text.
      throw new PermanentQueueHandlerError('QUEUE_HANDLER_PERMANENT_FAILURE');
    }

    await options.processor.process(
      Object.freeze({
        householdId: event.householdId,
        outboxEventId: parsed.data.id,
        inboundEventId: parsed.data.payload.inboundEventId,
        messageId: parsed.data.payload.messageId,
        transaction,
        signal,
      }),
    );
  };

  return createTransactionalOutboxHandler({
    consumer: options.consumer,
    queueClass: 'conversation',
    consumerName: TRANSACTIONAL_CONVERSATION_CONSUMER,
    handlers: { [CHANNEL_MESSAGE_RECEIVED_EVENT]: handleChannelMessage },
  });
}

function requireProcessor(
  processor: TransactionalConversationProcessor,
): asserts processor is TransactionalConversationProcessor {
  if (processor === undefined || typeof processor.process !== 'function') {
    throw new TypeError('A transactional conversation processor is required');
  }
}
