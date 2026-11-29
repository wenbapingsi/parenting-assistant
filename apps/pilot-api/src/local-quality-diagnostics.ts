import {
  LOCAL_PILOT_TURN_CHILD_RESOURCE_EVENT_LIMIT,
  LOCAL_PILOT_TURN_CHILD_RESOURCE_SOURCE_LIMIT,
  LOCAL_PILOT_TURN_GROWTH_JOURNAL_SOURCE_LIMIT,
  type LocalPilotConversation,
  type LocalPilotTurn,
} from '@parenting-assistant/db';

import type { LocalAlphaProviderPublicState } from './local-provider-admin.js';
import type { LocalRuntimeDependencyStatus } from './local-runtime-dependency-status.js';

const PUBLIC_PROVIDER_FAILURE_CODE_BY_INTERNAL = Object.freeze({
  authentication_failed: 'provider_authentication_failed',
  rate_limited: 'provider_rate_limited',
  timeout: 'provider_timeout',
  configuration_invalid: 'provider_configuration_invalid',
  upstream_rejected: 'provider_request_rejected',
  invalid_output: 'provider_response_invalid',
  presentation_limit_exceeded: 'provider_response_invalid',
  upstream_unavailable: 'provider_upstream_error',
  intent_mismatch: 'intent_mismatch',
  post_safety_rejected: 'post_safety_rejected',
} as const);
const PUBLIC_PROVIDER_IDS = Object.freeze(['openai', 'minimax', 'qwen', 'glm', 'kimi'] as const);
type PublicProviderId = (typeof PUBLIC_PROVIDER_IDS)[number];
const MAX_PERSISTED_VERSION = 2_147_483_647;

const SNAPSHOT_PRIVACY = Object.freeze({
  diagnosticProjectionStored: false as const,
  sourceRecord: 'none' as const,
  sensitiveContentIncluded: false as const,
  credentialsIncluded: false as const,
  providerRawResponseIncluded: false as const,
  remoteReceiptProven: false as const,
});

const RUN_PRIVACY = Object.freeze({
  diagnosticProjectionStored: false as const,
  sourceRecord: 'existing_encrypted_turn' as const,
  sensitiveContentIncluded: false as const,
  credentialsIncluded: false as const,
  providerRawResponseIncluded: false as const,
  remoteReceiptProven: false as const,
});

type JsonSchema = Readonly<Record<string, unknown>>;

function strictObjectSchema(
  required: readonly string[],
  properties: Readonly<Record<string, JsonSchema>>,
): JsonSchema {
  return Object.freeze({
    type: 'object',
    additionalProperties: false,
    required: [...required],
    properties,
  });
}

function strictSemanticObjectSchema(
  required: readonly string[],
  properties: Readonly<Record<string, JsonSchema>>,
  variants: readonly JsonSchema[],
): JsonSchema {
  return Object.freeze({
    oneOf: variants.map((variant) => {
      const overrides = variant['properties'];
      if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
        throw new TypeError('Semantic schema variant is invalid');
      }
      return strictObjectSchema(required, {
        ...properties,
        ...(overrides as Readonly<Record<string, JsonSchema>>),
      });
    }),
  });
}

function semanticVariant(properties: Readonly<Record<string, JsonSchema>>): JsonSchema {
  return Object.freeze({ properties });
}

const nullableNonNegativeIntegerSchema = Object.freeze({
  anyOf: [{ type: 'integer', minimum: 0, maximum: MAX_PERSISTED_VERSION }, { type: 'null' }],
});
const nullablePositiveIntegerSchema = Object.freeze({
  anyOf: [{ type: 'integer', minimum: 1, maximum: MAX_PERSISTED_VERSION }, { type: 'null' }],
});
const nullableBooleanSchema = Object.freeze({
  anyOf: [{ type: 'boolean' }, { type: 'null' }],
});
const nullableTextSchema = Object.freeze({
  anyOf: [{ type: 'string', minLength: 1, maxLength: 256 }, { type: 'null' }],
});
const nullableProviderIdSchema = Object.freeze({
  anyOf: [{ type: 'string', enum: [...PUBLIC_PROVIDER_IDS] }, { type: 'null' }],
});

function privacySchema(sourceRecord: 'none' | 'existing_encrypted_turn'): JsonSchema {
  return strictObjectSchema(
    [
      'diagnosticProjectionStored',
      'sourceRecord',
      'sensitiveContentIncluded',
      'credentialsIncluded',
      'providerRawResponseIncluded',
      'remoteReceiptProven',
    ],
    {
      diagnosticProjectionStored: { type: 'boolean', const: false },
      sourceRecord: { type: 'string', const: sourceRecord },
      sensitiveContentIncluded: { type: 'boolean', const: false },
      credentialsIncluded: { type: 'boolean', const: false },
      providerRawResponseIncluded: { type: 'boolean', const: false },
      remoteReceiptProven: { type: 'boolean', const: false },
    },
  );
}

const snapshotServiceSchema = strictSemanticObjectSchema(
  ['id', 'status', 'optional'],
  {
    id: { type: 'string', enum: ['alpha_web', 'anythingllm', 'docling'] },
    status: { type: 'string', enum: ['ready', 'unavailable'] },
    optional: { type: 'boolean' },
  },
  [
    semanticVariant({
      id: { type: 'string', const: 'alpha_web' },
      status: { type: 'string', const: 'ready' },
      optional: { type: 'boolean', const: false },
    }),
    semanticVariant({
      id: { type: 'string', enum: ['anythingllm', 'docling'] },
      status: { type: 'string', enum: ['ready', 'unavailable'] },
      optional: { type: 'boolean', const: true },
    }),
  ],
);

