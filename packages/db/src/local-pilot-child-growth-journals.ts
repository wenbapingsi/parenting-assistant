import { MissingFieldProtectorError, type FieldProtector } from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { createFamilyRecordAuthorityGuard } from './local-pilot-family-record-authority.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';
import {
  decodeEventCursor,
  exactRecord,
  normalizedStringArray,
  normalizedText,
  pageEventRows,
  postgresErrorCode,
  protectPayload,
  requireOccurredOnWithinConfirmedProfile,
  revealPayload,
  strictRepositoryOptions,
  validDate,
  validExpectedVersion,
  validIdempotencyKey,
  validLimit,
  validOpaqueId,
  validPrincipal,
  validProtectedRow,
  type ProtectedRow,
  type ResourceErrors,
  type ValidProtectedRow,
} from './local-pilot-child-resource-support.js';

const JOURNAL_SCHEMA_ID = 'child-growth-journal-entry/v1';
const JOURNAL_PURPOSE = 'local-pilot-child-growth-journal-entry:v1';
const DEFAULT_PAGE_LIMIT = 20;
const ASSISTANT_SCAN_PAGE_LIMIT = 20;

export const LOCAL_PILOT_CHILD_GROWTH_JOURNAL_MAX_RETAINED = 5_000;
export const LOCAL_PILOT_CHILD_GROWTH_JOURNAL_ASSISTANT_LIMIT_MAX = 5 as const;

export type LocalPilotChildGrowthJournalStatus = 'active' | 'archived';

export type LocalPilotChildGrowthJournalData = Readonly<{
  observedAt: string;
  interests: readonly string[];
  routineNotes: string;
}>;

export type LocalPilotChildGrowthJournal = Readonly<{
  journalId: string;
  version: number;
  status: LocalPilotChildGrowthJournalStatus;
  journal: LocalPilotChildGrowthJournalData;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
}>;

export type LocalPilotChildGrowthJournalPage = Readonly<{
  items: readonly LocalPilotChildGrowthJournal[];
  nextCursor?: string;
}>;

export type LocalPilotChildGrowthJournalAssistantFilter = 'interest' | 'routine' | 'all';

export type LocalPilotChildGrowthJournalAssistantEntry = Readonly<{
  journalId: string;
  version: number;
  observedOn: string;
  interests: readonly string[];
  routineNotes: string;
}>;

export type LocalPilotChildGrowthJournalAssistantContext = Readonly<{
  filter: LocalPilotChildGrowthJournalAssistantFilter;
  journals: readonly LocalPilotChildGrowthJournalAssistantEntry[];
}>;

export type ListLocalPilotChildGrowthJournalsInput = Readonly<{
  principal: PrincipalTransactionScope;
  status?: LocalPilotChildGrowthJournalStatus;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}>;

export type GetLocalPilotChildGrowthJournalInput = Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
}>;

export type GetActiveExactLocalPilotChildGrowthJournalInput = GetLocalPilotChildGrowthJournalInput &
  Readonly<{ version: number }>;

export type ReadLocalPilotChildGrowthJournalAssistantContextInput = Readonly<{
  principal: PrincipalTransactionScope;
  filter: LocalPilotChildGrowthJournalAssistantFilter;
  limit: number;
}>;

export type CreateLocalPilotChildGrowthJournalInput = Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  idempotencyKey: string;
  journal: LocalPilotChildGrowthJournalData;
}>;

export type UpdateLocalPilotChildGrowthJournalInput = Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  expectedVersion: number;
  journal: LocalPilotChildGrowthJournalData;
}>;

export type LocalPilotChildGrowthJournalLifecycleInput = Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  expectedVersion: number;
}>;

export type DeleteLocalPilotChildGrowthJournalInput = LocalPilotChildGrowthJournalLifecycleInput &
  Readonly<{ confirmPermanentDeletion: true }>;

export type PgLocalPilotChildGrowthJournalRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
}>;

export class LocalPilotChildGrowthJournalValidationError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_INVALID';
  constructor() {
    super('Local pilot child growth journal input is invalid');
    this.name = 'LocalPilotChildGrowthJournalValidationError';
  }
}

export class LocalPilotChildGrowthJournalAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_AUTHORITY_UNAVAILABLE';
  constructor() {
    super('Local pilot child growth journal authority is unavailable');
    this.name = 'LocalPilotChildGrowthJournalAuthorityError';
  }
}

