import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LocalPilotAsq3ReportAuthorityError,
  LocalPilotAsq3ReportCapacityError,
  LocalPilotAsq3ReportLineageError,
  LocalPilotAsq3ReportNotFoundError,
  LocalPilotAsq3ReportValidationError,
  LocalPilotAsq3ReportVersionConflictError,
  LocalPilotGovernanceError,
  LocalPilotToyDuplicateConfirmationError,
  LocalPilotBookProfileRequiredError,
  LocalPilotBookPersistenceError,
  LocalPilotChildGrowthJournalAuthorityError,
  LocalPilotChildGrowthJournalCapacityError,
  LocalPilotChildGrowthJournalNotFoundError,
  LocalPilotChildGrowthJournalPersistenceError,
  LocalPilotChildGrowthJournalProfileRequiredError,
  LocalPilotChildGrowthJournalValidationError,
  LocalPilotChildGrowthJournalVersionConflictError,
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfileVersionConflictError,
  LocalPilotHealthExamAuthorityError,
  LocalPilotHealthExamLineageError,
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
  type LocalPilotAsq3ReportChangedField,
  type LocalPilotAsq3ReportData,
  type LocalPilotAsq3ReportLifecycleInput,
  type LocalPilotAsq3ReportSource,
  type LocalPilotHealthExam,
  type LocalPilotMemberAuthority,
  type LocalPilotHealthExamChangedField,
  type LocalPilotHealthExamData,
  type LocalPilotHealthExamLifecycleInput,
  type LocalPilotHealthExamSource,
  type LocalPilotHouseholdDeletionResult,
  type LocalPilotChildProfile,
  type LocalPilotChildGrowthJournal,
  type LocalPilotChildGrowthJournalData,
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
  DEFAULT_QWEN_WEB_CATALOG_MODEL,
  DOCLING_RAW_DOCUMENT_MODEL,
  MAX_RESOURCE_PHOTO_BYTES,
  MAX_RESOURCE_PHOTO_TOTAL_BYTES,
  MAX_RESOURCE_PHOTOS,
  ProviderOperationError,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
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
import { rewritePilotApiUrl } from './http/api-path.js';
import type { LocalDocumentIntakeResult } from './local-document-intake.js';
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
import { openLocalAlphaKnowledgeSourceCatalog } from './local-knowledge-source-catalog.js';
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
  const webPasskey = vi.fn();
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
    readonly webPasskey = webPasskey;
    readonly turns: unknown;
    readonly childProfiles: unknown;
    readonly childGrowthJournals: unknown;
    readonly asq3Reports: unknown;
    readonly healthExams: unknown;
    readonly toys: unknown;
    readonly books: unknown;
    readonly privateReview = Object.freeze({ read: vi.fn() });
    readonly memberGovernance = Object.freeze({ read: vi.fn(), apply: vi.fn() });
    readonly reviewWorkItems: unknown;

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
        deleteReport: vi.fn(),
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
      childGrowthJournals: unknown = Object.freeze({
        list: vi.fn(async () => Object.freeze({ items: Object.freeze([]) })),
        get: vi.fn(async () => undefined),
        getLatestActive: vi.fn(async () => undefined),
        readAssistantContext: vi.fn(async (input: { filter: string }) =>
          Object.freeze({ filter: input.filter, journals: Object.freeze([]) }),
        ),
        getActiveExact: vi.fn(async () => undefined),
        create: vi.fn(),
        update: vi.fn(),
        archive: vi.fn(),
        restore: vi.fn(),
        deleteJournal: vi.fn(),
      }),
      toys: unknown = Object.freeze({
        list: vi.fn(async () => Object.freeze({ items: Object.freeze([]) })),
        preflight: vi.fn(async () => Object.freeze({ matches: Object.freeze([]) })),
        readAssistantContext: vi.fn(async () =>
          Object.freeze({
            selector: 'recent',
            resources: Object.freeze([]),
            events: Object.freeze([]),
          }),
        ),
        get: vi.fn(async () => undefined),
        create: vi.fn(),
        update: vi.fn(),
        archive: vi.fn(),
        restore: vi.fn(),
        deleteToy: vi.fn(),
        listAbilityLinks: vi.fn(async () => Object.freeze([])),
        createAbilityLink: vi.fn(),
        updateAbilityLink: vi.fn(),
        deleteAbilityLink: vi.fn(),
        listChallenges: vi.fn(async () => Object.freeze([])),
        createChallenge: vi.fn(),
        updateChallenge: vi.fn(),
        retireChallenge: vi.fn(),
        deleteChallenge: vi.fn(),
        listPlayEvents: vi.fn(async () => Object.freeze({ items: Object.freeze([]) })),
        createPlayEvent: vi.fn(),
        updatePlayEvent: vi.fn(),
        deletePlayEvent: vi.fn(),
      }),
      books: unknown = Object.freeze({
        list: vi.fn(async () => Object.freeze({ items: Object.freeze([]) })),
        preflight: vi.fn(async () => Object.freeze({ matches: Object.freeze([]) })),
        readAssistantContext: vi.fn(async () =>
          Object.freeze({
            selector: 'recent',
            resources: Object.freeze([]),
            events: Object.freeze([]),
          }),
        ),
        get: vi.fn(async () => undefined),
        create: vi.fn(),
        update: vi.fn(),
        archive: vi.fn(),
        restore: vi.fn(),
        deleteBook: vi.fn(),
        listGoals: vi.fn(async () => Object.freeze([])),
        createGoal: vi.fn(),
        updateGoal: vi.fn(),
        retireGoal: vi.fn(),
        deleteGoal: vi.fn(),
        listReadingEvents: vi.fn(async () => Object.freeze({ items: Object.freeze([]) })),
        createReadingEvent: vi.fn(),
        updateReadingEvent: vi.fn(),
        deleteReadingEvent: vi.fn(),
      }),
      reviewWorkItems: unknown = Object.freeze({
        claimSnapshot: vi.fn(async () => Object.freeze({ leaseId: 1 })),
        reconcile: vi.fn(async () =>
          Object.freeze({ applied: true, changedCount: 0, closedCount: 0, openCount: 0 }),
        ),
        list: vi.fn(async () => Object.freeze({ items: Object.freeze([]) })),
        markRead: vi.fn(async () => undefined),
      }),
    ) {
      this.turns = turns;
      this.childProfiles = childProfiles;
      this.asq3Reports = asq3Reports;
      this.healthExams = healthExams;
      this.childGrowthJournals = childGrowthJournals;
      this.toys = toys;
      this.books = books;
      this.reviewWorkItems = reviewWorkItems;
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
  return { issue, consume, webPasskey, ExactTestRuntimeDatabase };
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
  proofDbMocks.webPasskey.mockReset();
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
  vi.unstubAllGlobals();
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

  it('admits anonymous probes only on their registered GET routes and expected host', async () => {
    const { app } = await createHarness();
    try {
      const probe = await app.inject({ method: 'GET', url: '/healthz', headers: { host: HOST } });
      expect(probe.statusCode).toBe(200);
      expect(probe.json()).toEqual({ status: 'ok' });
      expect(probe.headers['cache-control']).toBe('no-store');
      for (const url of ['/healthz', '/readyz']) {
        const wrongHost = await app.inject({ method: 'GET', url, headers: { host: 'other.test' } });
        expect(wrongHost.statusCode).toBe(403);
        const foreignOrigin = await app.inject({
          method: 'GET',
          url,
          headers: { host: HOST, origin: 'https://other.test' },
        });
        expect(foreignOrigin.statusCode).toBe(403);
      }
      for (const url of ['/healthz/extra', '/pilot/v1/private-turns/missing']) {
        const guarded = await app.inject({ method: 'GET', url, headers: { host: HOST } });
        expect(guarded.statusCode).toBe(403);
      }
    } finally {
      await app.close();
    }
  });

  it('returns and logs 429 when both API prefixes exhaust the same anonymous budget', async () => {
    const { app } = await createHarness();
    const headers = transportHeaders(false);
    const summary = vi.spyOn(app.log, 'info').mockImplementation(() => undefined);
    try {
      const resource = '/private-turns/018f2b6c-7a00-7000-8000-444444444444';
      for (let i = 0; i < 60; i++) {
        const prefix = i % 2 === 0 ? '/pilot/v1' : '/v1';
        const admitted = await app.inject({ method: 'GET', url: prefix + resource, headers });
        expect(admitted.statusCode).toBe(401);
      }
      const limited = await app.inject({ method: 'GET', url: '/v1' + resource, headers });
      expect(limited.statusCode).toBe(429);
      const body = limited.json<{ requestId: string }>();
      expectApiError(body, { code: 'rate_limited', message: 'Request rejected' });
      expect(summary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          requestId: body.requestId,
          statusCode: 429,
          errorCode: 'rate_limited',
        }),
      );
    } finally {
      summary.mockRestore();
      await app.close();
    }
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
    expectApiError(replay.json(), { code: 'unauthenticated', message: 'Authentication required' });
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
      expectApiError(response.json(), { code: 'forbidden', message: 'Request forbidden' });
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

describe('versioned API path aliases', () => {
  it('shares session, CSRF checks and idempotent writes across both prefixes', async () => {
    const harness = await createHarness();
    try {
      const credentials = credentialsFrom(await login(harness.app));
      const headers = {
        ...transportHeaders(true),
        cookie: credentials.cookie,
        'idempotency-key': IDEMPOTENCY_KEY,
      };
      const text = '一起读了绘本。';
      for (const prefix of ['/v1', '/pilot/v1']) {
        const denied = await harness.app.inject({
          method: 'POST',
          url: `${prefix}/private-turns`,
          headers,
          payload: { text },
        });
        expect(denied.statusCode).toBe(403);
        expect(denied.json()).toMatchObject({ code: 'forbidden' });
      }
      expect(harness.storeCalls).toHaveLength(0);
      const created = await harness.app.inject({
        method: 'POST',
        url: '/v1/private-turns',
        headers: { ...headers, 'x-csrf-token': credentials.csrfToken },
        payload: { text },
      });
      expect(created.statusCode).toBe(201);
      expect(created.headers.location).toBeUndefined();
      expect(harness.storeCalls[0]).toMatchObject({ principal: PRINCIPAL, request: text });
      const replay = await postTurn(harness.app, credentials, text);
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toEqual({ ...created.json(), replayed: true });
    } finally {
      await harness.app.close();
    }
  });

  it('preserves Alpha query values, permissions and route availability without aliasing other paths', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const { cookie } = credentialsFrom(await login(harness.app));
    const headers = { ...transportHeaders(false), cookie };
    const list = d1RepositoryMocks(harness.runtimeDatabase).toys.list;
    list.mockResolvedValue({ items: [], nextCursor: null });
    for (const prefix of ['/v1', '/pilot/v1']) {
      const page = await harness.app.inject({
        url: `${prefix}/toys?status=archived&cursor=a%2Fb%26c%2Bd&limit=17`,
        headers,
      });
      expect(page.statusCode).toBe(200);
      expect(page.json()).toEqual({
        items: [],
        nextCursor: null,
        permissions: {
          canEdit: true,
          canArchiveRestore: true,
          canDelete: true,
          canRetireGoalOrChallenge: true,
          canEditEvent: true,
          canDeleteEvent: true,
          canDeleteAbilityLink: true,
        },
      });
      expect(list).toHaveBeenLastCalledWith(
        { principal, status: 'archived', cursor: 'a/b&c+d', limit: 17 },
        expect.any(AbortSignal),
      );
      const unauthenticated = await harness.app.inject({
        url: `${prefix}/toys`,
        headers: transportHeaders(false),
      });
      expect(unauthenticated.statusCode).toBe(401);
      const disabled = await harness.app.inject({
        url: `${prefix}/asq3-reports/ocr/status`,
        headers,
      });
      expect(disabled.statusCode, disabled.body).toBe(200);
      expect(disabled.json()).toMatchObject({ provider: null, capabilities: null });
    }
    for (const url of [
      '/v10/toys',
      '/v1x/toys',
      '/other/v1/toys',
      '/v1/app.js',
      '/v1/healthz',
      '/v1/unknown',
    ]) {
      const missing = await harness.app.inject({ url, headers });
      expect(missing.statusCode).toBe(404);
    }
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
    expectApiError(conflict.json(), { code: 'conflict', message: 'Request conflicts' });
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
      expectApiError(response.json(), { code: 'not_found', message: 'Resource not found' });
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
    expectApiError(response.json(), { code: 'not_found', message: 'Resource not found' });
    expect(response.body).not.toContain(PRINCIPAL.householdId);
    expect(response.body).not.toContain(PRINCIPAL.memberId);
    await harness.app.close();
  });
});

