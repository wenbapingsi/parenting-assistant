import type { ChannelRuntimeEnvironment } from '@parenting-assistant/channels';
import {
  ChannelSendResultSchema,
  OutboundSendRequestSchema,
  type ChannelSendResult,
} from '@parenting-assistant/contracts';

import {
  resolveAuthorizedTextAdapter,
  type AuthorizedChannelAdapterResolver,
  type DeliveryRetryPolicy,
  type DeliveryRetryPolicyInput,
  type DeliveryWindowPolicy,
} from './authorized-delivery-handler.js';

export const ONBOARDING_TEMPLATE = Object.freeze({
  key: 'identity-binding-onboarding',
  version: 1,
  purpose: 'identity-binding-onboarding.v1',
  text: '当前账号尚未绑定家庭成员。请使用有效邀请完成绑定，或联系家庭管理员。绑定前无法访问宝宝资料或家庭计划。',
});

const SAFE_FAILURES = Object.freeze({
  configuration: {
    errorCode: 'ONBOARDING_CONFIGURATION_BLOCKED',
    operatorSafeSummary: 'The onboarding route failed a local delivery gate',
  },
  retryable: {
    errorCode: 'ONBOARDING_RETRYABLE_FAILURE',
    operatorSafeSummary: 'The channel returned an explicit retryable onboarding result',
  },
  permanent: {
    errorCode: 'ONBOARDING_PERMANENT_FAILURE',
    operatorSafeSummary: 'The channel returned an explicit permanent onboarding result',
  },
  uncertain: {
    errorCode: 'ONBOARDING_SEND_UNCERTAIN',
    operatorSafeSummary: 'The onboarding send outcome could not be proven',
  },
} as const);

export type OnboardingDeliveryLocator = Readonly<{
  onboardingOutboundMessageId: string;
  adapterId: string;
  adapterVersion: string;
  channel: string;
}>;

export type OnboardingDeliveryLease = Readonly<{
  locator: OnboardingDeliveryLocator;
  attemptNumber: number;
  maxAttempts: number;
  leaseOwner: string;
  leaseToken: string;
  leasedUntil: string;
  rowVersion: number;
}>;

export type AuthorizedOnboardingSend = Readonly<{
  locator: OnboardingDeliveryLocator;
  attemptNumber: number;
  maxAttempts: number;
  leaseOwner: string;
  leaseToken: string;
  idempotencyKey: string;
  targetAccountId: string;
  targetExternalUserId: string;
  templateKey: string;
  templateVersion: number;
  createdAt: string;
  availableAt: string;
}>;

export type OnboardingDeliveryTerminalState = Readonly<{
  locator: OnboardingDeliveryLocator;
  status: string;
}>;

export type OnboardingAuthorizationResult =
  | Readonly<{ kind: 'authorized'; delivery: AuthorizedOnboardingSend }>
  | Readonly<{ kind: 'blocked'; terminal: OnboardingDeliveryTerminalState }>;

type OnboardingFence = Readonly<{
  locator: OnboardingDeliveryLocator;
  attemptNumber: number;
  leaseOwner: string;
  leaseToken: string;
}>;

export interface OnboardingDeliveryRepositoryPort {
  /** This repository is backed by a service-only role and exposes no household data. */
  claimReady(input: {
    adapterId: string;
    adapterVersion: string;
    workerId: string;
    limit?: number;
    leaseMs?: number;
  }): Promise<readonly OnboardingDeliveryLease[]>;
  authorizeAndStartSend(lease: OnboardingDeliveryLease): Promise<OnboardingAuthorizationResult>;
  recordDelivered(
    input: OnboardingFence &
      Readonly<{ channelMessageId: string; delivered?: boolean; durationMs?: number }>,
  ): Promise<unknown>;
  recordRetryableFailure(
    input: OnboardingFence &
      Readonly<{
        errorCode: string;
        operatorSafeSummary: string;
        retryAt: Date;
        durationMs?: number;
      }>,
  ): Promise<unknown>;
  recordPermanentFailure(
    input: OnboardingFence &
      Readonly<{ errorCode: string; operatorSafeSummary: string; durationMs?: number }>,
  ): Promise<unknown>;
  recordSendUncertain(
    input: OnboardingFence &
      Readonly<{ errorCode: string; operatorSafeSummary: string; durationMs?: number }>,
  ): Promise<unknown>;
}

export type OnboardingDispatcherOptions = Readonly<{
  repository: OnboardingDeliveryRepositoryPort;
  resolveAdapter: AuthorizedChannelAdapterResolver;
  windowPolicy: DeliveryWindowPolicy;
  environment: ChannelRuntimeEnvironment;
  outboundEnabled: boolean;
  adapterId: string;
  adapterVersion: string;
  workerId: string;
  signal: AbortSignal;
  limit?: number;
  leaseMs?: number;
  retryPolicy?: DeliveryRetryPolicy;
  now?: () => Date;
}>;

