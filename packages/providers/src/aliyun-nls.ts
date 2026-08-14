import RPCClient from '@alicloud/pop-core';
import { z } from 'zod';

import {
  MAX_SHORT_SPEECH_BYTES,
  MAX_SHORT_SPEECH_DURATION_MS,
  MAX_TRANSCRIPT_CHARACTERS,
  nlsSuccessResponseSchema,
  speechRequestSchema,
  type SpeechProvider,
  type SpeechRequest,
  type SpeechResult,
} from './media.js';
import {
  ProviderOperationError,
  assertSensitiveDataApproved,
  classifyUpstreamError,
  parseProviderInput,
  runAbortable,
} from './provider-errors.js';

export type AliyunNlsRegion = 'cn-shanghai' | 'cn-beijing' | 'cn-shenzhen';

const nlsEndpoints: Readonly<Record<AliyunNlsRegion, string>> = {
  'cn-shanghai': 'https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/asr',
  'cn-beijing': 'https://nls-gateway-cn-beijing.aliyuncs.com/stream/v1/asr',
  'cn-shenzhen': 'https://nls-gateway-cn-shenzhen.aliyuncs.com/stream/v1/asr',
};

const tokenResponseSchema = z
  .object({
    Token: z
      .object({
        Id: z.string().min(1).max(8_192),
        ExpireTime: z.number().int().positive(),
      })
      .strip(),
    RequestId: z.string().max(256).optional(),
  })
  .strip();

const nlsResponseEnvelopeSchema = z
  .object({
    status: z.number().int(),
    message: z.string().max(2_048).optional(),
    result: z.string().max(MAX_TRANSCRIPT_CHARACTERS).optional(),
    task_id: z.string().max(256).optional(),
  })
  .strip();

const speechProviderOptionsSchema = z
  .object({
    appKey: z.string().min(1).max(256),
    region: z.enum(['cn-shanghai', 'cn-beijing', 'cn-shenzhen']),
    retention: z.string().min(1).max(256),
    approvedForSensitiveData: z.boolean(),
  })
  .strict();

export type AliyunNlsToken = Readonly<{
  value: string;
  expiresAtEpochSeconds: number;
}>;

export interface AliyunNlsTokenSource {
  readonly getToken: (signal: AbortSignal) => Promise<AliyunNlsToken>;
  readonly invalidate: (rejectedToken: string) => void;
}

export interface AliyunNlsTokenTransport {
  readonly createToken: (signal: AbortSignal) => Promise<unknown>;
}

export interface AliyunNlsPopClient {
  readonly request: (action: string, params: object, options?: object) => Promise<unknown>;
}

export type AliyunNlsPopTokenTransportOptions = Readonly<{
  accessKeyId: string;
  accessKeySecret: string;
  securityToken?: string;
  requestTimeoutMs?: number;
  client?: AliyunNlsPopClient;
}>;

export class AliyunNlsPopTokenTransport implements AliyunNlsTokenTransport {
  readonly #client: AliyunNlsPopClient;
  readonly #requestTimeoutMs: number;

  constructor(options: AliyunNlsPopTokenTransportOptions) {
    const accessKeyId = nonEmptySecret(options.accessKeyId, 'accessKeyId');
    const accessKeySecret = nonEmptySecret(options.accessKeySecret, 'accessKeySecret');
    this.#requestTimeoutMs = boundedInteger(
      options.requestTimeoutMs ?? 5_000,
      100,
      30_000,
      'requestTimeoutMs',
    );

    this.#client =
      options.client ??
      new RPCClient({
        endpoint: 'https://nls-meta.cn-shanghai.aliyuncs.com',
        apiVersion: '2019-02-28',
        accessKeyId,
        accessKeySecret,
        ...(options.securityToken ? { securityToken: options.securityToken } : {}),
      });
  }

  async createToken(signal: AbortSignal): Promise<unknown> {
    if (signal.aborted) throw timeoutError();
    return this.#client.request(
      'CreateToken',
      {},
      {
        method: 'POST',
        connectTimeout: this.#requestTimeoutMs,
        readTimeout: this.#requestTimeoutMs,
      },
    );
  }
}

export type AliyunNlsTokenProviderOptions = Readonly<{
  transport: AliyunNlsTokenTransport;
  refreshBeforeExpirySeconds?: number;
  refreshTimeoutMs?: number;
  now?: () => number;
}>;

export class AliyunNlsTokenProvider implements AliyunNlsTokenSource {
  readonly #transport: AliyunNlsTokenTransport;
  readonly #refreshBeforeExpirySeconds: number;
  readonly #refreshTimeoutMs: number;
  readonly #now: () => number;
  #cached: AliyunNlsToken | undefined;
  #refreshing: Promise<AliyunNlsToken> | undefined;

