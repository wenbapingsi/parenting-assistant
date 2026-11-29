import {
  LOCAL_PILOT_TURN_REPLY_MAX_BYTES,
  LocalPilotConversationBindingError,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  type FindExactLocalPilotTurnInput,
  type DeleteLocalPilotConversationInput,
  type GetLocalPilotConversationInput,
  type ListLocalPilotConversationTurnsInput,
  type ListLocalPilotConversationsInput,
  type ListRecentLocalPilotTurnsInput,
  type LocalPilotConversation,
  type LocalPilotBookAssistantContext,
  type LocalPilotChildGrowthJournal,
  type LocalPilotChildGrowthJournalAssistantContext,
  type LocalPilotToyAssistantContext,
  type LocalPilotTurn,
  type LocalPilotTurnFeedbackState,
  type LocalPilotTurnPrincipal,
  type SetLocalPilotTurnFeedbackInput,
  type StoreResolvedLocalPilotTurnInput,
  type StoredLocalPilotTurn,
} from '@parenting-assistant/db';
import {
  loadConfig,
  LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE,
  LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
  LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
} from '@parenting-assistant/config';
import {
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  ProviderOperationError,
  type GenerationProvider,
  type GenerationProviderDescriptor,
  type GenerationRequest,
  type GenerationResult,
  type KnowledgeRetrievalProvider,
  type KnowledgeRetrievalRequest,
  type OpenAIResponsesFetch,
} from '@parenting-assistant/providers';
import { describe, expect, it, vi } from 'vitest';

import { createOpenAIAlphaConversationFromConfig } from './openai-alpha-conversation.js';
import {
  LOCAL_REAL_TEXT_ALPHA_OVERSIZED_REPLY,
  LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT,
  LocalRealTextAlphaAsq3ReportBindingError,
  LocalRealTextAlphaChildResourceTargetBindingError,
  LocalRealTextAlphaConfigurationError,
  LocalRealTextAlphaConversation,
  type GetConfirmedExactLocalRealTextAlphaAsq3ReportInput,
  type LocalRealTextAlphaAsq3Report,
  type LocalRealTextAlphaAsq3ReportStore,
  type LocalRealTextAlphaChildProfile,
  type LocalRealTextAlphaChildProfileStore,
  type LocalRealTextAlphaBoundGenerationProvider,
  type LocalRealTextAlphaBookContextStore,
  type LocalRealTextAlphaHealthExam,
  type LocalRealTextAlphaHealthExamStore,
  type LocalRealTextAlphaGrowthJournalStore,
  type LocalRealTextAlphaToyContextStore,
  type LocalRealTextAlphaTurnStore,
} from './real-text-alpha-conversation.js';

const PRINCIPAL = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-111111111111',
  memberId: '018f2b6c-7a00-7000-8000-222222222222',
});
const REQUEST_ID = '018f2b6c-7a00-7000-8000-333333333333';
const SECOND_REQUEST_ID = '018f2b6c-7a01-7000-8000-333333333333';
const THIRD_REQUEST_ID = '018f2b6c-7a01-7000-8000-333333333334';
const FOURTH_REQUEST_ID = '018f2b6c-7a01-7000-8000-333333333335';
const CONFIGURATION_ID = '018f2b6c-7a00-8000-8000-555555555555';
const ASQ3_REPORT_ID = '018f2b6c-7a02-7000-8000-777777777777';
const BOOK_ID = '018f2b6c-7a04-7000-8000-999999999991';
const READING_EVENT_ID = '018f2b6c-7a04-7000-8000-999999999992';
const SECOND_READING_EVENT_ID = '018f2b6c-7a04-7000-8000-999999999993';
const BOOK_GOAL_ID = '018f2b6c-7a04-7000-8000-999999999994';
const TOY_ID = '018f2b6c-7a05-7000-8000-999999999991';
const TOY_CHALLENGE_ID = '018f2b6c-7a05-7000-8000-999999999992';
const TOY_EVENT_ID = '018f2b6c-7a05-7000-8000-999999999993';
const SECOND_TOY_EVENT_ID = '018f2b6c-7a05-7000-8000-999999999994';
const GROWTH_JOURNAL_ID = '018f2b6c-7a06-7000-8000-999999999991';
const SECOND_GROWTH_JOURNAL_ID = '018f2b6c-7a06-7000-8000-999999999992';

function safeDecision() {
  return {
    schemaVersion: '1' as const,
    intent: 'consultation' as const,
    riskLevel: 'non_health' as const,
    answer: {
      conclusion: '可以先安排十分钟共同搭积木。',
      explanation: '从短时、容易结束的活动开始，更容易观察孩子是否投入。',
      actions: ['让孩子先选一种积木'],
      observe: ['是否愿意轮流搭建'],
      escalation: null,
    },
  };
}

class ApprovedTestProvider implements GenerationProvider {
  readonly provider: string = 'alpha-approved-test';
  readonly approvedForSensitiveData = true;
  readonly descriptor: GenerationProviderDescriptor = Object.freeze({
    provider: this.provider,
    model: 'test-model',
    modelVersion: 'test-model-v1',
    region: 'local-test',
    retention: 'none',
    approvalPolicyId: 'test-family-sensitive-approval-v1',
  });
  readonly calls: GenerationRequest<unknown>[] = [];

  constructor(
    private readonly fail = false,
    private readonly decision: unknown = safeDecision(),
  ) {}

  async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
    this.calls.push(request);
    if (this.fail) throw new Error('private upstream detail must not escape');
    return {
      value: request.schema.parse(this.decision),
      metadata: {
        provider: this.provider,
        model: this.descriptor.model,
        version: this.descriptor.modelVersion,
        region: this.descriptor.region,
        retention: this.descriptor.retention,
        latencyMs: 1,
        correlationId: request.correlationId,
      },
    };
  }
}

class ApprovedWorkspaceProvider extends ApprovedTestProvider {
  override readonly provider = 'minimax';
  override readonly descriptor: GenerationProviderDescriptor = Object.freeze({
    provider: this.provider,
    model: 'MiniMax-M2.1',
    modelVersion: 'MiniMax-M2.1',
    region: 'cn-east-1',
    retention: 'none',
    approvalPolicyId: 'test-family-sensitive-approval-v1',
  });
}

class PreviewWorkspaceProvider extends ApprovedTestProvider {
  override readonly provider = 'qwen';
  readonly supportsConclusionPreview = true;
  override readonly descriptor = {
    provider: 'qwen',
    model: 'qwen-fixture',
    modelVersion: 'qwen-fixture',
    region: 'cn-beijing',
    retention: 'none',
    approvalPolicyId: 'test-family-sensitive-approval-v1',
  };
  readonly bound = {
    binding: {
      providerId: 'qwen' as const,
      configurationId: CONFIGURATION_ID,
      model: this.descriptor.model,
    },
    generationProvider: this,
  };

  constructor(
    private readonly candidate = safeDecision().answer.conclusion,
    decision: unknown = safeDecision(),
  ) {
    super(false, decision);
  }

  override async generateStructured<T>(
    request: GenerationRequest<T>,
  ): Promise<GenerationResult<T>> {
    await request.onConclusionCandidate?.(
      this.candidate,
      request.signal ?? new AbortController().signal,
    );
    return super.generateStructured(request);
  }
}

class UpstreamUnavailableWorkspaceProvider extends ApprovedWorkspaceProvider {
  override async generateStructured<T>(
    request: GenerationRequest<T>,
  ): Promise<GenerationResult<T>> {
    this.calls.push(request);
    throw new ProviderOperationError(
      'PROVIDER_UPSTREAM_UNAVAILABLE',
      'private upstream detail must not escape',
      true,
    );
  }
}

function boundWorkspaceProvider(
  provider = new ApprovedWorkspaceProvider(),
): LocalRealTextAlphaBoundGenerationProvider {
  return Object.freeze({
    binding: Object.freeze({
      providerId: 'minimax' as const,
      configurationId: CONFIGURATION_ID,
      model: provider.descriptor.model,
    }),
    generationProvider: provider,
  });
}

class MemoryAlphaTurns implements LocalRealTextAlphaTurnStore {
  active = true;
  readonly turns: StoredLocalPilotTurn[] = [];
  readonly conversations: LocalPilotConversation[] = [];
  conversationContextListCalls = 0;

  async hasActiveAuthority(principal: LocalPilotTurnPrincipal): Promise<boolean> {
    return this.active && samePrincipal(principal, PRINCIPAL);
  }

  async findExact(input: FindExactLocalPilotTurnInput): Promise<LocalPilotTurn | undefined> {
    return this.turns.find(
      (turn) =>
        turn.requestId === input.requestId &&
        turn.householdId === input.principal.householdId &&
        turn.memberId === input.principal.memberId,
    );
  }

  async listRecent(input: ListRecentLocalPilotTurnsInput): Promise<readonly LocalPilotTurn[]> {
    return this.turns
      .filter(
        (turn) =>
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId,
      )
      .slice(-input.limit)
      .reverse();
  }

  async getConversation(
    input: GetLocalPilotConversationInput,
  ): Promise<LocalPilotConversation | undefined> {
    return this.conversations.find(
      (conversation) =>
        conversation.conversationId === input.conversationId &&
        conversation.householdId === input.principal.householdId &&
        conversation.memberId === input.principal.memberId,
    );
  }

  async getConversationFirstTurn(
    input: GetLocalPilotConversationInput,
  ): Promise<LocalPilotTurn | undefined> {
    return this.turns
      .filter(
        (turn) =>
          turn.conversationId === input.conversationId &&
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId,
      )
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))[0];
  }

  async listConversations(
    input: ListLocalPilotConversationsInput,
  ): Promise<readonly LocalPilotConversation[]> {
    return this.conversations
      .filter(
        (conversation) =>
          conversation.householdId === input.principal.householdId &&
          conversation.memberId === input.principal.memberId,
      )
      .slice(-input.limit)
      .reverse();
  }

  async listConversationTurns(
    input: ListLocalPilotConversationTurnsInput,
  ): Promise<readonly LocalPilotTurn[]> {
    return this.turns
      .filter(
        (turn) =>
          turn.conversationId === input.conversationId &&
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId,
      )
      .slice(-input.limit);
  }

  async listConversationContextTurns(
    input: ListLocalPilotConversationTurnsInput,
  ): Promise<readonly LocalPilotTurn[]> {
    this.conversationContextListCalls += 1;
    const conversation = await this.getConversation(input);
    if (conversation === undefined || !conversation.contextEligible) return [];
    return this.turns
      .filter(
        (turn) =>
          turn.conversationId === input.conversationId &&
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId &&
          turn.replySource === 'provider' &&
          turn.providerMetadata?.provider === conversation.providerId &&
          turn.providerMetadata.model === conversation.model,
      )
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .slice(-input.limit);
  }

  async setTurnFeedback(
    input: SetLocalPilotTurnFeedbackInput,
  ): Promise<LocalPilotTurnFeedbackState> {
    const index = this.turns.findIndex(
      (turn) => turn.conversationId === input.conversationId && turn.requestId === input.requestId,
    );
    if (index < 0) throw new LocalPilotTurnPersistenceError();
    const current = this.turns[index]!;
    const updatedAt = input.feedback === null ? null : '2026-09-07T00:00:00.000Z';
    this.turns[index] = Object.freeze({
      ...current,
      feedback: input.feedback,
      feedbackReason: input.reason,
      feedbackAt: updatedAt,
    });
    return Object.freeze({
      conversationId: input.conversationId,
      requestId: input.requestId,
      feedback: input.feedback,
      reason: input.reason,
      updatedAt,
    });
  }

  async deleteConversation(input: DeleteLocalPilotConversationInput): Promise<boolean> {
    const index = this.conversations.findIndex(
      (conversation) =>
        conversation.conversationId === input.conversationId &&
        conversation.householdId === input.principal.householdId &&
        conversation.memberId === input.principal.memberId,
    );
    if (index < 0) return false;
    this.conversations.splice(index, 1);
    for (let turnIndex = this.turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
      if (this.turns[turnIndex]?.conversationId === input.conversationId) {
        this.turns.splice(turnIndex, 1);
      }
    }
    return true;
  }

  async storeResolved(input: StoreResolvedLocalPilotTurnInput): Promise<StoredLocalPilotTurn> {
    if (!this.active) throw new LocalPilotTurnAuthorityError();
    const existing = await this.findExact(input);
    if (existing !== undefined) {
      if (existing.request !== input.request) throw new LocalPilotTurnReplayConflictError();
      return Object.freeze({ ...existing, replayed: true });
    }
    const conversationId =
      'newConversation' in input
        ? input.newConversation.conversationId
        : 'conversationId' in input
          ? input.conversationId
          : input.requestId;
    if ('newConversation' in input) {
      const createdAt = new Date(1_700_000_000_000 + this.turns.length).toISOString();
      this.conversations.push(
        Object.freeze({
          conversationId,
          householdId: input.principal.householdId,
          memberId: input.principal.memberId,
          visibility: 'member_private' as const,
          providerId: input.newConversation.providerId,
          providerConfigurationId: input.newConversation.providerConfigurationId,
          model: input.newConversation.model,
          contextEligible: true,
          createdAt,
          turnCount: 0,
          lastActivityAt: createdAt,
          lastReplySource: null,
        }),
      );
    } else if (!('conversationId' in input)) {
      const createdAt = new Date(1_700_000_000_000 + this.turns.length).toISOString();
      this.conversations.push(
        Object.freeze({
          conversationId,
          householdId: input.principal.householdId,
          memberId: input.principal.memberId,
          visibility: 'member_private' as const,
          providerId: 'legacy' as const,
          providerConfigurationId: null,
          model: 'legacy',
          contextEligible: false,
          createdAt,
          turnCount: 0,
          lastActivityAt: createdAt,
          lastReplySource: null,
        }),
      );
    }
    const stored = Object.freeze({
      turnId: input.requestId,
      requestId: input.requestId,
      householdId: input.principal.householdId,
      memberId: input.principal.memberId,
      visibility: 'member_private' as const,
      conversationId,
      request: input.request,
      reply: input.reply,
      replySource: 'replySource' in input ? input.replySource : ('legacy' as const),
      childProfileVersionUsed: storedChildProfileVersionUsed(input),
      asq3ReportContext:
        'asq3ReportContext' in input && input.asq3ReportContext !== undefined
          ? Object.freeze({ ...input.asq3ReportContext })
          : null,
      healthExamContext:
        'healthExamContext' in input && input.healthExamContext !== undefined
          ? Object.freeze({ ...input.healthExamContext })
          : null,
      childResourceContext:
        'childResourceContext' in input && input.childResourceContext !== undefined
          ? Object.freeze({
              ...input.childResourceContext,
              sources: Object.freeze(input.childResourceContext.sources),
            })
          : null,
      growthJournalContext:
        'growthJournalContext' in input && input.growthJournalContext !== undefined
          ? Object.freeze({
              ...input.growthJournalContext,
              sources: Object.freeze(input.growthJournalContext.sources),
            })
          : null,
      ...('providerMetadata' in input && input.providerMetadata !== undefined
        ? { providerMetadata: input.providerMetadata }
        : {}),
      ...('providerFailureCode' in input && input.providerFailureCode !== undefined
        ? { providerFailureCode: input.providerFailureCode }
        : {}),
      feedback: null,
      feedbackReason: null,
      feedbackAt: null,
      createdAt: new Date(1_700_000_000_000 + this.turns.length).toISOString(),
      replayed: false,
    });
    this.turns.push(stored);
    const conversationIndex = this.conversations.findIndex(
      (conversation) => conversation.conversationId === conversationId,
    );
    if (conversationIndex >= 0) {
      const conversation = this.conversations[conversationIndex]!;
      this.conversations[conversationIndex] = Object.freeze({
        ...conversation,
        turnCount: conversation.turnCount + 1,
        lastActivityAt: stored.createdAt,
        lastReplySource: stored.replySource,
      });
    }
    return stored;
  }
}

class MemoryAlphaChildProfiles implements LocalRealTextAlphaChildProfileStore {
  readonly calls: LocalPilotTurnPrincipal[] = [];
  snapshot: LocalRealTextAlphaChildProfile | undefined;

