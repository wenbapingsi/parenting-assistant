import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';

const DOCUMENT_TYPE = 'child_health_exam';
export const LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID = 'child-health-exam/v1' as const;
export const LOCAL_PILOT_HEALTH_EXAM_SOURCE_MAX_BYTES = 8 * 1024 * 1024;
export const LOCAL_PILOT_HEALTH_EXAM_MAX_RETAINED_REPORTS = 256;

const MAX_VERSION = 2_147_483_647;
const PAYLOAD_CIPHERTEXT_MAX_BYTES = 32 * 1024;
const SOURCE_CHUNK_BYTES = 512 * 1024;
const SOURCE_CHUNK_CIPHERTEXT_MAX_BYTES = 700_000;
const SOURCE_CONTAINER_MAX_BYTES = 12 * 1024 * 1024;
const PAF2_MAGIC = Buffer.from('PAF2', 'ascii');
const PAF2_MINIMUM_BYTES = 4 + 1 + 1 + 12 + 16;
const PAF2_KEY_ID_MAX_BYTES = 31;
const PAF2_KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
// The physical compatibility table predates generic documents and constrains this container magic.
const SOURCE_MAGIC = Buffer.from('PASQ1', 'ascii');
const SOURCE_HEADER_BYTES = SOURCE_MAGIC.byteLength + 1 + 4;
const SOURCE_LENGTH_BYTES = 4;
const PAYLOAD_PROTECTION_PURPOSE = 'local-pilot-health-exam:v1';
const SOURCE_PROTECTION_PURPOSE = 'local-pilot-health-exam-source-chunk:v1';
const SOURCE_FINGERPRINT_PURPOSE = 'local-pilot-health-exam-source-fingerprint:v1';

export type LocalPilotHealthExamStatus = 'draft' | 'confirmed' | 'superseded';
export type LocalPilotHealthExamRetirementReason = 'discarded_draft' | 'deactivated_confirmed';
export type LocalPilotHealthExamSourceMediaType = 'application/pdf' | 'image/jpeg' | 'image/png';
export type LocalPilotHealthExamChangedField =
  | 'examDate'
  | 'ageMonths'
  | 'measurements.heightCm'
  | 'measurements.weightKg'
  | 'measurements.headCircumferenceCm'
  | 'measurements.teethCount'
  | 'assessment'
  | 'followUpDate';

export type LocalPilotHealthExamMeasurements = Readonly<{
  heightCm: number;
  weightKg: number;
  headCircumferenceCm: number | null;
  teethCount: number | null;
}>;

export type LocalPilotHealthExamData = Readonly<{
  examDate: string;
  ageMonths: number;
  measurements: LocalPilotHealthExamMeasurements;
  assessment: string;
  followUpDate: string | null;
}>;

export type LocalPilotHealthExamSourceInput = Readonly<{
  filename: string;
  mediaType: LocalPilotHealthExamSourceMediaType;
  bytes: Uint8Array;
}>;

export type LocalPilotHealthExamSourceMetadata = Readonly<{
  filename: string;
  mediaType: LocalPilotHealthExamSourceMediaType;
  byteSize: number;
}>;

export type LocalPilotHealthExam = Readonly<{
  examId: string;
  lineageRootId: string;
  correctsId?: string;
  revisionNumber: number;
  isCurrent: boolean;
  schemaId: typeof LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID;
  version: number;
  status: LocalPilotHealthExamStatus;
  exam: LocalPilotHealthExamData;
  source: LocalPilotHealthExamSourceMetadata;
  changedFields: readonly LocalPilotHealthExamChangedField[];
  sourceChanged: boolean;
  createdAt: string;
  updatedAt: string;
  confirmedAt?: string;
  retirementReason?: LocalPilotHealthExamRetirementReason;
  retiredAt?: string;
}>;

export type LocalPilotHealthExamSource = Readonly<{
  examId: string;
  version: number;
  filename: string;
  mediaType: LocalPilotHealthExamSourceMediaType;
  byteSize: number;
  bytes: Uint8Array;
}>;

export type ListLocalPilotHealthExamsInput = Readonly<{
  principal: PrincipalTransactionScope;
}>;

export type CreateLocalPilotHealthExamDraftInput = Readonly<{
  principal: PrincipalTransactionScope;
  examId: string;
  exam: LocalPilotHealthExamData;
  source: LocalPilotHealthExamSourceInput;
}>;

export type CreateLocalPilotHealthExamCorrectionDraftInput = Readonly<{
  principal: PrincipalTransactionScope;
  examId: string;
  correctsExamId: string;
  expectedVersion: number;
  exam: LocalPilotHealthExamData;
  source?: LocalPilotHealthExamSourceInput;
}>;

export type UpdateLocalPilotHealthExamDraftInput = Readonly<{
  principal: PrincipalTransactionScope;
  examId: string;
  expectedVersion: number;
  exam: LocalPilotHealthExamData;
  source?: LocalPilotHealthExamSourceInput;
}>;

export type LocalPilotHealthExamLifecycleInput = Readonly<{
  principal: PrincipalTransactionScope;
  examId: string;
  expectedVersion: number;
}>;
export type ConfirmLocalPilotHealthExamDraftInput = LocalPilotHealthExamLifecycleInput;
export type DiscardLocalPilotHealthExamDraftInput = LocalPilotHealthExamLifecycleInput;
export type DeactivateLocalPilotHealthExamConfirmedInput = LocalPilotHealthExamLifecycleInput;
export type DeleteLocalPilotHealthExamInput = LocalPilotHealthExamLifecycleInput;

export type GetLocalPilotHealthExamSourceInput = Readonly<{
  principal: PrincipalTransactionScope;
  examId: string;
}>;

export type GetConfirmedExactLocalPilotHealthExamInput = Readonly<{
  principal: PrincipalTransactionScope;
  examId: string;
  version: number;
}>;

export type PgLocalPilotHealthExamRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
}>;

export class LocalPilotHealthExamValidationError extends Error {
  readonly code = 'LOCAL_PILOT_HEALTH_EXAM_INVALID';

  constructor() {
    super('Local pilot health exam input is invalid');
    this.name = 'LocalPilotHealthExamValidationError';
  }
}

export class LocalPilotHealthExamAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_HEALTH_EXAM_AUTHORITY_UNAVAILABLE';

  constructor() {
    super('Local pilot health exam authority is unavailable');
    this.name = 'LocalPilotHealthExamAuthorityError';
  }
}

export class LocalPilotHealthExamVersionConflictError extends Error {
  readonly code = 'LOCAL_PILOT_HEALTH_EXAM_VERSION_CONFLICT';

  constructor() {
    super('Local pilot health exam version conflicts with current state');
    this.name = 'LocalPilotHealthExamVersionConflictError';
  }
}

export class LocalPilotHealthExamNotFoundError extends Error {
  readonly code = 'LOCAL_PILOT_HEALTH_EXAM_NOT_FOUND';

  constructor() {
    super('Local pilot health exam was not found');
    this.name = 'LocalPilotHealthExamNotFoundError';
  }
}

export class LocalPilotHealthExamCapacityError extends Error {
  readonly code = 'LOCAL_PILOT_HEALTH_EXAM_CAPACITY_REACHED';

  constructor() {
    super('Local pilot health exam capacity has been reached');
    this.name = 'LocalPilotHealthExamCapacityError';
  }
}

export class LocalPilotHealthExamPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_HEALTH_EXAM_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot health exam persistence failed');
    this.name = 'LocalPilotHealthExamPersistenceError';
  }
}

export class LocalPilotHealthExamLineageError extends Error {
  readonly code = 'LOCAL_PILOT_HEALTH_EXAM_LINEAGE_INVALID';

  constructor() {
    super('Local pilot health exam correction lineage is invalid');
    this.name = 'LocalPilotHealthExamLineageError';
  }
}

type HealthExamRow = Readonly<{
  household_id: unknown;
  id: unknown;
  lineage_root_id: unknown;
  corrects_id: unknown;
  revision_number: unknown;
  is_current: unknown;
  version: unknown;
  status: unknown;
  report_ciphertext: unknown;
  source_media_type: unknown;
  source_byte_size: unknown;
  source_fingerprint: unknown;
  source_ciphertext?: unknown;
  created_at: unknown;
  updated_at: unknown;
  confirmed_by_member_id: unknown;
  confirmed_at: unknown;
  retirement_reason: unknown;
  retired_at: unknown;
  retired_by_member_id: unknown;
}>;

