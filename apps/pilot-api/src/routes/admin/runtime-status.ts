import type { FastifyInstance } from 'fastify';
import { beginLocalPilotOperation } from '../../operation-signal.js';
import {
  probeLocalRuntimeDependencies,
  type SidecarEndpoints,
} from '../../local-runtime-dependency-status.js';
import { errorResponseSchemas, strictObjectSchema } from '../../http/schema.js';
import { requireSession } from '../../http/session.js';

import type { ValidLocalPilotAppComposition } from '../composition.js';
import { requireActiveAlphaMember } from '../member-access.js';

export function registerLocalAlphaRuntimeStatusRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  sidecarEndpoints: SidecarEndpoints,
): void {
  app.get(
    '/pilot/v1/admin/local-runtime-status',
    {
      schema: {
        response: { 200: localRuntimeStatusResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return await probeLocalRuntimeDependencies({
          sidecarEndpoints,
          webOrigin: 'https://' + request.raw.headers.host,
          signal: operation.signal,
        });
      } finally {
        operation.dispose();
      }
    },
  );
}

const localRuntimeServiceResponseSchema = strictObjectSchema(
  ['id', 'label', 'status', 'endpoint', 'optional'],
  {
    id: { type: 'string', enum: ['alpha_web', 'anythingllm', 'docling'] },
    label: { type: 'string', enum: ['Alpha Web', 'AnythingLLM', 'Docling'] },
    status: { type: 'string', enum: ['ready', 'unavailable'] },
    endpoint: {
      type: 'string',
      maxLength: 512,
    },
    optional: { type: 'boolean' },
  },
);

const localRuntimeStatusResponseSchema = strictObjectSchema(
  ['schemaVersion', 'checkedAt', 'services'],
  {
    schemaVersion: { type: 'string', const: '1' },
    checkedAt: { type: 'string' },
    services: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: localRuntimeServiceResponseSchema,
    },
  },
);
