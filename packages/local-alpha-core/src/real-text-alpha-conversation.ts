import {
  orchestrateAssist,
  renderAgentDecision,
  shouldLoadHealthExamContext,
  type AgentContext,
  type AgentKnowledgeRetrievalTrace,
  type ProviderFallbackFailureCode,
} from '@parenting-assistant/agent';
import { AssistRequestSchema, type OpaqueId } from '@parenting-assistant/contracts';
import {
  LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  LOCAL_PILOT_TURN_REPLY_MAX_BYTES,
  LocalPilotTurnAuthorityError,
  LocalPilotConversationBindingError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  type FindExactLocalPilotTurnInput,
  type DeleteLocalPilotConversationInput,
  type GetLocalPilotConversationInput,
  type ListLocalPilotConversationContextTurnsInput,
  type ListLocalPilotConversationTurnsInput,
  type ListLocalPilotConversationsInput,
  type ListRecentLocalPilotTurnsInput,
  type LocalPilotAsq3Report,
  type LocalPilotChildProfile,
  type LocalPilotConversation,
  type LocalPilotConversationProviderId,
  type LocalPilotHealthExam,
  type LocalPilotTurn,
  type LocalPilotTurnFeedbackState,
  type LocalPilotTurnPrincipal,
  type SetLocalPilotTurnFeedbackInput,
  type StoreResolvedLocalPilotTurnInput,
  type StoreLocalPilotTurnInput,
  type StoredLocalPilotTurn,
} from '@parenting-assistant/db';
import type { HouseholdMembership } from '@parenting-assistant/domain';
import type {
  GenerationProvider,
  KnowledgeRetrievalProvider,
} from '@parenting-assistant/providers';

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
  getConversation?(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotConversation | undefined>;
  listConversations?(
    input: ListLocalPilotConversationsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotConversation[]>;
  listConversationTurns?(
    input: ListLocalPilotConversationTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]>;
  getConversationFirstTurn?(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined>;
  listConversationContextTurns?(
    input: ListLocalPilotConversationContextTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]>;
  setTurnFeedback?(
    input: SetLocalPilotTurnFeedbackInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurnFeedbackState | undefined>;
  deleteConversation?(
    input: DeleteLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<boolean>;
}

export type LocalRealTextAlphaChildProfile = LocalPilotChildProfile;

/**
 * Read-only projection used by conversation orchestration. Draft handling and
 * confirmation authority stay behind the profile repository/application port.
 */
export interface LocalRealTextAlphaChildProfileStore {
  getConfirmed(
    principal: LocalPilotTurnPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalRealTextAlphaChildProfile | undefined>;
}

export type LocalRealTextAlphaAsq3Report = LocalPilotAsq3Report;

export type LocalRealTextAlphaAsq3ReportBinding = Readonly<{
  reportId: string;
  version: number;
}>;

export type GetConfirmedExactLocalRealTextAlphaAsq3ReportInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  reportId: string;
  version: number;
}>;

/** Exact-version read port; it must never substitute a newer report or stage. */
export interface LocalRealTextAlphaAsq3ReportStore {
  getConfirmedExact(
    input: GetConfirmedExactLocalRealTextAlphaAsq3ReportInput,
    signal?: AbortSignal,
  ): Promise<LocalRealTextAlphaAsq3Report | undefined>;
}

export type LocalRealTextAlphaHealthExam = LocalPilotHealthExam;

/** Latest-confirmed health exam read port; lifecycle writes stay in the application API. */
export interface LocalRealTextAlphaHealthExamStore {
  getLatestConfirmed(
    principal: LocalPilotTurnPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalRealTextAlphaHealthExam | undefined>;
}

export type LocalRealTextAlphaConversationOptions = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  childProfiles: LocalRealTextAlphaChildProfileStore;
  asq3Reports: LocalRealTextAlphaAsq3ReportStore;
  healthExams?: LocalRealTextAlphaHealthExamStore;
  generationProvider: GenerationProvider;
  /** Optional public-knowledge retrieval capability; private reports never enter this provider. */
  knowledgeProvider?: KnowledgeRetrievalProvider;
  /** Defaults off; only explicit health intents may read or project a confirmed exam. */
  healthAnswersEnabled?: boolean;
  /**
   * Compatibility switch for the legacy isolated-turn API. Workspace
   * continuations independently use only provenance-matched turns from their
   * immutable provider/model binding.
   */
  includeRecentProviderContext?: boolean;
  /** Test seam for deterministic UTC calendar-month projection. */
  now?: () => Date;
}>;

export type LocalRealTextAlphaReplySource =
  'legacy' | 'local_safety' | 'local_policy' | 'provider' | 'provider_fallback';

export type LocalRealTextAlphaProviderFallbackFailureCode = ProviderFallbackFailureCode;

export type StoredLocalRealTextAlphaTurn = StoredLocalPilotTurn &
  Readonly<{
    /** Content-free diagnostics retained for provider fallback turns and replays. */
    providerFallbackFailureCode?: LocalRealTextAlphaProviderFallbackFailureCode;
  }>;

export type LocalRealTextAlphaProviderBinding = Readonly<{
  providerId: LocalPilotConversationProviderId;
  configurationId: string;
  model: string;
}>;

export type LocalRealTextAlphaBoundGenerationProvider = Readonly<{
  binding: LocalRealTextAlphaProviderBinding;
  generationProvider: GenerationProvider;
}>;

export type StoreLocalRealTextAlphaContinuationInput = StoreLocalPilotTurnInput &
  Readonly<{ conversationId: string }>;

export type StoreLocalRealTextAlphaFirstInput = StoreLocalPilotTurnInput &
  Readonly<{ asq3Report?: LocalRealTextAlphaAsq3ReportBinding }>;

export type LocalRealTextAlphaConversationDetail = Readonly<{
  conversation: LocalPilotConversation;
  turns: readonly LocalPilotTurn[];
}>;

type ConversationState = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  childProfiles: LocalRealTextAlphaChildProfileStore;
  asq3Reports: LocalRealTextAlphaAsq3ReportStore;
  healthExams?: LocalRealTextAlphaHealthExamStore;
  generationProvider: GenerationProvider;
  knowledgeProvider?: KnowledgeRetrievalProvider;
  healthAnswersEnabled: boolean;
  includeRecentProviderContext: boolean;
  now: () => Date;
  operationTails: Map<string, Promise<void>>;
}>;

const CONVERSATION_STATES = new WeakMap<LocalRealTextAlphaConversation, ConversationState>();

type WorkspaceTurnStore = LocalRealTextAlphaTurnStore &
  Required<
    Pick<
      LocalRealTextAlphaTurnStore,
      | 'getConversation'
      | 'getConversationFirstTurn'
      | 'listConversations'
      | 'listConversationTurns'
      | 'listConversationContextTurns'
      | 'setTurnFeedback'
      | 'deleteConversation'
    >
  >;

type WorkspaceStoreTarget =
  | Readonly<
      {
        kind: 'new';
        conversationId: string;
        asq3Report?: LocalRealTextAlphaAsq3ReportBinding;
      } & LocalRealTextAlphaBoundGenerationProvider
    >
  | Readonly<
      {
        kind: 'existing';
        conversation: LocalPilotConversation;
        asq3Report?: LocalRealTextAlphaAsq3ReportBinding;
      } & LocalRealTextAlphaBoundGenerationProvider
    >;

export class LocalRealTextAlphaConfigurationError extends Error {
  readonly code = 'LOCAL_REAL_TEXT_ALPHA_CONFIGURATION_INVALID';

  constructor() {
    super('Local real-text alpha configuration is invalid');
    this.name = 'LocalRealTextAlphaConfigurationError';
  }
}

export class LocalRealTextAlphaAsq3ReportBindingError extends Error {
  readonly code = 'LOCAL_REAL_TEXT_ALPHA_ASQ3_REPORT_BINDING_UNAVAILABLE';

  constructor() {
    super('Bound ASQ-3 report is unavailable');
    this.name = 'LocalRealTextAlphaAsq3ReportBindingError';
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
  ): Promise<StoredLocalRealTextAlphaTurn> {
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
      return storedWorkspaceResult(Object.freeze({ ...existing, replayed: true }));
    }

    if (!(await state.turns.hasActiveAuthority(normalized.principal, signal))) {
      throw new LocalPilotTurnAuthorityError();
    }
    signal?.throwIfAborted();

    const confirmedChildProfile = await state.childProfiles.getConfirmed(
      normalized.principal,
      signal,
    );
    signal?.throwIfAborted();

    const latestConfirmedHealthExam = shouldResolveHealthExam(state, normalized.request)
      ? await state.healthExams?.getLatestConfirmed(normalized.principal, signal)
      : undefined;
    signal?.throwIfAborted();

    const recent = state.includeRecentProviderContext
      ? await state.turns.listRecent(
          { principal: normalized.principal, limit: LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT },
          signal,
        )
      : [];
    signal?.throwIfAborted();

    const membership: HouseholdMembership = Object.freeze({
      householdId: normalized.principal.householdId as OpaqueId,
      memberId: normalized.principal.memberId as OpaqueId,
      status: 'active' as const,
      roles: Object.freeze(['co_guardian'] as const),
    });
    const context: AgentContext = Object.freeze({
      confirmedChildFacts: confirmedChildFacts(confirmedChildProfile, state.now()),
      recentSharedEvents: Object.freeze([]),
      memberPrivatePreferences: Object.freeze({}),
      allowedSourceIds: Object.freeze([]),
      ...(latestConfirmedHealthExam === undefined
        ? {}
        : { latestConfirmedHealthExam: healthExamForAgent(latestConfirmedHealthExam) }),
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
        ...(state.knowledgeProvider === undefined
          ? {}
          : { knowledgeProvider: state.knowledgeProvider }),
        healthAnswersEnabled: state.healthAnswersEnabled,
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

    const stored = await state.turns.storeResolved(
      {
        principal: normalized.principal,
        requestId: normalized.requestId,
        request: normalized.request,
        reply: storableReply(
          renderReplyWithKnowledgeTrace(
            renderAgentDecision(result.response.decision),
            result.decisionSource,
            result.knowledgeRetrieval,
          ),
        ),
      },
      signal,
    );
    return storedWorkspaceResult(stored);
  }

  /** Persists a new provider-bound conversation atomically with its first complete turn. */
  async storeFirst(
    input: StoreLocalRealTextAlphaFirstInput,
    boundProvider: LocalRealTextAlphaBoundGenerationProvider,
    signal?: AbortSignal,
  ): Promise<StoredLocalRealTextAlphaTurn> {
    const normalized = normalizeInput(input);
    const bound = normalizeBoundProvider(boundProvider);
    const asq3Report = normalizeOptionalAsq3ReportBinding(input);
    return await storeWorkspaceTurn(
      activeState(this),
      normalized,
      Object.freeze({
        kind: 'new' as const,
        conversationId: normalized.requestId,
        ...bound,
        ...(asq3Report === undefined ? {} : { asq3Report }),
      }),
      signal,
    );
  }

  /** Continues only the exact immutable provider configuration stored on the conversation. */
  async storeContinuation(
    input: StoreLocalRealTextAlphaContinuationInput,
    boundProvider: LocalRealTextAlphaBoundGenerationProvider,
    signal?: AbortSignal,
  ): Promise<StoredLocalRealTextAlphaTurn> {
    const normalized = normalizeInput(input);
    if (Object.prototype.hasOwnProperty.call(input, 'asq3Report')) {
      throw new LocalRealTextAlphaAsq3ReportBindingError();
    }
    const conversationId = validConversationId(input.conversationId);
    const bound = normalizeBoundProvider(boundProvider);
    const state = activeState(this);
    return await serializeConversationOperation(
      state,
      normalized.principal,
      conversationId,
      signal,
      async () => {
        const store = workspaceTurnStore(state.turns);
        signal?.throwIfAborted();
        const conversation = await store.getConversation(
          { principal: normalized.principal, conversationId },
          signal,
        );
        signal?.throwIfAborted();
        if (
          conversation === undefined ||
          !conversation.contextEligible ||
          conversation.providerId !== bound.binding.providerId ||
          conversation.providerConfigurationId !== bound.binding.configurationId ||
          conversation.model !== bound.binding.model
        ) {
          throw new LocalPilotConversationBindingError();
        }
        const firstTurn = await store.getConversationFirstTurn(
          { principal: normalized.principal, conversationId },
          signal,
        );
        signal?.throwIfAborted();
        if (firstTurn === undefined) throw new LocalPilotConversationBindingError();
        const asq3Report = asq3BindingFromFirstTurn(firstTurn);
        return await storeWorkspaceTurn(
          state,
          normalized,
          Object.freeze({
            kind: 'existing' as const,
            conversation,
            ...bound,
            ...(asq3Report === undefined ? {} : { asq3Report }),
          }),
          signal,
        );
      },
    );
  }

  async listConversations(
    input: ListLocalPilotConversationsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotConversation[]> {
    return await workspaceTurnStore(activeState(this).turns).listConversations(input, signal);
  }

  async getConversation(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotConversation | undefined> {
    return await workspaceTurnStore(activeState(this).turns).getConversation(input, signal);
  }

  async getConversationFirstTurn(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined> {
    return await workspaceTurnStore(activeState(this).turns).getConversationFirstTurn(
      input,
      signal,
    );
  }

  async getConversationDetail(
    input: ListLocalPilotConversationTurnsInput,
    signal?: AbortSignal,
  ): Promise<LocalRealTextAlphaConversationDetail | undefined> {
    const store = workspaceTurnStore(activeState(this).turns);
    const conversation = await store.getConversation(
      { principal: input.principal, conversationId: input.conversationId },
      signal,
    );
    signal?.throwIfAborted();
    if (conversation === undefined) return undefined;
    const turns = await store.listConversationTurns(input, signal);
    return Object.freeze({ conversation, turns });
  }

  async setTurnFeedback(
    input: SetLocalPilotTurnFeedbackInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurnFeedbackState | undefined> {
    const store = workspaceTurnStore(activeState(this).turns);
    const conversation = await store.getConversation(
      { principal: input.principal, conversationId: input.conversationId },
      signal,
    );
    signal?.throwIfAborted();
    if (conversation === undefined || !conversation.contextEligible) return undefined;
    return await store.setTurnFeedback(input, signal);
  }

  async deleteConversation(
    input: DeleteLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const conversationId = validConversationId(input.conversationId);
    const state = activeState(this);
    return await serializeConversationOperation(
      state,
      input.principal,
      conversationId,
      signal,
      async () => await workspaceTurnStore(state.turns).deleteConversation(input, signal),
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

  static isBoundToGenerationProvider(
    value: unknown,
    generationProvider: GenerationProvider,
  ): value is LocalRealTextAlphaConversation {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.generationProvider === generationProvider
    );
  }

  static isBoundToKnowledgeProvider(
    value: unknown,
    knowledgeProvider: KnowledgeRetrievalProvider,
  ): value is LocalRealTextAlphaConversation {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.knowledgeProvider === knowledgeProvider
    );
  }

  static isBoundToChildProfiles(
    value: unknown,
    childProfiles: LocalRealTextAlphaChildProfileStore,
  ): value is LocalRealTextAlphaConversation {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.childProfiles === childProfiles
    );
  }

  static isBoundToAsq3Reports(
    value: unknown,
    asq3Reports: LocalRealTextAlphaAsq3ReportStore,
  ): value is LocalRealTextAlphaConversation {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.asq3Reports === asq3Reports
    );
  }

  static isBoundToHealthExams(
    value: unknown,
    healthExams: LocalRealTextAlphaHealthExamStore,
  ): value is LocalRealTextAlphaConversation {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.healthExams === healthExams
    );
  }

  static hasHealthAnswersEnabled(value: unknown, expected: boolean): boolean {
    return (
      typeof expected === 'boolean' &&
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.healthAnswersEnabled === expected
    );
  }
}

async function storeWorkspaceTurn(
  state: ConversationState,
  normalized: StoreLocalPilotTurnInput,
  target: WorkspaceStoreTarget,
  signal?: AbortSignal,
): Promise<StoredLocalRealTextAlphaTurn> {
  const store = workspaceTurnStore(state.turns);
  const conversationId =
    target.kind === 'new' ? target.conversationId : target.conversation.conversationId;
  signal?.throwIfAborted();

  const existing = await store.findExact(
    { principal: normalized.principal, requestId: normalized.requestId },
    signal,
  );
  signal?.throwIfAborted();
  if (existing !== undefined) {
    if (
      existing.request !== normalized.request ||
      existing.conversationId !== conversationId ||
      !sameAsq3ReportBinding(existing, target.asq3Report)
    ) {
      throw new LocalPilotTurnReplayConflictError();
    }
    return storedWorkspaceResult(Object.freeze({ ...existing, replayed: true }));
  }

  assertStorableRequest(
    normalized.requestId,
    normalized.request,
    target.asq3Report === undefined
      ? undefined
      : { ...target.asq3Report, usedForGeneration: false },
  );

  if (!(await store.hasActiveAuthority(normalized.principal, signal))) {
    throw new LocalPilotTurnAuthorityError();
  }
  signal?.throwIfAborted();

  const confirmedAsq3Report = await resolveConfirmedAsq3Report(
    state,
    normalized.principal,
    target.asq3Report,
    signal,
  );
  signal?.throwIfAborted();

  const confirmedChildProfile = await state.childProfiles.getConfirmed(
    normalized.principal,
    signal,
  );
  signal?.throwIfAborted();

  const latestConfirmedHealthExam = shouldResolveHealthExam(state, normalized.request)
    ? await state.healthExams?.getLatestConfirmed(normalized.principal, signal)
    : undefined;
  signal?.throwIfAborted();

  assertStorableRequest(
    normalized.requestId,
    normalized.request,
    target.asq3Report === undefined
      ? undefined
      : { ...target.asq3Report, usedForGeneration: false },
    latestConfirmedHealthExam === undefined
      ? undefined
      : {
          examId: latestConfirmedHealthExam.examId,
          version: latestConfirmedHealthExam.version,
          usedForGeneration: false,
        },
  );

  const recent =
    target.kind === 'existing'
      ? await store.listConversationContextTurns(
          {
            principal: normalized.principal,
            conversationId,
            limit: LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT,
          },
          signal,
        )
      : [];
  signal?.throwIfAborted();
  const recentProviderTurns = [...recent]
    .filter(
      (turn) =>
        turn.replySource === 'provider' &&
        turn.providerMetadata?.provider === target.binding.providerId &&
        turn.providerMetadata.model === target.binding.model,
    )
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .slice(-LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT);

  const result = await orchestrateAssist(
    {
      request: AssistRequestSchema.parse({
        schemaVersion: '1',
        correlationId: normalized.requestId,
        householdId: normalized.principal.householdId,
        memberId: normalized.principal.memberId,
        input: { text: normalized.request },
      }),
      membership: activeMembership(normalized.principal),
      context: Object.freeze({
        confirmedChildFacts: confirmedChildFacts(confirmedChildProfile, state.now()),
        recentSharedEvents: Object.freeze([]),
        memberPrivatePreferences: Object.freeze({}),
        allowedSourceIds: Object.freeze([]),
        ...(confirmedAsq3Report === undefined
          ? {}
          : { selectedAsq3Report: selectedAsq3ReportForAgent(confirmedAsq3Report) }),
        ...(latestConfirmedHealthExam === undefined
          ? {}
          : { latestConfirmedHealthExam: healthExamForAgent(latestConfirmedHealthExam) }),
        recentMemberTurns: Object.freeze(
          recentProviderTurns.map((turn) =>
            Object.freeze({ request: turn.request, reply: turn.reply }),
          ),
        ),
      }),
    },
    {
      generationProvider: target.generationProvider,
      ...(state.knowledgeProvider === undefined
        ? {}
        : { knowledgeProvider: state.knowledgeProvider }),
      healthAnswersEnabled: state.healthAnswersEnabled,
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
  if (
    result.providerMetadata !== undefined &&
    (result.providerMetadata.provider !== target.binding.providerId ||
      result.providerMetadata.model !== target.binding.model ||
      result.providerMetadata.correlationId !== normalized.requestId)
  ) {
    throw new LocalPilotConversationBindingError();
  }
  if (result.decisionSource === 'provider' && result.providerMetadata === undefined) {
    throw new LocalPilotTurnPersistenceError();
  }

  const base = {
    principal: normalized.principal,
    requestId: normalized.requestId,
    request: normalized.request,
    reply: storableReply(
      renderReplyWithKnowledgeTrace(
        renderAgentDecision(result.response.decision),
        result.decisionSource,
        result.knowledgeRetrieval,
      ),
    ),
    replySource: result.decisionSource,
    ...(confirmedChildProfile?.status === 'confirmed' &&
    (result.decisionSource === 'provider' || result.decisionSource === 'provider_fallback')
      ? { childProfileVersionUsed: confirmedChildProfile.version }
      : {}),
    ...(target.asq3Report === undefined
      ? {}
      : {
          asq3ReportContext: {
            reportId: target.asq3Report.reportId,
            version: target.asq3Report.version,
            usedForGeneration:
              result.decisionSource === 'provider' || result.decisionSource === 'provider_fallback',
          },
        }),
    ...(latestConfirmedHealthExam === undefined
      ? {}
      : {
          healthExamContext: {
            examId: latestConfirmedHealthExam.examId,
            version: latestConfirmedHealthExam.version,
            usedForGeneration:
              result.decisionSource === 'provider' || result.decisionSource === 'provider_fallback',
          },
        }),
    ...(result.decisionSource === 'provider' && result.providerMetadata !== undefined
      ? { providerMetadata: result.providerMetadata }
      : {}),
    ...(result.decisionSource === 'provider_fallback' && result.providerFailureCode !== undefined
      ? { providerFailureCode: result.providerFailureCode }
      : {}),
  } as const;
  const stored = await store.storeResolved(
    target.kind === 'new'
      ? {
          ...base,
          newConversation: {
            conversationId,
            providerId: target.binding.providerId,
            providerConfigurationId: target.binding.configurationId,
            model: target.binding.model,
          },
        }
      : { ...base, conversationId },
    signal,
  );
  return storedWorkspaceResult(stored);
}

function activeMembership(principal: LocalPilotTurnPrincipal): HouseholdMembership {
  return Object.freeze({
    householdId: principal.householdId as OpaqueId,
    memberId: principal.memberId as OpaqueId,
    status: 'active' as const,
    roles: Object.freeze(['co_guardian'] as const),
  });
}

function storedWorkspaceResult(stored: StoredLocalPilotTurn): StoredLocalRealTextAlphaTurn {
  return Object.freeze({
    ...stored,
    replySource: stored.replySource,
    ...(stored.providerFailureCode === undefined
      ? {}
      : { providerFallbackFailureCode: stored.providerFailureCode }),
  });
}

function workspaceTurnStore(store: LocalRealTextAlphaTurnStore): WorkspaceTurnStore {
  if (
    typeof store.getConversation !== 'function' ||
    typeof store.getConversationFirstTurn !== 'function' ||
    typeof store.listConversations !== 'function' ||
    typeof store.listConversationTurns !== 'function' ||
    typeof store.listConversationContextTurns !== 'function' ||
    typeof store.setTurnFeedback !== 'function' ||
    typeof store.deleteConversation !== 'function'
  ) {
    throw new LocalRealTextAlphaConfigurationError();
  }
  return store as WorkspaceTurnStore;
}

function normalizeBoundProvider(
  value: LocalRealTextAlphaBoundGenerationProvider,
): LocalRealTextAlphaBoundGenerationProvider {
  const binding = value?.binding;
  const provider = value?.generationProvider;
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof binding !== 'object' ||
    binding === null ||
    !['openai', 'minimax', 'qwen', 'glm', 'kimi'].includes(binding.providerId) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      binding.configurationId,
    ) ||
    typeof binding.model !== 'string' ||
    binding.model.length < 1 ||
    binding.model.length > 255 ||
    typeof provider?.generateStructured !== 'function' ||
    provider.approvedForSensitiveData !== true ||
    provider.provider !== binding.providerId ||
    provider.descriptor?.provider !== binding.providerId ||
    provider.descriptor.model !== binding.model
  ) {
    throw new LocalPilotConversationBindingError();
  }
  return Object.freeze({
    binding: Object.freeze({ ...binding }),
    generationProvider: provider,
  });
}

function validConversationId(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value)
  ) {
    throw new LocalPilotConversationBindingError();
  }
  return value;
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
    keys.length < 4 ||
    keys.length > 9 ||
    !keys.includes('turns') ||
    !keys.includes('childProfiles') ||
    !keys.includes('asq3Reports') ||
    !keys.includes('generationProvider') ||
    keys.some(
      (key) =>
        key !== 'turns' &&
        key !== 'childProfiles' &&
        key !== 'asq3Reports' &&
        key !== 'healthExams' &&
        key !== 'generationProvider' &&
        key !== 'knowledgeProvider' &&
        key !== 'healthAnswersEnabled' &&
        key !== 'includeRecentProviderContext' &&
        key !== 'now',
    ) ||
    keys.some((key) => typeof key !== 'string')
  ) {
    fail();
  }
  const turns = options.turns;
  const childProfiles = options.childProfiles;
  const asq3Reports = options.asq3Reports;
  const healthExams = options.healthExams;
  const provider = options.generationProvider;
  const knowledgeProvider = options.knowledgeProvider;
  const healthAnswersEnabled = options.healthAnswersEnabled ?? false;
  const includeRecentProviderContext = options.includeRecentProviderContext ?? true;
  const now = options.now ?? defaultNow;
  if (
    typeof turns?.hasActiveAuthority !== 'function' ||
    typeof turns.findExact !== 'function' ||
    typeof turns.listRecent !== 'function' ||
    typeof turns.storeResolved !== 'function' ||
    typeof childProfiles?.getConfirmed !== 'function' ||
    typeof asq3Reports?.getConfirmedExact !== 'function' ||
    (healthExams !== undefined && typeof healthExams.getLatestConfirmed !== 'function') ||
    typeof provider?.generateStructured !== 'function' ||
    provider.approvedForSensitiveData !== true ||
    provider.provider === 'mock' ||
    provider.descriptor === undefined ||
    provider.descriptor.provider !== provider.provider ||
    provider.descriptor.region.length < 1 ||
    !['none', 'contractual'].includes(provider.descriptor.retention) ||
    provider.descriptor.approvalPolicyId.length < 1 ||
    (knowledgeProvider !== undefined &&
      (typeof knowledgeProvider.retrieve !== 'function' ||
        knowledgeProvider.approvedForSensitiveData !== true)) ||
    typeof healthAnswersEnabled !== 'boolean' ||
    typeof includeRecentProviderContext !== 'boolean' ||
    typeof now !== 'function'
  ) {
    fail();
  }
  return Object.freeze({
    turns,
    childProfiles,
    asq3Reports,
    ...(healthExams === undefined ? {} : { healthExams }),
    generationProvider: provider,
    ...(knowledgeProvider === undefined ? {} : { knowledgeProvider }),
    healthAnswersEnabled,
    includeRecentProviderContext,
    now,
    operationTails: new Map<string, Promise<void>>(),
  });
}

function shouldResolveHealthExam(state: ConversationState, request: string): boolean {
  return (
    state.healthExams !== undefined &&
    shouldLoadHealthExamContext(request, state.healthAnswersEnabled)
  );
}

async function serializeConversationOperation<T>(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  signal: AbortSignal | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  const key = `${principal.householdId}\0${principal.memberId}\0${conversationId}`;
  const predecessor = state.operationTails.get(key) ?? Promise.resolve();
  let release: (() => void) | undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = predecessor.then(
    () => current,
    () => current,
  );
  state.operationTails.set(key, tail);
  try {
    await predecessor;
    signal?.throwIfAborted();
    return await operation();
  } finally {
    release?.();
    if (state.operationTails.get(key) === tail) state.operationTails.delete(key);
  }
}

function normalizeOptionalAsq3ReportBinding(
  input: StoreLocalRealTextAlphaFirstInput,
): LocalRealTextAlphaAsq3ReportBinding | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(input, 'asq3Report');
  if (descriptor === undefined) return undefined;
  if (!Object.hasOwn(descriptor, 'value') || descriptor.value === undefined) {
    throw new LocalRealTextAlphaAsq3ReportBindingError();
  }
  return normalizeAsq3ReportBinding(descriptor.value);
}

function normalizeAsq3ReportBinding(value: unknown): LocalRealTextAlphaAsq3ReportBinding {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalRealTextAlphaAsq3ReportBindingError();
  }
  const keys = Reflect.ownKeys(value);
  const reportId = Object.getOwnPropertyDescriptor(value, 'reportId');
  const version = Object.getOwnPropertyDescriptor(value, 'version');
  const reportIdValue: unknown = reportId?.value;
  const versionValue: unknown = version?.value;
  if (
    keys.length !== 2 ||
    keys.some((key) => key !== 'reportId' && key !== 'version') ||
    reportId === undefined ||
    version === undefined ||
    !Object.hasOwn(reportId, 'value') ||
    !Object.hasOwn(version, 'value') ||
    typeof reportIdValue !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(reportIdValue) ||
    typeof versionValue !== 'number' ||
    !Number.isSafeInteger(versionValue) ||
    versionValue < 1 ||
    versionValue > 2_147_483_647
  ) {
    throw new LocalRealTextAlphaAsq3ReportBindingError();
  }
  return Object.freeze({ reportId: reportIdValue, version: versionValue });
}

