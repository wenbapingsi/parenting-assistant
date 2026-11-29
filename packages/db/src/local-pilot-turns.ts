import { timingSafeEqual } from 'node:crypto';
import type { QueryResult, QueryResultRow } from 'pg';
import {
  LocalPilotConversationCapacityError,
  type LocalPilotConversationExecutionInput,
  type PgConversationExecutions,
} from './local-pilot-conversation-execution.js';

import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';

export type LocalPilotMemberAuthority = Readonly<{
  role: 'primary_guardian' | 'co_guardian' | 'caregiver';
  systemAdmin: boolean;
}>;

const MAX_CIPHERTEXT_BYTES = 16 * 1024;
// A PAF2 envelope consumes at most 64 bytes: magic, key-ID length, the
// bounded key ID, nonce, and authentication tag. Request limits apply to the
// final canonical JSON envelope because JSON escaping is content-dependent.
export const LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES = MAX_CIPHERTEXT_BYTES - 64;
export const LOCAL_PILOT_TURN_REPLY_MAX_BYTES = MAX_CIPHERTEXT_BYTES - 64;
export const LOCAL_PILOT_TURN_RECENT_LIMIT_MAX = 20 as const;
export const LOCAL_PILOT_CONVERSATION_LIST_LIMIT_MAX = 20 as const;
export const LOCAL_PILOT_CONVERSATION_TURN_LIMIT_MAX = 50 as const;
export const LOCAL_PILOT_CONVERSATION_CONTEXT_TURN_LIMIT_MAX = 4 as const;

export const LOCAL_PILOT_CONVERSATION_PROVIDER_IDS = Object.freeze([
  'openai',
  'minimax',
  'qwen',
  'glm',
  'kimi',
] as const);
export type LocalPilotConversationProviderId =
  (typeof LOCAL_PILOT_CONVERSATION_PROVIDER_IDS)[number];

export const LOCAL_PILOT_TURN_REPLY_SOURCES = Object.freeze([
  'legacy',
  'local_safety',
  'local_policy',
  'provider',
  'provider_fallback',
] as const);
export type LocalPilotTurnReplySource = (typeof LOCAL_PILOT_TURN_REPLY_SOURCES)[number];
export type LocalPilotResolvedTurnReplySource = Exclude<LocalPilotTurnReplySource, 'legacy'>;

export const LOCAL_PILOT_PROVIDER_FAILURE_CODES = Object.freeze([
  'authentication_failed',
  'rate_limited',
  'timeout',
  'configuration_invalid',
  'upstream_rejected',
  'invalid_output',
  'presentation_limit_exceeded',
  'upstream_unavailable',
  'intent_mismatch',
  'post_safety_rejected',
] as const);
export type LocalPilotProviderFailureCode = (typeof LOCAL_PILOT_PROVIDER_FAILURE_CODES)[number];

export const LOCAL_PILOT_TURN_FEEDBACK_REASONS = Object.freeze([
  'incorrect',
  'not_relevant',
  'unclear',
  'too_generic',
  'unsafe',
  'other',
] as const);
export type LocalPilotTurnFeedbackReason = (typeof LOCAL_PILOT_TURN_FEEDBACK_REASONS)[number];
export type LocalPilotTurnFeedback = 'helpful' | 'not_helpful';

const PAF2_MAGIC = Buffer.from('PAF2', 'ascii');
const PAF2_MINIMUM_BYTES = 4 + 1 + 1 + 12 + 16;
const PAF2_KEY_ID_MAX_BYTES = 31;
const PAF2_KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/u;
const CONFIGURATION_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const TURN_ID_FINGERPRINT_PURPOSE = 'local-pilot-turn-id:v1';
const REQUEST_FINGERPRINT_PURPOSE = 'local-pilot-turn-request-fingerprint:v1';
const REQUEST_PROTECTION_PURPOSE = 'local-pilot-turn-request:v1';
const REPLY_PROTECTION_PURPOSE = 'local-pilot-turn-reply:v1';

export const LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE = 'local-pilot-local-reply-policy:v1' as const;

export type LocalPilotTurnPrincipal = PrincipalTransactionScope;

export type StoreLocalPilotTurnInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  /** Trusted host-generated UUIDv7 idempotency coordinate; never client selected. */
  requestId: string;
  request: string;
}>;

export type LocalPilotTurnAsq3ReportContext = Readonly<{
  reportId: string;
  version: number;
  usedForGeneration: boolean;
}>;

export type LocalPilotTurnHealthExamContext = Readonly<{
  examId: string;
  version: number;
  usedForGeneration: boolean;
}>;

export const LOCAL_PILOT_TURN_GROWTH_JOURNAL_SOURCE_LIMIT = 5 as const;
export const LOCAL_PILOT_TURN_GROWTH_JOURNAL_STATUSES = Object.freeze([
  'retrieved',
  'no_match',
  'unavailable',
] as const);
export type LocalPilotTurnGrowthJournalStatus =
  (typeof LOCAL_PILOT_TURN_GROWTH_JOURNAL_STATUSES)[number];

export type LocalPilotTurnGrowthJournalSource = Readonly<{
  journalId: string;
  version: number;
  observedOn: string;
  /** Bounded, content-free display snapshot; interests themselves remain only in journal payload. */
  interestsCount: number;
  /** Bounded, content-free display snapshot; routine text is never copied into provenance. */
  hasRoutineNotes: boolean;
}>;

/** Encrypted per-turn provenance for the bounded native growth-journal selector. */
export type LocalPilotTurnGrowthJournalContext = Readonly<{
  status: LocalPilotTurnGrowthJournalStatus;
  usedForGeneration: boolean;
  sources: readonly LocalPilotTurnGrowthJournalSource[];
}>;

export const LOCAL_PILOT_TURN_CHILD_RESOURCE_INTENTS = Object.freeze([
  'toy_progress',
  'book_reading',
  'book_comprehension',
  'mixed_progress',
  'toy_inventory',
  'book_inventory',
  'mixed_inventory',
] as const);
export type LocalPilotTurnChildResourceIntent =
  (typeof LOCAL_PILOT_TURN_CHILD_RESOURCE_INTENTS)[number];

export const LOCAL_PILOT_TURN_CHILD_RESOURCE_STATUSES = Object.freeze([
  'retrieved',
  'no_match',
  'unavailable',
] as const);
export type LocalPilotTurnChildResourceStatus =
  (typeof LOCAL_PILOT_TURN_CHILD_RESOURCE_STATUSES)[number];
export type LocalPilotTurnChildResourceKind = 'toy' | 'book';

export type LocalPilotTurnChildResourceTarget = Readonly<{
  kind: LocalPilotTurnChildResourceKind;
  resourceId: string;
  version: number;
}>;

export const LOCAL_PILOT_TURN_CHILD_RESOURCE_SOURCE_LIMIT = 5 as const;
export const LOCAL_PILOT_TURN_CHILD_RESOURCE_EVENT_LIMIT = 5 as const;
export const LOCAL_PILOT_TURN_CHILD_RESOURCE_SELECTION_ORIGINS = Object.freeze([
  'explicit_target',
  'inherited_context',
  'text_selection',
] as const);

export type LocalPilotTurnChildResourceSelectionOrigin =
  (typeof LOCAL_PILOT_TURN_CHILD_RESOURCE_SELECTION_ORIGINS)[number];

export type LocalPilotTurnChildResourceEventReference = Readonly<{
  eventId: string;
  version: number;
  occurredOn: string;
}>;

export type LocalPilotTurnChildResourceSource = Readonly<{
  kind: LocalPilotTurnChildResourceKind;
  resourceId: string;
  version: number;
  /** Encrypted point-in-time display label used by the source panel. */
  label: string;
  events: readonly LocalPilotTurnChildResourceEventReference[];
}>;

/**
 * Encrypted per-turn provenance for the bounded toy/book context selector.
 * Content projected to the model is deliberately stored separately from these
 * stable coordinates; source snapshots remain available after a resource edit.
 */
export type LocalPilotTurnChildResourceContext = Readonly<{
  intent: LocalPilotTurnChildResourceIntent;
  status: LocalPilotTurnChildResourceStatus;
  usedForGeneration: boolean;
  /** Absent only on provenance written before encrypted envelope version 6. */
  selectionOrigin?: LocalPilotTurnChildResourceSelectionOrigin;
  /** Null for D2.1 text selection; exact for a D2.2 user-selected resource. */
  target: LocalPilotTurnChildResourceTarget | null;
  sources: readonly LocalPilotTurnChildResourceSource[];
}>;

type StoreResolvedLocalPilotTurnBase = Readonly<{
  principal: LocalPilotTurnPrincipal;
  /** Trusted host-generated UUIDv7 idempotency coordinate; never client selected. */
  requestId: string;
  request: string;
  /** Already resolved outside the repository transaction. */
  reply: string;
  /** Confirmed child-profile revision projected to a provider, when one was used. */
  childProfileVersionUsed?: number;
  /**
   * ASQ-3 report bound to this turn. The binding remains present when local
   * policy answers before generation; usedForGeneration records whether the
   * structured report was actually projected to the provider.
   */
  asq3ReportContext?: LocalPilotTurnAsq3ReportContext;
  /** Exact confirmed health-exam revision selected for this turn, when any. */
  healthExamContext?: LocalPilotTurnHealthExamContext;
  /** Bounded toy/book selection and exact event coordinates for this turn. */
  childResourceContext?: LocalPilotTurnChildResourceContext;
  /** Bounded native growth-journal selection and exact source coordinates for this turn. */
  growthJournalContext?: LocalPilotTurnGrowthJournalContext;
}>;

export type LocalPilotTurnProviderMetadata = Readonly<{
  provider: string;
  model: string;
  version: string;
  region: string;
  retention: string;
  latencyMs: number;
  inputUnits?: number;
  outputUnits?: number;
  correlationId: string;
  upstreamRequestId?: string;
}>;

export type NewLocalPilotConversationBinding = Readonly<{
  conversationId: string;
  providerId: LocalPilotConversationProviderId;
  /** Stable credential-derived UUID; UUIDv8 is accepted and UUIDv7 is not assumed. */
  providerConfigurationId: string;
  model: string;
}>;

export type StoreResolvedLocalPilotTurnInput =
  | StoreResolvedLocalPilotTurnBase
  | (StoreResolvedLocalPilotTurnBase &
      Readonly<{
        conversationId: string;
        replySource: LocalPilotResolvedTurnReplySource;
        providerMetadata?: LocalPilotTurnProviderMetadata;
        providerFailureCode?: LocalPilotProviderFailureCode;
      }>)
  | (StoreResolvedLocalPilotTurnBase &
      Readonly<{
        newConversation: NewLocalPilotConversationBinding;
        replySource: LocalPilotResolvedTurnReplySource;
        providerMetadata?: LocalPilotTurnProviderMetadata;
        providerFailureCode?: LocalPilotProviderFailureCode;
      }>);

export type GetLocalPilotConversationInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  conversationId: string;
}>;

export type ListLocalPilotConversationsInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  limit: number;
}>;

export type ListLocalPilotConversationTurnsInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  conversationId: string;
  limit: number;
}>;

export type ListLocalPilotConversationContextTurnsInput = ListLocalPilotConversationTurnsInput;

export type SetLocalPilotTurnFeedbackInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  conversationId: string;
  requestId: string;
  feedback: LocalPilotTurnFeedback | null;
  reason: LocalPilotTurnFeedbackReason | null;
}>;

export type DeleteLocalPilotConversationInput = GetLocalPilotConversationInput;

export type ListRecentLocalPilotTurnsInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  /** Newest-first result count. */
  limit: number;
}>;

export type LocalPilotTurnReplyPolicyInput = Readonly<{
  request: string;
  signal?: AbortSignal;
}>;

/**
 * Reviewed compositions supply one code-owned, deterministic and local-only
 * implementation. The marker documents that contract; structural typing alone
 * cannot prove purity or the absence of effects in an injected function.
 */
export interface LocalPilotTurnReplyPolicy {
  readonly purpose: typeof LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE;
  evaluate(input: LocalPilotTurnReplyPolicyInput): Promise<string>;
}

export type FindExactLocalPilotTurnInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  requestId: string;
}>;

export type LocalPilotConversation = Readonly<{
  conversationId: string;
  householdId: string;
  memberId: string;
  visibility: 'member_private';
  providerId: LocalPilotConversationProviderId | 'legacy';
  providerConfigurationId: string | null;
  model: string;
  /** False only for losslessly migrated or compatibility-written legacy turns. */
  contextEligible: boolean;
  createdAt: string;
  turnCount: number;
  lastActivityAt: string;
  lastReplySource: LocalPilotTurnReplySource | null;
}>;

export type LocalPilotTurn = Readonly<{
  turnId: string;
  requestId: string;
  householdId: string;
  memberId: string;
  visibility: 'member_private';
  conversationId: string;
  request: string;
  reply: string;
  /** Original committed source; replay is represented only by StoredLocalPilotTurn.replayed. */
  replySource: LocalPilotTurnReplySource;
  providerMetadata?: LocalPilotTurnProviderMetadata;
  providerFailureCode?: LocalPilotProviderFailureCode;
  childProfileVersionUsed: number | null;
  asq3ReportContext: LocalPilotTurnAsq3ReportContext | null;
  healthExamContext: LocalPilotTurnHealthExamContext | null;
  /** Absent only on compatibility objects created before the v4 envelope existed. */
  childResourceContext?: LocalPilotTurnChildResourceContext | null;
  /** Null on request envelopes written before v7 or when no growth-journal lookup ran. */
  growthJournalContext: LocalPilotTurnGrowthJournalContext | null;
  feedback: LocalPilotTurnFeedback | null;
  feedbackReason: LocalPilotTurnFeedbackReason | null;
  feedbackAt: string | null;
  createdAt: string;
}>;

