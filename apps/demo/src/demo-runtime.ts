import { createHash, randomBytes, randomUUID } from 'node:crypto';

import {
  InMemoryApplicationState,
  InMemoryChannelIdentityDirectory,
  TrustedTextRuntime,
  classifyAgentIntents,
  primaryIntent,
  renderAgentDecision,
  type AgentContext,
} from '@parenting-assistant/agent';
import {
  InMemoryInboundEventStore,
  InMemoryMockTransport,
  InMemoryOutboundLedger,
  MOCK_SIGNATURE_HEADERS,
  MockChannelAdapter,
  acceptTextWebhook,
  createMockWebhookSignature,
  type ChannelSendResult,
  type OutboundSendRequest,
} from '@parenting-assistant/channels';
import {
  AgentDecisionSchema,
  OpaqueIdSchema,
  type AgentIntent,
  type RiskLevel,
} from '@parenting-assistant/contracts';
import type { HouseholdMembership, HouseholdRole } from '@parenting-assistant/domain';
import { MockGenerationProvider } from '@parenting-assistant/providers';
import { SYNTHETIC_CHANNEL_IDENTITIES, SYNTHETIC_IDS } from '@parenting-assistant/testkit';

export const DEMO_ACTORS = ['husband', 'wife', 'unbound'] as const;
export type DemoActorId = (typeof DEMO_ACTORS)[number];
export type DemoProviderMode = 'normal' | 'failure';

export type DemoHistoryItem = Readonly<{
  id: string;
  actor: DemoActorId;
  direction: 'user' | 'assistant';
  text: string;
  tone: 'normal' | 'safety' | 'error';
  createdAt: string;
}>;

export type DemoState = Readonly<{
  actor: Readonly<{
    id: DemoActorId;
    label: string;
    status: 'active' | 'revoked' | 'unbound';
    roles: readonly string[];
  }>;
  access: Readonly<{
    familyStateVisible: boolean;
    reviewQueueVisible: boolean;
  }>;
  history: readonly DemoHistoryItem[];
  family: Readonly<{
    dailyEvents: readonly Readonly<{
      id: string;
      summary: string;
      visibility: 'household_shared';
    }>[];
    reviewCandidates: readonly Readonly<{
      id: string;
      category: string;
      summary: string;
      status: 'pending';
      requiredRole: 'family_steward';
    }>[];
    counts: Readonly<{
      dailyEvents: number;
      reviewCandidates: number;
      safetyAudits: number;
      inboundEvents: number;
      outboundMessages: number;
    }>;
  }>;
  diagnostics: Readonly<{ modelCalls: number }>;
}>;

export type DemoMessageResult = Readonly<{
  eventId: string;
  callbackDuplicate: boolean;
  processingDuplicate: boolean;
  reply: string;
  ok: boolean;
  intent?: AgentIntent;
  riskLevel?: RiskLevel;
  safetyRoute:
    | 'emergency'
    | 'urgent'
    | 'prohibited_capability'
    | 'health_disabled'
    | 'conservative_fallback'
    | 'continue';
  triggerCodes: readonly string[];
  deliveryOutcome: 'sent' | 'retry_scheduled' | 'permanent_failure' | 'skipped';
  deliveryStatus: 'pending' | 'leased' | 'retry_scheduled' | 'sent' | 'permanent_failure';
  appliedDailyEvents: number;
  appliedReviewCandidates: number;
  modelCalls: number;
}>;

export type SubmitDemoMessageInput = Readonly<{
  actor: DemoActorId;
  text: string;
  eventId?: string;
  providerMode?: DemoProviderMode;
}>;

export class DemoEventConflictError extends Error {
  readonly code = 'DEMO_EVENT_CONFLICT';

  constructor() {
    super('Synthetic event input conflicts with its first accepted value');
    this.name = 'DemoEventConflictError';
  }
}

type StoredRequestClaim = Readonly<{
  actor: DemoActorId;
  text: string;
  providerMode: DemoProviderMode;
}>;

type StoredMessage = Readonly<{
  result: DemoMessageResult;
}>;

const ACCOUNT_ID = 'synthetic-demo-account';
const HUSBAND_ROLES = ['system_admin', 'co_guardian'] as const;
const WIFE_ROLES = ['family_steward', 'co_guardian'] as const;

export class LocalSyntheticDemo {
  readonly #now: () => Date;
  readonly #secret: string;
  readonly #transport: RecordingMockTransport;
  readonly #adapter: MockChannelAdapter;
  readonly #identities: InMemoryChannelIdentityDirectory;
  readonly #runtime: TrustedTextRuntime;
  readonly #history: DemoHistoryItem[] = [];
  readonly #claims = new Map<string, StoredRequestClaim>();
  readonly #messages = new Map<string, StoredMessage>();
  #activeProviderMode: DemoProviderMode = 'normal';
  #modelCalls = 0;

