import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID, randomBytes } from 'node:crypto';
import {
  confirmReportUpload,
  issueReportUpload,
  planReportUpload,
} from '@parenting-assistant/db/report-uploads';

export function version7() {
  const id = randomUUID();
  return id.slice(0, 14) + '7' + id.slice(15);
}
export const seal = (header) => Buffer.concat([Buffer.from(header), randomBytes(64)]);
export const one = async (connection, sql, args) =>
  (await connection.query(sql, args)).rows[0]?.value;

export async function makeConfirmedUpload(
  owner,
  transact,
  documentType,
  fingerprint = randomBytes(32).toString('hex'),
) {
  const ticket = {
    id: randomUUID(),
    reportId: version7(),
    operationId: randomUUID(),
    documentType,
    mediaType: 'image/png',
    plainLength: 8,
    cipherSha256: 'a'.repeat(64),
    inputFingerprint: 'b'.repeat(64),
    wrappedKey: seal('PAF2'),
    iv: 'i'.repeat(16),
    backendId: 'ci_review',
    namespaceId: randomUUID(),
  };
  await transact((tx) => issueReportUpload(tx, ticket));
  const ciphertext = seal('PASQ1');
  ciphertext[5] = 1;
  const plan = await transact((tx) =>
    planReportUpload(tx, ticket.id, {
      stageVersion: 'stage-1',
      sourceFingerprint: fingerprint,
      ciphertext,
    }),
  );
  assert.equal(
    await one(owner, 'SELECT pa_upload_published($1,$2) AS value', [ticket.id, 'final-1']),
    true,
  );
  const confirmed = await transact((tx) =>
    confirmReportUpload(tx, ticket.id, {
      backendId: ticket.backendId,
      namespaceId: ticket.namespaceId,
      key: plan.finalKey,
      version: 'final-1',
      format: 'PASQ1',
      byteLength: plan.finalLength,
      sha256: plan.finalSha256,
    }),
  );
  return { ...ticket, confirmed, fingerprint };
}
