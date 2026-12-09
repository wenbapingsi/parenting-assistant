import { z } from 'zod';

export const CATALOG_LOOKUP_CAPABILITY_ID = 'catalog_lookup' as const;
export const MAX_TOY_CATALOG_CANDIDATES = 5;
export const MAX_BOOK_CATALOG_CANDIDATES = 10;
export const MAX_CATALOG_LOOKUP_TIMEOUT_MS = 120_000;

export const TOY_ABILITY_DIMENSIONS = [
  'fine_motor',
  'gross_motor_coordination',
  'visual_spatial',
  'cognitive_problem_solving',
  'language_communication',
  'attention_executive_function',
  'social_emotional_cooperation',
  'imagination_creativity',
  'sensory_exploration',
] as const;

export type ToyAbilityDimension = (typeof TOY_ABILITY_DIMENSIONS)[number];

export const CATALOG_SOURCE_TYPES = [
  'professional',
  'manufacturer',
  'publisher',
  'bibliographic_database',
  'retailer_or_media',
] as const;

export type CatalogSourceType = (typeof CATALOG_SOURCE_TYPES)[number];

const identifierSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u);
const correlationIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const localeSchema = z
  .string()
  .min(2)
  .max(35)
  .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u);
const regionPreferenceSchema = z
  .string()
  .min(2)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u);
const UTF8_ENCODER = new TextEncoder();
const boundedText = (maximum: number): z.ZodString =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) => UTF8_ENCODER.encode(value).byteLength <= maximum, {
      message: `Text must be at most ${maximum} UTF-8 bytes`,
    })
    .refine(hasSafeCatalogText);
function hasSafeCatalogText(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127) {
      return false;
    }
  }
  return true;
}

const httpsUrlSchema = z
  .string()
  .max(8_192)
  .refine((value) => canonicalHttpsUrl(value) !== null, {
    message: 'URL must be a credential-free HTTPS URL of at most 2048 UTF-8 bytes',
  })
  .overwrite((value) => canonicalHttpsUrl(value) ?? value);
const nullableHttpsUrlSchema = httpsUrlSchema.nullable();
const timeoutSchema = z.number().int().min(1).max(MAX_CATALOG_LOOKUP_TIMEOUT_MS);
const signalSchema = z.custom<AbortSignal>((value) => value instanceof AbortSignal).optional();

/**
 * Numeric product codes with a standard GTIN length are accepted only when
 * their GS1 check digit is valid. Other bounded codes (for example an
 * alphanumeric manufacturer SKU) remain valid provider-specific identifiers.
 */
export function isValidToyProductCode(value: string): boolean {
  if (!/^[A-Za-z0-9_-]{4,64}$/u.test(value)) return false;
  if (!/^\d+$/u.test(value) || ![8, 12, 13, 14].includes(value.length)) return true;
  const digits = [...value].map(Number);
  const checkDigit = digits.pop();
  if (checkDigit === undefined) return false;
  const weighted = digits.reduce((sum, digit, index) => {
    const distanceFromRight = digits.length - index;
    return sum + digit * (distanceFromRight % 2 === 1 ? 3 : 1);
  }, 0);
  return checkDigit === (10 - (weighted % 10)) % 10;
}

export const catalogLookupSourceSchema = z
  .object({
    sourceId: identifierSchema,
    sourceType: z.enum(CATALOG_SOURCE_TYPES),
    title: boundedText(300),
    url: httpsUrlSchema,
    summary: boundedText(600).nullable(),
  })
  .strict();

// Qwen book text is bounded by the raw response reader. Validate without transforming it.
export const qwenBookCatalogSourceSchema = catalogLookupSourceSchema.extend({
  summary: z
    .string()
    .refine((value) => value.trim().length > 0 && hasSafeCatalogText(value))
    .nullable(),
});

export type CatalogLookupSource = Readonly<z.infer<typeof catalogLookupSourceSchema>>;

export const catalogFieldProvenanceSchema = z
  .object({
    field: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)*$/u),
    sourceIds: z.array(identifierSchema).min(1).max(8),
  })
  .strict();

export type CatalogFieldProvenance = Readonly<z.infer<typeof catalogFieldProvenanceSchema>>;

