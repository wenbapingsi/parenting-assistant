import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';
import type { LocalPilotMemberAuthority } from './local-pilot-turns.js';

const MAX_CIPHERTEXT_BYTES = 16 * 1024;
const PAF2_MAGIC = Buffer.from('PAF2', 'ascii');
const PAF2_MINIMUM_BYTES = 4 + 1 + 1 + 12 + 16;
const PAF2_KEY_ID_MAX_BYTES = 31;
const PAF2_KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
const PROFILE_PROTECTION_PURPOSE = 'local-pilot-child-profile:v1';
const MAX_PROFILE_VERSION = 2_147_483_647;
const PROFILE_IDENTITY_KEYS = ['birthDate', 'nickname'] as const;
const PROFILE_KEYS = ['birthDate', 'interests', 'nickname', 'observedAt', 'routineNotes'] as const;
const LEGACY_PROFILE_KEYS = ['birthDate', 'interests', 'nickname', 'routineNotes'] as const;

export const LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT = 10 as const;
export const LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS = Object.freeze([
  'replaced_draft',
  'replaced_confirmed',
  'discarded_draft',
  'deactivated_confirmed',
  'legacy_superseded',
] as const);
export type LocalPilotChildProfileRetirementReason =
  (typeof LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS)[number];

export type LocalPilotChildProfileIdentityData = Readonly<{
  nickname: string;
  birthDate: string;
}>;

export type LocalPilotChildProfileLegacyObservationData = Readonly<{
  /** Calendar date when the time-varying interests and routine were observed. */
  observedAt: string;
  interests: readonly string[];
  routineNotes: string;
}>;

export type LocalPilotChildProfileCompleteData = LocalPilotChildProfileIdentityData &
  LocalPilotChildProfileLegacyObservationData;

/**
 * The active child profile owns only fixed identity data. Versions written before
 * native growth journals may additionally carry one legacy observation so those
 * encrypted revisions remain readable without manufacturing a first journal.
 */
export type LocalPilotChildProfileData =
  LocalPilotChildProfileIdentityData | LocalPilotChildProfileCompleteData;

export type LocalPilotChildProfile = Readonly<{
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  profile: LocalPilotChildProfileData;
  updatedAt: string;
  confirmedAt?: string;
  retirementReason?: LocalPilotChildProfileRetirementReason;
  retiredAt?: string;
}>;

export type LocalPilotChildProfileState = Readonly<{
  version: number;
  draft?: LocalPilotChildProfile;
  confirmed?: LocalPilotChildProfile;
  /** Newest-first, includes active rows and is capped independently of current projections. */
  history: readonly LocalPilotChildProfile[];
}>;

export type GetLocalPilotChildProfileStateInput = Readonly<{
  principal: PrincipalTransactionScope;
}>;

export type SaveLocalPilotChildProfileDraftInput = Readonly<{
  action?: 'edit_observations';
  principal: PrincipalTransactionScope;
  expectedVersion: number;
  profile: LocalPilotChildProfileData;
}>;

export type ConfirmLocalPilotChildProfileDraftInput = Readonly<{
  principal: PrincipalTransactionScope;
  expectedVersion: number;
}>;

export type DiscardLocalPilotChildProfileDraftInput = ConfirmLocalPilotChildProfileDraftInput;
export type DeactivateLocalPilotChildProfileConfirmedInput = Readonly<{
  principal: PrincipalTransactionScope;
  /** The version of the confirmed revision being deactivated, not the state high-water mark. */
  expectedVersion: number;
}>;

export type PgLocalPilotChildProfileRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
}>;

export class LocalPilotChildProfileValidationError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_PROFILE_INVALID';

  constructor() {
    super('Local pilot child profile input is invalid');
    this.name = 'LocalPilotChildProfileValidationError';
  }
}

export class LocalPilotChildProfileAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_PROFILE_AUTHORITY_UNAVAILABLE';

  constructor() {
    super('Local pilot child profile authority is unavailable');
    this.name = 'LocalPilotChildProfileAuthorityError';
  }
}

export class LocalPilotChildProfileVersionConflictError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_PROFILE_VERSION_CONFLICT';

  constructor() {
    super('Local pilot child profile version conflicts with current state');
    this.name = 'LocalPilotChildProfileVersionConflictError';
  }
}

export class LocalPilotChildProfilePersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_CHILD_PROFILE_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot child profile persistence failed');
    this.name = 'LocalPilotChildProfilePersistenceError';
  }
}

