import OcrApiPackage, { RecognizeGeneralRequest } from '@alicloud/ocr-api20210707';
import { Readable } from 'node:stream';
import { z } from 'zod';

import {
  MAX_OCR_DATA_CHARACTERS,
  MAX_OCR_IMAGE_BYTES,
  aliyunOcrDataSchema,
  ocrRequestSchema,
  type OcrProvider,
  type OcrProviderCapabilities,
  type OcrRequest,
  type OcrResult,
} from './media.js';
import {
  ProviderOperationError,
  assertSensitiveDataApproved,
  classifyUpstreamError,
  parseProviderInput,
  runAbortable,
} from './provider-errors.js';

const OCR_REGION = 'cn-hangzhou';
const OCR_VERSION = '2021-07-07';

export const ALIYUN_OCR_ENDPOINTS = [
  'ocr-api.cn-hangzhou.aliyuncs.com',
  'ocr-api-vpc.cn-hangzhou.aliyuncs.com',
] as const;
export type AliyunOcrEndpoint = (typeof ALIYUN_OCR_ENDPOINTS)[number];
export const DEFAULT_ALIYUN_OCR_ENDPOINT: AliyunOcrEndpoint = ALIYUN_OCR_ENDPOINTS[0];
const ALIYUN_OCR_SUPPORTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/bmp'] as const;
export const ALIYUN_OCR_CAPABILITIES: OcrProviderCapabilities = Object.freeze({
  execution: 'cloud',
  supportedMimeTypes: Object.freeze([...ALIYUN_OCR_SUPPORTED_MIME_TYPES]),
  maxInputBytes: MAX_OCR_IMAGE_BYTES,
  maxPages: 1,
  coordinateSpace: 'pixel-top-left',
  requiresCredentials: true,
  sourceLeavesDevice: true,
});

const ocrProviderOptionsSchema = z
  .object({
    retention: z.string().min(1).max(256),
    approvedForSensitiveData: z.boolean(),
  })
  .strict();

const ocrSdkResponseSchema = z
  .object({
    statusCode: z.number().int().optional(),
    body: z
      .object({
        code: z.string().max(256),
        data: z.string().max(MAX_OCR_DATA_CHARACTERS).optional(),
        message: z.string().max(2_048).optional(),
        requestId: z.string().max(256).optional(),
      })
      .strip(),
  })
  .strip();

export type AliyunOcrSdkClientOptions = Readonly<{
  accessKeyId: string;
  accessKeySecret: string;
  securityToken?: string;
  endpoint?: string;
}>;

export interface AliyunOcrClient {
  readonly recognizeGeneral: (
    request: Readonly<{
      image: Uint8Array;
      timeoutMs: number;
      signal: AbortSignal;
    }>,
  ) => Promise<unknown>;
}

type RawOcrSdkClient = Readonly<{
  recognizeGeneralWithOptions(request: RecognizeGeneralRequest, runtime: unknown): Promise<unknown>;
}>;

type RawOcrSdkClientConstructor = new (
  config: Readonly<Record<string, unknown>>,
) => RawOcrSdkClient;

export class AliyunOcrSdkClient implements AliyunOcrClient {
  readonly endpoint: AliyunOcrEndpoint;
  readonly #client: RawOcrSdkClient;