function asq3BindingFromFirstTurn(
  firstTurn: LocalPilotTurn,
): LocalRealTextAlphaAsq3ReportBinding | undefined {
  const context = firstTurn.asq3ReportContext;
  if (context === null || context === undefined) return undefined;
  return normalizeAsq3ReportBinding({ reportId: context.reportId, version: context.version });
}

function sameAsq3ReportBinding(
  turn: LocalPilotTurn,
  binding: LocalRealTextAlphaAsq3ReportBinding | undefined,
): boolean {
  const context = turn.asq3ReportContext;
  if (binding === undefined) return context === null || context === undefined;
  return (
    context !== null &&
    context !== undefined &&
    context.reportId === binding.reportId &&
    context.version === binding.version
  );
}

async function resolveConfirmedAsq3Report(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  binding: LocalRealTextAlphaAsq3ReportBinding | undefined,
  signal?: AbortSignal,
): Promise<LocalRealTextAlphaAsq3Report | undefined> {
  if (binding === undefined) return undefined;
  const report = await state.asq3Reports.getConfirmedExact(
    { principal, reportId: binding.reportId, version: binding.version },
    signal,
  );
  signal?.throwIfAborted();
  if (
    report === undefined ||
    report.status !== 'confirmed' ||
    report.reportId !== binding.reportId ||
    report.version !== binding.version
  ) {
    throw new LocalRealTextAlphaAsq3ReportBindingError();
  }
  return report;
}

