import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LocalPilotToyNotFoundError,
  type LocalPilotToyData,
  type LocalPilotToyAbilityLinkData,
  type LocalPilotToyChallengeData,
  type LocalPilotToyPlayEventData,
} from '@parenting-assistant/db';
import { beginLocalPilotOperation } from '../operation-signal.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import {
  requiredBodyInteger,
  requiredBodyTrue,
  requiredExactBody,
  requiredMatchingBodyIdempotencyKey,
  requiredResourceId,
} from '../http/request.js';
import { requireCsrf, requireSession } from '../http/session.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { requireFamilyMemberAction } from './member-access.js';
import {
  toyPermissionActions,
  resourcePermissions,
  resourcePermissionsSchema,
} from './child-resource-permissions.js';

import {
  requiredEventListQuery,
  requiredNestedCreate,
  requiredNestedUpdate,
  requiredResourceListQuery,
} from './child-resource-input.js';
import {
  cascadeDeleteBodySchema,
  childResourceAgeRangeSchema,
  childResourceCatalogSourceSchema,
  childResourceFieldSourcesSchema,
  childResourceIdSchema,
  childResourceIdempotencyKeySchema,
  childResourceNullableIdSchema,
  childResourceNullableTextSchema,
  deletedResponseSchema,
  eventListQuerySchema,
  expectedVersionBodySchema,
  observationStageSchema,
  resourceListQuerySchema,
} from './child-resource-schemas.js';
import { deriveLocalPilotRequestId } from './request-id.js';

