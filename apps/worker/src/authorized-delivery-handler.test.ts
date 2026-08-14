/* eslint-disable @typescript-eslint/unbound-method -- Repository and adapter methods are context-free vi.fn test doubles. */
import { createHash } from 'node:crypto';

import type { ChannelAdapter, ChannelCapabilities } from '@parenting-assistant/channels';
import {
  IdempotentOutboxConsumer,
  type JsonObject,
  type PgOutboundDeliveryRepository,
  type Queryable,
  type TransactionPort,
} from '@parenting-assistant/db';
import {
  PermanentQueueHandlerError,
  RetryableQueueHandlerError,
  type OutboxQueueDelivery,
} from '@parenting-assistant/queue';
import { describe, expect, it, vi } from 'vitest';

import {
  AUTHORIZED_DELIVERY_CONSUMER,
  OUTBOUND_DELIVERY_QUEUE,
  OUTBOUND_MESSAGE_REQUESTED_EVENT,
  createAuthorizedDeliveryQueueHandler,
  type AuthorizedDeliveryHandlerOptions,
  type AuthorizedOutboundSend,
  type OutboundDeliveryLease,
  type OutboundDeliveryLocator,
  type OutboundDeliveryRepositoryPort,
  type RegisteredAuthorizedAdapter,
} from './authorized-delivery-handler.js';

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const OUTBOX_EVENT_ID = '00000000-0000-7000-8000-000000000002';
const OUTBOUND_MESSAGE_ID = '00000000-0000-7000-8000-000000000003';
const MEMBER_ID = '00000000-0000-7000-8000-000000000004';
const BINDING_ID = '00000000-0000-7000-8000-000000000005';
const LEASE_TOKEN = 'a'.repeat(64);
const BODY = '这是一条固定的安全回复。';
const PG_REPOSITORY_IS_COMPATIBLE: PgOutboundDeliveryRepository extends OutboundDeliveryRepositoryPort
  ? true
  : false = true;

const LOCATOR: OutboundDeliveryLocator = Object.freeze({
  householdId: HOUSEHOLD_ID,
  outboundMessageId: OUTBOUND_MESSAGE_ID,
  memberId: MEMBER_ID,
  bindingId: BINDING_ID,
  triggerOutboxEventId: OUTBOX_EVENT_ID,
  consumerName: AUTHORIZED_DELIVERY_CONSUMER,
});

const LEASE: OutboundDeliveryLease = Object.freeze({
  locator: LOCATOR,
  triggerOutboxEventId: OUTBOX_EVENT_ID,
  leaseOwner: 'worker.delivery.1',
  leaseToken: LEASE_TOKEN,
  attemptNumber: 1,
  maxAttempts: 5,
  leasedUntil: '2026-08-14T01:00:30.000Z',
  rowVersion: 2,
});

const AUTHORIZED: AuthorizedOutboundSend = Object.freeze({
  locator: LOCATOR,
  triggerOutboxEventId: OUTBOX_EVENT_ID,
  leaseOwner: LEASE.leaseOwner,
  leaseToken: LEASE.leaseToken,
  attemptNumber: LEASE.attemptNumber,
  maxAttempts: LEASE.maxAttempts,
  adapterId: 'wechat-official',
  adapterVersion: '1',
  channel: 'wechat',
  kind: 'text',
  body: BODY,
  targetAccountId: 'official-account-1',
  targetExternalUserId: 'external-user-1',
  idempotencyKey: 'outbound.delivery.business-key.v1',
  sourceReceivedAt: '2026-08-14T01:00:00.000Z',
});

function canonicalJson(value: JsonObject): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))),
  );
}

function transactionHarness() {
  const payload = Object.freeze({ outboundMessageId: OUTBOUND_MESSAGE_ID });
  let receiptCommitted = false;
  const transactions: TransactionPort = {
    async withTransaction(operation) {
      let stagedReceipt = receiptCommitted;
      const transaction = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM outbox_events')) {
            return {
              rows: [
                {
                  id: OUTBOX_EVENT_ID,
                  household_id: HOUSEHOLD_ID,
                  queue_name: OUTBOUND_DELIVERY_QUEUE,
                  event_name: OUTBOUND_MESSAGE_REQUESTED_EVENT,
                  aggregate_type: 'outbound_message',
                  aggregate_id: OUTBOUND_MESSAGE_ID,
                  payload,
                  payload_fingerprint: createHash('sha256')
                    .update(canonicalJson(payload))
                    .digest('hex'),
                  status: 'published',
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('INSERT INTO outbox_consumptions')) {
            if (stagedReceipt) return { rows: [], rowCount: 0 };
            stagedReceipt = true;
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 1 };
        }),
      } as unknown as Queryable;
      const result = await operation(transaction);
      receiptCommitted = stagedReceipt;
      return result;
    },
  };
  return {
    transactions,
    consumer: new IdempotentOutboxConsumer(transactions),
    receiptCommitted: () => receiptCommitted,
  };
}