function selectedAsq3ReportForAgent(
  snapshot: LocalRealTextAlphaAsq3Report,
): NonNullable<AgentContext['selectedAsq3Report']> {
  const report = snapshot.report;
  const domain = (
    key: 'communication' | 'grossMotor' | 'fineMotor' | 'problemSolving' | 'personalSocial',
  ) => {
    const value = report.domains[key];
    if (
      typeof value?.score !== 'number' ||
      !Number.isFinite(value.score) ||
      !['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'].includes(value.result)
    ) {
      throw new LocalRealTextAlphaAsq3ReportBindingError();
    }
    return Object.freeze({ score: value.score, result: value.result });
  };
  if (
    !Number.isSafeInteger(report.questionnaireIntervalMonths) ||
    typeof report.assessmentDate !== 'string' ||
    typeof report.notes !== 'string'
  ) {
    throw new LocalRealTextAlphaAsq3ReportBindingError();
  }
  return Object.freeze({
    questionnaireIntervalMonths: report.questionnaireIntervalMonths,
    assessmentDate: report.assessmentDate,
    domains: Object.freeze({
      communication: domain('communication'),
      grossMotor: domain('grossMotor'),
      fineMotor: domain('fineMotor'),
      problemSolving: domain('problemSolving'),
      personalSocial: domain('personalSocial'),
    }),
    notes: report.notes,
  });
}

