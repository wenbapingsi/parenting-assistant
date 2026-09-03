import { createHash, randomBytes } from 'node:crypto';

import { OpaqueIdSchema } from '@parenting-assistant/contracts';

import {
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import type { HouseholdTransactionPort, Queryable } from './index.js';
import { OUTBOUND_CONTENT_FINGERPRINT_PURPOSE } from './outbound-delivery.js';
import { OutboxEventLoader, OutboxRepository, type ConsumableOutboxEvent } from './outbox.js';
import { requireHouseholdScope } from './scope.js';

export const GENERATION_QUEUE = 'generation' as const;
export const GENERATION_REQUESTED_EVENT = 'agent.generation.requested.v1' as const;
export const GENERATION_CONSUMER = 'agent.generator.v1' as const;
export const GENERATION_AGGREGATE_TYPE = 'generation_run' as const;
export const GENERATION_REQUEST_PROTECTION_PURPOSE = 'generation-request:v1' as const;
export const GENERATION_RESPONSE_PROTECTION_PURPOSE = 'generation-response:v1' as const;
export const GENERATION_BUSINESS_FINGERPRINT_PURPOSE = 'generation-business-key:v1' as const;
export const GENERATION_REQUEST_FINGERPRINT_PURPOSE = 'generation-request-content:v1' as const;

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SAFE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u;
const SAFE_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;
const SAFE_REGION_PATTERN = /^[a-z0-9][a-z0-9._-]*$/u;
const WORKER_PATTERN = /^[a-z][a-z0-9_.:-]{0,127}$/u;
const PURPOSE_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/u;
const PROVIDER_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u;
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/u;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/u;
const CURRENCY_PATTERN = /^[A-Z]{3}$/u;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_CIPHERTEXT_BYTES = MAX_BODY_BYTES + 64;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_LEASE_MS = 60_000;
const MAX_LEASE_MS = 15 * 60_000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60_000;
const MAX_UUID_V7_TIMESTAMP = 0xffffffffffff;

export type GenerationRunStatus =
  | 'queued'
  | 'calling'
  | 'retry_wait'
  | 'succeeded'
  | 'fallback_completed'
  | 'failed_permanent'
  | 'call_uncertain'
  | 'cancelled';

export type GenerationTerminalStatus = Extract<
  GenerationRunStatus,
  'succeeded' | 'fallback_completed' | 'failed_permanent' | 'call_uncertain' | 'cancelled'
>;

export type GenerationProviderName = 'mock' | 'openai-responses' | 'minimax' | 'glm';
export type GenerationRetentionMode =
  'zero_data_retention' | 'contractual_no_training' | 'provider_default';

export interface PrepareGenerationRunInput {
  readonly householdId: string;
  readonly inboundEventId: string;
  readonly request: string;
  readonly purpose: string;
  readonly maxAttempts?: number;
}

export interface PreparedGenerationRun {
  readonly deduplicated: boolean;
  readonly householdId: string;
  readonly runId: string;
  readonly requestedOutboxEventId: string;
  readonly status: GenerationRunStatus;
}

export interface GenerationProviderSelection {
  readonly provider: GenerationProviderName;
  readonly model: string;
  readonly modelVersion: string;
  readonly region: string;
  readonly retentionMode: GenerationRetentionMode;
}

export interface ClaimGenerationRunInput {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly workerId: string;
  readonly provider: GenerationProviderSelection;
  readonly leaseMs?: number;
}

export interface GenerationRunFence {
  readonly householdId: string;
  readonly runId: string;
  readonly outboxEventId: string;
  readonly attemptId: string;
  readonly attemptNumber: number;
  readonly rowVersion: number;
  readonly leaseOwner: string;
  readonly leaseToken: string;
}

export interface GenerationMinimalRequest {
  readonly text: string;
  readonly purpose: string;
  readonly inboundEventId: string;
  readonly sourceMessageId: string;
  readonly conversationId: string;
  readonly memberId: string;
  readonly bindingId: string;
  readonly membershipVersion: number;
  readonly bindingVersion: number;
  readonly channel: string;
}

export interface GenerationCallLease extends GenerationRunFence {
  readonly request: GenerationMinimalRequest;
  readonly provider: GenerationProviderSelection;
  readonly maxAttempts: number;
  readonly leasedUntil: string;
}

export type ClaimGenerationRunResult =
  | Readonly<{ kind: 'claimed'; lease: GenerationCallLease }>
  | Readonly<{
      kind: 'terminal';
      householdId: string;
      runId: string;
      outboxEventId: string;
      inboundEventId: string;
      rowVersion: number;
      status: GenerationTerminalStatus;
    }>;

export interface GenerationProviderResultMetrics {
  readonly providerRequestId?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedInputTokens?: number;
  readonly latencyMs?: number;
  readonly estimatedCostMicrounits?: number;
  readonly costCurrency?: string;
}

export type GenerationFallbackReasonCode =
  'GENERATION_OUTPUT_INVALID' | 'GENERATION_PROVIDER_REJECTED' | 'GENERATION_SAFETY_REJECTED';

export type GenerationRetryableFailureCode =
  | 'GENERATION_PROVIDER_RATE_LIMITED'
  | 'GENERATION_PROVIDER_TIMEOUT'
  | 'GENERATION_PROVIDER_UNAVAILABLE'
  | 'GENERATION_WORKER_ABORTED';

export type GenerationCallUncertainCode = 'GENERATION_CALL_OUTCOME_UNKNOWN';

type GeneratedCompletion = Readonly<{ completionKind?: 'generated' }>;
type FallbackCompletion = Readonly<{
  completionKind: 'fallback';
  fallbackReasonCode: GenerationFallbackReasonCode;
}>;

export type FinalizeGenerationSucceededInput = Readonly<{
  fence: GenerationRunFence;
  response: string;
  responseOutboundMessageId: string;
  metrics: GenerationProviderResultMetrics;
}> &
  (GeneratedCompletion | FallbackCompletion);

export interface RecordGenerationRetryableFailureInput {
  readonly fence: GenerationRunFence;
  readonly errorCode: GenerationRetryableFailureCode;
  readonly retryAfterMs: number;
  readonly metrics: GenerationProviderResultMetrics;
}

export interface RecordGenerationCallUncertainInput {
  readonly fence: GenerationRunFence;
  readonly errorCode: GenerationCallUncertainCode;
  readonly fallbackResponse: string;
  readonly responseOutboundMessageId: string;
  readonly metrics: GenerationProviderResultMetrics;
}

export interface AttachTerminalGenerationFallbackInput {
  readonly householdId: string;
  readonly runId: string;
  readonly outboxEventId: string;
  readonly inboundEventId: string;
  readonly expectedStatus: 'failed_permanent' | 'call_uncertain';
  readonly fallbackResponse: string;
  readonly responseOutboundMessageId: string;
}

export interface GenerationRunRecordResult {
  readonly runId: string;
  readonly status: GenerationRunStatus;
  readonly attemptNumber: number;
  readonly rowVersion: number;
}

export interface RecoverExpiredGenerationCallsResult {
  readonly callUncertain: number;
}

export interface PgGenerationRunRepositoryOptions {
  readonly transactionPort: HouseholdTransactionPort;
  readonly fieldProtector?: FieldProtector;
  readonly idGenerator?: (now: Date) => string;
}

export class GenerationRunValidationError extends Error {
  readonly code = 'GENERATION_RUN_VALIDATION_FAILED';

  constructor(message = 'Generation run input is invalid') {
    super(message);
    this.name = 'GenerationRunValidationError';
  }
}

export class GenerationRunPersistenceError extends Error {
  readonly code = 'GENERATION_RUN_PERSISTENCE_FAILED';

  constructor(message = 'Generation run state could not be persisted') {
    super(message);
    this.name = 'GenerationRunPersistenceError';
  }
}

export class GenerationRunIdempotencyConflictError extends Error {
  readonly code = 'GENERATION_RUN_IDEMPOTENCY_CONFLICT';

  constructor() {
    super('The generation business key already represents different protected input');
    this.name = 'GenerationRunIdempotencyConflictError';
  }
}

export class GenerationRunLeaseConflictError extends Error {
  readonly code = 'GENERATION_RUN_LEASE_CONFLICT';

  constructor() {
    super('The generation call lease is unavailable or no longer authoritative');
    this.name = 'GenerationRunLeaseConflictError';
  }
}

type DateColumn = Date | string;

interface InboundAuthorityEventRow {
  readonly id: string;
  readonly household_id: string;
  readonly message_id: string | null;
  readonly channel: string;
  readonly adapter_id: string;
  readonly adapter_version: string;
  readonly processing_status: 'accepted' | 'processing' | 'completed' | 'failed';
}

interface InboundAuthorityMessageRow {
  readonly id: string;
  readonly household_id: string;
  readonly conversation_id: string;
  readonly member_id: string;
  readonly channel_identity_id: string | null;
  readonly direction: string;
  readonly kind: string;
  readonly visibility: 'household_shared' | 'member_private';
}

interface GenerationMembershipRow {
  readonly status: 'pending' | 'active' | 'revoked';
  readonly version: number;
  readonly household_status: 'active' | 'deleting' | 'deleted';
}

interface GenerationBindingRow {
  readonly status: 'active' | 'revoked';
  readonly version: number;
  readonly channel: string;
}

interface InboundAuthority {
  readonly event: InboundAuthorityEventRow;
  readonly message: InboundAuthorityMessageRow;
  readonly membership: GenerationMembershipRow;
  readonly binding: GenerationBindingRow;
}

interface ExistingGenerationRow {
  readonly id: string;
  readonly household_id: string;
  readonly source_inbound_event_id: string;
  readonly source_message_id: string;
  readonly conversation_id: string;
  readonly member_id: string;
  readonly binding_id: string;
  readonly requested_outbox_event_id: string;
  readonly membership_version: number;
  readonly binding_version: number;
  readonly purpose: string;
  readonly business_fingerprint: string;
  readonly request_fingerprint: string;
  readonly status: GenerationRunStatus;
  readonly max_attempts: number;
  readonly response_outbound_message_id: string | null;
}

interface LockedGenerationRow extends ExistingGenerationRow {
  readonly channel: string;
  readonly adapter_id: string;
  readonly adapter_version: string;
  readonly request_ciphertext: Uint8Array;
  readonly attempt_count: number;
  readonly version: number;
  readonly is_ready: boolean;
  readonly lease_owner: string | null;
  readonly lease_token: string | null;
  readonly lease_expires_at: DateColumn | null;
  readonly lease_expired: boolean | null;
}

interface ClaimedGenerationRow {
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly version: number;
  readonly lease_owner: string;
  readonly lease_token: string;
  readonly lease_expires_at: DateColumn;
}

interface AttemptStartedRow {
  readonly id: string;
  readonly started_at: DateColumn;
}

interface FencedGenerationRow extends LockedGenerationRow {
  readonly lease_valid: boolean;
}

interface FencedAttemptRow {
  readonly id: string;
  readonly attempt_number: number;
  readonly status: 'calling';
}

interface ResponseOutboundRow {
  readonly id: string;
  readonly source_inbound_event_id: string;
  readonly source_inbound_message_id: string;
  readonly member_id: string;
  readonly binding_id: string;
  readonly channel: string;
  readonly adapter_id: string;
  readonly adapter_version: string;
  readonly content_fingerprint: string;
  readonly status: string;
}

interface UpdatedRunRow {
  readonly status: GenerationRunStatus;
  readonly attempt_count: number;
  readonly version: number;
}

interface RecoveryCountRow {
  readonly recovered_count: string | number;
}

const TERMINAL_STATUSES: ReadonlySet<GenerationTerminalStatus> = new Set([
  'succeeded',
  'fallback_completed',
  'failed_permanent',
  'call_uncertain',
  'cancelled',
]);
const PROVIDERS: ReadonlySet<GenerationProviderName> = new Set([
  'mock',
  'openai-responses',
  'minimax',
  'glm',
]);
const RETENTION_MODES: ReadonlySet<GenerationRetentionMode> = new Set([
  'zero_data_retention',
  'contractual_no_training',
  'provider_default',
]);
const RETRYABLE_FAILURE_CODES: ReadonlySet<GenerationRetryableFailureCode> = new Set([
  'GENERATION_PROVIDER_RATE_LIMITED',
  'GENERATION_PROVIDER_TIMEOUT',
  'GENERATION_PROVIDER_UNAVAILABLE',
  'GENERATION_WORKER_ABORTED',
]);
const FALLBACK_REASON_CODES: ReadonlySet<GenerationFallbackReasonCode> = new Set([
  'GENERATION_OUTPUT_INVALID',
  'GENERATION_PROVIDER_REJECTED',
  'GENERATION_SAFETY_REJECTED',
]);

/**
 * Durable generation state boundary.
 *
 * The external provider call must occur after `claimForCall` commits and before
 * a fenced finalizer begins.  No method in this repository invokes a provider.
 */
export class PgGenerationRunRepository {
  readonly #transactions: HouseholdTransactionPort;
  readonly #protector: FieldProtector;
  readonly #idGenerator: (now: Date) => string;

  constructor(options: PgGenerationRunRepositoryOptions) {
    if (options.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = options.transactionPort;
    this.#protector = options.fieldProtector;
    this.#idGenerator = options.idGenerator ?? createUuidV7;
  }

  async prepareRun(
    input: PrepareGenerationRunInput,
    signal?: AbortSignal,
  ): Promise<PreparedGenerationRun> {
    const normalized = normalizePrepareInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.householdId,
      (transaction) => this.prepareRunInTransaction(transaction, normalized),
      signal === undefined ? {} : { signal },
    );
  }

  async prepareRunInTransaction(
    transaction: Queryable,
    input: PrepareGenerationRunInput,
  ): Promise<PreparedGenerationRun> {
    const normalized = normalizePrepareInput(input);
    const businessFingerprint = validFingerprint(
      await this.#protector.keyedFingerprint(
        JSON.stringify([normalized.householdId, normalized.inboundEventId, normalized.purpose]),
        GENERATION_BUSINESS_FINGERPRINT_PURPOSE,
      ),
    );
    const requestFingerprint = validFingerprint(
      await this.#protector.keyedFingerprint(
        JSON.stringify(['text', normalized.request]),
        GENERATION_REQUEST_FINGERPRINT_PURPOSE,
      ),
    );

    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `generation:${normalized.householdId}:${businessFingerprint}`,
    ]);
    const existing = await findExistingRunLocator(
      transaction,
      normalized.householdId,
      businessFingerprint,
    );
    if (existing !== undefined) {
      // The unlocked lookup is only a locator. Establish the same row-lock
      // order as claim/finalization before trusting any generation coordinate.
      const requested = await lockAnyGenerationEvent(
        transaction,
        existing.household_id,
        existing.requested_outbox_event_id,
      );
      const locked = await lockRunForEvent(transaction, requested);
      const membership = await lockGenerationMembership(transaction, locked);
      const binding = await lockGenerationBinding(transaction, locked);
      assertSamePreparedRun(
        locked,
        normalized,
        businessFingerprint,
        requestFingerprint,
        membership,
        binding,
      );
      return mapPreparedRun(locked, true);
    }

    // A first creation has no run/outbox row to lock. The advisory business
    // lock serializes same-event/same-purpose creation before source authority
    // is locked in its established event -> message -> membership -> binding order.
    const authority = await lockInboundAuthority(transaction, normalized);

    const generatedAt = validClock(new Date());
    const runId = this.#nextId(generatedAt);
    const requestedOutboxEventId = this.#nextId(generatedAt);
    if (runId === requestedOutboxEventId) throw new GenerationRunPersistenceError();
    const requestCiphertext = await this.#protector.protectString(
      normalized.request,
      requestContext(runId, authority),
    );
    validCiphertext(requestCiphertext);

    const outbox = await new OutboxRepository(transaction).enqueue({
      id: requestedOutboxEventId,
      householdId: normalized.householdId,
      queueName: GENERATION_QUEUE,
      eventName: GENERATION_REQUESTED_EVENT,
      aggregateType: GENERATION_AGGREGATE_TYPE,
      aggregateId: runId,
      idempotencyKey: `generation:${authority.event.id}:${normalized.purpose}`,
      payload: Object.freeze({ generationRunId: runId }),
    });
    if (outbox.deduplicated || outbox.event.id !== requestedOutboxEventId) {
      throw new GenerationRunPersistenceError('Generation outbox insertion was not unique');
    }

    const inserted = await transaction.query<ExistingGenerationRow>(
      `INSERT INTO generation_runs
         (id, household_id, source_inbound_event_id, source_message_id,
          conversation_id, member_id, binding_id, requested_outbox_event_id,
          channel, adapter_id, adapter_version, membership_version, binding_version,
          purpose, business_fingerprint, request_fingerprint, request_ciphertext,
          max_attempts)
       VALUES
         ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
          $14, $15, $16, $17, $18)
       RETURNING id, household_id, source_inbound_event_id, source_message_id,
                 conversation_id, member_id, binding_id, requested_outbox_event_id,
                 membership_version, binding_version, purpose, business_fingerprint,
                 request_fingerprint, status, max_attempts, response_outbound_message_id`,
      [
        runId,
        normalized.householdId,
        authority.event.id,
        authority.message.id,
        authority.message.conversation_id,
        authority.message.member_id,
        authority.message.channel_identity_id,
        requestedOutboxEventId,
        authority.event.channel,
        authority.event.adapter_id,
        authority.event.adapter_version,
        authority.membership.version,
        authority.binding.version,
        normalized.purpose,
        businessFingerprint,
        requestFingerprint,
        Buffer.from(requestCiphertext),
        normalized.maxAttempts,
      ],
    );
    const row = inserted.rows[0];
    if (inserted.rowCount !== 1 || row === undefined) throw new GenerationRunPersistenceError();

    const source = await transaction.query(
      `INSERT INTO generation_run_sources
         (household_id, generation_run_id, source_message_id, source_ordinal,
          source_role, observed_visibility)
       VALUES ($1, $2, $3, 0, 'current_request', $4)`,
      [normalized.householdId, runId, authority.message.id, authority.message.visibility],
    );
    if (source.rowCount !== 1) throw new GenerationRunPersistenceError();
    return mapPreparedRun(row, false);
  }

  async claimForCall(
    input: ClaimGenerationRunInput,
    signal?: AbortSignal,
  ): Promise<ClaimGenerationRunResult> {
    const normalized = normalizeClaimInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.householdId,
      async (transaction) => {
        // Lock order is contractual: outbox -> generation run -> membership -> binding.
        const event = await loadExactGenerationEvent(
          transaction,
          normalized.householdId,
          normalized.outboxEventId,
        );
        const run = await lockRunForEvent(transaction, event);
        const consumed = await hasGenerationReceipt(transaction, event);
        const terminal = terminalResult(run, event.id);
        if (terminal !== undefined) {
          if (
            (run.status === 'succeeded' || run.status === 'fallback_completed') &&
            (!consumed || run.response_outbound_message_id === null)
          ) {
            throw new GenerationRunPersistenceError(
              'Completed generation run has no atomic consumer receipt',
            );
          }
          if (
            (run.status === 'failed_permanent' || run.status === 'call_uncertain') &&
            consumed !== (run.response_outbound_message_id !== null)
          ) {
            throw new GenerationRunPersistenceError(
              'Terminal generation fallback and consumer receipt are not atomic',
            );
          }
          return terminal;
        }
        if (consumed) {
          throw new GenerationRunPersistenceError('Consumed generation event is not terminal');
        }
        if (run.status === 'calling') {
          if (run.lease_expired !== true) throw new GenerationRunLeaseConflictError();
          const recovered = await recoverLockedExpiredCall(transaction, run, event.id);
          return Object.freeze({
            kind: 'terminal' as const,
            householdId: run.household_id,
            runId: run.id,
            outboxEventId: event.id,
            inboundEventId: run.source_inbound_event_id,
            rowVersion: recovered.version,
            status: recovered.status as 'call_uncertain',
          });
        }
        if ((run.status !== 'queued' && run.status !== 'retry_wait') || run.is_ready !== true) {
          throw new GenerationRunLeaseConflictError();
        }

        const membership = await lockGenerationMembership(transaction, run);
        const binding = await lockGenerationBinding(transaction, run);
        if (!generationAuthorityIsCurrent(run, membership, binding)) {
          const cancelled = await cancelUnauthorizedRun(transaction, run);
          return Object.freeze({
            kind: 'terminal' as const,
            householdId: run.household_id,
            runId: run.id,
            outboxEventId: event.id,
            inboundEventId: run.source_inbound_event_id,
            rowVersion: cancelled.version,
            status: cancelled.status as 'cancelled',
          });
        }

        const leaseToken = randomBytes(32).toString('hex');
        const attemptId = this.#nextId(validClock(new Date()));
        const claimed = await transaction.query<ClaimedGenerationRow>(
          `UPDATE generation_runs
           SET status = 'calling',
               attempt_count = attempt_count + 1,
               version = version + 1,
               lease_owner = $4,
               lease_token = $5,
               lease_expires_at = clock_timestamp()
                 + ($6::integer * interval '1 millisecond'),
               last_error_code = NULL,
               updated_at = clock_timestamp()
           WHERE household_id = $1
             AND id = $2
             AND requested_outbox_event_id = $3
             AND version = $7
             AND status IN ('queued', 'retry_wait')
             AND available_at <= clock_timestamp()
             AND attempt_count < max_attempts
           RETURNING attempt_count, max_attempts, version, lease_owner,
                     lease_token, lease_expires_at`,
          [
            run.household_id,
            run.id,
            event.id,
            normalized.workerId,
            leaseToken,
            normalized.leaseMs,
            run.version,
          ],
        );
        const claimedRow = claimed.rows[0];
        if (claimed.rowCount !== 1 || claimedRow === undefined) {
          throw new GenerationRunLeaseConflictError();
        }

        const attempt = await transaction.query<AttemptStartedRow>(
          `INSERT INTO generation_attempts
             (id, household_id, generation_run_id, attempt_number, status,
              provider_name, model_name, model_version, provider_region, retention_mode)
           VALUES ($1, $2, $3, $4, 'calling', $5, $6, $7, $8, $9)
           RETURNING id, started_at`,
          [
            attemptId,
            run.household_id,
            run.id,
            claimedRow.attempt_count,
            normalized.provider.provider,
            normalized.provider.model,
            normalized.provider.modelVersion,
            normalized.provider.region,
            normalized.provider.retentionMode,
          ],
        );
        if (attempt.rowCount !== 1 || attempt.rows[0]?.id !== attemptId) {
          throw new GenerationRunPersistenceError();
        }
        const requestText = await this.#protector.revealString(
          validCiphertext(run.request_ciphertext),
          requestContextFromRun(run),
        );
        validBody(requestText, 'request');
        return Object.freeze({
          kind: 'claimed' as const,
          lease: Object.freeze({
            householdId: run.household_id,
            runId: run.id,
            outboxEventId: event.id,
            attemptId,
            attemptNumber: claimedRow.attempt_count,
            rowVersion: claimedRow.version,
            leaseOwner: claimedRow.lease_owner,
            leaseToken: claimedRow.lease_token,
            request: Object.freeze({
              text: requestText,
              purpose: run.purpose,
              inboundEventId: run.source_inbound_event_id,
              sourceMessageId: run.source_message_id,
              conversationId: run.conversation_id,
              memberId: run.member_id,
              bindingId: run.binding_id,
              membershipVersion: run.membership_version,
              bindingVersion: run.binding_version,
              channel: run.channel,
            }),
            provider: normalized.provider,
            maxAttempts: claimedRow.max_attempts,
            leasedUntil: toIsoString(claimedRow.lease_expires_at),
          }),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async finalizeSucceededInTransaction(
    transaction: Queryable,
    input: FinalizeGenerationSucceededInput,
  ): Promise<GenerationRunRecordResult> {
    const normalized = normalizeSuccessInput(input);
    const locked = await lockFencedCall(transaction, normalized.fence);
    await assertGenerationReceipt(transaction, locked.event, true);
    await lockVerifiedResponseOutbound(
      transaction,
      locked.run,
      normalized.responseOutboundMessageId,
      await this.#outboundContentFingerprint(normalized.response),
    );
    const responseCiphertext = await this.#protector.protectString(
      normalized.response,
      responseContextFromRun(locked.run),
    );
    validCiphertext(responseCiphertext);
    const fallback = normalized.completionKind === 'fallback';
    await finishAttempt(
      transaction,
      locked.attempt,
      fallback ? 'permanent_failure' : 'succeeded',
      fallback ? normalized.fallbackReasonCode : undefined,
      normalized.metrics,
    );
    const status = fallback ? 'fallback_completed' : 'succeeded';
    return updateFencedRun(transaction, locked.run, normalized.fence, {
      status,
      responseCiphertext,
      responseOutboundMessageId: normalized.responseOutboundMessageId,
      ...(fallback ? { errorCode: normalized.fallbackReasonCode } : {}),
    });
  }

  async recordRetryableFailure(
    input: RecordGenerationRetryableFailureInput,
    signal?: AbortSignal,
  ): Promise<GenerationRunRecordResult> {
    const normalized = normalizeRetryableFailureInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.fence.householdId,
      (transaction) => this.recordRetryableFailureInTransaction(transaction, input),
      signal === undefined ? {} : { signal },
    );
  }

  async recordRetryableFailureInTransaction(
    transaction: Queryable,
    input: RecordGenerationRetryableFailureInput,
  ): Promise<GenerationRunRecordResult> {
    const normalized = normalizeRetryableFailureInput(input);
    const locked = await lockFencedCall(transaction, normalized.fence);
    await assertGenerationReceipt(transaction, locked.event, false);
    await finishAttempt(
      transaction,
      locked.attempt,
      'retryable_failure',
      normalized.errorCode,
      normalized.metrics,
    );
    const exhausted = locked.run.attempt_count >= locked.run.max_attempts;
    return updateFencedRun(transaction, locked.run, normalized.fence, {
      status: exhausted ? 'failed_permanent' : 'retry_wait',
      errorCode: exhausted ? 'GENERATION_ATTEMPT_EXHAUSTED' : normalized.errorCode,
      ...(exhausted ? {} : { retryAfterMs: normalized.retryAfterMs }),
    });
  }

  async recordCallUncertainInTransaction(
    transaction: Queryable,
    input: RecordGenerationCallUncertainInput,
  ): Promise<GenerationRunRecordResult> {
    const normalized = normalizeCallUncertainInput(input);
    const locked = await lockFencedCall(transaction, normalized.fence);
    await assertGenerationReceipt(transaction, locked.event, true);
    await lockVerifiedResponseOutbound(
      transaction,
      locked.run,
      normalized.responseOutboundMessageId,
      await this.#outboundContentFingerprint(normalized.fallbackResponse),
    );
    await finishAttempt(
      transaction,
      locked.attempt,
      'call_uncertain',
      normalized.errorCode,
      normalized.metrics,
    );
    return updateFencedRun(transaction, locked.run, normalized.fence, {
      status: 'call_uncertain',
      errorCode: normalized.errorCode,
      responseOutboundMessageId: normalized.responseOutboundMessageId,
    });
  }

  async attachTerminalFallbackInTransaction(
    transaction: Queryable,
    input: AttachTerminalGenerationFallbackInput,
  ): Promise<GenerationRunRecordResult> {
    const normalized = normalizeAttachTerminalFallbackInput(input);
    const event = await loadExactGenerationEvent(
      transaction,
      normalized.householdId,
      normalized.outboxEventId,
    );
    if (event.aggregateId !== normalized.runId) throw new GenerationRunLeaseConflictError();
    const run = await lockRunForEvent(transaction, event);
    if (
      run.source_inbound_event_id !== normalized.inboundEventId ||
      run.status !== normalized.expectedStatus ||
      run.response_outbound_message_id !== null
    ) {
      throw new GenerationRunLeaseConflictError();
    }
    await assertGenerationReceipt(transaction, event, true);
    const membership = await lockGenerationMembership(transaction, run);
    const binding = await lockGenerationBinding(transaction, run);
    if (!generationAuthorityIsCurrent(run, membership, binding)) {
      throw new GenerationRunLeaseConflictError();
    }
    await lockVerifiedResponseOutbound(
      transaction,
      run,
      normalized.responseOutboundMessageId,
      await this.#outboundContentFingerprint(normalized.fallbackResponse),
    );
    const updated = await transaction.query<UpdatedRunRow>(
      `UPDATE generation_runs
       SET response_outbound_message_id = $5,
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE household_id = $1
         AND id = $2
         AND requested_outbox_event_id = $3
         AND version = $4
         AND status = $6
         AND response_outbound_message_id IS NULL
       RETURNING status, attempt_count, version`,
      [
        run.household_id,
        run.id,
        event.id,
        run.version,
        normalized.responseOutboundMessageId,
        normalized.expectedStatus,
      ],
    );
    const row = updated.rows[0];
    if (updated.rowCount !== 1 || row === undefined) throw new GenerationRunLeaseConflictError();
    return Object.freeze({
      runId: run.id,
      status: row.status,
      attemptNumber: row.attempt_count,
      rowVersion: row.version,
    });
  }

  async recoverExpiredCalling(
    householdId: string,
    limit = 100,
    signal?: AbortSignal,
  ): Promise<RecoverExpiredGenerationCallsResult> {
    const scope = validUuid(requireHouseholdScope(householdId), 'householdId');
    const normalizedLimit = boundedInteger(limit, 1, 500, 'limit');
    return this.#transactions.withHouseholdTransaction(
      scope,
      async (transaction) => {
        const recovered = await transaction.query<RecoveryCountRow>(
          `WITH candidates AS MATERIALIZED (
             SELECT run.id, run.attempt_count
             FROM generation_runs AS run
             WHERE run.household_id = $1
               AND run.status = 'calling'
               AND run.lease_expires_at <= clock_timestamp()
             ORDER BY run.lease_expires_at, run.id
             FOR UPDATE OF run SKIP LOCKED
             LIMIT $2
           ), finished_attempts AS (
             UPDATE generation_attempts AS attempt
             SET status = 'call_uncertain',
                 error_code = 'GENERATION_CALL_OUTCOME_UNKNOWN',
                 finished_at = clock_timestamp()
             FROM candidates
             WHERE attempt.household_id = $1
               AND attempt.generation_run_id = candidates.id
               AND attempt.attempt_number = candidates.attempt_count
               AND attempt.status = 'calling'
             RETURNING attempt.generation_run_id
           ), recovered AS (
             UPDATE generation_runs AS run
             SET status = 'call_uncertain',
                 version = run.version + 1,
                 lease_owner = NULL,
                 lease_token = NULL,
                 lease_expires_at = NULL,
                 last_error_code = 'GENERATION_CALL_OUTCOME_UNKNOWN',
                 updated_at = clock_timestamp(),
                 completed_at = clock_timestamp()
             FROM candidates
             WHERE run.household_id = $1
               AND run.id = candidates.id
               AND EXISTS (
                 SELECT 1 FROM finished_attempts
                 WHERE finished_attempts.generation_run_id = run.id
               )
             RETURNING run.id
           )
           SELECT count(*)::text AS recovered_count FROM recovered`,
          [scope, normalizedLimit],
        );
        const count = databaseCount(recovered.rows[0]?.recovered_count);
        return Object.freeze({ callUncertain: count });
      },
      signal === undefined ? {} : { signal },
    );
  }

  #nextId(now: Date): string {
    return validUuid(this.#idGenerator(new Date(now)), 'generated id');
  }

  async #outboundContentFingerprint(body: string): Promise<string> {
    return validFingerprint(
      await this.#protector.keyedFingerprint(
        JSON.stringify(['text', body]),
        OUTBOUND_CONTENT_FINGERPRINT_PURPOSE,
      ),
    );
  }
}

