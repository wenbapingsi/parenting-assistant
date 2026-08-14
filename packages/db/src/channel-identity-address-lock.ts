import type { Queryable } from './index.js';

export const CHANNEL_IDENTITY_ADDRESS_LOCK_PREFIX = 'channel-identity-address' as const;

/**
 * Linearizes a channel-identity binding transition with onboarding send
 * authorization for the same keyed address. PostgreSQL holds this advisory
 * lock until the surrounding transaction commits or rolls back.
 */
export async function lockChannelIdentityAddress(
  transaction: Queryable,
  channel: string,
  addressFingerprint: string,
): Promise<void> {
  await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `${CHANNEL_IDENTITY_ADDRESS_LOCK_PREFIX}:${channel}:${addressFingerprint}`,
  ]);
}
