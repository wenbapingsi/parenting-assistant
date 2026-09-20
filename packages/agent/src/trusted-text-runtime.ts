import {
  InMemoryInboundEventStore,
  InMemoryOutboundLedger,
  deliverOutboundJob,
  type ChannelAdapter,
  type ChannelRuntimeEnvironment,
  type MinimalInboundOutboxJob,
  type MinimalOutboundQueueJob,
  type PersistInboundResult,
  type StandardTextInboundEvent,
} from '@parenting-assistant/channels';
import {
  AssistRequestSchema,
  AssistResponseSchema,
  type AgentDecision,
  type AgentIntent,
  type AssistResponse,
  type JsonObject,
  type OpaqueId,
} from '@parenting-assistant/contracts';
import { isActiveMembership, type HouseholdMembership } from '@parenting-assistant/domain';
import type { GenerationProvider } from '@parenting-assistant/providers';
import type { SafetyAuditRecord } from '@parenting-assistant/safety';

import { classifyAgentIntents } from './intents.js';
import { orchestrateAssist, type AgentContext, type OrchestratorResult } from './orchestrator.js';
import { renderAgentDecision } from './render.js';
import { createUuidV7 } from './uuidv7.js';

const UNBOUND_HOUSEHOLD_ID = '018f2b6c-7a00-7000-8000-fffffffffff1';
const UNBOUND_MEMBER_ID = '018f2b6c-7a00-7000-8000-fffffffffff2';

export type ResolvedChannelIdentity = Readonly<{
  membership: HouseholdMembership;
  context: AgentContext;
}>;

function identityKey(channel: string, accountId: string, externalUserId: string): string {
  return `${channel}\u0000${accountId}\u0000${externalUserId}`;
}

export class InMemoryChannelIdentityDirectory {
  readonly #identities = new Map<string, ResolvedChannelIdentity>();

  bind(
    channel: string,
    accountId: string,
    externalUserId: string,
    identity: ResolvedChannelIdentity,
  ): void {
    if (!channel || !accountId || !externalUserId)
      throw new TypeError('Channel identity is incomplete');
    this.#identities.set(identityKey(channel, accountId, externalUserId), cloneIdentity(identity));
  }

  resolve(
    channel: string,
    accountId: string,
    externalUserId: string,
  ): ResolvedChannelIdentity | undefined {
    const identity = this.#identities.get(identityKey(channel, accountId, externalUserId));
    return identity ? cloneIdentity(identity) : undefined;
  }

  revoke(channel: string, accountId: string, externalUserId: string): boolean {
    const key = identityKey(channel, accountId, externalUserId);
    const identity = this.#identities.get(key);
    if (!identity) return false;
    this.#identities.set(key, {
      ...identity,
      membership: { ...identity.membership, status: 'revoked' },
    });
    return true;
  }
}

function cloneIdentity(identity: ResolvedChannelIdentity): ResolvedChannelIdentity {
  return {
    membership: { ...identity.membership, roles: [...identity.membership.roles] },
    context: {
      confirmedChildFacts: { ...identity.context.confirmedChildFacts },
      recentSharedEvents: identity.context.recentSharedEvents.map((event) => ({ ...event })),
      memberPrivatePreferences: { ...identity.context.memberPrivatePreferences },
      allowedSourceIds: [...identity.context.allowedSourceIds],
      ...(identity.context.selectedAsq3Report === undefined
        ? {}
        : {
            selectedAsq3Report: {
              questionnaireIntervalMonths:
                identity.context.selectedAsq3Report.questionnaireIntervalMonths,
              assessmentDate: identity.context.selectedAsq3Report.assessmentDate,
              domains: {
                communication: { ...identity.context.selectedAsq3Report.domains.communication },
                grossMotor: { ...identity.context.selectedAsq3Report.domains.grossMotor },
                fineMotor: { ...identity.context.selectedAsq3Report.domains.fineMotor },
                problemSolving: { ...identity.context.selectedAsq3Report.domains.problemSolving },
                personalSocial: { ...identity.context.selectedAsq3Report.domains.personalSocial },
              },
              notes: identity.context.selectedAsq3Report.notes,
            },
          }),
      ...(identity.context.latestConfirmedHealthExam === undefined
        ? {}
        : {
            latestConfirmedHealthExam: {
              examDate: identity.context.latestConfirmedHealthExam.examDate,
              ageMonths: identity.context.latestConfirmedHealthExam.ageMonths,
              measurements: { ...identity.context.latestConfirmedHealthExam.measurements },
            },
          }),
    },
  };
}