type LocalPilotChildProfileRow = Readonly<{
  household_id: unknown;
  version: unknown;
  status: unknown;
  profile_ciphertext: unknown;
  updated_at: unknown;
  confirmed_by_member_id: unknown;
  confirmed_at: unknown;
  retirement_reason: unknown;
  retired_at: unknown;
  retired_by_member_id: unknown;
  latest_version?: unknown;
  history_rank?: unknown;
}>;

type ValidLocalPilotChildProfileRow = Readonly<{
  household_id: string;
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  profile_ciphertext: Uint8Array;
  updated_at: string;
  confirmed_by_member_id?: string;
  confirmed_at?: string;
  retirement_reason?: LocalPilotChildProfileRetirementReason;
  retired_at?: string;
  retired_by_member_id?: string;
  latest_version?: number;
  history_rank?: number;
}>;

/** Shared, encrypted child-profile revisions for the standalone local alpha. */
export class PgLocalPilotChildProfileRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;

  constructor(options: PgLocalPilotChildProfileRepositoryOptions) {
    const candidate = strictOptions(options);
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
  }

  async getState(
    input: GetLocalPilotChildProfileStateInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    const principal = normalizeStateInput(input);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, principal, false);
        signal?.throwIfAborted();
        return await this.#readState(transaction, principal, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getConfirmed(
    principal: PrincipalTransactionScope,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfile | undefined> {
    const normalized = validPrincipal(principal);
    return this.#transactions.withPrincipalTransaction(
      normalized,
      async (transaction) => {
        await requireActiveAuthority(transaction, normalized, false);
        signal?.throwIfAborted();
        const rows = await selectStateRows(transaction, normalized);
        const confirmedRow = rows.find(({ status }) => status === 'confirmed');
        if (confirmedRow === undefined) return undefined;
        return await this.#reveal(confirmedRow, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async saveDraft(
    input: SaveLocalPilotChildProfileDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    const normalized = normalizeSaveInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const role = await requireActiveAuthority(transaction, normalized.principal, true);
        if (!normalized.observationsOnly && role !== 'primary_guardian') {
          throw new LocalPilotChildProfileAuthorityError();
        }
        signal?.throwIfAborted();
        const currentRows = await selectStateRows(transaction, normalized.principal);
        const currentVersion = stateVersion(currentRows);
        if (
          currentVersion !== normalized.expectedVersion ||
          currentVersion >= MAX_PROFILE_VERSION
        ) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        if (normalized.observationsOnly) {
          const source =
            currentRows.find((row) => row.status === 'draft') ??
            currentRows.find((row) => row.status === 'confirmed');
          if (source === undefined || !('observedAt' in normalized.profile)) {
            throw new LocalPilotChildProfileAuthorityError();
          }
          const { profile } = await this.#reveal(source, signal);
          if (
            normalized.profile.nickname !== profile.nickname ||
            normalized.profile.birthDate !== profile.birthDate
          ) {
            throw new LocalPilotChildProfileAuthorityError();
          }
        }
        const nextVersion = currentVersion + 1;
        const ciphertext = await this.#protect(
          canonicalProfileEnvelope(normalized.profile),
          profileProtectionContext(normalized.principal.householdId, nextVersion),
        );
        signal?.throwIfAborted();

        try {
          const superseded = await transaction.query(
            `UPDATE local_pilot_child_profile_revisions
             SET status = 'superseded', retirement_reason = 'replaced_draft',
                 retired_at = statement_timestamp(), retired_by_member_id = $2,
                 updated_at = statement_timestamp()
             WHERE household_id = $1 AND status = 'draft'`,
            [normalized.principal.householdId, normalized.principal.memberId],
          );
          if (
            superseded.rowCount !== currentRows.filter(({ status }) => status === 'draft').length
          ) {
            throw new LocalPilotChildProfilePersistenceError();
          }
          const inserted = await transaction.query<LocalPilotChildProfileRow>(
            `INSERT INTO local_pilot_child_profile_revisions
               (household_id, version, status, profile_ciphertext, created_by_member_id)
             VALUES ($1, $2, 'draft', $3, $4)
             RETURNING household_id, version, status, profile_ciphertext, updated_at,
                       confirmed_by_member_id, confirmed_at, retirement_reason,
                       retired_at, retired_by_member_id`,
            [
              normalized.principal.householdId,
              nextVersion,
              Buffer.from(ciphertext),
              normalized.principal.memberId,
            ],
          );
          signal?.throwIfAborted();
          if (inserted.rowCount !== 1 || inserted.rows.length !== 1) {
            throw new LocalPilotChildProfilePersistenceError();
          }
          validRow(inserted.rows[0], normalized.principal.householdId);
          return await this.#readState(transaction, normalized.principal, signal);
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof LocalPilotChildProfilePersistenceError) throw error;
          throw new LocalPilotChildProfilePersistenceError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }

  async confirmDraft(
    input: ConfirmLocalPilotChildProfileDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    const normalized = normalizeConfirmInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const authority = await requireActiveAuthority(transaction, normalized.principal, true);
        if (authority === 'caregiver') throw new LocalPilotChildProfileAuthorityError();
        signal?.throwIfAborted();
        const currentRows = await selectStateRows(transaction, normalized.principal);
        const draft = currentRows.find(({ status }) => status === 'draft');
        const currentConfirmed = currentRows.find(({ status }) => status === 'confirmed');
        if (
          draft === undefined &&
          currentConfirmed?.version === normalized.expectedVersion &&
          stateVersion(currentRows) === normalized.expectedVersion
        ) {
          return await this.#readState(transaction, normalized.principal, signal);
        }
        if (
          stateVersion(currentRows) !== normalized.expectedVersion ||
          draft?.version !== normalized.expectedVersion
        ) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        let updated;
        try {
          const superseded = await transaction.query(
            `UPDATE local_pilot_child_profile_revisions
             SET status = 'superseded', retirement_reason = 'replaced_confirmed',
                 retired_at = statement_timestamp(), retired_by_member_id = $2,
                 updated_at = statement_timestamp()
             WHERE household_id = $1 AND status = 'confirmed'`,
            [normalized.principal.householdId, normalized.principal.memberId],
          );
          if (superseded.rowCount !== (currentConfirmed === undefined ? 0 : 1)) {
            throw new LocalPilotChildProfilePersistenceError();
          }
          updated = await transaction.query<LocalPilotChildProfileRow>(
            `UPDATE local_pilot_child_profile_revisions
             SET status = 'confirmed', confirmed_by_member_id = $3,
                 confirmed_at = statement_timestamp(), updated_at = statement_timestamp()
             WHERE household_id = $1 AND version = $2 AND status = 'draft'
             RETURNING household_id, version, status, profile_ciphertext, updated_at,
                       confirmed_by_member_id, confirmed_at, retirement_reason,
                       retired_at, retired_by_member_id`,
            [
              normalized.principal.householdId,
              normalized.expectedVersion,
              normalized.principal.memberId,
            ],
          );
          signal?.throwIfAborted();
        } catch {
          signal?.throwIfAborted();
          throw new LocalPilotChildProfilePersistenceError();
        }
        if (updated.rowCount !== 1 || updated.rows.length !== 1) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        validRow(updated.rows[0], normalized.principal.householdId);
        return await this.#readState(transaction, normalized.principal, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async discardDraft(
    input: DiscardLocalPilotChildProfileDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        if (
          (await requireActiveAuthority(transaction, normalized.principal, true)) !==
          'primary_guardian'
        ) {
          throw new LocalPilotChildProfileAuthorityError();
        }
        signal?.throwIfAborted();
        const rows = await selectStateRows(transaction, normalized.principal);
        if (stateVersion(rows) !== normalized.expectedVersion) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        const draft = rows.find(({ status }) => status === 'draft');
        if (draft === undefined) {
          const retry = rows.find(
            (row) =>
              row.version === normalized.expectedVersion &&
              row.status === 'superseded' &&
              row.retirement_reason === 'discarded_draft',
          );
          if (retry === undefined) throw new LocalPilotChildProfileVersionConflictError();
          return await this.#readState(transaction, normalized.principal, signal);
        }
        const updated = await safeProfileMutation(
          transaction,
          `UPDATE local_pilot_child_profile_revisions
           SET status = 'superseded', retirement_reason = 'discarded_draft',
               retired_at = statement_timestamp(), retired_by_member_id = $3,
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND version = $2 AND status = 'draft'`,
          [normalized.principal.householdId, draft.version, normalized.principal.memberId],
          signal,
        );
        if (updated !== 1) throw new LocalPilotChildProfileVersionConflictError();
        return await this.#readState(transaction, normalized.principal, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async deactivateConfirmed(
    input: DeactivateLocalPilotChildProfileConfirmedInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const authority = await requireActiveAuthority(transaction, normalized.principal, true);
        if (authority === 'caregiver') throw new LocalPilotChildProfileAuthorityError();
        signal?.throwIfAborted();
        const rows = await selectStateRows(transaction, normalized.principal);
        const confirmed = rows.find(({ status }) => status === 'confirmed');
        if (confirmed === undefined) {
          const retry = await selectExactDeactivatedRevision(
            transaction,
            normalized.principal,
            normalized.expectedVersion,
            signal,
          );
          if (retry === undefined) throw new LocalPilotChildProfileVersionConflictError();
          return await this.#readState(transaction, normalized.principal, signal);
        }
        if (confirmed.version !== normalized.expectedVersion) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        const updated = await safeProfileMutation(
          transaction,
          `UPDATE local_pilot_child_profile_revisions
           SET status = 'superseded', retirement_reason = 'deactivated_confirmed',
               retired_at = statement_timestamp(), retired_by_member_id = $3,
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND version = $2 AND status = 'confirmed'`,
          [normalized.principal.householdId, confirmed.version, normalized.principal.memberId],
          signal,
        );
        if (updated !== 1) throw new LocalPilotChildProfileVersionConflictError();
        return await this.#readState(transaction, normalized.principal, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #readState(
    transaction: Queryable,
    principal: PrincipalTransactionScope,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfileState> {
    const rows = await selectStateRows(transaction, principal);
    signal?.throwIfAborted();
    const draftRow = rows.find(({ status }) => status === 'draft');
    const confirmedRow = rows.find(({ status }) => status === 'confirmed');
    const historyRows = rows
      .filter(
        (row) =>
          row.history_rank !== undefined &&
          row.history_rank <= LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT,
      )
      .sort((left, right) => right.version - left.version);
    const [draft, confirmed, history] = await Promise.all([
      draftRow === undefined ? undefined : this.#reveal(draftRow, signal),
      confirmedRow === undefined ? undefined : this.#reveal(confirmedRow, signal),
      Promise.all(historyRows.map((row) => this.#reveal(row, signal))),
    ]);
    signal?.throwIfAborted();
    return stateResult(stateVersion(rows), draft, confirmed, history);
  }

  async #protect(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    try {
      return validPaf2Ciphertext(await this.#protector.protectString(plaintext, context));
    } catch (error) {
      if (error instanceof LocalPilotChildProfilePersistenceError) throw error;
      throw new LocalPilotChildProfilePersistenceError();
    }
  }

  async #reveal(
    row: ValidLocalPilotChildProfileRow,
    signal?: AbortSignal,
  ): Promise<LocalPilotChildProfile> {
    try {
      const plaintext = await this.#protector.revealString(
        row.profile_ciphertext,
        profileProtectionContext(row.household_id, row.version),
      );
      signal?.throwIfAborted();
      const profile = parseCanonicalLocalPilotChildProfileEnvelope(
        plaintext,
        (row.confirmed_at ?? row.updated_at).slice(0, 10),
      );
      return Object.freeze({
        version: row.version,
        status: row.status,
        profile,
        updatedAt: row.updated_at,
        ...(row.confirmed_at === undefined ? {} : { confirmedAt: row.confirmed_at }),
        ...(row.retirement_reason === undefined ? {} : { retirementReason: row.retirement_reason }),
        ...(row.retired_at === undefined ? {} : { retiredAt: row.retired_at }),
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof FieldProtectionIntegrityError) {
        throw new LocalPilotChildProfilePersistenceError();
      }
      if (error instanceof LocalPilotChildProfilePersistenceError) throw error;
      throw new LocalPilotChildProfilePersistenceError();
    }
  }
}

