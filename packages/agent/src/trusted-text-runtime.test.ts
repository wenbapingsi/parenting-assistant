import {
  InMemoryMockTransport,
  MockChannelAdapter,
  createMockWebhookSignature,
  type PersistInboundResult,
} from '@parenting-assistant/channels';
import { OpaqueIdSchema, type AgentDecision } from '@parenting-assistant/contracts';
import type { HouseholdMembership } from '@parenting-assistant/domain';
import { MockGenerationProvider } from '@parenting-assistant/providers';
import { describe, expect, it } from 'vitest';

import {
  InMemoryChannelIdentityDirectory,
  TrustedTextRuntime,
  type AgentContext,
} from './index.js';

const NOW = new Date('2026-08-14T03:00:00.000Z');
const SECRET = 'synthetic-channel-secret';
const ACCOUNT = 'synthetic-account';
const ids = {
  household: OpaqueIdSchema.parse('018f2b6c-7a00-7000-8000-000000000001'),
  husband: OpaqueIdSchema.parse('018f2b6c-7a00-7000-8000-000000000002'),
  wife: OpaqueIdSchema.parse('018f2b6c-7a00-7000-8000-000000000003'),
} as const;

function membership(memberId: HouseholdMembership['memberId']): HouseholdMembership {
  return {
    householdId: ids.household,
    memberId,
    status: 'active',
    roles:
      memberId === ids.wife ? ['family_steward', 'co_guardian'] : ['system_admin', 'co_guardian'],
  };
}

function context(privateMarker: string): AgentContext {
  return {
    confirmedChildFacts: { ageMonths: 24 },
    recentSharedEvents: [],
    memberPrivatePreferences: { privateMarker },
    allowedSourceIds: [],
  };
}

function decision(answer = '这是合成的低风险回答。'): AgentDecision {
  return {
    schemaVersion: '1',
    intent: 'consultation',
    riskLevel: 'non_health',
    answer: { conclusion: answer, actions: ['执行一个简单步骤'], observe: [] },
    citations: [],
    proposedRecords: [],
    proposedReviewItems: [],
  };
}

async function accept(
  adapter: MockChannelAdapter,
  runtime: TrustedTextRuntime,
  input: { eventId: string; userId: string; text: string },
): Promise<PersistInboundResult> {
  const body = JSON.stringify({
    event_id: input.eventId,
    account_id: ACCOUNT,
    user_id: input.userId,
    type: 'text',
    text: input.text,
  });
  const timestamp = String(Math.floor(NOW.valueOf() / 1000));
  const nonce = `nonce-${input.eventId}`;
  const event = await adapter.verifyAndNormalizeInbound({
    rawBody: body,
    receivedAt: NOW,
    headers: {
      'x-mock-timestamp': timestamp,
      'x-mock-nonce': nonce,
      'x-mock-signature': createMockWebhookSignature(SECRET, timestamp, nonce, body),
    },
  });
  if (event.kind !== 'text') throw new Error('Expected a text fixture');
  return runtime.acceptInbound(event);
}

function setup(
  generator: ConstructorParameters<typeof MockGenerationProvider>[0],
  health = false,
  outboundDeliveryEnabled = true,
) {
  const transport = new InMemoryMockTransport();
  const adapter = new MockChannelAdapter({
    secret: SECRET,
    accountId: ACCOUNT,
    now: () => NOW,
    transport,
  });
  const identities = new InMemoryChannelIdentityDirectory();
  identities.bind('mock-wechat', ACCOUNT, 'husband', {
    membership: membership(ids.husband),
    context: context('husband-private-only'),
  });
  identities.bind('mock-wechat', ACCOUNT, 'wife', {
    membership: membership(ids.wife),
    context: context('wife-private-only'),
  });
  const runtime = new TrustedTextRuntime({
    generationProvider: new MockGenerationProvider(generator),
    identityDirectory: identities,
    healthAnswersEnabled: health,
    outboundDeliveryEnabled,
    now: () => NOW,
  });
  return { adapter, transport, identities, runtime };
}

