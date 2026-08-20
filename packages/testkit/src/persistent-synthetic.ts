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
