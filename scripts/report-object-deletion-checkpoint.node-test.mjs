import assert from 'node:assert/strict';
import test from 'node:test';
import {
  reportIncarnation,
  validateBackupOrigin,
  validateDeletionCheckpoint,
} from './report-deletion-checkpoint.mjs';

const origin = {
  systemId: '7716666930208241496',
  timeline: 2,
  databaseOid: '20000',
  schemaOid: '20002',
  lsn: '1/FFFFFFFF',
};
const householdId = '00000000-0000-7000-8000-000000000041';
const report = {
  householdId,
  id: '00000000-0000-7000-8000-000000000201',
  documentType: 'asq3_report',
  createdAt: '2026-11-28T03:01:10.123001Z',
};
const digest = 'a'.repeat(64);
const manifest = { origin, binding: { householdId } };
const cutoff = { ...origin, lsn: '2/1', capturedAt: '2026-11-28T03:01:12.000Z' };
const evidence = {
  format: 'pa-report-deletion-checkpoint/v1',
  backupSha256: digest,
  cutoff,
  reportIncarnations: [],
  purgeWatermark: null,
};

test('a recovery checkpoint is bound to one backup, source and WAL timeline', () => {
  assert.equal(validateDeletionCheckpoint(evidence, manifest, digest), evidence);
  for (const bad of [
    { systemId: '1' },
    { timeline: 3 },
    { databaseOid: '20001' },
    { schemaOid: '20001' },
    { lsn: '1/FFFFFFFE' },
  ]) {
    assert.throws(
      () =>
        validateDeletionCheckpoint(
          { ...evidence, cutoff: { ...cutoff, ...bad } },
          manifest,
          digest,
        ),
      /invalid-deletion-checkpoint/,
    );
  }
  assert.throws(() =>
    validateDeletionCheckpoint(evidence, { ...manifest, origin: undefined }, digest),
  );
  assert.throws(() => validateDeletionCheckpoint(evidence, manifest, 'b'.repeat(64)));
  assert.throws(() => validateBackupOrigin({ ...origin, lsn: 'not-an-lsn' }));
});

test('incarnations distinguish UUID reuse below one millisecond and are backup-specific', () => {
  const hash = reportIncarnation(digest, report);
  const replaced = reportIncarnation(digest, {
    ...report,
    createdAt: '2026-11-28T03:01:10.123002Z',
  });
  assert.notEqual(hash, replaced);
  assert.notEqual(hash, reportIncarnation('b'.repeat(64), report));
  for (const reportIncarnations of [[hash, hash], [hash, replaced].sort().reverse(), ['bad']]) {
    assert.throws(() =>
      validateDeletionCheckpoint({ ...evidence, reportIncarnations }, manifest, digest),
    );
  }
});

test('whole-household evidence requires the bound household, an empty report set and an ordered purge receipt', () => {
  const purgeWatermark = {
    purgeRequestId: '00000000-0000-7000-8000-000000000213',
    deletionRequestId: '00000000-0000-7000-8000-000000000212',
    householdId,
    requestedByMemberId: '00000000-0000-7000-8000-000000000042',
    stopUseEpoch: 1,
    purgeEpoch: 1,
    watermarkSequence: 2,
    stoppedAt: '2026-11-28T03:01:10.000Z',
    purgedAt: '2026-11-28T03:01:11.000Z',
  };
  assert.doesNotThrow(() =>
    validateDeletionCheckpoint({ ...evidence, purgeWatermark }, manifest, digest),
  );
  assert.throws(() =>
    validateDeletionCheckpoint(
      { ...evidence, purgeWatermark, reportIncarnations: [reportIncarnation(digest, report)] },
      manifest,
      digest,
    ),
  );
  for (const invalid of [
    { watermarkSequence: 1 },
    { householdId: purgeWatermark.deletionRequestId },
    { purgedAt: '2026-11-28T03:01:13.000Z' },
    { stoppedAt: '2026-13-28T03:01:11.000Z' },
  ]) {
    assert.throws(() =>
      validateDeletionCheckpoint(
        { ...evidence, purgeWatermark: { ...purgeWatermark, ...invalid } },
        manifest,
        digest,
      ),
    );
  }
});