async function lockInboundAuthority(
  transaction: Queryable,
  input: Readonly<{ householdId: string; inboundEventId: string }>,
): Promise<InboundAuthority> {
  const eventResult = await transaction.query<InboundAuthorityEventRow>(
    `SELECT id, household_id, message_id, channel, adapter_id, adapter_version,
            processing_status
     FROM inbound_events
     WHERE household_id = $1 AND id = $2
     FOR UPDATE`,
    [input.householdId, input.inboundEventId],
  );
  const event = eventResult.rows[0];
  if (
    event === undefined ||
    event.message_id === null ||
    (event.processing_status !== 'accepted' && event.processing_status !== 'processing')
  ) {
    throw new GenerationRunPersistenceError('Inbound event is not available for generation');
  }

  const messageResult = await transaction.query<InboundAuthorityMessageRow>(
    `SELECT id, household_id, conversation_id, member_id, channel_identity_id,
            direction, kind, visibility
     FROM messages
     WHERE household_id = $1 AND id = $2
     FOR UPDATE`,
    [input.householdId, event.message_id],
  );
  const message = messageResult.rows[0];
  if (
    message === undefined ||
    message.channel_identity_id === null ||
    message.direction !== 'inbound' ||
    message.kind !== 'text' ||
    message.visibility !== 'member_private'
  ) {
    throw new GenerationRunPersistenceError('Inbound generation source is invalid');
  }

  const membershipResult = await transaction.query<GenerationMembershipRow>(
    `SELECT membership.status, membership.version,
            household.status AS household_status
     FROM household_memberships AS membership
     JOIN households AS household ON household.id = membership.household_id
     WHERE membership.household_id = $1 AND membership.user_id = $2
     FOR UPDATE OF membership`,
    [input.householdId, message.member_id],
  );
  const membership = membershipResult.rows[0];
  if (
    membership === undefined ||
    membership.status !== 'active' ||
    membership.household_status !== 'active'
  ) {
    throw new GenerationRunPersistenceError('Generation membership is inactive');
  }

  const bindingResult = await transaction.query<GenerationBindingRow>(
    `SELECT status, version, channel
     FROM channel_identities
     WHERE household_id = $1 AND id = $2 AND user_id = $3
     FOR UPDATE`,
    [input.householdId, message.channel_identity_id, message.member_id],
  );
  const binding = bindingResult.rows[0];
  if (binding === undefined || binding.status !== 'active' || binding.channel !== event.channel) {
    throw new GenerationRunPersistenceError('Generation channel binding is inactive');
  }
  return Object.freeze({ event, message, membership, binding });
}