  constructor(options: AliyunOcrSdkClientOptions) {
    const accessKeyId = nonEmptySecret(options.accessKeyId, 'accessKeyId');
    const accessKeySecret = nonEmptySecret(options.accessKeySecret, 'accessKeySecret');
    this.endpoint = parseOcrEndpoint(options.endpoint ?? DEFAULT_ALIYUN_OCR_ENDPOINT);
    const packageValue: unknown = OcrApiPackage;
    const candidate = resolveOcrClientConstructor(packageValue);
    if (typeof candidate !== 'function') {
      throw new ProviderOperationError(
        'PROVIDER_CONFIGURATION_INVALID',
        'Aliyun OCR SDK could not be initialized',
        false,
      );
    }
    const Client = candidate as RawOcrSdkClientConstructor;
    this.#client = new Client({
      accessKeyId,
      accessKeySecret,
      ...(options.securityToken ? { securityToken: options.securityToken } : {}),
      endpoint: this.endpoint,
      regionId: OCR_REGION,
      protocol: 'https',
    });
  }

  async recognizeGeneral(
    request: Readonly<{
      image: Uint8Array;
      timeoutMs: number;
      signal: AbortSignal;
    }>,
  ): Promise<unknown> {
    const body = Readable.from([Buffer.from(request.image)]);
    const abort = (): void => {
      body.destroy(timeoutError());
    };
    request.signal.addEventListener('abort', abort, { once: true });
    try {
      if (request.signal.aborted) throw timeoutError();
      return await this.#client.recognizeGeneralWithOptions(new RecognizeGeneralRequest({ body }), {
        autoretry: false,
        maxAttempts: 1,
        connectTimeout: request.timeoutMs,
        readTimeout: request.timeoutMs,
      });
    } finally {
      request.signal.removeEventListener('abort', abort);
      body.destroy();
    }
  }
}

function resolveOcrClientConstructor(packageValue: unknown): unknown {
  if (typeof packageValue === 'function') return packageValue;
  if (typeof packageValue !== 'object' || packageValue === null) return undefined;
  const firstDefault: unknown = Reflect.get(packageValue, 'default');
  if (typeof firstDefault === 'function') return firstDefault;
  if (typeof firstDefault !== 'object' || firstDefault === null) return undefined;
  const secondDefault: unknown = Reflect.get(firstDefault, 'default');
  return secondDefault;
}

export type AliyunOcrProviderOptions = Readonly<{
  retention: string;
  approvedForSensitiveData: boolean;
  client: AliyunOcrClient;
  now?: () => number;
}>;

export class AliyunOcrProvider implements OcrProvider {
  readonly provider = 'aliyun-ocr';
  readonly approvedForSensitiveData: boolean;
  readonly capabilities = ALIYUN_OCR_CAPABILITIES;
  readonly #retention: string;
  readonly #client: AliyunOcrClient;
  readonly #now: () => number;

  constructor(options: AliyunOcrProviderOptions) {
    const parsed = parseProviderInput(ocrProviderOptionsSchema, {
      retention: options.retention,
      approvedForSensitiveData: options.approvedForSensitiveData,
    });
    this.#retention = parsed.retention;
    this.approvedForSensitiveData = parsed.approvedForSensitiveData;
    this.#client = options.client;
    this.#now = options.now ?? Date.now;
  }

  async recognize(request: OcrRequest): Promise<OcrResult> {
    const parsed = parseProviderInput(ocrRequestSchema, request);
    assertSensitiveDataApproved(parsed.classification, this.approvedForSensitiveData);
    if (parsed.image.byteLength > MAX_OCR_IMAGE_BYTES) {
      throw new ProviderOperationError(
        'PROVIDER_PAYLOAD_TOO_LARGE',
        'OCR payload exceeds the provider limit',
        false,
      );
    }
    if (!isAliyunOcrMimeType(parsed.mimeType)) {
      throw new ProviderOperationError(
        'PROVIDER_CAPABILITY_UNAVAILABLE',
        'Selected OCR provider does not support this media type',
        false,
      );
    }
    assertImageMagic(parsed.image, parsed.mimeType);

    const startedAt = this.#now();
    return runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        let raw: unknown;
        try {
          raw = await this.#client.recognizeGeneral({
            image: parsed.image,
            timeoutMs: parsed.timeoutMs,
            signal,
          });
        } catch (error) {
          if (signal.aborted) throw timeoutError();
          throw classifyUpstreamError(error);
        }

        const response = ocrSdkResponseSchema.safeParse(raw);
        if (!response.success) {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Provider returned an invalid OCR response',
            true,
          );
        }
        if (response.data.statusCode !== undefined && response.data.statusCode !== 200) {
          throw classifyOcrFailure(response.data.statusCode, response.data.body.code);
        }
        if (response.data.body.code !== '200') {
          throw classifyOcrFailure(response.data.statusCode, response.data.body.code);
        }
        if (response.data.body.data === undefined) {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Provider returned an invalid OCR response',
            true,
          );
        }

        let decoded: unknown;
        try {
          decoded = JSON.parse(response.data.body.data) as unknown;
        } catch {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Provider returned an invalid OCR response',
            true,
          );
        }
        const data = aliyunOcrDataSchema.safeParse(decoded);
        if (!data.success) {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Provider returned an invalid OCR response',
            true,
          );
        }

        return {
          text: data.data.content,
          words: (data.data.prism_wordsInfo ?? []).map((word) => ({
            text: word.word,
            polygon: word.pos ?? [],
            ...(word.prob === undefined ? {} : { confidence: word.prob }),
          })),
          metadata: {
            provider: this.provider,
            model: 'recognize-general',
            version: OCR_VERSION,
            region: OCR_REGION,
            retention: this.#retention,
            latencyMs: Math.max(0, this.#now() - startedAt),
            inputUnits: parsed.image.byteLength,
            correlationId: parsed.correlationId,
            ...(response.data.body.requestId
              ? { upstreamRequestId: response.data.body.requestId }
              : {}),
          },
        };
      },
      parsed.signal,
    );
  }
}

