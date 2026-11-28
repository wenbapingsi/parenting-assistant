import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
  type LocalPilotAsq3Domain,
} from '@parenting-assistant/db';
import {
  MAX_QWEN_DOCUMENT_INLINE_BYTES,
  MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES,
  DOCLING_RAW_DOCUMENT_MODEL,
  ProviderOperationError,
  QWEN_DOCUMENT_OCR_PROVIDER_ID,
  type OcrProvider,
  type RawDocumentProvider,
} from '@parenting-assistant/providers';
import { LOCAL_ASQ3_OCR_MAPPER_VERSION, mapLocalAsq3OcrResult } from '../local-asq3-ocr.js';
import { parseLocalAsq3Document } from '../local-asq3-document-parser.js';
import { analyzeLocalRawDocumentAsq3 } from '../local-raw-document-analysis.js';
import {
  LOCAL_DOCUMENT_ASQ3_FIELD_PATHS,
  LOCAL_DOCUMENT_UNDERSTANDING_VERSION,
  analyzeLocalDocumentOcr,
  type LocalDocumentAsq3FieldPath,
  type LocalDocumentUnderstandingResult,
} from '../local-document-understanding.js';
import type {
  LocalAlphaProviderAdmin,
  LocalAlphaProviderPublicState,
} from '../local-provider-admin.js';
import {
  LOCAL_ALPHA_GENERATION_PROVIDERS,
  type LocalAlphaDocumentParser,
} from '../local-provider-vault.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { exactPlainDataRecord } from '../http/request.js';
import { requireCsrf, requireSession } from '../http/session.js';
import { documentParserIdSchema } from './admin/provider-schemas.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import {
  LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
  LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
  exactAsq3RequestRecord,
  mapAsq3OcrError,
  mapDocumentParserFailure,
  type DocumentParserFailureCode,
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
  documentParserFailureCode,
  publicLocalAsq3OcrProvider,
  publicLocalRawDocumentProvider,
  rawDocumentParserFailureCode,
} from './document-providers.js';

