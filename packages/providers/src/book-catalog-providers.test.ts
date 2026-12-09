import { describe, expect, it, vi } from 'vitest';

import type { CatalogLookupFetch } from './catalog-lookup-http.js';
import {
  GOOGLE_BOOKS_ENDPOINT,
  GoogleBooksBookCatalogLookupProvider,
} from './google-books-book-catalog.js';
import {
  OPEN_LIBRARY_ENDPOINT,
  OpenLibraryBookCatalogLookupProvider,
} from './open-library-book-catalog.js';

function jsonResponse(value: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(value), {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
}

describe('structured book catalog providers', () => {
  it('keeps valid Google Books volumes and clears only malformed optional fields', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        totalItems: 3,
        items: [
          {
            id: 'partial',
            volumeInfo: { title: '合成图书', pageCount: 0, publisher: '示例出版社' },
          },
          { id: 'invalid', volumeInfo: { title: 42 } },
          { id: 'complete', volumeInfo: { title: '另一合成图书', pageCount: 48 } },
        ],
      }),
    );
    const provider = new GoogleBooksBookCatalogLookupProvider({ testOnlyFetch: fetcher });

    const result = await provider.lookup({
      query: { title: '合成图书', locale: 'zh-CN' },
      limit: 3,
      correlationId: 'google-partial-volumes',
      timeoutMs: 100,
    });

    expect(result.candidates).toMatchObject([
      {
        externalId: 'google-books:partial',
        omittedFields: ['pageCount'],
        pageCount: null,
        publishers: ['示例出版社'],
        fieldProvenance: [{ field: 'title' }, { field: 'publishers' }],
      },
      { externalId: 'google-books:complete', pageCount: 48 },
    ]);
    expect(result.candidates[1]).not.toHaveProperty('omittedFields');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('looks up one concrete Open Library edition by normalized ISBN', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        'ISBN:9780306406157': {
          bib_key: 'ISBN:9780306406157',
          title: 'The Example Book',
          authors: [{ name: 'A. Author' }],
          publishers: [{ name: 'Example Press' }],
          publish_date: '1980',
          number_of_pages: 96,
          identifiers: {
            isbn_13: ['9780306406157'],
            openlibrary: ['OL123M'],
          },
          cover: { medium: 'http://covers.openlibrary.org/b/id/123-M.jpg' },
          subjects: [{ name: 'Children' }],
        },
      }),
    );
    const provider = new OpenLibraryBookCatalogLookupProvider({
      testOnlyFetch: fetcher,
      testOnlyNow: vi.fn().mockReturnValueOnce(50).mockReturnValueOnce(58),
    });

    await expect(
      provider.lookup({
        query: { isbn: '978-0-306-40615-7', locale: 'zh-CN' },
        limit: 10,
        correlationId: 'open-library-1',
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({
      provider: 'open_library_book_lookup',
      latencyMs: 8,
      candidates: [
        {
          editionId: 'openlibrary:OL123M',
          isbn13: '9780306406157',
          coverUrl: 'https://covers.openlibrary.org/b/id/123-M.jpg',
        },
      ],
    });
    const requested = new URL(fetcher.mock.calls[0]![0]);
    expect(`${requested.origin}${requested.pathname}`).toBe(`${OPEN_LIBRARY_ENDPOINT}/api/books`);
    expect(requested.searchParams.get('bibkeys')).toBe('ISBN:9780306406157');
  });

  it('uses the query-matched Open Library edition projection without work aggregates or N+1 fetches', async () => {
    const document = {
      key: '/works/OL100W',
      title: '跨版本聚合标题',
      author_name: ['甲版作者', '乙版作者'],
      publisher: ['甲版出版社', '乙版出版社'],
      publish_date: ['1999', '2024'],
      isbn: ['9780306406157', '9781861972712'],
      number_of_pages_median: 999,
      edition_key: ['OL101M'],
      editions: {
        docs: [
          {
            key: '/books/OL100M',
            title: '甲版标题',
            author_name: ['甲版作者'],
            publisher: ['甲版出版社'],
            publish_date: ['1999-01-01'],
            number_of_pages_median: 32,
            isbn: ['9780306406157'],
            language: ['chi'],
            subject: ['儿童绘本'],
            cover_i: 321,
            physical_format: ['精装'],
            edition_name: ['第一版'],
          },
        ],
      },
    };
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValueOnce(jsonResponse({ numFound: 1, docs: [document] }))
      .mockResolvedValueOnce(jsonResponse({ numFound: 2, docs: [document, document] }));
    const provider = new OpenLibraryBookCatalogLookupProvider({ testOnlyFetch: fetcher });
    const request = {
      query: { title: '中文绘本', author: '作者', locale: 'zh-CN' },
      limit: 1,
      correlationId: 'open-library-2',
      timeoutMs: 100,
    } as const;

    await expect(provider.lookup(request)).resolves.toMatchObject({
      candidates: [
        {
          externalId: 'openlibrary:OL100M',
          workId: 'openlibrary:OL100W',
          editionId: 'openlibrary:OL100M',
          title: '甲版标题',
          authors: ['甲版作者'],
          publishers: ['甲版出版社'],
          publishedDate: '1999-01-01',
          pageCount: 32,
          isbn13: '9780306406157',
          languages: ['chi'],
          binding: '精装',
          editionStatement: '第一版',
          coverUrl: 'https://covers.openlibrary.org/b/id/321-M.jpg',
          sources: [
            {
              sourceId: 'openlibrary:edition:OL100M',
              url: `${OPEN_LIBRARY_ENDPOINT}/books/OL100M`,
            },
          ],
        },
      ],
    });
    const searchRequest = new URL(fetcher.mock.calls[0]![0]);
    expect(searchRequest.searchParams.get('lang')).toBe('zh');
    expect(searchRequest.searchParams.has('language')).toBe(false);
    expect(searchRequest.searchParams.get('fields')).toContain('editions.key');
    expect(searchRequest.searchParams.get('fields')).toContain('editions.author_name');
    expect(fetcher.mock.calls[0]![1].headers['user-agent']).toBe(
      'parenting-assistant-local-alpha/0.1',
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(provider.lookup(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('normalizes OCR whitespace only in the outbound Open Library search query', async () => {
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValue(jsonResponse({ numFound: 0, docs: [] }));
    const provider = new OpenLibraryBookCatalogLookupProvider({ testOnlyFetch: fetcher });
    const request = {
      query: {
        title: '  猜　猜\t我 2024   Edition  ',
        author: '  Eric   Carle  ',
        publisher: '  中 华   Press  ',
        locale: 'zh-CN',
      },
      limit: 5,
      correlationId: 'open-library-normalized-query',
      timeoutMs: 100,
    } as const;

    await expect(provider.lookup(request)).resolves.toMatchObject({ candidates: [] });

    const searchRequest = new URL(fetcher.mock.calls[0]![0]);
    expect(searchRequest.searchParams.get('title')).toBe('猜猜我 2024 Edition');
    expect(searchRequest.searchParams.get('author')).toBe('Eric Carle');
    expect(searchRequest.searchParams.get('publisher')).toBe('中华 Press');
    expect(request.query).toEqual({
      title: '  猜　猜\t我 2024   Edition  ',
      author: '  Eric   Carle  ',
      publisher: '  中 华   Press  ',
      locale: 'zh-CN',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('skips Open Library work results that do not identify a concrete edition', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        numFound: 2,
        docs: [
          { key: '/works/OL100W' },
          { key: '/works/OL101W', edition_key: ['OL-WRONG-M'], editions: { docs: [] } },
        ],
      }),
    );
    const provider = new OpenLibraryBookCatalogLookupProvider({ testOnlyFetch: fetcher });

    await expect(
      provider.lookup({
        query: { title: '无明确版次', locale: 'zh-CN' },
        limit: 2,
        correlationId: 'open-library-no-edition',
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({ candidates: [] });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('skips malformed Open Library matches and accepts missing-cover sentinels', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        docs: [
          { wrong: 'shape' },
          {
            key: '/works/OL200W',
            editions: {
              docs: [
                { key: '/books/OL-BAD-M', title: 42 },
                {
                  key: '/books/OL200M',
                  title: '无封面版本',
                  cover_i: -1,
                  subject: ['中'.repeat(34)],
                  publisher: ['示例出版社'],
                },
              ],
            },
          },
          {
            key: '/works/OL201W',
            editions: { docs: [{ key: '/books/OL201M', title: '空封面版本', cover_i: null }] },
          },
        ],
      }),
    );
    const provider = new OpenLibraryBookCatalogLookupProvider({ testOnlyFetch: fetcher });
    const result = await provider.lookup({
      query: { title: '无封面', locale: 'zh-CN' },
      limit: 3,
      correlationId: 'open-library-partial',
      timeoutMs: 100,
    });

    expect(result.candidates).toMatchObject([
      {
        editionId: 'openlibrary:OL200M',
        omittedFields: ['subjects'],
        coverUrl: null,
        subjects: [],
        publishers: ['示例出版社'],
        fieldProvenance: [{ field: 'title' }, { field: 'publishers' }],
      },
      { editionId: 'openlibrary:OL201M', coverUrl: null },
    ]);
    expect(result.candidates[1]).not.toHaveProperty('omittedFields');
    expect(result.candidates.flatMap(({ fieldProvenance }) => fieldProvenance)).not.toContainEqual(
      expect.objectContaining({ field: 'coverUrl' }),
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: 'missing', raw: undefined, isbn13: null, omitted: false },
    { label: 'null', raw: null, isbn13: null, omitted: false },
    { label: 'empty', raw: [], isbn13: null, omitted: false },
    { label: 'valid', raw: ['978-0-306-40615-7'], isbn13: '9780306406157', omitted: false },
    { label: 'short', raw: ['123'], isbn13: null, omitted: true },
    { label: 'checksum', raw: ['9780306406158'], isbn13: null, omitted: true },
    {
      label: 'long and valid',
      raw: ['1'.repeat(30), '9780306406157'],
      isbn13: '9780306406157',
      omitted: true,
    },
    {
      label: 'checksum and valid',
      raw: ['9780306406158', '9780306406157'],
      isbn13: '9780306406157',
      omitted: true,
    },
    {
      label: 'mixed types',
      raw: [123, { ignored: true }, '9780306406157'],
      isbn13: '9780306406157',
      omitted: true,
    },
    { label: 'scalar string', raw: '9780306406157', isbn13: null, omitted: true },
    { label: 'scalar number', raw: 123, isbn13: null, omitted: true },
    { label: 'scalar object', raw: { ignored: true }, isbn13: null, omitted: true },
  ])(
    'reports Search ISBN omissions only after discarding raw data ($label)',
    async ({ raw, isbn13, omitted }) => {
      const provider = new OpenLibraryBookCatalogLookupProvider({
        testOnlyFetch: vi.fn<CatalogLookupFetch>().mockResolvedValue(
          jsonResponse({
            docs: [
              {
                key: '/works/OL1W',
                editions: { docs: [{ key: '/books/OL1M', title: '合成图书', isbn: raw }] },
              },
              {
                key: '/works/OL2W',
                editions: {
                  docs: [{ key: '/books/OL2M', title: '有效同批图书', isbn: ['9780306406157'] }],
                },
              },
            ],
          }),
        ),
      });
      const { candidates } = await provider.lookup({
        query: { title: '合成图书', locale: 'zh-CN' },
        limit: 2,
        correlationId: 'open-library-raw-isbn',
        timeoutMs: 100,
      });

      expect(candidates).toHaveLength(2);
      expect(candidates[0]).toMatchObject({
        title: '合成图书',
        isbn10: null,
        isbn13,
        sources: [{ url: 'https://openlibrary.org/books/OL1M' }],
        fieldProvenance:
          isbn13 === null ? [{ field: 'title' }] : [{ field: 'title' }, { field: 'isbn13' }],
      });
      if (omitted) expect(candidates[0]?.omittedFields).toEqual(['isbn']);
      else expect(candidates[0]).not.toHaveProperty('omittedFields');
      expect(candidates[1]).toMatchObject({ title: '有效同批图书', isbn13: '9780306406157' });
      expect(candidates[1]).not.toHaveProperty('omittedFields');
    },
  );

  it('emits provenance only for present Open Library ISBN fields', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        'ISBN:9780306406157': {
          title: '稀疏书目',
          identifiers: { isbn_13: ['9780306406157'] },
        },
      }),
    );
    const provider = new OpenLibraryBookCatalogLookupProvider({ testOnlyFetch: fetcher });
    const result = await provider.lookup({
      query: { isbn: '9780306406157', locale: 'zh-CN' },
      limit: 1,
      correlationId: 'open-library-sparse',
      timeoutMs: 100,
    });

    expect(result.candidates[0]).toMatchObject({ isbn10: null, isbn13: '9780306406157' });
    expect(result.candidates[0]?.fieldProvenance.map(({ field }) => field)).toEqual([
      'title',
      'isbn13',
    ]);
  });

  it('queries Google Books without disclosing correlation data and maps a volume', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        totalItems: 1,
        items: [
          {
            id: 'volume_1',
            volumeInfo: {
              title: 'Example Book',
              authors: ['A. Author'],
              publisher: 'Example Press',
              publishedDate: '1980-01-01',
              description: 'Short description',
              industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780306406157' }],
              pageCount: 96,
              printType: 'BOOK',
              categories: ['Children'],
              language: 'en',
              imageLinks: { thumbnail: 'http://books.google.com/books/content?id=volume_1' },
            },
          },
        ],
      }),
    );
    const provider = new GoogleBooksBookCatalogLookupProvider({
      apiKey: 'google-key',
      testOnlyFetch: fetcher,
    });
    await expect(
      provider.lookup({
        query: { title: 'Example Book', author: 'A. Author', locale: 'en-US' },
        limit: 10,
        correlationId: 'google-books-1',
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({
      provider: 'google_books_book_lookup',
      candidates: [
        {
          editionId: 'google-books:volume_1',
          isbn13: '9780306406157',
          binding: null,
          coverUrl: 'https://books.google.com/books/content?id=volume_1',
        },
      ],
    });
    const requested = new URL(fetcher.mock.calls[0]![0]);
    expect(`${requested.origin}${requested.pathname}`).toBe(GOOGLE_BOOKS_ENDPOINT);
    expect(requested.searchParams.get('q')).toBe('intitle:Example Book inauthor:A. Author');
    expect(requested.searchParams.get('key')).toBe('google-key');
    expect(requested.toString()).not.toContain('google-books-1');
  });

  it('does not treat Google printType as binding and omits provenance for absent ISBN fields', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        totalItems: 1,
        items: [
          {
            id: 'sparse_volume',
            volumeInfo: {
              title: 'Sparse Book',
              printType: 'BOOK',
              industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780306406157' }],
            },
          },
        ],
      }),
    );
    const provider = new GoogleBooksBookCatalogLookupProvider({ testOnlyFetch: fetcher });
    const result = await provider.lookup({
      query: { title: 'Sparse Book', locale: 'en-US' },
      limit: 1,
      correlationId: 'google-books-sparse',
      timeoutMs: 100,
    });

    expect(result.candidates[0]).toMatchObject({ binding: null, isbn10: null });
    expect(result.candidates[0]?.fieldProvenance.map(({ field }) => field)).toEqual([
      'title',
      'isbn13',
    ]);
  });

  it('keeps an exact Google Books ISBN lookup independent of locale and stale metadata hints', async () => {
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        totalItems: 1,
        items: [{ id: 'isbn_volume', volumeInfo: { title: 'Exact ISBN edition' } }],
      }),
    );
    const provider = new GoogleBooksBookCatalogLookupProvider({ testOnlyFetch: fetcher });

    await provider.lookup({
      query: {
        isbn: '978-0-306-40615-7',
        title: '可能过时的书名',
        author: '可能过时的作者',
        publisher: '可能过时的出版社',
        locale: 'zh-CN',
      },
      limit: 1,
      correlationId: 'google-books-exact-isbn',
      timeoutMs: 100,
    });

    const requested = new URL(fetcher.mock.calls[0]![0]);
    expect(requested.searchParams.get('q')).toBe('isbn:9780306406157');
    expect(requested.searchParams.has('langRestrict')).toBe(false);
  });

  it('truncates Unicode descriptions and source titles by UTF-8 bytes', async () => {
    const title = '童'.repeat(96);
    const fetcher = vi.fn<CatalogLookupFetch>().mockResolvedValue(
      jsonResponse({
        totalItems: 1,
        items: [
          {
            id: 'unicode_volume',
            volumeInfo: { title, description: '😀'.repeat(1_500) },
          },
        ],
      }),
    );
    const provider = new GoogleBooksBookCatalogLookupProvider({ testOnlyFetch: fetcher });
    const result = await provider.lookup({
      query: { title, locale: 'zh-CN' },
      limit: 1,
      correlationId: 'google-books-unicode',
      timeoutMs: 100,
    });
    const candidate = result.candidates[0]!;

    expect(new TextEncoder().encode(candidate.summary ?? '').byteLength).toBe(4_000);
    expect(new TextEncoder().encode(candidate.sources[0]!.title).byteLength).toBeLessThanOrEqual(
      300,
    );
    expect(candidate.summary?.endsWith('\ud83d')).toBe(false);
    expect(candidate.sources[0]!.title.endsWith('\ud83d')).toBe(false);
  });

  it('maps public API failures and response bounds without a second provider call', async () => {
    const fetcher = vi
      .fn<CatalogLookupFetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(
        new Response('{}', {
          headers: {
            'content-type': 'application/json',
            'content-length': String(2 * 1_024 * 1_024 + 1),
          },
        }),
      );
    const provider = new GoogleBooksBookCatalogLookupProvider({ testOnlyFetch: fetcher });
    const request = {
      query: { title: 'Example', locale: 'en-US' },
      limit: 10,
      correlationId: 'google-books-2',
      timeoutMs: 100,
    } as const;
    await expect(provider.lookup(request)).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
    });
    await expect(provider.lookup(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
