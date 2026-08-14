import type { OpaqueId } from '@parenting-assistant/contracts';

export const HOUSEHOLD_ROLES = [
  'system_admin',
  'family_steward',
  'co_guardian',
  'caregiver',
] as const;

export type HouseholdRole = (typeof HOUSEHOLD_ROLES)[number];

export const MEMBERSHIP_STATUSES = ['pending', 'active', 'revoked'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export interface HouseholdMembership {
  readonly householdId: OpaqueId;
  readonly memberId: OpaqueId;
  readonly status: MembershipStatus;
  readonly roles: readonly HouseholdRole[];
}

export function isHouseholdRole(value: unknown): value is HouseholdRole {
  return typeof value === 'string' && HOUSEHOLD_ROLES.includes(value as HouseholdRole);
}

export function isActiveMembership(
  membership: HouseholdMembership | null | undefined,
): membership is HouseholdMembership {
  return (
    membership !== null &&
    membership !== undefined &&
    membership.status === 'active' &&
    membership.roles.length > 0 &&
    membership.roles.every(isHouseholdRole)
  );
}

export function membershipHasRole(membership: HouseholdMembership, role: HouseholdRole): boolean {
  return membership.roles.includes(role);
}
