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
import { PgBackgroundJobQueue } from '@parenting-assistant/db/background-jobs';
import {
  decodeReportSource,
  encodeReportChunks,
  reportSourceContext,
  reportSourceFingerprint,
} from '@parenting-assistant/db/report-source-codec';
import { reportReviewContext } from '../packages/db/dist/report-review-context.js';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import {
  issueReportUpload,
  planReportUpload,
  confirmReportUpload,
  getReportUpload,
} from '@parenting-assistant/db/report-uploads';

const fixtures = [
  {
    reportId: '00000000-0000-7000-8000-000000000739',
    documentType: 'asq3_report',
    fields: [{ path: 'domains.communication.score', value: 50, page: 1 }],
  },
  {
    reportId: '00000000-0000-7000-8000-000000000740',
    documentType: 'child_health_exam',
    fields: [{ path: 'measurements.heightCm', value: 88.5, page: 1 }],
  },
];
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

export async function prepareTransferIntakes(host, db, owner, dir, namespaceId, rejectCutoff) {
  const receipts = [];
  for (const fixture of fixtures) {
    const receipt = await prepareIntake(host, db, owner, dir, namespaceId, rejectCutoff, fixture);
    await verifyTransferredIntake(host, db, dir, receipt);
    receipts.push(receipt);
  }
  return receipts;
}

async function prepareIntake(
  host,
  db,
  owner,
  dir,
  namespaceId,
  rejectCutoff,
  { reportId, documentType, fields },
) {
  const binding = { backendId: 'host_move', namespaceId };
  const store = await LocalFsBlobStore.open(join(dir, 'originals'), binding);
  const protector = new NodeAes256GcmKeyringFieldProtector(
    parsePaf2Keyring(await readFile(join(dir, 'keys', 'paf2-keyring.json'))),
  );
  try {
    const plain = Buffer.from('%PDF-1.4\nSynthetic ' + documentType + ' transfer\n%%EOF');
    const encoded = plain.toString('base64url'),
      operationId = randomUUID(),
      id = randomUUID();
    const context = reportSourceContext(documentType, principal.householdId, reportId, 0);
    const chunk = await protector.protectString(encoded, context);
    const ciphertext = encodeReportChunks([chunk], plain.length);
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
        documentType,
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
    const sourceFingerprint = await reportSourceFingerprint(protector, documentType, plain);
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
    const workers = new Pool({
      connectionString: host.workerUrl,
      options: '-c search_path=' + host.schema,
    });
    try {
      const queue = new PgBackgroundJobQueue(workers, host.schema);
      const lease = await queue.claim(['report_upload_parse'], 10_000, 30_000);
      assert.equal(lease?.id, confirmed.jobId);
      const leaseParams = [lease.id, lease.attempt, lease.leaseToken, lease.sourceVersion];
      const binding = (
        await owner.query('SELECT pa_review_source($1,$2,$3,$4) AS binding', leaseParams)
      ).rows[0].binding;
      assert.equal(binding.id, id);
      const candidate = await protector.protectString(
        JSON.stringify(fields),
        reportReviewContext(
          principal.householdId,
          principal.memberId,
          id,
          binding.reviewVersion + 1,
        ),
      );
      const completed = await owner.query(
        "SELECT pa_review_complete($1,$2,$3,$4,$5,'matched',$6) AS done",
        [...leaseParams, binding.reviewVersion, candidate],
      );
      assert.equal(completed.rows[0].done, true);
      return {
        id,
        jobId: lease.id,
        ref,
        ciphertext: Buffer.from(ciphertext),
        plain,
        fields,
        candidate: Buffer.from(candidate).toString('hex'),
      };
    } finally {
      await workers.end();
    }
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
        "SELECT id,status,attempt FROM local_pilot_jobs WHERE source_id=$1 AND kind='report_upload_parse'",
        [expected.id],
      )
    ).rows,
    [{ id: expected.jobId, status: 'succeeded', attempt: 1 }],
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
  const bytes = await store.read(ref);
  assert.deepEqual(Buffer.from(bytes), expected.ciphertext);
  const protector = new NodeAes256GcmKeyringFieldProtector(
    parsePaf2Keyring(await readFile(join(dir, 'keys', 'paf2-keyring.json'))),
  );
  try {
    const original = await decodeReportSource(
      protector,
      {
        documentType: receipt.documentType,
        householdId: principal.householdId,
        reportId: receipt.reportId,
        sourceByteSize: receipt.plainLength,
        sourceFingerprint: receipt.sourceFingerprint,
      },
      bytes,
    );
    assert.deepEqual(Buffer.from(original), expected.plain);
    const review = (
      await asMember(host, (tx) => tx.query('SELECT pa_review_read($1) AS review', [expected.id]))
    ).rows[0].review;
    assert.equal(review.outcome, 'matched');
    assert.equal(review.candidateCiphertext, expected.candidate);
    assert.deepEqual(
      JSON.parse(
        await protector.revealString(
          Buffer.from(review.candidateCiphertext, 'hex'),
          reportReviewContext(
            principal.householdId,
            principal.memberId,
            expected.id,
            review.reviewVersion,
          ),
        ),
      ),
      expected.fields,
    );
  } finally {
    protector.dispose();
  }
}