function isAliyunOcrMimeType(
  value: OcrRequest['mimeType'],
): value is (typeof ALIYUN_OCR_SUPPORTED_MIME_TYPES)[number] {
  return ALIYUN_OCR_SUPPORTED_MIME_TYPES.some((candidate) => candidate === value);
}

function classifyOcrFailure(status: number | undefined, code: string): ProviderOperationError {
  const normalized = code.toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    normalized.includes('invalidaccesskey') ||
    normalized.includes('signature')
  ) {
    return new ProviderOperationError(
      'PROVIDER_AUTHENTICATION_FAILED',
      'Provider authentication failed',
      false,
    );
  }
  if (status === 429 || normalized.includes('throttl') || normalized.includes('ratelimit')) {
    return new ProviderOperationError(
      'PROVIDER_RATE_LIMITED',
      'Provider rate limit exceeded',
      true,
    );
  }
  if (status === undefined || status >= 500 || normalized.includes('internalerror')) {
    return new ProviderOperationError(
      'PROVIDER_UPSTREAM_UNAVAILABLE',
      'Provider is temporarily unavailable',
      true,
    );
  }
  return new ProviderOperationError(
    'PROVIDER_UPSTREAM_REJECTED',
    'Provider rejected the request',
    false,
  );
}

function parseOcrEndpoint(value: unknown): AliyunOcrEndpoint {
  if (value === ALIYUN_OCR_ENDPOINTS[0] || value === ALIYUN_OCR_ENDPOINTS[1]) return value;
  throw new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Aliyun OCR endpoint is not approved',
    false,
  );
}

function assertImageMagic(
  image: Uint8Array,
  mimeType: 'image/jpeg' | 'image/png' | 'image/bmp',
): void {
  const valid =
    mimeType === 'image/jpeg'
      ? matchesBytes(image, [0xff, 0xd8])
      : mimeType === 'image/png'
        ? matchesBytes(image, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        : matchesBytes(image, [0x42, 0x4d]);
  if (!valid) {
    throw new ProviderOperationError(
      'PROVIDER_INPUT_INVALID',
      'OCR payload does not match its declared format',
      false,
    );
  }
}

function matchesBytes(value: Uint8Array, expected: readonly number[]): boolean {
  return expected.every((byte, index) => value[index] === byte);
}

function timeoutError(): ProviderOperationError {
  return new ProviderOperationError('PROVIDER_TIMEOUT', 'Provider operation timed out', true);
}

function nonEmptySecret(value: string, field: string): string {
  if (value.trim().length === 0) {
    throw new ProviderOperationError(
      'PROVIDER_CONFIGURATION_INVALID',
      `${field} is required`,
      false,
    );
  }
  return value;
}
