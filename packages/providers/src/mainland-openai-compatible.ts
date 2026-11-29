import { z } from 'zod';

import type {
  GenerationProvider,
  GenerationProviderDescriptor,
  GenerationRequest,
  GenerationResult,
} from './index.js';
import { buildOpenAIResponsesStrictJsonSchema } from './openai-responses.js';
import { ProviderOperationError } from './provider-errors.js';
import { readQwenConclusionStream } from './qwen-conclusion-stream.js';

export const MAINLAND_MODEL_PROVIDER_IDS = ['minimax', 'qwen', 'glm', 'kimi'] as const;
export type MainlandModelProviderId = (typeof MAINLAND_MODEL_PROVIDER_IDS)[number];

export const MINIMAX_CHAT_COMPLETIONS_ENDPOINT =
  'https://api.minimax.cn/v1/chat/completions' as const;
export const QWEN_CHAT_COMPLETIONS_ENDPOINT =
  'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions' as const;
export const GLM_CHAT_COMPLETIONS_ENDPOINT =
  'https://open.bigmodel.cn/api/paas/v4/chat/completions' as const;
export const KIMI_CHAT_COMPLETIONS_ENDPOINT =
  'https://api.moonshot.cn/v1/chat/completions' as const;

export const LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID =
  'local-alpha-mainland-provider-admin-v1' as const;
export const MAINLAND_PROVIDER_SYNTHETIC_APPROVAL_POLICY_ID =
  'mainland-openai-compatible-synthetic-only-v1' as const;
export const MAX_MAINLAND_CHAT_COMPLETIONS_REQUEST_BYTES = 512 * 1_024;
export const MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES = 256 * 1_024;

export type MainlandModelProviderCatalogEntry = Readonly<{
  providerId: MainlandModelProviderId;
  displayName: string;
  endpoint: string;
  defaultModel: string;
  region: string;
  workspaceEndpointTemplate?: string;
}>;

export const MAINLAND_MODEL_PROVIDER_CATALOG = Object.freeze({
  minimax: Object.freeze({
    providerId: 'minimax',
    displayName: 'MiniMax',
    endpoint: MINIMAX_CHAT_COMPLETIONS_ENDPOINT,
    defaultModel: 'MiniMax-M3',
    region: 'cn-mainland-endpoint',
  }),
  qwen: Object.freeze({
    providerId: 'qwen',
    displayName: 'Qwen',
    endpoint: QWEN_CHAT_COMPLETIONS_ENDPOINT,
    workspaceEndpointTemplate:
      'https://{workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
    defaultModel: 'qwen3.7-plus',
    region: 'cn-beijing',
  }),
  glm: Object.freeze({
    providerId: 'glm',
    displayName: 'GLM',
    endpoint: GLM_CHAT_COMPLETIONS_ENDPOINT,
    defaultModel: 'glm-5.2',
    region: 'cn-mainland-endpoint',
  }),
  kimi: Object.freeze({
    providerId: 'kimi',
    displayName: 'Kimi',
    endpoint: KIMI_CHAT_COMPLETIONS_ENDPOINT,
    defaultModel: 'kimi-k3',
    region: 'cn-mainland-endpoint',
  }),
} satisfies Readonly<Record<MainlandModelProviderId, MainlandModelProviderCatalogEntry>>);

export type MainlandProviderFamilySensitiveAlphaDataHandling = Readonly<{
  mode: 'family_sensitive_alpha';
  reviewedApprovalId: typeof LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID;
  region: string;
  retention: 'none' | 'contractual';
}>;

