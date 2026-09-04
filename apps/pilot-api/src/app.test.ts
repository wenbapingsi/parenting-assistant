import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfileVersionConflictError,
  LocalPilotDeletionAuthorityError,
  LocalPilotDeletionConflictError,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnReplayConflictError,
  LocalPilotRuntimeDatabaseBundle,
  type LocalPilotHouseholdDeletionResult,
  type LocalPilotChildProfileData,
  type LocalPilotChildProfileState,
  type FindExactLocalPilotTurnInput,
  type LocalPilotLoginProofRecord,
  type LocalPilotTurn,
  type ListRecentLocalPilotTurnsInput,
  type MigrationConnectionProvider,
  type StoreResolvedLocalPilotTurnInput,
  type StoredLocalPilotTurn,
  type StoreLocalPilotTurnInput,
} from '@parenting-assistant/db';
import { LocalRealTextAlphaConversation } from '@parenting-assistant/local-alpha-core';
import {
  ProviderOperationError,
  type ProviderOperationErrorCode,
} from '@parenting-assistant/providers';

import { buildLocalPilotApp, type LocalPilotTurnRepositoryPort } from './app.js';
import { createLocalPilotLocalReplyPolicy } from './local-reply-policy.js';
import {
  DbBackedLocalPilotProofConsumer,
  HmacLocalPilotLoginProofCodec,
  LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { LOCAL_ALPHA_PROVIDER_CATALOG, LocalAlphaProviderAdmin } from './local-provider-admin.js';
import { openLocalAlphaProviderVault } from './local-provider-vault.js';
import {
  buildLocalPilotRealTextAlphaApp,
  buildLocalPilotRealTextAlphaHttpsApp,
} from './real-text-alpha-app.js';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from './real-text-alpha-bootstrap.js';
import { HmacLocalPilotSessionCodec, type LocalPilotPrincipal } from './session-codec.js';
import * as httpsHostBoundary from './synthetic-https-host.js';

const AUDIENCE = 'https://127.0.0.1:3443';
const HOST = '127.0.0.1:3443';
const PRINCIPAL = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-111111111111',
  memberId: '018f2b6c-7a00-7000-8000-222222222222',
});
const SPOUSE = Object.freeze({
  householdId: PRINCIPAL.householdId,
  memberId: '018f2b6c-7a00-7000-8000-333333333333',
});
const REQUEST_ID = '3fb351fc-ee0f-7f97-bd2f-b5ac03c3590d';
const IDEMPOTENCY_KEY = Buffer.alloc(32, 4).toString('base64url');
const DELETION_IDEMPOTENCY_KEY = Buffer.alloc(32, 14).toString('base64url');
const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_test',
});
const PROVIDER = Object.freeze({
  connect: vi.fn(async () => {
    throw new Error('The proof DB test adapter owns persistence');
  }),
}) satisfies MigrationConnectionProvider;
const APP_PROOFS = new WeakMap<object, string>();
const PROVIDER_ADMIN_TEST_RESOURCES = new Set<
  Readonly<{ app: Readonly<{ close(): Promise<void> }>; temporaryRoot: string }>
>();

const proofDbMocks = vi.hoisted(() => {
  const issue = vi.fn();
  const consume =
    vi.fn<
      (
        record: LocalPilotLoginProofRecord,
        signal?: AbortSignal,
      ) => Promise<
        Readonly<{ householdId: string; memberId: string; memberVersion: number }> | undefined
      >
    >();
  const active = new WeakSet<object>();
  class ExactTestRuntimeDatabase {
    readonly turns: unknown;
    readonly childProfiles: unknown;

    constructor(
      turns: unknown,
      childProfiles: unknown = Object.freeze({
        getConfirmed: vi.fn(async () => undefined),
        getState: vi.fn(async () => Object.freeze({ version: 0 })),
        saveDraft: vi.fn(),
        confirmDraft: vi.fn(),
      }),
    ) {
      this.turns = turns;
      this.childProfiles = childProfiles;
      active.add(this);
      Object.freeze(this);
    }

    async consumeLoginProof(record: LocalPilotLoginProofRecord, signal?: AbortSignal) {
      return await consume(record, signal);
    }

    async requestHouseholdDeletion(
      input: Readonly<{ principal: LocalPilotPrincipal; requestId: string }>,
      signal?: AbortSignal,
    ) {
      const port = this.turns as {
        requestHouseholdDeletion: (
          value: Readonly<{ principal: LocalPilotPrincipal; requestId: string }>,
          operationSignal?: AbortSignal,
        ) => Promise<LocalPilotHouseholdDeletionResult>;
      };
      return await port.requestHouseholdDeletion(input, signal);
    }

    async dispose(): Promise<void> {
      active.delete(this);
    }

    static isRuntimeInstance(value: unknown): boolean {
      return typeof value === 'object' && value !== null && active.has(value);
    }
  }
  return { issue, consume, ExactTestRuntimeDatabase };
});

vi.mock('@parenting-assistant/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    issueLocalPilotLoginProof: proofDbMocks.issue,
    LocalPilotRuntimeDatabaseBundle: proofDbMocks.ExactTestRuntimeDatabase,
  };
});

let proofEntropyByte = 5;
const proofRows = new Map<
  string,
  Readonly<{ record: LocalPilotLoginProofRecord; consumed: boolean }>
>();

beforeEach(() => {
  proofEntropyByte = 5;
  proofRows.clear();
  proofDbMocks.issue
    .mockReset()
    .mockImplementation(
      async (
        _provider: MigrationConnectionProvider,
        _coordinates: typeof COORDINATES,
        record: LocalPilotLoginProofRecord,
      ) => {
        if (proofRows.has(record.jtiFingerprint)) return false;
        proofRows.set(record.jtiFingerprint, { record, consumed: false });
        return true;
      },
    );
  proofDbMocks.consume
    .mockReset()
    .mockImplementation(async (record: LocalPilotLoginProofRecord) => {
      const stored = proofRows.get(record.jtiFingerprint);
      if (
        stored === undefined ||
        stored.consumed ||
        JSON.stringify(stored.record) !== JSON.stringify(record)
      ) {
        return undefined;
      }
      proofRows.set(record.jtiFingerprint, { record: stored.record, consumed: true });
      return {
        householdId: record.householdId,
        memberId: record.memberId,
        memberVersion: record.memberVersion,
      };
    });
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const resource of PROVIDER_ADMIN_TEST_RESOURCES) {
    await resource.app.close().catch(() => undefined);
    if (await isProviderAdminTemporaryRoot(resource.temporaryRoot)) {
      await rm(resource.temporaryRoot, { recursive: true, force: true });
    }
  }
  PROVIDER_ADMIN_TEST_RESOURCES.clear();
});

