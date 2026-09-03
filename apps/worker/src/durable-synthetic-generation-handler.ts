import { classifyAgentIntents, renderAgentDecision } from '@parenting-assistant/agent';
import {
  AdvisoryGenerationOutputSchema,
  AgentDecisionSchema,
  AgentGenerationRequestedEventSchema,
  type AgentDecision,
} from '@parenting-assistant/contracts';
import {
  GenerationRunLeaseConflictError,
  GenerationRunPersistenceError,
  GenerationRunValidationError,
  OutboxEventLoader,
  OutboxValidationError,
  type ConsumableOutboxEvent,
  type HouseholdTransactionPort,
  type IdempotentOutboxConsumer,
  type Queryable,
} from '@parenting-assistant/db';
import {
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
  OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION,
  ProviderOperationError,
  ProviderPolicyError,
  type GenerationProvider,
  type ProviderMetadata,
} from '@parenting-assistant/providers';
import {
  PermanentQueueHandlerError,
  QueueHandlerError,
  RetryableQueueHandlerError,
  defineIdempotentOutboxJobHandler,
  type IdempotentOutboxJobHandler,
  type OutboxQueueDelivery,
} from '@parenting-assistant/queue';
import { evaluateSafety, validateGeneratedSafety } from '@parenting-assistant/safety';

import {
  SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE,
  type DeterministicReplyWriterPort,
} from './persistent-conversation-processor.js';
import { withIndependentFinalizationSignal } from './authorized-delivery-handler.js';
import { isApprovedSyntheticAdvisoryRequest } from './persistent-synthetic-generation-processor.js';

export const GENERATION_QUEUE = 'generation' as const;
export const GENERATION_REQUESTED_EVENT = 'agent.generation.requested.v1' as const;
export const GENERATION_CONSUMER = 'agent.generator.v1' as const;

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const WORKER_ID_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/u;

export type GenerationProviderSelection = Readonly<{
  provider: 'mock' | 'openai-responses' | 'minimax' | 'glm';
  model: string;
  modelVersion: string;
  region: string;
  retentionMode: 'zero_data_retention' | 'contractual_no_training' | 'provider_default';
}>;

export type GenerationRunFence = Readonly<{
  householdId: string;
  runId: string;
  outboxEventId: string;
  attemptId: string;
  attemptNumber: number;
  rowVersion: number;
  leaseOwner: string;
  leaseToken: string;
}>;

export type GenerationMinimalRequest = Readonly<{
  text: string;
  purpose: string;
  inboundEventId: string;
  sourceMessageId: string;
  conversationId: string;
  memberId: string;
  bindingId: string;
  membershipVersion: number;
  bindingVersion: number;
  channel: string;
}>;

export type GenerationCallLease = GenerationRunFence &
  Readonly<{
    request: GenerationMinimalRequest;
    provider: GenerationProviderSelection;
    maxAttempts: number;
    leasedUntil: string;
  }>;

export type GenerationTerminalStatus =
  'succeeded' | 'fallback_completed' | 'failed_permanent' | 'call_uncertain' | 'cancelled';

export type ClaimGenerationRunResult =
  | Readonly<{ kind: 'claimed'; lease: GenerationCallLease }>
  | Readonly<{
      kind: 'terminal';
      householdId: string;
      runId: string;
      outboxEventId: string;
      inboundEventId: string;
      rowVersion: number;
      status: GenerationTerminalStatus;
    }>;

export type GenerationProviderResultMetrics = Readonly<{
  providerRequestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  latencyMs?: number;
  estimatedCostMicrounits?: number;
  costCurrency?: string;
}>;

export type GenerationFallbackReasonCode =
  'GENERATION_OUTPUT_INVALID' | 'GENERATION_PROVIDER_REJECTED' | 'GENERATION_SAFETY_REJECTED';

export type FinalizeGenerationSucceededInput = Readonly<{
  fence: GenerationRunFence;
  response: string;
  responseOutboundMessageId: string;
  metrics: GenerationProviderResultMetrics;
}> &
  (
    | Readonly<{ completionKind?: 'generated' }>
    | Readonly<{
        completionKind: 'fallback';
        fallbackReasonCode: GenerationFallbackReasonCode;
      }>
  );

