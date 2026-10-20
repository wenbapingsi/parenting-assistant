import { describe, expect, it, vi } from 'vitest';

import type { LocalRealTextPilotSecretFiles } from '@parenting-assistant/config';
import {
  LocalPilotRuntimeDatabaseBundle,
  NodeAes256GcmKeyringFieldProtector,
  type LocalPilotLoginProofRecord,
} from '@parenting-assistant/db';

import { buildLocalPilotApp, type LocalPilotTurnRepositoryPort } from './app.js';
import {
  buildExactUnlistenedLocalPilotApp,
  LocalPilotExactCompositionError,
} from './exact-composition.js';
import { DbBackedLocalPilotProofConsumer, HmacLocalPilotLoginProofCodec } from './login-proof.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';

type TestDatabaseOptions = Readonly<{
  databaseUrl: string;
  coordinates: unknown;
  deployment: unknown;
  fieldProtector: NodeAes256GcmKeyringFieldProtector;
  replyPolicy: unknown;
}>;

const compositionMocks = vi.hoisted(() => {
  type SecretState = { active: boolean; readonly dispose: ReturnType<typeof vi.fn> };
  const secretStates = new WeakMap<object, SecretState>();
  const activeDatabases = new WeakSet<object>();
  const databaseDisposals = new WeakMap<object, ReturnType<typeof vi.fn<() => void>>>();
  const consume =
    vi.fn<
      (
        record: LocalPilotLoginProofRecord,
        signal?: AbortSignal,
      ) => Promise<
        Readonly<{ householdId: string; memberId: string; memberVersion: number }> | undefined
      >
    >();
  const defaultTurns = Object.freeze({
    store: async () => {
      throw new Error('Unit composition does not submit text');
    },
    findExact: async () => undefined,
  });

  class ExactTestRuntimeDatabase {
    readonly turns: unknown;
    readonly protector: { dispose(): void };

    constructor(protector: { dispose(): void }, turns: unknown = defaultTurns) {
      this.protector = protector;
      this.turns = turns;
      activeDatabases.add(this);
      databaseDisposals.set(this, vi.fn<() => void>());
      Object.freeze(this);
    }

    async consumeLoginProof(record: LocalPilotLoginProofRecord, signal?: AbortSignal) {
      return await consume(record, signal);
    }

    async dispose(): Promise<void> {
      if (!activeDatabases.delete(this)) return;
      databaseDisposals.get(this)?.();
      this.protector.dispose();
    }

    static isRuntimeInstance(value: unknown): boolean {
      return typeof value === 'object' && value !== null && activeDatabases.has(value);
    }
  }

  const createDatabase = vi.fn<(options: TestDatabaseOptions) => Promise<ExactTestRuntimeDatabase>>(
    async (options) => new ExactTestRuntimeDatabase(options.fieldProtector),
  );

  return {
    ExactTestRuntimeDatabase,
    activeDatabases,
    createDatabase,
    databaseDisposals,
    secretStates,
  };
});

vi.mock('@parenting-assistant/config', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    isLocalRealTextPilotSecretFiles: (value: unknown) =>
      typeof value === 'object' &&
      value !== null &&
      compositionMocks.secretStates.get(value)?.active === true,
  };
});

vi.mock('@parenting-assistant/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLocalPilotRuntimeDatabaseBundle: compositionMocks.createDatabase,
    LocalPilotRuntimeDatabaseBundle: compositionMocks.ExactTestRuntimeDatabase,
  };
});

const AUDIENCE = 'https://127.0.0.1:3443';
const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_test',
});
const DEPLOYMENT = Object.freeze({
  host: '127.0.0.1',
  port: 5432,
  databaseName: 'pilot_test_database',
});

