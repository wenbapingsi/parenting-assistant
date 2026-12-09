import { describe, expect, it, vi } from 'vitest';

import type {
  BookCatalogCandidate,
  ToyCatalogCandidate,
  ToyCatalogLookupRequest,
} from './catalog-lookup.js';
import type { CatalogLookupFetch } from './catalog-lookup-http.js';
import {
  DEFAULT_QWEN_WEB_CATALOG_MODEL,
  QWEN_WEB_CATALOG_ENDPOINT,
  QwenWebBookEnrichmentProvider,
  QwenBookMissingTitleSourceError,
  QwenWebToyCatalogLookupProvider,
} from './qwen-web-catalog.js';

const toyRequest: ToyCatalogLookupRequest = {
  query: {
    name: '磁力片',
    brand: '示例品牌',
    model: 'M100',
    locale: 'zh-CN',
    region: 'CN',
  },
  limit: 5,
  correlationId: 'toy-lookup-1',
  timeoutMs: 100,
};

function toyCandidate(overrides: Partial<ToyCatalogCandidate> = {}): ToyCatalogCandidate {
  return {
    externalId: 'toy:example-1',
    name: '示例磁力片',
    brand: '示例品牌',
    series: null,
    model: 'M100',
    barcode: null,
    manufacturer: '示例厂商',
    toyTypes: ['积木'],
    playSummary: '连接磁力片搭建立体结构',
    materialsSummary: null,
    advertisedAge: { label: '3岁以上', minMonths: 36, maxMonths: null },
    safetyNotice: '以实物包装说明为准',
    imageUrl: null,
    sources: [
      {
        sourceId: 'source:manufacturer',
        sourceType: 'manufacturer',
        title: '厂商产品页',
        url: 'https://example.com/toy',
        summary: '产品玩法简介',
      },
    ],
    fieldProvenance: [
      'name',
      'brand',
      'model',
      'manufacturer',
      'toyTypes',
      'playSummary',
      'advertisedAge',
      'safetyNotice',
    ].map((field) => ({
      field,
      sourceIds: ['source:manufacturer'],
    })) as ToyCatalogCandidate['fieldProvenance'],
    abilities: [
      {
        dimension: 'visual_spatial',
        mechanism: '搭建时需要组合平面和立体形状',
        applicableActivity: '自由搭建',
        generation: 'source_statement',
        evidenceLevel: 'manufacturer',
        sourceIds: ['source:manufacturer'],
      },
      {
        dimension: 'imagination_creativity',
        mechanism: '开放式部件可用于多种造型',
        applicableActivity: null,
        generation: 'model_inference',
        evidenceLevel: 'inference_only',
        sourceIds: ['source:manufacturer'],
      },
    ],
    ...overrides,
  };
}

function bookCandidate(overrides: Partial<BookCatalogCandidate> = {}): BookCatalogCandidate {
  return {
    externalId: 'book:example-1',
    workId: null,
    editionId: 'book:edition-1',
    title: '示例图书',
    subtitle: null,
    authors: ['示例作者'],
    translators: [],
    illustrators: [],
    publishers: ['示例出版社'],
    publishedDate: '2025-01-01',
    editionStatement: null,
    binding: null,
    pageCount: 32,
    languages: ['zh'],
    isbn10: null,
    isbn13: '9780306406157',
    series: null,
    volume: null,
    subjects: ['绘本'],
    audienceAge: null,
    summary: '有界简介',
    coverUrl: null,
    sources: [
      {
        sourceId: 'source:publisher',
        sourceType: 'publisher',
        title: '出版社页面',
        url: 'https://example.com/book',
        summary: null,
      },
    ],
    fieldProvenance: [
      'title',
      'authors',
      'publishers',
      'publishedDate',
      'pageCount',
      'languages',
      'isbn13',
      'subjects',
      'summary',
    ].map((field) => ({
      field,
      sourceIds: ['source:publisher'],
    })) as BookCatalogCandidate['fieldProvenance'],
    ...overrides,
  };
}

