import type { BackgroundJob } from './background-jobs.js';
import type { Queryable } from './index.js';
import type { BlobReference } from './blob-store.js';

export type ReportUploadDocumentType = 'asq3_report' | 'child_health_exam';
export type ReportUploadMediaType = 'application/pdf' | 'image/jpeg' | 'image/png';

export interface IssueReportUpload {
  id: string;
  reportId: string;
  operationId: string;
  documentType: ReportUploadDocumentType;
  mediaType: ReportUploadMediaType;
  plainLength: number;
  cipherSha256: string;
  iv: string;
  wrappedKey: Uint8Array;
  inputFingerprint: string;
  backendId: string;
  namespaceId: string;
}

// Private service record. HTTP readers must project only the public receipt fields.
export interface UploadReceipt extends Omit<IssueReportUpload, 'inputFingerprint' | 'wrappedKey'> {
  householdId: string;
  memberId: string;
  status: 'issued' | 'planned' | 'confirmed' | 'filed' | 'cancelled' | 'expired';
  ticketExpiresAt: string;
  reviewExpiresAt: string | null;
  stageKey: string;
  finalKey: string;
  stageVersion: string | null;
  finalVersion: string | null;
  finalSha256: string | null;
  finalLength: number | null;
  sourceFingerprint: string | null;
  wrappedKey: Uint8Array | null;
  plannedCiphertext: Uint8Array | null;
  jobId: string | null;
}
interface ReceiptRow extends Omit<UploadReceipt, 'wrappedKey' | 'plannedCiphertext'> {
  wrappedKey: string | null;
  plannedCiphertext: string | null;
}

function decode(row: ReceiptRow): UploadReceipt {
  return {
    ...row,
    wrappedKey: row.wrappedKey === null ? null : Buffer.from(row.wrappedKey, 'hex'),
    plannedCiphertext:
      row.plannedCiphertext === null ? null : Buffer.from(row.plannedCiphertext, 'hex'),
  };
}

async function receipt(tx: Queryable, call: string, args: readonly unknown[]) {
  const { rows } = await tx.query<{ receipt: ReceiptRow | null }>(
    'SELECT ' + call + ' AS receipt',
    args,
  );
  const value = rows[0]?.receipt;
  return value ? decode(value) : null;
}

export async function issueReportUpload(
  tx: Queryable,
  x: IssueReportUpload,
): Promise<UploadReceipt> {
  const found = await receipt(tx, 'pa_upload_issue($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [
    x.id,
    x.reportId,
    x.operationId,
    x.documentType,
    x.mediaType,
    x.plainLength,
    x.cipherSha256,
    x.iv,
    Buffer.from(x.wrappedKey),
    x.inputFingerprint,
    x.backendId,
    x.namespaceId,
  ]);
  if (!found) throw new Error('REPORT_UPLOAD_ISSUE_INCOMPLETE');
  return found;
}

export function getReportUpload(tx: Queryable, id: string) {
  return receipt(tx, 'pa_upload_get($1)', [id]);
}

export async function listReportUploads(tx: Queryable) {
  const { rows } = await tx.query<{
    receipt: ReceiptRow;
    job_status: BackgroundJob['status'] | null;
  }>(
    `SELECT receipt, CASE WHEN receipt->>'jobId' IS NOT NULL
       THEN pa_job_get((receipt->>'jobId')::uuid)->>'status' END AS job_status
     FROM pa_upload_list() WITH ORDINALITY AS uploads(receipt, position)
     ORDER BY position`,
  );
  return rows.map(({ receipt: row, job_status }) => ({ ...decode(row), jobStatus: job_status }));
}

export function planReportUpload(
  tx: Queryable,
  id: string,
  plan: { stageVersion: string; sourceFingerprint: string; ciphertext: Uint8Array },
) {
  return receipt(tx, 'pa_upload_plan($1,$2,$3,$4)', [
    id,
    plan.stageVersion,
    plan.sourceFingerprint,
    Buffer.from(plan.ciphertext),
  ]);
}

export function confirmReportUpload(tx: Queryable, id: string, ref: BlobReference) {
  if (ref.format !== 'PASQ1') throw new Error('REPORT_UPLOAD_CONTAINER_INVALID');
  return receipt(tx, 'pa_upload_confirm($1,$2,$3,$4,$5,$6,$7)', [
    id,
    ref.backendId,
    ref.namespaceId,
    ref.key,
    ref.version,
    ref.byteLength,
    ref.sha256,
  ]);
}

export function cancelReportUpload(tx: Queryable, id: string) {
  return receipt(tx, 'pa_upload_cancel($1)', [id]);
}
