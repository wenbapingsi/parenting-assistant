import { execFile } from 'node:child_process';
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  isLocalRealTextPilotSecretFiles,
  parseServerConfig,
  KmsEnvelopeKeyProvider,
  loadLocalRealTextPilotSecretFiles,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  LOCAL_PILOT_SYNTHETIC_TURN_CORPUS,
} from '@parenting-assistant/config';
import {
  NodeAes256GcmKeyringFieldProtector,
  type LocalPilotHouseholdDeletionResult,
  type LocalPilotLoginProofRecord,
  type LocalPilotTurn,
  type StoreLocalPilotTurnInput,
} from '@parenting-assistant/db';

import { SyntheticEnvelopeKms } from '../../../packages/config/src/kms-envelope.test-support.js';
import { createPilotFieldProtector } from './field-protector-composition.js';
import {
  LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY,
  LocalPilotLocalReplyPolicy,
} from './local-reply-policy.js';
import {
  HmacLocalPilotLoginProofCodec,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';
import {
  createExactLocalPilotHttpsHost,
  claimExactLocalPilotSyntheticHttpsHost,
} from './synthetic-https-host.js';
import { buildExactLocalPilotSyntheticHttpsApp } from './synthetic-https-composition.js';

type RuntimeFactoryOptions = Readonly<{
  databaseUrl: string;
  coordinates: unknown;
  deployment: unknown;
  fieldProtector: NodeAes256GcmKeyringFieldProtector;
  replyPolicy: LocalPilotLocalReplyPolicy;
}>;

const tlsMocks = vi.hoisted(() => {
  const active = new WeakSet<object>();
  const consume =
    vi.fn<
      (
        record: LocalPilotLoginProofRecord,
        signal?: AbortSignal,
      ) => Promise<Readonly<{ householdId: string; memberId: string; memberVersion: number }>>
    >();
  const createDatabase = vi.fn<(options: RuntimeFactoryOptions) => Promise<unknown>>();
  const issue = vi.fn(async () => true);
  const dispose = vi.fn();
  let turns: unknown;

  class ExactTestRuntimeDatabase {
    readonly turns: unknown;
    readonly protector: { dispose(): void };

    constructor(options: RuntimeFactoryOptions) {
      this.turns = turns;
      this.protector = options.fieldProtector;
      active.add(this);
      Object.freeze(this);
    }

    async consumeLoginProof(record: LocalPilotLoginProofRecord, signal?: AbortSignal) {
      return await consume(record, signal);
    }

    async requestHouseholdDeletion(
      input: Readonly<{
        principal: Readonly<{ householdId: string; memberId: string }>;
        requestId: string;
      }>,
      signal?: AbortSignal,
    ) {
      const deletionPort = turns as {
        requestHouseholdDeletion(
          value: Readonly<{
            principal: Readonly<{ householdId: string; memberId: string }>;
            requestId: string;
          }>,
          operationSignal?: AbortSignal,
        ): Promise<LocalPilotHouseholdDeletionResult>;
      };
      return await deletionPort.requestHouseholdDeletion(input, signal);
    }

    async dispose(): Promise<void> {
      if (!active.delete(this)) return;
      dispose();
      this.protector.dispose();
    }

    static isRuntimeInstance(value: unknown): boolean {
      return typeof value === 'object' && value !== null && active.has(value);
    }
  }

  return {
    ExactTestRuntimeDatabase,
    active,
    consume,
    createDatabase,
    dispose,
    issue,
    setTurns(value: unknown) {
      turns = value;
    },
  };
});

vi.mock('@parenting-assistant/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLocalPilotRuntimeDatabaseBundle: tlsMocks.createDatabase,
    issueLocalPilotLoginProof: tlsMocks.issue,
    LocalPilotRuntimeDatabaseBundle: tlsMocks.ExactTestRuntimeDatabase,
  };
});

const execFileAsync = promisify(execFile);
const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const HUSBAND = Object.freeze({
  householdId: PROFILE.principals.householdId,
  memberId: PROFILE.principals.husbandMemberId,
});
const OUTSIDER = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000099',
  memberId: '00000000-0000-7000-8000-000000000098',
});
const IDEMPOTENCY_KEY = Buffer.alloc(32, 77).toString('base64url');
const DELETION_IDEMPOTENCY_KEY = Buffer.alloc(32, 80).toString('base64url');
const FIXED_CREATED_AT = '2026-08-28T00:00:00.000Z';
const FIXED_STOPPED_AT = '2026-08-28T00:00:02.000Z';

let temporaryRoots: string[] = [];

beforeAll(() => {
  if (PROFILE.listen.port !== 3443) throw new Error('Synthetic socket test port drifted');
});

