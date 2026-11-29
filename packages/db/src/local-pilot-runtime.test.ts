import { inspect } from 'node:util';
import type { PeerCertificate } from 'node:tls';
import type { PoolConfig } from 'pg';
import { readFile } from 'node:fs/promises';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const pgHarness = vi.hoisted(() => ({
  configs: [] as unknown[],
  pools: [] as unknown[],
  clients: [] as unknown[],
  deferNextConnect: false,
  connectResolvers: [] as Array<(value: unknown) => void>,
  deferNextEnd: false,
  endResolvers: [] as Array<() => void>,
  deferConsume: false,
  consumeResolvers: [] as Array<() => void>,
  readinessQuery: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}));

vi.mock('pg', async () => {
  const { EventEmitter } = await import('node:events');

  class FakePoolClient {
    readonly releases: unknown[] = [];
    readonly queries: Array<Readonly<{ text: string; values?: readonly unknown[] }>> = [];

    constructor(private readonly pool: FakePool) {
      pgHarness.clients.push(this);
    }

    async query(text: string, values?: readonly unknown[]): Promise<unknown> {
      this.queries.push({ text, ...(values === undefined ? {} : { values }) });
      if (text.includes('AS contract_ok')) return result([{ contract_ok: true }]);
      if (text.includes('AS settings_ok')) return result([{ settings_ok: true }]);
      if (text.includes('.pa_web_rate_limit_consume('))
        return result([{ current_count: 3, ttl_ms: 58_000 }]);
      if (text === 'SELECT 1') {
        await pgHarness.readinessQuery();
        return result([{ '?column?': 1 }]);
      }
      if (text === 'BEGIN') return result([], 'BEGIN');
      if (text === 'COMMIT') return result([], 'COMMIT');
      if (text === 'ROLLBACK') return result([], 'ROLLBACK');
      if (
        text.includes("set_config('app.household_id'") ||
        text.includes("set_config('app.member_id'")
      ) {
        return result([{}]);
      }
      if (text.includes('pa_local_pilot_request_household_deletion')) {
        return result([
          {
            request_id: values?.[0],
            household_id: '00000000-0000-7000-8000-000000000001',
            requested_by_member_id: '00000000-0000-7000-8000-000000000011',
            request_status: 'stop_use_committed',
            stop_use_epoch: '1',
            stopped_at: new Date('2026-08-31T09:10:11.123Z'),
            replayed: false,
          },
        ]);
      }
      if (text.includes('pa_local_pilot_consume_login_proof')) {
        if (pgHarness.deferConsume) {
          pgHarness.deferConsume = false;
          await new Promise<void>((resolve) => pgHarness.consumeResolvers.push(resolve));
        }
        return result([
          {
            principal_household_id: values?.[1],
            principal_member_id: values?.[2],
            principal_member_version: values?.[3],
          },
        ]);
      }
      throw new Error('private fake SQL detail');
    }

    release(error?: Error | boolean): void {
      this.releases.push(error);
      this.pool.totalCount = Math.max(0, this.pool.totalCount - 1);
    }
  }

  class FakePool extends EventEmitter {
    readonly options: unknown;
    endCalls = 0;
    totalCount = 0;

    constructor(options: unknown) {
      super();
      this.options = options;
      pgHarness.configs.push(options);
      pgHarness.pools.push(this);
    }

    connect(): Promise<unknown> {
      this.totalCount += 1;
      const client = new FakePoolClient(this);
      if (!pgHarness.deferNextConnect) return Promise.resolve(client);
      pgHarness.deferNextConnect = false;
      return new Promise((resolve) => pgHarness.connectResolvers.push(() => resolve(client)));
    }

    end(): Promise<void> {
      this.endCalls += 1;
      if (!pgHarness.deferNextEnd) return Promise.resolve();
      pgHarness.deferNextEnd = false;
      return new Promise((resolve) => pgHarness.endResolvers.push(resolve));
    }
  }

  function result(rows: readonly unknown[], command = 'SELECT'): unknown {
    return { command, rowCount: rows.length, oid: 0, fields: [], rows };
  }

  return { Pool: FakePool };
});

