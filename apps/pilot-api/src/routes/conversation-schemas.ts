import { LOCAL_ALPHA_GENERATION_PROVIDERS } from '../local-provider-vault.js';
import { strictObjectSchema } from '../http/schema.js';
import { UUID_V7_PATTERN } from '../http/request.js';

import { PROVIDER_FAILURE_PUBLIC_CODES } from './conversation-output.js';

export const conversationIdParamsSchema = strictObjectSchema(['conversationId'], {
  conversationId: { type: 'string' },
});

export const conversationTurnParamsSchema = strictObjectSchema(['conversationId', 'requestId'], {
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

export const turnFeedbackBodySchema = strictObjectSchema(['feedback', 'reason'], {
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

export const conversationListResponseSchema = strictObjectSchema(['conversations'], {
  conversations: {
    type: 'array',
    maxItems: 20,
    items: conversationSummaryResponseSchema,
  },
});

export const workspaceTurnResponseSchema = strictObjectSchema(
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

export const conversationDetailResponseSchema = strictObjectSchema(['conversation', 'turns'], {
  conversation: conversationSummaryResponseSchema,
  turns: { type: 'array', maxItems: 50, items: workspaceTurnResponseSchema },
});

export const turnFeedbackResponseSchema = strictObjectSchema(
  ['conversationId', 'requestId', 'feedback', 'feedbackReason', 'feedbackAt'],
  {
    conversationId: { type: 'string' },
    requestId: { type: 'string' },
    feedback: nullableFeedbackSchema,
    feedbackReason: nullableFeedbackReasonSchema,
    feedbackAt: nullableTimestampSchema,
  },
);

export const conversationDeleteResponseSchema = strictObjectSchema(['deleted'], {
  deleted: { type: 'boolean', const: true },
});

export const storedTurnResponseSchema = strictObjectSchema(['requestId', 'createdAt', 'replayed'], {
  requestId: { type: 'string' },
  createdAt: { type: 'string' },
  replayed: { type: 'boolean' },
});

export const realTextAlphaStoredTurnResponseSchema = strictObjectSchema(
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

export const pulledTurnResponseSchema = strictObjectSchema(
  ['requestId', 'request', 'reply', 'createdAt'],
  {
    requestId: { type: 'string' },
    request: { type: 'string' },
    reply: { type: 'string' },
    createdAt: { type: 'string' },
  },
);
