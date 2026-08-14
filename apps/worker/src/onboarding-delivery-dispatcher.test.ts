/* eslint-disable @typescript-eslint/unbound-method -- Repository and adapter methods are context-free vi.fn test doubles. */
import type { ChannelAdapter, ChannelCapabilities } from '@parenting-assistant/channels';
import type { PgOnboardingDeliveryRepository } from '@parenting-assistant/db';
import { describe, expect, it, vi } from 'vitest';

import type { RegisteredAuthorizedAdapter } from './authorized-delivery-handler.js';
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

function adapter(
  send: ChannelAdapter['send'] = vi.fn(async () => ({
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
    send,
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
    signal: new AbortController().signal,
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

    expect(setup.repository.claimReady).toHaveBeenCalledWith({
      adapterId: LEASE.locator.adapterId,
      adapterVersion: LEASE.locator.adapterVersion,
      workerId: LEASE.leaseOwner,
    });
    expect(setup.adapter.send).toHaveBeenCalledWith(
      {
        outboundMessageId: ONBOARDING_ID,
        idempotencyKey: AUTHORIZED.idempotencyKey,
        accountId: AUTHORIZED.targetAccountId,
        externalUserId: AUTHORIZED.targetExternalUserId,
        kind: 'text',
        text: ONBOARDING_TEMPLATE.text,
      },
      { signal: setup.options.signal },
    );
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
    );
    expect(setup.repository.recordRetryableFailure).not.toHaveBeenCalled();
    expect(
      JSON.stringify(vi.mocked(setup.repository.recordSendUncertain).mock.calls),
    ).not.toContain(privateMarker);
  });

  it('records the fixed retry category and delegates durable rescheduling to the repository', async () => {
    const setup = composition({
      adapter: adapter(
        vi.fn(async () => ({
          status: 'retryable_failure' as const,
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
    );
    expect(
      JSON.stringify(vi.mocked(setup.repository.recordRetryableFailure).mock.calls),
    ).not.toContain('RAW_PROVIDER_CODE');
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
