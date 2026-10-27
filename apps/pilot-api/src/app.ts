import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { TextDecoder } from 'node:util';
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';

import {
  LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
  LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT,
  LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS,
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
  LocalPilotRuntimeDatabaseBundle,
  LocalPilotReviewWorkItemAuthorityError,
  LocalPilotReviewWorkItemNotFoundError,
  LocalPilotReviewWorkItemPersistenceError,
  LocalPilotReviewWorkItemValidationError,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  LocalPilotConversationBindingError,
  LocalPilotConversationReplayConflictError,
  type DeleteLocalPilotConversationInput,
  type LocalPilotAsq3Report,
  type LocalPilotAsq3ReportData,
  type LocalPilotAsq3Domain,
  type LocalPilotAsq3ReportSource,
  type LocalPilotChildProfile as LocalPilotChildProfileSnapshot,
  type LocalPilotChildProfileCompleteData,
  type LocalPilotChildGrowthJournalData,
  type LocalPilotHouseholdDeletionResult,
  type LocalPilotChildProfileData,
  type LocalPilotChildProfileRetirementReason,
  type LocalPilotChildProfileState,
  type FindExactLocalPilotTurnInput,
  type GetLocalPilotConversationInput,
  type ListLocalPilotConversationTurnsInput,
  type ListLocalPilotConversationsInput,
  type LocalPilotConversation,
  type LocalPilotHealthExam,
  type LocalPilotHealthExamData,
  type LocalPilotHealthExamSource,
  type LocalPilotToyData,
  type LocalPilotToyAbilityLinkData,
  type LocalPilotToyChallengeData,
  type LocalPilotToyPlayEventData,
  type LocalPilotBookData,
  type LocalPilotBookGoalData,
  type LocalPilotBookReadingEventData,
  type LocalPilotTurn,
  type LocalPilotTurnChildResourceSource,
  type LocalPilotTurnFeedbackState,
  type SetLocalPilotTurnFeedbackInput,
  type StoredLocalPilotTurn,
  type StoreLocalPilotTurnInput,
} from '@parenting-assistant/db';
import type {
  LocalRealTextAlphaAsq3ReportBinding,
  LocalRealTextAlphaBoundGenerationProvider,
  LocalRealTextAlphaConversationDetail,
  LocalRealTextAlphaProviderFallbackFailureCode,
  LocalRealTextAlphaChildResourceTarget,
  StoreLocalRealTextAlphaFirstInput,
  StoreLocalRealTextAlphaContinuationInput,
  StoredLocalRealTextAlphaTurn,
} from '@parenting-assistant/local-alpha-core';
import {
  classifyLocalRealTextAlphaChildResourceSelection,
  effectiveLocalRealTextAlphaChildResourceTarget,
  isLocalRealTextAlphaTopicFreeContextualFollowUp,
  LocalRealTextAlphaAsq3ReportBindingError,
  LocalRealTextAlphaChildResourceTargetBindingError,
} from '@parenting-assistant/local-alpha-core';
import {
  MAX_QWEN_DOCUMENT_INLINE_BYTES,
  MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES,
  MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES,
  MAX_BOOK_CATALOG_CANDIDATES,
  MAX_RESOURCE_PHOTO_BYTES,
  MAX_RESOURCE_PHOTO_CANDIDATES,
  MAX_RESOURCE_PHOTO_TOTAL_BYTES,
  MAX_RESOURCE_PHOTOS,
  MAX_TOY_CATALOG_CANDIDATES,
  BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS,
  RESOURCE_PHOTO_EVIDENCE_KINDS,
  RESOURCE_PHOTO_MIME_TYPES,
  TOY_RESOURCE_PHOTO_IDENTITY_FIELDS,
  bookCatalogLookupRequestSchema,
  DOCLING_RAW_DOCUMENT_MODEL,
  ProviderOperationError,
  QWEN_DOCUMENT_OCR_PROVIDER_ID,
  toyCatalogLookupRequestSchema,
  type DocumentParsingProvider,
  type BookCatalogLookupRequest,
  type OcrMimeType,
  type OcrProvider,
  type RawDocumentProvider,
  type ResourcePhoto,
  type ResourcePhotoMimeType,
  type ResourcePhotoUnderstandingResult,
  type ToyCatalogLookupRequest,
} from '@parenting-assistant/providers';

import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from './real-text-alpha-bootstrap.js';
import {
  LOCAL_ASQ3_OCR_MAPPER_VERSION,
  LocalAsq3OcrOutputError,
  mapLocalAsq3OcrResult,
} from './local-asq3-ocr.js';
import { parseLocalAsq3Document } from './local-asq3-document-parser.js';
import {
  LocalRawDocumentAnalysisError,
  analyzeLocalRawDocumentAsq3,
  localRawDocumentResultEvidenceLines,
} from './local-raw-document-analysis.js';
import {
  LOCAL_HEALTH_EXAM_FIELD_PATHS,
  analyzeLocalHealthExamOcr,
  analyzeLocalHealthExamRawDocument,
  type LocalHealthExamCandidate,
  type LocalHealthExamUnderstandingResult,
} from './local-health-exam-understanding.js';
import {
  LOCAL_DOCUMENT_ASQ3_FIELD_PATHS,
  LOCAL_DOCUMENT_UNDERSTANDING_VERSION,
  analyzeLocalDocumentOcr,
  type LocalDocumentAsq3FieldPath,
  type LocalDocumentUnderstandingResult,
} from './local-document-understanding.js';
import {
  LOCAL_DOCUMENT_INTAKE_DOCUMENT_TYPE_SPECS,
  LOCAL_DOCUMENT_INTAKE_FIELD_SPECS,
  LOCAL_DOCUMENT_INTAKE_STAGES,
  LOCAL_DOCUMENT_INTAKE_VERSION,
  analyzeLocalDocumentIntake,
  analyzeLocalParsedDocumentIntake,
  analyzeLocalRawDocumentIntake,
  type LocalDocumentIntakeResult,
} from './local-document-intake.js';
import {
  LocalAlphaProviderAdmin,
  LOCAL_ALPHA_CATALOG_LOOKUP_TIMEOUT_MS,
  LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS,
  LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_OPERATION_TIMEOUT_MS,
  LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_TIMEOUT_MS,
  LocalAlphaKnowledgeSourceExternalIncompleteError,
  LocalAlphaKnowledgeSourceRemoteAmbiguousError,
  LocalAlphaKnowledgeTargetInUseError,
  type ConfigureLocalAlphaGoogleBooksInput,
  type ConfigureLocalAlphaKnowledgeEngineInput,
  type ConfigureLocalAlphaProviderInput,
  type LocalAlphaProviderPublicState,
  type LocalAlphaBookCatalogLookupProvider,
  type RetargetLocalAlphaKnowledgeEngineInput,
} from './local-provider-admin.js';
import {
  LOCAL_ALPHA_DOCUMENT_PARSERS,
  LOCAL_ALPHA_GENERATION_PROVIDERS,
  type LocalAlphaDocumentParser,
  type LocalAlphaGenerationProvider,
} from './local-provider-vault.js';
import {
  HmacLocalPilotRequestIdDeriver,
  type LocalPilotRequestIdDeriver,
} from './request-id-deriver.js';
import {
  DbBackedLocalPilotProofConsumer,
  type LocalPilotLoginProofConsumptionInput,
} from './login-proof.js';
import { LocalPilotOperationCancelledError, beginLocalPilotOperation } from './operation-signal.js';
import { LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY } from './local-reply-policy.js';
import { probeLocalRuntimeDependencies } from './local-runtime-dependency-status.js';
import {
  buildLocalAlphaQualityRun,
  buildLocalAlphaQualitySnapshot,
  localAlphaQualityRunResponseSchema,
  localAlphaQualitySnapshotResponseSchema,
} from './local-quality-diagnostics.js';
import {
  LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES,
  LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES,
  LocalAlphaKnowledgeSourceCatalogError,
  type CreateLocalAlphaKnowledgeSourceDraftInput,
  type LocalAlphaKnowledgeMimeType,
  type LocalAlphaKnowledgeSourceType,
} from './local-knowledge-source-catalog.js';
import { analyzeLocalKnowledgeSourceMetadata } from './local-knowledge-source-metadata.js';
import { sanitizeLocalResourcePhoto } from './local-resource-photo-sanitizer.js';
import {
  LOCAL_ALPHA_REVIEW_INBOX_ACTIONS,
  LOCAL_ALPHA_REVIEW_INBOX_REQUIRED_ROLES,
  LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS,
  localAlphaReviewInboxCandidates,
  type LocalAlphaReviewInboxAction,
  type LocalAlphaReviewInboxRequiredRole,
  type LocalAlphaReviewInboxSubjectKind,
} from './local-review-inbox.js';
import {
  isExactLocalRealTextAlphaWebFetch,
  localRealTextAlphaWebResource,
  type LocalRealTextAlphaWebResource,
} from './browser-shell-boundary.js';
import {
  HmacLocalPilotSessionCodec,
  type LocalPilotAuthenticatedSession,
  type LocalPilotIssuedSession,
  type LocalPilotPrincipal,
  type LocalPilotSessionCodec,
} from './session-codec.js';
import {
  claimExactLocalPilotHttpsHost,
  claimExactLocalPilotSyntheticHttpsHost,
  isExactLocalPilotTlsSocket,
  type LocalPilotHttpsHost,
  type LocalPilotSyntheticHttpsHost,
} from './synthetic-https-host.js';
import {
  isExactLocalPilotSyntheticPrincipal,
  isExactLocalPilotSyntheticTurnBody,
  LOCAL_PILOT_SYNTHETIC_READINESS_PATH,
  LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE,
  LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT,
} from './synthetic-admission.js';

const SESSION_COOKIE_NAME = '__Host-pa_pilot_session';
const HOUSEHOLD_DELETION_CONFIRMATION = 'DELETE_HOUSEHOLD' as const;
const LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES = 8 * 1_024 * 1_024;
const LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT = 12 * 1_024 * 1_024;
const LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH = Math.ceil(LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES / 3) * 4;
const LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH =
  Math.ceil(MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES / 3) * 4;
const LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS = 90_000;
const LOCAL_ALPHA_CATALOG_LOOKUP_OPERATION_TIMEOUT_MS =
  LOCAL_ALPHA_CATALOG_LOOKUP_TIMEOUT_MS + 5_000;
const LOCAL_PILOT_RESOURCE_PHOTO_UPLOAD_BODY_LIMIT =
  Math.ceil(MAX_RESOURCE_PHOTO_TOTAL_BYTES / 3) * 4 + 16 * 1_024;
const LOCAL_PILOT_KNOWLEDGE_METADATA_LAST_PAGE = 4;
// Docling may consume the full 90 s parser budget before the optional 25 s
// semantic pass. Keep this below the browser's 155 s bound and do not widen
// the default deadline used by unrelated API operations.
const LOCAL_PILOT_KNOWLEDGE_METADATA_OPERATION_TIMEOUT_MS = 125_000;
const LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS =
  LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS + 5_000;
const LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const satisfies readonly OcrMimeType[]);
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const REAL_TEXT_ALPHA_REPLY_SOURCES = new Set([
  'legacy',
  'legacy_unknown',
  'local_safety',
  'local_policy',
  'provider',
  'provider_fallback',
] as const);

type LocalRealTextAlphaReplySource =
  'legacy' | 'legacy_unknown' | 'local_safety' | 'local_policy' | 'provider' | 'provider_fallback';

type ConversationChildResourceTarget = LocalRealTextAlphaChildResourceTarget;
type ConversationChildResourceTargetDisposition = 'none' | 'applied' | 'ignored';

const PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL = Object.freeze({
  authentication_failed: 'provider_authentication_failed',
  rate_limited: 'provider_rate_limited',
  timeout: 'provider_timeout',
  configuration_invalid: 'provider_configuration_invalid',
  upstream_rejected: 'provider_request_rejected',
  invalid_output: 'provider_response_invalid',
  presentation_limit_exceeded: 'provider_response_invalid',
  upstream_unavailable: 'provider_upstream_error',
  intent_mismatch: 'intent_mismatch',
  post_safety_rejected: 'post_safety_rejected',
} as const satisfies Readonly<Record<LocalRealTextAlphaProviderFallbackFailureCode, string>>);

type PublicProviderFailureCode =
  (typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL)[keyof typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL];
const PROVIDER_FAILURE_PUBLIC_CODES = Object.freeze([
  ...new Set(Object.values(PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL)),
] as PublicProviderFailureCode[]);

export interface LocalPilotTurnRepositoryPort {
  store(input: StoreLocalPilotTurnInput, signal?: AbortSignal): Promise<StoredLocalPilotTurn>;
  findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined>;
}

interface LocalPilotConversationWorkspacePort extends LocalPilotTurnRepositoryPort {
  storeFirst(
    input: StoreLocalRealTextAlphaFirstInput,
    boundProvider: LocalRealTextAlphaBoundGenerationProvider,
    signal?: AbortSignal,
  ): Promise<StoredLocalRealTextAlphaTurn>;
  storeContinuation(
    input: StoreLocalRealTextAlphaContinuationInput,
    boundProvider: LocalRealTextAlphaBoundGenerationProvider,
    signal?: AbortSignal,
  ): Promise<StoredLocalRealTextAlphaTurn>;
  listConversations(
    input: ListLocalPilotConversationsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotConversation[]>;
  getConversation(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotConversation | undefined>;
  getConversationFirstTurn(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined>;
  getConversationDetail(
    input: ListLocalPilotConversationTurnsInput,
    signal?: AbortSignal,
  ): Promise<LocalRealTextAlphaConversationDetail | undefined>;
  setTurnFeedback(
    input: SetLocalPilotTurnFeedbackInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurnFeedbackState | undefined>;
  deleteConversation(
    input: DeleteLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<boolean>;
}

export type BuildLocalPilotAppOptions = Readonly<{
  audience: string;
  proofConsumer: DbBackedLocalPilotProofConsumer;
  sessionCodec: HmacLocalPilotSessionCodec;
  requestIdDeriver: LocalPilotRequestIdDeriver;
  runtimeDatabase: LocalPilotRuntimeDatabaseBundle;
}>;

type ValidLocalPilotAppComposition = BuildLocalPilotAppOptions &
  Readonly<{ turns: LocalPilotTurnRepositoryPort }>;

type LocalPilotAppMode =
  'unlistened' | 'synthetic_https' | 'real_text_alpha_unlistened' | 'real_text_alpha_https';

export async function buildLocalPilotApp(
  options: BuildLocalPilotAppOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    logController: new LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { removeAdditional: false } },
    requestTimeout: 15_000,
    bodyLimit: 17 * 1_024,
    trustProxy: false,
    exposeHeadRoutes: false,
  });
  return await registerLocalPilotApp(app, options, 'unlistened');
}

/**
 * Internal application kernel used only by the reviewed real-text Alpha root.
 * The Alpha wrapper must brand-check that `turns` wraps this same runtime
 * database before calling this function. Keeping that check in the separate
 * Alpha module prevents the synthetic runtime from importing provider code.
 */
export async function buildLocalPilotRealTextAlphaKernel(
  options: BuildLocalPilotAppOptions,
  turns: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    logController: new LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { removeAdditional: false } },
    requestTimeout: 15_000,
    bodyLimit: 17 * 1_024,
    trustProxy: false,
    exposeHeadRoutes: false,
  });
  return await registerLocalPilotApp(
    app,
    options,
    'real_text_alpha_unlistened',
    turns,
    providerAdmin,
    false,
    ocrProvider,
    localOcrFallbackProvider,
    rawDocumentProvider,
    healthAnswersEnabled,
  );
}

/** Registers the Alpha routes onto a TLS host that has not been claimed. */
export async function buildLocalPilotRealTextAlphaHttpsKernel(
  host: LocalPilotHttpsHost,
  options: BuildLocalPilotAppOptions,
  turns: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const app = claimExactLocalPilotHttpsHost(host);
  if (app === undefined) throw new TypeError('Local pilot real-text Alpha HTTPS host is invalid');
  return await registerLocalPilotApp(
    app,
    options,
    'real_text_alpha_https',
    turns,
    providerAdmin,
    quickLoginEnabled,
    ocrProvider,
    localOcrFallbackProvider,
    rawDocumentProvider,
    healthAnswersEnabled,
  );
}

/** Composes routes only onto the one-shot exact TLS host created from the active bundle. */
export async function buildLocalPilotSyntheticHttpsApp(
  host: LocalPilotSyntheticHttpsHost,
  options: BuildLocalPilotAppOptions,
): Promise<FastifyInstance> {
  const app = claimExactLocalPilotSyntheticHttpsHost(host);
  if (app === undefined) {
    throw new TypeError('Local pilot synthetic HTTPS host is invalid');
  }
  return await registerLocalPilotApp(app, options, 'synthetic_https');
}

