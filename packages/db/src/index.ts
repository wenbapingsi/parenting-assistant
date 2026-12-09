export {
  LOCAL_PILOT_GOVERNANCE_ACTIONS,
  LocalPilotGovernanceError,
  PgLocalPilotMemberGovernanceRepository,
  type LocalPilotGovernanceAction,
} from './local-pilot-member-governance.js';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

export { MissingHouseholdScopeError, requireHouseholdScope } from './scope.js';

export {
  LOCAL_PILOT_DUPLICATE_CONFIRMATION_PATTERN,
  LOCAL_PILOT_HOLDING_STATUSES,
  type LocalPilotDuplicateMatchReason,
  type LocalPilotDuplicateMatchStrength,
  type LocalPilotHoldingFields,
  type LocalPilotHoldingStatus,
} from './local-pilot-resource-holdings.js';

export {
  LOCAL_PILOT_TOY_ABILITY_DIMENSIONS,
  LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_EVENTS,
  LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_CHALLENGES,
  LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_POTENTIAL_ABILITY_LINKS,
  LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES,
  LOCAL_PILOT_TOY_MAX_ABILITY_LINKS,
  LOCAL_PILOT_TOY_MAX_CHALLENGES,
  LOCAL_PILOT_TOY_MAX_PLAY_EVENTS,
  LOCAL_PILOT_TOY_MAX_RETAINED,
  LOCAL_PILOT_TOY_OBSERVATION_STAGES,
  LocalPilotToyAuthorityError,
  LocalPilotToyCapacityError,
  LocalPilotToyDuplicateConfirmationError,
  LocalPilotToyNotFoundError,
  LocalPilotToyPersistenceError,
  LocalPilotToyProfileRequiredError,
  LocalPilotToyReferencedError,
  LocalPilotToyValidationError,
  LocalPilotToyVersionConflictError,
  PgLocalPilotToyRepository,
  type CreateLocalPilotToyAbilityLinkInput,
  type CreateLocalPilotToyChallengeInput,
  type CreateLocalPilotToyInput,
  type CreateLocalPilotToyPlayEventInput,
  type DeleteLocalPilotToyInput,
  type GetLocalPilotToyInput,
  type ListLocalPilotToyNestedInput,
  type ListLocalPilotToyPlayEventsInput,
  type ListLocalPilotToysInput,
  type LocalPilotToyAssistantContext,
  type LocalPilotToyAssistantChallenge,
  type LocalPilotToyAssistantContextSelector,
  type LocalPilotToyAssistantPlayEvent,
  type LocalPilotToyAssistantPotentialAbilityLink,
  type LocalPilotToyAssistantResource,
  type LocalPilotCatalogSource,
  type LocalPilotFieldSource,
  type LocalPilotToy,
  type LocalPilotToyAbilityDimension,
  type LocalPilotToyAbilityLink,
  type LocalPilotToyAbilityLinkData,
  type LocalPilotToyAbilityLinkLifecycleInput,
  type LocalPilotToyChallenge,
  type LocalPilotToyChallengeData,
  type LocalPilotToyChallengeLifecycleInput,
  type LocalPilotToyData,
  type LocalPilotToyDuplicateMatch,
  type LocalPilotToyDerivation,
  type LocalPilotToyDetail,
  type LocalPilotToyEvidenceLevel,
  type LocalPilotToyLifecycleInput,
  type LocalPilotToyObservationStage,
  type LocalPilotToyPage,
  type LocalPilotToyPayload,
  type LocalPilotToyPreflight,
  type LocalPilotToyPlayEvent,
  type LocalPilotToyPlayEventData,
  type LocalPilotToyPlayEventLifecycleInput,
  type LocalPilotToyPlayEventPage,
  type LocalPilotToySourceType,
  type LocalPilotToyStatus,
  type PgLocalPilotToyRepositoryOptions,
  type PreflightLocalPilotToyInput,
  type ReadLocalPilotToyAssistantContextInput,
  type UpdateLocalPilotToyAbilityLinkInput,
  type UpdateLocalPilotToyChallengeInput,
  type UpdateLocalPilotToyInput,
  type UpdateLocalPilotToyPlayEventInput,
} from './local-pilot-toys.js';