describe('local real-text Alpha private turns', () => {
  it('admits an exact external document navigation without widening subresources or APIs', async () => {
    const { app } = await createNavigableAlpha();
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
      expectApiError(response.json(), { code: 'forbidden', message: 'Request forbidden' });
    }
    await app.close();
  });

  it('uses canonical browser origins on port 443 for the local and formal Web login flows', async () => {
    const internalAudience = 'https://127.0.0.1:443';
    const site = new URL('https://family.example.test');
    for (const formal of [false, true]) {
      const deployment = formal ? { origin: site.origin, rpId: site.hostname } : undefined;
      const { app } = await createNavigableAlpha(deployment, internalAudience);
      try {
        const host = formal ? site.host : '127.0.0.1';
        const headers = { ...transportHeaders(true), host, origin: 'https://' + host };
        expect((await app.inject({ url: '/v1/auth/login-options', headers })).json()).toMatchObject(
          {
            passkeyLogin: formal,
            quickLogin: !formal,
            proofLogin: !formal,
          },
        );
        const quick = await app.inject({
          method: 'POST',
          url: '/v1/auth/local-identity-sessions',
          headers,
          payload: { identity: 'husband' },
        });
        expect(quick.statusCode).toBe(formal ? 404 : 201);
        const passkeyHost = formal ? site.host : 'localhost';
        const options = await app.inject({
          method: 'POST',
          url: '/v1/auth/passkeys/authentication/options',
          headers: { ...headers, host: passkeyHost, origin: 'https://' + passkeyHost },
          payload: {},
        });
        expect(options.json()).toMatchObject({ options: { rpId: passkeyHost } });
        expect(
          (
            await app.inject({
              url: '/healthz',
              headers: { host, origin: 'https://' + host + ':7443' },
            })
          ).statusCode,
        ).toBe(403);
      } finally {
        await app.close();
      }
    }
  });

  it('serves a configured HTTPS origin on the loopback upstream with only formal account sessions', async () => {
    const site = new URL('https://members.example.test:8443');
    const { app, sessionCodec } = await createNavigableAlpha({
      origin: site.origin,
      rpId: site.hostname,
    });
    const headers = { ...transportHeaders(true), host: site.host, origin: site.origin };
    const navigation = {
      host: site.host,
      'sec-fetch-site': 'none',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    };
    const legacyCookie = '__Host-pa_pilot_session=' + sessionCodec.issue(PRINCIPAL).sessionToken;
    const localToken = 'pk1.' + randomBytes(32).toString('base64url');
    const localDigest = createHash('sha256').update(localToken).digest('hex');
    const registered = proofDbMocks.webPasskey.mockImplementation(
      async (_action: string, args: { session: string }) =>
        args.session === localDigest
          ? { ...PRINCIPAL, expiresAt: new Date(Date.now() + 600_000).toISOString() }
          : null,
    );
    try {
      expect((await app.inject({ url: '/', headers: navigation })).statusCode).toBe(200);
      expect((await app.inject({ url: '/healthz', headers: { host: site.host } })).statusCode).toBe(
        200,
      );
      expect(
        (await app.inject({ url: '/', headers: { ...navigation, 'sec-fetch-site': 'same-site' } }))
          .statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            url: '/app.js',
            headers: {
              host: site.host,
              'sec-fetch-site': 'same-site',
              'sec-fetch-mode': 'no-cors',
              'sec-fetch-dest': 'script',
            },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            url: '/v1/auth/login-options',
            headers: { ...headers, 'sec-fetch-site': 'same-site' },
          })
        ).statusCode,
      ).toBe(403);
      for (const host of [HOST, 'localhost:3443', site.hostname, 'other.example.test:8443']) {
        const wrongHost = {
          host,
          forwarded: 'host=' + site.host + ';proto=https',
          'x-forwarded-host': site.host,
        };
        expect(
          (await app.inject({ url: '/', headers: { ...navigation, ...wrongHost } })).statusCode,
        ).toBe(403);
        expect((await app.inject({ url: '/healthz', headers: wrongHost })).statusCode).toBe(403);
        expect(
          (
            await app.inject({
              url: '/v1/auth/login-options',
              headers: { ...headers, ...wrongHost },
            })
          ).statusCode,
        ).toBe(403);
      }
      for (const url of ['/pilot/v1/auth/sessions', '/pilot/v1/auth/local-identity-sessions']) {
        expect(app.hasRoute({ method: 'POST', url })).toBe(false);
      }
      for (const prefix of ['/pilot/v1', '/v1']) {
        expect(
          (await app.inject({ url: prefix + '/auth/login-options', headers })).json(),
        ).toMatchObject({ passkeyLogin: true, proofLogin: false, quickLogin: false });
        for (const route of ['/auth/sessions', '/auth/local-identity-sessions']) {
          expect(
            (await app.inject({ method: 'POST', url: prefix + route, headers, payload: {} }))
              .statusCode,
          ).toBe(404);
        }
        const challenge = {
          method: 'POST' as const,
          url: prefix + '/auth/passkeys/authentication/options',
          headers,
          payload: {},
        };
        expect((await app.inject(challenge)).json()).toMatchObject({
          options: { rpId: site.hostname },
        });
        expect(
          (
            await app.inject({
              ...challenge,
              headers: { ...headers, origin: 'https://localhost:3443' },
            })
          ).statusCode,
        ).toBe(403);
        for (const cookie of [legacyCookie, '__Host-pa_pilot_session=' + localToken]) {
          expect(
            (await app.inject({ url: prefix + '/child-profile', headers: { ...headers, cookie } }))
              .statusCode,
          ).toBe(401);
        }
      }
      expect(registered).toHaveBeenCalledTimes(2);
      expect(registered).toHaveBeenCalledWith('session', {
        session: createHash('sha256')
          .update('web-passkey-session\0' + site.origin + '\0' + localToken)
          .digest('hex'),
      });
      expect(httpsHostBoundary.isExactLocalPilotTlsSocket).toHaveBeenCalledWith(
        expect.anything(),
        3443,
      );
    } finally {
      await app.close();
    }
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
      passkeyLogin: false,
      healthAnswers: false,
    });
    expect(quickLogin.statusCode).toBe(404);
    expectApiError(quickLogin.json(), { code: 'not_found', message: 'Resource not found' });
    expect(harness.consume).not.toHaveBeenCalled();
    await harness.app.close();
  });

  it('separates Passkey and development login hosts, including the /v1 alias', async () => {
    const { app } = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);
    const host = 'localhost:3443';
    const headers = { ...transportHeaders(true), host, origin: 'https://' + host };
    const options = await app.inject({ method: 'GET', url: '/v1/auth/login-options', headers });
    expect(options.json()).toMatchObject({
      passkeyLogin: true,
      quickLogin: false,
      proofLogin: false,
    });
    for (const [path, payload] of [
      ['/v1/auth/sessions', { proof: 'a'.repeat(48) }],
      ['/v1/auth/local-identity-sessions', { identity: 'wife' }],
    ] as const) {
      expect((await app.inject({ method: 'POST', url: path, headers, payload })).statusCode).toBe(
        404,
      );
    }
    const start = {
      method: 'POST' as const,
      url: '/v1/auth/passkeys/authentication/options',
      payload: {},
    };
    expect((await app.inject({ ...start, headers: transportHeaders(true) })).statusCode).toBe(404);
    expect(
      (await app.inject({ ...start, headers: { ...headers, origin: AUDIENCE } })).statusCode,
    ).toBe(403);
    const auth = await login(app);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/auth/session',
          headers: { ...headers, cookie: credentialsFrom(auth).cookie },
        })
      ).statusCode,
    ).toBe(401);
    const result = await app.inject({ ...start, headers });
    expect(result.statusCode).toBe(200);
    const { options: publicKey, challengeId } = result.json<{
      options: unknown;
      challengeId: string;
    }>();
    expect(publicKey).toMatchObject({
      rpId: 'localhost',
      userVerification: 'required',
    });
    const finish = {
      method: 'POST' as const,
      url: '/v1/auth/passkeys/authentication/verify',
      payload: { challengeId, credential: { id: 'test' } },
    };
    expect((await app.inject({ ...finish, headers })).statusCode).toBe(401);
    expect(proofDbMocks.webPasskey).not.toHaveBeenCalled();
    const bound = { ...headers, cookie: sessionCookie(result.headers['set-cookie']) };
    expect((await app.inject({ ...finish, headers: bound })).statusCode).toBe(401);
    expect((await app.inject({ ...finish, headers: bound })).statusCode).toBe(401);
    expect(proofDbMocks.webPasskey).toHaveBeenCalledTimes(1);
    const [left, right] = await Promise.all([
      app.inject({ ...start, headers }),
      app.inject({ ...start, headers }),
    ]);
    const browserCookies = [left, right].map((res) => sessionCookie(res.headers['set-cookie']));
    expect(new Set(browserCookies.map((value) => value.split('=')[0])).size).toBe(2);
    const both = browserCookies.join('; ');
    const finalRequest = (res: typeof left) =>
      app.inject({
        ...finish,
        headers: { ...headers, cookie: both },
        payload: {
          ...finish.payload,
          challengeId: res.json<{ challengeId: string }>().challengeId,
        },
      });
    await finalRequest(right);
    expect(proofDbMocks.webPasskey).toHaveBeenCalledTimes(2);
    const deadline = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_001);
    try {
      expect((await finalRequest(left)).statusCode).toBe(401);
      expect(proofDbMocks.webPasskey).toHaveBeenCalledTimes(2);
    } finally {
      deadline.mockRestore();
    }
    await app.close();
  });

  it('requires the Web Passkey origin and shares the anonymous attempt limit across recovery aliases', async () => {
    const { app } = await createAlphaHarness(new MemoryTurns(), approvedAlphaProvider().provider);
    proofDbMocks.webPasskey.mockResolvedValue(null);
    const headers = {
      ...transportHeaders(true),
      host: 'localhost:3443',
      origin: 'https://localhost:3443',
    };
    const start = {
      method: 'POST' as const,
      url: '/v1/auth/passkeys/recovery/options',
      payload: { recoveryCode: randomBytes(32).toString('base64url') },
    };
    try {
      expect(
        (
          await app.inject({
            ...start,
            headers: transportHeaders(true),
            remoteAddress: '127.0.0.2',
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            ...start,
            headers: { ...headers, origin: AUDIENCE },
            remoteAddress: '127.0.0.2',
          })
        ).statusCode,
      ).toBe(403);
      expect(proofDbMocks.webPasskey).not.toHaveBeenCalled();
      for (let i = 0; i < 60; i++) {
        const url = i % 2 === 0 ? start.url : '/pilot' + start.url;
        const result = await app.inject({ ...start, url, headers });
        expect(result.statusCode).toBe(401);
        expectApiError(result.json(), {
          code: 'unauthenticated',
          message: 'Authentication required',
        });
        expect(result.headers['cache-control']).toBe('no-store');
      }
      const limited = await app.inject({ ...start, headers });
      expect(limited.statusCode).toBe(429);
      expect(proofDbMocks.webPasskey).toHaveBeenCalledTimes(60);
    } finally {
      await app.close();
    }
  });

  it('restores, rotates and revokes a Passkey session on a business route', async () => {
    const { app, repository } = await createAlphaHarness(
      new MemoryTurns(),
      approvedAlphaProvider().provider,
    );
    vi.spyOn(repository, 'getActiveMemberAuthority').mockResolvedValue({
      role: 'primary_guardian',
      systemAdmin: false,
    });
    const headers = {
      ...transportHeaders(true),
      host: 'localhost:3443',
      origin: 'https://localhost:3443',
    };
    const token = 'pk1.' + randomBytes(32).toString('base64url');
    const first = '__Host-pa_pilot_session=' + token;
    const expiresAt = new Date(Date.now() + 600000).toISOString();
    let allowedDigest: string | undefined = createHash('sha256').update(token).digest('hex');
    proofDbMocks.webPasskey.mockImplementation(
      async (action: string, args: { session: string; nextSession: string }) => {
        if (args.session !== allowedDigest) return null;
        if (action === 'rotate') allowedDigest = args.nextSession;
        if (action === 'logout') allowedDigest = undefined;
        return { ...PRINCIPAL, expiresAt };
      },
    );
    const read = (cookie: string) =>
      app.inject({ method: 'GET', url: '/v1/child-profile', headers: { ...headers, cookie } });
    expect((await read(first)).statusCode).toBe(200);
    const refreshed = await app.inject({
      method: 'GET',
      url: '/pilot/v1/auth/session',
      headers: { ...headers, cookie: first },
    });
    expect(refreshed.json()).toMatchObject({ expiresAt, passkeySession: true });
    const { cookie, csrfToken } = credentialsFrom(refreshed);
    expect(cookie).not.toBe(first);
    expect((await read(first)).statusCode).toBe(401);
    expect((await read(cookie)).statusCode).toBe(200);
    const exit = { method: 'DELETE' as const, url: '/v1/auth/session' };
    expect((await app.inject({ ...exit, headers: { ...headers, cookie } })).statusCode).toBe(403);
    const done = await app.inject({
      ...exit,
      headers: { ...headers, cookie, 'x-csrf-token': csrfToken },
    });
    expect(done.statusCode).toBe(200);
    expect((await read(cookie)).statusCode).toBe(401);
    await app.close();
  });

  it('keeps Passkey members on independent business quotas and returns 429 for exhausted budgets', async () => {
    const { app, repository } = await createAlphaHarness(
      new MemoryTurns(),
      approvedAlphaProvider().provider,
    );
    vi.spyOn(repository, 'getActiveMemberAuthority').mockResolvedValue({
      role: 'primary_guardian',
      systemAdmin: false,
    });
    const first = 'pk1.' + randomBytes(32).toString('base64url');
    const second = 'pk1.' + randomBytes(32).toString('base64url');
    const both = new Map<string, LocalPilotPrincipal>([
      [createHash('sha256').update(first).digest('hex'), PRINCIPAL],
      [createHash('sha256').update(second).digest('hex'), SPOUSE],
    ]);
    proofDbMocks.webPasskey.mockImplementation(
      async (_action: string, args: { session: string }) => {
        const principal = both.get(args.session);
        return principal
          ? { ...principal, expiresAt: new Date(Date.now() + 600000).toISOString() }
          : null;
      },
    );
    const get = (path: string, token?: string) =>
      app.inject({
        method: 'GET',
        url: path,
        headers: {
          ...transportHeaders(false),
          host: 'localhost:3443',
          ...(token && { cookie: '__Host-pa_pilot_session=' + token }),
        },
      });
    try {
      for (let i = 0; i < 60; i += 1) {
        expect((await get('/v1/child-profile', first)).statusCode).toBe(200);
        expect((await get('/v1/auth/login-options', first)).statusCode).toBe(200);
      }
      expect((await get('/v1/child-profile', first)).statusCode).toBe(429);
      const rejected = await get('/v1/auth/login-options', second);
      expect(rejected.statusCode).toBe(429);
      expectApiError(rejected.json(), { code: 'rate_limited', message: 'Request rejected' });
      expect(
        (await get('/v1/child-profile', 'pk1.' + randomBytes(32).toString('base64url'))).statusCode,
      ).toBe(429);
      expect((await get('/v1/child-profile', second)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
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
      growthJournals: proof.runtimeDatabase.childGrowthJournals,
      toys: proof.runtimeDatabase.toys,
      books: proof.runtimeDatabase.books,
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
      passkeyLogin: false,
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
    expectApiError(response.json(), {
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
    ['presentation_limit_exceeded', 'provider_response_invalid'],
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
      growthJournals: proof.runtimeDatabase.childGrowthJournals,
      toys: proof.runtimeDatabase.toys,
      books: proof.runtimeDatabase.books,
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
  it('reports authenticated fixed-loopback runtime readiness without returning probe bodies', async () => {
    const fetcher = vi.fn<typeof fetch>(
      async (input) =>
        new Response('{"private":"ignored"}', {
          status: fetchInputUrl(input).endsWith('/ready') ? 503 : 200,
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));

    const unauthenticated = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/local-runtime-status',
      headers: transportHeaders(false),
    });
    expect(unauthenticated.statusCode).toBe(401);

    const credentials = credentialsFrom(await login(harness.app));
    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/local-runtime-status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(fetcher.mock.calls.map(([input]) => fetchInputUrl(input))).toEqual([
      'http://127.0.0.1:3001/api/ping',
      'http://127.0.0.1:5002/ready',
    ]);
    expect(response.json()).toMatchObject({
      schemaVersion: '1',
      services: [
        { id: 'alpha_web', status: 'ready', optional: false },
        { id: 'anythingllm', status: 'ready', optional: true },
        { id: 'docling', status: 'unavailable', optional: true },
      ],
    });
    expect(response.body).not.toContain('private');
  });

  it('returns one redacted read-only quality snapshot without configuration secrets', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    await harness.providerAdmin.configure({
      providerId: 'qwen',
      apiKey: 'qwen-quality-snapshot-secret-do-not-echo',
      model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
      workspaceId: 'private-workspace-id',
      retention: 'none',
      approvedForFamilyData: true,
    });
    await harness.providerAdmin.select('qwen');
    await harness.providerAdmin.selectDocumentParser('qwen_ocr');
    await harness.providerAdmin.configureKnowledgeEngine({
      engineId: 'anythingllm',
      apiKey: 'anythingllm-quality-snapshot-secret-do-not-echo',
      targetId: 'private-knowledge-target',
      approvedForLocalKnowledge: true,
    });
    const unauthenticated = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/quality-diagnostics/snapshot',
      headers: transportHeaders(false),
    });
    expect(fetcher).not.toHaveBeenCalled();
    const credentials = credentialsFrom(await login(harness.app));

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/quality-diagnostics/snapshot',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(unauthenticated.statusCode).toBe(401);
    expect(response.statusCode).toBe(200);
    expect(fetcher.mock.calls.map(([input]) => fetchInputUrl(input))).toEqual([
      'http://127.0.0.1:3001/api/ping',
      'http://127.0.0.1:5002/ready',
    ]);
    for (const [, init] of fetcher.mock.calls) {
      expect(init).toMatchObject({
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      });
    }
    expect(response.json()).toMatchObject({
      schemaVersion: '1',
      services: [
        { id: 'alpha_web', status: 'ready', optional: false },
        { id: 'anythingllm', status: 'ready', optional: true },
        { id: 'docling', status: 'ready', optional: true },
      ],
      generation: {
        status: 'configured',
        providerId: 'qwen',
        model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
        requestDataLeavesDevice: true,
      },
      documentParsing: {
        availability: 'available',
        runtimeReadiness: 'not_observed',
        parserId: 'qwen_ocr',
        providerId: 'qwen',
        rawSourceLeavesDevice: true,
        semanticAnalysisRequiresSeparateConsent: true,
      },
      knowledge: {
        status: 'configured',
        engineId: 'anythingllm',
        connectionScope: 'fixed_loopback',
        downstreamDisclosure: 'not_observed',
      },
      dataScope: {
        mode: 'metadata_only',
        runLookup: 'member_private_exact_request',
      },
      privacy: {
        diagnosticProjectionStored: false,
        sourceRecord: 'none',
        sensitiveContentIncluded: false,
        credentialsIncluded: false,
        providerRawResponseIncluded: false,
        remoteReceiptProven: false,
      },
    });
    for (const secret of [
      'qwen-quality-snapshot-secret-do-not-echo',
      'private-workspace-id',
      'anythingllm-quality-snapshot-secret-do-not-echo',
      'private-knowledge-target',
      '127.0.0.1',
    ]) {
      expect(response.body).not.toContain(secret);
    }
  });

  it('returns one exact member-private run projection and never returns conversation content', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const repository = new MemoryTurns();
    const harness = await createProviderAdminHarness(
      alphaPrincipal('husband'),
      new MemoryChildProfiles(),
      undefined,
      undefined,
      repository,
    );
    await harness.repository.storeResolved({
      principal: alphaPrincipal('husband'),
      requestId: REQUEST_ID,
      request: 'private child question',
      reply: 'private provider answer',
      replySource: 'provider',
      newConversation: {
        conversationId: '018f2b6c-7a00-7000-8000-777777777777',
        providerId: 'qwen',
        providerConfigurationId: '018f2b6c-7a00-8000-8000-888888888888',
        model: 'qwen-plus',
      },
      providerMetadata: {
        provider: 'qwen',
        model: 'qwen-plus',
        version: '2026-09',
        region: 'private-region',
        retention: 'private-retention',
        latencyMs: 432,
        inputUnits: 120,
        outputUnits: 32,
        correlationId: 'private-correlation-id',
        upstreamRequestId: 'private-upstream-id',
      },
      childProfileVersionUsed: 3,
      childResourceContext: {
        intent: 'toy_progress',
        status: 'retrieved',
        usedForGeneration: true,
        selectionOrigin: 'text_selection',
        target: null,
        sources: [
          {
            kind: 'toy',
            resourceId: 'private-toy-id',
            version: 2,
            label: 'private toy label',
            events: [{ eventId: 'private-event-id', version: 1, occurredOn: '2026-10-19' }],
          },
        ],
      },
    });
    const fallbackRequestId = '018f2b6c-7a00-7000-8000-dddddddddddd';
    const fallbackConversationId = '018f2b6c-7a00-7000-8000-eeeeeeeeeeee';
    await harness.repository.storeResolved({
      principal: alphaPrincipal('husband'),
      requestId: fallbackRequestId,
      request: 'private fallback question',
      reply: 'private local fallback reply',
      replySource: 'provider_fallback',
      providerFailureCode: 'timeout',
      newConversation: {
        conversationId: fallbackConversationId,
        providerId: 'qwen',
        providerConfigurationId: '018f2b6c-7a00-8000-8000-ffffffffffff',
        model: 'qwen-plus-fallback-binding',
      },
    });
    const crossHouseholdRequestId = '018f2b6c-7a00-7000-8000-aaaaaaaaaaaa';
    await harness.repository.storeResolved({
      principal: Object.freeze({
        householdId: '018f2b6c-7a00-7000-8000-bbbbbbbbbbbb',
        memberId: '018f2b6c-7a00-7000-8000-cccccccccccc',
      }),
      requestId: crossHouseholdRequestId,
      request: 'other household private question',
      reply: 'other household private reply',
      replySource: 'local_policy',
    });
    const credentials = credentialsFrom(await login(harness.app));

    const found = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/admin/quality-diagnostics/runs/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    const fallback = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/admin/quality-diagnostics/runs/${fallbackRequestId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    const absent = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/quality-diagnostics/runs/018f2b6c-7a00-7000-8000-999999999999',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    const malformed = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/quality-diagnostics/runs/not-a-request-id',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    const wife = await createProviderAdminHarness(
      alphaPrincipal('wife'),
      new MemoryChildProfiles(),
      undefined,
      undefined,
      repository,
    );
    const wifeCredentials = credentialsFrom(await login(wife.app));
    const crossMember = await wife.app.inject({
      method: 'GET',
      url: `/pilot/v1/admin/quality-diagnostics/runs/${REQUEST_ID}`,
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    const crossHousehold = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/admin/quality-diagnostics/runs/${crossHouseholdRequestId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(found.statusCode).toBe(200);
    expect(found.json()).toMatchObject({
      schemaVersion: '1',
      kind: 'conversation',
      requestId: REQUEST_ID,
      outcome: { replySource: 'provider', providerFailureCode: null },
      generation: {
        providerPath: 'completed',
        providerId: 'qwen',
        modelVersion: '2026-09',
        model: 'qwen-plus',
        latencyMs: 432,
        inputUnits: 120,
        outputUnits: 32,
        externalProviderSelected: true,
      },
      dataScope: {
        childProfile: { status: 'retrieved', version: 3, usedForGeneration: true },
        childResources: {
          intent: 'toy_progress',
          status: 'retrieved',
          sourceCount: 1,
          eventCount: 1,
          usedForGeneration: true,
        },
        knowledge: {
          status: 'not_recorded',
          sourceCount: null,
          usedForGeneration: null,
        },
      },
      privacy: {
        diagnosticProjectionStored: false,
        sourceRecord: 'existing_encrypted_turn',
        sensitiveContentIncluded: false,
        credentialsIncluded: false,
        providerRawResponseIncluded: false,
        remoteReceiptProven: false,
      },
    });
    expect(fallback.statusCode).toBe(200);
    expect(fallback.json()).toMatchObject({
      schemaVersion: '1',
      kind: 'conversation',
      requestId: fallbackRequestId,
      outcome: { replySource: 'provider_fallback', providerFailureCode: 'provider_timeout' },
      generation: {
        providerPath: 'failed',
        providerId: 'qwen',
        modelVersion: null,
        model: 'qwen-plus-fallback-binding',
        latencyMs: null,
        inputUnits: null,
        outputUnits: null,
        externalProviderSelected: true,
      },
    });
    for (const secret of [
      'private child question',
      'private provider answer',
      'private-region',
      'private-retention',
      'private-correlation-id',
      'private-upstream-id',
      'private-toy-id',
      'private toy label',
      'private-event-id',
      'private fallback question',
      'private local fallback reply',
      fallbackConversationId,
      '018f2b6c-7a00-8000-8000-ffffffffffff',
      '018f2b6c-7a00-7000-8000-777777777777',
      '888888888888',
    ]) {
      expect(found.body).not.toContain(secret);
      expect(fallback.body).not.toContain(secret);
    }
    for (const response of [absent, malformed, crossMember, crossHousehold]) {
      expect(response.statusCode).toBe(404);
      expectApiError(response.json(), { code: 'not_found', message: 'Resource not found' });
    }
    expect(repository.conversationGetInputs).toEqual([
      {
        principal: alphaPrincipal('husband'),
        conversationId: '018f2b6c-7a00-7000-8000-777777777777',
      },
      { principal: alphaPrincipal('husband'), conversationId: fallbackConversationId },
    ]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requires an authenticated active Alpha member for the provider catalog', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/generation-providers',
      headers: transportHeaders(false),
    });

    expect(response.statusCode).toBe(401);
    expectApiError(response.json(), {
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
        available: false,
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

  it('reports catalog lookup coordinates and configures Google Books without returning its key', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const mutationHeaders = providerMutationHeaders(credentials);
    const readHeaders = { ...transportHeaders(false), cookie: credentials.cookie };

    const initial = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/catalog-lookup/status',
      headers: readHeaders,
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      canManage: true,
      persistence: 'local_private_file',
      toyProviders: [
        {
          id: 'qwen_web_toy_lookup',
          available: false,
          configured: false,
          model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
          region: 'cn-beijing',
          retention: null,
        },
      ],
      bookProviders: [
        { id: 'open_library_book_lookup', available: true, configured: true },
        { id: 'google_books_book_lookup', available: false, configured: false },
        { id: 'qwen_web_book_enrichment', available: false, configured: false },
      ],
    });

    const qwen = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers: mutationHeaders,
      payload: validProviderConfiguration('qwen'),
    });
    expect(qwen.statusCode).toBe(200);
    const googleBooksKey = 'google-books-route-key-do-not-echo';
    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/catalog-lookup/google-books',
      headers: mutationHeaders,
      payload: { apiKey: googleBooksKey, approvedForCatalogLookup: true },
    });
    expect(configured.statusCode).toBe(200);
    expect(configured.body).not.toContain(googleBooksKey);
    expect(configured.json()).toMatchObject({
      toyProviders: [
        {
          id: 'qwen_web_toy_lookup',
          available: true,
          configured: true,
          model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
          retention: 'none',
        },
      ],
      bookProviders: [
        { id: 'open_library_book_lookup', available: true },
        { id: 'google_books_book_lookup', available: true, configured: true },
        { id: 'qwen_web_book_enrichment', available: true, configured: true },
      ],
    });
  });

  it('previews toy photos through the independently configured Qwen capability', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);

    const initial = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/resource-photo-intake/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({
      capability: 'resource_photo_understanding',
      available: false,
      configured: false,
      providerId: 'qwen-resource-photo-understanding',
      label: 'Qwen 玩具/图书关键线索识别',
      model: QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
      region: 'cn-beijing',
      retention: null,
      execution: 'cloud',
      sourceLeavesDevice: true,
      supportedMimeTypes: ['image/jpeg', 'image/png'],
      maxImages: MAX_RESOURCE_PHOTOS,
      maxImageBytes: MAX_RESOURCE_PHOTO_BYTES,
      maxTotalBytes: MAX_RESOURCE_PHOTO_TOTAL_BYTES,
      requiresExplicitConsent: true,
      usage: 'preview_only',
    });

    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers,
      payload: validProviderConfiguration('qwen'),
    });
    expect(configured.statusCode).toBe(200);
    expect(configured.json<ProviderAdminResponseBody>().selectedProvider).toBeNull();

    const fetcher = vi.fn<typeof fetch>(async () => {
      const output = {
        classification: { value: 'toy', confidence: 0.98 },
        insufficient: false,
        candidates: [
          {
            data: {
              name: null,
              brand: null,
              series: null,
              model: null,
              barcode: '6901234567892',
              manufacturer: null,
            },
            fieldEvidence: [
              {
                field: 'barcode',
                evidence: [
                  {
                    sourceIndex: 0,
                    evidenceKind: 'visible_text',
                    confidence: 0.98,
                    evidenceText: '6901234567892',
                  },
                ],
              },
            ],
          },
        ],
      };
      return new Response(
        JSON.stringify({
          id: 'qwen-photo-request-1',
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetcher);
    const png = resourcePhotoPngFixture();
    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/resource-photo-intake:preview',
      headers,
      payload: {
        kind: 'toy',
        sources: [{ mimeType: 'image/png', dataBase64: png.toString('base64') }],
        cloudDisclosureConsent: true,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      resourceKind: 'toy',
      classification: { value: 'toy', confidence: 0.98 },
      insufficient: false,
      candidates: [
        {
          data: {
            name: null,
            barcode: '6901234567892',
            toyTypes: [],
            playSummary: null,
            materialsSummary: null,
            advertisedAge: null,
            safetyNotice: null,
          },
          lookupQuery: {
            name: null,
            brand: null,
            model: null,
            barcode: '6901234567892',
            locale: 'zh-CN',
            region: 'CN',
          },
        },
      ],
      metadata: {
        provider: 'qwen-resource-photo-understanding',
        model: QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
        region: 'cn-beijing',
        retention: 'none',
      },
    });
    expect(fetcher).toHaveBeenCalledOnce();
    const body = fetcher.mock.calls[0]?.[1]?.body;
    expect(typeof body).toBe('string');
    expect(body).toContain(`data:image/png;base64,${png.toString('base64')}`);

    const ready = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/resource-photo-intake/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(ready.json()).toMatchObject({ available: true, configured: true, retention: 'none' });
  });

  it('keeps a cover-only book title usable when the visual model overstates insufficiency', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers,
      payload: validProviderConfiguration('qwen'),
    });

    const title = '猜猜我有多爱你';
    const fetcher = vi.fn<typeof fetch>(async () => {
      const output = {
        classification: { value: 'book', confidence: 0.96 },
        // A visual model can confuse an unknown edition with an unusable lookup.
        // The validated title candidate remains the authoritative sufficiency signal.
        insufficient: true,
        candidates: [
          {
            data: {
              title,
              subtitle: null,
              authors: [],
              publishers: [],
              isbn10: null,
              isbn13: null,
              series: null,
              volume: null,
            },
            fieldEvidence: [
              {
                field: 'title',
                evidence: [
                  {
                    sourceIndex: 0,
                    evidenceKind: 'visible_text',
                    confidence: 0.96,
                    evidenceText: title,
                  },
                ],
              },
            ],
          },
        ],
      };
      return new Response(
        JSON.stringify({
          id: 'qwen-book-cover-request-1',
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }],
          usage: { prompt_tokens: 80, completion_tokens: 16 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetcher);
    const png = resourcePhotoPngFixture();
    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/resource-photo-intake:preview',
      headers,
      payload: {
        kind: 'book',
        sources: [{ mimeType: 'image/png', dataBase64: png.toString('base64') }],
        cloudDisclosureConsent: true,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      resourceKind: 'book',
      classification: { value: 'book', confidence: 0.96 },
      insufficient: false,
      candidates: [
        {
          data: {
            title,
            authors: [],
            publishers: [],
            isbn10: null,
            isbn13: null,
          },
          lookupQuery: {
            isbn: null,
            title,
            author: null,
            publisher: null,
            locale: 'zh-CN',
          },
        },
      ],
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('strips JPEG and PNG metadata before any photo bytes leave the process', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers,
      payload: validProviderConfiguration('qwen'),
    });

    const fetcher = vi.fn<typeof fetch>(async () => {
      const output = {
        classification: { value: 'unknown', confidence: 0 },
        insufficient: true,
        candidates: [],
      };
      return new Response(
        JSON.stringify({
          id: 'private-upstream-request-id',
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetcher);
    const jpeg = resourcePhotoJpegFixture([
      { marker: 0xe1, data: Buffer.from('Exif\0\0GPSLatitude=31.2', 'latin1') },
      { marker: 0xef, data: Buffer.from('private-app15', 'latin1') },
      { marker: 0xfe, data: Buffer.from('private-comment', 'latin1') },
    ]);
    const png = resourcePhotoPngFixture([
      { type: 'tEXt', data: Buffer.from('Comment\0GPSLongitude=121.5', 'latin1') },
      { type: 'eXIf', data: Buffer.from('Exif private metadata', 'latin1') },
      { type: 'tRNS', data: Buffer.from([0x00]) },
    ]);

    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/resource-photo-intake:preview',
      headers,
      payload: {
        kind: 'toy',
        sources: [
          { mimeType: 'image/jpeg', dataBase64: jpeg.toString('base64') },
          { mimeType: 'image/png', dataBase64: png.toString('base64') },
        ],
        cloudDisclosureConsent: true,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty('metadata.upstreamRequestId');
    expect(response.body).not.toContain('private-upstream-request-id');
    const requestBody = fetcher.mock.calls[0]?.[1]?.body;
    if (typeof requestBody !== 'string') throw new Error('Expected one JSON request body');
    const decoded = JSON.parse(requestBody) as {
      messages: Array<{ content: string | Array<{ type: string; image_url?: { url?: string } }> }>;
    };
    const content = decoded.messages[1]?.content;
    if (!Array.isArray(content)) throw new Error('Expected multimodal user content');
    const sentImages = content
      .filter((part) => part.type === 'image_url')
      .map((part) => Buffer.from((part.image_url?.url ?? '').split(',')[1] ?? '', 'base64'));
    expect(sentImages).toHaveLength(2);
    const sentJpegText = sentImages[0]?.toString('latin1') ?? '';
    expect(sentJpegText).not.toContain('JFIF');
    expect(sentJpegText).not.toContain('Exif');
    expect(sentJpegText).not.toContain('GPSLatitude');
    expect(sentJpegText).not.toContain('private-app15');
    expect(sentJpegText).not.toContain('private-comment');
    const sentPngText = sentImages[1]?.toString('latin1') ?? '';
    expect(sentPngText).toContain('IHDR');
    expect(sentPngText).toContain('IDAT');
    expect(sentPngText).toContain('tRNS');
    expect(sentPngText).toContain('IEND');
    expect(sentPngText).not.toContain('tEXt');
    expect(sentPngText).not.toContain('eXIf');
    expect(sentPngText).not.toContain('GPSLongitude');
  });

  it('rejects unconsented, noncanonical and MIME-spoofed photo preview bodies before dispatch', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const authority = vi.spyOn(harness.repository, 'getActiveMemberAuthority');
    authority.mockResolvedValue({ role: 'caregiver', systemAdmin: false });
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const pngBase64 = resourcePhotoPngFixture().toString('base64');

    const attempts = [
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/toy-catalog:lookup',
        headers,
        payload: {
          provider: 'qwen_web_toy_lookup',
          query: { brand: '只有品牌', model: 'M100', locale: 'zh-CN', region: 'CN' },
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/resource-photo-intake:preview',
        headers,
        payload: {
          kind: 'book',
          sources: [{ mimeType: 'image/png', dataBase64: pngBase64 }],
          cloudDisclosureConsent: false,
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/resource-photo-intake:preview',
        headers,
        payload: {
          kind: 'toy',
          sources: [{ mimeType: 'image/jpeg', dataBase64: pngBase64 }],
          cloudDisclosureConsent: true,
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/resource-photo-intake:preview',
        headers,
        payload: {
          kind: 'toy',
          sources: [{ mimeType: 'image/png', dataBase64: `${pngBase64}\n` }],
          cloudDisclosureConsent: true,
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/resource-photo-intake:preview',
        headers,
        payload: {
          kind: 'toy',
          sources: [{ mimeType: 'image/png', dataBase64: pngBase64 }],
          cloudDisclosureConsent: true,
          unexpected: true,
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/resource-photo-intake:preview',
        headers,
        payload: {
          kind: 'toy',
          sources: Array.from({ length: MAX_RESOURCE_PHOTOS + 1 }, () => ({
            mimeType: 'image/png',
            dataBase64: pngBase64,
          })),
          cloudDisclosureConsent: true,
        },
      }),
    ];

    for (const response of attempts) {
      expect(response.statusCode).toBe(400);
      expectApiError(response.json(), { code: 'invalid_request', message: 'Request rejected' });
    }
    authority.mockResolvedValue(undefined);
    const blocked = await harness.app.inject({
      method: 'POST',
      url: '/v1/resource-photo-intake:preview',
      headers,
      payload: {
        kind: 'book',
        sources: [{ mimeType: 'image/png', dataBase64: pngBase64 }],
        cloudDisclosureConsent: true,
      },
    });
    expect(blocked.statusCode).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects an otherwise valid three-photo batch over the aggregate byte limit', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const bytes = resourcePhotoPngFixture([], Math.floor(MAX_RESOURCE_PHOTO_TOTAL_BYTES / 3) - 56);
    const dataBase64 = bytes.toString('base64');
    bytes.fill(0);

    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/resource-photo-intake:preview',
      headers,
      payload: {
        kind: 'book',
        sources: Array.from({ length: MAX_RESOURCE_PHOTOS }, () => ({
          mimeType: 'image/png',
          dataBase64,
        })),
        cloudDisclosureConsent: true,
      },
    });

    expect(response.statusCode).toBe(400);
    expectApiError(response.json(), { code: 'invalid_request', message: 'Request rejected' });
  });

  it('maps unavailable configuration and provider timeouts without exposing diagnostics', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const jpeg = resourcePhotoJpegFixture().toString('base64');
    const payload = {
      kind: 'book',
      sources: [{ mimeType: 'image/jpeg', dataBase64: jpeg }],
      cloudDisclosureConsent: true,
    };

    const unavailable = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/resource-photo-intake:preview',
      headers,
      payload,
    });
    expect(unavailable.statusCode).toBe(503);
    expectApiError(unavailable.json(), {
      code: 'resource_photo_not_configured',
      message: 'Photo recognition is not configured',
    });

    const understand = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'understandResourcePhotos')
      .mockRejectedValueOnce(
        new ProviderOperationError('PROVIDER_TIMEOUT', 'upstream private detail', true),
      );
    const timeout = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/resource-photo-intake:preview',
      headers,
      payload,
    });
    expect(timeout.statusCode).toBe(504);
    expectApiError(timeout.json(), {
      code: 'resource_photo_timeout',
      message: 'Photo recognition timed out',
    });
    expect(timeout.body).not.toContain('private detail');

    understand.mockRejectedValueOnce(
      new ProviderOperationError('PROVIDER_ABORTED', 'abort private detail', false),
    );
    const cancelled = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/resource-photo-intake:preview',
      headers,
      payload,
    });
    expect(cancelled.statusCode).toBe(503);
    expectApiError(cancelled.json(), {
      code: 'resource_photo_cancelled',
      message: 'Photo recognition was cancelled',
    });
    expect(cancelled.body).not.toContain('private detail');
  });

  it('dispatches an explicitly selected Open Library lookup without provider fallback', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    vi.spyOn(harness.repository, 'getActiveMemberAuthority').mockResolvedValue({
      role: 'caregiver',
      systemAdmin: false,
    });
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            'ISBN:9780306406157': {
              bib_key: 'ISBN:9780306406157',
              title: 'The Example Book',
              authors: [{ name: 'A. Author' }],
              publishers: [{ name: 'Example Press' }],
              publish_date: '1980',
              number_of_pages: 96,
              identifiers: { isbn_13: ['9780306406157'], openlibrary: ['OL123M'] },
              subjects: [{ name: 'Children' }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetcher);

    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/book-catalog:lookup',
      headers: providerMutationHeaders(credentials),
      payload: {
        provider: 'open_library_book_lookup',
        query: { isbn: '978-0-306-40615-7', locale: 'zh-CN' },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      provider: 'open_library_book_lookup',
      candidates: [
        {
          editionId: 'openlibrary:OL123M',
          title: 'The Example Book',
          isbn13: '9780306406157',
        },
      ],
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetchInputUrl(fetcher.mock.calls[0]![0])).toContain('openlibrary.org/api/books');
  });

  it('distinguishes empty, partial, unusable, and upstream book lookup results', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ docs: [] }))
      .mockResolvedValueOnce(
        Response.json({
          docs: [
            { key: '/works/OL1W', editions: { docs: [{ key: '/books/OL1M' }] } },
            {
              key: '/works/OL2W',
              editions: {
                docs: [
                  {
                    key: '/books/OL2M',
                    title: '合成图书',
                    number_of_pages_median: 0,
                    isbn: { discarded: 'synthetic-isbn-marker' },
                    publisher: ['示例出版社'],
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          docs: [{ key: '/works/OL1W', editions: { docs: [{ key: '/books/OL1M' }] } }],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetcher);
    const lookup = () =>
      harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/book-catalog:lookup',
        headers: providerMutationHeaders(credentials),
        payload: {
          provider: 'open_library_book_lookup',
          query: { title: '合成图书', locale: 'zh-CN' },
        },
      });

    const empty = await lookup();
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ candidates: [] });
    expect(empty.json()).not.toHaveProperty('hasDiscardedCandidates');
    const partial = await lookup();
    expect(partial.statusCode).toBe(200);
    expect(partial.json()).toMatchObject({
      hasDiscardedCandidates: true,
      candidates: [
        {
          title: '合成图书',
          pageCount: null,
          publishers: ['示例出版社'],
          omittedFields: ['pageCount', 'isbn'],
        },
      ],
    });
    expect(partial.body).not.toContain('synthetic-isbn-marker');
    const unusable = await lookup();
    expect(unusable.statusCode).toBe(502);
    expectApiError(unusable.json(), {
      code: 'catalog_response_invalid',
      message: 'Catalog provider returned an invalid response',
    });
    const upstream = await lookup();
    expect(upstream.statusCode).toBe(502);
    expectApiError(upstream.json(), {
      code: 'catalog_upstream_error',
      message: 'Catalog lookup failed',
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(
      fetcher.mock.calls.every(([url]) =>
        fetchInputUrl(url).startsWith('https://openlibrary.org/'),
      ),
    ).toBe(true);
  });

  it('isolates Qwen book sources through the API and returns only safe failure reasons', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers,
      payload: validProviderConfiguration('qwen'),
    });
    expect(configured.statusCode).toBe(200);

    const candidate = {
      externalId: 'book:api-example',
      workId: null,
      editionId: 'edition:one',
      title: '上游合成书名',
      displayOnly: 'synthetic-discarded-value',
      fieldProvenance: [{ field: 'title', sourceIds: ['source:bad', 'source:publisher'] }],
    };
    const bad = {
      sourceId: 'source:bad',
      sourceType: 'publisher',
      title: '坏来源',
      url: 'http://example.com/synthetic-discarded-url',
      summary: 'synthetic-discarded-summary',
    };
    const source = {
      ...bad,
      sourceId: 'source:publisher',
      url: 'https://example.com/synthetic-book',
    };
    const response = (content: string) =>
      Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
    const totalLimit = 524_288;
    const summaries = [
      '中'.repeat(200),
      '中'.repeat(201),
      '字'.repeat(601),
      ' 中'.repeat(4_100) + '🙂 ',
      'a'.repeat(501_000),
    ];
    const fetcher = vi.fn<typeof fetch>();
    for (const summary of summaries) {
      const content = JSON.stringify({
        candidates: [{ ...candidate, sources: [bad, { ...source, summary }] }],
      });
      if (summary.length === 501_000) expect(content.length).toBeGreaterThan(500_000);
      const reply = response(content);
      expect((await reply.clone().arrayBuffer()).byteLength).toBeLessThanOrEqual(totalLimit);
      fetcher.mockResolvedValueOnce(reply);
    }
    fetcher.mockResolvedValueOnce(
      response(JSON.stringify({ candidates: [{ ...candidate, sources: [bad] }] })),
    );
    fetcher.mockResolvedValueOnce(response('synthetic-unparseable-upstream'));
    const declaredPull = vi.fn();
    const declaredCancel = vi.fn();
    const crossedLimitCancel = vi.fn();
    let chunkCount = 0;
    fetcher.mockResolvedValueOnce(
      new Response(
        new ReadableStream<Uint8Array>(
          {
            pull: declaredPull,
            cancel: declaredCancel,
          },
          { highWaterMark: 0 },
        ),
        {
          headers: { 'content-type': 'application/json', 'content-length': String(totalLimit + 1) },
        },
      ),
    );
    fetcher.mockResolvedValueOnce(
      new Response(
        new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              chunkCount += 1;
              controller.enqueue(new Uint8Array(chunkCount === 1 ? totalLimit : 1));
            },
            cancel: crossedLimitCancel,
          },
          { highWaterMark: 0 },
        ),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    const lookup = () =>
      harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/book-catalog:lookup',
        headers,
        payload: {
          provider: 'qwen_web_book_enrichment',
          query: { title: '合成查询文本', locale: 'zh-CN' },
        },
      });

    for (const summary of summaries) {
      const result = await lookup();
      expect(result.statusCode).toBe(200);
      const resultBody = result.json<{ candidates: { sources: { summary: string }[] }[] }>();
      const returned = resultBody.candidates[0]?.sources[0]?.summary ?? '';
      expect(returned.length).toBe(summary.length);
      expect(createHash('sha256').update(returned).digest('hex')).toBe(
        createHash('sha256').update(summary).digest('hex'),
      );
      expect(resultBody).toMatchObject({
        provider: 'qwen_web_book_enrichment',
        candidates: [
          {
            title: candidate.title,
            editionId: candidate.editionId,
            sources: [{ sourceId: source.sourceId, url: source.url }],
            fieldProvenance: [{ field: 'title', sourceIds: [source.sourceId] }],
          },
        ],
      });
      expect(result.body).not.toContain('synthetic-discarded');
    }

    const summary = vi.spyOn(harness.app.log, 'info').mockImplementation(() => undefined);
    try {
      for (const reason of [
        'missing_title_source',
        'unparseable_response',
        'unparseable_response',
        'unparseable_response',
      ]) {
        const result = await lookup();
        expect(result.statusCode).toBe(502);
        const body = result.json<{ requestId: string }>();
        expect(body).toEqual({
          code: 'catalog_response_invalid',
          message: 'Catalog provider returned an invalid response',
          reason,
          requestId: body.requestId,
        });
        expect(body.requestId).toMatch(/^req-[a-z0-9]+$/u);
        expect(summary).toHaveBeenLastCalledWith(
          expect.objectContaining({
            route: '/pilot/v1/book-catalog:lookup',
            statusCode: 502,
            errorCode: 'catalog_response_invalid',
            requestId: body.requestId,
            method: 'POST',
          }),
        );
        expect(JSON.stringify(summary.mock.lastCall)).not.toMatch(
          /上游合成书名|合成查询文本|synthetic-|example\.com/u,
        );
        expect(result.body).not.toMatch(/上游合成书名|合成查询文本|synthetic-|example\.com/u);
      }
    } finally {
      summary.mockRestore();
    }
    expect(declaredPull).not.toHaveBeenCalled();
    expect(declaredCancel).toHaveBeenCalledOnce();
    expect(chunkCount).toBe(2);
    expect(crossedLimitCancel).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(summaries.length + 4);
  });

  it('uses the separately configured Qwen catalog path for barcode-only toy queries', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/generation-providers/qwen',
      headers,
      payload: validProviderConfiguration('qwen'),
    });
    expect(configured.statusCode).toBe(200);

    const candidate = {
      externalId: 'toy:api-example',
      name: '示例磁力片',
      brand: '示例品牌',
      series: null,
      model: 'M100',
      barcode: null,
      manufacturer: '示例厂商',
      toyTypes: ['积木'],
      playSummary: '连接磁力片搭建立体结构',
      materialsSummary: null,
      advertisedAge: { label: '3 岁以上', minMonths: 36, maxMonths: null },
      safetyNotice: '以实物包装说明为准',
      imageUrl: null,
      sources: [
        {
          sourceId: 'source:manufacturer',
          sourceType: 'manufacturer',
          title: '厂商产品页',
          url: 'https://example.com/toy',
          summary: '产品玩法简介',
        },
      ],
      fieldProvenance: [
        'name',
        'brand',
        'model',
        'manufacturer',
        'toyTypes',
        'playSummary',
        'advertisedAge',
        'safetyNotice',
      ].map((field) => ({ field, sourceIds: ['source:manufacturer'] })),
      abilities: [
        {
          dimension: 'visual_spatial',
          mechanism: '搭建时需要组合平面和立体形状',
          applicableActivity: '自由搭建',
          generation: 'source_statement',
          evidenceLevel: 'manufacturer',
          sourceIds: ['source:manufacturer'],
        },
      ],
    };
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: JSON.stringify({ candidates: [candidate] }) },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetcher);

    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toy-catalog:lookup',
      headers,
      payload: {
        provider: 'qwen_web_toy_lookup',
        query: { barcode: '6901234567892', locale: 'zh-CN', region: 'CN' },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      provider: 'qwen_web_toy_lookup',
      descriptor: {
        capability: 'catalog_lookup',
        catalog: 'toy',
        model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
      },
      candidates: [
        {
          name: '示例磁力片',
          abilities: [
            {
              dimension: 'visual_spatial',
              evidenceLevel: 'manufacturer',
              generation: 'source_statement',
            },
          ],
        },
      ],
    });
    expect(fetcher).toHaveBeenCalledOnce();
    const rawRequestBody = fetcher.mock.calls[0]![1]?.body;
    expect(typeof rawRequestBody).toBe('string');
    if (typeof rawRequestBody !== 'string') throw new TypeError('Expected a JSON request body');
    const requestBody = JSON.parse(rawRequestBody) as {
      enable_search?: unknown;
      model?: unknown;
      messages?: { content: string }[];
    };
    expect(requestBody.enable_search).toBe(true);
    expect(requestBody.model).toBe(DEFAULT_QWEN_WEB_CATALOG_MODEL);
    expect(JSON.parse(requestBody.messages?.[1]?.content ?? '')).toEqual({
      schemaVersion: '1',
      limit: 5,
      query: { barcode: '6901234567892', locale: 'zh-CN', region: 'CN' },
    });
  });

  it('rejects catalog queries at the API boundary when shared byte and identifier contracts fail', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);

    const attempts = [
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/toy-catalog:lookup',
        headers,
        payload: {
          provider: 'qwen_web_toy_lookup',
          query: { name: '中'.repeat(41), locale: 'zh-CN', region: 'CN' },
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/toy-catalog:lookup',
        headers,
        payload: {
          provider: 'qwen_web_toy_lookup',
          query: { name: '积木', barcode: 'ABC.123', locale: 'zh-CN', region: 'CN' },
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/toy-catalog:lookup',
        headers,
        payload: {
          provider: 'qwen_web_toy_lookup',
          query: { barcode: '6901234567890', locale: 'zh-CN', region: 'CN' },
        },
      }),
      await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/book-catalog:lookup',
        headers,
        payload: {
          provider: 'open_library_book_lookup',
          query: { isbn: '9780306406158', locale: 'zh-CN' },
        },
      }),
    ];

    for (const response of attempts) {
      expect(response.statusCode).toBe(400);
      expectApiError(response.json(), { code: 'invalid_request', message: 'Request rejected' });
    }
    expect(fetcher).not.toHaveBeenCalled();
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

    const correctedDatasetId = 'd8ff85178b3d22f0c32e1353bd230117';
    const retargeted = await harness.app.inject({
      method: 'PATCH',
      url: '/pilot/v1/admin/knowledge-engine/target',
      headers,
      payload: {
        engineId: 'ragflow',
        targetId: correctedDatasetId,
        approvedForLocalKnowledge: true,
      },
    });
    expect(retargeted.statusCode).toBe(200);
    expect(retargeted.body).not.toContain(apiKey);
    expect(retargeted.json()).toMatchObject({
      engineId: 'ragflow',
      configured: true,
      targetId: correctedDatasetId,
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
                  dataset_id: correctedDatasetId,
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
        targetId: correctedDatasetId,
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

  it('downloads and deletes only the exact current knowledge draft behind admin, CSRF, and confirmation gates', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const sourceBytes = Buffer.from('synthetic draft source');
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-sources',
      headers,
      payload: {
        sourceKey: 'draft-to-delete',
        sourceType: 'other',
        title: '待删除草稿',
        versionLabel: 'v1',
        publisher: '本地测试',
        source: {
          fileName: 'draft.txt',
          mimeType: 'text/plain',
          dataBase64: sourceBytes.toString('base64'),
        },
        approvedForKnowledge: true,
      },
    });
    expect(created.statusCode).toBe(200);
    const draft = created.json<{
      sources: Array<{ versionId: string; recordRevision: number; syncState: null }>;
    }>().sources[0]!;
    expect(draft).toMatchObject({ recordRevision: 1, syncState: null });

    const downloaded = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/source`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.rawPayload).toEqual(sourceBytes);
    expect(downloaded.headers['content-disposition']).toContain('filename="knowledge-source.txt"');
    expect(downloaded.headers['content-disposition']).toContain("filename*=UTF-8''draft.txt");
    expect(downloaded.body).not.toContain('knowledge-catalog');

    const missingCsrf = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}`,
      headers: { ...transportHeaders(true), cookie: credentials.cookie },
      payload: {
        expectedRevision: draft.recordRevision,
        confirmation: '永久删除知识资料草稿',
      },
    });
    expect(missingCsrf.statusCode).toBe(403);

    const stale = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}`,
      headers,
      payload: {
        expectedRevision: draft.recordRevision + 1,
        confirmation: '永久删除知识资料草稿',
      },
    });
    expect(stale.statusCode).toBe(409);
    expectApiError(stale.json(), {
      code: 'knowledge_source_version_conflict',
      message: 'Knowledge source changed; reload before continuing',
    });

    const deleted = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}`,
      headers,
      payload: {
        expectedRevision: draft.recordRevision,
        confirmation: '永久删除知识资料草稿',
      },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({ managedRetrievalEnforced: false, sources: [] });

    const gone = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/source`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(gone.statusCode).toBe(404);

    const wifeHarness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const wifeCredentials = credentialsFrom(await login(wifeHarness.app));
    const forbidden = await wifeHarness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/admin/knowledge-sources/11111111-1111-4111-8111-111111111111',
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedRevision: 1, confirmation: '永久删除知识资料草稿' },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('creates an immutable public knowledge draft, publishes it to AnythingLLM, and allowlists retrieval', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const configured = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/knowledge-engine',
      headers,
      payload: {
        engineId: 'anythingllm',
        apiKey: 'anythingllm-secret-do-not-echo',
        targetId: 'parenting-standards',
        approvedForLocalKnowledge: true,
      },
    });
    expect(configured.statusCode).toBe(200);

    const initial = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/knowledge-sources',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({
      canManage: true,
      engineConfigured: true,
      publishSupported: true,
      managedRetrievalEnforced: false,
      sources: [],
    });

    const draftPayload = {
      sourceKey: 'ws-t-423',
      sourceType: 'official_standard',
      title: '7岁以下儿童生长标准',
      versionLabel: '2022',
      publisher: '国家卫生健康委员会',
      documentNumber: 'WS/T 423—2022',
      publishedOn: '2022-09-19',
      effectiveOn: '2023-03-01',
      sourceUrl: 'https://www.nhc.gov.cn/official.pdf',
      source: {
        fileName: 'WS-T-423-2022.pdf',
        mimeType: 'application/pdf',
        dataBase64: Buffer.from('%PDF-1.7 synthetic official standard').toString('base64'),
      },
      approvedForKnowledge: true,
    } as const;
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-sources',
      headers,
      payload: draftPayload,
    });
    expect(created.statusCode).toBe(200);
    const draft = created.json<{
      sources: Array<{
        versionId: string;
        status: string;
        contentSha256: string;
        recordRevision: number;
      }>;
    }>().sources[0]!;
    expect(draft).toMatchObject({ status: 'draft' });
    expect(draft.versionId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(draft.contentSha256).toMatch(/^[0-9a-f]{64}$/u);

    const duplicate = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-sources',
      headers,
      payload: draftPayload,
    });
    expect(duplicate.statusCode).toBe(409);
    expectApiError(duplicate.json(), {
      code: 'knowledge_source_version_exists',
      message: 'Knowledge source version already exists',
    });

    const managedDocumentName = `pakb-${draft.versionId}.pdf-upload.json`;
    const managedDocumentLocation = `custom-documents/${managedDocumentName}`;
    let managedTitle = '';
    let managedDocumentPresent = false;
    let managedDocumentAttached = false;
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/v1/workspaces')) {
        return new Response(
          JSON.stringify({
            workspaces: [{ name: 'Parenting standards', slug: 'parenting-standards' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return new Response(
          JSON.stringify({
            workspace: [
              {
                slug: 'parenting-standards',
                documents: managedDocumentAttached ? [{ docpath: managedDocumentLocation }] : [],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        const documents = managedDocumentPresent
          ? [{ name: managedDocumentName, title: managedTitle }]
          : [];
        return new Response(
          JSON.stringify({
            folder: 'custom-documents',
            documents,
            totalCount: documents.length,
            hasMore: false,
            error: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/document/upload')) {
        const form = init?.body as FormData;
        const metadataValue = form.get('metadata');
        if (typeof metadataValue !== 'string') throw new TypeError('Expected metadata');
        const metadata = JSON.parse(metadataValue) as { title: string };
        managedTitle = metadata.title;
        managedDocumentPresent = true;
        managedDocumentAttached = true;
        expect(form.get('addToWorkspaces')).toBe('parenting-standards');
        return new Response(
          JSON.stringify({
            success: true,
            error: null,
            documents: [
              {
                location: managedDocumentLocation,
                name: managedDocumentName,
                title: managedTitle,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 'manual-document',
              text: '不受产品目录管理的旧文档。',
              metadata: { title: 'manual.pdf' },
              score: 0.99,
            },
            {
              id: 'managed-document',
              text: '本标准规定了7岁以下儿童生长水平与营养状况的评价方法。',
              metadata: { title: managedTitle },
              score: 0.96,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetcher);
    try {
      const stalePublish = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: {
          expectedRevision: draft.recordRevision + 1,
          approvedForPublication: true,
        },
      });
      expect(stalePublish.statusCode).toBe(409);
      expect(stalePublish.json()).toMatchObject({ code: 'knowledge_source_version_conflict' });
      expect(fetcher).not.toHaveBeenCalled();

      const published = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: draft.recordRevision, approvedForPublication: true },
      });
      expect(published.statusCode).toBe(200);
      expect(published.json()).toMatchObject({
        managedRetrievalEnforced: true,
        sources: [{ versionId: draft.versionId, status: 'published' }],
      });

      const preview = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/knowledge-retrieval-preview',
        headers,
        payload: { query: '20月龄儿童生长评价' },
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.json()).toMatchObject({
        total: 1,
        chunks: [
          {
            id: 'managed-document',
            documentId: draft.versionId,
            documentName: '7岁以下儿童生长标准（2022）',
          },
        ],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preflights publication, persists unknown outcomes, and resumes one exact managed identity', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/knowledge-engine',
      headers,
      payload: {
        engineId: 'anythingllm',
        apiKey: 'anythingllm-publish-fence-secret-do-not-echo',
        targetId: 'wrong-workspace',
        approvedForLocalKnowledge: true,
      },
    });
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-sources',
      headers,
      payload: {
        sourceKey: 'publish-fence',
        sourceType: 'official_standard',
        title: '发布恢复测试资料',
        versionLabel: '2026',
        publisher: '本地测试',
        source: {
          fileName: 'publish-fence.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from('publication recovery source').toString('base64'),
        },
        approvedForKnowledge: true,
      },
    });
    const draft = created.json<{
      sources: Array<{ versionId: string; recordRevision: number }>;
    }>().sources[0]!;
    const documentName = `pakb-${draft.versionId}.txt-upload.json`;
    const documentLocation = `custom-documents/${documentName}`;
    let managedTitle = '';
    let documentPresent = false;
    let attached = false;
    let loseFirstUploadResponse = true;
    let ambiguousInventory = false;
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = fetchInputUrl(input);
      if (url.endsWith('/api/v1/workspaces')) {
        return json({ workspaces: [{ slug: 'parenting-standards' }] });
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        const documents = documentPresent
          ? ambiguousInventory
            ? [
                { name: documentName, title: managedTitle },
                { name: `${documentName}-duplicate`, title: managedTitle },
              ]
            : [{ name: documentName, title: managedTitle }]
          : [];
        return json({
          folder: 'custom-documents',
          documents,
          totalCount: documents.length,
          hasMore: false,
          error: null,
        });
      }
      if (url.endsWith('/api/v1/document/upload')) {
        const form = init?.body;
        if (!(form instanceof FormData)) throw new TypeError('Expected upload form');
        const metadataValue = form.get('metadata');
        if (typeof metadataValue !== 'string') throw new TypeError('Expected upload metadata');
        managedTitle = (JSON.parse(metadataValue) as { title: string }).title;
        documentPresent = true;
        attached = true;
        if (loseFirstUploadResponse) {
          loseFirstUploadResponse = false;
          throw new TypeError('Synthetic response loss after remote commit');
        }
        throw new TypeError('A recovered document must not be uploaded again');
      }
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        return json({
          workspace: [
            {
              slug: 'parenting-standards',
              documents: attached ? [{ docpath: documentLocation }] : [],
            },
          ],
        });
      }
      throw new TypeError(`Unexpected AnythingLLM request: ${url}`);
    });
    vi.stubGlobal('fetch', fetcher);
    try {
      const invalidTarget = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: 1, approvedForPublication: true },
      });
      expect(invalidTarget.statusCode).toBe(400);
      expect(invalidTarget.json()).toMatchObject({ code: 'knowledge_source_target_invalid' });
      expect(fetcher).toHaveBeenCalledOnce();

      const afterInvalidTarget = await harness.app.inject({
        method: 'GET',
        url: '/pilot/v1/admin/knowledge-sources',
        headers: { ...transportHeaders(false), cookie: credentials.cookie },
      });
      expect(afterInvalidTarget.json()).toMatchObject({
        managedRetrievalEnforced: false,
        sources: [{ recordRevision: 1, syncState: null }],
      });

      const retargeted = await harness.app.inject({
        method: 'PATCH',
        url: '/pilot/v1/admin/knowledge-engine/target',
        headers,
        payload: {
          engineId: 'anythingllm',
          targetId: 'parenting-standards',
          approvedForLocalKnowledge: true,
        },
      });
      expect(retargeted.statusCode).toBe(200);

      const callsBeforeStale = fetcher.mock.calls.length;
      const stale = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: 2, approvedForPublication: true },
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ code: 'knowledge_source_version_conflict' });
      expect(fetcher).toHaveBeenCalledTimes(callsBeforeStale);

      const unknown = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: 1, approvedForPublication: true },
      });
      expect(unknown.statusCode).toBe(502);
      expect(unknown.json()).toMatchObject({ code: 'provider_upstream_error' });

      const pending = await harness.app.inject({
        method: 'GET',
        url: '/pilot/v1/admin/knowledge-sources',
        headers: { ...transportHeaders(false), cookie: credentials.cookie },
      });
      expect(pending.json()).toMatchObject({
        managedRetrievalEnforced: true,
        sources: [
          {
            status: 'draft',
            recordRevision: 2,
            syncState: 'publish_pending',
          },
        ],
      });

      const pendingDelete = await harness.app.inject({
        method: 'DELETE',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}`,
        headers,
        payload: {
          expectedRevision: 2,
          confirmation: '永久删除知识资料草稿',
        },
      });
      expect(pendingDelete.statusCode).toBe(409);
      expect(pendingDelete.json()).toMatchObject({ code: 'knowledge_source_action_invalid' });

      const blockedRetarget = await harness.app.inject({
        method: 'PATCH',
        url: '/pilot/v1/admin/knowledge-engine/target',
        headers,
        payload: {
          engineId: 'anythingllm',
          targetId: 'other-workspace',
          approvedForLocalKnowledge: true,
        },
      });
      expect(blockedRetarget.statusCode).toBe(409);
      expect(blockedRetarget.json()).toMatchObject({ code: 'knowledge_source_target_in_use' });

      ambiguousInventory = true;
      const ambiguousRetry = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: 2, approvedForPublication: true },
      });
      expect(ambiguousRetry.statusCode).toBe(409);
      expect(ambiguousRetry.json()).toMatchObject({ code: 'knowledge_source_remote_ambiguous' });

      ambiguousInventory = false;
      const recovered = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: 2, approvedForPublication: true },
      });
      expect(recovered.statusCode).toBe(200);
      expect(recovered.json()).toMatchObject({
        managedRetrievalEnforced: true,
        sources: [{ status: 'published', recordRevision: 3, syncState: 'indexed' }],
      });
      expect(
        fetcher.mock.calls.filter(([input]) =>
          fetchInputUrl(input).endsWith('/api/v1/document/upload'),
        ),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('recovers a rebuild whose remote upload committed before the local mapping update', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/knowledge-engine',
      headers,
      payload: {
        engineId: 'anythingllm',
        apiKey: 'anythingllm-rebuild-recovery-secret-do-not-echo',
        targetId: 'parenting-standards',
        approvedForLocalKnowledge: true,
      },
    });
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-sources',
      headers,
      payload: {
        sourceKey: 'rebuild-recovery',
        sourceType: 'clinical_guideline',
        title: '重建恢复测试资料',
        versionLabel: 'v1',
        publisher: '本地测试',
        source: {
          fileName: 'rebuild-recovery.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from('rebuild recovery source').toString('base64'),
        },
        approvedForKnowledge: true,
      },
    });
    const draft = created.json<{
      sources: Array<{ versionId: string; recordRevision: number }>;
    }>().sources[0]!;
    let uploadCount = 0;
    let documentName: string | undefined;
    let managedTitle = '';
    let attached = false;
    let forceLocalRevisionDuringUpload = false;
    const documentLocation = () =>
      documentName === undefined ? undefined : `custom-documents/${documentName}`;
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = fetchInputUrl(input);
      if (url.endsWith('/api/v1/workspaces')) {
        return json({ workspaces: [{ slug: 'parenting-standards' }] });
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        const documents =
          documentName === undefined ? [] : [{ name: documentName, title: managedTitle }];
        return json({
          folder: 'custom-documents',
          documents,
          totalCount: documents.length,
          hasMore: false,
          error: null,
        });
      }
      if (url.endsWith('/api/v1/document/upload')) {
        const form = init?.body;
        if (!(form instanceof FormData)) throw new TypeError('Expected upload form');
        const metadataValue = form.get('metadata');
        if (typeof metadataValue !== 'string') throw new TypeError('Expected upload metadata');
        managedTitle = (JSON.parse(metadataValue) as { title: string }).title;
        uploadCount += 1;
        documentName = `pakb-${draft.versionId}.txt-upload-${uploadCount}.json`;
        attached = true;
        if (forceLocalRevisionDuringUpload) {
          forceLocalRevisionDuringUpload = false;
          await harness.knowledgeCatalog.recordSyncCheck({
            versionId: draft.versionId,
            expectedRevision: 4,
            syncState: 'unavailable',
          });
        }
        return json({
          success: true,
          error: null,
          documents: [{ location: documentLocation(), name: documentName, title: managedTitle }],
        });
      }
      if (url.endsWith('/api/v1/workspace/parenting-standards')) {
        const location = documentLocation();
        return json({
          workspace: [
            {
              slug: 'parenting-standards',
              documents: attached && location !== undefined ? [{ docpath: location }] : [],
            },
          ],
        });
      }
      throw new TypeError(`Unexpected AnythingLLM request: ${url}`);
    });
    vi.stubGlobal('fetch', fetcher);
    try {
      const published = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: 1, approvedForPublication: true },
      });
      expect(published.statusCode).toBe(200);
      expect(published.json()).toMatchObject({
        sources: [{ recordRevision: 3, syncState: 'indexed' }],
      });

      documentName = undefined;
      attached = false;
      const missing = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/sync-check`,
        headers,
        payload: { expectedRevision: 3 },
      });
      expect(missing.statusCode).toBe(200);
      expect(missing.json()).toMatchObject({
        sources: [{ recordRevision: 4, syncState: 'remote_missing' }],
      });

      forceLocalRevisionDuringUpload = true;
      const unknown = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/rebuild`,
        headers,
        payload: { expectedRevision: 4, approvedForRebuild: true },
      });
      expect(unknown.statusCode).toBe(503);
      expect(unknown.json()).toMatchObject({ code: 'knowledge_source_sync_incomplete' });
      expect(uploadCount).toBe(2);

      const checked = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/sync-check`,
        headers,
        payload: { expectedRevision: 5 },
      });
      expect(checked.statusCode).toBe(200);
      expect(checked.json()).toMatchObject({
        sources: [{ recordRevision: 6, syncState: 'remote_missing' }],
      });

      const recovered = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/rebuild`,
        headers,
        payload: { expectedRevision: 6, approvedForRebuild: true },
      });
      expect(recovered.statusCode).toBe(200);
      expect(recovered.json()).toMatchObject({
        sources: [{ recordRevision: 7, syncState: 'indexed' }],
      });
      expect(uploadCount).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('persists partial withdrawal, retries exact cleanup, and keeps zero-candidate governance latched', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/admin/knowledge-engine',
      headers,
      payload: {
        engineId: 'anythingllm',
        apiKey: 'anythingllm-lifecycle-secret-do-not-echo',
        targetId: 'parenting-standards',
        approvedForLocalKnowledge: true,
      },
    });
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-sources',
      headers,
      payload: {
        sourceKey: 'managed-lifecycle',
        sourceType: 'official_standard',
        title: '受管知识资料',
        versionLabel: '2026',
        publisher: '本地测试',
        source: {
          fileName: 'managed.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from('managed lifecycle source').toString('base64'),
        },
        approvedForKnowledge: true,
      },
    });
    const draft = created.json<{
      sources: Array<{ versionId: string; recordRevision: number }>;
    }>().sources[0]!;
    const documentName = `pakb-${draft.versionId}.txt-upload.json`;
    const documentLocation = `custom-documents/${documentName}`;
    let managedTitle = '';
    let documentPresent = false;
    let attached = false;
    let ambiguousInventory = false;
    let prefixAmbiguousInventory = false;
    let recoverableInventory = false;
    let failNextPermanentDelete = true;
    let lastRetrievalLimit: number | undefined;
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = fetchInputUrl(input);
      if (url.endsWith('/api/v1/workspaces')) {
        return json({ workspaces: [{ slug: 'parenting-standards' }] });
      }
      if (url.includes('/api/v1/documents/folder/custom-documents')) {
        const documents = prefixAmbiguousInventory
          ? [
              { name: `pakb-${draft.versionId}.txt-first.json`, title: managedTitle },
              { name: `pakb-${draft.versionId}.txt-second.json`, title: managedTitle },
            ]
          : recoverableInventory
            ? [{ name: `pakb-${draft.versionId}.txt-alternate.json`, title: managedTitle }]
            : documentPresent
              ? ambiguousInventory
                ? [
                    { name: documentName, title: managedTitle },
                    { name: documentName, title: managedTitle },
                  ]
                : [{ name: documentName, title: managedTitle }]
              : [];
        return json({
          folder: 'custom-documents',
          documents,
          totalCount: documents.length,
          hasMore: false,
          error: null,
        });
      }
      if (url.endsWith('/api/v1/document/upload')) {
        const form = init?.body;
        if (!(form instanceof FormData)) throw new TypeError('Expected upload form');
        const metadataValue = form.get('metadata');
        if (typeof metadataValue !== 'string') throw new TypeError('Expected upload metadata');
        managedTitle = (JSON.parse(metadataValue) as { title: string }).title;
        documentPresent = true;
        attached = true;
        return json({
          success: true,
          error: null,
          documents: [{ location: documentLocation, name: documentName, title: managedTitle }],
        });
      }
      if (
        url.endsWith('/api/v1/workspace/parenting-standards') &&
        (init?.method ?? 'GET') === 'GET'
      ) {
        return json({
          workspace: [
            {
              slug: 'parenting-standards',
              documents: attached ? [{ docpath: documentLocation }] : [],
            },
          ],
        });
      }
      if (url.endsWith('/api/v1/workspace/parenting-standards/update-embeddings')) {
        if (typeof init?.body !== 'string') throw new TypeError('Expected JSON request body');
        const body = JSON.parse(init.body) as { adds: string[]; deletes: string[] };
        if (body.deletes.includes(documentLocation)) attached = false;
        if (body.adds.includes(documentLocation)) attached = true;
        return json({ workspace: { slug: 'parenting-standards' } });
      }
      if (url.endsWith('/api/v1/system/remove-documents')) {
        if (failNextPermanentDelete) {
          failNextPermanentDelete = false;
          return json({ error: 'synthetic failure' }, 503);
        }
        documentPresent = false;
        return json({ success: true, message: 'removed' });
      }
      if (url.endsWith('/api/v1/workspace/parenting-standards/vector-search')) {
        if (typeof init?.body !== 'string') throw new TypeError('Expected JSON request body');
        const body = JSON.parse(init.body) as { topN: number };
        lastRetrievalLimit = body.topN;
        return json({
          results: [
            {
              id: 'unmanaged-manual-document',
              text: '不属于产品目录的手工文档。',
              metadata: { title: 'manual-document.txt' },
              score: 0.99,
            },
          ],
        });
      }
      throw new TypeError(`Unexpected AnythingLLM request: ${url}`);
    });
    vi.stubGlobal('fetch', fetcher);
    try {
      const published = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/publish`,
        headers,
        payload: { expectedRevision: draft.recordRevision, approvedForPublication: true },
      });
      expect(published.statusCode).toBe(200);
      const publishedSource = published.json<{
        sources: Array<{ recordRevision: number; syncState: string }>;
      }>().sources[0]!;
      expect(publishedSource).toMatchObject({ recordRevision: 3, syncState: 'indexed' });

      const blockedPublishedRetarget = await harness.app.inject({
        method: 'PATCH',
        url: '/pilot/v1/admin/knowledge-engine/target',
        headers,
        payload: {
          engineId: 'anythingllm',
          targetId: 'other-workspace',
          approvedForLocalKnowledge: true,
        },
      });
      expect(blockedPublishedRetarget.statusCode).toBe(409);
      expect(blockedPublishedRetarget.json()).toMatchObject({
        code: 'knowledge_source_target_in_use',
      });

      const checked = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/sync-check`,
        headers,
        payload: { expectedRevision: publishedSource.recordRevision },
      });
      expect(checked.statusCode).toBe(200);
      const checkedSource = checked.json<{
        sources: Array<{ recordRevision: number; syncState: string }>;
      }>().sources[0]!;
      expect(checkedSource).toMatchObject({ recordRevision: 4, syncState: 'indexed' });

      documentPresent = false;
      attached = false;
      const missingCheck = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/sync-check`,
        headers,
        payload: { expectedRevision: 4 },
      });
      expect(missingCheck.statusCode).toBe(200);
      expect(missingCheck.json()).toMatchObject({
        sources: [{ recordRevision: 5, syncState: 'remote_missing' }],
      });

      const rebuilt = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/rebuild`,
        headers,
        payload: { expectedRevision: 5, approvedForRebuild: true },
      });
      expect(rebuilt.statusCode).toBe(200);
      expect(rebuilt.json()).toMatchObject({
        sources: [{ recordRevision: 6, syncState: 'indexed' }],
      });
      expect(documentPresent).toBe(true);
      expect(attached).toBe(true);

      documentPresent = false;
      attached = false;
      prefixAmbiguousInventory = true;
      const ambiguousRebuild = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/rebuild`,
        headers,
        payload: { expectedRevision: 6, approvedForRebuild: true },
      });
      expect(ambiguousRebuild.statusCode).toBe(409);
      expect(ambiguousRebuild.json()).toMatchObject({
        code: 'knowledge_source_remote_ambiguous',
      });
      prefixAmbiguousInventory = false;
      documentPresent = true;
      attached = true;
      ambiguousInventory = true;
      const destructiveCallCount = () =>
        fetcher.mock.calls.filter(([input]) => {
          const url = fetchInputUrl(input);
          return (
            url.endsWith('/api/v1/workspace/parenting-standards/update-embeddings') ||
            url.endsWith('/api/v1/system/remove-documents')
          );
        }).length;
      const destructiveCallsBeforeAmbiguousWithdrawal = destructiveCallCount();

      const partial = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/withdraw`,
        headers,
        payload: {
          expectedRevision: 7,
          confirmation: '撤回并清理知识资料',
        },
      });
      expect(partial.statusCode).toBe(503);
      expectApiError(partial.json(), {
        code: 'knowledge_source_cleanup_incomplete',
        message: 'Knowledge source is safe locally, but external synchronization is incomplete',
      });
      expect(destructiveCallCount()).toBe(destructiveCallsBeforeAmbiguousWithdrawal);
      ambiguousInventory = false;

      const afterPartial = await harness.app.inject({
        method: 'GET',
        url: '/pilot/v1/admin/knowledge-sources',
        headers: { ...transportHeaders(false), cookie: credentials.cookie },
      });
      const failedSource = afterPartial.json<{
        managedRetrievalEnforced: boolean;
        sources: Array<{
          status: string;
          recordRevision: number;
          syncState: string;
          sourceAvailable: boolean;
        }>;
      }>();
      expect(failedSource).toMatchObject({
        managedRetrievalEnforced: true,
        sources: [
          {
            status: 'withdrawn',
            recordRevision: 9,
            syncState: 'cleanup_failed',
            sourceAvailable: true,
          },
        ],
      });

      const blockedCleanupRetarget = await harness.app.inject({
        method: 'PATCH',
        url: '/pilot/v1/admin/knowledge-engine/target',
        headers,
        payload: {
          engineId: 'anythingllm',
          targetId: 'other-workspace',
          approvedForLocalKnowledge: true,
        },
      });
      expect(blockedCleanupRetarget.statusCode).toBe(409);
      expect(blockedCleanupRetarget.json()).toMatchObject({
        code: 'knowledge_source_target_in_use',
      });
      const blockedCleanupReconfiguration = await harness.app.inject({
        method: 'PUT',
        url: '/pilot/v1/admin/knowledge-engine',
        headers,
        payload: {
          engineId: 'ragflow',
          apiKey: 'ragflow-replacement-secret-do-not-echo',
          targetId: 'c7ee74067a2c11efb21d0242ac120006',
          approvedForLocalKnowledge: true,
        },
      });
      expect(blockedCleanupReconfiguration.statusCode).toBe(409);
      expect(blockedCleanupReconfiguration.json()).toMatchObject({
        code: 'knowledge_source_target_in_use',
      });

      const callsBeforeUnconfirmedRetry = fetcher.mock.calls.length;
      const unconfirmedRetry = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/cleanup-retry`,
        headers,
        payload: { expectedRevision: 9 },
      });
      expect(unconfirmedRetry.statusCode).toBe(400);
      expect(fetcher).toHaveBeenCalledTimes(callsBeforeUnconfirmedRetry);

      const callsBeforeStaleRetry = fetcher.mock.calls.length;
      const staleRetry = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/cleanup-retry`,
        headers,
        payload: { expectedRevision: 8, confirmation: '重试并清理知识资料' },
      });
      expect(staleRetry.statusCode).toBe(409);
      expect(fetcher).toHaveBeenCalledTimes(callsBeforeStaleRetry);

      const preview = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/admin/knowledge-retrieval-preview',
        headers,
        payload: { query: '已撤回的资料' },
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.json()).toMatchObject({ total: 0, chunks: [] });
      expect(lastRetrievalLimit).toBe(12);

      documentPresent = false;
      attached = false;
      recoverableInventory = true;
      const destructiveCallsBeforeRecoverableRetry = destructiveCallCount();
      const recoverableRetry = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/cleanup-retry`,
        headers,
        payload: { expectedRevision: 9, confirmation: '重试并清理知识资料' },
      });
      expect(recoverableRetry.statusCode).toBe(503);
      expect(destructiveCallCount()).toBe(destructiveCallsBeforeRecoverableRetry);

      recoverableInventory = false;
      documentPresent = true;
      attached = true;

      const failedRetry = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/cleanup-retry`,
        headers,
        payload: { expectedRevision: 10, confirmation: '重试并清理知识资料' },
      });
      expect(failedRetry.statusCode).toBe(503);

      documentPresent = false;
      attached = false;
      const destructiveCallsBeforeMissingRetry = destructiveCallCount();
      const cleaned = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/cleanup-retry`,
        headers,
        payload: { expectedRevision: 11, confirmation: '重试并清理知识资料' },
      });
      expect(cleaned.statusCode).toBe(200);
      expect(cleaned.json()).toMatchObject({
        managedRetrievalEnforced: true,
        sources: [
          {
            status: 'withdrawn',
            recordRevision: 12,
            syncState: 'cleanup_complete',
            sourceAvailable: false,
          },
        ],
      });
      expect(destructiveCallCount()).toBe(destructiveCallsBeforeMissingRetry);
      const callsAfterCleanup = fetcher.mock.calls.length;
      const repeatedCleanup = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/cleanup-retry`,
        headers,
        payload: { expectedRevision: 12, confirmation: '重试并清理知识资料' },
      });
      expect(repeatedCleanup.statusCode).toBe(409);
      expect(repeatedCleanup.json()).toMatchObject({ code: 'knowledge_source_action_invalid' });
      expect(fetcher).toHaveBeenCalledTimes(callsAfterCleanup);

      const releasedRetarget = await harness.app.inject({
        method: 'PATCH',
        url: '/pilot/v1/admin/knowledge-engine/target',
        headers,
        payload: {
          engineId: 'anythingllm',
          targetId: 'other-workspace',
          approvedForLocalKnowledge: true,
        },
      });
      expect(releasedRetarget.statusCode).toBe(200);

      const unavailableSource = await harness.app.inject({
        method: 'GET',
        url: `/pilot/v1/admin/knowledge-sources/${draft.versionId}/source`,
        headers: { ...transportHeaders(false), cookie: credentials.cookie },
      });
      expect(unavailableSource.statusCode).toBe(409);
      expectApiError(unavailableSource.json(), {
        code: 'knowledge_source_source_unavailable',
        message: 'Knowledge source original is unavailable',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('previews public knowledge metadata without creating a draft or calling a model', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const sourceText = [
      '中华人民共和国卫生行业标准',
      'WS/T 423—2022',
      '7岁以下儿童生长标准',
      '2022年9月19日 发布',
      '2023年3月1日 实施',
      '国家卫生健康委员会 发布',
    ].join('\n');
    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-source-metadata-preview',
      headers,
      payload: {
        source: {
          fileName: 'WS-T-423-2022.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from(sourceText).toString('base64'),
        },
        approvedForKnowledge: true,
        semanticAnalysisConsent: false,
      },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toEqual({
      extractionProvider: 'local_text',
      analysisVersion: 'local-alpha-knowledge-metadata-v1',
      recognizedLineCount: 6,
      suggestions: {
        sourceKey: 'ws-t-423',
        sourceType: 'official_standard',
        title: '7岁以下儿童生长标准',
        versionLabel: '2022',
        publisher: '国家卫生健康委员会',
        documentNumber: 'WS/T 423—2022',
        publishedOn: '2022-09-19',
        effectiveOn: '2023-03-01',
      },
      model: { status: 'not_requested', failureCode: null },
    });

    const collection = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/admin/knowledge-sources',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(collection.json()).toMatchObject({ sources: [] });
  });

  it('uses the fast front-matter Docling profile for PDF knowledge metadata', async () => {
    const rawDocument = new TestRawDocumentProvider();
    const harness = await createProviderAdminHarness(
      alphaPrincipal('husband'),
      undefined,
      undefined,
      rawDocument,
    );
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-source-metadata-preview',
      headers,
      payload: {
        source: {
          fileName: 'large-public-standard.pdf',
          mimeType: 'application/pdf',
          dataBase64: Buffer.from('%PDF-1.7\nsynthetic').toString('base64'),
        },
        approvedForKnowledge: true,
        semanticAnalysisConsent: false,
      },
    });

    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ extractionProvider: 'docling_local' });
    expect(rawDocument.calls).toHaveLength(1);
    expect(rawDocument.calls[0]).toMatchObject({
      sourceKind: 'inline_pdf',
      mimeType: 'application/pdf',
      timeoutMs: 90_000,
      processing: {
        pageRange: [1, 4],
        tableStructure: 'disabled',
      },
    });
  });

  it('refuses provider and knowledge mutations for members without the administrator duty', async () => {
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
    const knowledgeMetadataPreviewed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/admin/knowledge-source-metadata-preview',
      headers,
      payload: {
        source: {
          fileName: 'standard.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from('public standard').toString('base64'),
        },
        approvedForKnowledge: true,
        semanticAnalysisConsent: false,
      },
    });
    const knowledgeRetargeted = await harness.app.inject({
      method: 'PATCH',
      url: '/pilot/v1/admin/knowledge-engine/target',
      headers,
      payload: {
        engineId: 'anythingllm',
        targetId: 'parenting-standards',
        approvedForLocalKnowledge: true,
      },
    });

    for (const response of [
      configured,
      selected,
      documentParserSelected,
      tested,
      knowledgeMetadataPreviewed,
      knowledgeRetargeted,
    ]) {
      expect(response.statusCode).toBe(403);
      expectApiError(response.json(), { code: 'forbidden', message: 'Request forbidden' });
    }
    expect(harness.providerAdmin.publicState(false).providers).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'minimax', configured: false })]),
    );
  });

  it('uses current administrator grants for existing provider, catalog and knowledge sessions', async () => {
    for (const identity of ['wife', 'husband'] as const) {
      const harness = await createProviderAdminHarness(alphaPrincipal(identity));
      const headers = providerMutationHeaders(credentialsFrom(await login(harness.app)));
      const bytes = Buffer.from('Synthetic reference edition');
      const draft = await harness.knowledgeCatalog.createDraft({
        sourceKey: 'member-download',
        sourceType: 'other',
        versionLabel: '1',
        title: 'Reading fixture',
        publisher: 'Synthetic',
        fileName: 'fixture.txt',
        mimeType: 'text/plain',
        bytes,
        approvedForKnowledge: true,
      });
      const download = () =>
        harness.app.inject({
          method: 'GET',
          url: '/v1/admin/knowledge-sources/' + draft.versionId + '/source',
          headers,
        });
      const authority = vi.spyOn(harness.repository, 'getActiveMemberAuthority');
      const role = identity === 'wife' ? 'primary_guardian' : 'co_guardian';
      for (const systemAdmin of [true, false]) {
        authority.mockResolvedValue({ role, systemAdmin });
        for (const endpoint of [
          'admin/generation-providers',
          'admin/knowledge-engine',
          'admin/knowledge-sources',
          'catalog-lookup/status',
        ]) {
          const state = await harness.app.inject({
            method: 'GET',
            url: '/v1/' + endpoint,
            headers,
          });
          expect(state.statusCode).toBe(200);
          expect(state.json()).toMatchObject({ canManage: systemAdmin });
        }
        const original = await download();
        expect(original.statusCode).toBe(200);
        expect(original.rawPayload).toEqual(bytes);
        const write = await harness.app.inject({
          method: 'PUT',
          url: '/v1/admin/generation-providers/minimax',
          headers,
          payload: validProviderConfiguration('minimax'),
        });
        expect(write.statusCode).toBe(systemAdmin ? 200 : 403);
      }
      vi.spyOn(harness.repository, 'hasActiveAuthority').mockResolvedValue(false);
      expect((await download()).statusCode).toBe(401);
    }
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
      await harness.app.inject({
        method: 'PATCH',
        url: '/pilot/v1/admin/knowledge-engine/target',
        headers: withOriginOnly,
        payload: {
          engineId: 'anythingllm',
          targetId: 'parenting-standards',
          approvedForLocalKnowledge: true,
        },
      }),
      await harness.app.inject({
        method: 'PATCH',
        url: '/pilot/v1/admin/knowledge-engine/target',
        headers: withCsrfOnly,
        payload: {
          engineId: 'anythingllm',
          targetId: 'parenting-standards',
          approvedForLocalKnowledge: true,
        },
      }),
    ];

    for (const response of attempts) {
      expect(response.statusCode).toBe(403);
      expectApiError(response.json(), { code: 'forbidden', message: 'Request forbidden' });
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
      expectApiError(response.json(), {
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
        { id: 'local_pipeline', selected: false, available: false },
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
        { id: 'local_pipeline', selected: true, available: false },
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
        { id: 'local_pipeline', selected: false, available: false },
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
      expectApiError(response.json(), { code, message });
      expect(response.body).not.toContain(configuration.apiKey);
      expect(response.body).not.toContain(upstreamPrivateDetail);
    },
  );

  it('blocks private-turn generation until an administrator selects a configured provider', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('husband'));
    const credentials = credentialsFrom(await login(harness.app));

    const response = await postTurn(harness.app, credentials, '还没有选择模型供应商。');

    expect(response.statusCode).toBe(503);
    expectApiError(response.json(), {
      code: 'generation_provider_not_selected',
      message: 'Generation provider is not selected',
    });
    expect(harness.repository.storeCalls).toHaveLength(0);
  });
});