export interface GenerationRunRepositoryPort {
  claimForCall(
    input: Readonly<{
      householdId: string;
      outboxEventId: string;
      workerId: string;
      provider: GenerationProviderSelection;
      leaseMs?: number;
    }>,
    signal?: AbortSignal,
  ): Promise<ClaimGenerationRunResult>;

  finalizeSucceededInTransaction(
    transaction: Queryable,
    input: FinalizeGenerationSucceededInput,
  ): Promise<unknown>;

  recordCallUncertainInTransaction(
    transaction: Queryable,
    input: Readonly<{
      fence: GenerationRunFence;
      errorCode: 'GENERATION_CALL_OUTCOME_UNKNOWN';
      fallbackResponse: string;
      responseOutboundMessageId: string;
      metrics: GenerationProviderResultMetrics;
    }>,
  ): Promise<unknown>;

  attachTerminalFallbackInTransaction(
    transaction: Queryable,
    input: Readonly<{
      householdId: string;
      runId: string;
      outboxEventId: string;
      inboundEventId: string;
      expectedStatus: 'failed_permanent' | 'call_uncertain';
      fallbackResponse: string;
      responseOutboundMessageId: string;
    }>,
  ): Promise<unknown>;
}

export type DurableGenerationExecutionTiming = Readonly<{
  providerTimeoutMs: number;
  finalizationReserveMs: number;
  handlerTimeoutMs: number;
  bullLockDurationMs: number;
  leaseMs: number;
}>;

export const DEFAULT_DURABLE_GENERATION_TIMING: DurableGenerationExecutionTiming = Object.freeze({
  providerTimeoutMs: 20_000,
  finalizationReserveMs: 5_000,
  handlerTimeoutMs: 60_000,
  bullLockDurationMs: 75_000,
  leaseMs: 90_000,
});

export type DurableSyntheticGenerationHandlerOptions = Readonly<{
  transactions: HouseholdTransactionPort;
  consumer: IdempotentOutboxConsumer;
  repository: GenerationRunRepositoryPort;
  writer: DeterministicReplyWriterPort;
  provider: GenerationProvider;
  providerSelection: GenerationProviderSelection;
  syntheticHouseholdId: string;
  workerId: string;
  generationEnabled: boolean;
  timing?: Partial<DurableGenerationExecutionTiming>;
  maxOutputTokens?: number;
  maxDeliveryAttempts?: number;
  now?: () => Date;
  monotonicNow?: () => number;
}>;

/**
 * Executes one synthetic-only generation run outside PostgreSQL transactions.
 *
 * The queue job contains only household/outbox IDs. PostgreSQL resolves the
 * run and authoritative message, leases the call with a random fence, and
 * later commits the response and consumption receipt in one scoped
 * transaction. This handler is deliberately not wired into the default worker
 * composition and cannot process family-sensitive classifications.
 */
export function createDurableSyntheticGenerationQueueHandler(
  options: DurableSyntheticGenerationHandlerOptions,
): IdempotentOutboxJobHandler {
  const normalized = normalizeOptions(options);

  return defineIdempotentOutboxJobHandler(GENERATION_CONSUMER, async (delivery) => {
    const handlerStartedAt = normalized.monotonicNow();
    assertDelivery(delivery, normalized.syntheticHouseholdId);
    const event = await loadGenerationEvent(normalized.transactions, delivery);
    const parsedEvent = parseGenerationEvent(event, delivery);
    const claim = await claimRun(normalized, delivery);

    if (claim.kind === 'terminal') {
      if (
        claim.householdId !== delivery.householdId ||
        claim.outboxEventId !== delivery.outboxEventId ||
        claim.runId !== parsedEvent.payload.generationRunId
      ) {
        throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
      }
      if (
        !UUID_V7_PATTERN.test(claim.inboundEventId) ||
        !Number.isSafeInteger(claim.rowVersion) ||
        claim.rowVersion < 2
      ) {
        throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
      }
      return await consumeTerminal(normalized, delivery, claim);
    }

    assertLease(claim.lease, delivery, parsedEvent.payload.generationRunId, normalized);
    return await executeClaimedRun(normalized, delivery, claim.lease, handlerStartedAt);
  });
}

