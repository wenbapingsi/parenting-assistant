import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LocalPilotAsq3ReportAuthorityError,
  LocalPilotAsq3ReportCapacityError,
  LocalPilotAsq3ReportNotFoundError,
  LocalPilotAsq3ReportValidationError,
  LocalPilotAsq3ReportVersionConflictError,
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfileVersionConflictError,
  LocalPilotHealthExamAuthorityError,
  LocalPilotHealthExamNotFoundError,
  LocalPilotHealthExamVersionConflictError,
  LocalPilotDeletionAuthorityError,
  LocalPilotDeletionConflictError,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnReplayConflictError,
  LocalPilotRuntimeDatabaseBundle,
  type CreateLocalPilotAsq3ReportDraftInput,
  type CreateLocalPilotHealthExamDraftInput,
  type GetLocalPilotAsq3ReportSourceInput,
  type GetLocalPilotHealthExamSourceInput,
  type ListLocalPilotAsq3ReportsInput,
  type ListLocalPilotHealthExamsInput,
  type LocalPilotAsq3Report,
  type LocalPilotAsq3ReportData,
  type LocalPilotAsq3ReportLifecycleInput,
  type LocalPilotAsq3ReportSource,
  type LocalPilotHealthExam,
  type LocalPilotHealthExamData,
  type LocalPilotHealthExamLifecycleInput,
  type LocalPilotHealthExamSource,
  type LocalPilotHouseholdDeletionResult,
  type LocalPilotChildProfile,
  type LocalPilotChildProfileData,
  type LocalPilotChildProfileState,
  type FindExactLocalPilotTurnInput,
  type DeleteLocalPilotConversationInput,
  type GetLocalPilotConversationInput,
  type ListLocalPilotConversationTurnsInput,
  type ListLocalPilotConversationsInput,
  type LocalPilotLoginProofRecord,
  type LocalPilotConversation,
  type LocalPilotTurn,
  type LocalPilotTurnFeedbackState,
  type ListRecentLocalPilotTurnsInput,
  type MigrationConnectionProvider,
  type StoreResolvedLocalPilotTurnInput,
  type SetLocalPilotTurnFeedbackInput,
  type StoredLocalPilotTurn,
  type StoreLocalPilotTurnInput,
} from '@parenting-assistant/db';
import { LocalRealTextAlphaConversation } from '@parenting-assistant/local-alpha-core';
import {
  DOCLING_RAW_DOCUMENT_MODEL,
  ProviderOperationError,
  type DocumentParsingProvider,
  type DocumentParsingRequest,
  type DocumentParsingResult,
  type GenerationProvider,
  type GenerationRequest,
  type GenerationResult,
  type OcrProvider,
  type OcrRequest,
  type ProviderOperationErrorCode,
  type RawDocumentProvider,
  type RawDocumentRequest,
  type RawDocumentResult,
} from '@parenting-assistant/providers';

import {
  buildLocalPilotApp,
  buildLocalPilotRealTextAlphaKernel,
  type LocalPilotTurnRepositoryPort,
} from './app.js';
import { createLocalPilotLocalReplyPolicy } from './local-reply-policy.js';
import {
  DbBackedLocalPilotProofConsumer,
  HmacLocalPilotLoginProofCodec,
  LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import {
  LOCAL_ALPHA_DOCLING_MODEL,
  LOCAL_ALPHA_PROVIDER_CATALOG,
  LOCAL_ALPHA_QWEN_OCR_MODEL,
  LocalAlphaProviderAdmin,
} from './local-provider-admin.js';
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
    readonly asq3Reports: unknown;
    readonly healthExams: unknown;

    constructor(
      turns: unknown,
      childProfiles: unknown = Object.freeze({
        getConfirmed: vi.fn(async () => undefined),
        getState: vi.fn(async () => Object.freeze({ version: 0, history: Object.freeze([]) })),
        saveDraft: vi.fn(),
        confirmDraft: vi.fn(),
        discardDraft: vi.fn(),
        deactivateConfirmed: vi.fn(),
      }),
      asq3Reports: unknown = Object.freeze({
        list: vi.fn(async () => Object.freeze([])),
        createDraft: vi.fn(),
        confirmDraft: vi.fn(),
        discardDraft: vi.fn(),
        deactivateConfirmed: vi.fn(),
        getSource: vi.fn(),
      }),
      healthExams: unknown = Object.freeze({
        list: vi.fn(async () => Object.freeze([])),
        getLatestConfirmed: vi.fn(async () => undefined),
        createDraft: vi.fn(),
        updateDraft: vi.fn(),
        confirmDraft: vi.fn(),
        discardDraft: vi.fn(),
        deactivateConfirmed: vi.fn(),
        getSource: vi.fn(),
      }),
    ) {
      this.turns = turns;
      this.childProfiles = childProfiles;
      this.asq3Reports = asq3Reports;
      this.healthExams = healthExams;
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
      asq3Reports: proof.runtimeDatabase.asq3Reports,
      healthExams: proof.runtimeDatabase.healthExams,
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
    expect(options.json()).toEqual({
      quickLogin: false,
      proofLogin: true,
      healthAnswers: false,
    });
    expect(quickLogin.statusCode).toBe(404);
    expect(quickLogin.json()).toEqual({ code: 'not_found', message: 'Resource not found' });
    expect(harness.consume).not.toHaveBeenCalled();
    await harness.app.close();
  });

  it('advertises the local experimental health-answer state before login', async () => {
    const repository = new MemoryTurns();
    const proof = await registeredProofConsumer(PRINCIPAL, repository);
    const sessionCodec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(7),
      audience: AUDIENCE,
    });
    const conversation = new LocalRealTextAlphaConversation({
      turns: repository,
      childProfiles: proof.runtimeDatabase.childProfiles,
      asq3Reports: proof.runtimeDatabase.asq3Reports,
      healthExams: proof.runtimeDatabase.healthExams,
      generationProvider: approvedAlphaProvider().provider,
      healthAnswersEnabled: true,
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
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      true,
    );

    const options = await app.inject({
      method: 'GET',
      url: '/pilot/v1/auth/login-options',
      headers: transportHeaders(false),
    });

    expect(options.statusCode).toBe(200);
    expect(options.json()).toEqual({
      quickLogin: false,
      proofLogin: true,
      healthAnswers: true,
    });
    await app.close();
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
      replySource: 'legacy_unknown',
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    expect(createdBody.reply).toContain('先共情，再给一个很小的收纳选择');
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual({
      ...createdBody,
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
      asq3Reports: proof.runtimeDatabase.asq3Reports,
      healthExams: proof.runtimeDatabase.healthExams,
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
      selectedDocumentParser: string;
      canManage: boolean;
      persistence: string;
      providers: Array<Record<string, unknown> & { id: string }>;
      documentParsers: Array<Record<string, unknown> & { id: string }>;
    }>();
    expect(husbandBody).toMatchObject({
      selectedProvider: null,
      selectedDocumentParser: 'local_pipeline',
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
    expect(husbandBody.documentParsers).toEqual([
      expect.objectContaining({
        id: 'local_pipeline',
        selected: true,
        available: true,
        execution: 'local',
        sourceLeavesDevice: false,
      }),
      expect.objectContaining({
        id: 'docling_local',
        selected: false,
        available: true,
        providerId: 'docling',
        model: LOCAL_ALPHA_DOCLING_MODEL,
        execution: 'local',
        sourceLeavesDevice: false,
      }),
      expect.objectContaining({
        id: 'qwen_ocr',
        selected: false,
        available: false,
        providerId: 'qwen',
        model: LOCAL_ALPHA_QWEN_OCR_MODEL,
        execution: 'cloud',
        sourceLeavesDevice: true,
      }),
    ]);
    expect(wifeState.json()).toEqual({ ...husbandBody, canManage: false });
  });

  it('configures RAGFlow and exposes bounded retrieval preview without echoing its key', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const datasetId = 'c7ee74067a2c11efb21d0242ac120006';
    const apiKey = 'ragflow-route-secret-do-not-echo';

    const initial = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/knowledge-engine',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({
      engineId: 'anythingllm',
      label: 'AnythingLLM',
      configured: false,
      canManage: true,
      endpoint: 'http://127.0.0.1:3001',
      targetId: null,
      targetLabel: 'Workspace Slug',
      engines: [
        {
          id: 'anythingllm',
          label: 'AnythingLLM',
          endpoint: 'http://127.0.0.1:3001',
          targetLabel: 'Workspace Slug',
        },
        {
          id: 'ragflow',
          label: 'RAGFlow',
          endpoint: 'http://127.0.0.1:9380',
          targetLabel: 'Dataset ID',
        },
      ],
      persistence: 'local_private_file',
      usage: 'conversation_and_preview',
    });

    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/knowledge-engine',
      headers,
      payload: {
        engineId: 'ragflow',
        apiKey,
        targetId: datasetId,
        approvedForLocalKnowledge: true,
      },
    });
    expect(configured.statusCode).toBe(200);
    expect(configured.body).not.toContain(apiKey);
    expect(configured.json()).toMatchObject({
      engineId: 'ragflow',
      configured: true,
      targetId: datasetId,
    });

    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            code: 0,
            data: {
              total: 1,
              chunks: [
                {
                  id: 'd78435d142bd5cf6704da62c778795c5',
                  dataset_id: datasetId,
                  document_id: '5c5999ec7be811ef9cab0242ac120005',
                  document_keyword: '儿童健康检查服务技术规范.pdf',
                  content: '18～24 月龄儿童应进行健康检查。',
                  similarity: 0.91,
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    try {
      const tested = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/knowledge-engine/test',
        headers,
        payload: {},
      });
      const preview = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/knowledge-retrieval-preview',
        headers,
        payload: { query: '18 月龄发育里程碑' },
      });
      expect(tested.statusCode).toBe(200);
      expect(tested.json()).toEqual({ status: 'ok' });
      expect(preview.statusCode).toBe(200);
      expect(preview.json()).toEqual({
        engine: 'ragflow',
        targetId: datasetId,
        total: 1,
        chunks: [
          {
            id: 'd78435d142bd5cf6704da62c778795c5',
            documentId: '5c5999ec7be811ef9cab0242ac120005',
            documentName: '儿童健康检查服务技术规范.pdf',
            content: '18～24 月龄儿童应进行健康检查。',
            similarity: 0.91,
          },
        ],
      });
    } finally {
      vi.unstubAllGlobals();
    }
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
    const documentParserSelected = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/document-parser-selection',
      headers,
      payload: { parserId: 'local_pipeline' },
    });
    const tested = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/generation-providers/minimax/test',
      headers,
      payload: {},
    });

    for (const response of [configured, selected, documentParserSelected, tested]) {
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
        url: '/pilot/v1/admin/document-parser-selection',
        headers: withOriginOnly,
        payload: { parserId: 'local_pipeline' },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/document-parser-selection',
        headers: withCsrfOnly,
        payload: { parserId: 'local_pipeline' },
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
    const unavailableDocumentParser = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/document-parser-selection',
      headers,
      payload: { parserId: 'qwen_ocr' },
    });

    for (const response of [
      unknown,
      additional,
      unapproved,
      unconfigured,
      unavailableDocumentParser,
    ]) {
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

  it('selects the Qwen document parser independently from the chat provider', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const apiKey = 'synthetic-qwen-document-parser-route-token';

    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers,
      payload: { ...validProviderConfiguration('qwen'), apiKey },
    });
    expect(configured.statusCode).toBe(200);

    const selected = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/document-parser-selection',
      headers,
      payload: { parserId: 'qwen_ocr' },
    });

    expect(selected.statusCode).toBe(200);
    expect(selected.body).not.toContain(apiKey);
    expect(selected.json<ProviderAdminResponseBody>()).toMatchObject({
      selectedProvider: null,
      selectedDocumentParser: 'qwen_ocr',
      documentParsers: [
        { id: 'local_pipeline', selected: false, available: true },
        { id: 'docling_local', selected: false, available: true },
        {
          id: 'qwen_ocr',
          selected: true,
          available: true,
          providerId: 'qwen',
          model: LOCAL_ALPHA_QWEN_OCR_MODEL,
          execution: 'cloud',
          sourceLeavesDevice: true,
        },
      ],
    });

    const local = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/document-parser-selection',
      headers,
      payload: { parserId: 'local_pipeline' },
    });
    expect(local.statusCode).toBe(200);
    expect(local.json<ProviderAdminResponseBody>()).toMatchObject({
      selectedProvider: null,
      selectedDocumentParser: 'local_pipeline',
      documentParsers: [
        { id: 'local_pipeline', selected: true, available: true },
        { id: 'docling_local', selected: false, available: true },
        { id: 'qwen_ocr', selected: false, available: true },
      ],
    });

    const docling = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/document-parser-selection',
      headers,
      payload: { parserId: 'docling_local' },
    });
    expect(docling.statusCode).toBe(200);
    expect(docling.json<ProviderAdminResponseBody>()).toMatchObject({
      selectedProvider: null,
      selectedDocumentParser: 'docling_local',
      documentParsers: [
        { id: 'local_pipeline', selected: false, available: true },
        {
          id: 'docling_local',
          selected: true,
          available: true,
          providerId: 'docling',
          model: LOCAL_ALPHA_DOCLING_MODEL,
          execution: 'local',
          sourceLeavesDevice: false,
        },
        { id: 'qwen_ocr', selected: false, available: true },
      ],
    });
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

