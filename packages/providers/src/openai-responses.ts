import { createHash } from 'node:crypto';

import { z } from 'zod';

import type {
  GenerationProvider,
  GenerationProviderDescriptor,
  GenerationRequest,
  GenerationResult,
} from './index.js';
import { ProviderOperationError } from './provider-errors.js';

export const OPENAI_RESPONSES_ENDPOINT = 'https://api.openai.com/v1/responses' as const;
export const MAX_OPENAI_RESPONSE_BYTES = 256 * 1_024;
export const MAX_OPENAI_REQUEST_BYTES = 512 * 1_024;
export const OPENAI_SYNTHETIC_APPROVED_MODEL = 'gpt-5.4-mini-2026-03-17' as const;
export const OPENAI_SYNTHETIC_APPROVAL_POLICY_ID = 'openai-responses-synthetic-only-v1' as const;
export const OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID =
  'openai-responses-family-sensitive-alpha-reviewed-v1' as const;
export const OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION = Object.freeze({
  region: 'openai-default',
  retention: 'provider_default',
} as const);

const DEFAULT_SCHEMA_NAME = 'structured_response';
const DEFAULT_SCHEMA_VERSION = '1';
const DEFAULT_PROMPT_TEMPLATE_VERSION = '1';
const DEFAULT_MAX_OUTPUT_TOKENS = 1_024;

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

const modelSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);

const concreteRegionSchema = z
  .string()
  .trim()
  .min(3)
  .max(128)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u)
  .refine(
    (value) =>
      !value
        .split('-')
        .some((segment) =>
          ['auto', 'default', 'global', 'unknown', 'unspecified'].includes(segment),
        ),
  );

const familySensitiveAlphaDataHandlingSchema = z
  .object({
    mode: z.literal('family_sensitive_alpha'),
    reviewedApprovalId: z.literal(OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID),
    region: concreteRegionSchema,
    retention: z.enum(['none', 'contractual']),
  })
  .strict();

const providerOptionsSchema = z
  .object({
    apiKey: z
      .string()
      .min(1)
      .max(8_192)
      .refine((value) => value.trim().length > 0),
    model: z.literal(OPENAI_SYNTHETIC_APPROVED_MODEL),
    dataHandling: familySensitiveAlphaDataHandlingSchema.optional(),
  })
  .strict();

const usageSchema = z
  .object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
  })
  .strip();

const responseEnvelopeSchema = z
  .object({
    id: identifierSchema,
    status: z.enum(['completed', 'failed', 'in_progress', 'cancelled', 'queued', 'incomplete']),
    model: modelSchema,
    output: z.array(z.unknown()).max(64).optional(),
    usage: usageSchema.nullable().optional(),
    incomplete_details: z
      .object({
        reason: z.string().min(1).max(256).optional(),
      })
      .strip()
      .nullable()
      .optional(),
  })
  .strip();

const messageOutputSchema = z
  .object({
    type: z.literal('message'),
    content: z.array(z.unknown()).max(64),
  })
  .strip();

const outputTextSchema = z
  .object({
    type: z.literal('output_text'),
    text: z.string().max(MAX_OPENAI_RESPONSE_BYTES),
  })
  .strip();

const refusalSchema = z
  .object({
    type: z.literal('refusal'),
    refusal: z.string().max(MAX_OPENAI_RESPONSE_BYTES),
  })
  .strip();