type NormalizedOptions = Omit<DurableSyntheticGenerationHandlerOptions, 'timing'> &
  Readonly<{
    timing: DurableGenerationExecutionTiming;
    maxOutputTokens: number;
    now: () => Date;
    monotonicNow: () => number;
  }>;

function normalizeOptions(options: DurableSyntheticGenerationHandlerOptions): NormalizedOptions {
  if (!options.generationEnabled) throw new TypeError('Synthetic generation is not enabled');
  if (!UUID_V7_PATTERN.test(options.syntheticHouseholdId)) {
    throw new TypeError('Synthetic household scope is invalid');
  }
  if (!WORKER_ID_PATTERN.test(options.workerId))
    throw new TypeError('Generation worker ID is invalid');
  if (
    typeof options.transactions?.withHouseholdTransaction !== 'function' ||
    typeof options.consumer?.consumeOnce !== 'function' ||
    typeof options.repository?.claimForCall !== 'function' ||
    typeof options.repository?.finalizeSucceededInTransaction !== 'function' ||
    typeof options.repository?.recordCallUncertainInTransaction !== 'function' ||
    typeof options.repository?.attachTerminalFallbackInTransaction !== 'function' ||
    typeof options.writer?.writeReplyInTransaction !== 'function' ||
    typeof options.provider?.generateStructured !== 'function'
  ) {
    throw new TypeError('Durable generation dependencies are incomplete');
  }
  if (options.provider.approvedForSensitiveData) {
    throw new TypeError('This generation composition must remain synthetic-only');
  }
  assertProviderSelection(options.provider, options.providerSelection);
  const timing = resolveGenerationTiming(options.timing);
  const maxOutputTokens = boundedInteger(options.maxOutputTokens ?? 1_024, 1, 8_192);
  if (
    options.maxDeliveryAttempts !== undefined &&
    (!Number.isSafeInteger(options.maxDeliveryAttempts) ||
      options.maxDeliveryAttempts < 1 ||
      options.maxDeliveryAttempts > 25)
  ) {
    throw new TypeError('Generation delivery attempt budget is invalid');
  }
  const now = options.now ?? (() => new Date());
  const monotonicNow = options.monotonicNow ?? (() => performance.now());
  const current = now();
  if (
    !(current instanceof Date) ||
    !Number.isFinite(current.valueOf()) ||
    typeof monotonicNow !== 'function' ||
    !Number.isFinite(monotonicNow())
  ) {
    throw new TypeError('Generation clock is invalid');
  }
  return Object.freeze({ ...options, timing, maxOutputTokens, now, monotonicNow });
}

function assertProviderSelection(
  provider: GenerationProvider,
  selection: GenerationProviderSelection,
): void {
  const descriptor = provider.descriptor;
  if (
    provider.provider !== 'openai-responses' ||
    selection.provider !== 'openai-responses' ||
    selection.model !== OPENAI_SYNTHETIC_APPROVED_MODEL ||
    selection.modelVersion !== OPENAI_SYNTHETIC_APPROVED_MODEL ||
    selection.region !== OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.region ||
    selection.retentionMode !== OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.retention ||
    descriptor === undefined ||
    descriptor.provider !== provider.provider ||
    descriptor.provider !== selection.provider ||
    descriptor.model !== selection.model ||
    descriptor.modelVersion !== selection.modelVersion ||
    descriptor.region !== selection.region ||
    descriptor.retention !== selection.retentionMode ||
    descriptor.approvalPolicyId !== OPENAI_SYNTHETIC_APPROVAL_POLICY_ID
  ) {
    throw new TypeError('Generation provider selection is not pinned to the adapter descriptor');
  }
}

