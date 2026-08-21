import { describe, expect, it, vi } from 'vitest';

import { MockChannelAdapter } from '@parenting-assistant/channels';
import { loadConfig, type RuntimeConfig } from '@parenting-assistant/config';
import type {
  FieldProtectionContext,
  FieldProtector,
  Queryable,
  TransactionPort,
} from '@parenting-assistant/db';
import {
  PERSISTENT_SYNTHETIC_MARKER,
  PERSISTENT_SYNTHETIC_PROFILE,
} from '@parenting-assistant/testkit';

import {
  buildApp,
  type ChannelWebhookSecurityEventRecorderPort,
  type TextWebhookIngressPort,
} from './app.js';
import {
  PERSISTENT_SYNTHETIC_API_HOST,
  PersistentSyntheticCompositionError,
  createPersistentSyntheticApiComposition,
  type PersistentSyntheticCompositionFactories,
  type PersistentSyntheticDatabaseResource,
} from './persistent-synthetic-composition.js';

const FIELD_KEY = Buffer.alloc(32, 17).toString('base64url');

describe('persistent synthetic API composition', () => {
  it.each([
    ['disabled', persistentConfig({ PA_PERSISTENT_SYNTHETIC: 'false' })],
    ['production', persistentConfig({ NODE_ENV: 'production' })],
    ['unsafe', persistentConfig({ VOICE_ENABLED: 'true' })],
  ])('rejects %s configuration before creating a resource', async (_label, config) => {
    const factories = zeroCallFactories();

    await expect(
      createPersistentSyntheticApiComposition({ config, factories }),
    ).rejects.toMatchObject({
      code:
        config.PA_PERSISTENT_SYNTHETIC === false
          ? 'PERSISTENT_SYNTHETIC_DISABLED'
          : 'PERSISTENT_SYNTHETIC_UNSAFE_CONFIGURATION',
    });
    for (const factory of Object.values(factories)) expect(factory).not.toHaveBeenCalled();
  });

  it('fails with a fixed code and closes the pool when the isolation marker is absent', async () => {
    const database = fakeDatabase(async (sql) => {
      if (sql.includes('persistent_synthetic_runtime_marker')) return { rows: [] };
      return { rows: [{ total: '1', foreign_total: '0' }] };
    });
    const createSecurityRecorder = vi.fn(() => fakeSecurityRecorder());

    await expect(
      createPersistentSyntheticApiComposition({
        config: persistentConfig(),
        factories: { createDatabase: () => database, createSecurityRecorder },
      }),
    ).rejects.toEqual(
      new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED'),
    );
    expect(database.close).toHaveBeenCalledOnce();
    expect(createSecurityRecorder).not.toHaveBeenCalled();
  });

  it('rejects an extra household before creating the recorder or application', async () => {
    const database = fakeDatabase(async (sql) => {
      if (sql.includes('persistent_synthetic_runtime_marker')) {
        return {
          rows: [
            {
              profile_version: PERSISTENT_SYNTHETIC_MARKER.profileVersion,
              household_id: PERSISTENT_SYNTHETIC_PROFILE.householdId,
              canary_ciphertext: new TextEncoder().encode(PERSISTENT_SYNTHETIC_MARKER.canary),
            },
          ],
        };
      }
      return { rows: [{ total: '2', foreign_total: '1' }] };
    });
    const createSecurityRecorder = vi.fn(() => fakeSecurityRecorder());
    const buildApplication = vi.fn(buildApp);

    await expect(
      createPersistentSyntheticApiComposition({
        config: persistentConfig(),
        factories: {
          createDatabase: () => database,
          createSecurityRecorder,
          buildApplication,
        },
      }),
    ).rejects.toMatchObject({ code: 'PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED' });
    expect(createSecurityRecorder).not.toHaveBeenCalled();
    expect(buildApplication).not.toHaveBeenCalled();
    expect(database.close).toHaveBeenCalledOnce();
  });

  it('fails closed with the fixed isolation code when the field-key canary is invalid', async () => {
    const database = fakeDatabase(async (sql) => {
      if (sql.includes('persistent_synthetic_runtime_marker')) {
        return {
          rows: [
            {
              profile_version: PERSISTENT_SYNTHETIC_MARKER.profileVersion,
              household_id: PERSISTENT_SYNTHETIC_PROFILE.householdId,
              canary_ciphertext: new TextEncoder().encode('wrong-canary'),
            },
          ],
        };
      }
      return { rows: [{ total: '1', foreign_total: '0' }] };
    });
    const createSecurityRecorder = vi.fn(() => fakeSecurityRecorder());

    await expect(
      createPersistentSyntheticApiComposition({
        config: persistentConfig(),
        factories: {
          createDatabase: () => database,
          createFieldProtector: () => fakeFieldProtector(),
          createSecurityRecorder,
        },
      }),
    ).rejects.toEqual(
      new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED'),
    );
    expect(createSecurityRecorder).not.toHaveBeenCalled();
    expect(database.close).toHaveBeenCalledOnce();
  });

  it('injects PostgreSQL ingress, security recorder, and readiness without Redis', async () => {
    const database = isolatedDatabase();
    const protector = fakeFieldProtector();
    const securityRecorder = fakeSecurityRecorder();
    const acceptInbound = vi.fn(async () => ({
      duplicate: false,
      inboundEventId: '018f2b6c-7a00-7000-8000-000000000099',
    }));
    const ingress: TextWebhookIngressPort = {
      acceptInbound,
    };
    const createDatabase = vi.fn(() => database);
    const createFieldProtector = vi.fn(() => protector);
    const createAdapter = vi.fn(
      (options: Parameters<PersistentSyntheticCompositionFactories['createAdapter']>[0]) =>
        new MockChannelAdapter(options),
    );
    const createIngress = vi.fn(() => ingress);
    const createSecurityRecorder = vi.fn(() => securityRecorder);
    const buildApplication = vi.fn(buildApp);
    const config = persistentConfig({ PORT: '3211' });

    const composition = await createPersistentSyntheticApiComposition({
      config,
      factories: {
        createDatabase,
        createFieldProtector,
        createAdapter,
        createIngress,
        createSecurityRecorder,
        buildApplication,
      },
    });
    const ready = await composition.app.inject({
      method: 'GET',
      url: '/health/ready',
      headers: { host: '127.0.0.1:3211' },
    });
    const rebound = await composition.app.inject({
      method: 'GET',
      url: '/health/ready',
      headers: { host: 'evil.example:3211' },
    });

    expect(composition).toMatchObject({
      host: PERSISTENT_SYNTHETIC_API_HOST,
      port: 3211,
      allowedHost: '127.0.0.1:3211',
    });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ status: 'ready' });
    expect(rebound.statusCode).toBe(403);
    expect(createDatabase).toHaveBeenCalledWith(config.DATABASE_URL);
    expect(createFieldProtector).toHaveBeenCalledWith(FIELD_KEY);
    expect(createAdapter).toHaveBeenCalledWith({
      secret: config.MOCK_CHANNEL_SECRET,
      accountId: PERSISTENT_SYNTHETIC_PROFILE.accountId,
      adapterId: PERSISTENT_SYNTHETIC_PROFILE.adapterId,
      channel: PERSISTENT_SYNTHETIC_PROFILE.channel,
    });
    expect(createIngress).toHaveBeenCalledWith({
      transactionPort: database.transactions,
      fieldProtector: protector,
    });
    expect(createSecurityRecorder).toHaveBeenCalledWith(database.transactions);
    const builtOptions = buildApplication.mock.calls[0]?.[0];
    expect(builtOptions).toBeDefined();
    expect(builtOptions?.config).toBe(config);
    expect(builtOptions?.allowedHost).toBe('127.0.0.1:3211');
    expect(builtOptions?.webhook).toMatchObject({
      ingress,
      durability: 'postgresql',
      securityRecorder,
      securityEventDurability: 'postgresql',
    });
    expect(builtOptions?.readiness).toBeUndefined();
    expect(builtOptions?.runtimeDependencies).not.toHaveProperty('queue');

    await composition.close();
    expect(database.close).toHaveBeenCalledOnce();
  });

  it('blocks webhook ingress immediately when synthetic database isolation drifts', async () => {
    let isolated = true;
    const database = fakeDatabase(async (sql) => {
      if (sql.includes('persistent_synthetic_runtime_marker')) {
        return {
          rows: [
            {
              profile_version: PERSISTENT_SYNTHETIC_MARKER.profileVersion,
              household_id: PERSISTENT_SYNTHETIC_PROFILE.householdId,
              canary_ciphertext: new TextEncoder().encode(PERSISTENT_SYNTHETIC_MARKER.canary),
            },
          ],
        };
      }
      if (sql.includes('FROM households')) {
        return {
          rows: [
            isolated ? { total: '1', foreign_total: '0' } : { total: '2', foreign_total: '1' },
          ],
        };
      }
      throw new Error('Unexpected synthetic database query');
    });
    const acceptInbound = vi.fn(async () => ({
      duplicate: false,
      inboundEventId: '018f2b6c-7a00-7000-8000-000000000099',
    }));
    const ingress: TextWebhookIngressPort = { acceptInbound };
    const composition = await createPersistentSyntheticApiComposition({
      config: persistentConfig({ PORT: '3211' }),
      factories: {
        createDatabase: () => database,
        createFieldProtector: () => fakeFieldProtector(),
        createIngress: () => ingress,
        createSecurityRecorder: () => fakeSecurityRecorder(),
        buildApplication: buildApp,
      },
    });

    isolated = false;
    const response = await composition.app.inject({
      method: 'POST',
      url: '/webhooks/wechat/mock',
      headers: { host: '127.0.0.1:3211' },
      payload: {},
    });
    await composition.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: 'channel_unavailable',
      message: 'Channel is not configured',
    });
    expect(acceptInbound).not.toHaveBeenCalled();
  });
});

