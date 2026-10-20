import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const OPEN_SPEC_BASELINE_VERSION = 2;
export const LONG_REQUIREMENT_WARNING = 'Requirement text is very long (>500 characters).';

const EXPECTED_OPEN_SPEC_VERSION = '1.14.3';
const LONG_REQUIREMENT_WARNING_PATTERN =
  /^(?:ADDED|MODIFIED|REMOVED|RENAMED) ".+": Requirement text is very long \(>500 characters\)\. Move examples and edge cases into scenarios, or split it into separate requirements that each state one behavior\.$/u;
const SAFE_CHANGE_ID_PATTERN = /^(?!archive$)[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SAFE_SPEC_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]*$/u;
const SHA_256_PATTERN = /^[a-f0-9]{64}$/u;

const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const DEFAULT_BASELINE_PATH = join(repositoryRoot, 'openspec', 'strict-warning-baseline.json');
const DEFAULT_CHANGES_ROOT = join(repositoryRoot, 'openspec', 'changes');
const OPEN_SPEC_PACKAGE_ROOT = join(repositoryRoot, 'node_modules', '@fission-ai', 'openspec');
const OPEN_SPEC_PACKAGE_JSON_PATH = join(OPEN_SPEC_PACKAGE_ROOT, 'package.json');
const OPEN_SPEC_CLI_PATH = join(OPEN_SPEC_PACKAGE_ROOT, 'bin', 'openspec.js');
const OPEN_SPEC_ARGUMENTS = Object.freeze([
  'validate',
  '--changes',
  '--strict',
  '--report',
  'full',
  '--json',
  '--no-interactive',
]);

export class OpenSpecStrictBaselineError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OpenSpecStrictBaselineError';
    this.code = code;
  }
}

export function warningKey({ changeId, path, message }) {
  return JSON.stringify([changeId, path, message]);
}

export function evaluateOpenSpecFindings(
  report,
  baseline,
  { expectedRoot, filesystemChangeIds } = {},
) {
  const parsedBaseline = parseBaseline(baseline);
  assertExactChangeIds(filesystemChangeIds, parsedBaseline.changeIds, 'filesystem current changes');
  const parsedReport = parseFullReport(report, {
    expectedRoot,
    expectedChangeIds: parsedBaseline.changeIds,
  });
  const remainingBaseline = new Map();
  for (const warning of parsedBaseline.warnings) {
    const key = warningKey(warning);
    const bucket = remainingBaseline.get(key) ?? [];
    bucket.push(warning);
    remainingBaseline.set(key, bucket);
  }

  const errors = [];
  const unexpectedWarnings = [];
  const unsupportedLevels = [];
  let allowedWarnings = 0;
  let infoCount = 0;

  for (const finding of parsedReport.findings) {
    if (finding.level === 'INFO') {
      infoCount += 1;
      continue;
    }
    if (finding.level === 'ERROR') {
      errors.push(finding);
      continue;
    }
    if (finding.level !== 'WARNING') {
      unsupportedLevels.push(finding);
      continue;
    }

    const bucket = remainingBaseline.get(warningKey(finding));
    if (isLongRequirementWarning(finding.message) && bucket?.length > 0) {
      bucket.pop();
      allowedWarnings += 1;
      continue;
    }
    unexpectedWarnings.push(finding);
  }

  const staleBaselineWarnings = [...remainingBaseline.values()].flat();
  return Object.freeze({
    ok:
      errors.length === 0 &&
      unexpectedWarnings.length === 0 &&
      unsupportedLevels.length === 0 &&
      staleBaselineWarnings.length === 0,
    errors: Object.freeze(errors),
    unexpectedWarnings: Object.freeze(unexpectedWarnings),
    unsupportedLevels: Object.freeze(unsupportedLevels),
    staleBaselineWarnings: Object.freeze(staleBaselineWarnings),
    counts: Object.freeze({
      findings: parsedReport.findings.length,
      allowedWarnings,
      info: infoCount,
      items: parsedReport.items,
      passedItems: parsedReport.passed,
      failedItems: parsedReport.failed,
    }),
  });
}

