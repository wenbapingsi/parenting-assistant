import { z } from 'zod';

import type {
  DocumentEvidence,
  DocumentParsingProvider,
  DocumentParsingProviderCapabilities,
  DocumentParsingRequest,
  DocumentParsingResult,
  DocumentParsingSource,
  DocumentScalar,
  ParsedDocumentField,
} from './document-parsing.js';
import { ProviderOperationError } from './provider-errors.js';

export const QWEN_DOCUMENT_OCR_PROVIDER_ID = 'qwen-document-ocr' as const;
export const QWEN_DOCUMENT_OCR_MODEL = 'qwen3.5-ocr' as const;
export const QWEN_DOCUMENT_OCR_ENDPOINT =
  'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation' as const;
export const QWEN_DOCUMENT_OCR_WORKSPACE_ENDPOINT_TEMPLATE =
  'https://{workspaceId}.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation' as const;
export const QWEN_DOCUMENT_OCR_RESPONSES_ENDPOINT =
  'https://dashscope.aliyuncs.com/compatible-mode/v1/responses' as const;
export const QWEN_DOCUMENT_OCR_WORKSPACE_RESPONSES_ENDPOINT_TEMPLATE =
  'https://{workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/responses' as const;
export const QWEN_DOCUMENT_OCR_REGION = 'cn-beijing' as const;
export const QWEN_DOCUMENT_OCR_INLINE_PDF_FILENAME = 'asq3-report.pdf' as const;
export const LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID =
  'local-alpha-qwen-document-admin-v1' as const;
export const QWEN_DOCUMENT_SYNTHETIC_APPROVAL_POLICY_ID =
  'qwen-document-ocr-synthetic-only-v1' as const;
/** Image bytes are capped so their Base64 request remains below the 10 MiB request budget. */
export const MAX_QWEN_DOCUMENT_INLINE_BYTES = 7 * 1_024 * 1_024;
export const MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES = 8 * 1_024 * 1_024;
export const MAX_QWEN_DOCUMENT_REMOTE_BYTES = 0;
export const MAX_QWEN_DOCUMENT_PAGES = 10;
export const MAX_QWEN_DOCUMENT_REQUEST_BYTES = 10 * 1_024 * 1_024;
export const MAX_QWEN_DOCUMENT_PDF_REQUEST_BYTES = 12 * 1_024 * 1_024;
export const MAX_QWEN_DOCUMENT_RESPONSE_BYTES = 2 * 1_024 * 1_024;
export const MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS = 512 * 1_024;

const QWEN_DOCUMENT_OCR_IMAGE_TRANSCRIPTION_PROMPT =
  '逐字转写图片中所有可见文字，包括完整标题、字段标签、表格中的每一行和全部数字；按原件阅读顺序保留换行以及同一表格行中标签与数值的关系。只输出逐字转写文字，不要概括、改写、推断或添加解释。' as const;

export const QWEN_DOCUMENT_OCR_CAPABILITIES: DocumentParsingProviderCapabilities = Object.freeze({
  execution: 'cloud',
  inlineMimeTypes: Object.freeze(['image/jpeg', 'image/png', 'application/pdf'] as const),
  remoteMimeTypes: Object.freeze([]),
  maxInlineBytes: MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES,
  maxRemoteBytes: MAX_QWEN_DOCUMENT_REMOTE_BYTES,
  maxPages: MAX_QWEN_DOCUMENT_PAGES,
  coordinateSpace: 'unavailable',
  requiresCredentials: true,
  sourceLeavesDevice: true,
});

export type QwenDocumentOcrRequestInit = Readonly<{
  method: 'POST';
  headers: Readonly<Record<string, string>>;
  body: string;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

/** Test seam only. Runtime composition should omit this and use platform fetch. */
export type QwenDocumentOcrFetch = (
  input: string,
  init: QwenDocumentOcrRequestInit,
) => Promise<Response>;

export type QwenDocumentFamilySensitiveAlphaDataHandling = Readonly<{
  mode: 'family_sensitive_alpha';
  reviewedApprovalId: typeof LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID;
  region: typeof QWEN_DOCUMENT_OCR_REGION;
  retention: 'none' | 'contractual';
}>;

export type QwenDocumentParsingProviderOptions = Readonly<{
  apiKey: string;
  workspaceId?: string;
  dataHandling?: QwenDocumentFamilySensitiveAlphaDataHandling;
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: QwenDocumentOcrFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

const apiKeySchema = z
  .string()
  .min(1)
  .max(8_192)
  .refine((value) => value.trim() === value && /^[\x21-\x7e]+$/u.test(value));
const workspaceIdSchema = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u);
const identifierSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const fieldKeySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*){0,7}$/u);
const descriptionSchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine((value) => !containsForbiddenControlCharacter(value));
const dataHandlingSchema = z
  .object({
    mode: z.literal('family_sensitive_alpha'),
    reviewedApprovalId: z.literal(LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID),
    region: z.literal(QWEN_DOCUMENT_OCR_REGION),
    retention: z.enum(['none', 'contractual']),
  })
  .strict();
const optionsSchema = z
  .object({
    apiKey: apiKeySchema,
    workspaceId: workspaceIdSchema.optional(),
    dataHandling: dataHandlingSchema.optional(),
    testOnlyFetch: z
      .custom<QwenDocumentOcrFetch>((value) => typeof value === 'function')
      .optional(),
    testOnlyNow: z.custom<() => number>((value) => typeof value === 'function').optional(),
  })
  .strict();

const stringValueSpecSchema = z
  .object({
    type: z.literal('string'),
    maxLength: z.number().int().min(1).max(2_048),
    allowedValues: z.array(z.string().min(1).max(2_048)).min(1).max(64).optional(),
  })
  .strict();
const numberValueSpecSchema = z
  .object({
    type: z.literal('number'),
    minimum: z.number().finite(),
    maximum: z.number().finite(),
    allowedValues: z.array(z.number().finite()).min(1).max(64).optional(),
  })
  .strict();