export type StoredLocalPilotTurn = LocalPilotTurn & Readonly<{ replayed: boolean }>;

export type LocalPilotTurnFeedbackState = Readonly<{
  conversationId: string;
  requestId: string;
  feedback: LocalPilotTurnFeedback | null;
  reason: LocalPilotTurnFeedbackReason | null;
  updatedAt: string | null;
}>;

export type PgLocalPilotTurnRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
  replyPolicy: LocalPilotTurnReplyPolicy;
}>;

export class LocalPilotTurnValidationError extends Error {
  readonly code = 'LOCAL_PILOT_TURN_INVALID';

  constructor() {
    super('Local pilot turn input is invalid');
    this.name = 'LocalPilotTurnValidationError';
  }
}

export class LocalPilotTurnAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_AUTHORITY_UNAVAILABLE';

  constructor() {
    super('Local pilot principal authority is unavailable');
    this.name = 'LocalPilotTurnAuthorityError';
  }
}

export class LocalPilotTurnReplayConflictError extends Error {
  readonly code = 'LOCAL_PILOT_TURN_REPLAY_CONFLICT';

  constructor() {
    super('Local pilot turn replay conflicts with the stored turn');
    this.name = 'LocalPilotTurnReplayConflictError';
  }
}

export class LocalPilotConversationReplayConflictError extends Error {
  readonly code = 'LOCAL_PILOT_CONVERSATION_REPLAY_CONFLICT';

  constructor() {
    super('Local pilot conversation replay conflicts with the stored binding');
    this.name = 'LocalPilotConversationReplayConflictError';
  }
}

export class LocalPilotConversationBindingError extends Error {
  readonly code = 'LOCAL_PILOT_CONVERSATION_BINDING_INVALID';

  constructor() {
    super('Local pilot conversation binding is unavailable');
    this.name = 'LocalPilotConversationBindingError';
  }
}

export class LocalPilotTurnPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_TURN_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot turn persistence failed');
    this.name = 'LocalPilotTurnPersistenceError';
  }
}

type LocalPilotTurnRow = Readonly<{
  id: unknown;
  household_id: unknown;
  member_id: unknown;
  visibility: unknown;
  conversation_id: unknown;
  request_fingerprint: unknown;
  request_ciphertext: unknown;
  reply_ciphertext: unknown;
  reply_source: unknown;
  provider_metadata: unknown;
  provider_failure_code: unknown;
  child_profile_version_used: unknown;
  feedback: unknown;
  feedback_reason: unknown;
  feedback_at: unknown;
  created_at: unknown;
}>;

type LocalPilotConversationRow = Readonly<{
  id: unknown;
  household_id: unknown;
  member_id: unknown;
  visibility: unknown;
  provider_id: unknown;
  provider_configuration_id: unknown;
  model: unknown;
  created_at: unknown;
  turn_count?: unknown;
  last_activity_at?: unknown;
  last_reply_source?: unknown;
}>;

type NormalizedStoreInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  requestId: string;
  request: string;
  requestEnvelope: string;
  asq3ReportContext: LocalPilotTurnAsq3ReportContext | null;
  healthExamContext: LocalPilotTurnHealthExamContext | null;
  childResourceContext: LocalPilotTurnChildResourceContext | null;
  growthJournalContext: LocalPilotTurnGrowthJournalContext | null;
}>;

type NormalizedConversationBinding = Readonly<{
  conversationId: string;
  providerId: LocalPilotConversationProviderId | 'legacy';
  providerConfigurationId: string | null;
  model: string;
}>;

type NormalizedStoreResolvedInput = NormalizedStoreInput &
  Readonly<{
    reply: string;
    conversation: NormalizedConversationBinding | Readonly<{ conversationId: string }> | null;
    createConversation: boolean;
    replySource: LocalPilotTurnReplySource;
    providerMetadata: LocalPilotTurnProviderMetadata | null;
    providerFailureCode: LocalPilotProviderFailureCode | null;
    childProfileVersionUsed: number | null;
  }>;

type NormalizedListRecentInput = Readonly<{
  principal: LocalPilotTurnPrincipal;
  limit: number;
}>;

/**
 * Private request/reply persistence for the standalone local real-text pilot.
 *
 * This repository deliberately has no provider, channel, queue, outbox, audit,
 * or dynamic-Skill dependency. The supplied principal remains caller-derived
 * context; a future authenticated API must derive it server-side. Every method
 * starts its business transaction by locking household then self-member
 * authority, in that fixed order, before reply evaluation, content lookup or
 * cryptography.
 */
