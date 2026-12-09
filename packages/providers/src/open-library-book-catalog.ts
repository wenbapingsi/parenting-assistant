import { z } from 'zod';

import {
  CATALOG_LOOKUP_CAPABILITY_ID,
  parseBookCatalogCandidate,
  suppliedBookCover,
  bookCatalogLookupRequestSchema,
  normalizeIsbn,
  truncateUtf8Text,
  type BookCatalogCandidate,
  type BookCatalogLookupProvider,
  type BookCatalogLookupRequest,
  type BookCatalogLookupResult,
  type BookCatalogProvenanceField,
  type CatalogFieldProvenance,
  type CatalogLookupProviderDescriptor,
  type CatalogLookupSource,
} from './catalog-lookup.js';
import {
  defaultCatalogLookupFetch,
  fetchBoundedCatalogJson,
  invalidCatalogOutput,
  type CatalogLookupFetch,
} from './catalog-lookup-http.js';
import { ProviderOperationError, parseProviderInput, runAbortable } from './provider-errors.js';

export const OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID = 'open_library_book_lookup' as const;
export const OPEN_LIBRARY_ENDPOINT = 'https://openlibrary.org' as const;
export const MAX_OPEN_LIBRARY_RESPONSE_BYTES = 1_024 * 1_024;

const boundedString = (maximum: number): z.ZodString => z.string().trim().min(1).max(maximum);
const optionalStringArray = (maximumItems: number, maximumLength: number) =>
  z.array(boundedString(maximumLength)).max(maximumItems).optional().catch(undefined);

const rawEntrySchema = z.looseObject({});

const searchEditionSchema = z
  .object({
    key: boundedString(160),
    title: boundedString(300),
    subtitle: boundedString(300).optional().catch(undefined),
    author_name: optionalStringArray(64, 160),
    publisher: optionalStringArray(64, 200),
    publish_date: z
      .union([boundedString(40), z.array(boundedString(40)).max(64)])
      .optional()
      .catch(undefined),
    number_of_pages_median: z.number().int().min(1).max(100_000).optional().catch(undefined),
    isbn: z
      .array(boundedString(24).optional().catch(undefined))
      .max(128)
      .transform((values) => values.filter((value) => value !== undefined))
      .optional()
      .catch(undefined),
    language: optionalStringArray(64, 160),
    subject: optionalStringArray(128, 100),
    cover_i: z.number().int().nullable().optional().catch(undefined),
    physical_format: z
      .union([boundedString(80), z.array(boundedString(80)).max(32)])
      .optional()
      .catch(undefined),
    edition_name: z
      .union([boundedString(120), z.array(boundedString(120)).max(32)])
      .optional()
      .catch(undefined),
  })
  .passthrough();

