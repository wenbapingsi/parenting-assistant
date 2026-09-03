import { describe, expect, it, vi } from 'vitest';

import { TrustedTextRuntime } from '@parenting-assistant/agent';
import {
  MockChannelAdapter,
  createMockWebhookSignature,
  type ChannelAdapter,
} from '@parenting-assistant/channels';
import { loadConfig } from '@parenting-assistant/config';
import { MockGenerationProvider } from '@parenting-assistant/providers';

import { buildApp } from './app.js';

describe('service health', () => {
  it('reports liveness without leaking configuration', async () => {
    const app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }) });
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('enforces an optional exact Host allowlist without changing the default API', async () => {
    const defaultApp = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }) });
    const defaultResponse = await defaultApp.inject({
      method: 'GET',
      url: '/health/live',
      headers: { host: 'rebound.example.test' },
    });
    await defaultApp.close();

    const restrictedApp = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      allowedHost: '127.0.0.1:3211',
    });
    const accepted = await restrictedApp.inject({
      method: 'GET',
      url: '/health/live',
      headers: { host: '127.0.0.1:3211' },
    });
    const rebound = await restrictedApp.inject({
      method: 'GET',
      url: '/health/live',
      headers: { host: '127.0.0.1:3211.attacker.example' },
    });
    const differentPort = await restrictedApp.inject({
      method: 'GET',
      url: '/health/live',
      headers: { host: '127.0.0.1:3212' },
    });
    await restrictedApp.close();

    expect(defaultResponse.statusCode).toBe(200);
    expect(accepted.statusCode).toBe(200);
    for (const rejected of [rebound, differentPort]) {
      expect(rejected.statusCode).toBe(403);
      expect(rejected.json()).toEqual({
        code: 'invalid_host',
        message: 'Request host is not allowed',
      });
    }
  });

  it('reports failed production readiness by machine-readable codes only', async () => {
    const app = await buildApp({ config: loadConfig({ NODE_ENV: 'production' }) });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain('secret');
    const payload = response.json<{ status: string; failedChecks: string[] }>();
    expect(payload.status).toBe('not_ready');
    expect(payload.failedChecks).toEqual(
      expect.arrayContaining(['DATABASE_UNAVAILABLE', 'FIELD_PROTECTION_UNAVAILABLE']),
    );
    expect(payload.failedChecks).not.toContain('QUEUE_UNAVAILABLE');
  });

  it('fails production readiness when the verified webhook composition is missing', async () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/synthetic',
      REDIS_URL: 'redis://localhost:6379',
      FIELD_ENCRYPTION_KEYRING: fieldEncryptionKeyring(5),
      OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
      OBJECT_STORAGE_BUCKET: 'synthetic-private',
      OBJECT_STORAGE_ACCESS_KEY: 'synthetic-access',
      OBJECT_STORAGE_SECRET_KEY: 'synthetic-secret',
      WECHAT_ADAPTER: 'official',
      WECHAT_PRODUCTION_VERIFIED: 'true',
      WECHAT_OUTBOUND_ENABLED: 'false',
      GENERATION_PROVIDER: 'mock',
    });
    const app = await buildApp({ config });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(response.statusCode).toBe(503);
    const payload = response.json<{ status: string; failedChecks: string[] }>();
    expect(payload.status).toBe('not_ready');
    expect(payload.failedChecks).toContain('WEBHOOK_COMPOSITION_MISSING');
  });

  it('fails closed when a runtime dependency probe is unavailable or throws', async () => {
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      readiness: [
        {
          name: 'database_connectivity',
          failureCode: 'DATABASE_UNAVAILABLE',
          check: async () => false,
        },
        {
          name: 'queue_connectivity',
          failureCode: 'QUEUE_UNAVAILABLE',
          check: () => {
            throw new Error('sensitive connection detail');
          },
        },
      ],
    });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'not_ready',
      failedChecks: ['DATABASE_UNAVAILABLE', 'QUEUE_UNAVAILABLE'],
    });
    expect(response.body).not.toContain('sensitive connection detail');
  });

  it('never reflects invalid custom readiness labels or failure details', async () => {
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      readiness: [
        {
          name: 'redis://user:secret@example.test',
          failureCode: 'connection failed with password=secret',
          check: () => false,
        },
      ],
    });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'not_ready',
      failedChecks: ['RUNTIME_DEPENDENCY_UNAVAILABLE'],
    });
    expect(response.body).not.toMatch(/password|secret|redis:\/\//u);
  });

  it('coalesces concurrent hung probes and aborts the underlying check on timeout', async () => {
    let calls = 0;
    let observedSignal: AbortSignal | undefined;
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      readiness: [
        {
          name: 'database_connectivity',
          failureCode: 'DATABASE_UNAVAILABLE',
          timeoutMs: 100,
          check: (signal) => {
            calls += 1;
            observedSignal = signal;
            return new Promise<boolean>((resolve) => {
              signal.addEventListener('abort', () => resolve(false), { once: true });
            });
          },
        },
      ],
    });

    const [first, second] = await Promise.all([
      app.inject({ method: 'GET', url: '/health/ready' }),
      app.inject({ method: 'GET', url: '/health/ready' }),
    ]);
    const cached = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(first.statusCode).toBe(503);
    expect(second.statusCode).toBe(503);
    expect(cached.statusCode).toBe(503);
    expect(calls).toBe(1);
    expect(observedSignal?.aborted).toBe(true);
  });

  it('rejects production webhook traffic when configured channel approval is absent', async () => {
    let ingressCalls = 0;
    const app = await buildApp({
      config: productionConfig({ WECHAT_PRODUCTION_VERIFIED: 'false' }),
      webhook: {
        adapter: verifiedProductionAdapter(),
        durability: 'postgresql',
        securityRecorder: noopSecurityRecorder(),
        securityEventDurability: 'postgresql',
        ingress: {
          acceptInbound: async () => {
            ingressCalls += 1;
            return { duplicate: false, inboundEventId: '00000000-0000-7000-8000-000000000001' };
          },
        },
      },
      runtimeDependencies: alwaysReadyRuntimeDependencies(),
    });

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/wechat/mock',
      payload: {},
    });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(ingressCalls).toBe(0);
  });

  it('rejects production webhook traffic while a required runtime dependency is down', async () => {
    let ingressCalls = 0;
    const app = await buildApp({
      config: productionConfig(),
      webhook: {
        adapter: verifiedProductionAdapter(),
        durability: 'postgresql',
        securityRecorder: noopSecurityRecorder(),
        securityEventDurability: 'postgresql',
        ingress: {
          acceptInbound: async () => {
            ingressCalls += 1;
            return { duplicate: false, inboundEventId: '00000000-0000-7000-8000-000000000001' };
          },
        },
      },
      runtimeDependencies: {
        ...alwaysReadyRuntimeDependencies(),
        database: async () => false,
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/wechat/mock',
      payload: {},
    });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(ingressCalls).toBe(0);
  });

  it.each([
    ['production', 'missing'],
    ['production', 'memory'],
    ['persistent synthetic', 'missing'],
    ['persistent synthetic', 'memory'],
  ] as const)(
    'fails closed for %s webhook traffic when the security recorder is %s',
    async (environment, recorderMode) => {
      const persistent = environment === 'persistent synthetic';
      const config = persistent ? persistentSyntheticConfig() : productionConfig();
      const adapter = persistent
        ? new MockChannelAdapter({
            secret: config.MOCK_CHANNEL_SECRET,
            accountId: 'synthetic-account',
          })
        : verifiedProductionAdapter();
      const app = await buildApp({
        config,
        webhook: {
          adapter,
          durability: 'postgresql',
          ingress: {
            acceptInbound: async () => ({
              duplicate: false,
              inboundEventId: '00000000-0000-7000-8000-000000000001',
            }),
          },
          ...(recorderMode === 'memory'
            ? {
                securityRecorder: noopSecurityRecorder(),
                securityEventDurability: 'memory' as const,
              }
            : {}),
        },
        runtimeDependencies: alwaysReadyRuntimeDependencies(),
      });

      const ready = await app.inject({ method: 'GET', url: '/health/ready' });
      const webhook = await app.inject({
        method: 'POST',
        url: '/webhooks/wechat/mock',
        payload: {},
      });
      await app.close();

      expect(ready.statusCode).toBe(503);
      expect(ready.json<{ failedChecks: string[] }>().failedChecks).toContain(
        'DURABLE_WEBHOOK_SECURITY_RECORDER_MISSING',
      );
      expect(webhook.statusCode).toBe(503);
      expect(webhook.json()).toEqual({
        code: 'channel_unavailable',
        message: 'Channel is not configured',
      });
    },
  );

  it('fails closed when persistent synthetic mode receives a non-mock adapter', async () => {
    const app = await buildApp({
      config: persistentSyntheticConfig(),
      webhook: {
        adapter: verifiedProductionAdapter(),
        durability: 'postgresql',
        securityRecorder: noopSecurityRecorder(),
        securityEventDurability: 'postgresql',
        ingress: {
          acceptInbound: async () => ({
            duplicate: false,
            inboundEventId: '00000000-0000-7000-8000-000000000001',
          }),
        },
      },
      runtimeDependencies: alwaysReadyRuntimeDependencies(),
    });

    const ready = await app.inject({ method: 'GET', url: '/health/ready' });
    const webhook = await app.inject({
      method: 'POST',
      url: '/webhooks/wechat/mock',
      payload: {},
    });
    await app.close();

    expect(ready.statusCode).toBe(503);
    expect(ready.json<{ failedChecks: string[] }>().failedChecks).toContain(
      'PERSISTENT_SYNTHETIC_WEBHOOK_ADAPTER_NOT_MOCK',
    );
    expect(webhook.statusCode).toBe(503);
  });

  it('does not probe or gate webhook acceptance and API readiness on queue connectivity', async () => {
    const now = new Date('2026-08-14T03:00:00.000Z');
    const config = persistentSyntheticConfig();
    const adapter = new MockChannelAdapter({
      secret: config.MOCK_CHANNEL_SECRET,
      accountId: 'synthetic-account',
      now: () => now,
    });
    const queue = vi.fn(async () => false);
    const runtimeDependencies = {
      ...alwaysReadyRuntimeDependencies(),
      queue,
    };
    const app = await buildApp({
      config,
      webhook: {
        adapter,
        durability: 'postgresql',
        securityRecorder: noopSecurityRecorder(),
        securityEventDurability: 'postgresql',
        ingress: {
          acceptInbound: async () => ({
            duplicate: false,
            inboundEventId: '00000000-0000-7000-8000-000000000001',
          }),
        },
      },
      runtimeDependencies,
    });
    const body = JSON.stringify({
      event_id: 'queue-independent-event',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'queue-independent-body',
    });
    const timestamp = String(Math.floor(now.valueOf() / 1_000));
    const nonce = 'queue-independent-nonce';

    const ready = await app.inject({ method: 'GET', url: '/health/ready' });
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/wechat/mock',
      payload: body,
      headers: {
        'content-type': 'application/json',
        'x-mock-timestamp': timestamp,
        'x-mock-nonce': nonce,
        'x-mock-signature': createMockWebhookSignature(
          config.MOCK_CHANNEL_SECRET,
          timestamp,
          nonce,
          body,
        ),
      },
    });
    await app.close();

    expect(ready.statusCode).toBe(200);
    expect(response.statusCode).toBe(202);
    expect(queue).not.toHaveBeenCalled();
  });

  it('rejects a verified production adapter attached to the wrong channel route', async () => {
    const app = await buildApp({
      config: productionConfig(),
      webhook: {
        adapter: { ...verifiedProductionAdapter(), channel: 'not-wechat' },
        durability: 'postgresql',
        securityRecorder: noopSecurityRecorder(),
        securityEventDurability: 'postgresql',
        ingress: {
          acceptInbound: async () => ({
            duplicate: false,
            inboundEventId: '00000000-0000-7000-8000-000000000001',
          }),
        },
      },
      runtimeDependencies: alwaysReadyRuntimeDependencies(),
    });

    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json<{ failedChecks: string[] }>().failedChecks).toContain(
      'WEBHOOK_ADAPTER_CHANNEL_MISMATCH',
    );
  });

  it('fails production readiness when governance composition is omitted', async () => {
    const app = await buildApp({
      config: productionConfig(),
      webhook: {
        adapter: verifiedProductionAdapter(),
        durability: 'postgresql',
        securityRecorder: noopSecurityRecorder(),
        securityEventDurability: 'postgresql',
        ingress: {
          acceptInbound: async () => ({
            duplicate: false,
            inboundEventId: '00000000-0000-7000-8000-000000000001',
          }),
        },
      },
      runtimeDependencies: alwaysReadyRuntimeDependencies(),
    });

    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json<{ failedChecks: string[] }>().failedChecks).toEqual([
      'GENERATION_PROVIDER_INCOMPLETE',
      'GOVERNANCE_COMPOSITION_MISSING',
    ]);
  });
});

function productionConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/synthetic',
    REDIS_URL: 'redis://localhost:6379',
    FIELD_ENCRYPTION_KEYRING: fieldEncryptionKeyring(5),
    OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
    OBJECT_STORAGE_BUCKET: 'synthetic-private',
    OBJECT_STORAGE_ACCESS_KEY: 'synthetic-access',
    OBJECT_STORAGE_SECRET_KEY: 'synthetic-secret',
    WECHAT_ADAPTER: 'official',
    WECHAT_PRODUCTION_VERIFIED: 'true',
    WECHAT_OUTBOUND_ENABLED: 'false',
    GENERATION_PROVIDER: 'openai',
    OPENAI_API_KEY: 'synthetic-key',
    OPENAI_MODEL: 'synthetic-model',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true',
    GENERATION_PROVIDER_RETENTION: 'contractual',
    ...overrides,
  });
}

function persistentSyntheticConfig() {
  return loadConfig({
    NODE_ENV: 'development',
    PA_PERSISTENT_SYNTHETIC: 'true',
    DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic',
    REDIS_URL: 'redis://127.0.0.1:6379/15',
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 17).toString('base64url'),
    PA_SYNTHETIC_QUEUE_NAMESPACE: 'p13_0123456789abcdef',
    PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'p13_0123456789abcdef',
    PA_SYNTHETIC_SINK_URL: 'http://127.0.0.1:3213/send',
    PA_SYNTHETIC_SINK_TOKEN: 'synthetic_sink_token_0123456789abcdef',
  });
}