export async function verifyBaselineSpecDigests(
  baseline,
  { changesRoot = DEFAULT_CHANGES_ROOT } = {},
) {
  const parsedBaseline = parseBaseline(baseline);
  const canonicalChangesRoot = await realpath(changesRoot);
  const digestBySpec = new Map();

  for (const warning of parsedBaseline.warnings) {
    const specKey = `${warning.changeId}/${warning.path}`;
    let digest = digestBySpec.get(specKey);
    if (digest === undefined) {
      const bytes = await readSafeSpecFile(changesRoot, canonicalChangesRoot, warning);
      digest = createHash('sha256').update(bytes).digest('hex');
      digestBySpec.set(specKey, digest);
    }
    if (digest !== warning.specSha256) {
      throw new OpenSpecStrictBaselineError(
        'OPENSPEC_BASELINE_SPEC_DIGEST_MISMATCH',
        `OpenSpec baseline digest mismatch for ${specKey}; review the full spec and regenerate only its exact historical warnings.`,
      );
    }
  }

  return Object.freeze({ warnings: parsedBaseline.warnings.length, specs: digestBySpec.size });
}

export async function runOpenSpecStrictBaselineGate({
  baselinePath = DEFAULT_BASELINE_PATH,
  cwd = repositoryRoot,
  output = process.stdout,
  errorOutput = process.stderr,
} = {}) {
  await assertPinnedOpenSpecInstallation();
  const baseline = await readBaseline(baselinePath);
  const changesRoot = join(cwd, 'openspec', 'changes');
  const changeIdsBefore = await listCurrentChangeIds(changesRoot);
  await verifyBaselineSpecDigests(baseline, { changesRoot });

  const commandResult = await runOpenSpec(cwd);
  const report = parseJson(commandResult.stdout, 'OPENSPEC_REPORT_INVALID');

  const changeIdsAfter = await listCurrentChangeIds(changesRoot);
  assertExactChangeIds(changeIdsAfter, changeIdsBefore, 'stable filesystem current changes');
  await verifyBaselineSpecDigests(baseline, { changesRoot });

  const result = evaluateOpenSpecFindings(report, baseline, {
    expectedRoot: resolve(cwd),
    filesystemChangeIds: changeIdsAfter,
  });
  const expectedExitCode = result.counts.failedItems > 0 ? 1 : 0;
  if (
    result.ok &&
    commandResult.exitCode === expectedExitCode &&
    commandResult.stderr.trim().length === 0
  ) {
    output.write(
      `OpenSpec strict gate passed: ${result.counts.items} complete change item(s), ${result.counts.allowedWarnings} exact baseline warning(s), ${result.counts.info} informational finding(s).\n`,
    );
    return 0;
  }

  errorOutput.write(renderFailure(result, commandResult));
  return 1;
}

function parseBaseline(baseline) {
  if (!isRecord(baseline)) invalidBaseline('baseline root must be a JSON object');
  assertOnlyKeys(baseline, ['$schema', 'changeIds', 'version', 'warnings'], 'baseline root');
  if (
    baseline.$schema !== undefined &&
    baseline.$schema !== './strict-warning-baseline.schema.json'
  ) {
    invalidBaseline('$schema must reference ./strict-warning-baseline.schema.json');
  }
  if (baseline.version !== OPEN_SPEC_BASELINE_VERSION) {
    invalidBaseline(`baseline version must be ${OPEN_SPEC_BASELINE_VERSION}`);
  }
  const changeIds = parseBaselineChangeIds(baseline.changeIds);
  if (!Array.isArray(baseline.warnings)) invalidBaseline('baseline warnings must be an array');

  const knownChanges = new Set(changeIds);
  const warnings = baseline.warnings.map((warning, index) => {
    if (!isRecord(warning)) invalidBaseline(`warnings[${index}] must be an object`);
    assertOnlyKeys(warning, ['changeId', 'message', 'path', 'specSha256'], `warnings[${index}]`);
    const normalized = Object.freeze({
      changeId: baselineChangeId(warning.changeId, `warnings[${index}].changeId`),
      path: baselineSpecPath(warning.path, `warnings[${index}].path`),
      message: exactNonEmptyString(warning.message, `warnings[${index}].message`),
      specSha256: exactNonEmptyString(warning.specSha256, `warnings[${index}].specSha256`),
    });
    if (!knownChanges.has(normalized.changeId)) {
      invalidBaseline(`warnings[${index}].changeId is absent from changeIds`);
    }
    if (!isLongRequirementWarning(normalized.message)) {
      invalidBaseline(
        `warnings[${index}] is not a ${JSON.stringify(LONG_REQUIREMENT_WARNING)} warning`,
      );
    }
    if (!SHA_256_PATTERN.test(normalized.specSha256)) {
      invalidBaseline(`warnings[${index}].specSha256 must be 64 lowercase hex characters`);
    }
    return normalized;
  });

  const warningIdentities = new Set();
  for (const warning of warnings) {
    const identity = warningKey(warning);
    if (warningIdentities.has(identity)) {
      invalidBaseline('warnings must not contain duplicate identities');
    }
    warningIdentities.add(identity);
  }

  return Object.freeze({
    changeIds: Object.freeze(changeIds),
    warnings: Object.freeze(warnings),
  });
}

