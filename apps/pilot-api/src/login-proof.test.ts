import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LocalPilotLoginProofPersistenceError,
  LocalPilotRuntimeDatabaseBundle,
  type LocalPilotLoginProofRecord,
  type MigrationConnectionProvider,
} from '@parenting-assistant/db';

import {
  DbBackedLocalPilotProofConsumer,
  HmacLocalPilotLoginProofCodec,
  LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE,
  LocalPilotLoginProofCodecError,
  LocalPilotProofConsumerError,
  issueRegisteredLocalPilotLoginProof,
} from './login-proof.js';

const dbMocks = vi.hoisted(() => {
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
    constructor() {
      active.add(this);
      Object.freeze(this);
    }

    async consumeLoginProof(record: LocalPilotLoginProofRecord, signal?: AbortSignal) {
      return await consume(record, signal);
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
    issueLocalPilotLoginProof: dbMocks.issue,
    LocalPilotRuntimeDatabaseBundle: dbMocks.ExactTestRuntimeDatabase,
  };
});

const AUDIENCE = 'https://127.0.0.1:3443';
const PRINCIPAL = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-111111111111',
  memberId: '018f2b6c-7a00-7000-8000-222222222222',
});
const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_test',
});
const PROVIDER = Object.freeze({
  connect: vi.fn(async () => {
    throw new Error('The mocked DB functions must own connection behavior');
  }),
}) satisfies MigrationConnectionProvider;
const NOW = '2026-08-28T00:00:00.000Z';
const PROOF_PATTERN = /^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u;
const KNOWN_PROOF_VECTOR =
  'palp1.WzEsImh0dHBzOi8vMTI3LjAuMC4xOjM0NDMiLCJsb2NhbF9waWxvdF9sb2dpbiIsIjAxOGYyYjZjLTdhMDAtNzAwMC04MDAwLTExMTExMTExMTExMSIsIjAxOGYyYjZjLTdhMDAtNzAwMC04MDAwLTIyMjIyMjIyMjIyMiIsNywiQmdZR0JnWUdCZ1lHQmdZR0JnWUdCZ1lHQmdZR0JnWUdCZ1lHQmdZR0JnWSIsMTc4Nzg3NTIwMDAwMCwxNzg3ODc1MjAwMDAwLDE3ODc4NzU4MDAwMDBd.YNMf3lk5-5239nK3iHQycblICcg6RZPTacxkILi9ixs';
const KNOWN_FINGERPRINT_VECTOR = 'd888856e0723cdd7076255ad7395b26fd914db22257517a8f491f30dbaf4391f';

beforeEach(() => {
  dbMocks.issue.mockReset().mockResolvedValue(true);
  dbMocks.consume.mockReset().mockResolvedValue(undefined);
  PROVIDER.connect.mockClear();
});

