import { z } from 'zod';

import {
  CATALOG_LOOKUP_CAPABILITY_ID,
  BOOK_CATALOG_OPTIONAL_FIELDS,
  BOOK_CATALOG_PROVENANCE_FIELDS,
  MAX_BOOK_CATALOG_CANDIDATES,
  MAX_TOY_CATALOG_CANDIDATES,
  TOY_CATALOG_PROVENANCE_FIELDS,
  bookCatalogCandidateSchema,
  bookCatalogLookupRequestSchema,
  catalogFieldProvenanceSchema,
  qwenBookCatalogSourceSchema,
  qwenBookCatalogCandidateDataSchema,
  toyAbilityCandidateSchema,
  toyCatalogCandidateSchema,
  toyCatalogLookupRequestSchema,
  parseBookCatalogCandidate,
  validateToyCatalogCandidateReferences,
  type BookCatalogCandidate,
  type BookCatalogLookupProvider,
  type BookCatalogLookupRequest,
  type BookCatalogLookupResult,
  type CatalogFieldProvenance,
  type CatalogLookupSource,
  type CatalogLookupProviderDescriptor,
  type ToyAbilityCandidate,
  type ToyCatalogCandidate,
  type ToyCatalogLookupProvider,
  type ToyCatalogLookupRequest,
  type ToyCatalogLookupResult,
} from './catalog-lookup.js';
import {
  defaultCatalogLookupFetch,
  fetchBoundedCatalogJson,
  invalidCatalogOutput,
  type CatalogLookupFetch,
} from './catalog-lookup-http.js';
import { buildOpenAIResponsesStrictJsonSchema } from './openai-responses.js';
import { ProviderOperationError, parseProviderInput } from './provider-errors.js';

export const QWEN_WEB_TOY_CATALOG_PROVIDER_ID = 'qwen_web_toy_lookup' as const;
export const QWEN_WEB_BOOK_ENRICHMENT_PROVIDER_ID = 'qwen_web_book_enrichment' as const;
export const QWEN_WEB_CATALOG_ENDPOINT =
  'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions' as const;
export const QWEN_WEB_CATALOG_WORKSPACE_ENDPOINT_TEMPLATE =
  'https://{workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions' as const;
export const DEFAULT_QWEN_WEB_CATALOG_MODEL = 'qwen-plus' as const;
export const MAX_QWEN_WEB_CATALOG_REQUEST_BYTES = 256 * 1_024;
export const MAX_QWEN_WEB_CATALOG_RESPONSE_BYTES = 512 * 1_024;

const toyOutputSchema = z
  .object({
    candidates: z.array(toyCatalogCandidateSchema).max(MAX_TOY_CATALOG_CANDIDATES),
  })
  .strict();
const bookOutputSchema = z
  .object({
    candidates: z.array(qwenBookCatalogCandidateDataSchema).max(MAX_BOOK_CATALOG_CANDIDATES),
  })
  .strict();
const toyCandidateCollectionSchema = z
  .object({ candidates: z.array(z.unknown()).max(MAX_TOY_CATALOG_CANDIDATES) })
  .strict();
const bookCandidateCollectionSchema = z
  .object({ candidates: z.array(z.unknown()).max(MAX_BOOK_CATALOG_CANDIDATES) })
  .strict();
const toyCandidateWireSchema = toyCatalogCandidateSchema.extend({
  fieldProvenance: z.array(z.unknown()).max(64),
  abilities: z.array(z.unknown()).max(32),
});
const bookCandidateWireSchema = bookCatalogCandidateSchema
  .pick({ externalId: true, workId: true, editionId: true, title: true })
  .extend({
    ...Object.fromEntries(
      BOOK_CATALOG_OPTIONAL_FIELDS.map((field) => [field, z.unknown().optional()]),
    ),
    sources: z.array(z.unknown()).max(12),
    fieldProvenance: z.array(z.unknown()).max(80),
  })
  .strip();
