import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import { UnixReportObjectWriter } from '@parenting-assistant/db/report-object-socket';

const run = promisify(execFile);
const worker = fileURLToPath(new URL('./report-object-writer.mjs', import.meta.url));
const archive = fileURLToPath(new URL('./report-object-backup.mjs', import.meta.url));
const writeJson = (path, value) =>
  writeFile(path, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
const isolatedEnv = { PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C' };

export async function openFixtureStorageService({
  root,
  live,
  store,
  householdId,
  coordinates,
  fieldProtector,
}) {
  const privateDir = join(root, 'ops');
  await mkdir(privateDir, { mode: 0o700 });
  const configFile = join(privateDir, 'writer.json'),
    keyringFile = join(privateDir, 'keyring.json');
  await writeJson(keyringFile, {
    activeKeyId: 'j1',
    fingerprintKeyId: 'j1',
    keys: [{ keyId: 'j1', masterKey: Buffer.alloc(32, 53).toString('base64url') }],
  });
  const databaseName = 'j1h_objects',
    databaseHost = '127.0.0.1',
    databasePort = Number(process.env.PA_J1_PG_PORT);
  const { schemaName, runtimeRole, issuerRole, maintenanceRole } = coordinates;
  const binding = {
    databaseName,
    schemaName,
    householdId,
    root: live,
    ...store.binding,
    socketPath: join(privateDir, 'writer.sock'),
  };
  await writeJson(configFile, {
    ...binding,
    runtimeRole,
    issuerRole,
    maintenanceRole,
    keyringFile,
    databaseUrl: `postgresql://j1h_migrator:j1h_migrator-ci-only@127.0.0.1:${databasePort}/j1h_objects`,
  });
  const env = { ...isolatedEnv, PA_REPORT_OBJECT_WRITER_CONFIG: configFile };
  const child = spawn(process.execPath, [worker, 'serve'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stopped = once(child, 'close');
  let failure = '';
  child.stderr.setEncoding('utf8').on('data', (piece) => {
    failure = (failure + piece).slice(-256);
  });
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await stopped;
  };
  const lines = createInterface({ input: child.stdout });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 20_000);
  try {
    const ready = await Promise.race([
      once(lines, 'line').then(([line]) => JSON.parse(line)),
      stopped.then(() => {
        throw Error('Writer startup failed: ' + failure);
      }),
    ]);
    assert.deepEqual(ready, { status: 'ready' });
    const createClient = (opts) =>
      UnixReportObjectWriter.connect({
        ...binding,
        databaseHost,
        databasePort,
        fieldProtector,
        ...opts,
      });
    await assert.rejects(createClient({ databaseName: 'j1h_wrong_owner' }));
    const client = await createClient({});
    const reclaimOne = async () =>
      JSON.parse(
        (await run(process.execPath, [worker, 'reclaim-one'], { env, timeout: 20_000 })).stdout,
      ).processed;
    return { client, close, reclaimOne };
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(deadline);
    lines.close();
  }
}

export async function verifyPairedReportBackup({
  root,
  live,
  store,
  householdId,
  coordinates,
  refs,
}) {
  const pgBin = process.env.PA_J1_PG_BIN;
  assert.ok(pgBin, 'J1 needs the PostgreSQL 17 utility directory');
  const cfg = join(root, 'backup-create.json'),
    restoreCfg = join(root, 'backup-restore.json');
  const output = join(root, 'pair'),
    restored = join(root, 'offline');
  const passwordFile = join(root, 'backup-login');
  await writeFile(passwordFile, 'j1-platform-ci-only', { mode: 0o600 });
  await writeJson(cfg, {
    pgBin,
    host: '127.0.0.1',
    port: Number(process.env.PA_J1_PG_PORT),
    database: 'j1h_objects',
    schema: coordinates.schemaName,
    backupUser: 'postgres',
    passwordFile,
    roles: {
      migrator: 'j1h_migrator',
      runtime: coordinates.runtimeRole,
      issuer: coordinates.issuerRole,
      maintenance: coordinates.maintenanceRole,
    },
    householdId,
    ...store.binding,
    objectRoot: live,
    output,
  });
  const command = async (action, path) =>
    JSON.parse(
      (await run(process.execPath, [archive, action, path], { env: isolatedEnv, timeout: 90_000 }))
        .stdout,
    );
  const receipt = await command('create', cfg);
  assert.equal(receipt.status, 'created');
  assert.match(receipt.sha256, /^[0-9a-f]{64}$/u);
  await writeJson(restoreCfg, {
    pgBin,
    bundle: output,
    expectedSha256: receipt.sha256,
    output: restored,
  });
  assert.equal((await command('restore', restoreCfg)).status, 'quarantined');
  const copy = await LocalFsBlobStore.open(join(restored, 'objects'), store.binding);
  for (const ref of refs) assert.deepEqual(await copy.read(ref), await store.read(ref));
  await assert.rejects(readFile(join(restored, 'pgdata', 'postmaster.pid')), { code: 'ENOENT' });
  const damaged = refs[0];
  await writeFile(
    join(output, 'objects', store.binding.namespaceId + '.' + damaged.key, damaged.version),
    Buffer.from('synthetic corruption'),
  );
  const rejected = join(root, 'damaged-restore');
  const retry = join(root, 'damaged-restore.json');
  await writeJson(retry, {
    pgBin,
    bundle: output,
    expectedSha256: receipt.sha256,
    output: rejected,
  });
  await assert.rejects(command('restore', retry));
  await assert.rejects(readFile(join(rejected, 'quarantine.json')), { code: 'ENOENT' });
}
