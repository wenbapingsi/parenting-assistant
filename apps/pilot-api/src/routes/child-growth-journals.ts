import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LocalPilotChildGrowthJournalNotFoundError,
  type LocalPilotChildGrowthJournalData,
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
  isCanonicalCalendarDate,
} from '../http/request.js';
import { requireCsrf, requireSession } from '../http/session.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { requireFamilyMemberAction } from './member-access.js';
import {
  journalPermissionActions,
  resourcePermissions,
  resourcePermissionsSchema,
} from './child-resource-permissions.js';

import {
  childResourceIdSchema,
  childResourceIdempotencyKeySchema,
  childResourceNullableTextSchema,
  deletedResponseSchema,
  expectedVersionBodySchema,
} from './child-resource-schemas.js';
import { deriveLocalPilotRequestId } from './request-id.js';

export function registerLocalAlphaChildGrowthJournalRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const requireAction = requireFamilyMemberAction.bind(undefined, composition);
  const journals = composition.runtimeDatabase.childGrowthJournals;

  app.get(
    '/pilot/v1/child-growth-journals',
    {
      schema: {
        querystring: childGrowthJournalListQuerySchema,
        response: { 200: childGrowthJournalPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireAction(session, 'growth_record:read', operation.signal);
        const page = await journals.list(
          {
            principal: session.principal,
            ...requiredChildGrowthJournalListQuery(request),
          },
          operation.signal,
        );
        return {
          items: page.items,
          nextCursor: page.nextCursor ?? null,
          permissions: resourcePermissions(member, journalPermissionActions),
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/child-growth-journals',
    {
      schema: {
        body: createChildGrowthJournalBodySchema,
        response: { 201: childGrowthJournalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'growth_record:edit', operation.signal);
        const input = requiredCreateChildGrowthJournal(request);
        const journalId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const journal = await journals.create(
          { principal: session.principal, journalId, ...input },
          operation.signal,
        );
        return reply.status(201).send({ journal });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/child-growth-journals/:journalId',
    {
      schema: {
        params: childGrowthJournalIdParamsSchema,
        response: { 200: childGrowthJournalDetailResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireAction(session, 'growth_record:read', operation.signal);
        const journal = await journals.get(
          {
            principal: session.principal,
            journalId: requiredResourceId(request, 'journalId'),
          },
          operation.signal,
        );
        if (journal === undefined) throw new LocalPilotChildGrowthJournalNotFoundError();
        return { journal, permissions: resourcePermissions(member, journalPermissionActions) };
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/child-growth-journals/:journalId',
    {
      schema: {
        params: childGrowthJournalIdParamsSchema,
        body: updateChildGrowthJournalBodySchema,
        response: { 200: childGrowthJournalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'growth_record:edit', operation.signal);
        const journal = await journals.update(
          {
            principal: session.principal,
            journalId: requiredResourceId(request, 'journalId'),
            ...requiredUpdateChildGrowthJournal(request),
          },
          operation.signal,
        );
        return { journal };
      } finally {
        operation.dispose();
      }
    },
  );

  for (const [path, action] of [
    ['/pilot/v1/child-growth-journals/:journalId/archive', 'archive'],
    ['/pilot/v1/child-growth-journals/:journalId/restore', 'restore'],
  ] as const) {
    app.post(
      path,
      {
        schema: {
          params: childGrowthJournalIdParamsSchema,
          body: expectedVersionBodySchema,
          response: { 200: childGrowthJournalMutationResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireAction(session, 'growth_record:archive_restore', operation.signal);
          const journal = await journals[action](
            {
              principal: session.principal,
              journalId: requiredResourceId(request, 'journalId'),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            },
            operation.signal,
          );
          return { journal };
        } finally {
          operation.dispose();
        }
      },
    );
  }

  app.delete(
    '/pilot/v1/child-growth-journals/:journalId',
    {
      schema: {
        params: childGrowthJournalIdParamsSchema,
        body: deleteChildGrowthJournalBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'growth_record:delete', operation.signal);
        await journals.deleteJournal(
          {
            principal: session.principal,
            journalId: requiredResourceId(request, 'journalId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            confirmPermanentDeletion: requiredBodyTrue(request, 'confirmPermanentDeletion'),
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

function requiredChildGrowthJournalListQuery(request: FastifyRequest): Readonly<{
  status?: 'active' | 'archived';
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const query = request.query as Record<string, unknown>;
  const status = query['status'];
  const from = query['from'];
  const to = query['to'];
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (status !== undefined && status !== 'active' && status !== 'archived' && status !== 'all') ||
    (from !== undefined && (typeof from !== 'string' || !isCanonicalCalendarDate(from))) ||
    (to !== undefined && (typeof to !== 'string' || !isCanonicalCalendarDate(to))) ||
    (typeof from === 'string' && typeof to === 'string' && from > to) ||
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(status === 'all' ? {} : { status: status ?? ('active' as const) }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit: limit as number }),
  });
}

function requiredCreateChildGrowthJournal(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; journal: LocalPilotChildGrowthJournalData }> {
  const body = requiredExactBody(request, ['idempotencyKey', 'journal']);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    journal: body['journal'] as LocalPilotChildGrowthJournalData,
  });
}

function requiredUpdateChildGrowthJournal(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; journal: LocalPilotChildGrowthJournalData }> {
  const body = requiredExactBody(request, ['expectedVersion', 'journal']);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    journal: body['journal'] as LocalPilotChildGrowthJournalData,
  });
}

export const childGrowthJournalDataSchema = strictObjectSchema(
  ['observedAt', 'interests', 'routineNotes'],
  {
    observedAt: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    interests: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', minLength: 1, maxLength: 80 },
    },
    routineNotes: { type: 'string', maxLength: 2_000 },
  },
);

export const childGrowthJournalRecordResponseSchema = strictObjectSchema(
  ['journalId', 'version', 'status', 'journal', 'createdAt', 'updatedAt'],
  {
    journalId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    journal: childGrowthJournalDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: 'string' },
  },
);

const childGrowthJournalListQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['active', 'archived', 'all'] },
    from: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    to: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;

const childGrowthJournalIdParamsSchema = strictObjectSchema(['journalId'], {
  journalId: childResourceIdSchema,
});

const createChildGrowthJournalBodySchema = strictObjectSchema(['idempotencyKey', 'journal'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  journal: childGrowthJournalDataSchema,
});

const updateChildGrowthJournalBodySchema = strictObjectSchema(['expectedVersion', 'journal'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  journal: childGrowthJournalDataSchema,
});

const deleteChildGrowthJournalBodySchema = strictObjectSchema(
  ['expectedVersion', 'confirmPermanentDeletion'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmPermanentDeletion: { type: 'boolean', const: true },
  },
);

export const childGrowthJournalMutationResponseSchema = strictObjectSchema(['journal'], {
  journal: childGrowthJournalRecordResponseSchema,
});

const childGrowthJournalPageResponseSchema = strictObjectSchema(
  ['items', 'nextCursor', 'permissions'],
  {
    permissions: resourcePermissionsSchema(journalPermissionActions),
    items: { type: 'array', maxItems: 50, items: childGrowthJournalRecordResponseSchema },
    nextCursor: childResourceNullableTextSchema,
  },
);

const childGrowthJournalDetailResponseSchema = strictObjectSchema(['journal', 'permissions'], {
  journal: childGrowthJournalRecordResponseSchema,
  permissions: resourcePermissionsSchema(journalPermissionActions),
});