const integerValueSpecSchema = z
  .object({
    type: z.literal('integer'),
    minimum: z.number().int(),
    maximum: z.number().int(),
    allowedValues: z.array(z.number().int()).min(1).max(64).optional(),
  })
  .strict();
const booleanValueSpecSchema = z
  .object({
    type: z.literal('boolean'),
    allowedValues: z.array(z.boolean()).min(1).max(2).optional(),
  })
  .strict();
const valueSpecSchema = z.discriminatedUnion('type', [
  stringValueSpecSchema,
  numberValueSpecSchema,
  integerValueSpecSchema,
  booleanValueSpecSchema,
]);
const fieldSpecSchema = z
  .object({
    key: fieldKeySchema,
    description: descriptionSchema,
    value: valueSpecSchema,
  })
  .strict();
const documentTypeSpecSchema = z
  .object({
    id: fieldKeySchema.refine((value) => value !== 'unknown'),
    description: descriptionSchema,
  })
  .strict();
const inlineImageSourceSchema = z
  .object({
    kind: z.literal('inline_image'),
    bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
    mimeType: z.enum(['image/jpeg', 'image/png']),
  })
  .strict();
const inlinePdfSourceSchema = z
  .object({
    kind: z.literal('inline_pdf'),
    bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
    mimeType: z.literal('application/pdf'),
  })
  .strict();
const remotePdfSourceSchema = z
  .object({
    kind: z.literal('remote_pdf'),
    url: z.string().min(1).max(4_096),
    byteLength: z.number().int().positive(),
    pageCount: z.number().int().positive(),
    mimeType: z.literal('application/pdf'),
  })
  .strict();
const requestSchema = z
  .object({
    source: z.discriminatedUnion('kind', [
      inlineImageSourceSchema,
      inlinePdfSourceSchema,
      remotePdfSourceSchema,
    ]),
    documentTypes: z.array(documentTypeSpecSchema).min(1).max(16),
    fields: z.array(fieldSpecSchema).min(1).max(64),
    classification: z.enum(['synthetic', 'family_sensitive']),
    correlationId: identifierSchema,
    timeoutMs: z.number().int().min(1).max(120_000),
    signal: z.instanceof(AbortSignal).optional(),
  })
  .strict();

const evidenceTextSchema = z.string().trim().min(1).max(1_000);
const extractedFieldSchema = z
  .object({
    key: fieldKeySchema,
    value: z.union([z.string().max(2_048), z.number().finite(), z.boolean(), z.null()]),
    evidence: z.array(evidenceTextSchema).max(4),
  })
  .strict();
const structuredExtractionSchema = z
  .object({
    document_type: z
      .object({
        value: fieldKeySchema.or(z.literal('unknown')),
        evidence: z.array(evidenceTextSchema).max(4),
      })
      .strict(),
    recognized_text: z.string().max(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS),
    fields: z.array(extractedFieldSchema).max(64),
  })
  .strict();