afterAll(async () => {
  for (const root of temporaryRoots) {
    await rm(root, { recursive: true, force: false });
  }
  temporaryRoots = [];
});

beforeEach(() => {
  tlsMocks.consume.mockReset().mockImplementation(async (record: LocalPilotLoginProofRecord) => ({
    householdId: record.householdId,
    memberId: record.memberId,
    memberVersion: record.memberVersion,
  }));
  tlsMocks.dispose.mockReset();
  tlsMocks.issue.mockClear();
  tlsMocks.createDatabase.mockReset().mockImplementation(async (options: RuntimeFactoryOptions) => {
    return new tlsMocks.ExactTestRuntimeDatabase(options);
  });
});

const SYNTHETIC_SOCKET_SUITE = 'exact synthetic HTTPS composition over a real TLS loopback socket';

describe(SYNTHETIC_SOCKET_SUITE, { concurrent: false }, () => {
  it('admits only the fixed corpus/principals, rejects contaminated output, and force-closes active work', async () => {
    const turns = new SyntheticTurns();
    tlsMocks.setTurns(turns);
    const secretRoot = await exactSecretRoot('valid', true);
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot });
    const ca = Buffer.from(secrets.tlsCertificate);
    const proofIssuer = new HmacLocalPilotLoginProofCodec({
      signingKey: secrets.proofSigningKey,
    });
    const legacySessionIssuer = new HmacLocalPilotSessionCodec({
      signingKey: secrets.sessionSigningKey,
      audience: PROFILE.audience,
    });
    const husbandProof = await registeredProof(proofIssuer, HUSBAND);
    const outsiderProof = await registeredProof(proofIssuer, OUTSIDER);
    const outsiderSession = legacySessionIssuer.issue(OUTSIDER);
    proofIssuer.dispose();
    legacySessionIssuer.dispose();
    let sourceDisposedAtDatabaseStart = false;
    tlsMocks.createDatabase.mockImplementationOnce(async (options: RuntimeFactoryOptions) => {
      sourceDisposedAtDatabaseStart = !isLocalRealTextPilotSecretFiles(secrets);
      return new tlsMocks.ExactTestRuntimeDatabase(options);
    });
    const sessionAuthenticate = vi.spyOn(HmacLocalPilotSessionCodec.prototype, 'authenticate');
    const requestIdDerive = vi.spyOn(HmacLocalPilotRequestIdDeriver.prototype, 'derive');
    const replyPolicy = vi.spyOn(LocalPilotLocalReplyPolicy.prototype, 'evaluate');
    const protect = vi.spyOn(NodeAes256GcmKeyringFieldProtector.prototype, 'protectString');
    let app: FastifyInstance | undefined;
    try {
      app = await buildExactLocalPilotSyntheticHttpsApp(secrets);
      expect(isLocalRealTextPilotSecretFiles(secrets)).toBe(false);
      expect(sourceDisposedAtDatabaseStart).toBe(true);
      const databaseOptions = tlsMocks.createDatabase.mock.calls[0]?.[0];
      expect(databaseOptions).toMatchObject({
        databaseUrl:
          'postgresql://parenting_pilot_synthetic_runtime_v1:runtime-secret@postgresql:5432/parenting_pilot_synthetic_v1',
        coordinates: {
          issuerRole: 'parenting_pilot_synthetic_issuer_v1',
          maintenanceRole: 'parenting_pilot_synthetic_maintenance_v1',
          runtimeRole: 'parenting_pilot_synthetic_runtime_v1',
          schemaName: 'local_pilot_synthetic_v1',
        },
        deployment: PROFILE.deployment,
      });
      expect(databaseOptions?.fieldProtector).toBeInstanceOf(NodeAes256GcmKeyringFieldProtector);
      expect(databaseOptions?.replyPolicy).toBeInstanceOf(LocalPilotLocalReplyPolicy);
      await app.listen({ host: '127.0.0.1', port: PROFILE.listen.port });

      const readiness = await request(ca, 'GET', PROFILE.readinessPath);
      expect(readiness).toMatchObject({
        statusCode: 200,
        tlsProtocol: 'TLSv1.3',
        body: JSON.stringify({
          profile: 'local-pilot-synthetic-https-v1',
          status: 'synthetic_only',
          acceptsFamilyData: false,
        }),
      });
      for (const path of [
        '/v1/synthetic-readiness',
        PROFILE.audience + PROFILE.readinessPath,
        PROFILE.audience + '/v1/synthetic-readiness',
      ]) {
        const equivalent = await request(ca, 'GET', path);
        expect(equivalent.statusCode).toBe(readiness.statusCode);
        expect(equivalent.body).toBe(readiness.body);
      }
      await expect(
        request(ca, 'GET', PROFILE.readinessPath, { tlsVersion: 'TLSv1.2' }),
      ).rejects.toThrow();

      const baseline = counters(turns, {
        sessionAuthenticate,
        requestIdDerive,
        replyPolicy,
        protect,
      });
      for (const rejected of [
        { body: { text: '这是真实家庭文字。' }, contentType: 'application/json' },
        {
          body: { text: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text },
          contentType: 'application/json; charset=utf-8',
        },
        {
          body: { text: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text, extra: true },
          contentType: 'application/json',
        },
      ]) {
        const response = await request(ca, 'POST', '/pilot/v1/private-turns', {
          body: JSON.stringify(rejected.body),
          contentType: rejected.contentType,
        });
        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body)).toEqual({
          code: 'invalid_request',
          message: 'Request rejected',
          requestId: expect.stringMatching(/\S/u) as unknown,
        });
      }
      expect(
        counters(turns, { sessionAuthenticate, requestIdDerive, replyPolicy, protect }),
      ).toEqual(baseline);
      expect(tlsMocks.consume).toHaveBeenCalledTimes(0);

      const outsiderLogin = await request(ca, 'POST', '/pilot/v1/auth/sessions', {
        body: JSON.stringify({ proof: outsiderProof }),
      });
      expect(outsiderLogin.statusCode).toBe(401);
      expect(outsiderLogin.headers['set-cookie']).toBeUndefined();
      expect(tlsMocks.consume).toHaveBeenCalledTimes(1);

      const outsiderCookie = `__Host-pa_pilot_session=${outsiderSession.sessionToken}`;
      const outsiderPostBaseline = turns.storeCalls.length;
      const outsiderPost = await request(ca, 'POST', '/pilot/v1/private-turns', {
        body: JSON.stringify({ text: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text }),
        cookie: outsiderCookie,
        csrf: outsiderSession.csrfToken,
        idempotencyKey: IDEMPOTENCY_KEY,
      });
      expect(outsiderPost.statusCode).toBe(401);
      expect(turns.storeCalls).toHaveLength(outsiderPostBaseline);
      const outsiderGet = await request(
        ca,
        'GET',
        '/pilot/v1/private-turns/00000000-0000-7000-8000-000000000077',
        { cookie: outsiderCookie },
      );
      expect(outsiderGet.statusCode).toBe(401);
      expect(turns.findCalls).toHaveLength(0);

      const login = await request(ca, 'POST', '/pilot/v1/auth/sessions', {
        body: JSON.stringify({ proof: husbandProof }),
      });
      expect(login.statusCode).toBe(201);
      const credentials = credentialsFrom(login);

      turns.nextReply = '污染的回复，不得返回。';
      const contaminatedStore = await postFixture(ca, credentials);
      expect(contaminatedStore.statusCode).toBe(503);
      expect(contaminatedStore.body).not.toContain('污染');
      turns.nextReply = LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY;

      const created = await postFixture(
        ca,
        credentials,
        Buffer.alloc(32, 78).toString('base64url'),
      );
      expect(created.statusCode).toBe(201);
      const requestId = JSON.parse(created.body) as { requestId: string };
      const stored = turns.turns.get(requestId.requestId);
      if (stored === undefined) throw new Error('Expected stored synthetic turn');
      turns.turns.set(requestId.requestId, Object.freeze({ ...stored, reply: '污染的拉取回复。' }));
      const contaminatedPull = await request(
        ca,
        'GET',
        `/pilot/v1/private-turns/${requestId.requestId}`,
        { cookie: credentials.cookie },
      );
      expect(contaminatedPull.statusCode).toBe(503);
      expect(contaminatedPull.body).not.toContain('污染');

      turns.turns.set(requestId.requestId, stored);
      const pulled = await request(ca, 'GET', `/pilot/v1/private-turns/${requestId.requestId}`, {
        cookie: credentials.cookie,
      });
      expect(pulled.statusCode).toBe(200);
      expect(JSON.parse(pulled.body)).toMatchObject({
        request: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text,
        reply: LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY,
      });

      turns.blockNextStore = true;
      const active = postFixture(ca, credentials, Buffer.alloc(32, 79).toString('base64url'));
      await turns.storeStarted;
      const closing = app.close();
      await expect(active).rejects.toThrow();
      await expect(closing).resolves.toBeUndefined();
      expect(turns.abortedStores).toBe(1);
      expect(tlsMocks.dispose).toHaveBeenCalledTimes(1);
      await expect(request(ca, 'GET', PROFILE.readinessPath)).rejects.toThrow();
      app = undefined;
    } finally {
      await app?.close().catch(() => undefined);
      sessionAuthenticate.mockRestore();
      requestIdDerive.mockRestore();
      replyPolicy.mockRestore();
      protect.mockRestore();
      ca.fill(0);
    }
  }, 15_000);

  it('reads pre-provider PAF2 and preserves fingerprints across file, KMS startup and file rollback', async () => {
    // Captured with the pre-E1 field protector, when synthetic_old was the write key.
    const historical = Buffer.from(
      'UEFGMg1zeW50aGV0aWNfb2xkYiY5nz-M2c_n6meWbbe5CAEj9eqrBaDiilzHOe8ee8QfsDJMt2IKzlfB-BaFng',
      'base64url',
    );
    const fingerprint = '40b309a7aac41573f2142a2b4bd08c4663973b5216a523f9bcab09a8512f273d';
    const text = 'E1 synthetic field';
    const context = {
      purpose: 'synthetic-report:v1',
      recordId: 'fixture-01',
      fieldName: 'summary',
    };
    const keyring = JSON.stringify({
      activeKeyId: 'synthetic_enc',
      fingerprintKeyId: 'synthetic_fp',
      keys: [
        { keyId: 'synthetic_old', masterKey: Buffer.alloc(32, 60).toString('base64url') },
        { keyId: 'synthetic_enc', masterKey: Buffer.alloc(32, 61).toString('base64url') },
        { keyId: 'synthetic_fp', masterKey: Buffer.alloc(32, 59).toString('base64url') },
      ],
    });
    const secretRoot = await exactSecretRoot('key-provider', true, keyring);
    const keyFile = join(secretRoot, 'paf2-keyring.json');
    async function fileProtector() {
      const bundle = await loadLocalRealTextPilotSecretFiles({ secretRoot });
      try {
        return createPilotFieldProtector(bundle.paf2Keyring);
      } finally {
        bundle.dispose();
      }
    }

    const file = await fileProtector();
    let fromFile: Uint8Array;
    try {
      expect(await file.revealString(historical, context)).toBe(text);
      expect(await file.keyedFingerprint(text, 'synthetic-dedup:v1')).toBe(fingerprint);
      fromFile = await file.protectString('file write', context);
    } finally {
      file.dispose();
    }

    const kms = new SyntheticEnvelopeKms();
    const provider = new KmsEnvelopeKeyProvider(kms.options(kms.seal(Buffer.from(keyring))));
    await rm(keyFile);
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot }, provider);
    const borrowed = secrets.paf2Keyring.keys.map(({ masterKey }) => masterKey);
    tlsMocks.setTurns(new SyntheticTurns());
    const app = await buildExactLocalPilotSyntheticHttpsApp(secrets);
    let fromKms: Uint8Array;
    const protector = tlsMocks.createDatabase.mock.lastCall?.[0].fieldProtector;
    try {
      await app.ready();
      expect(borrowed.every((bytes) => bytes.every((byte) => byte === 0))).toBe(true);
      if (!protector) throw new Error('Expected the database to receive the field protector');
      expect(protector.paf1DecryptionKeyId).toBeUndefined();
      expect(await protector.revealString(historical, context)).toBe(text);
      expect(await protector.revealString(fromFile, context)).toBe('file write');
      expect(await protector.keyedFingerprint(text, 'synthetic-dedup:v1')).toBe(fingerprint);
      await expect(
        protector.revealString(historical, { ...context, recordId: 'other' }),
      ).rejects.toMatchObject({ code: 'FIELD_PROTECTION_INTEGRITY_FAILED' });
      fromKms = await protector.protectString('KMS write', context);
      expect(kms.unwrapCalls).toBe(1);
    } finally {
      await app.close();
    }
    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(protector)).toBe(false);

    await writeFile(keyFile, keyring, { flag: 'wx', mode: 0o400 });
    const restored = await fileProtector();
    try {
      expect(await restored.revealString(fromKms, context)).toBe('KMS write');
    } finally {
      restored.dispose();
    }
  });

  it('accepts a dual localhost/IP certificate only for the real-text Alpha host', async () => {
    const secretRoot = await exactSecretRoot('localhost-passkey', false);
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot });
    try {
      const host = createExactLocalPilotHttpsHost(secrets);
      expect(claimExactLocalPilotSyntheticHttpsHost(host)).toBeUndefined();
      await host.dispose();
    } finally {
      secrets.dispose();
    }
  });

  it('verifies a configured TLS DNS identity independently of the socket address', async () => {
    const keyring = JSON.stringify({
      activeKeyId: 'fixture',
      fingerprintKeyId: 'fixture',
      keys: [{ keyId: 'fixture', masterKey: Buffer.alloc(32, 61).toString('base64url') }],
    });
    const root = await exactSecretRoot('configured-san', true, keyring, 'DNS:family.example.test');
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: root });
    try {
      const expected = parseServerConfig({ PA_PUBLIC_ORIGIN: 'https://family.example.test' });
      const host = createExactLocalPilotHttpsHost(secrets, expected);
      await host.dispose();
      expect(() => createExactLocalPilotHttpsHost(secrets)).toThrow();
      const other = parseServerConfig({ PA_PUBLIC_ORIGIN: 'https://other.example.test' });
      expect(() => createExactLocalPilotHttpsHost(secrets, other)).toThrow();
    } finally {
      secrets.dispose();
    }
  });

  it('rejects a certificate with any SAN outside the exact loopback IP', async () => {
    const turns = new SyntheticTurns();
    tlsMocks.setTurns(turns);
    const root = await exactSecretRoot('wrong-san', false);
    const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: root });

    await expect(buildExactLocalPilotSyntheticHttpsApp(secrets)).rejects.toMatchObject({
      code: 'LOCAL_PILOT_SYNTHETIC_HTTPS_COMPOSITION_FAILED',
    });

    expect(isLocalRealTextPilotSecretFiles(secrets)).toBe(false);
    expect(tlsMocks.createDatabase).not.toHaveBeenCalled();
  });

  it('durably replays a committed deletion after the client disconnects before the response', async () => {
    const durableDeletion = new DurableDeletionPort();
    tlsMocks.setTurns(durableDeletion);
    const secretRoot = await exactSecretRoot('deletion-disconnect', true);
    const firstSecrets = await loadLocalRealTextPilotSecretFiles({ secretRoot });
    const ca = Buffer.from(firstSecrets.tlsCertificate);
    const proofIssuer = new HmacLocalPilotLoginProofCodec({
      signingKey: firstSecrets.proofSigningKey,
    });
    const husbandProof = await registeredProof(proofIssuer, HUSBAND);
    proofIssuer.dispose();
    let firstApp: FastifyInstance | undefined;
    let replacementApp: FastifyInstance | undefined;
    try {
      firstApp = await buildExactLocalPilotSyntheticHttpsApp(firstSecrets);
      await firstApp.listen({ host: '127.0.0.1', port: PROFILE.listen.port });
      const login = await request(ca, 'POST', '/pilot/v1/auth/sessions', {
        body: JSON.stringify({ proof: husbandProof }),
      });
      expect(login.statusCode).toBe(201);
      const credentials = credentialsFrom(login);

      const interrupted = startDeletionRequest(ca, credentials, DELETION_IDEMPOTENCY_KEY);
      await bounded(durableDeletion.committed, 2_000, 'deletion commit');
      expect(durableDeletion.calls).toHaveLength(1);
      expect(durableDeletion.commitCount).toBe(1);
      const committedReceipt = durableDeletion.receipt;
      if (committedReceipt === undefined) throw new Error('Expected a durable deletion receipt');

      const interruptedOutcome = interrupted.outcome.catch((error: unknown) => error);
      interrupted.disconnectAfterCommit();
      await bounded(durableDeletion.clientDisconnectObserved, 2_000, 'server disconnect signal');
      expect(durableDeletion.signals).toHaveLength(1);
      expect(durableDeletion.signals[0]?.aborted).toBe(true);
      durableDeletion.releaseCommittedResponse();
      const interruptedResult = await bounded(interruptedOutcome, 2_000, 'disconnected client');
      expect(interruptedResult).toBeInstanceOf(Error);
      expect((interruptedResult as Error).message).toBe(
        'synthetic client disconnected after commit',
      );
      await bounded(durableDeletion.firstCallReturned, 2_000, 'committed handler return');

      // Closing the first app and constructing a fresh runtime models the
      // process boundary at which the client cannot know whether COMMIT won.
      await closeAppBounded(firstApp);
      firstApp = undefined;
      expect(durableDeletion.calls).toHaveLength(1);
      expect(durableDeletion.commitCount).toBe(1);

      const replacementSecrets = await loadLocalRealTextPilotSecretFiles({ secretRoot });
      replacementApp = await buildExactLocalPilotSyntheticHttpsApp(replacementSecrets);
      await replacementApp.listen({ host: '127.0.0.1', port: PROFILE.listen.port });

      const replay = await request(ca, 'POST', '/pilot/v1/household/deletion-requests', {
        body: JSON.stringify({ confirmation: 'DELETE_HOUSEHOLD' }),
        cookie: credentials.cookie,
        csrf: credentials.csrf,
        idempotencyKey: DELETION_IDEMPOTENCY_KEY,
      });
      expect(replay.statusCode).toBe(200);
      expect(JSON.parse(replay.body)).toEqual({
        requestId: committedReceipt.requestId,
        status: committedReceipt.status,
        stopUseEpoch: committedReceipt.stopUseEpoch,
        stoppedAt: committedReceipt.stoppedAt,
        replayed: true,
      });
      expect(durableDeletion.receipt).toBe(committedReceipt);
      expect(durableDeletion.calls).toHaveLength(2);
      expect(durableDeletion.calls[1]).toEqual(durableDeletion.calls[0]);
      expect(durableDeletion.commitCount).toBe(1);
      expect(tlsMocks.createDatabase).toHaveBeenCalledTimes(2);
    } finally {
      durableDeletion.releaseCommittedResponse();
      if (firstApp !== undefined) await closeAppBounded(firstApp).catch(() => undefined);
      if (replacementApp !== undefined) {
        await closeAppBounded(replacementApp).catch(() => undefined);
      }
      ca.fill(0);
    }
  }, 15_000);
});