export type MainlandOpenAICompatibleRequestInit = Readonly<{
  method: 'POST';
  headers: Readonly<Record<string, string>>;
  body: string;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

/** Test seam only. Runtime composition should omit this and use platform fetch. */
export type MainlandOpenAICompatibleFetch = (
  input: string,
  init: MainlandOpenAICompatibleRequestInit,
) => Promise<Response>;

type MainlandProviderBaseOptions = Readonly<{
  apiKey: string;
  model?: string;
  dataHandling?: MainlandProviderFamilySensitiveAlphaDataHandling;
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: MainlandOpenAICompatibleFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

export type MainlandOpenAICompatibleGenerationProviderOptions = MainlandProviderBaseOptions &
  (
    | Readonly<{
        providerId: 'qwen';
        qwenWorkspaceId?: string;
        /** Enabled only for the synthetic capability test or its verified binding. */
        qwenConclusionPreview?: true;
      }>
    | Readonly<{
        providerId: Exclude<MainlandModelProviderId, 'qwen'>;
        qwenWorkspaceId?: never;
        qwenConclusionPreview?: never;
      }>
  );

const apiKeySchema = z
  .string()
  .min(1)
  .max(8_192)
  .refine((value) => value.trim() === value && /^[\x21-\x7E]+$/u.test(value));
const modelSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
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
const schemaNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/u);
const dataHandlingSchema = z
  .object({
    mode: z.literal('family_sensitive_alpha'),
    reviewedApprovalId: z.literal(LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID),
    region: z.string().min(1).max(128),
    retention: z.enum(['none', 'contractual']),
  })
  .strict();
const optionsSchema = z
  .object({
    providerId: z.enum(MAINLAND_MODEL_PROVIDER_IDS),
    apiKey: apiKeySchema,
    model: modelSchema.optional(),
    qwenWorkspaceId: workspaceIdSchema.optional(),
    qwenConclusionPreview: z.literal(true).optional(),
    dataHandling: dataHandlingSchema.optional(),
    testOnlyFetch: z
      .custom<MainlandOpenAICompatibleFetch>((value) => typeof value === 'function')
      .optional(),
    testOnlyNow: z.custom<() => number>((value) => typeof value === 'function').optional(),
  })
  .strict();

const usageSchema = z
  .object({
    prompt_tokens: z.number().int().nonnegative().optional(),
    completion_tokens: z.number().int().nonnegative().optional(),
    total_tokens: z.number().int().nonnegative().optional(),
  })
  .strip();
const responseEnvelopeSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            finish_reason: z.string().min(1).max(128).nullable().optional(),
            message: z
              .object({
                content: z.string().min(1).max(MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES),
              })
              .strip(),
          })
          .strip(),
      )
      .min(1)
      .max(16),
  })
  .strip();

const DEFAULT_SCHEMA_NAME = 'structured_response';
const DEFAULT_SCHEMA_VERSION = '1';
const DEFAULT_PROMPT_TEMPLATE_VERSION = '1';
const DEFAULT_MAX_OUTPUT_TOKENS = 1_024;
const MINIMAX_FORMAT_REPAIR_INSTRUCTION = [
  'The preceding attempt was rejected by the local JSON parser and has not been accepted.',
  'Regenerate the answer once from the original input and context.',
  'Return exactly one raw JSON object that conforms to the supplied JSON Schema.',
  'Do not omit required nullable fields: use null for an empty nullable string and [] for an empty array.',
  'Do not add properties, Markdown fences, reasoning, commentary, or text outside the JSON object.',
].join(' ');

type NormalizedGenerationRequest<T> = Readonly<{
  schema: z.ZodType<T>;
  systemInstructions: string;
  userInput: string;
  context: Readonly<Record<string, unknown>>;
  correlationId: string;
  requestId: string;
  schemaName: string;
  schemaVersion: string;
  promptTemplateVersion: string;
  timeoutMs: number;
  maxOutputTokens: number;
  signal?: AbortSignal;
}>;

type AbortKind = 'external' | 'timeout';

export class MainlandOpenAICompatibleGenerationProvider implements GenerationProvider {
  readonly provider: MainlandModelProviderId;
  readonly approvedForSensitiveData: boolean;
  readonly descriptor: GenerationProviderDescriptor;
  readonly endpoint: string;
  readonly supportsConclusionPreview: boolean;
  readonly #apiKey: string;
  readonly #model: string;
  readonly #region: string;
  readonly #retention: string;
  readonly #fetch: MainlandOpenAICompatibleFetch;
  readonly #now: () => number;

  constructor(options: MainlandOpenAICompatibleGenerationProviderOptions) {
    const parsed = optionsSchema.safeParse(options);
    if (!parsed.success) throw configurationError();
    if (
      parsed.data.providerId !== 'qwen' &&
      (parsed.data.qwenWorkspaceId !== undefined || parsed.data.qwenConclusionPreview)
    ) {
      throw configurationError();
    }

    const catalogEntry = MAINLAND_MODEL_PROVIDER_CATALOG[parsed.data.providerId];
    if (
      (parsed.data.model !== undefined && parsed.data.model !== catalogEntry.defaultModel) ||
      (parsed.data.dataHandling !== undefined &&
        parsed.data.dataHandling.region !== catalogEntry.region)
    ) {
      throw configurationError();
    }

    this.provider = parsed.data.providerId;
    this.supportsConclusionPreview = parsed.data.qwenConclusionPreview === true;
    this.#apiKey = parsed.data.apiKey;
    this.#model = parsed.data.model ?? catalogEntry.defaultModel;
    this.#region = parsed.data.dataHandling?.region ?? catalogEntry.region;
    this.#retention = parsed.data.dataHandling?.retention ?? 'provider_default';
    this.approvedForSensitiveData = parsed.data.dataHandling !== undefined;
    this.endpoint = resolveEndpoint(parsed.data.providerId, parsed.data.qwenWorkspaceId);
    this.descriptor = Object.freeze({
      provider: this.provider,
      model: this.#model,
      modelVersion: this.#model,
      region: this.#region,
      retention: this.#retention,
      approvalPolicyId: this.approvedForSensitiveData
        ? LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID
        : MAINLAND_PROVIDER_SYNTHETIC_APPROVAL_POLICY_ID,
    });
    this.#fetch = parsed.data.testOnlyFetch ?? defaultMainlandFetch;
    this.#now = parsed.data.testOnlyNow ?? Date.now;
  }