const flatKieScalarSchema = z.union([
  z.string().max(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const flatKieResultSchema = z.record(z.string(), z.unknown());
const processedTextSchema = z.string().max(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS);

const usageSchema = z
  .object({
    input_tokens: z.number().int().nonnegative().optional(),
    output_tokens: z.number().int().nonnegative().optional(),
  })
  .strip();
const ocrContentSchema = z
  .object({
    text: processedTextSchema.optional(),
    ocr_result: z
      .object({
        kv_result: z.unknown(),
        processed_text: processedTextSchema.optional(),
      })
      .strip()
      .optional(),
  })
  .strip();
const nativeChoiceSchema = z
  .object({
    finish_reason: z.string().min(1).max(128),
    message: z
      .object({
        content: z.array(ocrContentSchema).max(32),
      })
      .strip(),
  })
  .strip();

const nativeOutputSchema = z
  .object({
    choices: z.array(nativeChoiceSchema).min(1).max(16),
  })
  .strip();

const nativeResponseEnvelopeSchema = z
  .object({
    // Raw DashScope HTTP responses omit this field. Some SDK-shaped responses retain it.
    status_code: z.union([z.literal(200), z.literal('200')]).optional(),
    request_id: z.string().max(256).optional(),
    code: z.string().max(256).optional(),
    output: nativeOutputSchema,
    usage: usageSchema.optional(),
  })
  .strip();

const responsesOutputItemSchema = z
  .object({
    status: z.literal('completed').optional(),
    content: z.array(ocrContentSchema).max(32),
  })
  .strip();

const responsesResponseEnvelopeSchema = z
  .object({
    id: z.string().max(256).optional(),
    request_id: z.string().max(256).optional(),
    status: z.literal('completed'),
    error: z.null().optional(),
    output: z.array(responsesOutputItemSchema).min(1).max(32),
    usage: usageSchema.optional(),
  })
  .strip();

type NormalizedRequest = z.output<typeof requestSchema>;

type AbortKind = 'external' | 'timeout';

export class QwenDocumentParsingProvider implements DocumentParsingProvider {
  readonly provider = QWEN_DOCUMENT_OCR_PROVIDER_ID;
  readonly approvedForSensitiveData: boolean;
  readonly descriptor;
  readonly capabilities = QWEN_DOCUMENT_OCR_CAPABILITIES;
  readonly endpoint: string;
  readonly responsesEndpoint: string;
  readonly #apiKey: string;
  readonly #retention: string;
  readonly #fetch: QwenDocumentOcrFetch;
  readonly #now: () => number;

  constructor(options: QwenDocumentParsingProviderOptions) {
    const parsed = optionsSchema.safeParse(options);
    if (!parsed.success) throw configurationError();

    this.#apiKey = parsed.data.apiKey;
    this.#retention = parsed.data.dataHandling?.retention ?? 'provider_default';
    this.approvedForSensitiveData = parsed.data.dataHandling !== undefined;
    this.endpoint = resolveEndpoint(parsed.data.workspaceId);
    this.responsesEndpoint = resolveResponsesEndpoint(parsed.data.workspaceId);
    this.descriptor = Object.freeze({
      provider: this.provider,
      model: QWEN_DOCUMENT_OCR_MODEL,
      modelVersion: QWEN_DOCUMENT_OCR_MODEL,
      region: QWEN_DOCUMENT_OCR_REGION,
      retention: this.#retention,
      approvalPolicyId:
        parsed.data.dataHandling?.reviewedApprovalId ?? QWEN_DOCUMENT_SYNTHETIC_APPROVAL_POLICY_ID,
    });
    this.#fetch = parsed.data.testOnlyFetch ?? defaultQwenDocumentFetch;
    this.#now = parsed.data.testOnlyNow ?? Date.now;
  }

  async parse(request: DocumentParsingRequest): Promise<DocumentParsingResult> {
    const normalized = normalizeRequest(request);
    if (normalized.classification === 'family_sensitive' && !this.approvedForSensitiveData) {
      throw new ProviderOperationError(
        'PROVIDER_REGION_NOT_APPROVED',
        'Provider is not approved for family-sensitive data',
        false,
      );
    }

    const body = serializeRequestBody(normalized);
    const endpoint =
      normalized.source.kind === 'inline_pdf' ? this.responsesEndpoint : this.endpoint;
    const startedAt = this.#now();
    const controller = new AbortController();
    let abortKind: AbortKind | undefined;
    const abort = (kind: AbortKind): void => {
      if (controller.signal.aborted) return;
      abortKind = kind;
      controller.abort();
    };
    const abortFromCaller = (): void => abort('external');
    if (normalized.signal?.aborted) throw abortedError();
    normalized.signal?.addEventListener('abort', abortFromCaller, { once: true });
    const timer = setTimeout(() => abort('timeout'), normalized.timeoutMs);

    try {
      return await raceForAbort(
        this.#performRequest(normalized, endpoint, body, controller.signal, startedAt),
        controller.signal,
        () => (abortKind === 'external' ? abortedError() : timeoutError()),
      );
    } catch (error) {
      if (controller.signal.aborted) {
        throw abortKind === 'external' ? abortedError() : timeoutError();
      }
      if (error instanceof ProviderOperationError) throw error;
      throw unavailableError();
    } finally {
      clearTimeout(timer);
      normalized.signal?.removeEventListener('abort', abortFromCaller);
    }
  }

  async #performRequest(
    request: NormalizedRequest,
    endpoint: string,
    body: string,
    signal: AbortSignal,
    startedAt: number,
  ): Promise<DocumentParsingResult> {
    let response: Response;
    try {
      response = await this.#fetch(endpoint, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${this.#apiKey}`,
          'content-type': 'application/json',
        },
        body,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal,
      });
    } catch (error) {
      if (signal.aborted) return await neverCompletes();
      void error;
      throw unavailableError();
    }

    if (signal.aborted) {
      await cancelResponseBody(response);
      return await neverCompletes();
    }
    if (!response.ok) {
      await cancelResponseBody(response);
      throw classifyHttpStatus(response.status);
    }

    const responseText = await readBoundedResponseBody(response, signal);
    if (signal.aborted) return await neverCompletes();
    let decoded: unknown;
    try {
      decoded = JSON.parse(responseText) as unknown;
    } catch {
      throw invalidOutputError();
    }
    const envelope = decodeResponseEnvelope(decoded, request.source.kind);
    const ocrResult = extractOneOcrResult(envelope.contents);
    // The custom transcription prompt is image-only. Keep the existing PDF Responses evidence
    // contract on processed_text plus accepted KIE scalars until its separate channel is revised.
    const extraction = decodeFlatKieResult(
      ocrResult.kvResult,
      request,
      request.source.kind === 'inline_pdf' ? [] : ocrResult.contentTexts,
      ocrResult.processedText,
    );
    const parsed = validateExtraction(extraction, request);
    const endedAt = this.#now();
    const upstreamRequestId = parseUpstreamRequestId(envelope.requestId);
    return Object.freeze({
      ...parsed,
      metadata: Object.freeze({
        provider: this.provider,
        model: QWEN_DOCUMENT_OCR_MODEL,
        version: QWEN_DOCUMENT_OCR_MODEL,
        region: QWEN_DOCUMENT_OCR_REGION,
        retention: this.#retention,
        latencyMs: Math.max(0, endedAt - startedAt),
        inputUnits: envelope.usage?.input_tokens ?? sourceByteLengthForAccounting(request.source),
        ...(envelope.usage?.output_tokens === undefined
          ? {}
          : { outputUnits: envelope.usage.output_tokens }),
        correlationId: request.correlationId,
        ...(upstreamRequestId === undefined ? {} : { upstreamRequestId }),
      }),
    });
  }
}

function normalizeRequest(request: DocumentParsingRequest): NormalizedRequest {
  const parsed = requestSchema.safeParse(request);
  if (!parsed.success) throw inputError();
  assertUnique(parsed.data.documentTypes.map(({ id }) => id));
  assertUnique(parsed.data.fields.map(({ key }) => key));
  for (const field of parsed.data.fields) validateValueSpec(field.value);

  const source = parsed.data.source;
  if (source.kind === 'inline_image') {
    if (source.bytes.byteLength > MAX_QWEN_DOCUMENT_INLINE_BYTES) throw payloadTooLargeError();
    assertImageMagic(source.bytes, source.mimeType);
  } else if (source.kind === 'inline_pdf') {
    if (source.bytes.byteLength > MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES) {
      throw payloadTooLargeError();
    }
    assertPdfMagic(source.bytes);
  } else {
    throw new ProviderOperationError(
      'PROVIDER_CAPABILITY_UNAVAILABLE',
      'Selected document provider does not support this media source',
      false,
    );
  }
  return parsed.data;
}

