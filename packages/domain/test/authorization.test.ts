import { describe, expect, it } from 'vitest';

import { OpaqueIdSchema } from '@parenting-assistant/contracts';

import {
  authorizeHouseholdAction,
  canReadMemberPrivateContent,
  type HouseholdMembership,
  type HouseholdRole,
} from '../src/index.js';

const HOUSEHOLD_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-98c8-31a2f48c0123');
const OTHER_HOUSEHOLD_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-88c8-31a2f48c0456');
const HUSBAND_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-a8c8-31a2f48c0789');
const WIFE_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-b8c8-31a2f48c0999');
const CAREGIVER_ID = OpaqueIdSchema.parse('01890f3e-6b4a-7cc1-88c8-31a2f48c1111');

function membership(
  memberId: typeof HUSBAND_ID,
  roles: readonly HouseholdRole[],
  status: HouseholdMembership['status'] = 'active',
  householdId = HOUSEHOLD_ID,
): HouseholdMembership {
  return { householdId, memberId, roles, status };
}

describe('household authorization', () => {
  it('denies unknown, pending, and revoked members by default', () => {
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        permission: 'shared_child_data:read',
      }),
    ).toEqual({ allowed: false, reason: 'unknown_member' });
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: membership(CAREGIVER_ID, ['caregiver'], 'pending'),
        permission: 'shared_child_data:read',
      }),
    ).toEqual({ allowed: false, reason: 'inactive_member' });
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: membership(CAREGIVER_ID, ['caregiver'], 'revoked'),
        permission: 'shared_child_data:read',
      }),
    ).toEqual({ allowed: false, reason: 'revoked_member' });
  });

  it('uses explicit role grants rather than treating every member as a caregiver', () => {
    const caregiver = membership(CAREGIVER_ID, ['caregiver']);
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: caregiver,
        permission: 'daily_child_record:create',
      }).allowed,
    ).toBe(true);
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: caregiver,
        permission: 'system_configuration:manage',
      }),
    ).toEqual({ allowed: false, reason: 'role_not_granted' });
  });

  it('separates system administration from family-content access', () => {
    const adminOnly = membership(HUSBAND_ID, ['system_admin']);
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: adminOnly,
        permission: 'system_configuration:manage',
      }).allowed,
    ).toBe(true);
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: adminOnly,
        permission: 'shared_child_data:read',
      }),
    ).toEqual({ allowed: false, reason: 'role_not_granted' });

    const initialHusband = membership(HUSBAND_ID, ['system_admin', 'co_guardian']);
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: initialHusband,
        permission: 'shared_child_data:read',
      }).allowed,
    ).toBe(true);
  });

  it("never lets administrator or steward roles bypass another member's private boundary", () => {
    const privateResource = {
      householdId: HOUSEHOLD_ID,
      visibility: 'member_private',
      ownerMemberId: WIFE_ID,
    } as const;
    const husband = membership(HUSBAND_ID, ['system_admin', 'co_guardian']);
    const wife = membership(WIFE_ID, ['family_steward', 'co_guardian']);

    expect(canReadMemberPrivateContent(HOUSEHOLD_ID, husband, privateResource)).toBe(false);
    expect(canReadMemberPrivateContent(HOUSEHOLD_ID, wife, privateResource)).toBe(true);

    const stewardReadingHusband = canReadMemberPrivateContent(HOUSEHOLD_ID, wife, {
      ...privateResource,
      ownerMemberId: HUSBAND_ID,
    });
    expect(stewardReadingHusband).toBe(false);
  });

  it('honors an explicit member share without turning roles into blanket private access', () => {
    const husband = membership(HUSBAND_ID, ['system_admin', 'co_guardian']);
    expect(
      canReadMemberPrivateContent(HOUSEHOLD_ID, husband, {
        householdId: HOUSEHOLD_ID,
        visibility: 'explicitly_shared',
        ownerMemberId: WIFE_ID,
        explicitlySharedWithMemberIds: [HUSBAND_ID],
      }),
    ).toBe(true);
    expect(
      canReadMemberPrivateContent(HOUSEHOLD_ID, husband, {
        householdId: HOUSEHOLD_ID,
        visibility: 'explicitly_shared',
        ownerMemberId: WIFE_ID,
        explicitlySharedWithMemberIds: [],
      }),
    ).toBe(false);
  });

  it('denies cross-household requests and permits an active caregiver emergency response', () => {
    const otherMembership = membership(CAREGIVER_ID, ['caregiver'], 'active', OTHER_HOUSEHOLD_ID);
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: otherMembership,
        permission: 'emergency_response:send',
      }),
    ).toEqual({ allowed: false, reason: 'wrong_household' });
    expect(
      authorizeHouseholdAction({
        householdId: HOUSEHOLD_ID,
        membership: membership(CAREGIVER_ID, ['caregiver']),
        permission: 'emergency_response:send',
      }).allowed,
    ).toBe(true);
  });
});