const D1_TOY_ID = '018f2b6c-7a10-7000-8000-444444444444';
const D1_BOOK_ID = '018f2b6c-7a11-7000-8000-555555555555';
const D1_ABILITY_ID = '018f2b6c-7a12-7000-8000-666666666666';
const D1_CHALLENGE_ID = '018f2b6c-7a13-7000-8000-777777777777';
const D1_GOAL_ID = '018f2b6c-7a14-7000-8000-888888888888';
const D1_PLAY_EVENT_ID = '018f2b6c-7a15-7000-8000-999999999999';
const D1_READING_EVENT_ID = '018f2b6c-7a16-7000-8000-aaaaaaaaaaaa';
const D1_CREATED_AT = '2026-08-28T00:00:01.000Z';
const D1_UPDATED_AT = '2026-08-28T00:00:02.000Z';
const UUID_V7_TEST_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

type D1ToyRepositoryMethod =
  | 'list'
  | 'preflight'
  | 'get'
  | 'create'
  | 'update'
  | 'archive'
  | 'restore'
  | 'deleteToy'
  | 'listAbilityLinks'
  | 'createAbilityLink'
  | 'updateAbilityLink'
  | 'deleteAbilityLink'
  | 'listChallenges'
  | 'createChallenge'
  | 'updateChallenge'
  | 'retireChallenge'
  | 'deleteChallenge'
  | 'listPlayEvents'
  | 'createPlayEvent'
  | 'updatePlayEvent'
  | 'deletePlayEvent';

type D1BookRepositoryMethod =
  | 'list'
  | 'preflight'
  | 'get'
  | 'create'
  | 'update'
  | 'archive'
  | 'restore'
  | 'deleteBook'
  | 'listGoals'
  | 'createGoal'
  | 'updateGoal'
  | 'retireGoal'
  | 'deleteGoal'
  | 'listReadingEvents'
  | 'createReadingEvent'
  | 'updateReadingEvent'
  | 'deleteReadingEvent';

type D1AsyncRepositoryMock = ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<unknown>>>;

type D1RepositoryMocks = Readonly<{
  toys: Record<D1ToyRepositoryMethod, D1AsyncRepositoryMock>;
  books: Record<D1BookRepositoryMethod, D1AsyncRepositoryMock>;
}>;

function d1RepositoryMocks(runtimeDatabase: LocalPilotRuntimeDatabaseBundle): D1RepositoryMocks {
  return runtimeDatabase as unknown as D1RepositoryMocks;
}

function d1ToyData() {
  return {
    name: '12 片动物拼图',
    brand: '测试品牌',
    series: null,
    model: 'PUZZLE-12',
    barcode: null,
    manufacturer: null,
    toyType: '拼图',
    playDescription: '把动物拼片放回对应位置',
    material: '木质',
    recommendedAge: { minimumMonths: 18, maximumMonths: 36 },
    safetyNotes: null,
    acquiredOn: '2026-08-01',
    acquisitionMethod: '购买',
    tags: ['拼图'],
    notes: null,
    imageUrl: null,
    catalogSource: null,
    fieldSources: [{ field: 'name', origin: 'user', providerId: null, sourceUrl: null }],
    holdingStatus: 'held' as const,
    purchaseChannel: null,
    purchaseAmount: null,
    purchaseCurrency: null,
  };
}

function d1BookData() {
  return {
    title: '小熊和最好的爸爸',
    subtitle: null,
    authors: ['阿兰德·丹姆'],
    translators: ['漆仰平'],
    illustrators: [],
    publisher: '贵州人民出版社',
    publishedOn: '2020年6月',
    edition: null,
    binding: '平装',
    pageCount: 28,
    language: 'zh-CN',
    isbn10: null,
    isbn13: '9787221078809',
    series: null,
    volumeNumber: null,
    subjects: ['亲子关系'],
    bookType: '绘本',
    recommendedAge: { minimumMonths: 18, maximumMonths: 48 },
    description: null,
    coverUrl: null,
    acquiredOn: '2026-08-02',
    acquisitionMethod: '购买',
    tags: ['睡前阅读'],
    notes: null,
    catalogSource: null,
    fieldSources: [{ field: 'title', origin: 'user', providerId: null, sourceUrl: null }],
    holdingStatus: 'held' as const,
    purchaseChannel: null,
    purchaseAmount: null,
    purchaseCurrency: null,
  };
}

function d1ToyRecord(status: 'active' | 'archived' = 'active') {
  return {
    toyId: D1_TOY_ID,
    version: status === 'archived' ? 4 : 3,
    status,
    toy: d1ToyData(),
    createdAt: D1_CREATED_AT,
    updatedAt: D1_UPDATED_AT,
    ...(status === 'archived' ? { archivedAt: D1_UPDATED_AT } : {}),
  };
}

function d1BookRecord(status: 'active' | 'archived' = 'active') {
  return {
    bookId: D1_BOOK_ID,
    version: status === 'archived' ? 6 : 5,
    status,
    book: d1BookData(),
    createdAt: D1_CREATED_AT,
    updatedAt: D1_UPDATED_AT,
    ...(status === 'archived' ? { archivedAt: D1_UPDATED_AT } : {}),
  };
}

function d1AbilityLink(abilityLinkId = D1_ABILITY_ID) {
  return {
    abilityLinkId,
    toyId: D1_TOY_ID,
    version: 2,
    link: {
      dimension: 'fine_motor',
      summary: '练习手眼协调和精细动作',
      sourceType: 'manufacturer',
      evidenceLevel: 'manufacturer',
      derivation: 'source_statement',
      sourceUrls: ['https://example.com/toy'],
      notes: null,
    },
    createdAt: D1_CREATED_AT,
    updatedAt: D1_UPDATED_AT,
  };
}

function d1Challenge(challengeId = D1_CHALLENGE_ID, status: 'active' | 'retired' = 'active') {
  return {
    challengeId,
    toyId: D1_TOY_ID,
    version: status === 'retired' ? 4 : 3,
    status,
    challenge: { title: '独立完成拼图', successCriteria: '无需提示完成', sortOrder: 1 },
    createdAt: D1_CREATED_AT,
    updatedAt: D1_UPDATED_AT,
    ...(status === 'retired' ? { retiredAt: D1_UPDATED_AT } : {}),
  };
}

function d1Goal(goalId = D1_GOAL_ID, status: 'active' | 'retired' = 'active') {
  return {
    goalId,
    bookId: D1_BOOK_ID,
    version: status === 'retired' ? 8 : 7,
    status,
    goal: {
      type: 'comprehension',
      title: '复述主要情节',
      successCriteria: '能说出两个关键情节',
      sortOrder: 2,
    },
    createdAt: D1_CREATED_AT,
    updatedAt: D1_UPDATED_AT,
    ...(status === 'retired' ? { retiredAt: D1_UPDATED_AT } : {}),
  };
}

function d1PlayEvent() {
  return {
    eventId: D1_PLAY_EVENT_ID,
    toyId: D1_TOY_ID,
    version: 9,
    event: {
      occurredOn: '2026-08-20',
      challengeId: D1_CHALLENGE_ID,
      playMode: 'independent',
      observationStage: 'completed_independently',
      notes: '独立完成',
    },
    createdAt: D1_CREATED_AT,
    updatedAt: D1_UPDATED_AT,
  };
}

function d1ReadingEvent() {
  return {
    eventId: D1_READING_EVENT_ID,
    bookId: D1_BOOK_ID,
    version: 10,
    event: {
      occurredOn: '2026-08-21',
      goalId: D1_GOAL_ID,
      readingMode: 'discussion',
      observationStage: 'completed_with_support',
      comprehensionSignals: ['recall', 'retell'],
      notes: '能够复述开头',
    },
    createdAt: D1_CREATED_AT,
    updatedAt: D1_UPDATED_AT,
  };
}

