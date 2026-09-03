import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmod, lstat, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';

class ProbeError extends Error {}

const NODE_IMAGE =
  'node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d';
const COMPOSE_IGNORED_SECRET_METADATA_WARNING =
  /^time="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})" level=warning msg="secrets `uid`, `gid` and `mode` are not supported, they will be ignored"\n$/u;
const canonicalTemporaryRoot = await realpath(resolve(tmpdir()));
const nonce = randomBytes(8).toString('hex');
const projectName = `parenting-assistant-pilot-secret-probe-${nonce}`;
const containerName = `${projectName}-probe`;
const secretCanary = `synthetic-secret-mount-probe-${randomBytes(32).toString('base64url')}`;
let fixtureRoot;
let source;
let expectedImageId;
let containerId;
let failed = false;
let diagnostic = 'UNKNOWN';
let cleanupFailed = false;

if (process.argv.length !== 2) fail('ARGS');
if (process.env['PA_LOCAL_PILOT_SYNTHETIC_ACK'] !== 'SYNTHETIC_ONLY') fail('ACK');

try {
  fixtureRoot = await mkdtemp(join(canonicalTemporaryRoot, 'parenting-pilot-secret-probe-'));
  if (
    (await realpath(fixtureRoot)) !== fixtureRoot ||
    !fixtureRoot.startsWith(`${canonicalTemporaryRoot}${sep}`)
  ) {
    invalid('FIXTURE_ROOT');
  }
  source = join(fixtureRoot, 'probe-secret');
  await writeFile(source, `${secretCanary}\n`, {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });
  await chmod(source, 0o400);
  if ((await realpath(source)) !== source) invalid('SOURCE_PATH');

  const imageInspection = dockerJson(['image', 'inspect', NODE_IMAGE]);
  expectedImageId = imageInspection?.[0]?.['Id'];
  if (
    !Array.isArray(imageInspection) ||
    imageInspection.length !== 1 ||
    !/^sha256:[a-f0-9]{64}$/u.test(expectedImageId)
  ) {
    invalid('IMAGE_INSPECT');
  }

  const result = spawnSync(
    'docker',
    [
      'compose',
      '--progress',
      'quiet',
      '--project-name',
      projectName,
      '--file',
      '-',
      'run',
      '--detach',
      '--no-deps',
      '--name',
      containerName,
      'probe',
    ],
    {
      cwd: process.cwd(),
      env: process.env,
      encoding: 'utf8',
      input: probeCompose(source),
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30_000,
    },
  );
  if (typeof result.stdout !== 'string' || typeof result.stderr !== 'string') {
    invalid('COMPOSE_OUTPUT_TYPE');
  }
  assertNoSensitiveOutput(result.stdout, false);
  assertNoSensitiveOutput(result.stderr, false);
  if (result.stderr !== '' && !COMPOSE_IGNORED_SECRET_METADATA_WARNING.test(result.stderr)) {
    invalid('COMPOSE_STDERR');
  }
  if (result.error !== undefined) invalid('COMPOSE_SPAWN');
  if (result.signal !== null) invalid('COMPOSE_SIGNAL');
  if (result.status !== 0) invalid('COMPOSE_RUN_EXIT');
  const runLines = result.stdout
    .trim()
    .split('\n')
    .filter((line) => line.trim() !== '');
  containerId = runLines.at(-1)?.trim();
  if (containerId === undefined || !/^[a-f0-9]{64}$/u.test(containerId)) {
    invalid('CONTAINER_ID');
  }

  const waitResult = docker(['container', 'wait', containerId], 30_000);
  if (waitResult.stdout.trim() !== '0') invalid('CONTAINER_EXIT_NONZERO');

  const inspected = dockerJson(['container', 'inspect', containerId], true);
  const container = assertExactProbeContainer(inspected, containerId);
  if (container?.['State']?.['Running'] !== false) invalid('CONTAINER_RUNNING');

  const logs = docker(['container', 'logs', containerId], 10_000).stdout;
  const lines = logs
    .trim()
    .split('\n')
    .filter((line) => line.trim() !== '');
  let observation;
  try {
    observation = JSON.parse(lines.at(-1));
  } catch {
    invalid('OUTPUT_FORMAT');
  }
  for (const name of [
    'rootUid',
    'rootGid',
    'rootMode',
    'fileUid',
    'fileGid',
    'fileMode',
    'fileLinks',
  ]) {
    if (!Number.isSafeInteger(observation?.[name])) invalid('OUTPUT_SHAPE');
  }
  if (typeof observation?.readable !== 'boolean') invalid('OUTPUT_SHAPE');
  if (
    observation?.rootUid !== 0 ||
    observation?.rootGid !== 0 ||
    observation?.rootMode !== 0o755 ||
    observation?.fileUid !== 10_001 ||
    observation?.fileGid !== 10_001 ||
    observation?.fileMode !== 0o400 ||
    observation?.fileLinks !== 1 ||
    observation?.readable !== true
  ) {
    invalid('OBSERVATION_POLICY');
  }
} catch (error) {
  failed = true;
  diagnostic = error instanceof ProbeError ? error.message : 'RUNTIME_ERROR';
} finally {
  try {
    const cleanupIds = exactProbeIds();
    if (cleanupIds.length > 1) invalid('CLEANUP_ID_COUNT');
    if (cleanupIds.length === 1) {
      const cleanupId = cleanupIds[0];
      if (!/^[a-f0-9]{64}$/u.test(cleanupId)) invalid('CLEANUP_ID');
      const cleanupInspection = dockerJson(['container', 'inspect', cleanupId], true);
      const cleanupContainer = assertExactProbeContainer(cleanupInspection, cleanupId);
      const removalArgs = ['container', 'rm'];
      if (cleanupContainer?.['State']?.['Running'] === true) removalArgs.push('--force');
      removalArgs.push(cleanupId);
      const removed = docker(removalArgs, 10_000).stdout.trim();
      if (removed !== cleanupId && removed !== containerName) {
        invalid('CLEANUP_REMOVE_OUTPUT');
      }
    }
    if (exactProbeIds().length !== 0) invalid('CLEANUP_NOT_ABSENT');
  } catch {
    cleanupFailed = true;
  }
  try {
    if (fixtureRoot !== undefined) {
      const stats = await lstat(fixtureRoot);
      if (
        !stats.isDirectory() ||
        stats.isSymbolicLink() ||
        (await realpath(fixtureRoot)) !== fixtureRoot ||
        !fixtureRoot.startsWith(`${canonicalTemporaryRoot}${sep}`)
      ) {
        cleanupFailed = true;
      } else {
        await rm(fixtureRoot, { recursive: true, force: false });
      }
    }
  } catch {
    cleanupFailed = true;
  }
}
if (cleanupFailed) fail('CLEANUP_FAILED');
if (failed) fail(diagnostic);
process.stdout.write('LOCAL_PILOT_SECRET_MOUNT_OK\n');

