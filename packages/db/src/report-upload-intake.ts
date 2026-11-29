import { ReportReviewFieldsSchema } from '@parenting-assistant/contracts';
import { reviewedAsq3Envelope } from './local-pilot-asq3-reports.js';
import { reviewedHealthExamEnvelope } from './local-pilot-health-exams.js';
import { reportReviewContext } from './report-review-context.js';
import { createUuidV7 } from './uuid-v7.js';
import type { FieldProtector } from './field-protection.js';
import type { PrincipalTransactionPort, PrincipalTransactionScope as Principal } from './index.js';
import type { UnixReportObjectWriter } from './report-object-socket.js';
import { prepareReportUpload, type ReportUploadGateway } from './report-upload-transport.js';
import {
  cancelReportUpload,
  confirmReportUpload,
  getReportUpload,
  issueReportUpload,
  listReportUploads,
  planReportUpload,
  type IssueReportUpload,
  type UploadReceipt,
} from './report-uploads.js';

interface ReviewRow {
  id: string;
  reportId: string;
  documentType: UploadReceipt['documentType'];
  status: UploadReceipt['status'];
  reviewVersion: number;
  jobStatus: 'queued' | 'running' | 'succeeded' | 'failed' | 'uncertain' | null;
  outcome: 'matched' | 'type_mismatch' | 'no_fields' | null;
  candidateCiphertext: string | null;
}

interface ReviewedForm {
  documentType: UploadReceipt['documentType'];
  expectedReviewVersion: number;
  reviewedAgainstSource: true;
  fields: unknown;
}
type Form = Pick<
  IssueReportUpload,
  'operationId' | 'documentType' | 'mediaType' | 'plainLength' | 'cipherSha256' | 'iv'
> & {
  key: string;
  backgroundPrefillConsent: true;
};

function publicReceipt(row: UploadReceipt) {
  const { id, reportId, documentType, status, jobId, ticketExpiresAt, reviewExpiresAt } = row;
  return {
    id,
    reportId,
    documentType,
    status,
    jobId,
    sourceVersion: jobId ? 1 : null,
    ticketExpiresAt,
    reviewExpiresAt,
  };
}

function requireReceipt(row: UploadReceipt | null) {
  if (!row) throw Object.assign(new Error('Upload not found'), { code: 'upload_missing' });
  return row;
}
function pending(): never {
  throw Object.assign(new Error('Upload cannot be confirmed'), { code: '55000' });
}
function keyContext(principal: Principal, id: string) {
  return {
    purpose: 'local-pilot-report-upload-key:v1',
    recordId: id,
    householdId: principal.householdId,
    memberId: principal.memberId,
    fieldName: 'upload-key',
  };
}

export class ReportUploadIntake {
  readonly #transactions: PrincipalTransactionPort;
  readonly #protector: FieldProtector;
  readonly #gateway: ReportUploadGateway;
  readonly #writer: UnixReportObjectWriter;

  constructor(
    transactions: PrincipalTransactionPort,
    protector: FieldProtector,
    gateway: ReportUploadGateway,
    writer: UnixReportObjectWriter,
  ) {
    this.#transactions = transactions;
    this.#protector = protector;
    this.#gateway = gateway;
    this.#writer = writer;
  }

  get publicOrigin() {
    return this.#gateway.publicOrigin;
  }