type ValidHealthExamRow = Readonly<{
  household_id: string;
  id: string;
  lineage_root_id: string;
  corrects_id?: string;
  revision_number: number;
  is_current: boolean;
  version: number;
  status: LocalPilotHealthExamStatus;
  report_ciphertext: Uint8Array;
  source_media_type: LocalPilotHealthExamSourceMediaType;
  source_byte_size: number;
  source_fingerprint: string;
  source_ciphertext?: Uint8Array;
  created_at: string;
  updated_at: string;
  confirmed_by_member_id?: string;
  confirmed_at?: string;
  retirement_reason?: LocalPilotHealthExamRetirementReason;
  retired_at?: string;
  retired_by_member_id?: string;
}>;

type NormalizedEnvelope = Readonly<{ filename: string; exam: LocalPilotHealthExamData }>;
type ActiveAuthority = Readonly<{ relationship: 'husband' | 'wife' }>;

/** Encrypted lifecycle repository for child-health-exam/v1 structured documents. */
export class PgLocalPilotHealthExamRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;

  constructor(options: PgLocalPilotHealthExamRepositoryOptions) {
    const candidate = strictOptions(options);
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotHealthExamPersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
  }

  async list(
    input: ListLocalPilotHealthExamsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotHealthExam[]> {
    const principal = normalizeListInput(input);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, principal, false);
        const rows = await selectRows(transaction, principal);
        const reports = await Promise.all(
          rows.map((row) => this.#revealExam(transaction, row, signal)),
        );
        signal?.throwIfAborted();
        return Object.freeze(reports);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async listCurrentConfirmed(
    input: ListLocalPilotHealthExamsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotHealthExam[]> {
    const principal = normalizeListInput(input);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, principal, false);
        const rows = await selectRows(transaction, principal, true);
        const reports = await Promise.all(
          rows.map((row) => this.#revealExam(transaction, row, signal)),
        );
        signal?.throwIfAborted();
        return Object.freeze(reports);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getLatestConfirmed(
    principalInput: PrincipalTransactionScope,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam | undefined> {
    const principal = validPrincipal(principalInput);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, principal, false);
        const rows = await selectRows(transaction, principal, true);
        const reports = await Promise.all(
          rows.map((row) => this.#revealExam(transaction, row, signal)),
        );
        signal?.throwIfAborted();
        return reports.toSorted((left, right) => {
          const dateOrder = right.exam.examDate.localeCompare(left.exam.examDate);
          return dateOrder === 0 ? right.updatedAt.localeCompare(left.updatedAt) : dateOrder;
        })[0];
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getConfirmedExact(
    input: GetConfirmedExactLocalPilotHealthExamInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam | undefined> {
    const normalized = normalizeGetConfirmedExactInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, normalized.principal, false);
        const row = await selectById(transaction, normalized.principal, normalized.examId);
        if (row === undefined || row.status !== 'confirmed' || row.version !== normalized.version) {
          return undefined;
        }
        return await this.#revealExam(transaction, row, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async createDraft(
    input: CreateLocalPilotHealthExamDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    const normalized = normalizeCreateInput(input);
    try {
      return await this.#transactions.withPrincipalTransaction(
        normalized.principal,
        async (transaction) => {
          await requireActiveAuthority(transaction, normalized.principal, true);
          signal?.throwIfAborted();
          if (
            (await countRetained(transaction, normalized.principal)) >=
            LOCAL_PILOT_HEALTH_EXAM_MAX_RETAINED_REPORTS
          ) {
            throw new LocalPilotHealthExamCapacityError();
          }
          const envelope = canonicalEnvelope({
            filename: normalized.source.filename,
            exam: normalized.exam,
          });
          const payloadCiphertext = await this.#protectPayload(
            envelope,
            normalized.principal.householdId,
            normalized.examId,
          );
          const sourceFingerprint = await this.#fingerprint(normalized.source.bytes);
          const sourceCiphertext = await this.#protectSource(
            normalized.source.bytes,
            normalized.principal.householdId,
            normalized.examId,
            signal,
          );
          signal?.throwIfAborted();
          let result;
          try {
            result = await transaction.query<HealthExamRow>(
              `INSERT INTO local_pilot_asq3_reports
                 (household_id, id, lineage_root_id, corrects_id, revision_number, is_current,
                  version, status, report_ciphertext,
                  source_media_type, source_byte_size, source_fingerprint,
                  source_ciphertext, created_by_member_id, document_type, schema_id)
               VALUES ($1, $2, $2, NULL, 1, false, 1, 'draft', $3, $4, $5, $6, $7, $8, $9, $10)
               RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                         is_current, version, status, report_ciphertext,
                         source_media_type, source_byte_size, source_fingerprint,
                         created_at, updated_at, confirmed_by_member_id, confirmed_at,
                         retirement_reason, retired_at, retired_by_member_id`,
              [
                normalized.principal.householdId,
                normalized.examId,
                Buffer.from(payloadCiphertext),
                normalized.source.mediaType,
                normalized.source.bytes.byteLength,
                sourceFingerprint,
                Buffer.from(sourceCiphertext),
                normalized.principal.memberId,
                DOCUMENT_TYPE,
                LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
              ],
            );
          } catch {
            signal?.throwIfAborted();
            throw new LocalPilotHealthExamVersionConflictError();
          }
          if (result.rowCount !== 1 || result.rows.length !== 1) {
            throw new LocalPilotHealthExamPersistenceError();
          }
          return await this.#revealExam(
            transaction,
            validRow(result.rows[0], normalized.principal.householdId),
            signal,
          );
        },
        signal === undefined ? {} : { signal },
      );
    } finally {
      normalized.source.bytes.fill(0);
    }
  }

  async createCorrectionDraft(
    input: CreateLocalPilotHealthExamCorrectionDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    const normalized = normalizeCreateCorrectionInput(input);
    let inheritedSourceBytes: Uint8Array | undefined;
    try {
      return await this.#transactions.withPrincipalTransaction(
        normalized.principal,
        async (transaction) => {
          await requireActiveAuthority(transaction, normalized.principal, true);
          const parent = await selectById(
            transaction,
            normalized.principal,
            normalized.correctsExamId,
            true,
            true,
          );
          if (parent === undefined) throw new LocalPilotHealthExamNotFoundError();
          if (parent.version !== normalized.expectedVersion) {
            throw new LocalPilotHealthExamVersionConflictError();
          }
          if (parent.status !== 'confirmed' || !parent.is_current) {
            throw new LocalPilotHealthExamLineageError();
          }
          const parentEnvelope = await this.#revealEnvelope(parent, signal);
          const effectiveFilename = normalized.source?.filename ?? parentEnvelope.filename;
          const effectiveMediaType = normalized.source?.mediaType ?? parent.source_media_type;
          const effectiveByteSize = normalized.source?.bytes.byteLength ?? parent.source_byte_size;
          const sourceFingerprint =
            normalized.source === undefined
              ? parent.source_fingerprint
              : await this.#fingerprint(normalized.source.bytes);
          const canonicalPayload = canonicalEnvelope({
            filename: effectiveFilename,
            exam: normalized.exam,
          });
          if (
            changedExamFields(parentEnvelope.exam, normalized.exam).length === 0 &&
            sourceFingerprint === parent.source_fingerprint
          ) {
            throw new LocalPilotHealthExamLineageError();
          }
          const existing = await selectById(transaction, normalized.principal, normalized.examId);
          if (existing !== undefined) {
            const existingEnvelope = await this.#revealEnvelope(existing, signal);
            if (
              existing.status !== 'draft' ||
              existing.lineage_root_id !== parent.lineage_root_id ||
              existing.corrects_id !== parent.id ||
              existing.revision_number <= parent.revision_number ||
              existing.is_current ||
              canonicalEnvelope(existingEnvelope) !== canonicalPayload ||
              existing.source_media_type !== effectiveMediaType ||
              existing.source_byte_size !== effectiveByteSize ||
              existing.source_fingerprint !== sourceFingerprint
            ) {
              throw new LocalPilotHealthExamVersionConflictError();
            }
            return await this.#revealExam(transaction, existing, signal);
          }
          if (
            (await countRetained(transaction, normalized.principal)) >=
            LOCAL_PILOT_HEALTH_EXAM_MAX_RETAINED_REPORTS
          ) {
            throw new LocalPilotHealthExamCapacityError();
          }
          const revisionNumber = await nextLineageRevision(
            transaction,
            normalized.principal,
            parent.lineage_root_id,
          );
          if (normalized.source === undefined) {
            inheritedSourceBytes = await this.#revealSource(parent, signal);
          }
          const inheritedBytes = inheritedSourceBytes;
          if (normalized.source === undefined && inheritedBytes === undefined) {
            throw new LocalPilotHealthExamPersistenceError();
          }
          const effectiveSource =
            normalized.source ??
            Object.freeze({
              filename: parentEnvelope.filename,
              mediaType: parent.source_media_type,
              bytes: inheritedBytes as Uint8Array,
            });
          const payloadCiphertext = await this.#protectPayload(
            canonicalPayload,
            normalized.principal.householdId,
            normalized.examId,
          );
          const sourceCiphertext = await this.#protectSource(
            effectiveSource.bytes,
            normalized.principal.householdId,
            normalized.examId,
            signal,
          );
          let result;
          try {
            result = await transaction.query<HealthExamRow>(
              `INSERT INTO local_pilot_asq3_reports
                 (household_id, id, lineage_root_id, corrects_id, revision_number, is_current,
                  version, status, report_ciphertext,
                  source_media_type, source_byte_size, source_fingerprint,
                  source_ciphertext, created_by_member_id, document_type, schema_id)
               VALUES ($1, $2, $3, $4, $5, false, 1, 'draft', $6, $7, $8, $9, $10, $11,
                       $12, $13)
               RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                         is_current, version, status, report_ciphertext,
                         source_media_type, source_byte_size, source_fingerprint,
                         created_at, updated_at, confirmed_by_member_id, confirmed_at,
                         retirement_reason, retired_at, retired_by_member_id`,
              [
                normalized.principal.householdId,
                normalized.examId,
                parent.lineage_root_id,
                parent.id,
                revisionNumber,
                Buffer.from(payloadCiphertext),
                effectiveSource.mediaType,
                effectiveSource.bytes.byteLength,
                sourceFingerprint,
                Buffer.from(sourceCiphertext),
                normalized.principal.memberId,
                DOCUMENT_TYPE,
                LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
              ],
            );
          } catch (error) {
            signal?.throwIfAborted();
            if (isPostgresLineageViolation(error)) throw new LocalPilotHealthExamLineageError();
            throw new LocalPilotHealthExamPersistenceError();
          }
          if (result.rowCount !== 1 || result.rows.length !== 1) {
            throw new LocalPilotHealthExamPersistenceError();
          }
          const created = validRow(result.rows[0], normalized.principal.householdId);
          if (
            created.lineage_root_id !== parent.lineage_root_id ||
            created.corrects_id !== parent.id ||
            created.revision_number !== revisionNumber ||
            created.is_current
          ) {
            throw new LocalPilotHealthExamPersistenceError();
          }
          return await this.#revealExam(transaction, created, signal);
        },
        signal === undefined ? {} : { signal },
      );
    } finally {
      normalized.source?.bytes.fill(0);
      inheritedSourceBytes?.fill(0);
    }
  }

  async updateDraft(
    input: UpdateLocalPilotHealthExamDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    const normalized = normalizeUpdateInput(input);
    try {
      return await this.#transactions.withPrincipalTransaction(
        normalized.principal,
        async (transaction) => {
          await requireActiveAuthority(transaction, normalized.principal, true);
          const current = await requireById(transaction, normalized);
          if (current.status !== 'draft' || current.version !== normalized.expectedVersion) {
            throw new LocalPilotHealthExamVersionConflictError();
          }
          const existingEnvelope = await this.#revealEnvelope(current, signal);
          const filename = normalized.source?.filename ?? existingEnvelope.filename;
          const sourceFingerprint =
            normalized.source === undefined
              ? current.source_fingerprint
              : await this.#fingerprint(normalized.source.bytes);
          if (current.corrects_id !== undefined) {
            const parent = await selectById(transaction, normalized.principal, current.corrects_id);
            if (
              parent === undefined ||
              parent.status !== 'confirmed' ||
              !parent.is_current ||
              parent.lineage_root_id !== current.lineage_root_id ||
              parent.revision_number >= current.revision_number
            ) {
              throw new LocalPilotHealthExamLineageError();
            }
            const parentEnvelope = await this.#revealEnvelope(parent, signal);
            if (
              changedExamFields(parentEnvelope.exam, normalized.exam).length === 0 &&
              sourceFingerprint === parent.source_fingerprint
            ) {
              throw new LocalPilotHealthExamLineageError();
            }
          }
          const payloadCiphertext = await this.#protectPayload(
            canonicalEnvelope({ filename, exam: normalized.exam }),
            normalized.principal.householdId,
            normalized.examId,
          );
          let sql = `UPDATE local_pilot_asq3_reports
                     SET version = version + 1, report_ciphertext = $4,
                         updated_at = statement_timestamp()
                     WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'draft'
                       AND document_type = $5 AND schema_id = $6
                     RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                               is_current, version, status, report_ciphertext,
                               source_media_type, source_byte_size, source_fingerprint,
                               created_at, updated_at, confirmed_by_member_id, confirmed_at,
                               retirement_reason, retired_at, retired_by_member_id`;
          let values: readonly unknown[] = [
            normalized.principal.householdId,
            normalized.examId,
            normalized.expectedVersion,
            Buffer.from(payloadCiphertext),
            DOCUMENT_TYPE,
            LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
          ];
          if (normalized.source !== undefined) {
            const sourceCiphertext = await this.#protectSource(
              normalized.source.bytes,
              normalized.principal.householdId,
              normalized.examId,
              signal,
            );
            sql = `UPDATE local_pilot_asq3_reports
                   SET version = version + 1, report_ciphertext = $4,
                       source_media_type = $5, source_byte_size = $6,
                       source_fingerprint = $7, source_ciphertext = $8,
                       updated_at = statement_timestamp()
                   WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'draft'
                     AND document_type = $9 AND schema_id = $10
                   RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                             is_current, version, status, report_ciphertext,
                             source_media_type, source_byte_size, source_fingerprint,
                             created_at, updated_at, confirmed_by_member_id, confirmed_at,
                             retirement_reason, retired_at, retired_by_member_id`;
            values = [
              normalized.principal.householdId,
              normalized.examId,
              normalized.expectedVersion,
              Buffer.from(payloadCiphertext),
              normalized.source.mediaType,
              normalized.source.bytes.byteLength,
              sourceFingerprint,
              Buffer.from(sourceCiphertext),
              DOCUMENT_TYPE,
              LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
            ];
          }
          const updated = await mutate(
            transaction,
            sql,
            values,
            normalized.principal.householdId,
            signal,
          );
          return await this.#revealExam(transaction, updated, signal);
        },
        signal === undefined ? {} : { signal },
      );
    } finally {
      normalized.source?.bytes.fill(0);
    }
  }

  async confirmDraft(
    input: LocalPilotHealthExamLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    return await this.#lifecycle(input, 'confirm', signal);
  }

  async discardDraft(
    input: LocalPilotHealthExamLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    return await this.#lifecycle(input, 'discard', signal);
  }

  async deactivateConfirmed(
    input: LocalPilotHealthExamLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    return await this.#lifecycle(input, 'deactivate', signal);
  }

  async deleteExam(input: DeleteLocalPilotHealthExamInput, signal?: AbortSignal): Promise<void> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const authority = await requireActiveAuthority(transaction, normalized.principal, true);
        if (authority.relationship !== 'wife') throw new LocalPilotHealthExamAuthorityError();
        signal?.throwIfAborted();
        const current = await requireById(transaction, normalized);
        if (current.version !== normalized.expectedVersion) {
          throw new LocalPilotHealthExamVersionConflictError();
        }
        const hasChild = await hasLineageChild(
          transaction,
          normalized.principal,
          normalized.examId,
        );
        const abandonedCorrection =
          current.corrects_id !== undefined &&
          current.status === 'superseded' &&
          current.retirement_reason === 'discarded_draft' &&
          current.confirmed_at === undefined;
        if (hasChild || (current.corrects_id !== undefined && !abandonedCorrection)) {
          throw new LocalPilotHealthExamLineageError();
        }
        try {
          const deleted = await transaction.query<{ id: unknown; version: unknown }>(
            `DELETE FROM local_pilot_asq3_reports
             WHERE household_id = $1 AND id = $2 AND version = $3
               AND document_type = $4 AND schema_id = $5
             RETURNING id, version`,
            [
              normalized.principal.householdId,
              normalized.examId,
              normalized.expectedVersion,
              DOCUMENT_TYPE,
              LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
            ],
          );
          signal?.throwIfAborted();
          const deletedRow = deleted.rows[0];
          if (
            deleted.rowCount !== 1 ||
            deleted.rows.length !== 1 ||
            deletedRow?.id !== normalized.examId ||
            deletedRow.version !== normalized.expectedVersion
          ) {
            throw new LocalPilotHealthExamVersionConflictError();
          }
        } catch (error) {
          signal?.throwIfAborted();
          if (
            error instanceof LocalPilotHealthExamVersionConflictError ||
            error instanceof LocalPilotHealthExamLineageError
          ) {
            throw error;
          }
          if (isPostgresLineageViolation(error)) throw new LocalPilotHealthExamLineageError();
          throw new LocalPilotHealthExamPersistenceError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #lifecycle(
    input: LocalPilotHealthExamLifecycleInput,
    action: 'confirm' | 'discard' | 'deactivate',
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExam> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const authority = await requireActiveAuthority(transaction, normalized.principal, true);
        if (
          (action === 'confirm' || action === 'deactivate') &&
          authority.relationship !== 'wife'
        ) {
          throw new LocalPilotHealthExamAuthorityError();
        }
        const observed = await selectById(transaction, normalized.principal, normalized.examId);
        if (observed === undefined) throw new LocalPilotHealthExamNotFoundError();
        let parent: ValidHealthExamRow | undefined;
        if (action === 'confirm' && observed.corrects_id !== undefined) {
          parent = await selectById(
            transaction,
            normalized.principal,
            observed.corrects_id,
            false,
            true,
          );
        }
        const current =
          action === 'confirm'
            ? await selectById(transaction, normalized.principal, normalized.examId, false, true)
            : observed;
        if (current === undefined) throw new LocalPilotHealthExamNotFoundError();
        const expectedStatus = action === 'deactivate' ? 'confirmed' : 'draft';
        const targetReason =
          action === 'discard'
            ? ('discarded_draft' as const)
            : action === 'deactivate'
              ? ('deactivated_confirmed' as const)
              : undefined;
        const targetStatus = action === 'confirm' ? 'confirmed' : 'superseded';
        if (
          current.status === targetStatus &&
          current.version === normalized.expectedVersion + 1 &&
          current.retirement_reason === targetReason
        ) {
          return await this.#revealExam(transaction, current, signal);
        }
        if (
          current.status !== expectedStatus ||
          current.version !== normalized.expectedVersion ||
          current.version >= MAX_VERSION ||
          (action === 'deactivate' && !current.is_current)
        ) {
          throw new LocalPilotHealthExamVersionConflictError();
        }
        if (action === 'confirm' && current.corrects_id !== undefined) {
          if (
            parent === undefined ||
            parent.id !== current.corrects_id ||
            parent.status !== 'confirmed' ||
            !parent.is_current ||
            parent.lineage_root_id !== current.lineage_root_id ||
            parent.revision_number >= current.revision_number
          ) {
            throw new LocalPilotHealthExamLineageError();
          }
          const [parentEnvelope, correctionEnvelope] = await Promise.all([
            this.#revealEnvelope(parent, signal),
            this.#revealEnvelope(current, signal),
          ]);
          if (
            changedExamFields(parentEnvelope.exam, correctionEnvelope.exam).length === 0 &&
            parent.source_fingerprint === current.source_fingerprint
          ) {
            throw new LocalPilotHealthExamLineageError();
          }
          let retiredParent;
          try {
            retiredParent = await transaction.query<{ id: unknown }>(
              `UPDATE local_pilot_asq3_reports
               SET is_current = false
               WHERE household_id = $1 AND id = $2 AND status = 'confirmed'
                 AND is_current = true AND document_type = $3 AND schema_id = $4
               RETURNING id`,
              [
                normalized.principal.householdId,
                parent.id,
                DOCUMENT_TYPE,
                LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
              ],
            );
          } catch (error) {
            signal?.throwIfAborted();
            if (isPostgresLineageViolation(error)) throw new LocalPilotHealthExamLineageError();
            throw new LocalPilotHealthExamPersistenceError();
          }
          if (
            retiredParent.rowCount !== 1 ||
            retiredParent.rows.length !== 1 ||
            retiredParent.rows[0]?.id !== parent.id
          ) {
            throw new LocalPilotHealthExamLineageError();
          }
        }
        const update =
          action === 'confirm'
            ? `SET version = version + 1, status = 'confirmed',
                   confirmed_by_member_id = $4, confirmed_at = statement_timestamp(),
                   updated_at = statement_timestamp(), is_current = true`
            : `SET version = version + 1, status = 'superseded', retirement_reason = $5,
                   retired_by_member_id = $4, retired_at = statement_timestamp(),
                   updated_at = statement_timestamp(), is_current = false`;
        const values =
          action === 'confirm'
            ? [
                normalized.principal.householdId,
                normalized.examId,
                normalized.expectedVersion,
                normalized.principal.memberId,
                DOCUMENT_TYPE,
                LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
              ]
            : [
                normalized.principal.householdId,
                normalized.examId,
                normalized.expectedVersion,
                normalized.principal.memberId,
                targetReason,
                DOCUMENT_TYPE,
                LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
              ];
        const discriminatorStart = action === 'confirm' ? 5 : 6;
        const updated = await mutate(
          transaction,
          `UPDATE local_pilot_asq3_reports
           ${update}
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = '${expectedStatus}'
             ${action === 'deactivate' ? 'AND is_current = true' : ''}
             AND document_type = $${discriminatorStart} AND schema_id = $${discriminatorStart + 1}
           RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                     is_current, version, status, report_ciphertext,
                     source_media_type, source_byte_size, source_fingerprint,
                     created_at, updated_at, confirmed_by_member_id, confirmed_at,
                     retirement_reason, retired_at, retired_by_member_id`,
          values,
          normalized.principal.householdId,
          signal,
        );
        return await this.#revealExam(transaction, updated, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getSource(
    input: GetLocalPilotHealthExamSourceInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHealthExamSource> {
    const normalized = normalizeSourceInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, normalized.principal, false);
        const row = await selectById(transaction, normalized.principal, normalized.examId, true);
        if (row === undefined) throw new LocalPilotHealthExamNotFoundError();
        const envelope = await this.#revealEnvelope(row, signal);
        const bytes = await this.#revealSource(row, signal);
        return Object.freeze({
          examId: row.id,
          version: row.version,
          filename: envelope.filename,
          mediaType: row.source_media_type,
          byteSize: row.source_byte_size,
          bytes,
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #protectPayload(plaintext: string, householdId: string, examId: string) {
    try {
      return validPaf2(
        await this.#protector.protectString(
          plaintext,
          payloadProtectionContext(householdId, examId),
        ),
        PAYLOAD_CIPHERTEXT_MAX_BYTES,
      );
    } catch {
      throw new LocalPilotHealthExamPersistenceError();
    }
  }

  async #protectSource(
    bytes: Uint8Array,
    householdId: string,
    examId: string,
    signal?: AbortSignal,
  ) {
    try {
      const chunks: Uint8Array[] = [];
      for (let offset = 0, index = 0; offset < bytes.byteLength; index += 1) {
        signal?.throwIfAborted();
        const end = Math.min(offset + SOURCE_CHUNK_BYTES, bytes.byteLength);
        const encoded = Buffer.from(bytes.subarray(offset, end)).toString('base64url');
        chunks.push(
          validPaf2(
            await this.#protector.protectString(
              encoded,
              sourceProtectionContext(householdId, examId, index),
            ),
            SOURCE_CHUNK_CIPHERTEXT_MAX_BYTES,
          ),
        );
        offset = end;
      }
      return encodeSource(chunks, bytes.byteLength);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof LocalPilotHealthExamPersistenceError) throw error;
      throw new LocalPilotHealthExamPersistenceError();
    }
  }

  async #fingerprint(bytes: Uint8Array): Promise<string> {
    try {
      return validFingerprint(
        await this.#protector.keyedFingerprint(
          Buffer.from(bytes).toString('base64url'),
          SOURCE_FINGERPRINT_PURPOSE,
        ),
      );
    } catch {
      throw new LocalPilotHealthExamPersistenceError();
    }
  }

  async #revealExam(transaction: Queryable, row: ValidHealthExamRow, signal?: AbortSignal) {
    const envelope = await this.#revealEnvelope(row, signal);
    if (row.corrects_id === undefined) {
      return examResult(row, envelope, Object.freeze([]), false);
    }
    const parent = await selectById(
      transaction,
      { householdId: row.household_id, memberId: row.household_id },
      row.corrects_id,
    );
    if (
      parent === undefined ||
      parent.lineage_root_id !== row.lineage_root_id ||
      parent.revision_number >= row.revision_number
    ) {
      throw new LocalPilotHealthExamPersistenceError();
    }
    const parentEnvelope = await this.#revealEnvelope(parent, signal);
    return examResult(
      row,
      envelope,
      changedExamFields(parentEnvelope.exam, envelope.exam),
      parent.source_fingerprint !== row.source_fingerprint,
    );
  }

  async #revealEnvelope(row: ValidHealthExamRow, signal?: AbortSignal) {
    try {
      const plaintext = await this.#protector.revealString(
        row.report_ciphertext,
        payloadProtectionContext(row.household_id, row.id),
      );
      signal?.throwIfAborted();
      return parseCanonicalEnvelope(plaintext);
    } catch (error) {
      signal?.throwIfAborted();
      if (
        error instanceof FieldProtectionIntegrityError ||
        !(error instanceof LocalPilotHealthExamPersistenceError)
      ) {
        throw new LocalPilotHealthExamPersistenceError();
      }
      throw error;
    }
  }

  async #revealSource(row: ValidHealthExamRow, signal?: AbortSignal) {
    try {
      if (row.source_ciphertext === undefined) throw new LocalPilotHealthExamPersistenceError();
      const chunks = parseSource(row.source_ciphertext, row.source_byte_size);
      const output = Buffer.alloc(row.source_byte_size);
      let outputOffset = 0;
      for (const [index, protectedChunk] of chunks.entries()) {
        signal?.throwIfAborted();
        const encoded = await this.#protector.revealString(
          protectedChunk,
          sourceProtectionContext(row.household_id, row.id, index),
        );
        if (!/^[A-Za-z0-9_-]+$/u.test(encoded)) throw new LocalPilotHealthExamPersistenceError();
        const decoded = Buffer.from(encoded, 'base64url');
        const expected = Math.min(SOURCE_CHUNK_BYTES, row.source_byte_size - outputOffset);
        if (decoded.byteLength !== expected || decoded.toString('base64url') !== encoded) {
          decoded.fill(0);
          output.fill(0);
          throw new LocalPilotHealthExamPersistenceError();
        }
        decoded.copy(output, outputOffset);
        outputOffset += decoded.byteLength;
        decoded.fill(0);
      }
      if (
        outputOffset !== row.source_byte_size ||
        (await this.#fingerprint(output)) !== row.source_fingerprint
      ) {
        output.fill(0);
        throw new LocalPilotHealthExamPersistenceError();
      }
      const revealed = new Uint8Array(output);
      output.fill(0);
      return revealed;
    } catch (error) {
      signal?.throwIfAborted();
      if (
        error instanceof FieldProtectionIntegrityError ||
        !(error instanceof LocalPilotHealthExamPersistenceError)
      ) {
        throw new LocalPilotHealthExamPersistenceError();
      }
      throw error;
    }
  }
}