describe('local pilot authentication and transport boundary', () => {
  it('rejects a structural durable-consumption lookalike at composition time', async () => {
    const repository = new MemoryTurns();
    const runtimeDatabase = testRuntimeDatabase(repository);
    const sessionCodec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(7),
      audience: AUDIENCE,
    });
    const requestId = requestIdDeriver();
    await expect(
      buildLocalPilotApp({
        audience: AUDIENCE,
        proofConsumer: {
          consumptionGuarantee: LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE,
          consume: async () => PRINCIPAL,
        } as never,
        sessionCodec,
        requestIdDeriver: requestId,
        runtimeDatabase,
      }),
    ).rejects.toThrow(TypeError);
    requestId.dispose();
    sessionCodec.dispose();
    await runtimeDatabase.dispose();
  });

  it('exchanges a durably consumed proof for a strict short-session cookie', async () => {
    const harness = await createHarness();
    const response = await login(harness.app);

    expect(response.statusCode).toBe(201);
    const responseBody = response.json<{ csrfToken: string; expiresAt: string }>();
    expect(responseBody).toEqual({
      csrfToken: responseBody.csrfToken,
      expiresAt: '2026-08-28T00:10:00.000Z',
    });
    expect(responseBody.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(response.headers['set-cookie']).toMatch(
      /^__Host-pa_pilot_session=.+; Path=\/; Expires=.+; HttpOnly; Secure; SameSite=Strict$/u,
    );
    expect(response.headers['set-cookie']).not.toContain('Domain=');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(harness.consume).toHaveBeenCalledTimes(1);
    const consumedRecord = harness.consume.mock.calls[0]?.[0] as
      LocalPilotLoginProofRecord | undefined;
    expect(consumedRecord).toMatchObject({
      householdId: PRINCIPAL.householdId,
      memberId: PRINCIPAL.memberId,
      memberVersion: 1,
      purpose: 'local_pilot_login',
      audience: AUDIENCE,
    });
    expect(harness.consume.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
    await harness.app.close();
    expect(DbBackedLocalPilotProofConsumer.isRuntimeInstance(harness.proofConsumer)).toBe(false);
  });

  it('rejects replayed/invalid proof and never accepts principal claims in the body', async () => {
    const harness = await createHarness();
    expect((await login(harness.app)).statusCode).toBe(201);
    const replay = await login(harness.app);
    const forged = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/auth/sessions',
      headers: transportHeaders(true),
      payload: { proof: harness.proof, householdId: PRINCIPAL.householdId },
    });

    expect(replay.statusCode).toBe(401);
    expect(replay.json()).toEqual({ code: 'unauthenticated', message: 'Authentication required' });
    expect(forged.statusCode).toBe(400);
    expect(forged.body).not.toContain(PRINCIPAL.householdId);
    await harness.app.close();
  });

  it('rejects a structural session codec before constructing the application', async () => {
    const repository = new MemoryTurns();
    const realCodec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(7),
      audience: AUDIENCE,
      now: () => new Date('2026-08-28T00:00:00.000Z'),
      entropy: (bytes) => new Uint8Array(bytes).fill(bytes),
    });
    const proof = await registeredProofConsumer(PRINCIPAL, repository);
    const requestId = requestIdDeriver();
    await expect(
      buildLocalPilotApp({
        audience: AUDIENCE,
        proofConsumer: proof.consumer,
        sessionCodec: {
          issue: realCodec.issue.bind(realCodec),
          authenticate: realCodec.authenticate.bind(realCodec),
          matchesCsrf: realCodec.matchesCsrf.bind(realCodec),
          dispose: () => realCodec.dispose(),
        } as never,
        requestIdDeriver: requestId,
        runtimeDatabase: proof.runtimeDatabase,
      }),
    ).rejects.toThrow(TypeError);
    proof.consumer.dispose();
    requestId.dispose();
    realCodec.dispose();
    await proof.runtimeDatabase.dispose();
  });

  it('requires exact Host, POST Origin and Fetch Metadata while allowing omitted Origin on GET', async () => {
    const harness = await createHarness();
    const cases = [
      { host: '127.0.0.1:3443.attacker.invalid' },
      { origin: 'https://attacker.invalid' },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'none' },
      { 'sec-fetch-mode': 'navigate' },
      { 'sec-fetch-dest': 'document' },
    ];
    for (const change of cases) {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/auth/sessions',
        headers: { ...transportHeaders(true), ...change },
        payload: { proof: harness.proof },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ code: 'forbidden', message: 'Request forbidden' });
    }

    const auth = await login(harness.app);
    const cookie = sessionCookie(auth.headers['set-cookie']);
    const get = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-turns/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie },
    });
    expect(get.statusCode).toBe(404);
    await harness.app.close();
  });

  it('does not expose implicit HEAD, OPTIONS, listener or health routes', async () => {
    const harness = await createHarness();
    for (const method of ['HEAD', 'OPTIONS'] as const) {
      const response = await harness.app.inject({
        method,
        url: `/pilot/v1/private-turns/${REQUEST_ID}`,
        headers: transportHeaders(false),
      });
      expect(response.statusCode).toBe(404);
    }
    const health = await harness.app.inject({
      method: 'GET',
      url: '/health/ready',
      headers: transportHeaders(false),
    });
    expect(health.statusCode).toBe(404);
    await harness.app.close();
  });
});

describe('local pilot private turns', () => {
  it('derives principal and request ID server-side, then returns 201/200 for exact replay', async () => {
    const harness = await createHarness();
    const auth = await login(harness.app);
    const credentials = credentialsFrom(auth);

    const created = await postTurn(harness.app, credentials, '今天一起搭了积木。');
    const replayed = await postTurn(harness.app, credentials, '今天一起搭了积木。');

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({
      requestId: REQUEST_ID,
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual({
      requestId: REQUEST_ID,
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: true,
    });
    expect(harness.storeCalls[0]?.principal).toEqual(PRINCIPAL);
    expect(harness.storeCalls[0]?.requestId).toBe(REQUEST_ID);
    expect(harness.storeCalls[0]?.requestId).not.toBe(IDEMPOTENCY_KEY);
    expect(harness.storeCalls[0]).not.toHaveProperty('idempotencyKey');
    expect(harness.storeCalls[0]).not.toHaveProperty('reply');
    expect(harness.storeSignals[0]).toBeInstanceOf(AbortSignal);
    await harness.app.close();
  });

  it('derives unlinkable request coordinates for spouses using the same client key', async () => {
    const husband = await createHarness(PRINCIPAL);
    const wife = await createHarness(SPOUSE);
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));

    const husbandResponse = await postTurn(husband.app, husbandCredentials, '相同正文');
    const wifeResponse = await postTurn(wife.app, wifeCredentials, '相同正文');
    const husbandRequestId = husbandResponse.json<{ requestId: string }>().requestId;
    const wifeRequestId = wifeResponse.json<{ requestId: string }>().requestId;

    expect(husbandResponse.statusCode).toBe(201);
    expect(wifeResponse.statusCode).toBe(201);
    expect(husbandRequestId).not.toBe(wifeRequestId);
    expect(husband.storeCalls[0]?.principal).toEqual(PRINCIPAL);
    expect(wife.storeCalls[0]?.principal).toEqual(SPOUSE);
    await husband.app.close();
    await wife.app.close();
  });

  it('maps a reused key with different text to one redacted conflict', async () => {
    const harness = await createHarness();
    const credentials = credentialsFrom(await login(harness.app));
    expect((await postTurn(harness.app, credentials, '第一条文字')).statusCode).toBe(201);

    const conflict = await postTurn(harness.app, credentials, '不同的第二条文字');
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({ code: 'conflict', message: 'Request conflicts' });
    expect(conflict.body).not.toContain('第一条文字');
    expect(conflict.body).not.toContain('第二条文字');
    await harness.app.close();
  });

  it('requires a canonical 32-byte idempotency key, one CSRF header and a live session', async () => {
    const harness = await createHarness();
    const auth = await login(harness.app);
    const credentials = credentialsFrom(auth);
    const missingKey = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-turns',
      headers: {
        ...transportHeaders(true),
        cookie: credentials.cookie,
        'x-csrf-token': credentials.csrfToken,
      },
      payload: { text: '文字' },
    });
    const malformedKey = await postTurn(harness.app, credentials, '文字', 'not-canonical');
    const wrongCsrf = await postTurn(
      harness.app,
      { ...credentials, csrfToken: 'A'.repeat(43) },
      '文字',
    );
    const noCookie = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-turns',
      headers: {
        ...transportHeaders(true),
        'idempotency-key': IDEMPOTENCY_KEY,
        'x-csrf-token': credentials.csrfToken,
      },
      payload: { text: '文字' },
    });

    expect(missingKey.statusCode).toBe(400);
    expect(malformedKey.statusCode).toBe(400);
    expect(wrongCsrf.statusCode).toBe(403);
    expect(noCookie.statusCode).toBe(401);
    expect(harness.storeCalls).toHaveLength(0);
    await harness.app.close();
  });

  it('pulls only one exact turn and returns the same 404 for malformed or absent IDs', async () => {
    const harness = await createHarness();
    const auth = await login(harness.app);
    const credentials = credentialsFrom(auth);
    await postTurn(harness.app, credentials, '一条私有文字');

    const found = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-turns/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    const absent = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/private-turns/018f2b6c-7a00-7000-8000-999999999999',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    const malformed = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/private-turns/not-a-request-id',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(found.statusCode).toBe(200);
    expect(found.json()).toEqual({
      requestId: REQUEST_ID,
      request: '一条私有文字',
      reply: '这条文字已仅保存在本地。当前试点未接入生成模型，暂不提供普通内容回答。',
      createdAt: '2026-08-28T00:00:01.000Z',
    });
    for (const response of [absent, malformed]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ code: 'not_found', message: 'Resource not found' });
    }
    expect(found.json()).not.toHaveProperty('householdId');
    expect(found.json()).not.toHaveProperty('memberId');
    expect(found.json()).not.toHaveProperty('turnId');
    expect(harness.findSignals[0]).toBeInstanceOf(AbortSignal);
    await harness.app.close();
  });

  it('does not enumerate a revoked member or deleting household on exact pull', async () => {
    const harness = await createHarness();
    const credentials = credentialsFrom(await login(harness.app));
    harness.repository.findFailure = new LocalPilotTurnAuthorityError();

    const response = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-turns/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'not_found', message: 'Resource not found' });
    expect(response.body).not.toContain(PRINCIPAL.householdId);
    expect(response.body).not.toContain(PRINCIPAL.memberId);
    await harness.app.close();
  });
});