const snapshotGenerationSchema = strictSemanticObjectSchema(
  ['status', 'providerId', 'model', 'requestDataLeavesDevice'],
  {
    status: { type: 'string', enum: ['configured', 'not_configured'] },
    providerId: nullableProviderIdSchema,
    model: nullableTextSchema,
    requestDataLeavesDevice: { type: 'boolean' },
  },
  [
    semanticVariant({
      status: { type: 'string', const: 'configured' },
      providerId: { type: 'string', enum: [...PUBLIC_PROVIDER_IDS] },
      model: { type: 'string', minLength: 1, maxLength: 256 },
      requestDataLeavesDevice: { type: 'boolean', const: true },
    }),
    semanticVariant({
      status: { type: 'string', const: 'not_configured' },
      providerId: { type: 'null' },
      model: { type: 'null' },
      requestDataLeavesDevice: { type: 'boolean', const: false },
    }),
  ],
);

const snapshotDocumentParsingSchema = strictSemanticObjectSchema(
  [
    'availability',
    'runtimeReadiness',
    'parserId',
    'providerId',
    'model',
    'execution',
    'rawSourceLeavesDevice',
    'semanticAnalysisRequiresSeparateConsent',
  ],
  {
    availability: { type: 'string', enum: ['available', 'unavailable'] },
    runtimeReadiness: {
      type: 'string',
      enum: ['ready', 'unavailable', 'not_observed', 'not_applicable'],
    },
    parserId: { type: 'string', enum: ['local_pipeline', 'docling_local', 'qwen_ocr'] },
    providerId: {
      anyOf: [{ type: 'string', enum: ['docling', 'qwen'] }, { type: 'null' }],
    },
    model: nullableTextSchema,
    execution: { type: 'string', enum: ['local', 'cloud'] },
    rawSourceLeavesDevice: { type: 'boolean' },
    semanticAnalysisRequiresSeparateConsent: { type: 'boolean', const: true },
  },
  [
    semanticVariant({
      availability: { type: 'string', enum: ['available', 'unavailable'] },
      runtimeReadiness: { type: 'string', const: 'not_applicable' },
      parserId: { type: 'string', const: 'local_pipeline' },
      providerId: { type: 'null' },
      model: { type: 'null' },
      execution: { type: 'string', const: 'local' },
      rawSourceLeavesDevice: { type: 'boolean', const: false },
    }),
    semanticVariant({
      availability: { type: 'string', const: 'available' },
      runtimeReadiness: { type: 'string', const: 'not_observed' },
      parserId: { type: 'string', const: 'local_pipeline' },
      providerId: { type: 'null' },
      model: { type: 'null' },
      execution: { type: 'string', const: 'cloud' },
      rawSourceLeavesDevice: { type: 'boolean', const: true },
    }),
    semanticVariant({
      availability: { type: 'string', const: 'available' },
      runtimeReadiness: { type: 'string', enum: ['ready', 'unavailable'] },
      parserId: { type: 'string', const: 'docling_local' },
      providerId: { type: 'string', const: 'docling' },
      model: { type: 'string', minLength: 1, maxLength: 256 },
      execution: { type: 'string', const: 'local' },
      rawSourceLeavesDevice: { type: 'boolean', const: false },
    }),
    semanticVariant({
      availability: { type: 'string', enum: ['available', 'unavailable'] },
      runtimeReadiness: { type: 'string', const: 'not_observed' },
      parserId: { type: 'string', const: 'qwen_ocr' },
      providerId: { type: 'string', const: 'qwen' },
      model: { type: 'string', minLength: 1, maxLength: 256 },
      execution: { type: 'string', const: 'cloud' },
      rawSourceLeavesDevice: { type: 'boolean', const: true },
    }),
  ],
);

const snapshotKnowledgeSchema = strictObjectSchema(
  ['status', 'engineId', 'connectionScope', 'downstreamDisclosure'],
  {
    status: { type: 'string', enum: ['configured', 'not_configured'] },
    engineId: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    connectionScope: { type: 'string', const: 'fixed_loopback' },
    downstreamDisclosure: { type: 'string', const: 'not_observed' },
  },
);

const snapshotDataScopeSchema = strictObjectSchema(['mode', 'runLookup'], {
  mode: { type: 'string', const: 'metadata_only' },
  runLookup: { type: 'string', const: 'member_private_exact_request' },
});

export const localAlphaQualitySnapshotResponseSchema = strictObjectSchema(
  [
    'schemaVersion',
    'checkedAt',
    'services',
    'generation',
    'documentParsing',
    'knowledge',
    'dataScope',
    'privacy',
  ],
  {
    schemaVersion: { type: 'string', const: '1' },
    checkedAt: { type: 'string', minLength: 20, maxLength: 64 },
    services: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      uniqueItems: true,
      items: snapshotServiceSchema,
    },
    generation: snapshotGenerationSchema,
    documentParsing: snapshotDocumentParsingSchema,
    knowledge: snapshotKnowledgeSchema,
    dataScope: snapshotDataScopeSchema,
    privacy: privacySchema('none'),
  },
);

