import { describe, expect, it, vi } from 'vitest';

import {
  ANYTHINGLLM_KNOWLEDGE_PROVIDER_ID,
  AnythingLlmKnowledgeProvider,
  DEFAULT_ANYTHINGLLM_ENDPOINT,
  ProviderOperationError,
  type AnythingLlmKnowledgeFetch,
  type KnowledgeRetrievalRequest,
} from './index.js';

const workspaceSlug = 'parenting-standards';
const request: KnowledgeRetrievalRequest = Object.freeze({
  query: '18 个月儿童健康检查重点',
  limit: 4,
  classification: 'family_sensitive',
  correlationId: 'anythingllm-preview-1',
  timeoutMs: 100,
});

function response(results: readonly Record<string, unknown>[]): Response {
  return new Response(JSON.stringify({ results }), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

describe('AnythingLlmKnowledgeProvider', () => {
  it('uses the workspace vector-search API and maps bounded citation candidates', async () => {
    const fetcher = vi.fn<AnythingLlmKnowledgeFetch>().mockResolvedValue(
      response([
        {
          id: '5a6bee0a-306c-47fc-942b-8ab9bf3899c4',
          text: '18～24 月龄儿童应进行健康检查。',
          metadata: { title: '儿童健康检查服务技术规范.pdf', chunkSource: '' },
          distance: 0.08,
          score: 0.92,
        },
      ]),
    );
    let now = 100;
    const provider = new AnythingLlmKnowledgeProvider({
      apiKey: 'anythingllm-secret',
      workspaceSlug,
      testOnlyFetch: fetcher,
      testOnlyNow: () => (now += 5),
    });

    const result = await provider.retrieve(request);

    expect(provider.provider).toBe(ANYTHINGLLM_KNOWLEDGE_PROVIDER_ID);
    expect(provider.endpoint).toBe(DEFAULT_ANYTHINGLLM_ENDPOINT);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(
      `${DEFAULT_ANYTHINGLLM_ENDPOINT}/api/v1/workspace/${workspaceSlug}/vector-search`,
    );
    expect(init.headers).toEqual({
      authorization: 'Bearer anythingllm-secret',
      'content-type': 'application/json',
    });
    expect(JSON.parse(init.body)).toEqual({
      query: request.query,
      topN: 4,
      scoreThreshold: 0.2,
    });
    expect(result).toMatchObject({
      provider: 'anythingllm',
      scopeId: workspaceSlug,
      total: 1,
      latencyMs: 5,
      correlationId: request.correlationId,
      chunks: [
        {
          id: '5a6bee0a-306c-47fc-942b-8ab9bf3899c4',
          scopeId: workspaceSlug,
          documentName: '儿童健康检查服务技术规范.pdf',
          content: '18～24 月龄儿童应进行健康检查。',
          similarity: 0.92,
          termSimilarity: null,
          vectorSimilarity: 0.92,
        },
      ],
    });
    expect(result.chunks[0]?.documentId).toMatch(/^[0-9a-f]{64}$/u);
  });

  it.each([
    'http://localhost:3001',
    'http://127.0.0.1:3001/path',
    'https://127.0.0.1:3001',
    'http://10.0.0.8:3001',
  ])('rejects a non-canonical local endpoint: %s', (endpoint) => {
    expect(
      () => new AnythingLlmKnowledgeProvider({ apiKey: 'key', workspaceSlug, endpoint }),
    ).toThrowError(ProviderOperationError);
  });

  it('rejects malformed, over-limit, authentication, and timeout results', async () => {
    const malformed = new AnythingLlmKnowledgeProvider({
      apiKey: 'key',
      workspaceSlug,
      testOnlyFetch: async () => response([{ id: 'candidate', text: 'content', metadata: {} }]),
    });
    await expect(malformed.retrieve(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });

    const unnamed = new AnythingLlmKnowledgeProvider({
      apiKey: 'key',
      workspaceSlug,
      testOnlyFetch: async () =>
        response([
          {
            id: 'candidate',
            text: 'content',
            metadata: { title: '', chunkSource: '' },
            score: 0.5,
          },
        ]),
    });
    await expect(unnamed.retrieve(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });

    const unauthorized = new AnythingLlmKnowledgeProvider({
      apiKey: 'do-not-leak-this',
      workspaceSlug,
      testOnlyFetch: async () => new Response('{}', { status: 403 }),
    });
    await expect(unauthorized.retrieve(request)).rejects.toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
    });

    const pending = new AnythingLlmKnowledgeProvider({
      apiKey: 'do-not-leak-this',
      workspaceSlug,
      testOnlyFetch: async () => await new Promise<Response>(() => undefined),
    });
    await expect(pending.retrieve({ ...request, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
    });
  });
});