function parseBaselineChangeIds(value) {
  if (!Array.isArray(value) || value.length === 0) {
    invalidBaseline('changeIds must be a non-empty array');
  }
  const changeIds = value.map((id, index) => baselineChangeId(id, `changeIds[${index}]`));
  for (let index = 1; index < changeIds.length; index += 1) {
    if (changeIds[index - 1] >= changeIds[index]) {
      invalidBaseline('changeIds must be unique and sorted');
    }
  }
  return changeIds;
}

function parseFullReport(report, { expectedRoot, expectedChangeIds }) {
  if (!isRecord(report) || report.version !== '1.0' || !Array.isArray(report.items)) {
    invalidReport('full report must have version 1.0 and an items array');
  }
  if (
    !isRecord(report.root) ||
    !isAbsolute(report.root.path) ||
    resolve(report.root.path) !== resolve(reportString(expectedRoot, 'expectedRoot')) ||
    report.root.source !== 'nearest'
  ) {
    invalidReport('root must point to the current repository with source nearest');
  }

  const findings = [];
  const itemIds = [];
  const seenIds = new Set();
  let passed = 0;
  for (const [itemIndex, item] of report.items.entries()) {
    if (!isRecord(item) || !Array.isArray(item.issues)) {
      invalidReport(`items[${itemIndex}] is malformed`);
    }
    const changeId = reportString(item.id, `items[${itemIndex}].id`);
    if (!SAFE_CHANGE_ID_PATTERN.test(changeId)) {
      invalidReport(`items[${itemIndex}].id is not a safe change id`);
    }
    if (seenIds.has(changeId)) invalidReport(`duplicate item id ${changeId}`);
    seenIds.add(changeId);
    itemIds.push(changeId);
    if (item.type !== 'change' || typeof item.valid !== 'boolean') {
      invalidReport(`items[${itemIndex}] must be a typed change result`);
    }

    let hasStrictFailure = false;
    for (const [issueIndex, issue] of item.issues.entries()) {
      if (!isRecord(issue)) invalidReport(`items[${itemIndex}].issues[${issueIndex}] is malformed`);
      const level = reportString(issue.level, `items[${itemIndex}].issues[${issueIndex}].level`);
      if (level === 'ERROR' || level === 'WARNING') hasStrictFailure = true;
      findings.push(
        Object.freeze({
          changeId,
          level,
          path: reportString(issue.path, `items[${itemIndex}].issues[${issueIndex}].path`),
          message: reportString(issue.message, `items[${itemIndex}].issues[${issueIndex}].message`),
        }),
      );
    }
    if (item.valid !== !hasStrictFailure) {
      invalidReport(`items[${itemIndex}].valid contradicts its strict issues`);
    }
    if (item.valid) passed += 1;
  }

  assertExactChangeIds(itemIds, expectedChangeIds, 'OpenSpec full report items');
  const failed = report.items.length - passed;
  assertSummary(report.summary, { items: report.items.length, passed, failed });
  return Object.freeze({
    findings: Object.freeze(findings),
    items: report.items.length,
    passed,
    failed,
  });
}

function assertSummary(summary, expected) {
  if (!isRecord(summary) || !isRecord(summary.totals) || !isRecord(summary.byType)) {
    invalidReport('summary is malformed');
  }
  assertSummaryCounts(summary.totals, expected, 'summary.totals');
  if (
    Object.keys(summary.byType).length !== 1 ||
    !Object.hasOwn(summary.byType, 'change') ||
    !isRecord(summary.byType.change)
  ) {
    invalidReport('summary.byType must contain only change');
  }
  assertSummaryCounts(summary.byType.change, expected, 'summary.byType.change');
}

function assertSummaryCounts(actual, expected, field) {
  for (const key of ['items', 'passed', 'failed']) {
    if (!Number.isSafeInteger(actual[key]) || actual[key] < 0 || actual[key] !== expected[key]) {
      invalidReport(`${field}.${key} is inconsistent with full items`);
    }
  }
  if (actual.passed + actual.failed !== actual.items) {
    invalidReport(`${field} totals do not add up`);
  }
}

