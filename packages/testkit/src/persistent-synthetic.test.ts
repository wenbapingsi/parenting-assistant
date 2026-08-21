import { describe, expect, it } from 'vitest';

import {
  LOCAL_DURABLE_SYNTHETIC_MARKER,
  LOCAL_DURABLE_SYNTHETIC_PROFILE,
  PERSISTENT_SYNTHETIC_PROFILE,
} from './persistent-synthetic.js';
import { SYNTHETIC_IDS } from './synthetic-identities.js';

describe('local durable synthetic fixture', () => {
  it('keeps the acceptance identity stable while adding both local spouses', () => {
    expect(PERSISTENT_SYNTHETIC_PROFILE).toMatchObject({
      householdId: SYNTHETIC_IDS.household,
      memberId: SYNTHETIC_IDS.husband,
      bindingId: '018f2b6c-7a00-7000-8000-000000000007',
    });
    expect(LOCAL_DURABLE_SYNTHETIC_PROFILE.members).toEqual([
      expect.objectContaining({
        memberId: SYNTHETIC_IDS.husband,
        relationship: 'father',
        roles: ['system_admin', 'co_guardian'],
      }),
      expect.objectContaining({
        memberId: SYNTHETIC_IDS.wife,
        relationship: 'mother',
        roles: ['family_steward', 'co_guardian'],
      }),
    ]);
    expect(
      new Set(LOCAL_DURABLE_SYNTHETIC_PROFILE.members.map(({ bindingId }) => bindingId)).size,
    ).toBe(2);
  });

  it('uses a marker namespace separate from the P1.3 acceptance profile', () => {
    expect(LOCAL_DURABLE_SYNTHETIC_MARKER.id).toBe('local-durable-synthetic-v1');
    expect(LOCAL_DURABLE_SYNTHETIC_MARKER.profileVersion).toBe(
      LOCAL_DURABLE_SYNTHETIC_PROFILE.profileVersion,
    );
  });
});