function persistentConfig(overrides: Record<string, string> = {}): RuntimeConfig {
  return loadConfig({
    NODE_ENV: 'development',
    PA_PERSISTENT_SYNTHETIC: 'true',
    DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic',
    REDIS_URL: 'redis://127.0.0.1:6379/15',
    FIELD_ENCRYPTION_KEY: FIELD_KEY,
    PA_SYNTHETIC_QUEUE_NAMESPACE: 'p13_0123456789abcdef',
    PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'p13_0123456789abcdef',
    PA_SYNTHETIC_SINK_URL: 'http://127.0.0.1:3213/send',
    PA_SYNTHETIC_SINK_TOKEN: 'synthetic_sink_token_0123456789abcdef',
    ...overrides,
  });
}

function zeroCallFactories(): PersistentSyntheticCompositionFactories {
  const mustNotRun = (): never => {
    throw new Error('resource factory must not run');
  };
  return {
    createDatabase: vi.fn(mustNotRun),
    createFieldProtector: vi.fn(mustNotRun),
    createAdapter: vi.fn(mustNotRun),
    createIngress: vi.fn(mustNotRun),
    createSecurityRecorder: vi.fn(mustNotRun),
    buildApplication: vi.fn(mustNotRun),
  };
}

function isolatedDatabase(): PersistentSyntheticDatabaseResource {
  return fakeDatabase(async (sql) => {
    if (sql.includes('persistent_synthetic_runtime_marker')) {
      return {
        rows: [
          {
            profile_version: PERSISTENT_SYNTHETIC_MARKER.profileVersion,
            household_id: PERSISTENT_SYNTHETIC_PROFILE.householdId,
            canary_ciphertext: new TextEncoder().encode(PERSISTENT_SYNTHETIC_MARKER.canary),
          },
        ],
      };
    }
    if (sql.includes('FROM households')) {
      return { rows: [{ total: '1', foreign_total: '0' }] };
    }
    throw new Error('Unexpected synthetic database query');
  });
}