const bookSourceWireSchema = z.object({
  ...qwenBookCatalogSourceSchema.pick({ sourceId: true }).shape,
  sourceType: z.unknown(),
  title: z.unknown(),
  url: z.unknown(),
  summary: z.unknown().optional(),
});
const missingTitleSource = Symbol('missing_title_source');

export class QwenBookMissingTitleSourceError extends ProviderOperationError {
  constructor() {
    super('PROVIDER_INVALID_OUTPUT', 'Qwen book catalog lacks a traceable title source', false);
  }
}
const qwenResponseEnvelopeSchema = (content: z.ZodString) =>
  z
    .object({
      choices: z
        .array(
          z
            .object({
              finish_reason: z.string().min(1).max(128).nullable().optional(),
              message: z.object({ content }).passthrough(),
            })
            .passthrough(),
        )
        .min(1)
        .max(8),
    })
    .passthrough();

const toyResponseEnvelopeSchema = qwenResponseEnvelopeSchema(z.string().min(1).max(500_000));
const bookResponseEnvelopeSchema = qwenResponseEnvelopeSchema(z.string().min(1));

export type QwenWebCatalogFetch = CatalogLookupFetch;

export type QwenWebCatalogProviderOptions = Readonly<{
  apiKey: string;
  model?: string;
  workspaceId?: string;
  retention?: 'none' | 'contractual' | 'provider_default';
  /** Test seam only. Runtime composition should use platform fetch. */
  testOnlyFetch?: QwenWebCatalogFetch;
  /** Test seam only. Runtime composition should use the platform clock. */
  testOnlyNow?: () => number;
}>;

type ParsedQwenOptions = Readonly<{
  apiKey: string;
  model: string;
  endpoint: string;
  retention: 'none' | 'contractual' | 'provider_default';
}>;

abstract class QwenWebCatalogBase {
  protected readonly catalogRetention: ParsedQwenOptions['retention'];
  readonly #apiKey: string;
  readonly #model: string;
  readonly #endpoint: string;
  readonly #fetch: QwenWebCatalogFetch;
  readonly #now: () => number;

  protected constructor(options: QwenWebCatalogProviderOptions) {
    const parsed = parseOptions(options);
    this.#apiKey = parsed.apiKey;
    this.#model = parsed.model;
    this.#endpoint = parsed.endpoint;
    this.catalogRetention = parsed.retention;
    this.#fetch = options.testOnlyFetch ?? defaultCatalogLookupFetch;
    this.#now = options.testOnlyNow ?? Date.now;
  }

  protected createDescriptor(
    provider: string,
    catalog: 'toy' | 'book',
    retention: string,
  ): CatalogLookupProviderDescriptor {
    return Object.freeze({
      capability: CATALOG_LOOKUP_CAPABILITY_ID,
      catalog,
      provider,
      model: this.#model,
      region: 'cn-beijing',
      retention,
    });
  }

  protected now(): number {
    return this.#now();
  }

  protected async request(
    request: Readonly<{
      query: unknown;
      limit: number;
      timeoutMs: number;
      signal?: AbortSignal;
    }>,
    outputSchema: z.ZodType,
    schemaName: string,
    systemInstructions: string,
  ): Promise<unknown> {
    const jsonSchema = buildOpenAIResponsesStrictJsonSchema(outputSchema);
    const body = serializeBody(
      this.#model,
      request.query,
      request.limit,
      schemaName,
      systemInstructions,
      jsonSchema,
    );
    return await fetchBoundedCatalogJson({
      fetcher: this.#fetch,
      url: this.#endpoint,
      init: {
        method: 'POST',
        headers: Object.freeze({
          accept: 'application/json',
          authorization: `Bearer ${this.#apiKey}`,
          'content-type': 'application/json',
        }),
        body,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      },
      timeoutMs: request.timeoutMs,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      maximumResponseBytes: MAX_QWEN_WEB_CATALOG_RESPONSE_BYTES,
      providerName: 'Qwen catalog lookup',
    });
  }
}