async function selectExactDeactivatedRevision(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  version: number,
  signal?: AbortSignal,
): Promise<ValidLocalPilotChildProfileRow | undefined> {
  try {
    const result = await transaction.query<LocalPilotChildProfileRow>(
      `SELECT household_id, version, status, profile_ciphertext, updated_at,
              confirmed_by_member_id, confirmed_at, retirement_reason,
              retired_at, retired_by_member_id
       FROM local_pilot_child_profile_revisions
       WHERE household_id = $1 AND version = $2
         AND status = 'superseded'
         AND retirement_reason = 'deactivated_confirmed'`,
      [principal.householdId, version],
    );
    signal?.throwIfAborted();
    if (result.rowCount === 0 && result.rows.length === 0) return undefined;
    if (result.rowCount !== 1 || result.rows.length !== 1) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    const row = validRow(result.rows[0], principal.householdId);
    if (
      row.version !== version ||
      row.status !== 'superseded' ||
      row.retirement_reason !== 'deactivated_confirmed'
    ) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    return row;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof LocalPilotChildProfilePersistenceError) throw error;
    throw new LocalPilotChildProfilePersistenceError();
  }
}

async function requireActiveAuthority(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  exclusiveHouseholdLock: boolean,
): Promise<LocalPilotMemberAuthority['role']> {
  try {
    const household = await transaction.query<{ id: string }>(
      `SELECT household.id
       FROM local_pilot_households AS household
       WHERE household.id = $1
         AND household.status = 'active'
         AND household.stop_use_epoch = 0
       ${exclusiveHouseholdLock ? 'FOR UPDATE OF household' : 'FOR SHARE OF household'}`,
      [principal.householdId],
    );
    if (household.rowCount !== 1 || household.rows.length !== 1) {
      throw new LocalPilotChildProfileAuthorityError();
    }
    const member = await transaction.query<{ role: unknown }>(
      `SELECT member.role
       FROM local_pilot_members AS member
       WHERE member.household_id = $1
         AND member.id = $2
         AND member.status = 'active'
         AND member.revoked_at IS NULL
       FOR SHARE OF member`,
      [principal.householdId, principal.memberId],
    );
    const role = member.rows[0]?.role;
    if (
      member.rowCount !== 1 ||
      member.rows.length !== 1 ||
      (role !== 'primary_guardian' && role !== 'co_guardian' && role !== 'caregiver')
    ) {
      throw new LocalPilotChildProfileAuthorityError();
    }
    return role;
  } catch (error) {
    if (error instanceof LocalPilotChildProfileAuthorityError) throw error;
    throw new LocalPilotChildProfilePersistenceError();
  }
}

