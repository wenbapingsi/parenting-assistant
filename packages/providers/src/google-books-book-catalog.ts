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
import { ProviderOperationError, parseProviderInput } from './provider-errors.js';

export const GOOGLE_BOOKS_CATALOG_PROVIDER_ID = 'google_books_book_lookup' as const;
export const GOOGLE_BOOKS_ENDPOINT = 'https://www.googleapis.com/books/v1/volumes' as const;
export const MAX_GOOGLE_BOOKS_RESPONSE_BYTES = 2 * 1_024 * 1_024;

const boundedString = (maximum: number): z.ZodString => z.string().trim().min(1).max(maximum);
const industryIdentifierSchema = z
  .object({
    type: boundedString(40),
    identifier: boundedString(40),
  })
  .passthrough();
const volumeInfoSchema = z
  .object({
    title: boundedString(300),
    subtitle: boundedString(300).optional().catch(undefined),
    authors: z.array(boundedString(160)).max(64).optional().catch(undefined),
    publisher: boundedString(200).optional().catch(undefined),
    publishedDate: boundedString(40).optional().catch(undefined),
    description: boundedString(100_000).optional().catch(undefined),
    industryIdentifiers: z.array(industryIdentifierSchema).max(64).optional().catch(undefined),
    pageCount: z.number().int().min(1).max(100_000).optional().catch(undefined),
    printType: boundedString(80).optional().catch(undefined),
    categories: z.array(boundedString(100)).max(128).optional().catch(undefined),
    language: boundedString(35).optional().catch(undefined),
    imageLinks: z
      .object({
        smallThumbnail: z.string().max(4_096).optional().catch(undefined),
        thumbnail: z.string().max(4_096).optional().catch(undefined),
        small: z.string().max(4_096).optional().catch(undefined),
        medium: z.string().max(4_096).optional().catch(undefined),
        large: z.string().max(4_096).optional().catch(undefined),
      })
      .passthrough()
      .optional()
      .catch(undefined),
  })
  .passthrough();
const volumeSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(160)
      .regex(/^[A-Za-z0-9._-]+$/u),
    volumeInfo: volumeInfoSchema,
  })
  .passthrough();
const rawVolumeSchema = z.object({ volumeInfo: z.looseObject({}) });
const rawIdentifierSchema = z.object({ type: z.string(), identifier: z.unknown() });
const responseSchema = z
  .object({
    totalItems: z.number().int().nonnegative(),
    items: z.array(z.unknown()).max(40).optional(),
  })
  .passthrough();

