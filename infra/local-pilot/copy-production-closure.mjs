import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import process from 'node:process';

import { isProhibitedRuntimeArtifactPath } from './runtime-path-policy.mjs';

const workspaceRoot = '/workspace';
const sourceModules = join(workspaceRoot, 'node_modules');
const profile = process.argv[2] ?? 'runtime';
if (
  process.argv.length > (process.argv[2] === undefined ? 2 : 3) ||
  (profile !== 'runtime' && profile !== 'offline-init')
) {
  fail();
}
const runtimeRoot = profile === 'offline-init' ? '/offline-init/workspace' : '/runtime/workspace';
const runtimeModules = join(runtimeRoot, 'node_modules');
const runtimeManifestSource =
  profile === 'offline-init'
    ? join(workspaceRoot, 'infra/local-pilot-init/runtime-package.json')
    : join(workspaceRoot, 'infra/local-pilot/runtime-package.json');
const runtimeManifestSourceText = await readFile(runtimeManifestSource, 'utf8');
const copiedRuntimeManifestText = await readFile(join(runtimeRoot, 'package.json'), 'utf8');
if (runtimeManifestSourceText !== copiedRuntimeManifestText) fail();
const runtimeManifest = JSON.parse(runtimeManifestSourceText);
const pinnedDirectPackages = exactPinnedDependencies(runtimeManifest.dependencies);
const directPackages = Object.freeze(Object.keys(pinnedDirectPackages).sort());
const prohibitedFragments = Object.freeze([
  `${sep}@alicloud${sep}`,
  `${sep}bullmq${sep}`,
  `${sep}ioredis${sep}`,
  `${sep}pg-cloudflare${sep}`,
]);
const optionalDependencyAllowlist = Object.freeze(new Set());

await mkdir(runtimeModules, { recursive: true });

const pending = directPackages.map((name) => ({
  name,
  optional: false,
  requesterPackageJson: join(workspaceRoot, 'package.json'),
  expectedVersion: pinnedDirectPackages[name],
}));
const copied = new Map();

while (pending.length > 0) {
  const request = pending.pop();
  const packageRoot = await resolvePackageRoot(request);
  if (packageRoot === undefined) continue;
  const canonicalRoot = await realpath(packageRoot);
  assertInside(sourceModules, canonicalRoot);
  const relativeRoot = relative(workspaceRoot, canonicalRoot);
  if (relativeRoot.startsWith('..') || relativeRoot === '') fail();
  if (prohibitedFragments.some((fragment) => `${sep}${relativeRoot}${sep}`.includes(fragment))) {
    fail();
  }
  if (copied.has(canonicalRoot)) continue;

  const packageJsonPath = join(canonicalRoot, 'package.json');
  const manifest = JSON.parse(await readFile(packageJsonPath, 'utf8'));
  if (
    manifest.name !== request.name ||
    typeof manifest.version !== 'string' ||
    (request.expectedVersion !== undefined && manifest.version !== request.expectedVersion)
  ) {
    fail();
  }
  copied.set(canonicalRoot, `${manifest.name}@${manifest.version}`);

  await assertNoCopiedSymlinks(canonicalRoot);
  const destination = join(runtimeRoot, relativeRoot);
  await mkdir(dirname(destination), { recursive: true });
  await cp(canonicalRoot, destination, {
    recursive: true,
    force: false,
    errorOnExist: true,
    verbatimSymlinks: true,
    filter(source) {
      const nested = relative(canonicalRoot, source);
      return (
        nested === '' ||
        (!nested.split(sep).includes('node_modules') && !isProhibitedRuntimeArtifactPath(nested))
      );
    },
  });

  for (const name of dependencyNames(manifest.dependencies)) {
    pending.push({
      name,
      optional: false,
      requesterPackageJson: packageJsonPath,
      expectedVersion: undefined,
    });
  }
  for (const name of dependencyNames(manifest.optionalDependencies)) {
    if (!optionalDependencyAllowlist.has(name)) continue;
    pending.push({
      name,
      optional: true,
      requesterPackageJson: packageJsonPath,
      expectedVersion: undefined,
    });
  }
}