function repository(): OutboundDeliveryRepositoryPort {
  return {
    findLocator: vi.fn(async () => ({ kind: 'ready' as const, locator: LOCATOR })),
    acquireLease: vi.fn(async () => LEASE),
    authorizeAndStartSend: vi.fn(async () => ({
      kind: 'authorized' as const,
      delivery: AUTHORIZED,
    })),
    findTerminalState: vi.fn(async () => undefined),
    findTerminalStateInTransaction: vi.fn(async () => undefined),
    recordDeliveredInTransaction: vi.fn(async () => ({ status: 'delivered' })),
    recordRetryableFailureInTransaction: vi.fn(async () => ({ status: 'retry_wait' })),
    recordPermanentFailureInTransaction: vi.fn(async () => ({ status: 'failed_permanent' })),
    recordSendUncertainInTransaction: vi.fn(async () => ({ status: 'send_uncertain' })),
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
    activeWindowPolicy: 'verified-48-hour-window',
    ...overrides,
  };
  return Object.freeze(result);
}

function adapter(
  send: ChannelAdapter['send'] = vi.fn(async () => ({
    status: 'sent' as const,
    externalMessageId: 'channel-message-1',
    delivered: true,
  })),
  capabilityOverrides: Partial<ChannelCapabilities> = {},
): ChannelAdapter {
  return {
    id: AUTHORIZED.adapterId,
    channel: AUTHORIZED.channel,
    deployment: { kind: 'mock' },
    capabilities: capabilities(capabilityOverrides),
    verifyAndNormalizeInbound: vi.fn(async () => {
      throw new Error('not available to the outbound sender');
    }),
    send,
  };
}

function registered(channelAdapter: ChannelAdapter): RegisteredAuthorizedAdapter {
  return Object.freeze({
    adapter: channelAdapter,
    adapterId: AUTHORIZED.adapterId,
    adapterVersion: AUTHORIZED.adapterVersion,
    channel: AUTHORIZED.channel,
    accountId: AUTHORIZED.targetAccountId,
  });
}

function queueDelivery(signal = new AbortController().signal): OutboxQueueDelivery {
  return Object.freeze({
    queueClass: OUTBOUND_DELIVERY_QUEUE,
    eventName: OUTBOUND_MESSAGE_REQUESTED_EVENT,
    householdId: HOUSEHOLD_ID,
    outboxEventId: OUTBOX_EVENT_ID,
    attempt: 1,
    signal,
  });
}

function composition(
  overrides: {
    repository?: OutboundDeliveryRepositoryPort;
    adapter?: ChannelAdapter;
    outboundEnabled?: boolean;
    windowAllowed?: boolean;
    registration?: RegisteredAuthorizedAdapter | undefined;
    environment?: AuthorizedDeliveryHandlerOptions['environment'];
  } = {},
) {
  const harness = transactionHarness();
  const deliveryRepository = overrides.repository ?? repository();
  const channelAdapter = overrides.adapter ?? adapter();
  const registration =
    'registration' in overrides ? overrides.registration : registered(channelAdapter);
  const options: AuthorizedDeliveryHandlerOptions = {
    transactions: harness.transactions,
    consumer: harness.consumer,
    repository: deliveryRepository,
    resolveAdapter: vi.fn(() => registration),
    windowPolicy: {
      evaluate: vi.fn(() =>
        overrides.windowAllowed === false
          ? ({ allowed: false, code: 'CHANNEL_WINDOW_CLOSED' } as const)
          : ({ allowed: true } as const),
      ),
    },
    environment: overrides.environment ?? 'test',
    outboundEnabled: overrides.outboundEnabled ?? true,
    workerId: LEASE.leaseOwner,
    now: () => new Date('2026-08-14T01:00:10.000Z'),
  };
  return {
    harness,
    repository: deliveryRepository,
    adapter: channelAdapter,
    options,
    handler: createAuthorizedDeliveryQueueHandler(options),
  };
}