export const TOY_CATALOG_PROVENANCE_FIELDS = [
  'name',
  'brand',
  'series',
  'model',
  'barcode',
  'manufacturer',
  'toyTypes',
  'playSummary',
  'materialsSummary',
  'advertisedAge',
  'advertisedAge.label',
  'advertisedAge.minMonths',
  'advertisedAge.maxMonths',
  'safetyNotice',
  'imageUrl',
] as const;

export type ToyCatalogProvenanceField = (typeof TOY_CATALOG_PROVENANCE_FIELDS)[number];

export const BOOK_CATALOG_PROVENANCE_FIELDS = [
  'title',
  'subtitle',
  'authors',
  'translators',
  'illustrators',
  'publishers',
  'publishedDate',
  'editionStatement',
  'binding',
  'pageCount',
  'languages',
  'isbn10',
  'isbn13',
  'series',
  'volume',
  'subjects',
  'audienceAge',
  'audienceAge.label',
  'audienceAge.minMonths',
  'audienceAge.maxMonths',
  'summary',
  'coverUrl',
] as const;

export type BookCatalogProvenanceField = (typeof BOOK_CATALOG_PROVENANCE_FIELDS)[number];

export const BOOK_CATALOG_OPTIONAL_FIELDS = [
  'subtitle',
  'authors',
  'translators',
  'illustrators',
  'publishers',
  'publishedDate',
  'editionStatement',
  'binding',
  'pageCount',
  'languages',
  'isbn10',
  'isbn13',
  'series',
  'volume',
  'subjects',
  'audienceAge',
  'summary',
  'coverUrl',
] as const;

// Open Library Search can supply an ISBN whose length identifies neither standard.
export const BOOK_CATALOG_OMISSION_FIELDS = [...BOOK_CATALOG_OPTIONAL_FIELDS, 'isbn'] as const;

type BookCatalogOptionalField = (typeof BOOK_CATALOG_OPTIONAL_FIELDS)[number];

const toyCatalogFieldProvenanceSchema = catalogFieldProvenanceSchema.extend({
  field: z.enum(TOY_CATALOG_PROVENANCE_FIELDS),
});

const bookCatalogFieldProvenanceSchema = catalogFieldProvenanceSchema.extend({
  field: z.enum(BOOK_CATALOG_PROVENANCE_FIELDS),
});

function uniqueFieldProvenance(
  values: readonly Readonly<{ field: string }>[],
  context: z.RefinementCtx,
): void {
  const fields = new Set<string>();
  values.forEach((value, index) => {
    if (fields.has(value.field)) {
      context.addIssue({
        code: 'custom',
        path: [index, 'field'],
        message: 'Catalog field provenance entries must have unique fields',
      });
    }
    fields.add(value.field);
  });
}

const catalogAgeRangeSchema = z
  .object({
    label: boundedText(120),
    minMonths: z.number().int().min(0).max(216).nullable(),
    maxMonths: z.number().int().min(0).max(216).nullable(),
  })
  .strict()
  .refine(
    (value) =>
      value.minMonths === null || value.maxMonths === null || value.minMonths <= value.maxMonths,
  );

export const toyAbilityCandidateSchema = z
  .object({
    dimension: z.enum(TOY_ABILITY_DIMENSIONS),
    mechanism: boundedText(500),
    applicableActivity: boundedText(300).nullable(),
    generation: z.enum(['source_statement', 'model_inference']),
    evidenceLevel: z.enum(['professional', 'manufacturer', 'general_web', 'inference_only']),
    sourceIds: z.array(identifierSchema).max(5),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.generation === 'source_statement' && value.sourceIds.length === 0) {
      context.addIssue({ code: 'custom', message: 'A source statement requires a source' });
    }
    if ((value.generation === 'model_inference') !== (value.evidenceLevel === 'inference_only')) {
      context.addIssue({
        code: 'custom',
        message: 'Model inference must use the inference-only evidence level',
      });
    }
  });

export type ToyAbilityCandidate = Readonly<z.infer<typeof toyAbilityCandidateSchema>>;

