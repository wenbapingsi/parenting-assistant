import assert from 'node:assert/strict';
import test from 'node:test';
import { compareRecoveryCutoff, requireMatchingReportState } from './report-recovery-parity.mjs';

const backupSha256 = 'a'.repeat(64);
const checkpoint = {
  backupSha256,
  cutoff: {
    systemId: '12345',
    timeline: 1,
    databaseOid: '123',
    schemaOid: '124',
    lsn: '0/FF',
    capturedAt: '2026-11-28T00:00:00.000Z',
  },
  reportIncarnations: ['a'.repeat(64), 'b'.repeat(64)],
  purgeWatermark: null,
};
const latest = {
  ...checkpoint,
  cutoff: { ...checkpoint.cutoff, lsn: '1/0', capturedAt: '2026-11-28T00:01:00.000Z' },
};

test('later authority may advance its WAL while preserving the full report evidence', () => {
  assert.doesNotThrow(() => compareRecoveryCutoff(checkpoint, latest));
  for (const change of [
    { backupSha256: 'b'.repeat(64) },
    { reportIncarnations: ['a'.repeat(64)] },
    { reportIncarnations: [...checkpoint.reportIncarnations, 'c'.repeat(64)] },
    { reportIncarnations: ['a'.repeat(64), 'c'.repeat(64)] },
    { cutoff: { ...latest.cutoff, capturedAt: '2026-11-27T23:59:59.999Z' } },
  ]) {
    assert.throws(
      () => compareRecoveryCutoff(checkpoint, { ...latest, ...change }),
      /recovery-cutoff-changed/u,
    );
  }
  for (const origin of [{ databaseOid: '125' }, { timeline: 2 }, { lsn: '0/FE' }]) {
    assert.throws(
      () =>
        compareRecoveryCutoff(checkpoint, { ...latest, cutoff: { ...latest.cutoff, ...origin } }),
      /invalid-deletion-checkpoint/u,
    );
  }
});

test('a changed purge receipt blocks recovery even with an empty report list', () => {
  const old = { ...checkpoint, reportIncarnations: [] };
  const confirmed = {
    ...latest,
    reportIncarnations: [],
    purgeWatermark: { purgeRequestId: 'first', watermarkSequence: 2 },
  };
  assert.throws(() => compareRecoveryCutoff(old, confirmed), /recovery-cutoff-changed/u);
  assert.throws(
    () =>
      compareRecoveryCutoff(confirmed, {
        ...confirmed,
        purgeWatermark: { ...confirmed.purgeWatermark, purgeRequestId: 'second' },
      }),
    /recovery-cutoff-changed/u,
  );
  assert.doesNotThrow(() =>
    compareRecoveryCutoff(confirmed, {
      ...confirmed,
      purgeWatermark: { watermarkSequence: 2, purgeRequestId: 'first' },
    }),
  );
});

test('matching report counts alone cannot accept an outdated restored report', () => {
  const state = { count: 2, sha256: backupSha256 };
  assert.doesNotThrow(() => requireMatchingReportState(state, { ...state }));
  for (const change of [{ count: 1 }, { sha256: 'f'.repeat(64) }]) {
    assert.throws(
      () => requireMatchingReportState(state, { ...state, ...change }),
      /recovery-report-drift/u,
    );
  }
  assert.throws(() => requireMatchingReportState({}, {}), /recovery-report-drift/u);
});