describe('local real-text Alpha private turns', () => {
  it('admits an exact external document navigation without widening subresources or APIs', async () => {
    const repository = new MemoryTurns();
    const proof = await registeredProofConsumer(PRINCIPAL, repository);
    const sessionCodec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(7),
      audience: AUDIENCE,
      now: () => new Date('2026-08-28T00:00:00.000Z'),
      entropy: (bytes) => new Uint8Array(bytes).fill(16),
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns: repository,
      childProfiles: proof.runtimeDatabase.childProfiles,
      generationProvider: approvedAlphaProvider().provider,
    });
    const tlsApp = Fastify({ logger: false, exposeHeadRoutes: false });
    vi.spyOn(httpsHostBoundary, 'claimExactLocalPilotHttpsHost').mockReturnValueOnce(tlsApp);
    vi.spyOn(httpsHostBoundary, 'isExactLocalPilotTlsSocket').mockReturnValue(true);
    const app = await buildLocalPilotRealTextAlphaHttpsApp(
      {} as httpsHostBoundary.LocalPilotHttpsHost,
      {
        audience: AUDIENCE,
        proofConsumer: proof.consumer,
        sessionCodec,
        requestIdDeriver: requestIdDeriver(),
        runtimeDatabase: proof.runtimeDatabase,
      },
      conversation,
    );

    const document = await app.inject({
      method: 'GET',
      url: '/',
      headers: {
        host: HOST,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      },
    });
    const script = await app.inject({
      method: 'GET',
      url: '/app.js',
      headers: {
        host: HOST,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-dest': 'script',
      },
    });
    const api = await app.inject({
      method: 'GET',
      url: '/pilot/v1/auth/login-options',
      headers: {
        host: HOST,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty',
      },
    });

    expect(document.statusCode).toBe(200);
    expect(document.headers['content-type']).toBe('text/html; charset=utf-8');
    for (const response of [script, api]) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ code: 'forbidden', message: 'Request forbidden' });
    }
    await app.close();
  });

  it('does not expose the browser shell from the unlistened Alpha kernel', async () => {
    const harness = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);
    const response = await harness.app.inject({
      method: 'GET',
      url: '/',
      headers: {
        host: HOST,
        'sec-fetch-site': 'none',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      },
    });

    expect(response.statusCode).toBe(403);
    await harness.app.close();
  });

  it('advertises proof-only login and omits quick login from the unlistened Alpha kernel', async () => {
    const harness = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);

    const options = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/auth/login-options',
      headers: transportHeaders(false),
    });
    const quickLogin = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/auth/local-identity-sessions',
      headers: transportHeaders(true),
      payload: { identity: 'husband' },
    });

    expect(options.statusCode).toBe(200);
    expect(options.json()).toEqual({ quickLogin: false, proofLogin: true });
    expect(quickLogin.statusCode).toBe(404);
    expect(quickLogin.json()).toEqual({ code: 'not_found', message: 'Resource not found' });
    expect(harness.consume).not.toHaveBeenCalled();
    await harness.app.close();
  });

  it('recovers a browser session with fresh credentials without extending its expiry', async () => {
    const harness = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);
    const auth = await login(harness.app);
    const original = credentialsFrom(auth);
    const originalExpiresAt = auth.json<{ expiresAt: string }>().expiresAt;

    const recovered = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/auth/session',
      headers: { ...transportHeaders(false), cookie: original.cookie },
    });
    const recoveredBody = recovered.json<{ csrfToken: string; expiresAt: string }>();
    const recoveredCredentials = credentialsFrom(recovered);

    expect(recovered.statusCode).toBe(200);
    expect(recoveredBody.expiresAt).toBe(originalExpiresAt);
    expect(recoveredBody.csrfToken).not.toBe(original.csrfToken);
    expect(recoveredCredentials.cookie).not.toBe(original.cookie);
    expect(harness.consume).toHaveBeenCalledTimes(1);

    const oldCsrf = await postTurn(
      harness.app,
      { cookie: recoveredCredentials.cookie, csrfToken: original.csrfToken },
      '旧 CSRF 不得匹配轮换后的 cookie',
    );
    expect(oldCsrf.statusCode).toBe(403);
    expect(
      (await postTurn(harness.app, recoveredCredentials, '刷新后继续真实文字会话')).statusCode,
    ).toBe(201);

    const anonymous = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/auth/session',
      headers: transportHeaders(false),
    });
    expect(anonymous.statusCode).toBe(401);
    await harness.app.close();
  });

  it('clears the Alpha browser cookie only for an authenticated CSRF-protected request', async () => {
    const harness = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);
    const credentials = credentialsFrom(await login(harness.app));

    const missingCsrf = await harness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/auth/session',
      headers: { ...transportHeaders(true), cookie: credentials.cookie },
    });
    const missingOrigin = await harness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/auth/session',
      headers: {
        ...transportHeaders(false),
        cookie: credentials.cookie,
        'x-csrf-token': credentials.csrfToken,
      },
    });
    const cleared = await harness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/auth/session',
      headers: {
        ...transportHeaders(true),
        cookie: credentials.cookie,
        'x-csrf-token': credentials.csrfToken,
      },
    });

    expect(missingCsrf.statusCode).toBe(403);
    expect(missingCsrf.headers['set-cookie']).toBeUndefined();
    expect(missingOrigin.statusCode).toBe(403);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ status: 'cookie_cleared' });
    expect(cleared.headers['set-cookie']).toBe(
      '__Host-pa_pilot_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Strict',
    );
    expect(Object.keys(cleared.json<Record<string, unknown>>())).toEqual(['status']);

    const nonAlpha = await createHarness();
    const absent = await nonAlpha.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/auth/session',
      headers: transportHeaders(true),
    });
    expect(absent.statusCode).toBe(404);
    await nonAlpha.app.close();
    await harness.app.close();
  });

  it('routes authenticated arbitrary text through the bound provider handler and returns the reply', async () => {
    const repository = new MemoryTurns();
    const provider = approvedAlphaProvider();
    const harness = await createAlphaHarness(repository, provider.provider);
    const credentials = credentialsFrom(await login(harness.app));

    const created = await postTurn(harness.app, credentials, '孩子最近不愿意收玩具，怎么沟通？');
    const replayed = await postTurn(harness.app, credentials, '孩子最近不愿意收玩具，怎么沟通？');

    expect(created.statusCode).toBe(201);
    const createdBody = created.json<{
      requestId: string;
      reply: string;
      replySource: string;
      createdAt: string;
      replayed: boolean;
    }>();
    expect(createdBody).toEqual({
      requestId: REQUEST_ID,
      reply: createdBody.reply,
      replySource: 'provider',
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    expect(createdBody.reply).toContain('先共情，再给一个很小的收纳选择');
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual({
      ...createdBody,
      replySource: 'stored_replay',
      replayed: true,
    });
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]).toMatchObject({
      classification: 'family_sensitive',
      userInput: '孩子最近不愿意收玩具，怎么沟通？',
    });

    const pulled = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-turns/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(pulled.statusCode).toBe(200);
    const pulledBody = pulled.json<{ requestId: string; request: string; reply: string }>();
    expect(pulledBody).toMatchObject({
      requestId: REQUEST_ID,
      request: '孩子最近不愿意收玩具，怎么沟通？',
    });
    expect(pulledBody.reply).toContain('先共情，再给一个很小的收纳选择');
    await harness.app.close();
  });

  it('fails closed when the bound Alpha handler returns an unreviewed reply source', async () => {
    const harness = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);
    const credentials = credentialsFrom(await login(harness.app));
    const store = vi
      .spyOn(LocalRealTextAlphaConversation.prototype, 'store')
      .mockResolvedValueOnce({
        turnId: REQUEST_ID,
        requestId: REQUEST_ID,
        householdId: PRINCIPAL.householdId,
        memberId: PRINCIPAL.memberId,
        visibility: 'member_private',
        request: '真实文字',
        reply: '不得直接暴露',
        createdAt: '2026-08-28T00:00:01.000Z',
        replayed: false,
        replySource: 'unreviewed_source',
      } as never);

    const response = await postTurn(harness.app, credentials, '真实文字');

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: 'pilot_unavailable',
      message: 'Pilot is unavailable',
    });
    expect(response.body).not.toContain('unreviewed_source');
    expect(response.body).not.toContain('不得直接暴露');
    store.mockRestore();
    await harness.app.close();
  });

  it.each([
    ['authentication_failed', 'provider_authentication_failed'],
    ['rate_limited', 'provider_rate_limited'],
    ['timeout', 'provider_timeout'],
    ['configuration_invalid', 'provider_configuration_invalid'],
    ['upstream_rejected', 'provider_request_rejected'],
    ['invalid_output', 'provider_response_invalid'],
    ['upstream_unavailable', 'provider_upstream_error'],
    ['intent_mismatch', 'intent_mismatch'],
    ['post_safety_rejected', 'post_safety_rejected'],
  ] as const)(
    'maps the content-free fallback reason %s to public code %s',
    async (internalCode, publicCode) => {
      const harness = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);
      const credentials = credentialsFrom(await login(harness.app));
      const privateDetail = `private-${internalCode}-upstream-body`;
      const store = vi
        .spyOn(LocalRealTextAlphaConversation.prototype, 'store')
        .mockResolvedValueOnce({
          turnId: REQUEST_ID,
          requestId: REQUEST_ID,
          householdId: PRINCIPAL.householdId,
          memberId: PRINCIPAL.memberId,
          visibility: 'member_private',
          request: '真实文字',
          reply: '当前智能回答暂时不可用，已停止本次生成；请稍后重试。',
          createdAt: '2026-08-28T00:00:01.000Z',
          replayed: false,
          replySource: 'provider_fallback',
          providerFallbackFailureCode: internalCode,
          providerFailureDetail: privateDetail,
        } as never);

      const response = await postTurn(harness.app, credentials, '真实文字');

      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({
        replySource: 'provider_fallback',
        providerFailureCode: publicCode,
        replayed: false,
      });
      expect(response.body).not.toContain(privateDetail);
      store.mockRestore();
      await harness.app.close();
    },
  );

  it('rejects an Alpha conversation bound to a different database turn repository', async () => {
    const runtimeTurns = new MemoryTurns();
    const otherTurns = new MemoryTurns();
    const proof = await registeredProofConsumer(PRINCIPAL, runtimeTurns);
    const sessionCodec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(7),
      audience: AUDIENCE,
    });
    const requestId = requestIdDeriver();
    const conversation = new LocalRealTextAlphaConversation({
      turns: otherTurns,
      childProfiles: proof.runtimeDatabase.childProfiles,
      generationProvider: approvedAlphaProvider().provider,
    });

    await expect(
      buildLocalPilotRealTextAlphaApp(
        {
          audience: AUDIENCE,
          proofConsumer: proof.consumer,
          sessionCodec,
          requestIdDeriver: requestId,
          runtimeDatabase: proof.runtimeDatabase,
        },
        conversation,
      ),
    ).rejects.toMatchObject({ code: 'LOCAL_PILOT_REAL_TEXT_ALPHA_APP_COMPOSITION_FAILED' });

    proof.consumer.dispose();
    requestId.dispose();
    sessionCodec.dispose();
    await proof.runtimeDatabase.dispose();
  });
});