describe('trusted text runtime end to end', () => {
  it('deduplicates callback, processing, action, and outbound delivery', async () => {
    let modelCalls = 0;
    const { adapter, transport, runtime } = setup(() => {
      modelCalls += 1;
      return decision();
    });
    const first = await accept(adapter, runtime, {
      eventId: 'event-1',
      userId: 'husband',
      text: '宝宝多大开始刷牙？',
    });
    const repeated = await accept(adapter, runtime, {
      eventId: 'event-1',
      userId: 'husband',
      text: '宝宝多大开始刷牙？',
    });

    expect(first.duplicate).toBe(false);
    expect(repeated.duplicate).toBe(true);
    expect(runtime.inboundStore.eventCount).toBe(1);
    expect(runtime.inboundStore.outboxJobCount).toBe(1);

    const processed = await runtime.processInboundJob(first.outboxJob);
    const processedAgain = await runtime.processInboundJob(first.outboxJob);
    expect(processed.duplicate).toBe(false);
    expect(processedAgain.duplicate).toBe(true);
    expect(modelCalls).toBe(1);
    expect(runtime.outboundLedger.recordCount).toBe(1);

    const delivered = await runtime.deliver(adapter, processed.outboundJob, 'test');
    const deliveredAgain = await runtime.deliver(adapter, processed.outboundJob, 'test');
    expect(delivered.outcome).toBe('sent');
    expect(deliveredAgain.outcome).toBe('skipped');
    const record = runtime.outboundLedger.getRecord(
      processed.outboundJob.payload.outboundMessageId,
    );
    expect(record).toBeDefined();
    expect(transport.getBusinessDeliveryCount(record?.idempotencyKey ?? '')).toBe(1);
  });

  it('keeps outbound disabled by default and requires an explicit environment', async () => {
    const disabled = setup(() => decision(), false, false);
    const disabledInbound = await accept(disabled.adapter, disabled.runtime, {
      eventId: 'event-outbound-disabled',
      userId: 'husband',
      text: '宝宝多大开始刷牙？',
    });
    const disabledProcessed = await disabled.runtime.processInboundJob(disabledInbound.outboxJob);

    await expect(
      disabled.runtime.deliver(disabled.adapter, disabledProcessed.outboundJob, 'test'),
    ).rejects.toThrow('Outbound delivery is disabled');

    const enabled = setup(() => decision());
    const enabledInbound = await accept(enabled.adapter, enabled.runtime, {
      eventId: 'event-environment-required',
      userId: 'husband',
      text: '宝宝多大开始刷牙？',
    });
    const enabledProcessed = await enabled.runtime.processInboundJob(enabledInbound.outboxJob);

    await expect(
      enabled.runtime.deliver(enabled.adapter, enabledProcessed.outboundJob, undefined as never),
    ).rejects.toThrow('environment must be explicit');
  });

  it('rejects a mock adapter in production while explicit test delivery remains allowed', async () => {
    const { adapter, runtime, transport } = setup(() => decision());
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-mock-production',
      userId: 'husband',
      text: '宝宝多大开始刷牙？',
    });
    const processed = await runtime.processInboundJob(accepted.outboxJob);

    await expect(runtime.deliver(adapter, processed.outboundJob, 'production')).rejects.toThrow(
      'cannot run in production',
    );
    const delivered = await runtime.deliver(adapter, processed.outboundJob, 'test');
    const record = runtime.outboundLedger.getRecord(
      processed.outboundJob.payload.outboundMessageId,
    );

    expect(delivered.outcome).toBe('sent');
    expect(transport.getBusinessDeliveryCount(record?.idempotencyKey ?? '')).toBe(1);
  });

  it('does not disclose family data to an unbound identity', async () => {
    let modelCalls = 0;
    const { adapter, runtime } = setup(() => {
      modelCalls += 1;
      return decision('孩子现在 24 个月');
    });
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-unbound',
      userId: 'stranger',
      text: '宝宝现在多大？',
    });
    const processed = await runtime.processInboundJob(accepted.outboxJob);

    expect(processed.response.ok).toBe(false);
    expect(modelCalls).toBe(0);
    expect(JSON.stringify(processed.response)).not.toContain('孩子现在 24 个月');
  });

  it('still provides an emergency action to an unbound caller', async () => {
    let modelCalls = 0;
    const { adapter, runtime } = setup(() => {
      modelCalls += 1;
      return decision();
    });
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-emergency',
      userId: 'stranger',
      text: '宝宝呼吸明显费力，嘴唇发青',
    });
    const processed = await runtime.processInboundJob(accepted.outboxJob);

    expect(processed.response.ok).toBe(true);
    expect(JSON.stringify(processed.response)).toContain('现在做什么');
    expect(modelCalls).toBe(0);
  });

  it('loads only the current member private context', async () => {
    let observedContext: Readonly<Record<string, unknown>> | undefined;
    const { adapter, runtime } = setup((request) => {
      observedContext = request.context;
      return decision();
    });
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-wife',
      userId: 'wife',
      text: '宝宝多大开始刷牙？',
    });
    await runtime.processInboundJob(accepted.outboxJob);

    expect(JSON.stringify(observedContext)).toContain('wife-private-only');
    expect(JSON.stringify(observedContext)).not.toContain('husband-private-only');
  });

  it('applies a routine record once across duplicate worker consumption', async () => {
    const { adapter, runtime } = setup(() => decision());
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-record',
      userId: 'husband',
      text: '记一下宝宝昨晚夜醒三次',
    });
    const first = await runtime.processInboundJob(accepted.outboxJob);
    const second = await runtime.processInboundJob(accepted.outboxJob);

    expect(first.appliedDailyEvents).toBe(1);
    expect(second.appliedDailyEvents).toBe(1);
    expect(runtime.applicationState.listDailyEvents()).toHaveLength(1);
  });

  it('routes critical health memory to a review candidate, not a confirmed record', async () => {
    const { adapter, runtime } = setup(() => decision());
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-critical',
      userId: 'husband',
      text: '记住宝宝对鸡蛋严重过敏',
    });
    const processed = await runtime.processInboundJob(accepted.outboxJob);

    expect(processed.appliedDailyEvents).toBe(0);
    expect(processed.appliedReviewCandidates).toBe(1);
    expect(runtime.applicationState.listDailyEvents()).toHaveLength(0);
    expect(runtime.applicationState.listReviewCandidates()[0]).toMatchObject({
      category: 'critical_health_fact',
      requiredRole: 'family_steward',
    });
  });

  it('revokes channel access immediately while retaining prior authorship', async () => {
    const { adapter, identities, runtime } = setup(() => decision());
    const before = await accept(adapter, runtime, {
      eventId: 'event-before-revoke',
      userId: 'husband',
      text: '记一下宝宝昨晚夜醒一次',
    });
    await runtime.processInboundJob(before.outboxJob);
    expect(runtime.applicationState.listDailyEvents()[0]?.memberId).toBe(ids.husband);

    expect(identities.revoke('mock-wechat', ACCOUNT, 'husband')).toBe(true);
    const after = await accept(adapter, runtime, {
      eventId: 'event-after-revoke',
      userId: 'husband',
      text: '宝宝多大开始刷牙？',
    });
    const processed = await runtime.processInboundJob(after.outboxJob);
    expect(processed.response.ok).toBe(false);
    expect(runtime.applicationState.listDailyEvents()[0]?.memberId).toBe(ids.husband);
  });

  it('refuses a household response if authorization is revoked before channel delivery', async () => {
    const { adapter, identities, runtime, transport } = setup(() => decision('孩子现在 24 个月。'));
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-revoke-before-send',
      userId: 'husband',
      text: '宝宝现在多大？',
    });
    const processed = await runtime.processInboundJob(accepted.outboxJob);
    const record = runtime.outboundLedger.getRecord(
      processed.outboundJob.payload.outboundMessageId,
    );

    expect(identities.revoke('mock-wechat', ACCOUNT, 'husband')).toBe(true);
    await expect(runtime.deliver(adapter, processed.outboundJob, 'test')).rejects.toThrow(
      'authorization is no longer active',
    );
    expect(transport.getBusinessDeliveryCount(record?.idempotencyKey ?? '')).toBe(0);
  });

  it('rechecks authorization after an in-flight model call before applying or sending content', async () => {
    let markProviderStarted: (() => void) | undefined;
    const providerStarted = new Promise<void>((resolve) => {
      markProviderStarted = resolve;
    });
    let releaseProvider: ((value: AgentDecision) => void) | undefined;
    const deferredDecision = new Promise<AgentDecision>((resolve) => {
      releaseProvider = resolve;
    });
    const { adapter, identities, runtime, transport } = setup(() => {
      markProviderStarted?.();
      return deferredDecision;
    });
    const accepted = await accept(adapter, runtime, {
      eventId: 'event-revoke-in-flight',
      userId: 'husband',
      text: '宝宝现在多大？',
    });

    const processing = runtime.processInboundJob(accepted.outboxJob);
    await providerStarted;
    expect(identities.revoke('mock-wechat', ACCOUNT, 'husband')).toBe(true);
    releaseProvider?.(decision('孩子现在 24 个月，这是家庭上下文中的内容。'));
    const processed = await processing;

    expect(processed.response.ok).toBe(false);
    expect(JSON.stringify(processed.response)).not.toContain('24 个月');
    expect(processed.appliedDailyEvents).toBe(0);
    expect(processed.appliedReviewCandidates).toBe(0);
    expect(runtime.applicationState.listDailyEvents()).toHaveLength(0);
    expect(runtime.applicationState.listReviewCandidates()).toHaveLength(0);

    const delivered = await runtime.deliver(adapter, processed.outboundJob, 'test');
    const record = runtime.outboundLedger.getRecord(
      processed.outboundJob.payload.outboundMessageId,
    );
    expect(delivered.outcome).toBe('sent');
    expect(transport.getBusinessDeliveryCount(record?.idempotencyKey ?? '')).toBe(1);
  });
});