export const toyCatalogCandidateSchema = z
  .object({
    externalId: identifierSchema,
    name: boundedText(200),
    brand: boundedText(120).nullable(),
    series: boundedText(120).nullable(),
    model: boundedText(120).nullable(),
    barcode: z
      .string()
      .min(4)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/u)
      .refine(isValidToyProductCode)
      .nullable(),
    manufacturer: boundedText(160).nullable(),
    toyTypes: z.array(boundedText(60)).max(10),
    playSummary: boundedText(2_000).nullable(),
    materialsSummary: boundedText(500).nullable(),
    advertisedAge: catalogAgeRangeSchema.nullable(),
    safetyNotice: boundedText(2_000).nullable(),
    imageUrl: nullableHttpsUrlSchema,
    sources: z.array(catalogLookupSourceSchema).min(1).max(12),
    fieldProvenance: z
      .array(toyCatalogFieldProvenanceSchema)
      .max(32)
      .superRefine(uniqueFieldProvenance),
    abilities: z
      .array(toyAbilityCandidateSchema)
      .max(TOY_ABILITY_DIMENSIONS.length)
      .superRefine((abilities, context) => {
        const dimensions = new Set<ToyAbilityDimension>();
        abilities.forEach((ability, index) => {
          if (dimensions.has(ability.dimension)) {
            context.addIssue({
              code: 'custom',
              path: [index, 'dimension'],
              message: 'Toy ability dimensions must be unique',
            });
          }
          dimensions.add(ability.dimension);
        });
      }),
  })
  .strict();

export type ToyCatalogCandidate = Readonly<z.infer<typeof toyCatalogCandidateSchema>>;

const toyLookupQuerySchema = z
  .object({
    name: boundedText(120).optional(),
    brand: boundedText(120).optional(),
    model: boundedText(120).optional(),
    barcode: z
      .string()
      .trim()
      .min(4)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/u)
      .refine(isValidToyProductCode)
      .optional(),
    locale: localeSchema,
    region: regionPreferenceSchema,
  })
  .strict()
  .refine((value) => value.name !== undefined || value.barcode !== undefined, {
    message: 'A toy name or barcode is required',
  });

export const toyCatalogLookupRequestSchema = z
  .object({
    query: toyLookupQuerySchema,
    limit: z.number().int().min(1).max(MAX_TOY_CATALOG_CANDIDATES),
    correlationId: correlationIdSchema,
    timeoutMs: timeoutSchema,
    signal: signalSchema,
  })
  .strict();

export type ToyCatalogLookupRequest = Readonly<z.input<typeof toyCatalogLookupRequestSchema>>;

export const isbn10Schema = z
  .string()
  .regex(/^\d{9}[\dX]$/u)
  .refine((value) => normalizeIsbn(value) === value);
export const isbn13Schema = z
  .string()
  .regex(/^97[89]\d{10}$/u)
  .refine((value) => normalizeIsbn(value) === value);
const looseIsbnSchema = z
  .string()
  .trim()
  .min(10)
  .max(24)
  .regex(/^[0-9Xx -]+$/u)
  .refine((value) => normalizeIsbn(value) !== null);

const bookCatalogCandidateDataSchema = z
  .object({
    externalId: identifierSchema,
    workId: identifierSchema.nullable(),
    editionId: identifierSchema.nullable(),
    title: boundedText(300),
    subtitle: boundedText(300).nullable(),
    authors: z.array(boundedText(160)).max(24),
    translators: z.array(boundedText(160)).max(24),
    illustrators: z.array(boundedText(160)).max(24),
    publishers: z.array(boundedText(200)).max(12),
    publishedDate: boundedText(40).nullable(),
    editionStatement: boundedText(120).nullable(),
    binding: boundedText(80).nullable(),
    pageCount: z.number().int().min(1).max(100_000).nullable(),
    languages: z.array(boundedText(35)).max(12),
    isbn10: isbn10Schema.nullable(),
    isbn13: isbn13Schema.nullable(),
    series: boundedText(200).nullable(),
    volume: boundedText(80).nullable(),
    subjects: z.array(boundedText(100)).max(20),
    audienceAge: catalogAgeRangeSchema.nullable(),
    summary: boundedText(4_000).nullable(),
    coverUrl: nullableHttpsUrlSchema,
    sources: z.array(catalogLookupSourceSchema).min(1).max(12),
    fieldProvenance: z
      .array(bookCatalogFieldProvenanceSchema)
      .max(40)
      .superRefine(uniqueFieldProvenance),
  })
  .strict();