type DeletionInput = Readonly<{
  principal: Readonly<{ householdId: string; memberId: string }>;
  requestId: string;
}>;

class DurableDeletionPort {
  readonly calls: DeletionInput[] = [];
  readonly committed: Promise<void>;
  readonly clientDisconnectObserved: Promise<void>;
  readonly firstCallReturned: Promise<void>;
  readonly signals: AbortSignal[] = [];
  receipt: LocalPilotHouseholdDeletionResult | undefined;
  commitCount = 0;
  private readonly clientDisconnectObservedResolve: () => void;
  private readonly committedResolve: () => void;
  private readonly firstCallReturnedResolve: () => void;
  private readonly responseReleased: Promise<void>;
  private readonly responseReleasedResolve: () => void;

  constructor() {
    let clientDisconnectObservedResolve!: () => void;
    let committedResolve!: () => void;
    let firstCallReturnedResolve!: () => void;
    let responseReleasedResolve!: () => void;
    this.clientDisconnectObserved = new Promise((resolve) => {
      clientDisconnectObservedResolve = resolve;
    });
    this.committed = new Promise((resolve) => {
      committedResolve = resolve;
    });
    this.firstCallReturned = new Promise((resolve) => {
      firstCallReturnedResolve = resolve;
    });
    this.responseReleased = new Promise((resolve) => {
      responseReleasedResolve = resolve;
    });
    this.clientDisconnectObservedResolve = clientDisconnectObservedResolve;
    this.committedResolve = committedResolve;
    this.firstCallReturnedResolve = firstCallReturnedResolve;
    this.responseReleasedResolve = responseReleasedResolve;
  }

