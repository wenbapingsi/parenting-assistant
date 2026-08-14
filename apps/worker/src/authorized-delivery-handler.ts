import {
  assertChannelAdapterRouteAllowed,
  type ChannelAdapter,
  type ChannelRuntimeEnvironment,
} from '@parenting-assistant/channels';
import {
  OutboundMessageRequestedEventSchema,
  OutboundSendRequestSchema,
  ChannelSendResultSchema,
  type ChannelSendResult,
} from '@parenting-assistant/contracts';
import {
  OutboxEventLoader,
  OutboxValidationError,
  type ConsumableOutboxEvent,
  type IdempotentOutboxConsumer,
  type Queryable,
  type TransactionPort,
} from '@parenting-assistant/db';
import {
  PermanentQueueHandlerError,
  RetryableQueueHandlerError,
  defineIdempotentOutboxJobHandler,
  type IdempotentOutboxJobHandler,
  type OutboxQueueDelivery,
} from '@parenting-assistant/queue';

export const OUTBOUND_DELIVERY_QUEUE = 'delivery' as const;
export const OUTBOUND_MESSAGE_REQUESTED_EVENT = 'outbound.message.requested.v1' as const;
export const AUTHORIZED_DELIVERY_CONSUMER = 'delivery.sender.v1' as const;

const SAFE_FAILURES = Object.freeze({
  configuration: {
    errorCode: 'CHANNEL_CONFIGURATION_BLOCKED',
    operatorSafeSummary: 'The authorized channel route failed a local delivery gate',
  },
  retryable: {
    errorCode: 'CHANNEL_RETRYABLE_FAILURE',
    operatorSafeSummary: 'The channel returned an explicit retryable result',
  },
  permanent: {
    errorCode: 'CHANNEL_PERMANENT_FAILURE',
    operatorSafeSummary: 'The channel returned an explicit permanent result',
  },
  uncertain: {
    errorCode: 'CHANNEL_SEND_UNCERTAIN',
    operatorSafeSummary: 'The channel send outcome could not be proven',
  },
} as const);

export type OutboundDeliveryLocator = Readonly<{
  householdId: string;
  outboundMessageId: string;
  memberId: string;
  bindingId: string;
  triggerOutboxEventId: string;
  consumerName: string;
}>;

export type OutboundDeliveryLease = Readonly<{
  locator: OutboundDeliveryLocator;
  triggerOutboxEventId: string;
  leaseOwner: string;
  leaseToken: string;
  attemptNumber: number;
  maxAttempts: number;
  leasedUntil: string;
  rowVersion: number;
}>;

export type AuthorizedOutboundSend = Readonly<{
  locator: OutboundDeliveryLocator;
  triggerOutboxEventId: string;
  leaseOwner: string;
  leaseToken: string;
  attemptNumber: number;
  maxAttempts: number;
  adapterId: string;
  adapterVersion: string;
  channel: string;
  kind: 'text';
  body: string;
  targetAccountId: string;
  targetExternalUserId: string;
  idempotencyKey: string;
  sourceReceivedAt: string;
}>;

export type OutboundDeliveryTerminalState = Readonly<{
  locator: OutboundDeliveryLocator;
  status: string;
}>;

export type OutboundLocatorResult =
  | Readonly<{ kind: 'ready'; locator: OutboundDeliveryLocator }>
  | Readonly<{ kind: 'consumed' }>
  | Readonly<{ kind: 'unavailable' }>;

export type OutboundAuthorizationResult =
  | Readonly<{ kind: 'authorized'; delivery: AuthorizedOutboundSend }>
  | Readonly<{ kind: 'blocked'; terminal: OutboundDeliveryTerminalState }>;

type DeliveryFence = Readonly<{
  locator: OutboundDeliveryLocator;
  triggerOutboxEventId: string;
  leaseOwner: string;
  leaseToken: string;
  attemptNumber: number;
}>;

