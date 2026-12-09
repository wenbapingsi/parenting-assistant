import {
  MAX_BOOK_CATALOG_CANDIDATES,
  BOOK_CATALOG_OPTIONAL_FIELDS,
  MAX_RESOURCE_PHOTO_BYTES,
  MAX_RESOURCE_PHOTO_CANDIDATES,
  MAX_RESOURCE_PHOTO_TOTAL_BYTES,
  MAX_RESOURCE_PHOTOS,
  MAX_TOY_CATALOG_CANDIDATES,
  BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS,
  RESOURCE_PHOTO_EVIDENCE_KINDS,
  RESOURCE_PHOTO_MIME_TYPES,
  TOY_RESOURCE_PHOTO_IDENTITY_FIELDS,
} from '@parenting-assistant/providers';
import { strictObjectSchema } from '../../http/schema.js';

const catalogLookupProviderStateResponseSchema = strictObjectSchema(
  [
    'id',
    'label',
    'available',
    'configured',
    'model',
    'region',
    'retention',
    'sendsProductTermsToProvider',
  ],
  {
    id: {
      type: 'string',
      enum: [
        'qwen_web_toy_lookup',
        'open_library_book_lookup',
        'google_books_book_lookup',
        'qwen_web_book_enrichment',
      ],
    },
    label: { type: 'string' },
    available: { type: 'boolean' },
    configured: { type: 'boolean' },
    model: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    region: { type: 'string' },
    retention: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    sendsProductTermsToProvider: { type: 'boolean', const: true },
  },
);

export const catalogLookupStateResponseSchema = strictObjectSchema(
  ['canManage', 'persistence', 'toyProviders', 'bookProviders'],
  {
    canManage: { type: 'boolean' },
    persistence: { type: 'string', const: 'local_private_file' },
    toyProviders: {
      type: 'array',
      minItems: 1,
      maxItems: 1,
      items: catalogLookupProviderStateResponseSchema,
    },
    bookProviders: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: catalogLookupProviderStateResponseSchema,
    },
  },
);

export const googleBooksCatalogConfigurationBodySchema = strictObjectSchema(
  ['apiKey', 'approvedForCatalogLookup'],
  {
    apiKey: { type: 'string', minLength: 1, maxLength: 4_096, pattern: '^[!-~]+$' },
    approvedForCatalogLookup: { type: 'boolean', const: true },
  },
);

const toyCatalogLookupQuerySchema = {
  ...strictObjectSchema(['locale', 'region'], {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    brand: { type: 'string', minLength: 1, maxLength: 120 },
    model: { type: 'string', minLength: 1, maxLength: 120 },
    barcode: { type: 'string', minLength: 4, maxLength: 64 },
    locale: { type: 'string', minLength: 2, maxLength: 35 },
    region: { type: 'string', minLength: 2, maxLength: 64 },
  }),
  anyOf: [{ required: ['name'] }, { required: ['barcode'] }],
} as const;

export const toyCatalogLookupBodySchema = strictObjectSchema(['provider', 'query'], {
  provider: { type: 'string', const: 'qwen_web_toy_lookup' },
  query: toyCatalogLookupQuerySchema,
});

const bookCatalogLookupQuerySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['locale'],
  anyOf: [{ required: ['isbn'] }, { required: ['title'] }],
  properties: {
    isbn: { type: 'string', minLength: 10, maxLength: 24 },
    title: { type: 'string', minLength: 1, maxLength: 300 },
    author: { type: 'string', minLength: 1, maxLength: 160 },
    publisher: { type: 'string', minLength: 1, maxLength: 200 },
    locale: { type: 'string', minLength: 2, maxLength: 35 },
  },
} as const;

export const bookCatalogLookupBodySchema = strictObjectSchema(['provider', 'query'], {
  provider: {
    type: 'string',
    enum: ['open_library_book_lookup', 'google_books_book_lookup', 'qwen_web_book_enrichment'],
  },
  query: bookCatalogLookupQuerySchema,
});

const nullableCatalogTextSchema = { anyOf: [{ type: 'string' }, { type: 'null' }] } as const;

const nullableCatalogIntegerSchema = {
  anyOf: [{ type: 'integer' }, { type: 'null' }],
} as const;

