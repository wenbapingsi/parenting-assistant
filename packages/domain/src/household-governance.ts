import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { OpaqueIdSchema, type OpaqueId } from '@parenting-assistant/contracts';

import { authorizeHouseholdAction, type HouseholdPermission } from './authorization.js';
import {
  HOUSEHOLD_RELATIONSHIPS,
  type ActiveGovernancePrincipal,
  type ChannelIdentityAddress,
  type ChannelIdentityBinding,
  type GovernanceAuditRecord,
  type GovernanceMembership,
  type HouseholdInitializationResult,
  type HouseholdDeletionRequestResult,
  type HouseholdRelationship,
  type VerifiedChannelIdentity,
} from './household-governance-model.js';
import {
  HouseholdGovernanceRepositoryConflictError,
  type HouseholdGovernanceRepository,
  type HouseholdGovernanceTransaction,
} from './household-governance-repository.js';
import { isActiveMembership, isHouseholdRole, type HouseholdRole } from './membership.js';

const INVITABLE_ROLES: readonly HouseholdRole[] = ['caregiver'];
const INVITABLE_RELATIONSHIPS: readonly HouseholdRelationship[] = [
  'grandparent',
  'relative',
  'nanny',
  'other_caregiver',
];
const MIN_INVITATION_TTL_MS = 5 * 60 * 1_000;
const MAX_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
const DEFAULT_HANDOFF_TTL_MS = 2 * 60 * 1_000;
const DEFAULT_SESSION_TTL_MS = 15 * 60 * 1_000;
const DEFAULT_IDENTITY_PROOF_MAX_AGE_MS = 5 * 60 * 1_000;

export const GOVERNANCE_ERROR_CODES = [
  'INVALID_COMMAND',
  'BOOTSTRAP_FORBIDDEN',
  'BOOTSTRAP_CONFLICT',
  'IDENTITY_ALREADY_BOUND',
  'INVITATION_UNAVAILABLE',
  'INVITATION_ROLE_NOT_ALLOWED',
  'UNAUTHENTICATED',
  'CSRF_REJECTED',
  'FORBIDDEN',
  'MEMBER_NOT_FOUND',
  'PROTECTED_MEMBER',
  'CONFLICT',
] as const;

export type GovernanceErrorCode = (typeof GOVERNANCE_ERROR_CODES)[number];

export class GovernanceError extends Error {
  constructor(
    readonly code: GovernanceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'GovernanceError';
  }
}

export type HouseholdGovernanceServiceOptions = Readonly<{
  repository: HouseholdGovernanceRepository;
  initializationScope: string;
  now?: () => Date;
  idGenerator?: (now: Date) => OpaqueId;
  secretGenerator?: () => string;
  handoffTtlMs?: number;
  sessionTtlMs?: number;
  identityProofMaxAgeMs?: number;
}>;

export type InitializeHouseholdCommand = Readonly<{
  idempotencyKey: string;
  husbandIdentity: VerifiedChannelIdentity;
  wifeIdentity: VerifiedChannelIdentity;
}>;

export type InitializeHouseholdResponse = HouseholdInitializationResult &
  Readonly<{ replayed: boolean }>;

export type CreateInvitationCommand = Readonly<{
  sessionToken: string;
  csrfToken: string;
  expectedRoles: readonly HouseholdRole[];
  relationship: HouseholdRelationship;
  expiresInSeconds: number;
  maxUses: number;
}>;

export type CreateInvitationResponse = Readonly<{
  invitationId: OpaqueId;
  invitationToken: string;
  expiresAt: Date;
  maxUses: number;
  expectedRoles: readonly HouseholdRole[];
  relationship: HouseholdRelationship;
}>;

export type AcceptInvitationResponse = Readonly<{
  householdId: OpaqueId;
  memberId: OpaqueId;
  roles: readonly HouseholdRole[];
  status: 'active';
}>;

export type LoginHandoffResponse = Readonly<{
  handoffToken: string;
  expiresAt: Date;
}>;

export type ManagementSessionResponse = Readonly<{
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
  principal: ActiveGovernancePrincipal;
}>;

export const HOUSEHOLD_DELETION_CONFIRMATION = 'DELETE_HOUSEHOLD' as const;

