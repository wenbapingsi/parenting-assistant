import type { FastifyInstance } from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import {
  HouseholdGovernanceService,
  InMemoryHouseholdGovernanceRepository,
  type AcceptInvitationResponse,
  type HouseholdGovernanceServiceOptions,
  type HouseholdInitializationResult,
  type VerifiedChannelIdentity,
} from '@parenting-assistant/domain';
import { loadConfig } from '@parenting-assistant/config';

import { buildApp } from './app.js';
import type {
  ChannelIdentityProofVerifier,
  GovernanceApiComposition,
} from './governance-routes.js';

const PROOFS = {
  husband: 'proof_husband_000000000000000000000000000001',
  wife: 'proof_wife_00000000000000000000000000000002',
  caregiver: 'proof_caregiver_0000000000000000000000000001',
  caregiverTwo: 'proof_caregiver_two_0000000000000000000000001',
  unbound: 'proof_unbound_0000000000000000000000000000001',
} as const;

const EXTERNAL_USERS: Readonly<Record<string, string>> = {
  [PROOFS.husband]: 'synthetic-husband',
  [PROOFS.wife]: 'synthetic-wife',
  [PROOFS.caregiver]: 'synthetic-caregiver',
  [PROOFS.caregiverTwo]: 'synthetic-caregiver-two',
  [PROOFS.unbound]: 'synthetic-unbound',
};

type IdGenerator = NonNullable<HouseholdGovernanceServiceOptions['idGenerator']>;

function deterministicIdGenerator(): IdGenerator {
  let sequence = 1;
  return () =>
    `018f2b6c-7a00-7000-8000-${String(sequence++).padStart(12, '0')}` as ReturnType<IdGenerator>;
}

function deterministicSecretGenerator(): () => string {
  let sequence = 1;
  return () => `api_synthetic_secret_${String(sequence++).padStart(32, '0')}`;
}

function setup() {
  let now = new Date('2026-08-14T06:00:00.000Z');
  const repository = new InMemoryHouseholdGovernanceRepository();
  const service = new HouseholdGovernanceService({
    repository,
    initializationScope: 'api-synthetic-primary-household',
    now: () => new Date(now),
    idGenerator: deterministicIdGenerator(),
    secretGenerator: deterministicSecretGenerator(),
  });
  const identityProofVerifier: ChannelIdentityProofVerifier = {
    async verify(proof: string): Promise<VerifiedChannelIdentity | undefined> {
      const externalUserId = EXTERNAL_USERS[proof];
      if (externalUserId === undefined) return undefined;
      return {
        address: { channel: 'mock_wechat', accountId: 'synthetic-account', externalUserId },
        verifiedAt: new Date(now),
        verificationId: `verified-${externalUserId}`,
      };
    },
  };
  const governance: GovernanceApiComposition = {
    durability: 'memory',
    service,
    identityProofVerifier,
    authorizeBootstrap: (credential) => credential === 'synthetic-bootstrap-authorization',
  };
  return {
    repository,
    service,
    governance,
    advance(ms: number) {
      now = new Date(now.valueOf() + ms);
    },
  };
}

async function initialize(app: FastifyInstance, idempotencyKey = 'api-idempotency-key-00000001') {
  return app.inject({
    method: 'POST',
    url: '/api/v1/household/initialize',
    headers: {
      'content-type': 'application/json',
      'x-household-bootstrap-authorization': 'synthetic-bootstrap-authorization',
      'idempotency-key': idempotencyKey,
    },
    payload: {
      husbandIdentityProof: PROOFS.husband,
      wifeIdentityProof: PROOFS.wife,
    },
  });
}

function cookieFrom(response: Awaited<ReturnType<FastifyInstance['inject']>>): string {
  const setCookie = response.headers['set-cookie'];
  const value = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (value === undefined) throw new Error('Expected a management session cookie');
  const pair = value.split(';')[0];
  if (pair === undefined) throw new Error('Expected a cookie pair');
  return pair;
}

async function login(app: FastifyInstance, identityProof: string) {
  const handoffResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/handoffs',
    payload: { identityProof },
  });
  expect(handoffResponse.statusCode).toBe(201);
  const handoff = handoffResponse.json<{ handoffToken: string }>();
  const sessionResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/sessions',
    payload: { handoffToken: handoff.handoffToken },
  });
  expect(sessionResponse.statusCode).toBe(201);
  return {
    cookie: cookieFrom(sessionResponse),
    csrfToken: sessionResponse.json<{ csrfToken: string }>().csrfToken,
    setCookie: String(sessionResponse.headers['set-cookie']),
    handoffToken: handoff.handoffToken,
  };
}

