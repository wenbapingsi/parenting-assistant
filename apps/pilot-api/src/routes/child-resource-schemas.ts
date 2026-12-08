import { LOCAL_PILOT_DUPLICATE_CONFIRMATION_PATTERN } from '@parenting-assistant/db';
import { strictObjectSchema } from '../http/schema.js';

export const childResourceIdSchema = {
  type: 'string',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
} as const;

export const childResourceIdempotencyKeySchema = {
  type: 'string',
  pattern: '^[A-Za-z0-9_-]{43}$',
} as const;

export const childResourceDuplicateConfirmationSchema = {
  type: 'string',
  pattern: LOCAL_PILOT_DUPLICATE_CONFIRMATION_PATTERN,
  description:
    'Candidate snapshot from the preflight response, required with createAnyway for a duplicate.',
} as const;

export const childResourceNullableTextSchema = {
  // Keep null first: Ajv's coercion inside `anyOf` is not rolled back after a
  // successful string branch, so string-first would turn JSON null into ''.
  anyOf: [{ type: 'null' }, { type: 'string' }],
} as const;

export const childResourceNullableIdSchema = {
  anyOf: [{ type: 'null' }, childResourceIdSchema],
} as const;

export const childResourceAgeRangeSchema = strictObjectSchema(['minimumMonths', 'maximumMonths'], {
  minimumMonths: {
    // A union type lets Ajv recognize an already-valid integer before trying
    // coercion. With a null-first `anyOf`, JSON numeric 0 was coerced to null.
    type: ['integer', 'null'],
    minimum: 0,
    maximum: 216,
  },
  maximumMonths: {
    type: ['integer', 'null'],
    minimum: 0,
    maximum: 216,
  },
});

export const childResourceCatalogSourceSchema = {
  anyOf: [
    { type: 'null' },
    strictObjectSchema(['providerId', 'candidateId', 'retrievedAt'], {
      providerId: { type: 'string', minLength: 1, maxLength: 80 },
      candidateId: { type: 'string', minLength: 1, maxLength: 200 },
      retrievedAt: { type: 'string', minLength: 1, maxLength: 64 },
    }),
  ],
} as const;

const childResourceFieldSourceSchema = strictObjectSchema(
  ['field', 'origin', 'providerId', 'sourceUrl'],
  {
    field: { type: 'string', minLength: 1, maxLength: 80 },
    origin: { type: 'string', enum: ['user', 'catalog'] },
    providerId: childResourceNullableTextSchema,
    sourceUrl: childResourceNullableTextSchema,
  },
);

export const childResourceFieldSourcesSchema = {
  type: 'array',
  maxItems: 48,
  items: childResourceFieldSourceSchema,
} as const;

export const observationStageSchema = {
  type: 'string',
  enum: [
    'introduced',
    'exploring',
    'completed_with_support',
    'completed_independently',
    'repeated_independently',
  ],
} as const;

export const resourceListQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['active', 'archived'] },
    holdingStatus: { type: 'string', enum: ['held', 'sold', 'gifted'] },
    query: { type: 'string', minLength: 1, maxLength: 160 },
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;

export const eventListQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;

export const expectedVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

export const cascadeDeleteBodySchema = strictObjectSchema(['expectedVersion', 'confirmCascade'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  confirmCascade: { type: 'boolean', const: true },
});

export const deletedResponseSchema = strictObjectSchema(['deleted'], {
  deleted: { type: 'boolean', const: true },
});