await linkWorkspacePackage('config');
await linkWorkspacePackage('contracts');
await linkWorkspacePackage('db');
await linkWorkspacePackage('domain');
await linkWorkspacePackage('safety');
await writeSyntheticPilotApiManifest();

const inventory = Object.freeze([...copied.values()].sort());
await writeFile(
  join(runtimeRoot, 'production-dependency-inventory.json'),
  `${JSON.stringify(inventory, null, 2)}\n`,
  { encoding: 'utf8', flag: 'wx', mode: 0o444 },
);

async function resolvePackageRoot(request) {
  const require = createRequire(request.requesterPackageJson);
  let entry;
  try {
    entry = require.resolve(request.name);
  } catch {
    if (request.optional) return undefined;
    fail();
  }

  let candidate = dirname(entry);
  while (candidate !== dirname(candidate)) {
    const manifestPath = join(candidate, 'package.json');
    try {
      const stats = await lstat(manifestPath);
      if (stats.isFile()) {
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
        if (manifest.name === request.name) return candidate;
      }
    } catch {
      // Continue toward the package root without accepting a malformed match.
    }
    candidate = dirname(candidate);
  }
  fail();
}

function dependencyNames(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  return Object.keys(value).sort();
}

function exactPinnedDependencies(value) {
  const expectedNames = ['@fastify/helmet', '@fastify/rate-limit', 'fastify', 'pg', 'zod'];
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).sort().join('\n') !== expectedNames.sort().join('\n')
  ) {
    fail();
  }
  const result = Object.create(null);
  for (const name of expectedNames) {
    const version = value[name];
    if (typeof version !== 'string' || !/^[1-9][0-9]*\.[0-9]+\.[0-9]+$/u.test(version)) fail();
    result[name] = version;
  }
  return Object.freeze(result);
}

async function assertNoCopiedSymlinks(root) {
  const pendingDirectories = [root];
  while (pendingDirectories.length > 0) {
    const directory = pendingDirectories.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' && entry.isDirectory()) continue;
      if (entry.isSymbolicLink()) fail();
      if (entry.isDirectory()) pendingDirectories.push(join(directory, entry.name));
    }
  }
}

async function linkWorkspacePackage(name) {
  const scope = join(runtimeModules, '@parenting-assistant');
  await mkdir(scope, { recursive: true });
  const target = relative(scope, resolve(runtimeRoot, 'packages', name));
  const link = join(scope, name);
  await symlink(target, link, 'dir');
  const canonicalTarget = await realpath(link);
  assertInside(join(runtimeRoot, 'packages'), canonicalTarget);
}

async function writeSyntheticPilotApiManifest() {
  const sourcePath = join(workspaceRoot, 'apps/pilot-api/package.json');
  const destinationPath = join(runtimeRoot, 'apps/pilot-api/package.json');
  const sourceText = await readFile(sourcePath, 'utf8');
  const copiedText = await readFile(destinationPath, 'utf8');
  if (sourceText !== copiedText) fail();

  const source = JSON.parse(sourceText);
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
    source.dependencies['@parenting-assistant/local-alpha-core'] !== '0.1.0' ||
    source.dependencies['@parenting-assistant/contracts'] !== '0.1.0'
  ) {
    fail();
  }

  const syntheticDependencies = Object.fromEntries(
    expectedDependencies
      .filter(
        (name) =>
          name !== '@parenting-assistant/local-alpha-core' &&
          name !== '@parenting-assistant/providers' &&
          name !== 'zod',
      )
      .map((name) => [name, source.dependencies[name]]),
  );
  const manifest = Object.freeze({
    name: source.name,
    version: source.version,
    private: true,
    type: 'module',
    dependencies: syntheticDependencies,
  });
  await writeFile(destinationPath, `${JSON.stringify(manifest, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'w',
    mode: 0o444,
  });
  const stats = await lstat(destinationPath);
  if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) fail();
}

function assertInside(parent, child) {
  const prefix = `${resolve(parent)}${sep}`;
  if (!resolve(child).startsWith(prefix)) fail();
}

function fail() {
  throw new Error('LOCAL_PILOT_PRODUCTION_CLOSURE_FAILED');
}