async function registerLocalPilotApp(
  app: FastifyInstance,
  options: BuildLocalPilotAppOptions,
  mode: LocalPilotAppMode,
  turnHandler?: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const composition = validComposition(options, turnHandler);
  const syntheticHttps = mode === 'synthetic_https';
  const realTextAlpha = mode === 'real_text_alpha_unlistened' || mode === 'real_text_alpha_https';
  if (
    typeof quickLoginEnabled !== 'boolean' ||
    typeof healthAnswersEnabled !== 'boolean' ||
    (quickLoginEnabled && mode !== 'real_text_alpha_https')
  ) {
    throw new TypeError('Local quick login composition is invalid');
  }
  if (
    providerAdmin !== undefined &&
    (!realTextAlpha || !LocalAlphaProviderAdmin.isRuntimeInstance(providerAdmin))
  ) {
    throw new TypeError('Local provider administration composition is invalid');
  }
  if (ocrProvider !== undefined && (!realTextAlpha || !isOcrProvider(ocrProvider))) {
    throw new TypeError('Local OCR composition is invalid');
  }
  if (
    localOcrFallbackProvider !== undefined &&
    (!realTextAlpha ||
      !isOcrProvider(localOcrFallbackProvider) ||
      localOcrFallbackProvider.capabilities.execution !== 'local' ||
      localOcrFallbackProvider.capabilities.sourceLeavesDevice)
  ) {
    throw new TypeError('Local OCR fallback composition is invalid');
  }
  if (
    rawDocumentProvider !== undefined &&
    (!realTextAlpha || !isLocalRawDocumentProvider(rawDocumentProvider))
  ) {
    throw new TypeError('Local raw document composition is invalid');
  }
  const listenedHttps = syntheticHttps || mode === 'real_text_alpha_https';
  const expectedHost = composition.audience.slice('https://'.length);
  const expectedPort = Number(
    composition.audience.slice(composition.audience.lastIndexOf(':') + 1),
  );

  let compositionDisposed = false;
  const disposeComposition = async () => {
    if (compositionDisposed) return;
    compositionDisposed = true;
    let failed = false;
    try {
      await providerAdmin?.close();
    } catch {
      failed = true;
    }
    try {
      composition.proofConsumer.dispose();
    } catch {
      failed = true;
    }
    try {
      composition.requestIdDeriver.dispose();
    } catch {
      failed = true;
    }
    try {
      composition.sessionCodec.dispose?.();
    } catch {
      failed = true;
    }
    try {
      await composition.runtimeDatabase?.dispose();
    } catch {
      failed = true;
    }
    if (failed) throw new Error('Local pilot composition disposal failed');
  };
  app.addHook('onClose', async () => {
    try {
      await disposeComposition();
    } catch {
      throw new Error('Local pilot composition disposal failed');
    }
  });
  try {
    await app.register(helmet, { global: true });
    await app.register(rateLimit, {
      global: true,
      max: 60,
      timeWindow: '1 minute',
      errorResponseBuilder: () => ({ code: 'rate_limited', message: 'Request rejected' }),
    });
  } catch (error) {
    try {
      await app.close();
    } catch {
      try {
        await disposeComposition();
      } catch {
        // The original fixed plugin-registration failure remains authoritative.
      }
    }
    throw error;
  }
  app.addHook('onRequest', async (request) => {
    if (listenedHttps && !isExactLocalPilotTlsSocket(request.raw.socket, expectedPort)) {
      throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    }
    requireExactTransportBoundary(
      request,
      expectedHost,
      composition.audience,
      mode === 'real_text_alpha_https',
    );
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('cache-control', 'no-store');
    reply.header('pragma', 'no-cache');
    return payload;
  });

  app.setErrorHandler(async (error, _request, reply) => {
    const mapped = mapError(error);
    return reply.status(mapped.statusCode).send(mapped.payload);
  });

  if (syntheticHttps) {
    app.get(
      LOCAL_PILOT_SYNTHETIC_READINESS_PATH,
      {
        schema: {
          response: {
            200: strictObjectSchema(['profile', 'status', 'acceptsFamilyData'], {
              profile: { type: 'string' },
              status: { type: 'string' },
              acceptsFamilyData: { type: 'boolean' },
            }),
            ...errorResponseSchemas,
          },
        },
      },
      async () => LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE,
    );
  }

  app.post(
    '/pilot/v1/auth/sessions',
    {
      schema: {
        body: strictObjectSchema(['proof'], {
          proof: { type: 'string', minLength: 32, maxLength: 2_048 },
        }),
        response: {
          201: sessionResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const proof = requiredBodyString(request, 'proof', 32, 2_048);
        let principal: LocalPilotPrincipal | undefined;
        try {
          const consumptionInput: LocalPilotLoginProofConsumptionInput = Object.freeze({
            proof,
            purpose: 'local_pilot_login' as const,
            audience: composition.audience,
          });
          principal = await composition.proofConsumer.consume(consumptionInput, operation.signal);
        } catch {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }
        if (principal === undefined) {
          throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
        }
        if (syntheticHttps && !isExactLocalPilotSyntheticPrincipal(principal)) {
          // The exact DB consumer has already irreversibly burned this proof.
          // Never mint a session for a principal outside the fixed spouse pair.
          throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
        }
        const issued = issueLocalPilotSession(composition, principal, operation.signal);
        setSessionCookie(reply, issued);
        return reply.status(201).send({ csrfToken: issued.csrfToken, expiresAt: issued.expiresAt });
      } finally {
        operation.dispose();
      }
    },
  );

  if (realTextAlpha) {
    app.get(
      '/pilot/v1/auth/login-options',
      {
        schema: {
          response: {
            200: loginOptionsResponseSchema,
            ...errorResponseSchemas,
          },
        },
      },
      async () => ({
        quickLogin: quickLoginEnabled,
        proofLogin: true as const,
        healthAnswers: healthAnswersEnabled,
      }),
    );

    if (quickLoginEnabled) {
      app.post(
        '/pilot/v1/auth/local-identity-sessions',
        {
          schema: {
            body: strictObjectSchema(['identity'], {
              identity: { type: 'string', enum: ['husband', 'wife'] },
            }),
            response: {
              201: sessionResponseSchema,
              ...errorResponseSchemas,
            },
          },
        },
        async (request, reply) => {
          const operation = beginLocalPilotOperation(request.raw, reply.raw);
          try {
            const identity = requiredLocalIdentity(request);
            const principal = localIdentityPrincipal(identity);
            await requireActiveAlphaPrincipal(composition, principal, operation.signal);
            const issued = issueLocalPilotSession(composition, principal, operation.signal);
            setSessionCookie(reply, issued);
            return reply
              .status(201)
              .send({ csrfToken: issued.csrfToken, expiresAt: issued.expiresAt });
          } finally {
            operation.dispose();
          }
        },
      );
    }

    app.get(
      '/pilot/v1/auth/session',
      {
        schema: {
          response: {
            200: sessionResponseSchema,
            ...errorResponseSchemas,
          },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          let issued: LocalPilotIssuedSession;
          try {
            operation.signal.throwIfAborted();
            issued = validIssuedSession(
              composition.sessionCodec.rotate(session),
              session.principal,
              composition.sessionCodec,
            );
            operation.signal.throwIfAborted();
          } catch {
            throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
          }
          setSessionCookie(reply, issued);
          return { csrfToken: issued.csrfToken, expiresAt: issued.expiresAt };
        } finally {
          operation.dispose();
        }
      },
    );

    app.delete(
      '/pilot/v1/auth/session',
      {
        schema: {
          response: {
            200: sessionCookieClearedResponseSchema,
            ...errorResponseSchemas,
          },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          operation.signal.throwIfAborted();
          clearSessionCookie(reply);
          return { status: 'cookie_cleared' as const };
        } finally {
          operation.dispose();
        }
      },
    );

    if (providerAdmin !== undefined) {
      registerLocalAlphaProviderAdminRoutes(app, composition, providerAdmin, rawDocumentProvider);
      registerLocalAlphaConversationWorkspaceRoutes(app, composition, providerAdmin);
    }
    registerLocalAlphaReviewInboxRoutes(app, composition, providerAdmin);
    registerLocalAlphaChildProfileRoutes(app, composition);
    registerLocalAlphaChildGrowthJournalRoutes(app, composition);
    registerLocalAlphaAsq3ReportRoutes(
      app,
      composition,
      ocrProvider,
      providerAdmin,
      localOcrFallbackProvider,
      rawDocumentProvider,
    );
    registerLocalAlphaHealthExamRoutes(app, composition);
    registerLocalAlphaToyAndBookRoutes(app, composition);
  }

  app.post(
    '/pilot/v1/private-turns',
    {
      ...(syntheticHttps
        ? {
            preValidation: async (request: FastifyRequest) => {
              if (
                !hasExactSingleRawHeader(request, 'content-type', 'application/json') ||
                !isExactLocalPilotSyntheticTurnBody(request.body)
              ) {
                throw new PilotApiError(400, 'invalid_request', 'Request rejected');
              }
            },
          }
        : {}),
      schema: {
        body: strictObjectSchema(['text'], {
          text: { type: 'string', minLength: 1, maxLength: 16_000 },
        }),
        response: {
          200: realTextAlpha ? realTextAlphaStoredTurnResponseSchema : storedTurnResponseSchema,
          201: realTextAlpha ? realTextAlphaStoredTurnResponseSchema : storedTurnResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireSyntheticPrincipal(session.principal, syntheticHttps);
        requireCsrf(request, composition.sessionCodec, session);
        if (providerAdmin !== undefined && !(await providerAdmin.readyForGeneration())) {
          throw new PilotApiError(
            503,
            'generation_provider_not_selected',
            'Generation provider is not selected',
          );
        }
        const idempotencyKey = requiredCanonicalIdempotencyKey(request);
        const text = requiredConversationText(request);

        let requestId: string;
        try {
          operation.signal.throwIfAborted();
          requestId = await composition.requestIdDeriver.derive(session.principal, idempotencyKey);
          operation.signal.throwIfAborted();
        } catch {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }
        if (!UUID_V7_PATTERN.test(requestId) || requestId === idempotencyKey) {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }

        const stored = await composition.turns.store(
          {
            principal: session.principal,
            requestId,
            request: text,
          },
          operation.signal,
        );
        const replySource = assertStoredTurn(
          stored,
          session.principal,
          requestId,
          syntheticHttps,
          realTextAlpha,
        );
        const providerFailureCode = realTextAlpha
          ? providerFailureCodeForStoredTurn(stored, replySource)
          : undefined;
        const response = {
          requestId: stored.requestId,
          createdAt: stored.createdAt,
          replayed: stored.replayed,
          ...(realTextAlpha
            ? {
                reply: stored.reply,
                replySource: replySource === 'legacy' ? 'legacy_unknown' : replySource,
              }
            : {}),
          ...(providerFailureCode === undefined ? {} : { providerFailureCode }),
        };
        return reply.status(stored.replayed ? 200 : 201).send(response);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/household/deletion-requests',
    {
      preValidation: async (request: FastifyRequest) => {
        if (
          !hasExactSingleRawHeader(request, 'content-type', 'application/json') ||
          !isExactHouseholdDeletionBody(request.body)
        ) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
      },
      schema: {
        body: strictObjectSchema(['confirmation'], {
          confirmation: { type: 'string', const: HOUSEHOLD_DELETION_CONFIRMATION },
        }),
        response: {
          200: deletionReceiptResponseSchema,
          201: deletionReceiptResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireSyntheticPrincipal(session.principal, syntheticHttps);
        requireCsrf(request, composition.sessionCodec, session);
        const idempotencyKey = requiredCanonicalIdempotencyKey(request);
        const confirmation = requiredBodyString(request, 'confirmation', 16, 16);
        if (confirmation !== HOUSEHOLD_DELETION_CONFIRMATION) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }

        let requestId: string;
        try {
          operation.signal.throwIfAborted();
          requestId = await composition.requestIdDeriver.derive(session.principal, idempotencyKey);
          operation.signal.throwIfAborted();
        } catch {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }
        if (!UUID_V7_PATTERN.test(requestId) || requestId === idempotencyKey) {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }

        const receipt = await composition.runtimeDatabase.requestHouseholdDeletion(
          { principal: session.principal, requestId },
          operation.signal,
        );
        assertDeletionReceipt(receipt, session.principal, requestId);
        clearSessionCookie(reply);
        return reply.status(receipt.replayed ? 200 : 201).send({
          requestId: receipt.requestId,
          status: receipt.status,
          stopUseEpoch: receipt.stopUseEpoch,
          stoppedAt: receipt.stoppedAt,
          replayed: receipt.replayed,
        });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/private-turns/:requestId',
    {
      schema: {
        params: strictObjectSchema(['requestId'], {
          // Shape errors intentionally reach the handler so malformed and
          // absent exact coordinates share one non-enumerating 404 response.
          requestId: { type: 'string' },
        }),
        response: {
          200: pulledTurnResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireSyntheticPrincipal(session.principal, syntheticHttps);
        const requestId = requestParameter(request, 'requestId');
        if (!UUID_V7_PATTERN.test(requestId)) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        let turn: LocalPilotTurn | undefined;
        try {
          turn = await composition.turns.findExact(
            { principal: session.principal, requestId },
            operation.signal,
          );
        } catch (error) {
          if (
            error instanceof LocalPilotTurnValidationError ||
            error instanceof LocalPilotTurnAuthorityError
          ) {
            throw new PilotApiError(404, 'not_found', 'Resource not found');
          }
          throw error;
        }
        if (turn === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        assertPulledTurn(turn, session.principal, requestId, syntheticHttps);
        return {
          requestId: turn.requestId,
          request: turn.request,
          reply: turn.reply,
          createdAt: turn.createdAt,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.status(404).send({ code: 'not_found', message: 'Resource not found' });
  });
  return app;
}

function registerLocalAlphaReviewInboxRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin?: LocalAlphaProviderAdmin,
): void {
  app.get(
    '/pilot/v1/review-inbox',
    {
      schema: {
        querystring: reviewInboxQuerySchema,
        response: { 200: reviewInboxResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const query = requiredReviewInboxQuery(request);
        let leaseId: number;
        try {
          ({ leaseId } = await composition.runtimeDatabase.reviewWorkItems.claimSnapshot(
            { principal: session.principal },
            operation.signal,
          ));
        } catch (error) {
          throw mapReviewInboxError(error);
        }
        const sourceReads = await Promise.allSettled([
          composition.runtimeDatabase.childProfiles.getState(
            { principal: session.principal },
            operation.signal,
          ),
          composition.runtimeDatabase.asq3Reports.list(
            { principal: session.principal },
            operation.signal,
          ),
          composition.runtimeDatabase.healthExams.list(
            { principal: session.principal },
            operation.signal,
          ),
          Promise.resolve().then(() => {
            operation.signal.throwIfAborted();
            if (providerAdmin === undefined) throw new Error('Knowledge catalog unavailable');
            return providerAdmin.publicKnowledgeSources();
          }),
        ] as const);
        operation.signal.throwIfAborted();

        const incompleteSources: LocalAlphaReviewInboxSubjectKind[] = [];
        const completeSubjectKinds: LocalAlphaReviewInboxSubjectKind[] = [];
        const [profile, asq3, health, knowledge] = sourceReads;
        if (profile.status === 'fulfilled') {
          completeSubjectKinds.push('child_profile');
        } else {
          incompleteSources.push('child_profile');
        }
        if (asq3.status === 'fulfilled') {
          completeSubjectKinds.push('asq3_report');
        } else {
          incompleteSources.push('asq3_report');
        }
        if (health.status === 'fulfilled') {
          completeSubjectKinds.push('health_exam');
        } else {
          incompleteSources.push('health_exam');
        }
        if (knowledge.status === 'fulfilled') {
          completeSubjectKinds.push('knowledge_source');
        } else {
          incompleteSources.push('knowledge_source');
        }

        const candidates = localAlphaReviewInboxCandidates({
          householdId: session.principal.householdId,
          ...(profile.status === 'fulfilled' ? { childProfile: profile.value } : {}),
          ...(asq3.status === 'fulfilled' ? { asq3Reports: asq3.value } : {}),
          ...(health.status === 'fulfilled' ? { healthExams: health.value } : {}),
          ...(knowledge.status === 'fulfilled' ? { knowledgeSources: knowledge.value } : {}),
        });
        try {
          let reconciliationApplied = true;
          if (completeSubjectKinds.length > 0) {
            const reconciliation = await composition.runtimeDatabase.reviewWorkItems.reconcile(
              {
                principal: session.principal,
                leaseId,
                candidates: candidates.map(
                  ({ subjectKind, subjectId, subjectVersion, action, requiredRole }) => ({
                    subjectKind,
                    subjectId,
                    subjectVersion,
                    action,
                    requiredRole,
                  }),
                ),
                completeSubjectKinds,
              },
              operation.signal,
            );
            reconciliationApplied = reconciliation.applied;
          }
          const page = await composition.runtimeDatabase.reviewWorkItems.list(
            {
              principal: session.principal,
              status: 'open',
              limit: query.limit,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            },
            operation.signal,
          );
          operation.signal.throwIfAborted();
          const reportedIncompleteSources = reconciliationApplied
            ? incompleteSources
            : [...LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS];
          return {
            items: page.items.map((item) => {
              if (
                item.status !== 'open' ||
                !hasExactReviewInboxRouting(item.subjectKind, item.action, item.requiredRole)
              ) {
                throw new LocalPilotReviewWorkItemPersistenceError();
              }
              return {
                itemId: item.itemId,
                subjectKind: item.subjectKind,
                subjectId: item.subjectId,
                subjectVersion: item.subjectVersion,
                action: item.action,
                requiredRole: item.requiredRole,
                status: item.status,
                read: item.isRead,
                canAct: canActOnReviewInboxItem(item.requiredRole, session.principal),
                createdAt: item.createdAt,
                updatedAt: item.updatedAt,
              };
            }),
            incompleteSources: reportedIncompleteSources,
            ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
          };
        } catch (error) {
          throw mapReviewInboxError(error);
        }
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/review-inbox/:itemId/read',
    {
      schema: {
        params: reviewInboxItemParamsSchema,
        body: emptyBodySchema,
        response: { 200: providerTestResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        requiredExactBody(request, []);
        try {
          await composition.runtimeDatabase.reviewWorkItems.markRead(
            {
              principal: session.principal,
              itemId: requiredResourceId(request, 'itemId'),
            },
            operation.signal,
          );
        } catch (error) {
          throw mapReviewInboxError(error);
        }
        return { status: 'ok' as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function canActOnReviewInboxItem(
  requiredRole: LocalAlphaReviewInboxRequiredRole,
  principal: LocalPilotPrincipal,
): boolean {
  return requiredRole === 'family_steward'
    ? isChildProfileConfirmer(principal)
    : isProviderAdministrator(principal);
}

function hasExactReviewInboxRouting(
  subjectKind: LocalAlphaReviewInboxSubjectKind,
  action: LocalAlphaReviewInboxAction,
  requiredRole: LocalAlphaReviewInboxRequiredRole,
): boolean {
  switch (subjectKind) {
    case 'child_profile':
      return action === 'confirm_child_profile' && requiredRole === 'family_steward';
    case 'asq3_report':
      return action === 'review_asq3_report' && requiredRole === 'family_steward';
    case 'health_exam':
      return action === 'review_health_exam' && requiredRole === 'family_steward';
    case 'knowledge_source':
      return (
        requiredRole === 'system_admin' &&
        (action === 'publish_knowledge_source' ||
          action === 'resume_knowledge_publication' ||
          action === 'retry_knowledge_cleanup' ||
          action === 'repair_knowledge_index')
      );
  }
}

function mapReviewInboxError(error: unknown): PilotApiError {
  if (error instanceof LocalPilotReviewWorkItemNotFoundError) {
    return new PilotApiError(404, 'not_found', 'Resource not found');
  }
  if (error instanceof LocalPilotReviewWorkItemValidationError) {
    return new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if (error instanceof LocalPilotReviewWorkItemAuthorityError) {
    return new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  if (error instanceof LocalPilotReviewWorkItemPersistenceError) {
    return new PilotApiError(503, 'review_inbox_unavailable', 'Review inbox unavailable');
  }
  return new PilotApiError(503, 'review_inbox_unavailable', 'Review inbox unavailable');
}

function registerLocalAlphaChildProfileRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  app.get(
    '/pilot/v1/child-profile',
    {
      schema: {
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const state = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/child-profile/draft',
    {
      schema: {
        body: childProfileDraftBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredChildProfileDraft(request);
        const current = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        if (current.version !== input.expectedVersion) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        if (current.draft !== undefined || current.confirmed !== undefined) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
        const state = await composition.runtimeDatabase.childProfiles.saveDraft(
          { principal: session.principal, ...input },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/child-profile/identity-draft',
    {
      schema: {
        body: childProfileIdentityDraftBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredChildProfileIdentityDraft(request);
        const current = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        if (current.version !== input.expectedVersion) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        const state = await composition.runtimeDatabase.childProfiles.saveDraft(
          {
            principal: session.principal,
            expectedVersion: input.expectedVersion,
            profile: input.identity,
          },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/child-profile/observation-draft',
    {
      schema: {
        body: childProfileObservationDraftBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredChildProfileObservationDraft(request);
        const current = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        const source = current.draft?.profile ?? current.confirmed?.profile;
        if (
          current.version !== input.expectedVersion ||
          source === undefined ||
          !Object.hasOwn(source, 'observedAt')
        ) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        const state = await composition.runtimeDatabase.childProfiles.saveDraft(
          {
            principal: session.principal,
            expectedVersion: input.expectedVersion,
            profile: Object.freeze({ ...source, ...input.observation }),
          },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/child-profile/draft',
    {
      schema: {
        body: childProfileVersionBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const state = await composition.runtimeDatabase.childProfiles.discardDraft(
          {
            principal: session.principal,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/child-profile/confirm',
    {
      schema: {
        body: childProfileVersionBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        const state = await composition.runtimeDatabase.childProfiles.confirmDraft(
          {
            principal: session.principal,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/child-profile/deactivate',
    {
      schema: {
        body: childProfileVersionBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        const state = await composition.runtimeDatabase.childProfiles.deactivateConfirmed(
          {
            principal: session.principal,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return publicChildProfileState(state, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaChildGrowthJournalRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const journals = composition.runtimeDatabase.childGrowthJournals;

  app.get(
    '/pilot/v1/child-growth-journals',
    {
      schema: {
        querystring: childGrowthJournalListQuerySchema,
        response: { 200: childGrowthJournalPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const page = await journals.list(
          {
            principal: session.principal,
            ...requiredChildGrowthJournalListQuery(request),
          },
          operation.signal,
        );
        return { items: page.items, nextCursor: page.nextCursor ?? null };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/child-growth-journals',
    {
      schema: {
        body: createChildGrowthJournalBodySchema,
        response: { 201: childGrowthJournalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredCreateChildGrowthJournal(request);
        const journalId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const journal = await journals.create(
          { principal: session.principal, journalId, ...input },
          operation.signal,
        );
        return reply.status(201).send({ journal });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/child-growth-journals/:journalId',
    {
      schema: {
        params: childGrowthJournalIdParamsSchema,
        response: { 200: childGrowthJournalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const journal = await journals.get(
          {
            principal: session.principal,
            journalId: requiredResourceId(request, 'journalId'),
          },
          operation.signal,
        );
        if (journal === undefined) throw new LocalPilotChildGrowthJournalNotFoundError();
        return { journal };
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/child-growth-journals/:journalId',
    {
      schema: {
        params: childGrowthJournalIdParamsSchema,
        body: updateChildGrowthJournalBodySchema,
        response: { 200: childGrowthJournalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const journal = await journals.update(
          {
            principal: session.principal,
            journalId: requiredResourceId(request, 'journalId'),
            ...requiredUpdateChildGrowthJournal(request),
          },
          operation.signal,
        );
        return { journal };
      } finally {
        operation.dispose();
      }
    },
  );

  for (const [path, action] of [
    ['/pilot/v1/child-growth-journals/:journalId/archive', 'archive'],
    ['/pilot/v1/child-growth-journals/:journalId/restore', 'restore'],
  ] as const) {
    app.post(
      path,
      {
        schema: {
          params: childGrowthJournalIdParamsSchema,
          body: expectedVersionBodySchema,
          response: { 200: childGrowthJournalMutationResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireActiveAlphaMember(composition, session, operation.signal);
          const journal = await journals[action](
            {
              principal: session.principal,
              journalId: requiredResourceId(request, 'journalId'),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            },
            operation.signal,
          );
          return { journal };
        } finally {
          operation.dispose();
        }
      },
    );
  }

  app.delete(
    '/pilot/v1/child-growth-journals/:journalId',
    {
      schema: {
        params: childGrowthJournalIdParamsSchema,
        body: deleteChildGrowthJournalBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await journals.deleteJournal(
          {
            principal: session.principal,
            journalId: requiredResourceId(request, 'journalId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            confirmPermanentDeletion: requiredBodyTrue(request, 'confirmPermanentDeletion'),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaAsq3ReportRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  ocrProvider?: OcrProvider,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  if (ocrProvider !== undefined) {
    registerLocalAlphaAsq3OcrRoutes(
      app,
      composition,
      ocrProvider,
      providerAdmin,
      localOcrFallbackProvider ??
        (ocrProvider.capabilities.execution === 'local' ? ocrProvider : undefined),
      rawDocumentProvider,
    );
    registerLocalAlphaHealthExamPreviewRoutes(
      app,
      composition,
      providerAdmin,
      localOcrFallbackProvider ??
        (ocrProvider.capabilities.execution === 'local' ? ocrProvider : undefined),
      rawDocumentProvider,
    );
    registerLocalAlphaDocumentIntakeRoutes(
      app,
      composition,
      providerAdmin,
      localOcrFallbackProvider ??
        (ocrProvider.capabilities.execution === 'local' ? ocrProvider : undefined),
      rawDocumentProvider,
    );
  }
  app.get(
    '/pilot/v1/asq3-reports',
    {
      schema: {
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: asq3ReportDraftBodySchema,
        response: { 201: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reportId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredAsq3ReportDraft(request);
        if (draft.source === undefined) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
        try {
          await composition.runtimeDatabase.asq3Reports.createDraft(
            {
              principal: session.principal,
              reportId,
              report: draft.report,
              source: {
                filename: draft.source.fileName,
                mediaType: draft.source.mimeType,
                bytes: draft.source.bytes,
              },
            },
            operation.signal,
          );
        } finally {
          draft.source.bytes.fill(0);
        }
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return reply.status(201).send(publicAsq3ReportCollection(reports, session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/:id/corrections',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportDraftUpdateBodySchema,
        response: { 201: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reportId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredAsq3ReportDraft(request, true);
        try {
          await composition.runtimeDatabase.asq3Reports.createCorrectionDraft(
            {
              principal: session.principal,
              reportId,
              correctsReportId: requiredAsq3ReportId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              report: draft.report,
              ...(draft.source === undefined
                ? {}
                : {
                    source: {
                      filename: draft.source.fileName,
                      mediaType: draft.source.mimeType,
                      bytes: draft.source.bytes,
                    },
                  }),
            },
            operation.signal,
          );
        } finally {
          draft.source?.bytes.fill(0);
        }
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return reply.status(201).send(publicAsq3ReportCollection(reports, session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/asq3-reports/:id/draft',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportDraftUpdateBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const draft = requiredAsq3ReportDraft(request, true);
        try {
          await composition.runtimeDatabase.asq3Reports.updateDraft(
            {
              principal: session.principal,
              reportId: requiredAsq3ReportId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              report: draft.report,
              ...(draft.source === undefined
                ? {}
                : {
                    source: {
                      filename: draft.source.fileName,
                      mediaType: draft.source.mimeType,
                      bytes: draft.source.bytes,
                    },
                  }),
            },
            operation.signal,
          );
        } finally {
          draft.source?.bytes.fill(0);
        }
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/:id/confirm',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportConfirmBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        const reportId = requiredAsq3ReportId(request);
        const reportsBeforeConfirm = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        const reportBeforeConfirm = reportsBeforeConfirm.find(
          (report) => report.reportId === reportId,
        );
        if (reportBeforeConfirm?.correctsId !== undefined) {
          requiredBodyBoolean(request, 'reviewedCorrectionDiff', true);
        }
        await composition.runtimeDatabase.asq3Reports.confirmDraft(
          {
            principal: session.principal,
            reportId,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/asq3-reports/:id/draft',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportVersionBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await composition.runtimeDatabase.asq3Reports.discardDraft(
          {
            principal: session.principal,
            reportId: requiredAsq3ReportId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/:id/deactivate',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportVersionBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        await composition.runtimeDatabase.asq3Reports.deactivateConfirmed(
          {
            principal: session.principal,
            reportId: requiredAsq3ReportId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/asq3-reports/:id',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportPermanentDeleteBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        requiredBodyBoolean(request, 'confirmPermanentDeletion', true);
        await composition.runtimeDatabase.asq3Reports.deleteReport(
          {
            principal: session.principal,
            reportId: requiredAsq3ReportId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/asq3-reports/:id/source',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        response: { ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reportId = requiredAsq3ReportId(request);
        const source = publicAsq3ReportSource(
          await composition.runtimeDatabase.asq3Reports.getSource(
            { principal: session.principal, reportId },
            operation.signal,
          ),
          reportId,
        );
        const extension =
          source.mimeType === 'application/pdf'
            ? 'pdf'
            : source.mimeType === 'image/jpeg'
              ? 'jpg'
              : 'png';
        reply.header(
          'content-disposition',
          `attachment; filename="asq3-report.${extension}"; filename*=UTF-8''${encodeRfc5987FileName(source.fileName)}`,
        );
        reply.header('x-content-type-options', 'nosniff');
        return reply.type(source.mimeType).send(Buffer.from(source.bytes));
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaAsq3OcrRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  ocrProvider: OcrProvider,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  const publicProvider = publicLocalAsq3OcrProvider(ocrProvider);
  const publicLocalFallbackProvider =
    localOcrFallbackProvider === undefined
      ? undefined
      : publicLocalAsq3OcrProvider(localOcrFallbackProvider);

  app.get(
    '/pilot/v1/asq3-reports/ocr/status',
    {
      schema: {
        response: { 200: asq3OcrStatusResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const providerState = providerAdmin?.publicState(false);
        const selectedDocumentParser = providerState?.selectedDocumentParser ?? 'local_pipeline';
        const visibleOcrProvider =
          selectedDocumentParser !== 'local_pipeline' && publicLocalFallbackProvider !== undefined
            ? publicLocalFallbackProvider
            : publicProvider;
        const semanticAvailable =
          providerAdmin === undefined ? false : await providerAdmin.readyForGeneration();
        const selectedProvider = providerState?.selectedProvider ?? null;
        return Object.freeze({
          ...visibleOcrProvider,
          semanticAnalysis: Object.freeze({
            available: semanticAvailable,
            selectedProvider,
            execution: selectedProvider === null ? null : ('cloud' as const),
            recognizedTextLeavesDevice: selectedProvider !== null,
          }),
          documentParsing: publicDocumentParsingStatus(
            providerState,
            visibleOcrProvider,
            rawDocumentProvider,
          ),
        });
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/ocr-preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: asq3OcrPreviewBodySchema,
        response: { 200: asq3OcrPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source: ReturnType<typeof requiredAsq3OcrPreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const preview = requiredAsq3OcrPreview(request);
        source = preview.source;
        const selectedParser =
          providerAdmin?.publicState(false).selectedDocumentParser ?? 'local_pipeline';

        if (selectedParser === 'docling_local') {
          let fallbackReason: string | null = null;
          if (rawDocumentProvider === undefined) {
            fallbackReason = 'PROVIDER_CONFIGURATION_INVALID';
          } else if (
            !rawDocumentProvider.capabilities.supportedMimeTypes.includes(source.mimeType)
          ) {
            fallbackReason = 'PROVIDER_CAPABILITY_UNAVAILABLE';
          } else if (source.bytes.byteLength > rawDocumentProvider.capabilities.maxInputBytes) {
            fallbackReason = 'PROVIDER_PAYLOAD_TOO_LARGE';
          } else {
            try {
              return await executeRawDocumentAsq3Preview({
                provider: rawDocumentProvider,
                source,
                ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
                semanticAnalysisConsent: preview.semanticAnalysisConsent,
                correlationSuffix: request.id,
                signal: operation.signal,
              });
            } catch (error) {
              if (
                operation.signal.aborted ||
                (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
              ) {
                throw mapAsq3OcrError(error, source.mimeType, 'local');
              }
              fallbackReason = rawDocumentParserFailureCode(error);
            }
          }

          if (localOcrFallbackProvider === undefined || publicLocalFallbackProvider === undefined) {
            throw new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
          }
          try {
            return await executeLocalAsq3Preview({
              provider: localOcrFallbackProvider,
              publicProvider: publicLocalFallbackProvider,
              source,
              selectedParser: 'docling_local',
              fallbackReason: fallbackReason ?? 'PROVIDER_FAILURE_UNKNOWN',
              ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
              semanticAnalysisConsent: preview.semanticAnalysisConsent,
              correlationSuffix: request.id,
              signal: operation.signal,
            });
          } catch (error) {
            throw mapAsq3OcrError(error, source.mimeType, 'local');
          }
        }

        if (selectedParser === 'qwen_ocr' && providerAdmin !== undefined) {
          let fallbackReason = qwenDocumentParserPreflightFailure(preview);
          if (fallbackReason === null) {
            try {
              const bound = await providerAdmin.bindSelectedDocumentParser();
              if (bound === null) {
                fallbackReason = 'PROVIDER_CONFIGURATION_INVALID';
              } else {
                const parsed = await parseLocalAsq3Document({
                  provider: bound.documentParser,
                  bytes: source.bytes,
                  mimeType: source.mimeType,
                  correlationId: `asq3-document-${request.id}`.slice(0, 128),
                  generationProvider: providerAdmin,
                  semanticAnalysisConsent: preview.semanticAnalysisConsent,
                  signal: operation.signal,
                });
                return Object.freeze({
                  provider: Object.freeze({
                    id: QWEN_DOCUMENT_OCR_PROVIDER_ID,
                    label: 'Qwen OCR 文档解析',
                    execution: 'cloud' as const,
                    sourceLeavesDevice: true,
                  }),
                  documentParsing: Object.freeze({
                    selectedParser: 'qwen_ocr' as const,
                    appliedParser: 'qwen_ocr' as const,
                    status: 'applied' as const,
                    failureCode: null,
                  }),
                  mapperVersion: LOCAL_ASQ3_OCR_MAPPER_VERSION,
                  recognizedLineCount: parsed.recognizedLineCount,
                  ...publicLocalDocumentUnderstanding(parsed.understanding),
                });
              }
            } catch (error) {
              if (
                operation.signal.aborted ||
                (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
              ) {
                throw mapAsq3OcrError(error, source.mimeType, 'cloud');
              }
              fallbackReason = documentParserFailureCode(error);
            }
          }

          if (localOcrFallbackProvider === undefined || publicLocalFallbackProvider === undefined) {
            throw new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
          }
          try {
            return await executeLocalAsq3Preview({
              provider: localOcrFallbackProvider,
              publicProvider: publicLocalFallbackProvider,
              source,
              selectedParser: 'qwen_ocr',
              fallbackReason: fallbackReason ?? 'PROVIDER_FAILURE_UNKNOWN',
              generationProvider: providerAdmin,
              semanticAnalysisConsent: preview.semanticAnalysisConsent,
              correlationSuffix: request.id,
              signal: operation.signal,
            });
          } catch (error) {
            throw mapAsq3OcrError(error, source.mimeType, 'local');
          }
        }

        try {
          return await executeLocalAsq3Preview({
            provider: ocrProvider,
            publicProvider,
            source,
            selectedParser: 'local_pipeline',
            fallbackReason: null,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            cloudDisclosureConsent: preview.cloudDisclosureConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        } catch (error) {
          throw mapAsq3OcrError(error, source.mimeType, publicProvider.provider.execution);
        }
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaHealthExamRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const collection = async (principal: LocalPilotPrincipal, signal: AbortSignal) =>
    publicHealthExamCollection(
      await composition.runtimeDatabase.healthExams.list({ principal }, signal),
      principal,
    );

  app.get(
    '/pilot/v1/health-exams',
    {
      schema: {
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/health-exams',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: healthExamDraftBodySchema,
        response: { 201: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const examId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredHealthExamDraft(request);
        if (draft.source === undefined) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
        try {
          await composition.runtimeDatabase.healthExams.createDraft(
            {
              principal: session.principal,
              examId,
              exam: draft.exam,
              source: {
                filename: draft.source.fileName,
                mediaType: draft.source.mimeType,
                bytes: draft.source.bytes,
              },
            },
            operation.signal,
          );
        } finally {
          draft.source.bytes.fill(0);
        }
        return reply.status(201).send(await collection(session.principal, operation.signal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/health-exams/:id/corrections',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamDraftUpdateBodySchema,
        response: { 201: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const examId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredHealthExamDraft(request, true);
        try {
          await composition.runtimeDatabase.healthExams.createCorrectionDraft(
            {
              principal: session.principal,
              examId,
              correctsExamId: requiredHealthExamId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              exam: draft.exam,
              ...(draft.source === undefined
                ? {}
                : {
                    source: {
                      filename: draft.source.fileName,
                      mediaType: draft.source.mimeType,
                      bytes: draft.source.bytes,
                    },
                  }),
            },
            operation.signal,
          );
        } finally {
          draft.source?.bytes.fill(0);
        }
        return reply.status(201).send(await collection(session.principal, operation.signal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/health-exams/:id/draft',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamDraftUpdateBodySchema,
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const draft = requiredHealthExamDraft(request, true);
        try {
          await composition.runtimeDatabase.healthExams.updateDraft(
            {
              principal: session.principal,
              examId: requiredHealthExamId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              exam: draft.exam,
              ...(draft.source === undefined
                ? {}
                : {
                    source: {
                      filename: draft.source.fileName,
                      mediaType: draft.source.mimeType,
                      bytes: draft.source.bytes,
                    },
                  }),
            },
            operation.signal,
          );
        } finally {
          draft.source?.bytes.fill(0);
        }
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  const lifecycle = (
    path: '/pilot/v1/health-exams/:id/confirm' | '/pilot/v1/health-exams/:id/deactivate',
    action: 'confirm' | 'deactivate',
  ) => {
    app.post(
      path,
      {
        schema: {
          params: healthExamIdParamsSchema,
          body: action === 'confirm' ? healthExamConfirmBodySchema : healthExamVersionBodySchema,
          response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireActiveAlphaMember(composition, session, operation.signal);
          if (!isChildProfileConfirmer(session.principal)) {
            throw new PilotApiError(403, 'forbidden', 'Request forbidden');
          }
          const examId = requiredHealthExamId(request);
          if (action === 'confirm') {
            const reportsBeforeConfirm = await composition.runtimeDatabase.healthExams.list(
              { principal: session.principal },
              operation.signal,
            );
            const reportBeforeConfirm = reportsBeforeConfirm.find(
              (report) => report.examId === examId,
            );
            if (reportBeforeConfirm?.correctsId !== undefined) {
              requiredBodyBoolean(request, 'reviewedCorrectionDiff', true);
            }
          }
          const input = {
            principal: session.principal,
            examId,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          };
          if (action === 'confirm') {
            await composition.runtimeDatabase.healthExams.confirmDraft(input, operation.signal);
          } else {
            await composition.runtimeDatabase.healthExams.deactivateConfirmed(
              input,
              operation.signal,
            );
          }
          return await collection(session.principal, operation.signal);
        } finally {
          operation.dispose();
        }
      },
    );
  };
  lifecycle('/pilot/v1/health-exams/:id/confirm', 'confirm');
  lifecycle('/pilot/v1/health-exams/:id/deactivate', 'deactivate');

  app.delete(
    '/pilot/v1/health-exams/:id/draft',
    {
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamVersionBodySchema,
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await composition.runtimeDatabase.healthExams.discardDraft(
          {
            principal: session.principal,
            examId: requiredHealthExamId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/health-exams/:id',
    {
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamPermanentDeleteBodySchema,
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        requiredBodyBoolean(request, 'confirmPermanentDeletion', true);
        await composition.runtimeDatabase.healthExams.deleteExam(
          {
            principal: session.principal,
            examId: requiredHealthExamId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/health-exams/:id/source',
    { schema: { params: healthExamIdParamsSchema, response: { ...errorResponseSchemas } } },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const examId = requiredHealthExamId(request);
        const source = publicHealthExamSource(
          await composition.runtimeDatabase.healthExams.getSource(
            { principal: session.principal, examId },
            operation.signal,
          ),
          examId,
        );
        const extension =
          source.mimeType === 'application/pdf'
            ? 'pdf'
            : source.mimeType === 'image/jpeg'
              ? 'jpg'
              : 'png';
        reply.header(
          'content-disposition',
          `attachment; filename="health-exam.${extension}"; filename*=UTF-8''${encodeRfc5987FileName(source.fileName)}`,
        );
        reply.header('x-content-type-options', 'nosniff');
        return reply.type(source.mimeType).send(Buffer.from(source.bytes));
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaToyAndBookRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const toys = composition.runtimeDatabase.toys;
  const books = composition.runtimeDatabase.books;

  app.get(
    '/pilot/v1/toys',
    {
      schema: {
        querystring: resourceListQuerySchema,
        response: { 200: toyPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const page = await toys.list(
          { principal: session.principal, ...requiredResourceListQuery(request) },
          operation.signal,
        );
        return { items: page.items, nextCursor: page.nextCursor ?? null };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys',
    {
      schema: {
        body: createToyBodySchema,
        response: { 201: toyMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredCreateToy(request);
        const toyId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const toy = await toys.create(
          { principal: session.principal, toyId, ...input },
          operation.signal,
        );
        return reply.status(201).send({ toy });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/toys/:toyId',
    {
      schema: {
        params: toyIdParamsSchema,
        response: { 200: toyDetailResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const toyId = requiredResourceId(request, 'toyId');
        const [detail, playEvents] = await Promise.all([
          toys.get({ principal: session.principal, toyId }, operation.signal),
          toys.listPlayEvents({ principal: session.principal, toyId, limit: 50 }, operation.signal),
        ]);
        if (detail === undefined) throw new LocalPilotToyNotFoundError();
        const { abilityLinks, challenges, ...toy } = detail;
        return {
          toy,
          abilityLinks,
          challenges,
          playEvents: playEvents.items,
          nextEventCursor: playEvents.nextCursor ?? null,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId',
    {
      schema: {
        params: toyIdParamsSchema,
        body: updateToyBodySchema,
        response: { 200: toyMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const toy = await toys.update(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            ...requiredUpdateToy(request),
          },
          operation.signal,
        );
        return { toy };
      } finally {
        operation.dispose();
      }
    },
  );

  for (const [path, action] of [
    ['/pilot/v1/toys/:toyId/archive', 'archive'],
    ['/pilot/v1/toys/:toyId/restore', 'restore'],
  ] as const) {
    app.post(
      path,
      {
        schema: {
          params: toyIdParamsSchema,
          body: expectedVersionBodySchema,
          response: { 200: toyMutationResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireActiveAlphaMember(composition, session, operation.signal);
          const toy = await toys[action](
            {
              principal: session.principal,
              toyId: requiredResourceId(request, 'toyId'),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            },
            operation.signal,
          );
          return { toy };
        } finally {
          operation.dispose();
        }
      },
    );
  }

  app.delete(
    '/pilot/v1/toys/:toyId',
    {
      schema: {
        params: toyIdParamsSchema,
        body: cascadeDeleteBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await toys.deleteToy(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            confirmCascade: requiredBodyTrue(request, 'confirmCascade'),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  registerLocalAlphaToyNestedRoutes(app, composition);

  app.get(
    '/pilot/v1/books',
    {
      schema: {
        querystring: resourceListQuerySchema,
        response: { 200: bookPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const page = await books.list(
          { principal: session.principal, ...requiredResourceListQuery(request) },
          operation.signal,
        );
        return { items: page.items, nextCursor: page.nextCursor ?? null };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books',
    {
      schema: {
        body: createBookBodySchema,
        response: { 201: bookMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredCreateBook(request);
        const bookId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const book = await books.create(
          { principal: session.principal, bookId, ...input },
          operation.signal,
        );
        return reply.status(201).send({ book });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/books/:bookId',
    {
      schema: {
        params: bookIdParamsSchema,
        response: { 200: bookDetailResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const bookId = requiredResourceId(request, 'bookId');
        const [detail, readingEvents] = await Promise.all([
          books.get({ principal: session.principal, bookId }, operation.signal),
          books.listReadingEvents(
            { principal: session.principal, bookId, limit: 50 },
            operation.signal,
          ),
        ]);
        if (detail === undefined) throw new LocalPilotBookNotFoundError();
        const { goals, ...book } = detail;
        return {
          book,
          goals,
          readingEvents: readingEvents.items,
          nextEventCursor: readingEvents.nextCursor ?? null,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/books/:bookId',
    {
      schema: {
        params: bookIdParamsSchema,
        body: updateBookBodySchema,
        response: { 200: bookMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const book = await books.update(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            ...requiredUpdateBook(request),
          },
          operation.signal,
        );
        return { book };
      } finally {
        operation.dispose();
      }
    },
  );

  for (const [path, action] of [
    ['/pilot/v1/books/:bookId/archive', 'archive'],
    ['/pilot/v1/books/:bookId/restore', 'restore'],
  ] as const) {
    app.post(
      path,
      {
        schema: {
          params: bookIdParamsSchema,
          body: expectedVersionBodySchema,
          response: { 200: bookMutationResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireActiveAlphaMember(composition, session, operation.signal);
          const book = await books[action](
            {
              principal: session.principal,
              bookId: requiredResourceId(request, 'bookId'),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            },
            operation.signal,
          );
          return { book };
        } finally {
          operation.dispose();
        }
      },
    );
  }

  app.delete(
    '/pilot/v1/books/:bookId',
    {
      schema: {
        params: bookIdParamsSchema,
        body: cascadeDeleteBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await books.deleteBook(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
            confirmCascade: requiredBodyTrue(request, 'confirmCascade'),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  registerLocalAlphaBookNestedRoutes(app, composition);
}

function registerLocalAlphaToyNestedRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const toys = composition.runtimeDatabase.toys;

  app.get(
    '/pilot/v1/toys/:toyId/abilities',
    {
      schema: {
        params: toyIdParamsSchema,
        response: { 200: toyAbilityListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const abilityLinks = await toys.listAbilityLinks(
          { principal: session.principal, toyId: requiredResourceId(request, 'toyId') },
          operation.signal,
        );
        return { abilityLinks };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/abilities',
    {
      schema: {
        params: toyIdParamsSchema,
        body: createToyAbilityBodySchema,
        response: { 201: toyAbilityMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedCreate<LocalPilotToyAbilityLinkData>(request, 'abilityLink');
        const abilityLinkId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const abilityLink = await toys.createAbilityLink(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            abilityLinkId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ abilityLink });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId/abilities/:abilityLinkId',
    {
      schema: {
        params: toyAbilityParamsSchema,
        body: updateToyAbilityBodySchema,
        response: { 200: toyAbilityMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedUpdate<LocalPilotToyAbilityLinkData>(request, 'abilityLink');
        const abilityLink = await toys.updateAbilityLink(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            abilityLinkId: requiredResourceId(request, 'abilityLinkId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { abilityLink };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/toys/:toyId/abilities/:abilityLinkId',
    {
      schema: {
        params: toyAbilityParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await toys.deleteAbilityLink(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            abilityLinkId: requiredResourceId(request, 'abilityLinkId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/toys/:toyId/challenges',
    {
      schema: {
        params: toyIdParamsSchema,
        response: { 200: toyChallengeListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const challenges = await toys.listChallenges(
          { principal: session.principal, toyId: requiredResourceId(request, 'toyId') },
          operation.signal,
        );
        return { challenges };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/challenges',
    {
      schema: {
        params: toyIdParamsSchema,
        body: createToyChallengeBodySchema,
        response: { 201: toyChallengeMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedCreate<LocalPilotToyChallengeData>(request, 'challenge');
        const challengeId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const challenge = await toys.createChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ challenge });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId/challenges/:challengeId',
    {
      schema: {
        params: toyChallengeParamsSchema,
        body: updateToyChallengeBodySchema,
        response: { 200: toyChallengeMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedUpdate<LocalPilotToyChallengeData>(request, 'challenge');
        const challenge = await toys.updateChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId: requiredResourceId(request, 'challengeId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { challenge };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/challenges/:challengeId/retire',
    {
      schema: {
        params: toyChallengeParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: toyChallengeMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const challenge = await toys.retireChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId: requiredResourceId(request, 'challengeId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { challenge };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/toys/:toyId/challenges/:challengeId',
    {
      schema: {
        params: toyChallengeParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await toys.deleteChallenge(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            challengeId: requiredResourceId(request, 'challengeId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/toys/:toyId/play-events',
    {
      schema: {
        params: toyIdParamsSchema,
        querystring: eventListQuerySchema,
        response: { 200: toyPlayEventPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const page = await toys.listPlayEvents(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            ...requiredEventListQuery(request),
          },
          operation.signal,
        );
        return { playEvents: page.items, nextCursor: page.nextCursor ?? null };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/toys/:toyId/play-events',
    {
      schema: {
        params: toyIdParamsSchema,
        body: createToyPlayEventBodySchema,
        response: { 201: toyPlayEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedCreate<LocalPilotToyPlayEventData>(request, 'event');
        const eventId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const playEvent = await toys.createPlayEvent(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            eventId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ playEvent });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/toys/:toyId/play-events/:eventId',
    {
      schema: {
        params: toyEventParamsSchema,
        body: updateToyPlayEventBodySchema,
        response: { 200: toyPlayEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedUpdate<LocalPilotToyPlayEventData>(request, 'event');
        const playEvent = await toys.updatePlayEvent(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            eventId: requiredResourceId(request, 'eventId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { playEvent };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/toys/:toyId/play-events/:eventId',
    {
      schema: {
        params: toyEventParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await toys.deletePlayEvent(
          {
            principal: session.principal,
            toyId: requiredResourceId(request, 'toyId'),
            eventId: requiredResourceId(request, 'eventId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaBookNestedRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const books = composition.runtimeDatabase.books;

  app.get(
    '/pilot/v1/books/:bookId/goals',
    {
      schema: {
        params: bookIdParamsSchema,
        response: { 200: bookGoalListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const goals = await books.listGoals(
          { principal: session.principal, bookId: requiredResourceId(request, 'bookId') },
          operation.signal,
        );
        return { goals };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books/:bookId/goals',
    {
      schema: {
        params: bookIdParamsSchema,
        body: createBookGoalBodySchema,
        response: { 201: bookGoalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedCreate<LocalPilotBookGoalData>(request, 'goal');
        const goalId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const goal = await books.createGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ goal });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/books/:bookId/goals/:goalId',
    {
      schema: {
        params: bookGoalParamsSchema,
        body: updateBookGoalBodySchema,
        response: { 200: bookGoalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedUpdate<LocalPilotBookGoalData>(request, 'goal');
        const goal = await books.updateGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId: requiredResourceId(request, 'goalId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { goal };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books/:bookId/goals/:goalId/retire',
    {
      schema: {
        params: bookGoalParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: bookGoalMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const goal = await books.retireGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId: requiredResourceId(request, 'goalId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { goal };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/books/:bookId/goals/:goalId',
    {
      schema: {
        params: bookGoalParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await books.deleteGoal(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            goalId: requiredResourceId(request, 'goalId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/books/:bookId/reading-events',
    {
      schema: {
        params: bookIdParamsSchema,
        querystring: eventListQuerySchema,
        response: { 200: bookReadingEventPageResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const page = await books.listReadingEvents(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            ...requiredEventListQuery(request),
          },
          operation.signal,
        );
        return { readingEvents: page.items, nextCursor: page.nextCursor ?? null };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/books/:bookId/reading-events',
    {
      schema: {
        params: bookIdParamsSchema,
        body: createBookReadingEventBodySchema,
        response: { 201: bookReadingEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedCreate<LocalPilotBookReadingEventData>(request, 'event');
        const eventId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          input.idempotencyKey,
          operation.signal,
        );
        const readingEvent = await books.createReadingEvent(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            eventId,
            idempotencyKey: input.idempotencyKey,
            data: input.data,
          },
          operation.signal,
        );
        return reply.status(201).send({ readingEvent });
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/books/:bookId/reading-events/:eventId',
    {
      schema: {
        params: bookEventParamsSchema,
        body: updateBookReadingEventBodySchema,
        response: { 200: bookReadingEventMutationResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredNestedUpdate<LocalPilotBookReadingEventData>(request, 'event');
        const readingEvent = await books.updateReadingEvent(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            eventId: requiredResourceId(request, 'eventId'),
            expectedVersion: input.expectedVersion,
            data: input.data,
          },
          operation.signal,
        );
        return { readingEvent };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/books/:bookId/reading-events/:eventId',
    {
      schema: {
        params: bookEventParamsSchema,
        body: expectedVersionBodySchema,
        response: { 200: deletedResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await books.deleteReadingEvent(
          {
            principal: session.principal,
            bookId: requiredResourceId(request, 'bookId'),
            eventId: requiredResourceId(request, 'eventId'),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaHealthExamPreviewRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  app.get(
    '/pilot/v1/health-exams/processing/status',
    {
      schema: {
        response: { 200: healthExamProcessingStatusResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const providerState = providerAdmin?.publicState(false);
        return Object.freeze({
          schemaId: 'child-health-exam/v1' as const,
          registryVersion: 'local-business-schema-registry-v1' as const,
          parsers: Object.freeze([
            Object.freeze({
              id: 'local_pipeline' as const,
              label: '基础本地 OCR',
              available: localOcrProvider !== undefined,
            }),
            Object.freeze({
              id: 'docling_local' as const,
              label: '本地 Docling',
              available: rawDocumentProvider !== undefined,
            }),
          ]),
          semanticAnalysis: Object.freeze({
            available:
              providerAdmin === undefined ? false : await providerAdmin.readyForGeneration(),
            selectedProvider: providerState?.selectedProvider ?? null,
            recognizedTextLeavesDevice: (providerState?.selectedProvider ?? null) !== null,
          }),
          supportedMimeTypes: LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES,
          maxInputBytes: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
          persistenceAvailable: true as const,
        });
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/health-exams/preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: healthExamPreviewBodySchema,
        response: { 200: healthExamPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source: ReturnType<typeof requiredHealthExamPreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const preview = requiredHealthExamPreview(request);
        source = preview.source;

        if (preview.parser === 'docling_local' && rawDocumentProvider !== undefined) {
          try {
            return await executeRawDocumentHealthExamPreview({
              provider: rawDocumentProvider,
              source,
              ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
              semanticAnalysisConsent: preview.semanticAnalysisConsent,
              correlationSuffix: request.id,
              signal: operation.signal,
            });
          } catch (error) {
            if (
              operation.signal.aborted ||
              (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
            ) {
              throw mapAsq3OcrError(error, source.mimeType, 'local');
            }
            if (localOcrProvider === undefined) {
              throw new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
            }
            try {
              return await executeLocalHealthExamPreview({
                provider: localOcrProvider,
                source,
                selectedParser: 'docling_local',
                fallbackReason: rawDocumentParserFailureCode(error),
                ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
                semanticAnalysisConsent: preview.semanticAnalysisConsent,
                correlationSuffix: request.id,
                signal: operation.signal,
              });
            } catch (fallbackError) {
              throw mapAsq3OcrError(fallbackError, source.mimeType, 'local');
            }
          }
        }

        if (localOcrProvider === undefined) {
          throw new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
        }
        try {
          return await executeLocalHealthExamPreview({
            provider: localOcrProvider,
            source,
            selectedParser: preview.parser,
            fallbackReason:
              preview.parser === 'docling_local' ? 'PROVIDER_CONFIGURATION_INVALID' : null,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        } catch (error) {
          throw mapAsq3OcrError(error, source.mimeType, 'local');
        }
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaDocumentIntakeRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  app.post(
    '/pilot/v1/documents/intake-preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: documentIntakePreviewBodySchema,
        response: { 200: documentIntakePreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source: ReturnType<typeof requiredDocumentIntakePreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const preview = requiredDocumentIntakePreview(request);
        source = preview.source;
        const selectedParser =
          providerAdmin?.publicState(false).selectedDocumentParser ?? 'local_pipeline';
        if (preview.parser !== selectedParser) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }

        if (preview.parser === 'docling_local') {
          let failureCode: string | null = null;
          if (rawDocumentProvider === undefined) {
            failureCode = 'PROVIDER_CONFIGURATION_INVALID';
          } else {
            try {
              return await executeRawDocumentIntakePreview({
                provider: rawDocumentProvider,
                source,
                targetDocumentType: preview.targetDocumentType,
                ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
                semanticAnalysisConsent: preview.semanticAnalysisConsent,
                correlationSuffix: request.id,
                signal: operation.signal,
              });
            } catch (error) {
              if (
                operation.signal.aborted ||
                (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
              ) {
                throw mapAsq3OcrError(error, source.mimeType, 'local');
              }
              failureCode = rawDocumentParserFailureCode(error);
            }
          }
          return await executeFallbackDocumentIntakePreview({
            ...(localOcrProvider === undefined ? {} : { localOcrProvider }),
            source,
            selectedParser: 'docling_local',
            failureCode: failureCode ?? 'PROVIDER_FAILURE_UNKNOWN',
            targetDocumentType: preview.targetDocumentType,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        }

        if (preview.parser === 'qwen_ocr') {
          let failureCode = qwenDocumentIntakePreflightFailure(preview);
          if (failureCode === null && providerAdmin !== undefined) {
            try {
              const bound = await providerAdmin.bindSelectedDocumentParser();
              if (bound === null) {
                failureCode = 'PROVIDER_CONFIGURATION_INVALID';
              } else {
                return await executeParsedDocumentIntakePreview({
                  provider: bound.documentParser,
                  source,
                  targetDocumentType: preview.targetDocumentType,
                  generationProvider: providerAdmin,
                  semanticAnalysisConsent: preview.semanticAnalysisConsent,
                  correlationSuffix: request.id,
                  signal: operation.signal,
                });
              }
            } catch (error) {
              if (
                operation.signal.aborted ||
                (error instanceof ProviderOperationError && error.code === 'PROVIDER_ABORTED')
              ) {
                throw mapAsq3OcrError(error, source.mimeType, 'cloud');
              }
              failureCode = documentParserFailureCode(error);
            }
          } else if (providerAdmin === undefined) {
            failureCode = 'PROVIDER_CONFIGURATION_INVALID';
          }
          return await executeFallbackDocumentIntakePreview({
            ...(localOcrProvider === undefined ? {} : { localOcrProvider }),
            source,
            selectedParser: 'qwen_ocr',
            failureCode: failureCode ?? 'PROVIDER_FAILURE_UNKNOWN',
            targetDocumentType: preview.targetDocumentType,
            ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
            semanticAnalysisConsent: preview.semanticAnalysisConsent,
            correlationSuffix: request.id,
            signal: operation.signal,
          });
        }

        return await executeFallbackDocumentIntakePreview({
          ...(localOcrProvider === undefined ? {} : { localOcrProvider }),
          source,
          selectedParser: 'local_pipeline',
          failureCode: null,
          targetDocumentType: preview.targetDocumentType,
          ...(providerAdmin === undefined ? {} : { generationProvider: providerAdmin }),
          semanticAnalysisConsent: preview.semanticAnalysisConsent,
          correlationSuffix: request.id,
          signal: operation.signal,
        });
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );
}

type LocalDocumentIntakePreviewSource = ReturnType<typeof requiredDocumentIntakePreview>['source'];
type LocalDocumentIntakeTarget = ReturnType<
  typeof requiredDocumentIntakePreview
>['targetDocumentType'];

async function executeRawDocumentIntakePreview(
  input: Readonly<{
    provider: RawDocumentProvider;
    source: LocalDocumentIntakePreviewSource;
    targetDocumentType: LocalDocumentIntakeTarget;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const providerBytes = Uint8Array.from(input.source.bytes);
  let parsed: Awaited<ReturnType<RawDocumentProvider['parse']>>;
  try {
    parsed = await input.provider.parse({
      source:
        input.source.mimeType === 'application/pdf'
          ? Object.freeze({
              kind: 'inline_pdf' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            })
          : Object.freeze({
              kind: 'inline_image' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            }),
      classification: 'family_sensitive',
      correlationId: `intake-docling-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const intake = await analyzeLocalRawDocumentIntake({
    result: parsed,
    targetDocumentType: input.targetDocumentType,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `document-intake-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicDocumentIntakePreview(
    intake,
    publicLocalRawDocumentProvider(input.provider).provider,
    'docling_local',
    'docling_local',
    null,
  );
}

async function executeParsedDocumentIntakePreview(
  input: Readonly<{
    provider: DocumentParsingProvider;
    source: LocalDocumentIntakePreviewSource;
    targetDocumentType: LocalDocumentIntakeTarget;
    generationProvider: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const providerBytes = Uint8Array.from(input.source.bytes);
  let parsed: Awaited<ReturnType<typeof input.provider.parse>>;
  try {
    parsed = await input.provider.parse({
      source:
        input.source.mimeType === 'application/pdf'
          ? Object.freeze({
              kind: 'inline_pdf' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            })
          : Object.freeze({
              kind: 'inline_image' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            }),
      documentTypes: LOCAL_DOCUMENT_INTAKE_DOCUMENT_TYPE_SPECS,
      fields: LOCAL_DOCUMENT_INTAKE_FIELD_SPECS,
      classification: 'family_sensitive',
      correlationId: `intake-qwen-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const intake = await analyzeLocalParsedDocumentIntake({
    result: parsed,
    targetDocumentType: input.targetDocumentType,
    generationProvider: input.generationProvider,
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `document-intake-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicDocumentIntakePreview(
    intake,
    Object.freeze({
      id: QWEN_DOCUMENT_OCR_PROVIDER_ID,
      label: 'Qwen OCR 文档解析',
      execution: 'cloud' as const,
      sourceLeavesDevice: true,
    }),
    'qwen_ocr',
    'qwen_ocr',
    null,
  );
}

async function executeFallbackDocumentIntakePreview(
  input: Readonly<{
    localOcrProvider?: OcrProvider;
    source: LocalDocumentIntakePreviewSource;
    selectedParser: LocalAlphaDocumentParser;
    failureCode: string | null;
    targetDocumentType: LocalDocumentIntakeTarget;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  if (input.localOcrProvider === undefined) {
    throw new PilotApiError(503, 'ocr_local_unavailable', 'Local OCR is unavailable');
  }
  const result = await input.localOcrProvider.recognize({
    image: input.source.bytes,
    mimeType: input.source.mimeType,
    classification: 'family_sensitive',
    correlationId: `intake-ocr-${input.correlationSuffix}`.slice(0, 128),
    timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
    signal: input.signal,
  });
  const intake = await analyzeLocalDocumentIntake({
    ocrResult: result,
    targetDocumentType: input.targetDocumentType,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `document-intake-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicDocumentIntakePreview(
    intake,
    publicLocalAsq3OcrProvider(input.localOcrProvider).provider,
    input.selectedParser,
    'local_pipeline',
    input.failureCode,
  );
}

function publicDocumentIntakePreview(
  intake: LocalDocumentIntakeResult,
  provider: Readonly<Record<string, unknown>>,
  selectedParser: LocalAlphaDocumentParser,
  appliedParser: LocalAlphaDocumentParser,
  failureCode: string | null,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    provider,
    documentParsing: Object.freeze({
      selectedParser,
      appliedParser,
      status: selectedParser === appliedParser ? ('applied' as const) : ('fallback' as const),
      failureCode,
    }),
    ...intake,
  });
}

function qwenDocumentIntakePreflightFailure(
  preview: ReturnType<typeof requiredDocumentIntakePreview>,
): string | null {
  const maximum =
    preview.source.mimeType === 'application/pdf'
      ? Math.min(LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES, MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES)
      : MAX_QWEN_DOCUMENT_INLINE_BYTES;
  if (preview.source.bytes.byteLength > maximum) return 'PROVIDER_PAYLOAD_TOO_LARGE';
  if (!preview.cloudDisclosureConsent) return 'DOCUMENT_PARSER_NOT_CONSENTED';
  return null;
}

type LocalHealthExamPreviewSource = ReturnType<typeof requiredHealthExamPreview>['source'];

async function executeRawDocumentHealthExamPreview(
  input: Readonly<{
    provider: RawDocumentProvider;
    source: LocalHealthExamPreviewSource;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const providerBytes = Uint8Array.from(input.source.bytes);
  let result: Awaited<ReturnType<RawDocumentProvider['parse']>>;
  try {
    result = await input.provider.parse({
      source:
        input.source.mimeType === 'application/pdf'
          ? Object.freeze({
              kind: 'inline_pdf' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            })
          : Object.freeze({
              kind: 'inline_image' as const,
              bytes: providerBytes,
              mimeType: input.source.mimeType,
            }),
      classification: 'family_sensitive',
      correlationId: `health-docling-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const understanding = await analyzeLocalHealthExamRawDocument({
    result,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `health-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicHealthExamPreview(
    understanding,
    publicLocalRawDocumentProvider(input.provider).provider,
    'docling_local',
    'docling_local',
    null,
  );
}

async function executeLocalHealthExamPreview(
  input: Readonly<{
    provider: OcrProvider;
    source: LocalHealthExamPreviewSource;
    selectedParser: 'local_pipeline' | 'docling_local';
    fallbackReason: string | null;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  if (!input.provider.capabilities.supportedMimeTypes.includes(input.source.mimeType)) {
    throw new PilotApiError(
      400,
      'ocr_unsupported_media',
      'Selected OCR provider does not support this source type',
    );
  }
  if (input.source.bytes.byteLength > input.provider.capabilities.maxInputBytes) {
    throw new PilotApiError(400, 'ocr_source_too_large', 'OCR source exceeds the size limit');
  }
  const result = await input.provider.recognize({
    image: input.source.bytes,
    mimeType: input.source.mimeType,
    classification: 'family_sensitive',
    correlationId: `health-ocr-${input.correlationSuffix}`.slice(0, 128),
    timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
    signal: input.signal,
  });
  const understanding = await analyzeLocalHealthExamOcr({
    ocrResult: result,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `health-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return publicHealthExamPreview(
    understanding,
    publicLocalAsq3OcrProvider(input.provider).provider,
    input.selectedParser,
    'local_pipeline',
    input.fallbackReason,
  );
}

function publicHealthExamPreview(
  understanding: LocalHealthExamUnderstandingResult,
  provider: Readonly<Record<string, unknown>>,
  selectedParser: 'local_pipeline' | 'docling_local',
  appliedParser: 'local_pipeline' | 'docling_local',
  failureCode: string | null,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    provider,
    documentParsing: Object.freeze({
      selectedParser,
      appliedParser,
      status: selectedParser === appliedParser ? ('applied' as const) : ('fallback' as const),
      failureCode,
    }),
    analysisVersion: understanding.analysisVersion,
    registryVersion: understanding.registryVersion,
    schemaId: understanding.schemaId,
    routing: understanding.routing,
    model: understanding.model,
    recognizedLineCount: understanding.recognizedLineCount,
    candidateCount: understanding.candidateCount,
    suggestions: publicHealthExamSuggestions(understanding.suggestions),
    uncertainFields: understanding.uncertainFields,
    missingFields: understanding.missingFields,
  });
}

function publicHealthExamSuggestions(
  suggestions: LocalHealthExamUnderstandingResult['suggestions'],
): Readonly<Record<string, unknown>> {
  const candidate = <T extends string | number>(
    value: LocalHealthExamCandidate<T>,
  ): Readonly<Record<string, unknown>> =>
    Object.freeze({
      status: value.status,
      ...(value.value === undefined ? {} : { value: value.value }),
      confidence: value.confidence,
      pages: value.pages,
      source: value.source,
    });
  return Object.freeze({
    examDate: candidate(suggestions.examDate),
    ageMonths: candidate(suggestions.ageMonths),
    measurements: Object.freeze({
      heightCm: candidate(suggestions.measurements.heightCm),
      weightKg: candidate(suggestions.measurements.weightKg),
      headCircumferenceCm: candidate(suggestions.measurements.headCircumferenceCm),
      teethCount: candidate(suggestions.measurements.teethCount),
    }),
    assessment: candidate(suggestions.assessment),
    followUpDate: candidate(suggestions.followUpDate),
  });
}

type LocalAsq3PreviewSource = ReturnType<typeof requiredAsq3OcrPreview>['source'];

function qwenDocumentParserPreflightFailure(
  preview: ReturnType<typeof requiredAsq3OcrPreview>,
): string | null {
  const maxInputBytes =
    preview.source.mimeType === 'application/pdf'
      ? Math.min(LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES, MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES)
      : MAX_QWEN_DOCUMENT_INLINE_BYTES;
  if (preview.source.bytes.byteLength > maxInputBytes) {
    return 'PROVIDER_PAYLOAD_TOO_LARGE';
  }
  if (preview.cloudDisclosureConsent !== true) return 'DOCUMENT_PARSER_NOT_CONSENTED';
  return null;
}

function documentParserFailureCode(error: unknown): string {
  return error instanceof ProviderOperationError ? error.code : 'PROVIDER_FAILURE_UNKNOWN';
}

function rawDocumentParserFailureCode(error: unknown): string {
  if (error instanceof ProviderOperationError) return error.code;
  if (error instanceof LocalRawDocumentAnalysisError) return 'PROVIDER_INVALID_OUTPUT';
  return 'PROVIDER_FAILURE_UNKNOWN';
}

async function executeRawDocumentAsq3Preview(
  input: Readonly<{
    provider: RawDocumentProvider;
    source: LocalAsq3PreviewSource;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const { source } = input;
  const providerBytes = Uint8Array.from(source.bytes);
  let result: Awaited<ReturnType<RawDocumentProvider['parse']>>;
  try {
    result = await input.provider.parse({
      source:
        source.mimeType === 'application/pdf'
          ? Object.freeze({
              kind: 'inline_pdf' as const,
              bytes: providerBytes,
              mimeType: source.mimeType,
            })
          : Object.freeze({
              kind: 'inline_image' as const,
              bytes: providerBytes,
              mimeType: source.mimeType,
            }),
      classification: 'family_sensitive',
      correlationId: `asq3-docling-${input.correlationSuffix}`.slice(0, 128),
      timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
      signal: input.signal,
    });
  } finally {
    providerBytes.fill(0);
  }
  const analyzed = await analyzeLocalRawDocumentAsq3({
    result,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `asq3-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return Object.freeze({
    provider: publicLocalRawDocumentProvider(input.provider).provider,
    documentParsing: Object.freeze({
      selectedParser: 'docling_local' as const,
      appliedParser: 'docling_local' as const,
      status: 'applied' as const,
      failureCode: null,
    }),
    mapperVersion: analyzed.mapping.mapperVersion,
    recognizedLineCount: analyzed.mapping.recognizedLineCount,
    ...publicLocalDocumentUnderstanding(analyzed.understanding),
  });
}

async function executeLocalAsq3Preview(
  input: Readonly<{
    provider: OcrProvider;
    publicProvider: ReturnType<typeof publicLocalAsq3OcrProvider>;
    source: LocalAsq3PreviewSource;
    selectedParser: LocalAlphaDocumentParser;
    fallbackReason: string | null;
    generationProvider?: LocalAlphaProviderAdmin;
    semanticAnalysisConsent: boolean;
    cloudDisclosureConsent?: boolean;
    correlationSuffix: string;
    signal: AbortSignal;
  }>,
): Promise<Readonly<Record<string, unknown>>> {
  const { source, publicProvider } = input;
  if (publicProvider.provider.execution === 'cloud' && source.mimeType === 'application/pdf') {
    throw new PilotApiError(400, 'ocr_pdf_unsupported', 'Cloud OCR supports JPEG and PNG only');
  }
  if (!publicProvider.capabilities.supportedMimeTypes.includes(source.mimeType)) {
    throw new PilotApiError(
      400,
      'ocr_unsupported_media',
      'Selected OCR provider does not support this source type',
    );
  }
  if (source.bytes.byteLength > publicProvider.capabilities.maxInputBytes) {
    throw new PilotApiError(400, 'ocr_source_too_large', 'OCR source exceeds the size limit');
  }
  if (publicProvider.provider.sourceLeavesDevice && input.cloudDisclosureConsent !== true) {
    throw new PilotApiError(
      400,
      'ocr_disclosure_consent_required',
      'Cloud OCR requires explicit disclosure consent',
    );
  }

  const result = await input.provider.recognize({
    image: source.bytes,
    mimeType: source.mimeType,
    classification: 'family_sensitive',
    correlationId: `asq3-ocr-${input.correlationSuffix}`.slice(0, 128),
    timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
    signal: input.signal,
  });
  const deterministicMapping = mapLocalAsq3OcrResult(result);
  const understanding = await analyzeLocalDocumentOcr({
    ocrResult: result,
    deterministicMapping,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: `asq3-understanding-${input.correlationSuffix}`.slice(0, 128),
    signal: input.signal,
  });
  return Object.freeze({
    provider: publicProvider.provider,
    documentParsing: Object.freeze({
      selectedParser: input.selectedParser,
      appliedParser: 'local_pipeline' as const,
      status:
        input.selectedParser === 'local_pipeline' ? ('applied' as const) : ('fallback' as const),
      failureCode: input.fallbackReason,
    }),
    mapperVersion: deterministicMapping.mapperVersion,
    recognizedLineCount: deterministicMapping.recognizedLineCount,
    ...publicLocalDocumentUnderstanding(understanding),
  });
}

function registerLocalAlphaProviderAdminRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  const workspace = requireConversationWorkspace(composition.turns);

  app.get(
    '/pilot/v1/admin/local-runtime-status',
    {
      schema: {
        response: { 200: localRuntimeStatusResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return await probeLocalRuntimeDependencies({ signal: operation.signal });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/quality-diagnostics/snapshot',
    {
      schema: {
        response: { 200: localAlphaQualitySnapshotResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const runtime = await probeLocalRuntimeDependencies({ signal: operation.signal });
        operation.signal.throwIfAborted();
        const providerState = providerAdmin.publicState(false);
        const knowledge = providerAdmin.publicKnowledgeState(false);
        return buildLocalAlphaQualitySnapshot({
          runtime,
          providerState,
          knowledge: Object.freeze({
            engineId: knowledge.engineId,
            configured: knowledge.configured,
          }),
        });
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/quality-diagnostics/runs/:requestId',
    {
      schema: {
        params: qualityDiagnosticRunParamsSchema,
        response: { 200: localAlphaQualityRunResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const requestId = requestParameter(request, 'requestId');
        if (!UUID_V7_PATTERN.test(requestId)) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        let turn: LocalPilotTurn | undefined;
        try {
          turn = await workspace.findExact(
            { principal: session.principal, requestId },
            operation.signal,
          );
        } catch (error) {
          if (
            error instanceof LocalPilotTurnValidationError ||
            error instanceof LocalPilotTurnAuthorityError
          ) {
            throw new PilotApiError(404, 'not_found', 'Resource not found');
          }
          throw error;
        }
        if (turn === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        assertPulledTurn(turn, session.principal, requestId);
        let conversation: LocalPilotConversation | undefined;
        try {
          conversation = await workspace.getConversation(
            { principal: session.principal, conversationId: turn.conversationId },
            operation.signal,
          );
        } catch (error) {
          if (
            error instanceof LocalPilotTurnValidationError ||
            error instanceof LocalPilotTurnAuthorityError
          ) {
            throw new PilotApiError(404, 'not_found', 'Resource not found');
          }
          throw error;
        }
        if (conversation === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        if (
          conversation.conversationId !== turn.conversationId ||
          conversation.householdId !== session.principal.householdId ||
          conversation.memberId !== session.principal.memberId ||
          conversation.visibility !== 'member_private'
        ) {
          throw new LocalPilotTurnPersistenceError();
        }
        return buildLocalAlphaQualityRun(
          turn,
          Object.freeze({ providerId: conversation.providerId, model: conversation.model }),
        );
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/generation-providers',
    {
      schema: {
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return providerAdmin.publicState(isProviderAdministrator(session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/admin/generation-providers/:providerId',
    {
      schema: {
        params: providerIdParamsSchema,
        body: providerConfigurationBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const providerId = requiredProviderId(request);
        const workspaceId = optionalBodyString(request, 'workspaceId', 1, 63);
        const configuration: ConfigureLocalAlphaProviderInput = Object.freeze({
          providerId,
          apiKey: requiredBodyString(request, 'apiKey', 1, 4_096),
          model: requiredBodyString(request, 'model', 1, 256),
          ...(workspaceId === undefined ? {} : { workspaceId }),
          retention: requiredProviderRetention(request),
          approvedForFamilyData: requiredBodyTrue(request, 'approvedForFamilyData'),
        });
        try {
          await providerAdmin.configure(configuration);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/generation-provider-selection',
    {
      schema: {
        body: providerSelectionBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const providerId = requiredBodyProviderId(request, 'providerId');
        try {
          await providerAdmin.select(providerId);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/document-parser-selection',
    {
      schema: {
        body: documentParserSelectionBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        try {
          await providerAdmin.selectDocumentParser(requiredBodyDocumentParser(request, 'parserId'));
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/generation-providers/:providerId/test',
    {
      schema: {
        params: providerIdParamsSchema,
        body: emptyBodySchema,
        response: { 200: providerTestResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        try {
          await providerAdmin.test(requiredProviderId(request), operation.signal);
        } catch (error) {
          throw mapProviderTestError(error);
        }
        return { status: 'ok' as const };
      } finally {
        operation.dispose();
      }
    },
  );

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
        await requireActiveAlphaMember(composition, session, operation.signal);
        return providerAdmin.publicCatalogLookupState(isProviderAdministrator(session.principal));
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
        await requireActiveAlphaMember(composition, session, operation.signal);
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
        await requireActiveAlphaMember(composition, session, operation.signal);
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
        response: { 200: bookCatalogLookupResponseSchema, ...errorResponseSchemas },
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
        await requireActiveAlphaMember(composition, session, operation.signal);
        const input = requiredBookCatalogLookup(request, operation.signal);
        try {
          return await providerAdmin.lookupBookCatalog(input.provider, input.request);
        } catch (error) {
          throw mapCatalogLookupError(error);
        }
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/knowledge-engine',
    {
      schema: {
        response: { 200: knowledgeEngineStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return providerAdmin.publicKnowledgeState(isProviderAdministrator(session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/admin/knowledge-engine',
    {
      schema: {
        body: knowledgeEngineConfigurationBodySchema,
        response: { 200: knowledgeEngineStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const configuration: ConfigureLocalAlphaKnowledgeEngineInput = Object.freeze({
          engineId: requiredBodyString(request, 'engineId', 1, 32) as 'anythingllm' | 'ragflow',
          apiKey: requiredBodyString(request, 'apiKey', 1, 4_096),
          targetId: requiredBodyString(request, 'targetId', 1, 128),
          approvedForLocalKnowledge: requiredBodyTrue(request, 'approvedForLocalKnowledge'),
        });
        try {
          await providerAdmin.configureKnowledgeEngine(configuration);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicKnowledgeState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/admin/knowledge-engine/target',
    {
      schema: {
        body: knowledgeEngineTargetBodySchema,
        response: { 200: knowledgeEngineStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const target: RetargetLocalAlphaKnowledgeEngineInput = Object.freeze({
          engineId: requiredBodyString(request, 'engineId', 1, 32) as 'anythingllm' | 'ragflow',
          targetId: requiredBodyString(request, 'targetId', 1, 128),
          approvedForLocalKnowledge: requiredBodyTrue(request, 'approvedForLocalKnowledge'),
        });
        try {
          await providerAdmin.retargetKnowledgeEngine(target);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicKnowledgeState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-engine/test',
    {
      schema: {
        body: emptyBodySchema,
        response: { 200: providerTestResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        try {
          await providerAdmin.testKnowledgeEngine(operation.signal);
        } catch (error) {
          throw mapProviderTestError(error);
        }
        return { status: 'ok' as const };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-retrieval-preview',
    {
      schema: {
        body: knowledgeRetrievalPreviewBodySchema,
        response: { 200: knowledgeRetrievalPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        let result;
        try {
          result = await providerAdmin.previewKnowledge(
            requiredBodyString(request, 'query', 1, 4_000),
            operation.signal,
          );
        } catch (error) {
          throw mapProviderTestError(error);
        }
        return {
          engine: result.provider,
          targetId: result.scopeId,
          total: result.total,
          chunks: result.chunks.map((chunk) => ({
            id: chunk.id,
            documentId: chunk.documentId,
            documentName: chunk.documentName,
            content: chunk.content,
            similarity: chunk.similarity,
          })),
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/knowledge-sources',
    {
      schema: {
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return knowledgeSourceCollection(providerAdmin, isProviderAdministrator(session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-source-metadata-preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: knowledgeSourceMetadataPreviewBodySchema,
        response: { 200: knowledgeSourceMetadataPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_METADATA_OPERATION_TIMEOUT_MS,
      );
      let source: ReturnType<typeof requiredKnowledgeSourceMetadataPreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const preview = requiredKnowledgeSourceMetadataPreview(request);
        source = preview.source;
        let evidenceLines: readonly Readonly<{ text: string; page: number | null }>[];
        let extractionProvider: 'docling_local' | 'local_text';
        if (source.mimeType === 'application/pdf') {
          if (rawDocumentProvider === undefined) {
            throw new PilotApiError(
              503,
              'knowledge_metadata_unavailable',
              'Knowledge metadata recognition is unavailable',
            );
          }
          const providerBytes = Uint8Array.from(source.bytes);
          try {
            const parsed = await rawDocumentProvider.parse({
              source: Object.freeze({
                kind: 'inline_pdf' as const,
                bytes: providerBytes,
                mimeType: 'application/pdf' as const,
              }),
              classification: 'family_sensitive',
              correlationId: `knowledge-metadata-docling-${request.id}`.slice(0, 128),
              timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
              signal: operation.signal,
              processing: Object.freeze({
                pageRange: [1, LOCAL_PILOT_KNOWLEDGE_METADATA_LAST_PAGE] as [number, number],
                tableStructure: 'disabled' as const,
              }),
            });
            evidenceLines = localRawDocumentResultEvidenceLines(parsed).map((line) =>
              Object.freeze({
                text: line.text,
                page: line.locations[0]?.page ?? null,
              }),
            );
          } catch (error) {
            if (
              operation.signal.aborted &&
              operation.signal.reason instanceof LocalPilotOperationCancelledError
            ) {
              throw new PilotApiError(
                504,
                'knowledge_metadata_timeout',
                'Knowledge metadata recognition timed out',
              );
            }
            throw mapAsq3OcrError(error, source.mimeType, 'local');
          } finally {
            providerBytes.fill(0);
          }
          extractionProvider = 'docling_local';
        } else {
          let text: string;
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(source.bytes);
          } catch {
            throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
          }
          evidenceLines = text
            .split(/\r?\n/u)
            .map((line) => Object.freeze({ text: line, page: null }));
          extractionProvider = 'local_text';
        }
        const generationProvider =
          preview.semanticAnalysisConsent && (await providerAdmin.readyForGeneration())
            ? providerAdmin
            : undefined;
        const analyzed = await analyzeLocalKnowledgeSourceMetadata({
          fileName: source.fileName,
          evidenceLines,
          ...(generationProvider === undefined ? {} : { generationProvider }),
          semanticAnalysisConsent: preview.semanticAnalysisConsent,
          correlationId: `knowledge-metadata-${request.id}`.slice(0, 128),
          signal: operation.signal,
        });
        return Object.freeze({
          extractionProvider,
          ...analyzed,
        });
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: knowledgeSourceDraftBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let bytes: Uint8Array | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const draft = requiredKnowledgeSourceDraft(request);
        bytes = draft.bytes;
        try {
          await providerAdmin.createKnowledgeSourceDraft(draft);
        } catch (error) {
          throw mapKnowledgeSourceError(error);
        }
        return knowledgeSourceCollection(providerAdmin, true);
      } finally {
        bytes?.fill(0);
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/publish',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourcePublishBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        requiredBodyTrue(request, 'approvedForPublication');
        try {
          await providerAdmin.publishKnowledgeSource(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          if (error instanceof LocalAlphaKnowledgeSourceCatalogError) {
            throw mapKnowledgeSourceError(error);
          }
          if (error instanceof LocalAlphaKnowledgeSourceRemoteAmbiguousError) {
            throw mapKnowledgeSourceLifecycleError(error);
          }
          if (
            error instanceof ProviderOperationError &&
            error.code === 'PROVIDER_CONFIGURATION_INVALID'
          ) {
            throw mapKnowledgeSourceError(error);
          }
          throw mapProviderTestError(error);
        }
        return knowledgeSourceCollection(providerAdmin, true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/knowledge-sources/:versionId/source',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        response: { ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source:
        Awaited<ReturnType<LocalAlphaProviderAdmin['knowledgeSourceMaterial']>> | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        try {
          source = await providerAdmin.knowledgeSourceMaterial(
            requiredKnowledgeSourceVersionId(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceSourceError(error);
        }
        reply.header(
          'content-disposition',
          `attachment; filename="knowledge-source.${knowledgeSourceExtension(source.mimeType)}"; filename*=UTF-8''${encodeRfc5987FileName(source.fileName)}`,
        );
        reply.header('x-content-type-options', 'nosniff');
        return reply.type(source.mimeType).send(Buffer.from(source.bytes));
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/admin/knowledge-sources/:versionId',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceDraftDeleteBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        requireKnowledgeSourceConfirmation(request, '永久删除知识资料草稿');
        try {
          await providerAdmin.deleteKnowledgeSourceDraft(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
          );
        } catch (error) {
          throw mapKnowledgeSourceLifecycleError(error);
        }
        return knowledgeSourceCollection(providerAdmin, true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/withdraw',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceWithdrawBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        requireKnowledgeSourceConfirmation(request, '撤回并清理知识资料');
        try {
          await providerAdmin.withdrawKnowledgeSource(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceLifecycleError(error);
        }
        return knowledgeSourceCollection(providerAdmin, true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/cleanup-retry',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceCleanupRetryBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        requireKnowledgeSourceConfirmation(request, '重试并清理知识资料');
        try {
          await providerAdmin.retryKnowledgeSourceCleanup(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceLifecycleError(error);
        }
        return knowledgeSourceCollection(providerAdmin, true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/sync-check',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceRevisionBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        try {
          await providerAdmin.checkKnowledgeSourceSync(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceSyncLifecycleError(error);
        }
        return knowledgeSourceCollection(providerAdmin, true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/rebuild',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceRebuildBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        requiredBodyTrue(request, 'approvedForRebuild');
        try {
          await providerAdmin.rebuildKnowledgeSource(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceSyncLifecycleError(error);
        }
        return knowledgeSourceCollection(providerAdmin, true);
      } finally {
        operation.dispose();
      }
    },
  );
}

function registerLocalAlphaConversationWorkspaceRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
): void {
  const workspace = requireConversationWorkspace(composition.turns);

  app.get(
    '/pilot/v1/private-conversations',
    {
      schema: {
        response: { 200: conversationListResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const conversations = await workspace.listConversations(
          { principal: session.principal, limit: 20 },
          operation.signal,
        );
        const summaries = [];
        for (const conversation of conversations) {
          operation.signal.throwIfAborted();
          const firstTurn = await workspace.getConversationFirstTurn(
            {
              principal: session.principal,
              conversationId: conversation.conversationId,
            },
            operation.signal,
          );
          if (firstTurn === undefined) throw new LocalPilotTurnPersistenceError();
          summaries.push(publicConversationSummary(conversation, firstTurn));
        }
        return { conversations: summaries };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/private-conversations',
    {
      schema: {
        body: strictObjectSchema(['text'], {
          text: { type: 'string', minLength: 1, maxLength: 16_000 },
          asq3Report: strictObjectSchema(['id', 'version'], {
            id: { type: 'string' },
            version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
          }),
          childResourceTarget: strictObjectSchema(['kind', 'resourceId', 'version'], {
            kind: { type: 'string', enum: ['toy', 'book'] },
            resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
            version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
          }),
        }),
        response: {
          200: workspaceTurnResponseSchema,
          201: workspaceTurnResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const text = requiredConversationText(request);
        const asq3Report = optionalConversationAsq3Report(request);
        const childResourceTarget = optionalConversationChildResourceTarget(request);
        const childResourceDisposition = childResourceTargetDisposition(text, childResourceTarget);
        const requestId = await derivePrivateRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const replay = await exactWorkspaceReplay(
          workspace,
          session.principal,
          requestId,
          requestId,
          text,
          operation.signal,
          asq3Report ?? null,
          childResourceTarget,
        );
        if (replay !== undefined) {
          return reply.status(200).send(publicWorkspaceTurn(replay, childResourceDisposition));
        }

        let bound: LocalRealTextAlphaBoundGenerationProvider;
        try {
          bound = await providerAdmin.bindSelectedGenerationProvider();
        } catch {
          throw new PilotApiError(
            503,
            'generation_provider_not_selected',
            'Generation provider is not selected',
          );
        }
        const storeInput: StoreLocalRealTextAlphaFirstInput &
          Readonly<{ childResourceTarget?: ConversationChildResourceTarget }> = {
          principal: session.principal,
          requestId,
          request: text,
          ...(asq3Report === undefined ? {} : { asq3Report }),
          ...(childResourceTarget === undefined ? {} : { childResourceTarget }),
        };
        const stored = await workspace.storeFirst(storeInput, bound, operation.signal);
        return reply
          .status(stored.replayed ? 200 : 201)
          .send(publicWorkspaceTurn(stored, childResourceDisposition));
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/private-conversations/:conversationId',
    {
      schema: {
        params: conversationIdParamsSchema,
        response: { 200: conversationDetailResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const conversationId = requiredConversationId(request);
        const detail = await workspace.getConversationDetail(
          { principal: session.principal, conversationId, limit: 50 },
          operation.signal,
        );
        if (detail === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        const firstTurn = await workspace.getConversationFirstTurn(
          { principal: session.principal, conversationId },
          operation.signal,
        );
        if (firstTurn === undefined) throw new LocalPilotTurnPersistenceError();
        return {
          conversation: publicConversationSummary(detail.conversation, firstTurn),
          turns: detail.turns.map((turn) => publicWorkspaceTurn({ ...turn, replayed: false })),
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/private-conversations/:conversationId/turns',
    {
      schema: {
        params: conversationIdParamsSchema,
        body: strictObjectSchema(['text'], {
          text: { type: 'string', minLength: 1, maxLength: 16_000 },
          childResourceTarget: strictObjectSchema(['kind', 'resourceId', 'version'], {
            kind: { type: 'string', enum: ['toy', 'book'] },
            resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
            version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
          }),
        }),
        response: {
          200: workspaceTurnResponseSchema,
          201: workspaceTurnResponseSchema,
          ...errorResponseSchemas,
        },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const conversationId = requiredConversationId(request);
        const text = requiredConversationText(request);
        const childResourceTarget = optionalConversationChildResourceTarget(request);
        const childResourceDisposition = childResourceTargetDisposition(text, childResourceTarget);
        const requestId = await derivePrivateRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const replay = await exactWorkspaceReplay(
          workspace,
          session.principal,
          conversationId,
          requestId,
          text,
          operation.signal,
          undefined,
          childResourceTarget,
        );
        if (replay !== undefined) {
          return reply.status(200).send(publicWorkspaceTurn(replay, childResourceDisposition));
        }

        const conversation = await workspace.getConversation(
          { principal: session.principal, conversationId },
          operation.signal,
        );
        if (conversation === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        if (
          !conversation.contextEligible ||
          conversation.providerId === 'legacy' ||
          conversation.providerConfigurationId === null
        ) {
          throw new PilotApiError(
            409,
            'conversation_read_only',
            'Conversation cannot be continued',
          );
        }
        let bound: LocalRealTextAlphaBoundGenerationProvider;
        try {
          bound = await providerAdmin.bindGenerationProvider({
            providerId: conversation.providerId,
            configurationId: conversation.providerConfigurationId,
            model: conversation.model,
          });
        } catch {
          throw new PilotApiError(
            409,
            'conversation_provider_unavailable',
            'Conversation provider configuration is unavailable',
          );
        }
        const storeInput: StoreLocalRealTextAlphaContinuationInput &
          Readonly<{ childResourceTarget?: ConversationChildResourceTarget }> = {
          principal: session.principal,
          conversationId,
          requestId,
          request: text,
          ...(childResourceTarget === undefined ? {} : { childResourceTarget }),
        };
        const stored = await workspace.storeContinuation(storeInput, bound, operation.signal);
        return reply
          .status(stored.replayed ? 200 : 201)
          .send(publicWorkspaceTurn(stored, childResourceDisposition));
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/private-conversations/:conversationId/turns/:requestId/feedback',
    {
      schema: {
        params: conversationTurnParamsSchema,
        body: turnFeedbackBodySchema,
        response: { 200: turnFeedbackResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const state = await workspace.setTurnFeedback(
          {
            principal: session.principal,
            conversationId: requiredConversationId(request),
            requestId: requiredWorkspaceRequestId(request),
            ...requiredTurnFeedback(request),
          },
          operation.signal,
        );
        if (state === undefined) {
          throw new PilotApiError(404, 'not_found', 'Resource not found');
        }
        return {
          conversationId: state.conversationId,
          requestId: state.requestId,
          feedback: state.feedback,
          feedbackReason: state.reason,
          feedbackAt: state.updatedAt,
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/private-conversations/:conversationId',
    {
      schema: {
        params: conversationIdParamsSchema,
        response: { 200: conversationDeleteResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const deleted = await workspace.deleteConversation(
          { principal: session.principal, conversationId: requiredConversationId(request) },
          operation.signal,
        );
        if (!deleted) throw new PilotApiError(404, 'not_found', 'Resource not found');
        return { deleted: true as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function requireConversationWorkspace(
  value: LocalPilotTurnRepositoryPort,
): LocalPilotConversationWorkspacePort {
  const candidate = value as Partial<LocalPilotConversationWorkspacePort>;
  if (
    typeof candidate.storeFirst !== 'function' ||
    typeof candidate.storeContinuation !== 'function' ||
    typeof candidate.listConversations !== 'function' ||
    typeof candidate.getConversation !== 'function' ||
    typeof candidate.getConversationFirstTurn !== 'function' ||
    typeof candidate.getConversationDetail !== 'function' ||
    typeof candidate.setTurnFeedback !== 'function' ||
    typeof candidate.deleteConversation !== 'function'
  ) {
    throw new TypeError('Local conversation workspace composition is invalid');
  }
  return candidate as LocalPilotConversationWorkspacePort;
}

async function derivePrivateRequestId(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<string> {
  try {
    signal.throwIfAborted();
    const requestId = await composition.requestIdDeriver.derive(principal, idempotencyKey);
    signal.throwIfAborted();
    if (!UUID_V7_PATTERN.test(requestId) || requestId === idempotencyKey) {
      throw new Error('invalid derived request id');
    }
    return requestId;
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

async function exactWorkspaceReplay(
  workspace: LocalPilotConversationWorkspacePort,
  principal: LocalPilotPrincipal,
  conversationId: string,
  requestId: string,
  requestText: string,
  signal: AbortSignal,
  expectedAsq3Report: LocalRealTextAlphaAsq3ReportBinding | null | undefined,
  expectedChildResourceTarget: ConversationChildResourceTarget | undefined,
): Promise<(LocalPilotTurn & Readonly<{ replayed: true }>) | undefined> {
  const existing = await workspace.findExact({ principal, requestId }, signal);
  signal.throwIfAborted();
  if (existing === undefined) return undefined;
  if (existing.replySource === 'legacy') {
    throw new LocalPilotConversationReplayConflictError();
  }
  if (existing.conversationId !== conversationId || existing.request !== requestText) {
    throw new LocalPilotTurnReplayConflictError();
  }
  if (
    expectedAsq3Report !== undefined &&
    (expectedAsq3Report === null
      ? existing.asq3ReportContext !== null
      : existing.asq3ReportContext === null ||
        existing.asq3ReportContext.reportId !== expectedAsq3Report.reportId ||
        existing.asq3ReportContext.version !== expectedAsq3Report.version)
  ) {
    throw new LocalPilotTurnReplayConflictError();
  }
  const inheritsPriorTurnContext =
    expectedChildResourceTarget === undefined &&
    isLocalRealTextAlphaTopicFreeContextualFollowUp(requestText) &&
    (existing.childResourceContext?.selectionOrigin === 'inherited_context' ||
      existing.childResourceContext?.selectionOrigin === undefined);
  if (!inheritsPriorTurnContext) {
    const expectedSelection = classifyLocalRealTextAlphaChildResourceSelection(
      requestText,
      expectedChildResourceTarget,
    );
    const actualContext = existing.childResourceContext;
    const actualContextMissing = actualContext === null || actualContext === undefined;
    const actualTarget = actualContext?.target ?? null;
    if (
      (expectedSelection.mode === 'none' && !actualContextMissing) ||
      (expectedSelection.mode === 'untargeted' &&
        (actualContextMissing || actualTarget !== null)) ||
      (expectedSelection.mode === 'exact' &&
        (actualContextMissing ||
          !sameConversationChildResourceTarget(expectedSelection.target, actualTarget)))
    ) {
      throw new LocalPilotTurnReplayConflictError();
    }
  }
  return Object.freeze({ ...existing, replayed: true as const });
}

function childResourceTargetDisposition(
  requestText: string,
  submittedTarget: ConversationChildResourceTarget | undefined,
): ConversationChildResourceTargetDisposition {
  if (submittedTarget === undefined) return 'none';
  return effectiveLocalRealTextAlphaChildResourceTarget(requestText, submittedTarget) === undefined
    ? 'ignored'
    : 'applied';
}

function sameConversationChildResourceTarget(
  left: ConversationChildResourceTarget,
  right: ConversationChildResourceTarget | null,
): boolean {
  return (
    right !== null &&
    left.kind === right.kind &&
    left.resourceId === right.resourceId &&
    left.version === right.version
  );
}

function publicConversationSummary(conversation: LocalPilotConversation, first: LocalPilotTurn) {
  if (
    first === undefined ||
    first.conversationId !== conversation.conversationId ||
    conversation.turnCount < 1
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const asq3ReportContext = publicAsq3ReportContext(first);
  return {
    conversationId: conversation.conversationId,
    title: conversationTitle(first.request),
    providerId: conversation.providerId,
    model: conversation.model,
    createdAt: conversation.createdAt,
    lastActivityAt: conversation.lastActivityAt,
    turnCount: conversation.turnCount,
    legacy: !conversation.contextEligible,
    asq3Report:
      asq3ReportContext === null
        ? null
        : { id: asq3ReportContext.id, version: asq3ReportContext.version },
    lastReplySource:
      conversation.lastReplySource === null
        ? null
        : publicStoredReplySource(conversation.lastReplySource),
  };
}

function conversationTitle(requestText: string): string {
  const normalized = requestText.replace(/\s+/gu, ' ').trim();
  const characters = Array.from(normalized);
  return characters.length <= 32 ? normalized : `${characters.slice(0, 32).join('')}…`;
}

function publicWorkspaceTurn(
  turn: LocalPilotTurn & Readonly<{ replayed: boolean }>,
  childResourceTargetDisposition?: ConversationChildResourceTargetDisposition,
) {
  const replySource = publicStoredReplySource(turn.replySource);
  const publicFailureCode =
    turn.providerFailureCode === undefined
      ? undefined
      : PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL[turn.providerFailureCode];
  return {
    conversationId: turn.conversationId,
    requestId: turn.requestId,
    request: turn.request,
    reply: turn.reply,
    replySource,
    childProfileVersionUsed: publicChildProfileVersionUsed(turn),
    asq3ReportContext: publicAsq3ReportContext(turn),
    healthExamContext: publicHealthExamContext(turn),
    growthJournalContext: publicGrowthJournalContext(turn),
    childResourceContext: publicChildResourceContext(turn),
    ...(childResourceTargetDisposition === undefined ? {} : { childResourceTargetDisposition }),
    ...(publicFailureCode === undefined ? {} : { providerFailureCode: publicFailureCode }),
    createdAt: turn.createdAt,
    replayed: turn.replayed,
    feedback: turn.feedback,
    feedbackReason: turn.feedbackReason,
    feedbackAt: turn.feedbackAt,
  };
}

type PublicGrowthJournalSource = Readonly<{
  journalId: string;
  version: number;
  observedOn: string;
  interestsCount: number;
  hasRoutineNotes: boolean;
}>;

type PublicGrowthJournalContext = Readonly<{
  status: 'retrieved' | 'no_match' | 'unavailable';
  disclosure: 'provider_context' | 'not_disclosed';
  sources: readonly PublicGrowthJournalSource[];
}>;

function publicGrowthJournalContext(turn: LocalPilotTurn): PublicGrowthJournalContext | null {
  const context: unknown = (turn as LocalPilotTurn & Readonly<{ growthJournalContext?: unknown }>)
    .growthJournalContext;
  if (context === undefined || context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    !Object.hasOwn(context, 'status') ||
    !Object.hasOwn(context, 'usedForGeneration') ||
    !Object.hasOwn(context, 'sources')
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const candidate = context as Readonly<Record<string, unknown>>;
  if (
    !['retrieved', 'no_match', 'unavailable'].includes(String(candidate['status'])) ||
    typeof candidate['usedForGeneration'] !== 'boolean' ||
    !Array.isArray(candidate['sources']) ||
    candidate['sources'].length > 5 ||
    (candidate['status'] === 'retrieved'
      ? candidate['sources'].length < 1
      : candidate['sources'].length !== 0 || candidate['usedForGeneration'])
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const journalIds = new Set<string>();
  const sources = candidate['sources'].map((source: unknown): PublicGrowthJournalSource => {
    if (
      typeof source !== 'object' ||
      source === null ||
      !Object.hasOwn(source, 'journalId') ||
      !Object.hasOwn(source, 'version') ||
      !Object.hasOwn(source, 'observedOn') ||
      !Object.hasOwn(source, 'interestsCount') ||
      !Object.hasOwn(source, 'hasRoutineNotes')
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const value = source as Readonly<Record<string, unknown>>;
    if (
      typeof value['journalId'] !== 'string' ||
      !UUID_V7_PATTERN.test(value['journalId']) ||
      journalIds.has(value['journalId']) ||
      !Number.isSafeInteger(value['version']) ||
      (value['version'] as number) < 1 ||
      (value['version'] as number) > 2_147_483_647 ||
      typeof value['observedOn'] !== 'string' ||
      !isCanonicalCalendarDate(value['observedOn']) ||
      !Number.isSafeInteger(value['interestsCount']) ||
      (value['interestsCount'] as number) < 0 ||
      (value['interestsCount'] as number) > 12 ||
      typeof value['hasRoutineNotes'] !== 'boolean'
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    journalIds.add(value['journalId']);
    return Object.freeze({
      journalId: value['journalId'],
      version: value['version'] as number,
      observedOn: value['observedOn'],
      interestsCount: value['interestsCount'] as number,
      hasRoutineNotes: value['hasRoutineNotes'],
    });
  });
  return Object.freeze({
    status: candidate['status'] as PublicGrowthJournalContext['status'],
    disclosure: candidate['usedForGeneration'] ? 'provider_context' : 'not_disclosed',
    sources: Object.freeze(sources),
  });
}

function publicChildResourceContext(turn: LocalPilotTurn): Readonly<{
  intent:
    | 'toy_progress'
    | 'book_reading'
    | 'book_comprehension'
    | 'mixed_progress'
    | 'toy_inventory'
    | 'book_inventory'
    | 'mixed_inventory';
  status: 'retrieved' | 'no_match' | 'unavailable';
  disclosure: 'provider_context' | 'not_disclosed';
  sources: readonly Readonly<{
    kind: 'toy' | 'book';
    resourceId: string;
    version: number;
    label: string;
    events: readonly Readonly<{ eventId: string; version: number; occurredOn: string }>[];
  }>[];
}> | null {
  const context = turn.childResourceContext ?? null;
  if (context === null) return null;
  const inventoryIntent =
    context.intent === 'toy_inventory' ||
    context.intent === 'book_inventory' ||
    context.intent === 'mixed_inventory';
  if (
    ![
      'toy_progress',
      'book_reading',
      'book_comprehension',
      'mixed_progress',
      'toy_inventory',
      'book_inventory',
      'mixed_inventory',
    ].includes(context.intent) ||
    !['retrieved', 'no_match', 'unavailable'].includes(context.status) ||
    typeof context.usedForGeneration !== 'boolean' ||
    (inventoryIntent && context.usedForGeneration) ||
    !Array.isArray(context.sources) ||
    context.sources.length > 5 ||
    (context.status === 'retrieved' ? context.sources.length < 1 : context.sources.length !== 0)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const resourceIds = new Set<string>();
  const eventIds = new Set<string>();
  let eventCount = 0;
  const sources = context.sources.map((source: LocalPilotTurnChildResourceSource) => {
    if (
      (source.kind !== 'toy' && source.kind !== 'book') ||
      !UUID_V7_PATTERN.test(source.resourceId) ||
      !Number.isSafeInteger(source.version) ||
      source.version < 1 ||
      source.version > 2_147_483_647 ||
      typeof source.label !== 'string' ||
      source.label.length < 1 ||
      Array.from(source.label).length > 512 ||
      !Array.isArray(source.events) ||
      (inventoryIntent && source.events.length !== 0)
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const resourceKey = `${source.kind}:${source.resourceId}`;
    if (resourceIds.has(resourceKey)) throw new LocalPilotTurnPersistenceError();
    resourceIds.add(resourceKey);
    const events = source.events.map(
      (event: Readonly<{ eventId: string; version: number; occurredOn: string }>) => {
        eventCount += 1;
        const eventKey = `${source.kind}:${event.eventId}`;
        if (
          eventCount > 5 ||
          eventIds.has(eventKey) ||
          !UUID_V7_PATTERN.test(event.eventId) ||
          !Number.isSafeInteger(event.version) ||
          event.version < 1 ||
          event.version > 2_147_483_647 ||
          !isCanonicalCalendarDate(event.occurredOn)
        ) {
          throw new LocalPilotTurnPersistenceError();
        }
        eventIds.add(eventKey);
        return Object.freeze({
          eventId: event.eventId,
          version: event.version,
          occurredOn: event.occurredOn,
        });
      },
    );
    return Object.freeze({
      kind: source.kind,
      resourceId: source.resourceId,
      version: source.version,
      label: source.label,
      events: Object.freeze(events),
    });
  });
  return Object.freeze({
    intent: context.intent,
    status: context.status,
    disclosure:
      !inventoryIntent && context.usedForGeneration
        ? ('provider_context' as const)
        : ('not_disclosed' as const),
    sources: Object.freeze(sources),
  });
}

function publicAsq3ReportContext(turn: LocalPilotTurn): Readonly<{
  id: string;
  version: number;
  disclosure: 'disclosed' | 'not_disclosed';
}> | null {
  const context = turn.asq3ReportContext;
  if (context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    typeof context.reportId !== 'string' ||
    !UUID_V7_PATTERN.test(context.reportId) ||
    !Number.isSafeInteger(context.version) ||
    context.version < 1 ||
    typeof context.usedForGeneration !== 'boolean'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: context.reportId,
    version: context.version,
    disclosure: context.usedForGeneration ? 'disclosed' : 'not_disclosed',
  });
}

function publicHealthExamContext(turn: LocalPilotTurn): Readonly<{
  id: string;
  version: number;
  disclosure: 'disclosed' | 'not_disclosed';
}> | null {
  const context = turn.healthExamContext;
  if (context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    typeof context.examId !== 'string' ||
    !UUID_V7_PATTERN.test(context.examId) ||
    !Number.isSafeInteger(context.version) ||
    context.version < 1 ||
    typeof context.usedForGeneration !== 'boolean'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: context.examId,
    version: context.version,
    disclosure: context.usedForGeneration ? 'disclosed' : 'not_disclosed',
  });
}

function publicChildProfileVersionUsed(turn: LocalPilotTurn): number | null {
  const candidate: unknown = (
    turn as LocalPilotTurn & Readonly<{ childProfileVersionUsed?: unknown }>
  ).childProfileVersionUsed;
  if (candidate === null) return null;
  if (Number.isSafeInteger(candidate) && (candidate as number) > 0) return candidate as number;
  throw new LocalPilotTurnPersistenceError();
}

function publicStoredReplySource(
  source: LocalPilotTurn['replySource'],
): LocalRealTextAlphaReplySource {
  return source === 'legacy' ? 'legacy_unknown' : source;
}

function requiredConversationId(request: FastifyRequest): string {
  const value = requestParameter(request, 'conversationId');
  if (!UUID_V7_PATTERN.test(value)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return value;
}

function requiredWorkspaceRequestId(request: FastifyRequest): string {
  const value = requestParameter(request, 'requestId');
  if (!UUID_V7_PATTERN.test(value)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return value;
}

function requiredTurnFeedback(
  request: FastifyRequest,
): Pick<SetLocalPilotTurnFeedbackInput, 'feedback' | 'reason'> {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  const feedback = body['feedback'];
  const reason = body['reason'];
  const validReason =
    reason === null ||
    reason === 'incorrect' ||
    reason === 'not_relevant' ||
    reason === 'unclear' ||
    reason === 'too_generic' ||
    reason === 'unsafe' ||
    reason === 'other';
  if (
    !validReason ||
    !(
      (feedback === null && reason === null) ||
      (feedback === 'helpful' && reason === null) ||
      feedback === 'not_helpful'
    )
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ feedback, reason });
}

async function requireActiveAlphaMember(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  await requireActiveAlphaPrincipal(composition, session.principal, signal);
}

async function requireActiveAlphaPrincipal(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  signal: AbortSignal,
): Promise<void> {
  if (
    principal.householdId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId ||
    (principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId &&
      principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId)
  ) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  try {
    signal.throwIfAborted();
    if (!(await composition.runtimeDatabase.turns.hasActiveAuthority(principal, signal))) {
      throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
    }
    signal.throwIfAborted();
  } catch (error) {
    if (error instanceof PilotApiError) throw error;
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function requiredLocalIdentity(request: FastifyRequest): 'husband' | 'wife' {
  const identity = requiredBodyString(request, 'identity', 4, 7);
  if (identity !== 'husband' && identity !== 'wife') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return identity;
}

function localIdentityPrincipal(identity: 'husband' | 'wife'): LocalPilotPrincipal {
  return Object.freeze({
    householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
    memberId:
      identity === 'husband'
        ? LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
        : LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId,
  });
}

function issueLocalPilotSession(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  signal: AbortSignal,
): LocalPilotIssuedSession {
  try {
    signal.throwIfAborted();
    const normalizedPrincipal = validPrincipal(principal);
    const issued = validIssuedSession(
      composition.sessionCodec.issue(normalizedPrincipal),
      normalizedPrincipal,
      composition.sessionCodec,
    );
    signal.throwIfAborted();
    return issued;
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

async function requireProviderAdministrator(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  await requireActiveAlphaMember(composition, session, signal);
  if (!isProviderAdministrator(session.principal)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

function isProviderAdministrator(principal: LocalPilotPrincipal): boolean {
  return (
    principal.householdId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId &&
    principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
  );
}

function isChildProfileConfirmer(principal: LocalPilotPrincipal): boolean {
  return (
    principal.householdId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId &&
    principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId
  );
}

function requiredProviderId(request: FastifyRequest): LocalAlphaGenerationProvider {
  return validLocalAlphaProviderId(requestParameter(request, 'providerId'));
}

function requiredBodyProviderId(
  request: FastifyRequest,
  key: string,
): LocalAlphaGenerationProvider {
  return validLocalAlphaProviderId(requiredBodyString(request, key, 3, 16));
}

function validLocalAlphaProviderId(value: string): LocalAlphaGenerationProvider {
  if (!LOCAL_ALPHA_GENERATION_PROVIDERS.includes(value as LocalAlphaGenerationProvider)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as LocalAlphaGenerationProvider;
}

function requiredBodyDocumentParser(
  request: FastifyRequest,
  key: string,
): LocalAlphaDocumentParser {
  const value = requiredBodyString(request, key, 8, 32);
  if (!LOCAL_ALPHA_DOCUMENT_PARSERS.includes(value as LocalAlphaDocumentParser)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as LocalAlphaDocumentParser;
}

function requiredProviderRetention(request: FastifyRequest): 'none' | 'contractual' {
  const value = requiredBodyString(request, 'retention', 4, 11);
  if (value !== 'none' && value !== 'contractual') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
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

function requiredRecordString(
  record: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): string {
  const value = record[key];
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.length < minimum ||
    value.length > maximum
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

function optionalRecordString(
  record: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): string | undefined {
  if (!Object.hasOwn(record, key)) return undefined;
  return requiredRecordString(record, key, minimum, maximum);
}

function requiredBodyTrue(request: FastifyRequest, key: string): true {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if ((request.body as Record<string, unknown>)[key] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return true;
}

function requiredResourceId(request: FastifyRequest, key: string): string {
  const id = requestParameter(request, key);
  if (!UUID_V7_PATTERN.test(id)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return id;
}

function requiredReviewInboxQuery(
  request: FastifyRequest,
): Readonly<{ cursor?: string; limit: number }> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const query = request.query as Record<string, unknown>;
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(cursor === undefined ? {} : { cursor }),
    limit: limit === undefined ? 50 : (limit as number),
  });
}

function requiredResourceListQuery(
  request: FastifyRequest,
): Readonly<{ status?: 'active' | 'archived'; cursor?: string; limit?: number }> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  // Fastify/Ajv has already enforced the route's closed query schema. Its
  // query parser may expose validated values through a parser-specific
  // prototype, so read only the three schema-owned names instead of applying
  // the stricter plain-body object identity check.
  const query = request.query as Record<string, unknown>;
  const status = query['status'];
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (status !== undefined && status !== 'active' && status !== 'archived') ||
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(status === undefined ? {} : { status }),
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit: limit as number }),
  });
}

function requiredChildGrowthJournalListQuery(request: FastifyRequest): Readonly<{
  status?: 'active' | 'archived';
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const query = request.query as Record<string, unknown>;
  const status = query['status'];
  const from = query['from'];
  const to = query['to'];
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (status !== undefined && status !== 'active' && status !== 'archived' && status !== 'all') ||
    (from !== undefined && (typeof from !== 'string' || !isCanonicalCalendarDate(from))) ||
    (to !== undefined && (typeof to !== 'string' || !isCanonicalCalendarDate(to))) ||
    (typeof from === 'string' && typeof to === 'string' && from > to) ||
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(status === 'all' ? {} : { status: status ?? ('active' as const) }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit: limit as number }),
  });
}

function requiredEventListQuery(
  request: FastifyRequest,
): Readonly<{ cursor?: string; limit?: number }> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const query = request.query as Record<string, unknown>;
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit: limit as number }),
  });
}

function requiredCreateToy(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; toy: LocalPilotToyData }> {
  const body = requiredExactBody(request, ['idempotencyKey', 'toy']);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    toy: body['toy'] as LocalPilotToyData,
  });
}

function requiredCreateChildGrowthJournal(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; journal: LocalPilotChildGrowthJournalData }> {
  const body = requiredExactBody(request, ['idempotencyKey', 'journal']);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    journal: body['journal'] as LocalPilotChildGrowthJournalData,
  });
}

function requiredUpdateChildGrowthJournal(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; journal: LocalPilotChildGrowthJournalData }> {
  const body = requiredExactBody(request, ['expectedVersion', 'journal']);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    journal: body['journal'] as LocalPilotChildGrowthJournalData,
  });
}

function requiredUpdateToy(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; toy: LocalPilotToyData }> {
  const body = requiredExactBody(request, ['expectedVersion', 'toy']);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    toy: body['toy'] as LocalPilotToyData,
  });
}

function requiredCreateBook(
  request: FastifyRequest,
): Readonly<{ idempotencyKey: string; book: LocalPilotBookData }> {
  const body = requiredExactBody(request, ['idempotencyKey', 'book']);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    book: body['book'] as LocalPilotBookData,
  });
}

function requiredUpdateBook(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; book: LocalPilotBookData }> {
  const body = requiredExactBody(request, ['expectedVersion', 'book']);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    book: body['book'] as LocalPilotBookData,
  });
}

function requiredNestedCreate<T>(
  request: FastifyRequest,
  dataKey: string,
): Readonly<{ idempotencyKey: string; data: T }> {
  const body = requiredExactBody(request, ['idempotencyKey', dataKey]);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    data: body[dataKey] as T,
  });
}

function requiredNestedUpdate<T>(
  request: FastifyRequest,
  dataKey: string,
): Readonly<{ expectedVersion: number; data: T }> {
  const body = requiredExactBody(request, ['expectedVersion', dataKey]);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    data: body[dataKey] as T,
  });
}

function requiredExactBody(
  request: FastifyRequest,
  keys: readonly string[],
): Record<string, unknown> {
  try {
    return exactPlainDataRecord(request.body, keys);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
}

function requiredMatchingBodyIdempotencyKey(
  request: FastifyRequest,
  body: Record<string, unknown>,
): string {
  const headerKey = requiredCanonicalIdempotencyKey(request);
  if (body['idempotencyKey'] !== headerKey) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return headerKey;
}

function optionalBodyString(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): string | undefined {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  if (!Object.hasOwn(body, key)) return undefined;
  const value = body[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

function requiredKnowledgeSourceVersionId(request: FastifyRequest): string {
  const value = requestParameter(request, 'versionId');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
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

function requiredKnowledgeSourceMetadataPreview(request: FastifyRequest): Readonly<{
  source: Readonly<{
    fileName: string;
    mimeType: LocalAlphaKnowledgeMimeType;
    bytes: Uint8Array;
  }>;
  semanticAnalysisConsent: boolean;
}> {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  const source = body['source'];
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  if (
    body['approvedForKnowledge'] !== true ||
    typeof body['semanticAnalysisConsent'] !== 'boolean'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    source: decodeKnowledgeSourceFile(source as Record<string, unknown>),
    semanticAnalysisConsent: body['semanticAnalysisConsent'],
  });
}

function decodeKnowledgeSourceFile(source: Record<string, unknown>): Readonly<{
  fileName: string;
  mimeType: LocalAlphaKnowledgeMimeType;
  bytes: Uint8Array;
}> {
  const fileName = requiredNestedString(source, 'fileName', 1, 255);
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  if (
    typeof mimeType !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES.includes(mimeType as LocalAlphaKnowledgeMimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 1 ||
    dataBase64.length > LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH ||
    dataBase64.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(dataBase64)
  ) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const decoded = Buffer.from(dataBase64, 'base64');
  if (
    decoded.byteLength < 1 ||
    decoded.byteLength > MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES ||
    decoded.toString('base64') !== dataBase64
  ) {
    decoded.fill(0);
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const bytes = Uint8Array.from(decoded);
  decoded.fill(0);
  return Object.freeze({
    fileName,
    mimeType: mimeType as LocalAlphaKnowledgeMimeType,
    bytes,
  });
}

function requiredKnowledgeSourceDraft(
  request: FastifyRequest,
): CreateLocalAlphaKnowledgeSourceDraftInput {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  const source = body['source'];
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const sourceRecord = source as Record<string, unknown>;
  const sourceType = body['sourceType'];
  const mimeType = sourceRecord['mimeType'];
  const dataBase64 = sourceRecord['dataBase64'];
  if (
    typeof sourceType !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES.includes(sourceType as LocalAlphaKnowledgeSourceType) ||
    typeof mimeType !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES.includes(mimeType as LocalAlphaKnowledgeMimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 1 ||
    dataBase64.length > LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH ||
    dataBase64.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(dataBase64)
  ) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const sourceKey = requiredBodyString(request, 'sourceKey', 1, 64);
  const title = requiredBodyString(request, 'title', 1, 512);
  const versionLabel = requiredBodyString(request, 'versionLabel', 1, 128);
  const publisher = requiredBodyString(request, 'publisher', 1, 256);
  const documentNumber = optionalBodyString(request, 'documentNumber', 1, 128);
  const publishedOn = optionalBodyString(request, 'publishedOn', 10, 10);
  const effectiveOn = optionalBodyString(request, 'effectiveOn', 10, 10);
  const sourceUrl = optionalBodyString(request, 'sourceUrl', 1, 2_048);
  const fileName = requiredNestedString(sourceRecord, 'fileName', 1, 255);
  requiredBodyTrue(request, 'approvedForKnowledge');
  const decoded = Buffer.from(dataBase64, 'base64');
  if (
    decoded.byteLength < 1 ||
    decoded.byteLength > MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES ||
    decoded.toString('base64') !== dataBase64
  ) {
    decoded.fill(0);
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const bytes = Uint8Array.from(decoded);
  decoded.fill(0);
  return Object.freeze({
    sourceKey,
    sourceType: sourceType as LocalAlphaKnowledgeSourceType,
    title,
    versionLabel,
    publisher,
    ...(documentNumber === undefined ? {} : { documentNumber }),
    ...(publishedOn === undefined ? {} : { publishedOn }),
    ...(effectiveOn === undefined ? {} : { effectiveOn }),
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    fileName,
    mimeType: mimeType as LocalAlphaKnowledgeMimeType,
    bytes,
    approvedForKnowledge: true,
  });
}

function requiredKnowledgeSourceRevision(request: FastifyRequest): number {
  return requiredBodyInteger(request, 'expectedRevision', 1, 2_147_483_647);
}

function requireKnowledgeSourceConfirmation(request: FastifyRequest, expected: string): void {
  if (requiredBodyString(request, 'confirmation', expected.length, expected.length) !== expected) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
}

function knowledgeSourceExtension(mimeType: LocalAlphaKnowledgeMimeType): 'pdf' | 'md' | 'txt' {
  return mimeType === 'application/pdf' ? 'pdf' : mimeType === 'text/markdown' ? 'md' : 'txt';
}

function requiredNestedString(
  record: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  return value;
}

function knowledgeSourceCollection(
  providerAdmin: LocalAlphaProviderAdmin,
  canManage: boolean,
): Readonly<Record<string, unknown>> {
  const engine = providerAdmin.publicKnowledgeState(canManage);
  const sources = providerAdmin.publicKnowledgeSources();
  return Object.freeze({
    canManage,
    engineConfigured: engine.configured,
    publishSupported: engine.configured && engine.engineId === 'anythingllm',
    managedRetrievalEnforced: providerAdmin.managedKnowledgeRetrievalEnforced(),
    sources,
  });
}

function mapKnowledgeSourceError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceCatalogError) {
    if (error.reason === 'duplicate_version') {
      return new PilotApiError(
        409,
        'knowledge_source_version_exists',
        'Knowledge source version already exists',
      );
    }
    if (error.reason === 'not_found') {
      return new PilotApiError(404, 'not_found', 'Resource not found');
    }
    if (error.reason === 'stale_revision') {
      return new PilotApiError(
        409,
        'knowledge_source_version_conflict',
        'Knowledge source changed; reload before continuing',
      );
    }
    if (error.reason === 'not_allowed') {
      return new PilotApiError(
        409,
        'knowledge_source_action_invalid',
        'Knowledge source action is no longer available',
      );
    }
    return new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  if (error instanceof ProviderOperationError && error.code === 'PROVIDER_CONFIGURATION_INVALID') {
    return new PilotApiError(
      400,
      'knowledge_source_target_invalid',
      'Knowledge source publication target is invalid',
    );
  }
  return new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
}

function mapKnowledgeSourceLifecycleError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceRemoteAmbiguousError) {
    return new PilotApiError(
      409,
      'knowledge_source_remote_ambiguous',
      'Managed knowledge document identity is ambiguous',
    );
  }
  if (error instanceof LocalAlphaKnowledgeSourceExternalIncompleteError) {
    return new PilotApiError(
      503,
      'knowledge_source_cleanup_incomplete',
      'Knowledge source is safe locally, but external synchronization is incomplete',
    );
  }
  return mapKnowledgeSourceError(error);
}

function mapKnowledgeSourceSyncLifecycleError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceRemoteAmbiguousError) {
    return new PilotApiError(
      409,
      'knowledge_source_remote_ambiguous',
      'Managed knowledge document identity is ambiguous',
    );
  }
  if (error instanceof LocalAlphaKnowledgeSourceExternalIncompleteError) {
    return new PilotApiError(
      503,
      'knowledge_source_sync_incomplete',
      'Knowledge source synchronization could not be confirmed',
    );
  }
  return mapKnowledgeSourceError(error);
}

function mapKnowledgeSourceSourceError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceCatalogError && error.reason === 'not_allowed') {
    return new PilotApiError(
      409,
      'knowledge_source_source_unavailable',
      'Knowledge source original is unavailable',
    );
  }
  return mapKnowledgeSourceError(error);
}

function mapProviderConfigurationError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeTargetInUseError) {
    return new PilotApiError(
      409,
      'knowledge_source_target_in_use',
      'Knowledge engine target is bound to managed knowledge sources',
    );
  }
  if (error instanceof ProviderOperationError && error.code === 'PROVIDER_CONFIGURATION_INVALID') {
    return new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
}

/**
 * Converts provider diagnostics into a small, stable local vocabulary. Never
 * reuse an upstream message here: it can contain request bodies, credentials,
 * provider request IDs, or other details that do not belong in the browser.
 */
function mapCatalogLookupError(error: unknown): PilotApiError {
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

function mapProviderTestError(error: unknown): PilotApiError {
  if (!(error instanceof ProviderOperationError)) {
    return new PilotApiError(502, 'provider_upstream_error', 'Provider connection test failed');
  }
  switch (error.code) {
    case 'PROVIDER_AUTHENTICATION_FAILED':
      return new PilotApiError(
        400,
        'provider_authentication_failed',
        'Provider authentication failed',
      );
    case 'PROVIDER_RATE_LIMITED':
      return new PilotApiError(429, 'provider_rate_limited', 'Provider rate limit exceeded');
    case 'PROVIDER_TIMEOUT':
      return new PilotApiError(504, 'provider_timeout', 'Provider connection test timed out');
    case 'PROVIDER_CONFIGURATION_INVALID':
    case 'PROVIDER_REGION_NOT_APPROVED':
      return new PilotApiError(
        400,
        'provider_configuration_invalid',
        'Provider configuration is invalid',
      );
    case 'PROVIDER_INVALID_OUTPUT':
      return new PilotApiError(
        502,
        'provider_response_invalid',
        'Provider returned an invalid response',
      );
    default:
      return new PilotApiError(502, 'provider_upstream_error', 'Provider connection test failed');
  }
}

function mapAsq3OcrError(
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
  switch (error.code) {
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

class PilotApiError extends Error {
  constructor(
    readonly statusCode: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503 | 504,
    readonly code: string,
    readonly safeMessage: string,
  ) {
    super(code);
    this.name = 'PilotApiError';
  }
}

function mapError(error: unknown): Readonly<{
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

function requireExactTransportBoundary(
  request: FastifyRequest,
  expectedHost: string,
  expectedOrigin: string,
  realTextAlpha: boolean,
): void {
  if (!hasExactSingleRawHeader(request, 'host', expectedHost)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  const webResource = realTextAlpha
    ? localRealTextAlphaWebResource(request.method, request.url)
    : undefined;
  if (webResource !== undefined) {
    requireExactWebTransportBoundary(request, webResource);
    return;
  }
  if (
    !hasExactSingleRawHeader(request, 'sec-fetch-site', 'same-origin') ||
    !hasExactSingleRawHeader(request, 'sec-fetch-mode', 'cors') ||
    !hasExactSingleRawHeader(request, 'sec-fetch-dest', 'empty')
  ) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  const origins = rawHeaderValues(request, 'origin');
  if (
    request.method === 'POST' ||
    request.method === 'PUT' ||
    request.method === 'PATCH' ||
    request.method === 'DELETE'
  ) {
    if (origins.length !== 1 || origins[0] !== expectedOrigin) {
      throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    }
  } else if (origins.length > 1 || (origins.length === 1 && origins[0] !== expectedOrigin)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

function requireExactWebTransportBoundary(
  request: FastifyRequest,
  resource: LocalRealTextAlphaWebResource,
): void {
  if (
    !isExactLocalRealTextAlphaWebFetch(resource, {
      origins: rawHeaderValues(request, 'origin'),
      sites: rawHeaderValues(request, 'sec-fetch-site'),
      modes: rawHeaderValues(request, 'sec-fetch-mode'),
      destinations: rawHeaderValues(request, 'sec-fetch-dest'),
    })
  ) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

function setSessionCookie(reply: FastifyReply, issued: LocalPilotIssuedSession): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE_NAME}=${issued.sessionToken}; Path=/; Expires=${new Date(issued.expiresAt).toUTCString()}; HttpOnly; Secure; SameSite=Strict`,
  );
}

function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
  );
}

function hasExactSingleRawHeader(request: FastifyRequest, name: string, value: string): boolean {
  const values = rawHeaderValues(request, name);
  return values.length === 1 && values[0] === value;
}

function rawHeaderValues(request: FastifyRequest, name: string): string[] {
  const values: string[] = [];
  const raw = request.raw.rawHeaders;
  for (let index = 0; index < raw.length; index += 2) {
    if (raw[index]?.toLowerCase() === name) values.push(raw[index + 1] ?? '');
  }
  return values;
}

function requireSession(
  request: FastifyRequest,
  codec: LocalPilotSessionCodec,
): LocalPilotAuthenticatedSession {
  const cookieHeaders = rawHeaderValues(request, 'cookie');
  if (cookieHeaders.length !== 1 || (cookieHeaders[0]?.length ?? 0) > 8_192) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  const matches = (cookieHeaders[0] ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (matches.length !== 1) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  const token = matches[0]?.slice(SESSION_COOKIE_NAME.length + 1) ?? '';
  let session: LocalPilotAuthenticatedSession | undefined;
  try {
    session = codec.authenticate(token);
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (session === undefined) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  return validAuthenticatedSession(session);
}

function requireCsrf(
  request: FastifyRequest,
  codec: LocalPilotSessionCodec,
  session: LocalPilotAuthenticatedSession,
): void {
  const values = rawHeaderValues(request, 'x-csrf-token');
  if (values.length !== 1) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  let valid = false;
  try {
    valid = codec.matchesCsrf(session, values[0] ?? '');
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (!valid) throw new PilotApiError(403, 'forbidden', 'Request forbidden');
}

function requireSyntheticPrincipal(principal: LocalPilotPrincipal, syntheticHttps: boolean): void {
  if (syntheticHttps && !isExactLocalPilotSyntheticPrincipal(principal)) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
}

function requiredCanonicalIdempotencyKey(request: FastifyRequest): string {
  const values = rawHeaderValues(request, 'idempotency-key');
  const value = values[0];
  if (values.length !== 1 || value === undefined || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(value, 'base64url');
  try {
    if (decoded.byteLength !== 32 || decoded.toString('base64url') !== value) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
  } finally {
    decoded.fill(0);
  }
  return value;
}

async function deriveLocalPilotRequestId(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<string> {
  let requestId: string;
  try {
    signal.throwIfAborted();
    requestId = await composition.requestIdDeriver.derive(principal, idempotencyKey);
    signal.throwIfAborted();
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (!UUID_V7_PATTERN.test(requestId) || requestId === idempotencyKey) {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  return requestId;
}

function requiredBodyString(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): string {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

function requiredConversationText(request: FastifyRequest): string {
  const normalized = requiredBodyString(request, 'text', 1, 16_000).trim();
  if (normalized.length < 1) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return normalized;
}

function optionalConversationAsq3Report(
  request: FastifyRequest,
): LocalRealTextAlphaAsq3ReportBinding | undefined {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  if (!Object.hasOwn(body, 'asq3Report')) return undefined;
  const selected = exactAsq3RequestRecord(body['asq3Report'], ['id', 'version']);
  const reportId = selected['id'];
  const version = selected['version'];
  if (
    typeof reportId !== 'string' ||
    !UUID_V7_PATTERN.test(reportId) ||
    !Number.isSafeInteger(version) ||
    (version as number) < 1 ||
    (version as number) > 2_147_483_647
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ reportId, version: version as number });
}

function optionalConversationChildResourceTarget(
  request: FastifyRequest,
): ConversationChildResourceTarget | undefined {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  if (!Object.hasOwn(body, 'childResourceTarget')) return undefined;
  let target: Record<string, unknown>;
  try {
    target = exactPlainDataRecord(body['childResourceTarget'], ['kind', 'resourceId', 'version']);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const kind = target['kind'];
  const resourceId = target['resourceId'];
  const version = target['version'];
  if (
    (kind !== 'toy' && kind !== 'book') ||
    typeof resourceId !== 'string' ||
    !UUID_V7_PATTERN.test(resourceId) ||
    !Number.isSafeInteger(version) ||
    (version as number) < 1 ||
    (version as number) > 2_147_483_647
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ kind, resourceId, version: version as number });
}

function requiredBodyInteger(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as number;
}

function requiredBodyBoolean(request: FastifyRequest, key: string, expected: boolean): boolean {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (value !== expected) throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  return value;
}

function requiredChildProfileDraft(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; profile: LocalPilotChildProfileCompleteData }> {
  const expectedVersion = requiredBodyInteger(request, 'expectedVersion', 0, 2_147_483_647);
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const profile = (request.body as Record<string, unknown>)['profile'];
  const candidate = exactPlainDataRecord(profile, [
    'nickname',
    'birthDate',
    'observedAt',
    'interests',
    'routineNotes',
  ]);
  const nickname = candidate['nickname'];
  const birthDate = candidate['birthDate'];
  const observedAt = candidate['observedAt'];
  const interests = candidate['interests'];
  const routineNotes = candidate['routineNotes'];
  const normalizedInterests = Array.isArray(interests)
    ? interests.filter((value): value is string => typeof value === 'string')
    : [];
  if (
    typeof nickname !== 'string' ||
    typeof birthDate !== 'string' ||
    typeof observedAt !== 'string' ||
    !Array.isArray(interests) ||
    normalizedInterests.length !== interests.length ||
    typeof routineNotes !== 'string'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    expectedVersion,
    profile: Object.freeze({
      nickname,
      birthDate,
      observedAt,
      interests: Object.freeze(normalizedInterests),
      routineNotes,
    }),
  });
}

function requiredChildProfileIdentityDraft(request: FastifyRequest): Readonly<{
  expectedVersion: number;
  identity: Readonly<{ nickname: string; birthDate: string }>;
}> {
  const expectedVersion = requiredBodyInteger(request, 'expectedVersion', 0, 2_147_483_647);
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  let identity: Record<string, unknown>;
  try {
    identity = exactPlainDataRecord((request.body as Record<string, unknown>)['identity'], [
      'nickname',
      'birthDate',
    ]);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if (typeof identity['nickname'] !== 'string' || typeof identity['birthDate'] !== 'string') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    expectedVersion,
    identity: Object.freeze({
      nickname: identity['nickname'],
      birthDate: identity['birthDate'],
    }),
  });
}

function requiredChildProfileObservationDraft(request: FastifyRequest): Readonly<{
  expectedVersion: number;
  observation: Readonly<{
    observedAt: string;
    interests: readonly string[];
    routineNotes: string;
  }>;
}> {
  const expectedVersion = requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647);
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  let observation: Record<string, unknown>;
  try {
    observation = exactPlainDataRecord((request.body as Record<string, unknown>)['observation'], [
      'observedAt',
      'interests',
      'routineNotes',
    ]);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const interests = observation['interests'];
  const normalizedInterests = Array.isArray(interests)
    ? interests.filter((value): value is string => typeof value === 'string')
    : [];
  if (
    typeof observation['observedAt'] !== 'string' ||
    !Array.isArray(interests) ||
    normalizedInterests.length !== interests.length ||
    typeof observation['routineNotes'] !== 'string'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    expectedVersion,
    observation: Object.freeze({
      observedAt: observation['observedAt'],
      interests: Object.freeze(normalizedInterests),
      routineNotes: observation['routineNotes'],
    }),
  });
}

function requiredAsq3ReportId(request: FastifyRequest): string {
  const reportId = requestParameter(request, 'id');
  if (!UUID_V7_PATTERN.test(reportId)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return reportId;
}

function requiredAsq3OcrPreview(request: FastifyRequest): Readonly<{
  source: Readonly<{
    mimeType: (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number];
    bytes: Uint8Array;
  }>;
  cloudDisclosureConsent: boolean;
  semanticAnalysisConsent: boolean;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, [
      'source',
      'cloudDisclosureConsent',
      'semanticAnalysisConsent',
    ]);
    if (!Object.hasOwn(body, 'source')) throw new TypeError('ASQ-3 OCR source is missing');
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  const consent = body['cloudDisclosureConsent'];
  const semanticAnalysisConsent = body['semanticAnalysisConsent'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH ||
    (consent !== undefined && typeof consent !== 'boolean') ||
    (semanticAnalysisConsent !== undefined && typeof semanticAnalysisConsent !== 'boolean')
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }

  const decoded = Buffer.from(dataBase64, 'base64');
  try {
    if (
      decoded.byteLength < 1 ||
      decoded.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
      decoded.toString('base64') !== dataBase64
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
    return Object.freeze({
      source: Object.freeze({ mimeType, bytes: new Uint8Array(decoded) }),
      cloudDisclosureConsent: consent === true,
      semanticAnalysisConsent: semanticAnalysisConsent === true,
    });
  } finally {
    decoded.fill(0);
  }
}

function requiredHealthExamPreview(request: FastifyRequest): Readonly<{
  parser: 'local_pipeline' | 'docling_local';
  source: Readonly<{
    mimeType: (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number];
    bytes: Uint8Array;
  }>;
  semanticAnalysisConsent: boolean;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, ['parser', 'source', 'semanticAnalysisConsent']);
    if (!Object.hasOwn(body, 'parser') || !Object.hasOwn(body, 'source')) {
      throw new TypeError('Health-exam preview fields are incomplete');
    }
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const parser = body['parser'];
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  const semanticAnalysisConsent = body['semanticAnalysisConsent'];
  if (
    (parser !== 'local_pipeline' && parser !== 'docling_local') ||
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH ||
    (semanticAnalysisConsent !== undefined && typeof semanticAnalysisConsent !== 'boolean')
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(dataBase64, 'base64');
  try {
    if (
      decoded.byteLength < 1 ||
      decoded.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
      decoded.toString('base64') !== dataBase64
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
    return Object.freeze({
      parser,
      source: Object.freeze({ mimeType, bytes: new Uint8Array(decoded) }),
      semanticAnalysisConsent: semanticAnalysisConsent === true,
    });
  } finally {
    decoded.fill(0);
  }
}

function requiredDocumentIntakePreview(request: FastifyRequest): Readonly<{
  parser: LocalAlphaDocumentParser;
  targetDocumentType: 'auto' | 'asq3_report' | 'child_health_exam';
  source: Readonly<{
    fileName: string;
    mimeType: (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number];
    bytes: Uint8Array;
  }>;
  cloudDisclosureConsent: boolean;
  semanticAnalysisConsent: boolean;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(request.body, [
      'parser',
      'targetDocumentType',
      'source',
      'cloudDisclosureConsent',
      'semanticAnalysisConsent',
    ]);
    if (
      !Object.hasOwn(body, 'parser') ||
      !Object.hasOwn(body, 'targetDocumentType') ||
      !Object.hasOwn(body, 'source')
    ) {
      throw new TypeError('Document intake preview fields are incomplete');
    }
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const parser = body['parser'];
  const targetDocumentType = body['targetDocumentType'];
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  const cloudDisclosureConsent = body['cloudDisclosureConsent'];
  const semanticAnalysisConsent = body['semanticAnalysisConsent'];
  if (
    !LOCAL_ALPHA_DOCUMENT_PARSERS.includes(parser as LocalAlphaDocumentParser) ||
    (targetDocumentType !== 'auto' &&
      targetDocumentType !== 'asq3_report' &&
      targetDocumentType !== 'child_health_exam') ||
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH ||
    (cloudDisclosureConsent !== undefined && typeof cloudDisclosureConsent !== 'boolean') ||
    (semanticAnalysisConsent !== undefined && typeof semanticAnalysisConsent !== 'boolean')
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(dataBase64, 'base64');
  try {
    if (
      decoded.byteLength < 1 ||
      decoded.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
      decoded.toString('base64') !== dataBase64
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
    return Object.freeze({
      parser: parser as LocalAlphaDocumentParser,
      targetDocumentType,
      source: Object.freeze({ fileName, mimeType, bytes: new Uint8Array(decoded) }),
      cloudDisclosureConsent: cloudDisclosureConsent === true,
      semanticAnalysisConsent: semanticAnalysisConsent === true,
    });
  } finally {
    decoded.fill(0);
  }
}

function requiredHealthExamId(request: FastifyRequest): string {
  const examId = requestParameter(request, 'id');
  if (!UUID_V7_PATTERN.test(examId)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return examId;
}

function requiredHealthExamDraft(
  request: FastifyRequest,
  update = false,
): Readonly<{
  exam: LocalPilotHealthExamData;
  source:
    | Readonly<{
        fileName: string;
        mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>
    | undefined;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(
      request.body,
      update
        ? ['expectedVersion', 'source', 'exam', 'reviewedAgainstSource']
        : ['source', 'exam', 'reviewedAgainstSource'],
    );
    const required = update
      ? ['expectedVersion', 'exam', 'reviewedAgainstSource']
      : ['source', 'exam', 'reviewedAgainstSource'];
    if (required.some((key) => !Object.hasOwn(body, key))) {
      throw new TypeError('Health-exam draft fields are incomplete');
    }
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if (body['reviewedAgainstSource'] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const exam = requiredHealthExamData(body['exam']);
  if (!Object.hasOwn(body, 'source')) return Object.freeze({ exam, source: undefined });
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(dataBase64, 'base64');
  try {
    if (
      decoded.byteLength < 1 ||
      decoded.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
      decoded.toString('base64') !== dataBase64
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
    return Object.freeze({
      exam,
      source: Object.freeze({ fileName, mimeType, bytes: new Uint8Array(decoded) }),
    });
  } finally {
    decoded.fill(0);
  }
}

function requiredHealthExamData(value: unknown): LocalPilotHealthExamData {
  const exam = exactAsq3RequestRecord(value, [
    'examDate',
    'ageMonths',
    'measurements',
    'assessment',
    'followUpDate',
  ]);
  const measurements = exactAsq3RequestRecord(exam['measurements'], [
    'heightCm',
    'weightKg',
    'headCircumferenceCm',
    'teethCount',
  ]);
  const examDate = exam['examDate'];
  const ageMonths = exam['ageMonths'];
  const assessment = exam['assessment'];
  const followUpDate = exam['followUpDate'];
  const heightCm = measurements['heightCm'];
  const weightKg = measurements['weightKg'];
  const headCircumferenceCm = measurements['headCircumferenceCm'];
  const teethCount = measurements['teethCount'];
  if (
    typeof examDate !== 'string' ||
    !isCanonicalCalendarDate(examDate) ||
    !Number.isSafeInteger(ageMonths) ||
    (ageMonths as number) < 0 ||
    (ageMonths as number) > 216 ||
    !isFiniteRange(heightCm, 20, 220) ||
    !isFiniteRange(weightKg, 0.5, 150) ||
    (headCircumferenceCm !== null && !isFiniteRange(headCircumferenceCm, 15, 80)) ||
    (teethCount !== null &&
      (!Number.isSafeInteger(teethCount) ||
        (teethCount as number) < 0 ||
        (teethCount as number) > 32)) ||
    typeof assessment !== 'string' ||
    assessment !== assessment.trim() ||
    Buffer.byteLength(assessment, 'utf8') > 2_000 ||
    hasForbiddenHealthExamTextControl(assessment) ||
    (followUpDate !== null &&
      (typeof followUpDate !== 'string' ||
        !isCanonicalCalendarDate(followUpDate) ||
        followUpDate < examDate))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    examDate,
    ageMonths: ageMonths as number,
    measurements: Object.freeze({
      heightCm,
      weightKg,
      headCircumferenceCm,
      teethCount: teethCount as number | null,
    }),
    assessment,
    followUpDate,
  });
}

function isFiniteRange(value: unknown, minimum: number, maximum: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    !Object.is(value, -0) &&
    value >= minimum &&
    value <= maximum
  );
}

function hasForbiddenHealthExamTextControl(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return (codePoint <= 0x1f && codePoint !== 0x0a) || (codePoint >= 0x7f && codePoint <= 0x9f);
  });
}

function requiredAsq3ReportDraft(
  request: FastifyRequest,
  update = false,
): Readonly<{
  report: LocalPilotAsq3ReportData;
  source:
    | Readonly<{
        fileName: string;
        mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>
    | undefined;
}> {
  let body: Record<string, unknown>;
  if (update) {
    try {
      body = exactPlainDataRecord(request.body, [
        'expectedVersion',
        'source',
        'report',
        'reviewedAgainstSource',
      ]);
      if (
        !Object.hasOwn(body, 'expectedVersion') ||
        !Object.hasOwn(body, 'report') ||
        !Object.hasOwn(body, 'reviewedAgainstSource')
      ) {
        throw new TypeError('ASQ-3 update fields are incomplete');
      }
    } catch {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
  } else {
    body = exactAsq3RequestRecord(request.body, ['source', 'report', 'reviewedAgainstSource']);
  }
  if (body['reviewedAgainstSource'] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const report = requiredAsq3ReportData(body['report']);
  if (!Object.hasOwn(body, 'source')) {
    return Object.freeze({ report, source: undefined });
  }

  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }

  const decoded = Buffer.from(dataBase64, 'base64');
  try {
    if (
      decoded.byteLength < 1 ||
      decoded.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
      decoded.toString('base64') !== dataBase64
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
    return Object.freeze({
      report,
      source: Object.freeze({ fileName, mimeType, bytes: new Uint8Array(decoded) }),
    });
  } finally {
    decoded.fill(0);
  }
}

function requiredAsq3ReportData(value: unknown): LocalPilotAsq3ReportData {
  const report = exactAsq3RequestRecord(value, [
    'questionnaireIntervalMonths',
    'assessmentDate',
    'domains',
    'notes',
  ]);
  const questionnaireIntervalMonths = report['questionnaireIntervalMonths'];
  const assessmentDate = report['assessmentDate'];
  const notes = report['notes'];
  if (
    typeof questionnaireIntervalMonths !== 'number' ||
    !LOCAL_PILOT_ASQ3_INTERVAL_MONTHS.includes(
      questionnaireIntervalMonths as (typeof LOCAL_PILOT_ASQ3_INTERVAL_MONTHS)[number],
    ) ||
    typeof assessmentDate !== 'string' ||
    !isCanonicalCalendarDate(assessmentDate) ||
    typeof notes !== 'string' ||
    Buffer.byteLength(notes, 'utf8') > 2_000 ||
    hasForbiddenAsq3NotesControl(notes)
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const domains = exactAsq3RequestRecord(report['domains'], [
    'communication',
    'grossMotor',
    'fineMotor',
    'problemSolving',
    'personalSocial',
  ]);
  return Object.freeze({
    questionnaireIntervalMonths:
      questionnaireIntervalMonths as LocalPilotAsq3ReportData['questionnaireIntervalMonths'],
    assessmentDate,
    domains: Object.freeze({
      communication: requiredAsq3DomainResult(domains['communication']),
      grossMotor: requiredAsq3DomainResult(domains['grossMotor']),
      fineMotor: requiredAsq3DomainResult(domains['fineMotor']),
      problemSolving: requiredAsq3DomainResult(domains['problemSolving']),
      personalSocial: requiredAsq3DomainResult(domains['personalSocial']),
    }),
    notes,
  });
}

function requiredAsq3DomainResult(
  value: unknown,
): LocalPilotAsq3ReportData['domains']['communication'] {
  const domain = exactAsq3RequestRecord(value, ['score', 'result']);
  const score = domain['score'];
  const result = domain['result'];
  if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 60 ||
    (result !== 'on_schedule' &&
      result !== 'above_cutoff' &&
      result !== 'monitoring' &&
      result !== 'below_cutoff')
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ score, result });
}

function exactAsq3RequestRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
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

const ASQ3_CORRECTION_FIELD_PATHS = new Set([
  'questionnaireIntervalMonths',
  'assessmentDate',
  'domains.communication.score',
  'domains.communication.result',
  'domains.grossMotor.score',
  'domains.grossMotor.result',
  'domains.fineMotor.score',
  'domains.fineMotor.result',
  'domains.problemSolving.score',
  'domains.problemSolving.result',
  'domains.personalSocial.score',
  'domains.personalSocial.result',
  'notes',
]);

const HEALTH_EXAM_CORRECTION_FIELD_PATHS = new Set([
  'examDate',
  'ageMonths',
  'measurements.heightCm',
  'measurements.weightKg',
  'measurements.headCircumferenceCm',
  'measurements.teethCount',
  'assessment',
  'followUpDate',
]);

type PublicReportLineage = Readonly<{
  lineageRootId: string;
  correctedFromId: string | null;
  revisionNumber: number;
  isCurrent: boolean;
  correctionDiff: Readonly<{ changedFields: readonly string[]; sourceChanged: boolean }> | null;
}>;

function publicReportLineage(
  value: Readonly<{
    id: string;
    lineageRootId: unknown;
    correctedFromId: unknown;
    revisionNumber: unknown;
    isCurrent: unknown;
    changedFields: unknown;
    sourceChanged: unknown;
    status: unknown;
  }>,
  allowedChangedFields: ReadonlySet<string>,
  persistenceError: () => Error,
): PublicReportLineage {
  if (
    typeof value.lineageRootId !== 'string' ||
    !UUID_V7_PATTERN.test(value.lineageRootId) ||
    (value.correctedFromId !== null &&
      (typeof value.correctedFromId !== 'string' ||
        !UUID_V7_PATTERN.test(value.correctedFromId))) ||
    !Number.isSafeInteger(value.revisionNumber) ||
    (value.revisionNumber as number) < 1 ||
    (value.revisionNumber as number) > 2_147_483_647 ||
    typeof value.isCurrent !== 'boolean' ||
    !Array.isArray(value.changedFields) ||
    typeof value.sourceChanged !== 'boolean' ||
    value.changedFields.some(
      (field) => typeof field !== 'string' || !allowedChangedFields.has(field),
    ) ||
    new Set(value.changedFields).size !== value.changedFields.length ||
    (value.isCurrent && value.status !== 'confirmed')
  ) {
    throw persistenceError();
  }
  const changedFields = Object.freeze([...(value.changedFields as readonly string[])]);
  if (value.correctedFromId === null) {
    if (
      value.lineageRootId !== value.id ||
      value.revisionNumber !== 1 ||
      changedFields.length !== 0 ||
      value.sourceChanged
    ) {
      throw persistenceError();
    }
    return Object.freeze({
      lineageRootId: value.lineageRootId,
      correctedFromId: null,
      revisionNumber: 1,
      isCurrent: value.isCurrent,
      correctionDiff: null,
    });
  }
  if (
    value.correctedFromId === value.id ||
    (value.revisionNumber as number) < 2 ||
    (changedFields.length === 0 && !value.sourceChanged)
  ) {
    throw persistenceError();
  }
  return Object.freeze({
    lineageRootId: value.lineageRootId,
    correctedFromId: value.correctedFromId,
    revisionNumber: value.revisionNumber as number,
    isCurrent: value.isCurrent,
    correctionDiff: Object.freeze({ changedFields, sourceChanged: value.sourceChanged }),
  });
}

function hasValidPublicReportLineages(
  reports: readonly (PublicReportLineage &
    Readonly<{ id: string; status: string; confirmedAt: string | null }>)[],
): boolean {
  const byId = new Map(reports.map((report) => [report.id, report]));
  const currentRoots = new Set<string>();
  const lineageRevisions = new Set<string>();
  const nonDiscardedSuccessorParentIds = new Set<string>();
  for (const report of reports) {
    const revisionKey = `${report.lineageRootId}\0${report.revisionNumber}`;
    if (lineageRevisions.has(revisionKey)) return false;
    lineageRevisions.add(revisionKey);
    if (report.isCurrent) {
      if (currentRoots.has(report.lineageRootId)) return false;
      currentRoots.add(report.lineageRootId);
    }
    if (report.correctedFromId === null) continue;
    const parent = byId.get(report.correctedFromId);
    if (
      parent === undefined ||
      parent.lineageRootId !== report.lineageRootId ||
      parent.revisionNumber >= report.revisionNumber
    ) {
      return false;
    }
    const discardedAttempt = report.status === 'superseded' && report.confirmedAt === null;
    if (!discardedAttempt) {
      if (nonDiscardedSuccessorParentIds.has(parent.id)) return false;
      nonDiscardedSuccessorParentIds.add(parent.id);
    }
  }
  return true;
}

function publicAsq3ReportCollection(
  value: unknown,
  principal: LocalPilotPrincipal,
): Readonly<{
  canEdit: true;
  canConfirm: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
  reports: readonly (ReturnType<typeof publicAsq3Report> &
    Readonly<{ canPermanentlyDelete: boolean }>)[];
}> {
  if (!Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const snapshots = (value as readonly unknown[]).map((report) => publicAsq3Report(report));
  if (
    new Set(snapshots.map((report) => report.id)).size !== snapshots.length ||
    !hasValidPublicReportLineages(snapshots)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const canManageLifecycle = isChildProfileConfirmer(principal);
  const referencedIds = new Set(
    snapshots.flatMap(({ correctedFromId }) => (correctedFromId === null ? [] : [correctedFromId])),
  );
  const reports = snapshots.map((report) =>
    Object.freeze({
      ...report,
      canPermanentlyDelete:
        canManageLifecycle &&
        !referencedIds.has(report.id) &&
        (report.correctedFromId === null ||
          (report.status === 'superseded' && report.confirmedAt === null)),
    }),
  );
  return Object.freeze({
    canEdit: true as const,
    canConfirm: canManageLifecycle,
    canDeactivate: canManageLifecycle,
    canDelete: canManageLifecycle,
    reports: Object.freeze(reports),
  });
}

function publicAsq3Report(value: unknown): Readonly<{
  id: string;
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  report: LocalPilotAsq3ReportData;
  source: Readonly<{ fileName: string; mimeType: string; sizeBytes: number }>;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  retiredAt: string | null;
  lineageRootId: string;
  correctedFromId: string | null;
  revisionNumber: number;
  isCurrent: boolean;
  correctionDiff: Readonly<{ changedFields: readonly string[]; sourceChanged: boolean }> | null;
}> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const snapshot = value as LocalPilotAsq3Report;
  const confirmedAt = snapshot.confirmedAt ?? null;
  const retiredAt = snapshot.retiredAt ?? null;
  const retirementReason = snapshot.retirementReason ?? null;
  const discardedDraft = retirementReason === 'discarded_draft';
  const deactivatedConfirmed = retirementReason === 'deactivated_confirmed';
  const correctedFromId = snapshot.correctsId ?? null;
  if (
    !UUID_V7_PATTERN.test(snapshot.reportId) ||
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 1 ||
    snapshot.version > 2_147_483_647 ||
    (snapshot.status !== 'draft' &&
      snapshot.status !== 'confirmed' &&
      snapshot.status !== 'superseded') ||
    typeof snapshot.createdAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.createdAt) ||
    typeof snapshot.updatedAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.updatedAt) ||
    snapshot.updatedAt < snapshot.createdAt ||
    (confirmedAt !== null &&
      (typeof confirmedAt !== 'string' || !isCanonicalIsoInstant(confirmedAt))) ||
    (retiredAt !== null && (typeof retiredAt !== 'string' || !isCanonicalIsoInstant(retiredAt))) ||
    (snapshot.status === 'draft' &&
      (confirmedAt !== null || retiredAt !== null || retirementReason !== null)) ||
    (snapshot.status === 'confirmed' &&
      (confirmedAt === null || retiredAt !== null || retirementReason !== null)) ||
    (snapshot.status === 'superseded' &&
      (retiredAt === null || (!discardedDraft && !deactivatedConfirmed))) ||
    (discardedDraft && confirmedAt !== null) ||
    (deactivatedConfirmed && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt < snapshot.createdAt) ||
    (retiredAt !== null && retiredAt < snapshot.createdAt) ||
    (confirmedAt !== null && retiredAt !== null && retiredAt < confirmedAt) ||
    (snapshot.status === 'confirmed' && snapshot.updatedAt !== confirmedAt) ||
    (snapshot.status === 'superseded' && snapshot.updatedAt !== retiredAt)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const lineage = publicReportLineage(
    {
      id: snapshot.reportId,
      lineageRootId: snapshot.lineageRootId,
      correctedFromId,
      revisionNumber: snapshot.revisionNumber,
      isCurrent: snapshot.isCurrent,
      changedFields: snapshot.changedFields,
      sourceChanged: snapshot.sourceChanged,
      status: snapshot.status,
    },
    ASQ3_CORRECTION_FIELD_PATHS,
    () => new LocalPilotAsq3ReportPersistenceError(),
  );
  const report = publicAsq3ReportData(snapshot.report);
  const source = publicAsq3SourceMetadata(snapshot.source);
  return Object.freeze({
    id: snapshot.reportId,
    version: snapshot.version,
    status: snapshot.status,
    report,
    source,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    confirmedAt,
    retiredAt,
    ...lineage,
  });
}

function publicAsq3ReportData(value: unknown): LocalPilotAsq3ReportData {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const report = value as Record<string, unknown>;
  const questionnaireIntervalMonths = report['questionnaireIntervalMonths'];
  const assessmentDate = report['assessmentDate'];
  const notes = report['notes'];
  const domains = report['domains'];
  if (
    typeof questionnaireIntervalMonths !== 'number' ||
    !LOCAL_PILOT_ASQ3_INTERVAL_MONTHS.includes(
      questionnaireIntervalMonths as (typeof LOCAL_PILOT_ASQ3_INTERVAL_MONTHS)[number],
    ) ||
    typeof assessmentDate !== 'string' ||
    !isCanonicalCalendarDate(assessmentDate) ||
    typeof notes !== 'string' ||
    Buffer.byteLength(notes, 'utf8') > 2_000 ||
    hasForbiddenAsq3NotesControl(notes) ||
    typeof domains !== 'object' ||
    domains === null ||
    Array.isArray(domains)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const candidateDomains = domains as Record<string, unknown>;
  return Object.freeze({
    questionnaireIntervalMonths:
      questionnaireIntervalMonths as LocalPilotAsq3ReportData['questionnaireIntervalMonths'],
    assessmentDate,
    domains: Object.freeze({
      communication: publicAsq3DomainResult(candidateDomains['communication']),
      grossMotor: publicAsq3DomainResult(candidateDomains['grossMotor']),
      fineMotor: publicAsq3DomainResult(candidateDomains['fineMotor']),
      problemSolving: publicAsq3DomainResult(candidateDomains['problemSolving']),
      personalSocial: publicAsq3DomainResult(candidateDomains['personalSocial']),
    }),
    notes,
  });
}

function publicAsq3DomainResult(
  value: unknown,
): LocalPilotAsq3ReportData['domains']['communication'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const domain = value as Record<string, unknown>;
  const score = domain['score'];
  const result = domain['result'];
  if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 60 ||
    (result !== 'on_schedule' &&
      result !== 'above_cutoff' &&
      result !== 'monitoring' &&
      result !== 'below_cutoff')
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return Object.freeze({ score, result });
}

function publicAsq3SourceMetadata(value: unknown): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  sizeBytes: number;
}> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const source = value as Record<string, unknown>;
  const fileName = source['filename'];
  const mimeType = source['mediaType'];
  const sizeBytes = source['byteSize'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    !Number.isSafeInteger(sizeBytes) ||
    (sizeBytes as number) < 1 ||
    (sizeBytes as number) > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return Object.freeze({ fileName, mimeType, sizeBytes: sizeBytes as number });
}

function publicAsq3ReportSource(
  value: LocalPilotAsq3ReportSource | undefined,
  reportId: string,
): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
}> {
  if (value === undefined) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  const metadata = publicAsq3SourceMetadata(value);
  if (
    value.reportId !== reportId ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    !(value.bytes instanceof Uint8Array) ||
    value.bytes.byteLength !== metadata.sizeBytes
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return Object.freeze({
    fileName: metadata.fileName,
    mimeType: metadata.mimeType,
    bytes: value.bytes,
  });
}

function publicHealthExamCollection(
  value: unknown,
  principal: LocalPilotPrincipal,
): Readonly<{
  canEdit: true;
  canConfirm: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
  reports: readonly (ReturnType<typeof publicHealthExam> &
    Readonly<{ canPermanentlyDelete: boolean }>)[];
}> {
  if (!Array.isArray(value)) throw new LocalPilotHealthExamPersistenceError();
  const snapshots = (value as readonly unknown[]).map((report) => publicHealthExam(report));
  if (
    new Set(snapshots.map(({ id }) => id)).size !== snapshots.length ||
    !hasValidPublicReportLineages(snapshots)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const canManageLifecycle = isChildProfileConfirmer(principal);
  const referencedIds = new Set(
    snapshots.flatMap(({ correctedFromId }) => (correctedFromId === null ? [] : [correctedFromId])),
  );
  const reports = snapshots.map((report) =>
    Object.freeze({
      ...report,
      canPermanentlyDelete:
        canManageLifecycle &&
        !referencedIds.has(report.id) &&
        (report.correctedFromId === null ||
          (report.status === 'superseded' && report.confirmedAt === null)),
    }),
  );
  return Object.freeze({
    canEdit: true as const,
    canConfirm: canManageLifecycle,
    canDeactivate: canManageLifecycle,
    canDelete: canManageLifecycle,
    reports: Object.freeze(reports),
  });
}

function publicHealthExam(value: unknown): Readonly<{
  id: string;
  schemaId: 'child-health-exam/v1';
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  exam: LocalPilotHealthExamData;
  source: Readonly<{ fileName: string; mimeType: string; sizeBytes: number }>;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  retiredAt: string | null;
  lineageRootId: string;
  correctedFromId: string | null;
  revisionNumber: number;
  isCurrent: boolean;
  correctionDiff: Readonly<{ changedFields: readonly string[]; sourceChanged: boolean }> | null;
}> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const snapshot = value as LocalPilotHealthExam;
  const confirmedAt = snapshot.confirmedAt ?? null;
  const retiredAt = snapshot.retiredAt ?? null;
  const retirementReason = snapshot.retirementReason ?? null;
  const discardedDraft = retirementReason === 'discarded_draft';
  const deactivatedConfirmed = retirementReason === 'deactivated_confirmed';
  const correctedFromId = snapshot.correctsId ?? null;
  if (
    !UUID_V7_PATTERN.test(snapshot.examId) ||
    snapshot.schemaId !== 'child-health-exam/v1' ||
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 1 ||
    snapshot.version > 2_147_483_647 ||
    (snapshot.status !== 'draft' &&
      snapshot.status !== 'confirmed' &&
      snapshot.status !== 'superseded') ||
    typeof snapshot.createdAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.createdAt) ||
    typeof snapshot.updatedAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.updatedAt) ||
    snapshot.updatedAt < snapshot.createdAt ||
    (confirmedAt !== null && !isCanonicalIsoInstant(confirmedAt)) ||
    (retiredAt !== null && !isCanonicalIsoInstant(retiredAt)) ||
    (snapshot.status === 'draft' &&
      (confirmedAt !== null || retiredAt !== null || retirementReason !== null)) ||
    (snapshot.status === 'confirmed' &&
      (confirmedAt === null || retiredAt !== null || retirementReason !== null)) ||
    (snapshot.status === 'superseded' &&
      (retiredAt === null || (!discardedDraft && !deactivatedConfirmed))) ||
    (discardedDraft && confirmedAt !== null) ||
    (deactivatedConfirmed && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt < snapshot.createdAt) ||
    (retiredAt !== null && retiredAt < snapshot.createdAt) ||
    (confirmedAt !== null && retiredAt !== null && retiredAt < confirmedAt)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const lineage = publicReportLineage(
    {
      id: snapshot.examId,
      lineageRootId: snapshot.lineageRootId,
      correctedFromId,
      revisionNumber: snapshot.revisionNumber,
      isCurrent: snapshot.isCurrent,
      changedFields: snapshot.changedFields,
      sourceChanged: snapshot.sourceChanged,
      status: snapshot.status,
    },
    HEALTH_EXAM_CORRECTION_FIELD_PATHS,
    () => new LocalPilotHealthExamPersistenceError(),
  );
  return Object.freeze({
    id: snapshot.examId,
    schemaId: 'child-health-exam/v1' as const,
    version: snapshot.version,
    status: snapshot.status,
    exam: publicHealthExamData(snapshot.exam),
    source: publicHealthExamSourceMetadata(snapshot.source),
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    confirmedAt,
    retiredAt,
    ...lineage,
  });
}

function publicHealthExamData(value: unknown): LocalPilotHealthExamData {
  try {
    return requiredHealthExamData(value);
  } catch {
    throw new LocalPilotHealthExamPersistenceError();
  }
}

function publicHealthExamSourceMetadata(value: unknown): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  sizeBytes: number;
}> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const source = value as Record<string, unknown>;
  const fileName = source['filename'];
  const mimeType = source['mediaType'];
  const sizeBytes = source['byteSize'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    !Number.isSafeInteger(sizeBytes) ||
    (sizeBytes as number) < 1 ||
    (sizeBytes as number) > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return Object.freeze({ fileName, mimeType, sizeBytes: sizeBytes as number });
}

function publicHealthExamSource(
  value: LocalPilotHealthExamSource | undefined,
  examId: string,
): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
}> {
  if (value === undefined) throw new PilotApiError(404, 'not_found', 'Resource not found');
  const metadata = publicHealthExamSourceMetadata(value);
  if (
    value.examId !== examId ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    !(value.bytes instanceof Uint8Array) ||
    value.bytes.byteLength !== metadata.sizeBytes
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return Object.freeze({
    fileName: metadata.fileName,
    mimeType: metadata.mimeType,
    bytes: value.bytes,
  });
}

function isAsq3SourceMimeType(
  value: unknown,
): value is 'application/pdf' | 'image/jpeg' | 'image/png' {
  return value === 'application/pdf' || value === 'image/jpeg' || value === 'image/png';
}

function isValidAsq3SourceFileName(value: string): boolean {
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

function hasForbiddenAsq3NotesControl(value: string): boolean {
  return [...value].some((character) => character !== '\n' && /\p{Cc}/u.test(character));
}

function encodeRfc5987FileName(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/gu,
    (character) => `%${character.codePointAt(0)?.toString(16).toUpperCase() ?? ''}`,
  );
}

function isCanonicalCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const instant = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(instant.valueOf()) && instant.toISOString().slice(0, 10) === value;
}

function publicChildProfileState(
  state: LocalPilotChildProfileState,
  principal: LocalPilotPrincipal,
): Readonly<{
  version: number;
  canEdit: true;
  canConfirm: boolean;
  canDiscardDraft: boolean;
  canDeactivateConfirmed: boolean;
  draft: ReturnType<typeof publicChildProfileSnapshot> | null;
  confirmed: ReturnType<typeof publicChildProfileSnapshot> | null;
  history: readonly ReturnType<typeof publicChildProfileHistoryEntry>[];
}> {
  if (!Number.isSafeInteger(state.version) || state.version < 0 || state.version > 2_147_483_647) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const historyValue: unknown = (
    state as LocalPilotChildProfileState & Readonly<{ history?: unknown }>
  ).history;
  if (
    !Array.isArray(historyValue) ||
    historyValue.length > LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const history = historyValue.map((entry) => publicChildProfileHistoryEntry(entry));
  const draft = state.draft === undefined ? null : publicChildProfileSnapshot(state.draft);
  const confirmed =
    state.confirmed === undefined ? null : publicChildProfileSnapshot(state.confirmed);
  if (
    history.some((entry) => entry.version > state.version) ||
    new Set(history.map((entry) => entry.version)).size !== history.length ||
    history.some((entry, index) => index > 0 && history[index - 1]!.version <= entry.version) ||
    (state.version === 0 ? history.length !== 0 : history[0]?.version !== state.version) ||
    (draft !== null && draft.version > state.version) ||
    (confirmed !== null && confirmed.version > state.version)
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: state.version,
    canEdit: true as const,
    canConfirm: isChildProfileConfirmer(principal),
    canDiscardDraft: state.draft !== undefined,
    canDeactivateConfirmed: state.confirmed !== undefined && isChildProfileConfirmer(principal),
    draft,
    confirmed,
    history: Object.freeze(history),
  });
}

function publicChildProfileSnapshot(snapshot: LocalPilotChildProfileSnapshot): Readonly<{
  version: number;
  status: 'draft' | 'confirmed';
  profile: LocalPilotChildProfileData;
  updatedAt: string;
  confirmedAt: string | null;
}> {
  const confirmedAt = snapshot.confirmedAt ?? null;
  if (
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 1 ||
    snapshot.version > 2_147_483_647 ||
    (snapshot.status !== 'draft' && snapshot.status !== 'confirmed') ||
    typeof snapshot.updatedAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.updatedAt) ||
    (confirmedAt !== null &&
      (typeof confirmedAt !== 'string' || !isCanonicalIsoInstant(confirmedAt))) ||
    (snapshot.status === 'draft' && confirmedAt !== null) ||
    (snapshot.status === 'confirmed' && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt > snapshot.updatedAt) ||
    snapshot.retirementReason !== undefined ||
    snapshot.retiredAt !== undefined
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: snapshot.version,
    status: snapshot.status,
    profile: publicChildProfileData(snapshot.profile),
    updatedAt: snapshot.updatedAt,
    confirmedAt,
  });
}

function publicChildProfileHistoryEntry(snapshot: unknown): Readonly<{
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  profile: LocalPilotChildProfileData;
  updatedAt: string;
  confirmedAt: string | null;
  retiredAt: string | null;
  retirementReason: LocalPilotChildProfileRetirementReason | null;
}> {
  if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const candidate = snapshot as Record<string, unknown>;
  const version = candidate['version'];
  const status = candidate['status'];
  const updatedAt = candidate['updatedAt'];
  const confirmedAt = candidate['confirmedAt'] ?? null;
  const retiredAt = candidate['retiredAt'] ?? null;
  const retirementReason = candidate['retirementReason'] ?? null;
  const active = status === 'draft' || status === 'confirmed';
  const supersededDraft =
    retirementReason === 'replaced_draft' || retirementReason === 'discarded_draft';
  const supersededConfirmed =
    retirementReason === 'replaced_confirmed' || retirementReason === 'deactivated_confirmed';
  if (
    !Number.isSafeInteger(version) ||
    (version as number) < 1 ||
    (status !== 'draft' && status !== 'confirmed' && status !== 'superseded') ||
    typeof updatedAt !== 'string' ||
    !isCanonicalIsoInstant(updatedAt) ||
    (confirmedAt !== null &&
      (typeof confirmedAt !== 'string' || !isCanonicalIsoInstant(confirmedAt))) ||
    (retiredAt !== null && (typeof retiredAt !== 'string' || !isCanonicalIsoInstant(retiredAt))) ||
    (retirementReason !== null &&
      !LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS.includes(
        retirementReason as LocalPilotChildProfileRetirementReason,
      )) ||
    (active && (retiredAt !== null || retirementReason !== null)) ||
    (status === 'draft' && confirmedAt !== null) ||
    (status === 'confirmed' && confirmedAt === null) ||
    (status === 'superseded' && (retiredAt === null || retirementReason === null)) ||
    (supersededDraft && confirmedAt !== null) ||
    (supersededConfirmed && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt > updatedAt) ||
    (retiredAt !== null && retiredAt > updatedAt) ||
    (confirmedAt !== null && retiredAt !== null && confirmedAt > retiredAt)
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: version as number,
    status,
    profile: publicChildProfileData(candidate['profile']),
    updatedAt,
    confirmedAt,
    retiredAt,
    retirementReason: retirementReason as LocalPilotChildProfileRetirementReason | null,
  });
}

function publicChildProfileData(value: unknown): LocalPilotChildProfileData {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const profile = value as Record<string, unknown>;
  if (
    Object.keys(profile).length === 2 &&
    Object.hasOwn(profile, 'nickname') &&
    Object.hasOwn(profile, 'birthDate') &&
    typeof profile['nickname'] === 'string' &&
    typeof profile['birthDate'] === 'string'
  ) {
    return Object.freeze({
      nickname: profile['nickname'],
      birthDate: profile['birthDate'],
    });
  }
  const interests = profile['interests'];
  const normalizedInterests = Array.isArray(interests)
    ? interests.filter((entry): entry is string => typeof entry === 'string')
    : [];
  if (
    typeof profile['nickname'] !== 'string' ||
    typeof profile['birthDate'] !== 'string' ||
    typeof profile['observedAt'] !== 'string' ||
    !Array.isArray(interests) ||
    normalizedInterests.length !== interests.length ||
    typeof profile['routineNotes'] !== 'string'
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    nickname: profile['nickname'],
    birthDate: profile['birthDate'],
    observedAt: profile['observedAt'],
    interests: Object.freeze(normalizedInterests),
    routineNotes: profile['routineNotes'],
  });
}

function isExactHouseholdDeletionBody(value: unknown): boolean {
  try {
    const candidate = exactPlainDataRecord(value, ['confirmation']);
    return (
      Object.hasOwn(candidate, 'confirmation') &&
      candidate['confirmation'] === HOUSEHOLD_DELETION_CONFIRMATION
    );
  } catch {
    return false;
  }
}

function requestParameter(request: FastifyRequest, name: string): string {
  if (typeof request.params !== 'object' || request.params === null) return '';
  const value = (request.params as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
}

function validComposition(
  options: BuildLocalPilotAppOptions,
  turnHandler?: LocalPilotTurnRepositoryPort,
): ValidLocalPilotAppComposition {
  const candidate = exactPlainDataRecord(options, [
    'audience',
    'proofConsumer',
    'sessionCodec',
    'requestIdDeriver',
    'runtimeDatabase',
  ]);
  if (
    !Object.hasOwn(candidate, 'audience') ||
    !Object.hasOwn(candidate, 'proofConsumer') ||
    !Object.hasOwn(candidate, 'sessionCodec') ||
    !Object.hasOwn(candidate, 'requestIdDeriver') ||
    !Object.hasOwn(candidate, 'runtimeDatabase')
  ) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  const audience = candidate['audience'];
  const proofConsumer = candidate['proofConsumer'];
  const sessionCodec = candidate['sessionCodec'];
  const requestIdDeriver = candidate['requestIdDeriver'];
  const runtimeDatabase = candidate['runtimeDatabase'];
  if (
    typeof audience !== 'string' ||
    !isAudience(audience) ||
    !isExactProofConsumer(proofConsumer) ||
    !isExactRequestIdDeriver(requestIdDeriver) ||
    !HmacLocalPilotSessionCodec.isRuntimeInstance(sessionCodec) ||
    !LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(runtimeDatabase) ||
    !DbBackedLocalPilotProofConsumer.isBoundToRuntimeDatabase(proofConsumer, runtimeDatabase)
  ) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  const turns = turnHandler ?? runtimeDatabase.turns;
  if (!isTurnRepositoryPort(turns)) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  return Object.freeze({
    audience,
    proofConsumer,
    sessionCodec,
    requestIdDeriver,
    runtimeDatabase,
    turns,
  });
}

function isTurnRepositoryPort(value: unknown): value is LocalPilotTurnRepositoryPort {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LocalPilotTurnRepositoryPort).store === 'function' &&
    typeof (value as LocalPilotTurnRepositoryPort).findExact === 'function'
  );
}

function isOcrProvider(value: unknown): value is OcrProvider {
  try {
    if (typeof value !== 'object' || value === null) return false;
    const provider = value as Partial<OcrProvider>;
    const capabilities = provider.capabilities;
    if (
      typeof provider.provider !== 'string' ||
      !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
      typeof provider.approvedForSensitiveData !== 'boolean' ||
      typeof provider.recognize !== 'function' ||
      typeof capabilities !== 'object' ||
      capabilities === null ||
      (capabilities.execution !== 'local' && capabilities.execution !== 'cloud') ||
      !Array.isArray(capabilities.supportedMimeTypes) ||
      capabilities.supportedMimeTypes.some(
        (mimeType) =>
          mimeType !== 'application/pdf' &&
          mimeType !== 'image/jpeg' &&
          mimeType !== 'image/png' &&
          mimeType !== 'image/bmp',
      ) ||
      !Number.isSafeInteger(capabilities.maxInputBytes) ||
      capabilities.maxInputBytes < 1 ||
      capabilities.maxInputBytes > 100 * 1_024 * 1_024 ||
      !Number.isSafeInteger(capabilities.maxPages) ||
      capabilities.maxPages < 1 ||
      capabilities.maxPages > 1_000 ||
      (capabilities.coordinateSpace !== 'normalized-top-left' &&
        capabilities.coordinateSpace !== 'pixel-top-left') ||
      typeof capabilities.requiresCredentials !== 'boolean' ||
      typeof capabilities.sourceLeavesDevice !== 'boolean' ||
      (capabilities.execution === 'local' && capabilities.sourceLeavesDevice) ||
      (capabilities.execution === 'cloud' && !capabilities.sourceLeavesDevice) ||
      (capabilities.pdfRasterDpi !== undefined &&
        (!Number.isSafeInteger(capabilities.pdfRasterDpi) ||
          capabilities.pdfRasterDpi < 72 ||
          capabilities.pdfRasterDpi > 600))
    ) {
      return false;
    }
    publicLocalAsq3OcrProvider(provider as OcrProvider);
    return true;
  } catch {
    return false;
  }
}

function isLocalRawDocumentProvider(value: unknown): value is RawDocumentProvider {
  try {
    if (typeof value !== 'object' || value === null) return false;
    const provider = value as Partial<RawDocumentProvider>;
    const capabilities = provider.capabilities;
    if (
      typeof provider.provider !== 'string' ||
      !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
      typeof provider.approvedForSensitiveData !== 'boolean' ||
      typeof provider.parse !== 'function' ||
      typeof capabilities !== 'object' ||
      capabilities === null ||
      capabilities.execution !== 'local' ||
      !Array.isArray(capabilities.supportedMimeTypes) ||
      capabilities.supportedMimeTypes.length < 1 ||
      capabilities.supportedMimeTypes.some(
        (mimeType) =>
          mimeType !== 'application/pdf' && mimeType !== 'image/jpeg' && mimeType !== 'image/png',
      ) ||
      !Number.isSafeInteger(capabilities.maxInputBytes) ||
      capabilities.maxInputBytes < 1 ||
      capabilities.maxInputBytes > 100 * 1_024 * 1_024 ||
      !Number.isSafeInteger(capabilities.maxPages) ||
      capabilities.maxPages < 1 ||
      capabilities.maxPages > 1_000 ||
      capabilities.coordinateSpace !== 'normalized-top-left' ||
      capabilities.requiresCredentials ||
      capabilities.sourceLeavesDevice
    ) {
      return false;
    }
    publicLocalRawDocumentProvider(provider as RawDocumentProvider);
    return true;
  } catch {
    return false;
  }
}

function publicLocalRawDocumentProvider(provider: RawDocumentProvider): Readonly<{
  provider: Readonly<{
    id: string;
    label: string;
    execution: 'local';
    sourceLeavesDevice: false;
  }>;
  capabilities: Readonly<{
    supportedMimeTypes: readonly (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number][];
    maxInputBytes: number;
    maxPages: number;
  }>;
}> {
  const supportedMimeTypes = LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.filter((mimeType) =>
    provider.capabilities.supportedMimeTypes.includes(mimeType),
  );
  if (
    !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
    provider.capabilities.execution !== 'local' ||
    provider.capabilities.sourceLeavesDevice ||
    supportedMimeTypes.length < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxInputBytes) ||
    provider.capabilities.maxInputBytes < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxPages) ||
    provider.capabilities.maxPages < 1
  ) {
    throw new TypeError('Local raw document composition is invalid');
  }
  return Object.freeze({
    provider: Object.freeze({
      id: provider.provider,
      label: '本地 Docling 文档解析',
      execution: 'local' as const,
      sourceLeavesDevice: false as const,
    }),
    capabilities: Object.freeze({
      supportedMimeTypes: Object.freeze(supportedMimeTypes),
      maxInputBytes: Math.min(
        LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        provider.capabilities.maxInputBytes,
      ),
      maxPages: provider.capabilities.maxPages,
    }),
  });
}

function publicLocalAsq3OcrProvider(provider: OcrProvider): Readonly<{
  provider: Readonly<{
    id: string;
    label: string;
    execution: 'local' | 'cloud';
    sourceLeavesDevice: boolean;
  }>;
  capabilities: Readonly<{
    supportedMimeTypes: readonly (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number][];
    maxInputBytes: number;
    maxPages: number;
  }>;
}> {
  const supportedMimeTypes = LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.filter((mimeType) =>
    provider.capabilities.supportedMimeTypes.includes(mimeType),
  );
  if (
    !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
    supportedMimeTypes.length < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxInputBytes) ||
    provider.capabilities.maxInputBytes < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxPages) ||
    provider.capabilities.maxPages < 1
  ) {
    throw new TypeError('Local OCR composition is invalid');
  }
  const execution = provider.capabilities.execution;
  return Object.freeze({
    provider: Object.freeze({
      id: provider.provider,
      label:
        provider.provider === 'macos-vision-ocr'
          ? '本地 OCR（macOS Vision）'
          : provider.provider === 'aliyun-ocr'
            ? '阿里云 OCR'
            : execution === 'local'
              ? '本地 OCR'
              : '云端 OCR',
      execution,
      sourceLeavesDevice: provider.capabilities.sourceLeavesDevice,
    }),
    capabilities: Object.freeze({
      supportedMimeTypes: Object.freeze(supportedMimeTypes),
      maxInputBytes: Math.min(
        LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        provider.capabilities.maxInputBytes,
      ),
      maxPages: provider.capabilities.maxPages,
    }),
  });
}

function publicDocumentParsingStatus(
  providerState: LocalAlphaProviderPublicState | undefined,
  activeOcr: ReturnType<typeof publicLocalAsq3OcrProvider>,
  rawDocumentProvider?: RawDocumentProvider,
): Readonly<{
  selectedParser: LocalAlphaDocumentParser;
  available: boolean;
  label: string;
  providerId: 'docling' | 'qwen' | null;
  model: typeof DOCLING_RAW_DOCUMENT_MODEL | 'qwen3.5-ocr' | null;
  execution: 'local' | 'cloud';
  sourceLeavesDevice: boolean;
  supportedMimeTypes: readonly (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number][];
  maxInputBytes: number;
  fallbackParser: 'local_pipeline';
}> {
  if (providerState?.selectedDocumentParser === 'docling_local') {
    const parser = providerState.documentParsers.find(({ id }) => id === 'docling_local');
    const parsedProvider =
      rawDocumentProvider === undefined
        ? undefined
        : publicLocalRawDocumentProvider(rawDocumentProvider);
    return Object.freeze({
      selectedParser: 'docling_local' as const,
      available: parser?.available === true && parsedProvider !== undefined,
      label: parser?.label ?? '本地 Docling 文档解析',
      providerId: 'docling' as const,
      model: DOCLING_RAW_DOCUMENT_MODEL,
      execution: 'local' as const,
      sourceLeavesDevice: false,
      supportedMimeTypes:
        parsedProvider?.capabilities.supportedMimeTypes ??
        Object.freeze(['application/pdf', 'image/jpeg', 'image/png'] as const),
      maxInputBytes:
        parsedProvider?.capabilities.maxInputBytes ?? LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
      fallbackParser: 'local_pipeline' as const,
    });
  }
  if (providerState?.selectedDocumentParser === 'qwen_ocr') {
    const parser = providerState.documentParsers.find(({ id }) => id === 'qwen_ocr');
    return Object.freeze({
      selectedParser: 'qwen_ocr' as const,
      available: parser?.available === true,
      label: parser?.label ?? 'Qwen OCR 文档解析',
      providerId: 'qwen' as const,
      model: 'qwen3.5-ocr' as const,
      execution: 'cloud' as const,
      sourceLeavesDevice: true,
      supportedMimeTypes: Object.freeze(['application/pdf', 'image/jpeg', 'image/png'] as const),
      maxInputBytes: Math.min(
        LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES,
      ),
      fallbackParser: 'local_pipeline' as const,
    });
  }
  return Object.freeze({
    selectedParser: 'local_pipeline' as const,
    available: true,
    label: activeOcr.provider.label,
    providerId: null,
    model: null,
    execution: activeOcr.provider.execution,
    sourceLeavesDevice: activeOcr.provider.sourceLeavesDevice,
    supportedMimeTypes: activeOcr.capabilities.supportedMimeTypes,
    maxInputBytes: activeOcr.capabilities.maxInputBytes,
    fallbackParser: 'local_pipeline' as const,
  });
}

function publicLocalDocumentUnderstanding(
  understanding: LocalDocumentUnderstandingResult,
): Readonly<{
  analysisVersion: typeof LOCAL_DOCUMENT_UNDERSTANDING_VERSION;
  routing: LocalDocumentUnderstandingResult['routing'];
  model: LocalDocumentUnderstandingResult['model'];
  candidateCount: number;
  suggestions: LocalDocumentUnderstandingResult['suggestions'];
  uncertainFields: LocalDocumentUnderstandingResult['uncertainFields'];
  missingFields: LocalDocumentUnderstandingResult['missingFields'];
  fieldMappings: readonly Readonly<{
    field: LocalDocumentAsq3FieldPath;
    source: LocalDocumentUnderstandingResult['fieldMappings'][number]['source'];
    literalVerified: boolean;
    ocrConfidence: number | null;
    locations: readonly Readonly<{ page: number | null }>[];
  }>[];
}> {
  return Object.freeze({
    analysisVersion: understanding.analysisVersion,
    routing: understanding.routing,
    model: understanding.model,
    candidateCount: understanding.candidateCount,
    suggestions: understanding.suggestions,
    uncertainFields: understanding.uncertainFields,
    missingFields: understanding.missingFields,
    fieldMappings: Object.freeze(
      understanding.fieldMappings.map((mapping) => {
        const candidate = localDocumentCandidate(understanding, mapping.field);
        return Object.freeze({
          field: mapping.field,
          source: mapping.source,
          literalVerified: mapping.literalVerified,
          ocrConfidence: candidate.confidence,
          locations: candidate.locations,
        });
      }),
    ),
  });
}

function localDocumentCandidate(
  understanding: LocalDocumentUnderstandingResult,
  field: LocalDocumentAsq3FieldPath,
): Readonly<{
  confidence: number | null;
  locations: readonly Readonly<{ page: number | null }>[];
}> {
  if (field === 'questionnaireIntervalMonths') {
    return understanding.suggestions.questionnaireIntervalMonths;
  }
  if (field === 'assessmentDate') return understanding.suggestions.assessmentDate;
  const match = /^domains\.([A-Za-z]+)\.(score|result)$/u.exec(field);
  if (match === null) throw new TypeError('Local document field mapping is invalid');
  const domain = match[1] as LocalPilotAsq3Domain;
  return match[2] === 'score'
    ? understanding.suggestions.domains[domain].score
    : understanding.suggestions.domains[domain].result;
}

function isAudience(value: string): boolean {
  if (typeof value !== 'string' || !/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value)) {
    return false;
  }
  const port = Number(value.slice(value.lastIndexOf(':') + 1));
  return Number.isSafeInteger(port) && port <= 65_535;
}

function validPrincipal(value: LocalPilotPrincipal): LocalPilotPrincipal {
  try {
    const candidate = exactPlainDataRecord(value, ['householdId', 'memberId']);
    const householdId = candidate['householdId'];
    const memberId = candidate['memberId'];
    if (
      !Object.hasOwn(candidate, 'householdId') ||
      !Object.hasOwn(candidate, 'memberId') ||
      typeof householdId !== 'string' ||
      typeof memberId !== 'string' ||
      !UUID_V7_PATTERN.test(householdId) ||
      !UUID_V7_PATTERN.test(memberId)
    ) {
      throw new TypeError('invalid principal');
    }
    return Object.freeze({ householdId, memberId });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function validIssuedSession(
  value: LocalPilotIssuedSession,
  principal: LocalPilotPrincipal,
  codec: LocalPilotSessionCodec,
): LocalPilotIssuedSession {
  try {
    const candidate = exactPlainDataRecord(value, ['sessionToken', 'csrfToken', 'expiresAt']);
    const sessionToken = candidate['sessionToken'];
    const csrfToken = candidate['csrfToken'];
    const expiresAt = candidate['expiresAt'];
    if (
      !Object.hasOwn(candidate, 'sessionToken') ||
      !Object.hasOwn(candidate, 'csrfToken') ||
      !Object.hasOwn(candidate, 'expiresAt') ||
      typeof sessionToken !== 'string' ||
      !/^pa1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u.test(sessionToken) ||
      sessionToken.length > 768 ||
      typeof csrfToken !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/u.test(csrfToken) ||
      typeof expiresAt !== 'string' ||
      !isCanonicalIsoInstant(expiresAt)
    ) {
      throw new TypeError('invalid issued session');
    }
    const authenticated = codec.authenticate(sessionToken);
    if (authenticated === undefined) throw new TypeError('invalid issued session');
    const normalized = validAuthenticatedSession(authenticated);
    if (
      normalized.principal.householdId !== principal.householdId ||
      normalized.principal.memberId !== principal.memberId ||
      normalized.expiresAt !== expiresAt ||
      !codec.matchesCsrf(normalized, csrfToken)
    ) {
      throw new TypeError('invalid issued session');
    }
    return Object.freeze({ sessionToken, csrfToken, expiresAt });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function validAuthenticatedSession(
  value: LocalPilotAuthenticatedSession,
): LocalPilotAuthenticatedSession {
  try {
    const candidate = exactPlainDataRecord(value, [
      'principal',
      'sessionId',
      'csrfDigest',
      'expiresAt',
    ]);
    const principal = validPrincipal(candidate['principal'] as LocalPilotPrincipal);
    const sessionId = candidate['sessionId'];
    const csrfDigest = candidate['csrfDigest'];
    const expiresAt = candidate['expiresAt'];
    if (
      !Object.hasOwn(candidate, 'principal') ||
      !Object.hasOwn(candidate, 'sessionId') ||
      !Object.hasOwn(candidate, 'csrfDigest') ||
      !Object.hasOwn(candidate, 'expiresAt') ||
      typeof sessionId !== 'string' ||
      !/^[A-Za-z0-9_-]{22}$/u.test(sessionId) ||
      typeof csrfDigest !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/u.test(csrfDigest) ||
      typeof expiresAt !== 'string' ||
      !isCanonicalIsoInstant(expiresAt)
    ) {
      throw new TypeError('invalid authenticated session');
    }
    return Object.freeze({ principal, sessionId, csrfDigest, expiresAt });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function isCanonicalIsoInstant(value: string): boolean {
  const milliseconds = Date.parse(value);
  return Number.isSafeInteger(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function isExactProofConsumer(value: unknown): value is DbBackedLocalPilotProofConsumer {
  return DbBackedLocalPilotProofConsumer.isRuntimeInstance(value);
}

function isExactRequestIdDeriver(value: unknown): value is LocalPilotRequestIdDeriver {
  return HmacLocalPilotRequestIdDeriver.isRuntimeInstance(value);
}

function exactPlainDataRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Local pilot API input is invalid');
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.some(
      (key) =>
        typeof key !== 'string' || !allowedKeys.includes(key) || !hasOwnDataProperty(value, key),
    )
  ) {
    throw new TypeError('Local pilot API input is invalid');
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}

function assertStoredTurn(
  turn: StoredLocalPilotTurn,
  principal: LocalPilotPrincipal,
  requestId: string,
  syntheticHttps = false,
  realTextAlpha = false,
): LocalRealTextAlphaReplySource | undefined {
  const candidateReplySource: unknown = turn.replySource;
  const replySource = isLocalRealTextAlphaReplySource(candidateReplySource)
    ? candidateReplySource
    : undefined;
  if (
    turn.requestId !== requestId ||
    turn.householdId !== principal.householdId ||
    turn.memberId !== principal.memberId ||
    turn.visibility !== 'member_private' ||
    typeof turn.createdAt !== 'string' ||
    typeof turn.replayed !== 'boolean' ||
    (realTextAlpha && (typeof turn.reply !== 'string' || replySource === undefined)) ||
    (syntheticHttps &&
      (turn.request !== LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT ||
        turn.reply !== LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return replySource;
}

function isLocalRealTextAlphaReplySource(value: unknown): value is LocalRealTextAlphaReplySource {
  return (
    typeof value === 'string' &&
    REAL_TEXT_ALPHA_REPLY_SOURCES.has(value as LocalRealTextAlphaReplySource)
  );
}

function providerFailureCodeForStoredTurn(
  turn: StoredLocalPilotTurn,
  replySource: LocalRealTextAlphaReplySource | undefined,
): PublicProviderFailureCode | undefined {
  const candidate = (turn as StoredLocalPilotTurn & { providerFallbackFailureCode?: unknown })
    .providerFallbackFailureCode;
  if (candidate === undefined) return undefined;
  if (
    replySource !== 'provider_fallback' ||
    typeof candidate !== 'string' ||
    !Object.hasOwn(PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL, candidate)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL[
    candidate as keyof typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL
  ];
}

function assertPulledTurn(
  turn: LocalPilotTurn,
  principal: LocalPilotPrincipal,
  requestId: string,
  syntheticHttps = false,
): void {
  if (
    turn.requestId !== requestId ||
    turn.householdId !== principal.householdId ||
    turn.memberId !== principal.memberId ||
    turn.visibility !== 'member_private' ||
    typeof turn.request !== 'string' ||
    typeof turn.reply !== 'string' ||
    typeof turn.createdAt !== 'string' ||
    (syntheticHttps &&
      (turn.request !== LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT ||
        turn.reply !== LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
}

function assertDeletionReceipt(
  receipt: LocalPilotHouseholdDeletionResult,
  principal: LocalPilotPrincipal,
  requestId: string,
): void {
  if (
    receipt.requestId !== requestId ||
    receipt.householdId !== principal.householdId ||
    receipt.requestedByMemberId !== principal.memberId ||
    receipt.status !== 'stop_use_committed' ||
    receipt.stopUseEpoch !== 1 ||
    typeof receipt.stoppedAt !== 'string' ||
    !isCanonicalIsoInstant(receipt.stoppedAt) ||
    typeof receipt.replayed !== 'boolean'
  ) {
    throw new LocalPilotDeletionPersistenceError();
  }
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

function strictObjectSchema(
  required: readonly string[],
  properties: Readonly<Record<string, unknown>>,
) {
  return { type: 'object', additionalProperties: false, required, properties } as const;
}

const errorResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message'],
  properties: { code: { type: 'string' }, message: { type: 'string' } },
} as const;

const errorResponseSchemas = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
  409: errorResponseSchema,
  429: errorResponseSchema,
  500: errorResponseSchema,
  502: errorResponseSchema,
  503: errorResponseSchema,
  504: errorResponseSchema,
} as const;

const sessionResponseSchema = strictObjectSchema(['csrfToken', 'expiresAt'], {
  csrfToken: { type: 'string' },
  expiresAt: { type: 'string' },
});

const loginOptionsResponseSchema = strictObjectSchema(
  ['quickLogin', 'proofLogin', 'healthAnswers'],
  {
    quickLogin: { type: 'boolean' },
    proofLogin: { type: 'boolean', const: true },
    healthAnswers: { type: 'boolean' },
  },
);

const sessionCookieClearedResponseSchema = strictObjectSchema(['status'], {
  status: { type: 'string', const: 'cookie_cleared' },
});

const providerIdSchema = {
  type: 'string',
  enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS],
} as const;

const providerIdParamsSchema = strictObjectSchema(['providerId'], {
  providerId: providerIdSchema,
});

const providerConfigurationBodySchema = strictObjectSchema(
  ['apiKey', 'model', 'retention', 'approvedForFamilyData'],
  {
    apiKey: { type: 'string', minLength: 1, maxLength: 4_096, pattern: '^[!-~]+$' },
    model: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$',
    },
    workspaceId: {
      type: 'string',
      minLength: 1,
      maxLength: 63,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$',
    },
    retention: { type: 'string', enum: ['none', 'contractual'] },
    approvedForFamilyData: { type: 'boolean', const: true },
  },
);

const providerSelectionBodySchema = strictObjectSchema(['providerId'], {
  providerId: providerIdSchema,
});

const documentParserIdSchema = {
  type: 'string',
  enum: [...LOCAL_ALPHA_DOCUMENT_PARSERS],
} as const;

const documentParserSelectionBodySchema = strictObjectSchema(['parserId'], {
  parserId: documentParserIdSchema,
});

const emptyBodySchema = strictObjectSchema([], {});

const providerAdminEntryResponseSchema = strictObjectSchema(
  [
    'id',
    'label',
    'configured',
    'selected',
    'model',
    'defaultModel',
    'modelEditable',
    'workspaceRequired',
    'retention',
    'workspaceId',
  ],
  {
    id: providerIdSchema,
    label: { type: 'string' },
    configured: { type: 'boolean' },
    selected: { type: 'boolean' },
    model: { type: 'string' },
    defaultModel: { type: 'string' },
    modelEditable: { type: 'boolean' },
    workspaceRequired: { type: 'boolean' },
    retention: {
      anyOf: [{ type: 'string', enum: ['none', 'contractual'] }, { type: 'null' }],
    },
    workspaceId: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

const documentParserAdminEntryResponseSchema = strictObjectSchema(
  [
    'id',
    'label',
    'selected',
    'available',
    'providerId',
    'model',
    'execution',
    'sourceLeavesDevice',
  ],
  {
    id: documentParserIdSchema,
    label: { type: 'string' },
    selected: { type: 'boolean' },
    available: { type: 'boolean' },
    providerId: {
      anyOf: [{ type: 'string', enum: ['docling', 'qwen'] }, { type: 'null' }],
    },
    model: {
      anyOf: [
        { type: 'string', enum: [DOCLING_RAW_DOCUMENT_MODEL, 'qwen3.5-ocr'] },
        { type: 'null' },
      ],
    },
    execution: { type: 'string', enum: ['local', 'cloud'] },
    sourceLeavesDevice: { type: 'boolean' },
  },
);

const providerAdminStateResponseSchema = strictObjectSchema(
  [
    'selectedProvider',
    'selectedDocumentParser',
    'canManage',
    'persistence',
    'providers',
    'documentParsers',
  ],
  {
    selectedProvider: { anyOf: [providerIdSchema, { type: 'null' }] },
    selectedDocumentParser: documentParserIdSchema,
    canManage: { type: 'boolean' },
    persistence: { type: 'string', const: 'local_private_file' },
    providers: {
      type: 'array',
      minItems: LOCAL_ALPHA_GENERATION_PROVIDERS.length,
      maxItems: LOCAL_ALPHA_GENERATION_PROVIDERS.length,
      items: providerAdminEntryResponseSchema,
    },
    documentParsers: {
      type: 'array',
      minItems: LOCAL_ALPHA_DOCUMENT_PARSERS.length,
      maxItems: LOCAL_ALPHA_DOCUMENT_PARSERS.length,
      items: documentParserAdminEntryResponseSchema,
    },
  },
);

const catalogLookupProviderStateResponseSchema = strictObjectSchema(
  [
    'id',
    'label',
    'available',
    'configured',
    'model',
    'region',
    'retention',
    'sendsProductTermsToProvider',
  ],
  {
    id: {
      type: 'string',
      enum: [
        'qwen_web_toy_lookup',
        'open_library_book_lookup',
        'google_books_book_lookup',
        'qwen_web_book_enrichment',
      ],
    },
    label: { type: 'string' },
    available: { type: 'boolean' },
    configured: { type: 'boolean' },
    model: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    region: { type: 'string' },
    retention: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    sendsProductTermsToProvider: { type: 'boolean', const: true },
  },
);

const catalogLookupStateResponseSchema = strictObjectSchema(
  ['canManage', 'persistence', 'toyProviders', 'bookProviders'],
  {
    canManage: { type: 'boolean' },
    persistence: { type: 'string', const: 'local_private_file' },
    toyProviders: {
      type: 'array',
      minItems: 1,
      maxItems: 1,
      items: catalogLookupProviderStateResponseSchema,
    },
    bookProviders: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: catalogLookupProviderStateResponseSchema,
    },
  },
);

const googleBooksCatalogConfigurationBodySchema = strictObjectSchema(
  ['apiKey', 'approvedForCatalogLookup'],
  {
    apiKey: { type: 'string', minLength: 1, maxLength: 4_096, pattern: '^[!-~]+$' },
    approvedForCatalogLookup: { type: 'boolean', const: true },
  },
);

const toyCatalogLookupQuerySchema = {
  ...strictObjectSchema(['locale', 'region'], {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    brand: { type: 'string', minLength: 1, maxLength: 120 },
    model: { type: 'string', minLength: 1, maxLength: 120 },
    barcode: { type: 'string', minLength: 4, maxLength: 64 },
    locale: { type: 'string', minLength: 2, maxLength: 35 },
    region: { type: 'string', minLength: 2, maxLength: 64 },
  }),
  anyOf: [{ required: ['name'] }, { required: ['barcode'] }],
} as const;

const toyCatalogLookupBodySchema = strictObjectSchema(['provider', 'query'], {
  provider: { type: 'string', const: 'qwen_web_toy_lookup' },
  query: toyCatalogLookupQuerySchema,
});

const bookCatalogLookupQuerySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['locale'],
  anyOf: [{ required: ['isbn'] }, { required: ['title'] }],
  properties: {
    isbn: { type: 'string', minLength: 10, maxLength: 24 },
    title: { type: 'string', minLength: 1, maxLength: 300 },
    author: { type: 'string', minLength: 1, maxLength: 160 },
    publisher: { type: 'string', minLength: 1, maxLength: 200 },
    locale: { type: 'string', minLength: 2, maxLength: 35 },
  },
} as const;

const bookCatalogLookupBodySchema = strictObjectSchema(['provider', 'query'], {
  provider: {
    type: 'string',
    enum: ['open_library_book_lookup', 'google_books_book_lookup', 'qwen_web_book_enrichment'],
  },
  query: bookCatalogLookupQuerySchema,
});

const nullableCatalogTextSchema = { anyOf: [{ type: 'string' }, { type: 'null' }] } as const;
const nullableCatalogIntegerSchema = {
  anyOf: [{ type: 'integer' }, { type: 'null' }],
} as const;
const catalogLookupSourceResponseSchema = strictObjectSchema(
  ['sourceId', 'sourceType', 'title', 'url', 'summary'],
  {
    sourceId: { type: 'string' },
    sourceType: {
      type: 'string',
      enum: [
        'professional',
        'manufacturer',
        'publisher',
        'bibliographic_database',
        'retailer_or_media',
      ],
    },
    title: { type: 'string' },
    url: { type: 'string' },
    summary: nullableCatalogTextSchema,
  },
);
const catalogFieldProvenanceResponseSchema = strictObjectSchema(['field', 'sourceIds'], {
  field: { type: 'string' },
  sourceIds: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string' } },
});
const catalogAgeRangeResponseSchema = strictObjectSchema(['label', 'minMonths', 'maxMonths'], {
  label: { type: 'string' },
  minMonths: nullableCatalogIntegerSchema,
  maxMonths: nullableCatalogIntegerSchema,
});
const nullableCatalogAgeRangeSchema = {
  anyOf: [catalogAgeRangeResponseSchema, { type: 'null' }],
} as const;
const catalogLookupDescriptorResponseSchema = strictObjectSchema(
  ['capability', 'catalog', 'provider', 'model', 'region', 'retention'],
  {
    capability: { type: 'string', const: 'catalog_lookup' },
    catalog: { type: 'string', enum: ['toy', 'book'] },
    provider: { type: 'string' },
    model: nullableCatalogTextSchema,
    region: { type: 'string' },
    retention: { type: 'string' },
  },
);
const toyAbilityCandidateResponseSchema = strictObjectSchema(
  ['dimension', 'mechanism', 'applicableActivity', 'generation', 'evidenceLevel', 'sourceIds'],
  {
    dimension: {
      type: 'string',
      enum: [
        'fine_motor',
        'gross_motor_coordination',
        'visual_spatial',
        'cognitive_problem_solving',
        'language_communication',
        'attention_executive_function',
        'social_emotional_cooperation',
        'imagination_creativity',
        'sensory_exploration',
      ],
    },
    mechanism: { type: 'string' },
    applicableActivity: nullableCatalogTextSchema,
    generation: { type: 'string', enum: ['source_statement', 'model_inference'] },
    evidenceLevel: {
      type: 'string',
      enum: ['professional', 'manufacturer', 'general_web', 'inference_only'],
    },
    sourceIds: { type: 'array', maxItems: 5, items: { type: 'string' } },
  },
);
const toyCatalogCandidateResponseSchema = strictObjectSchema(
  [
    'externalId',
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
    'imageUrl',
    'sources',
    'fieldProvenance',
    'abilities',
  ],
  {
    externalId: { type: 'string' },
    name: { type: 'string' },
    brand: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    model: nullableCatalogTextSchema,
    barcode: nullableCatalogTextSchema,
    manufacturer: nullableCatalogTextSchema,
    toyTypes: { type: 'array', maxItems: 10, items: { type: 'string' } },
    playSummary: nullableCatalogTextSchema,
    materialsSummary: nullableCatalogTextSchema,
    advertisedAge: nullableCatalogAgeRangeSchema,
    safetyNotice: nullableCatalogTextSchema,
    imageUrl: nullableCatalogTextSchema,
    sources: { type: 'array', minItems: 1, maxItems: 12, items: catalogLookupSourceResponseSchema },
    fieldProvenance: {
      type: 'array',
      maxItems: 32,
      items: catalogFieldProvenanceResponseSchema,
    },
    abilities: {
      type: 'array',
      maxItems: 9,
      items: toyAbilityCandidateResponseSchema,
    },
  },
);
const toyCatalogLookupResponseSchema = strictObjectSchema(
  ['provider', 'descriptor', 'candidates', 'latencyMs', 'correlationId'],
  {
    provider: { type: 'string', const: 'qwen_web_toy_lookup' },
    descriptor: catalogLookupDescriptorResponseSchema,
    candidates: {
      type: 'array',
      maxItems: MAX_TOY_CATALOG_CANDIDATES,
      items: toyCatalogCandidateResponseSchema,
    },
    latencyMs: { type: 'number', minimum: 0 },
    correlationId: { type: 'string' },
  },
);
const bookCatalogCandidateResponseSchema = strictObjectSchema(
  [
    'externalId',
    'workId',
    'editionId',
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
    'summary',
    'coverUrl',
    'sources',
    'fieldProvenance',
  ],
  {
    externalId: { type: 'string' },
    workId: nullableCatalogTextSchema,
    editionId: nullableCatalogTextSchema,
    title: { type: 'string' },
    subtitle: nullableCatalogTextSchema,
    authors: { type: 'array', maxItems: 24, items: { type: 'string' } },
    translators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    illustrators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    publishers: { type: 'array', maxItems: 12, items: { type: 'string' } },
    publishedDate: nullableCatalogTextSchema,
    editionStatement: nullableCatalogTextSchema,
    binding: nullableCatalogTextSchema,
    pageCount: nullableCatalogIntegerSchema,
    languages: { type: 'array', maxItems: 12, items: { type: 'string' } },
    isbn10: nullableCatalogTextSchema,
    isbn13: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    volume: nullableCatalogTextSchema,
    subjects: { type: 'array', maxItems: 20, items: { type: 'string' } },
    audienceAge: nullableCatalogAgeRangeSchema,
    summary: nullableCatalogTextSchema,
    coverUrl: nullableCatalogTextSchema,
    sources: { type: 'array', minItems: 1, maxItems: 12, items: catalogLookupSourceResponseSchema },
    fieldProvenance: {
      type: 'array',
      maxItems: 40,
      items: catalogFieldProvenanceResponseSchema,
    },
  },
);
const bookCatalogLookupResponseSchema = strictObjectSchema(
  ['provider', 'descriptor', 'candidates', 'latencyMs', 'correlationId'],
  {
    provider: {
      type: 'string',
      enum: ['open_library_book_lookup', 'google_books_book_lookup', 'qwen_web_book_enrichment'],
    },
    descriptor: catalogLookupDescriptorResponseSchema,
    candidates: {
      type: 'array',
      maxItems: MAX_BOOK_CATALOG_CANDIDATES,
      items: bookCatalogCandidateResponseSchema,
    },
    latencyMs: { type: 'number', minimum: 0 },
    correlationId: { type: 'string' },
  },
);

const resourcePhotoSourceBodySchema = strictObjectSchema(['mimeType', 'dataBase64'], {
  mimeType: { type: 'string', enum: [...RESOURCE_PHOTO_MIME_TYPES] },
  dataBase64: {
    type: 'string',
    minLength: 4,
    maxLength: Math.ceil(MAX_RESOURCE_PHOTO_BYTES / 3) * 4,
  },
});
const resourcePhotoIntakePreviewBodySchema = strictObjectSchema(
  ['kind', 'sources', 'cloudDisclosureConsent'],
  {
    kind: { type: 'string', enum: ['toy', 'book'] },
    sources: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_RESOURCE_PHOTOS,
      items: resourcePhotoSourceBodySchema,
    },
    cloudDisclosureConsent: { type: 'boolean', const: true },
  },
);
const resourcePhotoIntakeStatusResponseSchema = strictObjectSchema(
  [
    'capability',
    'available',
    'configured',
    'providerId',
    'label',
    'model',
    'region',
    'retention',
    'execution',
    'sourceLeavesDevice',
    'supportedMimeTypes',
    'maxImages',
    'maxImageBytes',
    'maxTotalBytes',
    'requiresExplicitConsent',
    'usage',
  ],
  {
    capability: { type: 'string', const: 'resource_photo_understanding' },
    available: { type: 'boolean' },
    configured: { type: 'boolean' },
    providerId: { type: 'string', const: 'qwen-resource-photo-understanding' },
    label: { type: 'string' },
    model: { type: 'string' },
    region: { type: 'string', const: 'cn-beijing' },
    retention: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    execution: { type: 'string', const: 'cloud' },
    sourceLeavesDevice: { type: 'boolean', const: true },
    supportedMimeTypes: {
      type: 'array',
      minItems: RESOURCE_PHOTO_MIME_TYPES.length,
      maxItems: RESOURCE_PHOTO_MIME_TYPES.length,
      items: { type: 'string', enum: [...RESOURCE_PHOTO_MIME_TYPES] },
    },
    maxImages: { type: 'integer', const: MAX_RESOURCE_PHOTOS },
    maxImageBytes: { type: 'integer', const: MAX_RESOURCE_PHOTO_BYTES },
    maxTotalBytes: { type: 'integer', const: MAX_RESOURCE_PHOTO_TOTAL_BYTES },
    requiresExplicitConsent: { type: 'boolean', const: true },
    usage: { type: 'string', const: 'preview_only' },
  },
);
const resourcePhotoClassificationResponseSchema = strictObjectSchema(['value', 'confidence'], {
  value: { type: 'string', enum: ['toy', 'book', 'unknown'] },
  confidence: { type: 'number', minimum: 0, maximum: 1 },
});
const resourcePhotoEvidenceResponseSchema = strictObjectSchema(
  ['sourceIndex', 'evidenceKind', 'confidence', 'evidenceText'],
  {
    sourceIndex: { type: 'integer', minimum: 0, maximum: MAX_RESOURCE_PHOTOS - 1 },
    evidenceKind: { type: 'string', enum: [...RESOURCE_PHOTO_EVIDENCE_KINDS] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    evidenceText: nullableCatalogTextSchema,
  },
);
const resourcePhotoMetadataResponseSchema = strictObjectSchema(
  ['provider', 'model', 'version', 'region', 'retention', 'latencyMs', 'correlationId'],
  {
    provider: { type: 'string' },
    model: { type: 'string' },
    version: { type: 'string' },
    region: { type: 'string' },
    retention: { type: 'string' },
    latencyMs: { type: 'number', minimum: 0 },
    inputUnits: { type: 'number', minimum: 0 },
    outputUnits: { type: 'number', minimum: 0 },
    correlationId: { type: 'string' },
  },
);
const resourcePhotoAgeRangeResponseSchema = strictObjectSchema(
  ['label', 'minMonths', 'maxMonths'],
  {
    label: nullableCatalogTextSchema,
    minMonths: nullableCatalogIntegerSchema,
    maxMonths: nullableCatalogIntegerSchema,
  },
);
const resourcePhotoFieldEvidenceResponseSchema = (fields: readonly string[]) =>
  strictObjectSchema(['field', 'evidence'], {
    field: { type: 'string', enum: [...fields] },
    evidence: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_RESOURCE_PHOTOS,
      items: resourcePhotoEvidenceResponseSchema,
    },
  });
const toyResourcePhotoDataResponseSchema = strictObjectSchema(
  [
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
  ],
  {
    name: nullableCatalogTextSchema,
    brand: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    model: nullableCatalogTextSchema,
    barcode: nullableCatalogTextSchema,
    manufacturer: nullableCatalogTextSchema,
    toyTypes: { type: 'array', maxItems: 10, items: { type: 'string' } },
    playSummary: nullableCatalogTextSchema,
    materialsSummary: nullableCatalogTextSchema,
    advertisedAge: { anyOf: [resourcePhotoAgeRangeResponseSchema, { type: 'null' }] },
    safetyNotice: nullableCatalogTextSchema,
  },
);
const bookResourcePhotoDataResponseSchema = strictObjectSchema(
  [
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
  ],
  {
    title: nullableCatalogTextSchema,
    subtitle: nullableCatalogTextSchema,
    authors: { type: 'array', maxItems: 24, items: { type: 'string' } },
    translators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    illustrators: { type: 'array', maxItems: 24, items: { type: 'string' } },
    publishers: { type: 'array', maxItems: 12, items: { type: 'string' } },
    publishedDate: nullableCatalogTextSchema,
    editionStatement: nullableCatalogTextSchema,
    binding: nullableCatalogTextSchema,
    pageCount: nullableCatalogIntegerSchema,
    languages: { type: 'array', maxItems: 12, items: { type: 'string' } },
    isbn10: nullableCatalogTextSchema,
    isbn13: nullableCatalogTextSchema,
    series: nullableCatalogTextSchema,
    volume: nullableCatalogTextSchema,
    subjects: { type: 'array', maxItems: 20, items: { type: 'string' } },
    audienceAge: { anyOf: [resourcePhotoAgeRangeResponseSchema, { type: 'null' }] },
  },
);
const toyResourcePhotoLookupQueryResponseSchema = strictObjectSchema(
  ['name', 'brand', 'model', 'barcode', 'locale', 'region'],
  {
    name: nullableCatalogTextSchema,
    brand: nullableCatalogTextSchema,
    model: nullableCatalogTextSchema,
    barcode: nullableCatalogTextSchema,
    locale: { type: 'string' },
    region: { type: 'string' },
  },
);
const bookResourcePhotoLookupQueryResponseSchema = strictObjectSchema(
  ['isbn', 'title', 'author', 'publisher', 'locale'],
  {
    isbn: nullableCatalogTextSchema,
    title: nullableCatalogTextSchema,
    author: nullableCatalogTextSchema,
    publisher: nullableCatalogTextSchema,
    locale: { type: 'string' },
  },
);
const toyResourcePhotoCandidateResponseSchema = strictObjectSchema(
  ['data', 'fieldEvidence', 'lookupQuery'],
  {
    data: toyResourcePhotoDataResponseSchema,
    fieldEvidence: {
      type: 'array',
      maxItems: TOY_RESOURCE_PHOTO_IDENTITY_FIELDS.length,
      items: resourcePhotoFieldEvidenceResponseSchema(TOY_RESOURCE_PHOTO_IDENTITY_FIELDS),
    },
    lookupQuery: { anyOf: [toyResourcePhotoLookupQueryResponseSchema, { type: 'null' }] },
  },
);
const bookResourcePhotoCandidateResponseSchema = strictObjectSchema(
  ['data', 'fieldEvidence', 'lookupQuery'],
  {
    data: bookResourcePhotoDataResponseSchema,
    fieldEvidence: {
      type: 'array',
      maxItems: BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS.length,
      items: resourcePhotoFieldEvidenceResponseSchema(BOOK_RESOURCE_PHOTO_IDENTITY_FIELDS),
    },
    lookupQuery: { anyOf: [bookResourcePhotoLookupQueryResponseSchema, { type: 'null' }] },
  },
);
const toyResourcePhotoIntakePreviewResponseSchema = strictObjectSchema(
  ['resourceKind', 'classification', 'insufficient', 'candidates', 'metadata'],
  {
    resourceKind: { type: 'string', const: 'toy' },
    classification: resourcePhotoClassificationResponseSchema,
    insufficient: { type: 'boolean' },
    candidates: {
      type: 'array',
      maxItems: MAX_RESOURCE_PHOTO_CANDIDATES,
      items: toyResourcePhotoCandidateResponseSchema,
    },
    metadata: resourcePhotoMetadataResponseSchema,
  },
);
const bookResourcePhotoIntakePreviewResponseSchema = strictObjectSchema(
  ['resourceKind', 'classification', 'insufficient', 'candidates', 'metadata'],
  {
    resourceKind: { type: 'string', const: 'book' },
    classification: resourcePhotoClassificationResponseSchema,
    insufficient: { type: 'boolean' },
    candidates: {
      type: 'array',
      maxItems: MAX_RESOURCE_PHOTO_CANDIDATES,
      items: bookResourcePhotoCandidateResponseSchema,
    },
    metadata: resourcePhotoMetadataResponseSchema,
  },
);
const resourcePhotoIntakePreviewResponseSchema = {
  anyOf: [
    toyResourcePhotoIntakePreviewResponseSchema,
    bookResourcePhotoIntakePreviewResponseSchema,
  ],
} as const;

const childResourceIdSchema = {
  type: 'string',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
} as const;
const childResourceIdempotencyKeySchema = {
  type: 'string',
  pattern: '^[A-Za-z0-9_-]{43}$',
} as const;
const childResourceNullableTextSchema = {
  // Keep null first: Ajv's coercion inside `anyOf` is not rolled back after a
  // successful string branch, so string-first would turn JSON null into ''.
  anyOf: [{ type: 'null' }, { type: 'string' }],
} as const;
const childResourceNullableIdSchema = {
  anyOf: [{ type: 'null' }, childResourceIdSchema],
} as const;
const childResourceStringArraySchema = {
  type: 'array',
  items: { type: 'string' },
} as const;
const childResourceAgeRangeSchema = strictObjectSchema(['minimumMonths', 'maximumMonths'], {
  minimumMonths: {
    // A union type lets Ajv recognize an already-valid integer before trying
    // coercion. With a null-first `anyOf`, JSON numeric 0 was coerced to null.
    type: ['integer', 'null'],
    minimum: 0,
    maximum: 216,
  },
  maximumMonths: {
    type: ['integer', 'null'],
    minimum: 0,
    maximum: 216,
  },
});
const childResourceCatalogSourceSchema = {
  anyOf: [
    { type: 'null' },
    strictObjectSchema(['providerId', 'candidateId', 'retrievedAt'], {
      providerId: { type: 'string', minLength: 1, maxLength: 80 },
      candidateId: { type: 'string', minLength: 1, maxLength: 200 },
      retrievedAt: { type: 'string', minLength: 1, maxLength: 64 },
    }),
  ],
} as const;
const childResourceFieldSourceSchema = strictObjectSchema(
  ['field', 'origin', 'providerId', 'sourceUrl'],
  {
    field: { type: 'string', minLength: 1, maxLength: 80 },
    origin: { type: 'string', enum: ['user', 'catalog'] },
    providerId: childResourceNullableTextSchema,
    sourceUrl: childResourceNullableTextSchema,
  },
);
const childResourceFieldSourcesSchema = {
  type: 'array',
  maxItems: 48,
  items: childResourceFieldSourceSchema,
} as const;

const toyDataSchema = strictObjectSchema(
  [
    'name',
    'brand',
    'series',
    'model',
    'barcode',
    'manufacturer',
    'toyType',
    'playDescription',
    'material',
    'recommendedAge',
    'safetyNotes',
    'acquiredOn',
    'acquisitionMethod',
    'tags',
    'notes',
    'imageUrl',
    'catalogSource',
    'fieldSources',
  ],
  {
    name: { type: 'string', minLength: 1, maxLength: 200 },
    brand: childResourceNullableTextSchema,
    series: childResourceNullableTextSchema,
    model: childResourceNullableTextSchema,
    barcode: childResourceNullableTextSchema,
    manufacturer: childResourceNullableTextSchema,
    toyType: childResourceNullableTextSchema,
    playDescription: childResourceNullableTextSchema,
    material: childResourceNullableTextSchema,
    recommendedAge: childResourceAgeRangeSchema,
    safetyNotes: childResourceNullableTextSchema,
    acquiredOn: childResourceNullableTextSchema,
    acquisitionMethod: childResourceNullableTextSchema,
    tags: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 60 } },
    notes: childResourceNullableTextSchema,
    imageUrl: childResourceNullableTextSchema,
    catalogSource: childResourceCatalogSourceSchema,
    fieldSources: {
      ...childResourceFieldSourcesSchema,
      maxItems: 32,
    },
  },
);
const toyRecordResponseSchema = strictObjectSchema(
  ['toyId', 'version', 'status', 'toy', 'createdAt', 'updatedAt'],
  {
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    toy: toyDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: 'string' },
  },
);
const toyAbilityDataSchema = strictObjectSchema(
  ['dimension', 'summary', 'sourceType', 'evidenceLevel', 'derivation', 'sourceUrls', 'notes'],
  {
    dimension: {
      type: 'string',
      enum: [
        'fine_motor',
        'gross_motor_coordination',
        'visual_spatial',
        'cognitive_problem_solving',
        'language_communication',
        'attention_executive_function',
        'social_emotional_cooperation',
        'imagination_creativity',
        'sensory_exploration',
      ],
    },
    summary: { type: 'string', minLength: 1, maxLength: 1_000 },
    sourceType: {
      type: 'string',
      enum: ['professional_standard', 'manufacturer', 'retailer', 'general_web', 'model_inference'],
    },
    evidenceLevel: {
      type: 'string',
      enum: ['professional', 'manufacturer', 'general_web', 'inference_only'],
    },
    derivation: { type: 'string', enum: ['source_statement', 'model_inference'] },
    sourceUrls: { type: 'array', maxItems: 8, items: { type: 'string' } },
    notes: childResourceNullableTextSchema,
  },
);
const toyAbilityResponseSchema = strictObjectSchema(
  ['abilityLinkId', 'toyId', 'version', 'link', 'createdAt', 'updatedAt'],
  {
    abilityLinkId: childResourceIdSchema,
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    link: toyAbilityDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);
const toyChallengeDataSchema = strictObjectSchema(['title', 'successCriteria', 'sortOrder'], {
  title: { type: 'string', minLength: 1, maxLength: 160 },
  successCriteria: childResourceNullableTextSchema,
  sortOrder: { type: 'integer', minimum: 0, maximum: 10_000 },
});
const toyChallengeResponseSchema = strictObjectSchema(
  ['challengeId', 'toyId', 'version', 'status', 'challenge', 'createdAt', 'updatedAt'],
  {
    challengeId: childResourceIdSchema,
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'retired'] },
    challenge: toyChallengeDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    retiredAt: { type: 'string' },
  },
);
const observationStageSchema = {
  type: 'string',
  enum: [
    'introduced',
    'exploring',
    'completed_with_support',
    'completed_independently',
    'repeated_independently',
  ],
} as const;
const toyPlayEventDataSchema = strictObjectSchema(
  ['occurredOn', 'challengeId', 'playMode', 'observationStage', 'notes'],
  {
    occurredOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    challengeId: childResourceNullableIdSchema,
    playMode: { type: 'string', enum: ['guided', 'independent', 'shared', 'other'] },
    observationStage: observationStageSchema,
    notes: childResourceNullableTextSchema,
  },
);
const toyPlayEventResponseSchema = strictObjectSchema(
  ['eventId', 'toyId', 'version', 'event', 'createdAt', 'updatedAt'],
  {
    eventId: childResourceIdSchema,
    toyId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    event: toyPlayEventDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);

const bookDataSchema = strictObjectSchema(
  [
    'title',
    'subtitle',
    'authors',
    'translators',
    'illustrators',
    'publisher',
    'publishedOn',
    'edition',
    'binding',
    'pageCount',
    'language',
    'isbn10',
    'isbn13',
    'series',
    'volumeNumber',
    'subjects',
    'bookType',
    'recommendedAge',
    'description',
    'coverUrl',
    'acquiredOn',
    'acquisitionMethod',
    'tags',
    'notes',
    'catalogSource',
    'fieldSources',
  ],
  {
    title: { type: 'string', minLength: 1, maxLength: 300 },
    subtitle: childResourceNullableTextSchema,
    authors: childResourceStringArraySchema,
    translators: childResourceStringArraySchema,
    illustrators: childResourceStringArraySchema,
    publisher: childResourceNullableTextSchema,
    publishedOn: childResourceNullableTextSchema,
    edition: childResourceNullableTextSchema,
    binding: childResourceNullableTextSchema,
    pageCount: {
      type: ['integer', 'null'],
      minimum: 1,
      maximum: 100_000,
    },
    language: { type: 'string', minLength: 2, maxLength: 35 },
    isbn10: childResourceNullableTextSchema,
    isbn13: childResourceNullableTextSchema,
    series: childResourceNullableTextSchema,
    volumeNumber: childResourceNullableTextSchema,
    subjects: { type: 'array', maxItems: 32, items: { type: 'string', maxLength: 100 } },
    bookType: childResourceNullableTextSchema,
    recommendedAge: childResourceAgeRangeSchema,
    description: childResourceNullableTextSchema,
    coverUrl: childResourceNullableTextSchema,
    acquiredOn: childResourceNullableTextSchema,
    acquisitionMethod: childResourceNullableTextSchema,
    tags: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 60 } },
    notes: childResourceNullableTextSchema,
    catalogSource: childResourceCatalogSourceSchema,
    fieldSources: childResourceFieldSourcesSchema,
  },
);
const bookRecordResponseSchema = strictObjectSchema(
  ['bookId', 'version', 'status', 'book', 'createdAt', 'updatedAt'],
  {
    bookId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    book: bookDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: 'string' },
  },
);
const bookGoalDataSchema = strictObjectSchema(['type', 'title', 'successCriteria', 'sortOrder'], {
  type: { type: 'string', enum: ['reading', 'comprehension'] },
  title: { type: 'string', minLength: 1, maxLength: 160 },
  successCriteria: childResourceNullableTextSchema,
  sortOrder: { type: 'integer', minimum: 0, maximum: 10_000 },
});
const bookGoalResponseSchema = strictObjectSchema(
  ['goalId', 'bookId', 'version', 'status', 'goal', 'createdAt', 'updatedAt'],
  {
    goalId: childResourceIdSchema,
    bookId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'retired'] },
    goal: bookGoalDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    retiredAt: { type: 'string' },
  },
);
const bookReadingEventDataSchema = strictObjectSchema(
  ['occurredOn', 'goalId', 'readingMode', 'observationStage', 'comprehensionSignals', 'notes'],
  {
    occurredOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    goalId: childResourceNullableIdSchema,
    readingMode: {
      type: 'string',
      enum: [
        'co_reading',
        'listening',
        'independent_browsing',
        'independent_reading',
        'discussion',
      ],
    },
    observationStage: observationStageSchema,
    comprehensionSignals: {
      type: 'array',
      maxItems: 5,
      uniqueItems: true,
      items: {
        type: 'string',
        enum: ['recognition', 'recall', 'retell', 'explanation', 'connection_application'],
      },
    },
    notes: childResourceNullableTextSchema,
  },
);
const bookReadingEventResponseSchema = strictObjectSchema(
  ['eventId', 'bookId', 'version', 'event', 'createdAt', 'updatedAt'],
  {
    eventId: childResourceIdSchema,
    bookId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    event: bookReadingEventDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
);

const resourceListQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['active', 'archived'] },
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;
const eventListQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;
const toyIdParamsSchema = strictObjectSchema(['toyId'], { toyId: childResourceIdSchema });
const toyAbilityParamsSchema = strictObjectSchema(['toyId', 'abilityLinkId'], {
  toyId: childResourceIdSchema,
  abilityLinkId: childResourceIdSchema,
});
const toyChallengeParamsSchema = strictObjectSchema(['toyId', 'challengeId'], {
  toyId: childResourceIdSchema,
  challengeId: childResourceIdSchema,
});
const toyEventParamsSchema = strictObjectSchema(['toyId', 'eventId'], {
  toyId: childResourceIdSchema,
  eventId: childResourceIdSchema,
});
const bookIdParamsSchema = strictObjectSchema(['bookId'], { bookId: childResourceIdSchema });
const bookGoalParamsSchema = strictObjectSchema(['bookId', 'goalId'], {
  bookId: childResourceIdSchema,
  goalId: childResourceIdSchema,
});
const bookEventParamsSchema = strictObjectSchema(['bookId', 'eventId'], {
  bookId: childResourceIdSchema,
  eventId: childResourceIdSchema,
});
const expectedVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});
const cascadeDeleteBodySchema = strictObjectSchema(['expectedVersion', 'confirmCascade'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  confirmCascade: { type: 'boolean', const: true },
});
const deletedResponseSchema = strictObjectSchema(['deleted'], {
  deleted: { type: 'boolean', const: true },
});
const createToyBodySchema = strictObjectSchema(['idempotencyKey', 'toy'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  toy: toyDataSchema,
});
const updateToyBodySchema = strictObjectSchema(['expectedVersion', 'toy'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  toy: toyDataSchema,
});
const createBookBodySchema = strictObjectSchema(['idempotencyKey', 'book'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  book: bookDataSchema,
});
const updateBookBodySchema = strictObjectSchema(['expectedVersion', 'book'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  book: bookDataSchema,
});
const createToyAbilityBodySchema = strictObjectSchema(['idempotencyKey', 'abilityLink'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  abilityLink: toyAbilityDataSchema,
});
const updateToyAbilityBodySchema = strictObjectSchema(['expectedVersion', 'abilityLink'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  abilityLink: toyAbilityDataSchema,
});
const createToyChallengeBodySchema = strictObjectSchema(['idempotencyKey', 'challenge'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  challenge: toyChallengeDataSchema,
});
const updateToyChallengeBodySchema = strictObjectSchema(['expectedVersion', 'challenge'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  challenge: toyChallengeDataSchema,
});
const createToyPlayEventBodySchema = strictObjectSchema(['idempotencyKey', 'event'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  event: toyPlayEventDataSchema,
});
const updateToyPlayEventBodySchema = strictObjectSchema(['expectedVersion', 'event'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  event: toyPlayEventDataSchema,
});
const createBookGoalBodySchema = strictObjectSchema(['idempotencyKey', 'goal'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  goal: bookGoalDataSchema,
});
const updateBookGoalBodySchema = strictObjectSchema(['expectedVersion', 'goal'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  goal: bookGoalDataSchema,
});
const createBookReadingEventBodySchema = strictObjectSchema(['idempotencyKey', 'event'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  event: bookReadingEventDataSchema,
});
const updateBookReadingEventBodySchema = strictObjectSchema(['expectedVersion', 'event'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  event: bookReadingEventDataSchema,
});

const toyMutationResponseSchema = strictObjectSchema(['toy'], { toy: toyRecordResponseSchema });
const toyPageResponseSchema = strictObjectSchema(['items', 'nextCursor'], {
  items: { type: 'array', maxItems: 50, items: toyRecordResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});
const toyAbilityListResponseSchema = strictObjectSchema(['abilityLinks'], {
  abilityLinks: { type: 'array', items: toyAbilityResponseSchema },
});
const toyAbilityMutationResponseSchema = strictObjectSchema(['abilityLink'], {
  abilityLink: toyAbilityResponseSchema,
});
const toyChallengeListResponseSchema = strictObjectSchema(['challenges'], {
  challenges: { type: 'array', items: toyChallengeResponseSchema },
});
const toyChallengeMutationResponseSchema = strictObjectSchema(['challenge'], {
  challenge: toyChallengeResponseSchema,
});
const toyPlayEventPageResponseSchema = strictObjectSchema(['playEvents', 'nextCursor'], {
  playEvents: { type: 'array', maxItems: 50, items: toyPlayEventResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});
const toyPlayEventMutationResponseSchema = strictObjectSchema(['playEvent'], {
  playEvent: toyPlayEventResponseSchema,
});
const toyDetailResponseSchema = strictObjectSchema(
  ['toy', 'abilityLinks', 'challenges', 'playEvents', 'nextEventCursor'],
  {
    toy: toyRecordResponseSchema,
    abilityLinks: { type: 'array', items: toyAbilityResponseSchema },
    challenges: { type: 'array', items: toyChallengeResponseSchema },
    playEvents: { type: 'array', maxItems: 50, items: toyPlayEventResponseSchema },
    nextEventCursor: childResourceNullableTextSchema,
  },
);
const bookMutationResponseSchema = strictObjectSchema(['book'], { book: bookRecordResponseSchema });
const bookPageResponseSchema = strictObjectSchema(['items', 'nextCursor'], {
  items: { type: 'array', maxItems: 50, items: bookRecordResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});
const bookGoalListResponseSchema = strictObjectSchema(['goals'], {
  goals: { type: 'array', items: bookGoalResponseSchema },
});
const bookGoalMutationResponseSchema = strictObjectSchema(['goal'], {
  goal: bookGoalResponseSchema,
});
const bookReadingEventPageResponseSchema = strictObjectSchema(['readingEvents', 'nextCursor'], {
  readingEvents: { type: 'array', maxItems: 50, items: bookReadingEventResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});
const bookReadingEventMutationResponseSchema = strictObjectSchema(['readingEvent'], {
  readingEvent: bookReadingEventResponseSchema,
});
const bookDetailResponseSchema = strictObjectSchema(
  ['book', 'goals', 'readingEvents', 'nextEventCursor'],
  {
    book: bookRecordResponseSchema,
    goals: { type: 'array', items: bookGoalResponseSchema },
    readingEvents: { type: 'array', maxItems: 50, items: bookReadingEventResponseSchema },
    nextEventCursor: childResourceNullableTextSchema,
  },
);

const reviewInboxQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;
const reviewInboxItemIdSchema = {
  type: 'string',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
} as const;
const reviewInboxSubjectIdSchema = {
  type: 'string',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
} as const;
const reviewInboxItemParamsSchema = strictObjectSchema(['itemId'], {
  itemId: reviewInboxItemIdSchema,
});
const reviewInboxItemResponseSchema = strictObjectSchema(
  [
    'itemId',
    'subjectKind',
    'subjectId',
    'subjectVersion',
    'action',
    'requiredRole',
    'status',
    'read',
    'canAct',
    'createdAt',
    'updatedAt',
  ],
  {
    itemId: reviewInboxItemIdSchema,
    subjectKind: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS] },
    subjectId: reviewInboxSubjectIdSchema,
    subjectVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    action: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_ACTIONS] },
    requiredRole: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_REQUIRED_ROLES] },
    status: { type: 'string', const: 'open' },
    read: { type: 'boolean' },
    canAct: { type: 'boolean' },
    createdAt: { type: 'string', minLength: 1, maxLength: 64 },
    updatedAt: { type: 'string', minLength: 1, maxLength: 64 },
  },
);
const reviewInboxResponseSchema = strictObjectSchema(['items', 'incompleteSources'], {
  items: { type: 'array', maxItems: 50, items: reviewInboxItemResponseSchema },
  incompleteSources: {
    type: 'array',
    maxItems: LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS.length,
    uniqueItems: true,
    items: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS] },
  },
  nextCursor: { type: 'string', minLength: 1, maxLength: 512 },
});

const providerTestResponseSchema = strictObjectSchema(['status'], {
  status: { type: 'string', const: 'ok' },
});

const qualityDiagnosticRunParamsSchema = strictObjectSchema(['requestId'], {
  // The handler intentionally maps malformed, absent and cross-member
  // coordinates to the same non-enumerating response.
  requestId: { type: 'string' },
});

const localRuntimeServiceResponseSchema = strictObjectSchema(
  ['id', 'label', 'status', 'endpoint', 'optional'],
  {
    id: { type: 'string', enum: ['alpha_web', 'anythingllm', 'docling'] },
    label: { type: 'string', enum: ['Alpha Web', 'AnythingLLM', 'Docling'] },
    status: { type: 'string', enum: ['ready', 'unavailable'] },
    endpoint: {
      type: 'string',
      enum: ['https://127.0.0.1:3444', 'http://127.0.0.1:3001', 'http://127.0.0.1:5002'],
    },
    optional: { type: 'boolean' },
  },
);

const localRuntimeStatusResponseSchema = strictObjectSchema(
  ['schemaVersion', 'checkedAt', 'services'],
  {
    schemaVersion: { type: 'string', const: '1' },
    checkedAt: { type: 'string' },
    services: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: localRuntimeServiceResponseSchema,
    },
  },
);

const knowledgeEngineConfigurationBodySchema = strictObjectSchema(
  ['engineId', 'apiKey', 'targetId', 'approvedForLocalKnowledge'],
  {
    engineId: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    apiKey: { type: 'string', minLength: 1, maxLength: 4_096, pattern: '^[!-~]+$' },
    targetId: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$',
    },
    approvedForLocalKnowledge: { type: 'boolean', const: true },
  },
);

const knowledgeEngineTargetBodySchema = strictObjectSchema(
  ['engineId', 'targetId', 'approvedForLocalKnowledge'],
  {
    engineId: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    targetId: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$',
    },
    approvedForLocalKnowledge: { type: 'boolean', const: true },
  },
);

const knowledgeEngineCatalogEntryResponseSchema = strictObjectSchema(
  ['id', 'label', 'endpoint', 'targetLabel'],
  {
    id: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    label: { type: 'string', enum: ['AnythingLLM', 'RAGFlow'] },
    endpoint: {
      type: 'string',
      enum: ['http://127.0.0.1:3001', 'http://127.0.0.1:9380'],
    },
    targetLabel: { type: 'string', enum: ['Workspace Slug', 'Dataset ID'] },
  },
);

const knowledgeEngineStateResponseSchema = strictObjectSchema(
  [
    'engineId',
    'label',
    'configured',
    'canManage',
    'endpoint',
    'targetId',
    'targetLabel',
    'engines',
    'persistence',
    'usage',
  ],
  {
    engineId: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    label: { type: 'string', enum: ['AnythingLLM', 'RAGFlow'] },
    configured: { type: 'boolean' },
    canManage: { type: 'boolean' },
    endpoint: {
      type: 'string',
      enum: ['http://127.0.0.1:3001', 'http://127.0.0.1:9380'],
    },
    targetId: { anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }] },
    targetLabel: { type: 'string', enum: ['Workspace Slug', 'Dataset ID'] },
    engines: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: knowledgeEngineCatalogEntryResponseSchema,
    },
    persistence: { type: 'string', const: 'local_private_file' },
    usage: { type: 'string', const: 'conversation_and_preview' },
  },
);

const knowledgeRetrievalPreviewBodySchema = strictObjectSchema(['query'], {
  query: { type: 'string', minLength: 1, maxLength: 4_000 },
});

const knowledgeRetrievalChunkResponseSchema = strictObjectSchema(
  ['id', 'documentId', 'documentName', 'content', 'similarity'],
  {
    id: { type: 'string', minLength: 1, maxLength: 256 },
    documentId: { type: 'string', minLength: 1, maxLength: 64 },
    documentName: { type: 'string', minLength: 1, maxLength: 1_024 },
    content: { type: 'string', minLength: 1, maxLength: 24_000 },
    similarity: { type: 'number', minimum: 0, maximum: 1 },
  },
);

const knowledgeRetrievalPreviewResponseSchema = strictObjectSchema(
  ['engine', 'targetId', 'total', 'chunks'],
  {
    engine: { type: 'string', enum: ['anythingllm', 'ragflow'] },
    targetId: { type: 'string', minLength: 1, maxLength: 128 },
    total: { type: 'integer', minimum: 0 },
    chunks: {
      type: 'array',
      maxItems: 6,
      items: knowledgeRetrievalChunkResponseSchema,
    },
  },
);

const knowledgeSourceVersionParamsSchema = strictObjectSchema(['versionId'], {
  versionId: {
    type: 'string',
    pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  },
});

const knowledgeSourceDraftBodySchema = strictObjectSchema(
  [
    'sourceKey',
    'sourceType',
    'title',
    'versionLabel',
    'publisher',
    'source',
    'approvedForKnowledge',
  ],
  {
    sourceKey: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
      pattern: '^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$',
    },
    sourceType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES] },
    title: { type: 'string', minLength: 1, maxLength: 512 },
    versionLabel: { type: 'string', minLength: 1, maxLength: 128 },
    publisher: { type: 'string', minLength: 1, maxLength: 256 },
    documentNumber: { type: 'string', minLength: 1, maxLength: 128 },
    publishedOn: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    effectiveOn: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    sourceUrl: { type: 'string', minLength: 1, maxLength: 2_048 },
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES] },
      dataBase64: {
        type: 'string',
        minLength: 1,
        maxLength: LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH,
      },
    }),
    approvedForKnowledge: { type: 'boolean', const: true },
  },
);

const knowledgeSourceMetadataPreviewBodySchema = strictObjectSchema(
  ['source', 'approvedForKnowledge', 'semanticAnalysisConsent'],
  {
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES] },
      dataBase64: {
        type: 'string',
        minLength: 1,
        maxLength: LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH,
      },
    }),
    approvedForKnowledge: { type: 'boolean', const: true },
    semanticAnalysisConsent: { type: 'boolean' },
  },
);

const knowledgeSourceMetadataSuggestionsResponseSchema = strictObjectSchema(
  [
    'sourceKey',
    'sourceType',
    'title',
    'versionLabel',
    'publisher',
    'documentNumber',
    'publishedOn',
    'effectiveOn',
  ],
  {
    sourceKey: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    sourceType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES] },
    title: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    versionLabel: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    publisher: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    documentNumber: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    publishedOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    effectiveOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

const knowledgeSourceMetadataPreviewResponseSchema = strictObjectSchema(
  ['extractionProvider', 'analysisVersion', 'recognizedLineCount', 'suggestions', 'model'],
  {
    extractionProvider: { type: 'string', enum: ['docling_local', 'local_text'] },
    analysisVersion: { type: 'string', const: 'local-alpha-knowledge-metadata-v1' },
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 160 },
    suggestions: knowledgeSourceMetadataSuggestionsResponseSchema,
    model: strictObjectSchema(['status', 'failureCode'], {
      status: {
        type: 'string',
        enum: ['applied', 'not_requested', 'not_configured', 'failed'],
      },
      failureCode: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    }),
  },
);

const knowledgeSourcePublishBodySchema = strictObjectSchema(
  ['expectedRevision', 'approvedForPublication'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    approvedForPublication: { type: 'boolean', const: true },
  },
);

const knowledgeSourceRevisionBodySchema = strictObjectSchema(['expectedRevision'], {
  expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const knowledgeSourceDraftDeleteBodySchema = strictObjectSchema(
  ['expectedRevision', 'confirmation'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmation: { type: 'string', const: '永久删除知识资料草稿' },
  },
);

const knowledgeSourceWithdrawBodySchema = strictObjectSchema(['expectedRevision', 'confirmation'], {
  expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  confirmation: { type: 'string', const: '撤回并清理知识资料' },
});

const knowledgeSourceCleanupRetryBodySchema = strictObjectSchema(
  ['expectedRevision', 'confirmation'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmation: { type: 'string', const: '重试并清理知识资料' },
  },
);

const knowledgeSourceRebuildBodySchema = strictObjectSchema(
  ['expectedRevision', 'approvedForRebuild'],
  {
    expectedRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    approvedForRebuild: { type: 'boolean', const: true },
  },
);

const knowledgeSourceEngineResponseSchema = strictObjectSchema(
  ['provider', 'workspaceSlug', 'publishedAt'],
  {
    provider: { type: 'string', const: 'anythingllm' },
    workspaceSlug: { type: 'string', minLength: 1, maxLength: 63 },
    publishedAt: { type: 'string' },
  },
);

const knowledgeSourceResponseSchema = strictObjectSchema(
  [
    'versionId',
    'sourceKey',
    'sourceType',
    'title',
    'versionLabel',
    'publisher',
    'documentNumber',
    'publishedOn',
    'effectiveOn',
    'sourceUrl',
    'status',
    'contentSha256',
    'fileName',
    'mimeType',
    'sizeBytes',
    'createdAt',
    'engine',
    'recordRevision',
    'sourceAvailable',
    'syncState',
    'lastSyncAt',
  ],
  {
    versionId: { type: 'string' },
    sourceKey: { type: 'string' },
    sourceType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES] },
    title: { type: 'string' },
    versionLabel: { type: 'string' },
    publisher: { type: 'string' },
    documentNumber: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    publishedOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    effectiveOn: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    sourceUrl: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    status: { type: 'string', enum: ['draft', 'published', 'superseded', 'withdrawn'] },
    contentSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    fileName: { type: 'string' },
    mimeType: { type: 'string', enum: [...LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES] },
    sizeBytes: {
      type: 'integer',
      minimum: 1,
      maximum: MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES,
    },
    createdAt: { type: 'string' },
    engine: { anyOf: [knowledgeSourceEngineResponseSchema, { type: 'null' }] },
    recordRevision: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    sourceAvailable: { type: 'boolean' },
    syncState: {
      anyOf: [
        {
          type: 'string',
          enum: [
            'publish_pending',
            'indexed',
            'remote_missing',
            'ambiguous',
            'unavailable',
            'cleanup_pending',
            'cleanup_failed',
            'cleanup_complete',
          ],
        },
        { type: 'null' },
      ],
    },
    lastSyncAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

const knowledgeSourceCollectionResponseSchema = strictObjectSchema(
  ['canManage', 'engineConfigured', 'publishSupported', 'managedRetrievalEnforced', 'sources'],
  {
    canManage: { type: 'boolean' },
    engineConfigured: { type: 'boolean' },
    publishSupported: { type: 'boolean' },
    managedRetrievalEnforced: { type: 'boolean' },
    sources: {
      type: 'array',
      maxItems: 256,
      items: knowledgeSourceResponseSchema,
    },
  },
);

const childGrowthJournalDataSchema = strictObjectSchema(
  ['observedAt', 'interests', 'routineNotes'],
  {
    observedAt: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    interests: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', minLength: 1, maxLength: 80 },
    },
    routineNotes: { type: 'string', maxLength: 2_000 },
  },
);

const childGrowthJournalRecordResponseSchema = strictObjectSchema(
  ['journalId', 'version', 'status', 'journal', 'createdAt', 'updatedAt'],
  {
    journalId: childResourceIdSchema,
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['active', 'archived'] },
    journal: childGrowthJournalDataSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: 'string' },
  },
);

const childGrowthJournalListQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['active', 'archived', 'all'] },
    from: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    to: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;

const childGrowthJournalIdParamsSchema = strictObjectSchema(['journalId'], {
  journalId: childResourceIdSchema,
});
const createChildGrowthJournalBodySchema = strictObjectSchema(['idempotencyKey', 'journal'], {
  idempotencyKey: childResourceIdempotencyKeySchema,
  journal: childGrowthJournalDataSchema,
});
const updateChildGrowthJournalBodySchema = strictObjectSchema(['expectedVersion', 'journal'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  journal: childGrowthJournalDataSchema,
});
const deleteChildGrowthJournalBodySchema = strictObjectSchema(
  ['expectedVersion', 'confirmPermanentDeletion'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmPermanentDeletion: { type: 'boolean', const: true },
  },
);
const childGrowthJournalMutationResponseSchema = strictObjectSchema(['journal'], {
  journal: childGrowthJournalRecordResponseSchema,
});
const childGrowthJournalPageResponseSchema = strictObjectSchema(['items', 'nextCursor'], {
  items: { type: 'array', maxItems: 50, items: childGrowthJournalRecordResponseSchema },
  nextCursor: childResourceNullableTextSchema,
});

const childProfileIdentityDataSchema = strictObjectSchema(['nickname', 'birthDate'], {
  nickname: { type: 'string', minLength: 1, maxLength: 64 },
  birthDate: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
});

const childProfileCompleteDataSchema = strictObjectSchema(
  ['nickname', 'birthDate', 'observedAt', 'interests', 'routineNotes'],
  {
    nickname: { type: 'string', minLength: 1, maxLength: 64 },
    birthDate: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    observedAt: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    interests: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', minLength: 1, maxLength: 80 },
    },
    routineNotes: { type: 'string', maxLength: 2_000 },
  },
);

const childProfileDataSchema = {
  anyOf: [childProfileIdentityDataSchema, childProfileCompleteDataSchema],
} as const;

const childProfileDraftBodySchema = strictObjectSchema(['expectedVersion', 'profile'], {
  expectedVersion: { type: 'integer', minimum: 0, maximum: 2_147_483_647 },
  profile: childProfileCompleteDataSchema,
});

const childProfileIdentityDraftBodySchema = strictObjectSchema(['expectedVersion', 'identity'], {
  expectedVersion: { type: 'integer', minimum: 0, maximum: 2_147_483_647 },
  identity: childProfileIdentityDataSchema,
});

const childProfileObservationDraftBodySchema = strictObjectSchema(
  ['expectedVersion', 'observation'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    observation: strictObjectSchema(['observedAt', 'interests', 'routineNotes'], {
      observedAt: {
        type: 'string',
        minLength: 10,
        maxLength: 10,
        pattern: '^\\d{4}-\\d{2}-\\d{2}$',
      },
      interests: {
        type: 'array',
        maxItems: 12,
        uniqueItems: true,
        items: { type: 'string', minLength: 1, maxLength: 80 },
      },
      routineNotes: { type: 'string', maxLength: 2_000 },
    }),
  },
);

const childProfileVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const childProfileSnapshotResponseSchema = strictObjectSchema(
  ['version', 'status', 'profile', 'updatedAt', 'confirmedAt'],
  {
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['draft', 'confirmed'] },
    profile: childProfileDataSchema,
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

const childProfileHistoryEntryResponseSchema = strictObjectSchema(
  ['version', 'status', 'profile', 'updatedAt', 'confirmedAt', 'retiredAt', 'retirementReason'],
  {
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['draft', 'confirmed', 'superseded'] },
    profile: childProfileDataSchema,
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    retiredAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    retirementReason: {
      anyOf: [
        { type: 'string', enum: [...LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS] },
        { type: 'null' },
      ],
    },
  },
);

const childProfileStateResponseSchema = strictObjectSchema(
  [
    'version',
    'canEdit',
    'canConfirm',
    'canDiscardDraft',
    'canDeactivateConfirmed',
    'draft',
    'confirmed',
    'history',
  ],
  {
    version: { type: 'integer', minimum: 0 },
    canEdit: { type: 'boolean' },
    canConfirm: { type: 'boolean' },
    canDiscardDraft: { type: 'boolean' },
    canDeactivateConfirmed: { type: 'boolean' },
    draft: { anyOf: [childProfileSnapshotResponseSchema, { type: 'null' }] },
    confirmed: { anyOf: [childProfileSnapshotResponseSchema, { type: 'null' }] },
    history: {
      type: 'array',
      maxItems: LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT,
      items: childProfileHistoryEntryResponseSchema,
    },
  },
);

const asq3DomainResultSchema = strictObjectSchema(['score', 'result'], {
  score: { type: 'number', minimum: 0, maximum: 60 },
  result: { type: 'string', enum: ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'] },
});

const asq3DomainsSchema = strictObjectSchema(
  ['communication', 'grossMotor', 'fineMotor', 'problemSolving', 'personalSocial'],
  {
    communication: asq3DomainResultSchema,
    grossMotor: asq3DomainResultSchema,
    fineMotor: asq3DomainResultSchema,
    problemSolving: asq3DomainResultSchema,
    personalSocial: asq3DomainResultSchema,
  },
);

const asq3ReportDataSchema = strictObjectSchema(
  ['questionnaireIntervalMonths', 'assessmentDate', 'domains', 'notes'],
  {
    questionnaireIntervalMonths: {
      type: 'number',
      enum: [...LOCAL_PILOT_ASQ3_INTERVAL_MONTHS],
    },
    assessmentDate: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    domains: asq3DomainsSchema,
    notes: { type: 'string', maxLength: 2_000 },
  },
);

const asq3SourceMimeTypeSchema = {
  type: 'string',
  enum: ['application/pdf', 'image/jpeg', 'image/png'],
} as const;

const asq3OcrProviderResponseSchema = strictObjectSchema(
  ['id', 'label', 'execution', 'sourceLeavesDevice'],
  {
    id: { type: 'string' },
    label: { type: 'string' },
    execution: { type: 'string', enum: ['local', 'cloud'] },
    sourceLeavesDevice: { type: 'boolean' },
  },
);

const asq3OcrCapabilitiesResponseSchema = strictObjectSchema(
  ['supportedMimeTypes', 'maxInputBytes', 'maxPages'],
  {
    supportedMimeTypes: {
      type: 'array',
      minItems: 1,
      maxItems: LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.length,
      uniqueItems: true,
      items: asq3SourceMimeTypeSchema,
    },
    maxInputBytes: { type: 'integer', minimum: 1, maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
    maxPages: { type: 'integer', minimum: 1, maximum: 1_000 },
  },
);

const localDocumentSemanticStatusResponseSchema = strictObjectSchema(
  ['available', 'selectedProvider', 'execution', 'recognizedTextLeavesDevice'],
  {
    available: { type: 'boolean' },
    selectedProvider: {
      anyOf: [{ type: 'string', enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS] }, { type: 'null' }],
    },
    execution: {
      anyOf: [{ type: 'string', const: 'cloud' }, { type: 'null' }],
    },
    recognizedTextLeavesDevice: { type: 'boolean' },
  },
);

const asq3OcrStatusResponseSchema = strictObjectSchema(
  ['provider', 'capabilities', 'semanticAnalysis', 'documentParsing'],
  {
    provider: asq3OcrProviderResponseSchema,
    capabilities: asq3OcrCapabilitiesResponseSchema,
    semanticAnalysis: localDocumentSemanticStatusResponseSchema,
    documentParsing: strictObjectSchema(
      [
        'selectedParser',
        'available',
        'label',
        'providerId',
        'model',
        'execution',
        'sourceLeavesDevice',
        'supportedMimeTypes',
        'maxInputBytes',
        'fallbackParser',
      ],
      {
        selectedParser: documentParserIdSchema,
        available: { type: 'boolean' },
        label: { type: 'string' },
        providerId: {
          anyOf: [{ type: 'string', enum: ['docling', 'qwen'] }, { type: 'null' }],
        },
        model: {
          anyOf: [
            { type: 'string', enum: [DOCLING_RAW_DOCUMENT_MODEL, 'qwen3.5-ocr'] },
            { type: 'null' },
          ],
        },
        execution: { type: 'string', enum: ['local', 'cloud'] },
        sourceLeavesDevice: { type: 'boolean' },
        supportedMimeTypes: {
          type: 'array',
          minItems: 1,
          maxItems: LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.length,
          uniqueItems: true,
          items: asq3SourceMimeTypeSchema,
        },
        maxInputBytes: {
          type: 'integer',
          minimum: 1,
          maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        },
        fallbackParser: { type: 'string', const: 'local_pipeline' },
      },
    ),
  },
);

const asq3OcrPreviewBodySchema = strictObjectSchema(['source'], {
  source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
    fileName: { type: 'string', minLength: 1, maxLength: 255 },
    mimeType: asq3SourceMimeTypeSchema,
    dataBase64: {
      type: 'string',
      minLength: 4,
      maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
    },
  }),
  cloudDisclosureConsent: { type: 'boolean' },
  semanticAnalysisConsent: { type: 'boolean' },
});

const asq3OcrLocationResponseSchema = strictObjectSchema(['page'], {
  page: { anyOf: [{ type: 'integer', minimum: 1, maximum: 1_000 }, { type: 'null' }] },
});

function asq3OcrCandidateResponseSchema(valueSchema: Readonly<Record<string, unknown>>) {
  return strictObjectSchema(['status', 'confidence', 'locations'], {
    status: { type: 'string', enum: ['suggested', 'uncertain', 'missing'] },
    value: valueSchema,
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    locations: {
      type: 'array',
      maxItems: 3,
      items: asq3OcrLocationResponseSchema,
    },
  });
}

const asq3OcrIntervalCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'integer',
  enum: [...LOCAL_PILOT_ASQ3_INTERVAL_MONTHS],
});
const asq3OcrDateCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'string',
  minLength: 10,
  maxLength: 10,
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
});
const asq3OcrScoreCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'number',
  minimum: 0,
  maximum: 60,
});
const asq3OcrResultCandidateResponseSchema = asq3OcrCandidateResponseSchema({
  type: 'string',
  enum: ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'],
});
const asq3OcrDomainSuggestionsResponseSchema = strictObjectSchema(['score', 'result'], {
  score: asq3OcrScoreCandidateResponseSchema,
  result: asq3OcrResultCandidateResponseSchema,
});
const asq3OcrDomainsSuggestionsResponseSchema = strictObjectSchema(
  ['communication', 'grossMotor', 'fineMotor', 'problemSolving', 'personalSocial'],
  {
    communication: asq3OcrDomainSuggestionsResponseSchema,
    grossMotor: asq3OcrDomainSuggestionsResponseSchema,
    fineMotor: asq3OcrDomainSuggestionsResponseSchema,
    problemSolving: asq3OcrDomainSuggestionsResponseSchema,
    personalSocial: asq3OcrDomainSuggestionsResponseSchema,
  },
);
const asq3OcrSuggestionsResponseSchema = strictObjectSchema(
  ['questionnaireIntervalMonths', 'assessmentDate', 'domains'],
  {
    questionnaireIntervalMonths: asq3OcrIntervalCandidateResponseSchema,
    assessmentDate: asq3OcrDateCandidateResponseSchema,
    domains: asq3OcrDomainsSuggestionsResponseSchema,
  },
);

const localDocumentRoutingResponseSchema = strictObjectSchema(
  ['documentType', 'confidence', 'storageTarget', 'targetAvailable'],
  {
    documentType: { type: 'string', enum: ['asq3_report', 'unknown'] },
    confidence: { type: 'number', minimum: 0, maximum: 100 },
    storageTarget: {
      anyOf: [{ type: 'string', const: 'asq3_report_draft' }, { type: 'null' }],
    },
    targetAvailable: { type: 'boolean' },
  },
);

const localDocumentModelMetadataResponseSchema = strictObjectSchema(
  ['provider', 'model', 'version', 'region', 'retention', 'latencyMs', 'inputUnits', 'outputUnits'],
  {
    provider: { type: 'string', minLength: 1, maxLength: 256 },
    model: { type: 'string', minLength: 1, maxLength: 256 },
    version: { type: 'string', minLength: 1, maxLength: 256 },
    region: { type: 'string', minLength: 1, maxLength: 256 },
    retention: { type: 'string', minLength: 1, maxLength: 256 },
    latencyMs: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] },
    inputUnits: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] },
    outputUnits: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] },
  },
);

const localDocumentModelResponseSchema = strictObjectSchema(['status', 'metadata', 'failureCode'], {
  status: {
    type: 'string',
    enum: ['applied', 'not_configured', 'not_consented', 'failed'],
  },
  metadata: { anyOf: [localDocumentModelMetadataResponseSchema, { type: 'null' }] },
  failureCode: {
    anyOf: [
      {
        type: 'string',
        enum: [
          'PROVIDER_REGION_NOT_APPROVED',
          'PROVIDER_INPUT_INVALID',
          'PROVIDER_PAYLOAD_TOO_LARGE',
          'PROVIDER_PAGE_LIMIT_EXCEEDED',
          'PROVIDER_DURATION_EXCEEDED',
          'PROVIDER_CONFIGURATION_INVALID',
          'PROVIDER_CAPABILITY_UNAVAILABLE',
          'PROVIDER_LOCAL_EXECUTION_FAILED',
          'PROVIDER_ABORTED',
          'PROVIDER_TIMEOUT',
          'PROVIDER_AUTHENTICATION_FAILED',
          'PROVIDER_RATE_LIMITED',
          'PROVIDER_UPSTREAM_UNAVAILABLE',
          'PROVIDER_UPSTREAM_REJECTED',
          'PROVIDER_INVALID_OUTPUT',
          'PROVIDER_FAILURE_UNKNOWN',
        ],
      },
      { type: 'null' },
    ],
  },
});

const localDocumentFieldMappingResponseSchema = strictObjectSchema(
  ['field', 'source', 'literalVerified', 'ocrConfidence', 'locations'],
  {
    field: { type: 'string', enum: [...LOCAL_DOCUMENT_ASQ3_FIELD_PATHS] },
    source: {
      type: 'string',
      enum: [
        'deterministic',
        'document_parser',
        'semantic',
        'agreement',
        'conflict',
        'semantic_rejected',
        'none',
      ],
    },
    literalVerified: { type: 'boolean' },
    ocrConfidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    locations: {
      type: 'array',
      maxItems: 3,
      items: asq3OcrLocationResponseSchema,
    },
  },
);

const asq3OcrPreviewResponseSchema = strictObjectSchema(
  [
    'provider',
    'documentParsing',
    'mapperVersion',
    'analysisVersion',
    'routing',
    'model',
    'recognizedLineCount',
    'candidateCount',
    'suggestions',
    'uncertainFields',
    'missingFields',
    'fieldMappings',
  ],
  {
    provider: asq3OcrProviderResponseSchema,
    documentParsing: strictObjectSchema(
      ['selectedParser', 'appliedParser', 'status', 'failureCode'],
      {
        selectedParser: documentParserIdSchema,
        appliedParser: documentParserIdSchema,
        status: { type: 'string', enum: ['applied', 'fallback'] },
        failureCode: {
          anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
        },
      },
    ),
    mapperVersion: { type: 'string', const: LOCAL_ASQ3_OCR_MAPPER_VERSION },
    analysisVersion: { type: 'string', const: LOCAL_DOCUMENT_UNDERSTANDING_VERSION },
    routing: localDocumentRoutingResponseSchema,
    model: localDocumentModelResponseSchema,
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 4_000 },
    candidateCount: { type: 'integer', minimum: 0, maximum: 12 },
    suggestions: asq3OcrSuggestionsResponseSchema,
    uncertainFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string' },
    },
    missingFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string' },
    },
    fieldMappings: {
      type: 'array',
      minItems: LOCAL_DOCUMENT_ASQ3_FIELD_PATHS.length,
      maxItems: LOCAL_DOCUMENT_ASQ3_FIELD_PATHS.length,
      items: localDocumentFieldMappingResponseSchema,
    },
  },
);

const healthExamParserIdSchema = {
  type: 'string',
  enum: ['local_pipeline', 'docling_local'],
} as const;

const healthExamProcessingStatusResponseSchema = strictObjectSchema(
  [
    'schemaId',
    'registryVersion',
    'parsers',
    'semanticAnalysis',
    'supportedMimeTypes',
    'maxInputBytes',
    'persistenceAvailable',
  ],
  {
    schemaId: { type: 'string', const: 'child-health-exam/v1' },
    registryVersion: { type: 'string', const: 'local-business-schema-registry-v1' },
    parsers: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: strictObjectSchema(['id', 'label', 'available'], {
        id: healthExamParserIdSchema,
        label: { type: 'string' },
        available: { type: 'boolean' },
      }),
    },
    semanticAnalysis: strictObjectSchema(
      ['available', 'selectedProvider', 'recognizedTextLeavesDevice'],
      {
        available: { type: 'boolean' },
        selectedProvider: {
          anyOf: [
            { type: 'string', enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS] },
            { type: 'null' },
          ],
        },
        recognizedTextLeavesDevice: { type: 'boolean' },
      },
    ),
    supportedMimeTypes: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      uniqueItems: true,
      items: asq3SourceMimeTypeSchema,
    },
    maxInputBytes: { type: 'integer', const: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
    persistenceAvailable: { type: 'boolean', const: true },
  },
);

const healthExamPreviewBodySchema = strictObjectSchema(['parser', 'source'], {
  parser: healthExamParserIdSchema,
  source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
    fileName: { type: 'string', minLength: 1, maxLength: 255 },
    mimeType: asq3SourceMimeTypeSchema,
    dataBase64: {
      type: 'string',
      minLength: 4,
      maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
    },
  }),
  semanticAnalysisConsent: { type: 'boolean' },
});

function healthExamCandidateResponseSchema(valueSchema: Readonly<Record<string, unknown>>) {
  return strictObjectSchema(['status', 'confidence', 'pages', 'source'], {
    status: { type: 'string', enum: ['suggested', 'uncertain', 'missing'] },
    value: valueSchema,
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    pages: {
      type: 'array',
      maxItems: 3,
      uniqueItems: true,
      items: { type: 'integer', minimum: 1, maximum: 1_000 },
    },
    source: {
      type: 'string',
      enum: ['deterministic', 'semantic', 'agreement', 'conflict', 'none'],
    },
  });
}

const healthExamDateCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
});
const healthExamDecimalCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'number',
});
const healthExamIntegerCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'integer',
});
const healthExamTextCandidateResponseSchema = healthExamCandidateResponseSchema({
  type: 'string',
  minLength: 1,
  maxLength: 500,
});

const healthExamSuggestionsResponseSchema = strictObjectSchema(
  ['examDate', 'ageMonths', 'measurements', 'assessment', 'followUpDate'],
  {
    examDate: healthExamDateCandidateResponseSchema,
    ageMonths: healthExamIntegerCandidateResponseSchema,
    measurements: strictObjectSchema(
      ['heightCm', 'weightKg', 'headCircumferenceCm', 'teethCount'],
      {
        heightCm: healthExamDecimalCandidateResponseSchema,
        weightKg: healthExamDecimalCandidateResponseSchema,
        headCircumferenceCm: healthExamDecimalCandidateResponseSchema,
        teethCount: healthExamIntegerCandidateResponseSchema,
      },
    ),
    assessment: healthExamTextCandidateResponseSchema,
    followUpDate: healthExamDateCandidateResponseSchema,
  },
);

const healthExamPreviewResponseSchema = strictObjectSchema(
  [
    'provider',
    'documentParsing',
    'analysisVersion',
    'registryVersion',
    'schemaId',
    'routing',
    'model',
    'recognizedLineCount',
    'candidateCount',
    'suggestions',
    'uncertainFields',
    'missingFields',
  ],
  {
    provider: asq3OcrProviderResponseSchema,
    documentParsing: strictObjectSchema(
      ['selectedParser', 'appliedParser', 'status', 'failureCode'],
      {
        selectedParser: healthExamParserIdSchema,
        appliedParser: healthExamParserIdSchema,
        status: { type: 'string', enum: ['applied', 'fallback'] },
        failureCode: {
          anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
        },
      },
    ),
    analysisVersion: { type: 'string', const: 'local-health-exam-understanding-v1' },
    registryVersion: { type: 'string', const: 'local-business-schema-registry-v1' },
    schemaId: { type: 'string', const: 'child-health-exam/v1' },
    routing: strictObjectSchema(
      ['documentType', 'confidence', 'storageTarget', 'targetAvailable'],
      {
        documentType: { type: 'string', enum: ['child_health_exam', 'unknown'] },
        confidence: { type: 'number', minimum: 0, maximum: 100 },
        storageTarget: {
          anyOf: [{ type: 'string', const: 'child_health_exam_draft' }, { type: 'null' }],
        },
        targetAvailable: { type: 'boolean' },
      },
    ),
    model: strictObjectSchema(['status', 'provider', 'model', 'failureCode'], {
      status: {
        type: 'string',
        enum: ['applied', 'not_configured', 'not_consented', 'failed'],
      },
      provider: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      model: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      failureCode: {
        anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
      },
    }),
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 1_000 },
    candidateCount: { type: 'integer', minimum: 0, maximum: 8 },
    suggestions: healthExamSuggestionsResponseSchema,
    uncertainFields: {
      type: 'array',
      maxItems: 8,
      uniqueItems: true,
      items: { type: 'string', enum: [...LOCAL_HEALTH_EXAM_FIELD_PATHS] },
    },
    missingFields: {
      type: 'array',
      maxItems: 8,
      uniqueItems: true,
      items: { type: 'string', enum: [...LOCAL_HEALTH_EXAM_FIELD_PATHS] },
    },
  },
);

const documentIntakePreviewBodySchema = strictObjectSchema(
  ['parser', 'targetDocumentType', 'source'],
  {
    parser: documentParserIdSchema,
    targetDocumentType: {
      type: 'string',
      enum: ['auto', 'asq3_report', 'child_health_exam'],
    },
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: asq3SourceMimeTypeSchema,
      dataBase64: {
        type: 'string',
        minLength: 4,
        maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
      },
    }),
    cloudDisclosureConsent: { type: 'boolean' },
    semanticAnalysisConsent: { type: 'boolean' },
  },
);

const documentIntakeEvidenceResponseSchema = strictObjectSchema(
  ['id', 'text', 'confidence', 'page'],
  {
    id: { type: 'string', pattern: '^[LH][0-9]{4}$' },
    text: { type: 'string', minLength: 1, maxLength: 1_000 },
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    page: { anyOf: [{ type: 'integer', minimum: 1, maximum: 1_000 }, { type: 'null' }] },
  },
);

const documentIntakeFieldResponseSchema = strictObjectSchema(
  [
    'path',
    'label',
    'kind',
    'unit',
    'required',
    'status',
    'value',
    'confidence',
    'source',
    'evidence',
  ],
  {
    path: { type: 'string', minLength: 1, maxLength: 128 },
    label: { type: 'string', minLength: 1, maxLength: 128 },
    kind: { type: 'string', enum: ['date', 'integer', 'decimal', 'text'] },
    unit: { anyOf: [{ type: 'string', minLength: 1, maxLength: 32 }, { type: 'null' }] },
    required: { type: 'boolean' },
    status: { type: 'string', enum: ['suggested', 'uncertain', 'missing'] },
    value: {
      anyOf: [{ type: 'string', maxLength: 2_000 }, { type: 'number' }, { type: 'null' }],
    },
    confidence: {
      anyOf: [{ type: 'number', minimum: 0, maximum: 100 }, { type: 'null' }],
    },
    source: {
      type: 'string',
      enum: [
        'deterministic',
        'document_parser',
        'semantic',
        'agreement',
        'conflict',
        'semantic_rejected',
        'none',
      ],
    },
    evidence: {
      type: 'array',
      maxItems: 3,
      items: documentIntakeEvidenceResponseSchema,
    },
  },
);

const documentIntakePreviewResponseSchema = strictObjectSchema(
  [
    'provider',
    'documentParsing',
    'intakeVersion',
    'registryVersion',
    'stages',
    'routing',
    'classificationCandidates',
    'model',
    'recognizedLineCount',
    'candidateCount',
    'uncertainFields',
    'missingFields',
    'fields',
  ],
  {
    provider: asq3OcrProviderResponseSchema,
    documentParsing: strictObjectSchema(
      ['selectedParser', 'appliedParser', 'status', 'failureCode'],
      {
        selectedParser: documentParserIdSchema,
        appliedParser: documentParserIdSchema,
        status: { type: 'string', enum: ['applied', 'fallback'] },
        failureCode: {
          anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
        },
      },
    ),
    intakeVersion: { type: 'string', const: LOCAL_DOCUMENT_INTAKE_VERSION },
    registryVersion: { type: 'string', const: 'local-business-schema-registry-v1' },
    stages: {
      type: 'array',
      minItems: LOCAL_DOCUMENT_INTAKE_STAGES.length,
      maxItems: LOCAL_DOCUMENT_INTAKE_STAGES.length,
      items: { type: 'string', enum: [...LOCAL_DOCUMENT_INTAKE_STAGES] },
    },
    routing: strictObjectSchema(
      ['documentType', 'confidence', 'source', 'schemaId', 'storageTarget', 'targetAvailable'],
      {
        documentType: {
          type: 'string',
          enum: ['asq3_report', 'child_health_exam', 'unknown'],
        },
        confidence: { type: 'number', minimum: 0, maximum: 100 },
        source: {
          type: 'string',
          enum: ['deterministic', 'semantic', 'document_parser', 'manual', 'unknown'],
        },
        schemaId: {
          anyOf: [
            { type: 'string', enum: ['asq3-report/v1', 'child-health-exam/v1'] },
            { type: 'null' },
          ],
        },
        storageTarget: {
          anyOf: [
            {
              type: 'string',
              enum: ['asq3_report_draft', 'child_health_exam_draft'],
            },
            { type: 'null' },
          ],
        },
        targetAvailable: { type: 'boolean' },
      },
    ),
    classificationCandidates: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: strictObjectSchema(['documentType', 'confidence'], {
        documentType: { type: 'string', enum: ['asq3_report', 'child_health_exam'] },
        confidence: { type: 'number', minimum: 0, maximum: 100 },
      }),
    },
    model: strictObjectSchema(['status', 'provider', 'model', 'failureCode'], {
      status: {
        type: 'string',
        enum: ['applied', 'not_configured', 'not_consented', 'failed'],
      },
      provider: { anyOf: [{ type: 'string', maxLength: 256 }, { type: 'null' }] },
      model: { anyOf: [{ type: 'string', maxLength: 256 }, { type: 'null' }] },
      failureCode: {
        anyOf: [{ type: 'string', minLength: 1, maxLength: 128 }, { type: 'null' }],
      },
    }),
    recognizedLineCount: { type: 'integer', minimum: 0, maximum: 4_000 },
    candidateCount: { type: 'integer', minimum: 0, maximum: 12 },
    uncertainFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', maxLength: 128 },
    },
    missingFields: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', maxLength: 128 },
    },
    fields: { type: 'array', maxItems: 12, items: documentIntakeFieldResponseSchema },
  },
);

const healthExamDataSchema = strictObjectSchema(
  ['examDate', 'ageMonths', 'measurements', 'assessment', 'followUpDate'],
  {
    examDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    ageMonths: { type: 'integer', minimum: 0, maximum: 216 },
    measurements: strictObjectSchema(
      ['heightCm', 'weightKg', 'headCircumferenceCm', 'teethCount'],
      {
        heightCm: { type: 'number', minimum: 20, maximum: 220 },
        weightKg: { type: 'number', minimum: 0.5, maximum: 150 },
        headCircumferenceCm: {
          anyOf: [{ type: 'number', minimum: 15, maximum: 80 }, { type: 'null' }],
        },
        teethCount: {
          anyOf: [{ type: 'integer', minimum: 0, maximum: 32 }, { type: 'null' }],
        },
      },
    ),
    assessment: { type: 'string', maxLength: 2_000 },
    followUpDate: {
      anyOf: [{ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, { type: 'null' }],
    },
  },
);

const healthExamDraftBodySchema = strictObjectSchema(['source', 'exam', 'reviewedAgainstSource'], {
  source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
    fileName: { type: 'string', minLength: 1, maxLength: 255 },
    mimeType: asq3SourceMimeTypeSchema,
    dataBase64: { type: 'string', minLength: 4, maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH },
  }),
  exam: healthExamDataSchema,
  reviewedAgainstSource: { type: 'boolean', const: true },
});

const healthExamDraftUpdateBodySchema = strictObjectSchema(
  ['expectedVersion', 'exam', 'reviewedAgainstSource'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: asq3SourceMimeTypeSchema,
      dataBase64: { type: 'string', minLength: 4, maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH },
    }),
    exam: healthExamDataSchema,
    reviewedAgainstSource: { type: 'boolean', const: true },
  },
);

const healthExamVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const healthExamConfirmBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  reviewedCorrectionDiff: { type: 'boolean', const: true },
});

const healthExamPermanentDeleteBodySchema = strictObjectSchema(
  ['expectedVersion', 'confirmPermanentDeletion'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmPermanentDeletion: { type: 'boolean', const: true },
  },
);

const healthExamIdParamsSchema = strictObjectSchema(['id'], { id: { type: 'string' } });

const healthExamSourceMetadataResponseSchema = strictObjectSchema(
  ['fileName', 'mimeType', 'sizeBytes'],
  {
    fileName: { type: 'string' },
    mimeType: asq3SourceMimeTypeSchema,
    sizeBytes: { type: 'integer', minimum: 1, maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
  },
);

const healthExamResponseSchema = strictObjectSchema(
  [
    'id',
    'schemaId',
    'version',
    'status',
    'exam',
    'source',
    'createdAt',
    'updatedAt',
    'confirmedAt',
    'retiredAt',
    'lineageRootId',
    'correctedFromId',
    'revisionNumber',
    'isCurrent',
    'correctionDiff',
    'canPermanentlyDelete',
  ],
  {
    id: { type: 'string' },
    schemaId: { type: 'string', const: 'child-health-exam/v1' },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    status: { type: 'string', enum: ['draft', 'confirmed', 'superseded'] },
    exam: healthExamDataSchema,
    source: healthExamSourceMetadataResponseSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    retiredAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    lineageRootId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    correctedFromId: {
      anyOf: [{ type: 'string', pattern: UUID_V7_PATTERN.source }, { type: 'null' }],
    },
    revisionNumber: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    isCurrent: { type: 'boolean' },
    correctionDiff: {
      anyOf: [
        strictObjectSchema(['changedFields', 'sourceChanged'], {
          changedFields: {
            type: 'array',
            maxItems: HEALTH_EXAM_CORRECTION_FIELD_PATHS.size,
            uniqueItems: true,
            items: { type: 'string', enum: [...HEALTH_EXAM_CORRECTION_FIELD_PATHS] },
          },
          sourceChanged: { type: 'boolean' },
        }),
        { type: 'null' },
      ],
    },
    canPermanentlyDelete: { type: 'boolean' },
  },
);

const healthExamCollectionResponseSchema = strictObjectSchema(
  ['canEdit', 'canConfirm', 'canDeactivate', 'canDelete', 'reports'],
  {
    canEdit: { type: 'boolean', const: true },
    canConfirm: { type: 'boolean' },
    canDeactivate: { type: 'boolean' },
    canDelete: { type: 'boolean' },
    reports: { type: 'array', maxItems: 256, items: healthExamResponseSchema },
  },
);

const asq3ReportDraftBodySchema = strictObjectSchema(
  ['source', 'report', 'reviewedAgainstSource'],
  {
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: asq3SourceMimeTypeSchema,
      dataBase64: {
        type: 'string',
        minLength: 4,
        maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
      },
    }),
    report: asq3ReportDataSchema,
    reviewedAgainstSource: { type: 'boolean', const: true },
  },
);

const asq3ReportDraftUpdateBodySchema = strictObjectSchema(
  ['expectedVersion', 'report', 'reviewedAgainstSource'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: asq3SourceMimeTypeSchema,
      dataBase64: {
        type: 'string',
        minLength: 4,
        maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
      },
    }),
    report: asq3ReportDataSchema,
    reviewedAgainstSource: { type: 'boolean', const: true },
  },
);

const asq3ReportVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const asq3ReportConfirmBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  reviewedCorrectionDiff: { type: 'boolean', const: true },
});

const asq3ReportPermanentDeleteBodySchema = strictObjectSchema(
  ['expectedVersion', 'confirmPermanentDeletion'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmPermanentDeletion: { type: 'boolean', const: true },
  },
);

const asq3ReportIdParamsSchema = strictObjectSchema(['id'], {
  id: { type: 'string' },
});

const asq3SourceMetadataResponseSchema = strictObjectSchema(['fileName', 'mimeType', 'sizeBytes'], {
  fileName: { type: 'string' },
  mimeType: asq3SourceMimeTypeSchema,
  sizeBytes: { type: 'integer', minimum: 1, maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
});

const asq3ReportResponseSchema = strictObjectSchema(
  [
    'id',
    'version',
    'status',
    'report',
    'source',
    'createdAt',
    'updatedAt',
    'confirmedAt',
    'retiredAt',
    'lineageRootId',
    'correctedFromId',
    'revisionNumber',
    'isCurrent',
    'correctionDiff',
    'canPermanentlyDelete',
  ],
  {
    id: { type: 'string' },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    status: { type: 'string', enum: ['draft', 'confirmed', 'superseded'] },
    report: asq3ReportDataSchema,
    source: asq3SourceMetadataResponseSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    retiredAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    lineageRootId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    correctedFromId: {
      anyOf: [{ type: 'string', pattern: UUID_V7_PATTERN.source }, { type: 'null' }],
    },
    revisionNumber: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    isCurrent: { type: 'boolean' },
    correctionDiff: {
      anyOf: [
        strictObjectSchema(['changedFields', 'sourceChanged'], {
          changedFields: {
            type: 'array',
            maxItems: ASQ3_CORRECTION_FIELD_PATHS.size,
            uniqueItems: true,
            items: { type: 'string', enum: [...ASQ3_CORRECTION_FIELD_PATHS] },
          },
          sourceChanged: { type: 'boolean' },
        }),
        { type: 'null' },
      ],
    },
    canPermanentlyDelete: { type: 'boolean' },
  },
);

const asq3ReportCollectionResponseSchema = strictObjectSchema(
  ['canEdit', 'canConfirm', 'canDeactivate', 'canDelete', 'reports'],
  {
    canEdit: { type: 'boolean', const: true },
    canConfirm: { type: 'boolean' },
    canDeactivate: { type: 'boolean' },
    canDelete: { type: 'boolean' },
    reports: { type: 'array', items: asq3ReportResponseSchema },
  },
);

const conversationIdParamsSchema = strictObjectSchema(['conversationId'], {
  conversationId: { type: 'string' },
});

const conversationTurnParamsSchema = strictObjectSchema(['conversationId', 'requestId'], {
  conversationId: { type: 'string' },
  requestId: { type: 'string' },
});

const nullableFeedbackSchema = {
  anyOf: [{ type: 'string', enum: ['helpful', 'not_helpful'] }, { type: 'null' }],
} as const;
const nullableFeedbackReasonSchema = {
  anyOf: [
    {
      type: 'string',
      enum: ['incorrect', 'not_relevant', 'unclear', 'too_generic', 'unsafe', 'other'],
    },
    { type: 'null' },
  ],
} as const;
const nullableTimestampSchema = {
  anyOf: [{ type: 'string' }, { type: 'null' }],
} as const;
const publicReplySourceSchema = {
  type: 'string',
  enum: ['legacy_unknown', 'local_safety', 'local_policy', 'provider', 'provider_fallback'],
} as const;

const asq3ConversationBindingResponseSchema = strictObjectSchema(['id', 'version'], {
  id: { type: 'string' },
  version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const asq3TurnContextResponseSchema = strictObjectSchema(['id', 'version', 'disclosure'], {
  id: { type: 'string' },
  version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  disclosure: { type: 'string', enum: ['disclosed', 'not_disclosed'] },
});

const healthExamTurnContextResponseSchema = strictObjectSchema(['id', 'version', 'disclosure'], {
  id: { type: 'string' },
  version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  disclosure: { type: 'string', enum: ['disclosed', 'not_disclosed'] },
});

const growthJournalSourceContextResponseSchema = strictObjectSchema(
  ['journalId', 'version', 'observedOn', 'interestsCount', 'hasRoutineNotes'],
  {
    journalId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    observedOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    interestsCount: { type: 'integer', minimum: 0, maximum: 12 },
    hasRoutineNotes: { type: 'boolean' },
  },
);

const growthJournalTurnContextResponseSchema = strictObjectSchema(
  ['status', 'disclosure', 'sources'],
  {
    status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable'] },
    disclosure: { type: 'string', enum: ['provider_context', 'not_disclosed'] },
    sources: {
      type: 'array',
      maxItems: 5,
      items: growthJournalSourceContextResponseSchema,
    },
  },
);

const childResourceEventContextResponseSchema = strictObjectSchema(
  ['eventId', 'version', 'occurredOn'],
  {
    eventId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    occurredOn: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
  },
);

const childResourceSourceContextResponseSchema = strictObjectSchema(
  ['kind', 'resourceId', 'version', 'label', 'events'],
  {
    kind: { type: 'string', enum: ['toy', 'book'] },
    resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    label: { type: 'string', minLength: 1, maxLength: 512 },
    events: {
      type: 'array',
      maxItems: 5,
      items: childResourceEventContextResponseSchema,
    },
  },
);

const childResourceInventorySourceContextResponseSchema = strictObjectSchema(
  ['kind', 'resourceId', 'version', 'label', 'events'],
  {
    kind: { type: 'string', enum: ['toy', 'book'] },
    resourceId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    label: { type: 'string', minLength: 1, maxLength: 512 },
    events: { type: 'array', maxItems: 0, items: childResourceEventContextResponseSchema },
  },
);

const childResourceTurnContextResponseSchema = {
  anyOf: [
    strictObjectSchema(['intent', 'status', 'disclosure', 'sources'], {
      intent: {
        type: 'string',
        enum: ['toy_progress', 'book_reading', 'book_comprehension', 'mixed_progress'],
      },
      status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable'] },
      disclosure: { type: 'string', enum: ['provider_context', 'not_disclosed'] },
      sources: {
        type: 'array',
        maxItems: 5,
        items: childResourceSourceContextResponseSchema,
      },
    }),
    strictObjectSchema(['intent', 'status', 'disclosure', 'sources'], {
      intent: {
        type: 'string',
        enum: ['toy_inventory', 'book_inventory', 'mixed_inventory'],
      },
      status: { type: 'string', enum: ['retrieved', 'no_match', 'unavailable'] },
      disclosure: { type: 'string', const: 'not_disclosed' },
      sources: {
        type: 'array',
        maxItems: 5,
        items: childResourceInventorySourceContextResponseSchema,
      },
    }),
  ],
} as const;

const turnFeedbackBodySchema = strictObjectSchema(['feedback', 'reason'], {
  feedback: nullableFeedbackSchema,
  reason: nullableFeedbackReasonSchema,
});

const conversationSummaryResponseSchema = strictObjectSchema(
  [
    'conversationId',
    'title',
    'providerId',
    'model',
    'createdAt',
    'lastActivityAt',
    'turnCount',
    'legacy',
    'asq3Report',
    'lastReplySource',
  ],
  {
    conversationId: { type: 'string' },
    title: { type: 'string' },
    providerId: { type: 'string', enum: [...LOCAL_ALPHA_GENERATION_PROVIDERS, 'legacy'] },
    model: { type: 'string' },
    createdAt: { type: 'string' },
    lastActivityAt: { type: 'string' },
    turnCount: { type: 'integer', minimum: 1 },
    legacy: { type: 'boolean' },
    asq3Report: { anyOf: [asq3ConversationBindingResponseSchema, { type: 'null' }] },
    lastReplySource: { anyOf: [publicReplySourceSchema, { type: 'null' }] },
  },
);

const conversationListResponseSchema = strictObjectSchema(['conversations'], {
  conversations: {
    type: 'array',
    maxItems: 20,
    items: conversationSummaryResponseSchema,
  },
});

const workspaceTurnResponseSchema = strictObjectSchema(
  [
    'conversationId',
    'requestId',
    'request',
    'reply',
    'replySource',
    'childProfileVersionUsed',
    'asq3ReportContext',
    'healthExamContext',
    'growthJournalContext',
    'childResourceContext',
    'createdAt',
    'replayed',
    'feedback',
    'feedbackReason',
    'feedbackAt',
  ],
  {
    conversationId: { type: 'string' },
    requestId: { type: 'string' },
    request: { type: 'string' },
    reply: { type: 'string' },
    replySource: publicReplySourceSchema,
    childProfileVersionUsed: {
      anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }],
    },
    asq3ReportContext: { anyOf: [asq3TurnContextResponseSchema, { type: 'null' }] },
    healthExamContext: { anyOf: [healthExamTurnContextResponseSchema, { type: 'null' }] },
    growthJournalContext: {
      anyOf: [growthJournalTurnContextResponseSchema, { type: 'null' }],
    },
    childResourceContext: {
      anyOf: [childResourceTurnContextResponseSchema, { type: 'null' }],
    },
    childResourceTargetDisposition: {
      type: 'string',
      enum: ['none', 'applied', 'ignored'],
    },
    providerFailureCode: {
      type: 'string',
      enum: PROVIDER_FAILURE_PUBLIC_CODES,
    },
    createdAt: { type: 'string' },
    replayed: { type: 'boolean' },
    feedback: nullableFeedbackSchema,
    feedbackReason: nullableFeedbackReasonSchema,
    feedbackAt: nullableTimestampSchema,
  },
);

const conversationDetailResponseSchema = strictObjectSchema(['conversation', 'turns'], {
  conversation: conversationSummaryResponseSchema,
  turns: { type: 'array', maxItems: 50, items: workspaceTurnResponseSchema },
});

const turnFeedbackResponseSchema = strictObjectSchema(
  ['conversationId', 'requestId', 'feedback', 'feedbackReason', 'feedbackAt'],
  {
    conversationId: { type: 'string' },
    requestId: { type: 'string' },
    feedback: nullableFeedbackSchema,
    feedbackReason: nullableFeedbackReasonSchema,
    feedbackAt: nullableTimestampSchema,
  },
);

const conversationDeleteResponseSchema = strictObjectSchema(['deleted'], {
  deleted: { type: 'boolean', const: true },
});

const storedTurnResponseSchema = strictObjectSchema(['requestId', 'createdAt', 'replayed'], {
  requestId: { type: 'string' },
  createdAt: { type: 'string' },
  replayed: { type: 'boolean' },
});

const realTextAlphaStoredTurnResponseSchema = strictObjectSchema(
  ['requestId', 'reply', 'replySource', 'createdAt', 'replayed'],
  {
    requestId: { type: 'string' },
    reply: { type: 'string' },
    replySource: {
      type: 'string',
      enum: ['legacy_unknown', 'local_safety', 'local_policy', 'provider', 'provider_fallback'],
    },
    providerFailureCode: {
      type: 'string',
      enum: PROVIDER_FAILURE_PUBLIC_CODES,
    },
    createdAt: { type: 'string' },
    replayed: { type: 'boolean' },
  },
);

const deletionReceiptResponseSchema = strictObjectSchema(
  ['requestId', 'status', 'stopUseEpoch', 'stoppedAt', 'replayed'],
  {
    requestId: { type: 'string' },
    status: { type: 'string', const: 'stop_use_committed' },
    stopUseEpoch: { type: 'integer', minimum: 1 },
    stoppedAt: { type: 'string' },
    replayed: { type: 'boolean' },
  },
);

const pulledTurnResponseSchema = strictObjectSchema(
  ['requestId', 'request', 'reply', 'createdAt'],
  {
    requestId: { type: 'string' },
    request: { type: 'string' },
    reply: { type: 'string' },
    createdAt: { type: 'string' },
  },
);
