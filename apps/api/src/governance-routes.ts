import type { FastifyInstance, FastifyRequest } from 'fastify';

import {
  GovernanceError,
  HOUSEHOLD_RELATIONSHIPS,
  isHouseholdRole,
  type HouseholdGovernanceService,
  type HouseholdRelationship,
  type HouseholdRole,
  type VerifiedChannelIdentity,
} from '@parenting-assistant/domain';

export const IDENTITY_PROOF_PURPOSES = [
  'household_bootstrap_husband',
  'household_bootstrap_wife',
  'invitation_acceptance',
  'management_login',
] as const;

export type IdentityProofPurpose = (typeof IDENTITY_PROOF_PURPOSES)[number];

/**
 * Implementations must authenticate, expiry-check, purpose-bind, and consume/replay-protect
 * the opaque proof before returning an identity. A request body is never an identity claim.
 */
export interface ChannelIdentityProofVerifier {
  verify(
    proof: string,
    purpose: IdentityProofPurpose,
  ): Promise<VerifiedChannelIdentity | undefined>;
}

export type GovernanceApiComposition = Readonly<{
  /** Production accepts only a composition explicitly backed by PostgreSQL. */
  durability: 'memory' | 'postgresql';
  service: HouseholdGovernanceService;
  identityProofVerifier: ChannelIdentityProofVerifier;
  authorizeBootstrap(credential: string | undefined): boolean | Promise<boolean>;
  sessionCookieName?: string;
}>;

const governanceErrorResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message'],
  properties: { code: { type: 'string' }, message: { type: 'string' } },
} as const;

const governanceErrors = {
  400: governanceErrorResponseSchema,
  401: governanceErrorResponseSchema,
  403: governanceErrorResponseSchema,
  404: governanceErrorResponseSchema,
  409: governanceErrorResponseSchema,
  503: governanceErrorResponseSchema,
} as const;

