import {
  LocalPilotAsq3ReportAuthorityError,
  LocalPilotAsq3ReportCapacityError,
  LocalPilotAsq3ReportLineageError,
  LocalPilotAsq3ReportNotFoundError,
  LocalPilotAsq3ReportPersistenceError,
  LocalPilotAsq3ReportValidationError,
  LocalPilotAsq3ReportVersionConflictError,
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfilePersistenceError,
  LocalPilotChildProfileValidationError,
  LocalPilotChildProfileVersionConflictError,
  LocalPilotChildGrowthJournalAuthorityError,
  LocalPilotChildGrowthJournalCapacityError,
  LocalPilotChildGrowthJournalNotFoundError,
  LocalPilotChildGrowthJournalPersistenceError,
  LocalPilotChildGrowthJournalProfileRequiredError,
  LocalPilotChildGrowthJournalValidationError,
  LocalPilotChildGrowthJournalVersionConflictError,
  LocalPilotHealthExamAuthorityError,
  LocalPilotHealthExamCapacityError,
  LocalPilotHealthExamLineageError,
  LocalPilotHealthExamNotFoundError,
  LocalPilotHealthExamPersistenceError,
  LocalPilotHealthExamValidationError,
  LocalPilotHealthExamVersionConflictError,
  LocalPilotToyAuthorityError,
  LocalPilotToyCapacityError,
  LocalPilotToyNotFoundError,
  LocalPilotToyPersistenceError,
  LocalPilotToyProfileRequiredError,
  LocalPilotToyReferencedError,
  LocalPilotToyValidationError,
  LocalPilotToyVersionConflictError,
  LocalPilotBookAuthorityError,
  LocalPilotBookCapacityError,
  LocalPilotBookNotFoundError,
  LocalPilotBookPersistenceError,
  LocalPilotBookProfileRequiredError,
  LocalPilotBookReferencedError,
  LocalPilotBookValidationError,
  LocalPilotBookVersionConflictError,
  LocalPilotDeletionAuthorityError,
  LocalPilotDeletionConflictError,
  LocalPilotDeletionPersistenceError,
  LocalPilotDeletionValidationError,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  LocalPilotConversationBindingError,
  LocalPilotConversationReplayConflictError,
} from '@parenting-assistant/db';
import {
  LocalRealTextAlphaAsq3ReportBindingError,
  LocalRealTextAlphaChildResourceTargetBindingError,
} from '@parenting-assistant/local-alpha-core';
import { LocalPilotOperationCancelledError } from '../operation-signal.js';

// Only these public error codes may leave the API via its request log.
const LOGGABLE_ERROR_CODES = new Set([
  'asq3_report_binding_unavailable',
  'asq3_report_capacity_reached',
  'asq3_report_version_conflict',
  'book_version_conflict',
  'catalog_authentication_failed',
  'catalog_cancelled',
  'catalog_configuration_invalid',
  'catalog_rate_limited',
  'catalog_response_invalid',
  'catalog_timeout',
  'catalog_upstream_error',
  'child_growth_journal_capacity_reached',
  'child_growth_journal_unavailable',
  'child_growth_journal_version_conflict',
  'child_profile_required',
  'child_profile_version_conflict',
  'child_resource_target_unavailable',
  'child_resource_unavailable',
  'conflict',
  'conversation_provider_unavailable',
  'conversation_read_only',
  'forbidden',
  'generation_provider_not_selected',
  'health_exam_capacity_reached',
  'health_exam_version_conflict',
  'internal_error',
  'invalid_request',
  'knowledge_metadata_timeout',
  'knowledge_metadata_unavailable',
  'knowledge_source_action_invalid',
  'knowledge_source_cleanup_incomplete',
  'knowledge_source_invalid',
  'knowledge_source_remote_ambiguous',
  'knowledge_source_source_unavailable',
  'knowledge_source_sync_incomplete',
  'knowledge_source_target_in_use',
  'knowledge_source_target_invalid',
  'knowledge_source_version_conflict',
  'knowledge_source_version_exists',
  'not_found',
  'ocr_authentication_failed',
  'ocr_disabled',
  'ocr_disclosure_consent_required',
  'ocr_local_unavailable',
  'ocr_not_approved',
  'ocr_pdf_limit_exceeded',
  'ocr_pdf_render_failed',
  'ocr_pdf_unsupported',
  'ocr_rate_limited',
  'ocr_response_invalid',
  'ocr_source_too_large',
  'ocr_timeout',
  'ocr_unavailable',
  'ocr_unsupported_media',
  'ocr_upstream_unavailable',
  'pilot_unavailable',
  'provider_authentication_failed',
  'provider_configuration_invalid',
  'provider_rate_limited',
  'provider_response_invalid',
  'provider_timeout',
  'provider_upstream_error',
  'rate_limited',
  'report_lineage_conflict',
  'resource_capacity_reached',
  'resource_photo_authentication_failed',
  'resource_photo_cancelled',
  'resource_photo_not_configured',
  'resource_photo_rate_limited',
  'resource_photo_response_invalid',
  'resource_photo_timeout',
  'resource_photo_upstream_error',
  'resource_referenced',
  'review_inbox_unavailable',
  'toy_version_conflict',
  'unauthenticated',
]);

