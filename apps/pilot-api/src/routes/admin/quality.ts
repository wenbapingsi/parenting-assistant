import type { FastifyInstance } from 'fastify';
import {
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnValidationError,
  type LocalPilotConversation,
  type LocalPilotTurn,
} from '@parenting-assistant/db';
import type { LocalAlphaProviderAdmin } from '../../local-provider-admin.js';
import { beginLocalPilotOperation } from '../../operation-signal.js';
import { probeLocalRuntimeDependencies } from '../../local-runtime-dependency-status.js';
import {
  buildLocalAlphaQualityRun,
  buildLocalAlphaQualitySnapshot,
  localAlphaQualityRunResponseSchema,
  localAlphaQualitySnapshotResponseSchema,
} from '../../local-quality-diagnostics.js';
import { PilotApiError } from '../../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../../http/schema.js';
import { UUID_V7_PATTERN, requestParameter } from '../../http/request.js';
import { requireSession } from '../../http/session.js';

import type { ValidLocalPilotAppComposition } from '../composition.js';
import {
  type LocalPilotConversationWorkspacePort,
  assertPulledTurn,
} from '../conversation-workspace.js';
import { requireActiveAlphaMember } from '../member-access.js';

export function registerLocalAlphaQualityRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
  workspace: LocalPilotConversationWorkspacePort,
): void {
  app.get(
    '/pilot/v1/admin/quality-diagnostics/snapshot',
    {
      schema: {
        response: { 200: localAlphaQualitySnapshotResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const runtime = await probeLocalRuntimeDependencies({
          sidecarEndpoints: providerAdmin.sidecarEndpoints,
          signal: operation.signal,
        });
        operation.signal.throwIfAborted();
        const providerState = providerAdmin.publicState(false);
        const knowledge = providerAdmin.publicKnowledgeState(false);
        return buildLocalAlphaQualitySnapshot({
          runtime,
          providerState,
          knowledge: Object.freeze({
            engineId: knowledge.engineId,
            configured: knowledge.configured,
          }),
        });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/quality-diagnostics/runs/:requestId',
    {
      schema: {
        params: qualityDiagnosticRunParamsSchema,
        response: { 200: localAlphaQualityRunResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const requestId = requestParameter(request, 'requestId');
        if (!UUID_V7_PATTERN.test(requestId)) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        let turn: LocalPilotTurn | undefined;
        try {
          turn = await workspace.findExact(
            { principal: session.principal, requestId },
            operation.signal,
          );
        } catch (error) {
          if (
            error instanceof LocalPilotTurnValidationError ||
            error instanceof LocalPilotTurnAuthorityError
          ) {
            throw new PilotApiError(404, 'not_found', 'Resource not found');
          }
          throw error;
        }
        if (turn === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        assertPulledTurn(turn, session.principal, requestId);
        let conversation: LocalPilotConversation | undefined;
        try {
          conversation = await workspace.getConversation(
            { principal: session.principal, conversationId: turn.conversationId },
            operation.signal,
          );
        } catch (error) {
          if (
            error instanceof LocalPilotTurnValidationError ||
            error instanceof LocalPilotTurnAuthorityError
          ) {
            throw new PilotApiError(404, 'not_found', 'Resource not found');
          }
          throw error;
        }
        if (conversation === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        if (
          conversation.conversationId !== turn.conversationId ||
          conversation.householdId !== session.principal.householdId ||
          conversation.memberId !== session.principal.memberId ||
          conversation.visibility !== 'member_private'
        ) {
          throw new LocalPilotTurnPersistenceError();
        }
        return buildLocalAlphaQualityRun(
          turn,
          Object.freeze({ providerId: conversation.providerId, model: conversation.model }),
        );
      } finally {
        operation.dispose();
      }
    },
  );
}

const qualityDiagnosticRunParamsSchema = strictObjectSchema(['requestId'], {
  // The handler intentionally maps malformed, absent and cross-member
  // coordinates to the same non-enumerating response.
  requestId: { type: 'string' },
});