describe('exact unlistened local-pilot composition', () => {
  it('copies only reviewed keys, disposes source before DB I/O, and closes every derived owner once', async () => {
    const source = fakeExactSecrets();
    let sourceWasDisposedAtDatabaseStart = false;
    let createdDatabase: InstanceType<typeof compositionMocks.ExactTestRuntimeDatabase> | undefined;
    let createInput: TestDatabaseOptions | undefined;
    compositionMocks.createDatabase.mockImplementationOnce(async (options) => {
      sourceWasDisposedAtDatabaseStart =
        compositionMocks.secretStates.get(source)?.active === false;
      createInput = options;
      createdDatabase = new compositionMocks.ExactTestRuntimeDatabase(options.fieldProtector);
      return createdDatabase;
    });

    const app = await buildExactUnlistenedLocalPilotApp(exactOptions(source));
    if (createdDatabase === undefined || createInput === undefined) {
      throw new Error('Expected exact test database construction');
    }

    expect(sourceWasDisposedAtDatabaseStart).toBe(true);
    expect(compositionMocks.secretStates.get(source)?.dispose).toHaveBeenCalledTimes(1);
    expect(() => source.proofSigningKey).toThrow('disposed');
    expect(sourceTlsReads(source)).toBe(0);
    expect(createInput).toMatchObject({
      databaseUrl:
        'postgresql://pilot_runtime_test:runtime-secret@127.0.0.1:5432/pilot_test_database',
      coordinates: COORDINATES,
      deployment: DEPLOYMENT,
    });
    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(createInput?.fieldProtector)).toBe(
      true,
    );

    await Promise.all([app.close(), app.close()]);
    expect(LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(createdDatabase)).toBe(false);
    expect(compositionMocks.databaseDisposals.get(createdDatabase)).toHaveBeenCalledTimes(1);
    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(createInput?.fieldProtector)).toBe(
      false,
    );
  });

  it('rejects structural, copied, inherited, disposed, getter and extra-key inputs', async () => {
    await expect(
      buildExactUnlistenedLocalPilotApp(
        exactOptions({
          databaseUrl: 'postgresql://attacker.invalid/db',
          dispose: () => undefined,
        } as never),
      ),
    ).rejects.toEqual(new LocalPilotExactCompositionError());

    const copiedSource = fakeExactSecrets();
    await expect(
      buildExactUnlistenedLocalPilotApp(exactOptions({ ...copiedSource })),
    ).rejects.toEqual(new LocalPilotExactCompositionError());
    copiedSource.dispose();

    const inheritedSource = fakeExactSecrets();
    await expect(
      buildExactUnlistenedLocalPilotApp(
        exactOptions(Object.create(inheritedSource) as LocalRealTextPilotSecretFiles),
      ),
    ).rejects.toEqual(new LocalPilotExactCompositionError());
    inheritedSource.dispose();

    const disposedSource = fakeExactSecrets();
    disposedSource.dispose();
    await expect(buildExactUnlistenedLocalPilotApp(exactOptions(disposedSource))).rejects.toEqual(
      new LocalPilotExactCompositionError(),
    );

    const extraSource = fakeExactSecrets();
    await expect(
      buildExactUnlistenedLocalPilotApp({
        ...exactOptions(extraSource),
        provider: { fetch: () => undefined },
      } as never),
    ).rejects.toEqual(new LocalPilotExactCompositionError());
    expect(compositionMocks.secretStates.get(extraSource)?.dispose).toHaveBeenCalledTimes(1);

    const getterSource = fakeExactSecrets();
    let getterCalls = 0;
    const getterInput = Object.defineProperty(
      {
        coordinates: COORDINATES,
        deployment: DEPLOYMENT,
        secrets: getterSource,
      },
      'audience',
      {
        enumerable: true,
        get: () => {
          getterCalls += 1;
          return AUDIENCE;
        },
      },
    );
    await expect(buildExactUnlistenedLocalPilotApp(getterInput as never)).rejects.toEqual(
      new LocalPilotExactCompositionError(),
    );
    expect(getterCalls).toBe(0);
    expect(compositionMocks.secretStates.get(getterSource)?.dispose).toHaveBeenCalledTimes(1);
  });

  it('clears every partial derived owner when DB startup fails', async () => {
    const source = fakeExactSecrets();
    let protector: NodeAes256GcmKeyringFieldProtector | undefined;
    compositionMocks.createDatabase.mockImplementationOnce(async (options) => {
      protector = options.fieldProtector;
      expect(compositionMocks.secretStates.get(source)?.active).toBe(false);
      throw new Error('database secret must not escape');
    });
    const proofDispose = vi.spyOn(HmacLocalPilotLoginProofCodec.prototype, 'dispose');
    const sessionDispose = vi.spyOn(HmacLocalPilotSessionCodec.prototype, 'dispose');
    const requestDispose = vi.spyOn(HmacLocalPilotRequestIdDeriver.prototype, 'dispose');

    const failure = await buildExactUnlistenedLocalPilotApp(exactOptions(source)).catch(
      (error: unknown) => error,
    );

    expect(failure).toEqual(new LocalPilotExactCompositionError());
    expect(JSON.stringify(failure)).not.toContain('database secret');
    expect(compositionMocks.secretStates.get(source)?.dispose).toHaveBeenCalledTimes(1);
    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(protector)).toBe(false);
    expect(proofDispose).toHaveBeenCalledTimes(1);
    expect(sessionDispose).toHaveBeenCalledTimes(1);
    expect(requestDispose).toHaveBeenCalledTimes(1);
    proofDispose.mockRestore();
    sessionDispose.mockRestore();
    requestDispose.mockRestore();
  });

  it('rejects proof and turns that come from different exact DB bundles', async () => {
    const turnsA = memoryTurns();
    const turnsB = memoryTurns();
    const databaseA = testRuntimeDatabase(turnsA);
    const databaseB = testRuntimeDatabase(turnsB);
    const proofCodec = new HmacLocalPilotLoginProofCodec({
      signingKey: new Uint8Array(32).fill(2),
    });
    const proofConsumer = new DbBackedLocalPilotProofConsumer({
      codec: proofCodec,
      runtimeDatabase: databaseB,
    });
    const sessionCodec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(3),
      audience: AUDIENCE,
    });
    const requestIdDeriver = new HmacLocalPilotRequestIdDeriver({
      derivationKey: new Uint8Array(32).fill(4),
    });

    await expect(
      buildLocalPilotApp({
        audience: AUDIENCE,
        proofConsumer,
        sessionCodec,
        requestIdDeriver,
        runtimeDatabase: databaseA,
      }),
    ).rejects.toThrow(TypeError);

    proofConsumer.dispose();
    sessionCodec.dispose();
    requestIdDeriver.dispose();
    await databaseA.dispose();
    await databaseB.dispose();
  });
});

