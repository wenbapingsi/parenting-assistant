import {
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  type FindExactLocalPilotTurnInput,
  type ListRecentLocalPilotTurnsInput,
  type LocalPilotTurn,
  type LocalPilotTurnPrincipal,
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
  type GenerationRequest,
  type GenerationResult,
  type OpenAIResponsesFetch,
} from '@parenting-assistant/providers';
import { describe, expect, it, vi } from 'vitest';

import { createOpenAIAlphaConversationFromConfig } from './openai-alpha-conversation.js';
import {
  LOCAL_REAL_TEXT_ALPHA_OVERSIZED_REPLY,
  LOCAL_REAL_TEXT_ALPHA_RECENT_TURN_LIMIT,
  LocalRealTextAlphaConfigurationError,
  LocalRealTextAlphaConversation,
  type LocalRealTextAlphaChildProfile,
  type LocalRealTextAlphaChildProfileStore,
  type LocalRealTextAlphaTurnStore,
} from './real-text-alpha-conversation.js';

const PRINCIPAL = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-111111111111',
  memberId: '018f2b6c-7a00-7000-8000-222222222222',
});
const REQUEST_ID = '018f2b6c-7a00-7000-8000-333333333333';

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
  readonly provider = 'alpha-approved-test';
  readonly approvedForSensitiveData = true;
  readonly descriptor = Object.freeze({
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
    private readonly decision: ReturnType<typeof safeDecision> = safeDecision(),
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

class MemoryAlphaTurns implements LocalRealTextAlphaTurnStore {
  active = true;
  readonly turns: StoredLocalPilotTurn[] = [];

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

  async storeResolved(input: StoreResolvedLocalPilotTurnInput): Promise<StoredLocalPilotTurn> {
    if (!this.active) throw new LocalPilotTurnAuthorityError();
    const existing = await this.findExact(input);
    if (existing !== undefined) {
      if (existing.request !== input.request) throw new LocalPilotTurnReplayConflictError();
      return Object.freeze({ ...existing, replayed: true });
    }
    const stored = Object.freeze({
      turnId: input.requestId,
      requestId: input.requestId,
      householdId: input.principal.householdId,
      memberId: input.principal.memberId,
      visibility: 'member_private' as const,
      request: input.request,
      reply: input.reply,
      createdAt: new Date(1_700_000_000_000 + this.turns.length).toISOString(),
      replayed: false,
    });
    this.turns.push(stored);
    return stored;
  }
}

class MemoryAlphaChildProfiles implements LocalRealTextAlphaChildProfileStore {
  readonly calls: LocalPilotTurnPrincipal[] = [];

  constructor(readonly snapshot?: LocalRealTextAlphaChildProfile) {}

  async getConfirmed(
    principal: LocalPilotTurnPrincipal,
  ): Promise<LocalRealTextAlphaChildProfile | undefined> {
    this.calls.push(principal);
    return this.snapshot;
  }
}

const EMPTY_CHILD_PROFILES = new MemoryAlphaChildProfiles();

describe('product-first local real-text alpha core conversation', () => {
  it('accepts arbitrary non-health text and sends it as family-sensitive input', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      generationProvider: provider,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '  今天下雨，怎么安排一个简单的亲子游戏？  ',
    });

    expect(result.request).toBe('今天下雨，怎么安排一个简单的亲子游戏？');
    expect(result.reply).toContain('搭积木');
    expect(result.replySource).toBe('provider');
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.classification).toBe('family_sensitive');
    expect(provider.calls[0]?.userInput).toBe(result.request);
  });

  it('projects only confirmed child facts and derives age in UTC calendar months', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles({
      version: 3,
      status: 'confirmed',
      profile: {
        nickname: '豆豆',
        birthDate: '2024-03-15',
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
      interests: '积木、绘本',
      routineNotes: '通常在午饭后午睡。',
    });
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
        interests: ['尚未确认的兴趣'],
        routineNotes: '尚未确认的作息',
      },
      updatedAt: '2026-09-01T01:00:00.000Z',
    });
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles,
      generationProvider: provider,
      now: () => new Date('2026-09-14T00:00:00.000Z'),
    });

    await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排亲子阅读？',
    });

    expect(provider.calls[0]?.context['confirmedChildFacts']).toEqual({});
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('尚未确认');
  });

  it('fails closed before provider disclosure when a confirmed birth date is not usable', async () => {
    const turns = new MemoryAlphaTurns();
    const childProfiles = new MemoryAlphaChildProfiles({
      version: 1,
      status: 'confirmed',
      profile: {
        nickname: '豆豆',
        birthDate: '2027-01-01',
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

  it('short-circuits health questions without disclosing them to the provider', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider();
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      generationProvider: provider,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '宝宝今天咳嗽怎么办？',
    });

    expect(provider.calls).toHaveLength(0);
    expect(result.reply).toContain('尚未启用');
    expect(result.replySource).toBe('local_safety');
  });

  it('persists a fixed safe fallback when the provider fails', async () => {
    const turns = new MemoryAlphaTurns();
    const provider = new ApprovedTestProvider(true);
    const conversation = new LocalRealTextAlphaConversation({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
      generationProvider: provider,
    });

    const result = await conversation.store({
      principal: PRINCIPAL,
      requestId: REQUEST_ID,
      request: '今天怎么安排亲子阅读？',
    });

    expect(provider.calls).toHaveLength(1);
    expect(result.reply).toContain('暂时不可用');
    expect(result.replySource).toBe('provider_fallback');
    expect(result.providerFallbackFailureCode).toBe('upstream_unavailable');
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
      generationProvider: provider,
    });
    const input = { principal: PRINCIPAL, requestId: REQUEST_ID, request: '怎么安排亲子游戏？' };

    const first = await conversation.store(input);
    const replay = await conversation.store(input);

    expect(first.replayed).toBe(false);
    expect(replay).toMatchObject({ reply: first.reply, replayed: true });
    expect(first.replySource).toBe('provider');
    expect(replay.replySource).toBe('stored_replay');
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
      OPENAI_API_KEY: 'test-only-openai-key',
      OPENAI_MODEL: LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
    });
    const conversation = createOpenAIAlphaConversationFromConfig({
      turns,
      childProfiles: EMPTY_CHILD_PROFILES,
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