export type GoogleBooksBookCatalogProviderOptions = Readonly<{
  apiKey?: string;
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: CatalogLookupFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

const GOOGLE_BOOKS_DESCRIPTOR: CatalogLookupProviderDescriptor = Object.freeze({
  capability: CATALOG_LOOKUP_CAPABILITY_ID,
  catalog: 'book',
  provider: GOOGLE_BOOKS_CATALOG_PROVIDER_ID,
  model: null,
  region: 'public-global',
  retention: 'provider_default',
});

export class GoogleBooksBookCatalogLookupProvider implements BookCatalogLookupProvider {
  readonly provider = GOOGLE_BOOKS_CATALOG_PROVIDER_ID;
  readonly descriptor = GOOGLE_BOOKS_DESCRIPTOR;
  readonly #apiKey: string | undefined;
  readonly #fetch: CatalogLookupFetch;
  readonly #now: () => number;

  constructor(options: GoogleBooksBookCatalogProviderOptions = {}) {
    if (
      (options.apiKey !== undefined && !validApiKey(options.apiKey)) ||
      (options.testOnlyFetch !== undefined && typeof options.testOnlyFetch !== 'function') ||
      (options.testOnlyNow !== undefined && typeof options.testOnlyNow !== 'function')
    ) {
      throw configurationError();
    }
    this.#apiKey = options.apiKey;
    this.#fetch = options.testOnlyFetch ?? defaultCatalogLookupFetch;
    this.#now = options.testOnlyNow ?? Date.now;
    Object.freeze(this);
  }

  async lookup(request: BookCatalogLookupRequest): Promise<BookCatalogLookupResult> {
    const parsed = parseProviderInput(bookCatalogLookupRequestSchema, request);
    const url = lookupUrl(parsed.query, parsed.limit, this.#apiKey);
    const startedAt = this.#now();
    const decoded = await fetchBoundedCatalogJson({
      fetcher: this.#fetch,
      url,
      init: {
        method: 'GET',
        headers: Object.freeze({ accept: 'application/json' }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      },
      timeoutMs: parsed.timeoutMs,
      ...(parsed.signal === undefined ? {} : { signal: parsed.signal }),
      maximumResponseBytes: MAX_GOOGLE_BOOKS_RESPONSE_BYTES,
      providerName: 'Google Books',
    });
    const envelope = responseSchema.safeParse(decoded);
    if (!envelope.success || (envelope.data.items?.length ?? 0) > parsed.limit) {
      throw invalidCatalogOutput('Google Books');
    }
    const candidates = new Map<string, BookCatalogCandidate>();
    let hasDiscardedCandidates = false;
    for (const rawVolume of envelope.data.items ?? []) {
      const volume = volumeSchema.safeParse(rawVolume);
      const candidate = volume.success
        ? candidateFromVolume(volume.data, rawVolumeSchema.parse(rawVolume).volumeInfo)
        : null;
      if (candidate === null) hasDiscardedCandidates = true;
      else if (!candidates.has(candidate.externalId))
        candidates.set(candidate.externalId, candidate);
    }
    if (hasDiscardedCandidates && candidates.size === 0) {
      throw invalidCatalogOutput('Google Books');
    }
    return Object.freeze({
      provider: this.provider,
      descriptor: this.descriptor,
      candidates: Object.freeze([...candidates.values()]),
      ...(hasDiscardedCandidates ? { hasDiscardedCandidates: true as const } : {}),
      latencyMs: Math.max(0, this.#now() - startedAt),
      correlationId: parsed.correlationId,
    });
  }
}

function lookupUrl(
  query: Readonly<{
    isbn?: string | undefined;
    title?: string | undefined;
    author?: string | undefined;
    publisher?: string | undefined;
    locale: string;
  }>,
  limit: number,
  apiKey: string | undefined,
): string {
  const terms: string[] = [];
  if (query.isbn !== undefined) {
    const isbn = normalizeIsbn(query.isbn);
    if (isbn === null) throw inputError();
    terms.push(`isbn:${isbn}`);
  } else if (query.title !== undefined) {
    terms.push(`intitle:${query.title}`);
    if (query.author !== undefined) terms.push(`inauthor:${query.author}`);
    if (query.publisher !== undefined) terms.push(`inpublisher:${query.publisher}`);
  }
  if (terms.length === 0) throw inputError();

  const url = new URL(GOOGLE_BOOKS_ENDPOINT);
  url.searchParams.set('q', terms.join(' '));
  url.searchParams.set('maxResults', String(limit));
  url.searchParams.set('projection', 'full');
  // A valid ISBN already identifies an edition. Extra author/publisher terms
  // or a UI-locale restriction can turn that exact lookup into a false miss.
  if (query.isbn === undefined) {
    const language = query.locale.split('-', 1)[0];
    if (language !== undefined) url.searchParams.set('langRestrict', language);
  }
  if (apiKey !== undefined) url.searchParams.set('key', apiKey);
  return url.toString();
}

function candidateFromVolume(
  volume: z.infer<typeof volumeSchema>,
  supplied: Record<string, unknown>,
): BookCatalogCandidate | null {
  const info = volume.volumeInfo;
  const source = sourceFor(volume.id, info.title);
  const isbn10 = identifierOfType(info.industryIdentifiers, 'ISBN_10', 10);
  const isbn13 = identifierOfType(info.industryIdentifiers, 'ISBN_13', 13);
  const coverUrl = secureGoogleImage(
    info.imageLinks?.medium ??
      info.imageLinks?.thumbnail ??
      info.imageLinks?.small ??
      info.imageLinks?.smallThumbnail,
  );
  const fields: BookCatalogProvenanceField[] = [
    'title',
    ...(info.subtitle === undefined ? [] : ['subtitle' as const]),
    ...(info.authors === undefined || info.authors.length === 0 ? [] : ['authors' as const]),
    ...(info.publisher === undefined ? [] : ['publishers' as const]),
    ...(info.publishedDate === undefined ? [] : ['publishedDate' as const]),
    ...(info.pageCount === undefined ? [] : ['pageCount' as const]),
    ...(info.language === undefined ? [] : ['languages' as const]),
    ...(isbn10 === null ? [] : ['isbn10' as const]),
    ...(isbn13 === null ? [] : ['isbn13' as const]),
    ...(info.categories === undefined || info.categories.length === 0 ? [] : ['subjects' as const]),
    ...(info.description === undefined ? [] : ['summary' as const]),
    ...(coverUrl === null ? [] : ['coverUrl' as const]),
  ];
  const rawCandidate = {
    externalId: `google-books:${volume.id}`,
    workId: null,
    editionId: `google-books:${volume.id}`,
    title: info.title,
    subtitle: info.subtitle ?? null,
    authors: Object.freeze((info.authors ?? []).slice(0, 24)),
    translators: Object.freeze([]),
    illustrators: Object.freeze([]),
    publishers: Object.freeze(info.publisher === undefined ? [] : [info.publisher]),
    publishedDate: info.publishedDate ?? null,
    editionStatement: null,
    binding: null,
    pageCount: info.pageCount ?? null,
    languages: Object.freeze(info.language === undefined ? [] : [info.language]),
    isbn10,
    isbn13,
    series: null,
    volume: null,
    subjects: Object.freeze((info.categories ?? []).slice(0, 20)),
    audienceAge: null,
    summary: info.description === undefined ? null : truncateUtf8Text(info.description, 4_000),
    coverUrl,
    sources: Object.freeze([source]),
  };
  const identifiers = Array.isArray(supplied['industryIdentifiers'])
    ? supplied['industryIdentifiers'].map((value: unknown) => rawIdentifierSchema.safeParse(value))
    : [];
  const rawIsbn = (type: string) =>
    identifiers.flatMap((identifier) =>
      identifier.success &&
      identifier.data.type.toUpperCase() === type &&
      identifier.data.identifier != null
        ? [identifier.data.identifier]
        : [],
    );
  return parseBookCatalogCandidate(rawCandidate, provenanceFor(source.sourceId, fields), {
    subtitle: supplied['subtitle'],
    authors: supplied['authors'],
    publishers: supplied['publisher'],
    publishedDate: supplied['publishedDate'],
    pageCount: supplied['pageCount'],
    languages: supplied['language'],
    isbn10: rawIsbn('ISBN_10'),
    isbn13: rawIsbn('ISBN_13'),
    subjects: supplied['categories'],
    summary: supplied['description'],
    coverUrl: suppliedBookCover(supplied['imageLinks'], [
      'medium',
      'thumbnail',
      'small',
      'smallThumbnail',
    ]),
  });
}

function identifierOfType(
  values: readonly z.infer<typeof industryIdentifierSchema>[] | undefined,
  type: 'ISBN_10' | 'ISBN_13',
  length: 10 | 13,
): string | null {
  for (const value of values ?? []) {
    if (value.type.toUpperCase() !== type) continue;
    const normalized = normalizeIsbn(value.identifier);
    if (normalized?.length === length) return normalized;
  }
  return null;
}

function secureGoogleImage(value: string | undefined): string | null {
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !/(?:^|\.)google(?:usercontent)?\.com$/u.test(url.hostname) ||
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

function sourceFor(volumeId: string, title: string): CatalogLookupSource {
  return Object.freeze({
    sourceId: 'google-books:record',
    sourceType: 'bibliographic_database',
    title: truncateUtf8Text(`Google Books: ${title}`, 300),
    url: `https://books.google.com/books?id=${encodeURIComponent(volumeId)}`,
    summary: null,
  });
}

function provenanceFor(
  sourceId: string,
  fields: readonly BookCatalogProvenanceField[],
): readonly CatalogFieldProvenance[] {
  return Object.freeze(fields.map((field) => Object.freeze({ field, sourceIds: [sourceId] })));
}

function validApiKey(value: string): boolean {
  return value.length >= 1 && value.length <= 4_096 && /^[\x21-\x7e]+$/u.test(value);
}

function configurationError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Google Books catalog configuration is invalid',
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
