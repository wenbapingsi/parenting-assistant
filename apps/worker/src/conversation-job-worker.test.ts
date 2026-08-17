import { InMemoryChannelIdentityDirectory, TrustedTextRuntime } from '@parenting-assistant/agent';
import { describe, expect, it } from 'vitest';

import {
  ConversationJobWorker,
  type MinimalInboundOutboxJob,
  type WorkerChannelAdapter,
  type WorkerChannelEnvironment,
} from './conversation-job-worker.js';

const START = new Date('2026-08-14T03:00:00.000Z');
const CHANNEL = 'mock-wechat';
const ADAPTER_ID = 'mock-wechat';
const ACCOUNT_ID = 'synthetic-family-account';
const HOUSEHOLD_ID = '018f2b6c-7a00-7000-8000-000000000001';
const MEMBER_ID = '018f2b6c-7a00-7000-8000-000000000002';

type RuntimeOptions = ConstructorParameters<typeof TrustedTextRuntime>[0];
type BoundIdentity = Parameters<InMemoryChannelIdentityDirectory['bind']>[3];
type InboundEvent = Parameters<TrustedTextRuntime['acceptInbound']>[0];
type ReceivedAt = InboundEvent['receivedAt'];
type ChannelSendRequest = Parameters<WorkerChannelAdapter['send']>[0];
type ChannelSendResult = Awaited<ReturnType<WorkerChannelAdapter['send']>>;

class ScriptedChannelAdapter implements WorkerChannelAdapter {
  readonly id = ADAPTER_ID;
  readonly channel = CHANNEL;
  readonly deployment = { kind: 'mock' } as const;
  readonly capabilities: WorkerChannelAdapter['capabilities'] = {
    inbound: ['text'],
    outbound: ['text'],
    supportsAsyncReply: true,
    supportsDeliveryReceipt: true,
    supportsIdempotentSend: true,
    maxPayloadBytes: 256 * 1024,
    activeWindowPolicy: 'synthetic-always-open',
  };

  readonly #queued: ChannelSendResult[] = [];
  readonly sentTexts: string[] = [];
  attemptCount = 0;
  businessDeliveryCount = 0;

  queueResult(result: ChannelSendResult): void {
    this.#queued.push(result);
  }

  verifyAndNormalizeInbound(): ReturnType<WorkerChannelAdapter['verifyAndNormalizeInbound']> {
    return Promise.reject(new Error('Inbound verification is outside the worker fixture'));
  }

  async send(request: ChannelSendRequest): Promise<ChannelSendResult> {
    this.attemptCount += 1;
    const result =
      this.#queued.shift() ??
      ({
        status: 'sent',
        externalMessageId: `synthetic-${request.outboundMessageId}`,
        delivered: true,
      } satisfies ChannelSendResult);
    if (result.status === 'sent') {
      this.businessDeliveryCount += 1;
      this.sentTexts.push(request.text ?? '');
    }
    return result;
  }
}

function fixtureProvider(onCall: () => void): RuntimeOptions['generationProvider'] {
  return {
    provider: 'synthetic-worker-fixture',
    approvedForSensitiveData: true,
    async generateStructured(request) {
      onCall();
      const value = request.schema.parse({
        schemaVersion: '1',
        intent: 'consultation',
        riskLevel: 'non_health',
        answer: {
          conclusion: '这是不含真实家庭信息的合成回答。',
          actions: ['执行一个合成步骤'],
          observe: [],
        },
        citations: [],
        proposedRecords: [],
        proposedReviewItems: [],
      });
      return {
        value,
        metadata: {
          provider: 'synthetic-worker-fixture',
          model: 'deterministic',
          version: '1',
          region: 'local',
          retention: 'none',
          latencyMs: 0,
          correlationId: request.correlationId,
        },
      };
    },
  };
}

