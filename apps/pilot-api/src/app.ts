import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from 'fastify';

import {
  LocalPilotDeletionPersistenceError,
  LocalPilotRuntimeDatabaseBundle,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  LocalPilotConversationReplayConflictError,
  type LocalPilotHouseholdDeletionResult,
  type LocalPilotConversation,
  type LocalPilotTurn,
  type LocalPilotTurnChildResourceSource,
  type SetLocalPilotTurnFeedbackInput,
  type StoredLocalPilotTurn,
} from '@parenting-assistant/db';
import {
  type LocalRealTextAlphaAsq3ReportBinding,
  type LocalRealTextAlphaBoundGenerationProvider,
  type LocalRealTextAlphaProviderFallbackFailureCode,
  type LocalRealTextAlphaChildResourceTarget,
  type StoreLocalRealTextAlphaFirstInput,
  type StoreLocalRealTextAlphaContinuationInput,
  classifyLocalRealTextAlphaChildResourceSelection,
  effectiveLocalRealTextAlphaChildResourceTarget,
  isLocalRealTextAlphaTopicFreeContextualFollowUp,
} from '@parenting-assistant/local-alpha-core';

import type { OcrProvider, RawDocumentProvider } from '@parenting-assistant/providers';

import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from './real-text-alpha-bootstrap.js';

import { LocalAlphaProviderAdmin } from './local-provider-admin.js';
import { LOCAL_ALPHA_GENERATION_PROVIDERS } from './local-provider-vault.js';
import {
  HmacLocalPilotRequestIdDeriver,
  type LocalPilotRequestIdDeriver,
} from './request-id-deriver.js';
import {
  DbBackedLocalPilotProofConsumer,
  type LocalPilotLoginProofConsumptionInput,
} from './login-proof.js';
import { beginLocalPilotOperation } from './operation-signal.js';
import { LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY } from './local-reply-policy.js';

import {
  HmacLocalPilotSessionCodec,
  type LocalPilotIssuedSession,
  type LocalPilotPrincipal,
} from './session-codec.js';
import {
  claimExactLocalPilotHttpsHost,
  claimExactLocalPilotSyntheticHttpsHost,
  isExactLocalPilotTlsSocket,
  type LocalPilotHttpsHost,
  type LocalPilotSyntheticHttpsHost,
} from './synthetic-https-host.js';
import {
  isExactLocalPilotSyntheticPrincipal,
  isExactLocalPilotSyntheticTurnBody,
  LOCAL_PILOT_SYNTHETIC_READINESS_PATH,
  LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE,
  LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT,
} from './synthetic-admission.js';
import { PilotApiError, mapError } from './http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from './http/schema.js';
import { hasExactSingleRawHeader, requireExactTransportBoundary } from './http/transport.js';
import {
  UUID_V7_PATTERN,
  exactPlainDataRecord,
  isCanonicalIsoInstant,
  requestParameter,
  requiredBodyString,
  requiredCanonicalIdempotencyKey,
  isCanonicalCalendarDate,
} from './http/request.js';
import {
  clearSessionCookie,
  requireCsrf,
  requireSession,
  requireSyntheticPrincipal,
  setSessionCookie,
  validIssuedSession,
  validPrincipal,
} from './http/session.js';
import { registerLocalAlphaProviderAdminRoutes } from './routes/admin/index.js';

import type {
  BuildLocalPilotAppOptions,
  LocalPilotTurnRepositoryPort,
  ValidLocalPilotAppComposition,
} from './routes/composition.js';
import {
  type LocalPilotConversationWorkspacePort,
  assertPulledTurn,
  requireConversationWorkspace,
} from './routes/conversation-workspace.js';
import { exactAsq3RequestRecord } from './routes/document-input.js';
import { requireActiveAlphaMember, requireActiveAlphaPrincipal } from './routes/member-access.js';

import { registerLocalAlphaAsq3ReportRoutes } from './routes/asq3-reports.js';
import { registerLocalAlphaBookRoutes } from './routes/books.js';
import { registerLocalAlphaChildGrowthJournalRoutes } from './routes/child-growth-journals.js';
import { registerLocalAlphaChildProfileRoutes } from './routes/child-profile.js';
import {
  publicLocalAsq3OcrProvider,
  publicLocalRawDocumentProvider,
} from './routes/document-providers.js';
import { registerLocalAlphaHealthExamRoutes } from './routes/health-exams.js';
import { registerLocalAlphaReviewInboxRoutes } from './routes/review-inbox.js';
import { registerLocalAlphaToyRoutes } from './routes/toys.js';

export type { BuildLocalPilotAppOptions, LocalPilotTurnRepositoryPort };

const HOUSEHOLD_DELETION_CONFIRMATION = 'DELETE_HOUSEHOLD' as const;
const REAL_TEXT_ALPHA_REPLY_SOURCES = new Set([
  'legacy',
  'legacy_unknown',
  'local_safety',
  'local_policy',
  'provider',
  'provider_fallback',
] as const);

type LocalRealTextAlphaReplySource =
  'legacy' | 'legacy_unknown' | 'local_safety' | 'local_policy' | 'provider' | 'provider_fallback';

type ConversationChildResourceTarget = LocalRealTextAlphaChildResourceTarget;
type ConversationChildResourceTargetDisposition = 'none' | 'applied' | 'ignored';

const PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL = Object.freeze({
  authentication_failed: 'provider_authentication_failed',
  rate_limited: 'provider_rate_limited',
  timeout: 'provider_timeout',
  configuration_invalid: 'provider_configuration_invalid',
  upstream_rejected: 'provider_request_rejected',
  invalid_output: 'provider_response_invalid',
  presentation_limit_exceeded: 'provider_response_invalid',
  upstream_unavailable: 'provider_upstream_error',
  intent_mismatch: 'intent_mismatch',
  post_safety_rejected: 'post_safety_rejected',
} as const satisfies Readonly<Record<LocalRealTextAlphaProviderFallbackFailureCode, string>>);

type PublicProviderFailureCode =
  (typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL)[keyof typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL];
const PROVIDER_FAILURE_PUBLIC_CODES = Object.freeze([
  ...new Set(Object.values(PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL)),
] as PublicProviderFailureCode[]);

type LocalPilotAppMode =
  'unlistened' | 'synthetic_https' | 'real_text_alpha_unlistened' | 'real_text_alpha_https';

