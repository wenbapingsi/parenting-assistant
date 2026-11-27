import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  lstat,
  mkdtemp,
  open,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { TextDecoder } from 'node:util';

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
  localPilotVolumeMarker,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
  LOCAL_PILOT_VOLUME_MARKER,
  LOCAL_PILOT_VOLUME_NAME,
  LOCAL_PILOT_VOLUME_NONCE_LABEL,
  localPilotVolumeLabels,
  parseLocalPilotVolumeMarker,
} from '../infra/local-pilot/volume-contract.mjs';

const INIT_IMAGE = 'parenting-assistant-local-pilot-init:synthetic-v1';
const INIT_DOCKERFILE = 'infra/local-pilot-init/Dockerfile';
const POSTGRESQL_IMAGE =
  'pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21';
const PROJECT_NAME = 'parenting-assistant-local-pilot-v1';
const NETWORK_NAMES = Object.freeze([
  'parenting-assistant-local-pilot-data-v1',
  'parenting-assistant-local-pilot-app-ingress-v1',
  'parenting-assistant-local-pilot-frontend-v1',
]);
const TARGET_ENV = 'PA_LOCAL_PILOT_BUNDLE_TARGET';
const SYNTHETIC_ACK = 'SYNTHETIC_ONLY';
const BOOTSTRAP_ACK = 'CREATE_FRESH_SYNTHETIC_PILOT';
const UTF8 = new TextDecoder('utf-8', { fatal: true });

let stagingRoot;
let controlRoot;
let publishedRoot;
let volumeIntent;
let volumeIdentity;
let bootstrapContainer;
let markerContainer;
let validatedBundle;
let initializerImageId;
let initializerImagePolicy;
let publicationLock;
let succeeded = false;
let failureCode = 'LOCAL_PILOT_BOOTSTRAP_FAILED';
let cleanupFailed = false;

process.once('uncaughtException', redactUnhandledFailure);
process.once('unhandledRejection', redactUnhandledFailure);

if (
  process.argv.length !== 2 ||
  process.env['PA_LOCAL_PILOT_SYNTHETIC_ACK'] !== SYNTHETIC_ACK ||
  process.env['PA_LOCAL_PILOT_BOOTSTRAP_ACK'] !== BOOTSTRAP_ACK
) {
  fail('LOCAL_PILOT_BOOTSTRAP_ACK_REQUIRED');
}

try {
  const target = await validateTargetRoot(process.env[TARGET_ENV]);
  publicationLock = await acquirePublicationLock(target);
  await assertFixedResourcesAbsent();
  initializerImageId = buildInitializerImage();
  await assertFixedResourcesAbsent();

  const initializationNonce = randomBytes(32).toString('hex');
  stagingRoot = await createSiblingPrivateDirectory(target.path, 'staging');
  controlRoot = await createSiblingPrivateDirectory(target.path, 'control');
  volumeIdentity = createExactVolume(initializationNonce);

  bootstrapContainer = runInitializerContainer({
    name: initContainerName(initializationNonce, 'bootstrap'),
    phase: 'bootstrap',
    initializationNonce,
    outputRoot: stagingRoot.path,
  });
  const bundle = await validateBundle(stagingRoot.path, initializerImageId, initializationNonce);
  validatedBundle = bundle;
  await assertInitializerDidNotRetainSecrets(bootstrapContainer, stagingRoot.path);
  removeExactInitializerContainer(bootstrapContainer);
  bootstrapContainer = undefined;
  await assertPublicationLock(publicationLock);
  await assertTargetPublicationBoundary(target);
  await rename(stagingRoot.path, target.path);
  publishedRoot = Object.freeze({ ...stagingRoot, path: target.path, purpose: 'published' });
  await assertRootIdentity(publishedRoot);
  stagingRoot = undefined;
  await syncDirectory(target.parent);

  markerContainer = runInitializerContainer({
    name: initContainerName(initializationNonce, 'marker'),
    phase: 'marker',
    initializationNonce,
    publishedRoot: target.path,
  });
  await assertInitializerDidNotRetainSecrets(markerContainer, target.path);
  removeExactInitializerContainer(markerContainer);
  markerContainer = undefined;

  assertExactVolume(volumeIdentity, initializationNonce);
  assertVolumeMarker(initializerImageId, initializationNonce, bundle.receiptSha256);
  await assertRootIdentity(publishedRoot);
  const afterMarker = await validateBundle(
    publishedRoot.path,
    initializerImageId,
    initializationNonce,
  );
  if (afterMarker.receiptSha256 !== bundle.receiptSha256) {
    invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
  }
  await removeOwnedTree(controlRoot);
  controlRoot = undefined;
  await releasePublicationLock(publicationLock);
  publicationLock = undefined;
  succeeded = true;
} catch (error) {
  failureCode = isFixedFailure(error) ? error.message : 'LOCAL_PILOT_BOOTSTRAP_FAILED';
} finally {
  if (!succeeded) {
    await cleanupAfterFailure();
  }
}

if (!succeeded || cleanupFailed)
  fail(cleanupFailed ? 'LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED' : failureCode);
process.stdout.write('LOCAL_PILOT_BOOTSTRAP_OK\n');

async function validateTargetRoot(value) {
  try {
    if (
      typeof value !== 'string' ||
      !isAbsolute(value) ||
      normalize(value) !== value ||
      value.endsWith(sep) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(basename(value))
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
    }
    try {
      await lstat(value);
      invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_EXISTS');
    } catch (error) {
      if (isFixedFailure(error)) throw error;
      if (error?.code !== 'ENOENT') invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
    }
    const parent = dirname(value);
    if ((await realpath(parent)) !== parent) invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
    const parentStats = await lstat(parent, { bigint: true });
    const { uid, gid } = effectiveIdentity();
    if (
      !parentStats.isDirectory() ||
      parentStats.isSymbolicLink() ||
      parentStats.uid !== BigInt(uid) ||
      parentStats.gid !== BigInt(gid) ||
      (parentStats.mode & 0o7777n) !== 0o700n
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
    }
    const repositoryRoot = await realpath(process.cwd());
    const fromRepository = relative(repositoryRoot, value);
    if (
      fromRepository === '' ||
      (!fromRepository.startsWith(`..${sep}`) && fromRepository !== '..')
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
    }
    return Object.freeze({
      path: value,
      parent,
      parentDev: parentStats.dev,
      parentIno: parentStats.ino,
    });
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
  }
}

async function assertTargetPublicationBoundary(target) {
  const parentStats = await assertExactTargetParent(target);
  if (parentStats.dev !== target.parentDev || parentStats.ino !== target.parentIno) {
    invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
  }
  try {
    await lstat(target.path);
    invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_EXISTS');
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    if (error?.code !== 'ENOENT') invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
  }
}