function fakeDatabase(
  queryImplementation: PersistentSyntheticDatabaseResource['query'],
): PersistentSyntheticDatabaseResource & { close: ReturnType<typeof vi.fn> } {
  const transactions: TransactionPort = {
    async withTransaction<T>(
      operation: (client: Queryable) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      void operation;
      void signal;
      throw new Error('Synthetic unit test transaction must not run');
    },
  };
  return {
    transactions,
    query: vi.fn(queryImplementation),
    close: vi.fn(async () => undefined),
  };
}

function fakeSecurityRecorder(): ChannelWebhookSecurityEventRecorderPort & {
  recordRejected: ReturnType<typeof vi.fn>;
} {
  return {
    recordRejected: vi.fn(async () => undefined),
  };
}

function fakeFieldProtector(): FieldProtector & {
  protectString: ReturnType<typeof vi.fn>;
  revealString: ReturnType<typeof vi.fn>;
} {
  return {
    protectString: vi.fn(async (plaintext: string, context: FieldProtectionContext) => {
      void context;
      return new TextEncoder().encode(plaintext);
    }),
    revealString: vi.fn(async (ciphertext: Uint8Array, context: FieldProtectionContext) => {
      void context;
      return new TextDecoder().decode(ciphertext);
    }),
    keyedFingerprint: vi.fn(async () => '0'.repeat(64)),
  };
}
