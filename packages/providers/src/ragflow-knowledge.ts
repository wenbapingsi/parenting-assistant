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

export const RAGFLOW_KNOWLEDGE_PROVIDER_ID = 'ragflow' as const;
export const DEFAULT_RAGFLOW_ENDPOINT = 'http://127.0.0.1:9380' as const;
export const MAX_RAGFLOW_RESPONSE_BYTES = 2 * 1_024 * 1_024;

const API_KEY_PATTERN = /^[\x21-\x7e]+$/u;
const RAGFLOW_ID_PATTERN = /^[0-9a-f]{32}$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const ragflowChunkSchema = z
  .object({
    id: z.string().regex(RAGFLOW_ID_PATTERN),
    dataset_id: z.string().regex(RAGFLOW_ID_PATTERN),
    document_id: z.string().regex(RAGFLOW_ID_PATTERN),
    document_keyword: z.string().trim().min(1).max(1_024),
    content: z.string().trim().min(1).max(MAX_KNOWLEDGE_CHUNK_CHARACTERS),
    similarity: z.number().finite().min(0).max(1),
    term_similarity: z.number().finite().min(0).max(1).optional(),
    vector_similarity: z.number().finite().min(0).max(1).optional(),
  })
  .passthrough();

const ragflowResponseSchema = z
  .object({
    code: z.literal(0),
    data: z
      .object({
        chunks: z.array(ragflowChunkSchema),
        total: z.number().int().nonnegative(),
      })
      .passthrough(),
  })
  .passthrough();

export type RagflowKnowledgeRequestInit = Readonly<{
  method: 'POST';
  headers: Readonly<Record<string, string>>;
  body: string;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

/** Test seam only. Runtime composition should use platform fetch. */
export type RagflowKnowledgeFetch = (
  input: string,
  init: RagflowKnowledgeRequestInit,
) => Promise<Response>;

export type RagflowKnowledgeProviderOptions = Readonly<{
  apiKey: string;
  datasetId: string;
  endpoint?: string;
  /** A non-loopback endpoint is intentionally unsupported in C1. */
  approvedForSensitiveData?: boolean;
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: RagflowKnowledgeFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

export class RagflowKnowledgeProvider implements KnowledgeRetrievalProvider {
  readonly provider = RAGFLOW_KNOWLEDGE_PROVIDER_ID;
  readonly approvedForSensitiveData: boolean;
  readonly endpoint: string;
  readonly datasetId: string;
  readonly #apiKey: string;
  readonly #fetch: RagflowKnowledgeFetch;
  readonly #now: () => number;

  constructor(options: RagflowKnowledgeProviderOptions) {
    const parsed = parseOptions(options);
    this.endpoint = parsed.endpoint;
    this.datasetId = parsed.datasetId;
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
          response = await this.#fetch(`${this.endpoint}/api/v1/retrieval`, {
            method: 'POST',
            headers: Object.freeze({
              authorization: `Bearer ${this.#apiKey}`,
              'content-type': 'application/json',
            }),
            body: JSON.stringify({
              question: parsed.query,
              dataset_ids: [this.datasetId],
              document_ids: [],
              page: 1,
              page_size: parsed.limit,
              similarity_threshold: 0.2,
              vector_similarity_weight: 0.3,
              knn_top_k: 1_024,
              rerank_candidates_count: 64,
              keyword: true,
              highlight: false,
              use_kg: false,
              toc_enhance: false,
              include_knowledge_compilation: false,
            }),
            cache: 'no-store',
            credentials: 'omit',
            redirect: 'error',
            signal,
          });
        } catch (error) {
          throw classifyUpstreamError(error);
        }
        if (!response.ok) throw classifyUpstreamError({ status: response.status });
        const payload = await boundedJson(response);
        const result = ragflowResponseSchema.safeParse(payload);
        if (!result.success || result.data.data.chunks.length > parsed.limit) {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'RAGFlow returned an invalid retrieval response',
            false,
          );
        }
        const chunks = result.data.data.chunks.map((chunk) =>
          Object.freeze({
            id: chunk.id,
            scopeId: chunk.dataset_id,
            documentId: chunk.document_id,
            documentName: chunk.document_keyword,
            content: chunk.content,
            similarity: chunk.similarity,
            termSimilarity: chunk.term_similarity ?? null,
            vectorSimilarity: chunk.vector_similarity ?? null,
          }),
        );
        if (chunks.some((chunk) => chunk.scopeId !== this.datasetId)) {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'RAGFlow returned a chunk outside the configured dataset',
            false,
          );
        }
        return Object.freeze({
          provider: this.provider,
          scopeId: this.datasetId,
          total: result.data.data.total,
          chunks: Object.freeze(chunks),
          latencyMs: Math.max(0, this.#now() - startedAt),
          correlationId: parsed.correlationId,
        });
      },
      parsed.signal,
    );
  }
}

function parseOptions(options: unknown): Readonly<{
  apiKey: string;
  datasetId: string;
  endpoint: string;
  approvedForSensitiveData: boolean;
}> {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) invalidConfig();
  const value = options as Partial<RagflowKnowledgeProviderOptions>;
  if (
    typeof value.apiKey !== 'string' ||
    value.apiKey.length < 1 ||
    Buffer.byteLength(value.apiKey, 'utf8') > 4_096 ||
    !API_KEY_PATTERN.test(value.apiKey) ||
    typeof value.datasetId !== 'string' ||
    !RAGFLOW_ID_PATTERN.test(value.datasetId) ||
    (value.approvedForSensitiveData !== undefined &&
      typeof value.approvedForSensitiveData !== 'boolean')
  ) {
    invalidConfig();
  }
  return Object.freeze({
    apiKey: value.apiKey,
    datasetId: value.datasetId,
    endpoint: parseLoopbackOrigin(value.endpoint ?? DEFAULT_RAGFLOW_ENDPOINT),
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

async function boundedJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') return invalidOutput();
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return invalidOutput();
  }
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_RAGFLOW_RESPONSE_BYTES) {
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
    'RAGFlow knowledge configuration is invalid',
    false,
  );
}

function invalidOutput(): never {
  throw new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    'RAGFlow returned an invalid retrieval response',
    false,
  );
}
