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
import type {
  HouseholdGovernanceRepository,
  HouseholdGovernanceTransaction,
} from './household-governance-repository.js';
import { HouseholdGovernanceRepositoryConflictError } from './household-governance-repository.js';

type RepositoryState = {
  initializations: Map<string, HouseholdInitializationRecord>;
  households: Map<OpaqueId, HouseholdRecord>;
  children: Map<OpaqueId, ChildRecord>;
  memberships: Map<string, GovernanceMembership>;
  bindingsById: Map<OpaqueId, ChannelIdentityBinding>;
  bindingIdsByAddress: Map<string, OpaqueId>;
  invitationsById: Map<OpaqueId, HouseholdInvitation>;
  invitationIdsByTokenHash: Map<string, OpaqueId>;
  redemptionsById: Map<OpaqueId, InvitationRedemption>;
  redemptionIdsByInvitationIdentity: Map<string, OpaqueId>;
  handoffsById: Map<OpaqueId, LoginHandoff>;
  handoffIdsByTokenHash: Map<string, OpaqueId>;
  sessionsById: Map<OpaqueId, ManagementSession>;
  sessionIdsByTokenHash: Map<string, OpaqueId>;
  auditsById: Map<OpaqueId, GovernanceAuditRecord>;
  deletionRequestsById: Map<OpaqueId, HouseholdDeletionRequestResult>;
};

function emptyState(): RepositoryState {
  return {
    initializations: new Map(),
    households: new Map(),
    children: new Map(),
    memberships: new Map(),
    bindingsById: new Map(),
    bindingIdsByAddress: new Map(),
    invitationsById: new Map(),
    invitationIdsByTokenHash: new Map(),
    redemptionsById: new Map(),
    redemptionIdsByInvitationIdentity: new Map(),
    handoffsById: new Map(),
    handoffIdsByTokenHash: new Map(),
    sessionsById: new Map(),
    sessionIdsByTokenHash: new Map(),
    auditsById: new Map(),
    deletionRequestsById: new Map(),
  };
}

function membershipKey(householdId: OpaqueId, memberId: OpaqueId): string {
  return `${householdId}\u0000${memberId}`;
}

function addressKey(address: ChannelIdentityAddress): string {
  return JSON.stringify([address.channel, address.accountId, address.externalUserId]);
}

function redemptionKey(invitationId: OpaqueId, identityFingerprint: string): string {
  return `${invitationId}\u0000${identityFingerprint}`;
}

function cloneDate(date: Date): Date {
  return new Date(date.valueOf());
}

function cloneInitialization(record: HouseholdInitializationRecord): HouseholdInitializationRecord {
  return { ...record, result: { ...record.result }, createdAt: cloneDate(record.createdAt) };
}

function cloneHousehold(record: HouseholdRecord): HouseholdRecord {
  return { ...record, createdAt: cloneDate(record.createdAt) };
}

function cloneChild(record: ChildRecord): ChildRecord {
  return { ...record, createdAt: cloneDate(record.createdAt) };
}

function cloneMembership(record: GovernanceMembership): GovernanceMembership {
  return {
    ...record,
    roles: [...record.roles],
    createdAt: cloneDate(record.createdAt),
    ...(record.revokedAt === undefined ? {} : { revokedAt: cloneDate(record.revokedAt) }),
  };
}

function cloneBinding(record: ChannelIdentityBinding): ChannelIdentityBinding {
  return {
    ...record,
    address: { ...record.address },
    createdAt: cloneDate(record.createdAt),
    ...(record.revokedAt === undefined ? {} : { revokedAt: cloneDate(record.revokedAt) }),
  };
}

function cloneInvitation(record: HouseholdInvitation): HouseholdInvitation {
  return {
    ...record,
    expectedRoles: [...record.expectedRoles],
    expiresAt: cloneDate(record.expiresAt),
    createdAt: cloneDate(record.createdAt),
    ...(record.revokedAt === undefined ? {} : { revokedAt: cloneDate(record.revokedAt) }),
  };
}

function cloneRedemption(record: InvitationRedemption): InvitationRedemption {
  return { ...record, redeemedAt: cloneDate(record.redeemedAt) };
}