export {
  LOCAL_PILOT_BOOK_COMPREHENSION_SIGNALS,
  LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_EVENTS,
  LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_GOALS,
  LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES,
  LOCAL_PILOT_BOOK_MAX_GOALS,
  LOCAL_PILOT_BOOK_MAX_READING_EVENTS,
  LOCAL_PILOT_BOOK_MAX_RETAINED,
  LOCAL_PILOT_BOOK_OBSERVATION_STAGES,
  LOCAL_PILOT_BOOK_READING_MODES,
  LocalPilotBookAuthorityError,
  LocalPilotBookCapacityError,
  LocalPilotBookDuplicateConfirmationError,
  LocalPilotBookNotFoundError,
  LocalPilotBookPersistenceError,
  LocalPilotBookProfileRequiredError,
  LocalPilotBookReferencedError,
  LocalPilotBookValidationError,
  LocalPilotBookVersionConflictError,
  PgLocalPilotBookRepository,
  type CreateLocalPilotBookGoalInput,
  type CreateLocalPilotBookInput,
  type CreateLocalPilotBookReadingEventInput,
  type DeleteLocalPilotBookInput,
  type GetLocalPilotBookInput,
  type ListLocalPilotBookNestedInput,
  type ListLocalPilotBookReadingEventsInput,
  type ListLocalPilotBooksInput,
  type LocalPilotBookAssistantContext,
  type LocalPilotBookAssistantContextSelector,
  type LocalPilotBookAssistantGoal,
  type LocalPilotBookAssistantReadingEvent,
  type LocalPilotBookAssistantResource,
  type LocalPilotBook,
  type LocalPilotBookComprehensionSignal,
  type LocalPilotBookData,
  type LocalPilotBookDuplicateMatch,
  type LocalPilotBookDetail,
  type LocalPilotBookGoal,
  type LocalPilotBookGoalData,
  type LocalPilotBookGoalLifecycleInput,
  type LocalPilotBookLifecycleInput,
  type LocalPilotBookObservationStage,
  type LocalPilotBookPage,
  type LocalPilotBookPayload,
  type LocalPilotBookPreflight,
  type LocalPilotBookReadingEvent,
  type LocalPilotBookReadingEventData,
  type LocalPilotBookReadingEventLifecycleInput,
  type LocalPilotBookReadingEventPage,
  type LocalPilotBookReadingMode,
  type LocalPilotBookStatus,
  type PgLocalPilotBookRepositoryOptions,
  type PreflightLocalPilotBookInput,
  type ReadLocalPilotBookAssistantContextInput,
  type UpdateLocalPilotBookGoalInput,
  type UpdateLocalPilotBookInput,
  type UpdateLocalPilotBookReadingEventInput,
} from './local-pilot-books.js';

export {
  LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
  LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS,
  LocalPilotAsq3ReportAuthorityError,
  LocalPilotAsq3ReportCapacityError,
  LocalPilotAsq3ReportLineageError,
  LocalPilotAsq3ReportNotFoundError,
  LocalPilotAsq3ReportPersistenceError,
  LocalPilotAsq3ReportValidationError,
  LocalPilotAsq3ReportVersionConflictError,
  PgLocalPilotAsq3ReportRepository,
  type CreateLocalPilotAsq3ReportDraftInput,
  type CreateLocalPilotAsq3ReportCorrectionDraftInput,
  type DeleteLocalPilotAsq3ReportInput,
  type GetLocalPilotAsq3ReportSourceInput,
  type GetConfirmedExactLocalPilotAsq3ReportInput,
  type ListLocalPilotAsq3ReportsInput,
  type LocalPilotAsq3Domain,
  type LocalPilotAsq3IntervalMonths,
  type LocalPilotAsq3Report,
  type LocalPilotAsq3ReportChangedField,
  type LocalPilotAsq3ReportData,
  type LocalPilotAsq3ReportDomainResult,
  type LocalPilotAsq3ReportLifecycleInput,
  type LocalPilotAsq3ReportRetirementReason,
  type LocalPilotAsq3ReportStatus,
  type LocalPilotAsq3ResultZone,
  type LocalPilotAsq3ReportSource,
  type LocalPilotAsq3ReportSourceInput,
  type LocalPilotAsq3SourceMediaType,
  type LocalPilotAsq3SourceMetadata,
  type PgLocalPilotAsq3ReportRepositoryOptions,
  type UpdateLocalPilotAsq3ReportDraftInput,
} from './local-pilot-asq3-reports.js';

