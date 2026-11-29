import rateLimit, { type FastifyRateLimitStore } from '@fastify/rate-limit';
import type { FieldProtector } from '@parenting-assistant/db';
import type { FastifyInstance } from 'fastify';
import { PilotApiError } from './errors.js';
import { webRateLimitKey } from './session.js';

const windowMs = 60_000;

export interface WebRateLimitCounter {
  consume(key: string, windowMs: number): Promise<{ current: number; ttl: number }>;
}

export function createWebRateLimitCounter(
  publicOrigin: string,
  protector: Pick<FieldProtector, 'keyedFingerprint'>,
  consumeDigest: WebRateLimitCounter['consume'],
): WebRateLimitCounter {
  return {
    async consume(key, durationMs) {
      const digest = await protector.keyedFingerprint(
        JSON.stringify([publicOrigin, key]),
        'web-rate-limit:v1',
      );
      if (!/^[a-f0-9]{64}$/u.test(digest)) throw new Error('Invalid rate limit fingerprint');
      return consumeDigest(digest, durationMs);
    },
  };
}

function sharedStore(counter: WebRateLimitCounter) {
  async function readUsage(key: string, durationMs: number) {
    const usage = await counter.consume(key, durationMs);
    if (
      !Number.isSafeInteger(usage.current) ||
      usage.current < 1 ||
      !Number.isSafeInteger(usage.ttl) ||
      usage.ttl < 1 ||
      usage.ttl > durationMs
    ) {
      throw new Error('Invalid counter result');
    }
    return usage;
  }
  return class implements FastifyRateLimitStore {
    incr(
      key: string,
      callback: Parameters<FastifyRateLimitStore['incr']>[1],
      timeWindow = windowMs,
    ): void {
      void readUsage(key, timeWindow).then(
        (usage) => callback(null, usage),
        () => callback(new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable')),
      );
    }

    child(): FastifyRateLimitStore {
      return this;
    }
  };
}

export async function registerWebRateLimit(app: FastifyInstance, counter?: WebRateLimitCounter) {
  await app.register(rateLimit, {
    global: true,
    max: 60,
    timeWindow: windowMs,
    keyGenerator: webRateLimitKey,
    errorResponseBuilder: () => new PilotApiError(429, 'rate_limited', 'Request rejected'),
    ...(counter && { store: sharedStore(counter) }),
  });
}