export async function registerGovernanceRoutes(
  app: FastifyInstance,
  composition: GovernanceApiComposition,
): Promise<void> {
  const cookieName = validateCookieName(
    composition.sessionCookieName ?? '__Host-pa_management_session',
  );

  app.post(
    '/api/v1/household/initialize',
    {
      schema: {
        body: strictObjectSchema(['husbandIdentityProof', 'wifeIdentityProof'], {
          husbandIdentityProof: boundedStringSchema(32, 2_048),
          wifeIdentityProof: boundedStringSchema(32, 2_048),
        }),
        response: {
          200: initializationResponseSchema,
          201: initializationResponseSchema,
          ...governanceErrors,
        },
      },
    },
    async (request, reply) => {
      const credential = singleHeader(request, 'x-household-bootstrap-authorization');
      if (!(await composition.authorizeBootstrap(credential))) {
        throw new GovernanceError('BOOTSTRAP_FORBIDDEN', 'Bootstrap authorization failed');
      }
      const idempotencyKey = requiredHeader(request, 'idempotency-key', 128, 16);
      const body = requestBody(request);
      const [husbandIdentity, wifeIdentity] = await Promise.all([
        requireVerifiedIdentity(
          composition.identityProofVerifier,
          requiredString(body, 'husbandIdentityProof', 2_048, 32),
          'household_bootstrap_husband',
        ),
        requireVerifiedIdentity(
          composition.identityProofVerifier,
          requiredString(body, 'wifeIdentityProof', 2_048, 32),
          'household_bootstrap_wife',
        ),
      ]);
      const result = await composition.service.initializeHousehold({
        idempotencyKey,
        husbandIdentity,
        wifeIdentity,
      });
      return reply.status(result.replayed ? 200 : 201).send({
        householdId: result.householdId,
        childId: result.childId,
        husbandMemberId: result.husbandMemberId,
        wifeMemberId: result.wifeMemberId,
        replayed: result.replayed,
      });
    },
  );

  app.post(
    '/api/v1/invitations',
    {
      schema: {
        body: strictObjectSchema(['expectedRoles', 'relationship', 'expiresInSeconds', 'maxUses'], {
          expectedRoles: {
            type: 'array',
            minItems: 1,
            maxItems: 4,
            uniqueItems: true,
            items: {
              type: 'string',
              enum: ['system_admin', 'family_steward', 'co_guardian', 'caregiver'],
            },
          },
          relationship: { type: 'string', enum: [...HOUSEHOLD_RELATIONSHIPS] },
          expiresInSeconds: { type: 'integer', minimum: 300, maximum: 604_800 },
          maxUses: { type: 'integer', minimum: 1, maximum: 5 },
        }),
        response: {
          201: {
            type: 'object',
            additionalProperties: false,
            required: [
              'invitationId',
              'invitationToken',
              'expiresAt',
              'maxUses',
              'expectedRoles',
              'relationship',
            ],
            properties: {
              invitationId: { type: 'string' },
              invitationToken: { type: 'string' },
              expiresAt: { type: 'string' },
              maxUses: { type: 'integer' },
              expectedRoles: { type: 'array', items: { type: 'string' } },
              relationship: { type: 'string' },
            },
          },
          ...governanceErrors,
        },
      },
    },
    async (request, reply) => {
      const body = requestBody(request);
      const invitation = await composition.service.createInvitation({
        sessionToken: requiredSessionCookie(request, cookieName),
        csrfToken: requiredCsrfToken(request),
        expectedRoles: requiredRoles(body, 'expectedRoles'),
        relationship: requiredRelationship(body, 'relationship'),
        expiresInSeconds: requiredInteger(body, 'expiresInSeconds'),
        maxUses: requiredInteger(body, 'maxUses'),
      });
      return reply.status(201).send({
        ...invitation,
        expectedRoles: [...invitation.expectedRoles],
        expiresAt: invitation.expiresAt.toISOString(),
      });
    },
  );

  app.post(
    '/api/v1/invitations/accept',
    {
      schema: {
        body: strictObjectSchema(['invitationToken', 'identityProof'], {
          invitationToken: boundedStringSchema(32, 512),
          identityProof: boundedStringSchema(32, 2_048),
        }),
        response: {
          201: {
            type: 'object',
            additionalProperties: false,
            required: ['memberId', 'roles', 'status'],
            properties: {
              memberId: { type: 'string' },
              roles: { type: 'array', items: { type: 'string' } },
              status: { type: 'string', const: 'active' },
            },
          },
          ...governanceErrors,
        },
      },
    },
    async (request, reply) => {
      const body = requestBody(request);
      const identity = await requireVerifiedIdentity(
        composition.identityProofVerifier,
        requiredString(body, 'identityProof', 2_048, 32),
        'invitation_acceptance',
      );
      const membership = await composition.service.acceptInvitation({
        invitationToken: requiredString(body, 'invitationToken', 512, 32),
        identity,
      });
      return reply.status(201).send({
        memberId: membership.memberId,
        roles: [...membership.roles],
        status: membership.status,
      });
    },
  );

  app.post(
    '/api/v1/invitations/:invitationId/revoke',
    {
      schema: {
        params: idParameterSchema('invitationId'),
        body: strictObjectSchema([], {}),
        response: { 204: { type: 'null' }, ...governanceErrors },
      },
    },
    async (request, reply) => {
      await composition.service.revokeInvitation({
        sessionToken: requiredSessionCookie(request, cookieName),
        csrfToken: requiredCsrfToken(request),
        invitationId: requiredParameter(request, 'invitationId'),
      });
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/v1/auth/handoffs',
    {
      schema: {
        body: strictObjectSchema(['identityProof'], {
          identityProof: boundedStringSchema(32, 2_048),
        }),
        response: {
          201: {
            type: 'object',
            additionalProperties: false,
            required: ['handoffToken', 'expiresAt'],
            properties: {
              handoffToken: { type: 'string' },
              expiresAt: { type: 'string' },
            },
          },
          ...governanceErrors,
        },
      },
    },
    async (request, reply) => {
      const body = requestBody(request);
      const identity = await requireVerifiedIdentity(
        composition.identityProofVerifier,
        requiredString(body, 'identityProof', 2_048, 32),
        'management_login',
      );
      const handoff = await composition.service.createLoginHandoff(identity);
      return reply.status(201).send({
        handoffToken: handoff.handoffToken,
        expiresAt: handoff.expiresAt.toISOString(),
      });
    },
  );

  app.post(
    '/api/v1/auth/sessions',
    {
      schema: {
        body: strictObjectSchema(['handoffToken'], { handoffToken: boundedStringSchema(32, 512) }),
        response: {
          201: {
            type: 'object',
            additionalProperties: false,
            required: ['csrfToken', 'expiresAt'],
            properties: {
              csrfToken: { type: 'string' },
              expiresAt: { type: 'string' },
            },
          },
          ...governanceErrors,
        },
      },
    },
    async (request, reply) => {
      const session = await composition.service.consumeLoginHandoff(
        requiredString(requestBody(request), 'handoffToken', 512, 32),
      );
      reply.header(
        'set-cookie',
        managementSessionCookie(cookieName, session.sessionToken, session.expiresAt),
      );
      return reply.status(201).send({
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt.toISOString(),
      });
    },
  );

  app.get(
    '/api/v1/me',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            additionalProperties: false,
            required: ['memberId', 'roles', 'relationship'],
            properties: {
              memberId: { type: 'string' },
              roles: { type: 'array', items: { type: 'string' } },
              relationship: { type: 'string' },
            },
          },
          ...governanceErrors,
        },
      },
    },
    async (request) => {
      const principal = await composition.service.authenticateManagementSession(
        requiredSessionCookie(request, cookieName),
      );
      return {
        memberId: principal.memberId,
        roles: [...principal.roles],
        relationship: principal.relationship,
      };
    },
  );

  app.post(
    '/api/v1/members/:memberId/revoke',
    {
      schema: {
        params: idParameterSchema('memberId'),
        body: strictObjectSchema([], {}),
        response: { 204: { type: 'null' }, ...governanceErrors },
      },
    },
    async (request, reply) => {
      await composition.service.revokeMember({
        sessionToken: requiredSessionCookie(request, cookieName),
        csrfToken: requiredCsrfToken(request),
        memberId: requiredParameter(request, 'memberId'),
      });
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/v1/auth/logout',
    {
      schema: {
        body: strictObjectSchema([], {}),
        response: { 204: { type: 'null' }, ...governanceErrors },
      },
    },
    async (request, reply) => {
      await composition.service.revokeManagementSession({
        sessionToken: requiredSessionCookie(request, cookieName),
        csrfToken: requiredCsrfToken(request),
      });
      reply.header('set-cookie', clearManagementSessionCookie(cookieName));
      return reply.status(204).send();
    },
  );
}

