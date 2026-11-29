import { MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES } from '@parenting-assistant/providers';
import {
  LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES,
  LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES,
} from '../../local-knowledge-source-catalog.js';
import { strictObjectSchema } from '../../http/schema.js';

export const LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH =
  Math.ceil(MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES / 3) * 4;

export const knowledgeEngineConfigurationBodySchema = strictObjectSchema(
  ['engineId', 'apiKey', 'targetId', 'approvedForLocalKnowledge'],
  {
    engineId: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    apiKey: { type: 'string', minLength: 1, maxLength: 4_096, pattern: '^[!-~]+$' },
    targetId: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$',
    },
    approvedForLocalKnowledge: { type: 'boolean', const: true },
  },
);

export const knowledgeEngineTargetBodySchema = strictObjectSchema(
  ['engineId', 'targetId', 'approvedForLocalKnowledge'],
  {
    engineId: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    targetId: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$',
    },
    approvedForLocalKnowledge: { type: 'boolean', const: true },
  },
);

const knowledgeEndpointResponseSchema = {
  type: 'string',
  format: 'uri',
  pattern: '^http://(?:127\\.0\\.0\\.1|\\[::1\\]):[1-9][0-9]{0,4}$',
};

const knowledgeEngineCatalogEntryResponseSchema = strictObjectSchema(
  ['id', 'label', 'endpoint', 'targetLabel'],
  {
    id: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    label: { type: 'string', enum: ['AnythingLLM', 'RAGFlow'] },
    endpoint: knowledgeEndpointResponseSchema,
    targetLabel: { type: 'string', enum: ['Workspace Slug', 'Dataset ID'] },
  },
);

export const knowledgeEngineStateResponseSchema = strictObjectSchema(
  [
    'engineId',
    'label',
    'configured',
    'canManage',
    'endpoint',
    'targetId',
    'targetLabel',
    'engines',
    'persistence',
    'usage',
  ],
  {
    engineId: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    label: { type: 'string', enum: ['AnythingLLM', 'RAGFlow'] },
    configured: { type: 'boolean' },
    canManage: { type: 'boolean' },
    endpoint: knowledgeEndpointResponseSchema,
    targetId: { anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }] },
    targetLabel: { type: 'string', enum: ['Workspace Slug', 'Dataset ID'] },
    engines: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: knowledgeEngineCatalogEntryResponseSchema,
    },
    persistence: { type: 'string', const: 'local_private_file' },
    usage: { type: 'string', const: 'conversation_and_preview' },
  },
);

export const knowledgeRetrievalPreviewBodySchema = strictObjectSchema(['query'], {
  query: { type: 'string', minLength: 1, maxLength: 4_000 },
});

const knowledgeRetrievalChunkResponseSchema = strictObjectSchema(
  ['id', 'documentId', 'documentName', 'content', 'similarity'],
  {
    id: { type: 'string', minLength: 1, maxLength: 256 },
    documentId: { type: 'string', minLength: 1, maxLength: 64 },
    documentName: { type: 'string', minLength: 1, maxLength: 1_024 },
    content: { type: 'string', minLength: 1, maxLength: 24_000 },
    similarity: { type: 'number', minimum: 0, maximum: 1 },
  },
);

export const knowledgeRetrievalPreviewResponseSchema = strictObjectSchema(
  ['engine', 'targetId', 'total', 'chunks'],
  {
    engine: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    targetId: { type: 'string', minLength: 1, maxLength: 128 },
    total: { type: 'integer', minimum: 0 },
    chunks: {
      type: 'array',
      maxItems: 6,
      items: knowledgeRetrievalChunkResponseSchema,
    },
  },
);

export const knowledgeSourceVersionParamsSchema = strictObjectSchema(['versionId'], {
  versionId: {
    type: 'string',
    pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  },
});

export const knowledgeSourceDraftBodySchema = strictObjectSchema(
  [
    'sourceKey',
    'sourceType',
    'title',
    'versionLabel',
    'publisher',
    'source',
    'approvedForKnowledge',
  ],
  {
    sourceKey: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$',
    },
    sourceType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES] },
    title: { type: 'string', minLength: 1, maxLength: 512 },
    versionLabel: { type: 'string', minLength: 1, maxLength: 128 },
    publisher: { type: 'string', minLength: 1, maxLength: 256 },
    documentNumber: { type: 'string', minLength: 1, maxLength: 128 },
    publishedOn: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    effectiveOn: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    sourceUrl: { type: 'string', minLength: 1, maxLength: 2_048 },
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES] },
      dataBase64: {
        type: 'string',
        minLength: 1,
        maxLength: LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH,
      },
    }),
    approvedForKnowledge: { type: 'boolean', const: true },
  },
);

export const knowledgeSourceMetadataPreviewBodySchema = strictObjectSchema(
  ['source', 'approvedForKnowledge', 'semanticAnalysisConsent'],
  {
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES] },
      dataBase64: {
        type: 'string',
        minLength: 1,
        maxLength: LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH,
      },
    }),
    approvedForKnowledge: { type: 'boolean', const: true },
    semanticAnalysisConsent: { type: 'boolean' },
  },
);