export type OnboardingDispatchResult = Readonly<{
  claimed: number;
  delivered: number;
  retryScheduled: number;
  permanentFailed: number;
  blocked: number;
  uncertain: number;
  leaseLost: number;
}>;

type OnboardingOutcome = Exclude<keyof OnboardingDispatchResult, 'claimed'>;

/**
 * Claims and sends only immutable onboarding intents from the service-only
 * repository. Neither this input nor any lease can carry a household ID or
 * arbitrary body; text is rendered exclusively from the local template.
 */
export async function dispatchOnboardingBatch(
  options: OnboardingDispatcherOptions,
): Promise<OnboardingDispatchResult> {
  validateOptions(options);
  if (options.signal.aborted) throw new Error('Onboarding dispatcher was aborted');
  const leases = await options.repository.claimReady({
    adapterId: options.adapterId,
    adapterVersion: options.adapterVersion,
    workerId: options.workerId,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
  });
  const clock = options.now ?? (() => new Date());
  const retryPolicy = options.retryPolicy ?? defaultRetryPolicy;
  const outcomes = await Promise.all(
    leases.map((lease) => dispatchOne(options, lease, retryPolicy, clock)),
  );
  const result = {
    claimed: leases.length,
    delivered: 0,
    retryScheduled: 0,
    permanentFailed: 0,
    blocked: 0,
    uncertain: 0,
    leaseLost: 0,
  };
  for (const outcome of outcomes) result[outcome] += 1;
  return Object.freeze(result);
}

async function dispatchOne(
  options: OnboardingDispatcherOptions,
  lease: OnboardingDeliveryLease,
  retryPolicy: DeliveryRetryPolicy,
  clock: () => Date,
): Promise<OnboardingOutcome> {
  if (options.signal.aborted) return 'leaseLost';
  let authorization: OnboardingAuthorizationResult;
  try {
    authorization = await options.repository.authorizeAndStartSend(lease);
  } catch {
    return 'leaseLost';
  }
  if (authorization.kind === 'blocked') return 'blocked';
  const authorized = authorization.delivery;
  if (!sameFence(lease, authorized)) return 'leaseLost';
  if (
    authorized.templateKey !== ONBOARDING_TEMPLATE.key ||
    authorized.templateVersion !== ONBOARDING_TEMPLATE.version
  ) {
    return completePermanent(options.repository, authorized);
  }

  const channelAdapter = resolveAuthorizedTextAdapter({
    resolveAdapter: options.resolveAdapter,
    windowPolicy: options.windowPolicy,
    environment: options.environment,
    outboundEnabled: options.outboundEnabled,
    route: {
      adapterId: authorized.locator.adapterId,
      adapterVersion: authorized.locator.adapterVersion,
      channel: authorized.locator.channel,
      accountId: authorized.targetAccountId,
    },
    body: ONBOARDING_TEMPLATE.text,
    deliveryKind: 'onboarding',
    sourceAuthority: 'onboarding_created_at',
    sourceAt: authorized.createdAt,
    now: clock(),
  });
  if (channelAdapter === undefined) return completePermanent(options.repository, authorized);

  const request = OutboundSendRequestSchema.safeParse({
    outboundMessageId: authorized.locator.onboardingOutboundMessageId,
    idempotencyKey: authorized.idempotencyKey,
    accountId: authorized.targetAccountId,
    externalUserId: authorized.targetExternalUserId,
    kind: 'text',
    text: ONBOARDING_TEMPLATE.text,
  });
  if (!request.success) return completePermanent(options.repository, authorized);

  const startedAt = clock();
  if (options.signal.aborted) {
    return completeUncertain(options.repository, authorized, startedAt, startedAt);
  }
  let candidate: unknown;
  try {
    candidate = await channelAdapter.send(request.data, { signal: options.signal });
  } catch {
    return completeUncertain(options.repository, authorized, startedAt, clock());
  }
  if (options.signal.aborted) {
    return completeUncertain(options.repository, authorized, startedAt, clock());
  }
  const parsed = ChannelSendResultSchema.safeParse(candidate);
  if (!parsed.success) {
    return completeUncertain(options.repository, authorized, startedAt, clock());
  }
  return completeResult(options.repository, authorized, parsed.data, startedAt, clock, retryPolicy);
}