export function isLoggablePilotErrorCode(code: string): boolean {
  return LOGGABLE_ERROR_CODES.has(code);
}

export class PilotApiError extends Error {
  constructor(
    readonly statusCode: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503 | 504,
    readonly code: string,
    readonly safeMessage: string,
  ) {
    super(code);
    this.name = 'PilotApiError';
  }
}

export function mapError(error: unknown): Readonly<{
  statusCode: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503 | 504;
  payload: Readonly<{ code: string; message: string }>;
}> {
  if (error instanceof PilotApiError) {
    return {
      statusCode: error.statusCode,
      payload: { code: error.code, message: error.safeMessage },
    };
  }
  if (error instanceof LocalPilotTurnReplayConflictError) {
    return { statusCode: 409, payload: { code: 'conflict', message: 'Request conflicts' } };
  }
  if (error instanceof LocalPilotConversationReplayConflictError) {
    return { statusCode: 409, payload: { code: 'conflict', message: 'Request conflicts' } };
  }
  if (error instanceof LocalPilotConversationBindingError) {
    return {
      statusCode: 409,
      payload: {
        code: 'conversation_provider_unavailable',
        message: 'Conversation provider configuration is unavailable',
      },
    };
  }
  if (error instanceof LocalRealTextAlphaChildResourceTargetBindingError) {
    return {
      statusCode: 409,
      payload: {
        code: 'child_resource_target_unavailable',
        message: 'Selected toy or book is unavailable; reopen the current resource',
      },
    };
  }
  if (error instanceof LocalRealTextAlphaAsq3ReportBindingError) {
    return {
      statusCode: 409,
      payload: {
        code: 'asq3_report_binding_unavailable',
        message: 'Bound ASQ-3 report is unavailable; start a new conversation',
      },
    };
  }
  if (error instanceof LocalPilotAsq3ReportVersionConflictError) {
    return {
      statusCode: 409,
      payload: {
        code: 'asq3_report_version_conflict',
        message: 'ASQ-3 report changed; reload before saving',
      },
    };
  }
  if (error instanceof LocalPilotAsq3ReportCapacityError) {
    return {
      statusCode: 409,
      payload: {
        code: 'asq3_report_capacity_reached',
        message: 'ASQ-3 report capacity reached',
      },
    };
  }
  if (error instanceof LocalPilotAsq3ReportLineageError) {
    return {
      statusCode: 409,
      payload: {
        code: 'report_lineage_conflict',
        message: 'Report correction lineage changed; reload before continuing',
      },
    };
  }
  if (error instanceof LocalPilotAsq3ReportValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotAsq3ReportNotFoundError) {
    return { statusCode: 404, payload: { code: 'not_found', message: 'Resource not found' } };
  }
  if (error instanceof LocalPilotAsq3ReportAuthorityError) {
    return {
      statusCode: 401,
      payload: { code: 'unauthenticated', message: 'Authentication required' },
    };
  }
  if (error instanceof LocalPilotAsq3ReportPersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (
    error instanceof LocalPilotToyValidationError ||
    error instanceof LocalPilotBookValidationError
  ) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotToyNotFoundError || error instanceof LocalPilotBookNotFoundError) {
    return { statusCode: 404, payload: { code: 'not_found', message: 'Resource not found' } };
  }
  if (error instanceof LocalPilotToyVersionConflictError) {
    return {
      statusCode: 409,
      payload: {
        code: 'toy_version_conflict',
        message: 'Toy record changed; reload before saving',
      },
    };
  }
  if (error instanceof LocalPilotBookVersionConflictError) {
    return {
      statusCode: 409,
      payload: {
        code: 'book_version_conflict',
        message: 'Book record changed; reload before saving',
      },
    };
  }
  if (error instanceof LocalPilotToyCapacityError || error instanceof LocalPilotBookCapacityError) {
    return {
      statusCode: 409,
      payload: { code: 'resource_capacity_reached', message: 'Resource capacity reached' },
    };
  }
  if (
    error instanceof LocalPilotToyReferencedError ||
    error instanceof LocalPilotBookReferencedError
  ) {
    return {
      statusCode: 409,
      payload: {
        code: 'resource_referenced',
        message: 'Referenced records must be retired instead of deleted',
      },
    };
  }
  if (
    error instanceof LocalPilotToyProfileRequiredError ||
    error instanceof LocalPilotBookProfileRequiredError
  ) {
    return {
      statusCode: 409,
      payload: {
        code: 'child_profile_required',
        message: 'Confirm the child profile before recording timeline events',
      },
    };
  }
  if (
    error instanceof LocalPilotToyAuthorityError ||
    error instanceof LocalPilotBookAuthorityError
  ) {
    return { statusCode: 403, payload: { code: 'forbidden', message: 'Request forbidden' } };
  }
  if (
    error instanceof LocalPilotToyPersistenceError ||
    error instanceof LocalPilotBookPersistenceError
  ) {
    return {
      statusCode: 503,
      payload: {
        code: 'child_resource_unavailable',
        message: 'Child resource store is unavailable',
      },
    };
  }
  if (error instanceof LocalPilotHealthExamVersionConflictError) {
    return {
      statusCode: 409,
      payload: {
        code: 'health_exam_version_conflict',
        message: 'Health exam changed; reload before saving',
      },
    };
  }
  if (error instanceof LocalPilotHealthExamCapacityError) {
    return {
      statusCode: 409,
      payload: {
        code: 'health_exam_capacity_reached',
        message: 'Health exam capacity reached',
      },
    };
  }
  if (error instanceof LocalPilotHealthExamLineageError) {
    return {
      statusCode: 409,
      payload: {
        code: 'report_lineage_conflict',
        message: 'Report correction lineage changed; reload before continuing',
      },
    };
  }
  if (error instanceof LocalPilotHealthExamValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotHealthExamNotFoundError) {
    return { statusCode: 404, payload: { code: 'not_found', message: 'Resource not found' } };
  }
  if (error instanceof LocalPilotHealthExamAuthorityError) {
    return { statusCode: 403, payload: { code: 'forbidden', message: 'Request forbidden' } };
  }
  if (error instanceof LocalPilotHealthExamPersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (error instanceof LocalPilotChildGrowthJournalVersionConflictError) {
    return {
      statusCode: 409,
      payload: {
        code: 'child_growth_journal_version_conflict',
        message: 'Growth journal changed; reload before saving',
      },
    };
  }
  if (error instanceof LocalPilotChildGrowthJournalCapacityError) {
    return {
      statusCode: 409,
      payload: {
        code: 'child_growth_journal_capacity_reached',
        message: 'Growth journal capacity reached',
      },
    };
  }
  if (error instanceof LocalPilotChildGrowthJournalProfileRequiredError) {
    return {
      statusCode: 409,
      payload: {
        code: 'child_profile_required',
        message: 'Confirm the child profile before recording growth journals',
      },
    };
  }
  if (error instanceof LocalPilotChildGrowthJournalValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotChildGrowthJournalNotFoundError) {
    return { statusCode: 404, payload: { code: 'not_found', message: 'Resource not found' } };
  }
  if (error instanceof LocalPilotChildGrowthJournalAuthorityError) {
    return { statusCode: 403, payload: { code: 'forbidden', message: 'Request forbidden' } };
  }
  if (error instanceof LocalPilotChildGrowthJournalPersistenceError) {
    return {
      statusCode: 503,
      payload: {
        code: 'child_growth_journal_unavailable',
        message: 'Growth journal store is unavailable',
      },
    };
  }
  if (error instanceof LocalPilotChildProfileVersionConflictError) {
    return {
      statusCode: 409,
      payload: {
        code: 'child_profile_version_conflict',
        message: 'Child profile changed; reload before saving',
      },
    };
  }
  if (error instanceof LocalPilotChildProfileValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotChildProfileAuthorityError) {
    return {
      statusCode: 401,
      payload: { code: 'unauthenticated', message: 'Authentication required' },
    };
  }
  if (error instanceof LocalPilotChildProfilePersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (error instanceof LocalPilotDeletionConflictError) {
    return { statusCode: 409, payload: { code: 'conflict', message: 'Request conflicts' } };
  }
  if (error instanceof LocalPilotDeletionValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotDeletionAuthorityError) {
    return { statusCode: 403, payload: { code: 'forbidden', message: 'Request forbidden' } };
  }
  if (error instanceof LocalPilotDeletionPersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (error instanceof LocalPilotTurnValidationError) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  if (error instanceof LocalPilotTurnAuthorityError) {
    return {
      statusCode: 401,
      payload: { code: 'unauthenticated', message: 'Authentication required' },
    };
  }
  if (error instanceof LocalPilotTurnPersistenceError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (error instanceof LocalPilotOperationCancelledError) {
    return {
      statusCode: 503,
      payload: { code: 'pilot_unavailable', message: 'Pilot is unavailable' },
    };
  }
  if (isFastifyStatus(error, 429)) {
    return { statusCode: 429, payload: { code: 'rate_limited', message: 'Request rejected' } };
  }
  if (isFastifyBadRequest(error)) {
    return { statusCode: 400, payload: { code: 'invalid_request', message: 'Request rejected' } };
  }
  return { statusCode: 500, payload: { code: 'internal_error', message: 'Request failed' } };
}

function isFastifyBadRequest(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { statusCode?: unknown; validation?: unknown };
  return (
    candidate.statusCode === 400 ||
    candidate.statusCode === 413 ||
    candidate.statusCode === 415 ||
    candidate.validation !== undefined
  );
}

function isFastifyStatus(error: unknown, statusCode: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { statusCode?: unknown }).statusCode === statusCode
  );
}