describe('local Alpha private conversation workspace', () => {
  it('creates, restores, continues, rates, and physically deletes one provider-bound conversation', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-777777777777',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);
    const mutationHeaders = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': IDEMPOTENCY_KEY,
    };

    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: mutationHeaders,
      payload: { text: '  孩子不愿意收玩具，怎么沟通？  ' },
    });
    expect(created.statusCode).toBe(201);
    const first = created.json<{
      conversationId: string;
      requestId: string;
      request: string;
      replySource: string;
      feedback: string | null;
      feedbackReason: string | null;
    }>();
    const conversationId = first.conversationId;
    expect(first).toMatchObject({
      requestId: conversationId,
      replySource: 'provider',
      feedback: null,
      feedbackReason: null,
    });
    expect(first.request).toBe('孩子不愿意收玩具，怎么沟通？');
    expect(conversationId).toMatch(/^[0-9a-f-]{36}$/u);

    const replayedFirst = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: mutationHeaders,
      payload: { text: '  孩子不愿意收玩具，怎么沟通？  ' },
    });
    expect(replayedFirst.statusCode).toBe(200);
    expect(replayedFirst.json()).toMatchObject({
      conversationId,
      requestId: conversationId,
      request: '孩子不愿意收玩具，怎么沟通？',
      replySource: 'provider',
      replayed: true,
    });
    expect(provider.calls).toHaveLength(1);

    const listed = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/private-conversations',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual({
      conversations: [
        expect.objectContaining({
          conversationId,
          title: '孩子不愿意收玩具，怎么沟通？',
          providerId: 'openai',
          model: 'alpha-test-model',
          turnCount: 1,
          legacy: false,
          lastReplySource: 'provider',
        }),
      ],
    });

    const secondKey = Buffer.alloc(32, 9).toString('base64url');
    const continued = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/private-conversations/${conversationId}/turns`,
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': secondKey },
      payload: { text: '  能给我一句具体的话吗？  ' },
    });
    expect(continued.statusCode).toBe(201);
    const second = continued.json<{ requestId: string; conversationId: string }>();
    expect(second.conversationId).toBe(conversationId);
    expect(second.requestId).not.toBe(conversationId);
    expect(provider.calls).toHaveLength(2);

    const replayedSecond = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/private-conversations/${conversationId}/turns`,
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': secondKey },
      payload: { text: '  能给我一句具体的话吗？  ' },
    });
    expect(replayedSecond.statusCode).toBe(200);
    expect(replayedSecond.json()).toMatchObject({
      conversationId,
      requestId: second.requestId,
      request: '能给我一句具体的话吗？',
      replySource: 'provider',
      replayed: true,
    });
    expect(provider.calls).toHaveLength(2);

    const rated = await harness.app.inject({
      method: 'PUT',
      url: `/pilot/v1/private-conversations/${conversationId}/turns/${second.requestId}/feedback`,
      headers: providerMutationHeaders(credentials),
      payload: { feedback: 'not_helpful', reason: 'too_generic' },
    });
    expect(rated.statusCode).toBe(200);
    expect(rated.json()).toMatchObject({
      conversationId,
      requestId: second.requestId,
      feedback: 'not_helpful',
      feedbackReason: 'too_generic',
    });

    const detail = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<{ turns: Array<Record<string, unknown>> }>().turns).toHaveLength(2);
    expect(detail.json<{ turns: Array<Record<string, unknown>> }>().turns[1]).toMatchObject({
      feedback: 'not_helpful',
      feedbackReason: 'too_generic',
    });

    const deleted = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/private-conversations/${conversationId}`,
      headers: providerMutationHeaders(credentials),
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ deleted: true });
    const afterDelete = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(afterDelete.statusCode).toBe(404);
  });

  it('rejects free-text feedback and does not enumerate another member conversation', async () => {
    const husband = await createProviderAdminHarness(alphaPrincipal('husband'));
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const malformed = await husband.app.inject({
      method: 'PUT',
      url: `/pilot/v1/private-conversations/${REQUEST_ID}/turns/${REQUEST_ID}/feedback`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { feedback: 'not_helpful', reason: 'free text is forbidden' },
    });
    expect(malformed.statusCode).toBe(400);

    const wife = await createProviderAdminHarness(alphaPrincipal('wife'));
    const wifeCredentials = credentialsFrom(await login(wife.app));
    const absent = await wife.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(absent.statusCode).toBe(404);
  });

  it('does not adopt a compatibility-route legacy turn as a new workspace conversation', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const principal = alphaPrincipal('husband');
    const deriver = requestIdDeriver();
    const requestId = await deriver.derive(principal, IDEMPOTENCY_KEY);
    deriver.dispose();
    await harness.repository.store({
      principal,
      requestId,
      request: '同一个问题',
    });

    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: { text: '同一个问题' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: 'conflict', message: 'Request conflicts' });
  });
});

describe('local Alpha child profile', () => {
  const profile = Object.freeze({
    nickname: '小树',
    birthDate: '2025-11-03',
    observedAt: '2026-08-20',
    interests: Object.freeze(['积木', '绘本']),
    routineNotes: '午睡通常在 13:00 左右。',
  });

  it('supports shared draft lifecycle, wife-only activation controls, CAS, and bounded history', async () => {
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
      canDiscardDraft: false,
      canDeactivateConfirmed: false,
      draft: null,
      confirmed: null,
      history: [],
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
      canDiscardDraft: true,
      canDeactivateConfirmed: false,
      draft: { version: 1, status: 'draft', profile, confirmedAt: null },
      confirmed: null,
      history: [
        {
          version: 1,
          status: 'draft',
          profile,
          confirmedAt: null,
          retiredAt: null,
          retirementReason: null,
        },
      ],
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
      canDiscardDraft: false,
      canDeactivateConfirmed: true,
      draft: null,
      confirmed: { version: 1, status: 'confirmed', profile },
    });

    const husbandDeactivate = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/deactivate',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(husbandDeactivate.statusCode).toBe(403);

    const secondDraft = await husband.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: {
        expectedVersion: 1,
        identity: { nickname: '未采用的新草稿', birthDate: profile.birthDate },
      },
    });
    expect(secondDraft.statusCode).toBe(200);
    expect(secondDraft.json()).toMatchObject({
      version: 2,
      canDiscardDraft: true,
      confirmed: { version: 1, profile },
      draft: { version: 2, profile: { nickname: '未采用的新草稿' } },
    });

    const staleDiscard = await husband.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(staleDiscard.statusCode).toBe(409);

    const discarded = await husband.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(discarded.statusCode).toBe(200);
    expect(discarded.json()).toMatchObject({
      version: 2,
      canDiscardDraft: false,
      draft: null,
      confirmed: { version: 1, profile },
      history: [
        {
          version: 2,
          status: 'superseded',
          retirementReason: 'discarded_draft',
        },
        { version: 1, status: 'confirmed' },
      ],
    });

    const staleDeactivate = await wife.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/deactivate',
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(staleDeactivate.statusCode).toBe(409);

    const deactivated = await wife.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/deactivate',
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(deactivated.statusCode).toBe(200);
    expect(deactivated.json()).toMatchObject({
      version: 2,
      canDeactivateConfirmed: false,
      draft: null,
      confirmed: null,
      history: [
        { version: 2, retirementReason: 'discarded_draft' },
        {
          version: 1,
          status: 'superseded',
          retirementReason: 'deactivated_confirmed',
        },
      ],
    });
    expect(confirmed.body).not.toContain(alphaPrincipal('husband').memberId);
    expect(confirmed.body).not.toContain(alphaPrincipal('wife').memberId);
    expect(deactivated.body).not.toContain(alphaPrincipal('husband').memberId);
    expect(deactivated.body).not.toContain(alphaPrincipal('wife').memberId);
    expect(husband.providerCalls).toHaveLength(0);
    expect(wife.providerCalls).toHaveLength(0);

    await husband.app.close();
    await wife.app.close();
  });

  it('keeps stable identity and dated observations on separate mutation contracts', async () => {
    const profiles = new MemoryChildProfiles();
    const harness = await createChildProfileHarness(alphaPrincipal('wife'), profiles);
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);

    const initial = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: { expectedVersion: 0, profile },
    });
    expect(initial.statusCode).toBe(200);

    const observation = Object.freeze({
      observedAt: '2026-09-01',
      interests: ['音乐'],
      routineNotes: '晚上 20:30 入睡。',
    });
    const observationSave = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/observation-draft',
      headers,
      payload: { expectedVersion: 1, observation },
    });
    expect(observationSave.statusCode).toBe(200);
    expect(observationSave.json()).toMatchObject({
      version: 2,
      draft: {
        profile: {
          nickname: profile.nickname,
          birthDate: profile.birthDate,
          ...observation,
        },
      },
    });

    const identity = Object.freeze({ nickname: '小树苗', birthDate: '2025-11-02' });
    const identitySave = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers,
      payload: { expectedVersion: 2, identity },
    });
    expect(identitySave.statusCode).toBe(200);
    expect(identitySave.json()).toMatchObject({
      version: 3,
      draft: { profile: { ...identity, ...observation } },
    });

    const crossFieldObservation = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/observation-draft',
      headers,
      payload: {
        expectedVersion: 3,
        observation: { ...observation, nickname: '不得顺带修改' },
      },
    });
    const crossFieldIdentity = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers,
      payload: {
        expectedVersion: 3,
        identity: { ...identity, routineNotes: '不得顺带修改' },
      },
    });
    const combinedUpdate = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: {
        expectedVersion: 3,
        profile: { ...profile, ...identity, ...observation },
      },
    });
    expect(crossFieldObservation.statusCode).toBe(400);
    expect(crossFieldIdentity.statusCode).toBe(400);
    expect(combinedUpdate.statusCode).toBe(400);
    expect(profiles.state.draft?.profile).toMatchObject({ ...identity, ...observation });
    expect(harness.providerCalls).toHaveLength(0);
    await harness.app.close();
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
    const missingObservedAt = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(credentials),
      payload: {
        expectedVersion: 0,
        profile: {
          nickname: profile.nickname,
          birthDate: profile.birthDate,
          interests: profile.interests,
          routineNotes: profile.routineNotes,
        },
      },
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
    const extraLifecycleField = await harness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, reason: 'not accepted' },
    });

    expect(noSession.statusCode).toBe(401);
    expect(noCsrf.statusCode).toBe(403);
    expect(extraField.statusCode).toBe(400);
    expect(missingObservedAt.statusCode).toBe(400);
    expect(saved.statusCode).toBe(200);
    expect(stale.statusCode).toBe(409);
    expect(extraLifecycleField.statusCode).toBe(400);
    expect(stale.json()).toEqual({
      code: 'child_profile_version_conflict',
      message: 'Child profile changed; reload before saving',
    });
    expect(profiles.state.confirmed).toBeUndefined();
    expect(profiles.state.draft?.profile.nickname).toBe('小树');
    await harness.app.close();
  });

  it('fails closed on malformed or unordered lifecycle projections', async () => {
    const profiles = new MemoryChildProfiles();
    const harness = await createChildProfileHarness(alphaPrincipal('wife'), profiles);
    const credentials = credentialsFrom(await login(harness.app));
    const timestamp = '2026-08-28T00:00:01.000Z';
    const invalidStates = [
      {
        version: 1,
        confirmed: { version: 1, status: 'confirmed', profile, updatedAt: timestamp },
        history: [],
      },
      {
        version: 1,
        history: [{ version: 1, status: 'superseded', profile, updatedAt: timestamp }],
      },
      {
        version: 2,
        history: [
          { version: 1, status: 'draft', profile, updatedAt: timestamp },
          { version: 2, status: 'draft', profile, updatedAt: timestamp },
        ],
      },
      {
        version: 2,
        history: [{ version: 1, status: 'draft', profile, updatedAt: timestamp }],
      },
      {
        version: 2,
        draft: { version: 3, status: 'draft', profile, updatedAt: timestamp },
        history: [{ version: 2, status: 'draft', profile, updatedAt: timestamp }],
      },
    ] as const;

    for (const state of invalidStates) {
      profiles.state = state;
      const response = await harness.app.inject({
        method: 'GET',
        url: '/pilot/v1/child-profile',
        headers: { ...transportHeaders(false), cookie: credentials.cookie },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        code: 'pilot_unavailable',
        message: 'Pilot is unavailable',
      });
    }

    await harness.app.close();
  });

  it('exposes durable profile provenance and stops projecting a deactivated profile', async () => {
    const profiles = new MemoryChildProfiles();
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'), profiles);
    const credentials = credentialsFrom(await login(harness.app));
    const mutationHeaders = providerMutationHeaders(credentials);

    const saved = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: mutationHeaders,
      payload: { expectedVersion: 0, profile },
    });
    expect(saved.statusCode).toBe(200);
    const confirmed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/confirm',
      headers: mutationHeaders,
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode).toBe(200);
    const draftOnlyNickname = '只存在于未确认草稿';
    const draft = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers: mutationHeaders,
      payload: {
        expectedVersion: 1,
        identity: { nickname: draftOnlyNickname, birthDate: '2025-12-04' },
      },
    });
    expect(draft.statusCode).toBe(200);

    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-888888888888',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);

    const firstKey = Buffer.alloc(32, 30).toString('base64url');
    const first = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: { ...mutationHeaders, 'idempotency-key': firstKey },
      payload: { text: '结合宝宝情况推荐一个亲子活动。' },
    });
    expect(first.statusCode).toBe(201);
    const firstTurn = first.json<{
      conversationId: string;
      childProfileVersionUsed: number | null;
      healthExamContext: { id: string; version: number; disclosure: string } | null;
    }>();
    expect(firstTurn.childProfileVersionUsed).toBe(1);
    expect(firstTurn.healthExamContext).toBeNull();
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.context['confirmedChildFacts']).toEqual({
      nickname: '小树',
      ageMonths: 9,
      observationDate: '2026-08-20',
      observationAgeMonths: 9,
      interests: '积木、绘本',
      routineNotes: '午睡通常在 13:00 左右。',
    });
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('birthDate');
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain('2025-11-03');
    expect(JSON.stringify(provider.calls[0]?.context)).not.toContain(draftOnlyNickname);

    const replay = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: { ...mutationHeaders, 'idempotency-key': firstKey },
      payload: { text: '结合宝宝情况推荐一个亲子活动。' },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ childProfileVersionUsed: 1, replayed: true });
    expect(provider.calls).toHaveLength(1);

    const beforeDeactivate = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${firstTurn.conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(beforeDeactivate.statusCode).toBe(200);
    expect(
      beforeDeactivate.json<{ turns: Array<Record<string, unknown>> }>().turns[0],
    ).toMatchObject({ childProfileVersionUsed: 1 });

    const deactivated = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/deactivate',
      headers: mutationHeaders,
      payload: { expectedVersion: 1 },
    });
    expect(deactivated.statusCode).toBe(200);
    expect(deactivated.json()).toMatchObject({
      version: 2,
      confirmed: null,
      draft: { version: 2, profile: { nickname: draftOnlyNickname } },
      canDeactivateConfirmed: false,
    });

    const continuationKey = Buffer.alloc(32, 31).toString('base64url');
    const continued = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/private-conversations/${firstTurn.conversationId}/turns`,
      headers: { ...mutationHeaders, 'idempotency-key': continuationKey },
      payload: { text: '再给一个不同的活动。' },
    });
    expect(continued.statusCode).toBe(201);
    expect(continued.json()).toMatchObject({ childProfileVersionUsed: null });
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.context['confirmedChildFacts']).toEqual({});
    expect(JSON.stringify(provider.calls[1]?.context)).not.toContain(draftOnlyNickname);

    const refreshed = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${firstTurn.conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(
      refreshed
        .json<{ turns: Array<{ childProfileVersionUsed: number | null }> }>()
        .turns.map((turn) => turn.childProfileVersionUsed),
    ).toEqual([1, null]);
  });
});

