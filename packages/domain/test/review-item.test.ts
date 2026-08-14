import { describe, expect, it } from 'vitest';

import { OpaqueIdSchema, UtcTimestampSchema, type JsonValue } from '@parenting-assistant/contracts';

import {
  createPendingReviewItem,
  transitionReviewItemCas,
  type HouseholdMembership,
  type HouseholdRole,
} from '../src/index.js';

const HOUSEHOLD_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-98c8-31a2f48c0123');
const OTHER_HOUSEHOLD_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-88c8-31a2f48c0456');
const REVIEW_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-a8c8-31a2f48c0789');
const STEWARD_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-b8c8-31a2f48c0999');
const ADMIN_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-88c8-31a2f48c1111');
const RESULT_VERSION_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-98c8-31a2f48c2222');
const CREATED_AT = UtcTimestampSchema.parse('2026-08-14T01:00:00Z');
const DECIDED_AT = UtcTimestampSchema.parse('2026-08-14T02:00:00Z');

function membership(
  memberId: typeof STEWARD_ID,
  roles: readonly HouseholdRole[],
  status: HouseholdMembership['status'] = 'active',
  householdId = HOUSEHOLD_ID,
): HouseholdMembership {
  return { householdId, memberId, roles, status };
}

function reviewItem() {
  return createPendingReviewItem({
    id: REVIEW_ID,
    householdId: HOUSEHOLD_ID,
    category: 'critical_health_fact',
    priority: 'critical',
    proposedValue: { allergy: '虾' },
    currentValue: null,
    createdByMemberId: ADMIN_ID,
    createdAt: CREATED_AT,
  });
}

describe('review item CAS state machine', () => {
  it('allows only an active family steward to approve', () => {
    const item = reviewItem();
    const adminAttempt = transitionReviewItemCas(item, {
      type: 'approve',
      expectedVersion: 1,
      actorMembership: membership(ADMIN_ID, ['system_admin', 'co_guardian']),
      decidedAt: DECIDED_AT,
    });
    expect(adminAttempt).toMatchObject({
      ok: false,
      code: 'forbidden',
      authorizationReason: 'role_not_granted',
    });

    const stewardAttempt = transitionReviewItemCas(item, {
      type: 'approve',
      expectedVersion: 1,
      actorMembership: membership(STEWARD_ID, ['family_steward', 'co_guardian']),
      decidedAt: DECIDED_AT,
      resultingVersionId: RESULT_VERSION_ID,
    });
    expect(stewardAttempt).toMatchObject({
      ok: true,
      item: { status: 'approved', version: 2 },
      audit: { fromStatus: 'pending', toStatus: 'approved', versionAfter: 2 },
    });
    expect(item).toMatchObject({ status: 'pending', version: 1 });
  });

  it('rejects stale writers and all transitions from a terminal state', () => {
    const first = transitionReviewItemCas(reviewItem(), {
      type: 'approve',
      expectedVersion: 1,
      actorMembership: membership(STEWARD_ID, ['family_steward']),
      decidedAt: DECIDED_AT,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) {
      throw new Error('expected approval');
    }

    expect(
      transitionReviewItemCas(first.item, {
        type: 'reject',
        expectedVersion: 1,
        actorMembership: membership(STEWARD_ID, ['family_steward']),
        decidedAt: DECIDED_AT,
        reason: 'second writer',
      }),
    ).toMatchObject({ ok: false, code: 'stale_version', currentVersion: 2 });
    expect(
      transitionReviewItemCas(first.item, {
        type: 'reject',
        expectedVersion: 2,
        actorMembership: membership(STEWARD_ID, ['family_steward']),
        decidedAt: DECIDED_AT,
        reason: 'terminal overwrite',
      }),
    ).toMatchObject({ ok: false, code: 'invalid_transition', currentVersion: 2 });
  });

  it('denies revoked and cross-household reviewers', () => {
    expect(
      transitionReviewItemCas(reviewItem(), {
        type: 'approve',
        expectedVersion: 1,
        actorMembership: membership(STEWARD_ID, ['family_steward'], 'revoked'),
        decidedAt: DECIDED_AT,
      }),
    ).toMatchObject({
      ok: false,
      code: 'forbidden',
      authorizationReason: 'revoked_member',
    });
    expect(
      transitionReviewItemCas(reviewItem(), {
        type: 'approve',
        expectedVersion: 1,
        actorMembership: membership(STEWARD_ID, ['family_steward'], 'active', OTHER_HOUSEHOLD_ID),
        decidedAt: DECIDED_AT,
      }),
    ).toMatchObject({
      ok: false,
      code: 'forbidden',
      authorizationReason: 'wrong_household',
    });
  });

  it('validates edits and preserves the original proposed value', () => {
    expect(
      transitionReviewItemCas(reviewItem(), {
        type: 'edit',
        expectedVersion: 1,
        actorMembership: membership(STEWARD_ID, ['family_steward']),
        decidedAt: DECIDED_AT,
        editedValue: { allergy: '' },
        reason: '   ',
      }),
    ).toMatchObject({ ok: false, code: 'invalid_command' });

    expect(
      transitionReviewItemCas(reviewItem(), {
        type: 'edit',
        expectedVersion: 1,
        actorMembership: membership(STEWARD_ID, ['family_steward']),
        decidedAt: DECIDED_AT,
        editedValue: { bad: undefined } as unknown as JsonValue,
        reason: '修正提取值',
      }),
    ).toMatchObject({ ok: false, code: 'invalid_command' });

    const result = transitionReviewItemCas(reviewItem(), {
      type: 'edit',
      expectedVersion: 1,
      actorMembership: membership(STEWARD_ID, ['family_steward']),
      decidedAt: DECIDED_AT,
      editedValue: { allergy: '虾（待医生复核）' },
      reason: '保留不确定性',
    });
    expect(result).toMatchObject({
      ok: true,
      item: {
        proposedValue: { allergy: '虾' },
        status: 'edited',
        decision: { type: 'edited', editedValue: { allergy: '虾（待医生复核）' } },
      },
    });
  });

  it('allows only the explicit expiry worker command to expire pending work', () => {
    expect(
      transitionReviewItemCas(reviewItem(), {
        type: 'expire',
        expectedVersion: 1,
        decidedAt: DECIDED_AT,
        systemActor: 'review_expiry_worker',
      }),
    ).toMatchObject({ ok: true, item: { status: 'expired', version: 2 } });
  });
});
