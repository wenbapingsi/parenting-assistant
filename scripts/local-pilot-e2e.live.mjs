import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';

import {
  LOCAL_PILOT_BUNDLE_ENTRIES,
  LOCAL_PILOT_PROOF_BASENAMES,
  LOCAL_PILOT_RECOVERY_SECRET_FILES,
  LOCAL_PILOT_SECRET_FILES,
  localPilotCompleteMarker,
  parseLocalPilotInitializationReceipt,
  LOCAL_PILOT_RECEIPT_BYTES,
} from '../infra/local-pilot/bundle-contract.mjs';
import {
  LOCAL_PILOT_STATIC_VOLUME_LABELS,
  LOCAL_PILOT_VOLUME_MARKER,
  LOCAL_PILOT_VOLUME_NAME,
  LOCAL_PILOT_VOLUME_NONCE_LABEL,
  localPilotVolumeMarker,
  parseLocalPilotVolumeMarker,
} from '../infra/local-pilot/volume-contract.mjs';
import { expectedPilotErrorBody } from './local-pilot-error-response.mjs';

const PROJECT_NAME = 'parenting-assistant-local-pilot-v1';
const NETWORK_NAMES = Object.freeze([
  'parenting-assistant-local-pilot-data-v1',
  'parenting-assistant-local-pilot-app-ingress-v1',
  'parenting-assistant-local-pilot-frontend-v1',
]);
const SERVICE_NAMES = Object.freeze(['pilot-api', 'pilot-ingress', 'postgresql']);
const COMPOSE_FILE = 'infra/compose/docker-compose.local-pilot.yml';
const RUNTIME_IMAGE = 'parenting-assistant-local-pilot:synthetic-v1';
const INGRESS_IMAGE = 'parenting-assistant-local-pilot-ingress:synthetic-v1';
const POSTGRESQL_IMAGE =
  'pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21';
const PILOT_API_CONTAINER_NAME = 'parenting-assistant-local-pilot-v1-pilot-api-1';
const SERVICE_IMAGES = Object.freeze({
  'pilot-api': RUNTIME_IMAGE,
  'pilot-ingress': INGRESS_IMAGE,
  postgresql: POSTGRESQL_IMAGE,
});
const E2E_ACK = 'CREATE_RUN_AND_DESTROY_SYNTHETIC_PILOT';
const RECOVERY_ACK = 'DESTROY_EXACT_FAILED_SYNTHETIC_PILOT_EVIDENCE';
const RECOVERY_COMMAND = 'recover';
const BOOTSTRAP_ACK = 'CREATE_FRESH_SYNTHETIC_PILOT';
const REPOSITORY_ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const FIXTURE = '这是固定公开合成语料，仅用于本地 HTTPS 试点验证。';
const NON_FIXTURE = '这是固定公开拒绝语料，仅用于验证非白名单输入。';
const FIXED_REPLY = '这条文字已仅保存在本地。当前试点未接入生成模型，暂不提供普通内容回答。';
const HUSBAND_ID = '00000000-0000-7000-8000-000000000042';
const WIFE_ID = '00000000-0000-7000-8000-000000000043';
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000041';
const IDEMPOTENCY_KEY = Buffer.alloc(32, 77).toString('base64url');
const REJECTED_IDEMPOTENCY_KEY = Buffer.alloc(32, 78).toString('base64url');
const DELETION_IDEMPOTENCY_KEY = Buffer.alloc(32, 79).toString('base64url');
const DELETION_CONFLICT_KEY = Buffer.alloc(32, 80).toString('base64url');
const ERROR_400 = expectedPilotErrorBody('invalid_request', 'Request rejected');
const ERROR_401 = expectedPilotErrorBody('unauthenticated', 'Authentication required');
const ERROR_403 = expectedPilotErrorBody('forbidden', 'Request forbidden');
const ERROR_404 = expectedPilotErrorBody('not_found', 'Resource not found');
const ERROR_409 = expectedPilotErrorBody('conflict', 'Request conflicts');
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

let targetIntent;
let bundleIdentity;
let volumeIdentity;
let upAttempted = false;
let stackStopped = false;
let succeeded = false;
let cleanupFailed = false;
let failureCode = 'LOCAL_PILOT_E2E_FAILED';
const artifactBuffers = [];
const sensitiveBuffers = [];

process.once('uncaughtException', redactFailure);
process.once('unhandledRejection', redactFailure);

if (process.argv[2] === RECOVERY_COMMAND) {
  let recovered = false;
  try {
    recoverFailedRun();
    recovered = true;
  } catch {
    // Recovery has its own fixed failure surface and never falls through to
    // the normal E2E failure cleanup path.
  } finally {
    for (const value of sensitiveBuffers) value.fill(0);
    for (const value of artifactBuffers) value.fill(0);
  }
  if (!recovered) {
    process.stderr.write('LOCAL_PILOT_E2E_RECOVERY_FAILED\n');
    process.exit(1);
  }
  process.stdout.write('LOCAL_PILOT_E2E_RECOVERY_OK\n');
  process.exit(0);
}

try {
  assertAcknowledgements();
  targetIntent = validateTargetIntent(process.env['PA_LOCAL_PILOT_BUNDLE_TARGET']);
  await assertPortAvailable();
  assertFixedResourcesAbsent();

  runControl('bootstrap', bootstrapEnvironment());
  bundleIdentity = recordBundleIdentity(targetIntent);
  assertReceiptRunway(bundleIdentity, 120_000);
  volumeIdentity = recordVolumeIdentity(bundleIdentity.receipt);

  const runtimeSecretRoot = join(bundleIdentity.root, 'runtime-secrets');
  const runtimeEnvironment = Object.freeze({
    ...process.env,
    PA_LOCAL_PILOT_SECRET_SOURCE_ROOT: runtimeSecretRoot,
  });
  upAttempted = true;
  runControl('up', runtimeEnvironment);
  runControl('topology-audit', runtimeEnvironment, 'LOCAL_PILOT_TOPOLOGY_OK\n');
  assertReceiptRunway(bundleIdentity, 120_000);

  const certificate = retainSensitive(
    readExactBundleFile(join(runtimeSecretRoot, 'tls-certificate.pem'), 131_072),
  );
  await assertTlsReadiness(certificate);
  await assertTls12Rejected(certificate);

  const rejectedBody = Buffer.from(JSON.stringify({ text: NON_FIXTURE }));
  let rejectedResponse;
  try {
    rejectedResponse = await httpsExchange(certificate, 'POST', '/pilot/v1/private-turns', {
      body: rejectedBody,
      idempotencyKey: REJECTED_IDEMPOTENCY_KEY,
    });
    assertExactResponse(rejectedResponse, 400, ERROR_400);
  } finally {
    rejectedBody.fill(0);
    rejectedResponse?.body.fill(0);
  }
  runDatabaseAudit([], runtimeEnvironment);

  const husband = await consumeOneProof(
    bundleIdentity,
    certificate,
    join(bundleIdentity.root, 'one-time-proofs', 'husband.proof'),
  );
  const wife = await consumeOneProof(
    bundleIdentity,
    certificate,
    join(bundleIdentity.root, 'one-time-proofs', 'wife.proof'),
  );
  if (
    husband.proofSha256 === wife.proofSha256 ||
    husband.cookiePair === wife.cookiePair ||
    husband.sessionToken === wife.sessionToken ||
    husband.csrf === wife.csrf
  ) {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }

  const husbandCreated = await postFixture(certificate, husband, IDEMPOTENCY_KEY);
  const husbandReplayed = await postFixture(certificate, husband, IDEMPOTENCY_KEY);
  if (
    husbandCreated.status !== 201 ||
    husbandCreated.replayed !== false ||
    husbandReplayed.status !== 200 ||
    husbandReplayed.replayed !== true ||
    husbandCreated.requestId !== husbandReplayed.requestId ||
    husbandCreated.createdAt !== husbandReplayed.createdAt
  ) {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }
  const wifeCreated = await postFixture(certificate, wife, IDEMPOTENCY_KEY);
  if (
    wifeCreated.status !== 201 ||
    wifeCreated.replayed !== false ||
    wifeCreated.requestId === husbandCreated.requestId
  ) {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }

  await assertOwnAndCrossPull(
    certificate,
    husband,
    wife,
    husbandCreated.requestId,
    husbandCreated.createdAt,
  );
  await assertOwnAndCrossPull(
    certificate,
    wife,
    husband,
    wifeCreated.requestId,
    wifeCreated.createdAt,
  );
  runDatabaseAudit(
    [
      { memberId: HUSBAND_ID, requestId: husbandCreated.requestId },
      { memberId: WIFE_ID, requestId: wifeCreated.requestId },
    ],
    runtimeEnvironment,
  );

  runControl('network-audit', runtimeEnvironment);
  runControl('topology-audit', runtimeEnvironment, 'LOCAL_PILOT_TOPOLOGY_OK\n');
  const deletionReceipt = await assertDeletionStopUse(certificate, husband, wife);
  restartExactPilotApiContainer();
  await assertTlsReadinessAfterRestart(certificate);
  await assertUnusedProofRejectedAfterDeletion(
    bundleIdentity,
    certificate,
    join(bundleIdentity.root, 'one-time-proofs', 'husband-unused.proof'),
  );
  await assertDeletionDurableReplay(
    certificate,
    husband,
    wife,
    deletionReceipt,
    husbandCreated.requestId,
    wifeCreated.requestId,
  );
  runDatabaseAudit([], runtimeEnvironment);
  runControl('topology-audit', runtimeEnvironment, 'LOCAL_PILOT_TOPOLOGY_OK\n');
  collectRuntimeArtifacts(runtimeEnvironment);
  assertNoSensitiveArtifacts(
    bundleIdentity,
    [husband, wife],
    [
      IDEMPOTENCY_KEY,
      REJECTED_IDEMPOTENCY_KEY,
      DELETION_IDEMPOTENCY_KEY,
      DELETION_CONFLICT_KEY,
      husbandCreated.requestId,
      wifeCreated.requestId,
    ],
    deletionReceipt,
  );

  runControl('down', runtimeEnvironment);
  assertStackAbsent();
  stackStopped = true;
  assertNoSensitiveArtifacts(
    bundleIdentity,
    [husband, wife],
    [
      IDEMPOTENCY_KEY,
      REJECTED_IDEMPOTENCY_KEY,
      DELETION_IDEMPOTENCY_KEY,
      DELETION_CONFLICT_KEY,
      husbandCreated.requestId,
      wifeCreated.requestId,
    ],
    deletionReceipt,
  );
  cleanupExactVolume();
  cleanupExactBundle();
  succeeded = true;
} catch (error) {
  failureCode = isFixedFailure(error) ? error.message : 'LOCAL_PILOT_E2E_FAILED';
} finally {
  try {
    if (!succeeded) cleanupAfterFailure();
  } catch {
    cleanupFailed = true;
  } finally {
    for (const value of sensitiveBuffers) value.fill(0);
    for (const value of artifactBuffers) value.fill(0);
  }
}