async function assertExactTargetParent(target) {
  const { uid, gid } = effectiveIdentity();
  const parentStats = await lstat(target.parent, { bigint: true });
  if (
    !parentStats.isDirectory() ||
    parentStats.isSymbolicLink() ||
    parentStats.uid !== BigInt(uid) ||
    parentStats.gid !== BigInt(gid) ||
    (parentStats.mode & 0o7777n) !== 0o700n ||
    (await realpath(target.parent)) !== target.parent
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_TARGET_INVALID');
  }
  return parentStats;
}

async function acquirePublicationLock(target) {
  await assertTargetPublicationBoundary(target);
  const lockPath = join(target.parent, `.${basename(target.path)}.publication.lock`);
  let handle;
  let identity;
  try {
    handle = await open(
      lockPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    await handle.writeFile('local-pilot-publication-lock-v1');
    await handle.sync();
    const stats = await handle.stat({ bigint: true });
    const parentStats = await assertExactTargetParent(target);
    const { uid, gid } = effectiveIdentity();
    if (
      !stats.isFile() ||
      stats.nlink !== 1n ||
      stats.uid !== BigInt(uid) ||
      stats.gid !== BigInt(gid) ||
      (stats.mode & 0o7777n) !== 0o600n ||
      stats.size !== 31n ||
      parentStats.dev !== target.parentDev ||
      parentStats.ino !== target.parentIno
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_LOCK_INVALID');
    }
    identity = Object.freeze({
      path: lockPath,
      parent: target.parent,
      parentDev: target.parentDev,
      parentIno: target.parentIno,
      dev: stats.dev,
      ino: stats.ino,
      uid: stats.uid,
      gid: stats.gid,
      handle,
      state: { unlinked: false, synced: false, closed: false },
    });
    await assertPublicationLock(identity);
    await syncDirectory(target.parent);
    return identity;
  } catch (error) {
    let localCleanupFailed = false;
    if (identity !== undefined) {
      try {
        await releasePublicationLock(identity);
      } catch {
        localCleanupFailed = true;
      }
    } else if (handle !== undefined) {
      try {
        const { uid, gid } = effectiveIdentity();
        const stats = await handle.stat({ bigint: true });
        const pathStats = await lstat(lockPath, { bigint: true });
        const parentStats = await assertExactTargetParent(target);
        if (
          !stats.isFile() ||
          !pathStats.isFile() ||
          pathStats.isSymbolicLink() ||
          stats.dev !== pathStats.dev ||
          stats.ino !== pathStats.ino ||
          stats.nlink !== 1n ||
          pathStats.nlink !== 1n ||
          stats.uid !== BigInt(uid) ||
          stats.gid !== BigInt(gid) ||
          pathStats.uid !== BigInt(uid) ||
          pathStats.gid !== BigInt(gid) ||
          (stats.mode & 0o7777n) !== 0o600n ||
          (pathStats.mode & 0o7777n) !== 0o600n ||
          stats.size < 0n ||
          stats.size > 31n ||
          pathStats.size !== stats.size ||
          parentStats.dev !== target.parentDev ||
          parentStats.ino !== target.parentIno
        ) {
          invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
        }
        await unlink(lockPath);
        await syncDirectory(target.parent);
      } catch {
        localCleanupFailed = true;
      }
      try {
        await handle.close();
      } catch {
        localCleanupFailed = true;
      }
    }
    if (localCleanupFailed) invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
    if (isFixedFailure(error)) throw error;
    invalid('LOCAL_PILOT_BOOTSTRAP_LOCK_INVALID');
  }
}

async function assertPublicationLock(lock) {
  const { uid, gid } = effectiveIdentity();
  const descriptorStats = await lock.handle.stat({ bigint: true });
  const pathStats = await lstat(lock.path, { bigint: true });
  const parentStats = await lstat(lock.parent, { bigint: true });
  if (
    !descriptorStats.isFile() ||
    !pathStats.isFile() ||
    pathStats.isSymbolicLink() ||
    descriptorStats.dev !== lock.dev ||
    descriptorStats.ino !== lock.ino ||
    pathStats.dev !== lock.dev ||
    pathStats.ino !== lock.ino ||
    descriptorStats.nlink !== 1n ||
    pathStats.nlink !== 1n ||
    descriptorStats.uid !== lock.uid ||
    descriptorStats.gid !== lock.gid ||
    pathStats.uid !== lock.uid ||
    pathStats.gid !== lock.gid ||
    (descriptorStats.mode & 0o7777n) !== 0o600n ||
    (pathStats.mode & 0o7777n) !== 0o600n ||
    descriptorStats.size !== 31n ||
    pathStats.size !== 31n ||
    !parentStats.isDirectory() ||
    parentStats.isSymbolicLink() ||
    parentStats.uid !== BigInt(uid) ||
    parentStats.gid !== BigInt(gid) ||
    (parentStats.mode & 0o7777n) !== 0o700n ||
    parentStats.dev !== lock.parentDev ||
    parentStats.ino !== lock.parentIno ||
    (await realpath(lock.parent)) !== lock.parent
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_LOCK_INVALID');
  }
}

async function releasePublicationLock(lock) {
  if (!lock.state.unlinked) {
    await assertPublicationLock(lock);
    await unlink(lock.path);
    lock.state.unlinked = true;
  }
  if (!lock.state.synced) {
    await syncDirectory(lock.parent);
    lock.state.synced = true;
  }
  if (!lock.state.closed) {
    await lock.handle.close();
    lock.state.closed = true;
  }
}

function effectiveIdentity() {
  if (
    typeof process.getuid !== 'function' ||
    typeof process.geteuid !== 'function' ||
    typeof process.getgid !== 'function' ||
    typeof process.getegid !== 'function' ||
    process.getuid() !== process.geteuid() ||
    process.getgid() !== process.getegid() ||
    process.geteuid() === 0 ||
    process.getegid() === 0 ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_IDENTITY_INVALID');
  }
  return Object.freeze({ uid: process.geteuid(), gid: process.getegid() });
}

async function createSiblingPrivateDirectory(target, purpose) {
  let root;
  let identity;
  try {
    root = await mkdtemp(join(dirname(target), `.${basename(target)}.${purpose}-`));
    const initialStats = await lstat(root, { bigint: true });
    const parent = dirname(root);
    const parentStats = await lstat(parent, { bigint: true });
    identity = Object.freeze({
      path: root,
      purpose,
      parent,
      dev: initialStats.dev,
      ino: initialStats.ino,
      parentDev: parentStats.dev,
      parentIno: parentStats.ino,
    });
    await chmod(root, 0o700);
    await assertRootIdentity(identity);
    if ((await readdir(root)).length !== 0) {
      invalid('LOCAL_PILOT_BOOTSTRAP_STAGING_INVALID');
    }
    return identity;
  } catch (error) {
    let localCleanupFailed = false;
    if (identity !== undefined) {
      await removeNewEmptyPrivateDirectory(identity).catch(() => {
        localCleanupFailed = true;
      });
    } else if (root !== undefined) {
      await removeUnrecordedNewEmptyPrivateDirectory(root, target, purpose).catch(() => {
        localCleanupFailed = true;
      });
    }
    if (localCleanupFailed) invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
    if (isFixedFailure(error)) throw error;
    invalid('LOCAL_PILOT_BOOTSTRAP_STAGING_INVALID');
  }
}

async function removeUnrecordedNewEmptyPrivateDirectory(root, target, purpose) {
  const parent = dirname(target);
  const prefix = `.${basename(target)}.${purpose}-`;
  const { uid, gid } = effectiveIdentity();
  const parentStats = await lstat(parent, { bigint: true });
  const stats = await lstat(root, { bigint: true });
  if (
    dirname(root) !== parent ||
    !basename(root).startsWith(prefix) ||
    basename(root).length !== prefix.length + 6 ||
    !parentStats.isDirectory() ||
    parentStats.isSymbolicLink() ||
    parentStats.uid !== BigInt(uid) ||
    parentStats.gid !== BigInt(gid) ||
    (parentStats.mode & 0o7777n) !== 0o700n ||
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== 0o700n ||
    (await realpath(parent)) !== parent ||
    (await realpath(root)) !== root ||
    (await readdir(root)).length !== 0
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
  }
  await rmdir(root);
  await syncDirectory(parent);
}

async function removeNewEmptyPrivateDirectory(identity) {
  await assertRootIdentity(identity);
  if ((await readdir(identity.path)).length !== 0) {
    invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
  }
  await rmdir(identity.path);
  await syncDirectory(identity.parent);
}

async function assertFixedResourcesAbsent() {
  const volumes = docker([
    'volume',
    'ls',
    '--quiet',
    '--filter',
    `name=^${LOCAL_PILOT_VOLUME_NAME}$`,
  ])
    .stdout.trim()
    .split('\n')
    .filter(Boolean);
  const containers = docker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `label=com.docker.compose.project=${PROJECT_NAME}`,
  ])
    .stdout.trim()
    .split('\n')
    .filter(Boolean);
  const reservedContainers = [
    `^/${PROJECT_NAME}-pilot-api-1$`,
    `^/${PROJECT_NAME}-pilot-ingress-1$`,
    `^/${PROJECT_NAME}-postgresql-1$`,
    '^/parenting-assistant-local-pilot-init-',
  ].flatMap((namePattern) =>
    docker(['container', 'ls', '--all', '--no-trunc', '--quiet', '--filter', `name=${namePattern}`])
      .stdout.trim()
      .split('\n')
      .filter(Boolean),
  );
  const networks = NETWORK_NAMES.flatMap((networkName) =>
    docker(['network', 'ls', '--quiet', '--filter', `name=^${networkName}$`])
      .stdout.trim()
      .split('\n')
      .filter(Boolean),
  );
  if (
    volumes.length !== 0 ||
    containers.length !== 0 ||
    reservedContainers.length !== 0 ||
    networks.length !== 0
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_RESOURCES_EXIST');
  }
}

