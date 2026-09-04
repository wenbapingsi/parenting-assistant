import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';

import {
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfilePersistenceError,
  LocalPilotChildProfileValidationError,
  LocalPilotChildProfileVersionConflictError,
  LocalPilotDeletionAuthorityError,
  LocalPilotDeletionConflictError,
  LocalPilotDeletionPersistenceError,
  LocalPilotDeletionValidationError,
  LocalPilotRuntimeDatabaseBundle,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  type LocalPilotChildProfile as LocalPilotChildProfileSnapshot,
  type LocalPilotHouseholdDeletionResult,
  type LocalPilotChildProfileData,
  type LocalPilotChildProfileState,
  type FindExactLocalPilotTurnInput,
  type LocalPilotTurn,
  type StoredLocalPilotTurn,
  type StoreLocalPilotTurnInput,
} from '@parenting-assistant/db';
import type { LocalRealTextAlphaProviderFallbackFailureCode } from '@parenting-assistant/local-alpha-core';
import { ProviderOperationError } from '@parenting-assistant/providers';

import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from './real-text-alpha-bootstrap.js';
import {
  LocalAlphaProviderAdmin,
  type ConfigureLocalAlphaProviderInput,
} from './local-provider-admin.js';
import {
  LOCAL_ALPHA_GENERATION_PROVIDERS,
  type LocalAlphaGenerationProvider,
} from './local-provider-vault.js';
import {
  HmacLocalPilotRequestIdDeriver,
  type LocalPilotRequestIdDeriver,
} from './request-id-deriver.js';
import {
  DbBackedLocalPilotProofConsumer,
  type LocalPilotLoginProofConsumptionInput,
} from './login-proof.js';
import { LocalPilotOperationCancelledError, beginLocalPilotOperation } from './operation-signal.js';
import { LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY } from './local-reply-policy.js';
import {
  isExactLocalRealTextAlphaWebFetch,
  localRealTextAlphaWebResource,
  type LocalRealTextAlphaWebResource,
} from './browser-shell-boundary.js';
import {
  HmacLocalPilotSessionCodec,
  type LocalPilotAuthenticatedSession,
  type LocalPilotIssuedSession,
  type LocalPilotPrincipal,
  type LocalPilotSessionCodec,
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

const SESSION_COOKIE_NAME = '__Host-pa_pilot_session';
const HOUSEHOLD_DELETION_CONFIRMATION = 'DELETE_HOUSEHOLD' as const;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const REAL_TEXT_ALPHA_REPLY_SOURCES = new Set([
  'local_safety',
  'local_policy',
  'provider',
  'provider_fallback',
  'stored_replay',
] as const);

type LocalRealTextAlphaReplySource =
  'local_safety' | 'local_policy' | 'provider' | 'provider_fallback' | 'stored_replay';

const PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL = Object.freeze({
  authentication_failed: 'provider_authentication_failed',
  rate_limited: 'provider_rate_limited',
  timeout: 'provider_timeout',
  configuration_invalid: 'provider_configuration_invalid',
  upstream_rejected: 'provider_request_rejected',
  invalid_output: 'provider_response_invalid',
  upstream_unavailable: 'provider_upstream_error',
  intent_mismatch: 'intent_mismatch',
  post_safety_rejected: 'post_safety_rejected',
} as const satisfies Readonly<Record<LocalRealTextAlphaProviderFallbackFailureCode, string>>);

type PublicProviderFailureCode =
  (typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL)[keyof typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL];

export interface LocalPilotTurnRepositoryPort {
  store(input: StoreLocalPilotTurnInput, signal?: AbortSignal): Promise<StoredLocalPilotTurn>;
  findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined>;
}

export type BuildLocalPilotAppOptions = Readonly<{
  audience: string;
  proofConsumer: DbBackedLocalPilotProofConsumer;
  sessionCodec: HmacLocalPilotSessionCodec;
  requestIdDeriver: LocalPilotRequestIdDeriver;
  runtimeDatabase: LocalPilotRuntimeDatabaseBundle;
}>;

type ValidLocalPilotAppComposition = BuildLocalPilotAppOptions &
  Readonly<{ turns: LocalPilotTurnRepositoryPort }>;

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
  );
}