async function findExistingRunLocator(
  transaction: Queryable,
  householdId: string,
  businessFingerprint: string,
): Promise<ExistingGenerationRow | undefined> {
  const result = await transaction.query<ExistingGenerationRow>(
    `SELECT id, household_id, source_inbound_event_id, source_message_id,
            conversation_id, member_id, binding_id, requested_outbox_event_id,
            membership_version, binding_version, purpose, business_fingerprint,
            request_fingerprint, status, max_attempts, response_outbound_message_id
     FROM generation_runs
     WHERE household_id = $1 AND business_fingerprint = $2`,
    [householdId, businessFingerprint],
  );
  return result.rows[0];
}

function assertSamePreparedRun(
  row: LockedGenerationRow,
  input: Required<PrepareGenerationRunInput>,
  businessFingerprint: string,
  requestFingerprint: string,
  membership: GenerationMembershipRow | undefined,
  binding: GenerationBindingRow | undefined,
): void {
  if (
    row.household_id !== input.householdId ||
    row.source_inbound_event_id !== input.inboundEventId ||
    row.purpose !== input.purpose ||
    row.business_fingerprint !== businessFingerprint ||
    row.request_fingerprint !== requestFingerprint ||
    row.max_attempts !== input.maxAttempts ||
    !generationAuthorityIsCurrent(row, membership, binding)
  ) {
    throw new GenerationRunIdempotencyConflictError();
  }
}