async function createInvitation(
  app: FastifyInstance,
  admin: Awaited<ReturnType<typeof login>>,
  overrides: Readonly<Record<string, unknown>> = {},
) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/invitations',
    headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
    payload: {
      expectedRoles: ['caregiver'],
      relationship: 'other_caregiver',
      expiresInSeconds: 600,
      maxUses: 1,
      ...overrides,
    },
  });
}

describe('household governance API boundaries', () => {
  it('requires server bootstrap authorization and provides idempotent initialization', async () => {
    const services = setup();
    const app = await buildApp({ governance: services.governance });

    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/v1/household/initialize',
      headers: { 'idempotency-key': 'api-idempotency-key-00000001' },
      payload: {
        husbandIdentityProof: PROOFS.husband,
        wifeIdentityProof: PROOFS.wife,
      },
    });
    const first = await initialize(app);
    const replay = await initialize(app);
    const changedKey = await initialize(app, 'api-idempotency-key-00000002');
    await app.close();

    expect(forbidden.statusCode).toBe(403);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ replayed: false });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ ...first.json(), replayed: true });
    expect(changedKey.statusCode).toBe(409);
  });

  it('uses a single-use handoff and a short secure cookie without accepting client member IDs', async () => {
    const services = setup();
    const app = await buildApp({ governance: services.governance });
    await initialize(app);

    const handoff = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/handoffs',
      payload: { identityProof: PROOFS.husband },
    });
    const token = handoff.json<{ handoffToken: string }>().handoffToken;
    const session = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sessions',
      payload: { handoffToken: token },
    });
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sessions',
      payload: { handoffToken: token },
    });
    const cookie = cookieFrom(session);
    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } });
    const spoofedInvite = await app.inject({
      method: 'POST',
      url: '/api/v1/invitations',
      headers: {
        cookie,
        'x-csrf-token': session.json<{ csrfToken: string }>().csrfToken,
      },
      payload: {
        member_id: '018f2b6c-7a00-7000-8000-999999999999',
        expectedRoles: ['caregiver'],
        relationship: 'relative',
        expiresInSeconds: 600,
        maxUses: 1,
      },
    });
    await app.close();

    expect(session.statusCode).toBe(201);
    expect(String(session.headers['set-cookie'])).toContain('__Host-pa_management_session=');
    expect(String(session.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(session.headers['set-cookie'])).toContain('Secure');
    expect(String(session.headers['set-cookie'])).toContain('SameSite=Strict');
    expect(replay.statusCode).toBe(401);
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      roles: ['system_admin', 'co_guardian'],
      relationship: 'father',
    });
    expect(spoofedInvite.statusCode).toBe(400);
  });

  it('rejects missing CSRF, role elevation, expired invitations, and replay without disclosure', async () => {
    const services = setup();
    const app = await buildApp({ governance: services.governance });
    await initialize(app);
    const admin = await login(app, PROOFS.husband);

    const missingCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/invitations',
      headers: { cookie: admin.cookie },
      payload: {
        expectedRoles: ['caregiver'],
        relationship: 'relative',
        expiresInSeconds: 600,
        maxUses: 1,
      },
    });
    const escalation = await createInvitation(app, admin, {
      expectedRoles: ['system_admin'],
    });
    const expiring = await createInvitation(app, admin, { expiresInSeconds: 300 });
    const expiringToken = expiring.json<{ invitationToken: string }>().invitationToken;
    services.advance(300_000);
    const expired = await app.inject({
      method: 'POST',
      url: '/api/v1/invitations/accept',
      payload: { invitationToken: expiringToken, identityProof: PROOFS.caregiver },
    });
    const usable = await createInvitation(app, admin);
    const usableToken = usable.json<{ invitationToken: string }>().invitationToken;
    const accepted = await app.inject({
      method: 'POST',
      url: '/api/v1/invitations/accept',
      payload: { invitationToken: usableToken, identityProof: PROOFS.caregiver },
    });
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/invitations/accept',
      payload: { invitationToken: usableToken, identityProof: PROOFS.caregiver },
    });
    await app.close();

    expect(missingCsrf.statusCode).toBe(403);
    expect(escalation.statusCode).toBe(403);
    expect(escalation.body).not.toContain('system_admin');
    expect(expired.statusCode).toBe(400);
    expect(expired.json()).toEqual({ code: 'invalid_request', message: 'Request rejected' });
    expect(accepted.statusCode).toBe(201);
    expect(replay.statusCode).toBe(400);
    expect(replay.json()).toEqual(expired.json());
  });

  it('keeps unbound identities outside the family and immediately revokes all access', async () => {
    const services = setup();
    const app = await buildApp({ governance: services.governance });
    const initializedResponse = await initialize(app);
    const householdId = initializedResponse.json<{
      householdId: HouseholdInitializationResult['householdId'];
    }>().householdId;
    const admin = await login(app, PROOFS.husband);
    const unbound = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/handoffs',
      payload: { identityProof: PROOFS.unbound },
    });
    const invitation = await createInvitation(app, admin);
    const invitationToken = invitation.json<{ invitationToken: string }>().invitationToken;
    const accepted = await app.inject({
      method: 'POST',
      url: '/api/v1/invitations/accept',
      payload: { invitationToken, identityProof: PROOFS.caregiver },
    });
    const caregiverMemberId = accepted.json<{
      memberId: AcceptInvitationResponse['memberId'];
    }>().memberId;
    const pendingHandoff = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/handoffs',
      payload: { identityProof: PROOFS.caregiver },
    });
    const caregiverSession = await login(app, PROOFS.caregiver);
    const revoked = await app.inject({
      method: 'POST',
      url: `/api/v1/members/${caregiverMemberId}/revoke`,
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrfToken },
      payload: {},
    });
    const oldSession = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: caregiverSession.cookie },
    });
    const oldHandoff = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sessions',
      payload: {
        handoffToken: pendingHandoff.json<{ handoffToken: string }>().handoffToken,
      },
    });
    const oldBinding = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/handoffs',
      payload: { identityProof: PROOFS.caregiver },
    });
    const retained = await services.repository.transaction((transaction) =>
      transaction.findMembership(householdId, caregiverMemberId),
    );
    await app.close();

    expect(unbound.statusCode).toBe(401);
    expect(unbound.body).not.toContain(householdId);
    expect(revoked.statusCode).toBe(204);
    expect(oldSession.statusCode).toBe(401);
    expect(oldHandoff.statusCode).toBe(401);
    expect(oldBinding.statusCode).toBe(401);
    expect(retained).toMatchObject({
      memberId: caregiverMemberId,
      status: 'revoked',
      roles: ['caregiver'],
    });
  });
});