export class PgLocalPilotTurnRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;
  readonly #replyPolicy: LocalPilotTurnReplyPolicy;
  readonly #executions: PgConversationExecutions | undefined;

  constructor(options: PgLocalPilotTurnRepositoryOptions, executions?: PgConversationExecutions) {
    this.#executions = executions;
    const candidate = strictOptionsRecord(options);
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotTurnPersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
    this.#replyPolicy = validReplyPolicy(candidate.replyPolicy);
  }

  async withConversationExecution<T>(
    input: LocalPilotConversationExecutionInput,
    operation: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (!this.#executions) throw new LocalPilotConversationCapacityError();
    const { requestId, webSessionDigest } = input;
    if (webSessionDigest !== undefined && !FINGERPRINT_PATTERN.test(webSessionDigest)) {
      throw new LocalPilotTurnValidationError();
    }
    return this.#executions.run(
      {
        principal: validPrincipal(input.principal),
        conversationId: validUuid(input.conversationId),
        ...(requestId !== undefined && { requestId: validUuid(requestId) }),
        ...(webSessionDigest !== undefined && { webSessionDigest }),
      },
      operation,
      signal,
    );
  }

  async getConversation(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotConversation | undefined> {
    const normalized = normalizeGetConversationInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) return undefined;
        signal?.throwIfAborted();
        return await getConversation(
          transaction,
          normalized.principal,
          normalized.conversationId,
          false,
          signal,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getConversationFirstTurn(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined> {
    const normalized = normalizeGetConversationInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) return undefined;
        signal?.throwIfAborted();
        const conversation = await getConversation(
          transaction,
          normalized.principal,
          normalized.conversationId,
          true,
          signal,
        );
        if (conversation === undefined) return undefined;
        const row = await getConversationFirstTurnRow(
          transaction,
          normalized.principal,
          normalized.conversationId,
          signal,
        );
        if (row === undefined) return undefined;
        const revealed = await reveal(
          this.#protector,
          row,
          normalized.principal,
          undefined,
          signal,
        );
        signal?.throwIfAborted();
        const turnId = await storedTurnId(
          this.#protector,
          normalized.principal,
          revealed.requestId,
        );
        if (!constantTimeTextEqual(turnId, row.id)) {
          throw new LocalPilotTurnPersistenceError();
        }
        return turnResult(row, revealed);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async listConversations(
    input: ListLocalPilotConversationsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotConversation[]> {
    const normalized = normalizeListConversationsInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          return Object.freeze([] as LocalPilotConversation[]);
        }
        signal?.throwIfAborted();
        const result = await safeQuery<LocalPilotConversationRow>(
          transaction,
          `SELECT conversation.id, conversation.household_id, conversation.member_id,
                  conversation.visibility, conversation.provider_id,
                  conversation.provider_configuration_id, conversation.model,
                  conversation.created_at,
                  (SELECT count(*)::bigint
                   FROM local_pilot_turns AS counted
                   WHERE counted.household_id = conversation.household_id
                     AND counted.member_id = conversation.member_id
                     AND counted.conversation_id = conversation.id) AS turn_count,
                  COALESCE(
                    (SELECT recent.created_at
                     FROM local_pilot_turns AS recent
                     WHERE recent.household_id = conversation.household_id
                       AND recent.member_id = conversation.member_id
                       AND recent.conversation_id = conversation.id
                     ORDER BY recent.created_at DESC, recent.id DESC LIMIT 1),
                    conversation.created_at
                  ) AS last_activity_at,
                  (SELECT recent.reply_source
                   FROM local_pilot_turns AS recent
                   WHERE recent.household_id = conversation.household_id
                     AND recent.member_id = conversation.member_id
                     AND recent.conversation_id = conversation.id
                   ORDER BY recent.created_at DESC, recent.id DESC LIMIT 1) AS last_reply_source
           FROM local_pilot_conversations AS conversation
           WHERE conversation.household_id = $1 AND conversation.member_id = $2
             AND conversation.visibility = 'member_private'
           ORDER BY last_activity_at DESC, conversation.id DESC
           LIMIT $3`,
          [normalized.principal.householdId, normalized.principal.memberId, normalized.limit],
          signal,
        );
        if (result.rowCount !== result.rows.length || result.rows.length > normalized.limit) {
          throw new LocalPilotTurnPersistenceError();
        }
        return Object.freeze(
          result.rows.map((row) =>
            conversationResult(validConversationRow(row, normalized.principal), true),
          ),
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async listConversationTurns(
    input: ListLocalPilotConversationTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    const normalized = normalizeListConversationTurnsInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          return Object.freeze([] as LocalPilotTurn[]);
        }
        signal?.throwIfAborted();
        const conversation = await getConversation(
          transaction,
          normalized.principal,
          normalized.conversationId,
          true,
          signal,
        );
        if (conversation === undefined) {
          return Object.freeze([] as LocalPilotTurn[]);
        }
        const rows = await listConversationTurnRows(
          transaction,
          normalized.principal,
          normalized.conversationId,
          normalized.limit,
          signal,
        );
        return await this.#revealRows(rows, normalized.principal, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async listConversationContextTurns(
    input: ListLocalPilotConversationContextTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    const normalized = normalizeListConversationContextTurnsInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          return Object.freeze([] as LocalPilotTurn[]);
        }
        signal?.throwIfAborted();
        const conversation = await getConversation(
          transaction,
          normalized.principal,
          normalized.conversationId,
          true,
          signal,
        );
        if (conversation === undefined || !conversation.contextEligible) {
          return Object.freeze([] as LocalPilotTurn[]);
        }
        const rows = await listConversationContextTurnRows(
          transaction,
          normalized.principal,
          normalized.conversationId,
          normalized.limit,
          signal,
        );
        return await this.#revealRows(rows, normalized.principal, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async setTurnFeedback(
    input: SetLocalPilotTurnFeedbackInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurnFeedbackState | undefined> {
    const normalized = normalizeSetFeedbackInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) return undefined;
        signal?.throwIfAborted();
        const conversation = await getConversation(
          transaction,
          normalized.principal,
          normalized.conversationId,
          true,
          signal,
        );
        if (conversation === undefined || !conversation.contextEligible) return undefined;
        signal?.throwIfAborted();
        const turnId = await storedTurnId(
          this.#protector,
          normalized.principal,
          normalized.requestId,
        );
        signal?.throwIfAborted();
        const result = await safeQuery<{
          conversation_id: unknown;
          feedback: unknown;
          feedback_reason: unknown;
          feedback_at: unknown;
        }>(
          transaction,
          `UPDATE local_pilot_turns
           SET feedback = $5,
               feedback_reason = $6,
               feedback_at = CASE WHEN $5::text IS NULL THEN NULL ELSE statement_timestamp() END
           WHERE household_id = $1 AND member_id = $2
             AND conversation_id = $3 AND id = $4
             AND visibility = 'member_private'
           RETURNING conversation_id, feedback, feedback_reason, feedback_at`,
          [
            normalized.principal.householdId,
            normalized.principal.memberId,
            normalized.conversationId,
            turnId,
            normalized.feedback,
            normalized.reason,
          ],
          signal,
        );
        if (result.rowCount === 0 && result.rows.length === 0) return undefined;
        if (result.rowCount !== 1 || result.rows.length !== 1) {
          throw new LocalPilotTurnPersistenceError();
        }
        const feedback = validFeedbackRow(result.rows[0], normalized.conversationId);
        return Object.freeze({
          conversationId: normalized.conversationId,
          requestId: normalized.requestId,
          feedback: feedback.feedback,
          reason: feedback.feedback_reason,
          updatedAt: feedback.feedback_at,
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async deleteConversation(
    input: DeleteLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const normalized = normalizeGetConversationInput(input);
    const transactions =
      this.#executions?.finalTransactions(normalized.principal, normalized.conversationId) ??
      this.#transactions;
    return transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) return false;
        signal?.throwIfAborted();
        const result = await safeQuery<{ id: unknown }>(
          transaction,
          `DELETE FROM local_pilot_conversations
           WHERE household_id = $1 AND member_id = $2
             AND id = $3 AND visibility = 'member_private'
           RETURNING id`,
          [
            normalized.principal.householdId,
            normalized.principal.memberId,
            normalized.conversationId,
          ],
          signal,
        );
        if (result.rowCount === 0 && result.rows.length === 0) return false;
        if (
          result.rowCount !== 1 ||
          result.rows.length !== 1 ||
          result.rows[0]?.id !== normalized.conversationId
        ) {
          throw new LocalPilotTurnPersistenceError();
        }
        return true;
      },
      signal === undefined ? {} : { signal },
    );
  }

  async store(
    input: StoreLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const normalized = normalizeStoreInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          throw new LocalPilotTurnAuthorityError();
        }
        signal?.throwIfAborted();

        const reply = await this.#evaluateReply(normalized.request, signal);
        signal?.throwIfAborted();
        return await this.#persistResolved(
          transaction,
          legacyResolvedInput(normalized, reply),
          signal,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  /** Rechecks current authority and stores a reply already resolved outside this transaction. */
  async storeResolved(
    input: StoreResolvedLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const normalized = normalizeStoreResolvedInput(input);
    const transactions =
      this.#executions?.finalTransactions(
        normalized.principal,
        normalized.conversation?.conversationId ?? normalized.requestId,
        normalized.requestId,
      ) ?? this.#transactions;
    return transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          throw new LocalPilotTurnAuthorityError();
        }
        signal?.throwIfAborted();
        return await this.#persistResolved(transaction, normalized, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  /** A point-in-time pre-provider check; storeResolved performs the authoritative recheck. */
  async hasActiveAuthority(
    principal: LocalPilotTurnPrincipal,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return (await this.getActiveMemberAuthority(principal, signal)) !== undefined;
  }

  async getActiveMemberAuthority(
    principal: LocalPilotTurnPrincipal,
    signal?: AbortSignal,
  ): Promise<LocalPilotMemberAuthority | undefined> {
    const normalized = validPrincipal(principal);
    return this.#transactions.withPrincipalTransaction(
      normalized,
      async (transaction) => {
        const active = await readActiveMemberAuthority(transaction, normalized);
        signal?.throwIfAborted();
        return active;
      },
      signal === undefined ? {} : { signal },
    );
  }

  /** Returns only the active principal's member-private turns, newest first. */
  async listRecent(
    input: ListRecentLocalPilotTurnsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    const normalized = normalizeListRecentInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) {
          return Object.freeze([] as LocalPilotTurn[]);
        }
        signal?.throwIfAborted();
        const rows = await listRecentRows(transaction, normalized.principal, normalized.limit);
        signal?.throwIfAborted();
        return await this.#revealRows(rows, normalized.principal, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async findExact(
    input: FindExactLocalPilotTurnInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined> {
    const normalized = normalizeFindInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (!(await lockActiveAuthority(transaction, normalized.principal))) return undefined;
        signal?.throwIfAborted();
        const turnId = await storedTurnId(
          this.#protector,
          normalized.principal,
          normalized.requestId,
        );
        signal?.throwIfAborted();
        const row = await findExactRow(transaction, normalized.principal, turnId);
        signal?.throwIfAborted();
        if (row === undefined) return undefined;
        const revealed = await reveal(
          this.#protector,
          row,
          normalized.principal,
          normalized.requestId,
          signal,
        );
        signal?.throwIfAborted();
        return turnResult(row, revealed);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #persistResolved(
    transaction: Queryable,
    normalized: NormalizedStoreResolvedInput,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const turnId = await storedTurnId(this.#protector, normalized.principal, normalized.requestId);
    signal?.throwIfAborted();
    const requestFingerprint = await this.#requestFingerprint(normalized);
    signal?.throwIfAborted();
    const requestedBinding =
      normalized.conversation === null
        ? Object.freeze({
            conversationId: turnId,
            providerId: 'legacy' as const,
            providerConfigurationId: null,
            model: 'legacy',
          })
        : normalized.conversation;
    let conversation: LocalPilotConversation;
    try {
      conversation = await ensureConversation(
        transaction,
        normalized.principal,
        requestedBinding,
        normalized.createConversation || normalized.conversation === null,
        signal,
      );
    } catch (error) {
      if (
        error instanceof LocalPilotConversationReplayConflictError &&
        normalized.createConversation
      ) {
        return await this.#replayStored(
          transaction,
          normalized,
          turnId,
          requestFingerprint,
          requestedBinding.conversationId,
          signal,
        );
      }
      throw error;
    }
    if (
      (normalized.replySource === 'legacy') !== !conversation.contextEligible ||
      (normalized.providerMetadata !== null &&
        (!constantTimeTextEqual(normalized.providerMetadata.provider, conversation.providerId) ||
          !constantTimeTextEqual(normalized.providerMetadata.model, conversation.model)))
    ) {
      throw new LocalPilotConversationBindingError();
    }
    signal?.throwIfAborted();
    const requestCiphertext = await this.#protect(
      normalized.requestEnvelope,
      protectionContext(normalized.principal, turnId, 'request'),
    );
    signal?.throwIfAborted();
    const replyCiphertext = await this.#protect(
      normalized.reply,
      protectionContext(normalized.principal, turnId, 'reply'),
    );
    signal?.throwIfAborted();

    let inserted;
    try {
      inserted = await transaction.query<LocalPilotTurnRow>(
        `INSERT INTO local_pilot_turns
           (id, household_id, member_id, request_fingerprint,
            request_ciphertext, reply_ciphertext, conversation_id, reply_source,
            provider_metadata, provider_failure_code, child_profile_version_used)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT DO NOTHING
         RETURNING id, household_id, member_id, visibility,
                   conversation_id, request_fingerprint, request_ciphertext,
                   reply_ciphertext, reply_source, provider_metadata,
                   provider_failure_code, child_profile_version_used, feedback,
                   feedback_reason, feedback_at, created_at`,
        [
          turnId,
          normalized.principal.householdId,
          normalized.principal.memberId,
          requestFingerprint,
          Buffer.from(requestCiphertext),
          Buffer.from(replyCiphertext),
          conversation.conversationId,
          normalized.replySource,
          normalized.providerMetadata,
          normalized.providerFailureCode,
          normalized.childProfileVersionUsed,
        ],
      );
      signal?.throwIfAborted();
    } catch {
      signal?.throwIfAborted();
      throw new LocalPilotTurnPersistenceError();
    }

    if (inserted.rowCount === 1 && inserted.rows.length === 1) {
      const row = validStoredRow(inserted.rows[0], normalized.principal, turnId);
      if (
        !constantTimeTextEqual(row.request_fingerprint, requestFingerprint) ||
        !constantTimeBytesEqual(row.request_ciphertext, requestCiphertext) ||
        !constantTimeBytesEqual(row.reply_ciphertext, replyCiphertext)
      ) {
        throw new LocalPilotTurnPersistenceError();
      }
      return storedResult(normalized, row, false);
    }
    if (inserted.rowCount !== 0 || inserted.rows.length !== 0) {
      throw new LocalPilotTurnPersistenceError();
    }

    // ON CONFLICT keeps the transaction usable. Re-read the exact ID under
    // the same authority locks and RLS context; never trust the losing
    // insert's randomized ciphertext as the authoritative value.
    return await this.#replayStored(
      transaction,
      normalized,
      turnId,
      requestFingerprint,
      conversation.conversationId,
      signal,
    );
  }

  async #replayStored(
    transaction: Queryable,
    normalized: NormalizedStoreResolvedInput,
    turnId: string,
    requestFingerprint: string,
    conversationId: string,
    signal?: AbortSignal,
  ): Promise<StoredLocalPilotTurn> {
    const existing = await findExactRow(transaction, normalized.principal, turnId);
    signal?.throwIfAborted();
    if (existing === undefined) throw new LocalPilotTurnReplayConflictError();
    const revealed = await reveal(
      this.#protector,
      existing,
      normalized.principal,
      normalized.requestId,
      signal,
    );
    signal?.throwIfAborted();
    if (
      !constantTimeTextEqual(existing.request_fingerprint, requestFingerprint) ||
      !constantTimeTextEqual(revealed.request, normalized.request) ||
      !sameAsq3ReportContext(revealed.asq3ReportContext, normalized.asq3ReportContext) ||
      !sameHealthExamContext(revealed.healthExamContext, normalized.healthExamContext) ||
      !sameChildResourceContext(revealed.childResourceContext, normalized.childResourceContext) ||
      !sameGrowthJournalContext(revealed.growthJournalContext, normalized.growthJournalContext) ||
      !sameStoredConversation(existing, conversationId)
    ) {
      throw new LocalPilotTurnReplayConflictError();
    }
    return storedResult(Object.freeze({ ...normalized, reply: revealed.reply }), existing, true);
  }

  async #evaluateReply(request: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    try {
      const input = Object.freeze({
        request,
        ...(signal === undefined ? {} : { signal }),
      });
      const reply = await this.#replyPolicy.evaluate(input);
      signal?.throwIfAborted();
      return validPolicyReply(reply);
    } catch {
      // Only a host-owned fixed AbortSignal reason may cross this boundary.
      // Policy failures and malformed output always collapse to one DB error.
      signal?.throwIfAborted();
      throw new LocalPilotTurnPersistenceError();
    }
  }

  async #requestFingerprint(input: NormalizedStoreInput): Promise<string> {
    try {
      const coordinate =
        input.growthJournalContext !== null
          ? [
              7,
              input.principal.householdId,
              input.principal.memberId,
              input.requestId,
              input.request,
              asq3ReportContextTuple(input.asq3ReportContext),
              healthExamContextTuple(input.healthExamContext),
              input.childResourceContext === null
                ? null
                : childResourceContextTuple(input.childResourceContext),
              growthJournalContextTuple(input.growthJournalContext),
            ]
          : input.childResourceContext !== null
            ? [
                6,
                input.principal.householdId,
                input.principal.memberId,
                input.requestId,
                input.request,
                asq3ReportContextTuple(input.asq3ReportContext),
                healthExamContextTuple(input.healthExamContext),
                childResourceContextTuple(input.childResourceContext),
              ]
            : input.healthExamContext !== null
              ? [
                  3,
                  input.principal.householdId,
                  input.principal.memberId,
                  input.requestId,
                  input.request,
                  input.asq3ReportContext === null
                    ? null
                    : [
                        input.asq3ReportContext.reportId,
                        input.asq3ReportContext.version,
                        input.asq3ReportContext.usedForGeneration,
                      ],
                  [
                    input.healthExamContext.examId,
                    input.healthExamContext.version,
                    input.healthExamContext.usedForGeneration,
                  ],
                ]
              : input.asq3ReportContext === null
                ? [
                    1,
                    input.principal.householdId,
                    input.principal.memberId,
                    input.requestId,
                    input.request,
                  ]
                : [
                    2,
                    input.principal.householdId,
                    input.principal.memberId,
                    input.requestId,
                    input.request,
                    input.asq3ReportContext.reportId,
                    input.asq3ReportContext.version,
                    input.asq3ReportContext.usedForGeneration,
                  ];
      const fingerprint = await this.#protector.keyedFingerprint(
        JSON.stringify(coordinate),
        REQUEST_FINGERPRINT_PURPOSE,
      );
      if (!FINGERPRINT_PATTERN.test(fingerprint)) throw new LocalPilotTurnPersistenceError();
      return fingerprint;
    } catch (error) {
      if (error instanceof LocalPilotTurnPersistenceError) throw error;
      throw new LocalPilotTurnPersistenceError();
    }
  }

  async #protect(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    try {
      return validPaf2Ciphertext(await this.#protector.protectString(plaintext, context));
    } catch (error) {
      if (error instanceof LocalPilotTurnPersistenceError) throw error;
      throw new LocalPilotTurnPersistenceError();
    }
  }

  async #revealRows(
    rows: readonly ValidLocalPilotTurnRow[],
    principal: LocalPilotTurnPrincipal,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotTurn[]> {
    const turns: LocalPilotTurn[] = [];
    for (const row of rows) {
      const revealed = await reveal(this.#protector, row, principal, undefined, signal);
      signal?.throwIfAborted();
      const derivedId = await storedTurnId(this.#protector, principal, revealed.requestId);
      signal?.throwIfAborted();
      if (!constantTimeTextEqual(derivedId, row.id)) {
        throw new LocalPilotTurnPersistenceError();
      }
      turns.push(turnResult(row, revealed));
    }
    return Object.freeze(turns);
  }
}

async function storedTurnId(
  protector: FieldProtector,
  principal: LocalPilotTurnPrincipal,
  requestId: string,
): Promise<string> {
  try {
    const fingerprint = await protector.keyedFingerprint(
      JSON.stringify([1, principal.householdId, principal.memberId, requestId]),
      TURN_ID_FINGERPRINT_PURPOSE,
    );
    if (!FINGERPRINT_PATTERN.test(fingerprint)) throw new LocalPilotTurnPersistenceError();
    return derivedTurnId(requestId, fingerprint);
  } catch (error) {
    if (error instanceof LocalPilotTurnPersistenceError) throw error;
    throw new LocalPilotTurnPersistenceError();
  }
}

async function reveal(
  protector: FieldProtector,
  row: ValidLocalPilotTurnRow,
  principal: LocalPilotTurnPrincipal,
  expectedRequestId: string | undefined,
  signal?: AbortSignal,
): Promise<
  Readonly<{
    requestId: string;
    request: string;
    reply: string;
    asq3ReportContext: LocalPilotTurnAsq3ReportContext | null;
    healthExamContext: LocalPilotTurnHealthExamContext | null;
    childResourceContext: LocalPilotTurnChildResourceContext | null;
    growthJournalContext: LocalPilotTurnGrowthJournalContext | null;
  }>
> {
  try {
    signal?.throwIfAborted();
    const requestEnvelope = await protector.revealString(
      row.request_ciphertext,
      protectionContext(principal, row.id, 'request'),
    );
    signal?.throwIfAborted();
    const reply = await protector.revealString(
      row.reply_ciphertext,
      protectionContext(principal, row.id, 'reply'),
    );
    signal?.throwIfAborted();
    const request = parseRequestEnvelope(requestEnvelope, expectedRequestId);
    return Object.freeze({
      requestId: request.requestId,
      request: request.text,
      reply: validRevealedText(reply),
      asq3ReportContext: request.asq3ReportContext,
      healthExamContext: request.healthExamContext,
      childResourceContext: request.childResourceContext,
      growthJournalContext: request.growthJournalContext,
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof LocalPilotTurnPersistenceError) throw error;
    if (error instanceof FieldProtectionIntegrityError) {
      throw new LocalPilotTurnPersistenceError();
    }
    throw new LocalPilotTurnPersistenceError();
  }
}

/** Decode only rows already returned by the authenticated human-review function. */
export async function decodePrivateReviewTurn(
  protector: FieldProtector,
  raw: Record<string, unknown>,
  principal: LocalPilotTurnPrincipal,
  conversationId: string | undefined,
  signal: AbortSignal,
): Promise<LocalPilotTurn> {
  function bytes(value: unknown): Buffer {
    if (typeof value !== 'string' || !/^\\x(?:[0-9a-f]{2})+$/u.test(value))
      throw new LocalPilotTurnPersistenceError();
    return Buffer.from(value.slice(2), 'hex');
  }
  function timestamp(value: unknown): Date {
    if (typeof value !== 'string') throw new LocalPilotTurnPersistenceError();
    return new Date(value);
  }
  const row = validStoredRow(
    {
      ...raw,
      created_at: timestamp(raw['created_at']),
      feedback_at: raw['feedback_at'] === null ? null : timestamp(raw['feedback_at']),
      request_ciphertext: bytes(raw['request_ciphertext']),
      reply_ciphertext: bytes(raw['reply_ciphertext']),
    } as LocalPilotTurnRow,
    principal,
    undefined,
    conversationId,
  );
  const revealed = await reveal(protector, row, principal, undefined, signal);
  if (!constantTimeTextEqual(await storedTurnId(protector, principal, revealed.requestId), row.id))
    throw new LocalPilotTurnPersistenceError();
  return turnResult(row, revealed);
}

async function lockActiveAuthority(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
): Promise<boolean> {
  return (await readActiveMemberAuthority(transaction, principal)) !== undefined;
}

async function readActiveMemberAuthority(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
): Promise<LocalPilotMemberAuthority | undefined> {
  let household;
  try {
    // Contractual first business query and lock order: household, then member.
    household = await transaction.query<{ id: string }>(
      `SELECT household.id
       FROM local_pilot_households AS household
       WHERE household.id = $1
         AND household.status = 'active'
         AND household.stop_use_epoch = 0
       FOR SHARE OF household`,
      [principal.householdId],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  if (household.rowCount !== 1 || household.rows.length !== 1) return undefined;

  let member;
  try {
    member = await transaction.query<{ id: string; role: unknown; system_admin: unknown }>(
      `SELECT member.id, member.role, member.system_admin
       FROM local_pilot_members AS member
       WHERE member.household_id = $1
         AND member.id = $2
         AND member.status = 'active'
         AND member.revoked_at IS NULL
       FOR SHARE OF member`,
      [principal.householdId, principal.memberId],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  if (member.rowCount !== 1 || member.rows.length !== 1) return undefined;
  const row = member.rows[0];
  if (
    !row ||
    (row.role !== 'primary_guardian' && row.role !== 'co_guardian' && row.role !== 'caregiver') ||
    typeof row.system_admin !== 'boolean' ||
    (row.role === 'caregiver' && row.system_admin)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({ role: row.role, systemAdmin: row.system_admin });
}

async function ensureConversation(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  requested: NormalizedConversationBinding | Readonly<{ conversationId: string }>,
  create: boolean,
  signal?: AbortSignal,
): Promise<LocalPilotConversation> {
  if (create) {
    if (!isFullConversationBinding(requested)) {
      throw new LocalPilotConversationBindingError();
    }
    const inserted = await safeQuery<LocalPilotConversationRow>(
      transaction,
      `INSERT INTO local_pilot_conversations
         (id, household_id, member_id, provider_id, provider_configuration_id, model)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING
       RETURNING id, household_id, member_id, visibility,
                 provider_id, provider_configuration_id, model, created_at`,
      [
        requested.conversationId,
        principal.householdId,
        principal.memberId,
        requested.providerId,
        requested.providerConfigurationId,
        requested.model,
      ],
      signal,
    );
    if (inserted.rowCount === 1 && inserted.rows.length === 1) {
      return conversationResult(validConversationRow(inserted.rows[0], principal));
    }
    if (inserted.rowCount !== 0 || inserted.rows.length !== 0) {
      throw new LocalPilotTurnPersistenceError();
    }
    // `newConversation` is an atomic first-turn coordinate. Any existing
    // conversation can only be an idempotent replay of that same first turn;
    // the caller must never append a different request through this path.
    throw new LocalPilotConversationReplayConflictError();
  }

  const existing = await getConversation(
    transaction,
    principal,
    requested.conversationId,
    true,
    signal,
  );
  if (existing === undefined) {
    if (create) throw new LocalPilotConversationReplayConflictError();
    throw new LocalPilotConversationBindingError();
  }
  if (
    isFullConversationBinding(requested) &&
    (existing.providerId !== requested.providerId ||
      existing.providerConfigurationId !== requested.providerConfigurationId ||
      !constantTimeTextEqual(existing.model, requested.model))
  ) {
    throw new LocalPilotConversationReplayConflictError();
  }
  return existing;
}

async function getConversation(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  forShare: boolean,
  signal?: AbortSignal,
): Promise<LocalPilotConversation | undefined> {
  const summaryProjection = forShare
    ? `NULL::bigint AS turn_count, NULL::timestamptz AS last_activity_at,
       NULL::text AS last_reply_source`
    : `(SELECT count(*)::bigint
        FROM local_pilot_turns AS counted
        WHERE counted.household_id = conversation.household_id
          AND counted.member_id = conversation.member_id
          AND counted.conversation_id = conversation.id) AS turn_count,
       COALESCE(
         (SELECT recent.created_at
          FROM local_pilot_turns AS recent
          WHERE recent.household_id = conversation.household_id
            AND recent.member_id = conversation.member_id
            AND recent.conversation_id = conversation.id
          ORDER BY recent.created_at DESC, recent.id DESC LIMIT 1),
         conversation.created_at
       ) AS last_activity_at,
       (SELECT recent.reply_source
        FROM local_pilot_turns AS recent
        WHERE recent.household_id = conversation.household_id
          AND recent.member_id = conversation.member_id
          AND recent.conversation_id = conversation.id
        ORDER BY recent.created_at DESC, recent.id DESC LIMIT 1) AS last_reply_source`;
  const result = await safeQuery<LocalPilotConversationRow>(
    transaction,
    `SELECT conversation.id, conversation.household_id, conversation.member_id,
            conversation.visibility, conversation.provider_id,
            conversation.provider_configuration_id, conversation.model,
            conversation.created_at, ${summaryProjection}
     FROM local_pilot_conversations AS conversation
     WHERE conversation.household_id = $1 AND conversation.member_id = $2
       AND conversation.id = $3 AND conversation.visibility = 'member_private'
     ${forShare ? 'FOR SHARE OF conversation' : ''}`,
    [principal.householdId, principal.memberId, conversationId],
    signal,
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotTurnPersistenceError();
  }
  return conversationResult(validConversationRow(result.rows[0], principal), !forShare);
}

function isFullConversationBinding(
  value: NormalizedConversationBinding | Readonly<{ conversationId: string }>,
): value is NormalizedConversationBinding {
  return Object.hasOwn(value, 'providerId');
}

async function safeQuery<R extends QueryResultRow>(
  transaction: Queryable,
  sql: string,
  values: readonly unknown[],
  signal?: AbortSignal,
): Promise<QueryResult<R>> {
  try {
    const result = await transaction.query<R>(sql, values);
    signal?.throwIfAborted();
    return result;
  } catch {
    signal?.throwIfAborted();
    throw new LocalPilotTurnPersistenceError();
  }
}

async function findExactRow(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  turnId: string,
): Promise<ValidLocalPilotTurnRow | undefined> {
  let result;
  try {
    result = await transaction.query<LocalPilotTurnRow>(
      `SELECT id, household_id, member_id, visibility,
              conversation_id, request_fingerprint, request_ciphertext,
              reply_ciphertext, reply_source, provider_metadata,
              provider_failure_code, child_profile_version_used,
              feedback, feedback_reason, feedback_at, created_at
       FROM local_pilot_turns
       WHERE household_id = $1 AND member_id = $2 AND id = $3
         AND visibility = 'member_private'`,
      [principal.householdId, principal.memberId, turnId],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotTurnPersistenceError();
  }
  return validStoredRow(result.rows[0], principal, turnId);
}

async function listRecentRows(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  limit: number,
): Promise<readonly ValidLocalPilotTurnRow[]> {
  let result;
  try {
    result = await transaction.query<LocalPilotTurnRow>(
      `SELECT turn.id, turn.household_id, turn.member_id, turn.visibility,
              turn.conversation_id, turn.request_fingerprint, turn.request_ciphertext,
              turn.reply_ciphertext, turn.reply_source, turn.provider_metadata,
              turn.provider_failure_code, turn.child_profile_version_used,
              turn.feedback, turn.feedback_reason, turn.feedback_at, turn.created_at
       FROM local_pilot_turns AS turn
       JOIN local_pilot_conversations AS conversation
         ON conversation.household_id = turn.household_id
        AND conversation.member_id = turn.member_id
        AND conversation.id = turn.conversation_id
       WHERE turn.household_id = $1 AND turn.member_id = $2
         AND turn.visibility = 'member_private'
         AND conversation.provider_id <> 'legacy'
       ORDER BY turn.created_at DESC, turn.id DESC
       LIMIT $3`,
      [principal.householdId, principal.memberId, limit],
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
  if (result.rowCount !== result.rows.length || result.rows.length > limit) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze(result.rows.map((row) => validStoredRow(row, principal)));
}

async function listConversationTurnRows(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  limit: number,
  signal?: AbortSignal,
): Promise<readonly ValidLocalPilotTurnRow[]> {
  const result = await safeQuery<LocalPilotTurnRow>(
    transaction,
    `SELECT recent.id, recent.household_id, recent.member_id, recent.visibility,
            recent.conversation_id, recent.request_fingerprint, recent.request_ciphertext,
            recent.reply_ciphertext, recent.reply_source, recent.provider_metadata,
            recent.provider_failure_code, recent.child_profile_version_used,
            recent.feedback, recent.feedback_reason, recent.feedback_at, recent.created_at
     FROM (
       SELECT turn.id, turn.household_id, turn.member_id, turn.visibility,
              turn.conversation_id, turn.request_fingerprint, turn.request_ciphertext,
              turn.reply_ciphertext, turn.reply_source, turn.provider_metadata,
              turn.provider_failure_code, turn.child_profile_version_used,
              turn.feedback, turn.feedback_reason, turn.feedback_at, turn.created_at
       FROM local_pilot_turns AS turn
       WHERE turn.household_id = $1 AND turn.member_id = $2
         AND turn.conversation_id = $3 AND turn.visibility = 'member_private'
       ORDER BY turn.created_at DESC, turn.id DESC
       LIMIT $4
     ) AS recent
     ORDER BY recent.created_at, recent.id`,
    [principal.householdId, principal.memberId, conversationId, limit],
    signal,
  );
  if (result.rowCount !== result.rows.length || result.rows.length > limit) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze(
    result.rows.map((row) => validStoredRow(row, principal, undefined, conversationId)),
  );
}

async function getConversationFirstTurnRow(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  signal?: AbortSignal,
): Promise<ValidLocalPilotTurnRow | undefined> {
  const result = await safeQuery<LocalPilotTurnRow>(
    transaction,
    `SELECT id, household_id, member_id, visibility,
            conversation_id, request_fingerprint, request_ciphertext,
            reply_ciphertext, reply_source, provider_metadata,
            provider_failure_code, child_profile_version_used,
            feedback, feedback_reason, feedback_at, created_at
     FROM local_pilot_turns
     WHERE household_id = $1 AND member_id = $2 AND conversation_id = $3
       AND visibility = 'member_private'
     ORDER BY created_at, id
     LIMIT 1`,
    [principal.householdId, principal.memberId, conversationId],
    signal,
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotTurnPersistenceError();
  }
  return validStoredRow(result.rows[0], principal, undefined, conversationId);
}

async function listConversationContextTurnRows(
  transaction: Queryable,
  principal: LocalPilotTurnPrincipal,
  conversationId: string,
  limit: number,
  signal?: AbortSignal,
): Promise<readonly ValidLocalPilotTurnRow[]> {
  const result = await safeQuery<LocalPilotTurnRow>(
    transaction,
    `SELECT recent.id, recent.household_id, recent.member_id, recent.visibility,
            recent.conversation_id, recent.request_fingerprint, recent.request_ciphertext,
            recent.reply_ciphertext, recent.reply_source, recent.provider_metadata,
            recent.provider_failure_code, recent.child_profile_version_used,
            recent.feedback, recent.feedback_reason, recent.feedback_at, recent.created_at
     FROM (
       SELECT turn.id, turn.household_id, turn.member_id, turn.visibility,
              turn.conversation_id, turn.request_fingerprint, turn.request_ciphertext,
              turn.reply_ciphertext, turn.reply_source, turn.provider_metadata,
              turn.provider_failure_code, turn.child_profile_version_used,
              turn.feedback, turn.feedback_reason, turn.feedback_at, turn.created_at
       FROM local_pilot_turns AS turn
       JOIN local_pilot_conversations AS conversation
         ON conversation.household_id = turn.household_id
        AND conversation.member_id = turn.member_id
        AND conversation.id = turn.conversation_id
       WHERE turn.household_id = $1 AND turn.member_id = $2
         AND turn.conversation_id = $3 AND turn.visibility = 'member_private'
         AND conversation.provider_id <> 'legacy'
         AND turn.reply_source = 'provider'
         AND turn.provider_metadata IS NOT NULL
         AND turn.provider_metadata ->> 'provider' = conversation.provider_id
         AND turn.provider_metadata ->> 'model' = conversation.model
       ORDER BY turn.created_at DESC, turn.id DESC
       LIMIT $4
     ) AS recent
     ORDER BY recent.created_at, recent.id`,
    [principal.householdId, principal.memberId, conversationId, limit],
    signal,
  );
  if (result.rowCount !== result.rows.length || result.rows.length > limit) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze(
    result.rows.map((row) => validStoredRow(row, principal, undefined, conversationId)),
  );
}

type ValidLocalPilotTurnRow = Readonly<{
  id: string;
  household_id: string;
  member_id: string;
  visibility: 'member_private';
  conversation_id: string;
  request_fingerprint: string;
  request_ciphertext: Uint8Array;
  reply_ciphertext: Uint8Array;
  reply_source: LocalPilotTurnReplySource;
  provider_metadata: LocalPilotTurnProviderMetadata | null;
  provider_failure_code: LocalPilotProviderFailureCode | null;
  child_profile_version_used: number | null;
  feedback: LocalPilotTurnFeedback | null;
  feedback_reason: LocalPilotTurnFeedbackReason | null;
  feedback_at: string | null;
  created_at: string;
}>;

type ValidLocalPilotConversationRow = Readonly<{
  id: string;
  household_id: string;
  member_id: string;
  visibility: 'member_private';
  provider_id: LocalPilotConversationProviderId | 'legacy';
  provider_configuration_id: string | null;
  model: string;
  created_at: string;
  turn_count: number | null;
  last_activity_at: string | null;
  last_reply_source: LocalPilotTurnReplySource | null;
}>;

function validStoredRow(
  candidate: LocalPilotTurnRow | undefined,
  principal: LocalPilotTurnPrincipal,
  turnId?: string,
  conversationId?: string,
): ValidLocalPilotTurnRow {
  if (
    candidate === undefined ||
    typeof candidate.id !== 'string' ||
    !OPAQUE_ID_PATTERN.test(candidate.id) ||
    (turnId !== undefined && candidate.id !== turnId) ||
    candidate.household_id !== principal.householdId ||
    candidate.member_id !== principal.memberId ||
    candidate.visibility !== 'member_private' ||
    typeof candidate.conversation_id !== 'string' ||
    !OPAQUE_ID_PATTERN.test(candidate.conversation_id) ||
    (conversationId !== undefined && candidate.conversation_id !== conversationId) ||
    typeof candidate.request_fingerprint !== 'string' ||
    !FINGERPRINT_PATTERN.test(candidate.request_fingerprint) ||
    !isTurnReplySource(candidate.reply_source) ||
    (candidate.provider_failure_code !== null &&
      !isProviderFailureCode(candidate.provider_failure_code)) ||
    (candidate.feedback !== null && !isTurnFeedback(candidate.feedback)) ||
    (candidate.feedback_reason !== null && !isTurnFeedbackReason(candidate.feedback_reason))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const createdAt = canonicalTimestamp(candidate.created_at);
  const metadata = validProviderMetadata(candidate.provider_metadata, true);
  const childProfileVersionUsed = validPersistedChildProfileVersion(
    candidate.child_profile_version_used,
  );
  const feedbackAt =
    candidate.feedback_at === null ? null : canonicalTimestamp(candidate.feedback_at);
  if (
    !validProvenanceTuple(candidate.reply_source, metadata, candidate.provider_failure_code) ||
    !validChildProfileProvenanceTuple(candidate.reply_source, childProfileVersionUsed) ||
    !validFeedbackTuple(candidate.feedback, candidate.feedback_reason, feedbackAt) ||
    (feedbackAt !== null && feedbackAt < createdAt)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: candidate.id,
    household_id: candidate.household_id,
    member_id: candidate.member_id,
    visibility: 'member_private' as const,
    conversation_id: candidate.conversation_id,
    request_fingerprint: candidate.request_fingerprint,
    request_ciphertext: validPaf2Ciphertext(candidate.request_ciphertext),
    reply_ciphertext: validPaf2Ciphertext(candidate.reply_ciphertext),
    reply_source: candidate.reply_source,
    provider_metadata: metadata,
    provider_failure_code: candidate.provider_failure_code,
    child_profile_version_used: childProfileVersionUsed,
    feedback: candidate.feedback,
    feedback_reason: candidate.feedback_reason,
    feedback_at: feedbackAt,
    created_at: createdAt,
  });
}

function protectionContext(
  principal: LocalPilotTurnPrincipal,
  turnId: string,
  fieldName: 'request' | 'reply',
): FieldProtectionContext {
  return Object.freeze({
    purpose: fieldName === 'request' ? REQUEST_PROTECTION_PURPOSE : REPLY_PROTECTION_PURPOSE,
    householdId: principal.householdId,
    memberId: principal.memberId,
    recordId: turnId,
    fieldName,
  });
}

function normalizeStoreInput(input: StoreLocalPilotTurnInput): NormalizedStoreInput {
  const candidate = strictInputRecord(input, ['principal', 'requestId', 'request']);
  const principal = validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal);
  const requestId = validUuid(candidate['requestId'] as string);
  const request = validInputText(
    candidate['request'] as string,
    LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  );
  return Object.freeze({
    principal,
    requestId,
    request,
    requestEnvelope: validRequestEnvelopeForProtection(requestId, request, null, null, null, null),
    asq3ReportContext: null,
    healthExamContext: null,
    childResourceContext: null,
    growthJournalContext: null,
  });
}

function normalizeStoreResolvedInput(
  input: StoreResolvedLocalPilotTurnInput,
): NormalizedStoreResolvedInput {
  const candidate = strictAllowedInputRecord(input, [
    'principal',
    'requestId',
    'request',
    'reply',
    'conversationId',
    'newConversation',
    'replySource',
    'providerMetadata',
    'providerFailureCode',
    'childProfileVersionUsed',
    'asq3ReportContext',
    'healthExamContext',
    'childResourceContext',
    'growthJournalContext',
  ]);
  const principal = validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal);
  const requestId = validUuid(candidate['requestId'] as string);
  const request = validInputText(
    candidate['request'] as string,
    LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  );
  const keys = Reflect.ownKeys(candidate);
  if (keys.length === 4) {
    const base = Object.freeze({
      principal,
      requestId,
      request,
      requestEnvelope: validRequestEnvelopeForProtection(
        requestId,
        request,
        null,
        null,
        null,
        null,
      ),
      asq3ReportContext: null,
      healthExamContext: null,
      childResourceContext: null,
      growthJournalContext: null,
      reply: validInputText(candidate['reply'] as string, LOCAL_PILOT_TURN_REPLY_MAX_BYTES),
    });
    return Object.freeze({
      ...base,
      conversation: null,
      createConversation: true,
      replySource: 'legacy' as const,
      providerMetadata: null,
      providerFailureCode: null,
      childProfileVersionUsed: null,
    });
  }
  for (const required of ['replySource'] as const) {
    if (!hasOwnDataProperty(candidate, required)) throw new LocalPilotTurnValidationError();
  }
  const hasConversation = hasOwnDataProperty(candidate, 'conversationId');
  const hasNewConversation = hasOwnDataProperty(candidate, 'newConversation');
  if (hasConversation === hasNewConversation) throw new LocalPilotTurnValidationError();
  if (!isResolvedReplySource(candidate['replySource'])) {
    throw new LocalPilotTurnValidationError();
  }
  const providerMetadata = hasOwnDataProperty(candidate, 'providerMetadata')
    ? validProviderMetadata(candidate['providerMetadata'], false)
    : null;
  const providerFailureCode = hasOwnDataProperty(candidate, 'providerFailureCode')
    ? candidate['providerFailureCode']
    : null;
  if (providerFailureCode !== null && !isProviderFailureCode(providerFailureCode)) {
    throw new LocalPilotTurnValidationError();
  }
  if (
    providerMetadata !== null &&
    !constantTimeTextEqual(providerMetadata.correlationId, requestId)
  ) {
    throw new LocalPilotTurnValidationError();
  }
  if (!validProvenanceTuple(candidate['replySource'], providerMetadata, providerFailureCode)) {
    throw new LocalPilotTurnValidationError();
  }
  const childProfileVersionUsed = hasOwnDataProperty(candidate, 'childProfileVersionUsed')
    ? validChildProfileVersion(candidate['childProfileVersionUsed'])
    : null;
  if (!validChildProfileProvenanceTuple(candidate['replySource'], childProfileVersionUsed)) {
    throw new LocalPilotTurnValidationError();
  }
  const asq3ReportContext = hasOwnDataProperty(candidate, 'asq3ReportContext')
    ? validAsq3ReportContext(candidate['asq3ReportContext'])
    : null;
  if (!validAsq3ReportContextTuple(candidate['replySource'], asq3ReportContext)) {
    throw new LocalPilotTurnValidationError();
  }
  const healthExamContext = hasOwnDataProperty(candidate, 'healthExamContext')
    ? validHealthExamContext(candidate['healthExamContext'])
    : null;
  if (!validHealthExamContextTuple(candidate['replySource'], healthExamContext)) {
    throw new LocalPilotTurnValidationError();
  }
  const childResourceContext = hasOwnDataProperty(candidate, 'childResourceContext')
    ? validChildResourceContext(candidate['childResourceContext'])
    : null;
  if (!validChildResourceContextTuple(candidate['replySource'], childResourceContext)) {
    throw new LocalPilotTurnValidationError();
  }
  const growthJournalContext = hasOwnDataProperty(candidate, 'growthJournalContext')
    ? validGrowthJournalContext(candidate['growthJournalContext'])
    : null;
  if (!validGrowthJournalContextTuple(candidate['replySource'], growthJournalContext)) {
    throw new LocalPilotTurnValidationError();
  }
  const base = Object.freeze({
    principal,
    requestId,
    request,
    requestEnvelope: validRequestEnvelopeForProtection(
      requestId,
      request,
      asq3ReportContext,
      healthExamContext,
      childResourceContext,
      growthJournalContext,
    ),
    asq3ReportContext,
    healthExamContext,
    childResourceContext,
    growthJournalContext,
    reply: validInputText(candidate['reply'] as string, LOCAL_PILOT_TURN_REPLY_MAX_BYTES),
  });
  const conversation = hasNewConversation
    ? normalizeConversationBinding(candidate['newConversation'])
    : Object.freeze({ conversationId: validUuid(candidate['conversationId'] as string) });
  return Object.freeze({
    ...base,
    conversation,
    createConversation: hasNewConversation,
    replySource: candidate['replySource'],
    providerMetadata,
    providerFailureCode,
    childProfileVersionUsed,
  });
}

function legacyResolvedInput(
  input: NormalizedStoreInput,
  reply: string,
): NormalizedStoreResolvedInput {
  return Object.freeze({
    ...input,
    reply,
    conversation: null,
    createConversation: true,
    replySource: 'legacy' as const,
    providerMetadata: null,
    providerFailureCode: null,
    childProfileVersionUsed: null,
  });
}

function normalizeConversationBinding(value: unknown): NormalizedConversationBinding {
  const candidate = strictInputRecord(value, [
    'conversationId',
    'providerId',
    'providerConfigurationId',
    'model',
  ]);
  if (!isConversationProviderId(candidate['providerId'])) {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    conversationId: validUuid(candidate['conversationId'] as string),
    providerId: candidate['providerId'],
    providerConfigurationId: validConfigurationUuid(candidate['providerConfigurationId'] as string),
    model: validBoundedLabel(candidate['model'], 255),
  });
}

function normalizeGetConversationInput(input: GetLocalPilotConversationInput): Readonly<{
  principal: LocalPilotTurnPrincipal;
  conversationId: string;
}> {
  const candidate = strictInputRecord(input, ['principal', 'conversationId']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    conversationId: validUuid(candidate['conversationId'] as string),
  });
}

function normalizeListConversationsInput(input: ListLocalPilotConversationsInput): Readonly<{
  principal: LocalPilotTurnPrincipal;
  limit: number;
}> {
  const candidate = strictInputRecord(input, ['principal', 'limit']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    limit: validLimit(candidate['limit'], LOCAL_PILOT_CONVERSATION_LIST_LIMIT_MAX),
  });
}

function normalizeListConversationTurnsInput(
  input: ListLocalPilotConversationTurnsInput,
): Readonly<{
  principal: LocalPilotTurnPrincipal;
  conversationId: string;
  limit: number;
}> {
  const candidate = strictInputRecord(input, ['principal', 'conversationId', 'limit']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    conversationId: validUuid(candidate['conversationId'] as string),
    limit: validLimit(candidate['limit'], LOCAL_PILOT_CONVERSATION_TURN_LIMIT_MAX),
  });
}

function normalizeListConversationContextTurnsInput(
  input: ListLocalPilotConversationContextTurnsInput,
): Readonly<{
  principal: LocalPilotTurnPrincipal;
  conversationId: string;
  limit: number;
}> {
  const candidate = strictInputRecord(input, ['principal', 'conversationId', 'limit']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    conversationId: validUuid(candidate['conversationId'] as string),
    limit: validLimit(candidate['limit'], LOCAL_PILOT_CONVERSATION_CONTEXT_TURN_LIMIT_MAX),
  });
}

function normalizeSetFeedbackInput(input: SetLocalPilotTurnFeedbackInput): Readonly<{
  principal: LocalPilotTurnPrincipal;
  conversationId: string;
  requestId: string;
  feedback: LocalPilotTurnFeedback | null;
  reason: LocalPilotTurnFeedbackReason | null;
}> {
  const candidate = strictInputRecord(input, [
    'principal',
    'conversationId',
    'requestId',
    'feedback',
    'reason',
  ]);
  const feedback = candidate['feedback'];
  const reason = candidate['reason'];
  if (
    (feedback !== null && !isTurnFeedback(feedback)) ||
    (reason !== null && !isTurnFeedbackReason(reason)) ||
    !validFeedbackTuple(feedback, reason, feedback === null ? null : 'pending')
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    conversationId: validUuid(candidate['conversationId'] as string),
    requestId: validUuid(candidate['requestId'] as string),
    feedback,
    reason,
  });
}

function normalizeListRecentInput(
  input: ListRecentLocalPilotTurnsInput,
): NormalizedListRecentInput {
  const candidate = strictInputRecord(input, ['principal', 'limit']);
  const limit = candidate['limit'];
  if (
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > LOCAL_PILOT_TURN_RECENT_LIMIT_MAX
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    limit,
  });
}

function normalizeFindInput(input: FindExactLocalPilotTurnInput): Readonly<{
  principal: LocalPilotTurnPrincipal;
  requestId: string;
}> {
  const candidate = strictInputRecord(input, ['principal', 'requestId']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'] as LocalPilotTurnPrincipal),
    requestId: validUuid(candidate['requestId'] as string),
  });
}