function mapPreparedRun(row: ExistingGenerationRow, deduplicated: boolean): PreparedGenerationRun {
  return Object.freeze({
    deduplicated,
    householdId: row.household_id,
    runId: row.id,
    requestedOutboxEventId: row.requested_outbox_event_id,
    status: row.status,
  });
}

async function loadExactGenerationEvent(
  transaction: Queryable,
  householdId: string,
  outboxEventId: string,
): Promise<ConsumableOutboxEvent> {
  const event = await new OutboxEventLoader(transaction).load({
    householdId,
    outboxEventId,
    queueName: GENERATION_QUEUE,
    eventName: GENERATION_REQUESTED_EVENT,
  });
  const payloadKeys = Object.keys(event.payload);
  const payloadRunId = event.payload['generationRunId'];
  if (
    event.aggregateType !== GENERATION_AGGREGATE_TYPE ||
    payloadKeys.length !== 1 ||
    payloadKeys[0] !== 'generationRunId' ||
    typeof payloadRunId !== 'string' ||
    !UUID_V7_PATTERN.test(payloadRunId) ||
    event.aggregateId !== payloadRunId
  ) {
    throw new GenerationRunPersistenceError('Generation outbox route is invalid');
  }
  return event;
}

interface AnyGenerationEventRow {
  readonly id: string;
  readonly household_id: string;
  readonly queue_name: string;
  readonly event_name: string;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly payload: unknown;
  readonly payload_fingerprint: string;
}