export class QwenWebToyCatalogLookupProvider
  extends QwenWebCatalogBase
  implements ToyCatalogLookupProvider
{
  readonly provider = QWEN_WEB_TOY_CATALOG_PROVIDER_ID;
  readonly descriptor: CatalogLookupProviderDescriptor;

  constructor(options: QwenWebCatalogProviderOptions) {
    super(options);
    this.descriptor = this.descriptorForToy(this.catalogRetention);
    Object.freeze(this);
  }

  async lookup(request: ToyCatalogLookupRequest): Promise<ToyCatalogLookupResult> {
    const parsed = parseProviderInput(toyCatalogLookupRequestSchema, request);
    const startedAt = this.now();
    const decoded = await this.request(
      {
        query: parsed.query,
        limit: parsed.limit,
        timeoutMs: parsed.timeoutMs,
        ...(parsed.signal === undefined ? {} : { signal: parsed.signal }),
      },
      toyOutputSchema,
      'toy_catalog_candidates',
      TOY_LOOKUP_INSTRUCTIONS,
    );
    const { candidates } = decodeStructuredCandidates(
      decoded,
      toyResponseEnvelopeSchema,
      toyCandidateCollectionSchema,
      sanitizeToyCandidate,
      parsed.limit,
      'Qwen toy catalog',
    );
    return Object.freeze({
      provider: this.provider,
      descriptor: this.descriptor,
      candidates: freezeCandidates(candidates),
      latencyMs: Math.max(0, this.now() - startedAt),
      correlationId: parsed.correlationId,
    });
  }

  private descriptorForToy(retention: string): CatalogLookupProviderDescriptor {
    return super.createDescriptor(this.provider, 'toy', retention);
  }
}

export class QwenWebBookEnrichmentProvider
  extends QwenWebCatalogBase
  implements BookCatalogLookupProvider
{
  readonly provider = QWEN_WEB_BOOK_ENRICHMENT_PROVIDER_ID;
  readonly descriptor: CatalogLookupProviderDescriptor;

  constructor(options: QwenWebCatalogProviderOptions) {
    super(options);
    this.descriptor = this.descriptorForBook(this.catalogRetention);
    Object.freeze(this);
  }

  async lookup(request: BookCatalogLookupRequest): Promise<BookCatalogLookupResult> {
    const parsed = parseProviderInput(bookCatalogLookupRequestSchema, request);
    const startedAt = this.now();
    const decoded = await this.request(
      {
        query: parsed.query,
        limit: parsed.limit,
        timeoutMs: parsed.timeoutMs,
        ...(parsed.signal === undefined ? {} : { signal: parsed.signal }),
      },
      bookOutputSchema,
      'book_catalog_candidates',
      BOOK_LOOKUP_INSTRUCTIONS,
    );
    const { candidates, hasDiscardedCandidates } = decodeStructuredCandidates(
      decoded,
      bookResponseEnvelopeSchema,
      bookCandidateCollectionSchema,
      sanitizeBookCandidate,
      parsed.limit,
      'Qwen book catalog',
    );
    return Object.freeze({
      provider: this.provider,
      descriptor: this.descriptor,
      candidates: freezeCandidates(candidates),
      ...(hasDiscardedCandidates ? { hasDiscardedCandidates: true as const } : {}),
      latencyMs: Math.max(0, this.now() - startedAt),
      correlationId: parsed.correlationId,
    });
  }

  private descriptorForBook(retention: string): CatalogLookupProviderDescriptor {
    return super.createDescriptor(this.provider, 'book', retention);
  }
}