const catalogLookupSourceResponseSchema = strictObjectSchema(
  ['sourceId', 'sourceType', 'title', 'url', 'summary'],
  {
    sourceId: { type: 'string' },
    sourceType: {
      type: 'string',
      enum: [
        'professional',
        'manufacturer',
        'publisher',
        'bibliographic_database',
        'retailer_or_media',
      ],
    },
    title: { type: 'string' },
    url: { type: 'string' },
    summary: nullableCatalogTextSchema,
  },
);

const catalogFieldProvenanceResponseSchema = strictObjectSchema(['field', 'sourceIds'], {
  field: { type: 'string' },
  sourceIds: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string' } },
});

const catalogAgeRangeResponseSchema = strictObjectSchema(['label', 'minMonths', 'maxMonths'], {
  label: { type: 'string' },
  minMonths: nullableCatalogIntegerSchema,
  maxMonths: nullableCatalogIntegerSchema,
});

const nullableCatalogAgeRangeSchema = {
  anyOf: [catalogAgeRangeResponseSchema, { type: 'null' }],
} as const;

const catalogLookupDescriptorResponseSchema = strictObjectSchema(
  ['capability', 'catalog', 'provider', 'model', 'region', 'retention'],
  {
    capability: { type: 'string', const: 'catalog_lookup' },
    catalog: { type: 'string', enum: ['toy', 'book'] },
    provider: { type: 'string' },
    model: nullableCatalogTextSchema,
    region: { type: 'string' },
    retention: { type: 'string' },
  },
);

const toyAbilityCandidateResponseSchema = strictObjectSchema(
  ['dimension', 'mechanism', 'applicableActivity', 'generation', 'evidenceLevel', 'sourceIds'],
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
    mechanism: { type: 'string' },
    applicableActivity: nullableCatalogTextSchema,
    generation: { type: 'string', enum: ['source_statement', 'model_inference'] },
    evidenceLevel: {
      type: 'string',
      enum: ['professional', 'manufacturer', 'general_web', 'inference_only'],
    },
    sourceIds: { type: 'array', maxItems: 5, items: { type: 'string' } },
  },
);

const toyCatalogCandidateResponseSchema = strictObjectSchema(
  [
    'externalId',
    'name',
    'brand',
    'series',
    'model',
    'barcode',
    'manufacturer',
    'toyTypes',
    'playSummary',
    'materialsSummary',
    'advertisedAge',
    'safetyNotice',
    'imageUrl',
    'sources',
    'fieldProvenance',
    'abilities',
  ],
  {
    externalId: { type: 'string' },
    name: { type: 'string' },
    brand: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    model: nullableCatalogTextSchema,
    barcode: nullableCatalogTextSchema,
    manufacturer: nullableCatalogTextSchema,
    toyTypes: { type: 'array', maxItems: 10, items: { type: 'string' } },
    playSummary: nullableCatalogTextSchema,
    materialsSummary: nullableCatalogTextSchema,
    advertisedAge: nullableCatalogAgeRangeSchema,
    safetyNotice: nullableCatalogTextSchema,
    imageUrl: nullableCatalogTextSchema,
    sources: { type: 'array', minItems: 1, maxItems: 12, items: catalogLookupSourceResponseSchema },
    fieldProvenance: {
      type: 'array',
      maxItems: 32,
      items: catalogFieldProvenanceResponseSchema,
    },
    abilities: {
      type: 'array',
      maxItems: 9,
      items: toyAbilityCandidateResponseSchema,
    },
  },
);

export const toyCatalogLookupResponseSchema = strictObjectSchema(
  ['provider', 'descriptor', 'candidates', 'latencyMs', 'correlationId'],
  {
    provider: { type: 'string', const: 'qwen_web_toy_lookup' },
    descriptor: catalogLookupDescriptorResponseSchema,
    candidates: {
      type: 'array',
      maxItems: MAX_TOY_CATALOG_CANDIDATES,
      items: toyCatalogCandidateResponseSchema,
    },
    latencyMs: { type: 'number', minimum: 0 },
    correlationId: { type: 'string' },
  },
);

