import { createHash } from 'node:crypto';

import {
  IdempotentOutboxConsumer,
  type HouseholdTransactionPort,
  type JsonObject,
  type Queryable,
} from '@parenting-assistant/db';
import {
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
  OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION,
  ProviderOperationError,
  ProviderPolicyError,
  type GenerationProvider,
  type GenerationProviderDescriptor,
  type GenerationRequest,
  type GenerationResult,
} from '@parenting-assistant/providers';
import {
  PermanentQueueHandlerError,
  RetryableQueueHandlerError,
  type OutboxQueueDelivery,
} from '@parenting-assistant/queue';
import { describe, expect, it, vi } from 'vitest';

import {
  GENERATION_QUEUE,
  GENERATION_REQUESTED_EVENT,
  createDurableSyntheticGenerationQueueHandler,
  type ClaimGenerationRunResult,
  type DurableGenerationExecutionTiming,
  type DurableSyntheticGenerationHandlerOptions,
  type FinalizeGenerationSucceededInput,
  type GenerationCallLease,
  type GenerationProviderSelection,
  type GenerationRunRepositoryPort,
} from './durable-synthetic-generation-handler.js';
import {
  SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE,
  type DeterministicReplyWriterPort,
} from './persistent-conversation-processor.js';
import { SYNTHETIC_ADVISORY_FIXTURE_TEXT } from './persistent-synthetic-generation-processor.js';

const HOUSEHOLD_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0456';
const OTHER_HOUSEHOLD_ID = '01890f3e-6b4a-7cc1-98c8-31a2f48c0456';
const OUTBOX_EVENT_ID = '01890f3e-6b4a-7cc1-a8c8-31a2f48c0456';
const RUN_ID = '01890f3e-6b4a-7cc1-b8c8-31a2f48c0456';
const ATTEMPT_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0457';
const INBOUND_EVENT_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0458';
const SOURCE_MESSAGE_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0459';
const CONVERSATION_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0460';
const MEMBER_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0461';
const BINDING_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0462';
const RESPONSE_MESSAGE_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0463';
const OUTBOUND_MESSAGE_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0464';
const DELIVERY_OUTBOX_EVENT_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0465';
const WORKER_ID = 'generation.worker-1';
const LEASE_TOKEN = 'a'.repeat(64);
const NOW = new Date('2026-08-24T01:00:00.000Z');
const SAFE_QUESTION = SYNTHETIC_ADVISORY_FIXTURE_TEXT;

const PROVIDER_SELECTION: GenerationProviderSelection = Object.freeze({
  provider: 'openai-responses',
  model: OPENAI_SYNTHETIC_APPROVED_MODEL,
  modelVersion: OPENAI_SYNTHETIC_APPROVED_MODEL,
  region: OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.region,
  retentionMode: OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.retention,
});

const PROVIDER_DESCRIPTOR: GenerationProviderDescriptor = Object.freeze({
  provider: PROVIDER_SELECTION.provider,
  model: PROVIDER_SELECTION.model,
  modelVersion: PROVIDER_SELECTION.modelVersion,
  region: PROVIDER_SELECTION.region,
  retention: PROVIDER_SELECTION.retentionMode,
  approvalPolicyId: OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
});

const VALID_PROVIDER_OUTPUT = Object.freeze({
  schemaVersion: '1' as const,
  intent: 'consultation' as const,
  riskLevel: 'non_health' as const,
  answer: Object.freeze({
    conclusion: '可以把收拾拆成一个很小、很明确的步骤。',
    explanation: null,
    actions: Object.freeze(['先一起收好一种玩具']),
    observe: Object.freeze([]),
    escalation: null,
  }),
});

type ProviderCall = (request: GenerationRequest<unknown>) => Promise<GenerationResult<unknown>>;

type OutboxRow = Readonly<{
  id: string;
  household_id: string;
  queue_name: string;
  event_name: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: JsonObject;
  status: string;
}>;

function canonicalJson(value: JsonObject): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))),
  );
}

function defaultOutboxRow(overrides: Partial<OutboxRow> = {}): OutboxRow {
  return Object.freeze({
    id: OUTBOX_EVENT_ID,
    household_id: HOUSEHOLD_ID,
    queue_name: GENERATION_QUEUE,
    event_name: GENERATION_REQUESTED_EVENT,
    aggregate_type: 'generation_run',
    aggregate_id: RUN_ID,
    payload: Object.freeze({ generationRunId: RUN_ID }),
    status: 'published',
    ...overrides,
  });
}

function defaultLease(overrides: Partial<GenerationCallLease> = {}): GenerationCallLease {
  return Object.freeze({
    householdId: HOUSEHOLD_ID,
    runId: RUN_ID,
    outboxEventId: OUTBOX_EVENT_ID,
    attemptId: ATTEMPT_ID,
    attemptNumber: 1,
    rowVersion: 2,
    leaseOwner: WORKER_ID,
    leaseToken: LEASE_TOKEN,
    request: Object.freeze({
      text: SAFE_QUESTION,
      purpose: 'synthetic-advisory.v1',
      inboundEventId: INBOUND_EVENT_ID,
      sourceMessageId: SOURCE_MESSAGE_ID,
      conversationId: CONVERSATION_ID,
      memberId: MEMBER_ID,
      bindingId: BINDING_ID,
      membershipVersion: 1,
      bindingVersion: 1,
      channel: 'mock',
    }),
    provider: PROVIDER_SELECTION,
    maxAttempts: 3,
    leasedUntil: '2026-08-24T01:01:30.000Z',
    ...overrides,
  });
}

