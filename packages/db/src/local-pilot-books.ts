import { MissingFieldProtectorError, type FieldProtector } from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { createFamilyRecordAuthorityGuard } from './local-pilot-family-record-authority.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';
import {
  decodeCursor,
  decodeEventCursor,
  exactRecord,
  nullableDate,
  nullableHttpsUrl,
  nullableInteger,
  nullableText,
  normalizedStringArray,
  normalizedText,
  pageRows,
  pageEventRows,
  postgresErrorCode,
  protectPayload,
  protectVersionedPayload,
  requireOccurredOnWithinConfirmedProfile,
  revealPayload,
  revealVersionedPayload,
  strictRepositoryOptions,
  validDate,
  validExpectedVersion,
  validIdempotencyKey,
  validInteger,
  validLimit,
  validOpaqueId,
  validPrincipal,
  validProtectedRow,
  type ProtectedRow,
  type ResourceErrors,
  type ValidProtectedRow,
} from './local-pilot-child-resource-support.js';
import {
  compatibleHoldingRecord,
  defaultHoldingFields,
  LOCAL_PILOT_HOLDING_FIELD_KEYS,
  normalizeHoldingFields,
  normalizeHoldingStatus,
  normalizeResourceDuplicateConfirmation,
  normalizedResourceIdentityText,
  normalizedResourceSearchText,
  normalizeResourceQuery,
  resourceDuplicateConfirmation,
  type LocalPilotDuplicateMatchReason,
  type LocalPilotDuplicateMatchStrength,
  type LocalPilotHoldingFields,
  type LocalPilotHoldingStatus,
} from './local-pilot-resource-holdings.js';
import type { LocalPilotCatalogSource, LocalPilotFieldSource } from './local-pilot-toys.js';

const BOOK_SCHEMA_ID_V1 = 'child-book/v1';
const BOOK_SCHEMA_ID_V2 = 'child-book/v2';
const GOAL_SCHEMA_ID = 'child-book-goal/v1';
const EVENT_SCHEMA_ID = 'child-book-reading-event/v1';
const BOOK_PURPOSE = 'local-pilot-child-book:v1';
const GOAL_PURPOSE = 'local-pilot-child-book-goal:v1';
const EVENT_PURPOSE = 'local-pilot-child-book-reading-event:v1';
const MAX_VERSION = 2_147_483_647;
const ASSISTANT_CONTEXT_MAX_TERMS = 8;
const ASSISTANT_CONTEXT_TERM_MAX_BYTES = 160;
const ASSISTANT_CONTEXT_NOTE_MAX_CHARACTERS = 300;
const BOOK_LEGACY_FIELD_KEYS = Object.freeze([
  'acquiredOn',
  'acquisitionMethod',
  'authors',
  'binding',
  'bookType',
  'catalogSource',
  'coverUrl',
  'description',
  'edition',
  'fieldSources',
  'illustrators',
  'isbn10',
  'isbn13',
  'language',
  'notes',
  'pageCount',
  'publishedOn',
  'publisher',
  'recommendedAge',
  'series',
  'subjects',
  'subtitle',
  'tags',
  'title',
  'translators',
  'volumeNumber',
] as const);

export const LOCAL_PILOT_BOOK_MAX_RETAINED = 512;
export const LOCAL_PILOT_BOOK_MAX_GOALS = 32;
export const LOCAL_PILOT_BOOK_MAX_READING_EVENTS = 5_000;
export const LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES = 5;
export const LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_EVENTS = 5;
export const LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_GOALS = 8;
export const LOCAL_PILOT_BOOK_READING_MODES = Object.freeze([
  'co_reading',
  'listening',
  'independent_browsing',
  'independent_reading',
  'discussion',
] as const);
export const LOCAL_PILOT_BOOK_OBSERVATION_STAGES = Object.freeze([
  'introduced',
  'exploring',
  'completed_with_support',
  'completed_independently',
  'repeated_independently',
] as const);
export const LOCAL_PILOT_BOOK_COMPREHENSION_SIGNALS = Object.freeze([
  'recognition',
  'recall',
  'retell',
  'explanation',
  'connection_application',
] as const);

export type LocalPilotBookStatus = 'active' | 'archived';
export type LocalPilotBookReadingMode = (typeof LOCAL_PILOT_BOOK_READING_MODES)[number];
export type LocalPilotBookObservationStage = (typeof LOCAL_PILOT_BOOK_OBSERVATION_STAGES)[number];
export type LocalPilotBookComprehensionSignal =
  (typeof LOCAL_PILOT_BOOK_COMPREHENSION_SIGNALS)[number];

type LocalPilotBookLegacyData = Readonly<{
  title: string;
  subtitle: string | null;
  authors: readonly string[];
  translators: readonly string[];
  illustrators: readonly string[];
  publisher: string | null;
  publishedOn: string | null;
  edition: string | null;
  binding: string | null;
  pageCount: number | null;
  language: string;
  isbn10: string | null;
  isbn13: string | null;
  series: string | null;
  volumeNumber: string | null;
  subjects: readonly string[];
  bookType: string | null;
  recommendedAge: Readonly<{ minimumMonths: number | null; maximumMonths: number | null }>;
  description: string | null;
  coverUrl: string | null;
  acquiredOn: string | null;
  acquisitionMethod: string | null;
  tags: readonly string[];
  notes: string | null;
  catalogSource: LocalPilotCatalogSource | null;
  fieldSources: readonly LocalPilotFieldSource[];
}>;

/** Backward-compatible write shape. Holdings fields are optional for v1 callers. */
export type LocalPilotBookData = LocalPilotBookLegacyData & Partial<LocalPilotHoldingFields>;
/** Canonical v2 shape returned by the repository. */
export type LocalPilotBookPayload = LocalPilotBookLegacyData & LocalPilotHoldingFields;
export type LocalPilotBookMutationData = LocalPilotBookData;

export type LocalPilotBookDuplicateMatch = Readonly<{
  bookId: string;
  version: number;
  status: LocalPilotBookStatus;
  holdingStatus: LocalPilotHoldingStatus;
  strength: LocalPilotDuplicateMatchStrength;
  reason: LocalPilotDuplicateMatchReason;
  title: string;
  updatedAt: string;
}>;

export type LocalPilotBookPreflight = Readonly<{
  existingAttempt?: LocalPilotBook;
  matches: readonly LocalPilotBookDuplicateMatch[];
  duplicateConfirmation?: string;
}>;

export type LocalPilotBook = Readonly<{
  bookId: string;
  version: number;
  status: LocalPilotBookStatus;
  book: LocalPilotBookPayload;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
}>;

export type LocalPilotBookGoalData = Readonly<{
  type: 'reading' | 'comprehension';
  title: string;
  successCriteria: string | null;
  sortOrder: number;
}>;
export type LocalPilotBookGoal = Readonly<{
  goalId: string;
  bookId: string;
  version: number;
  status: 'active' | 'retired';
  goal: LocalPilotBookGoalData;
  createdAt: string;
  updatedAt: string;
  retiredAt?: string;
}>;

export type LocalPilotBookReadingEventData = Readonly<{
  occurredOn: string;
  goalId: string | null;
  readingMode: LocalPilotBookReadingMode;
  observationStage: LocalPilotBookObservationStage;
  comprehensionSignals: readonly LocalPilotBookComprehensionSignal[];
  notes: string | null;
}>;
export type LocalPilotBookReadingEvent = Readonly<{
  eventId: string;
  bookId: string;
  version: number;
  event: LocalPilotBookReadingEventData;
  createdAt: string;
  updatedAt: string;
}>;

export type LocalPilotBookDetail = LocalPilotBook &
  Readonly<{ goals: readonly LocalPilotBookGoal[] }>;
export type LocalPilotBookPage = Readonly<{
  items: readonly LocalPilotBook[];
  nextCursor?: string;
}>;
export type LocalPilotBookReadingEventPage = Readonly<{
  items: readonly LocalPilotBookReadingEvent[];
  nextCursor?: string;
}>;

export type LocalPilotBookAssistantContextSelector =
  'specific' | 'recent' | 'comprehension' | 'inventory';
export type ReadLocalPilotBookAssistantContextInput = Readonly<{
  principal: PrincipalTransactionScope;
  selector: LocalPilotBookAssistantContextSelector;
  /** Code-owned, bounded identity terms. Empty when an exact resource is selected. */
  terms: readonly string[];
  /** Exact UI-selected target, including the version the user actually selected. */
  target?: Readonly<{ resourceId: string; version: number }>;
}>;
export type LocalPilotBookAssistantResource = Readonly<{
  bookId: string;
  version: number;
  title: string;
  authors: readonly string[];
  updatedAt: string;
}>;
export type LocalPilotBookAssistantReadingEvent = Readonly<{
  eventId: string;
  bookId: string;
  version: number;
  occurredOn: string;
  goalId: string | null;
  readingMode: LocalPilotBookReadingMode;
  observationStage: LocalPilotBookObservationStage;
  comprehensionSignals: readonly LocalPilotBookComprehensionSignal[];
  notes: string | null;
  updatedAt: string;
}>;
export type LocalPilotBookAssistantGoal = Readonly<{
  goalId: string;
  bookId: string;
  version: number;
  status: 'active' | 'retired';
  type: LocalPilotBookGoalData['type'];
  title: string;
  successCriteria: string | null;
  sortOrder: number;
  updatedAt: string;
}>;
export type LocalPilotBookAssistantContext = Readonly<{
  selector: LocalPilotBookAssistantContextSelector;
  resources: readonly LocalPilotBookAssistantResource[];
  events: readonly LocalPilotBookAssistantReadingEvent[];
  goals: readonly LocalPilotBookAssistantGoal[];
}>;

export type ListLocalPilotBooksInput = Readonly<{
  principal: PrincipalTransactionScope;
  status?: LocalPilotBookStatus;
  holdingStatus?: LocalPilotHoldingStatus;
  query?: string;
  cursor?: string;
  limit?: number;
}>;
export type GetLocalPilotBookInput = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
}>;
export type CreateLocalPilotBookInput = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  idempotencyKey: string;
  book: LocalPilotBookMutationData;
  createAnyway?: true;
  duplicateConfirmation?: string;
}>;
export type UpdateLocalPilotBookInput = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  expectedVersion: number;
  book: LocalPilotBookMutationData;
}>;
export type PreflightLocalPilotBookInput = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  book: LocalPilotBookMutationData;
}>;
export type LocalPilotBookLifecycleInput = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  expectedVersion: number;
}>;
export type DeleteLocalPilotBookInput = LocalPilotBookLifecycleInput &
  Readonly<{ confirmCascade: true }>;
