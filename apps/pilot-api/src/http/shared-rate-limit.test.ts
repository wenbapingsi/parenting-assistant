import { NodeAes256GcmFieldProtector } from '@parenting-assistant/db';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { registerLocalPilotHealthRoutes } from '../routes/health.js';
import { rewritePilotApiUrl } from './api-path.js';
import { mapError } from './errors.js';
import {
  createWebRateLimitCounter,
  registerWebRateLimit,
  type WebRateLimitCounter,
} from './shared-rate-limit.js';

it('stores only a stable keyed digest scoped to the public origin and the client or member', async () => {
  const protector = new NodeAes256GcmFieldProtector(new Uint8Array(32).fill(5));
  const consumeDigest = vi
    .fn<WebRateLimitCounter['consume']>()
    .mockResolvedValue({ current: 1, ttl: 60_000 });
  const a = createWebRateLimitCounter('https://a.example', protector, consumeDigest);
  const b = createWebRateLimitCounter('https://b.example', protector, consumeDigest);
  const key = 'ip:192.0.2.1';
  await a.consume(key, 60_000);
  await a.consume(key, 60_000);
  await b.consume(key, 60_000);
  await a.consume('member:sample:reader', 60_000);
  const digests = consumeDigest.mock.calls.map(([digest]) => digest);
  expect(digests[0]).toBe(digests[1]);
  expect(new Set(digests).size).toBe(3);
  for (const call of consumeDigest.mock.calls) {
    expect(call).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/u), 60_000]);
  }
  const invalid = createWebRateLimitCounter(
    'https://a.example',
    { keyedFingerprint: async () => key },
    consumeDigest,
  );
  await expect(invalid.consume(key, 60_000)).rejects.toThrow();
  expect(consumeDigest).toHaveBeenCalledTimes(4);
});

it('uses the shared count and remaining milliseconds for both URL prefixes', async () => {
  const consume = vi
    .fn<WebRateLimitCounter['consume']>()
    .mockResolvedValueOnce({ current: 60, ttl: 2500 })
    .mockResolvedValueOnce({ current: 61, ttl: 2001 });
  const app = Fastify({ rewriteUrl: rewritePilotApiUrl });
  try {
    await registerWebRateLimit(app, { consume });
    const handler = vi.fn(async () => 'ok');
    app.get('/pilot/v1/example', handler);
    app.setErrorHandler((error, _request, reply) => {
      const mapped = mapError(error);
      return reply.status(mapped.statusCode).send(mapped.payload);
    });

    const last = await app.inject('/v1/example');
    expect(last.statusCode).toBe(200);
    expect(last.headers['x-ratelimit-remaining']).toBe('0');
    const blocked = await app.inject('/pilot/v1/example');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ code: 'rate_limited', message: 'Request rejected' });
    expect(blocked.headers['retry-after']).toBe('3');
    expect(consume.mock.calls).toEqual([
      ['ip:127.0.0.1', 60_000],
      ['ip:127.0.0.1', 60_000],
    ]);
    expect(handler).toHaveBeenCalledOnce();
  } finally {
    await app.close();
  }
});

it('fails closed with a fixed error for unavailable or invalid counts and still serves probes', async () => {
  const consume = vi
    .fn<WebRateLimitCounter['consume']>()
    .mockRejectedValueOnce(new Error('private storage detail'))
    .mockResolvedValueOnce({ current: 0, ttl: 1 })
    .mockResolvedValueOnce({ current: 60, ttl: NaN });
  const app = Fastify();
  try {
    await registerWebRateLimit(app, { consume });
    const handler = vi.fn(async () => 'ok');
    app.get('/example', handler);
    registerLocalPilotHealthRoutes(app, { checkReadiness: async () => undefined });
    app.setErrorHandler((error, _request, reply) => {
      const mapped = mapError(error);
      return reply.status(mapped.statusCode).send(mapped.payload);
    });

    for (let i = 0; i < 3; i++) {
      const response = await app.inject('/example');
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        code: 'pilot_unavailable',
        message: 'Pilot is unavailable',
      });
    }
    expect(handler).not.toHaveBeenCalled();
    for (const url of ['/healthz', '/readyz']) {
      expect((await app.inject(url)).statusCode).toBe(200);
    }
    expect(consume).toHaveBeenCalledTimes(3);
  } finally {
    await app.close();
  }
});