describe('local Alpha generation provider administration', () => {
  it('requires an authenticated active Alpha member for the provider catalog', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/generation-providers',
      headers: transportHeaders(false),
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      code: 'unauthenticated',
      message: 'Authentication required',
    });
  });

  it('returns the five-entry redacted catalog and derives management authority server-side', async () => {
    const husband = await createProviderAdminHarness(alphaPrincipal('husband'));
    const wife = await createProviderAdminHarness(alphaPrincipal('wife'));
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));

    const husbandState = await husband.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/generation-providers',
      headers: { ...transportHeaders(false), cookie: husbandCredentials.cookie },
    });
    const wifeState = await wife.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/generation-providers',
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });

    expect(husbandState.statusCode).toBe(200);
    expect(wifeState.statusCode).toBe(200);
    const husbandBody = husbandState.json<{
      selectedProvider: string | null;
      canManage: boolean;
      persistence: string;
      providers: Array<Record<string, unknown> & { id: string }>;
    }>();
    expect(husbandBody).toMatchObject({
      selectedProvider: null,
      canManage: true,
      persistence: 'local_private_file',
    });
    expect(husbandBody.providers.map(({ id }) => id)).toEqual([
      'openai',
      'minimax',
      'qwen',
      'glm',
      'kimi',
    ]);
    for (const provider of husbandBody.providers) {
      expect(Object.keys(provider).sort()).toEqual([
        'configured',
        'defaultModel',
        'id',
        'label',
        'model',
        'modelEditable',
        'retention',
        'selected',
        'workspaceId',
        'workspaceRequired',
      ]);
      expect(provider).not.toHaveProperty('apiKey');
    }
    expect(wifeState.json()).toEqual({ ...husbandBody, canManage: false });
  });

  it('keeps provider mutation routes husband-only', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const configuration = validProviderConfiguration('minimax');

    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/minimax',
      headers,
      payload: configuration,
    });
    const selected = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/generation-provider-selection',
      headers,
      payload: { providerId: 'minimax' },
    });
    const tested = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/generation-providers/minimax/test',
      headers,
      payload: {},
    });

    for (const response of [configured, selected, tested]) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ code: 'forbidden', message: 'Request forbidden' });
    }
    expect(harness.providerAdmin.publicState(false).providers).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'minimax', configured: false })]),
    );
  });

  it('requires both exact Origin and matching CSRF on every provider mutation route', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const withOriginOnly = {
      ...transportHeaders(true),
      cookie: credentials.cookie,
    };
    const withCsrfOnly = {
      ...transportHeaders(false),
      cookie: credentials.cookie,
      'x-csrf-token': credentials.csrfToken,
    };
    const attempts = [
      await harness.app.inject({
        method: 'PUT',
        url: '/pilot/v1/admin/generation-providers/minimax',
        headers: withOriginOnly,
        payload: validProviderConfiguration('minimax'),
      }),
      await harness.app.inject({
        method: 'PUT',
        url: '/pilot/v1/admin/generation-providers/minimax',
        headers: withCsrfOnly,
        payload: validProviderConfiguration('minimax'),
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/generation-provider-selection',
        headers: withOriginOnly,
        payload: { providerId: 'minimax' },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/generation-provider-selection',
        headers: withCsrfOnly,
        payload: { providerId: 'minimax' },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/generation-providers/minimax/test',
        headers: withOriginOnly,
        payload: {},
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/generation-providers/minimax/test',
        headers: withCsrfOnly,
        payload: {},
      }),
    ];

    for (const response of attempts) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ code: 'forbidden', message: 'Request forbidden' });
    }
    expect(harness.providerAdmin.publicState(true).selectedProvider).toBeNull();
  });

  it('rejects unknown providers, additional configuration fields and unconfigured selection', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);

    const unknown = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/other',
      headers,
      payload: validProviderConfiguration('minimax'),
    });
    const additional = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/minimax',
      headers,
      payload: { ...validProviderConfiguration('minimax'), endpoint: 'https://example.invalid' },
    });
    const unapproved = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/minimax',
      headers,
      payload: { ...validProviderConfiguration('minimax'), approvedForFamilyData: false },
    });
    const unconfigured = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/generation-provider-selection',
      headers,
      payload: { providerId: 'glm' },
    });

    for (const response of [unknown, additional, unapproved, unconfigured]) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        code: 'invalid_request',
        message: 'Request rejected',
      });
    }
  });

  it('configures, selects and tests one provider without ever echoing its API key', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const apiKey = 'synthetic-provider-route-token';
    const testProvider = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'test')
      .mockResolvedValue(undefined);

    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers,
      payload: {
        ...validProviderConfiguration('qwen'),
        apiKey,
        workspaceId: 'workspace-alpha-1',
      },
    });
    expect(configured.statusCode).toBe(200);
    expect(configured.body).not.toContain(apiKey);
    const configuredBody = configured.json<ProviderAdminResponseBody>();
    expect(configuredBody).toMatchObject({
      selectedProvider: null,
      canManage: true,
    });
    expect(configuredBody.providers.find(({ id }) => id === 'qwen')).toMatchObject({
      id: 'qwen',
      configured: true,
      selected: false,
      model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
      retention: 'none',
      workspaceId: 'workspace-alpha-1',
    });

    const selected = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/generation-provider-selection',
      headers,
      payload: { providerId: 'qwen' },
    });
    expect(selected.statusCode).toBe(200);
    expect(selected.body).not.toContain(apiKey);
    const selectedBody = selected.json<ProviderAdminResponseBody>();
    expect(selectedBody).toMatchObject({
      selectedProvider: 'qwen',
    });
    expect(selectedBody.providers.find(({ id }) => id === 'qwen')).toMatchObject({
      id: 'qwen',
      configured: true,
      selected: true,
    });

    const tested = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/generation-providers/qwen/test',
      headers,
      payload: {},
    });
    expect(tested.statusCode).toBe(200);
    expect(tested.json()).toEqual({ status: 'ok' });
    expect(tested.body).not.toContain(apiKey);
    expect(testProvider).toHaveBeenCalledOnce();
    expect(testProvider.mock.calls[0]?.[0]).toBe('qwen');
    expect(testProvider.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);

    const readBack = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/generation-providers',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(readBack.statusCode).toBe(200);
    expect(readBack.body).not.toContain(apiKey);
    expect(readBack.body).not.toContain('apiKey');
  });

  it.each([
    {
      label: 'authentication failure',
      providerCode: 'PROVIDER_AUTHENTICATION_FAILED',
      retryable: false,
      statusCode: 400,
      code: 'provider_authentication_failed',
      message: 'Provider authentication failed',
    },
    {
      label: 'rate limit',
      providerCode: 'PROVIDER_RATE_LIMITED',
      retryable: true,
      statusCode: 429,
      code: 'provider_rate_limited',
      message: 'Provider rate limit exceeded',
    },
    {
      label: 'timeout',
      providerCode: 'PROVIDER_TIMEOUT',
      retryable: true,
      statusCode: 504,
      code: 'provider_timeout',
      message: 'Provider connection test timed out',
    },
    {
      label: 'invalid configuration',
      providerCode: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
      statusCode: 400,
      code: 'provider_configuration_invalid',
      message: 'Provider configuration is invalid',
    },
    {
      label: 'invalid response',
      providerCode: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
      statusCode: 502,
      code: 'provider_response_invalid',
      message: 'Provider returned an invalid response',
    },
    {
      label: 'generic upstream failure',
      providerCode: 'PROVIDER_UPSTREAM_UNAVAILABLE',
      retryable: true,
      statusCode: 502,
      code: 'provider_upstream_error',
      message: 'Provider connection test failed',
    },
  ] as const satisfies ReadonlyArray<{
    label: string;
    providerCode: ProviderOperationErrorCode;
    retryable: boolean;
    statusCode: number;
    code: string;
    message: string;
  }>)(
    'maps $label to a stable redacted connection-test error',
    async ({ providerCode, retryable, statusCode, code, message }) => {
      const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
      const credentials = credentialsFrom(await login(harness.app));
      const headers = providerMutationHeaders(credentials);
      const configuration = validProviderConfiguration('minimax');
      const configured = await harness.app.inject({
        method: 'PUT',
        url: '/pilot/v1/admin/generation-providers/minimax',
        headers,
        payload: configuration,
      });
      expect(configured.statusCode).toBe(200);
      const upstreamPrivateDetail = `${configuration.apiKey}: synthetic upstream body`;
      vi.spyOn(LocalAlphaProviderAdmin.prototype, 'test').mockRejectedValueOnce(
        new ProviderOperationError(providerCode, upstreamPrivateDetail, retryable),
      );

      const response = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/generation-providers/minimax/test',
        headers,
        payload: {},
      });

      expect(response.statusCode).toBe(statusCode);
      expect(response.json()).toEqual({ code, message });
      expect(response.body).not.toContain(configuration.apiKey);
      expect(response.body).not.toContain(upstreamPrivateDetail);
    },
  );

  it('blocks private-turn generation until an administrator selects a configured provider', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));

    const response = await postTurn(harness.app, credentials, '还没有选择模型供应商。');

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: 'generation_provider_not_selected',
      message: 'Generation provider is not selected',
    });
    expect(harness.repository.storeCalls).toHaveLength(0);
  });
});

