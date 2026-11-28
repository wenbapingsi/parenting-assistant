import { types } from 'node:util';
import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';
import { type BlobDraft, type BlobReference, type BlobStore } from './blob-store.js';
import { FieldProtectionIntegrityError, type FieldProtector } from './field-protection.js';
import { decodeReportSource, type ReportSourceIdentity } from './report-source-codec.js';

export type ReportSourceRevision = ReportSourceIdentity & Readonly<{ version: number }>;
export type ReportSourceCopyPlan = Readonly<{ source: ReportSourceRevision; blob: BlobDraft }>;
export type ReportSourceCopyReceipt = Readonly<{
  source: ReportSourceRevision;
  blob: BlobReference;
}>;

function sourceSnapshot(source: ReportSourceRevision): ReportSourceRevision {
  if (!source) throw new FieldProtectionIntegrityError();
  const { documentType, householdId, reportId, sourceByteSize, sourceFingerprint, version } =
    source;
  if (
    (documentType !== 'asq3_report' && documentType !== 'child_health_exam') ||
    typeof householdId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(householdId) ||
    typeof reportId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(reportId) ||
    !Number.isInteger(sourceByteSize) ||
    sourceByteSize < 1 ||
    sourceByteSize > 8 * 1024 * 1024 ||
    typeof sourceFingerprint !== 'string' ||
    Buffer.byteLength(sourceFingerprint) < 16 ||
    Buffer.byteLength(sourceFingerprint) > 256 ||
    /\p{Cc}/u.test(sourceFingerprint) ||
    !Number.isInteger(version) ||
    version < 1 ||
    version > 2_147_483_647
  )
    throw new FieldProtectionIntegrityError();
  return Object.freeze({
    documentType,
    householdId,
    reportId,
    sourceByteSize,
    sourceFingerprint,
    version,
  });
}

function matchSource(
  expected: ReportSourceRevision,
  current: ReportSourceRevision,
): ReportSourceRevision {
  const row = sourceSnapshot(current);
  if (
    !expected ||
    expected.householdId !== row.householdId ||
    expected.documentType !== row.documentType ||
    expected.reportId !== row.reportId ||
    expected.version !== row.version ||
    expected.sourceByteSize !== row.sourceByteSize ||
    expected.sourceFingerprint !== row.sourceFingerprint
  ) {
    throw new FieldProtectionIntegrityError();
  }
  return row;
}

/** The caller obtains the row through an authorized database snapshot and persists the plan before PUT. */
export function prepareReportSourceCopy(
  store: BlobStore,
  source: ReportSourceRevision,
  ciphertext: Uint8Array,
): ReportSourceCopyPlan {
  return Object.freeze({
    source: sourceSnapshot(source),
    blob: store.prepare('PASQ1', ciphertext),
  });
}

export async function copyReportSourceToBlob(
  input: Readonly<{
    store: BlobStore;
    fieldProtector: FieldProtector;
    plan: ReportSourceCopyPlan;
    source: ReportSourceRevision;
    ciphertext: Uint8Array;
  }>,
): Promise<ReportSourceCopyReceipt> {
  const { store, fieldProtector, plan, source, ciphertext } = input;
  const row = matchSource(plan.source, source);
  const draft = { ...plan.blob };
  if (
    draft.format !== 'PASQ1' ||
    !types.isUint8Array(ciphertext) ||
    ciphertext.byteLength > 12 * 1024 * 1024 ||
    ciphertext.byteLength !== draft.byteLength
  ) {
    throw new FieldProtectionIntegrityError();
  }
  const container = Buffer.from(ciphertext);
  (await decodeReportSource(fieldProtector, row, container)).fill(0);
  const blob = await store.put(draft, container);
  return Object.freeze({ source: row, blob });
}

/** Return the authenticated original encrypted container for the caller's restore transaction. */
export async function readReportSourceForRestore(
  input: Readonly<{
    store: BlobStore;
    fieldProtector: FieldProtector;
    receipt: ReportSourceCopyReceipt;
    source: ReportSourceRevision;
  }>,
): Promise<Uint8Array> {
  const { store, fieldProtector, receipt, source } = input;
  const row = matchSource(receipt.source, source);
  if (receipt.blob.format !== 'PASQ1') throw new FieldProtectionIntegrityError();
  const container = await store.read(receipt.blob);
  (await decodeReportSource(fieldProtector, row, container)).fill(0);
  return container;
}
