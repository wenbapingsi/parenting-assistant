import { describe, expect, it } from 'vitest';

import { TrustedTextRuntime } from '@parenting-assistant/agent';
import { MockChannelAdapter, createMockWebhookSignature } from '@parenting-assistant/channels';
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
    expect(response.json()).toMatchObject({ status: 'not_ready' });
  });

  it('fails production readiness when the verified webhook composition is missing', async () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/synthetic',
      REDIS_URL: 'redis://localhost:6379',
      FIELD_ENCRYPTION_KEY: 'synthetic-test-key',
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
});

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
      webhook: services,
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
      webhook: services,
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
      webhook: services,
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
});