function validateValueSpec(spec: z.infer<typeof valueSpecSchema>): void {
  if (spec.type === 'string') {
    if (
      spec.allowedValues !== undefined &&
      (new Set(spec.allowedValues).size !== spec.allowedValues.length ||
        spec.allowedValues.some((value) => value.length > spec.maxLength))
    ) {
      throw inputError();
    }
    return;
  }
  if (spec.type === 'boolean') {
    if (
      spec.allowedValues !== undefined &&
      new Set(spec.allowedValues).size !== spec.allowedValues.length
    ) {
      throw inputError();
    }
    return;
  }
  if (
    spec.minimum > spec.maximum ||
    (spec.allowedValues !== undefined &&
      (new Set(spec.allowedValues).size !== spec.allowedValues.length ||
        spec.allowedValues.some((value) => value < spec.minimum || value > spec.maximum)))
  ) {
    throw inputError();
  }
}

function assertUnique(values: readonly string[]): void {
  if (new Set(values).size !== values.length) throw inputError();
}

function assertImageMagic(bytes: Uint8Array, mimeType: 'image/jpeg' | 'image/png'): void {
  const matches =
    mimeType === 'image/jpeg'
      ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a;
  if (!matches) throw inputError();
}

function assertPdfMagic(bytes: Uint8Array): void {
  const matches =
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;
  if (!matches) throw inputError();
}

function serializeRequestBody(request: NormalizedRequest): string {
  if (request.source.kind === 'inline_pdf') return serializePdfRequestBody(request);
  const content = [
    request.source.kind === 'inline_image'
      ? {
          image: `data:${request.source.mimeType};base64,${Buffer.from(request.source.bytes).toString('base64')}`,
          min_pixels: 3_072,
          max_pixels: 8_388_608,
          enable_rotate: true,
        }
      : { image: request.source.url },
    { text: QWEN_DOCUMENT_OCR_IMAGE_TRANSCRIPTION_PROMPT },
  ];
  const body = JSON.stringify({
    model: QWEN_DOCUMENT_OCR_MODEL,
    input: { messages: [{ role: 'user', content }] },
    parameters: {
      max_tokens: 4_096,
      ocr_options: {
        task: 'key_information_extraction',
        task_config: { result_schema: extractionResultSchemaForQwen(request) },
      },
    },
  });
  if (Buffer.byteLength(body, 'utf8') > MAX_QWEN_DOCUMENT_REQUEST_BYTES) {
    throw payloadTooLargeError();
  }
  return body;
}

function serializePdfRequestBody(request: NormalizedRequest): string {
  if (request.source.kind !== 'inline_pdf') throw inputError();
  const body = JSON.stringify({
    model: QWEN_DOCUMENT_OCR_MODEL,
    store: false,
    input: [
      {
        role: 'user',
        content: [
          {
            type: 'input_file',
            file_data: `data:application/pdf;base64,${Buffer.from(request.source.bytes).toString('base64')}`,
            filename: QWEN_DOCUMENT_OCR_INLINE_PDF_FILENAME,
          },
        ],
      },
    ],
    ocr_options: {
      task: 'key_information_extraction',
      task_config: { result_schema: extractionResultSchemaForQwen(request) },
    },
  });
  if (Buffer.byteLength(body, 'utf8') > MAX_QWEN_DOCUMENT_PDF_REQUEST_BYTES) {
    throw payloadTooLargeError();
  }
  return body;
}

function extractionResultSchemaForQwen(
  request: NormalizedRequest,
): Readonly<Record<string, string>> {
  const documentTypes = request.documentTypes
    .map(({ id, description }) => `"${id}"（${description}）`)
    .join('；');
  const schema: Record<string, string> = {
    document_type: `文档类型。只能返回以下精确 ID 之一：${documentTypes}；无法确认时只能返回精确值 "unknown"。不得返回类型名称、描述、翻译或其他文字。`,
    document_title:
      '逐字提取原件顶部显示的完整文档标题；不得概括、改写或翻译。标题缺失或无法确认时返回 null。',
  };
  const aliases = fieldAliases(request.fields);
  request.fields.forEach((field) => {
    const alias = aliases.get(field.key);
    if (alias === undefined) throw inputError();
    schema[alias] = extractionFieldInstructionForQwen(field);
  });
  return Object.freeze(schema);
}

function extractionFieldInstructionForQwen(field: z.infer<typeof fieldSpecSchema>): string {
  const prefix = `字段 ${field.key}：${field.description}。`;
  if (field.value.type === 'number' || field.value.type === 'integer') {
    const constraint =
      field.value.allowedValues === undefined
        ? `有效范围为 ${String(field.value.minimum)} 至 ${String(field.value.maximum)}`
        : `只允许 ${field.value.allowedValues.map(String).join('、')}`;
    return `${prefix}只返回数字本身，不得附带结果文字、单位、字段名或说明；${constraint}。缺失或无法确认时返回 null。`;
  }
  if (field.value.type === 'string' && field.key.endsWith('.result')) {
    return `${prefix}只返回原件中的结果文字本身，不得附带分数、字段名或说明。缺失或无法确认时返回 null。`;
  }
  if (field.value.type === 'boolean') {
    return `${prefix}只返回布尔值 true 或 false，不得附带字段名或说明。缺失或无法确认时返回 null。`;
  }
  return `${prefix}只返回原件中的字段值本身，不得附带字段名或说明。缺失或无法确认时返回 null。`;
}

type OcrContent = z.infer<typeof ocrContentSchema>;

type DecodedResponseEnvelope = Readonly<{
  contents: readonly OcrContent[];
  usage?: z.infer<typeof usageSchema>;
  requestId?: string;
}>;

