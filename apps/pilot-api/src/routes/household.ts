import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LocalPilotDeletionPersistenceError,
  type LocalPilotHouseholdDeletionResult,
} from '@parenting-assistant/db';
import { beginLocalPilotOperation } from '../operation-signal.js';
import type { LocalPilotPrincipal } from '../session-codec.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { hasExactSingleRawHeader } from '../http/transport.js';
import {
  UUID_V7_PATTERN,
  exactPlainDataRecord,
  isCanonicalIsoInstant,
  requiredBodyString,
  requiredCanonicalIdempotencyKey,
} from '../http/request.js';
import {
  clearSessionCookie,
  requireCsrf,
  requireSession,
  requireSyntheticPrincipal,
} from '../http/session.js';
import type { ValidLocalPilotAppComposition } from './composition.js';

const HOUSEHOLD_DELETION_CONFIRMATION = 'DELETE_HOUSEHOLD' as const;

function isExactHouseholdDeletionBody(value: unknown): boolean {
  try {
    const candidate = exactPlainDataRecord(value, ['confirmation']);
    return (
      Object.hasOwn(candidate, 'confirmation') &&
      candidate['confirmation'] === HOUSEHOLD_DELETION_CONFIRMATION
    );
  } catch {
    return false;
  }
}

function assertDeletionReceipt(
  receipt: LocalPilotHouseholdDeletionResult,
  principal: LocalPilotPrincipal,
  requestId: string,
): void {
  if (
    receipt.requestId !== requestId ||
    receipt.householdId !== principal.householdId ||
    receipt.requestedByMemberId !== principal.memberId ||
    receipt.status !== 'stop_use_committed' ||
    receipt.stopUseEpoch !== 1 ||
    typeof receipt.stoppedAt !== 'string' ||
    !isCanonicalIsoInstant(receipt.stoppedAt) ||
    typeof receipt.replayed !== 'boolean'
  ) {
    throw new LocalPilotDeletionPersistenceError();
  }
}

const deletionReceiptResponseSchema = strictObjectSchema(
  ['requestId', 'status', 'stopUseEpoch', 'stoppedAt', 'replayed'],
  {
    requestId: { type: 'string' },
    status: { type: 'string', const: 'stop_use_committed' },
    stopUseEpoch: { type: 'integer', minimum: 1 },
    stoppedAt: { type: 'string' },
    replayed: { type: 'boolean' },
  },
);

export function registerLocalPilotHouseholdRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  syntheticHttps: boolean,
): void {
  app.post(
    '/pilot/v1/household/deletion-requests',
    {
      preValidation: async (request: FastifyRequest) => {
        if (
          !hasExactSingleRawHeader(request, 'content-type', 'application/json') ||
          !isExactHouseholdDeletionBody(request.body)
        ) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
      },
      schema: {
        body: strictObjectSchema(['confirmation'], {
          confirmation: { type: 'string', const: HOUSEHOLD_DELETION_CONFIRMATION },
        }),
        response: {
          200: deletionReceiptResponseSchema,
          201: deletionReceiptResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireSyntheticPrincipal(session.principal, syntheticHttps);
        requireCsrf(request, composition.sessionCodec, session);
        const idempotencyKey = requiredCanonicalIdempotencyKey(request);
        const confirmation = requiredBodyString(request, 'confirmation', 16, 16);
        if (confirmation !== HOUSEHOLD_DELETION_CONFIRMATION) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }

        let requestId: string;
        try {
          operation.signal.throwIfAborted();
          requestId = await composition.requestIdDeriver.derive(session.principal, idempotencyKey);
          operation.signal.throwIfAborted();
        } catch {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }
        if (!UUID_V7_PATTERN.test(requestId) || requestId === idempotencyKey) {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }

        const receipt = await composition.runtimeDatabase.requestHouseholdDeletion(
          { principal: session.principal, requestId },
          operation.signal,
        );
        assertDeletionReceipt(receipt, session.principal, requestId);
        clearSessionCookie(reply);
        return reply.status(receipt.replayed ? 200 : 201).send({
          requestId: receipt.requestId,
          status: receipt.status,
          stopUseEpoch: receipt.stopUseEpoch,
          stoppedAt: receipt.stoppedAt,
          replayed: receipt.replayed,
        });
      } finally {
        operation.dispose();
      }
    },
  );
}
