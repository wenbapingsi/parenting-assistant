/* eslint-disable @typescript-eslint/unbound-method -- Repository and adapter methods are context-free vi.fn test doubles. */
import type { ChannelAdapter, ChannelCapabilities } from '@parenting-assistant/channels';
import type { PgOnboardingDeliveryRepository } from '@parenting-assistant/db';
import { describe, expect, it, vi } from 'vitest';

import type {
  DeliveryExecutionTimingInput,
  RegisteredAuthorizedAdapter,
} from './authorized-delivery-handler.js';
import {
  ONBOARDING_TEMPLATE,
  dispatchOnboardingBatch,
  type AuthorizedOnboardingSend,
  type OnboardingDeliveryLease,
  type OnboardingDeliveryRepositoryPort,
  type OnboardingDispatcherOptions,
} from './onboarding-delivery-dispatcher.js';

const ONBOARDING_ID = '00000000-0000-7000-8000-000000000041';
const LEASE_TOKEN = 'b'.repeat(64);
const PG_REPOSITORY_IS_COMPATIBLE: PgOnboardingDeliveryRepository extends OnboardingDeliveryRepositoryPort
  ? true
  : false = true;

const LEASE: OnboardingDeliveryLease = Object.freeze({
  locator: Object.freeze({
    onboardingOutboundMessageId: ONBOARDING_ID,
    adapterId: 'wechat-official',
    adapterVersion: '1',
    channel: 'wechat',
  }),
  attemptNumber: 1,
  maxAttempts: 5,
  leaseOwner: 'worker.onboarding.1',
  leaseToken: LEASE_TOKEN,
  leasedUntil: '2026-08-14T01:00:30.000Z',
  rowVersion: 2,
});

const AUTHORIZED: AuthorizedOnboardingSend = Object.freeze({
  locator: LEASE.locator,
  attemptNumber: LEASE.attemptNumber,
  maxAttempts: LEASE.maxAttempts,
  leaseOwner: LEASE.leaseOwner,
  leaseToken: LEASE.leaseToken,
  leaseExpiresAt: LEASE.leasedUntil,
  idempotencyKey: 'onboarding.delivery.business-key.v1',
  targetAccountId: 'official-account-1',
  targetExternalUserId: 'unbound-external-user-1',
  templateKey: ONBOARDING_TEMPLATE.key,
  templateVersion: ONBOARDING_TEMPLATE.version,
  createdAt: '2026-08-14T01:00:00.000Z',
  availableAt: '2026-08-14T01:00:00.000Z',
});

function repository(): OnboardingDeliveryRepositoryPort {
  return {
    claimReady: vi.fn(async () => [LEASE]),
    authorizeAndStartSend: vi.fn(async () => ({
      kind: 'authorized' as const,
      delivery: AUTHORIZED,
    })),
    recordDelivered: vi.fn(async () => ({ status: 'delivered' })),
    recordRetryableFailure: vi.fn(async () => ({ status: 'retry_wait' })),
    recordPermanentFailure: vi.fn(async () => ({ status: 'failed_permanent' })),
    recordSendUncertain: vi.fn(async () => ({ status: 'send_uncertain' })),
  };
}

function capabilities(overrides: Partial<ChannelCapabilities> = {}): ChannelCapabilities {
  const result: ChannelCapabilities = {
    inbound: ['text'],
    outbound: ['text'],
    supportsAsyncReply: true,
    supportsDeliveryReceipt: true,
    supportsIdempotentSend: true,
    maxPayloadBytes: 64 * 1024,
    activeWindowPolicy: 'verified-onboarding-window',
    ...overrides,
  };
  return Object.freeze(result);
}

type TestAdapterSend = (
  request: Parameters<ChannelAdapter['send']>[0],
  options: Parameters<ChannelAdapter['send']>[1],
) => Promise<unknown>;