async function safeProfileMutation(
  transaction: Queryable,
  sql: string,
  values: readonly unknown[],
  signal?: AbortSignal,
): Promise<number> {
  try {
    const result = await transaction.query(sql, values);
    signal?.throwIfAborted();
    if (result.rowCount === null || result.rowCount < 0 || result.rows.length !== 0) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    return result.rowCount;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof LocalPilotChildProfilePersistenceError) throw error;
    throw new LocalPilotChildProfilePersistenceError();
  }
}

async function selectStateRows(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
): Promise<readonly ValidLocalPilotChildProfileRow[]> {
  try {
    const result = await transaction.query<LocalPilotChildProfileRow>(
      `WITH revisions AS (
         SELECT household_id, version, status, profile_ciphertext, updated_at,
                confirmed_by_member_id, confirmed_at, retirement_reason,
                retired_at, retired_by_member_id,
                max(version) OVER () AS latest_version,
                row_number() OVER (ORDER BY version DESC) AS history_rank
         FROM local_pilot_child_profile_revisions
         WHERE household_id = $1
       )
       SELECT household_id, version, status, profile_ciphertext, updated_at,
              confirmed_by_member_id, confirmed_at, retirement_reason,
              retired_at, retired_by_member_id, latest_version, history_rank
       FROM revisions
       WHERE history_rank <= 10 OR status IN ('draft', 'confirmed')
       ORDER BY version DESC`,
      [principal.householdId],
    );
    if (result.rowCount !== result.rows.length || result.rows.length > 12) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    const rows = result.rows.map((row) => validRow(row, principal.householdId));
    const versions = new Set(rows.map(({ version }) => version));
    if (
      versions.size !== rows.length ||
      rows.filter(({ status }) => status === 'draft').length > 1 ||
      rows.filter(({ status }) => status === 'confirmed').length > 1 ||
      rows.some(({ latest_version }) => latest_version !== rows[0]?.latest_version)
    ) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    return Object.freeze(rows);
  } catch (error) {
    if (error instanceof LocalPilotChildProfilePersistenceError) throw error;
    throw new LocalPilotChildProfilePersistenceError();
  }
}

