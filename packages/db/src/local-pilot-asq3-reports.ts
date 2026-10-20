import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';

const PAF2_MAGIC = Buffer.from('PAF2', 'ascii');
const PAF2_MINIMUM_BYTES = 4 + 1 + 1 + 12 + 16;
const PAF2_KEY_ID_MAX_BYTES = 31;
const PAF2_KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
const PASQ1_MAGIC = Buffer.from('PASQ1', 'ascii');
const PASQ1_HEADER_BYTES = PASQ1_MAGIC.byteLength + 1 + 4;
const PASQ1_LENGTH_BYTES = 4;
const REPORT_CIPHERTEXT_MAX_BYTES = 32 * 1024;
const SOURCE_CHUNK_BYTES = 512 * 1024;
const SOURCE_CHUNK_CIPHERTEXT_MAX_BYTES = 700_000;
const SOURCE_CONTAINER_MAX_BYTES = 12 * 1024 * 1024;
const MAX_REPORT_VERSION = 2_147_483_647;
const REPORT_PROTECTION_PURPOSE = 'local-pilot-asq3-report:v1';
const SOURCE_PROTECTION_PURPOSE = 'local-pilot-asq3-source-chunk:v1';
const SOURCE_FINGERPRINT_PURPOSE = 'local-pilot-asq3-source-fingerprint:v1';

export const LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES = 8 * 1024 * 1024;
export const LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS = 256;
export const LOCAL_PILOT_ASQ3_INTERVAL_MONTHS = Object.freeze([
  2, 4, 6, 8, 9, 10, 12, 14, 16, 18, 20, 22, 24, 27, 30, 33, 36, 42, 48, 54, 60,
] as const);
export const LOCAL_PILOT_ASQ3_DOMAIN_KEYS = Object.freeze([
  'communication',
  'grossMotor',
  'fineMotor',
  'problemSolving',
  'personalSocial',
] as const);

export type LocalPilotAsq3IntervalMonths = (typeof LOCAL_PILOT_ASQ3_INTERVAL_MONTHS)[number];
export type LocalPilotAsq3Domain = (typeof LOCAL_PILOT_ASQ3_DOMAIN_KEYS)[number];
export type LocalPilotAsq3ResultZone =
  'on_schedule' | 'above_cutoff' | 'monitoring' | 'below_cutoff';
export type LocalPilotAsq3ReportStatus = 'draft' | 'confirmed' | 'superseded';
export type LocalPilotAsq3ReportRetirementReason = 'discarded_draft' | 'deactivated_confirmed';
export type LocalPilotAsq3SourceMediaType = 'application/pdf' | 'image/jpeg' | 'image/png';

export type LocalPilotAsq3DomainResult = Readonly<{
  score: number;
  result: LocalPilotAsq3ResultZone;
}>;
export type LocalPilotAsq3ReportDomainResult = LocalPilotAsq3DomainResult;
export type LocalPilotAsq3ReportResult = LocalPilotAsq3ResultZone;
export type LocalPilotAsq3ReportChangedField =
  | 'questionnaireIntervalMonths'
  | 'assessmentDate'
  | 'domains.communication.score'
  | 'domains.communication.result'
  | 'domains.grossMotor.score'
  | 'domains.grossMotor.result'
  | 'domains.fineMotor.score'
  | 'domains.fineMotor.result'
  | 'domains.problemSolving.score'
  | 'domains.problemSolving.result'
  | 'domains.personalSocial.score'
  | 'domains.personalSocial.result'
  | 'notes';

export type LocalPilotAsq3ReportData = Readonly<{
  questionnaireIntervalMonths: LocalPilotAsq3IntervalMonths;
  assessmentDate: string;
  domains: Readonly<Record<LocalPilotAsq3Domain, LocalPilotAsq3DomainResult>>;
  notes: string;
}>;

export type LocalPilotAsq3SourceInput = Readonly<{
  filename: string;
  mediaType: LocalPilotAsq3SourceMediaType;
  bytes: Uint8Array;
}>;
export type LocalPilotAsq3ReportSourceInput = LocalPilotAsq3SourceInput;

export type LocalPilotAsq3SourceMetadata = Readonly<{
  filename: string;
  mediaType: LocalPilotAsq3SourceMediaType;
  byteSize: number;
}>;

export type LocalPilotAsq3Report = Readonly<{
  reportId: string;
  lineageRootId: string;
  correctsId?: string;
  revisionNumber: number;
  isCurrent: boolean;
  version: number;
  status: LocalPilotAsq3ReportStatus;
  report: LocalPilotAsq3ReportData;
  source: LocalPilotAsq3SourceMetadata;
  changedFields: readonly LocalPilotAsq3ReportChangedField[];
  sourceChanged: boolean;
  createdAt: string;
  updatedAt: string;
  confirmedAt?: string;
  retirementReason?: LocalPilotAsq3ReportRetirementReason;
  retiredAt?: string;
}>;

export type LocalPilotAsq3ReportSource = Readonly<{
  reportId: string;
  version: number;
  filename: string;
  mediaType: LocalPilotAsq3SourceMediaType;
  byteSize: number;
  bytes: Uint8Array;
}>;

export type ListLocalPilotAsq3ReportsInput = Readonly<{
  principal: PrincipalTransactionScope;
}>;

export type CreateLocalPilotAsq3ReportDraftInput = Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  report: LocalPilotAsq3ReportData;
  source: LocalPilotAsq3SourceInput;
}>;

export type CreateLocalPilotAsq3ReportCorrectionDraftInput = Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  correctsReportId: string;
  expectedVersion: number;
  report: LocalPilotAsq3ReportData;
  source?: LocalPilotAsq3SourceInput;
}>;

export type UpdateLocalPilotAsq3ReportDraftInput = Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  expectedVersion: number;
  report: LocalPilotAsq3ReportData;
  source?: LocalPilotAsq3SourceInput;
}>;

export type LocalPilotAsq3ReportLifecycleInput = Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  expectedVersion: number;
}>;
export type ConfirmLocalPilotAsq3ReportDraftInput = LocalPilotAsq3ReportLifecycleInput;
export type DiscardLocalPilotAsq3ReportDraftInput = LocalPilotAsq3ReportLifecycleInput;
export type DeactivateLocalPilotAsq3ReportConfirmedInput = LocalPilotAsq3ReportLifecycleInput;
export type DeleteLocalPilotAsq3ReportInput = LocalPilotAsq3ReportLifecycleInput;

export type GetLocalPilotAsq3ReportSourceInput = Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
}>;

export type GetConfirmedExactLocalPilotAsq3ReportInput = Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  version: number;
}>;

export type PgLocalPilotAsq3ReportRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
}>;

export class LocalPilotAsq3ReportValidationError extends Error {
  readonly code = 'LOCAL_PILOT_ASQ3_REPORT_INVALID';

  constructor() {
    super('Local pilot ASQ-3 report input is invalid');
    this.name = 'LocalPilotAsq3ReportValidationError';
  }
}

export class LocalPilotAsq3ReportAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_ASQ3_REPORT_AUTHORITY_UNAVAILABLE';

  constructor() {
    super('Local pilot ASQ-3 report authority is unavailable');
    this.name = 'LocalPilotAsq3ReportAuthorityError';
  }
}

export class LocalPilotAsq3ReportVersionConflictError extends Error {
  readonly code = 'LOCAL_PILOT_ASQ3_REPORT_VERSION_CONFLICT';

  constructor() {
    super('Local pilot ASQ-3 report version conflicts with current state');
    this.name = 'LocalPilotAsq3ReportVersionConflictError';
  }
}

export class LocalPilotAsq3ReportNotFoundError extends Error {
  readonly code = 'LOCAL_PILOT_ASQ3_REPORT_NOT_FOUND';

  constructor() {
    super('Local pilot ASQ-3 report was not found');
    this.name = 'LocalPilotAsq3ReportNotFoundError';
  }
}

export class LocalPilotAsq3ReportCapacityError extends Error {
  readonly code = 'LOCAL_PILOT_ASQ3_REPORT_CAPACITY_REACHED';

  constructor() {
    super('Local pilot ASQ-3 report capacity has been reached');
    this.name = 'LocalPilotAsq3ReportCapacityError';
  }
}

export class LocalPilotAsq3ReportPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_ASQ3_REPORT_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot ASQ-3 report persistence failed');
    this.name = 'LocalPilotAsq3ReportPersistenceError';
  }
}