  constructor(options: AliyunNlsTokenProviderOptions) {
    this.#transport = options.transport;
    this.#refreshBeforeExpirySeconds = boundedInteger(
      options.refreshBeforeExpirySeconds ?? 300,
      0,
      3_600,
      'refreshBeforeExpirySeconds',
    );
    this.#refreshTimeoutMs = boundedInteger(
      options.refreshTimeoutMs ?? 30_000,
      100,
      30_000,
      'refreshTimeoutMs',
    );
    this.#now = options.now ?? Date.now;
  }

  async getToken(signal: AbortSignal): Promise<AliyunNlsToken> {
    if (signal.aborted) throw timeoutError();
    const nowSeconds = Math.floor(this.#now() / 1_000);
    if (
      this.#cached &&
      this.#cached.expiresAtEpochSeconds - this.#refreshBeforeExpirySeconds > nowSeconds
    ) {
      return this.#cached;
    }

    const refresh = this.#refreshing ?? this.#startRefresh();
    return waitForSignal(refresh, signal);
  }

  invalidate(rejectedToken: string): void {
    if (this.#cached?.value === rejectedToken) {
      this.#cached = undefined;
    }
  }

  #startRefresh(): Promise<AliyunNlsToken> {
    const refresh = this.#loadToken();
    this.#refreshing = refresh;
    const clear = (): void => {
      if (this.#refreshing === refresh) this.#refreshing = undefined;
    };
    void refresh.then(clear, clear);
    return refresh;
  }

  async #loadToken(): Promise<AliyunNlsToken> {
    return runAbortable(this.#refreshTimeoutMs, async (signal) => {
      let raw: unknown;
      try {
        raw = await this.#transport.createToken(signal);
      } catch (error) {
        if (signal.aborted) throw timeoutError();
        throw classifyUpstreamError(error);
      }
      if (signal.aborted) throw timeoutError();

      const nowSeconds = Math.floor(this.#now() / 1_000);
      const parsed = tokenResponseSchema.safeParse(raw);
      if (!parsed.success || parsed.data.Token.ExpireTime <= nowSeconds) {
        throw new ProviderOperationError(
          'PROVIDER_INVALID_OUTPUT',
          'Provider returned an invalid token response',
          true,
        );
      }

      const token = {
        value: parsed.data.Token.Id,
        expiresAtEpochSeconds: parsed.data.Token.ExpireTime,
      } as const;
      this.#cached = token;
      return token;
    });
  }
}

export type AliyunNlsHttpResponse = Readonly<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export type AliyunNlsHttpClient = (
  url: string,
  init: Readonly<{
    method: 'POST';
    headers: Readonly<Record<string, string>>;
    body: Uint8Array;
    signal: AbortSignal;
  }>,
) => Promise<AliyunNlsHttpResponse>;

export type AliyunNlsSpeechProviderOptions = Readonly<{
  appKey: string;
  region: AliyunNlsRegion;
  retention: string;
  approvedForSensitiveData: boolean;
  tokenProvider: AliyunNlsTokenSource;
  httpClient?: AliyunNlsHttpClient;
  now?: () => number;
}>;

export class AliyunNlsSpeechProvider implements SpeechProvider {
  readonly provider = 'aliyun-nls';
  readonly approvedForSensitiveData: boolean;
  readonly #appKey: string;
  readonly #region: AliyunNlsRegion;
  readonly #retention: string;
  readonly #tokenProvider: AliyunNlsTokenSource;
  readonly #httpClient: AliyunNlsHttpClient;
  readonly #now: () => number;

  constructor(options: AliyunNlsSpeechProviderOptions) {
    const parsed = parseProviderInput(speechProviderOptionsSchema, {
      appKey: options.appKey,
      region: options.region,
      retention: options.retention,
      approvedForSensitiveData: options.approvedForSensitiveData,
    });
    this.#appKey = parsed.appKey;
    this.#region = parsed.region;
    this.#retention = parsed.retention;
    this.approvedForSensitiveData = parsed.approvedForSensitiveData;
    this.#tokenProvider = options.tokenProvider;
    this.#httpClient = options.httpClient ?? defaultNlsHttpClient;
    this.#now = options.now ?? Date.now;
  }