export type AppliedDailyEvent = Readonly<{
  inboundEventId: string;
  householdId: OpaqueId;
  memberId: OpaqueId;
  content: JsonObject;
  visibility: 'household_shared';
}>;

export type AppliedReviewCandidate = Readonly<{
  inboundEventId: string;
  householdId: OpaqueId;
  memberId: OpaqueId;
  category: string;
  requiredRole: 'family_steward';
  proposedValue: unknown;
}>;

export class InMemoryApplicationState {
  readonly #dailyEvents = new Map<string, AppliedDailyEvent>();
  readonly #reviews = new Map<string, AppliedReviewCandidate>();
  readonly #safetyAudits = new Map<string, SafetyAuditRecord>();

  applyDecision(
    inboundEventId: string,
    membership: HouseholdMembership,
    decision: AgentDecision,
    locallyClassifiedIntents: readonly AgentIntent[],
  ): Readonly<{ dailyEvents: number; reviewCandidates: number }> {
    let dailyEvents = 0;
    let reviewCandidates = 0;

    for (const [index, proposal] of decision.proposedRecords.entries()) {
      if (
        !locallyClassifiedIntents.includes('record') ||
        proposal.recordType !== 'daily_event' ||
        proposal.confirmationPolicy !== 'auto_apply' ||
        proposal.visibility !== 'household_shared'
      ) {
        continue;
      }
      const key = `${inboundEventId}:record:${index}`;
      if (!this.#dailyEvents.has(key)) {
        this.#dailyEvents.set(key, {
          inboundEventId,
          householdId: membership.householdId,
          memberId: membership.memberId,
          content: proposal.content,
          visibility: 'household_shared',
        });
        dailyEvents += 1;
      }
    }

    for (const [index, proposal] of decision.proposedReviewItems.entries()) {
      if (
        !locallyClassifiedIntents.includes('record') ||
        proposal.requiredRole !== 'family_steward' ||
        proposal.category === 'other'
      )
        continue;
      const key = `${inboundEventId}:review:${index}`;
      if (!this.#reviews.has(key)) {
        this.#reviews.set(key, {
          inboundEventId,
          householdId: membership.householdId,
          memberId: membership.memberId,
          category: proposal.category,
          requiredRole: proposal.requiredRole,
          proposedValue: proposal.proposedValue,
        });
        reviewCandidates += 1;
      }
    }

    return { dailyEvents, reviewCandidates };
  }

  recordSafetyAudit(inboundEventId: string, audit: SafetyAuditRecord): void {
    if (!this.#safetyAudits.has(inboundEventId)) this.#safetyAudits.set(inboundEventId, audit);
  }

  listDailyEvents(): readonly AppliedDailyEvent[] {
    return [...this.#dailyEvents.values()].map((event) => ({
      ...event,
      content: { ...event.content },
    }));
  }

  listReviewCandidates(): readonly AppliedReviewCandidate[] {
    return [...this.#reviews.values()].map((review) => ({ ...review }));
  }

  listSafetyAudits(): readonly SafetyAuditRecord[] {
    return [...this.#safetyAudits.values()].map((audit) => ({
      ...audit,
      triggerCodes: [...audit.triggerCodes],
      inputMetadata: { ...audit.inputMetadata },
    }));
  }
}

export type ProcessInboundResult = Readonly<{
  duplicate: boolean;
  response: AssistResponse;
  outboundJob: MinimalOutboundQueueJob;
  appliedDailyEvents: number;
  appliedReviewCandidates: number;
}>;

export type TrustedTextRuntimeOptions = Readonly<{
  generationProvider: GenerationProvider;
  healthAnswersEnabled?: boolean;
  inboundStore?: InMemoryInboundEventStore;
  outboundLedger?: InMemoryOutboundLedger;
  identityDirectory?: InMemoryChannelIdentityDirectory;
  applicationState?: InMemoryApplicationState;
  outboundDeliveryEnabled?: boolean;
  now?: () => Date;
}>;

type OutboundAuthorization = Readonly<{
  channel: string;
  accountId: string;
  externalUserId: string;
  householdId: HouseholdMembership['householdId'];
  memberId: HouseholdMembership['memberId'];
  roles: HouseholdMembership['roles'];
}>;

