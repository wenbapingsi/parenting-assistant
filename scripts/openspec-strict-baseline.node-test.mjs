import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  evaluateOpenSpecFindings,
  LONG_REQUIREMENT_WARNING,
  OpenSpecStrictBaselineError,
  verifyBaselineSpecDigests,
} from './openspec-strict-baseline.mjs';

const ROOT = '/checked/repository';
const CHANGE_ID = 'historical-change';
const SPEC_PATH = 'example/spec.md';
const SPEC_SHA_256 = 'a'.repeat(64);
const LONG_MESSAGE = `ADDED "Historical behavior": ${LONG_REQUIREMENT_WARNING} Move examples and edge cases into scenarios, or split it into separate requirements that each state one behavior.`;

function issue(level, message = LONG_MESSAGE) {
  return { level, path: SPEC_PATH, message };
}

function item(id = CHANGE_ID, issues = []) {
  return {
    id,
    type: 'change',
    valid: !issues.some(({ level }) => level === 'ERROR' || level === 'WARNING'),
    issues,
    durationMs: 1,
  };
}

function report(items = [item()]) {
  const passed = items.filter(({ valid }) => valid).length;
  const counts = { items: items.length, passed, failed: items.length - passed };
  return {
    items,
    summary: { totals: counts, byType: { change: { ...counts } } },
    version: '1.0',
    root: { path: ROOT, source: 'nearest' },
  };
}

function baseline({ changeIds = [CHANGE_ID], warnings = [] } = {}) {
  return { version: 2, changeIds, warnings };
}

function baselineWarning(overrides = {}) {
  return {
    changeId: CHANGE_ID,
    path: SPEC_PATH,
    message: LONG_MESSAGE,
    specSha256: SPEC_SHA_256,
    ...overrides,
  };
}

function expectations(filesystemChangeIds = [CHANGE_ID]) {
  return { expectedRoot: ROOT, filesystemChangeIds };
}

test('allows only an exactly matching historical long-requirement warning', () => {
  const result = evaluateOpenSpecFindings(
    report([item(CHANGE_ID, [issue('WARNING')])]),
    baseline({ warnings: [baselineWarning()] }),
    expectations(),
  );

  assert.equal(result.ok, true);
  assert.equal(result.counts.allowedWarnings, 1);
  assert.equal(result.counts.items, 1);
  assert.deepEqual(result.unexpectedWarnings, []);
  assert.deepEqual(result.staleBaselineWarnings, []);
});

test('rejects a warning that is not present in the baseline', () => {
  const result = evaluateOpenSpecFindings(
    report([item(CHANGE_ID, [issue('WARNING', `${LONG_MESSAGE} changed`)])]),
    baseline({ warnings: [baselineWarning()] }),
    expectations(),
  );

  assert.equal(result.ok, false);
  assert.equal(result.unexpectedWarnings.length, 1);
  assert.equal(result.staleBaselineWarnings.length, 1);
});

test('rejects every error regardless of the warning baseline', () => {
  const result = evaluateOpenSpecFindings(
    report([item(CHANGE_ID, [issue('ERROR', 'A structural requirement error.')])]),
    baseline(),
    expectations(),
  );

  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
});

test('rejects a stale baseline entry after its warning is removed', () => {
  const result = evaluateOpenSpecFindings(
    report(),
    baseline({ warnings: [baselineWarning()] }),
    expectations(),
  );

  assert.equal(result.ok, false);
  assert.deepEqual(result.unexpectedWarnings, []);
  assert.equal(result.staleBaselineWarnings.length, 1);
});

test('does not block informational findings', () => {
  const result = evaluateOpenSpecFindings(
    report([item(CHANGE_ID, [issue('INFO', 'Archive compatibility information.')])]),
    baseline(),
    expectations(),
  );

  assert.equal(result.ok, true);
  assert.equal(result.counts.info, 1);
});

test('matches warnings by multiplicity and rejects a duplicate finding', () => {
  const result = evaluateOpenSpecFindings(
    report([item(CHANGE_ID, [issue('WARNING'), issue('WARNING')])]),
    baseline({ warnings: [baselineWarning()] }),
    expectations(),
  );

  assert.equal(result.ok, false);
  assert.equal(result.counts.allowedWarnings, 1);
  assert.equal(result.unexpectedWarnings.length, 1);
  assert.equal(result.staleBaselineWarnings.length, 0);
});

test('rejects duplicate warning identities in the baseline', () => {
  assert.throws(
    () =>
      evaluateOpenSpecFindings(
        report([item(CHANGE_ID, [issue('WARNING'), issue('WARNING')])]),
        baseline({ warnings: [baselineWarning(), baselineWarning()] }),
        expectations(),
      ),
    (error) =>
      error instanceof OpenSpecStrictBaselineError && error.code === 'OPENSPEC_BASELINE_INVALID',
  );
});