export type ListLocalPilotBookNestedInput = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
}>;
export type ListLocalPilotBookReadingEventsInput = ListLocalPilotBookNestedInput &
  Readonly<{ cursor?: string; limit?: number }>;

type NestedCreateInput<T, K extends string> = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  idempotencyKey: string;
  data: T;
}> &
  Readonly<Record<K, string>>;
type NestedUpdateInput<T, K extends string> = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  expectedVersion: number;
  data: T;
}> &
  Readonly<Record<K, string>>;
type NestedLifecycleInput<K extends string> = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  expectedVersion: number;
}> &
  Readonly<Record<K, string>>;

export type CreateLocalPilotBookGoalInput = NestedCreateInput<LocalPilotBookGoalData, 'goalId'>;
export type UpdateLocalPilotBookGoalInput = NestedUpdateInput<LocalPilotBookGoalData, 'goalId'>;
export type LocalPilotBookGoalLifecycleInput = NestedLifecycleInput<'goalId'>;
export type CreateLocalPilotBookReadingEventInput = NestedCreateInput<
  LocalPilotBookReadingEventData,
  'eventId'
>;
export type UpdateLocalPilotBookReadingEventInput = NestedUpdateInput<
  LocalPilotBookReadingEventData,
  'eventId'
>;
export type LocalPilotBookReadingEventLifecycleInput = NestedLifecycleInput<'eventId'>;

export type PgLocalPilotBookRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
}>;

export class LocalPilotBookValidationError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_INVALID';
  constructor() {
    super('Local pilot book input is invalid');
    this.name = 'LocalPilotBookValidationError';
  }
}
export class LocalPilotBookAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_AUTHORITY_UNAVAILABLE';
  constructor() {
    super('Local pilot book authority is unavailable');
    this.name = 'LocalPilotBookAuthorityError';
  }
}
export class LocalPilotBookNotFoundError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_NOT_FOUND';
  constructor() {
    super('Local pilot book record was not found');
    this.name = 'LocalPilotBookNotFoundError';
  }
}
export class LocalPilotBookVersionConflictError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_VERSION_CONFLICT';
  constructor() {
    super('Local pilot book version conflicts with current state');
    this.name = 'LocalPilotBookVersionConflictError';
  }
}
export class LocalPilotBookDuplicateConfirmationError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_DUPLICATE_CONFIRMATION_REQUIRED';
  constructor() {
    super('Local pilot book duplicate confirmation is required');
    this.name = 'LocalPilotBookDuplicateConfirmationError';
  }
}
export class LocalPilotBookCapacityError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_CAPACITY_REACHED';
  constructor() {
    super('Local pilot book capacity has been reached');
    this.name = 'LocalPilotBookCapacityError';
  }
}
export class LocalPilotBookReferencedError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_RECORD_REFERENCED';
  constructor() {
    super('Local pilot book goal is referenced by an event');
    this.name = 'LocalPilotBookReferencedError';
  }
}
export class LocalPilotBookProfileRequiredError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_PROFILE_REQUIRED';
  constructor() {
    super('A confirmed child profile is required for book events');
    this.name = 'LocalPilotBookProfileRequiredError';
  }
}
export class LocalPilotBookPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_BOOK_PERSISTENCE_FAILED';
  constructor() {
    super('Local pilot book persistence failed');
    this.name = 'LocalPilotBookPersistenceError';
  }
}

const requireAuthority = createFamilyRecordAuthorityGuard(
  LocalPilotBookAuthorityError,
  LocalPilotBookPersistenceError,
);

const ERRORS: ResourceErrors = Object.freeze({
  persistence: () => new LocalPilotBookPersistenceError(),
  profileRequired: () => new LocalPilotBookProfileRequiredError(),
  validation: () => new LocalPilotBookValidationError(),
});

type NestedConfig<T> = Readonly<{
  editAction: 'child_resource:edit' | 'activity_event:edit';
  deleteAction: 'child_resource:delete' | 'activity_event:delete';
  table: string;
  idName: string;
  schemaId: string;
  purpose: string;
  normalize: (value: unknown) => T;
  status: boolean;
  maximum: number;
}>;
const GOAL_CONFIG: NestedConfig<LocalPilotBookGoalData> = Object.freeze({
  editAction: 'child_resource:edit',
  deleteAction: 'child_resource:delete',
  table: 'local_pilot_child_book_goals',
  idName: 'goalId',
  schemaId: GOAL_SCHEMA_ID,
  purpose: GOAL_PURPOSE,
  normalize: normalizeGoal,
  status: true,
  maximum: LOCAL_PILOT_BOOK_MAX_GOALS,
});
const EVENT_CONFIG: NestedConfig<LocalPilotBookReadingEventData> = Object.freeze({
  editAction: 'activity_event:edit',
  deleteAction: 'activity_event:delete',
  table: 'local_pilot_child_book_reading_events',
  idName: 'eventId',
  schemaId: EVENT_SCHEMA_ID,
  purpose: EVENT_PURPOSE,
  normalize: normalizeReadingEvent,
  status: false,
  maximum: LOCAL_PILOT_BOOK_MAX_READING_EVENTS,
});