if (!succeeded || cleanupFailed) {
  fail(cleanupFailed ? 'LOCAL_PILOT_E2E_CLEANUP_FAILED' : failureCode);
}
process.stdout.write('LOCAL_PILOT_E2E_OK\n');

function assertAcknowledgements() {
  if (
    process.argv.length !== 2 ||
    process.env['PA_LOCAL_PILOT_SYNTHETIC_ACK'] !== 'SYNTHETIC_ONLY' ||
    process.env['PA_LOCAL_PILOT_BOOTSTRAP_ACK'] !== BOOTSTRAP_ACK ||
    process.env['PA_LOCAL_PILOT_E2E_ACK'] !== E2E_ACK ||
    process.env['PA_LOCAL_PILOT_E2E_RECOVERY_ACK'] !== undefined ||
    ![undefined, 'false'].includes(process.env['PA_LOCAL_REAL_TEXT_PILOT']) ||
    ['NODE_OPTIONS', 'NODE_PATH', 'NODE_DEBUG'].some((name) => process.env[name] !== undefined)
  ) {
    fail('LOCAL_PILOT_E2E_ACK_REQUIRED');
  }
}

function assertRecoveryAcknowledgements() {
  if (
    process.argv.length !== 3 ||
    process.argv[2] !== RECOVERY_COMMAND ||
    process.env['PA_LOCAL_PILOT_SYNTHETIC_ACK'] !== 'SYNTHETIC_ONLY' ||
    process.env['PA_LOCAL_PILOT_E2E_RECOVERY_ACK'] !== RECOVERY_ACK ||
    process.env['PA_LOCAL_PILOT_E2E_ACK'] !== undefined ||
    process.env['PA_LOCAL_PILOT_BOOTSTRAP_ACK'] !== undefined ||
    process.env['PA_LOCAL_PILOT_SECRET_SOURCE_ROOT'] !== undefined ||
    ![undefined, 'false'].includes(process.env['PA_LOCAL_REAL_TEXT_PILOT']) ||
    ['NODE_OPTIONS', 'NODE_PATH', 'NODE_DEBUG'].some((name) => process.env[name] !== undefined)
  ) {
    fail('LOCAL_PILOT_E2E_RECOVERY_ACK_REQUIRED');
  }
}

function recoverFailedRun() {
  assertRecoveryAcknowledgements();
  targetIntent = validateExistingTargetIntent(process.env['PA_LOCAL_PILOT_BUNDLE_TARGET']);
  assertStackAbsent();
  stackStopped = true;
  bundleIdentity = recordBundleIdentity(targetIntent);
  volumeIdentity = recordVolumeIdentity(bundleIdentity.receipt);
  cleanupExactVolume();
  if (!waitForFixedVolumeAbsence()) fail('LOCAL_PILOT_E2E_RECOVERY_FAILED');
  assertStackAbsent();
  cleanupExactBundle();
  if (!waitForTargetAbsence()) fail('LOCAL_PILOT_E2E_RECOVERY_FAILED');
}

function validateTargetIntent(value) {
  const intent = validateTargetParentIntent(value);
  try {
    lstatSync(intent.root);
    fail('LOCAL_PILOT_E2E_TARGET_INVALID');
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    if (error?.code !== 'ENOENT') fail('LOCAL_PILOT_E2E_TARGET_INVALID');
  }
  return intent;
}

function validateExistingTargetIntent(value) {
  const intent = validateTargetParentIntent(value);
  const rootStats = lstatSync(intent.root, { bigint: true });
  assertDirectoryStats(rootStats, intent.uid, intent.gid, 0o700n);
  if (realpathSync(intent.root) !== intent.root) fail('LOCAL_PILOT_E2E_TARGET_INVALID');
  const repositoryRelative = relative(REPOSITORY_ROOT, intent.root);
  if (
    repositoryRelative === '' ||
    (!isAbsolute(repositoryRelative) &&
      repositoryRelative !== '..' &&
      !repositoryRelative.startsWith(`..${sep}`))
  ) {
    fail('LOCAL_PILOT_E2E_TARGET_INVALID');
  }
  return intent;
}

function validateTargetParentIntent(value) {
  if (
    typeof value !== 'string' ||
    !isAbsolute(value) ||
    normalize(value) !== value ||
    value.endsWith(sep) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(basename(value))
  ) {
    fail('LOCAL_PILOT_E2E_TARGET_INVALID');
  }
  const parent = dirname(value);
  const stats = lstatSync(parent, { bigint: true });
  const uid = process.geteuid?.();
  const gid = process.getegid?.();
  if (
    !Number.isInteger(uid) ||
    !Number.isInteger(gid) ||
    uid === 0 ||
    gid === 0 ||
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== 0o700n ||
    realpathSync(parent) !== parent
  ) {
    fail('LOCAL_PILOT_E2E_TARGET_INVALID');
  }
  return Object.freeze({
    root: value,
    parent,
    parentDev: stats.dev,
    parentIno: stats.ino,
    uid: stats.uid,
    gid: stats.gid,
  });
}

async function assertPortAvailable() {
  const server = createServer();
  try {
    await new Promise((resolvePromise, rejectPromise) => {
      server.once('error', rejectPromise);
      server.listen({ host: '127.0.0.1', port: 3443, exclusive: true }, resolvePromise);
    });
  } catch {
    fail('LOCAL_PILOT_E2E_PORT_IN_USE');
  } finally {
    if (server.listening) {
      await new Promise((resolvePromise, rejectPromise) =>
        server.close((error) => (error === undefined ? resolvePromise() : rejectPromise(error))),
      );
    }
  }
}

function bootstrapEnvironment() {
  return Object.freeze({
    ...process.env,
    PA_LOCAL_PILOT_BOOTSTRAP_ACK: BOOTSTRAP_ACK,
    PA_LOCAL_PILOT_BUNDLE_TARGET: targetIntent.root,
  });
}

function runControl(command, environment, exactStdout) {
  const result = spawnSync('node', ['scripts/local-pilot.mjs', command], {
    cwd: process.cwd(),
    env: environment,
    encoding: null,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1_024 * 1_024,
  });
  retainArtifact(result.stdout);
  retainArtifact(result.stderr);
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    !Buffer.isBuffer(result.stdout) ||
    !Buffer.isBuffer(result.stderr) ||
    (exactStdout !== undefined && result.stdout.toString('utf8') !== exactStdout)
  ) {
    fail('LOCAL_PILOT_E2E_CONTROL_FAILED');
  }
}

function assertFixedResourcesAbsent() {
  const queries = [
    ['volume', 'ls', '--quiet', '--filter', `name=^${LOCAL_PILOT_VOLUME_NAME}$`],
    ...NETWORK_NAMES.map((networkName) => [
      'network',
      'ls',
      '--quiet',
      '--no-trunc',
      '--filter',
      `name=^${networkName}$`,
    ]),
    [
      'container',
      'ls',
      '--all',
      '--no-trunc',
      '--quiet',
      '--filter',
      `label=com.docker.compose.project=${PROJECT_NAME}`,
    ],
  ];
  for (const query of queries) {
    if (capturedDocker(query).trim() !== '') fail('LOCAL_PILOT_E2E_RESOURCES_EXIST');
  }
  for (const service of SERVICE_NAMES) {
    const name = `${PROJECT_NAME}-${service}-1`;
    if (
      capturedDocker([
        'container',
        'ls',
        '--all',
        '--no-trunc',
        '--quiet',
        '--filter',
        `name=^/${name}$`,
      ]).trim() !== ''
    ) {
      fail('LOCAL_PILOT_E2E_RESOURCES_EXIST');
    }
  }
}

function recordBundleIdentity(intent) {
  const rootStats = lstatSync(intent.root, { bigint: true });
  assertDirectoryStats(rootStats, intent.uid, intent.gid, 0o700n);
  assertParentIdentity(intent);
  if (realpathSync(intent.root) !== intent.root) fail('LOCAL_PILOT_E2E_BUNDLE_INVALID');
  const paths = expectedBundlePaths(intent.root);
  const identities = [];
  for (const entry of paths) {
    const stats = lstatSync(entry.path, { bigint: true });
    if (entry.kind === 'directory') assertDirectoryStats(stats, intent.uid, intent.gid, 0o700n);
    else assertFileStats(stats, intent.uid, intent.gid, 0o400n, entry.maxBytes);
    identities.push(Object.freeze({ ...entry, dev: stats.dev, ino: stats.ino }));
  }
  const receiptBytes = readExactBundleFile(
    join(intent.root, 'receipt.json'),
    LOCAL_PILOT_RECEIPT_BYTES,
  );
  const completeBytes = readExactBundleFile(join(intent.root, 'COMPLETE'), 512);
  try {
    const receipt = parseLocalPilotInitializationReceipt(receiptBytes.toString('utf8'));
    if (
      createHash('sha256').update(receiptBytes).digest('hex') !== receipt.receiptSha256 ||
      completeBytes.toString('utf8') !==
        localPilotCompleteMarker(
          receipt.initializerImageId,
          receipt.initializationNonce,
          receipt.receiptSha256,
        )
    ) {
      fail('LOCAL_PILOT_E2E_BUNDLE_INVALID');
    }
    return Object.freeze({
      root: intent.root,
      parent: intent.parent,
      parentDev: intent.parentDev,
      parentIno: intent.parentIno,
      uid: intent.uid,
      gid: intent.gid,
      dev: rootStats.dev,
      ino: rootStats.ino,
      identities: Object.freeze(identities),
      receipt,
    });
  } finally {
    receiptBytes.fill(0);
    completeBytes.fill(0);
  }
}