const TOY_LOOKUP_INSTRUCTIONS = [
  'Search the public web only for the requested toy product.',
  'The query contains at least a product name or barcode; treat a barcode-only query as a valid strong identity anchor.',
  'Brand and model narrow a search but must never be treated as sufficient identity without a name or barcode.',
  'Return at most the requested number of product candidates.',
  'Whenever the search finds a candidate name backed by a returned source, return that candidate instead of an empty candidates array.',
  'If any optional adoptable field cannot be backed by valid field provenance, return null or an empty array for that field; never discard an otherwise source-backed named candidate only because optional details are unavailable.',
  'Never infer or include any child, household, health, or developmental-assessment data.',
  'Every source URL and imageUrl must be a credential-free HTTPS URL; sourceId values must be unique within a candidate.',
  'Every non-empty adoptable field (name, brand, series, model, barcode, manufacturer, toyTypes, playSummary, materialsSummary, advertisedAge, safetyNotice, imageUrl) must have exactly one fieldProvenance entry referencing at least one source returned by that same candidate.',
  'For advertisedAge, use integer months from 0 through 216, keep minMonths less than or equal to maxMonths, and do not invent a range when the source is unclear.',
  'A numeric barcode of 8, 12, 13, or 14 digits must have a valid GS1 GTIN check digit; otherwise return null. Non-GTIN manufacturer SKUs may use only letters, digits, underscore, or hyphen.',
  'Use only the allowed ability dimensions.',
  'For a source_statement ability, evidenceLevel=professional requires a professional source, manufacturer requires a manufacturer source, and general_web requires a publisher, bibliographic_database, or retailer_or_media source.',
  'If an ability is inferred from play mechanics, use generation=model_inference and evidenceLevel=inference_only; every inference_only ability must be model_inference and must not be presented as clinical evidence.',
  'Do not fabricate sources, identifiers, safety claims, or age ranges.',
].join(' ');

const BOOK_LOOKUP_INSTRUCTIONS = [
  'Search the public web only for concrete editions matching the requested ISBN or bibliography.',
  'Return at most the requested number of edition candidates.',
  'Whenever the search finds a candidate title backed by a returned source, return that candidate instead of an empty candidates array.',
  'If any optional adoptable field cannot be backed by valid field provenance, return null or an empty array for that field; never discard an otherwise source-backed titled candidate only because optional details are unavailable.',
  'Never infer or include any child, household, reading-history, or family-note data.',
  'Every source URL and coverUrl must be a credential-free HTTPS URL; sourceId values must be unique within a candidate.',
  'Every non-empty adoptable field (title, subtitle, authors, translators, illustrators, publishers, publishedDate, editionStatement, binding, pageCount, languages, isbn10, isbn13, series, volume, subjects, audienceAge, summary, coverUrl) must have exactly one fieldProvenance entry referencing at least one publisher or bibliographic source returned by that same candidate.',
  'For audienceAge, use integer months from 0 through 216, keep minMonths less than or equal to maxMonths, and do not invent a range when the source is unclear.',
  'Return ISBN-10 and ISBN-13 only when their checksum is valid; otherwise return null.',
  'Keep different publishers, ISBNs, and editions as different candidates.',
  'Do not return copyrighted full text or long excerpts.',
  'Do not fabricate sources, identifiers, contributors, or publication facts.',
].join(' ');

function serializeBody(
  model: string,
  query: unknown,
  limit: number,
  schemaName: string,
  instructions: string,
  jsonSchema: Readonly<Record<string, unknown>>,
): string {
  let body: string;
  try {
    body = JSON.stringify({
      model,
      messages: [
        { role: 'system', content: instructions },
        {
          role: 'user',
          content: JSON.stringify({ schemaVersion: '1', limit, query }),
        },
      ],
      stream: false,
      enable_search: true,
      search_options: { forced_search: true },
      enable_thinking: false,
      temperature: 0.1,
      response_format: {
        type: 'json_schema',
        json_schema: { name: schemaName, strict: true, schema: jsonSchema },
      },
    });
  } catch {
    throw inputError();
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_QWEN_WEB_CATALOG_REQUEST_BYTES) {
    throw new ProviderOperationError(
      'PROVIDER_PAYLOAD_TOO_LARGE',
      'Provider request exceeds the configured limit',
      false,
    );
  }
  return body;
}