  async store(): Promise<never> {
    throw new Error('deletion replay fixture does not store turns');
  }

  async findExact(): Promise<undefined> {
    return undefined;
  }

  async requestHouseholdDeletion(
    input: DeletionInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHouseholdDeletionResult> {
    this.calls.push(input);
    signal?.throwIfAborted();
    if (this.receipt !== undefined) {
      return Object.freeze({ ...this.receipt, replayed: true });
    }
    if (signal !== undefined) {
      this.signals.push(signal);
      if (signal.aborted) this.clientDisconnectObservedResolve();
      else {
        signal.addEventListener('abort', this.clientDisconnectObservedResolve, { once: true });
      }
    }
    this.commitCount += 1;
    this.receipt = Object.freeze({
      requestId: input.requestId,
      householdId: input.principal.householdId,
      requestedByMemberId: input.principal.memberId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt: FIXED_STOPPED_AT,
      replayed: false,
    });
    this.committedResolve();
    await this.responseReleased;
    this.firstCallReturnedResolve();
    return this.receipt;
  }

  releaseCommittedResponse(): void {
    this.responseReleasedResolve();
  }
}

class SyntheticTurns {
  readonly storeCalls: StoreLocalPilotTurnInput[] = [];
  readonly findCalls: string[] = [];
  readonly turns = new Map<string, LocalPilotTurn>();
  nextReply = LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY;
  blockNextStore = false;
  abortedStores = 0;
  private storeStartedResolve: (() => void) | undefined;
  storeStarted: Promise<void> = new Promise((resolve) => {
    this.storeStartedResolve = resolve;
  });