  constructor(options: Readonly<{ now?: () => Date }> = {}) {
    this.#now = options.now ?? (() => new Date());
    this.#secret = randomBytes(32).toString('base64url');
    this.#transport = new RecordingMockTransport();
    this.#adapter = new MockChannelAdapter({
      secret: this.#secret,
      accountId: ACCOUNT_ID,
      now: this.#now,
      transport: this.#transport,
    });
    this.#identities = new InMemoryChannelIdentityDirectory();
    this.#bindSyntheticActors();

    const applicationState = new InMemoryApplicationState();
    const inboundStore = new InMemoryInboundEventStore({ now: this.#now });
    const outboundLedger = new InMemoryOutboundLedger({ now: this.#now });
    const provider = new MockGenerationProvider(({ userInput }) => {
      this.#modelCalls += 1;
      if (this.#activeProviderMode === 'failure') {
        throw new Error('Synthetic provider failure');
      }
      const intent = primaryIntent(classifyAgentIntents(userInput));
      const answer =
        userInput.trim() === '宝宝多大开始刷牙？'
          ? {
              conclusion: '合成预设：可以从第一颗乳牙萌出后开始清洁。',
              explanation: '这是本地验收用的固定文字，不是实时模型生成或个体化专业建议。',
              actions: ['使用儿童软毛小头牙刷轻柔清洁', '每天早晚各进行一次合成流程演示'],
              observe: [],
            }
          : {
              conclusion: '这是本地合成体验环境的模拟回答。',
              explanation: '当前回复只用于验证产品流程，不代表真实医疗建议或外部模型结果。',
              actions: ['继续使用合成内容检查交互和权限边界'],
              observe: [],
            };
      return AgentDecisionSchema.parse({
        schemaVersion: '1',
        intent,
        riskLevel: 'non_health',
        answer,
        citations: [],
        proposedRecords: [],
        proposedReviewItems: [],
      });
    });
    this.#runtime = new TrustedTextRuntime({
      generationProvider: provider,
      healthAnswersEnabled: false,
      inboundStore,
      outboundLedger,
      identityDirectory: this.#identities,
      applicationState,
      outboundDeliveryEnabled: true,
      now: this.#now,
    });
  }

  async submit(input: SubmitDemoMessageInput): Promise<DemoMessageResult> {
    const eventId = input.eventId ?? `demo-${randomUUID()}`;
    const providerMode = input.providerMode ?? 'normal';
    const claim = Object.freeze({ actor: input.actor, text: input.text, providerMode });
    const priorClaim = this.#claims.get(eventId);
    if (priorClaim !== undefined && !sameClaim(priorClaim, claim)) {
      throw new DemoEventConflictError();
    }

    const receivedAt = validNow(this.#now);
    const rawBody = JSON.stringify({
      event_id: eventId,
      account_id: ACCOUNT_ID,
      user_id: externalUserId(input.actor),
      type: 'text',
      text: input.text,
    });
    const timestamp = String(Math.floor(receivedAt.valueOf() / 1_000));
    const nonce = `demo-${randomUUID()}`;
    const accepted = await acceptTextWebhook({
      adapter: this.#adapter,
      store: this.#runtime.inboundStore,
      request: {
        rawBody,
        receivedAt,
        headers: {
          [MOCK_SIGNATURE_HEADERS.timestamp]: timestamp,
          [MOCK_SIGNATURE_HEADERS.nonce]: nonce,
          [MOCK_SIGNATURE_HEADERS.signature]: createMockWebhookSignature(
            this.#secret,
            timestamp,
            nonce,
            rawBody,
          ),
        },
      },
    });
    this.#claims.set(eventId, claim);

    const priorStored = this.#messages.get(eventId);
    const auditCountBefore = this.#runtime.applicationState.listSafetyAudits().length;
    const modelCallsBefore = this.#modelCalls;
    this.#activeProviderMode = providerMode;
    let processed;
    try {
      processed = await this.#runtime.processInboundJob(accepted.outboxJob);
    } finally {
      this.#activeProviderMode = 'normal';
    }
    const audits = this.#runtime.applicationState.listSafetyAudits();
    const newAudit =
      !processed.duplicate && audits.length === auditCountBefore + 1 ? audits.at(-1) : undefined;
    const safetyRoute = processed.duplicate ? priorStored?.result.safetyRoute : newAudit?.route;
    const triggerCodes = processed.duplicate
      ? priorStored?.result.triggerCodes
      : newAudit?.triggerCodes;
    if (safetyRoute === undefined || triggerCodes === undefined) {
      throw new Error('Synthetic safety audit did not converge');
    }

    const delivery = await this.#runtime.deliver(
      this.#adapter,
      processed.outboundJob,
      'development',
    );
    const outboundMessageId = processed.outboundJob.payload.outboundMessageId;
    const ledgerRecord = this.#runtime.outboundLedger.getRecord(outboundMessageId);
    if (ledgerRecord === undefined) {
      throw new Error('Synthetic outbound ledger did not converge');
    }
    const reply =
      this.#transport.getReply(outboundMessageId) ?? renderResponseFallback(processed.response);
    const responseDetails = processed.response.ok
      ? {
          intent: processed.response.decision.intent,
          riskLevel: processed.response.decision.riskLevel,
        }
      : {};
    const result: DemoMessageResult = Object.freeze({
      eventId,
      callbackDuplicate: accepted.duplicate,
      processingDuplicate: processed.duplicate,
      reply,
      ok: processed.response.ok,
      ...responseDetails,
      safetyRoute,
      triggerCodes: Object.freeze([...triggerCodes]),
      deliveryOutcome: delivery.outcome,
      deliveryStatus: ledgerRecord.status,
      appliedDailyEvents: processed.duplicate ? 0 : processed.appliedDailyEvents,
      appliedReviewCandidates: processed.duplicate ? 0 : processed.appliedReviewCandidates,
      modelCalls: this.#modelCalls - modelCallsBefore,
    });

    if (priorStored === undefined) {
      this.#messages.set(eventId, { result });
      this.#appendHistory(input.actor, input.text, reply, result, providerMode);
    }
    return result;
  }

  revokeHusband(): void {
    this.#identities.revoke(
      this.#adapter.channel,
      ACCOUNT_ID,
      SYNTHETIC_CHANNEL_IDENTITIES.husband,
    );
  }

  state(actor: DemoActorId): DemoState {
    const resolved = this.#identities.resolve(
      this.#adapter.channel,
      ACCOUNT_ID,
      externalUserId(actor),
    );
    const status =
      actor === 'unbound'
        ? 'unbound'
        : resolved?.membership.status === 'active'
          ? 'active'
          : resolved?.membership.status === 'revoked'
            ? 'revoked'
            : 'unbound';
    const roles = status === 'unbound' ? [] : [...(resolved?.membership.roles ?? [])];
    const active = status === 'active';
    const reviewVisible = active && roles.includes('family_steward');
    const dailyEvents = this.#runtime.applicationState.listDailyEvents();
    const reviewCandidates = this.#runtime.applicationState.listReviewCandidates();
    const actorAcceptedEvents = [...this.#claims.values()].filter(
      (claim) => claim.actor === actor,
    ).length;
    const actorResults = [...this.#messages.entries()]
      .filter(([eventId]) => this.#claims.get(eventId)?.actor === actor)
      .map(([, message]) => message.result);

    return {
      actor: {
        id: actor,
        label: actorLabel(actor),
        status,
        roles,
      },
      access: {
        familyStateVisible: active,
        reviewQueueVisible: reviewVisible,
      },
      history:
        status !== 'revoked'
          ? this.#history.filter((item) => item.actor === actor).map((item) => ({ ...item }))
          : [],
      family: {
        dailyEvents: active
          ? dailyEvents.map((event) => ({
              id: publicStateId('daily', event.inboundEventId),
              summary: dailyEventSummary(event.content),
              visibility: 'household_shared' as const,
            }))
          : [],
        reviewCandidates: reviewVisible
          ? reviewCandidates.map((candidate) => ({
              id: publicStateId(
                'review',
                `${candidate.inboundEventId}:${candidate.category}:${reviewSummary(candidate.proposedValue)}`,
              ),
              category: candidate.category,
              summary: reviewSummary(candidate.proposedValue),
              status: 'pending' as const,
              requiredRole: 'family_steward' as const,
            }))
          : [],
        counts: active
          ? {
              dailyEvents: dailyEvents.length,
              reviewCandidates: reviewVisible ? reviewCandidates.length : 0,
              safetyAudits: actorResults.length,
              inboundEvents: actorAcceptedEvents,
              outboundMessages: actorResults.length,
            }
          : {
              dailyEvents: 0,
              reviewCandidates: 0,
              safetyAudits: 0,
              inboundEvents: 0,
              outboundMessages: 0,
            },
      },
      diagnostics: {
        modelCalls: active
          ? actorResults.reduce((total, result) => total + result.modelCalls, 0)
          : 0,
      },
    };
  }

  #bindSyntheticActors(): void {
    this.#identities.bind(this.#adapter.channel, ACCOUNT_ID, SYNTHETIC_CHANNEL_IDENTITIES.husband, {
      membership: membership(SYNTHETIC_IDS.husband, HUSBAND_ROLES),
      context: actorContext('husband'),
    });
    this.#identities.bind(this.#adapter.channel, ACCOUNT_ID, SYNTHETIC_CHANNEL_IDENTITIES.wife, {
      membership: membership(SYNTHETIC_IDS.wife, WIFE_ROLES),
      context: actorContext('wife'),
    });
  }

  #appendHistory(
    actor: DemoActorId,
    inputText: string,
    reply: string,
    result: DemoMessageResult,
    providerMode: DemoProviderMode,
  ): void {
    const now = validNow(this.#now).toISOString();
    this.#history.push(
      {
        id: `history-${randomUUID()}`,
        actor,
        direction: 'user',
        text: inputText,
        tone: 'normal',
        createdAt: now,
      },
      {
        id: `history-${randomUUID()}`,
        actor,
        direction: 'assistant',
        text: reply,
        tone:
          !result.ok || providerMode === 'failure'
            ? 'error'
            : result.safetyRoute === 'continue'
              ? 'normal'
              : 'safety',
        createdAt: now,
      },
    );
  }
}

