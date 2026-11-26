import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import process from 'node:process';

import { PROHIBITED_RUNTIME_ARTIFACT_PATTERN_SOURCE } from '../infra/local-pilot/runtime-path-policy.mjs';

const IMAGE = 'parenting-assistant-local-pilot:synthetic-v1';
const INGRESS_IMAGE = 'parenting-assistant-local-pilot-ingress:synthetic-v1';
const ENTRYPOINT = ['node', 'apps/pilot-api/dist/synthetic-https-index.js'];
const ENVIRONMENT = [
  'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  'NODE_VERSION=24.18.0',
  'YARN_VERSION=1.22.22',
  'NODE_ENV=production',
];
const probeNonce = randomBytes(8).toString('hex');
const probeName = `parenting-assistant-local-pilot-image-probe-${probeNonce}`;
const probeValue = `image-${probeNonce}`;
const ingressProbeName = `parenting-assistant-local-pilot-ingress-image-probe-${probeNonce}`;
const ingressProbeValue = `ingress-image-${probeNonce}`;

process.once('uncaughtException', redactFailure);
process.once('unhandledRejection', redactFailure);

if (process.argv.length !== 2 || process.env['PA_LOCAL_PILOT_SYNTHETIC_ACK'] !== 'SYNTHETIC_ONLY') {
  fail();
}

const inspected = inspectImage(IMAGE);
const configuredCommand = inspected?.Config?.Cmd;
if (
  inspected?.Config?.User !== '10001:10001' ||
  inspected?.Config?.WorkingDir !== '/workspace' ||
  JSON.stringify(inspected?.Config?.Entrypoint) !== JSON.stringify(ENTRYPOINT) ||
  (configuredCommand !== undefined &&
    configuredCommand !== null &&
    (!Array.isArray(configuredCommand) || configuredCommand.length !== 0)) ||
  JSON.stringify(inspected?.Config?.Env) !== JSON.stringify(ENVIRONMENT) ||
  inspected?.Config?.Labels?.['com.parenting-assistant.data-class'] !== 'synthetic-only' ||
  inspected?.Config?.Labels?.['com.parenting-assistant.runtime-profile'] !==
    'local-pilot-synthetic-https-v1'
) {
  fail();
}

let proof;
try {
  proof = runDocker([
    'run',
    '--rm',
    '--pull=never',
    '--name',
    probeName,
    '--label',
    `com.parenting-assistant.local-pilot.probe=${probeValue}`,
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--pids-limit=64',
    '--memory=256m',
    '--entrypoint=node',
    IMAGE,
    '--input-type=module',
    '-e',
    imageProofSource(),
  ]).trim();
} finally {
  cleanupExactProbe(probeName, IMAGE, probeValue);
}

if (proof !== 'LOCAL_PILOT_IMAGE_POLICY_OK') fail();

const ingressInspected = inspectImage(INGRESS_IMAGE);
const ingressCommand = ingressInspected?.Config?.Cmd;
if (
  ingressInspected?.Config?.User !== '10001:10001' ||
  ingressInspected?.Config?.WorkingDir !== '/app' ||
  JSON.stringify(ingressInspected?.Config?.Entrypoint) !==
    JSON.stringify(['node', 'tcp-ingress.mjs']) ||
  (ingressCommand !== undefined &&
    ingressCommand !== null &&
    (!Array.isArray(ingressCommand) || ingressCommand.length !== 0)) ||
  JSON.stringify(ingressInspected?.Config?.Env) !== JSON.stringify(ENVIRONMENT) ||
  JSON.stringify(ingressInspected?.Config?.ExposedPorts) !== JSON.stringify({ '3443/tcp': {} }) ||
  ingressInspected?.Config?.Labels?.['com.parenting-assistant.data-class'] !== 'synthetic-only' ||
  ingressInspected?.Config?.Labels?.['com.parenting-assistant.runtime-profile'] !==
    'local-pilot-synthetic-ingress-v1'
) {
  fail();
}

let ingressProof;
try {
  ingressProof = runDocker([
    'run',
    '--rm',
    '--pull=never',
    '--name',
    ingressProbeName,
    '--label',
    `com.parenting-assistant.local-pilot.probe=${ingressProbeValue}`,
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--pids-limit=32',
    '--memory=64m',
    '--entrypoint=node',
    INGRESS_IMAGE,
    '--input-type=module',
    '-e',
    ingressImageProofSource(),
  ]).trim();
} finally {
  cleanupExactProbe(ingressProbeName, INGRESS_IMAGE, ingressProbeValue);
}
if (ingressProof !== 'LOCAL_PILOT_INGRESS_IMAGE_POLICY_OK') fail();
process.stdout.write(`${proof}\n${ingressProof}\n`);

