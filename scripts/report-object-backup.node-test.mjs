import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runReportObjectBackup } from './report-object-backup.mjs';

test('paired recovery requires a privately supplied digest and a distinct isolated target', async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-report-backup-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = join(root, 'config');
  const bundle = await mkdtemp(join(root, 'archive-'));
  await mkdir(join(bundle, 'objects'), { mode: 0o700 });
  await writeFile(join(bundle, 'database.dump'), 'synthetic', { mode: 0o600 });
  const manifest = join(bundle, 'manifest.json');
  const roles = {
    migrator: 'owner_fixture',
    runtime: 'runtime_fixture',
    issuer: 'issuer_fixture',
    maintenance: 'maintenance_fixture',
  };
  const binding = {
    roles,
    database: 'fixture',
    schema: 'fixture_schema',
    backendId: 'private-fs',
    householdId: '00000000-0000-7000-8000-000000000001',
    namespaceId: '00000000-0000-4000-8000-000000000001',
  };
  const body = {
    format: 'pa-report-object-backup/v1',
    binding,
    dumpSha256: '0'.repeat(64),
    objects: [],
  };
  await writeFile(manifest, JSON.stringify(body), { mode: 0o600 });
  const settings = {
    bundle,
    pgBin: join(root, 'missing-pg17'),
    output: join(root, 'restored'),
    expectedSha256: '1'.repeat(64),
  };
  const restore = async (configValues) => {
    await writeFile(config, JSON.stringify(configValues), { mode: 0o600 });
    return runReportObjectBackup('restore', config);
  };
  await assert.rejects(restore(settings), /manifest-digest/u);
  await assert.rejects(
    restore({ ...settings, output: join(bundle, 'restored') }),
    /invalid-config/u,
  );
  const digest = createHash('sha256')
    .update(await readFile(manifest))
    .digest('hex');
  await assert.rejects(
    restore({ ...settings, expectedSha256: digest, replace: true }),
    /invalid-config/u,
  );
  const linked = join(root, 'config-link');
  await symlink(config, linked);
  await assert.rejects(runReportObjectBackup('restore', linked));
  await chmod(config, 0o644);
  await assert.rejects(runReportObjectBackup('restore', config), /private-file/u);
  await assert.rejects(readFile(settings.output), { code: 'ENOENT' });
});