function decodeResponseEnvelope(
  value: unknown,
  sourceKind: NormalizedRequest['source']['kind'],
): DecodedResponseEnvelope {
  if (sourceKind === 'inline_pdf') {
    const envelope = responsesResponseEnvelopeSchema.safeParse(value);
    if (!envelope.success) throw invalidOutputError();
    const requestId = envelope.data.id ?? envelope.data.request_id;
    return {
      contents: envelope.data.output.flatMap(({ content }) => content),
      ...(envelope.data.usage === undefined ? {} : { usage: envelope.data.usage }),
      ...(requestId === undefined ? {} : { requestId }),
    };
  }

  const envelope = nativeResponseEnvelopeSchema.safeParse(value);
  if (!envelope.success || (envelope.data.code !== undefined && envelope.data.code !== '')) {
    throw invalidOutputError();
  }
  if (envelope.data.output.choices.some(({ finish_reason }) => finish_reason !== 'stop')) {
    throw invalidOutputError();
  }
  return {
    contents: envelope.data.output.choices.flatMap(({ message }) => message.content),
    ...(envelope.data.usage === undefined ? {} : { usage: envelope.data.usage }),
    ...(envelope.data.request_id === undefined ? {} : { requestId: envelope.data.request_id }),
  };
}

type ExtractedOcrResult = Readonly<{
  kvResult: unknown;
  contentTexts: readonly string[];
  processedText?: string;
}>;

function extractOneOcrResult(contents: readonly OcrContent[]): ExtractedOcrResult {
  const results: ExtractedOcrResult[] = [];
  const contentTexts = contents.flatMap((content) =>
    content.text === undefined ? [] : [content.text],
  );
  for (const content of contents) {
    if (content.ocr_result !== undefined) {
      results.push({
        kvResult: content.ocr_result.kv_result,
        contentTexts,
        ...(content.ocr_result.processed_text === undefined
          ? {}
          : { processedText: content.ocr_result.processed_text }),
      });
    }
  }
  if (results.length !== 1) throw invalidOutputError();
  const result = results[0];
  if (result === undefined) throw invalidOutputError();
  return result;
}

function decodeFlatKieResult(
  value: unknown,
  request: NormalizedRequest,
  contentTexts: readonly string[],
  processedText?: string,
): unknown {
  const parsed = flatKieResultSchema.safeParse(value);
  if (!parsed.success) throw invalidOutputError();

  const rawDocumentTitle = parsed.data['document_title'];
  const documentTitle =
    typeof rawDocumentTitle === 'string' ? decodeFlatEvidence(rawDocumentTitle) : [];
  const knownDocumentTypes = new Set(request.documentTypes.map(({ id }) => id));
  const rawDocumentType = parsed.data['document_type'];
  const documentType =
    typeof rawDocumentType === 'string' &&
    knownDocumentTypes.has(rawDocumentType) &&
    documentTitle.length > 0
      ? rawDocumentType
      : 'unknown';
  const documentTypeEvidence = documentType === 'unknown' ? [] : documentTitle;
  const aliases = fieldAliases(request.fields);
  const initiallyDecodedFields = request.fields.map((field) => {
    const alias = aliases.get(field.key);
    if (alias === undefined) throw inputError();
    const rawValue = parsed.data[alias];
    return {
      spec: field,
      rawValue,
      rawEvidence: decodeFlatEvidence(rawValue),
      field: decodeFlatField(field, rawValue),
    };
  });
  const initiallyDecodedByKey = new Map(
    initiallyDecodedFields.map((decoded) => [decoded.spec.key, decoded] as const),
  );
  const decodedFields = initiallyDecodedFields.map((decoded) => {
    if (decoded.field.value !== null) return decoded;
    const fallback =
      decodeScoreFromResultEvidence(decoded.spec, initiallyDecodedByKey) ??
      decodeResultFromScoreEvidence(decoded.spec, initiallyDecodedByKey) ??
      decodeQuestionnaireIntervalFromTitle(decoded.spec, documentTitle);
    return fallback === undefined ? decoded : { ...decoded, field: fallback };
  });
  // Preserve bounded auxiliary task text when available, while appending every accepted scalar so
  // provider-neutral evidence validation remains deterministic even when KIE wording is absent
  // from or normalized differently than processed_text. Live Responses may provide a structured
  // task-result echo here rather than document text.
  const scalarEvidence = [
    documentTitle,
    ...decodedFields.map(({ field }) => (field.value === null ? [] : field.evidence)),
  ]
    .flat()
    .filter(
      (text, index, all) =>
        all.findIndex(
          (candidate) => normalizeEvidenceText(candidate) === normalizeEvidenceText(text),
        ) === index,
    );
  const recognizedText = mergeRecognizedText(
    [...contentTexts, ...(processedText === undefined ? [] : [processedText])],
    scalarEvidence,
  );

  return {
    document_type: { value: documentType, evidence: documentTypeEvidence },
    recognized_text: recognizedText,
    fields: decodedFields.map(({ field }) => field),
  };
}

function mergeRecognizedText(
  auxiliaryTexts: readonly string[],
  scalarEvidence: readonly string[],
): string {
  const evidenceText = scalarEvidence.join('\n');
  if (evidenceText.length > MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS) throw invalidOutputError();

  const seenAuxiliaryTexts = new Set<string>();
  const auxiliaryTaskText = auxiliaryTexts
    .map((text) => text.trim())
    .filter((text) => {
      if (text.length === 0) return false;
      const normalized = normalizeEvidenceText(text);
      if (seenAuxiliaryTexts.has(normalized)) return false;
      seenAuxiliaryTexts.add(normalized);
      return true;
    })
    .join('\n');
  if (auxiliaryTaskText.length === 0) return evidenceText;
  if (evidenceText.length === 0) {
    return auxiliaryTaskText.slice(0, MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS).trimEnd();
  }

  const availableAuxiliaryCharacters =
    MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS - evidenceText.length - 1;
  if (availableAuxiliaryCharacters <= 0) return evidenceText;
  const boundedAuxiliaryText = auxiliaryTaskText.slice(0, availableAuxiliaryCharacters).trimEnd();
  return boundedAuxiliaryText.length === 0
    ? evidenceText
    : `${boundedAuxiliaryText}\n${evidenceText}`;
}

