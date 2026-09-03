import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

import { isProhibitedRuntimeArtifactPath } from '../local-pilot/runtime-path-policy.mjs';

const workspaceRoot = '/workspace';
const destinationRoot = '/offline-init/workspace';
const pilotApiRealTextAlphaAuthority = /^real-text-alpha(?:-[a-z0-9]+)*\.js$/u;
const workspaces = Object.freeze([
  'apps/pilot-api',
  'packages/config',
  'packages/contracts',
  'packages/db',
  'packages/domain',
  'packages/safety',
]);

for (const workspace of workspaces) {
  await copyProductionJavaScript(
    join(workspaceRoot, workspace, 'dist'),
    join(destinationRoot, workspace, 'dist'),
  );
}

async function copyProductionJavaScript(sourceRoot, targetRoot) {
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
          pilotApiRealTextAlphaAuthority.test(nested))
      ) {
        continue;
      }
      if (nested.startsWith('..') || nested.split(sep).includes('node_modules')) fail();
      const destination = join(targetRoot, nested);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(source, destination, 0);
      const stats = await lstat(destination);
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) fail();
      copied += 1;
    }
  }
  if (copied < 1) fail();
}

function fail() {
  throw new Error('LOCAL_PILOT_OFFLINE_INIT_WORKSPACE_COPY_FAILED');
}