export {
  LOCAL_PILOT_HEALTH_EXAM_MAX_RETAINED_REPORTS,
  LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
  LOCAL_PILOT_HEALTH_EXAM_SOURCE_MAX_BYTES,
  LocalPilotHealthExamAuthorityError,
  LocalPilotHealthExamCapacityError,
  LocalPilotHealthExamLineageError,
  LocalPilotHealthExamNotFoundError,
  LocalPilotHealthExamPersistenceError,
  LocalPilotHealthExamValidationError,
  LocalPilotHealthExamVersionConflictError,
  PgLocalPilotHealthExamRepository,
  type ConfirmLocalPilotHealthExamDraftInput,
  type CreateLocalPilotHealthExamDraftInput,
  type CreateLocalPilotHealthExamCorrectionDraftInput,
  type DeactivateLocalPilotHealthExamConfirmedInput,
  type DeleteLocalPilotHealthExamInput,
  type DiscardLocalPilotHealthExamDraftInput,
  type GetLocalPilotHealthExamSourceInput,
  type GetConfirmedExactLocalPilotHealthExamInput,
  type ListLocalPilotHealthExamsInput,
  type LocalPilotHealthExam,
  type LocalPilotHealthExamChangedField,
  type LocalPilotHealthExamData,
  type LocalPilotHealthExamLifecycleInput,
  type LocalPilotHealthExamMeasurements,
  type LocalPilotHealthExamRetirementReason,
  type LocalPilotHealthExamSource,
  type LocalPilotHealthExamSourceInput,
  type LocalPilotHealthExamSourceMediaType,
  type LocalPilotHealthExamSourceMetadata,
  type LocalPilotHealthExamStatus,
  type PgLocalPilotHealthExamRepositoryOptions,
  type UpdateLocalPilotHealthExamDraftInput,
} from './local-pilot-health-exams.js';

export {
  LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT,
  LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS,
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfilePersistenceError,
  LocalPilotChildProfileValidationError,
  LocalPilotChildProfileVersionConflictError,
  PgLocalPilotChildProfileRepository,
  type ConfirmLocalPilotChildProfileDraftInput,
  type DeactivateLocalPilotChildProfileConfirmedInput,
  type DiscardLocalPilotChildProfileDraftInput,
  type GetLocalPilotChildProfileStateInput,
  type LocalPilotChildProfile,
  type LocalPilotChildProfileCompleteData,
  type LocalPilotChildProfileData,
  type LocalPilotChildProfileIdentityData,
  type LocalPilotChildProfileLegacyObservationData,
  type LocalPilotChildProfileRetirementReason,
  type LocalPilotChildProfileState,
  type PgLocalPilotChildProfileRepositoryOptions,
  type SaveLocalPilotChildProfileDraftInput,
} from './local-pilot-child-profiles.js';

export {
  LOCAL_PILOT_CHILD_GROWTH_JOURNAL_ASSISTANT_LIMIT_MAX,
  LOCAL_PILOT_CHILD_GROWTH_JOURNAL_MAX_RETAINED,
  LocalPilotChildGrowthJournalAuthorityError,
  LocalPilotChildGrowthJournalCapacityError,
  LocalPilotChildGrowthJournalNotFoundError,
  LocalPilotChildGrowthJournalPersistenceError,
  LocalPilotChildGrowthJournalProfileRequiredError,
  LocalPilotChildGrowthJournalValidationError,
  LocalPilotChildGrowthJournalVersionConflictError,
  PgLocalPilotChildGrowthJournalRepository,
  type CreateLocalPilotChildGrowthJournalInput,
  type DeleteLocalPilotChildGrowthJournalInput,
  type GetActiveExactLocalPilotChildGrowthJournalInput,
  type GetLocalPilotChildGrowthJournalInput,
  type ListLocalPilotChildGrowthJournalsInput,
  type LocalPilotChildGrowthJournal,
  type LocalPilotChildGrowthJournalAssistantContext,
  type LocalPilotChildGrowthJournalAssistantEntry,
  type LocalPilotChildGrowthJournalAssistantFilter,
  type LocalPilotChildGrowthJournalData,
  type LocalPilotChildGrowthJournalLifecycleInput,
  type LocalPilotChildGrowthJournalPage,
  type LocalPilotChildGrowthJournalStatus,
  type PgLocalPilotChildGrowthJournalRepositoryOptions,
  type ReadLocalPilotChildGrowthJournalAssistantContextInput,
  type UpdateLocalPilotChildGrowthJournalInput,
} from './local-pilot-child-growth-journals.js';