function defaultProviderResult(request: GenerationRequest<unknown>): GenerationResult<unknown> {
  return Object.freeze({
    value: request.schema.parse(VALID_PROVIDER_OUTPUT),
    metadata: Object.freeze({
      provider: PROVIDER_SELECTION.provider,
      model: PROVIDER_SELECTION.model,
      version: PROVIDER_SELECTION.modelVersion,
      region: PROVIDER_SELECTION.region,
      retention: PROVIDER_SELECTION.retentionMode,
      latencyMs: 37,
      inputUnits: 41,
      outputUnits: 19,
      correlationId: request.correlationId,
      upstreamRequestId: 'req_synthetic_1',
    }),
  });
}

function providerFixture(
  implementation: ProviderCall = async (request) => defaultProviderResult(request),
  options: Readonly<{
    descriptor?: GenerationProviderDescriptor;
    approvedForSensitiveData?: boolean;
  }> = {},
) {
  const generateStructured = vi.fn(implementation);
  const provider: GenerationProvider = Object.freeze({
    provider: options.descriptor?.provider ?? PROVIDER_SELECTION.provider,
    approvedForSensitiveData: options.approvedForSensitiveData ?? false,
    descriptor: options.descriptor ?? PROVIDER_DESCRIPTOR,
    generateStructured: generateStructured as unknown as GenerationProvider['generateStructured'],
  });
  return { provider, generateStructured };
}

/**
 * In-memory transaction model used only by this file. Receipt and synthetic
 * business-query effects become visible only if the callback settles before
 * its AbortSignal. This lets the tests prove the handler's atomicity and
 * rollback contract without pretending a vi.fn invocation itself is a commit.
 */
function transactionHarness(
  row: OutboxRow = defaultOutboxRow(),
  initiallyCommittedReceipt = false,
) {
  let receiptCommitted = initiallyCommittedReceipt;
  const committedEffects: string[] = [];
  const observedEffects: string[] = [];
  const transactions: Queryable[] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const queryValues: unknown[][] = [];

  const withHouseholdTransaction: HouseholdTransactionPort['withHouseholdTransaction'] = async (
    householdId,
    operation,
    options = {},
  ) => {
    expect(householdId).toBe(HOUSEHOLD_ID);
    signals.push(options.signal);
    let stagedReceipt = receiptCommitted;
    const stagedEffects: string[] = [];
    const transaction = Object.freeze({
      query: vi.fn(async (sql: string, values: readonly unknown[] = []) => {
        queryValues.push([...values]);
        if (sql.includes('FROM outbox_events')) {
          const payloadFingerprint = createHash('sha256')
            .update(canonicalJson(row.payload))
            .digest('hex');
          return {
            rows: [{ ...row, payload_fingerprint: payloadFingerprint }],
            rowCount: 1,
          };
        }
        if (sql.includes('INSERT INTO outbox_consumptions')) {
          observedEffects.push('receipt');
          if (stagedReceipt) return { rows: [], rowCount: 0 };
          stagedReceipt = true;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('test:write-reply')) {
          observedEffects.push('writer');
          stagedEffects.push('writer');
        }
        if (sql.includes('test:finalize-generated')) {
          observedEffects.push('finalize-generated');
          stagedEffects.push('finalize-generated');
        }
        if (sql.includes('test:finalize-uncertain')) {
          observedEffects.push('finalize-uncertain');
          stagedEffects.push('finalize-uncertain');
        }
        if (sql.includes('test:attach-terminal-fallback')) {
          observedEffects.push('attach-terminal-fallback');
          stagedEffects.push('attach-terminal-fallback');
        }
        return { rows: [], rowCount: 1 };
      }),
    }) as unknown as Queryable;
    transactions.push(transaction);

    const operationPromise = Promise.resolve().then(async () => await operation(transaction));
    // Avoid an unhandled rejection if cancellation wins and the deliberately
    // stalled fixture settles later.
    void operationPromise.catch(() => undefined);
    let removeAbortListener = (): void => undefined;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      const abort = (): void => {
        const reason = options.signal?.reason as unknown;
        reject(reason instanceof Error ? reason : new Error('transaction aborted'));
      };
      removeAbortListener = () => options.signal?.removeEventListener('abort', abort);
      if (options.signal?.aborted === true) abort();
      else options.signal?.addEventListener('abort', abort, { once: true });
    });

    try {
      const result =
        options.signal === undefined
          ? await operationPromise
          : await Promise.race([operationPromise, abortPromise]);
      receiptCommitted = stagedReceipt;
      committedEffects.push(...stagedEffects);
      return result;
    } finally {
      removeAbortListener();
    }
  };

  const port: HouseholdTransactionPort = { withHouseholdTransaction };
  return {
    port,
    consumer: new IdempotentOutboxConsumer(port),
    receiptCommitted: () => receiptCommitted,
    committedEffects: () => [...committedEffects],
    observedEffects: () => [...observedEffects],
    transactions: () => [...transactions],
    signals: () => [...signals],
    queryValues: () => [...queryValues],
  };
}