export class LocalPilotChildGrowthJournalNotFoundError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_NOT_FOUND';
  constructor() {
    super('Local pilot child growth journal was not found');
    this.name = 'LocalPilotChildGrowthJournalNotFoundError';
  }
}

export class LocalPilotChildGrowthJournalVersionConflictError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_VERSION_CONFLICT';
  constructor() {
    super('Local pilot child growth journal version conflicts with current state');
    this.name = 'LocalPilotChildGrowthJournalVersionConflictError';
  }
}

export class LocalPilotChildGrowthJournalCapacityError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_CAPACITY_REACHED';
  constructor() {
    super('Local pilot child growth journal capacity has been reached');
    this.name = 'LocalPilotChildGrowthJournalCapacityError';
  }
}

export class LocalPilotChildGrowthJournalProfileRequiredError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_PROFILE_REQUIRED';
  constructor() {
    super('A confirmed child profile is required for child growth journals');
    this.name = 'LocalPilotChildGrowthJournalProfileRequiredError';
  }
}

export class LocalPilotChildGrowthJournalPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_PERSISTENCE_FAILED';
  constructor() {
    super('Local pilot child growth journal persistence failed');
    this.name = 'LocalPilotChildGrowthJournalPersistenceError';
  }
}

const requireAuthority = createFamilyRecordAuthorityGuard(
  LocalPilotChildGrowthJournalAuthorityError,
  LocalPilotChildGrowthJournalPersistenceError,
);

const ERRORS: ResourceErrors = Object.freeze({
  persistence: () => new LocalPilotChildGrowthJournalPersistenceError(),
  profileRequired: () => new LocalPilotChildGrowthJournalProfileRequiredError(),
  validation: () => new LocalPilotChildGrowthJournalValidationError(),
});

