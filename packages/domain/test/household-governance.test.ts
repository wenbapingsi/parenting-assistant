import { describe, expect, it } from 'vitest';

import { OpaqueIdSchema, type OpaqueId } from '@parenting-assistant/contracts';

import {
  HouseholdGovernanceService,
  HOUSEHOLD_DELETION_CONFIRMATION,
  InMemoryHouseholdGovernanceRepository,
  type GovernanceError,
  type VerifiedChannelIdentity,
} from '../src/index.js';

const INITIAL_TIME = new Date('2026-08-14T05:00:00.000Z');

function identity(externalUserId: string, now: Date): VerifiedChannelIdentity {
  return {
    address: { channel: 'mock_wechat', accountId: 'synthetic-account', externalUserId },
    verifiedAt: new Date(now),
    verificationId: `verified-${externalUserId}`,
  };
}

function deterministicIdGenerator(): (now: Date) => OpaqueId {
  let sequence = 1;
  return () =>
    OpaqueIdSchema.parse(`018f2b6c-7a00-7000-8000-${String(sequence++).padStart(12, '0')}`);
}

function deterministicSecretGenerator(): () => string {
  let sequence = 1;
  return () => `synthetic_secret_${String(sequence++).padStart(32, '0')}`;
}

function setup() {
  let now = new Date(INITIAL_TIME);
  const repository = new InMemoryHouseholdGovernanceRepository();
  const service = new HouseholdGovernanceService({
    repository,
    initializationScope: 'synthetic-primary-household',
    now: () => new Date(now),
    idGenerator: deterministicIdGenerator(),
    secretGenerator: deterministicSecretGenerator(),
  });
  return {
    repository,
    service,
    now: () => new Date(now),
    advance(ms: number) {
      now = new Date(now.valueOf() + ms);
    },
  };
}

async function initialize(services: ReturnType<typeof setup>) {
  return services.service.initializeHousehold({
    idempotencyKey: 'synthetic-idempotency-key-0001',
    husbandIdentity: identity('husband', services.now()),
    wifeIdentity: identity('wife', services.now()),
  });
}

async function openSession(services: ReturnType<typeof setup>, externalUserId: string) {
  const handoff = await services.service.createLoginHandoff(
    identity(externalUserId, services.now()),
  );
  return services.service.consumeLoginHandoff(handoff.handoffToken);
}