class RecordingMockTransport extends InMemoryMockTransport {
  readonly #replies = new Map<string, string>();

  override async send(request: OutboundSendRequest): Promise<ChannelSendResult> {
    if (request.text !== undefined) this.#replies.set(request.outboundMessageId, request.text);
    return await super.send(request);
  }

  getReply(outboundMessageId: string): string | undefined {
    return this.#replies.get(outboundMessageId);
  }
}

function membership(memberId: string, roles: readonly HouseholdRole[]): HouseholdMembership {
  return {
    householdId: OpaqueIdSchema.parse(SYNTHETIC_IDS.household),
    memberId: OpaqueIdSchema.parse(memberId),
    status: 'active',
    roles: [...roles],
  };
}

function actorContext(actor: 'husband' | 'wife'): AgentContext {
  return {
    confirmedChildFacts: { ageMonths: 24 },
    recentSharedEvents: [],
    memberPrivatePreferences: { syntheticPreference: `${actor}-private-context` },
    allowedSourceIds: [],
  };
}

function externalUserId(actor: DemoActorId): string {
  return SYNTHETIC_CHANNEL_IDENTITIES[actor];
}

function actorLabel(actor: DemoActorId): string {
  switch (actor) {
    case 'husband':
      return '爸爸（合成）';
    case 'wife':
      return '妈妈（合成）';
    case 'unbound':
      return '未绑定访客（合成）';
  }
}