describe('local Alpha toy and book routes', () => {
  it('reports child-resource persistence failures without blaming the model provider', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    const database = d1RepositoryMocks(harness.runtimeDatabase);
    database.books.createReadingEvent.mockRejectedValueOnce(new LocalPilotBookPersistenceError());
    const readingKey = Buffer.alloc(32, 37).toString('base64url');

    const response = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/books/${D1_BOOK_ID}/reading-events`,
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': readingKey },
      payload: {
        idempotencyKey: readingKey,
        event: {
          occurredOn: '2026-08-21',
          goalId: null,
          readingMode: 'co_reading',
          observationStage: 'completed_with_support',
          comprehensionSignals: ['recognition'],
          notes: '能够指出封面角色',
        },
      },
    });

    expect(response.statusCode).toBe(503);
    expectApiError(response.json(), {
      code: 'child_resource_unavailable',
      message: 'Child resource store is unavailable',
    });
  });

  it('maps a missing child profile for reading events without calling another event path', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    const database = d1RepositoryMocks(harness.runtimeDatabase);
    database.books.createReadingEvent.mockRejectedValueOnce(
      new LocalPilotBookProfileRequiredError(),
    );
    const readingKey = Buffer.alloc(32, 38).toString('base64url');

    const response = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/books/${D1_BOOK_ID}/reading-events`,
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': readingKey },
      payload: {
        idempotencyKey: readingKey,
        event: {
          occurredOn: '2026-08-21',
          goalId: null,
          readingMode: 'co_reading',
          observationStage: 'completed_with_support',
          comprehensionSignals: ['recognition'],
          notes: '能够指出封面角色',
        },
      },
    });

    expect(response.statusCode).toBe(409);
    expectApiError(response.json(), {
      code: 'child_profile_required',
      message: 'Confirm the child profile before recording timeline events',
    });
    expect(database.books.createReadingEvent).toHaveBeenCalledOnce();
    expect(database.books.updateReadingEvent).not.toHaveBeenCalled();
    expect(database.toys.createPlayEvent).not.toHaveBeenCalled();
  });

  it('preserves a zero-month lower age bound and rejects a zero page count before persistence', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    const database = d1RepositoryMocks(harness.runtimeDatabase);
    database.toys.create.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ toyId: string; toy: Record<string, unknown> }>;
      return Object.freeze({
        toyId: input.toyId,
        version: 1,
        status: 'active' as const,
        toy: {
          holdingStatus: 'held',
          purchaseChannel: null,
          purchaseAmount: null,
          purchaseCurrency: null,
          ...input.toy,
        },
        createdAt: D1_CREATED_AT,
        updatedAt: D1_CREATED_AT,
      });
    });
    const toyKey = Buffer.alloc(32, 39).toString('base64url');
    const toy = {
      ...d1ToyData(),
      recommendedAge: { minimumMonths: 0, maximumMonths: 12 },
    };

    const createdToy = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys',
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': toyKey },
      payload: { idempotencyKey: toyKey, toy },
    });

    expect(createdToy.statusCode).toBe(201);
    expect(
      createdToy.json<{ toy: { toy: { recommendedAge: unknown } } }>().toy.toy.recommendedAge,
    ).toEqual({ minimumMonths: 0, maximumMonths: 12 });
    const createInput = database.toys.create.mock.calls[0]?.[0] as
      Readonly<{ toy: Readonly<{ recommendedAge: unknown }> }> | undefined;
    expect(createInput?.toy.recommendedAge).toEqual(toy.recommendedAge);

    const bookKey = Buffer.alloc(32, 40).toString('base64url');
    const invalidBook = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/books',
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': bookKey },
      payload: {
        idempotencyKey: bookKey,
        book: { ...d1BookData(), pageCount: 0 },
      },
    });

    expect(invalidBook.statusCode).toBe(400);
    expectApiError(invalidBook.json(), { code: 'invalid_request', message: 'Request rejected' });
    expect(database.books.create).not.toHaveBeenCalled();
  });

  it('preflights duplicate resources with one attempt key and requires explicit create confirmation', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    const database = d1RepositoryMocks(harness.runtimeDatabase);
    const idempotencyKey = Buffer.alloc(32, 91).toString('base64url');
    const headers = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': idempotencyKey,
    };
    const match = {
      toyId: D1_TOY_ID,
      version: 3,
      status: 'active',
      holdingStatus: 'held',
      strength: 'strong',
      reason: 'brand_and_model',
      name: d1ToyData().name,
      updatedAt: D1_UPDATED_AT,
    };
    const duplicateConfirmation = Buffer.alloc(32, 92).toString('base64url');
    database.toys.preflight.mockResolvedValue({
      matches: Object.freeze([match]),
      duplicateConfirmation,
    });
    database.toys.create
      .mockRejectedValueOnce(new LocalPilotToyDuplicateConfirmationError())
      .mockResolvedValue(d1ToyRecord());

    const preflight = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys/preflight',
      headers,
      payload: { idempotencyKey, toy: d1ToyData() },
    });
    expect(preflight.statusCode).toBe(200);
    expect(preflight.json()).toEqual({ matches: [match], duplicateConfirmation });

    const blocked = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys',
      headers,
      payload: { idempotencyKey, toy: d1ToyData() },
    });
    expect(blocked.statusCode).toBe(409);
    expectApiError(blocked.json(), {
      code: 'child_resource_duplicate_confirmation_required',
      message: 'Duplicate confirmation required',
    });
    expect(database.toys.create).toHaveBeenCalledOnce();

    const missingConsent = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys',
      headers,
      payload: { idempotencyKey, toy: d1ToyData(), duplicateConfirmation },
    });
    expect(missingConsent.statusCode).toBe(400);
    expect(database.toys.create).toHaveBeenCalledOnce();

    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys',
      headers,
      payload: { idempotencyKey, toy: d1ToyData(), createAnyway: true, duplicateConfirmation },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      toy: { toyId: D1_TOY_ID, toy: { holdingStatus: 'held' } },
    });
    expect(database.toys.create).toHaveBeenCalledTimes(2);

    const replayed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys',
      headers,
      payload: { idempotencyKey, toy: d1ToyData() },
    });
    expect(replayed.statusCode).toBe(201);
    expect(database.toys.create).toHaveBeenCalledTimes(3);

    const preflightInputs = database.toys.preflight.mock.calls.map((call) => call[0]);
    expect(preflightInputs).toHaveLength(1);
    const createInputs = database.toys.create.mock.calls.map(
      (call) =>
        call[0] as Readonly<{
          toyId: string;
          idempotencyKey: string;
          createAnyway?: true;
          duplicateConfirmation?: string;
        }>,
    );
    const derivedToyId = createInputs[0]?.toyId;
    expect(derivedToyId).toMatch(UUID_V7_TEST_PATTERN);
    expect(createInputs.map(({ toyId, idempotencyKey }) => ({ toyId, idempotencyKey }))).toEqual([
      { toyId: derivedToyId, idempotencyKey },
      { toyId: derivedToyId, idempotencyKey },
      { toyId: derivedToyId, idempotencyKey },
    ]);
    expect(createInputs.map((input) => input.createAnyway)).toEqual([undefined, true, undefined]);
    expect(createInputs.map((input) => input.duplicateConfirmation)).toEqual([
      undefined,
      duplicateConfirmation,
      undefined,
    ]);

    await harness.app.close();
  });

  it('creates independent toy/book records and dated events with server-derived UUIDv7 IDs', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    const database = harness.runtimeDatabase as unknown as {
      toys: { create: D1AsyncRepositoryMock; createPlayEvent: D1AsyncRepositoryMock };
      books: { create: D1AsyncRepositoryMock; createReadingEvent: D1AsyncRepositoryMock };
    };
    database.toys.create.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ toyId: string; toy: Record<string, unknown> }>;
      return Object.freeze({
        toyId: input.toyId,
        version: 1,
        status: 'active' as const,
        toy: {
          holdingStatus: 'held',
          purchaseChannel: null,
          purchaseAmount: null,
          purchaseCurrency: null,
          ...input.toy,
        },
        createdAt: '2026-08-28T00:00:01.000Z',
        updatedAt: '2026-08-28T00:00:01.000Z',
      });
    });
    database.books.create.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ bookId: string; book: Record<string, unknown> }>;
      return Object.freeze({
        bookId: input.bookId,
        version: 1,
        status: 'active' as const,
        book: {
          holdingStatus: 'held',
          purchaseChannel: null,
          purchaseAmount: null,
          purchaseCurrency: null,
          ...input.book,
        },
        createdAt: '2026-08-28T00:00:01.000Z',
        updatedAt: '2026-08-28T00:00:01.000Z',
      });
    });
    database.toys.createPlayEvent.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ toyId: string; eventId: string; data: unknown }>;
      return Object.freeze({
        eventId: input.eventId,
        toyId: input.toyId,
        version: 1,
        event: input.data,
        createdAt: '2026-08-28T00:00:02.000Z',
        updatedAt: '2026-08-28T00:00:02.000Z',
      });
    });
    database.books.createReadingEvent.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ bookId: string; eventId: string; data: unknown }>;
      return Object.freeze({
        eventId: input.eventId,
        bookId: input.bookId,
        version: 1,
        event: input.data,
        createdAt: '2026-08-28T00:00:02.000Z',
        updatedAt: '2026-08-28T00:00:02.000Z',
      });
    });

    const toyKey = Buffer.alloc(32, 41).toString('base64url');
    const toy = {
      name: '12 片动物拼图',
      brand: '测试品牌',
      series: null,
      model: 'PUZZLE-12',
      barcode: null,
      manufacturer: null,
      toyType: '拼图',
      playDescription: '把动物拼片放回对应位置',
      material: '木质',
      recommendedAge: { minimumMonths: 18, maximumMonths: 36 },
      safetyNotes: null,
      acquiredOn: '2026-08-01',
      acquisitionMethod: '购买',
      tags: ['拼图'],
      notes: null,
      imageUrl: null,
      catalogSource: null,
      fieldSources: [{ field: 'name', origin: 'user', providerId: null, sourceUrl: null }],
    };
    const createdToy = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys',
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': toyKey },
      payload: { idempotencyKey: toyKey, toy },
    });
    expect(createdToy.statusCode).toBe(201);
    const toyId = createdToy.json<{ toy: { toyId: string } }>().toy.toyId;
    expect(toyId).toMatch(/^[0-9a-f-]+$/u);
    expect(toyId.slice(14, 15)).toBe('7');

    const bookKey = Buffer.alloc(32, 42).toString('base64url');
    const book = {
      title: '小熊和最好的爸爸',
      subtitle: null,
      authors: ['阿兰德·丹姆'],
      translators: ['漆仰平'],
      illustrators: [],
      publisher: '贵州人民出版社',
      publishedOn: null,
      edition: null,
      binding: '平装',
      pageCount: 28,
      language: 'zh-CN',
      isbn10: null,
      isbn13: '9787221078809',
      series: null,
      volumeNumber: null,
      subjects: ['亲子关系'],
      bookType: '绘本',
      recommendedAge: { minimumMonths: 18, maximumMonths: 48 },
      description: null,
      coverUrl: null,
      acquiredOn: '2026-08-02',
      acquisitionMethod: '购买',
      tags: ['睡前阅读'],
      notes: null,
      catalogSource: null,
      fieldSources: [{ field: 'title', origin: 'user', providerId: null, sourceUrl: null }],
    };
    const createdBook = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/books',
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': bookKey },
      payload: { idempotencyKey: bookKey, book },
    });
    expect(createdBook.statusCode).toBe(201);
    const bookId = createdBook.json<{ book: { bookId: string } }>().book.bookId;
    expect(bookId.slice(14, 15)).toBe('7');
    expect(bookId).not.toBe(toyId);

    const playKey = Buffer.alloc(32, 43).toString('base64url');
    const play = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/toys/${toyId}/play-events`,
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': playKey },
      payload: {
        idempotencyKey: playKey,
        event: {
          occurredOn: '2026-08-20',
          challengeId: null,
          playMode: 'guided',
          observationStage: 'exploring',
          notes: '会主动寻找边角拼片',
        },
      },
    });
    expect(play.statusCode).toBe(201);
    const playBody = play.json<{ playEvent: { eventId: string } }>();
    expect(playBody).toMatchObject({
      playEvent: { toyId, version: 1, event: { observationStage: 'exploring' } },
    });
    expect(playBody.playEvent.eventId).toMatch(UUID_V7_TEST_PATTERN);

    const readingKey = Buffer.alloc(32, 44).toString('base64url');
    const reading = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/books/${bookId}/reading-events`,
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': readingKey },
      payload: {
        idempotencyKey: readingKey,
        event: {
          occurredOn: '2026-08-21',
          goalId: null,
          readingMode: 'co_reading',
          observationStage: 'completed_with_support',
          comprehensionSignals: ['recognition', 'recall'],
          notes: '能指出小熊和爸爸',
        },
      },
    });
    expect(reading.statusCode).toBe(201);
    const readingBody = reading.json<{ readingEvent: { eventId: string } }>();
    expect(readingBody).toMatchObject({
      readingEvent: {
        bookId,
        version: 1,
        event: { readingMode: 'co_reading', comprehensionSignals: ['recognition', 'recall'] },
      },
    });
    expect(readingBody.readingEvent.eventId).toMatch(UUID_V7_TEST_PATTERN);

    expect(database.toys.create).toHaveBeenCalledOnce();
    expect(database.books.create).toHaveBeenCalledOnce();
    expect(database.toys.createPlayEvent).toHaveBeenCalledOnce();
    expect(database.books.createReadingEvent).toHaveBeenCalledOnce();
    expect(database.toys.create).toHaveBeenCalledWith(
      { principal, toyId, idempotencyKey: toyKey, toy },
      expect.any(AbortSignal),
    );
    expect(database.books.create).toHaveBeenCalledWith(
      { principal, bookId, idempotencyKey: bookKey, book },
      expect.any(AbortSignal),
    );
    expect(database.toys.createPlayEvent).toHaveBeenCalledWith(
      {
        principal,
        toyId,
        eventId: playBody.playEvent.eventId,
        idempotencyKey: playKey,
        data: {
          occurredOn: '2026-08-20',
          challengeId: null,
          playMode: 'guided',
          observationStage: 'exploring',
          notes: '会主动寻找边角拼片',
        },
      },
      expect.any(AbortSignal),
    );
    expect(database.books.createReadingEvent).toHaveBeenCalledWith(
      {
        principal,
        bookId,
        eventId: readingBody.readingEvent.eventId,
        idempotencyKey: readingKey,
        data: {
          occurredOn: '2026-08-21',
          goalId: null,
          readingMode: 'co_reading',
          observationStage: 'completed_with_support',
          comprehensionSignals: ['recognition', 'recall'],
          notes: '能指出小熊和爸爸',
        },
      },
      expect.any(AbortSignal),
    );
  });

  it('routes complete toy/book top-level lifecycle calls with scoped query and version inputs', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    const readHeaders = { ...transportHeaders(false), cookie: credentials.cookie };
    const mutationHeaders = providerMutationHeaders(credentials);
    const database = d1RepositoryMocks(harness.runtimeDatabase);

    database.toys.list.mockResolvedValue({
      items: Object.freeze([d1ToyRecord()]),
      nextCursor: 'toy-cursor-out',
    });
    database.toys.get.mockResolvedValue({
      ...d1ToyRecord(),
      abilityLinks: Object.freeze([d1AbilityLink()]),
      challenges: Object.freeze([d1Challenge()]),
    });
    database.toys.listPlayEvents.mockResolvedValue({
      items: Object.freeze([d1PlayEvent()]),
      nextCursor: 'toy-event-cursor-out',
    });
    database.toys.update.mockResolvedValue(d1ToyRecord());
    database.toys.archive.mockResolvedValue(d1ToyRecord('archived'));
    database.toys.restore.mockResolvedValue(d1ToyRecord());
    database.toys.deleteToy.mockResolvedValue(undefined);

    database.books.list.mockResolvedValue({
      items: Object.freeze([d1BookRecord()]),
      nextCursor: 'book-cursor-out',
    });
    database.books.get.mockResolvedValue({
      ...d1BookRecord(),
      goals: Object.freeze([d1Goal()]),
    });
    database.books.listReadingEvents.mockResolvedValue({
      items: Object.freeze([d1ReadingEvent()]),
      nextCursor: 'book-event-cursor-out',
    });
    database.books.update.mockResolvedValue(d1BookRecord());
    database.books.archive.mockResolvedValue(d1BookRecord('archived'));
    database.books.restore.mockResolvedValue(d1BookRecord());
    database.books.deleteBook.mockResolvedValue(undefined);

    const toyList = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/toys?status=archived&holdingStatus=sold&query=PUZZLE-12&cursor=toy-cursor-in&limit=17',
      headers: readHeaders,
    });
    expect(
      toyList.statusCode,
      `${toyList.body}; list calls=${String(database.toys.list.mock.calls.length)}`,
    ).toBe(200);
    expect(toyList.json()).toMatchObject({
      items: [{ toyId: D1_TOY_ID }],
      nextCursor: 'toy-cursor-out',
    });
    const toyDetail = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/toys/${D1_TOY_ID}`,
      headers: readHeaders,
    });
    expect(toyDetail.statusCode).toBe(200);
    expect(toyDetail.json()).toMatchObject({
      toy: { toyId: D1_TOY_ID },
      abilityLinks: [{ abilityLinkId: D1_ABILITY_ID }],
      challenges: [{ challengeId: D1_CHALLENGE_ID }],
      playEvents: [{ eventId: D1_PLAY_EVENT_ID }],
      nextEventCursor: 'toy-event-cursor-out',
    });
    expect(
      (
        await harness.app.inject({
          method: 'PATCH',
          url: `/pilot/v1/toys/${D1_TOY_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 3, toy: d1ToyData() },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'POST',
          url: `/pilot/v1/toys/${D1_TOY_ID}/archive`,
          headers: mutationHeaders,
          payload: { expectedVersion: 4 },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'POST',
          url: `/pilot/v1/toys/${D1_TOY_ID}/restore`,
          headers: mutationHeaders,
          payload: { expectedVersion: 5 },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'DELETE',
          url: `/pilot/v1/toys/${D1_TOY_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 6, confirmCascade: true },
        })
      ).json(),
    ).toEqual({ deleted: true });

    const bookList = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/books?status=active&holdingStatus=held&query=9787221078809&cursor=book-cursor-in&limit=23',
      headers: readHeaders,
    });
    expect(bookList.statusCode).toBe(200);
    expect(bookList.json()).toMatchObject({
      items: [{ bookId: D1_BOOK_ID }],
      nextCursor: 'book-cursor-out',
    });
    const bookDetail = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/books/${D1_BOOK_ID}`,
      headers: readHeaders,
    });
    expect(bookDetail.statusCode).toBe(200);
    expect(bookDetail.json()).toMatchObject({
      book: { bookId: D1_BOOK_ID },
      goals: [{ goalId: D1_GOAL_ID }],
      readingEvents: [{ eventId: D1_READING_EVENT_ID }],
      nextEventCursor: 'book-event-cursor-out',
    });
    expect(
      (
        await harness.app.inject({
          method: 'PATCH',
          url: `/pilot/v1/books/${D1_BOOK_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 5, book: d1BookData() },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'POST',
          url: `/pilot/v1/books/${D1_BOOK_ID}/archive`,
          headers: mutationHeaders,
          payload: { expectedVersion: 6 },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'POST',
          url: `/pilot/v1/books/${D1_BOOK_ID}/restore`,
          headers: mutationHeaders,
          payload: { expectedVersion: 7 },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'DELETE',
          url: `/pilot/v1/books/${D1_BOOK_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 8, confirmCascade: true },
        })
      ).json(),
    ).toEqual({ deleted: true });

    expect(database.toys.list).toHaveBeenCalledWith(
      {
        principal,
        status: 'archived',
        holdingStatus: 'sold',
        query: 'PUZZLE-12',
        cursor: 'toy-cursor-in',
        limit: 17,
      },
      expect.any(AbortSignal),
    );
    expect(database.toys.get).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID },
      expect.any(AbortSignal),
    );
    expect(database.toys.listPlayEvents).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, limit: 50 },
      expect.any(AbortSignal),
    );
    expect(database.toys.update).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, expectedVersion: 3, toy: d1ToyData() },
      expect.any(AbortSignal),
    );
    expect(database.toys.archive).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, expectedVersion: 4 },
      expect.any(AbortSignal),
    );
    expect(database.toys.restore).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, expectedVersion: 5 },
      expect.any(AbortSignal),
    );
    expect(database.toys.deleteToy).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, expectedVersion: 6, confirmCascade: true },
      expect.any(AbortSignal),
    );

    expect(database.books.list).toHaveBeenCalledWith(
      {
        principal,
        status: 'active',
        holdingStatus: 'held',
        query: '9787221078809',
        cursor: 'book-cursor-in',
        limit: 23,
      },
      expect.any(AbortSignal),
    );
    expect(database.books.get).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID },
      expect.any(AbortSignal),
    );
    expect(database.books.listReadingEvents).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, limit: 50 },
      expect.any(AbortSignal),
    );
    expect(database.books.update).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, expectedVersion: 5, book: d1BookData() },
      expect.any(AbortSignal),
    );
    expect(database.books.archive).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, expectedVersion: 6 },
      expect.any(AbortSignal),
    );
    expect(database.books.restore).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, expectedVersion: 7 },
      expect.any(AbortSignal),
    );
    expect(database.books.deleteBook).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, expectedVersion: 8, confirmCascade: true },
      expect.any(AbortSignal),
    );
  });

  it('routes ability, challenge, goal, and paged event lifecycle inputs without losing IDs', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    const readHeaders = { ...transportHeaders(false), cookie: credentials.cookie };
    const mutationHeaders = providerMutationHeaders(credentials);
    const database = d1RepositoryMocks(harness.runtimeDatabase);
    const abilityData = d1AbilityLink().link;
    const challengeData = d1Challenge().challenge;
    const goalData = d1Goal().goal;
    const playEventData = d1PlayEvent().event;
    const readingEventData = d1ReadingEvent().event;

    database.toys.listAbilityLinks.mockResolvedValue(Object.freeze([d1AbilityLink()]));
    database.toys.createAbilityLink.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ abilityLinkId: string; data: typeof abilityData }>;
      return { ...d1AbilityLink(input.abilityLinkId), link: input.data };
    });
    database.toys.updateAbilityLink.mockResolvedValue(d1AbilityLink());
    database.toys.deleteAbilityLink.mockResolvedValue(undefined);
    database.toys.listChallenges.mockResolvedValue(Object.freeze([d1Challenge()]));
    database.toys.createChallenge.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ challengeId: string; data: typeof challengeData }>;
      return { ...d1Challenge(input.challengeId), challenge: input.data };
    });
    database.toys.updateChallenge.mockResolvedValue(d1Challenge());
    database.toys.retireChallenge.mockResolvedValue(d1Challenge(D1_CHALLENGE_ID, 'retired'));
    database.toys.deleteChallenge.mockResolvedValue(undefined);
    database.toys.listPlayEvents.mockResolvedValue({
      items: Object.freeze([d1PlayEvent()]),
      nextCursor: 'play-cursor-out',
    });
    database.toys.updatePlayEvent.mockResolvedValue(d1PlayEvent());
    database.toys.deletePlayEvent.mockResolvedValue(undefined);

    database.books.listGoals.mockResolvedValue(Object.freeze([d1Goal()]));
    database.books.createGoal.mockImplementation(async (...args: unknown[]) => {
      const input = args[0] as Readonly<{ goalId: string; data: typeof goalData }>;
      return { ...d1Goal(input.goalId), goal: input.data };
    });
    database.books.updateGoal.mockResolvedValue(d1Goal());
    database.books.retireGoal.mockResolvedValue(d1Goal(D1_GOAL_ID, 'retired'));
    database.books.deleteGoal.mockResolvedValue(undefined);
    database.books.listReadingEvents.mockResolvedValue({
      items: Object.freeze([d1ReadingEvent()]),
      nextCursor: 'reading-cursor-out',
    });
    database.books.updateReadingEvent.mockResolvedValue(d1ReadingEvent());
    database.books.deleteReadingEvent.mockResolvedValue(undefined);

    const abilityList = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/toys/${D1_TOY_ID}/abilities`,
      headers: readHeaders,
    });
    expect(abilityList.statusCode).toBe(200);
    expect(abilityList.json()).toMatchObject({
      abilityLinks: [{ abilityLinkId: D1_ABILITY_ID }],
    });
    const abilityKey = Buffer.alloc(32, 61).toString('base64url');
    const createdAbility = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/toys/${D1_TOY_ID}/abilities`,
      headers: { ...mutationHeaders, 'idempotency-key': abilityKey },
      payload: { idempotencyKey: abilityKey, abilityLink: abilityData },
    });
    expect(createdAbility.statusCode).toBe(201);
    const createdAbilityId = createdAbility.json<{
      abilityLink: { abilityLinkId: string };
    }>().abilityLink.abilityLinkId;
    expect(createdAbilityId).toMatch(UUID_V7_TEST_PATTERN);
    expect(
      (
        await harness.app.inject({
          method: 'PATCH',
          url: `/pilot/v1/toys/${D1_TOY_ID}/abilities/${D1_ABILITY_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 2, abilityLink: abilityData },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'DELETE',
          url: `/pilot/v1/toys/${D1_TOY_ID}/abilities/${D1_ABILITY_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 3 },
        })
      ).json(),
    ).toEqual({ deleted: true });

    const challengeList = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/toys/${D1_TOY_ID}/challenges`,
      headers: readHeaders,
    });
    expect(challengeList.statusCode).toBe(200);
    expect(challengeList.json()).toMatchObject({
      challenges: [{ challengeId: D1_CHALLENGE_ID }],
    });
    const challengeKey = Buffer.alloc(32, 62).toString('base64url');
    const createdChallenge = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/toys/${D1_TOY_ID}/challenges`,
      headers: { ...mutationHeaders, 'idempotency-key': challengeKey },
      payload: { idempotencyKey: challengeKey, challenge: challengeData },
    });
    expect(createdChallenge.statusCode).toBe(201);
    const createdChallengeId = createdChallenge.json<{
      challenge: { challengeId: string };
    }>().challenge.challengeId;
    expect(createdChallengeId).toMatch(UUID_V7_TEST_PATTERN);
    expect(
      (
        await harness.app.inject({
          method: 'PATCH',
          url: `/pilot/v1/toys/${D1_TOY_ID}/challenges/${D1_CHALLENGE_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 3, challenge: challengeData },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'POST',
          url: `/pilot/v1/toys/${D1_TOY_ID}/challenges/${D1_CHALLENGE_ID}/retire`,
          headers: mutationHeaders,
          payload: { expectedVersion: 4 },
        })
      ).json(),
    ).toMatchObject({ challenge: { status: 'retired' } });
    expect(
      (
        await harness.app.inject({
          method: 'DELETE',
          url: `/pilot/v1/toys/${D1_TOY_ID}/challenges/${D1_CHALLENGE_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 5 },
        })
      ).json(),
    ).toEqual({ deleted: true });

    const playEvents = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/toys/${D1_TOY_ID}/play-events?cursor=play-cursor-in&limit=11`,
      headers: readHeaders,
    });
    expect(
      playEvents.statusCode,
      `${playEvents.body}; list calls=${String(database.toys.listPlayEvents.mock.calls.length)}`,
    ).toBe(200);
    expect(playEvents.json()).toMatchObject({
      playEvents: [{ eventId: D1_PLAY_EVENT_ID }],
      nextCursor: 'play-cursor-out',
    });
    expect(
      (
        await harness.app.inject({
          method: 'PATCH',
          url: `/pilot/v1/toys/${D1_TOY_ID}/play-events/${D1_PLAY_EVENT_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 9, event: playEventData },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'DELETE',
          url: `/pilot/v1/toys/${D1_TOY_ID}/play-events/${D1_PLAY_EVENT_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 10 },
        })
      ).json(),
    ).toEqual({ deleted: true });

    const goalList = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/books/${D1_BOOK_ID}/goals`,
      headers: readHeaders,
    });
    expect(goalList.statusCode).toBe(200);
    expect(goalList.json()).toMatchObject({ goals: [{ goalId: D1_GOAL_ID }] });
    const goalKey = Buffer.alloc(32, 63).toString('base64url');
    const createdGoal = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/books/${D1_BOOK_ID}/goals`,
      headers: { ...mutationHeaders, 'idempotency-key': goalKey },
      payload: { idempotencyKey: goalKey, goal: goalData },
    });
    expect(createdGoal.statusCode).toBe(201);
    const createdGoalId = createdGoal.json<{ goal: { goalId: string } }>().goal.goalId;
    expect(createdGoalId).toMatch(UUID_V7_TEST_PATTERN);
    expect(
      (
        await harness.app.inject({
          method: 'PATCH',
          url: `/pilot/v1/books/${D1_BOOK_ID}/goals/${D1_GOAL_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 7, goal: goalData },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'POST',
          url: `/pilot/v1/books/${D1_BOOK_ID}/goals/${D1_GOAL_ID}/retire`,
          headers: mutationHeaders,
          payload: { expectedVersion: 8 },
        })
      ).json(),
    ).toMatchObject({ goal: { status: 'retired' } });
    expect(
      (
        await harness.app.inject({
          method: 'DELETE',
          url: `/pilot/v1/books/${D1_BOOK_ID}/goals/${D1_GOAL_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 9 },
        })
      ).json(),
    ).toEqual({ deleted: true });

    const readingEvents = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/books/${D1_BOOK_ID}/reading-events?cursor=reading-cursor-in&limit=13`,
      headers: readHeaders,
    });
    expect(readingEvents.statusCode).toBe(200);
    expect(readingEvents.json()).toMatchObject({
      readingEvents: [{ eventId: D1_READING_EVENT_ID }],
      nextCursor: 'reading-cursor-out',
    });
    expect(
      (
        await harness.app.inject({
          method: 'PATCH',
          url: `/pilot/v1/books/${D1_BOOK_ID}/reading-events/${D1_READING_EVENT_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 10, event: readingEventData },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await harness.app.inject({
          method: 'DELETE',
          url: `/pilot/v1/books/${D1_BOOK_ID}/reading-events/${D1_READING_EVENT_ID}`,
          headers: mutationHeaders,
          payload: { expectedVersion: 11 },
        })
      ).json(),
    ).toEqual({ deleted: true });

    expect(database.toys.listAbilityLinks).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID },
      expect.any(AbortSignal),
    );
    expect(database.toys.createAbilityLink).toHaveBeenCalledWith(
      {
        principal,
        toyId: D1_TOY_ID,
        abilityLinkId: createdAbilityId,
        idempotencyKey: abilityKey,
        data: abilityData,
      },
      expect.any(AbortSignal),
    );
    expect(database.toys.updateAbilityLink).toHaveBeenCalledWith(
      {
        principal,
        toyId: D1_TOY_ID,
        abilityLinkId: D1_ABILITY_ID,
        expectedVersion: 2,
        data: abilityData,
      },
      expect.any(AbortSignal),
    );
    expect(database.toys.deleteAbilityLink).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, abilityLinkId: D1_ABILITY_ID, expectedVersion: 3 },
      expect.any(AbortSignal),
    );
    expect(database.toys.listChallenges).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID },
      expect.any(AbortSignal),
    );
    expect(database.toys.createChallenge).toHaveBeenCalledWith(
      {
        principal,
        toyId: D1_TOY_ID,
        challengeId: createdChallengeId,
        idempotencyKey: challengeKey,
        data: challengeData,
      },
      expect.any(AbortSignal),
    );
    expect(database.toys.updateChallenge).toHaveBeenCalledWith(
      {
        principal,
        toyId: D1_TOY_ID,
        challengeId: D1_CHALLENGE_ID,
        expectedVersion: 3,
        data: challengeData,
      },
      expect.any(AbortSignal),
    );
    expect(database.toys.retireChallenge).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, challengeId: D1_CHALLENGE_ID, expectedVersion: 4 },
      expect.any(AbortSignal),
    );
    expect(database.toys.deleteChallenge).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, challengeId: D1_CHALLENGE_ID, expectedVersion: 5 },
      expect.any(AbortSignal),
    );
    expect(database.toys.listPlayEvents).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, cursor: 'play-cursor-in', limit: 11 },
      expect.any(AbortSignal),
    );
    expect(database.toys.updatePlayEvent).toHaveBeenCalledWith(
      {
        principal,
        toyId: D1_TOY_ID,
        eventId: D1_PLAY_EVENT_ID,
        expectedVersion: 9,
        data: playEventData,
      },
      expect.any(AbortSignal),
    );
    expect(database.toys.deletePlayEvent).toHaveBeenCalledWith(
      { principal, toyId: D1_TOY_ID, eventId: D1_PLAY_EVENT_ID, expectedVersion: 10 },
      expect.any(AbortSignal),
    );

    expect(database.books.listGoals).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID },
      expect.any(AbortSignal),
    );
    expect(database.books.createGoal).toHaveBeenCalledWith(
      {
        principal,
        bookId: D1_BOOK_ID,
        goalId: createdGoalId,
        idempotencyKey: goalKey,
        data: goalData,
      },
      expect.any(AbortSignal),
    );
    expect(database.books.updateGoal).toHaveBeenCalledWith(
      {
        principal,
        bookId: D1_BOOK_ID,
        goalId: D1_GOAL_ID,
        expectedVersion: 7,
        data: goalData,
      },
      expect.any(AbortSignal),
    );
    expect(database.books.retireGoal).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, goalId: D1_GOAL_ID, expectedVersion: 8 },
      expect.any(AbortSignal),
    );
    expect(database.books.deleteGoal).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, goalId: D1_GOAL_ID, expectedVersion: 9 },
      expect.any(AbortSignal),
    );
    expect(database.books.listReadingEvents).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, cursor: 'reading-cursor-in', limit: 13 },
      expect.any(AbortSignal),
    );
    expect(database.books.updateReadingEvent).toHaveBeenCalledWith(
      {
        principal,
        bookId: D1_BOOK_ID,
        eventId: D1_READING_EVENT_ID,
        expectedVersion: 10,
        data: readingEventData,
      },
      expect.any(AbortSignal),
    );
    expect(database.books.deleteReadingEvent).toHaveBeenCalledWith(
      { principal, bookId: D1_BOOK_ID, eventId: D1_READING_EVENT_ID, expectedVersion: 11 },
      expect.any(AbortSignal),
    );
  });

  it.each(['/pilot/v1', '/v1'])('enforces current resource permissions on %s', async (prefix) => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);
    const authority = vi.spyOn(harness.repository, 'getActiveMemberAuthority');
    const { toys, books } = d1RepositoryMocks(harness.runtimeDatabase);
    toys.list.mockResolvedValue({ items: [] });
    books.get.mockResolvedValue({ ...d1BookRecord(), goals: [] });
    books.listReadingEvents.mockResolvedValue({ items: [] });
    toys.updatePlayEvent.mockResolvedValue(d1PlayEvent());
    const toy = `${prefix}/toys/${D1_TOY_ID}`;
    const book = `${prefix}/books/${D1_BOOK_ID}`;
    const challenge = `${toy}/challenges/${D1_CHALLENGE_ID}`;
    const goal = `${book}/goals/${D1_GOAL_ID}`;
    const play = `${toy}/play-events/${D1_PLAY_EVENT_ID}`;
    const reading = `${book}/reading-events/${D1_READING_EVENT_ID}`;
    const version = { expectedVersion: 1 };

    const primaryOnly = [
      ['POST', `${toy}/archive`, toys.archive],
      ['POST', `${toy}/restore`, toys.restore],
      ['POST', `${book}/archive`, books.archive],
      ['POST', `${book}/restore`, books.restore],
      ['POST', `${challenge}/retire`, toys.retireChallenge],
      ['POST', `${goal}/retire`, books.retireGoal],
      ['DELETE', `${toy}/abilities/${D1_ABILITY_ID}`, toys.deleteAbilityLink],
    ] as const;
    const guardians = [
      [toy, { ...version, confirmCascade: true }, toys.deleteToy],
      [book, { ...version, confirmCascade: true }, books.deleteBook],
      [challenge, version, toys.deleteChallenge],
      [goal, version, books.deleteGoal],
      [play, version, toys.deletePlayEvent],
      [reading, version, books.deleteReadingEvent],
    ] as const;
    for (const role of ['caregiver', 'co_guardian'] as const) {
      const canDelete = role === 'co_guardian';
      authority.mockResolvedValue({ role, systemAdmin: canDelete });
      const permissions = {
        canEdit: true,
        canArchiveRestore: false,
        canDelete,
        canRetireGoalOrChallenge: false,
        canEditEvent: true,
        canDeleteEvent: canDelete,
      };
      const toyList = await harness.app.inject({ method: 'GET', url: `${prefix}/toys`, headers });
      expect(toyList.json()).toMatchObject({
        permissions: { ...permissions, canDeleteAbilityLink: false },
      });
      const bookDetail = await harness.app.inject({ method: 'GET', url: book, headers });
      expect(bookDetail.json()).toMatchObject({ permissions });
      const edit = await harness.app.inject({
        method: 'PATCH',
        url: play,
        headers,
        payload: { ...version, event: d1PlayEvent().event },
      });
      expect(edit.statusCode).toBe(200);
      for (const [method, url, write] of primaryOnly) {
        const denied = await harness.app.inject({ method, url, headers, payload: version });
        expect(denied.statusCode, url).toBe(403);
        expect(denied.json()).toMatchObject({ code: 'forbidden' });
        expect(write).not.toHaveBeenCalled();
      }
      for (const [url, payload, write] of guardians) {
        const result = await harness.app.inject({ method: 'DELETE', url, headers, payload });
        expect(result.statusCode, url).toBe(canDelete ? 200 : 403);
        expect(write).toHaveBeenCalledTimes(canDelete ? 1 : 0);
      }
    }
    authority.mockResolvedValue(undefined);
    const revoked = await harness.app.inject({ method: 'GET', url: book, headers });
    expect(revoked.statusCode).toBe(401);
    expect(books.get).toHaveBeenCalledTimes(2);
  });

  it('rejects D1 writes missing Origin or CSRF before calling resource persistence', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const database = d1RepositoryMocks(harness.runtimeDatabase);

    const missingOrigin = await harness.app.inject({
      method: 'PATCH',
      url: `/pilot/v1/toys/${D1_TOY_ID}`,
      headers: {
        ...transportHeaders(false),
        cookie: credentials.cookie,
        'x-csrf-token': credentials.csrfToken,
      },
      payload: { expectedVersion: 3, toy: d1ToyData() },
    });
    const missingCsrf = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/books/${D1_BOOK_ID}/goals/${D1_GOAL_ID}/retire`,
      headers: { ...transportHeaders(true), cookie: credentials.cookie },
      payload: { expectedVersion: 8 },
    });

    expect(missingOrigin.statusCode).toBe(403);
    expect(missingCsrf.statusCode).toBe(403);
    expect(database.toys.update).not.toHaveBeenCalled();
    expect(database.books.retireGoal).not.toHaveBeenCalled();
  });

  it('rejects a body/header idempotency mismatch without calling persistence', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const database = harness.runtimeDatabase as unknown as {
      toys: { create: ReturnType<typeof vi.fn> };
    };
    const headerKey = Buffer.alloc(32, 51).toString('base64url');
    const bodyKey = Buffer.alloc(32, 52).toString('base64url');
    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/toys',
      headers: { ...providerMutationHeaders(credentials), 'idempotency-key': headerKey },
      payload: {
        idempotencyKey: bodyKey,
        toy: {
          name: '积木',
          brand: null,
          series: null,
          model: null,
          barcode: null,
          manufacturer: null,
          toyType: '积木',
          playDescription: null,
          material: null,
          recommendedAge: { minimumMonths: null, maximumMonths: null },
          safetyNotes: null,
          acquiredOn: null,
          acquisitionMethod: null,
          tags: [],
          notes: null,
          imageUrl: null,
          catalogSource: null,
          fieldSources: [],
        },
      },
    });
    expect(response.statusCode).toBe(400);
    expectApiError(response.json(), { code: 'invalid_request', message: 'Request rejected' });
    expect(database.toys.create).not.toHaveBeenCalled();
  });
});