async function requireActiveAuthority(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  exclusive: boolean,
): Promise<ActiveAuthority> {
  try {
    const household = await transaction.query<{ id: string }>(
      `SELECT household.id
       FROM local_pilot_households AS household
       WHERE household.id = $1 AND household.status = 'active' AND household.stop_use_epoch = 0
       ${exclusive ? 'FOR UPDATE OF household' : 'FOR SHARE OF household'}`,
      [principal.householdId],
    );
    if (household.rowCount !== 1 || household.rows.length !== 1) {
      throw new LocalPilotHealthExamAuthorityError();
    }
    const member = await transaction.query<{ relationship: unknown }>(
      `SELECT member.relationship
       FROM local_pilot_members AS member
       WHERE member.household_id = $1 AND member.id = $2
         AND member.status = 'active' AND member.revoked_at IS NULL
       FOR SHARE OF member`,
      [principal.householdId, principal.memberId],
    );
    const relationship = member.rows[0]?.relationship;
    if (
      member.rowCount !== 1 ||
      member.rows.length !== 1 ||
      (relationship !== 'husband' && relationship !== 'wife')
    ) {
      throw new LocalPilotHealthExamAuthorityError();
    }
    return Object.freeze({ relationship });
  } catch (error) {
    if (error instanceof LocalPilotHealthExamAuthorityError) throw error;
    throw new LocalPilotHealthExamPersistenceError();
  }
}