export async function buildLocalPilotApp(
  options: BuildLocalPilotAppOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    logController: new LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { removeAdditional: false } },
    requestTimeout: 15_000,
    bodyLimit: 17 * 1_024,
    trustProxy: false,
    exposeHeadRoutes: false,
  });
  return await registerLocalPilotApp(app, options, 'unlistened');
}

/**
 * Internal application kernel used only by the reviewed real-text Alpha root.
 * The Alpha wrapper must brand-check that `turns` wraps this same runtime
 * database before calling this function. Keeping that check in the separate
 * Alpha module prevents the synthetic runtime from importing provider code.
 */
export async function buildLocalPilotRealTextAlphaKernel(
  options: BuildLocalPilotAppOptions,
  turns: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    logController: new LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { removeAdditional: false } },
    requestTimeout: 15_000,
    bodyLimit: 17 * 1_024,
    trustProxy: false,
    exposeHeadRoutes: false,
  });
  return await registerLocalPilotApp(
    app,
    options,
    'real_text_alpha_unlistened',
    turns,
    providerAdmin,
    false,
    ocrProvider,
    localOcrFallbackProvider,
    rawDocumentProvider,
    healthAnswersEnabled,
  );
}

/** Registers the Alpha routes onto a TLS host that has not been claimed. */
export async function buildLocalPilotRealTextAlphaHttpsKernel(
  host: LocalPilotHttpsHost,
  options: BuildLocalPilotAppOptions,
  turns: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const app = claimExactLocalPilotHttpsHost(host);
  if (app === undefined) throw new TypeError('Local pilot real-text Alpha HTTPS host is invalid');
  return await registerLocalPilotApp(
    app,
    options,
    'real_text_alpha_https',
    turns,
    providerAdmin,
    quickLoginEnabled,
    ocrProvider,
    localOcrFallbackProvider,
    rawDocumentProvider,
    healthAnswersEnabled,
  );
}

/** Composes routes only onto the one-shot exact TLS host created from the active bundle. */
export async function buildLocalPilotSyntheticHttpsApp(
  host: LocalPilotSyntheticHttpsHost,
  options: BuildLocalPilotAppOptions,
): Promise<FastifyInstance> {
  const app = claimExactLocalPilotSyntheticHttpsHost(host);
  if (app === undefined) {
    throw new TypeError('Local pilot synthetic HTTPS host is invalid');
  }
  return await registerLocalPilotApp(app, options, 'synthetic_https');
}