export interface OutboundDeliveryRepositoryPort {
  findLocator(input: {
    householdId: string;
    outboxEventId: string;
    consumerName: string;
  }): Promise<OutboundLocatorResult>;
  acquireLease(input: {
    locator: OutboundDeliveryLocator;
    workerId: string;
    leaseMs?: number;
  }): Promise<OutboundDeliveryLease | undefined>;
  authorizeAndStartSend(lease: OutboundDeliveryLease): Promise<OutboundAuthorizationResult>;
  findTerminalState(
    locator: OutboundDeliveryLocator,
  ): Promise<OutboundDeliveryTerminalState | undefined>;
  findTerminalStateInTransaction(
    transaction: Queryable,
    locator: OutboundDeliveryLocator,
  ): Promise<OutboundDeliveryTerminalState | undefined>;
  recordDeliveredInTransaction(
    transaction: Queryable,
    input: DeliveryFence &
      Readonly<{ channelMessageId: string; delivered?: boolean; durationMs?: number }>,
  ): Promise<unknown>;
  recordRetryableFailureInTransaction(
    transaction: Queryable,
    input: DeliveryFence &
      Readonly<{
        errorCode: string;
        operatorSafeSummary: string;
        retryAt: Date;
        durationMs?: number;
      }>,
  ): Promise<unknown>;
  recordPermanentFailureInTransaction(
    transaction: Queryable,
    input: DeliveryFence &
      Readonly<{ errorCode: string; operatorSafeSummary: string; durationMs?: number }>,
  ): Promise<unknown>;
  recordSendUncertainInTransaction(
    transaction: Queryable,
    input: DeliveryFence &
      Readonly<{ errorCode: string; operatorSafeSummary: string; durationMs?: number }>,
  ): Promise<unknown>;
}

export type AuthorizedAdapterRoute = Readonly<{
  adapterId: string;
  adapterVersion: string;
  channel: string;
  accountId: string;
}>;

export type RegisteredAuthorizedAdapter = AuthorizedAdapterRoute &
  Readonly<{ adapter: ChannelAdapter }>;

/** The resolver is an allowlisted registry; its returned route is checked again by this handler. */
export type AuthorizedChannelAdapterResolver = (
  route: AuthorizedAdapterRoute,
) => RegisteredAuthorizedAdapter | undefined;

export type DeliveryWindowInput = Readonly<{
  deliveryKind: 'conversation_reply' | 'onboarding';
  sourceAuthority: 'inbound_received_at' | 'onboarding_created_at';
  adapterId: string;
  adapterVersion: string;
  channel: string;
  activeWindowPolicy: string;
  sourceAt: string;
  now: Date;
}>;

export type DeliveryWindowDecision =
  | Readonly<{ allowed: true }>
  | Readonly<{ allowed: false; code: 'CHANNEL_WINDOW_CLOSED' | 'CHANNEL_WINDOW_UNKNOWN' }>;

export interface DeliveryWindowPolicy {
  evaluate(input: DeliveryWindowInput): DeliveryWindowDecision;
}

export type DeliveryRetryPolicyInput = Readonly<{
  attemptNumber: number;
  retryAfterMs?: number;
  now: Date;
}>;

export type DeliveryRetryPolicy = (input: DeliveryRetryPolicyInput) => Date;

export type AuthorizedDeliveryHandlerOptions = Readonly<{
  transactions: TransactionPort;
  consumer: IdempotentOutboxConsumer;
  repository: OutboundDeliveryRepositoryPort;
  resolveAdapter: AuthorizedChannelAdapterResolver;
  windowPolicy: DeliveryWindowPolicy;
  environment: ChannelRuntimeEnvironment;
  outboundEnabled: boolean;
  workerId: string;
  leaseMs?: number;
  retryPolicy?: DeliveryRetryPolicy;
  now?: () => Date;
}>;

/**
 * Creates the only persistent bound-message sender in the worker package.
 *
 * PostgreSQL derives the recipient and route. Redis supplies only the outbox
 * reference. Once the repository admits a send, every ambiguous outcome is
 * recorded as uncertain and is never converted into an automatic retry.
 */