const rowProjection = `household_id, id, lineage_root_id, corrects_id, revision_number,
                        is_current, version, status, report_ciphertext,
                        source_media_type, source_byte_size, source_fingerprint,
                        created_at, updated_at, confirmed_by_member_id, confirmed_at,
                        retirement_reason, retired_at, retired_by_member_id`;

async function selectRows(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  currentConfirmedOnly = false,
): Promise<readonly ValidHealthExamRow[]> {
  try {
    const result = await transaction.query<HealthExamRow>(
      `SELECT ${rowProjection}
       FROM local_pilot_asq3_reports
       WHERE household_id = $1 AND document_type = $2 AND schema_id = $3
         ${currentConfirmedOnly ? "AND status = 'confirmed' AND is_current = true" : ''}
       ORDER BY created_at DESC, id DESC`,
      [principal.householdId, DOCUMENT_TYPE, LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID],
    );
    if (result.rowCount !== result.rows.length) throw new LocalPilotHealthExamPersistenceError();
    return Object.freeze(result.rows.map((row) => validRow(row, principal.householdId)));
  } catch (error) {
    if (error instanceof LocalPilotHealthExamPersistenceError) throw error;
    throw new LocalPilotHealthExamPersistenceError();
  }
}

async function selectById(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  examId: string,
  includeSource = false,
  forUpdate = false,
): Promise<ValidHealthExamRow | undefined> {
  try {
    const result = await transaction.query<HealthExamRow>(
      `SELECT household_id, id, lineage_root_id, corrects_id, revision_number,
              is_current, version, status, report_ciphertext,
              source_media_type, source_byte_size, source_fingerprint,
              ${includeSource ? 'source_ciphertext,' : ''}
              created_at, updated_at, confirmed_by_member_id, confirmed_at,
              retirement_reason, retired_at, retired_by_member_id
       FROM local_pilot_asq3_reports
       WHERE household_id = $1 AND id = $2 AND document_type = $3 AND schema_id = $4
       ${forUpdate ? 'FOR UPDATE' : ''}`,
      [principal.householdId, examId, DOCUMENT_TYPE, LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID],
    );
    if (result.rowCount === 0 && result.rows.length === 0) return undefined;
    if (result.rowCount !== 1 || result.rows.length !== 1) {
      throw new LocalPilotHealthExamPersistenceError();
    }
    return validRow(result.rows[0], principal.householdId, includeSource);
  } catch (error) {
    if (error instanceof LocalPilotHealthExamPersistenceError) throw error;
    throw new LocalPilotHealthExamPersistenceError();
  }
}