function assertExactChangeIds(actualValue, expectedValue, source) {
  if (!Array.isArray(actualValue) || !Array.isArray(expectedValue)) {
    throw new OpenSpecStrictBaselineError(
      'OPENSPEC_CHANGE_SET_MISMATCH',
      `${source} and the code-owned baseline must both be arrays.`,
    );
  }
  const actual = normalizedChangeIdSet(actualValue, source);
  const expected = normalizedChangeIdSet(expectedValue, 'code-owned baseline changeIds');
  if (
    actual.length !== expected.length ||
    actual.some((changeId, index) => changeId !== expected[index])
  ) {
    const actualSet = new Set(actual);
    const expectedSet = new Set(expected);
    const missing = expected.filter((id) => !actualSet.has(id));
    const unexpected = actual.filter((id) => !expectedSet.has(id));
    throw new OpenSpecStrictBaselineError(
      'OPENSPEC_CHANGE_SET_MISMATCH',
      `${source} does not match the code-owned baseline; missing=${JSON.stringify(missing)}, unexpected=${JSON.stringify(unexpected)}.`,
    );
  }
}

function normalizedChangeIdSet(value, field) {
  const seen = new Set();
  const normalized = value.map((id, index) => {
    if (typeof id !== 'string' || !SAFE_CHANGE_ID_PATTERN.test(id)) {
      throw new OpenSpecStrictBaselineError(
        'OPENSPEC_CHANGE_SET_MISMATCH',
        `${field}[${index}] is not a safe change id.`,
      );
    }
    if (seen.has(id)) {
      throw new OpenSpecStrictBaselineError(
        'OPENSPEC_CHANGE_SET_MISMATCH',
        `${field} contains duplicate change id ${id}.`,
      );
    }
    seen.add(id);
    return id;
  });
  return normalized.sort();
}

async function readSafeSpecFile(changesRoot, canonicalChangesRoot, warning) {
  const segments = [warning.changeId, 'specs', ...warning.path.split('/')];
  let candidate = changesRoot;
  for (const [index, segment] of segments.entries()) {
    candidate = join(candidate, segment);
    let stat;
    try {
      stat = await lstat(candidate);
    } catch {
      throw new OpenSpecStrictBaselineError(
        'OPENSPEC_BASELINE_SPEC_INVALID',
        `Baseline spec does not exist: ${warning.changeId}/${warning.path}.`,
      );
    }
    const isLast = index === segments.length - 1;
    if (stat.isSymbolicLink() || (isLast ? !stat.isFile() : !stat.isDirectory())) {
      throw new OpenSpecStrictBaselineError(
        'OPENSPEC_BASELINE_SPEC_INVALID',
        `Baseline spec path is not a regular in-tree file: ${warning.changeId}/${warning.path}.`,
      );
    }
  }

  const canonicalCandidate = await realpath(candidate);
  if (!canonicalCandidate.startsWith(`${canonicalChangesRoot}${sep}`)) {
    throw new OpenSpecStrictBaselineError(
      'OPENSPEC_BASELINE_SPEC_INVALID',
      `Baseline spec escapes openspec/changes: ${warning.changeId}/${warning.path}.`,
    );
  }
  return readFile(canonicalCandidate);
}

async function listCurrentChangeIds(changesRoot) {
  const entries = await readdir(changesRoot, { withFileTypes: true });
  return entries
    .filter(
      (entry) => entry.isDirectory() && entry.name !== 'archive' && !entry.name.startsWith('.'),
    )
    .map((entry) => {
      if (!SAFE_CHANGE_ID_PATTERN.test(entry.name)) {
        throw new OpenSpecStrictBaselineError(
          'OPENSPEC_CHANGE_SET_MISMATCH',
          `Filesystem contains an unsafe current change id: ${entry.name}.`,
        );
      }
      return entry.name;
    })
    .sort();
}

async function assertPinnedOpenSpecInstallation() {
  const packageJson = parseJson(
    await readFile(OPEN_SPEC_PACKAGE_JSON_PATH, 'utf8'),
    'OPENSPEC_INSTALLATION_INVALID',
  );
  if (
    !isRecord(packageJson) ||
    packageJson.name !== '@fission-ai/openspec' ||
    packageJson.version !== EXPECTED_OPEN_SPEC_VERSION ||
    packageJson.bin?.openspec !== './bin/openspec.js'
  ) {
    throw new OpenSpecStrictBaselineError(
      'OPENSPEC_VERSION_MISMATCH',
      `OpenSpec must be installed from the pinned package at version ${EXPECTED_OPEN_SPEC_VERSION}.`,
    );
  }
  const [canonicalPackageRoot, canonicalCli, cliStat] = await Promise.all([
    realpath(OPEN_SPEC_PACKAGE_ROOT),
    realpath(OPEN_SPEC_CLI_PATH),
    lstat(OPEN_SPEC_CLI_PATH),
  ]);
  if (
    cliStat.isSymbolicLink() ||
    !cliStat.isFile() ||
    !canonicalCli.startsWith(`${canonicalPackageRoot}${sep}`)
  ) {
    throw new OpenSpecStrictBaselineError(
      'OPENSPEC_INSTALLATION_INVALID',
      'OpenSpec CLI must be the regular file inside the pinned repository package.',
    );
  }
}