export function registerLocalAlphaToyRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  toys: ValidLocalPilotAppComposition['runtimeDatabase']['toys'],
): void {
  const requireAction = requireFamilyMemberAction.bind(undefined, composition);
  app.get(
    '/pilot/v1/toys',
    {
      schema: {
        querystring: resourceListQuerySchema,
        response: { 200: toyPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireAction(session, 'child_resource:read', operation.signal);
        const page = await toys.list(
          { principal: session.principal, ...requiredResourceListQuery(request) },
          operation.signal,
        );
        return {
          items: page.items,
          nextCursor: page.nextCursor ?? null,
          permissions: resourcePermissions(member, toyPermissionActions),
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/preflight',
    {
      schema: {
        body: preflightToyBodySchema,
        response: { 200: toyPreflightResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredPreflightToy(request);
        const toyId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const preflight = await toys.preflight(
          { principal: session.principal, toyId, toy: input.toy },
          operation.signal,
        );
        return {
          ...(preflight.existingAttempt === undefined
            ? {}
            : { existingAttempt: preflight.existingAttempt }),
          matches: preflight.matches,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys',
    {
      schema: {
        body: createToyBodySchema,
        response: { 201: toyMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredCreateToy(request);
        const toyId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const toy = await toys.create(
          {
            principal: session.principal,
            toyId,
            idempotencyKey: input.idempotencyKey,
            toy: input.toy,
            ...(input.createAnyway === true ? { createAnyway: true as const } : {}),
          },
          operation.signal,
        );
        return reply.status(201).send({ toy });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/toys/:toyId',
    {
      schema: {
        params: toyIdParamsSchema,
        response: { 200: toyDetailResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireAction(session, 'child_resource:read', operation.signal);
        const toyId = requiredResourceId(request, 'toyId');
        const [detail, playEvents] = await Promise.all([
          toys.get({ principal: session.principal, toyId }, operation.signal),
          toys.listPlayEvents({ principal: session.principal, toyId, limit: 50 }, operation.signal),
        ]);
        if (detail === undefined) throw new LocalPilotToyNotFoundError();
        const { abilityLinks, challenges, ...toy } = detail;
        return {
          permissions: resourcePermissions(member, toyPermissionActions),
          toy,
          abilityLinks,
          challenges,
          playEvents: playEvents.items,
          nextEventCursor: playEvents.nextCursor ?? null,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId',
    {
      schema: {
        params: toyIdParamsSchema,
        body: updateToyBodySchema,
        response: { 200: toyMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const toy = await toys.update(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            ...requiredUpdateToy(request),
          },
          operation.signal,
        );
        return { toy };
      } finally {
        operation.dispose();
      }
    },
  );

  for (const [path, action] of [
    ['/pilot/v1/toys/:toyId/archive', 'archive'],
    ['/pilot/v1/toys/:toyId/restore', 'restore'],
  ] as const) {
    app.post(
      path,
      {
        schema: {
          params: toyIdParamsSchema,
          body: expectedVersionBodySchema,
          response: { 200: toyMutationResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireAction(session, 'child_resource:archive_restore', operation.signal);
          const toy = await toys[action](
            {
              principal: session.principal,
              toyId: requiredResourceId(request, 'toyId'),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            },
            operation.signal,
          );
          return { toy };
        } finally {
          operation.dispose();
        }
      },
    );
  }

  app.delete(
    '/pilot/v1/toys/:toyId',
    {
      schema: {
        params: toyIdParamsSchema,
        body: cascadeDeleteBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:delete', operation.signal);
        await toys.deleteToy(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            confirmCascade: requiredBodyTrue(request, 'confirmCascade'),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  registerLocalAlphaToyNestedRoutes(app, composition);
}

function registerLocalAlphaToyNestedRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const requireAction = requireFamilyMemberAction.bind(undefined, composition);
  const toys = composition.runtimeDatabase.toys;

  app.get(
    '/pilot/v1/toys/:toyId/abilities',
    {
      schema: {
        params: toyIdParamsSchema,
        response: { 200: toyAbilityListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireAction(session, 'child_resource:read', operation.signal);
        const abilityLinks = await toys.listAbilityLinks(
          { principal: session.principal, toyId: requiredResourceId(request, 'toyId') },
          operation.signal,
        );
        return { abilityLinks };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/abilities',
    {
      schema: {
        params: toyIdParamsSchema,
        body: createToyAbilityBodySchema,
        response: { 201: toyAbilityMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredNestedCreate<LocalPilotToyAbilityLinkData>(request, 'abilityLink');
        const abilityLinkId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const abilityLink = await toys.createAbilityLink(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            abilityLinkId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ abilityLink });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId/abilities/:abilityLinkId',
    {
      schema: {
        params: toyAbilityParamsSchema,
        body: updateToyAbilityBodySchema,
        response: { 200: toyAbilityMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredNestedUpdate<LocalPilotToyAbilityLinkData>(request, 'abilityLink');
        const abilityLink = await toys.updateAbilityLink(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            abilityLinkId: requiredResourceId(request, 'abilityLinkId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { abilityLink };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/toys/:toyId/abilities/:abilityLinkId',
    {
      schema: {
        params: toyAbilityParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'toy_ability_link:delete', operation.signal);
        await toys.deleteAbilityLink(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            abilityLinkId: requiredResourceId(request, 'abilityLinkId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/toys/:toyId/challenges',
    {
      schema: {
        params: toyIdParamsSchema,
        response: { 200: toyChallengeListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireAction(session, 'child_resource:read', operation.signal);
        const challenges = await toys.listChallenges(
          { principal: session.principal, toyId: requiredResourceId(request, 'toyId') },
          operation.signal,
        );
        return { challenges };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/challenges',
    {
      schema: {
        params: toyIdParamsSchema,
        body: createToyChallengeBodySchema,
        response: { 201: toyChallengeMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredNestedCreate<LocalPilotToyChallengeData>(request, 'challenge');
        const challengeId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const challenge = await toys.createChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ challenge });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId/challenges/:challengeId',
    {
      schema: {
        params: toyChallengeParamsSchema,
        body: updateToyChallengeBodySchema,
        response: { 200: toyChallengeMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredNestedUpdate<LocalPilotToyChallengeData>(request, 'challenge');
        const challenge = await toys.updateChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId: requiredResourceId(request, 'challengeId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { challenge };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/challenges/:challengeId/retire',
    {
      schema: {
        params: toyChallengeParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: toyChallengeMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:retire_goal_or_challenge', operation.signal);
        const challenge = await toys.retireChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId: requiredResourceId(request, 'challengeId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { challenge };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/toys/:toyId/challenges/:challengeId',
    {
      schema: {
        params: toyChallengeParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:delete', operation.signal);
        await toys.deleteChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId: requiredResourceId(request, 'challengeId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/toys/:toyId/play-events',
    {
      schema: {
        params: toyIdParamsSchema,
        querystring: eventListQuerySchema,
        response: { 200: toyPlayEventPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireAction(session, 'child_resource:read', operation.signal);
        const page = await toys.listPlayEvents(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            ...requiredEventListQuery(request),
          },
          operation.signal,
        );
        return { playEvents: page.items, nextCursor: page.nextCursor ?? null };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/play-events',
    {
      schema: {
        params: toyIdParamsSchema,
        body: createToyPlayEventBodySchema,
        response: { 201: toyPlayEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'activity_event:edit', operation.signal);
        const input = requiredNestedCreate<LocalPilotToyPlayEventData>(request, 'event');
        const eventId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const playEvent = await toys.createPlayEvent(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            eventId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ playEvent });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId/play-events/:eventId',
    {
      schema: {
        params: toyEventParamsSchema,
        body: updateToyPlayEventBodySchema,
        response: { 200: toyPlayEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'activity_event:edit', operation.signal);
        const input = requiredNestedUpdate<LocalPilotToyPlayEventData>(request, 'event');
        const playEvent = await toys.updatePlayEvent(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            eventId: requiredResourceId(request, 'eventId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { playEvent };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/toys/:toyId/play-events/:eventId',
    {
      schema: {
        params: toyEventParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'activity_event:delete', operation.signal);
        await toys.deletePlayEvent(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            eventId: requiredResourceId(request, 'eventId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function requiredCreateToy(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; toy: LocalPilotToyData; createAnyway?: true }> {
  const hasCreateAnyway =
    typeof request.body === 'object' &&
    request.body !== null &&
    Object.hasOwn(request.body, 'createAnyway');
  const body = requiredExactBody(
    request,
    hasCreateAnyway ? ['idempotencyKey', 'toy', 'createAnyway'] : ['idempotencyKey', 'toy'],
  );
  if (hasCreateAnyway && body['createAnyway'] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    toy: body['toy'] as LocalPilotToyData,
    ...(hasCreateAnyway ? { createAnyway: true as const } : {}),
  });
}

function requiredPreflightToy(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; toy: LocalPilotToyData }> {
  const body = requiredExactBody(request, ['idempotencyKey', 'toy']);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    toy: body['toy'] as LocalPilotToyData,
  });
}

function requiredUpdateToy(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; toy: LocalPilotToyData }> {
  const body = requiredExactBody(request, ['expectedVersion', 'toy']);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    toy: body['toy'] as LocalPilotToyData,
  });
}

const holdingDataProperties = {
  holdingStatus: { type: 'string', enum: ['held', 'sold', 'gifted'] },
  purchaseChannel: childResourceNullableTextSchema,
  purchaseAmount: {
    anyOf: [
      { type: 'null' },
      { type: 'string', pattern: '^(?:0|[1-9]\\d{0,11})(?:\\.\\d{0,3}[1-9])?$' },
    ],
  },
  purchaseCurrency: {
    anyOf: [{ type: 'null' }, { type: 'string', pattern: '^[A-Z]{3}$' }],
  },
} as const;

export const toyDataSchema = strictObjectSchema(
  [
    'name',
    'brand',
    'series',
    'model',
    'barcode',
    'manufacturer',
    'toyType',
    'playDescription',
    'material',
    'recommendedAge',
    'safetyNotes',
    'acquiredOn',
    'acquisitionMethod',
    'tags',
    'notes',
    'imageUrl',
    'catalogSource',
    'fieldSources',
  ],
  {
    name: { type: 'string', minLength: 1, maxLength: 200 },
    brand: childResourceNullableTextSchema,
    series: childResourceNullableTextSchema,
    model: childResourceNullableTextSchema,
    barcode: childResourceNullableTextSchema,
    manufacturer: childResourceNullableTextSchema,
    toyType: childResourceNullableTextSchema,
    playDescription: childResourceNullableTextSchema,
    material: childResourceNullableTextSchema,
    recommendedAge: childResourceAgeRangeSchema,
    safetyNotes: childResourceNullableTextSchema,
    acquiredOn: childResourceNullableTextSchema,
    acquisitionMethod: childResourceNullableTextSchema,
    tags: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 60 } },
    notes: childResourceNullableTextSchema,
    imageUrl: childResourceNullableTextSchema,
    catalogSource: childResourceCatalogSourceSchema,
    fieldSources: {
      ...childResourceFieldSourcesSchema,
      maxItems: 32,
    },
    ...holdingDataProperties,
  },
);

const toyResponseDataSchema = {
  ...toyDataSchema,
  required: [
    ...toyDataSchema.required,
    'holdingStatus',
    'purchaseChannel',
    'purchaseAmount',
    'purchaseCurrency',
  ],
} as const;

export const toyRecordResponseSchema = strictObjectSchema(
  ['toyId', 'version', 'status', 'toy', 'createdAt', 'updatedAt'],
  {
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    toy: toyResponseDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: 'string' },
  },
);

const toyAbilityDataSchema = strictObjectSchema(
  ['dimension', 'summary', 'sourceType', 'evidenceLevel', 'derivation', 'sourceUrls', 'notes'],
  {
    dimension: {
      type: 'string',
      enum: [
        'fine_motor',
        'gross_motor_coordination',
        'visual_spatial',
        'cognitive_problem_solving',
        'language_communication',
        'attention_executive_function',
        'social_emotional_cooperation',
        'imagination_creativity',
        'sensory_exploration',
      ],
    },
    summary: { type: 'string', minLength: 1, maxLength: 1_000 },
    sourceType: {
      type: 'string',
      enum: ['professional_standard', 'manufacturer', 'retailer', 'general_web', 'model_inference'],
    },
    evidenceLevel: {
      type: 'string',
      enum: ['professional', 'manufacturer', 'general_web', 'inference_only'],
    },
    derivation: { type: 'string', enum: ['source_statement', 'model_inference'] },
    sourceUrls: { type: 'array', maxItems: 8, items: { type: 'string' } },
    notes: childResourceNullableTextSchema,
  },
);

export const toyAbilityResponseSchema = strictObjectSchema(
  ['abilityLinkId', 'toyId', 'version', 'link', 'createdAt', 'updatedAt'],
  {
    abilityLinkId: childResourceIdSchema,
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    link: toyAbilityDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);

const toyChallengeDataSchema = strictObjectSchema(['title', 'successCriteria', 'sortOrder'], {
  title: { type: 'string', minLength: 1, maxLength: 160 },
  successCriteria: childResourceNullableTextSchema,
  sortOrder: { type: 'integer', minimum: 0, maximum: 10_000 },
});

export const toyChallengeResponseSchema = strictObjectSchema(
  ['challengeId', 'toyId', 'version', 'status', 'challenge', 'createdAt', 'updatedAt'],
  {
    challengeId: childResourceIdSchema,
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'retired'] },
    challenge: toyChallengeDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    retiredAt: { type: 'string' },
  },
);

const toyPlayEventDataSchema = strictObjectSchema(
  ['occurredOn', 'challengeId', 'playMode', 'observationStage', 'notes'],
  {
    occurredOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    challengeId: childResourceNullableIdSchema,
    playMode: { type: 'string', enum: ['guided', 'independent', 'shared', 'other'] },
    observationStage: observationStageSchema,
    notes: childResourceNullableTextSchema,
  },
);

export const toyPlayEventResponseSchema = strictObjectSchema(
  ['eventId', 'toyId', 'version', 'event', 'createdAt', 'updatedAt'],
  {
    eventId: childResourceIdSchema,
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    event: toyPlayEventDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);

const toyIdParamsSchema = strictObjectSchema(['toyId'], { toyId: childResourceIdSchema });

const toyAbilityParamsSchema = strictObjectSchema(['toyId', 'abilityLinkId'], {
  toyId: childResourceIdSchema,
  abilityLinkId: childResourceIdSchema,
});

const toyChallengeParamsSchema = strictObjectSchema(['toyId', 'challengeId'], {
  toyId: childResourceIdSchema,
  challengeId: childResourceIdSchema,
});

const toyEventParamsSchema = strictObjectSchema(['toyId', 'eventId'], {
  toyId: childResourceIdSchema,
  eventId: childResourceIdSchema,
});

const createToyBodySchema = strictObjectSchema(['idempotencyKey', 'toy'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  toy: toyDataSchema,
  createAnyway: { type: 'boolean', const: true },
});

const preflightToyBodySchema = strictObjectSchema(['idempotencyKey', 'toy'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  toy: toyDataSchema,
});

const updateToyBodySchema = strictObjectSchema(['expectedVersion', 'toy'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  toy: toyDataSchema,
});

const createToyAbilityBodySchema = strictObjectSchema(['idempotencyKey', 'abilityLink'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  abilityLink: toyAbilityDataSchema,
});

const updateToyAbilityBodySchema = strictObjectSchema(['expectedVersion', 'abilityLink'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  abilityLink: toyAbilityDataSchema,
});

const createToyChallengeBodySchema = strictObjectSchema(['idempotencyKey', 'challenge'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  challenge: toyChallengeDataSchema,
});

const updateToyChallengeBodySchema = strictObjectSchema(['expectedVersion', 'challenge'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  challenge: toyChallengeDataSchema,
});

const createToyPlayEventBodySchema = strictObjectSchema(['idempotencyKey', 'event'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  event: toyPlayEventDataSchema,
});

const updateToyPlayEventBodySchema = strictObjectSchema(['expectedVersion', 'event'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  event: toyPlayEventDataSchema,
});

export const toyMutationResponseSchema = strictObjectSchema(['toy'], {
  toy: toyRecordResponseSchema,
});

const toyDuplicateMatchSchema = strictObjectSchema(
  ['toyId', 'version', 'status', 'holdingStatus', 'strength', 'reason', 'name', 'updatedAt'],
  {
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    holdingStatus: holdingDataProperties.holdingStatus,
    strength: { type: 'string', enum: ['strong', 'weak'] },
    reason: { type: 'string', enum: ['barcode', 'brand_and_model', 'same_name'] },
    name: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);

const toyPreflightResponseSchema = strictObjectSchema(['matches'], {
  existingAttempt: toyRecordResponseSchema,
  matches: { type: 'array', maxItems: 256, items: toyDuplicateMatchSchema },
});

const toyPageResponseSchema = strictObjectSchema(['items', 'nextCursor', 'permissions'], {
  permissions: resourcePermissionsSchema(toyPermissionActions),
  items: { type: 'array', maxItems: 50, items: toyRecordResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});

const toyAbilityListResponseSchema = strictObjectSchema(['abilityLinks'], {
  abilityLinks: { type: 'array', items: toyAbilityResponseSchema },
});

const toyAbilityMutationResponseSchema = strictObjectSchema(['abilityLink'], {
  abilityLink: toyAbilityResponseSchema,
});

const toyChallengeListResponseSchema = strictObjectSchema(['challenges'], {
  challenges: { type: 'array', items: toyChallengeResponseSchema },
});

const toyChallengeMutationResponseSchema = strictObjectSchema(['challenge'], {
  challenge: toyChallengeResponseSchema,
});

const toyPlayEventPageResponseSchema = strictObjectSchema(['playEvents', 'nextCursor'], {
  playEvents: { type: 'array', maxItems: 50, items: toyPlayEventResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});

const toyPlayEventMutationResponseSchema = strictObjectSchema(['playEvent'], {
  playEvent: toyPlayEventResponseSchema,
});

const toyDetailResponseSchema = strictObjectSchema(
  ['toy', 'abilityLinks', 'challenges', 'playEvents', 'nextEventCursor', 'permissions'],
  {
    toy: toyRecordResponseSchema,
    abilityLinks: { type: 'array', items: toyAbilityResponseSchema },
    challenges: { type: 'array', items: toyChallengeResponseSchema },
    playEvents: { type: 'array', maxItems: 50, items: toyPlayEventResponseSchema },
    nextEventCursor: childResourceNullableTextSchema,
    permissions: resourcePermissionsSchema(toyPermissionActions),
  },
);
