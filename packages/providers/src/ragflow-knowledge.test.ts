import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_RAGFLOW_ENDPOINT,
  ProviderOperationError,
  RAGFLOW_KNOWLEDGE_PROVIDER_ID,
  RagflowKnowledgeProvider,
  type KnowledgeRetrievalRequest,
  type RagflowKnowledgeFetch,
} from './index.js';

const datasetId = 'c7ee74067a2c11efb21d0242ac120006';
const documentId = '5c5999ec7be811ef9cab0242ac120005';
const chunkId = 'd78435d142bd5cf6704da62c778795c5';

const request: KnowledgeRetrievalRequest = Object.freeze({
  query: '19 个月儿童发育里程碑',
  limit: 5,
  classification: 'family_sensitive',
  correlationId: 'knowledge-preview-1',
  timeoutMs: 100,
});

function response(chunks: readonly Record<string, unknown>[]): Response {
  return new Response(JSON.stringify({ code: 0, data: { chunks, doc_aggs: [], total: 1 } }), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function chunk(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: chunkId,
    dataset_id: datasetId,
    document_id: documentId,
    document_keyword: '儿童健康检查服务技术规范.pdf',
    content: '18～24 月龄儿童应进行健康检查。',
    similarity: 0.91,
    term_similarity: 0.88,
    vector_similarity: 0.94,
    ...overrides,
  };
}

describe('RagflowKnowledgeProvider', () => {
  it('uses the official retrieval API and maps bounded citation candidates', async () => {
    const fetcher = vi.fn<RagflowKnowledgeFetch>().mockResolvedValue(response([chunk()]));
    let now = 100;
    const provider = new RagflowKnowledgeProvider({
      apiKey: 'ragflow-secret',
      datasetId,
      testOnlyFetch: fetcher,
      testOnlyNow: () => (now += 7),
    });

    const result = await provider.retrieve(request);

    expect(provider.provider).toBe(RAGFLOW_KNOWLEDGE_PROVIDER_ID);
    expect(provider.endpoint).toBe(DEFAULT_RAGFLOW_ENDPOINT);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(`${DEFAULT_RAGFLOW_ENDPOINT}/api/v1/retrieval`);
    expect(init.headers).toEqual({
      authorization: 'Bearer ragflow-secret',
      'content-type': 'application/json',
    });
    expect(JSON.parse(init.body)).toEqual({
      question: request.query,
      dataset_ids: [datasetId],
      document_ids: [],
      page: 1,
      page_size: 5,
      similarity_threshold: 0.2,
      vector_similarity_weight: 0.3,
      knn_top_k: 1024,
      rerank_candidates_count: 64,
      keyword: true,
      highlight: false,
      use_kg: false,
      toc_enhance: false,
      include_knowledge_compilation: false,
    });
    expect(result).toEqual({
      provider: 'ragflow',
      scopeId: datasetId,
      total: 1,
      chunks: [
        {
          id: chunkId,
          scopeId: datasetId,
          documentId,
          documentName: '儿童健康检查服务技术规范.pdf',
          content: '18～24 月龄儿童应进行健康检查。',
          similarity: 0.91,
          termSimilarity: 0.88,
          vectorSimilarity: 0.94,
        },
      ],
      latencyMs: 7,
      correlationId: request.correlationId,
    });
  });

  it.each([
    'http://localhost:9380',
    'http://127.0.0.1:9380/path',
    'https://127.0.0.1:9380',
    'http://10.0.0.8:9380',
  ])('rejects a non-canonical local C1 endpoint: %s', (endpoint) => {
    expect(() => new RagflowKnowledgeProvider({ apiKey: 'key', datasetId, endpoint })).toThrowError(
      ProviderOperationError,
    );
  });

  it('rejects chunks returned from another dataset', async () => {
    const provider = new RagflowKnowledgeProvider({
      apiKey: 'key',
      datasetId,
      testOnlyFetch: async () =>
        response([chunk({ dataset_id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })]),
    });

    await expect(provider.retrieve(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: false,
    });
  });

  it('maps authentication and timeout failures without exposing the key', async () => {
    const unauthorized = new RagflowKnowledgeProvider({
      apiKey: 'do-not-leak-this',
      datasetId,
      testOnlyFetch: async () => new Response('{}', { status: 401 }),
    });
    await expect(unauthorized.retrieve(request)).rejects.toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
    });

    const pending = new RagflowKnowledgeProvider({
      apiKey: 'do-not-leak-this',
      datasetId,
      testOnlyFetch: async () => await new Promise<Response>(() => undefined),
    });
    await expect(pending.retrieve({ ...request, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
    });
  });
});