type InitiallyDecodedField = Readonly<{
  spec: z.infer<typeof fieldSpecSchema>;
  rawValue: unknown;
  rawEvidence: readonly string[];
  field: z.infer<typeof extractedFieldSchema>;
}>;

function decodeScoreFromResultEvidence(
  scoreSpec: z.infer<typeof fieldSpecSchema>,
  decodedByKey: ReadonlyMap<string, InitiallyDecodedField>,
): z.infer<typeof extractedFieldSchema> | undefined {
  if (
    !scoreSpec.key.endsWith('.score') ||
    (scoreSpec.value.type !== 'number' && scoreSpec.value.type !== 'integer')
  ) {
    return undefined;
  }

  const resultKey = `${scoreSpec.key.slice(0, -'.score'.length)}.result`;
  const result = decodedByKey.get(resultKey);
  if (
    result === undefined ||
    result.spec.value.type !== 'string' ||
    result.spec.value.allowedValues === undefined ||
    result.rawEvidence.length !== 1
  ) {
    return undefined;
  }
  const evidence = result.rawEvidence[0];
  if (evidence === undefined) return undefined;
  const resultZone = normalizeResultZone(evidence);
  if (
    resultZone === undefined ||
    !result.spec.value.allowedValues.includes(resultZone) ||
    result.field.value !== resultZone
  ) {
    return undefined;
  }

  try {
    const value = normalizeAndValidateFieldValue(evidence, scoreSpec);
    if (typeof value !== 'number') return undefined;
    return { key: scoreSpec.key, value, evidence: [evidence] };
  } catch {
    return undefined;
  }
}

function decodeResultFromScoreEvidence(
  resultSpec: z.infer<typeof fieldSpecSchema>,
  decodedByKey: ReadonlyMap<string, InitiallyDecodedField>,
): z.infer<typeof extractedFieldSchema> | undefined {
  if (
    !resultSpec.key.endsWith('.result') ||
    resultSpec.value.type !== 'string' ||
    resultSpec.value.allowedValues === undefined
  ) {
    return undefined;
  }

  const scoreKey = `${resultSpec.key.slice(0, -'.result'.length)}.score`;
  const score = decodedByKey.get(scoreKey);
  if (
    score === undefined ||
    (score.spec.value.type !== 'number' && score.spec.value.type !== 'integer') ||
    score.field.value === null ||
    score.rawEvidence.length !== 1
  ) {
    return undefined;
  }
  const evidence = score.rawEvidence[0];
  if (evidence === undefined) return undefined;
  const resultZone = normalizeResultZone(evidence);
  if (resultZone === undefined || !resultSpec.value.allowedValues.includes(resultZone)) {
    return undefined;
  }
  return { key: resultSpec.key, value: resultZone, evidence: [evidence] };
}

function decodeQuestionnaireIntervalFromTitle(
  spec: z.infer<typeof fieldSpecSchema>,
  documentTitle: readonly string[],
): z.infer<typeof extractedFieldSchema> | undefined {
  if (
    spec.key !== 'questionnaireIntervalMonths' ||
    spec.value.type !== 'integer' ||
    documentTitle.length !== 1
  ) {
    return undefined;
  }
  const title = documentTitle[0];
  if (title === undefined) return undefined;
  const monthValues = new Set<number>();
  const monthPattern =
    /(?<![A-Za-z0-9_.+-])(?<months>0|[1-9]\d{0,2})[\s-]*(?:个\s*)?(?:月龄|月|months?)(?![A-Za-z])/giu;
  for (const match of title.normalize('NFKC').matchAll(monthPattern)) {
    const rawMonths = match.groups?.['months'];
    if (rawMonths !== undefined) monthValues.add(Number(rawMonths));
  }
  if (monthValues.size !== 1) return undefined;
  const months = [...monthValues][0];
  if (months === undefined) return undefined;
  try {
    const value = normalizeAndValidateFieldValue(months, spec);
    if (value === null) return undefined;
    return { key: spec.key, value, evidence: [title] };
  } catch {
    return undefined;
  }
}

function decodeFlatField(
  field: z.infer<typeof fieldSpecSchema>,
  rawValue: unknown,
): z.infer<typeof extractedFieldSchema> {
  const scalar = flatKieScalarSchema.safeParse(rawValue);
  if (!scalar.success) return { key: field.key, value: null, evidence: [] };

  const evidence = decodeFlatEvidence(scalar.data);
  let value: DocumentScalar | null;
  try {
    value = normalizeAndValidateFieldValue(scalar.data, field);
  } catch {
    return { key: field.key, value: null, evidence: [] };
  }
  if (value === null || evidence.length === 0) {
    return { key: field.key, value: null, evidence: [] };
  }
  return { key: field.key, value, evidence: [...evidence] };
}

function decodeFlatEvidence(value: unknown): readonly string[] {
  if (value === null || value === undefined || value === 'null') return [];
  const text = typeof value === 'number' || typeof value === 'boolean' ? String(value) : value;
  const parsed = evidenceTextSchema.safeParse(text);
  return parsed.success ? [parsed.data] : [];
}

function fieldAliases(
  fields: readonly z.infer<typeof fieldSpecSchema>[],
): ReadonlyMap<string, string> {
  const aliases = new Map<string, string>();
  const used = new Set(['document_type', 'document_title']);
  for (const field of fields) {
    const base = semanticFieldAlias(field.key);
    let alias = base;
    let suffix = 2;
    while (used.has(alias)) {
      alias = `${base}_${String(suffix)}`;
      suffix += 1;
    }
    aliases.set(field.key, alias);
    used.add(alias);
  }
  return aliases;
}

function semanticFieldAlias(fieldKey: string): string {
  const withoutDomainNamespace = fieldKey.startsWith('domains.')
    ? fieldKey.slice('domains.'.length)
    : fieldKey;
  return withoutDomainNamespace
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .replace(/\./gu, '_')
    .toLowerCase();
}

