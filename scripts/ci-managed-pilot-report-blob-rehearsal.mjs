import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LocalFsBlobStore, ReportSourceBlobReader } from '@parenting-assistant/db/blob-store';
import {
  copyReportSourceToBlob,
  prepareReportSourceCopy,
  readReportSourceForRestore,
} from '@parenting-assistant/db/report-source-transfer';

import { verifyReportSourceLocation } from './ci-managed-pilot-report-source-location.mjs';

// Obtain metadata and the authorized PASQ1 bytes in one PostgreSQL statement snapshot.
async function snapshot(transactionPort, principal, fixture) {
  return transactionPort.withPrincipalTransaction(principal, async (tx) => {
    const { rows } = await tx.query(
      `SELECT household_id AS "householdId", id AS "reportId", document_type AS "documentType",
              version, source_byte_size AS "sourceByteSize", source_fingerprint AS "sourceFingerprint",
              pa_local_pilot_read_report_source(id, document_type) AS ciphertext
       FROM local_pilot_asq3_reports
       WHERE household_id = $1 AND id = $2 AND document_type = $3`,
      [principal.householdId, fixture.id, fixture.documentType],
    );
    assert.equal(rows.length, 1);
    return rows[0];
  });
}

// Only called by the isolated j1h_pilot handoff, after the old-schema reports have been upgraded.
export async function verifyReportBlobRehearsal({
  owner,
  transactionPort,
  fieldProtector,
  primary,
  co,
  caregiver,
  fixtures,
  expectedPlaintext,
  downgradeSourceSchema,
  verifyRegisteredCorrections,
}) {
  const root = await mkdtemp(join(tmpdir(), 'pa-j1-report-blobs-'));
  try {
    const copies = [];
    const binding = { backendId: 'j1-local', namespaceId: randomUUID() };
    const store = await LocalFsBlobStore.open(await realpath(root), binding);
    await owner.query('BEGIN');
    try {
      // The runtime has no TEMP privilege. Only the fixture owner imports into its private table.
      await owner.query(`CREATE TEMP TABLE j1_report_source_restore (
        report_id uuid PRIMARY KEY, source_ciphertext bytea NOT NULL
      ) ON COMMIT DROP`);
      for (const fixture of fixtures) {
        const { ciphertext, ...source } = await snapshot(transactionPort, primary, fixture);
        assert.ok(Buffer.isBuffer(ciphertext));
        assert.equal((await snapshot(transactionPort, caregiver, fixture)).ciphertext, null);

        const plan = prepareReportSourceCopy(store, source, ciphertext);
        const receipt = await copyReportSourceToBlob({
          store,
          fieldProtector,
          plan,
          source,
          ciphertext,
        });
        const reopened = await LocalFsBlobStore.open(await realpath(root), binding);
        copies.push({ receipt, ciphertext, store: reopened, fixture });
        const restored = await readReportSourceForRestore({
          store: reopened,
          fieldProtector,
          receipt: JSON.parse(JSON.stringify(receipt)),
          source,
        });
        await owner.query(
          'INSERT INTO pg_temp.j1_report_source_restore(report_id, source_ciphertext) VALUES ($1, $2)',
          [fixture.id, Buffer.from(restored)],
        );
        const { rows } = await owner.query(
          'SELECT source_ciphertext FROM pg_temp.j1_report_source_restore WHERE report_id = $1',
          [fixture.id],
        );
        assert.equal(rows.length, 1);
        assert.ok(
          rows[0].source_ciphertext.equals(ciphertext),
          'reverse import changed PASQ1 bytes',
        );
        const { ciphertext: after, ...current } = await snapshot(transactionPort, co, fixture);
        assert.deepEqual(current, source);
        assert.ok(after.equals(ciphertext));
        for (const guardian of [primary, co]) {
          assert.ok(
            Buffer.from((await fixture.download(guardian)).bytes).equals(expectedPlaintext),
          );
        }
        await assert.rejects(fixture.download(caregiver), fixture.authorityError);
      }
      await owner.query('COMMIT');
    } catch (error) {
      await owner.query('ROLLBACK');
      throw error;
    }
    const reader = new ReportSourceBlobReader([{ householdId: primary.householdId, store }]);
    try {
      for (const copy of copies) {
        await verifyReportSourceLocation({
          ...copy,
          owner,
          transactionPort,
          primary,
          co,
          caregiver,
          downgradeSourceSchema,
          reader,
          expectedPlaintext,
        });
      }
      await verifyRegisteredCorrections(reader);
    } finally {
      // Restore this disposable fixture before the surrounding migration and purge checks continue.
      await owner.query(
        'DELETE FROM local_pilot_report_blob_sources WHERE household_id=$1 AND report_id=ANY($2::uuid[])',
        [primary.householdId, copies.map(({ fixture }) => fixture.id)],
      );
    }
    process.stdout.write(
      'J1: ASQ-3 and health-exam repository downloads and inherited corrections verified against registered objects; missing bindings and versions failed closed.\n',
    );
    process.stdout.write(
      'J1: V28 resolved both report source versions, denied unauthorized and stale lookups, and guarded downgrade with registered objects.\n',
    );
    process.stdout.write(
      'J1: ASQ-3 and health-exam PASQ1 sources round-tripped through a private blob store and PostgreSQL temporary restore table; guardian and caregiver access verified.\n',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