async function registerLocalPilotApp(
  app: FastifyInstance,
  options: BuildLocalPilotAppOptions,
  mode: LocalPilotAppMode,
  turnHandler?: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const composition = validComposition(options, turnHandler);
  const syntheticHttps = mode === 'synthetic_https';
  const realTextAlpha = mode === 'real_text_alpha_unlistened' || mode === 'real_text_alpha_https';
  if (
    typeof quickLoginEnabled !== 'boolean' ||
    typeof healthAnswersEnabled !== 'boolean' ||
    (quickLoginEnabled && mode !== 'real_text_alpha_https')
  ) {
    throw new TypeError('Local quick login composition is invalid');
  }
  if (
    providerAdmin !== undefined &&
    (!realTextAlpha || !LocalAlphaProviderAdmin.isRuntimeInstance(providerAdmin))
  ) {
    throw new TypeError('Local provider administration composition is invalid');
  }
  if (ocrProvider !== undefined && (!realTextAlpha || !isOcrProvider(ocrProvider))) {
    throw new TypeError('Local OCR composition is invalid');
  }
  if (
    localOcrFallbackProvider !== undefined &&
    (!realTextAlpha ||
      !isOcrProvider(localOcrFallbackProvider) ||
      localOcrFallbackProvider.capabilities.execution !== 'local' ||
      localOcrFallbackProvider.capabilities.sourceLeavesDevice)
  ) {
    throw new TypeError('Local OCR fallback composition is invalid');
  }
  if (
    rawDocumentProvider !== undefined &&
    (!realTextAlpha || !isLocalRawDocumentProvider(rawDocumentProvider))
  ) {
    throw new TypeError('Local raw document composition is invalid');
  }
  const listenedHttps = syntheticHttps || mode === 'real_text_alpha_https';
  const expectedHost = composition.audience.slice('https://'.length);
  const expectedPort = Number(
    composition.audience.slice(composition.audience.lastIndexOf(':') + 1),
  );

  let compositionDisposed = false;
  const disposeComposition = async () => {
    if (compositionDisposed) return;
    compositionDisposed = true;
    let failed = false;
    try {
      await providerAdmin?.close();
    } catch {
      failed = true;
    }
    try {
      composition.proofConsumer.dispose();
    } catch {
      failed = true;
    }
    try {
      composition.requestIdDeriver.dispose();
    } catch {
      failed = true;
    }
    try {
      composition.sessionCodec.dispose?.();
    } catch {
      failed = true;
    }
    try {
      await composition.runtimeDatabase?.dispose();
    } catch {
      failed = true;
    }
    if (failed) throw new Error('Local pilot composition disposal failed');
  };
  app.addHook('onClose', async () => {
    try {
      await disposeComposition();
    } catch {
      throw new Error('Local pilot composition disposal failed');
    }
  });
  try {
    await app.register(helmet, { global: true });
    await app.register(rateLimit, {
      global: true,
      max: 60,
      timeWindow: '1 minute',
      errorResponseBuilder: () => ({ code: 'rate_limited', message: 'Request rejected' }),
    });
  } catch (error) {
    try {
      await app.close();
    } catch {
      try {
        await disposeComposition();
      } catch {
        // The original fixed plugin-registration failure remains authoritative.
      }
    }
    throw error;
  }
  app.addHook('onRequest', async (request) => {
    if (listenedHttps && !isExactLocalPilotTlsSocket(request.raw.socket, expectedPort)) {
      throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    }
    requireExactTransportBoundary(
      request,
      expectedHost,
      composition.audience,
      mode === 'real_text_alpha_https',
    );
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('cache-control', 'no-store');
    reply.header('pragma', 'no-cache');
    return payload;
  });

  app.setErrorHandler(async (error, _request, reply) => {
    const mapped = mapError(error);
    return reply.status(mapped.statusCode).send(mapped.payload);
  });

  if (syntheticHttps) {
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

  app.post(
    '/pilot/v1/auth/sessions',
    {
      schema: {
        body: strictObjectSchema(['proof'], {
          proof: { type: 'string', minLength: 32, maxLength: 2_048 },
        }),
        response: {
          201: sessionResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const proof = requiredBodyString(request, 'proof', 32, 2_048);
        let principal: LocalPilotPrincipal | undefined;
        try {
          const consumptionInput: LocalPilotLoginProofConsumptionInput = Object.freeze({
            proof,
            purpose: 'local_pilot_login' as const,
            audience: composition.audience,
          });
          principal = await composition.proofConsumer.consume(consumptionInput, operation.signal);
        } catch {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }
        if (principal === undefined) {
          throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
        }
        if (syntheticHttps && !isExactLocalPilotSyntheticPrincipal(principal)) {
          // The exact DB consumer has already irreversibly burned this proof.
          // Never mint a session for a principal outside the fixed spouse pair.
          throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
        }
        const issued = issueLocalPilotSession(composition, principal, operation.signal);
        setSessionCookie(reply, issued);
        return reply.status(201).send({ csrfToken: issued.csrfToken, expiresAt: issued.expiresAt });
      } finally {
        operation.dispose();
      }
    },
  );

  if (realTextAlpha) {
    app.get(
      '/pilot/v1/auth/login-options',
      {
        schema: {
          response: {
            200: loginOptionsResponseSchema,
            ...errorResponseSchemas,
          },
        },
      },
      async () => ({
        quickLogin: quickLoginEnabled,
        proofLogin: true as const,
        healthAnswers: healthAnswersEnabled,
      }),
    );

    if (quickLoginEnabled) {
      app.post(
        '/pilot/v1/auth/local-identity-sessions',
        {
          schema: {
            body: strictObjectSchema(['identity'], {
              identity: { type: 'string', enum: ['husband', 'wife'] },
            }),
            response: {
              201: sessionResponseSchema,
              ...errorResponseSchemas,
            },
          },
        },
        async (request, reply) => {
          const operation = beginLocalPilotOperation(request.raw, reply.raw);
          try {
            const identity = requiredLocalIdentity(request);
            const principal = localIdentityPrincipal(identity);
            await requireActiveAlphaPrincipal(composition, principal, operation.signal);
            const issued = issueLocalPilotSession(composition, principal, operation.signal);
            setSessionCookie(reply, issued);
            return reply
              .status(201)
              .send({ csrfToken: issued.csrfToken, expiresAt: issued.expiresAt });
          } finally {
            operation.dispose();
          }
        },
      );
    }

    app.get(
      '/pilot/v1/auth/session',
      {
        schema: {
          response: {
            200: sessionResponseSchema,
            ...errorResponseSchemas,
          },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          let issued: LocalPilotIssuedSession;
          try {
            operation.signal.throwIfAborted();
            issued = validIssuedSession(
              composition.sessionCodec.rotate(session),
              session.principal,
              composition.sessionCodec,
            );
            operation.signal.throwIfAborted();
          } catch {
            throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
          }
          setSessionCookie(reply, issued);
          return { csrfToken: issued.csrfToken, expiresAt: issued.expiresAt };
        } finally {
          operation.dispose();
        }
      },
    );

    app.delete(
      '/pilot/v1/auth/session',
      {
        schema: {
          response: {
            200: sessionCookieClearedResponseSchema,
            ...errorResponseSchemas,
          },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          operation.signal.throwIfAborted();
          clearSessionCookie(reply);
          return { status: 'cookie_cleared' as const };
        } finally {
          operation.dispose();
        }
      },
    );

    if (providerAdmin !== undefined) {
      registerLocalAlphaProviderAdminRoutes(app, composition, providerAdmin, rawDocumentProvider);
      registerLocalAlphaConversationWorkspaceRoutes(app, composition, providerAdmin);
    }
    registerLocalAlphaReviewInboxRoutes(app, composition, providerAdmin);
    registerLocalAlphaChildProfileRoutes(app, composition);
    registerLocalAlphaChildGrowthJournalRoutes(app, composition);
    registerLocalAlphaAsq3ReportRoutes(
      app,
      composition,
      ocrProvider,
      providerAdmin,
      localOcrFallbackProvider,
      rawDocumentProvider,
    );
    registerLocalAlphaHealthExamRoutes(app, composition);
    registerLocalAlphaToyAndBookRoutes(app, composition);
  }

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

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.status(404).send({ code: 'not_found', message: 'Resource not found' });
  });
  return app;
}

function registerLocalAlphaToyAndBookRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const toys = composition.runtimeDatabase.toys;
  const books = composition.runtimeDatabase.books;
  registerLocalAlphaToyRoutes(app, composition, toys);
  registerLocalAlphaBookRoutes(app, composition, books);
}

function registerLocalAlphaConversationWorkspaceRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
): void {
  const workspace = requireConversationWorkspace(composition.turns);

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
        response: {
          200: workspaceTurnResponseSchema,
          201: workspaceTurnResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const text = requiredConversationText(request);
        const asq3Report = optionalConversationAsq3Report(request);
        const childResourceTarget = optionalConversationChildResourceTarget(request);
        const childResourceDisposition = childResourceTargetDisposition(text, childResourceTarget);
        const requestId = await derivePrivateRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const replay = await exactWorkspaceReplay(
          workspace,
          session.principal,
          requestId,
          requestId,
          text,
          operation.signal,
          asq3Report ?? null,
          childResourceTarget,
        );
        if (replay !== undefined) {
          return reply.status(200).send(publicWorkspaceTurn(replay, childResourceDisposition));
        }

        let bound: LocalRealTextAlphaBoundGenerationProvider;
        try {
          bound = await providerAdmin.bindSelectedGenerationProvider();
        } catch {
          throw new PilotApiError(
            503,
            'generation_provider_not_selected',
            'Generation provider is not selected',
          );
        }
        const storeInput: StoreLocalRealTextAlphaFirstInput &
          Readonly<{ childResourceTarget?: ConversationChildResourceTarget }> = {
          principal: session.principal,
          requestId,
          request: text,
          ...(asq3Report === undefined ? {} : { asq3Report }),
          ...(childResourceTarget === undefined ? {} : { childResourceTarget }),
        };
        const stored = await workspace.storeFirst(storeInput, bound, operation.signal);
        return reply
          .status(stored.replayed ? 200 : 201)
          .send(publicWorkspaceTurn(stored, childResourceDisposition));
      } finally {
        operation.dispose();
      }
    },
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
        response: {
          200: workspaceTurnResponseSchema,
          201: workspaceTurnResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const conversationId = requiredConversationId(request);
        const text = requiredConversationText(request);
        const childResourceTarget = optionalConversationChildResourceTarget(request);
        const childResourceDisposition = childResourceTargetDisposition(text, childResourceTarget);
        const requestId = await derivePrivateRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const replay = await exactWorkspaceReplay(
          workspace,
          session.principal,
          conversationId,
          requestId,
          text,
          operation.signal,
          undefined,
          childResourceTarget,
        );
        if (replay !== undefined) {
          return reply.status(200).send(publicWorkspaceTurn(replay, childResourceDisposition));
        }

        const conversation = await workspace.getConversation(
          { principal: session.principal, conversationId },
          operation.signal,
        );
        if (conversation === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        if (
          !conversation.contextEligible ||
          conversation.providerId === 'legacy' ||
          conversation.providerConfigurationId === null
        ) {
          throw new PilotApiError(
            409,
            'conversation_read_only',
            'Conversation cannot be continued',
          );
        }
        let bound: LocalRealTextAlphaBoundGenerationProvider;
        try {
          bound = await providerAdmin.bindGenerationProvider({
            providerId: conversation.providerId,
            configurationId: conversation.providerConfigurationId,
            model: conversation.model,
          });
        } catch {
          throw new PilotApiError(
            409,
            'conversation_provider_unavailable',
            'Conversation provider configuration is unavailable',
          );
        }
        const storeInput: StoreLocalRealTextAlphaContinuationInput &
          Readonly<{ childResourceTarget?: ConversationChildResourceTarget }> = {
          principal: session.principal,
          conversationId,
          requestId,
          request: text,
          ...(childResourceTarget === undefined ? {} : { childResourceTarget }),
        };
        const stored = await workspace.storeContinuation(storeInput, bound, operation.signal);
        return reply
          .status(stored.replayed ? 200 : 201)
          .send(publicWorkspaceTurn(stored, childResourceDisposition));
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
        );
        if (!deleted) throw new PilotApiError(404, 'not_found', 'Resource not found');
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );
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