function cloneHandoff(record: LoginHandoff): LoginHandoff {
  return {
    ...record,
    expiresAt: cloneDate(record.expiresAt),
    createdAt: cloneDate(record.createdAt),
    ...(record.consumedAt === undefined ? {} : { consumedAt: cloneDate(record.consumedAt) }),
    ...(record.revokedAt === undefined ? {} : { revokedAt: cloneDate(record.revokedAt) }),
  };
}

function cloneSession(record: ManagementSession): ManagementSession {
  return {
    ...record,
    expiresAt: cloneDate(record.expiresAt),
    createdAt: cloneDate(record.createdAt),
    ...(record.revokedAt === undefined ? {} : { revokedAt: cloneDate(record.revokedAt) }),
  };
}

function cloneAudit(record: GovernanceAuditRecord): GovernanceAuditRecord {
  return {
    ...record,
    occurredAt: cloneDate(record.occurredAt),
    metadata: { ...record.metadata },
  };
}

function cloneDeletionRequest(
  record: HouseholdDeletionRequestResult,
): HouseholdDeletionRequestResult {
  return { ...record, stoppedAt: cloneDate(record.stoppedAt) };
}

function cloneState(state: RepositoryState): RepositoryState {
  return {
    initializations: new Map(
      [...state.initializations].map(([key, record]) => [key, cloneInitialization(record)]),
    ),
    households: new Map(
      [...state.households].map(([key, record]) => [key, cloneHousehold(record)]),
    ),
    children: new Map([...state.children].map(([key, record]) => [key, cloneChild(record)])),
    memberships: new Map(
      [...state.memberships].map(([key, record]) => [key, cloneMembership(record)]),
    ),
    bindingsById: new Map(
      [...state.bindingsById].map(([key, record]) => [key, cloneBinding(record)]),
    ),
    bindingIdsByAddress: new Map(state.bindingIdsByAddress),
    invitationsById: new Map(
      [...state.invitationsById].map(([key, record]) => [key, cloneInvitation(record)]),
    ),
    invitationIdsByTokenHash: new Map(state.invitationIdsByTokenHash),
    redemptionsById: new Map(
      [...state.redemptionsById].map(([key, record]) => [key, cloneRedemption(record)]),
    ),
    redemptionIdsByInvitationIdentity: new Map(state.redemptionIdsByInvitationIdentity),
    handoffsById: new Map(
      [...state.handoffsById].map(([key, record]) => [key, cloneHandoff(record)]),
    ),
    handoffIdsByTokenHash: new Map(state.handoffIdsByTokenHash),
    sessionsById: new Map(
      [...state.sessionsById].map(([key, record]) => [key, cloneSession(record)]),
    ),
    sessionIdsByTokenHash: new Map(state.sessionIdsByTokenHash),
    auditsById: new Map([...state.auditsById].map(([key, record]) => [key, cloneAudit(record)])),
    deletionRequestsById: new Map(
      [...state.deletionRequestsById].map(([key, record]) => [key, cloneDeletionRequest(record)]),
    ),
  };
}

function assertAbsent<Value>(value: Value | undefined, message: string): void {
  if (value !== undefined) throw new HouseholdGovernanceRepositoryConflictError(message);
}

function assertNextVersion(current: number, next: number): void {
  if (next !== current + 1) {
    throw new HouseholdGovernanceRepositoryConflictError('Optimistic version mismatch');
  }
}

class InMemoryTransaction implements HouseholdGovernanceTransaction {
  constructor(private readonly state: RepositoryState) {}

  async findInitialization(scope: string): Promise<HouseholdInitializationRecord | undefined> {
    const record = this.state.initializations.get(scope);
    if (record === undefined) return undefined;
    if (this.state.households.get(record.result.householdId)?.status !== 'active') {
      throw new HouseholdGovernanceRepositoryConflictError(
        'Household initialization is no longer active',
      );
    }
    return cloneInitialization(record);
  }

  async insertInitialization(record: HouseholdInitializationRecord): Promise<void> {
    assertAbsent(
      this.state.initializations.get(record.scope),
      'Initialization scope already exists',
    );
    this.state.initializations.set(record.scope, cloneInitialization(record));
  }

  async insertHousehold(record: HouseholdRecord): Promise<void> {
    assertAbsent(this.state.households.get(record.id), 'Household ID already exists');
    this.state.households.set(record.id, cloneHousehold(record));
  }

