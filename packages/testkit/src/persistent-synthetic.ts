import { SYNTHETIC_CHANNEL_IDENTITIES, SYNTHETIC_IDS } from './synthetic-identities.js';

/**
 * Stable coordinates shared only by the explicit persistent synthetic profile.
 * They are public test fixtures, never production identities or credentials.
 */
export const PERSISTENT_SYNTHETIC_PROFILE = Object.freeze({
  householdId: SYNTHETIC_IDS.household,
  memberId: SYNTHETIC_IDS.husband,
  bindingId: '018f2b6c-7a00-7000-8000-000000000007',
  channel: 'mock',
  adapterId: 'mock-wechat',
  adapterVersion: '1',
  accountId: 'synthetic-account',
  externalUserId: SYNTHETIC_CHANNEL_IDENTITIES.husband,
});

export const PERSISTENT_SYNTHETIC_MARKER = Object.freeze({
  id: 'p1.3',
  profileVersion: '1',
  canary: 'persistent-synthetic-field-key-canary-v1',
  canaryPurpose: 'persistent-synthetic-canary:v1',
  canaryFieldName: 'canary',
});

/**
 * Public synthetic-only fixture for the durable local development profile.
 * It is deliberately separate from the random-namespace P1.3 acceptance gate.
 */
export const LOCAL_DURABLE_SYNTHETIC_PROFILE = Object.freeze({
  kind: 'parenting-assistant-local-durable-synthetic' as const,
  profileVersion: '1' as const,
  requiredMigration: '0009_channel_webhook_security_events.up.sql',
  householdId: SYNTHETIC_IDS.household,
  childId: SYNTHETIC_IDS.child,
  timezone: 'Asia/Shanghai' as const,
  channel: 'mock' as const,
  members: Object.freeze([
    Object.freeze({
      memberId: SYNTHETIC_IDS.husband,
      bindingId: PERSISTENT_SYNTHETIC_PROFILE.bindingId,
      relationship: 'father' as const,
      roles: Object.freeze(['system_admin', 'co_guardian'] as const),
      accountId: PERSISTENT_SYNTHETIC_PROFILE.accountId,
      externalUserId: SYNTHETIC_CHANNEL_IDENTITIES.husband,
    }),
    Object.freeze({
      memberId: SYNTHETIC_IDS.wife,
      bindingId: '018f2b6c-7a00-7000-8000-000000000008',
      relationship: 'mother' as const,
      roles: Object.freeze(['family_steward', 'co_guardian'] as const),
      accountId: PERSISTENT_SYNTHETIC_PROFILE.accountId,
      externalUserId: SYNTHETIC_CHANNEL_IDENTITIES.wife,
    }),
  ] as const),
});

export const LOCAL_DURABLE_SYNTHETIC_MARKER = Object.freeze({
  id: 'local-durable-synthetic-v1',
  profileVersion: '1' as const,
  canary: 'local-durable-synthetic-field-key-canary-v1',
  canaryPurpose: 'local-durable-synthetic-canary:v1',
  canaryFieldName: 'canary',
});
