import {
  orchestrateAssist,
  classifyBoundChildResourceContextRequest,
  classifyChildResourceContextRequest,
  classifyGrowthJournalContextRequest,
  isTopicFreeContextualFollowUp,
  renderAgentDecision,
  shouldLoadHealthExamContext,
  type AgentContext,
  type AgentKnowledgeRetrievalTrace,
  type ChildResourceContextRequest,
  type GrowthJournalContextRequest,
  type ProviderFallbackFailureCode,
} from '@parenting-assistant/agent';
import { AssistRequestSchema, type OpaqueId } from '@parenting-assistant/contracts';
import {
  LOCAL_PILOT_CHILD_GROWTH_JOURNAL_ASSISTANT_LIMIT_MAX,
  LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  LOCAL_PILOT_TURN_REPLY_MAX_BYTES,
  LocalPilotTurnAuthorityError,
  LocalPilotConversationBindingError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  type FindExactLocalPilotTurnInput,
  type DeleteLocalPilotConversationInput,
  type GetActiveExactLocalPilotChildGrowthJournalInput,
  type GetLocalPilotConversationInput,
  type ListLocalPilotConversationContextTurnsInput,
  type ListLocalPilotConversationTurnsInput,
  type ListLocalPilotConversationsInput,
  type ListRecentLocalPilotTurnsInput,
  type PgLocalPilotTurnRepository,
  type LocalPilotAsq3Report,
  type LocalPilotChildGrowthJournal,
  type LocalPilotChildGrowthJournalAssistantContext,
  type LocalPilotChildProfile,
  type LocalPilotConversation,
  type LocalPilotConversationProviderId,
  type LocalPilotHealthExam,
  type LocalPilotBookAssistantContext,
  type LocalPilotToyAssistantContext,
  type ReadLocalPilotBookAssistantContextInput,
  type ReadLocalPilotChildGrowthJournalAssistantContextInput,
  type ReadLocalPilotToyAssistantContextInput,
  type LocalPilotTurn,
  type LocalPilotTurnChildResourceContext,
  type LocalPilotTurnChildResourceIntent,
  type LocalPilotTurnChildResourceSelectionOrigin,
  type LocalPilotTurnChildResourceTarget,
  type LocalPilotTurnFeedbackState,
  type LocalPilotTurnGrowthJournalContext,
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
const LOCAL_REAL_TEXT_ALPHA_ELABORATION_LINEAGE_LIMIT = 8 as const;
export const LOCAL_REAL_TEXT_ALPHA_OVERSIZED_REPLY =
  '本次回答超出本地保存上限，已停止保存原始回答。请缩小问题范围后重试。' as const;

/**
 * The deliberately small persistence surface needed by the first product-first
 * alpha. Provider work happens in this application service, never inside a
 * PostgreSQL transaction.
 */
export interface LocalRealTextAlphaTurnStore {
  withConversationExecution?: PgLocalPilotTurnRepository['withConversationExecution'];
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

/** Single-transaction, active-only toy projection for explicit conversation reads. */
export interface LocalRealTextAlphaToyContextStore {
  readAssistantContext(
    input: ReadLocalPilotToyAssistantContextInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyAssistantContext>;
}

/** Single-transaction, active-only book projection for explicit conversation reads. */
export interface LocalRealTextAlphaBookContextStore {
  readAssistantContext(
    input: ReadLocalPilotBookAssistantContextInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookAssistantContext>;
}

/** Active-only, bounded projection used for explicit growth-journal questions. */
export interface LocalRealTextAlphaGrowthJournalStore {
  readAssistantContext(
    input: ReadLocalPilotChildGrowthJournalAssistantContextInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournalAssistantContext>;
  getActiveExact(
    input: GetActiveExactLocalPilotChildGrowthJournalInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal | undefined>;
}

export type LocalRealTextAlphaConversationOptions = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  childProfiles: LocalRealTextAlphaChildProfileStore;
  asq3Reports: LocalRealTextAlphaAsq3ReportStore;
  healthExams?: LocalRealTextAlphaHealthExamStore;
  /** Optional together for compatibility; reviewed Web composition binds both. */
  toys?: LocalRealTextAlphaToyContextStore;
  books?: LocalRealTextAlphaBookContextStore;
  /** Optional for compatibility; reviewed Web composition always binds the native repository. */
  growthJournals?: LocalRealTextAlphaGrowthJournalStore;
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

export type LocalRealTextAlphaTurnHooks = Readonly<{
  /** Digest of the origin-bound Passkey session, for the final transaction only. */
  webSessionDigest?: string;
  assertActive: () => Promise<void>;
  onAdmitted?: (mode: 'final_only' | 'preview_allowed' | 'replay') => Promise<void>;
  onPreview?: (conclusion: string, signal: AbortSignal) => Promise<void>;
}>;

export type StoreLocalRealTextAlphaContinuationInput = StoreLocalPilotTurnInput &
  Readonly<{
    conversationId: string;
    childResourceTarget?: LocalRealTextAlphaChildResourceTarget;
  }>;

export type LocalRealTextAlphaChildResourceTarget = LocalPilotTurnChildResourceTarget;

export type LocalRealTextAlphaChildResourceSelection =
  | Readonly<{ mode: 'none' }>
  | Readonly<{ mode: 'untargeted' }>
  | Readonly<{
      mode: 'exact';
      target: LocalRealTextAlphaChildResourceTarget;
    }>;

export type StoreLocalRealTextAlphaFirstInput = StoreLocalPilotTurnInput &
  Readonly<{
    asq3Report?: LocalRealTextAlphaAsq3ReportBinding;
    childResourceTarget?: LocalRealTextAlphaChildResourceTarget;
  }>;

export type LocalRealTextAlphaConversationDetail = Readonly<{
  conversation: LocalPilotConversation;
  turns: readonly LocalPilotTurn[];
}>;

type ConversationState = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  childProfiles: LocalRealTextAlphaChildProfileStore;
  asq3Reports: LocalRealTextAlphaAsq3ReportStore;
  healthExams?: LocalRealTextAlphaHealthExamStore;
  toys?: LocalRealTextAlphaToyContextStore;
  books?: LocalRealTextAlphaBookContextStore;
  growthJournals?: LocalRealTextAlphaGrowthJournalStore;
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

type ElaborationAnchor = Readonly<{
  /** The physical previous turn owns the exact evidence coordinates to re-read. */
  provenanceTurn: LocalPilotTurn;
  /** The first non-elaboration provider turn owns the subject to explain. */
  topicTurn: LocalPilotTurn;
}>;

type WorkspaceStoreTarget =
  | Readonly<
      {
        kind: 'new';
        conversationId: string;
        asq3Report?: LocalRealTextAlphaAsq3ReportBinding;
        childResourceTarget?: LocalRealTextAlphaChildResourceTarget;
      } & LocalRealTextAlphaBoundGenerationProvider
    >
  | Readonly<
      {
        kind: 'existing';
        conversation: LocalPilotConversation;
        asq3Report?: LocalRealTextAlphaAsq3ReportBinding;
        childResourceTarget?: LocalRealTextAlphaChildResourceTarget;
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

export class LocalRealTextAlphaChildResourceTargetBindingError extends Error {
  readonly code = 'LOCAL_REAL_TEXT_ALPHA_CHILD_RESOURCE_TARGET_CONFLICT';

  constructor() {
    super('Bound child resource target is unavailable or has changed');
    this.name = 'LocalRealTextAlphaChildResourceTargetBindingError';
  }
}

/**
 * Authenticated private-turn orchestration for the first non-health alpha.
 *
 * The isolated-turn and workspace APIs use the same member-scoped request IDs.
 * Serialize their writes before contacting a provider, then reuse any committed turn.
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
    return executeWorkspaceOperation(
      state,
      normalized.principal,
      normalized.requestId,
      normalized.requestId,
      undefined,
      signal,
      (executionSignal) => this.#storeIsolatedTurn(state, normalized, executionSignal),
    );
  }

  async #storeIsolatedTurn(
    state: ConversationState,
    normalized: StoreLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalRealTextAlphaTurn> {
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
    hooks?: LocalRealTextAlphaTurnHooks,
  ): Promise<StoredLocalRealTextAlphaTurn> {
    const normalized = normalizeInput(input);
    const bound = normalizeBoundProvider(boundProvider);
    const asq3Report = normalizeOptionalAsq3ReportBinding(input);
    const childResourceTarget = normalizeOptionalChildResourceTarget(input);
    const state = activeState(this);
    const target = Object.freeze({
      kind: 'new' as const,
      conversationId: normalized.requestId,
      ...bound,
      ...(asq3Report === undefined ? {} : { asq3Report }),
      ...(childResourceTarget === undefined ? {} : { childResourceTarget }),
    });
    return await executeWorkspaceOperation(
      state,
      normalized.principal,
      normalized.requestId,
      normalized.requestId,
      hooks,
      signal,
      (executionSignal) => storeWorkspaceTurn(state, normalized, target, executionSignal, hooks),
    );
  }

  /** Continues only the exact immutable provider configuration stored on the conversation. */
  async storeContinuation(
    input: StoreLocalRealTextAlphaContinuationInput,
    boundProvider: LocalRealTextAlphaBoundGenerationProvider,
    signal?: AbortSignal,
    hooks?: LocalRealTextAlphaTurnHooks,
  ): Promise<StoredLocalRealTextAlphaTurn> {
    const normalized = normalizeInput(input);
    if (Object.prototype.hasOwnProperty.call(input, 'asq3Report')) {
      throw new LocalRealTextAlphaAsq3ReportBindingError();
    }
    const conversationId = validConversationId(input.conversationId);
    const childResourceTarget = normalizeOptionalChildResourceTarget(input);
    const bound = normalizeBoundProvider(boundProvider);
    const state = activeState(this);
    return await executeWorkspaceOperation(
      state,
      normalized.principal,
      conversationId,
      normalized.requestId,
      hooks,
      signal,
      async (signal) => {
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
            ...(childResourceTarget === undefined ? {} : { childResourceTarget }),
          }),
          signal,
          hooks,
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
    hooks?: LocalRealTextAlphaTurnHooks,
  ): Promise<boolean> {
    const conversationId = validConversationId(input.conversationId);
    const state = activeState(this);
    return await executeWorkspaceOperation(
      state,
      input.principal,
      conversationId,
      undefined,
      hooks,
      signal,
      async (signal) => {
        await hooks?.assertActive();
        signal?.throwIfAborted();
        return await workspaceTurnStore(state.turns).deleteConversation(input, signal);
      },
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

  static isBoundToChildResourceStores(
    value: unknown,
    toys: LocalRealTextAlphaToyContextStore,
    books: LocalRealTextAlphaBookContextStore,
  ): boolean {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.toys === toys &&
      CONVERSATION_STATES.get(value)?.books === books
    );
  }

  static isBoundToGrowthJournals(
    value: unknown,
    growthJournals: LocalRealTextAlphaGrowthJournalStore,
  ): boolean {
    return (
      LocalRealTextAlphaConversation.isRuntimeInstance(value) &&
      CONVERSATION_STATES.get(value)?.growthJournals === growthJournals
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
  hooks?: LocalRealTextAlphaTurnHooks,
): Promise<StoredLocalRealTextAlphaTurn> {
  const store = workspaceTurnStore(state.turns);
  const conversationId =
    target.kind === 'new' ? target.conversationId : target.conversation.conversationId;
  const unboundFirstTurn = target.kind === 'new' && target.asq3Report === undefined;
  const generalMethod =
    unboundFirstTurn &&
    target.childResourceTarget === undefined &&
    isGeneralParentingMethod(normalized.request);
  const submittedGrowthJournalRequest = classifyGrowthJournalContextRequest(normalized.request);
  const submittedChildResourceSelectionMode = classifyLocalRealTextAlphaChildResourceSelection(
    normalized.request,
    target.childResourceTarget,
  );
  const submittedChildResourceTarget =
    submittedChildResourceSelectionMode.mode === 'exact'
      ? submittedChildResourceSelectionMode.target
      : undefined;
  const topicFreeContextualFollowUp =
    target.kind === 'existing' &&
    isLocalRealTextAlphaTopicFreeContextualFollowUp(normalized.request);
  const inheritsPriorTurnContext =
    topicFreeContextualFollowUp && submittedChildResourceSelectionMode.mode !== 'exact';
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
      !sameAsq3ReportBinding(existing, target.asq3Report) ||
      !matchesLocalRealTextAlphaChildResourceReplay(
        existing,
        normalized.request,
        target.childResourceTarget,
        unboundFirstTurn,
      )
    ) {
      throw new LocalPilotTurnReplayConflictError();
    }
    await hooks?.assertActive();
    signal?.throwIfAborted();
    await hooks?.onAdmitted?.('replay');
    return storedWorkspaceResult(Object.freeze({ ...existing, replayed: true }));
  }

  if (
    submittedChildResourceTarget !== undefined &&
    (state.toys === undefined || state.books === undefined)
  ) {
    throw new LocalPilotTurnPersistenceError();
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

  const elaborationAnchor = inheritsPriorTurnContext
    ? await resolveElaborationAnchor(
        store,
        normalized.principal,
        conversationId,
        target.binding.providerId,
        target.binding.model,
        signal,
      )
    : undefined;
  signal?.throwIfAborted();
  const shouldLoadElaborationContext = !inheritsPriorTurnContext || elaborationAnchor !== undefined;

  const inheritedChildResourceContext = eligibleElaborationChildResourceContext(elaborationAnchor);
  const inheritedGrowthJournalContext = eligibleElaborationGrowthJournalContext(elaborationAnchor);
  const childResourceSelectionMode =
    inheritedChildResourceContext === undefined
      ? submittedChildResourceSelectionMode
      : inheritedChildResourceContext.target === null
        ? Object.freeze({ mode: 'untargeted' as const })
        : Object.freeze({
            mode: 'exact' as const,
            target: inheritedChildResourceContext.target,
          });
  const childResourceTarget =
    childResourceSelectionMode.mode === 'exact' ? childResourceSelectionMode.target : undefined;

  // A conversation keeps its exact report coordinate for historical display, but every turn that
  // can generate from that binding must prove it is still the current confirmed version. Never
  // follow a successor implicitly or continue generation from a corrected predecessor. A
  // deterministic local "topic unavailable" response does not read or disclose the bound report.
  const confirmedAsq3Report = shouldLoadElaborationContext
    ? await resolveConfirmedAsq3Report(state, normalized.principal, target.asq3Report, true, signal)
    : undefined;
  signal?.throwIfAborted();

  const confirmedChildProfile =
    shouldLoadElaborationContext && !generalMethod
      ? await state.childProfiles.getConfirmed(normalized.principal, signal)
      : undefined;
  signal?.throwIfAborted();

  const latestConfirmedHealthExam = shouldLoadElaborationContext
    ? await resolveLatestConfirmedHealthExam(
        state,
        normalized.principal,
        normalized.request,
        elaborationAnchor,
        signal,
      )
    : undefined;
  signal?.throwIfAborted();

  const growthJournalSelection =
    inheritedGrowthJournalContext === undefined
      ? await resolveGrowthJournalSelection(
          state,
          normalized.principal,
          submittedGrowthJournalRequest,
          signal,
        )
      : await resolveElaborationGrowthJournalSelection(
          state,
          normalized.principal,
          requiredElaborationAnchor(elaborationAnchor).topicTurn.request,
          inheritedGrowthJournalContext,
          signal,
        );
  signal?.throwIfAborted();

  const childResourceSelection =
    generalMethod || childResourceSelectionMode.mode === 'none'
      ? undefined
      : inheritedChildResourceContext === undefined
        ? await resolveChildResourceSelection(
            state,
            normalized.principal,
            normalized.request,
            childResourceTarget,
            signal,
          )
        : await resolveElaborationChildResourceSelection(
            state,
            normalized.principal,
            requiredElaborationAnchor(elaborationAnchor).topicTurn.request,
            inheritedChildResourceContext,
            signal,
          );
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
    childResourceSelection === undefined
      ? undefined
      : childResourcePersistenceContext(childResourceSelection, false),
    growthJournalSelection === undefined
      ? undefined
      : growthJournalPersistenceContext(growthJournalSelection, false),
  );

  const recent =
    target.kind === 'existing' && !topicFreeContextualFollowUp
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
        (turn.childResourceContext === undefined || turn.childResourceContext === null) &&
        (turn.growthJournalContext === undefined || turn.growthJournalContext === null) &&
        (turn.healthExamContext === undefined || turn.healthExamContext === null) &&
        turn.providerMetadata?.provider === target.binding.providerId &&
        turn.providerMetadata.model === target.binding.model,
    )
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .slice(-LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT);

  const agentContext: AgentContext = Object.freeze({
    confirmedChildFacts: confirmedChildFacts(
      confirmedChildProfile,
      state.now(),
      growthJournalSelection === undefined,
    ),
    recentSharedEvents: Object.freeze([]),
    memberPrivatePreferences: Object.freeze({}),
    allowedSourceIds: Object.freeze([]),
    ...(confirmedAsq3Report === undefined
      ? {}
      : { selectedAsq3Report: selectedAsq3ReportForAgent(confirmedAsq3Report) }),
    ...(latestConfirmedHealthExam === undefined
      ? {}
      : { latestConfirmedHealthExam: healthExamForAgent(latestConfirmedHealthExam) }),
    ...(childResourceSelection === undefined
      ? {}
      : { childResourceContext: childResourceSelection.agentContext }),
    ...(growthJournalSelection === undefined
      ? {}
      : { growthJournalContext: growthJournalSelection.agentContext }),
    ...(elaborationAnchor === undefined
      ? {}
      : {
          elaborationTopic: Object.freeze({ request: elaborationAnchor.topicTurn.request }),
        }),
    ...(inheritsPriorTurnContext && elaborationAnchor === undefined
      ? { elaborationSourceUnavailable: 'topic' as const }
      : inheritedGrowthJournalContext !== undefined &&
          growthJournalSelection?.status === 'unavailable'
        ? { elaborationSourceUnavailable: 'growth_journal' as const }
        : elaborationHealthExamSourceUnavailable(elaborationAnchor, latestConfirmedHealthExam)
          ? { elaborationSourceUnavailable: 'health_exam' as const }
          : {}),
    recentMemberTurns: Object.freeze(
      (topicFreeContextualFollowUp ? [] : recentProviderTurns).map((turn) =>
        Object.freeze({ request: turn.request, reply: turn.reply }),
      ),
    ),
  });

  // Local policy answers never need an upstream call. Admit those after the successful
  // local decision; for provider paths admit only after the same input safety checks.
  let admitted = false;
  const admit = async (mode?: 'final_only' | 'preview_allowed') => {
    await hooks?.assertActive();
    signal?.throwIfAborted();
    if (mode && !admitted) {
      await hooks?.onAdmitted?.(mode);
      signal?.throwIfAborted();
      admitted = true;
    }
  };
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
      context: agentContext,
    },
    {
      generationProvider: target.generationProvider,
      generalMethodFirstTurn: generalMethod,
      ...(generalMethod && hooks?.onPreview && { onPreview: hooks.onPreview }),
      ...(hooks === undefined ? {} : { beforeProvider: admit }),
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
    result.generationContextUsage?.confirmedChildFacts === true
      ? { childProfileVersionUsed: confirmedChildProfile.version }
      : {}),
    ...(target.asq3Report === undefined
      ? {}
      : {
          asq3ReportContext: {
            reportId: target.asq3Report.reportId,
            version: target.asq3Report.version,
            usedForGeneration: result.generationContextUsage?.selectedAsq3Report === true,
          },
        }),
    ...(latestConfirmedHealthExam === undefined
      ? {}
      : {
          healthExamContext: {
            examId: latestConfirmedHealthExam.examId,
            version: latestConfirmedHealthExam.version,
            usedForGeneration: result.generationContextUsage?.latestConfirmedHealthExam === true,
          },
        }),
    ...(childResourceSelection === undefined
      ? {}
      : {
          childResourceContext: childResourcePersistenceContext(
            childResourceSelection,
            result.generationContextUsage?.childResourceContext === true,
          ),
        }),
    ...(growthJournalSelection === undefined
      ? {}
      : {
          growthJournalContext: growthJournalPersistenceContext(
            growthJournalSelection,
            result.generationContextUsage?.growthJournalContext === true,
          ),
        }),
    ...(result.decisionSource === 'provider' && result.providerMetadata !== undefined
      ? { providerMetadata: result.providerMetadata }
      : {}),
    ...(result.decisionSource === 'provider_fallback' && result.providerFailureCode !== undefined
      ? { providerFailureCode: result.providerFailureCode }
      : {}),
  } as const;
  if (hooks) {
    if (admitted) await hooks.assertActive();
    else await admit('final_only');
    signal?.throwIfAborted();
  }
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

type ResolvedGrowthJournalSelection = Readonly<{
  status: LocalPilotTurnGrowthJournalContext['status'];
  agentContext: NonNullable<AgentContext['growthJournalContext']>;
  sources: LocalPilotTurnGrowthJournalContext['sources'];
}>;

type ResolvedChildResourceSelection = Readonly<{
  intent: LocalPilotTurnChildResourceIntent;
  status: LocalPilotTurnChildResourceContext['status'];
  selectionOrigin: LocalPilotTurnChildResourceSelectionOrigin;
  target: LocalPilotTurnChildResourceTarget | null;
  agentContext: NonNullable<AgentContext['childResourceContext']>;
  sources: LocalPilotTurnChildResourceContext['sources'];
}>;

type ChildResourceCandidate =
  | Readonly<{
      kind: 'toy';
      id: string;
      version: number;
      label: string;
      updatedAt: string;
      toyType: string | null;
      events: LocalPilotToyAssistantContext['events'];
      potentialAbilityLinks: LocalPilotToyAssistantContext['potentialAbilityLinks'];
      challenges: LocalPilotToyAssistantContext['challenges'];
    }>
  | Readonly<{
      kind: 'book';
      id: string;
      version: number;
      label: string;
      updatedAt: string;
      authors: readonly string[];
      events: LocalPilotBookAssistantContext['events'];
      goals: LocalPilotBookAssistantContext['goals'];
    }>;

async function resolveGrowthJournalSelection(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  query: GrowthJournalContextRequest | undefined,
  signal?: AbortSignal,
): Promise<ResolvedGrowthJournalSelection | undefined> {
  if (query === undefined) return undefined;
  // Compatibility-only compositions may omit the port. Reviewed Web
  // composition proves the native repository binding before serving traffic.
  if (state.growthJournals === undefined) return undefined;
  try {
    const context = await state.growthJournals.readAssistantContext(
      {
        principal,
        filter: query.filter,
        limit: Math.min(query.limit, LOCAL_PILOT_CHILD_GROWTH_JOURNAL_ASSISTANT_LIMIT_MAX),
      },
      signal,
    );
    signal?.throwIfAborted();
    if (context.filter !== query.filter) return unavailableGrowthJournalSelection(query.filter);
    return growthJournalSelectionFromEntries(query.filter, query.limit, context.journals);
  } catch {
    signal?.throwIfAborted();
    return unavailableGrowthJournalSelection(query.filter);
  }
}

async function resolveElaborationGrowthJournalSelection(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  topicRequest: string,
  previous: LocalPilotTurnGrowthJournalContext,
  signal?: AbortSignal,
): Promise<ResolvedGrowthJournalSelection> {
  const query = classifyGrowthJournalContextRequest(topicRequest);
  if (
    query === undefined ||
    previous.status !== 'retrieved' ||
    !previous.usedForGeneration ||
    previous.sources.length === 0 ||
    state.growthJournals === undefined
  ) {
    return unavailableGrowthJournalSelection(query?.filter ?? 'all');
  }
  try {
    const exact = await Promise.all(
      previous.sources.map((source) =>
        state.growthJournals!.getActiveExact(
          {
            principal,
            journalId: source.journalId,
            version: source.version,
          },
          signal,
        ),
      ),
    );
    signal?.throwIfAborted();
    if (
      exact.some((journal, index) => {
        const source = previous.sources[index];
        return (
          journal === undefined ||
          journal.status !== 'active' ||
          source === undefined ||
          journal.journal.observedAt !== source.observedOn ||
          journal.journal.interests.length !== source.interestsCount ||
          journal.journal.routineNotes.trim().length > 0 !== source.hasRoutineNotes
        );
      })
    ) {
      return unavailableGrowthJournalSelection(query.filter);
    }
    return growthJournalSelectionFromEntries(
      query.filter,
      query.limit,
      exact.map((journal, index) => {
        const source = previous.sources[index]!;
        const active = journal!;
        return Object.freeze({
          journalId: source.journalId,
          version: source.version,
          observedOn: active.journal.observedAt,
          interests: active.journal.interests,
          routineNotes: active.journal.routineNotes,
        });
      }),
    );
  } catch {
    signal?.throwIfAborted();
    return unavailableGrowthJournalSelection(query.filter);
  }
}

function growthJournalSelectionFromEntries(
  filter: GrowthJournalContextRequest['filter'],
  limit: GrowthJournalContextRequest['limit'],
  entries: LocalPilotChildGrowthJournalAssistantContext['journals'],
): ResolvedGrowthJournalSelection {
  const bounded = entries.slice(
    0,
    Math.min(limit, LOCAL_PILOT_CHILD_GROWTH_JOURNAL_ASSISTANT_LIMIT_MAX),
  );
  if (bounded.length === 0) {
    return Object.freeze({
      status: 'no_match' as const,
      agentContext: Object.freeze({ status: 'no_match' as const, filter }),
      sources: Object.freeze([]),
    });
  }
  return Object.freeze({
    status: 'retrieved' as const,
    agentContext: Object.freeze({
      status: 'retrieved' as const,
      filter,
      journals: Object.freeze(
        bounded.map((entry) =>
          Object.freeze({
            observedAt: entry.observedOn,
            interests: Object.freeze([...entry.interests]),
            routineNotes: entry.routineNotes,
          }),
        ),
      ),
    }),
    sources: Object.freeze(
      bounded.map((entry) =>
        Object.freeze({
          journalId: entry.journalId,
          version: entry.version,
          observedOn: entry.observedOn,
          interestsCount: entry.interests.length,
          hasRoutineNotes: entry.routineNotes.trim().length > 0,
        }),
      ),
    ),
  });
}

function unavailableGrowthJournalSelection(
  filter: GrowthJournalContextRequest['filter'],
): ResolvedGrowthJournalSelection {
  return Object.freeze({
    status: 'unavailable' as const,
    agentContext: Object.freeze({ status: 'unavailable' as const, filter }),
    sources: Object.freeze([]),
  });
}

async function resolveChildResourceSelection(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  request: string,
  target: LocalRealTextAlphaChildResourceTarget | undefined,
  signal?: AbortSignal,
): Promise<ResolvedChildResourceSelection | undefined> {
  const query =
    target === undefined
      ? classifyChildResourceContextRequest(request)
      : classifyBoundChildResourceContextRequest(request, target.kind);
  if (query === undefined || state.toys === undefined || state.books === undefined) {
    return undefined;
  }
  const terms =
    target !== undefined || query.selector === 'recent' || query.selector === 'inventory'
      ? Object.freeze([])
      : boundedChildResourceTerms(request);
  try {
    const [toyContext, bookContext] = await Promise.all([
      query.scope === 'toy' || query.scope === 'both'
        ? state.toys.readAssistantContext(
            {
              principal,
              selector: toySelector(query),
              terms,
              ...(target?.kind === 'toy'
                ? { target: { resourceId: target.resourceId, version: target.version } }
                : {}),
            },
            signal,
          )
        : Promise.resolve(undefined),
      query.scope === 'book' || query.scope === 'both'
        ? state.books.readAssistantContext(
            {
              principal,
              selector: bookSelector(query),
              terms,
              ...(target?.kind === 'book'
                ? { target: { resourceId: target.resourceId, version: target.version } }
                : {}),
            },
            signal,
          )
        : Promise.resolve(undefined),
    ]);
    signal?.throwIfAborted();
    return withChildResourceSelectionOrigin(
      selectedChildResources(query.intent, toyContext, bookContext, target),
      target === undefined ? 'text_selection' : 'explicit_target',
    );
  } catch (error) {
    signal?.throwIfAborted();
    if (target !== undefined) {
      if (isChildResourceTargetConflict(error)) {
        throw new LocalRealTextAlphaChildResourceTargetBindingError();
      }
      throw error;
    }
    return Object.freeze({
      intent: query.intent,
      status: 'unavailable' as const,
      selectionOrigin: 'text_selection' as const,
      target: null,
      agentContext: Object.freeze({ status: 'unavailable' as const }),
      sources: Object.freeze([]),
    });
  }
}

async function resolveElaborationChildResourceSelection(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  topicRequest: string,
  previous: LocalPilotTurnChildResourceContext,
  signal?: AbortSignal,
): Promise<ResolvedChildResourceSelection> {
  const target = previous.target ?? undefined;
  const query =
    target === undefined
      ? classifyChildResourceContextRequest(topicRequest)
      : classifyBoundChildResourceContextRequest(topicRequest, target.kind);
  if (query === undefined || query.intent !== previous.intent) {
    return unavailableChildResourceSelection(previous.intent);
  }
  try {
    const current = await resolveChildResourceSelection(
      state,
      principal,
      topicRequest,
      target,
      signal,
    );
    signal?.throwIfAborted();
    return current !== undefined && sameChildResourceProvenance(previous, current)
      ? inheritedChildResourceSelection(current)
      : unavailableChildResourceSelection(previous.intent);
  } catch {
    signal?.throwIfAborted();
    return unavailableChildResourceSelection(previous.intent);
  }
}

function inheritedChildResourceSelection(
  selection: ResolvedChildResourceSelection,
): ResolvedChildResourceSelection {
  if (selection.agentContext.status !== 'retrieved') {
    return Object.freeze({ ...selection, selectionOrigin: 'inherited_context' as const });
  }
  return Object.freeze({
    ...selection,
    selectionOrigin: 'inherited_context' as const,
    agentContext: Object.freeze({
      status: 'retrieved' as const,
      ...(selection.target === null ? {} : { selection: 'inherited_target' as const }),
      resources: selection.agentContext.resources,
    }),
  });
}

function unavailableChildResourceSelection(
  intent: LocalPilotTurnChildResourceIntent,
): ResolvedChildResourceSelection {
  return Object.freeze({
    intent,
    status: 'unavailable' as const,
    selectionOrigin: 'inherited_context' as const,
    target: null,
    agentContext: Object.freeze({ status: 'unavailable' as const }),
    sources: Object.freeze([]),
  });
}

function withChildResourceSelectionOrigin(
  selection: Omit<ResolvedChildResourceSelection, 'selectionOrigin'>,
  selectionOrigin: LocalPilotTurnChildResourceSelectionOrigin,
): ResolvedChildResourceSelection {
  return Object.freeze({ ...selection, selectionOrigin });
}

function sameChildResourceProvenance(
  previous: LocalPilotTurnChildResourceContext,
  current: ResolvedChildResourceSelection,
): boolean {
  if (
    previous.status !== 'retrieved' ||
    current.status !== 'retrieved' ||
    previous.intent !== current.intent ||
    !sameChildResourceTarget(previous.target, current.target) ||
    previous.sources.length !== current.sources.length
  ) {
    return false;
  }
  return previous.sources.every((source, sourceIndex) => {
    const candidate = current.sources[sourceIndex];
    return (
      candidate !== undefined &&
      source.kind === candidate.kind &&
      source.resourceId === candidate.resourceId &&
      source.version === candidate.version &&
      source.label === candidate.label &&
      source.events.length === candidate.events.length &&
      source.events.every((event, eventIndex) => {
        const candidateEvent = candidate.events[eventIndex];
        return (
          candidateEvent !== undefined &&
          event.eventId === candidateEvent.eventId &&
          event.version === candidateEvent.version &&
          event.occurredOn === candidateEvent.occurredOn
        );
      })
    );
  });
}

function sameChildResourceTarget(
  previous: LocalPilotTurnChildResourceTarget | null,
  current: LocalPilotTurnChildResourceTarget | null,
): boolean {
  if (previous === null || current === null) return previous === current;
  return (
    previous.kind === current.kind &&
    previous.resourceId === current.resourceId &&
    previous.version === current.version
  );
}

function boundedChildResourceTerms(request: string): readonly string[] {
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const character of request.normalize('NFKC').trim()) {
    const bytes = Buffer.byteLength(character, 'utf8');
    if (currentBytes + bytes > 160) {
      if (current.length > 0 && !chunks.includes(current)) chunks.push(current);
      current = '';
      currentBytes = 0;
      if (chunks.length === 8) break;
    }
    current += character;
    currentBytes += bytes;
  }
  if (chunks.length < 8 && current.length > 0 && !chunks.includes(current)) chunks.push(current);
  return Object.freeze(chunks);
}

function toySelector(query: ChildResourceContextRequest): 'specific' | 'recent' | 'inventory' {
  if (query.selector === 'recent' || query.selector === 'inventory') return query.selector;
  return 'specific';
}

function bookSelector(
  query: ChildResourceContextRequest,
): 'specific' | 'recent' | 'comprehension' | 'inventory' {
  return query.selector;
}

function selectedChildResources(
  intent: LocalPilotTurnChildResourceIntent,
  toyContext: LocalPilotToyAssistantContext | undefined,
  bookContext: LocalPilotBookAssistantContext | undefined,
  target: LocalRealTextAlphaChildResourceTarget | undefined,
): Omit<ResolvedChildResourceSelection, 'selectionOrigin'> {
  const candidates: ChildResourceCandidate[] = [
    ...(toyContext?.resources ?? []).map((resource) =>
      Object.freeze({
        kind: 'toy' as const,
        id: resource.toyId,
        version: resource.version,
        label: resource.name,
        updatedAt: resource.updatedAt,
        toyType: resource.toyType,
        potentialAbilityLinks: Object.freeze(
          (toyContext?.potentialAbilityLinks ?? []).filter((link) => link.toyId === resource.toyId),
        ),
        challenges: Object.freeze(
          (toyContext?.challenges ?? []).filter((challenge) => challenge.toyId === resource.toyId),
        ),
        events: Object.freeze(
          (toyContext?.events ?? []).filter((event) => event.toyId === resource.toyId),
        ),
      }),
    ),
    ...(bookContext?.resources ?? []).map((resource) =>
      Object.freeze({
        kind: 'book' as const,
        id: resource.bookId,
        version: resource.version,
        label: resource.title,
        updatedAt: resource.updatedAt,
        authors: Object.freeze(resource.authors.slice(0, 3)),
        goals: Object.freeze(
          (bookContext?.goals ?? []).filter((goal) => goal.bookId === resource.bookId),
        ),
        events: Object.freeze(
          (bookContext?.events ?? []).filter((event) => event.bookId === resource.bookId),
        ),
      }),
    ),
  ];
  if (
    target !== undefined &&
    (candidates.length !== 1 ||
      candidates[0]?.kind !== target.kind ||
      candidates[0].id !== target.resourceId ||
      candidates[0].version !== target.version)
  ) {
    throw new LocalRealTextAlphaChildResourceTargetBindingError();
  }
  candidates.sort(compareChildResourceCandidates);
  const selected = candidates.slice(0, 5);
  if (selected.length === 0) {
    return Object.freeze({
      intent,
      status: 'no_match' as const,
      target: null,
      agentContext: Object.freeze({ status: 'no_match' as const }),
      sources: Object.freeze([]),
    });
  }

  const selectedEvents = selected
    .flatMap((resource) =>
      resource.events.map((event) =>
        Object.freeze({
          key: `${resource.kind}:${event.eventId}`,
          eventId: event.eventId,
          occurredOn: event.occurredOn,
          updatedAt: event.updatedAt,
        }),
      ),
    )
    .sort(compareChildResourceEvents)
    .slice(0, 5);
  const selectedEventKeys = new Set(selectedEvents.map(({ key }) => key));
  const resources = selected.map((resource) => {
    if (resource.kind === 'toy') {
      const events = resource.events.filter((event) =>
        selectedEventKeys.has(`${resource.kind}:${event.eventId}`),
      );
      const challengeTitles = new Map(
        resource.challenges.map((challenge) => [challenge.challengeId, challenge.title]),
      );
      return Object.freeze({
        kind: 'toy' as const,
        name: resource.label,
        ...(resource.toyType === null ? {} : { toyType: resource.toyType }),
        updatedAt: resource.updatedAt,
        ...(target === undefined
          ? {}
          : {
              potentialAbilities: Object.freeze(
                resource.potentialAbilityLinks.map((ability) =>
                  Object.freeze({
                    dimension: ability.dimension,
                    summary: ability.summary,
                    evidenceLevel: ability.evidenceLevel,
                  }),
                ),
              ),
              challenges: Object.freeze(
                resource.challenges.map((challenge) =>
                  Object.freeze({
                    title: challenge.title,
                    localRef: challenge.challengeId,
                    ...(challenge.successCriteria === null
                      ? {}
                      : { successCriteria: challenge.successCriteria }),
                  }),
                ),
              ),
            }),
        events: Object.freeze(
          events.map((event) => {
            const challengeTitle =
              target === undefined || event.challengeId === null
                ? undefined
                : challengeTitles.get(event.challengeId);
            return Object.freeze({
              occurredOn: event.occurredOn,
              playMode: event.playMode,
              observationStage: event.observationStage,
              ...(challengeTitle === undefined ? {} : { challengeTitle }),
              ...(target === undefined || event.challengeId === null
                ? {}
                : { challengeRef: event.challengeId }),
              ...(event.notes === null ? {} : { notes: event.notes }),
            });
          }),
        ),
      });
    }
    const events = resource.events.filter((event) =>
      selectedEventKeys.has(`${resource.kind}:${event.eventId}`),
    );
    const goalTitles = new Map(resource.goals.map((goal) => [goal.goalId, goal.title]));
    return Object.freeze({
      kind: 'book' as const,
      title: resource.label,
      authors: resource.authors,
      updatedAt: resource.updatedAt,
      ...(target === undefined
        ? {}
        : {
            goals: Object.freeze(
              resource.goals.map((goal) =>
                Object.freeze({
                  type: goal.type,
                  title: goal.title,
                  localRef: goal.goalId,
                  ...(goal.successCriteria === null
                    ? {}
                    : { successCriteria: goal.successCriteria }),
                }),
              ),
            ),
          }),
      events: Object.freeze(
        events.map((event) => {
          const goalTitle =
            target === undefined || event.goalId === null
              ? undefined
              : goalTitles.get(event.goalId);
          return Object.freeze({
            occurredOn: event.occurredOn,
            readingMode: event.readingMode,
            observationStage: event.observationStage,
            comprehensionSignals: event.comprehensionSignals,
            ...(goalTitle === undefined ? {} : { goalTitle }),
            ...(target === undefined || event.goalId === null ? {} : { goalRef: event.goalId }),
            ...(event.notes === null ? {} : { notes: event.notes }),
          });
        }),
      ),
    });
  });
  const sources = selected.map((resource) =>
    Object.freeze({
      kind: resource.kind,
      resourceId: resource.id,
      version: resource.version,
      label: resource.label,
      events: Object.freeze(
        resource.events
          .filter((event) => selectedEventKeys.has(`${resource.kind}:${event.eventId}`))
          .map((event) =>
            Object.freeze({
              eventId: event.eventId,
              version: event.version,
              occurredOn: event.occurredOn,
            }),
          ),
      ),
    }),
  );
  return Object.freeze({
    intent,
    status: 'retrieved' as const,
    target: target ?? null,
    agentContext: Object.freeze({
      status: 'retrieved' as const,
      ...(target === undefined ? {} : { selection: 'explicit_target' as const }),
      resources: Object.freeze(resources),
    }),
    sources: Object.freeze(sources),
  });
}

function compareChildResourceCandidates(
  left: ChildResourceCandidate,
  right: ChildResourceCandidate,
): number {
  const leftActivity = left.events[0]?.occurredOn ?? left.updatedAt;
  const rightActivity = right.events[0]?.occurredOn ?? right.updatedAt;
  return (
    compareDescendingText(leftActivity, rightActivity) ||
    compareDescendingText(left.updatedAt, right.updatedAt) ||
    left.kind.localeCompare(right.kind) ||
    left.id.localeCompare(right.id)
  );
}

function compareChildResourceEvents(
  left: Readonly<{
    eventId: string;
    occurredOn: string;
    updatedAt: string;
  }>,
  right: Readonly<{
    eventId: string;
    occurredOn: string;
    updatedAt: string;
  }>,
): number {
  return (
    compareDescendingText(left.occurredOn, right.occurredOn) ||
    compareDescendingText(left.updatedAt, right.updatedAt) ||
    compareDescendingText(left.eventId, right.eventId)
  );
}

function compareDescendingText(left: string, right: string): number {
  return left === right ? 0 : left > right ? -1 : 1;
}

function childResourcePersistenceContext(
  selection: ResolvedChildResourceSelection,
  usedForGeneration: boolean,
): LocalPilotTurnChildResourceContext {
  return Object.freeze({
    intent: selection.intent,
    status: selection.status,
    usedForGeneration: selection.status === 'retrieved' && usedForGeneration,
    selectionOrigin: selection.selectionOrigin,
    target: selection.target,
    sources: selection.sources,
  });
}

function growthJournalPersistenceContext(
  selection: ResolvedGrowthJournalSelection,
  usedForGeneration: boolean,
): LocalPilotTurnGrowthJournalContext {
  return Object.freeze({
    status: selection.status,
    usedForGeneration: selection.status === 'retrieved' && usedForGeneration,
    sources: selection.sources,
  });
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
    keys.length > 12 ||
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
        key !== 'toys' &&
        key !== 'books' &&
        key !== 'growthJournals' &&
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
  const toys = options.toys;
  const books = options.books;
  const growthJournals = options.growthJournals;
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
    (toys === undefined) !== (books === undefined) ||
    (toys !== undefined && typeof toys.readAssistantContext !== 'function') ||
    (books !== undefined && typeof books.readAssistantContext !== 'function') ||
    (growthJournals !== undefined &&
      (typeof growthJournals.readAssistantContext !== 'function' ||
        typeof growthJournals.getActiveExact !== 'function')) ||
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
    ...(toys === undefined ? {} : { toys }),
    ...(books === undefined ? {} : { books }),
    ...(growthJournals === undefined ? {} : { growthJournals }),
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

async function resolveElaborationAnchor(
  store: WorkspaceTurnStore,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  providerId: LocalPilotConversationProviderId,
  model: string,
  signal?: AbortSignal,
): Promise<ElaborationAnchor | undefined> {
  const turns = await store.listConversationTurns({ principal, conversationId, limit: 1 }, signal);
  signal?.throwIfAborted();
  const previous = turns[0];
  if (!isEligibleElaborationLineageTurn(previous, principal, conversationId, providerId, model)) {
    return undefined;
  }
  if (isExplicitChildResourceTopicRoot(previous)) {
    return Object.freeze({ provenanceTurn: previous, topicTurn: previous });
  }
  if (!isLocalRealTextAlphaTopicFreeContextualFollowUp(previous.request)) {
    return Object.freeze({ provenanceTurn: previous, topicTurn: previous });
  }

  const lineage = await store.listConversationTurns(
    {
      principal,
      conversationId,
      limit: LOCAL_REAL_TEXT_ALPHA_ELABORATION_LINEAGE_LIMIT,
    },
    signal,
  );
  signal?.throwIfAborted();
  if (lineage.at(-1)?.requestId !== previous.requestId) return undefined;

  let newerTurn = previous;
  for (let index = lineage.length - 1; index >= 0; index -= 1) {
    const candidate = lineage[index];
    if (
      !isEligibleElaborationLineageTurn(candidate, principal, conversationId, providerId, model)
    ) {
      return undefined;
    }
    if (
      candidate.requestId !== newerTurn.requestId &&
      childResourceLineageChanged(newerTurn, candidate)
    ) {
      // An exact resource chosen on a topic-free phrase establishes a new
      // subject. Later no-target follow-ups may inherit it, but must never
      // cross back into an older resource topic.
      return Object.freeze({ provenanceTurn: previous, topicTurn: newerTurn });
    }
    if (isExplicitChildResourceTopicRoot(candidate)) {
      return Object.freeze({ provenanceTurn: previous, topicTurn: candidate });
    }
    if (!isLocalRealTextAlphaTopicFreeContextualFollowUp(candidate.request)) {
      return Object.freeze({ provenanceTurn: previous, topicTurn: candidate });
    }
    newerTurn = candidate;
  }

  // The root is older than the bounded window (or never existed). Do not guess.
  return undefined;
}

function isExplicitChildResourceTopicRoot(turn: LocalPilotTurn): boolean {
  return turn.childResourceContext?.selectionOrigin === 'explicit_target';
}

function childResourceLineageChanged(newer: LocalPilotTurn, older: LocalPilotTurn): boolean {
  const newerContext =
    newer.childResourceContext?.status === 'retrieved' &&
    newer.childResourceContext.usedForGeneration
      ? newer.childResourceContext
      : undefined;
  const olderContext =
    older.childResourceContext?.status === 'retrieved' &&
    older.childResourceContext.usedForGeneration
      ? older.childResourceContext
      : undefined;
  if (newerContext === undefined || olderContext === undefined) {
    return newerContext !== olderContext;
  }
  return !sameChildResourceTarget(newerContext.target, olderContext.target);
}

function isEligibleElaborationLineageTurn(
  turn: LocalPilotTurn | undefined,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  providerId: LocalPilotConversationProviderId,
  model: string,
): turn is LocalPilotTurn {
  return (
    turn !== undefined &&
    turn.conversationId === conversationId &&
    turn.householdId === principal.householdId &&
    turn.memberId === principal.memberId &&
    turn.replySource === 'provider' &&
    turn.providerMetadata?.provider === providerId &&
    turn.providerMetadata.model === model
  );
}

function eligibleElaborationChildResourceContext(
  anchor: ElaborationAnchor | undefined,
): LocalPilotTurnChildResourceContext | undefined {
  const context = anchor?.provenanceTurn.childResourceContext;
  return context !== undefined &&
    context !== null &&
    context.status === 'retrieved' &&
    context.usedForGeneration
    ? context
    : undefined;
}

function eligibleElaborationGrowthJournalContext(
  anchor: ElaborationAnchor | undefined,
): LocalPilotTurnGrowthJournalContext | undefined {
  const context = anchor?.provenanceTurn.growthJournalContext;
  return context !== undefined &&
    context !== null &&
    context.status === 'retrieved' &&
    context.usedForGeneration
    ? context
    : undefined;
}

function requiredElaborationAnchor(anchor: ElaborationAnchor | undefined): ElaborationAnchor {
  if (anchor === undefined) throw new LocalPilotTurnPersistenceError();
  return anchor;
}

async function resolveLatestConfirmedHealthExam(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  request: string,
  elaborationAnchor: ElaborationAnchor | undefined,
  signal?: AbortSignal,
): Promise<LocalRealTextAlphaHealthExam | undefined> {
  if (state.healthExams === undefined) return undefined;
  if (shouldResolveHealthExam(state, request)) {
    return await state.healthExams.getLatestConfirmed(principal, signal);
  }
  const previous = elaborationAnchor?.provenanceTurn.healthExamContext;
  const inheritedHealthTopic =
    elaborationAnchor !== undefined &&
    shouldResolveHealthExam(state, elaborationAnchor.topicTurn.request);
  if (
    ((previous === undefined || previous === null) && !inheritedHealthTopic) ||
    (previous !== undefined && previous !== null && !previous.usedForGeneration)
  ) {
    return undefined;
  }
  const latest = await state.healthExams.getLatestConfirmed(principal, signal);
  signal?.throwIfAborted();
  if (previous === undefined || previous === null) return latest;
  return latest?.status === 'confirmed' &&
    latest.examId === previous.examId &&
    latest.version === previous.version
    ? latest
    : undefined;
}

function elaborationHealthExamSourceUnavailable(
  anchor: ElaborationAnchor | undefined,
  current: LocalRealTextAlphaHealthExam | undefined,
): boolean {
  const previous = anchor?.provenanceTurn.healthExamContext;
  return (
    previous !== undefined &&
    previous !== null &&
    previous.usedForGeneration &&
    current === undefined
  );
}

function executeWorkspaceOperation<T>(
  state: ConversationState,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  requestId: string | undefined,
  hooks: LocalRealTextAlphaTurnHooks | undefined,
  signal: AbortSignal | undefined,
  operation: (signal?: AbortSignal) => Promise<T>,
): Promise<T> {
  if (state.turns.withConversationExecution) {
    return state.turns.withConversationExecution(
      {
        principal,
        conversationId,
        ...(requestId === undefined ? {} : { requestId }),
        ...(hooks?.webSessionDigest === undefined
          ? {}
          : { webSessionDigest: hooks.webSessionDigest }),
      },
      operation,
      signal,
    );
  }
  // In-memory workspace ports retain their local queue. Production uses PostgreSQL.
  return serializeConversationOperation(state, principal, conversationId, signal, () =>
    operation(signal),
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

function normalizeOptionalChildResourceTarget(
  input: StoreLocalRealTextAlphaFirstInput | StoreLocalRealTextAlphaContinuationInput,
): LocalRealTextAlphaChildResourceTarget | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(input, 'childResourceTarget');
  if (descriptor === undefined) return undefined;
  if (!Object.hasOwn(descriptor, 'value') || descriptor.value === undefined) {
    throw new LocalRealTextAlphaChildResourceTargetBindingError();
  }
  const value: unknown = descriptor.value;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalRealTextAlphaChildResourceTargetBindingError();
  }
  const keys = Reflect.ownKeys(value);
  const kindDescriptor = Object.getOwnPropertyDescriptor(value, 'kind');
  const resourceIdDescriptor = Object.getOwnPropertyDescriptor(value, 'resourceId');
  const versionDescriptor = Object.getOwnPropertyDescriptor(value, 'version');
  const kind: unknown = kindDescriptor?.value;
  const resourceId: unknown = resourceIdDescriptor?.value;
  const version: unknown = versionDescriptor?.value;
  if (
    keys.length !== 3 ||
    keys.some((key) => key !== 'kind' && key !== 'resourceId' && key !== 'version') ||
    kindDescriptor === undefined ||
    resourceIdDescriptor === undefined ||
    versionDescriptor === undefined ||
    !Object.hasOwn(kindDescriptor, 'value') ||
    !Object.hasOwn(resourceIdDescriptor, 'value') ||
    !Object.hasOwn(versionDescriptor, 'value') ||
    (kind !== 'toy' && kind !== 'book') ||
    typeof resourceId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      resourceId,
    ) ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    version > 2_147_483_647
  ) {
    throw new LocalRealTextAlphaChildResourceTargetBindingError();
  }
  return Object.freeze({ kind, resourceId, version });
}

/**
 * Returns the target only when this turn is an eligible read-only resource
 * analysis. Safety, mutation, purchase, and unrelated requests ignore a stale
 * UI selection consistently in both API replay admission and orchestration.
 */
export function effectiveLocalRealTextAlphaChildResourceTarget(
  request: string,
  target: LocalRealTextAlphaChildResourceTarget | undefined,
): LocalRealTextAlphaChildResourceTarget | undefined {
  const selection = classifyLocalRealTextAlphaChildResourceSelection(request, target);
  return selection.mode === 'exact' ? selection.target : undefined;
}

/**
 * Identifies a strict, topic-free request to elaborate on the immediately
 * preceding turn. API replay admission uses this same boundary so a UI target
 * which orchestration intentionally ignores cannot create a false conflict.
 */
export function isLocalRealTextAlphaTopicFreeContextualFollowUp(request: string): boolean {
  return isTopicFreeContextualFollowUp(request);
}

/** Shared tri-state used before replay so ignored and untargeted reads cannot alias. */
export function classifyLocalRealTextAlphaChildResourceSelection(
  request: string,
  submittedTarget: LocalRealTextAlphaChildResourceTarget | undefined,
): LocalRealTextAlphaChildResourceSelection {
  if (submittedTarget !== undefined) {
    return classifyBoundChildResourceContextRequest(request, submittedTarget.kind) === undefined
      ? Object.freeze({ mode: 'none' as const })
      : Object.freeze({ mode: 'exact' as const, target: submittedTarget });
  }
  return classifyChildResourceContextRequest(request) === undefined
    ? Object.freeze({ mode: 'none' as const })
    : Object.freeze({ mode: 'untargeted' as const });
}

// Match the entire question. A nickname, title, request for sources, health detail or other
// qualifier keeps the original personalized path. This list describes method questions only.
function isGeneralParentingMethod(request: string): boolean {
  const text = request
    .normalize('NFKC')
    .trim()
    .replace(/^(?:请问|请教一下)\s*/u, '')
    .replace(/[?。!]+$/u, '')
    .trim();
  return [
    /^(?:如何|怎样|怎么)让(?:亲子共读|亲子阅读|亲子游戏)(?:变得)?(?:更有趣|更好玩|更有互动性)$/u,
    /^(?:如何|怎样|怎么)(?:开展|开始|进行|组织)(?:亲子共读|亲子阅读|亲子游戏)$/u,
    /^(?:亲子共读|亲子阅读|亲子游戏)(?:应该)?(?:怎么做|怎么玩|如何开展|有哪些(?:方法|技巧)|有什么(?:方法|技巧))$/u,
  ].some((pattern) => pattern.test(text));
}

/** Both HTTP and the locked recheck must admit new generic turns and their pre-F5 versions. */
export function matchesLocalRealTextAlphaChildResourceReplay(
  existing: LocalPilotTurn,
  request: string,
  submittedTarget: LocalRealTextAlphaChildResourceTarget | undefined,
  unboundFirstTurn: boolean,
): boolean {
  if (submittedTarget === undefined) {
    if (
      unboundFirstTurn &&
      existing.childResourceContext == null &&
      isGeneralParentingMethod(request)
    )
      return true;
    if (
      isLocalRealTextAlphaTopicFreeContextualFollowUp(request) &&
      (existing.childResourceContext?.selectionOrigin === 'inherited_context' ||
        existing.childResourceContext?.selectionOrigin === undefined)
    )
      return true;
  }
  return sameChildResourceSelection(
    existing,
    classifyLocalRealTextAlphaChildResourceSelection(request, submittedTarget),
  );
}

function sameChildResourceSelection(
  existing: LocalPilotTurn,
  requested: LocalRealTextAlphaChildResourceSelection,
): boolean {
  const storedContext = existing.childResourceContext;
  if (requested.mode === 'none') return storedContext === null || storedContext === undefined;
  if (storedContext === null || storedContext === undefined) return false;
  if (requested.mode === 'untargeted') return storedContext.target === null;
  const stored = storedContext.target;
  return (
    stored?.kind === requested.target.kind &&
    stored.resourceId === requested.target.resourceId &&
    stored.version === requested.target.version
  );
}

function isChildResourceTargetConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code: unknown = (error as Readonly<{ code?: unknown }>).code;
  return (
    code === 'LOCAL_PILOT_TOY_NOT_FOUND' ||
    code === 'LOCAL_PILOT_TOY_VERSION_CONFLICT' ||
    code === 'LOCAL_PILOT_BOOK_NOT_FOUND' ||
    code === 'LOCAL_PILOT_BOOK_VERSION_CONFLICT'
  );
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
  requireCurrent: boolean,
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
    (requireCurrent && !report.isCurrent) ||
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
    !snapshot.isCurrent ||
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
  includeLegacyTimeline = true,
): Readonly<Record<string, string | number | boolean>> {
  if (snapshot === undefined || snapshot.status !== 'confirmed') return Object.freeze({});
  const ageMonths = utcCalendarAgeMonths(snapshot.profile.birthDate, now);
  if (ageMonths === undefined) {
    throw new LocalPilotTurnPersistenceError();
  }
  const baseFacts = Object.freeze({
    nickname: snapshot.profile.nickname,
    ageMonths,
  });
  if (!includeLegacyTimeline || !('observedAt' in snapshot.profile)) return baseFacts;
  const observationAgeMonths = utcCalendarAgeMonths(
    snapshot.profile.birthDate,
    new Date(`${snapshot.profile.observedAt}T00:00:00.000Z`),
  );
  if (observationAgeMonths === undefined) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    ...baseFacts,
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
  childResourceContext?: LocalPilotTurnChildResourceContext,
  growthJournalContext?: LocalPilotTurnGrowthJournalContext,
): void {
  const requestBytes = Buffer.from(request, 'utf8');
  const envelopeBytes = Buffer.from(
    JSON.stringify(
      growthJournalContext !== undefined
        ? [
            7,
            requestId,
            request,
            asq3ReportContext === undefined
              ? null
              : [
                  asq3ReportContext.reportId,
                  asq3ReportContext.version,
                  asq3ReportContext.usedForGeneration,
                ],
            healthExamContext === undefined
              ? null
              : [
                  healthExamContext.examId,
                  healthExamContext.version,
                  healthExamContext.usedForGeneration,
                ],
            childResourceContext === undefined
              ? null
              : [
                  childResourceContext.intent,
                  childResourceContext.status,
                  childResourceContext.usedForGeneration,
                  childResourceContext.target === null
                    ? null
                    : [
                        childResourceContext.target.kind,
                        childResourceContext.target.resourceId,
                        childResourceContext.target.version,
                      ],
                  childResourceContext.sources.map((source) => [
                    source.kind,
                    source.resourceId,
                    source.version,
                    source.label,
                    source.events.map((event) => [event.eventId, event.version, event.occurredOn]),
                  ]),
                  childResourceContext.selectionOrigin ?? null,
                ],
            [
              growthJournalContext.status,
              growthJournalContext.usedForGeneration,
              growthJournalContext.sources.map((source) => [
                source.journalId,
                source.version,
                source.observedOn,
                source.interestsCount,
                source.hasRoutineNotes,
              ]),
            ],
          ]
        : childResourceContext !== undefined
          ? [
              5,
              requestId,
              request,
              asq3ReportContext === undefined
                ? null
                : [
                    asq3ReportContext.reportId,
                    asq3ReportContext.version,
                    asq3ReportContext.usedForGeneration,
                  ],
              healthExamContext === undefined
                ? null
                : [
                    healthExamContext.examId,
                    healthExamContext.version,
                    healthExamContext.usedForGeneration,
                  ],
              [
                childResourceContext.intent,
                childResourceContext.status,
                childResourceContext.usedForGeneration,
                childResourceContext.target === null
                  ? null
                  : [
                      childResourceContext.target.kind,
                      childResourceContext.target.resourceId,
                      childResourceContext.target.version,
                    ],
                childResourceContext.sources.map((source) => [
                  source.kind,
                  source.resourceId,
                  source.version,
                  source.label,
                  source.events.map((event) => [event.eventId, event.version, event.occurredOn]),
                ]),
              ],
            ]
          : healthExamContext !== undefined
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