function inspectImage(image) {
  const output = runDocker(['image', 'inspect', image]);
  try {
    const parsed = JSON.parse(output);
    if (!Array.isArray(parsed) || parsed.length !== 1) fail();
    return parsed[0];
  } catch {
    fail();
  }
}

function imageProofSource() {
  return `
    import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
    import { createRequire } from 'node:module';
    import { join } from 'node:path';
    const fail = () => process.exit(1);
    const expectedWorkspaces = ['config', 'contracts', 'db', 'domain', 'safety'];
    const offlineAuthorityArtifacts = [
      '/workspace/apps/pilot-api/dist/offline-synthetic-contract.js',
      '/workspace/apps/pilot-api/dist/offline-synthetic-index.js',
      '/workspace/apps/pilot-api/dist/offline-synthetic-initializer.js',
      '/workspace/apps/pilot-api/dist/offline-purge-fence.js',
      '/workspace/apps/pilot-api/dist/offline-purge-watermark.js',
      '/workspace/apps/pilot-api/dist/offline-purge-recovery-runner.js',
      '/workspace/apps/pilot-api/dist/offline-cold-archive.js',
      '/workspace/apps/pilot-api/dist/offline-cold-backup.js',
      '/workspace/apps/pilot-api/dist/offline-quarantine-restore.js',
      '/workspace/packages/db/dist/local-pilot-purge.js',
      '/workspace/packages/db/pilot-migrations',
    ];
    if (offlineAuthorityArtifacts.some(artifactPath => existsSync(artifactPath))) fail();
    if (readdirSync('/workspace/apps/pilot-api/dist').some(name => /^offline-[a-z0-9-]+\\.js$/u.test(name))) fail();
    if (readdirSync('/workspace/apps/pilot-api/dist').some(name => /^real-text-alpha(?:-[a-z0-9]+)*\\.js$/u.test(name))) fail();
    if (readdirSync('/workspace/packages/db/dist').some(name => name === 'local-pilot-purge.js')) fail();
    if (JSON.stringify(readdirSync('/workspace/apps').sort()) !== JSON.stringify(['pilot-api'])) fail();
    if (JSON.stringify(readdirSync('/workspace/packages').sort()) !== JSON.stringify(expectedWorkspaces)) fail();
    const runtimeManifest = JSON.parse(readFileSync('/workspace/package.json', 'utf8'));
    const databaseManifest = JSON.parse(readFileSync('/workspace/packages/db/package.json', 'utf8'));
    if (JSON.stringify(databaseManifest.exports) !== JSON.stringify({'.':{default:'./dist/index.js'}})
      || JSON.stringify(Object.keys(databaseManifest.exports)) !== JSON.stringify(['.'])
      || JSON.stringify(databaseManifest).includes('local-pilot-purge')) fail();
    const directNames = Object.keys(runtimeManifest.dependencies ?? {}).sort();
    if (JSON.stringify(directNames) !== JSON.stringify(['@fastify/helmet','@fastify/rate-limit','fastify','pg','zod'])) fail();
    const inventory = JSON.parse(readFileSync('/workspace/production-dependency-inventory.json', 'utf8'));
    if (!Array.isArray(inventory) || inventory.length < directNames.length) fail();
    const retiredWorkspaces = ['channels', 'queue'].map(name => '@parenting-assistant/' + name);
    const prohibited = ['@alicloud','bullmq','ioredis','pg-cloudflare','@parenting-assistant/agent','@parenting-assistant/local-alpha-core','@parenting-assistant/providers', ...retiredWorkspaces];
    if (inventory.some(entry => typeof entry !== 'string' || prohibited.some(name => entry === name || entry.startsWith(name + '@')))) fail();
    const require = createRequire('/workspace/package.json');
    try { require.resolve('@parenting-assistant/db/local-pilot-purge'); fail(); }
    catch (error) { if (error?.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') fail(); }
    try { await import('@parenting-assistant/db/local-pilot-purge'); fail(); }
    catch (error) { if (error?.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') fail(); }
    for (const name of prohibited) {
      try { require.resolve(name); fail(); } catch (error) { if (error?.code !== 'MODULE_NOT_FOUND') fail(); }
    }
    const scope = '/workspace/node_modules/@parenting-assistant';
    if (JSON.stringify(readdirSync(scope).sort()) !== JSON.stringify(expectedWorkspaces)) fail();
    for (const name of expectedWorkspaces) {
      const link = join(scope, name);
      if (!lstatSync(link).isSymbolicLink()) fail();
      if (realpathSync(link) !== join('/workspace/packages', name)) fail();
    }
    const expectedSafetyFiles = ['classifier.js','control-plane.js','index.js','precheck.js','rules.js','templates.js','types.js'];
    if (JSON.stringify(readdirSync('/workspace/packages/safety/dist').sort()) !== JSON.stringify(expectedSafetyFiles)) fail();
    if (readFileSync('/workspace/packages/safety/dist/index.js', 'utf8') !== "export { evaluateSafety } from './control-plane.js';\\n") fail();
    const prohibitedArtifact = new RegExp(${JSON.stringify(PROHIBITED_RUNTIME_ARTIFACT_PATTERN_SOURCE)}, 'u');
    const pending = ['/workspace/apps', '/workspace/packages', '/workspace/node_modules'];
    while (pending.length > 0) {
      const directory = pending.pop();
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        const relativePath = path.slice('/workspace/'.length);
        if (relativePath.split('/').some(segment => prohibitedArtifact.test(segment))
          || entry.name.endsWith('.map') || entry.name.endsWith('.d.ts')
          || entry.name.endsWith('.d.mts') || entry.name.endsWith('.d.cts')
          || entry.name.endsWith('.tsbuildinfo')) fail();
        if (entry.isSymbolicLink()) {
          if (!path.startsWith(scope + '/')) fail();
          continue;
        }
        if (entry.isDirectory()) { pending.push(path); continue; }
        if (!entry.isFile()) fail();
      }
    }
    await import('/workspace/apps/pilot-api/dist/exact-composition.js');
    await import('/workspace/apps/pilot-api/dist/local-reply-policy.js');
    const { evaluateSafety } = await import('/workspace/packages/safety/dist/index.js');
    const safety = await evaluateSafety({ text: 'fixed production image import smoke' }, { healthAnswersEnabled: false });
    if (safety?.route !== 'continue') fail();
    process.stdout.write('LOCAL_PILOT_IMAGE_POLICY_OK');
  `;
}