function expectedBundlePaths(root) {
  return [
    { path: join(root, 'one-time-proofs'), kind: 'directory' },
    { path: join(root, 'recovery-secrets'), kind: 'directory' },
    { path: join(root, 'runtime-secrets'), kind: 'directory' },
    { path: join(root, 'COMPLETE'), kind: 'file', maxBytes: 512 },
    { path: join(root, 'receipt.json'), kind: 'file', maxBytes: LOCAL_PILOT_RECEIPT_BYTES },
    ...LOCAL_PILOT_PROOF_BASENAMES.map((name) => ({
      path: join(root, 'one-time-proofs', name),
      kind: 'file',
      maxBytes: 2_048,
    })),
    ...LOCAL_PILOT_SECRET_FILES.map((file) => ({
      path: join(root, 'runtime-secrets', file.basename),
      kind: 'file',
      maxBytes: file.maxBytes,
    })),
    ...LOCAL_PILOT_RECOVERY_SECRET_FILES.map((file) => ({
      path: join(root, 'recovery-secrets', file.basename),
      kind: 'file',
      maxBytes: file.maxBytes,
    })),
  ];
}

function assertReceiptRunway(identity, runwayMs) {
  const bytes = readExactBundleFile(join(identity.root, 'receipt.json'), LOCAL_PILOT_RECEIPT_BYTES);
  try {
    const receipt = parseLocalPilotInitializationReceipt(bytes.toString('utf8'));
    if (
      receipt.initializerImageId !== identity.receipt.initializerImageId ||
      receipt.initializationNonce !== identity.receipt.initializationNonce ||
      receipt.receiptSha256 !== identity.receipt.receiptSha256 ||
      Date.parse(receipt.husbandExpiresAt) < Date.now() + runwayMs ||
      Date.parse(receipt.husbandUnusedExpiresAt) < Date.now() + runwayMs ||
      Date.parse(receipt.wifeExpiresAt) < Date.now() + runwayMs
    ) {
      fail('LOCAL_PILOT_E2E_PROOF_EXPIRED');
    }
  } finally {
    bytes.fill(0);
  }
}

function recordVolumeIdentity(receipt) {
  const inspected = parseDockerJson(capturedDocker(['volume', 'inspect', LOCAL_PILOT_VOLUME_NAME]));
  const volume = inspected?.[0];
  assertVolumeShape(volume, receipt);
  return Object.freeze({
    createdAt: volume['CreatedAt'],
    mountpoint: volume['Mountpoint'],
    receipt,
  });
}

function assertVolumeShape(volume, receipt) {
  const labels = volume?.['Labels'];
  const expectedLabelNames = [
    ...Object.keys(LOCAL_PILOT_STATIC_VOLUME_LABELS),
    LOCAL_PILOT_VOLUME_NONCE_LABEL,
  ].sort();
  if (
    typeof volume !== 'object' ||
    volume === null ||
    volume['Name'] !== LOCAL_PILOT_VOLUME_NAME ||
    volume['Driver'] !== 'local' ||
    volume['Scope'] !== 'local' ||
    !isEmptyRecord(volume['Options']) ||
    typeof volume['CreatedAt'] !== 'string' ||
    typeof volume['Mountpoint'] !== 'string' ||
    !isAbsolute(volume['Mountpoint']) ||
    typeof labels !== 'object' ||
    labels === null ||
    Object.keys(labels).sort().join('\n') !== expectedLabelNames.join('\n') ||
    labels[LOCAL_PILOT_VOLUME_NONCE_LABEL] !== receipt.initializationNonce ||
    Object.entries(LOCAL_PILOT_STATIC_VOLUME_LABELS).some(([name, value]) => labels[name] !== value)
  ) {
    fail('LOCAL_PILOT_E2E_VOLUME_INVALID');
  }
}

function readExactBundleFile(path, maxBytes) {
  let descriptor;
  let bytes;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = fstatSync(descriptor, { bigint: true });
    assertFileStats(before, BigInt(process.geteuid()), BigInt(process.getegid()), 0o400n, maxBytes);
    bytes = readFileSync(descriptor);
    const after = fstatSync(descriptor, { bigint: true });
    assertFileStats(after, before.uid, before.gid, 0o400n, maxBytes);
    const pathStats = lstatSync(path, { bigint: true });
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.dev !== pathStats.dev ||
      before.ino !== pathStats.ino ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      bytes.byteLength !== Number(before.size) ||
      realpathSync(path) !== path
    ) {
      fail('LOCAL_PILOT_E2E_BUNDLE_INVALID');
    }
    return bytes;
  } catch (error) {
    bytes?.fill(0);
    if (isFixedFailure(error)) throw error;
    fail('LOCAL_PILOT_E2E_BUNDLE_INVALID');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function assertDirectoryStats(stats, uid, gid, mode) {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.nlink < 1n ||
    stats.uid !== uid ||
    stats.gid !== gid ||
    (stats.mode & 0o7777n) !== mode
  ) {
    fail('LOCAL_PILOT_E2E_BUNDLE_INVALID');
  }
}

function assertFileStats(stats, uid, gid, mode, maxBytes) {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== uid ||
    stats.gid !== gid ||
    (stats.mode & 0o7777n) !== mode ||
    stats.size < 1n ||
    stats.size > BigInt(maxBytes)
  ) {
    fail('LOCAL_PILOT_E2E_BUNDLE_INVALID');
  }
}

async function assertTlsReadiness(certificate) {
  const response = await httpsExchange(certificate, 'GET', '/pilot/v1/synthetic-readiness');
  const expected = Buffer.from(
    '{"profile":"local-pilot-synthetic-https-v1","status":"synthetic_only","acceptsFamilyData":false}',
  );
  try {
    assertExactResponse(response, 200, expected);
  } finally {
    response.body.fill(0);
    expected.fill(0);
  }
}

async function assertTlsReadinessAfterRestart(certificate) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      await assertTlsReadiness(certificate);
      return;
    } catch {
      // The exact readiness response can be temporarily unavailable while the
      // restarted API process reconnects to its unchanged upstream services.
    }
    await delay(250);
  }
  fail('LOCAL_PILOT_E2E_RESTART_FAILED');
}

function restartExactPilotApiContainer() {
  const before = recordExactRestartSnapshot();
  const target = before['pilot-api'];
  if (target.name !== PILOT_API_CONTAINER_NAME) fail('LOCAL_PILOT_E2E_RESTART_FAILED');

  const result = spawnSync('docker', ['container', 'restart', '--timeout=10', target.id], {
    cwd: process.cwd(),
    env: process.env,
    encoding: null,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 256 * 1_024,
  });
  retainArtifact(result.stdout);
  retainArtifact(result.stderr);
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    !Buffer.isBuffer(result.stdout) ||
    !Buffer.isBuffer(result.stderr) ||
    result.stdout.toString('utf8') !== `${target.id}\n` ||
    result.stderr.byteLength !== 0
  ) {
    fail('LOCAL_PILOT_E2E_RESTART_FAILED');
  }

  const after = recordExactRestartSnapshot();
  for (const service of SERVICE_NAMES) {
    const previous = before[service];
    const current = after[service];
    if (
      current.id !== previous.id ||
      current.imageId !== previous.imageId ||
      current.configuredImage !== previous.configuredImage
    ) {
      fail('LOCAL_PILOT_E2E_RESTART_FAILED');
    }
    if (service === 'pilot-api') {
      if (current.startedAt === previous.startedAt) fail('LOCAL_PILOT_E2E_RESTART_FAILED');
    } else if (current.startedAt !== previous.startedAt || current.pid !== previous.pid) {
      fail('LOCAL_PILOT_E2E_RESTART_FAILED');
    }
  }
}

function recordExactRestartSnapshot() {
  const projectIds = exactProjectContainerIds();
  if (projectIds.length !== SERVICE_NAMES.length) fail('LOCAL_PILOT_E2E_RESTART_FAILED');

  const namedIds = [];
  for (const service of SERVICE_NAMES) {
    const expectedName = `${PROJECT_NAME}-${service}-1`;
    if (service === 'pilot-api' && expectedName !== PILOT_API_CONTAINER_NAME) {
      fail('LOCAL_PILOT_E2E_RESTART_FAILED');
    }
    const ids = exactNamedContainerIds(expectedName);
    if (ids.length !== 1) fail('LOCAL_PILOT_E2E_RESTART_FAILED');
    namedIds.push(ids[0]);
  }
  if (projectIds.toSorted().join('\n') !== namedIds.toSorted().join('\n')) {
    fail('LOCAL_PILOT_E2E_RESTART_FAILED');
  }

  const inspected = parseDockerJson(capturedDocker(['container', 'inspect', ...namedIds]));
  if (!Array.isArray(inspected) || inspected.length !== SERVICE_NAMES.length) {
    fail('LOCAL_PILOT_E2E_RESTART_FAILED');
  }
  const byId = new Map(inspected.map((container) => [container?.['Id'], container]));
  if (byId.size !== SERVICE_NAMES.length) fail('LOCAL_PILOT_E2E_RESTART_FAILED');

  const snapshot = {};
  for (const [index, service] of SERVICE_NAMES.entries()) {
    const id = namedIds[index];
    const name = `${PROJECT_NAME}-${service}-1`;
    const container = byId.get(id);
    const labels = container?.['Config']?.['Labels'];
    const state = container?.['State'];
    if (
      container?.['Id'] !== id ||
      container?.['Name'] !== `/${name}` ||
      !/^sha256:[a-f0-9]{64}$/u.test(container?.['Image'] ?? '') ||
      container?.['Config']?.['Image'] !== SERVICE_IMAGES[service] ||
      labels?.['com.docker.compose.project'] !== PROJECT_NAME ||
      labels?.['com.docker.compose.service'] !== service ||
      labels?.['com.docker.compose.container-number'] !== '1' ||
      state?.['Status'] !== 'running' ||
      state?.['Running'] !== true ||
      state?.['Paused'] !== false ||
      state?.['Restarting'] !== false ||
      state?.['Dead'] !== false ||
      !Number.isInteger(state?.['Pid']) ||
      state['Pid'] < 1 ||
      typeof state?.['StartedAt'] !== 'string' ||
      !Number.isFinite(Date.parse(state['StartedAt']))
    ) {
      fail('LOCAL_PILOT_E2E_RESTART_FAILED');
    }
    snapshot[service] = Object.freeze({
      id,
      name,
      imageId: container['Image'],
      configuredImage: container['Config']['Image'],
      pid: state['Pid'],
      startedAt: state['StartedAt'],
    });
  }
  return Object.freeze(snapshot);
}

