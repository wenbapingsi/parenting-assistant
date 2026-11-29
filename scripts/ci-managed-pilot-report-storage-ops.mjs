import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import { UnixReportObjectWriter } from '@parenting-assistant/db/report-object-socket';

import { createRecoveryAssessmentFixture } from './ci-managed-pilot-recovery-acceptance.mjs';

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

// Independently inspect the replayed database, then return it to its stopped state.
// This temporary listener is restricted to a fresh private Unix socket directory.
async function inspectQuarantine({ pgBin, output, database, schema, expectedIds, purgeRequestId }) {
  const data = join(output, 'pgdata');
  const socket = await mkdtemp(join(await realpath('/tmp'), 'pa-j1-inspect-'));
  const hba = join(socket, 'hba');
  const pgCtl = (args) =>
    run(join(pgBin, 'pg_ctl'), ['-D', data, '-w', ...args], { env: isolatedEnv, timeout: 30_000 });
  await assert.rejects(readFile(join(data, 'postmaster.pid')), { code: 'ENOENT' });
  let started = false;
  try {
    await writeFile(hba, 'local all all trust\n', { flag: 'wx', mode: 0o600 });
    await pgCtl([
      '-l',
      join(socket, 'pg.log'),
      '-o',
      '-c listen_addresses= -k ' + socket + ' -p 5432 -c hba_file=' + hba,
      'start',
    ]);
    started = true;
    const db = new Client({
      host: socket,
      port: 5432,
      user: 'postgres',
      database,
      ssl: false,
      options: '-c search_path=' + schema,
    });
    await db.connect();
    try {
      assert.equal(
        (await db.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,
        35,
      );
      const reports = await db.query('SELECT id FROM local_pilot_asq3_reports ORDER BY id');
      assert.deepEqual(
        reports.rows.map((r) => r.id),
        [...expectedIds].sort(),
      );
      assert.deepEqual((await db.query('SELECT status FROM local_pilot_households')).rows, [
        { status: purgeRequestId ? 'deleted' : 'active' },
      ]);
      assert.deepEqual(
        (await db.query('SELECT purge_request_id FROM local_pilot_purge_receipts')).rows,
        purgeRequestId ? [{ purge_request_id: purgeRequestId }] : [],
      );
      assert.equal(
        (
          await db.query(
            "SELECT 1 FROM local_pilot_report_object_writes WHERE source_ciphertext IS NOT NULL OR state IN ('planned','verified','abandoned')",
          )
        ).rowCount,
        0,
      );
      assert.equal(
        (
          await db.query(
            'SELECT 1 FROM local_pilot_report_object_cleanup WHERE completed_at IS NULL',
          )
        ).rowCount,
        0,
      );
    } finally {
      await db.end();
    }
  } finally {
    if (started) await pgCtl(['-m', 'fast', 'stop']);
    await rm(socket, { recursive: true, force: true });
  }
}

export async function verifyPairedReportBackup({
  journalPool,
  downgrade,
  upgradeFrom,
  root,
  live,
  store,
  householdId,
  coordinates,
  refs,
}) {
  const pgBin = process.env.PA_J1_PG_BIN;
  assert.ok(pgBin, 'J1 needs the PostgreSQL 17 utility directory');
  const saveConfig = async (name, value) => {
    const path = join(root, name + '.json');
    await writeJson(path, value);
    return path;
  };
  const output = join(root, 'pair'),
    restored = join(root, 'offline');
  const passwordFile = join(root, 'backup-login');
  await writeFile(passwordFile, 'j1-platform-ci-only', { mode: 0o600 });
  const connection = {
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
  };
  const command = async (action, path) =>
    JSON.parse(
      (await run(process.execPath, [archive, action, path], { env: isolatedEnv, timeout: 90_000 }))
        .stdout,
    );
  const catalogId = '6734d0c4-f265-4d08-9df3-52d50a9051aa';
  await journalPool.query('INSERT INTO local_pilot_knowledge_catalogs VALUES ($1,1,true,$2)', [
    catalogId,
    'a'.repeat(64),
  ]);
  try {
    const rejected = join(root, 'knowledge-excluded');
    await assert.rejects(
      command(
        'create',
        await saveConfig('knowledge-excluded', {
          ...connection,
          pgBin,
          objectRoot: live,
          output: rejected,
        }),
      ),
      (e) => e.code === 1 && JSON.parse(e.stderr).code === 'knowledge-storage-not-in-report-backup',
    );
    await assert.rejects(readFile(join(rejected, 'manifest.json')), { code: 'ENOENT' });
  } finally {
    await journalPool.query('DELETE FROM local_pilot_knowledge_catalogs WHERE catalog_id=$1', [
      catalogId,
    ]);
  }
  // Capture an authentic V29 v2 archive, then checkpoint the same authority after its upgrade.
  const ledgerSize = async () =>
    (await journalPool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n;
  await downgrade(29);
  let receipt;
  try {
    assert.equal(await ledgerSize(), 29);
    receipt = await command(
      'create',
      await saveConfig('backup-create', { ...connection, pgBin, objectRoot: live, output }),
    );
  } finally {
    upgradeFrom(29);
  }
  assert.equal(await ledgerSize(), 35);
  assert.equal(receipt.status, 'created');
  assert.match(receipt.sha256, /^[0-9a-f]{64}$/u);
  const baseline = { bundle: output, expectedSha256: receipt.sha256 };
  const restoreBase = { ...baseline, pgBin };
  assert.equal(
    (
      await command(
        'restore',
        await saveConfig('backup-restore', { ...restoreBase, output: restored }),
      )
    ).status,
    'quarantined',
  );
  const copy = await LocalFsBlobStore.open(join(restored, 'objects'), store.binding);
  for (const ref of refs) assert.deepEqual(await copy.read(ref), await store.read(ref));
  await assert.rejects(readFile(join(restored, 'pgdata', 'postmaster.pid')), { code: 'ENOENT' });

  const legacyBundle = join(root, 'legacy-pair');
  await cp(output, legacyBundle, { recursive: true, errorOnExist: true, force: false });
  const legacyPath = join(legacyBundle, 'manifest.json');
  const legacy = JSON.parse(await readFile(legacyPath, 'utf8'));
  assert.equal(legacy.format, 'pa-report-object-backup/v2');
  legacy.format = 'pa-report-object-backup/v1';
  delete legacy.origin;
  const legacyBytes = Buffer.from(JSON.stringify(legacy) + '\n');
  await writeFile(legacyPath, legacyBytes);
  const legacyBaseline = {
    bundle: legacyBundle,
    expectedSha256: createHash('sha256').update(legacyBytes).digest('hex'),
  };
  const legacyTarget = join(root, 'legacy-offline');
  const legacyReceipt = await command(
    'restore',
    await saveConfig('legacy-restore', { ...legacyBaseline, pgBin, output: legacyTarget }),
  );
  assert.equal(legacyReceipt.status, 'quarantined');
  assert.equal(legacyReceipt.sha256, legacyBaseline.expectedSha256);
  assert.equal(legacyReceipt.deletionReplay, undefined);
  const legacyStore = await LocalFsBlobStore.open(join(legacyTarget, 'objects'), store.binding);
  for (const ref of refs) assert.deepEqual(await legacyStore.read(ref), await store.read(ref));
  const legacyPoint = join(root, 'legacy-point');
  await assert.rejects(
    command(
      'checkpoint',
      await saveConfig('legacy-checkpoint', {
        ...connection,
        ...legacyBaseline,
        output: legacyPoint,
      }),
    ),
    (err) => err.code === 1 && JSON.parse(err.stderr).code === 'backup-lacks-origin',
  );
  await assert.rejects(readFile(join(legacyPoint, 'deletion-checkpoint.json')), { code: 'ENOENT' });

  const damagedBundle = join(root, 'damaged-copy');
  await cp(output, damagedBundle, { recursive: true, errorOnExist: true, force: false });
  const damaged = refs[0];
  await writeFile(
    join(damagedBundle, 'objects', store.binding.namespaceId + '.' + damaged.key, damaged.version),
    Buffer.from('synthetic corruption'),
  );
  const rejected = join(root, 'damaged-restore');
  await assert.rejects(
    command(
      'restore',
      await saveConfig('damaged-restore', {
        ...restoreBase,
        bundle: damagedBundle,
        output: rejected,
      }),
    ),
  );
  await assert.rejects(readFile(join(rejected, 'quarantine.json')), { code: 'ENOENT' });

  const assessment = await createRecoveryAssessmentFixture({
    root,
    connection,
    command,
    saveConfig,
  });
  return async ({
    phase,
    keptObjects,
    expectedIds,
    purgeRequestId,
    keyringFile,
    currentReportCount,
  }) => {
    let recheck;
    const checkpoint = join(root, 'point-' + phase),
      target = join(root, 'replay-' + phase);
    const capture = { ...connection, ...baseline, output: checkpoint };
    const point = await command('checkpoint', await saveConfig('checkpoint-' + phase, capture));
    assert.equal(point.status, 'checkpointed');
    assert.match(point.sha256, /^[a-f0-9]{64}$/u);
    const request = {
      ...restoreBase,
      checkpoint,
      expectedCheckpointSha256: point.sha256,
      output: target,
      keyringFile,
    };
    if (phase === 'active') {
      const currentBundle = join(root, 'current-pair');
      const currentReceipt = await command(
        'create',
        await saveConfig('backup-current', {
          ...connection,
          pgBin,
          objectRoot: live,
          output: currentBundle,
        }),
      );
      assert.equal(currentReceipt.status, 'created');
      assert.notEqual(currentReceipt.sha256, baseline.expectedSha256);
      const mismatchedTarget = join(root, 'mismatched-replay');
      await assert.rejects(
        command(
          'restore',
          await saveConfig('wrong-pair', {
            ...request,
            bundle: currentBundle,
            expectedSha256: currentReceipt.sha256,
            output: mismatchedTarget,
          }),
        ),
      );
      await assert.rejects(readFile(join(mismatchedTarget, 'quarantine.json')), { code: 'ENOENT' });
      await assert.rejects(
        command(
          'checkpoint',
          await saveConfig('wrong-source', {
            ...capture,
            database: 'j1h_pilot',
            output: join(root, 'wrong-source'),
          }),
        ),
      );
      await assert.rejects(
        command(
          'restore',
          await saveConfig('wrong-proof', { ...request, expectedCheckpointSha256: '0'.repeat(64) }),
        ),
      );
      const wrongKey = await saveConfig('wrong-keyring', {
        activeKeyId: 'j1',
        fingerprintKeyId: 'j1',
        keys: [{ keyId: 'j1', masterKey: Buffer.alloc(32, 54).toString('base64url') }],
      });
      await assert.rejects(
        command('restore', await saveConfig('reject-key', { ...request, keyringFile: wrongKey })),
      );
      await assert.rejects(readFile(join(target, 'quarantine.json')), { code: 'ENOENT' });
      recheck = await assessment.active({
        request,
        current: { bundle: currentBundle, expectedSha256: currentReceipt.sha256 },
        wrongKey,
        originals: currentReportCount,
      });
    } else {
      assert.equal(phase, 'purged');
      await assessment.purged(request);
    }
    const replay = await command('restore', await saveConfig('apply-' + phase, request));
    assert.equal(replay.status, 'quarantined');
    assert.equal(replay.deletionReplay.householdState, phase);
    assert.equal(replay.deletionReplay.checkpointSha256, point.sha256);
    assert.ok(Number.isFinite(Date.parse(replay.deletionReplay.cutoff)));
    if (phase === 'active') {
      assert.equal(replay.deletionReplay.deletedReports, 2);
      assert.equal(replay.deletionReplay.abandonedUploads, 1);
    }
    assert.deepEqual(replay.reportOriginals, {
      status: expectedIds.length ? 'verified' : 'no-remaining-originals',
      count: expectedIds.length,
    });
    assert.deepEqual(JSON.parse(await readFile(join(target, 'quarantine.json'), 'utf8')), replay);
    assert.deepEqual(
      (await readdir(join(target, 'objects'))).sort(),
      keptObjects.map((ref) => ref.namespaceId + '.' + ref.key).sort(),
    );
    const replayStore = await LocalFsBlobStore.open(join(target, 'objects'), store.binding);
    for (const ref of keptObjects)
      assert.deepEqual(await replayStore.read(ref), await copy.read(ref));
    await inspectQuarantine({
      pgBin,
      output: target,
      database: connection.database,
      schema: connection.schema,
      expectedIds,
      purgeRequestId,
    });
    return recheck;
  };
}