function probeCompose(source) {
  return `
name: ${projectName}
services:
  probe:
    image: ${NODE_IMAGE}
    pull_policy: never
    user: '10001:10001'
    network_mode: none
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    secrets:
      - source: probe-secret
        target: probe-secret
        uid: '10001'
        gid: '10001'
        mode: 0400
    entrypoint:
      - node
      - -e
      - >-
        const fs=require('node:fs');const root=fs.lstatSync('/run/secrets');
        const file=fs.lstatSync('/run/secrets/probe-secret');let readable=true;
        try{fs.readFileSync('/run/secrets/probe-secret')}catch{readable=false}
        process.stdout.write(JSON.stringify({rootUid:root.uid,rootGid:root.gid,
        rootMode:root.mode&4095,fileUid:file.uid,fileGid:file.gid,fileMode:file.mode&4095,
        fileLinks:file.nlink,readable}));
secrets:
  probe-secret:
    file: ${JSON.stringify(source)}
`;
}

function docker(args, timeout, allowCanonicalSourceInStdout = false) {
  const result = spawnSync('docker', args, {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
  });
  if (typeof result.stdout !== 'string' || typeof result.stderr !== 'string') {
    invalid('DOCKER_OUTPUT_TYPE');
  }
  assertNoSensitiveOutput(result.stdout, allowCanonicalSourceInStdout);
  assertNoSensitiveOutput(result.stderr, false);
  if (result.stderr !== '') invalid('DOCKER_STDERR');
  if (result.error !== undefined) invalid('DOCKER_SPAWN');
  if (result.signal !== null) invalid('DOCKER_SIGNAL');
  if (result.status !== 0) invalid('DOCKER_EXIT');
  return result;
}

function dockerJson(args, allowCanonicalSourceInStdout = false) {
  try {
    const parsed = JSON.parse(docker(args, 10_000, allowCanonicalSourceInStdout).stdout);
    if (allowCanonicalSourceInStdout) assertInspectionSensitiveFields(parsed);
    return parsed;
  } catch (error) {
    if (error instanceof ProbeError) throw error;
    invalid('DOCKER_JSON');
  }
}