  async store(input: StoreLocalPilotTurnInput, signal?: AbortSignal) {
    this.storeCalls.push(input);
    if (this.blockNextStore) {
      this.blockNextStore = false;
      this.storeStartedResolve?.();
      await new Promise<never>((_resolve, reject) => {
        const abort = () => {
          this.abortedStores += 1;
          reject(new Error('synthetic store aborted'));
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    }
    const existing = this.turns.get(input.requestId);
    if (existing !== undefined) return Object.freeze({ ...existing, replayed: true });
    const turn = Object.freeze({
      turnId: input.requestId,
      requestId: input.requestId,
      householdId: input.principal.householdId,
      memberId: input.principal.memberId,
      visibility: 'member_private' as const,
      conversationId: input.requestId,
      request: input.request,
      reply: this.nextReply,
      replySource: 'legacy' as const,
      childProfileVersionUsed: null,
      asq3ReportContext: null,
      healthExamContext: null,
      growthJournalContext: null,
      feedback: null,
      feedbackReason: null,
      feedbackAt: null,
      createdAt: FIXED_CREATED_AT,
    });
    this.turns.set(input.requestId, turn);
    return Object.freeze({ ...turn, replayed: false });
  }

  async findExact(input: { requestId: string }): Promise<LocalPilotTurn | undefined> {
    this.findCalls.push(input.requestId);
    return this.turns.get(input.requestId);
  }
}

async function registeredProof(
  codec: HmacLocalPilotLoginProofCodec,
  principal: Readonly<{ householdId: string; memberId: string }>,
): Promise<string> {
  const issued = await issueRegisteredLocalPilotLoginProof({
    codec,
    provider: Object.freeze({
      connect: async () => {
        throw new Error('mocked issueLocalPilotLoginProof must not connect');
      },
    }),
    coordinates: {
      issuerRole: PROFILE.coordinates.issuerRole,
      maintenanceRole: PROFILE.coordinates.maintenanceRole,
      runtimeRole: PROFILE.coordinates.runtimeRole,
      schemaName: PROFILE.coordinates.schemaName,
    },
    principal,
    memberVersion: 1,
    audience: PROFILE.audience,
  });
  if (issued === undefined) throw new Error('Expected registered proof');
  return issued.proof;
}

function counters(
  turns: SyntheticTurns,
  spies: {
    sessionAuthenticate: { mock: { calls: unknown[] } };
    requestIdDerive: { mock: { calls: unknown[] } };
    replyPolicy: { mock: { calls: unknown[] } };
    protect: { mock: { calls: unknown[] } };
  },
) {
  return {
    session: spies.sessionAuthenticate.mock.calls.length,
    requestId: spies.requestIdDerive.mock.calls.length,
    policy: spies.replyPolicy.mock.calls.length,
    protect: spies.protect.mock.calls.length,
    store: turns.storeCalls.length,
    find: turns.findCalls.length,
  };
}

type HttpResponse = Readonly<{
  statusCode: number;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: string;
  tlsProtocol: string | null;
}>;

function startDeletionRequest(
  ca: Buffer,
  credentials: Readonly<{ cookie: string; csrf: string }>,
  idempotencyKey: string,
): Readonly<{ outcome: Promise<HttpResponse>; disconnectAfterCommit(): void }> {
  const body = JSON.stringify({ confirmation: 'DELETE_HOUSEHOLD' });
  let resolveOutcome!: (value: HttpResponse) => void;
  let rejectOutcome!: (error: Error) => void;
  const outcome = new Promise<HttpResponse>((resolve, reject) => {
    resolveOutcome = resolve;
    rejectOutcome = reject;
  });
  const client = httpsRequest(
    {
      host: '127.0.0.1',
      port: PROFILE.listen.port,
      method: 'POST',
      path: '/pilot/v1/household/deletion-requests',
      ca,
      minVersion: 'TLSv1.3',
      maxVersion: 'TLSv1.3',
      headers: {
        host: '127.0.0.1:3443',
        origin: PROFILE.audience,
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        cookie: credentials.cookie,
        'x-csrf-token': credentials.csrf,
        'idempotency-key': idempotencyKey,
      },
    },
    (response) => {
      const chunks: Buffer[] = [];
      const responseSocket = response.socket as unknown as {
        getProtocol?: () => string | null;
      } | null;
      const tlsProtocol = responseSocket?.getProtocol?.() ?? null;
      response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      response.on('end', () => {
        const responseBody = Buffer.concat(chunks).toString('utf8');
        for (const chunk of chunks) chunk.fill(0);
        resolveOutcome({
          statusCode: response.statusCode ?? 0,
          headers: response.headers,
          body: responseBody,
          tlsProtocol,
        });
      });
    },
  );
  client.once('error', rejectOutcome);
  client.end(body);
  return Object.freeze({
    outcome,
    disconnectAfterCommit: () => {
      client.destroy(new Error('synthetic client disconnected after commit'));
    },
  });
}

async function bounded<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
    timer.unref();
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function closeAppBounded(app: FastifyInstance): Promise<void> {
  const closing = app.close();
  try {
    await bounded(closing, 2_000, 'HTTPS app close');
  } catch (error) {
    app.server.closeAllConnections();
    throw error;
  }
}

async function request(
  ca: Buffer,
  method: 'GET' | 'POST',
  path: string,
  options: Readonly<{
    body?: string;
    contentType?: string;
    cookie?: string;
    csrf?: string;
    idempotencyKey?: string;
    tlsVersion?: 'TLSv1.2' | 'TLSv1.3';
  }> = {},
): Promise<HttpResponse> {
  const body = options.body;
  return await new Promise<HttpResponse>((resolve, reject) => {
    const client = httpsRequest(
      {
        host: '127.0.0.1',
        port: PROFILE.listen.port,
        method,
        path,
        ca,
        minVersion: options.tlsVersion ?? 'TLSv1.3',
        maxVersion: options.tlsVersion ?? 'TLSv1.3',
        headers: {
          host: '127.0.0.1:3443',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty',
          ...(method === 'POST' ? { origin: PROFILE.audience } : {}),
          ...(body === undefined
            ? {}
            : {
                'content-type': options.contentType ?? 'application/json',
                'content-length': Buffer.byteLength(body),
              }),
          ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
          ...(options.csrf === undefined ? {} : { 'x-csrf-token': options.csrf }),
          ...(options.idempotencyKey === undefined
            ? {}
            : { 'idempotency-key': options.idempotencyKey }),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        const responseSocket = response.socket as unknown as {
          getProtocol?: () => string | null;
        } | null;
        const tlsProtocol = responseSocket?.getProtocol?.() ?? null;
        response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        response.on('end', () => {
          const responseBody = Buffer.concat(chunks).toString('utf8');
          for (const chunk of chunks) chunk.fill(0);
          resolve({
            statusCode: response.statusCode ?? 0,
            headers: response.headers,
            body: responseBody,
            tlsProtocol,
          });
        });
      },
    );
    client.on('error', reject);
    if (body !== undefined) client.write(body);
    client.end();
  });
}

function credentialsFrom(response: HttpResponse): Readonly<{ cookie: string; csrf: string }> {
  const setCookie = response.headers['set-cookie'];
  const rendered = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (rendered === undefined) throw new Error('Missing session cookie');
  const cookie = rendered.split(';')[0];
  const parsed = JSON.parse(response.body) as { csrfToken?: unknown };
  if (cookie === undefined || typeof parsed.csrfToken !== 'string') {
    throw new Error('Invalid session response');
  }
  return Object.freeze({ cookie, csrf: parsed.csrfToken });
}

async function postFixture(
  ca: Buffer,
  credentials: Readonly<{ cookie: string; csrf: string }>,
  idempotencyKey = IDEMPOTENCY_KEY,
): Promise<HttpResponse> {
  return await request(ca, 'POST', '/pilot/v1/private-turns', {
    body: JSON.stringify({ text: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text }),
    cookie: credentials.cookie,
    csrf: credentials.csrf,
    idempotencyKey,
  });
}

async function exactSecretRoot(
  suffix: string,
  exactSan: boolean,
  keyring = JSON.stringify({
    activeKeyId: 'synthetic_enc',
    fingerprintKeyId: 'synthetic_enc',
    keys: [{ keyId: 'synthetic_enc', masterKey: Buffer.alloc(32, 61).toString('base64url') }],
  }),
  san = exactSan ? 'IP:127.0.0.1' : 'IP:127.0.0.1,DNS:localhost',
): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), `pa-pilot-synthetic-https-${suffix}-`));
  const root = await realpath(created);
  temporaryRoots.push(root);
  await chmod(root, 0o700);
  const files = {
    'database-url':
      'postgresql://parenting_pilot_synthetic_runtime_v1:runtime-secret@postgresql:5432/parenting_pilot_synthetic_v1',
    'paf2-keyring.json': keyring,
    'proof-signing-key': Buffer.alloc(32, 62).toString('base64url'),
    'request-id-key': Buffer.alloc(32, 63).toString('base64url'),
    'session-signing-key': Buffer.alloc(32, 64).toString('base64url'),
  };
  for (const [basename, value] of Object.entries(files)) {
    await writeFile(join(root, basename), value, { mode: 0o400 });
    await chmod(join(root, basename), 0o400);
  }
  await execFileAsync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-sha256',
      '-subj',
      '/CN=parenting-pilot-synthetic',
      '-days',
      '30',
      '-addext',
      'subjectAltName=' + san,
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'keyUsage=critical,digitalSignature',
      '-addext',
      'extendedKeyUsage=serverAuth',
      '-keyout',
      join(root, 'tls-private-key.pem'),
      '-out',
      join(root, 'tls-certificate.pem'),
    ],
    { timeout: 10_000 },
  );
  await chmod(join(root, 'tls-certificate.pem'), 0o400);
  await chmod(join(root, 'tls-private-key.pem'), 0o400);
  // Ensure OpenSSL completed both files before the exact reader snapshots them.
  await Promise.all([
    readFile(join(root, 'tls-certificate.pem')),
    readFile(join(root, 'tls-private-key.pem')),
  ]);
  return root;
}
