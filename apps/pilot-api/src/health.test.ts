import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { registerLocalPilotHealthRoutes } from './routes/health.js';

it('keeps liveness independent of the database and reports only its current readiness', async () => {
  const app = Fastify();
  const checkReadiness = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  checkReadiness.mockRejectedValueOnce(new Error('private database detail'));
  try {
    await app.register(rateLimit, { max: 1, timeWindow: '1 minute' });
    registerLocalPilotHealthRoutes(app, { checkReadiness });
    for (let i = 0; i < 2; i++) {
      const health = await app.inject({ method: 'GET', url: '/healthz' });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toEqual({ status: 'ok' });
    }
    expect(checkReadiness).not.toHaveBeenCalled();

    const unavailable = await app.inject({ method: 'GET', url: '/readyz' });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json()).toEqual({ status: 'unavailable' });
    const ready = await app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ok' });
    expect(checkReadiness).toHaveBeenCalledTimes(2);
  } finally {
    await app.close();
  }
});

it('shares an in-flight readiness check without delaying liveness', async () => {
  const app = Fastify();
  let finish: (() => void) | undefined;
  const checking = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const checkReadiness = vi.fn(() => checking);
  let requestsStarted = 0;
  try {
    app.addHook('preHandler', async () => {
      requestsStarted += 1;
    });
    registerLocalPilotHealthRoutes(app, { checkReadiness });
    await app.ready();
    const requests = Promise.all([app.inject('/readyz'), app.inject('/readyz')]);
    await vi.waitFor(() => expect(requestsStarted).toBe(2));
    expect(checkReadiness).toHaveBeenCalledOnce();
    expect((await app.inject('/healthz')).statusCode).toBe(200);
    finish?.();
    expect((await requests).map((response) => response.statusCode)).toEqual([200, 200]);
  } finally {
    finish?.();
    await app.close();
  }
});