/** Household-scoped encrypted concrete book editions, goals, and dated reading events. */
export class PgLocalPilotBookRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;

  constructor(options: PgLocalPilotBookRepositoryOptions) {
    const candidate = strictRepositoryOptions<PgLocalPilotBookRepositoryOptions>(
      options,
      ERRORS.persistence,
    );
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotBookPersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
  }

  async list(input: ListLocalPilotBooksInput, signal?: AbortSignal): Promise<LocalPilotBookPage> {
    const normalized = normalizeBookListInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        const payloadFilter =
          normalized.holdingStatus !== undefined || normalized.query !== undefined;
        const result = await transaction.query<ProtectedRow>(
          `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
                  archived_at
           FROM local_pilot_child_books
           WHERE household_id = $1 AND ($2::text IS NULL OR status = $2)
             AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
           ORDER BY created_at DESC, id DESC${payloadFilter ? '' : ' LIMIT $5'}`,
          payloadFilter
            ? [
                normalized.principal.householdId,
                normalized.status ?? null,
                normalized.cursor?.createdAt ?? null,
                normalized.cursor?.id ?? null,
              ]
            : [
                normalized.principal.householdId,
                normalized.status ?? null,
                normalized.cursor?.createdAt ?? null,
                normalized.cursor?.id ?? null,
                normalized.limit + 1,
              ],
        );
        const rows = result.rows.map((row) =>
          validProtectedRow(row, normalized.principal.householdId, ERRORS.persistence),
        );
        const books = await Promise.all(rows.map((row) => this.#bookResult(row, signal)));
        if (!payloadFilter) return pageRows(rows, normalized.limit, books);
        const filtered = books
          .map((book, index) => Object.freeze({ book, row: rows[index]! }))
          .filter(({ book }) => bookMatchesList(book, normalized.holdingStatus, normalized.query))
          .slice(0, normalized.limit + 1);
        return pageRows(
          filtered.map(({ row }) => row),
          normalized.limit,
          filtered.map(({ book }) => book),
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async preflight(
    input: PreflightLocalPilotBookInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookPreflight> {
    const normalized = normalizePreflightBookInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        const rows = await selectAllBooks(transaction, normalized.principal.householdId);
        const books = await Promise.all(rows.map((row) => this.#bookResult(row, signal)));
        const existingAttempt = books.find(({ bookId }) => bookId === normalized.bookId);
        return Object.freeze({
          ...(existingAttempt === undefined ? {} : { existingAttempt }),
          ...reviewBookDuplicates(normalized, books),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async get(
    input: GetLocalPilotBookInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookDetail | undefined> {
    const normalized = normalizeIdentity(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        const row = await selectBook(
          transaction,
          normalized.principal.householdId,
          normalized.bookId,
        );
        if (row === undefined) return undefined;
        const goalRows = await selectNested(
          transaction,
          GOAL_CONFIG,
          normalized.principal.householdId,
          normalized.bookId,
        );
        const goals = await Promise.all(
          goalRows.map((goalRow) => this.#goalResult(goalRow, normalized.bookId, signal)),
        );
        goals.sort(compareBookGoals);
        return Object.freeze({
          ...(await this.#bookResult(row, signal)),
          goals: Object.freeze(goals),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  /**
   * Builds the narrow, read-only book projection used by D2 assistant
   * orchestration. No provider work may run until this transaction completes.
   */
  async readAssistantContext(
    input: ReadLocalPilotBookAssistantContextInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookAssistantContext> {
    const normalized = normalizeBookAssistantContextInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        signal?.throwIfAborted();

        if (normalized.selector === 'inventory') {
          const bookRows = await selectActiveBookAssistantInventoryRows(
            transaction,
            normalized.principal.householdId,
          );
          const resources = await this.#assistantBookResources(bookRows, signal);
          return freezeBookAssistantContext(normalized.selector, resources, [], []);
        }

        if (normalized.resourceId !== undefined) {
          const row = await selectActiveBookAssistantTargetRow(
            transaction,
            normalized.principal.householdId,
            normalized.resourceId,
          );
          if (row === undefined) throw new LocalPilotBookNotFoundError();
          if (row.version !== normalized.expectedVersion) {
            throw new LocalPilotBookVersionConflictError();
          }
          const resources = await this.#assistantBookResources([row], signal);
          const eventRows = await selectBookAssistantEventRowsForParents(
            transaction,
            normalized.principal.householdId,
            [normalized.resourceId],
          );
          const events = await this.#assistantBookEvents(eventRows, signal);
          const goalRows = await selectNested(
            transaction,
            GOAL_CONFIG,
            normalized.principal.householdId,
            normalized.resourceId,
          );
          const goals = await this.#assistantBookGoals(
            goalRows,
            normalized.resourceId,
            events,
            signal,
          );
          return freezeBookAssistantContext(normalized.selector, resources, events, goals);
        }

        if (normalized.selector === 'recent' || normalized.terms.length === 0) {
          const eventRows = await selectRecentBookAssistantEventRows(
            transaction,
            normalized.principal.householdId,
          );
          const bookIds = uniqueBookAssistantParentIds(eventRows);
          const bookRows = await selectActiveBookAssistantRowsById(
            transaction,
            normalized.principal.householdId,
            bookIds,
          );
          const books = await this.#assistantBookResources(bookRows, signal);
          const resourcesById = new Map(books.map((book) => [book.bookId, book]));
          const resources = bookIds.map((bookId) => {
            const resource = resourcesById.get(bookId);
            if (resource === undefined) throw new LocalPilotBookPersistenceError();
            return resource;
          });
          const events = await this.#assistantBookEvents(eventRows, signal);
          return freezeBookAssistantContext(normalized.selector, resources, events, []);
        }

        const candidateRows = await selectActiveBookAssistantCandidateRows(
          transaction,
          normalized.principal.householdId,
        );
        const resources = await this.#rankedAssistantBookResources(
          candidateRows,
          normalized.terms,
          signal,
        );
        const eventRows = await selectBookAssistantEventRowsForParents(
          transaction,
          normalized.principal.householdId,
          resources.map(({ bookId }) => bookId),
        );
        const events = await this.#assistantBookEvents(eventRows, signal);
        return freezeBookAssistantContext(normalized.selector, resources, events, []);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async create(input: CreateLocalPilotBookInput, signal?: AbortSignal): Promise<LocalPilotBook> {
    const normalized = normalizeCreateBookInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:edit');
        const existing = await selectBook(
          transaction,
          normalized.principal.householdId,
          normalized.bookId,
          true,
        );
        if (existing !== undefined) {
          const revealed = await this.#bookResult(existing, signal);
          if (JSON.stringify(revealed.book) !== JSON.stringify(normalized.book)) {
            throw new LocalPilotBookVersionConflictError();
          }
          return revealed;
        }
        const duplicateRows = await selectAllBooks(transaction, normalized.principal.householdId);
        const duplicateBooks = await Promise.all(
          duplicateRows.map((row) => this.#bookResult(row, signal)),
        );
        const { duplicateConfirmation } = reviewBookDuplicates(normalized, duplicateBooks);
        if (normalized.duplicateConfirmation !== duplicateConfirmation) {
          throw new LocalPilotBookDuplicateConfirmationError();
        }
        if (
          (await countRows(
            transaction,
            'local_pilot_child_books',
            normalized.principal.householdId,
          )) >= LOCAL_PILOT_BOOK_MAX_RETAINED
        ) {
          throw new LocalPilotBookCapacityError();
        }
        const ciphertext = await protectVersionedPayload(
          this.#protector,
          2,
          BOOK_SCHEMA_ID_V2,
          BOOK_PURPOSE,
          normalized.principal.householdId,
          normalized.bookId,
          normalized.book,
          ERRORS.persistence,
        );
        let result: { rowCount: number | null; rows: ProtectedRow[] };
        try {
          result = await transaction.query<ProtectedRow>(
            `INSERT INTO local_pilot_child_books
               (household_id, id, version, status, payload_ciphertext, idempotency_key,
                created_by_member_id)
             VALUES ($1, $2, 1, 'active', $3, $4, $5)
             ON CONFLICT DO NOTHING
             RETURNING household_id, id, version, status, payload_ciphertext, created_at,
                       updated_at, archived_at`,
            [
              normalized.principal.householdId,
              normalized.bookId,
              Buffer.from(ciphertext),
              normalized.idempotencyKey,
              normalized.principal.memberId,
            ],
          );
        } catch (error) {
          if (postgresErrorCode(error) === '23505') {
            throw new LocalPilotBookVersionConflictError();
          }
          throw new LocalPilotBookPersistenceError();
        }
        if (result.rowCount === 0 && result.rows.length === 0) {
          const replay = await selectBook(
            transaction,
            normalized.principal.householdId,
            normalized.bookId,
            true,
          );
          if (replay === undefined) throw new LocalPilotBookVersionConflictError();
          const revealed = await this.#bookResult(replay, signal);
          if (JSON.stringify(revealed.book) !== JSON.stringify(normalized.book)) {
            throw new LocalPilotBookVersionConflictError();
          }
          return revealed;
        }
        if (result.rowCount !== 1 || result.rows.length !== 1) {
          throw new LocalPilotBookPersistenceError();
        }
        return await this.#bookResult(
          validProtectedRow(result.rows[0], normalized.principal.householdId, ERRORS.persistence),
          signal,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async update(input: UpdateLocalPilotBookInput, signal?: AbortSignal): Promise<LocalPilotBook> {
    const normalized = normalizeUpdateBookInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:edit');
        const current = await requiredBook(
          transaction,
          normalized.principal.householdId,
          normalized.bookId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        requireActiveBook(current);
        const currentBook = await this.#bookPayload(current, signal);
        const book = normalized.hasHoldingFields
          ? normalized.book
          : Object.freeze({
              ...normalized.book,
              holdingStatus: currentBook.holdingStatus,
              purchaseChannel: currentBook.purchaseChannel,
              purchaseAmount: currentBook.purchaseAmount,
              purchaseCurrency: currentBook.purchaseCurrency,
            });
        const ciphertext = await protectVersionedPayload(
          this.#protector,
          2,
          BOOK_SCHEMA_ID_V2,
          BOOK_PURPOSE,
          normalized.principal.householdId,
          normalized.bookId,
          book,
          ERRORS.persistence,
        );
        const result = await transaction.query<ProtectedRow>(
          `UPDATE local_pilot_child_books
           SET version = version + 1, payload_ciphertext = $4, updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2 AND version = $3
           RETURNING household_id, id, version, status, payload_ciphertext, created_at,
                     updated_at, archived_at`,
          [
            normalized.principal.householdId,
            normalized.bookId,
            normalized.expectedVersion,
            Buffer.from(ciphertext),
          ],
        );
        return await this.#exactBookMutation(result, normalized.principal.householdId, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async archive(
    input: LocalPilotBookLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBook> {
    return await this.#lifecycle(input, 'active', 'archived', signal);
  }

  async restore(
    input: LocalPilotBookLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBook> {
    return await this.#lifecycle(input, 'archived', 'active', signal);
  }

  async deleteBook(input: DeleteLocalPilotBookInput, signal?: AbortSignal): Promise<void> {
    const normalized = normalizeDeleteBookInput(input);
    await this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:delete');
        const current = await requiredBook(
          transaction,
          normalized.principal.householdId,
          normalized.bookId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        requireActiveBook(current);
        const result = await transaction.query(
          `DELETE FROM local_pilot_child_books
           WHERE household_id = $1 AND id = $2 AND version = $3`,
          [normalized.principal.householdId, normalized.bookId, normalized.expectedVersion],
        );
        if (result.rowCount !== 1) throw new LocalPilotBookVersionConflictError();
        signal?.throwIfAborted();
      },
      signal === undefined ? {} : { signal },
    );
  }

  async listGoals(
    input: ListLocalPilotBookNestedInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotBookGoal[]> {
    const normalized = normalizeIdentity(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        await requiredBook(transaction, normalized.principal.householdId, normalized.bookId);
        const rows = await selectNested(
          transaction,
          GOAL_CONFIG,
          normalized.principal.householdId,
          normalized.bookId,
        );
        const goals = await Promise.all(
          rows.map((row) => this.#goalResult(row, normalized.bookId, signal)),
        );
        goals.sort(compareBookGoals);
        return Object.freeze(goals);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async createGoal(
    input: CreateLocalPilotBookGoalInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookGoal> {
    const normalized = normalizeNestedCreate(input, GOAL_CONFIG);
    const row = await this.#createNested(normalized, GOAL_CONFIG, signal);
    return await this.#goalResult(row, normalized.bookId, signal);
  }

  async updateGoal(
    input: UpdateLocalPilotBookGoalInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookGoal> {
    const normalized = normalizeNestedUpdate(input, GOAL_CONFIG);
    const row = await this.#updateNested(normalized, GOAL_CONFIG, true, signal);
    return await this.#goalResult(row, normalized.bookId, signal);
  }

  async retireGoal(
    input: LocalPilotBookGoalLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookGoal> {
    const normalized = normalizeNestedLifecycle(input, GOAL_CONFIG);
    const row = await this.#retireNested(normalized, GOAL_CONFIG, signal);
    return await this.#goalResult(row, normalized.bookId, signal);
  }

  async deleteGoal(input: LocalPilotBookGoalLifecycleInput, signal?: AbortSignal): Promise<void> {
    await this.#deleteNested(
      normalizeNestedLifecycle(input, GOAL_CONFIG),
      GOAL_CONFIG,
      true,
      signal,
    );
  }

  async listReadingEvents(
    input: ListLocalPilotBookReadingEventsInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookReadingEventPage> {
    const normalized = normalizeEventList(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        await requiredBook(transaction, normalized.principal.householdId, normalized.bookId);
        const result = await transaction.query<ProtectedRow>(
          `SELECT household_id, book_id AS parent_id, id, version, payload_ciphertext,
                  occurred_on, created_at, updated_at
           FROM local_pilot_child_book_reading_events
           WHERE household_id = $1 AND book_id = $2
             AND ($3::date IS NULL OR (occurred_on, created_at, id) <
                  ($3::date, $4::timestamptz, $5::uuid))
           ORDER BY occurred_on DESC, created_at DESC, id DESC LIMIT $6`,
          [
            normalized.principal.householdId,
            normalized.bookId,
            normalized.cursor?.occurredOn ?? null,
            normalized.cursor?.createdAt ?? null,
            normalized.cursor?.id ?? null,
            normalized.limit + 1,
          ],
        );
        const rows = result.rows.map((row) =>
          validProtectedRow(
            row,
            normalized.principal.householdId,
            ERRORS.persistence,
            normalized.bookId,
          ),
        );
        const events = await Promise.all(
          rows.map((row) => this.#eventResult(row, normalized.bookId, signal)),
        );
        return pageEventRows(rows, normalized.limit, events, ERRORS.persistence);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async createReadingEvent(
    input: CreateLocalPilotBookReadingEventInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookReadingEvent> {
    const normalized = normalizeNestedCreate(input, EVENT_CONFIG);
    const row = await this.#createNested(
      normalized,
      EVENT_CONFIG,
      signal,
      normalized.data.occurredOn,
    );
    return await this.#eventResult(row, normalized.bookId, signal);
  }

  async updateReadingEvent(
    input: UpdateLocalPilotBookReadingEventInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookReadingEvent> {
    const normalized = normalizeNestedUpdate(input, EVENT_CONFIG);
    const row = await this.#updateNested(
      normalized,
      EVENT_CONFIG,
      false,
      signal,
      normalized.data.occurredOn,
    );
    return await this.#eventResult(row, normalized.bookId, signal);
  }

  async deleteReadingEvent(
    input: LocalPilotBookReadingEventLifecycleInput,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.#deleteNested(
      normalizeNestedLifecycle(input, EVENT_CONFIG),
      EVENT_CONFIG,
      false,
      signal,
    );
  }

  async #lifecycle(
    input: LocalPilotBookLifecycleInput,
    from: LocalPilotBookStatus,
    to: LocalPilotBookStatus,
    signal?: AbortSignal,
  ): Promise<LocalPilotBook> {
    const normalized = normalizeBookLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:archive_restore');
        const current = await requiredBook(
          transaction,
          normalized.principal.householdId,
          normalized.bookId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        if (current.status === to) return await this.#bookResult(current, signal);
        if (current.status !== from) throw new LocalPilotBookVersionConflictError();
        const result = await transaction.query<ProtectedRow>(
          `UPDATE local_pilot_child_books
           SET version = version + 1, status = $4,
               archived_at = CASE WHEN $4 = 'archived' THEN statement_timestamp() ELSE NULL END,
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = $5
           RETURNING household_id, id, version, status, payload_ciphertext, created_at,
                     updated_at, archived_at`,
          [
            normalized.principal.householdId,
            normalized.bookId,
            normalized.expectedVersion,
            to,
            from,
          ],
        );
        return await this.#exactBookMutation(result, normalized.principal.householdId, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #createNested<T>(
    input: NormalizedNestedCreate<T>,
    config: NestedConfig<T>,
    signal?: AbortSignal,
    occurredOn?: string,
  ): Promise<ValidProtectedRow> {
    return this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(transaction, input.principal, config.editAction);
        const parent = await requiredBook(
          transaction,
          input.principal.householdId,
          input.bookId,
          true,
        );
        const existing = await selectNestedById(
          transaction,
          config,
          input.principal.householdId,
          input.bookId,
          input.id,
          true,
        );
        if (existing !== undefined) {
          const revealed = await revealPayload(
            this.#protector,
            config.schemaId,
            config.purpose,
            existing,
            config.normalize,
            ERRORS.persistence,
            signal,
          );
          if (JSON.stringify(revealed) !== JSON.stringify(input.data)) {
            throw new LocalPilotBookVersionConflictError();
          }
          return existing;
        }
        requireActiveBook(parent);
        if (occurredOn !== undefined) {
          await requireOccurredOnWithinConfirmedProfile(
            transaction,
            this.#protector,
            input.principal,
            occurredOn,
            ERRORS,
            signal,
          );
        }
        if (
          (await countRows(
            transaction,
            config.table,
            input.principal.householdId,
            ...(config === EVENT_CONFIG ? [] : ['book_id', input.bookId]),
          )) >= config.maximum
        ) {
          throw new LocalPilotBookCapacityError();
        }
        const goalId =
          config === EVENT_CONFIG ? (input.data as LocalPilotBookReadingEventData).goalId : null;
        if (goalId !== null) {
          await requireActiveGoal(transaction, input.principal.householdId, input.bookId, goalId);
        }
        const ciphertext = await protectPayload(
          this.#protector,
          config.schemaId,
          config.purpose,
          input.principal.householdId,
          input.id,
          input.data,
          ERRORS.persistence,
        );
        const statusColumns = config.status ? ', status' : '';
        const statusValues = config.status ? ", 'active'" : '';
        const eventColumn = config === EVENT_CONFIG ? ', goal_id, occurred_on' : '';
        const eventValue = config === EVENT_CONFIG ? ', $7, $8' : '';
        let result;
        try {
          result = await transaction.query<ProtectedRow>(
            `INSERT INTO ${config.table}
               (household_id, book_id, id, version${statusColumns}, payload_ciphertext,
                idempotency_key, created_by_member_id${eventColumn})
             VALUES ($1, $2, $3, 1${statusValues}, $4, $5, $6${eventValue})
             RETURNING household_id, book_id AS parent_id, id, version${statusColumns},
                       payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
                       created_at, updated_at${config.status ? ', retired_at' : ''}`,
            [
              input.principal.householdId,
              input.bookId,
              input.id,
              Buffer.from(ciphertext),
              input.idempotencyKey,
              input.principal.memberId,
              ...(config === EVENT_CONFIG ? [goalId, occurredOn] : []),
            ],
          );
        } catch (error) {
          if (postgresErrorCode(error) === '23505') {
            throw new LocalPilotBookVersionConflictError();
          }
          throw new LocalPilotBookPersistenceError();
        }
        if (result.rowCount !== 1 || result.rows.length !== 1) {
          throw new LocalPilotBookPersistenceError();
        }
        return validProtectedRow(
          result.rows[0],
          input.principal.householdId,
          ERRORS.persistence,
          input.bookId,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #updateNested<T>(
    input: NormalizedNestedUpdate<T>,
    config: NestedConfig<T>,
    blockWhenReferenced: boolean,
    signal?: AbortSignal,
    occurredOn?: string,
  ): Promise<ValidProtectedRow> {
    return this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(transaction, input.principal, config.editAction);
        requireActiveBook(
          await requiredBook(transaction, input.principal.householdId, input.bookId, true),
        );
        if (occurredOn !== undefined) {
          await requireOccurredOnWithinConfirmedProfile(
            transaction,
            this.#protector,
            input.principal,
            occurredOn,
            ERRORS,
            signal,
          );
        }
        const current = await requiredNested(
          transaction,
          config,
          input.principal.householdId,
          input.bookId,
          input.id,
          true,
        );
        requireVersion(current, input.expectedVersion);
        if (
          blockWhenReferenced &&
          (await goalReferenceCount(
            transaction,
            input.principal.householdId,
            input.bookId,
            input.id,
          )) > 0
        ) {
          throw new LocalPilotBookReferencedError();
        }
        const goalId =
          config === EVENT_CONFIG ? (input.data as LocalPilotBookReadingEventData).goalId : null;
        let previousGoalId: string | null | undefined;
        if (config === EVENT_CONFIG) {
          previousGoalId = (
            await revealPayload(
              this.#protector,
              EVENT_SCHEMA_ID,
              EVENT_PURPOSE,
              current,
              normalizeReadingEvent,
              ERRORS.persistence,
              signal,
            )
          ).goalId;
        }
        if (goalId !== null && goalId !== previousGoalId) {
          await requireActiveGoal(transaction, input.principal.householdId, input.bookId, goalId);
        }
        const ciphertext = await protectPayload(
          this.#protector,
          config.schemaId,
          config.purpose,
          input.principal.householdId,
          input.id,
          input.data,
          ERRORS.persistence,
        );
        const result = await transaction.query<ProtectedRow>(
          `UPDATE ${config.table}
           SET version = version + 1, payload_ciphertext = $5,
               ${config === EVENT_CONFIG ? 'goal_id = $6, occurred_on = $7,' : ''}
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND book_id = $2 AND id = $3 AND version = $4
             ${config.status ? "AND status = 'active'" : ''}
           RETURNING household_id, book_id AS parent_id, id, version${config.status ? ', status' : ''},
                     payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
                     created_at, updated_at${config.status ? ', retired_at' : ''}`,
          [
            input.principal.householdId,
            input.bookId,
            input.id,
            input.expectedVersion,
            Buffer.from(ciphertext),
            ...(config === EVENT_CONFIG ? [goalId, occurredOn] : []),
          ],
        );
        if (result.rowCount !== 1 || result.rows.length !== 1) {
          throw new LocalPilotBookVersionConflictError();
        }
        return validProtectedRow(
          result.rows[0],
          input.principal.householdId,
          ERRORS.persistence,
          input.bookId,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #retireNested<T>(
    input: NormalizedNestedLifecycle,
    config: NestedConfig<T>,
    signal?: AbortSignal,
  ): Promise<ValidProtectedRow> {
    return this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(
          transaction,
          input.principal,
          'child_resource:retire_goal_or_challenge',
        );
        const parent = await requiredBook(
          transaction,
          input.principal.householdId,
          input.bookId,
          true,
        );
        const current = await requiredNested(
          transaction,
          config,
          input.principal.householdId,
          input.bookId,
          input.id,
          true,
        );
        requireVersion(current, input.expectedVersion);
        if (current.status === 'retired') return current;
        requireActiveBook(parent);
        const result = await transaction.query<ProtectedRow>(
          `UPDATE ${config.table}
           SET version = version + 1, status = 'retired', retired_at = statement_timestamp(),
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND book_id = $2 AND id = $3 AND version = $4
             AND status = 'active'
           RETURNING household_id, book_id AS parent_id, id, version, status,
                     payload_ciphertext, created_at, updated_at, retired_at`,
          [input.principal.householdId, input.bookId, input.id, input.expectedVersion],
        );
        if (result.rowCount !== 1 || result.rows.length !== 1) {
          throw new LocalPilotBookVersionConflictError();
        }
        signal?.throwIfAborted();
        return validProtectedRow(
          result.rows[0],
          input.principal.householdId,
          ERRORS.persistence,
          input.bookId,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #deleteNested<T>(
    input: NormalizedNestedLifecycle,
    config: NestedConfig<T>,
    blockWhenReferenced: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(transaction, input.principal, config.deleteAction);
        requireActiveBook(
          await requiredBook(transaction, input.principal.householdId, input.bookId, true),
        );
        const current = await requiredNested(
          transaction,
          config,
          input.principal.householdId,
          input.bookId,
          input.id,
          true,
        );
        requireVersion(current, input.expectedVersion);
        if (
          blockWhenReferenced &&
          (await goalReferenceCount(
            transaction,
            input.principal.householdId,
            input.bookId,
            input.id,
          )) > 0
        ) {
          throw new LocalPilotBookReferencedError();
        }
        const result = await transaction.query(
          `DELETE FROM ${config.table}
           WHERE household_id = $1 AND book_id = $2 AND id = $3 AND version = $4`,
          [input.principal.householdId, input.bookId, input.id, input.expectedVersion],
        );
        if (result.rowCount !== 1) throw new LocalPilotBookVersionConflictError();
        signal?.throwIfAborted();
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #bookResult(row: ValidProtectedRow, signal?: AbortSignal): Promise<LocalPilotBook> {
    const status = row.status;
    if (status !== 'active' && status !== 'archived') throw new LocalPilotBookPersistenceError();
    return Object.freeze({
      bookId: row.id,
      version: row.version,
      status,
      book: await this.#bookPayload(row, signal),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.archivedAt === undefined ? {} : { archivedAt: row.archivedAt }),
    });
  }

  async #bookPayload(row: ValidProtectedRow, signal?: AbortSignal): Promise<LocalPilotBookPayload> {
    return await revealVersionedPayload(
      this.#protector,
      BOOK_PURPOSE,
      row,
      [
        Object.freeze({
          version: 1,
          schemaId: BOOK_SCHEMA_ID_V1,
          normalize: normalizeLegacyBook,
          upgrade: (value: unknown) =>
            Object.freeze({ ...(value as LocalPilotBookLegacyData), ...defaultHoldingFields() }),
        }),
        Object.freeze({
          version: 2,
          schemaId: BOOK_SCHEMA_ID_V2,
          normalize: normalizeBook,
          upgrade: (value: unknown) => value as LocalPilotBookPayload,
        }),
      ],
      ERRORS.persistence,
      signal,
    );
  }

  async #goalResult(
    row: ValidProtectedRow,
    bookId: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookGoal> {
    if (row.status !== 'active' && row.status !== 'retired') {
      throw new LocalPilotBookPersistenceError();
    }
    return Object.freeze({
      goalId: row.id,
      bookId,
      version: row.version,
      status: row.status,
      goal: await revealPayload(
        this.#protector,
        GOAL_SCHEMA_ID,
        GOAL_PURPOSE,
        row,
        normalizeGoal,
        ERRORS.persistence,
        signal,
      ),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.retiredAt === undefined ? {} : { retiredAt: row.retiredAt }),
    });
  }

  async #eventResult(
    row: ValidProtectedRow,
    bookId: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotBookReadingEvent> {
    const event = await revealPayload(
      this.#protector,
      EVENT_SCHEMA_ID,
      EVENT_PURPOSE,
      row,
      normalizeReadingEvent,
      ERRORS.persistence,
      signal,
    );
    if (row.occurredOn !== event.occurredOn) throw new LocalPilotBookPersistenceError();
    return Object.freeze({
      eventId: row.id,
      bookId,
      version: row.version,
      event,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  async #assistantBookResources(
    rows: readonly ValidProtectedRow[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotBookAssistantResource[]> {
    const resources: LocalPilotBookAssistantResource[] = [];
    for (const row of rows) {
      const book = await this.#bookResult(row, signal);
      if (book.status !== 'active') throw new LocalPilotBookPersistenceError();
      resources.push(bookAssistantResource(book));
      signal?.throwIfAborted();
    }
    return Object.freeze(resources);
  }

  async #rankedAssistantBookResources(
    rows: readonly ValidProtectedRow[],
    terms: readonly string[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotBookAssistantResource[]> {
    const candidates: Array<
      Readonly<{ resource: LocalPilotBookAssistantResource; score: number }>
    > = [];
    for (const row of rows) {
      const book = await this.#bookResult(row, signal);
      if (book.status !== 'active') throw new LocalPilotBookPersistenceError();
      const score = bookAssistantMatchScore(book.book, terms);
      if (score > 0) {
        candidates.push(Object.freeze({ score, resource: bookAssistantResource(book) }));
      }
      signal?.throwIfAborted();
    }
    candidates.sort(compareBookAssistantCandidates);
    return Object.freeze(
      candidates
        .slice(0, LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES)
        .map(({ resource }) => resource),
    );
  }

  async #assistantBookEvents(
    rows: readonly ValidProtectedRow[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotBookAssistantReadingEvent[]> {
    const events: LocalPilotBookAssistantReadingEvent[] = [];
    for (const row of rows) {
      if (row.parentId === undefined) throw new LocalPilotBookPersistenceError();
      const revealed = await this.#eventResult(row, row.parentId, signal);
      events.push(
        Object.freeze({
          eventId: revealed.eventId,
          bookId: revealed.bookId,
          version: revealed.version,
          occurredOn: revealed.event.occurredOn,
          goalId: revealed.event.goalId,
          readingMode: revealed.event.readingMode,
          observationStage: revealed.event.observationStage,
          comprehensionSignals: Object.freeze([...revealed.event.comprehensionSignals]),
          notes: bookAssistantNote(revealed.event.notes),
          updatedAt: revealed.updatedAt,
        }),
      );
      signal?.throwIfAborted();
    }
    return Object.freeze(events);
  }

  async #assistantBookGoals(
    rows: readonly ValidProtectedRow[],
    bookId: string,
    events: readonly LocalPilotBookAssistantReadingEvent[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotBookAssistantGoal[]> {
    if (rows.length > LOCAL_PILOT_BOOK_MAX_GOALS) {
      throw new LocalPilotBookPersistenceError();
    }
    const goals = await Promise.all(
      rows.map(async (row) => await this.#goalResult(row, bookId, signal)),
    );
    goals.sort(compareBookGoals);
    const byId = new Map(goals.map((goal) => [goal.goalId, goal]));
    const selected: LocalPilotBookGoal[] = [];
    for (const event of events) {
      if (event.goalId === null || selected.some(({ goalId }) => goalId === event.goalId)) {
        continue;
      }
      const goal = byId.get(event.goalId);
      if (goal === undefined) throw new LocalPilotBookPersistenceError();
      selected.push(goal);
    }
    for (const goal of goals) {
      if (
        selected.length >= LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_GOALS ||
        goal.status !== 'active' ||
        selected.some(({ goalId }) => goalId === goal.goalId)
      ) {
        continue;
      }
      selected.push(goal);
    }
    return Object.freeze(
      selected.slice(0, LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_GOALS).map((goal) =>
        Object.freeze({
          goalId: goal.goalId,
          bookId: goal.bookId,
          version: goal.version,
          status: goal.status,
          type: goal.goal.type,
          title: goal.goal.title,
          successCriteria: goal.goal.successCriteria,
          sortOrder: goal.goal.sortOrder,
          updatedAt: goal.updatedAt,
        }),
      ),
    );
  }

  async #exactBookMutation(
    result: { rowCount: number | null; rows: ProtectedRow[] },
    householdId: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotBook> {
    if (result.rowCount !== 1 || result.rows.length !== 1) {
      throw new LocalPilotBookVersionConflictError();
    }
    return await this.#bookResult(
      validProtectedRow(result.rows[0], householdId, ERRORS.persistence),
      signal,
    );
  }
}

type NormalizedNestedCreate<T> = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  id: string;
  idempotencyKey: string;
  data: T;
}>;
type NormalizedNestedUpdate<T> = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  id: string;
  expectedVersion: number;
  data: T;
}>;
type NormalizedNestedLifecycle = Readonly<{
  principal: PrincipalTransactionScope;
  bookId: string;
  id: string;
  expectedVersion: number;
}>;

async function selectActiveBookAssistantTargetRow(
  transaction: Queryable,
  householdId: string,
  bookId: string,
): Promise<ValidProtectedRow | undefined> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_books
     WHERE household_id = $1 AND id = $2 AND status = 'active'
     FOR SHARE`,
    [householdId, bookId],
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotBookPersistenceError();
  }
  const row = validProtectedRow(result.rows[0], householdId, ERRORS.persistence);
  if (row.id !== bookId || row.status !== 'active') throw new LocalPilotBookPersistenceError();
  return row;
}

async function selectActiveBookAssistantCandidateRows(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_books
     WHERE household_id = $1 AND status = 'active'
     ORDER BY updated_at DESC, id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_BOOK_MAX_RETAINED + 1],
  );
  return boundedBookAssistantRows(result, householdId, LOCAL_PILOT_BOOK_MAX_RETAINED, undefined);
}

async function selectActiveBookAssistantInventoryRows(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_books
     WHERE household_id = $1 AND status = 'active'
     ORDER BY updated_at DESC, id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES],
  );
  return boundedBookAssistantRows(
    result,
    householdId,
    LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES,
    undefined,
  );
}

async function selectActiveBookAssistantRowsById(
  transaction: Queryable,
  householdId: string,
  bookIds: readonly string[],
): Promise<readonly ValidProtectedRow[]> {
  if (bookIds.length === 0) return Object.freeze([]);
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_books
     WHERE household_id = $1 AND status = 'active' AND id = ANY($2::uuid[])
     ORDER BY updated_at DESC, id DESC
     LIMIT $3`,
    [householdId, bookIds, LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES + 1],
  );
  const rows = boundedBookAssistantRows(
    result,
    householdId,
    LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES,
    undefined,
  );
  const expectedIds = new Set(bookIds);
  if (
    expectedIds.size !== bookIds.length ||
    rows.length !== bookIds.length ||
    rows.some((row) => !expectedIds.has(row.id))
  ) {
    throw new LocalPilotBookPersistenceError();
  }
  return rows;
}

async function selectRecentBookAssistantEventRows(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT reading_event.household_id, reading_event.book_id AS parent_id, reading_event.id,
            reading_event.version, reading_event.payload_ciphertext, reading_event.occurred_on,
            reading_event.created_at, reading_event.updated_at
     FROM local_pilot_child_book_reading_events AS reading_event
     INNER JOIN local_pilot_child_books AS book
       ON book.household_id = reading_event.household_id AND book.id = reading_event.book_id
     WHERE reading_event.household_id = $1 AND book.status = 'active'
     ORDER BY reading_event.occurred_on DESC, reading_event.created_at DESC,
              reading_event.id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_EVENTS],
  );
  return sortedBookAssistantEventRows(
    boundedBookAssistantRows(
      result,
      householdId,
      LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_EVENTS,
      undefined,
    ),
  );
}

async function selectBookAssistantEventRowsForParents(
  transaction: Queryable,
  householdId: string,
  bookIds: readonly string[],
): Promise<readonly ValidProtectedRow[]> {
  if (bookIds.length === 0) return Object.freeze([]);
  const parentIds = new Set(bookIds);
  if (
    parentIds.size !== bookIds.length ||
    bookIds.length > LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES
  ) {
    throw new LocalPilotBookPersistenceError();
  }
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, book_id AS parent_id, id, version, payload_ciphertext,
            occurred_on, created_at, updated_at
     FROM local_pilot_child_book_reading_events
     WHERE household_id = $1 AND book_id = ANY($2::uuid[])
     ORDER BY occurred_on DESC, created_at DESC, id DESC
     LIMIT $3`,
    [householdId, bookIds, LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_EVENTS],
  );
  const rows = boundedBookAssistantRows(
    result,
    householdId,
    LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_EVENTS,
    parentIds,
  );
  return sortedBookAssistantEventRows(rows);
}

function boundedBookAssistantRows(
  result: Readonly<{ rowCount: number | null; rows: readonly ProtectedRow[] }>,
  householdId: string,
  maximum: number,
  allowedParentIds: ReadonlySet<string> | undefined,
): readonly ValidProtectedRow[] {
  if (result.rowCount !== result.rows.length || result.rows.length > maximum) {
    throw new LocalPilotBookPersistenceError();
  }
  const rows = result.rows.map((row) => validProtectedRow(row, householdId, ERRORS.persistence));
  if (
    allowedParentIds !== undefined &&
    rows.some((row) => row.parentId === undefined || !allowedParentIds.has(row.parentId))
  ) {
    throw new LocalPilotBookPersistenceError();
  }
  return Object.freeze(rows);
}

function sortedBookAssistantEventRows(
  rows: readonly ValidProtectedRow[],
): readonly ValidProtectedRow[] {
  const sorted = [...rows];
  sorted.sort((left, right) => {
    if (left.occurredOn === undefined || right.occurredOn === undefined) {
      throw new LocalPilotBookPersistenceError();
    }
    return (
      compareBookAssistantDescendingText(left.occurredOn, right.occurredOn) ||
      compareBookAssistantDescendingText(left.createdAt, right.createdAt) ||
      compareBookAssistantDescendingText(left.id, right.id)
    );
  });
  return Object.freeze(sorted);
}

function uniqueBookAssistantParentIds(rows: readonly ValidProtectedRow[]): readonly string[] {
  const parentIds: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.parentId === undefined) throw new LocalPilotBookPersistenceError();
    if (!seen.has(row.parentId)) {
      seen.add(row.parentId);
      parentIds.push(row.parentId);
    }
  }
  if (parentIds.length > LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES) {
    throw new LocalPilotBookPersistenceError();
  }
  return Object.freeze(parentIds);
}

async function selectBook(
  transaction: Queryable,
  householdId: string,
  bookId: string,
  lock = false,
): Promise<ValidProtectedRow | undefined> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_books
     WHERE household_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [householdId, bookId],
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotBookPersistenceError();
  }
  return validProtectedRow(result.rows[0], householdId, ERRORS.persistence);
}

async function selectAllBooks(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_books
     WHERE household_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_BOOK_MAX_RETAINED + 1],
  );
  if (result.rows.length > LOCAL_PILOT_BOOK_MAX_RETAINED) {
    throw new LocalPilotBookPersistenceError();
  }
  return Object.freeze(
    result.rows.map((row) => validProtectedRow(row, householdId, ERRORS.persistence)),
  );
}

async function requiredBook(
  transaction: Queryable,
  householdId: string,
  bookId: string,
  lock = false,
) {
  const row = await selectBook(transaction, householdId, bookId, lock);
  if (row === undefined) throw new LocalPilotBookNotFoundError();
  return row;
}

function requireActiveBook(row: ValidProtectedRow): void {
  if (row.status !== 'active') throw new LocalPilotBookVersionConflictError();
}

async function selectNested<T>(
  transaction: Queryable,
  config: NestedConfig<T>,
  householdId: string,
  bookId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, book_id AS parent_id, id, version${config.status ? ', status' : ''},
            payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
            created_at, updated_at${config.status ? ', retired_at' : ''}
     FROM ${config.table}
     WHERE household_id = $1 AND book_id = $2
     ORDER BY created_at DESC, id DESC`,
    [householdId, bookId],
  );
  return result.rows.map((row) => validProtectedRow(row, householdId, ERRORS.persistence, bookId));
}

async function selectNestedById<T>(
  transaction: Queryable,
  config: NestedConfig<T>,
  householdId: string,
  bookId: string,
  id: string,
  lock = false,
): Promise<ValidProtectedRow | undefined> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, book_id AS parent_id, id, version${config.status ? ', status' : ''},
            payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
            created_at, updated_at${config.status ? ', retired_at' : ''}
     FROM ${config.table}
     WHERE household_id = $1 AND book_id = $2 AND id = $3 ${lock ? 'FOR UPDATE' : ''}`,
    [householdId, bookId, id],
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotBookPersistenceError();
  }
  return validProtectedRow(result.rows[0], householdId, ERRORS.persistence, bookId);
}

async function requiredNested<T>(
  transaction: Queryable,
  config: NestedConfig<T>,
  householdId: string,
  bookId: string,
  id: string,
  lock = false,
) {
  const row = await selectNestedById(transaction, config, householdId, bookId, id, lock);
  if (row === undefined) throw new LocalPilotBookNotFoundError();
  return row;
}

async function countRows(
  transaction: Queryable,
  table: string,
  householdId: string,
  parentColumn?: string,
  parentId?: string,
): Promise<number> {
  const result = await transaction.query<{ retained_count: unknown }>(
    `SELECT count(*)::integer AS retained_count FROM ${table}
     WHERE household_id = $1${parentColumn === undefined ? '' : ` AND ${parentColumn} = $2`}`,
    parentColumn === undefined ? [householdId] : [householdId, parentId],
  );
  const count = result.rows[0]?.retained_count;
  if (
    result.rowCount !== 1 ||
    result.rows.length !== 1 ||
    !Number.isSafeInteger(count) ||
    (count as number) < 0
  ) {
    throw new LocalPilotBookPersistenceError();
  }
  return count as number;
}

async function goalReferenceCount(
  transaction: Queryable,
  householdId: string,
  bookId: string,
  goalId: string,
): Promise<number> {
  const result = await transaction.query<{ reference_count: unknown }>(
    `SELECT count(*)::integer AS reference_count
     FROM local_pilot_child_book_reading_events
     WHERE household_id = $1 AND book_id = $2 AND goal_id = $3`,
    [householdId, bookId, goalId],
  );
  const count = result.rows[0]?.reference_count;
  if (
    result.rowCount !== 1 ||
    result.rows.length !== 1 ||
    !Number.isSafeInteger(count) ||
    (count as number) < 0
  ) {
    throw new LocalPilotBookPersistenceError();
  }
  return count as number;
}

async function requireActiveGoal(
  transaction: Queryable,
  householdId: string,
  bookId: string,
  goalId: string,
) {
  const result = await transaction.query(
    `SELECT 1 FROM local_pilot_child_book_goals
     WHERE household_id = $1 AND book_id = $2 AND id = $3 AND status = 'active'
     FOR SHARE`,
    [householdId, bookId, goalId],
  );
  if (result.rowCount !== 1 || result.rows.length !== 1) throw new LocalPilotBookNotFoundError();
}

function requireVersion(row: ValidProtectedRow, expectedVersion: number): void {
  if (row.version !== expectedVersion || row.version >= MAX_VERSION) {
    throw new LocalPilotBookVersionConflictError();
  }
}

function normalizeBookAssistantContextInput(input: ReadLocalPilotBookAssistantContextInput) {
  const hasTarget = typeof input === 'object' && input !== null && Object.hasOwn(input, 'target');
  const candidate = exactRecord(
    input,
    hasTarget ? ['principal', 'selector', 'target', 'terms'] : ['principal', 'selector', 'terms'],
    ERRORS.validation,
  );
  const selector = candidate['selector'];
  if (
    selector !== 'specific' &&
    selector !== 'recent' &&
    selector !== 'comprehension' &&
    selector !== 'inventory'
  ) {
    throw new LocalPilotBookValidationError();
  }
  const terms = normalizeBookAssistantTerms(candidate['terms']);
  const target = hasTarget
    ? exactRecord(candidate['target'], ['resourceId', 'version'], ERRORS.validation)
    : undefined;
  const resourceId =
    target === undefined ? undefined : validOpaqueId(target['resourceId'], ERRORS.validation);
  const expectedVersion =
    target === undefined ? undefined : validExpectedVersion(target['version'], ERRORS.validation);
  if (
    (resourceId === undefined && selector === 'specific' && terms.length === 0) ||
    (resourceId !== undefined && terms.length > 0) ||
    (selector === 'recent' && terms.length > 0) ||
    (selector === 'inventory' && (resourceId !== undefined || terms.length > 0))
  ) {
    throw new LocalPilotBookValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    selector,
    terms,
    resourceId,
    expectedVersion,
  });
}

function normalizeBookAssistantTerms(value: unknown): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length > ASSISTANT_CONTEXT_MAX_TERMS ||
    !hasExactBookAssistantTermIndexes(value)
  ) {
    throw new LocalPilotBookValidationError();
  }
  const terms = value.map((term) => {
    const normalized = bookAssistantSearchText(
      normalizedText(term, 1, ASSISTANT_CONTEXT_TERM_MAX_BYTES, ERRORS.validation),
    );
    return normalizedText(normalized, 1, ASSISTANT_CONTEXT_TERM_MAX_BYTES, ERRORS.validation);
  });
  if (new Set(terms).size !== terms.length) {
    throw new LocalPilotBookValidationError();
  }
  return Object.freeze(terms);
}

function hasExactBookAssistantTermIndexes(value: readonly unknown[]): boolean {
  const indexes = Reflect.ownKeys(value).filter((key) => key !== 'length');
  return (
    indexes.length === value.length &&
    indexes.every(
      (key, index) =>
        key === String(index) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  );
}

function normalizeBookListInput(input: ListLocalPilotBooksInput) {
  const candidate = flexibleRecord(input, [
    'principal',
    'status',
    'holdingStatus',
    'query',
    'cursor',
    'limit',
  ]);
  const status = candidate['status'];
  if (status !== undefined && status !== 'active' && status !== 'archived') {
    throw new LocalPilotBookValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    ...(status === undefined ? {} : { status }),
    holdingStatus: normalizeHoldingStatus(candidate['holdingStatus'], ERRORS.validation),
    query: normalizeResourceQuery(candidate['query'], ERRORS.validation),
    cursor: decodeCursor(candidate['cursor'], ERRORS.validation),
    limit:
      candidate['limit'] === undefined ? 20 : validLimit(candidate['limit'], ERRORS.validation),
  });
}

function normalizeIdentity(input: GetLocalPilotBookInput | ListLocalPilotBookNestedInput) {
  const candidate = exactRecord(input, ['bookId', 'principal'], ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
  });
}

function normalizeCreateBookInput(input: CreateLocalPilotBookInput) {
  const keys = ['book', 'bookId', 'idempotencyKey', 'principal'];
  if (typeof input === 'object' && input !== null) {
    if (Object.hasOwn(input, 'createAnyway')) keys.push('createAnyway');
    if (Object.hasOwn(input, 'duplicateConfirmation')) keys.push('duplicateConfirmation');
  }
  const candidate = exactRecord(input, keys, ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    idempotencyKey: validIdempotencyKey(candidate['idempotencyKey'], ERRORS.validation),
    book: normalizeBookMutation(candidate['book']).book,
    duplicateConfirmation: normalizeResourceDuplicateConfirmation(candidate, ERRORS.validation),
  });
}

function normalizeUpdateBookInput(input: UpdateLocalPilotBookInput) {
  const candidate = exactRecord(
    input,
    ['book', 'bookId', 'expectedVersion', 'principal'],
    ERRORS.validation,
  );
  const normalizedBook = normalizeBookMutation(candidate['book']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
    book: normalizedBook.book,
    hasHoldingFields: normalizedBook.hasHoldingFields,
  });
}

function normalizePreflightBookInput(input: PreflightLocalPilotBookInput) {
  const candidate = exactRecord(input, ['book', 'bookId', 'principal'], ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    book: normalizeBookMutation(candidate['book']).book,
  });
}

function normalizeBookLifecycleInput(input: LocalPilotBookLifecycleInput) {
  const candidate = exactRecord(
    input,
    ['bookId', 'expectedVersion', 'principal'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
  });
}

function normalizeDeleteBookInput(input: DeleteLocalPilotBookInput) {
  const candidate = exactRecord(
    input,
    ['bookId', 'confirmCascade', 'expectedVersion', 'principal'],
    ERRORS.validation,
  );
  if (candidate['confirmCascade'] !== true) throw new LocalPilotBookValidationError();
  return normalizeBookLifecycleInput({
    principal: candidate['principal'] as PrincipalTransactionScope,
    bookId: candidate['bookId'] as string,
    expectedVersion: candidate['expectedVersion'] as number,
  });
}

function normalizeNestedCreate<T>(
  input: unknown,
  config: NestedConfig<T>,
): NormalizedNestedCreate<T> {
  const candidate = exactRecord(
    input,
    ['bookId', 'data', config.idName, 'idempotencyKey', 'principal'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    id: validOpaqueId(candidate[config.idName], ERRORS.validation),
    idempotencyKey: validIdempotencyKey(candidate['idempotencyKey'], ERRORS.validation),
    data: config.normalize(candidate['data']),
  });
}

function normalizeNestedUpdate<T>(
  input: unknown,
  config: NestedConfig<T>,
): NormalizedNestedUpdate<T> {
  const candidate = exactRecord(
    input,
    ['bookId', 'data', 'expectedVersion', config.idName, 'principal'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    id: validOpaqueId(candidate[config.idName], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
    data: config.normalize(candidate['data']),
  });
}

function normalizeNestedLifecycle(
  input: unknown,
  config: NestedConfig<unknown>,
): NormalizedNestedLifecycle {
  const candidate = exactRecord(
    input,
    ['bookId', 'expectedVersion', config.idName, 'principal'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    id: validOpaqueId(candidate[config.idName], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
  });
}

function normalizeEventList(input: ListLocalPilotBookReadingEventsInput) {
  const candidate = flexibleRecord(input, ['bookId', 'cursor', 'limit', 'principal']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    bookId: validOpaqueId(candidate['bookId'], ERRORS.validation),
    cursor: decodeEventCursor(candidate['cursor'], ERRORS.validation),
    limit:
      candidate['limit'] === undefined ? 20 : validLimit(candidate['limit'], ERRORS.validation),
  });
}

function normalizeLegacyBook(value: unknown): LocalPilotBookLegacyData {
  return normalizeBookCore(exactRecord(value, BOOK_LEGACY_FIELD_KEYS, ERRORS.validation));
}

function normalizeBook(value: unknown): LocalPilotBookPayload {
  const candidate = exactRecord(
    value,
    [...BOOK_LEGACY_FIELD_KEYS, ...LOCAL_PILOT_HOLDING_FIELD_KEYS],
    ERRORS.validation,
  );
  return Object.freeze({
    ...normalizeBookCore(candidate),
    ...normalizeHoldingFields(candidate, ERRORS.validation),
  });
}

function normalizeBookMutation(
  value: unknown,
): Readonly<{ book: LocalPilotBookPayload; hasHoldingFields: boolean }> {
  const compatible = compatibleHoldingRecord(value, BOOK_LEGACY_FIELD_KEYS, ERRORS.validation);
  return Object.freeze({
    book: Object.freeze({
      ...normalizeBookCore(compatible.record),
      ...(compatible.hasHoldingFields
        ? normalizeHoldingFields(compatible.record, ERRORS.validation)
        : defaultHoldingFields()),
    }),
    hasHoldingFields: compatible.hasHoldingFields,
  });
}

function normalizeBookCore(candidate: Record<string, unknown>): LocalPilotBookLegacyData {
  const range = exactRecord(
    candidate['recommendedAge'],
    ['maximumMonths', 'minimumMonths'],
    ERRORS.validation,
  );
  const minimumMonths = nullableInteger(range['minimumMonths'], 0, 216, ERRORS.validation);
  const maximumMonths = nullableInteger(range['maximumMonths'], 0, 216, ERRORS.validation);
  if (minimumMonths !== null && maximumMonths !== null && minimumMonths > maximumMonths) {
    throw new LocalPilotBookValidationError();
  }
  const fieldSourcesValue = candidate['fieldSources'];
  if (!Array.isArray(fieldSourcesValue) || fieldSourcesValue.length > 48) {
    throw new LocalPilotBookValidationError();
  }
  const fieldSources = fieldSourcesValue.map(normalizeFieldSource);
  if (new Set(fieldSources.map(({ field }) => field)).size !== fieldSources.length) {
    throw new LocalPilotBookValidationError();
  }
  return Object.freeze({
    title: normalizedText(candidate['title'], 1, 300, ERRORS.validation),
    subtitle: nullableText(candidate['subtitle'], 300, ERRORS.validation),
    authors: normalizedStringArray(candidate['authors'], 24, 160, ERRORS.validation),
    translators: normalizedStringArray(candidate['translators'], 24, 160, ERRORS.validation),
    illustrators: normalizedStringArray(candidate['illustrators'], 24, 160, ERRORS.validation),
    publisher: nullableText(candidate['publisher'], 200, ERRORS.validation),
    publishedOn: nullableText(candidate['publishedOn'], 40, ERRORS.validation),
    edition: nullableText(candidate['edition'], 120, ERRORS.validation),
    binding: nullableText(candidate['binding'], 80, ERRORS.validation),
    pageCount: nullableInteger(candidate['pageCount'], 1, 100_000, ERRORS.validation),
    language: normalizedText(candidate['language'], 2, 35, ERRORS.validation),
    isbn10: normalizeIsbn(candidate['isbn10'], 10),
    isbn13: normalizeIsbn(candidate['isbn13'], 13),
    series: nullableText(candidate['series'], 200, ERRORS.validation),
    volumeNumber: nullableText(candidate['volumeNumber'], 80, ERRORS.validation),
    subjects: normalizedStringArray(candidate['subjects'], 32, 100, ERRORS.validation),
    bookType: nullableText(candidate['bookType'], 100, ERRORS.validation),
    recommendedAge: Object.freeze({ minimumMonths, maximumMonths }),
    description: nullableText(candidate['description'], 4_000, ERRORS.validation, true),
    coverUrl: nullableHttpsUrl(candidate['coverUrl'], ERRORS.validation),
    acquiredOn: nullableDate(candidate['acquiredOn'], ERRORS.validation),
    acquisitionMethod: nullableText(candidate['acquisitionMethod'], 120, ERRORS.validation),
    tags: normalizedStringArray(candidate['tags'], 20, 60, ERRORS.validation),
    notes: nullableText(candidate['notes'], 2_000, ERRORS.validation, true),
    catalogSource: normalizeCatalogSource(candidate['catalogSource']),
    fieldSources: Object.freeze(fieldSources),
  });
}

function normalizeGoal(value: unknown): LocalPilotBookGoalData {
  const candidate = exactRecord(
    value,
    ['sortOrder', 'successCriteria', 'title', 'type'],
    ERRORS.validation,
  );
  if (candidate['type'] !== 'reading' && candidate['type'] !== 'comprehension') {
    throw new LocalPilotBookValidationError();
  }
  return Object.freeze({
    type: candidate['type'],
    title: normalizedText(candidate['title'], 1, 160, ERRORS.validation),
    successCriteria: nullableText(candidate['successCriteria'], 1_000, ERRORS.validation, true),
    sortOrder: validInteger(candidate['sortOrder'], 0, 10_000, ERRORS.validation),
  });
}

function normalizeReadingEvent(value: unknown): LocalPilotBookReadingEventData {
  const candidate = exactRecord(
    value,
    ['comprehensionSignals', 'goalId', 'notes', 'observationStage', 'occurredOn', 'readingMode'],
    ERRORS.validation,
  );
  if (
    !LOCAL_PILOT_BOOK_READING_MODES.includes(candidate['readingMode'] as LocalPilotBookReadingMode)
  ) {
    throw new LocalPilotBookValidationError();
  }
  if (
    !LOCAL_PILOT_BOOK_OBSERVATION_STAGES.includes(
      candidate['observationStage'] as LocalPilotBookObservationStage,
    )
  ) {
    throw new LocalPilotBookValidationError();
  }
  const signalsValue = candidate['comprehensionSignals'];
  if (!Array.isArray(signalsValue) || signalsValue.length > 5) {
    throw new LocalPilotBookValidationError();
  }
  const signals = signalsValue.map((signal) => {
    if (
      !LOCAL_PILOT_BOOK_COMPREHENSION_SIGNALS.includes(signal as LocalPilotBookComprehensionSignal)
    ) {
      throw new LocalPilotBookValidationError();
    }
    return signal as LocalPilotBookComprehensionSignal;
  });
  if (new Set(signals).size !== signals.length) throw new LocalPilotBookValidationError();
  return Object.freeze({
    occurredOn: validDate(candidate['occurredOn'], ERRORS.validation),
    goalId:
      candidate['goalId'] === null ? null : validOpaqueId(candidate['goalId'], ERRORS.validation),
    readingMode: candidate['readingMode'] as LocalPilotBookReadingMode,
    observationStage: candidate['observationStage'] as LocalPilotBookObservationStage,
    comprehensionSignals: Object.freeze(signals),
    notes: nullableText(candidate['notes'], 2_000, ERRORS.validation, true),
  });
}

function normalizeCatalogSource(value: unknown): LocalPilotCatalogSource | null {
  if (value === null) return null;
  const candidate = exactRecord(
    value,
    ['candidateId', 'providerId', 'retrievedAt'],
    ERRORS.validation,
  );
  const retrievedAt = candidate['retrievedAt'];
  if (typeof retrievedAt !== 'string' || Number.isNaN(Date.parse(retrievedAt))) {
    throw new LocalPilotBookValidationError();
  }
  return Object.freeze({
    providerId: normalizedText(candidate['providerId'], 1, 80, ERRORS.validation),
    candidateId: normalizedText(candidate['candidateId'], 1, 200, ERRORS.validation),
    retrievedAt: new Date(retrievedAt).toISOString(),
  });
}

function normalizeFieldSource(value: unknown): LocalPilotFieldSource {
  const candidate = exactRecord(
    value,
    ['field', 'origin', 'providerId', 'sourceUrl'],
    ERRORS.validation,
  );
  if (candidate['origin'] !== 'user' && candidate['origin'] !== 'catalog') {
    throw new LocalPilotBookValidationError();
  }
  const providerId = nullableText(candidate['providerId'], 80, ERRORS.validation);
  const sourceUrl = nullableHttpsUrl(candidate['sourceUrl'], ERRORS.validation);
  if (
    (candidate['origin'] === 'user' && (providerId !== null || sourceUrl !== null)) ||
    (candidate['origin'] === 'catalog' && (providerId === null || sourceUrl === null))
  ) {
    throw new LocalPilotBookValidationError();
  }
  return Object.freeze({
    field: normalizedText(candidate['field'], 1, 80, ERRORS.validation),
    origin: candidate['origin'],
    providerId,
    sourceUrl,
  });
}

function normalizeIsbn(value: unknown, digits: 10 | 13): string | null {
  if (value === null) return null;
  const normalized = normalizedText(value, digits, digits, ERRORS.validation).toUpperCase();
  const pattern = digits === 10 ? /^\d{9}[\dX]$/u : /^\d{13}$/u;
  if (!pattern.test(normalized) || !hasValidIsbnChecksum(normalized)) {
    throw new LocalPilotBookValidationError();
  }
  return normalized;
}

function hasValidIsbnChecksum(value: string): boolean {
  if (value.length === 10) {
    const total = [...value].reduce((sum, character, index) => {
      const digit = character === 'X' ? 10 : Number(character);
      return sum + digit * (10 - index);
    }, 0);
    return total % 11 === 0;
  }
  const digits = [...value].map(Number);
  const weighted = digits
    .slice(0, 12)
    .reduce((sum, digit, index) => sum + digit * (index % 2 === 0 ? 1 : 3), 0);
  return digits[12] === (10 - (weighted % 10)) % 10;
}

function bookMatchesList(
  book: LocalPilotBook,
  holdingStatus: LocalPilotHoldingStatus | undefined,
  query: string | undefined,
): boolean {
  if (holdingStatus !== undefined && book.book.holdingStatus !== holdingStatus) return false;
  if (query === undefined) return true;
  const textQuery = normalizedResourceSearchText(query);
  const identityQuery = normalizedResourceIdentityText(query);
  const textFields = [
    book.book.title,
    book.book.subtitle,
    ...book.book.authors,
    ...book.book.translators,
    ...book.book.illustrators,
    book.book.publisher,
    book.book.series,
    book.book.bookType,
    ...book.book.subjects,
    ...book.book.tags,
  ].filter((value): value is string => value !== null);
  if (textFields.some((value) => normalizedResourceSearchText(value).includes(textQuery))) {
    return true;
  }
  if (
    identityQuery.length > 0 &&
    [book.book.isbn10, book.book.isbn13]
      .filter((value): value is string => value !== null)
      .some((value) => normalizedResourceIdentityText(value).includes(identityQuery))
  ) {
    return true;
  }
  const isbnQuery = identityQuery.toUpperCase();
  if (
    !(/^\d{9}[\dX]$/u.test(isbnQuery) || /^\d{13}$/u.test(isbnQuery)) ||
    !hasValidIsbnChecksum(isbnQuery)
  ) {
    return false;
  }
  const queryIsbns = equivalentIsbns({
    isbn10: isbnQuery.length === 10 ? isbnQuery : null,
    isbn13: isbnQuery.length === 13 ? isbnQuery : null,
  });
  return [...equivalentIsbns(book.book)].some((isbn) => queryIsbns.has(isbn));
}

function reviewBookDuplicates(
  input: Readonly<{
    principal: PrincipalTransactionScope;
    bookId: string;
    book: LocalPilotBookPayload;
  }>,
  records: readonly LocalPilotBook[],
) {
  const matches = records
    .filter(({ bookId }) => bookId !== input.bookId)
    .map((record) => bookDuplicateMatch(record, input.book))
    .filter((match): match is LocalPilotBookDuplicateMatch => match !== undefined);
  const duplicateConfirmation = resourceDuplicateConfirmation(
    'book',
    input.principal,
    input.bookId,
    input.book,
    matches,
    (match) => match.bookId,
  );
  return {
    matches: Object.freeze(matches),
    ...(duplicateConfirmation === undefined ? {} : { duplicateConfirmation }),
  };
}

function bookDuplicateMatch(
  existing: LocalPilotBook,
  candidate: LocalPilotBookPayload,
): LocalPilotBookDuplicateMatch | undefined {
  const existingIsbns = equivalentIsbns(existing.book);
  const candidateIsbns = equivalentIsbns(candidate);
  if ([...existingIsbns].some((isbn) => candidateIsbns.has(isbn))) {
    return freezeBookDuplicateMatch(existing, 'strong', 'equivalent_isbn');
  }
  if (
    normalizedResourceSearchText(existing.book.title) ===
    normalizedResourceSearchText(candidate.title)
  ) {
    return freezeBookDuplicateMatch(existing, 'weak', 'same_title');
  }
  return undefined;
}

function freezeBookDuplicateMatch(
  existing: LocalPilotBook,
  strength: LocalPilotDuplicateMatchStrength,
  reason: LocalPilotDuplicateMatchReason,
): LocalPilotBookDuplicateMatch {
  return Object.freeze({
    bookId: existing.bookId,
    version: existing.version,
    status: existing.status,
    holdingStatus: existing.book.holdingStatus,
    strength,
    reason,
    title: existing.book.title,
    updatedAt: existing.updatedAt,
  });
}

function equivalentIsbns(book: Pick<LocalPilotBookData, 'isbn10' | 'isbn13'>): ReadonlySet<string> {
  const values = new Set<string>();
  if (book.isbn13 !== null) values.add(book.isbn13);
  if (book.isbn10 !== null) {
    values.add(book.isbn10);
    const body = `978${book.isbn10.slice(0, 9)}`;
    const weighted = [...body].reduce(
      (sum, character, index) => sum + Number(character) * (index % 2 === 0 ? 1 : 3),
      0,
    );
    values.add(`${body}${(10 - (weighted % 10)) % 10}`);
  }
  return values;
}

function compareBookGoals(left: LocalPilotBookGoal, right: LocalPilotBookGoal): number {
  return (
    left.goal.sortOrder - right.goal.sortOrder ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.goalId.localeCompare(right.goalId)
  );
}

function bookAssistantResource(book: LocalPilotBook): LocalPilotBookAssistantResource {
  return Object.freeze({
    bookId: book.bookId,
    version: book.version,
    title: book.book.title,
    authors: Object.freeze(book.book.authors.slice(0, 3)),
    updatedAt: book.updatedAt,
  });
}

function bookAssistantMatchScore(book: LocalPilotBookData, terms: readonly string[]): number {
  const fields = [book.title, book.subtitle, ...book.authors, book.series, book.isbn10, book.isbn13]
    .filter((value): value is string => value !== null)
    .map(bookAssistantSearchText);
  let total = 0;
  for (const term of terms) {
    let best = 0;
    for (const [index, field] of fields.entries()) {
      const fieldWeight = Math.max(1, 10 - index);
      const strength = bookAssistantMatchStrength(field, term);
      best = Math.max(best, strength * 100 + fieldWeight);
    }
    total += best;
  }
  return total;
}

function bookAssistantMatchStrength(field: string, term: string): number {
  if (field === term) return 4;
  if (
    field.startsWith(term) ||
    (bookAssistantCharacterLength(field) >= 2 && term.startsWith(field))
  ) {
    return 3;
  }
  if (field.includes(term) || (bookAssistantCharacterLength(field) >= 2 && term.includes(field))) {
    return 2;
  }
  return 0;
}

function bookAssistantSearchText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function bookAssistantCharacterLength(value: string): number {
  return Array.from(value).length;
}

function bookAssistantNote(value: string | null): string | null {
  if (value === null) return null;
  const characters = Array.from(value);
  return characters.length <= ASSISTANT_CONTEXT_NOTE_MAX_CHARACTERS
    ? value
    : characters.slice(0, ASSISTANT_CONTEXT_NOTE_MAX_CHARACTERS).join('');
}

function compareBookAssistantCandidates(
  left: Readonly<{ resource: LocalPilotBookAssistantResource; score: number }>,
  right: Readonly<{ resource: LocalPilotBookAssistantResource; score: number }>,
): number {
  return (
    right.score - left.score ||
    compareBookAssistantDescendingText(left.resource.updatedAt, right.resource.updatedAt) ||
    compareBookAssistantDescendingText(left.resource.bookId, right.resource.bookId)
  );
}

function compareBookAssistantDescendingText(left: string, right: string): number {
  return left === right ? 0 : left > right ? -1 : 1;
}

function freezeBookAssistantContext(
  selector: LocalPilotBookAssistantContextSelector,
  resources: readonly LocalPilotBookAssistantResource[],
  events: readonly LocalPilotBookAssistantReadingEvent[],
  goals: readonly LocalPilotBookAssistantGoal[],
): LocalPilotBookAssistantContext {
  if (
    resources.length > LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_RESOURCES ||
    events.length > LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_EVENTS ||
    goals.length > LOCAL_PILOT_BOOK_ASSISTANT_CONTEXT_MAX_GOALS
  ) {
    throw new LocalPilotBookPersistenceError();
  }
  return Object.freeze({
    selector,
    resources: Object.freeze([...resources]),
    events: Object.freeze([...events]),
    goals: Object.freeze([...goals]),
  });
}

function flexibleRecord(value: unknown, allowedKeys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotBookValidationError();
  }
  const candidate = value as Record<string, unknown>;
  const keys = Reflect.ownKeys(candidate);
  if (
    keys.some(
      (key) =>
        typeof key !== 'string' ||
        !allowedKeys.includes(key) ||
        (Object.getOwnPropertyDescriptor(candidate, key)?.value === undefined &&
          key === 'principal'),
    ) ||
    !Object.hasOwn(candidate, 'principal')
  ) {
    throw new LocalPilotBookValidationError();
  }
  return candidate;
}