const searchDocumentSchema = z
  .object({
    key: boundedString(160),
    editions: z
      .object({
        docs: z.array(z.unknown()).max(100),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const searchEnvelopeSchema = z
  .object({
    docs: z.array(z.unknown()).max(100),
    numFound: z.number().int().nonnegative().optional(),
  })
  .passthrough();

const booksApiEntrySchema = z
  .object({
    bib_key: boundedString(80).optional().catch(undefined),
    info_url: z.string().max(4_096).optional().catch(undefined),
    title: boundedString(300),
    subtitle: boundedString(300).optional().catch(undefined),
    authors: z
      .array(z.object({ name: boundedString(160) }).passthrough())
      .max(64)
      .optional()
      .catch(undefined),
    publishers: z
      .array(z.object({ name: boundedString(200) }).passthrough())
      .max(64)
      .optional()
      .catch(undefined),
    publish_date: boundedString(40).optional().catch(undefined),
    number_of_pages: z.number().int().min(1).max(100_000).optional().catch(undefined),
    identifiers: z
      .object({
        isbn_10: optionalStringArray(64, 24),
        isbn_13: optionalStringArray(64, 24),
        openlibrary: optionalStringArray(64, 160),
      })
      .passthrough()
      .optional()
      .catch(undefined),
    cover: z
      .object({
        small: z.string().max(4_096).optional().catch(undefined),
        medium: z.string().max(4_096).optional().catch(undefined),
        large: z.string().max(4_096).optional().catch(undefined),
      })
      .passthrough()
      .optional()
      .catch(undefined),
    subjects: z
      .array(z.object({ name: boundedString(100) }).passthrough())
      .max(128)
      .optional()
      .catch(undefined),
  })
  .passthrough();

export type OpenLibraryBookCatalogProviderOptions = Readonly<{
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: CatalogLookupFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

const OPEN_LIBRARY_DESCRIPTOR: CatalogLookupProviderDescriptor = Object.freeze({
  capability: CATALOG_LOOKUP_CAPABILITY_ID,
  catalog: 'book',
  provider: OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID,
  model: null,
  region: 'public-global',
  retention: 'provider_default',
});

export class OpenLibraryBookCatalogLookupProvider implements BookCatalogLookupProvider {
  readonly provider = OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID;
  readonly descriptor = OPEN_LIBRARY_DESCRIPTOR;
  readonly #fetch: CatalogLookupFetch;
  readonly #now: () => number;

  constructor(options: OpenLibraryBookCatalogProviderOptions = {}) {
    if (
      (options.testOnlyFetch !== undefined && typeof options.testOnlyFetch !== 'function') ||
      (options.testOnlyNow !== undefined && typeof options.testOnlyNow !== 'function')
    ) {
      throw configurationError();
    }
    this.#fetch = options.testOnlyFetch ?? defaultCatalogLookupFetch;
    this.#now = options.testOnlyNow ?? Date.now;
    Object.freeze(this);
  }

  async lookup(request: BookCatalogLookupRequest): Promise<BookCatalogLookupResult> {
    const parsed = parseProviderInput(bookCatalogLookupRequestSchema, request);
    const startedAt = this.#now();
    const normalizedIsbn =
      parsed.query.isbn === undefined ? undefined : normalizeIsbn(parsed.query.isbn);
    if (normalizedIsbn === null) throw inputError();
    const result = await runAbortable(
      parsed.timeoutMs,
      async (operationSignal) => {
        if (normalizedIsbn !== undefined) {
          const decoded = await fetchOpenLibraryJson(
            this.#fetch,
            `${OPEN_LIBRARY_ENDPOINT}/api/books?bibkeys=${encodeURIComponent(`ISBN:${normalizedIsbn}`)}&format=json&jscmd=data`,
            parsed.timeoutMs,
            operationSignal,
          );
          return {
            candidates: candidatesFromBooksApi(decoded, normalizedIsbn),
            hasDiscardedCandidates: false,
          };
        }

        const decoded = await fetchOpenLibraryJson(
          this.#fetch,
          searchUrl(parsed.query, parsed.limit),
          parsed.timeoutMs,
          operationSignal,
        );
        return candidatesFromSearch(decoded, parsed.limit);
      },
      parsed.signal,
    );
    return Object.freeze({
      provider: this.provider,
      descriptor: this.descriptor,
      candidates: Object.freeze(result.candidates),
      ...(result.hasDiscardedCandidates ? { hasDiscardedCandidates: true as const } : {}),
      latencyMs: Math.max(0, this.#now() - startedAt),
      correlationId: parsed.correlationId,
    });
  }
}

function searchUrl(
  query: Readonly<{
    title?: string | undefined;
    author?: string | undefined;
    publisher?: string | undefined;
    locale: string;
  }>,
  limit: number,
): string {
  const url = new URL('/search.json', OPEN_LIBRARY_ENDPOINT);
  if (query.title !== undefined) {
    url.searchParams.set('title', normalizeOpenLibrarySearchTerm(query.title));
  }
  if (query.author !== undefined) {
    url.searchParams.set('author', normalizeOpenLibrarySearchTerm(query.author));
  }
  if (query.publisher !== undefined) {
    url.searchParams.set('publisher', normalizeOpenLibrarySearchTerm(query.publisher));
  }
  const language = openLibraryLanguage(query.locale);
  if (language !== undefined) url.searchParams.set('lang', language);
  url.searchParams.set(
    'fields',
    [
      'key',
      'editions',
      'editions.key',
      'editions.title',
      'editions.subtitle',
      'editions.author_name',
      'editions.publisher',
      'editions.publish_date',
      'editions.number_of_pages_median',
      'editions.isbn',
      'editions.language',
      'editions.subject',
      'editions.cover_i',
      'editions.physical_format',
      'editions.edition_name',
    ].join(','),
  );
  url.searchParams.set('limit', String(limit));
  return url.toString();
}

function normalizeOpenLibrarySearchTerm(value: string): string {
  return value
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1');
}

function openLibraryLanguage(locale: string): string | undefined {
  const language = locale.split('-', 1)[0]?.toLowerCase();
  return language !== undefined && /^[a-z]{2}$/u.test(language) ? language : undefined;
}

async function fetchOpenLibraryJson(
  fetcher: CatalogLookupFetch,
  url: string,
  timeoutMs: number,
  signal: AbortSignal,
  maximumResponseBytes = MAX_OPEN_LIBRARY_RESPONSE_BYTES,
): Promise<unknown> {
  return await fetchBoundedCatalogJson({
    fetcher,
    url,
    init: {
      method: 'GET',
      headers: Object.freeze({
        accept: 'application/json',
        'user-agent': 'parenting-assistant-local-alpha/0.1',
      }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    },
    timeoutMs,
    signal,
    maximumResponseBytes,
    providerName: 'Open Library',
  });
}

function candidatesFromSearch(
  decoded: unknown,
  limit: number,
): Readonly<{ candidates: readonly BookCatalogCandidate[]; hasDiscardedCandidates: boolean }> {
  const envelope = searchEnvelopeSchema.safeParse(decoded);
  if (!envelope.success || envelope.data.docs.length > limit) {
    throw invalidCatalogOutput('Open Library');
  }

  const candidates: BookCatalogCandidate[] = [];
  const seenEditionKeys = new Set<string>();
  let hasDiscardedCandidates = false;
  for (const rawDocument of envelope.data.docs) {
    const document = searchDocumentSchema.safeParse(rawDocument);
    const workKey = document.success
      ? normalizeOpenLibraryScopedKey(document.data.key, 'works')
      : null;
    if (!document.success || workKey === null) {
      hasDiscardedCandidates = true;
      continue;
    }
    for (const rawEdition of document.data.editions?.docs ?? []) {
      const edition = searchEditionSchema.safeParse(rawEdition);
      const editionKey = edition.success
        ? normalizeOpenLibraryScopedKey(edition.data.key, 'books')
        : null;
      if (!edition.success || editionKey === null) {
        hasDiscardedCandidates = true;
        continue;
      }
      if (seenEditionKeys.has(editionKey)) continue;
      const candidate = candidateFromSearchEdition(
        edition.data,
        editionKey,
        workKey,
        rawEntrySchema.parse(rawEdition),
      );
      if (candidate === null) {
        hasDiscardedCandidates = true;
        continue;
      }
      seenEditionKeys.add(editionKey);
      candidates.push(candidate);
      break;
    }
  }
  if (hasDiscardedCandidates && candidates.length === 0) throw invalidCatalogOutput('Open Library');
  return { candidates, hasDiscardedCandidates };
}
function candidateFromSearchEdition(
  item: z.infer<typeof searchEditionSchema>,
  editionKey: string,
  workKey: string,
  supplied: Record<string, unknown>,
): BookCatalogCandidate | null {
  const languages = (item.language ?? [])
    .map((language) => normalizeOpenLibraryScopedKey(language, 'languages'))
    .filter((value): value is string => value !== null)
    .slice(0, 12);
  const isbn10 = firstNormalizedIsbn(item.isbn, 10);
  const isbn13 = firstNormalizedIsbn(item.isbn, 13);
  const coverId =
    item.cover_i !== null && item.cover_i !== undefined && item.cover_i > 0
      ? item.cover_i
      : undefined;
  const publishedDate = Array.isArray(item.publish_date)
    ? (item.publish_date[0] ?? null)
    : (item.publish_date ?? null);
  const binding = Array.isArray(item.physical_format)
    ? (item.physical_format[0] ?? null)
    : (item.physical_format ?? null);
  const editionStatement = Array.isArray(item.edition_name)
    ? (item.edition_name[0] ?? null)
    : (item.edition_name ?? null);
  const source = sourceFor(
    `${OPEN_LIBRARY_ENDPOINT}/books/${encodeURIComponent(editionKey)}`,
    item.title,
    editionKey,
  );
  const fields: BookCatalogProvenanceField[] = [
    'title',
    ...(item.subtitle === undefined ? [] : ['subtitle' as const]),
    ...(item.author_name === undefined || item.author_name.length === 0
      ? []
      : ['authors' as const]),
    ...(item.publisher === undefined || item.publisher.length === 0 ? [] : ['publishers' as const]),
    ...(publishedDate === null ? [] : ['publishedDate' as const]),
    ...(editionStatement === null ? [] : ['editionStatement' as const]),
    ...(binding === null ? [] : ['binding' as const]),
    ...(item.number_of_pages_median === undefined ? [] : ['pageCount' as const]),
    ...(languages.length === 0 ? [] : ['languages' as const]),
    ...(isbn10 === null ? [] : ['isbn10' as const]),
    ...(isbn13 === null ? [] : ['isbn13' as const]),
    ...(item.subject === undefined || item.subject.length === 0 ? [] : ['subjects' as const]),
    ...(coverId === undefined ? [] : ['coverUrl' as const]),
  ];

  const rawIsbn = supplied['isbn'];
  const rawIsbns = Array.isArray(rawIsbn)
    ? rawIsbn.filter((value: unknown): value is string => typeof value === 'string')
    : [];
  const candidate = parseBookCatalogCandidate(
    {
      externalId: `openlibrary:${editionKey}`,
      workId: `openlibrary:${workKey}`,
      editionId: `openlibrary:${editionKey}`,
      title: item.title,
      subtitle: item.subtitle ?? null,
      authors: Object.freeze((item.author_name ?? []).slice(0, 24)),
      translators: Object.freeze([]),
      illustrators: Object.freeze([]),
      publishers: Object.freeze((item.publisher ?? []).slice(0, 12)),
      publishedDate,
      editionStatement,
      binding,
      pageCount: item.number_of_pages_median ?? null,
      languages: Object.freeze(languages),
      isbn10,
      isbn13,
      series: null,
      volume: null,
      subjects: Object.freeze((item.subject ?? []).slice(0, 20)),
      audienceAge: null,
      summary: null,
      coverUrl:
        coverId === undefined ? null : `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`,
      sources: Object.freeze([source]),
    },
    provenanceFor(source.sourceId, fields),
    {
      subtitle: supplied['subtitle'],
      authors: supplied['author_name'],
      publishers: supplied['publisher'],
      publishedDate: supplied['publish_date'],
      editionStatement: supplied['edition_name'],
      binding: supplied['physical_format'],
      pageCount: supplied['number_of_pages_median'],
      languages: supplied['language'],
      isbn10: rawIsbns.filter((isbn) => rawIsbnLength(isbn) === 10),
      isbn13: rawIsbns.filter((isbn) => rawIsbnLength(isbn) === 13),
      subjects: supplied['subject'],
      coverUrl:
        typeof supplied['cover_i'] === 'number' && supplied['cover_i'] <= 0
          ? null
          : supplied['cover_i'],
    },
  );
  if (candidate === null || rawIsbns.every((isbn) => [10, 13].includes(rawIsbnLength(isbn)))) {
    return candidate;
  }
  return Object.freeze({
    ...candidate,
    omittedFields: Object.freeze([...(candidate.omittedFields ?? []), 'isbn' as const]),
  });
}

function candidatesFromBooksApi(
  decoded: unknown,
  normalizedIsbn: string,
): readonly BookCatalogCandidate[] {
  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) {
    throw invalidCatalogOutput('Open Library');
  }
  const entries = Object.entries(decoded);
  if (entries.length === 0) return Object.freeze([]);
  if (entries.length !== 1 || entries[0]?.[0] !== `ISBN:${normalizedIsbn}`) {
    throw invalidCatalogOutput('Open Library');
  }
  const parsed = booksApiEntrySchema.safeParse(entries[0][1]);
  if (!parsed.success) throw invalidCatalogOutput('Open Library');
  const item = parsed.data;
  const supplied = rawEntrySchema.parse(entries[0][1]);
  const ids = rawEntrySchema.safeParse(supplied['identifiers']);
  const editionKey = normalizeOpenLibraryKey(item.identifiers?.openlibrary?.[0]);
  const externalKey = editionKey ?? normalizedIsbn;
  const sourceUrl =
    editionKey === null
      ? `${OPEN_LIBRARY_ENDPOINT}/isbn/${encodeURIComponent(normalizedIsbn)}`
      : `${OPEN_LIBRARY_ENDPOINT}/books/${editionKey}`;
  const source = sourceFor(sourceUrl, item.title);
  const suppliedIsbn10 = firstNormalizedIsbn(item.identifiers?.isbn_10, 10);
  const suppliedIsbn13 = firstNormalizedIsbn(item.identifiers?.isbn_13, 13);
  const candidate = parseBookCatalogCandidate(
    {
      externalId: `openlibrary:${externalKey}`,
      workId: null,
      editionId: editionKey === null ? null : `openlibrary:${editionKey}`,
      title: item.title,
      subtitle: item.subtitle ?? null,
      authors: Object.freeze((item.authors ?? []).slice(0, 24).map((author) => author.name)),
      translators: Object.freeze([]),
      illustrators: Object.freeze([]),
      publishers: Object.freeze(
        (item.publishers ?? []).slice(0, 12).map((publisher) => publisher.name),
      ),
      publishedDate: item.publish_date ?? null,
      editionStatement: null,
      binding: null,
      pageCount: item.number_of_pages ?? null,
      languages: Object.freeze([]),
      isbn10: suppliedIsbn10 ?? (normalizedIsbn.length === 10 ? normalizedIsbn : null),
      isbn13: suppliedIsbn13 ?? (normalizedIsbn.length === 13 ? normalizedIsbn : null),
      series: null,
      volume: null,
      subjects: Object.freeze((item.subjects ?? []).slice(0, 20).map((subject) => subject.name)),
      audienceAge: null,
      summary: null,
      coverUrl: secureOpenLibraryCover(
        item.cover?.medium ?? item.cover?.large ?? item.cover?.small,
      ),
      sources: Object.freeze([source]),
    },
    provenanceFor(source.sourceId, [
      'title',
      ...(item.subtitle === undefined ? [] : ['subtitle' as const]),
      ...(item.authors === undefined || item.authors.length === 0 ? [] : ['authors' as const]),
      ...(item.publishers === undefined || item.publishers.length === 0
        ? []
        : ['publishers' as const]),
      ...(item.publish_date === undefined ? [] : ['publishedDate' as const]),
      ...(item.number_of_pages === undefined ? [] : ['pageCount' as const]),
      ...(suppliedIsbn10 === null && normalizedIsbn.length !== 10 ? [] : ['isbn10' as const]),
      ...(suppliedIsbn13 === null && normalizedIsbn.length !== 13 ? [] : ['isbn13' as const]),
      ...(item.subjects === undefined || item.subjects.length === 0 ? [] : ['subjects' as const]),
      ...(secureOpenLibraryCover(item.cover?.medium ?? item.cover?.large ?? item.cover?.small) ===
      null
        ? []
        : ['coverUrl' as const]),
    ]),
    {
      subtitle: supplied['subtitle'],
      authors: supplied['authors'],
      publishers: supplied['publishers'],
      publishedDate: supplied['publish_date'],
      pageCount: supplied['number_of_pages'],
      isbn10: ids.success ? ids.data['isbn_10'] : undefined,
      isbn13: ids.success ? ids.data['isbn_13'] : undefined,
      subjects: supplied['subjects'],
      coverUrl: suppliedBookCover(supplied['cover'], ['medium', 'large', 'small']),
    },
  );
  if (candidate === null) throw invalidCatalogOutput('Open Library');
  return Object.freeze([candidate]);
}

function normalizeOpenLibraryKey(value: string | undefined): string | null {
  if (value === undefined) return null;
  const candidate = value.split('/').filter(Boolean).at(-1);
  return candidate !== undefined && /^[A-Za-z0-9._-]{1,120}$/u.test(candidate) ? candidate : null;
}

function normalizeOpenLibraryScopedKey(
  value: string | undefined,
  collection: 'authors' | 'books' | 'languages' | 'works',
): string | null {
  if (value === undefined) return null;
  const segments = value.split('/').filter(Boolean);
  if (
    segments.length !== 1 &&
    (segments.length !== 2 || segments[0]?.toLowerCase() !== collection)
  ) {
    return null;
  }
  const candidate = segments.at(-1);
  return candidate !== undefined && /^[A-Za-z0-9._-]{1,120}$/u.test(candidate) ? candidate : null;
}

function rawIsbnLength(value: string): number {
  return value.replace(/[ -]/gu, '').length;
}

function firstNormalizedIsbn(
  values: readonly string[] | undefined,
  length: 10 | 13,
): string | null {
  for (const value of values ?? []) {
    const normalized = normalizeIsbn(value);
    if (normalized?.length === length) return normalized;
  }
  return null;
}

function secureOpenLibraryCover(value: string | undefined): string | null {
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.hostname !== 'covers.openlibrary.org' ||
      url.username !== '' ||
      url.password !== ''
    ) {
      return null;
    }
    url.protocol = 'https:';
    const normalized = url.toString();
    return new TextEncoder().encode(normalized).byteLength <= 2_048 ? normalized : null;
  } catch {
    return null;
  }
}

function sourceFor(url: string, title: string, editionKey?: string): CatalogLookupSource {
  return Object.freeze({
    sourceId: editionKey === undefined ? 'openlibrary:record' : `openlibrary:edition:${editionKey}`,
    sourceType: 'bibliographic_database',
    title: truncateUtf8Text(
      `${editionKey === undefined ? 'Open Library' : 'Open Library edition'}: ${title}`,
      300,
    ),
    url,
    summary: null,
  });
}

function provenanceFor(
  sourceId: string,
  fields: readonly BookCatalogProvenanceField[],
): readonly CatalogFieldProvenance[] {
  return Object.freeze(fields.map((field) => Object.freeze({ field, sourceIds: [sourceId] })));
}

function configurationError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Open Library catalog configuration is invalid',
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