function stateVersion(rows: readonly ValidLocalPilotChildProfileRow[]): number {
  return rows[0]?.latest_version ?? 0;
}

function stateResult(
  version: number,
  draft: LocalPilotChildProfile | undefined,
  confirmed: LocalPilotChildProfile | undefined,
  history: readonly LocalPilotChildProfile[],
): LocalPilotChildProfileState {
  return Object.freeze({
    version,
    ...(draft === undefined ? {} : { draft }),
    ...(confirmed === undefined ? {} : { confirmed }),
    history: Object.freeze([...history]),
  });
}

function validRow(
  candidate: LocalPilotChildProfileRow | undefined,
  householdId: string,
): ValidLocalPilotChildProfileRow {
  const version = parseVersion(candidate?.version);
  const status = candidate?.status;
  if (
    candidate === undefined ||
    candidate.household_id !== householdId ||
    (status !== 'draft' && status !== 'confirmed' && status !== 'superseded')
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const updatedAt = canonicalTimestamp(candidate.updated_at);
  const confirmedAt =
    candidate.confirmed_at === null ? undefined : canonicalTimestamp(candidate.confirmed_at);
  const confirmedByMemberId = optionalMemberId(candidate.confirmed_by_member_id);
  const retirementReason = optionalRetirementReason(candidate.retirement_reason);
  const retiredAt =
    candidate.retired_at === null ? undefined : canonicalTimestamp(candidate.retired_at);
  const retiredByMemberId = optionalMemberId(candidate.retired_by_member_id);
  const latestVersion =
    candidate.latest_version === undefined ? undefined : parseVersion(candidate.latest_version);
  const historyRank =
    candidate.history_rank === undefined
      ? undefined
      : positiveBoundedInteger(candidate.history_rank, MAX_PROFILE_VERSION);
  if (
    (confirmedAt === undefined) !== (confirmedByMemberId === undefined) ||
    (retiredAt === undefined) !== (retirementReason === undefined) ||
    (status !== 'superseded' &&
      (retirementReason !== undefined || retiredByMemberId !== undefined)) ||
    (status === 'draft' && confirmedAt !== undefined) ||
    (status === 'confirmed' && confirmedAt === undefined) ||
    (status === 'superseded' && retirementReason === undefined) ||
    (retirementReason === 'legacy_superseded' && retiredByMemberId !== undefined) ||
    (retirementReason !== undefined &&
      retirementReason !== 'legacy_superseded' &&
      retiredByMemberId === undefined) ||
    ((retirementReason === 'replaced_draft' || retirementReason === 'discarded_draft') &&
      confirmedAt !== undefined) ||
    ((retirementReason === 'replaced_confirmed' || retirementReason === 'deactivated_confirmed') &&
      confirmedAt === undefined) ||
    (confirmedAt !== undefined && confirmedAt > updatedAt) ||
    (retiredAt !== undefined && retiredAt > updatedAt) ||
    (confirmedAt !== undefined && retiredAt !== undefined && confirmedAt > retiredAt) ||
    (latestVersion === undefined) !== (historyRank === undefined) ||
    (latestVersion !== undefined && version > latestVersion)
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    household_id: householdId,
    version,
    status,
    profile_ciphertext: validPaf2Ciphertext(candidate.profile_ciphertext),
    updated_at: updatedAt,
    ...(confirmedByMemberId === undefined ? {} : { confirmed_by_member_id: confirmedByMemberId }),
    ...(confirmedAt === undefined ? {} : { confirmed_at: confirmedAt }),
    ...(retirementReason === undefined ? {} : { retirement_reason: retirementReason }),
    ...(retiredAt === undefined ? {} : { retired_at: retiredAt }),
    ...(retiredByMemberId === undefined ? {} : { retired_by_member_id: retiredByMemberId }),
    ...(latestVersion === undefined ? {} : { latest_version: latestVersion }),
    ...(historyRank === undefined ? {} : { history_rank: historyRank }),
  });
}