const publicProviderFailureCodeSchema = Object.freeze({
  type: 'string',
  enum: [...new Set(Object.values(PUBLIC_PROVIDER_FAILURE_CODE_BY_INTERNAL))],
});
const RUN_OUTCOME_REQUIRED = Object.freeze(['replySource', 'providerFailureCode'] as const);
const RUN_OUTCOME_PROPERTIES = Object.freeze({
  replySource: {
    type: 'string',
    enum: ['legacy_unknown', 'local_safety', 'local_policy', 'provider', 'provider_fallback'],
  },
  providerFailureCode: {
    anyOf: [publicProviderFailureCodeSchema, { type: 'null' }],
  },
});

function exactRunOutcomeSchema(properties: Readonly<Record<string, JsonSchema>>): JsonSchema {
  return strictObjectSchema(RUN_OUTCOME_REQUIRED, {
    ...RUN_OUTCOME_PROPERTIES,
    ...properties,
  });
}

const providerOutcomeSchema = exactRunOutcomeSchema({
  replySource: { type: 'string', const: 'provider' },
  providerFailureCode: { type: 'null' },
});
const providerFallbackOutcomeSchema = exactRunOutcomeSchema({
  replySource: { type: 'string', const: 'provider_fallback' },
  providerFailureCode: publicProviderFailureCodeSchema,
});
const localOutcomeSchema = exactRunOutcomeSchema({
  replySource: { type: 'string', enum: ['local_safety', 'local_policy'] },
  providerFailureCode: { type: 'null' },
});
const legacyOutcomeSchema = exactRunOutcomeSchema({
  replySource: { type: 'string', const: 'legacy_unknown' },
  providerFailureCode: { type: 'null' },
});
const runOutcomeSchema = Object.freeze({
  oneOf: [
    providerOutcomeSchema,
    providerFallbackOutcomeSchema,
    localOutcomeSchema,
    legacyOutcomeSchema,
  ],
});

const RUN_GENERATION_REQUIRED = Object.freeze([
  'providerPath',
  'providerId',
  'modelVersion',
  'model',
  'latencyMs',
  'inputUnits',
  'outputUnits',
  'externalProviderSelected',
] as const);
const RUN_GENERATION_PROPERTIES = Object.freeze({
  providerPath: { type: 'string', enum: ['completed', 'failed', 'skipped', 'unknown'] },
  providerId: nullableProviderIdSchema,
  modelVersion: nullableTextSchema,
  model: nullableTextSchema,
  latencyMs: nullableNonNegativeIntegerSchema,
  inputUnits: nullableNonNegativeIntegerSchema,
  outputUnits: nullableNonNegativeIntegerSchema,
  externalProviderSelected: nullableBooleanSchema,
});

function exactRunGenerationSchema(properties: Readonly<Record<string, JsonSchema>>): JsonSchema {
  return strictObjectSchema(RUN_GENERATION_REQUIRED, {
    ...RUN_GENERATION_PROPERTIES,
    ...properties,
  });
}

const completedGenerationSchema = exactRunGenerationSchema({
  providerPath: { type: 'string', const: 'completed' },
  providerId: { type: 'string', enum: [...PUBLIC_PROVIDER_IDS] },
  modelVersion: { type: 'string', minLength: 1, maxLength: 256 },
  model: { type: 'string', minLength: 1, maxLength: 256 },
  latencyMs: { type: 'integer', minimum: 0, maximum: MAX_PERSISTED_VERSION },
  externalProviderSelected: { type: 'boolean', const: true },
});
const failedGenerationSchema = exactRunGenerationSchema({
  providerPath: { type: 'string', const: 'failed' },
  providerId: { type: 'string', enum: [...PUBLIC_PROVIDER_IDS] },
  modelVersion: { type: 'null' },
  model: { type: 'string', minLength: 1, maxLength: 256 },
  latencyMs: { type: 'null' },
  inputUnits: { type: 'null' },
  outputUnits: { type: 'null' },
  externalProviderSelected: { type: 'boolean', const: true },
});
const skippedGenerationSchema = exactRunGenerationSchema({
  providerPath: { type: 'string', const: 'skipped' },
  providerId: { type: 'string', enum: [...PUBLIC_PROVIDER_IDS] },
  modelVersion: { type: 'null' },
  model: { type: 'string', minLength: 1, maxLength: 256 },
  latencyMs: { type: 'null' },
  inputUnits: { type: 'null' },
  outputUnits: { type: 'null' },
  externalProviderSelected: { type: 'boolean', const: false },
});
const unknownGenerationSchema = exactRunGenerationSchema({
  providerPath: { type: 'string', const: 'unknown' },
  providerId: { type: 'null' },
  modelVersion: { type: 'null' },
  model: { type: 'null' },
  latencyMs: { type: 'null' },
  inputUnits: { type: 'null' },
  outputUnits: { type: 'null' },
  externalProviderSelected: { type: 'null' },
});
const runGenerationSchema = Object.freeze({
  oneOf: [
    completedGenerationSchema,
    failedGenerationSchema,
    skippedGenerationSchema,
    unknownGenerationSchema,
  ],
});