const bookCatalogCandidateResponseSchema = strictObjectSchema(
  [
    'externalId',
    'workId',
    'editionId',
    'title',
    'subtitle',
    'authors',
    'translators',
    'illustrators',
    'publishers',
    'publishedDate',
    'editionStatement',
    'binding',
    'pageCount',
    'languages',
    'isbn10',
    'isbn13',
    'series',
    'volume',
    'subjects',
    'audienceAge',
    'summary',
    'coverUrl',
    'sources',
    'fieldProvenance',
  ],
  {
    externalId: { type: 'string' },
    workId: nullableCatalogTextSchema,
    editionId: nullableCatalogTextSchema,
    title: { type: 'string' },
    subtitle: nullableCatalogTextSchema,
    authors: { type: 'array', maxItems: 24, items: { type: 'string' } },
    translators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    illustrators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    publishers: { type: 'array', maxItems: 12, items: { type: 'string' } },
    publishedDate: nullableCatalogTextSchema,
    editionStatement: nullableCatalogTextSchema,
    binding: nullableCatalogTextSchema,
    pageCount: nullableCatalogIntegerSchema,
    languages: { type: 'array', maxItems: 12, items: { type: 'string' } },
    isbn10: nullableCatalogTextSchema,
    isbn13: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    volume: nullableCatalogTextSchema,
    subjects: { type: 'array', maxItems: 20, items: { type: 'string' } },
    audienceAge: nullableCatalogAgeRangeSchema,
    summary: nullableCatalogTextSchema,
    coverUrl: nullableCatalogTextSchema,
    sources: { type: 'array', minItems: 1, maxItems: 12, items: catalogLookupSourceResponseSchema },
    omittedFields: {
      type: 'array',
      minItems: 1,
      maxItems: BOOK_CATALOG_OPTIONAL_FIELDS.length,
      uniqueItems: true,
      items: { type: 'string', enum: [...BOOK_CATALOG_OPTIONAL_FIELDS] },
    },
    fieldProvenance: {
      type: 'array',
      maxItems: 40,
      items: catalogFieldProvenanceResponseSchema,
    },
  },
);

export const bookCatalogLookupResponseSchema = strictObjectSchema(
  ['provider', 'descriptor', 'candidates', 'latencyMs', 'correlationId'],
  {
    provider: {
      type: 'string',
      enum: ['open_library_book_lookup', 'google_books_book_lookup', 'qwen_web_book_enrichment'],
    },
    descriptor: catalogLookupDescriptorResponseSchema,
    candidates: {
      type: 'array',
      maxItems: MAX_BOOK_CATALOG_CANDIDATES,
      items: bookCatalogCandidateResponseSchema,
    },
    hasDiscardedCandidates: { type: 'boolean', const: true },
    latencyMs: { type: 'number', minimum: 0 },
    correlationId: { type: 'string' },
  },
);

const resourcePhotoSourceBodySchema = strictObjectSchema(['mimeType', 'dataBase64'], {
  mimeType: { type: 'string', enum: [...RESOURCE_PHOTO_MIME_TYPES] },
  dataBase64: {
    type: 'string',
    minLength: 4,
    maxLength: Math.ceil(MAX_RESOURCE_PHOTO_BYTES / 3) * 4,
  },
});

export const resourcePhotoIntakePreviewBodySchema = strictObjectSchema(
  ['kind', 'sources', 'cloudDisclosureConsent'],
  {
    kind: { type: 'string', enum: ['toy', 'book'] },
    sources: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_RESOURCE_PHOTOS,
      items: resourcePhotoSourceBodySchema,
    },
    cloudDisclosureConsent: { type: 'boolean', const: true },
  },
);

