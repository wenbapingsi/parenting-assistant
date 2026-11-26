import { DOCLING_RAW_DOCUMENT_MODEL } from '@parenting-assistant/providers';
import {
  LOCAL_ALPHA_DOCUMENT_PARSERS,
  LOCAL_ALPHA_GENERATION_PROVIDERS,
} from '../../local-provider-vault.js';
import { strictObjectSchema } from '../../http/schema.js';

const providerIdSchema = {
  type: 'string',
  enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS],
} as const;

export const providerIdParamsSchema = strictObjectSchema(['providerId'], {
  providerId: providerIdSchema,
});

export const providerConfigurationBodySchema = strictObjectSchema(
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

export const providerSelectionBodySchema = strictObjectSchema(['providerId'], {
  providerId: providerIdSchema,
});

export const documentParserIdSchema = {
  type: 'string',
  enum: [...LOCAL_ALPHA_DOCUMENT_PARSERS],
} as const;

export const documentParserSelectionBodySchema = strictObjectSchema(['parserId'], {
  parserId: documentParserIdSchema,
});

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

const documentParserAdminEntryResponseSchema = strictObjectSchema(
  [
    'id',
    'label',
    'selected',
    'available',
    'providerId',
    'model',
    'execution',
    'sourceLeavesDevice',
  ],
  {
    id: documentParserIdSchema,
    label: { type: 'string' },
    selected: { type: 'boolean' },
    available: { type: 'boolean' },
    providerId: {
      anyOf: [{ type: 'string', enum: ['docling', 'qwen'] }, { type: 'null' }],
    },
    model: {
      anyOf: [
        { type: 'string', enum: [DOCLING_RAW_DOCUMENT_MODEL, 'qwen3.5-ocr'] },
        { type: 'null' },
      ],
    },
    execution: { type: 'string', enum: ['local', 'cloud'] },
    sourceLeavesDevice: { type: 'boolean' },
  },
);

export const providerAdminStateResponseSchema = strictObjectSchema(
  [
    'selectedProvider',
    'selectedDocumentParser',
    'canManage',
    'persistence',
    'providers',
    'documentParsers',
  ],
  {
    selectedProvider: { anyOf: [providerIdSchema, { type: 'null' }] },
    selectedDocumentParser: documentParserIdSchema,
    canManage: { type: 'boolean' },
    persistence: { type: 'string', const: 'local_private_file' },
    providers: {
      type: 'array',
      minItems: LOCAL_ALPHA_GENERATION_PROVIDERS.length,
      maxItems: LOCAL_ALPHA_GENERATION_PROVIDERS.length,
      items: providerAdminEntryResponseSchema,
    },
    documentParsers: {
      type: 'array',
      minItems: LOCAL_ALPHA_DOCUMENT_PARSERS.length,
      maxItems: LOCAL_ALPHA_DOCUMENT_PARSERS.length,
      items: documentParserAdminEntryResponseSchema,
    },
  },
);

export const providerTestResponseSchema = strictObjectSchema(['status'], {
  status: { type: 'string', const: 'ok' },
});