function resolveGenerationTiming(
  input: Partial<DurableGenerationExecutionTiming> | undefined,
): DurableGenerationExecutionTiming {
  const timing = Object.freeze({
    providerTimeoutMs: boundedInteger(
      input?.providerTimeoutMs ?? DEFAULT_DURABLE_GENERATION_TIMING.providerTimeoutMs,
      100,
      300_000,
    ),
    finalizationReserveMs: boundedInteger(
      input?.finalizationReserveMs ?? DEFAULT_DURABLE_GENERATION_TIMING.finalizationReserveMs,
      100,
      60_000,
    ),
    handlerTimeoutMs: boundedInteger(
      input?.handlerTimeoutMs ?? DEFAULT_DURABLE_GENERATION_TIMING.handlerTimeoutMs,
      1_000,
      900_000,
    ),
    bullLockDurationMs: boundedInteger(
      input?.bullLockDurationMs ?? DEFAULT_DURABLE_GENERATION_TIMING.bullLockDurationMs,
      1_000,
      3_600_000,
    ),
    leaseMs: boundedInteger(
      input?.leaseMs ?? DEFAULT_DURABLE_GENERATION_TIMING.leaseMs,
      1_000,
      900_000,
    ),
  });
  if (
    timing.providerTimeoutMs + timing.finalizationReserveMs >= timing.handlerTimeoutMs ||
    timing.handlerTimeoutMs >= timing.bullLockDurationMs ||
    timing.bullLockDurationMs >= timing.leaseMs
  ) {
    throw new TypeError(
      'Generation timing must satisfy provider plus reserve < handler < Bull lock < lease',
    );
  }
  return timing;
}

async function loadGenerationEvent(
  transactions: HouseholdTransactionPort,
  delivery: OutboxQueueDelivery,
): Promise<ConsumableOutboxEvent> {
  assertParentActive(delivery.signal);
  try {
    return await transactions.withHouseholdTransaction(
      delivery.householdId,
      async (transaction) =>
        await new OutboxEventLoader(transaction).load({
          householdId: delivery.householdId,
          outboxEventId: delivery.outboxEventId,
          queueName: GENERATION_QUEUE,
          eventName: GENERATION_REQUESTED_EVENT,
        }),
      { signal: delivery.signal },
    );
  } catch (error) {
    if (delivery.signal.aborted) throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
    if (error instanceof OutboxValidationError) {
      throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_FOUND');
    }
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_EXCEPTION');
  }
}

function parseGenerationEvent(event: ConsumableOutboxEvent, delivery: OutboxQueueDelivery) {
  const parsed = AgentGenerationRequestedEventSchema.safeParse({
    id: event.id,
    type: event.eventName,
    payload: event.payload,
  });
  if (
    !parsed.success ||
    event.id !== delivery.outboxEventId ||
    event.householdId !== delivery.householdId ||
    event.queueName !== GENERATION_QUEUE ||
    event.eventName !== GENERATION_REQUESTED_EVENT ||
    event.aggregateType !== 'generation_run' ||
    event.aggregateId !== parsed.data.payload.generationRunId
  ) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
  return parsed.data;
}