export type RequestHouseholdDeletionCommand = Readonly<{
  sessionToken: string;
  csrfToken: string;
  requestId: string;
  confirmation: typeof HOUSEHOLD_DELETION_CONFIRMATION;
}>;

export class HouseholdGovernanceService {
  readonly #repository: HouseholdGovernanceRepository;
  readonly #initializationScope: string;
  readonly #now: () => Date;
  readonly #idGenerator: (now: Date) => OpaqueId;
  readonly #secretGenerator: () => string;
  readonly #handoffTtlMs: number;
  readonly #sessionTtlMs: number;
  readonly #identityProofMaxAgeMs: number;

  constructor(options: HouseholdGovernanceServiceOptions) {
    this.#repository = options.repository;
    this.#initializationScope = boundedText(
      options.initializationScope,
      'initializationScope',
      128,
    );
    this.#now = options.now ?? (() => new Date());
    this.#idGenerator = options.idGenerator ?? createUuidV7;
    this.#secretGenerator =
      options.secretGenerator ?? (() => randomBytes(32).toString('base64url'));
    this.#handoffTtlMs = boundedDuration(
      options.handoffTtlMs ?? DEFAULT_HANDOFF_TTL_MS,
      30_000,
      10 * 60 * 1_000,
      'handoffTtlMs',
    );
    this.#sessionTtlMs = boundedDuration(
      options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS,
      5 * 60 * 1_000,
      60 * 60 * 1_000,
      'sessionTtlMs',
    );
    this.#identityProofMaxAgeMs = boundedDuration(
      options.identityProofMaxAgeMs ?? DEFAULT_IDENTITY_PROOF_MAX_AGE_MS,
      30_000,
      10 * 60 * 1_000,
      'identityProofMaxAgeMs',
    );
  }

  async initializeHousehold(
    command: InitializeHouseholdCommand,
  ): Promise<InitializeHouseholdResponse> {
    const now = this.#currentTime();
    const idempotencyKey = boundedText(command.idempotencyKey, 'idempotencyKey', 128, 16);
    const husbandIdentity = this.#validateVerifiedIdentity(command.husbandIdentity, now);
    const wifeIdentity = this.#validateVerifiedIdentity(command.wifeIdentity, now);
    if (sameAddress(husbandIdentity.address, wifeIdentity.address)) {
      throw new GovernanceError('INVALID_COMMAND', 'Initial family identities must be distinct');
    }
    const commandKeyHash = hashSecret(idempotencyKey);
    const payloadFingerprint = hashSecret(
      `${identityAddressKey(husbandIdentity.address)}\u0001${identityAddressKey(wifeIdentity.address)}`,
    );

    return this.#run(async (transaction) => {
      const prior = await transaction.findInitialization(this.#initializationScope);
      if (prior !== undefined) {
        if (
          prior.commandKeyHash === commandKeyHash &&
          prior.payloadFingerprint === payloadFingerprint
        ) {
          return { ...prior.result, replayed: true };
        }
        throw new GovernanceError(
          'BOOTSTRAP_CONFLICT',
          'The household initialization scope is already complete',
        );
      }
      if (
        (await transaction.findBindingByAddress(husbandIdentity.address)) !== undefined ||
        (await transaction.findBindingByAddress(wifeIdentity.address)) !== undefined
      ) {
        throw new GovernanceError('IDENTITY_ALREADY_BOUND', 'An initial identity is already bound');
      }

      const householdId = this.#nextId(now);
      const childId = this.#nextId(now);
      const husbandMemberId = this.#nextId(now);
      const wifeMemberId = this.#nextId(now);
      const husbandBindingId = this.#nextId(now);
      const wifeBindingId = this.#nextId(now);
      const result: HouseholdInitializationResult = {
        householdId,
        childId,
        husbandMemberId,
        wifeMemberId,
      };

      await transaction.insertHousehold({ id: householdId, status: 'active', createdAt: now });
      await transaction.insertChild({ id: childId, householdId, status: 'active', createdAt: now });
      await transaction.insertMembership({
        householdId,
        memberId: husbandMemberId,
        status: 'active',
        roles: ['system_admin', 'co_guardian'],
        relationship: 'father',
        version: 1,
        createdAt: now,
      });
      await transaction.insertMembership({
        householdId,
        memberId: wifeMemberId,
        status: 'active',
        roles: ['family_steward', 'co_guardian'],
        relationship: 'mother',
        version: 1,
        createdAt: now,
      });
      await transaction.insertBinding(
        activeBinding(husbandBindingId, householdId, husbandMemberId, husbandIdentity.address, now),
      );
      await transaction.insertBinding(
        activeBinding(wifeBindingId, householdId, wifeMemberId, wifeIdentity.address, now),
      );
      await transaction.insertInitialization({
        scope: this.#initializationScope,
        commandKeyHash,
        payloadFingerprint,
        result,
        createdAt: now,
      });
      await this.#insertAudit(transaction, now, {
        householdId,
        action: 'household_initialized',
        objectType: 'household',
        objectId: householdId,
        metadata: { activeChildCount: 1, initialMemberCount: 2 },
      });
      return { ...result, replayed: false };
    });
  }

  async createInvitation(command: CreateInvitationCommand): Promise<CreateInvitationResponse> {
    const sessionToken = validSecret(command.sessionToken, 'sessionToken');
    const csrfToken = validSecret(command.csrfToken, 'csrfToken');
    const expectedRoles = validateInvitableRoles(command.expectedRoles);
    const relationship = validateInvitableRelationship(command.relationship);
    const ttlMs = boundedDuration(
      command.expiresInSeconds * 1_000,
      MIN_INVITATION_TTL_MS,
      MAX_INVITATION_TTL_MS,
      'expiresInSeconds',
    );
    if (!Number.isInteger(command.maxUses) || command.maxUses < 1 || command.maxUses > 5) {
      throw new GovernanceError('INVALID_COMMAND', 'maxUses must be between 1 and 5');
    }
    const rawToken = validGeneratedSecret(this.#secretGenerator());
    const tokenHash = hashSecret(rawToken);
    const now = this.#currentTime();

    return this.#run(async (transaction) => {
      const principal = await this.#requireSession(transaction, sessionToken, now, csrfToken);
      await this.#requirePermission(transaction, principal, 'household_members:manage');
      const invitationId = this.#nextId(now);
      const expiresAt = new Date(now.valueOf() + ttlMs);
      await transaction.insertInvitation({
        id: invitationId,
        householdId: principal.householdId,
        tokenHash,
        expectedRoles,
        relationship,
        status: 'active',
        expiresAt,
        maxUses: command.maxUses,
        useCount: 0,
        createdBy: principal.memberId,
        version: 1,
        createdAt: now,
      });
      await this.#insertAudit(transaction, now, {
        householdId: principal.householdId,
        actorMemberId: principal.memberId,
        action: 'invitation_created',
        objectType: 'invitation',
        objectId: invitationId,
        metadata: { maxUses: command.maxUses, relationship },
      });
      return {
        invitationId,
        invitationToken: rawToken,
        expiresAt,
        maxUses: command.maxUses,
        expectedRoles: [...expectedRoles],
        relationship,
      };
    });
  }

  async revokeInvitation(command: {
    sessionToken: string;
    csrfToken: string;
    invitationId: string;
  }): Promise<void> {
    const sessionToken = validSecret(command.sessionToken, 'sessionToken');
    const csrfToken = validSecret(command.csrfToken, 'csrfToken');
    const invitationId = parseOpaqueId(command.invitationId, 'invitationId');
    const now = this.#currentTime();

    await this.#run(async (transaction) => {
      const principal = await this.#requireSession(transaction, sessionToken, now, csrfToken);
      await this.#requirePermission(transaction, principal, 'household_members:manage');
      const invitation = await transaction.findInvitationById(principal.householdId, invitationId);
      if (invitation === undefined || invitation.status !== 'active') {
        throw invitationUnavailable();
      }
      await transaction.saveInvitation({
        ...invitation,
        status: 'revoked',
        revokedAt: now,
        version: invitation.version + 1,
      });
      await this.#insertAudit(transaction, now, {
        householdId: principal.householdId,
        actorMemberId: principal.memberId,
        action: 'invitation_revoked',
        objectType: 'invitation',
        objectId: invitation.id,
        metadata: {},
      });
    });
  }

  async acceptInvitation(command: {
    invitationToken: string;
    identity: VerifiedChannelIdentity;
  }): Promise<AcceptInvitationResponse> {
    const invitationToken = validSecret(command.invitationToken, 'invitationToken');
    const now = this.#currentTime();
    const identity = this.#validateVerifiedIdentity(command.identity, now);
    const tokenHash = hashSecret(invitationToken);
    const identityFingerprint = hashSecret(identityAddressKey(identity.address));

    return this.#run(async (transaction) => {
      const invitation = await transaction.findInvitationByTokenHash(tokenHash);
      if (
        invitation === undefined ||
        invitation.status !== 'active' ||
        invitation.useCount >= invitation.maxUses ||
        now.valueOf() >= invitation.expiresAt.valueOf()
      ) {
        throw invitationUnavailable();
      }
      if (
        (await transaction.hasInvitationRedemption(invitation.id, identityFingerprint)) ||
        (await transaction.findBindingByAddress(identity.address)) !== undefined
      ) {
        throw invitationUnavailable();
      }
      const expectedRoles = validateInvitableRoles(invitation.expectedRoles);
      const relationship = validateInvitableRelationship(invitation.relationship);
      const memberId = this.#nextId(now);
      const bindingId = this.#nextId(now);
      const redemptionId = this.#nextId(now);
      await transaction.insertMembership({
        householdId: invitation.householdId,
        memberId,
        status: 'active',
        roles: expectedRoles,
        relationship,
        version: 1,
        createdAt: now,
      });
      await transaction.insertBinding(
        activeBinding(bindingId, invitation.householdId, memberId, identity.address, now),
      );
      await transaction.insertInvitationRedemption({
        id: redemptionId,
        invitationId: invitation.id,
        householdId: invitation.householdId,
        memberId,
        identityFingerprint,
        redeemedAt: now,
      });
      const useCount = invitation.useCount + 1;
      await transaction.saveInvitation({
        ...invitation,
        useCount,
        status: useCount >= invitation.maxUses ? 'exhausted' : 'active',
        version: invitation.version + 1,
      });
      await this.#insertAudit(transaction, now, {
        householdId: invitation.householdId,
        actorMemberId: memberId,
        action: 'invitation_redeemed',
        objectType: 'membership',
        objectId: memberId,
        metadata: { invitationId: invitation.id, useNumber: useCount },
      });
      return {
        householdId: invitation.householdId,
        memberId,
        roles: [...expectedRoles],
        status: 'active',
      };
    });
  }

  async createLoginHandoff(identityInput: VerifiedChannelIdentity): Promise<LoginHandoffResponse> {
    const now = this.#currentTime();
    const identity = this.#validateVerifiedIdentity(identityInput, now);
    const rawToken = validGeneratedSecret(this.#secretGenerator());
    const tokenHash = hashSecret(rawToken);

    return this.#run(async (transaction) => {
      const principal = await this.#requireActiveChannelIdentity(transaction, identity.address);
      const handoffId = this.#nextId(now);
      const expiresAt = new Date(now.valueOf() + this.#handoffTtlMs);
      await transaction.insertLoginHandoff({
        id: handoffId,
        householdId: principal.householdId,
        memberId: principal.memberId,
        bindingId: principal.bindingId,
        tokenHash,
        membershipVersion: principal.membershipVersion,
        status: 'active',
        expiresAt,
        createdAt: now,
      });
      await this.#insertAudit(transaction, now, {
        householdId: principal.householdId,
        actorMemberId: principal.memberId,
        action: 'login_handoff_created',
        objectType: 'session',
        objectId: handoffId,
        metadata: {},
      });
      return { handoffToken: rawToken, expiresAt };
    });
  }

  async consumeLoginHandoff(handoffTokenInput: string): Promise<ManagementSessionResponse> {
    const handoffToken = validSecret(handoffTokenInput, 'handoffToken');
    const now = this.#currentTime();
    const sessionToken = validGeneratedSecret(this.#secretGenerator());
    const csrfToken = validGeneratedSecret(this.#secretGenerator());

    return this.#run(async (transaction) => {
      const handoff = await transaction.findLoginHandoffByTokenHash(hashSecret(handoffToken));
      if (
        handoff === undefined ||
        handoff.status !== 'active' ||
        now.valueOf() >= handoff.expiresAt.valueOf()
      ) {
        throw new GovernanceError('UNAUTHENTICATED', 'Login handoff is not available');
      }
      const principal = await this.#principalForStoredAccess(
        transaction,
        handoff.householdId,
        handoff.memberId,
        handoff.bindingId,
        handoff.membershipVersion,
      );
      await transaction.saveLoginHandoff({
        ...handoff,
        status: 'consumed',
        consumedAt: now,
      });
      const sessionId = this.#nextId(now);
      const expiresAt = new Date(now.valueOf() + this.#sessionTtlMs);
      await transaction.insertManagementSession({
        id: sessionId,
        householdId: principal.householdId,
        memberId: principal.memberId,
        bindingId: principal.bindingId,
        tokenHash: hashSecret(sessionToken),
        csrfTokenHash: hashSecret(csrfToken),
        membershipVersion: principal.membershipVersion,
        status: 'active',
        expiresAt,
        createdAt: now,
      });
      await this.#insertAudit(transaction, now, {
        householdId: principal.householdId,
        actorMemberId: principal.memberId,
        action: 'management_session_created',
        objectType: 'session',
        objectId: sessionId,
        metadata: {},
      });
      return {
        sessionToken,
        csrfToken,
        expiresAt,
        principal: { ...principal, sessionId },
      };
    });
  }

  async authenticateManagementSession(
    sessionTokenInput: string,
  ): Promise<ActiveGovernancePrincipal> {
    const sessionToken = validSecret(sessionTokenInput, 'sessionToken');
    const now = this.#currentTime();
    return this.#run(async (transaction) => this.#requireSession(transaction, sessionToken, now));
  }

  async resolveActiveChannelIdentity(
    identityInput: VerifiedChannelIdentity,
  ): Promise<ActiveGovernancePrincipal> {
    const now = this.#currentTime();
    const identity = this.#validateVerifiedIdentity(identityInput, now);
    return this.#run(async (transaction) =>
      this.#requireActiveChannelIdentity(transaction, identity.address),
    );
  }

  async revokeMember(command: {
    sessionToken: string;
    csrfToken: string;
    memberId: string;
  }): Promise<void> {
    const sessionToken = validSecret(command.sessionToken, 'sessionToken');
    const csrfToken = validSecret(command.csrfToken, 'csrfToken');
    const targetMemberId = parseOpaqueId(command.memberId, 'memberId');
    const now = this.#currentTime();

    await this.#run(async (transaction) => {
      const principal = await this.#requireSession(transaction, sessionToken, now, csrfToken);
      await this.#requirePermission(transaction, principal, 'household_members:manage');
      const target = await transaction.findMembership(principal.householdId, targetMemberId);
      if (target === undefined || target.status === 'revoked') {
        throw new GovernanceError('MEMBER_NOT_FOUND', 'Member is not active');
      }
      if (
        target.memberId === principal.memberId ||
        target.roles.includes('family_steward') ||
        target.roles.includes('system_admin')
      ) {
        throw new GovernanceError(
          'PROTECTED_MEMBER',
          'The protected household governance role cannot be revoked by this command',
        );
      }

      await transaction.saveMembership({
        ...target,
        status: 'revoked',
        version: target.version + 1,
        revokedAt: now,
      });
      for (const binding of await transaction.listBindingsForMember(
        principal.householdId,
        target.memberId,
      )) {
        if (binding.status === 'active') {
          await transaction.saveBinding({
            ...binding,
            status: 'revoked',
            version: binding.version + 1,
            revokedAt: now,
          });
        }
      }
      for (const handoff of await transaction.listLoginHandoffsForMember(
        principal.householdId,
        target.memberId,
      )) {
        if (handoff.status === 'active') {
          await transaction.saveLoginHandoff({
            ...handoff,
            status: 'revoked',
            revokedAt: now,
          });
        }
      }
      for (const session of await transaction.listManagementSessionsForMember(
        principal.householdId,
        target.memberId,
      )) {
        if (session.status === 'active') {
          await transaction.saveManagementSession({
            ...session,
            status: 'revoked',
            revokedAt: now,
          });
        }
      }
      await this.#insertAudit(transaction, now, {
        householdId: principal.householdId,
        actorMemberId: principal.memberId,
        action: 'member_revoked',
        objectType: 'membership',
        objectId: target.memberId,
        metadata: { historicalAttributionRetained: true },
      });
    });
  }

  async requestHouseholdDeletion(
    command: RequestHouseholdDeletionCommand,
  ): Promise<HouseholdDeletionRequestResult> {
    const sessionToken = validSecret(command.sessionToken, 'sessionToken');
    const csrfToken = validSecret(command.csrfToken, 'csrfToken');
    const requestId = parseOpaqueId(command.requestId, 'requestId');
    if (command.confirmation !== HOUSEHOLD_DELETION_CONFIRMATION) {
      throw new GovernanceError('INVALID_COMMAND', 'Household deletion confirmation is invalid');
    }
    const now = this.#currentTime();
    return this.#run(async (transaction) => {
      const principal = await this.#requireSession(transaction, sessionToken, now, csrfToken);
      await this.#requirePermission(transaction, principal, 'household_deletion:request');
      return transaction.requestHouseholdDeletion({
        requestId,
        householdId: principal.householdId,
        requestedByMemberId: principal.memberId,
      });
    });
  }

  async revokeManagementSession(command: {
    sessionToken: string;
    csrfToken: string;
  }): Promise<void> {
    const sessionToken = validSecret(command.sessionToken, 'sessionToken');
    const csrfToken = validSecret(command.csrfToken, 'csrfToken');
    const now = this.#currentTime();
    await this.#run(async (transaction) => {
      const principal = await this.#requireSession(transaction, sessionToken, now, csrfToken);
      if (principal.sessionId === undefined) {
        throw new GovernanceError('UNAUTHENTICATED', 'Management session is unavailable');
      }
      const session = await transaction.findManagementSessionByTokenHash(hashSecret(sessionToken));
      if (session === undefined || session.id !== principal.sessionId) {
        throw new GovernanceError('UNAUTHENTICATED', 'Management session is unavailable');
      }
      await transaction.saveManagementSession({ ...session, status: 'revoked', revokedAt: now });
      await this.#insertAudit(transaction, now, {
        householdId: principal.householdId,
        actorMemberId: principal.memberId,
        action: 'management_session_revoked',
        objectType: 'session',
        objectId: session.id,
        metadata: {},
      });
    });
  }

  async #requireSession(
    transaction: HouseholdGovernanceTransaction,
    rawToken: string,
    now: Date,
    csrfToken?: string,
  ): Promise<ActiveGovernancePrincipal> {
    const session = await transaction.findManagementSessionByTokenHash(hashSecret(rawToken));
    if (
      session === undefined ||
      session.status !== 'active' ||
      now.valueOf() >= session.expiresAt.valueOf()
    ) {
      throw new GovernanceError('UNAUTHENTICATED', 'Management session is unavailable');
    }
    if (
      csrfToken !== undefined &&
      !constantTimeHashEquals(session.csrfTokenHash, hashSecret(csrfToken))
    ) {
      throw new GovernanceError('CSRF_REJECTED', 'CSRF validation failed');
    }
    const principal = await this.#principalForStoredAccess(
      transaction,
      session.householdId,
      session.memberId,
      session.bindingId,
      session.membershipVersion,
    );
    return { ...principal, sessionId: session.id };
  }

  async #requireActiveChannelIdentity(
    transaction: HouseholdGovernanceTransaction,
    address: ChannelIdentityAddress,
  ): Promise<ActiveGovernancePrincipal> {
    const binding = await transaction.findBindingByAddress(address);
    if (binding === undefined || binding.status !== 'active') {
      throw new GovernanceError('UNAUTHENTICATED', 'Channel identity is not bound');
    }
    const membership = await transaction.findMembership(binding.householdId, binding.memberId);
    if (!isActiveGovernanceMembership(membership)) {
      throw new GovernanceError('UNAUTHENTICATED', 'Channel identity is not bound');
    }
    return principalFrom(membership, binding);
  }

  async #principalForStoredAccess(
    transaction: HouseholdGovernanceTransaction,
    householdId: OpaqueId,
    memberId: OpaqueId,
    bindingId: OpaqueId,
    membershipVersion: number,
  ): Promise<ActiveGovernancePrincipal> {
    const membership = await transaction.findMembership(householdId, memberId);
    const binding = await transaction.findBindingById(bindingId);
    if (
      !isActiveGovernanceMembership(membership) ||
      membership.version !== membershipVersion ||
      binding === undefined ||
      binding.status !== 'active' ||
      binding.householdId !== householdId ||
      binding.memberId !== memberId
    ) {
      throw new GovernanceError('UNAUTHENTICATED', 'Stored access is no longer active');
    }
    return principalFrom(membership, binding);
  }

  async #requirePermission(
    transaction: HouseholdGovernanceTransaction,
    principal: ActiveGovernancePrincipal,
    permission: HouseholdPermission,
  ): Promise<void> {
    const membership = await transaction.findMembership(principal.householdId, principal.memberId);
    const decision = authorizeHouseholdAction({
      householdId: principal.householdId,
      membership,
      permission,
    });
    if (!decision.allowed) {
      throw new GovernanceError('FORBIDDEN', 'The current member cannot manage household access');
    }
  }

  async #insertAudit(
    transaction: HouseholdGovernanceTransaction,
    now: Date,
    input: Omit<GovernanceAuditRecord, 'id' | 'occurredAt'>,
  ): Promise<void> {
    await transaction.insertAudit({
      ...input,
      id: this.#nextId(now),
      occurredAt: now,
      metadata: { ...input.metadata },
    });
  }

  #validateVerifiedIdentity(identity: VerifiedChannelIdentity, now: Date): VerifiedChannelIdentity {
    if (
      typeof identity !== 'object' ||
      identity === null ||
      !(identity.verifiedAt instanceof Date)
    ) {
      throw new GovernanceError('UNAUTHENTICATED', 'Channel identity proof is invalid');
    }
    const address = validateChannelAddress(identity.address);
    const verificationId = authenticatedText(identity.verificationId, 'verificationId', 256, 8);
    const verifiedAtMs = identity.verifiedAt.valueOf();
    if (
      !Number.isFinite(verifiedAtMs) ||
      verifiedAtMs > now.valueOf() + 30_000 ||
      now.valueOf() - verifiedAtMs > this.#identityProofMaxAgeMs
    ) {
      throw new GovernanceError('UNAUTHENTICATED', 'Channel identity proof is not current');
    }
    return { address, verifiedAt: new Date(verifiedAtMs), verificationId };
  }

  #currentTime(): Date {
    const now = this.#now();
    if (!Number.isFinite(now.valueOf())) {
      throw new TypeError('Governance clock returned an invalid time');
    }
    return new Date(now.valueOf());
  }

  #nextId(now: Date): OpaqueId {
    return OpaqueIdSchema.parse(this.#idGenerator(new Date(now.valueOf())));
  }

  async #run<Result>(
    operation: (transaction: HouseholdGovernanceTransaction) => Promise<Result>,
  ): Promise<Result> {
    try {
      return await this.#repository.transaction(operation);
    } catch (error) {
      if (error instanceof GovernanceError) throw error;
      if (error instanceof HouseholdGovernanceRepositoryConflictError) {
        throw new GovernanceError('CONFLICT', 'The governance state changed concurrently');
      }
      throw error;
    }
  }
}

