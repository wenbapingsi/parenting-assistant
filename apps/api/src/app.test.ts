import { describe, expect, it } from 'vitest';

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

  it('reports failed production readiness by machine-readable codes only', async () => {
    const app = await buildApp({ config: loadConfig({ NODE_ENV: 'production' }) });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain('secret');
    const payload = response.json<{ status: string; failedChecks: string[] }>();
    expect(payload.status).toBe('not_ready');
    expect(payload.failedChecks).toEqual(
      expect.arrayContaining([
        'DATABASE_UNAVAILABLE',
        'QUEUE_UNAVAILABLE',
        'FIELD_PROTECTION_UNAVAILABLE',
      ]),
    );
  });

  it('fails production readiness when the verified webhook composition is missing', async () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/synthetic',
      REDIS_URL: 'redis://localhost:6379',
      FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64url'),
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

  it('rejects a verified production adapter attached to the wrong channel route', async () => {
    const app = await buildApp({
      config: productionConfig(),
      webhook: {
        adapter: { ...verifiedProductionAdapter(), channel: 'not-wechat' },
        durability: 'postgresql',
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
      'GOVERNANCE_COMPOSITION_MISSING',
    ]);
  });
});

function productionConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/synthetic',
    REDIS_URL: 'redis://localhost:6379',
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64url'),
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
    queue: async () => true,
    fieldProtection: async () => true,
  };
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
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: { adapter: services.adapter, ingress: services.runtime },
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
  });

  it('rejects an invalid signature without creating a message', async () => {
    const services = setup();
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test' }),
      webhook: { adapter: services.adapter, ingress: services.runtime },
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
    expect(services.runtime.inboundStore.eventCount).toBe(0);
    expect(services.runtime.inboundStore.messageCount).toBe(0);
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
  });
});
