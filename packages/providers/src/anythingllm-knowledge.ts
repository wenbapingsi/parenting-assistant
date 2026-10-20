import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';

import { z } from 'zod';

import {
  MAX_KNOWLEDGE_CHUNK_CHARACTERS,
  knowledgeRetrievalRequestSchema,
  type KnowledgeRetrievalProvider,
  type KnowledgeRetrievalRequest,
  type KnowledgeRetrievalResult,
} from './knowledge-retrieval.js';
import {
  ProviderOperationError,
  assertSensitiveDataApproved,
  classifyUpstreamError,
  parseProviderInput,
  runAbortable,
} from './provider-errors.js';

export const ANYTHINGLLM_KNOWLEDGE_PROVIDER_ID = 'anythingllm' as const;
export const DEFAULT_ANYTHINGLLM_ENDPOINT = 'http://127.0.0.1:3001' as const;
export const MAX_ANYTHINGLLM_RESPONSE_BYTES = 2 * 1_024 * 1_024;

const API_KEY_PATTERN = /^[\x21-\x7e]+$/u;
const WORKSPACE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const RESULT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const anythingLlmResultSchema = z
  .object({
    id: z.string().trim().regex(RESULT_ID_PATTERN),
    text: z.string().trim().min(1).max(MAX_KNOWLEDGE_CHUNK_CHARACTERS),
    metadata: z
      .object({
        title: z.string().trim().max(1_024).optional(),
        chunkSource: z.string().trim().max(1_024).optional(),
      })
      .passthrough(),
    distance: z.number().finite().optional(),
    score: z.number().finite().min(0).max(1),
  })
  .passthrough();

const anythingLlmResponseSchema = z
  .object({
    results: z.array(anythingLlmResultSchema),
  })
  .passthrough();

export type AnythingLlmKnowledgeRequestInit = Readonly<{
  method: 'POST';
  headers: Readonly<Record<string, string>>;
  body: string;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

/** Test seam only. Runtime composition should use platform fetch. */
export type AnythingLlmKnowledgeFetch = (
  input: string,
  init: AnythingLlmKnowledgeRequestInit,
) => Promise<Response>;

export type AnythingLlmKnowledgeProviderOptions = Readonly<{
  apiKey: string;
  workspaceSlug: string;
  endpoint?: string;
  approvedForSensitiveData?: boolean;
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: AnythingLlmKnowledgeFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

/** Strict adapter for AnythingLLM's workspace vector-search Developer API. */
export class AnythingLlmKnowledgeProvider implements KnowledgeRetrievalProvider {
  readonly provider = ANYTHINGLLM_KNOWLEDGE_PROVIDER_ID;
  readonly approvedForSensitiveData: boolean;
  readonly endpoint: string;
  readonly workspaceSlug: string;
  readonly #apiKey: string;
  readonly #fetch: AnythingLlmKnowledgeFetch;
  readonly #now: () => number;

  constructor(options: AnythingLlmKnowledgeProviderOptions) {
    const parsed = parseOptions(options);
    this.endpoint = parsed.endpoint;
    this.workspaceSlug = parsed.workspaceSlug;
    this.approvedForSensitiveData = parsed.approvedForSensitiveData;
    this.#apiKey = parsed.apiKey;
    this.#fetch =
      options.testOnlyFetch ??
      (async (input, init) => {
        return await fetch(input, init);
      });
    this.#now = options.testOnlyNow ?? Date.now;
    Object.freeze(this);
  }

  async retrieve(request: KnowledgeRetrievalRequest): Promise<KnowledgeRetrievalResult> {
    const parsed = parseProviderInput(knowledgeRetrievalRequestSchema, request);
    assertSensitiveDataApproved(parsed.classification, this.approvedForSensitiveData);
    const startedAt = this.#now();
    return await runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        let response: Response;
        try {
          response = await this.#fetch(
            `${this.endpoint}/api/v1/workspace/${this.workspaceSlug}/vector-search`,
            {
              method: 'POST',
              headers: Object.freeze({
                authorization: `Bearer ${this.#apiKey}`,
                'content-type': 'application/json',
              }),
              body: JSON.stringify({
                query: parsed.query,
                topN: parsed.limit,
                scoreThreshold: 0.2,
              }),
              cache: 'no-store',
              credentials: 'omit',
              redirect: 'error',
              signal,
            },
          );
        } catch (error) {
          throw classifyUpstreamError(error);
        }
        if (!response.ok) throw classifyUpstreamError({ status: response.status });
        const result = anythingLlmResponseSchema.safeParse(await boundedJson(response));
        if (!result.success || result.data.results.length > parsed.limit) invalidOutput();
        const chunks = result.data.results.map((candidate) => {
          const documentName =
            nonEmptyMetadata(candidate.metadata.title) ??
            nonEmptyMetadata(candidate.metadata.chunkSource);
          if (documentName === undefined) return invalidOutput();
          return Object.freeze({
            id: candidate.id,
            scopeId: this.workspaceSlug,
            documentId: documentIdentity(this.workspaceSlug, documentName),
            documentName,
            content: candidate.text,
            similarity: candidate.score,
            termSimilarity: null,
            vectorSimilarity: candidate.score,
          });
        });
        return Object.freeze({
          provider: this.provider,
          scopeId: this.workspaceSlug,
          total: chunks.length,
          chunks: Object.freeze(chunks),
          latencyMs: Math.max(0, this.#now() - startedAt),
          correlationId: parsed.correlationId,
        });
      },
      parsed.signal,
    );
  }
}