test('rejects an omitted full-report item even when summary matches the truncated report', () => {
  const value = baseline({ changeIds: [CHANGE_ID, 'second-change'] });
  assert.throws(
    () => evaluateOpenSpecFindings(report(), value, expectations([CHANGE_ID, 'second-change'])),
    (error) =>
      error instanceof OpenSpecStrictBaselineError && error.code === 'OPENSPEC_CHANGE_SET_MISMATCH',
  );
});

test('rejects duplicate item ids in a full report', () => {
  assert.throws(
    () => evaluateOpenSpecFindings(report([item(), item()]), baseline(), expectations()),
    (error) =>
      error instanceof OpenSpecStrictBaselineError && error.code === 'OPENSPEC_REPORT_INVALID',
  );
});

test('rejects filesystem deletion even when the report and filesystem shrink together', () => {
  const value = baseline({ changeIds: [CHANGE_ID, 'second-change'] });
  const completeReport = report([item(CHANGE_ID), item('second-change')]);
  assert.throws(
    () => evaluateOpenSpecFindings(completeReport, value, expectations([CHANGE_ID])),
    (error) =>
      error instanceof OpenSpecStrictBaselineError && error.code === 'OPENSPEC_CHANGE_SET_MISMATCH',
  );
});

test('rejects inconsistent full-report version, root, validity, and summary contracts', () => {
  const cases = [
    { ...report(), version: '2.0' },
    { ...report(), root: { path: '/different/repository', source: 'nearest' } },
    report([{ ...item(CHANGE_ID, [issue('WARNING')]), valid: true }]),
    { ...report(), summary: { totals: { items: 2, passed: 2, failed: 0 } } },
  ];
  for (const value of cases) {
    assert.throws(
      () => evaluateOpenSpecFindings(value, baseline(), expectations()),
      (error) =>
        error instanceof OpenSpecStrictBaselineError && error.code === 'OPENSPEC_REPORT_INVALID',
    );
  }
});

test('rejects unsafe baseline paths and non-lowercase digests', () => {
  assert.throws(
    () =>
      evaluateOpenSpecFindings(
        report(),
        baseline({ warnings: [baselineWarning({ path: '../spec.md' })] }),
        expectations(),
      ),
    (error) =>
      error instanceof OpenSpecStrictBaselineError && error.code === 'OPENSPEC_BASELINE_INVALID',
  );
  assert.throws(
    () =>
      evaluateOpenSpecFindings(
        report(),
        baseline({ warnings: [baselineWarning({ specSha256: 'A'.repeat(64) })] }),
        expectations(),
      ),
    (error) =>
      error instanceof OpenSpecStrictBaselineError && error.code === 'OPENSPEC_BASELINE_INVALID',
  );
});

test('binds every warning to the complete spec bytes even when its title is unchanged', async (t) => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'openspec-baseline-test-'));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  const changesRoot = join(temporaryRoot, 'changes');
  const specFile = join(changesRoot, CHANGE_ID, 'specs', 'example', 'spec.md');
  await mkdir(join(changesRoot, CHANGE_ID, 'specs', 'example'), { recursive: true });
  const original = '### Requirement: Historical behavior\nOriginal body.\n';
  await writeFile(specFile, original, 'utf8');
  const specSha256 = createHash('sha256').update(original).digest('hex');
  const value = baseline({ warnings: [baselineWarning({ specSha256 })] });

  await verifyBaselineSpecDigests(value, { changesRoot });
  await writeFile(
    specFile,
    '### Requirement: Historical behavior\nChanged body with the same title.\n',
    'utf8',
  );
  await assert.rejects(
    verifyBaselineSpecDigests(value, { changesRoot }),
    (error) =>
      error instanceof OpenSpecStrictBaselineError &&
      error.code === 'OPENSPEC_BASELINE_SPEC_DIGEST_MISMATCH',
  );
});

test('uses the fixed repository CLI and has no environment baseline override', async () => {
  const source = await readFile('scripts/openspec-strict-baseline.mjs', 'utf8');
  assert.match(source, /spawn\(process\.execPath/u);
  assert.match(source, /node_modules[\s\S]*@fission-ai[\s\S]*openspec/u);
  assert.match(source, /EXPECTED_OPEN_SPEC_VERSION = '1\.14\.3'/u);
  assert.doesNotMatch(source, /OPEN_SPEC_STRICT_WARNING_BASELINE/u);
});
