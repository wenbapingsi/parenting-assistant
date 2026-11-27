import type { FastifyInstance, FastifyRequest } from 'fastify';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from '../real-text-alpha-bootstrap.js';
import type { LocalPilotLoginProofConsumptionInput } from '../login-proof.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import type { LocalPilotIssuedSession, LocalPilotPrincipal } from '../session-codec.js';
import { isExactLocalPilotSyntheticPrincipal } from '../synthetic-admission.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { requiredBodyString } from '../http/request.js';
import {
  clearSessionCookie,
  isAccountSession,
  requireCsrf,
  requireSession,
  setSessionCookie,
  validIssuedSession,
  validPrincipal,
} from '../http/session.js';
import { isPasskeyHost, rotateWebSession, revokeWebSession } from './web-passkeys.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { requireActiveAlphaPrincipal } from './member-access.js';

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

const sessionResponseSchema = strictObjectSchema(['csrfToken', 'expiresAt'], {
  csrfToken: { type: 'string' },
  expiresAt: { type: 'string' },
  passkeySession: { type: 'boolean', const: true },
});

const loginOptionsResponseSchema = strictObjectSchema(
  ['quickLogin', 'proofLogin', 'passkeyLogin', 'healthAnswers'],
  {
    quickLogin: { type: 'boolean' },
    proofLogin: { type: 'boolean' },
    passkeyLogin: { type: 'boolean' },
    healthAnswers: { type: 'boolean' },
  },
);

const sessionCookieClearedResponseSchema = strictObjectSchema(['status'], {
  status: { type: 'string', const: 'cookie_cleared' },
});

export function registerLocalPilotLoginRoute(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  syntheticHttps: boolean,
): void {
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
}

export function registerLocalAlphaSessionRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  quickLoginEnabled: boolean,
  healthAnswersEnabled: boolean,
  passkeyOrigin: URL,
): void {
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
    async (request) => {
      const passkeyLogin = isPasskeyHost(request, passkeyOrigin.host);
      return {
        quickLogin: !passkeyLogin && quickLoginEnabled,
        proofLogin: !passkeyLogin,
        passkeyLogin,
        healthAnswers: healthAnswersEnabled,
      };
    },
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
          issued = isAccountSession(session)
            ? await rotateWebSession(
                request,
                composition.runtimeDatabase,
                session.expiresAt,
                passkeyOrigin,
              )
            : validIssuedSession(
                composition.sessionCodec.rotate(session),
                session.principal,
                composition.sessionCodec,
              );
          operation.signal.throwIfAborted();
        } catch (error) {
          if (error instanceof PilotApiError) throw error;
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }
        setSessionCookie(reply, issued);
        return {
          csrfToken: issued.csrfToken,
          expiresAt: issued.expiresAt,
          ...(isAccountSession(session) && { passkeySession: true }),
        };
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
        if (isAccountSession(session))
          await revokeWebSession(request, composition.runtimeDatabase, passkeyOrigin);
        clearSessionCookie(reply);
        return { status: 'cookie_cleared' as const };
      } finally {
        operation.dispose();
      }
    },
  );
}