function buildInitializerImage() {
  const result = spawnSync(
    'docker',
    ['build', '--file', INIT_DOCKERFILE, '--tag', INIT_IMAGE, '.'],
    {
      cwd: process.cwd(),
      env: process.env,
      stdio: 'ignore',
      timeout: 600_000,
    },
  );
  if (result.error !== undefined || result.signal !== null || result.status !== 0) {
    invalid('LOCAL_PILOT_BOOTSTRAP_IMAGE_FAILED');
  }
  const image = dockerJson(['image', 'inspect', INIT_IMAGE]);
  if (
    !Array.isArray(image) ||
    image.length !== 1 ||
    !/^sha256:[a-f0-9]{64}$/u.test(image[0]?.['Id'] ?? '') ||
    image[0]?.['Config']?.['Labels']?.['com.parenting-assistant.data-class'] !== 'synthetic-only' ||
    image[0]?.['Config']?.['Labels']?.['com.parenting-assistant.runtime-profile'] !==
      'local-pilot-synthetic-offline-init-v1'
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_IMAGE_FAILED');
  }
  initializerImagePolicy = Object.freeze({
    env: Object.freeze([...(image[0]?.['Config']?.['Env'] ?? [])]),
    labels: Object.freeze({ ...(image[0]?.['Config']?.['Labels'] ?? {}) }),
    entrypoint: Object.freeze([...(image[0]?.['Config']?.['Entrypoint'] ?? [])]),
    user: image[0]?.['Config']?.['User'] ?? '',
    workingDir: image[0]?.['Config']?.['WorkingDir'],
  });
  return image[0]['Id'];
}

function createExactVolume(initializationNonce) {
  const labels = localPilotVolumeLabels(initializationNonce);
  volumeIntent = Object.freeze({ initializationNonce, labels });
  const args = ['volume', 'create', '--driver', 'local'];
  for (const [name, value] of Object.entries(labels)) {
    args.push('--label', `${name}=${value}`);
  }
  args.push(LOCAL_PILOT_VOLUME_NAME);
  const created = docker(args).stdout.trim();
  if (created !== LOCAL_PILOT_VOLUME_NAME) invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_FAILED');
  const inspected = assertExactVolume(undefined, initializationNonce);
  return Object.freeze({ createdAt: inspected['CreatedAt'], labels });
}

function assertExactVolume(identity, initializationNonce) {
  const inspected = dockerJson(['volume', 'inspect', LOCAL_PILOT_VOLUME_NAME]);
  if (!Array.isArray(inspected) || inspected.length !== 1) {
    invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_INVALID');
  }
  const volume = inspected[0];
  const expectedLabels = localPilotVolumeLabels(initializationNonce);
  if (
    volume?.['Name'] !== LOCAL_PILOT_VOLUME_NAME ||
    volume?.['Driver'] !== 'local' ||
    volume?.['Scope'] !== 'local' ||
    !isEmptyRecord(volume?.['Options']) ||
    typeof volume?.['Mountpoint'] !== 'string' ||
    !isAbsolute(volume['Mountpoint']) ||
    typeof volume?.['CreatedAt'] !== 'string' ||
    !exactRecord(volume?.['Labels'], expectedLabels) ||
    (identity !== undefined && volume['CreatedAt'] !== identity.createdAt)
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_INVALID');
  }
  return volume;
}