import {
  createLocalPilotRuntimeDatabaseBundle,
  LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
  LOCAL_PILOT_RUNTIME_APPLICATION_NAME,
  LOCAL_PILOT_RUNTIME_POOL_SETTINGS,
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  LocalPilotRuntimeDatabaseBundle,
  LocalPilotRuntimeDatabaseError,
  LocalPilotRuntimeAttestationError,
  NodeAes256GcmKeyringFieldProtector,
  PgLocalPilotAsq3ReportRepository,
  PgLocalPilotChildGrowthJournalRepository,
  PgLocalPilotChildProfileRepository,
  PgLocalPilotHealthExamRepository,
  PgLocalPilotHouseholdDeletionRepository,
  PgLocalPilotReviewWorkItemRepository,
  PgLocalPilotTurnRepository,
} from './index.js';

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const DEPLOYMENT = Object.freeze({
  host: '127.0.0.1',
  port: 5432,
  databaseName: 'pilot_database_test',
});
const PASSWORD_CANARY = 'runtime-password-canary';
const DATABASE_URL = `postgresql://${COORDINATES.runtimeRole}:${PASSWORD_CANARY}@${DEPLOYMENT.host}:${DEPLOYMENT.port}/${DEPLOYMENT.databaseName}`;
const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000011',
});
const PROOF_RECORD = Object.freeze({
  jtiFingerprint: 'a'.repeat(64),
  ...PRINCIPAL,
  memberVersion: 1,
  purpose: LOCAL_PILOT_LOGIN_PROOF_PURPOSE,
  audience: 'https://127.0.0.1:3443',
  issuedAt: '2026-08-28T05:00:00.000Z',
  notBefore: '2026-08-28T05:00:00.000Z',
  expiresAt: '2026-08-28T05:10:00.000Z',
});
const DELETION_REQUEST_ID = '00000000-0000-7000-8000-000000000101';

type FakePoolView = Readonly<{
  options: Readonly<Record<string, unknown>>;
  endCalls: number;
  totalCount: number;
}>;

type FakeClientView = Readonly<{
  releases: readonly unknown[];
  queries: readonly Readonly<{ text: string; values?: readonly unknown[] }>[];
}>;

