import type { ChannelAdapter, ChannelRuntimeEnvironment } from './contracts.js';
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

function isValidIsoInstant(value: string): boolean {
  const parsed = new Date(value);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString() === value;
}
