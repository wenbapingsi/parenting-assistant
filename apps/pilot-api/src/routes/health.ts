import type { LocalPilotRuntimeDatabaseBundle } from '@parenting-assistant/db';
import type { FastifyInstance } from 'fastify';
import { strictObjectSchema } from '../http/schema.js';

const ok = { status: 'ok' } as const;
const unavailable = { status: 'unavailable' } as const;
const statusSchema = strictObjectSchema(['status'], {
  status: { type: 'string', enum: ['ok', 'unavailable'] },
});

export function registerLocalPilotHealthRoutes(
  app: FastifyInstance,
  database: Pick<LocalPilotRuntimeDatabaseBundle, 'checkReadiness'>,
): void {
  app.get('/healthz', {
    config: { rateLimit: false },
    schema: { response: { 200: statusSchema } },
    handler: async () => ok,
  });

  let pending: Promise<void> | undefined;
  app.get('/readyz', {
    config: { rateLimit: false },
    schema: { response: { 200: statusSchema, 503: statusSchema } },
    handler: async (_request, reply) => {
      try {
        pending ??= database.checkReadiness().finally(() => {
          pending = undefined;
        });
        await pending;
        return ok;
      } catch {
        return reply.code(503).send(unavailable);
      }
    },
  });
}