describe('HmacLocalPilotLoginProofCodec issuance', () => {
  it('returns a canonical bearer only after exact durable registration succeeds', async () => {
    const codec = codecAt(() => new Date(NOW));
    const controller = new AbortController();
    const issued = await issue(codec, controller.signal);
    const record = registeredRecord();

    expect(issued).toEqual({ proof: issued?.proof, expiresAt: '2026-08-28T00:10:00.000Z' });
    expect(issued?.proof).toMatch(PROOF_PATTERN);
    expect(issued?.proof).toBe(KNOWN_PROOF_VECTOR);
    expect(dbMocks.issue).toHaveBeenCalledWith(PROVIDER, COORDINATES, record, controller.signal);
    expect(record).toEqual({
      jtiFingerprint: record.jtiFingerprint,
      householdId: PRINCIPAL.householdId,
      memberId: PRINCIPAL.memberId,
      memberVersion: 7,
      purpose: 'local_pilot_login',
      audience: AUDIENCE,
      issuedAt: NOW,
      notBefore: NOW,
      expiresAt: '2026-08-28T00:10:00.000Z',
    });
    expect(record.jtiFingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(record.jtiFingerprint).toBe(KNOWN_FINGERPRINT_VECTOR);
    expect(JSON.stringify(record)).not.toContain(issued?.proof ?? 'missing-proof');
    expect(issued).not.toHaveProperty('jtiFingerprint');
    expect(codec.verify(consumptionInput(issued?.proof ?? ''))).toEqual(record);

    const [prefix, payload, signature] = (issued?.proof ?? '').split('.');
    const canonical = Buffer.from(payload ?? '', 'base64url').toString('utf8');
    const claims = JSON.parse(canonical) as unknown[];
    expect(prefix).toBe('palp1');
    expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(JSON.stringify(claims)).toBe(canonical);
    expect(claims).toEqual([
      1,
      AUDIENCE,
      'local_pilot_login',
      PRINCIPAL.householdId,
      PRINCIPAL.memberId,
      7,
      Buffer.alloc(32, 6).toString('base64url'),
      Date.parse(NOW),
      Date.parse(NOW),
      Date.parse('2026-08-28T00:10:00.000Z'),
    ]);
    expect(JSON.stringify(record)).not.toContain(String(claims[6]));

    const freshProcessCodec = codecAt(() => new Date(NOW));
    expect(freshProcessCodec.verify(consumptionInput(issued?.proof ?? ''))).toEqual(record);
    const differentKeyCodec = new HmacLocalPilotLoginProofCodec({
      signingKey: new Uint8Array(32).fill(14),
      now: () => new Date(NOW),
    });
    expect(differentKeyCodec.verify(consumptionInput(issued?.proof ?? ''))).toBeUndefined();
    freshProcessCodec.dispose();
    differentKeyCodec.dispose();
    codec.dispose();
  });

  it('does not deliver the prepared bearer when registration rejects or fails', async () => {
    const codec = codecAt(() => new Date(NOW));
    dbMocks.issue.mockResolvedValueOnce(false);
    await expect(issue(codec)).resolves.toBeUndefined();

    dbMocks.issue.mockRejectedValueOnce(new LocalPilotLoginProofPersistenceError());
    await expect(issue(codec)).rejects.toBeInstanceOf(LocalPilotLoginProofCodecError);
    codec.dispose();
  });

  it('holds exclusive codec ownership while durable registration is pending', async () => {
    const codec = codecAt(() => new Date(NOW));
    let settleRegistration: ((registered: boolean) => void) | undefined;
    const pendingRegistration = new Promise<boolean>((resolve) => {
      settleRegistration = resolve;
    });
    dbMocks.issue.mockReturnValueOnce(pendingRegistration);

    const pendingIssue = issue(codec);
    expect(HmacLocalPilotLoginProofCodec.isRuntimeInstance(codec)).toBe(false);
    expect(() => codec.verify(consumptionInput('invalid'))).toThrow(LocalPilotLoginProofCodecError);
    expect(() => codec.dispose()).toThrow(LocalPilotLoginProofCodecError);
    expect(() => consumerFor(codec)).toThrow(LocalPilotProofConsumerError);
    await expect(issue(codec)).rejects.toBeInstanceOf(LocalPilotLoginProofCodecError);

    settleRegistration?.(true);
    const issued = await pendingIssue;
    expect(issued?.proof).toMatch(PROOF_PATTERN);
    expect(HmacLocalPilotLoginProofCodec.isRuntimeInstance(codec)).toBe(true);
    expect(codec.verify(consumptionInput(issued?.proof ?? ''))).toEqual(registeredRecord());
    codec.dispose();
  });

  it('binds canonical version, audience, purpose, principal, member version, JTI and time', async () => {
    let nowMs = Date.parse(NOW);
    const codec = codecAt(() => new Date(nowMs), { notBeforeDelayMs: 20_000 });
    const issued = await issue(codec);
    const proof = issued?.proof ?? '';

    expect(codec.verify(consumptionInput(proof))).toBeUndefined();
    nowMs += 20_000;
    expect(codec.verify(consumptionInput(proof))).toEqual(registeredRecord());
    expect(
      codec.verify({ ...consumptionInput(proof), audience: 'https://127.0.0.1:3444' }),
    ).toBeUndefined();
    expect(
      codec.verify({ ...consumptionInput(proof), purpose: 'different' as never }),
    ).toBeUndefined();

    const [prefix, payload, signature] = proof.split('.');
    const changedPayload = `${payload?.slice(0, -1)}${payload?.endsWith('A') ? 'B' : 'A'}`;
    const changedSignature = `${signature?.slice(0, -1)}${signature?.endsWith('A') ? 'B' : 'A'}`;
    for (const malformed of [
      `other.${payload}.${signature}`,
      `${prefix}.${changedPayload}.${signature}`,
      `${prefix}.${payload}.${changedSignature}`,
      `${proof}.extra`,
      proof.toUpperCase(),
      'not-a-proof',
    ]) {
      expect(codec.verify(consumptionInput(malformed))).toBeUndefined();
    }

    nowMs = Date.parse(issued?.expiresAt ?? NOW);
    expect(codec.verify(consumptionInput(proof))).toBeUndefined();
    codec.dispose();
  });

  it('copies its key, clears supplied entropy, rejects forged instances and fails closed on dispose', async () => {
    const sourceKey = new Uint8Array(32).fill(13);
    const entropy = new Uint8Array(32).fill(6);
    const codec = new HmacLocalPilotLoginProofCodec({
      signingKey: sourceKey,
      now: () => new Date(NOW),
      entropy: () => entropy,
    });
    sourceKey.fill(0);
    const issued = await issue(codec);

    expect(issued?.proof).toMatch(PROOF_PATTERN);
    expect(entropy).toEqual(new Uint8Array(32));
    expect(HmacLocalPilotLoginProofCodec.isRuntimeInstance(codec)).toBe(true);
    expect(
      HmacLocalPilotLoginProofCodec.isRuntimeInstance(
        Object.create(HmacLocalPilotLoginProofCodec.prototype),
      ),
    ).toBe(false);
    codec.dispose();
    codec.dispose();
    expect(HmacLocalPilotLoginProofCodec.isRuntimeInstance(codec)).toBe(false);
    expect(() => codec.verify(consumptionInput(issued?.proof ?? ''))).toThrow(
      LocalPilotLoginProofCodecError,
    );
  });

  it('rejects option getters, extra fields, invalid time windows and malformed issue claims', async () => {
    const getterOptions = Object.defineProperty({}, 'signingKey', {
      enumerable: true,
      get: () => new Uint8Array(32),
    });
    for (const options of [
      getterOptions,
      { signingKey: new Uint8Array(31) },
      { signingKey: new Uint8Array(33) },
      { signingKey: new Uint8Array(32), ttlMs: 999 },
      { signingKey: new Uint8Array(32), ttlMs: 1_000, notBeforeDelayMs: 1_000 },
      { signingKey: new Uint8Array(32), notBeforeDelayMs: 30_001 },
      { signingKey: new Uint8Array(32), extra: true },
    ]) {
      expect(() => new HmacLocalPilotLoginProofCodec(options as never)).toThrow(
        LocalPilotLoginProofCodecError,
      );
    }

    const codec = codecAt(() => new Date(NOW));
    for (const change of [
      { principal: { ...PRINCIPAL, extra: true } },
      { principal: { ...PRINCIPAL, memberId: PRINCIPAL.householdId } },
      { memberVersion: 0 },
      { memberVersion: 2_147_483_648 },
      { audience: 'http://127.0.0.1:3443' },
      { audience: 'https://localhost:3443' },
    ]) {
      await expect(issue(codec, undefined, change)).rejects.toBeInstanceOf(
        LocalPilotLoginProofCodecError,
      );
    }
    codec.dispose();
  });
});

describe('DbBackedLocalPilotProofConsumer', () => {
  it('transfers exclusive codec ownership to exactly one consumer', async () => {
    const codec = codecAt(() => new Date(NOW));
    const issued = await issue(codec);
    const record = registeredRecord();
    const consumer = consumerFor(codec);

    expect(HmacLocalPilotLoginProofCodec.isRuntimeInstance(codec)).toBe(false);
    expect(() => consumerFor(codec)).toThrow(LocalPilotProofConsumerError);
    expect(() => codec.verify(consumptionInput(issued?.proof ?? ''))).toThrow(
      LocalPilotLoginProofCodecError,
    );
    expect(() => codec.dispose()).toThrow(LocalPilotLoginProofCodecError);
    await expect(issue(codec)).rejects.toBeInstanceOf(LocalPilotLoginProofCodecError);

    dbMocks.consume.mockResolvedValueOnce({
      householdId: record.householdId,
      memberId: record.memberId,
      memberVersion: record.memberVersion,
    });
    await expect(consumer.consume(consumptionInput(issued?.proof ?? ''))).resolves.toEqual(
      PRINCIPAL,
    );
    consumer.dispose();
    consumer.dispose();
    expect(() => codec.dispose()).not.toThrow();
  });

  it('verifies locally, forwards every exact claim with cancellation, and drops memberVersion', async () => {
    const codec = codecAt(() => new Date(NOW));
    const issued = await issue(codec);
    const record = registeredRecord();
    const controller = new AbortController();
    dbMocks.consume.mockResolvedValueOnce({
      householdId: record.householdId,
      memberId: record.memberId,
      memberVersion: record.memberVersion,
    });
    const consumer = consumerFor(codec);

    await expect(
      consumer.consume(consumptionInput(issued?.proof ?? ''), controller.signal),
    ).resolves.toEqual(PRINCIPAL);
    expect(dbMocks.consume).toHaveBeenCalledWith(record, controller.signal);
    expect(await consumer.consume(consumptionInput(issued?.proof ?? ''))).toBeUndefined();
    expect(consumer.consumptionGuarantee).toBe(LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE);
    expect(DbBackedLocalPilotProofConsumer.isRuntimeInstance(consumer)).toBe(true);
    consumer.dispose();
    expect(HmacLocalPilotLoginProofCodec.isRuntimeInstance(codec)).toBe(false);
  });

  it('never reaches PostgreSQL for malformed, tampered, expired or aborted input', async () => {
    const codec = codecAt(() => new Date(NOW));
    const issued = await issue(codec);
    dbMocks.consume.mockClear();
    const consumer = consumerFor(codec);
    const proof = issued?.proof ?? '';
    const tampered = `${proof.slice(0, -1)}${proof.endsWith('A') ? 'B' : 'A'}`;

    await expect(consumer.consume(consumptionInput(tampered))).resolves.toBeUndefined();
    await expect(
      consumer.consume({ ...consumptionInput(proof), audience: 'https://127.0.0.1:3444' }),
    ).resolves.toBeUndefined();
    const controller = new AbortController();
    controller.abort(new Error('must not escape'));
    await expect(consumer.consume(consumptionInput(proof), controller.signal)).rejects.toEqual(
      new LocalPilotProofConsumerError(),
    );
    expect(dbMocks.consume).not.toHaveBeenCalled();
    consumer.dispose();
  });

  it('returns one indistinguishable rejection but fails fixed on DB/invariant faults', async () => {
    const codec = codecAt(() => new Date(NOW));
    const issued = await issue(codec);
    const proof = issued?.proof ?? '';
    const consumer = consumerFor(codec);

    dbMocks.consume.mockResolvedValueOnce(undefined);
    await expect(consumer.consume(consumptionInput(proof))).resolves.toBeUndefined();

    dbMocks.consume.mockResolvedValueOnce({ ...PRINCIPAL, memberVersion: 8 });
    await expect(consumer.consume(consumptionInput(proof))).rejects.toEqual(
      new LocalPilotProofConsumerError(),
    );

    dbMocks.consume.mockRejectedValueOnce(new LocalPilotLoginProofPersistenceError());
    await expect(consumer.consume(consumptionInput(proof))).rejects.toEqual(
      new LocalPilotProofConsumerError(),
    );
    consumer.dispose();
    expect(DbBackedLocalPilotProofConsumer.isRuntimeInstance(consumer)).toBe(false);
    await expect(consumer.consume(consumptionInput(proof))).rejects.toEqual(
      new LocalPilotProofConsumerError(),
    );
  });

  it('rejects structural consumer lookalikes and does not import activation capabilities', async () => {
    const codec = codecAt(() => new Date(NOW));
    expect(
      DbBackedLocalPilotProofConsumer.isRuntimeInstance({
        consumptionGuarantee: LOCAL_PILOT_PROOF_CONSUMPTION_GUARANTEE,
        consume: async () => PRINCIPAL,
      }),
    ).toBe(false);
    expect(
      () =>
        new DbBackedLocalPilotProofConsumer({
          codec,
          runtimeDatabase: {
            consumeLoginProof: async () => undefined,
            dispose: async () => undefined,
          } as never,
        }),
    ).toThrow(LocalPilotProofConsumerError);

    const sourcePath = fileURLToPath(new URL('./login-proof.ts', import.meta.url));
    const source = await readFile(sourcePath, 'utf8');
    expect(source).not.toMatch(
      /node:(?:fs|http|https|net|tls)|process\.env|loadLocalRealTextPilotSecretFiles|\.listen\s*\(|\bfetch\s*\(|@parenting-assistant\/(?:agent|channels|config|providers|queue)|outbox|worker/iu,
    );
    codec.dispose();
  });
});

function codecAt(
  now: () => Date,
  options: Readonly<{ notBeforeDelayMs?: number }> = {},
): HmacLocalPilotLoginProofCodec {
  return new HmacLocalPilotLoginProofCodec({
    signingKey: new Uint8Array(32).fill(13),
    now,
    entropy: (bytes) => new Uint8Array(bytes).fill(6),
    ...options,
  });
}

async function issue(
  codec: HmacLocalPilotLoginProofCodec,
  signal?: AbortSignal,
  change: Readonly<Record<string, unknown>> = {},
) {
  return await issueRegisteredLocalPilotLoginProof(
    {
      codec,
      provider: PROVIDER,
      coordinates: COORDINATES,
      principal: PRINCIPAL,
      memberVersion: 7,
      audience: AUDIENCE,
      ...change,
    },
    signal,
  );
}

function registeredRecord(): LocalPilotLoginProofRecord {
  const record = dbMocks.issue.mock.calls.at(-1)?.[2] as LocalPilotLoginProofRecord | undefined;
  if (record === undefined) throw new Error('Expected a registered proof record');
  return record;
}

function consumptionInput(proof: string) {
  return { proof, purpose: 'local_pilot_login' as const, audience: AUDIENCE };
}

function consumerFor(codec: HmacLocalPilotLoginProofCodec): DbBackedLocalPilotProofConsumer {
  return new DbBackedLocalPilotProofConsumer({
    codec,
    runtimeDatabase: new (
      LocalPilotRuntimeDatabaseBundle as unknown as new () => LocalPilotRuntimeDatabaseBundle
    )(),
  });
}
