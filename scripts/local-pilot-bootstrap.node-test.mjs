import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  localPilotCompleteMarker,
  localPilotInitializationReceipt,
  LOCAL_PILOT_PROOF_BASENAMES,
  parseLocalPilotCompleteMarker,
  parseLocalPilotInitializationReceipt,
  LOCAL_PILOT_RECEIPT_BYTES,
} from '../infra/local-pilot/bundle-contract.mjs';
import {
  LOCAL_PILOT_VOLUME_NONCE_LABEL,
  localPilotVolumeLabels,
  localPilotVolumeMarker,
  parseLocalPilotVolumeMarker,
} from '../infra/local-pilot/volume-contract.mjs';

const bootstrap = await readFile('scripts/local-pilot-bootstrap.live.mjs', 'utf8');
const control = await readFile('scripts/local-pilot.mjs', 'utf8');
const postgresqlStart = await readFile('infra/local-pilot/start-postgresql.sh', 'utf8');
const NONCE = 'a'.repeat(64);
const IMAGE_ID = `sha256:${'c'.repeat(64)}`;
const HUSBAND_EXPIRY = '2026-08-31T12:00:00.000Z';
const HUSBAND_UNUSED_EXPIRY = '2026-08-31T12:00:30.000Z';
const WIFE_EXPIRY = '2026-08-31T12:01:00.000Z';

test('published bundle, volume labels and completion marker share one exact nonce and receipt', () => {
  const receipt = localPilotInitializationReceipt(
    IMAGE_ID,
    NONCE,
    HUSBAND_EXPIRY,
    HUSBAND_UNUSED_EXPIRY,
    WIFE_EXPIRY,
  );
  assert.equal(Buffer.byteLength(receipt), LOCAL_PILOT_RECEIPT_BYTES);
  const parsedReceipt = parseLocalPilotInitializationReceipt(receipt);
  const complete = localPilotCompleteMarker(IMAGE_ID, NONCE, parsedReceipt.receiptSha256);
  const marker = localPilotVolumeMarker(IMAGE_ID, NONCE, parsedReceipt.receiptSha256);

  assert.deepEqual(LOCAL_PILOT_PROOF_BASENAMES, [
    'husband-unused.proof',
    'husband.proof',
    'wife.proof',
  ]);
  assert.equal(parsedReceipt.husbandExpiresAt, HUSBAND_EXPIRY);
  assert.equal(parsedReceipt.husbandUnusedExpiresAt, HUSBAND_UNUSED_EXPIRY);
  assert.equal(parsedReceipt.wifeExpiresAt, WIFE_EXPIRY);

  assert.deepEqual(parseLocalPilotCompleteMarker(complete), {
    initializerImageId: IMAGE_ID,
    initializationNonce: NONCE,
    receiptSha256: parsedReceipt.receiptSha256,
  });
  assert.deepEqual(parseLocalPilotVolumeMarker(marker), {
    initializerImageId: IMAGE_ID,
    initializationNonce: NONCE,
    receiptSha256: parsedReceipt.receiptSha256,
  });
  const sizeGuard = /"\$\(stat -c '%s' "\$\{completion_marker\}"\)" -ne (\d+)/u.exec(
    postgresqlStart,
  );
  assert.equal(Number(sizeGuard?.[1]), Buffer.byteLength(marker));
  const markerPattern = /grep -Eq '([^']+)' "\$\{completion_marker\}"/u.exec(postgresqlStart);
  assert.ok(markerPattern);
  assert.match(marker, new RegExp(markerPattern[1], 'u'));
  assert.equal(localPilotVolumeLabels(NONCE)[LOCAL_PILOT_VOLUME_NONCE_LABEL], NONCE);
  assert.throws(() => parseLocalPilotVolumeMarker(`${marker}\n`), TypeError);
  assert.throws(
    () => parseLocalPilotCompleteMarker(complete.replace('contract', 'contracx')),
    TypeError,
  );
});

test('bootstrap rejects missing acknowledgement and unsafe target before Docker', () => {
  const missingAck = runBootstrap({});
  assert.equal(missingAck.status, 1);
  assert.equal(missingAck.stdout, '');
  assert.equal(missingAck.stderr, 'LOCAL_PILOT_BOOTSTRAP_ACK_REQUIRED\n');

  const invalidTarget = runBootstrap({
    PA_LOCAL_PILOT_SYNTHETIC_ACK: 'SYNTHETIC_ONLY',
    PA_LOCAL_PILOT_BOOTSTRAP_ACK: 'CREATE_FRESH_SYNTHETIC_PILOT',
    PA_LOCAL_PILOT_BUNDLE_TARGET: 'relative-target',
  });
  assert.equal(invalidTarget.status, 1);
  assert.equal(invalidTarget.stdout, '');
  assert.equal(invalidTarget.stderr, 'LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID\n');
});