describe('local Alpha ASQ-3 reports', () => {
  const report = Object.freeze({
    questionnaireIntervalMonths: 12,
    assessmentDate: '2026-08-20',
    domains: Object.freeze({
      communication: Object.freeze({ score: 45, result: 'on_schedule' as const }),
      grossMotor: Object.freeze({ score: 32.5, result: 'monitoring' as const }),
      fineMotor: Object.freeze({ score: 50, result: 'on_schedule' as const }),
      problemSolving: Object.freeze({ score: 25, result: 'below_cutoff' as const }),
      personalSocial: Object.freeze({ score: 40, result: 'on_schedule' as const }),
    }),
    notes: '已对照纸质报告逐项复核。',
  }) satisfies LocalPilotAsq3ReportData;
  const sourceBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(20 * 1_024, 0x61),
  ]);

  function uploadPayload(overrides: Readonly<Record<string, unknown>> = {}) {
    return {
      source: {
        fileName: '宝宝 ASQ-3 12月龄.png',
        mimeType: 'image/png',
        dataBase64: sourceBytes.toString('base64'),
      },
      report,
      reviewedAgainstSource: true,
      ...overrides,
    };
  }

  it('supports a shared longitudinal lifecycle and authenticated source download', async () => {
    const reports = new MemoryAsq3Reports();
    const husband = await createAsq3Harness(alphaPrincipal('husband'), reports);
    const wife = await createAsq3Harness(alphaPrincipal('wife'), reports);
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));

    const empty = await husband.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports',
      headers: { ...transportHeaders(false), cookie: husbandCredentials.cookie },
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({
      canEdit: true,
      canConfirm: false,
      canDeactivate: false,
      reports: [],
    });

    const created = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...providerMutationHeaders(husbandCredentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    expect(created.statusCode).toBe(201);
    const createdBody = created.json<{
      reports: Array<{ id: string; version: number; source: Record<string, unknown> }>;
    }>();
    const reportId = createdBody.reports[0]?.id ?? '';
    expect(reportId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(created.json()).toMatchObject({
      canEdit: true,
      canConfirm: false,
      canDeactivate: false,
      reports: [
        {
          id: reportId,
          version: 1,
          status: 'draft',
          report,
          source: {
            fileName: '宝宝 ASQ-3 12月龄.png',
            mimeType: 'image/png',
            sizeBytes: sourceBytes.byteLength,
          },
          confirmedAt: null,
          retiredAt: null,
        },
      ],
    });
    expect(created.body).not.toContain(sourceBytes.toString('base64'));
    expect(reports.createCalls[0]?.reportId).toBe(reportId);
    expect(reports.createCalls[0]?.principal).toEqual(alphaPrincipal('husband'));

    const replayed = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...providerMutationHeaders(husbandCredentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    expect(replayed.statusCode).toBe(201);
    expect(replayed.json<{ reports: Array<{ id: string }> }>().reports).toHaveLength(1);
    expect(replayed.json<{ reports: Array<{ id: string }> }>().reports[0]?.id).toBe(reportId);

    const downloaded = await wife.app.inject({
      method: 'GET',
      url: `/pilot/v1/asq3-reports/${reportId}/source`,
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.headers['content-type']).toBe('image/png');
    expect(downloaded.headers['content-disposition']).toContain(
      'attachment; filename="asq3-report.png"',
    );
    expect(downloaded.headers['content-disposition']).toContain(
      "filename*=UTF-8''%E5%AE%9D%E5%AE%9D%20ASQ-3%2012%E6%9C%88%E9%BE%84.png",
    );
    expect(downloaded.rawPayload).toEqual(sourceBytes);

    const husbandConfirm = await husband.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${reportId}/confirm`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(husbandConfirm.statusCode).toBe(403);

    const confirmed = await wife.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${reportId}/confirm`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toMatchObject({
      canConfirm: true,
      canDeactivate: true,
      reports: [{ id: reportId, version: 2, status: 'confirmed' }],
    });

    const husbandDeactivate = await husband.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${reportId}/deactivate`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(husbandDeactivate.statusCode).toBe(403);

    const deactivated = await wife.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${reportId}/deactivate`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(deactivated.statusCode).toBe(200);
    expect(deactivated.json()).toMatchObject({
      reports: [{ id: reportId, version: 3, status: 'superseded' }],
    });

    const secondKey = Buffer.alloc(32, 41).toString('base64url');
    const second = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...providerMutationHeaders(husbandCredentials),
        'idempotency-key': secondKey,
      },
      payload: uploadPayload({
        report: { ...report, questionnaireIntervalMonths: 14, assessmentDate: '2026-09-01' },
      }),
    });
    const secondReport = second
      .json<{ reports: Array<{ id: string; status: string }> }>()
      .reports.find((entry) => entry.status === 'draft');
    expect(second.statusCode).toBe(201);
    expect(secondReport).toBeDefined();

    const discarded = await husband.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${secondReport?.id ?? ''}/draft`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(discarded.statusCode).toBe(200);
    expect(
      discarded.json<{ reports: Array<{ id: string; version: number; status: string }> }>().reports,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: secondReport?.id, version: 2, status: 'superseded' }),
      ]),
    );
    expect(husband.providerCalls).toHaveLength(0);
    expect(wife.providerCalls).toHaveLength(0);

    await husband.app.close();
    await wife.app.close();
  });

  it('edits structured draft fields without replacing the retained source', async () => {
    const reports = new MemoryAsq3Reports();
    const harness = await createAsq3Harness(alphaPrincipal('wife'), reports);
    const credentials = credentialsFrom(await login(harness.app));
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    const createdReport = created.json<{ reports: Array<{ id: string }> }>().reports[0];
    if (createdReport === undefined) throw new Error('expected ASQ-3 draft');

    const editedReport = {
      ...report,
      assessmentDate: '2026-08-21',
      notes: '仅修正结构化字段，继续沿用原件。',
    };
    const edited = await harness.app.inject({
      method: 'PATCH',
      url: `/pilot/v1/asq3-reports/${createdReport.id}/draft`,
      headers: providerMutationHeaders(credentials),
      payload: {
        expectedVersion: 1,
        report: editedReport,
        reviewedAgainstSource: true,
      },
    });

    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({
      reports: [
        {
          id: createdReport.id,
          version: 2,
          report: editedReport,
          source: {
            fileName: '宝宝 ASQ-3 12月龄.png',
            mimeType: 'image/png',
            sizeBytes: sourceBytes.byteLength,
          },
        },
      ],
    });
    expect(reports.updateCalls).toHaveLength(1);
    expect(reports.updateCalls[0]).not.toHaveProperty('source');

    const createWithoutSource = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 48).toString('base64url'),
      },
      payload: {
        report,
        reviewedAgainstSource: true,
      },
    });
    expect(createWithoutSource.statusCode).toBe(400);
    expect(reports.createCalls).toHaveLength(1);
    await harness.app.close();
  });

  it('requires session, CSRF, idempotency, exact reviewed input, and current versions', async () => {
    const reports = new MemoryAsq3Reports();
    const harness = await createAsq3Harness(alphaPrincipal('wife'), reports);
    const credentials = credentialsFrom(await login(harness.app));
    const headers = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': IDEMPOTENCY_KEY,
    };

    const noSession = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports',
      headers: transportHeaders(false),
    });
    const noCsrf = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...transportHeaders(true),
        cookie: credentials.cookie,
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    const noIdempotency = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: providerMutationHeaders(credentials),
      payload: uploadPayload(),
    });
    const extraField = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers,
      payload: uploadPayload({ report: { ...report, overallConcern: false } }),
    });
    const unreviewed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers,
      payload: uploadPayload({ reviewedAgainstSource: false }),
    });
    const invalidBase64 = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers,
      payload: uploadPayload({
        source: { fileName: 'report.png', mimeType: 'image/png', dataBase64: '%%%%' },
      }),
    });
    const oversizedUtf8Notes = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers,
      payload: uploadPayload({ report: { ...report, notes: '育'.repeat(700) } }),
    });
    const forbiddenNotesControl = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers,
      payload: uploadPayload({
        report: { ...report, notes: '允许换行\n但拒绝制表\t符' },
      }),
    });

    expect(noSession.statusCode).toBe(401);
    expect(noCsrf.statusCode).toBe(403);
    expect(noIdempotency.statusCode).toBe(400);
    expect(extraField.statusCode).toBe(400);
    expect(unreviewed.statusCode).toBe(400);
    expect(invalidBase64.statusCode).toBe(400);
    expect(oversizedUtf8Notes.statusCode).toBe(400);
    expect(forbiddenNotesControl.statusCode).toBe(400);
    expect(reports.createCalls).toHaveLength(0);

    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers,
      payload: uploadPayload({ report: { ...report, notes: '第一行\n第二行' } }),
    });
    const createdReport = created.json<{ reports: Array<{ id: string }> }>().reports[0];
    expect(created.statusCode).toBe(201);
    expect(reports.createCalls).toHaveLength(1);

    const stale = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${createdReport?.id ?? ''}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 2 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({
      code: 'asq3_report_version_conflict',
      message: 'ASQ-3 report changed; reload before saving',
    });

    const malformedId = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/not-a-uuid/source',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    const missingId = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/018f2b6c-7a00-7000-8000-999999999999/source',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(malformedId.statusCode).toBe(404);
    expect(missingId.statusCode).toBe(404);

    reports.createFailure = new LocalPilotAsq3ReportValidationError();
    const rejectedByRepository = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 42).toString('base64url'),
      },
      payload: uploadPayload(),
    });
    expect(rejectedByRepository.statusCode).toBe(400);

    reports.createFailure = new LocalPilotAsq3ReportCapacityError();
    const capacityReached = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 43).toString('base64url'),
      },
      payload: uploadPayload(),
    });
    expect(capacityReached.statusCode).toBe(409);
    expect(capacityReached.json()).toEqual({
      code: 'asq3_report_capacity_reached',
      message: 'ASQ-3 report capacity reached',
    });

    await harness.app.close();
  });

  it('fails closed when a persisted report contains forbidden notes controls', async () => {
    const reports = new MemoryAsq3Reports();
    reports.listOverride = Object.freeze([
      Object.freeze({
        reportId: '018f2b6c-7a00-7000-8000-999999999998',
        version: 1,
        status: 'draft' as const,
        report: Object.freeze({ ...report, notes: 'poisoned\tvalue' }),
        source: Object.freeze({
          filename: 'report.png',
          mediaType: 'image/png' as const,
          byteSize: sourceBytes.byteLength,
        }),
        createdAt: '2026-08-28T00:01:01.000Z',
        updatedAt: '2026-08-28T00:01:01.000Z',
      }) satisfies LocalPilotAsq3Report,
    ]);
    const harness = await createAsq3Harness(alphaPrincipal('wife'), reports);
    const credentials = credentialsFrom(await login(harness.app));

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ code: 'pilot_unavailable', message: 'Pilot is unavailable' });
    await harness.app.close();
  });
});

describe('local Alpha child health exam records', () => {
  const exam = Object.freeze({
    examDate: '2026-08-26',
    ageMonths: 18,
    measurements: Object.freeze({
      heightCm: 86.5,
      weightKg: 12.4,
      headCircumferenceCm: 47.2,
      teethCount: 12,
    }),
    assessment: '生长发育良好，建议继续观察语言表达。',
    followUpDate: '2026-11-26',
  }) satisfies LocalPilotHealthExamData;
  const sourceBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(128, 0x62),
  ]);

  function uploadPayload(overrides: Readonly<Record<string, unknown>> = {}) {
    return {
      source: {
        fileName: '18月龄儿童健康检查.png',
        mimeType: 'image/png',
        dataBase64: sourceBytes.toString('base64'),
      },
      exam,
      reviewedAgainstSource: true,
      ...overrides,
    };
  }

  it('persists an encrypted-source lifecycle shared by both parents', async () => {
    const exams = new MemoryHealthExams();
    const husband = await createHealthExamHarness(alphaPrincipal('husband'), exams);
    const wife = await createHealthExamHarness(alphaPrincipal('wife'), exams);
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));

    const empty = await husband.app.inject({
      method: 'GET',
      url: '/pilot/v1/health-exams',
      headers: { ...transportHeaders(false), cookie: husbandCredentials.cookie },
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({
      canEdit: true,
      canConfirm: false,
      canDeactivate: false,
      reports: [],
    });

    const created = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers: {
        ...providerMutationHeaders(husbandCredentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    expect(created.statusCode, created.body).toBe(201);
    const createdExam = created.json<{ reports: Array<{ id: string }> }>().reports[0];
    if (createdExam === undefined) throw new Error('expected health-exam draft');
    expect(createdExam.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(created.json()).toMatchObject({
      canConfirm: false,
      reports: [
        {
          id: createdExam.id,
          schemaId: 'child-health-exam/v1',
          version: 1,
          status: 'draft',
          exam,
          source: {
            fileName: '18月龄儿童健康检查.png',
            mimeType: 'image/png',
            sizeBytes: sourceBytes.byteLength,
          },
          confirmedAt: null,
          retiredAt: null,
        },
      ],
    });
    expect(created.body).not.toContain(sourceBytes.toString('base64'));

    const editedExam = Object.freeze({
      ...exam,
      measurements: Object.freeze({ ...exam.measurements, heightCm: 87 }),
      assessment: '已对照原件修正身高。',
    });
    const edited = await husband.app.inject({
      method: 'PATCH',
      url: `/pilot/v1/health-exams/${createdExam.id}/draft`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1, exam: editedExam, reviewedAgainstSource: true },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json()).toMatchObject({
      reports: [{ id: createdExam.id, version: 2, status: 'draft', exam: editedExam }],
    });
    expect(exams.updateCalls[0]).not.toHaveProperty('source');

    const downloaded = await wife.app.inject({
      method: 'GET',
      url: `/pilot/v1/health-exams/${createdExam.id}/source`,
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.headers['content-type']).toBe('image/png');
    expect(downloaded.headers['content-disposition']).toContain(
      'attachment; filename="health-exam.png"',
    );
    expect(downloaded.rawPayload).toEqual(sourceBytes);

    const husbandConfirm = await husband.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${createdExam.id}/confirm`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(husbandConfirm.statusCode).toBe(403);

    const confirmed = await wife.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${createdExam.id}/confirm`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(confirmed.json()).toMatchObject({
      canConfirm: true,
      canDeactivate: true,
      reports: [{ id: createdExam.id, version: 3, status: 'confirmed' }],
    });

    const deactivated = await wife.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${createdExam.id}/deactivate`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 3 },
    });
    expect(deactivated.statusCode, deactivated.body).toBe(200);
    expect(deactivated.json()).toMatchObject({
      reports: [{ id: createdExam.id, version: 4, status: 'superseded' }],
    });
    expect(husband.providerCalls).toHaveLength(0);
    expect(wife.providerCalls).toHaveLength(0);

    await husband.app.close();
    await wife.app.close();
  });

  it('requires an exact reviewed record, a source on create, and the current version', async () => {
    const exams = new MemoryHealthExams();
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), exams);
    const credentials = credentialsFrom(await login(harness.app));
    const headers = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': IDEMPOTENCY_KEY,
    };

    const unreviewed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers,
      payload: uploadPayload({ reviewedAgainstSource: false }),
    });
    const noSource = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers,
      payload: { exam, reviewedAgainstSource: true },
    });
    const invalidMeasurement = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers,
      payload: uploadPayload({
        exam: { ...exam, measurements: { ...exam.measurements, weightKg: 0.1 } },
      }),
    });
    expect(unreviewed.statusCode).toBe(400);
    expect(noSource.statusCode).toBe(400);
    expect(invalidMeasurement.statusCode).toBe(400);
    expect(exams.createCalls).toHaveLength(0);

    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers,
      payload: uploadPayload(),
    });
    const examId = created.json<{ reports: Array<{ id: string }> }>().reports[0]?.id ?? '';
    expect(created.statusCode).toBe(201);

    const stale = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${examId}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 2 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({
      code: 'health_exam_version_conflict',
      message: 'Health exam changed; reload before saving',
    });

    const discarded = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}/draft`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(discarded.statusCode, discarded.body).toBe(200);
    expect(discarded.json()).toMatchObject({
      reports: [{ id: examId, version: 2, status: 'superseded' }],
    });
    await harness.app.close();
  });
});

describe('local Alpha ASQ-3 OCR assistance', () => {
  const pngBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(64, 0x61),
  ]);

  function previewPayload(
    source: Readonly<{
      fileName: string;
      mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
      bytes: Uint8Array;
    }> = { fileName: '宝宝 ASQ-3.png', mimeType: 'image/png', bytes: pngBytes },
    cloudDisclosureConsent?: boolean,
    semanticAnalysisConsent?: boolean,
  ) {
    return {
      source: {
        fileName: source.fileName,
        mimeType: source.mimeType,
        dataBase64: Buffer.from(source.bytes).toString('base64'),
      },
      ...(cloudDisclosureConsent === undefined ? {} : { cloudDisclosureConsent }),
      ...(semanticAnalysisConsent === undefined ? {} : { semanticAnalysisConsent }),
    };
  }

  it('exposes sanitized local capabilities and returns transient conservative candidates', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [
        { text: 'ASQ-3 问卷月龄：12个月', confidence: 98, page: 1 },
        { text: '评估日期：2026年9月8日', confidence: 97, page: 1 },
        { text: '沟通 得分：45 符合阶段预期', confidence: 96, page: 2 },
      ],
    });
    const harness = await createOcrHarness(ocr);

    const unauthenticated = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/ocr/status',
      headers: transportHeaders(false),
    });
    expect(unauthenticated.statusCode).toBe(401);

    const credentials = credentialsFrom(await login(harness.app));
    const status = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/ocr/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json()).toEqual({
      provider: {
        id: 'test-local-ocr',
        label: '本地 OCR',
        execution: 'local',
        sourceLeavesDevice: false,
      },
      capabilities: {
        supportedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        maxInputBytes: 8 * 1_024 * 1_024,
        maxPages: 20,
      },
      semanticAnalysis: {
        available: false,
        selectedProvider: null,
        execution: null,
        recognizedTextLeavesDevice: false,
      },
      documentParsing: {
        selectedParser: 'local_pipeline',
        available: true,
        label: '本地 OCR',
        providerId: null,
        model: null,
        execution: 'local',
        sourceLeavesDevice: false,
        supportedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        maxInputBytes: 8 * 1_024 * 1_024,
        fallbackParser: 'local_pipeline',
      },
    });

    const noCsrf = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: { ...transportHeaders(true), cookie: credentials.cookie },
      payload: previewPayload(),
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(ocr.calls).toHaveLength(0);

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(),
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: {
        id: 'test-local-ocr',
        execution: 'local',
        sourceLeavesDevice: false,
      },
      documentParsing: {
        selectedParser: 'local_pipeline',
        appliedParser: 'local_pipeline',
        status: 'applied',
        failureCode: null,
      },
      mapperVersion: 'asq3-ocr-mapper-v2',
      analysisVersion: 'local-document-understanding-v3',
      routing: {
        documentType: 'asq3_report',
        storageTarget: 'asq3_report_draft',
        targetAvailable: true,
      },
      model: { status: 'not_configured', metadata: null, failureCode: null },
      recognizedLineCount: 3,
      candidateCount: 4,
      suggestions: {
        questionnaireIntervalMonths: { status: 'suggested', value: 12 },
        assessmentDate: { status: 'suggested', value: '2026-09-08' },
        domains: {
          communication: {
            score: { status: 'suggested', value: 45 },
            result: { status: 'suggested', value: 'on_schedule' },
          },
        },
      },
    });
    expect(preview.json<{ fieldMappings: unknown[] }>().fieldMappings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'domains.communication.score',
          source: 'deterministic',
          literalVerified: true,
        }),
      ]),
    );
    expect(preview.json<{ missingFields: string[] }>().missingFields).toContain(
      'domains.grossMotor.score',
    );
    expect(preview.body).not.toContain('ASQ-3 问卷月龄');
    expect(preview.body).not.toContain('宝宝 ASQ-3.png');
    expect(preview.body).not.toContain(pngBytes.toString('base64'));
    expect(preview.body).not.toContain('evidenceLineIds');
    expect(preview.body).not.toContain('modelConfidence');
    expect(ocr.calls).toEqual([
      expect.objectContaining({
        classification: 'family_sensitive',
        mimeType: 'image/png',
        timeoutMs: 90_000,
        bytes: new Uint8Array(pngBytes),
      }),
    ]);
    expect(ocr.calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
    await harness.app.close();
  });

  it('uses one selected model to classify variant ASQ-3 labels and returns only grounded mappings', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [
        { text: 'ASQ儿童发展筛查表 12个月', confidence: 98, page: 1 },
        { text: '测查时间 2026年9月8日', confidence: 97, page: 1 },
        { text: '语言表达 45分', confidence: 96, page: 1 },
        { text: '身体移动 30分', confidence: 95, page: 2 },
      ],
    });
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'), undefined, ocr);
    const semanticCalls: Array<Readonly<{ userInput: string; classification: string }>> = [];
    const semanticProvider: GenerationProvider = {
      provider: 'minimax',
      approvedForSensitiveData: true,
      descriptor: Object.freeze({
        provider: 'minimax',
        model: 'MiniMax-M2.1',
        modelVersion: '1',
        region: 'cn',
        retention: 'none',
        approvalPolicyId: 'local-alpha-test',
      }),
      async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
        semanticCalls.push(
          Object.freeze({ userInput: request.userInput, classification: request.classification }),
        );
        const absent = (): Readonly<{ value: null; evidenceLineIds: readonly string[] }> =>
          Object.freeze({ value: null, evidenceLineIds: Object.freeze([]) });
        return {
          value: request.schema.parse({
            schemaVersion: '1',
            documentType: 'asq3_report',
            documentEvidenceLineIds: ['L0001'],
            asq3: {
              questionnaireIntervalMonths: { value: 12, evidenceLineIds: ['L0001'] },
              assessmentDate: { value: '2026-09-08', evidenceLineIds: ['L0002'] },
              domains: {
                communication: {
                  score: { value: 45, evidenceLineIds: ['L0003'] },
                  result: absent(),
                },
                grossMotor: {
                  score: { value: 30, evidenceLineIds: ['L0004'] },
                  result: absent(),
                },
                fineMotor: { score: absent(), result: absent() },
                problemSolving: { score: absent(), result: absent() },
                personalSocial: { score: absent(), result: absent() },
              },
            },
          }),
          metadata: {
            provider: 'minimax',
            model: 'MiniMax-M2.1',
            version: '1',
            region: 'cn',
            retention: 'none',
            latencyMs: 12,
            inputUnits: 100,
            outputUnits: 80,
            correlationId: request.correlationId,
          },
        };
      },
    };
    const bindSelectedProvider = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider')
      .mockResolvedValue(
        Object.freeze({
          binding: Object.freeze({
            providerId: 'minimax',
            configurationId: '018f2b6c-7a00-8000-8000-777777777777',
            model: 'MiniMax-M2.1',
          }),
          generationProvider: semanticProvider,
        }),
      );
    const credentials = credentialsFrom(await login(harness.app));

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(undefined, undefined, true),
    });

    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({
      documentParsing: {
        selectedParser: 'local_pipeline',
        appliedParser: 'local_pipeline',
        status: 'applied',
        failureCode: null,
      },
      routing: {
        documentType: 'asq3_report',
        storageTarget: 'asq3_report_draft',
        targetAvailable: true,
      },
      model: {
        status: 'applied',
        metadata: { provider: 'minimax', model: 'MiniMax-M2.1', region: 'cn' },
        failureCode: null,
      },
      suggestions: {
        questionnaireIntervalMonths: { status: 'suggested', value: 12 },
        assessmentDate: { status: 'suggested', value: '2026-09-08' },
        domains: {
          communication: { score: { status: 'suggested', value: 45 } },
          grossMotor: { score: { status: 'suggested', value: 30 } },
        },
      },
    });
    expect(preview.json<{ fieldMappings: unknown[] }>().fieldMappings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'domains.communication.score',
          source: 'semantic',
          literalVerified: true,
          ocrConfidence: 96,
          locations: [{ page: 1 }],
        }),
        expect.objectContaining({
          field: 'domains.grossMotor.score',
          source: 'agreement',
          literalVerified: true,
          ocrConfidence: 95,
          locations: [{ page: 2 }],
        }),
      ]),
    );
    expect(semanticCalls).toHaveLength(1);
    expect(bindSelectedProvider).toHaveBeenCalledTimes(1);
    expect(semanticCalls[0]).toMatchObject({ classification: 'family_sensitive' });
    expect(semanticCalls[0]?.userInput).toContain('L0003');
    expect(semanticCalls[0]?.userInput).not.toContain('宝宝 ASQ-3.png');
    expect(preview.body).not.toContain('语言表达');
    expect(preview.body).not.toContain('身体移动');
    expect(preview.body).not.toContain('L0001');
    expect(preview.body).not.toContain('evidenceLineIds');
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
  });

  it('previews a child health exam through the versioned business schema without saving it', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [
        { text: '儿童健康检查记录', confidence: 98, page: 1 },
        { text: '记录日期 2026-09-10', confidence: 97, page: 1 },
        { text: '身高 86.5 cm', confidence: 96, page: 1 },
        { text: '体重 12.4 kg', confidence: 95, page: 1 },
        { text: '头围 47.2 cm', confidence: 94, page: 1 },
        { text: '生长发育评价：发育良好', confidence: 93, page: 1 },
      ],
    });
    const harness = await createOcrHarness(ocr);
    const credentials = credentialsFrom(await login(harness.app));

    const status = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/health-exams/processing/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json()).toMatchObject({
      schemaId: 'child-health-exam/v1',
      registryVersion: 'local-business-schema-registry-v1',
      persistenceAvailable: true,
      parsers: [
        { id: 'local_pipeline', available: true },
        { id: 'docling_local', available: false },
      ],
    });

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams/preview',
      headers: providerMutationHeaders(credentials),
      payload: {
        parser: 'local_pipeline',
        source: previewPayload().source,
        semanticAnalysisConsent: false,
      },
    });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: { id: 'test-local-ocr', execution: 'local', sourceLeavesDevice: false },
      documentParsing: {
        selectedParser: 'local_pipeline',
        appliedParser: 'local_pipeline',
        status: 'applied',
        failureCode: null,
      },
      analysisVersion: 'local-health-exam-understanding-v1',
      registryVersion: 'local-business-schema-registry-v1',
      schemaId: 'child-health-exam/v1',
      routing: {
        documentType: 'child_health_exam',
        storageTarget: 'child_health_exam_draft',
        targetAvailable: true,
      },
      model: { status: 'not_configured' },
      candidateCount: 5,
      suggestions: {
        examDate: { status: 'suggested', value: '2026-09-10' },
        measurements: {
          heightCm: { status: 'suggested', value: 86.5 },
          weightKg: { status: 'suggested', value: 12.4 },
          headCircumferenceCm: { status: 'suggested', value: 47.2 },
        },
        assessment: { status: 'suggested', value: '发育良好' },
      },
    });
    expect(preview.body).not.toContain('儿童健康检查记录');
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
  });

  it('extracts once, auto-routes through the unified intake API, and returns review evidence', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [
        { text: '儿童健康检查记录', confidence: 98, page: 1 },
        { text: '检查日期 2026-09-20', confidence: 97, page: 1 },
        { text: '身长 88.5 cm', confidence: 96, page: 1 },
        { text: '体重 12.6 kg', confidence: 95, page: 1 },
        { text: '头围 47.3 cm', confidence: 94, page: 1 },
      ],
    });
    const harness = await createOcrHarness(ocr);
    const credentials = credentialsFrom(await login(harness.app));

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/documents/intake-preview',
      headers: providerMutationHeaders(credentials),
      payload: {
        parser: 'local_pipeline',
        targetDocumentType: 'auto',
        source: previewPayload().source,
        semanticAnalysisConsent: false,
      },
    });

    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: { id: 'test-local-ocr', execution: 'local', sourceLeavesDevice: false },
      documentParsing: {
        selectedParser: 'local_pipeline',
        appliedParser: 'local_pipeline',
        status: 'applied',
        failureCode: null,
      },
      intakeVersion: 'local-document-intake-v1',
      registryVersion: 'local-business-schema-registry-v1',
      stages: ['extract', 'classify', 'map', 'evidence', 'review', 'persist'],
      routing: {
        documentType: 'child_health_exam',
        source: 'deterministic',
        schemaId: 'child-health-exam/v1',
        storageTarget: 'child_health_exam_draft',
        targetAvailable: true,
      },
    });
    expect(preview.json<{ fields: unknown[] }>().fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'measurements.heightCm',
          value: 88.5,
          status: 'suggested',
          evidence: [expect.objectContaining({ text: '身长 88.5 cm', page: 1, confidence: 96 })],
        }),
      ]),
    );
    expect(ocr.calls).toHaveLength(1);
    expect(harness.asq3Reports.createCalls).toHaveLength(0);

    const parserMismatch = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/documents/intake-preview',
      headers: providerMutationHeaders(credentials),
      payload: {
        parser: 'docling_local',
        targetDocumentType: 'auto',
        source: previewPayload().source,
        semanticAnalysisConsent: false,
      },
    });
    expect(parserMismatch.statusCode, parserMismatch.body).toBe(400);
    expect(ocr.calls).toHaveLength(1);
  });

  it('previews a child health exam through Docling RawDocument without invoking OCR', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [{ text: 'this local OCR fallback must not run', confidence: 100, page: 1 }],
    });
    const rawDocument = new TestRawDocumentProvider(doclingHealthRawDocumentResult);
    const harness = await createProviderAdminHarness(
      alphaPrincipal('wife'),
      undefined,
      ocr,
      rawDocument,
    );
    const credentials = credentialsFrom(await login(harness.app));

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams/preview',
      headers: providerMutationHeaders(credentials),
      payload: {
        parser: 'docling_local',
        source: previewPayload().source,
        semanticAnalysisConsent: false,
      },
    });

    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: { id: 'test-raw-document', execution: 'local', sourceLeavesDevice: false },
      documentParsing: {
        selectedParser: 'docling_local',
        appliedParser: 'docling_local',
        status: 'applied',
        failureCode: null,
      },
      routing: {
        documentType: 'child_health_exam',
        storageTarget: 'child_health_exam_draft',
      },
      suggestions: {
        examDate: { status: 'suggested', value: '2026-09-10' },
        measurements: {
          heightCm: { status: 'suggested', value: 86.5 },
          weightKg: { status: 'suggested', value: 12.4 },
          headCircumferenceCm: { status: 'suggested', value: 47.2 },
        },
      },
    });
    expect(rawDocument.calls).toHaveLength(1);
    expect(ocr.calls).toHaveLength(0);
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
  });

  it('runs the selected local Docling parser through RawDocument before ASQ prefill', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [{ text: 'this local OCR fallback must not run', confidence: 100, page: 1 }],
    });
    const rawDocument = new TestRawDocumentProvider();
    const harness = await createProviderAdminHarness(
      alphaPrincipal('wife'),
      undefined,
      ocr,
      rawDocument,
    );
    await harness.providerAdmin.selectDocumentParser('docling_local');
    const credentials = credentialsFrom(await login(harness.app));

    const status = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/ocr/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json()).toMatchObject({
      provider: { id: 'test-local-ocr', execution: 'local', sourceLeavesDevice: false },
      documentParsing: {
        selectedParser: 'docling_local',
        available: true,
        label: '本地 Docling 文档解析',
        providerId: 'docling',
        model: DOCLING_RAW_DOCUMENT_MODEL,
        execution: 'local',
        sourceLeavesDevice: false,
        supportedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        maxInputBytes: 8 * 1_024 * 1_024,
        fallbackParser: 'local_pipeline',
      },
    });

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(),
    });

    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: {
        id: 'test-raw-document',
        label: '本地 Docling 文档解析',
        execution: 'local',
        sourceLeavesDevice: false,
      },
      documentParsing: {
        selectedParser: 'docling_local',
        appliedParser: 'docling_local',
        status: 'applied',
        failureCode: null,
      },
      routing: {
        documentType: 'asq3_report',
        storageTarget: 'asq3_report_draft',
        targetAvailable: true,
      },
      suggestions: {
        questionnaireIntervalMonths: { status: 'suggested', value: 20 },
        assessmentDate: { status: 'suggested', value: '2026-06-08' },
        domains: {
          communication: { score: { status: 'suggested', value: 60 } },
          grossMotor: { score: { status: 'suggested', value: 50 } },
          fineMotor: { score: { status: 'suggested', value: 50 } },
          problemSolving: { score: { status: 'suggested', value: 40 } },
          personalSocial: { score: { status: 'suggested', value: 40 } },
        },
      },
    });
    expect(rawDocument.calls).toEqual([
      expect.objectContaining({
        classification: 'family_sensitive',
        mimeType: 'image/png',
        sourceKind: 'inline_image',
        timeoutMs: 90_000,
        bytes: new Uint8Array(pngBytes),
      }),
    ]);
    expect(rawDocument.calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(ocr.calls).toHaveLength(0);
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
  });

  it('falls back to the existing local OCR pipeline when local Docling is unavailable', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [
        { text: '20个月ASQ-3信息汇总', confidence: 98, page: 1 },
        { text: '完成问卷日期：2026年6月8日', confidence: 97, page: 1 },
        { text: '沟通 60 高于界值', confidence: 96, page: 1 },
      ],
    });
    const rawDocument = new TestRawDocumentProvider();
    rawDocument.failure = new ProviderOperationError(
      'PROVIDER_LOCAL_EXECUTION_FAILED',
      'synthetic private sidecar diagnostic',
      true,
    );
    const harness = await createProviderAdminHarness(
      alphaPrincipal('wife'),
      undefined,
      ocr,
      rawDocument,
    );
    await harness.providerAdmin.selectDocumentParser('docling_local');
    const credentials = credentialsFrom(await login(harness.app));

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(),
    });

    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: { id: 'test-local-ocr', execution: 'local', sourceLeavesDevice: false },
      documentParsing: {
        selectedParser: 'docling_local',
        appliedParser: 'local_pipeline',
        status: 'fallback',
        failureCode: 'PROVIDER_LOCAL_EXECUTION_FAILED',
      },
      suggestions: {
        questionnaireIntervalMonths: { status: 'suggested', value: 20 },
        assessmentDate: { status: 'suggested', value: '2026-06-08' },
        domains: { communication: { score: { status: 'suggested', value: 60 } } },
      },
    });
    expect(rawDocument.calls).toHaveLength(1);
    expect(ocr.calls).toHaveLength(1);
    expect(preview.body).not.toContain('synthetic private sidecar diagnostic');
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
  });

  it('keeps Qwen direct parser fields without invoking OCR or unconsented semantic generation', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [{ text: 'this local fallback must not run', confidence: 100, page: 1 }],
    });
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'), undefined, ocr);
    await harness.providerAdmin.configure({
      providerId: 'qwen',
      ...validProviderConfiguration('qwen'),
    });
    await harness.providerAdmin.select('qwen');
    await harness.providerAdmin.selectDocumentParser('qwen_ocr');
    const parser = new TestDocumentParsingProvider(qwenAsq3ParsingResult());
    const bindDocumentParser = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedDocumentParser')
      .mockResolvedValue(Object.freeze({ parserId: 'qwen_ocr' as const, documentParser: parser }));
    const bindChatProvider = vi.spyOn(
      LocalAlphaProviderAdmin.prototype,
      'bindSelectedGenerationProvider',
    );
    const credentials = credentialsFrom(await login(harness.app));

    const status = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/ocr/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json()).toMatchObject({
      semanticAnalysis: {
        available: true,
        selectedProvider: 'qwen',
        execution: 'cloud',
        recognizedTextLeavesDevice: true,
      },
      documentParsing: {
        selectedParser: 'qwen_ocr',
        available: true,
        label: 'Qwen OCR 文档解析',
        providerId: 'qwen',
        model: LOCAL_ALPHA_QWEN_OCR_MODEL,
        execution: 'cloud',
        sourceLeavesDevice: true,
        supportedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
        maxInputBytes: 8 * 1_024 * 1_024,
        fallbackParser: 'local_pipeline',
      },
    });

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(undefined, true, false),
    });

    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: {
        id: 'qwen-document-ocr',
        label: 'Qwen OCR 文档解析',
        execution: 'cloud',
        sourceLeavesDevice: true,
      },
      documentParsing: {
        selectedParser: 'qwen_ocr',
        appliedParser: 'qwen_ocr',
        status: 'applied',
        failureCode: null,
      },
      routing: {
        documentType: 'asq3_report',
        storageTarget: 'asq3_report_draft',
        targetAvailable: true,
      },
      model: {
        status: 'not_consented',
        metadata: null,
        failureCode: null,
      },
      recognizedLineCount: 7,
      candidateCount: 12,
      suggestions: {
        questionnaireIntervalMonths: { status: 'suggested', value: 20 },
        assessmentDate: { status: 'suggested', value: '2026-06-08' },
        domains: {
          communication: {
            score: { status: 'suggested', value: 60 },
            result: { status: 'suggested', value: 'above_cutoff' },
          },
          grossMotor: { score: { status: 'suggested', value: 50 } },
          fineMotor: { score: { status: 'suggested', value: 50 } },
          problemSolving: { score: { status: 'suggested', value: 40 } },
          personalSocial: { score: { status: 'suggested', value: 40 } },
        },
      },
      missingFields: [],
    });
    const fieldMappings = preview.json<{
      fieldMappings: Array<{ source: string; literalVerified: boolean }>;
    }>().fieldMappings;
    expect(fieldMappings).toHaveLength(12);
    expect(fieldMappings.every(({ source }) => source === 'document_parser')).toBe(true);
    expect(fieldMappings.every(({ literalVerified }) => literalVerified)).toBe(true);
    expect(parser.calls).toEqual([
      expect.objectContaining({
        classification: 'family_sensitive',
        mimeType: 'image/png',
        timeoutMs: 90_000,
        bytes: new Uint8Array(pngBytes),
      }),
    ]);
    expect(parser.calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(bindDocumentParser).toHaveBeenCalledOnce();
    expect(bindChatProvider).not.toHaveBeenCalled();
    expect(ocr.calls).toHaveLength(0);
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
    expect(preview.body).not.toContain('20个月ASQ-3信息汇总');
  });

  it('uses consented semantic matching to route unknown Qwen text and fill synonymous ASQ-3 labels', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [{ text: 'this local fallback must not run', confidence: 100, page: 1 }],
    });
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'), undefined, ocr);
    await harness.providerAdmin.configure({
      providerId: 'qwen',
      ...validProviderConfiguration('qwen'),
    });
    await harness.providerAdmin.select('qwen');
    await harness.providerAdmin.selectDocumentParser('qwen_ocr');

    const recognizedText = [
      '某机构 ASQ 第三版 20月龄发展筛查',
      '语言与表达 45 发展符合预期',
      '身体移动 35 需要关注',
    ].join('\n');
    const baseResult = qwenAsq3ParsingResult();
    const parser = new TestDocumentParsingProvider(
      Object.freeze({
        ...baseResult,
        documentType: Object.freeze({ value: 'unknown', evidence: Object.freeze([]) }),
        recognizedText,
        fields: Object.freeze({
          'domains.grossMotor.score': Object.freeze({
            value: 35,
            evidence: Object.freeze([
              Object.freeze({ text: '身体移动 35 需要关注', page: 1, bbox: null }),
            ]),
          }),
        }),
      }),
    );
    const semantic = syntheticQwenSemanticProvider(
      syntheticAsq3SemanticOutput({
        questionnaireIntervalMonths: semanticField(20, 'L0001'),
        'domains.communication.score': semanticField(45, 'L0002'),
        'domains.communication.result': semanticField('on_schedule', 'L0002'),
      }),
    );
    const bindDocumentParser = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedDocumentParser')
      .mockResolvedValue(Object.freeze({ parserId: 'qwen_ocr' as const, documentParser: parser }));
    const bindSemanticProvider = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider')
      .mockResolvedValue(
        Object.freeze({
          binding: Object.freeze({
            providerId: 'qwen' as const,
            configurationId: '018f2b6c-7a00-8000-8000-888888888888',
            model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
          }),
          generationProvider: semantic.provider,
        }),
      );
    const credentials = credentialsFrom(await login(harness.app));

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(undefined, true, true),
    });

    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: { id: 'qwen-document-ocr', execution: 'cloud', sourceLeavesDevice: true },
      documentParsing: {
        selectedParser: 'qwen_ocr',
        appliedParser: 'qwen_ocr',
        status: 'applied',
        failureCode: null,
      },
      routing: {
        documentType: 'asq3_report',
        storageTarget: 'asq3_report_draft',
        targetAvailable: true,
      },
      model: {
        status: 'applied',
        metadata: {
          provider: 'qwen',
          model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
          region: 'cn-beijing',
        },
        failureCode: null,
      },
      recognizedLineCount: 3,
      candidateCount: 4,
      suggestions: {
        questionnaireIntervalMonths: { status: 'suggested', value: 20 },
        domains: {
          communication: {
            score: { status: 'suggested', value: 45 },
            result: { status: 'suggested', value: 'on_schedule' },
          },
          grossMotor: { score: { status: 'suggested', value: 35 } },
        },
      },
    });
    expect(preview.json<{ fieldMappings: unknown[] }>().fieldMappings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'domains.communication.score',
          source: 'semantic',
          literalVerified: true,
        }),
        expect.objectContaining({
          field: 'domains.grossMotor.score',
          source: 'document_parser',
          literalVerified: true,
        }),
      ]),
    );
    expect(bindDocumentParser).toHaveBeenCalledOnce();
    expect(bindSemanticProvider).toHaveBeenCalledOnce();
    expect(parser.calls).toHaveLength(1);
    expect(semantic.calls).toHaveLength(1);
    expect(semantic.calls[0]).toMatchObject({ classification: 'family_sensitive' });
    expect(semantic.calls[0]?.userInput).toContain('语言与表达 45');
    expect(semantic.calls[0]?.userInput).toContain('身体移动 35');
    expect(ocr.calls).toHaveLength(0);
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
    expect(preview.body).not.toContain('语言与表达');
    expect(preview.body).not.toContain('身体移动');
  });

  it('sends a consented PDF through the selected Qwen native PDF parser without local OCR', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      lines: [{ text: 'this local fallback must not run', confidence: 100, page: 1 }],
    });
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'), undefined, ocr);
    await harness.providerAdmin.configure({
      providerId: 'qwen',
      ...validProviderConfiguration('qwen'),
    });
    await harness.providerAdmin.selectDocumentParser('qwen_ocr');
    const parser = new TestDocumentParsingProvider(qwenAsq3ParsingResult(null));
    const bindDocumentParser = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedDocumentParser')
      .mockResolvedValue(Object.freeze({ parserId: 'qwen_ocr' as const, documentParser: parser }));
    const credentials = credentialsFrom(await login(harness.app));
    const pdfBytes = Buffer.concat([
      Buffer.from('%PDF-1.7\n', 'ascii'),
      Buffer.from('synthetic ASQ-3 report', 'utf8'),
    ]);

    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(
        { fileName: '宝宝 ASQ-3.pdf', mimeType: 'application/pdf', bytes: pdfBytes },
        true,
        false,
      ),
    });

    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({
      provider: { id: 'qwen-document-ocr', execution: 'cloud', sourceLeavesDevice: true },
      documentParsing: {
        selectedParser: 'qwen_ocr',
        appliedParser: 'qwen_ocr',
        status: 'applied',
        failureCode: null,
      },
      routing: { documentType: 'asq3_report', storageTarget: 'asq3_report_draft' },
      candidateCount: 12,
    });
    expect(parser.calls).toEqual([
      expect.objectContaining({
        sourceKind: 'inline_pdf',
        mimeType: 'application/pdf',
        bytes: new Uint8Array(pdfBytes),
        classification: 'family_sensitive',
      }),
    ]);
    expect(bindDocumentParser).toHaveBeenCalledOnce();
    expect(ocr.calls).toHaveLength(0);
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
  });

  it.each([
    {
      label: 'explicit upload consent is absent',
      source: undefined,
      consent: undefined,
      parserFailure: undefined,
      expectedFailureCode: 'DOCUMENT_PARSER_NOT_CONSENTED',
      expectedParserCalls: 0,
    },
    {
      label: 'explicit PDF upload consent is absent',
      source: {
        fileName: '宝宝 ASQ-3.pdf',
        mimeType: 'application/pdf' as const,
        bytes: Buffer.concat([Buffer.from('%PDF-1.7\n', 'ascii'), Buffer.alloc(64, 0x20)]),
      },
      consent: undefined,
      parserFailure: undefined,
      expectedFailureCode: 'DOCUMENT_PARSER_NOT_CONSENTED',
      expectedParserCalls: 0,
    },
    {
      label: 'the inline image exceeds the Qwen parser limit',
      source: {
        fileName: '宝宝 ASQ-3.png',
        mimeType: 'image/png' as const,
        bytes: Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          Buffer.alloc(7 * 1_024 * 1_024 + 1 - 8, 0x61),
        ]),
      },
      consent: true,
      parserFailure: undefined,
      expectedFailureCode: 'PROVIDER_PAYLOAD_TOO_LARGE',
      expectedParserCalls: 0,
    },
    {
      label: 'the selected parser fails for a PDF',
      source: {
        fileName: '宝宝 ASQ-3.pdf',
        mimeType: 'application/pdf' as const,
        bytes: Buffer.concat([Buffer.from('%PDF-1.7\n', 'ascii'), Buffer.alloc(64, 0x20)]),
      },
      consent: true,
      parserFailure: new ProviderOperationError(
        'PROVIDER_TIMEOUT',
        'synthetic upstream diagnostic must stay private',
        true,
      ),
      expectedFailureCode: 'PROVIDER_TIMEOUT',
      expectedParserCalls: 1,
    },
  ])(
    'falls back to local OCR only when $label',
    async ({ source, consent, parserFailure, expectedFailureCode, expectedParserCalls }) => {
      const ocr = new TestOcrProvider({
        execution: 'local',
        supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
        lines: [
          { text: '20个月ASQ-3信息汇总', confidence: 98, page: 1 },
          { text: '完成问卷日期：2026年6月8日', confidence: 97, page: 1 },
          { text: '沟通 60 高于界值', confidence: 96, page: 1 },
        ],
      });
      const harness = await createProviderAdminHarness(alphaPrincipal('wife'), undefined, ocr);
      await harness.providerAdmin.configure({
        providerId: 'qwen',
        ...validProviderConfiguration('qwen'),
      });
      await harness.providerAdmin.select('qwen');
      await harness.providerAdmin.selectDocumentParser('qwen_ocr');
      const parser = new TestDocumentParsingProvider(qwenAsq3ParsingResult());
      parser.failure = parserFailure;
      const semantic = syntheticQwenSemanticProvider(
        syntheticAsq3SemanticOutput({
          questionnaireIntervalMonths: semanticField(20, 'L0001'),
          assessmentDate: semanticField('2026-06-08', 'L0002'),
          'domains.communication.score': semanticField(60, 'L0003'),
          'domains.communication.result': semanticField('on_schedule', 'L0003'),
        }),
      );
      const bindDocumentParser = vi
        .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedDocumentParser')
        .mockResolvedValue(
          Object.freeze({ parserId: 'qwen_ocr' as const, documentParser: parser }),
        );
      const bindChatProvider = vi
        .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider')
        .mockResolvedValue(
          Object.freeze({
            binding: Object.freeze({
              providerId: 'qwen' as const,
              configurationId: '018f2b6c-7a00-8000-8000-999999999999',
              model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
            }),
            generationProvider: semantic.provider,
          }),
        );
      const credentials = credentialsFrom(await login(harness.app));

      const preview = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/asq3-reports/ocr-preview',
        headers: providerMutationHeaders(credentials),
        payload: previewPayload(source, consent, true),
      });

      expect(preview.statusCode).toBe(200);
      expect(preview.json()).toMatchObject({
        provider: {
          id: 'test-local-ocr',
          execution: 'local',
          sourceLeavesDevice: false,
        },
        documentParsing: {
          selectedParser: 'qwen_ocr',
          appliedParser: 'local_pipeline',
          status: 'fallback',
          failureCode: expectedFailureCode,
        },
        model: {
          status: 'applied',
          metadata: {
            provider: 'qwen',
            model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
            region: 'cn-beijing',
          },
          failureCode: null,
        },
        suggestions: {
          questionnaireIntervalMonths: { status: 'suggested', value: 20 },
          assessmentDate: { status: 'suggested', value: '2026-06-08' },
          domains: {
            communication: {
              score: { status: 'suggested', value: 60 },
              result: { status: 'suggested', value: 'above_cutoff' },
            },
          },
        },
      });
      expect(parser.calls).toHaveLength(expectedParserCalls);
      if (expectedParserCalls > 0) {
        expect(parser.calls[0]).toMatchObject({
          sourceKind: source?.mimeType === 'application/pdf' ? 'inline_pdf' : 'inline_image',
          mimeType: source?.mimeType ?? 'image/png',
        });
      }
      expect(bindDocumentParser).toHaveBeenCalledTimes(expectedParserCalls);
      expect(bindChatProvider).toHaveBeenCalledOnce();
      expect(semantic.calls).toHaveLength(1);
      expect(semantic.calls[0]?.userInput).toContain('沟通 60 高于界值');
      expect(ocr.calls).toHaveLength(1);
      expect(ocr.calls[0]?.mimeType).toBe(source?.mimeType ?? 'image/png');
      expect(preview.body).not.toContain('synthetic upstream diagnostic');
      expect(harness.asq3Reports.createCalls).toHaveLength(0);
    },
  );

  it('requires explicit cloud consent and rejects cloud PDF before provider invocation', async () => {
    const ocr = new TestOcrProvider({
      execution: 'cloud',
      supportedMimeTypes: ['image/jpeg', 'image/png'],
      lines: [{ text: '沟通 得分 45', confidence: 95 }],
    });
    const harness = await createOcrHarness(ocr);
    const credentials = credentialsFrom(await login(harness.app));

    for (const consent of [undefined, false] as const) {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/asq3-reports/ocr-preview',
        headers: providerMutationHeaders(credentials),
        payload: previewPayload(undefined, consent),
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        code: 'ocr_disclosure_consent_required',
        message: 'Cloud OCR requires explicit disclosure consent',
      });
    }
    expect(ocr.calls).toHaveLength(0);

    const approved = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(undefined, true),
    });
    expect(approved.statusCode).toBe(200);
    expect(ocr.calls).toHaveLength(1);

    const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.7\n', 'ascii'), Buffer.alloc(64, 0x20)]);
    const pdf = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(
        { fileName: '宝宝 ASQ-3.pdf', mimeType: 'application/pdf', bytes: pdfBytes },
        true,
      ),
    });
    expect(pdf.statusCode).toBe(400);
    expect(pdf.json()).toEqual({
      code: 'ocr_pdf_unsupported',
      message: 'Cloud OCR supports JPEG and PNG only',
    });
    expect(ocr.calls).toHaveLength(1);
    await harness.app.close();
  });

  it('maps local and provider failures to fixed content-free OCR outcomes', async () => {
    const ocr = new TestOcrProvider({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
    });
    const harness = await createOcrHarness(ocr);
    const credentials = credentialsFrom(await login(harness.app));

    ocr.failure = new ProviderOperationError(
      'PROVIDER_CAPABILITY_UNAVAILABLE',
      'diagnostic /private/path',
      false,
    );
    const unavailable = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(),
    });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json()).toEqual({
      code: 'ocr_local_unavailable',
      message: 'OCR is temporarily unavailable',
    });
    expect(unavailable.body).not.toContain('/private/path');

    ocr.failure = new ProviderOperationError(
      'PROVIDER_PAGE_LIMIT_EXCEEDED',
      'document has secret page count',
      false,
    );
    const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.7\n', 'ascii'), Buffer.alloc(64, 0x20)]);
    const pageLimit = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload({
        fileName: '宝宝 ASQ-3.pdf',
        mimeType: 'application/pdf',
        bytes: pdfBytes,
      }),
    });
    expect(pageLimit.statusCode).toBe(400);
    expect(pageLimit.json()).toEqual({
      code: 'ocr_pdf_limit_exceeded',
      message: 'PDF exceeds the local OCR page limit',
    });
    expect(pageLimit.body).not.toContain('secret page count');
    await harness.app.close();
  });

  it('keeps OCR routes absent when the Alpha composition has no selected adapter', async () => {
    const harness = await createAsq3Harness(alphaPrincipal('wife'), new MemoryAsq3Reports());
    const credentials = credentialsFrom(await login(harness.app));
    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/ocr/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'not_found', message: 'Resource not found' });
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
  selectedDocumentParser: 'local_pipeline' | 'docling_local' | 'qwen_ocr';
  canManage: boolean;
  providers: ReadonlyArray<
    Readonly<{ id: string; configured: boolean; selected: boolean; model: string }>
  >;
  documentParsers: ReadonlyArray<
    Readonly<{
      id: 'local_pipeline' | 'docling_local' | 'qwen_ocr';
      selected: boolean;
      available: boolean;
      providerId: 'docling' | 'qwen' | null;
      model: typeof LOCAL_ALPHA_DOCLING_MODEL | typeof LOCAL_ALPHA_QWEN_OCR_MODEL | null;
      execution: 'local' | 'cloud';
      sourceLeavesDevice: boolean;
    }>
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
    asq3Reports: proof.runtimeDatabase.asq3Reports,
    healthExams: proof.runtimeDatabase.healthExams,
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
    asq3Reports: proof.runtimeDatabase.asq3Reports,
    healthExams: proof.runtimeDatabase.healthExams,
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

async function createAsq3Harness(principal: LocalPilotPrincipal, asq3Reports: MemoryAsq3Reports) {
  const repository = new MemoryTurns();
  const profiles = new MemoryChildProfiles();
  const proof = await registeredProofConsumer(principal, repository, profiles, asq3Reports);
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(principal.memberId.endsWith('62') ? 36 : 37),
  });
  const provider = approvedAlphaProvider();
  const conversation = new LocalRealTextAlphaConversation({
    turns: repository,
    childProfiles: profiles,
    asq3Reports,
    healthExams: proof.runtimeDatabase.healthExams,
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
  return { app, asq3Reports, providerCalls: provider.calls };
}

async function createHealthExamHarness(
  principal: LocalPilotPrincipal,
  healthExams: MemoryHealthExams,
) {
  const repository = new MemoryTurns();
  const profiles = new MemoryChildProfiles();
  const asq3Reports = new MemoryAsq3Reports();
  const proof = await registeredProofConsumer(
    principal,
    repository,
    profiles,
    asq3Reports,
    healthExams,
  );
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(principal.memberId.endsWith('62') ? 46 : 47),
  });
  const provider = approvedAlphaProvider();
  const conversation = new LocalRealTextAlphaConversation({
    turns: repository,
    childProfiles: profiles,
    asq3Reports,
    healthExams,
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
  return { app, healthExams, providerCalls: provider.calls };
}

async function createOcrHarness(ocrProvider: OcrProvider) {
  const principal = alphaPrincipal('wife');
  const repository = new MemoryTurns();
  const profiles = new MemoryChildProfiles();
  const asq3Reports = new MemoryAsq3Reports();
  const proof = await registeredProofConsumer(principal, repository, profiles, asq3Reports);
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(38),
  });
  const generation = approvedAlphaProvider();
  const conversation = new LocalRealTextAlphaConversation({
    turns: repository,
    childProfiles: profiles,
    asq3Reports,
    healthExams: proof.runtimeDatabase.healthExams,
    generationProvider: generation.provider,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
  });
  const app = await buildLocalPilotRealTextAlphaKernel(
    {
      audience: AUDIENCE,
      proofConsumer: proof.consumer,
      sessionCodec,
      requestIdDeriver: requestIdDeriver(),
      runtimeDatabase: proof.runtimeDatabase,
    },
    conversation,
    undefined,
    ocrProvider,
  );
  APP_PROOFS.set(app, proof.proof);
  return { app, asq3Reports };
}

async function createProviderAdminHarness(
  principal: LocalPilotPrincipal,
  profiles = new MemoryChildProfiles(),
  ocrProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
) {
  const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-provider-admin-routes-')));
  const repository = new MemoryTurns();
  const asq3Reports = new MemoryAsq3Reports();
  let providerAdmin: LocalAlphaProviderAdmin | undefined;
  try {
    const proof = await registeredProofConsumer(principal, repository, profiles, asq3Reports);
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
      asq3Reports: proof.runtimeDatabase.asq3Reports,
      healthExams: proof.runtimeDatabase.healthExams,
      generationProvider: providerAdmin,
      knowledgeProvider: providerAdmin,
      includeRecentProviderContext: false,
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
      providerAdmin,
      ocrProvider,
      undefined,
      rawDocumentProvider,
    );
    APP_PROOFS.set(app, proof.proof);
    PROVIDER_ADMIN_TEST_RESOURCES.add({ app, temporaryRoot });
    return { app, providerAdmin, repository, conversation, profiles, asq3Reports };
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
  const calls: Array<
    Readonly<{
      classification: string;
      userInput: string;
      context: Readonly<Record<string, unknown>>;
    }>
  > = [];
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
      calls.push({
        classification: request.classification,
        userInput: request.userInput,
        context: request.context,
      });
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

type TestOcrLine = Readonly<{ text: string; confidence?: number; page?: number }>;

class TestOcrProvider implements OcrProvider {
  readonly provider: string;
  readonly approvedForSensitiveData = true;
  readonly capabilities: OcrProvider['capabilities'];
  readonly calls: Array<
    Readonly<{
      classification: string;
      mimeType: string;
      timeoutMs: number;
      signal: AbortSignal | undefined;
      bytes: Uint8Array;
    }>
  > = [];
  failure: Error | undefined;
  readonly #lines: readonly TestOcrLine[];

  constructor(
    options: Readonly<{
      execution: 'local' | 'cloud';
      supportedMimeTypes: OcrProvider['capabilities']['supportedMimeTypes'];
      lines?: readonly TestOcrLine[];
    }>,
  ) {
    this.provider = options.execution === 'local' ? 'test-local-ocr' : 'test-cloud-ocr';
    this.capabilities = Object.freeze({
      execution: options.execution,
      supportedMimeTypes: Object.freeze([...options.supportedMimeTypes]),
      maxInputBytes: 10 * 1_024 * 1_024,
      maxPages: options.execution === 'local' ? 20 : 1,
      ...(options.execution === 'local' ? { pdfRasterDpi: 200 } : {}),
      coordinateSpace: options.execution === 'local' ? 'normalized-top-left' : 'pixel-top-left',
      requiresCredentials: options.execution === 'cloud',
      sourceLeavesDevice: options.execution === 'cloud',
    });
    this.#lines = options.lines ?? [];
  }

  async recognize(request: OcrRequest) {
    this.calls.push(
      Object.freeze({
        classification: request.classification,
        mimeType: request.mimeType,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        bytes: new Uint8Array(request.image),
      }),
    );
    if (this.failure !== undefined) throw this.failure;
    return Object.freeze({
      text: this.#lines.map((line) => line.text).join('\n'),
      words: Object.freeze(
        this.#lines.map((line) =>
          Object.freeze({
            text: line.text,
            ...(line.confidence === undefined ? {} : { confidence: line.confidence }),
            polygon: Object.freeze([
              Object.freeze({ x: 0.1, y: 0.1 }),
              Object.freeze({ x: 0.9, y: 0.1 }),
              Object.freeze({ x: 0.9, y: 0.2 }),
              Object.freeze({ x: 0.1, y: 0.2 }),
            ]),
            ...(line.page === undefined ? {} : { page: line.page }),
          }),
        ),
      ),
      metadata: Object.freeze({
        provider: this.provider,
        model: 'fixture',
        version: '1',
        region: this.capabilities.execution === 'local' ? 'local-device' : 'test-region',
        retention: 'none',
        latencyMs: 1,
        correlationId: request.correlationId,
      }),
    });
  }
}

class TestRawDocumentProvider implements RawDocumentProvider {
  readonly provider = 'test-raw-document';
  readonly approvedForSensitiveData = true;
  readonly capabilities = Object.freeze({
    execution: 'local' as const,
    supportedMimeTypes: Object.freeze(['application/pdf', 'image/jpeg', 'image/png'] as const),
    maxInputBytes: 8 * 1_024 * 1_024,
    maxPages: 20,
    coordinateSpace: 'normalized-top-left' as const,
    requiresCredentials: false,
    sourceLeavesDevice: false,
  });
  readonly calls: Array<
    Readonly<{
      classification: string;
      mimeType: string;
      timeoutMs: number;
      signal: AbortSignal | undefined;
      sourceKind: 'inline_image' | 'inline_pdf';
      bytes: Uint8Array;
    }>
  > = [];
  failure: Error | undefined;
  readonly #resultFactory: (request: RawDocumentRequest) => RawDocumentResult;

  constructor(resultFactory = doclingAsq3RawDocumentResult) {
    this.#resultFactory = resultFactory;
  }

  async parse(request: RawDocumentRequest): Promise<RawDocumentResult> {
    this.calls.push(
      Object.freeze({
        classification: request.classification,
        mimeType: request.source.mimeType,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        sourceKind: request.source.kind,
        bytes: Uint8Array.from(request.source.bytes),
      }),
    );
    if (this.failure !== undefined) throw this.failure;
    return this.#resultFactory(request);
  }
}

function doclingAsq3RawDocumentResult(request: RawDocumentRequest): RawDocumentResult {
  const rows = [
    ['能区', '得分', '结果'],
    ['沟通', '60', '高于界值'],
    ['粗大动作', '50', '高于界值'],
    ['精细动作', '50', '高于界值'],
    ['解决问题', '40', '高于界值'],
    ['个人-社会', '40', '高于界值'],
  ] as const;
  return Object.freeze({
    document: Object.freeze({
      schemaVersion: '1' as const,
      source: Object.freeze({
        mimeType: request.source.mimeType,
        byteLength: request.source.bytes.byteLength,
      }),
      text: ['20个月ASQ-3信息汇总', '完成问卷日期：2026年6月8日', ...rows.flat()].join('\n'),
      pages: Object.freeze([
        Object.freeze({ number: 1, width: 1_000, height: 1_400, unit: 'pixel' as const }),
      ]),
      elements: Object.freeze([
        Object.freeze({
          id: 'text-title',
          kind: 'text' as const,
          role: 'title' as const,
          text: '20个月ASQ-3信息汇总',
          confidence: null,
          locations: Object.freeze([]),
        }),
        Object.freeze({
          id: 'text-date',
          kind: 'text' as const,
          role: 'key_value' as const,
          text: '完成问卷日期：2026年6月8日',
          confidence: null,
          locations: Object.freeze([]),
        }),
        Object.freeze({
          id: 'table-scores',
          kind: 'table' as const,
          rowCount: rows.length,
          columnCount: 3,
          caption: null,
          locations: Object.freeze([]),
          cells: Object.freeze(
            rows.flatMap((row, rowIndex) =>
              row.map((text, columnIndex) =>
                Object.freeze({
                  id: `cell-${String(rowIndex + 1).padStart(2, '0')}-${String(columnIndex + 1).padStart(2, '0')}`,
                  row: rowIndex,
                  column: columnIndex,
                  rowSpan: 1,
                  columnSpan: 1,
                  text,
                  columnHeader: rowIndex === 0,
                  rowHeader: columnIndex === 0 && rowIndex > 0,
                  rowSection: false,
                  confidence: null,
                  locations: Object.freeze([]),
                }),
              ),
            ),
          ),
        }),
      ]),
    }),
    metadata: Object.freeze({
      provider: 'test-raw-document',
      model: DOCLING_RAW_DOCUMENT_MODEL,
      version: '2.64.0',
      region: 'local-device',
      retention: 'none',
      latencyMs: 1,
      inputUnits: request.source.bytes.byteLength,
      correlationId: request.correlationId,
    }),
  });
}

function doclingHealthRawDocumentResult(request: RawDocumentRequest): RawDocumentResult {
  const rows = [
    ['项目', '数值', '单位'],
    ['记录日期', '2026-09-10', '-'],
    ['卧位身长', '86.5', 'cm'],
    ['裸重', '12.4', 'kg'],
    ['头围', '47.2', 'cm'],
  ] as const;
  return Object.freeze({
    document: Object.freeze({
      schemaVersion: '1' as const,
      source: Object.freeze({
        mimeType: request.source.mimeType,
        byteLength: request.source.bytes.byteLength,
      }),
      text: ['儿童健康检查记录', ...rows.flat()].join('\n'),
      pages: Object.freeze([
        Object.freeze({ number: 1, width: 1_000, height: 1_400, unit: 'pixel' as const }),
      ]),
      elements: Object.freeze([
        Object.freeze({
          id: 'text-health-title',
          kind: 'text' as const,
          role: 'title' as const,
          text: '儿童健康检查记录',
          confidence: null,
          locations: Object.freeze([]),
        }),
        Object.freeze({
          id: 'table-health',
          kind: 'table' as const,
          rowCount: rows.length,
          columnCount: 3,
          caption: null,
          locations: Object.freeze([]),
          cells: Object.freeze(
            rows.flatMap((row, rowIndex) =>
              row.map((text, columnIndex) =>
                Object.freeze({
                  id: `cell-health-${String(rowIndex + 1).padStart(2, '0')}-${String(columnIndex + 1).padStart(2, '0')}`,
                  row: rowIndex,
                  column: columnIndex,
                  rowSpan: 1,
                  columnSpan: 1,
                  text,
                  columnHeader: rowIndex === 0,
                  rowHeader: columnIndex === 0 && rowIndex > 0,
                  rowSection: false,
                  confidence: null,
                  locations: Object.freeze([]),
                }),
              ),
            ),
          ),
        }),
      ]),
    }),
    metadata: Object.freeze({
      provider: 'test-raw-document',
      model: DOCLING_RAW_DOCUMENT_MODEL,
      version: '2.64.0',
      region: 'local-device',
      retention: 'none',
      latencyMs: 1,
      inputUnits: request.source.bytes.byteLength,
      correlationId: request.correlationId,
    }),
  });
}

class TestDocumentParsingProvider implements DocumentParsingProvider {
  readonly provider = 'qwen-document-ocr';
  readonly approvedForSensitiveData = true;
  readonly descriptor = Object.freeze({
    provider: 'qwen-document-ocr',
    model: LOCAL_ALPHA_QWEN_OCR_MODEL,
    modelVersion: LOCAL_ALPHA_QWEN_OCR_MODEL,
    region: 'cn-beijing',
    retention: 'none',
    approvalPolicyId: 'synthetic-qwen-document-parser-test',
  });
  readonly capabilities = Object.freeze({
    execution: 'cloud' as const,
    inlineMimeTypes: Object.freeze(['image/jpeg', 'image/png', 'application/pdf'] as const),
    remoteMimeTypes: Object.freeze([] as const),
    maxInlineBytes: 8 * 1_024 * 1_024,
    maxRemoteBytes: 0,
    maxPages: 10,
    coordinateSpace: 'unavailable' as const,
    requiresCredentials: true as const,
    sourceLeavesDevice: true as const,
  });
  readonly calls: Array<
    Readonly<{
      classification: string;
      mimeType: string;
      timeoutMs: number;
      signal: AbortSignal | undefined;
      sourceKind: 'inline_image' | 'inline_pdf';
      bytes: Uint8Array;
    }>
  > = [];
  failure: Error | undefined;
  readonly #result: DocumentParsingResult;

  constructor(result: DocumentParsingResult) {
    this.#result = result;
  }

  async parse(request: DocumentParsingRequest): Promise<DocumentParsingResult> {
    if (request.source.kind !== 'inline_image' && request.source.kind !== 'inline_pdf') {
      throw new Error('Synthetic document parser expects an inline source');
    }
    this.calls.push(
      Object.freeze({
        classification: request.classification,
        mimeType: request.source.mimeType,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        sourceKind: request.source.kind,
        bytes: new Uint8Array(request.source.bytes),
      }),
    );
    if (this.failure !== undefined) throw this.failure;
    return this.#result;
  }
}

function qwenAsq3ParsingResult(page: 1 | null = 1): DocumentParsingResult {
  const recognizedText = [
    '20个月ASQ-3信息汇总',
    '完成问卷日期：2026年6月8日',
    '沟通 60 高于界值',
    '粗大动作 50 高于界值',
    '精细动作 50 高于界值',
    '解决问题 40 高于界值',
    '个人-社会 40 高于界值',
  ].join('\n');
  const evidence = (text: string) => Object.freeze([Object.freeze({ text, page, bbox: null })]);
  const resultField = (text: string, value: string | number) =>
    Object.freeze({ value, evidence: evidence(text) });

  return Object.freeze({
    documentType: Object.freeze({
      value: 'asq3_report',
      evidence: evidence('20个月ASQ-3信息汇总'),
    }),
    recognizedText,
    fields: Object.freeze({
      questionnaireIntervalMonths: resultField('20个月ASQ-3信息汇总', 20),
      assessmentDate: resultField('完成问卷日期：2026年6月8日', '2026-06-08'),
      'domains.communication.score': resultField('沟通 60 高于界值', 60),
      'domains.communication.result': resultField('沟通 60 高于界值', 'above_cutoff'),
      'domains.grossMotor.score': resultField('粗大动作 50 高于界值', 50),
      'domains.grossMotor.result': resultField('粗大动作 50 高于界值', 'above_cutoff'),
      'domains.fineMotor.score': resultField('精细动作 50 高于界值', 50),
      'domains.fineMotor.result': resultField('精细动作 50 高于界值', 'above_cutoff'),
      'domains.problemSolving.score': resultField('解决问题 40 高于界值', 40),
      'domains.problemSolving.result': resultField('解决问题 40 高于界值', 'above_cutoff'),
      'domains.personalSocial.score': resultField('个人-社会 40 高于界值', 40),
      'domains.personalSocial.result': resultField('个人-社会 40 高于界值', 'above_cutoff'),
    }),
    metadata: Object.freeze({
      provider: 'qwen-document-ocr',
      model: LOCAL_ALPHA_QWEN_OCR_MODEL,
      version: LOCAL_ALPHA_QWEN_OCR_MODEL,
      region: 'cn-beijing',
      retention: 'none',
      latencyMs: 12,
      inputUnits: 1,
      outputUnits: 12,
      correlationId: 'synthetic-qwen-document-parser-result',
    }),
  });
}

type SyntheticSemanticField = Readonly<{
  value: string | number | null;
  evidenceLineIds: readonly string[];
}>;

function semanticField(
  value: string | number | null,
  ...evidenceLineIds: string[]
): SyntheticSemanticField {
  return Object.freeze({ value, evidenceLineIds: Object.freeze(evidenceLineIds) });
}

function syntheticAsq3SemanticOutput(
  fields: Readonly<Record<string, SyntheticSemanticField>>,
  documentEvidenceLineIds: readonly string[] = ['L0001'],
) {
  const absent = (): SyntheticSemanticField => semanticField(null);
  const field = (path: string): SyntheticSemanticField => fields[path] ?? absent();
  return Object.freeze({
    schemaVersion: '1',
    documentType: 'asq3_report',
    documentEvidenceLineIds: Object.freeze([...documentEvidenceLineIds]),
    asq3: Object.freeze({
      questionnaireIntervalMonths: field('questionnaireIntervalMonths'),
      assessmentDate: field('assessmentDate'),
      domains: Object.freeze({
        communication: Object.freeze({
          score: field('domains.communication.score'),
          result: field('domains.communication.result'),
        }),
        grossMotor: Object.freeze({
          score: field('domains.grossMotor.score'),
          result: field('domains.grossMotor.result'),
        }),
        fineMotor: Object.freeze({
          score: field('domains.fineMotor.score'),
          result: field('domains.fineMotor.result'),
        }),
        problemSolving: Object.freeze({
          score: field('domains.problemSolving.score'),
          result: field('domains.problemSolving.result'),
        }),
        personalSocial: Object.freeze({
          score: field('domains.personalSocial.score'),
          result: field('domains.personalSocial.result'),
        }),
      }),
    }),
  });
}

function syntheticQwenSemanticProvider(output: unknown): Readonly<{
  provider: GenerationProvider;
  calls: Array<Readonly<{ userInput: string; classification: string }>>;
}> {
  const calls: Array<Readonly<{ userInput: string; classification: string }>> = [];
  const model = LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel;
  const provider: GenerationProvider = {
    provider: 'qwen',
    approvedForSensitiveData: true,
    descriptor: Object.freeze({
      provider: 'qwen',
      model,
      modelVersion: model,
      region: 'cn-beijing',
      retention: 'none',
      approvalPolicyId: 'synthetic-qwen-semantic-test',
    }),
    async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
      calls.push(
        Object.freeze({ userInput: request.userInput, classification: request.classification }),
      );
      return Object.freeze({
        value: request.schema.parse(output),
        metadata: Object.freeze({
          provider: 'qwen',
          model,
          version: model,
          region: 'cn-beijing',
          retention: 'none',
          latencyMs: 7,
          inputUnits: 40,
          outputUnits: 20,
          correlationId: request.correlationId,
        }),
      });
    },
  };
  return Object.freeze({ provider, calls });
}

class MemoryAsq3Reports {
  readonly createCalls: CreateLocalPilotAsq3ReportDraftInput[] = [];
  readonly updateCalls: Array<
    Readonly<{
      principal: LocalPilotPrincipal;
      reportId: string;
      expectedVersion: number;
      report: LocalPilotAsq3ReportData;
      source?: Readonly<{
        filename: string;
        mediaType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>;
    }>
  > = [];
  createFailure: Error | undefined;
  listOverride: readonly LocalPilotAsq3Report[] | undefined;
  readonly #entries = new Map<
    string,
    Readonly<{
      householdId: string;
      report: LocalPilotAsq3Report;
      bytes: Uint8Array;
    }>
  >();
  #clock = 0;

  async list(
    input: ListLocalPilotAsq3ReportsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotAsq3Report[]> {
    signal?.throwIfAborted();
    if (this.listOverride !== undefined) return this.listOverride;
    return Object.freeze(
      [...this.#entries.values()]
        .filter((entry) => entry.householdId === input.principal.householdId)
        .map((entry) => entry.report)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
    );
  }

  async getConfirmedExact(
    input: Readonly<{ principal: LocalPilotPrincipal; reportId: string; version: number }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report | undefined> {
    signal?.throwIfAborted();
    const entry = this.#entries.get(input.reportId);
    return entry !== undefined &&
      entry.householdId === input.principal.householdId &&
      entry.report.status === 'confirmed' &&
      entry.report.version === input.version
      ? entry.report
      : undefined;
  }

  async createDraft(
    input: CreateLocalPilotAsq3ReportDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    signal?.throwIfAborted();
    this.createCalls.push(input);
    if (this.createFailure !== undefined) throw this.createFailure;
    const existing = this.#entries.get(input.reportId);
    if (existing !== undefined) {
      const exactReplay =
        existing.householdId === input.principal.householdId &&
        JSON.stringify(existing.report.report) === JSON.stringify(input.report) &&
        existing.report.source.filename === input.source.filename &&
        existing.report.source.mediaType === input.source.mediaType &&
        existing.bytes.byteLength === input.source.bytes.byteLength &&
        existing.bytes.every((byte, index) => byte === input.source.bytes[index]);
      if (!exactReplay) throw new LocalPilotAsq3ReportVersionConflictError();
      return existing.report;
    }
    const createdAt = this.#timestamp();
    const report = Object.freeze({
      reportId: input.reportId,
      version: 1,
      status: 'draft' as const,
      report: input.report,
      source: Object.freeze({
        filename: input.source.filename,
        mediaType: input.source.mediaType,
        byteSize: input.source.bytes.byteLength,
      }),
      createdAt,
      updatedAt: createdAt,
    }) satisfies LocalPilotAsq3Report;
    this.#entries.set(
      input.reportId,
      Object.freeze({
        householdId: input.principal.householdId,
        report,
        bytes: new Uint8Array(input.source.bytes),
      }),
    );
    return report;
  }

  async updateDraft(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      reportId: string;
      expectedVersion: number;
      report: LocalPilotAsq3ReportData;
      source?: Readonly<{
        filename: string;
        mediaType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    signal?.throwIfAborted();
    this.updateCalls.push(input);
    const entry = this.#requiredEntry({
      principal: input.principal,
      reportId: input.reportId,
      expectedVersion: input.expectedVersion,
    });
    if (entry.report.status !== 'draft') throw new LocalPilotAsq3ReportVersionConflictError();
    const updatedAt = this.#timestamp();
    const report = Object.freeze({
      ...entry.report,
      version: entry.report.version + 1,
      report: input.report,
      source:
        input.source === undefined
          ? entry.report.source
          : Object.freeze({
              filename: input.source.filename,
              mediaType: input.source.mediaType,
              byteSize: input.source.bytes.byteLength,
            }),
      updatedAt,
    }) satisfies LocalPilotAsq3Report;
    this.#entries.set(
      input.reportId,
      Object.freeze({
        householdId: input.principal.householdId,
        report,
        bytes: input.source === undefined ? entry.bytes : new Uint8Array(input.source.bytes),
      }),
    );
    return report;
  }

  async confirmDraft(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotAsq3ReportAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    if (entry.report.status !== 'draft') throw new LocalPilotAsq3ReportVersionConflictError();
    const confirmedAt = this.#timestamp();
    const report = Object.freeze({
      ...entry.report,
      version: entry.report.version + 1,
      status: 'confirmed' as const,
      updatedAt: confirmedAt,
      confirmedAt,
    }) satisfies LocalPilotAsq3Report;
    this.#replace(entry, report);
    return report;
  }

  async discardDraft(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    signal?.throwIfAborted();
    const entry = this.#requiredEntry(input);
    if (entry.report.status !== 'draft') throw new LocalPilotAsq3ReportVersionConflictError();
    const retiredAt = this.#timestamp();
    const report = Object.freeze({
      ...entry.report,
      version: entry.report.version + 1,
      status: 'superseded' as const,
      updatedAt: retiredAt,
      retiredAt,
      retirementReason: 'discarded_draft' as const,
    }) satisfies LocalPilotAsq3Report;
    this.#replace(entry, report);
    return report;
  }

  async deactivateConfirmed(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotAsq3ReportAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    if (entry.report.status !== 'confirmed') {
      throw new LocalPilotAsq3ReportVersionConflictError();
    }
    const retiredAt = this.#timestamp();
    const report = Object.freeze({
      ...entry.report,
      version: entry.report.version + 1,
      status: 'superseded' as const,
      updatedAt: retiredAt,
      retiredAt,
      retirementReason: 'deactivated_confirmed' as const,
    }) satisfies LocalPilotAsq3Report;
    this.#replace(entry, report);
    return report;
  }

  async getSource(
    input: GetLocalPilotAsq3ReportSourceInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3ReportSource> {
    signal?.throwIfAborted();
    const entry = this.#entries.get(input.reportId);
    if (entry === undefined || entry.householdId !== input.principal.householdId) {
      throw new LocalPilotAsq3ReportNotFoundError();
    }
    return Object.freeze({
      reportId: entry.report.reportId,
      version: entry.report.version,
      filename: entry.report.source.filename,
      mediaType: entry.report.source.mediaType,
      byteSize: entry.report.source.byteSize,
      bytes: new Uint8Array(entry.bytes),
    });
  }

  #requiredEntry(input: LocalPilotAsq3ReportLifecycleInput) {
    const entry = this.#entries.get(input.reportId);
    if (entry === undefined || entry.householdId !== input.principal.householdId) {
      throw new LocalPilotAsq3ReportNotFoundError();
    }
    if (entry.report.version !== input.expectedVersion) {
      throw new LocalPilotAsq3ReportVersionConflictError();
    }
    return entry;
  }

  #replace(
    entry: Readonly<{ householdId: string; report: LocalPilotAsq3Report; bytes: Uint8Array }>,
    report: LocalPilotAsq3Report,
  ): void {
    this.#entries.set(
      report.reportId,
      Object.freeze({ householdId: entry.householdId, report, bytes: entry.bytes }),
    );
  }

  #timestamp(): string {
    this.#clock += 1;
    return new Date(Date.UTC(2026, 7, 28, 0, 1, this.#clock)).toISOString();
  }
}

class MemoryHealthExams {
  readonly createCalls: CreateLocalPilotHealthExamDraftInput[] = [];
  readonly updateCalls: Array<
    Readonly<{
      principal: LocalPilotPrincipal;
      examId: string;
      expectedVersion: number;
      exam: LocalPilotHealthExamData;
      source?: Readonly<{
        filename: string;
        mediaType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>;
    }>
  > = [];
  readonly #entries = new Map<
    string,
    Readonly<{ householdId: string; exam: LocalPilotHealthExam; bytes: Uint8Array }>
  >();
  #clock = 0;

  async list(
    input: ListLocalPilotHealthExamsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotHealthExam[]> {
    signal?.throwIfAborted();
    return Object.freeze(
      [...this.#entries.values()]
        .filter((entry) => entry.householdId === input.principal.householdId)
        .map((entry) => entry.exam)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
    );
  }

  async getLatestConfirmed(
    principal: LocalPilotPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam | undefined> {
    signal?.throwIfAborted();
    return (await this.list({ principal }, signal))
      .filter((entry) => entry.status === 'confirmed')
      .sort((left, right) => right.exam.examDate.localeCompare(left.exam.examDate))[0];
  }

  async createDraft(
    input: CreateLocalPilotHealthExamDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    signal?.throwIfAborted();
    this.createCalls.push(input);
    const existing = this.#entries.get(input.examId);
    if (existing !== undefined) return existing.exam;
    const createdAt = this.#timestamp();
    const exam = Object.freeze({
      examId: input.examId,
      schemaId: 'child-health-exam/v1' as const,
      version: 1,
      status: 'draft' as const,
      exam: input.exam,
      source: Object.freeze({
        filename: input.source.filename,
        mediaType: input.source.mediaType,
        byteSize: input.source.bytes.byteLength,
      }),
      createdAt,
      updatedAt: createdAt,
    }) satisfies LocalPilotHealthExam;
    this.#entries.set(
      input.examId,
      Object.freeze({
        householdId: input.principal.householdId,
        exam,
        bytes: new Uint8Array(input.source.bytes),
      }),
    );
    return exam;
  }

  async updateDraft(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      examId: string;
      expectedVersion: number;
      exam: LocalPilotHealthExamData;
      source?: Readonly<{
        filename: string;
        mediaType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    signal?.throwIfAborted();
    this.updateCalls.push(input);
    const entry = this.#requiredEntry(input);
    if (entry.exam.status !== 'draft') throw new LocalPilotHealthExamVersionConflictError();
    const updated = Object.freeze({
      ...entry.exam,
      version: entry.exam.version + 1,
      exam: input.exam,
      source:
        input.source === undefined
          ? entry.exam.source
          : Object.freeze({
              filename: input.source.filename,
              mediaType: input.source.mediaType,
              byteSize: input.source.bytes.byteLength,
            }),
      updatedAt: this.#timestamp(),
    }) satisfies LocalPilotHealthExam;
    this.#replace(
      entry,
      updated,
      input.source === undefined ? entry.bytes : new Uint8Array(input.source.bytes),
    );
    return updated;
  }

  async confirmDraft(
    input: LocalPilotHealthExamLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotHealthExamAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    if (entry.exam.status !== 'draft') throw new LocalPilotHealthExamVersionConflictError();
    const confirmedAt = this.#timestamp();
    const confirmed = Object.freeze({
      ...entry.exam,
      version: entry.exam.version + 1,
      status: 'confirmed' as const,
      updatedAt: confirmedAt,
      confirmedAt,
    }) satisfies LocalPilotHealthExam;
    this.#replace(entry, confirmed, entry.bytes);
    return confirmed;
  }

  async discardDraft(
    input: LocalPilotHealthExamLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    signal?.throwIfAborted();
    const entry = this.#requiredEntry(input);
    if (entry.exam.status !== 'draft') throw new LocalPilotHealthExamVersionConflictError();
    const retiredAt = this.#timestamp();
    const discarded = Object.freeze({
      ...entry.exam,
      version: entry.exam.version + 1,
      status: 'superseded' as const,
      updatedAt: retiredAt,
      retiredAt,
      retirementReason: 'discarded_draft' as const,
    }) satisfies LocalPilotHealthExam;
    this.#replace(entry, discarded, entry.bytes);
    return discarded;
  }

  async deactivateConfirmed(
    input: LocalPilotHealthExamLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotHealthExamAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    if (entry.exam.status !== 'confirmed') throw new LocalPilotHealthExamVersionConflictError();
    const retiredAt = this.#timestamp();
    const deactivated = Object.freeze({
      ...entry.exam,
      version: entry.exam.version + 1,
      status: 'superseded' as const,
      updatedAt: retiredAt,
      retiredAt,
      retirementReason: 'deactivated_confirmed' as const,
    }) satisfies LocalPilotHealthExam;
    this.#replace(entry, deactivated, entry.bytes);
    return deactivated;
  }

  async getSource(
    input: GetLocalPilotHealthExamSourceInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExamSource> {
    signal?.throwIfAborted();
    const entry = this.#entries.get(input.examId);
    if (entry === undefined || entry.householdId !== input.principal.householdId) {
      throw new LocalPilotHealthExamNotFoundError();
    }
    return Object.freeze({
      examId: entry.exam.examId,
      version: entry.exam.version,
      filename: entry.exam.source.filename,
      mediaType: entry.exam.source.mediaType,
      byteSize: entry.exam.source.byteSize,
      bytes: new Uint8Array(entry.bytes),
    });
  }

  #requiredEntry(input: LocalPilotHealthExamLifecycleInput) {
    const entry = this.#entries.get(input.examId);
    if (entry === undefined || entry.householdId !== input.principal.householdId) {
      throw new LocalPilotHealthExamNotFoundError();
    }
    if (entry.exam.version !== input.expectedVersion) {
      throw new LocalPilotHealthExamVersionConflictError();
    }
    return entry;
  }

  #replace(
    entry: Readonly<{ householdId: string; exam: LocalPilotHealthExam; bytes: Uint8Array }>,
    exam: LocalPilotHealthExam,
    bytes: Uint8Array,
  ): void {
    this.#entries.set(exam.examId, Object.freeze({ householdId: entry.householdId, exam, bytes }));
  }

  #timestamp(): string {
    this.#clock += 1;
    return new Date(Date.UTC(2026, 7, 28, 0, 2, this.#clock)).toISOString();
  }
}

class MemoryChildProfiles {
  state: LocalPilotChildProfileState = Object.freeze({
    version: 0,
    history: Object.freeze([]),
  });
  #clock = 0;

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
    const retiredAt = this.#timestamp();
    const history = this.state.history.map((entry) =>
      entry.status === 'draft'
        ? Object.freeze({
            ...entry,
            status: 'superseded' as const,
            updatedAt: retiredAt,
            retiredAt,
            retirementReason: 'replaced_draft' as const,
          })
        : entry,
    );
    const draft = Object.freeze({
      version,
      status: 'draft' as const,
      profile: Object.freeze({
        nickname: input.profile.nickname,
        birthDate: input.profile.birthDate,
        observedAt: input.profile.observedAt,
        interests: Object.freeze([...input.profile.interests]),
        routineNotes: input.profile.routineNotes,
      }),
      updatedAt: this.#timestamp(),
    });
    this.#setState(version, [draft, ...history]);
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
    const confirmedAt = this.#timestamp();
    const confirmed = Object.freeze({
      ...draft,
      status: 'confirmed' as const,
      updatedAt: confirmedAt,
      confirmedAt,
    });
    const history = this.state.history.map((entry) => {
      if (entry.version === draft.version) return confirmed;
      if (entry.status !== 'confirmed') return entry;
      return Object.freeze({
        ...entry,
        status: 'superseded' as const,
        updatedAt: confirmedAt,
        retiredAt: confirmedAt,
        retirementReason: 'replaced_confirmed' as const,
      });
    });
    this.#setState(this.state.version, history);
    return this.state;
  }

  async discardDraft(
    input: Readonly<{ principal: LocalPilotPrincipal; expectedVersion: number }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    signal?.throwIfAborted();
    if (input.expectedVersion !== this.state.version) {
      throw new LocalPilotChildProfileVersionConflictError();
    }
    const draft = this.state.draft;
    if (draft === undefined) {
      if (
        this.state.history.some(
          (entry) =>
            entry.version === input.expectedVersion &&
            entry.status === 'superseded' &&
            entry.retirementReason === 'discarded_draft',
        )
      ) {
        return this.state;
      }
      throw new LocalPilotChildProfileVersionConflictError();
    }
    const retiredAt = this.#timestamp();
    this.#setState(
      this.state.version,
      this.state.history.map((entry) =>
        entry.version === draft.version
          ? Object.freeze({
              ...entry,
              status: 'superseded' as const,
              updatedAt: retiredAt,
              retiredAt,
              retirementReason: 'discarded_draft' as const,
            })
          : entry,
      ),
    );
    return this.state;
  }

  async deactivateConfirmed(
    input: Readonly<{ principal: LocalPilotPrincipal; expectedVersion: number }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotChildProfileAuthorityError();
    }
    const confirmed = this.state.confirmed;
    if (confirmed === undefined) {
      if (
        this.state.history.some(
          (entry) =>
            entry.version === input.expectedVersion &&
            entry.status === 'superseded' &&
            entry.retirementReason === 'deactivated_confirmed',
        )
      ) {
        return this.state;
      }
      throw new LocalPilotChildProfileVersionConflictError();
    }
    if (input.expectedVersion !== confirmed.version) {
      throw new LocalPilotChildProfileVersionConflictError();
    }
    const retiredAt = this.#timestamp();
    this.#setState(
      this.state.version,
      this.state.history.map((entry) =>
        entry.version === confirmed.version
          ? Object.freeze({
              ...entry,
              status: 'superseded' as const,
              updatedAt: retiredAt,
              retiredAt,
              retirementReason: 'deactivated_confirmed' as const,
            })
          : entry,
      ),
    );
    return this.state;
  }

  #setState(version: number, history: readonly LocalPilotChildProfile[]): void {
    const bounded = Object.freeze([...history].slice(0, 10));
    const draft = bounded.find((entry) => entry.status === 'draft');
    const confirmed = bounded.find((entry) => entry.status === 'confirmed');
    this.state = Object.freeze({
      version,
      ...(draft === undefined ? {} : { draft }),
      ...(confirmed === undefined ? {} : { confirmed }),
      history: bounded,
    });
  }

  #timestamp(): string {
    this.#clock += 1;
    return new Date(Date.UTC(2026, 7, 28, 0, 0, this.#clock)).toISOString();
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
  readonly #conversations = new Map<string, LocalPilotConversation>();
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
      conversationId: input.requestId,
      request: input.request,
      reply,
      replySource: 'legacy' as const,
      childProfileVersionUsed: null,
      asq3ReportContext: null,
      healthExamContext: null,
      feedback: null,
      feedbackReason: null,
      feedbackAt: null,
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    this.#conversations.set(
      `${input.principal.householdId}:${input.principal.memberId}:${input.requestId}`,
      Object.freeze({
        conversationId: input.requestId,
        householdId: input.principal.householdId,
        memberId: input.principal.memberId,
        visibility: 'member_private' as const,
        providerId: 'legacy' as const,
        providerConfigurationId: null,
        model: 'legacy',
        contextEligible: false,
        createdAt: stored.createdAt,
        turnCount: 1,
        lastActivityAt: stored.createdAt,
        lastReplySource: stored.replySource,
      }),
    );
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

  async getConversation(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotConversation | undefined> {
    signal?.throwIfAborted();
    return this.#conversations.get(
      `${input.principal.householdId}:${input.principal.memberId}:${input.conversationId}`,
    );
  }

  async getConversationFirstTurn(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined> {
    signal?.throwIfAborted();
    return [...this.#turns.values()]
      .filter(
        (turn) =>
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId &&
          turn.conversationId === input.conversationId,
      )
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))[0];
  }

  async listConversations(
    input: ListLocalPilotConversationsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotConversation[]> {
    signal?.throwIfAborted();
    return [...this.#conversations.values()]
      .filter(
        (conversation) =>
          conversation.householdId === input.principal.householdId &&
          conversation.memberId === input.principal.memberId,
      )
      .sort((left, right) => right.lastActivityAt.localeCompare(left.lastActivityAt))
      .slice(0, input.limit);
  }

  async listConversationTurns(
    input: ListLocalPilotConversationTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    signal?.throwIfAborted();
    return [...this.#turns.values()]
      .filter(
        (turn) =>
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId &&
          turn.conversationId === input.conversationId,
      )
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .slice(-input.limit);
  }

  async listConversationContextTurns(
    input: ListLocalPilotConversationTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    signal?.throwIfAborted();
    const conversation = await this.getConversation(input, signal);
    if (conversation === undefined || !conversation.contextEligible) return [];
    return [...this.#turns.values()]
      .filter(
        (turn) =>
          turn.householdId === input.principal.householdId &&
          turn.memberId === input.principal.memberId &&
          turn.conversationId === input.conversationId &&
          turn.replySource === 'provider' &&
          turn.providerMetadata?.provider === conversation.providerId &&
          turn.providerMetadata.model === conversation.model,
      )
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .slice(-input.limit);
  }

  async setTurnFeedback(
    input: SetLocalPilotTurnFeedbackInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurnFeedbackState | undefined> {
    signal?.throwIfAborted();
    const key = `${input.principal.householdId}:${input.principal.memberId}:${input.requestId}`;
    const existing = this.#turns.get(key);
    if (existing === undefined || existing.conversationId !== input.conversationId)
      return undefined;
    const updatedAt = input.feedback === null ? null : '2026-08-28T00:00:03.000Z';
    this.#turns.set(
      key,
      Object.freeze({
        ...existing,
        feedback: input.feedback,
        feedbackReason: input.reason,
        feedbackAt: updatedAt,
      }),
    );
    return Object.freeze({
      conversationId: input.conversationId,
      requestId: input.requestId,
      feedback: input.feedback,
      reason: input.reason,
      updatedAt,
    });
  }

  async deleteConversation(
    input: DeleteLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<boolean> {
    signal?.throwIfAborted();
    const key = `${input.principal.householdId}:${input.principal.memberId}:${input.conversationId}`;
    if (!this.#conversations.delete(key)) return false;
    for (const [turnKey, turn] of this.#turns) {
      if (
        turn.householdId === input.principal.householdId &&
        turn.memberId === input.principal.memberId &&
        turn.conversationId === input.conversationId
      ) {
        this.#turns.delete(turnKey);
      }
    }
    return true;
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
      conversationId:
        'newConversation' in input
          ? input.newConversation.conversationId
          : 'conversationId' in input
            ? input.conversationId
            : input.requestId,
      request: input.request,
      reply: input.reply,
      replySource: 'replySource' in input ? input.replySource : ('legacy' as const),
      childProfileVersionUsed: input.childProfileVersionUsed ?? null,
      asq3ReportContext: input.asq3ReportContext ?? null,
      healthExamContext: input.healthExamContext ?? null,
      ...('providerMetadata' in input && input.providerMetadata !== undefined
        ? { providerMetadata: input.providerMetadata }
        : {}),
      ...('providerFailureCode' in input && input.providerFailureCode !== undefined
        ? { providerFailureCode: input.providerFailureCode }
        : {}),
      feedback: null,
      feedbackReason: null,
      feedbackAt: null,
      createdAt: '2026-08-28T00:00:01.000Z',
      replayed: false,
    });
    const conversationId = stored.conversationId;
    const conversationKey = `${input.principal.householdId}:${input.principal.memberId}:${conversationId}`;
    const previousConversation = this.#conversations.get(conversationKey);
    if ('newConversation' in input) {
      this.#conversations.set(
        conversationKey,
        Object.freeze({
          conversationId,
          householdId: input.principal.householdId,
          memberId: input.principal.memberId,
          visibility: 'member_private' as const,
          providerId: input.newConversation.providerId,
          providerConfigurationId: input.newConversation.providerConfigurationId,
          model: input.newConversation.model,
          contextEligible: true,
          createdAt: stored.createdAt,
          turnCount: 1,
          lastActivityAt: stored.createdAt,
          lastReplySource: stored.replySource,
        }),
      );
    } else if ('conversationId' in input && previousConversation !== undefined) {
      this.#conversations.set(
        conversationKey,
        Object.freeze({
          ...previousConversation,
          turnCount: previousConversation.turnCount + 1,
          lastActivityAt: stored.createdAt,
          lastReplySource: stored.replySource,
        }),
      );
    } else if (!('conversationId' in input)) {
      this.#conversations.set(
        conversationKey,
        Object.freeze({
          conversationId,
          householdId: input.principal.householdId,
          memberId: input.principal.memberId,
          visibility: 'member_private' as const,
          providerId: 'legacy' as const,
          providerConfigurationId: null,
          model: 'legacy',
          contextEligible: false,
          createdAt: stored.createdAt,
          turnCount: 1,
          lastActivityAt: stored.createdAt,
          lastReplySource: stored.replySource,
        }),
      );
    }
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
  asq3Reports = new MemoryAsq3Reports(),
  healthExams = new MemoryHealthExams(),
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
  const runtimeDatabase = testRuntimeDatabase(turns, childProfiles, asq3Reports, healthExams);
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
  asq3Reports = new MemoryAsq3Reports(),
  healthExams = new MemoryHealthExams(),
): LocalPilotRuntimeDatabaseBundle {
  return new (
    LocalPilotRuntimeDatabaseBundle as unknown as new (
      turns: LocalPilotTurnRepositoryPort,
      childProfiles: MemoryChildProfiles,
      asq3Reports: MemoryAsq3Reports,
      healthExams: MemoryHealthExams,
    ) => LocalPilotRuntimeDatabaseBundle
  )(turns, childProfiles, asq3Reports, healthExams);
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