function activeBinding(
  id: OpaqueId,
  householdId: OpaqueId,
  memberId: OpaqueId,
  address: ChannelIdentityAddress,
  now: Date,
): ChannelIdentityBinding {
  return {
    id,
    householdId,
    memberId,
    address: { ...address },
    status: 'active',
    version: 1,
    createdAt: now,
  };
}

function principalFrom(
  membership: GovernanceMembership,
  binding: ChannelIdentityBinding,
): ActiveGovernancePrincipal {
  return {
    householdId: membership.householdId,
    memberId: membership.memberId,
    roles: [...membership.roles],
    relationship: membership.relationship,
    membershipVersion: membership.version,
    bindingId: binding.id,
  };
}

function validateChannelAddress(input: ChannelIdentityAddress): ChannelIdentityAddress {
  if (typeof input !== 'object' || input === null) {
    throw new GovernanceError('UNAUTHENTICATED', 'channel identity is invalid');
  }
  const channel = authenticatedText(input.channel, 'channel', 64);
  if (!/^[a-z][a-z0-9_-]*$/u.test(channel)) {
    throw new GovernanceError('UNAUTHENTICATED', 'channel is invalid');
  }
  return {
    channel,
    accountId: authenticatedText(input.accountId, 'accountId', 256),
    externalUserId: authenticatedText(input.externalUserId, 'externalUserId', 256),
  };
}