const versionedContextSchema = strictSemanticObjectSchema(
  ['status', 'version', 'usedForGeneration'],
  {
    status: { type: 'string', enum: ['retrieved', 'not_recorded'] },
    version: nullablePositiveIntegerSchema,
    usedForGeneration: nullableBooleanSchema,
  },
  [
    semanticVariant({
      status: { type: 'string', const: 'retrieved' },
      version: { type: 'integer', minimum: 1, maximum: MAX_PERSISTED_VERSION },
      usedForGeneration: { type: 'boolean' },
    }),
    semanticVariant({
      status: { type: 'string', const: 'not_recorded' },
      version: { type: 'null' },
      usedForGeneration: { type: 'null' },
    }),
  ],
);

const growthJournalContextSchema = strictSemanticObjectSchema(
  ['status', 'sourceCount', 'usedForGeneration'],
  {
    status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable', 'not_recorded'] },
    sourceCount: nullableNonNegativeIntegerSchema,
    usedForGeneration: nullableBooleanSchema,
  },
  [
    semanticVariant({
      status: { type: 'string', const: 'retrieved' },
      sourceCount: {
        type: 'integer',
        minimum: 1,
        maximum: LOCAL_PILOT_TURN_GROWTH_JOURNAL_SOURCE_LIMIT,
      },
      usedForGeneration: { type: 'boolean' },
    }),
    semanticVariant({
      status: { type: 'string', enum: ['no_match', 'unavailable'] },
      sourceCount: { type: 'integer', const: 0 },
      usedForGeneration: { type: 'boolean', const: false },
    }),
    semanticVariant({
      status: { type: 'string', const: 'not_recorded' },
      sourceCount: { type: 'null' },
      usedForGeneration: { type: 'null' },
    }),
  ],
);

const childResourceIntentSchema = Object.freeze({
  type: 'string',
  enum: [
    'toy_progress',
    'book_reading',
    'book_comprehension',
    'mixed_progress',
    'toy_inventory',
    'book_inventory',
    'mixed_inventory',
  ],
});
const childResourceContextSchema = strictSemanticObjectSchema(
  ['intent', 'status', 'sourceCount', 'eventCount', 'usedForGeneration'],
  {
    intent: { anyOf: [childResourceIntentSchema, { type: 'null' }] },
    status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable', 'not_recorded'] },
    sourceCount: nullableNonNegativeIntegerSchema,
    eventCount: nullableNonNegativeIntegerSchema,
    usedForGeneration: nullableBooleanSchema,
  },
  [
    semanticVariant({
      intent: childResourceIntentSchema,
      status: { type: 'string', const: 'retrieved' },
      sourceCount: {
        type: 'integer',
        minimum: 1,
        maximum: LOCAL_PILOT_TURN_CHILD_RESOURCE_SOURCE_LIMIT,
      },
      eventCount: {
        type: 'integer',
        minimum: 0,
        maximum: LOCAL_PILOT_TURN_CHILD_RESOURCE_EVENT_LIMIT,
      },
      usedForGeneration: { type: 'boolean' },
    }),
    semanticVariant({
      intent: childResourceIntentSchema,
      status: { type: 'string', enum: ['no_match', 'unavailable'] },
      sourceCount: { type: 'integer', const: 0 },
      eventCount: { type: 'integer', const: 0 },
      usedForGeneration: { type: 'boolean', const: false },
    }),
    semanticVariant({
      intent: { type: 'null' },
      status: { type: 'string', const: 'not_recorded' },
      sourceCount: { type: 'null' },
      eventCount: { type: 'null' },
      usedForGeneration: { type: 'null' },
    }),
  ],
);

const knowledgeContextSchema = strictObjectSchema(['status', 'sourceCount', 'usedForGeneration'], {
  status: { type: 'string', const: 'not_recorded' },
  sourceCount: { type: 'null' },
  usedForGeneration: { type: 'null' },
});

export const runDataScopeSchema = strictObjectSchema(
  ['childProfile', 'asq3', 'healthExam', 'growthJournal', 'childResources', 'knowledge'],
  {
    childProfile: versionedContextSchema,
    asq3: versionedContextSchema,
    healthExam: versionedContextSchema,
    growthJournal: growthJournalContextSchema,
    childResources: childResourceContextSchema,
    knowledge: knowledgeContextSchema,
  },
);

const contextSelectionStageSchema = strictObjectSchema(['id', 'status'], {
  id: { type: 'string', const: 'context_selection' },
  status: { type: 'string', enum: ['completed', 'not_recorded'] },
});
const knowledgeRetrievalStageSchema = strictObjectSchema(['id', 'status'], {
  id: { type: 'string', const: 'knowledge_retrieval' },
  status: { type: 'string', const: 'not_recorded' },
});
const persistenceStageSchema = strictObjectSchema(['id', 'status'], {
  id: { type: 'string', const: 'persistence' },
  status: { type: 'string', const: 'completed' },
});

function generationStageSchema(
  status: 'completed' | 'failed' | 'skipped' | 'not_recorded',
): JsonSchema {
  return strictObjectSchema(['id', 'status'], {
    id: { type: 'string', const: 'generation' },
    status: { type: 'string', const: status },
  });
}

function runStagesSchema(
  generationStatus: 'completed' | 'failed' | 'skipped' | 'not_recorded',
): JsonSchema {
  // Draft-07 tuple items keep every v1 stage present, unique and in builder order;
  // Fastify's response serializer exercises this schema in the focused tests.
  return Object.freeze({
    type: 'array',
    minItems: 4,
    maxItems: 4,
    additionalItems: false,
    items: [
      contextSelectionStageSchema,
      knowledgeRetrievalStageSchema,
      generationStageSchema(generationStatus),
      persistenceStageSchema,
    ],
  });
}