function normalizeStateInput(
  input: GetLocalPilotChildProfileStateInput,
): PrincipalTransactionScope {
  const candidate = exactRecord(input, ['principal']);
  return validPrincipal(candidate['principal']);
}

function normalizeSaveInput(input: SaveLocalPilotChildProfileDraftInput): Readonly<{
  principal: PrincipalTransactionScope;
  observationsOnly: boolean;
  expectedVersion: number;
  profile: LocalPilotChildProfileData;
}> {
  const hasAction = input !== null && typeof input === 'object' && Object.hasOwn(input, 'action');
  const keys = ['expectedVersion', 'principal', 'profile'];
  if (hasAction) keys.push('action');
  const candidate = exactRecord(input, keys);
  if (hasAction && candidate['action'] !== 'edit_observations') {
    throw new LocalPilotChildProfileValidationError();
  }
  return Object.freeze({
    observationsOnly: hasAction,
    principal: validPrincipal(candidate['principal']),
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
    profile: normalizeProfile(candidate['profile']),
  });
}

function normalizeConfirmInput(input: ConfirmLocalPilotChildProfileDraftInput): Readonly<{
  principal: PrincipalTransactionScope;
  expectedVersion: number;
}> {
  const candidate = exactRecord(input, ['expectedVersion', 'principal']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
  });
}

