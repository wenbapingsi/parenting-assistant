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

import { isProhibitedRuntimeArtifactPath } from '../local-pilot/runtime-path-policy.mjs';

const workspaceRoot = '/workspace';
const sourceModules = join(workspaceRoot, 'node_modules');
const runtimeRoot = '/runtime/workspace';
const runtimeModules = join(runtimeRoot, 'node_modules');
const runtimeManifestPath = join(workspaceRoot, 'infra/local-pilot-recovery/runtime-package.json');
const runtimeManifestSource = await readFile(runtimeManifestPath, 'utf8');
const copiedRuntimeManifest = await readFile(join(runtimeRoot, 'package.json'), 'utf8');
if (runtimeManifestSource !== copiedRuntimeManifest) fail();

const runtimeManifest = JSON.parse(runtimeManifestSource);
const pinnedDirectPackages = exactPinnedDependencies(runtimeManifest.dependencies);
const pending = Object.keys(pinnedDirectPackages).map((name) => ({
  name,
  optional: false,
  requesterPackageJson: join(workspaceRoot, 'package.json'),
  expectedVersion: pinnedDirectPackages[name],
}));
const copied = new Map();

await mkdir(runtimeModules, { recursive: true });

while (pending.length > 0) {
  const request = pending.pop();
  if (request === undefined) fail();
  const packageRoot = await resolvePackageRoot(request);
  if (packageRoot === undefined) continue;
  const canonicalRoot = await realpath(packageRoot);
  assertInside(sourceModules, canonicalRoot);
  const relativeRoot = relative(workspaceRoot, canonicalRoot);
  if (relativeRoot.startsWith('..') || relativeRoot === '') fail();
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
}

for (const name of ['config', 'contracts', 'db', 'domain']) await linkWorkspacePackage(name);

await writeFile(
  join(runtimeRoot, 'production-dependency-inventory.json'),
  `${JSON.stringify([...copied.values()].sort(), null, 2)}\n`,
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
      // Keep walking toward the package root without accepting malformed input.
    }
    candidate = dirname(candidate);
  }
  fail();
}

function exactPinnedDependencies(value) {
  const expected = Object.freeze({ pg: '8.23.0', zod: '4.4.3' });
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).sort().join('\n') !== Object.keys(expected).sort().join('\n')
  ) {
    fail();
  }
  for (const [name, version] of Object.entries(expected)) {
    if (value[name] !== version) fail();
  }
  return expected;
}

function dependencyNames(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  return Object.keys(value).sort();
}

async function assertNoCopiedSymlinks(root) {
  const pendingDirectories = [root];
  while (pendingDirectories.length > 0) {
    const directory = pendingDirectories.pop();
    if (directory === undefined) fail();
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

function assertInside(parent, child) {
  if (!resolve(child).startsWith(`${resolve(parent)}${sep}`)) fail();
}

function fail() {
  throw new Error('LOCAL_PILOT_RECOVERY_PRODUCTION_CLOSURE_FAILED');
}