export const resourcePhotoIntakeStatusResponseSchema = strictObjectSchema(
  [
    'capability',
    'available',
    'configured',
    'providerId',
    'label',
    'model',
    'region',
    'retention',
    'execution',
    'sourceLeavesDevice',
    'supportedMimeTypes',
    'maxImages',
    'maxImageBytes',
    'maxTotalBytes',
    'requiresExplicitConsent',
    'usage',
  ],
  {
    capability: { type: 'string', const: 'resource_photo_understanding' },
    available: { type: 'boolean' },
    configured: { type: 'boolean' },
    providerId: { type: 'string', const: 'qwen-resource-photo-understanding' },
    label: { type: 'string' },
    model: { type: 'string' },
    region: { type: 'string', const: 'cn-beijing' },
    retention: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    execution: { type: 'string', const: 'cloud' },
    sourceLeavesDevice: { type: 'boolean', const: true },
    supportedMimeTypes: {
      type: 'array',
      minItems: RESOURCE_PHOTO_MIME_TYPES.length,
      maxItems: RESOURCE_PHOTO_MIME_TYPES.length,
      items: { type: 'string', enum: [...RESOURCE_PHOTO_MIME_TYPES] },
    },
    maxImages: { type: 'integer', const: MAX_RESOURCE_PHOTOS },
    maxImageBytes: { type: 'integer', const: MAX_RESOURCE_PHOTO_BYTES },
    maxTotalBytes: { type: 'integer', const: MAX_RESOURCE_PHOTO_TOTAL_BYTES },
    requiresExplicitConsent: { type: 'boolean', const: true },
    usage: { type: 'string', const: 'preview_only' },
  },
);

const resourcePhotoClassificationResponseSchema = strictObjectSchema(['value', 'confidence'], {
  value: { type: 'string', enum: ['toy', 'book', 'unknown'] },
  confidence: { type: 'number', minimum: 0, maximum: 1 },
});

const resourcePhotoEvidenceResponseSchema = strictObjectSchema(
  ['sourceIndex', 'evidenceKind', 'confidence', 'evidenceText'],
  {
    sourceIndex: { type: 'integer', minimum: 0, maximum: MAX_RESOURCE_PHOTOS - 1 },
    evidenceKind: { type: 'string', enum: [...RESOURCE_PHOTO_EVIDENCE_KINDS] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    evidenceText: nullableCatalogTextSchema,
  },
);

const resourcePhotoMetadataResponseSchema = strictObjectSchema(
  ['provider', 'model', 'version', 'region', 'retention', 'latencyMs', 'correlationId'],
  {
    provider: { type: 'string' },
    model: { type: 'string' },
    version: { type: 'string' },
    region: { type: 'string' },
    retention: { type: 'string' },
    latencyMs: { type: 'number', minimum: 0 },
    inputUnits: { type: 'number', minimum: 0 },
    outputUnits: { type: 'number', minimum: 0 },
    correlationId: { type: 'string' },
  },
);

const resourcePhotoAgeRangeResponseSchema = strictObjectSchema(
  ['label', 'minMonths', 'maxMonths'],
  {
    label: nullableCatalogTextSchema,
    minMonths: nullableCatalogIntegerSchema,
    maxMonths: nullableCatalogIntegerSchema,
  },
);

const resourcePhotoFieldEvidenceResponseSchema = (fields: readonly string[]) =>
  strictObjectSchema(['field', 'evidence'], {
    field: { type: 'string', enum: [...fields] },
    evidence: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_RESOURCE_PHOTOS,
      items: resourcePhotoEvidenceResponseSchema,
    },
  });

const toyResourcePhotoDataResponseSchema = strictObjectSchema(
  [
    'name',
    'brand',
    'series',
    'model',
    'barcode',
    'manufacturer',
    'toyTypes',
    'playSummary',
    'materialsSummary',
    'advertisedAge',
    'safetyNotice',
  ],
  {
    name: nullableCatalogTextSchema,
    brand: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    model: nullableCatalogTextSchema,
    barcode: nullableCatalogTextSchema,
    manufacturer: nullableCatalogTextSchema,
    toyTypes: { type: 'array', maxItems: 10, items: { type: 'string' } },
    playSummary: nullableCatalogTextSchema,
    materialsSummary: nullableCatalogTextSchema,
    advertisedAge: { anyOf: [resourcePhotoAgeRangeResponseSchema, { type: 'null' }] },
    safetyNotice: nullableCatalogTextSchema,
  },
);