function normalizeLifecycleInput(
  input: DiscardLocalPilotChildProfileDraftInput | DeactivateLocalPilotChildProfileConfirmedInput,
): Readonly<{ principal: PrincipalTransactionScope; expectedVersion: number }> {
  return normalizeConfirmInput(input);
}

function validPrincipal(value: unknown): PrincipalTransactionScope {
  const candidate = exactRecord(value, ['householdId', 'memberId']);
  const householdId = candidate['householdId'];
  const memberId = candidate['memberId'];
  if (
    typeof householdId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(householdId) ||
    typeof memberId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(memberId)
  ) {
    throw new LocalPilotChildProfileValidationError();
  }
  return Object.freeze({ householdId, memberId });
}

function validExpectedVersion(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > MAX_PROFILE_VERSION
  ) {
    throw new LocalPilotChildProfileValidationError();
  }
  return value;
}

function optionalMemberId(value: unknown): string | undefined {
  if (value === null) return undefined;
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return value;
}

function optionalRetirementReason(
  value: unknown,
): LocalPilotChildProfileRetirementReason | undefined {
  if (value === null) return undefined;
  if (
    typeof value !== 'string' ||
    !LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS.includes(
      value as LocalPilotChildProfileRetirementReason,
    )
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return value as LocalPilotChildProfileRetirementReason;
}

function positiveBoundedInteger(value: unknown, maximum: number): number {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return parsed;
}

function normalizeProfile(value: unknown): LocalPilotChildProfileData {
  const candidate = exactRecord(
    value,
    isExactProfileIdentity(value) ? PROFILE_IDENTITY_KEYS : PROFILE_KEYS,
  );
  const nickname = trimmedUtf8Text(candidate['nickname'], 1, 64);
  const birthDate = validBirthDate(candidate['birthDate']);
  if (!Object.hasOwn(candidate, 'observedAt')) {
    return Object.freeze({ nickname, birthDate });
  }
  const observedAt = validObservedAt(candidate['observedAt'], birthDate);
  const routineNotes = trimmedUtf8Text(candidate['routineNotes'], 0, 2_000);
  const interestsCandidate = candidate['interests'];
  if (!Array.isArray(interestsCandidate) || interestsCandidate.length > 12) {
    throw new LocalPilotChildProfileValidationError();
  }
  const interests = interestsCandidate.map((interest) => trimmedUtf8Text(interest, 1, 80));
  if (new Set(interests).size !== interests.length) {
    throw new LocalPilotChildProfileValidationError();
  }
  return Object.freeze({
    nickname,
    birthDate,
    observedAt,
    interests: Object.freeze(interests),
    routineNotes,
  });
}

function normalizeLegacyProfile(
  value: unknown,
  observedAtFallback: string,
): LocalPilotChildProfileCompleteData {
  const candidate = exactRecord(value, LEGACY_PROFILE_KEYS);
  const nickname = trimmedUtf8Text(candidate['nickname'], 1, 64);
  const birthDate = validBirthDate(candidate['birthDate']);
  const routineNotes = trimmedUtf8Text(candidate['routineNotes'], 0, 2_000);
  const interestsCandidate = candidate['interests'];
  if (!Array.isArray(interestsCandidate) || interestsCandidate.length > 12) {
    throw new LocalPilotChildProfileValidationError();
  }
  const interests = interestsCandidate.map((interest) => trimmedUtf8Text(interest, 1, 80));
  if (new Set(interests).size !== interests.length) {
    throw new LocalPilotChildProfileValidationError();
  }
  return Object.freeze({
    nickname,
    birthDate,
    observedAt: validObservedAt(observedAtFallback, birthDate),
    interests: Object.freeze(interests),
    routineNotes,
  });
}

function trimmedUtf8Text(value: unknown, minimumBytes: number, maximumBytes: number): string {
  if (typeof value !== 'string') throw new LocalPilotChildProfileValidationError();
  const normalized = value.trim();
  const encoded = Buffer.from(normalized, 'utf8');
  try {
    if (
      encoded.byteLength < minimumBytes ||
      encoded.byteLength > maximumBytes ||
      encoded.toString('utf8') !== normalized
    ) {
      throw new LocalPilotChildProfileValidationError();
    }
    return normalized;
  } finally {
    encoded.fill(0);
  }
}

function validBirthDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new LocalPilotChildProfileValidationError();
  }
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    value > currentLocalCalendarDate()
  ) {
    throw new LocalPilotChildProfileValidationError();
  }
  return value;
}