function decodeStructuredCandidates<T extends Readonly<{ externalId: string }>>(
  decoded: unknown,
  envelopeSchema: ReturnType<typeof qwenResponseEnvelopeSchema>,
  collectionSchema: z.ZodType<Readonly<{ candidates: readonly unknown[] }>>,
  sanitizeCandidate: (candidate: unknown) => T | null | typeof missingTitleSource,
  maximumCandidates: number,
  providerName: string,
): Readonly<{ candidates: readonly T[]; hasDiscardedCandidates: boolean }> {
  const envelope = envelopeSchema.safeParse(decoded);
  const choice = envelope.success ? envelope.data.choices[0] : undefined;
  if (
    choice === undefined ||
    choice.finish_reason === 'length' ||
    choice.finish_reason === 'max_tokens'
  ) {
    throw invalidCatalogOutput(providerName);
  }
  let content: unknown;
  try {
    content = JSON.parse(choice.message.content) as unknown;
  } catch {
    throw invalidCatalogOutput(providerName);
  }
  const parsedCollection = collectionSchema.safeParse(content);
  if (!parsedCollection.success) throw invalidCatalogOutput(providerName);

  const originalCandidates = parsedCollection.data.candidates;
  if (originalCandidates.length > maximumCandidates) throw invalidCatalogOutput(providerName);
  const candidateIds = new Set<string>();
  const candidates: T[] = [];
  let hasDiscardedCandidates = false;
  let hasMissingTitleSource = false;
  for (const value of originalCandidates) {
    const candidate = sanitizeCandidate(value);
    if (candidate === null || candidate === missingTitleSource) {
      hasMissingTitleSource ||= candidate === missingTitleSource;
      hasDiscardedCandidates = true;
      continue;
    }
    if (candidateIds.has(candidate.externalId)) continue;
    candidateIds.add(candidate.externalId);
    candidates.push(candidate);
  }
  if (originalCandidates.length > 0 && candidates.length === 0) {
    if (hasMissingTitleSource) throw new QwenBookMissingTitleSourceError();
    throw invalidCatalogOutput(providerName);
  }
  return { candidates, hasDiscardedCandidates };
}

const TOY_NULLABLE_PROVENANCE_FIELDS = [
  'brand',
  'series',
  'model',
  'barcode',
  'manufacturer',
  'playSummary',
  'materialsSummary',
  'advertisedAge',
  'safetyNotice',
  'imageUrl',
] as const;
const TOY_ARRAY_PROVENANCE_FIELDS = ['toyTypes'] as const;
/**
 * The catalog model may return a structurally valid candidate while omitting
 * provenance for some optional claims. Keep only claims that remain backed by
 * a source carried by the same candidate; never manufacture replacement
 * provenance or URLs.
 */
function sanitizeToyCandidate(value: unknown): ToyCatalogCandidate | null {
  const wire = toyCandidateWireSchema.safeParse(value);
  if (!wire.success) return null;
  const sourceIds = new Set(wire.data.sources.map(({ sourceId }) => sourceId));
  const provenance = sanitizeFieldProvenance(
    wire.data.fieldProvenance,
    TOY_CATALOG_PROVENANCE_FIELDS,
    sourceIds,
  );
  if (!fieldHasCompleteProvenance('name', wire.data.name, provenance)) return null;

  const candidate: Record<string, unknown> = { ...wire.data };
  const retainedFields = new Set<string>(['name']);
  for (const field of TOY_NULLABLE_PROVENANCE_FIELDS) {
    if (fieldHasCompleteProvenance(field, candidate[field], provenance)) {
      if (isPopulatedCatalogValue(candidate[field])) retainedFields.add(field);
    } else {
      candidate[field] = null;
    }
  }
  for (const field of TOY_ARRAY_PROVENANCE_FIELDS) {
    if (fieldHasCompleteProvenance(field, candidate[field], provenance)) {
      if (isPopulatedCatalogValue(candidate[field])) retainedFields.add(field);
    } else {
      candidate[field] = [];
    }
  }
  candidate['fieldProvenance'] = provenance.filter(({ field }) =>
    retainedFields.has(topLevelProvenanceField(field)),
  );
  candidate['abilities'] = sanitizeToyAbilities(wire.data.abilities, wire.data.sources);

  const parsed = toyCatalogCandidateSchema.safeParse(candidate);
  return parsed.success && validateToyCatalogCandidateReferences(parsed.data) ? parsed.data : null;
}