const completedRunStagesSchema = runStagesSchema('completed');
const failedRunStagesSchema = runStagesSchema('failed');
const skippedRunStagesSchema = runStagesSchema('skipped');
const unknownRunStagesSchema = runStagesSchema('not_recorded');
const anyRunStagesSchema = Object.freeze({
  oneOf: [
    completedRunStagesSchema,
    failedRunStagesSchema,
    skippedRunStagesSchema,
    unknownRunStagesSchema,
  ],
});

export const localAlphaQualityRunResponseSchema = strictSemanticObjectSchema(
  [
    'schemaVersion',
    'kind',
    'requestId',
    'createdAt',
    'outcome',
    'generation',
    'dataScope',
    'stages',
    'privacy',
  ],
  {
    schemaVersion: { type: 'string', const: '1' },
    kind: { type: 'string', const: 'conversation' },
    requestId: {
      type: 'string',
      pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    },
    createdAt: { type: 'string', minLength: 20, maxLength: 64 },
    outcome: runOutcomeSchema,
    generation: runGenerationSchema,
    dataScope: runDataScopeSchema,
    stages: anyRunStagesSchema,
    privacy: privacySchema('existing_encrypted_turn'),
  },
  [
    semanticVariant({
      outcome: providerOutcomeSchema,
      generation: completedGenerationSchema,
      stages: completedRunStagesSchema,
    }),
    semanticVariant({
      outcome: providerFallbackOutcomeSchema,
      generation: failedGenerationSchema,
      stages: failedRunStagesSchema,
    }),
    semanticVariant({
      outcome: localOutcomeSchema,
      generation: skippedGenerationSchema,
      stages: skippedRunStagesSchema,
    }),
    semanticVariant({
      outcome: legacyOutcomeSchema,
      generation: unknownGenerationSchema,
      stages: unknownRunStagesSchema,
    }),
  ],
);

export type LocalAlphaQualitySnapshot = Readonly<{
  schemaVersion: '1';
  checkedAt: string;
  services: readonly Readonly<{
    id: 'alpha_web' | 'anythingllm' | 'docling';
    status: 'ready' | 'unavailable';
    optional: boolean;
  }>[];
  generation: Readonly<{
    status: 'configured' | 'not_configured';
    providerId: 'openai' | 'minimax' | 'qwen' | 'glm' | 'kimi' | null;
    model: string | null;
    requestDataLeavesDevice: boolean;
  }>;
  documentParsing: Readonly<{
    availability: 'available' | 'unavailable';
    runtimeReadiness: 'ready' | 'unavailable' | 'not_observed' | 'not_applicable';
    parserId: 'local_pipeline' | 'docling_local' | 'qwen_ocr';
    providerId: 'docling' | 'qwen' | null;
    model: string | null;
    execution: 'local' | 'cloud';
    rawSourceLeavesDevice: boolean;
    semanticAnalysisRequiresSeparateConsent: true;
  }>;
  knowledge: Readonly<{
    status: 'configured' | 'not_configured';
    engineId: 'anythingllm' | 'ragflow';
    connectionScope: 'fixed_loopback';
    downstreamDisclosure: 'not_observed';
  }>;
  dataScope: Readonly<{
    mode: 'metadata_only';
    runLookup: 'member_private_exact_request';
  }>;
  privacy: typeof SNAPSHOT_PRIVACY;
}>;

export function buildLocalAlphaQualitySnapshot(input: {
  runtime: LocalRuntimeDependencyStatus;
  providerState: LocalAlphaProviderPublicState;
  knowledge: Readonly<{ engineId: 'anythingllm' | 'ragflow'; configured: boolean }>;
}): LocalAlphaQualitySnapshot {
  assertRuntimeServiceTuples(input.runtime.services);
  const selectedProviderEntries = input.providerState.providers.filter(
    (provider) => provider.selected,
  );
  const selectedProvider =
    input.providerState.selectedProvider === null
      ? undefined
      : input.providerState.providers.find(
          (provider) => provider.id === input.providerState.selectedProvider,
        );
  const selectedParser = input.providerState.documentParsers.find(
    (parser) => parser.id === input.providerState.selectedDocumentParser,
  );
  const selectedParserEntries = input.providerState.documentParsers.filter(
    (parser) => parser.selected,
  );
  if (
    selectedParser === undefined ||
    selectedParserEntries.length !== 1 ||
    selectedParserEntries[0]?.id !== selectedParser.id ||
    (selectedProvider === undefined
      ? selectedProviderEntries.length !== 0 || input.providerState.selectedProvider !== null
      : selectedProviderEntries.length !== 1 ||
        selectedProviderEntries[0]?.id !== selectedProvider.id ||
        !selectedProvider.configured)
  ) {
    throw new TypeError('Selected quality diagnostic configuration is inconsistent');
  }
  assertDocumentParserTuple(selectedParser);
  const qwenProviders = input.providerState.providers.filter((provider) => provider.id === 'qwen');
  if (
    qwenProviders.length !== 1 ||
    (selectedParser.id === 'qwen_ocr' && selectedParser.available !== qwenProviders[0]!.configured)
  ) {
    throw new TypeError('Qwen parser availability is inconsistent');
  }
  const doclingRuntimeStates = input.runtime.services.filter((service) => service.id === 'docling');
  if (doclingRuntimeStates.length !== 1) {
    throw new TypeError('Docling runtime readiness is unavailable');
  }
  const documentAvailability = selectedParser.available
    ? ('available' as const)
    : ('unavailable' as const);
  const documentRuntimeReadiness =
    selectedParser.id === 'docling_local'
      ? doclingRuntimeStates[0]!.status
      : selectedParser.execution === 'cloud'
        ? ('not_observed' as const)
        : ('not_applicable' as const);

  return Object.freeze({
    schemaVersion: '1' as const,
    checkedAt: input.runtime.checkedAt,
    services: Object.freeze(
      input.runtime.services.map(({ id, status, optional }) =>
        Object.freeze({ id, status, optional }),
      ),
    ),
    generation: Object.freeze({
      status:
        selectedProvider === undefined ? ('not_configured' as const) : ('configured' as const),
      providerId: selectedProvider?.id ?? null,
      model: selectedProvider?.model ?? null,
      requestDataLeavesDevice: selectedProvider !== undefined,
    }),
    documentParsing: Object.freeze({
      availability: documentAvailability,
      runtimeReadiness: documentRuntimeReadiness,
      parserId: selectedParser.id,
      providerId: selectedParser.providerId,
      model: selectedParser.model,
      execution: selectedParser.execution,
      rawSourceLeavesDevice: selectedParser.sourceLeavesDevice,
      semanticAnalysisRequiresSeparateConsent: true as const,
    }),
    knowledge: Object.freeze({
      status: input.knowledge.configured ? ('configured' as const) : ('not_configured' as const),
      engineId: input.knowledge.engineId,
      connectionScope: 'fixed_loopback' as const,
      downstreamDisclosure: 'not_observed' as const,
    }),
    dataScope: Object.freeze({
      mode: 'metadata_only' as const,
      runLookup: 'member_private_exact_request' as const,
    }),
    privacy: SNAPSHOT_PRIVACY,
  });
}