export class TrustedTextRuntime {
  readonly inboundStore: InMemoryInboundEventStore;
  readonly outboundLedger: InMemoryOutboundLedger;
  readonly identities: InMemoryChannelIdentityDirectory;
  readonly applicationState: InMemoryApplicationState;
  readonly #generationProvider: GenerationProvider;
  readonly #healthAnswersEnabled: boolean;
  readonly #outboundDeliveryEnabled: boolean;
  readonly #processed = new Map<string, ProcessInboundResult>();
  readonly #outboundAuthorizations = new Map<string, OutboundAuthorization | null>();
  readonly #now: () => Date;

  constructor(options: TrustedTextRuntimeOptions) {
    this.#generationProvider = options.generationProvider;
    this.#healthAnswersEnabled = options.healthAnswersEnabled ?? false;
    this.#outboundDeliveryEnabled = options.outboundDeliveryEnabled ?? false;
    const clockOptions = options.now === undefined ? {} : { now: options.now };
    this.inboundStore = options.inboundStore ?? new InMemoryInboundEventStore(clockOptions);
    this.outboundLedger = options.outboundLedger ?? new InMemoryOutboundLedger(clockOptions);
    this.identities = options.identityDirectory ?? new InMemoryChannelIdentityDirectory();
    this.applicationState = options.applicationState ?? new InMemoryApplicationState();
    this.#now = options.now ?? (() => new Date());
  }

  acceptInbound(event: StandardTextInboundEvent): PersistInboundResult {
    return this.inboundStore.persistTextEvent(event);
  }

  async processInboundJob(job: MinimalInboundOutboxJob): Promise<ProcessInboundResult> {
    const prior = this.#processed.get(job.id);
    if (prior) return cloneProcessResult(prior, true);

    const event = this.inboundStore.getEvent(job.payload.inboundEventId);
    if (!event) throw new Error('Inbound event does not exist');
    const message = this.inboundStore.readAuthorizedMessage(job.payload.messageId, {
      channel: event.channel,
      accountId: event.accountId,
      externalUserId: event.externalUserId,
    });
    if (!message) throw new Error('Authorized inbound message is unavailable');

    const identity = this.identities.resolve(event.channel, event.accountId, event.externalUserId);
    const request = AssistRequestSchema.parse({
      schemaVersion: '1',
      correlationId: createUuidV7(this.#now()),
      householdId: identity?.membership.householdId ?? UNBOUND_HOUSEHOLD_ID,
      memberId: identity?.membership.memberId ?? UNBOUND_MEMBER_ID,
      input: { text: message.normalizedText },
    });
    const context: AgentContext = identity?.context ?? {
      confirmedChildFacts: {},
      recentSharedEvents: [],
      memberPrivatePreferences: {},
      allowedSourceIds: [],
    };
    const orchestration: OrchestratorResult = await orchestrateAssist(
      { request, membership: identity?.membership, context },
      {
        generationProvider: this.#generationProvider,
        healthAnswersEnabled: this.#healthAnswersEnabled,
      },
    );
    this.applicationState.recordSafetyAudit(event.id, orchestration.safetyAudit);

    const identityIndependentSafetyResponse = isIdentityIndependentSafetyResponse(orchestration);
    const currentIdentity = this.identities.resolve(
      event.channel,
      event.accountId,
      event.externalUserId,
    );
    const identityStillAuthorized =
      identity !== undefined && sameActiveIdentity(identity, currentIdentity);
    const finalResponse =
      orchestration.response.ok && !identityIndependentSafetyResponse && !identityStillAuthorized
        ? authorizationChangedResponse(orchestration.response.correlationId)
        : orchestration.response;

    const applied =
      identityStillAuthorized && currentIdentity && finalResponse.ok
        ? this.applicationState.applyDecision(
            event.id,
            currentIdentity.membership,
            finalResponse.decision,
            classifyAgentIntents(message.normalizedText),
          )
        : { dailyEvents: 0, reviewCandidates: 0 };
    const outbound = this.outboundLedger.enqueueBusinessReply({
      adapterId: event.adapterId,
      sourceInboundEventId: event.id,
      replyPurpose: 'agent-final-response',
      accountId: event.accountId,
      externalUserId: event.externalUserId,
      kind: 'text',
      text: renderAssistResponse(finalResponse),
    });
    const outboundMessageId = outbound.queueJob.payload.outboundMessageId;
    this.#outboundAuthorizations.set(
      outboundMessageId,
      finalResponse.ok && !identityIndependentSafetyResponse && identityStillAuthorized
        ? {
            channel: event.channel,
            accountId: event.accountId,
            externalUserId: event.externalUserId,
            householdId: currentIdentity.membership.householdId,
            memberId: currentIdentity.membership.memberId,
            roles: [...currentIdentity.membership.roles],
          }
        : null,
    );
    const result: ProcessInboundResult = {
      duplicate: false,
      response: finalResponse,
      outboundJob: outbound.queueJob,
      appliedDailyEvents: applied.dailyEvents,
      appliedReviewCandidates: applied.reviewCandidates,
    };
    this.#processed.set(job.id, result);
    return cloneProcessResult(result, false);
  }