function runInitializerContainer(input) {
  const { uid, gid } = effectiveIdentity();
  if (!/^sha256:[a-f0-9]{64}$/u.test(initializerImageId ?? '')) {
    invalid('LOCAL_PILOT_BOOTSTRAP_IMAGE_FAILED');
  }
  const phaseCapabilities =
    input.phase === 'bootstrap'
      ? ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID']
      : ['CHOWN', 'DAC_OVERRIDE', 'FOWNER'];
  const handle = {
    id: undefined,
    name: input.name,
    phase: input.phase,
    initializationNonce: input.initializationNonce,
    outputRoot: input.outputRoot,
    publishedRoot: input.publishedRoot,
    capabilities: Object.freeze(phaseCapabilities.map((value) => `CAP_${value}`).sort()),
    stdout: '',
    stderr: '',
  };
  if (input.phase === 'bootstrap') bootstrapContainer = handle;
  else markerContainer = handle;

  const args = [
    'container',
    'create',
    '--name',
    input.name,
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--pids-limit=128',
    '--memory=768m',
    '--cpus=1.00',
    '--shm-size=128m',
    '--label',
    `com.parenting-assistant.local-pilot.initialization-nonce=${input.initializationNonce}`,
    '--label',
    `com.parenting-assistant.local-pilot.initialization-phase=${input.phase}`,
    '--env',
    `PA_LOCAL_PILOT_INIT_NONCE=${input.initializationNonce}`,
    '--env',
    `PA_LOCAL_PILOT_INIT_IMAGE_ID=${initializerImageId}`,
    '--env',
    `PA_LOCAL_PILOT_OUTPUT_UID=${uid}`,
    '--env',
    `PA_LOCAL_PILOT_OUTPUT_GID=${gid}`,
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777',
    '--tmpfs',
    '/run/parenting-pilot-init:rw,noexec,nosuid,nodev,size=8m,mode=0700,uid=0,gid=0',
    '--mount',
    `type=volume,source=${LOCAL_PILOT_VOLUME_NAME},target=/var/lib/postgresql/data,volume-nocopy`,
  ];
  for (const capability of phaseCapabilities) args.push('--cap-add', capability);
  if (input.phase === 'bootstrap') {
    args.push('--mount', `type=bind,source=${input.outputRoot},target=/output`);
  } else {
    args.push('--mount', `type=bind,source=${input.publishedRoot},target=/published,readonly`);
  }
  args.push(initializerImageId);
  if (input.phase === 'marker') args.push('write-marker');

  const createdId = docker(args).stdout.trim();
  if (!/^[a-f0-9]{64}$/u.test(createdId)) {
    invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_FAILED');
  }
  handle.id = createdId;
  assertExactInitializerContainer(handle, true, 'created');

  const result = docker(['container', 'start', '--attach', createdId], 240_000);
  handle.stdout = result.stdout;
  handle.stderr = result.stderr;
  const expectedOutput =
    input.phase === 'bootstrap' ? 'LOCAL_PILOT_OFFLINE_INIT_OK' : 'LOCAL_PILOT_OFFLINE_MARKER_OK';
  if (result.stdout !== `${expectedOutput}\n` || result.stderr !== '') {
    invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_FAILED');
  }
  const inspected = dockerJson(['container', 'inspect', createdId]);
  const container = inspected?.[0];
  const labels = container?.['Config']?.['Labels'];
  if (
    !Array.isArray(inspected) ||
    inspected.length !== 1 ||
    container?.['Id'] !== createdId ||
    container?.['Name'] !== `/${input.name}` ||
    container?.['Image'] !== initializerImageId ||
    container?.['Config']?.['Image'] !== initializerImageId ||
    container?.['HostConfig']?.['NetworkMode'] !== 'none' ||
    container?.['HostConfig']?.['ReadonlyRootfs'] !== true ||
    container?.['State']?.['Running'] !== false ||
    container?.['State']?.['ExitCode'] !== 0 ||
    labels?.['com.parenting-assistant.local-pilot.initialization-nonce'] !==
      input.initializationNonce ||
    labels?.['com.parenting-assistant.local-pilot.initialization-phase'] !== input.phase
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_INVALID');
  }
  assertExactInitializerContainer(handle, false, 'exited');
  return handle;
}

function removeExactInitializerContainer(handle) {
  assertExactInitializerContainer(handle, false, 'exited');
  const removed = docker(['container', 'rm', handle.id]).stdout.trim();
  if (removed !== handle.id && removed !== handle.name) {
    invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_CLEANUP_FAILED');
  }
  assertExactVolumeAttachments([]);
}