export function createAuthorizedDeliveryQueueHandler(
  options: AuthorizedDeliveryHandlerOptions,
): IdempotentOutboxJobHandler {
  validateOptions(options);
  const retryPolicy = options.retryPolicy ?? defaultRetryPolicy;
  const clock = options.now ?? (() => new Date());

  return defineIdempotentOutboxJobHandler(AUTHORIZED_DELIVERY_CONSUMER, async (delivery) => {
    assertQueueRoute(delivery);

    const event = await loadDeliveryEvent(options.transactions, delivery);
    const outboundMessageId = parseDeliveryEvent(event);
    const located = await options.repository.findLocator({
      householdId: delivery.householdId,
      outboxEventId: delivery.outboxEventId,
      consumerName: AUTHORIZED_DELIVERY_CONSUMER,
    });
    if (located.kind === 'consumed') return 'duplicate';
    if (located.kind === 'unavailable' || located.locator.outboundMessageId !== outboundMessageId) {
      throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
    }
    const locator = located.locator;

    const terminal = await options.repository.findTerminalState(locator);
    if (terminal !== undefined) {
      return await consumeTerminal(options, delivery, locator);
    }

    const lease = await options.repository.acquireLease({
      locator,
      workerId: options.workerId,
      ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
    });
    if (lease === undefined) {
      const racedTerminal = await options.repository.findTerminalState(locator);
      if (racedTerminal !== undefined) {
        return await consumeTerminal(options, delivery, locator);
      }
      throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
    }

    const authorization = await options.repository.authorizeAndStartSend(lease);
    if (authorization.kind === 'blocked') {
      return await consumeTerminal(options, delivery, locator);
    }
    const authorized = authorization.delivery;
    assertAuthorizedFence(authorized, lease, locator);

    const gate = evaluateLocalDeliveryGates(options, authorized, clock());
    if (!gate.allowed) {
      return await completeEffect(options, delivery, locator, async (transaction) =>
        options.repository.recordPermanentFailureInTransaction(transaction, {
          ...fence(authorized),
          ...SAFE_FAILURES.configuration,
        }),
      );
    }

    const request = OutboundSendRequestSchema.safeParse({
      outboundMessageId: authorized.locator.outboundMessageId,
      idempotencyKey: authorized.idempotencyKey,
      accountId: authorized.targetAccountId,
      externalUserId: authorized.targetExternalUserId,
      kind: authorized.kind,
      text: authorized.body,
    });
    if (!request.success) {
      return await completeEffect(options, delivery, locator, async (transaction) =>
        options.repository.recordPermanentFailureInTransaction(transaction, {
          ...fence(authorized),
          ...SAFE_FAILURES.configuration,
        }),
      );
    }

    const startedAt = clock();
    if (delivery.signal.aborted) {
      return await completeUncertain(options, delivery, locator, authorized, startedAt, startedAt);
    }
    let candidate: unknown;
    try {
      candidate = await gate.adapter.send(request.data, { signal: delivery.signal });
    } catch {
      return await completeUncertain(options, delivery, locator, authorized, startedAt, clock());
    }
    if (delivery.signal.aborted) {
      return await completeUncertain(options, delivery, locator, authorized, startedAt, clock());
    }
    const parsed = ChannelSendResultSchema.safeParse(candidate);
    if (!parsed.success) {
      return await completeUncertain(options, delivery, locator, authorized, startedAt, clock());
    }
    const durationMs = elapsedMilliseconds(startedAt, clock());
    return await completeChannelResult(
      options,
      delivery,
      locator,
      authorized,
      parsed.data,
      durationMs,
      retryPolicy,
      clock,
    );
  });
}

type LocalGateResult =
  Readonly<{ allowed: true; adapter: ChannelAdapter }> | Readonly<{ allowed: false }>;