async function assertTls12Rejected(certificate) {
  let rejected = false;
  try {
    const response = await httpsExchange(certificate, 'GET', '/pilot/v1/synthetic-readiness', {
      tlsVersion: 'TLSv1.2',
    });
    response.body.fill(0);
  } catch {
    rejected = true;
  }
  if (!rejected) fail('LOCAL_PILOT_E2E_HTTP_FAILED');
}

async function consumeOneProof(identity, certificate, proofPath) {
  assertReceiptRunway(identity, 120_000);
  const proof = retainSensitive(readExactBundleFile(proofPath, 2_048));
  if (!/^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u.test(proof.toString('ascii'))) {
    fail('LOCAL_PILOT_E2E_PROOF_INVALID');
  }
  assertReceiptRunway(identity, 120_000);
  const prefix = Buffer.from('{"proof":"');
  const suffix = Buffer.from('"}');
  const body = Buffer.concat([prefix, proof, suffix]);
  prefix.fill(0);
  suffix.fill(0);
  try {
    const response = await httpsExchange(certificate, 'POST', '/pilot/v1/auth/sessions', { body });
    let credentials;
    try {
      credentials = parseCredentials(response);
    } finally {
      response.body.fill(0);
    }
    assertReceiptRunway(identity, 60_000);
    const replay = await httpsExchange(certificate, 'POST', '/pilot/v1/auth/sessions', { body });
    try {
      assertExactResponse(replay, 401, ERROR_401);
      if (replay.headers['set-cookie'] !== undefined) fail('LOCAL_PILOT_E2E_HTTP_FAILED');
    } finally {
      replay.body.fill(0);
    }
    return Object.freeze({
      ...credentials,
      proofSha256: createHash('sha256').update(proof).digest('hex'),
    });
  } finally {
    body.fill(0);
  }
}

async function assertUnusedProofRejectedAfterDeletion(identity, certificate, proofPath) {
  assertReceiptRunway(identity, 60_000);
  const proof = readExactBundleFile(proofPath, 2_048);
  const prefix = Buffer.from('{"proof":"');
  const suffix = Buffer.from('"}');
  const body = Buffer.concat([prefix, proof, suffix]);
  prefix.fill(0);
  suffix.fill(0);
  let response;
  try {
    if (!/^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u.test(proof.toString('ascii'))) {
      fail('LOCAL_PILOT_E2E_PROOF_INVALID');
    }
    response = await httpsExchange(certificate, 'POST', '/pilot/v1/auth/sessions', { body });
    assertExactResponse(response, 401, ERROR_401);
    if (response.headers['set-cookie'] !== undefined) fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  } finally {
    proof.fill(0);
    body.fill(0);
    response?.body.fill(0);
  }
}

function parseCredentials(response) {
  if (response.status !== 201 || response.tlsProtocol !== 'TLSv1.3') {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }
  let parsed;
  try {
    parsed = JSON.parse(response.body.toString('utf8'));
  } catch {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Object.keys(parsed).join('\n') !== 'csrfToken\nexpiresAt' ||
    !/^[A-Za-z0-9_-]{43}$/u.test(parsed.csrfToken ?? '') ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(parsed.expiresAt ?? '') ||
    new Date(parsed.expiresAt).toISOString() !== parsed.expiresAt ||
    Date.parse(parsed.expiresAt) < Date.now() + 60_000 ||
    Date.parse(parsed.expiresAt) > Date.now() + 15 * 60_000
  ) {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }
  const setCookie = response.headers['set-cookie'];
  if (!Array.isArray(setCookie) || setCookie.length !== 1) fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  const suffix = `; Path=/; Expires=${new Date(parsed.expiresAt).toUTCString()}; HttpOnly; Secure; SameSite=Strict`;
  const rendered = setCookie[0];
  if (typeof rendered !== 'string' || !rendered.endsWith(suffix)) {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }
  const cookiePair = rendered.slice(0, -suffix.length);
  const token = cookiePair.startsWith('__Host-pa_pilot_session=')
    ? cookiePair.slice('__Host-pa_pilot_session='.length)
    : '';
  if (!/^pa1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u.test(token)) {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }
  return Object.freeze({ cookiePair, sessionToken: token, csrf: parsed.csrfToken });
}

async function postFixture(certificate, credentials, idempotencyKey) {
  const body = Buffer.from(JSON.stringify({ text: FIXTURE }));
  let response;
  try {
    response = await httpsExchange(certificate, 'POST', '/pilot/v1/private-turns', {
      body,
      cookie: credentials.cookiePair,
      csrf: credentials.csrf,
      idempotencyKey,
    });
    if (![200, 201].includes(response.status) || response.tlsProtocol !== 'TLSv1.3') {
      fail('LOCAL_PILOT_E2E_HTTP_FAILED');
    }
    const parsed = JSON.parse(response.body.toString('utf8'));
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Object.keys(parsed).join('\n') !== 'requestId\ncreatedAt\nreplayed' ||
      !UUID_V7.test(parsed.requestId ?? '') ||
      typeof parsed.createdAt !== 'string' ||
      new Date(parsed.createdAt).toISOString() !== parsed.createdAt ||
      typeof parsed.replayed !== 'boolean'
    ) {
      fail('LOCAL_PILOT_E2E_HTTP_FAILED');
    }
    return Object.freeze({ status: response.status, ...parsed });
  } finally {
    body.fill(0);
    response?.body.fill(0);
  }
}

async function assertOwnAndCrossPull(certificate, owner, other, requestId, createdAt) {
  const own = await httpsExchange(certificate, 'GET', `/pilot/v1/private-turns/${requestId}`, {
    cookie: owner.cookiePair,
  });
  try {
    if (own.status !== 200 || own.tlsProtocol !== 'TLSv1.3') fail('LOCAL_PILOT_E2E_HTTP_FAILED');
    const parsed = JSON.parse(own.body.toString('utf8'));
    if (
      Object.keys(parsed).join('\n') !== 'requestId\nrequest\nreply\ncreatedAt' ||
      parsed.requestId !== requestId ||
      parsed.request !== FIXTURE ||
      parsed.reply !== FIXED_REPLY ||
      parsed.createdAt !== createdAt
    ) {
      fail('LOCAL_PILOT_E2E_HTTP_FAILED');
    }
  } finally {
    own.body.fill(0);
  }
  const cross = await httpsExchange(certificate, 'GET', `/pilot/v1/private-turns/${requestId}`, {
    cookie: other.cookiePair,
  });
  try {
    assertExactResponse(cross, 404, ERROR_404);
  } finally {
    cross.body.fill(0);
  }
}

async function assertDeletionStopUse(certificate, husband, wife) {
  const confirmation = Buffer.from('{"confirmation":"DELETE_HOUSEHOLD"}');
  const wrongConfirmation = Buffer.from('{"confirmation":"WRONG"}');
  let wifeAttempt;
  let malformed;
  let stopped;
  let receipt;
  try {
    wifeAttempt = await httpsExchange(
      certificate,
      'POST',
      '/pilot/v1/household/deletion-requests',
      {
        body: confirmation,
        cookie: wife.cookiePair,
        csrf: wife.csrf,
        idempotencyKey: DELETION_IDEMPOTENCY_KEY,
      },
    );
    assertExactResponse(wifeAttempt, 403, ERROR_403);

    malformed = await httpsExchange(certificate, 'POST', '/pilot/v1/household/deletion-requests', {
      body: wrongConfirmation,
      cookie: husband.cookiePair,
      csrf: husband.csrf,
      idempotencyKey: DELETION_IDEMPOTENCY_KEY,
    });
    assertExactResponse(malformed, 400, ERROR_400);

    stopped = await httpsExchange(certificate, 'POST', '/pilot/v1/household/deletion-requests', {
      body: confirmation,
      cookie: husband.cookiePair,
      csrf: husband.csrf,
      idempotencyKey: DELETION_IDEMPOTENCY_KEY,
    });
    receipt = Object.freeze({ ...parseDeletionReceipt(stopped, 201, false) });
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    fail('LOCAL_PILOT_E2E_DELETION_FAILED');
  } finally {
    confirmation.fill(0);
    wrongConfirmation.fill(0);
    for (const response of [wifeAttempt, malformed, stopped]) response?.body.fill(0);
  }
  return receipt;
}

