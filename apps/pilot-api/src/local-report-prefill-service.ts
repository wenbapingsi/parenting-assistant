import type { FieldProtector, Queryable } from '@parenting-assistant/db';
import type { BlobStore } from '@parenting-assistant/db/blob-store';
import { reportReviewContext } from '@parenting-assistant/db/report-review-context';
import { decodeReportSource } from '@parenting-assistant/db/report-source-codec';
import type { UploadReceipt } from '@parenting-assistant/db/report-uploads';
import type { DoclingRawDocumentProvider } from '@parenting-assistant/providers';
import { parseLocalReportPrefill } from './local-report-prefill.js';

type ReviewSource = Pick<
  UploadReceipt,
  | 'id'
  | 'reportId'
  | 'householdId'
  | 'memberId'
  | 'documentType'
  | 'mediaType'
  | 'plainLength'
  | 'backendId'
  | 'namespaceId'
  | 'finalKey'
> & {
  sourceFingerprint: string;
  finalVersion: string;
  finalLength: number;
  finalSha256: string;
  reviewVersion: number;
};

export type LocalReportReviewJob = Readonly<{
  jobId: string;
  attempt: number;
  leaseToken: string;
  sourceVersion: number;
}>;

export type LocalReportReviewService = Readonly<{
  pool: Queryable;
  householdId: string;
  store: BlobStore;
  fieldProtector: FieldProtector;
  provider?: DoclingRawDocumentProvider;
}>;

/** No row or a stale completion returns false. Operational failures propagate to the worker. */
export async function processLocalReportReview(
  service: LocalReportReviewService,
  job: LocalReportReviewJob,
  signal: AbortSignal,
): Promise<boolean> {
  const { pool, store, fieldProtector } = service;
  const lease = [job.jobId, job.attempt, job.leaseToken, job.sourceVersion];
  signal.throwIfAborted();
  const { rows } = await pool.query<{ source: ReviewSource | null }>(
    'SELECT pa_review_source($1,$2,$3,$4) AS source',
    lease,
  );
  signal.throwIfAborted();
  const source = rows[0]?.source;
  if (
    !source ||
    source.householdId !== service.householdId ||
    source.backendId !== store.binding.backendId ||
    source.namespaceId !== store.binding.namespaceId
  )
    return false;
  const container = await store.read({
    backendId: source.backendId,
    namespaceId: source.namespaceId,
    key: source.finalKey,
    version: source.finalVersion,
    format: 'PASQ1',
    byteLength: source.finalLength,
    sha256: source.finalSha256,
  });
  signal.throwIfAborted();
  const bytes = await decodeReportSource(
    fieldProtector,
    { ...source, sourceByteSize: source.plainLength },
    container,
    signal,
  );
  try {
    const { fields, outcome } = await parseLocalReportPrefill(
      {
        documentType: source.documentType,
        mimeType: source.mediaType,
        correlationId: job.jobId,
        bytes,
        signal,
      },
      service.provider,
    );
    signal.throwIfAborted();
    const encrypted =
      outcome === 'matched'
        ? await fieldProtector.protectString(
            JSON.stringify(fields),
            reportReviewContext(
              source.householdId,
              source.memberId,
              source.id,
              source.reviewVersion + 1,
            ),
          )
        : null;
    signal.throwIfAborted();
    const completed = await pool.query<{ ok: boolean }>(
      'SELECT pa_review_complete($1,$2,$3,$4,$5,$6,$7) AS ok',
      [...lease, source.reviewVersion, outcome, encrypted === null ? null : Buffer.from(encrypted)],
    );
    return completed.rows[0]?.ok === true;
  } finally {
    bytes.fill(0);
  }
}
