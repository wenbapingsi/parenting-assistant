import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  LocalPilotPrincipalTransactionPort,
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
  PgLocalPilotAsq3ReportRepository,
  PgLocalPilotHealthExamRepository,
  provisionLocalPilotHousehold,
} from '@parenting-assistant/db';
import {
  BlobStoreError,
  LocalFsBlobStore,
  ReportSourceBlobReader,
} from '@parenting-assistant/db/blob-store';
import { applyLocalPilotPurgeWatermark } from '@parenting-assistant/db/local-pilot-purge';
import { PgReportObjectWriter } from '@parenting-assistant/db/report-object-writes';

import {
  prepareReportSourceCopy,
  copyReportSourceToBlob,
} from '@parenting-assistant/db/report-source-transfer';

import {
  openFixtureStorageService,
  verifyPairedReportBackup,
} from './ci-managed-pilot-report-storage-ops.mjs';

const fixtureId = (suffix) => '00000000-0000-7000-8000-' + String(suffix).padStart(12, '0');
const householdId = fixtureId(41);
const co = { householdId, memberId: fixtureId(42) };
const primary = { householdId, memberId: fixtureId(43) };
const score = { score: 45, result: 'on_schedule' };
const report = {
  questionnaireIntervalMonths: 12,
  assessmentDate: '2025-06-01',
  domains: {
    communication: score,
    grossMotor: score,
    fineMotor: score,
    problemSolving: score,
    personalSocial: score,
  },
  notes: 'J1 synthetic ASQ',
};
const exam = {
  examDate: '2025-06-01',
  ageMonths: 12,
  measurements: { heightCm: 75, weightKg: 9.5, headCircumferenceCm: 45, teethCount: 6 },
  assessment: 'J1 synthetic exam',
  followUpDate: null,
};
const pdf = (label) => ({
  filename: 'j1.pdf',
  mediaType: 'application/pdf',
  bytes: Buffer.from('%PDF-1.4\nJ1 ' + label + '\n'),
});

// Drop the caller's response after the filesystem has committed the exact object.
// While disconnected, retries cannot reconcile; returning restores ordinary store behavior.
async function loseWriteResponse(store, operation) {
  const put = store.put.bind(store);
  const reconcile = store.reconcile.bind(store);
  let wrote = false;
  store.put = async (...args) => {
    await put(...args);
    wrote = true;
    throw new BlobStoreError('unavailable');
  };
  store.reconcile = (...args) => {
    if (wrote) throw new BlobStoreError('unavailable');
    return reconcile(...args);
  };
  try {
    await assert.rejects(operation);
    assert.ok(wrote, 'fault must occur after a real durable PUT');
  } finally {
    delete store.put;
    delete store.reconcile;
  }
}

// Build a registered, shadow-backed V28 row with the actual legacy repository and
// transfer utility before applying V29. Its exact object also participates in household purge.
async function seedRegisteredV28({
  transactionPort,
  fieldProtector,
  store,
  journalPool,
  downgrade,
  upgradeFrom,
}) {
  await downgrade();
  const examId = fixtureId(200);
  const original = pdf('V28 registered source');
  const health = new PgLocalPilotHealthExamRepository({ transactionPort, fieldProtector });
  const draft = await health.createDraft({ principal: primary, examId, exam, source: original });
  const {
    rows: [row],
  } = await transactionPort.withPrincipalTransaction(primary, (tx) =>
    tx.query(
      `SELECT source_fingerprint, pa_local_pilot_read_report_source(id,document_type) AS bytes
       FROM local_pilot_asq3_reports WHERE household_id=$1 AND id=$2`,
      [householdId, examId],
    ),
  );
  const source = {
    householdId,
    reportId: examId,
    documentType: 'child_health_exam',
    version: draft.version,
    sourceByteSize: original.bytes.length,
    sourceFingerprint: row.source_fingerprint,
  };
  const { blob } = await copyReportSourceToBlob({
    store,
    fieldProtector,
    source,
    ciphertext: row.bytes,
    plan: prepareReportSourceCopy(store, source, row.bytes),
  });
  await journalPool.query(
    `INSERT INTO local_pilot_report_blob_sources
       (household_id, report_id, document_type, source_byte_size, source_fingerprint, source_generation,
        backend_id, namespace_id, object_key, object_version, object_format, ciphertext_byte_length, ciphertext_sha256)
     VALUES ($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10,$11,$12)`,
    [
      householdId,
      examId,
      source.documentType,
      source.sourceByteSize,
      source.sourceFingerprint,
      blob.backendId,
      blob.namespaceId,
      blob.key,
      blob.version,
      blob.format,
      blob.byteLength,
      blob.sha256,
    ],
  );
  upgradeFrom();
  return { examId, blob, original };
}