  async transcribe(request: SpeechRequest): Promise<SpeechResult> {
    const parsed = parseProviderInput(speechRequestSchema, request);
    assertSensitiveDataApproved(parsed.classification, this.approvedForSensitiveData);
    if (parsed.audio.byteLength > MAX_SHORT_SPEECH_BYTES) {
      throw new ProviderOperationError(
        'PROVIDER_PAYLOAD_TOO_LARGE',
        'Speech payload exceeds the provider limit',
        false,
      );
    }
    if (parsed.durationMs > MAX_SHORT_SPEECH_DURATION_MS) {
      throw new ProviderOperationError(
        'PROVIDER_DURATION_EXCEEDED',
        'Speech duration exceeds the provider limit',
        false,
      );
    }
    assertSpeechMagic(parsed.audio, parsed.format);

    const startedAt = this.#now();
    return runAbortable(parsed.timeoutMs, async (signal) => {
      let token = await this.#tokenProvider.getToken(signal);
      let response = await this.#recognize(parsed, token.value, signal);

      if (isNlsAuthenticationFailure(response)) {
        this.#tokenProvider.invalidate(token.value);
        token = await this.#tokenProvider.getToken(signal);
        response = await this.#recognize(parsed, token.value, signal);
      }

      if (!response.httpOk) throw classifyHttpStatus(response.httpStatus);
      const success = nlsSuccessResponseSchema.safeParse(response.payload);
      if (!success.success) {
        const envelope = nlsResponseEnvelopeSchema.safeParse(response.payload);
        if (envelope.success && envelope.data.status !== 20_000_000) {
          throw classifyNlsStatus(envelope.data.status);
        }
        throw new ProviderOperationError(
          'PROVIDER_INVALID_OUTPUT',
          'Provider returned an invalid speech response',
          true,
        );
      }

      return {
        transcript: success.data.result,
        metadata: {
          provider: this.provider,
          model: 'nls-short-sentence',
          version: 'stream-v1',
          region: this.#region,
          retention: this.#retention,
          latencyMs: Math.max(0, this.#now() - startedAt),
          inputUnits: parsed.audio.byteLength,
          correlationId: parsed.correlationId,
          ...(success.data.task_id ? { upstreamRequestId: success.data.task_id } : {}),
        },
      };
    });
  }

  async #recognize(
    request: z.infer<typeof speechRequestSchema>,
    token: string,
    signal: AbortSignal,
  ): Promise<Readonly<{ httpOk: boolean; httpStatus: number; payload: unknown }>> {
    const url = new URL(nlsEndpoints[this.#region]);
    url.searchParams.set('appkey', this.#appKey);
    url.searchParams.set('format', request.format);
    url.searchParams.set('sample_rate', String(request.sampleRate));
    url.searchParams.set(
      'enable_punctuation_prediction',
      String(request.enablePunctuation ?? true),
    );
    url.searchParams.set(
      'enable_inverse_text_normalization',
      String(request.enableInverseTextNormalization ?? true),
    );

    try {
      const response = await this.#httpClient(url.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'x-nls-token': token,
        },
        body: request.audio,
        signal,
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        if (!response.ok) {
          return { httpOk: false, httpStatus: response.status, payload: undefined };
        }
        throw new ProviderOperationError(
          'PROVIDER_INVALID_OUTPUT',
          'Provider returned an invalid speech response',
          true,
        );
      }
      return { httpOk: response.ok, httpStatus: response.status, payload };
    } catch (error) {
      if (signal.aborted) throw timeoutError();
      throw classifyUpstreamError(error);
    }
  }
}

const defaultNlsHttpClient: AliyunNlsHttpClient = async (url, init) =>
  fetch(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    signal: init.signal,
  });

function isNlsAuthenticationFailure(
  response: Readonly<{ httpStatus: number; payload: unknown }>,
): boolean {
  if (response.httpStatus === 401 || response.httpStatus === 403) return true;
  const envelope = nlsResponseEnvelopeSchema.safeParse(response.payload);
  return envelope.success && [403, 40_000_001].includes(envelope.data.status);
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
  if (status >= 500 || status === 408 || status === 425) {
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

function classifyNlsStatus(status: number): ProviderOperationError {
  if (status === 403 || status === 40_000_001) {
    return new ProviderOperationError(
      'PROVIDER_AUTHENTICATION_FAILED',
      'Provider authentication failed',
      false,
    );
  }
  if (status === 40_000_005) {
    return new ProviderOperationError(
      'PROVIDER_RATE_LIMITED',
      'Provider rate limit exceeded',
      true,
    );
  }
  if (status >= 50_000_000) {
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

async function waitForSignal<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw timeoutError();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(timeoutError());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([operation, aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function assertSpeechMagic(audio: Uint8Array, format: 'pcm' | 'wav' | 'mp3'): void {
  if (format === 'pcm') return;
  const valid =
    format === 'wav'
      ? matchesBytes(audio, 0, [0x52, 0x49, 0x46, 0x46]) &&
        matchesBytes(audio, 8, [0x57, 0x41, 0x56, 0x45])
      : matchesBytes(audio, 0, [0x49, 0x44, 0x33]) ||
        (audio[0] === 0xff && audio[1] !== undefined && (audio[1] & 0xe0) === 0xe0);
  if (!valid) {
    throw new ProviderOperationError(
      'PROVIDER_INPUT_INVALID',
      'Speech payload does not match its declared format',
      false,
    );
  }
}

function matchesBytes(value: Uint8Array, offset: number, expected: readonly number[]): boolean {
  return expected.every((byte, index) => value[offset + index] === byte);
}

function timeoutError(): ProviderOperationError {
  return new ProviderOperationError('PROVIDER_TIMEOUT', 'Provider operation timed out', true);
}

function boundedInteger(value: number, minimum: number, maximum: number, field: string): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new ProviderOperationError(
      'PROVIDER_CONFIGURATION_INVALID',
      `${field} is outside the supported range`,
      false,
    );
  }
  return value;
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