export type OpenAIResponsesRequestInit = Readonly<{
  method: 'POST';
  headers: Readonly<Record<string, string>>;
  body: string;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

export type OpenAIResponsesFetch = (
  input: typeof OPENAI_RESPONSES_ENDPOINT,
  init: OpenAIResponsesRequestInit,
) => Promise<Response>;

export type OpenAIResponsesRequestInspection = Readonly<{
  bodyBytes: number;
  bodySha256: string;
}>;

export type OpenAIResponsesFamilySensitiveAlphaDataHandling = Readonly<{
  mode: 'family_sensitive_alpha';
  reviewedApprovalId: typeof OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID;
  region: string;
  retention: 'none' | 'contractual';
}>;

type OpenAIResponsesGenerationProviderBaseOptions = Readonly<{
  apiKey: string;
  model: typeof OPENAI_SYNTHETIC_APPROVED_MODEL;
  /** Test seam only. Production composition must use the platform fetch implementation. */
  testOnlyFetch?: OpenAIResponsesFetch;
  /** Test seam only. Production composition must use the platform clock. */
  testOnlyNow?: () => number;
}>;

export type OpenAIResponsesGenerationProviderOptions =
  OpenAIResponsesGenerationProviderBaseOptions &
    (
      | Readonly<{ dataHandling?: undefined }>
      | Readonly<{ dataHandling: OpenAIResponsesFamilySensitiveAlphaDataHandling }>
    );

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

export class OpenAIResponsesGenerationProvider implements GenerationProvider {
  readonly provider = 'openai-responses';
  readonly approvedForSensitiveData: boolean;
  readonly descriptor: GenerationProviderDescriptor;
  readonly #apiKey: string;
  readonly #model: string;
  readonly #region: string;
  readonly #retention: string;
  readonly #fetch: OpenAIResponsesFetch;
  readonly #now: () => number;

  constructor(options: OpenAIResponsesGenerationProviderOptions) {
    const parsed = providerOptionsSchema.safeParse({
      apiKey: options.apiKey,
      model: options.model,
      ...(options.dataHandling === undefined ? {} : { dataHandling: options.dataHandling }),
    });
    if (!parsed.success) {
      throw configurationError();
    }

    this.#apiKey = parsed.data.apiKey;
    this.#model = parsed.data.model;
    this.approvedForSensitiveData = parsed.data.dataHandling !== undefined;
    this.#region =
      parsed.data.dataHandling?.region ?? OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.region;
    this.#retention =
      parsed.data.dataHandling?.retention ?? OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.retention;
    this.descriptor = Object.freeze({
      provider: this.provider,
      model: this.#model,
      modelVersion: this.#model,
      region: this.#region,
      retention: this.#retention,
      approvalPolicyId:
        parsed.data.dataHandling?.reviewedApprovalId ?? OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
    });
    this.#fetch = options.testOnlyFetch ?? defaultOpenAIFetch;
    this.#now = options.testOnlyNow ?? Date.now;
    if (typeof this.#fetch !== 'function' || typeof this.#now !== 'function') {
      throw configurationError();
    }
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
    const jsonSchema = buildOpenAIResponsesStrictJsonSchema(normalized.schema);
    const body = serializeRequestBody(normalized, this.#model, jsonSchema);
    const startedAt = this.#now();
    const controller = new AbortController();
    let abortKind: AbortKind | undefined;

    const abort = (kind: AbortKind): void => {
      if (controller.signal.aborted) return;
      abortKind = kind;
      controller.abort();
    };
    const abortFromCaller = (): void => abort('external');
    if (normalized.signal?.aborted) {
      throw abortedError();
    }
    normalized.signal?.addEventListener('abort', abortFromCaller, { once: true });
    const timer = setTimeout(() => abort('timeout'), normalized.timeoutMs);

    try {
      return await raceForAbort(
        this.#performRequest(normalized, body, controller.signal, startedAt),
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

  async #performRequest<T>(
    request: NormalizedGenerationRequest<T>,
    body: string,
    signal: AbortSignal,
    startedAt: number,
  ): Promise<GenerationResult<T>> {
    let response: Response;
    try {
      response = await this.#fetch(OPENAI_RESPONSES_ENDPOINT, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${this.#apiKey}`,
          'content-type': 'application/json',
          'x-client-request-id': request.requestId,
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
    const responseText = await readBoundedResponseBody(response, signal);
    assertNotAborted(signal);
    let decoded: unknown;
    try {
      decoded = JSON.parse(responseText) as unknown;
    } catch {
      throw invalidOutputError();
    }

    const envelope = responseEnvelopeSchema.safeParse(decoded);
    if (!envelope.success || envelope.data.model !== this.#model) {
      throw invalidOutputError();
    }
    if (envelope.data.status !== 'completed') {
      throw classifyIncompleteResponse(
        envelope.data.status,
        envelope.data.incomplete_details?.reason,
      );
    }

    if (!envelope.data.output || !envelope.data.usage) throw invalidOutputError();
    const outputText = extractOutputText(envelope.data.output);
    let output: unknown;
    try {
      output = JSON.parse(outputText) as unknown;
    } catch {
      throw invalidOutputError();
    }
    const parsed = request.schema.safeParse(output);
    if (!parsed.success) throw invalidOutputError();

    const upstreamRequestId = parseUpstreamRequestId(
      response.headers.get('x-request-id') ?? envelope.data.id,
    );
    return {
      value: parsed.data,
      metadata: {
        provider: this.provider,
        model: this.#model,
        version: this.descriptor.modelVersion,
        region: this.#region,
        retention: this.#retention,
        latencyMs: Math.max(0, this.#now() - startedAt),
        inputUnits: envelope.data.usage.input_tokens,
        outputUnits: envelope.data.usage.output_tokens,
        correlationId: request.correlationId,
        upstreamRequestId,
      },
    };
  }
}

/**
 * Computes a disclosure-safe fingerprint of the exact JSON request body that
 * the provider will send. The Authorization header is never part of this body.
 */
export function inspectOpenAIResponsesRequest<T>(
  request: GenerationRequest<T>,
  model: typeof OPENAI_SYNTHETIC_APPROVED_MODEL,
): OpenAIResponsesRequestInspection {
  if (model !== OPENAI_SYNTHETIC_APPROVED_MODEL) throw inputError();
  const normalized = normalizeRequest(request);
  const schema = buildOpenAIResponsesStrictJsonSchema(normalized.schema);
  const body = serializeRequestBody(normalized, model, schema);
  return Object.freeze({
    bodyBytes: Buffer.byteLength(body, 'utf8'),
    bodySha256: createHash('sha256').update(body, 'utf8').digest('hex'),
  });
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
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

/**
 * Returns the exact strict JSON Schema contract used in a Responses request.
 * The synthetic smoke hashes this value so reviewers can bind a cloud result
 * to the code-reviewed wire contract without logging prompts or responses.
 */
export function buildOpenAIResponsesStrictJsonSchema<T>(
  schema: z.ZodType<T>,
): Readonly<Record<string, unknown>> {
  let generated: unknown;
  try {
    generated = z.toJSONSchema(schema, { target: 'draft-7' });
  } catch {
    throw inputError();
  }
  if (!isRecord(generated) || generated['type'] !== 'object') throw inputError();

  const withoutDraft = Object.fromEntries(
    Object.entries(generated).filter(([property]) => property !== '$schema'),
  );
  assertStrictObjectSchemas(withoutDraft);
  return withoutDraft;
}

function assertStrictObjectSchemas(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertStrictObjectSchemas(item);
    return;
  }
  if (!isRecord(value)) return;

  if (value['type'] === 'object') {
    const properties = value['properties'];
    const required = value['required'];
    if (
      !isRecord(properties) ||
      value['additionalProperties'] !== false ||
      !Array.isArray(required)
    ) {
      throw inputError();
    }
    const requiredNames = new Set(
      required.filter((entry): entry is string => typeof entry === 'string'),
    );
    if (Object.keys(properties).some((property) => !requiredNames.has(property))) {
      throw inputError();
    }
  }

  for (const nested of Object.values(value)) assertStrictObjectSchemas(nested);
}

function serializeRequestBody<T>(
  request: NormalizedGenerationRequest<T>,
  model: string,
  schema: Readonly<Record<string, unknown>>,
): string {
  let inputText: string;
  try {
    inputText = JSON.stringify({
      schemaVersion: request.schemaVersion,
      promptTemplateVersion: request.promptTemplateVersion,
      userInput: request.userInput,
      context: request.context,
    });
  } catch {
    throw inputError();
  }
  if (typeof inputText !== 'string') throw inputError();

  let body: string;
  try {
    body = JSON.stringify({
      model,
      instructions: request.systemInstructions,
      input: [
        {
          role: 'user',
          content: [{ type: 'input_text', text: inputText }],
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: request.schemaName,
          schema,
          strict: true,
        },
      },
      max_output_tokens: request.maxOutputTokens,
      metadata: {
        request_id: request.requestId,
        schema_version: request.schemaVersion,
        prompt_template_version: request.promptTemplateVersion,
      },
      store: false,
      stream: false,
    });
  } catch {
    throw inputError();
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_OPENAI_REQUEST_BYTES) {
    throw new ProviderOperationError(
      'PROVIDER_PAYLOAD_TOO_LARGE',
      'Provider request exceeds the configured limit',
      false,
    );
  }
  return body;
}

async function readBoundedResponseBody(response: Response, signal: AbortSignal): Promise<string> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength && /^\d+$/u.test(declaredLength)) {
    const size = Number(declaredLength);
    if (!Number.isSafeInteger(size) || size > MAX_OPENAI_RESPONSE_BYTES) {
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
      if (totalBytes > MAX_OPENAI_RESPONSE_BYTES) {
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
    // A classification failure must remain fixed and redacted even when the
    // upstream body refuses cancellation.
  }
}

function extractOutputText(output: readonly unknown[]): string {
  const texts: string[] = [];
  for (const item of output) {
    const message = messageOutputSchema.safeParse(item);
    if (!message.success) continue;
    for (const content of message.data.content) {
      if (refusalSchema.safeParse(content).success) {
        throw rejectedError();
      }
      const text = outputTextSchema.safeParse(content);
      if (text.success) texts.push(text.data.text);
    }
  }
  if (texts.length !== 1) throw invalidOutputError();
  return texts[0] ?? '';
}

function classifyIncompleteResponse(
  status: string,
  reason: string | undefined,
): ProviderOperationError {
  if (status === 'failed') return unavailableError();
  if (status === 'cancelled' || reason === 'content_filter') return rejectedError();
  return invalidOutputError(false);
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
  if (status >= 500 || status === 408) return unavailableError();
  return rejectedError();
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

function parseUpstreamRequestId(value: unknown): string {
  const parsed = identifierSchema.safeParse(value);
  if (!parsed.success) throw invalidOutputError();
  return parsed.data;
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

const defaultOpenAIFetch: OpenAIResponsesFetch = async (input, init) =>
  globalThis.fetch(input, init);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function configurationError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'OpenAI Responses provider configuration is invalid',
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

function rejectedError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_UPSTREAM_REJECTED',
    'Provider rejected the request',
    false,
  );
}

function invalidOutputError(retryable = true): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    'Provider returned an invalid structured response',
    retryable,
  );
}