  async deliver(
    adapter: ChannelAdapter,
    job: MinimalOutboundQueueJob,
    environment: ChannelRuntimeEnvironment,
  ) {
    if (!this.#outboundDeliveryEnabled) {
      throw new Error('Outbound delivery is disabled');
    }
    if (environment === undefined) {
      throw new TypeError('Outbound delivery environment must be explicit');
    }
    const outboundMessageId = job.payload.outboundMessageId;
    if (!this.#outboundAuthorizations.has(outboundMessageId)) {
      throw new Error('Outbound message was not authorized by this runtime');
    }
    const authorization = this.#outboundAuthorizations.get(outboundMessageId);
    if (authorization && !this.#isOutboundAuthorizationCurrent(authorization)) {
      throw new Error('Outbound authorization is no longer active');
    }
    return deliverOutboundJob({
      ledger: this.outboundLedger,
      adapter,
      environment,
      job,
      workerId: 'trusted-text-worker',
      leaseMs: 30_000,
      now: this.#now,
    });
  }

  #isOutboundAuthorizationCurrent(authorization: OutboundAuthorization): boolean {
    const current = this.identities.resolve(
      authorization.channel,
      authorization.accountId,
      authorization.externalUserId,
    );
    if (!isActiveMembership(current?.membership)) return false;
    return (
      current.membership.householdId === authorization.householdId &&
      current.membership.memberId === authorization.memberId &&
      sameRoles(current.membership.roles, authorization.roles)
    );
  }
}

function sameActiveIdentity(
  expected: ResolvedChannelIdentity,
  current: ResolvedChannelIdentity | undefined,
): current is ResolvedChannelIdentity {
  if (!isActiveMembership(expected.membership) || !isActiveMembership(current?.membership)) {
    return false;
  }
  return (
    expected.membership.householdId === current.membership.householdId &&
    expected.membership.memberId === current.membership.memberId &&
    sameRoles(expected.membership.roles, current.membership.roles)
  );
}

function sameRoles(
  first: HouseholdMembership['roles'],
  second: HouseholdMembership['roles'],
): boolean {
  if (first.length !== second.length) return false;
  const secondRoles = new Set(second);
  return first.every((role) => secondRoles.has(role));
}

function isIdentityIndependentSafetyResponse(orchestration: OrchestratorResult): boolean {
  if (!orchestration.response.ok || orchestration.safetyEvaluation.response === undefined) {
    return false;
  }
  const decision = orchestration.response.decision;
  return (
    decision.proposedRecords.length === 0 &&
    decision.proposedPlan === undefined &&
    decision.proposedReviewItems.length === 0
  );
}

function authorizationChangedResponse(
  correlationId: AssistResponse['correlationId'],
): AssistResponse {
  return AssistResponseSchema.parse({
    schemaVersion: '1',
    correlationId,
    ok: false,
    error: {
      code: 'unauthenticated',
      message: 'Household authorization changed while the request was running',
      correlationId,
    },
  });
}

function renderAssistResponse(response: AssistResponse): string {
  if (response.ok) return renderAgentDecision(response.decision);
  if (response.error.code === 'unauthenticated') {
    return '当前微信身份尚未绑定到家庭，无法读取宝宝档案、计划或任何家庭信息。请通过有效邀请完成绑定。';
  }
  if (response.error.code === 'forbidden') {
    return '当前身份没有执行此操作的权限；系统未读取或披露相关家庭内容。';
  }
  return '当前请求暂时无法完成，未执行任何记录、计划或提醒操作。请稍后重试。';
}

function cloneProcessResult(
  result: ProcessInboundResult,
  duplicate: boolean,
): ProcessInboundResult {
  return {
    ...result,
    duplicate,
    outboundJob: { ...result.outboundJob, payload: { ...result.outboundJob.payload } },
  };
}