/** Locks an existing requested event even before its publisher changes pending state. */
async function lockAnyGenerationEvent(
  transaction: Queryable,
  householdId: string,
  outboxEventId: string,
): Promise<ConsumableOutboxEvent> {
  const result = await transaction.query<AnyGenerationEventRow>(
    `SELECT id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
            payload, payload_fingerprint
     FROM outbox_events
     WHERE household_id = $1
       AND id = $2
       AND queue_name = $3
       AND event_name = $4
     FOR UPDATE`,
    [householdId, outboxEventId, GENERATION_QUEUE, GENERATION_REQUESTED_EVENT],
  );
  const row = result.rows[0];
  const payload = row?.payload;
  if (
    row === undefined ||
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== 1
  ) {
    throw new GenerationRunIdempotencyConflictError();
  }
  const runId = (payload as Record<string, unknown>)['generationRunId'];
  if (
    typeof runId !== 'string' ||
    !UUID_V7_PATTERN.test(runId) ||
    row.aggregate_type !== GENERATION_AGGREGATE_TYPE ||
    row.aggregate_id !== runId ||
    row.payload_fingerprint !==
      createHash('sha256')
        .update(JSON.stringify({ generationRunId: runId }))
        .digest('hex')
  ) {
    throw new GenerationRunIdempotencyConflictError();
  }
  return Object.freeze({
    id: row.id,
    householdId: row.household_id,
    queueName: row.queue_name,
    eventName: row.event_name,
    aggregateType: row.aggregate_type,
    aggregateId: row.aggregate_id,
    payload: Object.freeze({ generationRunId: runId }),
  });
}

async function lockRunForEvent(
  transaction: Queryable,
  event: ConsumableOutboxEvent,
): Promise<LockedGenerationRow> {
  const runId = event.payload['generationRunId'];
  if (typeof runId !== 'string') throw new GenerationRunPersistenceError();
  const result = await transaction.query<LockedGenerationRow>(
    `SELECT id, household_id, source_inbound_event_id, source_message_id,
            conversation_id, member_id, binding_id, requested_outbox_event_id,
            channel, adapter_id, adapter_version, membership_version, binding_version,
            purpose, business_fingerprint, request_fingerprint, request_ciphertext,
            status, attempt_count, max_attempts, version, lease_owner, lease_token,
            lease_expires_at, response_outbound_message_id,
            available_at <= clock_timestamp() AS is_ready,
            lease_expires_at <= clock_timestamp() AS lease_expired
     FROM generation_runs
     WHERE household_id = $1
       AND id = $2
       AND requested_outbox_event_id = $3
     FOR UPDATE`,
    [event.householdId, runId, event.id],
  );
  const row = result.rows[0];
  if (row === undefined) throw new GenerationRunPersistenceError('Generation run is unavailable');
  return row;
}

function terminalResult(
  run: LockedGenerationRow,
  outboxEventId: string,
): ClaimGenerationRunResult | undefined {
  if (!TERMINAL_STATUSES.has(run.status as GenerationTerminalStatus)) return undefined;
  return Object.freeze({
    kind: 'terminal' as const,
    householdId: run.household_id,
    runId: run.id,
    outboxEventId,
    inboundEventId: run.source_inbound_event_id,
    rowVersion: run.version,
    status: run.status as GenerationTerminalStatus,
  });
}