export class LocalPilotAsq3ReportLineageError extends Error {
  readonly code = 'LOCAL_PILOT_ASQ3_REPORT_LINEAGE_INVALID';

  constructor() {
    super('Local pilot ASQ-3 report correction lineage is invalid');
    this.name = 'LocalPilotAsq3ReportLineageError';
  }
}

type LocalPilotAsq3ReportRow = Readonly<{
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

type ValidLocalPilotAsq3ReportRow = Readonly<{
  household_id: string;
  id: string;
  lineage_root_id: string;
  corrects_id?: string;
  revision_number: number;
  is_current: boolean;
  version: number;
  status: LocalPilotAsq3ReportStatus;
  report_ciphertext: Uint8Array;
  source_media_type: LocalPilotAsq3SourceMediaType;
  source_byte_size: number;
  source_fingerprint: string;
  source_ciphertext?: Uint8Array;
  created_at: string;
  updated_at: string;
  confirmed_by_member_id?: string;
  confirmed_at?: string;
  retirement_reason?: LocalPilotAsq3ReportRetirementReason;
  retired_at?: string;
  retired_by_member_id?: string;
}>;

type NormalizedReportEnvelope = Readonly<{
  filename: string;
  report: LocalPilotAsq3ReportData;
}>;

type ActiveAuthority = Readonly<{ relationship: 'husband' | 'wife' }>;

/** Shared, encrypted ASQ-3 reports and original files for the standalone local alpha. */
export class PgLocalPilotAsq3ReportRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;

  constructor(options: PgLocalPilotAsq3ReportRepositoryOptions) {
    const candidate = strictOptions(options);
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
  }

  async list(
    input: ListLocalPilotAsq3ReportsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotAsq3Report[]> {
    const principal = normalizeListInput(input);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, principal, false);
        signal?.throwIfAborted();
        const rows = await selectReportRows(transaction, principal);
        const reports = await Promise.all(
          rows.map((row) => this.#revealReport(transaction, row, signal)),
        );
        signal?.throwIfAborted();
        return Object.freeze(reports);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async listCurrentConfirmed(
    input: ListLocalPilotAsq3ReportsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotAsq3Report[]> {
    const principal = normalizeListInput(input);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, principal, false);
        signal?.throwIfAborted();
        const rows = await selectReportRows(transaction, principal, true);
        const reports = await Promise.all(
          rows.map((row) => this.#revealReport(transaction, row, signal)),
        );
        signal?.throwIfAborted();
        return Object.freeze(reports);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getConfirmedExact(
    input: GetConfirmedExactLocalPilotAsq3ReportInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report | undefined> {
    const normalized = normalizeGetConfirmedExactInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, normalized.principal, false);
        signal?.throwIfAborted();
        const row = await selectReportById(transaction, normalized.principal, normalized.reportId);
        signal?.throwIfAborted();
        if (row === undefined || row.status !== 'confirmed' || row.version !== normalized.version) {
          return undefined;
        }
        return await this.#revealReport(transaction, row, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async createDraft(
    input: CreateLocalPilotAsq3ReportDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const normalized = normalizeCreateInput(input);
    try {
      return await this.#transactions.withPrincipalTransaction(
        normalized.principal,
        async (transaction) => {
          await requireActiveAuthority(transaction, normalized.principal, true);
          signal?.throwIfAborted();
          const envelope = Object.freeze({
            filename: normalized.source.filename,
            report: normalized.report,
          });
          const canonicalEnvelope = canonicalReportEnvelope(envelope);
          const existing = await selectReportById(
            transaction,
            normalized.principal,
            normalized.reportId,
          );
          if (existing !== undefined) {
            const sourceFingerprint = await this.#fingerprintSource(normalized.source.bytes);
            return await this.#requireExactPayloadReplay(
              transaction,
              existing,
              canonicalEnvelope,
              normalized.source,
              sourceFingerprint,
              signal,
            );
          }
          const retainedCount = await countRetainedReports(transaction, normalized.principal);
          if (retainedCount >= LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS) {
            throw new LocalPilotAsq3ReportCapacityError();
          }
          const sourceFingerprint = await this.#fingerprintSource(normalized.source.bytes);
          const reportCiphertext = await this.#protectReport(
            canonicalEnvelope,
            normalized.principal.householdId,
            normalized.reportId,
          );
          const sourceCiphertext = await this.#protectSource(
            normalized.source.bytes,
            normalized.principal.householdId,
            normalized.reportId,
            signal,
          );
          signal?.throwIfAborted();

          let inserted;
          try {
            inserted = await transaction.query<LocalPilotAsq3ReportRow>(
              `INSERT INTO local_pilot_asq3_reports
                 (household_id, id, lineage_root_id, corrects_id, revision_number, is_current,
                  version, status, report_ciphertext,
                  source_media_type, source_byte_size, source_fingerprint,
                  source_ciphertext, created_by_member_id, document_type, schema_id)
               VALUES ($1, $2, $2, NULL, 1, false, 1, 'draft', $3, $4, $5, $6, $7, $8,
                       'asq3_report', 'asq3-report/v1')
               ON CONFLICT (household_id, id) DO NOTHING
               RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                         is_current, version, status, report_ciphertext,
                         source_media_type, source_byte_size, source_fingerprint,
                         created_at, updated_at, confirmed_by_member_id, confirmed_at,
                         retirement_reason, retired_at, retired_by_member_id`,
              [
                normalized.principal.householdId,
                normalized.reportId,
                Buffer.from(reportCiphertext),
                normalized.source.mediaType,
                normalized.source.bytes.byteLength,
                sourceFingerprint,
                Buffer.from(sourceCiphertext),
                normalized.principal.memberId,
              ],
            );
          } catch {
            signal?.throwIfAborted();
            throw new LocalPilotAsq3ReportPersistenceError();
          }
          signal?.throwIfAborted();
          if (inserted.rowCount === 1 && inserted.rows.length === 1) {
            return await this.#revealReport(
              transaction,
              validRow(inserted.rows[0], normalized.principal.householdId),
              signal,
            );
          }
          if (inserted.rowCount !== 0 || inserted.rows.length !== 0) {
            throw new LocalPilotAsq3ReportPersistenceError();
          }

          const racedExisting = await selectReportById(
            transaction,
            normalized.principal,
            normalized.reportId,
          );
          if (racedExisting === undefined) throw new LocalPilotAsq3ReportPersistenceError();
          return await this.#requireExactPayloadReplay(
            transaction,
            racedExisting,
            canonicalEnvelope,
            normalized.source,
            sourceFingerprint,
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
    input: CreateLocalPilotAsq3ReportCorrectionDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const normalized = normalizeCreateCorrectionInput(input);
    let inheritedSourceBytes: Uint8Array | undefined;
    try {
      return await this.#transactions.withPrincipalTransaction(
        normalized.principal,
        async (transaction) => {
          await requireActiveAuthority(transaction, normalized.principal, true);
          signal?.throwIfAborted();
          const parent = await selectReportById(
            transaction,
            normalized.principal,
            normalized.correctsReportId,
            true,
            true,
          );
          if (parent === undefined) throw new LocalPilotAsq3ReportNotFoundError();
          if (parent.version !== normalized.expectedVersion) {
            throw new LocalPilotAsq3ReportVersionConflictError();
          }
          if (parent.status !== 'confirmed' || !parent.is_current) {
            throw new LocalPilotAsq3ReportLineageError();
          }
          const parentEnvelope = await this.#revealEnvelope(parent, signal);
          const effectiveFilename = normalized.source?.filename ?? parentEnvelope.filename;
          const effectiveMediaType = normalized.source?.mediaType ?? parent.source_media_type;
          const effectiveByteSize = normalized.source?.bytes.byteLength ?? parent.source_byte_size;
          const sourceFingerprint =
            normalized.source === undefined
              ? parent.source_fingerprint
              : await this.#fingerprintSource(normalized.source.bytes);
          const canonicalEnvelope = canonicalReportEnvelope({
            filename: effectiveFilename,
            report: normalized.report,
          });
          if (
            changedReportFields(parentEnvelope.report, normalized.report).length === 0 &&
            sourceFingerprint === parent.source_fingerprint
          ) {
            throw new LocalPilotAsq3ReportLineageError();
          }
          const existing = await selectReportById(
            transaction,
            normalized.principal,
            normalized.reportId,
          );
          if (existing !== undefined) {
            const existingEnvelope = await this.#revealEnvelope(existing, signal);
            if (
              existing.status !== 'draft' ||
              existing.lineage_root_id !== parent.lineage_root_id ||
              existing.corrects_id !== parent.id ||
              existing.revision_number <= parent.revision_number ||
              existing.is_current ||
              canonicalReportEnvelope(existingEnvelope) !== canonicalEnvelope ||
              existing.source_media_type !== effectiveMediaType ||
              existing.source_byte_size !== effectiveByteSize ||
              existing.source_fingerprint !== sourceFingerprint
            ) {
              throw new LocalPilotAsq3ReportVersionConflictError();
            }
            return await this.#revealReport(transaction, existing, signal);
          }
          if (
            (await countRetainedReports(transaction, normalized.principal)) >=
            LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS
          ) {
            throw new LocalPilotAsq3ReportCapacityError();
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
            throw new LocalPilotAsq3ReportPersistenceError();
          }
          const effectiveSource =
            normalized.source ??
            Object.freeze({
              filename: parentEnvelope.filename,
              mediaType: parent.source_media_type,
              bytes: inheritedBytes as Uint8Array,
            });
          const reportCiphertext = await this.#protectReport(
            canonicalEnvelope,
            normalized.principal.householdId,
            normalized.reportId,
          );
          const sourceCiphertext = await this.#protectSource(
            effectiveSource.bytes,
            normalized.principal.householdId,
            normalized.reportId,
            signal,
          );
          signal?.throwIfAborted();

          let inserted;
          try {
            inserted = await transaction.query<LocalPilotAsq3ReportRow>(
              `INSERT INTO local_pilot_asq3_reports
                 (household_id, id, lineage_root_id, corrects_id, revision_number, is_current,
                  version, status, report_ciphertext,
                  source_media_type, source_byte_size, source_fingerprint,
                  source_ciphertext, created_by_member_id, document_type, schema_id)
               VALUES ($1, $2, $3, $4, $5, false, 1, 'draft', $6, $7, $8, $9, $10, $11,
                       'asq3_report', 'asq3-report/v1')
               RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                         is_current, version, status, report_ciphertext,
                         source_media_type, source_byte_size, source_fingerprint,
                         created_at, updated_at, confirmed_by_member_id, confirmed_at,
                         retirement_reason, retired_at, retired_by_member_id`,
              [
                normalized.principal.householdId,
                normalized.reportId,
                parent.lineage_root_id,
                parent.id,
                revisionNumber,
                Buffer.from(reportCiphertext),
                effectiveSource.mediaType,
                effectiveSource.bytes.byteLength,
                sourceFingerprint,
                Buffer.from(sourceCiphertext),
                normalized.principal.memberId,
              ],
            );
          } catch (error) {
            signal?.throwIfAborted();
            if (isPostgresLineageViolation(error)) throw new LocalPilotAsq3ReportLineageError();
            throw new LocalPilotAsq3ReportPersistenceError();
          }
          if (inserted.rowCount !== 1 || inserted.rows.length !== 1) {
            throw new LocalPilotAsq3ReportPersistenceError();
          }
          const created = validRow(inserted.rows[0], normalized.principal.householdId);
          if (
            created.lineage_root_id !== parent.lineage_root_id ||
            created.corrects_id !== parent.id ||
            created.revision_number !== revisionNumber ||
            created.is_current
          ) {
            throw new LocalPilotAsq3ReportPersistenceError();
          }
          return await this.#revealReport(transaction, created, signal);
        },
        signal === undefined ? {} : { signal },
      );
    } finally {
      normalized.source?.bytes.fill(0);
      inheritedSourceBytes?.fill(0);
    }
  }

  async updateDraft(
    input: UpdateLocalPilotAsq3ReportDraftInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const normalized = normalizeUpdateInput(input);
    try {
      return await this.#transactions.withPrincipalTransaction(
        normalized.principal,
        async (transaction) => {
          await requireActiveAuthority(transaction, normalized.principal, true);
          signal?.throwIfAborted();
          const current = await requireReportById(transaction, normalized);
          if (current.status !== 'draft') {
            throw new LocalPilotAsq3ReportVersionConflictError();
          }

          const currentEnvelope = await this.#revealEnvelope(current, signal);
          const effectiveFilename = normalized.source?.filename ?? currentEnvelope.filename;
          if (effectiveFilename === undefined) {
            throw new LocalPilotAsq3ReportPersistenceError();
          }
          const envelope = Object.freeze({
            filename: effectiveFilename,
            report: normalized.report,
          });
          const canonicalEnvelope = canonicalReportEnvelope(envelope);
          const sourceFingerprint =
            normalized.source === undefined
              ? undefined
              : await this.#fingerprintSource(normalized.source.bytes);
          if (current.corrects_id !== undefined) {
            const parent = await selectReportById(
              transaction,
              normalized.principal,
              current.corrects_id,
            );
            if (
              parent === undefined ||
              parent.status !== 'confirmed' ||
              !parent.is_current ||
              parent.lineage_root_id !== current.lineage_root_id ||
              parent.revision_number >= current.revision_number
            ) {
              throw new LocalPilotAsq3ReportLineageError();
            }
            const parentEnvelope = await this.#revealEnvelope(parent, signal);
            if (
              changedReportFields(parentEnvelope.report, normalized.report).length === 0 &&
              (sourceFingerprint ?? current.source_fingerprint) === parent.source_fingerprint
            ) {
              throw new LocalPilotAsq3ReportLineageError();
            }
          }
          if (current.version === normalized.expectedVersion + 1) {
            if (normalized.source === undefined) {
              throw new LocalPilotAsq3ReportVersionConflictError();
            }
            return await this.#requireExactPayloadReplay(
              transaction,
              current,
              canonicalEnvelope,
              normalized.source,
              sourceFingerprint ?? invalidSourceFingerprintState(),
              signal,
            );
          }
          if (
            current.version !== normalized.expectedVersion ||
            current.version >= MAX_REPORT_VERSION
          ) {
            throw new LocalPilotAsq3ReportVersionConflictError();
          }

          const reportCiphertext = await this.#protectReport(
            canonicalEnvelope,
            normalized.principal.householdId,
            normalized.reportId,
          );
          if (normalized.source === undefined) {
            signal?.throwIfAborted();
            const updated = await mutateReport(
              transaction,
              `UPDATE local_pilot_asq3_reports
               SET version = version + 1, report_ciphertext = $4,
                   updated_at = statement_timestamp()
               WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'draft'
                 AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
               RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                         is_current, version, status, report_ciphertext,
                         source_media_type, source_byte_size, source_fingerprint,
                         created_at, updated_at, confirmed_by_member_id, confirmed_at,
                         retirement_reason, retired_at, retired_by_member_id`,
              [
                normalized.principal.householdId,
                normalized.reportId,
                normalized.expectedVersion,
                Buffer.from(reportCiphertext),
              ],
              normalized.principal.householdId,
              signal,
            );
            return await this.#revealReport(transaction, updated, signal);
          }
          const sourceCiphertext = await this.#protectSource(
            normalized.source.bytes,
            normalized.principal.householdId,
            normalized.reportId,
            signal,
          );
          signal?.throwIfAborted();
          const updated = await mutateReport(
            transaction,
            `UPDATE local_pilot_asq3_reports
             SET version = version + 1, report_ciphertext = $4,
                 source_media_type = $5, source_byte_size = $6,
                 source_fingerprint = $7, source_ciphertext = $8,
                 updated_at = statement_timestamp()
             WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'draft'
               AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
             RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                       is_current, version, status, report_ciphertext,
                       source_media_type, source_byte_size, source_fingerprint,
                       created_at, updated_at, confirmed_by_member_id, confirmed_at,
                       retirement_reason, retired_at, retired_by_member_id`,
            [
              normalized.principal.householdId,
              normalized.reportId,
              normalized.expectedVersion,
              Buffer.from(reportCiphertext),
              normalized.source.mediaType,
              normalized.source.bytes.byteLength,
              sourceFingerprint ?? invalidSourceFingerprintState(),
              Buffer.from(sourceCiphertext),
            ],
            normalized.principal.householdId,
            signal,
          );
          return await this.#revealReport(transaction, updated, signal);
        },
        signal === undefined ? {} : { signal },
      );
    } finally {
      normalized.source?.bytes.fill(0);
    }
  }

  async confirmDraft(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const authority = await requireActiveAuthority(transaction, normalized.principal, true);
        if (authority.relationship !== 'wife') throw new LocalPilotAsq3ReportAuthorityError();
        signal?.throwIfAborted();
        const observed = await selectReportById(
          transaction,
          normalized.principal,
          normalized.reportId,
        );
        if (observed === undefined) throw new LocalPilotAsq3ReportNotFoundError();
        let parent: ValidLocalPilotAsq3ReportRow | undefined;
        if (observed.corrects_id !== undefined) {
          parent = await selectReportById(
            transaction,
            normalized.principal,
            observed.corrects_id,
            false,
            true,
          );
        }
        const current = await selectReportById(
          transaction,
          normalized.principal,
          normalized.reportId,
          false,
          true,
        );
        if (current === undefined) throw new LocalPilotAsq3ReportNotFoundError();
        if (current.status === 'confirmed' && current.version === normalized.expectedVersion + 1) {
          return await this.#revealReport(transaction, current, signal);
        }
        if (
          current.version !== normalized.expectedVersion ||
          current.version >= MAX_REPORT_VERSION ||
          current.status !== 'draft'
        ) {
          throw new LocalPilotAsq3ReportVersionConflictError();
        }
        if (current.corrects_id !== undefined) {
          if (
            parent === undefined ||
            parent.id !== current.corrects_id ||
            parent.status !== 'confirmed' ||
            !parent.is_current ||
            parent.lineage_root_id !== current.lineage_root_id ||
            parent.revision_number >= current.revision_number
          ) {
            throw new LocalPilotAsq3ReportLineageError();
          }
          const [parentEnvelope, correctionEnvelope] = await Promise.all([
            this.#revealEnvelope(parent, signal),
            this.#revealEnvelope(current, signal),
          ]);
          if (
            changedReportFields(parentEnvelope.report, correctionEnvelope.report).length === 0 &&
            parent.source_fingerprint === current.source_fingerprint
          ) {
            throw new LocalPilotAsq3ReportLineageError();
          }
          let retiredParent;
          try {
            retiredParent = await transaction.query<{ id: unknown }>(
              `UPDATE local_pilot_asq3_reports
               SET is_current = false
               WHERE household_id = $1 AND id = $2 AND status = 'confirmed'
                 AND is_current = true
                 AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
               RETURNING id`,
              [normalized.principal.householdId, parent.id],
            );
          } catch (error) {
            signal?.throwIfAborted();
            if (isPostgresLineageViolation(error)) throw new LocalPilotAsq3ReportLineageError();
            throw new LocalPilotAsq3ReportPersistenceError();
          }
          if (
            retiredParent.rowCount !== 1 ||
            retiredParent.rows.length !== 1 ||
            retiredParent.rows[0]?.id !== parent.id
          ) {
            throw new LocalPilotAsq3ReportLineageError();
          }
        }
        const updated = await mutateReport(
          transaction,
          `UPDATE local_pilot_asq3_reports
           SET version = version + 1, status = 'confirmed', confirmed_by_member_id = $4,
               confirmed_at = statement_timestamp(), updated_at = statement_timestamp(),
               is_current = true
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'draft'
             AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
           RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                     is_current, version, status, report_ciphertext,
                     source_media_type, source_byte_size, source_fingerprint,
                     created_at, updated_at, confirmed_by_member_id, confirmed_at,
                     retirement_reason, retired_at, retired_by_member_id`,
          [
            normalized.principal.householdId,
            normalized.reportId,
            normalized.expectedVersion,
            normalized.principal.memberId,
          ],
          normalized.principal.householdId,
          signal,
        );
        return await this.#revealReport(transaction, updated, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async discardDraft(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, normalized.principal, true);
        signal?.throwIfAborted();
        const current = await requireReportById(transaction, normalized);
        if (
          current.status === 'superseded' &&
          current.retirement_reason === 'discarded_draft' &&
          current.version === normalized.expectedVersion + 1
        ) {
          return await this.#revealReport(transaction, current, signal);
        }
        if (
          current.version !== normalized.expectedVersion ||
          current.version >= MAX_REPORT_VERSION ||
          current.status !== 'draft'
        ) {
          throw new LocalPilotAsq3ReportVersionConflictError();
        }
        const updated = await mutateReport(
          transaction,
          `UPDATE local_pilot_asq3_reports
           SET version = version + 1, status = 'superseded',
               retirement_reason = 'discarded_draft',
               retired_at = statement_timestamp(), retired_by_member_id = $4,
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'draft'
             AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
           RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                     is_current, version, status, report_ciphertext,
                     source_media_type, source_byte_size, source_fingerprint,
                     created_at, updated_at, confirmed_by_member_id, confirmed_at,
                     retirement_reason, retired_at, retired_by_member_id`,
          [
            normalized.principal.householdId,
            normalized.reportId,
            normalized.expectedVersion,
            normalized.principal.memberId,
          ],
          normalized.principal.householdId,
          signal,
        );
        return await this.#revealReport(transaction, updated, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async deactivateConfirmed(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const authority = await requireActiveAuthority(transaction, normalized.principal, true);
        if (authority.relationship !== 'wife') throw new LocalPilotAsq3ReportAuthorityError();
        signal?.throwIfAborted();
        const current = await requireReportById(transaction, normalized);
        if (
          current.status === 'superseded' &&
          current.retirement_reason === 'deactivated_confirmed' &&
          current.version === normalized.expectedVersion + 1
        ) {
          return await this.#revealReport(transaction, current, signal);
        }
        if (
          current.version !== normalized.expectedVersion ||
          current.version >= MAX_REPORT_VERSION ||
          current.status !== 'confirmed' ||
          !current.is_current
        ) {
          throw new LocalPilotAsq3ReportVersionConflictError();
        }
        const updated = await mutateReport(
          transaction,
          `UPDATE local_pilot_asq3_reports
           SET version = version + 1, status = 'superseded',
               retirement_reason = 'deactivated_confirmed',
               retired_at = statement_timestamp(), retired_by_member_id = $4,
               updated_at = statement_timestamp(), is_current = false
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = 'confirmed'
             AND is_current = true
             AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
           RETURNING household_id, id, lineage_root_id, corrects_id, revision_number,
                     is_current, version, status, report_ciphertext,
                     source_media_type, source_byte_size, source_fingerprint,
                     created_at, updated_at, confirmed_by_member_id, confirmed_at,
                     retirement_reason, retired_at, retired_by_member_id`,
          [
            normalized.principal.householdId,
            normalized.reportId,
            normalized.expectedVersion,
            normalized.principal.memberId,
          ],
          normalized.principal.householdId,
          signal,
        );
        return await this.#revealReport(transaction, updated, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async deleteReport(
    input: LocalPilotAsq3ReportLifecycleInput,
    signal?: AbortSignal,
  ): Promise<void> {
    const normalized = normalizeLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        const authority = await requireActiveAuthority(transaction, normalized.principal, true);
        if (authority.relationship !== 'wife') throw new LocalPilotAsq3ReportAuthorityError();
        signal?.throwIfAborted();
        const current = await requireReportById(transaction, normalized);
        if (current.version !== normalized.expectedVersion) {
          throw new LocalPilotAsq3ReportVersionConflictError();
        }
        const hasChild = await hasLineageChild(
          transaction,
          normalized.principal,
          normalized.reportId,
        );
        const abandonedCorrection =
          current.corrects_id !== undefined &&
          current.status === 'superseded' &&
          current.retirement_reason === 'discarded_draft' &&
          current.confirmed_at === undefined;
        if (hasChild || (current.corrects_id !== undefined && !abandonedCorrection)) {
          throw new LocalPilotAsq3ReportLineageError();
        }
        try {
          const deleted = await transaction.query<{ id: unknown; version: unknown }>(
            `DELETE FROM local_pilot_asq3_reports
             WHERE household_id = $1 AND id = $2 AND version = $3
               AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
             RETURNING id, version`,
            [normalized.principal.householdId, normalized.reportId, normalized.expectedVersion],
          );
          signal?.throwIfAborted();
          const deletedRow = deleted.rows[0];
          if (
            deleted.rowCount !== 1 ||
            deleted.rows.length !== 1 ||
            deletedRow?.id !== normalized.reportId ||
            deletedRow.version !== normalized.expectedVersion
          ) {
            throw new LocalPilotAsq3ReportVersionConflictError();
          }
        } catch (error) {
          signal?.throwIfAborted();
          if (
            error instanceof LocalPilotAsq3ReportVersionConflictError ||
            error instanceof LocalPilotAsq3ReportLineageError
          ) {
            throw error;
          }
          if (isPostgresLineageViolation(error)) throw new LocalPilotAsq3ReportLineageError();
          throw new LocalPilotAsq3ReportPersistenceError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }

  async getSource(
    input: GetLocalPilotAsq3ReportSourceInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3ReportSource> {
    const normalized = normalizeSourceInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireActiveAuthority(transaction, normalized.principal, false);
        signal?.throwIfAborted();
        const row = await selectReportById(
          transaction,
          normalized.principal,
          normalized.reportId,
          true,
        );
        if (row === undefined) throw new LocalPilotAsq3ReportNotFoundError();
        if (row.source_ciphertext === undefined) {
          throw new LocalPilotAsq3ReportPersistenceError();
        }
        const envelope = await this.#revealEnvelope(row, signal);
        const bytes = await this.#revealSource(row, signal);
        return Object.freeze({
          reportId: row.id,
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

  async #protectReport(
    plaintext: string,
    householdId: string,
    reportId: string,
  ): Promise<Uint8Array> {
    try {
      return validPaf2Ciphertext(
        await this.#protector.protectString(
          plaintext,
          reportProtectionContext(householdId, reportId),
        ),
        REPORT_CIPHERTEXT_MAX_BYTES,
      );
    } catch (error) {
      if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
      throw new LocalPilotAsq3ReportPersistenceError();
    }
  }

  async #protectSource(
    bytes: Uint8Array,
    householdId: string,
    reportId: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    try {
      const chunks: Uint8Array[] = [];
      for (let offset = 0, index = 0; offset < bytes.byteLength; index += 1) {
        signal?.throwIfAborted();
        const end = Math.min(offset + SOURCE_CHUNK_BYTES, bytes.byteLength);
        const encoded = Buffer.from(bytes.subarray(offset, end)).toString('base64url');
        const protectedChunk = await this.#protector.protectString(
          encoded,
          sourceProtectionContext(householdId, reportId, index),
        );
        chunks.push(validPaf2Ciphertext(protectedChunk, SOURCE_CHUNK_CIPHERTEXT_MAX_BYTES));
        offset = end;
      }
      signal?.throwIfAborted();
      return encodePasq1(chunks, bytes.byteLength);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
      throw new LocalPilotAsq3ReportPersistenceError();
    }
  }

  async #fingerprintSource(bytes: Uint8Array): Promise<string> {
    try {
      const encoded = Buffer.from(bytes).toString('base64url');
      return validFingerprint(
        await this.#protector.keyedFingerprint(encoded, SOURCE_FINGERPRINT_PURPOSE),
      );
    } catch (error) {
      if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
      throw new LocalPilotAsq3ReportPersistenceError();
    }
  }

  async #revealReport(
    transaction: Queryable,
    row: ValidLocalPilotAsq3ReportRow,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const envelope = await this.#revealEnvelope(row, signal);
    if (row.corrects_id === undefined) {
      return reportResult(row, envelope, Object.freeze([]), false);
    }
    const parent = await selectReportById(
      transaction,
      { householdId: row.household_id, memberId: row.household_id },
      row.corrects_id,
    );
    if (
      parent === undefined ||
      parent.lineage_root_id !== row.lineage_root_id ||
      parent.revision_number >= row.revision_number
    ) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    const parentEnvelope = await this.#revealEnvelope(parent, signal);
    return reportResult(
      row,
      envelope,
      changedReportFields(parentEnvelope.report, envelope.report),
      parent.source_fingerprint !== row.source_fingerprint,
    );
  }

  async #requireExactPayloadReplay(
    transaction: Queryable,
    existing: ValidLocalPilotAsq3ReportRow,
    canonicalEnvelope: string,
    source: LocalPilotAsq3SourceInput,
    sourceFingerprint: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotAsq3Report> {
    const existingEnvelope = await this.#revealEnvelope(existing, signal);
    if (
      canonicalReportEnvelope(existingEnvelope) !== canonicalEnvelope ||
      existing.source_media_type !== source.mediaType ||
      existing.source_byte_size !== source.bytes.byteLength ||
      existing.source_fingerprint !== sourceFingerprint
    ) {
      throw new LocalPilotAsq3ReportVersionConflictError();
    }
    return await this.#revealReport(transaction, existing, signal);
  }

  async #revealEnvelope(
    row: ValidLocalPilotAsq3ReportRow,
    signal?: AbortSignal,
  ): Promise<NormalizedReportEnvelope> {
    try {
      const plaintext = await this.#protector.revealString(
        row.report_ciphertext,
        reportProtectionContext(row.household_id, row.id),
      );
      signal?.throwIfAborted();
      return parseCanonicalReportEnvelope(plaintext);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof FieldProtectionIntegrityError) {
        throw new LocalPilotAsq3ReportPersistenceError();
      }
      if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
      throw new LocalPilotAsq3ReportPersistenceError();
    }
  }

  async #revealSource(
    row: ValidLocalPilotAsq3ReportRow,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    try {
      if (row.source_ciphertext === undefined) {
        throw new LocalPilotAsq3ReportPersistenceError();
      }
      const protectedChunks = parsePasq1(row.source_ciphertext, row.source_byte_size);
      const output = Buffer.alloc(row.source_byte_size);
      let outputOffset = 0;
      for (const [index, protectedChunk] of protectedChunks.entries()) {
        signal?.throwIfAborted();
        const encoded = await this.#protector.revealString(
          protectedChunk,
          sourceProtectionContext(row.household_id, row.id, index),
        );
        if (!/^[A-Za-z0-9_-]+$/u.test(encoded)) {
          output.fill(0);
          throw new LocalPilotAsq3ReportPersistenceError();
        }
        const decoded = Buffer.from(encoded, 'base64url');
        const expectedBytes = Math.min(SOURCE_CHUNK_BYTES, row.source_byte_size - outputOffset);
        if (decoded.byteLength !== expectedBytes || decoded.toString('base64url') !== encoded) {
          decoded.fill(0);
          output.fill(0);
          throw new LocalPilotAsq3ReportPersistenceError();
        }
        decoded.copy(output, outputOffset);
        outputOffset += decoded.byteLength;
        decoded.fill(0);
      }
      if (outputOffset !== row.source_byte_size) {
        output.fill(0);
        throw new LocalPilotAsq3ReportPersistenceError();
      }
      const fingerprint = await this.#fingerprintSource(output);
      if (fingerprint !== row.source_fingerprint) {
        output.fill(0);
        throw new LocalPilotAsq3ReportPersistenceError();
      }
      const revealed = new Uint8Array(output);
      output.fill(0);
      return revealed;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof FieldProtectionIntegrityError) {
        throw new LocalPilotAsq3ReportPersistenceError();
      }
      if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
      throw new LocalPilotAsq3ReportPersistenceError();
    }
  }
}

