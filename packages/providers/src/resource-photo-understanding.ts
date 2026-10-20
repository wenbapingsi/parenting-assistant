import { z } from 'zod';

import { isValidToyProductCode } from './catalog-lookup.js';
import type { DataClassification, ProviderMetadata } from './index.js';

export const RESOURCE_PHOTO_UNDERSTANDING_CAPABILITY_ID = 'resource_photo_understanding' as const;
export const RESOURCE_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png'] as const;
export const RESOURCE_PHOTO_EVIDENCE_KINDS = ['visible_text', 'visual_inference'] as const;
export const MAX_RESOURCE_PHOTOS = 3;
export const MAX_RESOURCE_PHOTO_BYTES = 7 * 1_024 * 1_024;
export const MAX_RESOURCE_PHOTO_TOTAL_BYTES = 12 * 1_024 * 1_024;
export const MAX_RESOURCE_PHOTO_CANDIDATES = 3;
export const MAX_RESOURCE_PHOTO_TIMEOUT_MS = 120_000;

export const TOY_RESOURCE_PHOTO_FIELDS = [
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
  'safetyNotice',
] as const;

/**
 * Photo understanding is an identity step, not a catalog-enrichment step.
 * These are the only toy fields a visual provider may populate. The remaining
 * public candidate fields stay empty until a separately disclosed catalog
 * lookup returns sourced product information.
 */
export const TOY_RESOURCE_PHOTO_IDENTITY_FIELDS = [
  'name',
  'brand',
  'series',
  'model',
  'barcode',
  'manufacturer',
] as const;

export const BOOK_RESOURCE_PHOTO_FIELDS = [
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
] as const;

/** See {@link TOY_RESOURCE_PHOTO_IDENTITY_FIELDS}. */
export const BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS = [
  'title',
  'subtitle',
  'authors',
  'publishers',
  'isbn10',
  'isbn13',
  'series',
  'volume',
] as const;

export type ResourcePhotoMimeType = (typeof RESOURCE_PHOTO_MIME_TYPES)[number];
export type ResourcePhotoEvidenceKind = (typeof RESOURCE_PHOTO_EVIDENCE_KINDS)[number];
export type ToyResourcePhotoField = (typeof TOY_RESOURCE_PHOTO_FIELDS)[number];
export type BookResourcePhotoField = (typeof BOOK_RESOURCE_PHOTO_FIELDS)[number];
export type ToyResourcePhotoIdentityField = (typeof TOY_RESOURCE_PHOTO_IDENTITY_FIELDS)[number];
export type BookResourcePhotoIdentityField = (typeof BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS)[number];

const UTF8_ENCODER = new TextEncoder();

const boundedText = (maximumBytes: number): z.ZodString =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximumBytes)
    .refine((value) => UTF8_ENCODER.encode(value).byteLength <= maximumBytes)
    .refine((value) => !containsForbiddenControlCharacter(value));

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
const regionSchema = z
  .string()
  .min(2)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u);

export const resourcePhotoSchema = z
  .object({
    bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
    mimeType: z.enum(RESOURCE_PHOTO_MIME_TYPES),
  })
  .strict();

const requestBaseSchema = z
  .object({
    photos: z.array(resourcePhotoSchema).min(1).max(MAX_RESOURCE_PHOTOS),
    locale: localeSchema,
    region: regionSchema,
    classification: z.enum(['synthetic', 'family_sensitive']),
    correlationId: correlationIdSchema,
    timeoutMs: z.number().int().min(1).max(MAX_RESOURCE_PHOTO_TIMEOUT_MS),
    signal: z.instanceof(AbortSignal).optional(),
  })
  .strict();

export const toyResourcePhotoUnderstandingRequestSchema = requestBaseSchema
  .extend({ resourceKind: z.literal('toy') })
  .strict();
export const bookResourcePhotoUnderstandingRequestSchema = requestBaseSchema
  .extend({ resourceKind: z.literal('book') })
  .strict();
export const resourcePhotoUnderstandingRequestSchema = z.discriminatedUnion('resourceKind', [
  toyResourcePhotoUnderstandingRequestSchema,
  bookResourcePhotoUnderstandingRequestSchema,
]);