export type LocalAlphaQualityRun = Readonly<{
  schemaVersion: '1';
  kind: 'conversation';
  requestId: string;
  createdAt: string;
  outcome: Readonly<{
    replySource: 'legacy_unknown' | Exclude<LocalPilotTurn['replySource'], 'legacy'>;
    providerFailureCode:
      | (typeof PUBLIC_PROVIDER_FAILURE_CODE_BY_INTERNAL)[keyof typeof PUBLIC_PROVIDER_FAILURE_CODE_BY_INTERNAL]
      | null;
  }>;
  generation: Readonly<{
    providerPath: 'completed' | 'failed' | 'skipped' | 'unknown';
    providerId: PublicProviderId | null;
    modelVersion: string | null;
    model: string | null;
    latencyMs: number | null;
    inputUnits: number | null;
    outputUnits: number | null;
    externalProviderSelected: boolean | null;
  }>;
  dataScope: Readonly<{
    childProfile: VersionedRunContext;
    asq3: VersionedRunContext;
    healthExam: VersionedRunContext;
    growthJournal: Readonly<{
      status: 'retrieved' | 'no_match' | 'unavailable' | 'not_recorded';
      sourceCount: number | null;
      usedForGeneration: boolean | null;
    }>;
    childResources: Readonly<{
      intent: NonNullable<LocalPilotTurn['childResourceContext']>['intent'] | null;
      status: 'retrieved' | 'no_match' | 'unavailable' | 'not_recorded';
      sourceCount: number | null;
      eventCount: number | null;
      usedForGeneration: boolean | null;
    }>;
    knowledge: Readonly<{
      status: 'not_recorded';
      sourceCount: null;
      usedForGeneration: null;
    }>;
  }>;
  stages: readonly Readonly<{
    id: 'context_selection' | 'knowledge_retrieval' | 'generation' | 'persistence';
    status: 'completed' | 'failed' | 'skipped' | 'not_recorded';
  }>[];
  privacy: typeof RUN_PRIVACY;
}>;

type VersionedRunContext = Readonly<{
  status: 'retrieved' | 'not_recorded';
  version: number | null;
  usedForGeneration: boolean | null;
}>;

export type LocalAlphaQualityRunBinding = Readonly<
  Pick<LocalPilotConversation, 'providerId' | 'model'>
>;