function runOpenSpec(cwd) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [OPEN_SPEC_CLI_PATH, ...OPEN_SPEC_ARGUMENTS], {
      cwd,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => void (stdout += chunk));
    child.stderr.on('data', (chunk) => void (stderr += chunk));
    child.once('error', reject);
    child.once('close', (exitCode, signal) => {
      if (signal !== null) {
        reject(
          new OpenSpecStrictBaselineError(
            'OPENSPEC_PROCESS_INTERRUPTED',
            `OpenSpec validation was interrupted by ${signal}.`,
          ),
        );
        return;
      }
      resolvePromise({ exitCode, stdout, stderr });
    });
  });
}

function baselineChangeId(value, field) {
  const changeId = exactNonEmptyString(value, field);
  if (!SAFE_CHANGE_ID_PATTERN.test(changeId)) {
    invalidBaseline(`${field} must be a safe lowercase change id without traversal`);
  }
  return changeId;
}

function baselineSpecPath(value, field) {
  const path = exactNonEmptyString(value, field);
  const segments = path.split('/');
  if (
    isAbsolute(path) ||
    path.includes('\\') ||
    segments.some((segment) => !SAFE_SPEC_SEGMENT_PATTERN.test(segment))
  ) {
    invalidBaseline(`${field} must be a safe relative POSIX spec path without traversal`);
  }
  return path;
}

function exactNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    invalidBaseline(`${field} must be a non-empty, exactly trimmed string`);
  }
  return value;
}

function reportString(value, field) {
  if (typeof value !== 'string' || value.length === 0) {
    invalidReport(`${field} must be a non-empty string`);
  }
  return value;
}

function assertOnlyKeys(value, allowedKeys, field) {
  const allowed = new Set(allowedKeys);
  const unexpected = Object.keys(value).filter((key) => !allowed.has(key));
  if (unexpected.length > 0)
    invalidBaseline(`${field} has unexpected keys ${unexpected.join(', ')}`);
}

function invalidBaseline(message) {
  throw new OpenSpecStrictBaselineError(
    'OPENSPEC_BASELINE_INVALID',
    `Invalid OpenSpec warning baseline: ${message}.`,
  );
}

function invalidReport(message) {
  throw new OpenSpecStrictBaselineError(
    'OPENSPEC_REPORT_INVALID',
    `Invalid OpenSpec full report: ${message}.`,
  );
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLongRequirementWarning(message) {
  return LONG_REQUIREMENT_WARNING_PATTERN.test(message);
}

async function readBaseline(path) {
  let source;
  try {
    source = await readFile(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new OpenSpecStrictBaselineError(
        'OPENSPEC_BASELINE_MISSING',
        `OpenSpec warning baseline is missing at ${path}.`,
      );
    }
    throw error;
  }
  return parseJson(source, 'OPENSPEC_BASELINE_INVALID');
}

function parseJson(source, code) {
  try {
    return JSON.parse(source);
  } catch {
    throw new OpenSpecStrictBaselineError(code, `${code}: expected valid JSON.`);
  }
}

function renderFailure(result, commandResult) {
  const lines = ['OpenSpec strict gate failed.'];
  appendFindings(lines, 'ERROR', result.errors);
  appendFindings(lines, 'unexpected WARNING', result.unexpectedWarnings);
  appendFindings(lines, 'unsupported level', result.unsupportedLevels);
  appendFindings(lines, 'stale baseline entry', result.staleBaselineWarnings);
  const expectedExitCode = result.counts.failedItems > 0 ? 1 : 0;
  if (commandResult.exitCode !== expectedExitCode) {
    lines.push(
      `- openspec exited with code ${String(commandResult.exitCode)}; expected ${expectedExitCode}`,
    );
  }
  if (commandResult.stderr.trim().length > 0) {
    lines.push(`- openspec stderr: ${commandResult.stderr.trim()}`);
  }
  return `${lines.join('\n')}\n`;
}

function appendFindings(lines, label, findings) {
  for (const finding of findings) {
    lines.push(`- ${label}: ${finding.changeId} :: ${finding.path} :: ${finding.message}`);
  }
}

async function main() {
  try {
    process.exitCode = await runOpenSpecStrictBaselineGate();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Unknown OpenSpec validation failure.'}\n`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main();
}
