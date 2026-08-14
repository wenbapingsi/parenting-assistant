import type { OpaqueId, Visibility } from '@parenting-assistant/contracts';

import {
  HOUSEHOLD_ROLES,
  isActiveMembership,
  type HouseholdMembership,
  type HouseholdRole,
} from './membership.js';

export const HOUSEHOLD_PERMISSIONS = [
  'system_configuration:manage',
  'household_members:manage',
  'household_audit:read',
  'shared_child_data:read',
  'daily_child_record:create',
  'critical_child_fact:propose',
  'source_document:read',
  'family_knowledge:read',
  'family_knowledge:propose',
  'family_knowledge:publish',
  'care_plan:read',
  'care_plan:create',
  'important_care_plan:approve',
  'review_item:submit',
  'review_item:read',
  'review_item:resolve',
  'household_export:request',
  'household_deletion:request',
  'member_private_content:read',
  'emergency_response:send',
] as const;

export type HouseholdPermission = (typeof HOUSEHOLD_PERMISSIONS)[number];

const frozenRoles = (...roles: HouseholdRole[]): readonly HouseholdRole[] => Object.freeze(roles);

/**
 * Administration and family-content grants are deliberately separate. In particular,
 * system_admin alone has no child-profile, knowledge, plan, review, or private-chat grant.
 */
export const PERMISSION_ROLE_MATRIX: Readonly<
  Record<HouseholdPermission, readonly HouseholdRole[]>
> = Object.freeze({
  'system_configuration:manage': frozenRoles('system_admin'),
  'household_members:manage': frozenRoles('system_admin'),
  'household_audit:read': frozenRoles('system_admin'),
  'shared_child_data:read': frozenRoles('family_steward', 'co_guardian', 'caregiver'),
  'daily_child_record:create': frozenRoles('family_steward', 'co_guardian', 'caregiver'),
  'critical_child_fact:propose': frozenRoles('family_steward', 'co_guardian', 'caregiver'),
  'source_document:read': frozenRoles('family_steward', 'co_guardian'),
  'family_knowledge:read': frozenRoles('family_steward', 'co_guardian', 'caregiver'),
  'family_knowledge:propose': frozenRoles('family_steward', 'co_guardian'),
  'family_knowledge:publish': frozenRoles('family_steward'),
  'care_plan:read': frozenRoles('family_steward', 'co_guardian', 'caregiver'),
  'care_plan:create': frozenRoles('family_steward', 'co_guardian', 'caregiver'),
  'important_care_plan:approve': frozenRoles('family_steward'),
  'review_item:submit': frozenRoles('family_steward', 'co_guardian', 'caregiver'),
  'review_item:read': frozenRoles('family_steward'),
  'review_item:resolve': frozenRoles('family_steward'),
  'household_export:request': frozenRoles('system_admin'),
  'household_deletion:request': frozenRoles('system_admin'),
  // Private-content reads are owner/explicit-share grants, never role grants.
  'member_private_content:read': frozenRoles(),
  'emergency_response:send': frozenRoles(...HOUSEHOLD_ROLES),
});

export interface ResourceVisibilityBoundary {
  readonly householdId: OpaqueId;
  readonly visibility: Visibility;
  readonly ownerMemberId?: OpaqueId;
  readonly explicitlySharedWithMemberIds?: readonly OpaqueId[];
}

export interface AuthorizationRequest {
  readonly householdId: OpaqueId;
  readonly membership?: HouseholdMembership | null | undefined;
  readonly permission: HouseholdPermission;
  readonly resource?: ResourceVisibilityBoundary;
}

export type AuthorizationDeniedReason =
  | 'unknown_member'
  | 'revoked_member'
  | 'inactive_member'
  | 'invalid_membership'
  | 'wrong_household'
  | 'missing_resource_boundary'
  | 'private_boundary'
  | 'not_explicitly_shared'
  | 'role_not_granted';

export type AuthorizationDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: AuthorizationDeniedReason };

function deny(reason: AuthorizationDeniedReason): AuthorizationDecision {
  return { allowed: false, reason };
}

function enforceResourceBoundary(
  memberId: OpaqueId,
  resource: ResourceVisibilityBoundary,
): AuthorizationDecision {
  switch (resource.visibility) {
    case 'household_shared':
    case 'system_internal':
      return { allowed: true };
    case 'member_private':
      return resource.ownerMemberId === memberId ? { allowed: true } : deny('private_boundary');
    case 'explicitly_shared':
      if (resource.ownerMemberId === memberId) {
        return { allowed: true };
      }
      return resource.explicitlySharedWithMemberIds?.includes(memberId) === true
        ? { allowed: true }
        : deny('not_explicitly_shared');
    default:
      return deny('private_boundary');
  }
}

export function authorizeHouseholdAction(request: AuthorizationRequest): AuthorizationDecision {
  const membership = request.membership;
  if (membership === null || membership === undefined) {
    return deny('unknown_member');
  }
  if (membership.status === 'revoked') {
    return deny('revoked_member');
  }
  if (membership.status !== 'active') {
    return deny('inactive_member');
  }
  if (!isActiveMembership(membership)) {
    return deny('invalid_membership');
  }
  if (membership.householdId !== request.householdId) {
    return deny('wrong_household');
  }
  if (request.resource !== undefined && request.resource.householdId !== request.householdId) {
    return deny('wrong_household');
  }

  if (request.permission === 'member_private_content:read') {
    if (request.resource === undefined) {
      return deny('missing_resource_boundary');
    }
    return enforceResourceBoundary(membership.memberId, request.resource);
  }

  if (request.resource !== undefined) {
    const visibilityDecision = enforceResourceBoundary(membership.memberId, request.resource);
    if (!visibilityDecision.allowed) {
      return visibilityDecision;
    }
  }

  const grantedRoles = PERMISSION_ROLE_MATRIX[request.permission];
  return membership.roles.some((role) => grantedRoles.includes(role))
    ? { allowed: true }
    : deny('role_not_granted');
}

export function canPerformHouseholdAction(request: AuthorizationRequest): boolean {
  return authorizeHouseholdAction(request).allowed;
}

export function canReadMemberPrivateContent(
  householdId: OpaqueId,
  membership: HouseholdMembership | null | undefined,
  resource: ResourceVisibilityBoundary,
): boolean {
  return canPerformHouseholdAction({
    householdId,
    membership,
    permission: 'member_private_content:read',
    resource,
  });
}