  async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
    if (request.classification === 'family_sensitive') {
      if (!this.approvedForSensitiveData) {
        throw new ProviderOperationError(
          'PROVIDER_REGION_NOT_APPROVED',
          'Provider is not approved for family-sensitive data',
          false,
        );
      }
    } else if (request.classification !== 'synthetic') {
      throw inputError();
    }

    const normalized = normalizeRequest(request);
    const candidateHook =
      this.supportsConclusionPreview &&
      normalized.schemaName === 'read_only_generation_output' &&
      normalized.schemaVersion === '1'
        ? request.onConclusionCandidate
        : undefined;
    const jsonSchema = buildOpenAIResponsesStrictJsonSchema(normalized.schema);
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
      const perform = async (
        candidate: NormalizedGenerationRequest<T>,
      ): Promise<GenerationResult<T>> =>
        await raceForAbort(
          this.#performRequest(
            candidate,
            serializeRequestBody(
              candidate,
              this.provider,
              this.#model,
              jsonSchema,
              !!candidateHook,
            ),
            controller.signal,
            startedAt,
            candidateHook,
          ),
          controller.signal,
          () => (abortKind === 'external' ? abortedError() : timeoutError()),
        );
      try {
        return await perform(normalized);
      } catch (error) {
        if (
          this.provider !== 'minimax' ||
          !(error instanceof MainlandInvalidOutputError) ||
          !error.promptRepairable ||
          controller.signal.aborted
        ) {
          throw error;
        }
        return await perform({
          ...normalized,
          systemInstructions: `${normalized.systemInstructions}\n\n${MINIMAX_FORMAT_REPAIR_INSTRUCTION}`,
        });
      }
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

  async #performRequest<T>(
    request: NormalizedGenerationRequest<T>,
    body: string,
    signal: AbortSignal,
    startedAt: number,
    candidateHook: GenerationRequest<T>['onConclusionCandidate'],
  ): Promise<GenerationResult<T>> {
    let response: Response;
    try {
      response = await this.#fetch(this.endpoint, {
        method: 'POST',
        headers: {
          accept: candidateHook ? 'text/event-stream' : 'application/json',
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
      if (signal.aborted) throw error;
      throw unavailableError();
    }

    if (signal.aborted) {
      await cancelResponseBody(response);
      throw abortedError();
    }
    if (!response.ok) {
      await cancelResponseBody(response);
      throw classifyHttpStatus(response.status);
    }

    let decoded: unknown;
    if (candidateHook) {
      decoded = await readQwenConclusionStream(
        response,
        this.#model,
        signal,
        candidateHook,
        MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES,
      );
    } else {
      const responseText = await readBoundedResponseBody(response, signal);
      try {
        decoded = JSON.parse(responseText) as unknown;
      } catch {
        throw invalidOutputError();
      }
    }
    assertNotAborted(signal);
    const envelope = responseEnvelopeSchema.safeParse(decoded);
    if (!envelope.success) throw invalidOutputError();
    const choice = envelope.data.choices[0];
    if (choice === undefined || isTruncatedFinishReason(choice.finish_reason ?? undefined)) {
      throw invalidOutputError();
    }

    let output: unknown;
    try {
      output = JSON.parse(
        structuredContentForParsing(this.provider, choice.message.content),
      ) as unknown;
    } catch {
      throw invalidOutputError(true);
    }
    const parsed = request.schema.safeParse(output);
    if (!parsed.success) throw invalidOutputError(true);

    const metadata = optionalResponseMetadata(decoded);
    const upstreamRequestId =
      parseUpstreamRequestId(response.headers.get('x-request-id')) ??
      parseUpstreamRequestId(metadata.id);
    return {
      value: parsed.data,
      metadata: {
        provider: this.provider,
        model: this.#model,
        version: metadata.model ?? this.#model,
        region: this.#region,
        retention: this.#retention,
        latencyMs: Math.max(0, this.#now() - startedAt),
        ...(metadata.usage?.prompt_tokens === undefined
          ? {}
          : { inputUnits: metadata.usage.prompt_tokens }),
        ...(metadata.usage?.completion_tokens === undefined
          ? {}
          : { outputUnits: metadata.usage.completion_tokens }),
        correlationId: request.correlationId,
        ...(upstreamRequestId === undefined ? {} : { upstreamRequestId }),
      },
    };
  }
}

function normalizeRequest<T>(request: GenerationRequest<T>): NormalizedGenerationRequest<T> {
  const requestId = parseIdentifier(request.requestId ?? request.correlationId);
  const correlationId = parseIdentifier(request.correlationId);
  const schemaName = parseSchemaName(request.schemaName ?? DEFAULT_SCHEMA_NAME);
  const schemaVersion = parseIdentifier(request.schemaVersion ?? DEFAULT_SCHEMA_VERSION);
  const promptTemplateVersion = parseIdentifier(
    request.promptTemplateVersion ?? DEFAULT_PROMPT_TEMPLATE_VERSION,
  );
  if (
    typeof request.systemInstructions !== 'string' ||
    request.systemInstructions.length < 1 ||
    request.systemInstructions.length > 64 * 1_024 ||
    typeof request.userInput !== 'string' ||
    request.userInput.length < 1 ||
    request.userInput.length > 128 * 1_024 ||
    !isRecord(request.context) ||
    !Number.isInteger(request.timeoutMs) ||
    request.timeoutMs < 1 ||
    request.timeoutMs > 120_000 ||
    (request.signal !== undefined && !isAbortSignal(request.signal))
  ) {
    throw inputError();
  }

  const maxOutputTokens = request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 16_384) {
    throw inputError();
  }

  return {
    schema: request.schema,
    systemInstructions: request.systemInstructions,
    userInput: request.userInput,
    context: request.context,
    correlationId,
    requestId,
    schemaName,
    schemaVersion,
    promptTemplateVersion,
    timeoutMs: request.timeoutMs,
    maxOutputTokens,
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  };
}