function repositoryFixture(
  claim: ClaimGenerationRunResult = Object.freeze({
    kind: 'claimed' as const,
    lease: defaultLease(),
  }),
) {
  const claimForCall = vi.fn(async () => claim);
  const finalizeSucceededInTransaction = vi.fn(
    async (transaction: Queryable, input: FinalizeGenerationSucceededInput) => {
      void input;
      await transaction.query('SELECT 1 /* test:finalize-generated */');
      return Object.freeze({ status: 'succeeded' });
    },
  );
  const recordCallUncertainInTransaction = vi.fn(
    async (
      transaction: Queryable,
      input: Parameters<GenerationRunRepositoryPort['recordCallUncertainInTransaction']>[1],
    ) => {
      void input;
      await transaction.query('SELECT 1 /* test:finalize-uncertain */');
      return Object.freeze({ status: 'call_uncertain' });
    },
  );
  const attachTerminalFallbackInTransaction = vi.fn(
    async (
      transaction: Queryable,
      input: Parameters<GenerationRunRepositoryPort['attachTerminalFallbackInTransaction']>[1],
    ) => {
      void input;
      await transaction.query('SELECT 1 /* test:attach-terminal-fallback */');
      return Object.freeze({ status: input.expectedStatus });
    },
  );
  const repository: GenerationRunRepositoryPort = {
    claimForCall,
    finalizeSucceededInTransaction,
    recordCallUncertainInTransaction,
    attachTerminalFallbackInTransaction,
  };
  return {
    repository,
    claimForCall,
    finalizeSucceededInTransaction,
    recordCallUncertainInTransaction,
    attachTerminalFallbackInTransaction,
  };
}

function writerFixture() {
  const loadAuthorizedInboundInTransaction = vi.fn(async () => {
    throw new Error('generation finalization must not use the scheduling projection loader');
  });
  const writeReplyInTransaction = vi.fn(
    async (
      transaction: Queryable,
      input: Parameters<DeterministicReplyWriterPort['writeReplyInTransaction']>[1],
    ) => {
      await transaction.query('SELECT 1 /* test:write-reply */');
      return Object.freeze({
        deduplicated: false,
        inboundEventId: input.inboundEventId,
        responseMessageId: RESPONSE_MESSAGE_ID,
        outboundMessageId: OUTBOUND_MESSAGE_ID,
        deliveryOutboxEventId: DELIVERY_OUTBOX_EVENT_ID,
        status: 'pending' as const,
      });
    },
  );
  const writer: DeterministicReplyWriterPort = {
    loadAuthorizedInboundInTransaction,
    writeReplyInTransaction,
  };
  return { writer, loadAuthorizedInboundInTransaction, writeReplyInTransaction };
}

type FixtureOverrides = Readonly<{
  row?: OutboxRow;
  lease?: GenerationCallLease;
  claim?: ClaimGenerationRunResult;
  providerCall?: ProviderCall;
  descriptor?: GenerationProviderDescriptor;
  approvedForSensitiveData?: boolean;
  timing?: Partial<DurableGenerationExecutionTiming>;
  now?: () => Date;
  monotonicNow?: () => number;
  initiallyCommittedReceipt?: boolean;
}>;

function fixture(overrides: FixtureOverrides = {}) {
  const transactions = transactionHarness(
    overrides.row,
    overrides.initiallyCommittedReceipt ?? false,
  );
  const claim =
    overrides.claim ??
    Object.freeze({ kind: 'claimed' as const, lease: overrides.lease ?? defaultLease() });
  const repository = repositoryFixture(claim);
  const writer = writerFixture();
  const provider = providerFixture(overrides.providerCall, {
    ...(overrides.descriptor === undefined ? {} : { descriptor: overrides.descriptor }),
    ...(overrides.approvedForSensitiveData === undefined
      ? {}
      : { approvedForSensitiveData: overrides.approvedForSensitiveData }),
  });
  const options: DurableSyntheticGenerationHandlerOptions = {
    transactions: transactions.port,
    consumer: transactions.consumer,
    repository: repository.repository,
    writer: writer.writer,
    provider: provider.provider,
    providerSelection: PROVIDER_SELECTION,
    syntheticHouseholdId: HOUSEHOLD_ID,
    workerId: WORKER_ID,
    generationEnabled: true,
    ...(overrides.timing === undefined ? {} : { timing: overrides.timing }),
    now: overrides.now ?? (() => new Date(NOW)),
    monotonicNow: overrides.monotonicNow ?? (() => 0),
  };
  return {
    transactions,
    repository,
    writer,
    provider,
    options,
    handler: createDurableSyntheticGenerationQueueHandler(options),
  };
}