function assertExactInitializerContainer(handle, allowRunning = false, expectedState) {
  const inspected = dockerJson(['container', 'inspect', handle.id]);
  const container = inspected?.[0];
  const mounts = container?.['Mounts'];
  const mountByDestination = new Map(
    Array.isArray(mounts) ? mounts.map((mount) => [mount?.['Destination'], mount]) : [],
  );
  const volumeMount = mountByDestination.get('/var/lib/postgresql/data');
  const phaseMount = mountByDestination.get(
    handle.phase === 'bootstrap' ? '/output' : '/published',
  );
  const expectedPhaseSource =
    handle.phase === 'bootstrap' ? handle.outputRoot : handle.publishedRoot;
  const hostMounts = container?.['HostConfig']?.['Mounts'];
  const hostMountByTarget = new Map(
    Array.isArray(hostMounts) ? hostMounts.map((mount) => [mount?.['Target'], mount]) : [],
  );
  const hostVolumeMount = hostMountByTarget.get('/var/lib/postgresql/data');
  const hostPhaseMount = hostMountByTarget.get(
    handle.phase === 'bootstrap' ? '/output' : '/published',
  );
  const expectedEnvironment = environmentRecord(initializerImagePolicy?.env);
  Object.assign(expectedEnvironment, {
    PA_LOCAL_PILOT_INIT_NONCE: handle.initializationNonce,
    PA_LOCAL_PILOT_INIT_IMAGE_ID: initializerImageId,
    PA_LOCAL_PILOT_OUTPUT_UID: String(effectiveIdentity().uid),
    PA_LOCAL_PILOT_OUTPUT_GID: String(effectiveIdentity().gid),
  });
  const expectedLabels = {
    ...initializerImagePolicy?.labels,
    'com.parenting-assistant.local-pilot.initialization-nonce': handle.initializationNonce,
    'com.parenting-assistant.local-pilot.initialization-phase': handle.phase,
  };
  const tmpfs = container?.['HostConfig']?.['Tmpfs'];
  if (
    !Array.isArray(inspected) ||
    inspected.length !== 1 ||
    container?.['Id'] !== handle.id ||
    container?.['Name'] !== `/${handle.name}` ||
    container?.['Image'] !== initializerImageId ||
    container?.['Config']?.['Image'] !== initializerImageId ||
    !exactRecord(environmentRecord(container?.['Config']?.['Env']), expectedEnvironment) ||
    !exactRecord(container?.['Config']?.['Labels'], expectedLabels) ||
    container?.['Config']?.['User'] !== initializerImagePolicy?.user ||
    container?.['Config']?.['WorkingDir'] !== initializerImagePolicy?.workingDir ||
    container?.['Config']?.['Entrypoint']?.join('\n') !==
      initializerImagePolicy?.entrypoint.join('\n') ||
    container?.['Config']?.['Cmd']?.join('\n') !==
      (handle.phase === 'bootstrap' ? 'bootstrap' : 'write-marker') ||
    container?.['Config']?.['Tty'] !== false ||
    container?.['Config']?.['OpenStdin'] !== false ||
    container?.['Config']?.['StdinOnce'] !== false ||
    container?.['HostConfig']?.['NetworkMode'] !== 'none' ||
    (!allowRunning && container?.['State']?.['Running'] !== false) ||
    (expectedState === 'created' && container?.['State']?.['Status'] !== 'created') ||
    (expectedState === 'exited' && container?.['State']?.['Status'] !== 'exited') ||
    container?.['HostConfig']?.['ReadonlyRootfs'] !== true ||
    container?.['HostConfig']?.['Privileged'] !== false ||
    container?.['HostConfig']?.['PublishAllPorts'] !== false ||
    !isEmptyRecord(container?.['HostConfig']?.['PortBindings']) ||
    !hasNoPublishedPorts(container?.['NetworkSettings']?.['Ports']) ||
    container?.['HostConfig']?.['PidsLimit'] !== 128 ||
    container?.['HostConfig']?.['Memory'] !== 768 * 1_024 * 1_024 ||
    container?.['HostConfig']?.['NanoCpus'] !== 1_000_000_000 ||
    container?.['HostConfig']?.['ShmSize'] !== 128 * 1_024 * 1_024 ||
    container?.['HostConfig']?.['CapDrop']?.join('\n') !== 'ALL' ||
    [...(container?.['HostConfig']?.['CapAdd'] ?? [])].sort().join('\n') !==
      handle.capabilities.join('\n') ||
    !container?.['HostConfig']?.['SecurityOpt']?.includes('no-new-privileges:true') ||
    !exactRecord(tmpfs, {
      '/tmp': 'rw,noexec,nosuid,nodev,size=16m,mode=1777',
      '/run/parenting-pilot-init': 'rw,noexec,nosuid,nodev,size=8m,mode=0700,uid=0,gid=0',
    }) ||
    container?.['Config']?.['Labels']?.[
      'com.parenting-assistant.local-pilot.initialization-nonce'
    ] !== handle.initializationNonce ||
    container?.['Config']?.['Labels']?.[
      'com.parenting-assistant.local-pilot.initialization-phase'
    ] !== handle.phase ||
    hostMountByTarget.size !== 2 ||
    hostVolumeMount?.['Type'] !== 'volume' ||
    hostVolumeMount?.['Source'] !== LOCAL_PILOT_VOLUME_NAME ||
    hostVolumeMount?.['Target'] !== '/var/lib/postgresql/data' ||
    !hasExactDockerMountReadOnly(hostVolumeMount, false) ||
    hostVolumeMount?.['VolumeOptions']?.['NoCopy'] !== true ||
    hostPhaseMount?.['Type'] !== 'bind' ||
    !isExactDockerBindSource(hostPhaseMount?.['Source'], expectedPhaseSource) ||
    hostPhaseMount?.['Target'] !== (handle.phase === 'bootstrap' ? '/output' : '/published') ||
    !hasExactDockerMountReadOnly(hostPhaseMount, handle.phase !== 'bootstrap') ||
    mountByDestination.size !== 2 ||
    volumeMount?.['Type'] !== 'volume' ||
    volumeMount?.['Name'] !== LOCAL_PILOT_VOLUME_NAME ||
    volumeMount?.['RW'] !== true ||
    phaseMount?.['Type'] !== 'bind' ||
    !isExactDockerBindSource(phaseMount?.['Source'], expectedPhaseSource) ||
    phaseMount?.['RW'] !== (handle.phase === 'bootstrap')
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_INVALID');
  }
  assertExactVolumeAttachments([handle.id]);
}

function isExactDockerBindSource(observed, expected) {
  return observed === expected || observed === `/host_mnt${expected}`;
}

function hasExactDockerMountReadOnly(mount, expected) {
  const observed = mount?.['ReadOnly'];
  return observed === expected || (expected === false && observed === undefined);
}

function assertExactVolumeAttachments(expectedIds) {
  const actual = docker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `volume=${LOCAL_PILOT_VOLUME_NAME}`,
  ])
    .stdout.trim()
    .split('\n')
    .filter(Boolean)
    .sort();
  if (actual.join('\n') !== [...expectedIds].sort().join('\n')) {
    invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_IN_USE');
  }
}

async function validateBundle(root, expectedImageId, initializationNonce) {
  const { uid, gid } = effectiveIdentity();
  await assertPrivateDirectory(root, uid, gid, LOCAL_PILOT_BUNDLE_ENTRIES);
  const secretRoot = resolve(root, 'runtime-secrets');
  const recoverySecretRoot = resolve(root, 'recovery-secrets');
  const proofRoot = resolve(root, 'one-time-proofs');
  await assertPrivateDirectory(
    secretRoot,
    uid,
    gid,
    LOCAL_PILOT_SECRET_FILES.map(({ basename: name }) => name).sort(),
  );
  await assertPrivateDirectory(
    recoverySecretRoot,
    uid,
    gid,
    LOCAL_PILOT_RECOVERY_SECRET_FILES.map(({ basename: name }) => name).sort(),
  );
  await assertPrivateDirectory(proofRoot, uid, gid, LOCAL_PILOT_PROOF_BASENAMES);
  for (const file of LOCAL_PILOT_SECRET_FILES) {
    const secret = await readStablePrivateFile(
      resolve(secretRoot, file.basename),
      uid,
      gid,
      file.maxBytes,
    );
    secret.fill(0);
  }
  for (const file of LOCAL_PILOT_RECOVERY_SECRET_FILES) {
    const secret = await readStablePrivateFile(
      resolve(recoverySecretRoot, file.basename),
      uid,
      gid,
      file.maxBytes,
    );
    secret.fill(0);
  }

  const receiptBytes = await readStablePrivateFile(
    resolve(root, 'receipt.json'),
    uid,
    gid,
    LOCAL_PILOT_RECEIPT_BYTES,
  );
  const completeBytes = await readStablePrivateFile(resolve(root, 'COMPLETE'), uid, gid, 512);
  let husbandProof;
  let husbandUnusedProof;
  let wifeProof;
  try {
    const receipt = parseLocalPilotInitializationReceipt(UTF8.decode(receiptBytes));
    if (
      receipt.initializerImageId !== expectedImageId ||
      receipt.initializationNonce !== initializationNonce ||
      UTF8.decode(completeBytes) !==
        localPilotCompleteMarker(expectedImageId, initializationNonce, receipt.receiptSha256)
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
    }
    const now = Date.now();
    if (
      Date.parse(receipt.husbandExpiresAt) < now + 60_000 ||
      Date.parse(receipt.husbandUnusedExpiresAt) < now + 60_000 ||
      Date.parse(receipt.wifeExpiresAt) < now + 60_000 ||
      Date.parse(receipt.husbandExpiresAt) > now + 15 * 60_000 ||
      Date.parse(receipt.husbandUnusedExpiresAt) > now + 15 * 60_000 ||
      Date.parse(receipt.wifeExpiresAt) > now + 15 * 60_000
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
    }
    husbandProof = await readStablePrivateFile(
      resolve(proofRoot, 'husband.proof'),
      uid,
      gid,
      2_048,
    );
    husbandUnusedProof = await readStablePrivateFile(
      resolve(proofRoot, 'husband-unused.proof'),
      uid,
      gid,
      2_048,
    );
    wifeProof = await readStablePrivateFile(resolve(proofRoot, 'wife.proof'), uid, gid, 2_048);
    const husband = UTF8.decode(husbandProof);
    const husbandUnused = UTF8.decode(husbandUnusedProof);
    const wife = UTF8.decode(wifeProof);
    if (
      new Set([husband, husbandUnused, wife]).size !== 3 ||
      !isExactProof(husband) ||
      !isExactProof(husbandUnused) ||
      !isExactProof(wife)
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
    }
    await assertPrivateDirectory(root, uid, gid, LOCAL_PILOT_BUNDLE_ENTRIES);
    await assertPrivateDirectory(
      secretRoot,
      uid,
      gid,
      LOCAL_PILOT_SECRET_FILES.map(({ basename: name }) => name).sort(),
    );
    await assertPrivateDirectory(
      recoverySecretRoot,
      uid,
      gid,
      LOCAL_PILOT_RECOVERY_SECRET_FILES.map(({ basename: name }) => name).sort(),
    );
    await assertPrivateDirectory(proofRoot, uid, gid, LOCAL_PILOT_PROOF_BASENAMES);
    return receipt;
  } finally {
    husbandProof?.fill(0);
    husbandUnusedProof?.fill(0);
    wifeProof?.fill(0);
    receiptBytes.fill(0);
    completeBytes.fill(0);
  }
}