export {
  LOCAL_PILOT_REVIEW_ACTIONS,
  LOCAL_PILOT_REVIEW_PAGE_LIMIT_MAX,
  LOCAL_PILOT_REVIEW_RECONCILE_CANDIDATE_LIMIT,
  LOCAL_PILOT_REVIEW_REQUIRED_ROLES,
  LOCAL_PILOT_REVIEW_STATUSES,
  LOCAL_PILOT_REVIEW_SUBJECT_KINDS,
  LocalPilotReviewWorkItemAuthorityError,
  LocalPilotReviewWorkItemNotFoundError,
  LocalPilotReviewWorkItemPersistenceError,
  LocalPilotReviewWorkItemValidationError,
  PgLocalPilotReviewWorkItemRepository,
  type ClaimLocalPilotReviewSnapshotInput,
  type ClaimLocalPilotReviewSnapshotResult,
  type ListLocalPilotReviewWorkItemsInput,
  type LocalPilotReviewAction,
  type LocalPilotReviewCandidate,
  type LocalPilotReviewRequiredRole,
  type LocalPilotReviewStatus,
  type LocalPilotReviewSubjectKind,
  type LocalPilotReviewWorkItem,
  type LocalPilotReviewWorkItemPage,
  type MarkLocalPilotReviewWorkItemReadInput,
  type PgLocalPilotReviewWorkItemRepositoryOptions,
  type ReconcileLocalPilotReviewWorkItemsInput,
  type ReconcileLocalPilotReviewWorkItemsResult,
} from './local-pilot-review-work-items.js';

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
}

/** Minimal transaction boundary used by repositories and idempotent consumers. */
export interface TransactionPort {
  withTransaction<T>(
    operation: (client: Queryable) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
}

export type HouseholdTransactionOptions = Readonly<{
  signal?: AbortSignal;
}>;

export type PrincipalTransactionScope = Readonly<{
  householdId: string;
  memberId: string;
}>;

export type PrincipalTransactionOptions = Readonly<{
  signal?: AbortSignal;
}>;

export class InvalidHouseholdTransactionScopeError extends Error {
  readonly code = 'HOUSEHOLD_TRANSACTION_SCOPE_INVALID';

  constructor() {
    super('Household transaction scope must be a canonical lowercase UUIDv7');
    this.name = 'InvalidHouseholdTransactionScopeError';
  }
}

export class InvalidMemberTransactionScopeError extends Error {
  readonly code = 'MEMBER_TRANSACTION_SCOPE_INVALID';

  constructor() {
    super('Member transaction scope must be a canonical lowercase UUIDv7');
    this.name = 'InvalidMemberTransactionScopeError';
  }
}

export class DatabaseTransactionCapabilityClosedError extends Error {
  readonly code = 'DATABASE_TRANSACTION_CAPABILITY_CLOSED';

  constructor() {
    super('Database transaction capability is closed');
    this.name = 'DatabaseTransactionCapabilityClosedError';
  }
}

export class DatabaseTransactionOperationIncompleteError extends Error {
  readonly code = 'DATABASE_TRANSACTION_OPERATION_INCOMPLETE';

  constructor() {
    super('Database transaction operation did not settle before callback completion');
    this.name = 'DatabaseTransactionOperationIncompleteError';
  }
}

export class DatabaseTransactionQueryFailedError extends Error {
  readonly code = 'DATABASE_TRANSACTION_QUERY_FAILED';

  constructor() {
    super('Database transaction contains a failed query');
    this.name = 'DatabaseTransactionQueryFailedError';
  }
}

export class DatabaseTransactionCommitOutcomeError extends Error {
  readonly code = 'DATABASE_TRANSACTION_COMMIT_OUTCOME_INVALID';

  constructor() {
    super('Database transaction did not return a committed outcome');
    this.name = 'DatabaseTransactionCommitOutcomeError';
  }
}

/**
 * Transaction boundary for work whose authoritative household is already known.
 * Implementations must establish the transaction-local database scope before
 * invoking the callback.
 */
export interface HouseholdTransactionPort {
  withHouseholdTransaction<T>(
    householdId: string,
    operation: (client: Queryable) => Promise<T>,
    options?: HouseholdTransactionOptions,
  ): Promise<T>;
}

/**
 * Context propagation for a principal already authenticated by the caller.
 * Implementations must establish both transaction-local database settings
 * before invoking the callback. This port does not authenticate, authorize,
 * or prove current household/membership authority.
 */
export interface PrincipalTransactionPort {
  withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
    options?: PrincipalTransactionOptions,
  ): Promise<T>;
}

/** A principal transaction port whose physical connection is never reused. */
export interface IsolatedPrincipalTransactionPort extends PrincipalTransactionPort {
  readonly connectionDisposition: 'destroy';
}

const TRANSACTION_CLEANUP_TIMEOUT_MS = 5_000;
const ABORTED_CONNECTION_ERROR = 'Database transaction connection was aborted';
const ONE_SHOT_CONNECTION_ERROR = 'Database transaction connection is one-shot';

export async function withTransaction<T>(
  pool: Pool,
  operation: (client: Queryable) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return withTransactionUsingConnectionDisposition(pool, operation, signal, 'reuse');
}