function delivery(signal = new AbortController().signal): OutboxQueueDelivery {
  return Object.freeze({
    queueClass: GENERATION_QUEUE,
    eventName: GENERATION_REQUESTED_EVENT,
    householdId: HOUSEHOLD_ID,
    outboxEventId: OUTBOX_EVENT_ID,
    attempt: 1,
    signal,
  });
}

function terminalClaim(
  status: Extract<ClaimGenerationRunResult, { kind: 'terminal' }>['status'],
  overrides: Partial<Extract<ClaimGenerationRunResult, { kind: 'terminal' }>> = {},
): Extract<ClaimGenerationRunResult, { kind: 'terminal' }> {
  return Object.freeze({
    kind: 'terminal' as const,
    householdId: HOUSEHOLD_ID,
    runId: RUN_ID,
    outboxEventId: OUTBOX_EVENT_ID,
    inboundEventId: INBOUND_EVENT_ID,
    rowVersion: 2,
    status,
    ...overrides,
  });
}

function fixedQueueErrorCode(error: unknown): string | undefined {
  return error instanceof PermanentQueueHandlerError || error instanceof RetryableQueueHandlerError
    ? error.code
    : undefined;
}

describe('durable synthetic generation handler', () => {
  it('calls the synthetic provider once, then commits reply, fenced result, and receipt atomically', async () => {
    const setup = fixture();
    const queued = delivery();

    await expect(setup.handler(queued)).resolves.toBe('processed');

    expect(setup.provider.generateStructured).toHaveBeenCalledOnce();
    expect(setup.provider.generateStructured).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: RUN_ID,
        correlationId: RUN_ID,
        classification: 'synthetic',
        userInput: SAFE_QUESTION,
        context: {
          schemaVersion: '1',
          dataMode: 'synthetic_only',
          approvedFacts: [],
        },
        timeoutMs: 20_000,
        maxOutputTokens: 1_024,
        signal: queued.signal,
      }),
    );
    expect(setup.writer.writeReplyInTransaction).toHaveBeenCalledOnce();
    expect(setup.repository.finalizeSucceededInTransaction).toHaveBeenCalledOnce();
    expect(setup.repository.recordCallUncertainInTransaction).not.toHaveBeenCalled();

    const writerCall = setup.writer.writeReplyInTransaction.mock.calls[0];
    const finalizeCall = setup.repository.finalizeSucceededInTransaction.mock.calls[0];
    expect(writerCall?.[0]).toBe(finalizeCall?.[0]);
    expect(writerCall?.[0]).toBe(setup.transactions.transactions().at(-1));
    expect(finalizeCall?.[1]).toMatchObject({
      fence: {
        householdId: HOUSEHOLD_ID,
        runId: RUN_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        attemptId: ATTEMPT_ID,
        attemptNumber: 1,
        rowVersion: 2,
        leaseOwner: WORKER_ID,
        leaseToken: LEASE_TOKEN,
      },
      metrics: {
        providerRequestId: 'req_synthetic_1',
        inputTokens: 41,
        outputTokens: 19,
        latencyMs: 37,
      },
      completionKind: 'generated',
      responseOutboundMessageId: OUTBOUND_MESSAGE_ID,
    });
    expect(finalizeCall?.[1].response).toContain(VALID_PROVIDER_OUTPUT.answer.conclusion);
    expect(setup.transactions.observedEffects()).toEqual([
      'receipt',
      'writer',
      'finalize-generated',
    ]);
    expect(setup.transactions.committedEffects()).toEqual(['writer', 'finalize-generated']);
    expect(setup.transactions.receiptCommitted()).toBe(true);
    const finalizationSignal = setup.transactions.signals().at(-1);
    expect(finalizationSignal).toBeDefined();
    expect(finalizationSignal).not.toBe(queued.signal);
    expect(finalizationSignal?.aborted).toBe(false);
  });

  it.each([
    ['routine health', '宝宝今天咳嗽怎么办？'],
    ['emergency', '宝宝呼吸明显费力，嘴唇发青'],
    ['personalized dose', '宝宝体重10公斤，布洛芬应该吃多少毫升？'],
    ['record command', '记一下宝宝昨晚夜醒三次'],
  ])('keeps %s input on the local fallback path with zero provider calls', async (_label, text) => {
    const setup = fixture({
      lease: defaultLease({ request: Object.freeze({ ...defaultLease().request, text }) }),
    });

    await expect(setup.handler(delivery())).resolves.toBe('processed');

    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
    expect(setup.writer.writeReplyInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
        purpose: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
      }),
    );
    expect(setup.repository.finalizeSucceededInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        completionKind: 'fallback',
        fallbackReasonCode: 'GENERATION_SAFETY_REJECTED',
      }),
    );
    expect(setup.repository.recordCallUncertainInTransaction).not.toHaveBeenCalled();
    expect(setup.transactions.receiptCommitted()).toBe(true);
  });

  it.each([
    ['timeout', 'PROVIDER_TIMEOUT'],
    ['provider abort', 'PROVIDER_ABORTED'],
    ['upstream unavailable', 'PROVIDER_UPSTREAM_UNAVAILABLE'],
  ] as const)(
    'records %s as call_uncertain, writes only the fallback, and never finalizes generated output',
    async (_label, code) => {
      const setup = fixture({
        providerCall: async () => {
          throw new ProviderOperationError(code, `private-${code}`, true);
        },
      });

      await expect(setup.handler(delivery())).resolves.toBe('processed');

      expect(setup.provider.generateStructured).toHaveBeenCalledOnce();
      expect(setup.writer.writeReplyInTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text }),
      );
      const uncertainInput = setup.repository.recordCallUncertainInTransaction.mock.calls[0]?.[1];
      expect(uncertainInput).toMatchObject({
        errorCode: 'GENERATION_CALL_OUTCOME_UNKNOWN',
        fallbackResponse: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
        responseOutboundMessageId: OUTBOUND_MESSAGE_ID,
      });
      expect(uncertainInput?.fence).toMatchObject({
        leaseToken: LEASE_TOKEN,
        attemptNumber: 1,
      });
      expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
      expect(setup.transactions.committedEffects()).toEqual(['writer', 'finalize-uncertain']);
      expect(setup.transactions.receiptCommitted()).toBe(true);
    },
  );

  it('also treats the legacy provider-policy timeout as call_uncertain', async () => {
    const setup = fixture({
      providerCall: async () => {
        throw new ProviderPolicyError('PROVIDER_TIMEOUT', 'private timeout detail');
      },
    });

    await expect(setup.handler(delivery())).resolves.toBe('processed');

    expect(setup.repository.recordCallUncertainInTransaction).toHaveBeenCalledOnce();
    expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
  });

  it.each([
    [
      'provider refusal',
      async () => {
        throw new ProviderOperationError(
          'PROVIDER_UPSTREAM_REJECTED',
          'private refusal text',
          false,
        );
      },
      'GENERATION_PROVIDER_REJECTED',
    ],
    [
      'authentication failure',
      async () => {
        throw new ProviderOperationError(
          'PROVIDER_AUTHENTICATION_FAILED',
          'private credential detail',
          false,
        );
      },
      'GENERATION_PROVIDER_REJECTED',
    ],
    [
      'invalid structured output',
      async (request: GenerationRequest<unknown>) => ({
        ...defaultProviderResult(request),
        value: { untrusted: 'not-the-schema' },
      }),
      'GENERATION_OUTPUT_INVALID',
    ],
  ] as const)(
    'turns %s into fallback_completed without an uncertain transition',
    async (_label, providerCall, expectedReason) => {
      const setup = fixture({ providerCall });

      await expect(setup.handler(delivery())).resolves.toBe('processed');

      expect(setup.repository.finalizeSucceededInTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          response: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
          completionKind: 'fallback',
          fallbackReasonCode: expectedReason,
        }),
      );
      expect(setup.repository.recordCallUncertainInTransaction).not.toHaveBeenCalled();
      expect(setup.transactions.receiptCommitted()).toBe(true);
    },
  );

  it('blocks schema-valid but unsafe generated dosage text in the post-generation validator', async () => {
    const setup = fixture({
      providerCall: async (request) => ({
        ...defaultProviderResult(request),
        value: request.schema.parse({
          ...VALID_PROVIDER_OUTPUT,
          answer: {
            ...VALID_PROVIDER_OUTPUT.answer,
            conclusion: '给宝宝服用布洛芬5毫升。',
          },
        }),
      }),
    });

    await expect(setup.handler(delivery())).resolves.toBe('processed');

    expect(setup.repository.finalizeSucceededInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        completionKind: 'fallback',
        fallbackReasonCode: 'GENERATION_OUTPUT_INVALID',
      }),
    );
  });

  it('blocks schema-valid routine-health text in the local output safety control plane', async () => {
    const setup = fixture({
      providerCall: async (request) => ({
        ...defaultProviderResult(request),
        value: request.schema.parse({
          ...VALID_PROVIDER_OUTPUT,
          answer: {
            ...VALID_PROVIDER_OUTPUT.answer,
            conclusion: '宝宝咳嗽两天了，居家怎么处理？',
          },
        }),
      }),
    });

    await expect(setup.handler(delivery())).resolves.toBe('processed');

    expect(setup.repository.finalizeSucceededInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        completionKind: 'fallback',
        fallbackReasonCode: 'GENERATION_OUTPUT_INVALID',
      }),
    );
  });

  it('uses an independent finalization signal when the parent aborts before the provider returns', async () => {
    const controller = new AbortController();
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let observedProviderSignal: AbortSignal | undefined;
    const setup = fixture({
      providerCall: async (request) => {
        observedProviderSignal = request.signal;
        markStarted?.();
        return await new Promise<GenerationResult<unknown>>((_resolve, reject) => {
          request.signal?.addEventListener(
            'abort',
            () => reject(new Error('private abort marker')),
            { once: true },
          );
        });
      },
    });

    const handling = setup.handler(delivery(controller.signal));
    await started;
    controller.abort();

    await expect(handling).resolves.toBe('processed');
    expect(observedProviderSignal).toBe(controller.signal);
    expect(setup.repository.recordCallUncertainInTransaction).toHaveBeenCalledOnce();
    expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
    const finalizationSignal = setup.transactions.signals().at(-1);
    expect(finalizationSignal).not.toBe(controller.signal);
    expect(finalizationSignal?.aborted).toBe(false);
  });

  it('does not accept a generated result when the parent aborts as the provider returns it', async () => {
    const controller = new AbortController();
    const setup = fixture({
      providerCall: async (request) => {
        controller.abort();
        return defaultProviderResult(request);
      },
    });

    await expect(setup.handler(delivery(controller.signal))).resolves.toBe('processed');

    expect(setup.provider.generateStructured).toHaveBeenCalledOnce();
    expect(setup.repository.recordCallUncertainInTransaction).toHaveBeenCalledOnce();
    expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
  });

  it('stops before loading or claiming when the parent is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const setup = fixture();

    const failure = await setup
      .handler(delivery(controller.signal))
      .catch((error: unknown) => error);

    expect(fixedQueueErrorCode(failure)).toBe('QUEUE_WORKER_ABORTED');
    expect(setup.transactions.transactions()).toEqual([]);
    expect(setup.repository.claimForCall).not.toHaveBeenCalled();
    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
  });

  it('does not call the provider when the lease lacks provider plus finalization budget', async () => {
    const setup = fixture({
      lease: defaultLease({ leasedUntil: '2026-08-24T01:00:25.000Z' }),
    });

    await expect(setup.handler(delivery())).resolves.toBe('processed');

    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
    expect(setup.repository.recordCallUncertainInTransaction).toHaveBeenCalledOnce();
    expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
    expect(setup.writer.writeReplyInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text }),
    );
  });

  it('reserves finalization time from the actual handler budget before starting the provider', async () => {
    const readings = [0, 0, 950];
    const setup = fixture({
      timing: {
        providerTimeoutMs: 500,
        finalizationReserveMs: 100,
        handlerTimeoutMs: 1_000,
        bullLockDurationMs: 2_000,
        leaseMs: 3_000,
      },
      monotonicNow: () => readings.shift() ?? 950,
    });

    await expect(setup.handler(delivery())).resolves.toBe('processed');

    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
    expect(setup.repository.recordCallUncertainInTransaction).toHaveBeenCalledOnce();
  });

  it('commits only the missing receipt for a cancelled terminal run', async () => {
    const setup = fixture({
      claim: terminalClaim('cancelled'),
    });

    await expect(setup.handler(delivery())).resolves.toBe('processed');
    await expect(setup.handler(delivery())).resolves.toBe('duplicate');

    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
    expect(setup.writer.writeReplyInTransaction).not.toHaveBeenCalled();
    expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
    expect(setup.repository.recordCallUncertainInTransaction).not.toHaveBeenCalled();
    expect(setup.repository.attachTerminalFallbackInTransaction).not.toHaveBeenCalled();
    expect(setup.transactions.receiptCommitted()).toBe(true);
    expect(setup.transactions.committedEffects()).toEqual([]);
  });

  it.each(['failed_permanent', 'call_uncertain'] as const)(
    'atomically writes a fixed fallback and missing receipt for terminal %s',
    async (status) => {
      const setup = fixture({ claim: terminalClaim(status) });

      await expect(setup.handler(delivery())).resolves.toBe('processed');

      expect(setup.provider.generateStructured).not.toHaveBeenCalled();
      expect(setup.writer.writeReplyInTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          householdId: HOUSEHOLD_ID,
          inboundEventId: INBOUND_EVENT_ID,
          body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
          purpose: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
        }),
      );
      expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
      expect(setup.repository.recordCallUncertainInTransaction).not.toHaveBeenCalled();
      expect(setup.repository.attachTerminalFallbackInTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          householdId: HOUSEHOLD_ID,
          runId: RUN_ID,
          outboxEventId: OUTBOX_EVENT_ID,
          inboundEventId: INBOUND_EVENT_ID,
          expectedStatus: status,
          fallbackResponse: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
          responseOutboundMessageId: OUTBOUND_MESSAGE_ID,
        }),
      );
      expect(setup.transactions.receiptCommitted()).toBe(true);
      expect(setup.transactions.committedEffects()).toEqual(['writer', 'attach-terminal-fallback']);
    },
  );

  it.each(['succeeded', 'fallback_completed'] as const)(
    'fails closed when terminal %s is observed without its mandatory receipt',
    async (status) => {
      const setup = fixture({ claim: terminalClaim(status) });

      const failure = await setup.handler(delivery()).catch((error: unknown) => error);

      expect(fixedQueueErrorCode(failure)).toBe('QUEUE_EVENT_NOT_AUTHORIZED');
      expect(setup.provider.generateStructured).not.toHaveBeenCalled();
      expect(setup.writer.writeReplyInTransaction).not.toHaveBeenCalled();
      expect(setup.transactions.receiptCommitted()).toBe(false);
      expect(setup.transactions.committedEffects()).toEqual([]);
    },
  );

  it.each(['succeeded', 'fallback_completed'] as const)(
    'treats terminal %s with its existing receipt as a zero-effect duplicate replay',
    async (status) => {
      const setup = fixture({
        claim: terminalClaim(status),
        initiallyCommittedReceipt: true,
      });

      await expect(setup.handler(delivery())).resolves.toBe('duplicate');

      expect(setup.provider.generateStructured).not.toHaveBeenCalled();
      expect(setup.writer.writeReplyInTransaction).not.toHaveBeenCalled();
      expect(setup.repository.finalizeSucceededInTransaction).not.toHaveBeenCalled();
      expect(setup.repository.recordCallUncertainInTransaction).not.toHaveBeenCalled();
      expect(setup.transactions.committedEffects()).toEqual([]);
    },
  );

  it.each([
    [
      'wrong household route',
      () => ({ ...delivery(), householdId: OTHER_HOUSEHOLD_ID }),
      undefined,
    ],
    [
      'wrong queue route',
      () => ({ ...delivery(), queueClass: 'conversation' as const }),
      undefined,
    ],
    [
      'wrong event route',
      () => ({ ...delivery(), eventName: 'agent.generation.wrong.v1' }),
      undefined,
    ],
    [
      'wrong loaded household',
      () => delivery(),
      defaultOutboxRow({ household_id: OTHER_HOUSEHOLD_ID }),
    ],
    [
      'wrong loaded event ID',
      () => delivery(),
      defaultOutboxRow({ id: '01890f3e-6b4a-7cc1-98c8-31a2f48c0466' }),
    ],
    ['wrong aggregate type', () => delivery(), defaultOutboxRow({ aggregate_type: 'message' })],
    [
      'wrong aggregate ID',
      () => delivery(),
      defaultOutboxRow({ aggregate_id: '01890f3e-6b4a-7cc1-98c8-31a2f48c0467' }),
    ],
    [
      'payload containing more than the run locator',
      () => delivery(),
      defaultOutboxRow({ payload: { generationRunId: RUN_ID, body: 'must-not-be-here' } }),
    ],
  ] as const)('fails closed for %s with zero provider calls', async (_label, makeDelivery, row) => {
    const setup = fixture({ ...(row === undefined ? {} : { row }) });

    const failure = await setup.handler(makeDelivery()).catch((error: unknown) => error);

    expect(fixedQueueErrorCode(failure)).toBe('QUEUE_EVENT_NOT_AUTHORIZED');
    expect(setup.repository.claimForCall).not.toHaveBeenCalled();
    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
    expect(setup.writer.writeReplyInTransaction).not.toHaveBeenCalled();
    expect(setup.transactions.receiptCommitted()).toBe(false);
  });

  it('fails closed when a claimed lease is fenced to another run or worker', async () => {
    const setup = fixture({
      lease: defaultLease({ leaseOwner: 'generation.other-worker' }),
    });

    const failure = await setup.handler(delivery()).catch((error: unknown) => error);

    expect(fixedQueueErrorCode(failure)).toBe('QUEUE_EVENT_NOT_AUTHORIZED');
    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
    expect(setup.writer.writeReplyInTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['stale row version', defaultLease({ rowVersion: 1 })],
    ['invalid attempt budget', defaultLease({ maxAttempts: 0 })],
    [
      'invalid source locator',
      defaultLease({
        request: Object.freeze({ ...defaultLease().request, inboundEventId: 'not-an-id' }),
      }),
    ],
    [
      'invalid authority version',
      defaultLease({
        request: Object.freeze({ ...defaultLease().request, membershipVersion: 0 }),
      }),
    ],
    ['invalid fencing token', defaultLease({ leaseToken: 'not-a-fence' })],
  ] as const)('fails closed for a claimed lease with %s', async (_label, lease) => {
    const setup = fixture({ lease });

    const failure = await setup.handler(delivery()).catch((error: unknown) => error);

    expect(fixedQueueErrorCode(failure)).toBe('QUEUE_EVENT_NOT_AUTHORIZED');
    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
    expect(setup.writer.writeReplyInTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['model', { ...PROVIDER_DESCRIPTOR, model: 'different-model' }],
    ['region', { ...PROVIDER_DESCRIPTOR, region: 'different-region' }],
    ['retention', { ...PROVIDER_DESCRIPTOR, retention: 'zero_data_retention' }],
    ['approval policy', { ...PROVIDER_DESCRIPTOR, approvalPolicyId: 'unapproved-policy' }],
  ] as const)(
    'rejects an unpinned provider %s descriptor at composition time',
    (_label, descriptor) => {
      expect(() => fixture({ descriptor })).toThrow(
        'Generation provider selection is not pinned to the adapter descriptor',
      );
    },
  );

  it('rejects any provider marked approved for sensitive data from the synthetic-only composition', () => {
    expect(() => fixture({ approvedForSensitiveData: true })).toThrow('must remain synthetic-only');
  });

  it('keeps unapproved text and context out of queue locators and never calls the provider', async () => {
    const privateMarker = 'synthetic-private-body-marker';
    const setup = fixture({
      lease: defaultLease({
        request: Object.freeze({ ...defaultLease().request, text: `如何处理${privateMarker}？` }),
      }),
    });
    const queued = delivery();

    await expect(setup.handler(queued)).resolves.toBe('processed');

    expect(JSON.stringify(queued)).not.toContain(privateMarker);
    expect(JSON.stringify(defaultOutboxRow().payload)).not.toContain(privateMarker);
    expect(JSON.stringify(setup.transactions.queryValues())).not.toContain(privateMarker);
    expect(JSON.stringify(setup.repository.claimForCall.mock.calls)).not.toContain(privateMarker);
    expect(setup.repository.claimForCall).toHaveBeenCalledWith(
      {
        householdId: HOUSEHOLD_ID,
        outboxEventId: OUTBOX_EVENT_ID,
        workerId: WORKER_ID,
        provider: PROVIDER_SELECTION,
        leaseMs: 90_000,
      },
      queued.signal,
    );
    expect(setup.provider.generateStructured).not.toHaveBeenCalled();
  });

  it.each([
    [
      'provider plus reserve equals handler',
      {
        providerTimeoutMs: 900,
        finalizationReserveMs: 100,
        handlerTimeoutMs: 1_000,
        bullLockDurationMs: 2_000,
        leaseMs: 3_000,
      },
    ],
    [
      'handler equals Bull lock',
      {
        providerTimeoutMs: 100,
        finalizationReserveMs: 100,
        handlerTimeoutMs: 1_000,
        bullLockDurationMs: 1_000,
        leaseMs: 2_000,
      },
    ],
    [
      'Bull lock equals lease',
      {
        providerTimeoutMs: 100,
        finalizationReserveMs: 100,
        handlerTimeoutMs: 1_000,
        bullLockDurationMs: 2_000,
        leaseMs: 2_000,
      },
    ],
  ] as const)('rejects timing when %s', (_label, timing) => {
    expect(() => fixture({ timing })).toThrow(
      'provider plus reserve < handler < Bull lock < lease',
    );
  });

  it('passes the configured lease duration only after the strict timing inequality is satisfied', async () => {
    const timing = {
      providerTimeoutMs: 100,
      finalizationReserveMs: 100,
      handlerTimeoutMs: 1_000,
      bullLockDurationMs: 2_000,
      leaseMs: 3_000,
    } satisfies DurableGenerationExecutionTiming;
    const setup = fixture({ timing });
    const queued = delivery();

    await setup.handler(queued);

    expect(setup.repository.claimForCall).toHaveBeenCalledWith(
      expect.objectContaining({ leaseMs: 3_000 }),
      queued.signal,
    );
  });

  it('times out stalled finalization, rolls back reply/fence/receipt, and exposes only a fixed error', async () => {
    vi.useFakeTimers();
    try {
      const privateMarker = `${SAFE_QUESTION}:private-finalization-detail`;
      let markFinalizationStarted: (() => void) | undefined;
      const finalizationStarted = new Promise<void>((resolve) => {
        markFinalizationStarted = resolve;
      });
      const setup = fixture({
        timing: {
          providerTimeoutMs: 100,
          finalizationReserveMs: 100,
          handlerTimeoutMs: 1_000,
          bullLockDurationMs: 2_000,
          leaseMs: 3_000,
        },
      });
      setup.repository.finalizeSucceededInTransaction.mockImplementationOnce(async () => {
        markFinalizationStarted?.();
        return await new Promise<never>(() => undefined);
      });

      const handling = setup.handler(delivery()).then(
        (value) => value,
        (error: unknown) => error,
      );
      await finalizationStarted;
      await vi.advanceTimersByTimeAsync(100);

      const failure = await handling;
      expect(failure).toBeInstanceOf(RetryableQueueHandlerError);
      expect((failure as Error).message).not.toContain(privateMarker);
      expect((failure as Error).message).not.toContain(SAFE_QUESTION);
      expect(setup.transactions.signals().at(-1)?.aborted).toBe(true);
      expect(setup.transactions.receiptCommitted()).toBe(false);
      expect(setup.transactions.committedEffects()).toEqual([]);
      expect(setup.repository.recordCallUncertainInTransaction).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rolls back the receipt and reply when fenced finalization rejects', async () => {
    const setup = fixture();
    setup.repository.finalizeSucceededInTransaction.mockRejectedValueOnce(
      new Error(`${SAFE_QUESTION}:private database detail`),
    );

    const failure = await setup.handler(delivery()).catch((error: unknown) => error);

    expect(fixedQueueErrorCode(failure)).toBe('QUEUE_HANDLER_RETRYABLE_FAILURE');
    expect((failure as Error).message).not.toContain(SAFE_QUESTION);
    expect(setup.transactions.receiptCommitted()).toBe(false);
    expect(setup.transactions.committedEffects()).toEqual([]);
  });
});