function sanitizeBookCandidate(
  value: unknown,
): BookCatalogCandidate | null | typeof missingTitleSource {
  const wire = bookCandidateWireSchema.safeParse(value);
  if (!wire.success) return null;
  const sources = sanitizeBookSources(wire.data.sources);
  const sourceIds = new Set(sources.map(({ sourceId }) => sourceId));
  const provenance = sanitizeFieldProvenance(
    wire.data.fieldProvenance,
    BOOK_CATALOG_PROVENANCE_FIELDS,
    sourceIds,
    true,
  );
  const trustedTitleSources = new Set(
    sources
      .filter(
        ({ sourceType }) => sourceType === 'publisher' || sourceType === 'bibliographic_database',
      )
      .map(({ sourceId }) => sourceId),
  );
  const traceableProvenance = provenance.map((entry) =>
    entry.field === 'title'
      ? { ...entry, sourceIds: entry.sourceIds.filter((id) => trustedTitleSources.has(id)) }
      : entry,
  );
  if (
    !traceableProvenance.some(({ field, sourceIds }) => field === 'title' && sourceIds.length > 0)
  ) {
    return missingTitleSource;
  }

  // Copy only the allowed candidate fields before strict canonical validation.
  const candidate: Record<string, unknown> = { ...wire.data, sources };
  for (const field of BOOK_CATALOG_OPTIONAL_FIELDS) {
    if (!fieldHasCompleteProvenance(field, candidate[field], provenance)) {
      candidate[field] = null;
    }
  }
  const parsed = parseBookCatalogCandidate(
    candidate,
    traceableProvenance,
    wire.data,
    qwenBookCatalogCandidateDataSchema,
  );
  if (parsed === null) return null;
  const referencedIds = new Set(parsed.fieldProvenance.flatMap(({ sourceIds }) => sourceIds));
  return {
    ...parsed,
    sources: parsed.sources.filter(({ sourceId }) => referencedIds.has(sourceId)),
  };
}

function sanitizeBookSources(values: readonly unknown[]): CatalogLookupSource[] {
  const byId = new Map<
    string,
    { original: z.infer<typeof bookSourceWireSchema>; source: CatalogLookupSource | null }
  >();
  for (const value of values) {
    const wire = bookSourceWireSchema.safeParse(value);
    if (!wire.success) continue;
    const { sourceId, sourceType, title, url, summary } = wire.data;
    const previous = byId.get(sourceId);
    if (previous !== undefined) {
      const first = previous.original;
      if (
        first.sourceType !== sourceType ||
        first.title !== title ||
        first.url !== url ||
        first.summary !== summary
      ) {
        previous.source = null;
      }
      continue;
    }
    const parsedSummary = qwenBookCatalogSourceSchema.shape.summary.safeParse(summary);
    const source = qwenBookCatalogSourceSchema.safeParse({
      ...wire.data,
      summary: parsedSummary.success ? parsedSummary.data : null,
    });
    byId.set(sourceId, { original: wire.data, source: source.success ? source.data : null });
  }
  return [...byId.values()].flatMap(({ source }) => (source === null ? [] : [source]));
}

function sanitizeFieldProvenance(
  values: readonly unknown[],
  allowedFields: readonly string[],
  sourceIds: ReadonlySet<string>,
  retainPartialReferences = false,
): readonly CatalogFieldProvenance[] {
  const allowed = new Set(allowedFields);
  const seen = new Set<string>();
  const provenance: CatalogFieldProvenance[] = [];
  for (const value of values) {
    const parsed = catalogFieldProvenanceSchema.safeParse(value);
    if (!parsed.success || !allowed.has(parsed.data.field) || seen.has(parsed.data.field)) {
      continue;
    }
    const retained = parsed.data.sourceIds.filter((sourceId) => sourceIds.has(sourceId));
    if (
      retained.length === 0 ||
      (!retainPartialReferences && retained.length !== parsed.data.sourceIds.length)
    )
      continue;
    seen.add(parsed.data.field);
    provenance.push({ ...parsed.data, sourceIds: retained });
  }
  return provenance;
}