async function withTransactionUsingConnectionDisposition<T>(
  pool: Pool,
  operation: (client: Queryable) => Promise<T>,
  signal: AbortSignal | undefined,
  connectionDisposition: 'reuse' | 'destroy',
): Promise<T> {
  const cancellation = new TransactionCancellation(pool, signal);
  let client: PoolClient;
  try {
    cancellation.throwIfAborted();
    const connecting = pool.connect();
    try {
      client = await cancellation.race(connecting);
    } catch (error) {
      if (cancellation.aborted) {
        void connecting.then(
          (lateClient) => {
            try {
              lateClient.release(new Error(ABORTED_CONNECTION_ERROR));
            } catch {
              // The caller has already observed cancellation. Avoid an
              // unhandled rejection if an invalid pool implementation hands
              // out an already-released client.
            }
          },
          () => undefined,
        );
      }
      throw error;
    }
  } catch (error) {
    cancellation.dispose();
    throw error;
  }

  return await finishAcquiredTransaction(client, operation, cancellation, connectionDisposition);
}

async function finishAcquiredTransaction<T>(
  client: PoolClient,
  operation: (client: Queryable) => Promise<T>,
  cancellation: TransactionCancellation,
  connectionDisposition: 'reuse' | 'destroy',
): Promise<T> {
  cancellation.attach(client);
  let releaseError: Error | undefined;
  try {
    try {
      await cancellation.query(client, 'BEGIN');
    } catch (error) {
      if (cancellation.isolated) {
        releaseError = new Error(ABORTED_CONNECTION_ERROR);
        const isolationFailure = await cancellation.waitForIsolation();
        if (isolationFailure !== undefined) {
          throw new AggregateError(
            [cancellation.reason, isolationFailure],
            'Database transaction abort and connection cleanup both failed',
          );
        }
        throw cancellation.reason;
      }
      if (cancellation.aborted) throw cancellation.reason;
      releaseError = connectionFailure(error);
      throw error;
    }

    try {
      cancellation.throwIfAborted();
      const transaction = cancellation.queryable(client);
      let result: T;
      try {
        result = await cancellation.race(Promise.resolve().then(() => operation(transaction)));
      } finally {
        // The queryable is a transaction-scoped capability, not a reusable
        // PoolClient proxy. Close it before COMMIT/ROLLBACK or releasing the
        // underlying client so an escaped reference cannot observe a later
        // tenant transaction on the same pooled connection.
        cancellation.closeQueryable();
      }
      cancellation.assertReadyToCommit();
      // This is the last cancellation point. Once COMMIT is synchronously
      // entered, its PostgreSQL result owns the transaction outcome; a later
      // AbortSignal must not tear down an in-flight commit.
      cancellation.beginCommit();
      const commitResult = await client.query('COMMIT');
      if (commitResult.command !== 'COMMIT') {
        const commitOutcomeError = new DatabaseTransactionCommitOutcomeError();
        cancellation.isolate(commitOutcomeError);
        throw commitOutcomeError;
      }
      return result;
    } catch (transactionError) {
      const effectiveError =
        cancellation.aborted && !cancellation.commitStarted
          ? cancellation.reason
          : transactionError;
      // COMMIT invocation is the transaction outcome linearization point. If
      // its command fails or its response is lost, PostgreSQL may already have
      // committed. Never issue ROLLBACK or reuse that connection: destroy it
      // and preserve the indeterminate outcome for the caller.
      if (cancellation.commitStarted && !cancellation.isolated) {
        cancellation.isolate(connectionFailure(transactionError));
      }
      if (cancellation.isolated) {
        releaseError = new Error(ABORTED_CONNECTION_ERROR);
        const isolationFailure = await cancellation.waitForIsolation();
        if (isolationFailure !== undefined) {
          throw new AggregateError(
            [effectiveError, isolationFailure],
            'Database transaction abort and connection cleanup both failed',
          );
        }
        throw effectiveError;
      }

      try {
        await rollbackWithinDeadline(client, cancellation);
      } catch (rollbackError) {
        releaseError = connectionFailure(rollbackError);
        cancellation.isolate(releaseError);
        await cancellation.waitForIsolation();
        throw new AggregateError(
          [effectiveError, rollbackError],
          'Database transaction and rollback both failed',
        );
      }
      throw effectiveError;
    }
  } finally {
    cancellation.dispose();
    // pg-pool removes rather than reuses a client when release receives an
    // error. This is mandatory after BEGIN/ROLLBACK failure because transaction
    // state is unknown and must never return to the shared pool.
    if (!cancellation.released) {
      client.release(
        releaseError ??
          (connectionDisposition === 'destroy' ? new Error(ONE_SHOT_CONNECTION_ERROR) : undefined),
      );
    }
  }
}