describe('local Alpha child profile', () => {
  const profile = Object.freeze({
    nickname: '小树',
    birthDate: '2025-11-03',
    interests: Object.freeze(['积木', '绘本']),
    routineNotes: '午睡通常在 13:00 左右。',
  });

  it('persists a shared draft, lets only the wife confirm it, and returns no actor IDs', async () => {
    const profiles = new MemoryChildProfiles();
    const husband = await createChildProfileHarness(alphaPrincipal('husband'), profiles);
    const wife = await createChildProfileHarness(alphaPrincipal('wife'), profiles);
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));

    const empty = await husband.app.inject({
      method: 'GET',
      url: '/pilot/v1/child-profile',
      headers: { ...transportHeaders(false), cookie: husbandCredentials.cookie },
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({
      version: 0,
      canEdit: true,
      canConfirm: false,
      draft: null,
      confirmed: null,
    });

    const saved = await husband.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 0, profile },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      version: 1,
      canEdit: true,
      canConfirm: false,
      draft: { version: 1, status: 'draft', profile, confirmedAt: null },
      confirmed: null,
    });

    const husbandConfirm = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/confirm',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(husbandConfirm.statusCode).toBe(403);

    const wifeView = await wife.app.inject({
      method: 'GET',
      url: '/pilot/v1/child-profile',
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(wifeView.statusCode).toBe(200);
    expect(wifeView.json()).toMatchObject({ version: 1, canConfirm: true, draft: { profile } });

    const confirmed = await wife.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/confirm',
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toMatchObject({
      version: 1,
      canConfirm: true,
      draft: null,
      confirmed: { version: 1, status: 'confirmed', profile },
    });
    expect(confirmed.body).not.toContain(alphaPrincipal('husband').memberId);
    expect(confirmed.body).not.toContain(alphaPrincipal('wife').memberId);
    expect(husband.providerCalls).toHaveLength(0);
    expect(wife.providerCalls).toHaveLength(0);

    await husband.app.close();
    await wife.app.close();
  });

  it('requires session, CSRF, strict input, and the current optimistic version', async () => {
    const profiles = new MemoryChildProfiles();
    const harness = await createChildProfileHarness(alphaPrincipal('wife'), profiles);
    const credentials = credentialsFrom(await login(harness.app));

    const noSession = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/child-profile',
      headers: transportHeaders(false),
    });
    const noCsrf = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: { ...transportHeaders(true), cookie: credentials.cookie },
      payload: { expectedVersion: 0, profile },
    });
    const extraField = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 0, profile: { ...profile, medicalNotes: '不应接收' } },
    });
    const saved = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 0, profile },
    });
    const stale = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 0, profile: { ...profile, nickname: '旧页面内容' } },
    });

    expect(noSession.statusCode).toBe(401);
    expect(noCsrf.statusCode).toBe(403);
    expect(extraField.statusCode).toBe(400);
    expect(saved.statusCode).toBe(200);
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({
      code: 'child_profile_version_conflict',
      message: 'Child profile changed; reload before saving',
    });
    expect(profiles.state.confirmed).toBeUndefined();
    expect(profiles.state.draft?.profile.nickname).toBe('小树');
    await harness.app.close();
  });
});