test('bootstrap publication and failure cleanup are identity-bound and secret-redacted', () => {
  for (const required of [
    'parentDev',
    'parentIno',
    'stats.dev !== identity.dev',
    'stats.ino !== identity.ino',
    'assertTargetPublicationBoundary',
    'assertKnownPartialBundle',
    'nodes > 15',
    'constants.O_NOFOLLOW',
    'handle.stat({ bigint: true })',
    'assertInitializerDidNotRetainSecrets',
    'PA_LOCAL_PILOT_INIT_IMAGE_ID',
    'resolveExactInitializerHandle',
    'assertExactVolumeAttachments',
    'volumeIntent',
    'volume-nocopy',
    "!isEmptyRecord(volume?.['Options'])",
    'timeout: 600_000',
  ]) {
    assert.match(bootstrap, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.match(bootstrap, /const args = \[\s*'container',\s*'create'/u);
  assert.match(bootstrap, /docker\(\['container', 'start', '--attach', createdId\]/u);
  assert.match(bootstrap, /docker\(\['container', 'rm', '--force', resolvedHandle\.id\]\)/u);
  assert.match(
    bootstrap,
    /await rename\(stagingRoot\.path, target\.path\)[\s\S]*await syncDirectory\(target\.parent\)[\s\S]*phase: 'marker'/u,
  );
  assert.doesNotMatch(
    bootstrap,
    /process\.(?:stdout|stderr)\.write\([^)]*(?:proof|password|key|nonce)/iu,
  );
  assert.match(control, /parsed\.receiptSha256 !== receiptSha256/u);
  assert.match(control, /volume-nocopy/u);
  assert.match(postgresqlStart, /PA_LOCAL_PILOT_SYNTHETIC_V1/u);
  assert.match(postgresqlStart, /receiptSha256/u);
});

test('initializer containers inherit exact image config and retain the sealed host policy', () => {
  for (const required of [
    "!exactRecord(environmentRecord(container?.['Config']?.['Env']), expectedEnvironment)",
    "container?.['Config']?.['WorkingDir'] !== initializerImagePolicy?.workingDir",
    "container?.['Config']?.['Entrypoint']?.join('\\n') !==",
    "container?.['Config']?.['Cmd']?.join('\\n') !==",
    "container?.['HostConfig']?.['SecurityOpt']?.includes('no-new-privileges:true')",
    "container?.['HostConfig']?.['CapDrop']?.join('\\n') !== 'ALL'",
    'phaseCapabilities.map((value) => `CAP_${value}`)',
    'observed === expected || observed === `/host_mnt${expected}`',
    'observed === expected || (expected === false && observed === undefined)',
    '!hasExactDockerMountReadOnly(hostVolumeMount, false)',
    "!hasExactDockerMountReadOnly(hostPhaseMount, handle.phase !== 'bootstrap')",
    "hostVolumeMount?.['VolumeOptions']?.['NoCopy'] !== true",
    'hostMountByTarget.size !== 2',
    'mountByDestination.size !== 2',
    "volumeMount?.['RW'] !== true",
    "phaseMount?.['RW'] !== (handle.phase === 'bootstrap')",
    'assertExactVolumeAttachments([handle.id])',
  ]) {
    assert.match(bootstrap, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.equal(
    functionBody(bootstrap, 'hasExactDockerMountReadOnly').replace(/\s+/gu, ' ').trim(),
    "const observed = mount?.['ReadOnly']; return observed === expected || (expected === false && observed === undefined);",
  );
});

test('publication lock spans rename and marker, and every release is identity-bound', () => {
  const acquire = functionBody(bootstrap, 'acquirePublicationLock');
  for (const required of [
    'constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW',
    "await handle.writeFile('local-pilot-publication-lock-v1')",
    'await handle.sync()',
    'stats.nlink !== 1n',
    '(stats.mode & 0o7777n) !== 0o600n',
    'parentStats.dev !== target.parentDev',
    'parentStats.ino !== target.parentIno',
    'await assertPublicationLock(identity)',
    'await syncDirectory(target.parent)',
  ]) {
    assert.match(acquire, new RegExp(escapeRegExp(required), 'u'));
  }

  const lockAssertion = functionBody(bootstrap, 'assertPublicationLock');
  for (const required of [
    'descriptorStats.dev !== lock.dev',
    'descriptorStats.ino !== lock.ino',
    'pathStats.dev !== lock.dev',
    'pathStats.ino !== lock.ino',
    'descriptorStats.nlink !== 1n',
    'pathStats.nlink !== 1n',
    '(parentStats.mode & 0o7777n) !== 0o700n',
    '(await realpath(lock.parent)) !== lock.parent',
  ]) {
    assert.match(lockAssertion, new RegExp(escapeRegExp(required), 'u'));
  }

  const release = functionBody(bootstrap, 'releasePublicationLock');
  const assertIndex = release.indexOf('await assertPublicationLock(lock)');
  const unlinkIndex = release.indexOf('await unlink(lock.path)');
  const syncIndex = release.indexOf('await syncDirectory(lock.parent)');
  const closeIndex = release.indexOf('await lock.handle.close()');
  assert.ok(assertIndex >= 0);
  assert.ok(unlinkIndex > assertIndex);
  assert.ok(syncIndex > unlinkIndex);
  assert.ok(closeIndex > syncIndex);
  assert.doesNotMatch(release, /\bfinally\b/u);

  const lockAcquire = bootstrap.indexOf('publicationLock = await acquirePublicationLock(target)');
  const preRenameLockCheck = bootstrap.indexOf('await assertPublicationLock(publicationLock)');
  const renameIndex = bootstrap.indexOf('await rename(stagingRoot.path, target.path)');
  const markerIndex = bootstrap.indexOf("phase: 'marker'", renameIndex);
  const postMarkerValidation = bootstrap.indexOf(
    'const afterMarker = await validateBundle',
    markerIndex,
  );
  const releaseIndex = bootstrap.indexOf(
    'await releasePublicationLock(publicationLock)',
    postMarkerValidation,
  );
  assert.ok(lockAcquire >= 0);
  assert.ok(preRenameLockCheck > lockAcquire);
  assert.ok(renameIndex > preRenameLockCheck);
  assert.ok(markerIndex > renameIndex);
  assert.ok(postMarkerValidation > markerIndex);
  assert.ok(releaseIndex > postMarkerValidation);

  const failureCleanup = functionBody(bootstrap, 'cleanupAfterFailure');
  assert.match(
    failureCleanup,
    /if \(publicationLock !== undefined\)[\s\S]*await releasePublicationLock\(publicationLock\)[\s\S]*publicationLock = undefined/u,
  );
});

test('sibling directory creation cleans even the pre-identity lstat failure path', () => {
  const createSibling = functionBody(bootstrap, 'createSiblingPrivateDirectory');
  const createIndex = createSibling.indexOf('root = await mkdtemp');
  const firstStatIndex = createSibling.indexOf('const initialStats = await lstat(root');
  const unrecordedCleanupIndex = createSibling.indexOf(
    'await removeUnrecordedNewEmptyPrivateDirectory(root, target, purpose)',
  );
  assert.ok(createIndex >= 0);
  assert.ok(firstStatIndex > createIndex);
  assert.ok(unrecordedCleanupIndex > firstStatIndex);
  assert.match(createSibling, /else if \(root !== undefined\)/u);

  const cleanup = functionBody(bootstrap, 'removeUnrecordedNewEmptyPrivateDirectory');
  for (const required of [
    'dirname(root) !== parent',
    '!basename(root).startsWith(prefix)',
    'basename(root).length !== prefix.length + 6',
    'parentStats.uid !== BigInt(uid)',
    'parentStats.gid !== BigInt(gid)',
    '(parentStats.mode & 0o7777n) !== 0o700n',
    'stats.uid !== BigInt(uid)',
    'stats.gid !== BigInt(gid)',
    '(stats.mode & 0o7777n) !== 0o700n',
    '(await realpath(parent)) !== parent',
    '(await realpath(root)) !== root',
    '(await readdir(root)).length !== 0',
    'await rmdir(root)',
    'await syncDirectory(parent)',
  ]) {
    assert.match(cleanup, new RegExp(escapeRegExp(required), 'u'));
  }
});

function runBootstrap(environment) {
  const env = { ...process.env };
  for (const name of [
    'PA_LOCAL_PILOT_SYNTHETIC_ACK',
    'PA_LOCAL_PILOT_BOOTSTRAP_ACK',
    'PA_LOCAL_PILOT_BUNDLE_TARGET',
  ]) {
    delete env[name];
  }
  Object.assign(env, environment);
  return spawnSync(process.execPath, ['scripts/local-pilot-bootstrap.live.mjs'], {
    cwd: process.cwd(),
    env,
    encoding: 'utf8',
    timeout: 5_000,
  });
}

function functionBody(source, name) {
  const match = new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{`, 'u').exec(source);
  assert.notEqual(match, null, `missing function ${name}`);
  const start = match.index + match[0].length;
  let depth = 1;
  for (let offset = start; offset < source.length; offset += 1) {
    if (source[offset] === '{') depth += 1;
    if (source[offset] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, offset);
  }
  assert.fail(`unterminated function ${name}`);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