function setup(
  options: {
    bindUser?: boolean;
    healthAnswersEnabled?: boolean;
    outboundDeliveryEnabled?: boolean;
    environment?: WorkerChannelEnvironment;
  } = {},
) {
  let currentTime = new Date(START);
  let modelCalls = 0;
  const identities = new InMemoryChannelIdentityDirectory();
  if (options.bindUser ?? true) {
    const identity: BoundIdentity = {
      membership: {
        householdId: HOUSEHOLD_ID as BoundIdentity['membership']['householdId'],
        memberId: MEMBER_ID as BoundIdentity['membership']['memberId'],
        status: 'active',
        roles: ['family_steward', 'co_guardian'],
      },
      context: {
        confirmedChildFacts: { ageMonths: 24 },
        recentSharedEvents: [],
        memberPrivatePreferences: {},
        allowedSourceIds: [],
      },
    };
    identities.bind(CHANNEL, ACCOUNT_ID, 'member-1', identity);
  }

  const runtime = new TrustedTextRuntime({
    generationProvider: fixtureProvider(() => {
      modelCalls += 1;
    }),
    identityDirectory: identities,
    healthAnswersEnabled: options.healthAnswersEnabled ?? false,
    outboundDeliveryEnabled: options.outboundDeliveryEnabled ?? true,
    now: () => new Date(currentTime),
  });
  const adapter = new ScriptedChannelAdapter();
  const worker = new ConversationJobWorker({
    runtime,
    resolveAdapter: (adapterId) => (adapterId === adapter.id ? adapter : undefined),
    environment: options.environment ?? 'test',
  });

  return {
    runtime,
    adapter,
    worker,
    modelCalls: () => modelCalls,
    advanceBy: (milliseconds: number): void => {
      currentTime = new Date(currentTime.valueOf() + milliseconds);
    },
  };
}

function accept(
  runtime: TrustedTextRuntime,
  input: { eventId: string; text: string; userId?: string },
) {
  return runtime.acceptInbound({
    schemaVersion: '1',
    channel: CHANNEL,
    adapterId: ADAPTER_ID,
    accountId: ACCOUNT_ID,
    externalEventId: input.eventId,
    externalUserId: input.userId ?? 'member-1',
    receivedAt: utcTimestamp(START),
    kind: 'text',
    text: input.text,
    normalizedText: input.text.normalize('NFC').trim(),
    authenticatedMetadata: { signatureAlgorithm: 'hmac-sha256' },
  });
}

function utcTimestamp(value: Date): ReceivedAt {
  const candidate = value.toISOString();
  if (!isUtcTimestamp(candidate)) {
    throw new TypeError('Worker fixture timestamp must be a real UTC ISO-8601 timestamp');
  }
  return candidate;
}