function validateExtraction(
  value: unknown,
  request: NormalizedRequest,
): Omit<DocumentParsingResult, 'metadata'> {
  const parsed = structuredExtractionSchema.safeParse(value);
  if (!parsed.success) throw invalidOutputError();
  const extraction = parsed.data;
  const knownDocumentTypes = new Set(request.documentTypes.map(({ id }) => id));
  if (
    extraction.document_type.value !== 'unknown' &&
    !knownDocumentTypes.has(extraction.document_type.value)
  ) {
    throw invalidOutputError();
  }
  validateEvidence(extraction.document_type.evidence, extraction.recognized_text);
  if (
    (extraction.document_type.value === 'unknown' &&
      extraction.document_type.evidence.length !== 0) ||
    (extraction.document_type.value !== 'unknown' && extraction.document_type.evidence.length === 0)
  ) {
    throw invalidOutputError();
  }

  if (extraction.fields.length !== request.fields.length) throw invalidOutputError();
  const fieldByKey = new Map<string, z.infer<typeof extractedFieldSchema>>();
  for (const field of extraction.fields) {
    if (fieldByKey.has(field.key)) throw invalidOutputError();
    fieldByKey.set(field.key, field);
  }

  const fields: Record<string, ParsedDocumentField> = {};
  for (const spec of request.fields) {
    const field = fieldByKey.get(spec.key);
    if (field === undefined) throw invalidOutputError();
    const value = normalizeAndValidateFieldValue(field.value, spec);
    validateEvidence(field.evidence, extraction.recognized_text);
    if (
      (value === null && field.evidence.length !== 0) ||
      (value !== null && field.evidence.length === 0)
    ) {
      throw invalidOutputError();
    }
    fields[spec.key] = Object.freeze({
      value,
      evidence: freezeEvidence(field.evidence, request.source.kind),
    });
  }
  return Object.freeze({
    documentType: Object.freeze({
      value: extraction.document_type.value,
      evidence: freezeEvidence(extraction.document_type.evidence, request.source.kind),
    }),
    recognizedText: extraction.recognized_text,
    fields: Object.freeze(fields),
  });
}

function normalizeAndValidateFieldValue(
  value: DocumentScalar | null,
  spec: z.infer<typeof fieldSpecSchema>,
): DocumentScalar | null {
  const normalized = normalizeWireValue(value, spec.value.type);
  if (normalized === null) return null;
  const valueSpec = spec.value;
  if (valueSpec.type === 'string') {
    const stringValue =
      typeof normalized === 'string'
        ? normalizeStringFieldValue(normalized, valueSpec.allowedValues)
        : normalized;
    if (
      typeof stringValue !== 'string' ||
      stringValue.length === 0 ||
      stringValue.length > valueSpec.maxLength ||
      (valueSpec.allowedValues !== undefined && !valueSpec.allowedValues.includes(stringValue))
    ) {
      throw invalidOutputError();
    }
    return stringValue;
  }
  if (valueSpec.type === 'boolean') {
    if (
      typeof normalized !== 'boolean' ||
      (valueSpec.allowedValues !== undefined && !valueSpec.allowedValues.includes(normalized))
    ) {
      throw invalidOutputError();
    }
    return normalized;
  }
  if (
    typeof normalized !== 'number' ||
    (valueSpec.type === 'integer' && !Number.isInteger(normalized)) ||
    normalized < valueSpec.minimum ||
    normalized > valueSpec.maximum ||
    (valueSpec.allowedValues !== undefined && !valueSpec.allowedValues.includes(normalized))
  ) {
    throw invalidOutputError();
  }
  return normalized;
}

function normalizeWireValue(
  value: DocumentScalar | null,
  expectedType: z.infer<typeof valueSpecSchema>['type'],
): DocumentScalar | null {
  if (value === null || (typeof value === 'string' && value.trim().toLowerCase() === 'null')) {
    return null;
  }
  if ((expectedType === 'number' || expectedType === 'integer') && typeof value === 'string') {
    const normalized = value.normalize('NFKC').trim();
    const monthMatch =
      expectedType === 'integer'
        ? /^(?<months>\d{1,3})\s*(?:个\s*)?月(?:龄)?$/u.exec(normalized)
        : null;
    let numericText = monthMatch?.groups?.['months'] ?? normalized;
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(numericText)) {
      const numericTokens = [
        ...normalized.matchAll(
          /(?<![A-Za-z0-9_.+-])-?(?:0|[1-9]\d*)(?:\.\d+)?(?![A-Za-z0-9_.+-])/gu,
        ),
      ].map(([token]) => token);
      if (numericTokens.length !== 1) throw invalidOutputError();
      const onlyToken = numericTokens[0];
      if (onlyToken === undefined) throw invalidOutputError();
      numericText = onlyToken;
    }
    const parsed = Number(numericText);
    if (!Number.isFinite(parsed)) throw invalidOutputError();
    return parsed;
  }
  if (expectedType === 'boolean' && typeof value === 'string') {
    const normalized = value.normalize('NFKC').trim().toLowerCase();
    if (normalized === 'true' || normalized === '是') return true;
    if (normalized === 'false' || normalized === '否') return false;
  }
  return value;
}

function normalizeStringFieldValue(
  value: string,
  allowedValues: readonly string[] | undefined,
): string {
  const normalized = value.normalize('NFKC').trim();
  if (allowedValues !== undefined) {
    if (allowedValues.includes(normalized)) return normalized;
    const resultZone = normalizeResultZone(normalized);
    if (resultZone !== undefined && allowedValues.includes(resultZone)) return resultZone;
    return normalized;
  }
  return normalizePrintedDate(normalized) ?? normalized;
}