/** Registers the Alpha routes onto a TLS host that has not been claimed. */
export async function buildLocalPilotRealTextAlphaHttpsKernel(
  host: LocalPilotHttpsHost,
  options: BuildLocalPilotAppOptions,
  turns: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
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
): Promise<FastifyInstance> {
  const composition = validComposition(options, turnHandler);
  const syntheticHttps = mode === 'synthetic_https';
  const realTextAlpha = mode === 'real_text_alpha_unlistened' || mode === 'real_text_alpha_https';
  if (
    typeof quickLoginEnabled !== 'boolean' ||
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
      async () => ({ quickLogin: quickLoginEnabled, proofLogin: true as const }),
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
      registerLocalAlphaProviderAdminRoutes(app, composition, providerAdmin);
    }
    registerLocalAlphaChildProfileRoutes(app, composition);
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
        const text = requiredBodyString(request, 'text', 1, 16_000);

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
          ...(realTextAlpha ? { reply: stored.reply, replySource } : {}),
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

function registerLocalAlphaChildProfileRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  app.get(
    '/pilot/v1/child-profile',
    {
      schema: {
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const state = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/child-profile/draft',
    {
      schema: {
        body: childProfileDraftBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredChildProfileDraft(request);
        const state = await composition.runtimeDatabase.childProfiles.saveDraft(
          { principal: session.principal, ...input },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/child-profile/confirm',
    {
      schema: {
        body: childProfileConfirmBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        const state = await composition.runtimeDatabase.childProfiles.confirmDraft(
          {
            principal: session.principal,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaProviderAdminRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
): void {
  app.get(
    '/pilot/v1/admin/generation-providers',
    {
      schema: {
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return providerAdmin.publicState(isProviderAdministrator(session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/admin/generation-providers/:providerId',
    {
      schema: {
        params: providerIdParamsSchema,
        body: providerConfigurationBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const providerId = requiredProviderId(request);
        const workspaceId = optionalBodyString(request, 'workspaceId', 1, 63);
        const configuration: ConfigureLocalAlphaProviderInput = Object.freeze({
          providerId,
          apiKey: requiredBodyString(request, 'apiKey', 1, 4_096),
          model: requiredBodyString(request, 'model', 1, 256),
          ...(workspaceId === undefined ? {} : { workspaceId }),
          retention: requiredProviderRetention(request),
          approvedForFamilyData: requiredBodyTrue(request, 'approvedForFamilyData'),
        });
        try {
          await providerAdmin.configure(configuration);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/generation-provider-selection',
    {
      schema: {
        body: providerSelectionBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const providerId = requiredBodyProviderId(request, 'providerId');
        try {
          await providerAdmin.select(providerId);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/generation-providers/:providerId/test',
    {
      schema: {
        params: providerIdParamsSchema,
        body: emptyBodySchema,
        response: { 200: providerTestResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        try {
          await providerAdmin.test(requiredProviderId(request), operation.signal);
        } catch (error) {
          throw mapProviderTestError(error);
        }
        return { status: 'ok' as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

async function requireActiveAlphaMember(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  await requireActiveAlphaPrincipal(composition, session.principal, signal);
}

async function requireActiveAlphaPrincipal(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  signal: AbortSignal,
): Promise<void> {
  if (
    principal.householdId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId ||
    (principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId &&
      principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId)
  ) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  try {
    signal.throwIfAborted();
    if (!(await composition.runtimeDatabase.turns.hasActiveAuthority(principal, signal))) {
      throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
    }
    signal.throwIfAborted();
  } catch (error) {
    if (error instanceof PilotApiError) throw error;
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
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

async function requireProviderAdministrator(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  await requireActiveAlphaMember(composition, session, signal);
  if (!isProviderAdministrator(session.principal)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

function isProviderAdministrator(principal: LocalPilotPrincipal): boolean {
  return (
    principal.householdId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId &&
    principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
  );
}

function isChildProfileConfirmer(principal: LocalPilotPrincipal): boolean {
  return (
    principal.householdId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId &&
    principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId
  );
}

function requiredProviderId(request: FastifyRequest): LocalAlphaGenerationProvider {
  return validLocalAlphaProviderId(requestParameter(request, 'providerId'));
}

function requiredBodyProviderId(
  request: FastifyRequest,
  key: string,
): LocalAlphaGenerationProvider {
  return validLocalAlphaProviderId(requiredBodyString(request, key, 3, 16));
}

function validLocalAlphaProviderId(value: string): LocalAlphaGenerationProvider {
  if (!LOCAL_ALPHA_GENERATION_PROVIDERS.includes(value as LocalAlphaGenerationProvider)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as LocalAlphaGenerationProvider;
}

function requiredProviderRetention(request: FastifyRequest): 'none' | 'contractual' {
  const value = requiredBodyString(request, 'retention', 4, 11);
  if (value !== 'none' && value !== 'contractual') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

function requiredBodyTrue(request: FastifyRequest, key: string): true {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if ((request.body as Record<string, unknown>)[key] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return true;
}

function optionalBodyString(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): string | undefined {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  if (!Object.hasOwn(body, key)) return undefined;
  const value = body[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

function mapProviderConfigurationError(error: unknown): PilotApiError {
  if (error instanceof ProviderOperationError && error.code === 'PROVIDER_CONFIGURATION_INVALID') {
    return new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
}

/**
 * Converts provider diagnostics into a small, stable local vocabulary. Never
 * reuse an upstream message here: it can contain request bodies, credentials,
 * provider request IDs, or other details that do not belong in the browser.
 */
function mapProviderTestError(error: unknown): PilotApiError {
  if (!(error instanceof ProviderOperationError)) {
    return new PilotApiError(502, 'provider_upstream_error', 'Provider connection test failed');
  }
  switch (error.code) {
    case 'PROVIDER_AUTHENTICATION_FAILED':
      return new PilotApiError(
        400,
        'provider_authentication_failed',
        'Provider authentication failed',
      );
    case 'PROVIDER_RATE_LIMITED':
      return new PilotApiError(429, 'provider_rate_limited', 'Provider rate limit exceeded');
    case 'PROVIDER_TIMEOUT':
      return new PilotApiError(504, 'provider_timeout', 'Provider connection test timed out');
    case 'PROVIDER_CONFIGURATION_INVALID':
    case 'PROVIDER_REGION_NOT_APPROVED':
      return new PilotApiError(
        400,
        'provider_configuration_invalid',
        'Provider configuration is invalid',
      );
    case 'PROVIDER_INVALID_OUTPUT':
      return new PilotApiError(
        502,
        'provider_response_invalid',
        'Provider returned an invalid response',
      );
    default:
      return new PilotApiError(502, 'provider_upstream_error', 'Provider connection test failed');
  }
}

class PilotApiError extends Error {
  constructor(
    readonly statusCode: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503 | 504,
    readonly code: string,
    readonly safeMessage: string,
  ) {
    super(code);
    this.name = 'PilotApiError';
  }
}

function mapError(error: unknown): Readonly<{
  statusCode: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503 | 504;
  payload: Readonly<{ code: string; message: string }>;
}> {
  if (error instanceof PilotApiError) {
    return {
      statusCode: error.statusCode,
      payload: { code: error.code, message: error.safeMessage },
    };
  }
  if (error instanceof LocalPilotTurnReplayConflictError) {
    return { statusCode: 409, payload: { code: 'conflict', message: 'Request conflicts' } };
  }
  if (error instanceof LocalPilotChildProfileVersionConflictError) {
    return {
      statusCode: 409,
      payload: {
        code: 'child_profile_version_conflict',
        message: 'Child profile changed; reload before saving',
      },
    };
  }
  if (error instanceof LocalPilotChildProfileValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotChildProfileAuthorityError) {
    return {
      statusCode: 401,
      payload: { code: 'unauthenticated', message: 'Authentication required' },
    };
  }
  if (error instanceof LocalPilotChildProfilePersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (error instanceof LocalPilotDeletionConflictError) {
    return { statusCode: 409, payload: { code: 'conflict', message: 'Request conflicts' } };
  }
  if (error instanceof LocalPilotDeletionValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotDeletionAuthorityError) {
    return { statusCode: 403, payload: { code: 'forbidden', message: 'Request forbidden' } };
  }
  if (error instanceof LocalPilotDeletionPersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (error instanceof LocalPilotTurnValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotTurnAuthorityError) {
    return {
      statusCode: 401,
      payload: { code: 'unauthenticated', message: 'Authentication required' },
    };
  }
  if (error instanceof LocalPilotTurnPersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (error instanceof LocalPilotOperationCancelledError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (isFastifyStatus(error, 429)) {
    return { statusCode: 429, payload: { code: 'rate_limited', message: 'Request rejected' } };
  }
  if (isFastifyBadRequest(error)) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  return { statusCode: 500, payload: { code: 'internal_error', message: 'Request failed' } };
}

function requireExactTransportBoundary(
  request: FastifyRequest,
  expectedHost: string,
  expectedOrigin: string,
  realTextAlpha: boolean,
): void {
  if (!hasExactSingleRawHeader(request, 'host', expectedHost)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  const webResource = realTextAlpha
    ? localRealTextAlphaWebResource(request.method, request.url)
    : undefined;
  if (webResource !== undefined) {
    requireExactWebTransportBoundary(request, webResource);
    return;
  }
  if (
    !hasExactSingleRawHeader(request, 'sec-fetch-site', 'same-origin') ||
    !hasExactSingleRawHeader(request, 'sec-fetch-mode', 'cors') ||
    !hasExactSingleRawHeader(request, 'sec-fetch-dest', 'empty')
  ) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  const origins = rawHeaderValues(request, 'origin');
  if (request.method === 'POST' || request.method === 'PUT' || request.method === 'DELETE') {
    if (origins.length !== 1 || origins[0] !== expectedOrigin) {
      throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    }
  } else if (origins.length > 1 || (origins.length === 1 && origins[0] !== expectedOrigin)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

function requireExactWebTransportBoundary(
  request: FastifyRequest,
  resource: LocalRealTextAlphaWebResource,
): void {
  if (
    !isExactLocalRealTextAlphaWebFetch(resource, {
      origins: rawHeaderValues(request, 'origin'),
      sites: rawHeaderValues(request, 'sec-fetch-site'),
      modes: rawHeaderValues(request, 'sec-fetch-mode'),
      destinations: rawHeaderValues(request, 'sec-fetch-dest'),
    })
  ) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

function setSessionCookie(reply: FastifyReply, issued: LocalPilotIssuedSession): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE_NAME}=${issued.sessionToken}; Path=/; Expires=${new Date(issued.expiresAt).toUTCString()}; HttpOnly; Secure; SameSite=Strict`,
  );
}

function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
  );
}

function hasExactSingleRawHeader(request: FastifyRequest, name: string, value: string): boolean {
  const values = rawHeaderValues(request, name);
  return values.length === 1 && values[0] === value;
}

function rawHeaderValues(request: FastifyRequest, name: string): string[] {
  const values: string[] = [];
  const raw = request.raw.rawHeaders;
  for (let index = 0; index < raw.length; index += 2) {
    if (raw[index]?.toLowerCase() === name) values.push(raw[index + 1] ?? '');
  }
  return values;
}

function requireSession(
  request: FastifyRequest,
  codec: LocalPilotSessionCodec,
): LocalPilotAuthenticatedSession {
  const cookieHeaders = rawHeaderValues(request, 'cookie');
  if (cookieHeaders.length !== 1 || (cookieHeaders[0]?.length ?? 0) > 8_192) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  const matches = (cookieHeaders[0] ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (matches.length !== 1) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  const token = matches[0]?.slice(SESSION_COOKIE_NAME.length + 1) ?? '';
  let session: LocalPilotAuthenticatedSession | undefined;
  try {
    session = codec.authenticate(token);
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (session === undefined) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  return validAuthenticatedSession(session);
}

function requireCsrf(
  request: FastifyRequest,
  codec: LocalPilotSessionCodec,
  session: LocalPilotAuthenticatedSession,
): void {
  const values = rawHeaderValues(request, 'x-csrf-token');
  if (values.length !== 1) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  let valid = false;
  try {
    valid = codec.matchesCsrf(session, values[0] ?? '');
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (!valid) throw new PilotApiError(403, 'forbidden', 'Request forbidden');
}

function requireSyntheticPrincipal(principal: LocalPilotPrincipal, syntheticHttps: boolean): void {
  if (syntheticHttps && !isExactLocalPilotSyntheticPrincipal(principal)) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
}

function requiredCanonicalIdempotencyKey(request: FastifyRequest): string {
  const values = rawHeaderValues(request, 'idempotency-key');
  const value = values[0];
  if (values.length !== 1 || value === undefined || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(value, 'base64url');
  try {
    if (decoded.byteLength !== 32 || decoded.toString('base64url') !== value) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
  } finally {
    decoded.fill(0);
  }
  return value;
}

function requiredBodyString(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): string {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

function requiredBodyInteger(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as number;
}

function requiredChildProfileDraft(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; profile: LocalPilotChildProfileData }> {
  const expectedVersion = requiredBodyInteger(request, 'expectedVersion', 0, 2_147_483_647);
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const profile = (request.body as Record<string, unknown>)['profile'];
  const candidate = exactPlainDataRecord(profile, [
    'nickname',
    'birthDate',
    'interests',
    'routineNotes',
  ]);
  const nickname = candidate['nickname'];
  const birthDate = candidate['birthDate'];
  const interests = candidate['interests'];
  const routineNotes = candidate['routineNotes'];
  const normalizedInterests = Array.isArray(interests)
    ? interests.filter((value): value is string => typeof value === 'string')
    : [];
  if (
    typeof nickname !== 'string' ||
    typeof birthDate !== 'string' ||
    !Array.isArray(interests) ||
    normalizedInterests.length !== interests.length ||
    typeof routineNotes !== 'string'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    expectedVersion,
    profile: Object.freeze({
      nickname,
      birthDate,
      interests: Object.freeze(normalizedInterests),
      routineNotes,
    }),
  });
}

function publicChildProfileState(
  state: LocalPilotChildProfileState,
  principal: LocalPilotPrincipal,
): Readonly<{
  version: number;
  canEdit: true;
  canConfirm: boolean;
  draft: ReturnType<typeof publicChildProfileSnapshot> | null;
  confirmed: ReturnType<typeof publicChildProfileSnapshot> | null;
}> {
  if (!Number.isSafeInteger(state.version) || state.version < 0) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: state.version,
    canEdit: true as const,
    canConfirm: isChildProfileConfirmer(principal),
    draft: state.draft === undefined ? null : publicChildProfileSnapshot(state.draft),
    confirmed: state.confirmed === undefined ? null : publicChildProfileSnapshot(state.confirmed),
  });
}

function publicChildProfileSnapshot(snapshot: LocalPilotChildProfileSnapshot): Readonly<{
  version: number;
  status: 'draft' | 'confirmed';
  profile: LocalPilotChildProfileData;
  updatedAt: string;
  confirmedAt: string | null;
}> {
  if (
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 1 ||
    (snapshot.status !== 'draft' && snapshot.status !== 'confirmed') ||
    typeof snapshot.updatedAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.updatedAt) ||
    (snapshot.confirmedAt !== undefined &&
      (typeof snapshot.confirmedAt !== 'string' || !isCanonicalIsoInstant(snapshot.confirmedAt)))
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const profile = snapshot.profile;
  const normalizedInterests = Array.isArray(profile.interests)
    ? profile.interests.filter((value): value is string => typeof value === 'string')
    : [];
  if (
    typeof profile !== 'object' ||
    profile === null ||
    typeof profile.nickname !== 'string' ||
    typeof profile.birthDate !== 'string' ||
    !Array.isArray(profile.interests) ||
    normalizedInterests.length !== profile.interests.length ||
    typeof profile.routineNotes !== 'string'
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: snapshot.version,
    status: snapshot.status,
    profile: Object.freeze({
      nickname: profile.nickname,
      birthDate: profile.birthDate,
      interests: Object.freeze(normalizedInterests),
      routineNotes: profile.routineNotes,
    }),
    updatedAt: snapshot.updatedAt,
    confirmedAt: snapshot.confirmedAt ?? null,
  });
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

function requestParameter(request: FastifyRequest, name: string): string {
  if (typeof request.params !== 'object' || request.params === null) return '';
  const value = (request.params as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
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

function isAudience(value: string): boolean {
  if (typeof value !== 'string' || !/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value)) {
    return false;
  }
  const port = Number(value.slice(value.lastIndexOf(':') + 1));
  return Number.isSafeInteger(port) && port <= 65_535;
}

function validPrincipal(value: LocalPilotPrincipal): LocalPilotPrincipal {
  try {
    const candidate = exactPlainDataRecord(value, ['householdId', 'memberId']);
    const householdId = candidate['householdId'];
    const memberId = candidate['memberId'];
    if (
      !Object.hasOwn(candidate, 'householdId') ||
      !Object.hasOwn(candidate, 'memberId') ||
      typeof householdId !== 'string' ||
      typeof memberId !== 'string' ||
      !UUID_V7_PATTERN.test(householdId) ||
      !UUID_V7_PATTERN.test(memberId)
    ) {
      throw new TypeError('invalid principal');
    }
    return Object.freeze({ householdId, memberId });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function validIssuedSession(
  value: LocalPilotIssuedSession,
  principal: LocalPilotPrincipal,
  codec: LocalPilotSessionCodec,
): LocalPilotIssuedSession {
  try {
    const candidate = exactPlainDataRecord(value, ['sessionToken', 'csrfToken', 'expiresAt']);
    const sessionToken = candidate['sessionToken'];
    const csrfToken = candidate['csrfToken'];
    const expiresAt = candidate['expiresAt'];
    if (
      !Object.hasOwn(candidate, 'sessionToken') ||
      !Object.hasOwn(candidate, 'csrfToken') ||
      !Object.hasOwn(candidate, 'expiresAt') ||
      typeof sessionToken !== 'string' ||
      !/^pa1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u.test(sessionToken) ||
      sessionToken.length > 768 ||
      typeof csrfToken !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/u.test(csrfToken) ||
      typeof expiresAt !== 'string' ||
      !isCanonicalIsoInstant(expiresAt)
    ) {
      throw new TypeError('invalid issued session');
    }
    const authenticated = codec.authenticate(sessionToken);
    if (authenticated === undefined) throw new TypeError('invalid issued session');
    const normalized = validAuthenticatedSession(authenticated);
    if (
      normalized.principal.householdId !== principal.householdId ||
      normalized.principal.memberId !== principal.memberId ||
      normalized.expiresAt !== expiresAt ||
      !codec.matchesCsrf(normalized, csrfToken)
    ) {
      throw new TypeError('invalid issued session');
    }
    return Object.freeze({ sessionToken, csrfToken, expiresAt });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function validAuthenticatedSession(
  value: LocalPilotAuthenticatedSession,
): LocalPilotAuthenticatedSession {
  try {
    const candidate = exactPlainDataRecord(value, [
      'principal',
      'sessionId',
      'csrfDigest',
      'expiresAt',
    ]);
    const principal = validPrincipal(candidate['principal'] as LocalPilotPrincipal);
    const sessionId = candidate['sessionId'];
    const csrfDigest = candidate['csrfDigest'];
    const expiresAt = candidate['expiresAt'];
    if (
      !Object.hasOwn(candidate, 'principal') ||
      !Object.hasOwn(candidate, 'sessionId') ||
      !Object.hasOwn(candidate, 'csrfDigest') ||
      !Object.hasOwn(candidate, 'expiresAt') ||
      typeof sessionId !== 'string' ||
      !/^[A-Za-z0-9_-]{22}$/u.test(sessionId) ||
      typeof csrfDigest !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/u.test(csrfDigest) ||
      typeof expiresAt !== 'string' ||
      !isCanonicalIsoInstant(expiresAt)
    ) {
      throw new TypeError('invalid authenticated session');
    }
    return Object.freeze({ principal, sessionId, csrfDigest, expiresAt });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function isCanonicalIsoInstant(value: string): boolean {
  const milliseconds = Date.parse(value);
  return Number.isSafeInteger(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function isExactProofConsumer(value: unknown): value is DbBackedLocalPilotProofConsumer {
  return DbBackedLocalPilotProofConsumer.isRuntimeInstance(value);
}

function isExactRequestIdDeriver(value: unknown): value is LocalPilotRequestIdDeriver {
  return HmacLocalPilotRequestIdDeriver.isRuntimeInstance(value);
}

function exactPlainDataRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Local pilot API input is invalid');
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.some(
      (key) =>
        typeof key !== 'string' || !allowedKeys.includes(key) || !hasOwnDataProperty(value, key),
    )
  ) {
    throw new TypeError('Local pilot API input is invalid');
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}

function assertStoredTurn(
  turn: StoredLocalPilotTurn,
  principal: LocalPilotPrincipal,
  requestId: string,
  syntheticHttps = false,
  realTextAlpha = false,
): LocalRealTextAlphaReplySource | undefined {
  const candidateReplySource = (turn as StoredLocalPilotTurn & { replySource?: unknown })
    .replySource;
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
    (realTextAlpha &&
      (typeof turn.reply !== 'string' ||
        replySource === undefined ||
        (turn.replayed && replySource !== 'stored_replay') ||
        (!turn.replayed && replySource === 'stored_replay'))) ||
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
    turn.replayed ||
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

function assertPulledTurn(
  turn: LocalPilotTurn,
  principal: LocalPilotPrincipal,
  requestId: string,
  syntheticHttps = false,
): void {
  if (
    turn.requestId !== requestId ||
    turn.householdId !== principal.householdId ||
    turn.memberId !== principal.memberId ||
    turn.visibility !== 'member_private' ||
    typeof turn.request !== 'string' ||
    typeof turn.reply !== 'string' ||
    typeof turn.createdAt !== 'string' ||
    (syntheticHttps &&
      (turn.request !== LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT ||
        turn.reply !== LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY))
  ) {
    throw new LocalPilotTurnPersistenceError();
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

function isFastifyBadRequest(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { statusCode?: unknown; validation?: unknown };
  return (
    candidate.statusCode === 400 ||
    candidate.statusCode === 413 ||
    candidate.statusCode === 415 ||
    candidate.validation !== undefined
  );
}

function isFastifyStatus(error: unknown, statusCode: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { statusCode?: unknown }).statusCode === statusCode
  );
}

function strictObjectSchema(
  required: readonly string[],
  properties: Readonly<Record<string, unknown>>,
) {
  return { type: 'object', additionalProperties: false, required, properties } as const;
}

const errorResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message'],
  properties: { code: { type: 'string' }, message: { type: 'string' } },
} as const;

const errorResponseSchemas = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
  409: errorResponseSchema,
  429: errorResponseSchema,
  500: errorResponseSchema,
  502: errorResponseSchema,
  503: errorResponseSchema,
  504: errorResponseSchema,
} as const;

const sessionResponseSchema = strictObjectSchema(['csrfToken', 'expiresAt'], {
  csrfToken: { type: 'string' },
  expiresAt: { type: 'string' },
});

const loginOptionsResponseSchema = strictObjectSchema(['quickLogin', 'proofLogin'], {
  quickLogin: { type: 'boolean' },
  proofLogin: { type: 'boolean', const: true },
});

const sessionCookieClearedResponseSchema = strictObjectSchema(['status'], {
  status: { type: 'string', const: 'cookie_cleared' },
});

const providerIdSchema = {
  type: 'string',
  enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS],
} as const;

const providerIdParamsSchema = strictObjectSchema(['providerId'], {
  providerId: providerIdSchema,
});

const providerConfigurationBodySchema = strictObjectSchema(
  ['apiKey', 'model', 'retention', 'approvedForFamilyData'],
  {
    apiKey: { type: 'string', minLength: 1, maxLength: 4_096, pattern: '^[!-~]+$' },
    model: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$',
    },
    workspaceId: {
      type: 'string',
      minLength: 1,
      maxLength: 63,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$',
    },
    retention: { type: 'string', enum: ['none', 'contractual'] },
    approvedForFamilyData: { type: 'boolean', const: true },
  },
);

const providerSelectionBodySchema = strictObjectSchema(['providerId'], {
  providerId: providerIdSchema,
});

const emptyBodySchema = strictObjectSchema([], {});

const providerAdminEntryResponseSchema = strictObjectSchema(
  [
    'id',
    'label',
    'configured',
    'selected',
    'model',
    'defaultModel',
    'modelEditable',
    'workspaceRequired',
    'retention',
    'workspaceId',
  ],
  {
    id: providerIdSchema,
    label: { type: 'string' },
    configured: { type: 'boolean' },
    selected: { type: 'boolean' },
    model: { type: 'string' },
    defaultModel: { type: 'string' },
    modelEditable: { type: 'boolean' },
    workspaceRequired: { type: 'boolean' },
    retention: {
      anyOf: [{ type: 'string', enum: ['none', 'contractual'] }, { type: 'null' }],
    },
    workspaceId: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

const providerAdminStateResponseSchema = strictObjectSchema(
  ['selectedProvider', 'canManage', 'persistence', 'providers'],
  {
    selectedProvider: { anyOf: [providerIdSchema, { type: 'null' }] },
    canManage: { type: 'boolean' },
    persistence: { type: 'string', const: 'local_private_file' },
    providers: {
      type: 'array',
      minItems: LOCAL_ALPHA_GENERATION_PROVIDERS.length,
      maxItems: LOCAL_ALPHA_GENERATION_PROVIDERS.length,
      items: providerAdminEntryResponseSchema,
    },
  },
);

const providerTestResponseSchema = strictObjectSchema(['status'], {
  status: { type: 'string', const: 'ok' },
});

const childProfileDataSchema = strictObjectSchema(
  ['nickname', 'birthDate', 'interests', 'routineNotes'],
  {
    nickname: { type: 'string', minLength: 1, maxLength: 64 },
    birthDate: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    interests: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', minLength: 1, maxLength: 80 },
    },
    routineNotes: { type: 'string', maxLength: 2_000 },
  },
);

const childProfileDraftBodySchema = strictObjectSchema(['expectedVersion', 'profile'], {
  expectedVersion: { type: 'integer', minimum: 0, maximum: 2_147_483_647 },
  profile: childProfileDataSchema,
});

const childProfileConfirmBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const childProfileSnapshotResponseSchema = strictObjectSchema(
  ['version', 'status', 'profile', 'updatedAt', 'confirmedAt'],
  {
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['draft', 'confirmed'] },
    profile: childProfileDataSchema,
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

const childProfileStateResponseSchema = strictObjectSchema(
  ['version', 'canEdit', 'canConfirm', 'draft', 'confirmed'],
  {
    version: { type: 'integer', minimum: 0 },
    canEdit: { type: 'boolean' },
    canConfirm: { type: 'boolean' },
    draft: { anyOf: [childProfileSnapshotResponseSchema, { type: 'null' }] },
    confirmed: { anyOf: [childProfileSnapshotResponseSchema, { type: 'null' }] },
  },
);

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
      enum: ['local_safety', 'local_policy', 'provider', 'provider_fallback', 'stored_replay'],
    },
    providerFailureCode: {
      type: 'string',
      enum: Object.values(PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL),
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
