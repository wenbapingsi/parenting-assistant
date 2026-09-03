import {
  orchestrateAssist,
  renderAgentDecision,
  type AgentContext,
} from '@parenting-assistant/agent';
import { AssistRequestSchema, type OpaqueId } from '@parenting-assistant/contracts';
import {
  LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  LOCAL_PILOT_TURN_REPLY_MAX_BYTES,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  type FindExactLocalPilotTurnInput,
  type ListRecentLocalPilotTurnsInput,
  type LocalPilotTurn,
  type LocalPilotTurnPrincipal,
  type StoreResolvedLocalPilotTurnInput,
  type StoreLocalPilotTurnInput,
  type StoredLocalPilotTurn,
} from '@parenting-assistant/db';
import type { HouseholdMembership } from '@parenting-assistant/domain';
import type { GenerationProvider } from '@parenting-assistant/providers';

export const LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT = 4 as const;
export const LOCAL_REAL_TEXT_ALPHA_OVERSIZED_REPLY =
  '本次回答超出本地保存上限，已停止保存原始回答。请缩小问题范围后重试。' as const;

/**
 * The deliberately small persistence surface needed by the first product-first
 * alpha. Provider work happens in this application service, never inside a
 * PostgreSQL transaction.
 */
export interface LocalRealTextAlphaTurnStore {
  hasActiveAuthority(principal: LocalPilotTurnPrincipal, signal?: AbortSignal): Promise<boolean>;
  findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined>;
  listRecent(
    input: ListRecentLocalPilotTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]>;
  storeResolved(
    input: StoreResolvedLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn>;
}

export type LocalRealTextAlphaConversationOptions = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  generationProvider: GenerationProvider;
}>;

type ConversationState = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  generationProvider: GenerationProvider;
}>;

const CONVERSATION_STATES = new WeakMap<LocalRealTextAlphaConversation, ConversationState>();

export class LocalRealTextAlphaConfigurationError extends Error {
  readonly code = 'LOCAL_REAL_TEXT_ALPHA_CONFIGURATION_INVALID';

  constructor() {
    super('Local real-text alpha configuration is invalid');
    this.name = 'LocalRealTextAlphaConfigurationError';
  }
}

/**
 * Authenticated private-turn orchestration for the first non-health alpha.
 *
 * A repeated request first reuses an existing encrypted turn. Concurrent first
 * submissions may both call the provider, but only one encrypted result wins.
 * Eliminating that residual duplicate-cost window belongs to the later durable
 * generation state machine, not this product-learning slice.
 */
export class LocalRealTextAlphaConversation {
  readonly #brand = true;

  constructor(options: LocalRealTextAlphaConversationOptions) {
    const state = normalizeOptions(options);
    CONVERSATION_STATES.set(this, state);
    Object.freeze(this);
  }

  async store(
    input: StoreLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const normalized = normalizeInput(input);
    const state = activeState(this);
    signal?.throwIfAborted();

    const existing = await state.turns.findExact(
      { principal: normalized.principal, requestId: normalized.requestId },
      signal,
    );
    signal?.throwIfAborted();
    if (existing !== undefined) {
      if (existing.request !== normalized.request) {
        throw new LocalPilotTurnReplayConflictError();
      }
      return Object.freeze({ ...existing, replayed: true });
    }

    if (!(await state.turns.hasActiveAuthority(normalized.principal, signal))) {
      throw new LocalPilotTurnAuthorityError();
    }
    signal?.throwIfAborted();

    const recent = await state.turns.listRecent(
      { principal: normalized.principal, limit: LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT },
      signal,
    );
    signal?.throwIfAborted();

    const membership: HouseholdMembership = Object.freeze({
      householdId: normalized.principal.householdId as OpaqueId,
      memberId: normalized.principal.memberId as OpaqueId,
      status: 'active' as const,
      roles: Object.freeze(['co_guardian'] as const),
    });
    const context: AgentContext = Object.freeze({
      confirmedChildFacts: Object.freeze({}),
      recentSharedEvents: Object.freeze([]),
      memberPrivatePreferences: Object.freeze({}),
      allowedSourceIds: Object.freeze([]),
      recentMemberTurns: Object.freeze(
        [...recent]
          .reverse()
          .slice(-LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT)
          .map((turn) => Object.freeze({ request: turn.request, reply: turn.reply })),
      ),
    });

    const result = await orchestrateAssist(
      {
        request: AssistRequestSchema.parse({
          schemaVersion: '1',
          correlationId: normalized.requestId,
          householdId: normalized.principal.householdId,
          memberId: normalized.principal.memberId,
          input: { text: normalized.request },
        }),
        membership,
        context,
      },
      {
        generationProvider: state.generationProvider,
        healthAnswersEnabled: false,
        ...(signal === undefined ? {} : { signal }),
      },
    );
    signal?.throwIfAborted();
    if (!result.response.ok) {
      if (
        result.response.error.code === 'unauthenticated' ||
        result.response.error.code === 'forbidden'
      ) {
        throw new LocalPilotTurnAuthorityError();
      }
      throw new LocalPilotTurnPersistenceError();
    }

    return await state.turns.storeResolved(
      {
        principal: normalized.principal,
        requestId: normalized.requestId,
        request: normalized.request,
        reply: storableReply(renderAgentDecision(result.response.decision)),
      },
      signal,
    );
  }