  async requestHouseholdDeletion(input: {
    requestId: OpaqueId;
    householdId: OpaqueId;
    requestedByMemberId: OpaqueId;
  }): Promise<HouseholdDeletionRequestResult> {
    const existing = this.state.deletionRequestsById.get(input.requestId);
    if (existing !== undefined) {
      if (
        existing.householdId !== input.householdId ||
        existing.requestedByMemberId !== input.requestedByMemberId
      ) {
        throw new HouseholdGovernanceRepositoryConflictError(
          'Household deletion request coordinates conflict',
        );
      }
      return { ...cloneDeletionRequest(existing), replayed: true };
    }
    if (
      [...this.state.deletionRequestsById.values()].some(
        (request) => request.householdId === input.householdId,
      )
    ) {
      throw new HouseholdGovernanceRepositoryConflictError(
        'Household deletion was already requested',
      );
    }
    const household = this.state.households.get(input.householdId);
    const actor = this.state.memberships.get(
      membershipKey(input.householdId, input.requestedByMemberId),
    );
    if (household?.status !== 'active' || actor?.status !== 'active') {
      throw new HouseholdGovernanceRepositoryConflictError(
        'Household deletion authority is inactive',
      );
    }

    const stoppedAt = new Date();
    const result: HouseholdDeletionRequestResult = {
      requestId: input.requestId,
      householdId: input.householdId,
      requestedByMemberId: input.requestedByMemberId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt,
      replayed: false,
    };
    this.state.households.set(input.householdId, { ...household, status: 'deleting' });
    for (const [key, membership] of this.state.memberships) {
      if (membership.householdId === input.householdId && membership.status !== 'revoked') {
        this.state.memberships.set(key, {
          ...membership,
          status: 'revoked',
          version: membership.version + 1,
          revokedAt: stoppedAt,
        });
      }
    }
    for (const [id, binding] of this.state.bindingsById) {
      if (binding.householdId === input.householdId && binding.status === 'active') {
        this.state.bindingsById.set(id, {
          ...binding,
          status: 'revoked',
          version: binding.version + 1,
          revokedAt: stoppedAt,
        });
      }
    }
    for (const [id, handoff] of this.state.handoffsById) {
      if (handoff.householdId === input.householdId && handoff.status === 'active') {
        this.state.handoffsById.set(id, { ...handoff, status: 'revoked', revokedAt: stoppedAt });
      }
    }
    for (const [id, session] of this.state.sessionsById) {
      if (session.householdId === input.householdId && session.status === 'active') {
        this.state.sessionsById.set(id, { ...session, status: 'revoked', revokedAt: stoppedAt });
      }
    }
    for (const [id, invitation] of this.state.invitationsById) {
      if (invitation.householdId === input.householdId && invitation.status === 'active') {
        this.state.invitationsById.set(id, {
          ...invitation,
          status: 'revoked',
          version: invitation.version + 1,
          revokedAt: stoppedAt,
        });
      }
    }
    this.state.deletionRequestsById.set(input.requestId, result);
    this.state.auditsById.set(input.requestId, {
      id: input.requestId,
      householdId: input.householdId,
      actorMemberId: input.requestedByMemberId,
      action: 'household_deletion_requested',
      objectType: 'household_deletion_request',
      objectId: input.requestId,
      occurredAt: stoppedAt,
      metadata: {},
    });
    return cloneDeletionRequest(result);
  }

  async insertChild(record: ChildRecord): Promise<void> {
    assertAbsent(this.state.children.get(record.id), 'Child ID already exists');
    if (
      record.status === 'active' &&
      [...this.state.children.values()].some(
        (child) => child.householdId === record.householdId && child.status === 'active',
      )
    ) {
      throw new HouseholdGovernanceRepositoryConflictError(
        'Only one active child is allowed per household',
      );
    }
    this.state.children.set(record.id, cloneChild(record));
  }

