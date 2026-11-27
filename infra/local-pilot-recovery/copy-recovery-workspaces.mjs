import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

import { isProhibitedRuntimeArtifactPath } from '../local-pilot/runtime-path-policy.mjs';

const workspaceRoot = '/workspace';
const runtimeRoot = '/runtime/workspace';
const pilotRuntimeFiles = Object.freeze(
  new Set([
    'offline-cold-archive.js',
    'offline-cold-backup.js',
    'offline-purge-fence.js',
    'offline-purge-orchestrator.js',
    'offline-purge-recovery-runner.js',
    'offline-purge-root-binding.js',
    'offline-purge-watermark.js',
    'offline-quarantine-restore.js',
    'offline-synthetic-contract.js',
  ]),
);
const workspaceNames = Object.freeze(['config', 'contracts', 'db', 'domain']);

await copyManifest('apps/pilot-api');
for (const name of workspaceNames) await copyManifest(`packages/${name}`);

await copyExactPilotRuntime();
for (const name of ['config', 'contracts', 'db', 'domain']) {
  await copyRuntimeJavaScript(`packages/${name}`);
}

async function copyManifest(workspace) {
  const source = join(workspaceRoot, workspace, 'package.json');
  const destination = join(runtimeRoot, workspace, 'package.json');
  await mkdir(dirname(destination), { recursive: true });
  if (workspace === 'apps/pilot-api') {
    await writeSyntheticPilotApiManifest(source, destination);
  } else {
    await copyFile(source, destination, 0);
  }
  await assertRegularPrivateBuildFile(destination);
}

async function writeSyntheticPilotApiManifest(sourcePath, destinationPath) {
  const source = JSON.parse(await readFile(sourcePath, 'utf8'));
  const expectedDependencies = Object.freeze([
    '@fastify/helmet',
    '@fastify/rate-limit',
    '@parenting-assistant/config',
    '@parenting-assistant/contracts',
    '@parenting-assistant/db',
    '@parenting-assistant/domain',
    '@parenting-assistant/local-alpha-core',
    '@parenting-assistant/providers',
    '@parenting-assistant/safety',
    'fastify',
    'pg',
    'zod',
  ]);
  if (
    source?.name !== '@parenting-assistant/pilot-api' ||
    source?.version !== '0.1.0' ||
    source?.private !== true ||
    source?.type !== 'module' ||
    typeof source.dependencies !== 'object' ||
    source.dependencies === null ||
    Array.isArray(source.dependencies) ||
    Object.keys(source.dependencies).sort().join('\n') !==
      [...expectedDependencies].sort().join('\n') ||
    source.dependencies['@parenting-assistant/local-alpha-core'] !== '0.1.0'
  ) {
    fail();
  }
  const syntheticDependencies = Object.fromEntries(
    ['@parenting-assistant/config', '@parenting-assistant/db'].map((name) => [
      name,
      source.dependencies[name],
    ]),
  );
  await writeFile(
    destinationPath,
    `${JSON.stringify(
      {
        name: source.name,
        version: source.version,
        private: true,
        type: 'module',
        dependencies: syntheticDependencies,
      },
      null,
      2,
    )}\n`,
    { encoding: 'utf8', flag: 'wx', mode: 0o444 },
  );
}

async function copyExactPilotRuntime() {
  const sourceRoot = join(workspaceRoot, 'apps/pilot-api/dist');
  const destinationRoot = join(runtimeRoot, 'apps/pilot-api/dist');
  const entries = await readdir(sourceRoot, { withFileTypes: true });
  const available = new Map(entries.map((entry) => [entry.name, entry]));
  for (const basename of pilotRuntimeFiles) {
    const entry = available.get(basename);
    if (entry === undefined || !entry.isFile() || entry.isSymbolicLink()) fail();
    await copyRuntimeFile(join(sourceRoot, basename), join(destinationRoot, basename));
  }
}

async function copyRuntimeJavaScript(workspace) {
  const sourceRoot = join(workspaceRoot, workspace, 'dist');
  const destinationRoot = join(runtimeRoot, workspace, 'dist');
  const pending = [sourceRoot];
  let copied = 0;
  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) fail();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const source = join(directory, entry.name);
      if (entry.isSymbolicLink()) fail();
      if (entry.isDirectory()) {
        pending.push(source);
        continue;
      }
      if (!entry.isFile()) fail();
      const nested = relative(sourceRoot, source);
      if (!entry.name.endsWith('.js') || isProhibitedRuntimeArtifactPath(nested)) continue;
      if (nested.startsWith('..') || nested.split(sep).includes('node_modules')) fail();
      await copyRuntimeFile(source, join(destinationRoot, nested));
      copied += 1;
    }
  }
  if (copied < 1) fail();
}

async function copyRuntimeFile(source, destination) {
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination, 0);
  await assertRegularPrivateBuildFile(destination);
}

async function assertRegularPrivateBuildFile(path) {
  const stats = await lstat(path);
  if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) fail();
}

function fail() {
  throw new Error('LOCAL_PILOT_RECOVERY_WORKSPACE_COPY_FAILED');
}