function healthExamForAgent(
  snapshot: LocalRealTextAlphaHealthExam,
): NonNullable<AgentContext['latestConfirmedHealthExam']> {
  const exam = snapshot.exam;
  if (
    snapshot.status !== 'confirmed' ||
    snapshot.schemaId !== 'child-health-exam/v1' ||
    typeof exam.examDate !== 'string' ||
    !Number.isSafeInteger(exam.ageMonths) ||
    typeof exam.measurements.heightCm !== 'number' ||
    !Number.isFinite(exam.measurements.heightCm) ||
    typeof exam.measurements.weightKg !== 'number' ||
    !Number.isFinite(exam.measurements.weightKg)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    examDate: exam.examDate,
    ageMonths: exam.ageMonths,
    measurements: Object.freeze({
      heightCm: exam.measurements.heightCm,
      weightKg: exam.measurements.weightKg,
      ...(exam.measurements.headCircumferenceCm === null
        ? {}
        : { headCircumferenceCm: exam.measurements.headCircumferenceCm }),
      ...(exam.measurements.teethCount === null
        ? {}
        : { teethCount: exam.measurements.teethCount }),
    }),
  });
}

function confirmedChildFacts(
  snapshot: LocalRealTextAlphaChildProfile | undefined,
  now: Date,
): Readonly<Record<string, string | number | boolean>> {
  if (snapshot === undefined || snapshot.status !== 'confirmed') return Object.freeze({});
  const ageMonths = utcCalendarAgeMonths(snapshot.profile.birthDate, now);
  const observationAgeMonths = utcCalendarAgeMonths(
    snapshot.profile.birthDate,
    new Date(`${snapshot.profile.observedAt}T00:00:00.000Z`),
  );
  if (ageMonths === undefined || observationAgeMonths === undefined) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    nickname: snapshot.profile.nickname,
    ageMonths,
    observationDate: snapshot.profile.observedAt,
    observationAgeMonths,
    interests: snapshot.profile.interests.join('、'),
    routineNotes: snapshot.profile.routineNotes,
  });
}