  constructor(snapshot?: LocalRealTextAlphaChildProfile) {
    this.snapshot = snapshot;
  }

  async getConfirmed(
    principal: LocalPilotTurnPrincipal,
  ): Promise<LocalRealTextAlphaChildProfile | undefined> {
    this.calls.push(principal);
    return this.snapshot;
  }
}

class MemoryAlphaAsq3Reports implements LocalRealTextAlphaAsq3ReportStore {
  readonly calls: GetConfirmedExactLocalRealTextAlphaAsq3ReportInput[] = [];
  report: LocalRealTextAlphaAsq3Report | undefined;

  constructor(report?: LocalRealTextAlphaAsq3Report) {
    this.report = report;
  }

  async getConfirmedExact(
    input: GetConfirmedExactLocalRealTextAlphaAsq3ReportInput,
  ): Promise<LocalRealTextAlphaAsq3Report | undefined> {
    this.calls.push(input);
    if (
      !samePrincipal(input.principal, PRINCIPAL) ||
      this.report?.status !== 'confirmed' ||
      this.report.reportId !== input.reportId ||
      this.report.version !== input.version
    ) {
      return undefined;
    }
    return this.report;
  }
}

class MemoryAlphaHealthExams implements LocalRealTextAlphaHealthExamStore {
  readonly calls: LocalPilotTurnPrincipal[] = [];

  constructor(public snapshot?: LocalRealTextAlphaHealthExam) {}

  async getLatestConfirmed(
    principal: LocalPilotTurnPrincipal,
  ): Promise<LocalRealTextAlphaHealthExam | undefined> {
    this.calls.push(principal);
    return this.snapshot;
  }
}

class MemoryAlphaToys implements LocalRealTextAlphaToyContextStore {
  readonly calls: Parameters<LocalRealTextAlphaToyContextStore['readAssistantContext']>[0][] = [];

  constructor(
    public context: LocalPilotToyAssistantContext = Object.freeze({
      selector: 'recent' as const,
      resources: Object.freeze([]),
      events: Object.freeze([]),
      potentialAbilityLinks: Object.freeze([]),
      challenges: Object.freeze([]),
    }),
  ) {}

  async readAssistantContext(
    input: Parameters<LocalRealTextAlphaToyContextStore['readAssistantContext']>[0],
  ): Promise<LocalPilotToyAssistantContext> {
    this.calls.push(input);
    return this.context;
  }
}

class MemoryAlphaBooks implements LocalRealTextAlphaBookContextStore {
  readonly calls: Parameters<LocalRealTextAlphaBookContextStore['readAssistantContext']>[0][] = [];

  constructor(
    public context: LocalPilotBookAssistantContext = Object.freeze({
      selector: 'recent' as const,
      resources: Object.freeze([]),
      events: Object.freeze([]),
      goals: Object.freeze([]),
    }),
  ) {}

  async readAssistantContext(
    input: Parameters<LocalRealTextAlphaBookContextStore['readAssistantContext']>[0],
  ): Promise<LocalPilotBookAssistantContext> {
    this.calls.push(input);
    return this.context;
  }
}

class MemoryAlphaGrowthJournals implements LocalRealTextAlphaGrowthJournalStore {
  readonly readCalls: Parameters<
    LocalRealTextAlphaGrowthJournalStore['readAssistantContext']
  >[0][] = [];
  readonly exactCalls: Parameters<LocalRealTextAlphaGrowthJournalStore['getActiveExact']>[0][] = [];
  failRead = false;
  failExact = false;

  constructor(
    public context: LocalPilotChildGrowthJournalAssistantContext = Object.freeze({
      filter: 'all' as const,
      journals: Object.freeze([]),
    }),
    public exact: LocalPilotChildGrowthJournal[] = [],
  ) {}

  async readAssistantContext(
    input: Parameters<LocalRealTextAlphaGrowthJournalStore['readAssistantContext']>[0],
  ): Promise<LocalPilotChildGrowthJournalAssistantContext> {
    this.readCalls.push(input);
    if (this.failRead) throw new LocalPilotTurnPersistenceError();
    return Object.freeze({ ...this.context, filter: input.filter });
  }

  async getActiveExact(
    input: Parameters<LocalRealTextAlphaGrowthJournalStore['getActiveExact']>[0],
  ): Promise<LocalPilotChildGrowthJournal | undefined> {
    this.exactCalls.push(input);
    if (this.failExact) throw new LocalPilotTurnPersistenceError();
    return this.exact.find(
      (journal) =>
        journal.status === 'active' &&
        journal.journalId === input.journalId &&
        journal.version === input.version,
    );
  }
}

function storedChildProfileVersionUsed(input: StoreResolvedLocalPilotTurnInput): number | null {
  const candidate: unknown =
    'childProfileVersionUsed' in input ? input.childProfileVersionUsed : null;
  return typeof candidate === 'number' ? candidate : null;
}

const EMPTY_CHILD_PROFILES = new MemoryAlphaChildProfiles();
const EMPTY_ASQ3_REPORTS = new MemoryAlphaAsq3Reports();

function confirmedChildProfile(version: number, nickname = '豆豆'): LocalRealTextAlphaChildProfile {
  return Object.freeze({
    version,
    status: 'confirmed' as const,
    profile: Object.freeze({
      nickname,
      birthDate: '2024-03-15',
      observedAt: '2026-08-31',
      interests: Object.freeze(['积木', '绘本']),
      routineNotes: '通常在午饭后午睡。',
    }),
    updatedAt: `2026-09-${String(version).padStart(2, '0')}T01:00:00.000Z`,
    confirmedAt: `2026-09-${String(version).padStart(2, '0')}T02:00:00.000Z`,
  });
}

function activeGrowthJournal(
  journalId: string,
  version: number,
  observedAt: string,
  interests: readonly string[],
  routineNotes: string,
): LocalPilotChildGrowthJournal {
  return Object.freeze({
    journalId,
    version,
    status: 'active' as const,
    journal: Object.freeze({
      observedAt,
      interests: Object.freeze([...interests]),
      routineNotes,
    }),
    createdAt: `${observedAt}T08:00:00.000Z`,
    updatedAt: `${observedAt}T09:00:00.000Z`,
  });
}

function confirmedAsq3Report(version = 2): LocalRealTextAlphaAsq3Report {
  return Object.freeze({
    reportId: ASQ3_REPORT_ID,
    lineageRootId: ASQ3_REPORT_ID,
    revisionNumber: 1,
    isCurrent: true,
    changedFields: Object.freeze([]),
    sourceChanged: false,
    version,
    status: 'confirmed' as const,
    report: Object.freeze({
      questionnaireIntervalMonths: 24 as const,
      assessmentDate: '2026-08-31',
      domains: Object.freeze({
        communication: Object.freeze({ score: 45, result: 'on_schedule' as const }),
        grossMotor: Object.freeze({ score: 35, result: 'monitoring' as const }),
        fineMotor: Object.freeze({ score: 50, result: 'on_schedule' as const }),
        problemSolving: Object.freeze({ score: 30, result: 'below_cutoff' as const }),
        personalSocial: Object.freeze({ score: 40, result: 'monitoring' as const }),
      }),
      notes: '这条备注只应留在本地',
    }),
    source: Object.freeze({
      filename: 'private-asq3.pdf',
      mediaType: 'application/pdf' as const,
      byteSize: 1234,
    }),
    createdAt: '2026-09-01T01:00:00.000Z',
    updatedAt: '2026-09-01T02:00:00.000Z',
    confirmedAt: '2026-09-01T02:00:00.000Z',
  });
}

function confirmedHealthExam(): LocalRealTextAlphaHealthExam {
  const examId = '018f2b6c-7a03-7000-8000-888888888888';
  return Object.freeze({
    examId,
    lineageRootId: examId,
    revisionNumber: 1,
    isCurrent: true,
    changedFields: Object.freeze([]),
    sourceChanged: false,
    schemaId: 'child-health-exam/v1' as const,
    version: 3,
    status: 'confirmed' as const,
    exam: Object.freeze({
      examDate: '2026-09-10',
      ageMonths: 18,
      measurements: Object.freeze({
        heightCm: 86.5,
        weightKg: 12.4,
        headCircumferenceCm: 47.2,
        teethCount: 12,
      }),
      assessment: '这段体检结论不得发送给模型',
      followUpDate: '2026-12-10',
    }),
    source: Object.freeze({
      filename: 'private-health-exam.pdf',
      mediaType: 'application/pdf' as const,
      byteSize: 4_096,
    }),
    createdAt: '2026-09-10T01:00:00.000Z',
    updatedAt: '2026-09-10T02:00:00.000Z',
    confirmedAt: '2026-09-10T02:00:00.000Z',
  });
}

function bookAssistantContext(): LocalPilotBookAssistantContext {
  return Object.freeze({
    selector: 'comprehension' as const,
    resources: Object.freeze([
      Object.freeze({
        bookId: BOOK_ID,
        version: 2,
        title: '猜猜我有多爱你',
        authors: Object.freeze(['山姆·麦克布雷尼']),
        updatedAt: '2026-09-19T08:00:00.000Z',
      }),
    ]),
    events: Object.freeze([
      Object.freeze({
        eventId: READING_EVENT_ID,
        bookId: BOOK_ID,
        version: 3,
        occurredOn: '2026-09-18',
        goalId: null,
        readingMode: 'co_reading' as const,
        observationStage: 'completed_with_support' as const,
        comprehensionSignals: Object.freeze(['recall' as const, 'retell' as const]),
        notes: '能复述小兔子张开手臂的情节。',
        updatedAt: '2026-09-18T09:00:00.000Z',
      }),
    ]),
    goals: Object.freeze([]),
  });
}

function exactBookAssistantContext(): LocalPilotBookAssistantContext {
  return Object.freeze({
    selector: 'comprehension' as const,
    resources: Object.freeze([
      Object.freeze({
        bookId: BOOK_ID,
        version: 2,
        title: '猜猜我有多爱你',
        authors: Object.freeze(['山姆·麦克布雷尼']),
        updatedAt: '2026-09-19T08:00:00.000Z',
      }),
    ]),
    events: Object.freeze([
      Object.freeze({
        eventId: READING_EVENT_ID,
        bookId: BOOK_ID,
        version: 3,
        occurredOn: '2026-09-18',
        goalId: BOOK_GOAL_ID,
        readingMode: 'co_reading' as const,
        observationStage: 'completed_with_support' as const,
        comprehensionSignals: Object.freeze(['recall' as const, 'retell' as const]),
        notes: '能复述小兔子张开手臂的情节。',
        updatedAt: '2026-09-18T09:00:00.000Z',
      }),
      Object.freeze({
        eventId: SECOND_READING_EVENT_ID,
        bookId: BOOK_ID,
        version: 1,
        occurredOn: '2026-08-10',
        goalId: BOOK_GOAL_ID,
        readingMode: 'co_reading' as const,
        observationStage: 'exploring' as const,
        comprehensionSignals: Object.freeze(['recognition' as const]),
        notes: null,
        updatedAt: '2026-08-10T09:00:00.000Z',
      }),
    ]),
    goals: Object.freeze([
      Object.freeze({
        goalId: BOOK_GOAL_ID,
        bookId: BOOK_ID,
        version: 1,
        status: 'active' as const,
        type: 'comprehension' as const,
        title: '复述关键情节',
        successCriteria: '能按顺序说出两个主要情节',
        sortOrder: 1,
        updatedAt: '2026-08-01T09:00:00.000Z',
      }),
      Object.freeze({
        goalId: '018f2b6c-7a04-7000-8000-999999999995',
        bookId: BOOK_ID,
        version: 1,
        status: 'active' as const,
        type: 'reading' as const,
        title: '独立翻阅',
        successCriteria: null,
        sortOrder: 2,
        updatedAt: '2026-08-01T09:00:00.000Z',
      }),
    ]),
  });
}

function exactToyAssistantContext(): LocalPilotToyAssistantContext {
  return Object.freeze({
    selector: 'specific' as const,
    resources: Object.freeze([
      Object.freeze({
        toyId: TOY_ID,
        version: 4,
        name: '彩虹积木',
        toyType: '积木',
        updatedAt: '2026-09-20T08:00:00.000Z',
      }),
    ]),
    events: Object.freeze([
      Object.freeze({
        eventId: TOY_EVENT_ID,
        toyId: TOY_ID,
        version: 2,
        occurredOn: '2026-09-19',
        challengeId: TOY_CHALLENGE_ID,
        playMode: 'independent' as const,
        observationStage: 'completed_independently' as const,
        notes: '独立完成三层。',
        updatedAt: '2026-09-19T09:00:00.000Z',
      }),
      Object.freeze({
        eventId: SECOND_TOY_EVENT_ID,
        toyId: TOY_ID,
        version: 1,
        occurredOn: '2026-08-15',
        challengeId: TOY_CHALLENGE_ID,
        playMode: 'guided' as const,
        observationStage: 'exploring' as const,
        notes: null,
        updatedAt: '2026-08-15T09:00:00.000Z',
      }),
    ]),
    potentialAbilityLinks: Object.freeze([
      Object.freeze({
        abilityLinkId: '018f2b6c-7a05-7000-8000-999999999995',
        toyId: TOY_ID,
        version: 1,
        dimension: 'visual_spatial' as const,
        summary: '可能支持空间关系探索',
        sourceType: 'general_web' as const,
        derivation: 'source_statement' as const,
        evidenceLevel: 'general_web' as const,
        updatedAt: '2026-08-01T09:00:00.000Z',
      }),
    ]),
    challenges: Object.freeze([
      Object.freeze({
        challengeId: TOY_CHALLENGE_ID,
        toyId: TOY_ID,
        version: 1,
        status: 'active' as const,
        title: '独立搭三层',
        successCriteria: '不经成人扶正',
        sortOrder: 1,
        updatedAt: '2026-08-01T09:00:00.000Z',
      }),
      Object.freeze({
        challengeId: '018f2b6c-7a05-7000-8000-999999999996',
        toyId: TOY_ID,
        version: 1,
        status: 'active' as const,
        title: '按颜色分类',
        successCriteria: null,
        sortOrder: 2,
        updatedAt: '2026-08-01T09:00:00.000Z',
      }),
    ]),
  });
}