async function requireById(
  transaction: Queryable,
  input: Readonly<{
    principal: PrincipalTransactionScope;
    examId: string;
    expectedVersion: number;
  }>,
) {
  const row = await selectById(transaction, input.principal, input.examId);
  if (row === undefined) throw new LocalPilotHealthExamNotFoundError();
  return row;
}

async function countRetained(transaction: Queryable, principal: PrincipalTransactionScope) {
  try {
    const result = await transaction.query<{ retained_count: unknown }>(
      `SELECT count(*)::integer AS retained_count
       FROM local_pilot_asq3_reports
       WHERE household_id = $1 AND document_type = $2 AND schema_id = $3`,
      [principal.householdId, DOCUMENT_TYPE, LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID],
    );
    const count = result.rows[0]?.retained_count;
    if (
      result.rowCount !== 1 ||
      result.rows.length !== 1 ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0
    ) {
      throw new LocalPilotHealthExamPersistenceError();
    }
    return count;
  } catch (error) {
    if (error instanceof LocalPilotHealthExamPersistenceError) throw error;
    throw new LocalPilotHealthExamPersistenceError();
  }
}

async function nextLineageRevision(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  lineageRootId: string,
) {
  try {
    const result = await transaction.query<{ max_revision: unknown }>(
      `SELECT max(revision_number)::integer AS max_revision
       FROM local_pilot_asq3_reports
       WHERE household_id = $1 AND lineage_root_id = $2
         AND document_type = $3 AND schema_id = $4`,
      [principal.householdId, lineageRootId, DOCUMENT_TYPE, LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID],
    );
    const maximum = result.rows[0]?.max_revision;
    if (
      result.rowCount !== 1 ||
      result.rows.length !== 1 ||
      typeof maximum !== 'number' ||
      !Number.isSafeInteger(maximum) ||
      maximum < 1 ||
      maximum >= MAX_VERSION
    ) {
      throw new LocalPilotHealthExamLineageError();
    }
    return maximum + 1;
  } catch (error) {
    if (error instanceof LocalPilotHealthExamLineageError) throw error;
    throw new LocalPilotHealthExamPersistenceError();
  }
}

