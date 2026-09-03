import type { OpaqueId } from '@parenting-assistant/contracts';

import type { HouseholdMembership, HouseholdRole } from './membership.js';

export const HOUSEHOLD_RELATIONSHIPS = [
  'father',
  'mother',
  'grandparent',
  'relative',
  'nanny',
  'other_caregiver',
] as const;

export type HouseholdRelationship = (typeof HOUSEHOLD_RELATIONSHIPS)[number];

export type ChannelIdentityAddress = Readonly<{
  channel: string;
  accountId: string;
  externalUserId: string;
}>;

/**
 * This value may only be constructed after a channel adapter or proof verifier has
 * authenticated the external identity. Raw request fields are never this type.
 */
export type VerifiedChannelIdentity = Readonly<{
  address: ChannelIdentityAddress;
  verifiedAt: Date;
  verificationId: string;
}>;

export type HouseholdRecord = Readonly<{
  id: OpaqueId;
  status: 'active' | 'deleting';
  createdAt: Date;
}>;

export type HouseholdDeletionRequestResult = Readonly<{
  requestId: OpaqueId;
  householdId: OpaqueId;
  requestedByMemberId: OpaqueId;
  status: 'stop_use_committed';
  stopUseEpoch: number;
  stoppedAt: Date;
  replayed: boolean;
}>;

export type ChildRecord = Readonly<{
  id: OpaqueId;
  householdId: OpaqueId;
  status: 'active' | 'inactive';
  createdAt: Date;
}>;

export type GovernanceMembership = HouseholdMembership &
  Readonly<{
    relationship: HouseholdRelationship;
    version: number;
    createdAt: Date;
    revokedAt?: Date;
  }>;

export type ChannelIdentityBinding = Readonly<{
  id: OpaqueId;
  householdId: OpaqueId;
  memberId: OpaqueId;
  address: ChannelIdentityAddress;
  status: 'active' | 'revoked';
  version: number;
  createdAt: Date;
  revokedAt?: Date;
}>;

export type HouseholdInitializationResult = Readonly<{
  householdId: OpaqueId;
  childId: OpaqueId;
  husbandMemberId: OpaqueId;
  wifeMemberId: OpaqueId;
}>;

export type HouseholdInitializationRecord = Readonly<{
  scope: string;
  commandKeyHash: string;
  payloadFingerprint: string;
  result: HouseholdInitializationResult;
  createdAt: Date;
}>;

export const INVITATION_STATUSES = ['active', 'revoked', 'exhausted'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export type HouseholdInvitation = Readonly<{
  id: OpaqueId;
  householdId: OpaqueId;
  tokenHash: string;
  expectedRoles: readonly HouseholdRole[];
  relationship: HouseholdRelationship;
  status: InvitationStatus;
  expiresAt: Date;
  maxUses: number;
  useCount: number;
  createdBy: OpaqueId;
  version: number;
  createdAt: Date;
  revokedAt?: Date;
}>;

export type InvitationRedemption = Readonly<{
  id: OpaqueId;
  invitationId: OpaqueId;
  householdId: OpaqueId;
  memberId: OpaqueId;
  identityFingerprint: string;
  redeemedAt: Date;
}>;

export type LoginHandoff = Readonly<{
  id: OpaqueId;
  householdId: OpaqueId;
  memberId: OpaqueId;
  bindingId: OpaqueId;
  tokenHash: string;
  membershipVersion: number;
  status: 'active' | 'consumed' | 'revoked';
  expiresAt: Date;
  createdAt: Date;
  consumedAt?: Date;
  revokedAt?: Date;
}>;

export type ManagementSession = Readonly<{
  id: OpaqueId;
  householdId: OpaqueId;
  memberId: OpaqueId;
  bindingId: OpaqueId;
  tokenHash: string;
  csrfTokenHash: string;
  membershipVersion: number;
  status: 'active' | 'revoked';
  expiresAt: Date;
  createdAt: Date;
  revokedAt?: Date;
}>;

export const GOVERNANCE_AUDIT_ACTIONS = [
  'household_initialized',
  'invitation_created',
  'invitation_revoked',
  'invitation_redeemed',
  'login_handoff_created',
  'management_session_created',
  'management_session_revoked',
  'member_revoked',
  'household_deletion_requested',
] as const;

export type GovernanceAuditAction = (typeof GOVERNANCE_AUDIT_ACTIONS)[number];

export type GovernanceAuditRecord = Readonly<{
  id: OpaqueId;
  householdId: OpaqueId;
  actorMemberId?: OpaqueId;
  action: GovernanceAuditAction;
  objectType: 'household' | 'household_deletion_request' | 'invitation' | 'membership' | 'session';
  objectId: OpaqueId;
  occurredAt: Date;
  metadata: Readonly<Record<string, string | number | boolean>>;
}>;

export type ActiveGovernancePrincipal = Readonly<{
  householdId: OpaqueId;
  memberId: OpaqueId;
  roles: readonly HouseholdRole[];
  relationship: HouseholdRelationship;
  membershipVersion: number;
  bindingId: OpaqueId;
  sessionId?: OpaqueId;
}>;
