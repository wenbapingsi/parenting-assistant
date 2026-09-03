import type { Queryable } from '@parenting-assistant/db';
import { classifyAgentIntents } from '@parenting-assistant/agent';
import { evaluateSafety } from '@parenting-assistant/safety';

import type {
  TransactionalConversationInput,
  TransactionalConversationProcessor,
} from './transactional-conversation-consumer.js';
import {
  deterministicReplyForSafety,
  type AuthorizedInboundText,
  type DeterministicReplyWriterPort,
} from './persistent-conversation-processor.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export const SYNTHETIC_ADVISORY_GENERATION_PURPOSE = 'synthetic-advisory.v1' as const;
export const SYNTHETIC_ADVISORY_FIXTURE_TEXT = '如何帮助宝宝养成收拾玩具的习惯？' as const;

/**
 * The first external-provider slice accepts one public, code-reviewed fixture
 * only. A synthetic household or mock channel is not provenance for arbitrary
 * text, so exact fixture membership is rechecked before scheduling and calling.
 */
export function isApprovedSyntheticAdvisoryRequest(text: string): boolean {
  return text === SYNTHETIC_ADVISORY_FIXTURE_TEXT;
}

export type PreparedGenerationRun = Readonly<{
  deduplicated: boolean;
  householdId: string;
  runId: string;
  requestedOutboxEventId: string;
  status: string;
}>;

export interface GenerationRunPreparerPort {
  prepareRunInTransaction(
    transaction: Queryable,
    input: Readonly<{
      householdId: string;
      inboundEventId: string;
      request: string;
      purpose: string;
      maxAttempts?: number;
    }>,
  ): Promise<PreparedGenerationRun>;
}

export type PgSyntheticGenerationSchedulingProcessorOptions = Readonly<{
  writer: DeterministicReplyWriterPort;
  generation: GenerationRunPreparerPort;
  syntheticHouseholdId: string;
  maxGenerationAttempts?: number;
  maxDeliveryAttempts?: number;
}>;

/**
 * Transaction-only scheduler for the explicit synthetic generation profile.
 *
 * Local safety and authorization are evaluated before a run is created. The
 * model is never called here: this transaction only persists an encrypted run
 * plus an ID-only generation outbox event. All non-advisory and health routes
 * continue to use deterministic local responses.
 */
export class PgSyntheticGenerationSchedulingProcessor implements TransactionalConversationProcessor {
  readonly #writer: DeterministicReplyWriterPort;
  readonly #generation: GenerationRunPreparerPort;
  readonly #syntheticHouseholdId: string;
  readonly #maxGenerationAttempts: number;
  readonly #maxDeliveryAttempts: number | undefined;

  constructor(options: PgSyntheticGenerationSchedulingProcessorOptions) {
    if (
      typeof options.writer?.loadAuthorizedInboundInTransaction !== 'function' ||
      typeof options.writer?.writeReplyInTransaction !== 'function' ||
      typeof options.generation?.prepareRunInTransaction !== 'function'
    ) {
      throw new TypeError('Synthetic generation scheduling dependencies are incomplete');
    }
    if (!UUID_V7_PATTERN.test(options.syntheticHouseholdId)) {
      throw new TypeError('Synthetic generation household is invalid');
    }
    this.#maxGenerationAttempts = boundedAttempts(options.maxGenerationAttempts ?? 1, 3);
    this.#maxDeliveryAttempts =
      options.maxDeliveryAttempts === undefined
        ? undefined
        : boundedAttempts(options.maxDeliveryAttempts, 25);
    this.#writer = options.writer;
    this.#generation = options.generation;
    this.#syntheticHouseholdId = options.syntheticHouseholdId;
  }

  async process(input: TransactionalConversationInput): Promise<void> {
    assertActive(input.signal);
    if (input.householdId !== this.#syntheticHouseholdId) {
      throw new Error('Synthetic generation scope does not match the queue event');
    }
    const inbound = await this.#writer.loadAuthorizedInboundInTransaction(input.transaction, {
      householdId: input.householdId,
      inboundEventId: input.inboundEventId,
      messageId: input.messageId,
    });
    assertCanonicalInbound(inbound, input);
    assertActive(input.signal);

    const safety = await evaluateSafety(
      { text: inbound.normalizedBody },
      { healthAnswersEnabled: false },
    );
    const intents = classifyAgentIntents(inbound.normalizedBody);
    if (
      safety.route === 'continue' &&
      safety.riskLevel === 'non_health' &&
      intents.length === 1 &&
      intents[0] === 'consultation' &&
      inbound.channel === 'mock' &&
      isApprovedSyntheticAdvisoryRequest(inbound.normalizedBody)
    ) {
      const prepared = await this.#generation.prepareRunInTransaction(input.transaction, {
        householdId: input.householdId,
        inboundEventId: input.inboundEventId,
        request: inbound.normalizedBody,
        purpose: SYNTHETIC_ADVISORY_GENERATION_PURPOSE,
        maxAttempts: this.#maxGenerationAttempts,
      });
      if (
        prepared.householdId !== input.householdId ||
        !UUID_V7_PATTERN.test(prepared.runId) ||
        !UUID_V7_PATTERN.test(prepared.requestedOutboxEventId) ||
        ![
          'queued',
          'calling',
          'retry_wait',
          'succeeded',
          'fallback_completed',
          'failed_permanent',
          'call_uncertain',
          'cancelled',
        ].includes(prepared.status)
      ) {
        throw new Error('Generation repository returned an invalid prepared run');
      }
      assertActive(input.signal);
      return;
    }

    const reply = deterministicReplyForSafety(safety);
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
    assertActive(input.signal);
  }
}

function assertCanonicalInbound(
  inbound: AuthorizedInboundText,
  input: TransactionalConversationInput,
): void {
  if (
    inbound.householdId !== input.householdId ||
    inbound.inboundEventId !== input.inboundEventId ||
    inbound.messageId !== input.messageId ||
    inbound.normalizedBody.length < 1
  ) {
    throw new Error('Authorized inbound projection does not match the queue event');
  }
}

function boundedAttempts(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new TypeError('Synthetic generation attempt budget is invalid');
  }
  return value;
}

function assertActive(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('Synthetic generation scheduling was aborted');
}