function validPrincipal(value: LocalPilotTurnPrincipal): LocalPilotTurnPrincipal {
  const candidate = strictInputRecord(value, ['householdId', 'memberId']);
  return Object.freeze({
    householdId: validUuid(candidate['householdId'] as string),
    memberId: validUuid(candidate['memberId'] as string),
  });
}

function strictInputRecord(
  value: unknown,
  expectedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotTurnValidationError();
  }
  const candidate = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(candidate);
  if (ownKeys.some((key) => typeof key !== 'string')) {
    throw new LocalPilotTurnValidationError();
  }
  const actualKeys = (ownKeys as string[]).sort();
  const expected = [...expectedKeys].sort();
  if (
    actualKeys.length !== expected.length ||
    actualKeys.some((key, index) => key !== expected[index]) ||
    actualKeys.some((key) => !hasOwnDataProperty(candidate, key))
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return candidate;
}

function strictAllowedInputRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotTurnValidationError();
  }
  const candidate = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(candidate);
  if (
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        !allowedKeys.includes(key) ||
        !hasOwnDataProperty(candidate, key),
    )
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return candidate;
}

function strictOptionsRecord(options: unknown): PgLocalPilotTurnRepositoryOptions {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LocalPilotTurnPersistenceError();
  }
  const ownKeys = Reflect.ownKeys(options);
  if (
    ownKeys.length !== 3 ||
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'transactionPort' && key !== 'fieldProtector' && key !== 'replyPolicy') ||
        !hasOwnDataProperty(options, key),
    ) ||
    !hasOwnDataProperty(options, 'transactionPort') ||
    !hasOwnDataProperty(options, 'fieldProtector') ||
    !hasOwnDataProperty(options, 'replyPolicy')
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return options as PgLocalPilotTurnRepositoryOptions;
}

