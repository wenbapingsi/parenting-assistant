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
    ).map(publicReceipt);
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
        : row.status === 'planned' || row.status === 'confirmed';
    return { ...publicReceipt(row), uploaded };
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