function validObservedAt(value: unknown, birthDate: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new LocalPilotChildProfileValidationError();
  }
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    value < birthDate ||
    value > currentLocalCalendarDate()
  ) {
    throw new LocalPilotChildProfileValidationError();
  }
  return value;
}

function currentLocalCalendarDate(): string {
  const now = new Date();
  return [
    String(now.getFullYear()).padStart(4, '0'),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}

function canonicalProfileEnvelope(profile: LocalPilotChildProfileData): string {
  if (!hasLegacyObservation(profile)) {
    return JSON.stringify([
      3,
      {
        birthDate: profile.birthDate,
        nickname: profile.nickname,
      },
    ]);
  }
  return JSON.stringify([
    2,
    {
      birthDate: profile.birthDate,
      interests: profile.interests,
      nickname: profile.nickname,
      observedAt: profile.observedAt,
      routineNotes: profile.routineNotes,
    },
  ]);
}

function canonicalLegacyProfileEnvelope(profile: LocalPilotChildProfileCompleteData): string {
  return JSON.stringify([
    1,
    {
      birthDate: profile.birthDate,
      interests: profile.interests,
      nickname: profile.nickname,
      routineNotes: profile.routineNotes,
    },
  ]);
}

export function parseCanonicalLocalPilotChildProfileEnvelope(
  value: string,
  observedAtFallback: string,
): LocalPilotChildProfileData {
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      (parsed[0] !== 1 && parsed[0] !== 2 && parsed[0] !== 3)
    ) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    if (parsed[0] === 1) {
      const profile = normalizeLegacyProfile(parsed[1], observedAtFallback);
      if (canonicalLegacyProfileEnvelope(profile) !== value) {
        throw new LocalPilotChildProfilePersistenceError();
      }
      return profile;
    }
    const profile = normalizeProfile(parsed[1]);
    const canonical = canonicalProfileEnvelope(profile);
    if (canonical !== value) {
      throw new LocalPilotChildProfilePersistenceError();
    }
    return profile;
  } catch (error) {
    if (error instanceof LocalPilotChildProfilePersistenceError) throw error;
    throw new LocalPilotChildProfilePersistenceError();
  }
}

function isExactProfileIdentity(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  return (
    keys.length === PROFILE_IDENTITY_KEYS.length &&
    keys.every((key, index) => key === [...PROFILE_IDENTITY_KEYS].sort()[index])
  );
}

function hasLegacyObservation(
  profile: LocalPilotChildProfileData,
): profile is LocalPilotChildProfileCompleteData {
  return Object.hasOwn(profile, 'observedAt');
}

function profileProtectionContext(householdId: string, version: number): FieldProtectionContext {
  return Object.freeze({
    purpose: PROFILE_PROTECTION_PURPOSE,
    householdId,
    recordId: `${householdId}:${version}`,
    fieldName: 'profile',
  });
}

function validPaf2Ciphertext(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new LocalPilotChildProfilePersistenceError();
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
    throw new LocalPilotChildProfilePersistenceError();
  }
  const keyIdBytes = envelope.subarray(5, 5 + keyIdLength);
  const keyId = keyIdBytes.toString('ascii');
  if (!Buffer.from(keyId, 'ascii').equals(keyIdBytes) || !PAF2_KEY_ID_PATTERN.test(keyId)) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return new Uint8Array(envelope);
}

function parseVersion(value: unknown): number {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_PROFILE_VERSION) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return parsed;
}

function canonicalTimestamp(value: unknown): string {
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return value.toISOString();
}

function exactRecord(value: unknown, expectedKeys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotChildProfileValidationError();
  }
  const candidate = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(candidate);
  const actualKeys = ownKeys.filter((key): key is string => typeof key === 'string').sort();
  const expected = [...expectedKeys].sort();
  if (
    actualKeys.length !== ownKeys.length ||
    actualKeys.length !== expected.length ||
    actualKeys.some((key, index) => key !== expected[index]) ||
    actualKeys.some((key) => !hasOwnDataProperty(candidate, key))
  ) {
    throw new LocalPilotChildProfileValidationError();
  }
  return candidate;
}

function strictOptions(options: unknown): PgLocalPilotChildProfileRepositoryOptions {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const ownKeys = Reflect.ownKeys(options);
  if (
    ownKeys.length !== 2 ||
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'transactionPort' && key !== 'fieldProtector') ||
        !hasOwnDataProperty(options, key),
    )
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return options as PgLocalPilotChildProfileRepositoryOptions;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const property = Object.getOwnPropertyDescriptor(value, key);
  return property !== undefined && Object.hasOwn(property, 'value');
}