export function buildLocalAlphaQualityRun(
  turn: LocalPilotTurn,
  binding: LocalAlphaQualityRunBinding,
): LocalAlphaQualityRun {
  const metadata = turn.providerMetadata;
  const providerPath = providerPathForTurn(turn);
  const generationBinding = qualityGenerationBinding(turn, binding, providerPath);
  const expectedRetrievedContextUse = expectedContextUseForProviderPath(providerPath);
  if (
    turn.childProfileVersionUsed !== null &&
    (!Number.isSafeInteger(turn.childProfileVersionUsed) ||
      turn.childProfileVersionUsed < 1 ||
      turn.childProfileVersionUsed > MAX_PERSISTED_VERSION ||
      (providerPath !== 'completed' && providerPath !== 'failed'))
  ) {
    throw new TypeError('Quality diagnostic child profile provenance is inconsistent');
  }
  const contextRecorded =
    turn.childProfileVersionUsed !== null ||
    turn.asq3ReportContext !== null ||
    turn.healthExamContext !== null ||
    turn.growthJournalContext !== null ||
    (turn.childResourceContext !== undefined && turn.childResourceContext !== null);
  const childResources = turn.childResourceContext;
  const growthJournal = turn.growthJournalContext;

  return Object.freeze({
    schemaVersion: '1' as const,
    kind: 'conversation' as const,
    requestId: turn.requestId,
    createdAt: turn.createdAt,
    outcome: Object.freeze({
      replySource: turn.replySource === 'legacy' ? ('legacy_unknown' as const) : turn.replySource,
      providerFailureCode:
        turn.providerFailureCode === undefined
          ? null
          : PUBLIC_PROVIDER_FAILURE_CODE_BY_INTERNAL[turn.providerFailureCode],
    }),
    generation: Object.freeze({
      providerPath,
      providerId: generationBinding.providerId,
      modelVersion: metadata?.version ?? null,
      model: generationBinding.model,
      latencyMs: metadata?.latencyMs ?? null,
      inputUnits: metadata?.inputUnits ?? null,
      outputUnits: metadata?.outputUnits ?? null,
      externalProviderSelected: generationBinding.externalProviderSelected,
    }),
    dataScope: Object.freeze({
      childProfile:
        turn.childProfileVersionUsed === null
          ? emptyVersionedContext()
          : Object.freeze({
              status: 'retrieved' as const,
              version: turn.childProfileVersionUsed,
              usedForGeneration: expectedRetrievedContextUse ?? true,
            }),
      asq3: versionedContext(turn.asq3ReportContext, expectedRetrievedContextUse),
      healthExam: versionedContext(turn.healthExamContext, expectedRetrievedContextUse),
      growthJournal: growthJournalProjection(growthJournal, expectedRetrievedContextUse),
      childResources: childResourceProjection(
        childResources,
        expectedRetrievedContextUse,
        turn.replySource,
      ),
      // Knowledge trace was not persisted on the existing encrypted turn
      // envelope. Report that absence instead of deriving it from reply text.
      knowledge: Object.freeze({
        status: 'not_recorded' as const,
        sourceCount: null,
        usedForGeneration: null,
      }),
    }),
    stages: Object.freeze([
      Object.freeze({
        id: 'context_selection' as const,
        status: contextRecorded ? ('completed' as const) : ('not_recorded' as const),
      }),
      Object.freeze({
        id: 'knowledge_retrieval' as const,
        status: 'not_recorded' as const,
      }),
      Object.freeze({ id: 'generation' as const, status: stageStatusForGeneration(providerPath) }),
      Object.freeze({ id: 'persistence' as const, status: 'completed' as const }),
    ]),
    privacy: RUN_PRIVACY,
  });
}

function emptyVersionedContext(): VersionedRunContext {
  return Object.freeze({
    status: 'not_recorded' as const,
    version: null,
    usedForGeneration: null,
  });
}

function versionedContext(
  context: Readonly<{ version: number; usedForGeneration: boolean }> | null,
  expectedRetrievedContextUse: boolean | undefined,
): VersionedRunContext {
  if (
    context !== null &&
    (!Number.isSafeInteger(context.version) ||
      context.version < 1 ||
      context.version > MAX_PERSISTED_VERSION ||
      typeof context.usedForGeneration !== 'boolean')
  ) {
    throw new TypeError('Quality diagnostic context is inconsistent');
  }
  if (
    context !== null &&
    expectedRetrievedContextUse !== undefined &&
    context.usedForGeneration !== expectedRetrievedContextUse
  ) {
    throw new TypeError('Quality diagnostic context usage is inconsistent');
  }
  return context === null
    ? emptyVersionedContext()
    : Object.freeze({
        status: 'retrieved' as const,
        version: context.version,
        usedForGeneration: context.usedForGeneration,
      });
}

function growthJournalProjection(
  context: LocalPilotTurn['growthJournalContext'],
  expectedRetrievedContextUse: boolean | undefined,
): LocalAlphaQualityRun['dataScope']['growthJournal'] {
  if (context === null) {
    return Object.freeze({
      status: 'not_recorded' as const,
      sourceCount: null,
      usedForGeneration: null,
    });
  }
  if (
    (context.status === 'retrieved' &&
      (context.sources.length === 0 ||
        context.sources.length > LOCAL_PILOT_TURN_GROWTH_JOURNAL_SOURCE_LIMIT)) ||
    (context.status !== 'retrieved' && (context.sources.length !== 0 || context.usedForGeneration))
  ) {
    throw new TypeError('Growth journal diagnostic tuple is inconsistent');
  }
  if (
    expectedRetrievedContextUse !== undefined &&
    context.usedForGeneration !== expectedRetrievedContextUse
  ) {
    throw new TypeError('Quality diagnostic context usage is inconsistent');
  }
  return Object.freeze({
    status: context.status,
    sourceCount: context.sources.length,
    usedForGeneration: context.usedForGeneration,
  });
}

