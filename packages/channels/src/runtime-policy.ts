import type {
  ChannelAdapter,
  ChannelOutboundKind,
  ChannelRuntimeEnvironment,
} from './contracts.js';
import { ChannelError } from './errors.js';

/**
 * Fail closed before credentials or traffic are attached to an adapter.
 * Development and test may use mocks; production requires dated verification evidence.
 */
export function assertChannelAdapterAllowed(
  adapter: Pick<ChannelAdapter, 'id' | 'deployment'>,
  environment: ChannelRuntimeEnvironment,
): void {
  if (environment !== 'production') {
    return;
  }

  if (adapter.deployment.kind === 'mock') {
    throw new ChannelError(
      'MOCK_ADAPTER_FORBIDDEN',
      `Mock channel adapter '${adapter.id}' cannot run in production`,
    );
  }

  const verification = adapter.deployment.verification;
  if (
    verification.status !== 'verified' ||
    verification.verificationId.trim().length === 0 ||
    !isValidIsoInstant(verification.verifiedAt)
  ) {
    throw new ChannelError(
      'UNVERIFIED_PRODUCTION_ADAPTER',
      `Production channel adapter '${adapter.id}' has no valid verification evidence`,
    );
  }
}

export type ChannelAdapterRouteRequirement = Readonly<{
  adapterId: string;
  channel: string;
  kind: ChannelOutboundKind;
  environment: ChannelRuntimeEnvironment;
  requireIdempotentSend?: boolean;
}>;

/**
 * Resolves a persisted outbound route against one statically registered
 * adapter. The queue, model, or message body cannot select another adapter.
 */
export function assertChannelAdapterRouteAllowed(
  adapter: ChannelAdapter,
  requirement: ChannelAdapterRouteRequirement,
): void {
  assertChannelAdapterAllowed(adapter, requirement.environment);
  if (adapter.id !== requirement.adapterId || adapter.channel !== requirement.channel) {
    throw new ChannelError(
      'CHANNEL_ADAPTER_ROUTE_MISMATCH',
      'The registered channel adapter does not match the persisted outbound route',
    );
  }
  if (!adapter.capabilities.outbound.includes(requirement.kind)) {
    throw new ChannelError(
      'CHANNEL_CAPABILITY_UNSUPPORTED',
      'The registered channel adapter cannot send the persisted message kind',
    );
  }
  if (requirement.requireIdempotentSend === true && !adapter.capabilities.supportsIdempotentSend) {
    throw new ChannelError(
      'CHANNEL_SEND_IDEMPOTENCY_UNAVAILABLE',
      'The registered channel adapter has no verified idempotent-send capability',
    );
  }
}

function isValidIsoInstant(value: string): boolean {
  const parsed = new Date(value);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString() === value;
}
