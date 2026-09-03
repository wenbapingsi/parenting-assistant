import type { Queryable } from '@parenting-assistant/db';
import { evaluateSafety, type SafetyEvaluationResult } from '@parenting-assistant/safety';

import type {
  TransactionalConversationInput,
  TransactionalConversationProcessor,
} from './transactional-conversation-consumer.js';

export const SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE = Object.freeze({
  purpose: 'synthetic-safe-unavailable.v1',
  text: '智能回答尚未启用。你的消息已安全接收；当前仅提供已启用的安全分流，不会生成或披露任何家庭内容。',
});

export type AuthorizedInboundText = Readonly<{
  householdId: string;
  inboundEventId: string;
  messageId: string;
  conversationId: string;
  memberId: string;
  bindingId: string;
  membershipVersion: number;
  bindingVersion: number;
  channel: string;
  adapterId: string;
  adapterVersion: string;
  body: string;
  normalizedBody: string;
}>;

export type DeterministicReplyWriteResult = Readonly<{
  deduplicated: boolean;
  inboundEventId: string;
  responseMessageId: string;
  outboundMessageId: string;
  deliveryOutboxEventId: string;
  status: string;
}>;

/**
 * Narrow persistence port implemented by `PgDeterministicReplyWriter`.
 *
 * Both calls receive the transaction owned by `IdempotentOutboxConsumer`.
 * Implementations must reload and revalidate the authoritative route during
 * `writeReplyInTransaction`; the worker never treats the first projection as
 * an authorization capability.
 */
export interface DeterministicReplyWriterPort {
  loadAuthorizedInboundInTransaction(
    transaction: Queryable,
    input: Readonly<{
      householdId: string;
      inboundEventId: string;
      messageId?: string;
    }>,
  ): Promise<AuthorizedInboundText>;

  writeReplyInTransaction(
    transaction: Queryable,
    input: Readonly<{
      householdId: string;
      inboundEventId: string;
      body: string;
      purpose: string;
      maxDeliveryAttempts?: number;
    }>,
  ): Promise<DeterministicReplyWriteResult>;
}

export type PgDeterministicConversationProcessorOptions = Readonly<{
  writer: DeterministicReplyWriterPort;
  maxDeliveryAttempts?: number;
}>;

/**
 * Persistent P1 processor for the transaction-only conversation boundary.
 *
 * It performs only local safety evaluation and database work. In particular,
 * it has no generation-provider or channel-adapter capability. Ordinary input
 * receives a fixed unavailable response until a separate durable generation
 * workflow exists.
 */
export class PgDeterministicConversationProcessor implements TransactionalConversationProcessor {
  readonly #writer: DeterministicReplyWriterPort;
  readonly #maxDeliveryAttempts: number | undefined;

  constructor(options: PgDeterministicConversationProcessorOptions) {
    if (
      options.writer === undefined ||
      typeof options.writer.loadAuthorizedInboundInTransaction !== 'function' ||
      typeof options.writer.writeReplyInTransaction !== 'function'
    ) {
      throw new TypeError('A deterministic PostgreSQL reply writer is required');
    }
    if (
      options.maxDeliveryAttempts !== undefined &&
      (!Number.isSafeInteger(options.maxDeliveryAttempts) ||
        options.maxDeliveryAttempts < 1 ||
        options.maxDeliveryAttempts > 25)
    ) {
      throw new TypeError('maxDeliveryAttempts must be an integer from 1 to 25');
    }
    this.#writer = options.writer;
    this.#maxDeliveryAttempts = options.maxDeliveryAttempts;
  }

  async process(input: TransactionalConversationInput): Promise<void> {
    assertNotAborted(input.signal);
    const inbound = await this.#writer.loadAuthorizedInboundInTransaction(input.transaction, {
      householdId: input.householdId,
      inboundEventId: input.inboundEventId,
      messageId: input.messageId,
    });
    assertCanonicalInbound(inbound, input);
    assertNotAborted(input.signal);

    // No classifier, provider, configured rule pack, or ordinary health-answer
    // capability is injected into this durable transaction.
    const safety = await evaluateSafety(
      { text: inbound.normalizedBody },
      { healthAnswersEnabled: false },
    );
    const reply = deterministicReplyForSafety(safety);
    assertNotAborted(input.signal);

    const written = await this.#writer.writeReplyInTransaction(input.transaction, {
      householdId: input.householdId,
      inboundEventId: input.inboundEventId,
      body: reply.body,
      purpose: reply.purpose,
      ...(this.#maxDeliveryAttempts === undefined
        ? {}
        : { maxDeliveryAttempts: this.#maxDeliveryAttempts }),
    });
    if (written.inboundEventId !== input.inboundEventId) {
      throw new Error('Deterministic reply writer returned a mismatched inbound event');
    }
    assertNotAborted(input.signal);
  }
}

export type DeterministicReply = Readonly<{ body: string; purpose: string }>;

export function deterministicReplyForSafety(safety: SafetyEvaluationResult): DeterministicReply {
  if (safety.route === 'continue') {
    return {
      body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
      purpose: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
    };
  }
  const response = safety.response;
  if (response === undefined || response.route !== safety.route) {
    throw new Error('Safety control plane returned an invalid deterministic response');
  }
  return {
    body: response.text,
    purpose: `safety-response.${response.templateVersion.toLowerCase()}`,
  };
}

function assertCanonicalInbound(
  inbound: AuthorizedInboundText,
  input: TransactionalConversationInput,
): void {
  if (
    inbound.householdId !== input.householdId ||
    inbound.inboundEventId !== input.inboundEventId ||
    inbound.messageId !== input.messageId ||
    inbound.normalizedBody.length === 0
  ) {
    throw new Error('Authorized inbound projection does not match the queue event');
  }
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('Transactional conversation processing was aborted');
  }
}