function exactOptions(secrets: LocalRealTextPilotSecretFiles) {
  return {
    audience: AUDIENCE,
    coordinates: COORDINATES,
    deployment: DEPLOYMENT,
    secrets,
  } as const;
}

function fakeExactSecrets(): LocalRealTextPilotSecretFiles {
  const proof = new Uint8Array(32).fill(2);
  const session = new Uint8Array(32).fill(3);
  const requestId = new Uint8Array(32).fill(4);
  const field = new Uint8Array(32).fill(5);
  const certificate = Buffer.from('unused-certificate');
  const privateKey = Buffer.from('unused-private-key');
  let tlsReads = 0;
  const result = {} as LocalRealTextPilotSecretFiles;
  const state = {
    active: true,
    dispose: vi.fn(() => {
      if (!state.active) return;
      state.active = false;
      proof.fill(0);
      session.fill(0);
      requestId.fill(0);
      field.fill(0);
      certificate.fill(0);
      privateKey.fill(0);
    }),
  };
  const active = () => {
    if (!state.active) throw new Error('disposed');
  };
  Object.defineProperties(result, {
    databaseUrl: {
      enumerable: false,
      get: () => {
        active();
        return 'postgresql://pilot_runtime_test:runtime-secret@127.0.0.1:5432/pilot_test_database';
      },
    },
    paf2Keyring: {
      enumerable: false,
      get: () => {
        active();
        return Object.freeze({
          activeKeyId: 'pilot_key',
          fingerprintKeyId: 'pilot_key',
          keys: Object.freeze([Object.freeze({ keyId: 'pilot_key', masterKey: field })]),
        });
      },
    },
    proofSigningKey: { enumerable: false, get: () => (active(), proof) },
    requestIdDerivationKey: { enumerable: false, get: () => (active(), requestId) },
    sessionSigningKey: { enumerable: false, get: () => (active(), session) },
    tlsCertificate: {
      enumerable: false,
      get: () => {
        active();
        tlsReads += 1;
        return certificate;
      },
    },
    tlsPrivateKey: {
      enumerable: false,
      get: () => {
        active();
        tlsReads += 1;
        return privateKey;
      },
    },
    dispose: { enumerable: false, value: state.dispose },
    __tlsReads: { enumerable: false, get: () => tlsReads },
  });
  Object.freeze(result);
  compositionMocks.secretStates.set(result, state);
  return result;
}

function sourceTlsReads(source: LocalRealTextPilotSecretFiles): number {
  return (source as unknown as { __tlsReads: number }).__tlsReads;
}

function memoryTurns(): LocalPilotTurnRepositoryPort {
  return Object.freeze({
    store: async () => {
      throw new Error('not used');
    },
    findExact: async () => undefined,
  });
}

function testRuntimeDatabase(turns: LocalPilotTurnRepositoryPort): LocalPilotRuntimeDatabaseBundle {
  const database = new compositionMocks.ExactTestRuntimeDatabase(
    { dispose: () => undefined },
    turns,
  );
  return database as unknown as LocalPilotRuntimeDatabaseBundle;
}