function sameClaim(left: StoredRequestClaim, right: StoredRequestClaim): boolean {
  return (
    left.actor === right.actor &&
    left.text === right.text &&
    left.providerMode === right.providerMode
  );
}

function renderResponseFallback(
  response: Awaited<ReturnType<TrustedTextRuntime['processInboundJob']>>['response'],
): string {
  if (response.ok) return renderAgentDecision(response.decision);
  if (response.error.code === 'unauthenticated') {
    return '当前微信身份尚未绑定到家庭，无法读取宝宝档案、计划或任何家庭信息。请通过有效邀请完成绑定。';
  }
  if (response.error.code === 'forbidden') {
    return '当前身份没有执行此操作的权限；系统未读取或披露相关家庭内容。';
  }
  return '当前请求暂时无法完成，未执行任何记录、计划或提醒操作。请稍后重试。';
}

function dailyEventSummary(content: Readonly<Record<string, unknown>>): string {
  const text = content['text'];
  return typeof text === 'string' && text.length > 0 ? text : '合成宝宝日常记录';
}

function reviewSummary(value: unknown): string {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const submittedText = (value as Readonly<Record<string, unknown>>)['submittedText'];
    if (typeof submittedText === 'string' && submittedText.length > 0) return submittedText;
  }
  return '待家庭主理人确认的合成候选';
}

function publicStateId(prefix: string, value: string): string {
  return `${prefix}-${createHash('sha256').update(value).digest('hex').slice(0, 20)}`;
}

function validNow(now: () => Date): Date {
  const value = now();
  if (Number.isNaN(value.valueOf())) throw new TypeError('Clock returned an invalid date');
  return value;
}