export const resourcePhotoEvidenceSchema = z
  .object({
    sourceIndex: z
      .number()
      .int()
      .min(0)
      .max(MAX_RESOURCE_PHOTOS - 1),
    evidenceKind: z.enum(RESOURCE_PHOTO_EVIDENCE_KINDS),
    confidence: z.number().finite().min(0).max(1),
    evidenceText: boundedText(300).nullable(),
  })
  .strict();

export const toyResourcePhotoFieldEvidenceSchema = z
  .object({
    field: z.enum(TOY_RESOURCE_PHOTO_FIELDS),
    evidence: z.array(resourcePhotoEvidenceSchema).min(1).max(MAX_RESOURCE_PHOTOS),
  })
  .strict();
export const bookResourcePhotoFieldEvidenceSchema = z
  .object({
    field: z.enum(BOOK_RESOURCE_PHOTO_FIELDS),
    evidence: z.array(resourcePhotoEvidenceSchema).min(1).max(MAX_RESOURCE_PHOTOS),
  })
  .strict();

const ageRangeSchema = z
  .object({
    label: boundedText(120).nullable(),
    minMonths: z.number().int().min(0).max(216).nullable(),
    maxMonths: z.number().int().min(0).max(216).nullable(),
  })
  .strict();

export const toyResourcePhotoCandidateDataSchema = z
  .object({
    name: boundedText(200).nullable(),
    brand: boundedText(120).nullable(),
    series: boundedText(120).nullable(),
    model: boundedText(120).nullable(),
    barcode: z
      .string()
      .trim()
      .min(4)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/u)
      .refine(isValidToyProductCode)
      .nullable(),
    manufacturer: boundedText(160).nullable(),
    toyTypes: z.array(boundedText(60)).max(10),
    playSummary: boundedText(2_000).nullable(),
    materialsSummary: boundedText(500).nullable(),
    advertisedAge: ageRangeSchema.nullable(),
    safetyNotice: boundedText(2_000).nullable(),
  })
  .strict();

export const bookResourcePhotoCandidateDataSchema = z
  .object({
    title: boundedText(300).nullable(),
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
    isbn10: z
      .string()
      .regex(/^\d{9}[\dX]$/u)
      .nullable(),
    isbn13: z
      .string()
      .regex(/^97[89]\d{10}$/u)
      .nullable(),
    series: boundedText(200).nullable(),
    volume: boundedText(80).nullable(),
    subjects: z.array(boundedText(100)).max(20),
    audienceAge: ageRangeSchema.nullable(),
  })
  .strict();

export const toyResourcePhotoLookupQuerySchema = z
  .object({
    name: boundedText(120).nullable(),
    brand: boundedText(120).nullable(),
    model: boundedText(120).nullable(),
    barcode: z
      .string()
      .min(4)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/u)
      .refine(isValidToyProductCode)
      .nullable(),
    locale: localeSchema,
    region: regionSchema,
  })
  .strict()
  .refine((value) => value.name !== null || value.barcode !== null, {
    message: 'A toy name or barcode is required for catalog lookup',
  });

export const bookResourcePhotoLookupQuerySchema = z
  .object({
    isbn: z
      .string()
      .regex(/^(?:\d{9}[\dX]|97[89]\d{10})$/u)
      .nullable(),
    title: boundedText(300).nullable(),
    author: boundedText(160).nullable(),
    publisher: boundedText(200).nullable(),
    locale: localeSchema,
  })
  .strict();

export const toyResourcePhotoCandidateSchema = z
  .object({
    data: toyResourcePhotoCandidateDataSchema,
    fieldEvidence: z
      .array(toyResourcePhotoFieldEvidenceSchema)
      .max(TOY_RESOURCE_PHOTO_FIELDS.length),
    lookupQuery: toyResourcePhotoLookupQuerySchema.nullable(),
  })
  .strict();
export const bookResourcePhotoCandidateSchema = z
  .object({
    data: bookResourcePhotoCandidateDataSchema,
    fieldEvidence: z
      .array(bookResourcePhotoFieldEvidenceSchema)
      .max(BOOK_RESOURCE_PHOTO_FIELDS.length),
    lookupQuery: bookResourcePhotoLookupQuerySchema.nullable(),
  })
  .strict();

