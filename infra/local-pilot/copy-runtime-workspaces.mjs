import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

import { isProhibitedRuntimeArtifactPath } from './runtime-path-policy.mjs';

const workspaceRoot = '/workspace';
const runtimeRoot = '/runtime/workspace';
const workspaces = Object.freeze([
  'apps/pilot-api',
  'packages/config',
  'packages/contracts',
  'packages/db',
  'packages/domain',
  'packages/safety',
]);
const safetyRuntimeSourceFiles = Object.freeze(
  new Set([
    'classifier.js',
    'control-plane.js',
    'precheck.js',
    'rules.js',
    'templates.js',
    'types.js',
  ]),
);
const pilotApiOfflineAuthority = /^offline-[a-z0-9-]+\.js$/u;
const pilotApiRealTextAlphaAuthority = /^real-text-alpha(?:-[a-z0-9]+)*\.js$/u;
const databaseOfflineAuthority = new Set(['local-pilot-purge.js']);

for (const workspace of workspaces) {
  const source = join(workspaceRoot, workspace, 'dist');
  const destination = join(runtimeRoot, workspace, 'dist');
  await copyRuntimeJavaScript(
    source,
    destination,
    workspace === 'packages/safety' ? safetyRuntimeSourceFiles : undefined,
  );
  if (workspace === 'packages/safety') await writeSafetyRuntimeIndex(source, destination);
}

async function copyRuntimeJavaScript(sourceRoot, destinationRoot, exactSourceFiles) {
  const pending = [sourceRoot];
  let copied = 0;
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const source = join(directory, entry.name);
      if (entry.isSymbolicLink()) fail();
      if (entry.isDirectory()) {
        pending.push(source);
        continue;
      }
      if (!entry.isFile()) fail();
      const nested = relative(sourceRoot, source);
      if (
        !entry.name.endsWith('.js') ||
        isProhibitedRuntimeArtifactPath(nested) ||
        (sourceRoot === join(workspaceRoot, 'apps/pilot-api/dist') &&
          (pilotApiOfflineAuthority.test(nested) || pilotApiRealTextAlphaAuthority.test(nested))) ||
        (sourceRoot === join(workspaceRoot, 'packages/db/dist') &&
          databaseOfflineAuthority.has(nested)) ||
        (exactSourceFiles !== undefined && !exactSourceFiles.has(nested))
      ) {
        continue;
      }
      if (nested.startsWith('..') || nested.split(sep).includes('node_modules')) fail();
      const destination = join(destinationRoot, nested);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(source, destination, 0);
      const stats = await lstat(destination);
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) fail();
      copied += 1;
    }
  }
  if (copied < 1) fail();
}

async function writeSafetyRuntimeIndex(sourceRoot, destinationRoot) {
  const controlPlane = await readFile(join(sourceRoot, 'control-plane.js'), 'utf8');
  if (!controlPlane.includes('export async function evaluateSafety(')) fail();
  const destination = join(destinationRoot, 'index.js');
  await writeFile(destination, "export { evaluateSafety } from './control-plane.js';\n", {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o444,
  });
  const stats = await lstat(destination);
  if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) fail();
}

function fail() {
  throw new Error('LOCAL_PILOT_RUNTIME_WORKSPACE_COPY_FAILED');
}