  async issue(principal: Principal, form: Form, signal: AbortSignal) {
    const { operationId, documentType, mediaType, plainLength, cipherSha256, iv, key } = form;
    const id = createUuidV7();
    const inputFingerprint = await this.#protector.keyedFingerprint(
      JSON.stringify([operationId, documentType, mediaType, plainLength, cipherSha256, iv, key]),
      'local-pilot-report-upload-input:v1',
    );
    const wrappedKey = await this.#protector.protectString(key, keyContext(principal, id));
    const row = await this.#transactions.withPrincipalTransaction(
      principal,
      (tx) =>
        issueReportUpload(tx, {
          id,
          reportId: createUuidV7(),
          operationId,
          documentType,
          mediaType,
          plainLength,
          cipherSha256,
          iv,
          wrappedKey,
          inputFingerprint,
          ...this.#writer.binding,
        }),
      { signal },
    );
    const upload =
      row.status === 'issued' && Date.parse(row.ticketExpiresAt) > Date.now()
        ? this.#gateway.sign(row)
        : null;
    return { ...publicReceipt(row), upload };
  }

  async list(principal: Principal, signal: AbortSignal) {
    return (
      await this.#transactions.withPrincipalTransaction(principal, listReportUploads, { signal })
    ).map((row) => ({ ...publicReceipt(row), jobStatus: row.jobStatus }));
  }

  async #find(principal: Principal, id: string, signal: AbortSignal) {
    return requireReceipt(
      await this.#transactions.withPrincipalTransaction(
        principal,
        (tx) => getReportUpload(tx, id),
        { signal },
      ),
    );
  }

  async get(principal: Principal, id: string, signal: AbortSignal) {
    const row = await this.#find(principal, id, signal);
    const uploaded =
      row.status === 'issued' && Date.parse(row.ticketExpiresAt) > Date.now()
        ? Boolean(await this.#gateway.status(row))
        : row.status === 'planned' || row.status === 'confirmed' || row.status === 'filed';
    return { ...publicReceipt(row), uploaded };
  }

  async review(principal: Principal, id: string, signal: AbortSignal) {
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (tx) => {
        const { rows } = await tx.query<{ review: ReviewRow | null }>(
          'SELECT pa_review_read($1) AS review',
          [id],
        );
        const row = rows[0]?.review;
        if (!row) throw Object.assign(new Error('Upload not found'), { code: 'upload_missing' });
        const {
          reportId,
          documentType,
          status,
          reviewVersion,
          jobStatus,
          outcome,
          candidateCiphertext,
        } = row;
        const fields = candidateCiphertext
          ? ReportReviewFieldsSchema.parse(
              JSON.parse(
                await this.#protector.revealString(
                  Buffer.from(candidateCiphertext, 'hex'),
                  reportReviewContext(principal.householdId, principal.memberId, id, reviewVersion),
                ),
              ),
            )
          : [];
        return { id, reportId, documentType, status, reviewVersion, jobStatus, outcome, fields };
      },
      { signal },
    );
  }

  async file(principal: Principal, id: string, form: ReviewedForm, signal: AbortSignal) {
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (tx) => {
        const receipt = requireReceipt(await getReportUpload(tx, id));
        if (form.documentType !== receipt.documentType)
          throw Object.assign(new Error('Unexpected report type'), { code: 'invalid' });
        const filename =
          'report.' +
          ({ 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' } as const)[
            receipt.mediaType
          ];
        const encode =
          receipt.documentType === 'asq3_report'
            ? reviewedAsq3Envelope
            : reviewedHealthExamEnvelope;
        const { plaintext, context } = encode(
          principal.householdId,
          receipt.reportId,
          filename,
          form.fields,
        );
        const input = await this.#protector.keyedFingerprint(
          JSON.stringify([id, form.expectedReviewVersion, form.reviewedAgainstSource, plaintext]),
          'local-pilot-review-save:v1',
        );
        const encrypted = await this.#protector.protectString(plaintext, context);
        const { rows } = await tx.query<{ review: ReviewRow | null }>(
          'SELECT pa_review_file($1,$2,$3,$4,$5) AS review',
          [
            id,
            form.expectedReviewVersion,
            form.reviewedAgainstSource,
            input,
            Buffer.from(encrypted),
          ],
        );
        const saved = rows[0]?.review;
        if (!saved) return pending();
        return { reportId: saved.reportId, documentType: saved.documentType };
      },
      { signal },
    );
  }

  async cancel(principal: Principal, id: string, signal: AbortSignal) {
    return publicReceipt(
      requireReceipt(
        await this.#transactions.withPrincipalTransaction(
          principal,
          (tx) => cancelReportUpload(tx, id),
          { signal },
        ),
      ),
    );
  }

  async confirm(principal: Principal, id: string, signal: AbortSignal) {
    let row = await this.#find(principal, id, signal);
    if (row.status === 'issued') {
      if (!row.wrappedKey || Date.parse(row.ticketExpiresAt) <= Date.now()) return pending();
      const version = await this.#gateway.status(row);
      if (!version) return pending();
      const bytes = await this.#gateway.read(row, version);
      const key = await this.#protector.revealString(row.wrappedKey, keyContext(principal, id));
      const plan = await prepareReportUpload(this.#protector, row, key, bytes);
      row = requireReceipt(
        await this.#transactions.withPrincipalTransaction(
          principal,
          (tx) =>
            planReportUpload(tx, id, {
              stageVersion: version,
              sourceFingerprint: plan.sourceFingerprint,
              ciphertext: plan.plannedCiphertext,
            }),
          { signal },
        ),
      );
    }
    if (row.status === 'confirmed') return publicReceipt(row);
    if (row.status !== 'planned') return pending();
    try {
      const ref = await this.#writer.publishUpload(id);
      return publicReceipt(
        requireReceipt(
          await this.#transactions.withPrincipalTransaction(
            principal,
            (tx) => confirmReportUpload(tx, id, ref),
            { signal },
          ),
        ),
      );
    } catch (error) {
      const latest = await this.#find(principal, id, signal);
      if (latest.status === 'confirmed') return publicReceipt(latest);
      throw error;
    }
  }
}