function qwenResponse(value: unknown, headers: Record<string, string> = {}): Response {
  return new Response(
    JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
    }),
    { headers: { 'content-type': 'application/json', ...headers } },
  );
}

describe('Qwen web catalog providers', () => {
  it('sends only the public toy query, enables web search, and validates sources', async () => {
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValue(qwenResponse({ candidates: [toyCandidate()] }));
    const provider = new QwenWebToyCatalogLookupProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: fetcher,
      testOnlyNow: vi.fn().mockReturnValueOnce(1_000).mockReturnValueOnce(1_017),
    });

    await expect(provider.lookup(toyRequest)).resolves.toMatchObject({
      provider: 'qwen_web_toy_lookup',
      candidates: [{ name: '示例磁力片' }],
      latencyMs: 17,
      correlationId: 'toy-lookup-1',
    });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(QWEN_WEB_CATALOG_ENDPOINT);
    expect(init.headers['authorization']).toBe('Bearer secret-api-key');
    const body = JSON.parse(init.body ?? '') as Record<string, unknown>;
    expect(body['enable_search']).toBe(true);
    expect(body['search_options']).toEqual({ forced_search: true });
    expect(body['model']).toBe(DEFAULT_QWEN_WEB_CATALOG_MODEL);
    expect(body['model']).toBe('qwen-plus');
    expect(body).not.toHaveProperty('max_completion_tokens');
    const messages = body['messages'] as { role: string; content: string }[];
    expect(messages[0]?.content).toContain('credential-free HTTPS URL');
    expect(messages[0]?.content).toContain('valid GS1 GTIN check digit');
    expect(messages[0]?.content).toContain('evidenceLevel=professional');
    expect(messages[0]?.content).toContain('minMonths less than or equal to maxMonths');
    expect(messages[0]?.content).toContain(
      'return that candidate instead of an empty candidates array',
    );
    expect(messages[0]?.content).toContain('return null or an empty array for that field');
    const disclosed = JSON.parse(messages[1]!.content) as Record<string, unknown>;
    expect(disclosed).toEqual({
      schemaVersion: '1',
      limit: 5,
      query: toyRequest.query,
    });
    expect(JSON.stringify(disclosed)).not.toContain('correlationId');
  });

  it('treats a barcode-only toy query as a valid strong identity anchor', async () => {
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValue(qwenResponse({ candidates: [toyCandidate()] }));
    const provider = new QwenWebToyCatalogLookupProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: fetcher,
    });

    await expect(
      provider.lookup({
        ...toyRequest,
        query: { barcode: '6901234567892', locale: 'zh-CN', region: 'CN' },
      }),
    ).resolves.toMatchObject({ provider: 'qwen_web_toy_lookup' });

    const body = JSON.parse(fetcher.mock.calls[0]![1].body ?? '') as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]?.content).toContain('barcode-only query');
    expect(JSON.parse(body.messages[1]?.content ?? '')).toMatchObject({
      query: { barcode: '6901234567892', locale: 'zh-CN', region: 'CN' },
    });
  });

  it('isolates invalid toy candidates and keeps the first valid duplicate identifier', async () => {
    const dangling = toyCandidate({
      fieldProvenance: [{ field: 'name', sourceIds: ['source:missing'] }],
    });
    const incompleteProvenance = toyCandidate({
      fieldProvenance: toyCandidate()
        .fieldProvenance.filter(({ field }) => field !== 'toyTypes')
        .map((entry) =>
          entry.field === 'brand' ? { ...entry, sourceIds: ['source:missing'] } : entry,
        ),
      abilities: [
        { ...toyCandidate().abilities[0]!, evidenceLevel: 'professional' },
        toyCandidate().abilities[1]!,
      ],
    });
    const secondValid = toyCandidate({
      externalId: 'toy:example-2',
      name: '第二个有效候选',
    });
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      qwenResponse({
        candidates: [
          incompleteProvenance,
          toyCandidate(),
          toyCandidate({ name: '重复项不应覆盖首项' }),
          dangling,
          secondValid,
        ],
      }),
    );
    const provider = new QwenWebToyCatalogLookupProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: fetcher,
    });

    const result = await provider.lookup(toyRequest);
    expect(result).toMatchObject({
      candidates: [
        {
          externalId: 'toy:example-1',
          name: '示例磁力片',
          brand: null,
          toyTypes: [],
          abilities: [{ dimension: 'imagination_creativity' }],
        },
        { externalId: 'toy:example-2', name: '第二个有效候选' },
      ],
    });
    expect(result.candidates[0]?.fieldProvenance.map(({ field }) => field)).not.toContain('brand');
    expect(result.candidates[0]?.fieldProvenance.map(({ field }) => field)).not.toContain(
      'toyTypes',
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('rejects an over-limit collection, an all-invalid collection, malformed JSON, and oversized output', async () => {
    const invalid = toyCandidate({
      fieldProvenance: [{ field: 'name', sourceIds: ['source:missing'] }],
    });
    const overLimit = Array.from({ length: 6 }, (_, index) =>
      toyCandidate({ externalId: `toy:over-limit-${index}` }),
    );
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValueOnce(qwenResponse({ candidates: overLimit }))
      .mockResolvedValueOnce(qwenResponse({ candidates: [invalid] }))
      .mockResolvedValueOnce(
        new Response('{broken', { headers: { 'content-type': 'application/json' } }),
      )
      .mockResolvedValueOnce(
        qwenResponse({ candidates: [] }, { 'content-length': String(512 * 1_024 + 1) }),
      );
    const provider = new QwenWebToyCatalogLookupProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: fetcher,
    });

    for (let index = 0; index < 4; index += 1) {
      await expect(provider.lookup(toyRequest)).rejects.toMatchObject({
        code: 'PROVIDER_INVALID_OUTPUT',
      });
    }
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('maps authentication, timeout, and caller cancellation to redacted errors', async () => {
    const denied = new QwenWebToyCatalogLookupProvider({
      apiKey: 'must-not-leak',
      testOnlyFetch: async () => new Response('{}', { status: 401 }),
    });
    const deniedError = await denied.lookup(toyRequest).catch((error: unknown) => error);
    expect(deniedError).toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED' });
    expect(String(deniedError)).not.toContain('must-not-leak');

    const hanging: CatalogLookupFetch = async (_url, init) =>
      await new Promise<Response>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('private fetch error')), {
          once: true,
        });
      });
    const provider = new QwenWebToyCatalogLookupProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: hanging,
    });
    await expect(provider.lookup({ ...toyRequest, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
    });

    const controller = new AbortController();
    const pending = provider.lookup({ ...toyRequest, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'PROVIDER_ABORTED' });
  });

  it('exposes book enrichment as an explicit independent adapter', async () => {
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValue(qwenResponse({ candidates: [bookCandidate()] }));
    const provider = new QwenWebBookEnrichmentProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: fetcher,
    });
    await expect(
      provider.lookup({
        query: { title: '示例图书', locale: 'zh-CN' },
        limit: 10,
        correlationId: 'book-lookup-1',
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({
      provider: 'qwen_web_book_enrichment',
      descriptor: { catalog: 'book', capability: 'catalog_lookup' },
      candidates: [{ editionId: 'book:edition-1' }],
    });
    expect(fetcher).toHaveBeenCalledOnce();
    const body = JSON.parse(fetcher.mock.calls[0]![1].body ?? '') as Record<string, unknown>;
    const messages = body['messages'] as { role: string; content: string }[];
    const format = body['response_format'] as {
      json_schema: {
        schema: {
          properties: {
            candidates: {
              items: {
                properties: {
                  sources: { items: { properties: { summary: unknown } } };
                  summary: unknown;
                };
              };
            };
          };
        };
      };
    };
    const candidateSchema = format.json_schema.schema.properties.candidates.items.properties;
    expect(candidateSchema.sources.items.properties.summary).toEqual({
      type: ['string', 'null'],
    });
    expect(candidateSchema.summary).toMatchObject({
      anyOf: [{ type: 'string', maxLength: 4_000 }, { type: 'null' }],
    });
    expect(body['model']).toBe(DEFAULT_QWEN_WEB_CATALOG_MODEL);
    expect(body['model']).toBe('qwen-plus');
    expect(body).not.toHaveProperty('max_completion_tokens');
    expect(messages[0]?.content).toContain('credential-free HTTPS URL');
    expect(messages[0]?.content).toContain('checksum is valid');
    expect(messages[0]?.content).toContain('minMonths less than or equal to maxMonths');
    expect(messages[0]?.content).toContain(
      'return that candidate instead of an empty candidates array',
    );
    expect(messages[0]?.content).toContain('return null or an empty array for that field');
  });

  it('clears unsupported optional book fields, isolates invalid candidates, and keeps valid editions', async () => {
    const candidate = bookCandidate();
    const invalid = bookCandidate({
      externalId: 'book:invalid',
      fieldProvenance: candidate.fieldProvenance
        .filter(({ field }) => field !== 'authors')
        .map((entry) =>
          entry.field === 'publishedDate' ? { ...entry, sourceIds: ['source:missing'] } : entry,
        ),
    });
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      qwenResponse({
        candidates: [invalid, candidate, bookCandidate({ title: '重复项不应覆盖首项' })],
      }),
    );
    const provider = new QwenWebBookEnrichmentProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: fetcher,
    });

    const result = await provider.lookup({
      query: { title: '示例图书', locale: 'zh-CN' },
      limit: 10,
      correlationId: 'book-lookup-isolation',
      timeoutMs: 100,
    });
    expect(result).toMatchObject({
      candidates: [
        {
          externalId: 'book:invalid',
          title: '示例图书',
          authors: [],
          publishedDate: null,
        },
        { externalId: 'book:example-1', title: '示例图书' },
      ],
    });
    expect(result.candidates[0]?.fieldProvenance.map(({ field }) => field)).not.toContain(
      'authors',
    );
    expect(result.candidates[0]?.fieldProvenance.map(({ field }) => field)).not.toContain(
      'publishedDate',
    );
  });

  it('keeps a sourced Qwen book title when optional values fail validation', async () => {
    const book = bookCandidate();
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      qwenResponse({
        candidates: [
          { ...book, externalId: '', title: '无标识' },
          {
            ...book,
            isbn13: '9780306406158',
            pageCount: 0,
            subjects: ['中'.repeat(34)],
            fieldProvenance: [
              ...book.fieldProvenance,
              ...['isbn13', 'pageCount', 'subjects'].map((field) => ({
                field,
                sourceIds: [book.sources[0]!.sourceId],
              })),
            ],
          },
        ],
      }),
    );
    const provider = new QwenWebBookEnrichmentProvider({
      apiKey: 'synthetic',
      testOnlyFetch: fetcher,
    });

    const result = await provider.lookup({
      query: { title: book.title, locale: 'zh-CN' },
      limit: 3,
      correlationId: 'optional-book-fields',
      timeoutMs: 100,
    });

    expect(result.candidates).toMatchObject([
      { title: book.title, isbn13: null, pageCount: null, subjects: [], authors: book.authors },
    ]);
    expect(result.candidates[0]?.omittedFields).toEqual(['pageCount', 'isbn13', 'subjects']);
    expect(result.candidates[0]?.fieldProvenance.map(({ field }) => field)).toEqual(
      book.fieldProvenance
        .map(({ field }) => field)
        .filter((field) => !['isbn13', 'pageCount', 'subjects'].includes(field)),
    );
  });

  it.each([
    [undefined, null],
    [null, null],
    ['   ', null],
    [42, null],
    ['中'.repeat(200), '中'.repeat(200)],
    ['中'.repeat(201), '中'.repeat(201)],
  ])(
    'isolates source rows and optional summaries independently (%#)',
    async (summary, expected) => {
      const book = bookCandidate();
      const source = { ...book.sources[0]!, summary, redundantSourceField: 'strip' };
      const bad = { ...source, sourceId: 'source:bad', url: 'http://example.com/invalid' };
      const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
        qwenResponse({
          candidates: [
            { ...book, sources: [bad] },
            {
              ...book,
              redundantCandidateField: 'strip',
              sources: [bad, 42, { ...source, sourceId: 'source:unrelated' }, source, source],
              fieldProvenance: [
                { field: 'title', sourceIds: [bad.sourceId, source.sourceId] },
                { field: 'authors', sourceIds: [bad.sourceId] },
              ],
            },
          ],
        }),
      );
      const result = await new QwenWebBookEnrichmentProvider({
        apiKey: 'synthetic',
        testOnlyFetch: fetcher,
      }).lookup({
        query: { title: book.title, locale: 'zh-CN' },
        limit: 2,
        correlationId: 'source-isolation',
        timeoutMs: 100,
      });

      expect(result.hasDiscardedCandidates).toBe(true);
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]).toMatchObject({
        title: book.title,
        authors: [],
        sources: [{ ...book.sources[0], summary: expected }],
        fieldProvenance: [{ field: 'title', sourceIds: [source.sourceId] }],
      });
      expect(result.candidates[0]).not.toHaveProperty('redundantCandidateField');
      expect(result.candidates[0]?.sources[0]).not.toHaveProperty('redundantSourceField');
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it('quarantines every conflicting source ID and preserves only independent title evidence', async () => {
    const book = bookCandidate();
    const original = book.sources[0]!;
    const conflicting = { ...original, url: 'https://example.net/different' };
    const independent = { ...original, sourceId: 'source:independent' };
    const fixture = {
      ...book,
      sources: [original, conflicting, original, independent],
      fieldProvenance: [
        { field: 'title', sourceIds: [original.sourceId, independent.sourceId] },
        { field: 'authors', sourceIds: [original.sourceId] },
      ],
    };
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValueOnce(
        qwenResponse({ candidates: [{ ...fixture, sources: [original, conflicting] }, fixture] }),
      )
      .mockResolvedValueOnce(
        qwenResponse({ candidates: [{ ...fixture, sources: [original, conflicting] }] }),
      )
      .mockResolvedValueOnce(
        qwenResponse({
          candidates: [{ ...fixture, sources: [{ ...original, sourceType: 'retailer_or_media' }] }],
        }),
      );
    const provider = new QwenWebBookEnrichmentProvider({
      apiKey: 'synthetic',
      testOnlyFetch: fetcher,
    });
    const lookup = () =>
      provider.lookup({
        query: { title: book.title, locale: 'zh-CN' },
        limit: 2,
        correlationId: 'conflicting-sources',
        timeoutMs: 100,
      });

    await expect(lookup()).resolves.toMatchObject({
      hasDiscardedCandidates: true,
      candidates: [
        {
          title: book.title,
          sources: [independent],
          authors: [],
          fieldProvenance: [{ field: 'title', sourceIds: [independent.sourceId] }],
        },
      ],
    });
    await expect(lookup()).rejects.toBeInstanceOf(QwenBookMissingTitleSourceError);
    await expect(lookup()).rejects.toBeInstanceOf(QwenBookMissingTitleSourceError);
  });

  it('rejects a book candidate when its required title lacks source provenance', async () => {
    const candidate = bookCandidate();
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      qwenResponse({
        candidates: [
          {
            ...candidate,
            fieldProvenance: candidate.fieldProvenance.filter(({ field }) => field !== 'title'),
          },
        ],
      }),
    );
    const provider = new QwenWebBookEnrichmentProvider({
      apiKey: 'secret-api-key',
      testOnlyFetch: fetcher,
    });

    await expect(
      provider.lookup({
        query: { title: '示例图书', locale: 'zh-CN' },
        limit: 10,
        correlationId: 'book-lookup-incomplete-provenance',
        timeoutMs: 100,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
  });
});