describe('authorized outbound delivery handler', () => {
  it('accepts the concrete PostgreSQL delivery repository without an API adapter', () => {
    expect(PG_REPOSITORY_IS_COMPATIBLE).toBe(true);
  });

  it('sends only the database-authorized body and address, then atomically records the fence', async () => {
    const setup = composition();
    const delivery = queueDelivery();

    await expect(setup.handler(delivery)).resolves.toBe('processed');

    expect(setup.adapter.send).toHaveBeenCalledTimes(1);
    expect(setup.adapter.send).toHaveBeenCalledWith(
      {
        outboundMessageId: OUTBOUND_MESSAGE_ID,
        idempotencyKey: AUTHORIZED.idempotencyKey,
        accountId: AUTHORIZED.targetAccountId,
        externalUserId: AUTHORIZED.targetExternalUserId,
        kind: 'text',
        text: BODY,
      },
      { signal: delivery.signal },
    );
    expect(setup.repository.recordDeliveredInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        locator: LOCATOR,
        triggerOutboxEventId: OUTBOX_EVENT_ID,
        leaseOwner: LEASE.leaseOwner,
        leaseToken: LEASE.leaseToken,
        attemptNumber: LEASE.attemptNumber,
        channelMessageId: 'channel-message-1',
        delivered: true,
      }),
    );
    expect(setup.harness.receiptCommitted()).toBe(true);
  });

  it('turns an explicit retryable result into the fenced repository retry transition', async () => {
    const setup = composition({
      adapter: adapter(
        vi.fn(async () => ({
          status: 'retryable_failure' as const,
          errorCode: 'PRIVATE_PROVIDER_DETAIL_MUST_NOT_PERSIST',
          retryAfterMs: 2_000,
        })),
      ),
    });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(setup.repository.recordRetryableFailureInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        locator: LOCATOR,
        errorCode: 'CHANNEL_RETRYABLE_FAILURE',
        operatorSafeSummary: 'The channel returned an explicit retryable result',
        retryAt: new Date('2026-08-14T01:00:12.000Z'),
      }),
    );
    expect(setup.repository.recordSendUncertainInTransaction).not.toHaveBeenCalled();
    expect(setup.harness.receiptCommitted()).toBe(true);
  });

  it('records an explicit permanent result without persisting the adapter code', async () => {
    const setup = composition({
      adapter: adapter(
        vi.fn(async () => ({
          status: 'permanent_failure' as const,
          errorCode: 'RAW_ACCOUNT_DETAIL',
        })),
      ),
    });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(setup.repository.recordPermanentFailureInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorCode: 'CHANNEL_PERMANENT_FAILURE',
        operatorSafeSummary: 'The channel returned an explicit permanent result',
      }),
    );
    expect(
      JSON.stringify(vi.mocked(setup.repository.recordPermanentFailureInTransaction).mock.calls),
    ).not.toContain('RAW_ACCOUNT_DETAIL');
  });

  it.each([
    ['throw', vi.fn(async () => Promise.reject(new Error('private transport body')))],
    ['invalid result', vi.fn(async () => ({ status: 'unexpected', detail: 'private' }))],
  ])('records %s as send_uncertain and never schedules a blind retry', async (_label, send) => {
    const setup = composition({ adapter: adapter(send) });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(setup.repository.recordSendUncertainInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        locator: LOCATOR,
        errorCode: 'CHANNEL_SEND_UNCERTAIN',
        operatorSafeSummary: 'The channel send outcome could not be proven',
      }),
    );
    expect(setup.repository.recordRetryableFailureInTransaction).not.toHaveBeenCalled();
    expect(
      JSON.stringify(vi.mocked(setup.repository.recordSendUncertainInTransaction).mock.calls),
    ).not.toContain('private');
  });

  it('records an aborted in-flight result as uncertain even if the adapter later reports sent', async () => {
    const controller = new AbortController();
    const setup = composition({
      adapter: adapter(
        vi.fn(async () => {
          controller.abort();
          return { status: 'sent' as const, externalMessageId: 'ambiguous-channel-message' };
        }),
      ),
    });

    await expect(setup.handler(queueDelivery(controller.signal))).resolves.toBe('processed');

    expect(setup.repository.recordSendUncertainInTransaction).toHaveBeenCalledTimes(1);
    expect(setup.repository.recordDeliveredInTransaction).not.toHaveBeenCalled();
  });

  it('only commits the missing receipt when a terminal delivery is replayed', async () => {
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.findTerminalState).mockResolvedValue({
      locator: LOCATOR,
      status: 'delivered',
    });
    vi.mocked(deliveryRepository.findTerminalStateInTransaction).mockResolvedValue({
      locator: LOCATOR,
      status: 'delivered',
    });
    const setup = composition({ repository: deliveryRepository });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');
    await expect(setup.handler(queueDelivery())).resolves.toBe('duplicate');

    expect(deliveryRepository.acquireLease).not.toHaveBeenCalled();
    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(deliveryRepository.recordDeliveredInTransaction).not.toHaveBeenCalled();
    expect(setup.harness.receiptCommitted()).toBe(true);
  });

  it('does not send after the repository reports a revoked authorization', async () => {
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.authorizeAndStartSend).mockResolvedValue({
      kind: 'blocked',
      terminal: { locator: LOCATOR, status: 'blocked' },
    });
    vi.mocked(deliveryRepository.findTerminalStateInTransaction).mockResolvedValue({
      locator: LOCATOR,
      status: 'blocked',
    });
    const setup = composition({ repository: deliveryRepository });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(deliveryRepository.recordDeliveredInTransaction).not.toHaveBeenCalled();
    expect(setup.harness.receiptCommitted()).toBe(true);
  });

  it.each([
    ['kill switch', { outboundEnabled: false }],
    ['closed window', { windowAllowed: false }],
    ['missing registry route', { registration: undefined }],
  ] as const)('fails the %s gate with zero adapter calls', async (_label, override) => {
    const setup = composition(override);

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(setup.repository.recordPermanentFailureInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorCode: 'CHANNEL_CONFIGURATION_BLOCKED' }),
    );
  });

  it.each([
    ['text capability', { outbound: ['image'] as ChannelCapabilities['outbound'] }],
    ['async reply', { supportsAsyncReply: false }],
    ['idempotent send', { supportsIdempotentSend: false }],
  ])('fails closed when the adapter lacks %s capability', async (_label, capabilityOverride) => {
    const setup = composition({ adapter: adapter(undefined, capabilityOverride) });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(setup.adapter.send).not.toHaveBeenCalled();
    expect(setup.repository.recordPermanentFailureInTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a registry result with the wrong persisted deployment version', async () => {
    const channelAdapter = adapter();
    const setup = composition({
      adapter: channelAdapter,
      registration: { ...registered(channelAdapter), adapterVersion: '2' },
    });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(channelAdapter.send).not.toHaveBeenCalled();
    expect(setup.repository.recordPermanentFailureInTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a registry result for a different persisted account route', async () => {
    const channelAdapter = adapter();
    const setup = composition({
      adapter: channelAdapter,
      registration: { ...registered(channelAdapter), accountId: 'different-account' },
    });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(channelAdapter.send).not.toHaveBeenCalled();
    expect(setup.repository.recordPermanentFailureInTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects an unverified adapter in the production environment', async () => {
    const channelAdapter = adapter();
    const setup = composition({ adapter: channelAdapter, environment: 'production' });

    await expect(setup.handler(queueDelivery())).resolves.toBe('processed');

    expect(channelAdapter.send).not.toHaveBeenCalled();
    expect(setup.repository.recordPermanentFailureInTransaction).toHaveBeenCalledTimes(1);
  });

  it('lets only one concurrent handler acquire the authoritative lease', async () => {
    let releaseSend: (() => void) | undefined;
    const sendStarted = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    let finishSend: (() => void) | undefined;
    const heldSend = new Promise<void>((resolve) => {
      finishSend = resolve;
    });
    const channelAdapter = adapter(
      vi.fn(async () => {
        releaseSend?.();
        await heldSend;
        return { status: 'sent' as const, externalMessageId: 'channel-message-1' };
      }),
    );
    const deliveryRepository = repository();
    vi.mocked(deliveryRepository.acquireLease)
      .mockResolvedValueOnce(LEASE)
      .mockResolvedValueOnce(undefined);
    const setup = composition({ repository: deliveryRepository, adapter: channelAdapter });

    const first = setup.handler(queueDelivery());
    await sendStarted;
    const second = setup.handler(queueDelivery());
    await expect(second).rejects.toBeInstanceOf(RetryableQueueHandlerError);
    finishSend?.();
    await expect(first).resolves.toBe('processed');

    expect(channelAdapter.send).toHaveBeenCalledTimes(1);
    expect(deliveryRepository.recordDeliveredInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ leaseToken: LEASE_TOKEN, attemptNumber: 1 }),
    );
  });

  it('rejects a queue route mismatch before resolving or sending', async () => {
    const setup = composition();

    await expect(
      setup.handler({ ...queueDelivery(), eventName: 'outbound.message.wrong.v1' }),
    ).rejects.toBeInstanceOf(PermanentQueueHandlerError);
    expect(setup.repository.findLocator).not.toHaveBeenCalled();
    expect(setup.adapter.send).not.toHaveBeenCalled();
  });
});