function nonEmptyMetadata(value: string | undefined): string | undefined {
  return value === undefined || value.length === 0 ? undefined : value;
}

function parseOptions(options: unknown): Readonly<{
  apiKey: string;
  workspaceSlug: string;
  endpoint: string;
  approvedForSensitiveData: boolean;
}> {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) invalidConfig();
  const value = options as Partial<AnythingLlmKnowledgeProviderOptions>;
  if (
    typeof value.apiKey !== 'string' ||
    value.apiKey.length < 1 ||
    Buffer.byteLength(value.apiKey, 'utf8') > 4_096 ||
    !API_KEY_PATTERN.test(value.apiKey) ||
    typeof value.workspaceSlug !== 'string' ||
    !WORKSPACE_SLUG_PATTERN.test(value.workspaceSlug) ||
    (value.approvedForSensitiveData !== undefined &&
      typeof value.approvedForSensitiveData !== 'boolean')
  ) {
    invalidConfig();
  }
  return Object.freeze({
    apiKey: value.apiKey,
    workspaceSlug: value.workspaceSlug,
    endpoint: parseLoopbackOrigin(value.endpoint ?? DEFAULT_ANYTHINGLLM_ENDPOINT),
    approvedForSensitiveData: value.approvedForSensitiveData ?? true,
  });
}

function parseLoopbackOrigin(input: string): string {
  let value: URL;
  try {
    value = new URL(input);
  } catch {
    return invalidConfig();
  }
  if (
    value.protocol !== 'http:' ||
    (value.hostname !== '127.0.0.1' && value.hostname !== '[::1]') ||
    value.username !== '' ||
    value.password !== '' ||
    value.pathname !== '/' ||
    value.search !== '' ||
    value.hash !== '' ||
    value.port === '' ||
    value.origin !== input
  ) {
    invalidConfig();
  }
  return value.origin;
}

function documentIdentity(scopeId: string, documentName: string): string {
  return createHash('sha256').update(scopeId).update('\0').update(documentName).digest('hex');
}

async function boundedJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') return invalidOutput();
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return invalidOutput();
  }
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_ANYTHINGLLM_RESPONSE_BYTES) {
    return invalidOutput();
  }
  try {
    return JSON.parse(UTF8.decode(bytes)) as unknown;
  } catch {
    return invalidOutput();
  }
}

function invalidConfig(): never {
  throw new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'AnythingLLM knowledge configuration is invalid',
    false,
  );
}

function invalidOutput(): never {
  throw new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    'AnythingLLM returned an invalid vector-search response',
    false,
  );
}