function evaluateLocalDeliveryGates(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: AuthorizedOutboundSend,
  now: Date,
): LocalGateResult {
  const adapter = resolveAuthorizedTextAdapter({
    resolveAdapter: options.resolveAdapter,
    windowPolicy: options.windowPolicy,
    environment: options.environment,
    outboundEnabled: options.outboundEnabled,
    route: {
      adapterId: delivery.adapterId,
      adapterVersion: delivery.adapterVersion,
      channel: delivery.channel,
      accountId: delivery.targetAccountId,
    },
    body: delivery.body,
    deliveryKind: 'conversation_reply',
    sourceAuthority: 'inbound_received_at',
    sourceAt: delivery.sourceReceivedAt,
    now,
  });
  return adapter === undefined ? { allowed: false } : { allowed: true, adapter };
}

export type AuthorizedTextAdapterGateInput = Readonly<{
  resolveAdapter: AuthorizedChannelAdapterResolver;
  windowPolicy: DeliveryWindowPolicy;
  environment: ChannelRuntimeEnvironment;
  outboundEnabled: boolean;
  route: AuthorizedAdapterRoute;
  body: string;
  deliveryKind: DeliveryWindowInput['deliveryKind'];
  sourceAuthority: DeliveryWindowInput['sourceAuthority'];
  sourceAt: string;
  now: Date;
}>;

/** Shared fail-closed adapter, deployment, capability, payload, and window gate. */
export function resolveAuthorizedTextAdapter(
  input: AuthorizedTextAdapterGateInput,
): ChannelAdapter | undefined {
  try {
    if (
      !input.outboundEnabled ||
      !validDate(input.now) ||
      !isRuntimeEnvironment(input.environment) ||
      typeof input.body !== 'string' ||
      typeof input.sourceAt !== 'string'
    ) {
      return undefined;
    }
    const registered = input.resolveAdapter(input.route);
    if (
      registered === undefined ||
      registered.adapterId !== input.route.adapterId ||
      registered.adapterVersion !== input.route.adapterVersion ||
      registered.channel !== input.route.channel ||
      registered.accountId !== input.route.accountId
    ) {
      return undefined;
    }
    const adapter = registered.adapter;
    assertChannelAdapterRouteAllowed(adapter, {
      adapterId: input.route.adapterId,
      channel: input.route.channel,
      kind: 'text',
      environment: input.environment,
      requireIdempotentSend: true,
    });
    if (
      !adapter.capabilities.supportsAsyncReply ||
      Buffer.byteLength(input.body, 'utf8') > adapter.capabilities.maxPayloadBytes
    ) {
      return undefined;
    }
    const window = input.windowPolicy.evaluate({
      deliveryKind: input.deliveryKind,
      sourceAuthority: input.sourceAuthority,
      adapterId: input.route.adapterId,
      adapterVersion: input.route.adapterVersion,
      channel: input.route.channel,
      activeWindowPolicy: adapter.capabilities.activeWindowPolicy,
      sourceAt: input.sourceAt,
      now: input.now,
    });
    return window.allowed === true ? adapter : undefined;
  } catch {
    return undefined;
  }
}

async function completeChannelResult(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: OutboxQueueDelivery,
  locator: OutboundDeliveryLocator,
  authorized: AuthorizedOutboundSend,
  result: ChannelSendResult,
  durationMs: number,
  retryPolicy: DeliveryRetryPolicy,
  clock: () => Date,
): Promise<'processed' | 'duplicate'> {
  if (result.status === 'sent') {
    return await completeEffect(options, delivery, locator, async (transaction) =>
      options.repository.recordDeliveredInTransaction(transaction, {
        ...fence(authorized),
        channelMessageId: result.externalMessageId,
        ...(result.delivered === undefined ? {} : { delivered: result.delivered }),
        durationMs,
      }),
    );
  }
  if (result.status === 'permanent_failure') {
    return await completeEffect(options, delivery, locator, async (transaction) =>
      options.repository.recordPermanentFailureInTransaction(transaction, {
        ...fence(authorized),
        ...SAFE_FAILURES.permanent,
        durationMs,
      }),
    );
  }
  const now = clock();
  let retryAt: Date;
  try {
    retryAt = retryPolicy({
      attemptNumber: authorized.attemptNumber,
      ...(result.retryAfterMs === undefined ? {} : { retryAfterMs: result.retryAfterMs }),
      now,
    });
    if (!validDate(retryAt) || retryAt.valueOf() < now.valueOf()) throw new Error('invalid retry');
  } catch {
    return await completeUncertain(options, delivery, locator, authorized, now, now);
  }
  return await completeEffect(options, delivery, locator, async (transaction) =>
    options.repository.recordRetryableFailureInTransaction(transaction, {
      ...fence(authorized),
      ...SAFE_FAILURES.retryable,
      retryAt,
      durationMs,
    }),
  );
}