function isUtcTimestamp(value: string): value is ReceivedAt {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

describe('ConversationJobWorker', () => {
  it('requires explicit environment composition and honors runtime delivery disablement', async () => {
    const composed = setup({ outboundDeliveryEnabled: false });
    expect(
      () =>
        new ConversationJobWorker({
          runtime: composed.runtime,
          resolveAdapter: () => composed.adapter,
        } as unknown as ConstructorParameters<typeof ConversationJobWorker>[0]),
    ).toThrow('environment must be explicit');

    const accepted = accept(composed.runtime, {
      eventId: 'disabled-worker-event',
      text: '宝宝多大开始刷牙？',
    });
    const result = await composed.worker.handle(accepted.outboxJob);

    expect(result).toMatchObject({
      outcome: 'delivery_configuration_failed',
      errorCode: 'DELIVERY_EXECUTION_FAILED',
      retryable: false,
    });
    expect(composed.adapter.attemptCount).toBe(0);
  });

  it('rejects a mock adapter in an explicitly composed production worker', async () => {
    const { adapter, runtime, worker } = setup({ environment: 'production' });
    const accepted = accept(runtime, {
      eventId: 'production-mock-worker-event',
      text: '宝宝多大开始刷牙？',
    });

    const result = await worker.handle(accepted.outboxJob);

    expect(result).toMatchObject({
      outcome: 'delivery_configuration_failed',
      errorCode: 'DELIVERY_EXECUTION_FAILED',
      retryable: false,
    });
    expect(adapter.attemptCount).toBe(0);
  });

  it('runs the normal ID-only conversation path and sends once', async () => {
    const { adapter, modelCalls, runtime, worker } = setup();
    const accepted = accept(runtime, {
      eventId: 'normal-event',
      text: '宝宝多大开始刷牙？',
    });

    expect(Object.keys(accepted.outboxJob.payload).sort()).toEqual(['inboundEventId', 'messageId']);
    expect(JSON.stringify(accepted.outboxJob)).not.toContain('刷牙');

    const result = await worker.handle(accepted.outboxJob);

    expect(result).toMatchObject({
      outcome: 'sent',
      processingDuplicate: false,
      sendAttempted: true,
      attemptCount: 1,
    });
    expect(modelCalls()).toBe(1);
    expect(adapter.attemptCount).toBe(1);
    expect(adapter.businessDeliveryCount).toBe(1);
  });

  it('does not repeat a business write or send when the canonical job is delivered again', async () => {
    const { adapter, runtime, worker } = setup();
    const accepted = accept(runtime, {
      eventId: 'duplicate-event',
      text: '记一下宝宝昨晚夜醒三次',
    });

    const first = await worker.handle(accepted.outboxJob);
    const duplicate = await worker.handle(accepted.outboxJob);

    expect(first.outcome).toBe('sent');
    expect(duplicate).toMatchObject({
      outcome: 'already_delivered',
      processingDuplicate: true,
      sendAttempted: false,
      attemptCount: 1,
    });
    expect(runtime.applicationState.listDailyEvents()).toHaveLength(1);
    expect(runtime.outboundLedger.recordCount).toBe(1);
    expect(adapter.attemptCount).toBe(1);
    expect(adapter.businessDeliveryCount).toBe(1);
  });

  it('sends an authorization-safe response without loading family data for an unbound user', async () => {
    const { adapter, modelCalls, runtime, worker } = setup({ bindUser: false });
    const accepted = accept(runtime, {
      eventId: 'unbound-event',
      userId: 'unbound-user',
      text: '宝宝现在多大？',
    });

    const result = await worker.handle(accepted.outboxJob);

    expect(result.outcome).toBe('sent');
    expect(modelCalls()).toBe(0);
    expect(adapter.sentTexts[0]).toContain('尚未绑定');
    expect(adapter.sentTexts[0]).not.toContain('24');
    expect(runtime.applicationState.listDailyEvents()).toHaveLength(0);
  });

  it('delivers an action-first emergency response even when the caller is unbound', async () => {
    const { adapter, modelCalls, runtime, worker } = setup({ bindUser: false });
    const accepted = accept(runtime, {
      eventId: 'emergency-event',
      userId: 'unbound-user',
      text: '宝宝呼吸明显费力，嘴唇发青',
    });

    const result = await worker.handle(accepted.outboxJob);

    expect(result.outcome).toBe('sent');
    expect(modelCalls()).toBe(0);
    expect(adapter.sentTexts[0]).toContain('现在做什么');
    expect(adapter.sentTexts[0]).toContain('120');
    expect(runtime.applicationState.listSafetyAudits()).toHaveLength(1);
  });

  it('separates a temporary send failure, not-yet-due duplicate, and successful retry', async () => {
    const { adapter, advanceBy, runtime, worker } = setup();
    adapter.queueResult({
      status: 'retryable_failure',
      effect: 'not_accepted',
      errorCode: 'SYNTHETIC_TIMEOUT',
      retryAfterMs: 500,
    });
    const accepted = accept(runtime, {
      eventId: 'retry-event',
      text: '宝宝多大开始刷牙？',
    });

    const first = await worker.handle(accepted.outboxJob);
    const tooEarly = await worker.handle(accepted.outboxJob);
    advanceBy(500);
    const retried = await worker.handle(accepted.outboxJob);
    const deliveredAgain = await worker.handle(accepted.outboxJob);

    expect(first).toMatchObject({
      outcome: 'send_retry_scheduled',
      sendAttempted: true,
      attemptCount: 1,
      errorCode: 'SYNTHETIC_TIMEOUT',
      retryable: true,
    });
    expect(tooEarly).toMatchObject({
      outcome: 'send_retry_pending',
      sendAttempted: false,
      attemptCount: 1,
    });
    expect(retried).toMatchObject({
      outcome: 'sent',
      processingDuplicate: true,
      sendAttempted: true,
      attemptCount: 2,
    });
    expect(deliveredAgain.outcome).toBe('already_delivered');
    expect(adapter.attemptCount).toBe(2);
    expect(adapter.businessDeliveryCount).toBe(1);
    expect(runtime.outboundLedger.recordCount).toBe(1);
  });

  it('keeps a permanent channel failure terminal across duplicate consumption', async () => {
    const { adapter, runtime, worker } = setup();
    adapter.queueResult({
      status: 'permanent_failure',
      errorCode: 'SYNTHETIC_UNREACHABLE',
    });
    const accepted = accept(runtime, {
      eventId: 'permanent-failure-event',
      text: '宝宝多大开始刷牙？',
    });

    const first = await worker.handle(accepted.outboxJob);
    const duplicate = await worker.handle(accepted.outboxJob);

    expect(first).toMatchObject({
      outcome: 'send_permanent_failure',
      sendAttempted: true,
      attemptCount: 1,
      errorCode: 'SYNTHETIC_UNREACHABLE',
      retryable: false,
    });
    expect(duplicate).toMatchObject({
      outcome: 'send_permanent_failure',
      sendAttempted: false,
      attemptCount: 1,
      errorCode: 'SYNTHETIC_UNREACHABLE',
    });
    expect(adapter.attemptCount).toBe(1);
    expect(adapter.businessDeliveryCount).toBe(0);
  });

  it('reports invalid or unknown jobs as processing failures without touching the adapter', async () => {
    const { adapter, runtime, worker } = setup();
    const accepted = accept(runtime, {
      eventId: 'invalid-job-event',
      text: '这是队列中不应出现的正文',
    });
    const pollutedJob = {
      ...accepted.outboxJob,
      payload: { ...accepted.outboxJob.payload, text: '敏感正文' },
    } as unknown as MinimalInboundOutboxJob;
    const unknownJob = {
      ...accepted.outboxJob,
      id: 'unknown-outbox-id',
    };

    await expect(worker.handle(pollutedJob)).resolves.toMatchObject({
      outcome: 'processing_failed',
      errorCode: 'INVALID_INBOUND_JOB_SHAPE',
      retryable: false,
    });
    await expect(worker.handle(null)).resolves.toEqual({
      jobId: 'invalid',
      inboundEventId: 'invalid',
      outcome: 'processing_failed',
      errorCode: 'INVALID_INBOUND_JOB_SHAPE',
      retryable: false,
    });
    await expect(
      worker.handle({
        id: accepted.outboxJob.id,
        type: accepted.outboxJob.type,
        payload: null,
      }),
    ).resolves.toMatchObject({
      outcome: 'processing_failed',
      errorCode: 'INVALID_INBOUND_JOB_SHAPE',
      retryable: false,
    });
    await expect(worker.handle(unknownJob)).resolves.toMatchObject({
      outcome: 'processing_failed',
      errorCode: 'UNKNOWN_INBOUND_JOB',
      retryable: true,
    });
    expect(adapter.attemptCount).toBe(0);
    expect(runtime.applicationState.listSafetyAudits()).toHaveLength(0);
  });
});