/**
 * Runs one household-scoped transaction without changing the legacy
 * `withTransaction` cancellation contract. `set_config(..., true)` is local to
 * the PostgreSQL transaction and is always executed before caller SQL.
 */
export async function withHouseholdTransaction<T>(
  pool: Pool,
  householdId: string,
  operation: (client: Queryable) => Promise<T>,
  options: HouseholdTransactionOptions = {},
): Promise<T> {
  const scope = validatedHouseholdTransactionScope(householdId);
  return withTransaction(
    pool,
    async (transaction) => {
      await setHouseholdScopeInTransaction(transaction, scope);
      // The scope query may settle in the same turn as cancellation. Recheck
      // before invoking tenant business code so a losing Promise.race branch
      // cannot start the callback after the transaction has been isolated.
      options.signal?.throwIfAborted();
      return operation(transaction);
    },
    options.signal,
  );
}

/**
 * Propagates one caller-authenticated principal. Both settings are validated
 * before pool acquisition and are transaction-local, so commit and rollback
 * clear them before the connection can be reused. A business repository must
 * lock and revalidate its command-specific authority as its first callback
 * step; the settings themselves are not authentication or authorization.
 */
export async function withPrincipalTransaction<T>(
  pool: Pool,
  principal: PrincipalTransactionScope,
  operation: (client: Queryable) => Promise<T>,
  options: PrincipalTransactionOptions = {},
): Promise<T> {
  return withPrincipalTransactionUsingConnectionDisposition(
    pool,
    principal,
    operation,
    options,
    'reuse',
  );
}

async function withPrincipalTransactionUsingConnectionDisposition<T>(
  pool: Pool,
  principal: PrincipalTransactionScope,
  operation: (client: Queryable) => Promise<T>,
  options: PrincipalTransactionOptions,
  connectionDisposition: 'reuse' | 'destroy',
): Promise<T> {
  const scope = validatedPrincipalTransactionScope(principal);
  return withTransactionUsingConnectionDisposition(
    pool,
    scopedOperation(scope, operation, options),
    options.signal,
    connectionDisposition,
  );
}

function scopedOperation<T>(
  scope: PrincipalTransactionScope,
  operation: (client: Queryable) => Promise<T>,
  options: PrincipalTransactionOptions,
) {
  return async (transaction: Queryable): Promise<T> => {
    await setHouseholdScopeInTransaction(transaction, scope.householdId);
    await transaction.query(`SELECT set_config('app.member_id', $1, true)`, [scope.memberId]);
    options.signal?.throwIfAborted();
    return operation(transaction);
  };
}

/** Consumes this already locked, one-shot physical session, even when the operation fails. */
export function finishLockedPrincipalTransaction<T>(
  pool: Pool,
  client: PoolClient,
  scope: PrincipalTransactionScope,
  operation: (tx: Queryable) => Promise<T>,
  options: PrincipalTransactionOptions,
): Promise<T> {
  let valid: PrincipalTransactionScope;
  try {
    valid = validatedPrincipalTransactionScope(scope);
  } catch (error) {
    client.release(true);
    throw error;
  }
  return finishAcquiredTransaction(
    client,
    scopedOperation(valid, operation, options),
    new TransactionCancellation(pool, options.signal),
    'destroy',
  );
}

/**
 * Uses the same principal-scope semantics as `withPrincipalTransaction` but
 * destroys the physical connection after commit or rollback. This is intended
 * for boundaries that cannot safely prove post-transaction session cleanup.
 */
export async function withIsolatedPrincipalTransaction<T>(
  pool: Pool,
  principal: PrincipalTransactionScope,
  operation: (client: Queryable) => Promise<T>,
  options: PrincipalTransactionOptions = {},
): Promise<T> {
  return withPrincipalTransactionUsingConnectionDisposition(
    pool,
    principal,
    operation,
    options,
    'destroy',
  );
}

/**
 * Establishes a household scope after a trusted service-only locator has
 * resolved the authoritative household inside the same transaction. Callers
 * must re-read and lock the tenant row after this call; locator output alone is
 * never an authorization decision.
 */
export async function setHouseholdScopeInTransaction(
  transaction: Queryable,
  householdId: string,
): Promise<string> {
  const scope = validatedHouseholdTransactionScope(householdId);
  await transaction.query(`SELECT set_config('app.household_id', $1, true)`, [scope]);
  return scope;
}

function validatedHouseholdTransactionScope(householdId: string): string {
  if (typeof householdId !== 'string' || !OPAQUE_ID_PATTERN.test(householdId)) {
    throw new InvalidHouseholdTransactionScopeError();
  }
  return householdId;
}