describe('production household governance gate', () => {
  it('does not register governance routes without a composition', async () => {
    const app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }) });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/household/initialize',
      payload: {},
    });
    await app.close();

    expect(response.statusCode).toBe(404);
  });

  it('rejects every governance route before validation or service execution for memory durability', async () => {
    const services = setup();
    const database = vi.fn(async () => true);
    const fieldProtection = vi.fn(async () => true);
    const serviceSpies = [
      vi.spyOn(services.service, 'initializeHousehold'),
      vi.spyOn(services.service, 'createInvitation'),
      vi.spyOn(services.service, 'acceptInvitation'),
      vi.spyOn(services.service, 'revokeInvitation'),
      vi.spyOn(services.service, 'createLoginHandoff'),
      vi.spyOn(services.service, 'consumeLoginHandoff'),
      vi.spyOn(services.service, 'authenticateManagementSession'),
      vi.spyOn(services.service, 'revokeMember'),
      vi.spyOn(services.service, 'revokeManagementSession'),
    ];
    const identityVerification = vi.spyOn(services.governance.identityProofVerifier, 'verify');
    const app = await buildApp({
      config: productionConfig(),
      governance: services.governance,
      runtimeDependencies: {
        database,
        fieldProtection,
      },
    });
    const routeRequests = [
      { method: 'POST', url: '/api/v1/household/initialize', payload: {} },
      { method: 'POST', url: '/api/v1/invitations', payload: {} },
      { method: 'POST', url: '/api/v1/invitations/accept', payload: {} },
      {
        method: 'POST',
        url: '/api/v1/invitations/00000000-0000-7000-8000-000000000001/revoke',
        payload: {},
      },
      { method: 'POST', url: '/api/v1/auth/handoffs', payload: {} },
      { method: 'POST', url: '/api/v1/auth/sessions', payload: {} },
      { method: 'GET', url: '/api/v1/me' },
      {
        method: 'POST',
        url: '/api/v1/members/00000000-0000-7000-8000-000000000001/revoke',
        payload: {},
      },
      { method: 'POST', url: '/api/v1/auth/logout', payload: {} },
    ] as const;

    for (const request of routeRequests) {
      const response = await app.inject(request);
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        code: 'governance_unavailable',
        message: 'Governance is unavailable',
      });
    }
    await app.close();

    for (const serviceSpy of serviceSpies) expect(serviceSpy).not.toHaveBeenCalled();
    expect(identityVerification).not.toHaveBeenCalled();
    expect(database).not.toHaveBeenCalled();
    expect(fieldProtection).not.toHaveBeenCalled();
  });

  it('rejects a static configuration failure without probing or executing governance', async () => {
    const services = setup();
    const initializeHousehold = vi.spyOn(services.service, 'initializeHousehold');
    const database = vi.fn(async () => true);
    const fieldProtection = vi.fn(async () => true);
    const app = await buildApp({
      config: productionConfig({ WECHAT_PRODUCTION_VERIFIED: 'false' }),
      governance: { ...services.governance, durability: 'postgresql' },
      runtimeDependencies: {
        database,
        fieldProtection,
      },
    });

    const response = await initialize(app);
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: 'governance_unavailable',
      message: 'Governance is unavailable',
    });
    expect(initializeHousehold).not.toHaveBeenCalled();
    expect(database).not.toHaveBeenCalled();
    expect(fieldProtection).not.toHaveBeenCalled();
  });

  it.each(['database', 'fieldProtection'] as const)(
    'rejects a failed %s runtime gate without leaking probe details',
    async (failedDependency) => {
      const sensitiveMarker = `postgresql://private-${failedDependency}-probe`;
      const services = setup();
      const initializeHousehold = vi.spyOn(services.service, 'initializeHousehold');
      const app = await buildApp({
        config: productionConfig(),
        governance: { ...services.governance, durability: 'postgresql' },
        runtimeDependencies: {
          database:
            failedDependency === 'database'
              ? async () => {
                  throw new Error(sensitiveMarker);
                }
              : async () => true,
          fieldProtection:
            failedDependency === 'fieldProtection'
              ? async () => {
                  throw new Error(sensitiveMarker);
                }
              : async () => true,
        },
      });

      const response = await initialize(app);
      await app.close();

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        code: 'governance_unavailable',
        message: 'Governance is unavailable',
      });
      expect(response.body).not.toContain(sensitiveMarker);
      expect(initializeHousehold).not.toHaveBeenCalled();
    },
  );

  it('allows a PostgreSQL-declared local durable composition and rechecks its runtime dependencies', async () => {
    const services = setup();
    const initializeHousehold = vi.spyOn(services.service, 'initializeHousehold');
    const database = vi.fn(async () => true);
    const fieldProtection = vi.fn(async () => true);
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'development', PA_LOCAL_DURABLE: 'true' }),
      governance: { ...services.governance, durability: 'postgresql' },
      runtimeDependencies: {
        database,
        fieldProtection,
      },
    });

    const response = await initialize(app);
    const replay = await initialize(app);
    await app.close();

    expect(response.statusCode).toBe(201);
    expect(replay.statusCode).toBe(200);
    expect(initializeHousehold).toHaveBeenCalledTimes(2);
    expect(database).toHaveBeenCalledTimes(2);
    expect(fieldProtection).toHaveBeenCalledTimes(2);
  });
});

function productionConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/synthetic',
    REDIS_URL: 'redis://localhost:6379',
    FIELD_ENCRYPTION_KEYRING: fieldEncryptionKeyring(7),
    OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
    OBJECT_STORAGE_BUCKET: 'synthetic-private',
    OBJECT_STORAGE_ACCESS_KEY: 'synthetic-access',
    OBJECT_STORAGE_SECRET_KEY: 'synthetic-secret',
    WECHAT_ADAPTER: 'official',
    WECHAT_PRODUCTION_VERIFIED: 'true',
    WECHAT_OUTBOUND_ENABLED: 'false',
    GENERATION_PROVIDER: 'openai',
    OPENAI_API_KEY: 'synthetic-key',
    OPENAI_MODEL: 'synthetic-model',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true',
    GENERATION_PROVIDER_RETENTION: 'contractual',
    ...overrides,
  });
}

function fieldEncryptionKeyring(seed: number): string {
  return JSON.stringify({
    activeKeyId: 'enc-test',
    fingerprintKeyId: 'enc-test',
    paf1DecryptionKeyId: 'enc-test',
    keys: [{ keyId: 'enc-test', masterKey: Buffer.alloc(32, seed).toString('base64url') }],
  });
}
