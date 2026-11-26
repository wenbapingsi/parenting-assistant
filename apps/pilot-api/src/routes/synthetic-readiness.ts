import type { FastifyInstance } from 'fastify';
import {
  LOCAL_PILOT_SYNTHETIC_READINESS_PATH,
  LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE,
} from '../synthetic-admission.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';

export function registerLocalPilotSyntheticReadinessRoute(app: FastifyInstance): void {
  app.get(
    LOCAL_PILOT_SYNTHETIC_READINESS_PATH,
    {
      schema: {
        response: {
          200: strictObjectSchema(['profile', 'status', 'acceptsFamilyData'], {
            profile: { type: 'string' },
            status: { type: 'string' },
            acceptsFamilyData: { type: 'boolean' },
          }),
          ...errorResponseSchemas,
        },
      },
    },
    async () => LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE,
  );
}
