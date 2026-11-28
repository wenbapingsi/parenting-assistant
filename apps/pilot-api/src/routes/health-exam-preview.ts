import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ProviderOperationError,
  type OcrProvider,
  type RawDocumentProvider,
} from '@parenting-assistant/providers';
import {
  LOCAL_HEALTH_EXAM_FIELD_PATHS,
  analyzeLocalHealthExamOcr,
  analyzeLocalHealthExamRawDocument,
  type LocalHealthExamCandidate,
  type LocalHealthExamUnderstandingResult,
} from '../local-health-exam-understanding.js';
import type { LocalAlphaProviderAdmin } from '../local-provider-admin.js';
import { LOCAL_ALPHA_GENERATION_PROVIDERS } from '../local-provider-vault.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { exactPlainDataRecord } from '../http/request.js';
import { requireCsrf, requireSession } from '../http/session.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import {
  LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
  LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
  exactAsq3RequestRecord,
  mapAsq3OcrError,
  mapDocumentParserFailure,
  LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
  LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
  asq3SourceMimeTypeSchema,
  isAsq3SourceMimeType,
  isValidAsq3SourceFileName,
} from './document-input.js';
import { requireFamilyMemberAction } from './member-access.js';

import {
  LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES,
  asq3OcrProviderResponseSchema,
  publicLocalAsq3OcrProvider,
  publicLocalRawDocumentProvider,
  rawDocumentParserFailureCode,
} from './document-providers.js';

export function registerLocalAlphaHealthExamPreviewRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  app.get(
    '/pilot/v1/health-exams/processing/status',
    {
      schema: {
        response: { 200: healthExamProcessingStatusResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireFamilyMemberAction(
          composition,
          session,
          'document:intake_preview',
          operation.signal,
        );
        const providerState = providerAdmin?.publicState(false);
        return Object.freeze({
          schemaId: 'child-health-exam/v1' as const,
          registryVersion: 'local-business-schema-registry-v1' as const,
          parsers: Object.freeze([
            Object.freeze({
              id: 'local_pipeline' as const,
              label: '基础本地 OCR',
              available: localOcrProvider !== undefined,
            }),
            Object.freeze({
              id: 'docling_local' as const,
              label: '本地 Docling',
              available: rawDocumentProvider !== undefined,
            }),
          ]),
          semanticAnalysis: Object.freeze({
            available:
              providerAdmin === undefined ? false : await providerAdmin.readyForGeneration(),
            selectedProvider: providerState?.selectedProvider ?? null,
            recognizedTextLeavesDevice: (providerState?.selectedProvider ?? null) !== null,
          }),
          supportedMimeTypes: LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES,
          maxInputBytes: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
          persistenceAvailable: true as const,
        });
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/health-exams/preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: healthExamPreviewBodySchema,
        response: { 200: healthExamPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source: ReturnType<typeof requiredHealthExamPreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'document:intake_preview',
          operation.signal,
        );
        const preview = requiredHealthExamPreview(request);
        source = preview.source;

        if (preview.parser === 'docling_local' && rawDocumentProvider !== undefined) {
          try {
            return await executeRawDocumentHealthExamPreview({
              provider: rawDocumentProvider,
              source,
              ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
              semanticAnalysisConsent: preview.semanticAnalysisConsent,
              correlationSuffix: request.id,
              signal: operation.signal,
            });
          } catch (error) {
            if (
              operation.signal.aborted ||
              (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
            ) {
              throw mapAsq3OcrError(error, source.mimeType, 'local');
            }
            if (localOcrProvider === undefined) {
              throw mapDocumentParserFailure(
                rawDocumentParserFailureCode(error),
                source.mimeType,
                'local',
              );
            }
            try {
              return await executeLocalHealthExamPreview({
                provider: localOcrProvider,
                source,
                selectedParser: 'docling_local',
                fallbackReason: rawDocumentParserFailureCode(error),
                ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
                semanticAnalysisConsent: preview.semanticAnalysisConsent,
                correlationSuffix: request.id,
                signal: operation.signal,
              });
            } catch (fallbackError) {
              throw mapAsq3OcrError(fallbackError, source.mimeType, 'local');
            }
          }
        }

        if (localOcrProvider === undefined) {
          throw new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
        }
        try {
          return await executeLocalHealthExamPreview({
            provider: localOcrProvider,
            source,
            selectedParser: preview.parser,
            fallbackReason:
              preview.parser === 'docling_local' ? 'PROVIDER_CONFIGURATION_INVALID' : null,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        } catch (error) {
          throw mapAsq3OcrError(error, source.mimeType, 'local');
        }
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );
}

type LocalHealthExamPreviewSource = ReturnType<typeof requiredHealthExamPreview>['source'];

async function executeRawDocumentHealthExamPreview(
  input: Readonly<{
    provider: RawDocumentProvider;
    source: LocalHealthExamPreviewSource;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const providerBytes = Uint8Array.from(input.source.bytes);
  let result: Awaited<ReturnType<RawDocumentProvider['parse']>>;
  try {
    result = await input.provider.parse({
      source:
        input.source.mimeType === 'application/pdf'
          ? Object.freeze({
              kind: 'inline_pdf' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            })
          : Object.freeze({
              kind: 'inline_image' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            }),
      classification: 'family_sensitive',
      correlationId: `health-docling-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const understanding = await analyzeLocalHealthExamRawDocument({
    result,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `health-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicHealthExamPreview(
    understanding,
    publicLocalRawDocumentProvider(input.provider).provider,
    'docling_local',
    'docling_local',
    null,
  );
}

async function executeLocalHealthExamPreview(
  input: Readonly<{
    provider: OcrProvider;
    source: LocalHealthExamPreviewSource;
    selectedParser: 'local_pipeline' | 'docling_local';
    fallbackReason: string | null;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  if (!input.provider.capabilities.supportedMimeTypes.includes(input.source.mimeType)) {
    throw new PilotApiError(
      400,
      'ocr_unsupported_media',
      'Selected OCR provider does not support this source type',
    );
  }
  if (input.source.bytes.byteLength > input.provider.capabilities.maxInputBytes) {
    throw new PilotApiError(400, 'ocr_source_too_large', 'OCR source exceeds the size limit');
  }
  const result = await input.provider.recognize({
    image: input.source.bytes,
    mimeType: input.source.mimeType,
    classification: 'family_sensitive',
    correlationId: `health-ocr-${input.correlationSuffix}`.slice(0, 128),
    timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
    signal: input.signal,
  });
  const understanding = await analyzeLocalHealthExamOcr({
    ocrResult: result,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `health-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicHealthExamPreview(
    understanding,
    publicLocalAsq3OcrProvider(input.provider).provider,
    input.selectedParser,
    'local_pipeline',
    input.fallbackReason,
  );
}

function publicHealthExamPreview(
  understanding: LocalHealthExamUnderstandingResult,
  provider: Readonly<Record<string, unknown>>,
  selectedParser: 'local_pipeline' | 'docling_local',
  appliedParser: 'local_pipeline' | 'docling_local',
  failureCode: string | null,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    provider,
    documentParsing: Object.freeze({
      selectedParser,
      appliedParser,
      status: selectedParser === appliedParser ? ('applied' as const) : ('fallback' as const),
      failureCode,
    }),
    analysisVersion: understanding.analysisVersion,
    registryVersion: understanding.registryVersion,
    schemaId: understanding.schemaId,
    routing: understanding.routing,
    model: understanding.model,
    recognizedLineCount: understanding.recognizedLineCount,
    candidateCount: understanding.candidateCount,
    suggestions: publicHealthExamSuggestions(understanding.suggestions),
    uncertainFields: understanding.uncertainFields,
    missingFields: understanding.missingFields,
  });
}

function publicHealthExamSuggestions(
  suggestions: LocalHealthExamUnderstandingResult['suggestions'],
): Readonly<Record<string, unknown>> {
  const candidate = <T extends string | number>(
    value: LocalHealthExamCandidate<T>,
  ): Readonly<Record<string, unknown>> =>
    Object.freeze({
      status: value.status,
      ...(value.value === undefined ? {} : { value: value.value }),
      confidence: value.confidence,
      pages: value.pages,
      source: value.source,
    });
  return Object.freeze({
    examDate: candidate(suggestions.examDate),
    ageMonths: candidate(suggestions.ageMonths),
    measurements: Object.freeze({
      heightCm: candidate(suggestions.measurements.heightCm),
      weightKg: candidate(suggestions.measurements.weightKg),
      headCircumferenceCm: candidate(suggestions.measurements.headCircumferenceCm),
      teethCount: candidate(suggestions.measurements.teethCount),
    }),
    assessment: candidate(suggestions.assessment),
    followUpDate: candidate(suggestions.followUpDate),
  });
}

function requiredHealthExamPreview(request: FastifyRequest): Readonly<{
  parser: 'local_pipeline' | 'docling_local';
  source: Readonly<{
    mimeType: (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number];
    bytes: Uint8Array;
  }>;
  semanticAnalysisConsent: boolean;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, ['parser', 'source', 'semanticAnalysisConsent']);
    if (!Object.hasOwn(body, 'parser') || !Object.hasOwn(body, 'source')) {
      throw new TypeError('Health-exam preview fields are incomplete');
    }
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const parser = body['parser'];
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  const semanticAnalysisConsent = body['semanticAnalysisConsent'];
  if (
    (parser !== 'local_pipeline' && parser !== 'docling_local') ||
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH ||
    (semanticAnalysisConsent !== undefined && typeof semanticAnalysisConsent !== 'boolean')
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(dataBase64, 'base64');
  try {
    if (
      decoded.byteLength < 1 ||
      decoded.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
      decoded.toString('base64') !== dataBase64
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
    return Object.freeze({
      parser,
      source: Object.freeze({ mimeType, bytes: new Uint8Array(decoded) }),
      semanticAnalysisConsent: semanticAnalysisConsent === true,
    });
  } finally {
    decoded.fill(0);
  }
}

const healthExamParserIdSchema = {
  type: 'string',
  enum: ['local_pipeline', 'docling_local'],
} as const;

const healthExamProcessingStatusResponseSchema = strictObjectSchema(
  [
    'schemaId',
    'registryVersion',
    'parsers',
    'semanticAnalysis',
    'supportedMimeTypes',
    'maxInputBytes',
    'persistenceAvailable',
  ],
  {
    schemaId: { type: 'string', const: 'child-health-exam/v1' },
    registryVersion: { type: 'string', const: 'local-business-schema-registry-v1' },
    parsers: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: strictObjectSchema(['id', 'label', 'available'], {
        id: healthExamParserIdSchema,
        label: { type: 'string' },
        available: { type: 'boolean' },
      }),
    },
    semanticAnalysis: strictObjectSchema(
      ['available', 'selectedProvider', 'recognizedTextLeavesDevice'],
      {
        available: { type: 'boolean' },
        selectedProvider: {
          anyOf: [
            { type: 'string', enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS] },
            { type: 'null' },
          ],
        },
        recognizedTextLeavesDevice: { type: 'boolean' },
      },
    ),
    supportedMimeTypes: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      uniqueItems: true,
      items: asq3SourceMimeTypeSchema,
    },
    maxInputBytes: { type: 'integer', const: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
    persistenceAvailable: { type: 'boolean', const: true },
  },
);

const healthExamPreviewBodySchema = strictObjectSchema(['parser', 'source'], {
  parser: healthExamParserIdSchema,
  source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
    fileName: { type: 'string', minLength: 1, maxLength: 255 },
    mimeType: asq3SourceMimeTypeSchema,
    dataBase64: {
      type: 'string',
      minLength: 4,
      maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
    },
  }),
  semanticAnalysisConsent: { type: 'boolean' },
});

function healthExamCandidateResponseSchema(valueSchema: Readonly<Record<string, unknown>>) {
  return strictObjectSchema(['status', 'confidence', 'pages', 'source'], {
    status: { type: 'string', enum: ['suggested', 'uncertain', 'missing'] },
    value: valueSchema,
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    pages: {
      type: 'array',
      maxItems: 3,
      uniqueItems: true,
      items: { type: 'integer', minimum: 1, maximum: 1_000 },
    },
    source: {
      type: 'string',
      enum: ['deterministic', 'semantic', 'agreement', 'conflict', 'none'],
    },
  });
}

const healthExamDateCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
});

const healthExamDecimalCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'number',
});

const healthExamIntegerCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'integer',
});

const healthExamTextCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'string',
  minLength: 1,
  maxLength: 500,
});

const healthExamSuggestionsResponseSchema = strictObjectSchema(
  ['examDate', 'ageMonths', 'measurements', 'assessment', 'followUpDate'],
  {
    examDate: healthExamDateCandidateResponseSchema,
    ageMonths: healthExamIntegerCandidateResponseSchema,
    measurements: strictObjectSchema(
      ['heightCm', 'weightKg', 'headCircumferenceCm', 'teethCount'],
      {
        heightCm: healthExamDecimalCandidateResponseSchema,
        weightKg: healthExamDecimalCandidateResponseSchema,
        headCircumferenceCm: healthExamDecimalCandidateResponseSchema,
        teethCount: healthExamIntegerCandidateResponseSchema,
      },
    ),
    assessment: healthExamTextCandidateResponseSchema,
    followUpDate: healthExamDateCandidateResponseSchema,
  },
);

const healthExamPreviewResponseSchema = strictObjectSchema(
  [
    'provider',
    'documentParsing',
    'analysisVersion',
    'registryVersion',
    'schemaId',
    'routing',
    'model',
    'recognizedLineCount',
    'candidateCount',
    'suggestions',
    'uncertainFields',
    'missingFields',
  ],
  {
    provider: asq3OcrProviderResponseSchema,
    documentParsing: strictObjectSchema(
      ['selectedParser', 'appliedParser', 'status', 'failureCode'],
      {
        selectedParser: healthExamParserIdSchema,
        appliedParser: healthExamParserIdSchema,
        status: { type: 'string', enum: ['applied', 'fallback'] },
        failureCode: {
          anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
        },
      },
    ),
    analysisVersion: { type: 'string', const: 'local-health-exam-understanding-v1' },
    registryVersion: { type: 'string', const: 'local-business-schema-registry-v1' },
    schemaId: { type: 'string', const: 'child-health-exam/v1' },
    routing: strictObjectSchema(
      ['documentType', 'confidence', 'storageTarget', 'targetAvailable'],
      {
        documentType: { type: 'string', enum: ['child_health_exam', 'unknown'] },
        confidence: { type: 'number', minimum: 0, maximum: 100 },
        storageTarget: {
          anyOf: [{ type: 'string', const: 'child_health_exam_draft' }, { type: 'null' }],
        },
        targetAvailable: { type: 'boolean' },
      },
    ),
    model: strictObjectSchema(['status', 'provider', 'model', 'failureCode'], {
      status: {
        type: 'string',
        enum: ['applied', 'not_configured', 'not_consented', 'failed'],
      },
      provider: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      model: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      failureCode: {
        anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
      },
    }),
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 1_000 },
    candidateCount: { type: 'integer', minimum: 0, maximum: 8 },
    suggestions: healthExamSuggestionsResponseSchema,
    uncertainFields: {
      type: 'array',
      maxItems: 8,
      uniqueItems: true,
      items: { type: 'string', enum: [...LOCAL_HEALTH_EXAM_FIELD_PATHS] },
    },
    missingFields: {
      type: 'array',
      maxItems: 8,
      uniqueItems: true,
      items: { type: 'string', enum: [...LOCAL_HEALTH_EXAM_FIELD_PATHS] },
    },
  },
);
