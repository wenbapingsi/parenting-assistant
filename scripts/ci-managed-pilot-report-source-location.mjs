import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';

const sourceTable = 'local_pilot_report_blob_sources';
const resolveQuery = 'SELECT * FROM pa_local_pilot_resolve_report_source($1, $2, $3)';

function objectFields(blob) {
  return {
    backend_id: blob?.backendId ?? null,
    namespace_id: blob?.namespaceId ?? null,
    object_key: blob?.key ?? null,
    object_version: blob?.version ?? null,
    object_format: blob?.format ?? null,
    ciphertext_byte_length: blob?.byteLength ?? null,
    ciphertext_sha256: blob?.sha256 ?? null,
  };
}

// This fixture registers a previously authenticated, read-back object using the migration owner.
// Every lookup (including the legacy download function) uses an independent runtime connection.
export async function verifyReportSourceLocation({
  owner,
  transactionPort,
  primary,
  co,
  caregiver,
  receipt,
  ciphertext,
  store,
  downgradeSourceSchema,
  reader,
  fixture,
  expectedPlaintext,
}) {
  const { source, blob } = receipt;
  const query = (principal, sql, args) =>
    transactionPort.withPrincipalTransaction(
      principal,
      async (tx) => (await tx.query(sql, args)).rows,
    );
  const lookup = (principal, kind = source.documentType, version = source.version) =>
    query(principal, resolveQuery, [source.reportId, kind, version]);
  const legacy = (principal) =>
    query(principal, 'SELECT pa_local_pilot_read_report_source($1,$2) AS bytes', [
      source.reportId,
      source.documentType,
    ]);
  const inline = {
    source_kind: 'postgres',
    source_generation: 0,
    source_ciphertext: ciphertext,
    ...objectFields(),
  };
  for (const principal of [primary, co]) {
    assert.deepEqual(await lookup(principal), [inline]);
    assert.deepEqual(await legacy(principal), [{ bytes: ciphertext }]);
  }
  assert.deepEqual(await lookup(caregiver), []);
  const fields = objectFields(blob);
  const register = (format, version) =>
    owner.query(
      `INSERT INTO local_pilot_report_blob_sources
      (household_id, report_id, document_type, source_byte_size, source_fingerprint, source_generation,
       backend_id, namespace_id, object_key, object_version, object_format, ciphertext_byte_length, ciphertext_sha256)
     VALUES ($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10,$11,$12)`,
      [
        source.householdId,
        source.reportId,
        source.documentType,
        source.sourceByteSize,
        source.sourceFingerprint,
        blob.backendId,
        blob.namespaceId,
        blob.key,
        version,
        format,
        blob.byteLength,
        blob.sha256,
      ],
    );
  await assert.rejects(register('PAF2', blob.version), { code: '23514' });
  await assert.rejects(register(blob.format, 'null'), { code: '23514' });
  assert.deepEqual(await lookup(primary), [inline]);
  await register(blob.format, blob.version);
  const locator = { source_kind: 'blob', source_generation: 1, source_ciphertext: null, ...fields };
  const readObject = (row) =>
    store.read({
      backendId: row.backend_id,
      namespaceId: row.namespace_id,
      key: row.object_key,
      version: row.object_version,
      format: row.object_format,
      byteLength: row.ciphertext_byte_length,
      sha256: row.ciphertext_sha256,
    });
  for (const principal of [primary, co]) {
    const [row] = await lookup(principal);
    assert.deepEqual(row, locator);
    assert.deepEqual(await legacy(principal), [{ bytes: null }]);
    assert.deepEqual(Buffer.from(await readObject(row)), ciphertext);
    assert.deepEqual(
      Buffer.from((await fixture.download(principal, reader)).bytes),
      expectedPlaintext,
    );
  }
  await assert.rejects(fixture.download(primary), fixture.persistenceError);
  await assert.rejects(fixture.download(caregiver, reader), fixture.authorityError);
  const otherType = source.documentType === 'asq3_report' ? 'child_health_exam' : 'asq3_report';
  assert.deepEqual(await lookup(caregiver), []);
  assert.deepEqual(
    await lookup({
      householdId: '00000000-0000-7000-8000-000000000002',
      memberId: primary.memberId,
    }),
    [],
  );
  assert.deepEqual(await lookup(primary, otherType), []);
  assert.deepEqual(await lookup(primary, source.documentType, source.version + 1), []);
  for (const sql of [
    `SELECT object_key FROM ${sourceTable}`,
    `DELETE FROM ${sourceTable} WHERE false`,
    `UPDATE ${sourceTable} SET source_generation = 2 WHERE false`,
    `INSERT INTO ${sourceTable} DEFAULT VALUES`,
  ]) {
    await assert.rejects(query(primary, sql, []), { code: '42501' });
  }
  // A draft can still advance its business version without changing the registered original.
  await transactionPort.withPrincipalTransaction(primary, async (tx) => {
    await tx.query('SAVEPOINT before_version_edit');
    const result = await tx.query(
      'UPDATE local_pilot_asq3_reports SET version=version+1, updated_at=statement_timestamp() WHERE household_id=$1 AND id=$2 AND version=$3',
      [source.householdId, source.reportId, source.version],
    );
    assert.equal(result.rowCount, 1);
    const at = (version) => tx.query(resolveQuery, [source.reportId, source.documentType, version]);
    assert.deepEqual((await at(source.version)).rows, []);
    assert.deepEqual((await at(source.version + 1)).rows, [locator]);
    await tx.query('ROLLBACK TO SAVEPOINT before_version_edit');
  });
  await assert.rejects(
    query(
      primary,
      'UPDATE local_pilot_asq3_reports SET version=version+1, source_fingerprint=$3, updated_at=statement_timestamp() WHERE household_id=$1 AND id=$2',
      [source.householdId, source.reportId, 'different-fixture-fingerprint'],
    ),
    {
      code: '55000',
      message: 'registered report source requires a coordinated replacement',
    },
  );
  await assert.rejects(
    query(
      primary,
      'DELETE FROM local_pilot_asq3_reports WHERE household_id=$1 AND id=$2 AND version=$3',
      [source.householdId, source.reportId, source.version],
    ),
    { code: '23503' },
  );
  await assert.rejects(downgradeSourceSchema(), { code: '55000', message: /registered/ });
  await owner.query('ROLLBACK');
  assert.deepEqual(await lookup(primary), [locator]);

  await owner.query(
    `UPDATE ${sourceTable} SET object_version=$3 WHERE household_id=$1 AND report_id=$2`,
    [source.householdId, source.reportId, 'missing-fixture-version'],
  );
  const [missing] = await lookup(primary);
  assert.equal(missing.object_version, 'missing-fixture-version');
  await assert.rejects(readObject(missing), { code: 'not_found' });
  await assert.rejects(fixture.download(primary, reader), fixture.persistenceError);
  assert.deepEqual(await legacy(primary), [{ bytes: null }]);

  // A syntactically valid digest for a different ciphertext must not authorize a different source.
  await owner.query(
    `UPDATE ${sourceTable} SET ciphertext_sha256=$3 WHERE household_id=$1 AND report_id=$2`,
    [source.householdId, source.reportId, '0'.repeat(64)],
  );
  assert.deepEqual(await lookup(primary), []);
  assert.deepEqual(await legacy(primary), [{ bytes: null }]);
  await assert.rejects(fixture.download(co, reader), fixture.persistenceError);

  const cleared = await owner.query(
    `DELETE FROM ${sourceTable} WHERE household_id=$1 AND report_id=$2`,
    [source.householdId, source.reportId],
  );
  assert.equal(cleared.rowCount, 1);
  assert.deepEqual(await lookup(primary), [inline]);
  // Leave a verified object registered for the repository correction workflow.
  await register(blob.format, blob.version);
}