function fieldHasCompleteProvenance(
  field: string,
  value: unknown,
  provenance: readonly CatalogFieldProvenance[],
): boolean {
  if (!isPopulatedCatalogValue(value)) return true;
  const documented = new Set(provenance.map((entry) => entry.field));
  if (documented.has(field)) return true;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const nested = value as Readonly<Record<string, unknown>>;
  const nestedFields = [...documented].filter((name) => name.startsWith(`${field}.`));
  return (
    nestedFields.length > 0 &&
    Object.entries(nested).every(
      ([property, nestedValue]) =>
        !isPopulatedCatalogValue(nestedValue) || documented.has(`${field}.${property}`),
    )
  );
}

function topLevelProvenanceField(field: string): string {
  return field.split('.', 1)[0] ?? field;
}

function isPopulatedCatalogValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function sanitizeToyAbilities(
  values: readonly unknown[],
  sources: readonly CatalogLookupSource[],
): readonly ToyAbilityCandidate[] {
  const sourceTypes = new Map(sources.map(({ sourceId, sourceType }) => [sourceId, sourceType]));
  const dimensions = new Set<string>();
  const abilities: ToyAbilityCandidate[] = [];
  for (const value of values) {
    const parsed = toyAbilityCandidateSchema.safeParse(value);
    if (
      !parsed.success ||
      dimensions.has(parsed.data.dimension) ||
      !parsed.data.sourceIds.every((sourceId) => sourceTypes.has(sourceId)) ||
      !abilityEvidenceMatchesSources(parsed.data, sourceTypes)
    ) {
      continue;
    }
    dimensions.add(parsed.data.dimension);
    abilities.push(parsed.data);
  }
  return abilities;
}

function abilityEvidenceMatchesSources(
  ability: ToyAbilityCandidate,
  sourceTypes: ReadonlyMap<string, CatalogLookupSource['sourceType']>,
): boolean {
  if (ability.generation === 'model_inference') return true;
  return ability.sourceIds.some((sourceId) => {
    const sourceType = sourceTypes.get(sourceId);
    switch (ability.evidenceLevel) {
      case 'professional':
        return sourceType === 'professional';
      case 'manufacturer':
        return sourceType === 'manufacturer';
      case 'general_web':
        return (
          sourceType === 'publisher' ||
          sourceType === 'bibliographic_database' ||
          sourceType === 'retailer_or_media'
        );
      case 'inference_only':
        return false;
    }
  });
}

function freezeCandidates<T>(candidates: readonly T[]): readonly T[] {
  return Object.freeze(candidates.map((candidate) => Object.freeze(candidate)));
}

function parseOptions(options: unknown): ParsedQwenOptions {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw configurationError();
  }
  const value = options as Partial<QwenWebCatalogProviderOptions>;
  if (
    typeof value.apiKey !== 'string' ||
    value.apiKey.length < 1 ||
    value.apiKey.length > 8_192 ||
    !/^[\x21-\x7e]+$/u.test(value.apiKey) ||
    (value.model !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.model)) ||
    (value.workspaceId !== undefined &&
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(value.workspaceId)) ||
    (value.retention !== undefined &&
      !['none', 'contractual', 'provider_default'].includes(value.retention)) ||
    (value.testOnlyFetch !== undefined && typeof value.testOnlyFetch !== 'function') ||
    (value.testOnlyNow !== undefined && typeof value.testOnlyNow !== 'function')
  ) {
    throw configurationError();
  }
  return Object.freeze({
    apiKey: value.apiKey,
    model: value.model ?? DEFAULT_QWEN_WEB_CATALOG_MODEL,
    endpoint:
      value.workspaceId === undefined
        ? QWEN_WEB_CATALOG_ENDPOINT
        : `https://${value.workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions`,
    retention: value.retention ?? 'provider_default',
  });
}

function configurationError(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Qwen web catalog configuration is invalid',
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