describe('household initialization', () => {
  it('atomically creates the single child, fixed initial roles, and idempotent identity bindings', async () => {
    const services = setup();
    const first = await initialize(services);
    const replay = await initialize(services);

    expect(first.replayed).toBe(false);
    expect(replay).toEqual({ ...first, replayed: true });
    const husband = await services.service.resolveActiveChannelIdentity(
      identity('husband', services.now()),
    );
    const wife = await services.service.resolveActiveChannelIdentity(
      identity('wife', services.now()),
    );
    expect(husband).toMatchObject({
      householdId: first.householdId,
      memberId: first.husbandMemberId,
      roles: ['system_admin', 'co_guardian'],
      relationship: 'father',
    });
    expect(wife).toMatchObject({
      householdId: first.householdId,
      memberId: first.wifeMemberId,
      roles: ['family_steward', 'co_guardian'],
      relationship: 'mother',
    });
  });

  it('rejects key reuse with changed identities and never creates a second household', async () => {
    const services = setup();
    const initialized = await initialize(services);

    await expect(
      services.service.initializeHousehold({
        idempotencyKey: 'synthetic-idempotency-key-0001',
        husbandIdentity: identity('different-husband', services.now()),
        wifeIdentity: identity('wife', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'BOOTSTRAP_CONFLICT' });
    await expect(
      services.service.initializeHousehold({
        idempotencyKey: 'synthetic-idempotency-key-0002',
        husbandIdentity: identity('husband', services.now()),
        wifeIdentity: identity('wife', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'BOOTSTRAP_CONFLICT' });
    expect(
      await services.repository.transaction((transaction) =>
        transaction.findMembership(initialized.householdId, initialized.husbandMemberId),
      ),
    ).toMatchObject({ status: 'active' });
  });

  it('rejects control characters before deriving an external identity key', async () => {
    const services = setup();
    const base = identity('synthetic-user', services.now());

    await expect(
      services.service.initializeHousehold({
        idempotencyKey: 'synthetic-idempotency-key-0001',
        husbandIdentity: {
          ...base,
          address: { ...base.address, accountId: 'synthetic\u0000account' },
        },
        wifeIdentity: identity('wife', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    await expect(
      services.service.initializeHousehold({
        idempotencyKey: 'synthetic-idempotency-key-0001',
        husbandIdentity: {
          ...base,
          address: { ...base.address, externalUserId: 'synthetic\u001fuser' },
        },
        wifeIdentity: identity('wife', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});

describe('household deletion stop-use initiation', () => {
  it('requires the system administrator and explicit confirmation, then revokes normal access', async () => {
    const services = setup();
    const initialized = await initialize(services);
    const husbandSession = await openSession(services, 'husband');
    const wifeSession = await openSession(services, 'wife');
    const invitation = await services.service.createInvitation({
      sessionToken: husbandSession.sessionToken,
      csrfToken: husbandSession.csrfToken,
      expectedRoles: ['caregiver'],
      relationship: 'grandparent',
      expiresInSeconds: 600,
      maxUses: 1,
    });
    const requestId = OpaqueIdSchema.parse('018f2b6c-7a00-7000-8000-999999999999');

    await expect(
      services.service.requestHouseholdDeletion({
        sessionToken: husbandSession.sessionToken,
        csrfToken: husbandSession.csrfToken,
        requestId,
        confirmation: 'WRONG' as typeof HOUSEHOLD_DELETION_CONFIRMATION,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_COMMAND' });
    await expect(
      services.service.requestHouseholdDeletion({
        sessionToken: wifeSession.sessionToken,
        csrfToken: wifeSession.csrfToken,
        requestId,
        confirmation: HOUSEHOLD_DELETION_CONFIRMATION,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const stopped = await services.service.requestHouseholdDeletion({
      sessionToken: husbandSession.sessionToken,
      csrfToken: husbandSession.csrfToken,
      requestId,
      confirmation: HOUSEHOLD_DELETION_CONFIRMATION,
    });
    expect(stopped).toMatchObject({
      requestId,
      householdId: initialized.householdId,
      requestedByMemberId: initialized.husbandMemberId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      replayed: false,
    });

    await expect(
      services.service.authenticateManagementSession(husbandSession.sessionToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      services.service.authenticateManagementSession(wifeSession.sessionToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      services.service.resolveActiveChannelIdentity(identity('husband', services.now())),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      services.service.acceptInvitation({
        invitationToken: invitation.invitationToken,
        identity: identity('caregiver-after-stop', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_UNAVAILABLE' });
    await expect(
      services.service.initializeHousehold({
        idempotencyKey: 'setup-key-123456',
        husbandIdentity: identity('husband', services.now()),
        wifeIdentity: identity('wife', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const audits = await services.repository.transaction((transaction) =>
      transaction.listAudits(initialized.householdId),
    );
    expect(audits).toContainEqual(
      expect.objectContaining({
        id: requestId,
        action: 'household_deletion_requested',
        objectType: 'household_deletion_request',
        objectId: requestId,
        metadata: {},
      }),
    );
    await expect(
      services.repository.transaction((transaction) =>
        transaction.requestHouseholdDeletion({
          requestId,
          householdId: initialized.householdId,
          requestedByMemberId: initialized.husbandMemberId,
        }),
      ),
    ).resolves.toMatchObject({ replayed: true, stopUseEpoch: 1 });
  });
});

describe('controlled household invitations', () => {
  it('allows only caregiver grants and blocks invitation-based role elevation', async () => {
    const services = setup();
    await initialize(services);
    const admin = await openSession(services, 'husband');

    await expect(
      services.service.createInvitation({
        sessionToken: admin.sessionToken,
        csrfToken: admin.csrfToken,
        expectedRoles: ['system_admin'],
        relationship: 'other_caregiver',
        expiresInSeconds: 600,
        maxUses: 1,
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_ROLE_NOT_ALLOWED' });
    await expect(
      services.service.createInvitation({
        sessionToken: admin.sessionToken,
        csrfToken: admin.csrfToken,
        expectedRoles: ['family_steward'],
        relationship: 'other_caregiver',
        expiresInSeconds: 600,
        maxUses: 1,
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_ROLE_NOT_ALLOWED' });
  });

  it('enforces expiry, revocation, per-identity replay protection, and maximum uses', async () => {
    const services = setup();
    await initialize(services);
    const admin = await openSession(services, 'husband');
    const expiring = await services.service.createInvitation({
      sessionToken: admin.sessionToken,
      csrfToken: admin.csrfToken,
      expectedRoles: ['caregiver'],
      relationship: 'grandparent',
      expiresInSeconds: 300,
      maxUses: 1,
    });
    services.advance(300_000);
    await expect(
      services.service.acceptInvitation({
        invitationToken: expiring.invitationToken,
        identity: identity('expired-caregiver', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_UNAVAILABLE' });

    const revocable = await services.service.createInvitation({
      sessionToken: admin.sessionToken,
      csrfToken: admin.csrfToken,
      expectedRoles: ['caregiver'],
      relationship: 'relative',
      expiresInSeconds: 600,
      maxUses: 1,
    });
    await services.service.revokeInvitation({
      sessionToken: admin.sessionToken,
      csrfToken: admin.csrfToken,
      invitationId: revocable.invitationId,
    });
    await expect(
      services.service.acceptInvitation({
        invitationToken: revocable.invitationToken,
        identity: identity('revoked-caregiver', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_UNAVAILABLE' });

    const controlled = await services.service.createInvitation({
      sessionToken: admin.sessionToken,
      csrfToken: admin.csrfToken,
      expectedRoles: ['caregiver'],
      relationship: 'nanny',
      expiresInSeconds: 600,
      maxUses: 2,
    });
    const firstIdentity = identity('caregiver-one', services.now());
    const first = await services.service.acceptInvitation({
      invitationToken: controlled.invitationToken,
      identity: firstIdentity,
    });
    expect(first.roles).toEqual(['caregiver']);
    await expect(
      services.service.acceptInvitation({
        invitationToken: controlled.invitationToken,
        identity: firstIdentity,
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_UNAVAILABLE' });
    await services.service.acceptInvitation({
      invitationToken: controlled.invitationToken,
      identity: identity('caregiver-two', services.now()),
    });
    await expect(
      services.service.acceptInvitation({
        invitationToken: controlled.invitationToken,
        identity: identity('caregiver-three', services.now()),
      }),
    ).rejects.toMatchObject({ code: 'INVITATION_UNAVAILABLE' });
  });

  it('requires a live admin session and a matching CSRF token', async () => {
    const services = setup();
    await initialize(services);
    const admin = await openSession(services, 'husband');
    const wife = await openSession(services, 'wife');

    await expect(
      services.service.createInvitation({
        sessionToken: admin.sessionToken,
        csrfToken: 'synthetic_wrong_csrf_000000000000000000000000',
        expectedRoles: ['caregiver'],
        relationship: 'relative',
        expiresInSeconds: 600,
        maxUses: 1,
      }),
    ).rejects.toMatchObject({ code: 'CSRF_REJECTED' });
    await expect(
      services.service.createInvitation({
        sessionToken: wife.sessionToken,
        csrfToken: wife.csrfToken,
        expectedRoles: ['caregiver'],
        relationship: 'relative',
        expiresInSeconds: 600,
        maxUses: 1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('serializes concurrent redemptions so a single-use invitation creates one member', async () => {
    const services = setup();
    await initialize(services);
    const admin = await openSession(services, 'husband');
    const invitation = await services.service.createInvitation({
      sessionToken: admin.sessionToken,
      csrfToken: admin.csrfToken,
      expectedRoles: ['caregiver'],
      relationship: 'relative',
      expiresInSeconds: 600,
      maxUses: 1,
    });

    const results = await Promise.allSettled([
      services.service.acceptInvitation({
        invitationToken: invitation.invitationToken,
        identity: identity('concurrent-one', services.now()),
      }),
      services.service.acceptInvitation({
        invitationToken: invitation.invitationToken,
        identity: identity('concurrent-two', services.now()),
      }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { code: 'INVITATION_UNAVAILABLE' },
    });
  });
});

describe('identity handoff, sessions, and member revocation', () => {
  it('keeps handoffs short-lived and single use', async () => {
    const services = setup();
    await initialize(services);
    const handoff = await services.service.createLoginHandoff(identity('husband', services.now()));
    await services.service.consumeLoginHandoff(handoff.handoffToken);
    await expect(services.service.consumeLoginHandoff(handoff.handoffToken)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });

    const expired = await services.service.createLoginHandoff(identity('husband', services.now()));
    services.advance(2 * 60 * 1_000);
    await expect(services.service.consumeLoginHandoff(expired.handoffToken)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('does not reveal a household to an unbound verified identity', async () => {
    const services = setup();
    await initialize(services);
    await expect(
      services.service.createLoginHandoff(identity('unbound', services.now())),
    ).rejects.toEqual(
      expect.objectContaining<Partial<GovernanceError>>({ code: 'UNAUTHENTICATED' }),
    );
  });

  it('atomically invalidates bindings, handoffs, and sessions while retaining attribution', async () => {
    const services = setup();
    const initialized = await initialize(services);
    const admin = await openSession(services, 'husband');
    const invitation = await services.service.createInvitation({
      sessionToken: admin.sessionToken,
      csrfToken: admin.csrfToken,
      expectedRoles: ['caregiver'],
      relationship: 'other_caregiver',
      expiresInSeconds: 600,
      maxUses: 1,
    });
    const caregiverIdentity = identity('caregiver', services.now());
    const caregiver = await services.service.acceptInvitation({
      invitationToken: invitation.invitationToken,
      identity: caregiverIdentity,
    });
    const pendingHandoff = await services.service.createLoginHandoff(caregiverIdentity);
    const caregiverSession = await openSession(services, 'caregiver');

    await services.service.revokeMember({
      sessionToken: admin.sessionToken,
      csrfToken: admin.csrfToken,
      memberId: caregiver.memberId,
    });

    await expect(
      services.service.authenticateManagementSession(caregiverSession.sessionToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      services.service.consumeLoginHandoff(pendingHandoff.handoffToken),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      services.service.resolveActiveChannelIdentity(caregiverIdentity),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    const retained = await services.repository.transaction((transaction) =>
      transaction.findMembership(initialized.householdId, caregiver.memberId),
    );
    expect(retained).toMatchObject({
      memberId: caregiver.memberId,
      status: 'revoked',
      roles: ['caregiver'],
      relationship: 'other_caregiver',
      version: 2,
    });
    const audits = await services.repository.transaction((transaction) =>
      transaction.listAudits(initialized.householdId),
    );
    expect(audits).toContainEqual(
      expect.objectContaining({
        action: 'member_revoked',
        objectId: caregiver.memberId,
        metadata: { historicalAttributionRetained: true },
      }),
    );
  });

  it('prevents self-revocation and silent removal of the family steward', async () => {
    const services = setup();
    const initialized = await initialize(services);
    const admin = await openSession(services, 'husband');

    await expect(
      services.service.revokeMember({
        sessionToken: admin.sessionToken,
        csrfToken: admin.csrfToken,
        memberId: initialized.husbandMemberId,
      }),
    ).rejects.toMatchObject({ code: 'PROTECTED_MEMBER' });
    await expect(
      services.service.revokeMember({
        sessionToken: admin.sessionToken,
        csrfToken: admin.csrfToken,
        memberId: initialized.wifeMemberId,
      }),
    ).rejects.toMatchObject({ code: 'PROTECTED_MEMBER' });
    await expect(openSession(services, 'wife')).resolves.toMatchObject({
      principal: { roles: ['family_steward', 'co_guardian'] },
    });
  });
});