describe('local pilot household deletion stop-use', () => {
  it('commits one husband-only receipt before 201 and blocks both old-session reads and writes', async () => {
    const harness = await createHarness();
    const credentials = credentialsFrom(await login(harness.app));
    const created = await postTurn(harness.app, credentials, '删除前的合成文字');
    expect(created.statusCode).toBe(201);

    const stopped = await requestDeletion(harness.app, credentials);
    const receipt = stopped.json<{
      requestId: string;
      status: string;
      stopUseEpoch: number;
      stoppedAt: string;
      replayed: boolean;
    }>();
    expect(stopped.statusCode).toBe(201);
    expect(receipt).toEqual({
      requestId: receipt.requestId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt: '2026-08-28T00:00:02.000Z',
      replayed: false,
    });
    expect(receipt.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(stopped.json()).not.toHaveProperty('householdId');
    expect(stopped.json()).not.toHaveProperty('requestedByMemberId');
    expect(stopped.headers['set-cookie']).toContain('Max-Age=0');
    expect(harness.deletionSignals[0]).toBeInstanceOf(AbortSignal);

    const blockedWrite = await postTurn(
      harness.app,
      credentials,
      '删除线性化点之后不得写入',
      Buffer.alloc(32, 15).toString('base64url'),
    );
    const blockedRead = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-turns/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(blockedWrite.statusCode).toBe(401);
    expect(blockedRead.statusCode).toBe(404);
    await harness.app.close();
  });

  it('returns the durable receipt on exact replay and rejects conflicting coordinates', async () => {
    const harness = await createHarness();
    const credentials = credentialsFrom(await login(harness.app));
    const first = await requestDeletion(harness.app, credentials);
    const replay = await requestDeletion(harness.app, credentials);
    const conflict = await requestDeletion(
      harness.app,
      credentials,
      Buffer.alloc(32, 16).toString('base64url'),
    );

    expect(first.statusCode).toBe(201);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ ...first.json(), replayed: true });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({ code: 'conflict', message: 'Request conflicts' });
    await harness.app.close();
  });

  it('keeps the wife response at fixed 403 after the shared household is stopped', async () => {
    const repository = new MemoryTurns();
    const husband = await createHarness(PRINCIPAL, repository);
    const wife = await createHarness(SPOUSE, repository);
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));

    expect((await requestDeletion(husband.app, husbandCredentials)).statusCode).toBe(201);
    const forbidden = await requestDeletion(wife.app, wifeCredentials);
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toEqual({ code: 'forbidden', message: 'Request forbidden' });
    expect(repository.deletionCalls).toHaveLength(2);

    await husband.app.close();
    await wife.app.close();
  });

  it('rejects the wife through database authority and malformed admission before stop-use', async () => {
    const wife = await createHarness(SPOUSE);
    const wifeCredentials = credentialsFrom(await login(wife.app));
    const forbidden = await requestDeletion(wife.app, wifeCredentials);
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toEqual({ code: 'forbidden', message: 'Request forbidden' });
    expect(wife.deletionCalls).toHaveLength(1);

    const husband = await createHarness();
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wrongConfirmation = await requestDeletion(
      husband.app,
      husbandCredentials,
      DELETION_IDEMPOTENCY_KEY,
      'WRONG',
    );
    const extra = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/household/deletion-requests',
      headers: deletionHeaders(husbandCredentials, DELETION_IDEMPOTENCY_KEY),
      payload: { confirmation: 'DELETE_HOUSEHOLD', reason: 'must never be accepted' },
    });
    const wrongCsrf = await requestDeletion(husband.app, {
      ...husbandCredentials,
      csrfToken: 'A'.repeat(43),
    });

    expect(wrongConfirmation.statusCode).toBe(400);
    expect(extra.statusCode).toBe(400);
    expect(wrongCsrf.statusCode).toBe(403);
    expect(husband.deletionCalls).toHaveLength(0);
    await wife.app.close();
    await husband.app.close();
  });
});