function verifiedProductionAdapter(): ChannelAdapter {
  return {
    id: 'official-wechat',
    channel: 'wechat',
    deployment: {
      kind: 'production',
      verification: {
        status: 'verified',
        verificationId: 'synthetic-verification',
        verifiedAt: '2026-08-14T01:00:00.000Z',
      },
    },
    capabilities: {
      inbound: ['text'],
      outbound: ['text'],
      supportsAsyncReply: true,
      supportsDeliveryReceipt: false,
      supportsIdempotentSend: true,
      maxPayloadBytes: 256 * 1024,
      activeWindowPolicy: 'synthetic test policy',
    },
    verifyAndNormalizeInbound: async () => {
      throw new Error('production gate must reject before adapter invocation');
    },
    send: async () => {
      throw new Error('production gate must reject before outbound invocation');
    },
  };
}

function alwaysReadyRuntimeDependencies() {
  return {
    database: async () => true,
    fieldProtection: async () => true,
  };
}

function noopSecurityRecorder() {
  return { recordRejected: async () => undefined };
}

function fieldEncryptionKeyring(seed: number): string {
  return JSON.stringify({
    activeKeyId: 'enc-test',
    fingerprintKeyId: 'enc-test',
    paf1DecryptionKeyId: 'enc-test',
    keys: [{ keyId: 'enc-test', masterKey: Buffer.alloc(32, seed).toString('base64url') }],
  });
}