function validateInvitableRoles(roles: readonly HouseholdRole[]): readonly HouseholdRole[] {
  if (
    !Array.isArray(roles) ||
    roles.length !== 1 ||
    !roles.every(isHouseholdRole) ||
    !roles.every((role) => INVITABLE_ROLES.includes(role))
  ) {
    throw new GovernanceError(
      'INVITATION_ROLE_NOT_ALLOWED',
      'Bootstrap governance roles cannot be granted by an invitation',
    );
  }
  return [...roles];
}

function isActiveGovernanceMembership(
  membership: GovernanceMembership | undefined,
): membership is GovernanceMembership {
  return (
    isActiveMembership(membership) &&
    Number.isSafeInteger(membership.version) &&
    membership.version >= 1 &&
    HOUSEHOLD_RELATIONSHIPS.includes(membership.relationship)
  );
}

function validateInvitableRelationship(relationship: HouseholdRelationship): HouseholdRelationship {
  if (
    !HOUSEHOLD_RELATIONSHIPS.includes(relationship) ||
    !INVITABLE_RELATIONSHIPS.includes(relationship)
  ) {
    throw new GovernanceError('INVALID_COMMAND', 'Invitation relationship is invalid');
  }
  return relationship;
}

function boundedText(value: string, field: string, max: number, min = 1): string {
  if (
    typeof value !== 'string' ||
    value.length < min ||
    value.length > max ||
    value.trim() !== value
  ) {
    throw new GovernanceError('INVALID_COMMAND', `${field} is invalid`);
  }
  return value;
}