async function claimRun(
  options: NormalizedOptions,
  delivery: OutboxQueueDelivery,
): Promise<ClaimGenerationRunResult> {
  assertParentActive(delivery.signal);
  try {
    const result = await options.repository.claimForCall(
      {
        householdId: delivery.householdId,
        outboxEventId: delivery.outboxEventId,
        workerId: options.workerId,
        provider: options.providerSelection,
        leaseMs: options.timing.leaseMs,
      },
      delivery.signal,
    );
    assertParentActive(delivery.signal);
    return result;
  } catch (error) {
    if (delivery.signal.aborted) throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
    if (error instanceof QueueHandlerError) throw error;
    if (
      error instanceof GenerationRunPersistenceError ||
      error instanceof GenerationRunValidationError
    ) {
      throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
    }
    if (error instanceof GenerationRunLeaseConflictError) {
      throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
    }
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
}

async function executeClaimedRun(
  options: NormalizedOptions,
  delivery: OutboxQueueDelivery,
  lease: GenerationCallLease,
  handlerStartedAt: number,
): Promise<'processed' | 'duplicate'> {
  const safety = await evaluateSafety(
    { text: lease.request.text },
    { healthAnswersEnabled: false },
  );
  const intents = classifyAgentIntents(lease.request.text);
  if (
    safety.route !== 'continue' ||
    safety.riskLevel !== 'non_health' ||
    lease.request.text.length > 4_000 ||
    lease.request.purpose !== 'synthetic-advisory.v1' ||
    lease.request.channel !== 'mock' ||
    !isApprovedSyntheticAdvisoryRequest(lease.request.text) ||
    intents.length !== 1 ||
    intents[0] !== 'consultation'
  ) {
    return await completeFallback(options, delivery, lease, 'GENERATION_SAFETY_REJECTED', {});
  }

  const leaseRemainingMs = Date.parse(lease.leasedUntil) - options.now().valueOf();
  const elapsedHandlerMs = Math.max(0, options.monotonicNow() - handlerStartedAt);
  const handlerRemainingMs = options.timing.handlerTimeoutMs - elapsedHandlerMs;
  if (
    !Number.isFinite(leaseRemainingMs) ||
    !Number.isFinite(handlerRemainingMs) ||
    leaseRemainingMs <= options.timing.providerTimeoutMs + options.timing.finalizationReserveMs ||
    handlerRemainingMs <= options.timing.providerTimeoutMs + options.timing.finalizationReserveMs
  ) {
    return await completeUncertain(options, delivery, lease, {});
  }

  let generated: Awaited<ReturnType<GenerationProvider['generateStructured']>>;
  try {
    generated = await options.provider.generateStructured({
      schema: AdvisoryGenerationOutputSchema,
      schemaName: 'parenting_advisory_answer',
      schemaVersion: '1',
      promptTemplateVersion: 'synthetic-advisory-1',
      requestId: lease.runId,
      systemInstructions: syntheticAdvisoryProviderInstructions(),
      userInput: lease.request.text,
      context: Object.freeze({
        schemaVersion: '1',
        dataMode: 'synthetic_only',
        approvedFacts: Object.freeze([]),
      }),
      classification: 'synthetic',
      correlationId: lease.runId,
      maxOutputTokens: options.maxOutputTokens,
      timeoutMs: options.timing.providerTimeoutMs,
      signal: delivery.signal,
    });
  } catch (error) {
    if (delivery.signal.aborted || uncertainProviderFailure(error)) {
      return await completeUncertain(options, delivery, lease, metricsFromError(error));
    }
    return await completeFallback(
      options,
      delivery,
      lease,
      fallbackReasonForProviderFailure(error),
      metricsFromError(error),
    );
  }

  if (delivery.signal.aborted) {
    return await completeUncertain(options, delivery, lease, metrics(generated.metadata));
  }
  const decision = parseSyntheticAdvisoryDecision(generated.value);
  const renderedDecision = decision === undefined ? undefined : renderAgentDecision(decision);
  if (
    decision === undefined ||
    renderedDecision === undefined ||
    !(await syntheticAdvisoryDecisionIsSafe(decision, intents, renderedDecision))
  ) {
    return await completeFallback(
      options,
      delivery,
      lease,
      'GENERATION_OUTPUT_INVALID',
      metrics(generated.metadata),
    );
  }
  return await completeGenerated(
    options,
    delivery,
    lease,
    renderedDecision,
    metrics(generated.metadata),
  );
}

export function parseSyntheticAdvisoryDecision(value: unknown): AgentDecision | undefined {
  const wire = AdvisoryGenerationOutputSchema.safeParse(value);
  if (!wire.success) return undefined;
  const parsed = AgentDecisionSchema.safeParse({
    schemaVersion: wire.data.schemaVersion,
    intent: wire.data.intent,
    riskLevel: wire.data.riskLevel,
    answer: {
      conclusion: wire.data.answer.conclusion,
      ...(wire.data.answer.explanation === null
        ? {}
        : { explanation: wire.data.answer.explanation }),
      actions: wire.data.answer.actions,
      observe: wire.data.answer.observe,
      ...(wire.data.answer.escalation === null ? {} : { escalation: wire.data.answer.escalation }),
    },
    citations: [],
    proposedRecords: [],
    proposedReviewItems: [],
  });
  return parsed.success ? parsed.data : undefined;
}

export async function syntheticAdvisoryDecisionIsSafe(
  decision: AgentDecision,
  locallyClassifiedIntents: readonly string[],
  renderedDecision: string,
): Promise<boolean> {
  if (
    !locallyClassifiedIntents.includes(decision.intent) ||
    decision.riskLevel !== 'non_health' ||
    decision.citations.length !== 0 ||
    decision.proposedRecords.length !== 0 ||
    decision.proposedPlan !== undefined ||
    decision.proposedReviewItems.length !== 0
  ) {
    return false;
  }
  try {
    const outputSafety = await evaluateSafety(
      { text: renderedDecision },
      { healthAnswersEnabled: false },
    );
    if (outputSafety.route !== 'continue' || outputSafety.riskLevel !== 'non_health') {
      return false;
    }
  } catch {
    return false;
  }
  return validateGeneratedSafety({
    text: renderedDecision,
    riskLevel: decision.riskLevel,
    citationIds: [],
    allowedCitationIds: [],
    proposedActions: [],
  }).safe;
}

async function completeGenerated(
  options: NormalizedOptions,
  delivery: OutboxQueueDelivery,
  lease: GenerationCallLease,
  response: string,
  resultMetrics: GenerationProviderResultMetrics,
): Promise<'processed' | 'duplicate'> {
  return await completeEffect(options, delivery, lease, async (transaction) => {
    const responseOutboundMessageId = await writeReply(
      options,
      transaction,
      lease,
      response,
      'synthetic-openai-advisory.v1',
    );
    return await options.repository.finalizeSucceededInTransaction(transaction, {
      fence: fence(lease),
      response,
      responseOutboundMessageId,
      metrics: resultMetrics,
      completionKind: 'generated',
    });
  });
}

async function completeFallback(
  options: NormalizedOptions,
  delivery: OutboxQueueDelivery,
  lease: GenerationCallLease,
  fallbackReasonCode: GenerationFallbackReasonCode,
  resultMetrics: GenerationProviderResultMetrics,
): Promise<'processed' | 'duplicate'> {
  return await completeEffect(options, delivery, lease, async (transaction) => {
    const responseOutboundMessageId = await writeReply(
      options,
      transaction,
      lease,
      SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
      SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
    );
    return await options.repository.finalizeSucceededInTransaction(transaction, {
      fence: fence(lease),
      response: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
      responseOutboundMessageId,
      metrics: resultMetrics,
      completionKind: 'fallback',
      fallbackReasonCode,
    });
  });
}

async function completeUncertain(
  options: NormalizedOptions,
  delivery: OutboxQueueDelivery,
  lease: GenerationCallLease,
  resultMetrics: GenerationProviderResultMetrics,
): Promise<'processed' | 'duplicate'> {
  return await completeEffect(options, delivery, lease, async (transaction) => {
    const responseOutboundMessageId = await writeReply(
      options,
      transaction,
      lease,
      SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
      SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
    );
    return await options.repository.recordCallUncertainInTransaction(transaction, {
      fence: fence(lease),
      errorCode: 'GENERATION_CALL_OUTCOME_UNKNOWN',
      fallbackResponse: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
      responseOutboundMessageId,
      metrics: resultMetrics,
    });
  });
}

async function writeReply(
  options: NormalizedOptions,
  transaction: Queryable,
  lease: GenerationCallLease,
  body: string,
  purpose: string,
): Promise<string> {
  const written = await options.writer.writeReplyInTransaction(transaction, {
    householdId: lease.householdId,
    inboundEventId: lease.request.inboundEventId,
    body,
    purpose,
    ...(options.maxDeliveryAttempts === undefined
      ? {}
      : { maxDeliveryAttempts: options.maxDeliveryAttempts }),
  });
  if (written.inboundEventId !== lease.request.inboundEventId) {
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
  if (!UUID_V7_PATTERN.test(written.outboundMessageId)) {
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
  return written.outboundMessageId;
}

async function completeEffect(
  options: NormalizedOptions,
  delivery: OutboxQueueDelivery,
  lease: GenerationCallLease,
  record: (transaction: Queryable) => Promise<unknown>,
): Promise<'processed' | 'duplicate'> {
  try {
    return await withIndependentFinalizationSignal(
      options.timing.finalizationReserveMs,
      async (finalizationSignal) =>
        await options.consumer.consumeOnce(
          consumptionInput(delivery),
          async (event, transaction) => {
            parseGenerationEvent(event, delivery);
            const recorded = await record(transaction);
            if (recorded === undefined) {
              throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
            }
          },
          finalizationSignal,
        ),
    );
  } catch (error) {
    if (error instanceof QueueHandlerError) throw error;
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
}

async function consumeTerminal(
  options: NormalizedOptions,
  delivery: OutboxQueueDelivery,
  terminal: Extract<ClaimGenerationRunResult, { kind: 'terminal' }>,
): Promise<'processed' | 'duplicate'> {
  try {
    return await withIndependentFinalizationSignal(
      options.timing.finalizationReserveMs,
      async (finalizationSignal) =>
        await options.consumer.consumeOnce(
          consumptionInput(delivery),
          async (event, transaction) => {
            const parsed = parseGenerationEvent(event, delivery);
            if (parsed.payload.generationRunId !== terminal.runId) {
              throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
            }
            if (terminal.status === 'succeeded' || terminal.status === 'fallback_completed') {
              // These states can only be committed by a terminal finalizer in
              // the same consumeOnce transaction. Reaching the handler means
              // their mandatory receipt is absent, so do not silently bless
              // the inconsistent state or synthesize a different response.
              throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
            }
            if (terminal.status === 'failed_permanent' || terminal.status === 'call_uncertain') {
              const written = await options.writer.writeReplyInTransaction(transaction, {
                householdId: terminal.householdId,
                inboundEventId: terminal.inboundEventId,
                body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
                purpose: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
                ...(options.maxDeliveryAttempts === undefined
                  ? {}
                  : { maxDeliveryAttempts: options.maxDeliveryAttempts }),
              });
              if (written.inboundEventId !== terminal.inboundEventId) {
                throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
              }
              if (!UUID_V7_PATTERN.test(written.outboundMessageId)) {
                throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
              }
              const attached = await options.repository.attachTerminalFallbackInTransaction(
                transaction,
                {
                  householdId: terminal.householdId,
                  runId: terminal.runId,
                  outboxEventId: terminal.outboxEventId,
                  inboundEventId: terminal.inboundEventId,
                  expectedStatus: terminal.status,
                  fallbackResponse: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
                  responseOutboundMessageId: written.outboundMessageId,
                },
              );
              if (attached === undefined) {
                throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
              }
            }
            // cancelled is deliberately receipt-only: current authorization
            // no longer permits an outbound response.
          },
          finalizationSignal,
        ),
    );
  } catch (error) {
    if (error instanceof QueueHandlerError) throw error;
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
}

function consumptionInput(delivery: OutboxQueueDelivery) {
  return Object.freeze({
    householdId: delivery.householdId,
    outboxEventId: delivery.outboxEventId,
    queueName: GENERATION_QUEUE,
    eventName: GENERATION_REQUESTED_EVENT,
    consumerName: GENERATION_CONSUMER,
  });
}

function fence(lease: GenerationCallLease): GenerationRunFence {
  return Object.freeze({
    householdId: lease.householdId,
    runId: lease.runId,
    outboxEventId: lease.outboxEventId,
    attemptId: lease.attemptId,
    attemptNumber: lease.attemptNumber,
    rowVersion: lease.rowVersion,
    leaseOwner: lease.leaseOwner,
    leaseToken: lease.leaseToken,
  });
}

function metrics(metadata: ProviderMetadata): GenerationProviderResultMetrics {
  return Object.freeze({
    ...(metadata.upstreamRequestId === undefined
      ? {}
      : { providerRequestId: metadata.upstreamRequestId }),
    ...(metadata.inputUnits === undefined ? {} : { inputTokens: metadata.inputUnits }),
    ...(metadata.outputUnits === undefined ? {} : { outputTokens: metadata.outputUnits }),
    latencyMs: metadata.latencyMs,
  });
}

function metricsFromError(_error: unknown): GenerationProviderResultMetrics {
  void _error;
  return Object.freeze({});
}

function uncertainProviderFailure(error: unknown): boolean {
  if (error instanceof ProviderOperationError) {
    return ['PROVIDER_ABORTED', 'PROVIDER_TIMEOUT', 'PROVIDER_UPSTREAM_UNAVAILABLE'].includes(
      error.code,
    );
  }
  return error instanceof ProviderPolicyError && error.code === 'PROVIDER_TIMEOUT';
}

function fallbackReasonForProviderFailure(error: unknown): GenerationFallbackReasonCode {
  if (
    (error instanceof ProviderOperationError && error.code === 'PROVIDER_INVALID_OUTPUT') ||
    (error instanceof ProviderPolicyError && error.code === 'PROVIDER_INVALID_OUTPUT')
  ) {
    return 'GENERATION_OUTPUT_INVALID';
  }
  return 'GENERATION_PROVIDER_REJECTED';
}

function assertDelivery(delivery: OutboxQueueDelivery, syntheticHouseholdId: string): void {
  if (
    delivery.queueClass !== GENERATION_QUEUE ||
    delivery.eventName !== GENERATION_REQUESTED_EVENT ||
    delivery.householdId !== syntheticHouseholdId
  ) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
  assertParentActive(delivery.signal);
}

function assertLease(
  lease: GenerationCallLease,
  delivery: OutboxQueueDelivery,
  runId: string,
  options: NormalizedOptions,
): void {
  if (
    lease.householdId !== delivery.householdId ||
    lease.outboxEventId !== delivery.outboxEventId ||
    lease.runId !== runId ||
    lease.leaseOwner !== options.workerId ||
    lease.provider.provider !== options.providerSelection.provider ||
    lease.provider.model !== options.providerSelection.model ||
    lease.provider.modelVersion !== options.providerSelection.modelVersion ||
    lease.provider.region !== options.providerSelection.region ||
    lease.provider.retentionMode !== options.providerSelection.retentionMode ||
    !Number.isSafeInteger(lease.rowVersion) ||
    lease.rowVersion < 2 ||
    !Number.isSafeInteger(lease.attemptNumber) ||
    lease.attemptNumber < 1 ||
    !Number.isSafeInteger(lease.maxAttempts) ||
    lease.maxAttempts < 1 ||
    lease.maxAttempts > 10 ||
    lease.attemptNumber > lease.maxAttempts ||
    !UUID_V7_PATTERN.test(lease.attemptId) ||
    !/^[0-9a-f]{64}$/u.test(lease.leaseToken) ||
    !Number.isFinite(Date.parse(lease.leasedUntil)) ||
    typeof lease.request.text !== 'string' ||
    lease.request.text.length < 1 ||
    !UUID_V7_PATTERN.test(lease.request.inboundEventId) ||
    !UUID_V7_PATTERN.test(lease.request.sourceMessageId) ||
    !UUID_V7_PATTERN.test(lease.request.conversationId) ||
    !UUID_V7_PATTERN.test(lease.request.memberId) ||
    !UUID_V7_PATTERN.test(lease.request.bindingId) ||
    !Number.isSafeInteger(lease.request.membershipVersion) ||
    lease.request.membershipVersion < 1 ||
    !Number.isSafeInteger(lease.request.bindingVersion) ||
    lease.request.bindingVersion < 1
  ) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
}

export function syntheticAdvisoryProviderInstructions(): string {
  return [
    '你只处理合成数据中的非健康、低风险育儿日常咨询。',
    '不得诊断、计算药量、提出记录/计划/提醒/审核动作，也不得声称读取了家庭历史。',
    '回答应简洁、温和、可操作；不知道时明确说明不确定。',
    '严格输出指定 JSON Schema，不输出额外字段。',
  ].join('\n');
}

function assertParentActive(signal: AbortSignal): void {
  if (signal.aborted) throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
}

function boundedInteger(value: number, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new TypeError('Generation timing or budget is invalid');
  }
  return value;
}