describe('local Alpha private conversation workspace', () => {
  it('negotiates final-only turns, exact replay and read-only receipts across both API prefixes', async () => {
    const owner = alphaPrincipal('wife');
    const repository = new MemoryTurns();
    const { app } = await createProviderAdminHarness(
      owner,
      undefined,
      undefined,
      undefined,
      repository,
      true,
    );
    const provider = approvedAlphaProvider();
    const binding = {
      binding: {
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-777777777777',
        model: 'alpha-test-model',
      },
      generationProvider: provider.provider,
    };
    const bind = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider')
      .mockResolvedValue(binding);
    const rebind = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider')
      .mockResolvedValue(binding);
    const credentials = credentialsFrom(await login(app));
    const headers = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': IDEMPOTENCY_KEY,
      accept: 'text/event-stream',
    };
    const base = '/v1/private-conversations';
    const receipt = base + '/turn-receipt';
    const submit = {
      method: 'POST' as const,
      url: base,
      headers,
      payload: { text: '孩子不愿意收玩具，怎么沟通？' },
    };
    expect(
      (await app.inject({ method: 'POST', url: receipt, headers, payload: {} })).statusCode,
    ).toBe(404);
    const created = await app.inject(submit);
    expect(created.statusCode).toBe(200);
    expect(created.headers['content-type']).toContain('text/event-stream');
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.headers['x-accel-buffering']).toBe('no');
    expect(created.headers.vary).toContain('Accept');
    const frames = readPrivateTurnFrames(created.body);
    expect(frames.map((f) => f.name)).toEqual(['opened', 'final']);
    expect(frames[0]!.data).toMatchObject({ v: 1, seq: 1, mode: 'final_only' });
    const id = frames[0]!.data.conversationId;
    expect(frames[1]!.data).toMatchObject({
      v: 1,
      seq: 2,
      conversationId: id,
      requestId: id,
      turn: { conversationId: id, requestId: id, replayed: false, replySource: 'provider' },
    });
    const replay = readPrivateTurnFrames(
      (await app.inject({ ...submit, url: '/pilot' + base })).body,
    );
    expect(replay[0]!.data.mode).toBe('replay');
    expect(replay[1]!.data.turn?.replayed).toBe(true);
    const found = await app.inject({ method: 'POST', url: receipt, headers, payload: {} });
    expect(found.json()).toMatchObject({
      conversationId: id,
      requestId: id,
      reply: frames[1]!.data.turn?.reply,
      replayed: true,
    });
    expect(bind).toHaveBeenCalledTimes(1);
    expect(bind.mock.calls[0]?.[0]).toBeInstanceOf(AbortSignal);
    expect(provider.calls).toHaveLength(1);
    const different = await app.inject({ ...submit, payload: { text: '换个问题' } });
    expect(different.statusCode).toBe(409);
    expect(different.headers['content-type']).toContain('application/json');
    const nextHeaders = {
      ...headers,
      'idempotency-key': Buffer.alloc(32, 123).toString('base64url'),
    };
    const continued = await app.inject({
      ...submit,
      url: '/pilot' + base + '/' + id + '/turns',
      headers: nextHeaders,
    });
    expect(rebind.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
    const next = readPrivateTurnFrames(continued.body);
    expect(next[1]?.data.turn?.requestId).not.toBe(id);
    const nextReceipt = await app.inject({
      method: 'POST',
      url: receipt,
      headers: nextHeaders,
      payload: { conversationId: id },
    });
    expect(nextReceipt.json()).toMatchObject({
      conversationId: id,
      requestId: next[1]?.data.requestId,
      replayed: true,
    });
    expect(
      (await app.inject({ method: 'POST', url: receipt, headers: nextHeaders, payload: {} }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: receipt,
          headers: { ...headers, 'x-csrf-token': 'wrong' },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    const other = await createProviderAdminHarness(
      alphaPrincipal('husband'),
      undefined,
      undefined,
      undefined,
      repository,
      true,
    );
    const otherCredentials = credentialsFrom(await login(other.app));
    const denied = await other.app.inject({
      method: 'POST',
      url: receipt,
      headers: { ...providerMutationHeaders(otherCredentials), 'idempotency-key': IDEMPOTENCY_KEY },
      payload: {},
    });
    expect(denied.statusCode).toBe(404);
    expect(provider.calls).toHaveLength(2);
  });

  it('publishes only a committed safety replacement and a recoverable error on failed storage', async () => {
    const repository = new MemoryTurns();
    const { app } = await createProviderAdminHarness(
      alphaPrincipal('wife'),
      undefined,
      undefined,
      undefined,
      repository,
      true,
    );
    const credentials = credentialsFrom(await login(app));
    const provider = approvedAlphaProvider('宝宝肯定是肺炎。');
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      {
        binding: {
          providerId: 'openai',
          configurationId: '018f2b6c-7a00-8000-8000-777777777777',
          model: 'alpha-test-model',
        },
        generationProvider: provider.provider,
      },
    );
    const headers = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': IDEMPOTENCY_KEY,
      accept: 'text/event-stream',
    };
    const input = {
      method: 'POST' as const,
      url: '/v1/private-conversations',
      headers,
      payload: { text: '孩子不愿意收玩具，怎么沟通？' },
    };
    const replaced = await app.inject(input);
    const frames = readPrivateTurnFrames(replaced.body);
    expect(frames.map((f) => f.name)).toEqual(['opened', 'replace']);
    expect(frames[1]!.data).toMatchObject({
      reason: 'post_safety_rejected',
      turn: { replySource: 'provider_fallback' },
    });
    expect(replaced.body).not.toContain('宝宝肯定是肺炎');
    const receipt = await app.inject({ ...input, url: input.url + '/turn-receipt', payload: {} });
    expect(receipt.json<{ reply: string }>().reply).toBe(frames[1]!.data.turn?.reply);
    expect(readPrivateTurnFrames((await app.inject(input)).body).map((f) => f.name)).toEqual([
      'opened',
      'final',
    ]);
    vi.spyOn(repository, 'storeResolved').mockRejectedValueOnce(
      new Error('synthetic private storage detail'),
    );
    const failed = await app.inject({
      ...input,
      headers: { ...headers, 'idempotency-key': Buffer.alloc(32, 124).toString('base64url') },
    });
    expect(failed.statusCode).toBe(200);
    const failedFrames = readPrivateTurnFrames(failed.body);
    expect(failedFrames.map((f) => f.name)).toEqual(['opened', 'error']);
    expect(failedFrames[1]!.data).toMatchObject({ code: 'pilot_unavailable', recovery: 'lookup' });
    expect(failed.body).not.toContain('synthetic private storage detail');
  });

  it.each(['post_safety_rejected', 'provider_fallback'] as const)(
    'replaces a previously shown conclusion after %s and replays only the saved text',
    async (reason) => {
      const { app } = await createProviderAdminHarness(
        alphaPrincipal('wife'),
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      );
      const credentials = credentialsFrom(await login(app));
      vi.spyOn(LocalAlphaProviderAdmin.prototype, 'retrieve').mockResolvedValue({
        chunks: [],
        total: 0,
        provider: 'synthetic',
        scopeId: 'public',
        latencyMs: 1,
        correlationId: 'test',
      });
      const model = LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel;
      const conclusion = '先一起挑一本绘本。';
      const unsafeDetail = '宝宝肯定是肺炎。';
      let calls = 0;
      const generationProvider: GenerationProvider = {
        provider: 'qwen',
        approvedForSensitiveData: true,
        supportsConclusionPreview: true,
        descriptor: {
          provider: 'qwen',
          model,
          modelVersion: model,
          region: 'cn-beijing',
          retention: 'none',
          approvalPolicyId: 'synthetic-probe',
        },
        async generateStructured(request) {
          calls++;
          expect(request.onConclusionCandidate).toBeTypeOf('function');
          await request.onConclusionCandidate!(conclusion, request.signal!);
          if (reason === 'provider_fallback')
            throw new ProviderOperationError(
              'PROVIDER_INVALID_OUTPUT',
              'synthetic truncated response',
              false,
            );
          return {
            value: request.schema.parse({
              schemaVersion: '1',
              intent: 'consultation',
              riskLevel: 'non_health',
              answer: {
                conclusion,
                explanation: unsafeDetail,
                actions: [],
                observe: [],
                escalation: null,
              },
            }),
            metadata: {
              provider: 'qwen',
              model,
              version: model,
              region: 'cn-beijing',
              retention: 'none',
              latencyMs: 1,
              correlationId: request.correlationId,
            },
          };
        },
      };
      vi.spyOn(
        LocalAlphaProviderAdmin.prototype,
        'bindSelectedGenerationProvider',
      ).mockResolvedValue({
        binding: {
          providerId: 'qwen',
          model,
          configurationId: '018f2b6c-7a00-8000-8000-777777777777',
        },
        generationProvider,
      });
      const input = {
        method: 'POST' as const,
        url: '/v1/private-conversations',
        headers: {
          ...providerMutationHeaders(credentials),
          'idempotency-key': IDEMPOTENCY_KEY,
          accept: 'text/event-stream',
        },
        payload: { text: '怎样让亲子共读更有趣？' },
      };
      const result = await app.inject(input);
      const frames = readPrivateTurnFrames(result.body);
      expect(frames.map((f) => f.name)).toEqual(['opened', 'preview', 'replace']);
      expect(frames[0]!.data.mode).toBe('preview_allowed');
      expect(frames[1]!.data).toMatchObject({ text: conclusion });
      expect(frames[2]!.data).toMatchObject({ reason, turn: { replySource: 'provider_fallback' } });
      expect(result.body).not.toContain(unsafeDetail);
      expect(result.body).not.toContain('synthetic truncated response');
      const receipt = await app.inject({ ...input, url: input.url + '/turn-receipt', payload: {} });
      const saved = receipt.json<{ reply: string }>().reply;
      expect(saved).toBe(frames[2]!.data.turn?.reply);
      expect(saved).not.toContain(conclusion);
      const replay = readPrivateTurnFrames((await app.inject(input)).body);
      expect(replay.map((f) => f.name)).toEqual(['opened', 'final']);
      expect(replay[1]!.data.turn?.reply).toBe(saved);
      expect(calls).toBe(1);
    },
  );

  it('refuses explicitly disabled streams before model binding and retains wildcard JSON', async () => {
    const { app } = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(app));
    const bind = vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider');
    const headers = { ...providerMutationHeaders(credentials), 'idempotency-key': IDEMPOTENCY_KEY };
    const input = {
      method: 'POST' as const,
      url: '/v1/private-conversations',
      headers,
      payload: { text: '家长如何准备讲故事？' },
    };
    const refused = await app.inject({
      ...input,
      headers: { ...headers, accept: 'text/event-stream' },
    });
    expect(refused.statusCode).toBe(406);
    expect(refused.json<{ code: string }>().code).toBe('conversation_stream_unavailable');
    expect(bind).not.toHaveBeenCalled();
    const ordinary = await app.inject({ ...input, headers: { ...headers, accept: '*/*' } });
    expect(ordinary.headers['content-type']).toContain('application/json');
    expect(bind).toHaveBeenCalledOnce();
  });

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
      growthJournalContext: unknown;
      childResourceContext: unknown;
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
    expect(first.growthJournalContext).toBeNull();
    expect(first.childResourceContext).toBeNull();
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

  it('projects bounded growth-journal provenance without exposing the persistence boolean', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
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
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 87).toString('base64url'),
      },
      payload: { text: '今天适合做什么亲子活动？' },
    });
    expect(created.statusCode).toBe(201);
    const conversationId = created.json<{ conversationId: string }>().conversationId;
    const principal = alphaPrincipal('wife');
    const storedTurn = (
      await harness.repository.listConversationTurns({ principal, conversationId, limit: 50 })
    )[0];
    if (storedTurn === undefined) throw new Error('expected stored turn');
    const journalId = '018f2b6c-7a04-7000-8000-888888888881';
    const listTurns = vi.spyOn(harness.repository, 'listConversationTurns');
    listTurns.mockResolvedValueOnce([
      Object.freeze({
        ...storedTurn,
        growthJournalContext: Object.freeze({
          status: 'retrieved' as const,
          usedForGeneration: true,
          sources: Object.freeze([
            Object.freeze({
              journalId,
              version: 3,
              observedOn: '2026-10-12',
              interestsCount: 2,
              hasRoutineNotes: true,
              privateNote: 'must not leave the server',
            }),
          ]),
        }),
      }),
    ]);
    const detail = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(detail.statusCode).toBe(200);
    const publicContext = detail.json<{
      turns: Array<{ growthJournalContext: Record<string, unknown> | null }>;
    }>().turns[0]?.growthJournalContext;
    expect(publicContext).toEqual({
      status: 'retrieved',
      disclosure: 'provider_context',
      sources: [
        {
          journalId,
          version: 3,
          observedOn: '2026-10-12',
          interestsCount: 2,
          hasRoutineNotes: true,
        },
      ],
    });
    expect(publicContext).not.toHaveProperty('usedForGeneration');
    expect(JSON.stringify(publicContext)).not.toContain('privateNote');

    listTurns.mockResolvedValueOnce([
      Object.freeze({
        ...storedTurn,
        growthJournalContext: Object.freeze({
          status: 'no_match' as const,
          usedForGeneration: true,
          sources: Object.freeze([]),
        }),
      }),
    ]);
    const invalid = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(invalid.statusCode).toBe(503);
    expectApiError(invalid.json(), { code: 'pilot_unavailable', message: 'Pilot is unavailable' });
  });

  it('projects bounded child-resource provenance without exposing persistence flags or notes', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999999',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);

    const bookId = '018f2b6c-7a04-7000-8000-999999999991';
    const eventId = '018f2b6c-7a04-7000-8000-999999999992';
    const books = harness.runtimeDatabase.books as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    books.readAssistantContext.mockResolvedValueOnce(
      Object.freeze({
        selector: 'comprehension' as const,
        resources: Object.freeze([
          Object.freeze({
            bookId,
            version: 2,
            title: '猜猜我有多爱你',
            authors: Object.freeze(['山姆·麦克布雷尼']),
            updatedAt: '2026-09-19T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([
          Object.freeze({
            eventId,
            bookId,
            version: 3,
            occurredOn: '2026-09-18',
            readingMode: 'co_reading' as const,
            observationStage: 'completed_with_support' as const,
            comprehensionSignals: Object.freeze(['recall' as const, 'retell' as const]),
            notes: '能复述小兔子张开手臂的情节。',
            updatedAt: '2026-09-18T09:00:00.000Z',
          }),
        ]),
      }),
    );
    const idempotencyKey = Buffer.alloc(32, 53).toString('base64url');
    const request = '《猜猜我有多爱你》这本绘本她现在理解到什么程度？';
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': idempotencyKey,
      },
      payload: { text: request },
    });
    expect(created.statusCode).toBe(201);
    const turn = created.json<{
      conversationId: string;
      childResourceContext: Record<string, unknown> | null;
    }>();
    expect(turn.childResourceContext).toEqual({
      intent: 'book_comprehension',
      status: 'retrieved',
      disclosure: 'provider_context',
      sources: [
        {
          kind: 'book',
          resourceId: bookId,
          version: 2,
          label: '猜猜我有多爱你',
          events: [{ eventId, version: 3, occurredOn: '2026-09-18' }],
        },
      ],
    });
    expect(turn.childResourceContext).not.toHaveProperty('usedForGeneration');
    expect(JSON.stringify(turn.childResourceContext)).not.toContain('能复述');

    const replayed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': idempotencyKey,
      },
      payload: { text: request },
    });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toMatchObject({
      replayed: true,
      childResourceContext: turn.childResourceContext,
    });
    expect(books.readAssistantContext).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(1);

    const detail = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${turn.conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail.json<{ turns: Array<{ childResourceContext: unknown }> }>().turns[0]
        ?.childResourceContext,
    ).toEqual(turn.childResourceContext);
  });

  it('persists and restores a grounded toy answer when the exact natural query gets invalid provider output', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const approved = approvedAlphaProvider();
    const providerCalls: GenerationRequest<unknown>[] = [];
    const invalidOutputProvider: GenerationProvider = {
      ...approved.provider,
      async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
        providerCalls.push(request);
        throw new ProviderOperationError(
          'PROVIDER_INVALID_OUTPUT',
          'private invalid structured output',
          true,
        );
      },
    };
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999996',
        model: 'alpha-test-model',
      }),
      generationProvider: invalidOutputProvider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);

    const toyId = '018f2b6c-7a04-7000-8000-999999999976';
    const eventId = '018f2b6c-7a04-7000-8000-999999999977';
    const toys = harness.runtimeDatabase.toys as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    toys.readAssistantContext.mockResolvedValueOnce(
      Object.freeze({
        selector: 'recent' as const,
        resources: Object.freeze([
          Object.freeze({
            toyId,
            version: 1,
            name: '木质火车',
            toyType: '轨道玩具',
            updatedAt: '2026-10-13T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([
          Object.freeze({
            eventId,
            toyId,
            version: 1,
            occurredOn: '2026-10-13',
            challengeId: null,
            playMode: 'guided' as const,
            observationStage: 'completed_with_support' as const,
            notes: '在提醒下完成轨道拼接。',
            updatedAt: '2026-10-13T09:00:00.000Z',
          }),
        ]),
        potentialAbilityLinks: Object.freeze([]),
        challenges: Object.freeze([]),
      }),
    );

    const idempotencyKey = Buffer.alloc(32, 58).toString('base64url');
    const request = '小蛮最近玩具玩的怎样';
    const mutation = {
      method: 'POST' as const,
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': idempotencyKey,
      },
      payload: { text: request },
    };
    const created = await harness.app.inject(mutation);

    expect(created.statusCode).toBe(201);
    const publicTurn = created.json<{
      conversationId: string;
      request: string;
      reply: string;
      replySource: string;
      providerFailureCode?: string;
      childResourceContext: Record<string, unknown> | null;
      replayed: boolean;
    }>();
    expect(publicTurn).toMatchObject({
      request,
      replySource: 'provider_fallback',
      providerFailureCode: 'provider_response_invalid',
      replayed: false,
      childResourceContext: {
        intent: 'toy_progress',
        status: 'retrieved',
        disclosure: 'provider_context',
        sources: [
          {
            kind: 'toy',
            resourceId: toyId,
            version: 1,
            label: '木质火车',
            events: [{ eventId, version: 1, occurredOn: '2026-10-13' }],
          },
        ],
      },
    });
    expect(publicTurn.reply).toMatch(/^家庭记录显示：/u);
    expect(publicTurn.reply).toContain('2026-10-13');
    expect(publicTurn.reply).toContain('木质火车');
    expect(publicTurn.reply).toContain('协助下完成');
    expect(publicTurn.reply).not.toContain('模型返回的内容不符合当前结构要求');
    expect(publicTurn.reply).not.toContain('private invalid structured output');
    expect(toys.readAssistantContext).toHaveBeenCalledWith(
      expect.objectContaining({ selector: 'recent', terms: [] }),
      expect.any(AbortSignal),
    );
    expect(providerCalls).toHaveLength(1);
    expect(providerCalls[0]?.userInput).toBe(request);

    const replayed = await harness.app.inject(mutation);
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toMatchObject({
      ...publicTurn,
      replayed: true,
    });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(1);
    expect(providerCalls).toHaveLength(1);

    const detail = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${publicTurn.conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<{ turns: unknown[] }>().turns).toEqual([
      expect.objectContaining({
        request,
        reply: publicTurn.reply,
        replySource: 'provider_fallback',
        providerFailureCode: 'provider_response_invalid',
        childResourceContext: publicTurn.childResourceContext,
        replayed: false,
      }),
    ]);
  });

  it('answers saved toy and book inventory locally with bounded provenance and no generation call', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999997',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);

    const toyId = '018f2b6c-7a04-7000-8000-999999999993';
    const bookId = '018f2b6c-7a04-7000-8000-999999999994';
    const toys = harness.runtimeDatabase.toys as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    const books = harness.runtimeDatabase.books as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    toys.readAssistantContext.mockResolvedValueOnce(
      Object.freeze({
        selector: 'inventory' as const,
        resources: Object.freeze([
          Object.freeze({
            toyId,
            version: 4,
            name: '彩虹积木',
            toyType: '积木',
            updatedAt: '2026-09-20T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([]),
        potentialAbilityLinks: Object.freeze([]),
        challenges: Object.freeze([]),
      }),
    );
    books.readAssistantContext.mockResolvedValueOnce(
      Object.freeze({
        selector: 'inventory' as const,
        resources: Object.freeze([
          Object.freeze({
            bookId,
            version: 2,
            title: '猜猜我有多爱你',
            authors: Object.freeze(['山姆·麦克布雷尼']),
            updatedAt: '2026-09-19T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([]),
        goals: Object.freeze([]),
      }),
    );

    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 57).toString('base64url'),
      },
      payload: { text: '小蛮有哪些书和玩具？' },
    });

    expect(created.statusCode).toBe(201);
    const turn = created.json<{
      conversationId: string;
      reply: string;
      replySource: string;
      childResourceContext: Record<string, unknown> | null;
    }>();
    expect(turn.replySource).toBe('local_policy');
    expect(turn.reply).toContain('已保存玩具：彩虹积木');
    expect(turn.reply).toContain('已保存图书：猜猜我有多爱你');
    expect(turn.childResourceContext).toEqual({
      intent: 'mixed_inventory',
      status: 'retrieved',
      disclosure: 'not_disclosed',
      sources: [
        {
          kind: 'toy',
          resourceId: toyId,
          version: 4,
          label: '彩虹积木',
          events: [],
        },
        {
          kind: 'book',
          resourceId: bookId,
          version: 2,
          label: '猜猜我有多爱你',
          events: [],
        },
      ],
    });
    expect(toys.readAssistantContext).toHaveBeenCalledWith(
      expect.objectContaining({ selector: 'inventory', terms: [] }),
      expect.any(AbortSignal),
    );
    expect(books.readAssistantContext).toHaveBeenCalledWith(
      expect.objectContaining({ selector: 'inventory', terms: [] }),
      expect.any(AbortSignal),
    );
    expect(provider.calls).toEqual([]);

    const principal = alphaPrincipal('wife');
    const storedTurn = (
      await harness.repository.listConversationTurns({
        principal,
        conversationId: turn.conversationId,
        limit: 50,
      })
    )[0];
    expect(storedTurn?.childResourceContext).not.toBeNull();
    const storedContext = storedTurn?.childResourceContext;
    if (storedTurn === undefined || storedContext === null || storedContext === undefined) {
      throw new Error('expected stored inventory context');
    }
    const listTurns = vi.spyOn(harness.repository, 'listConversationTurns');
    listTurns.mockResolvedValueOnce([
      Object.freeze({
        ...storedTurn,
        childResourceContext: Object.freeze({
          ...storedContext,
          usedForGeneration: true,
        }),
      }),
    ]);
    const invalidDisclosure = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${turn.conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(invalidDisclosure.statusCode).toBe(503);
    expectApiError(invalidDisclosure.json(), {
      code: 'pilot_unavailable',
      message: 'Pilot is unavailable',
    });

    listTurns.mockResolvedValueOnce([
      Object.freeze({
        ...storedTurn,
        childResourceContext: Object.freeze({
          ...storedContext,
          sources: Object.freeze(
            storedContext.sources.map((source, index) =>
              index === 0
                ? Object.freeze({
                    ...source,
                    events: Object.freeze([
                      Object.freeze({
                        eventId: '018f2b6c-7a04-7000-8000-999999999995',
                        version: 1,
                        occurredOn: '2026-09-20',
                      }),
                    ]),
                  })
                : source,
            ),
          ),
        }),
      }),
    ]);
    const invalidEvents = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${turn.conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(invalidEvents.statusCode).toBe(503);
    expectApiError(invalidEvents.json(), {
      code: 'pilot_unavailable',
      message: 'Pilot is unavailable',
    });
  });

  it('passes one exact per-turn resource target and rejects replay with a changed target', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999998',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);
    const toyId = '018f2b6c-7a04-7000-8000-999999999981';
    const eventId = '018f2b6c-7a04-7000-8000-999999999982';
    const toys = harness.runtimeDatabase.toys as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    const toyContext = Object.freeze({
      selector: 'specific' as const,
      resources: Object.freeze([
        Object.freeze({
          toyId,
          version: 4,
          name: '12 片动物拼图',
          toyType: '拼图',
          updatedAt: '2026-09-20T08:00:00.000Z',
        }),
      ]),
      events: Object.freeze([
        Object.freeze({
          eventId,
          toyId,
          version: 2,
          occurredOn: '2026-09-19',
          challengeId: null,
          playMode: 'guided' as const,
          observationStage: 'completed_with_support' as const,
          notes: '在提醒下完成。',
          updatedAt: '2026-09-19T09:00:00.000Z',
        }),
      ]),
      potentialAbilityLinks: Object.freeze([]),
      challenges: Object.freeze([]),
    });
    toys.readAssistantContext.mockResolvedValueOnce(toyContext);
    const idempotencyKey = Buffer.alloc(32, 54).toString('base64url');
    const payload = {
      text: '分析这个玩具最近有什么变化？',
      childResourceTarget: { kind: 'toy', resourceId: toyId, version: 4 },
    } as const;
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': idempotencyKey,
      },
      payload,
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      childResourceTargetDisposition: 'applied',
      childResourceContext: {
        status: 'retrieved',
        sources: [{ kind: 'toy', resourceId: toyId, version: 4 }],
      },
    });
    expect(toys.readAssistantContext).toHaveBeenCalledWith(
      expect.objectContaining({
        selector: 'specific',
        terms: [],
        target: { resourceId: toyId, version: 4 },
      }),
      expect.any(AbortSignal),
    );

    const replayed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': idempotencyKey,
      },
      payload,
    });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toMatchObject({ replayed: true });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(1);

    const conflicted = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': idempotencyKey,
      },
      payload: {
        ...payload,
        childResourceTarget: { ...payload.childResourceTarget, version: 5 },
      },
    });
    expect(conflicted.statusCode).toBe(409);
    expectApiError(conflicted.json(), { code: 'conflict', message: 'Request conflicts' });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(1);

    const omittedFirstTarget = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': idempotencyKey,
      },
      payload: { text: payload.text },
    });
    expect(omittedFirstTarget.statusCode).toBe(409);
    expectApiError(omittedFirstTarget.json(), {
      code: 'conflict',
      message: 'Request conflicts',
    });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(1);

    toys.readAssistantContext.mockResolvedValueOnce(toyContext);
    const continuationKey = Buffer.alloc(32, 56).toString('base64url');
    const continuationUrl = `/pilot/v1/private-conversations/${created.json<{ conversationId: string }>().conversationId}/turns`;
    const continued = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': continuationKey,
      },
      payload,
    });
    expect(continued.statusCode).toBe(201);
    expect(continued.json()).toMatchObject({
      childResourceTargetDisposition: 'applied',
      childResourceContext: {
        status: 'retrieved',
        sources: [{ kind: 'toy', resourceId: toyId, version: 4 }],
      },
    });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(2);
    expect(provider.calls).toHaveLength(2);

    const replayedContinuation = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': continuationKey,
      },
      payload,
    });
    expect(replayedContinuation.statusCode).toBe(200);
    expect(replayedContinuation.json()).toMatchObject({ replayed: true });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(2);
    expect(provider.calls).toHaveLength(2);

    const conflictedContinuation = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': continuationKey,
      },
      payload: {
        ...payload,
        childResourceTarget: { ...payload.childResourceTarget, version: 5 },
      },
    });
    expect(conflictedContinuation.statusCode).toBe(409);
    expectApiError(conflictedContinuation.json(), {
      code: 'conflict',
      message: 'Request conflicts',
    });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(2);
    expect(provider.calls).toHaveLength(2);

    const omittedContinuationTarget = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': continuationKey,
      },
      payload: { text: payload.text },
    });
    expect(omittedContinuationTarget.statusCode).toBe(409);
    expectApiError(omittedContinuationTarget.json(), {
      code: 'conflict',
      message: 'Request conflicts',
    });
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(2);
    expect(provider.calls).toHaveLength(2);
  });

  it('inherits no-target follow-ups but keeps an explicit resource target as replay identity', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999997',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);

    const firstToyId = '018f2b6c-7a04-7000-8000-999999999971';
    const secondToyId = '018f2b6c-7a04-7000-8000-999999999972';
    const firstTarget = { kind: 'toy', resourceId: firstToyId, version: 4 } as const;
    const secondTarget = { kind: 'toy', resourceId: secondToyId, version: 2 } as const;
    const toys = harness.runtimeDatabase.toys as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    const toyContext = (toyId: string, version: number, name: string) =>
      Object.freeze({
        selector: 'specific' as const,
        resources: Object.freeze([
          Object.freeze({
            toyId,
            version,
            name,
            toyType: '拼图',
            updatedAt: '2026-09-20T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([]),
        potentialAbilityLinks: Object.freeze([]),
        challenges: Object.freeze([]),
      });
    toys.readAssistantContext
      .mockResolvedValueOnce(toyContext(firstToyId, 4, '动物拼图'))
      .mockResolvedValueOnce(toyContext(firstToyId, 4, '动物拼图'))
      .mockResolvedValueOnce(toyContext(secondToyId, 2, '彩虹串珠'))
      .mockResolvedValueOnce(toyContext(secondToyId, 2, '彩虹串珠'));
    const mutationHeaders = providerMutationHeaders(credentials);
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...mutationHeaders,
        'idempotency-key': Buffer.alloc(32, 65).toString('base64url'),
      },
      payload: { text: '分析这个玩具最近有什么变化？', childResourceTarget: firstTarget },
    });
    expect(created.statusCode).toBe(201);
    const continuationUrl = `/pilot/v1/private-conversations/${created.json<{ conversationId: string }>().conversationId}/turns`;

    const elaborationKey = Buffer.alloc(32, 66).toString('base64url');
    const elaborationPayload = { text: '详细解释一下' } as const;
    const elaborated = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': elaborationKey },
      payload: elaborationPayload,
    });
    expect(elaborated.statusCode).toBe(201);
    expect(elaborated.json()).toMatchObject({
      replayed: false,
      childResourceContext: {
        status: 'retrieved',
        sources: [{ kind: 'toy', resourceId: firstToyId, version: 4 }],
      },
    });

    const elaborationReplay = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': elaborationKey },
      payload: elaborationPayload,
    });
    expect(elaborationReplay.statusCode).toBe(200);
    expect(elaborationReplay.json()).toMatchObject({ replayed: true });

    const explicitTargetKey = Buffer.alloc(32, 67).toString('base64url');
    const explicitTargetPayload = {
      text: '请展开讲讲',
      childResourceTarget: secondTarget,
    } as const;
    const explicitTargetFollowUp = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': explicitTargetKey },
      payload: explicitTargetPayload,
    });
    expect(explicitTargetFollowUp.statusCode).toBe(201);
    expect(explicitTargetFollowUp.json()).toMatchObject({
      replayed: false,
      childResourceTargetDisposition: 'applied',
      childResourceContext: {
        sources: [{ kind: 'toy', resourceId: secondToyId, version: 2 }],
      },
    });
    expect(provider.calls[2]?.context).not.toHaveProperty('elaborationTopic');
    expect(provider.calls[2]?.context).toMatchObject({
      childResourceContext: {
        selection: 'explicit_target',
        resources: [{ kind: 'toy', name: '彩虹串珠' }],
      },
    });

    const explicitTargetReplay = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': explicitTargetKey },
      payload: explicitTargetPayload,
    });
    expect(explicitTargetReplay.statusCode).toBe(200);
    expect(explicitTargetReplay.json()).toMatchObject({ replayed: true });

    const omittedExplicitTargetReplay = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': explicitTargetKey },
      payload: { text: explicitTargetPayload.text },
    });
    expect(omittedExplicitTargetReplay.statusCode).toBe(409);
    expectApiError(omittedExplicitTargetReplay.json(), {
      code: 'conflict',
      message: 'Request conflicts',
    });

    const changedExplicitTarget = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': explicitTargetKey },
      payload: { ...explicitTargetPayload, childResourceTarget: firstTarget },
    });
    expect(changedExplicitTarget.statusCode).toBe(409);
    expectApiError(changedExplicitTarget.json(), {
      code: 'conflict',
      message: 'Request conflicts',
    });

    const whyKey = Buffer.alloc(32, 68).toString('base64url');
    const whyPayload = { text: '那为什么呢？' } as const;
    const why = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': whyKey },
      payload: whyPayload,
    });
    expect(why.statusCode).toBe(201);
    expect(why.json()).toMatchObject({
      childResourceTargetDisposition: 'none',
      childResourceContext: {
        sources: [{ kind: 'toy', resourceId: secondToyId, version: 2 }],
      },
    });
    expect(provider.calls[3]?.context['elaborationTopic']).toEqual({
      request: explicitTargetPayload.text,
    });

    const whyReplay = await harness.app.inject({
      method: 'POST',
      url: continuationUrl,
      headers: { ...mutationHeaders, 'idempotency-key': whyKey },
      payload: whyPayload,
    });
    expect(whyReplay.statusCode).toBe(200);
    expect(whyReplay.json()).toMatchObject({ replayed: true });
    expect(provider.calls).toHaveLength(4);
    expect(toys.readAssistantContext).toHaveBeenCalledTimes(4);
  });

  it('maps an unavailable exact resource target to one stable conflict on both turn routes', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999997',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockResolvedValue(bound);
    const target = { kind: 'toy', resourceId: D1_TOY_ID, version: 99 } as const;
    const mutationHeaders = providerMutationHeaders(credentials);

    const unavailableFirst = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...mutationHeaders,
        'idempotency-key': Buffer.alloc(32, 57).toString('base64url'),
      },
      payload: { text: '分析这个玩具最近有什么变化？', childResourceTarget: target },
    });
    expect(unavailableFirst.statusCode).toBe(409);
    expectApiError(unavailableFirst.json(), {
      code: 'child_resource_target_unavailable',
      message: 'Selected toy or book is unavailable; reopen the current resource',
    });

    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...mutationHeaders,
        'idempotency-key': Buffer.alloc(32, 58).toString('base64url'),
      },
      payload: { text: '孩子不愿意收拾，怎么沟通？' },
    });
    expect(created.statusCode).toBe(201);

    const unavailableContinuation = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/private-conversations/${created.json<{ conversationId: string }>().conversationId}/turns`,
      headers: {
        ...mutationHeaders,
        'idempotency-key': Buffer.alloc(32, 59).toString('base64url'),
      },
      payload: { text: '分析这个玩具最近有什么变化？', childResourceTarget: target },
    });
    expect(unavailableContinuation.statusCode).toBe(409);
    expectApiError(unavailableContinuation.json(), {
      code: 'child_resource_target_unavailable',
      message: 'Selected toy or book is unavailable; reopen the current resource',
    });
  });

  it('does not read or persist an exact resource when the required provider binding is unavailable', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999995',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    const selectedBinding = vi
      .spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider')
      .mockRejectedValueOnce(new Error('unavailable'));
    const toys = harness.runtimeDatabase.toys as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    const target = { kind: 'toy', resourceId: D1_TOY_ID, version: 1 } as const;
    const mutationHeaders = providerMutationHeaders(credentials);

    const unavailableFirst = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...mutationHeaders,
        'idempotency-key': Buffer.alloc(32, 62).toString('base64url'),
      },
      payload: {
        text: '分析这个玩具最近有什么变化？',
        childResourceTarget: target,
      },
    });
    expect(unavailableFirst.statusCode).toBe(503);
    expectApiError(unavailableFirst.json(), {
      code: 'generation_provider_not_selected',
      message: 'Generation provider is not selected',
    });
    expect(toys.readAssistantContext).not.toHaveBeenCalled();

    selectedBinding.mockResolvedValue(bound);
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...mutationHeaders,
        'idempotency-key': Buffer.alloc(32, 63).toString('base64url'),
      },
      payload: { text: '孩子不愿意收拾，怎么沟通？' },
    });
    expect(created.statusCode).toBe(201);
    const conversationId = created.json<{ conversationId: string }>().conversationId;
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider').mockRejectedValueOnce(
      new Error('unavailable'),
    );
    const unavailableContinuation = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/private-conversations/${conversationId}/turns`,
      headers: {
        ...mutationHeaders,
        'idempotency-key': Buffer.alloc(32, 64).toString('base64url'),
      },
      payload: {
        text: '分析这个玩具最近有什么变化？',
        childResourceTarget: target,
      },
    });
    expect(unavailableContinuation.statusCode).toBe(409);
    expectApiError(unavailableContinuation.json(), {
      code: 'conversation_provider_unavailable',
      message: 'Conversation provider configuration is unavailable',
    });
    expect(toys.readAssistantContext).not.toHaveBeenCalled();

    const detail = await harness.app.inject({
      method: 'GET',
      url: `/pilot/v1/private-conversations/${conversationId}`,
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<{ turns: unknown[] }>().turns).toHaveLength(1);
    expect(provider.calls).toHaveLength(1);
  });

  it('ignores a stale selected resource for health and unrelated consultation requests', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999994',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    const toys = harness.runtimeDatabase.toys as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    const target = { kind: 'toy', resourceId: D1_TOY_ID, version: 1 } as const;
    const mutationHeaders = providerMutationHeaders(credentials);

    for (const [index, text] of [
      '宝宝今天咳嗽怎么办？',
      '今天聊聊亲子陪伴。',
      '帮我记录一下今天的午睡情况。',
      '分析这个玩具时宝宝呼吸困难怎么办？',
      '分析这个玩具时宝宝抽搐怎么办？',
      '分析这个玩具时宝宝误食清洁剂中毒怎么办？',
    ].entries()) {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/private-conversations',
        headers: {
          ...mutationHeaders,
          'idempotency-key': Buffer.alloc(32, 69 + index).toString('base64url'),
        },
        payload: { text, childResourceTarget: target },
      });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({
        childResourceContext: null,
        childResourceTargetDisposition: 'ignored',
      });
    }

    expect(toys.readAssistantContext).not.toHaveBeenCalled();
  });

  it('does not alias an untargeted resource read with a kind-conflicting ignored target on replay', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const provider = approvedAlphaProvider();
    const bound = Object.freeze({
      binding: Object.freeze({
        providerId: 'openai' as const,
        configurationId: '018f2b6c-7a00-8000-8000-999999999996',
        model: 'alpha-test-model',
      }),
      generationProvider: provider.provider,
    });
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedGenerationProvider').mockResolvedValue(
      bound,
    );
    const books = harness.runtimeDatabase.books as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    books.readAssistantContext.mockResolvedValueOnce(
      Object.freeze({
        selector: 'comprehension' as const,
        resources: Object.freeze([
          Object.freeze({
            bookId: D1_BOOK_ID,
            version: 3,
            title: '测试绘本',
            authors: Object.freeze(['测试作者']),
            updatedAt: '2026-09-20T08:00:00.000Z',
          }),
        ]),
        events: Object.freeze([]),
      }),
    );
    const text = '这本书理解得怎么样？';
    const ignoredToyTarget = { kind: 'toy', resourceId: D1_TOY_ID, version: 1 } as const;
    const mutationHeaders = providerMutationHeaders(credentials);

    const untargetedKey = Buffer.alloc(32, 60).toString('base64url');
    const untargeted = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: { ...mutationHeaders, 'idempotency-key': untargetedKey },
      payload: { text },
    });
    expect(untargeted.statusCode).toBe(201);
    expect(untargeted.json()).toMatchObject({
      childResourceContext: { status: 'retrieved', sources: [{ kind: 'book' }] },
    });
    const untargetedAsIgnored = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: { ...mutationHeaders, 'idempotency-key': untargetedKey },
      payload: { text, childResourceTarget: ignoredToyTarget },
    });
    expect(untargetedAsIgnored.statusCode).toBe(409);
    expectApiError(untargetedAsIgnored.json(), {
      code: 'conflict',
      message: 'Request conflicts',
    });

    const ignoredKey = Buffer.alloc(32, 61).toString('base64url');
    const ignored = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: { ...mutationHeaders, 'idempotency-key': ignoredKey },
      payload: { text, childResourceTarget: ignoredToyTarget },
    });
    expect(ignored.statusCode).toBe(201);
    expect(ignored.json()).toMatchObject({ childResourceContext: null });
    const ignoredChangedCoordinate = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: { ...mutationHeaders, 'idempotency-key': ignoredKey },
      payload: {
        text,
        childResourceTarget: { ...ignoredToyTarget, version: 2 },
      },
    });
    expect(ignoredChangedCoordinate.statusCode).toBe(200);
    expect(ignoredChangedCoordinate.json()).toMatchObject({ replayed: true });

    const ignoredAsUntargeted = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: { ...mutationHeaders, 'idempotency-key': ignoredKey },
      payload: { text },
    });
    expect(ignoredAsUntargeted.statusCode).toBe(409);
    expectApiError(ignoredAsUntargeted.json(), {
      code: 'conflict',
      message: 'Request conflicts',
    });
    expect(books.readAssistantContext).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(2);
  });

  it('rejects malformed per-turn resource targets before repository access', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    const credentials = credentialsFrom(await login(harness.app));
    const toys = harness.runtimeDatabase.toys as unknown as {
      readAssistantContext: ReturnType<typeof vi.fn>;
    };
    const response = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/private-conversations',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 55).toString('base64url'),
      },
      payload: {
        text: '分析这个玩具。',
        childResourceTarget: {
          kind: 'toy',
          resourceId: D1_TOY_ID,
          version: 1,
          householdId: 'must-not-be-accepted',
        },
      },
    });
    expect(response.statusCode).toBe(400);
    expectApiError(response.json(), { code: 'invalid_request', message: 'Request rejected' });
    expect(toys.readAssistantContext).not.toHaveBeenCalled();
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
    expectApiError(response.json(), { code: 'conflict', message: 'Request conflicts' });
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

  it('persists and confirms the first identity without requiring a legacy observation', async () => {
    const profiles = new MemoryChildProfiles();
    const husband = await createChildProfileHarness(alphaPrincipal('husband'), profiles);
    const wife = await createChildProfileHarness(alphaPrincipal('wife'), profiles);
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));
    const identity = Object.freeze({ nickname: '小树', birthDate: '2025-11-03' });

    const denied = await husband.app.inject({
      method: 'PUT',
      url: '/v1/child-profile/identity-draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 0, identity },
    });
    expect(denied.statusCode).toBe(403);
    expect(profiles.state.version).toBe(0);

    const saved = await wife.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 0, identity },
    });
    expect(saved.statusCode).toBe(200);
    const savedBody = saved.json<{
      draft: { profile: Readonly<{ nickname: string; birthDate: string }> };
    }>();
    expect(savedBody).toMatchObject({
      version: 1,
      draft: { version: 1, status: 'draft', profile: identity },
      confirmed: null,
    });
    expect(savedBody.draft.profile).not.toHaveProperty('observedAt');

    const rejectedObservation = await husband.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/observation-draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: {
        expectedVersion: 1,
        observation: { observedAt: '2026-08-20', interests: ['积木'], routineNotes: '' },
      },
    });
    expect(rejectedObservation.statusCode).toBe(409);

    const confirmed = await husband.app.inject({
      method: 'POST',
      url: '/v1/child-profile/confirm',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toMatchObject({
      draft: null,
      confirmed: { version: 1, status: 'confirmed', profile: identity },
    });

    await husband.app.close();
    await wife.app.close();
  });

  it('enforces distinct guardian write actions, CAS, and bounded profile history', async () => {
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
      canEditIdentity: false,
      canConfirm: true,
      canDiscardDraft: false,
      canDeactivateConfirmed: false,
      draft: null,
      confirmed: null,
      history: [],
    });

    const denied = await husband.app.inject({
      method: 'PUT',
      url: '/v1/child-profile/draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 0, profile },
    });
    expect(denied.statusCode).toBe(403);

    const saved = await wife.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 0, profile },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      version: 1,
      canEdit: true,
      canEditIdentity: true,
      canConfirm: true,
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

    const invalidConfirm = await husband.app.inject({
      method: 'POST',
      url: '/v1/child-profile/confirm',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1, nickname: '不可夹带字段' },
    });
    expect(invalidConfirm.statusCode).toBe(400);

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

    const secondDraft = await wife.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers: providerMutationHeaders(wifeCredentials),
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

    const deniedDiscard = await husband.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(deniedDiscard.statusCode).toBe(403);

    const staleDiscard = await wife.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(staleDiscard.statusCode).toBe(409);

    const discarded = await wife.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/child-profile/draft',
      headers: providerMutationHeaders(wifeCredentials),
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

    const deactivated = await husband.app.inject({
      method: 'POST',
      url: '/v1/child-profile/deactivate',
      headers: providerMutationHeaders(husbandCredentials),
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
    const staleIdentityRebuild = await wife.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers: providerMutationHeaders(wifeCredentials),
      payload: {
        expectedVersion: 1,
        identity: { nickname: '不得复用旧版本', birthDate: profile.birthDate },
      },
    });
    expect(staleIdentityRebuild.statusCode).toBe(409);

    const rebuiltIdentity = await wife.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/identity-draft',
      headers: providerMutationHeaders(wifeCredentials),
      payload: {
        expectedVersion: 2,
        identity: { nickname: '重建基础资料', birthDate: profile.birthDate },
      },
    });
    expect(rebuiltIdentity.statusCode).toBe(200);
    const rebuiltIdentityBody = rebuiltIdentity.json<{
      draft: { profile: Readonly<{ nickname: string; birthDate: string }> };
    }>();
    expect(rebuiltIdentityBody).toMatchObject({
      version: 3,
      draft: {
        version: 3,
        profile: { nickname: '重建基础资料', birthDate: profile.birthDate },
      },
      confirmed: null,
    });
    expect(rebuiltIdentityBody.draft.profile).toEqual({
      nickname: '重建基础资料',
      birthDate: profile.birthDate,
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

  it('rechecks the persisted family role on each request from an existing session', async () => {
    const profiles = new MemoryChildProfiles();
    const harness = await createChildProfileHarness(alphaPrincipal('wife'), profiles);
    const credentials = credentialsFrom(await login(harness.app));
    const authority = vi.spyOn(harness.repository, 'getActiveMemberAuthority');
    const headers = providerMutationHeaders(credentials);
    authority.mockResolvedValue({ role: 'co_guardian', systemAdmin: false });

    const state = await harness.app.inject({ method: 'GET', url: '/v1/child-profile', headers });
    expect(state.statusCode).toBe(200);
    expect(state.json()).toMatchObject({ canEdit: true, canEditIdentity: false, canConfirm: true });
    const edit = await harness.app.inject({
      method: 'PUT',
      url: '/v1/child-profile/identity-draft',
      headers,
      payload: {
        expectedVersion: 0,
        identity: { nickname: profile.nickname, birthDate: profile.birthDate },
      },
    });
    expect(edit.statusCode).toBe(403);

    authority.mockResolvedValueOnce(undefined);
    const revoked = await harness.app.inject({ method: 'GET', url: '/v1/child-profile', headers });
    expect(revoked.statusCode).toBe(401);
    authority.mockRejectedValueOnce(new Error('synthetic authority lookup failure'));
    const unavailable = await harness.app.inject({
      method: 'GET',
      url: '/v1/child-profile',
      headers,
    });
    expect(unavailable.statusCode).toBe(503);
    expect(profiles.state.version).toBe(0);
    await harness.app.close();
  });

  it('recreates a complete profile only from an empty active state at the history high-water mark', async () => {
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

    const activeBypass = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: { expectedVersion: 1, profile: { ...profile, nickname: '不得整体覆盖' } },
    });
    expect(activeBypass.statusCode).toBe(400);

    const discarded = await harness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: { expectedVersion: 1 },
    });
    expect(discarded.statusCode).toBe(200);
    expect(discarded.json()).toMatchObject({ version: 1, draft: null, confirmed: null });

    const staleAfterDiscard = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: { expectedVersion: 0, profile },
    });
    expect(staleAfterDiscard.statusCode).toBe(409);

    const recreatedAfterDiscard = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: { expectedVersion: 1, profile: { ...profile, nickname: '重建一' } },
    });
    expect(recreatedAfterDiscard.statusCode).toBe(200);
    expect(recreatedAfterDiscard.json()).toMatchObject({
      version: 2,
      draft: { version: 2, profile: { nickname: '重建一' } },
      confirmed: null,
    });

    const confirmed = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/confirm',
      headers,
      payload: { expectedVersion: 2 },
    });
    expect(confirmed.statusCode).toBe(200);
    const confirmedBypass = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: { expectedVersion: 2, profile: { ...profile, nickname: '也不得整体覆盖' } },
    });
    expect(confirmedBypass.statusCode).toBe(400);
    const deactivated = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-profile/deactivate',
      headers,
      payload: { expectedVersion: 2 },
    });
    expect(deactivated.statusCode).toBe(200);
    expect(deactivated.json()).toMatchObject({ version: 2, draft: null, confirmed: null });

    const recreatedAfterDeactivate = await harness.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/draft',
      headers,
      payload: { expectedVersion: 2, profile: { ...profile, nickname: '重建二' } },
    });
    expect(recreatedAfterDeactivate.statusCode).toBe(200);
    expect(recreatedAfterDeactivate.json()).toMatchObject({
      version: 3,
      draft: { version: 3, profile: { nickname: '重建二' } },
      confirmed: null,
    });

    await harness.app.close();
  });

  it('keeps stable identity and dated observations on separate mutation contracts', async () => {
    const profiles = new MemoryChildProfiles();
    const harness = await createChildProfileHarness(alphaPrincipal('wife'), profiles);
    const credentials = credentialsFrom(await login(harness.app));
    const headers = providerMutationHeaders(credentials);

    const husband = await createChildProfileHarness(alphaPrincipal('husband'), profiles);
    const husbandHeaders = providerMutationHeaders(credentialsFrom(await login(husband.app)));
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
    const observationSave = await husband.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/observation-draft',
      headers: husbandHeaders,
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
    const identitySaveBody = identitySave.json<{
      draft: { profile: Readonly<{ nickname: string; birthDate: string }> };
    }>();
    expect(identitySaveBody).toMatchObject({
      version: 3,
      draft: { profile: identity },
    });
    expect(identitySaveBody.draft.profile).toEqual(identity);

    const crossFieldObservation = await husband.app.inject({
      method: 'PUT',
      url: '/pilot/v1/child-profile/observation-draft',
      headers: husbandHeaders,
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
    expect(profiles.state.draft?.profile).toEqual(identity);
    expect(harness.providerCalls).toHaveLength(0);
    await harness.app.close();
    await husband.app.close();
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
    expectApiError(stale.json(), {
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
      expectApiError(response.json(), {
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

describe('local Alpha child growth journals', () => {
  const journal = Object.freeze({
    observedAt: '2026-08-20',
    interests: Object.freeze(['积木', '绘本']),
    routineNotes: '午睡通常在 13:00 左右。',
  }) satisfies LocalPilotChildGrowthJournalData;

  it('lets guardians share journals, restricts archive/restore to the primary, and permits co-guardian deletion', async () => {
    const journals = new MemoryChildGrowthJournals();
    const husband = await createChildGrowthJournalHarness(alphaPrincipal('husband'), journals);
    const wife = await createChildGrowthJournalHarness(alphaPrincipal('wife'), journals);
    const husbandCredentials = credentialsFrom(await login(husband.app));
    const wifeCredentials = credentialsFrom(await login(wife.app));
    const createKey = Buffer.alloc(32, 68).toString('base64url');

    const created = await husband.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-growth-journals',
      headers: {
        ...providerMutationHeaders(husbandCredentials),
        'idempotency-key': createKey,
      },
      payload: { idempotencyKey: createKey, journal },
    });
    expect(created.statusCode).toBe(201);
    const createdRecord = created.json<{ journal: LocalPilotChildGrowthJournal }>().journal;
    expect(createdRecord).toMatchObject({ version: 1, status: 'active', journal });
    expect(createdRecord.journalId).toMatch(UUID_V7_TEST_PATTERN);
    expect(created.body).not.toContain(PRINCIPAL.memberId);

    const listed = await wife.app.inject({
      method: 'GET',
      url: '/pilot/v1/child-growth-journals?status=all&from=2026-08-01&to=2026-08-31&limit=10',
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual({
      items: [createdRecord],
      nextCursor: null,
      permissions: { canEdit: true, canArchiveRestore: true, canDelete: true },
    });
    expect(journals.listCalls.at(-1)).toEqual({
      principal: alphaPrincipal('wife'),
      from: '2026-08-01',
      to: '2026-08-31',
      limit: 10,
    });

    const detail = await husband.app.inject({
      method: 'GET',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}`,
      headers: { ...transportHeaders(false), cookie: husbandCredentials.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual({
      journal: createdRecord,
      permissions: { canEdit: true, canArchiveRestore: false, canDelete: true },
    });

    const revisedJournal = Object.freeze({
      observedAt: '2026-08-21',
      interests: Object.freeze(['音乐']),
      routineNotes: '晚上 20:30 入睡。',
    }) satisfies LocalPilotChildGrowthJournalData;
    const updated = await wife.app.inject({
      method: 'PATCH',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 1, journal: revisedJournal },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      journal: { version: 2, status: 'active', journal: revisedJournal },
    });

    const archiveDenied = await husband.app.inject({
      method: 'POST',
      url: `/v1/child-growth-journals/${createdRecord.journalId}/archive`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(archiveDenied.statusCode).toBe(403);
    const archived = await wife.app.inject({
      method: 'POST',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}/archive`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(archived.statusCode).toBe(200);
    expect(archived.json()).toMatchObject({ journal: { version: 3, status: 'archived' } });

    const restored = await wife.app.inject({
      method: 'POST',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}/restore`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 3 },
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ journal: { version: 4, status: 'active' } });
    expect(restored.json<{ journal: Record<string, unknown> }>().journal).not.toHaveProperty(
      'archivedAt',
    );

    const deleted = await husband.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 4, confirmPermanentDeletion: true },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ deleted: true });

    const absent = await wife.app.inject({
      method: 'GET',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}`,
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(absent.statusCode).toBe(404);
    expectApiError(absent.json(), { code: 'not_found', message: 'Resource not found' });
    expect(journals.signals.length).toBeGreaterThanOrEqual(7);
    expect(journals.signals.every((signal) => signal instanceof AbortSignal)).toBe(true);

    await husband.app.close();
    await wife.app.close();
  });

  it.each(['/pilot/v1', '/v1'])(
    'permits caregivers to edit shared journals and blocks lifecycle changes on %s',
    async (prefix) => {
      const journals = new MemoryChildGrowthJournals();
      const primary = await createChildGrowthJournalHarness(alphaPrincipal('wife'), journals);
      const caregiver = await createChildGrowthJournalHarness(alphaPrincipal('husband'), journals);
      try {
        const primaryHeaders = providerMutationHeaders(credentialsFrom(await login(primary.app)));
        const headers = providerMutationHeaders(credentialsFrom(await login(caregiver.app)));
        vi.spyOn(caregiver.repository, 'getActiveMemberAuthority').mockResolvedValue({
          role: 'caregiver',
          systemAdmin: false,
        });
        const list = `${prefix}/child-growth-journals`;
        const created = await primary.app.inject({
          method: 'POST',
          url: list,
          headers: { ...primaryHeaders, 'idempotency-key': IDEMPOTENCY_KEY },
          payload: { idempotencyKey: IDEMPOTENCY_KEY, journal },
        });
        expect(created.statusCode).toBe(201);
        const detail =
          list + '/' + created.json<{ journal: LocalPilotChildGrowthJournal }>().journal.journalId;
        for (const url of [list, detail]) {
          const response = await caregiver.app.inject({ method: 'GET', url, headers });
          expect(response.json()).toMatchObject({
            permissions: { canEdit: true, canDelete: false, canArchiveRestore: false },
          });
        }
        const edit = await caregiver.app.inject({
          method: 'PATCH',
          url: detail,
          headers,
          payload: { expectedVersion: 1, journal: { ...journal, interests: ['阅读'] } },
        });
        expect(edit.json()).toMatchObject({
          journal: { version: 2, journal: { interests: ['阅读'] } },
        });
        for (const action of ['archive', 'restore']) {
          const denied = await caregiver.app.inject({
            method: 'POST',
            url: detail + '/' + action,
            headers,
            payload: { expectedVersion: 2 },
          });
          expect(denied.statusCode).toBe(403);
        }
        const denied = await caregiver.app.inject({
          method: 'DELETE',
          url: detail,
          headers,
          payload: { expectedVersion: 2, confirmPermanentDeletion: true },
        });
        expect(denied.statusCode).toBe(403);
        const unchanged = await primary.app.inject({
          method: 'GET',
          url: detail,
          headers: primaryHeaders,
        });
        expect(unchanged.json()).toMatchObject({ journal: { version: 2, status: 'active' } });
      } finally {
        await Promise.all([primary.app.close(), caregiver.app.close()]);
      }
    },
  );

  it('requires session, CSRF, exact bodies, matching idempotency keys, and current versions', async () => {
    const journals = new MemoryChildGrowthJournals();
    const harness = await createChildGrowthJournalHarness(alphaPrincipal('wife'), journals);
    const credentials = credentialsFrom(await login(harness.app));
    const createKey = Buffer.alloc(32, 69).toString('base64url');
    const otherKey = Buffer.alloc(32, 70).toString('base64url');

    const noSession = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/child-growth-journals',
      headers: transportHeaders(false),
    });
    const noCsrf = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-growth-journals',
      headers: {
        ...transportHeaders(true),
        cookie: credentials.cookie,
        'idempotency-key': createKey,
      },
      payload: { idempotencyKey: createKey, journal },
    });
    const mismatchedKey = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-growth-journals',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': createKey,
      },
      payload: { idempotencyKey: otherKey, journal },
    });
    const extraField = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-growth-journals',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': createKey,
      },
      payload: { idempotencyKey: createKey, journal: { ...journal, nickname: '不得接收' } },
    });
    const invalidQuery = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/child-growth-journals?from=2026-08-31&to=2026-08-01',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(noSession.statusCode).toBe(401);
    expect(noCsrf.statusCode).toBe(403);
    expect(mismatchedKey.statusCode).toBe(400);
    expect(extraField.statusCode).toBe(400);
    expect(invalidQuery.statusCode).toBe(400);

    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-growth-journals',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': createKey,
      },
      payload: { idempotencyKey: createKey, journal },
    });
    expect(created.statusCode).toBe(201);
    const createdRecord = created.json<{ journal: LocalPilotChildGrowthJournal }>().journal;

    const replay = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/child-growth-journals',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': createKey,
      },
      payload: { idempotencyKey: createKey, journal },
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toEqual(created.json());

    const stale = await harness.app.inject({
      method: 'PATCH',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 2, journal },
    });
    expect(stale.statusCode).toBe(409);
    expectApiError(stale.json(), {
      code: 'child_growth_journal_version_conflict',
      message: 'Growth journal changed; reload before saving',
    });

    const unconfirmedDelete = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/child-growth-journals/${createdRecord.journalId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, confirmPermanentDeletion: false },
    });
    expect(unconfirmedDelete.statusCode).toBe(400);

    const invalidId = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/child-growth-journals/not-a-journal-id',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });
    expect(invalidId.statusCode).toBe(400);
    await harness.app.close();
  });

  it('maps repository failures to journal-specific public errors', async () => {
    const journals = new MemoryChildGrowthJournals();
    const harness = await createChildGrowthJournalHarness(alphaPrincipal('husband'), journals);
    const credentials = credentialsFrom(await login(harness.app));
    const headersFor = (byte: number) => {
      const idempotencyKey = Buffer.alloc(32, byte).toString('base64url');
      return {
        idempotencyKey,
        headers: {
          ...providerMutationHeaders(credentials),
          'idempotency-key': idempotencyKey,
        },
      };
    };

    const cases = [
      {
        error: new LocalPilotChildGrowthJournalValidationError(),
        status: 400,
        payload: { code: 'invalid_request', message: 'Request rejected' },
      },
      {
        error: new LocalPilotChildGrowthJournalCapacityError(),
        status: 409,
        payload: {
          code: 'child_growth_journal_capacity_reached',
          message: 'Growth journal capacity reached',
        },
      },
      {
        error: new LocalPilotChildGrowthJournalProfileRequiredError(),
        status: 409,
        payload: {
          code: 'child_profile_required',
          message: 'Confirm the child profile before recording growth journals',
        },
      },
      {
        error: new LocalPilotChildGrowthJournalAuthorityError(),
        status: 403,
        payload: { code: 'forbidden', message: 'Request forbidden' },
      },
      {
        error: new LocalPilotChildGrowthJournalPersistenceError(),
        status: 503,
        payload: {
          code: 'child_growth_journal_unavailable',
          message: 'Growth journal store is unavailable',
        },
      },
    ] as const;

    for (const [index, expected] of cases.entries()) {
      const request = headersFor(71 + index);
      journals.failure = expected.error;
      const response = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/child-growth-journals',
        headers: request.headers,
        payload: { idempotencyKey: request.idempotencyKey, journal },
      });
      expect(response.statusCode).toBe(expected.status);
      expectApiError(response.json(), expected.payload);
    }

    await harness.app.close();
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

  it('requires a new upload when a caregiver corrects a confirmed report', async () => {
    const harness = await createAsq3Harness(alphaPrincipal('wife'), new MemoryAsq3Reports());
    await checkCaregiverReportAccess(harness, 'asq3-reports', {
      source: uploadPayload().source,
      report,
      reviewedAgainstSource: true,
    });
    await harness.app.close();
  });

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
      canConfirm: true,
      canDeactivate: true,
      canDelete: false,
      canReadSource: true,
      canDiscardDraft: false,
      canCorrectWithSavedSource: true,
      canCorrectWithNewSource: true,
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
      canConfirm: true,
      canDeactivate: true,
      canDelete: false,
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

    const confirmed = await husband.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${reportId}/confirm`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toMatchObject({
      canConfirm: true,
      canDeactivate: true,
      canDelete: false,
      reports: [{ id: reportId, version: 2, status: 'confirmed' }],
    });

    const deactivated = await husband.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${reportId}/deactivate`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(deactivated.statusCode).toBe(200);
    expect(deactivated.json()).toMatchObject({
      reports: [{ id: reportId, version: 3, status: 'superseded' }],
    });

    const husbandDelete = await husband.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${reportId}`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 3, confirmPermanentDeletion: true },
    });
    expect(husbandDelete.statusCode).toBe(403);

    const permanentlyDeleted = await wife.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${reportId}`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 3, confirmPermanentDeletion: true },
    });
    expect(permanentlyDeleted.statusCode).toBe(200);
    expect(permanentlyDeleted.json()).toMatchObject({ canDelete: true, reports: [] });

    const deletedSource = await wife.app.inject({
      method: 'GET',
      url: `/pilot/v1/asq3-reports/${reportId}/source`,
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(deletedSource.statusCode).toBe(404);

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

    const forbiddenDiscard = await husband.app.inject({
      method: 'DELETE',
      url: `/v1/asq3-reports/${secondReport?.id ?? ''}/draft`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 1 },
    });
    expect(forbiddenDiscard.statusCode).toBe(403);
    const discarded = await wife.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${secondReport?.id ?? ''}/draft`,
      headers: providerMutationHeaders(wifeCredentials),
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

  it('creates a reviewed correction draft and atomically switches the current revision', async () => {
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
    const rootId = created.json<{ reports: Array<{ id: string }> }>().reports[0]?.id ?? '';
    const confirmed = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${rootId}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode).toBe(200);

    const correctedReport = Object.freeze({
      ...report,
      domains: Object.freeze({
        ...report.domains,
        communication: Object.freeze({ score: 50, result: 'on_schedule' as const }),
      }),
      notes: '复核原件后修正沟通分数。',
    });
    const correction = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${rootId}/corrections`,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 73).toString('base64url'),
      },
      payload: {
        expectedVersion: 2,
        report: correctedReport,
        reviewedAgainstSource: true,
      },
    });
    expect(correction.statusCode).toBe(201);
    const correctionBody = correction.json<{
      reports: Array<{
        id: string;
        version: number;
        status: string;
        isCurrent: boolean;
        revisionNumber: number;
        correctedFromId: string | null;
        correctionDiff: { changedFields: string[]; sourceChanged: boolean } | null;
        canPermanentlyDelete: boolean;
      }>;
    }>();
    const draft = correctionBody.reports.find(({ correctedFromId }) => correctedFromId === rootId);
    expect(draft).toMatchObject({
      version: 1,
      status: 'draft',
      isCurrent: false,
      revisionNumber: 2,
      correctedFromId: rootId,
      correctionDiff: {
        changedFields: ['domains.communication.score', 'notes'],
        sourceChanged: false,
      },
      canPermanentlyDelete: false,
    });
    expect(correctionBody.reports.find(({ id }) => id === rootId)).toMatchObject({
      isCurrent: true,
      canPermanentlyDelete: false,
    });

    const missingReview = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${draft?.id ?? ''}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(missingReview.statusCode).toBe(400);

    const switched = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${draft?.id ?? ''}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, reviewedCorrectionDiff: true },
    });
    expect(switched.statusCode).toBe(200);
    const switchedReports = switched.json<{
      reports: Array<{
        id: string;
        version: number;
        status: string;
        isCurrent: boolean;
        canPermanentlyDelete: boolean;
      }>;
    }>().reports;
    expect(switchedReports.find(({ id }) => id === rootId)).toMatchObject({
      version: 2,
      status: 'confirmed',
      isCurrent: false,
      canPermanentlyDelete: false,
    });
    expect(switchedReports.find(({ id }) => id === draft?.id)).toMatchObject({
      version: 2,
      status: 'confirmed',
      isCurrent: true,
      canPermanentlyDelete: false,
    });

    const protectedDelete = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${rootId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 2, confirmPermanentDeletion: true },
    });
    expect(protectedDelete.statusCode).toBe(409);
    expectApiError(protectedDelete.json(), {
      code: 'report_lineage_conflict',
      message: 'Report correction lineage changed; reload before continuing',
    });

    await harness.app.close();
  });

  it('only replays an identical correction request and protects an active correction draft from direct deletion', async () => {
    const reports = new MemoryAsq3Reports();
    const harness = await createAsq3Harness(alphaPrincipal('wife'), reports);
    const credentials = credentialsFrom(await login(harness.app));
    const createRoot = async (idempotencyByte: number, rootReport: LocalPilotAsq3ReportData) => {
      const created = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/asq3-reports',
        headers: {
          ...providerMutationHeaders(credentials),
          'idempotency-key': Buffer.alloc(32, idempotencyByte).toString('base64url'),
        },
        payload: uploadPayload({ report: rootReport }),
      });
      expect(created.statusCode, created.body).toBe(201);
      const rootId = created
        .json<{ reports: Array<{ id: string; status: string }> }>()
        .reports.find(({ status }) => status === 'draft')?.id;
      if (rootId === undefined) throw new Error('expected ASQ-3 root draft');
      const confirmed = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/asq3-reports/${rootId}/confirm`,
        headers: providerMutationHeaders(credentials),
        payload: { expectedVersion: 1 },
      });
      expect(confirmed.statusCode, confirmed.body).toBe(200);
      return rootId;
    };

    const firstRootId = await createRoot(85, report);
    const correctionKey = Buffer.alloc(32, 86).toString('base64url');
    const correctedReport = Object.freeze({
      ...report,
      notes: '幂等修正版。',
    });
    const correctionPayload = {
      expectedVersion: 2,
      report: correctedReport,
      reviewedAgainstSource: true,
    } as const;
    const correctionHeaders = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': correctionKey,
    };
    const createdCorrection = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: correctionPayload,
    });
    expect(createdCorrection.statusCode, createdCorrection.body).toBe(201);
    const correctionId = createdCorrection
      .json<{ reports: Array<{ id: string; correctedFromId: string | null }> }>()
      .reports.find(({ correctedFromId }) => correctedFromId === firstRootId)?.id;
    if (correctionId === undefined) throw new Error('expected ASQ-3 correction draft');

    const exactReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: correctionPayload,
    });
    expect(exactReplay.statusCode, exactReplay.body).toBe(201);
    expect(
      exactReplay
        .json<{ reports: Array<{ id: string; correctedFromId: string | null }> }>()
        .reports.filter(({ correctedFromId }) => correctedFromId === firstRootId),
    ).toEqual([expect.objectContaining({ id: correctionId })]);

    const changedBodyReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: {
        ...correctionPayload,
        report: { ...correctedReport, notes: '同一键但不同内容。' },
      },
    });
    expect(changedBodyReplay.statusCode).toBe(409);
    expect(changedBodyReplay.json()).toMatchObject({ code: 'asq3_report_version_conflict' });

    const replacementSourceBytes = Buffer.from(sourceBytes);
    replacementSourceBytes.fill(0xff, replacementSourceBytes.length - 1);
    const changedSourceReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: {
        ...correctionPayload,
        source: {
          fileName: '替换原件.png',
          mimeType: 'image/png',
          dataBase64: replacementSourceBytes.toString('base64'),
        },
      },
    });
    expect(changedSourceReplay.statusCode).toBe(409);
    expect(changedSourceReplay.json()).toMatchObject({ code: 'asq3_report_version_conflict' });

    const activeDraftDelete = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${correctionId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, confirmPermanentDeletion: true },
    });
    expect(activeDraftDelete.statusCode).toBe(409);
    expect(activeDraftDelete.json()).toMatchObject({ code: 'report_lineage_conflict' });

    const secondRootReport = Object.freeze({
      ...report,
      assessmentDate: '2026-08-21',
      notes: '另一份独立报告。',
    });
    const secondRootId = await createRoot(87, secondRootReport);
    const changedParentReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${secondRootId}/corrections`,
      headers: correctionHeaders,
      payload: {
        ...correctionPayload,
        report: { ...secondRootReport, notes: '另一份报告的修正版。' },
      },
    });
    expect(changedParentReplay.statusCode).toBe(409);
    expect(changedParentReplay.json()).toMatchObject({ code: 'asq3_report_version_conflict' });

    await harness.app.close();
  });

  it('admits a higher revision after a discarded correction and only projects the discarded leaf as deletable', async () => {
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
    const rootId = created.json<{ reports: Array<{ id: string }> }>().reports[0]?.id ?? '';
    const confirmed = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${rootId}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    const firstCorrection = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${rootId}/corrections`,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 81).toString('base64url'),
      },
      payload: {
        expectedVersion: 2,
        report: { ...report, notes: '第一次修正尝试。' },
        reviewedAgainstSource: true,
      },
    });
    expect(firstCorrection.statusCode, firstCorrection.body).toBe(201);
    const firstDraft = firstCorrection
      .json<{
        reports: Array<{
          id: string;
          status: string;
          correctedFromId: string | null;
          canPermanentlyDelete: boolean;
        }>;
      }>()
      .reports.find(
        ({ status, correctedFromId }) => status === 'draft' && correctedFromId === rootId,
      );
    expect(firstDraft).toMatchObject({ canPermanentlyDelete: false });

    const discarded = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${firstDraft?.id ?? ''}/draft`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(discarded.statusCode, discarded.body).toBe(200);
    expect(
      discarded
        .json<{
          reports: Array<{
            id: string;
            status: string;
            revisionNumber: number;
            canPermanentlyDelete: boolean;
          }>;
        }>()
        .reports.find(({ id }) => id === firstDraft?.id),
    ).toMatchObject({ status: 'superseded', revisionNumber: 2, canPermanentlyDelete: true });

    const secondCorrection = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/asq3-reports/${rootId}/corrections`,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 82).toString('base64url'),
      },
      payload: {
        expectedVersion: 2,
        report: { ...report, notes: '第二次修正尝试。' },
        reviewedAgainstSource: true,
      },
    });
    expect(secondCorrection.statusCode, secondCorrection.body).toBe(201);
    const retryReports = secondCorrection.json<{
      reports: Array<{
        id: string;
        status: string;
        correctedFromId: string | null;
        revisionNumber: number;
        canPermanentlyDelete: boolean;
      }>;
    }>().reports;
    expect(retryReports).toHaveLength(3);
    expect(
      retryReports.find(
        ({ status, correctedFromId }) => status === 'draft' && correctedFromId === rootId,
      ),
    ).toMatchObject({ revisionNumber: 3, canPermanentlyDelete: false });
    expect(retryReports.find(({ id }) => id === firstDraft?.id)).toMatchObject({
      status: 'superseded',
      revisionNumber: 2,
      canPermanentlyDelete: true,
    });
    expect(retryReports.find(({ id }) => id === rootId)).toMatchObject({
      revisionNumber: 1,
      canPermanentlyDelete: false,
    });

    await harness.app.close();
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
    expectApiError(stale.json(), {
      code: 'asq3_report_version_conflict',
      message: 'ASQ-3 report changed; reload before saving',
    });

    const unconfirmedDelete = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/asq3-reports/${createdReport?.id ?? ''}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, confirmPermanentDeletion: false },
    });
    expect(unconfirmedDelete.statusCode).toBe(400);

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
    expectApiError(capacityReached.json(), {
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
        lineageRootId: '018f2b6c-7a00-7000-8000-999999999998',
        revisionNumber: 1,
        isCurrent: false,
        changedFields: Object.freeze([]),
        sourceChanged: false,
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
    expectApiError(response.json(), { code: 'pilot_unavailable', message: 'Pilot is unavailable' });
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

  it('requires a new upload when a caregiver corrects a confirmed report', async () => {
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), new MemoryHealthExams());
    await checkCaregiverReportAccess(harness, 'health-exams', {
      source: uploadPayload().source,
      exam,
      reviewedAgainstSource: true,
    });
    await harness.app.close();
  });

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
      canConfirm: true,
      canDeactivate: true,
      canDelete: false,
      canReadSource: true,
      canDiscardDraft: false,
      canCorrectWithSavedSource: true,
      canCorrectWithNewSource: true,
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
      canConfirm: true,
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

    const confirmed = await husband.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${createdExam.id}/confirm`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 2 },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(confirmed.json()).toMatchObject({
      canConfirm: true,
      canDeactivate: true,
      canDelete: false,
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

    const husbandDelete = await husband.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${createdExam.id}`,
      headers: providerMutationHeaders(husbandCredentials),
      payload: { expectedVersion: 4, confirmPermanentDeletion: true },
    });
    expect(husbandDelete.statusCode).toBe(403);

    const permanentlyDeleted = await wife.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${createdExam.id}`,
      headers: providerMutationHeaders(wifeCredentials),
      payload: { expectedVersion: 4, confirmPermanentDeletion: true },
    });
    expect(permanentlyDeleted.statusCode, permanentlyDeleted.body).toBe(200);
    expect(permanentlyDeleted.json()).toMatchObject({ canDelete: true, reports: [] });

    const deletedSource = await wife.app.inject({
      method: 'GET',
      url: `/pilot/v1/health-exams/${createdExam.id}/source`,
      headers: { ...transportHeaders(false), cookie: wifeCredentials.cookie },
    });
    expect(deletedSource.statusCode).toBe(404);
    expect(husband.providerCalls).toHaveLength(0);
    expect(wife.providerCalls).toHaveLength(0);

    await husband.app.close();
    await wife.app.close();
  });

  it('keeps health-exam history while a reviewed correction becomes current', async () => {
    const exams = new MemoryHealthExams();
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), exams);
    const credentials = credentialsFrom(await login(harness.app));
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    const rootId = created.json<{ reports: Array<{ id: string }> }>().reports[0]?.id ?? '';
    const confirmed = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${rootId}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode).toBe(200);

    const correctedExam = Object.freeze({
      ...exam,
      measurements: Object.freeze({ ...exam.measurements, weightKg: 12.6 }),
      assessment: '复核后修正体重和检查结论。',
    });
    const correction = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${rootId}/corrections`,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 74).toString('base64url'),
      },
      payload: { expectedVersion: 2, exam: correctedExam, reviewedAgainstSource: true },
    });
    expect(correction.statusCode, correction.body).toBe(201);
    const draft = correction
      .json<{
        reports: Array<{
          id: string;
          correctedFromId: string | null;
          correctionDiff: { changedFields: string[]; sourceChanged: boolean } | null;
        }>;
      }>()
      .reports.find(({ correctedFromId }) => correctedFromId === rootId);
    expect(draft).toMatchObject({
      correctedFromId: rootId,
      correctionDiff: {
        changedFields: ['measurements.weightKg', 'assessment'],
        sourceChanged: false,
      },
    });

    const switched = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${draft?.id ?? ''}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, reviewedCorrectionDiff: true },
    });
    expect(switched.statusCode, switched.body).toBe(200);
    const switchedReports = switched.json<{
      reports: Array<{ id: string; status: string; isCurrent: boolean; revisionNumber: number }>;
    }>().reports;
    expect(switchedReports.find(({ id }) => id === rootId)).toMatchObject({
      status: 'confirmed',
      isCurrent: false,
      revisionNumber: 1,
    });
    expect(switchedReports.find(({ id }) => id === draft?.id)).toMatchObject({
      status: 'confirmed',
      isCurrent: true,
      revisionNumber: 2,
    });

    await harness.app.close();
  });

  it('only replays an identical health correction and protects an active correction draft from direct deletion', async () => {
    const exams = new MemoryHealthExams();
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), exams);
    const credentials = credentialsFrom(await login(harness.app));
    const createRoot = async (idempotencyByte: number, rootExam: LocalPilotHealthExamData) => {
      const created = await harness.app.inject({
        method: 'POST',
        url: '/pilot/v1/health-exams',
        headers: {
          ...providerMutationHeaders(credentials),
          'idempotency-key': Buffer.alloc(32, idempotencyByte).toString('base64url'),
        },
        payload: uploadPayload({ exam: rootExam }),
      });
      expect(created.statusCode, created.body).toBe(201);
      const rootId = created
        .json<{ reports: Array<{ id: string; status: string }> }>()
        .reports.find(({ status }) => status === 'draft')?.id;
      if (rootId === undefined) throw new Error('expected health-exam root draft');
      const confirmed = await harness.app.inject({
        method: 'POST',
        url: `/pilot/v1/health-exams/${rootId}/confirm`,
        headers: providerMutationHeaders(credentials),
        payload: { expectedVersion: 1 },
      });
      expect(confirmed.statusCode, confirmed.body).toBe(200);
      return rootId;
    };

    const firstRootId = await createRoot(88, exam);
    const correctionKey = Buffer.alloc(32, 89).toString('base64url');
    const correctedExam = Object.freeze({
      ...exam,
      assessment: '幂等修正版。',
    });
    const correctionPayload = {
      expectedVersion: 2,
      exam: correctedExam,
      reviewedAgainstSource: true,
    } as const;
    const correctionHeaders = {
      ...providerMutationHeaders(credentials),
      'idempotency-key': correctionKey,
    };
    const createdCorrection = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: correctionPayload,
    });
    expect(createdCorrection.statusCode, createdCorrection.body).toBe(201);
    const correctionId = createdCorrection
      .json<{ reports: Array<{ id: string; correctedFromId: string | null }> }>()
      .reports.find(({ correctedFromId }) => correctedFromId === firstRootId)?.id;
    if (correctionId === undefined) throw new Error('expected health-exam correction draft');

    const exactReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: correctionPayload,
    });
    expect(exactReplay.statusCode, exactReplay.body).toBe(201);
    expect(
      exactReplay
        .json<{ reports: Array<{ id: string; correctedFromId: string | null }> }>()
        .reports.filter(({ correctedFromId }) => correctedFromId === firstRootId),
    ).toEqual([expect.objectContaining({ id: correctionId })]);

    const changedBodyReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: {
        ...correctionPayload,
        exam: { ...correctedExam, assessment: '同一键但不同内容。' },
      },
    });
    expect(changedBodyReplay.statusCode).toBe(409);
    expect(changedBodyReplay.json()).toMatchObject({ code: 'health_exam_version_conflict' });

    const replacementSourceBytes = Buffer.from(sourceBytes);
    replacementSourceBytes.fill(0xff, replacementSourceBytes.length - 1);
    const changedSourceReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${firstRootId}/corrections`,
      headers: correctionHeaders,
      payload: {
        ...correctionPayload,
        source: {
          fileName: '替换体检原件.png',
          mimeType: 'image/png',
          dataBase64: replacementSourceBytes.toString('base64'),
        },
      },
    });
    expect(changedSourceReplay.statusCode).toBe(409);
    expect(changedSourceReplay.json()).toMatchObject({ code: 'health_exam_version_conflict' });

    const activeDraftDelete = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${correctionId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, confirmPermanentDeletion: true },
    });
    expect(activeDraftDelete.statusCode).toBe(409);
    expect(activeDraftDelete.json()).toMatchObject({ code: 'report_lineage_conflict' });

    const secondRootExam = Object.freeze({
      ...exam,
      examDate: '2026-08-27',
      assessment: '另一份独立体检。',
    });
    const secondRootId = await createRoot(90, secondRootExam);
    const changedParentReplay = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${secondRootId}/corrections`,
      headers: correctionHeaders,
      payload: {
        ...correctionPayload,
        exam: { ...secondRootExam, assessment: '另一份体检的修正版。' },
      },
    });
    expect(changedParentReplay.statusCode).toBe(409);
    expect(changedParentReplay.json()).toMatchObject({ code: 'health_exam_version_conflict' });

    await harness.app.close();
  });

  it('admits a higher health revision after a discarded correction and only projects the discarded leaf as deletable', async () => {
    const exams = new MemoryHealthExams();
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), exams);
    const credentials = credentialsFrom(await login(harness.app));
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    const rootId = created.json<{ reports: Array<{ id: string }> }>().reports[0]?.id ?? '';
    const confirmed = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${rootId}/confirm`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    const firstCorrection = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${rootId}/corrections`,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 83).toString('base64url'),
      },
      payload: {
        expectedVersion: 2,
        exam: { ...exam, assessment: '第一次体检修正尝试。' },
        reviewedAgainstSource: true,
      },
    });
    expect(firstCorrection.statusCode, firstCorrection.body).toBe(201);
    const firstDraft = firstCorrection
      .json<{
        reports: Array<{
          id: string;
          status: string;
          correctedFromId: string | null;
          canPermanentlyDelete: boolean;
        }>;
      }>()
      .reports.find(
        ({ status, correctedFromId }) => status === 'draft' && correctedFromId === rootId,
      );
    expect(firstDraft).toMatchObject({ canPermanentlyDelete: false });

    const discarded = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${firstDraft?.id ?? ''}/draft`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    expect(discarded.statusCode, discarded.body).toBe(200);
    expect(
      discarded
        .json<{
          reports: Array<{
            id: string;
            status: string;
            revisionNumber: number;
            canPermanentlyDelete: boolean;
          }>;
        }>()
        .reports.find(({ id }) => id === firstDraft?.id),
    ).toMatchObject({ status: 'superseded', revisionNumber: 2, canPermanentlyDelete: true });

    const secondCorrection = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/health-exams/${rootId}/corrections`,
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': Buffer.alloc(32, 84).toString('base64url'),
      },
      payload: {
        expectedVersion: 2,
        exam: { ...exam, assessment: '第二次体检修正尝试。' },
        reviewedAgainstSource: true,
      },
    });
    expect(secondCorrection.statusCode, secondCorrection.body).toBe(201);
    const retryReports = secondCorrection.json<{
      reports: Array<{
        id: string;
        status: string;
        correctedFromId: string | null;
        revisionNumber: number;
        canPermanentlyDelete: boolean;
      }>;
    }>().reports;
    expect(retryReports).toHaveLength(3);
    expect(
      retryReports.find(
        ({ status, correctedFromId }) => status === 'draft' && correctedFromId === rootId,
      ),
    ).toMatchObject({ revisionNumber: 3, canPermanentlyDelete: false });
    expect(retryReports.find(({ id }) => id === firstDraft?.id)).toMatchObject({
      status: 'superseded',
      revisionNumber: 2,
      canPermanentlyDelete: true,
    });
    expect(retryReports.find(({ id }) => id === rootId)).toMatchObject({
      revisionNumber: 1,
      canPermanentlyDelete: false,
    });

    await harness.app.close();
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
    expectApiError(stale.json(), {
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

    const unconfirmedDelete = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 2, confirmPermanentDeletion: false },
    });
    expect(unconfirmedDelete.statusCode).toBe(400);
    await harness.app.close();
  });

  it('rejects unauthenticated, non-CSRF, malformed, stale, and absent permanent deletes', async () => {
    const exams = new MemoryHealthExams();
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), exams);
    const credentials = credentialsFrom(await login(harness.app));
    const created = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/health-exams',
      headers: {
        ...providerMutationHeaders(credentials),
        'idempotency-key': IDEMPOTENCY_KEY,
      },
      payload: uploadPayload(),
    });
    const examId = created.json<{ reports: Array<{ id: string }> }>().reports[0]?.id ?? '';
    expect(created.statusCode).toBe(201);

    const noSession = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}`,
      headers: transportHeaders(true),
      payload: { expectedVersion: 1, confirmPermanentDeletion: true },
    });
    const noCsrf = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}`,
      headers: { ...transportHeaders(true), cookie: credentials.cookie },
      payload: { expectedVersion: 1, confirmPermanentDeletion: true },
    });
    const missingAcknowledgement = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1 },
    });
    const missingVersion = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}`,
      headers: providerMutationHeaders(credentials),
      payload: { confirmPermanentDeletion: true },
    });
    const extraField = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, confirmPermanentDeletion: true, reason: 'duplicate' },
    });
    const stale = await harness.app.inject({
      method: 'DELETE',
      url: `/pilot/v1/health-exams/${examId}`,
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 2, confirmPermanentDeletion: true },
    });
    const absent = await harness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/health-exams/018f2b6c-7a00-7000-8000-999999999999',
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, confirmPermanentDeletion: true },
    });
    const malformedId = await harness.app.inject({
      method: 'DELETE',
      url: '/pilot/v1/health-exams/not-a-uuid',
      headers: providerMutationHeaders(credentials),
      payload: { expectedVersion: 1, confirmPermanentDeletion: true },
    });

    expect(noSession.statusCode).toBe(401);
    expect(noCsrf.statusCode).toBe(403);
    expect(missingAcknowledgement.statusCode).toBe(400);
    expect(missingVersion.statusCode).toBe(400);
    expect(extraField.statusCode).toBe(400);
    expect(stale.statusCode).toBe(409);
    expectApiError(stale.json(), {
      code: 'health_exam_version_conflict',
      message: 'Health exam changed; reload before saving',
    });
    expect(absent.statusCode).toBe(404);
    expect(malformedId.statusCode).toBe(404);
    expect(await exams.list({ principal: alphaPrincipal('wife') })).toHaveLength(1);
    expect(harness.providerCalls).toHaveLength(0);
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

  it('previews all ASQ-3 scores from a client OCR table without a server OCR provider', async () => {
    const reports = new MemoryAsq3Reports();
    const harness = await createAsq3Harness(alphaPrincipal('wife'), reports);
    try {
      const headers = providerMutationHeaders(credentialsFrom(await login(harness.app)));
      const url = '/v1/documents/client-ocr-preview';
      const asq = await harness.app.inject({
        method: 'POST',
        url,
        headers,
        payload: { document: clientAsq3Table() },
      });
      expect(asq.statusCode, asq.body).toBe(200);
      expect(asq.json()).toMatchObject({
        source: 'client_ocr',
        routing: { documentType: 'asq3_report', storageTarget: 'asq3_report_draft' },
      });
      const fields = asq.json<LocalDocumentIntakeResult>().fields;
      for (const [domain, score] of Object.entries({
        communication: 60,
        grossMotor: 55,
        fineMotor: 50,
        problemSolving: 45,
        personalSocial: 40,
      })) {
        const candidate = fields.find((field) => field.path === 'domains.' + domain + '.score');
        expect(candidate).toMatchObject({ status: 'suggested', value: score, unit: 'point' });
        expect(candidate?.evidence.map(({ page }) => page)).toContain(1);
      }

      const listed = await harness.app.inject({ method: 'GET', url: '/v1/asq3-reports', headers });
      expect(listed.statusCode, listed.body).toBe(200);
      expect(listed.json<{ reports: unknown[] }>().reports).toEqual([]);
      expect(reports.createCalls).toEqual([]);
      expect(harness.providerCalls).toEqual([]);
    } finally {
      await harness.app.close();
    }
  });

  it('previews client OCR plain-text health measurements and leaves absent fields empty', async () => {
    const exams = new MemoryHealthExams();
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), exams);
    try {
      const headers = providerMutationHeaders(credentialsFrom(await login(harness.app)));
      const plain = {
        schemaVersion: '1',
        source: { mimeType: 'image/png', byteLength: 2048 },
        text: '儿童健康检查记录\n记录日期 2026-09-10\n卧位身长 86.5 cm\n裸重 12.4 kg',
        pages: [{ number: 1, width: 800, height: 1000, unit: 'pixel' }],
        elements: [],
      };
      const exam = await harness.app.inject({
        method: 'POST',
        url: '/v1/documents/client-ocr-preview',
        headers,
        payload: { document: plain },
      });
      expect(exam.statusCode, exam.body).toBe(200);
      const result = exam.json<LocalDocumentIntakeResult>();
      expect(result).toMatchObject({
        source: 'client_ocr',
        routing: { documentType: 'child_health_exam', storageTarget: 'child_health_exam_draft' },
      });
      const height = result.fields.find(({ path }) => path === 'measurements.heightCm');
      expect(height).toMatchObject({ value: 86.5, unit: 'cm' });
      expect(height?.evidence).toContainEqual(
        expect.objectContaining({ text: '卧位身长 86.5 cm', page: null, confidence: null }),
      );
      expect(result.fields.find(({ path }) => path === 'measurements.weightKg')).toMatchObject({
        value: 12.4,
        unit: 'kg',
      });
      expect(result.missingFields).toContain('measurements.headCircumferenceCm');
      expect(
        result.fields.find(({ path }) => path === 'measurements.headCircumferenceCm'),
      ).toMatchObject({
        status: 'missing',
        value: null,
      });
      const listed = await harness.app.inject({ method: 'GET', url: '/v1/health-exams', headers });
      expect(listed.statusCode, listed.body).toBe(200);
      expect(listed.json<{ reports: unknown[] }>().reports).toEqual([]);
      expect(exams.createCalls).toEqual([]);
      expect(harness.providerCalls).toEqual([]);
    } finally {
      await harness.app.close();
    }
  });

  it('requires an active member and rejects malformed or forged client OCR before preview', async () => {
    const harness = await createHealthExamHarness(alphaPrincipal('wife'), new MemoryHealthExams());
    try {
      const url = '/v1/documents/client-ocr-preview';
      const document = clientAsq3Table();
      const payload = { document };
      const credentials = credentialsFrom(await login(harness.app));
      const headers = providerMutationHeaders(credentials);
      const anonymous = await harness.app.inject({
        method: 'POST',
        url,
        headers: transportHeaders(true),
        payload,
      });
      expect(anonymous.statusCode).toBe(401);
      const noCsrf = await harness.app.inject({
        method: 'POST',
        url,
        headers: { ...transportHeaders(true), cookie: credentials.cookie },
        payload,
      });
      expect(noCsrf.statusCode).toBe(403);
      for (const invalid of [
        { document, metadata: { provider: 'forged-provider' } },
        { document, semanticAnalysisConsent: true },
        { document, targetDocumentType: 'other' },
        {
          document: { ...document, pages: document.pages.map((page) => ({ ...page, number: 2 })) },
        },
      ]) {
        const rejected = await harness.app.inject({
          method: 'POST',
          url,
          headers,
          payload: invalid,
        });
        expect(rejected.statusCode, rejected.body).toBe(400);
        expect(rejected.body).not.toContain(document.text);
      }
      const unknown = await harness.app.inject({
        method: 'POST',
        url,
        headers,
        payload: { document: { ...document, text: '购物清单\n水彩笔两盒', elements: [] } },
      });
      expect(unknown.statusCode, unknown.body).toBe(200);
      expect(unknown.json()).toMatchObject({
        source: 'client_ocr',
        routing: { documentType: 'unknown', storageTarget: null, targetAvailable: false },
        candidateCount: 0,
        fields: [],
      });
      vi.spyOn(harness.repository, 'getActiveMemberAuthority').mockResolvedValueOnce(undefined);
      const inactive = await harness.app.inject({ method: 'POST', url, headers, payload });
      expect(inactive.statusCode).toBe(401);
      expect(harness.providerCalls).toEqual([]);
    } finally {
      await harness.app.close();
    }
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
    const rawDocument = new TestRawDocumentProvider();
    const harness = await createProviderAdminHarness(
      alphaPrincipal('wife'),
      undefined,
      undefined,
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
      provider: null,
      capabilities: null,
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
        fallbackParser: null,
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

  it('preserves consent and Qwen failure codes when no local fallback exists', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    await harness.providerAdmin.configure({
      providerId: 'qwen',
      ...validProviderConfiguration('qwen'),
    });
    await harness.providerAdmin.selectDocumentParser('qwen_ocr');
    const parser = new TestDocumentParsingProvider(qwenAsq3ParsingResult());
    parser.failure = new ProviderOperationError(
      'PROVIDER_AUTHENTICATION_FAILED',
      'private diagnostic',
      false,
    );
    vi.spyOn(LocalAlphaProviderAdmin.prototype, 'bindSelectedDocumentParser').mockResolvedValue({
      parserId: 'qwen_ocr',
      documentParser: parser,
    });
    const headers = providerMutationHeaders(credentialsFrom(await login(harness.app)));
    for (const url of ['/v1/asq3-reports/ocr-preview', '/v1/documents/intake-preview']) {
      const common = url.includes('/documents/')
        ? { parser: 'qwen_ocr', targetDocumentType: 'auto' }
        : {};
      const send = (consent: boolean) =>
        harness.app.inject({
          method: 'POST',
          url,
          headers,
          payload: { ...previewPayload(undefined, consent), ...common },
        });
      const before = parser.calls.length;
      const missingConsent = await send(false);
      expect(missingConsent.statusCode).toBe(400);
      expect(missingConsent.json()).toMatchObject({ code: 'ocr_disclosure_consent_required' });
      expect(parser.calls).toHaveLength(before);
      const failure = await send(true);
      expect(failure.statusCode).toBe(400);
      expect(failure.json()).toMatchObject({ code: 'ocr_authentication_failed' });
      expect(failure.body).not.toContain('private diagnostic');
      expect(parser.calls).toHaveLength(before + 1);
    }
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
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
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
      expectApiError(response.json(), {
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
    expectApiError(pdf.json(), {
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
    expectApiError(unavailable.json(), {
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
    expectApiError(pageLimit.json(), {
      code: 'ocr_pdf_limit_exceeded',
      message: 'PDF exceeds the local OCR page limit',
    });
    expect(pageLimit.body).not.toContain('secret page count');
    await harness.app.close();
  });

  it('reports unavailable file OCR without a provider and keeps local previews transient', async () => {
    const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
    expect(harness.providerAdmin.publicState(false).documentParsers).toContainEqual(
      expect.objectContaining({
        id: 'local_pipeline',
        available: false,
        sourceLeavesDevice: false,
      }),
    );
    const credentials = credentialsFrom(await login(harness.app));
    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/asq3-reports/ocr/status',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      provider: null,
      capabilities: null,
      documentParsing: {
        selectedParser: 'local_pipeline',
        available: false,
        supportedMimeTypes: [],
        maxInputBytes: 0,
        fallbackParser: null,
        sourceLeavesDevice: false,
      },
    });
    const preview = await harness.app.inject({
      method: 'POST',
      url: '/pilot/v1/asq3-reports/ocr-preview',
      headers: providerMutationHeaders(credentials),
      payload: previewPayload(),
    });
    expect(preview.statusCode, preview.body).toBe(503);
    expect(preview.json()).toMatchObject({ code: 'ocr_local_unavailable' });
    expect(harness.asq3Reports.createCalls).toHaveLength(0);
    await harness.app.close();
  });
});

function observeReviewInboxExternalEffects() {
  return Object.freeze({
    generationSelection: vi.spyOn(
      LocalAlphaProviderAdmin.prototype,
      'bindSelectedGenerationProvider',
    ),
    generationConnectionTest: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'test'),
    documentParserSelection: vi.spyOn(
      LocalAlphaProviderAdmin.prototype,
      'bindSelectedDocumentParser',
    ),
    toyCatalogLookup: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'lookupToyCatalog'),
    bookCatalogLookup: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'lookupBookCatalog'),
    resourcePhotoUnderstanding: vi.spyOn(
      LocalAlphaProviderAdmin.prototype,
      'understandResourcePhotos',
    ),
    knowledgeConnectionTest: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'testKnowledgeEngine'),
    knowledgePreview: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'previewKnowledge'),
    knowledgeRetrieval: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'retrieve'),
    knowledgePublication: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'publishKnowledgeSource'),
    knowledgeWithdrawal: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'withdrawKnowledgeSource'),
    knowledgeCleanupRetry: vi.spyOn(
      LocalAlphaProviderAdmin.prototype,
      'retryKnowledgeSourceCleanup',
    ),
    knowledgeSyncCheck: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'checkKnowledgeSourceSync'),
    knowledgeIndexRebuild: vi.spyOn(LocalAlphaProviderAdmin.prototype, 'rebuildKnowledgeSource'),
  });
}