describe('exact local-pilot runtime database bundle', () => {
  beforeEach(() => {
    pgHarness.configs.length = 0;
    pgHarness.pools.length = 0;
    pgHarness.clients.length = 0;
    pgHarness.deferNextConnect = false;
    pgHarness.connectResolvers.length = 0;
    pgHarness.deferNextEnd = false;
    pgHarness.endResolvers.length = 0;
    pgHarness.deferConsume = false;
    pgHarness.consumeResolvers.length = 0;
    pgHarness.readinessQuery.mockReset();
  });

  it('owns one fixed one-shot Pool, attests startup, and redeems proof without exposing connect', async () => {
    const protector = keyringProtector();
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(protector));
    const pool = pgHarness.pools[0] as FakePoolView;
    const config = pool.options;

    expect(config).toEqual({
      connectionString: DATABASE_URL,
      ...LOCAL_PILOT_RUNTIME_POOL_SETTINGS,
      options: `-c search_path=${COORDINATES.schemaName}`,
    });
    expect(config['application_name']).toBe(LOCAL_PILOT_RUNTIME_APPLICATION_NAME);
    expect(config['max']).toBe(2);
    expect(config['maxUses']).toBe(1);
    expect(pool.totalCount).toBe(0);
    expect((pgHarness.clients[0] as FakeClientView).releases[0]).toBeInstanceOf(Error);
    expect(LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(bundle)).toBe(true);
    expect(bundle.turns).toBeInstanceOf(PgLocalPilotTurnRepository);
    expect(bundle.childProfiles).toBeInstanceOf(PgLocalPilotChildProfileRepository);
    expect(bundle.childGrowthJournals).toBeInstanceOf(PgLocalPilotChildGrowthJournalRepository);
    expect(bundle.asq3Reports).toBeInstanceOf(PgLocalPilotAsq3ReportRepository);
    expect(bundle.healthExams).toBeInstanceOf(PgLocalPilotHealthExamRepository);
    expect(bundle.reviewWorkItems).toBeInstanceOf(PgLocalPilotReviewWorkItemRepository);
    expect('deletions' in bundle).toBe(false);
    expect('pool' in bundle).toBe(false);
    expect('connect' in bundle).toBe(false);
    expect('transactionPort' in bundle).toBe(false);
    expect(
      LocalPilotRuntimeDatabaseBundle.isRuntimeInstance({
        turns: bundle.turns,
        consumeLoginProof: bundle.consumeLoginProof.bind(bundle),
        dispose: bundle.dispose.bind(bundle),
      }),
    ).toBe(false);
    expect(
      LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(
        Object.create(LocalPilotRuntimeDatabaseBundle.prototype),
      ),
    ).toBe(false);

    await expect(bundle.consumeLoginProof(PROOF_RECORD)).resolves.toEqual({
      ...PRINCIPAL,
      memberVersion: 1,
    });
    expect(pgHarness.clients).toHaveLength(2);
    expect((pgHarness.clients[1] as FakeClientView).releases[0]).toBeInstanceOf(Error);
    expect(pool.totalCount).toBe(0);

    await bundle.dispose();
    expect(pool.endCalls).toBe(1);
    expect(LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(bundle)).toBe(false);
  });

  it('checks connectivity with a single constant query and destroys each checkout', async () => {
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(keyringProtector()));
    try {
      pgHarness.readinessQuery.mockRejectedValueOnce(new Error(PASSWORD_CANARY));
      await expect(bundle.checkReadiness()).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
      await expect(bundle.checkReadiness()).resolves.toBeUndefined();
      expect(pgHarness.pools).toHaveLength(1);
      expect(pgHarness.clients).toHaveLength(3);
      for (const client of pgHarness.clients.slice(1) as FakeClientView[]) {
        expect(client.queries).toEqual([{ text: 'SELECT 1' }]);
        expect(client.releases).toEqual([expect.any(Error)]);
      }
    } finally {
      await bundle.dispose();
    }
    await expect(bundle.checkReadiness()).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
    expect(pgHarness.clients).toHaveLength(3);
  });

  it('consumes a digest on the attested schema with a single restricted checkout', async () => {
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(keyringProtector()));
    try {
      const digest = 'a'.repeat(64);
      await expect(bundle.consumeWebRateLimit('ip:192.0.2.1', 60_000)).rejects.toEqual(
        new LocalPilotRuntimeDatabaseError(),
      );
      await expect(bundle.consumeWebRateLimit(digest, 60_000)).resolves.toEqual({
        current: 3,
        ttl: 58_000,
      });
      expect(pgHarness.pools).toHaveLength(1);
      expect(pgHarness.clients).toHaveLength(2);
      const client = pgHarness.clients[1] as FakeClientView;
      expect(client.queries).toEqual([
        {
          text: `SELECT current_count, ttl_ms FROM "${COORDINATES.schemaName}".pa_web_rate_limit_consume($1::text,$2::integer)`,
          values: [digest, 60_000],
        },
      ]);
      expect(client.releases).toEqual([expect.any(Error)]);
    } finally {
      await bundle.dispose();
    }
  });

  it('returns at the deadline and destroys a checkout that arrives after the probe expired', async () => {
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(keyringProtector()));
    const deadline = new AbortController();
    const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
    try {
      pgHarness.deferNextConnect = true;
      const checking = bundle.checkReadiness();
      expect(timer).toHaveBeenCalledWith(2_000);
      deadline.abort();
      await expect(checking).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
      pgHarness.connectResolvers.shift()?.({});
      const client = pgHarness.clients[1] as FakeClientView;
      await vi.waitFor(() => expect(client.releases).toEqual([expect.any(Error)]));
      expect(client.queries).toEqual([]);
    } finally {
      timer.mockRestore();
      await bundle.dispose();
    }
  });

  it('interrupts a stalled readiness query and recovers on the next probe', async () => {
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(keyringProtector()));
    const deadline = new AbortController();
    const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
    let finishQuery: (() => void) | undefined;
    const stalled = new Promise<void>((resolve) => {
      finishQuery = resolve;
    });
    try {
      pgHarness.readinessQuery.mockReturnValueOnce(stalled);
      const checking = bundle.checkReadiness();
      await vi.waitFor(() => expect(pgHarness.readinessQuery).toHaveBeenCalledOnce());
      deadline.abort();
      await expect(checking).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
      const client = pgHarness.clients[1] as FakeClientView;
      expect(client.releases).toEqual([expect.any(Error)]);
      finishQuery?.();
      await expect(bundle.checkReadiness()).resolves.toBeUndefined();
      expect((pgHarness.pools[0] as FakePoolView).totalCount).toBe(0);
    } finally {
      timer.mockRestore();
      await bundle.dispose();
    }
  });

  it('seals the narrow deletion repository behind one bundle method', async () => {
    const protector = keyringProtector();
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(protector));
    expect(PgLocalPilotHouseholdDeletionRepository).toBeTypeOf('function');

    await expect(
      bundle.requestHouseholdDeletion({ principal: PRINCIPAL, requestId: DELETION_REQUEST_ID }),
    ).resolves.toEqual({
      requestId: DELETION_REQUEST_ID,
      householdId: PRINCIPAL.householdId,
      requestedByMemberId: PRINCIPAL.memberId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt: '2026-08-31T09:10:11.123Z',
      replayed: false,
    });
    const deletionClient = pgHarness.clients[1] as FakeClientView;
    expect(
      deletionClient.queries.some(({ text }) =>
        text.includes('FROM pa_local_pilot_request_household_deletion($1)'),
      ),
    ).toBe(true);
    expect(deletionClient.releases[0]).toBeInstanceOf(Error);

    await bundle.dispose();
    await expect(
      bundle.requestHouseholdDeletion({ principal: PRINCIPAL, requestId: DELETION_REQUEST_ID }),
    ).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
  });

  it('requires verified TLS for a configured remote database and checks its exact identity', async () => {
    const host = 'pilot-db.example.test';
    const remoteUrl = DATABASE_URL.replace(DEPLOYMENT.host, host);
    const open = (databaseUrl: string, protector: ReturnType<typeof keyringProtector>) =>
      createLocalPilotRuntimeDatabaseBundle({
        ...options(protector),
        databaseUrl,
        deployment: { ...DEPLOYMENT, host },
      });
    for (const url of [
      remoteUrl,
      remoteUrl + '?sslmode=require',
      remoteUrl + '?sslmode=verify-full&ssl=0',
    ]) {
      const protector = keyringProtector();
      await expect(open(url, protector)).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
      protector.dispose();
    }
    expect(pgHarness.pools).toHaveLength(0);
    const bundle = await open(remoteUrl + '?sslmode=verify-full', keyringProtector());
    try {
      expect(pgHarness.configs[0]).toMatchObject({
        connectionString: remoteUrl,
        ssl: { rejectUnauthorized: true },
      });
      const { ssl } = pgHarness.configs[0] as PoolConfig;
      if (typeof ssl !== 'object' || !ssl.checkServerIdentity)
        throw new Error('TLS verifier missing');
      const cert = { subjectaltname: 'DNS:' + host } as PeerCertificate;
      expect(ssl.checkServerIdentity('driver-host', cert)).toBeUndefined();
      expect(
        ssl.checkServerIdentity(host, { subjectaltname: 'DNS:unrelated.test' } as PeerCertificate),
      ).toBeInstanceOf(Error);
    } finally {
      await bundle.dispose();
    }
  });

  it('binds username, host, explicit port and database to code-owned coordinates before Pool creation', async () => {
    const invalid = [
      DATABASE_URL.replace(COORDINATES.runtimeRole, 'other_runtime'),
      DATABASE_URL.replace(DEPLOYMENT.host, '127.0.0.2'),
      DATABASE_URL.replace(String(DEPLOYMENT.port), '5433'),
      DATABASE_URL.replace(DEPLOYMENT.databaseName, 'other_database'),
      `${DATABASE_URL}?application_name=attacker`,
      `${DATABASE_URL}#fragment`,
      `postgresql://${COORDINATES.runtimeRole}:${PASSWORD_CANARY}@127.0.0.1/${DEPLOYMENT.databaseName}`,
      `postgresql://${COORDINATES.runtimeRole}:${PASSWORD_CANARY}@[::1]:5432/${DEPLOYMENT.databaseName}`,
      `postgresql://${COORDINATES.runtimeRole}:${PASSWORD_CANARY}@127.0.0.1,127.0.0.2:5432/${DEPLOYMENT.databaseName}`,
      `postgresql://pilot%5Fruntime%5Ftest:${PASSWORD_CANARY}@127.0.0.1:5432/${DEPLOYMENT.databaseName}`,
      `postgresql://${COORDINATES.runtimeRole}:${PASSWORD_CANARY}@127.0.0.1:5432/pilot%5Fdatabase%5Ftest`,
    ];

    for (const databaseUrl of invalid) {
      const protector = keyringProtector();
      const failure = await createLocalPilotRuntimeDatabaseBundle({
        ...options(protector),
        databaseUrl,
      }).catch((error: unknown) => error);
      expect(failure).toEqual(new LocalPilotRuntimeDatabaseError());
      expect(JSON.stringify(failure)).not.toContain(PASSWORD_CANARY);
      expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(protector)).toBe(true);
      protector.dispose();
    }
    const localhostProtector = keyringProtector();
    await expect(
      createLocalPilotRuntimeDatabaseBundle({
        ...options(localhostProtector),
        databaseUrl: `postgresql://${COORDINATES.runtimeRole}:${PASSWORD_CANARY}@localhost:5432/${DEPLOYMENT.databaseName}`,
        deployment: { ...DEPLOYMENT, host: 'localhost' },
      }),
    ).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
    localhostProtector.dispose();
    expect(pgHarness.configs).toHaveLength(0);
  });

  it('pins plaintext PostgreSQL negotiation despite poisoned pg SSL environment defaults', async () => {
    const previousMode = process.env['PGSSLMODE'];
    const previousNegotiation = process.env['PGSSLNEGOTIATION'];
    process.env['PGSSLMODE'] = 'no-verify';
    process.env['PGSSLNEGOTIATION'] = 'direct';
    const protector = keyringProtector();
    try {
      const bundle = await createLocalPilotRuntimeDatabaseBundle(options(protector));
      const config = (pgHarness.pools[0] as FakePoolView).options;
      expect(config['ssl']).toBe(false);
      expect(config['sslnegotiation']).toBe('postgres');
      const startupSettings = (pgHarness.clients[0] as FakeClientView).queries.find(({ text }) =>
        text.includes('AS settings_ok'),
      );
      expect(startupSettings?.text).toContain('pg_catalog.pg_stat_ssl');
      await bundle.dispose();
    } finally {
      protector.dispose();
      restoreEnvironment('PGSSLMODE', previousMode);
      restoreEnvironment('PGSSLNEGOTIATION', previousNegotiation);
    }
  });

  it('destroys a late startup connection, awaits partial Pool cleanup, and leaves protector ownership with caller', async () => {
    pgHarness.deferNextConnect = true;
    const protector = keyringProtector();
    const controller = new AbortController();
    const creating = createLocalPilotRuntimeDatabaseBundle(options(protector), controller.signal);
    await vi.waitFor(() => expect(pgHarness.connectResolvers).toHaveLength(1));
    controller.abort(new Error('private abort detail'));
    expect(pgHarness.pools).toHaveLength(1);
    pgHarness.connectResolvers.shift()?.({});

    const failure = await creating.catch((error: unknown) => error);
    const pool = pgHarness.pools[0] as FakePoolView;
    expect(failure).toEqual(new LocalPilotRuntimeDatabaseError());
    expect(JSON.stringify(failure)).not.toContain('private abort detail');
    expect((pgHarness.clients[0] as FakeClientView).releases[0]).toBeInstanceOf(Error);
    expect(pool.endCalls).toBe(1);
    expect(pool.totalCount).toBe(0);
    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(protector)).toBe(true);
    protector.dispose();
  });

  it('invalidates retained capabilities synchronously and shares concurrent disposal cleanup', async () => {
    const protector = keyringProtector();
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(protector));
    const retainedTurns = bundle.turns;
    const retainedReviews = bundle.reviewWorkItems;
    pgHarness.deferNextEnd = true;

    const first = bundle.dispose();
    const second = bundle.dispose();
    expect(second).toBe(first);
    expect(LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(bundle)).toBe(false);
    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(protector)).toBe(false);
    expect(() => bundle.turns).toThrow(new LocalPilotRuntimeDatabaseError());
    expect(() => bundle.reviewWorkItems).toThrow(new LocalPilotRuntimeDatabaseError());
    await expect(retainedReviews.claimSnapshot({ principal: PRINCIPAL })).rejects.toEqual(
      new LocalPilotRuntimeAttestationError(),
    );
    await expect(bundle.consumeLoginProof(PROOF_RECORD)).rejects.toEqual(
      new LocalPilotRuntimeDatabaseError(),
    );
    await expect(
      retainedTurns.findExact({
        principal: PRINCIPAL,
        requestId: '00000000-0000-7000-8000-000000000101',
      }),
    ).rejects.toEqual(new LocalPilotRuntimeAttestationError());
    expect(pgHarness.clients).toHaveLength(1);

    pgHarness.endResolvers.shift()?.();
    await expect(first).resolves.toBeUndefined();
    expect((pgHarness.pools[0] as FakePoolView).endCalls).toBe(1);
    expect(inspect(bundle)).not.toContain(PASSWORD_CANARY);
    expect(JSON.stringify(bundle)).not.toContain(PASSWORD_CANARY);
  });

  it('poisons an active proof checkout when disposal races redemption', async () => {
    const protector = keyringProtector();
    const bundle = await createLocalPilotRuntimeDatabaseBundle(options(protector));
    pgHarness.deferConsume = true;
    const consuming = bundle.consumeLoginProof(PROOF_RECORD);
    await vi.waitFor(() => expect(pgHarness.consumeResolvers).toHaveLength(1));
    const disposing = bundle.dispose();
    expect((pgHarness.clients[1] as FakeClientView).releases[0]).toBeInstanceOf(Error);
    pgHarness.consumeResolvers.shift()?.();

    await expect(consuming).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
    await expect(disposing).resolves.toBeUndefined();
    expect((pgHarness.pools[0] as FakePoolView).totalCount).toBe(0);
  });

  it('rejects structural protectors and undeclared option material before opening a Pool', async () => {
    const exact = keyringProtector();
    const structural = {
      protectString: exact.protectString.bind(exact),
      revealString: exact.revealString.bind(exact),
      keyedFingerprint: exact.keyedFingerprint.bind(exact),
      dispose: exact.dispose.bind(exact),
    };
    await expect(
      createLocalPilotRuntimeDatabaseBundle({
        ...options(exact),
        fieldProtector: structural as never,
      }),
    ).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
    await expect(
      createLocalPilotRuntimeDatabaseBundle({
        ...options(exact),
        provider: { connect: vi.fn() },
      } as never),
    ).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
    await expect(
      createLocalPilotRuntimeDatabaseBundle({
        ...options(exact),
        reportSourceBlobReader: { read: vi.fn() } as never,
      }),
    ).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
    await expect(
      createLocalPilotRuntimeDatabaseBundle({
        ...options(exact),
        reportSourceObjectWriter: { stage: vi.fn() } as never,
      }),
    ).rejects.toEqual(new LocalPilotRuntimeDatabaseError());
    expect(pgHarness.configs).toHaveLength(0);
    exact.dispose();
  });

  it('keeps runtime construction free of env, filesystem, listener and migration authority', async () => {
    const source = await readFile(new URL('./local-pilot-runtime.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(
      /process\.env|node:fs|\.listen\s*\(|applyLocalPilotSqlMigrations|pilot-migrations|provisionLocalPilotHousehold/iu,
    );
    expect(source).not.toMatch(/export\s+(?:class|function).*ConnectionProvider/iu);
  });
});

function options(
  fieldProtector: NodeAes256GcmKeyringFieldProtector,
): Parameters<typeof createLocalPilotRuntimeDatabaseBundle>[0] {
  return {
    databaseUrl: DATABASE_URL,
    coordinates: COORDINATES,
    deployment: DEPLOYMENT,
    fieldProtector,
    replyPolicy: Object.freeze({
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async () => 'fixed local reply',
    }),
  };
}

function keyringProtector(): NodeAes256GcmKeyringFieldProtector {
  return new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'pilot-active',
    fingerprintKeyId: 'pilot-fingerprint',
    keys: [
      { keyId: 'pilot-active', masterKey: Buffer.alloc(32, 41) },
      { keyId: 'pilot-fingerprint', masterKey: Buffer.alloc(32, 42) },
    ],
  });
}

function restoreEnvironment(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
