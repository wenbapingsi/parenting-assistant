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
  DEFAULT_OUTBOUND_DELIVERY_LEASE_MS,
  OutboxEventLoader,
  OutboxValidationError,
  type ConsumableOutboxEvent,
  type IdempotentOutboxConsumer,
  type Queryable,
  type TransactionPort,
} from '@parenting-assistant/db';
import {
  DEFAULT_QUEUE_POLICIES,
  PermanentQueueHandlerError,
  QueueHandlerError,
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
  leaseExpiresAt: string;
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
  findLocator(
    input: {
      householdId: string;
      outboxEventId: string;
      consumerName: string;
    },
    signal?: AbortSignal,
  ): Promise<OutboundLocatorResult>;
  acquireLease(
    input: {
      locator: OutboundDeliveryLocator;
      workerId: string;
      leaseMs?: number;
    },
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryLease | undefined>;
  authorizeAndStartSend(
    lease: OutboundDeliveryLease,
    signal?: AbortSignal,
  ): Promise<OutboundAuthorizationResult>;
  findTerminalState(
    locator: OutboundDeliveryLocator,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryTerminalState | undefined>;
  findTerminalStateInTransaction(
    transaction: Queryable,
    locator: OutboundDeliveryLocator,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryTerminalState | undefined>;
  recordDeliveredInTransaction(
    transaction: Queryable,
    input: DeliveryFence &
      Readonly<{ channelMessageId: string; delivered?: boolean; durationMs?: number }>,
    signal?: AbortSignal,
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
    signal?: AbortSignal,
  ): Promise<unknown>;
  recordPermanentFailureInTransaction(
    transaction: Queryable,
    input: DeliveryFence &
      Readonly<{ errorCode: string; operatorSafeSummary: string; durationMs?: number }>,
    signal?: AbortSignal,
  ): Promise<unknown>;
  recordSendUncertainInTransaction(
    transaction: Queryable,
    input: DeliveryFence &
      Readonly<{ errorCode: string; operatorSafeSummary: string; durationMs?: number }>,
    signal?: AbortSignal,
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

export type DeliveryExecutionTiming = Readonly<{
  /** Maximum time granted to the channel transport itself. */
  transportTimeoutMs: number;
  /** Time kept after transport for the durable outcome/receipt transaction. */
  finalizationReserveMs: number;
  /** BullMQ processor timeout for the delivery route. */
  handlerTimeoutMs: number;
  /** BullMQ lock duration for the delivery route. */
  bullLockDurationMs: number;
  /** PostgreSQL delivery lease duration requested by the worker. */
  leaseMs: number;
}>;

export type DeliveryExecutionTimingInput = Partial<DeliveryExecutionTiming>;

export const DEFAULT_DELIVERY_EXECUTION_TIMING: DeliveryExecutionTiming = Object.freeze({
  transportTimeoutMs: 10_000,
  finalizationReserveMs: 5_000,
  handlerTimeoutMs: DEFAULT_QUEUE_POLICIES.delivery.timeoutMs,
  bullLockDurationMs: DEFAULT_QUEUE_POLICIES.delivery.lockDurationMs,
  leaseMs: DEFAULT_OUTBOUND_DELIVERY_LEASE_MS,
});

export type AuthorizedDeliveryHandlerOptions = Readonly<{
  transactions: TransactionPort;
  consumer: IdempotentOutboxConsumer;
  repository: OutboundDeliveryRepositoryPort;
  resolveAdapter: AuthorizedChannelAdapterResolver;
  windowPolicy: DeliveryWindowPolicy;
  environment: ChannelRuntimeEnvironment;
  outboundEnabled: boolean;
  workerId: string;
  /** @deprecated Prefer `timing.leaseMs`; retained for composition compatibility. */
  leaseMs?: number;
  timing?: DeliveryExecutionTimingInput;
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
  const timing = resolveDeliveryExecutionTiming(options.timing, options.leaseMs);

  return defineIdempotentOutboxJobHandler(AUTHORIZED_DELIVERY_CONSUMER, async (delivery) => {
    const handlerStartedAt = clock();
    assertQueueRoute(delivery);
    assertParentActive(delivery.signal);

    const event = await loadDeliveryEvent(options.transactions, delivery);
    const outboundMessageId = parseDeliveryEvent(event);
    const located = await runParentCancellable(delivery.signal, () =>
      options.repository.findLocator(
        {
          householdId: delivery.householdId,
          outboxEventId: delivery.outboxEventId,
          consumerName: AUTHORIZED_DELIVERY_CONSUMER,
        },
        delivery.signal,
      ),
    );
    if (located.kind === 'consumed') return 'duplicate';
    if (located.kind === 'unavailable' || located.locator.outboundMessageId !== outboundMessageId) {
      throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_AUTHORIZED');
    }
    const locator = located.locator;

    const terminal = await runParentCancellable(delivery.signal, () =>
      options.repository.findTerminalState(locator, delivery.signal),
    );
    if (terminal !== undefined) {
      return await consumeTerminal(options, delivery, locator, timing.finalizationReserveMs);
    }

    const lease = await runParentCancellable(delivery.signal, () =>
      options.repository.acquireLease(
        {
          locator,
          workerId: options.workerId,
          leaseMs: timing.leaseMs,
        },
        delivery.signal,
      ),
    );
    if (lease === undefined) {
      const racedTerminal = await runParentCancellable(delivery.signal, () =>
        options.repository.findTerminalState(locator, delivery.signal),
      );
      if (racedTerminal !== undefined) {
        return await consumeTerminal(options, delivery, locator, timing.finalizationReserveMs);
      }
      throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
    }

    const authorization = await runParentCancellable(
      delivery.signal,
      () => options.repository.authorizeAndStartSend(lease, delivery.signal),
      false,
    );
    if (authorization.kind === 'blocked') {
      return await consumeTerminal(options, delivery, locator, timing.finalizationReserveMs);
    }
    const authorized = authorization.delivery;
    assertAuthorizedFence(authorized, lease, locator);
    if (delivery.signal.aborted) {
      const abortedAt = clock();
      return await completeUncertain(
        options,
        delivery,
        locator,
        authorized,
        abortedAt,
        abortedAt,
        timing.finalizationReserveMs,
      );
    }

    const gate = evaluateLocalDeliveryGates(options, authorized, clock());
    if (!gate.allowed) {
      return await completeEffect(
        options,
        delivery,
        locator,
        timing.finalizationReserveMs,
        async (transaction, finalizationSignal) =>
          options.repository.recordPermanentFailureInTransaction(
            transaction,
            {
              ...fence(authorized),
              ...SAFE_FAILURES.configuration,
            },
            finalizationSignal,
          ),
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
      return await completeEffect(
        options,
        delivery,
        locator,
        timing.finalizationReserveMs,
        async (transaction, finalizationSignal) =>
          options.repository.recordPermanentFailureInTransaction(
            transaction,
            {
              ...fence(authorized),
              ...SAFE_FAILURES.configuration,
            },
            finalizationSignal,
          ),
      );
    }

    const startedAt = clock();
    const transport = beginBoundedTransport({
      parentSignal: delivery.signal,
      leaseExpiresAt: authorized.leaseExpiresAt,
      handlerStartedAt,
      now: startedAt,
      timing,
    });
    if (transport === undefined) {
      return await completeUncertain(
        options,
        delivery,
        locator,
        authorized,
        startedAt,
        startedAt,
        timing.finalizationReserveMs,
      );
    }
    let transportResult: BoundedTransportResult;
    try {
      transportResult = await invokeBoundedTransport(transport, (signal) =>
        gate.adapter.send(request.data, { signal }),
      );
    } finally {
      transport.dispose();
    }
    if (
      transportResult.kind !== 'completed' ||
      delivery.signal.aborted ||
      transport.signal.aborted
    ) {
      return await completeUncertain(
        options,
        delivery,
        locator,
        authorized,
        startedAt,
        clock(),
        timing.finalizationReserveMs,
      );
    }
    const parsed = ChannelSendResultSchema.safeParse(transportResult.value);
    if (!parsed.success) {
      return await completeUncertain(
        options,
        delivery,
        locator,
        authorized,
        startedAt,
        clock(),
        timing.finalizationReserveMs,
      );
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
      timing.finalizationReserveMs,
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

export type BoundedTransport = Readonly<{
  signal: AbortSignal;
  dispose(): void;
}>;

export type BoundedTransportResult =
  | Readonly<{ kind: 'completed'; value: unknown }>
  | Readonly<{ kind: 'aborted' }>
  | Readonly<{ kind: 'threw' }>;

type BeginBoundedTransportInput = Readonly<{
  parentSignal: AbortSignal;
  leaseExpiresAt: string;
  handlerStartedAt: Date;
  now: Date;
  timing: DeliveryExecutionTiming;
}>;

/**
 * Creates a transport-only signal after proving that both the Bull handler and
 * the PostgreSQL lease still have room for the full transport budget plus the
 * durable finalization reserve. Once `sending` has committed, an unavailable
 * budget is outcome-unknown and the caller must not invoke the adapter.
 */
export function beginBoundedTransport(
  input: BeginBoundedTransportInput,
): BoundedTransport | undefined {
  if (
    input.parentSignal.aborted ||
    !validDate(input.handlerStartedAt) ||
    !validDate(input.now) ||
    input.now.valueOf() < input.handlerStartedAt.valueOf()
  ) {
    return undefined;
  }
  const leaseExpiresAt = strictIsoInstant(input.leaseExpiresAt);
  if (leaseExpiresAt === undefined) return undefined;
  const requiredRemainingMs = input.timing.transportTimeoutMs + input.timing.finalizationReserveMs;
  const handlerRemainingMs =
    input.handlerStartedAt.valueOf() + input.timing.handlerTimeoutMs - input.now.valueOf();
  const leaseRemainingMs = leaseExpiresAt.valueOf() - input.now.valueOf();
  if (handlerRemainingMs <= requiredRemainingMs || leaseRemainingMs <= requiredRemainingMs) {
    return undefined;
  }

  const controller = new AbortController();
  const abortFromParent = (): void => controller.abort();
  input.parentSignal.addEventListener('abort', abortFromParent, { once: true });
  if (input.parentSignal.aborted) controller.abort();
  const timer = setTimeout(() => controller.abort(), input.timing.transportTimeoutMs);
  timer.unref();
  let disposed = false;
  return Object.freeze({
    signal: controller.signal,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      input.parentSignal.removeEventListener('abort', abortFromParent);
    },
  });
}

/**
 * Stops awaiting an adapter at the transport deadline even when the adapter
 * ignores AbortSignal. The detached promise remains observed, while the caller
 * gets the reserved time to persist `send_uncertain` and must never retry from
 * a result that arrives after the signal aborts.
 */
export async function invokeBoundedTransport(
  transport: BoundedTransport,
  send: (signal: AbortSignal) => Promise<unknown>,
): Promise<BoundedTransportResult> {
  let removeAbortListener = (): void => undefined;
  const aborted = new Promise<BoundedTransportResult>((resolve) => {
    const onAbort = (): void => resolve(Object.freeze({ kind: 'aborted' as const }));
    removeAbortListener = () => transport.signal.removeEventListener('abort', onAbort);
    if (transport.signal.aborted) onAbort();
    else transport.signal.addEventListener('abort', onAbort, { once: true });
  });
  if (transport.signal.aborted) {
    removeAbortListener();
    return Object.freeze({ kind: 'aborted' });
  }

  let completed: Promise<BoundedTransportResult>;
  try {
    completed = Promise.resolve(send(transport.signal)).then(
      (value) => Object.freeze({ kind: 'completed' as const, value }),
      () => Object.freeze({ kind: 'threw' as const }),
    );
  } catch {
    removeAbortListener();
    return Object.freeze({ kind: 'threw' });
  }
  try {
    return await Promise.race([completed, aborted]);
  } finally {
    removeAbortListener();
  }
}

export function resolveDeliveryExecutionTiming(
  input: DeliveryExecutionTimingInput | undefined,
  legacyLeaseMs?: number,
): DeliveryExecutionTiming {
  if (
    input !== undefined &&
    (typeof input !== 'object' || input === null || Array.isArray(input))
  ) {
    throw new TypeError('Delivery timing policy is invalid');
  }
  const timing = Object.freeze({
    transportTimeoutMs: timingInteger(
      input?.transportTimeoutMs ?? DEFAULT_DELIVERY_EXECUTION_TIMING.transportTimeoutMs,
      1,
      900_000,
    ),
    finalizationReserveMs: timingInteger(
      input?.finalizationReserveMs ?? DEFAULT_DELIVERY_EXECUTION_TIMING.finalizationReserveMs,
      1,
      900_000,
    ),
    handlerTimeoutMs: timingInteger(
      input?.handlerTimeoutMs ?? DEFAULT_DELIVERY_EXECUTION_TIMING.handlerTimeoutMs,
      100,
      900_000,
    ),
    bullLockDurationMs: timingInteger(
      input?.bullLockDurationMs ?? DEFAULT_DELIVERY_EXECUTION_TIMING.bullLockDurationMs,
      1_000,
      3_600_000,
    ),
    leaseMs: timingInteger(
      legacyLeaseMs ?? input?.leaseMs ?? DEFAULT_DELIVERY_EXECUTION_TIMING.leaseMs,
      1_000,
      900_000,
    ),
  });
  if (
    legacyLeaseMs !== undefined &&
    input?.leaseMs !== undefined &&
    legacyLeaseMs !== input.leaseMs
  ) {
    throw new TypeError('Delivery lease timing is configured inconsistently');
  }
  if (
    timing.transportTimeoutMs + timing.finalizationReserveMs >= timing.handlerTimeoutMs ||
    timing.handlerTimeoutMs >= timing.bullLockDurationMs ||
    timing.bullLockDurationMs >= timing.leaseMs
  ) {
    throw new TypeError(
      'Delivery timing must satisfy transport plus reserve < handler < Bull lock < lease',
    );
  }
  return timing;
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
  finalizationTimeoutMs: number,
): Promise<'processed' | 'duplicate'> {
  if (result.status === 'sent') {
    return await completeEffect(
      options,
      delivery,
      locator,
      finalizationTimeoutMs,
      async (transaction, finalizationSignal) =>
        options.repository.recordDeliveredInTransaction(
          transaction,
          {
            ...fence(authorized),
            channelMessageId: result.externalMessageId,
            ...(result.delivered === undefined ? {} : { delivered: result.delivered }),
            durationMs,
          },
          finalizationSignal,
        ),
    );
  }
  if (result.status === 'permanent_failure') {
    return await completeEffect(
      options,
      delivery,
      locator,
      finalizationTimeoutMs,
      async (transaction, finalizationSignal) =>
        options.repository.recordPermanentFailureInTransaction(
          transaction,
          {
            ...fence(authorized),
            ...SAFE_FAILURES.permanent,
            durationMs,
          },
          finalizationSignal,
        ),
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
    return await completeUncertain(
      options,
      delivery,
      locator,
      authorized,
      now,
      now,
      finalizationTimeoutMs,
    );
  }
  return await completeEffect(
    options,
    delivery,
    locator,
    finalizationTimeoutMs,
    async (transaction, finalizationSignal) =>
      options.repository.recordRetryableFailureInTransaction(
        transaction,
        {
          ...fence(authorized),
          ...SAFE_FAILURES.retryable,
          retryAt,
          durationMs,
        },
        finalizationSignal,
      ),
  );
}

async function completeUncertain(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: OutboxQueueDelivery,
  locator: OutboundDeliveryLocator,
  authorized: AuthorizedOutboundSend,
  startedAt: Date,
  completedAt: Date,
  finalizationTimeoutMs: number,
): Promise<'processed' | 'duplicate'> {
  return await completeEffect(
    options,
    delivery,
    locator,
    finalizationTimeoutMs,
    async (transaction, finalizationSignal) =>
      options.repository.recordSendUncertainInTransaction(
        transaction,
        {
          ...fence(authorized),
          ...SAFE_FAILURES.uncertain,
          durationMs: elapsedMilliseconds(startedAt, completedAt),
        },
        finalizationSignal,
      ),
  );
}

async function completeEffect(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: OutboxQueueDelivery,
  locator: OutboundDeliveryLocator,
  finalizationTimeoutMs: number,
  record: (transaction: Queryable, signal: AbortSignal) => Promise<unknown>,
): Promise<'processed' | 'duplicate'> {
  try {
    return await withIndependentFinalizationSignal(
      finalizationTimeoutMs,
      async (finalizationSignal) =>
        await options.consumer.consumeOnce(
          consumptionInput(delivery),
          async (event, transaction) => {
            assertSameDeliveryEvent(event, delivery, locator.outboundMessageId);
            const recorded = await record(transaction, finalizationSignal);
            if (recorded === undefined) {
              throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
            }
          },
          finalizationSignal,
        ),
    );
  } catch (error) {
    if (error instanceof QueueHandlerError) throw error;
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
}

async function consumeTerminal(
  options: AuthorizedDeliveryHandlerOptions,
  delivery: OutboxQueueDelivery,
  locator: OutboundDeliveryLocator,
  finalizationTimeoutMs: number,
): Promise<'processed' | 'duplicate'> {
  try {
    return await withIndependentFinalizationSignal(
      finalizationTimeoutMs,
      async (finalizationSignal) =>
        await options.consumer.consumeOnce(
          consumptionInput(delivery),
          async (event, transaction) => {
            assertSameDeliveryEvent(event, delivery, locator.outboundMessageId);
            const terminal = await options.repository.findTerminalStateInTransaction(
              transaction,
              locator,
              finalizationSignal,
            );
            if (terminal === undefined) {
              throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
            }
          },
          finalizationSignal,
        ),
    );
  } catch (error) {
    if (error instanceof QueueHandlerError) throw error;
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
}

/**
 * Delivery outcome finalization must not inherit an already-aborted BullMQ
 * signal after the channel may have accepted a send. It receives a fresh,
 * strictly bounded signal so PostgreSQL either commits the fenced outcome and
 * receipt or cancels/rolls back; an uncommitted `sending` lease is later
 * recovered as `send_uncertain` and is never blindly retried.
 */
export async function withIndependentFinalizationSignal<Value>(
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<Value>,
): Promise<Value> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 900_000) {
    throw new TypeError('Finalization timeout is invalid');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    return await operation(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function loadDeliveryEvent(
  transactions: TransactionPort,
  delivery: OutboxQueueDelivery,
): Promise<ConsumableOutboxEvent> {
  assertParentActive(delivery.signal);
  try {
    const event = await transactions.withTransaction(
      async (transaction) =>
        new OutboxEventLoader(transaction).load({
          householdId: delivery.householdId,
          outboxEventId: delivery.outboxEventId,
          queueName: delivery.queueClass,
          eventName: delivery.eventName,
        }),
      delivery.signal,
    );
    assertParentActive(delivery.signal);
    return event;
  } catch (error) {
    if (delivery.signal.aborted) {
      throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
    }
    if (error instanceof OutboxValidationError) {
      throw new PermanentQueueHandlerError('QUEUE_EVENT_NOT_FOUND');
    }
    throw error;
  }
}

async function runParentCancellable<Value>(
  signal: AbortSignal,
  operation: () => Promise<Value>,
  assertActiveAfter = true,
): Promise<Value> {
  assertParentActive(signal);
  try {
    const result = await operation();
    if (assertActiveAfter) assertParentActive(signal);
    return result;
  } catch (error) {
    if (signal.aborted) {
      throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
    }
    if (error instanceof QueueHandlerError) throw error;
    throw new RetryableQueueHandlerError('QUEUE_HANDLER_RETRYABLE_FAILURE');
  }
}

function assertParentActive(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new RetryableQueueHandlerError('QUEUE_WORKER_ABORTED');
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
    authorized.attemptNumber !== lease.attemptNumber ||
    authorized.maxAttempts !== lease.maxAttempts ||
    authorized.leaseExpiresAt !== lease.leasedUntil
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

function strictIsoInstant(value: string): Date | undefined {
  if (typeof value !== 'string') return undefined;
  const parsed = new Date(value);
  return validDate(parsed) && parsed.toISOString() === value ? parsed : undefined;
}

function timingInteger(value: number, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new TypeError('Delivery timing policy is invalid');
  }
  return value;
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
  resolveDeliveryExecutionTiming(options.timing, options.leaseMs);
}

function isRuntimeEnvironment(value: unknown): value is ChannelRuntimeEnvironment {
  return value === 'development' || value === 'test' || value === 'production';
}