async function assertInitializerDidNotRetainSecrets(handle, root) {
  const { uid, gid } = effectiveIdentity();
  const needles = [];
  const haystacks = [];
  try {
    for (const file of LOCAL_PILOT_SECRET_FILES) {
      const value = await readStablePrivateFile(
        resolve(root, 'runtime-secrets', file.basename),
        uid,
        gid,
        file.maxBytes,
      );
      needles.push(value);
      if (file.basename === 'database-url') {
        try {
          const password = new URL(UTF8.decode(value)).password;
          if (password.length >= 16) needles.push(Buffer.from(password, 'utf8'));
        } catch {
          invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
        }
      }
      if (file.basename === 'paf2-keyring.json') {
        try {
          const keyring = JSON.parse(UTF8.decode(value));
          for (const key of keyring?.keys ?? []) {
            if (typeof key?.masterKey === 'string' && key.masterKey.length >= 16) {
              needles.push(Buffer.from(key.masterKey, 'utf8'));
            }
          }
        } catch {
          invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
        }
      }
    }
    for (const file of LOCAL_PILOT_RECOVERY_SECRET_FILES) {
      const value = await readStablePrivateFile(
        resolve(root, 'recovery-secrets', file.basename),
        uid,
        gid,
        file.maxBytes,
      );
      needles.push(value);
      if (file.basename === 'database-url') {
        try {
          const password = new URL(UTF8.decode(value)).password;
          if (password.length >= 16) needles.push(Buffer.from(password, 'utf8'));
        } catch {
          invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
        }
      }
    }
    for (const proof of LOCAL_PILOT_PROOF_BASENAMES) {
      needles.push(
        await readStablePrivateFile(resolve(root, 'one-time-proofs', proof), uid, gid, 2_048),
      );
    }
    const logs = docker(['container', 'logs', handle.id]);
    const inspection = docker(['container', 'inspect', handle.id]);
    const expectedOutput =
      handle.phase === 'bootstrap'
        ? 'LOCAL_PILOT_OFFLINE_INIT_OK\n'
        : 'LOCAL_PILOT_OFFLINE_MARKER_OK\n';
    if (
      handle.stdout !== expectedOutput ||
      handle.stderr !== '' ||
      logs.stdout !== expectedOutput ||
      logs.stderr !== ''
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_INVALID');
    }
    haystacks.push(
      ...[handle.stdout, handle.stderr, logs.stdout, logs.stderr, inspection.stdout].map((value) =>
        Buffer.from(value, 'utf8'),
      ),
    );
    if (
      needles.some(
        (needle) =>
          needle.byteLength >= 16 && haystacks.some((haystack) => haystack.includes(needle)),
      )
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_SECRET_LEAK');
    }
  } finally {
    for (const value of needles) value.fill(0);
    for (const value of haystacks) value.fill(0);
  }
}

async function assertPrivateDirectory(path, uid, gid, expectedEntries) {
  const stats = await lstat(path, { bigint: true });
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== 0o700n ||
    (await realpath(path)) !== path ||
    (await readdir(path)).sort().join('\n') !== [...expectedEntries].sort().join('\n')
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
  }
}

