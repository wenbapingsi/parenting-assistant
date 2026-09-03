import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LocalPilotDeletionAuthorityError,
  LocalPilotDeletionConflictError,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnReplayConflictError,
  LocalPilotRuntimeDatabaseBundle,
  type LocalPilotHouseholdDeletionResult,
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

import { buildLocalPilotApp, type LocalPilotTurnRepositoryPort } from './app.js';
import { createLocalPilotLocalReplyPolicy } from './local-reply-policy.js';
import {
  DbBackedLocalPilotProofConsumer,
  HmacLocalPilotLoginProofCodec,
  LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { buildLocalPilotRealTextAlphaApp } from './real-text-alpha-app.js';
import { HmacLocalPilotSessionCodec, type LocalPilotPrincipal } from './session-codec.js';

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

    constructor(turns: unknown) {
      this.turns = turns;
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
      createdAt: string;
      replayed: boolean;
    }>();
    expect(createdBody).toEqual({
      requestId: REQUEST_ID,
      reply: createdBody.reply,
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    expect(createdBody.reply).toContain('先共情，再给一个很小的收纳选择');
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual({ ...createdBody, replayed: true });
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
      '@parenting-assistant/safety',
      'fastify',
      'pg',
    ]);
    expect(
      `${appSource}\n${codecSource}\n${replyPolicySource}\n${loginProofSource}\n${operationSource}\n${requestIdSource}`,
    ).not.toMatch(
      /@parenting-assistant\/(agent|channels|config|providers|queue|testkit)|node:(http|https|net|tls)|\bfetch\s*\(|\.listen\s*\(|process\.env|loadLocalRealTextPilotSecretFiles|outbox|worker|redis|bullmq/iu,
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
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(bytes),
  });
  const conversation = new LocalRealTextAlphaConversation({
    turns: repository,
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
  return { app, repository, conversation };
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
  const runtimeDatabase = testRuntimeDatabase(turns);
  return Object.freeze({
    consumer: new DbBackedLocalPilotProofConsumer({
      codec,
      runtimeDatabase,
    }),
    proof: issued.proof,
    runtimeDatabase,
  });
}

function testRuntimeDatabase(turns: LocalPilotTurnRepositoryPort): LocalPilotRuntimeDatabaseBundle {
  return new (
    LocalPilotRuntimeDatabaseBundle as unknown as new (
      turns: LocalPilotTurnRepositoryPort,
    ) => LocalPilotRuntimeDatabaseBundle
  )(turns);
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