export function registerLocalAlphaAsq3OcrRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  ocrProvider: OcrProvider | undefined,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  const publicProvider = ocrProvider && publicLocalAsq3OcrProvider(ocrProvider);
  const publicLocalFallbackProvider =
    localOcrFallbackProvider === undefined
      ? undefined
      : publicLocalAsq3OcrProvider(localOcrFallbackProvider);

  app.get(
    '/pilot/v1/asq3-reports/ocr/status',
    {
      schema: {
        response: { 200: asq3OcrStatusResponseSchema, ...errorResponseSchemas },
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
        const selectedDocumentParser = providerState?.selectedDocumentParser ?? 'local_pipeline';
        const visibleOcrProvider =
          selectedDocumentParser !== 'local_pipeline'
            ? publicLocalFallbackProvider
            : publicProvider;
        const semanticAvailable =
          providerAdmin === undefined ? false : await providerAdmin.readyForGeneration();
        const selectedProvider = providerState?.selectedProvider ?? null;
        return Object.freeze({
          provider: visibleOcrProvider?.provider ?? null,
          capabilities: visibleOcrProvider?.capabilities ?? null,
          semanticAnalysis: Object.freeze({
            available: semanticAvailable,
            selectedProvider,
            execution: selectedProvider === null ? null : ('cloud' as const),
            recognizedTextLeavesDevice: selectedProvider !== null,
          }),
          documentParsing: publicDocumentParsingStatus(
            providerState,
            visibleOcrProvider,
            rawDocumentProvider,
          ),
        });
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/ocr-preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: asq3OcrPreviewBodySchema,
        response: { 200: asq3OcrPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source: ReturnType<typeof requiredAsq3OcrPreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'document:intake_preview',
          operation.signal,
        );
        const preview = requiredAsq3OcrPreview(request);
        source = preview.source;
        const selectedParser =
          providerAdmin?.publicState(false).selectedDocumentParser ?? 'local_pipeline';

        if (selectedParser === 'docling_local') {
          let fallbackReason: DocumentParserFailureCode | null = null;
          if (rawDocumentProvider === undefined) {
            fallbackReason = 'PROVIDER_CONFIGURATION_INVALID';
          } else if (
            !rawDocumentProvider.capabilities.supportedMimeTypes.includes(source.mimeType)
          ) {
            fallbackReason = 'PROVIDER_CAPABILITY_UNAVAILABLE';
          } else if (source.bytes.byteLength > rawDocumentProvider.capabilities.maxInputBytes) {
            fallbackReason = 'PROVIDER_PAYLOAD_TOO_LARGE';
          } else {
            try {
              return await executeRawDocumentAsq3Preview({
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
              fallbackReason = rawDocumentParserFailureCode(error);
            }
          }

          if (localOcrFallbackProvider === undefined || publicLocalFallbackProvider === undefined) {
            throw mapDocumentParserFailure(
              fallbackReason ?? 'PROVIDER_FAILURE_UNKNOWN',
              source.mimeType,
              'local',
            );
          }
          try {
            return await executeLocalAsq3Preview({
              provider: localOcrFallbackProvider,
              publicProvider: publicLocalFallbackProvider,
              source,
              selectedParser: 'docling_local',
              fallbackReason: fallbackReason ?? 'PROVIDER_FAILURE_UNKNOWN',
              ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
              semanticAnalysisConsent: preview.semanticAnalysisConsent,
              correlationSuffix: request.id,
              signal: operation.signal,
            });
          } catch (error) {
            throw mapAsq3OcrError(error, source.mimeType, 'local');
          }
        }

        if (selectedParser === 'qwen_ocr' && providerAdmin !== undefined) {
          let fallbackReason = qwenDocumentParserPreflightFailure(preview);
          if (fallbackReason === null) {
            try {
              const bound = await providerAdmin.bindSelectedDocumentParser();
              if (bound === null) {
                fallbackReason = 'PROVIDER_CONFIGURATION_INVALID';
              } else {
                const parsed = await parseLocalAsq3Document({
                  provider: bound.documentParser,
                  bytes: source.bytes,
                  mimeType: source.mimeType,
                  correlationId: `asq3-document-${request.id}`.slice(0, 128),
                  generationProvider: providerAdmin,
                  semanticAnalysisConsent: preview.semanticAnalysisConsent,
                  signal: operation.signal,
                });
                return Object.freeze({
                  provider: Object.freeze({
                    id: QWEN_DOCUMENT_OCR_PROVIDER_ID,
                    label: 'Qwen OCR 文档解析',
                    execution: 'cloud' as const,
                    sourceLeavesDevice: true,
                  }),
                  documentParsing: Object.freeze({
                    selectedParser: 'qwen_ocr' as const,
                    appliedParser: 'qwen_ocr' as const,
                    status: 'applied' as const,
                    failureCode: null,
                  }),
                  mapperVersion: LOCAL_ASQ3_OCR_MAPPER_VERSION,
                  recognizedLineCount: parsed.recognizedLineCount,
                  ...publicLocalDocumentUnderstanding(parsed.understanding),
                });
              }
            } catch (error) {
              if (
                operation.signal.aborted ||
                (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
              ) {
                throw mapAsq3OcrError(error, source.mimeType, 'cloud');
              }
              fallbackReason = documentParserFailureCode(error);
            }
          }

          if (localOcrFallbackProvider === undefined || publicLocalFallbackProvider === undefined) {
            throw mapDocumentParserFailure(
              fallbackReason ?? 'PROVIDER_FAILURE_UNKNOWN',
              source.mimeType,
              'cloud',
            );
          }
          try {
            return await executeLocalAsq3Preview({
              provider: localOcrFallbackProvider,
              publicProvider: publicLocalFallbackProvider,
              source,
              selectedParser: 'qwen_ocr',
              fallbackReason: fallbackReason ?? 'PROVIDER_FAILURE_UNKNOWN',
              generationProvider: providerAdmin,
              semanticAnalysisConsent: preview.semanticAnalysisConsent,
              correlationSuffix: request.id,
              signal: operation.signal,
            });
          } catch (error) {
            throw mapAsq3OcrError(error, source.mimeType, 'local');
          }
        }

        if (!ocrProvider || !publicProvider) {
          throw new PilotApiError(503, 'ocr_local_unavailable', 'File OCR is not configured');
        }
        try {
          return await executeLocalAsq3Preview({
            provider: ocrProvider,
            publicProvider,
            source,
            selectedParser: 'local_pipeline',
            fallbackReason: null,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            cloudDisclosureConsent: preview.cloudDisclosureConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        } catch (error) {
          throw mapAsq3OcrError(error, source.mimeType, publicProvider.provider.execution);
        }
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );
}

type LocalAsq3PreviewSource = ReturnType<typeof requiredAsq3OcrPreview>['source'];

function qwenDocumentParserPreflightFailure(
  preview: ReturnType<typeof requiredAsq3OcrPreview>,
): DocumentParserFailureCode | null {
  const maxInputBytes =
    preview.source.mimeType === 'application/pdf'
      ? Math.min(LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES, MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES)
      : MAX_QWEN_DOCUMENT_INLINE_BYTES;
  if (preview.source.bytes.byteLength > maxInputBytes) {
    return 'PROVIDER_PAYLOAD_TOO_LARGE';
  }
  if (preview.cloudDisclosureConsent !== true) return 'DOCUMENT_PARSER_NOT_CONSENTED';
  return null;
}

async function executeRawDocumentAsq3Preview(
  input: Readonly<{
    provider: RawDocumentProvider;
    source: LocalAsq3PreviewSource;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const { source } = input;
  const providerBytes = Uint8Array.from(source.bytes);
  let result: Awaited<ReturnType<RawDocumentProvider['parse']>>;
  try {
    result = await input.provider.parse({
      source:
        source.mimeType === 'application/pdf'
          ? Object.freeze({
              kind: 'inline_pdf' as const,
              bytes: providerBytes,
              mimeType: source.mimeType,
            })
          : Object.freeze({
              kind: 'inline_image' as const,
              bytes: providerBytes,
              mimeType: source.mimeType,
            }),
      classification: 'family_sensitive',
      correlationId: `asq3-docling-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const analyzed = await analyzeLocalRawDocumentAsq3({
    result,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `asq3-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return Object.freeze({
    provider: publicLocalRawDocumentProvider(input.provider).provider,
    documentParsing: Object.freeze({
      selectedParser: 'docling_local' as const,
      appliedParser: 'docling_local' as const,
      status: 'applied' as const,
      failureCode: null,
    }),
    mapperVersion: analyzed.mapping.mapperVersion,
    recognizedLineCount: analyzed.mapping.recognizedLineCount,
    ...publicLocalDocumentUnderstanding(analyzed.understanding),
  });
}

async function executeLocalAsq3Preview(
  input: Readonly<{
    provider: OcrProvider;
    publicProvider: ReturnType<typeof publicLocalAsq3OcrProvider>;
    source: LocalAsq3PreviewSource;
    selectedParser: LocalAlphaDocumentParser;
    fallbackReason: string | null;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    cloudDisclosureConsent?: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const { source, publicProvider } = input;
  if (publicProvider.provider.execution === 'cloud' && source.mimeType === 'application/pdf') {
    throw new PilotApiError(400, 'ocr_pdf_unsupported', 'Cloud OCR supports JPEG and PNG only');
  }
  if (!publicProvider.capabilities.supportedMimeTypes.includes(source.mimeType)) {
    throw new PilotApiError(
      400,
      'ocr_unsupported_media',
      'Selected OCR provider does not support this source type',
    );
  }
  if (source.bytes.byteLength > publicProvider.capabilities.maxInputBytes) {
    throw new PilotApiError(400, 'ocr_source_too_large', 'OCR source exceeds the size limit');
  }
  if (publicProvider.provider.sourceLeavesDevice && input.cloudDisclosureConsent !== true) {
    throw new PilotApiError(
      400,
      'ocr_disclosure_consent_required',
      'Cloud OCR requires explicit disclosure consent',
    );
  }

  const result = await input.provider.recognize({
    image: source.bytes,
    mimeType: source.mimeType,
    classification: 'family_sensitive',
    correlationId: `asq3-ocr-${input.correlationSuffix}`.slice(0, 128),
    timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
    signal: input.signal,
  });
  const deterministicMapping = mapLocalAsq3OcrResult(result);
  const understanding = await analyzeLocalDocumentOcr({
    ocrResult: result,
    deterministicMapping,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `asq3-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return Object.freeze({
    provider: publicProvider.provider,
    documentParsing: Object.freeze({
      selectedParser: input.selectedParser,
      appliedParser: 'local_pipeline' as const,
      status:
        input.selectedParser === 'local_pipeline' ? ('applied' as const) : ('fallback' as const),
      failureCode: input.fallbackReason,
    }),
    mapperVersion: deterministicMapping.mapperVersion,
    recognizedLineCount: deterministicMapping.recognizedLineCount,
    ...publicLocalDocumentUnderstanding(understanding),
  });
}

function requiredAsq3OcrPreview(request: FastifyRequest): Readonly<{
  source: Readonly<{
    mimeType: (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number];
    bytes: Uint8Array;
  }>;
  cloudDisclosureConsent: boolean;
  semanticAnalysisConsent: boolean;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, [
      'source',
      'cloudDisclosureConsent',
      'semanticAnalysisConsent',
    ]);
    if (!Object.hasOwn(body, 'source')) throw new TypeError('ASQ-3 OCR source is missing');
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  const consent = body['cloudDisclosureConsent'];
  const semanticAnalysisConsent = body['semanticAnalysisConsent'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH ||
    (consent !== undefined && typeof consent !== 'boolean') ||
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
      source: Object.freeze({ mimeType, bytes: new Uint8Array(decoded) }),
      cloudDisclosureConsent: consent === true,
      semanticAnalysisConsent: semanticAnalysisConsent === true,
    });
  } finally {
    decoded.fill(0);
  }
}

function publicDocumentParsingStatus(
  providerState: LocalAlphaProviderPublicState | undefined,
  activeOcr: ReturnType<typeof publicLocalAsq3OcrProvider> | undefined,
  rawDocumentProvider?: RawDocumentProvider,
): Readonly<{
  selectedParser: LocalAlphaDocumentParser;
  available: boolean;
  label: string;
  providerId: 'docling' | 'qwen' | null;
  model: typeof DOCLING_RAW_DOCUMENT_MODEL | 'qwen3.5-ocr' | null;
  execution: 'local' | 'cloud';
  sourceLeavesDevice: boolean;
  supportedMimeTypes: readonly (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number][];
  maxInputBytes: number;
  fallbackParser: 'local_pipeline' | null;
}> {
  const fallbackParser =
    activeOcr?.provider.execution === 'local' ? ('local_pipeline' as const) : null;
  if (providerState?.selectedDocumentParser === 'docling_local') {
    const parser = providerState.documentParsers.find(({ id }) => id === 'docling_local');
    const parsedProvider =
      rawDocumentProvider === undefined
        ? undefined
        : publicLocalRawDocumentProvider(rawDocumentProvider);
    return Object.freeze({
      selectedParser: 'docling_local' as const,
      available: parser?.available === true && parsedProvider !== undefined,
      label: parser?.label ?? '本地 Docling 文档解析',
      providerId: 'docling' as const,
      model: DOCLING_RAW_DOCUMENT_MODEL,
      execution: 'local' as const,
      sourceLeavesDevice: false,
      supportedMimeTypes:
        parsedProvider?.capabilities.supportedMimeTypes ??
        Object.freeze(['application/pdf', 'image/jpeg', 'image/png'] as const),
      maxInputBytes:
        parsedProvider?.capabilities.maxInputBytes ?? LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
      fallbackParser,
    });
  }
  if (providerState?.selectedDocumentParser === 'qwen_ocr') {
    const parser = providerState.documentParsers.find(({ id }) => id === 'qwen_ocr');
    return Object.freeze({
      selectedParser: 'qwen_ocr' as const,
      available: parser?.available === true,
      label: parser?.label ?? 'Qwen OCR 文档解析',
      providerId: 'qwen' as const,
      model: 'qwen3.5-ocr' as const,
      execution: 'cloud' as const,
      sourceLeavesDevice: true,
      supportedMimeTypes: Object.freeze(['application/pdf', 'image/jpeg', 'image/png'] as const),
      maxInputBytes: Math.min(
        LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES,
      ),
      fallbackParser,
    });
  }
  return Object.freeze({
    selectedParser: 'local_pipeline' as const,
    available: activeOcr !== undefined,
    label: activeOcr?.provider.label ?? '基础 OCR 未启用',
    providerId: null,
    model: null,
    execution: activeOcr?.provider.execution ?? 'local',
    sourceLeavesDevice: activeOcr?.provider.sourceLeavesDevice ?? false,
    supportedMimeTypes: activeOcr?.capabilities.supportedMimeTypes ?? [],
    maxInputBytes: activeOcr?.capabilities.maxInputBytes ?? 0,
    fallbackParser,
  });
}

function publicLocalDocumentUnderstanding(
  understanding: LocalDocumentUnderstandingResult,
): Readonly<{
  analysisVersion: typeof LOCAL_DOCUMENT_UNDERSTANDING_VERSION;
  routing: LocalDocumentUnderstandingResult['routing'];
  model: LocalDocumentUnderstandingResult['model'];
  candidateCount: number;
  suggestions: LocalDocumentUnderstandingResult['suggestions'];
  uncertainFields: LocalDocumentUnderstandingResult['uncertainFields'];
  missingFields: LocalDocumentUnderstandingResult['missingFields'];
  fieldMappings: readonly Readonly<{
    field: LocalDocumentAsq3FieldPath;
    source: LocalDocumentUnderstandingResult['fieldMappings'][number]['source'];
    literalVerified: boolean;
    ocrConfidence: number | null;
    locations: readonly Readonly<{ page: number | null }>[];
  }>[];
}> {
  return Object.freeze({
    analysisVersion: understanding.analysisVersion,
    routing: understanding.routing,
    model: understanding.model,
    candidateCount: understanding.candidateCount,
    suggestions: understanding.suggestions,
    uncertainFields: understanding.uncertainFields,
    missingFields: understanding.missingFields,
    fieldMappings: Object.freeze(
      understanding.fieldMappings.map((mapping) => {
        const candidate = localDocumentCandidate(understanding, mapping.field);
        return Object.freeze({
          field: mapping.field,
          source: mapping.source,
          literalVerified: mapping.literalVerified,
          ocrConfidence: candidate.confidence,
          locations: candidate.locations,
        });
      }),
    ),
  });
}

function localDocumentCandidate(
  understanding: LocalDocumentUnderstandingResult,
  field: LocalDocumentAsq3FieldPath,
): Readonly<{
  confidence: number | null;
  locations: readonly Readonly<{ page: number | null }>[];
}> {
  if (field === 'questionnaireIntervalMonths') {
    return understanding.suggestions.questionnaireIntervalMonths;
  }
  if (field === 'assessmentDate') return understanding.suggestions.assessmentDate;
  const match = /^domains\.([A-Za-z]+)\.(score|result)$/u.exec(field);
  if (match === null) throw new TypeError('Local document field mapping is invalid');
  const domain = match[1] as LocalPilotAsq3Domain;
  return match[2] === 'score'
    ? understanding.suggestions.domains[domain].score
    : understanding.suggestions.domains[domain].result;
}

const asq3OcrCapabilitiesResponseSchema = strictObjectSchema(
  ['supportedMimeTypes', 'maxInputBytes', 'maxPages'],
  {
    supportedMimeTypes: {
      type: 'array',
      minItems: 1,
      maxItems: LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.length,
      uniqueItems: true,
      items: asq3SourceMimeTypeSchema,
    },
    maxInputBytes: { type: 'integer', minimum: 1, maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
    maxPages: { type: 'integer', minimum: 1, maximum: 1_000 },
  },
);

const localDocumentSemanticStatusResponseSchema = strictObjectSchema(
  ['available', 'selectedProvider', 'execution', 'recognizedTextLeavesDevice'],
  {
    available: { type: 'boolean' },
    selectedProvider: {
      anyOf: [{ type: 'string', enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS] }, { type: 'null' }],
    },
    execution: {
      anyOf: [{ type: 'string', const: 'cloud' }, { type: 'null' }],
    },
    recognizedTextLeavesDevice: { type: 'boolean' },
  },
);

const asq3OcrStatusResponseSchema = strictObjectSchema(
  ['provider', 'capabilities', 'semanticAnalysis', 'documentParsing'],
  {
    provider: { anyOf: [{ type: 'null' }, asq3OcrProviderResponseSchema] },
    capabilities: { anyOf: [{ type: 'null' }, asq3OcrCapabilitiesResponseSchema] },
    semanticAnalysis: localDocumentSemanticStatusResponseSchema,
    documentParsing: strictObjectSchema(
      [
        'selectedParser',
        'available',
        'label',
        'providerId',
        'model',
        'execution',
        'sourceLeavesDevice',
        'supportedMimeTypes',
        'maxInputBytes',
        'fallbackParser',
      ],
      {
        selectedParser: documentParserIdSchema,
        available: { type: 'boolean' },
        label: { type: 'string' },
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
        supportedMimeTypes: {
          type: 'array',
          minItems: 0,
          maxItems: LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.length,
          uniqueItems: true,
          items: asq3SourceMimeTypeSchema,
        },
        maxInputBytes: {
          type: 'integer',
          minimum: 0,
          maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        },
        fallbackParser: { anyOf: [{ type: 'null' }, { type: 'string', const: 'local_pipeline' }] },
      },
    ),
  },
);

const asq3OcrPreviewBodySchema = strictObjectSchema(['source'], {
  source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
    fileName: { type: 'string', minLength: 1, maxLength: 255 },
    mimeType: asq3SourceMimeTypeSchema,
    dataBase64: {
      type: 'string',
      minLength: 4,
      maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
    },
  }),
  cloudDisclosureConsent: { type: 'boolean' },
  semanticAnalysisConsent: { type: 'boolean' },
});

const asq3OcrLocationResponseSchema = strictObjectSchema(['page'], {
  page: { anyOf: [{ type: 'integer', minimum: 1, maximum: 1_000 }, { type: 'null' }] },
});

function asq3OcrCandidateResponseSchema(valueSchema: Readonly<Record<string, unknown>>) {
  return strictObjectSchema(['status', 'confidence', 'locations'], {
    status: { type: 'string', enum: ['suggested', 'uncertain', 'missing'] },
    value: valueSchema,
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    locations: {
      type: 'array',
      maxItems: 3,
      items: asq3OcrLocationResponseSchema,
    },
  });
}

const asq3OcrIntervalCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'integer',
  enum: [...LOCAL_PILOT_ASQ3_INTERVAL_MONTHS],
});

const asq3OcrDateCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'string',
  minLength: 10,
  maxLength: 10,
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
});

const asq3OcrScoreCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'number',
  minimum: 0,
  maximum: 60,
});

const asq3OcrResultCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'string',
  enum: ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'],
});

const asq3OcrDomainSuggestionsResponseSchema = strictObjectSchema(['score', 'result'], {
  score: asq3OcrScoreCandidateResponseSchema,
  result: asq3OcrResultCandidateResponseSchema,
});

const asq3OcrDomainsSuggestionsResponseSchema = strictObjectSchema(
  ['communication', 'grossMotor', 'fineMotor', 'problemSolving', 'personalSocial'],
  {
    communication: asq3OcrDomainSuggestionsResponseSchema,
    grossMotor: asq3OcrDomainSuggestionsResponseSchema,
    fineMotor: asq3OcrDomainSuggestionsResponseSchema,
    problemSolving: asq3OcrDomainSuggestionsResponseSchema,
    personalSocial: asq3OcrDomainSuggestionsResponseSchema,
  },
);

const asq3OcrSuggestionsResponseSchema = strictObjectSchema(
  ['questionnaireIntervalMonths', 'assessmentDate', 'domains'],
  {
    questionnaireIntervalMonths: asq3OcrIntervalCandidateResponseSchema,
    assessmentDate: asq3OcrDateCandidateResponseSchema,
    domains: asq3OcrDomainsSuggestionsResponseSchema,
  },
);

const localDocumentRoutingResponseSchema = strictObjectSchema(
  ['documentType', 'confidence', 'storageTarget', 'targetAvailable'],
  {
    documentType: { type: 'string', enum: ['asq3_report', 'unknown'] },
    confidence: { type: 'number', minimum: 0, maximum: 100 },
    storageTarget: {
      anyOf: [{ type: 'string', const: 'asq3_report_draft' }, { type: 'null' }],
    },
    targetAvailable: { type: 'boolean' },
  },
);

const localDocumentModelMetadataResponseSchema = strictObjectSchema(
  ['provider', 'model', 'version', 'region', 'retention', 'latencyMs', 'inputUnits', 'outputUnits'],
  {
    provider: { type: 'string', minLength: 1, maxLength: 256 },
    model: { type: 'string', minLength: 1, maxLength: 256 },
    version: { type: 'string', minLength: 1, maxLength: 256 },
    region: { type: 'string', minLength: 1, maxLength: 256 },
    retention: { type: 'string', minLength: 1, maxLength: 256 },
    latencyMs: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] },
    inputUnits: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] },
    outputUnits: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] },
  },
);

const localDocumentModelResponseSchema = strictObjectSchema(['status', 'metadata', 'failureCode'], {
  status: {
    type: 'string',
    enum: ['applied', 'not_configured', 'not_consented', 'failed'],
  },
  metadata: { anyOf: [localDocumentModelMetadataResponseSchema, { type: 'null' }] },
  failureCode: {
    anyOf: [
      {
        type: 'string',
        enum: [
          'PROVIDER_REGION_NOT_APPROVED',
          'PROVIDER_INPUT_INVALID',
          'PROVIDER_PAYLOAD_TOO_LARGE',
          'PROVIDER_PAGE_LIMIT_EXCEEDED',
          'PROVIDER_DURATION_EXCEEDED',
          'PROVIDER_CONFIGURATION_INVALID',
          'PROVIDER_CAPABILITY_UNAVAILABLE',
          'PROVIDER_LOCAL_EXECUTION_FAILED',
          'PROVIDER_ABORTED',
          'PROVIDER_TIMEOUT',
          'PROVIDER_AUTHENTICATION_FAILED',
          'PROVIDER_RATE_LIMITED',
          'PROVIDER_UPSTREAM_UNAVAILABLE',
          'PROVIDER_UPSTREAM_REJECTED',
          'PROVIDER_INVALID_OUTPUT',
          'PROVIDER_FAILURE_UNKNOWN',
        ],
      },
      { type: 'null' },
    ],
  },
});

const localDocumentFieldMappingResponseSchema = strictObjectSchema(
  ['field', 'source', 'literalVerified', 'ocrConfidence', 'locations'],
  {
    field: { type: 'string', enum: [...LOCAL_DOCUMENT_ASQ3_FIELD_PATHS] },
    source: {
      type: 'string',
      enum: [
        'deterministic',
        'document_parser',
        'semantic',
        'agreement',
        'conflict',
        'semantic_rejected',
        'none',
      ],
    },
    literalVerified: { type: 'boolean' },
    ocrConfidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    locations: {
      type: 'array',
      maxItems: 3,
      items: asq3OcrLocationResponseSchema,
    },
  },
);

const asq3OcrPreviewResponseSchema = strictObjectSchema(
  [
    'provider',
    'documentParsing',
    'mapperVersion',
    'analysisVersion',
    'routing',
    'model',
    'recognizedLineCount',
    'candidateCount',
    'suggestions',
    'uncertainFields',
    'missingFields',
    'fieldMappings',
  ],
  {
    provider: asq3OcrProviderResponseSchema,
    documentParsing: strictObjectSchema(
      ['selectedParser', 'appliedParser', 'status', 'failureCode'],
      {
        selectedParser: documentParserIdSchema,
        appliedParser: documentParserIdSchema,
        status: { type: 'string', enum: ['applied', 'fallback'] },
        failureCode: {
          anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
        },
      },
    ),
    mapperVersion: { type: 'string', const: LOCAL_ASQ3_OCR_MAPPER_VERSION },
    analysisVersion: { type: 'string', const: LOCAL_DOCUMENT_UNDERSTANDING_VERSION },
    routing: localDocumentRoutingResponseSchema,
    model: localDocumentModelResponseSchema,
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 4_000 },
    candidateCount: { type: 'integer', minimum: 0, maximum: 12 },
    suggestions: asq3OcrSuggestionsResponseSchema,
    uncertainFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string' },
    },
    missingFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string' },
    },
    fieldMappings: {
      type: 'array',
      minItems: LOCAL_DOCUMENT_ASQ3_FIELD_PATHS.length,
      maxItems: LOCAL_DOCUMENT_ASQ3_FIELD_PATHS.length,
      items: localDocumentFieldMappingResponseSchema,
    },
  },
);