function ingressImageProofSource() {
  return `
    import { createHash } from 'node:crypto';
    import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
    const fail = () => process.exit(1);
    if (JSON.stringify(readdirSync('/app')) !== JSON.stringify(['tcp-ingress.mjs'])
      || existsSync('/workspace') || existsSync('/run/secrets')
      || existsSync('/run/parenting-pilot/secrets')) fail();
    const stats = lstatSync('/app/tcp-ingress.mjs');
    const source = readFileSync('/app/tcp-ingress.mjs');
    if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1
      || stats.uid !== 10001 || stats.gid !== 10001 || (stats.mode & 0o7777) !== 0o644
      || stats.size !== 3154 || source.byteLength !== 3154
      || createHash('sha256').update(source).digest('hex') !== '9da8c391c7a1ee24cb8a2f201d3a9afcb2d536a780661b096b5606944639e5ab'
      || !source.includes("const LISTEN_HOST = '172.30.251.2'")
      || !source.includes("const UPSTREAM_HOST = '172.30.252.2'")
      || source.includes('process.env') || source.includes('console.')
      || source.includes('stdout') || source.includes('stderr')) fail();
    source.fill(0);
    process.stdout.write('LOCAL_PILOT_INGRESS_IMAGE_POLICY_OK');
  `;
}

function runDocker(args) {
  const result = spawnSync('docker', args, {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  });
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    typeof result.stdout !== 'string' ||
    typeof result.stderr !== 'string' ||
    result.stderr !== ''
  )
    fail();
  return result.stdout;
}

function cleanupExactProbe(expectedName, expectedImage, expectedProbeValue) {
  const ids = runDocker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `name=^/${expectedName}$`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean);
  if (ids.length === 0) return;
  if (ids.length !== 1 || !/^[a-f0-9]{64}$/u.test(ids[0])) fail();
  const inspected = JSON.parse(runDocker(['container', 'inspect', ids[0]]));
  const container = inspected?.[0];
  if (
    !Array.isArray(inspected) ||
    inspected.length !== 1 ||
    container?.Id !== ids[0] ||
    container?.Name !== `/${expectedName}` ||
    container?.Config?.Image !== expectedImage ||
    container?.Config?.Labels?.['com.parenting-assistant.local-pilot.probe'] !==
      expectedProbeValue ||
    container?.HostConfig?.NetworkMode !== 'none' ||
    container?.HostConfig?.ReadonlyRootfs !== true ||
    container?.HostConfig?.AutoRemove !== true ||
    (container?.Mounts?.length ?? -1) !== 0
  ) {
    fail();
  }
  const removed = runDocker(['container', 'rm', '--force', ids[0]]).trim();
  if (removed !== ids[0] && removed !== expectedName) fail();
}

function fail() {
  const error = new Error('LOCAL_PILOT_IMAGE_POLICY_FAILED');
  error.name = 'LocalPilotImagePolicyError';
  throw error;
}

function redactFailure() {
  process.stderr.write('LOCAL_PILOT_IMAGE_POLICY_FAILED\n');
  process.exit(1);
}