describe('product-first local real-text alpha core conversation', () => {
  it('accepts arbitrary non-health text and sends it as family-sensitive input', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '  今天下雨，怎么安排一个简单的亲子游戏？  ',
    });

    expect(result.request).toBe('今天下雨，怎么安排一个简单的亲子游戏？');
    expect(result.reply).toContain('搭积木');
    expect(result.replySource).toBe('legacy');
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.classification).toBe('family_sensitive');
    expect(provider.calls[0]?.userInput).toBe(result.request);
  });

  it('loads a bounded growth-journal projection, keeps legacy timeline fields out, and persists exact sources', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const first = activeGrowthJournal(
      GROWTH_JOURNAL_ID,
      2,
      '2026-08-15',
      ['拼图'],
      '晚上九点入睡。',
    );
    const second = activeGrowthJournal(
      SECOND_GROWTH_JOURNAL_ID,
      1,
      '2026-09-15',
      ['绘画'],
      '午睡约一小时。',
    );
    const growthJournals = new MemoryAlphaGrowthJournals(
      Object.freeze({
        filter: 'all' as const,
        journals: Object.freeze([
          Object.freeze({
            journalId: second.journalId,
            version: second.version,
            observedOn: second.journal.observedAt,
            interests: second.journal.interests,
            routineNotes: second.journal.routineNotes,
          }),
          Object.freeze({
            journalId: first.journalId,
            version: first.version,
            observedOn: first.journal.observedAt,
            interests: first.journal.interests,
            routineNotes: first.journal.routineNotes,
          }),
        ]),
      }),
      [first, second],
    );
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(3, '小蛮')),
      asq3Reports: EMPTY_ASQ3_REPORTS,
      growthJournals,
      generationProvider: provider,
      now: () => new Date('2026-10-15T00:00:00.000Z'),
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '小蛮最近的兴趣和作息有什么变化？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(growthJournals.readCalls).toEqual([{ principal: PRINCIPAL, filter: 'all', limit: 5 }]);
    expect(provider.calls[0]?.context['confirmedChildFacts']).toEqual({
      nickname: '小蛮',
      ageMonths: 31,
    });
    expect(provider.calls[0]?.context['growthJournalContext']).toEqual({
      status: 'retrieved',
      filter: 'all',
      journals: [
        {
          observedAt: '2026-09-15',
          interests: ['绘画'],
          routineNotes: '午睡约一小时。',
        },
        {
          observedAt: '2026-08-15',
          interests: ['拼图'],
          routineNotes: '晚上九点入睡。',
        },
      ],
    });
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(GROWTH_JOURNAL_ID);
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('version');
    expect(stored.growthJournalContext).toEqual({
      status: 'retrieved',
      usedForGeneration: true,
      sources: [
        {
          journalId: SECOND_GROWTH_JOURNAL_ID,
          version: 1,
          observedOn: '2026-09-15',
          interestsCount: 1,
          hasRoutineNotes: true,
        },
        {
          journalId: GROWTH_JOURNAL_ID,
          version: 2,
          observedOn: '2026-08-15',
          interestsCount: 1,
          hasRoutineNotes: true,
        },
      ],
    });
  });

  it.each([
    ['no_match', false, '当前没有找到包含兴趣偏好的有效成长日志'],
    ['unavailable', true, '当前成长日志暂时无法读取，不能据此判断没有记录'],
  ] as const)(
    'answers growth-journal %s locally without model or knowledge retrieval',
    async (expectedStatus, failRead, expectedReply) => {
      const turns = new MemoryAlphaTurns();
      const provider = new ApprovedWorkspaceProvider();
      const growthJournals = new MemoryAlphaGrowthJournals();
      growthJournals.failRead = failRead;
      let knowledgeCalls = 0;
      const knowledgeProvider: KnowledgeRetrievalProvider = Object.freeze({
        provider: 'anythingllm',
        approvedForSensitiveData: true,
        async retrieve(input: KnowledgeRetrievalRequest) {
          knowledgeCalls += 1;
          return Object.freeze({
            provider: 'anythingllm',
            scopeId: 'parenting-standards',
            total: 0,
            chunks: Object.freeze([]),
            latencyMs: 1,
            correlationId: input.correlationId,
          });
        },
      });
      const conversation = new LocalRealTextAlphaConversation({
        turns,
        childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(3, '小蛮')),
        asq3Reports: EMPTY_ASQ3_REPORTS,
        growthJournals,
        generationProvider: provider,
        knowledgeProvider,
      });

      const stored = await conversation.storeFirst(
        {
          principal: PRINCIPAL,
          requestId: REQUEST_ID,
          request: '小蛮最近喜欢什么？',
        },
        boundWorkspaceProvider(provider),
      );

      expect(provider.calls).toHaveLength(0);
      expect(knowledgeCalls).toBe(0);
      expect(stored.replySource).toBe('local_policy');
      expect(stored.reply).toContain(expectedReply);
      expect(stored.growthJournalContext).toEqual({
        status: expectedStatus,
        usedForGeneration: false,
        sources: [],
      });
    },
  );

  it('re-reads exact active growth-journal versions for a follow-up and fails closed on drift', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const journal = activeGrowthJournal(
      GROWTH_JOURNAL_ID,
      3,
      '2026-09-20',
      ['拼图'],
      '晚上九点入睡。',
    );
    const growthJournals = new MemoryAlphaGrowthJournals(
      Object.freeze({
        filter: 'all' as const,
        journals: Object.freeze([
          Object.freeze({
            journalId: journal.journalId,
            version: journal.version,
            observedOn: journal.journal.observedAt,
            interests: journal.journal.interests,
            routineNotes: journal.journal.routineNotes,
          }),
        ]),
      }),
      [journal],
    );
    let knowledgeCalls = 0;
    const knowledgeProvider: KnowledgeRetrievalProvider = Object.freeze({
      provider: 'anythingllm',
      approvedForSensitiveData: true,
      async retrieve(input: KnowledgeRetrievalRequest) {
        knowledgeCalls += 1;
        return Object.freeze({
          provider: 'anythingllm',
          scopeId: 'parenting-standards',
          total: 0,
          chunks: Object.freeze([]),
          latencyMs: 1,
          correlationId: input.correlationId,
        });
      },
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(3, '小蛮')),
      asq3Reports: EMPTY_ASQ3_REPORTS,
      growthJournals,
      generationProvider: provider,
      knowledgeProvider,
    });
    const bound = boundWorkspaceProvider(provider);

    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '小蛮最近的兴趣和作息怎么样？',
      },
      bound,
    );
    growthJournals.exact = [];
    const followUp = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '为什么呢？',
      },
      bound,
    );

    expect(growthJournals.exactCalls).toEqual([
      { principal: PRINCIPAL, journalId: GROWTH_JOURNAL_ID, version: 3 },
    ]);
    expect(provider.calls).toHaveLength(1);
    expect(knowledgeCalls).toBe(1);
    expect(followUp.replySource).toBe('local_policy');
    expect(followUp.reply).toContain('上一轮参考的成长日志已经更新、归档或删除');
    expect(followUp.growthJournalContext).toEqual({
      status: 'unavailable',
      usedForGeneration: false,
      sources: [],
    });
  });

  it('does not place a growth-journal-backed answer into ordinary provider history', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const journal = activeGrowthJournal(
      GROWTH_JOURNAL_ID,
      1,
      '2026-09-20',
      ['拼图'],
      '晚上九点入睡。',
    );
    const growthJournals = new MemoryAlphaGrowthJournals(
      Object.freeze({
        filter: 'interest' as const,
        journals: Object.freeze([
          Object.freeze({
            journalId: journal.journalId,
            version: journal.version,
            observedOn: journal.journal.observedAt,
            interests: journal.journal.interests,
            routineNotes: journal.journal.routineNotes,
          }),
        ]),
      }),
      [journal],
    );
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(3, '小蛮')),
      asq3Reports: EMPTY_ASQ3_REPORTS,
      growthJournals,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);

    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '小蛮最近喜欢什么？',
      },
      bound,
    );
    await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '今天怎么安排十分钟亲子活动？',
      },
      bound,
    );

    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context['recentMemberTurns']).toEqual([]);
    expect(provider.calls[1]?.context).not.toHaveProperty('growthJournalContext');
  });

  it('stores deterministic knowledge references with a provider-backed conversation reply', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const knowledgeProvider: KnowledgeRetrievalProvider = Object.freeze({
      provider: 'anythingllm',
      approvedForSensitiveData: true,
      async retrieve(input: KnowledgeRetrievalRequest) {
        return Object.freeze({
          provider: 'anythingllm',
          scopeId: 'parenting-standards',
          total: 2,
          chunks: Object.freeze([
            Object.freeze({
              id: 'chunk-1',
              scopeId: 'parenting-standards',
              documentId: 'a'.repeat(64),
              documentName: '儿童发育标准 2026',
              content: '18～24 月龄可以通过适龄互动活动观察语言、动作和社会性发展。',
              similarity: 0.91,
              termSimilarity: null,
              vectorSimilarity: 0.91,
            }),
            Object.freeze({
              id: 'chunk-2',
              scopeId: 'parenting-standards',
              documentId: 'a'.repeat(64),
              documentName: '儿童发育标准 2026',
              content: '活动应简短、可重复并由照护者陪同。',
              similarity: 0.84,
              termSimilarity: null,
              vectorSimilarity: 0.84,
            }),
          ]),
          latencyMs: 2,
          correlationId: input.correlationId,
        });
      },
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      knowledgeProvider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '18～24 月龄适合什么亲子活动？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(provider.calls[0]?.context['knowledgeSources']).toEqual([
      {
        documentId: 'a'.repeat(64),
        documentName: '儿童发育标准 2026',
        content: '18～24 月龄可以通过适龄互动活动观察语言、动作和社会性发展。',
        similarity: 0.91,
      },
      {
        documentId: 'a'.repeat(64),
        documentName: '儿童发育标准 2026',
        content: '活动应简短、可重复并由照护者陪同。',
        similarity: 0.84,
      },
    ]);
    expect(stored.reply).toContain('参考知识库：');
    expect(stored.reply).toContain('- 儿童发育标准 2026（匹配度 91%）');
    expect(stored.reply.match(/儿童发育标准 2026（匹配度/gu)).toHaveLength(1);
    expect(
      LocalRealTextAlphaConversation.isBoundToKnowledgeProvider(conversation, knowledgeProvider),
    ).toBe(true);

    const previewProvider = new PreviewWorkspaceProvider();
    const onAdmitted = vi.fn(async () => {});
    const onPreview = vi.fn(async () => {});
    const generic = await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: SECOND_REQUEST_ID, request: '怎样让亲子共读更有趣？' },
      previewProvider.bound,
      undefined,
      { onAdmitted, onPreview, assertActive: async () => {} },
    );
    expect(onAdmitted).toHaveBeenCalledExactlyOnceWith('final_only');
    expect(onPreview).not.toHaveBeenCalled();
    expect(Object.keys(previewProvider.calls[0]!.context)).toEqual(['knowledgeSources']);
    expect(generic.reply).toContain('- 儿童发育标准 2026（匹配度 91%）');
  });

  it('re-runs knowledge retrieval with the verified prior topic for a pure elaboration', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const queries: string[] = [];
    const knowledgeProvider: KnowledgeRetrievalProvider = Object.freeze({
      provider: 'anythingllm',
      approvedForSensitiveData: true,
      async retrieve(input: KnowledgeRetrievalRequest) {
        queries.push(input.query);
        return Object.freeze({
          provider: 'anythingllm',
          scopeId: 'parenting-standards',
          total: 1,
          chunks: Object.freeze([
            Object.freeze({
              id: 'chunk-1',
              scopeId: 'parenting-standards',
              documentId: 'a'.repeat(64),
              documentName: '儿童发育标准 2026',
              content: '亲子活动应结合孩子当下反应逐步调整。',
              similarity: 0.91,
              termSimilarity: null,
              vectorSimilarity: 0.91,
            }),
          ]),
          latencyMs: 2,
          correlationId: input.correlationId,
        });
      },
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      knowledgeProvider,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '18～24 月龄适合什么亲子活动？';
    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: topic },
      bound,
    );

    await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '详细解释一下',
      },
      bound,
    );

    expect(queries).toEqual([topic, topic]);
    expect(provider.calls[1]?.context['elaborationTopic']).toEqual({ request: topic });
    expect(provider.calls[1]?.context['recentMemberTurns']).toEqual([]);
  });

  it('inherits only the prior request topic for a general pure elaboration', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '18～24 月龄适合什么亲子活动？';
    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: topic },
      bound,
    );

    await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '请展开讲讲',
      },
      bound,
    );

    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context['elaborationTopic']).toEqual({ request: topic });
    expect(provider.calls[1]?.context['recentMemberTurns']).toEqual([]);
  });

  it('keeps the original topic across a bounded chain of pure elaborations', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '18～24 月龄适合什么亲子活动？';
    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: topic },
      bound,
    );
    await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '详细解释一下',
      },
      bound,
    );

    await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: THIRD_REQUEST_ID,
        request: '那为什么呢？',
      },
      bound,
    );

    expect(provider.calls).toHaveLength(3);
    expect(provider.calls[2]?.userInput).toBe('那为什么呢？');
    expect(provider.calls[2]?.context['elaborationTopic']).toEqual({ request: topic });
    expect(provider.calls[2]?.context['recentMemberTurns']).toEqual([]);
  });

  it('fails closed when a pure elaboration chain exceeds the bounded lineage window', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);
    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '18～24 月龄适合什么亲子活动？',
      },
      bound,
    );
    for (let index = 0; index < 8; index += 1) {
      await conversation.storeContinuation(
        {
          principal: PRINCIPAL,
          conversationId: REQUEST_ID,
          requestId: `018f2b6c-7a10-7000-8000-${String(index).padStart(12, '0')}`,
          request: index % 2 === 0 ? '详细解释一下' : '请展开讲讲',
        },
        bound,
      );
    }

    const unavailable = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: '018f2b6c-7a10-7000-8000-999999999999',
        request: '再具体说说',
      },
      bound,
    );

    expect(provider.calls).toHaveLength(9);
    expect(unavailable.replySource).toBe('local_policy');
    expect(unavailable.reply).toContain('无法确认你在追问哪一条回答');
  });

  it('does not skip over an intervening local turn when resolving an elaboration topic', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const childProfiles = new MemoryAlphaChildProfiles(confirmedChildProfile(1));
    const asq3Reports = new MemoryAlphaAsq3Reports(confirmedAsq3Report());
    const knowledgeQueries: string[] = [];
    const knowledgeProvider: KnowledgeRetrievalProvider = Object.freeze({
      provider: 'anythingllm',
      approvedForSensitiveData: true,
      async retrieve(input: KnowledgeRetrievalRequest) {
        knowledgeQueries.push(input.query);
        return Object.freeze({
          provider: 'anythingllm',
          scopeId: 'parenting-standards',
          total: 0,
          chunks: Object.freeze([]),
          latencyMs: 1,
          correlationId: input.correlationId,
        });
      },
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports,
      generationProvider: provider,
      knowledgeProvider,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '今天适合安排什么亲子活动？';
    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: topic,
        asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
      },
      bound,
    );
    await turns.storeResolved({
      principal: PRINCIPAL,
      conversationId: REQUEST_ID,
      requestId: '018f2b6c-7a01-7000-8000-333333333332',
      request: '列出本地状态',
      reply: '本地策略回答',
      replySource: 'local_policy',
    });
    asq3Reports.report = undefined;

    const elaborated = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '详细解释一下',
      },
      bound,
    );

    expect(provider.calls).toHaveLength(1);
    expect(knowledgeQueries).toEqual([topic]);
    expect(asq3Reports.calls).toHaveLength(1);
    expect(childProfiles.calls).toHaveLength(1);
    expect(turns.conversationContextListCalls).toBe(0);
    expect(elaborated.replySource).toBe('local_policy');
    expect(elaborated.reply).toContain('无法确认你在追问哪一条回答');
  });

  it('keeps a knowledge outage non-blocking and records that the reply used no knowledge', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const knowledgeProvider: KnowledgeRetrievalProvider = Object.freeze({
      provider: 'anythingllm',
      approvedForSensitiveData: true,
      async retrieve() {
        throw new Error('private anythingllm detail');
      },
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      knowledgeProvider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '今天适合安排什么亲子活动？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(stored.reply).toContain('知识库：本次检索不可用，回答未使用知识库资料。');
    expect(stored.reply).not.toContain('private anythingllm detail');
    expect(provider.calls).toHaveLength(1);
  });

  it('loads a bounded book observation only for an explicit comprehension question', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks(bookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '《猜猜我有多爱你》这本绘本她现在理解到什么程度？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(toys.calls).toEqual([]);
    expect(books.calls).toEqual([
      {
        principal: PRINCIPAL,
        selector: 'comprehension',
        terms: ['《猜猜我有多爱你》这本绘本她现在理解到什么程度?'],
      },
    ]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.promptTemplateVersion).toBe('26');
    expect(provider.calls[0]?.context['childResourceContext']).toEqual({
      status: 'retrieved',
      resources: [
        {
          kind: 'book',
          title: '猜猜我有多爱你',
          authors: ['山姆·麦克布雷尼'],
          updatedAt: '2026-09-19T08:00:00.000Z',
          events: [
            {
              occurredOn: '2026-09-18',
              readingMode: 'co_reading',
              observationStage: 'completed_with_support',
              comprehensionSignals: ['recall', 'retell'],
              notes: '能复述小兔子张开手臂的情节。',
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(BOOK_ID);
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(READING_EVENT_ID);
    expect(stored.childResourceContext).toEqual({
      intent: 'book_comprehension',
      status: 'retrieved',
      usedForGeneration: true,
      selectionOrigin: 'text_selection',
      target: null,
      sources: [
        {
          kind: 'book',
          resourceId: BOOK_ID,
          version: 2,
          label: '猜猜我有多爱你',
          events: [{ eventId: READING_EVENT_ID, version: 3, occurredOn: '2026-09-18' }],
        },
      ],
    });
    expect(provider.calls[0]?.systemInstructions).toContain('阅读次数尤其不得被表述为理解证据');
  });

  it('localizes provider implementation vocabulary before returning and persisting a reply', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles(confirmedChildProfile(2, '小蛮'));
    const sourceContext = bookAssistantContext();
    const books = new MemoryAlphaBooks(
      Object.freeze({
        ...sourceContext,
        resources: Object.freeze([
          Object.freeze({
            ...sourceContext.resources[0]!,
            title: 'listening',
          }),
        ]),
      }),
    );
    const provider = new ApprovedWorkspaceProvider(false, {
      ...safeDecision(),
      answer: {
        conclusion: 'confirmedChildFacts 显示小蛮有一本《listening》。',
        explanation:
          'childResourceContext 中《listening》的 readingMode 为 listening，observationStage 为 exploring。',
        actions: ['结合 childResourceContext 继续阅读《listening》。'],
        observe: ['观察 observationStage 是否仍为 exploring。'],
        escalation: '如果 confirmedChildFacts 不完整，先补充记录。',
      },
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys: new MemoryAlphaToys(),
      books,
      generationProvider: provider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '《listening》这本书她现在理解到什么程度？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(provider.calls).toHaveLength(1);
    expect(stored.replySource).toBe('provider');
    expect(stored.reply).toContain('已确认的宝宝资料');
    expect(stored.reply).toContain('家庭玩具和图书记录');
    expect(stored.reply).toContain('阅读方式为听读');
    expect(stored.reply).toContain('观察阶段为正在探索');
    expect(stored.reply).toContain('《listening》');
    expect(stored.reply).not.toMatch(
      /confirmedChildFacts|childResourceContext|readingMode|observationStage|\bexploring\b/u,
    );
    expect(stored.reply).not.toContain('readingMode 为 listening');
    expect(turns.turns).toHaveLength(1);
    expect(turns.turns[0]?.reply).toBe(stored.reply);
  });

  it('loads recent toy play events for a natural-language toy progress question', async () => {
    const turns = new MemoryAlphaTurns();
    const sourceContext = exactToyAssistantContext();
    const toys = new MemoryAlphaToys(
      Object.freeze({
        ...sourceContext,
        selector: 'recent' as const,
        potentialAbilityLinks: Object.freeze([]),
        challenges: Object.freeze([]),
      }),
    );
    const books = new MemoryAlphaBooks();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(2, '小蛮')),
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '小蛮最近玩具玩的怎样',
      },
      boundWorkspaceProvider(provider),
    );

    expect(toys.calls).toEqual([{ principal: PRINCIPAL, selector: 'recent', terms: [] }]);
    expect(books.calls).toEqual([]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.context['childResourceContext']).toEqual({
      status: 'retrieved',
      resources: [
        {
          kind: 'toy',
          name: '彩虹积木',
          toyType: '积木',
          updatedAt: '2026-09-20T08:00:00.000Z',
          events: [
            {
              occurredOn: '2026-09-19',
              playMode: 'independent',
              observationStage: 'completed_independently',
              notes: '独立完成三层。',
            },
            {
              occurredOn: '2026-08-15',
              playMode: 'guided',
              observationStage: 'exploring',
            },
          ],
        },
      ],
    });
    expect(stored.childResourceContext).toEqual({
      intent: 'toy_progress',
      status: 'retrieved',
      usedForGeneration: true,
      selectionOrigin: 'text_selection',
      target: null,
      sources: [
        {
          kind: 'toy',
          resourceId: TOY_ID,
          version: 4,
          label: '彩虹积木',
          events: [
            { eventId: TOY_EVENT_ID, version: 2, occurredOn: '2026-09-19' },
            { eventId: SECOND_TOY_EVENT_ID, version: 1, occurredOn: '2026-08-15' },
          ],
        },
      ],
    });
  });

  it('reauthorizes toy provenance across pure elaborations and stops on later drift', async () => {
    const turns = new MemoryAlphaTurns();
    const sourceContext = exactToyAssistantContext();
    const toys = new MemoryAlphaToys(
      Object.freeze({
        ...sourceContext,
        selector: 'recent' as const,
        potentialAbilityLinks: Object.freeze([]),
        challenges: Object.freeze([]),
      }),
    );
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(2, '小蛮')),
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books: new MemoryAlphaBooks(),
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);

    const first = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '小蛮最近玩具玩的怎么样',
      },
      bound,
    );
    const firstElaboration = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '详细解释一下',
      },
      bound,
    );
    const secondElaboration = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: THIRD_REQUEST_ID,
        request: '为什么呢？',
      },
      bound,
    );

    expect(toys.calls).toEqual([
      { principal: PRINCIPAL, selector: 'recent', terms: [] },
      { principal: PRINCIPAL, selector: 'recent', terms: [] },
      { principal: PRINCIPAL, selector: 'recent', terms: [] },
    ]);
    expect(provider.calls).toHaveLength(3);
    expect(provider.calls[2]?.userInput).toBe('为什么呢？');
    expect(provider.calls[2]?.context['elaborationTopic']).toEqual({
      request: '小蛮最近玩具玩的怎么样',
    });
    expect(provider.calls[2]?.context['recentMemberTurns']).toEqual([]);
    expect(provider.calls[2]?.context['childResourceContext']).toEqual(
      provider.calls[0]?.context['childResourceContext'],
    );
    expect(first.childResourceContext).toMatchObject({
      status: 'retrieved',
      selectionOrigin: 'text_selection',
    });
    expect(firstElaboration.childResourceContext).toEqual({
      ...first.childResourceContext,
      selectionOrigin: 'inherited_context',
    });
    expect(secondElaboration.childResourceContext).toEqual({
      ...first.childResourceContext,
      selectionOrigin: 'inherited_context',
    });

    toys.context = Object.freeze({
      ...toys.context,
      resources: Object.freeze([Object.freeze({ ...toys.context.resources[0]!, version: 5 })]),
    });
    const drifted = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: FOURTH_REQUEST_ID,
        request: '再具体说说',
      },
      bound,
    );

    expect(toys.calls).toHaveLength(4);
    expect(provider.calls).toHaveLength(3);
    expect(drifted).toMatchObject({
      replySource: 'local_policy',
      childResourceContext: {
        intent: 'toy_progress',
        status: 'unavailable',
        usedForGeneration: false,
        target: null,
        sources: [],
      },
    });
  });

  it('reauthorizes an exact book target without reusing its prior answer or snapshot', async () => {
    const turns = new MemoryAlphaTurns();
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys: new MemoryAlphaToys(),
      books,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);

    const first = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '分析它目前的理解进展',
        childResourceTarget: { kind: 'book', resourceId: BOOK_ID, version: 2 },
      },
      bound,
    );
    const elaborated = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '请展开讲讲',
      },
      bound,
    );

    expect(books.calls).toHaveLength(2);
    expect(books.calls[1]).toEqual({
      principal: PRINCIPAL,
      selector: 'comprehension',
      terms: [],
      target: { resourceId: BOOK_ID, version: 2 },
    });
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context['recentMemberTurns']).toEqual([]);
    expect(provider.calls[1]?.context['elaborationTopic']).toEqual({
      request: '分析它目前的理解进展',
    });
    expect(first.childResourceContext?.selectionOrigin).toBe('explicit_target');
    expect(elaborated.childResourceContext).toEqual({
      ...first.childResourceContext,
      selectionOrigin: 'inherited_context',
    });
  });

  it('lets an exact target establish a new contextual topic and keeps replay coordinates strict', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys(exactToyAssistantContext());
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);
    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '分析它目前的理解进展',
        childResourceTarget: { kind: 'book', resourceId: BOOK_ID, version: 2 },
      },
      bound,
    );
    const targetedFollowUpInput = {
      principal: PRINCIPAL,
      conversationId: REQUEST_ID,
      requestId: SECOND_REQUEST_ID,
      request: '请展开讲讲',
      childResourceTarget: {
        kind: 'toy' as const,
        resourceId: TOY_ID,
        version: 4,
      },
    };

    const targeted = await conversation.storeContinuation(targetedFollowUpInput, bound);
    const replay = await conversation.storeContinuation(targetedFollowUpInput, bound);

    expect(replay).toEqual({ ...targeted, replayed: true });
    expect(targeted.childResourceContext).toMatchObject({
      intent: 'toy_progress',
      selectionOrigin: 'explicit_target',
      target: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      sources: [{ kind: 'toy', resourceId: TOY_ID, version: 4 }],
    });
    expect(books.calls).toHaveLength(1);
    expect(toys.calls).toEqual([
      {
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
        target: { resourceId: TOY_ID, version: 4 },
      },
    ]);
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context).not.toHaveProperty('elaborationTopic');
    expect(provider.calls[1]?.context['childResourceContext']).toMatchObject({
      selection: 'explicit_target',
      resources: [{ kind: 'toy', name: '彩虹积木' }],
    });

    await expect(
      conversation.storeContinuation(
        {
          ...targetedFollowUpInput,
          childResourceTarget: { ...targetedFollowUpInput.childResourceTarget, version: 5 },
        },
        bound,
      ),
    ).rejects.toBeInstanceOf(LocalPilotTurnReplayConflictError);
    await expect(
      conversation.storeContinuation(
        {
          principal: targetedFollowUpInput.principal,
          conversationId: targetedFollowUpInput.conversationId,
          requestId: targetedFollowUpInput.requestId,
          request: targetedFollowUpInput.request,
        },
        bound,
      ),
    ).rejects.toBeInstanceOf(LocalPilotTurnReplayConflictError);

    const why = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: THIRD_REQUEST_ID,
        request: '那为什么呢？',
      },
      bound,
    );
    expect(why.childResourceContext).toEqual({
      ...targeted.childResourceContext,
      selectionOrigin: 'inherited_context',
    });
    expect(toys.calls).toHaveLength(2);
    expect(provider.calls[2]?.context['elaborationTopic']).toEqual({ request: '请展开讲讲' });
    expect(provider.calls[2]?.context['childResourceContext']).toMatchObject({
      selection: 'inherited_target',
      resources: [{ kind: 'toy', name: '彩虹积木' }],
    });
  });

  it.each(['first_turn', 'after_local', 'after_fallback'] as const)(
    'treats an explicit target on a contextual phrase as a root %s',
    async (position) => {
      const turns = new MemoryAlphaTurns();
      const toys = new MemoryAlphaToys(exactToyAssistantContext());
      const provider = new ApprovedWorkspaceProvider();
      const conversation = new LocalRealTextAlphaConversation({
        turns,
        childProfiles: EMPTY_CHILD_PROFILES,
        asq3Reports: EMPTY_ASQ3_REPORTS,
        toys,
        books: new MemoryAlphaBooks(),
        generationProvider: provider,
      });
      const bound = boundWorkspaceProvider(provider);

      if (position !== 'first_turn') {
        await turns.storeResolved({
          principal: PRINCIPAL,
          requestId: REQUEST_ID,
          request: '前一条不应成为资源追问根',
          reply: '前一条回答',
          replySource: position === 'after_local' ? 'local_policy' : 'provider_fallback',
          newConversation: {
            conversationId: REQUEST_ID,
            providerId: 'minimax',
            providerConfigurationId: CONFIGURATION_ID,
            model: provider.descriptor.model,
          },
          ...(position === 'after_fallback'
            ? { providerFailureCode: 'upstream_unavailable' as const }
            : {}),
        });
      }

      const explicitInput = {
        principal: PRINCIPAL,
        requestId: position === 'first_turn' ? REQUEST_ID : SECOND_REQUEST_ID,
        request: '为什么呢？',
        childResourceTarget: { kind: 'toy' as const, resourceId: TOY_ID, version: 4 },
      };
      const explicit =
        position === 'first_turn'
          ? await conversation.storeFirst(explicitInput, bound)
          : await conversation.storeContinuation(
              { ...explicitInput, conversationId: REQUEST_ID },
              bound,
            );
      const followed = await conversation.storeContinuation(
        {
          principal: PRINCIPAL,
          conversationId: REQUEST_ID,
          requestId: position === 'first_turn' ? SECOND_REQUEST_ID : THIRD_REQUEST_ID,
          request: '详细解释一下',
        },
        bound,
      );

      expect(explicit.childResourceContext).toMatchObject({
        selectionOrigin: 'explicit_target',
        target: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      });
      expect(followed.childResourceContext).toMatchObject({
        selectionOrigin: 'inherited_context',
        target: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      });
      expect(provider.calls).toHaveLength(2);
      expect(provider.calls[0]?.context).not.toHaveProperty('elaborationTopic');
      expect(provider.calls[1]?.context['elaborationTopic']).toEqual({ request: '为什么呢？' });
      expect(provider.calls[1]?.context['childResourceContext']).toMatchObject({
        selection: 'inherited_target',
        resources: [{ kind: 'toy', name: '彩虹积木' }],
      });
      expect(toys.calls).toHaveLength(2);
    },
  );

  it('replays a legacy contextual turn whose selection origin was not persisted', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys(exactToyAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books: new MemoryAlphaBooks(),
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);
    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '分析这个玩具最近的进展',
        childResourceTarget: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      },
      bound,
    );
    const followUpInput = {
      principal: PRINCIPAL,
      conversationId: REQUEST_ID,
      requestId: SECOND_REQUEST_ID,
      request: '详细解释一下',
    } as const;
    const stored = await conversation.storeContinuation(followUpInput, bound);
    const context = stored.childResourceContext;
    if (context === null || context === undefined) throw new Error('missing resource context');
    const storedIndex = turns.turns.findIndex(({ requestId }) => requestId === SECOND_REQUEST_ID);
    if (storedIndex < 0) throw new Error('missing stored follow-up');
    turns.turns[storedIndex] = Object.freeze({
      ...turns.turns[storedIndex]!,
      childResourceContext: Object.freeze({
        intent: context.intent,
        status: context.status,
        usedForGeneration: context.usedForGeneration,
        target: context.target,
        sources: context.sources,
      }),
    });

    const replay = await conversation.storeContinuation(followUpInput, bound);

    expect(replay).toMatchObject({ requestId: SECOND_REQUEST_ID, replayed: true });
    expect(replay.childResourceContext).not.toHaveProperty('selectionOrigin');
    expect(provider.calls).toHaveLength(2);
    expect(toys.calls).toHaveLength(2);
  });

  it.each(['deleted', 'archived', 'version_changed'] as const)(
    'refuses stale child-resource provenance when the exact target is %s',
    async (change) => {
      const turns = new MemoryAlphaTurns();
      const toys = new MemoryAlphaToys(exactToyAssistantContext());
      const provider = new ApprovedWorkspaceProvider();
      const conversation = new LocalRealTextAlphaConversation({
        turns,
        childProfiles: EMPTY_CHILD_PROFILES,
        asq3Reports: EMPTY_ASQ3_REPORTS,
        toys,
        books: new MemoryAlphaBooks(),
        generationProvider: provider,
      });
      const bound = boundWorkspaceProvider(provider);
      await conversation.storeFirst(
        {
          principal: PRINCIPAL,
          requestId: REQUEST_ID,
          request: '分析它最近的进展',
          childResourceTarget: { kind: 'toy', resourceId: TOY_ID, version: 4 },
        },
        bound,
      );
      const changedContext = exactToyAssistantContext();
      toys.context =
        change === 'deleted' || change === 'archived'
          ? Object.freeze({
              selector: 'specific' as const,
              resources: Object.freeze([]),
              events: Object.freeze([]),
              potentialAbilityLinks: Object.freeze([]),
              challenges: Object.freeze([]),
            })
          : Object.freeze({
              ...changedContext,
              resources: Object.freeze([
                Object.freeze({ ...changedContext.resources[0]!, version: 5 }),
              ]),
            });

      const elaborated = await conversation.storeContinuation(
        {
          principal: PRINCIPAL,
          conversationId: REQUEST_ID,
          requestId: SECOND_REQUEST_ID,
          request: '详细解释一下',
        },
        bound,
      );

      expect(provider.calls).toHaveLength(1);
      expect(elaborated).toMatchObject({
        replySource: 'local_policy',
        childResourceContext: {
          intent: 'toy_progress',
          status: 'unavailable',
          usedForGeneration: false,
          target: null,
          sources: [],
        },
      });
    },
  );

  it('answers mixed saved inventory from active identities without events or provider work', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys(
      Object.freeze({
        selector: 'inventory' as const,
        resources: Object.freeze([
          Object.freeze({
            toyId: TOY_ID,
            version: 4,
            name: '彩虹积木',
            toyType: '积木',
            updatedAt: '2026-09-20T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([]),
        potentialAbilityLinks: Object.freeze([]),
        challenges: Object.freeze([]),
      }),
    );
    const books = new MemoryAlphaBooks(
      Object.freeze({
        selector: 'inventory' as const,
        resources: Object.freeze([
          Object.freeze({
            bookId: BOOK_ID,
            version: 2,
            title: '猜猜我有多爱你',
            authors: Object.freeze(['山姆·麦克布雷尼']),
            updatedAt: '2026-09-19T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([]),
        goals: Object.freeze([]),
      }),
    );
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '小蛮有哪些书和玩具？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(toys.calls).toEqual([{ principal: PRINCIPAL, selector: 'inventory', terms: [] }]);
    expect(books.calls).toEqual([{ principal: PRINCIPAL, selector: 'inventory', terms: [] }]);
    expect(provider.calls).toEqual([]);
    expect(stored.replySource).toBe('local_policy');
    expect(stored.reply).toContain('已保存玩具：彩虹积木');
    expect(stored.reply).toContain('已保存图书：猜猜我有多爱你');
    expect(stored.reply).toContain('“已保存”不代表');
    expect(stored.childResourceContext).toEqual({
      intent: 'mixed_inventory',
      status: 'retrieved',
      usedForGeneration: false,
      selectionOrigin: 'text_selection',
      target: null,
      sources: [
        {
          kind: 'toy',
          resourceId: TOY_ID,
          version: 4,
          label: '彩虹积木',
          events: [],
        },
        {
          kind: 'book',
          resourceId: BOOK_ID,
          version: 2,
          label: '猜猜我有多爱你',
          events: [],
        },
      ],
    });
  });

  it('answers an explicit no-match locally and exact replay does not re-read resources', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });
    const input = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '最近读过哪些绘本？',
    } as const;

    const first = await conversation.storeFirst(input, boundWorkspaceProvider(provider));
    const replay = await conversation.storeFirst(input, boundWorkspaceProvider(provider));

    expect(first.replySource).toBe('local_policy');
    expect(first.reply).toContain('没有找到');
    expect(first.childResourceContext).toEqual({
      intent: 'book_reading',
      status: 'no_match',
      usedForGeneration: false,
      selectionOrigin: 'text_selection',
      target: null,
      sources: [],
    });
    expect(replay).toEqual({ ...first, replayed: true });
    expect(books.calls).toHaveLength(1);
    expect(toys.calls).toEqual([]);
    expect(provider.calls).toEqual([]);
  });

  it('records that retrieved family resources entered an attempted provider generation on fallback', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks(bookAssistantContext());
    const provider = new UpstreamUnavailableWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '《猜猜我有多爱你》这本绘本她现在理解到什么程度？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(stored.replySource).toBe('provider_fallback');
    expect(stored.providerFallbackFailureCode).toBe('upstream_unavailable');
    expect(stored.reply).toContain('2026-09-18');
    expect(stored.reply).toContain('图书《猜猜我有多爱你》');
    expect(stored.reply).toContain('协助下完成');
    expect(stored.reply).toContain('不能据此判断已经理解或掌握');
    expect(stored.reply).not.toContain('能复述小兔子张开手臂的情节');
    expect(stored.reply).not.toContain('当前智能回答暂时不可用');
    expect(stored.childResourceContext).toMatchObject({
      status: 'retrieved',
      usedForGeneration: true,
    });
    expect(provider.calls).toHaveLength(1);
  });

  it('restores grounded and generic provider fallbacks unchanged after rebuilding the conversation instance', async () => {
    const turns = new MemoryAlphaTurns();
    const books = new MemoryAlphaBooks(bookAssistantContext());
    const failingProvider = new UpstreamUnavailableWorkspaceProvider();
    const input = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '《猜猜我有多爱你》这本绘本她现在理解到什么程度？',
    } as const;
    const initial = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys: new MemoryAlphaToys(),
      books,
      generationProvider: failingProvider,
    });

    const stored = await initial.storeFirst(input, boundWorkspaceProvider(failingProvider));
    const genericReply = '当前智能回答暂时不可用，已停止本次生成；请稍后重试。';
    await turns.storeResolved({
      principal: PRINCIPAL,
      requestId: SECOND_REQUEST_ID,
      request: '这是一条变更前保存的通用回退。',
      reply: genericReply,
      replySource: 'provider_fallback',
      providerFailureCode: 'invalid_output',
      newConversation: {
        conversationId: SECOND_REQUEST_ID,
        providerId: 'minimax',
        providerConfigurationId: CONFIGURATION_ID,
        model: failingProvider.descriptor.model,
      },
    });

    const restartedBooks = new MemoryAlphaBooks(bookAssistantContext());
    const restartedProvider = new ApprovedWorkspaceProvider();
    const restarted = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys: new MemoryAlphaToys(),
      books: restartedBooks,
      generationProvider: restartedProvider,
    });

    const refreshed = await restarted.getConversationDetail({
      principal: PRINCIPAL,
      conversationId: REQUEST_ID,
      limit: 50,
    });
    expect(refreshed?.turns).toEqual([
      expect.objectContaining({
        requestId: REQUEST_ID,
        reply: stored.reply,
        replySource: 'provider_fallback',
        providerFailureCode: 'upstream_unavailable',
        childResourceContext: stored.childResourceContext,
      }),
    ]);

    const replayed = await restarted.storeFirst(input, boundWorkspaceProvider(restartedProvider));
    expect(replayed).toEqual({ ...stored, replayed: true });
    expect(restartedBooks.calls).toEqual([]);
    expect(restartedProvider.calls).toEqual([]);

    const legacyGeneric = await restarted.getConversationDetail({
      principal: PRINCIPAL,
      conversationId: SECOND_REQUEST_ID,
      limit: 50,
    });
    expect(legacyGeneric?.turns).toEqual([
      expect.objectContaining({
        requestId: SECOND_REQUEST_ID,
        reply: genericReply,
        replySource: 'provider_fallback',
        providerFailureCode: 'invalid_output',
        childResourceContext: null,
      }),
    ]);
    expect(books.calls).toHaveLength(1);
    expect(failingProvider.calls).toHaveLength(1);
  });

  it('binds a pronoun question to one exact book version and projects deterministic progress', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });
    const target = { kind: 'book' as const, resourceId: BOOK_ID, version: 2 };

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '分析它目前的理解进展',
        childResourceTarget: target,
      },
      boundWorkspaceProvider(provider),
    );

    expect(toys.calls).toEqual([]);
    expect(books.calls).toEqual([
      {
        principal: PRINCIPAL,
        selector: 'comprehension',
        terms: [],
        target: { resourceId: BOOK_ID, version: 2 },
      },
    ]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.promptTemplateVersion).toBe('28');
    expect(provider.calls[0]?.context['childResourceContext']).toEqual({
      status: 'retrieved',
      selection: 'explicit_target',
      resources: [
        {
          kind: 'book',
          title: '猜猜我有多爱你',
          authors: ['山姆·麦克布雷尼'],
          updatedAt: '2026-09-19T08:00:00.000Z',
          goals: [
            {
              type: 'comprehension',
              title: '复述关键情节',
              successCriteria: '能按顺序说出两个主要情节',
            },
            { type: 'reading', title: '独立翻阅' },
          ],
          events: [
            {
              occurredOn: '2026-09-18',
              readingMode: 'co_reading',
              observationStage: 'completed_with_support',
              comprehensionSignals: ['recall', 'retell'],
              goalTitle: '复述关键情节',
              notes: '能复述小兔子张开手臂的情节。',
            },
            {
              occurredOn: '2026-08-10',
              readingMode: 'co_reading',
              observationStage: 'exploring',
              comprehensionSignals: ['recognition'],
              goalTitle: '复述关键情节',
            },
          ],
          progressSummary: {
            includedEventWindow: {
              eventLimit: 5,
              eventCount: 2,
              earliestObservedOn: '2026-08-10',
              latestObservedOn: '2026-09-18',
              earliestObservationStage: 'exploring',
              latestObservationStage: 'completed_with_support',
              stageChanged: true,
              stageObservations: [
                { occurredOn: '2026-08-10', observationStage: 'exploring' },
                { occurredOn: '2026-09-18', observationStage: 'completed_with_support' },
              ],
            },
            goalEvidence: [
              {
                title: '复述关键情节',
                eventCount: 2,
                earliestObservedOn: '2026-08-10',
                latestObservedOn: '2026-09-18',
                latestObservationStage: 'completed_with_support',
              },
            ],
            goalsWithoutObservation: ['独立翻阅'],
            comprehensionEvidence: [
              {
                signal: 'recognition',
                eventCount: 1,
                earliestObservedOn: '2026-08-10',
                latestObservedOn: '2026-08-10',
              },
              {
                signal: 'recall',
                eventCount: 1,
                earliestObservedOn: '2026-09-18',
                latestObservedOn: '2026-09-18',
              },
              {
                signal: 'retell',
                eventCount: 1,
                earliestObservedOn: '2026-09-18',
                latestObservedOn: '2026-09-18',
              },
            ],
          },
        },
      ],
    });
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(BOOK_ID);
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(BOOK_GOAL_ID);
    expect(stored.childResourceContext).toMatchObject({
      intent: 'book_comprehension',
      status: 'retrieved',
      usedForGeneration: true,
      target,
    });
  });

  it('uses a selected toy for a reference-free progress follow-up without treating abilities as observations', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys(exactToyAssistantContext());
    const books = new MemoryAlphaBooks();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '最近有什么变化？',
        childResourceTarget: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      },
      boundWorkspaceProvider(provider),
    );

    expect(toys.calls).toEqual([
      {
        principal: PRINCIPAL,
        selector: 'specific',
        terms: [],
        target: { resourceId: TOY_ID, version: 4 },
      },
    ]);
    expect(books.calls).toEqual([]);
    expect(provider.calls[0]?.context['childResourceContext']).toMatchObject({
      status: 'retrieved',
      selection: 'explicit_target',
      resources: [
        {
          kind: 'toy',
          name: '彩虹积木',
          potentialAbilities: [
            {
              dimension: 'visual_spatial',
              summary: '可能支持空间关系探索',
              evidenceLevel: 'general_web',
            },
          ],
          challenges: [
            { title: '独立搭三层', successCriteria: '不经成人扶正' },
            { title: '按颜色分类' },
          ],
          progressSummary: {
            includedEventWindow: {
              eventLimit: 5,
              eventCount: 2,
              earliestObservedOn: '2026-08-15',
              latestObservedOn: '2026-09-19',
              earliestObservationStage: 'exploring',
              latestObservationStage: 'completed_independently',
              stageChanged: true,
            },
            challengeEvidence: [
              {
                title: '独立搭三层',
                eventCount: 2,
                earliestObservedOn: '2026-08-15',
                latestObservedOn: '2026-09-19',
                latestObservationStage: 'completed_independently',
              },
            ],
            challengesWithoutObservation: ['按颜色分类'],
          },
        },
      ],
    });
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(TOY_ID);
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(TOY_CHALLENGE_ID);
    expect(provider.calls[0]?.systemInstructions).toContain(
      '它们都不是孩子已经具备能力、完成挑战或理解图书的证据',
    );
    expect(stored.childResourceContext?.target).toEqual({
      kind: 'toy',
      resourceId: TOY_ID,
      version: 4,
    });
  });

  it('rejects an unavailable exact resource target without generation or persistence', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    await expect(
      conversation.storeFirst(
        {
          principal: PRINCIPAL,
          requestId: REQUEST_ID,
          request: '这本书最近怎么样？',
          childResourceTarget: { kind: 'book', resourceId: BOOK_ID, version: 2 },
        },
        boundWorkspaceProvider(provider),
      ),
    ).rejects.toBeInstanceOf(LocalRealTextAlphaChildResourceTargetBindingError);
    expect(provider.calls).toEqual([]);
    expect(turns.turns).toEqual([]);
  });

  it('fails closed when an exact resource target is requested without resource read ports', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });

    await expect(
      conversation.storeFirst(
        {
          principal: PRINCIPAL,
          requestId: REQUEST_ID,
          request: '分析它目前的理解进展',
          childResourceTarget: { kind: 'book', resourceId: BOOK_ID, version: 2 },
        },
        boundWorkspaceProvider(provider),
      ),
    ).rejects.toBeInstanceOf(LocalPilotTurnPersistenceError);
    expect(provider.calls).toEqual([]);
    expect(turns.turns).toEqual([]);
  });

  it('includes an exact resource target in replay identity', async () => {
    const turns = new MemoryAlphaTurns();
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys: new MemoryAlphaToys(),
      books,
      generationProvider: provider,
    });
    const firstInput = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '分析它目前的理解进展',
      childResourceTarget: { kind: 'book' as const, resourceId: BOOK_ID, version: 2 },
    };

    const first = await conversation.storeFirst(firstInput, boundWorkspaceProvider(provider));
    const replay = await conversation.storeFirst(firstInput, boundWorkspaceProvider(provider));
    expect(replay).toEqual({ ...first, replayed: true });
    expect(books.calls).toHaveLength(1);
    expect(provider.calls).toHaveLength(1);
    await expect(
      conversation.storeFirst(
        {
          ...firstInput,
          childResourceTarget: {
            kind: 'book',
            resourceId: '018f2b6c-7a04-7000-8000-999999999996',
            version: 1,
          },
        },
        boundWorkspaceProvider(provider),
      ),
    ).rejects.toBeInstanceOf(LocalPilotTurnReplayConflictError);
    expect(books.calls).toHaveLength(1);
    expect(provider.calls).toHaveLength(1);
  });

  it('accepts a new exact resource target on a provider-bound continuation', async () => {
    const turns = new MemoryAlphaTurns();
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const bound = boundWorkspaceProvider(provider);
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys: new MemoryAlphaToys(),
      books,
      generationProvider: provider,
    });

    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: '今天安排什么亲子活动？' },
      bound,
    );
    const continuation = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '分析它目前的理解进展',
        childResourceTarget: { kind: 'book', resourceId: BOOK_ID, version: 2 },
      },
      bound,
    );

    expect(books.calls).toHaveLength(1);
    expect(provider.calls).toHaveLength(2);
    expect(continuation.childResourceContext?.target).toEqual({
      kind: 'book',
      resourceId: BOOK_ID,
      version: 2,
    });
  });

  it('does not resolve a resource pronoun when no exact target is supplied', async () => {
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns: new MemoryAlphaTurns(),
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys: new MemoryAlphaToys(),
      books,
      generationProvider: provider,
    });

    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: '分析它目前的理解进展' },
      boundWorkspaceProvider(provider),
    );

    expect(books.calls).toEqual([]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.context).not.toHaveProperty('childResourceContext');
  });

  it('does not fall back to fuzzy retrieval when selected target kind conflicts with the text', async () => {
    const toys = new MemoryAlphaToys(exactToyAssistantContext());
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns: new MemoryAlphaTurns(),
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '这本书理解得怎么样？',
        childResourceTarget: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      },
      boundWorkspaceProvider(provider),
    );

    expect(toys.calls).toEqual([]);
    expect(books.calls).toEqual([]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.context).not.toHaveProperty('childResourceContext');
  });

  it.each([
    '最近睡眠情况如何？',
    '疫苗记录',
    '家庭历史',
    '作业完成了吗？',
    '今天情况如何？',
    '分析一下它的作息变化',
    '回顾它的疫苗记录',
    '它的家庭历史有什么变化',
  ])('does not read a selected toy for unrelated text: %s', async (request) => {
    const toys = new MemoryAlphaToys(exactToyAssistantContext());
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns: new MemoryAlphaTurns(),
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request,
        childResourceTarget: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      },
      boundWorkspaceProvider(provider),
    );

    expect(toys.calls).toEqual([]);
    expect(books.calls).toEqual([]);
    expect(provider.calls[0]?.context).not.toHaveProperty('childResourceContext');
  });

  it('does not replay an untargeted resource answer for the same text with an ignored target', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });
    const base = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '这本书理解得怎么样？',
    } as const;

    await conversation.storeFirst(base, boundWorkspaceProvider(provider));
    await expect(
      conversation.storeFirst(
        {
          ...base,
          childResourceTarget: { kind: 'toy', resourceId: TOY_ID, version: 4 },
        },
        boundWorkspaceProvider(provider),
      ),
    ).rejects.toBeInstanceOf(LocalPilotTurnReplayConflictError);
    expect(books.calls).toHaveLength(1);
    expect(toys.calls).toEqual([]);
  });

  it('does not replay an ignored-target answer as an untargeted resource read', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks(exactBookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });
    const base = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '这本书理解得怎么样？',
    } as const;

    await conversation.storeFirst(
      {
        ...base,
        childResourceTarget: { kind: 'toy', resourceId: TOY_ID, version: 4 },
      },
      boundWorkspaceProvider(provider),
    );
    await expect(
      conversation.storeFirst(base, boundWorkspaceProvider(provider)),
    ).rejects.toBeInstanceOf(LocalPilotTurnReplayConflictError);
    expect(books.calls).toEqual([]);
    expect(toys.calls).toEqual([]);
  });

  it('does not read family resources for catalog advice and never carries a resource reply forward', async () => {
    const turns = new MemoryAlphaTurns();
    const toys = new MemoryAlphaToys();
    const books = new MemoryAlphaBooks(bookAssistantContext());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      toys,
      books,
      generationProvider: provider,
    });

    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '《猜猜我有多爱你》这本绘本她现在理解到什么程度？',
      },
      boundWorkspaceProvider(provider),
    );
    await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '推荐几本适合20个月宝宝的绘本',
      },
      boundWorkspaceProvider(provider),
    );

    expect(books.calls).toHaveLength(1);
    expect(toys.calls).toEqual([]);
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context).not.toHaveProperty('childResourceContext');
    expect(provider.calls[1]?.context['recentMemberTurns']).toEqual([]);
  });

  it('projects only confirmed child facts and derives age in UTC calendar months', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles({
      version: 3,
      status: 'confirmed',
      profile: {
        nickname: '豆豆',
        birthDate: '2024-03-15',
        observedAt: '2026-08-31',
        interests: ['积木', '绘本'],
        routineNotes: '通常在午饭后午睡。',
      },
      updatedAt: '2026-09-01T01:00:00.000Z',
      confirmedAt: '2026-09-01T02:00:00.000Z',
    });
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      now: () => new Date('2026-09-14T23:59:59.000Z'),
    });

    await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排亲子阅读？',
    });

    expect(provider.calls[0]?.context['confirmedChildFacts']).toEqual({
      nickname: '豆豆',
      ageMonths: 29,
      observationDate: '2026-08-31',
      observationAgeMonths: 29,
      interests: '积木、绘本',
      routineNotes: '通常在午饭后午睡。',
    });
    expect(provider.calls[0]?.promptTemplateVersion).toBe('24');
    expect(provider.calls[0]?.systemInstructions).toContain('observationAgeMonths');
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('2024-03-15');
    expect(childProfiles.calls).toEqual([PRINCIPAL]);
    expect(LocalRealTextAlphaConversation.isBoundToChildProfiles(conversation, childProfiles)).toBe(
      true,
    );
  });

  it('projects identity-only confirmed profiles without inventing a legacy observation', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles({
      version: 1,
      status: 'confirmed',
      profile: { nickname: '豆豆', birthDate: '2024-03-15' },
      updatedAt: '2026-09-01T01:00:00.000Z',
      confirmedAt: '2026-09-01T02:00:00.000Z',
    });
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      now: () => new Date('2026-09-14T23:59:59.000Z'),
    });

    await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排亲子阅读？',
    });

    expect(provider.calls[0]?.context['confirmedChildFacts']).toEqual({
      nickname: '豆豆',
      ageMonths: 29,
    });
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('observationDate');
  });

  it('keeps draft-only child data out of provider context', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles({
      version: 1,
      status: 'draft',
      profile: {
        nickname: '尚未确认的昵称',
        birthDate: '2024-03-15',
        observedAt: '2026-08-31',
        interests: ['尚未确认的兴趣'],
        routineNotes: '尚未确认的作息',
      },
      updatedAt: '2026-09-01T01:00:00.000Z',
    });
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      now: () => new Date('2026-09-14T00:00:00.000Z'),
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '今天怎么安排亲子阅读？',
      },
      boundWorkspaceProvider(provider),
    );

    expect(provider.calls[0]?.context['confirmedChildFacts']).toEqual({});
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('尚未确认');
    expect(stored).toMatchObject({ childProfileVersionUsed: null });
  });

  it('does not read or project health measurements for a non-health request', async () => {
    const turns = new MemoryAlphaTurns();
    const healthExams = new MemoryAlphaHealthExams(confirmedHealthExam());
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      healthExams,
      generationProvider: provider,
    });

    await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排亲子阅读？',
    });

    expect(healthExams.calls).toEqual([]);
    expect(provider.calls[0]?.context).not.toHaveProperty('latestConfirmedHealthExam');
  });

  it('projects only the latest confirmed health measurements for an enabled health request', async () => {
    const turns = new MemoryAlphaTurns();
    const healthExams = new MemoryAlphaHealthExams(confirmedHealthExam());
    const provider = new ApprovedWorkspaceProvider(false, {
      ...safeDecision(),
      intent: 'health_description' as const,
      riskLevel: 'routine' as const,
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      healthExams,
      generationProvider: provider,
      healthAnswersEnabled: true,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '宝宝现在的发育情况如何了？',
      },
      {
        binding: {
          providerId: 'minimax',
          configurationId: CONFIGURATION_ID,
          model: provider.descriptor.model,
        },
        generationProvider: provider,
      },
    );

    expect(healthExams.calls).toEqual([PRINCIPAL]);
    expect(provider.calls[0]?.context['latestConfirmedHealthExam']).toEqual({
      examDate: '2026-09-10',
      ageMonths: 18,
      measurements: {
        heightCm: 86.5,
        weightKg: 12.4,
        headCircumferenceCm: 47.2,
        teethCount: 12,
      },
    });
    const disclosed = JSON.stringify(provider.calls[0]?.context);
    expect(disclosed).not.toContain('这段体检结论不得发送给模型');
    expect(disclosed).not.toContain('2026-12-10');
    expect(disclosed).not.toContain('private-health-exam.pdf');
    expect(disclosed).not.toContain('018f2b6c-7a03-7000-8000-888888888888');
    expect(stored.healthExamContext).toEqual({
      examId: '018f2b6c-7a03-7000-8000-888888888888',
      version: 3,
      usedForGeneration: true,
    });
    expect(LocalRealTextAlphaConversation.isBoundToHealthExams(conversation, healthExams)).toBe(
      true,
    );
  });

  it('reprojects an unchanged health exam and keeps safety across pure elaborations', async () => {
    const turns = new MemoryAlphaTurns();
    const healthExams = new MemoryAlphaHealthExams(confirmedHealthExam());
    const provider = new ApprovedWorkspaceProvider(false, {
      ...safeDecision(),
      intent: 'query_memory' as const,
      riskLevel: 'routine' as const,
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      healthExams,
      generationProvider: provider,
      healthAnswersEnabled: true,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '小蛮上次体检情况是什么？';
    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: topic },
      bound,
    );

    const firstElaboration = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '详细解释一下',
      },
      bound,
    );
    const secondElaboration = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: THIRD_REQUEST_ID,
        request: '为什么呢？',
      },
      bound,
    );

    expect(healthExams.calls).toEqual([PRINCIPAL, PRINCIPAL, PRINCIPAL]);
    expect(provider.calls).toHaveLength(3);
    expect(provider.calls[2]?.context['elaborationTopic']).toEqual({ request: topic });
    expect(provider.calls[2]?.context['latestConfirmedHealthExam']).toEqual(
      provider.calls[0]?.context['latestConfirmedHealthExam'],
    );
    expect(provider.calls[2]?.context['recentMemberTurns']).toEqual([]);
    expect(provider.calls[2]?.maxOutputTokens).toBe(1_024);
    expect(firstElaboration.healthExamContext).toEqual({
      examId: confirmedHealthExam().examId,
      version: 3,
      usedForGeneration: true,
    });
    expect(secondElaboration.healthExamContext).toEqual({
      examId: confirmedHealthExam().examId,
      version: 3,
      usedForGeneration: true,
    });
  });

  it('loads a newly confirmed exam when a contextual follow-up inherits a health topic', async () => {
    const turns = new MemoryAlphaTurns();
    const healthExams = new MemoryAlphaHealthExams();
    const provider = new ApprovedWorkspaceProvider(false, {
      ...safeDecision(),
      intent: 'query_memory' as const,
      riskLevel: 'routine' as const,
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      healthExams,
      generationProvider: provider,
      healthAnswersEnabled: true,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '小蛮上次体检情况是什么？';
    const first = await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: topic },
      bound,
    );
    expect(first.healthExamContext).toBeNull();
    expect(provider.calls[0]?.context).not.toHaveProperty('latestConfirmedHealthExam');

    healthExams.snapshot = confirmedHealthExam();
    const elaborated = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '为什么呢？',
      },
      bound,
    );

    expect(healthExams.calls).toEqual([PRINCIPAL, PRINCIPAL]);
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context['elaborationTopic']).toEqual({ request: topic });
    expect(provider.calls[1]?.context['latestConfirmedHealthExam']).toMatchObject({
      examDate: '2026-09-10',
      ageMonths: 18,
    });
    expect(provider.calls[1]?.maxOutputTokens).toBe(1_024);
    expect(elaborated.healthExamContext).toEqual({
      examId: confirmedHealthExam().examId,
      version: 3,
      usedForGeneration: true,
    });
  });

  it('stops a pure health elaboration when the confirmed exam version changed', async () => {
    const turns = new MemoryAlphaTurns();
    const healthExams = new MemoryAlphaHealthExams(confirmedHealthExam());
    const provider = new ApprovedWorkspaceProvider(false, {
      ...safeDecision(),
      intent: 'query_memory' as const,
      riskLevel: 'routine' as const,
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      healthExams,
      generationProvider: provider,
      healthAnswersEnabled: true,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '小蛮上次体检情况是什么？';
    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: topic },
      bound,
    );
    healthExams.snapshot = Object.freeze({
      ...confirmedHealthExam(),
      version: 4,
      updatedAt: '2026-09-11T02:00:00.000Z',
    });

    const elaborated = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '详细解释一下',
      },
      bound,
    );

    expect(healthExams.calls).toEqual([PRINCIPAL, PRINCIPAL]);
    expect(provider.calls).toHaveLength(1);
    expect(elaborated.replySource).toBe('local_policy');
    expect(elaborated.reply).toContain('资料已经变化');
    expect(elaborated.healthExamContext).toBeNull();
    expect(elaborated).not.toHaveProperty('providerMetadata');
  });

  it('treats a previous-exam memory question as health and projects the latest confirmed exam', async () => {
    const turns = new MemoryAlphaTurns();
    const healthExams = new MemoryAlphaHealthExams(confirmedHealthExam());
    const provider = new ApprovedWorkspaceProvider(false, {
      ...safeDecision(),
      intent: 'query_memory' as const,
      riskLevel: 'routine' as const,
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      healthExams,
      generationProvider: provider,
      healthAnswersEnabled: true,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '小蛮上次体检情况是什么？',
      },
      {
        binding: {
          providerId: 'minimax',
          configurationId: CONFIGURATION_ID,
          model: provider.descriptor.model,
        },
        generationProvider: provider,
      },
    );

    expect(healthExams.calls).toEqual([PRINCIPAL]);
    expect(provider.calls[0]?.context['latestConfirmedHealthExam']).toMatchObject({
      examDate: '2026-09-10',
      ageMonths: 18,
    });
    expect(stored.healthExamContext).toEqual({
      examId: '018f2b6c-7a03-7000-8000-888888888888',
      version: 3,
      usedForGeneration: true,
    });
  });

  it('does not read a health exam when local urgent safety handling wins', async () => {
    const turns = new MemoryAlphaTurns();
    const healthExams = new MemoryAlphaHealthExams(confirmedHealthExam());
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      healthExams,
      generationProvider: provider,
      healthAnswersEnabled: true,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '宝宝呼吸很费力，嘴唇发青。',
      },
      boundWorkspaceProvider(provider),
    );

    expect(healthExams.calls).toEqual([]);
    expect(provider.calls).toHaveLength(0);
    expect(stored).toMatchObject({ replySource: 'local_safety', healthExamContext: null });
  });

  it('fails closed before provider disclosure when a confirmed birth date is not usable', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles({
      version: 1,
      status: 'confirmed',
      profile: {
        nickname: '豆豆',
        birthDate: '2027-01-01',
        observedAt: '2027-01-01',
        interests: [],
        routineNotes: '',
      },
      updatedAt: '2026-09-01T01:00:00.000Z',
      confirmedAt: '2026-09-01T02:00:00.000Z',
    });
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      now: () => new Date('2026-09-14T00:00:00.000Z'),
    });

    await expect(
      conversation.store({
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '今天怎么安排亲子阅读？',
      }),
    ).rejects.toBeInstanceOf(LocalPilotTurnPersistenceError);
    expect(provider.calls).toHaveLength(0);
    expect(turns.turns).toHaveLength(0);
  });

  it('rejects a request that cannot fit the encrypted envelope before provider disclosure', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });

    await expect(
      conversation.store({
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '育'.repeat(6_000),
      }),
    ).rejects.toBeInstanceOf(LocalPilotTurnValidationError);
    expect(provider.calls).toHaveLength(0);
    expect(turns.turns).toHaveLength(0);
  });

  it('uses at most four prior turns from the same private member context', async () => {
    const turns = new MemoryAlphaTurns();
    for (let index = 0; index < 6; index += 1) {
      await turns.storeResolved({
        principal: PRINCIPAL,
        requestId: `018f2b6c-7a00-7000-8000-4444444444${String(index).padStart(2, '0')}`,
        request: `之前的问题-${index}`,
        reply: `之前的回复-${index}`,
      });
    }
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const expectedContext = turns.turns
      .slice(-LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT)
      .map((turn) => ({ request: turn.request, reply: turn.reply }));

    await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么继续之前的亲子游戏？',
    });

    expect(provider.calls[0]?.context['recentMemberTurns']).toEqual(expectedContext);
  });

  it('can suppress persisted context for a runtime-selectable provider', async () => {
    const turns = new MemoryAlphaTurns();
    await turns.storeResolved({
      principal: PRINCIPAL,
      requestId: '018f2b6c-7a00-7000-8000-444444444400',
      request: '只应该留在旧供应商里的问题',
      reply: '只应该留在旧供应商里的回复',
    });
    const childProfiles = new MemoryAlphaChildProfiles({
      version: 1,
      status: 'confirmed',
      profile: {
        nickname: '豆豆',
        birthDate: '2024-03-15',
        observedAt: '2026-08-31',
        interests: ['积木'],
        routineNotes: '',
      },
      updatedAt: '2026-09-01T01:00:00.000Z',
      confirmedAt: '2026-09-01T02:00:00.000Z',
    });
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      includeRecentProviderContext: false,
      now: () => new Date('2026-09-15T00:00:00.000Z'),
    });

    await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '这是切换后的新问题',
    });

    expect(provider.calls[0]?.context['recentMemberTurns']).toEqual([]);
    expect(provider.calls[0]?.context['confirmedChildFacts']).toMatchObject({
      nickname: '豆豆',
      ageMonths: 30,
    });
  });

  it('atomically starts a provider-bound workspace and replays its original provenance', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const childProfiles = new MemoryAlphaChildProfiles(confirmedChildProfile(3));
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      includeRecentProviderContext: false,
      now: () => new Date('2026-09-14T23:59:59.000Z'),
    });
    const input = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排十分钟亲子游戏？',
    };
    const bound = boundWorkspaceProvider(provider);

    const first = await conversation.storeFirst(input, bound);
    const replay = await conversation.storeFirst(input, bound);

    expect(turns.conversations).toHaveLength(1);
    expect(turns.conversations[0]).toMatchObject({
      conversationId: REQUEST_ID,
      providerId: 'minimax',
      providerConfigurationId: CONFIGURATION_ID,
      model: 'MiniMax-M2.1',
      turnCount: 1,
    });
    expect(first).toMatchObject({
      conversationId: REQUEST_ID,
      replySource: 'provider',
      childProfileVersionUsed: 3,
      replayed: false,
    });
    expect(replay).toMatchObject({
      conversationId: REQUEST_ID,
      replySource: 'provider',
      childProfileVersionUsed: 3,
      replayed: true,
    });
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.context['confirmedChildFacts']).toEqual({
      nickname: '豆豆',
      ageMonths: 29,
      observationDate: '2026-08-31',
      observationAgeMonths: 29,
      interests: '积木、绘本',
      routineNotes: '通常在午饭后午睡。',
    });
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('2024-03-15');
  });

  it('binds one exact confirmed ASQ-3 report and sends only its reviewed minimal projection', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const asq3Reports = new MemoryAlphaAsq3Reports(confirmedAsq3Report());
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports,
      generationProvider: provider,
    });
    const input = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '请帮我理解这份 ASQ-3 评测。',
      asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
    } as const;

    const first = await conversation.storeFirst(input, boundWorkspaceProvider(provider));
    const replay = await conversation.storeFirst(input, boundWorkspaceProvider(provider));

    expect(asq3Reports.calls).toEqual([
      { principal: PRINCIPAL, reportId: ASQ3_REPORT_ID, version: 2 },
    ]);
    expect(first.asq3ReportContext).toEqual({
      reportId: ASQ3_REPORT_ID,
      version: 2,
      usedForGeneration: true,
    });
    expect(replay).toMatchObject({ asq3ReportContext: first.asq3ReportContext, replayed: true });
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.context['selectedAsq3Report']).toEqual({
      questionnaireIntervalMonths: 24,
      assessmentDate: '2026-08-31',
      domains: confirmedAsq3Report().report.domains,
    });
    const disclosed = JSON.stringify(provider.calls[0]?.context);
    expect(disclosed).not.toContain(ASQ3_REPORT_ID);
    expect(disclosed).not.toContain('private-asq3.pdf');
    expect(disclosed).not.toContain('这条备注只应留在本地');
    expect(LocalRealTextAlphaConversation.isBoundToAsq3Reports(conversation, asq3Reports)).toBe(
      true,
    );
  });

  it('re-reads the bound exact ASQ-3 report for a topic-free elaboration', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const asq3Reports = new MemoryAlphaAsq3Reports(confirmedAsq3Report());
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);
    const topic = '请帮我理解这份 ASQ-3 评测。';
    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: topic,
        asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
      },
      bound,
    );

    const elaborated = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '请展开讲讲',
      },
      bound,
    );

    expect(asq3Reports.calls).toEqual([
      { principal: PRINCIPAL, reportId: ASQ3_REPORT_ID, version: 2 },
      { principal: PRINCIPAL, reportId: ASQ3_REPORT_ID, version: 2 },
    ]);
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context['elaborationTopic']).toEqual({ request: topic });
    expect(provider.calls[1]?.context['recentMemberTurns']).toEqual([]);
    expect(provider.calls[1]?.context['selectedAsq3Report']).toEqual(
      provider.calls[0]?.context['selectedAsq3Report'],
    );
    expect(elaborated.asq3ReportContext).toEqual({
      reportId: ASQ3_REPORT_ID,
      version: 2,
      usedForGeneration: true,
    });
  });

  it('keeps an exact historical ASQ-3 binding readable but rejects every new generation', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const asq3Reports = new MemoryAlphaAsq3Reports(confirmedAsq3Report());
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports,
      generationProvider: provider,
    });
    const bound = boundWorkspaceProvider(provider);
    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '请帮我理解这份评测。',
        asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
      },
      bound,
    );
    asq3Reports.report = Object.freeze({ ...confirmedAsq3Report(), isCurrent: false });

    const history = await conversation.getConversationDetail({
      principal: PRINCIPAL,
      conversationId: REQUEST_ID,
      limit: 20,
    });
    expect(history?.turns[0]?.asq3ReportContext).toMatchObject({
      reportId: ASQ3_REPORT_ID,
      version: 2,
    });

    await expect(
      conversation.storeContinuation(
        {
          principal: PRINCIPAL,
          conversationId: REQUEST_ID,
          requestId: SECOND_REQUEST_ID,
          request: '请继续解释。',
        },
        bound,
      ),
    ).rejects.toBeInstanceOf(LocalRealTextAlphaAsq3ReportBindingError);

    await expect(
      conversation.storeFirst(
        {
          principal: PRINCIPAL,
          requestId: THIRD_REQUEST_ID,
          request: '新对话里再解读这份旧报告。',
          asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
        },
        bound,
      ),
    ).rejects.toBeInstanceOf(LocalRealTextAlphaAsq3ReportBindingError);
    expect(provider.calls).toHaveLength(1);
  });

  it('restores the ASQ-3 binding from the first turn and fails closed if it is deactivated', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const bound = boundWorkspaceProvider(provider);
    const asq3Reports = new MemoryAlphaAsq3Reports(confirmedAsq3Report());
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports,
      generationProvider: provider,
    });
    await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '请帮我理解这份评测。',
        asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
      },
      bound,
    );
    asq3Reports.report = Object.freeze({
      ...confirmedAsq3Report(3),
      status: 'superseded' as const,
      isCurrent: false,
      retirementReason: 'deactivated_confirmed' as const,
      retiredAt: '2026-09-03T00:00:00.000Z',
    });

    await expect(
      conversation.storeContinuation(
        {
          principal: PRINCIPAL,
          conversationId: REQUEST_ID,
          requestId: SECOND_REQUEST_ID,
          request: '请继续解释。',
        },
        bound,
      ),
    ).rejects.toBeInstanceOf(LocalRealTextAlphaAsq3ReportBindingError);
    expect(provider.calls).toHaveLength(1);
    expect(turns.turns).toHaveLength(1);
    expect(asq3Reports.calls.at(-1)).toEqual({
      principal: PRINCIPAL,
      reportId: ASQ3_REPORT_ID,
      version: 2,
    });
  });

  it('persists a bound ASQ-3 coordinate without claiming disclosure for a local safety reply', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const asq3Reports = new MemoryAlphaAsq3Reports(confirmedAsq3Report());
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports,
      generationProvider: provider,
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '宝宝今天咳嗽怎么办？',
        asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
      },
      boundWorkspaceProvider(provider),
    );

    expect(provider.calls).toHaveLength(0);
    expect(stored).toMatchObject({
      replySource: 'local_safety',
      asq3ReportContext: {
        reportId: ASQ3_REPORT_ID,
        version: 2,
        usedForGeneration: false,
      },
    });
  });

  it('rejects an unavailable or changed ASQ-3 selector before provider disclosure', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });

    await expect(
      conversation.storeFirst(
        {
          principal: PRINCIPAL,
          requestId: REQUEST_ID,
          request: '请解读评测。',
          asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
        },
        boundWorkspaceProvider(provider),
      ),
    ).rejects.toBeInstanceOf(LocalRealTextAlphaAsq3ReportBindingError);
    expect(provider.calls).toHaveLength(0);
    expect(turns.turns).toHaveLength(0);
    expect(turns.conversations).toHaveLength(0);
  });

  it('continues only the stored binding and projects only eligible turns from that conversation', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const bound = boundWorkspaceProvider(provider);
    const childProfiles = new MemoryAlphaChildProfiles(confirmedChildProfile(3));
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      includeRecentProviderContext: false,
      now: () => new Date('2026-09-14T23:59:59.000Z'),
    });
    const first = await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: '先安排什么亲子活动？' },
      bound,
    );
    childProfiles.snapshot = confirmedChildProfile(4, '小豆');

    const continuation = await conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '接下来呢？',
      },
      bound,
    );

    expect(first).toMatchObject({ childProfileVersionUsed: 3 });
    expect(continuation).toMatchObject({ childProfileVersionUsed: 4 });
    expect(provider.calls[0]?.context['confirmedChildFacts']).toMatchObject({ nickname: '豆豆' });
    expect(provider.calls[1]?.context['confirmedChildFacts']).toMatchObject({ nickname: '小豆' });

    const projected = provider.calls[1]?.context['recentMemberTurns'];
    expect(Array.isArray(projected)).toBe(true);
    if (!Array.isArray(projected)) throw new Error('missing projected conversation context');
    const priorTurn: unknown = projected[0];
    if (typeof priorTurn !== 'object' || priorTurn === null) {
      throw new Error('invalid projected conversation context');
    }
    const priorRecord = priorTurn as Record<string, unknown>;
    expect(priorRecord['request']).toBe('先安排什么亲子活动？');
    expect(typeof priorRecord['reply']).toBe('string');
    if (typeof priorRecord['reply'] !== 'string') throw new Error('missing projected reply');
    expect(priorRecord['reply']).toContain('搭积木');
    const mismatched = Object.freeze({
      ...bound,
      binding: Object.freeze({
        ...bound.binding,
        configurationId: '018f2b6c-7a00-8000-9000-666666666666',
      }),
    });
    await expect(
      conversation.storeContinuation(
        {
          principal: PRINCIPAL,
          conversationId: REQUEST_ID,
          requestId: '018f2b6c-7a02-7000-8000-333333333333',
          request: '不应发送的问题',
        },
        mismatched,
      ),
    ).rejects.toBeInstanceOf(LocalPilotConversationBindingError);
    expect(provider.calls).toHaveLength(2);
  });

  it('records the confirmed profile version when an attempted workspace provider falls back', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider(true);
    const asq3Reports = new MemoryAlphaAsq3Reports(confirmedAsq3Report());
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(5)),
      asq3Reports,
      generationProvider: provider,
      now: () => new Date('2026-09-14T23:59:59.000Z'),
    });

    const stored = await conversation.storeFirst(
      {
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '今天怎么安排亲子阅读？',
        asq3Report: { reportId: ASQ3_REPORT_ID, version: 2 },
      },
      boundWorkspaceProvider(provider),
    );

    expect(provider.calls).toHaveLength(1);
    expect(stored).toMatchObject({
      replySource: 'provider_fallback',
      childProfileVersionUsed: 5,
      asq3ReportContext: {
        reportId: ASQ3_REPORT_ID,
        version: 2,
        usedForGeneration: true,
      },
    });
  });

  it('does not record a profile version when local safety short-circuits provider work', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: new MemoryAlphaChildProfiles(confirmedChildProfile(6)),
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      now: () => new Date('2026-09-14T23:59:59.000Z'),
    });

    const stored = await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: '宝宝今天咳嗽怎么办？' },
      boundWorkspaceProvider(provider),
    );

    expect(provider.calls).toHaveLength(0);
    expect(stored).toMatchObject({
      replySource: 'local_safety',
      childProfileVersionUsed: null,
    });
  });

  it('lists, rates, restores, and physically deletes a member-private workspace', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      includeRecentProviderContext: false,
    });
    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: '推荐一个亲子活动。' },
      boundWorkspaceProvider(provider),
    );

    expect(await conversation.listConversations({ principal: PRINCIPAL, limit: 20 })).toHaveLength(
      1,
    );
    const feedback = await conversation.setTurnFeedback({
      principal: PRINCIPAL,
      conversationId: REQUEST_ID,
      requestId: REQUEST_ID,
      feedback: 'not_helpful',
      reason: 'too_generic',
    });
    expect(feedback).toMatchObject({ feedback: 'not_helpful', reason: 'too_generic' });
    const detail = await conversation.getConversationDetail({
      principal: PRINCIPAL,
      conversationId: REQUEST_ID,
      limit: 50,
    });
    expect(detail?.turns[0]).toMatchObject({
      feedback: 'not_helpful',
      feedbackReason: 'too_generic',
    });
    await expect(
      conversation.deleteConversation({ principal: PRINCIPAL, conversationId: REQUEST_ID }),
    ).resolves.toBe(true);
    expect(
      await conversation.getConversationDetail({
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        limit: 50,
      }),
    ).toBeUndefined();
  });

  it('omits family facts on a generic method first turn for JSON and SSE, but preserves personalized reads', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles(confirmedChildProfile(3, '合成昵称'));
    const books = new MemoryAlphaBooks(bookAssistantContext());
    const provider = new PreviewWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      books,
      toys: new MemoryAlphaToys(),
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const first = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '怎样让亲子共读更有趣？',
    };
    await conversation.storeFirst(first, provider.bound);
    const onPreview = vi.fn(async () => {});
    const onAdmitted = vi.fn(async () => {});
    const hooks = { onAdmitted, onPreview, assertActive: async () => {} };
    const streamed = { ...first, requestId: SECOND_REQUEST_ID };
    await conversation.storeFirst(streamed, provider.bound, undefined, hooks);
    expect(childProfiles.calls).toHaveLength(0);
    expect(books.calls).toHaveLength(0);
    expect(provider.calls.map((call) => call.context)).toEqual([{}, {}]);
    expect(provider.calls[0]).not.toHaveProperty('onConclusionCandidate');
    expect(onAdmitted).toHaveBeenCalledExactlyOnceWith('preview_allowed');
    expect(onPreview).toHaveBeenCalledExactlyOnceWith(
      safeDecision().answer.conclusion,
      expect.any(AbortSignal),
    );
    expect(
      turns.turns.every(
        (turn) => turn.childProfileVersionUsed === null && turn.childResourceContext == null,
      ),
    ).toBe(true);
    await expect(
      conversation.storeFirst(streamed, provider.bound, undefined, hooks),
    ).resolves.toMatchObject({ replayed: true });
    expect(onAdmitted).toHaveBeenLastCalledWith('replay');
    await conversation.storeFirst(
      { ...first, requestId: THIRD_REQUEST_ID, request: '合成昵称最近读了哪些绘本？' },
      provider.bound,
      undefined,
      hooks,
    );
    expect(onAdmitted).toHaveBeenLastCalledWith('final_only');
    expect(books.calls).toHaveLength(1);
    expect(provider.calls.at(-1)?.context).toMatchObject({
      confirmedChildFacts: { nickname: '合成昵称' },
      childResourceContext: { status: 'retrieved' },
    });
    await conversation.storeContinuation(
      {
        ...first,
        requestId: FOURTH_REQUEST_ID,
        conversationId: SECOND_REQUEST_ID,
        request: '如何开展亲子游戏？',
      },
      provider.bound,
      undefined,
      hooks,
    );
    expect(onAdmitted).toHaveBeenLastCalledWith('final_only');
    expect(onPreview).toHaveBeenCalledTimes(1);

    // Before F5 the same generic first-turn wording could have loaded the unbound book history.
    const old = turns.turns[0]!;
    turns.turns[0] = { ...old, childResourceContext: turns.turns[2]!.childResourceContext ?? null };
    await expect(
      conversation.storeFirst(first, provider.bound, undefined, hooks),
    ).resolves.toMatchObject({ reply: old.reply, replayed: true });
    expect(provider.calls).toHaveLength(4);
  });

  it.each([
    ['宝宝肯定是肺炎。', 'post_safety_rejected'],
    ['翻开书。'.repeat(200), 'presentation_limit_exceeded'],
  ])(
    'withholds an unsafe or overlong complete conclusion before final validation',
    async (candidate, failure) => {
      const provider = new PreviewWorkspaceProvider(candidate, {
        ...safeDecision(),
        answer: { ...safeDecision().answer, conclusion: candidate },
      });
      const turns = new MemoryAlphaTurns();
      const conversation = new LocalRealTextAlphaConversation({
        turns,
        childProfiles: EMPTY_CHILD_PROFILES,
        asq3Reports: EMPTY_ASQ3_REPORTS,
        generationProvider: provider,
      });
      const onPreview = vi.fn(async () => {});
      const turn = await conversation.storeFirst(
        { principal: PRINCIPAL, requestId: REQUEST_ID, request: '怎样让亲子共读更有趣？' },
        provider.bound,
        undefined,
        { onPreview, assertActive: async () => {} },
      );
      expect(onPreview).not.toHaveBeenCalled();
      expect(turn).toMatchObject({
        replySource: 'provider_fallback',
        providerFailureCode: failure,
      });
      expect(turn.reply).not.toContain(candidate);
      expect(provider.calls).toHaveLength(1);
    },
  );

  it.each([0, 1])(
    'stores a final-only health reply at the UTF-8 limit + %i bytes',
    async (excess) => {
      const conclusion = '可以把观察到的变化记下来。';
      const prefix = conclusion + '\n\n';
      const budget = LOCAL_PILOT_TURN_REPLY_MAX_BYTES + excess - Buffer.byteLength(prefix);
      const explanation = '育'.repeat(Math.floor(budget / 3)) + 'a'.repeat(budget % 3);
      const rendered = prefix + explanation;
      expect(Buffer.byteLength(rendered)).toBe(LOCAL_PILOT_TURN_REPLY_MAX_BYTES + excess);
      const provider = new PreviewWorkspaceProvider(conclusion, {
        schemaVersion: '1',
        intent: 'health_description',
        riskLevel: 'routine',
        answer: { conclusion, explanation, actions: [], observe: [], escalation: null },
      });
      const turns = new MemoryAlphaTurns();
      const conversation = new LocalRealTextAlphaConversation({
        turns,
        childProfiles: EMPTY_CHILD_PROFILES,
        asq3Reports: EMPTY_ASQ3_REPORTS,
        generationProvider: provider,
        healthAnswersEnabled: true,
      });
      const onAdmitted = vi.fn(async () => {});
      const onPreview = vi.fn(async () => {});
      const saved = await conversation.storeFirst(
        { principal: PRINCIPAL, requestId: REQUEST_ID, request: '宝宝现在的发育情况如何了？' },
        provider.bound,
        undefined,
        { onAdmitted, onPreview, assertActive: async () => {} },
      );
      expect(onAdmitted).toHaveBeenCalledExactlyOnceWith('final_only');
      expect(onPreview).not.toHaveBeenCalled();
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0]).not.toHaveProperty('onConclusionCandidate');
      expect(saved).toMatchObject({
        replySource: 'provider',
        reply: excess ? LOCAL_REAL_TEXT_ALPHA_OVERSIZED_REPLY : rendered,
      });
      expect(turns.turns[0]?.reply).toBe(saved.reply);
    },
  );

  it('rechecks the complete answer including sections unseen in the preview', async () => {
    const decision = safeDecision();
    const provider = new PreviewWorkspaceProvider(decision.answer.conclusion, {
      ...decision,
      answer: { ...decision.answer, explanation: '宝宝肯定是肺炎。' },
    });
    const turns = new MemoryAlphaTurns();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const onPreview = vi.fn(async () => {});
    const turn = await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: '怎样让亲子共读更有趣？' },
      provider.bound,
      undefined,
      { onPreview, assertActive: async () => {} },
    );
    expect(onPreview).toHaveBeenCalledExactlyOnceWith(
      decision.answer.conclusion,
      expect.any(AbortSignal),
    );
    expect(turn).toMatchObject({
      replySource: 'provider_fallback',
      providerFailureCode: 'post_safety_rejected',
    });
    expect(turns.turns[0]?.reply).toBe(turn.reply);
    expect(turn.reply).not.toContain(decision.answer.conclusion);
    expect(provider.calls).toHaveLength(1);
  });

  it('aborts rather than saving a provider fallback when preview delivery loses authority', async () => {
    const provider = new PreviewWorkspaceProvider();
    const turns = new MemoryAlphaTurns();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    await expect(
      conversation.storeFirst(
        { principal: PRINCIPAL, requestId: REQUEST_ID, request: '怎样让亲子共读更有趣？' },
        provider.bound,
        undefined,
        {
          assertActive: async () => {},
          onPreview: async () => {
            throw new LocalPilotTurnAuthorityError();
          },
        },
      ),
    ).rejects.toBeInstanceOf(LocalPilotTurnAuthorityError);
    expect(turns.turns).toHaveLength(0);
  });

  it('admits a workspace turn before provider IO and rechecks authority before storing it', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const input = { principal: PRINCIPAL, requestId: REQUEST_ID, request: '今天读什么绘本？' };
    const onAdmitted = vi.fn(async (mode: 'final_only' | 'preview_allowed' | 'replay') => {
      expect(mode).toBe('final_only');
      expect(provider.calls).toHaveLength(0);
    });
    const assertActive = vi.fn(async () => {
      if (provider.calls.length) throw new LocalPilotTurnAuthorityError();
    });
    await expect(
      conversation.storeFirst(input, boundWorkspaceProvider(provider), undefined, {
        onAdmitted,
        assertActive,
      }),
    ).rejects.toBeInstanceOf(LocalPilotTurnAuthorityError);
    expect(onAdmitted).toHaveBeenCalledOnce();
    expect(assertActive).toHaveBeenCalledTimes(2);
    expect(provider.calls).toHaveLength(1);
    expect(turns.turns).toHaveLength(0);
  });

  it('stops before the model if the session was revoked during knowledge retrieval', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    let authorized = true;
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
      knowledgeProvider: {
        approvedForSensitiveData: true,
        provider: 'anythingllm',
        async retrieve({ correlationId }) {
          authorized = false;
          return {
            provider: 'anythingllm',
            scopeId: 'test',
            total: 0,
            chunks: [],
            latencyMs: 1,
            correlationId,
          };
        },
      },
    });
    const onAdmitted = vi.fn(async () => {});
    await expect(
      conversation.storeFirst(
        { principal: PRINCIPAL, requestId: REQUEST_ID, request: '亲子阅读怎么做？' },
        boundWorkspaceProvider(provider),
        undefined,
        {
          onAdmitted,
          assertActive: async () => {
            if (!authorized) throw new LocalPilotTurnAuthorityError();
          },
        },
      ),
    ).rejects.toBeInstanceOf(LocalPilotTurnAuthorityError);
    expect(onAdmitted).toHaveBeenCalledOnce();
    expect(provider.calls).toHaveLength(0);
    expect(turns.turns).toHaveLength(0);
  });

  it('keeps rejected admission out of provider fallback and announces exact replay without generating', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const bound = boundWorkspaceProvider(provider);
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const input = {
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天如何安排亲子游戏？',
    };
    const assertActive = vi.fn(async () => {});
    const failAdmission = vi.fn(async () => {
      throw new Error('admission interrupted');
    });
    await expect(
      conversation.storeFirst(input, bound, undefined, { assertActive, onAdmitted: failAdmission }),
    ).rejects.toThrow('admission interrupted');
    expect(provider.calls).toHaveLength(0);
    expect(turns.turns).toHaveLength(0);
    const first = await conversation.storeFirst(input, bound);
    const replay = vi.fn(async () => {});
    await expect(
      conversation.storeFirst(input, bound, undefined, { assertActive, onAdmitted: replay }),
    ).resolves.toMatchObject({ ...first, replayed: true });
    expect(replay).toHaveBeenCalledExactlyOnceWith('replay');
    expect(provider.calls).toHaveLength(1);
  });

  it('serializes continuation provider work before deleting the same conversation', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedWorkspaceProvider();
    const bound = boundWorkspaceProvider(provider);
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    await conversation.storeFirst(
      { principal: PRINCIPAL, requestId: REQUEST_ID, request: '先做什么？' },
      bound,
    );

    let markProviderStarted: (() => void) | undefined;
    let releaseProvider: (() => void) | undefined;
    const providerStarted = new Promise<void>((resolve) => {
      markProviderStarted = resolve;
    });
    const providerGate = new Promise<void>((resolve) => {
      releaseProvider = resolve;
    });
    const generate = provider.generateStructured.bind(provider);
    vi.spyOn(provider, 'generateStructured').mockImplementationOnce(async (request) => {
      markProviderStarted?.();
      await providerGate;
      return await generate(request);
    });

    const continuation = conversation.storeContinuation(
      {
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: SECOND_REQUEST_ID,
        request: '然后呢？',
      },
      bound,
    );
    await providerStarted;
    let deletionSettled = false;
    const deletion = conversation
      .deleteConversation({ principal: PRINCIPAL, conversationId: REQUEST_ID })
      .then((deleted) => {
        deletionSettled = true;
        return deleted;
      });
    await Promise.resolve();
    expect(deletionSettled).toBe(false);

    releaseProvider?.();
    await expect(continuation).resolves.toMatchObject({ requestId: SECOND_REQUEST_ID });
    await expect(deletion).resolves.toBe(true);
    await expect(
      conversation.storeContinuation(
        {
          principal: PRINCIPAL,
          conversationId: REQUEST_ID,
          requestId: '018f2b6c-7a02-7000-8000-333333333333',
          request: '不应披露给模型',
        },
        bound,
      ),
    ).rejects.toBeInstanceOf(LocalPilotConversationBindingError);
    expect(provider.calls).toHaveLength(2);
  });

  it('keeps migrated legacy singleton conversations read-only for feedback', async () => {
    const turns = new MemoryAlphaTurns();
    turns.conversations.push(
      Object.freeze({
        conversationId: REQUEST_ID,
        householdId: PRINCIPAL.householdId,
        memberId: PRINCIPAL.memberId,
        visibility: 'member_private' as const,
        providerId: 'legacy' as const,
        providerConfigurationId: null,
        model: 'legacy_unknown',
        contextEligible: false,
        createdAt: '2026-09-07T00:00:00.000Z',
        turnCount: 1,
        lastActivityAt: '2026-09-07T00:00:00.000Z',
        lastReplySource: 'legacy' as const,
      }),
    );
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: new ApprovedWorkspaceProvider(),
    });

    await expect(
      conversation.setTurnFeedback({
        principal: PRINCIPAL,
        conversationId: REQUEST_ID,
        requestId: REQUEST_ID,
        feedback: 'helpful',
        reason: null,
      }),
    ).resolves.toBeUndefined();
  });

  it('short-circuits health questions without disclosing them to the provider', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '宝宝今天咳嗽怎么办？',
    });

    expect(provider.calls).toHaveLength(0);
    expect(result.reply).toContain('尚未启用');
    expect(result.replySource).toBe('legacy');
  });

  it('persists a fixed safe fallback when the provider fails', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider(true);
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排亲子阅读？',
    });

    expect(provider.calls).toHaveLength(1);
    expect(result.reply).toContain('暂时不可用');
    expect(result.replySource).toBe('legacy');
    expect(result).not.toHaveProperty('providerFallbackFailureCode');
    expect(result.reply).not.toContain('private upstream detail');
  });

  it('replaces an oversized generated answer with the provider fallback', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider(false, {
      ...safeDecision(),
      answer: {
        conclusion: '先从十分钟的活动开始。',
        explanation: '育'.repeat(8_000),
        actions: [],
        observe: [],
        escalation: null,
      },
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排亲子阅读？',
    });

    expect(provider.calls).toHaveLength(1);
    expect(result).toMatchObject({
      reply: '当前智能回答暂时不可用，已停止本次生成；请稍后重试。',
      replySource: 'legacy',
    });
    expect(result).not.toHaveProperty('providerFallbackFailureCode');
  });

  it('replays an existing encrypted turn without calling the provider again', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    const input = { principal: PRINCIPAL, requestId: REQUEST_ID, request: '怎么安排亲子游戏？' };

    const first = await conversation.store(input);
    const replay = await conversation.store(input);

    expect(first.replayed).toBe(false);
    expect(replay).toMatchObject({ reply: first.reply, replayed: true });
    expect(first.replySource).toBe('legacy');
    expect(replay.replySource).toBe('legacy');
    expect(first).not.toHaveProperty('providerFallbackFailureCode');
    expect(replay).not.toHaveProperty('providerFallbackFailureCode');
    expect(provider.calls).toHaveLength(1);
  });

  it('rejects inactive authority and conflicting input before provider work', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles();
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      generationProvider: provider,
    });
    turns.active = false;

    await expect(
      conversation.store({
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '怎么安排亲子游戏？',
      }),
    ).rejects.toBeInstanceOf(LocalPilotTurnAuthorityError);
    expect(provider.calls).toHaveLength(0);
    expect(childProfiles.calls).toHaveLength(0);

    turns.active = true;
    await turns.storeResolved({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '第一次输入',
      reply: '第一次回复',
    });
    await expect(
      conversation.store({
        principal: PRINCIPAL,
        requestId: REQUEST_ID,
        request: '不同的第二次输入',
      }),
    ).rejects.toBeInstanceOf(LocalPilotTurnReplayConflictError);
    expect(provider.calls).toHaveLength(0);
  });

  it('refuses an unapproved provider at composition time', () => {
    const turns = new MemoryAlphaTurns();
    const unapproved: GenerationProvider = {
      provider: 'unapproved-test',
      approvedForSensitiveData: false,
      descriptor: {
        provider: 'unapproved-test',
        model: 'test',
        modelVersion: 'test',
        region: 'test',
        retention: 'none',
        approvalPolicyId: 'missing',
      },
      async generateStructured() {
        throw new Error('must not run');
      },
    };
    expect(
      () =>
        new LocalRealTextAlphaConversation({
          turns,
          childProfiles: EMPTY_CHILD_PROFILES,
          asq3Reports: EMPTY_ASQ3_REPORTS,
          generationProvider: unapproved,
        }),
    ).toThrow(LocalRealTextAlphaConfigurationError);
  });

  it('requires an explicit child-profile read port at composition time', () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();

    expect(
      () =>
        new LocalRealTextAlphaConversation({
          turns,
          generationProvider: provider,
        } as never),
    ).toThrow(LocalRealTextAlphaConfigurationError);
  });

  it('requires an explicit exact ASQ-3 report read port at composition time', () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();

    expect(
      () =>
        new LocalRealTextAlphaConversation({
          turns,
          childProfiles: EMPTY_CHILD_PROFILES,
          generationProvider: provider,
        } as never),
    ).toThrow(LocalRealTextAlphaConfigurationError);
  });

  it('wires the reviewed OpenAI adapter without changing family-sensitive classification', async () => {
    const turns = new MemoryAlphaTurns();
    let requestBody: unknown;
    const fetcher: OpenAIResponsesFetch = vi.fn(
      async (
        _endpoint: Parameters<OpenAIResponsesFetch>[0],
        init: Parameters<OpenAIResponsesFetch>[1],
      ) => {
        requestBody = JSON.parse(init.body) as unknown;
        return new Response(
          JSON.stringify({
            id: 'resp_alpha_test_1',
            status: 'completed',
            model: OPENAI_SYNTHETIC_APPROVED_MODEL,
            output: [
              {
                type: 'message',
                content: [{ type: 'output_text', text: JSON.stringify(safeDecision()) }],
              },
            ],
            usage: { input_tokens: 20, output_tokens: 30, total_tokens: 50 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    );
    const config = loadConfig({
      NODE_ENV: 'development',
      PORT: String(LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.listen.port),
      PA_LOCAL_REAL_TEXT_ALPHA: 'true',
      PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/tmp/parenting-alpha-secrets',
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID:
        LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'eu-west-1',
      DATABASE_URL:
        'postgresql://parenting_alpha_runtime_v1:alpha@127.0.0.1:5432/parenting_alpha_v1',
      LOG_LEVEL: 'silent',
      GENERATION_PROVIDER: 'openai',
      GENERATION_PROVIDER_RETENTION: 'none',
      GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true',
      OCR_ENABLED: 'true',
      OCR_PROVIDER: 'local',
      OPENAI_API_KEY: 'test-only-openai-key',
      OPENAI_MODEL: LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
    });
    const conversation = createOpenAIAlphaConversationFromConfig({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      asq3Reports: EMPTY_ASQ3_REPORTS,
      config,
      testOnlyFetch: fetcher,
      testOnlyNow: () => 1_000,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '怎么安排十分钟的亲子游戏？',
    });

    expect(result.reply).toContain('搭积木');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(requestBody)).toContain('怎么安排十分钟的亲子游戏');
  });
});

function samePrincipal(left: LocalPilotTurnPrincipal, right: LocalPilotTurnPrincipal): boolean {
  return left.householdId === right.householdId && left.memberId === right.memberId;
}