async function completeResult(
  repository: OnboardingDeliveryRepositoryPort,
  delivery: AuthorizedOnboardingSend,
  result: ChannelSendResult,
  startedAt: Date,
  clock: () => Date,
  retryPolicy: DeliveryRetryPolicy,
): Promise<OnboardingOutcome> {
  const completedAt = clock();
  const durationMs = elapsedMilliseconds(startedAt, completedAt);
  if (result.status === 'sent') {
    const recorded = await safelyRecord(() =>
      repository.recordDelivered({
        ...fence(delivery),
        channelMessageId: result.externalMessageId,
        ...(result.delivered === undefined ? {} : { delivered: result.delivered }),
        durationMs,
      }),
    );
    return recorded ? 'delivered' : 'leaseLost';
  }
  if (result.status === 'permanent_failure') {
    return completePermanent(repository, delivery, durationMs, SAFE_FAILURES.permanent);
  }
  let retryAt: Date;
  try {
    retryAt = retryPolicy({
      attemptNumber: delivery.attemptNumber,
      ...(result.retryAfterMs === undefined ? {} : { retryAfterMs: result.retryAfterMs }),
      now: completedAt,
    });
    if (!validDate(retryAt) || retryAt.valueOf() < completedAt.valueOf()) {
      throw new Error('Invalid onboarding retry policy result');
    }
  } catch {
    return completeUncertain(repository, delivery, completedAt, completedAt);
  }
  const recorded = await safelyRecord(() =>
    repository.recordRetryableFailure({
      ...fence(delivery),
      ...SAFE_FAILURES.retryable,
      retryAt,
      durationMs,
    }),
  );
  return recorded ? 'retryScheduled' : 'leaseLost';
}

async function completePermanent(
  repository: OnboardingDeliveryRepositoryPort,
  delivery: AuthorizedOnboardingSend,
  durationMs?: number,
  failure: Readonly<{
    errorCode: string;
    operatorSafeSummary: string;
  }> = SAFE_FAILURES.configuration,
): Promise<OnboardingOutcome> {
  const recorded = await safelyRecord(() =>
    repository.recordPermanentFailure({
      ...fence(delivery),
      ...failure,
      ...(durationMs === undefined ? {} : { durationMs }),
    }),
  );
  return recorded ? 'permanentFailed' : 'leaseLost';
}

async function completeUncertain(
  repository: OnboardingDeliveryRepositoryPort,
  delivery: AuthorizedOnboardingSend,
  startedAt: Date,
  completedAt: Date,
): Promise<OnboardingOutcome> {
  const recorded = await safelyRecord(() =>
    repository.recordSendUncertain({
      ...fence(delivery),
      ...SAFE_FAILURES.uncertain,
      durationMs: elapsedMilliseconds(startedAt, completedAt),
    }),
  );
  return recorded ? 'uncertain' : 'leaseLost';
}

function fence(delivery: AuthorizedOnboardingSend): OnboardingFence {
  return {
    locator: delivery.locator,
    attemptNumber: delivery.attemptNumber,
    leaseOwner: delivery.leaseOwner,
    leaseToken: delivery.leaseToken,
  };
}

function sameFence(lease: OnboardingDeliveryLease, delivery: AuthorizedOnboardingSend): boolean {
  return (
    delivery.locator.onboardingOutboundMessageId === lease.locator.onboardingOutboundMessageId &&
    delivery.locator.adapterId === lease.locator.adapterId &&
    delivery.locator.adapterVersion === lease.locator.adapterVersion &&
    delivery.locator.channel === lease.locator.channel &&
    delivery.attemptNumber === lease.attemptNumber &&
    delivery.maxAttempts === lease.maxAttempts &&
    delivery.leaseOwner === lease.leaseOwner &&
    delivery.leaseToken === lease.leaseToken
  );
}

async function safelyRecord(operation: () => Promise<unknown>): Promise<boolean> {
  try {
    return (await operation()) !== undefined;
  } catch {
    return false;
  }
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

function validateOptions(options: OnboardingDispatcherOptions): void {
  if (
    options.repository === undefined ||
    typeof options.repository.claimReady !== 'function' ||
    typeof options.repository.authorizeAndStartSend !== 'function' ||
    typeof options.resolveAdapter !== 'function' ||
    typeof options.windowPolicy?.evaluate !== 'function' ||
    typeof options.outboundEnabled !== 'boolean' ||
    !isRuntimeEnvironment(options.environment) ||
    typeof options.signal?.aborted !== 'boolean' ||
    !/^[a-z][a-z0-9_.-]{0,63}$/u.test(options.adapterId) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/u.test(options.adapterVersion) ||
    !/^[a-z][a-z0-9_.-]{0,127}$/u.test(options.workerId)
  ) {
    throw new TypeError('Onboarding delivery composition is incomplete');
  }
  if (
    options.limit !== undefined &&
    (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 100)
  ) {
    throw new TypeError('limit must be an integer from 1 to 100');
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
