import type { FastifyInstance, FastifyRequest } from 'fastify';
import { PILOT_API_ERROR_CODES } from '@parenting-assistant/contracts';
import {
  MAX_BOOK_CATALOG_CANDIDATES,
  MAX_RESOURCE_PHOTO_BYTES,
  MAX_RESOURCE_PHOTO_TOTAL_BYTES,
  MAX_RESOURCE_PHOTOS,
  MAX_TOY_CATALOG_CANDIDATES,
  BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS,
  RESOURCE_PHOTO_MIME_TYPES,
  TOY_RESOURCE_PHOTO_IDENTITY_FIELDS,
  bookCatalogLookupRequestSchema,
  ProviderOperationError,
  QwenBookMissingTitleSourceError,
  toyCatalogLookupRequestSchema,
  type BookCatalogLookupRequest,
  type ResourcePhoto,
  type ResourcePhotoMimeType,
  type ResourcePhotoUnderstandingResult,
  type ToyCatalogLookupRequest,
} from '@parenting-assistant/providers';
import {
  type LocalAlphaProviderAdmin,
  LOCAL_ALPHA_CATALOG_LOOKUP_TIMEOUT_MS,
  LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_OPERATION_TIMEOUT_MS,
  LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_TIMEOUT_MS,
  type ConfigureLocalAlphaGoogleBooksInput,
  type LocalAlphaBookCatalogLookupProvider,
} from '../../local-provider-admin.js';
import { beginLocalPilotOperation } from '../../operation-signal.js';
import { sanitizeLocalResourcePhoto } from '../../local-resource-photo-sanitizer.js';
import { BOOK_CATALOG_INVALID_REASONS, PilotApiError } from '../../http/errors.js';
import { errorResponseSchemas } from '../../http/schema.js';
import {
  exactPlainDataRecord,
  optionalRecordString,
  requiredBodyString,
  requiredBodyTrue,
  requiredExactBody,
  requiredRecordString,
} from '../../http/request.js';
import { requireCsrf, requireSession } from '../../http/session.js';

import {
  bookCatalogLookupBodySchema,
  bookCatalogLookupResponseSchema,
  catalogLookupStateResponseSchema,
  googleBooksCatalogConfigurationBodySchema,
  resourcePhotoIntakePreviewBodySchema,
  resourcePhotoIntakePreviewResponseSchema,
  resourcePhotoIntakeStatusResponseSchema,
  toyCatalogLookupBodySchema,
  toyCatalogLookupResponseSchema,
} from './catalog-schemas.js';
import { mapProviderConfigurationError } from './provider-errors.js';
import type { ValidLocalPilotAppComposition } from '../composition.js';
import { exactAsq3RequestRecord } from '../document-input.js';
import {
  requireFamilyMemberAuthority,
  requireActiveAlphaMember,
  requireFamilyMemberAction,
  requireProviderAdministrator,
} from '../member-access.js';

const LOCAL_ALPHA_CATALOG_LOOKUP_OPERATION_TIMEOUT_MS =
  LOCAL_ALPHA_CATALOG_LOOKUP_TIMEOUT_MS + 5_000;

const LOCAL_PILOT_RESOURCE_PHOTO_UPLOAD_BODY_LIMIT =
  Math.ceil(MAX_RESOURCE_PHOTO_TOTAL_BYTES / 3) * 4 + 16 * 1_024;

export function registerLocalAlphaCatalogRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
): void {
  const requireAction = requireFamilyMemberAction.bind(undefined, composition);
  app.get(
    '/pilot/v1/catalog-lookup/status',
    {
      schema: {
        response: { 200: catalogLookupStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireFamilyMemberAuthority(composition, session, operation.signal);
        return providerAdmin.publicCatalogLookupState(member.systemAdmin);
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/resource-photo-intake/status',
    {
      schema: {
        response: { 200: resourcePhotoIntakeStatusResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return providerAdmin.publicResourcePhotoUnderstandingState();
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/resource-photo-intake:preview',
    {
      bodyLimit: LOCAL_PILOT_RESOURCE_PHOTO_UPLOAD_BODY_LIMIT,
      schema: {
        body: resourcePhotoIntakePreviewBodySchema,
        response: { 200: resourcePhotoIntakePreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_OPERATION_TIMEOUT_MS,
      );
      let photos: readonly ResourcePhoto[] = Object.freeze([]);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'document:intake_preview', operation.signal);
        const preview = requiredResourcePhotoIntakePreview(request);
        photos = preview.photos;
        try {
          const result = await providerAdmin.understandResourcePhotos({
            resourceKind: preview.kind,
            photos,
            locale: 'zh-CN',
            region: 'CN',
            classification: 'family_sensitive',
            correlationId: `resource-photo-intake-${request.id}`.slice(0, 128),
            timeoutMs: LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_TIMEOUT_MS,
            signal: operation.signal,
          });
          return publicResourcePhotoIntakePreview(result);
        } catch (error) {
          throw mapResourcePhotoUnderstandingError(error);
        }
      } finally {
        for (const photo of photos) photo.bytes.fill(0);
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/admin/catalog-lookup/google-books',
    {
      schema: {
        body: googleBooksCatalogConfigurationBodySchema,
        response: { 200: catalogLookupStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const input: ConfigureLocalAlphaGoogleBooksInput = Object.freeze({
          apiKey: requiredBodyString(request, 'apiKey', 1, 4_096),
          approvedForCatalogLookup: requiredBodyTrue(request, 'approvedForCatalogLookup'),
        });
        try {
          await providerAdmin.configureGoogleBooks(input);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicCatalogLookupState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toy-catalog:lookup',
    {
      schema: {
        body: toyCatalogLookupBodySchema,
        response: { 200: toyCatalogLookupResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_ALPHA_CATALOG_LOOKUP_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'document:intake_preview', operation.signal);
        const input = requiredToyCatalogLookup(request, operation.signal);
        try {
          return await providerAdmin.lookupToyCatalog(input);
        } catch (error) {
          throw mapCatalogLookupError(error);
        }
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/book-catalog:lookup',
    {
      schema: {
        body: bookCatalogLookupBodySchema,
        response: {
          200: bookCatalogLookupResponseSchema,
          ...errorResponseSchemas,
          502: {
            ...errorResponseSchemas[502],
            properties: {
              ...errorResponseSchemas[502].properties,
              code: { type: 'string', enum: PILOT_API_ERROR_CODES },
              reason: { type: 'string', enum: BOOK_CATALOG_INVALID_REASONS },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_ALPHA_CATALOG_LOOKUP_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireAction(session, 'document:intake_preview', operation.signal);
        const input = requiredBookCatalogLookup(request, operation.signal);
        try {
          return await providerAdmin.lookupBookCatalog(input.provider, input.request);
        } catch (error) {
          throw mapCatalogLookupError(error, input.provider === 'qwen_web_book_enrichment');
        }
      } finally {
        operation.dispose();
      }
    },
  );
}

function requiredToyCatalogLookup(
  request: FastifyRequest,
  signal: AbortSignal,
): ToyCatalogLookupRequest {
  let body: Record<string, unknown>;
  let query: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, ['provider', 'query']);
    query = exactPlainDataRecord(body['query'], [
      'name',
      'brand',
      'model',
      'barcode',
      'locale',
      'region',
    ]);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if (body['provider'] !== 'qwen_web_toy_lookup') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const name = optionalRecordString(query, 'name', 1, 120);
  const locale = requiredRecordString(query, 'locale', 2, 35);
  const region = requiredRecordString(query, 'region', 2, 64);
  const brand = optionalRecordString(query, 'brand', 1, 120);
  const model = optionalRecordString(query, 'model', 1, 120);
  const barcode = optionalRecordString(query, 'barcode', 4, 64);
  if (name === undefined && barcode === undefined) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const input = Object.freeze({
    query: Object.freeze({
      ...(name === undefined ? {} : { name }),
      ...(brand === undefined ? {} : { brand }),
      ...(model === undefined ? {} : { model }),
      ...(barcode === undefined ? {} : { barcode }),
      locale,
      region,
    }),
    limit: MAX_TOY_CATALOG_CANDIDATES,
    correlationId: `toy-catalog-${request.id}`.slice(0, 128),
    timeoutMs: LOCAL_ALPHA_CATALOG_LOOKUP_TIMEOUT_MS,
    signal,
  });
  if (!toyCatalogLookupRequestSchema.safeParse(input).success) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return input;
}

function requiredBookCatalogLookup(
  request: FastifyRequest,
  signal: AbortSignal,
): Readonly<{
  provider: LocalAlphaBookCatalogLookupProvider;
  request: BookCatalogLookupRequest;
}> {
  let body: Record<string, unknown>;
  let query: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, ['provider', 'query']);
    query = exactPlainDataRecord(body['query'], ['isbn', 'title', 'author', 'publisher', 'locale']);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const provider = body['provider'];
  if (
    provider !== 'open_library_book_lookup' &&
    provider !== 'google_books_book_lookup' &&
    provider !== 'qwen_web_book_enrichment'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const isbn = optionalRecordString(query, 'isbn', 10, 24);
  const title = optionalRecordString(query, 'title', 1, 300);
  if (isbn === undefined && title === undefined) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const author = optionalRecordString(query, 'author', 1, 160);
  const publisher = optionalRecordString(query, 'publisher', 1, 200);
  const locale = requiredRecordString(query, 'locale', 2, 35);
  const catalogRequest = Object.freeze({
    query: Object.freeze({
      ...(isbn === undefined ? {} : { isbn }),
      ...(title === undefined ? {} : { title }),
      ...(author === undefined ? {} : { author }),
      ...(publisher === undefined ? {} : { publisher }),
      locale,
    }),
    limit: MAX_BOOK_CATALOG_CANDIDATES,
    correlationId: `book-catalog-${request.id}`.slice(0, 128),
    timeoutMs: LOCAL_ALPHA_CATALOG_LOOKUP_TIMEOUT_MS,
    signal,
  });
  if (!bookCatalogLookupRequestSchema.safeParse(catalogRequest).success) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    provider,
    request: catalogRequest,
  });
}

function requiredResourcePhotoIntakePreview(request: FastifyRequest): Readonly<{
  kind: 'toy' | 'book';
  photos: readonly ResourcePhoto[];
}> {
  const photos: ResourcePhoto[] = [];
  try {
    const body = requiredExactBody(request, ['kind', 'sources', 'cloudDisclosureConsent']);
    const kind = body['kind'];
    const sources = body['sources'];
    if (
      (kind !== 'toy' && kind !== 'book') ||
      body['cloudDisclosureConsent'] !== true ||
      !Array.isArray(sources) ||
      sources.length < 1 ||
      sources.length > MAX_RESOURCE_PHOTOS
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }

    let totalBytes = 0;
    for (const source of sources) {
      const record = exactAsq3RequestRecord(source, ['mimeType', 'dataBase64']);
      const mimeType = record['mimeType'];
      const dataBase64 = record['dataBase64'];
      if (
        typeof mimeType !== 'string' ||
        !RESOURCE_PHOTO_MIME_TYPES.includes(mimeType as ResourcePhotoMimeType) ||
        typeof dataBase64 !== 'string' ||
        dataBase64.length < 4 ||
        dataBase64.length > Math.ceil(MAX_RESOURCE_PHOTO_BYTES / 3) * 4 ||
        !isCanonicalBase64Syntax(dataBase64)
      ) {
        throw new PilotApiError(400, 'invalid_request', 'Request rejected');
      }
      const decoded = Buffer.from(dataBase64, 'base64');
      try {
        totalBytes += decoded.byteLength;
        if (
          decoded.byteLength < 1 ||
          decoded.byteLength > MAX_RESOURCE_PHOTO_BYTES ||
          totalBytes > MAX_RESOURCE_PHOTO_TOTAL_BYTES ||
          decoded.toString('base64') !== dataBase64 ||
          !resourcePhotoMagicMatches(mimeType as ResourcePhotoMimeType, decoded)
        ) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
        photos.push(
          Object.freeze({
            mimeType: mimeType as ResourcePhotoMimeType,
            bytes: sanitizeLocalResourcePhoto(decoded, mimeType as ResourcePhotoMimeType),
          }),
        );
      } finally {
        decoded.fill(0);
      }
    }
    return Object.freeze({ kind, photos: Object.freeze(photos) });
  } catch (error) {
    for (const photo of photos) photo.bytes.fill(0);
    if (error instanceof PilotApiError) throw error;
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
}

function resourcePhotoMagicMatches(mimeType: ResourcePhotoMimeType, bytes: Uint8Array): boolean {
  if (mimeType === 'image/jpeg') {
    return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function publicResourcePhotoIntakePreview(
  result: ResourcePhotoUnderstandingResult,
): ResourcePhotoUnderstandingResult {
  const source = result.metadata;
  const metadata = Object.freeze({
    provider: source.provider,
    model: source.model,
    version: source.version,
    region: source.region,
    retention: source.retention,
    latencyMs: source.latencyMs,
    ...(source.inputUnits === undefined ? {} : { inputUnits: source.inputUnits }),
    ...(source.outputUnits === undefined ? {} : { outputUnits: source.outputUnits }),
    correlationId: source.correlationId,
  });
  if (result.resourceKind === 'toy') {
    const identityFields = new Set<string>(TOY_RESOURCE_PHOTO_IDENTITY_FIELDS);
    return Object.freeze({
      ...result,
      candidates: Object.freeze(
        result.candidates.map((candidate) =>
          Object.freeze({
            ...candidate,
            data: Object.freeze({
              name: candidate.data.name,
              brand: candidate.data.brand,
              series: candidate.data.series,
              model: candidate.data.model,
              barcode: candidate.data.barcode,
              manufacturer: candidate.data.manufacturer,
              toyTypes: [] as string[],
              playSummary: null,
              materialsSummary: null,
              advertisedAge: null,
              safetyNotice: null,
            }),
            fieldEvidence: candidate.fieldEvidence.filter(({ field }) => identityFields.has(field)),
          }),
        ),
      ),
      metadata,
    });
  }

  const identityFields = new Set<string>(BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS);
  return Object.freeze({
    ...result,
    candidates: Object.freeze(
      result.candidates.map((candidate) =>
        Object.freeze({
          ...candidate,
          data: Object.freeze({
            title: candidate.data.title,
            subtitle: candidate.data.subtitle,
            authors: [...candidate.data.authors],
            translators: [] as string[],
            illustrators: [] as string[],
            publishers: [...candidate.data.publishers],
            publishedDate: null,
            editionStatement: null,
            binding: null,
            pageCount: null,
            languages: [] as string[],
            isbn10: candidate.data.isbn10,
            isbn13: candidate.data.isbn13,
            series: candidate.data.series,
            volume: candidate.data.volume,
            subjects: [] as string[],
            audienceAge: null,
          }),
          fieldEvidence: candidate.fieldEvidence.filter(({ field }) => identityFields.has(field)),
        }),
      ),
    ),
    metadata,
  });
}

function isCanonicalBase64Syntax(value: string): boolean {
  if (value.length % 4 !== 0) return false;
  const firstPadding = value.indexOf('=');
  const contentLength = firstPadding === -1 ? value.length : firstPadding;
  const paddingLength = value.length - contentLength;
  if (paddingLength > 2 || (paddingLength > 0 && contentLength < 2)) return false;
  for (let index = 0; index < contentLength; index += 1) {
    const code = value.charCodeAt(index);
    if (!(
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0x30 && code <= 0x39) ||
      code === 0x2b ||
      code === 0x2f
    )) {
      return false;
    }
  }
  for (let index = contentLength; index < value.length; index += 1) {
    if (value.charCodeAt(index) !== 0x3d) return false;
  }
  return true;
}

/**
 * Converts provider diagnostics into a small, stable local vocabulary. Never
 * reuse an upstream message here: it can contain request bodies, credentials,
 * provider request IDs, or other details that do not belong in the browser.
 */
function mapCatalogLookupError(error: unknown, qwenBook = false): PilotApiError {
  if (!(error instanceof ProviderOperationError)) {
    return new PilotApiError(502, 'catalog_upstream_error', 'Catalog lookup failed');
  }
  switch (error.code) {
    case 'PROVIDER_AUTHENTICATION_FAILED':
      return new PilotApiError(
        400,
        'catalog_authentication_failed',
        'Catalog provider authentication failed',
      );
    case 'PROVIDER_RATE_LIMITED':
      return new PilotApiError(429, 'catalog_rate_limited', 'Catalog provider rate limit exceeded');
    case 'PROVIDER_TIMEOUT':
      return new PilotApiError(504, 'catalog_timeout', 'Catalog lookup timed out');
    case 'PROVIDER_ABORTED':
      return new PilotApiError(503, 'catalog_cancelled', 'Catalog lookup was cancelled');
    case 'PROVIDER_CONFIGURATION_INVALID':
    case 'PROVIDER_REGION_NOT_APPROVED':
      return new PilotApiError(
        400,
        'catalog_configuration_invalid',
        'Catalog provider configuration is invalid',
      );
    case 'PROVIDER_INPUT_INVALID':
    case 'PROVIDER_PAYLOAD_TOO_LARGE':
      return new PilotApiError(400, 'invalid_request', 'Request rejected');
    case 'PROVIDER_INVALID_OUTPUT':
      return new PilotApiError(
        502,
        'catalog_response_invalid',
        'Catalog provider returned an invalid response',
        qwenBook
          ? error instanceof QwenBookMissingTitleSourceError
            ? 'missing_title_source'
            : 'unparseable_response'
          : undefined,
      );
    default:
      return new PilotApiError(502, 'catalog_upstream_error', 'Catalog lookup failed');
  }
}

function mapResourcePhotoUnderstandingError(error: unknown): PilotApiError {
  if (!(error instanceof ProviderOperationError)) {
    return new PilotApiError(
      502,
      'resource_photo_upstream_error',
      'Photo recognition is temporarily unavailable',
    );
  }
  switch (error.code) {
    case 'PROVIDER_AUTHENTICATION_FAILED':
      return new PilotApiError(
        400,
        'resource_photo_authentication_failed',
        'Photo recognition provider authentication failed',
      );
    case 'PROVIDER_RATE_LIMITED':
      return new PilotApiError(
        429,
        'resource_photo_rate_limited',
        'Photo recognition provider rate limit exceeded',
      );
    case 'PROVIDER_TIMEOUT':
      return new PilotApiError(504, 'resource_photo_timeout', 'Photo recognition timed out');
    case 'PROVIDER_ABORTED':
      return new PilotApiError(503, 'resource_photo_cancelled', 'Photo recognition was cancelled');
    case 'PROVIDER_CONFIGURATION_INVALID':
    case 'PROVIDER_REGION_NOT_APPROVED':
      return new PilotApiError(
        503,
        'resource_photo_not_configured',
        'Photo recognition is not configured',
      );
    case 'PROVIDER_INPUT_INVALID':
    case 'PROVIDER_PAYLOAD_TOO_LARGE':
      return new PilotApiError(400, 'invalid_request', 'Request rejected');
    case 'PROVIDER_INVALID_OUTPUT':
      return new PilotApiError(
        502,
        'resource_photo_response_invalid',
        'Photo recognition provider returned an invalid response',
      );
    case 'PROVIDER_CAPABILITY_UNAVAILABLE':
    case 'PROVIDER_DURATION_EXCEEDED':
    case 'PROVIDER_LOCAL_EXECUTION_FAILED':
    case 'PROVIDER_PAGE_LIMIT_EXCEEDED':
    case 'PROVIDER_UPSTREAM_REJECTED':
    case 'PROVIDER_UPSTREAM_UNAVAILABLE':
    default:
      return new PilotApiError(
        502,
        'resource_photo_upstream_error',
        'Photo recognition is temporarily unavailable',
      );
  }
}