const bookResourcePhotoDataResponseSchema = strictObjectSchema(
  [
    'title',
    'subtitle',
    'authors',
    'translators',
    'illustrators',
    'publishers',
    'publishedDate',
    'editionStatement',
    'binding',
    'pageCount',
    'languages',
    'isbn10',
    'isbn13',
    'series',
    'volume',
    'subjects',
    'audienceAge',
  ],
  {
    title: nullableCatalogTextSchema,
    subtitle: nullableCatalogTextSchema,
    authors: { type: 'array', maxItems: 24, items: { type: 'string' } },
    translators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    illustrators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    publishers: { type: 'array', maxItems: 12, items: { type: 'string' } },
    publishedDate: nullableCatalogTextSchema,
    editionStatement: nullableCatalogTextSchema,
    binding: nullableCatalogTextSchema,
    pageCount: nullableCatalogIntegerSchema,
    languages: { type: 'array', maxItems: 12, items: { type: 'string' } },
    isbn10: nullableCatalogTextSchema,
    isbn13: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    volume: nullableCatalogTextSchema,
    subjects: { type: 'array', maxItems: 20, items: { type: 'string' } },
    audienceAge: { anyOf: [resourcePhotoAgeRangeResponseSchema, { type: 'null' }] },
  },
);

const toyResourcePhotoLookupQueryResponseSchema = strictObjectSchema(
  ['name', 'brand', 'model', 'barcode', 'locale', 'region'],
  {
    name: nullableCatalogTextSchema,
    brand: nullableCatalogTextSchema,
    model: nullableCatalogTextSchema,
    barcode: nullableCatalogTextSchema,
    locale: { type: 'string' },
    region: { type: 'string' },
  },
);

const bookResourcePhotoLookupQueryResponseSchema = strictObjectSchema(
  ['isbn', 'title', 'author', 'publisher', 'locale'],
  {
    isbn: nullableCatalogTextSchema,
    title: nullableCatalogTextSchema,
    author: nullableCatalogTextSchema,
    publisher: nullableCatalogTextSchema,
    locale: { type: 'string' },
  },
);

const toyResourcePhotoCandidateResponseSchema = strictObjectSchema(
  ['data', 'fieldEvidence', 'lookupQuery'],
  {
    data: toyResourcePhotoDataResponseSchema,
    fieldEvidence: {
      type: 'array',
      maxItems: TOY_RESOURCE_PHOTO_IDENTITY_FIELDS.length,
      items: resourcePhotoFieldEvidenceResponseSchema(TOY_RESOURCE_PHOTO_IDENTITY_FIELDS),
    },
    lookupQuery: { anyOf: [toyResourcePhotoLookupQueryResponseSchema, { type: 'null' }] },
  },
);

const bookResourcePhotoCandidateResponseSchema = strictObjectSchema(
  ['data', 'fieldEvidence', 'lookupQuery'],
  {
    data: bookResourcePhotoDataResponseSchema,
    fieldEvidence: {
      type: 'array',
      maxItems: BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS.length,
      items: resourcePhotoFieldEvidenceResponseSchema(BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS),
    },
    lookupQuery: { anyOf: [bookResourcePhotoLookupQueryResponseSchema, { type: 'null' }] },
  },
);

const toyResourcePhotoIntakePreviewResponseSchema = strictObjectSchema(
  ['resourceKind', 'classification', 'insufficient', 'candidates', 'metadata'],
  {
    resourceKind: { type: 'string', const: 'toy' },
    classification: resourcePhotoClassificationResponseSchema,
    insufficient: { type: 'boolean' },
    candidates: {
      type: 'array',
      maxItems: MAX_RESOURCE_PHOTO_CANDIDATES,
      items: toyResourcePhotoCandidateResponseSchema,
    },
    metadata: resourcePhotoMetadataResponseSchema,
  },
);

const bookResourcePhotoIntakePreviewResponseSchema = strictObjectSchema(
  ['resourceKind', 'classification', 'insufficient', 'candidates', 'metadata'],
  {
    resourceKind: { type: 'string', const: 'book' },
    classification: resourcePhotoClassificationResponseSchema,
    insufficient: { type: 'boolean' },
    candidates: {
      type: 'array',
      maxItems: MAX_RESOURCE_PHOTO_CANDIDATES,
      items: bookResourcePhotoCandidateResponseSchema,
    },
    metadata: resourcePhotoMetadataResponseSchema,
  },
);

export const resourcePhotoIntakePreviewResponseSchema = {
  anyOf: [
    toyResourcePhotoIntakePreviewResponseSchema,
    bookResourcePhotoIntakePreviewResponseSchema,
  ],
} as const;