function normalizeResultZone(value: string): string | undefined {
  const searchable = value
    .toLowerCase()
    .replace(/[\s_-]+/gu, ' ')
    .trim();
  const matches: string[] = [];
  if (
    /(?:below(?: the)? cutoff|低于(?:临界值|界值)|转介区|黑区|(?:建议|需要)进一步评估)/iu.test(
      searchable,
    )
  ) {
    matches.push('below_cutoff');
  }
  if (/(?:above(?: the)? cutoff|高于(?:临界值|界值))/iu.test(searchable)) {
    matches.push('above_cutoff');
  }
  if (
    /(?:monitor(?:ing)?(?: zone)?|接近(?:临界值|界值)|监测区|关注区|灰区|需要关注)/iu.test(
      searchable,
    )
  ) {
    matches.push('monitoring');
  }
  if (
    /(?:on schedule|符合(?:该?阶段)?预期|发展(?:合乎进度|符合预期|正常)|合乎进度|正常区)/iu.test(
      searchable,
    )
  ) {
    matches.push('on_schedule');
  }
  return matches.length === 1 ? matches[0] : undefined;
}

function normalizePrintedDate(value: string): string | undefined {
  const match = /^(?<year>\d{4})\s*年\s*(?<month>\d{1,2})\s*月\s*(?<day>\d{1,2})\s*日$/u.exec(
    value,
  );
  if (!match?.groups) return undefined;
  const year = Number(match.groups['year']);
  const month = Number(match.groups['month']);
  const day = Number(match.groups['day']);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function validateEvidence(evidence: readonly string[], recognizedText: string): void {
  const searchableText = normalizeEvidenceText(recognizedText);
  for (const text of evidence) {
    if (!searchableText.includes(normalizeEvidenceText(text))) throw invalidOutputError();
  }
}

function freezeEvidence(
  value: readonly string[],
  sourceKind: NormalizedRequest['source']['kind'],
): readonly DocumentEvidence[] {
  return Object.freeze(
    value.map((text) =>
      Object.freeze({
        text,
        page: sourceKind === 'inline_pdf' ? null : 1,
        bbox: null,
      }),
    ),
  );
}

function normalizeEvidenceText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function containsForbiddenControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (
      codePoint !== undefined &&
      ((codePoint >= 0 && codePoint <= 8) ||
        codePoint === 11 ||
        codePoint === 12 ||
        (codePoint >= 14 && codePoint <= 31) ||
        codePoint === 127)
    ) {
      return true;
    }
  }
  return false;
}

function sourceByteLengthForAccounting(source: DocumentParsingSource): number {
  return source.kind === 'remote_pdf' ? source.byteLength : source.bytes.byteLength;
}

function resolveEndpoint(workspaceId: string | undefined): string {
  return workspaceId === undefined
    ? QWEN_DOCUMENT_OCR_ENDPOINT
    : QWEN_DOCUMENT_OCR_WORKSPACE_ENDPOINT_TEMPLATE.replace('{workspaceId}', workspaceId);
}

function resolveResponsesEndpoint(workspaceId: string | undefined): string {
  return workspaceId === undefined
    ? QWEN_DOCUMENT_OCR_RESPONSES_ENDPOINT
    : QWEN_DOCUMENT_OCR_WORKSPACE_RESPONSES_ENDPOINT_TEMPLATE.replace('{workspaceId}', workspaceId);
}

async function readBoundedResponseBody(response: Response, signal: AbortSignal): Promise<string> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength && /^\d+$/u.test(declaredLength)) {
    const size = Number(declaredLength);
    if (!Number.isSafeInteger(size) || size > MAX_QWEN_DOCUMENT_RESPONSE_BYTES) {
      await cancelResponseBody(response);
      throw invalidOutputError();
    }
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const cancelReader = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancelReader, { once: true });
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const bytes: unknown = chunk.value;
      if (!(bytes instanceof Uint8Array)) throw invalidOutputError();
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_QWEN_DOCUMENT_RESPONSE_BYTES) {
        cancelReader();
        throw invalidOutputError();
      }
      chunks.push(bytes);
    }
  } finally {
    signal.removeEventListener('abort', cancelReader);
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw invalidOutputError();
  }
}

async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Keep fixed, redacted provider errors when cancellation itself fails.
  }
}

function classifyHttpStatus(status: number): ProviderOperationError {
  if (status === 401 || status === 403) {
    return new ProviderOperationError(
      'PROVIDER_AUTHENTICATION_FAILED',
      'Provider authentication failed',
      false,
    );
  }
  if (status === 429) {
    return new ProviderOperationError(
      'PROVIDER_RATE_LIMITED',
      'Provider rate limit exceeded',
      true,
    );
  }
  if (status === 413) return payloadTooLargeError();
  if (status === 408 || status === 504) return timeoutError();
  if (status >= 500 || status === 425) return unavailableError();
  return new ProviderOperationError(
    'PROVIDER_UPSTREAM_REJECTED',
    'Provider rejected the request',
    false,
  );
}

function raceForAbort<T>(
  operation: Promise<T>,
  signal: AbortSignal,
  abortError: () => ProviderOperationError,
): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    void operation.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : unavailableError());
      },
    );
  });
}

function parseUpstreamRequestId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const parsed = identifierSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function neverCompletes(): Promise<never> {
  return new Promise(() => undefined);
}

const defaultQwenDocumentFetch: QwenDocumentOcrFetch = async (input, init) =>
  globalThis.fetch(input, init);

function configurationError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Qwen document provider configuration is invalid',
    false,
  );
}

function inputError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_INPUT_INVALID',
    'Provider request failed input validation',
    false,
  );
}

function payloadTooLargeError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_PAYLOAD_TOO_LARGE',
    'Provider request exceeds the configured limit',
    false,
  );
}

function abortedError(): ProviderOperationError {
  return new ProviderOperationError('PROVIDER_ABORTED', 'Provider operation was aborted', false);
}

function timeoutError(): ProviderOperationError {
  return new ProviderOperationError('PROVIDER_TIMEOUT', 'Provider operation timed out', true);
}

function unavailableError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_UPSTREAM_UNAVAILABLE',
    'Provider is temporarily unavailable',
    true,
  );
}

function invalidOutputError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    'Provider returned an invalid document extraction response',
    true,
  );
}