describe('pilot API structural boundary', () => {
  it('has only the narrow local dependencies and no runnable or external-capability source', async () => {
    const appPath = fileURLToPath(new URL('./app.ts', import.meta.url));
    const codecPath = fileURLToPath(new URL('./session-codec.ts', import.meta.url));
    const replyPolicyPath = fileURLToPath(new URL('./local-reply-policy.ts', import.meta.url));
    const loginProofPath = fileURLToPath(new URL('./login-proof.ts', import.meta.url));
    const operationPath = fileURLToPath(new URL('./operation-signal.ts', import.meta.url));
    const requestIdPath = fileURLToPath(new URL('./request-id-deriver.ts', import.meta.url));
    const exactCompositionPath = fileURLToPath(new URL('./exact-composition.ts', import.meta.url));
    const packagePath = fileURLToPath(new URL('../package.json', import.meta.url));
    const forbiddenIndexPath = fileURLToPath(new URL('./index.ts', import.meta.url));
    const [
      appSource,
      codecSource,
      replyPolicySource,
      loginProofSource,
      operationSource,
      requestIdSource,
      exactCompositionSource,
      manifestSource,
    ] = await Promise.all([
      readFile(appPath, 'utf8'),
      readFile(codecPath, 'utf8'),
      readFile(replyPolicyPath, 'utf8'),
      readFile(loginProofPath, 'utf8'),
      readFile(operationPath, 'utf8'),
      readFile(requestIdPath, 'utf8'),
      readFile(exactCompositionPath, 'utf8'),
      readFile(packagePath, 'utf8'),
    ]);
    const manifest = JSON.parse(manifestSource) as { dependencies: Record<string, string> };

    expect(Object.keys(manifest.dependencies).sort()).toEqual([
      '@fastify/helmet',
      '@fastify/rate-limit',
      '@parenting-assistant/config',
      '@parenting-assistant/db',
      '@parenting-assistant/local-alpha-core',
      '@parenting-assistant/providers',
      '@parenting-assistant/safety',
      'fastify',
      'pg',
      'zod',
    ]);
    expect(
      `${appSource}\n${codecSource}\n${replyPolicySource}\n${loginProofSource}\n${operationSource}\n${requestIdSource}`,
    ).not.toMatch(
      /@parenting-assistant\/(agent|channels|config|queue|testkit)|node:(http|https|net|tls)|\bfetch\s*\(|\.listen\s*\(|process\.env|loadLocalRealTextPilotSecretFiles|outbox|worker|redis|bullmq/iu,
    );
    expect(appSource).not.toContain('evaluateSafety');
    expect(replyPolicySource).toContain('evaluateSafety');
    expect(appSource).toContain('DbBackedLocalPilotProofConsumer.isRuntimeInstance');
    expect(loginProofSource).toContain(LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE);
    expect(appSource).not.toContain('replyGenerator');
    expect(appSource).not.toContain('responder');
    expect(exactCompositionSource).toContain('isLocalRealTextPilotSecretFiles');
    expect(exactCompositionSource).toContain('createLocalPilotRuntimeDatabaseBundle');
    expect(appSource).toContain('isBoundToRuntimeDatabase');
    expect(exactCompositionSource).not.toMatch(
      /@parenting-assistant\/(?:agent|channels|providers|queue|testkit)|node:(?:fs|http|https|net|tls)|\bfetch\s*\(|\.listen\s*\(|process\.env|loadLocalRealTextPilotSecretFiles|outbox|worker|redis|bullmq/iu,
    );
    expect(exactCompositionSource).not.toContain('.tlsCertificate');
    expect(exactCompositionSource).not.toContain('.tlsPrivateKey');
    await expect(readFile(forbiddenIndexPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

type Harness = Awaited<ReturnType<typeof createHarness>>;

type ProviderAdminResponseBody = Readonly<{
  selectedProvider: string | null;
  canManage: boolean;
  providers: ReadonlyArray<
    Readonly<{ id: string; configured: boolean; selected: boolean; model: string }>
  >;
}>;

async function createHarness(
  principal: LocalPilotPrincipal = PRINCIPAL,
  repository = new MemoryTurns(),
) {
  const proof = await registeredProofConsumer(principal, repository);
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(bytes),
  });
  const app = await buildLocalPilotApp({
    audience: AUDIENCE,
    proofConsumer: proof.consumer,
    sessionCodec,
    requestIdDeriver: requestIdDeriver(),
    runtimeDatabase: proof.runtimeDatabase,
  });
  APP_PROOFS.set(app, proof.proof);
  return {
    app,
    proof: proof.proof,
    proofConsumer: proof.consumer,
    consume: proofDbMocks.consume,
    repository,
    storeCalls: repository.storeCalls,
    storeSignals: repository.storeSignals,
    findSignals: repository.findSignals,
    deletionCalls: repository.deletionCalls,
    deletionSignals: repository.deletionSignals,
  };
}

async function createAlphaHarness(
  repository: MemoryTurns,
  generationProvider: ConstructorParameters<
    typeof LocalRealTextAlphaConversation
  >[0]['generationProvider'],
) {
  const proof = await registeredProofConsumer(PRINCIPAL, repository);
  let sessionEntropyByte = 16;
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(sessionEntropyByte++),
  });
  const conversation = new LocalRealTextAlphaConversation({
    turns: repository,
    childProfiles: proof.runtimeDatabase.childProfiles,
    generationProvider,
  });
  const app = await buildLocalPilotRealTextAlphaApp(
    {
      audience: AUDIENCE,
      proofConsumer: proof.consumer,
      sessionCodec,
      requestIdDeriver: requestIdDeriver(),
      runtimeDatabase: proof.runtimeDatabase,
    },
    conversation,
  );
  APP_PROOFS.set(app, proof.proof);
  return {
    app,
    proof: proof.proof,
    consume: proofDbMocks.consume,
    repository,
    conversation,
  };
}

async function createChildProfileHarness(
  principal: LocalPilotPrincipal,
  profiles: MemoryChildProfiles,
) {
  const repository = new MemoryTurns();
  const proof = await registeredProofConsumer(principal, repository, profiles);
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(principal.memberId.endsWith('62') ? 26 : 27),
  });
  const provider = approvedAlphaProvider();
  const conversation = new LocalRealTextAlphaConversation({
    turns: repository,
    childProfiles: profiles,
    generationProvider: provider.provider,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
  });
  const app = await buildLocalPilotRealTextAlphaApp(
    {
      audience: AUDIENCE,
      proofConsumer: proof.consumer,
      sessionCodec,
      requestIdDeriver: requestIdDeriver(),
      runtimeDatabase: proof.runtimeDatabase,
    },
    conversation,
  );
  APP_PROOFS.set(app, proof.proof);
  return { app, profiles, providerCalls: provider.calls };
}

async function createProviderAdminHarness(principal: LocalPilotPrincipal) {
  const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-provider-admin-routes-')));
  const repository = new MemoryTurns();
  let providerAdmin: LocalAlphaProviderAdmin | undefined;
  try {
    const proof = await registeredProofConsumer(principal, repository);
    const sessionCodec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(7),
      audience: AUDIENCE,
      now: () => new Date('2026-08-28T00:00:00.000Z'),
      entropy: (bytes) => new Uint8Array(bytes).fill(24),
    });
    const vault = await openLocalAlphaProviderVault({ root: join(temporaryRoot, 'vault') });
    providerAdmin = new LocalAlphaProviderAdmin(vault);
    const conversation = new LocalRealTextAlphaConversation({
      turns: repository,
      childProfiles: proof.runtimeDatabase.childProfiles,
      generationProvider: providerAdmin,
      includeRecentProviderContext: false,
    });
    const app = await buildLocalPilotRealTextAlphaApp(
      {
        audience: AUDIENCE,
        proofConsumer: proof.consumer,
        sessionCodec,
        requestIdDeriver: requestIdDeriver(),
        runtimeDatabase: proof.runtimeDatabase,
      },
      conversation,
      providerAdmin,
    );
    APP_PROOFS.set(app, proof.proof);
    PROVIDER_ADMIN_TEST_RESOURCES.add({ app, temporaryRoot });
    return { app, providerAdmin, repository, conversation };
  } catch (error) {
    await providerAdmin?.close().catch(() => undefined);
    if (await isProviderAdminTemporaryRoot(temporaryRoot)) {
      await rm(temporaryRoot, { recursive: true, force: true });
    }
    throw error;
  }
}

async function isProviderAdminTemporaryRoot(path: string): Promise<boolean> {
  return (
    dirname(path) === (await realpath(tmpdir())) &&
    basename(path).startsWith('pa-provider-admin-routes-')
  );
}

function alphaPrincipal(member: 'husband' | 'wife'): LocalPilotPrincipal {
  return Object.freeze({
    householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
    memberId:
      member === 'husband'
        ? LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
        : LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId,
  });
}

function validProviderConfiguration(providerId: keyof typeof LOCAL_ALPHA_PROVIDER_CATALOG) {
  return Object.freeze({
    apiKey: `sk-${providerId}-local-test`,
    model: LOCAL_ALPHA_PROVIDER_CATALOG[providerId].defaultModel,
    retention: 'none' as const,
    approvedForFamilyData: true as const,
  });
}

function providerMutationHeaders(
  credentials: Readonly<{ cookie: string; csrfToken: string }>,
): Record<string, string> {
  return {
    ...transportHeaders(true),
    cookie: credentials.cookie,
    'x-csrf-token': credentials.csrfToken,
  };
}

function approvedAlphaProvider() {
  const calls: Array<Readonly<{ classification: string; userInput: string }>> = [];
  const provider: ConstructorParameters<
    typeof LocalRealTextAlphaConversation
  >[0]['generationProvider'] = {
    provider: 'openai',
    approvedForSensitiveData: true,
    descriptor: Object.freeze({
      provider: 'openai',
      model: 'alpha-test-model',
      modelVersion: 'alpha-test-model',
      region: 'test-region',
      retention: 'none',
      approvalPolicyId: 'alpha-test-approval',
    }),
    async generateStructured(request) {
      calls.push({ classification: request.classification, userInput: request.userInput });
      return {
        value: request.schema.parse({
          schemaVersion: '1',
          intent: 'consultation',
          riskLevel: 'non_health',
          answer: {
            conclusion: '可以先共情，再给一个很小的收纳选择。',
            explanation: '把任务缩小并给孩子有限选择，通常比反复催促更容易开始。',
            actions: ['先一起收三件玩具', '让孩子选择先收积木还是绘本'],
            observe: [],
            escalation: null,
          },
        }),
        metadata: {
          provider: 'openai',
          model: 'alpha-test-model',
          version: 'alpha-test-model',
          region: 'test-region',
          retention: 'none',
          latencyMs: 1,
          correlationId: request.correlationId,
        },
      };
    },
  };
  return { provider, calls };
}

class MemoryChildProfiles {
  state: LocalPilotChildProfileState = Object.freeze({ version: 0 });

  async getState(
    _input: Readonly<{ principal: LocalPilotPrincipal }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    signal?.throwIfAborted();
    return this.state;
  }

  async getConfirmed(
    _principal: LocalPilotPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState['confirmed']> {
    signal?.throwIfAborted();
    return this.state.confirmed;
  }

  async saveDraft(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      expectedVersion: number;
      profile: LocalPilotChildProfileData;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    signal?.throwIfAborted();
    if (input.expectedVersion !== this.state.version) {
      throw new LocalPilotChildProfileVersionConflictError();
    }
    const version = this.state.version + 1;
    const draft = Object.freeze({
      version,
      status: 'draft' as const,
      profile: Object.freeze({
        nickname: input.profile.nickname,
        birthDate: input.profile.birthDate,
        interests: Object.freeze([...input.profile.interests]),
        routineNotes: input.profile.routineNotes,
      }),
      updatedAt: '2026-08-28T00:00:01.000Z',
    });
    this.state = Object.freeze({
      version,
      draft,
      ...(this.state.confirmed === undefined ? {} : { confirmed: this.state.confirmed }),
    });
    return this.state;
  }

  async confirmDraft(
    input: Readonly<{ principal: LocalPilotPrincipal; expectedVersion: number }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotChildProfileAuthorityError();
    }
    const draft = this.state.draft;
    if (input.expectedVersion !== this.state.version || draft === undefined) {
      throw new LocalPilotChildProfileVersionConflictError();
    }
    const confirmed = Object.freeze({
      ...draft,
      status: 'confirmed' as const,
      updatedAt: '2026-08-28T00:00:02.000Z',
      confirmedAt: '2026-08-28T00:00:02.000Z',
    });
    this.state = Object.freeze({ version: this.state.version, confirmed });
    return this.state;
  }
}

class MemoryTurns implements LocalPilotTurnRepositoryPort {
  readonly storeCalls: StoreLocalPilotTurnInput[] = [];
  readonly storeSignals: Array<AbortSignal | undefined> = [];
  readonly findSignals: Array<AbortSignal | undefined> = [];
  readonly deletionCalls: Array<Readonly<{ principal: LocalPilotPrincipal; requestId: string }>> =
    [];
  readonly deletionSignals: Array<AbortSignal | undefined> = [];
  readonly #turns = new Map<string, StoredLocalPilotTurn>();
  readonly #replyPolicy = createLocalPilotLocalReplyPolicy();
  findFailure: Error | undefined;
  #deletionReceipt: LocalPilotHouseholdDeletionResult | undefined;
  #active = true;

  async store(
    input: StoreLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    this.storeCalls.push(input);
    this.storeSignals.push(signal);
    if (!this.#active) throw new LocalPilotTurnAuthorityError();
    const key = `${input.principal.householdId}:${input.principal.memberId}:${input.requestId}`;
    const existing = this.#turns.get(key);
    if (existing !== undefined) {
      if (existing.request !== input.request) {
        throw new LocalPilotTurnReplayConflictError();
      }
      return Object.freeze({ ...existing, replayed: true });
    }
    const reply = await this.#replyPolicy.evaluate({
      request: input.request,
      ...(signal === undefined ? {} : { signal }),
    });
    const stored = Object.freeze({
      turnId: input.requestId,
      requestId: input.requestId,
      householdId: input.principal.householdId,
      memberId: input.principal.memberId,
      visibility: 'member_private' as const,
      request: input.request,
      reply,
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    this.#turns.set(key, stored);
    return stored;
  }

  async hasActiveAuthority(
    _principal: LocalPilotPrincipal,
    signal?: AbortSignal,
  ): Promise<boolean> {
    signal?.throwIfAborted();
    return this.#active;
  }

  async listRecent(
    input: ListRecentLocalPilotTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    signal?.throwIfAborted();
    if (!this.#active) throw new LocalPilotTurnAuthorityError();
    return [...this.#turns.values()]
      .filter(
        (turn) =>
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId,
      )
      .reverse()
      .slice(0, input.limit);
  }

  async storeResolved(
    input: StoreResolvedLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    signal?.throwIfAborted();
    if (!this.#active) throw new LocalPilotTurnAuthorityError();
    const key = `${input.principal.householdId}:${input.principal.memberId}:${input.requestId}`;
    const existing = this.#turns.get(key);
    if (existing !== undefined) {
      if (existing.request !== input.request) throw new LocalPilotTurnReplayConflictError();
      return Object.freeze({ ...existing, replayed: true });
    }
    const stored = Object.freeze({
      turnId: input.requestId,
      requestId: input.requestId,
      householdId: input.principal.householdId,
      memberId: input.principal.memberId,
      visibility: 'member_private' as const,
      request: input.request,
      reply: input.reply,
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    this.#turns.set(key, stored);
    return stored;
  }

  async findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined> {
    this.findSignals.push(signal);
    signal?.throwIfAborted();
    if (this.findFailure !== undefined) throw this.findFailure;
    if (!this.#active) throw new LocalPilotTurnAuthorityError();
    return this.#turns.get(
      `${input.principal.householdId}:${input.principal.memberId}:${input.requestId}`,
    );
  }

  async requestHouseholdDeletion(
    input: Readonly<{ principal: LocalPilotPrincipal; requestId: string }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotHouseholdDeletionResult> {
    this.deletionCalls.push(input);
    this.deletionSignals.push(signal);
    signal?.throwIfAborted();
    if (input.principal.memberId !== PRINCIPAL.memberId) {
      throw new LocalPilotDeletionAuthorityError();
    }
    if (this.#deletionReceipt !== undefined) {
      if (
        this.#deletionReceipt.requestId !== input.requestId ||
        this.#deletionReceipt.householdId !== input.principal.householdId ||
        this.#deletionReceipt.requestedByMemberId !== input.principal.memberId
      ) {
        throw new LocalPilotDeletionConflictError();
      }
      return Object.freeze({ ...this.#deletionReceipt, replayed: true });
    }
    this.#active = false;
    this.#deletionReceipt = Object.freeze({
      requestId: input.requestId,
      householdId: input.principal.householdId,
      requestedByMemberId: input.principal.memberId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt: '2026-08-28T00:00:02.000Z',
      replayed: false,
    });
    return this.#deletionReceipt;
  }
}

function requestIdDeriver(): HmacLocalPilotRequestIdDeriver {
  return new HmacLocalPilotRequestIdDeriver({ derivationKey: new Uint8Array(32).fill(8) });
}

function transportHeaders(includeOrigin: boolean): Record<string, string> {
  return {
    host: HOST,
    ...(includeOrigin ? { origin: AUDIENCE } : {}),
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  };
}

async function login(app: Harness['app']) {
  const proof = APP_PROOFS.get(app);
  if (proof === undefined) throw new Error('Expected a registered test proof');
  return app.inject({
    method: 'POST',
    url: '/pilot/v1/auth/sessions',
    headers: transportHeaders(true),
    payload: { proof },
  });
}

async function registeredProofConsumer(
  principal: LocalPilotPrincipal,
  turns: LocalPilotTurnRepositoryPort,
  childProfiles = new MemoryChildProfiles(),
): Promise<
  Readonly<{
    consumer: DbBackedLocalPilotProofConsumer;
    proof: string;
    runtimeDatabase: LocalPilotRuntimeDatabaseBundle;
  }>
> {
  proofEntropyByte += 1;
  const codec = new HmacLocalPilotLoginProofCodec({
    signingKey: new Uint8Array(32).fill(13),
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(proofEntropyByte),
  });
  const issued = await issueRegisteredLocalPilotLoginProof({
    codec,
    provider: PROVIDER,
    coordinates: COORDINATES,
    principal,
    memberVersion: 1,
    audience: AUDIENCE,
  });
  if (issued === undefined) {
    codec.dispose();
    throw new Error('Expected a registered test proof');
  }
  const runtimeDatabase = testRuntimeDatabase(turns, childProfiles);
  return Object.freeze({
    consumer: new DbBackedLocalPilotProofConsumer({
      codec,
      runtimeDatabase,
    }),
    proof: issued.proof,
    runtimeDatabase,
  });
}

function testRuntimeDatabase(
  turns: LocalPilotTurnRepositoryPort,
  childProfiles = new MemoryChildProfiles(),
): LocalPilotRuntimeDatabaseBundle {
  return new (
    LocalPilotRuntimeDatabaseBundle as unknown as new (
      turns: LocalPilotTurnRepositoryPort,
      childProfiles: MemoryChildProfiles,
    ) => LocalPilotRuntimeDatabaseBundle
  )(turns, childProfiles);
}

function sessionCookie(value: string | string[] | undefined): string {
  const rendered = Array.isArray(value) ? value[0] : value;
  return rendered?.split(';')[0] ?? '';
}

function credentialsFrom(response: Awaited<ReturnType<typeof login>>): Readonly<{
  cookie: string;
  csrfToken: string;
}> {
  return {
    cookie: sessionCookie(response.headers['set-cookie']),
    csrfToken: response.json<{ csrfToken: string }>().csrfToken,
  };
}

async function postTurn(
  app: Harness['app'],
  credentials: Readonly<{ cookie: string; csrfToken: string }>,
  text: string,
  idempotencyKey = IDEMPOTENCY_KEY,
) {
  return app.inject({
    method: 'POST',
    url: '/pilot/v1/private-turns',
    headers: {
      ...transportHeaders(true),
      cookie: credentials.cookie,
      'x-csrf-token': credentials.csrfToken,
      'idempotency-key': idempotencyKey,
    },
    payload: { text },
  });
}

function deletionHeaders(
  credentials: Readonly<{ cookie: string; csrfToken: string }>,
  idempotencyKey: string,
): Record<string, string> {
  return {
    ...transportHeaders(true),
    cookie: credentials.cookie,
    'x-csrf-token': credentials.csrfToken,
    'idempotency-key': idempotencyKey,
  };
}

async function requestDeletion(
  app: Harness['app'],
  credentials: Readonly<{ cookie: string; csrfToken: string }>,
  idempotencyKey = DELETION_IDEMPOTENCY_KEY,
  confirmation = 'DELETE_HOUSEHOLD',
) {
  return app.inject({
    method: 'POST',
    url: '/pilot/v1/household/deletion-requests',
    headers: deletionHeaders(credentials, idempotencyKey),
    payload: { confirmation },
  });
}