function utcCalendarAgeMonths(birthDate: string, now: Date): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  const nowMillis = now.getTime();
  if (match === null || !Number.isFinite(nowMillis)) return undefined;

  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  const birthMillis = Date.UTC(birthYear, birthMonth - 1, birthDay);
  const parsedBirthDate = new Date(birthMillis);
  if (
    parsedBirthDate.getUTCFullYear() !== birthYear ||
    parsedBirthDate.getUTCMonth() !== birthMonth - 1 ||
    parsedBirthDate.getUTCDate() !== birthDay ||
    birthMillis > nowMillis
  ) {
    return undefined;
  }

  const months = (now.getUTCFullYear() - birthYear) * 12 + (now.getUTCMonth() - (birthMonth - 1));
  return months - (now.getUTCDate() < birthDay ? 1 : 0);
}

function defaultNow(): Date {
  return new Date();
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
function assertStorableRequest(
  requestId: string,
  request: string,
  asq3ReportContext?: Readonly<{
    reportId: string;
    version: number;
    usedForGeneration: boolean;
  }>,
  healthExamContext?: Readonly<{
    examId: string;
    version: number;
    usedForGeneration: boolean;
  }>,
): void {
  const requestBytes = Buffer.from(request, 'utf8');
  const envelopeBytes = Buffer.from(
    JSON.stringify(
      healthExamContext !== undefined
        ? [
            3,
            requestId,
            request,
            asq3ReportContext === undefined
              ? null
              : [
                  asq3ReportContext.reportId,
                  asq3ReportContext.version,
                  asq3ReportContext.usedForGeneration,
                ],
            [
              healthExamContext.examId,
              healthExamContext.version,
              healthExamContext.usedForGeneration,
            ],
          ]
        : asq3ReportContext === undefined
          ? [1, requestId, request]
          : [
              2,
              requestId,
              request,
              asq3ReportContext.reportId,
              asq3ReportContext.version,
              asq3ReportContext.usedForGeneration,
            ],
    ),
    'utf8',
  );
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

function renderReplyWithKnowledgeTrace(
  reply: string,
  decisionSource: 'local_safety' | 'local_policy' | 'provider' | 'provider_fallback',
  trace: AgentKnowledgeRetrievalTrace | undefined,
): string {
  if (
    trace === undefined ||
    decisionSource === 'local_safety' ||
    decisionSource === 'local_policy'
  ) {
    return reply;
  }
  if (trace.status === 'unavailable') {
    return `${reply}\n\n知识库：本次检索不可用，回答未使用知识库资料。`;
  }
  if (trace.status === 'no_match') {
    return `${reply}\n\n知识库：本次未检索到匹配的公共资料。`;
  }
  if (decisionSource !== 'provider') {
    return `${reply}\n\n知识库：已检索到资料，但本次生成失败，回退回答未采用这些资料。`;
  }
  const references = uniqueKnowledgeReferences(trace)
    .map(
      (source) =>
        `- ${safeKnowledgeReferenceName(source.documentName)}（匹配度 ${Math.round(source.similarity * 100)}%）`,
    )
    .join('\n');
  return references.length === 0 ? reply : `${reply}\n\n参考知识库：\n${references}`;
}

function uniqueKnowledgeReferences(
  trace: Extract<AgentKnowledgeRetrievalTrace, Readonly<{ status: 'retrieved' }>>,
): readonly (typeof trace.sources)[number][] {
  const retained = new Map<string, (typeof trace.sources)[number]>();
  for (const source of trace.sources) {
    const key = `${source.documentId}\0${source.documentName}`;
    const current = retained.get(key);
    if (current === undefined || source.similarity > current.similarity) retained.set(key, source);
  }
  return Object.freeze([...retained.values()].slice(0, 4));
}

function safeKnowledgeReferenceName(value: string): string {
  const normalized = Array.from(value.replace(/\s+/gu, ' '))
    .filter((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint !== undefined && codePoint > 31 && codePoint !== 127;
    })
    .join('')
    .trim();
  const bounded = Array.from(normalized).slice(0, 180).join('');
  return bounded.length === 0 ? '未命名资料' : bounded;
}

function fail(): never {
  throw new LocalRealTextAlphaConfigurationError();
}
