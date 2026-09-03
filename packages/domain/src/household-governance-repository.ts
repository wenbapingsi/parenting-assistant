import type { OpaqueId } from '@parenting-assistant/contracts';

import type {
  ChannelIdentityAddress,
  ChannelIdentityBinding,
  ChildRecord,
  GovernanceAuditRecord,
  GovernanceMembership,
  HouseholdDeletionRequestResult,
  HouseholdInitializationRecord,
  HouseholdInvitation,
  HouseholdRecord,
  InvitationRedemption,
  LoginHandoff,
  ManagementSession,
} from './household-governance-model.js';

export class HouseholdGovernanceRepositoryConflictError extends Error {
  constructor(message = 'Household governance repository conflict') {
    super(message);
    this.name = 'HouseholdGovernanceRepositoryConflictError';
  }
}

/**
 * Persistence operations are transaction-scoped. Implementations must enforce unique
 * initialization scopes, token hashes, channel addresses, and redemption fingerprints.
 * Authorization-bearing membership, binding, invitation, handoff, and session reads must
 * serialize with competing consume/logout/revocation writes until the transaction ends.
 * PostgreSQL adapters must use a consistent membership -> binding -> credential lock order;
 * a non-locking snapshot is not sufficient for these methods. In-memory implementations may
 * satisfy the same guarantee by serializing the complete transaction callback.
 */
export interface HouseholdGovernanceTransaction {
  findInitialization(scope: string): Promise<HouseholdInitializationRecord | undefined>;
  insertInitialization(record: HouseholdInitializationRecord): Promise<void>;

  insertHousehold(record: HouseholdRecord): Promise<void>;
  requestHouseholdDeletion(input: {
    requestId: OpaqueId;
    householdId: OpaqueId;
    requestedByMemberId: OpaqueId;
  }): Promise<HouseholdDeletionRequestResult>;
  insertChild(record: ChildRecord): Promise<void>;

  findMembership(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<GovernanceMembership | undefined>;
  insertMembership(record: GovernanceMembership): Promise<void>;
  saveMembership(record: GovernanceMembership): Promise<void>;

  findBindingByAddress(
    address: ChannelIdentityAddress,
  ): Promise<ChannelIdentityBinding | undefined>;
  findBindingById(bindingId: OpaqueId): Promise<ChannelIdentityBinding | undefined>;
  insertBinding(record: ChannelIdentityBinding): Promise<void>;
  saveBinding(record: ChannelIdentityBinding): Promise<void>;
  listBindingsForMember(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<readonly ChannelIdentityBinding[]>;

  findInvitationByTokenHash(tokenHash: string): Promise<HouseholdInvitation | undefined>;
  findInvitationById(
    householdId: OpaqueId,
    invitationId: OpaqueId,
  ): Promise<HouseholdInvitation | undefined>;
  insertInvitation(record: HouseholdInvitation): Promise<void>;
  saveInvitation(record: HouseholdInvitation): Promise<void>;
  hasInvitationRedemption(invitationId: OpaqueId, identityFingerprint: string): Promise<boolean>;
  insertInvitationRedemption(record: InvitationRedemption): Promise<void>;

  findLoginHandoffByTokenHash(tokenHash: string): Promise<LoginHandoff | undefined>;
  insertLoginHandoff(record: LoginHandoff): Promise<void>;
  saveLoginHandoff(record: LoginHandoff): Promise<void>;
  listLoginHandoffsForMember(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<readonly LoginHandoff[]>;

  findManagementSessionByTokenHash(tokenHash: string): Promise<ManagementSession | undefined>;
  insertManagementSession(record: ManagementSession): Promise<void>;
  saveManagementSession(record: ManagementSession): Promise<void>;
  listManagementSessionsForMember(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<readonly ManagementSession[]>;

  insertAudit(record: GovernanceAuditRecord): Promise<void>;
  listAudits(householdId: OpaqueId): Promise<readonly GovernanceAuditRecord[]>;
}

export interface HouseholdGovernanceRepository {
  transaction<Result>(
    operation: (transaction: HouseholdGovernanceTransaction) => Promise<Result>,
  ): Promise<Result>;
}