async function assertDeletionDurableReplay(
  certificate,
  husband,
  wife,
  receipt,
  husbandRequestId,
  wifeRequestId,
) {
  const confirmation = Buffer.from('{"confirmation":"DELETE_HOUSEHOLD"}');
  let replayed;
  let wifeDeletion;
  let conflict;
  let husbandWrite;
  let wifeWrite;
  let husbandRead;
  let wifeRead;
  try {
    if (
      typeof receipt !== 'object' ||
      receipt === null ||
      !Object.isFrozen(receipt) ||
      !UUID_V7.test(receipt.requestId ?? '') ||
      receipt.status !== 'stop_use_committed' ||
      receipt.stopUseEpoch !== 1 ||
      typeof receipt.stoppedAt !== 'string' ||
      new Date(receipt.stoppedAt).toISOString() !== receipt.stoppedAt ||
      receipt.replayed !== false
    ) {
      fail('LOCAL_PILOT_E2E_DELETION_FAILED');
    }

    replayed = await httpsExchange(certificate, 'POST', '/pilot/v1/household/deletion-requests', {
      body: confirmation,
      cookie: husband.cookiePair,
      csrf: husband.csrf,
      idempotencyKey: DELETION_IDEMPOTENCY_KEY,
    });
    const replayReceipt = parseDeletionReceipt(replayed, 200, true);
    if (
      replayReceipt.requestId !== receipt.requestId ||
      replayReceipt.status !== receipt.status ||
      replayReceipt.stopUseEpoch !== receipt.stopUseEpoch ||
      replayReceipt.stoppedAt !== receipt.stoppedAt
    ) {
      fail('LOCAL_PILOT_E2E_DELETION_FAILED');
    }

    wifeDeletion = await httpsExchange(
      certificate,
      'POST',
      '/pilot/v1/household/deletion-requests',
      {
        body: confirmation,
        cookie: wife.cookiePair,
        csrf: wife.csrf,
        idempotencyKey: DELETION_IDEMPOTENCY_KEY,
      },
    );
    assertExactResponse(wifeDeletion, 403, ERROR_403);

    conflict = await httpsExchange(certificate, 'POST', '/pilot/v1/household/deletion-requests', {
      body: confirmation,
      cookie: husband.cookiePair,
      csrf: husband.csrf,
      idempotencyKey: DELETION_CONFLICT_KEY,
    });
    assertExactResponse(conflict, 409, ERROR_409);

    const husbandBody = Buffer.from(JSON.stringify({ text: FIXTURE }));
    const wifeBody = Buffer.from(JSON.stringify({ text: FIXTURE }));
    try {
      husbandWrite = await httpsExchange(certificate, 'POST', '/pilot/v1/private-turns', {
        body: husbandBody,
        cookie: husband.cookiePair,
        csrf: husband.csrf,
        idempotencyKey: DELETION_CONFLICT_KEY,
      });
      wifeWrite = await httpsExchange(certificate, 'POST', '/pilot/v1/private-turns', {
        body: wifeBody,
        cookie: wife.cookiePair,
        csrf: wife.csrf,
        idempotencyKey: DELETION_CONFLICT_KEY,
      });
    } finally {
      husbandBody.fill(0);
      wifeBody.fill(0);
    }
    assertExactResponse(husbandWrite, 401, ERROR_401);
    assertExactResponse(wifeWrite, 401, ERROR_401);

    husbandRead = await httpsExchange(
      certificate,
      'GET',
      `/pilot/v1/private-turns/${husbandRequestId}`,
      { cookie: husband.cookiePair },
    );
    wifeRead = await httpsExchange(certificate, 'GET', `/pilot/v1/private-turns/${wifeRequestId}`, {
      cookie: wife.cookiePair,
    });
    assertExactResponse(husbandRead, 404, ERROR_404);
    assertExactResponse(wifeRead, 404, ERROR_404);
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    fail('LOCAL_PILOT_E2E_DELETION_FAILED');
  } finally {
    confirmation.fill(0);
    for (const response of [
      replayed,
      wifeDeletion,
      conflict,
      husbandWrite,
      wifeWrite,
      husbandRead,
      wifeRead,
    ]) {
      response?.body.fill(0);
    }
  }
}

function parseDeletionReceipt(response, expectedStatus, expectedReplay) {
  if (response.status !== expectedStatus || response.tlsProtocol !== 'TLSv1.3') {
    fail('LOCAL_PILOT_E2E_DELETION_FAILED');
  }
  let parsed;
  try {
    parsed = JSON.parse(response.body.toString('utf8'));
  } catch {
    fail('LOCAL_PILOT_E2E_DELETION_FAILED');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Object.keys(parsed).join('\n') !== 'requestId\nstatus\nstopUseEpoch\nstoppedAt\nreplayed' ||
    !UUID_V7.test(parsed.requestId ?? '') ||
    parsed.status !== 'stop_use_committed' ||
    parsed.stopUseEpoch !== 1 ||
    typeof parsed.stoppedAt !== 'string' ||
    new Date(parsed.stoppedAt).toISOString() !== parsed.stoppedAt ||
    parsed.replayed !== expectedReplay
  ) {
    fail('LOCAL_PILOT_E2E_DELETION_FAILED');
  }
  const setCookie = response.headers['set-cookie'];
  if (
    !Array.isArray(setCookie) ||
    setCookie.length !== 1 ||
    setCookie[0] !==
      '__Host-pa_pilot_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Strict'
  ) {
    fail('LOCAL_PILOT_E2E_DELETION_FAILED');
  }
  return parsed;
}

