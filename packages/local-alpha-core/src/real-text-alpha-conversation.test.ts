import {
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
  LocalRealTextAlphaConfigurationError,
  LocalRealTextAlphaConversation,
  type GetConfirmedExactLocalRealTextAlphaAsq3ReportInput,
  type LocalRealTextAlphaAsq3Report,
  type LocalRealTextAlphaAsq3ReportStore,
  type LocalRealTextAlphaChildProfile,
  type LocalRealTextAlphaChildProfileStore,
  type LocalRealTextAlphaBoundGenerationProvider,
  type LocalRealTextAlphaHealthExam,
  type LocalRealTextAlphaHealthExamStore,
  type LocalRealTextAlphaTurnStore,
} from './real-text-alpha-conversation.js';

const PRINCIPAL = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-111111111111',
  memberId: '018f2b6c-7a00-7000-8000-222222222222',
});
const REQUEST_ID = '018f2b6c-7a00-7000-8000-333333333333';
const SECOND_REQUEST_ID = '018f2b6c-7a01-7000-8000-333333333333';
const CONFIGURATION_ID = '018f2b6c-7a00-8000-8000-555555555555';
const ASQ3_REPORT_ID = '018f2b6c-7a02-7000-8000-777777777777';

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

  constructor(readonly snapshot?: LocalRealTextAlphaHealthExam) {}

  async getLatestConfirmed(
    principal: LocalPilotTurnPrincipal,
  ): Promise<LocalRealTextAlphaHealthExam | undefined> {
    this.calls.push(principal);
    return this.snapshot;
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

function confirmedAsq3Report(version = 2): LocalRealTextAlphaAsq3Report {
  return Object.freeze({
    reportId: ASQ3_REPORT_ID,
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
  return Object.freeze({
    examId: '018f2b6c-7a03-7000-8000-888888888888',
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
    expect(provider.calls[0]?.promptTemplateVersion).toBe('6');
    expect(provider.calls[0]?.systemInstructions).toContain('observationAgeMonths');
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('2024-03-15');
    expect(childProfiles.calls).toEqual([PRINCIPAL]);
    expect(LocalRealTextAlphaConversation.isBoundToChildProfiles(conversation, childProfiles)).toBe(
      true,
    );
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

  it('replaces an oversized generated reply with a bounded local reply', async () => {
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
    expect(result.reply).toBe(LOCAL_REAL_TEXT_ALPHA_OVERSIZED_REPLY);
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
