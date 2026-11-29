import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  LocalPilotConversationReplayConflictError,
  type LocalPilotTurn,
  type StoredLocalPilotTurn,
  type SetLocalPilotTurnFeedbackInput,
} from '@parenting-assistant/db';
import {
  type LocalRealTextAlphaAsq3ReportBinding,
  type LocalRealTextAlphaBoundGenerationProvider,
  type LocalRealTextAlphaChildResourceTarget,
  classifyLocalRealTextAlphaChildResourceSelection,
  effectiveLocalRealTextAlphaChildResourceTarget,
  isLocalRealTextAlphaTopicFreeContextualFollowUp,
} from '@parenting-assistant/local-alpha-core';
import type { LocalAlphaProviderAdmin } from '../local-provider-admin.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import type { LocalPilotPrincipal } from '../session-codec.js';
import { isExactLocalPilotSyntheticTurnBody } from '../synthetic-admission.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { hasExactSingleRawHeader } from '../http/transport.js';
import {
  UUID_V7_PATTERN,
  exactPlainDataRecord,
  requestParameter,
  requiredBodyString,
  requiredCanonicalIdempotencyKey,
} from '../http/request.js';
import { requireCsrf, requireSession, requireSyntheticPrincipal } from '../http/session.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import {
  type LocalPilotConversationWorkspacePort,
  assertPulledTurn,
  requireConversationWorkspace,
} from './conversation-workspace.js';
import { exactAsq3RequestRecord } from './document-input.js';
import {
  conversationSessionBinding,
  recheckConversationSession,
  requireActiveAlphaMember,
} from './member-access.js';
import { ConversationStream } from './conversation-stream.js';

import {
  type ConversationChildResourceTargetDisposition,
  assertStoredTurn,
  providerFailureCodeForStoredTurn,
  publicConversationSummary,
  publicWorkspaceTurn,
} from './conversation-output.js';
import {
  conversationDeleteResponseSchema,
  conversationDetailResponseSchema,
  conversationIdParamsSchema,
  conversationListResponseSchema,
  conversationTurnParamsSchema,
  pulledTurnResponseSchema,
  realTextAlphaStoredTurnResponseSchema,
  storedTurnResponseSchema,
  turnFeedbackBodySchema,
  turnFeedbackResponseSchema,
  workspaceTurnResponseSchema,
} from './conversation-schemas.js';

const negotiatedTurnResponses = {
  200: {
    content: {
      'application/json': { schema: workspaceTurnResponseSchema },
      'text/event-stream': { schema: { type: 'string' } },
    },
  },
  201: workspaceTurnResponseSchema,
  406: errorResponseSchemas[400],
  ...errorResponseSchemas,
} as const;

type ConversationChildResourceTarget = LocalRealTextAlphaChildResourceTarget;

export function registerLocalAlphaConversationWorkspaceRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
): void {
  const workspace = requireConversationWorkspace(composition.turns);

  const storeWorkspaceTurn =
    (first: boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
      const wantsStream = hasExactSingleRawHeader(request, 'accept', 'text/event-stream');
      reply.header('vary', 'Accept');
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        wantsStream ? 60_000 : undefined,
      );
      let stream: ConversationStream | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (wantsStream && composition.conversationStreamingEnabled !== true) {
          throw new PilotApiError(
            406,
            'conversation_stream_unavailable',
            'Conversation streaming unavailable',
          );
        }
        const principal = session.principal;
        const text = requiredConversationText(request);
        const asq3Report = first ? optionalConversationAsq3Report(request) : undefined;
        const childResourceTarget = optionalConversationChildResourceTarget(request);
        const disposition = childResourceTargetDisposition(text, childResourceTarget);
        const requestId = await derivePrivateRequestId(
          composition,
          principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const conversationId = first ? requestId : requiredConversationId(request);
        const assertActive = () =>
          recheckConversationSession(request, composition, session, operation.signal);
        if (wantsStream)
          stream = new ConversationStream(
            reply,
            { conversationId, requestId },
            operation.signal,
            assertActive,
          );
        const signal = stream?.signal ?? operation.signal;
        const replay = await exactWorkspaceReplay(
          workspace,
          principal,
          conversationId,
          requestId,
          text,
          signal,
          first ? (asq3Report ?? null) : undefined,
          childResourceTarget,
        );
        let stored: StoredLocalPilotTurn;
        if (replay) {
          stored = replay;
          await stream?.open('replay');
        } else {
          const bound = await bindWorkspaceProvider(
            workspace,
            providerAdmin,
            principal,
            first ? undefined : conversationId,
            signal,
          );
          const input = {
            principal,
            requestId,
            request: text,
            ...(childResourceTarget === undefined ? {} : { childResourceTarget }),
          };
          const onAdmitted = stream?.open.bind(stream);
          const hooks = {
            ...conversationSessionBinding(session),
            assertActive,
            ...(onAdmitted && { onAdmitted }),
          };
          stored = first
            ? await workspace.storeFirst(
                { ...input, ...(asq3Report === undefined ? {} : { asq3Report }) },
                bound,
                signal,
                hooks,
              )
            : await workspace.storeContinuation({ ...input, conversationId }, bound, signal, hooks);
        }
        if (!stream) {
          return reply
            .status(stored.replayed ? 200 : 201)
            .send(publicWorkspaceTurn(stored, disposition));
        }
        if (!stream.opened) throw new LocalPilotTurnPersistenceError();
        await stream.complete(async () => {
          const current = await lookupWorkspaceTurn(
            workspace,
            principal,
            conversationId,
            requestId,
            signal,
          );
          return publicWorkspaceTurn({ ...current, replayed: stored.replayed }, disposition);
        });
        await reply;
        return reply;
      } catch (error) {
        if (!stream?.opened) throw error;
        stream.fail(error);
        await reply;
        return reply;
      } finally {
        stream?.dispose();
        operation.dispose();
      }
    };

  app.get(
    '/pilot/v1/private-conversations',
    {
      schema: {
        response: { 200: conversationListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const conversations = await workspace.listConversations(
          { principal: session.principal, limit: 20 },
          operation.signal,
        );
        const summaries = [];
        for (const conversation of conversations) {
          operation.signal.throwIfAborted();
          const firstTurn = await workspace.getConversationFirstTurn(
            {
              principal: session.principal,
              conversationId: conversation.conversationId,
            },
            operation.signal,
          );
          if (firstTurn === undefined) throw new LocalPilotTurnPersistenceError();
          summaries.push(publicConversationSummary(conversation, firstTurn));
        }
        return { conversations: summaries };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/private-conversations',
    {
      schema: {
        body: strictObjectSchema(['text'], {
          text: { type: 'string', minLength: 1, maxLength: 16_000 },
          asq3Report: strictObjectSchema(['id', 'version'], {
            id: { type: 'string' },
            version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
          }),
          childResourceTarget: strictObjectSchema(['kind', 'resourceId', 'version'], {
            kind: { type: 'string', enum: ['toy', 'book'] },
            resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
            version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
          }),
        }),
        response: negotiatedTurnResponses,
      },
    },
    storeWorkspaceTurn(true),
  );

  app.get(
    '/pilot/v1/private-conversations/:conversationId',
    {
      schema: {
        params: conversationIdParamsSchema,
        response: { 200: conversationDetailResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const conversationId = requiredConversationId(request);
        const detail = await workspace.getConversationDetail(
          { principal: session.principal, conversationId, limit: 50 },
          operation.signal,
        );
        if (detail === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        const firstTurn = await workspace.getConversationFirstTurn(
          { principal: session.principal, conversationId },
          operation.signal,
        );
        if (firstTurn === undefined) throw new LocalPilotTurnPersistenceError();
        return {
          conversation: publicConversationSummary(detail.conversation, firstTurn),
          turns: detail.turns.map((turn) => publicWorkspaceTurn({ ...turn, replayed: false })),
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/private-conversations/:conversationId/turns',
    {
      schema: {
        params: conversationIdParamsSchema,
        body: strictObjectSchema(['text'], {
          text: { type: 'string', minLength: 1, maxLength: 16_000 },
          childResourceTarget: strictObjectSchema(['kind', 'resourceId', 'version'], {
            kind: { type: 'string', enum: ['toy', 'book'] },
            resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
            version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
          }),
        }),
        response: negotiatedTurnResponses,
      },
    },
    storeWorkspaceTurn(false),
  );

  app.post(
    '/pilot/v1/private-conversations/turn-receipt',
    {
      schema: {
        body: strictObjectSchema([], { conversationId: { type: 'string' } }),
        response: { 200: workspaceTurnResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const body = request.body as { conversationId?: string };
        const requestId = await derivePrivateRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const conversationId = body.conversationId ?? requestId;
        if (!UUID_V7_PATTERN.test(conversationId) || body.conversationId === requestId)
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        const turn = await lookupWorkspaceTurn(
          workspace,
          session.principal,
          conversationId,
          requestId,
          operation.signal,
        );
        await recheckConversationSession(request, composition, session, operation.signal);
        return publicWorkspaceTurn({ ...turn, replayed: true });
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/private-conversations/:conversationId/turns/:requestId/feedback',
    {
      schema: {
        params: conversationTurnParamsSchema,
        body: turnFeedbackBodySchema,
        response: { 200: turnFeedbackResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const state = await workspace.setTurnFeedback(
          {
            principal: session.principal,
            conversationId: requiredConversationId(request),
            requestId: requiredWorkspaceRequestId(request),
            ...requiredTurnFeedback(request),
          },
          operation.signal,
        );
        if (state === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        return {
          conversationId: state.conversationId,
          requestId: state.requestId,
          feedback: state.feedback,
          feedbackReason: state.reason,
          feedbackAt: state.updatedAt,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/private-conversations/:conversationId',
    {
      schema: {
        params: conversationIdParamsSchema,
        response: { 200: conversationDeleteResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const deleted = await workspace.deleteConversation(
          { principal: session.principal, conversationId: requiredConversationId(request) },
          operation.signal,
          {
            ...conversationSessionBinding(session),
            assertActive: () =>
              recheckConversationSession(request, composition, session, operation.signal),
          },
        );
        if (!deleted) throw new PilotApiError(404, 'not_found', 'Resource not found');
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

async function bindWorkspaceProvider(
  workspace: LocalPilotConversationWorkspacePort,
  providerAdmin: LocalAlphaProviderAdmin,
  principal: LocalPilotPrincipal,
  conversationId: string | undefined,
  signal: AbortSignal,
): Promise<LocalRealTextAlphaBoundGenerationProvider> {
  if (conversationId === undefined) {
    try {
      return await providerAdmin.bindSelectedGenerationProvider(signal);
    } catch {
      signal.throwIfAborted();
      throw new PilotApiError(
        503,
        'generation_provider_not_selected',
        'Generation provider is not selected',
      );
    }
  }
  const conversation = await workspace.getConversation({ principal, conversationId }, signal);
  signal.throwIfAborted();
  if (!conversation) throw new PilotApiError(404, 'not_found', 'Resource not found');
  if (
    !conversation.contextEligible ||
    conversation.providerId === 'legacy' ||
    conversation.providerConfigurationId === null
  )
    throw new PilotApiError(409, 'conversation_read_only', 'Conversation cannot be continued');
  try {
    return await providerAdmin.bindGenerationProvider(
      {
        providerId: conversation.providerId,
        configurationId: conversation.providerConfigurationId,
        model: conversation.model,
      },
      signal,
    );
  } catch {
    signal.throwIfAborted();
    throw new PilotApiError(
      409,
      'conversation_provider_unavailable',
      'Conversation provider configuration is unavailable',
    );
  }
}

async function lookupWorkspaceTurn(
  workspace: LocalPilotConversationWorkspacePort,
  principal: LocalPilotPrincipal,
  conversationId: string,
  requestId: string,
  signal: AbortSignal,
) {
  const turn = await workspace.findExact({ principal, requestId }, signal);
  signal.throwIfAborted();
  if (!turn || turn.conversationId !== conversationId)
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  assertPulledTurn(turn, principal, requestId);
  return turn;
}

async function derivePrivateRequestId(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<string> {
  try {
    signal.throwIfAborted();
    const requestId = await composition.requestIdDeriver.derive(principal, idempotencyKey);
    signal.throwIfAborted();
    if (!UUID_V7_PATTERN.test(requestId) || requestId === idempotencyKey) {
      throw new Error('invalid derived request id');
    }
    return requestId;
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

async function exactWorkspaceReplay(
  workspace: LocalPilotConversationWorkspacePort,
  principal: LocalPilotPrincipal,
  conversationId: string,
  requestId: string,
  requestText: string,
  signal: AbortSignal,
  expectedAsq3Report: LocalRealTextAlphaAsq3ReportBinding | null | undefined,
  expectedChildResourceTarget: ConversationChildResourceTarget | undefined,
): Promise<(LocalPilotTurn & Readonly<{ replayed: true }>) | undefined> {
  const existing = await workspace.findExact({ principal, requestId }, signal);
  signal.throwIfAborted();
  if (existing === undefined) return undefined;
  if (existing.replySource === 'legacy') {
    throw new LocalPilotConversationReplayConflictError();
  }
  if (existing.conversationId !== conversationId || existing.request !== requestText) {
    throw new LocalPilotTurnReplayConflictError();
  }
  if (
    expectedAsq3Report !== undefined &&
    (expectedAsq3Report === null
      ? existing.asq3ReportContext !== null
      : existing.asq3ReportContext === null ||
        existing.asq3ReportContext.reportId !== expectedAsq3Report.reportId ||
        existing.asq3ReportContext.version !== expectedAsq3Report.version)
  ) {
    throw new LocalPilotTurnReplayConflictError();
  }
  const inheritsPriorTurnContext =
    expectedChildResourceTarget === undefined &&
    isLocalRealTextAlphaTopicFreeContextualFollowUp(requestText) &&
    (existing.childResourceContext?.selectionOrigin === 'inherited_context' ||
      existing.childResourceContext?.selectionOrigin === undefined);
  if (!inheritsPriorTurnContext) {
    const expectedSelection = classifyLocalRealTextAlphaChildResourceSelection(
      requestText,
      expectedChildResourceTarget,
    );
    const actualContext = existing.childResourceContext;
    const actualContextMissing = actualContext === null || actualContext === undefined;
    const actualTarget = actualContext?.target ?? null;
    if (
      (expectedSelection.mode === 'none' && !actualContextMissing) ||
      (expectedSelection.mode === 'untargeted' &&
        (actualContextMissing || actualTarget !== null)) ||
      (expectedSelection.mode === 'exact' &&
        (actualContextMissing ||
          !sameConversationChildResourceTarget(expectedSelection.target, actualTarget)))
    ) {
      throw new LocalPilotTurnReplayConflictError();
    }
  }
  return Object.freeze({ ...existing, replayed: true as const });
}

function childResourceTargetDisposition(
  requestText: string,
  submittedTarget: ConversationChildResourceTarget | undefined,
): ConversationChildResourceTargetDisposition {
  if (submittedTarget === undefined) return 'none';
  return effectiveLocalRealTextAlphaChildResourceTarget(requestText, submittedTarget) === undefined
    ? 'ignored'
    : 'applied';
}

function sameConversationChildResourceTarget(
  left: ConversationChildResourceTarget,
  right: ConversationChildResourceTarget | null,
): boolean {
  return (
    right !== null &&
    left.kind === right.kind &&
    left.resourceId === right.resourceId &&
    left.version === right.version
  );
}

function requiredConversationId(request: FastifyRequest): string {
  const value = requestParameter(request, 'conversationId');
  if (!UUID_V7_PATTERN.test(value)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return value;
}

function requiredWorkspaceRequestId(request: FastifyRequest): string {
  const value = requestParameter(request, 'requestId');
  if (!UUID_V7_PATTERN.test(value)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return value;
}

function requiredTurnFeedback(
  request: FastifyRequest,
): Pick<SetLocalPilotTurnFeedbackInput, 'feedback' | 'reason'> {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  const feedback = body['feedback'];
  const reason = body['reason'];
  const validReason =
    reason === null ||
    reason === 'incorrect' ||
    reason === 'not_relevant' ||
    reason === 'unclear' ||
    reason === 'too_generic' ||
    reason === 'unsafe' ||
    reason === 'other';
  if (
    !validReason ||
    !(
      (feedback === null && reason === null) ||
      (feedback === 'helpful' && reason === null) ||
      feedback === 'not_helpful'
    )
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ feedback, reason });
}

function requiredConversationText(request: FastifyRequest): string {
  const normalized = requiredBodyString(request, 'text', 1, 16_000).trim();
  if (normalized.length < 1) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return normalized;
}

function optionalConversationAsq3Report(
  request: FastifyRequest,
): LocalRealTextAlphaAsq3ReportBinding | undefined {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  if (!Object.hasOwn(body, 'asq3Report')) return undefined;
  const selected = exactAsq3RequestRecord(body['asq3Report'], ['id', 'version']);
  const reportId = selected['id'];
  const version = selected['version'];
  if (
    typeof reportId !== 'string' ||
    !UUID_V7_PATTERN.test(reportId) ||
    !Number.isSafeInteger(version) ||
    (version as number) < 1 ||
    (version as number) > 2_147_483_647
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ reportId, version: version as number });
}

function optionalConversationChildResourceTarget(
  request: FastifyRequest,
): ConversationChildResourceTarget | undefined {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  if (!Object.hasOwn(body, 'childResourceTarget')) return undefined;
  let target: Record<string, unknown>;
  try {
    target = exactPlainDataRecord(body['childResourceTarget'], ['kind', 'resourceId', 'version']);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const kind = target['kind'];
  const resourceId = target['resourceId'];
  const version = target['version'];
  if (
    (kind !== 'toy' && kind !== 'book') ||
    typeof resourceId !== 'string' ||
    !UUID_V7_PATTERN.test(resourceId) ||
    !Number.isSafeInteger(version) ||
    (version as number) < 1 ||
    (version as number) > 2_147_483_647
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ kind, resourceId, version: version as number });
}

export function registerLocalPilotPrivateTurnWriteRoute(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  syntheticHttps: boolean,
  realTextAlpha: boolean,
  providerAdmin?: LocalAlphaProviderAdmin,
): void {
  app.post(
    '/pilot/v1/private-turns',
    {
      ...(syntheticHttps
        ? {
            preValidation: async (request: FastifyRequest) => {
              if (
                !hasExactSingleRawHeader(request, 'content-type', 'application/json') ||
                !isExactLocalPilotSyntheticTurnBody(request.body)
              ) {
                throw new PilotApiError(400, 'invalid_request', 'Request rejected');
              }
            },
          }
        : {}),
      schema: {
        body: strictObjectSchema(['text'], {
          text: { type: 'string', minLength: 1, maxLength: 16_000 },
        }),
        response: {
          200: realTextAlpha ? realTextAlphaStoredTurnResponseSchema : storedTurnResponseSchema,
          201: realTextAlpha ? realTextAlphaStoredTurnResponseSchema : storedTurnResponseSchema,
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
        if (providerAdmin !== undefined && !(await providerAdmin.readyForGeneration())) {
          throw new PilotApiError(
            503,
            'generation_provider_not_selected',
            'Generation provider is not selected',
          );
        }
        const idempotencyKey = requiredCanonicalIdempotencyKey(request);
        const text = requiredConversationText(request);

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

        const stored = await composition.turns.store(
          {
            principal: session.principal,
            requestId,
            request: text,
          },
          operation.signal,
        );
        const replySource = assertStoredTurn(
          stored,
          session.principal,
          requestId,
          syntheticHttps,
          realTextAlpha,
        );
        const providerFailureCode = realTextAlpha
          ? providerFailureCodeForStoredTurn(stored, replySource)
          : undefined;
        const response = {
          requestId: stored.requestId,
          createdAt: stored.createdAt,
          replayed: stored.replayed,
          ...(realTextAlpha
            ? {
                reply: stored.reply,
                replySource: replySource === 'legacy' ? 'legacy_unknown' : replySource,
              }
            : {}),
          ...(providerFailureCode === undefined ? {} : { providerFailureCode }),
        };
        return reply.status(stored.replayed ? 200 : 201).send(response);
      } finally {
        operation.dispose();
      }
    },
  );
}

export function registerLocalPilotPrivateTurnReadRoute(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  syntheticHttps: boolean,
): void {
  app.get(
    '/pilot/v1/private-turns/:requestId',
    {
      schema: {
        params: strictObjectSchema(['requestId'], {
          // Shape errors intentionally reach the handler so malformed and
          // absent exact coordinates share one non-enumerating 404 response.
          requestId: { type: 'string' },
        }),
        response: {
          200: pulledTurnResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireSyntheticPrincipal(session.principal, syntheticHttps);
        const requestId = requestParameter(request, 'requestId');
        if (!UUID_V7_PATTERN.test(requestId)) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        let turn: LocalPilotTurn | undefined;
        try {
          turn = await composition.turns.findExact(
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
        assertPulledTurn(turn, session.principal, requestId, syntheticHttps);
        return {
          requestId: turn.requestId,
          request: turn.request,
          reply: turn.reply,
          createdAt: turn.createdAt,
        };
      } finally {
        operation.dispose();
      }
    },
  );
}
