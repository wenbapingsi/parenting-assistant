import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { networkInterfaces } from 'node:os';
import { basename, dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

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
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
  LOCAL_PILOT_VOLUME_MARKER,
  LOCAL_PILOT_VOLUME_NAME,
  LOCAL_PILOT_VOLUME_NONCE_LABEL,
  localPilotVolumeMarker,
  parseLocalPilotVolumeMarker,
} from '../infra/local-pilot/volume-contract.mjs';

process.once('uncaughtException', redactUnhandledFailure);
process.once('unhandledRejection', redactUnhandledFailure);

const COMPOSE_FILE = 'infra/compose/docker-compose.local-pilot.yml';
const PROJECT_NAME = 'parenting-assistant-local-pilot-v1';
const NETWORK_CONTRACTS = Object.freeze([
  Object.freeze({
    key: 'local-pilot-data',
    name: 'parenting-assistant-local-pilot-data-v1',
    cidr: '172.30.253.0/29',
    gateway: '172.30.253.1',
    internal: true,
    gatewayMode: 'isolated',
    interContainerCommunication: 'true',
  }),
  Object.freeze({
    key: 'local-pilot-app-ingress',
    name: 'parenting-assistant-local-pilot-app-ingress-v1',
    cidr: '172.30.252.0/29',
    gateway: '172.30.252.1',
    internal: true,
    gatewayMode: 'isolated',
    interContainerCommunication: 'true',
  }),
  Object.freeze({
    key: 'local-pilot-frontend',
    name: 'parenting-assistant-local-pilot-frontend-v1',
    cidr: '172.30.251.0/29',
    gateway: '172.30.251.1',
    internal: false,
    gatewayMode: 'nat',
    interContainerCommunication: 'false',
  }),
]);
const NETWORK_BY_NAME = new Map(NETWORK_CONTRACTS.map((network) => [network.name, network]));
const DATA_NETWORK_NAME = NETWORK_CONTRACTS[0].name;
const APP_INGRESS_NETWORK_NAME = NETWORK_CONTRACTS[1].name;
const FRONTEND_NETWORK_NAME = NETWORK_CONTRACTS[2].name;
const SERVICE_NAMES = Object.freeze(['pilot-api', 'pilot-ingress', 'postgresql']);
const VOLUME_NAME = LOCAL_PILOT_VOLUME_NAME;
const ACKNOWLEDGEMENT = 'SYNTHETIC_ONLY';
const TOPOLOGY_STARTING_DEADLINE_MS = 30_000;
const TOPOLOGY_STARTING_INTERVAL_MS = 250;
const POSTGRESQL_IMAGE =
  'pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21';
const RUNTIME_IMAGE = 'parenting-assistant-local-pilot:synthetic-v1';
const INGRESS_IMAGE = 'parenting-assistant-local-pilot-ingress:synthetic-v1';
const FIXED_READY_BODY =
  '{"profile":"local-pilot-synthetic-https-v1","status":"synthetic_only","acceptsFamilyData":false}';
const POSTGRESQL_HOST_INPUTS = Object.freeze([
  Object.freeze({
    path: 'infra/local-pilot/pg_hba.conf',
    bytes: 317,
    mode: 0o644,
    sha256: '7ea12c9fd710d59bc34b20c126679ea11749e22ea4bf76cf326953e466f816bb',
  }),
  Object.freeze({
    path: 'infra/local-pilot/postgresql.conf',
    bytes: 485,
    mode: 0o644,
    sha256: 'c7d1520975a6e8c00d310d9ff5d7be4e15f7ae1782f8ba2db7eff64420435a66',
  }),
  Object.freeze({
    path: 'infra/local-pilot/start-postgresql.sh',
    bytes: 6_894,
    mode: 0o644,
    sha256: '5f277c9a9af695956b1481160ab24becf0d303d5c93c4eb2a56b81d1d1a03a79',
  }),
]);
const RUNTIME_IMAGE_CONFIG = Object.freeze({
  env: Object.freeze([
    'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    'NODE_VERSION=24.18.0',
    'YARN_VERSION=1.22.22',
    'NODE_ENV=production',
  ]),
  entrypoint: Object.freeze(['node', 'apps/pilot-api/dist/synthetic-https-index.js']),
  sourceEntrypoint: Object.freeze(['node', 'apps/pilot-api/dist/synthetic-https-index.js']),
  sourceCmd: Object.freeze([]),
  cmd: Object.freeze([]),
  workingDir: '/workspace',
});
const INGRESS_IMAGE_CONFIG = Object.freeze({
  env: Object.freeze([
    'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    'NODE_VERSION=24.18.0',
    'YARN_VERSION=1.22.22',
    'NODE_ENV=production',
  ]),
  entrypoint: Object.freeze(['node', 'tcp-ingress.mjs']),
  sourceEntrypoint: Object.freeze(['node', 'tcp-ingress.mjs']),
  sourceCmd: Object.freeze([]),
  cmd: Object.freeze([]),
  workingDir: '/app',
});
const POSTGRESQL_IMAGE_CONFIG = Object.freeze({
  env: Object.freeze([
    'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/lib/postgresql/17/bin',
    'GOSU_VERSION=1.19',
    'LANG=en_US.utf8',
    'PG_MAJOR=17',
    'PG_VERSION=17.8-1.pgdg12+1',
    'PGDATA=/var/lib/postgresql/data',
  ]),
  entrypoint: Object.freeze(['/bin/sh', '/etc/parenting-pilot/start-postgresql.sh']),
  sourceEntrypoint: Object.freeze(['docker-entrypoint.sh']),
  sourceCmd: Object.freeze(['postgres']),
  cmd: Object.freeze([]),
  workingDir: '',
});

const command = process.argv[2] ?? 'policy';
if (process.argv.length > (process.argv[2] === undefined ? 2 : 3)) fail('ARGUMENTS_INVALID');

if (command === 'policy') {
  run('node', ['--test', 'scripts/local-pilot-infra.node-test.mjs'], process.env, true);
  process.exit(0);
}

assertSyntheticAcknowledgement();
if (command === 'bootstrap') {
  assertBootstrapResourcesAbsent();
  preparePilotImages();
  assertBootstrapResourcesAbsent();
  run('node', ['scripts/local-pilot-bootstrap.live.mjs'], process.env, true, null);
  process.exit(0);
}
if (command === 'e2e') {
  run('node', ['scripts/local-pilot-e2e.live.mjs'], process.env, true, null);
  process.exit(0);
}
if (command === 'down') {
  const downSecretSourceRoot = assertExactDownTargets();
  runCompose(
    ['down'],
    Object.freeze({
      ...process.env,
      PA_LOCAL_PILOT_SECRET_SOURCE_ROOT:
        downSecretSourceRoot ?? '/nonexistent/parenting-pilot-secret-source',
    }),
  );
  process.exit(0);
}
if (command === 'image-proof') {
  run('node', ['scripts/local-pilot-image-policy.live.mjs'], process.env, true, null);
  process.exit(0);
}
if (command === 'secret-mount-audit') {
  run('node', ['scripts/local-pilot-secret-mount.live.mjs'], process.env, true, null);
  process.exit(0);
}

const publishedBundle = validateSecretSourceRoot(command === 'up');
const composeEnvironment = Object.freeze({
  ...process.env,
  PA_LOCAL_PILOT_SECRET_SOURCE_ROOT: publishedBundle.secretSourceRoot,
});