function serializeRequestBody<T>(
  request: NormalizedGenerationRequest<T>,
  providerId: MainlandModelProviderId,
  model: string,
  schema: Readonly<Record<string, unknown>>,
  stream: boolean,
): string {
  let userMessage: string;
  let schemaText: string;
  try {
    userMessage = JSON.stringify({
      schemaName: request.schemaName,
      schemaVersion: request.schemaVersion,
      promptTemplateVersion: request.promptTemplateVersion,
      userInput: request.userInput,
      context: request.context,
    });
    schemaText = JSON.stringify(schema);
  } catch {
    throw inputError();
  }

  const strictOutputInstruction = [
    request.systemInstructions,
    '',
    'You must return exactly one JSON value and no other text.',
    'Do not use Markdown fences, comments, prose, or additional properties.',
    `The JSON value must strictly conform to this JSON Schema for ${request.schemaName}:`,
    schemaText,
  ].join('\n');

  let body: string;
  try {
    body = JSON.stringify({
      model,
      messages: [
        { role: 'system', content: strictOutputInstruction },
        { role: 'user', content: userMessage },
      ],
      stream,
      ...(stream && { stream_options: { include_usage: true } }),
      ...(providerId === 'glm'
        ? { max_tokens: request.maxOutputTokens }
        : { max_completion_tokens: request.maxOutputTokens }),
      ...(providerId === 'qwen' || providerId === 'kimi'
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: request.schemaName,
                strict: true,
                schema,
              },
            },
          }
        : providerId === 'glm'
          ? { response_format: { type: 'json_object' } }
          : {}),
      ...thinkingParameters(providerId),
    });
  } catch {
    throw inputError();
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_MAINLAND_CHAT_COMPLETIONS_REQUEST_BYTES) {
    throw new ProviderOperationError(
      'PROVIDER_PAYLOAD_TOO_LARGE',
      'Provider request exceeds the configured limit',
      false,
    );
  }
  return body;
}