export function governanceErrorHttpResponse(error: GovernanceError): Readonly<{
  statusCode: 400 | 401 | 403 | 404 | 409;
  payload: Readonly<{ code: string; message: string }>;
}> {
  switch (error.code) {
    case 'INVALID_COMMAND':
    case 'INVITATION_UNAVAILABLE':
      return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
    case 'UNAUTHENTICATED':
      return {
        statusCode: 401,
        payload: { code: 'unauthenticated', message: 'Authentication required' },
      };
    case 'BOOTSTRAP_FORBIDDEN':
    case 'CSRF_REJECTED':
    case 'FORBIDDEN':
    case 'INVITATION_ROLE_NOT_ALLOWED':
      return { statusCode: 403, payload: { code: 'forbidden', message: 'Operation forbidden' } };
    case 'MEMBER_NOT_FOUND':
      return { statusCode: 404, payload: { code: 'not_found', message: 'Resource not found' } };
    case 'BOOTSTRAP_CONFLICT':
    case 'IDENTITY_ALREADY_BOUND':
    case 'PROTECTED_MEMBER':
    case 'CONFLICT':
      return {
        statusCode: 409,
        payload: { code: 'conflict', message: 'Operation conflicts with current state' },
      };
  }
}

function strictObjectSchema(
  required: readonly string[],
  properties: Readonly<Record<string, unknown>>,
) {
  return { type: 'object', additionalProperties: false, required, properties } as const;
}

function boundedStringSchema(minLength: number, maxLength: number) {
  return { type: 'string', minLength, maxLength } as const;
}

const initializationResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['householdId', 'childId', 'husbandMemberId', 'wifeMemberId', 'replayed'],
  properties: {
    householdId: { type: 'string' },
    childId: { type: 'string' },
    husbandMemberId: { type: 'string' },
    wifeMemberId: { type: 'string' },
    replayed: { type: 'boolean' },
  },
} as const;

function idParameterSchema(name: string) {
  return strictObjectSchema([name], {
    [name]: { type: 'string', minLength: 36, maxLength: 36 },
  });
}