function publicConversationSummary(conversation: LocalPilotConversation, first: LocalPilotTurn) {
  if (
    first === undefined ||
    first.conversationId !== conversation.conversationId ||
    conversation.turnCount < 1
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const asq3ReportContext = publicAsq3ReportContext(first);
  return {
    conversationId: conversation.conversationId,
    title: conversationTitle(first.request),
    providerId: conversation.providerId,
    model: conversation.model,
    createdAt: conversation.createdAt,
    lastActivityAt: conversation.lastActivityAt,
    turnCount: conversation.turnCount,
    legacy: !conversation.contextEligible,
    asq3Report:
      asq3ReportContext === null
        ? null
        : { id: asq3ReportContext.id, version: asq3ReportContext.version },
    lastReplySource:
      conversation.lastReplySource === null
        ? null
        : publicStoredReplySource(conversation.lastReplySource),
  };
}

function conversationTitle(requestText: string): string {
  const normalized = requestText.replace(/\s+/gu, ' ').trim();
  const characters = Array.from(normalized);
  return characters.length <= 32 ? normalized : `${characters.slice(0, 32).join('')}…`;
}

function publicWorkspaceTurn(
  turn: LocalPilotTurn & Readonly<{ replayed: boolean }>,
  childResourceTargetDisposition?: ConversationChildResourceTargetDisposition,
) {
  const replySource = publicStoredReplySource(turn.replySource);
  const publicFailureCode =
    turn.providerFailureCode === undefined
      ? undefined
      : PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL[turn.providerFailureCode];
  return {
    conversationId: turn.conversationId,
    requestId: turn.requestId,
    request: turn.request,
    reply: turn.reply,
    replySource,
    childProfileVersionUsed: publicChildProfileVersionUsed(turn),
    asq3ReportContext: publicAsq3ReportContext(turn),
    healthExamContext: publicHealthExamContext(turn),
    growthJournalContext: publicGrowthJournalContext(turn),
    childResourceContext: publicChildResourceContext(turn),
    ...(childResourceTargetDisposition === undefined ? {} : { childResourceTargetDisposition }),
    ...(publicFailureCode === undefined ? {} : { providerFailureCode: publicFailureCode }),
    createdAt: turn.createdAt,
    replayed: turn.replayed,
    feedback: turn.feedback,
    feedbackReason: turn.feedbackReason,
    feedbackAt: turn.feedbackAt,
  };
}

type PublicGrowthJournalSource = Readonly<{
  journalId: string;
  version: number;
  observedOn: string;
  interestsCount: number;
  hasRoutineNotes: boolean;
}>;

type PublicGrowthJournalContext = Readonly<{
  status: 'retrieved' | 'no_match' | 'unavailable';
  disclosure: 'provider_context' | 'not_disclosed';
  sources: readonly PublicGrowthJournalSource[];
}>;

function publicGrowthJournalContext(turn: LocalPilotTurn): PublicGrowthJournalContext | null {
  const context: unknown = (turn as LocalPilotTurn & Readonly<{ growthJournalContext?: unknown }>)
    .growthJournalContext;
  if (context === undefined || context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    !Object.hasOwn(context, 'status') ||
    !Object.hasOwn(context, 'usedForGeneration') ||
    !Object.hasOwn(context, 'sources')
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const candidate = context as Readonly<Record<string, unknown>>;
  if (
    !['retrieved', 'no_match', 'unavailable'].includes(String(candidate['status'])) ||
    typeof candidate['usedForGeneration'] !== 'boolean' ||
    !Array.isArray(candidate['sources']) ||
    candidate['sources'].length > 5 ||
    (candidate['status'] === 'retrieved'
      ? candidate['sources'].length < 1
      : candidate['sources'].length !== 0 || candidate['usedForGeneration'])
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const journalIds = new Set<string>();
  const sources = candidate['sources'].map((source: unknown): PublicGrowthJournalSource => {
    if (
      typeof source !== 'object' ||
      source === null ||
      !Object.hasOwn(source, 'journalId') ||
      !Object.hasOwn(source, 'version') ||
      !Object.hasOwn(source, 'observedOn') ||
      !Object.hasOwn(source, 'interestsCount') ||
      !Object.hasOwn(source, 'hasRoutineNotes')
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const value = source as Readonly<Record<string, unknown>>;
    if (
      typeof value['journalId'] !== 'string' ||
      !UUID_V7_PATTERN.test(value['journalId']) ||
      journalIds.has(value['journalId']) ||
      !Number.isSafeInteger(value['version']) ||
      (value['version'] as number) < 1 ||
      (value['version'] as number) > 2_147_483_647 ||
      typeof value['observedOn'] !== 'string' ||
      !isCanonicalCalendarDate(value['observedOn']) ||
      !Number.isSafeInteger(value['interestsCount']) ||
      (value['interestsCount'] as number) < 0 ||
      (value['interestsCount'] as number) > 12 ||
      typeof value['hasRoutineNotes'] !== 'boolean'
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    journalIds.add(value['journalId']);
    return Object.freeze({
      journalId: value['journalId'],
      version: value['version'] as number,
      observedOn: value['observedOn'],
      interestsCount: value['interestsCount'] as number,
      hasRoutineNotes: value['hasRoutineNotes'],
    });
  });
  return Object.freeze({
    status: candidate['status'] as PublicGrowthJournalContext['status'],
    disclosure: candidate['usedForGeneration'] ? 'provider_context' : 'not_disclosed',
    sources: Object.freeze(sources),
  });
}

function publicChildResourceContext(turn: LocalPilotTurn): Readonly<{
  intent:
    | 'toy_progress'
    | 'book_reading'
    | 'book_comprehension'
    | 'mixed_progress'
    | 'toy_inventory'
    | 'book_inventory'
    | 'mixed_inventory';
  status: 'retrieved' | 'no_match' | 'unavailable';
  disclosure: 'provider_context' | 'not_disclosed';
  sources: readonly Readonly<{
    kind: 'toy' | 'book';
    resourceId: string;
    version: number;
    label: string;
    events: readonly Readonly<{ eventId: string; version: number; occurredOn: string }>[];
  }>[];
}> | null {
  const context = turn.childResourceContext ?? null;
  if (context === null) return null;
  const inventoryIntent =
    context.intent === 'toy_inventory' ||
    context.intent === 'book_inventory' ||
    context.intent === 'mixed_inventory';
  if (
    ![
      'toy_progress',
      'book_reading',
      'book_comprehension',
      'mixed_progress',
      'toy_inventory',
      'book_inventory',
      'mixed_inventory',
    ].includes(context.intent) ||
    !['retrieved', 'no_match', 'unavailable'].includes(context.status) ||
    typeof context.usedForGeneration !== 'boolean' ||
    (inventoryIntent && context.usedForGeneration) ||
    !Array.isArray(context.sources) ||
    context.sources.length > 5 ||
    (context.status === 'retrieved' ? context.sources.length < 1 : context.sources.length !== 0)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const resourceIds = new Set<string>();
  const eventIds = new Set<string>();
  let eventCount = 0;
  const sources = context.sources.map((source: LocalPilotTurnChildResourceSource) => {
    if (
      (source.kind !== 'toy' && source.kind !== 'book') ||
      !UUID_V7_PATTERN.test(source.resourceId) ||
      !Number.isSafeInteger(source.version) ||
      source.version < 1 ||
      source.version > 2_147_483_647 ||
      typeof source.label !== 'string' ||
      source.label.length < 1 ||
      Array.from(source.label).length > 512 ||
      !Array.isArray(source.events) ||
      (inventoryIntent && source.events.length !== 0)
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const resourceKey = `${source.kind}:${source.resourceId}`;
    if (resourceIds.has(resourceKey)) throw new LocalPilotTurnPersistenceError();
    resourceIds.add(resourceKey);
    const events = source.events.map(
      (event: Readonly<{ eventId: string; version: number; occurredOn: string }>) => {
        eventCount += 1;
        const eventKey = `${source.kind}:${event.eventId}`;
        if (
          eventCount > 5 ||
          eventIds.has(eventKey) ||
          !UUID_V7_PATTERN.test(event.eventId) ||
          !Number.isSafeInteger(event.version) ||
          event.version < 1 ||
          event.version > 2_147_483_647 ||
          !isCanonicalCalendarDate(event.occurredOn)
        ) {
          throw new LocalPilotTurnPersistenceError();
        }
        eventIds.add(eventKey);
        return Object.freeze({
          eventId: event.eventId,
          version: event.version,
          occurredOn: event.occurredOn,
        });
      },
    );
    return Object.freeze({
      kind: source.kind,
      resourceId: source.resourceId,
      version: source.version,
      label: source.label,
      events: Object.freeze(events),
    });
  });
  return Object.freeze({
    intent: context.intent,
    status: context.status,
    disclosure:
      !inventoryIntent && context.usedForGeneration
        ? ('provider_context' as const)
        : ('not_disclosed' as const),
    sources: Object.freeze(sources),
  });
}

function publicAsq3ReportContext(turn: LocalPilotTurn): Readonly<{
  id: string;
  version: number;
  disclosure: 'disclosed' | 'not_disclosed';
}> | null {
  const context = turn.asq3ReportContext;
  if (context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    typeof context.reportId !== 'string' ||
    !UUID_V7_PATTERN.test(context.reportId) ||
    !Number.isSafeInteger(context.version) ||
    context.version < 1 ||
    typeof context.usedForGeneration !== 'boolean'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: context.reportId,
    version: context.version,
    disclosure: context.usedForGeneration ? 'disclosed' : 'not_disclosed',
  });
}

function publicHealthExamContext(turn: LocalPilotTurn): Readonly<{
  id: string;
  version: number;
  disclosure: 'disclosed' | 'not_disclosed';
}> | null {
  const context = turn.healthExamContext;
  if (context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    typeof context.examId !== 'string' ||
    !UUID_V7_PATTERN.test(context.examId) ||
    !Number.isSafeInteger(context.version) ||
    context.version < 1 ||
    typeof context.usedForGeneration !== 'boolean'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: context.examId,
    version: context.version,
    disclosure: context.usedForGeneration ? 'disclosed' : 'not_disclosed',
  });
}

function publicChildProfileVersionUsed(turn: LocalPilotTurn): number | null {
  const candidate: unknown = (
    turn as LocalPilotTurn & Readonly<{ childProfileVersionUsed?: unknown }>
  ).childProfileVersionUsed;
  if (candidate === null) return null;
  if (Number.isSafeInteger(candidate) && (candidate as number) > 0) return candidate as number;
  throw new LocalPilotTurnPersistenceError();
}

function publicStoredReplySource(
  source: LocalPilotTurn['replySource'],
): LocalRealTextAlphaReplySource {
  return source === 'legacy' ? 'legacy_unknown' : source;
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

function requiredLocalIdentity(request: FastifyRequest): 'husband' | 'wife' {
  const identity = requiredBodyString(request, 'identity', 4, 7);
  if (identity !== 'husband' && identity !== 'wife') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return identity;
}

function localIdentityPrincipal(identity: 'husband' | 'wife'): LocalPilotPrincipal {
  return Object.freeze({
    householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
    memberId:
      identity === 'husband'
        ? LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
        : LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId,
  });
}

function issueLocalPilotSession(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  signal: AbortSignal,
): LocalPilotIssuedSession {
  try {
    signal.throwIfAborted();
    const normalizedPrincipal = validPrincipal(principal);
    const issued = validIssuedSession(
      composition.sessionCodec.issue(normalizedPrincipal),
      normalizedPrincipal,
      composition.sessionCodec,
    );
    signal.throwIfAborted();
    return issued;
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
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

function validComposition(
  options: BuildLocalPilotAppOptions,
  turnHandler?: LocalPilotTurnRepositoryPort,
): ValidLocalPilotAppComposition {
  const candidate = exactPlainDataRecord(options, [
    'audience',
    'proofConsumer',
    'sessionCodec',
    'requestIdDeriver',
    'runtimeDatabase',
  ]);
  if (
    !Object.hasOwn(candidate, 'audience') ||
    !Object.hasOwn(candidate, 'proofConsumer') ||
    !Object.hasOwn(candidate, 'sessionCodec') ||
    !Object.hasOwn(candidate, 'requestIdDeriver') ||
    !Object.hasOwn(candidate, 'runtimeDatabase')
  ) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  const audience = candidate['audience'];
  const proofConsumer = candidate['proofConsumer'];
  const sessionCodec = candidate['sessionCodec'];
  const requestIdDeriver = candidate['requestIdDeriver'];
  const runtimeDatabase = candidate['runtimeDatabase'];
  if (
    typeof audience !== 'string' ||
    !isAudience(audience) ||
    !isExactProofConsumer(proofConsumer) ||
    !isExactRequestIdDeriver(requestIdDeriver) ||
    !HmacLocalPilotSessionCodec.isRuntimeInstance(sessionCodec) ||
    !LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(runtimeDatabase) ||
    !DbBackedLocalPilotProofConsumer.isBoundToRuntimeDatabase(proofConsumer, runtimeDatabase)
  ) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  const turns = turnHandler ?? runtimeDatabase.turns;
  if (!isTurnRepositoryPort(turns)) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  return Object.freeze({
    audience,
    proofConsumer,
    sessionCodec,
    requestIdDeriver,
    runtimeDatabase,
    turns,
  });
}

function isTurnRepositoryPort(value: unknown): value is LocalPilotTurnRepositoryPort {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LocalPilotTurnRepositoryPort).store === 'function' &&
    typeof (value as LocalPilotTurnRepositoryPort).findExact === 'function'
  );
}

function isOcrProvider(value: unknown): value is OcrProvider {
  try {
    if (typeof value !== 'object' || value === null) return false;
    const provider = value as Partial<OcrProvider>;
    const capabilities = provider.capabilities;
    if (
      typeof provider.provider !== 'string' ||
      !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
      typeof provider.approvedForSensitiveData !== 'boolean' ||
      typeof provider.recognize !== 'function' ||
      typeof capabilities !== 'object' ||
      capabilities === null ||
      (capabilities.execution !== 'local' && capabilities.execution !== 'cloud') ||
      !Array.isArray(capabilities.supportedMimeTypes) ||
      capabilities.supportedMimeTypes.some(
        (mimeType) =>
          mimeType !== 'application/pdf' &&
          mimeType !== 'image/jpeg' &&
          mimeType !== 'image/png' &&
          mimeType !== 'image/bmp',
      ) ||
      !Number.isSafeInteger(capabilities.maxInputBytes) ||
      capabilities.maxInputBytes < 1 ||
      capabilities.maxInputBytes > 100 * 1_024 * 1_024 ||
      !Number.isSafeInteger(capabilities.maxPages) ||
      capabilities.maxPages < 1 ||
      capabilities.maxPages > 1_000 ||
      (capabilities.coordinateSpace !== 'normalized-top-left' &&
        capabilities.coordinateSpace !== 'pixel-top-left') ||
      typeof capabilities.requiresCredentials !== 'boolean' ||
      typeof capabilities.sourceLeavesDevice !== 'boolean' ||
      (capabilities.execution === 'local' && capabilities.sourceLeavesDevice) ||
      (capabilities.execution === 'cloud' && !capabilities.sourceLeavesDevice) ||
      (capabilities.pdfRasterDpi !== undefined &&
        (!Number.isSafeInteger(capabilities.pdfRasterDpi) ||
          capabilities.pdfRasterDpi < 72 ||
          capabilities.pdfRasterDpi > 600))
    ) {
      return false;
    }
    publicLocalAsq3OcrProvider(provider as OcrProvider);
    return true;
  } catch {
    return false;
  }
}

function isLocalRawDocumentProvider(value: unknown): value is RawDocumentProvider {
  try {
    if (typeof value !== 'object' || value === null) return false;
    const provider = value as Partial<RawDocumentProvider>;
    const capabilities = provider.capabilities;
    if (
      typeof provider.provider !== 'string' ||
      !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
      typeof provider.approvedForSensitiveData !== 'boolean' ||
      typeof provider.parse !== 'function' ||
      typeof capabilities !== 'object' ||
      capabilities === null ||
      capabilities.execution !== 'local' ||
      !Array.isArray(capabilities.supportedMimeTypes) ||
      capabilities.supportedMimeTypes.length < 1 ||
      capabilities.supportedMimeTypes.some(
        (mimeType) =>
          mimeType !== 'application/pdf' && mimeType !== 'image/jpeg' && mimeType !== 'image/png',
      ) ||
      !Number.isSafeInteger(capabilities.maxInputBytes) ||
      capabilities.maxInputBytes < 1 ||
      capabilities.maxInputBytes > 100 * 1_024 * 1_024 ||
      !Number.isSafeInteger(capabilities.maxPages) ||
      capabilities.maxPages < 1 ||
      capabilities.maxPages > 1_000 ||
      capabilities.coordinateSpace !== 'normalized-top-left' ||
      capabilities.requiresCredentials ||
      capabilities.sourceLeavesDevice
    ) {
      return false;
    }
    publicLocalRawDocumentProvider(provider as RawDocumentProvider);
    return true;
  } catch {
    return false;
  }
}

function isAudience(value: string): boolean {
  if (typeof value !== 'string' || !/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value)) {
    return false;
  }
  const port = Number(value.slice(value.lastIndexOf(':') + 1));
  return Number.isSafeInteger(port) && port <= 65_535;
}

function isExactProofConsumer(value: unknown): value is DbBackedLocalPilotProofConsumer {
  return DbBackedLocalPilotProofConsumer.isRuntimeInstance(value);
}

function isExactRequestIdDeriver(value: unknown): value is LocalPilotRequestIdDeriver {
  return HmacLocalPilotRequestIdDeriver.isRuntimeInstance(value);
}

function assertStoredTurn(
  turn: StoredLocalPilotTurn,
  principal: LocalPilotPrincipal,
  requestId: string,
  syntheticHttps = false,
  realTextAlpha = false,
): LocalRealTextAlphaReplySource | undefined {
  const candidateReplySource: unknown = turn.replySource;
  const replySource = isLocalRealTextAlphaReplySource(candidateReplySource)
    ? candidateReplySource
    : undefined;
  if (
    turn.requestId !== requestId ||
    turn.householdId !== principal.householdId ||
    turn.memberId !== principal.memberId ||
    turn.visibility !== 'member_private' ||
    typeof turn.createdAt !== 'string' ||
    typeof turn.replayed !== 'boolean' ||
    (realTextAlpha && (typeof turn.reply !== 'string' || replySource === undefined)) ||
    (syntheticHttps &&
      (turn.request !== LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT ||
        turn.reply !== LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return replySource;
}

function isLocalRealTextAlphaReplySource(value: unknown): value is LocalRealTextAlphaReplySource {
  return (
    typeof value === 'string' &&
    REAL_TEXT_ALPHA_REPLY_SOURCES.has(value as LocalRealTextAlphaReplySource)
  );
}

function providerFailureCodeForStoredTurn(
  turn: StoredLocalPilotTurn,
  replySource: LocalRealTextAlphaReplySource | undefined,
): PublicProviderFailureCode | undefined {
  const candidate = (turn as StoredLocalPilotTurn & { providerFallbackFailureCode?: unknown })
    .providerFallbackFailureCode;
  if (candidate === undefined) return undefined;
  if (
    replySource !== 'provider_fallback' ||
    typeof candidate !== 'string' ||
    !Object.hasOwn(PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL, candidate)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL[
    candidate as keyof typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL
  ];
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

const sessionResponseSchema = strictObjectSchema(['csrfToken', 'expiresAt'], {
  csrfToken: { type: 'string' },
  expiresAt: { type: 'string' },
});

const loginOptionsResponseSchema = strictObjectSchema(
  ['quickLogin', 'proofLogin', 'healthAnswers'],
  {
    quickLogin: { type: 'boolean' },
    proofLogin: { type: 'boolean', const: true },
    healthAnswers: { type: 'boolean' },
  },
);

const sessionCookieClearedResponseSchema = strictObjectSchema(['status'], {
  status: { type: 'string', const: 'cookie_cleared' },
});

const conversationIdParamsSchema = strictObjectSchema(['conversationId'], {
  conversationId: { type: 'string' },
});

const conversationTurnParamsSchema = strictObjectSchema(['conversationId', 'requestId'], {
  conversationId: { type: 'string' },
  requestId: { type: 'string' },
});

const nullableFeedbackSchema = {
  anyOf: [{ type: 'string', enum: ['helpful', 'not_helpful'] }, { type: 'null' }],
} as const;
const nullableFeedbackReasonSchema = {
  anyOf: [
    {
      type: 'string',
      enum: ['incorrect', 'not_relevant', 'unclear', 'too_generic', 'unsafe', 'other'],
    },
    { type: 'null' },
  ],
} as const;
const nullableTimestampSchema = {
  anyOf: [{ type: 'string' }, { type: 'null' }],
} as const;
const publicReplySourceSchema = {
  type: 'string',
  enum: ['legacy_unknown', 'local_safety', 'local_policy', 'provider', 'provider_fallback'],
} as const;

const asq3ConversationBindingResponseSchema = strictObjectSchema(['id', 'version'], {
  id: { type: 'string' },
  version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const asq3TurnContextResponseSchema = strictObjectSchema(['id', 'version', 'disclosure'], {
  id: { type: 'string' },
  version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  disclosure: { type: 'string', enum: ['disclosed', 'not_disclosed'] },
});

const healthExamTurnContextResponseSchema = strictObjectSchema(['id', 'version', 'disclosure'], {
  id: { type: 'string' },
  version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  disclosure: { type: 'string', enum: ['disclosed', 'not_disclosed'] },
});

const growthJournalSourceContextResponseSchema = strictObjectSchema(
  ['journalId', 'version', 'observedOn', 'interestsCount', 'hasRoutineNotes'],
  {
    journalId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    observedOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    interestsCount: { type: 'integer', minimum: 0, maximum: 12 },
    hasRoutineNotes: { type: 'boolean' },
  },
);

const growthJournalTurnContextResponseSchema = strictObjectSchema(
  ['status', 'disclosure', 'sources'],
  {
    status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable'] },
    disclosure: { type: 'string', enum: ['provider_context', 'not_disclosed'] },
    sources: {
      type: 'array',
      maxItems: 5,
      items: growthJournalSourceContextResponseSchema,
    },
  },
);

const childResourceEventContextResponseSchema = strictObjectSchema(
  ['eventId', 'version', 'occurredOn'],
  {
    eventId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    occurredOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
  },
);

const childResourceSourceContextResponseSchema = strictObjectSchema(
  ['kind', 'resourceId', 'version', 'label', 'events'],
  {
    kind: { type: 'string', enum: ['toy', 'book'] },
    resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    label: { type: 'string', minLength: 1, maxLength: 512 },
    events: {
      type: 'array',
      maxItems: 5,
      items: childResourceEventContextResponseSchema,
    },
  },
);

const childResourceInventorySourceContextResponseSchema = strictObjectSchema(
  ['kind', 'resourceId', 'version', 'label', 'events'],
  {
    kind: { type: 'string', enum: ['toy', 'book'] },
    resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    label: { type: 'string', minLength: 1, maxLength: 512 },
    events: { type: 'array', maxItems: 0, items: childResourceEventContextResponseSchema },
  },
);

const childResourceTurnContextResponseSchema = {
  anyOf: [
    strictObjectSchema(['intent', 'status', 'disclosure', 'sources'], {
      intent: {
        type: 'string',
        enum: ['toy_progress', 'book_reading', 'book_comprehension', 'mixed_progress'],
      },
      status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable'] },
      disclosure: { type: 'string', enum: ['provider_context', 'not_disclosed'] },
      sources: {
        type: 'array',
        maxItems: 5,
        items: childResourceSourceContextResponseSchema,
      },
    }),
    strictObjectSchema(['intent', 'status', 'disclosure', 'sources'], {
      intent: {
        type: 'string',
        enum: ['toy_inventory', 'book_inventory', 'mixed_inventory'],
      },
      status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable'] },
      disclosure: { type: 'string', const: 'not_disclosed' },
      sources: {
        type: 'array',
        maxItems: 5,
        items: childResourceInventorySourceContextResponseSchema,
      },
    }),
  ],
} as const;

const turnFeedbackBodySchema = strictObjectSchema(['feedback', 'reason'], {
  feedback: nullableFeedbackSchema,
  reason: nullableFeedbackReasonSchema,
});

const conversationSummaryResponseSchema = strictObjectSchema(
  [
    'conversationId',
    'title',
    'providerId',
    'model',
    'createdAt',
    'lastActivityAt',
    'turnCount',
    'legacy',
    'asq3Report',
    'lastReplySource',
  ],
  {
    conversationId: { type: 'string' },
    title: { type: 'string' },
    providerId: { type: 'string', enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS, 'legacy'] },
    model: { type: 'string' },
    createdAt: { type: 'string' },
    lastActivityAt: { type: 'string' },
    turnCount: { type: 'integer', minimum: 1 },
    legacy: { type: 'boolean' },
    asq3Report: { anyOf: [asq3ConversationBindingResponseSchema, { type: 'null' }] },
    lastReplySource: { anyOf: [publicReplySourceSchema, { type: 'null' }] },
  },
);

const conversationListResponseSchema = strictObjectSchema(['conversations'], {
  conversations: {
    type: 'array',
    maxItems: 20,
    items: conversationSummaryResponseSchema,
  },
});

const workspaceTurnResponseSchema = strictObjectSchema(
  [
    'conversationId',
    'requestId',
    'request',
    'reply',
    'replySource',
    'childProfileVersionUsed',
    'asq3ReportContext',
    'healthExamContext',
    'growthJournalContext',
    'childResourceContext',
    'createdAt',
    'replayed',
    'feedback',
    'feedbackReason',
    'feedbackAt',
  ],
  {
    conversationId: { type: 'string' },
    requestId: { type: 'string' },
    request: { type: 'string' },
    reply: { type: 'string' },
    replySource: publicReplySourceSchema,
    childProfileVersionUsed: {
      anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }],
    },
    asq3ReportContext: { anyOf: [asq3TurnContextResponseSchema, { type: 'null' }] },
    healthExamContext: { anyOf: [healthExamTurnContextResponseSchema, { type: 'null' }] },
    growthJournalContext: {
      anyOf: [growthJournalTurnContextResponseSchema, { type: 'null' }],
    },
    childResourceContext: {
      anyOf: [childResourceTurnContextResponseSchema, { type: 'null' }],
    },
    childResourceTargetDisposition: {
      type: 'string',
      enum: ['none', 'applied', 'ignored'],
    },
    providerFailureCode: {
      type: 'string',
      enum: PROVIDER_FAILURE_PUBLIC_CODES,
    },
    createdAt: { type: 'string' },
    replayed: { type: 'boolean' },
    feedback: nullableFeedbackSchema,
    feedbackReason: nullableFeedbackReasonSchema,
    feedbackAt: nullableTimestampSchema,
  },
);

const conversationDetailResponseSchema = strictObjectSchema(['conversation', 'turns'], {
  conversation: conversationSummaryResponseSchema,
  turns: { type: 'array', maxItems: 50, items: workspaceTurnResponseSchema },
});

const turnFeedbackResponseSchema = strictObjectSchema(
  ['conversationId', 'requestId', 'feedback', 'feedbackReason', 'feedbackAt'],
  {
    conversationId: { type: 'string' },
    requestId: { type: 'string' },
    feedback: nullableFeedbackSchema,
    feedbackReason: nullableFeedbackReasonSchema,
    feedbackAt: nullableTimestampSchema,
  },
);

const conversationDeleteResponseSchema = strictObjectSchema(['deleted'], {
  deleted: { type: 'boolean', const: true },
});

const storedTurnResponseSchema = strictObjectSchema(['requestId', 'createdAt', 'replayed'], {
  requestId: { type: 'string' },
  createdAt: { type: 'string' },
  replayed: { type: 'boolean' },
});

const realTextAlphaStoredTurnResponseSchema = strictObjectSchema(
  ['requestId', 'reply', 'replySource', 'createdAt', 'replayed'],
  {
    requestId: { type: 'string' },
    reply: { type: 'string' },
    replySource: {
      type: 'string',
      enum: ['legacy_unknown', 'local_safety', 'local_policy', 'provider', 'provider_fallback'],
    },
    providerFailureCode: {
      type: 'string',
      enum: PROVIDER_FAILURE_PUBLIC_CODES,
    },
    createdAt: { type: 'string' },
    replayed: { type: 'boolean' },
  },
);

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

const pulledTurnResponseSchema = strictObjectSchema(
  ['requestId', 'request', 'reply', 'createdAt'],
  {
    requestId: { type: 'string' },
    request: { type: 'string' },
    reply: { type: 'string' },
    createdAt: { type: 'string' },
  },
);