function assertInspectionSensitiveFields(inspection) {
  visit(inspection, []);

  function visit(value, path) {
    if (typeof value === 'string') {
      if (value.includes(secretCanary)) invalid('SENSITIVE_OUTPUT');
      if (source !== undefined && value.includes(source)) {
        const field = path.join('.');
        if (
          (field !== '0.HostConfig.Mounts.0.Source' || value !== source) &&
          (field !== '0.Mounts.0.Source' || !isExactDockerBindSource(value))
        ) {
          invalid('SENSITIVE_OUTPUT');
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const [index, entry] of value.entries()) visit(entry, [...path, String(index)]);
      return;
    }
    if (typeof value === 'object' && value !== null) {
      for (const [name, entry] of Object.entries(value)) visit(entry, [...path, name]);
    }
  }
}

function exactProbeIds() {
  return docker(
    ['container', 'ls', '--all', '--no-trunc', '--quiet', '--filter', `name=^/${containerName}$`],
    10_000,
  )
    .stdout.trim()
    .split('\n')
    .filter(Boolean);
}

function assertExactProbeContainer(inspection, expectedContainerId) {
  if (source === undefined || expectedImageId === undefined) invalid('INSPECT_CONTEXT');
  if (!Array.isArray(inspection) || inspection.length !== 1) invalid('INSPECT_SHAPE');
  const container = inspection[0];
  const labels = container?.['Config']?.['Labels'];
  const hostConfig = container?.['HostConfig'];
  const mounts = container?.['Mounts'];
  const hostMounts = hostConfig?.['Mounts'];
  const mount = mounts?.[0];
  const hostMount = hostMounts?.[0];
  if (
    container?.['Id'] !== expectedContainerId ||
    (containerId !== undefined && containerId !== expectedContainerId) ||
    container?.['Name'] !== `/${containerName}` ||
    container?.['Image'] !== expectedImageId ||
    container?.['Config']?.['Image'] !== NODE_IMAGE ||
    container?.['Config']?.['User'] !== '10001:10001' ||
    typeof labels !== 'object' ||
    labels === null ||
    labels['com.docker.compose.project'] !== projectName ||
    labels['com.docker.compose.service'] !== 'probe' ||
    labels['com.docker.compose.oneoff'] !== 'True' ||
    hostConfig?.['ReadonlyRootfs'] !== true ||
    hostConfig?.['NetworkMode'] !== 'none' ||
    hostConfig?.['Privileged'] !== false ||
    hostConfig?.['PublishAllPorts'] !== false ||
    hostConfig?.['AutoRemove'] !== false ||
    hostConfig?.['CapDrop']?.join('\n') !== 'ALL' ||
    (hostConfig?.['CapAdd'] !== null && (hostConfig?.['CapAdd']?.length ?? 0) !== 0) ||
    hostConfig?.['SecurityOpt']?.length !== 1 ||
    hostConfig?.['SecurityOpt']?.[0] !== 'no-new-privileges:true' ||
    hostConfig?.['RestartPolicy']?.['Name'] !== 'no' ||
    hostConfig?.['RestartPolicy']?.['MaximumRetryCount'] !== 0 ||
    !Array.isArray(mounts) ||
    mounts.length !== 1 ||
    !isExactDockerBindSource(mount?.['Source']) ||
    mount?.['Destination'] !== '/run/secrets/probe-secret' ||
    mount?.['Type'] !== 'bind' ||
    mount?.['RW'] !== false ||
    !Array.isArray(hostMounts) ||
    hostMounts.length !== 1 ||
    hostMount?.['Source'] !== source ||
    hostMount?.['Target'] !== '/run/secrets/probe-secret' ||
    hostMount?.['Type'] !== 'bind' ||
    hostMount?.['ReadOnly'] !== true ||
    (container?.['State']?.['Running'] !== true && container?.['State']?.['Running'] !== false)
  ) {
    invalid('INSPECT_POLICY');
  }
  return container;
}

function isExactDockerBindSource(value) {
  return source !== undefined && (value === source || value === `/host_mnt${source}`);
}

function assertNoSensitiveOutput(output, allowCanonicalSource) {
  if (output.includes(secretCanary)) invalid('SENSITIVE_OUTPUT');
  if (!allowCanonicalSource && source !== undefined && output.includes(source)) {
    invalid('SENSITIVE_OUTPUT');
  }
}

function fail(diagnostic = 'PRECONDITION') {
  process.stderr.write(`LOCAL_PILOT_SECRET_MOUNT_FAILED_${diagnostic}\n`);
  process.exit(1);
}

function invalid(code) {
  throw new ProbeError(code);
}