export const qwenBookCatalogCandidateDataSchema = bookCatalogCandidateDataSchema.extend({
  sources: z.array(qwenBookCatalogSourceSchema).min(1).max(12),
});

export const bookCatalogCandidateSchema = bookCatalogCandidateDataSchema.extend({
  omittedFields: z
    .array(z.enum(BOOK_CATALOG_OMISSION_FIELDS))
    .min(1)
    .max(BOOK_CATALOG_OMISSION_FIELDS.length)
    .readonly()
    .optional(),
});

export type BookCatalogCandidate = Readonly<z.infer<typeof bookCatalogCandidateSchema>>;

const bookLookupQuerySchema = z
  .object({
    isbn: looseIsbnSchema.optional(),
    title: boundedText(300).optional(),
    author: boundedText(160).optional(),
    publisher: boundedText(200).optional(),
    locale: localeSchema,
  })
  .strict()
  .refine((value) => value.isbn !== undefined || value.title !== undefined, {
    message: 'ISBN or title is required',
  });

export const bookCatalogLookupRequestSchema = z
  .object({
    query: bookLookupQuerySchema,
    limit: z.number().int().min(1).max(MAX_BOOK_CATALOG_CANDIDATES),
    correlationId: correlationIdSchema,
    timeoutMs: timeoutSchema,
    signal: signalSchema,
  })
  .strict();

export type BookCatalogLookupRequest = Readonly<z.input<typeof bookCatalogLookupRequestSchema>>;

export type CatalogLookupProviderDescriptor = Readonly<{
  capability: typeof CATALOG_LOOKUP_CAPABILITY_ID;
  catalog: 'toy' | 'book';
  provider: string;
  model: string | null;
  region: string;
  retention: string;
}>;

export type ToyCatalogLookupResult = Readonly<{
  provider: string;
  descriptor: CatalogLookupProviderDescriptor;
  candidates: readonly ToyCatalogCandidate[];
  latencyMs: number;
  correlationId: string;
}>;

export type BookCatalogLookupResult = Readonly<{
  provider: string;
  descriptor: CatalogLookupProviderDescriptor;
  candidates: readonly BookCatalogCandidate[];
  hasDiscardedCandidates?: true;
  latencyMs: number;
  correlationId: string;
}>;

export interface ToyCatalogLookupProvider {
  readonly provider: string;
  readonly descriptor: CatalogLookupProviderDescriptor;
  lookup(request: ToyCatalogLookupRequest): Promise<ToyCatalogLookupResult>;
}

export interface BookCatalogLookupProvider {
  readonly provider: string;
  readonly descriptor: CatalogLookupProviderDescriptor;
  lookup(request: BookCatalogLookupRequest): Promise<BookCatalogLookupResult>;
}

export function normalizeIsbn(value: string): string | null {
  const normalized = value.replace(/[ -]/gu, '').toUpperCase();
  if (/^\d{9}[\dX]$/u.test(normalized)) {
    const total = [...normalized].reduce((sum, character, index) => {
      const digit = character === 'X' ? 10 : Number(character);
      return sum + digit * (10 - index);
    }, 0);
    return total % 11 === 0 ? normalized : null;
  }
  if (/^97[89]\d{10}$/u.test(normalized)) {
    const digits = [...normalized].map(Number);
    const weighted = digits
      .slice(0, 12)
      .reduce((sum, digit, index) => sum + digit * (index % 2 === 0 ? 1 : 3), 0);
    const expected = (10 - (weighted % 10)) % 10;
    return digits[12] === expected ? normalized : null;
  }
  return null;
}

/**
 * Truncates at a Unicode code-point boundary so the result never exceeds the
 * persistence contract's UTF-8 byte budget.
 */
export function truncateUtf8Text(value: string, maximumBytes: number): string {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) return '';
  if (UTF8_ENCODER.encode(value).byteLength <= maximumBytes) return value;
  let usedBytes = 0;
  let result = '';
  for (const character of value) {
    const characterBytes = UTF8_ENCODER.encode(character).byteLength;
    if (usedBytes + characterBytes > maximumBytes) break;
    result += character;
    usedBytes += characterBytes;
  }
  return result;
}

function canonicalHttpsUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      return null;
    }
    const canonical = parsed.toString();
    return UTF8_ENCODER.encode(canonical).byteLength <= 2_048 ? canonical : null;
  } catch {
    return null;
  }
}

export function validateCatalogCandidateReferences(
  candidate: Readonly<{
    sources: readonly CatalogLookupSource[];
    fieldProvenance: readonly CatalogFieldProvenance[];
  }>,
  extraReferences: readonly string[] = [],
): boolean {
  const sourceIds = new Set(candidate.sources.map((source) => source.sourceId));
  if (sourceIds.size !== candidate.sources.length) return false;
  return [
    ...candidate.fieldProvenance.flatMap((field) => field.sourceIds),
    ...extraReferences,
  ].every((sourceId) => sourceIds.has(sourceId));
}

function hasCompleteFieldProvenance(
  candidate: Readonly<Record<string, unknown>>,
  allowedFields: readonly string[],
): boolean {
  const documented = new Set(
    (candidate['fieldProvenance'] as readonly CatalogFieldProvenance[]).map(({ field }) => field),
  );
  for (const field of allowedFields.filter((value) => !value.includes('.'))) {
    const value = candidate[field];
    if (!isPopulatedCatalogValue(value) || documented.has(field)) continue;
    const nestedFields = allowedFields.filter((value) => value.startsWith(`${field}.`));
    if (nestedFields.length === 0 || typeof value !== 'object' || value === null) return false;
    const nestedValue = value as Readonly<Record<string, unknown>>;
    for (const nestedField of nestedFields) {
      const property = nestedField.slice(field.length + 1);
      if (isPopulatedCatalogValue(nestedValue[property]) && !documented.has(nestedField)) {
        return false;
      }
    }
  }
  return true;
}

function isPopulatedCatalogValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

export function suppliedBookCover(value: unknown, keys: readonly string[]): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const links = value as Record<string, unknown>;
  return keys.map((key) => links[key]).find((link) => link !== null && link !== undefined);
}

// Validate provider metadata field by field while keeping the public candidate schema strict.
export function parseBookCatalogCandidate(
  value: Readonly<Record<string, unknown>>,
  provenance: readonly CatalogFieldProvenance[],
  supplied: Readonly<Record<string, unknown>> = value,
  schema = bookCatalogCandidateDataSchema,
): BookCatalogCandidate | null {
  const candidate = { ...value };
  const retainedFields = new Set<string>(['title']);
  const omittedFields: BookCatalogOptionalField[] = [];
  for (const field of BOOK_CATALOG_OPTIONAL_FIELDS) {
    const fieldSchema = schema.shape[field];
    const parsed = fieldSchema.safeParse(candidate[field]);
    candidate[field] = parsed.success ? parsed.data : fieldSchema instanceof z.ZodArray ? [] : null;
    if (isPopulatedCatalogValue(candidate[field])) retainedFields.add(field);
    else if (isPopulatedCatalogValue(supplied[field])) omittedFields.push(field);
  }
  candidate['fieldProvenance'] = provenance.filter(({ field }) =>
    retainedFields.has(field.split('.')[0] ?? ''),
  );
  const parsed = schema.safeParse(candidate);
  return parsed.success && validateBookCatalogCandidateReferences(parsed.data)
    ? Object.freeze({
        ...parsed.data,
        ...(omittedFields.length > 0 ? { omittedFields: Object.freeze(omittedFields) } : {}),
      })
    : null;
}

export function validateBookCatalogCandidateReferences(candidate: BookCatalogCandidate): boolean {
  return (
    validateCatalogCandidateReferences(candidate) &&
    hasCompleteFieldProvenance(candidate, BOOK_CATALOG_PROVENANCE_FIELDS)
  );
}

export function validateToyCatalogCandidateReferences(candidate: ToyCatalogCandidate): boolean {
  const abilitySourceIds = candidate.abilities.flatMap((ability) => ability.sourceIds);
  if (
    !validateCatalogCandidateReferences(candidate, abilitySourceIds) ||
    !hasCompleteFieldProvenance(candidate, TOY_CATALOG_PROVENANCE_FIELDS)
  ) {
    return false;
  }
  const sourceTypes = new Map(
    candidate.sources.map((source) => [source.sourceId, source.sourceType] as const),
  );
  return candidate.abilities.every((ability) => {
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
  });
}