  async findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined> {
    return await activeState(this).turns.findExact(input, signal);
  }

  static isRuntimeInstance(value: unknown): value is LocalRealTextAlphaConversation {
    try {
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.getPrototypeOf(value) === LocalRealTextAlphaConversation.prototype &&
        #brand in value &&
        value.#brand === true &&
        Object.isFrozen(value) &&
        CONVERSATION_STATES.has(value)
      );
    } catch {
      return false;
    }
  }

  static isBoundTo(
    value: unknown,
    turns: LocalRealTextAlphaTurnStore,
  ): value is LocalRealTextAlphaConversation {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.turns === turns
    );
  }
}

function activeState(value: LocalRealTextAlphaConversation): ConversationState {
  const state = CONVERSATION_STATES.get(value);
  if (state === undefined) throw new LocalRealTextAlphaConfigurationError();
  return state;
}

function normalizeOptions(options: LocalRealTextAlphaConversationOptions): ConversationState {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) fail();
  const keys = Reflect.ownKeys(options);
  if (
    keys.length !== 2 ||
    !keys.includes('turns') ||
    !keys.includes('generationProvider') ||
    keys.some((key) => typeof key !== 'string')
  ) {
    fail();
  }
  const turns = options.turns;
  const provider = options.generationProvider;
  if (
    typeof turns?.hasActiveAuthority !== 'function' ||
    typeof turns.findExact !== 'function' ||
    typeof turns.listRecent !== 'function' ||
    typeof turns.storeResolved !== 'function' ||
    typeof provider?.generateStructured !== 'function' ||
    provider.approvedForSensitiveData !== true ||
    provider.provider === 'mock' ||
    provider.descriptor === undefined ||
    provider.descriptor.provider !== provider.provider ||
    provider.descriptor.region.length < 1 ||
    !['none', 'contractual'].includes(provider.descriptor.retention) ||
    provider.descriptor.approvalPolicyId.length < 1
  ) {
    fail();
  }
  return Object.freeze({ turns, generationProvider: provider });
}

function normalizeInput(input: StoreLocalPilotTurnInput): StoreLocalPilotTurnInput {
  try {
    const parsed = AssistRequestSchema.parse({
      schemaVersion: '1',
      correlationId: input.requestId,
      householdId: input.principal.householdId,
      memberId: input.principal.memberId,
      input: { text: input.request },
    });
    const normalized = Object.freeze({
      principal: Object.freeze({
        householdId: parsed.householdId,
        memberId: parsed.memberId,
      }),
      requestId: parsed.correlationId,
      request: parsed.input.text,
    });
    assertStorableRequest(normalized.requestId, normalized.request);
    return normalized;
  } catch {
    throw new LocalPilotTurnValidationError();
  }
}

/** Mirrors the repository's exact encrypted-envelope admission before any provider disclosure. */
function assertStorableRequest(requestId: string, request: string): void {
  const requestBytes = Buffer.from(request, 'utf8');
  const envelopeBytes = Buffer.from(JSON.stringify([1, requestId, request]), 'utf8');
  try {
    if (
      requestBytes.toString('utf8') !== request ||
      envelopeBytes.byteLength > LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES
    ) {
      throw new LocalPilotTurnValidationError();
    }
  } finally {
    requestBytes.fill(0);
    envelopeBytes.fill(0);
  }
}

function storableReply(reply: string): string {
  const encoded = Buffer.from(reply, 'utf8');
  try {
    return encoded.byteLength <= LOCAL_PILOT_TURN_REPLY_MAX_BYTES &&
      encoded.toString('utf8') === reply
      ? reply
      : LOCAL_REAL_TEXT_ALPHA_OVERSIZED_REPLY;
  } finally {
    encoded.fill(0);
  }
}

function fail(): never {
  throw new LocalRealTextAlphaConfigurationError();
}
