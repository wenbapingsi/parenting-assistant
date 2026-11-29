import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';
import {
  LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family,
  parsePaf2Keyring,
} from '@parenting-assistant/config';
import {
  NodeAes256GcmKeyringFieldProtector,
  withPrincipalTransaction,
} from '@parenting-assistant/db';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import {
  issueReportUpload,
  planReportUpload,
  confirmReportUpload,
  getReportUpload,
} from '@parenting-assistant/db/report-uploads';

const reportId = '00000000-0000-7000-8000-000000000739';
const principal = { householdId: family.householdId, memberId: family.wifeMemberId };

async function asMember(host, op) {
  const pool = new Pool({
    connectionString: host.runtimeUrl,
    options: '-c search_path=' + host.schema,
  });
  try {
    return await withPrincipalTransaction(pool, principal, op);
  } finally {
    await pool.end();
  }
}

export async function prepareTransferIntake(host, db, owner, dir, namespaceId, rejectCutoff) {
  const binding = { backendId: 'host_move', namespaceId };
  const store = await LocalFsBlobStore.open(join(dir, 'originals'), binding);
  const protector = new NodeAes256GcmKeyringFieldProtector(
    parsePaf2Keyring(await readFile(join(dir, 'keys', 'paf2-keyring.json'))),
  );
  try {
    const plain = Buffer.from('%PDF-1.4\nSynthetic transfer\n%%EOF');
    const encoded = plain.toString('base64url'),
      operationId = randomUUID(),
      id = randomUUID();
    const context = {
      purpose: 'local-pilot-asq3-source-chunk:v1',
      householdId: principal.householdId,
      recordId: reportId,
      fieldName: 'source:0',
    };
    const chunk = await protector.protectString(encoded, context);
    const header = Buffer.alloc(14);
    header.write('PASQ1');
    header[5] = 1;
    header.writeUInt32BE(plain.length, 6);
    header.writeUInt32BE(chunk.length, 10);
    const ciphertext = Buffer.concat([header, chunk]);
    const wrappedKey = await protector.protectString('synthetic transfer key', {
      ...context,
      purpose: 'local-pilot-report-upload-key:v1',
      recordId: id,
      memberId: principal.memberId,
      fieldName: 'upload-key',
    });
    const ticket = await asMember(host, (tx) =>
      issueReportUpload(tx, {
        id,
        reportId,
        operationId,
        documentType: 'asq3_report',
        mediaType: 'application/pdf',
        plainLength: plain.length,
        cipherSha256: createHash('sha256').update('synthetic staged bytes').digest('hex'),
        iv: 'i'.repeat(16),
        wrappedKey,
        inputFingerprint: 'b'.repeat(64),
        ...binding,
      }),
    );
    rejectCutoff();
    const stageVersion = randomUUID();
    const sourceFingerprint = await protector.keyedFingerprint(
      encoded,
      'local-pilot-asq3-source-fingerprint:v1',
    );
    await asMember(host, (tx) =>
      planReportUpload(tx, id, { stageVersion, sourceFingerprint, ciphertext }),
    );
    const ref = await store.put(
      { ...store.prepare('PASQ1', ciphertext), key: ticket.finalKey },
      ciphertext,
    );
    assert.equal(
      (await owner.query('SELECT pa_upload_published($1,$2) AS ok', [id, ref.version])).rows[0].ok,
      true,
    );
    const confirmed = await asMember(host, (tx) => confirmReportUpload(tx, id, ref));
    assert.equal(confirmed.status, 'confirmed');
    assert.ok(confirmed.jobId);
    rejectCutoff();
    // Advance the synthetic ticket clock after the source has stopped accepting uploads.
    await db.query(
      'UPDATE local_pilot_report_upload_cleanup SET due_at=clock_timestamp() WHERE object_key=$1',
      [ticket.stageKey],
    );
    assert.equal(
      (
        await owner.query('SELECT pa_upload_cleanup_done($1,$2) AS ok', [
          ticket.stageKey,
          stageVersion,
        ])
      ).rows[0].ok,
      true,
    );
    return { id, jobId: confirmed.jobId, ref, ciphertext };
  } finally {
    protector.dispose();
  }
}

export async function verifyTransferredIntake(host, db, dir, expected) {
  const receipt = await asMember(host, (tx) => getReportUpload(tx, expected.id));
  assert.equal(receipt.status, 'confirmed');
  assert.equal(receipt.jobId, expected.jobId);
  assert.deepEqual(
    (
      await db.query(
        "SELECT id FROM local_pilot_jobs WHERE source_id=$1 AND kind='report_upload_parse'",
        [expected.id],
      )
    ).rows,
    [{ id: expected.jobId }],
  );
  const ref = {
    ...expected.ref,
    key: receipt.finalKey,
    version: receipt.finalVersion,
    byteLength: receipt.finalLength,
    sha256: receipt.finalSha256,
  };
  assert.deepEqual(ref, expected.ref);
  const store = await LocalFsBlobStore.open(join(dir, 'originals'), ref);
  assert.deepEqual(Buffer.from(await store.read(ref)), expected.ciphertext);
}