async function readStablePrivateFile(path, uid, gid, maxBytes) {
  let handle;
  let value;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await handle.stat({ bigint: true });
    if (
      !before.isFile() ||
      before.nlink !== 1n ||
      before.uid !== BigInt(uid) ||
      before.gid !== BigInt(gid) ||
      (before.mode & 0o7777n) !== 0o400n ||
      before.size < 1n ||
      before.size > BigInt(maxBytes)
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
    }
    value = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.nlink !== after.nlink ||
      before.size !== after.size ||
      before.mode !== after.mode ||
      before.uid !== after.uid ||
      before.gid !== after.gid ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      value.byteLength !== Number(before.size)
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
    }
    return value;
  } catch (error) {
    value?.fill(0);
    if (isFixedFailure(error)) throw error;
    invalid('LOCAL_PILOT_BOOTSTRAP_OUTPUT_INVALID');
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function assertVolumeMarker(expectedImageId, initializationNonce, receiptSha256) {
  const expectedMarker = localPilotVolumeMarker(
    expectedImageId,
    initializationNonce,
    receiptSha256,
  );
  const probeNonce = randomBytes(8).toString('hex');
  const probeName = `parenting-assistant-local-pilot-marker-probe-${probeNonce}`;
  const probeValue = `marker-${probeNonce}`;
  let marker;
  assertExactVolumeAttachments([]);
  try {
    marker = docker([
      'run',
      '--rm',
      '--pull=never',
      '--name',
      probeName,
      '--label',
      `com.parenting-assistant.local-pilot.probe=${probeValue}`,
      '--network=none',
      '--read-only',
      '--user=999:999',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--pids-limit=32',
      '--memory=64m',
      '--mount',
      `type=volume,source=${LOCAL_PILOT_VOLUME_NAME},target=/var/lib/postgresql/data,readonly,volume-nocopy`,
      '--entrypoint=/bin/sh',
      POSTGRESQL_IMAGE,
      '-ceu',
      `data=/var/lib/postgresql/data
marker="$data/${LOCAL_PILOT_VOLUME_MARKER}"
[ -f "$data/pg_hba.conf" ] && [ ! -L "$data/pg_hba.conf" ]
[ "$(stat -c '%u:%g:%a:%h:%s' "$data/pg_hba.conf")" = '999:999:600:1:${LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES}' ]
printf '%s  %s\n' '${LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256}' "$data/pg_hba.conf" | sha256sum --check --strict --status
[ -f "$data/postgresql.conf" ] && [ ! -L "$data/postgresql.conf" ]
[ "$(stat -c '%u:%g:%a:%h:%s' "$data/postgresql.conf")" = '999:999:600:1:${LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES}' ]
printf '%s  %s\n' '${LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256}' "$data/postgresql.conf" | sha256sum --check --strict --status
[ -f "$marker" ] && [ ! -L "$marker" ]
[ "$(stat -c '%u:%g:%a:%h:%s' "$marker")" = '999:999:400:1:${Buffer.byteLength(expectedMarker, 'utf8')}' ]
[ "$(wc -l < "$marker")" -eq 0 ]
cat "$marker"`,
    ]).stdout.trim();
  } finally {
    cleanupExactMarkerProbe(probeName, probeValue);
    assertExactVolumeAttachments([]);
  }
  const parsed = parseLocalPilotVolumeMarker(marker);
  if (
    parsed.initializerImageId !== expectedImageId ||
    parsed.initializationNonce !== initializationNonce ||
    parsed.receiptSha256 !== receiptSha256
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_INVALID');
  }
}

function cleanupExactMarkerProbe(name, expectedProbeValue) {
  const ids = docker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `name=^/${name}$`,
  ])
    .stdout.trim()
    .split('\n')
    .filter(Boolean);
  if (ids.length === 0) return;
  if (ids.length !== 1 || !/^[a-f0-9]{64}$/u.test(ids[0])) {
    invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_INVALID');
  }
  const inspected = dockerJson(['container', 'inspect', ids[0]]);
  const container = inspected?.[0];
  const hostMounts = container?.['HostConfig']?.['Mounts'];
  const hostMount = Array.isArray(hostMounts)
    ? hostMounts.find((mount) => mount?.['Target'] === '/var/lib/postgresql/data')
    : undefined;
  if (
    !Array.isArray(inspected) ||
    inspected.length !== 1 ||
    container?.['Id'] !== ids[0] ||
    container?.['Name'] !== `/${name}` ||
    container?.['Config']?.['Image'] !== POSTGRESQL_IMAGE ||
    container?.['Config']?.['Labels']?.['com.parenting-assistant.local-pilot.probe'] !==
      expectedProbeValue ||
    container?.['HostConfig']?.['NetworkMode'] !== 'none' ||
    container?.['HostConfig']?.['ReadonlyRootfs'] !== true ||
    !Array.isArray(hostMounts) ||
    hostMounts.length !== 1 ||
    hostMount?.['Type'] !== 'volume' ||
    hostMount?.['Source'] !== LOCAL_PILOT_VOLUME_NAME ||
    hostMount?.['Target'] !== '/var/lib/postgresql/data' ||
    hostMount?.['ReadOnly'] !== true ||
    hostMount?.['VolumeOptions']?.['NoCopy'] !== true
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_INVALID');
  }
  const removed = docker(['container', 'rm', '--force', ids[0]]).stdout.trim();
  if (removed !== ids[0] && removed !== name) {
    invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_INVALID');
  }
}

async function syncDirectory(path) {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function cleanupAfterFailure() {
  const nonce =
    volumeIdentity?.labels?.[LOCAL_PILOT_VOLUME_NONCE_LABEL] ?? volumeIntent?.initializationNonce;
  for (const handle of [markerContainer, bootstrapContainer]) {
    if (handle === undefined || typeof nonce !== 'string') continue;
    try {
      if (handle.initializationNonce !== nonce) {
        invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_INVALID');
      }
      const resolvedHandle = resolveExactInitializerHandle(handle);
      if (resolvedHandle === undefined) continue;
      assertExactInitializerContainer(resolvedHandle, true);
      const removed = docker(['container', 'rm', '--force', resolvedHandle.id]).stdout.trim();
      if (removed !== resolvedHandle.id && removed !== resolvedHandle.name) {
        invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_CLEANUP_FAILED');
      }
    } catch {
      cleanupFailed = true;
    }
  }
  for (const path of [publishedRoot, stagingRoot, controlRoot]) {
    if (path === undefined) continue;
    try {
      await removeOwnedTree(path, nonce);
    } catch {
      cleanupFailed = true;
    }
  }
  if (volumeIntent !== undefined && typeof nonce === 'string') {
    try {
      const names = docker([
        'volume',
        'ls',
        '--quiet',
        '--filter',
        `name=^${LOCAL_PILOT_VOLUME_NAME}$`,
      ])
        .stdout.trim()
        .split('\n')
        .filter(Boolean);
      if (names.length > 1 || (names.length === 1 && names[0] !== LOCAL_PILOT_VOLUME_NAME)) {
        invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_CLEANUP_FAILED');
      }
      if (names.length === 1) {
        assertExactVolume(volumeIdentity, nonce);
        assertExactVolumeAttachments([]);
        const removed = docker(['volume', 'rm', LOCAL_PILOT_VOLUME_NAME]).stdout.trim();
        if (removed !== LOCAL_PILOT_VOLUME_NAME) {
          invalid('LOCAL_PILOT_BOOTSTRAP_VOLUME_CLEANUP_FAILED');
        }
      }
    } catch {
      cleanupFailed = true;
    }
  }
  if (publicationLock !== undefined) {
    try {
      await releasePublicationLock(publicationLock);
      publicationLock = undefined;
    } catch {
      cleanupFailed = true;
    }
  }
}

function resolveExactInitializerHandle(handle) {
  if (/^[a-f0-9]{64}$/u.test(handle.id ?? '')) return handle;
  const ids = docker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `name=^/${handle.name}$`,
  ])
    .stdout.trim()
    .split('\n')
    .filter(Boolean);
  if (ids.length === 0) return undefined;
  if (ids.length !== 1 || !/^[a-f0-9]{64}$/u.test(ids[0])) {
    invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_CLEANUP_FAILED');
  }
  handle.id = ids[0];
  return handle;
}

async function removeOwnedTree(identity, initializationNonce) {
  await assertRootIdentity(identity);
  const { uid, gid } = effectiveIdentity();
  if (identity.purpose === 'control') {
    if ((await readdir(identity.path)).length !== 0) {
      invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
    }
  } else if (identity.purpose === 'published') {
    if (
      typeof initializationNonce !== 'string' ||
      validatedBundle?.initializationNonce !== initializationNonce
    ) {
      invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
    }
    const current = await validateBundle(identity.path, initializerImageId, initializationNonce);
    if (current.receiptSha256 !== validatedBundle.receiptSha256) {
      invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
    }
  } else if (identity.purpose === 'staging') {
    await assertKnownPartialBundle(identity.path, uid, gid);
  } else {
    invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
  }
  await rm(identity.path, { recursive: true, force: false });
}