function httpsExchange(certificate, method, path, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const reject = () => {
      if (settled) return;
      settled = true;
      rejectPromise(new Error('local pilot HTTPS exchange failed'));
    };
    const request = httpsRequest(
      {
        hostname: '127.0.0.1',
        port: 3443,
        method,
        path,
        ca: certificate,
        rejectUnauthorized: true,
        minVersion: options.tlsVersion ?? 'TLSv1.3',
        maxVersion: options.tlsVersion ?? 'TLSv1.3',
        headers: {
          host: '127.0.0.1:3443',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty',
          ...(method === 'POST' ? { origin: 'https://127.0.0.1:3443' } : {}),
          ...(options.body === undefined
            ? {}
            : {
                'content-type': 'application/json',
                'content-length': options.body.byteLength,
              }),
          ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
          ...(options.csrf === undefined ? {} : { 'x-csrf-token': options.csrf }),
          ...(options.idempotencyKey === undefined
            ? {}
            : { 'idempotency-key': options.idempotencyKey }),
        },
        timeout: 5_000,
      },
      (response) => {
        const tlsProtocol = response.socket.getProtocol?.() ?? null;
        const chunks = [];
        let bytes = 0;
        let ended = false;
        const clearChunks = () => {
          for (const chunk of chunks) chunk.fill(0);
          chunks.length = 0;
        };
        response.on('data', (chunk) => {
          bytes += chunk.byteLength;
          if (bytes > 32_768) {
            clearChunks();
            reject();
            request.destroy(new Error('response too large'));
            return;
          }
          chunks.push(Buffer.from(chunk));
        });
        response.on('end', () => {
          ended = true;
          if (settled) {
            clearChunks();
            return;
          }
          const body = Buffer.concat(chunks);
          clearChunks();
          if (
            response.headers['cache-control'] !== 'no-store' ||
            response.headers['pragma'] !== 'no-cache'
          ) {
            body.fill(0);
            reject();
            return;
          }
          settled = true;
          resolvePromise({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body,
            tlsProtocol,
          });
        });
        response.once('aborted', () => {
          clearChunks();
          reject();
        });
        response.once('error', () => {
          clearChunks();
          reject();
        });
        response.once('close', () => {
          if (!ended) {
            clearChunks();
            reject();
          }
        });
      },
    );
    request.once('timeout', () => request.destroy(new Error('timeout')));
    request.once('error', reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

function assertExactResponse(response, status, expectedBody) {
  const bodyMatches = Buffer.isBuffer(expectedBody)
    ? response.body.equals(expectedBody)
    : expectedBody.test(response.body.toString('utf8'));
  if (response.status !== status || response.tlsProtocol !== 'TLSv1.3' || !bodyMatches) {
    fail('LOCAL_PILOT_E2E_HTTP_FAILED');
  }
}

function runDatabaseAudit(rows, environment) {
  const input = Buffer.from(JSON.stringify({ rows, fixture: FIXTURE, reply: FIXED_REPLY }));
  const result = spawnSync(
    'docker',
    [
      'compose',
      '--project-name',
      PROJECT_NAME,
      '--file',
      COMPOSE_FILE,
      'exec',
      '--no-TTY',
      'pilot-api',
      'node',
      '-e',
      databaseAuditSource(),
    ],
    {
      cwd: process.cwd(),
      env: environment,
      input,
      encoding: null,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30_000,
      maxBuffer: 256 * 1_024,
    },
  );
  input.fill(0);
  retainArtifact(result.stdout);
  retainArtifact(result.stderr);
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    !Buffer.isBuffer(result.stdout) ||
    !Buffer.isBuffer(result.stderr) ||
    result.stdout.toString('utf8') !== 'LOCAL_PILOT_DATABASE_AUDIT_OK' ||
    result.stderr.byteLength !== 0
  ) {
    if (process.env['PA_LOCAL_PILOT_INTERNAL_DIAGNOSTIC'] === '1') {
      const diagnostic = /^LOCAL_PILOT_DATABASE_AUDIT_FAILED:([A-Z_]+)$/u.exec(
        result.stderr.toString('ascii'),
      );
      if (diagnostic !== null) {
        const phase = rows.length === 0 ? 'EMPTY' : 'POPULATED';
        fail(`LOCAL_PILOT_E2E_DATABASE_FAILED:${phase}:${diagnostic[1]}`);
      }
    }
    fail('LOCAL_PILOT_E2E_DATABASE_FAILED');
  }
}

function databaseAuditSource() {
  const fixtureSha256 = createHash('sha256').update(FIXTURE).digest('hex');
  const replySha256 = createHash('sha256').update(FIXED_REPLY).digest('hex');
  const diagnostic = process.env['PA_LOCAL_PILOT_INTERNAL_DIAGNOSTIC'] === '1';
  return `
    const crypto = require('node:crypto');
    const fs = require('node:fs');
    const { Client } = require('pg');
    const HOUSEHOLD = ${JSON.stringify(HOUSEHOLD_ID)};
    const DIAGNOSTIC = ${JSON.stringify(diagnostic)};
    let stage = 'INPUT';
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      if (DIAGNOSTIC) process.stderr.write('LOCAL_PILOT_DATABASE_AUDIT_FAILED:' + stage);
      process.exit(1);
    };
    const chunks = [];
    let total = 0;
    process.stdin.on('data', chunk => { total += chunk.length; if (total > 4096) fail(); chunks.push(chunk); });
    process.stdin.on('end', async () => {
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(); }
      if (!input || Object.keys(input).join('\\n') !== 'rows\\nfixture\\nreply'
        || !Array.isArray(input.rows) || typeof input.fixture !== 'string' || typeof input.reply !== 'string'
        || Buffer.byteLength(input.fixture) !== ${Buffer.byteLength(FIXTURE)}
        || Buffer.byteLength(input.reply) !== ${Buffer.byteLength(FIXED_REPLY)}
        || crypto.createHash('sha256').update(input.fixture).digest('hex') !== ${JSON.stringify(fixtureSha256)}
        || crypto.createHash('sha256').update(input.reply).digest('hex') !== ${JSON.stringify(replySha256)}
        || input.rows.length > 2 || input.rows.some(row => !row
          || Object.keys(row).join('\\n') !== 'memberId\\nrequestId'
          || ![${JSON.stringify(HUSBAND_ID)},${JSON.stringify(WIFE_ID)}].includes(row.memberId)
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(row.requestId))) fail();
      const FIXTURE = input.fixture;
      const REPLY = input.reply;
      const url = fs.readFileSync('/run/secrets/database-url', 'utf8').trim();
      const client = new Client({ connectionString: url, connectionTimeoutMillis: 3000,
        options: '-c search_path=local_pilot_synthetic_v1' });
      try {
        stage = 'CONNECT';
        await client.connect();
        stage = 'IDENTITY';
        const identity = await client.query(
          "SELECT current_user AS current_user, session_user AS session_user, current_database() AS database_name, current_schema() AS schema_name, current_setting('search_path') AS search_path, NULLIF(current_setting('app.household_id', true), '') IS NULL AS household_clear, NULLIF(current_setting('app.member_id', true), '') IS NULL AS member_clear"
        );
        const exact = identity.rows[0];
        if (identity.rowCount !== 1 || exact.current_user !== 'parenting_pilot_synthetic_runtime_v1'
          || exact.session_user !== exact.current_user || exact.database_name !== 'parenting_pilot_synthetic_v1'
          || exact.schema_name !== 'local_pilot_synthetic_v1'
          || exact.search_path !== 'local_pilot_synthetic_v1'
          || exact.household_clear !== true || exact.member_clear !== true) fail();
        stage = 'RLS';
        const rls = await client.query(
          "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_catalog.pg_class WHERE relnamespace = 'local_pilot_synthetic_v1'::regnamespace AND relname = 'local_pilot_turns'"
        );
        if (rls.rowCount !== 1 || rls.rows[0].relrowsecurity !== true || rls.rows[0].relforcerowsecurity !== true) fail();
        stage = 'ROLES';
        const roles = await client.query(
          "SELECT rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolinherit, rolreplication FROM pg_catalog.pg_roles WHERE rolname = ANY($1::text[]) ORDER BY rolname",
          [['parenting_pilot_synthetic_issuer_v1','parenting_pilot_synthetic_migrator_v1','parenting_pilot_synthetic_runtime_v1']]
        );
        if (roles.rowCount !== 3 || roles.rows.some(role => role.rolcanlogin !== true
          || role.rolsuper !== false || role.rolbypassrls !== false || role.rolcreatedb !== false
          || role.rolcreaterole !== false || role.rolinherit !== false || role.rolreplication !== false)) fail();
        stage = 'MEMBERSHIPS';
        const memberships = await client.query(
          "SELECT count(*)::integer AS count FROM pg_catalog.pg_auth_members WHERE roleid = ANY($1::regrole[]) OR member = ANY($1::regrole[])",
          [['parenting_pilot_synthetic_issuer_v1','parenting_pilot_synthetic_migrator_v1','parenting_pilot_synthetic_runtime_v1']]
        );
        if (memberships.rowCount !== 1 || memberships.rows[0].count !== 0) fail();
        stage = 'OWNERSHIP';
        const ownership = await client.query(
          "SELECT database.datdba::regrole::text AS database_owner, namespace.nspowner::regrole::text AS schema_owner, NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(database.datacl) acl WHERE acl.grantee = 0) AS no_public_database_acl, NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(namespace.nspacl) acl WHERE acl.grantee = 0) AS no_public_schema_acl FROM pg_catalog.pg_database database CROSS JOIN pg_catalog.pg_namespace namespace WHERE database.datname = current_database() AND namespace.nspname = 'local_pilot_synthetic_v1'"
        );
        if (ownership.rowCount !== 1
          || ownership.rows[0].database_owner !== 'parenting_pilot_synthetic_migrator_v1'
          || ownership.rows[0].schema_owner !== 'parenting_pilot_synthetic_migrator_v1'
          || ownership.rows[0].no_public_database_acl !== true
          || ownership.rows[0].no_public_schema_acl !== true) fail();
        stage = 'DIRECT_DML_PRIVILEGE';
        const directDml = await client.query(
          "SELECT relname, has_table_privilege(current_user, oid, 'INSERT') OR has_table_privilege(current_user, oid, 'UPDATE') OR has_table_privilege(current_user, oid, 'DELETE') OR has_table_privilege(current_user, oid, 'TRUNCATE') OR has_table_privilege(current_user, oid, 'REFERENCES') OR has_table_privilege(current_user, oid, 'TRIGGER') AS writable FROM pg_catalog.pg_class WHERE relnamespace = 'local_pilot_synthetic_v1'::regnamespace AND relname = ANY($1::text[]) ORDER BY relname",
          [['local_pilot_deletion_requests','local_pilot_households','local_pilot_login_proofs','local_pilot_members','local_pilot_turns']]
        );
        if (directDml.rowCount !== 5 || directDml.rows.some(row => row.writable !== false)) fail();
        stage = 'DIRECT_DML_ATTEMPT';
        await client.query('BEGIN');
        let directMutationDenied = false;
        try {
          await client.query('UPDATE local_pilot_households SET updated_at = updated_at WHERE id = $1', [HOUSEHOLD]);
        } catch (error) {
          directMutationDenied = error?.code === '42501';
        } finally {
          await client.query('ROLLBACK').catch(fail);
        }
        if (!directMutationDenied) fail();
        stage = 'UNSCOPED';
        const unscoped = await client.query('SELECT count(*)::integer AS count FROM local_pilot_turns');
        if (unscoped.rowCount !== 1 || unscoped.rows[0].count !== 0) fail();
        const fixtureBytes = Buffer.from(FIXTURE);
        const replyBytes = Buffer.from(REPLY);
        const scopes = input.rows.length === 0
          ? [${JSON.stringify(HUSBAND_ID)},${JSON.stringify(WIFE_ID)}].map(memberId => ({ memberId }))
          : input.rows;
        const observedTurnIds = new Set();
        stage = 'SCOPED';
        for (const expected of scopes) {
          await client.query('BEGIN');
          try {
            stage = 'SCOPED_CONTEXT';
            await client.query("SELECT set_config('app.household_id', $1, true), set_config('app.member_id', $2, true)", [HOUSEHOLD, expected.memberId]);
            const visible = await client.query('SELECT id::text, household_id::text, member_id::text, visibility, request_ciphertext, reply_ciphertext FROM local_pilot_turns ORDER BY id');
            if (input.rows.length === 0) {
              stage = 'SCOPED_EMPTY';
              if (visible.rowCount !== 0 || visible.rows.length !== 0) fail();
              continue;
            }
            stage = 'SCOPED_COUNT';
            if (visible.rowCount !== 1 || visible.rows.length !== 1) fail();
            const row = visible.rows[0];
            stage = 'SCOPED_IDENTITY';
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(row.id)
              || row.id === expected.requestId
              || row.id.slice(0, 13) !== expected.requestId.slice(0, 13)
              || row.household_id !== HOUSEHOLD
              || row.member_id !== expected.memberId || row.visibility !== 'member_private') fail();
            observedTurnIds.add(row.id);
            stage = 'SCOPED_CIPHERTEXT';
            if (!Buffer.isBuffer(row.request_ciphertext) || !Buffer.isBuffer(row.reply_ciphertext)
              || row.request_ciphertext.subarray(0, 4).toString('ascii') !== 'PAF2'
              || row.reply_ciphertext.subarray(0, 4).toString('ascii') !== 'PAF2'
              || row.request_ciphertext.indexOf(fixtureBytes) !== -1
              || row.request_ciphertext.indexOf(replyBytes) !== -1
              || row.reply_ciphertext.indexOf(fixtureBytes) !== -1
              || row.reply_ciphertext.indexOf(replyBytes) !== -1) fail();
          } finally { await client.query('ROLLBACK').catch(fail); }
        }
        fixtureBytes.fill(0); replyBytes.fill(0);
        stage = 'SCOPED_UNIQUENESS';
        if (input.rows.length === 2 && (input.rows[0].requestId === input.rows[1].requestId
          || observedTurnIds.size !== 2)) fail();
        stage = 'COMPLETE';
        process.stdout.write('LOCAL_PILOT_DATABASE_AUDIT_OK');
      } catch { fail(); }
      finally { await client.end().catch(() => undefined); }
    });
  `;
}

function collectRuntimeArtifacts(environment) {
  const ids = exactProjectContainerIds();
  if (ids.length !== SERVICE_NAMES.length) fail('LOCAL_PILOT_E2E_ARTIFACT_AUDIT_FAILED');
  collectDockerArtifact(['container', 'inspect', ...ids]);
  collectDockerArtifact(['image', 'inspect', RUNTIME_IMAGE]);
  collectDockerArtifact(['image', 'inspect', INGRESS_IMAGE]);
  for (const networkName of NETWORK_NAMES) {
    collectDockerArtifact(['network', 'inspect', networkName]);
  }
  collectDockerArtifact(['volume', 'inspect', LOCAL_PILOT_VOLUME_NAME]);
  for (const service of SERVICE_NAMES) {
    collectDockerArtifact(['container', 'logs', `${PROJECT_NAME}-${service}-1`], true);
  }
  collectDockerArtifact(
    ['compose', '--project-name', PROJECT_NAME, '--file', COMPOSE_FILE, 'config'],
    true,
    environment,
  );
}

function collectDockerArtifact(args, allowStderr = false, environment = process.env) {
  const result = spawnSync('docker', args, {
    cwd: process.cwd(),
    env: environment,
    encoding: null,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 2 * 1_024 * 1_024,
  });
  retainArtifact(result.stdout);
  retainArtifact(result.stderr);
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    !Buffer.isBuffer(result.stdout) ||
    !Buffer.isBuffer(result.stderr) ||
    (!allowStderr && result.stderr.byteLength !== 0)
  ) {
    fail('LOCAL_PILOT_E2E_ARTIFACT_AUDIT_FAILED');
  }
}