function childResourceProjection(
  context: LocalPilotTurn['childResourceContext'],
  expectedRetrievedContextUse: boolean | undefined,
  replySource: LocalPilotTurn['replySource'],
): LocalAlphaQualityRun['dataScope']['childResources'] {
  if (context === undefined || context === null) {
    return Object.freeze({
      intent: null,
      status: 'not_recorded' as const,
      sourceCount: null,
      eventCount: null,
      usedForGeneration: null,
    });
  }
  const eventCount = context.sources.reduce((total, source) => total + source.events.length, 0);
  if (
    (context.status === 'retrieved' &&
      (context.sources.length === 0 ||
        context.sources.length > LOCAL_PILOT_TURN_CHILD_RESOURCE_SOURCE_LIMIT ||
        eventCount > LOCAL_PILOT_TURN_CHILD_RESOURCE_EVENT_LIMIT)) ||
    (context.status !== 'retrieved' &&
      (context.sources.length !== 0 || eventCount !== 0 || context.usedForGeneration))
  ) {
    throw new TypeError('Child resource diagnostic tuple is inconsistent');
  }
  const inventoryIntent = ['toy_inventory', 'book_inventory', 'mixed_inventory'].includes(
    context.intent,
  );
  if (
    (inventoryIntent && (replySource !== 'local_policy' || context.usedForGeneration)) ||
    (!inventoryIntent &&
      expectedRetrievedContextUse !== undefined &&
      context.usedForGeneration !== expectedRetrievedContextUse)
  ) {
    throw new TypeError('Quality diagnostic context usage is inconsistent');
  }
  return Object.freeze({
    intent: context.intent,
    status: context.status,
    sourceCount: context.sources.length,
    eventCount,
    usedForGeneration: context.usedForGeneration,
  });
}

function providerPathForTurn(
  turn: LocalPilotTurn,
): LocalAlphaQualityRun['generation']['providerPath'] {
  switch (turn.replySource) {
    case 'provider':
      return 'completed';
    case 'provider_fallback':
      return 'failed';
    case 'local_policy':
    case 'local_safety':
      return 'skipped';
    case 'legacy':
      return 'unknown';
  }
}

function expectedContextUseForProviderPath(
  providerPath: LocalAlphaQualityRun['generation']['providerPath'],
): boolean | undefined {
  if (providerPath === 'completed' || providerPath === 'failed') return true;
  return false;
}

function assertDocumentParserTuple(
  parser: LocalAlphaProviderPublicState['documentParsers'][number],
): void {
  const consistent =
    parser.id === 'local_pipeline'
      ? parser.providerId === null &&
        parser.model === null &&
        ((parser.execution === 'local' && !parser.sourceLeavesDevice) ||
          (parser.execution === 'cloud' && parser.available && parser.sourceLeavesDevice))
      : parser.id === 'docling_local'
        ? parser.available &&
          parser.providerId === 'docling' &&
          typeof parser.model === 'string' &&
          parser.model.length > 0 &&
          parser.execution === 'local' &&
          !parser.sourceLeavesDevice
        : parser.providerId === 'qwen' &&
          typeof parser.model === 'string' &&
          parser.model.length > 0 &&
          parser.execution === 'cloud' &&
          parser.sourceLeavesDevice;
  if (!consistent) {
    throw new TypeError('Document parser diagnostic tuple is inconsistent');
  }
}

function assertRuntimeServiceTuples(services: LocalRuntimeDependencyStatus['services']): void {
  const exactService = (
    id: 'alpha_web' | 'anythingllm' | 'docling',
  ): LocalRuntimeDependencyStatus['services'][number] | undefined => {
    const matches = services.filter((service) => service.id === id);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const alphaWeb = exactService('alpha_web');
  const anythingllm = exactService('anythingllm');
  const docling = exactService('docling');
  if (
    services.length !== 3 ||
    alphaWeb?.status !== 'ready' ||
    alphaWeb.optional ||
    anythingllm === undefined ||
    !anythingllm.optional ||
    docling === undefined ||
    !docling.optional
  ) {
    throw new TypeError('Runtime service diagnostic tuple is inconsistent');
  }
}

function qualityGenerationBinding(
  turn: LocalPilotTurn,
  binding: LocalAlphaQualityRunBinding,
  providerPath: LocalAlphaQualityRun['generation']['providerPath'],
): Readonly<{
  providerId: PublicProviderId | null;
  model: string | null;
  externalProviderSelected: boolean | null;
}> {
  const metadata = turn.providerMetadata;
  const failureCode = turn.providerFailureCode;
  if (providerPath === 'unknown') {
    if (binding.providerId !== 'legacy' || metadata !== undefined || failureCode !== undefined) {
      throw new TypeError('Legacy quality diagnostic provenance is inconsistent');
    }
    return Object.freeze({
      providerId: null,
      model: null,
      externalProviderSelected: null,
    });
  }

  const providerId = publicProviderId(binding.providerId);
  if (
    providerId === null ||
    typeof binding.model !== 'string' ||
    binding.model.length < 1 ||
    binding.model.length > 256 ||
    (metadata !== undefined &&
      (publicProviderId(metadata.provider) !== providerId || metadata.model !== binding.model)) ||
    (providerPath === 'completed'
      ? metadata === undefined || failureCode !== undefined
      : providerPath === 'failed'
        ? metadata !== undefined || failureCode === undefined
        : metadata !== undefined || failureCode !== undefined)
  ) {
    throw new TypeError('Provider quality diagnostic provenance is inconsistent');
  }
  return Object.freeze({
    providerId,
    model: binding.model,
    externalProviderSelected: providerPath === 'skipped' ? (false as const) : (true as const),
  });
}

function publicProviderId(value: string | undefined): PublicProviderId | null {
  return PUBLIC_PROVIDER_IDS.find((candidate) => candidate === value) ?? null;
}

function stageStatusForGeneration(
  status: LocalAlphaQualityRun['generation']['providerPath'],
): 'completed' | 'failed' | 'skipped' | 'not_recorded' {
  return status === 'unknown' ? 'not_recorded' : status;
}