const knowledgeSourceMetadataSuggestionsResponseSchema = strictObjectSchema(
  [
    'sourceKey',
    'sourceType',
    'title',
    'versionLabel',
    'publisher',
    'documentNumber',
    'publishedOn',
    'effectiveOn',
  ],
  {
    sourceKey: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    sourceType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES] },
    title: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    versionLabel: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    publisher: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    documentNumber: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    publishedOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    effectiveOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

export const knowledgeSourceMetadataPreviewResponseSchema = strictObjectSchema(
  ['extractionProvider', 'analysisVersion', 'recognizedLineCount', 'suggestions', 'model'],
  {
    extractionProvider: { type: 'string', enum: ['docling_local', 'local_text'] },
    analysisVersion: { type: 'string', const: 'local-alpha-knowledge-metadata-v1' },
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 160 },
    suggestions: knowledgeSourceMetadataSuggestionsResponseSchema,
    model: strictObjectSchema(['status', 'failureCode'], {
      status: {
        type: 'string',
        enum: ['applied', 'not_requested', 'not_configured', 'failed'],
      },
      failureCode: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    }),
  },
);

export const knowledgeSourcePublishBodySchema = strictObjectSchema(
  ['expectedRevision', 'approvedForPublication'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    approvedForPublication: { type: 'boolean', const: true },
  },
);

export const knowledgeSourceRevisionBodySchema = strictObjectSchema(['expectedRevision'], {
  expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

export const knowledgeSourceDraftDeleteBodySchema = strictObjectSchema(
  ['expectedRevision', 'confirmation'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmation: { type: 'string', const: '永久删除知识资料草稿' },
  },
);

export const knowledgeSourceWithdrawBodySchema = strictObjectSchema(
  ['expectedRevision', 'confirmation'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmation: { type: 'string', const: '撤回并清理知识资料' },
  },
);

export const knowledgeSourceCleanupRetryBodySchema = strictObjectSchema(
  ['expectedRevision', 'confirmation'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmation: { type: 'string', const: '重试并清理知识资料' },
  },
);

export const knowledgeSourceRebuildBodySchema = strictObjectSchema(
  ['expectedRevision', 'approvedForRebuild'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    approvedForRebuild: { type: 'boolean', const: true },
  },
);

const knowledgeSourceEngineResponseSchema = strictObjectSchema(
  ['provider', 'workspaceSlug', 'publishedAt'],
  {
    provider: { type: 'string', const: 'anythingllm' },
    workspaceSlug: { type: 'string', minLength: 1, maxLength: 63 },
    publishedAt: { type: 'string' },
  },
);

const knowledgeSourceResponseSchema = strictObjectSchema(
  [
    'versionId',
    'sourceKey',
    'sourceType',
    'title',
    'versionLabel',
    'publisher',
    'documentNumber',
    'publishedOn',
    'effectiveOn',
    'sourceUrl',
    'status',
    'contentSha256',
    'fileName',
    'mimeType',
    'sizeBytes',
    'createdAt',
    'engine',
    'recordRevision',
    'sourceAvailable',
    'syncState',
    'lastSyncAt',
  ],
  {
    versionId: { type: 'string' },
    sourceKey: { type: 'string' },
    sourceType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES] },
    title: { type: 'string' },
    versionLabel: { type: 'string' },
    publisher: { type: 'string' },
    documentNumber: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    publishedOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    effectiveOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    sourceUrl: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    status: { type: 'string', enum: ['draft', 'published', 'superseded', 'withdrawn'] },
    contentSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    fileName: { type: 'string' },
    mimeType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES] },
    sizeBytes: {
      type: 'integer',
      minimum: 1,
      maximum: MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES,
    },
    createdAt: { type: 'string' },
    engine: { anyOf: [knowledgeSourceEngineResponseSchema, { type: 'null' }] },
    recordRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    sourceAvailable: { type: 'boolean' },
    syncState: {
      anyOf: [
        {
          type: 'string',
          enum: [
            'publish_pending',
            'indexed',
            'remote_missing',
            'ambiguous',
            'unavailable',
            'cleanup_pending',
            'cleanup_failed',
            'cleanup_complete',
          ],
        },
        { type: 'null' },
      ],
    },
    lastSyncAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

export const knowledgeSourceCollectionResponseSchema = strictObjectSchema(
  ['canManage', 'engineConfigured', 'publishSupported', 'managedRetrievalEnforced', 'sources'],
  {
    canManage: { type: 'boolean' },
    engineConfigured: { type: 'boolean' },
    publishSupported: { type: 'boolean' },
    managedRetrievalEnforced: { type: 'boolean' },
    readOnly: { type: 'boolean' },
    draftOnly: { type: 'boolean' },
    firstPublishOnly: { type: 'boolean' },
    canCreateDraft: { type: 'boolean' },
    sources: {
      type: 'array',
      maxItems: 256,
      items: knowledgeSourceResponseSchema,
    },
  },
);