describe('mock WeChat webhook', () => {
  const now = new Date('2026-08-14T03:00:00.000Z');
  const secret = 'synthetic-channel-secret';

  function setup() {
    let modelCalls = 0;
    const adapter = new MockChannelAdapter({
      secret,
      accountId: 'synthetic-account',
      now: () => now,
    });
    const runtime = new TrustedTextRuntime({
      generationProvider: new MockGenerationProvider(() => {
        modelCalls += 1;
        throw new Error('Webhook acknowledgement must not call the model');
      }),
      now: () => now,
    });
    return { adapter, runtime, modelCalls: () => modelCalls };
  }

  function signedRequest(body: string, signatureOverride?: string) {
    const timestamp = String(Math.floor(now.valueOf() / 1000));
    const nonce = 'synthetic-nonce';
    return {
      method: 'POST' as const,
      url: '/webhooks/wechat/mock',
      payload: body,
      headers: {
        'content-type': 'application/json',
        'x-mock-timestamp': timestamp,
        'x-mock-nonce': nonce,
        'x-mock-signature':
          signatureOverride ?? createMockWebhookSignature(secret, timestamp, nonce, body),
      },
    };
  }

  it('verifies, persists, and acknowledges without model inference', async () => {
    const services = setup();
    const securityRecorder = { recordRejected: vi.fn(async () => undefined) };
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: services.runtime,
        securityRecorder,
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-1',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: '宝宝多大开始刷牙？',
    });

    const first = await app.inject(signedRequest(body));
    const duplicate = await app.inject(signedRequest(body));
    await app.close();

    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({ accepted: true, duplicate: false });
    expect(duplicate.statusCode).toBe(202);
    expect(duplicate.json()).toMatchObject({ accepted: true, duplicate: true });
    expect(services.runtime.inboundStore.eventCount).toBe(1);
    expect(services.runtime.inboundStore.outboxJobCount).toBe(1);
    expect(services.modelCalls()).toBe(0);
    expect(securityRecorder.recordRejected).not.toHaveBeenCalled();
  });

  it('records an in-memory ingress conflict carried by ChannelError and returns 409', async () => {
    const services = setup();
    const securityRecorder = { recordRejected: vi.fn(async () => undefined) };
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: services.runtime,
        securityRecorder,
      },
    });
    const firstBody = JSON.stringify({
      event_id: 'api-event-channel-conflict',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'first authenticated callback',
    });
    const conflictingBody = JSON.stringify({
      event_id: 'api-event-channel-conflict',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'different authenticated callback',
    });

    const first = await app.inject(signedRequest(firstBody));
    const conflict = await app.inject(signedRequest(conflictingBody));
    await app.close();

    expect(first.statusCode).toBe(202);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({
      code: 'inbound_event_conflict',
      message: 'Callback rejected',
    });
    expect(securityRecorder.recordRejected).toHaveBeenCalledWith(
      {
        channel: 'mock-wechat',
        adapterId: 'mock-wechat',
        reasonCode: 'INBOUND_EVENT_CONFLICT',
      },
      expect.any(AbortSignal),
    );
  });

  it('rejects an invalid signature without creating a message', async () => {
    const services = setup();
    const securityRecorder = { recordRejected: vi.fn(async () => undefined) };
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: services.runtime,
        securityRecorder,
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-invalid',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'synthetic callback',
    });

    const response = await app.inject(signedRequest(body, '0'.repeat(64)));
    await app.close();

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      code: 'invalid_callback_authentication',
      message: 'Callback rejected',
    });
    expect(securityRecorder.recordRejected).toHaveBeenCalledWith(
      {
        channel: 'mock-wechat',
        adapterId: 'mock-wechat',
        reasonCode: 'INVALID_SIGNATURE',
      },
      expect.any(AbortSignal),
    );
    expect(services.runtime.inboundStore.eventCount).toBe(0);
    expect(services.runtime.inboundStore.messageCount).toBe(0);
  });

  it('records an expired signed callback with the fixed body-free reason', async () => {
    const services = setup();
    const securityRecorder = { recordRejected: vi.fn(async () => undefined) };
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: services.runtime,
        securityRecorder,
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-expired',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'sensitive expired callback body',
    });
    const timestamp = String(Math.floor(now.valueOf() / 1_000) - 600);
    const nonce = 'expired-nonce';

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/wechat/mock',
      payload: body,
      headers: {
        'content-type': 'application/json',
        'x-mock-timestamp': timestamp,
        'x-mock-nonce': nonce,
        'x-mock-signature': createMockWebhookSignature(secret, timestamp, nonce, body),
      },
    });
    await app.close();

    expect(response.statusCode).toBe(401);
    expect(securityRecorder.recordRejected).toHaveBeenCalledWith(
      {
        channel: 'mock-wechat',
        adapterId: 'mock-wechat',
        reasonCode: 'REPLAY_WINDOW_EXCEEDED',
      },
      expect.any(AbortSignal),
    );
    expect(JSON.stringify(securityRecorder.recordRejected.mock.calls)).not.toContain(
      'sensitive expired callback body',
    );
  });

  it('waits for the independent security-event commit before returning 401', async () => {
    const services = setup();
    let releaseCommit: (() => void) | undefined;
    const securityRecorder = {
      recordRejected: vi.fn(
        async () =>
          await new Promise<void>((resolve) => {
            releaseCommit = resolve;
          }),
      ),
    };
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: services.runtime,
        securityRecorder,
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-security-latch',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'security latch callback',
    });
    let responseSettled = false;

    const responsePromise = app.inject(signedRequest(body, '0'.repeat(64))).finally(() => {
      responseSettled = true;
    });
    await vi.waitFor(() => expect(securityRecorder.recordRejected).toHaveBeenCalledOnce());
    expect(responseSettled).toBe(false);
    expect(releaseCommit).toBeTypeOf('function');
    releaseCommit?.();
    const response = await responsePromise;
    await app.close();

    expect(response.statusCode).toBe(401);
  });

  it('returns a fixed 503 when the security-event commit fails', async () => {
    const services = setup();
    const sensitiveFailure = 'postgresql://private-security-event-error';
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: services.runtime,
        securityRecorder: {
          recordRejected: async () => {
            throw new Error(sensitiveFailure);
          },
        },
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-security-failure',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'security recorder failure callback',
    });

    const response = await app.inject(signedRequest(body, '0'.repeat(64)));
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: 'channel_unavailable',
      message: 'Channel is not configured',
    });
    expect(response.body).not.toContain(sensitiveFailure);
  });

  it('aborts a hung security-event commit at its fixed deadline and returns 503', async () => {
    const services = setup();
    let recorderSignal: AbortSignal | undefined;
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: services.runtime,
        securityRecorder: {
          recordRejected: async (_input, signal) => {
            recorderSignal = signal;
            await new Promise<void>((resolve) => {
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        },
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-security-timeout',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'security recorder timeout callback',
    });

    const response = await app.inject(signedRequest(body, '0'.repeat(64)));
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(recorderSignal?.aborted).toBe(true);
    expect(response.json()).toEqual({
      code: 'channel_unavailable',
      message: 'Channel is not configured',
    });
  });

  it('maps malformed JSON to a stable 400 without persisting it', async () => {
    const services = setup();
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: { adapter: services.adapter, ingress: services.runtime },
    });

    const response = await app.inject(signedRequest('{bad json'));
    await app.close();

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      code: 'invalid_inbound_payload',
      message: 'Request body is invalid',
    });
    expect(services.runtime.inboundStore.eventCount).toBe(0);
    expect(services.runtime.inboundStore.messageCount).toBe(0);
  });

  it('awaits the durable ingress commit before acknowledging the callback', async () => {
    const services = setup();
    let committed = false;
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: {
          acceptInbound: async (event) => {
            await Promise.resolve();
            const result = services.runtime.acceptInbound(event);
            committed = true;
            return result;
          },
        },
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-durable',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'synthetic durable callback',
    });

    const response = await app.inject(signedRequest(body));
    await app.close();

    expect(response.statusCode).toBe(202);
    expect(committed).toBe(true);
  });

  it('maps a durable idempotency collision to a generic response without tenant data', async () => {
    const services = setup();
    const securityRecorder = { recordRejected: vi.fn(async () => undefined) };
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: {
        adapter: services.adapter,
        ingress: {
          acceptInbound: () => {
            throw Object.assign(new Error('private database detail'), {
              code: 'INBOUND_EVENT_CONFLICT',
            });
          },
        },
        securityRecorder,
      },
    });
    const body = JSON.stringify({
      event_id: 'api-event-conflict',
      account_id: 'synthetic-account',
      user_id: 'synthetic-user',
      type: 'text',
      text: 'synthetic conflict callback',
    });

    const response = await app.inject(signedRequest(body));
    await app.close();

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      code: 'inbound_event_conflict',
      message: 'Callback rejected',
    });
    expect(response.body).not.toContain('private database detail');
    expect(securityRecorder.recordRejected).toHaveBeenCalledWith(
      {
        channel: 'mock-wechat',
        adapterId: 'mock-wechat',
        reasonCode: 'INBOUND_EVENT_CONFLICT',
      },
      expect.any(AbortSignal),
    );
  });
});