function assertNoSensitiveArtifacts(identity, credentials, requestCoordinates, deletionReceipt) {
  const needles = [];
  const runtimeRoot = join(identity.root, 'runtime-secrets');
  for (const file of LOCAL_PILOT_SECRET_FILES) {
    const bytes = retainSensitive(
      readExactBundleFile(join(runtimeRoot, file.basename), file.maxBytes),
    );
    addNeedle(needles, bytes);
    if (file.basename === 'database-url') {
      const parsed = new URL(bytes.toString('utf8'));
      addNeedle(needles, retainSensitive(Buffer.from(decodeURIComponent(parsed.password))));
    }
    if (file.basename === 'paf2-keyring.json') {
      const parsed = JSON.parse(bytes.toString('utf8'));
      for (const key of parsed?.keys ?? []) {
        if (typeof key?.masterKey !== 'string') fail('LOCAL_PILOT_E2E_ARTIFACT_AUDIT_FAILED');
        addNeedle(needles, retainSensitive(Buffer.from(key.masterKey)));
      }
    }
    if (file.basename.endsWith('.pem')) {
      const match = /-----BEGIN [^-]+-----([\s\S]+?)-----END [^-]+-----/u.exec(
        bytes.toString('ascii'),
      );
      if (match === null) fail('LOCAL_PILOT_E2E_ARTIFACT_AUDIT_FAILED');
      const pemBody = match[1].replace(/\s+/gu, '');
      addNeedle(needles, retainSensitive(Buffer.from(pemBody, 'ascii')));
      for (const line of match[1].split(/\r?\n/gu).filter((value) => value.length >= 16)) {
        addNeedle(needles, retainSensitive(Buffer.from(line, 'ascii')));
      }
      for (const offset of [
        0,
        Math.max(0, Math.floor(pemBody.length / 2) - 16),
        Math.max(0, pemBody.length - 32),
      ]) {
        const fragment = pemBody.slice(offset, offset + 32);
        if (fragment.length >= 16)
          addNeedle(needles, retainSensitive(Buffer.from(fragment, 'ascii')));
      }
    }
  }
  const recoveryRoot = join(identity.root, 'recovery-secrets');
  for (const file of LOCAL_PILOT_RECOVERY_SECRET_FILES) {
    const bytes = retainSensitive(
      readExactBundleFile(join(recoveryRoot, file.basename), file.maxBytes),
    );
    addNeedle(needles, bytes);
    if (file.basename === 'database-url') {
      const parsed = new URL(bytes.toString('utf8'));
      addNeedle(needles, retainSensitive(Buffer.from(decodeURIComponent(parsed.password))));
    }
  }
  for (const proofBasename of LOCAL_PILOT_PROOF_BASENAMES) {
    const proof = retainSensitive(
      readExactBundleFile(join(identity.root, 'one-time-proofs', proofBasename), 2_048),
    );
    addNeedle(needles, proof);
    for (const segment of proof.toString('ascii').split('.')) {
      if (segment.length >= 16) addNeedle(needles, retainSensitive(Buffer.from(segment, 'ascii')));
    }
  }
  for (const credential of credentials) {
    addNeedle(needles, retainSensitive(Buffer.from(credential.sessionToken)));
    addNeedle(needles, retainSensitive(Buffer.from(credential.csrf)));
  }
  for (const coordinate of requestCoordinates) {
    addNeedle(needles, retainSensitive(Buffer.from(coordinate)));
  }
  for (const principalId of [HOUSEHOLD_ID, HUSBAND_ID, WIFE_ID]) {
    addNeedle(needles, retainSensitive(Buffer.from(principalId)));
  }
  for (const value of [deletionReceipt.requestId, deletionReceipt.stoppedAt]) {
    addNeedle(needles, retainSensitive(Buffer.from(value)));
  }

  const prohibitedPublicText = [FIXTURE, NON_FIXTURE, FIXED_REPLY].map((value) =>
    Buffer.from(value),
  );
  try {
    for (const haystack of artifactBuffers) {
      for (const needle of [...needles, ...prohibitedPublicText]) {
        if (haystack.indexOf(needle) !== -1) fail('LOCAL_PILOT_E2E_ARTIFACT_AUDIT_FAILED');
      }
    }
  } finally {
    for (const value of prohibitedPublicText) value.fill(0);
  }
}

function addNeedle(collection, value) {
  if (!Buffer.isBuffer(value) || value.byteLength < 16) {
    fail('LOCAL_PILOT_E2E_ARTIFACT_AUDIT_FAILED');
  }
  collection.push(value);
}

function cleanupAfterFailure() {
  if (upAttempted && !stackStopped) {
    try {
      if (stackResourcesExist()) {
        const environment = {
          ...process.env,
          PA_LOCAL_PILOT_SECRET_SOURCE_ROOT: join(targetIntent.root, 'runtime-secrets'),
        };
        runControl('down', Object.freeze(environment));
      }
      assertStackAbsent();
      stackStopped = true;
    } catch {
      cleanupFailed = true;
    }
  }
  if (!stackStopped && !waitForStackAbsence()) cleanupFailed = true;
  if (cleanupFailed) return;

  if (volumeIdentity !== undefined) {
    try {
      cleanupExactVolume();
    } catch {
      cleanupFailed = true;
    }
  } else if (!waitForFixedVolumeAbsence()) {
    cleanupFailed = true;
  }
  if (cleanupFailed) return;

  if (bundleIdentity !== undefined) {
    try {
      cleanupExactBundle();
    } catch {
      cleanupFailed = true;
    }
  } else if (targetIntent !== undefined && !waitForTargetAbsence()) {
    cleanupFailed = true;
  }
}