async function hasLineageChild(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  examId: string,
) {
  try {
    const result = await transaction.query<{ has_child: unknown }>(
      `SELECT EXISTS (
         SELECT 1 FROM local_pilot_asq3_reports
         WHERE household_id = $1 AND corrects_id = $2
           AND document_type = $3 AND schema_id = $4
       ) AS has_child`,
      [principal.householdId, examId, DOCUMENT_TYPE, LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID],
    );
    const hasChild = result.rows[0]?.has_child;
    if (result.rowCount !== 1 || result.rows.length !== 1 || typeof hasChild !== 'boolean') {
      throw new LocalPilotHealthExamPersistenceError();
    }
    return hasChild;
  } catch (error) {
    if (error instanceof LocalPilotHealthExamPersistenceError) throw error;
    throw new LocalPilotHealthExamPersistenceError();
  }
}

async function mutate(
  transaction: Queryable,
  sql: string,
  values: readonly unknown[],
  householdId: string,
  signal?: AbortSignal,
) {
  try {
    const result = await transaction.query<HealthExamRow>(sql, values);
    signal?.throwIfAborted();
    if (result.rowCount !== 1 || result.rows.length !== 1) {
      throw new LocalPilotHealthExamVersionConflictError();
    }
    return validRow(result.rows[0], householdId);
  } catch (error) {
    signal?.throwIfAborted();
    if (
      error instanceof LocalPilotHealthExamVersionConflictError ||
      error instanceof LocalPilotHealthExamPersistenceError ||
      error instanceof LocalPilotHealthExamLineageError
    ) {
      throw error;
    }
    if (isPostgresLineageViolation(error)) throw new LocalPilotHealthExamLineageError();
    throw new LocalPilotHealthExamPersistenceError();
  }
}

function validRow(
  candidate: HealthExamRow | undefined,
  householdId: string,
  requireSource = false,
): ValidHealthExamRow {
  const id = candidate?.id;
  const status = candidate?.status;
  const lineageRootId = candidate?.lineage_root_id;
  const correctsId = candidate?.corrects_id;
  if (
    candidate === undefined ||
    candidate.household_id !== householdId ||
    typeof id !== 'string' ||
    !OPAQUE_ID_PATTERN.test(id) ||
    typeof lineageRootId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(lineageRootId) ||
    (correctsId !== null &&
      (typeof correctsId !== 'string' || !OPAQUE_ID_PATTERN.test(correctsId))) ||
    (status !== 'draft' && status !== 'confirmed' && status !== 'superseded')
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const revisionNumber = positiveInteger(candidate.revision_number, MAX_VERSION);
  const isCurrent = candidate.is_current;
  const version = positiveInteger(candidate.version, MAX_VERSION);
  const mediaType = validStoredMediaType(candidate.source_media_type);
  const byteSize = positiveInteger(
    candidate.source_byte_size,
    LOCAL_PILOT_HEALTH_EXAM_SOURCE_MAX_BYTES,
  );
  const createdAt = canonicalTimestamp(candidate.created_at);
  const updatedAt = canonicalTimestamp(candidate.updated_at);
  const confirmedAt = optionalTimestamp(candidate.confirmed_at);
  const retiredAt = optionalTimestamp(candidate.retired_at);
  const confirmedBy = optionalMemberId(candidate.confirmed_by_member_id);
  const retiredBy = optionalMemberId(candidate.retired_by_member_id);
  const retirementReason = optionalRetirementReason(candidate.retirement_reason);
  const sourceCiphertext =
    candidate.source_ciphertext === undefined
      ? undefined
      : validSourceContainer(candidate.source_ciphertext);
  if (
    (confirmedAt === undefined) !== (confirmedBy === undefined) ||
    (retiredAt === undefined) !== (retiredBy === undefined) ||
    (retiredAt === undefined) !== (retirementReason === undefined) ||
    (status === 'draft' && (confirmedAt !== undefined || retiredAt !== undefined)) ||
    (status === 'confirmed' && (confirmedAt === undefined || retiredAt !== undefined)) ||
    (status === 'superseded' && retirementReason === undefined) ||
    (retirementReason === 'discarded_draft' && confirmedAt !== undefined) ||
    (retirementReason === 'deactivated_confirmed' && confirmedAt === undefined) ||
    createdAt > updatedAt ||
    (confirmedAt !== undefined && (confirmedAt < createdAt || confirmedAt > updatedAt)) ||
    (retiredAt !== undefined && (retiredAt < createdAt || retiredAt > updatedAt)) ||
    typeof isCurrent !== 'boolean' ||
    (isCurrent && status !== 'confirmed') ||
    (correctsId === null && (lineageRootId !== id || revisionNumber !== 1)) ||
    (correctsId !== null && (correctsId === id || lineageRootId === id || revisionNumber < 2)) ||
    (requireSource && sourceCiphertext === undefined)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return Object.freeze({
    household_id: householdId,
    id,
    lineage_root_id: lineageRootId,
    ...(correctsId === null ? {} : { corrects_id: correctsId }),
    revision_number: revisionNumber,
    is_current: isCurrent,
    version,
    status,
    report_ciphertext: validPaf2(candidate.report_ciphertext, PAYLOAD_CIPHERTEXT_MAX_BYTES),
    source_media_type: mediaType,
    source_byte_size: byteSize,
    source_fingerprint: validFingerprint(candidate.source_fingerprint),
    ...(sourceCiphertext === undefined ? {} : { source_ciphertext: sourceCiphertext }),
    created_at: createdAt,
    updated_at: updatedAt,
    ...(confirmedBy === undefined ? {} : { confirmed_by_member_id: confirmedBy }),
    ...(confirmedAt === undefined ? {} : { confirmed_at: confirmedAt }),
    ...(retirementReason === undefined ? {} : { retirement_reason: retirementReason }),
    ...(retiredAt === undefined ? {} : { retired_at: retiredAt }),
    ...(retiredBy === undefined ? {} : { retired_by_member_id: retiredBy }),
  });
}

function examResult(
  row: ValidHealthExamRow,
  envelope: NormalizedEnvelope,
  changedFields: readonly LocalPilotHealthExamChangedField[],
  sourceChanged: boolean,
): LocalPilotHealthExam {
  return Object.freeze({
    examId: row.id,
    lineageRootId: row.lineage_root_id,
    ...(row.corrects_id === undefined ? {} : { correctsId: row.corrects_id }),
    revisionNumber: row.revision_number,
    isCurrent: row.is_current,
    schemaId: LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
    version: row.version,
    status: row.status,
    exam: envelope.exam,
    source: Object.freeze({
      filename: envelope.filename,
      mediaType: row.source_media_type,
      byteSize: row.source_byte_size,
    }),
    changedFields,
    sourceChanged,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.confirmed_at === undefined ? {} : { confirmedAt: row.confirmed_at }),
    ...(row.retirement_reason === undefined ? {} : { retirementReason: row.retirement_reason }),
    ...(row.retired_at === undefined ? {} : { retiredAt: row.retired_at }),
  });
}

function changedExamFields(
  parent: LocalPilotHealthExamData,
  correction: LocalPilotHealthExamData,
): readonly LocalPilotHealthExamChangedField[] {
  const changed: LocalPilotHealthExamChangedField[] = [];
  if (parent.examDate !== correction.examDate) changed.push('examDate');
  if (parent.ageMonths !== correction.ageMonths) changed.push('ageMonths');
  if (parent.measurements.heightCm !== correction.measurements.heightCm) {
    changed.push('measurements.heightCm');
  }
  if (parent.measurements.weightKg !== correction.measurements.weightKg) {
    changed.push('measurements.weightKg');
  }
  if (parent.measurements.headCircumferenceCm !== correction.measurements.headCircumferenceCm) {
    changed.push('measurements.headCircumferenceCm');
  }
  if (parent.measurements.teethCount !== correction.measurements.teethCount) {
    changed.push('measurements.teethCount');
  }
  if (parent.assessment !== correction.assessment) changed.push('assessment');
  if (parent.followUpDate !== correction.followUpDate) changed.push('followUpDate');
  return Object.freeze(changed);
}

function normalizeListInput(input: ListLocalPilotHealthExamsInput) {
  return validPrincipal(exactRecord(input, ['principal'])['principal']);
}

function normalizeCreateInput(input: CreateLocalPilotHealthExamDraftInput) {
  const candidate = exactRecord(input, ['exam', 'examId', 'principal', 'source']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    examId: validOpaqueId(candidate['examId']),
    exam: normalizeExam(candidate['exam']),
    source: normalizeSource(candidate['source']),
  });
}