switch (command) {
  case 'config':
    runCompose(['config', '--quiet'], composeEnvironment);
    break;
  case 'up': {
    assertVolumeNotAttached();
    assertPreinitializedVolume(publishedBundle);
    assertVolumeNotAttached();
    assertNoSubnetOverlap();
    assertDockerCompatibility();
    assertExactPostgresqlHostInputs();
    runCompose(['config', '--quiet'], composeEnvironment);
    const provedImageIds = Object.freeze({
      runtime: inspectExactImageId(RUNTIME_IMAGE),
      ingress: inspectExactImageId(INGRESS_IMAGE),
    });
    run('node', ['scripts/local-pilot-image-policy.live.mjs'], composeEnvironment, true, null);
    if (
      inspectExactImageId(RUNTIME_IMAGE) !== provedImageIds.runtime ||
      inspectExactImageId(INGRESS_IMAGE) !== provedImageIds.ingress
    ) {
      fail('IMAGE_CHANGED');
    }
    runCompose(
      [
        'up',
        '--no-build',
        '--pull',
        'never',
        '--detach',
        '--wait',
        'postgresql',
        'pilot-api',
        'pilot-ingress',
      ],
      composeEnvironment,
    );
    if (
      inspectExactImageId(RUNTIME_IMAGE) !== provedImageIds.runtime ||
      inspectExactImageId(INGRESS_IMAGE) !== provedImageIds.ingress
    ) {
      fail('IMAGE_CHANGED');
    }
    await assertExactRunningStack(provedImageIds);
    assertExactPostgresqlHostInputs();
    const postUpBundle = validateSecretSourceRoot(true);
    if (
      postUpBundle.secretSourceRoot !== publishedBundle.secretSourceRoot ||
      postUpBundle.initializerImageId !== publishedBundle.initializerImageId ||
      postUpBundle.initializationNonce !== publishedBundle.initializationNonce ||
      postUpBundle.receiptSha256 !== publishedBundle.receiptSha256
    ) {
      fail('SECRET_SOURCE_INVALID');
    }
    break;
  }
  case 'status':
    assertPreinitializedVolume(publishedBundle);
    runCompose(['ps'], composeEnvironment);
    break;
  case 'logs':
    assertPreinitializedVolume(publishedBundle);
    runCompose(['logs', '--tail=200', ...SERVICE_NAMES], composeEnvironment);
    break;
  case 'readiness':
    assertPreinitializedVolume(publishedBundle);
    await assertExactRunningStack();
    await assertSyntheticReadiness(publishedBundle.secretSourceRoot);
    break;
  case 'topology-audit':
    assertPreinitializedVolume(publishedBundle);
    await assertExactRunningStack();
    process.stdout.write('LOCAL_PILOT_TOPOLOGY_OK\n');
    break;
  case 'network-audit':
    assertPreinitializedVolume(publishedBundle);
    await assertExactRunningStack();
    run('node', ['scripts/local-pilot-network-boundary.live.mjs'], composeEnvironment, true, null);
    break;
  default:
    fail('COMMAND_INVALID');
}

function preparePilotImages() {
  run(
    'docker',
    [
      'build',
      '--file',
      'infra/local-pilot/Dockerfile',
      '--target',
      'ingress',
      '--tag',
      INGRESS_IMAGE,
      '.',
    ],
    process.env,
    true,
    900_000,
  );
  run(
    'docker',
    [
      'build',
      '--file',
      'infra/local-pilot/Dockerfile',
      '--target',
      'runtime',
      '--tag',
      RUNTIME_IMAGE,
      '.',
    ],
    process.env,
    true,
    900_000,
  );
  const imageIds = Object.freeze({
    runtime: inspectExactImageId(RUNTIME_IMAGE),
    ingress: inspectExactImageId(INGRESS_IMAGE),
  });
  run('node', ['scripts/local-pilot-image-policy.live.mjs'], process.env, true, null);
  if (
    inspectExactImageId(RUNTIME_IMAGE) !== imageIds.runtime ||
    inspectExactImageId(INGRESS_IMAGE) !== imageIds.ingress
  ) {
    fail('IMAGE_CHANGED');
  }
  run('node', ['scripts/local-pilot-secret-mount.live.mjs'], process.env, true, null);
  if (
    inspectExactImageId(RUNTIME_IMAGE) !== imageIds.runtime ||
    inspectExactImageId(INGRESS_IMAGE) !== imageIds.ingress
  ) {
    fail('IMAGE_CHANGED');
  }
}