function validReplyPolicy(value: unknown): LocalPilotTurnReplyPolicy {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotTurnPersistenceError();
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const ownKeys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    ownKeys.length !== 2 ||
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'purpose' && key !== 'evaluate') ||
        !hasOwnDataProperty(value, key),
    )
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const candidate = value as Record<string, unknown>;
  if (
    candidate['purpose'] !== LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE ||
    typeof candidate['evaluate'] !== 'function'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
    evaluate: candidate['evaluate'] as LocalPilotTurnReplyPolicy['evaluate'],
  });
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const property = Object.getOwnPropertyDescriptor(value, key);
  return property !== undefined && Object.hasOwn(property, 'value');
}

function validUuid(value: string): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotTurnValidationError();
  }
  return value;
}

function validConfigurationUuid(value: string): string {
  if (typeof value !== 'string' || !CONFIGURATION_UUID_PATTERN.test(value)) {
    throw new LocalPilotTurnValidationError();
  }
  return value;
}

function validLimit(value: unknown, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new LocalPilotTurnValidationError();
  }
  return value;
}

function validBoundedLabel(value: unknown, maximumBytes: number): string {
  if (typeof value !== 'string' || containsControlCharacter(value)) {
    throw new LocalPilotTurnValidationError();
  }
  return validInputText(value, maximumBytes);
}