function normalizeCreateCorrectionInput(input: CreateLocalPilotHealthExamCorrectionDraftInput) {
  const hasSource = typeof input === 'object' && input !== null && Object.hasOwn(input, 'source');
  const candidate = exactRecord(
    input,
    hasSource
      ? ['correctsExamId', 'exam', 'examId', 'expectedVersion', 'principal', 'source']
      : ['correctsExamId', 'exam', 'examId', 'expectedVersion', 'principal'],
  );
  const examId = validOpaqueId(candidate['examId']);
  const correctsExamId = validOpaqueId(candidate['correctsExamId']);
  if (examId === correctsExamId) throw new LocalPilotHealthExamValidationError();
  const source = hasSource ? normalizeSource(candidate['source']) : undefined;
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    examId,
    correctsExamId,
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
    exam: normalizeExam(candidate['exam']),
    ...(source === undefined ? {} : { source }),
  });
}

function normalizeUpdateInput(input: UpdateLocalPilotHealthExamDraftInput) {
  const hasSource = typeof input === 'object' && input !== null && Object.hasOwn(input, 'source');
  const candidate = exactRecord(
    input,
    hasSource
      ? ['exam', 'examId', 'expectedVersion', 'principal', 'source']
      : ['exam', 'examId', 'expectedVersion', 'principal'],
  );
  const source = hasSource ? normalizeSource(candidate['source']) : undefined;
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    examId: validOpaqueId(candidate['examId']),
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
    exam: normalizeExam(candidate['exam']),
    ...(source === undefined ? {} : { source }),
  });
}

function normalizeLifecycleInput(input: LocalPilotHealthExamLifecycleInput) {
  const candidate = exactRecord(input, ['examId', 'expectedVersion', 'principal']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    examId: validOpaqueId(candidate['examId']),
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
  });
}

function normalizeSourceInput(input: GetLocalPilotHealthExamSourceInput) {
  const candidate = exactRecord(input, ['examId', 'principal']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    examId: validOpaqueId(candidate['examId']),
  });
}

function normalizeGetConfirmedExactInput(input: GetConfirmedExactLocalPilotHealthExamInput) {
  const candidate = exactRecord(input, ['examId', 'principal', 'version']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    examId: validOpaqueId(candidate['examId']),
    version: validExpectedVersion(candidate['version']),
  });
}

function normalizeExam(value: unknown): LocalPilotHealthExamData {
  const candidate = exactRecord(value, [
    'ageMonths',
    'assessment',
    'examDate',
    'followUpDate',
    'measurements',
  ]);
  const measurements = exactRecord(candidate['measurements'], [
    'headCircumferenceCm',
    'heightCm',
    'teethCount',
    'weightKg',
  ]);
  const examDate = validDate(candidate['examDate'], false);
  const followUpDate = nullableDate(candidate['followUpDate']);
  if (followUpDate !== null && followUpDate < examDate) {
    throw new LocalPilotHealthExamValidationError();
  }
  return Object.freeze({
    examDate,
    ageMonths: rangedNumber(candidate['ageMonths'], 0, 216, true),
    measurements: Object.freeze({
      heightCm: rangedNumber(measurements['heightCm'], 20, 220),
      weightKg: rangedNumber(measurements['weightKg'], 0.5, 150),
      headCircumferenceCm: nullableRangedNumber(measurements['headCircumferenceCm'], 15, 80),
      teethCount: nullableRangedNumber(measurements['teethCount'], 0, 32, true),
    }),
    assessment: normalizedText(candidate['assessment'], 0, 2_000, true),
    followUpDate,
  });
}

function normalizeSource(value: unknown): LocalPilotHealthExamSourceInput {
  const candidate = exactRecord(value, ['bytes', 'filename', 'mediaType']);
  const filename = normalizedText(candidate['filename'], 1, 255, false);
  if (filename === '.' || filename === '..' || /[\\/\p{Cc}]/u.test(filename)) {
    throw new LocalPilotHealthExamValidationError();
  }
  const mediaType = candidate['mediaType'];
  if (mediaType !== 'application/pdf' && mediaType !== 'image/jpeg' && mediaType !== 'image/png') {
    throw new LocalPilotHealthExamValidationError();
  }
  const bytes = candidate['bytes'];
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 1 ||
    bytes.byteLength > LOCAL_PILOT_HEALTH_EXAM_SOURCE_MAX_BYTES ||
    !matchesMediaSignature(bytes, mediaType)
  ) {
    throw new LocalPilotHealthExamValidationError();
  }
  return Object.freeze({ filename, mediaType, bytes: new Uint8Array(bytes) });
}

function canonicalEnvelope(envelope: NormalizedEnvelope) {
  return JSON.stringify([
    1,
    LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID,
    {
      filename: envelope.filename,
      exam: {
        ageMonths: envelope.exam.ageMonths,
        assessment: envelope.exam.assessment,
        examDate: envelope.exam.examDate,
        followUpDate: envelope.exam.followUpDate,
        measurements: {
          headCircumferenceCm: envelope.exam.measurements.headCircumferenceCm,
          heightCm: envelope.exam.measurements.heightCm,
          teethCount: envelope.exam.measurements.teethCount,
          weightKg: envelope.exam.measurements.weightKg,
        },
      },
    },
  ]);
}

function parseCanonicalEnvelope(value: string): NormalizedEnvelope {
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 3 ||
      parsed[0] !== 1 ||
      parsed[1] !== LOCAL_PILOT_HEALTH_EXAM_SCHEMA_ID
    ) {
      throw new LocalPilotHealthExamPersistenceError();
    }
    const candidate = exactRecord(parsed[2], ['exam', 'filename']);
    const envelope = Object.freeze({
      filename: normalizedText(candidate['filename'], 1, 255, false),
      exam: normalizeExam(candidate['exam']),
    });
    if (canonicalEnvelope(envelope) !== value) throw new LocalPilotHealthExamPersistenceError();
    return envelope;
  } catch (error) {
    if (error instanceof LocalPilotHealthExamPersistenceError) throw error;
    throw new LocalPilotHealthExamPersistenceError();
  }
}

function matchesMediaSignature(bytes: Uint8Array, mediaType: LocalPilotHealthExamSourceMediaType) {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mediaType === 'application/pdf') return source.subarray(0, 5).toString('ascii') === '%PDF-';
  if (mediaType === 'image/jpeg') {
    return source[0] === 0xff && source[1] === 0xd8 && source[2] === 0xff;
  }
  return source
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