function cleanupExactVolume() {
  assertVolumeNotAttached();
  const inspected = parseDockerJson(capturedDocker(['volume', 'inspect', LOCAL_PILOT_VOLUME_NAME]));
  if (!Array.isArray(inspected) || inspected.length !== 1) {
    fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
  const volume = inspected[0];
  assertVolumeShape(volume, volumeIdentity.receipt);
  if (
    volume['CreatedAt'] !== volumeIdentity.createdAt ||
    volume['Mountpoint'] !== volumeIdentity.mountpoint
  ) {
    fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
  assertExactVolumeMarker();
  assertVolumeNotAttached();
  let removalOutput;
  try {
    removalOutput = capturedDocker(['volume', 'rm', LOCAL_PILOT_VOLUME_NAME]).trim();
  } catch {
    if (!waitForFixedVolumeAbsence()) fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
  if (
    (removalOutput !== undefined && removalOutput !== LOCAL_PILOT_VOLUME_NAME) ||
    !waitForFixedVolumeAbsence()
  ) {
    fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
  volumeIdentity = undefined;
}

function assertExactVolumeMarker() {
  const nonce = randomBytes(8).toString('hex');
  const name = `parenting-assistant-pilot-e2e-volume-probe-${nonce}`;
  const labelValue = `e2e-volume-${nonce}`;
  let marker;
  try {
    marker = capturedDocker([
      'run',
      '--rm',
      '--pull=never',
      `--name=${name}`,
      `--label=com.parenting-assistant.local-pilot.probe=${labelValue}`,
      '--network=none',
      '--read-only',
      '--user=999:999',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--pids-limit=32',
      '--memory=64m',
      '--cpus=0.25',
      '--mount',
      `type=volume,source=${LOCAL_PILOT_VOLUME_NAME},target=/var/lib/postgresql/data,readonly,volume-nocopy`,
      '--entrypoint=/bin/cat',
      POSTGRESQL_IMAGE,
      `/var/lib/postgresql/data/${LOCAL_PILOT_VOLUME_MARKER}`,
    ]).trim();
  } finally {
    cleanupExactVolumeProbe(name, labelValue);
  }
  try {
    const parsed = parseLocalPilotVolumeMarker(marker);
    const receipt = volumeIdentity.receipt;
    if (
      parsed.initializerImageId !== receipt.initializerImageId ||
      parsed.initializationNonce !== receipt.initializationNonce ||
      parsed.receiptSha256 !== receipt.receiptSha256 ||
      marker !==
        localPilotVolumeMarker(
          receipt.initializerImageId,
          receipt.initializationNonce,
          receipt.receiptSha256,
        )
    ) {
      fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
    }
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
}

function cleanupExactVolumeProbe(name, labelValue) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ids = reconcileNamedContainerIds(name);
    if (ids.length === 0) return;
    if (ids.length !== 1) fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
    const inspected = parseDockerJson(capturedDocker(['container', 'inspect', ids[0]]));
    const container = inspected?.[0];
    const images = parseDockerJson(capturedDocker(['image', 'inspect', POSTGRESQL_IMAGE]));
    const imageId = images?.[0]?.['Id'];
    const mounts = container?.['HostConfig']?.['Mounts'];
    const mount = mounts?.[0];
    if (
      !Array.isArray(inspected) ||
      inspected.length !== 1 ||
      container?.['Id'] !== ids[0] ||
      container?.['Name'] !== `/${name}` ||
      !/^sha256:[a-f0-9]{64}$/u.test(imageId ?? '') ||
      container?.['Image'] !== imageId ||
      container?.['Config']?.['Image'] !== POSTGRESQL_IMAGE ||
      container?.['Config']?.['User'] !== '999:999' ||
      JSON.stringify(container?.['Config']?.['Entrypoint']) !== JSON.stringify(['/bin/cat']) ||
      JSON.stringify(container?.['Config']?.['Cmd']) !==
        JSON.stringify([`/var/lib/postgresql/data/${LOCAL_PILOT_VOLUME_MARKER}`]) ||
      container?.['Config']?.['Labels']?.['com.parenting-assistant.local-pilot.probe'] !==
        labelValue ||
      container?.['HostConfig']?.['NetworkMode'] !== 'none' ||
      container?.['HostConfig']?.['ReadonlyRootfs'] !== true ||
      container?.['HostConfig']?.['AutoRemove'] !== true ||
      container?.['HostConfig']?.['Privileged'] !== false ||
      container?.['HostConfig']?.['SecurityOpt']?.join('\n') !== 'no-new-privileges:true' ||
      container?.['HostConfig']?.['CapDrop']?.join('\n') !== 'ALL' ||
      (container?.['HostConfig']?.['CapAdd'] !== null &&
        (container?.['HostConfig']?.['CapAdd']?.length ?? 0) !== 0) ||
      container?.['HostConfig']?.['PidsLimit'] !== 32 ||
      container?.['HostConfig']?.['Memory'] !== 64 * 1_024 * 1_024 ||
      container?.['HostConfig']?.['NanoCpus'] !== 250_000_000 ||
      !Array.isArray(container?.['Mounts']) ||
      container['Mounts'].length !== 1 ||
      container['Mounts'][0]?.['Type'] !== 'volume' ||
      container['Mounts'][0]?.['Name'] !== LOCAL_PILOT_VOLUME_NAME ||
      container['Mounts'][0]?.['Destination'] !== '/var/lib/postgresql/data' ||
      container['Mounts'][0]?.['RW'] !== false ||
      !Array.isArray(mounts) ||
      mounts.length !== 1 ||
      mount?.['Type'] !== 'volume' ||
      mount?.['Source'] !== LOCAL_PILOT_VOLUME_NAME ||
      mount?.['Target'] !== '/var/lib/postgresql/data' ||
      mount?.['ReadOnly'] !== true ||
      mount?.['VolumeOptions']?.['NoCopy'] !== true
    ) {
      fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
    }
    try {
      const removed = capturedDocker(['container', 'rm', '--force', ids[0]]).trim();
      if (removed !== ids[0] && removed !== name) {
        fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
      }
    } catch {
      // Reconcile the exact random name; a killed CLI can finish daemon-side.
    }
  }
  if (reconcileNamedContainerIds(name).length !== 0) {
    fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
}

function reconcileNamedContainerIds(name) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ids = exactNamedContainerIds(name);
    if (ids.length > 0) return ids;
    if (attempt < 4) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  return [];
}

function cleanupExactBundle() {
  assertRecordedBundleIdentity();
  const files = bundleIdentity.identities.filter((entry) => entry.kind === 'file');
  for (const identity of files) {
    assertRecordedPathIdentity(identity, 'file');
    unlinkSync(identity.path);
  }
  for (const directory of [
    join(bundleIdentity.root, 'one-time-proofs'),
    join(bundleIdentity.root, 'recovery-secrets'),
    join(bundleIdentity.root, 'runtime-secrets'),
  ]) {
    const identity = bundleIdentity.identities.find((entry) => entry.path === directory);
    assertRecordedPathIdentity(identity, 'directory');
    if (readdirSync(directory).length !== 0) fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
    rmdirSync(directory);
  }
  const root = bundleIdentity.root;
  const parent = bundleIdentity.parent;
  const rootStats = lstatSync(root, { bigint: true });
  if (rootStats.dev !== bundleIdentity.dev || rootStats.ino !== bundleIdentity.ino) {
    fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  }
  if (readdirSync(root).length !== 0) fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  rmdirSync(root);
  syncDirectory(parent);
  assertParentIdentity(bundleIdentity);
  try {
    lstatSync(root);
    fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    if (error?.code !== 'ENOENT') fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  }
  bundleIdentity = undefined;
}

function assertRecordedBundleIdentity() {
  assertParentIdentity(bundleIdentity);
  const stats = lstatSync(bundleIdentity.root, { bigint: true });
  assertDirectoryStats(stats, bundleIdentity.uid, bundleIdentity.gid, 0o700n);
  if (
    stats.dev !== bundleIdentity.dev ||
    stats.ino !== bundleIdentity.ino ||
    realpathSync(bundleIdentity.root) !== bundleIdentity.root ||
    readdirSync(bundleIdentity.root).sort().join('\n') !== LOCAL_PILOT_BUNDLE_ENTRIES.join('\n') ||
    readdirSync(join(bundleIdentity.root, 'one-time-proofs')).sort().join('\n') !==
      LOCAL_PILOT_PROOF_BASENAMES.join('\n') ||
    readdirSync(join(bundleIdentity.root, 'recovery-secrets')).sort().join('\n') !==
      LOCAL_PILOT_RECOVERY_SECRET_FILES.map(({ basename: name }) => name)
        .sort()
        .join('\n') ||
    readdirSync(join(bundleIdentity.root, 'runtime-secrets')).sort().join('\n') !==
      LOCAL_PILOT_SECRET_FILES.map(({ basename: name }) => name)
        .sort()
        .join('\n')
  ) {
    fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  }
  for (const identity of bundleIdentity.identities) {
    assertRecordedPathIdentity(identity, identity.kind);
  }
  const receiptBytes = readExactBundleFile(
    join(bundleIdentity.root, 'receipt.json'),
    LOCAL_PILOT_RECEIPT_BYTES,
  );
  try {
    const receipt = parseLocalPilotInitializationReceipt(receiptBytes.toString('utf8'));
    if (
      receipt.initializationNonce !== bundleIdentity.receipt.initializationNonce ||
      receipt.receiptSha256 !== bundleIdentity.receipt.receiptSha256 ||
      receipt.initializerImageId !== bundleIdentity.receipt.initializerImageId
    ) {
      fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
    }
  } finally {
    receiptBytes.fill(0);
  }
}

function assertRecordedPathIdentity(identity, kind) {
  if (identity === undefined) fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  const stats = lstatSync(identity.path, { bigint: true });
  if (
    stats.dev !== identity.dev ||
    stats.ino !== identity.ino ||
    (kind === 'file' ? !stats.isFile() || stats.nlink !== 1n : !stats.isDirectory()) ||
    stats.isSymbolicLink() ||
    stats.uid !== bundleIdentity.uid ||
    stats.gid !== bundleIdentity.gid ||
    (stats.mode & 0o7777n) !== (kind === 'file' ? 0o400n : 0o700n)
  ) {
    fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  }
}

function assertParentIdentity(identity) {
  const stats = lstatSync(identity.parent, { bigint: true });
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.dev !== identity.parentDev ||
    stats.ino !== identity.parentIno ||
    stats.uid !== identity.uid ||
    stats.gid !== identity.gid ||
    (stats.mode & 0o7777n) !== 0o700n ||
    realpathSync(identity.parent) !== identity.parent
  ) {
    fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  }
}

function syncDirectory(path) {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function assertVolumeNotAttached() {
  if (
    capturedDocker([
      'container',
      'ls',
      '--all',
      '--no-trunc',
      '--quiet',
      '--filter',
      `volume=${LOCAL_PILOT_VOLUME_NAME}`,
    ]).trim() !== ''
  ) {
    fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
}

function exactProjectContainerIds() {
  const ids = capturedDocker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `label=com.docker.compose.project=${PROJECT_NAME}`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean);
  if (ids.some((id) => !/^[a-f0-9]{64}$/u.test(id)) || new Set(ids).size !== ids.length) {
    fail('LOCAL_PILOT_E2E_DOCKER_INVALID');
  }
  return ids;
}

function exactNamedContainerIds(name) {
  const ids = capturedDocker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `name=^/${name}$`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean);
  if (ids.some((id) => !/^[a-f0-9]{64}$/u.test(id)) || new Set(ids).size !== ids.length) {
    fail('LOCAL_PILOT_E2E_DOCKER_INVALID');
  }
  return ids;
}

function stackResourcesExist() {
  return (
    exactProjectContainerIds().length > 0 ||
    SERVICE_NAMES.some(
      (service) => exactNamedContainerIds(`${PROJECT_NAME}-${service}-1`).length > 0,
    ) ||
    NETWORK_NAMES.some(
      (networkName) =>
        capturedDocker([
          'network',
          'ls',
          '--no-trunc',
          '--quiet',
          '--filter',
          `name=^${networkName}$`,
        ]).trim() !== '',
    )
  );
}

function waitForStackAbsence() {
  let consecutiveAbsent = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    consecutiveAbsent = stackResourcesExist() ? 0 : consecutiveAbsent + 1;
    if (consecutiveAbsent === 10) return true;
    if (attempt < 29) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  return false;
}

function assertStackAbsent() {
  if (!waitForStackAbsence()) fail('LOCAL_PILOT_E2E_CLEANUP_FAILED');
}

function fixedVolumeExists() {
  const names = capturedDocker([
    'volume',
    'ls',
    '--quiet',
    '--filter',
    `name=^${LOCAL_PILOT_VOLUME_NAME}$`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean);
  if (names.length > 1 || (names.length === 1 && names[0] !== LOCAL_PILOT_VOLUME_NAME)) {
    fail('LOCAL_PILOT_E2E_VOLUME_CLEANUP_FAILED');
  }
  return names.length === 1;
}

function waitForFixedVolumeAbsence() {
  let consecutiveAbsent = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    consecutiveAbsent = fixedVolumeExists() ? 0 : consecutiveAbsent + 1;
    if (consecutiveAbsent === 10) return true;
    if (attempt < 29) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  return false;
}

function targetExists() {
  try {
    lstatSync(targetIntent.root);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    fail('LOCAL_PILOT_E2E_BUNDLE_CLEANUP_FAILED');
  }
}

function waitForTargetAbsence() {
  let consecutiveAbsent = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    consecutiveAbsent = targetExists() ? 0 : consecutiveAbsent + 1;
    if (consecutiveAbsent === 10) return true;
    if (attempt < 29) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  return false;
}

function capturedDocker(args) {
  const result = spawnSync('docker', args, {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 512 * 1_024,
  });
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    typeof result.stdout !== 'string' ||
    typeof result.stderr !== 'string' ||
    result.stderr !== ''
  ) {
    fail('LOCAL_PILOT_E2E_DOCKER_INVALID');
  }
  return result.stdout;
}

function parseDockerJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    fail('LOCAL_PILOT_E2E_DOCKER_INVALID');
  }
}

function isEmptyRecord(value) {
  return (
    value === null ||
    (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
  );
}

function retainSensitive(value) {
  if (!Buffer.isBuffer(value)) fail('LOCAL_PILOT_E2E_FAILED');
  sensitiveBuffers.push(value);
  return value;
}

function retainArtifact(value) {
  if (!Buffer.isBuffer(value)) return;
  artifactBuffers.push(value);
}

function isFixedFailure(error) {
  return error instanceof Error && error.name === 'LocalPilotE2EError';
}

function fail(code) {
  const error = new Error(code);
  error.name = 'LocalPilotE2EError';
  throw error;
}

function redactFailure(error) {
  const code = isFixedFailure(error) ? error.message : 'LOCAL_PILOT_E2E_FAILED';
  process.stderr.write(`${code}\n`);
  process.exit(1);
}
