import { ProviderOperationError, type OcrMimeType } from '@parenting-assistant/providers';
import { LocalAsq3OcrOutputError } from '../local-asq3-ocr.js';
import { PilotApiError } from '../http/errors.js';
import { exactPlainDataRecord } from '../http/request.js';

export const LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT = 12 * 1_024 * 1_024;

export const LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS = 90_000;

export function mapAsq3OcrError(
  error: unknown,
  mimeType: OcrMimeType,
  execution: 'local' | 'cloud',
): PilotApiError {
  if (error instanceof PilotApiError) return error;
  if (error instanceof LocalAsq3OcrOutputError) {
    return new PilotApiError(502, 'ocr_response_invalid', 'OCR returned an invalid response');
  }
  if (!(error instanceof ProviderOperationError)) {
    return new PilotApiError(502, 'ocr_upstream_unavailable', 'OCR is temporarily unavailable');
  }
  return mapDocumentParserFailure(error.code, mimeType, execution);
}

export type DocumentParserFailureCode =
  ProviderOperationError['code'] | 'PROVIDER_FAILURE_UNKNOWN' | 'DOCUMENT_PARSER_NOT_CONSENTED';

export function mapDocumentParserFailure(
  code: DocumentParserFailureCode,
  mimeType: OcrMimeType,
  execution: 'local' | 'cloud',
): PilotApiError {
  switch (code) {
    case 'DOCUMENT_PARSER_NOT_CONSENTED':
      return new PilotApiError(
        400,
        'ocr_disclosure_consent_required',
        'Cloud OCR requires explicit disclosure consent',
      );
    case 'PROVIDER_REGION_NOT_APPROVED':
      return new PilotApiError(400, 'ocr_not_approved', 'OCR is not approved for family data');
    case 'PROVIDER_PAYLOAD_TOO_LARGE':
      return new PilotApiError(400, 'ocr_source_too_large', 'OCR source exceeds the size limit');
    case 'PROVIDER_PAGE_LIMIT_EXCEEDED':
      return new PilotApiError(
        400,
        'ocr_pdf_limit_exceeded',
        'PDF exceeds the local OCR page limit',
      );
    case 'PROVIDER_INPUT_INVALID':
      return mimeType === 'application/pdf'
        ? new PilotApiError(400, 'ocr_pdf_render_failed', 'Local OCR could not read this PDF')
        : new PilotApiError(400, 'ocr_unsupported_media', 'OCR could not read this source');
    case 'PROVIDER_CONFIGURATION_INVALID':
      return new PilotApiError(503, 'ocr_disabled', 'OCR is not configured');
    case 'PROVIDER_CAPABILITY_UNAVAILABLE':
      return new PilotApiError(
        503,
        execution === 'local' ? 'ocr_local_unavailable' : 'ocr_upstream_unavailable',
        'OCR is temporarily unavailable',
      );
    case 'PROVIDER_LOCAL_EXECUTION_FAILED':
      return mimeType === 'application/pdf'
        ? new PilotApiError(503, 'ocr_pdf_render_failed', 'Local OCR could not read this PDF')
        : new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
    case 'PROVIDER_AUTHENTICATION_FAILED':
      return new PilotApiError(
        400,
        'ocr_authentication_failed',
        'OCR provider authentication failed',
      );
    case 'PROVIDER_RATE_LIMITED':
      return new PilotApiError(429, 'ocr_rate_limited', 'OCR provider rate limit exceeded');
    case 'PROVIDER_TIMEOUT':
      return new PilotApiError(504, 'ocr_timeout', 'OCR request timed out');
    case 'PROVIDER_INVALID_OUTPUT':
      return new PilotApiError(502, 'ocr_response_invalid', 'OCR returned an invalid response');
    case 'PROVIDER_ABORTED':
      return new PilotApiError(503, 'ocr_unavailable', 'OCR request was cancelled');
    case 'PROVIDER_DURATION_EXCEEDED':
    case 'PROVIDER_UPSTREAM_REJECTED':
    case 'PROVIDER_UPSTREAM_UNAVAILABLE':
    default:
      return new PilotApiError(502, 'ocr_upstream_unavailable', 'OCR is temporarily unavailable');
  }
}

export function exactAsq3RequestRecord(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  try {
    const record = exactPlainDataRecord(value, keys);
    if (
      Reflect.ownKeys(record).length !== keys.length ||
      keys.some((key) => !Object.hasOwn(record, key))
    ) {
      throw new TypeError('ASQ-3 request fields are incomplete');
    }
    return record;
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
}

export function encodeRfc5987FileName(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/gu,
    (character) => `%${character.codePointAt(0)?.toString(16).toUpperCase() ?? ''}`,
  );
}

export const LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES = 8 * 1_024 * 1_024;

export const LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH =
  Math.ceil(LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES / 3) * 4;

export function isAsq3SourceMimeType(
  value: unknown,
): value is 'application/pdf' | 'image/jpeg' | 'image/png' {
  return value === 'application/pdf' || value === 'image/jpeg' || value === 'image/png';
}

export function isValidAsq3SourceFileName(value: string): boolean {
  const hasForbiddenCharacter = [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f || character === '/' || character === '\\';
  });
  if (
    value.length < 1 ||
    value.length > 255 ||
    value !== value.trim() ||
    value === '.' ||
    value === '..' ||
    hasForbiddenCharacter ||
    Buffer.byteLength(value, 'utf8') > 255
  ) {
    return false;
  }
  try {
    return decodeURIComponent(encodeURIComponent(value)) === value;
  } catch {
    return false;
  }
}

export const asq3SourceMimeTypeSchema = {
  type: 'string',
  enum: ['application/pdf', 'image/jpeg', 'image/png'],
} as const;
