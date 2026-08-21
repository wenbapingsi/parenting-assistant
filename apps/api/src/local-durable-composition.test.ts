import { describe, expect, it, vi } from 'vitest';

import {
  MOCK_SIGNATURE_HEADERS,
  MockChannelAdapter,
  createMockWebhookSignature,
  type StandardTextInboundEvent,
} from '@parenting-assistant/channels';
import { loadConfig, type RuntimeConfig } from '@parenting-assistant/config';
import type {
  FieldProtectionContext,
  FieldProtector,
  Queryable,
  TransactionPort,
} from '@parenting-assistant/db';
import {
  LOCAL_DURABLE_SYNTHETIC_MARKER,
  LOCAL_DURABLE_SYNTHETIC_PROFILE,
} from '@parenting-assistant/testkit';

import { buildApp, type ChannelWebhookSecurityEventRecorderPort } from './app.js';
import {
  LOCAL_DURABLE_COMPOSE_HOST,
  LOCAL_DURABLE_LOOPBACK_HOST,
  createLocalDurableApiComposition,
  type LocalDurableCompositionFactories,
  type LocalDurableDatabaseResource,
} from './local-durable-composition.js';

const FIELD_KEY = Buffer.alloc(32, 21).toString('base64url');

describe('local durable API composition', () => {
  it.each([
    ['disabled', localConfig({ PA_LOCAL_DURABLE: 'false' })],
    ['production', localConfig({ NODE_ENV: 'production' })],
    ['external provider', localConfig({ OPENAI_API_KEY: 'unsafe-key' })],
  ])('rejects %s configuration before creating resources', async (_label, config) => {
    const factories = zeroCallFactories();

    await expect(createLocalDurableApiComposition({ config, factories })).rejects.toMatchObject({
      code:
        config.PA_LOCAL_DURABLE === false
          ? 'LOCAL_DURABLE_DISABLED'
          : 'LOCAL_DURABLE_UNSAFE_CONFIGURATION',
    });
    for (const factory of Object.values(factories)) expect(factory).not.toHaveBeenCalled();
  });

  it.each([
    ['host', LOCAL_DURABLE_LOOPBACK_HOST],
    ['compose', LOCAL_DURABLE_COMPOSE_HOST],
  ] as const)(
    'binds the %s profile safely and requires the exact public Host',
    async (mode, host) => {
      const database = isolatedDatabase();
      const createAdapter = vi.fn(
        (options: Parameters<LocalDurableCompositionFactories['createAdapter']>[0]) =>
          new MockChannelAdapter(options),
      );
      const composition = await createLocalDurableApiComposition({
        config: localConfigForMode(mode),
        factories: {
          createDatabase: () => database,
          createFieldProtector: () => fakeFieldProtector(),
          createAdapter,
          createSecurityRecorder: () => fakeSecurityRecorder(),
          buildApplication: buildApp,
        },
      });

      const ready = await composition.app.inject({
        method: 'GET',
        url: '/health/ready',
        headers: { host: '127.0.0.1:3000' },
      });
      const rebound = await composition.app.inject({
        method: 'GET',
        url: '/health/ready',
        headers: { host: mode === 'compose' ? 'api:3000' : 'localhost:3000' },
      });

      expect(composition).toMatchObject({
        host,
        port: 3000,
        allowedHost: '127.0.0.1:3000',
      });
      expect(ready.statusCode).toBe(200);
      expect(rebound.statusCode).toBe(403);
      expect(createAdapter).toHaveBeenCalledWith({
        secret: 'local-synthetic-secret-change-me',
        accountId: LOCAL_DURABLE_SYNTHETIC_PROFILE.members[0].accountId,
        adapterId: 'mock-wechat',
        channel: 'mock',
      });

      await composition.close();
      expect(database.close).toHaveBeenCalledOnce();
    },
  );

  it('rejects an unseeded database and closes it before building Fastify', async () => {
    const database = fakeDatabase(async (sql) =>
      sql.includes('local_durable_synthetic_marker')
        ? { rows: [] }
        : { rows: [{ total: '1', foreign_total: '0' }] },
    );
    const buildApplication = vi.fn(buildApp);

    await expect(
      createLocalDurableApiComposition({
        config: localConfig(),
        factories: {
          createDatabase: () => database,
          createFieldProtector: () => fakeFieldProtector(),
          buildApplication,
        },
      }),
    ).rejects.toMatchObject({ code: 'LOCAL_DURABLE_DATABASE_NOT_ISOLATED' });
    expect(buildApplication).not.toHaveBeenCalled();
    expect(database.close).toHaveBeenCalledOnce();
  });

  it('accepts both seeded spouses through the shared synthetic account', async () => {
    const database = isolatedDatabase();
    const acceptedIds = [
      '018f2b6c-7a00-7000-8000-000000000091',
      '018f2b6c-7a00-7000-8000-000000000092',
    ] as const;
    const acceptedEvents: StandardTextInboundEvent[] = [];
    const acceptInbound = vi.fn(async (event: StandardTextInboundEvent) => {
      acceptedEvents.push(event);
      return {
        duplicate: false,
        inboundEventId: acceptedIds[acceptedEvents.length - 1] ?? acceptedIds[0],
      };
    });
    const composition = await createLocalDurableApiComposition({
      config: localConfig(),
      factories: {
        createDatabase: () => database,
        createFieldProtector: () => fakeFieldProtector(),
        createIngress: () => ({ acceptInbound }),
        createSecurityRecorder: () => fakeSecurityRecorder(),
        buildApplication: buildApp,
      },
    });

    for (const [index, member] of LOCAL_DURABLE_SYNTHETIC_PROFILE.members.entries()) {
      const timestamp = String(Math.floor(Date.now() / 1_000));
      const nonce = `seeded-spouse-${index}`;
      const rawBody = JSON.stringify({
        event_id: `local-durable-spouse-${index}`,
        account_id: member.accountId,
        user_id: member.externalUserId,
        type: 'text',
        text: '合成测试消息',
      });
      const response = await composition.app.inject({
        method: 'POST',
        url: '/webhooks/wechat/mock',
        headers: {
          host: '127.0.0.1:3000',
          'content-type': 'application/json',
          [MOCK_SIGNATURE_HEADERS.timestamp]: timestamp,
          [MOCK_SIGNATURE_HEADERS.nonce]: nonce,
          [MOCK_SIGNATURE_HEADERS.signature]: createMockWebhookSignature(
            'local-synthetic-secret-change-me',
            timestamp,
            nonce,
            rawBody,
          ),
        },
        payload: rawBody,
      });

      expect(response.statusCode).toBe(202);
      expect(acceptedEvents[index]).toMatchObject({
        accountId: member.accountId,
        externalUserId: member.externalUserId,
      });
    }
    await composition.close();
  });

  it('fails readiness and webhook ingress immediately after marker drift', async () => {
    let markerValid = true;
    const database = fakeDatabase(async (sql) => {
      if (sql.includes('local_durable_synthetic_marker')) {
        return markerValid ? markerRows() : { rows: [] };
      }
      return { rows: [{ total: '1', foreign_total: '0' }] };
    });
    const composition = await createLocalDurableApiComposition({
      config: localConfig(),
      factories: {
        createDatabase: () => database,
        createFieldProtector: () => fakeFieldProtector(),
        createSecurityRecorder: () => fakeSecurityRecorder(),
        buildApplication: buildApp,
      },
    });

    markerValid = false;
    const ready = await composition.app.inject({
      method: 'GET',
      url: '/health/ready',
      headers: { host: '127.0.0.1:3000' },
    });
    const webhook = await composition.app.inject({
      method: 'POST',
      url: '/webhooks/wechat/mock',
      headers: { host: '127.0.0.1:3000' },
      payload: {},
    });
    await composition.close();

    expect(ready.statusCode).toBe(503);
    expect(webhook.statusCode).toBe(503);
  });
});