async function hasGenerationReceipt(
  transaction: Queryable,
  event: ConsumableOutboxEvent,
): Promise<boolean> {
  const result = await transaction.query<{ readonly exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM outbox_consumptions
       WHERE household_id = $1
         AND outbox_event_id = $2
         AND consumer_name = $3
     ) AS exists`,
    [event.householdId, event.id, GENERATION_CONSUMER],
  );
  return result.rows[0]?.exists === true;
}

async function assertGenerationReceipt(
  transaction: Queryable,
  event: ConsumableOutboxEvent,
  expected: boolean,
): Promise<void> {
  if ((await hasGenerationReceipt(transaction, event)) !== expected) {
    throw new GenerationRunPersistenceError(
      expected
        ? 'Terminal generation finalization requires an atomic consumer receipt'
        : 'Retryable generation finalization forbids a consumer receipt',
    );
  }
}

async function lockGenerationMembership(
  transaction: Queryable,
  run: LockedGenerationRow,
): Promise<GenerationMembershipRow | undefined> {
  const result = await transaction.query<GenerationMembershipRow>(
    `SELECT membership.status, membership.version,
            household.status AS household_status
     FROM household_memberships AS membership
     JOIN households AS household ON household.id = membership.household_id
     WHERE membership.household_id = $1 AND membership.user_id = $2
     FOR UPDATE OF membership`,
    [run.household_id, run.member_id],
  );
  return result.rows[0];
}

async function lockGenerationBinding(
  transaction: Queryable,
  run: LockedGenerationRow,
): Promise<GenerationBindingRow | undefined> {
  const result = await transaction.query<GenerationBindingRow>(
    `SELECT status, version, channel
     FROM channel_identities
     WHERE household_id = $1 AND id = $2 AND user_id = $3
     FOR UPDATE`,
    [run.household_id, run.binding_id, run.member_id],
  );
  return result.rows[0];
}

function generationAuthorityIsCurrent(
  run: LockedGenerationRow,
  membership: GenerationMembershipRow | undefined,
  binding: GenerationBindingRow | undefined,
): boolean {
  return (
    membership?.status === 'active' &&
    membership.household_status === 'active' &&
    membership.version === run.membership_version &&
    binding?.status === 'active' &&
    binding.version === run.binding_version &&
    binding.channel === run.channel
  );
}

async function cancelUnauthorizedRun(
  transaction: Queryable,
  run: LockedGenerationRow,
): Promise<UpdatedRunRow> {
  const result = await transaction.query<UpdatedRunRow>(
    `UPDATE generation_runs
     SET status = 'cancelled',
         version = version + 1,
         lease_owner = NULL,
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error_code = 'GENERATION_AUTHORIZATION_REVOKED',
         updated_at = clock_timestamp(),
         completed_at = clock_timestamp()
     WHERE household_id = $1
       AND id = $2
       AND version = $3
       AND status IN ('queued', 'retry_wait')
     RETURNING status, attempt_count, version`,
    [run.household_id, run.id, run.version],
  );
  const row = result.rows[0];
  if (result.rowCount !== 1 || row?.status !== 'cancelled') {
    throw new GenerationRunLeaseConflictError();
  }
  return row;
}

async function recoverLockedExpiredCall(
  transaction: Queryable,
  run: LockedGenerationRow,
  outboxEventId: string,
): Promise<UpdatedRunRow> {
  const attempt = await transaction.query<{ readonly id: string }>(
    `UPDATE generation_attempts
     SET status = 'call_uncertain',
         error_code = 'GENERATION_CALL_OUTCOME_UNKNOWN',
         finished_at = clock_timestamp()
     WHERE household_id = $1
       AND generation_run_id = $2
       AND attempt_number = $3
       AND status = 'calling'
     RETURNING id`,
    [run.household_id, run.id, run.attempt_count],
  );
  if (attempt.rowCount !== 1 || attempt.rows[0] === undefined) {
    throw new GenerationRunPersistenceError('Expired generation attempt is unavailable');
  }

  const recovered = await transaction.query<UpdatedRunRow>(
    `UPDATE generation_runs
     SET status = 'call_uncertain',
         version = version + 1,
         lease_owner = NULL,
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error_code = 'GENERATION_CALL_OUTCOME_UNKNOWN',
         updated_at = clock_timestamp(),
         completed_at = clock_timestamp()
     WHERE household_id = $1
       AND id = $2
       AND requested_outbox_event_id = $3
       AND version = $4
       AND status = 'calling'
       AND lease_expires_at <= clock_timestamp()
     RETURNING status, attempt_count, version`,
    [run.household_id, run.id, outboxEventId, run.version],
  );
  const row = recovered.rows[0];
  if (recovered.rowCount !== 1 || row?.status !== 'call_uncertain') {
    throw new GenerationRunLeaseConflictError();
  }
  return row;
}

interface LockedFencedCall {
  readonly event: ConsumableOutboxEvent;
  readonly run: FencedGenerationRow;
  readonly attempt: FencedAttemptRow;
}

async function lockFencedCall(
  transaction: Queryable,
  fence: GenerationRunFence,
): Promise<LockedFencedCall> {
  const normalized = normalizeFence(fence);
  // IdempotentOutboxConsumer already owns this row when finalization is used as
  // its handler. Re-locking is harmless and preserves the same order for direct use.
  const event = await loadExactGenerationEvent(
    transaction,
    normalized.householdId,
    normalized.outboxEventId,
  );
  if (event.aggregateId !== normalized.runId) throw new GenerationRunLeaseConflictError();
  const result = await transaction.query<FencedGenerationRow>(
    `SELECT id, household_id, source_inbound_event_id, source_message_id,
            conversation_id, member_id, binding_id, requested_outbox_event_id,
            channel, adapter_id, adapter_version, membership_version, binding_version,
            purpose, business_fingerprint, request_fingerprint, request_ciphertext,
            status, attempt_count, max_attempts, version, lease_owner, lease_token,
            lease_expires_at, response_outbound_message_id,
            available_at <= clock_timestamp() AS is_ready,
            lease_expires_at > clock_timestamp() AS lease_valid
     FROM generation_runs
     WHERE household_id = $1 AND id = $2 AND requested_outbox_event_id = $3
     FOR UPDATE`,
    [normalized.householdId, normalized.runId, normalized.outboxEventId],
  );
  const run = result.rows[0];
  if (
    run === undefined ||
    run.status !== 'calling' ||
    run.version !== normalized.rowVersion ||
    run.attempt_count !== normalized.attemptNumber ||
    run.lease_owner !== normalized.leaseOwner ||
    run.lease_token !== normalized.leaseToken ||
    run.lease_valid !== true
  ) {
    throw new GenerationRunLeaseConflictError();
  }
  const membership = await lockGenerationMembership(transaction, run);
  const binding = await lockGenerationBinding(transaction, run);
  if (!generationAuthorityIsCurrent(run, membership, binding)) {
    throw new GenerationRunLeaseConflictError();
  }
  const attemptResult = await transaction.query<FencedAttemptRow>(
    `SELECT id, attempt_number, status
     FROM generation_attempts
     WHERE household_id = $1
       AND generation_run_id = $2
       AND id = $3
       AND attempt_number = $4
     FOR UPDATE`,
    [normalized.householdId, normalized.runId, normalized.attemptId, normalized.attemptNumber],
  );
  const attempt = attemptResult.rows[0];
  if (attempt === undefined || attempt.status !== 'calling') {
    throw new GenerationRunLeaseConflictError();
  }
  return Object.freeze({ event, run, attempt });
}

async function finishAttempt(
  transaction: Queryable,
  attempt: FencedAttemptRow,
  status: 'succeeded' | 'retryable_failure' | 'permanent_failure' | 'call_uncertain',
  errorCode: string | undefined,
  metrics: RequiredMetrics,
): Promise<void> {
  const result = await transaction.query(
    `UPDATE generation_attempts
     SET status = $2,
         provider_request_id = $3,
         input_tokens = $4,
         output_tokens = $5,
         cached_input_tokens = $6,
         latency_ms = $7,
         estimated_cost_microunits = $8,
         cost_currency = $9,
         error_code = $10,
         finished_at = clock_timestamp()
     WHERE id = $1 AND status = 'calling' AND attempt_number = $11`,
    [
      attempt.id,
      status,
      metrics.providerRequestId,
      metrics.inputTokens,
      metrics.outputTokens,
      metrics.cachedInputTokens,
      metrics.latencyMs,
      metrics.estimatedCostMicrounits,
      metrics.costCurrency,
      errorCode ?? null,
      attempt.attempt_number,
    ],
  );
  if (result.rowCount !== 1) throw new GenerationRunLeaseConflictError();
}

async function lockVerifiedResponseOutbound(
  transaction: Queryable,
  run: LockedGenerationRow,
  responseOutboundMessageId: string,
  expectedContentFingerprint: string,
): Promise<void> {
  const result = await transaction.query<ResponseOutboundRow>(
    `SELECT id, source_inbound_event_id, source_inbound_message_id, member_id,
            binding_id, channel, adapter_id, adapter_version,
            content_fingerprint, status
     FROM outbound_messages
     WHERE household_id = $1 AND id = $2
     FOR UPDATE`,
    [run.household_id, responseOutboundMessageId],
  );
  const row = result.rows[0];
  if (
    row === undefined ||
    row.source_inbound_event_id !== run.source_inbound_event_id ||
    row.source_inbound_message_id !== run.source_message_id ||
    row.member_id !== run.member_id ||
    row.binding_id !== run.binding_id ||
    row.channel !== run.channel ||
    row.adapter_id !== run.adapter_id ||
    row.adapter_version !== run.adapter_version ||
    row.content_fingerprint !== expectedContentFingerprint ||
    row.status !== 'pending'
  ) {
    throw new GenerationRunPersistenceError(
      'Generation response outbound route is unavailable or mismatched',
    );
  }
}

type FencedRunUpdate = Readonly<{
  status: 'succeeded' | 'fallback_completed' | 'retry_wait' | 'failed_permanent' | 'call_uncertain';
  errorCode?: string;
  responseCiphertext?: Uint8Array;
  responseOutboundMessageId?: string;
  retryAfterMs?: number;
}>;

async function updateFencedRun(
  transaction: Queryable,
  run: FencedGenerationRow,
  fence: GenerationRunFence,
  update: FencedRunUpdate,
): Promise<GenerationRunRecordResult> {
  const terminal = update.status !== 'retry_wait';
  const result = await transaction.query<UpdatedRunRow>(
    `UPDATE generation_runs
     SET status = $8,
         response_ciphertext = $9,
         response_outbound_message_id = $10,
         version = version + 1,
         available_at = CASE
           WHEN $8 = 'retry_wait'
             THEN clock_timestamp() + ($11::integer * interval '1 millisecond')
           ELSE available_at
         END,
         lease_owner = NULL,
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error_code = $12,
         updated_at = clock_timestamp(),
         completed_at = CASE WHEN $13::boolean THEN clock_timestamp() ELSE NULL END
     WHERE household_id = $1
       AND id = $2
       AND requested_outbox_event_id = $3
       AND version = $4
       AND attempt_count = $5
       AND lease_owner = $6
       AND lease_token = $7
       AND status = 'calling'
       AND lease_expires_at > clock_timestamp()
     RETURNING status, attempt_count, version`,
    [
      fence.householdId,
      fence.runId,
      fence.outboxEventId,
      fence.rowVersion,
      fence.attemptNumber,
      fence.leaseOwner,
      fence.leaseToken,
      update.status,
      update.responseCiphertext === undefined ? null : Buffer.from(update.responseCiphertext),
      update.responseOutboundMessageId ?? null,
      update.retryAfterMs ?? 0,
      update.errorCode ?? null,
      terminal,
    ],
  );
  const row = result.rows[0];
  if (result.rowCount !== 1 || row === undefined) throw new GenerationRunLeaseConflictError();
  return Object.freeze({
    runId: run.id,
    status: row.status,
    attemptNumber: row.attempt_count,
    rowVersion: row.version,
  });
}

type RequiredMetrics = Readonly<{
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  latencyMs: number | null;
  estimatedCostMicrounits: number | null;
  costCurrency: string | null;
}>;

function normalizePrepareInput(
  input: PrepareGenerationRunInput,
): Required<PrepareGenerationRunInput> {
  const householdId = validUuid(requireHouseholdScope(input.householdId), 'householdId');
  const inboundEventId = validUuid(input.inboundEventId, 'inboundEventId');
  validBody(input.request, 'request');
  assertPattern(input.purpose, PURPOSE_PATTERN, 64, 'purpose');
  return Object.freeze({
    householdId,
    inboundEventId,
    request: input.request,
    purpose: input.purpose,
    maxAttempts: boundedInteger(input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS, 1, 10, 'maxAttempts'),
  });
}

type NormalizedClaimInput = Omit<Required<ClaimGenerationRunInput>, 'provider'> &
  Readonly<{ provider: GenerationProviderSelection }>;

function normalizeClaimInput(input: ClaimGenerationRunInput): NormalizedClaimInput {
  const householdId = validUuid(requireHouseholdScope(input.householdId), 'householdId');
  const outboxEventId = validUuid(input.outboxEventId, 'outboxEventId');
  assertPattern(input.workerId, WORKER_PATTERN, 128, 'workerId');
  return Object.freeze({
    householdId,
    outboxEventId,
    workerId: input.workerId,
    provider: normalizeProviderSelection(input.provider),
    leaseMs: boundedInteger(input.leaseMs ?? DEFAULT_LEASE_MS, 5_000, MAX_LEASE_MS, 'leaseMs'),
  });
}

function normalizeProviderSelection(
  input: GenerationProviderSelection,
): GenerationProviderSelection {
  if (!PROVIDERS.has(input.provider)) throw new GenerationRunValidationError('provider is invalid');
  assertPattern(input.model, SAFE_NAME_PATTERN, 128, 'model');
  assertPattern(input.modelVersion, SAFE_VERSION_PATTERN, 64, 'modelVersion');
  assertPattern(input.region, SAFE_REGION_PATTERN, 64, 'region');
  if (input.region.length < 2 || !RETENTION_MODES.has(input.retentionMode)) {
    throw new GenerationRunValidationError('provider selection is invalid');
  }
  return Object.freeze({ ...input });
}

type NormalizedSuccessInput = Readonly<{
  fence: GenerationRunFence;
  response: string;
  responseOutboundMessageId: string;
  metrics: RequiredMetrics;
}> &
  (
    | Readonly<{ completionKind: 'generated' }>
    | Readonly<{
        completionKind: 'fallback';
        fallbackReasonCode: GenerationFallbackReasonCode;
      }>
  );

function normalizeSuccessInput(input: FinalizeGenerationSucceededInput): NormalizedSuccessInput {
  const fence = normalizeFence(input.fence);
  validBody(input.response, 'response');
  const responseOutboundMessageId = validUuid(
    input.responseOutboundMessageId,
    'responseOutboundMessageId',
  );
  const metrics = normalizeMetrics(input.metrics);
  if (input.completionKind === 'fallback') {
    if (!FALLBACK_REASON_CODES.has(input.fallbackReasonCode)) {
      throw new GenerationRunValidationError('fallbackReasonCode is invalid');
    }
    return Object.freeze({
      fence,
      response: input.response,
      responseOutboundMessageId,
      metrics,
      completionKind: 'fallback' as const,
      fallbackReasonCode: input.fallbackReasonCode,
    });
  }
  if (input.completionKind !== undefined && input.completionKind !== 'generated') {
    throw new GenerationRunValidationError('completionKind is invalid');
  }
  return Object.freeze({
    fence,
    response: input.response,
    responseOutboundMessageId,
    metrics,
    completionKind: 'generated' as const,
  });
}

type NormalizedRetryableFailureInput = Readonly<{
  fence: GenerationRunFence;
  errorCode: GenerationRetryableFailureCode;
  retryAfterMs: number;
  metrics: RequiredMetrics;
}>;

function normalizeRetryableFailureInput(
  input: RecordGenerationRetryableFailureInput,
): NormalizedRetryableFailureInput {
  if (!RETRYABLE_FAILURE_CODES.has(input.errorCode)) {
    throw new GenerationRunValidationError('retryable errorCode is invalid');
  }
  return Object.freeze({
    fence: normalizeFence(input.fence),
    errorCode: input.errorCode,
    retryAfterMs: boundedInteger(input.retryAfterMs, 0, MAX_RETRY_AFTER_MS, 'retryAfterMs'),
    metrics: normalizeMetrics(input.metrics),
  });
}

type NormalizedCallUncertainInput = Readonly<{
  fence: GenerationRunFence;
  errorCode: GenerationCallUncertainCode;
  fallbackResponse: string;
  responseOutboundMessageId: string;
  metrics: RequiredMetrics;
}>;

function normalizeCallUncertainInput(
  input: RecordGenerationCallUncertainInput,
): NormalizedCallUncertainInput {
  if (input.errorCode !== 'GENERATION_CALL_OUTCOME_UNKNOWN') {
    throw new GenerationRunValidationError('call uncertain errorCode is invalid');
  }
  return Object.freeze({
    fence: normalizeFence(input.fence),
    errorCode: input.errorCode,
    fallbackResponse: validBody(input.fallbackResponse, 'fallbackResponse'),
    responseOutboundMessageId: validUuid(
      input.responseOutboundMessageId,
      'responseOutboundMessageId',
    ),
    metrics: normalizeMetrics(input.metrics),
  });
}

function normalizeAttachTerminalFallbackInput(
  input: AttachTerminalGenerationFallbackInput,
): AttachTerminalGenerationFallbackInput {
  const householdId = validUuid(requireHouseholdScope(input.householdId), 'householdId');
  const runId = validUuid(input.runId, 'runId');
  const outboxEventId = validUuid(input.outboxEventId, 'outboxEventId');
  const inboundEventId = validUuid(input.inboundEventId, 'inboundEventId');
  const responseOutboundMessageId = validUuid(
    input.responseOutboundMessageId,
    'responseOutboundMessageId',
  );
  if (input.expectedStatus !== 'failed_permanent' && input.expectedStatus !== 'call_uncertain') {
    throw new GenerationRunValidationError('expectedStatus is invalid');
  }
  return Object.freeze({
    householdId,
    runId,
    outboxEventId,
    inboundEventId,
    expectedStatus: input.expectedStatus,
    fallbackResponse: validBody(input.fallbackResponse, 'fallbackResponse'),
    responseOutboundMessageId,
  });
}

function normalizeFence(fence: GenerationRunFence): GenerationRunFence {
  const householdId = validUuid(requireHouseholdScope(fence.householdId), 'householdId');
  validUuid(fence.runId, 'runId');
  validUuid(fence.outboxEventId, 'outboxEventId');
  validUuid(fence.attemptId, 'attemptId');
  assertPattern(fence.leaseOwner, WORKER_PATTERN, 128, 'leaseOwner');
  if (!TOKEN_PATTERN.test(fence.leaseToken)) {
    throw new GenerationRunValidationError('leaseToken is invalid');
  }
  return Object.freeze({
    householdId,
    runId: fence.runId,
    outboxEventId: fence.outboxEventId,
    attemptId: fence.attemptId,
    attemptNumber: boundedInteger(fence.attemptNumber, 1, 10, 'attemptNumber'),
    rowVersion: boundedInteger(fence.rowVersion, 2, Number.MAX_SAFE_INTEGER, 'rowVersion'),
    leaseOwner: fence.leaseOwner,
    leaseToken: fence.leaseToken,
  });
}

function normalizeMetrics(metrics: GenerationProviderResultMetrics): RequiredMetrics {
  const providerRequestId = optionalPattern(
    metrics.providerRequestId,
    PROVIDER_REQUEST_ID_PATTERN,
    200,
    'providerRequestId',
  );
  const inputTokens = optionalInteger(metrics.inputTokens, 0, 1_000_000, 'inputTokens');
  const outputTokens = optionalInteger(metrics.outputTokens, 0, 1_000_000, 'outputTokens');
  const cachedInputTokens = optionalInteger(
    metrics.cachedInputTokens,
    0,
    1_000_000,
    'cachedInputTokens',
  );
  if (inputTokens !== null && cachedInputTokens !== null && cachedInputTokens > inputTokens) {
    throw new GenerationRunValidationError('cachedInputTokens exceeds inputTokens');
  }
  const latencyMs = optionalInteger(metrics.latencyMs, 0, 900_000, 'latencyMs');
  const estimatedCostMicrounits = optionalInteger(
    metrics.estimatedCostMicrounits,
    0,
    9_000_000_000_000_000,
    'estimatedCostMicrounits',
  );
  const costCurrency = optionalPattern(metrics.costCurrency, CURRENCY_PATTERN, 3, 'costCurrency');
  if ((estimatedCostMicrounits === null) !== (costCurrency === null)) {
    throw new GenerationRunValidationError('cost fields must be supplied together');
  }
  return Object.freeze({
    providerRequestId,
    inputTokens,
    outputTokens,
    cachedInputTokens,
    latencyMs,
    estimatedCostMicrounits,
    costCurrency,
  });
}

function requestContext(runId: string, authority: InboundAuthority): FieldProtectionContext {
  return {
    purpose: GENERATION_REQUEST_PROTECTION_PURPOSE,
    recordId: runId,
    householdId: authority.event.household_id,
    memberId: authority.message.member_id,
    channel: authority.event.channel,
    fieldName: 'request',
    relatedRecordIds: [
      authority.event.id,
      authority.message.id,
      authority.message.conversation_id,
      authority.message.channel_identity_id as string,
    ],
  };
}

function requestContextFromRun(run: LockedGenerationRow): FieldProtectionContext {
  return {
    purpose: GENERATION_REQUEST_PROTECTION_PURPOSE,
    recordId: run.id,
    householdId: run.household_id,
    memberId: run.member_id,
    channel: run.channel,
    fieldName: 'request',
    relatedRecordIds: [
      run.source_inbound_event_id,
      run.source_message_id,
      run.conversation_id,
      run.binding_id,
    ],
  };
}

function responseContextFromRun(run: LockedGenerationRow): FieldProtectionContext {
  return {
    purpose: GENERATION_RESPONSE_PROTECTION_PURPOSE,
    recordId: run.id,
    householdId: run.household_id,
    memberId: run.member_id,
    channel: run.channel,
    fieldName: 'response',
    relatedRecordIds: [
      run.source_inbound_event_id,
      run.source_message_id,
      run.conversation_id,
      run.binding_id,
    ],
  };
}

function validCiphertext(value: Uint8Array): Uint8Array {
  if (
    !(value instanceof Uint8Array) ||
    value.byteLength < 1 ||
    value.byteLength > MAX_CIPHERTEXT_BYTES
  ) {
    throw new GenerationRunPersistenceError('Protected generation body is invalid');
  }
  return value;
}

function validBody(value: string, field: string): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    Buffer.byteLength(value, 'utf8') > MAX_BODY_BYTES
  ) {
    throw new GenerationRunValidationError(`${field} is invalid`);
  }
  return value;
}

function validFingerprint(value: string): string {
  if (!FINGERPRINT_PATTERN.test(value)) throw new GenerationRunPersistenceError();
  return value;
}

function validUuid(value: string, field: string): string {
  if (!UUID_V7_PATTERN.test(value) || !OpaqueIdSchema.safeParse(value).success) {
    throw new GenerationRunValidationError(`${field} is invalid`);
  }
  return value;
}

function assertPattern(value: string, pattern: RegExp, maxLength: number, field: string): void {
  if (typeof value !== 'string' || value.length > maxLength || !pattern.test(value)) {
    throw new GenerationRunValidationError(`${field} is invalid`);
  }
}

function optionalPattern(
  value: string | undefined,
  pattern: RegExp,
  maxLength: number,
  field: string,
): string | null {
  if (value === undefined) return null;
  assertPattern(value, pattern, maxLength, field);
  return value;
}

function boundedInteger(value: number, minimum: number, maximum: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new GenerationRunValidationError(`${field} is invalid`);
  }
  return value;
}

function optionalInteger(
  value: number | undefined,
  minimum: number,
  maximum: number,
  field: string,
): number | null {
  return value === undefined ? null : boundedInteger(value, minimum, maximum, field);
}

function validClock(value: Date): Date {
  const timestamp = value.valueOf();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > MAX_UUID_V7_TIMESTAMP) {
    throw new GenerationRunPersistenceError('Generation ID clock is invalid');
  }
  return new Date(timestamp);
}

function toIsoString(value: DateColumn): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.valueOf())) throw new GenerationRunPersistenceError();
  return date.toISOString();
}

function databaseCount(value: string | number | undefined): number {
  const count = typeof value === 'string' ? Number(value) : value;
  if (count === undefined || !Number.isSafeInteger(count) || count < 0 || count > 500) {
    throw new GenerationRunPersistenceError();
  }
  return count;
}

function createUuidV7(now: Date): string {
  const timestamp = validClock(now).valueOf();
  const timeHex = timestamp.toString(16).padStart(12, '0');
  const randomHex = randomBytes(9).toString('hex');
  const variant = ((Number.parseInt(randomHex[3] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${timeHex.slice(0, 8)}-${timeHex.slice(8)}-7${randomHex.slice(0, 3)}-${variant}${randomHex.slice(3, 6)}-${randomHex.slice(6, 18)}`;
}