function adapter(
  send: TestAdapterSend = vi.fn(async () => ({
    status: 'sent' as const,
    externalMessageId: 'onboarding-channel-message-1',
  })),
  capabilityOverrides: Partial<ChannelCapabilities> = {},
): ChannelAdapter {
  return {
    id: LEASE.locator.adapterId,
    channel: LEASE.locator.channel,
    deployment: { kind: 'mock' },
    capabilities: capabilities(capabilityOverrides),
    verifyAndNormalizeInbound: vi.fn(async () => {
      throw new Error('not available to the onboarding dispatcher');
    }),
    send: send as ChannelAdapter['send'],
  };
}

function registered(channelAdapter: ChannelAdapter): RegisteredAuthorizedAdapter {
  return Object.freeze({
    adapter: channelAdapter,
    adapterId: AUTHORIZED.locator.adapterId,
    adapterVersion: AUTHORIZED.locator.adapterVersion,
    channel: AUTHORIZED.locator.channel,
    accountId: AUTHORIZED.targetAccountId,
  });
}

function composition(
  overrides: {
    repository?: OnboardingDeliveryRepositoryPort;
    adapter?: ChannelAdapter;
    outboundEnabled?: boolean;
    windowAllowed?: boolean;
    timing?: DeliveryExecutionTimingInput;
    signal?: AbortSignal;
  } = {},
) {
  const deliveryRepository = overrides.repository ?? repository();
  const channelAdapter = overrides.adapter ?? adapter();
  const windowPolicy = {
    evaluate: vi.fn(() =>
      overrides.windowAllowed === false
        ? ({ allowed: false, code: 'CHANNEL_WINDOW_UNKNOWN' } as const)
        : ({ allowed: true } as const),
    ),
  };
  const options: OnboardingDispatcherOptions = {
    repository: deliveryRepository,
    resolveAdapter: vi.fn(() => registered(channelAdapter)),
    windowPolicy,
    environment: 'test',
    outboundEnabled: overrides.outboundEnabled ?? true,
    adapterId: LEASE.locator.adapterId,
    adapterVersion: LEASE.locator.adapterVersion,
    workerId: LEASE.leaseOwner,
    signal: overrides.signal ?? new AbortController().signal,
    ...(overrides.timing === undefined ? {} : { timing: overrides.timing }),
    now: () => new Date('2026-08-14T01:00:10.000Z'),
  };
  return { repository: deliveryRepository, adapter: channelAdapter, windowPolicy, options };
}