function localConfig(overrides: Record<string, string> = {}): RuntimeConfig {
  return loadConfig({
    NODE_ENV: 'development',
    PA_LOCAL_DURABLE: 'true',
    DATABASE_URL: 'postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting',
    REDIS_URL: 'redis://127.0.0.1:6379',
    FIELD_ENCRYPTION_KEY: FIELD_KEY,
    PA_LOCAL_DURABLE_SINK_URL: 'http://127.0.0.1:3213/send',
    PA_LOCAL_DURABLE_SINK_TOKEN: 'local_durable_sink_token_0123456789abcdef',
    ...overrides,
  });
}

function localConfigForMode(mode: 'host' | 'compose'): RuntimeConfig {
  return mode === 'host'
    ? localConfig()
    : localConfig({
        PA_LOCAL_DURABLE_DEPLOYMENT: 'compose',
        DATABASE_URL: 'postgresql://parenting:parenting-local-only@postgres:5432/parenting',
        REDIS_URL: 'redis://redis:6379',
        PA_LOCAL_DURABLE_SINK_URL: 'http://mock-channel:3213/send',
      });
}

function zeroCallFactories(): LocalDurableCompositionFactories {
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

function isolatedDatabase(): LocalDurableDatabaseResource & { close: ReturnType<typeof vi.fn> } {
  return fakeDatabase(async (sql) =>
    sql.includes('local_durable_synthetic_marker')
      ? markerRows()
      : { rows: [{ total: '1', foreign_total: '0' }] },
  );
}

function markerRows() {
  return {
    rows: [
      {
        profile_version: LOCAL_DURABLE_SYNTHETIC_MARKER.profileVersion,
        household_id: LOCAL_DURABLE_SYNTHETIC_PROFILE.householdId,
        canary_ciphertext: new TextEncoder().encode(LOCAL_DURABLE_SYNTHETIC_MARKER.canary),
      },
    ],
  };
}

function fakeDatabase(
  queryImplementation: LocalDurableDatabaseResource['query'],
): LocalDurableDatabaseResource & { close: ReturnType<typeof vi.fn> } {
  const transactions: TransactionPort = {
    async withTransaction<T>(operation: (client: Queryable) => Promise<T>): Promise<T> {
      void operation;
      throw new Error('unit test transaction must not run');
    },
  };
  return {
    transactions,
    query: vi.fn(queryImplementation),
    close: vi.fn(async () => undefined),
  };
}

function fakeFieldProtector(): FieldProtector {
  return {
    async protectString(plaintext: string, context: FieldProtectionContext) {
      void context;
      return new TextEncoder().encode(plaintext);
    },
    async revealString(ciphertext: Uint8Array, context: FieldProtectionContext) {
      void context;
      return new TextDecoder().decode(ciphertext);
    },
    async keyedFingerprint() {
      return '0'.repeat(64);
    },
  };
}

function fakeSecurityRecorder(): ChannelWebhookSecurityEventRecorderPort {
  return { async recordRejected() {} };
}