function assertBootstrapResourcesAbsent() {
  const queries = [
    ['volume', 'ls', '--quiet', '--filter', `name=^${VOLUME_NAME}$`],
    ...NETWORK_CONTRACTS.map((network) => [
      'network',
      'ls',
      '--quiet',
      '--filter',
      `name=^${network.name}$`,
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
  for (const args of queries) {
    if (capturedDocker(args).trim() !== '') fail('BOOTSTRAP_RESOURCES_EXIST');
  }
  for (const pattern of [
    `^/${PROJECT_NAME}-pilot-api-1$`,
    `^/${PROJECT_NAME}-pilot-ingress-1$`,
    `^/${PROJECT_NAME}-postgresql-1$`,
    '^/parenting-assistant-local-pilot-init-',
  ]) {
    if (
      capturedDocker([
        'container',
        'ls',
        '--all',
        '--no-trunc',
        '--quiet',
        '--filter',
        `name=${pattern}`,
      ]).trim() !== ''
    ) {
      fail('BOOTSTRAP_RESOURCES_EXIST');
    }
  }
}

function assertSyntheticAcknowledgement() {
  if (process.env['PA_LOCAL_PILOT_SYNTHETIC_ACK'] !== ACKNOWLEDGEMENT) {
    fail('SYNTHETIC_ACK_REQUIRED');
  }
}

function validateSecretSourceRoot(requireUsableProofs) {
  return validateSecretSourcePath(
    process.env['PA_LOCAL_PILOT_SECRET_SOURCE_ROOT'],
    requireUsableProofs,
  );
}

function validateSecretSourcePath(source, requireUsableProofs) {
  try {
    if (
      typeof source !== 'string' ||
      !isAbsolute(source) ||
      normalize(source) !== source ||
      source.endsWith(sep) ||
      realpathSync(source) !== source
    ) {
      fail('SECRET_SOURCE_INVALID');
    }

    const repositoryRoot = realpathSync(process.cwd());
    const fromRepository = relative(repositoryRoot, source);
    if (
      fromRepository === '' ||
      (!fromRepository.startsWith(`..${sep}`) && fromRepository !== '..')
    ) {
      fail('SECRET_SOURCE_INVALID');
    }

    if (typeof process.geteuid !== 'function' || typeof process.getegid !== 'function') {
      fail('SECRET_SOURCE_INVALID');
    }
    const effectiveUserId = process.geteuid();
    const effectiveGroupId = process.getegid();
    const rootStats = lstatSync(source, { bigint: true });
    if (
      !rootStats.isDirectory() ||
      rootStats.isSymbolicLink() ||
      rootStats.uid !== BigInt(effectiveUserId) ||
      rootStats.gid !== BigInt(effectiveGroupId) ||
      (rootStats.mode & 0o7777n) !== 0o700n
    ) {
      fail('SECRET_SOURCE_INVALID');
    }

    const expected = LOCAL_PILOT_SECRET_FILES.map(({ basename }) => basename).sort();
    const actual = readdirSync(source).sort();
    if (
      actual.length !== expected.length ||
      actual.some((name, index) => name !== expected[index])
    ) {
      fail('SECRET_SOURCE_INVALID');
    }

    for (const file of LOCAL_PILOT_SECRET_FILES) {
      const bytes = readStablePrivateBundleFile(
        resolve(source, file.basename),
        effectiveUserId,
        effectiveGroupId,
        file.maxBytes,
      );
      bytes.fill(0);
    }
    const bundleRoot = dirname(source);
    if (basename(source) !== 'runtime-secrets' || realpathSync(bundleRoot) !== bundleRoot) {
      fail('SECRET_SOURCE_INVALID');
    }
    const bundleStats = lstatSync(bundleRoot, { bigint: true });
    if (
      !bundleStats.isDirectory() ||
      bundleStats.isSymbolicLink() ||
      bundleStats.uid !== BigInt(effectiveUserId) ||
      bundleStats.gid !== BigInt(effectiveGroupId) ||
      (bundleStats.mode & 0o7777n) !== 0o700n ||
      readdirSync(bundleRoot).sort().join('\n') !== LOCAL_PILOT_BUNDLE_ENTRIES.join('\n')
    ) {
      fail('SECRET_SOURCE_INVALID');
    }

    const receiptPath = resolve(bundleRoot, 'receipt.json');
    const completePath = resolve(bundleRoot, 'COMPLETE');
    const recoverySecretRoot = resolve(bundleRoot, 'recovery-secrets');
    const recoveryRootStats = lstatSync(recoverySecretRoot, { bigint: true });
    const expectedRecoverySecrets = LOCAL_PILOT_RECOVERY_SECRET_FILES.map(
      ({ basename: recoveryBasename }) => recoveryBasename,
    ).sort();
    if (
      !recoveryRootStats.isDirectory() ||
      recoveryRootStats.isSymbolicLink() ||
      recoveryRootStats.uid !== BigInt(effectiveUserId) ||
      recoveryRootStats.gid !== BigInt(effectiveGroupId) ||
      (recoveryRootStats.mode & 0o7777n) !== 0o700n ||
      readdirSync(recoverySecretRoot).sort().join('\n') !== expectedRecoverySecrets.join('\n')
    ) {
      fail('SECRET_SOURCE_INVALID');
    }
    for (const file of LOCAL_PILOT_RECOVERY_SECRET_FILES) {
      const bytes = readStablePrivateBundleFile(
        resolve(recoverySecretRoot, file.basename),
        effectiveUserId,
        effectiveGroupId,
        file.maxBytes,
      );
      bytes.fill(0);
    }
    const receiptBytes = readStablePrivateBundleFile(
      receiptPath,
      effectiveUserId,
      effectiveGroupId,
      LOCAL_PILOT_RECEIPT_BYTES,
    );
    const completeBytes = readStablePrivateBundleFile(
      completePath,
      effectiveUserId,
      effectiveGroupId,
      512,
    );
    let receipt;
    try {
      receipt = parseLocalPilotInitializationReceipt(receiptBytes.toString('utf8'));
      const expectedComplete = localPilotCompleteMarker(
        receipt.initializerImageId,
        receipt.initializationNonce,
        receipt.receiptSha256,
      );
      if (
        createHash('sha256').update(receiptBytes).digest('hex') !== receipt.receiptSha256 ||
        completeBytes.toString('utf8') !== expectedComplete ||
        (requireUsableProofs &&
          (Date.parse(receipt.husbandExpiresAt) < Date.now() + 60_000 ||
            Date.parse(receipt.husbandUnusedExpiresAt) < Date.now() + 60_000 ||
            Date.parse(receipt.wifeExpiresAt) < Date.now() + 60_000))
      ) {
        fail('SECRET_SOURCE_INVALID');
      }
    } finally {
      receiptBytes.fill(0);
      completeBytes.fill(0);
    }

    const proofRoot = resolve(bundleRoot, 'one-time-proofs');
    const proofRootStats = lstatSync(proofRoot, { bigint: true });
    if (
      !proofRootStats.isDirectory() ||
      proofRootStats.isSymbolicLink() ||
      proofRootStats.uid !== BigInt(effectiveUserId) ||
      proofRootStats.gid !== BigInt(effectiveGroupId) ||
      (proofRootStats.mode & 0o7777n) !== 0o700n ||
      realpathSync(proofRoot) !== proofRoot ||
      readdirSync(proofRoot).sort().join('\n') !== LOCAL_PILOT_PROOF_BASENAMES.join('\n')
    ) {
      fail('SECRET_SOURCE_INVALID');
    }
    const proofBuffers = [];
    try {
      for (const proofBasename of LOCAL_PILOT_PROOF_BASENAMES) {
        const proof = readStablePrivateBundleFile(
          resolve(proofRoot, proofBasename),
          effectiveUserId,
          effectiveGroupId,
          2_048,
        );
        proofBuffers.push(proof);
        if (!isExactProof(proof.toString('utf8'))) {
          fail('SECRET_SOURCE_INVALID');
        }
      }
      if (
        proofBuffers.length !== LOCAL_PILOT_PROOF_BASENAMES.length ||
        proofBuffers.some((proof, index) =>
          proofBuffers.slice(index + 1).some((candidate) => proof.equals(candidate)),
        )
      ) {
        fail('SECRET_SOURCE_INVALID');
      }
    } finally {
      for (const proof of proofBuffers) proof.fill(0);
    }
    if (
      readdirSync(source).sort().join('\n') !== expected.join('\n') ||
      readdirSync(bundleRoot).sort().join('\n') !== LOCAL_PILOT_BUNDLE_ENTRIES.join('\n') ||
      readdirSync(recoverySecretRoot).sort().join('\n') !== expectedRecoverySecrets.join('\n') ||
      readdirSync(proofRoot).sort().join('\n') !== LOCAL_PILOT_PROOF_BASENAMES.join('\n')
    ) {
      fail('SECRET_SOURCE_INVALID');
    }
    return Object.freeze({
      secretSourceRoot: source,
      bundleRoot,
      initializerImageId: receipt.initializerImageId,
      initializationNonce: receipt.initializationNonce,
      receiptSha256: receipt.receiptSha256,
    });
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    fail('SECRET_SOURCE_INVALID');
  }
}

function readStablePrivateBundleFile(path, effectiveUserId, effectiveGroupId, maxBytes) {
  let descriptor;
  let bytes;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = fstatSync(descriptor, { bigint: true });
    assertPrivateFileStats(before, effectiveUserId, effectiveGroupId, maxBytes);
    bytes = readFileSync(descriptor);
    const after = fstatSync(descriptor, { bigint: true });
    assertPrivateFileStats(after, effectiveUserId, effectiveGroupId, maxBytes);
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.nlink !== after.nlink ||
      before.uid !== after.uid ||
      before.gid !== after.gid ||
      before.mode !== after.mode ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      bytes.byteLength !== Number(before.size) ||
      realpathSync(path) !== path
    ) {
      fail('SECRET_SOURCE_INVALID');
    }
    return bytes;
  } catch (error) {
    bytes?.fill(0);
    if (isFixedFailure(error)) throw error;
    fail('SECRET_SOURCE_INVALID');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function assertPrivateFileStats(stats, effectiveUserId, effectiveGroupId, maxBytes) {
  if (
    !stats.isFile() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(effectiveUserId) ||
    stats.gid !== BigInt(effectiveGroupId) ||
    (stats.mode & 0o7777n) !== 0o400n ||
    stats.size < 1n ||
    stats.size > BigInt(maxBytes)
  ) {
    fail('SECRET_SOURCE_INVALID');
  }
}

function assertExactPostgresqlHostInputs() {
  const effectiveUserId = process.geteuid?.();
  const effectiveGroupId = process.getegid?.();
  if (!Number.isInteger(effectiveUserId) || !Number.isInteger(effectiveGroupId)) {
    fail('POSTGRESQL_HOST_INPUT_INVALID');
  }
  for (const expected of POSTGRESQL_HOST_INPUTS) {
    const path = resolve(expected.path);
    let descriptor;
    let bytes;
    try {
      descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const before = fstatSync(descriptor, { bigint: true });
      bytes = readFileSync(descriptor);
      const after = fstatSync(descriptor, { bigint: true });
      const pathStats = lstatSync(path, { bigint: true });
      const validStats = (stats) =>
        stats.isFile() &&
        !stats.isSymbolicLink() &&
        stats.nlink === 1n &&
        stats.uid === BigInt(effectiveUserId) &&
        stats.gid === BigInt(effectiveGroupId) &&
        (stats.mode & 0o7777n) === BigInt(expected.mode) &&
        stats.size === BigInt(expected.bytes);
      if (
        !validStats(before) ||
        !validStats(after) ||
        !validStats(pathStats) ||
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.dev !== pathStats.dev ||
        before.ino !== pathStats.ino ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs ||
        bytes.byteLength !== expected.bytes ||
        createHash('sha256').update(bytes).digest('hex') !== expected.sha256 ||
        realpathSync(path) !== path
      ) {
        fail('POSTGRESQL_HOST_INPUT_INVALID');
      }
    } catch (error) {
      if (isFixedFailure(error)) throw error;
      fail('POSTGRESQL_HOST_INPUT_INVALID');
    } finally {
      bytes?.fill(0);
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }
}

function isExactProof(value) {
  const match = /^palp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}/u.exec(value);
  return match?.[0] === value;
}

function assertPreinitializedVolume(publishedBundle) {
  const inspected = inspectDockerJson(['volume', 'inspect', VOLUME_NAME]);
  if (!Array.isArray(inspected) || inspected.length !== 1) fail('VOLUME_INVALID');
  const volume = inspected[0];
  if (
    typeof volume !== 'object' ||
    volume === null ||
    volume['Name'] !== VOLUME_NAME ||
    volume['Driver'] !== 'local' ||
    volume['Scope'] !== 'local' ||
    !isEmptyRecord(volume['Options']) ||
    typeof volume['Mountpoint'] !== 'string' ||
    !isAbsolute(volume['Mountpoint']) ||
    typeof volume['Labels'] !== 'object' ||
    volume['Labels'] === null
  ) {
    fail('VOLUME_INVALID');
  }
  const labels = volume['Labels'];
  const expectedLabelNames = [
    ...Object.keys(LOCAL_PILOT_STATIC_VOLUME_LABELS),
    LOCAL_PILOT_VOLUME_NONCE_LABEL,
  ].sort();
  if (Object.keys(labels).sort().join('\n') !== expectedLabelNames.join('\n')) {
    fail('VOLUME_INVALID');
  }
  for (const [name, value] of Object.entries(LOCAL_PILOT_STATIC_VOLUME_LABELS)) {
    if (volume['Labels'][name] !== value) fail('VOLUME_INVALID');
  }
  const initializationNonce = labels[LOCAL_PILOT_VOLUME_NONCE_LABEL];
  if (
    typeof initializationNonce !== 'string' ||
    initializationNonce !== publishedBundle.initializationNonce
  ) {
    fail('VOLUME_INVALID');
  }
  assertPreinitializedVolumeFilesystem(
    publishedBundle.initializerImageId,
    initializationNonce,
    publishedBundle.receiptSha256,
  );
}

function assertPreinitializedVolumeFilesystem(
  initializerImageId,
  initializationNonce,
  receiptSha256,
) {
  const probeNonce = randomBytes(8).toString('hex');
  const probeName = `parenting-assistant-local-pilot-volume-probe-${probeNonce}`;
  const probeValue = `volume-${probeNonce}`;
  const attachmentsBefore = exactVolumeAttachmentIds();
  const expectedMarker = localPilotVolumeMarker(
    initializerImageId,
    initializationNonce,
    receiptSha256,
  );
  let marker;
  try {
    marker = capturedDocker([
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
      `type=volume,source=${VOLUME_NAME},target=/var/lib/postgresql/data,readonly,volume-nocopy`,
      '--entrypoint=/bin/sh',
      POSTGRESQL_IMAGE,
      '-ceu',
      `data=/var/lib/postgresql/data
marker="$data/${LOCAL_PILOT_VOLUME_MARKER}"
[ "$(stat -c '%u:%g:%a' "$data")" = '999:999:700' ]
[ "$(stat -c '%u:%g:%a:%h' "$data/PG_VERSION")" = '999:999:600:1' ]
[ "$(tr -d '\\r\\n' < "$data/PG_VERSION")" = '17' ]
[ "$(stat -c '%u:%g:%a:%h:%s' "$data/postgresql.auto.conf")" = '999:999:600:1:0' ]
[ -f "$data/pg_hba.conf" ] && [ ! -L "$data/pg_hba.conf" ]
[ "$(stat -c '%u:%g:%a:%h:%s' "$data/pg_hba.conf")" = '999:999:600:1:${LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES}' ]
printf '%s  %s\n' '${LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256}' "$data/pg_hba.conf" | sha256sum --check --strict --status
[ -f "$data/postgresql.conf" ] && [ ! -L "$data/postgresql.conf" ]
[ "$(stat -c '%u:%g:%a:%h:%s' "$data/postgresql.conf")" = '999:999:600:1:${LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES}' ]
printf '%s  %s\n' '${LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256}' "$data/postgresql.conf" | sha256sum --check --strict --status
[ -f "$marker" ] && [ ! -L "$marker" ]
[ "$(stat -c '%u:%g:%a:%h' "$marker")" = '999:999:400:1' ]
[ "$(stat -c '%s' "$marker")" -eq ${Buffer.byteLength(expectedMarker, 'utf8')} ]
cat "$marker"`,
    ]).trim();
  } finally {
    cleanupExactVolumeProbe(probeName, probeValue);
    if (exactVolumeAttachmentIds().join('\n') !== attachmentsBefore.join('\n')) {
      fail('VOLUME_IN_USE');
    }
  }
  try {
    const parsed = parseLocalPilotVolumeMarker(marker);
    if (
      parsed.initializerImageId !== initializerImageId ||
      parsed.initializationNonce !== initializationNonce ||
      parsed.receiptSha256 !== receiptSha256
    ) {
      fail('VOLUME_INVALID');
    }
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    fail('VOLUME_INVALID');
  }
}

function cleanupExactVolumeProbe(name, expectedProbeValue) {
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
  if (ids.length === 0) return;
  if (ids.length !== 1 || !/^[a-f0-9]{64}$/u.test(ids[0])) fail('VOLUME_INVALID');
  const inspected = inspectDockerJson(['container', 'inspect', ids[0]]);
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
    hostMount?.['Source'] !== VOLUME_NAME ||
    hostMount?.['Target'] !== '/var/lib/postgresql/data' ||
    hostMount?.['ReadOnly'] !== true ||
    hostMount?.['VolumeOptions']?.['NoCopy'] !== true
  ) {
    fail('VOLUME_INVALID');
  }
  const removed = capturedDocker(['container', 'rm', '--force', ids[0]]).trim();
  if (removed !== ids[0] && removed !== name) fail('VOLUME_INVALID');
}

function exactVolumeAttachmentIds() {
  const ids = capturedDocker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `volume=${VOLUME_NAME}`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean)
    .sort();
  if (ids.some((id) => !/^[a-f0-9]{64}$/u.test(id)) || new Set(ids).size !== ids.length) {
    fail('VOLUME_INVALID');
  }
  return ids;
}

function assertVolumeNotAttached() {
  if (exactVolumeAttachmentIds().length !== 0) fail('VOLUME_IN_USE');
}

function assertExactDownTargets(requireHostInputs = false) {
  let downSecretSourceRoot;
  const containerIds = capturedDocker([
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
  if (
    containerIds.length > SERVICE_NAMES.length ||
    containerIds.some((id) => !/^[a-f0-9]{64}$/u.test(id)) ||
    new Set(containerIds).size !== containerIds.length
  ) {
    fail('DOWN_TARGETS_INVALID');
  }

  const fixedNameIds = SERVICE_NAMES.flatMap((service) => {
    const name = `${PROJECT_NAME}-${service}-1`;
    return capturedDocker([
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
  });
  if ([...new Set(fixedNameIds)].sort().join('\n') !== [...containerIds].sort().join('\n')) {
    fail('DOWN_TARGETS_INVALID');
  }

  const expectedNetworkState = new Map(
    NETWORK_CONTRACTS.map((network) => [
      network.name,
      { endpointNames: [], endpoints: new Map(), configuredIds: new Set() },
    ]),
  );
  if (containerIds.length > 0) {
    const containers = inspectDockerJson(['container', 'inspect', ...containerIds]);
    const byService = new Map();
    for (const container of containers) {
      if (!containerIds.includes(container?.['Id'])) fail('DOWN_TARGETS_INVALID');
      const service = container?.['Config']?.['Labels']?.['com.docker.compose.service'];
      if (typeof service !== 'string' || byService.has(service)) fail('DOWN_TARGETS_INVALID');
      byService.set(service, container);
    }
    if ([...byService.keys()].some((service) => !SERVICE_NAMES.includes(service))) {
      fail('DOWN_TARGETS_INVALID');
    }
    for (const service of SERVICE_NAMES) {
      const container = byService.get(service);
      if (container === undefined) continue;
      if (service === 'pilot-api') {
        downSecretSourceRoot = deriveExactPilotSecretSourceRoot(container, requireHostInputs);
      }
      if (service === 'postgresql' && requireHostInputs) assertExactPostgresqlHostInputs();
      const attachments = assertExactPilotContainer(
        container,
        service,
        service === 'pilot-api' ? downSecretSourceRoot : undefined,
        requireHostInputs,
      );
      for (const [networkName, attachment] of attachments) {
        const networkState = expectedNetworkState.get(networkName);
        if (networkState === undefined) fail('DOWN_TARGETS_INVALID');
        networkState.configuredIds.add(attachment.networkId);
        if (attachment.attached) {
          const name = `${PROJECT_NAME}-${service}-1`;
          networkState.endpointNames.push(name);
          networkState.endpoints.set(container['Id'], {
            endpointId: attachment.endpointId,
            ipAddress: attachment.ipAddress,
            macAddress: attachment.macAddress,
            name,
          });
        }
      }
    }
  }

  const networkIds = capturedDocker([
    'network',
    'ls',
    '--quiet',
    '--no-trunc',
    '--filter',
    `label=com.docker.compose.project=${PROJECT_NAME}`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean);
  const fixedNetworkIds = NETWORK_CONTRACTS.flatMap((network) =>
    capturedDocker(['network', 'ls', '--quiet', '--no-trunc', '--filter', `name=^${network.name}$`])
      .trim()
      .split('\n')
      .filter(Boolean),
  );
  if ([...fixedNetworkIds].sort().join('\n') !== [...networkIds].sort().join('\n')) {
    fail('DOWN_TARGETS_INVALID');
  }
  if (
    networkIds.length > NETWORK_CONTRACTS.length ||
    networkIds.some((id) => !/^[a-f0-9]{64}$/u.test(id)) ||
    new Set(networkIds).size !== networkIds.length
  ) {
    fail('DOWN_TARGETS_INVALID');
  }
  const networks =
    networkIds.length === 0 ? [] : inspectDockerJson(['network', 'inspect', ...networkIds]);
  if (!Array.isArray(networks) || networks.length !== networkIds.length) {
    fail('DOWN_TARGETS_INVALID');
  }
  const observedNetworkNames = new Set();
  for (const network of networks) {
    const contract = NETWORK_BY_NAME.get(network?.['Name']);
    if (contract === undefined || observedNetworkNames.has(contract.name)) {
      fail('DOWN_TARGETS_INVALID');
    }
    observedNetworkNames.add(contract.name);
    const state = expectedNetworkState.get(contract.name);
    if (
      state.configuredIds.size > 1 ||
      (state.configuredIds.size === 1 && !state.configuredIds.has(network?.['Id']))
    ) {
      fail('DOWN_TARGETS_INVALID');
    }
    assertExistingPilotNetwork(network, contract, state.endpointNames, state.endpoints);
  }
  for (const [networkName, state] of expectedNetworkState) {
    if (state.configuredIds.size > 0 && !observedNetworkNames.has(networkName)) {
      fail('DOWN_TARGETS_INVALID');
    }
  }
  return downSecretSourceRoot;
}

async function assertExactRunningStack(expectedImageIds) {
  const deadline = Date.now() + TOPOLOGY_STARTING_DEADLINE_MS;
  while (true) {
    const hasStartingHealth = assertExactRunningStackSample(expectedImageIds);
    if (!hasStartingHealth) return;
    if (Date.now() >= deadline) fail('TOPOLOGY_INVALID');
    await delay(TOPOLOGY_STARTING_INTERVAL_MS);
  }
}

function assertExactRunningStackSample(expectedImageIds) {
  assertExactDownTargets(true);
  const containerIds = capturedDocker([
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
  if (containerIds.length !== SERVICE_NAMES.length) fail('TOPOLOGY_INVALID');
  const containers = inspectDockerJson(['container', 'inspect', ...containerIds]);
  const imageByReference = new Map();
  for (const reference of [RUNTIME_IMAGE, INGRESS_IMAGE, POSTGRESQL_IMAGE]) {
    const images = inspectDockerJson(['image', 'inspect', reference]);
    if (
      !Array.isArray(images) ||
      images.length !== 1 ||
      !/^sha256:[a-f0-9]{64}$/u.test(images[0]?.['Id'] ?? '')
    ) {
      fail('TOPOLOGY_INVALID');
    }
    imageByReference.set(reference, images[0]['Id']);
  }
  if (
    expectedImageIds !== undefined &&
    (imageByReference.get(RUNTIME_IMAGE) !== expectedImageIds.runtime ||
      imageByReference.get(INGRESS_IMAGE) !== expectedImageIds.ingress)
  ) {
    fail('TOPOLOGY_INVALID');
  }
  let hasStartingHealth = false;
  for (const container of containers) {
    if (!containerIds.includes(container?.['Id'])) fail('TOPOLOGY_INVALID');
    const service = container?.['Config']?.['Labels']?.['com.docker.compose.service'];
    const contract = pilotServiceContract(service);
    const healthStatus = container?.['State']?.['Health']?.['Status'];
    if (
      contract === undefined ||
      container?.['State']?.['Running'] !== true ||
      container?.['State']?.['Status'] !== 'running' ||
      !['healthy', 'starting'].includes(healthStatus) ||
      container?.['Image'] !== imageByReference.get(contract.image) ||
      container?.['Config']?.['User'] !== contract.user ||
      container?.['HostConfig']?.['NetworkMode'] !== contract.primaryNetwork ||
      container?.['HostConfig']?.['Dns']?.join('\n') !== '127.0.0.1'
    ) {
      fail('TOPOLOGY_INVALID');
    }
    if (healthStatus === 'starting') hasStartingHealth = true;
    const portBindings = container?.['HostConfig']?.['PortBindings'];
    const networkPorts = container?.['NetworkSettings']?.['Ports'];
    if (service === 'pilot-ingress') {
      if (
        !exactJson(portBindings, {
          '3443/tcp': [{ HostIp: '127.0.0.1', HostPort: '3443' }],
        }) ||
        !exactJson(container?.['NetworkSettings']?.['Ports'], {
          '3443/tcp': [{ HostIp: '127.0.0.1', HostPort: '3443' }],
        }) ||
        capturedDocker(['container', 'port', container['Id'], '3443/tcp']).trim() !==
          '127.0.0.1:3443'
      ) {
        fail('TOPOLOGY_INVALID');
      }
    } else {
      if (
        !isEmptyDockerPortBindings(portBindings) ||
        !hasExactUnpublishedPort(networkPorts, Object.keys(contract.exposedPorts)[0]) ||
        capturedDocker(['container', 'port', container['Id']]).trim() !== ''
      ) {
        fail('TOPOLOGY_INVALID');
      }
    }
    if (
      (container?.['Config']?.['Env'] ?? []).some((entry) =>
        /^(?:DATABASE_URL|OPENAI_API_KEY|REDIS_URL|PA_LOCAL_PILOT_.*KEY)=/u.test(entry),
      )
    ) {
      fail('TOPOLOGY_INVALID');
    }
  }
  return hasStartingHealth;
}

function inspectExactImageId(reference) {
  return inspectExactImage(reference)['Id'];
}

function inspectExactImage(reference) {
  const images = inspectDockerJson(['image', 'inspect', reference]);
  const imageId = images?.[0]?.['Id'];
  if (!Array.isArray(images) || images.length !== 1 || !/^sha256:[a-f0-9]{64}$/u.test(imageId)) {
    fail('IMAGE_INVALID');
  }
  return images[0];
}

function exactJson(value, expected) {
  return JSON.stringify(value) === JSON.stringify(expected);
}

function hasExactDockerCommand(value, expected) {
  if (!Array.isArray(expected)) return false;
  if (expected.length !== 0) return exactJson(value, expected);
  return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}

function isEmptyDockerList(value) {
  return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}

function isEmptyDockerRecord(value) {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
  );
}

function isDisabledDockerInit(value) {
  return value === undefined || value === null || value === false;
}

function isEmptyRecord(value) {
  return (
    value === null ||
    (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
  );
}

function isEmptyDockerPortBindings(value) {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
  );
}

function hasExactUnpublishedPort(value, expectedPort) {
  if (value === undefined || value === null) return true;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length === 0) return true;
  const bindings = value[expectedPort];
  return (
    keys.length === 1 &&
    keys[0] === expectedPort &&
    (bindings === null || (Array.isArray(bindings) && bindings.length === 0))
  );
}

function pilotServiceContract(service) {
  switch (service) {
    case 'pilot-api':
      return Object.freeze({
        image: RUNTIME_IMAGE,
        imageConfig: RUNTIME_IMAGE_CONFIG,
        user: '10001:10001',
        primaryNetwork: DATA_NETWORK_NAME,
        networks: Object.freeze([
          Object.freeze({
            name: DATA_NETWORK_NAME,
            ipAddress: '172.30.253.3',
            interfaceName: 'eth0',
            gwPriority: 0,
          }),
          Object.freeze({
            name: APP_INGRESS_NETWORK_NAME,
            ipAddress: '172.30.252.2',
            interfaceName: 'eth1',
            gwPriority: 0,
          }),
        ]),
        pids: 96,
        memory: 512 * 1_024 * 1_024,
        nanoCpus: 1_000_000_000,
        shm: 64 * 1_024 * 1_024,
        nofile: 1_024,
        init: true,
        extraHosts: Object.freeze(['postgresql:172.30.253.2']),
        exposedPorts: Object.freeze({ '3443/tcp': {} }),
        mountProfile: 'api',
        tmpfs: Object.freeze({
          '/tmp': 'rw,noexec,nosuid,nodev,size=16m,mode=1777,uid=10001,gid=10001',
          '/run/parenting-pilot/secrets':
            'rw,noexec,nosuid,nodev,size=1m,mode=0700,uid=10001,gid=10001',
        }),
      });
    case 'pilot-ingress':
      return Object.freeze({
        image: INGRESS_IMAGE,
        imageConfig: INGRESS_IMAGE_CONFIG,
        user: '10001:10001',
        primaryNetwork: FRONTEND_NETWORK_NAME,
        networks: Object.freeze([
          Object.freeze({
            name: FRONTEND_NETWORK_NAME,
            ipAddress: '172.30.251.2',
            interfaceName: 'eth0',
            gwPriority: 1,
          }),
          Object.freeze({
            name: APP_INGRESS_NETWORK_NAME,
            ipAddress: '172.30.252.3',
            interfaceName: 'eth1',
            gwPriority: 0,
          }),
        ]),
        pids: 64,
        memory: 128 * 1_024 * 1_024,
        nanoCpus: 250_000_000,
        shm: 64 * 1_024 * 1_024,
        nofile: 512,
        init: true,
        extraHosts: Object.freeze([]),
        exposedPorts: Object.freeze({ '3443/tcp': {} }),
        mountProfile: 'none',
        tmpfs: Object.freeze({}),
      });
    case 'postgresql':
      return Object.freeze({
        image: POSTGRESQL_IMAGE,
        imageConfig: POSTGRESQL_IMAGE_CONFIG,
        user: '999:999',
        primaryNetwork: DATA_NETWORK_NAME,
        networks: Object.freeze([
          Object.freeze({
            name: DATA_NETWORK_NAME,
            ipAddress: '172.30.253.2',
            interfaceName: 'eth0',
            gwPriority: 0,
          }),
        ]),
        pids: 128,
        memory: 768 * 1_024 * 1_024,
        nanoCpus: 1_000_000_000,
        shm: 128 * 1_024 * 1_024,
        nofile: 1_024,
        init: false,
        extraHosts: Object.freeze([]),
        exposedPorts: Object.freeze({ '5432/tcp': {} }),
        mountProfile: 'postgresql',
        tmpfs: Object.freeze({
          '/tmp': 'rw,noexec,nosuid,nodev,size=16m,mode=1777,uid=999,gid=999',
          '/var/run/postgresql': 'rw,noexec,nosuid,nodev,size=4m,mode=0700,uid=999,gid=999',
        }),
      });
    default:
      return undefined;
  }
}

function assertExactPilotContainer(
  container,
  service,
  expectedSecretSourceRoot,
  requireCurrentImage,
) {
  const contract = pilotServiceContract(service);
  if (contract === undefined) fail('DOWN_TARGETS_INVALID');
  const labels = container?.['Config']?.['Labels'];
  const expectedName = `${PROJECT_NAME}-${service}-1`;
  const network = container?.['NetworkSettings']?.['Networks'];
  const networkNames = typeof network === 'object' && network !== null ? Object.keys(network) : [];
  const expectedNetworkNames = contract.networks.map(({ name }) => name).sort();
  const running =
    container?.['State']?.['Running'] === true && container?.['State']?.['Status'] === 'running';
  const detached =
    container?.['State']?.['Running'] === false &&
    ['created', 'exited'].includes(container?.['State']?.['Status']);
  const sortedNetworkNames = [...networkNames].sort();
  if (
    running === detached ||
    sortedNetworkNames.some((name) => !expectedNetworkNames.includes(name)) ||
    (running && sortedNetworkNames.join('\n') !== expectedNetworkNames.join('\n'))
  ) {
    fail('DOWN_TARGETS_INVALID');
  }
  const attachments = new Map();
  for (const expectedNetwork of contract.networks) {
    if (!networkNames.includes(expectedNetwork.name)) continue;
    const attachment = assertExactPilotNetworkAttachment(
      container,
      NETWORK_BY_NAME.get(expectedNetwork.name),
      expectedNetwork.ipAddress,
      expectedNetwork.interfaceName,
      expectedNetwork.gwPriority,
    );
    if (requireCurrentImage && !attachment.attached) fail('DOWN_TARGETS_INVALID');
    attachments.set(expectedNetwork.name, attachment);
  }
  if (running && attachments.size !== contract.networks.length) fail('DOWN_TARGETS_INVALID');
  if (
    detached &&
    (container?.['NetworkSettings']?.['SandboxID'] !== '' ||
      container?.['NetworkSettings']?.['SandboxKey'] !== '')
  ) {
    fail('DOWN_TARGETS_INVALID');
  }
  const imageInspection = inspectExactImage(
    requireCurrentImage ? contract.image : container?.['Image'],
  );
  const expectedImageId = imageInspection['Id'];
  const hostConfig = container?.['HostConfig'];
  const expectedPortBindings =
    service === 'pilot-ingress'
      ? { '3443/tcp': [{ HostIp: '127.0.0.1', HostPort: '3443' }] }
      : undefined;
  if (
    container?.['Name'] !== `/${expectedName}` ||
    container?.['Image'] !== expectedImageId ||
    !exactJson(imageInspection?.['Config']?.['Env'], contract.imageConfig.env) ||
    !exactJson(
      imageInspection?.['Config']?.['Entrypoint'],
      contract.imageConfig.sourceEntrypoint,
    ) ||
    !hasExactDockerCommand(imageInspection?.['Config']?.['Cmd'], contract.imageConfig.sourceCmd) ||
    (imageInspection?.['Config']?.['WorkingDir'] ?? '') !== contract.imageConfig.workingDir ||
    container?.['Config']?.['Image'] !== contract.image ||
    container?.['Config']?.['User'] !== contract.user ||
    !exactJson(container?.['Config']?.['Env'], contract.imageConfig.env) ||
    !exactJson(container?.['Config']?.['Entrypoint'], contract.imageConfig.entrypoint) ||
    !hasExactDockerCommand(container?.['Config']?.['Cmd'], contract.imageConfig.cmd) ||
    container?.['Config']?.['WorkingDir'] !== contract.imageConfig.workingDir ||
    !exactJson(container?.['Config']?.['ExposedPorts'], contract.exposedPorts) ||
    typeof labels !== 'object' ||
    labels === null ||
    labels['com.docker.compose.project'] !== PROJECT_NAME ||
    labels['com.docker.compose.service'] !== service ||
    labels['com.docker.compose.container-number'] !== '1' ||
    labels['com.docker.compose.oneoff'] !== 'False' ||
    hostConfig?.['NetworkMode'] !== contract.primaryNetwork ||
    !/^[a-f0-9]{64}$/u.test(labels['com.docker.compose.config-hash'] ?? '') ||
    hostConfig?.['ReadonlyRootfs'] !== true ||
    hostConfig?.['Privileged'] !== false ||
    hostConfig?.['PublishAllPorts'] !== false ||
    hostConfig?.['AutoRemove'] !== false ||
    hostConfig?.['CapDrop']?.join('\n') !== 'ALL' ||
    (hostConfig?.['CapAdd'] !== null && (hostConfig?.['CapAdd']?.length ?? 0) !== 0) ||
    hostConfig?.['SecurityOpt']?.join('\n') !== 'no-new-privileges:true' ||
    hostConfig?.['PidsLimit'] !== contract.pids ||
    hostConfig?.['Memory'] !== contract.memory ||
    hostConfig?.['NanoCpus'] !== contract.nanoCpus ||
    hostConfig?.['ShmSize'] !== contract.shm ||
    hostConfig?.['RestartPolicy']?.['Name'] !== 'no' ||
    hostConfig?.['RestartPolicy']?.['MaximumRetryCount'] !== 0 ||
    hostConfig?.['LogConfig']?.['Type'] !== 'local' ||
    !exactStringRecord(hostConfig?.['LogConfig']?.['Config'], {
      'max-file': '2',
      'max-size': '5m',
    }) ||
    hostConfig?.['Ulimits']?.length !== 1 ||
    hostConfig?.['Ulimits']?.[0]?.['Name'] !== 'nofile' ||
    hostConfig?.['Ulimits']?.[0]?.['Soft'] !== contract.nofile ||
    hostConfig?.['Ulimits']?.[0]?.['Hard'] !== contract.nofile ||
    hostConfig?.['Dns']?.join('\n') !== '127.0.0.1' ||
    hostConfig?.['DnsOptions']?.join('\n') !== 'timeout:1\nattempts:1\nndots:0' ||
    (contract.extraHosts.length > 0
      ? !exactJson(hostConfig?.['ExtraHosts'], contract.extraHosts)
      : !isEmptyDockerList(hostConfig?.['ExtraHosts'])) ||
    (contract.init ? hostConfig?.['Init'] !== true : !isDisabledDockerInit(hostConfig?.['Init'])) ||
    (expectedPortBindings === undefined
      ? !isEmptyDockerPortBindings(hostConfig?.['PortBindings'])
      : !exactJson(hostConfig?.['PortBindings'], expectedPortBindings))
  ) {
    fail('DOWN_TARGETS_INVALID');
  }

  const allMounts = container['Mounts'];
  const hostMounts = hostConfig?.['Mounts'];
  if (!Array.isArray(allMounts)) fail('DOWN_TARGETS_INVALID');
  const nonTmpfsMounts = allMounts.filter((mount) => mount['Type'] !== 'tmpfs');
  const destinations = nonTmpfsMounts.map((mount) => mount['Destination']).sort();
  const expectedDestinations =
    contract.mountProfile === 'api'
      ? LOCAL_PILOT_SECRET_FILES.map(({ basename }) => `/run/secrets/${basename}`).sort()
      : contract.mountProfile === 'postgresql'
        ? [
            '/etc/parenting-pilot/pg_hba.conf',
            '/etc/parenting-pilot/postgresql.conf',
            '/etc/parenting-pilot/start-postgresql.sh',
            '/var/lib/postgresql/data',
          ]
        : [];
  if (destinations.join('\n') !== expectedDestinations.join('\n')) {
    fail('DOWN_TARGETS_INVALID');
  }
  if (
    (expectedDestinations.length === 0 && !isEmptyDockerList(hostMounts)) ||
    (expectedDestinations.length > 0 &&
      (!Array.isArray(hostMounts) || hostMounts.length !== expectedDestinations.length))
  ) {
    fail('DOWN_TARGETS_INVALID');
  }
  if (expectedDestinations.length === 0) {
    if (Object.keys(contract.tmpfs).length !== 0 || !isEmptyDockerRecord(hostConfig?.['Tmpfs'])) {
      fail('DOWN_TARGETS_INVALID');
    }
    return attachments;
  }
  const hostMountByTarget = new Map(hostMounts.map((mount) => [mount?.['Target'], mount]));
  if (hostMountByTarget.size !== expectedDestinations.length) fail('DOWN_TARGETS_INVALID');
  for (const mount of nonTmpfsMounts) {
    const hostMount = hostMountByTarget.get(mount['Destination']);
    if (mount['Destination'] === '/var/lib/postgresql/data') {
      if (
        mount['Type'] !== 'volume' ||
        mount['Name'] !== VOLUME_NAME ||
        mount['RW'] !== true ||
        hostMount?.['Type'] !== 'volume' ||
        hostMount?.['Source'] !== VOLUME_NAME ||
        hostMount?.['Target'] !== '/var/lib/postgresql/data' ||
        !hasExactDockerMountReadOnly(hostMount, false) ||
        hostMount?.['VolumeOptions']?.['NoCopy'] !== true
      ) {
        fail('DOWN_TARGETS_INVALID');
      }
    } else {
      if (
        mount['Type'] !== 'bind' ||
        mount['RW'] !== false ||
        hostMount?.['Type'] !== 'bind' ||
        hostMount?.['Target'] !== mount['Destination'] ||
        hostMount?.['ReadOnly'] !== true ||
        !sameDockerBindSource(hostMount?.['Source'], mount['Source'])
      ) {
        fail('DOWN_TARGETS_INVALID');
      }
      assertExactBindSource(
        service,
        mount['Destination'],
        hostMount['Source'],
        expectedSecretSourceRoot,
      );
    }
  }

  if (!exactStringRecord(hostConfig?.['Tmpfs'], contract.tmpfs)) fail('DOWN_TARGETS_INVALID');
  return attachments;
}

function assertExactPilotNetworkAttachment(
  container,
  networkContract,
  ipAddress,
  interfaceName,
  gwPriority,
) {
  if (networkContract === undefined) fail('DOWN_TARGETS_INVALID');
  const settings = container?.['NetworkSettings'];
  const endpoint = settings?.['Networks']?.[networkContract.name];
  const networkId = endpoint?.['NetworkID'];
  if (
    !exactJson(endpoint?.['IPAMConfig'], { IPv4Address: ipAddress }) ||
    !exactJson(endpoint?.['DriverOpts'], {
      'com.docker.network.endpoint.ifname': interfaceName,
    }) ||
    endpoint?.['GwPriority'] !== gwPriority ||
    !/^[a-f0-9]{64}$/u.test(networkId ?? '') ||
    endpoint?.['IPv6Gateway'] !== '' ||
    endpoint?.['GlobalIPv6Address'] !== '' ||
    endpoint?.['GlobalIPv6PrefixLen'] !== 0
  ) {
    fail('DOWN_TARGETS_INVALID');
  }

  const attached =
    container?.['State']?.['Running'] === true &&
    container?.['State']?.['Status'] === 'running' &&
    /^[a-f0-9]{64}$/u.test(endpoint?.['EndpointID'] ?? '') &&
    endpoint?.['IPAddress'] === ipAddress &&
    /^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/u.test(endpoint?.['MacAddress'] ?? '') &&
    endpoint?.['IPPrefixLen'] === 29 &&
    /^[a-f0-9]{64}$/u.test(settings?.['SandboxID'] ?? '') &&
    typeof settings?.['SandboxKey'] === 'string' &&
    settings['SandboxKey'].length > 0;
  const detached =
    container?.['State']?.['Running'] === false &&
    ['created', 'exited'].includes(container?.['State']?.['Status']) &&
    endpoint?.['EndpointID'] === '' &&
    endpoint?.['IPAddress'] === '' &&
    endpoint?.['MacAddress'] === '' &&
    endpoint?.['IPPrefixLen'] === 0 &&
    settings?.['SandboxID'] === '' &&
    settings?.['SandboxKey'] === '';
  const expectedAttachedGateway = networkContract.internal ? '' : networkContract.gateway;
  const validGateway = attached
    ? endpoint?.['Gateway'] === expectedAttachedGateway
    : endpoint?.['Gateway'] === '' || endpoint?.['Gateway'] === expectedAttachedGateway;
  if (attached === detached || !validGateway) fail('DOWN_TARGETS_INVALID');
  return Object.freeze({
    attached,
    endpointId: endpoint['EndpointID'],
    ipAddress: endpoint['IPAddress'],
    macAddress: endpoint['MacAddress'],
    networkId,
  });
}

function sameDockerBindSource(left, right) {
  return (
    typeof left === 'string' &&
    typeof right === 'string' &&
    (left === right || `/host_mnt${left}` === right || `/host_mnt${right}` === left)
  );
}

function hasExactDockerMountReadOnly(mount, expected) {
  const observed = mount?.['ReadOnly'];
  return observed === expected || (expected === false && observed === undefined);
}

function assertExactBindSource(service, destination, observedSource, expectedSecretSourceRoot) {
  let expectedSource;
  if (service === 'pilot-api') {
    if (typeof expectedSecretSourceRoot !== 'string' || !isAbsolute(expectedSecretSourceRoot)) {
      fail('DOWN_TARGETS_INVALID');
    }
    expectedSource = resolve(expectedSecretSourceRoot, basename(destination));
  } else {
    expectedSource = resolve('infra/local-pilot', basename(destination));
  }
  if (observedSource !== expectedSource && observedSource !== `/host_mnt${expectedSource}`) {
    fail('DOWN_TARGETS_INVALID');
  }
}

function deriveExactPilotSecretSourceRoot(container, requireLiveBundle) {
  const mounts = container?.['HostConfig']?.['Mounts'];
  if (!Array.isArray(mounts)) fail('DOWN_TARGETS_INVALID');
  const expectedByDestination = new Map(
    LOCAL_PILOT_SECRET_FILES.map(({ basename: secretBasename }) => [
      `/run/secrets/${secretBasename}`,
      secretBasename,
    ]),
  );
  const secretMounts = mounts.filter((mount) => expectedByDestination.has(mount?.['Target']));
  if (secretMounts.length !== expectedByDestination.size) fail('DOWN_TARGETS_INVALID');
  const roots = new Set();
  for (const mount of secretMounts) {
    if (mount?.['Type'] !== 'bind' || mount?.['ReadOnly'] !== true) {
      fail('DOWN_TARGETS_INVALID');
    }
    const hostSource = normalizedDockerHostSource(mount['Source']);
    const expectedBasename = expectedByDestination.get(mount['Target']);
    if (basename(hostSource) !== expectedBasename) fail('DOWN_TARGETS_INVALID');
    roots.add(dirname(hostSource));
  }
  if (roots.size !== 1) fail('DOWN_TARGETS_INVALID');
  const [root] = roots;
  const configuredRoot = process.env['PA_LOCAL_PILOT_SECRET_SOURCE_ROOT'];
  if (configuredRoot !== undefined && normalizedDockerHostSource(configuredRoot) !== root) {
    fail('DOWN_TARGETS_INVALID');
  }
  if (requireLiveBundle) {
    const bundle = validateSecretSourcePath(root, false);
    if (bundle.secretSourceRoot !== root) fail('DOWN_TARGETS_INVALID');
    if (configuredRoot !== undefined) {
      if (
        typeof configuredRoot !== 'string' ||
        !isAbsolute(configuredRoot) ||
        normalize(configuredRoot) !== configuredRoot ||
        realpathSync(configuredRoot) !== root
      ) {
        fail('DOWN_TARGETS_INVALID');
      }
    }
  }
  return root;
}

function normalizedDockerHostSource(value) {
  if (typeof value !== 'string' || !isAbsolute(value) || normalize(value) !== value) {
    fail('DOWN_TARGETS_INVALID');
  }
  const normalized = value.startsWith('/host_mnt/') ? value.slice('/host_mnt'.length) : value;
  if (!isAbsolute(normalized) || normalize(normalized) !== normalized) fail('DOWN_TARGETS_INVALID');
  return normalized;
}

function assertDockerCompatibility() {
  let serverVersion;
  try {
    serverVersion = JSON.parse(
      capturedDocker(['version', '--format', '{{json .Server.Version}}']).trim(),
    );
  } catch {
    fail('DOCKER_VERSION_UNSUPPORTED');
  }
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u.exec(serverVersion);
  if (match === null || Number(match[1]) < 28) fail('DOCKER_VERSION_UNSUPPORTED');
}

function assertNoSubnetOverlap() {
  const targets = NETWORK_CONTRACTS.map((network) => ({
    contract: network,
    parsed: parseCidr(network.cidr),
  }));
  for (let left = 0; left < targets.length; left += 1) {
    for (let right = left + 1; right < targets.length; right += 1) {
      if (cidrOverlaps(targets[left].parsed, targets[right].parsed)) fail('NETWORK_OVERLAP');
    }
  }
  const existingPilotNetworks = new Set();
  const networkIds = capturedDocker(['network', 'ls', '--quiet'])
    .trim()
    .split('\n')
    .filter(Boolean);
  if (networkIds.length > 0) {
    const networks = inspectDockerJson(['network', 'inspect', ...networkIds]);
    for (const network of networks) {
      const contract = NETWORK_BY_NAME.get(network['Name']);
      if (contract !== undefined) {
        assertExistingPilotNetwork(network, contract);
        existingPilotNetworks.add(contract.name);
        continue;
      }
      for (const config of network['IPAM']?.['Config'] ?? []) {
        if (typeof config?.['Subnet'] !== 'string' || config['Subnet'].includes(':')) continue;
        const observed = parseCidr(config['Subnet']);
        if (targets.some(({ parsed }) => cidrOverlaps(parsed, observed))) fail('NETWORK_OVERLAP');
      }
    }
  }

  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      const prefix = netmaskPrefix(address.netmask);
      const isExpectedExistingBridge = NETWORK_CONTRACTS.some(
        (network) =>
          existingPilotNetworks.has(network.name) &&
          address.address === network.gateway &&
          prefix === 29,
      );
      if (
        !isExpectedExistingBridge &&
        targets.some(({ parsed }) =>
          cidrOverlaps(parsed, parseCidr(`${address.address}/${prefix}`)),
        )
      ) {
        fail('NETWORK_OVERLAP');
      }
    }
  }
}

function assertExistingPilotNetwork(
  network,
  contract,
  expectedEndpointNames = [],
  expectedEndpoints = new Map(),
) {
  const configs = network['IPAM']?.['Config'];
  const options = network['Options'];
  const labels = network['Labels'];
  const containers = network['Containers'];
  if (
    !/^[a-f0-9]{64}$/u.test(network['Id'] ?? '') ||
    network['Name'] !== contract.name ||
    network['Driver'] !== 'bridge' ||
    network['Scope'] !== 'local' ||
    network['Internal'] !== contract.internal ||
    network['Attachable'] !== false ||
    network['Ingress'] !== false ||
    network['EnableIPv6'] !== false ||
    !Array.isArray(configs) ||
    configs.length !== 1 ||
    configs[0]?.['Subnet'] !== contract.cidr ||
    configs[0]?.['Gateway'] !== contract.gateway ||
    !exactStringRecord(options, {
      'com.docker.network.bridge.enable_icc': contract.interContainerCommunication,
      'com.docker.network.bridge.enable_ip_masquerade': 'false',
      'com.docker.network.bridge.gateway_mode_ipv4': contract.gatewayMode,
      'com.docker.network.bridge.host_binding_ipv4': '127.0.0.1',
      'com.docker.network.enable_ipv4': 'true',
      'com.docker.network.enable_ipv6': 'false',
    }) ||
    typeof labels !== 'object' ||
    labels === null ||
    Object.keys(labels).sort().join('\n') !==
      [
        'com.docker.compose.config-hash',
        'com.docker.compose.network',
        'com.docker.compose.project',
        'com.docker.compose.version',
      ]
        .sort()
        .join('\n') ||
    !/^[a-f0-9]{64}$/u.test(labels['com.docker.compose.config-hash']) ||
    labels['com.docker.compose.network'] !== contract.key ||
    labels['com.docker.compose.project'] !== PROJECT_NAME ||
    typeof labels['com.docker.compose.version'] !== 'string' ||
    typeof containers !== 'object' ||
    containers === null ||
    Object.values(containers)
      .map((endpoint) => endpoint?.['Name'])
      .sort()
      .join('\n') !== [...expectedEndpointNames].sort().join('\n')
  ) {
    fail('NETWORK_INVALID');
  }
  if (
    Object.keys(containers).sort().join('\n') !== [...expectedEndpoints.keys()].sort().join('\n')
  ) {
    fail('NETWORK_INVALID');
  }
  for (const [containerId, expected] of expectedEndpoints) {
    if (
      containers[containerId]?.['Name'] !== expected.name ||
      containers[containerId]?.['EndpointID'] !== expected.endpointId ||
      containers[containerId]?.['IPv4Address'] !== `${expected.ipAddress}/29` ||
      containers[containerId]?.['IPv6Address'] !== '' ||
      containers[containerId]?.['MacAddress'] !== expected.macAddress
    ) {
      fail('NETWORK_INVALID');
    }
  }
}

function exactStringRecord(value, expected) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.keys(value).sort().join('\n') !== Object.keys(expected).sort().join('\n')
  ) {
    return false;
  }
  return Object.entries(expected).every(([name, expectedValue]) => value[name] === expectedValue);
}

async function assertSyntheticReadiness(secretSourceRoot) {
  const certificate = readFileSync(resolve(secretSourceRoot, 'tls-certificate.pem'));
  try {
    const result = await new Promise((resolvePromise, rejectPromise) => {
      const request = httpsRequest(
        {
          hostname: '127.0.0.1',
          port: 3443,
          path: '/pilot/v1/synthetic-readiness',
          method: 'GET',
          ca: certificate,
          headers: {
            host: '127.0.0.1:3443',
            'sec-fetch-site': 'same-origin',
            'sec-fetch-mode': 'cors',
            'sec-fetch-dest': 'empty',
          },
          timeout: 3_000,
        },
        (response) => {
          response.setEncoding('utf8');
          let body = '';
          response.on('data', (chunk) => {
            body += chunk;
            if (body.length > 4_096) request.destroy();
          });
          response.on('end', () => resolvePromise({ status: response.statusCode, body }));
        },
      );
      request.once('timeout', () => request.destroy(new Error('timeout')));
      request.once('error', rejectPromise);
      request.end();
    });
    if (result.status !== 200 || result.body !== FIXED_READY_BODY) fail('READINESS_FAILED');
    process.stdout.write('LOCAL_PILOT_SYNTHETIC_READINESS_OK\n');
  } catch (error) {
    if (isFixedFailure(error)) throw error;
    fail('READINESS_FAILED');
  } finally {
    certificate.fill(0);
  }
}

function runCompose(args, environment) {
  run(
    'docker',
    ['compose', '--project-name', PROJECT_NAME, '--file', COMPOSE_FILE, ...args],
    environment,
    true,
  );
}

function inspectDockerJson(args) {
  const output = capturedDocker(args);
  try {
    return JSON.parse(output);
  } catch {
    fail('DOCKER_RESPONSE_INVALID');
  }
}

function capturedDocker(args) {
  const result = spawnSync('docker', args, {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 30_000,
  });
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    typeof result.stdout !== 'string'
  ) {
    fail('DOCKER_COMMAND_FAILED');
  }
  return result.stdout;
}

function run(executable, args, environment, inherit, timeout) {
  const options = {
    cwd: process.cwd(),
    env: environment,
    stdio: inherit ? 'inherit' : 'ignore',
    ...(timeout === null
      ? {}
      : { timeout: timeout ?? (executable === 'docker' ? 600_000 : 120_000) }),
  };
  const result = spawnSync(executable, args, options);
  if (result.error !== undefined || result.signal !== null || result.status !== 0) {
    fail('COMMAND_FAILED');
  }
}

function parseCidr(value) {
  const [address, rawPrefix, extra] = value.split('/');
  const prefix = Number(rawPrefix);
  if (extra !== undefined || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    fail('NETWORK_RESPONSE_INVALID');
  }
  const ip = ipv4Integer(address);
  const hostBits = 32 - prefix;
  const size = 2 ** hostBits;
  const start = Math.floor(ip / size) * size;
  return Object.freeze({ start, end: start + size - 1 });
}

function ipv4Integer(value) {
  const octets = value.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    fail('NETWORK_RESPONSE_INVALID');
  }
  return octets.reduce((result, octet) => result * 256 + octet, 0);
}

function netmaskPrefix(value) {
  const bits = value
    .split('.')
    .map(Number)
    .map((octet) => octet.toString(2).padStart(8, '0'))
    .join('');
  if (!/^1*0*$/u.test(bits)) fail('NETWORK_RESPONSE_INVALID');
  return bits.indexOf('0') === -1 ? 32 : bits.indexOf('0');
}

function cidrOverlaps(left, right) {
  return left.start <= right.end && right.start <= left.end;
}

function isFixedFailure(error) {
  return error instanceof Error && error.name === 'LocalPilotControlError';
}

function fail(code) {
  const error = new Error(code);
  error.name = 'LocalPilotControlError';
  throw error;
}

function redactUnhandledFailure(error) {
  const code = isFixedFailure(error) ? error.message : 'LOCAL_PILOT_CONTROL_FAILED';
  process.stderr.write(`${code}\n`);
  process.exit(1);
}