function validCalendarDate(value: unknown): string {
  if (typeof value !== 'string') throw new LocalPilotTurnValidationError();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (match === null) throw new LocalPilotTurnValidationError();
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1_000 ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return value;
}

function isConversationProviderId(value: unknown): value is LocalPilotConversationProviderId {
  return LOCAL_PILOT_CONVERSATION_PROVIDER_IDS.some((candidate) => candidate === value);
}

function isTurnReplySource(value: unknown): value is LocalPilotTurnReplySource {
  return LOCAL_PILOT_TURN_REPLY_SOURCES.some((candidate) => candidate === value);
}

function isResolvedReplySource(value: unknown): value is LocalPilotResolvedTurnReplySource {
  return isTurnReplySource(value) && value !== 'legacy';
}

function isProviderFailureCode(value: unknown): value is LocalPilotProviderFailureCode {
  return LOCAL_PILOT_PROVIDER_FAILURE_CODES.some((candidate) => candidate === value);
}

function isTurnFeedback(value: unknown): value is LocalPilotTurnFeedback {
  return value === 'helpful' || value === 'not_helpful';
}

function isTurnFeedbackReason(value: unknown): value is LocalPilotTurnFeedbackReason {
  return LOCAL_PILOT_TURN_FEEDBACK_REASONS.some((candidate) => candidate === value);
}

function validInputText(value: string, maximumBytes: number): string {
  if (typeof value !== 'string') throw new LocalPilotTurnValidationError();
  const encoded = Buffer.from(value, 'utf8');
  try {
    if (
      encoded.byteLength < 1 ||
      encoded.byteLength > maximumBytes ||
      encoded.toString('utf8') !== value
    ) {
      throw new LocalPilotTurnValidationError();
    }
    return value;
  } finally {
    encoded.fill(0);
  }
}

function validProviderMetadata(
  value: unknown,
  persistence: boolean,
): LocalPilotTurnProviderMetadata | null {
  if (value === null) return null;
  try {
    const candidate = strictMetadataRecord(value);
    const metadata = Object.freeze({
      provider: validBoundedLabel(candidate['provider'], 64),
      model: validBoundedLabel(candidate['model'], 255),
      version: validBoundedLabel(candidate['version'], 255),
      region: validBoundedLabel(candidate['region'], 64),
      retention: validBoundedLabel(candidate['retention'], 64),
      latencyMs: validNonNegativeInteger(candidate['latencyMs']),
      ...(hasOwnDataProperty(candidate, 'inputUnits')
        ? { inputUnits: validNonNegativeInteger(candidate['inputUnits']) }
        : {}),
      ...(hasOwnDataProperty(candidate, 'outputUnits')
        ? { outputUnits: validNonNegativeInteger(candidate['outputUnits']) }
        : {}),
      correlationId: validUuid(candidate['correlationId'] as string),
      ...(hasOwnDataProperty(candidate, 'upstreamRequestId')
        ? { upstreamRequestId: validBoundedLabel(candidate['upstreamRequestId'], 255) }
        : {}),
    });
    if (Buffer.byteLength(JSON.stringify(metadata), 'utf8') > 4_096) {
      throw new LocalPilotTurnValidationError();
    }
    return metadata;
  } catch {
    if (persistence) throw new LocalPilotTurnPersistenceError();
    throw new LocalPilotTurnValidationError();
  }
}

function strictMetadataRecord(value: unknown): Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new LocalPilotTurnValidationError();
  }
  const required = [
    'provider',
    'model',
    'version',
    'region',
    'retention',
    'latencyMs',
    'correlationId',
  ];
  const optional = ['inputUnits', 'outputUnits', 'upstreamRequestId'];
  const candidate = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(candidate);
  if (
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        (!required.includes(key) && !optional.includes(key)) ||
        !hasOwnDataProperty(candidate, key),
    ) ||
    required.some((key) => !hasOwnDataProperty(candidate, key))
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return candidate;
}

function validNonNegativeInteger(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 2_147_483_647
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return value;
}

function validChildProfileVersion(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 2_147_483_647
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return value;
}

function validPersistedChildProfileVersion(value: unknown): number | null {
  if (value === null) return null;
  try {
    return validChildProfileVersion(
      typeof value === 'string' && /^(?:[1-9][0-9]*)$/u.test(value) ? Number(value) : value,
    );
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
}

function validProvenanceTuple(
  source: LocalPilotTurnReplySource,
  metadata: LocalPilotTurnProviderMetadata | null,
  failure: LocalPilotProviderFailureCode | null,
): boolean {
  if (source === 'provider') return metadata !== null && failure === null;
  if (source === 'provider_fallback') return metadata === null && failure !== null;
  return metadata === null && failure === null;
}

function validChildProfileProvenanceTuple(
  source: LocalPilotTurnReplySource,
  childProfileVersionUsed: number | null,
): boolean {
  return (
    childProfileVersionUsed === null || source === 'provider' || source === 'provider_fallback'
  );
}

function validAsq3ReportContext(value: unknown): LocalPilotTurnAsq3ReportContext {
  const candidate = strictInputRecord(value, ['reportId', 'version', 'usedForGeneration']);
  if (typeof candidate['usedForGeneration'] !== 'boolean') {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    reportId: validUuid(candidate['reportId'] as string),
    version: validChildProfileVersion(candidate['version']),
    usedForGeneration: candidate['usedForGeneration'],
  });
}

function validAsq3ReportContextTuple(
  source: LocalPilotTurnReplySource,
  context: LocalPilotTurnAsq3ReportContext | null,
): boolean {
  if (context === null) return true;
  const providerWasAttempted = source === 'provider' || source === 'provider_fallback';
  return context.usedForGeneration === providerWasAttempted;
}

function validHealthExamContext(value: unknown): LocalPilotTurnHealthExamContext {
  const candidate = strictInputRecord(value, ['examId', 'version', 'usedForGeneration']);
  if (typeof candidate['usedForGeneration'] !== 'boolean') {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    examId: validUuid(candidate['examId'] as string),
    version: validChildProfileVersion(candidate['version']),
    usedForGeneration: candidate['usedForGeneration'],
  });
}

function validHealthExamContextTuple(
  source: LocalPilotTurnReplySource,
  context: LocalPilotTurnHealthExamContext | null,
): boolean {
  if (context === null) return true;
  const providerWasAttempted = source === 'provider' || source === 'provider_fallback';
  return context.usedForGeneration === providerWasAttempted;
}

function validChildResourceContext(value: unknown): LocalPilotTurnChildResourceContext {
  const requiredKeys = ['intent', 'status', 'usedForGeneration', 'target', 'sources'] as const;
  const candidate = strictAllowedInputRecord(value, [...requiredKeys, 'selectionOrigin']);
  if (requiredKeys.some((key) => !hasOwnDataProperty(candidate, key))) {
    throw new LocalPilotTurnValidationError();
  }
  const intent = candidate['intent'];
  const status = candidate['status'];
  const selectionOrigin = hasOwnDataProperty(candidate, 'selectionOrigin')
    ? candidate['selectionOrigin']
    : undefined;
  const target = validChildResourceTarget(candidate['target']);
  const sourcesValue = candidate['sources'];
  if (
    !LOCAL_PILOT_TURN_CHILD_RESOURCE_INTENTS.some((item) => item === intent) ||
    !LOCAL_PILOT_TURN_CHILD_RESOURCE_STATUSES.some((item) => item === status) ||
    (selectionOrigin !== undefined &&
      !LOCAL_PILOT_TURN_CHILD_RESOURCE_SELECTION_ORIGINS.some(
        (item) => item === selectionOrigin,
      )) ||
    typeof candidate['usedForGeneration'] !== 'boolean' ||
    !Array.isArray(sourcesValue) ||
    sourcesValue.length > LOCAL_PILOT_TURN_CHILD_RESOURCE_SOURCE_LIMIT
  ) {
    throw new LocalPilotTurnValidationError();
  }
  const seenResources = new Set<string>();
  const seenEvents = new Set<string>();
  let eventCount = 0;
  const sources = sourcesValue.map((sourceValue) => {
    const source = strictInputRecord(sourceValue, [
      'kind',
      'resourceId',
      'version',
      'label',
      'events',
    ]);
    const kind = source['kind'];
    if (kind !== 'toy' && kind !== 'book') throw new LocalPilotTurnValidationError();
    const resourceId = validUuid(source['resourceId'] as string);
    const resourceKey = `${kind}:${resourceId}`;
    if (seenResources.has(resourceKey)) throw new LocalPilotTurnValidationError();
    seenResources.add(resourceKey);
    if (!Array.isArray(source['events'])) throw new LocalPilotTurnValidationError();
    const events = source['events'].map((eventValue) => {
      const event = strictInputRecord(eventValue, ['eventId', 'version', 'occurredOn']);
      const eventId = validUuid(event['eventId'] as string);
      const eventKey = `${kind}:${eventId}`;
      eventCount += 1;
      if (eventCount > LOCAL_PILOT_TURN_CHILD_RESOURCE_EVENT_LIMIT || seenEvents.has(eventKey)) {
        throw new LocalPilotTurnValidationError();
      }
      seenEvents.add(eventKey);
      return Object.freeze({
        eventId,
        version: validChildProfileVersion(event['version']),
        occurredOn: validCalendarDate(event['occurredOn']),
      });
    });
    return Object.freeze({
      kind,
      resourceId,
      version: validChildProfileVersion(source['version']),
      label: validBoundedLabel(source['label'], 512),
      events: Object.freeze(events),
    });
  });
  const inventoryIntent = isChildResourceInventoryIntent(intent);
  if (
    (status === 'retrieved' && sources.length === 0) ||
    (status !== 'retrieved' &&
      (sources.length !== 0 || candidate['usedForGeneration'] === true || target !== null)) ||
    (inventoryIntent &&
      (candidate['usedForGeneration'] === true ||
        sources.some((source) => source.events.length > 0))) ||
    (selectionOrigin === 'explicit_target' && target === null) ||
    (selectionOrigin === 'text_selection' && target !== null) ||
    (target !== null &&
      (sources.length !== 1 ||
        sources[0]?.kind !== target.kind ||
        sources[0].resourceId !== target.resourceId ||
        sources[0].version !== target.version ||
        (target.kind === 'toy'
          ? intent !== 'toy_progress'
          : intent !== 'book_reading' && intent !== 'book_comprehension')))
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    intent,
    status,
    usedForGeneration: candidate['usedForGeneration'],
    ...(selectionOrigin === undefined
      ? {}
      : { selectionOrigin: selectionOrigin as LocalPilotTurnChildResourceSelectionOrigin }),
    target,
    sources: Object.freeze(sources),
  }) as LocalPilotTurnChildResourceContext;
}