  async findMembership(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<GovernanceMembership | undefined> {
    if (this.state.households.get(householdId)?.status !== 'active') return undefined;
    const record = this.state.memberships.get(membershipKey(householdId, memberId));
    return record === undefined ? undefined : cloneMembership(record);
  }

  async insertMembership(record: GovernanceMembership): Promise<void> {
    const key = membershipKey(record.householdId, record.memberId);
    assertAbsent(this.state.memberships.get(key), 'Membership already exists');
    this.state.memberships.set(key, cloneMembership(record));
  }

  async saveMembership(record: GovernanceMembership): Promise<void> {
    const key = membershipKey(record.householdId, record.memberId);
    const current = this.state.memberships.get(key);
    if (current === undefined) {
      throw new HouseholdGovernanceRepositoryConflictError('Membership does not exist');
    }
    assertNextVersion(current.version, record.version);
    this.state.memberships.set(key, cloneMembership(record));
  }

  async findBindingByAddress(
    address: ChannelIdentityAddress,
  ): Promise<ChannelIdentityBinding | undefined> {
    const id = this.state.bindingIdsByAddress.get(addressKey(address));
    if (id === undefined) return undefined;
    const record = this.state.bindingsById.get(id);
    return record === undefined ? undefined : cloneBinding(record);
  }

  async findBindingById(bindingId: OpaqueId): Promise<ChannelIdentityBinding | undefined> {
    const record = this.state.bindingsById.get(bindingId);
    return record === undefined ? undefined : cloneBinding(record);
  }

  async insertBinding(record: ChannelIdentityBinding): Promise<void> {
    assertAbsent(this.state.bindingsById.get(record.id), 'Binding ID already exists');
    const key = addressKey(record.address);
    assertAbsent(this.state.bindingIdsByAddress.get(key), 'Channel identity already exists');
    this.state.bindingsById.set(record.id, cloneBinding(record));
    this.state.bindingIdsByAddress.set(key, record.id);
  }

  async saveBinding(record: ChannelIdentityBinding): Promise<void> {
    const current = this.state.bindingsById.get(record.id);
    if (current === undefined || addressKey(current.address) !== addressKey(record.address)) {
      throw new HouseholdGovernanceRepositoryConflictError('Binding does not exist');
    }
    assertNextVersion(current.version, record.version);
    this.state.bindingsById.set(record.id, cloneBinding(record));
  }

  async listBindingsForMember(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<readonly ChannelIdentityBinding[]> {
    return [...this.state.bindingsById.values()]
      .filter((binding) => binding.householdId === householdId && binding.memberId === memberId)
      .map(cloneBinding);
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<HouseholdInvitation | undefined> {
    const id = this.state.invitationIdsByTokenHash.get(tokenHash);
    if (id === undefined) return undefined;
    const record = this.state.invitationsById.get(id);
    if (
      record !== undefined &&
      this.state.households.get(record.householdId)?.status !== 'active'
    ) {
      return undefined;
    }
    return record === undefined ? undefined : cloneInvitation(record);
  }

  async findInvitationById(
    householdId: OpaqueId,
    invitationId: OpaqueId,
  ): Promise<HouseholdInvitation | undefined> {
    const record = this.state.invitationsById.get(invitationId);
    if (record === undefined || record.householdId !== householdId) return undefined;
    return cloneInvitation(record);
  }

  async insertInvitation(record: HouseholdInvitation): Promise<void> {
    assertAbsent(this.state.invitationsById.get(record.id), 'Invitation ID already exists');
    assertAbsent(
      this.state.invitationIdsByTokenHash.get(record.tokenHash),
      'Invitation token already exists',
    );
    this.state.invitationsById.set(record.id, cloneInvitation(record));
    this.state.invitationIdsByTokenHash.set(record.tokenHash, record.id);
  }

  async saveInvitation(record: HouseholdInvitation): Promise<void> {
    const current = this.state.invitationsById.get(record.id);
    if (current === undefined || current.householdId !== record.householdId) {
      throw new HouseholdGovernanceRepositoryConflictError('Invitation does not exist');
    }
    assertNextVersion(current.version, record.version);
    this.state.invitationsById.set(record.id, cloneInvitation(record));
  }

  async hasInvitationRedemption(
    invitationId: OpaqueId,
    identityFingerprint: string,
  ): Promise<boolean> {
    return this.state.redemptionIdsByInvitationIdentity.has(
      redemptionKey(invitationId, identityFingerprint),
    );
  }

  async insertInvitationRedemption(record: InvitationRedemption): Promise<void> {
    assertAbsent(this.state.redemptionsById.get(record.id), 'Redemption ID already exists');
    const key = redemptionKey(record.invitationId, record.identityFingerprint);
    assertAbsent(
      this.state.redemptionIdsByInvitationIdentity.get(key),
      'Invitation was already redeemed by this identity',
    );
    this.state.redemptionsById.set(record.id, cloneRedemption(record));
    this.state.redemptionIdsByInvitationIdentity.set(key, record.id);
  }

  async findLoginHandoffByTokenHash(tokenHash: string): Promise<LoginHandoff | undefined> {
    const id = this.state.handoffIdsByTokenHash.get(tokenHash);
    if (id === undefined) return undefined;
    const record = this.state.handoffsById.get(id);
    return record === undefined ? undefined : cloneHandoff(record);
  }

  async insertLoginHandoff(record: LoginHandoff): Promise<void> {
    assertAbsent(this.state.handoffsById.get(record.id), 'Handoff ID already exists');
    assertAbsent(this.state.handoffIdsByTokenHash.get(record.tokenHash), 'Handoff token exists');
    this.state.handoffsById.set(record.id, cloneHandoff(record));
    this.state.handoffIdsByTokenHash.set(record.tokenHash, record.id);
  }

  async saveLoginHandoff(record: LoginHandoff): Promise<void> {
    const current = this.state.handoffsById.get(record.id);
    if (current === undefined || current.tokenHash !== record.tokenHash) {
      throw new HouseholdGovernanceRepositoryConflictError('Handoff does not exist');
    }
    this.state.handoffsById.set(record.id, cloneHandoff(record));
  }

  async listLoginHandoffsForMember(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<readonly LoginHandoff[]> {
    return [...this.state.handoffsById.values()]
      .filter((handoff) => handoff.householdId === householdId && handoff.memberId === memberId)
      .map(cloneHandoff);
  }

  async findManagementSessionByTokenHash(
    tokenHash: string,
  ): Promise<ManagementSession | undefined> {
    const id = this.state.sessionIdsByTokenHash.get(tokenHash);
    if (id === undefined) return undefined;
    const record = this.state.sessionsById.get(id);
    return record === undefined ? undefined : cloneSession(record);
  }

  async insertManagementSession(record: ManagementSession): Promise<void> {
    assertAbsent(this.state.sessionsById.get(record.id), 'Session ID already exists');
    assertAbsent(this.state.sessionIdsByTokenHash.get(record.tokenHash), 'Session token exists');
    this.state.sessionsById.set(record.id, cloneSession(record));
    this.state.sessionIdsByTokenHash.set(record.tokenHash, record.id);
  }

  async saveManagementSession(record: ManagementSession): Promise<void> {
    const current = this.state.sessionsById.get(record.id);
    if (current === undefined || current.tokenHash !== record.tokenHash) {
      throw new HouseholdGovernanceRepositoryConflictError('Session does not exist');
    }
    this.state.sessionsById.set(record.id, cloneSession(record));
  }

  async listManagementSessionsForMember(
    householdId: OpaqueId,
    memberId: OpaqueId,
  ): Promise<readonly ManagementSession[]> {
    return [...this.state.sessionsById.values()]
      .filter((session) => session.householdId === householdId && session.memberId === memberId)
      .map(cloneSession);
  }

  async insertAudit(record: GovernanceAuditRecord): Promise<void> {
    assertAbsent(this.state.auditsById.get(record.id), 'Audit ID already exists');
    this.state.auditsById.set(record.id, cloneAudit(record));
  }

  async listAudits(householdId: OpaqueId): Promise<readonly GovernanceAuditRecord[]> {
    return [...this.state.auditsById.values()]
      .filter((record) => record.householdId === householdId)
      .map(cloneAudit);
  }
}

/**
 * Synthetic/local repository. A private staged copy is committed only if the whole
 * callback succeeds, and callbacks are serialized to preserve transaction semantics.
 */
export class InMemoryHouseholdGovernanceRepository implements HouseholdGovernanceRepository {
  #state = emptyState();
  #transactionTail: Promise<void> = Promise.resolve();

  async transaction<Result>(
    operation: (transaction: HouseholdGovernanceTransaction) => Promise<Result>,
  ): Promise<Result> {
    const predecessor = this.#transactionTail;
    let release: () => void = () => undefined;
    this.#transactionTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await predecessor;
    const staged = cloneState(this.#state);
    try {
      const result = await operation(new InMemoryTransaction(staged));
      this.#state = staged;
      return result;
    } finally {
      release();
    }
  }
}
