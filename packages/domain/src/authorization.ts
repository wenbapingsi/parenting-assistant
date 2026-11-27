import { OPAQUE_ID_PATTERN, type OpaqueId, type Visibility } from '@parenting-assistant/contracts';

import {
  HOUSEHOLD_ROLES,
  isActiveMembership,
  type HouseholdMembership,
  type HouseholdRole,
  type MembershipStatus,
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

export const FAMILY_MEMBER_ROLES = Object.freeze([
  'primary_guardian',
  'co_guardian',
  'caregiver',
] as const);

export type FamilyMemberRole = (typeof FAMILY_MEMBER_ROLES)[number];

/** Loaded on the server for the current operation. An inactive household or member resolves to null. */
export interface FamilyMemberAuthority {
  readonly householdId: string;
  readonly memberId: string;
  readonly role: FamilyMemberRole;
  readonly systemAdmin: boolean;
  readonly status?: MembershipStatus;
}

export interface FamilyActionTarget {
  /** Scope of the resource or collection established by the service. */
  readonly householdId: string;
  readonly ownerMemberId?: string;
  readonly targetMemberId?: string;
  /** Set by the calling service, never taken from a client or model request. */
  readonly accessPath?: 'member' | 'admin_review' | 'model';
}

// These grants decide who may attempt an operation. Version, state, consent and
// role handoff invariants are still checked when the operation is committed.
const FAMILY_ACTION_GRANTS = Object.freeze({
  'child_profile:read': 'member',
  'child_profile:edit_identity': 'primary',
  'child_profile:edit_observations': 'member',
  'child_profile:discard_draft': 'primary',
  'child_profile:confirm': 'guardian',
  'child_profile:deactivate': 'guardian',
  'report:read': 'member',
  'report:edit_draft': 'member',
  'report:read_source': 'guardian',
  'report:correct_with_saved_source': 'guardian',
  'report:correct_with_new_source': 'member',
  'report:discard_draft': 'primary',
  'report:confirm': 'guardian',
  'report:deactivate': 'guardian',
  'report:delete': 'primary',
  'growth_record:read': 'member',
  'growth_record:edit': 'member',
  'growth_record:archive_restore': 'primary',
  'growth_record:delete': 'guardian',
  'child_resource:read': 'member',
  'child_resource:edit': 'member',
  'child_resource:archive_restore': 'primary',
  'child_resource:retire_goal_or_challenge': 'primary',
  'child_resource:delete': 'guardian',
  'toy_ability_link:delete': 'primary',
  'activity_event:edit': 'member',
  'activity_event:delete': 'guardian',
  'document:intake_preview': 'member',
  'private_chat:member_workspace': 'owner',
  'private_chat:model_context': 'model_owner',
  'private_chat:admin_search': 'human_admin',
  'private_chat:admin_read': 'human_admin_record',
  'review_inbox:read': 'member',
  'review_inbox:mark_read': 'owner',
  'review_inbox:confirm_child_record': 'guardian',
  'reference_knowledge:read': 'member',
  'reference_knowledge:publish': 'admin',
  'reference_knowledge:manage': 'admin',
  'provider:read_public_status': 'member',
  'provider:configure': 'admin',
  'knowledge_engine:configure': 'admin',
  'members:read_roles_and_audit': 'admin',
  'members:change_role': 'admin_other_member',
  'members:change_admin': 'admin_other_member',
  'members:revoke': 'admin_other_member',
  'members:propose_primary_handoff': 'admin_handoff',
  'members:confirm_primary_handoff': 'primary_handoff',
} as const);

export type FamilyMemberAction = keyof typeof FAMILY_ACTION_GRANTS;

function isCanonicalId(value: unknown): value is string {
  return typeof value === 'string' && OPAQUE_ID_PATTERN.test(value);
}

/** ADR-0004, including the separate human-only administrative chat access path. */
export function authorizeFamilyMemberAction(
  member: FamilyMemberAuthority | null | undefined,
  action: FamilyMemberAction,
  target: FamilyActionTarget,
): AuthorizationDecision {
  if (member == null) return deny('unknown_member');
  if (member.status === 'revoked') return deny('revoked_member');
  if (member.status !== undefined && member.status !== 'active') return deny('inactive_member');
  if (
    !isCanonicalId(member.householdId) ||
    !isCanonicalId(member.memberId) ||
    !FAMILY_MEMBER_ROLES.includes(member.role) ||
    typeof member.systemAdmin !== 'boolean' ||
    (member.systemAdmin && member.role === 'caregiver')
  ) {
    return deny('invalid_membership');
  }
  if (target?.householdId !== member.householdId) return deny('wrong_household');
  if (!Object.hasOwn(FAMILY_ACTION_GRANTS, action)) return deny('role_not_granted');

  const path = target.accessPath ?? 'member';
  const grant = FAMILY_ACTION_GRANTS[action];
  const isGuardian = member.role !== 'caregiver';
  if (path === 'admin_review') {
    if (!member.systemAdmin) return deny('role_not_granted');
    if (grant === 'human_admin') return { allowed: true };
    if (grant === 'human_admin_record') {
      return isCanonicalId(target.ownerMemberId)
        ? { allowed: true }
        : deny('missing_resource_boundary');
    }
    return deny('role_not_granted');
  }
  if (path === 'model' && grant !== 'model_owner') return deny('role_not_granted');
  if (path !== 'model' && path !== 'member') return deny('role_not_granted');

  switch (grant) {
    case 'owner':
    case 'model_owner':
      if (grant === 'model_owner' && path !== 'model') return deny('role_not_granted');
      if (target.ownerMemberId === undefined) return deny('missing_resource_boundary');
      return member.memberId === target.ownerMemberId
        ? { allowed: true }
        : deny('private_boundary');
    case 'member':
      return { allowed: true };
    case 'guardian':
      return isGuardian ? { allowed: true } : deny('role_not_granted');
    case 'primary':
      return member.role === 'primary_guardian' ? { allowed: true } : deny('role_not_granted');
    case 'admin':
      return member.systemAdmin ? { allowed: true } : deny('role_not_granted');
    case 'admin_other_member':
    case 'admin_handoff':
    case 'primary_handoff':
      if (!isCanonicalId(target.targetMemberId)) {
        return deny('missing_resource_boundary');
      }
      if (grant !== 'admin_handoff' && target.targetMemberId === member.memberId) {
        return deny('role_not_granted');
      }
      if (grant === 'primary_handoff') {
        return member.role === 'primary_guardian' ? { allowed: true } : deny('role_not_granted');
      }
      return member.systemAdmin ? { allowed: true } : deny('role_not_granted');
    case 'human_admin':
    case 'human_admin_record':
      return deny('role_not_granted');
  }
}

export function can(
  member: FamilyMemberAuthority | null | undefined,
  action: FamilyMemberAction,
  target: FamilyActionTarget,
): boolean {
  return authorizeFamilyMemberAction(member, action, target).allowed;
}