function validChildResourceTarget(value: unknown): LocalPilotTurnChildResourceTarget | null {
  if (value === null) return null;
  const candidate = strictInputRecord(value, ['kind', 'resourceId', 'version']);
  if (candidate['kind'] !== 'toy' && candidate['kind'] !== 'book') {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    kind: candidate['kind'],
    resourceId: validUuid(candidate['resourceId'] as string),
    version: validChildProfileVersion(candidate['version']),
  });
}

function validChildResourceContextTuple(
  source: LocalPilotTurnReplySource,
  context: LocalPilotTurnChildResourceContext | null,
): boolean {
  if (context === null) return true;
  if (isChildResourceInventoryIntent(context.intent)) {
    return source === 'local_policy' && context.usedForGeneration === false;
  }
  const providerWasAttempted = source === 'provider' || source === 'provider_fallback';
  return context.usedForGeneration === providerWasAttempted;
}

function validGrowthJournalContext(value: unknown): LocalPilotTurnGrowthJournalContext {
  const candidate = strictInputRecord(value, ['sources', 'status', 'usedForGeneration']);
  const status = candidate['status'];
  const sourcesValue = candidate['sources'];
  if (
    !LOCAL_PILOT_TURN_GROWTH_JOURNAL_STATUSES.some((item) => item === status) ||
    typeof candidate['usedForGeneration'] !== 'boolean' ||
    !Array.isArray(sourcesValue) ||
    sourcesValue.length > LOCAL_PILOT_TURN_GROWTH_JOURNAL_SOURCE_LIMIT
  ) {
    throw new LocalPilotTurnValidationError();
  }
  const seenJournalIds = new Set<string>();
  const sources = sourcesValue.map((sourceValue) => {
    const source = strictInputRecord(sourceValue, [
      'hasRoutineNotes',
      'interestsCount',
      'journalId',
      'observedOn',
      'version',
    ]);
    const journalId = validUuid(source['journalId'] as string);
    if (seenJournalIds.has(journalId)) throw new LocalPilotTurnValidationError();
    seenJournalIds.add(journalId);
    if (
      !Number.isSafeInteger(source['interestsCount']) ||
      (source['interestsCount'] as number) < 0 ||
      (source['interestsCount'] as number) > 12 ||
      typeof source['hasRoutineNotes'] !== 'boolean'
    ) {
      throw new LocalPilotTurnValidationError();
    }
    return Object.freeze({
      journalId,
      version: validChildProfileVersion(source['version']),
      observedOn: validCalendarDate(source['observedOn']),
      interestsCount: source['interestsCount'] as number,
      hasRoutineNotes: source['hasRoutineNotes'],
    });
  });
  if (
    (status === 'retrieved' && sources.length === 0) ||
    (status !== 'retrieved' && (sources.length !== 0 || candidate['usedForGeneration'] === true))
  ) {
    throw new LocalPilotTurnValidationError();
  }
  return Object.freeze({
    status,
    usedForGeneration: candidate['usedForGeneration'],
    sources: Object.freeze(sources),
  }) as LocalPilotTurnGrowthJournalContext;
}

function validGrowthJournalContextTuple(
  source: LocalPilotTurnReplySource,
  context: LocalPilotTurnGrowthJournalContext | null,
): boolean {
  if (context === null) return true;
  const providerWasAttempted = source === 'provider' || source === 'provider_fallback';
  return context.status === 'retrieved'
    ? context.usedForGeneration === providerWasAttempted
    : providerWasAttempted === false && context.usedForGeneration === false;
}

function isChildResourceInventoryIntent(value: unknown): boolean {
  return value === 'toy_inventory' || value === 'book_inventory' || value === 'mixed_inventory';
}

function validFeedbackTuple(
  feedback: unknown,
  reason: unknown,
  feedbackAt: string | null,
): boolean {
  if (feedback === null) return reason === null && feedbackAt === null;
  if (feedback === 'helpful') return reason === null && feedbackAt !== null;
  return (
    feedback === 'not_helpful' &&
    (reason === null || isTurnFeedbackReason(reason)) &&
    feedbackAt !== null
  );
}