function validatedPrincipalTransactionScope(
  principal: PrincipalTransactionScope,
): PrincipalTransactionScope {
  const householdId = validatedHouseholdTransactionScope(principal?.householdId);
  const memberId = principal?.memberId;
  if (typeof memberId !== 'string' || !OPAQUE_ID_PATTERN.test(memberId)) {
    throw new InvalidMemberTransactionScopeError();
  }
  return Object.freeze({ householdId, memberId });
}

type AbortOutcome = Readonly<{ kind: 'aborted' }>;

class TransactionCancellation {
  readonly #pool: Pool;
  readonly #signal: AbortSignal | undefined;
  readonly #abortOutcome: Promise<AbortOutcome>;
  readonly #resolveAbort: (() => void) | undefined;
  #client: PoolClient | undefined;
  #activeQueries = 0;
  #aborted = false;
  #reason: unknown;
  #acceptAbort = true;
  #commitStarted = false;
  #released = false;
  #queryableOpen = false;
  #businessQueryFailed = false;
  #isolation: Promise<Error | undefined> | undefined;

  constructor(pool: Pool, signal: AbortSignal | undefined) {
    this.#pool = pool;
    this.#signal = signal;
    let resolveAbort: (() => void) | undefined;
    this.#abortOutcome = new Promise((resolve) => {
      resolveAbort = () => resolve({ kind: 'aborted' });
    });
    this.#resolveAbort = resolveAbort;
    signal?.addEventListener('abort', this.#onAbort, { once: true });
    if (signal?.aborted === true) this.#onAbort();
  }

  get aborted(): boolean {
    return this.#aborted;
  }

  get reason(): unknown {
    return this.#reason;
  }

  get isolated(): boolean {
    return this.#isolation !== undefined;
  }

  get commitStarted(): boolean {
    return this.#commitStarted;
  }

  get released(): boolean {
    return this.#released;
  }

  attach(client: PoolClient): void {
    this.#client = client;
  }

  queryable(client: PoolClient): Queryable {
    this.#queryableOpen = true;
    return Object.freeze({
      query: <R extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: readonly unknown[],
      ): Promise<QueryResult<R>> => {
        const execution = this.#queryableOpen
          ? this.query<R>(client, text, values)
          : Promise.reject(new DatabaseTransactionCapabilityClosedError());
        // A caller may accidentally discard the transaction query Promise. Keep
        // the original rejecting Promise as the public result so awaited calls
        // preserve exact semantics, while attaching an internal observer so the
        // fail-closed incomplete-transaction path cannot also terminate Node via
        // an unhandled rejection.
        void execution.catch(() => undefined);
        return execution;
      },
    });
  }

  closeQueryable(): void {
    this.#queryableOpen = false;
  }

  assertReadyToCommit(): void {
    if (this.#activeQueries > 0) {
      const error = new DatabaseTransactionOperationIncompleteError();
      this.isolate(error);
      throw error;
    }
    if (this.#businessQueryFailed) throw new DatabaseTransactionQueryFailedError();
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    client: PoolClient,
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.throwIfAborted();
    this.#activeQueries += 1;
    let query: Promise<QueryResult<R>>;
    try {
      query = client.query<R>(text, values as unknown[] | undefined);
    } catch (error) {
      this.#activeQueries -= 1;
      this.#recordBusinessQueryFailure();
      if (this.#aborted) throw this.#reason;
      throw error;
    }
    try {
      return await this.race(query);
    } catch (error) {
      this.#recordBusinessQueryFailure();
      throw error;
    } finally {
      this.#activeQueries -= 1;
    }
  }

  #recordBusinessQueryFailure(): void {
    if (this.#queryableOpen) this.#businessQueryFailed = true;
  }

  async race<T>(operation: Promise<T>): Promise<T> {
    this.throwIfAborted();
    const outcome = await Promise.race([
      operation.then(
        (value) => ({ kind: 'resolved' as const, value }),
        (error: unknown) => ({ kind: 'rejected' as const, error }),
      ),
      this.#abortOutcome,
    ]);
    if (outcome.kind === 'aborted') throw this.#reason;
    if (outcome.kind === 'rejected') throw outcome.error;
    return outcome.value;
  }

  throwIfAborted(): void {
    if (this.#acceptAbort && this.#signal?.aborted === true && !this.#aborted) {
      this.#onAbort();
    }
    if (this.#aborted) throw this.#reason;
  }

  beginCommit(): void {
    this.throwIfAborted();
    this.#commitStarted = true;
    this.#acceptAbort = false;
    this.#signal?.removeEventListener('abort', this.#onAbort);
  }

  isolate(reason: Error = new Error(ABORTED_CONNECTION_ERROR)): void {
    if (this.#isolation !== undefined) return;
    const client = this.#client;
    if (client === undefined) return;
    // PoolClient.release(error) is node-postgres' public destruction API.
    // Listening before release lets us bound cleanup without reaching into
    // Client.connection, Pool._remove, or the undocumented cancel method.
    this.#released = true;
    this.#isolation = releaseAndWaitForRemoval(this.#pool, client, reason);
  }

  async waitForIsolation(): Promise<Error | undefined> {
    return this.#isolation === undefined ? undefined : await this.#isolation;
  }

  dispose(): void {
    this.closeQueryable();
    this.#acceptAbort = false;
    this.#signal?.removeEventListener('abort', this.#onAbort);
  }

  readonly #onAbort = (): void => {
    if (!this.#acceptAbort || this.#aborted) return;
    this.#aborted = true;
    this.#reason = this.#signal?.reason;
    this.#resolveAbort?.();
    if (this.#activeQueries > 0) this.isolate();
  };
}

async function rollbackWithinDeadline(
  client: PoolClient,
  cancellation: TransactionCancellation,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Database transaction rollback timed out'));
    }, TRANSACTION_CLEANUP_TIMEOUT_MS);
    timer.unref();
  });
  try {
    const rollback = cancellation.aborted
      ? client.query('ROLLBACK')
      : cancellation.query(client, 'ROLLBACK');
    await Promise.race([rollback, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function releaseAndWaitForRemoval(
  pool: Pool,
  client: PoolClient,
  reason: Error,
): Promise<Error | undefined> {
  let markRemoved: (() => void) | undefined;
  const removed = new Promise<void>((resolve) => {
    markRemoved = resolve;
  });
  const onRemove = (removedClient: unknown): void => {
    if (removedClient === client) markRemoved?.();
  };
  pool.on('remove', onRemove);
  try {
    client.release(reason);
  } catch (error) {
    pool.removeListener('remove', onRemove);
    return Promise.resolve(connectionFailure(error));
  }

  return settlePoolRemoval(removed).finally(() => {
    pool.removeListener('remove', onRemove);
  });
}

async function settlePoolRemoval(removed: Promise<void>): Promise<Error | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Error>((resolve) => {
    timer = setTimeout(
      () => resolve(new Error('Database transaction connection cleanup timed out')),
      TRANSACTION_CLEANUP_TIMEOUT_MS,
    );
    timer.unref();
  });
  try {
    return await Promise.race([removed.then(() => undefined), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function connectionFailure(error: unknown): Error {
  return error instanceof Error ? error : new Error('Database connection state is invalid');
}

export class PgTransactionPort
  implements TransactionPort, HouseholdTransactionPort, PrincipalTransactionPort
{
  constructor(private readonly pool: Pool) {}

  async withTransaction<T>(
    operation: (client: Queryable) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    return withTransaction(this.pool, operation, signal);
  }

  async withHouseholdTransaction<T>(
    householdId: string,
    operation: (client: Queryable) => Promise<T>,
    options: HouseholdTransactionOptions = {},
  ): Promise<T> {
    return withHouseholdTransaction(this.pool, householdId, operation, options);
  }

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
    options: PrincipalTransactionOptions = {},
  ): Promise<T> {
    return withPrincipalTransaction(this.pool, scope, operation, options);
  }
}

export class PgIsolatedPrincipalTransactionPort implements IsolatedPrincipalTransactionPort {
  readonly connectionDisposition = 'destroy' as const;

  constructor(private readonly pool: Pool) {}

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
    options: PrincipalTransactionOptions = {},
  ): Promise<T> {
    return withIsolatedPrincipalTransaction(this.pool, scope, operation, options);
  }
}

export function createPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    // Application transactions must remain shorter than queue leases. These
    // server/driver bounds prevent an AbortSignal-ignorant query from keeping a
    // transaction and worker attempt alive indefinitely.
    statement_timeout: 30_000,
    query_timeout: 35_000,
    idle_in_transaction_session_timeout: 45_000,
  });
}

export * from './node-field-protector.js';
export * from './field-protection.js';
export * from './sql-migrations.js';
export * from './local-pilot-database.js';
export * from './local-pilot-deletion.js';
export * from './local-pilot-proofs.js';
export * from './local-pilot-turns.js';
export {
  LocalPilotConversationBusyError,
  LocalPilotConversationCapacityError,
  type LocalPilotConversationExecutionInput,
} from './local-pilot-conversation-execution.js';
export * from './local-pilot-runtime.js';

export {
  LocalPilotPrivateReviewError,
  type PrivateReviewInput,
} from './local-pilot-private-review.js';