async function assertRootIdentity(identity) {
  const { uid, gid } = effectiveIdentity();
  if (
    (await realpath(identity.parent)) !== identity.parent ||
    !identity.path.startsWith(`${identity.parent}${sep}`)
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
  }
  const parentStats = await lstat(identity.parent, { bigint: true });
  const stats = await lstat(identity.path, { bigint: true });
  if (
    !parentStats.isDirectory() ||
    parentStats.isSymbolicLink() ||
    parentStats.uid !== BigInt(uid) ||
    parentStats.gid !== BigInt(gid) ||
    (parentStats.mode & 0o7777n) !== 0o700n ||
    stats.isSymbolicLink() ||
    !stats.isDirectory() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== 0o700n ||
    stats.dev !== identity.dev ||
    stats.ino !== identity.ino ||
    parentStats.dev !== identity.parentDev ||
    parentStats.ino !== identity.parentIno
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
  }
  if ((await realpath(identity.path)) !== identity.path) {
    invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
  }
}

async function assertKnownPartialBundle(root, uid, gid) {
  const rootEntries = await readdir(root);
  if (
    rootEntries.length > LOCAL_PILOT_BUNDLE_ENTRIES.length ||
    rootEntries.some((entry) => !LOCAL_PILOT_BUNDLE_ENTRIES.includes(entry))
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
  }
  let nodes = 1;
  for (const entry of rootEntries) {
    const path = resolve(root, entry);
    const stats = await lstat(path, { bigint: true });
    nodes += 1;
    if (stats.isSymbolicLink()) {
      invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
    }
    if (
      entry === 'runtime-secrets' ||
      entry === 'recovery-secrets' ||
      entry === 'one-time-proofs'
    ) {
      const expected =
        entry === 'runtime-secrets'
          ? LOCAL_PILOT_SECRET_FILES.map(({ basename: name }) => name)
          : entry === 'recovery-secrets'
            ? LOCAL_PILOT_RECOVERY_SECRET_FILES.map(({ basename: name }) => name)
            : LOCAL_PILOT_PROOF_BASENAMES;
      if (
        !stats.isDirectory() ||
        stats.uid !== BigInt(uid) ||
        stats.gid !== BigInt(gid) ||
        (stats.mode & 0o7777n) !== 0o700n
      ) {
        invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
      }
      const nested = await readdir(path);
      if (nested.length > expected.length || nested.some((name) => !expected.includes(name))) {
        invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
      }
      nodes += nested.length;
      for (const name of nested) {
        const file = await lstat(resolve(path, name), { bigint: true });
        const maxBytes =
          entry === 'runtime-secrets'
            ? LOCAL_PILOT_SECRET_FILES.find(({ basename: candidate }) => candidate === name)
                ?.maxBytes
            : entry === 'recovery-secrets'
              ? LOCAL_PILOT_RECOVERY_SECRET_FILES.find(
                  ({ basename: candidate }) => candidate === name,
                )?.maxBytes
              : 2_048;
        if (
          typeof maxBytes !== 'number' ||
          !file.isFile() ||
          file.isSymbolicLink() ||
          file.nlink !== 1n ||
          file.uid !== BigInt(uid) ||
          file.gid !== BigInt(gid) ||
          ![0o400n, 0o600n].includes(file.mode & 0o7777n) ||
          file.size < 0n ||
          file.size > BigInt(maxBytes)
        ) {
          invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
        }
      }
    } else {
      const maxBytes = entry === 'COMPLETE' ? 512 : LOCAL_PILOT_RECEIPT_BYTES;
      const ownerAllowed =
        (stats.uid === BigInt(uid) && stats.gid === BigInt(gid)) ||
        (entry === 'COMPLETE' && stats.uid === 0n && stats.gid === 0n);
      if (
        !stats.isFile() ||
        stats.nlink !== 1n ||
        !ownerAllowed ||
        ![0o400n, 0o600n].includes(stats.mode & 0o7777n) ||
        stats.size < 0n ||
        stats.size > BigInt(maxBytes)
      ) {
        invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
      }
    }
  }
  if (nodes > 15) invalid('LOCAL_PILOT_BOOTSTRAP_CLEANUP_FAILED');
}

function initContainerName(initializationNonce, phase) {
  return `parenting-assistant-local-pilot-init-${phase}-${initializationNonce.slice(0, 16)}`;
}

function dockerJson(args) {
  try {
    return JSON.parse(docker(args).stdout);
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    invalid('LOCAL_PILOT_BOOTSTRAP_DOCKER_INVALID');
  }
}

function docker(args, timeout = 30_000) {
  const result = spawnSync('docker', args, {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
    maxBuffer: 256 * 1_024,
  });
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    typeof result.stdout !== 'string' ||
    typeof result.stderr !== 'string'
  ) {
    invalid('LOCAL_PILOT_BOOTSTRAP_DOCKER_FAILED');
  }
  return result;
}

function exactRecord(value, expected) {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).sort().join('\n') === Object.keys(expected).sort().join('\n') &&
    Object.entries(expected).every(([name, expectedValue]) => value[name] === expectedValue)
  );
}

function environmentRecord(values) {
  if (!Array.isArray(values)) invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_INVALID');
  const result = {};
  for (const entry of values) {
    if (typeof entry !== 'string') invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_INVALID');
    const separator = entry.indexOf('=');
    const name = entry.slice(0, separator);
    if (separator < 1 || Object.hasOwn(result, name)) {
      invalid('LOCAL_PILOT_BOOTSTRAP_INITIALIZER_INVALID');
    }
    result[name] = entry.slice(separator + 1);
  }
  return result;
}

function isExactProof(value) {
  const match = /^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}/u.exec(value);
  return match?.[0] === value;
}

function isEmptyRecord(value) {
  return (
    value === null ||
    (typeof value === 'object' && value !== undefined && Object.keys(value).length === 0)
  );
}

function hasNoPublishedPorts(value) {
  return (
    value === null ||
    (typeof value === 'object' &&
      value !== undefined &&
      Object.values(value).every(
        (bindings) => bindings === null || (Array.isArray(bindings) && bindings.length === 0),
      ))
  );
}

function isFixedFailure(error) {
  return error instanceof Error && error.name === 'LocalPilotBootstrapError';
}

function invalid(code) {
  const error = new Error(code);
  error.name = 'LocalPilotBootstrapError';
  throw error;
}

function fail(code) {
  process.stderr.write(`${code}\n`);
  process.exit(1);
}

function redactUnhandledFailure(error) {
  fail(isFixedFailure(error) ? error.message : 'LOCAL_PILOT_BOOTSTRAP_FAILED');
}