describe('onboarding delivery dispatcher', () => {
  it('accepts the concrete service-only PostgreSQL repository without an API adapter', () => {
    expect(PG_REPOSITORY_IS_COMPATIBLE).toBe(true);
  });

  it('claims only service-owned intents and renders the fixed local template', async () => {
    const setup = composition();

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toEqual({
      claimed: 1,
      delivered: 1,
      retryScheduled: 0,
      permanentFailed: 0,
      blocked: 0,
      uncertain: 0,
      leaseLost: 0,
    });

    expect(vi.mocked(setup.adapter.send).mock.calls[0]?.[0]).toEqual({
      outboundMessageId: ONBOARDING_ID,
      idempotencyKey: AUTHORIZED.idempotencyKey,
      accountId: AUTHORIZED.targetAccountId,
      externalUserId: AUTHORIZED.targetExternalUserId,
      kind: 'text',
      text: ONBOARDING_TEMPLATE.text,
    });
    const transportSignal = vi.mocked(setup.adapter.send).mock.calls[0]?.[1].signal;
    expect(transportSignal).toBeDefined();
    expect(transportSignal).not.toBe(setup.options.signal);
    expect(transportSignal?.aborted).toBe(false);
    expect(setup.repository.claimReady).toHaveBeenCalledWith(
      {
        adapterId: LEASE.locator.adapterId,
        adapterVersion: LEASE.locator.adapterVersion,
        workerId: LEASE.leaseOwner,
        leaseMs: 60_000,
      },
      setup.options.signal,
    );
    expect(setup.repository.authorizeAndStartSend).toHaveBeenCalledWith(
      LEASE,
      setup.options.signal,
    );
    const finalizationSignal = vi.mocked(setup.repository.recordDelivered).mock.calls[0]?.[1];
    expect(finalizationSignal).toBeDefined();
    expect(finalizationSignal).not.toBe(setup.options.signal);
    expect(finalizationSignal?.aborted).toBe(false);
    expect(setup.windowPolicy.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryKind: 'onboarding',
        sourceAuthority: 'onboarding_created_at',
      }),
    );
    expect(Object.keys(LEASE.locator)).not.toContain('householdId');
    expect(Object.keys(AUTHORIZED)).not.toContain('householdId');
    expect(Object.keys(setup.options)).not.toContain('body');
  });

  it('never sends when the service repository finds that the identity is now bound', async () => {
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.authorizeAndStartSend).mockResolvedValue({
      kind: 'blocked',
      terminal: { locator: LEASE.locator, status: 'blocked' },
    });
    const setup = composition({ repository: deliveryRepository });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({ blocked: 1 });

    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(deliveryRepository.recordDelivered).not.toHaveBeenCalled();
    expect(deliveryRepository.recordPermanentFailure).not.toHaveBeenCalled();
  });

  it('fails a non-static template closed without accepting a repository body', async () => {
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.authorizeAndStartSend).mockResolvedValue({
      kind: 'authorized',
      delivery: { ...AUTHORIZED, templateVersion: 2 },
    });
    const setup = composition({ repository: deliveryRepository });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({
      permanentFailed: 1,
    });

    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(deliveryRepository.recordPermanentFailure).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'ONBOARDING_CONFIGURATION_BLOCKED' }),
      expect.anything(),
    );
  });

  it('records an adapter exception as uncertain with no blind retry', async () => {
    const privateMarker = 'private-unbound-request-body';
    const setup = composition({
      adapter: adapter(vi.fn(async () => Promise.reject(new Error(privateMarker)))),
    });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({ uncertain: 1 });

    expect(setup.repository.recordSendUncertain).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'ONBOARDING_SEND_UNCERTAIN',
        operatorSafeSummary: 'The onboarding send outcome could not be proven',
      }),
      expect.anything(),
    );
    expect(setup.repository.recordRetryableFailure).not.toHaveBeenCalled();
    expect(
      JSON.stringify(vi.mocked(setup.repository.recordSendUncertain).mock.calls),
    ).not.toContain(privateMarker);
  });

  it('treats a retryable result without non-acceptance proof as uncertain', async () => {
    const setup = composition({
      adapter: adapter(
        vi.fn(async () => ({
          status: 'retryable_failure',
          errorCode: 'UNPROVEN_RETRY',
        })),
      ),
    });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({ uncertain: 1 });

    expect(setup.repository.recordSendUncertain).toHaveBeenCalledTimes(1);
    expect(setup.repository.recordRetryableFailure).not.toHaveBeenCalled();
  });

  it('records the fixed retry category and delegates durable rescheduling to the repository', async () => {
    const setup = composition({
      adapter: adapter(
        vi.fn(async () => ({
          status: 'retryable_failure' as const,
          effect: 'not_accepted' as const,
          errorCode: 'RAW_PROVIDER_CODE',
          retryAfterMs: 3_000,
        })),
      ),
    });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({
      retryScheduled: 1,
    });

    expect(setup.repository.recordRetryableFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'ONBOARDING_RETRYABLE_FAILURE',
        retryAt: new Date('2026-08-14T01:00:13.000Z'),
      }),
      expect.anything(),
    );
    expect(
      JSON.stringify(vi.mocked(setup.repository.recordRetryableFailure).mock.calls),
    ).not.toContain('RAW_PROVIDER_CODE');
  });

  it('does not call the adapter when the lease lacks the full transport and reserve budget', async () => {
    const leaseExpiresAt = '2026-08-14T01:00:25.000Z';
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.claimReady).mockResolvedValue([
      { ...LEASE, leasedUntil: leaseExpiresAt },
    ]);
    vi.mocked(deliveryRepository.authorizeAndStartSend).mockResolvedValue({
      kind: 'authorized',
      delivery: { ...AUTHORIZED, leaseExpiresAt },
    });
    const setup = composition({ repository: deliveryRepository });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({ uncertain: 1 });

    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(deliveryRepository.recordSendUncertain).toHaveBeenCalledTimes(1);
    expect(deliveryRepository.recordRetryableFailure).not.toHaveBeenCalled();
  });

  it('keeps a late retryable result uncertain after the bounded transport signal aborts', async () => {
    vi.useFakeTimers();
    try {
      let transportSignal: AbortSignal | undefined;
      let finishSend: (() => void) | undefined;
      const lateResult = new Promise<{
        status: 'retryable_failure';
        effect: 'not_accepted';
        errorCode: string;
      }>((resolve) => {
        finishSend = () =>
          resolve({
            status: 'retryable_failure',
            effect: 'not_accepted',
            errorCode: 'LATE_NOT_ACCEPTED',
          });
      });
      const setup = composition({
        adapter: adapter(
          vi.fn(
            async (
              _request: Parameters<ChannelAdapter['send']>[0],
              sendOptions: Parameters<ChannelAdapter['send']>[1],
            ) => {
              transportSignal = sendOptions.signal;
              return await lateResult;
            },
          ),
        ),
        timing: {
          transportTimeoutMs: 100,
          finalizationReserveMs: 100,
          handlerTimeoutMs: 1_000,
          bullLockDurationMs: 2_000,
          leaseMs: 3_000,
        },
      });

      const dispatch = dispatchOnboardingBatch(setup.options);
      await vi.advanceTimersByTimeAsync(100);
      expect(transportSignal?.aborted).toBe(true);
      await expect(dispatch).resolves.toMatchObject({ uncertain: 1, retryScheduled: 0 });
      finishSend?.();
      await Promise.resolve();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not call the adapter when the parent aborts as onboarding authorization commits', async () => {
    const controller = new AbortController();
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.authorizeAndStartSend).mockImplementationOnce(
      async (_lease, signal) => {
        expect(signal).toBe(controller.signal);
        controller.abort();
        return { kind: 'authorized', delivery: AUTHORIZED };
      },
    );
    const setup = composition({ repository: deliveryRepository, signal: controller.signal });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({
      uncertain: 1,
      delivered: 0,
      leaseLost: 0,
    });

    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(deliveryRepository.recordSendUncertain).toHaveBeenCalledTimes(1);
    const finalizationSignal = vi.mocked(deliveryRepository.recordSendUncertain).mock.calls[0]?.[1];
    expect(finalizationSignal).toBeDefined();
    expect(finalizationSignal).not.toBe(controller.signal);
    expect(finalizationSignal?.aborted).toBe(false);
  });

  it('records a parent abort after the adapter starts as uncertain with no late delivery write', async () => {
    const controller = new AbortController();
    let markSendStarted: (() => void) | undefined;
    const sendStarted = new Promise<void>((resolve) => {
      markSendStarted = resolve;
    });
    let finishSend: (() => void) | undefined;
    const lateSent = new Promise<{ status: 'sent'; externalMessageId: string }>((resolve) => {
      finishSend = () => resolve({ status: 'sent', externalMessageId: 'late-onboarding-message' });
    });
    const setup = composition({
      signal: controller.signal,
      adapter: adapter(
        vi.fn(async () => {
          markSendStarted?.();
          return await lateSent;
        }),
      ),
    });

    const dispatch = dispatchOnboardingBatch(setup.options);
    await sendStarted;
    controller.abort();

    await expect(dispatch).resolves.toMatchObject({ uncertain: 1, delivered: 0 });
    expect(setup.repository.recordDelivered).not.toHaveBeenCalled();
    expect(setup.repository.recordSendUncertain).toHaveBeenCalledTimes(1);
    const finalizationSignal = vi.mocked(setup.repository.recordSendUncertain).mock.calls[0]?.[1];
    expect(finalizationSignal).toBeDefined();
    expect(finalizationSignal).not.toBe(controller.signal);
    expect(finalizationSignal?.aborted).toBe(false);
    finishSend?.();
    await Promise.resolve();
  });

  it('bounds onboarding outcome finalization and hides repository target details', async () => {
    vi.useFakeTimers();
    try {
      const privateMarker = `${AUTHORIZED.targetExternalUserId}:private-finalization`;
      let markRecordStarted: (() => void) | undefined;
      const recordStarted = new Promise<void>((resolve) => {
        markRecordStarted = resolve;
      });
      let observedSignal: AbortSignal | undefined;
      const deliveryRepository = repository();
      vi.mocked(deliveryRepository.recordDelivered).mockImplementationOnce(
        async (_input, signal) => {
          observedSignal = signal;
          markRecordStarted?.();
          await new Promise<never>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new Error(privateMarker)), {
              once: true,
            });
          });
        },
      );
      const setup = composition({
        repository: deliveryRepository,
        timing: {
          transportTimeoutMs: 25,
          finalizationReserveMs: 100,
          handlerTimeoutMs: 1_000,
          bullLockDurationMs: 2_000,
          leaseMs: 3_000,
        },
      });

      const dispatch = dispatchOnboardingBatch(setup.options);
      await recordStarted;
      await vi.advanceTimersByTimeAsync(100);
      const result = await dispatch;

      expect(result).toMatchObject({ delivered: 0, leaseLost: 1 });
      expect(JSON.stringify(result)).not.toContain(privateMarker);
      expect(JSON.stringify(result)).not.toContain(AUTHORIZED.targetExternalUserId);
      expect(observedSignal?.aborted).toBe(true);
      expect(setup.options.signal.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops after a claim returns to an aborted parent without authorizing any lease', async () => {
    const controller = new AbortController();
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.claimReady).mockImplementationOnce(async (_input, signal) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
      return [LEASE];
    });
    const setup = composition({ repository: deliveryRepository, signal: controller.signal });

    await expect(dispatchOnboardingBatch(setup.options)).rejects.toThrow('aborted');

    expect(deliveryRepository.authorizeAndStartSend).not.toHaveBeenCalled();
    expect(setup.adapter.send).not.toHaveBeenCalled();
  });

  it('rejects timing that does not preserve transport, handler, lock, and lease ordering', async () => {
    const setup = composition({
      timing: {
        transportTimeoutMs: 10_000,
        finalizationReserveMs: 5_000,
        handlerTimeoutMs: 30_000,
        bullLockDurationMs: 30_000,
        leaseMs: 60_000,
      },
    });

    await expect(dispatchOnboardingBatch(setup.options)).rejects.toThrow(
      'transport plus reserve < handler < Bull lock < lease',
    );
    expect(setup.repository.claimReady).not.toHaveBeenCalled();
  });

  it.each([
    ['kill switch', { outboundEnabled: false }, {}],
    ['unknown window', { windowAllowed: false }, {}],
    ['idempotent send capability', {}, { supportsIdempotentSend: false }],
    ['text capability', {}, { outbound: ['image'] }],
  ])('fails the %s gate with zero send calls', async (_label, optionOverride, caps) => {
    const channelAdapter = adapter(undefined, caps as Partial<ChannelCapabilities>);
    const setup = composition({ ...optionOverride, adapter: channelAdapter });

    await expect(dispatchOnboardingBatch(setup.options)).resolves.toMatchObject({
      permanentFailed: 1,
    });

    expect(channelAdapter.send).not.toHaveBeenCalled();
    expect(setup.repository.recordPermanentFailure).toHaveBeenCalledTimes(1);
  });

  it('does not claim service rows after cancellation', async () => {
    const setup = composition();
    const controller = new AbortController();
    controller.abort();

    await expect(
      dispatchOnboardingBatch({ ...setup.options, signal: controller.signal }),
    ).rejects.toThrow('aborted');
    expect(setup.repository.claimReady).not.toHaveBeenCalled();
  });
});