export type ResourcePhoto = Readonly<z.infer<typeof resourcePhotoSchema>>;
export type ResourcePhotoEvidence = Readonly<z.infer<typeof resourcePhotoEvidenceSchema>>;
export type ToyResourcePhotoFieldEvidence = Readonly<
  z.infer<typeof toyResourcePhotoFieldEvidenceSchema>
>;
export type BookResourcePhotoFieldEvidence = Readonly<
  z.infer<typeof bookResourcePhotoFieldEvidenceSchema>
>;
export type ToyResourcePhotoCandidateData = Readonly<
  z.infer<typeof toyResourcePhotoCandidateDataSchema>
>;
export type BookResourcePhotoCandidateData = Readonly<
  z.infer<typeof bookResourcePhotoCandidateDataSchema>
>;
export type ToyResourcePhotoLookupQuery = Readonly<
  z.infer<typeof toyResourcePhotoLookupQuerySchema>
>;
export type BookResourcePhotoLookupQuery = Readonly<
  z.infer<typeof bookResourcePhotoLookupQuerySchema>
>;
export type ToyResourcePhotoCandidate = Readonly<z.infer<typeof toyResourcePhotoCandidateSchema>>;
export type BookResourcePhotoCandidate = Readonly<z.infer<typeof bookResourcePhotoCandidateSchema>>;

type ResourcePhotoUnderstandingRequestBase = Readonly<{
  photos: readonly ResourcePhoto[];
  locale: string;
  region: string;
  classification: DataClassification;
  correlationId: string;
  timeoutMs: number;
  signal?: AbortSignal;
}>;

export type ResourcePhotoUnderstandingRequest = ResourcePhotoUnderstandingRequestBase &
  (Readonly<{ resourceKind: 'toy' }> | Readonly<{ resourceKind: 'book' }>);

export type ResourcePhotoClassification = Readonly<{
  value: 'toy' | 'book' | 'unknown';
  confidence: number;
}>;

export type ToyResourcePhotoUnderstandingResult = Readonly<{
  resourceKind: 'toy';
  classification: ResourcePhotoClassification;
  insufficient: boolean;
  candidates: readonly ToyResourcePhotoCandidate[];
  metadata: ProviderMetadata;
}>;

export type BookResourcePhotoUnderstandingResult = Readonly<{
  resourceKind: 'book';
  classification: ResourcePhotoClassification;
  insufficient: boolean;
  candidates: readonly BookResourcePhotoCandidate[];
  metadata: ProviderMetadata;
}>;

export type ResourcePhotoUnderstandingResult =
  ToyResourcePhotoUnderstandingResult | BookResourcePhotoUnderstandingResult;

export type ResourcePhotoUnderstandingCapabilities = Readonly<{
  execution: 'cloud';
  supportedMimeTypes: readonly ResourcePhotoMimeType[];
  maxImages: number;
  maxImageBytes: number;
  maxTotalBytes: number;
  requiresCredentials: boolean;
  sourceLeavesDevice: boolean;
}>;

export type ResourcePhotoUnderstandingProviderDescriptor = Readonly<{
  capability: typeof RESOURCE_PHOTO_UNDERSTANDING_CAPABILITY_ID;
  provider: string;
  model: string;
  modelVersion: string;
  region: string;
  retention: string;
  approvalPolicyId: string;
}>;

export interface ResourcePhotoUnderstandingProvider {
  readonly provider: string;
  readonly approvedForSensitiveData: boolean;
  readonly descriptor: ResourcePhotoUnderstandingProviderDescriptor;
  readonly capabilities: ResourcePhotoUnderstandingCapabilities;
  understand(request: ResourcePhotoUnderstandingRequest): Promise<ResourcePhotoUnderstandingResult>;
}

function containsForbiddenControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return (
      codePoint !== undefined &&
      (codePoint <= 8 ||
        codePoint === 11 ||
        codePoint === 12 ||
        (codePoint >= 14 && codePoint <= 31) ||
        codePoint === 127)
    );
  });
}