function requestBody(request: FastifyRequest): Record<string, unknown> {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new GovernanceError('INVALID_COMMAND', 'Request body must be an object');
  }
  return request.body as Record<string, unknown>;
}

function requiredString(
  input: Readonly<Record<string, unknown>>,
  key: string,
  max: number,
  min = 1,
): string {
  const value = input[key];
  if (
    typeof value !== 'string' ||
    value.length < min ||
    value.length > max ||
    value.trim() !== value
  ) {
    throw new GovernanceError('INVALID_COMMAND', `${key} is invalid`);
  }
  return value;
}

function requiredInteger(input: Readonly<Record<string, unknown>>, key: string): number {
  const value = input[key];
  if (!Number.isSafeInteger(value)) {
    throw new GovernanceError('INVALID_COMMAND', `${key} is invalid`);
  }
  return value as number;
}

function requiredRoles(
  input: Readonly<Record<string, unknown>>,
  key: string,
): readonly HouseholdRole[] {
  const value = input[key];
  if (!Array.isArray(value) || !value.every(isHouseholdRole)) {
    throw new GovernanceError('INVALID_COMMAND', `${key} is invalid`);
  }
  return [...value];
}

function requiredRelationship(
  input: Readonly<Record<string, unknown>>,
  key: string,
): HouseholdRelationship {
  const value = input[key];
  if (
    typeof value !== 'string' ||
    !HOUSEHOLD_RELATIONSHIPS.includes(value as HouseholdRelationship)
  ) {
    throw new GovernanceError('INVALID_COMMAND', `${key} is invalid`);
  }
  return value as HouseholdRelationship;
}

function singleHeader(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? undefined : value;
}

function requiredHeader(request: FastifyRequest, name: string, max: number, min = 1): string {
  const value = singleHeader(request, name);
  if (value === undefined || value.length < min || value.length > max || value.trim() !== value) {
    throw new GovernanceError('INVALID_COMMAND', `${name} header is invalid`);
  }
  return value;
}

function requiredParameter(request: FastifyRequest, name: string): string {
  if (typeof request.params !== 'object' || request.params === null) {
    throw new GovernanceError('INVALID_COMMAND', `${name} is invalid`);
  }
  const value = (request.params as Record<string, unknown>)[name];
  if (typeof value !== 'string') {
    throw new GovernanceError('INVALID_COMMAND', `${name} is invalid`);
  }
  return value;
}

function requiredCsrfToken(request: FastifyRequest): string {
  const token = singleHeader(request, 'x-csrf-token');
  if (token === undefined) throw new GovernanceError('CSRF_REJECTED', 'CSRF token is required');
  return token;
}

function requiredSessionCookie(request: FastifyRequest, cookieName: string): string {
  const header = singleHeader(request, 'cookie');
  if (header === undefined || header.length > 8_192) {
    throw new GovernanceError('UNAUTHENTICATED', 'Management session cookie is required');
  }
  const matches = header
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${cookieName}=`));
  if (matches.length !== 1) {
    throw new GovernanceError('UNAUTHENTICATED', 'Management session cookie is invalid');
  }
  const token = matches[0]?.slice(cookieName.length + 1);
  if (token === undefined || token.length < 32 || token.length > 512) {
    throw new GovernanceError('UNAUTHENTICATED', 'Management session cookie is invalid');
  }
  return token;
}

async function requireVerifiedIdentity(
  verifier: ChannelIdentityProofVerifier,
  proof: string,
  purpose: IdentityProofPurpose,
): Promise<VerifiedChannelIdentity> {
  const identity = await verifier.verify(proof, purpose);
  if (identity === undefined) {
    throw new GovernanceError('UNAUTHENTICATED', 'Channel identity proof is invalid');
  }
  return identity;
}

function managementSessionCookie(name: string, token: string, expiresAt: Date): string {
  return `${name}=${token}; Path=/; Expires=${expiresAt.toUTCString()}; HttpOnly; Secure; SameSite=Strict`;
}

function clearManagementSessionCookie(name: string): string {
  return `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

function validateCookieName(name: string): string {
  if (!name.startsWith('__Host-') || !/^[A-Za-z0-9_-]{1,64}$/u.test(name)) {
    throw new TypeError('Governance session cookie name is invalid');
  }
  return name;
}