function authenticatedText(value: string, field: string, max: number, min = 1): string {
  try {
    const normalized = boundedText(value, field, max, min);
    if (
      Array.from(normalized).some((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f);
      })
    ) {
      throw new GovernanceError('INVALID_COMMAND', `${field} is invalid`);
    }
    return normalized;
  } catch (error) {
    if (error instanceof GovernanceError) {
      throw new GovernanceError('UNAUTHENTICATED', 'Channel identity proof is invalid');
    }
    throw error;
  }
}

function boundedDuration(value: number, min: number, max: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new GovernanceError('INVALID_COMMAND', `${field} is outside the allowed range`);
  }
  return value;
}

function validSecret(value: string, field: string): string {
  const secret = boundedText(value, field, 512, 32);
  if (!/^[A-Za-z0-9_-]+$/u.test(secret)) {
    throw new GovernanceError('INVALID_COMMAND', `${field} is invalid`);
  }
  return secret;
}

function validGeneratedSecret(value: string): string {
  return validSecret(value, 'generatedSecret');
}

function parseOpaqueId(value: string, field: string): OpaqueId {
  const parsed = OpaqueIdSchema.safeParse(value);
  if (!parsed.success) throw new GovernanceError('INVALID_COMMAND', `${field} is invalid`);
  return parsed.data;
}