async function completeUncertain(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: OutboxQueueDelivery,
  locator: OutboundDeliveryLocator,
  authorized: AuthorizedOutboundSend,
  startedAt: Date,
  completedAt: Date,
): Promise<'processed' | 'duplicate'> {
  return await completeEffect(options, delivery, locator, async (transaction) =>
    options.repository.recordSendUncertainInTransaction(transaction, {
      ...fence(authorized),
      ...SAFE_FAILURES.uncertain,
      durationMs: elapsedMilliseconds(startedAt, completedAt),
    }),
  );
}

async function completeEffect(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: OutboxQueueDelivery,
  locator: OutboundDeliveryLocator,
  record: (transaction: Queryable) => Promise<unknown>,
): Promise<'processed' | 'duplicate'> {
  return await options.consumer.consumeOnce(
    consumptionInput(delivery),
    async (event, transaction) => {
      assertSameDeliveryEvent(event, delivery, locator.outboundMessageId);
      const recorded = await record(transaction);
      if (recorded === undefined) {
        throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
      }
    },
  );
}

async function consumeTerminal(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: OutboxQueueDelivery,
  locator: OutboundDeliveryLocator,
): Promise<'processed' | 'duplicate'> {
  return await options.consumer.consumeOnce(
    consumptionInput(delivery),
    async (event, transaction) => {
      assertSameDeliveryEvent(event, delivery, locator.outboundMessageId);
      const terminal = await options.repository.findTerminalStateInTransaction(
        transaction,
        locator,
      );
      if (terminal === undefined) {
        throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
      }
    },
  );
}

async function loadDeliveryEvent(
  transactions: TransactionPort,
  delivery: OutboxQueueDelivery,
): Promise<ConsumableOutboxEvent> {
  try {
    return await transactions.withTransaction(async (transaction) =>
      new OutboxEventLoader(transaction).load({
        householdId: delivery.householdId,
        outboxEventId: delivery.outboxEventId,
        queueName: delivery.queueClass,
        eventName: delivery.eventName,
      }),
    );
  } catch (error) {
    if (error instanceof OutboxValidationError) {
      throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_FOUND');
    }
    throw error;
  }
}

function parseDeliveryEvent(event: ConsumableOutboxEvent): string {
  const parsed = OutboundMessageRequestedEventSchema.safeParse({
    id: event.id,
    type: event.eventName,
    payload: event.payload,
  });
  if (
    !parsed.success ||
    event.aggregateType !== 'outbound_message' ||
    event.aggregateId !== parsed.data.payload.outboundMessageId
  ) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
  return parsed.data.payload.outboundMessageId;
}

function assertSameDeliveryEvent(
  event: ConsumableOutboxEvent,
  delivery: OutboxQueueDelivery,
  outboundMessageId: string,
): void {
  if (
    event.id !== delivery.outboxEventId ||
    event.householdId !== delivery.householdId ||
    event.queueName !== OUTBOUND_DELIVERY_QUEUE ||
    event.eventName !== OUTBOUND_MESSAGE_REQUESTED_EVENT ||
    parseDeliveryEvent(event) !== outboundMessageId
  ) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
}

function assertQueueRoute(delivery: OutboxQueueDelivery): void {
  if (
    delivery.queueClass !== OUTBOUND_DELIVERY_QUEUE ||
    delivery.eventName !== OUTBOUND_MESSAGE_REQUESTED_EVENT
  ) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
}