function expectNoReviewInboxExternalEffects(
  effects: ReturnType<typeof observeReviewInboxExternalEffects>,
  ocrProvider: TestOcrProvider,
  rawDocumentProvider: TestRawDocumentProvider,
): void {
  for (const effect of Object.values(effects)) expect(effect).not.toHaveBeenCalled();
  expect(ocrProvider.calls).toHaveLength(0);
  expect(rawDocumentProvider.calls).toHaveLength(0);
}

describe('local Alpha administrator private review', () => {
  it.each(['/pilot/v1', '/v1'])(
    'keeps human review and model history separate through %s',
    async (prefix) => {
      const actor = alphaPrincipal('husband');
      const target = alphaPrincipal('wife');
      const harness = await createProviderAdminHarness(actor);
      const headers = providerMutationHeaders(credentialsFrom(await login(harness.app)));
      const provider = approvedAlphaProvider();
      const effects = observeReviewInboxExternalEffects();
      const bound = {
        binding: {
          providerId: 'openai' as const,
          configurationId: '018f2b6c-7a00-8000-8000-777777777777',
          model: 'alpha-test-model',
        },
        generationProvider: provider.provider,
      };
      effects.generationSelection.mockResolvedValue(bound);
      const bind = vi
        .spyOn(LocalAlphaProviderAdmin.prototype, 'bindGenerationProvider')
        .mockResolvedValue(bound);
      const post = (url: string, payload: object, extra: Record<string, string> = {}) =>
        harness.app.inject({
          method: 'POST',
          url: prefix + url,
          headers: { ...headers, ...extra },
          payload,
        });
      const base = '/admin/private-review';
      const privateRequest = '只有另一位成员写过的问句';
      const privateReply = '另一位成员的回答中出现樱桃纸船';
      const foreignTurn = await harness.repository.storeResolved({
        principal: target,
        requestId: REQUEST_ID,
        request: privateRequest,
        reply: privateReply,
        replySource: 'local_policy',
        newConversation: {
          conversationId: REQUEST_ID,
          ...bound.binding,
          providerConfigurationId: bound.binding.configurationId,
        },
      });
      const privateReview = vi.mocked(harness.runtimeDatabase.privateReview);
      const row = {
        turn: {
          ...foreignTurn,
          feedback: 'not_helpful' as const,
          feedbackReason: 'other' as const,
        },
        firstRequest: privateRequest,
        binding: bound.binding,
      };
      privateReview.read.mockResolvedValue({ rows: [row], nextCursor: foreignTurn.turnId });
      const list = await post(base + '/conversations', { targetMemberId: target.memberId });
      expect(list.statusCode).toBe(200);
      expect(list.json<{ items: unknown[] }>().items).toEqual([
        { memberId: target.memberId, conversationId: REQUEST_ID, title: privateRequest },
      ]);
      const missed = await post(base + '/conversations', { keyword: '本页不存在的词' });
      expect(missed.json<{ items: unknown[] }>().items).toEqual([]);
      expect(missed.json<{ nextCursor: string }>().nextCursor).toHaveLength(80);
      const withoutCsrf = await post(base + '/conversations', {}, { 'x-csrf-token': 'invalid' });
      expect(withoutCsrf.statusCode).toBe(403);
      const lookup = { keyword: '樱桃纸船' };
      const search = await post(base + '/conversations', lookup);
      expect(search.statusCode).toBe(200);
      expect(search.json<{ items: unknown[] }>().items).toEqual(
        list.json<{ items: unknown[] }>().items,
      );
      const cursor = search.json<{ nextCursor: string }>().nextCursor;
      expect((await post(base + '/conversations', { ...lookup, cursor })).statusCode).toBe(200);
      expect(privateReview.read.mock.calls.at(-1)?.[1]).toMatchObject({
        action: 'search',
        cursor: foreignTurn.turnId,
      });
      expect(
        (await post(base + '/conversations', { keyword: '另一个词', cursor })).statusCode,
      ).toBe(400);
      expect(
        (
          await post(base + '/conversations', {
            ...lookup,
            cursor,
            targetMemberId: target.memberId,
          })
        ).statusCode,
      ).toBe(400);
      const detail = await post(base + '/detail', {
        targetMemberId: target.memberId,
        conversationId: REQUEST_ID,
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json<{ turns: unknown[] }>().turns).toMatchObject([
        {
          request: privateRequest,
          reply: privateReply,
          feedback: 'not_helpful',
          feedbackReason: 'other',
          diagnostic: {
            requestId: REQUEST_ID,
            outcome: { replySource: 'local_policy', providerFailureCode: null },
          },
        },
      ]);
      for (const effect of Object.values(effects)) expect(effect).not.toHaveBeenCalled();
      expect(bind).not.toHaveBeenCalled();
      expect(provider.calls).toEqual([]);
      const reviewedCount = privateReview.read.mock.calls.length;
      expect(
        (
          await harness.app.inject({
            method: 'GET',
            url: prefix + '/private-conversations/' + REQUEST_ID,
            headers,
          })
        ).statusCode,
      ).toBe(404);
      const own = '孩子不愿意收彩色积木，怎么沟通？';
      const first = await post(
        '/private-conversations',
        { text: own },
        { 'idempotency-key': IDEMPOTENCY_KEY },
      );
      expect(first.statusCode).toBe(201);
      const followup = await post(
        '/private-conversations/' +
          first.json<{ conversationId: string }>().conversationId +
          '/turns',
        { text: '请根据对话 ' + REQUEST_ID + ' 详细解释，如何和孩子谈收积木？' },
        { 'idempotency-key': Buffer.alloc(32, 9).toString('base64url') },
      );
      expect(followup.statusCode).toBe(201);
      expect(provider.calls).toHaveLength(2);
      const modelContext = JSON.stringify(provider.calls.at(-1)?.context);
      expect(modelContext).toContain(own);
      for (const marker of [
        privateRequest,
        privateReply,
        lookup.keyword,
        'not_helpful',
        'local_policy',
      ]) {
        expect(modelContext).not.toContain(marker);
      }
      expect(privateReview.read.mock.calls).toHaveLength(reviewedCount);
      const current = vi
        .spyOn(harness.repository, 'getActiveMemberAuthority')
        .mockResolvedValue({ role: 'co_guardian', systemAdmin: false });
      for (const [path, body] of [
        ['/conversations', lookup],
        ['/detail', { targetMemberId: target.memberId, conversationId: REQUEST_ID }],
      ] as const) {
        expect((await post(base + path, body)).statusCode).toBe(403);
      }
      current.mockRestore();
      privateReview.read.mockResolvedValue({
        rows: [{ ...row, turn: { ...row.turn, householdId: REQUEST_ID } }],
        nextCursor: null,
      });
      const wrongHousehold = await post(base + '/conversations', lookup);
      expect(wrongHousehold.statusCode).toBe(503);
      expect(wrongHousehold.body).not.toContain(privateRequest);
    },
  );
});

describe('local Alpha member governance', () => {
  it.each(['/pilot/v1', '/v1'])(
    'uses the current role, CSRF, exact revision and actor for %s',
    async (prefix) => {
      const actor = alphaPrincipal('husband'),
        target = alphaPrincipal('wife').memberId;
      const harness = await createProviderAdminHarness(actor);
      try {
        const headers = providerMutationHeaders(credentialsFrom(await login(harness.app)));
        const url = prefix + '/member-governance';
        const repo = vi.mocked(harness.runtimeDatabase.memberGovernance);
        const current = vi.spyOn(harness.repository, 'getActiveMemberAuthority');
        const read = () =>
          harness.app.inject({ method: 'GET', url: url + '?beforeRevision=3', headers });
        const change = (
          action: string,
          targetMemberId = target,
          expectedRevision: unknown = 3,
          sendHeaders = headers,
        ) =>
          harness.app.inject({
            method: 'POST',
            url: url + '/actions',
            headers: sendHeaders,
            payload: { action, targetMemberId, expectedRevision },
          });
        const pending = {
          revision: 3,
          targetMemberId: target,
          relationship: 'wife' as const,
          role: 'co_guardian' as const,
        };
        const adminState = {
          viewerMemberId: actor.memberId,
          role: 'co_guardian' as const,
          systemAdmin: true,
          revision: 3,
          members: [
            {
              memberId: target,
              relationship: 'wife' as const,
              role: 'primary_guardian' as const,
              systemAdmin: false,
              status: 'active' as const,
            },
          ],
          audit: [
            {
              revision: 1,
              actorMemberId: actor.memberId,
              targetMemberId: target,
              action: 'grant_admin' as const,
              occurredAt: '2026-11-27T00:00:00Z',
            },
          ],
          pendingHandoff: pending,
          nextBeforeRevision: 1,
        };
        repo.read.mockResolvedValue(adminState);
        expect((await read()).json()).toMatchObject({
          canManage: true,
          canConfirmHandoff: false,
          members: adminState.members,
          audit: adminState.audit,
          nextBeforeRevision: 1,
        });
        expect(repo.read.mock.calls).toContainEqual([actor, 3, expect.any(AbortSignal)]);
        expect((await change('set_co_guardian', actor.memberId)).statusCode).toBe(403);
        expect((await change('confirm_primary')).statusCode).toBe(403);
        expect((await change('propose_primary', actor.memberId, null)).statusCode).toBe(400);
        const noCsrf = { ...headers };
        delete noCsrf['x-csrf-token'];
        expect((await change('propose_primary', actor.memberId, 3, noCsrf)).statusCode).toBe(403);
        expect(repo.apply.mock.calls).toHaveLength(0);
        repo.apply.mockResolvedValue(4);
        expect((await change('propose_primary', actor.memberId)).json()).toEqual({ revision: 4 });
        expect(repo.apply.mock.calls).toContainEqual([
          actor,
          'propose_primary',
          actor.memberId,
          3,
          expect.any(AbortSignal),
        ]);
        repo.apply.mockRejectedValueOnce(new LocalPilotGovernanceError('conflict'));
        expect((await change('grant_admin')).statusCode).toBe(409);
        current.mockResolvedValue({ role: 'primary_guardian', systemAdmin: false });
        repo.read.mockResolvedValue({
          ...adminState,
          role: 'primary_guardian',
          systemAdmin: false,
        });
        expect((await read()).json()).toMatchObject({
          canManage: false,
          canConfirmHandoff: true,
          members: [],
          audit: [],
          pending,
          nextBeforeRevision: null,
        });
        expect((await change('grant_admin')).statusCode).toBe(403);
        expect((await change('confirm_primary')).json()).toEqual({ revision: 4 });
        current.mockResolvedValue({ role: 'caregiver', systemAdmin: false });
        expect((await read()).statusCode).toBe(403);
        expect((await change('confirm_primary')).statusCode).toBe(403);
        current.mockResolvedValue(undefined);
        expect((await read()).statusCode).toBe(401);
      } finally {
        await harness.app.close();
      }
    },
  );
});

describe('local Alpha review inbox', () => {
  it.each(['husband', 'wife'] as const)('reconciles profile work for %s', async (identity) => {
    const principal = alphaPrincipal(identity);
    const ocrProvider = new TestOcrProvider({
      execution: 'cloud',
      supportedMimeTypes: ['image/jpeg', 'image/png'],
    });
    const rawDocumentProvider = new TestRawDocumentProvider();
    const harness = await createProviderAdminHarness(
      principal,
      new MemoryChildProfiles(),
      ocrProvider,
      rawDocumentProvider,
    );
    const externalEffects = observeReviewInboxExternalEffects();
    const credentials = credentialsFrom(await login(harness.app));
    const reviewWorkItems = vi.mocked(harness.runtimeDatabase.reviewWorkItems);
    const getProfileState = vi.spyOn(harness.runtimeDatabase.childProfiles, 'getState');
    const listAsq3 = vi.spyOn(harness.runtimeDatabase.asq3Reports, 'list');
    const listHealthExams = vi.spyOn(harness.runtimeDatabase.healthExams, 'list');
    const itemId = '0199f106-96c0-7000-8000-000000000001';
    reviewWorkItems.list.mockResolvedValueOnce(
      Object.freeze({
        items: Object.freeze([
          Object.freeze({
            itemId,
            subjectKind: 'child_profile' as const,
            subjectId: principal.householdId,
            subjectVersion: 2,
            action: 'confirm_child_profile' as const,
            requiredRole: 'family_steward' as const,
            status: 'open' as const,
            isRead: false,
            createdAt: '2026-10-19T01:00:00.000Z',
            updatedAt: '2026-10-19T01:00:00.000Z',
          }),
        ]),
      }),
    );

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/review-inbox?limit=50',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [
        {
          itemId,
          subjectKind: 'child_profile',
          subjectId: principal.householdId,
          subjectVersion: 2,
          action: 'confirm_child_profile',
          requiredRole: 'family_steward',
          status: 'open',
          read: false,
          canAct: true,
          createdAt: '2026-10-19T01:00:00.000Z',
          updatedAt: '2026-10-19T01:00:00.000Z',
        },
      ],
      incompleteSources: [],
    });
    expect(reviewWorkItems.claimSnapshot.mock.calls).toContainEqual([
      { principal },
      expect.any(AbortSignal),
    ]);
    expect(reviewWorkItems.claimSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
      getProfileState.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(reviewWorkItems.claimSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
      listAsq3.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(reviewWorkItems.claimSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
      listHealthExams.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(reviewWorkItems.reconcile.mock.calls).toContainEqual([
      {
        principal,
        leaseId: 1,
        candidates: [],
        completeSubjectKinds: ['child_profile', 'asq3_report', 'health_exam', 'knowledge_source'],
      },
      expect.any(AbortSignal),
    ]);
    expect(reviewWorkItems.list.mock.calls).toContainEqual([
      { principal, status: 'open', limit: 50 },
      expect.any(AbortSignal),
    ]);
    expectNoReviewInboxExternalEffects(externalEffects, ocrProvider, rawDocumentProvider);
    await harness.app.close();
  });

  it.each(['co_guardian', 'caregiver'] as const)(
    'derives report confirmation work from the current %s role',
    async (role) => {
      const harness = await createProviderAdminHarness(alphaPrincipal('wife'));
      const credentials = credentialsFrom(await login(harness.app));
      vi.spyOn(harness.repository, 'getActiveMemberAuthority').mockResolvedValue({
        role,
        systemAdmin: false,
      });
      const items = (
        [
          ['asq3_report', 'review_asq3_report'],
          ['health_exam', 'review_health_exam'],
        ] as const
      ).map(([subjectKind, action], index) => ({
        itemId: `0199f106-96c0-7000-8000-00000000000${index}`,
        subjectKind,
        subjectId: `0199f106-96c0-7001-8000-00000000000${index}`,
        subjectVersion: 1,
        action,
        requiredRole: 'family_steward' as const,
        status: 'open' as const,
        isRead: false,
        createdAt: '2026-10-19T01:00:00.000Z',
        updatedAt: '2026-10-19T01:00:00.000Z',
      }));
      vi.mocked(harness.runtimeDatabase.reviewWorkItems).list.mockResolvedValueOnce({ items });
      const response = await harness.app.inject({
        method: 'GET',
        url: '/v1/review-inbox',
        headers: { ...transportHeaders(false), cookie: credentials.cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        items: items.map(({ subjectKind }) => ({ subjectKind, canAct: role === 'co_guardian' })),
      });
      await harness.app.close();
    },
  );

  it('persists one member read state without resolving the source action', async () => {
    const principal = alphaPrincipal('wife');
    const ocrProvider = new TestOcrProvider({
      execution: 'cloud',
      supportedMimeTypes: ['image/jpeg', 'image/png'],
    });
    const rawDocumentProvider = new TestRawDocumentProvider();
    const harness = await createProviderAdminHarness(
      principal,
      new MemoryChildProfiles(),
      ocrProvider,
      rawDocumentProvider,
    );
    const externalEffects = observeReviewInboxExternalEffects();
    const credentials = credentialsFrom(await login(harness.app));
    const reviewWorkItems = vi.mocked(harness.runtimeDatabase.reviewWorkItems);
    const itemId = '0199f106-96c0-7000-8000-000000000002';

    const rejected = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/review-inbox/${itemId}/read`,
      headers: { ...transportHeaders(true), cookie: credentials.cookie },
      payload: {},
    });
    expect(rejected.statusCode).toBe(403);
    expect(reviewWorkItems.markRead.mock.calls).toHaveLength(0);

    const response = await harness.app.inject({
      method: 'POST',
      url: `/pilot/v1/review-inbox/${itemId}/read`,
      headers: providerMutationHeaders(credentials),
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    expect(reviewWorkItems.markRead.mock.calls).toContainEqual([
      { principal, itemId },
      expect.any(AbortSignal),
    ]);
    expectNoReviewInboxExternalEffects(externalEffects, ocrProvider, rawDocumentProvider);
    await harness.app.close();
  });

  it('keeps successful sources visible when one authoritative source cannot be reconciled', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    vi.spyOn(harness.runtimeDatabase.healthExams, 'list').mockRejectedValueOnce(
      new Error('private diagnostic'),
    );
    const reviewWorkItems = vi.mocked(harness.runtimeDatabase.reviewWorkItems);

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/review-inbox',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [], incompleteSources: ['health_exam'] });
    expect(reviewWorkItems.reconcile.mock.calls).toContainEqual([
      {
        principal,
        leaseId: 1,
        candidates: [],
        completeSubjectKinds: ['child_profile', 'asq3_report', 'knowledge_source'],
      },
      expect.any(AbortSignal),
    ]);
    expect(response.body).not.toContain('private diagnostic');
    await harness.app.close();
  });

  it('never presents a superseded reconciliation snapshot as authoritative', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    vi.mocked(harness.runtimeDatabase.reviewWorkItems).reconcile.mockResolvedValueOnce(
      Object.freeze({
        applied: false,
        changedCount: 0,
        closedCount: 0,
        openCount: 0,
      }),
    );

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/review-inbox',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [],
      incompleteSources: ['child_profile', 'asq3_report', 'health_exam', 'knowledge_source'],
    });
    await harness.app.close();
  });

  it('fails closed when a repository item contradicts the open routing contract', async () => {
    const principal = alphaPrincipal('wife');
    const harness = await createProviderAdminHarness(principal);
    const credentials = credentialsFrom(await login(harness.app));
    vi.mocked(harness.runtimeDatabase.reviewWorkItems).list.mockResolvedValueOnce(
      Object.freeze({
        items: Object.freeze([
          Object.freeze({
            itemId: '0199f106-96c0-7000-8000-000000000003',
            subjectKind: 'knowledge_source' as const,
            subjectId: '0199f106-96c0-4000-8000-000000000004',
            subjectVersion: 1,
            action: 'publish_knowledge_source' as const,
            requiredRole: 'system_admin' as const,
            status: 'closed' as const,
            isRead: false,
            createdAt: '2026-10-19T01:00:00.000Z',
            updatedAt: '2026-10-19T01:01:00.000Z',
            closedAt: '2026-10-19T01:01:00.000Z',
          }),
        ]),
      }),
    );

    const response = await harness.app.inject({
      method: 'GET',
      url: '/pilot/v1/review-inbox',
      headers: { ...transportHeaders(false), cookie: credentials.cookie },
    });

    expect(response.statusCode).toBe(503);
    expectApiError(response.json(), {
      code: 'review_inbox_unavailable',
      message: 'Review inbox unavailable',
    });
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
    expectApiError(conflict.json(), { code: 'conflict', message: 'Request conflicts' });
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
    expectApiError(forbidden.json(), { code: 'forbidden', message: 'Request forbidden' });
    expect(repository.deletionCalls).toHaveLength(2);

    await husband.app.close();
    await wife.app.close();
  });

  it('rejects the wife through database authority and malformed admission before stop-use', async () => {
    const wife = await createHarness(SPOUSE);
    const wifeCredentials = credentialsFrom(await login(wife.app));
    const forbidden = await requestDeletion(wife.app, wifeCredentials);
    expect(forbidden.statusCode).toBe(403);
    expectApiError(forbidden.json(), { code: 'forbidden', message: 'Request forbidden' });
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
      '@parenting-assistant/contracts',
      '@parenting-assistant/db',
      '@parenting-assistant/domain',
      '@parenting-assistant/local-alpha-core',
      '@parenting-assistant/providers',
      '@parenting-assistant/safety',
      '@simplewebauthn/server',
      'fastify',
      'pg',
      'zod',
    ]);
    const allowedImport =
      "import { parseWebAuthDeployment } from '@parenting-assistant/config/web-auth-deployment';";
    const webOriginSource = await readFile(
      new URL('../../../packages/config/src/web-auth-deployment.ts', import.meta.url),
      'utf8',
    );
    expect(webOriginSource).not.toMatch(/\bimport\b|\brequire\s*\(|process\.env|\bfetch\s*\(/u);
    expect(
      `${appSource.replace(allowedImport, '')}\n${codecSource}\n${replyPolicySource}\n${loginProofSource}\n${operationSource}\n${requestIdSource}`,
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

function expectApiError(actual: unknown, expected: { code: string; message: string }): void {
  expect(actual).toEqual({ ...expected, requestId: expect.stringMatching(/\S/u) as unknown });
}

async function createNavigableAlpha(
  webAuthDeployment?: { origin: string; rpId: string },
  audience = AUDIENCE,
) {
  const repository = new MemoryTurns();
  const proof = await registeredProofConsumer(PRINCIPAL, repository);
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(16),
  });
  const conversation = new LocalRealTextAlphaConversation({
    turns: repository,
    childProfiles: proof.runtimeDatabase.childProfiles,
    asq3Reports: proof.runtimeDatabase.asq3Reports,
    healthExams: proof.runtimeDatabase.healthExams,
    growthJournals: proof.runtimeDatabase.childGrowthJournals,
    toys: proof.runtimeDatabase.toys,
    books: proof.runtimeDatabase.books,
    generationProvider: approvedAlphaProvider().provider,
  });
  const tlsApp = Fastify({
    logger: false,
    exposeHeadRoutes: false,
    rewriteUrl: rewritePilotApiUrl,
  });
  vi.spyOn(httpsHostBoundary, 'claimExactLocalPilotHttpsHost').mockReturnValueOnce(tlsApp);
  vi.spyOn(httpsHostBoundary, 'isExactLocalPilotTlsSocket').mockReturnValue(true);
  const app = await buildLocalPilotRealTextAlphaHttpsApp(
    {} as httpsHostBoundary.LocalPilotHttpsHost,
    {
      audience,
      proofConsumer: proof.consumer,
      sessionCodec,
      requestIdDeriver: requestIdDeriver(),
      runtimeDatabase: proof.runtimeDatabase,
      ...(webAuthDeployment && { webAuthDeployment }),
    },
    conversation,
    undefined,
    true,
  );

  return { app, sessionCodec };
}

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
    runtimeDatabase: proof.runtimeDatabase,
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
    growthJournals: proof.runtimeDatabase.childGrowthJournals,
    toys: proof.runtimeDatabase.toys,
    books: proof.runtimeDatabase.books,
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
    growthJournals: proof.runtimeDatabase.childGrowthJournals,
    toys: proof.runtimeDatabase.toys,
    books: proof.runtimeDatabase.books,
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
  return { app, profiles, repository, providerCalls: provider.calls };
}

async function createChildGrowthJournalHarness(
  principal: LocalPilotPrincipal,
  childGrowthJournals: MemoryChildGrowthJournals,
) {
  const repository = new MemoryTurns();
  const profiles = new MemoryChildProfiles();
  const asq3Reports = new MemoryAsq3Reports();
  const healthExams = new MemoryHealthExams();
  const proof = await registeredProofConsumer(
    principal,
    repository,
    profiles,
    asq3Reports,
    healthExams,
    childGrowthJournals,
  );
  const sessionCodec = new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience: AUDIENCE,
    now: () => new Date('2026-08-28T00:00:00.000Z'),
    entropy: (bytes) => new Uint8Array(bytes).fill(principal.memberId.endsWith('62') ? 66 : 67),
  });
  const app = await buildLocalPilotRealTextAlphaKernel(
    {
      audience: AUDIENCE,
      proofConsumer: proof.consumer,
      sessionCodec,
      requestIdDeriver: requestIdDeriver(),
      runtimeDatabase: proof.runtimeDatabase,
    },
    repository,
  );
  APP_PROOFS.set(app, proof.proof);
  return { app, childGrowthJournals, repository };
}

async function checkCaregiverReportAccess(
  harness: Pick<Awaited<ReturnType<typeof createAsq3Harness>>, 'app' | 'repository'>,
  collection: 'asq3-reports' | 'health-exams',
  payload: {
    source: { fileName: string; mimeType: string; dataBase64: string };
    report?: LocalPilotAsq3ReportData;
    exam?: LocalPilotHealthExamData;
    reviewedAgainstSource: true;
  },
) {
  const credentials = credentialsFrom(await login(harness.app));
  const headers = providerMutationHeaders(credentials);
  const authority = vi.spyOn(harness.repository, 'getActiveMemberAuthority');
  authority.mockResolvedValue({ role: 'caregiver', systemAdmin: false });
  const created = await harness.app.inject({
    method: 'POST',
    url: `/v1/${collection}`,
    headers: { ...headers, 'idempotency-key': IDEMPOTENCY_KEY },
    payload,
  });
  expect(created.statusCode).toBe(201);
  expect(created.json()).toMatchObject({
    canEdit: true,
    canConfirm: false,
    canDeactivate: false,
    canDelete: false,
    canReadSource: false,
    canCorrectWithSavedSource: false,
    canCorrectWithNewSource: true,
    canDiscardDraft: false,
    reports: [{ canPermanentlyDelete: false }],
  });
  const id = created.json<{ reports: Array<{ id: string }> }>().reports[0]!.id;
  const path = `/v1/${collection}/${id}`;
  const version = { expectedVersion: 1 };
  for (const response of [
    await harness.app.inject({ method: 'GET', url: path + '/source', headers }),
    await harness.app.inject({ method: 'POST', url: path + '/confirm', headers, payload: version }),
    await harness.app.inject({
      method: 'POST',
      url: path + '/deactivate',
      headers,
      payload: version,
    }),
    await harness.app.inject({ method: 'DELETE', url: path + '/draft', headers, payload: version }),
    await harness.app.inject({
      method: 'DELETE',
      url: path,
      headers,
      payload: { ...version, confirmPermanentDeletion: true },
    }),
  ])
    expect(response.statusCode).toBe(403);

  authority.mockResolvedValueOnce({ role: 'co_guardian', systemAdmin: false });
  const confirmed = await harness.app.inject({
    method: 'POST',
    url: path + '/confirm',
    headers,
    payload: version,
  });
  expect(confirmed.statusCode).toBe(200);

  const correction = payload.report
    ? { report: { ...payload.report, notes: '已重新核对。' } }
    : { exam: { ...payload.exam, assessment: '已重新核对。' } };
  const corrected = { ...correction, expectedVersion: 2, reviewedAgainstSource: true };
  const correctionHeaders = {
    ...headers,
    'idempotency-key': Buffer.alloc(32, 93).toString('base64url'),
  };
  const savedSource = await harness.app.inject({
    method: 'POST',
    url: path + '/corrections',
    headers: correctionHeaders,
    payload: corrected,
  });
  expect(savedSource.statusCode).toBe(403);
  const newSource = await harness.app.inject({
    method: 'POST',
    url: path + '/corrections',
    headers: correctionHeaders,
    payload: { ...corrected, source: { ...payload.source, fileName: 'correction.png' } },
  });
  expect(newSource.statusCode, newSource.body).toBe(201);
  const correctedDraft = newSource
    .json<{
      reports: Array<{
        id: string;
        version: number;
        correctedFromId: string | null;
        status: string;
      }>;
    }>()
    .reports.find((entry) => entry.correctedFromId === id);
  expect(correctedDraft).toMatchObject({ status: 'draft', version: 1 });
  if (!correctedDraft) throw new Error('expected a correction draft');
  authority.mockResolvedValue({ role: 'co_guardian', systemAdmin: false });
  const confirmUrl = `/v1/${collection}/${correctedDraft.id}/confirm`;
  const missingReview = await harness.app.inject({
    method: 'POST',
    url: confirmUrl,
    headers,
    payload: { expectedVersion: correctedDraft.version },
  });
  expect(missingReview.statusCode).toBe(400);
  const reviewed = await harness.app.inject({
    method: 'POST',
    url: confirmUrl,
    headers,
    payload: { expectedVersion: correctedDraft.version, reviewedCorrectionDiff: true },
  });
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  expect(reviewed.json<{ reports: unknown[] }>().reports).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id, isCurrent: false }),
      expect.objectContaining({ id: correctedDraft.id, status: 'confirmed', isCurrent: true }),
    ]),
  );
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
    growthJournals: proof.runtimeDatabase.childGrowthJournals,
    toys: proof.runtimeDatabase.toys,
    books: proof.runtimeDatabase.books,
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
  return { app, repository, asq3Reports, providerCalls: provider.calls };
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
    growthJournals: proof.runtimeDatabase.childGrowthJournals,
    toys: proof.runtimeDatabase.toys,
    books: proof.runtimeDatabase.books,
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
  return { app, repository, healthExams, providerCalls: provider.calls };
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
    growthJournals: proof.runtimeDatabase.childGrowthJournals,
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

function readPrivateTurnFrames(body: string) {
  return body
    .trim()
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('event: '))
    .map((chunk) => {
      const [event, data] = chunk.split('\n');
      return {
        name: event!.slice('event: '.length),
        data: JSON.parse(data!.slice('data: '.length)) as {
          requestId: string;
          conversationId: string;
          mode?: string;
          turn?: { requestId: string; reply: string; replayed: boolean };
        },
      };
    });
}

async function createProviderAdminHarness(
  principal: LocalPilotPrincipal,
  profiles = new MemoryChildProfiles(),
  ocrProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  repository = new MemoryTurns(),
  conversationStreamingEnabled = false,
) {
  const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-provider-admin-routes-')));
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
    const knowledgeCatalog = await openLocalAlphaKnowledgeSourceCatalog({
      root: join(temporaryRoot, 'knowledge-catalog'),
    });
    providerAdmin = new LocalAlphaProviderAdmin(
      vault,
      knowledgeCatalog,
      undefined,
      ocrProvider?.capabilities.execution ?? null,
    );
    const conversation = new LocalRealTextAlphaConversation({
      turns: repository,
      childProfiles: proof.runtimeDatabase.childProfiles,
      asq3Reports: proof.runtimeDatabase.asq3Reports,
      healthExams: proof.runtimeDatabase.healthExams,
      growthJournals: proof.runtimeDatabase.childGrowthJournals,
      toys: proof.runtimeDatabase.toys,
      books: proof.runtimeDatabase.books,
      generationProvider: providerAdmin,
      knowledgeProvider: providerAdmin,
      includeRecentProviderContext: false,
      now: () => new Date('2026-08-28T00:00:00.000Z'),
    });
    const app = await buildLocalPilotRealTextAlphaApp(
      {
        audience: AUDIENCE,
        ...(conversationStreamingEnabled && { conversationStreamingEnabled }),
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
    return {
      app,
      providerAdmin,
      knowledgeCatalog,
      repository,
      conversation,
      profiles,
      asq3Reports,
      runtimeDatabase: proof.runtimeDatabase,
    };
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

function fetchInputUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function approvedAlphaProvider(conclusion = '可以先共情，再给一个很小的收纳选择。') {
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
            conclusion,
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
      processing: RawDocumentRequest['processing'];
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
        processing: request.processing,
      }),
    );
    if (this.failure !== undefined) throw this.failure;
    return this.#resultFactory(request);
  }
}

function clientAsq3Table() {
  const title = '20个月ASQ-3信息汇总';
  const rows = [
    ['能区', '得分'],
    ['沟通', '60'],
    ['粗大动作', '55'],
    ['精细动作', '50'],
    ['解决问题', '45'],
    ['个人-社会', '40'],
  ];
  return {
    schemaVersion: '1',
    source: { mimeType: 'application/pdf', byteLength: 4096 },
    text: title,
    pages: [{ number: 1, width: 595, height: 842, unit: 'point' }],
    elements: [
      { id: 'heading', kind: 'text', role: 'title', text: title, confidence: 0.98, locations: [] },
      {
        id: 'score-table',
        kind: 'table',
        rowCount: rows.length,
        columnCount: 2,
        caption: null,
        locations: [],
        cells: rows.flatMap((values, row) =>
          values.map((text, column) => ({
            id: `cell-${row}-${column}`,
            row,
            column,
            rowSpan: 1,
            columnSpan: 1,
            text,
            rowHeader: row > 0 && column === 0,
            columnHeader: row === 0,
            rowSection: false,
            confidence: 0.98,
            locations: [
              {
                page: 1,
                bbox: [column * 0.4, (row + 1) * 0.1, column * 0.4 + 0.25, (row + 1) * 0.1 + 0.05],
              },
            ],
          })),
        ),
      },
    ],
  };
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

function asq3ChangedFields(
  previous: LocalPilotAsq3ReportData,
  next: LocalPilotAsq3ReportData,
): readonly LocalPilotAsq3ReportChangedField[] {
  const changed: LocalPilotAsq3ReportChangedField[] = [];
  if (previous.questionnaireIntervalMonths !== next.questionnaireIntervalMonths)
    changed.push('questionnaireIntervalMonths');
  if (previous.assessmentDate !== next.assessmentDate) changed.push('assessmentDate');
  for (const domain of [
    'communication',
    'grossMotor',
    'fineMotor',
    'problemSolving',
    'personalSocial',
  ] as const) {
    if (previous.domains[domain].score !== next.domains[domain].score)
      changed.push(`domains.${domain}.score`);
    if (previous.domains[domain].result !== next.domains[domain].result)
      changed.push(`domains.${domain}.result`);
  }
  if (previous.notes !== next.notes) changed.push('notes');
  return Object.freeze(changed);
}

function healthExamChangedFields(
  previous: LocalPilotHealthExamData,
  next: LocalPilotHealthExamData,
): readonly LocalPilotHealthExamChangedField[] {
  const changed: LocalPilotHealthExamChangedField[] = [];
  if (previous.examDate !== next.examDate) changed.push('examDate');
  if (previous.ageMonths !== next.ageMonths) changed.push('ageMonths');
  for (const measurement of [
    'heightCm',
    'weightKg',
    'headCircumferenceCm',
    'teethCount',
  ] as const) {
    if (previous.measurements[measurement] !== next.measurements[measurement])
      changed.push(`measurements.${measurement}`);
  }
  if (previous.assessment !== next.assessment) changed.push('assessment');
  if (previous.followUpDate !== next.followUpDate) changed.push('followUpDate');
  return Object.freeze(changed);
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

  async listCurrentConfirmed(
    input: ListLocalPilotAsq3ReportsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotAsq3Report[]> {
    return Object.freeze(
      (await this.list(input, signal)).filter(
        (entry) => entry.status === 'confirmed' && entry.isCurrent,
      ),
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
      lineageRootId: input.reportId,
      revisionNumber: 1,
      isCurrent: false,
      changedFields: Object.freeze([]),
      sourceChanged: false,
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

  async createCorrectionDraft(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      reportId: string;
      correctsReportId: string;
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
    const parent = this.#requiredEntry({
      principal: input.principal,
      reportId: input.correctsReportId,
      expectedVersion: input.expectedVersion,
    });
    if (parent.report.status !== 'confirmed' || !parent.report.isCurrent) {
      throw new LocalPilotAsq3ReportLineageError();
    }
    const effectiveSource =
      input.source ??
      Object.freeze({
        filename: parent.report.source.filename,
        mediaType: parent.report.source.mediaType,
        bytes: parent.bytes,
      });
    const replay = this.#entries.get(input.reportId);
    if (replay !== undefined) {
      const exactReplay =
        replay.householdId === input.principal.householdId &&
        replay.report.status === 'draft' &&
        replay.report.lineageRootId === parent.report.lineageRootId &&
        replay.report.correctsId === parent.report.reportId &&
        replay.report.revisionNumber > parent.report.revisionNumber &&
        !replay.report.isCurrent &&
        JSON.stringify(replay.report.report) === JSON.stringify(input.report) &&
        replay.report.source.filename === effectiveSource.filename &&
        replay.report.source.mediaType === effectiveSource.mediaType &&
        replay.report.source.byteSize === effectiveSource.bytes.byteLength &&
        replay.bytes.byteLength === effectiveSource.bytes.byteLength &&
        replay.bytes.every((byte, index) => byte === effectiveSource.bytes[index]);
      if (!exactReplay) throw new LocalPilotAsq3ReportVersionConflictError();
      return replay.report;
    }
    if (
      [...this.#entries.values()].some(
        ({ report }) =>
          report.correctsId === parent.report.reportId &&
          !(
            report.status === 'superseded' &&
            report.confirmedAt === undefined &&
            report.retirementReason === 'discarded_draft'
          ),
      )
    ) {
      throw new LocalPilotAsq3ReportLineageError();
    }
    const changedFields = asq3ChangedFields(parent.report.report, input.report);
    const sourceChanged =
      parent.bytes.byteLength !== effectiveSource.bytes.byteLength ||
      parent.bytes.some((byte, index) => byte !== effectiveSource.bytes[index]);
    if (changedFields.length === 0 && !sourceChanged) {
      throw new LocalPilotAsq3ReportLineageError();
    }
    const createdAt = this.#timestamp();
    const report = Object.freeze({
      reportId: input.reportId,
      lineageRootId: parent.report.lineageRootId,
      correctsId: parent.report.reportId,
      revisionNumber:
        Math.max(
          ...[...this.#entries.values()]
            .map(({ report }) => report)
            .filter(({ lineageRootId }) => lineageRootId === parent.report.lineageRootId)
            .map(({ revisionNumber }) => revisionNumber),
        ) + 1,
      isCurrent: false,
      changedFields,
      sourceChanged,
      version: 1,
      status: 'draft' as const,
      report: input.report,
      source:
        input.source === undefined
          ? parent.report.source
          : Object.freeze({
              filename: effectiveSource.filename,
              mediaType: effectiveSource.mediaType,
              byteSize: effectiveSource.bytes.byteLength,
            }),
      createdAt,
      updatedAt: createdAt,
    }) satisfies LocalPilotAsq3Report;
    this.#entries.set(
      report.reportId,
      Object.freeze({
        householdId: input.principal.householdId,
        report,
        bytes: new Uint8Array(effectiveSource.bytes),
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
    const parent =
      entry.report.correctsId === undefined
        ? undefined
        : this.#entries.get(entry.report.correctsId);
    const changedFields =
      parent === undefined
        ? entry.report.changedFields
        : asq3ChangedFields(parent.report.report, input.report);
    const sourceChanged =
      parent === undefined
        ? entry.report.sourceChanged
        : input.source === undefined
          ? entry.report.sourceChanged
          : true;
    if (parent !== undefined && changedFields.length === 0 && !sourceChanged) {
      throw new LocalPilotAsq3ReportLineageError();
    }
    const updatedAt = this.#timestamp();
    const report = Object.freeze({
      ...entry.report,
      version: entry.report.version + 1,
      changedFields,
      sourceChanged,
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
    if (
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId &&
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
    ) {
      throw new LocalPilotAsq3ReportAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    if (entry.report.status !== 'draft') throw new LocalPilotAsq3ReportVersionConflictError();
    if (entry.report.correctsId !== undefined) {
      const parent = this.#entries.get(entry.report.correctsId);
      if (
        parent === undefined ||
        parent.householdId !== input.principal.householdId ||
        parent.report.status !== 'confirmed' ||
        !parent.report.isCurrent
      ) {
        throw new LocalPilotAsq3ReportLineageError();
      }
      this.#replace(parent, Object.freeze({ ...parent.report, isCurrent: false }));
    }
    const confirmedAt = this.#timestamp();
    const report = Object.freeze({
      ...entry.report,
      version: entry.report.version + 1,
      status: 'confirmed' as const,
      isCurrent: true,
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
      isCurrent: false,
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
    if (
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId &&
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
    ) {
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
      isCurrent: false,
      updatedAt: retiredAt,
      retiredAt,
      retirementReason: 'deactivated_confirmed' as const,
    }) satisfies LocalPilotAsq3Report;
    this.#replace(entry, report);
    return report;
  }

  async deleteReport(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<void> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotAsq3ReportAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    const discardedCorrection =
      entry.report.correctsId !== undefined &&
      entry.report.status === 'superseded' &&
      entry.report.confirmedAt === undefined &&
      entry.report.retirementReason === 'discarded_draft';
    if (
      [...this.#entries.values()].some(({ report }) => report.correctsId === input.reportId) ||
      (entry.report.correctsId !== undefined && !discardedCorrection)
    ) {
      throw new LocalPilotAsq3ReportLineageError();
    }
    this.#entries.delete(input.reportId);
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

  async listCurrentConfirmed(
    input: ListLocalPilotHealthExamsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotHealthExam[]> {
    return Object.freeze(
      (await this.list(input, signal)).filter(
        (entry) => entry.status === 'confirmed' && entry.isCurrent,
      ),
    );
  }

  async getConfirmedExact(
    input: Readonly<{ principal: LocalPilotPrincipal; examId: string; version: number }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam | undefined> {
    signal?.throwIfAborted();
    const entry = this.#entries.get(input.examId);
    return entry !== undefined &&
      entry.householdId === input.principal.householdId &&
      entry.exam.status === 'confirmed' &&
      entry.exam.version === input.version
      ? entry.exam
      : undefined;
  }

  async getLatestConfirmed(
    principal: LocalPilotPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam | undefined> {
    signal?.throwIfAborted();
    return (await this.list({ principal }, signal))
      .filter((entry) => entry.status === 'confirmed' && entry.isCurrent)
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
      lineageRootId: input.examId,
      revisionNumber: 1,
      isCurrent: false,
      changedFields: Object.freeze([]),
      sourceChanged: false,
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

  async createCorrectionDraft(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      examId: string;
      correctsExamId: string;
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
    const parent = this.#requiredEntry({
      principal: input.principal,
      examId: input.correctsExamId,
      expectedVersion: input.expectedVersion,
    });
    if (parent.exam.status !== 'confirmed' || !parent.exam.isCurrent) {
      throw new LocalPilotHealthExamLineageError();
    }
    const effectiveSource =
      input.source ??
      Object.freeze({
        filename: parent.exam.source.filename,
        mediaType: parent.exam.source.mediaType,
        bytes: parent.bytes,
      });
    const replay = this.#entries.get(input.examId);
    if (replay !== undefined) {
      const exactReplay =
        replay.householdId === input.principal.householdId &&
        replay.exam.status === 'draft' &&
        replay.exam.lineageRootId === parent.exam.lineageRootId &&
        replay.exam.correctsId === parent.exam.examId &&
        replay.exam.revisionNumber > parent.exam.revisionNumber &&
        !replay.exam.isCurrent &&
        JSON.stringify(replay.exam.exam) === JSON.stringify(input.exam) &&
        replay.exam.source.filename === effectiveSource.filename &&
        replay.exam.source.mediaType === effectiveSource.mediaType &&
        replay.exam.source.byteSize === effectiveSource.bytes.byteLength &&
        replay.bytes.byteLength === effectiveSource.bytes.byteLength &&
        replay.bytes.every((byte, index) => byte === effectiveSource.bytes[index]);
      if (!exactReplay) throw new LocalPilotHealthExamVersionConflictError();
      return replay.exam;
    }
    if (
      [...this.#entries.values()].some(
        ({ exam }) =>
          exam.correctsId === parent.exam.examId &&
          !(
            exam.status === 'superseded' &&
            exam.confirmedAt === undefined &&
            exam.retirementReason === 'discarded_draft'
          ),
      )
    ) {
      throw new LocalPilotHealthExamLineageError();
    }
    const changedFields = healthExamChangedFields(parent.exam.exam, input.exam);
    const sourceChanged =
      parent.bytes.byteLength !== effectiveSource.bytes.byteLength ||
      parent.bytes.some((byte, index) => byte !== effectiveSource.bytes[index]);
    if (changedFields.length === 0 && !sourceChanged) {
      throw new LocalPilotHealthExamLineageError();
    }
    const createdAt = this.#timestamp();
    const exam = Object.freeze({
      examId: input.examId,
      lineageRootId: parent.exam.lineageRootId,
      correctsId: parent.exam.examId,
      revisionNumber:
        Math.max(
          ...[...this.#entries.values()]
            .map(({ exam }) => exam)
            .filter(({ lineageRootId }) => lineageRootId === parent.exam.lineageRootId)
            .map(({ revisionNumber }) => revisionNumber),
        ) + 1,
      isCurrent: false,
      changedFields,
      sourceChanged,
      schemaId: 'child-health-exam/v1' as const,
      version: 1,
      status: 'draft' as const,
      exam: input.exam,
      source:
        input.source === undefined
          ? parent.exam.source
          : Object.freeze({
              filename: effectiveSource.filename,
              mediaType: effectiveSource.mediaType,
              byteSize: effectiveSource.bytes.byteLength,
            }),
      createdAt,
      updatedAt: createdAt,
    }) satisfies LocalPilotHealthExam;
    this.#entries.set(
      exam.examId,
      Object.freeze({
        householdId: input.principal.householdId,
        exam,
        bytes: new Uint8Array(effectiveSource.bytes),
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
    const parent =
      entry.exam.correctsId === undefined ? undefined : this.#entries.get(entry.exam.correctsId);
    const changedFields =
      parent === undefined
        ? entry.exam.changedFields
        : healthExamChangedFields(parent.exam.exam, input.exam);
    const sourceChanged =
      parent === undefined
        ? entry.exam.sourceChanged
        : input.source === undefined
          ? entry.exam.sourceChanged
          : true;
    if (parent !== undefined && changedFields.length === 0 && !sourceChanged) {
      throw new LocalPilotHealthExamLineageError();
    }
    const updated = Object.freeze({
      ...entry.exam,
      version: entry.exam.version + 1,
      changedFields,
      sourceChanged,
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
    if (
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId &&
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
    ) {
      throw new LocalPilotHealthExamAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    if (entry.exam.status !== 'draft') throw new LocalPilotHealthExamVersionConflictError();
    if (entry.exam.correctsId !== undefined) {
      const parent = this.#entries.get(entry.exam.correctsId);
      if (
        parent === undefined ||
        parent.householdId !== input.principal.householdId ||
        parent.exam.status !== 'confirmed' ||
        !parent.exam.isCurrent
      ) {
        throw new LocalPilotHealthExamLineageError();
      }
      this.#replace(parent, Object.freeze({ ...parent.exam, isCurrent: false }), parent.bytes);
    }
    const confirmedAt = this.#timestamp();
    const confirmed = Object.freeze({
      ...entry.exam,
      version: entry.exam.version + 1,
      status: 'confirmed' as const,
      isCurrent: true,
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
      isCurrent: false,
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
    if (
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId &&
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
    ) {
      throw new LocalPilotHealthExamAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    if (entry.exam.status !== 'confirmed') throw new LocalPilotHealthExamVersionConflictError();
    const retiredAt = this.#timestamp();
    const deactivated = Object.freeze({
      ...entry.exam,
      version: entry.exam.version + 1,
      status: 'superseded' as const,
      isCurrent: false,
      updatedAt: retiredAt,
      retiredAt,
      retirementReason: 'deactivated_confirmed' as const,
    }) satisfies LocalPilotHealthExam;
    this.#replace(entry, deactivated, entry.bytes);
    return deactivated;
  }

  async deleteExam(input: LocalPilotHealthExamLifecycleInput, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      throw new LocalPilotHealthExamAuthorityError();
    }
    const entry = this.#requiredEntry(input);
    const discardedCorrection =
      entry.exam.correctsId !== undefined &&
      entry.exam.status === 'superseded' &&
      entry.exam.confirmedAt === undefined &&
      entry.exam.retirementReason === 'discarded_draft';
    if (
      [...this.#entries.values()].some(({ exam }) => exam.correctsId === input.examId) ||
      (entry.exam.correctsId !== undefined && !discardedCorrection)
    ) {
      throw new LocalPilotHealthExamLineageError();
    }
    this.#entries.delete(input.examId);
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

class MemoryChildGrowthJournals {
  failure: Error | undefined;
  readonly listCalls: Array<Readonly<Record<string, unknown>>> = [];
  readonly signals: Array<AbortSignal | undefined> = [];
  #clock = 0;
  readonly #entries = new Map<
    string,
    Readonly<{
      householdId: string;
      idempotencyKey: string;
      record: LocalPilotChildGrowthJournal;
    }>
  >();

  async list(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      status?: 'active' | 'archived';
      from?: string;
      to?: string;
      cursor?: string;
      limit?: number;
    }>,
    signal?: AbortSignal,
  ): Promise<Readonly<{ items: readonly LocalPilotChildGrowthJournal[]; nextCursor?: string }>> {
    this.#before(input, signal);
    this.listCalls.push(Object.freeze({ ...input }));
    const records = [...this.#entries.values()]
      .filter(
        (entry) =>
          entry.householdId === input.principal.householdId &&
          (input.status === undefined || entry.record.status === input.status) &&
          (input.from === undefined || entry.record.journal.observedAt >= input.from) &&
          (input.to === undefined || entry.record.journal.observedAt <= input.to),
      )
      .map((entry) => entry.record)
      .sort(
        (left, right) =>
          right.journal.observedAt.localeCompare(left.journal.observedAt) ||
          right.createdAt.localeCompare(left.createdAt) ||
          right.journalId.localeCompare(left.journalId),
      );
    const offset = input.cursor === undefined ? 0 : Number(input.cursor);
    const start = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
    const limit = input.limit ?? 20;
    const items = Object.freeze(records.slice(start, start + limit));
    return Object.freeze({
      items,
      ...(start + items.length < records.length
        ? { nextCursor: String(start + items.length) }
        : {}),
    });
  }

  async get(
    input: Readonly<{ principal: LocalPilotPrincipal; journalId: string }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal | undefined> {
    this.#before(input, signal);
    const entry = this.#entries.get(input.journalId);
    return entry?.householdId === input.principal.householdId ? entry.record : undefined;
  }

  async getLatestActive(
    principal: LocalPilotPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal | undefined> {
    const page = await this.list({ principal, status: 'active', limit: 1 }, signal);
    return page.items[0];
  }

  async readAssistantContext(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      filter: 'all' | 'interest' | 'routine';
      limit: number;
    }>,
    signal?: AbortSignal,
  ) {
    const page = await this.list(
      { principal: input.principal, status: 'active', limit: input.limit },
      signal,
    );
    return Object.freeze({
      filter: input.filter,
      journals: Object.freeze(
        page.items
          .filter(
            (record) =>
              input.filter === 'all' ||
              (input.filter === 'interest'
                ? record.journal.interests.length > 0
                : record.journal.routineNotes.length > 0),
          )
          .slice(0, input.limit)
          .map((record) =>
            Object.freeze({
              journalId: record.journalId,
              version: record.version,
              observedOn: record.journal.observedAt,
              interestsCount: record.journal.interests.length,
              hasRoutineNotes: record.journal.routineNotes.length > 0,
            }),
          ),
      ),
    });
  }

  async getActiveExact(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      journalId: string;
      version: number;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal | undefined> {
    const record = await this.get(input, signal);
    return record?.status === 'active' && record.version === input.version ? record : undefined;
  }

  async create(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      journalId: string;
      idempotencyKey: string;
      journal: LocalPilotChildGrowthJournalData;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    this.#before(input, signal);
    const existing = this.#entries.get(input.journalId);
    if (existing !== undefined) {
      if (
        existing.householdId !== input.principal.householdId ||
        existing.idempotencyKey !== input.idempotencyKey ||
        JSON.stringify(existing.record.journal) !== JSON.stringify(input.journal)
      ) {
        throw new LocalPilotChildGrowthJournalVersionConflictError();
      }
      return existing.record;
    }
    const timestamp = this.#timestamp();
    const record = Object.freeze({
      journalId: input.journalId,
      version: 1,
      status: 'active' as const,
      journal: this.#journal(input.journal),
      createdAt: timestamp,
      updatedAt: timestamp,
    }) satisfies LocalPilotChildGrowthJournal;
    this.#entries.set(
      input.journalId,
      Object.freeze({
        householdId: input.principal.householdId,
        idempotencyKey: input.idempotencyKey,
        record,
      }),
    );
    return record;
  }

  async update(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      journalId: string;
      expectedVersion: number;
      journal: LocalPilotChildGrowthJournalData;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    this.#before(input, signal);
    const entry = this.#required(input);
    if (entry.record.status !== 'active') {
      throw new LocalPilotChildGrowthJournalVersionConflictError();
    }
    const updated = Object.freeze({
      ...entry.record,
      version: entry.record.version + 1,
      journal: this.#journal(input.journal),
      updatedAt: this.#timestamp(),
    }) satisfies LocalPilotChildGrowthJournal;
    this.#replace(entry, updated);
    return updated;
  }

  async archive(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      journalId: string;
      expectedVersion: number;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    this.#before(input, signal);
    const entry = this.#required(input);
    if (entry.record.status !== 'active') {
      throw new LocalPilotChildGrowthJournalVersionConflictError();
    }
    const timestamp = this.#timestamp();
    const archived = Object.freeze({
      ...entry.record,
      version: entry.record.version + 1,
      status: 'archived' as const,
      updatedAt: timestamp,
      archivedAt: timestamp,
    }) satisfies LocalPilotChildGrowthJournal;
    this.#replace(entry, archived);
    return archived;
  }

  async restore(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      journalId: string;
      expectedVersion: number;
    }>,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    this.#before(input, signal);
    const entry = this.#required(input);
    if (entry.record.status !== 'archived') {
      throw new LocalPilotChildGrowthJournalVersionConflictError();
    }
    const restored = Object.freeze({
      journalId: entry.record.journalId,
      version: entry.record.version + 1,
      status: 'active' as const,
      journal: entry.record.journal,
      createdAt: entry.record.createdAt,
      updatedAt: this.#timestamp(),
    }) satisfies LocalPilotChildGrowthJournal;
    this.#replace(entry, restored);
    return restored;
  }

  async deleteJournal(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      journalId: string;
      expectedVersion: number;
      confirmPermanentDeletion: true;
    }>,
    signal?: AbortSignal,
  ): Promise<void> {
    this.#before(input, signal);
    this.#required(input);
    if (input.confirmPermanentDeletion !== true) {
      throw new LocalPilotChildGrowthJournalValidationError();
    }
    this.#entries.delete(input.journalId);
  }

  #before(input: Readonly<{ principal: LocalPilotPrincipal }>, signal?: AbortSignal): void {
    this.signals.push(signal);
    signal?.throwIfAborted();
    if (this.failure !== undefined) throw this.failure;
    if (typeof input.principal !== 'object' || input.principal === null) {
      throw new LocalPilotChildGrowthJournalAuthorityError();
    }
  }

  #required(
    input: Readonly<{
      principal: LocalPilotPrincipal;
      journalId: string;
      expectedVersion: number;
    }>,
  ) {
    const entry = this.#entries.get(input.journalId);
    if (entry === undefined || entry.householdId !== input.principal.householdId) {
      throw new LocalPilotChildGrowthJournalNotFoundError();
    }
    if (entry.record.version !== input.expectedVersion) {
      throw new LocalPilotChildGrowthJournalVersionConflictError();
    }
    return entry;
  }

  #replace(
    entry: Readonly<{
      householdId: string;
      idempotencyKey: string;
      record: LocalPilotChildGrowthJournal;
    }>,
    record: LocalPilotChildGrowthJournal,
  ): void {
    this.#entries.set(
      record.journalId,
      Object.freeze({
        householdId: entry.householdId,
        idempotencyKey: entry.idempotencyKey,
        record,
      }),
    );
  }

  #journal(journal: LocalPilotChildGrowthJournalData): LocalPilotChildGrowthJournalData {
    return Object.freeze({
      observedAt: journal.observedAt,
      interests: Object.freeze([...journal.interests]),
      routineNotes: journal.routineNotes,
    });
  }

  #timestamp(): string {
    this.#clock += 1;
    return new Date(Date.UTC(2026, 7, 28, 0, 4, this.#clock)).toISOString();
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
      profile: Object.freeze(
        'observedAt' in input.profile
          ? {
              nickname: input.profile.nickname,
              birthDate: input.profile.birthDate,
              observedAt: input.profile.observedAt,
              interests: Object.freeze([...input.profile.interests]),
              routineNotes: input.profile.routineNotes,
            }
          : {
              nickname: input.profile.nickname,
              birthDate: input.profile.birthDate,
            },
      ),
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
    if (
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId &&
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
    ) {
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
    if (
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId &&
      input.principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
    ) {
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
  readonly conversationGetInputs: GetLocalPilotConversationInput[] = [];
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
      growthJournalContext: null,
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

  async getActiveMemberAuthority(
    principal: LocalPilotPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalPilotMemberAuthority | undefined> {
    signal?.throwIfAborted();
    if (!this.#active) return undefined;
    if (principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId) {
      return { role: 'primary_guardian' as const, systemAdmin: false };
    }
    if (principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId) {
      return { role: 'co_guardian' as const, systemAdmin: true };
    }
    return undefined;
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
    this.conversationGetInputs.push(input);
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
      growthJournalContext: input.growthJournalContext ?? null,
      childResourceContext: input.childResourceContext ?? null,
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

function resourcePhotoPngFixture(
  ancillary: readonly Readonly<{ type: string; data: Uint8Array }>[] = [],
  imageDataBytes = 1,
): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks = [
    resourcePhotoPngChunk('IHDR', ihdr),
    ...ancillary.map(({ type, data }) => resourcePhotoPngChunk(type, data)),
    resourcePhotoPngChunk('IDAT', Buffer.alloc(imageDataBytes)),
    resourcePhotoPngChunk('IEND', Buffer.alloc(0)),
  ];
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks]);
}

function resourcePhotoPngChunk(type: string, data: Uint8Array): Buffer {
  const result = Buffer.alloc(12 + data.byteLength);
  result.writeUInt32BE(data.byteLength, 0);
  result.write(type, 4, 4, 'ascii');
  result.set(data, 8);
  // The sanitizer does not alter retained chunks, so production CRCs remain
  // valid. Test fixtures use a zero CRC because no image decoder is invoked.
  return result;
}

function resourcePhotoJpegFixture(
  segments: readonly Readonly<{ marker: number; data: Uint8Array }>[] = [],
): Buffer {
  const segment = (marker: number, data: Uint8Array): Buffer => {
    const result = Buffer.alloc(4 + data.byteLength);
    result[0] = 0xff;
    result[1] = marker;
    result.writeUInt16BE(data.byteLength + 2, 2);
    result.set(data, 4);
    return result;
  };
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0', 'latin1')),
    ...segments.map(({ marker, data }) => segment(marker, data)),
    segment(0xda, Buffer.alloc(0)),
    Buffer.from([0x01, 0x02, 0xff, 0x00, 0x03, 0xff, 0xd9]),
  ]);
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
  childGrowthJournals = new MemoryChildGrowthJournals(),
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
  const runtimeDatabase = testRuntimeDatabase(
    turns,
    childProfiles,
    asq3Reports,
    healthExams,
    childGrowthJournals,
  );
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
  childGrowthJournals = new MemoryChildGrowthJournals(),
): LocalPilotRuntimeDatabaseBundle {
  return new (
    LocalPilotRuntimeDatabaseBundle as unknown as new (
      turns: LocalPilotTurnRepositoryPort,
      childProfiles: MemoryChildProfiles,
      asq3Reports: MemoryAsq3Reports,
      healthExams: MemoryHealthExams,
      childGrowthJournals: MemoryChildGrowthJournals,
    ) => LocalPilotRuntimeDatabaseBundle
  )(turns, childProfiles, asq3Reports, healthExams, childGrowthJournals);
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
