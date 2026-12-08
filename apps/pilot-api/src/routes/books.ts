import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LOCAL_PILOT_BOOK_MAX_RETAINED,
  LocalPilotBookNotFoundError,
  type LocalPilotBookData,
  type LocalPilotBookGoalData,
  type LocalPilotBookReadingEventData,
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
  bookPermissionActions,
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

export function registerLocalAlphaBookRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  books: ValidLocalPilotAppComposition['runtimeDatabase']['books'],
): void {
  const requireAction = requireFamilyMemberAction.bind(undefined, composition);
  app.get(
    '/pilot/v1/books',
    {
      schema: {
        querystring: resourceListQuerySchema,
        response: { 200: bookPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireAction(session, 'child_resource:read', operation.signal);
        const page = await books.list(
          { principal: session.principal, ...requiredResourceListQuery(request) },
          operation.signal,
        );
        return {
          items: page.items,
          nextCursor: page.nextCursor ?? null,
          permissions: resourcePermissions(member, bookPermissionActions),
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books/preflight',
    {
      schema: {
        body: preflightBookBodySchema,
        response: { 200: bookPreflightResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredPreflightBook(request);
        const bookId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const preflight = await books.preflight(
          { principal: session.principal, bookId, book: input.book },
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
    '/pilot/v1/books',
    {
      schema: {
        body: createBookBodySchema,
        response: { 201: bookMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredCreateBook(request);
        const bookId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const book = await books.create(
          {
            principal: session.principal,
            bookId,
            idempotencyKey: input.idempotencyKey,
            book: input.book,
            ...(input.createAnyway === true ? { createAnyway: true as const } : {}),
          },
          operation.signal,
        );
        return reply.status(201).send({ book });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/books/:bookId',
    {
      schema: {
        params: bookIdParamsSchema,
        response: { 200: bookDetailResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireAction(session, 'child_resource:read', operation.signal);
        const bookId = requiredResourceId(request, 'bookId');
        const [detail, readingEvents] = await Promise.all([
          books.get({ principal: session.principal, bookId }, operation.signal),
          books.listReadingEvents(
            { principal: session.principal, bookId, limit: 50 },
            operation.signal,
          ),
        ]);
        if (detail === undefined) throw new LocalPilotBookNotFoundError();
        const { goals, ...book } = detail;
        return {
          permissions: resourcePermissions(member, bookPermissionActions),
          book,
          goals,
          readingEvents: readingEvents.items,
          nextEventCursor: readingEvents.nextCursor ?? null,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/books/:bookId',
    {
      schema: {
        params: bookIdParamsSchema,
        body: updateBookBodySchema,
        response: { 200: bookMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const book = await books.update(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            ...requiredUpdateBook(request),
          },
          operation.signal,
        );
        return { book };
      } finally {
        operation.dispose();
      }
    },
  );

  for (const [path, action] of [
    ['/pilot/v1/books/:bookId/archive', 'archive'],
    ['/pilot/v1/books/:bookId/restore', 'restore'],
  ] as const) {
    app.post(
      path,
      {
        schema: {
          params: bookIdParamsSchema,
          body: expectedVersionBodySchema,
          response: { 200: bookMutationResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireAction(session, 'child_resource:archive_restore', operation.signal);
          const book = await books[action](
            {
              principal: session.principal,
              bookId: requiredResourceId(request, 'bookId'),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            },
            operation.signal,
          );
          return { book };
        } finally {
          operation.dispose();
        }
      },
    );
  }

  app.delete(
    '/pilot/v1/books/:bookId',
    {
      schema: {
        params: bookIdParamsSchema,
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
        await books.deleteBook(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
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

  registerLocalAlphaBookNestedRoutes(app, composition);
}

function registerLocalAlphaBookNestedRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const requireAction = requireFamilyMemberAction.bind(undefined, composition);
  const books = composition.runtimeDatabase.books;

  app.get(
    '/pilot/v1/books/:bookId/goals',
    {
      schema: {
        params: bookIdParamsSchema,
        response: { 200: bookGoalListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireAction(session, 'child_resource:read', operation.signal);
        const goals = await books.listGoals(
          { principal: session.principal, bookId: requiredResourceId(request, 'bookId') },
          operation.signal,
        );
        return { goals };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books/:bookId/goals',
    {
      schema: {
        params: bookIdParamsSchema,
        body: createBookGoalBodySchema,
        response: { 201: bookGoalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredNestedCreate<LocalPilotBookGoalData>(request, 'goal');
        const goalId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const goal = await books.createGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ goal });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/books/:bookId/goals/:goalId',
    {
      schema: {
        params: bookGoalParamsSchema,
        body: updateBookGoalBodySchema,
        response: { 200: bookGoalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:edit', operation.signal);
        const input = requiredNestedUpdate<LocalPilotBookGoalData>(request, 'goal');
        const goal = await books.updateGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId: requiredResourceId(request, 'goalId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { goal };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books/:bookId/goals/:goalId/retire',
    {
      schema: {
        params: bookGoalParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: bookGoalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'child_resource:retire_goal_or_challenge', operation.signal);
        const goal = await books.retireGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId: requiredResourceId(request, 'goalId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { goal };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/books/:bookId/goals/:goalId',
    {
      schema: {
        params: bookGoalParamsSchema,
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
        await books.deleteGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId: requiredResourceId(request, 'goalId'),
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
    '/pilot/v1/books/:bookId/reading-events',
    {
      schema: {
        params: bookIdParamsSchema,
        querystring: eventListQuerySchema,
        response: { 200: bookReadingEventPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireAction(session, 'child_resource:read', operation.signal);
        const page = await books.listReadingEvents(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            ...requiredEventListQuery(request),
          },
          operation.signal,
        );
        return { readingEvents: page.items, nextCursor: page.nextCursor ?? null };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books/:bookId/reading-events',
    {
      schema: {
        params: bookIdParamsSchema,
        body: createBookReadingEventBodySchema,
        response: { 201: bookReadingEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'activity_event:edit', operation.signal);
        const input = requiredNestedCreate<LocalPilotBookReadingEventData>(request, 'event');
        const eventId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const readingEvent = await books.createReadingEvent(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            eventId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ readingEvent });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/books/:bookId/reading-events/:eventId',
    {
      schema: {
        params: bookEventParamsSchema,
        body: updateBookReadingEventBodySchema,
        response: { 200: bookReadingEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'activity_event:edit', operation.signal);
        const input = requiredNestedUpdate<LocalPilotBookReadingEventData>(request, 'event');
        const readingEvent = await books.updateReadingEvent(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            eventId: requiredResourceId(request, 'eventId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { readingEvent };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/books/:bookId/reading-events/:eventId',
    {
      schema: {
        params: bookEventParamsSchema,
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
        await books.deleteReadingEvent(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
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

function requiredCreateBook(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; book: LocalPilotBookData; createAnyway?: true }> {
  const hasCreateAnyway =
    typeof request.body === 'object' &&
    request.body !== null &&
    Object.hasOwn(request.body, 'createAnyway');
  const body = requiredExactBody(
    request,
    hasCreateAnyway ? ['idempotencyKey', 'book', 'createAnyway'] : ['idempotencyKey', 'book'],
  );
  if (hasCreateAnyway && body['createAnyway'] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    book: body['book'] as LocalPilotBookData,
    ...(hasCreateAnyway ? { createAnyway: true as const } : {}),
  });
}

function requiredPreflightBook(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; book: LocalPilotBookData }> {
  const body = requiredExactBody(request, ['idempotencyKey', 'book']);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    book: body['book'] as LocalPilotBookData,
  });
}

function requiredUpdateBook(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; book: LocalPilotBookData }> {
  const body = requiredExactBody(request, ['expectedVersion', 'book']);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    book: body['book'] as LocalPilotBookData,
  });
}

const childResourceStringArraySchema = {
  type: 'array',
  items: { type: 'string' },
} as const;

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

export const bookDataSchema = strictObjectSchema(
  [
    'title',
    'subtitle',
    'authors',
    'translators',
    'illustrators',
    'publisher',
    'publishedOn',
    'edition',
    'binding',
    'pageCount',
    'language',
    'isbn10',
    'isbn13',
    'series',
    'volumeNumber',
    'subjects',
    'bookType',
    'recommendedAge',
    'description',
    'coverUrl',
    'acquiredOn',
    'acquisitionMethod',
    'tags',
    'notes',
    'catalogSource',
    'fieldSources',
  ],
  {
    title: { type: 'string', minLength: 1, maxLength: 300 },
    subtitle: childResourceNullableTextSchema,
    authors: childResourceStringArraySchema,
    translators: childResourceStringArraySchema,
    illustrators: childResourceStringArraySchema,
    publisher: childResourceNullableTextSchema,
    publishedOn: childResourceNullableTextSchema,
    edition: childResourceNullableTextSchema,
    binding: childResourceNullableTextSchema,
    pageCount: {
      type: ['integer', 'null'],
      minimum: 1,
      maximum: 100_000,
    },
    language: { type: 'string', minLength: 2, maxLength: 35 },
    isbn10: childResourceNullableTextSchema,
    isbn13: childResourceNullableTextSchema,
    series: childResourceNullableTextSchema,
    volumeNumber: childResourceNullableTextSchema,
    subjects: { type: 'array', maxItems: 32, items: { type: 'string', maxLength: 100 } },
    bookType: childResourceNullableTextSchema,
    recommendedAge: childResourceAgeRangeSchema,
    description: childResourceNullableTextSchema,
    coverUrl: childResourceNullableTextSchema,
    acquiredOn: childResourceNullableTextSchema,
    acquisitionMethod: childResourceNullableTextSchema,
    tags: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 60 } },
    notes: childResourceNullableTextSchema,
    catalogSource: childResourceCatalogSourceSchema,
    fieldSources: childResourceFieldSourcesSchema,
    ...holdingDataProperties,
  },
);

const bookResponseDataSchema = {
  ...bookDataSchema,
  required: [
    ...bookDataSchema.required,
    'holdingStatus',
    'purchaseChannel',
    'purchaseAmount',
    'purchaseCurrency',
  ],
} as const;

export const bookRecordResponseSchema = strictObjectSchema(
  ['bookId', 'version', 'status', 'book', 'createdAt', 'updatedAt'],
  {
    bookId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    book: bookResponseDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: 'string' },
  },
);

const bookGoalDataSchema = strictObjectSchema(['type', 'title', 'successCriteria', 'sortOrder'], {
  type: { type: 'string', enum: ['reading', 'comprehension'] },
  title: { type: 'string', minLength: 1, maxLength: 160 },
  successCriteria: childResourceNullableTextSchema,
  sortOrder: { type: 'integer', minimum: 0, maximum: 10_000 },
});

export const bookGoalResponseSchema = strictObjectSchema(
  ['goalId', 'bookId', 'version', 'status', 'goal', 'createdAt', 'updatedAt'],
  {
    goalId: childResourceIdSchema,
    bookId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'retired'] },
    goal: bookGoalDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    retiredAt: { type: 'string' },
  },
);

const bookReadingEventDataSchema = strictObjectSchema(
  ['occurredOn', 'goalId', 'readingMode', 'observationStage', 'comprehensionSignals', 'notes'],
  {
    occurredOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    goalId: childResourceNullableIdSchema,
    readingMode: {
      type: 'string',
      enum: [
        'co_reading',
        'listening',
        'independent_browsing',
        'independent_reading',
        'discussion',
      ],
    },
    observationStage: observationStageSchema,
    comprehensionSignals: {
      type: 'array',
      maxItems: 5,
      uniqueItems: true,
      items: {
        type: 'string',
        enum: ['recognition', 'recall', 'retell', 'explanation', 'connection_application'],
      },
    },
    notes: childResourceNullableTextSchema,
  },
);

export const bookReadingEventResponseSchema = strictObjectSchema(
  ['eventId', 'bookId', 'version', 'event', 'createdAt', 'updatedAt'],
  {
    eventId: childResourceIdSchema,
    bookId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    event: bookReadingEventDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);

const bookIdParamsSchema = strictObjectSchema(['bookId'], { bookId: childResourceIdSchema });

const bookGoalParamsSchema = strictObjectSchema(['bookId', 'goalId'], {
  bookId: childResourceIdSchema,
  goalId: childResourceIdSchema,
});

const bookEventParamsSchema = strictObjectSchema(['bookId', 'eventId'], {
  bookId: childResourceIdSchema,
  eventId: childResourceIdSchema,
});

const createBookBodySchema = strictObjectSchema(['idempotencyKey', 'book'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  book: bookDataSchema,
  createAnyway: { type: 'boolean', const: true },
});

const preflightBookBodySchema = strictObjectSchema(['idempotencyKey', 'book'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  book: bookDataSchema,
});

const updateBookBodySchema = strictObjectSchema(['expectedVersion', 'book'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  book: bookDataSchema,
});

const createBookGoalBodySchema = strictObjectSchema(['idempotencyKey', 'goal'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  goal: bookGoalDataSchema,
});

const updateBookGoalBodySchema = strictObjectSchema(['expectedVersion', 'goal'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  goal: bookGoalDataSchema,
});

const createBookReadingEventBodySchema = strictObjectSchema(['idempotencyKey', 'event'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  event: bookReadingEventDataSchema,
});

const updateBookReadingEventBodySchema = strictObjectSchema(['expectedVersion', 'event'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  event: bookReadingEventDataSchema,
});

export const bookMutationResponseSchema = strictObjectSchema(['book'], {
  book: bookRecordResponseSchema,
});

const bookDuplicateMatchSchema = strictObjectSchema(
  ['bookId', 'version', 'status', 'holdingStatus', 'strength', 'reason', 'title', 'updatedAt'],
  {
    bookId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    holdingStatus: holdingDataProperties.holdingStatus,
    strength: { type: 'string', enum: ['strong', 'weak'] },
    reason: { type: 'string', enum: ['equivalent_isbn', 'same_title'] },
    title: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);

const bookPreflightResponseSchema = strictObjectSchema(['matches'], {
  existingAttempt: bookRecordResponseSchema,
  matches: {
    type: 'array',
    maxItems: LOCAL_PILOT_BOOK_MAX_RETAINED,
    items: bookDuplicateMatchSchema,
  },
});

const bookPageResponseSchema = strictObjectSchema(['items', 'nextCursor', 'permissions'], {
  permissions: resourcePermissionsSchema(bookPermissionActions),
  items: { type: 'array', maxItems: 50, items: bookRecordResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});

const bookGoalListResponseSchema = strictObjectSchema(['goals'], {
  goals: { type: 'array', items: bookGoalResponseSchema },
});

const bookGoalMutationResponseSchema = strictObjectSchema(['goal'], {
  goal: bookGoalResponseSchema,
});

const bookReadingEventPageResponseSchema = strictObjectSchema(['readingEvents', 'nextCursor'], {
  readingEvents: { type: 'array', maxItems: 50, items: bookReadingEventResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});

const bookReadingEventMutationResponseSchema = strictObjectSchema(['readingEvent'], {
  readingEvent: bookReadingEventResponseSchema,
});

const bookDetailResponseSchema = strictObjectSchema(
  ['book', 'goals', 'readingEvents', 'nextEventCursor', 'permissions'],
  {
    book: bookRecordResponseSchema,
    goals: { type: 'array', items: bookGoalResponseSchema },
    readingEvents: { type: 'array', maxItems: 50, items: bookReadingEventResponseSchema },
    nextEventCursor: childResourceNullableTextSchema,
    permissions: resourcePermissionsSchema(bookPermissionActions),
  },
);