/** Household-scoped, encrypted and independently versioned growth-journal entries. */
export class PgLocalPilotChildGrowthJournalRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;

  constructor(options: PgLocalPilotChildGrowthJournalRepositoryOptions) {
    const candidate = strictRepositoryOptions<PgLocalPilotChildGrowthJournalRepositoryOptions>(
      options,
      ERRORS.persistence,
    );
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotChildGrowthJournalPersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
  }

  async list(
    input: ListLocalPilotChildGrowthJournalsInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournalPage> {
    const normalized = normalizeListInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:read');
        const result = await transaction.query<ProtectedRow>(
          `SELECT household_id, id, observed_on AS occurred_on, version, status,
                  payload_ciphertext, created_at, updated_at, archived_at
           FROM local_pilot_child_growth_journals
           WHERE household_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::date IS NULL OR observed_on >= $3::date)
             AND ($4::date IS NULL OR observed_on <= $4::date)
             AND (
               $5::date IS NULL
               OR (observed_on, created_at, id) < ($5::date, $6::timestamptz, $7::uuid)
             )
           ORDER BY observed_on DESC, created_at DESC, id DESC
           LIMIT $8`,
          [
            normalized.principal.householdId,
            normalized.status ?? null,
            normalized.from ?? null,
            normalized.to ?? null,
            normalized.cursor?.occurredOn ?? null,
            normalized.cursor?.createdAt ?? null,
            normalized.cursor?.id ?? null,
            normalized.limit + 1,
          ],
        );
        signal?.throwIfAborted();
        if (result.rowCount !== result.rows.length || result.rows.length > normalized.limit + 1) {
          throw new LocalPilotChildGrowthJournalPersistenceError();
        }
        const rows = result.rows.map((row) =>
          validProtectedRow(row, normalized.principal.householdId, ERRORS.persistence),
        );
        const journals = await Promise.all(rows.map((row) => this.#journalResult(row, signal)));
        return pageEventRows(rows, normalized.limit, journals, ERRORS.persistence);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async get(
    input: GetLocalPilotChildGrowthJournalInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal | undefined> {
    const normalized = normalizeIdentityInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:read');
        const row = await selectJournal(
          transaction,
          normalized.principal.householdId,
          normalized.journalId,
        );
        return row === undefined ? undefined : await this.#journalResult(row, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getLatestActive(
    principal: PrincipalTransactionScope,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal | undefined> {
    const normalized = validPrincipal(principal, ERRORS.validation);
    return this.#transactions.withPrincipalTransaction(
      normalized,
      async (transaction) => {
        await requireAuthority(transaction, normalized, 'growth_record:read');
        const result = await transaction.query<ProtectedRow>(
          `SELECT household_id, id, observed_on AS occurred_on, version, status,
                  payload_ciphertext, created_at, updated_at, archived_at
           FROM local_pilot_child_growth_journals
           WHERE household_id = $1 AND status = 'active'
           ORDER BY observed_on DESC, created_at DESC, id DESC
           LIMIT 1`,
          [normalized.householdId],
        );
        signal?.throwIfAborted();
        if (result.rowCount === 0 && result.rows.length === 0) return undefined;
        if (result.rowCount !== 1 || result.rows.length !== 1) {
          throw new LocalPilotChildGrowthJournalPersistenceError();
        }
        return await this.#journalResult(
          validProtectedRow(result.rows[0], normalized.householdId, ERRORS.persistence),
          signal,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  /**
   * Reads a small, newest-first active window for generation orchestration.
   * The filter is applied after authenticated decryption because neither
   * interests nor routine text is available to SQL in plaintext.
   */
  async readAssistantContext(
    input: ReadLocalPilotChildGrowthJournalAssistantContextInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournalAssistantContext> {
    const normalized = normalizeAssistantContextInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:read');
        const journals: LocalPilotChildGrowthJournalAssistantEntry[] = [];
        const seenJournalIds = new Set<string>();
        let cursor: Readonly<{ occurredOn: string; createdAt: string; id: string }> | undefined;
        let scanned = 0;
        while (
          journals.length < normalized.limit &&
          scanned < LOCAL_PILOT_CHILD_GROWTH_JOURNAL_MAX_RETAINED
        ) {
          const result = await transaction.query<ProtectedRow>(
            `SELECT household_id, id, observed_on AS occurred_on, version, status,
                    payload_ciphertext, created_at, updated_at, archived_at
             FROM local_pilot_child_growth_journals
             WHERE household_id = $1 AND status = 'active'
               AND (
                 $2::date IS NULL
                 OR (observed_on, created_at, id) < ($2::date, $3::timestamptz, $4::uuid)
               )
             ORDER BY observed_on DESC, created_at DESC, id DESC
             LIMIT $5`,
            [
              normalized.principal.householdId,
              cursor?.occurredOn ?? null,
              cursor?.createdAt ?? null,
              cursor?.id ?? null,
              ASSISTANT_SCAN_PAGE_LIMIT,
            ],
          );
          signal?.throwIfAborted();
          if (
            result.rowCount !== result.rows.length ||
            result.rows.length > ASSISTANT_SCAN_PAGE_LIMIT ||
            scanned + result.rows.length > LOCAL_PILOT_CHILD_GROWTH_JOURNAL_MAX_RETAINED
          ) {
            throw new LocalPilotChildGrowthJournalPersistenceError();
          }
          if (result.rows.length === 0) break;
          const rows = result.rows.map((candidate) =>
            validProtectedRow(candidate, normalized.principal.householdId, ERRORS.persistence),
          );
          scanned += rows.length;
          for (const row of rows) {
            if (seenJournalIds.has(row.id)) {
              throw new LocalPilotChildGrowthJournalPersistenceError();
            }
            seenJournalIds.add(row.id);
            const revealed = await this.#journalResult(row, signal);
            if (!assistantFilterMatches(normalized.filter, revealed.journal)) continue;
            journals.push(assistantEntry(revealed));
            if (journals.length === normalized.limit) break;
          }
          if (journals.length === normalized.limit || rows.length < ASSISTANT_SCAN_PAGE_LIMIT)
            break;
          const last = rows.at(-1);
          if (last === undefined || last.occurredOn === undefined) {
            throw new LocalPilotChildGrowthJournalPersistenceError();
          }
          cursor = Object.freeze({
            occurredOn: last.occurredOn,
            createdAt: last.createdAt,
            id: last.id,
          });
        }
        return Object.freeze({
          filter: normalized.filter,
          journals: Object.freeze(journals),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  /** Exact active reread used before inheriting a persisted turn source. */
  async getActiveExact(
    input: GetActiveExactLocalPilotChildGrowthJournalInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal | undefined> {
    const normalized = normalizeActiveExactInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:read');
        const result = await transaction.query<ProtectedRow>(
          `SELECT household_id, id, observed_on AS occurred_on, version, status,
                  payload_ciphertext, created_at, updated_at, archived_at
           FROM local_pilot_child_growth_journals
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'active'`,
          [normalized.principal.householdId, normalized.journalId, normalized.version],
        );
        signal?.throwIfAborted();
        if (result.rowCount === 0 && result.rows.length === 0) return undefined;
        if (result.rowCount !== 1 || result.rows.length !== 1) {
          throw new LocalPilotChildGrowthJournalPersistenceError();
        }
        return await this.#journalResult(
          validProtectedRow(result.rows[0], normalized.principal.householdId, ERRORS.persistence),
          signal,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async create(
    input: CreateLocalPilotChildGrowthJournalInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    const normalized = normalizeCreateInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:edit');
        const existing = await selectJournal(
          transaction,
          normalized.principal.householdId,
          normalized.journalId,
          true,
        );
        if (existing !== undefined) {
          const revealed = await this.#journalResult(existing, signal);
          if (JSON.stringify(revealed.journal) !== JSON.stringify(normalized.journal)) {
            throw new LocalPilotChildGrowthJournalVersionConflictError();
          }
          return revealed;
        }
        await requireOccurredOnWithinConfirmedProfile(
          transaction,
          this.#protector,
          normalized.principal,
          normalized.journal.observedAt,
          ERRORS,
          signal,
        );
        if (
          (await countJournals(transaction, normalized.principal.householdId)) >=
          LOCAL_PILOT_CHILD_GROWTH_JOURNAL_MAX_RETAINED
        ) {
          throw new LocalPilotChildGrowthJournalCapacityError();
        }
        const ciphertext = await protectPayload(
          this.#protector,
          JOURNAL_SCHEMA_ID,
          JOURNAL_PURPOSE,
          normalized.principal.householdId,
          normalized.journalId,
          normalized.journal,
          ERRORS.persistence,
        );
        signal?.throwIfAborted();
        let result;
        try {
          result = await transaction.query<ProtectedRow>(
            `INSERT INTO local_pilot_child_growth_journals
               (household_id, id, observed_on, version, status, payload_ciphertext,
                idempotency_key, created_by_member_id)
             VALUES ($1, $2, $3, 1, 'active', $4, $5, $6)
             RETURNING household_id, id, observed_on AS occurred_on, version, status,
                       payload_ciphertext, created_at, updated_at, archived_at`,
            [
              normalized.principal.householdId,
              normalized.journalId,
              normalized.journal.observedAt,
              Buffer.from(ciphertext),
              normalized.idempotencyKey,
              normalized.principal.memberId,
            ],
          );
        } catch (error) {
          signal?.throwIfAborted();
          if (postgresErrorCode(error) === '23505') {
            throw new LocalPilotChildGrowthJournalVersionConflictError();
          }
          throw new LocalPilotChildGrowthJournalPersistenceError();
        }
        return await this.#exactMutation(result, normalized.principal.householdId, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async update(
    input: UpdateLocalPilotChildGrowthJournalInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    const normalized = normalizeUpdateInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:edit');
        const current = await requiredJournal(
          transaction,
          normalized.principal.householdId,
          normalized.journalId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        requireActive(current);
        await requireOccurredOnWithinConfirmedProfile(
          transaction,
          this.#protector,
          normalized.principal,
          normalized.journal.observedAt,
          ERRORS,
          signal,
        );
        const ciphertext = await protectPayload(
          this.#protector,
          JOURNAL_SCHEMA_ID,
          JOURNAL_PURPOSE,
          normalized.principal.householdId,
          normalized.journalId,
          normalized.journal,
          ERRORS.persistence,
        );
        signal?.throwIfAborted();
        const result = await journalMutation(
          transaction,
          `UPDATE local_pilot_child_growth_journals
           SET observed_on = $4, version = version + 1, payload_ciphertext = $5,
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'active'
           RETURNING household_id, id, observed_on AS occurred_on, version, status,
                     payload_ciphertext, created_at, updated_at, archived_at`,
          [
            normalized.principal.householdId,
            normalized.journalId,
            normalized.expectedVersion,
            normalized.journal.observedAt,
            Buffer.from(ciphertext),
          ],
          signal,
        );
        return await this.#exactMutation(result, normalized.principal.householdId, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async archive(
    input: LocalPilotChildGrowthJournalLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    return await this.#lifecycle(input, 'active', 'archived', signal);
  }

  async restore(
    input: LocalPilotChildGrowthJournalLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    return await this.#lifecycle(input, 'archived', 'active', signal);
  }

  async deleteJournal(
    input: DeleteLocalPilotChildGrowthJournalInput,
    signal?: AbortSignal,
  ): Promise<void> {
    const normalized = normalizeDeleteInput(input);
    await this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:delete');
        const current = await requiredJournal(
          transaction,
          normalized.principal.householdId,
          normalized.journalId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        let result;
        try {
          result = await transaction.query(
            `DELETE FROM local_pilot_child_growth_journals
             WHERE household_id = $1 AND id = $2 AND version = $3`,
            [normalized.principal.householdId, normalized.journalId, normalized.expectedVersion],
          );
        } catch {
          signal?.throwIfAborted();
          throw new LocalPilotChildGrowthJournalPersistenceError();
        }
        signal?.throwIfAborted();
        if (result.rowCount !== 1 || result.rows.length !== 0) {
          throw new LocalPilotChildGrowthJournalVersionConflictError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #lifecycle(
    input: LocalPilotChildGrowthJournalLifecycleInput,
    from: LocalPilotChildGrowthJournalStatus,
    to: LocalPilotChildGrowthJournalStatus,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'growth_record:archive_restore');
        const current = await requiredJournal(
          transaction,
          normalized.principal.householdId,
          normalized.journalId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        if (validStatus(current.status) === to) return await this.#journalResult(current, signal);
        if (validStatus(current.status) !== from) {
          throw new LocalPilotChildGrowthJournalVersionConflictError();
        }
        const result = await journalMutation(
          transaction,
          `UPDATE local_pilot_child_growth_journals
           SET version = version + 1, status = $4,
               archived_at = CASE WHEN $4 = 'archived' THEN statement_timestamp() ELSE NULL END,
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = $5
           RETURNING household_id, id, observed_on AS occurred_on, version, status,
                     payload_ciphertext, created_at, updated_at, archived_at`,
          [
            normalized.principal.householdId,
            normalized.journalId,
            normalized.expectedVersion,
            to,
            from,
          ],
          signal,
        );
        return await this.#exactMutation(result, normalized.principal.householdId, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #exactMutation(
    result: Readonly<{ rowCount: number | null; rows: readonly ProtectedRow[] }>,
    householdId: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    signal?.throwIfAborted();
    if (result.rowCount !== 1 || result.rows.length !== 1) {
      throw new LocalPilotChildGrowthJournalVersionConflictError();
    }
    return await this.#journalResult(
      validProtectedRow(result.rows[0], householdId, ERRORS.persistence),
      signal,
    );
  }

  async #journalResult(
    row: ValidProtectedRow,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildGrowthJournal> {
    const journal = await revealPayload(
      this.#protector,
      JOURNAL_SCHEMA_ID,
      JOURNAL_PURPOSE,
      row,
      normalizeJournal,
      ERRORS.persistence,
      signal,
    );
    const status = validStatus(row.status);
    if (
      row.occurredOn !== journal.observedAt ||
      (status === 'active' && row.archivedAt !== undefined) ||
      (status === 'archived' && row.archivedAt === undefined)
    ) {
      throw new LocalPilotChildGrowthJournalPersistenceError();
    }
    return Object.freeze({
      journalId: row.id,
      version: row.version,
      status,
      journal,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.archivedAt === undefined ? {} : { archivedAt: row.archivedAt }),
    });
  }
}

async function selectJournal(
  transaction: Queryable,
  householdId: string,
  journalId: string,
  lock = false,
): Promise<ValidProtectedRow | undefined> {
  let result;
  try {
    result = await transaction.query<ProtectedRow>(
      `SELECT household_id, id, observed_on AS occurred_on, version, status,
              payload_ciphertext, created_at, updated_at, archived_at
       FROM local_pilot_child_growth_journals
       WHERE household_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
      [householdId, journalId],
    );
  } catch {
    throw new LocalPilotChildGrowthJournalPersistenceError();
  }
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotChildGrowthJournalPersistenceError();
  }
  return validProtectedRow(result.rows[0], householdId, ERRORS.persistence);
}

async function requiredJournal(
  transaction: Queryable,
  householdId: string,
  journalId: string,
  lock = false,
): Promise<ValidProtectedRow> {
  const row = await selectJournal(transaction, householdId, journalId, lock);
  if (row === undefined) throw new LocalPilotChildGrowthJournalNotFoundError();
  return row;
}

async function countJournals(transaction: Queryable, householdId: string): Promise<number> {
  try {
    const result = await transaction.query<{ count: unknown }>(
      `SELECT count(*)::text AS count
       FROM local_pilot_child_growth_journals
       WHERE household_id = $1`,
      [householdId],
    );
    const count = Number(result.rows[0]?.count);
    if (
      result.rowCount !== 1 ||
      result.rows.length !== 1 ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > LOCAL_PILOT_CHILD_GROWTH_JOURNAL_MAX_RETAINED
    ) {
      throw new LocalPilotChildGrowthJournalPersistenceError();
    }
    return count;
  } catch (error) {
    if (error instanceof LocalPilotChildGrowthJournalPersistenceError) throw error;
    throw new LocalPilotChildGrowthJournalPersistenceError();
  }
}

async function journalMutation(
  transaction: Queryable,
  sql: string,
  values: readonly unknown[],
  signal?: AbortSignal,
): Promise<Readonly<{ rowCount: number | null; rows: readonly ProtectedRow[] }>> {
  try {
    const result = await transaction.query<ProtectedRow>(sql, values);
    signal?.throwIfAborted();
    return result;
  } catch {
    signal?.throwIfAborted();
    throw new LocalPilotChildGrowthJournalPersistenceError();
  }
}

function requireVersion(row: ValidProtectedRow, expectedVersion: number): void {
  if (row.version !== expectedVersion) {
    throw new LocalPilotChildGrowthJournalVersionConflictError();
  }
}

function requireActive(row: ValidProtectedRow): void {
  if (validStatus(row.status) !== 'active') {
    throw new LocalPilotChildGrowthJournalVersionConflictError();
  }
}

function validStatus(value: unknown): LocalPilotChildGrowthJournalStatus {
  if (value !== 'active' && value !== 'archived') {
    throw new LocalPilotChildGrowthJournalPersistenceError();
  }
  return value;
}

function normalizeJournal(value: unknown): LocalPilotChildGrowthJournalData {
  const candidate = exactRecord(
    value,
    ['interests', 'observedAt', 'routineNotes'],
    ERRORS.validation,
  );
  return Object.freeze({
    observedAt: validDate(candidate['observedAt'], ERRORS.validation),
    interests: normalizedStringArray(candidate['interests'], 12, 80, ERRORS.validation),
    routineNotes: normalizedText(candidate['routineNotes'], 0, 2_000, ERRORS.validation, true),
  });
}

function normalizeListInput(input: ListLocalPilotChildGrowthJournalsInput): Readonly<{
  principal: PrincipalTransactionScope;
  status?: LocalPilotChildGrowthJournalStatus;
  from?: string;
  to?: string;
  cursor?: Readonly<{ occurredOn: string; createdAt: string; id: string }>;
  limit: number;
}> {
  const candidate = exactOptionalRecord(
    input,
    ['principal'],
    ['cursor', 'from', 'limit', 'status', 'to'],
  );
  const status = candidate['status'];
  if (status !== undefined && status !== 'active' && status !== 'archived') {
    throw new LocalPilotChildGrowthJournalValidationError();
  }
  const from = optionalDate(candidate['from']);
  const to = optionalDate(candidate['to']);
  const cursor =
    candidate['cursor'] === undefined
      ? undefined
      : decodeEventCursor(candidate['cursor'], ERRORS.validation);
  if (from !== undefined && to !== undefined && from > to) {
    throw new LocalPilotChildGrowthJournalValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    ...(status === undefined ? {} : { status }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(cursor === undefined ? {} : { cursor }),
    limit:
      candidate['limit'] === undefined
        ? DEFAULT_PAGE_LIMIT
        : validLimit(candidate['limit'], ERRORS.validation),
  });
}

function normalizeIdentityInput(input: GetLocalPilotChildGrowthJournalInput): Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
}> {
  const candidate = exactRecord(input, ['journalId', 'principal'], ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    journalId: validOpaqueId(candidate['journalId'], ERRORS.validation),
  });
}

function normalizeActiveExactInput(
  input: GetActiveExactLocalPilotChildGrowthJournalInput,
): Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  version: number;
}> {
  const candidate = exactRecord(input, ['journalId', 'principal', 'version'], ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    journalId: validOpaqueId(candidate['journalId'], ERRORS.validation),
    version: validExpectedVersion(candidate['version'], ERRORS.validation),
  });
}

function normalizeAssistantContextInput(
  input: ReadLocalPilotChildGrowthJournalAssistantContextInput,
): Readonly<{
  principal: PrincipalTransactionScope;
  filter: LocalPilotChildGrowthJournalAssistantFilter;
  limit: number;
}> {
  const candidate = exactRecord(input, ['filter', 'limit', 'principal'], ERRORS.validation);
  const filter = candidate['filter'];
  const limit = candidate['limit'];
  if (
    (filter !== 'interest' && filter !== 'routine' && filter !== 'all') ||
    !Number.isSafeInteger(limit) ||
    (limit as number) < 1 ||
    (limit as number) > LOCAL_PILOT_CHILD_GROWTH_JOURNAL_ASSISTANT_LIMIT_MAX
  ) {
    throw new LocalPilotChildGrowthJournalValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    filter,
    limit: limit as number,
  });
}

function assistantFilterMatches(
  filter: LocalPilotChildGrowthJournalAssistantFilter,
  journal: LocalPilotChildGrowthJournalData,
): boolean {
  if (filter === 'interest') return journal.interests.length > 0;
  if (filter === 'routine') return journal.routineNotes.length > 0;
  return true;
}

function assistantEntry(
  journal: LocalPilotChildGrowthJournal,
): LocalPilotChildGrowthJournalAssistantEntry {
  if (journal.status !== 'active') throw new LocalPilotChildGrowthJournalPersistenceError();
  return Object.freeze({
    journalId: journal.journalId,
    version: journal.version,
    observedOn: journal.journal.observedAt,
    interests: journal.journal.interests,
    routineNotes: journal.journal.routineNotes,
  });
}

function normalizeCreateInput(input: CreateLocalPilotChildGrowthJournalInput): Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  idempotencyKey: string;
  journal: LocalPilotChildGrowthJournalData;
}> {
  const candidate = exactRecord(
    input,
    ['idempotencyKey', 'journal', 'journalId', 'principal'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    journalId: validOpaqueId(candidate['journalId'], ERRORS.validation),
    idempotencyKey: validIdempotencyKey(candidate['idempotencyKey'], ERRORS.validation),
    journal: normalizeJournal(candidate['journal']),
  });
}

function normalizeUpdateInput(input: UpdateLocalPilotChildGrowthJournalInput): Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  expectedVersion: number;
  journal: LocalPilotChildGrowthJournalData;
}> {
  const candidate = exactRecord(
    input,
    ['expectedVersion', 'journal', 'journalId', 'principal'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    journalId: validOpaqueId(candidate['journalId'], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
    journal: normalizeJournal(candidate['journal']),
  });
}

function normalizeLifecycleInput(input: LocalPilotChildGrowthJournalLifecycleInput): Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  expectedVersion: number;
}> {
  const candidate = exactRecord(
    input,
    ['expectedVersion', 'journalId', 'principal'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    journalId: validOpaqueId(candidate['journalId'], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
  });
}

function normalizeDeleteInput(input: DeleteLocalPilotChildGrowthJournalInput): Readonly<{
  principal: PrincipalTransactionScope;
  journalId: string;
  expectedVersion: number;
}> {
  const candidate = exactRecord(
    input,
    ['confirmPermanentDeletion', 'expectedVersion', 'journalId', 'principal'],
    ERRORS.validation,
  );
  if (candidate['confirmPermanentDeletion'] !== true) {
    throw new LocalPilotChildGrowthJournalValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    journalId: validOpaqueId(candidate['journalId'], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
  });
}

function optionalDate(value: unknown): string | undefined {
  return value === undefined ? undefined : validDate(value, ERRORS.validation);
}

function exactOptionalRecord(
  value: unknown,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotChildGrowthJournalValidationError();
  }
  const candidate = value as Record<string, unknown>;
  const keys = Reflect.ownKeys(candidate);
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  if (
    keys.some((key) => {
      if (typeof key !== 'string' || !allowed.has(key)) return true;
      const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
      return descriptor === undefined || !Object.hasOwn(descriptor, 'value');
    }) ||
    requiredKeys.some((key) => !Object.hasOwn(candidate, key))
  ) {
    throw new LocalPilotChildGrowthJournalValidationError();
  }
  return candidate;
}