export async function verifyReportObjectWrites({
  journalPool,
  runtimePool,
  maintenance,
  coordinates,
  downgrade,
  upgradeFrom,
}) {
  await provisionLocalPilotHousehold(journalPool, coordinates, {
    householdId,
    husbandMemberId: co.memberId,
    wifeMemberId: primary.memberId,
  });
  const transactionPort = new LocalPilotPrincipalTransactionPort(
    new PgIsolatedPrincipalTransactionPort(runtimePool),
    coordinates,
  );
  const fieldProtector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'j1',
    fingerprintKeyId: 'j1',
    keys: [{ keyId: 'j1', masterKey: Buffer.alloc(32, 53) }],
  });
  const root = await mkdtemp(join(tmpdir(), 'pa-j1-report-writes-'));
  let service;
  try {
    const live = join(await realpath(root), 'live');
    await mkdir(live, { mode: 0o700 });
    const store = await LocalFsBlobStore.open(live, {
      backendId: 'j1-d2',
      namespaceId: randomUUID(),
    });
    const writer = new PgReportObjectWriter({ householdId, store, journalPool, fieldProtector });
    const options = {
      transactionPort,
      fieldProtector,
      reportSourceBlobReader: new ReportSourceBlobReader([{ householdId, store }]),
      reportSourceObjectWriter: writer,
    };
    const asq = new PgLocalPilotAsq3ReportRepository(options);
    const health = new PgLocalPilotHealthExamRepository(options);
    const plannedObject = async (id) => {
      const {
        rows: [orphanIntent],
      } = await journalPool.query(
        "SELECT object_key, ciphertext_sha256, ciphertext_byte_length FROM local_pilot_report_object_writes WHERE report_id=$1 AND state='planned'",
        [id],
      );
      const pendingObject = await store.reconcile({
        ...store.binding,
        key: orphanIntent.object_key,
        sha256: orphanIntent.ciphertext_sha256,
        byteLength: orphanIntent.ciphertext_byte_length,
        format: 'PASQ1',
      });
      assert.ok(pendingObject);
      return pendingObject;
    };
    const history = async (id) =>
      (
        await journalPool.query(
          'SELECT write_id, object_key, state, source_ciphertext IS NOT NULL AS staged FROM local_pilot_report_object_writes WHERE household_id=$1 AND report_id=$2 ORDER BY expected_version',
          [householdId, id],
        )
      ).rows;
    const location = async (id, kind, version) =>
      (
        await transactionPort.withPrincipalTransaction(primary, (tx) =>
          tx.query('SELECT * FROM pa_local_pilot_resolve_report_source($1,$2,$3)', [
            id,
            kind,
            version,
          ]),
        )
      ).rows[0];
    const reference = (r) => ({
      backendId: r.backend_id,
      namespaceId: r.namespace_id,
      key: r.object_key,
      version: r.object_version,
      format: r.object_format,
      byteLength: r.ciphertext_byte_length,
      sha256: r.ciphertext_sha256,
    });
    const cleanup = async (ref) =>
      (
        await journalPool.query(
          'SELECT ciphertext_byte_length, ciphertext_sha256, completed_at IS NOT NULL AS done FROM local_pilot_report_object_cleanup WHERE backend_id=$1 AND namespace_id=$2 AND object_key=$3 AND object_version=$4',
          [ref.backendId, ref.namespaceId, ref.key, ref.version],
        )
      ).rows;
    const checkCleanup = async (ref, done) =>
      assert.deepEqual(await cleanup(ref), [
        { ciphertext_byte_length: ref.byteLength, ciphertext_sha256: ref.sha256, done },
      ]);
    const checkDownload = async (pending, source) =>
      assert.deepEqual(Buffer.from((await pending).bytes), source.bytes);

    const v28 = await seedRegisteredV28({
      transactionPort,
      fieldProtector,
      store,
      journalPool,
      downgrade,
      upgradeFrom,
    });
    await checkDownload(health.getSource({ principal: co, examId: v28.examId }), v28.original);
    assert.deepEqual(reference(await location(v28.examId, 'child_health_exam', 1)), v28.blob);

    const reportId = fixtureId(201);
    const source = pdf('original');
    const create = { principal: primary, reportId, report, source };
    await loseWriteResponse(store, () => asq.createDraft(create));
    assert.equal((await asq.list({ principal: primary })).length, 0);
    const pending = await history(reportId);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].staged, true);
    const other = new PgReportObjectWriter({
      householdId: fixtureId(999),
      store,
      journalPool,
      fieldProtector,
    });
    assert.equal(await other.abandonWrite(pending[0].write_id), false);

    await assert.rejects(
      asq.createDraft({ ...create, report: { ...report, notes: 'different business input' } }),
    );
    assert.deepEqual(await history(reportId), pending);
    const retiredAsq = await asq.createDraft({ ...create, reportId: fixtureId(212) });
    const retiredObject = reference(
      await location(retiredAsq.reportId, 'asq3_report', retiredAsq.version),
    );
    const inlineHealth = new PgLocalPilotHealthExamRepository({ transactionPort, fieldProtector });
    const originalExam = {
      principal: primary,
      exam,
      source: pdf('old inline incarnation'),
      examId: fixtureId(213),
    };
    const oldInline = await inlineHealth.createDraft(originalExam);
    const keptInline = await inlineHealth.createDraft({ ...originalExam, examId: fixtureId(215) });
    const replayAt = await verifyPairedReportBackup({
      journalPool,
      downgrade,
      upgradeFrom,
      root: await realpath(root),
      live,
      store,
      householdId,
      coordinates,
      refs: [v28.blob, await plannedObject(reportId), retiredObject],
    });
    service = await openFixtureStorageService({
      root: await realpath(root),
      live,
      store,
      householdId,
      coordinates,
      fieldProtector,
    });
    const remoteOptions = { ...options, reportSourceObjectWriter: service.client };
    const remoteAsq = new PgLocalPilotAsq3ReportRepository(remoteOptions);
    const remoteHealth = new PgLocalPilotHealthExamRepository(remoteOptions);
    const created = await remoteAsq.createDraft(create);
    assert.deepEqual(await asq.createDraft(create), created);
    // A later delete and re-create must not restore the older inline report sharing that UUID.
    await asq.deleteReport({
      principal: primary,
      reportId: retiredAsq.reportId,
      expectedVersion: retiredAsq.version,
    });
    await inlineHealth.deleteExam({
      principal: primary,
      examId: oldInline.examId,
      expectedVersion: oldInline.version,
    });
    const newSource = pdf('new inline incarnation');
    await inlineHealth.createDraft({ ...originalExam, source: newSource });
    assert.equal(await writer.reclaimOne(), true);
    const keyringFile = join(await realpath(root), 'ops', 'keyring.json');
    const recheck = await replayAt({
      phase: 'active',
      currentReportCount: 4,
      keptObjects: [v28.blob],
      expectedIds: [v28.examId, keptInline.examId],
      keyringFile,
    });
    await checkDownload(
      inlineHealth.getSource({ principal: primary, examId: oldInline.examId }),
      newSource,
    );
    await checkDownload(asq.getSource({ principal: primary, reportId }), source);
    assert.equal(await location(retiredAsq.reportId, 'asq3_report', retiredAsq.version), undefined);

    const committed = await history(reportId);
    assert.equal(committed.length, 1);
    assert.equal(await writer.abandonWrite(committed[0].write_id), false);
    assert.deepEqual(committed[0], { ...pending[0], state: 'committed', staged: false });
    const first = await location(reportId, 'asq3_report', created.version);
    assert.equal(first.source_kind, 'blob');
    assert.equal(first.source_generation, 1);
    const original = reference(first);
    await assert.rejects(downgrade(), { code: '55000', message: /restore and reconcile/ });
    const inspector = await journalPool.connect();
    try {
      await inspector.query('BEGIN');
      await inspector.query("SELECT set_config('app.report_object_restore_id',$1,true)", [
        reportId,
      ]);
      assert.deepEqual(
        (
          await inspector.query(
            'SELECT source_ciphertext IS NULL AS object_only FROM local_pilot_asq3_reports WHERE household_id=$1 AND id=$2',
            [householdId, reportId],
          )
        ).rows,
        [{ object_only: true }],
      );
    } finally {
      await inspector.query('ROLLBACK');
      inspector.release();
    }
    assert.equal(original.key, pending[0].object_key);
    await checkDownload(asq.getSource({ principal: co, reportId }), source);
    await assert.rejects(
      new PgLocalPilotAsq3ReportRepository({ transactionPort, fieldProtector }).getSource({
        principal: primary,
        reportId,
      }),
    );
    for (const table of ['local_pilot_report_object_writes', 'local_pilot_report_object_cleanup']) {
      await assert.rejects(runtimePool.query('SELECT * FROM ' + table), { code: '42501' });
    }

    const variants = [pdf('first replacement'), pdf('second replacement')];
    const results = await Promise.allSettled(
      variants.map((replacement) =>
        asq.updateDraft({
          principal: primary,
          reportId,
          expectedVersion: created.version,
          report,
          source: replacement,
        }),
      ),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const winner = results.findIndex((r) => r.status === 'fulfilled');
    const updated = results[winner].value;
    assert.equal(updated.version, created.version + 1);
    await recheck.afterEdit();
    await checkDownload(asq.getSource({ principal: co, reportId }), variants[winner]);
    await checkCleanup(original, false);
    const current = await location(reportId, 'asq3_report', updated.version);
    assert.equal(current.source_generation, 2);
    const latest = reference(current);
    assert.notEqual(latest.key, original.key);
    assert.deepEqual(await cleanup(latest), []);
    // The object has already gone, but the database did not receive the deletion receipt.
    const remove = store.remove.bind(store);
    store.remove = async (ref) => {
      await remove(ref);
      throw new BlobStoreError('unavailable');
    };
    try {
      await assert.rejects(writer.reclaimOne(), { code: 'unavailable' });
    } finally {
      delete store.remove;
    }
    await checkCleanup(original, false);
    assert.equal(await service.reclaimOne(), true);
    await checkCleanup(original, true);
    await assert.rejects(store.read(original), { code: 'not_found' });
    assert.ok((await store.read(latest)).length);

    const examId = fixtureId(202);
    const healthSource = pdf('health');
    const healthDraft = await remoteHealth.createDraft({
      principal: co,
      examId,
      exam,
      source: healthSource,
    });
    await recheck.afterAddition();
    const examObject = reference(await location(examId, 'child_health_exam', healthDraft.version));
    await checkDownload(health.getSource({ principal: primary, examId }), healthSource);
    await service.close();
    await assert.rejects(remoteAsq.createDraft({ ...create, reportId: fixtureId(205) }));
    assert.deepEqual(await history(fixtureId(205)), []);
    assert.equal(await location(fixtureId(205), 'asq3_report', 1), undefined);
    process.stdout.write(
      'J1: private Unix writer served both report types, resumed a lost upload, reclaimed its exact version and failed closed when stopped. Paired backup restored registered and pending objects with the database into a stopped private cluster.\n',
    );
    await loseWriteResponse(store, () =>
      health.updateDraft({
        principal: co,
        examId,
        expectedVersion: healthDraft.version,
        exam,
        source: pdf('stale concurrent edit'),
      }),
    );
    const stale = await plannedObject(examId);
    const confirmed = await health.confirmDraft({
      principal: primary,
      examId,
      expectedVersion: healthDraft.version,
    });
    assert.equal(await writer.reclaimOne(), true);
    assert.equal(await writer.reclaimOne(), true);
    await checkCleanup(stale, true);
    assert.deepEqual(await cleanup(examObject), []);
    await checkDownload(health.getSource({ principal: co, examId }), healthSource);
    const correction = await health.createCorrectionDraft({
      principal: co,
      examId: fixtureId(203),
      correctsExamId: examId,
      expectedVersion: confirmed.version,
      exam: { ...exam, assessment: 'J1 corrected exam' },
    });
    const correctionObject = reference(
      await location(correction.examId, 'child_health_exam', correction.version),
    );
    assert.notEqual(correctionObject.key, examObject.key);
    await checkDownload(
      health.getSource({ principal: primary, examId: correction.examId }),
      healthSource,
    );

    // Restore the authenticated container to this exact report, then read with the old SQL-only repository.
    const container = Buffer.from(await store.read(latest));
    // The fixture is quiescent. Recover using a separate copy of the encrypted namespace.
    const backup = join(await realpath(root), 'backup');
    await cp(live, backup, { recursive: true, force: false, errorOnExist: true });
    const archive = await LocalFsBlobStore.open(backup, store.binding);
    assert.deepEqual(Buffer.from(await archive.read(latest)), container);
    const recovery = new PgReportObjectWriter({
      householdId,
      store: archive,
      journalPool,
      fieldProtector,
    });
    assert.equal(await recovery.restoreOriginal(reportId), true);
    assert.equal(await writer.restoreOriginal(reportId), false);
    const restored = await location(reportId, 'asq3_report', updated.version);
    assert.equal(restored.source_kind, 'postgres');
    assert.deepEqual(restored.source_ciphertext, container);
    const legacy = new PgLocalPilotAsq3ReportRepository({ transactionPort, fieldProtector });
    await checkDownload(legacy.getSource({ principal: co, reportId }), variants[winner]);
    await checkCleanup(latest, false);
    assert.equal(await writer.reclaimOne(), true);
    await checkCleanup(latest, true);
    await assert.rejects(store.read(latest), { code: 'not_found' });

    const discarded = await health.discardDraft({
      principal: primary,
      examId: correction.examId,
      expectedVersion: correction.version,
    });
    await health.deleteExam({
      principal: primary,
      examId: correction.examId,
      expectedVersion: discarded.version,
    });
    await checkCleanup(correctionObject, false);
    assert.deepEqual(await cleanup(examObject), []);
    assert.equal(await writer.reclaimOne(), true);
    await checkCleanup(correctionObject, true);
    assert.ok((await archive.read(correctionObject)).length);
    await assert.rejects(recovery.restoreOriginal(correction.examId), { code: 'not_found' });
    await checkDownload(health.getSource({ principal: co, examId }), healthSource);

    // The maintenance session models a restored, still-active database. Its old snapshot
    // predates an upload that reached storage but never committed a report or changed the family.
    const orphanId = fixtureId(204);
    const deletionRequestId = fixtureId(210);
    const purgeRequestId = fixtureId(211);
    const stalePurge = await maintenance.connect();
    let orphan;
    let watermark;
    try {
      await stalePurge.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      await stalePurge.query('SELECT pg_current_snapshot()');
      await loseWriteResponse(store, () => asq.createDraft({ ...create, reportId: orphanId }));
      orphan = await plannedObject(orphanId);
      const {
        rows: [clock],
      } = await maintenance.query("SELECT date_trunc('milliseconds',statement_timestamp()) AS now");
      watermark = {
        purgeRequestId,
        householdId,
        deletionRequestId,
        requestedByMemberId: co.memberId,
        stopUseEpoch: 1,
        purgeEpoch: 1,
        watermarkSequence: 2,
        stoppedAt: clock.now.toISOString(),
        purgedAt: clock.now.toISOString(),
      };
      await assert.rejects(
        stalePurge.query(
          'SELECT * FROM pa_local_pilot_apply_purge_watermark($1,$2,$3,$4,1,1,2,$5,$5)',
          [purgeRequestId, householdId, deletionRequestId, co.memberId, watermark.stoppedAt],
        ),
        { code: '40001' },
      );
    } finally {
      await stalePurge.query('ROLLBACK');
      stalePurge.release();
    }
    const receipt = await applyLocalPilotPurgeWatermark(maintenance, coordinates, watermark);
    assert.equal(receipt.status, 'active_payload_purged');
    assert.deepEqual(
      await applyLocalPilotPurgeWatermark(maintenance, coordinates, watermark),
      receipt,
    );
    await checkCleanup(examObject, false);
    await checkCleanup(v28.blob, false);
    assert.deepEqual(await history(orphanId), []);
    assert.deepEqual(await cleanup(orphan), []);
    // Three exact removals plus reconciliation of the upload whose PUT receipt was lost.
    for (let i = 0; i < 4; i++) assert.equal(await writer.reclaimOne(), true);
    await checkCleanup(orphan, true);
    await assert.rejects(store.read(orphan), { code: 'not_found' });
    await checkCleanup(examObject, true);
    await checkCleanup(v28.blob, true);
    await assert.rejects(store.read(v28.blob), { code: 'not_found' });
    await assert.rejects(store.read(examObject), { code: 'not_found' });
    assert.equal(await writer.reclaimOne(), false);
    await replayAt({
      phase: 'purged',
      keptObjects: [],
      expectedIds: [],
      purgeRequestId,
      keyringFile,
    });
    assert.deepEqual(
      await applyLocalPilotPurgeWatermark(maintenance, coordinates, watermark),
      receipt,
    );
    process.stdout.write(
      'J1: a later report deletion, UUID reuse and a household purge replayed against the same archived database. Surviving originals were authenticated; deleted rows, unfinished uploads and orphan files stayed out of both restored targets.\n',
    );
    process.stdout.write(
      'J1: recovery assessment accepted the current reports and vault in a stopped target, rejected a later report edit, an addition, and the old provider key, and distinguished the purged household.\n',
    );
    await downgrade();
    upgradeFrom();
    process.stdout.write(
      'J1: V29 verified object-only writes, interrupted retries, concurrent replacement, inherited correction, separate backup restore, deletion and household purge with exact-version reclamation.\n',
    );
  } finally {
    await service?.close();
    await rm(root, { recursive: true, force: true });
  }
}