function assertAuthorizedFence(
  authorized: AuthorizedOutboundSend,
  lease: OutboundDeliveryLease,
  locator: OutboundDeliveryLocator,
): void {
  if (
    authorized.locator.householdId !== locator.householdId ||
    authorized.locator.outboundMessageId !== locator.outboundMessageId ||
    authorized.locator.memberId !== locator.memberId ||
    authorized.locator.bindingId !== locator.bindingId ||
    authorized.locator.triggerOutboxEventId !== locator.triggerOutboxEventId ||
    authorized.locator.consumerName !== locator.consumerName ||
    authorized.triggerOutboxEventId !== locator.triggerOutboxEventId ||
    lease.locator.householdId !== locator.householdId ||
    lease.locator.outboundMessageId !== locator.outboundMessageId ||
    lease.locator.memberId !== locator.memberId ||
    lease.locator.bindingId !== locator.bindingId ||
    lease.locator.triggerOutboxEventId !== locator.triggerOutboxEventId ||
    lease.locator.consumerName !== locator.consumerName ||
    lease.triggerOutboxEventId !== locator.triggerOutboxEventId ||
    authorized.leaseOwner !== lease.leaseOwner ||
    authorized.leaseToken !== lease.leaseToken ||
    authorized.attemptNumber !== lease.attemptNumber
  ) {
    throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
  }
}

function fence(delivery: AuthorizedOutboundSend): DeliveryFence {
  return {
    locator: delivery.locator,
    triggerOutboxEventId: delivery.triggerOutboxEventId,
    leaseOwner: delivery.leaseOwner,
    leaseToken: delivery.leaseToken,
    attemptNumber: delivery.attemptNumber,
  };
}

function consumptionInput(delivery: OutboxQueueDelivery) {
  return {
    householdId: delivery.householdId,
    outboxEventId: delivery.outboxEventId,
    queueName: OUTBOUND_DELIVERY_QUEUE,
    eventName: OUTBOUND_MESSAGE_REQUESTED_EVENT,
    consumerName: AUTHORIZED_DELIVERY_CONSUMER,
  } as const;
}

function defaultRetryPolicy(input: DeliveryRetryPolicyInput): Date {
  const exponential = Math.min(300_000, 1_000 * 2 ** Math.max(0, input.attemptNumber - 1));
  const requested = input.retryAfterMs;
  const delay =
    requested === undefined ? exponential : Math.min(86_400_000, Math.max(exponential, requested));
  return new Date(input.now.valueOf() + delay);
}

function elapsedMilliseconds(startedAt: Date, completedAt: Date): number {
  if (!validDate(startedAt) || !validDate(completedAt)) return 0;
  return Math.max(0, Math.min(86_400_000, completedAt.valueOf() - startedAt.valueOf()));
}

function validDate(value: Date): boolean {
  return value instanceof Date && Number.isFinite(value.valueOf());
}

function validateOptions(options: AuthorizedDeliveryHandlerOptions): void {
  if (
    typeof options.transactions?.withTransaction !== 'function' ||
    typeof options.consumer?.consumeOnce !== 'function' ||
    typeof options.repository?.findLocator !== 'function' ||
    typeof options.repository.acquireLease !== 'function' ||
    typeof options.repository.authorizeAndStartSend !== 'function' ||
    typeof options.resolveAdapter !== 'function' ||
    typeof options.windowPolicy?.evaluate !== 'function' ||
    typeof options.outboundEnabled !== 'boolean' ||
    !isRuntimeEnvironment(options.environment) ||
    !/^[a-z][a-z0-9_.-]{0,127}$/u.test(options.workerId)
  ) {
    throw new TypeError('Authorized delivery composition is incomplete');
  }
  if (
    options.leaseMs !== undefined &&
    (!Number.isSafeInteger(options.leaseMs) || options.leaseMs < 1_000 || options.leaseMs > 900_000)
  ) {
    throw new TypeError('leaseMs must be an integer from 1000 to 900000');
  }
}

function isRuntimeEnvironment(value: unknown): value is ChannelRuntimeEnvironment {
  return value === 'development' || value === 'test' || value === 'production';
}