function thinkingParameters(
  providerId: MainlandModelProviderId,
): Readonly<Record<string, unknown>> {
  switch (providerId) {
    case 'minimax':
      return { thinking: { type: 'disabled' }, reasoning_split: true, temperature: 0.1 };
    case 'qwen':
      return { enable_thinking: false };
    case 'glm':
      return { thinking: { type: 'disabled' } };
    case 'kimi':
      return { reasoning_effort: 'low' };
  }
}

function structuredContentForParsing(providerId: MainlandModelProviderId, content: string): string {
  if (providerId !== 'minimax') return content;
  const trimmed = stripOneLeadingMiniMaxThinkingBlock(content.trim());
  const fenced = /^```(?:json)?[\t ]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(trimmed);
  return (fenced?.[1] ?? trimmed).trim();
}

/**
 * MiniMax documents that thinking may appear as one leading <think> block
 * when its output split is not honored. Only that exact whole leading wrapper
 * is removed; prose around JSON, multiple blocks and unfinished tags remain
 * invalid and still go through the caller's strict schema.
 */
function stripOneLeadingMiniMaxThinkingBlock(content: string): string {
  const leadingThinking = /^<think>[\s\S]*?<\/think>[\t\r\n ]*/u.exec(content);
  return leadingThinking === null ? content : content.slice(leadingThinking[0].length).trim();
}

type OptionalResponseMetadata = Readonly<{
  id?: string;
  model?: string;
  usage?: z.infer<typeof usageSchema>;
}>;

/** Optional upstream accounting fields must never invalidate an otherwise valid reply body. */
function optionalResponseMetadata(decoded: unknown): OptionalResponseMetadata {
  if (!isRecord(decoded)) return {};
  const id = identifierSchema.safeParse(decoded['id']);
  const model = modelSchema.safeParse(decoded['model']);
  const usage = usageSchema.safeParse(decoded['usage']);
  return {
    ...(id.success ? { id: id.data } : {}),
    ...(model.success ? { model: model.data } : {}),
    ...(usage.success ? { usage: usage.data } : {}),
  };
}

function isTruncatedFinishReason(finishReason: string | undefined): boolean {
  if (finishReason === undefined) return false;
  const normalized = finishReason.trim().toLowerCase().replaceAll('-', '_');
  return (
    normalized === 'length' ||
    normalized === 'max_tokens' ||
    normalized === 'max_completion_tokens' ||
    normalized === 'max_output_tokens' ||
    normalized === 'token_limit'
  );
}

function resolveEndpoint(
  providerId: MainlandModelProviderId,
  qwenWorkspaceId: string | undefined,
): string {
  if (providerId === 'qwen' && qwenWorkspaceId !== undefined) {
    return `https://${qwenWorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions`;
  }
  return MAINLAND_MODEL_PROVIDER_CATALOG[providerId].endpoint;
}

async function readBoundedResponseBody(response: Response, signal: AbortSignal): Promise<string> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength && /^\d+$/u.test(declaredLength)) {
    const size = Number(declaredLength);
    if (!Number.isSafeInteger(size) || size > MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES) {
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
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) throw invalidOutputError();
      totalBytes += value.byteLength;
      if (totalBytes > MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES) {
        cancelReader();
        throw invalidOutputError();
      }
      chunks.push(value);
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
    // Keep the fixed, redacted classification when cancellation itself fails.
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
  if (status >= 500 || status === 408 || status === 425) return unavailableError();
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

function parseIdentifier(value: unknown): string {
  const parsed = identifierSchema.safeParse(value);
  if (!parsed.success) throw inputError();
  return parsed.data;
}

function parseSchemaName(value: unknown): string {
  const parsed = schemaNameSchema.safeParse(value);
  if (!parsed.success) throw inputError();
  return parsed.data;
}

function parseUpstreamRequestId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = identifierSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortedError();
}

function isAbortSignal(value: unknown): value is AbortSignal {
  if (!isRecord(value)) return false;
  return (
    typeof value['aborted'] === 'boolean' &&
    typeof value['addEventListener'] === 'function' &&
    typeof value['removeEventListener'] === 'function'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const defaultMainlandFetch: MainlandOpenAICompatibleFetch = async (input, init) =>
  globalThis.fetch(input, init);

function configurationError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Mainland model provider configuration is invalid',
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

class MainlandInvalidOutputError extends ProviderOperationError {
  constructor(readonly promptRepairable: boolean) {
    super('PROVIDER_INVALID_OUTPUT', 'Provider returned an invalid structured response', true);
    this.name = 'ProviderOperationError';
  }
}

function invalidOutputError(promptRepairable = false): ProviderOperationError {
  return new MainlandInvalidOutputError(promptRepairable);
}