function validRevealedText(value: string): string {
  try {
    return validInputText(value, LOCAL_PILOT_TURN_REPLY_MAX_BYTES);
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
}

function validPolicyReply(value: unknown): string {
  try {
    return validInputText(value as string, LOCAL_PILOT_TURN_REPLY_MAX_BYTES);
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
}

function validRequestEnvelopeForProtection(
  requestId: string,
  request: string,
  asq3ReportContext: LocalPilotTurnAsq3ReportContext | null,
  healthExamContext: LocalPilotTurnHealthExamContext | null,
  childResourceContext: LocalPilotTurnChildResourceContext | null,
  growthJournalContext: LocalPilotTurnGrowthJournalContext | null,
): string {
  return validInputText(
    JSON.stringify(
      growthJournalContext !== null
        ? [
            7,
            requestId,
            request,
            asq3ReportContextTuple(asq3ReportContext),
            healthExamContextTuple(healthExamContext),
            childResourceContext === null ? null : childResourceContextTuple(childResourceContext),
            growthJournalContextTuple(growthJournalContext),
          ]
        : childResourceContext !== null
          ? [
              6,
              requestId,
              request,
              asq3ReportContextTuple(asq3ReportContext),
              healthExamContextTuple(healthExamContext),
              childResourceContextTuple(childResourceContext),
            ]
          : healthExamContext !== null
            ? [
                3,
                requestId,
                request,
                asq3ReportContext === null
                  ? null
                  : [
                      asq3ReportContext.reportId,
                      asq3ReportContext.version,
                      asq3ReportContext.usedForGeneration,
                    ],
                [
                  healthExamContext.examId,
                  healthExamContext.version,
                  healthExamContext.usedForGeneration,
                ],
              ]
            : asq3ReportContext === null
              ? [1, requestId, request]
              : [
                  2,
                  requestId,
                  request,
                  asq3ReportContext.reportId,
                  asq3ReportContext.version,
                  asq3ReportContext.usedForGeneration,
                ],
    ),
    LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
  );
}

function parseRequestEnvelope(
  value: string,
  expectedRequestId?: string,
): Readonly<{
  requestId: string;
  text: string;
  asq3ReportContext: LocalPilotTurnAsq3ReportContext | null;
  healthExamContext: LocalPilotTurnHealthExamContext | null;
  childResourceContext: LocalPilotTurnChildResourceContext | null;
  growthJournalContext: LocalPilotTurnGrowthJournalContext | null;
}> {
  try {
    const canonicalCandidate = validInputText(
      value,
      LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES,
    );
    const parsedValue: unknown = JSON.parse(canonicalCandidate);
    if (!Array.isArray(parsedValue) || JSON.stringify(parsedValue) !== canonicalCandidate) {
      throw new LocalPilotTurnPersistenceError();
    }
    const parsed = parsedValue as readonly unknown[];
    const envelopeVersion = parsed[0];
    const requestIdValue = parsed[1];
    const requestTextValue = parsed[2];
    const isLegacyEnvelope =
      parsed.length === 3 &&
      envelopeVersion === 1 &&
      typeof requestIdValue === 'string' &&
      typeof requestTextValue === 'string';
    const isAsq3Envelope =
      parsed.length === 6 &&
      envelopeVersion === 2 &&
      typeof requestIdValue === 'string' &&
      typeof requestTextValue === 'string';
    const isContextEnvelope =
      parsed.length === 5 &&
      envelopeVersion === 3 &&
      typeof requestIdValue === 'string' &&
      typeof requestTextValue === 'string' &&
      (parsed[3] === null || (Array.isArray(parsed[3]) && parsed[3].length === 3)) &&
      Array.isArray(parsed[4]) &&
      parsed[4].length === 3;
    const isChildResourceEnvelope =
      parsed.length === 6 &&
      envelopeVersion === 4 &&
      typeof requestIdValue === 'string' &&
      typeof requestTextValue === 'string' &&
      (parsed[3] === null || (Array.isArray(parsed[3]) && parsed[3].length === 3)) &&
      (parsed[4] === null || (Array.isArray(parsed[4]) && parsed[4].length === 3)) &&
      Array.isArray(parsed[5]) &&
      parsed[5].length === 4;
    const isTargetedChildResourceEnvelope =
      parsed.length === 6 &&
      envelopeVersion === 5 &&
      typeof requestIdValue === 'string' &&
      typeof requestTextValue === 'string' &&
      (parsed[3] === null || (Array.isArray(parsed[3]) && parsed[3].length === 3)) &&
      (parsed[4] === null || (Array.isArray(parsed[4]) && parsed[4].length === 3)) &&
      Array.isArray(parsed[5]) &&
      parsed[5].length === 5;
    const isSelectionOriginChildResourceEnvelope =
      parsed.length === 6 &&
      envelopeVersion === 6 &&
      typeof requestIdValue === 'string' &&
      typeof requestTextValue === 'string' &&
      (parsed[3] === null || (Array.isArray(parsed[3]) && parsed[3].length === 3)) &&
      (parsed[4] === null || (Array.isArray(parsed[4]) && parsed[4].length === 3)) &&
      Array.isArray(parsed[5]) &&
      parsed[5].length === 6;
    const isGrowthJournalEnvelope =
      parsed.length === 7 &&
      envelopeVersion === 7 &&
      typeof requestIdValue === 'string' &&
      typeof requestTextValue === 'string' &&
      (parsed[3] === null || (Array.isArray(parsed[3]) && parsed[3].length === 3)) &&
      (parsed[4] === null || (Array.isArray(parsed[4]) && parsed[4].length === 3)) &&
      (parsed[5] === null || (Array.isArray(parsed[5]) && parsed[5].length === 6)) &&
      Array.isArray(parsed[6]) &&
      parsed[6].length === 3;
    if (
      !isLegacyEnvelope &&
      !isAsq3Envelope &&
      !isContextEnvelope &&
      !isChildResourceEnvelope &&
      !isTargetedChildResourceEnvelope &&
      !isSelectionOriginChildResourceEnvelope &&
      !isGrowthJournalEnvelope
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const asq3Tuple: readonly unknown[] | null =
      (isContextEnvelope ||
        isChildResourceEnvelope ||
        isTargetedChildResourceEnvelope ||
        isSelectionOriginChildResourceEnvelope ||
        isGrowthJournalEnvelope) &&
      Array.isArray(parsed[3])
        ? parsed[3]
        : null;
    const healthTuple: readonly unknown[] | null =
      (isContextEnvelope ||
        isChildResourceEnvelope ||
        isTargetedChildResourceEnvelope ||
        isSelectionOriginChildResourceEnvelope ||
        isGrowthJournalEnvelope) &&
      Array.isArray(parsed[4])
        ? parsed[4]
        : null;
    const childResourceTuple: readonly unknown[] | null =
      (isChildResourceEnvelope ||
        isTargetedChildResourceEnvelope ||
        isSelectionOriginChildResourceEnvelope ||
        isGrowthJournalEnvelope) &&
      Array.isArray(parsed[5])
        ? parsed[5]
        : null;
    const requestId = validUuid(requestIdValue);
    if (expectedRequestId !== undefined && !constantTimeTextEqual(requestId, expectedRequestId)) {
      throw new LocalPilotTurnPersistenceError();
    }
    return Object.freeze({
      requestId,
      text: validInputText(requestTextValue, LOCAL_PILOT_TURN_CANONICAL_REQUEST_ENVELOPE_MAX_BYTES),
      asq3ReportContext: isAsq3Envelope
        ? validAsq3ReportContext({
            reportId: parsed[3],
            version: parsed[4],
            usedForGeneration: parsed[5],
          })
        : asq3Tuple !== null
          ? validAsq3ReportContext({
              reportId: asq3Tuple[0],
              version: asq3Tuple[1],
              usedForGeneration: asq3Tuple[2],
            })
          : null,
      healthExamContext:
        healthTuple !== null
          ? validHealthExamContext({
              examId: healthTuple[0],
              version: healthTuple[1],
              usedForGeneration: healthTuple[2],
            })
          : null,
      childResourceContext:
        childResourceTuple === null
          ? null
          : childResourceContextFromTuple(
              childResourceTuple,
              isTargetedChildResourceEnvelope ||
                isSelectionOriginChildResourceEnvelope ||
                isGrowthJournalEnvelope,
              isSelectionOriginChildResourceEnvelope || isGrowthJournalEnvelope,
            ),
      growthJournalContext: isGrowthJournalEnvelope
        ? growthJournalContextFromTuple(parsed[6] as readonly unknown[])
        : null,
    });
  } catch (error) {
    if (error instanceof LocalPilotTurnPersistenceError) throw error;
    throw new LocalPilotTurnPersistenceError();
  }
}

function asq3ReportContextTuple(
  context: LocalPilotTurnAsq3ReportContext | null,
): readonly unknown[] | null {
  return context === null ? null : [context.reportId, context.version, context.usedForGeneration];
}

function healthExamContextTuple(
  context: LocalPilotTurnHealthExamContext | null,
): readonly unknown[] | null {
  return context === null ? null : [context.examId, context.version, context.usedForGeneration];
}

function childResourceContextTuple(
  context: LocalPilotTurnChildResourceContext,
): readonly unknown[] {
  return [
    context.intent,
    context.status,
    context.usedForGeneration,
    context.target === null
      ? null
      : [context.target.kind, context.target.resourceId, context.target.version],
    context.sources.map((source) => [
      source.kind,
      source.resourceId,
      source.version,
      source.label,
      source.events.map((event) => [event.eventId, event.version, event.occurredOn]),
    ]),
    context.selectionOrigin ?? null,
  ];
}

function growthJournalContextTuple(
  context: LocalPilotTurnGrowthJournalContext,
): readonly unknown[] {
  return [
    context.status,
    context.usedForGeneration,
    context.sources.map((source) => [
      source.journalId,
      source.version,
      source.observedOn,
      source.interestsCount,
      source.hasRoutineNotes,
    ]),
  ];
}

function growthJournalContextFromTuple(
  tuple: readonly unknown[],
): LocalPilotTurnGrowthJournalContext {
  const sourcesValue = tuple[2];
  if (!Array.isArray(sourcesValue)) throw new LocalPilotTurnPersistenceError();
  try {
    return validGrowthJournalContext({
      status: tuple[0],
      usedForGeneration: tuple[1],
      sources: sourcesValue.map((sourceValue: unknown) => {
        if (!Array.isArray(sourceValue) || sourceValue.length !== 5) {
          throw new LocalPilotTurnValidationError();
        }
        const sourceTuple = sourceValue as readonly unknown[];
        return {
          journalId: sourceTuple[0],
          version: sourceTuple[1],
          observedOn: sourceTuple[2],
          interestsCount: sourceTuple[3],
          hasRoutineNotes: sourceTuple[4],
        };
      }),
    });
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
}

function childResourceContextFromTuple(
  tuple: readonly unknown[],
  hasTarget: boolean,
  hasSelectionOrigin: boolean,
): LocalPilotTurnChildResourceContext {
  const targetTuple = hasTarget ? tuple[3] : null;
  if (targetTuple !== null && (!Array.isArray(targetTuple) || targetTuple.length !== 3)) {
    throw new LocalPilotTurnPersistenceError();
  }
  const targetValues = targetTuple as readonly unknown[] | null;
  const sourceTuples = tuple[hasTarget ? 4 : 3];
  if (!Array.isArray(sourceTuples)) throw new LocalPilotTurnPersistenceError();
  const sourceValues = sourceTuples as readonly unknown[];
  try {
    return validChildResourceContext({
      intent: tuple[0],
      status: tuple[1],
      usedForGeneration: tuple[2],
      target:
        targetValues === null
          ? null
          : {
              kind: targetValues[0],
              resourceId: targetValues[1],
              version: targetValues[2],
            },
      ...(hasSelectionOrigin && tuple[5] !== null ? { selectionOrigin: tuple[5] } : {}),
      sources: sourceValues.map((sourceValue: unknown) => {
        if (!Array.isArray(sourceValue) || sourceValue.length !== 5) {
          throw new LocalPilotTurnValidationError();
        }
        const sourceTuple = sourceValue as readonly unknown[];
        const eventTuples: unknown = sourceTuple[4];
        if (!Array.isArray(eventTuples)) throw new LocalPilotTurnValidationError();
        const eventValues = eventTuples as readonly unknown[];
        return {
          kind: sourceTuple[0],
          resourceId: sourceTuple[1],
          version: sourceTuple[2],
          label: sourceTuple[3],
          events: eventValues.map((eventValue: unknown) => {
            if (!Array.isArray(eventValue) || eventValue.length !== 3) {
              throw new LocalPilotTurnValidationError();
            }
            const eventTuple = eventValue as readonly unknown[];
            return {
              eventId: eventTuple[0],
              version: eventTuple[1],
              occurredOn: eventTuple[2],
            };
          }),
        };
      }),
    });
  } catch {
    throw new LocalPilotTurnPersistenceError();
  }
}

function derivedTurnId(requestId: string, fingerprint: string): string {
  const timestamp = `${requestId.slice(0, 8)}${requestId.slice(9, 13)}`;
  const randomA = fingerprint.slice(0, 3);
  const randomB = fingerprint.slice(3, 19);
  const firstRandomBNibble = Number.parseInt(randomB[0] ?? '', 16);
  if (
    timestamp.length !== 12 ||
    randomA.length !== 3 ||
    randomB.length !== 16 ||
    !Number.isInteger(firstRandomBNibble)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const variant = ((firstRandomBNibble & 0x3) | 0x8).toString(16);
  const remainingRandomB = randomB.slice(1);
  const turnId =
    `${timestamp.slice(0, 8)}-${timestamp.slice(8)}-7${randomA}-` +
    `${variant}${remainingRandomB.slice(0, 3)}-${remainingRandomB.slice(3)}`;
  if (!OPAQUE_ID_PATTERN.test(turnId)) throw new LocalPilotTurnPersistenceError();
  return turnId;
}

function validPaf2Ciphertext(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new LocalPilotTurnPersistenceError();
  const envelope = Buffer.from(value);
  const keyIdLength = envelope[4];
  if (
    envelope.byteLength < PAF2_MINIMUM_BYTES ||
    envelope.byteLength > MAX_CIPHERTEXT_BYTES ||
    !envelope.subarray(0, PAF2_MAGIC.byteLength).equals(PAF2_MAGIC) ||
    keyIdLength === undefined ||
    keyIdLength < 1 ||
    keyIdLength > PAF2_KEY_ID_MAX_BYTES ||
    envelope.byteLength < 4 + 1 + keyIdLength + 12 + 16
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const keyIdBytes = envelope.subarray(5, 5 + keyIdLength);
  const keyId = keyIdBytes.toString('ascii');
  if (
    keyIdBytes.byteLength !== Buffer.byteLength(keyId, 'ascii') ||
    !Buffer.from(keyId, 'ascii').equals(keyIdBytes) ||
    !PAF2_KEY_ID_PATTERN.test(keyId)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return new Uint8Array(envelope);
}

function canonicalTimestamp(value: unknown): string {
  if (!(value instanceof Date)) throw new LocalPilotTurnPersistenceError();
  const parsed = new Date(value.valueOf());
  if (Number.isNaN(parsed.valueOf())) throw new LocalPilotTurnPersistenceError();
  return parsed.toISOString();
}

function validConversationRow(
  candidate: LocalPilotConversationRow | undefined,
  principal: LocalPilotTurnPrincipal,
): ValidLocalPilotConversationRow {
  if (
    candidate === undefined ||
    typeof candidate.id !== 'string' ||
    !OPAQUE_ID_PATTERN.test(candidate.id) ||
    candidate.household_id !== principal.householdId ||
    candidate.member_id !== principal.memberId ||
    candidate.visibility !== 'member_private' ||
    (candidate.provider_id !== 'legacy' && !isConversationProviderId(candidate.provider_id)) ||
    (candidate.provider_configuration_id !== null &&
      (typeof candidate.provider_configuration_id !== 'string' ||
        !CONFIGURATION_UUID_PATTERN.test(candidate.provider_configuration_id))) ||
    typeof candidate.model !== 'string' ||
    Buffer.byteLength(candidate.model, 'utf8') < 1 ||
    Buffer.byteLength(candidate.model, 'utf8') > 255 ||
    containsControlCharacter(candidate.model) ||
    (candidate.provider_id === 'legacy'
      ? candidate.provider_configuration_id !== null || candidate.model !== 'legacy'
      : candidate.provider_configuration_id === null || candidate.model === 'legacy')
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const turnCount = validOptionalCount(candidate.turn_count);
  const lastActivityAt =
    candidate.last_activity_at === undefined || candidate.last_activity_at === null
      ? null
      : canonicalTimestamp(candidate.last_activity_at);
  if (
    candidate.last_reply_source !== undefined &&
    candidate.last_reply_source !== null &&
    !isTurnReplySource(candidate.last_reply_source)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: candidate.id,
    household_id: candidate.household_id,
    member_id: candidate.member_id,
    visibility: 'member_private' as const,
    provider_id: candidate.provider_id,
    provider_configuration_id: candidate.provider_configuration_id,
    model: candidate.model,
    created_at: canonicalTimestamp(candidate.created_at),
    turn_count: turnCount,
    last_activity_at: lastActivityAt,
    last_reply_source: candidate.last_reply_source ?? null,
  });
}

function validOptionalCount(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const parsed =
    typeof value === 'string' && /^(0|[1-9][0-9]*)$/u.test(value) ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isSafeInteger(parsed) || parsed < 0) {
    throw new LocalPilotTurnPersistenceError();
  }
  return parsed;
}

function conversationResult(
  row: ValidLocalPilotConversationRow,
  requireSummary = false,
): LocalPilotConversation {
  if (
    requireSummary &&
    (row.turn_count === null ||
      row.last_activity_at === null ||
      (row.turn_count === 0) !== (row.last_reply_source === null))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    conversationId: row.id,
    householdId: row.household_id,
    memberId: row.member_id,
    visibility: 'member_private' as const,
    providerId: row.provider_id,
    providerConfigurationId: row.provider_configuration_id,
    model: row.model,
    contextEligible: row.provider_id !== 'legacy',
    createdAt: row.created_at,
    turnCount: row.turn_count ?? 0,
    lastActivityAt: row.last_activity_at ?? row.created_at,
    lastReplySource: row.last_reply_source,
  });
}

function validFeedbackRow(
  candidate:
    | Readonly<{
        conversation_id: unknown;
        feedback: unknown;
        feedback_reason: unknown;
        feedback_at: unknown;
      }>
    | undefined,
  conversationId: string,
): Readonly<{
  feedback: LocalPilotTurnFeedback | null;
  feedback_reason: LocalPilotTurnFeedbackReason | null;
  feedback_at: string | null;
}> {
  if (
    candidate === undefined ||
    candidate.conversation_id !== conversationId ||
    (candidate.feedback !== null && !isTurnFeedback(candidate.feedback)) ||
    (candidate.feedback_reason !== null && !isTurnFeedbackReason(candidate.feedback_reason))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const feedbackAt =
    candidate.feedback_at === null ? null : canonicalTimestamp(candidate.feedback_at);
  if (!validFeedbackTuple(candidate.feedback, candidate.feedback_reason, feedbackAt)) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    feedback: candidate.feedback,
    feedback_reason: candidate.feedback_reason,
    feedback_at: feedbackAt,
  });
}

function turnResult(
  row: ValidLocalPilotTurnRow,
  revealed: Readonly<{
    requestId: string;
    request: string;
    reply: string;
    asq3ReportContext: LocalPilotTurnAsq3ReportContext | null;
    healthExamContext: LocalPilotTurnHealthExamContext | null;
    childResourceContext: LocalPilotTurnChildResourceContext | null;
    growthJournalContext: LocalPilotTurnGrowthJournalContext | null;
  }>,
): LocalPilotTurn {
  if (
    row.provider_metadata !== null &&
    !constantTimeTextEqual(row.provider_metadata.correlationId, revealed.requestId)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    turnId: row.id,
    requestId: revealed.requestId,
    householdId: row.household_id,
    memberId: row.member_id,
    visibility: 'member_private' as const,
    conversationId: row.conversation_id,
    request: revealed.request,
    reply: revealed.reply,
    replySource: row.reply_source,
    ...(row.provider_metadata === null ? {} : { providerMetadata: row.provider_metadata }),
    ...(row.provider_failure_code === null
      ? {}
      : { providerFailureCode: row.provider_failure_code }),
    childProfileVersionUsed: row.child_profile_version_used,
    asq3ReportContext: revealed.asq3ReportContext,
    healthExamContext: revealed.healthExamContext,
    childResourceContext: revealed.childResourceContext,
    growthJournalContext: revealed.growthJournalContext,
    feedback: row.feedback,
    feedbackReason: row.feedback_reason,
    feedbackAt: row.feedback_at,
    createdAt: row.created_at,
  });
}

function storedResult(
  input: NormalizedStoreResolvedInput,
  row: ValidLocalPilotTurnRow,
  replayed: boolean,
): StoredLocalPilotTurn {
  return Object.freeze({
    ...turnResult(row, {
      requestId: input.requestId,
      request: input.request,
      reply: input.reply,
      asq3ReportContext: input.asq3ReportContext,
      healthExamContext: input.healthExamContext,
      childResourceContext: input.childResourceContext,
      growthJournalContext: input.growthJournalContext,
    }),
    replayed,
  });
}

function sameStoredConversation(row: ValidLocalPilotTurnRow, conversationId: string): boolean {
  return constantTimeTextEqual(row.conversation_id, conversationId);
}

function sameAsq3ReportContext(
  left: LocalPilotTurnAsq3ReportContext | null,
  right: LocalPilotTurnAsq3ReportContext | null,
): boolean {
  if (left === null || right === null) return left === right;
  return (
    constantTimeTextEqual(left.reportId, right.reportId) &&
    left.version === right.version &&
    left.usedForGeneration === right.usedForGeneration
  );
}

function sameHealthExamContext(
  left: LocalPilotTurnHealthExamContext | null,
  right: LocalPilotTurnHealthExamContext | null,
): boolean {
  if (left === null || right === null) return left === right;
  return (
    constantTimeTextEqual(left.examId, right.examId) &&
    left.version === right.version &&
    left.usedForGeneration === right.usedForGeneration
  );
}

function sameChildResourceContext(
  left: LocalPilotTurnChildResourceContext | null,
  right: LocalPilotTurnChildResourceContext | null,
): boolean {
  if (left === null || right === null) return left === right;
  return constantTimeTextEqual(JSON.stringify(left), JSON.stringify(right));
}

function sameGrowthJournalContext(
  left: LocalPilotTurnGrowthJournalContext | null,
  right: LocalPilotTurnGrowthJournalContext | null,
): boolean {
  if (left === null || right === null) return left === right;
  return constantTimeTextEqual(JSON.stringify(left), JSON.stringify(right));
}

function constantTimeTextEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  try {
    return constantTimeBytesEqual(leftBytes, rightBytes);
  } finally {
    leftBytes.fill(0);
    rightBytes.fill(0);
  }
}

function containsControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit <= 0x1f || codeUnit === 0x7f) return true;
  }
  return false;
}

function constantTimeBytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  const maximum = Math.max(left.byteLength, right.byteLength, 1);
  const paddedLeft = Buffer.alloc(maximum);
  const paddedRight = Buffer.alloc(maximum);
  try {
    paddedLeft.set(left);
    paddedRight.set(right);
    return timingSafeEqual(paddedLeft, paddedRight) && left.byteLength === right.byteLength;
  } finally {
    paddedLeft.fill(0);
    paddedRight.fill(0);
  }
}