function identityAddressKey(address: ChannelIdentityAddress): string {
  return JSON.stringify([address.channel, address.accountId, address.externalUserId]);
}

function sameAddress(left: ChannelIdentityAddress, right: ChannelIdentityAddress): boolean {
  return identityAddressKey(left) === identityAddressKey(right);
}

function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function constantTimeHashEquals(expected: string, supplied: string): boolean {
  const expectedBytes = Buffer.from(expected, 'hex');
  const suppliedBytes = Buffer.from(supplied, 'hex');
  return (
    expectedBytes.byteLength === 32 &&
    suppliedBytes.byteLength === 32 &&
    timingSafeEqual(expectedBytes, suppliedBytes)
  );
}

function invitationUnavailable(): GovernanceError {
  return new GovernanceError(
    'INVITATION_UNAVAILABLE',
    'Invitation is invalid, expired, revoked, exhausted, or already used by this identity',
  );
}

function createUuidV7(now: Date): OpaqueId {
  const timestamp = now.valueOf();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 0xffffffffffff) {
    throw new TypeError('UUIDv7 clock must be a valid non-negative 48-bit timestamp');
  }
  const timeHex = timestamp.toString(16).padStart(12, '0');
  const randomHex = randomBytes(9).toString('hex');
  const variant = ((Number.parseInt(randomHex[3] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return OpaqueIdSchema.parse(
    `${timeHex.slice(0, 8)}-${timeHex.slice(8)}-7${randomHex.slice(0, 3)}-${variant}${randomHex.slice(3, 6)}-${randomHex.slice(6, 18)}`,
  );
}
