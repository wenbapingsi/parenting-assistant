import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  MAX_QWEN_DOCUMENT_INLINE_BYTES,
  MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES,
  ProviderOperationError,
  QWEN_DOCUMENT_OCR_PROVIDER_ID,
  type DocumentParsingProvider,
  type OcrProvider,
  type RawDocumentProvider,
} from '@parenting-assistant/providers';
import {
  LOCAL_DOCUMENT_INTAKE_DOCUMENT_TYPE_SPECS,
  LOCAL_DOCUMENT_INTAKE_FIELD_SPECS,
  LOCAL_DOCUMENT_INTAKE_STAGES,
  LOCAL_DOCUMENT_INTAKE_VERSION,
  analyzeLocalDocumentIntake,
  analyzeLocalParsedDocumentIntake,
  analyzeLocalRawDocumentIntake,
  type LocalDocumentIntakeResult,
} from '../local-document-intake.js';
import type { LocalAlphaProviderAdmin } from '../local-provider-admin.js';
import {
  LOCAL_ALPHA_DOCUMENT_PARSERS,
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
  type LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES,
  asq3OcrProviderResponseSchema,
  documentParserFailureCode,
  publicLocalAsq3OcrProvider,
  publicLocalRawDocumentProvider,
  rawDocumentParserFailureCode,
} from './document-providers.js';

export function registerLocalAlphaDocumentIntakeRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  app.post(
    '/pilot/v1/documents/intake-preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: documentIntakePreviewBodySchema,
        response: { 200: documentIntakePreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source: ReturnType<typeof requiredDocumentIntakePreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'document:intake_preview',
          operation.signal,
        );
        const preview = requiredDocumentIntakePreview(request);
        source = preview.source;
        const selectedParser =
          providerAdmin?.publicState(false).selectedDocumentParser ?? 'local_pipeline';
        if (preview.parser !== selectedParser) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }

        if (preview.parser === 'docling_local') {
          let failureCode: DocumentParserFailureCode | null = null;
          if (rawDocumentProvider === undefined) {
            failureCode = 'PROVIDER_CONFIGURATION_INVALID';
          } else {
            try {
              return await executeRawDocumentIntakePreview({
                provider: rawDocumentProvider,
                source,
                targetDocumentType: preview.targetDocumentType,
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
              failureCode = rawDocumentParserFailureCode(error);
            }
          }
          return await executeFallbackDocumentIntakePreview({
            ...(localOcrProvider === undefined ? {} : { localOcrProvider }),
            source,
            selectedParser: 'docling_local',
            failureCode: failureCode ?? 'PROVIDER_FAILURE_UNKNOWN',
            targetDocumentType: preview.targetDocumentType,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        }

        if (preview.parser === 'qwen_ocr') {
          let failureCode = qwenDocumentIntakePreflightFailure(preview);
          if (failureCode === null && providerAdmin !== undefined) {
            try {
              const bound = await providerAdmin.bindSelectedDocumentParser();
              if (bound === null) {
                failureCode = 'PROVIDER_CONFIGURATION_INVALID';
              } else {
                return await executeParsedDocumentIntakePreview({
                  provider: bound.documentParser,
                  source,
                  targetDocumentType: preview.targetDocumentType,
                  generationProvider: providerAdmin,
                  semanticAnalysisConsent: preview.semanticAnalysisConsent,
                  correlationSuffix: request.id,
                  signal: operation.signal,
                });
              }
            } catch (error) {
              if (
                operation.signal.aborted ||
                (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
              ) {
                throw mapAsq3OcrError(error, source.mimeType, 'cloud');
              }
              failureCode = documentParserFailureCode(error);
            }
          } else if (providerAdmin === undefined) {
            failureCode = 'PROVIDER_CONFIGURATION_INVALID';
          }
          return await executeFallbackDocumentIntakePreview({
            ...(localOcrProvider === undefined ? {} : { localOcrProvider }),
            source,
            selectedParser: 'qwen_ocr',
            failureCode: failureCode ?? 'PROVIDER_FAILURE_UNKNOWN',
            targetDocumentType: preview.targetDocumentType,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        }

        return await executeFallbackDocumentIntakePreview({
          ...(localOcrProvider === undefined ? {} : { localOcrProvider }),
          source,
          selectedParser: 'local_pipeline',
          failureCode: null,
          targetDocumentType: preview.targetDocumentType,
          ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
          semanticAnalysisConsent: preview.semanticAnalysisConsent,
          correlationSuffix: request.id,
          signal: operation.signal,
        });
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );
}

type LocalDocumentIntakePreviewSource = ReturnType<typeof requiredDocumentIntakePreview>['source'];

type LocalDocumentIntakeTarget = ReturnType<
  typeof requiredDocumentIntakePreview
>['targetDocumentType'];

async function executeRawDocumentIntakePreview(
  input: Readonly<{
    provider: RawDocumentProvider;
    source: LocalDocumentIntakePreviewSource;
    targetDocumentType: LocalDocumentIntakeTarget;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const providerBytes = Uint8Array.from(input.source.bytes);
  let parsed: Awaited<ReturnType<RawDocumentProvider['parse']>>;
  try {
    parsed = await input.provider.parse({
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
      correlationId: `intake-docling-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const intake = await analyzeLocalRawDocumentIntake({
    result: parsed,
    targetDocumentType: input.targetDocumentType,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `document-intake-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicDocumentIntakePreview(
    intake,
    publicLocalRawDocumentProvider(input.provider).provider,
    'docling_local',
    'docling_local',
    null,
  );
}

async function executeParsedDocumentIntakePreview(
  input: Readonly<{
    provider: DocumentParsingProvider;
    source: LocalDocumentIntakePreviewSource;
    targetDocumentType: LocalDocumentIntakeTarget;
    generationProvider: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const providerBytes = Uint8Array.from(input.source.bytes);
  let parsed: Awaited<ReturnType<typeof input.provider.parse>>;
  try {
    parsed = await input.provider.parse({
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
      documentTypes: LOCAL_DOCUMENT_INTAKE_DOCUMENT_TYPE_SPECS,
      fields: LOCAL_DOCUMENT_INTAKE_FIELD_SPECS,
      classification: 'family_sensitive',
      correlationId: `intake-qwen-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const intake = await analyzeLocalParsedDocumentIntake({
    result: parsed,
    targetDocumentType: input.targetDocumentType,
    generationProvider: input.generationProvider,
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `document-intake-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicDocumentIntakePreview(
    intake,
    Object.freeze({
      id: QWEN_DOCUMENT_OCR_PROVIDER_ID,
      label: 'Qwen OCR 文档解析',
      execution: 'cloud' as const,
      sourceLeavesDevice: true,
    }),
    'qwen_ocr',
    'qwen_ocr',
    null,
  );
}

async function executeFallbackDocumentIntakePreview(
  input: Readonly<{
    localOcrProvider?: OcrProvider;
    source: LocalDocumentIntakePreviewSource;
    selectedParser: LocalAlphaDocumentParser;
    failureCode: DocumentParserFailureCode | null;
    targetDocumentType: LocalDocumentIntakeTarget;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  if (input.localOcrProvider === undefined) {
    if (input.failureCode !== null)
      throw mapDocumentParserFailure(
        input.failureCode,
        input.source.mimeType,
        input.selectedParser === 'qwen_ocr' ? 'cloud' : 'local',
      );
    throw new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
  }
  const result = await input.localOcrProvider.recognize({
    image: input.source.bytes,
    mimeType: input.source.mimeType,
    classification: 'family_sensitive',
    correlationId: `intake-ocr-${input.correlationSuffix}`.slice(0, 128),
    timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
    signal: input.signal,
  });
  const intake = await analyzeLocalDocumentIntake({
    ocrResult: result,
    targetDocumentType: input.targetDocumentType,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `document-intake-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicDocumentIntakePreview(
    intake,
    publicLocalAsq3OcrProvider(input.localOcrProvider).provider,
    input.selectedParser,
    'local_pipeline',
    input.failureCode,
  );
}

function publicDocumentIntakePreview(
  intake: LocalDocumentIntakeResult,
  provider: Readonly<Record<string, unknown>>,
  selectedParser: LocalAlphaDocumentParser,
  appliedParser: LocalAlphaDocumentParser,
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
    ...intake,
  });
}

function qwenDocumentIntakePreflightFailure(
  preview: ReturnType<typeof requiredDocumentIntakePreview>,
): DocumentParserFailureCode | null {
  const maximum =
    preview.source.mimeType === 'application/pdf'
      ? Math.min(LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES, MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES)
      : MAX_QWEN_DOCUMENT_INLINE_BYTES;
  if (preview.source.bytes.byteLength > maximum) return 'PROVIDER_PAYLOAD_TOO_LARGE';
  if (!preview.cloudDisclosureConsent) return 'DOCUMENT_PARSER_NOT_CONSENTED';
  return null;
}

function requiredDocumentIntakePreview(request: FastifyRequest): Readonly<{
  parser: LocalAlphaDocumentParser;
  targetDocumentType: 'auto' | 'asq3_report' | 'child_health_exam';
  source: Readonly<{
    fileName: string;
    mimeType: (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number];
    bytes: Uint8Array;
  }>;
  cloudDisclosureConsent: boolean;
  semanticAnalysisConsent: boolean;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, [
      'parser',
      'targetDocumentType',
      'source',
      'cloudDisclosureConsent',
      'semanticAnalysisConsent',
    ]);
    if (
      !Object.hasOwn(body, 'parser') ||
      !Object.hasOwn(body, 'targetDocumentType') ||
      !Object.hasOwn(body, 'source')
    ) {
      throw new TypeError('Document intake preview fields are incomplete');
    }
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const parser = body['parser'];
  const targetDocumentType = body['targetDocumentType'];
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  const cloudDisclosureConsent = body['cloudDisclosureConsent'];
  const semanticAnalysisConsent = body['semanticAnalysisConsent'];
  if (
    !LOCAL_ALPHA_DOCUMENT_PARSERS.includes(parser as LocalAlphaDocumentParser) ||
    (targetDocumentType !== 'auto' &&
      targetDocumentType !== 'asq3_report' &&
      targetDocumentType !== 'child_health_exam') ||
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH ||
    (cloudDisclosureConsent !== undefined && typeof cloudDisclosureConsent !== 'boolean') ||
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
      parser: parser as LocalAlphaDocumentParser,
      targetDocumentType,
      source: Object.freeze({ fileName, mimeType, bytes: new Uint8Array(decoded) }),
      cloudDisclosureConsent: cloudDisclosureConsent === true,
      semanticAnalysisConsent: semanticAnalysisConsent === true,
    });
  } finally {
    decoded.fill(0);
  }
}

const documentIntakePreviewBodySchema = strictObjectSchema(
  ['parser', 'targetDocumentType', 'source'],
  {
    parser: documentParserIdSchema,
    targetDocumentType: {
      type: 'string',
      enum: ['auto', 'asq3_report', 'child_health_exam'],
    },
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
  },
);

const documentIntakeEvidenceResponseSchema = strictObjectSchema(
  ['id', 'text', 'confidence', 'page'],
  {
    id: { type: 'string', pattern: '^[LH][0-9]{4}$' },
    text: { type: 'string', minLength: 1, maxLength: 1_000 },
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    page: { anyOf: [{ type: 'integer', minimum: 1, maximum: 1_000 }, { type: 'null' }] },
  },
);

const documentIntakeFieldResponseSchema = strictObjectSchema(
  [
    'path',
    'label',
    'kind',
    'unit',
    'required',
    'status',
    'value',
    'confidence',
    'source',
    'evidence',
  ],
  {
    path: { type: 'string', minLength: 1, maxLength: 128 },
    label: { type: 'string', minLength: 1, maxLength: 128 },
    kind: { type: 'string', enum: ['date', 'integer', 'decimal', 'text'] },
    unit: { anyOf: [{ type: 'string', minLength: 1, maxLength: 32 }, { type: 'null' }] },
    required: { type: 'boolean' },
    status: { type: 'string', enum: ['suggested', 'uncertain', 'missing'] },
    value: {
      anyOf: [{ type: 'string', maxLength: 2_000 }, { type: 'number' }, { type: 'null' }],
    },
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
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
    evidence: {
      type: 'array',
      maxItems: 3,
      items: documentIntakeEvidenceResponseSchema,
    },
  },
);

export const documentIntakeResultSchema = strictObjectSchema(
  [
    'intakeVersion',
    'registryVersion',
    'stages',
    'routing',
    'classificationCandidates',
    'model',
    'recognizedLineCount',
    'candidateCount',
    'uncertainFields',
    'missingFields',
    'fields',
  ],
  {
    intakeVersion: { type: 'string', const: LOCAL_DOCUMENT_INTAKE_VERSION },
    registryVersion: { type: 'string', const: 'local-business-schema-registry-v1' },
    stages: {
      type: 'array',
      minItems: LOCAL_DOCUMENT_INTAKE_STAGES.length,
      maxItems: LOCAL_DOCUMENT_INTAKE_STAGES.length,
      items: { type: 'string', enum: [...LOCAL_DOCUMENT_INTAKE_STAGES] },
    },
    routing: strictObjectSchema(
      ['documentType', 'confidence', 'source', 'schemaId', 'storageTarget', 'targetAvailable'],
      {
        documentType: {
          type: 'string',
          enum: ['asq3_report', 'child_health_exam', 'unknown'],
        },
        confidence: { type: 'number', minimum: 0, maximum: 100 },
        source: {
          type: 'string',
          enum: ['deterministic', 'semantic', 'document_parser', 'manual', 'unknown'],
        },
        schemaId: {
          anyOf: [
            { type: 'string', enum: ['asq3-report/v1', 'child-health-exam/v1'] },
            { type: 'null' },
          ],
        },
        storageTarget: {
          anyOf: [
            {
              type: 'string',
              enum: ['asq3_report_draft', 'child_health_exam_draft'],
            },
            { type: 'null' },
          ],
        },
        targetAvailable: { type: 'boolean' },
      },
    ),
    classificationCandidates: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: strictObjectSchema(['documentType', 'confidence'], {
        documentType: { type: 'string', enum: ['asq3_report', 'child_health_exam'] },
        confidence: { type: 'number', minimum: 0, maximum: 100 },
      }),
    },
    model: strictObjectSchema(['status', 'provider', 'model', 'failureCode'], {
      status: {
        type: 'string',
        enum: ['applied', 'not_configured', 'not_consented', 'failed'],
      },
      provider: { anyOf: [{ type: 'string', maxLength: 256 }, { type: 'null' }] },
      model: { anyOf: [{ type: 'string', maxLength: 256 }, { type: 'null' }] },
      failureCode: {
        anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
      },
    }),
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 4_000 },
    candidateCount: { type: 'integer', minimum: 0, maximum: 12 },
    uncertainFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', maxLength: 128 },
    },
    missingFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', maxLength: 128 },
    },
    fields: { type: 'array', maxItems: 12, items: documentIntakeFieldResponseSchema },
  },
);

const documentIntakePreviewResponseSchema = strictObjectSchema(
  ['provider', 'documentParsing', ...documentIntakeResultSchema.required],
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
    ...documentIntakeResultSchema.properties,
  },
);