function encodeSource(chunks: readonly Uint8Array[], sourceByteSize: number) {
  if (
    chunks.length < 1 ||
    chunks.length > 16 ||
    chunks.length !== Math.ceil(sourceByteSize / SOURCE_CHUNK_BYTES)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const byteLength =
    SOURCE_HEADER_BYTES +
    chunks.reduce((total, chunk) => total + SOURCE_LENGTH_BYTES + chunk.byteLength, 0);
  if (byteLength > SOURCE_CONTAINER_MAX_BYTES) throw new LocalPilotHealthExamPersistenceError();
  const container = Buffer.allocUnsafe(byteLength);
  SOURCE_MAGIC.copy(container, 0);
  container[SOURCE_MAGIC.byteLength] = chunks.length;
  container.writeUInt32BE(sourceByteSize, SOURCE_MAGIC.byteLength + 1);
  let offset = SOURCE_HEADER_BYTES;
  for (const chunk of chunks) {
    container.writeUInt32BE(chunk.byteLength, offset);
    offset += SOURCE_LENGTH_BYTES;
    Buffer.from(chunk).copy(container, offset);
    offset += chunk.byteLength;
  }
  return new Uint8Array(container);
}

function parseSource(container: Uint8Array, sourceByteSize: number) {
  const value = Buffer.from(container);
  if (
    value.byteLength < SOURCE_HEADER_BYTES + SOURCE_LENGTH_BYTES + PAF2_MINIMUM_BYTES ||
    value.byteLength > SOURCE_CONTAINER_MAX_BYTES ||
    !value.subarray(0, SOURCE_MAGIC.byteLength).equals(SOURCE_MAGIC) ||
    value.readUInt32BE(SOURCE_MAGIC.byteLength + 1) !== sourceByteSize
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const count = value[SOURCE_MAGIC.byteLength];
  if (
    count === undefined ||
    count < 1 ||
    count > 16 ||
    count !== Math.ceil(sourceByteSize / SOURCE_CHUNK_BYTES)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const chunks: Uint8Array[] = [];
  let offset = SOURCE_HEADER_BYTES;
  for (let index = 0; index < count; index += 1) {
    if (offset + SOURCE_LENGTH_BYTES > value.byteLength) {
      throw new LocalPilotHealthExamPersistenceError();
    }
    const length = value.readUInt32BE(offset);
    offset += SOURCE_LENGTH_BYTES;
    if (length < PAF2_MINIMUM_BYTES || offset + length > value.byteLength) {
      throw new LocalPilotHealthExamPersistenceError();
    }
    chunks.push(
      validPaf2(value.subarray(offset, offset + length), SOURCE_CHUNK_CIPHERTEXT_MAX_BYTES),
    );
    offset += length;
  }
  if (offset !== value.byteLength) throw new LocalPilotHealthExamPersistenceError();
  return Object.freeze(chunks);
}

function validSourceContainer(value: unknown) {
  if (!(value instanceof Uint8Array)) throw new LocalPilotHealthExamPersistenceError();
  const container = Buffer.from(value);
  if (
    container.byteLength < SOURCE_HEADER_BYTES + SOURCE_LENGTH_BYTES + PAF2_MINIMUM_BYTES ||
    container.byteLength > SOURCE_CONTAINER_MAX_BYTES ||
    !container.subarray(0, SOURCE_MAGIC.byteLength).equals(SOURCE_MAGIC)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return new Uint8Array(container);
}

function validPaf2(value: unknown, maximumBytes: number) {
  if (!(value instanceof Uint8Array)) throw new LocalPilotHealthExamPersistenceError();
  const envelope = Buffer.from(value);
  const keyIdLength = envelope[4];
  if (
    envelope.byteLength < PAF2_MINIMUM_BYTES ||
    envelope.byteLength > maximumBytes ||
    !envelope.subarray(0, PAF2_MAGIC.byteLength).equals(PAF2_MAGIC) ||
    keyIdLength === undefined ||
    keyIdLength < 1 ||
    keyIdLength > PAF2_KEY_ID_MAX_BYTES ||
    envelope.byteLength < 5 + keyIdLength + 12 + 16
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const keyIdBytes = envelope.subarray(5, 5 + keyIdLength);
  const keyId = keyIdBytes.toString('ascii');
  if (!Buffer.from(keyId, 'ascii').equals(keyIdBytes) || !PAF2_KEY_ID_PATTERN.test(keyId)) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return new Uint8Array(envelope);
}

function payloadProtectionContext(householdId: string, examId: string): FieldProtectionContext {
  return Object.freeze({
    purpose: PAYLOAD_PROTECTION_PURPOSE,
    householdId,
    recordId: examId,
    fieldName: 'exam',
  });
}

function sourceProtectionContext(
  householdId: string,
  examId: string,
  chunkIndex: number,
): FieldProtectionContext {
  return Object.freeze({
    purpose: SOURCE_PROTECTION_PURPOSE,
    householdId,
    recordId: examId,
    fieldName: `source:${String(chunkIndex)}`,
  });
}

function validPrincipal(value: unknown): PrincipalTransactionScope {
  const candidate = exactRecord(value, ['householdId', 'memberId']);
  return Object.freeze({
    householdId: validOpaqueId(candidate['householdId']),
    memberId: validOpaqueId(candidate['memberId']),
  });
}

function validOpaqueId(value: unknown) {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotHealthExamValidationError();
  }
  return value;
}

function validExpectedVersion(value: unknown) {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_VERSION
  ) {
    throw new LocalPilotHealthExamValidationError();
  }
  return value;
}

function rangedNumber(value: unknown, minimum: number, maximum: number, integer = false) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Object.is(value, -0) ||
    value < minimum ||
    value > maximum ||
    (integer && !Number.isSafeInteger(value))
  ) {
    throw new LocalPilotHealthExamValidationError();
  }
  return value;
}

function nullableRangedNumber(value: unknown, minimum: number, maximum: number, integer = false) {
  return value === null ? null : rangedNumber(value, minimum, maximum, integer);
}

function validDate(value: unknown, allowFuture: boolean) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new LocalPilotHealthExamValidationError();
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
    (!allowFuture && value > currentLocalCalendarDate())
  ) {
    throw new LocalPilotHealthExamValidationError();
  }
  return value;
}

function nullableDate(value: unknown) {
  return value === null ? null : validDate(value, true);
}

function normalizedText(
  value: unknown,
  minimumBytes: number,
  maximumBytes: number,
  allowLf: boolean,
) {
  if (typeof value !== 'string' || hasControlCharacter(value, allowLf)) {
    throw new LocalPilotHealthExamValidationError();
  }
  const normalized = value.trim();
  const bytes = Buffer.from(normalized, 'utf8');
  try {
    if (
      bytes.byteLength < minimumBytes ||
      bytes.byteLength > maximumBytes ||
      bytes.toString('utf8') !== normalized
    ) {
      throw new LocalPilotHealthExamValidationError();
    }
    return normalized;
  } finally {
    bytes.fill(0);
  }
}

function hasControlCharacter(value: string, allowLf: boolean) {
  for (const character of value) {
    const code = character.codePointAt(0);
    if (
      code !== undefined &&
      ((code <= 0x1f && !(allowLf && code === 0x0a)) || (code >= 0x7f && code <= 0x9f))
    ) {
      return true;
    }
  }
  return false;
}

function currentLocalCalendarDate() {
  const now = new Date();
  return [
    String(now.getFullYear()).padStart(4, '0'),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}

function validStoredMediaType(value: unknown): LocalPilotHealthExamSourceMediaType {
  if (value !== 'application/pdf' && value !== 'image/jpeg' && value !== 'image/png') {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return value;
}

function validFingerprint(value: unknown) {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value, 'utf8') < 16 ||
    Buffer.byteLength(value, 'utf8') > 256 ||
    /\p{Cc}/u.test(value)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return value;
}

function positiveInteger(value: unknown, maximum: number) {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return parsed;
}

function optionalMemberId(value: unknown) {
  if (value === null) return undefined;
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return value;
}

function optionalRetirementReason(
  value: unknown,
): LocalPilotHealthExamRetirementReason | undefined {
  if (value === null) return undefined;
  if (value !== 'discarded_draft' && value !== 'deactivated_confirmed') {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return value;
}

function canonicalTimestamp(value: unknown) {
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return value.toISOString();
}

function optionalTimestamp(value: unknown) {
  return value === null ? undefined : canonicalTimestamp(value);
}

function exactRecord(value: unknown, expectedKeys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotHealthExamValidationError();
  }
  const candidate = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(candidate);
  const actual = ownKeys.filter((key): key is string => typeof key === 'string').sort();
  const expected = [...expectedKeys].sort();
  if (
    actual.length !== ownKeys.length ||
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index]) ||
    actual.some((key) => !hasOwnDataProperty(candidate, key))
  ) {
    throw new LocalPilotHealthExamValidationError();
  }
  return candidate;
}

function strictOptions(options: unknown): PgLocalPilotHealthExamRepositoryOptions {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const keys = Reflect.ownKeys(options);
  if (
    keys.length !== 2 ||
    keys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'transactionPort' && key !== 'fieldProtector') ||
        !hasOwnDataProperty(options, key),
    )
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return options as PgLocalPilotHealthExamRepositoryOptions;
}

function hasOwnDataProperty(value: object, key: PropertyKey) {
  const property = Object.getOwnPropertyDescriptor(value, key);
  return property !== undefined && Object.hasOwn(property, 'value');
}

function isPostgresLineageViolation(error: unknown) {
  if (typeof error !== 'object' || error === null || !Object.hasOwn(error, 'code')) return false;
  const code: unknown = (error as Record<string, unknown>)['code'];
  return code === '23503' || code === '23505' || code === '23514' || code === 'P0001';
}