async function requireActiveAuthority(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  exclusiveHouseholdLock: boolean,
): Promise<ActiveAuthority> {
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
      throw new LocalPilotAsq3ReportAuthorityError();
    }
    const member = await transaction.query<{ relationship: unknown }>(
      `SELECT member.relationship
       FROM local_pilot_members AS member
       WHERE member.household_id = $1
         AND member.id = $2
         AND member.status = 'active'
         AND member.revoked_at IS NULL
       FOR SHARE OF member`,
      [principal.householdId, principal.memberId],
    );
    const relationship = member.rows[0]?.relationship;
    if (
      member.rowCount !== 1 ||
      member.rows.length !== 1 ||
      (relationship !== 'husband' && relationship !== 'wife')
    ) {
      throw new LocalPilotAsq3ReportAuthorityError();
    }
    return Object.freeze({ relationship });
  } catch (error) {
    if (error instanceof LocalPilotAsq3ReportAuthorityError) throw error;
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

async function selectReportRows(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  currentConfirmedOnly = false,
): Promise<readonly ValidLocalPilotAsq3ReportRow[]> {
  try {
    const result = await transaction.query<LocalPilotAsq3ReportRow>(
      `SELECT household_id, id, lineage_root_id, corrects_id, revision_number,
              is_current, version, status, report_ciphertext,
              source_media_type, source_byte_size, source_fingerprint,
              created_at, updated_at, confirmed_by_member_id, confirmed_at,
              retirement_reason, retired_at, retired_by_member_id
       FROM local_pilot_asq3_reports
       WHERE household_id = $1
         AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
         ${currentConfirmedOnly ? "AND status = 'confirmed' AND is_current = true" : ''}
       ORDER BY created_at DESC, id DESC`,
      [principal.householdId],
    );
    if (result.rowCount !== result.rows.length) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    const rows = result.rows.map((row) => validRow(row, principal.householdId));
    if (new Set(rows.map(({ id }) => id)).size !== rows.length) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    return Object.freeze(rows);
  } catch (error) {
    if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

async function countRetainedReports(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
): Promise<number> {
  try {
    const result = await transaction.query<{ retained_count: unknown }>(
      `SELECT count(*)::integer AS retained_count
       FROM local_pilot_asq3_reports
       WHERE household_id = $1
         AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'`,
      [principal.householdId],
    );
    const retainedCount = result.rows[0]?.retained_count;
    if (
      result.rowCount !== 1 ||
      result.rows.length !== 1 ||
      typeof retainedCount !== 'number' ||
      !Number.isSafeInteger(retainedCount) ||
      retainedCount < 0
    ) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    return retainedCount;
  } catch (error) {
    if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

async function nextLineageRevision(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  lineageRootId: string,
): Promise<number> {
  try {
    const result = await transaction.query<{ max_revision: unknown }>(
      `SELECT max(revision_number)::integer AS max_revision
       FROM local_pilot_asq3_reports
       WHERE household_id = $1 AND lineage_root_id = $2
         AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'`,
      [principal.householdId, lineageRootId],
    );
    const maximum = result.rows[0]?.max_revision;
    if (
      result.rowCount !== 1 ||
      result.rows.length !== 1 ||
      typeof maximum !== 'number' ||
      !Number.isSafeInteger(maximum) ||
      maximum < 1 ||
      maximum >= MAX_REPORT_VERSION
    ) {
      throw new LocalPilotAsq3ReportLineageError();
    }
    return maximum + 1;
  } catch (error) {
    if (error instanceof LocalPilotAsq3ReportLineageError) throw error;
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

async function hasLineageChild(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  reportId: string,
): Promise<boolean> {
  try {
    const result = await transaction.query<{ has_child: unknown }>(
      `SELECT EXISTS (
         SELECT 1
         FROM local_pilot_asq3_reports
         WHERE household_id = $1 AND corrects_id = $2
           AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
       ) AS has_child`,
      [principal.householdId, reportId],
    );
    const hasChild = result.rows[0]?.has_child;
    if (result.rowCount !== 1 || result.rows.length !== 1 || typeof hasChild !== 'boolean') {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    return hasChild;
  } catch (error) {
    if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

async function selectReportById(
  transaction: Queryable,
  principal: PrincipalTransactionScope,
  reportId: string,
  includeSource = false,
  forUpdate = false,
): Promise<ValidLocalPilotAsq3ReportRow | undefined> {
  try {
    const result = await transaction.query<LocalPilotAsq3ReportRow>(
      `SELECT household_id, id, lineage_root_id, corrects_id, revision_number,
              is_current, version, status, report_ciphertext,
              source_media_type, source_byte_size, source_fingerprint,
              ${includeSource ? 'source_ciphertext,' : ''}
              created_at, updated_at, confirmed_by_member_id, confirmed_at,
              retirement_reason, retired_at, retired_by_member_id
       FROM local_pilot_asq3_reports
       WHERE household_id = $1 AND id = $2
         AND document_type = 'asq3_report' AND schema_id = 'asq3-report/v1'
       ${forUpdate ? 'FOR UPDATE' : ''}`,
      [principal.householdId, reportId],
    );
    if (result.rowCount === 0 && result.rows.length === 0) return undefined;
    if (result.rowCount !== 1 || result.rows.length !== 1) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    return validRow(result.rows[0], principal.householdId, includeSource);
  } catch (error) {
    if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

async function requireReportById(
  transaction: Queryable,
  input: Readonly<{
    principal: PrincipalTransactionScope;
    reportId: string;
    expectedVersion: number;
  }>,
): Promise<ValidLocalPilotAsq3ReportRow> {
  const row = await selectReportById(transaction, input.principal, input.reportId);
  if (row === undefined) throw new LocalPilotAsq3ReportNotFoundError();
  return row;
}

async function mutateReport(
  transaction: Queryable,
  sql: string,
  values: readonly unknown[],
  householdId: string,
  signal?: AbortSignal,
): Promise<ValidLocalPilotAsq3ReportRow> {
  try {
    const result = await transaction.query<LocalPilotAsq3ReportRow>(sql, values);
    signal?.throwIfAborted();
    if (result.rowCount !== 1 || result.rows.length !== 1) {
      throw new LocalPilotAsq3ReportVersionConflictError();
    }
    return validRow(result.rows[0], householdId);
  } catch (error) {
    signal?.throwIfAborted();
    if (
      error instanceof LocalPilotAsq3ReportVersionConflictError ||
      error instanceof LocalPilotAsq3ReportPersistenceError ||
      error instanceof LocalPilotAsq3ReportLineageError
    ) {
      throw error;
    }
    if (isPostgresLineageViolation(error)) throw new LocalPilotAsq3ReportLineageError();
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

function validRow(
  candidate: LocalPilotAsq3ReportRow | undefined,
  householdId: string,
  requireSource = false,
): ValidLocalPilotAsq3ReportRow {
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
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const revisionNumber = positiveInteger(candidate.revision_number, MAX_REPORT_VERSION);
  const isCurrent = candidate.is_current;
  const version = positiveInteger(candidate.version, MAX_REPORT_VERSION);
  const mediaType = validStoredMediaType(candidate.source_media_type);
  const byteSize = positiveInteger(candidate.source_byte_size, LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES);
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
      : validPasq1Container(candidate.source_ciphertext);
  if (
    (confirmedAt === undefined) !== (confirmedBy === undefined) ||
    (retiredAt === undefined) !== (retiredBy === undefined) ||
    (retiredAt === undefined) !== (retirementReason === undefined) ||
    (status === 'draft' &&
      (confirmedAt !== undefined || retiredAt !== undefined || retirementReason !== undefined)) ||
    (status === 'confirmed' &&
      (confirmedAt === undefined || retiredAt !== undefined || retirementReason !== undefined)) ||
    (status === 'superseded' && retirementReason === undefined) ||
    (retirementReason === 'discarded_draft' && confirmedAt !== undefined) ||
    (retirementReason === 'deactivated_confirmed' && confirmedAt === undefined) ||
    createdAt > updatedAt ||
    (confirmedAt !== undefined && (confirmedAt < createdAt || confirmedAt > updatedAt)) ||
    (retiredAt !== undefined && (retiredAt < createdAt || retiredAt > updatedAt)) ||
    (confirmedAt !== undefined && retiredAt !== undefined && confirmedAt > retiredAt) ||
    typeof isCurrent !== 'boolean' ||
    (isCurrent && status !== 'confirmed') ||
    (correctsId === null && (lineageRootId !== id || revisionNumber !== 1)) ||
    (correctsId !== null && (correctsId === id || lineageRootId === id || revisionNumber < 2)) ||
    (requireSource && sourceCiphertext === undefined)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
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
    report_ciphertext: validPaf2Ciphertext(
      candidate.report_ciphertext,
      REPORT_CIPHERTEXT_MAX_BYTES,
    ),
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

function reportResult(
  row: ValidLocalPilotAsq3ReportRow,
  envelope: NormalizedReportEnvelope,
  changedFields: readonly LocalPilotAsq3ReportChangedField[],
  sourceChanged: boolean,
): LocalPilotAsq3Report {
  return Object.freeze({
    reportId: row.id,
    lineageRootId: row.lineage_root_id,
    ...(row.corrects_id === undefined ? {} : { correctsId: row.corrects_id }),
    revisionNumber: row.revision_number,
    isCurrent: row.is_current,
    version: row.version,
    status: row.status,
    report: envelope.report,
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

function changedReportFields(
  parent: LocalPilotAsq3ReportData,
  correction: LocalPilotAsq3ReportData,
): readonly LocalPilotAsq3ReportChangedField[] {
  const changed: LocalPilotAsq3ReportChangedField[] = [];
  if (parent.questionnaireIntervalMonths !== correction.questionnaireIntervalMonths) {
    changed.push('questionnaireIntervalMonths');
  }
  if (parent.assessmentDate !== correction.assessmentDate) changed.push('assessmentDate');
  for (const domain of LOCAL_PILOT_ASQ3_DOMAIN_KEYS) {
    if (parent.domains[domain].score !== correction.domains[domain].score) {
      changed.push(`domains.${domain}.score` as LocalPilotAsq3ReportChangedField);
    }
    if (parent.domains[domain].result !== correction.domains[domain].result) {
      changed.push(`domains.${domain}.result` as LocalPilotAsq3ReportChangedField);
    }
  }
  if (parent.notes !== correction.notes) changed.push('notes');
  return Object.freeze(changed);
}

function normalizeListInput(input: ListLocalPilotAsq3ReportsInput): PrincipalTransactionScope {
  const candidate = exactRecord(input, ['principal']);
  return validPrincipal(candidate['principal']);
}

function normalizeCreateInput(input: CreateLocalPilotAsq3ReportDraftInput): Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  report: LocalPilotAsq3ReportData;
  source: LocalPilotAsq3SourceInput;
}> {
  const candidate = exactRecord(input, ['principal', 'report', 'reportId', 'source']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    reportId: validOpaqueId(candidate['reportId']),
    report: normalizeReport(candidate['report']),
    source: normalizeSource(candidate['source']),
  });
}

function normalizeCreateCorrectionInput(
  input: CreateLocalPilotAsq3ReportCorrectionDraftInput,
): Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  correctsReportId: string;
  expectedVersion: number;
  report: LocalPilotAsq3ReportData;
  source?: LocalPilotAsq3SourceInput;
}> {
  const hasSource = typeof input === 'object' && input !== null && Object.hasOwn(input, 'source');
  const candidate = exactRecord(
    input,
    hasSource
      ? ['correctsReportId', 'expectedVersion', 'principal', 'report', 'reportId', 'source']
      : ['correctsReportId', 'expectedVersion', 'principal', 'report', 'reportId'],
  );
  const reportId = validOpaqueId(candidate['reportId']);
  const correctsReportId = validOpaqueId(candidate['correctsReportId']);
  if (reportId === correctsReportId) throw new LocalPilotAsq3ReportValidationError();
  const source = hasSource ? normalizeSource(candidate['source']) : undefined;
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    reportId,
    correctsReportId,
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
    report: normalizeReport(candidate['report']),
    ...(source === undefined ? {} : { source }),
  });
}

function normalizeUpdateInput(input: UpdateLocalPilotAsq3ReportDraftInput): Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  expectedVersion: number;
  report: LocalPilotAsq3ReportData;
  source?: LocalPilotAsq3SourceInput;
}> {
  const hasSource = typeof input === 'object' && input !== null && Object.hasOwn(input, 'source');
  const candidate = exactRecord(
    input,
    hasSource
      ? ['expectedVersion', 'principal', 'report', 'reportId', 'source']
      : ['expectedVersion', 'principal', 'report', 'reportId'],
  );
  const source = hasSource ? normalizeSource(candidate['source']) : undefined;
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    reportId: validOpaqueId(candidate['reportId']),
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
    report: normalizeReport(candidate['report']),
    ...(source === undefined ? {} : { source }),
  });
}

function normalizeLifecycleInput(input: LocalPilotAsq3ReportLifecycleInput): Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  expectedVersion: number;
}> {
  const candidate = exactRecord(input, ['expectedVersion', 'principal', 'reportId']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    reportId: validOpaqueId(candidate['reportId']),
    expectedVersion: validExpectedVersion(candidate['expectedVersion']),
  });
}

function normalizeSourceInput(input: GetLocalPilotAsq3ReportSourceInput): Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
}> {
  const candidate = exactRecord(input, ['principal', 'reportId']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    reportId: validOpaqueId(candidate['reportId']),
  });
}

function normalizeGetConfirmedExactInput(
  input: GetConfirmedExactLocalPilotAsq3ReportInput,
): Readonly<{
  principal: PrincipalTransactionScope;
  reportId: string;
  version: number;
}> {
  const candidate = exactRecord(input, ['principal', 'reportId', 'version']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal']),
    reportId: validOpaqueId(candidate['reportId']),
    version: validExpectedVersion(candidate['version']),
  });
}

function normalizeReport(value: unknown): LocalPilotAsq3ReportData {
  const candidate = exactRecord(value, [
    'assessmentDate',
    'domains',
    'notes',
    'questionnaireIntervalMonths',
  ]);
  const interval = candidate['questionnaireIntervalMonths'];
  if (
    typeof interval !== 'number' ||
    !LOCAL_PILOT_ASQ3_INTERVAL_MONTHS.includes(interval as LocalPilotAsq3IntervalMonths)
  ) {
    throw new LocalPilotAsq3ReportValidationError();
  }
  const domainsCandidate = exactRecord(candidate['domains'], LOCAL_PILOT_ASQ3_DOMAIN_KEYS);
  const domains = Object.freeze({
    communication: normalizeDomainResult(domainsCandidate['communication']),
    grossMotor: normalizeDomainResult(domainsCandidate['grossMotor']),
    fineMotor: normalizeDomainResult(domainsCandidate['fineMotor']),
    problemSolving: normalizeDomainResult(domainsCandidate['problemSolving']),
    personalSocial: normalizeDomainResult(domainsCandidate['personalSocial']),
  });
  return Object.freeze({
    questionnaireIntervalMonths: interval as LocalPilotAsq3IntervalMonths,
    assessmentDate: validDate(candidate['assessmentDate']),
    domains,
    notes: normalizedNotes(candidate['notes']),
  });
}

function normalizeDomainResult(value: unknown): LocalPilotAsq3DomainResult {
  const candidate = exactRecord(value, ['result', 'score']);
  const score = candidate['score'];
  const result = candidate['result'];
  if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    Object.is(score, -0) ||
    score < 0 ||
    score > 60 ||
    (result !== 'on_schedule' &&
      result !== 'above_cutoff' &&
      result !== 'monitoring' &&
      result !== 'below_cutoff')
  ) {
    throw new LocalPilotAsq3ReportValidationError();
  }
  return Object.freeze({ score, result });
}

function normalizeSource(value: unknown): LocalPilotAsq3SourceInput {
  const candidate = exactRecord(value, ['bytes', 'filename', 'mediaType']);
  const filename = trimmedUtf8Text(candidate['filename'], 1, 255);
  if (filename === '.' || filename === '..' || /[\\/\p{Cc}]/u.test(filename)) {
    throw new LocalPilotAsq3ReportValidationError();
  }
  const mediaType = candidate['mediaType'];
  if (mediaType !== 'application/pdf' && mediaType !== 'image/jpeg' && mediaType !== 'image/png') {
    throw new LocalPilotAsq3ReportValidationError();
  }
  const source = candidate['bytes'];
  if (
    !(source instanceof Uint8Array) ||
    source.byteLength < 1 ||
    source.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
    !matchesMediaSignature(source, mediaType)
  ) {
    throw new LocalPilotAsq3ReportValidationError();
  }
  return Object.freeze({
    filename,
    mediaType,
    bytes: new Uint8Array(source),
  });
}

function matchesMediaSignature(
  bytes: Uint8Array,
  mediaType: LocalPilotAsq3SourceMediaType,
): boolean {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mediaType === 'application/pdf') return source.subarray(0, 5).toString('ascii') === '%PDF-';
  if (mediaType === 'image/jpeg') {
    return source[0] === 0xff && source[1] === 0xd8 && source[2] === 0xff;
  }
  return source
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

function canonicalReportEnvelope(envelope: NormalizedReportEnvelope): string {
  const report = envelope.report;
  return JSON.stringify([
    1,
    {
      filename: envelope.filename,
      report: {
        assessmentDate: report.assessmentDate,
        domains: {
          communication: report.domains.communication,
          fineMotor: report.domains.fineMotor,
          grossMotor: report.domains.grossMotor,
          personalSocial: report.domains.personalSocial,
          problemSolving: report.domains.problemSolving,
        },
        notes: report.notes,
        questionnaireIntervalMonths: report.questionnaireIntervalMonths,
      },
    },
  ]);
}

function parseCanonicalReportEnvelope(value: string): NormalizedReportEnvelope {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length !== 2 || parsed[0] !== 1) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    const candidate = exactRecord(parsed[1], ['filename', 'report']);
    const filename = trimmedUtf8Text(candidate['filename'], 1, 255);
    if (filename === '.' || filename === '..' || /[\\/\p{Cc}]/u.test(filename)) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    const envelope = Object.freeze({ filename, report: normalizeReport(candidate['report']) });
    if (canonicalReportEnvelope(envelope) !== value) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    return envelope;
  } catch (error) {
    if (error instanceof LocalPilotAsq3ReportPersistenceError) throw error;
    throw new LocalPilotAsq3ReportPersistenceError();
  }
}

function encodePasq1(chunks: readonly Uint8Array[], sourceByteSize: number): Uint8Array {
  if (
    chunks.length < 1 ||
    chunks.length > 16 ||
    chunks.length !== Math.ceil(sourceByteSize / SOURCE_CHUNK_BYTES)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const byteLength =
    PASQ1_HEADER_BYTES +
    chunks.reduce((total, chunk) => total + PASQ1_LENGTH_BYTES + chunk.byteLength, 0);
  if (byteLength > SOURCE_CONTAINER_MAX_BYTES) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const container = Buffer.allocUnsafe(byteLength);
  PASQ1_MAGIC.copy(container, 0);
  container[PASQ1_MAGIC.byteLength] = chunks.length;
  container.writeUInt32BE(sourceByteSize, PASQ1_MAGIC.byteLength + 1);
  let offset = PASQ1_HEADER_BYTES;
  for (const chunk of chunks) {
    container.writeUInt32BE(chunk.byteLength, offset);
    offset += PASQ1_LENGTH_BYTES;
    Buffer.from(chunk).copy(container, offset);
    offset += chunk.byteLength;
  }
  return new Uint8Array(container);
}

function parsePasq1(container: Uint8Array, sourceByteSize: number): readonly Uint8Array[] {
  const value = Buffer.from(container);
  if (
    value.byteLength < PASQ1_HEADER_BYTES + PASQ1_LENGTH_BYTES + PAF2_MINIMUM_BYTES ||
    value.byteLength > SOURCE_CONTAINER_MAX_BYTES ||
    !value.subarray(0, PASQ1_MAGIC.byteLength).equals(PASQ1_MAGIC) ||
    value.readUInt32BE(PASQ1_MAGIC.byteLength + 1) !== sourceByteSize
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const chunkCount = value[PASQ1_MAGIC.byteLength];
  if (
    chunkCount === undefined ||
    chunkCount < 1 ||
    chunkCount > 16 ||
    chunkCount !== Math.ceil(sourceByteSize / SOURCE_CHUNK_BYTES)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const chunks: Uint8Array[] = [];
  let offset = PASQ1_HEADER_BYTES;
  for (let index = 0; index < chunkCount; index += 1) {
    if (offset + PASQ1_LENGTH_BYTES > value.byteLength) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    const chunkLength = value.readUInt32BE(offset);
    offset += PASQ1_LENGTH_BYTES;
    if (chunkLength < PAF2_MINIMUM_BYTES || offset + chunkLength > value.byteLength) {
      throw new LocalPilotAsq3ReportPersistenceError();
    }
    chunks.push(
      validPaf2Ciphertext(
        value.subarray(offset, offset + chunkLength),
        SOURCE_CHUNK_CIPHERTEXT_MAX_BYTES,
      ),
    );
    offset += chunkLength;
  }
  if (offset !== value.byteLength) throw new LocalPilotAsq3ReportPersistenceError();
  return Object.freeze(chunks);
}

function validPasq1Container(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new LocalPilotAsq3ReportPersistenceError();
  const container = Buffer.from(value);
  if (
    container.byteLength < PASQ1_HEADER_BYTES + PASQ1_LENGTH_BYTES + PAF2_MINIMUM_BYTES ||
    container.byteLength > SOURCE_CONTAINER_MAX_BYTES ||
    !container.subarray(0, PASQ1_MAGIC.byteLength).equals(PASQ1_MAGIC)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return new Uint8Array(container);
}

function validPaf2Ciphertext(value: unknown, maximumBytes: number): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new LocalPilotAsq3ReportPersistenceError();
  const envelope = Buffer.from(value);
  const keyIdLength = envelope[4];
  if (
    envelope.byteLength < PAF2_MINIMUM_BYTES ||
    envelope.byteLength > maximumBytes ||
    !envelope.subarray(0, PAF2_MAGIC.byteLength).equals(PAF2_MAGIC) ||
    keyIdLength === undefined ||
    keyIdLength < 1 ||
    keyIdLength > PAF2_KEY_ID_MAX_BYTES ||
    envelope.byteLength < 4 + 1 + keyIdLength + 12 + 16
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const keyIdBytes = envelope.subarray(5, 5 + keyIdLength);
  const keyId = keyIdBytes.toString('ascii');
  if (!Buffer.from(keyId, 'ascii').equals(keyIdBytes) || !PAF2_KEY_ID_PATTERN.test(keyId)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return new Uint8Array(envelope);
}

function reportProtectionContext(householdId: string, reportId: string): FieldProtectionContext {
  return Object.freeze({
    purpose: REPORT_PROTECTION_PURPOSE,
    householdId,
    recordId: reportId,
    fieldName: 'report',
  });
}

function sourceProtectionContext(
  householdId: string,
  reportId: string,
  chunkIndex: number,
): FieldProtectionContext {
  return Object.freeze({
    purpose: SOURCE_PROTECTION_PURPOSE,
    householdId,
    recordId: reportId,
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

function validOpaqueId(value: unknown): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotAsq3ReportValidationError();
  }
  return value;
}

function validExpectedVersion(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_REPORT_VERSION
  ) {
    throw new LocalPilotAsq3ReportValidationError();
  }
  return value;
}

function validDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new LocalPilotAsq3ReportValidationError();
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
    throw new LocalPilotAsq3ReportValidationError();
  }
  return value;
}

function trimmedUtf8Text(value: unknown, minimumBytes: number, maximumBytes: number): string {
  if (typeof value !== 'string') throw new LocalPilotAsq3ReportValidationError();
  const normalized = value.trim();
  const encoded = Buffer.from(normalized, 'utf8');
  try {
    if (
      encoded.byteLength < minimumBytes ||
      encoded.byteLength > maximumBytes ||
      encoded.toString('utf8') !== normalized
    ) {
      throw new LocalPilotAsq3ReportValidationError();
    }
    return normalized;
  } finally {
    encoded.fill(0);
  }
}

function normalizedNotes(value: unknown): string {
  if (typeof value !== 'string' || hasNonLfControlCharacter(value)) {
    throw new LocalPilotAsq3ReportValidationError();
  }
  return trimmedUtf8Text(value, 0, 2_000);
}

function hasNonLfControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (
      codePoint !== undefined &&
      ((codePoint <= 0x1f && codePoint !== 0x0a) || (codePoint >= 0x7f && codePoint <= 0x9f))
    ) {
      return true;
    }
  }
  return false;
}

function currentLocalCalendarDate(): string {
  const now = new Date();
  return [
    String(now.getFullYear()).padStart(4, '0'),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}

function validStoredMediaType(value: unknown): LocalPilotAsq3SourceMediaType {
  if (value !== 'application/pdf' && value !== 'image/jpeg' && value !== 'image/png') {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return value;
}

function validFingerprint(value: unknown): string {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value, 'utf8') < 16 ||
    Buffer.byteLength(value, 'utf8') > 256 ||
    /\p{Cc}/u.test(value)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return value;
}

function invalidSourceFingerprintState(): never {
  throw new LocalPilotAsq3ReportPersistenceError();
}

function positiveInteger(value: unknown, maximum: number): number {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return parsed;
}

function optionalMemberId(value: unknown): string | undefined {
  if (value === null) return undefined;
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return value;
}

function optionalRetirementReason(
  value: unknown,
): LocalPilotAsq3ReportRetirementReason | undefined {
  if (value === null) return undefined;
  if (value !== 'discarded_draft' && value !== 'deactivated_confirmed') {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return value;
}

function canonicalTimestamp(value: unknown): string {
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return value.toISOString();
}

function optionalTimestamp(value: unknown): string | undefined {
  return value === null ? undefined : canonicalTimestamp(value);
}

function exactRecord(value: unknown, expectedKeys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportValidationError();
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
    throw new LocalPilotAsq3ReportValidationError();
  }
  return candidate;
}

function strictOptions(options: unknown): PgLocalPilotAsq3ReportRepositoryOptions {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LocalPilotAsq3ReportPersistenceError();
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
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return options as PgLocalPilotAsq3ReportRepositoryOptions;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const property = Object.getOwnPropertyDescriptor(value, key);
  return property !== undefined && Object.hasOwn(property, 'value');
}

function isPostgresLineageViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !Object.hasOwn(error, 'code')) return false;
  const code: unknown = (error as Record<string, unknown>)['code'];
  return code === '23503' || code === '23505' || code === '23514' || code === 'P0001';
}
