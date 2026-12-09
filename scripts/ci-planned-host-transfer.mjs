import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, URL } from 'node:url';
import { Client, Pool } from 'pg';
import {
  LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
} from '@parenting-assistant/config';
import { provisionLocalPilotHousehold } from '@parenting-assistant/db';
import { createFixturePasskey } from './fixtures/redeployment-passkey.mjs';
import { createHostTransferIngress } from './fixtures/host-transfer-ingress.mjs';
import { clientFor, origin, reservePort, startProcess } from './ci-managed-pilot-redeployment.mjs';
import { prepareSyntheticBundle } from './ci-managed-pilot-web-deployment.mjs';
import {
  seedHost,
  verifyRestoredHost,
  writeOnRestoredHost,
  verifyRestoredKnowledge,
} from './ci-host-transfer-business.mjs';
import {
  checkDeletedSource,
  checkRevokedMember,
  prepareSourceJobs,
  stopSourceAfterAcceptance,
  checkTransferredJobs,
  verifyDestinationResults,
} from './ci-background-jobs.mjs';
import { prepareTransferIntakes, verifyTransferredIntake } from './ci-report-intake-transfer.mjs';
import {
  changeTransferSubscriptions,
  seedTransferSubscriptions,
  withTransferSubscriptions,
  verifyPushSubscriptions,
  verifyRestoredSubscriptions,
} from './ci-push-subscriptions.mjs';
import { verifyPrivateConversationStream } from './ci-private-conversation-stream.mjs';
import { mockEnvironment } from './ci-push-delivery.mjs';
import { rewindForDispatch } from './fixtures/rewind-push-subscriptions.mjs';
import { uploadListener, verifyReportUploads, processReview } from './ci-report-uploads.mjs';
import { verifyWorkerTransferCutoff } from './planned-host-transfer.mjs';
import { buildLocalRealTextAlphaRuntimeEnvironment } from './local-real-text-alpha.mjs';

const pgBin = process.env.PA_J1_PG_BIN;
assert.ok(pgBin, 'Set PA_J1_PG_BIN to PostgreSQL 17 binaries');
const resourceHoldingsBrowser = process.argv.includes('--resource-holdings-browser');
if (resourceHoldingsBrowser) {
  assert.ok(
    process.env.PA_CI_RESOURCE_HOLDINGS_BROWSER,
    'Set PA_CI_RESOURCE_HOLDINGS_BROWSER to Chrome',
  );
  assert.ok(
    !process.argv.includes('--push-subscriptions') &&
      !process.env.PA_CI_CHAT_BROWSER &&
      !process.env.PA_CI_REPORT_BROWSER,
    'Run resource holdings in its own browser fixture',
  );
}
function pg(tool, args, credentials = {}) {
  const result = spawnSync(join(pgBin, tool), args, {
    env: { LC_ALL: 'C', PATH: pgBin, ...credentials },
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.equal(result.status, 0, 'PostgreSQL fixture tool failed: ' + tool);
  return result.stdout;
}
for (const name of ['pg_ctl', 'initdb', 'pg_dump', 'pg_restore'])
  assert.match(pg(name, ['--version']), /PostgreSQL\) 17\./u);
const database = 'family_ci',
  schema = 'family_alpha';
const roles = Object.fromEntries(
  ['runtime', 'issuer', 'maintenance', 'migrator', 'worker'].map((key) => [key, 'ci_' + key]),
);
const coordinates = {
  schemaName: schema,
  runtimeRole: roles.runtime,
  issuerRole: roles.issuer,
  maintenanceRole: roles.maintenance,
};
const adminPassword = randomBytes(24).toString('hex');
function url(port, role = 'postgres', db = database) {
  const password = role === 'postgres' ? adminPassword : role + '-ci-only';
  return `postgresql://${role}:${password}@127.0.0.1:${port}/${db}`;
}
const nodeTool = (file, args, env) =>
  spawnSync(process.execPath, [file, ...args], { env, encoding: 'utf8', timeout: 90000 });
function success(result) {
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, 'subprocess failed: ' + result.stderr.slice(-500));
  return result.stdout.trim();
}
const writePrivate = (path, value) => writeFile(path, value, { mode: 0o600, flag: 'wx' });
async function withDb(address, action) {
  const db = new Client({
    connectionString: address,
    options: '-c search_path=' + schema,
    ssl: false,
  });
  await db.connect();
  try {
    return await action(db);
  } finally {
    await db.end();
  }
}
async function createDatabase(port, name = database) {
  await withDb(url(port, 'postgres', 'postgres'), async (db) => {
    await db.query(`CREATE DATABASE ${name} OWNER ${roles.migrator} TEMPLATE template0`);
    await db.query(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`);
    await db.query(
      `GRANT CONNECT ON DATABASE ${name} TO ${roles.runtime},${roles.issuer},${roles.maintenance},${roles.worker}`,
    );
  });
}
async function startCluster(dir, port) {
  const data = join(dir, 'pg-data');
  const pwfile = join(dir, 'db-init-password');
  await writePrivate(pwfile, adminPassword);
  try {
    pg('initdb', [
      '-D',
      data,
      '--username=postgres',
      '--encoding=UTF8',
      '--locale=C',
      '--auth-local=trust',
      '--auth-host=scram-sha-256',
      '--pwfile=' + pwfile,
    ]);
  } finally {
    await rm(pwfile, { force: true });
  }
  const command = (...args) => pg('pg_ctl', ['-D', data, '-w', ...args]);
  command('-l', join(dir, 'pg.log'), '-o', `-h 127.0.0.1 -p ${port} -k ${dir}`, 'start');
  let running = true;
  const stop = () => {
    if (running) {
      command('-m', 'fast', 'stop');
      running = false;
    }
  };
  try {
    await withDb(url(port, 'postgres', 'postgres'), async (db) => {
      for (const role of Object.values(roles))
        await db.query(
          `CREATE ROLE ${role} LOGIN PASSWORD '${role}-ci-only' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`,
        );
    });
    await createDatabase(port);
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}
async function migrate(port, name) {
  const env = {
    PA_MANAGED_PG_HOST: '127.0.0.1',
    PA_MANAGED_PG_PORT: String(port),
    PA_MANAGED_PG_DATABASE: name,
    PA_MANAGED_PG_SCHEMA: schema,
    PA_MANAGED_PG_TLS: 'loopback-test',
  };
  for (const [kind, role] of Object.entries(roles)) {
    env['PA_MANAGED_PG_' + kind.toUpperCase() + '_ROLE'] = role;
    env['PA_MANAGED_PG_' + kind.toUpperCase() + '_PASSWORD'] = role + '-ci-only';
  }
  success(nodeTool('scripts/managed-pilot-postgres.mjs', [], env));
}
async function initFamily(port, name = database, principals = family) {
  await withDb(url(port, 'postgres', name), async (db) => {
    await db.query(`CREATE SCHEMA ${schema} AUTHORIZATION ${roles.migrator}`);
    await db.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  });
  await migrate(port, name);
  // Provisioning expects a pg Pool with a dedicated client for its transaction.
  const owner = new Pool({
    connectionString: url(port, roles.migrator, name),
    options: '-c search_path=' + schema,
  });
  try {
    await provisionLocalPilotHousehold(owner, coordinates, principals);
  } finally {
    await owner.end();
  }
  return withDb(url(port, roles.issuer, name), async (db) => {
    const claims = {};
    for (const [key, id] of [
      ['wife', principals.wifeMemberId],
      ['husband', principals.husbandMemberId],
    ]) {
      claims[key] = randomBytes(32).toString('base64url');
      await db.query('SELECT pa_local_pilot_manage_account_claim($1,$2,$3,$4)', [
        principals.householdId,
        id,
        'issue',
        createHash('sha256').update(claims[key]).digest(),
      ]);
    }
    return claims;
  });
}

function settings(dir, dbPort, webPort, namespaceId) {
  const bundle = join(dir, 'keys');
  return buildLocalRealTextAlphaRuntimeEnvironment(
    {
      PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: bundle,
      PA_LISTEN_HOST: '127.0.0.1',
      PA_LISTEN_PORT: String(webPort),
      PA_PUBLIC_ORIGIN: origin,
      PA_ANYTHINGLLM_ORIGIN: 'http://127.0.0.1:23001',
      PA_DOCLING_ORIGIN: 'http://127.0.0.1:25982',
      PA_RAGFLOW_ORIGIN: 'http://[::1]:29380',
      PA_DB_HOST: '127.0.0.1',
      PA_DB_PORT: String(dbPort),
      PA_DB_NAME: database,
      PA_DB_SCHEMA: schema,
      PA_DB_RUNTIME_ROLE: roles.runtime,
      PA_DB_ISSUER_ROLE: roles.issuer,
      PA_DB_MAINTENANCE_ROLE: roles.maintenance,
      PA_REPORT_BLOB_BACKEND_ID: 'host_move',
      PA_REPORT_BLOB_NAMESPACE_ID: namespaceId,
      PA_REPORT_BLOB_READ_ROOT: join(dir, 'originals'),
      PA_REPORT_BLOB_WRITE_SOCKET: join(dir, 'writer.sock'),
      PA_LOG_LEVEL: 'silent',
    },
    url(dbPort, roles.runtime),
    { node: process.versions.node, npm: '11' },
  );
}
async function startWriter(
  dir,
  port,
  namespaceId,
  { pushEnqueue = false, pushEnv = {}, expectedError, householdId = family.householdId } = {},
) {
  const configFile = join(dir, 'writer.json');
  const keyringFile = join(dir, 'writer-keyring.json');
  await writeFile(keyringFile, await readFile(join(dir, 'keys', 'paf2-keyring.json')), {
    mode: 0o600,
  });
  await writeFile(
    configFile,
    JSON.stringify({
      socketPath: join(dir, 'writer.sock'),
      root: join(dir, 'originals'),
      backendId: 'host_move',
      namespaceId,
      householdId,
      databaseName: database,
      databaseUrl: url(port, roles.migrator),
      keyringFile,
      ...coordinates,
    }),
    { mode: 0o600 },
  );
  return startProcess(
    ['scripts/report-object-writer.mjs', 'serve'],
    {
      ...pushEnv,
      PA_REPORT_OBJECT_WRITER_CONFIG: configFile,
      PA_DOCLING_ORIGIN: 'http://127.0.0.1:25982',
      ...(pushEnqueue ? { PA_REPORT_REVIEW_PUSH_ENQUEUE: 'true' } : {}),
      PA_REPORT_REVIEW_SOCKET: join(dir, 'review.sock'),
      NODE_OPTIONS:
        '--import=' +
        pathToFileURL(join(process.cwd(), 'scripts/fixtures/report-review-docling.mjs')).href,
    },
    '{"status":"ready"}',
    expectedError,
  );
}
function startWeb(dir, env, binding, engineError = false) {
  const options = {
    ...env,
    PA_CI_TRANSFER_ENGINE_ROOT: join(dir, 'engine'),
    npm_config_user_agent: 'npm/11',
    NODE_OPTIONS:
      '--import=' +
      pathToFileURL(join(process.cwd(), 'scripts/fixtures/host-transfer-providers.mjs')).href,
    ...(engineError && { PA_CI_TRANSFER_ENGINE_UNAVAILABLE: 'true' }),
  };
  if (binding)
    return startProcess(
      ['scripts/web-redeployment.mjs', 'start-existing'],
      { ...options, PA_REDEPLOYMENT_BINDING: binding },
      'Web UI: ' + origin,
    );
  return startProcess(
    ['apps/pilot-api/dist/real-text-alpha-https-index.js'],
    options,
    'Web UI: ' + origin,
  );
}
async function makeConfig(dir, port, dumpFile, name = 'transfer.json') {
  const path = join(dir, name);
  await writePrivate(
    path,
    JSON.stringify({
      databaseUrl: url(port),
      schema,
      secretRoot: join(dir, 'keys'),
      reportsRoot: join(dir, 'originals'),
      engineRoot: join(dir, 'engine'),
      dumpFile,
      publicOrigin: origin,
    }),
  );
  return path;
}
function gate(command, config, token) {
  return nodeTool(
    'scripts/planned-host-transfer.mjs',
    [command, config],
    token ? { PA_HOST_TRANSFER_CUTOFF: token } : {},
  );
}
async function ringChange(dir, transform) {
  const file = join(dir, 'keys', 'paf2-keyring.json');
  const fields = JSON.parse(await readFile(file, 'utf8'));
  await rm(file);
  await writePrivate(file, JSON.stringify(transform(fields)));
}
async function runner() {
  const tempRoot = resourceHoldingsBrowser ? tmpdir() : '/tmp';
  const root = await mkdtemp(join(await realpath(tempRoot), 'pa-move-'));
  const a = join(root, 'a'),
    b = join(root, 'b'),
    archive = join(root, 'transfer');
  for (const d of [a, b, archive]) await mkdir(d, { mode: 0o700 });
  const namespaceId = randomUUID();
  let stopA, stopB, instance, writer, ingress, upload;
  try {
    const pa = await reservePort();
    if (resourceHoldingsBrowser) assert.ok(pa !== 3444 && pa !== 8445);
    stopA = await startCluster(a, pa);
    if (resourceHoldingsBrowser) {
      const claims = await initFamily(pa);
      const ca = await prepareSyntheticBundle(join(a, 'keys'), url(pa, roles.runtime));
      for (const name of ['engine', 'originals']) await mkdir(join(a, name), { mode: 0o700 });
      const port = await reservePort();
      assert.ok(port !== pa && port !== 3444 && port !== 8445);
      writer = await startWriter(a, pa, namespaceId);
      instance = await startWeb(a, settings(a, pa, port, namespaceId));
      const request = clientFor(port, ca);
      const wife = await createFixturePasskey(origin)(request, claims.wife);
      const husband = await createFixturePasskey(origin)(request, claims.husband);
      const { verifyResourceHoldingsBrowser } = await import('./ci-resource-holdings-browser.mjs');
      await verifyResourceHoldingsBrowser({
        binary: process.env.PA_CI_RESOURCE_HOLDINGS_BROWSER,
        dir: a,
        ca,
        port,
        family: { request, wife, husband },
      });
      return;
    }
    const pushOnly = process.argv.includes('--push-subscriptions');
    if (pushOnly || (!process.env.PA_CI_REPORT_BROWSER && !process.env.PA_CI_CHAT_BROWSER)) {
      const name = 'push_ci';
      await createDatabase(pa, name);
      const claims = await initFamily(pa, name, LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals);
      await verifyPushSubscriptions({
        schema,
        claims,
        coordinates,
        dispatchUpgrade: {
          rewind: () =>
            withDb(url(pa, roles.migrator, name), (db) => rewindForDispatch(db, schema)),
          upgrade: () => migrate(pa, name),
        },
        pool(role) {
          return new Pool({
            connectionString: url(pa, role === 'inspect' ? 'postgres' : roles[role], name),
            options: '-c search_path=' + schema,
          });
        },
      });
      if (pushOnly) return;
    }
    const pb = await reservePort();
    stopB = await startCluster(b, pb);
    const sys = (port) =>
      withDb(
        url(port),
        async (db) =>
          (await db.query('SELECT system_identifier::text AS id FROM pg_control_system()')).rows[0]
            .id,
      );
    assert.notEqual(await sys(pa), await sys(pb));
    const claims = await initFamily(pa);
    const ca = await prepareSyntheticBundle(join(a, 'keys'), url(pa, roles.runtime));
    await ringChange(a, (ring) => ({
      ...ring,
      fingerprintKeyId: 'fingerprint',
      keys: [
        ...ring.keys,
        { keyId: 'fingerprint', masterKey: randomBytes(32).toString('base64url') },
      ],
    }));
    await mkdir(join(a, 'originals'), { mode: 0o700 });
    await mkdir(join(a, 'engine'), { mode: 0o700 });
    const portA = await reservePort();
    writer = await startWriter(a, pa, namespaceId);
    instance = await startWeb(a, settings(a, pa, portA, namespaceId));
    ingress = await createHostTransferIngress();
    ingress.admit(portA);
    const requestA = clientFor(ingress.port, ca);
    const authenticators = {
      wife: createFixturePasskey(origin),
      husband: createFixturePasskey(origin),
    };
    async function sessions(request, initial) {
      const wife = await authenticators.wife(request, initial?.wife);
      const husband = await authenticators.husband(request, initial?.husband);
      return { request, wife, husband };
    }
    const sourceFamily = await sessions(requestA, claims);
    const expected = await seedHost(sourceFamily);
    const streamPort = await reservePort();
    const streamWeb = await startWeb(a, {
      ...settings(a, pa, streamPort, namespaceId),
      PA_CONVERSATION_STREAM_ENABLED: 'true',
    });
    try {
      const streamRequest = clientFor(streamPort, ca);
      if (process.env.PA_CI_CHAT_BROWSER) {
        const { verifyChatBrowser } = await import('./ci-chat-browser.mjs');
        await withDb(url(pa), async (db) =>
          verifyChatBrowser({
            binary: process.env.PA_CI_CHAT_BROWSER,
            dir: a,
            ca,
            streamPort,
            jsonPort: portA,
            family: await sessions(streamRequest),
            db,
          }),
        );
        return;
      }
      await withDb(url(pa), async (db) =>
        verifyPrivateConversationStream({
          db,
          disabled: requestA,
          request: streamRequest,
          family: await sessions(streamRequest),
          dir: join(a, 'engine'),
        }),
      );
    } finally {
      await streamWeb.stop();
    }
    const jobHost = (p) => ({
      schema,
      runtimeUrl: url(p, roles.runtime),
      workerUrl: url(p, roles.worker),
      adminUrl: url(p),
    });
    const acceptedOnA = [];
    const staged = await prepareSourceJobs(jobHost(pa), expected.reports);
    ingress.withhold();
    const withheld = () =>
      assert.rejects(requestA('GET', '/v1/auth/login-options'), (error) =>
        ['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(error.code),
      );
    await withheld();
    await instance.stop();
    instance = undefined;
    await writer.stop();
    writer = undefined;
    // Existing data is now encrypted with a historical key; the active write key changes before backup.
    await ringChange(a, (ring) => ({
      ...ring,
      activeKeyId: 'next',
      keys: [...ring.keys, { keyId: 'next', masterKey: randomBytes(32).toString('base64url') }],
    }));
    const dump = join(archive, 'source.dump');
    const backupConnection = (port) => ({
      PGHOST: '127.0.0.1',
      PGPORT: String(port),
      PGDATABASE: database,
      PGUSER: 'postgres',
      PGPASSWORD: adminPassword,
    });
    const oldDump = join(archive, 'before-external-intent.dump');
    const sourceConfig = await makeConfig(a, pa, dump);
    const subscriptionsOn = async (port, dir, action) => {
      const owner = new Pool({
        connectionString: url(port, roles.migrator),
        options: '-c search_path=' + schema,
      });
      try {
        return await withTransferSubscriptions(
          owner,
          await readFile(join(dir, 'keys', 'paf2-keyring.json')),
          action,
        );
      } finally {
        await owner.end();
      }
    };
    const push = await subscriptionsOn(pa, a, (service) =>
      withDb(url(pa), (db) =>
        seedTransferSubscriptions(service, db, family.householdId, family.wifeMemberId),
      ),
    );
    const readyIntakes = () =>
      withDb(url(pa), (db) =>
        withDb(url(pa, roles.migrator), async (owner) => {
          await owner.query("SET app.report_review_push_enqueue='on'");
          return prepareTransferIntakes(jobHost(pa), db, owner, a, namespaceId, () => {
            const result = gate('capture', sourceConfig);
            assert.equal(result.status, 1);
            assert.equal(
              result.stderr.trim(),
              'PA_HOST_TRANSFER_FAILED upload-reconciliation-required',
            );
          });
        }),
      );
    const intakes = await readyIntakes();
    pg('pg_dump', ['--format=custom', '--file=' + oldDump], backupConnection(pa));
    await chmod(oldDump, 0o600);
    const oldOriginals = join(archive, 'originals-before-intent');
    await cp(join(a, 'originals'), oldOriginals, { recursive: true });
    const dispatchOnA = (mode) =>
      JSON.parse(
        success(
          nodeTool('scripts/ci-push-delivery.mjs', [mode, a, family.householdId, schema], {
            PA_TEST_PUSH_OWNER: url(pa, roles.migrator),
            PA_TEST_PUSH_WORKER: url(pa, roles.worker),
          }),
        ),
      );
    const settledOnA = dispatchOnA('--source');
    assert.deepEqual(dispatchOnA('--restart'), settledOnA);
    const finalPush = await subscriptionsOn(pa, a, (service) =>
      changeTransferSubscriptions(service, push),
    );
    const pendingOnB = await readyIntakes();
    intakes.push(...pendingOnB);
    const jobs = await stopSourceAfterAcceptance(jobHost(pa), staged, acceptedOnA);
    pg('pg_dump', ['--format=custom', '--file=' + dump], backupConnection(pa));
    await chmod(dump, 0o600);
    const token = success(gate('capture', sourceConfig));
    assert.match(token, /^pa-transfer-v1\.[0-9a-f]{64}$/u);
    for (const name of [
      'keys',
      'keys-provider-vault',
      'keys-knowledge-catalog',
      'originals',
      'engine',
    ]) {
      await cp(join(a, name), join(archive, name), {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
    }
    stopA();
    stopA = undefined;
    await rename(a, join(root, 'source-offline'));
    await assert.rejects(stat(a), { code: 'ENOENT' });
    await assert.rejects(
      withDb(url(pa), () => {}),
      { code: 'ECONNREFUSED' },
    );
    for (const name of [
      'keys',
      'keys-provider-vault',
      'keys-knowledge-catalog',
      'originals',
      'engine',
      'source.dump',
    ]) {
      await cp(join(archive, name), join(b, name), {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
    }
    // The destination has separate data, keys, backend and PostgreSQL listener.
    await rm(join(b, 'keys', 'database-url'));
    await writePrivate(join(b, 'keys', 'database-url'), url(pb, roles.runtime));
    const targetDump = join(b, 'source.dump');
    const restore = (file = targetDump) =>
      pg(
        'pg_restore',
        ['--exit-on-error', '--single-transaction', '--dbname=' + database, file],
        backupConnection(pb),
      );
    // Recreate only this fixture's disposable candidate database on B, never the frozen source.
    const resetCandidate = async () => {
      await withDb(url(pb, 'postgres', 'postgres'), (db) => db.query(`DROP DATABASE ${database}`));
      await createDatabase(pb);
      restore();
    };
    restore();
    const config = await makeConfig(b, pb, targetDump);
    const reject = async (reason) => {
      const denied = gate('verify', config, token);
      assert.equal(denied.status, 1, 'incomplete destination accepted');
      assert.equal(denied.stdout, '');
      assert.equal(denied.stderr.trim(), 'PA_HOST_TRANSFER_FAILED ' + reason);
      await withheld();
    };
    const bJobs = jobHost(pb);
    // Only the private supervisor inspects the backup and keys. Its child inherits just its
    // restricted B login and a list of synthetic work expected during this rehearsal.
    const prepareConsumer = async (
      checkpoint,
      target = { databaseUrl: bJobs.workerUrl, schema },
    ) => {
      await verifyWorkerTransferCutoff(config, checkpoint, target);
      return (ids) =>
        JSON.parse(
          success(
            nodeTool(
              'scripts/fixtures/host-transfer-worker.mjs',
              [database, schema, roles.worker, ...ids],
              {
                PA_WORKER_ENABLED: 'true',
                PA_WORKER_DATABASE: database,
                PA_WORKER_ROLE: roles.worker,
                PA_WORKER_DATABASE_URL: bJobs.workerUrl,
                PA_WORKER_SCHEMA: schema,
              },
            ),
          ),
        );
    };
    const pushEnv = {
      ...mockEnvironment,
      PA_REPORT_REVIEW_PUSH_ENVIRONMENT: 'sandbox',
      PA_REPORT_REVIEW_PUSH_TOPIC: 'test.family.reminder',
      PA_REPORT_REVIEW_PUSH_CUTOFF_CONFIG: config,
      PA_HOST_TRANSFER_CUTOFF: token,
    };
    const readPush = () =>
      withDb(
        bJobs.adminUrl,
        async (db) =>
          (
            await db.query(`SELECT j.id,j.source_id,j.status,j.reason,j.result_ref,a.push_outcome,
       a.push_started_at IS NOT NULL AS started,a.evidence_ref,a.fenced_proof,a.operation_id,j.attempt
       FROM local_pilot_jobs j LEFT JOIN local_pilot_job_attempts a ON j.id=a.job_id AND j.attempt=a.attempt
       WHERE j.kind='report_review_push' ORDER BY j.id`)
          ).rows,
      );
    const originals = (rows) =>
      settledOnA.map((accepted) => {
        const { source_id, attempt, ...receipt } = rows.find((job) => job.id === accepted.id);
        assert.equal(attempt, 1);
        assert.ok(intakes.some((intake) => intake.id === source_id));
        return receipt;
      });
    const pending = (rows) =>
      rows.filter((row) => pendingOnB.some(({ id }) => id === row.source_id));
    // Rehearse a complete older backup, including the matching blob tree and dump.
    await rename(join(b, 'originals'), join(b, 'originals-final'));
    await cp(oldOriginals, join(b, 'originals'), { recursive: true });
    await rename(targetDump, targetDump + '.final');
    await cp(oldDump, targetDump);
    await resetCandidate();
    const beforeCutoff = await readPush();
    assert.equal(beforeCutoff.length, 4);
    assert.ok(beforeCutoff.every((j) => j.status === 'queued' && j.attempt === 0));
    const redactedTarget = new URL(bJobs.workerUrl);
    redactedTarget.password = '';
    for (const cutoff of [undefined, token]) {
      const rejected = nodeTool(
        'scripts/report-review-worker.mjs',
        ['transfer', redactedTarget.href, schema, config],
        {
          ...mockEnvironment,
          ...(cutoff && { PA_HOST_TRANSFER_CUTOFF: cutoff }),
          PA_WORKER_ENABLED: 'true',
          PA_WORKER_DATABASE_URL: bJobs.workerUrl,
          PA_WORKER_SCHEMA: schema,
          PA_REPORT_REVIEW_SOCKET: join(b, 'review.sock'),
          PA_WORKER_DATABASE: database,
          PA_WORKER_ROLE: roles.worker,
        },
      );
      assert.equal(rejected.status, 1);
      assert.equal(rejected.stderr.trim(), 'worker cutoff unavailable');
    }
    const rejectWriter = (householdId) =>
      startWriter(b, pb, namespaceId, {
        pushEnqueue: true,
        pushEnv,
        expectedError: 'REPORT_OBJECT_WRITER_UNAVAILABLE',
        householdId,
      });
    await rejectWriter();
    assert.deepEqual(await readPush(), beforeCutoff);
    const earlier = await withDb(bJobs.adminUrl, (db) =>
      db.query('SELECT status FROM local_pilot_jobs WHERE id=$1', [jobs.ambiguous]),
    );
    assert.equal(earlier.rows[0].status, 'queued');
    await subscriptionsOn(pb, b, async (service) => {
      for (const { installation, generation } of [push.rotating, push.withdrawing])
        assert.deepEqual(await service.binding(installation), { active: true, generation });
    });
    await assert.rejects(prepareConsumer(undefined), /cutoff-required/u);
    await assert.rejects(prepareConsumer(token), /cutoff-mismatch/u);
    await assert.rejects(
      prepareConsumer(token, { databaseUrl: jobHost(pa).workerUrl, schema }),
      /worker-target/u,
    );
    assert.equal(acceptedOnA.length, 1);
    await withheld();
    await rename(join(b, 'originals'), join(b, 'originals-old'));
    await rename(join(b, 'originals-final'), join(b, 'originals'));
    await rename(targetDump + '.final', targetDump);
    await resetCandidate();
    await subscriptionsOn(pb, b, (service, protector) =>
      withDb(url(pb), (db) => verifyRestoredSubscriptions(db, service, protector, push, finalPush)),
    );
    await prepareConsumer(token);
    // This otherwise exact copy loses just the newest consent-withdrawal record.
    await withDb(url(pb), async (db) => {
      const missing = await db.query(
        'DELETE FROM local_pilot_push_subscriptions WHERE generation=$1',
        [finalPush.inactive.generation],
      );
      assert.equal(missing.rowCount, 1);
    });
    await assert.rejects(prepareConsumer(token), /cutoff-mismatch/u);
    await resetCandidate();
    for (const intake of intakes)
      await withDb(url(pb), (db) => verifyTransferredIntake(bJobs, db, b, intake));
    const intakeObject = join(
      b,
      'originals',
      namespaceId + '.' + intakes[0].ref.key,
      intakes[0].ref.version,
    );
    const withheldIntake = join(root, 'withheld-intake');
    await rename(intakeObject, withheldIntake);
    await reject('missing-material');
    await rename(withheldIntake, intakeObject);
    const missing = join(b, 'originals');
    await rename(missing, missing + '-saved');
    await mkdir(missing, { mode: 0o700 });
    await reject('missing-material');
    await rm(missing, { recursive: true });
    await rename(missing + '-saved', missing);
    const savedRing = await readFile(join(b, 'keys', 'paf2-keyring.json'));
    await ringChange(b, (ring) => ({
      ...ring,
      keys: ring.keys.filter((k) => k.keyId !== 'fixture'),
    }));
    await reject('cutoff-mismatch');
    await rm(join(b, 'keys', 'paf2-keyring.json'));
    await writePrivate(join(b, 'keys', 'paf2-keyring.json'), savedRing);
    const stale = await withDb(url(pb), (db) =>
      db.query('DELETE FROM local_pilot_child_growth_journals WHERE id=$1 AND household_id=$2', [
        expected.last.journalId,
        family.householdId,
      ]),
    );
    assert.equal(stale.rowCount, 1);
    await reject('cutoff-mismatch');
    await resetCandidate();
    assert.equal(success(gate('verify', config, token)), 'verified');
    const portB = await reservePort();
    upload = await uploadListener(root, namespaceId);
    const envB = { ...settings(b, pb, portB, namespaceId), PA_REPORT_UPLOAD_CONFIG: upload.path };
    const caB = await readFile(join(b, 'keys', 'tls-certificate.pem'));
    const privateB = clientFor(portB, caB);
    const binding = success(
      nodeTool('scripts/web-redeployment.mjs', ['capture'], {
        ...envB,
        npm_config_user_agent: 'npm/11',
      }),
    );
    writer = await startWriter(b, pb, namespaceId);
    instance = await startWeb(b, envB, binding, true);
    await assert.rejects(
      verifyRestoredKnowledge({ ...(await sessions(privateB)), expected }),
      /restored workspace must retrieve the published version/u,
    );
    await withheld();
    await instance.stop();
    instance = undefined;
    await writer.stop();
    writer = undefined;
    // Failed private checks may write authentication or diagnostic records. Discard the candidate
    // database in this private fixture and re-restore the frozen artifact before another attempt.
    await resetCandidate();
    assert.equal(success(gate('verify', config, token)), 'verified');
    const startConsumer = await prepareConsumer(token);
    const finalBinding = success(
      nodeTool('scripts/web-redeployment.mjs', ['capture'], {
        ...envB,
        npm_config_user_agent: 'npm/11',
      }),
    );
    await rejectWriter(family.wifeMemberId);
    const beforeConsumer = await readPush();
    assert.deepEqual(originals(beforeConsumer), settledOnA);
    assert.deepEqual(
      pending(beforeConsumer).map((j) => j.status),
      ['queued', 'queued'],
    );
    const coverage = join(b, 'mock-receiver-coverage');
    const startPushWriter = (config, token) =>
      startWriter(b, pb, namespaceId, {
        pushEnqueue: true,
        pushEnv: {
          ...pushEnv,
          PA_REPORT_REVIEW_PUSH_CUTOFF_CONFIG: config,
          PA_HOST_TRANSFER_CUTOFF: token,
          NODE_V8_COVERAGE: coverage,
        },
      });
    const pushSupervisor = (config, token, readStatus) =>
      processReview(
        {
          workerUrl: bJobs.workerUrl,
          schema,
          socketPath: join(b, 'review.sock'),
          transfer: { config, token },
        },
        readStatus,
      );
    writer = await startPushWriter(config, token);
    await pushSupervisor(config, token, async () =>
      pending(await readPush()).some((j) => ['queued', 'running'].includes(j.status))
        ? 'queued'
        : 'done',
    );
    const afterConsumer = await readPush();
    assert.deepEqual(originals(afterConsumer), settledOnA);
    assert.deepEqual(
      pending(afterConsumer).map((j) => [j.status, j.attempt, j.push_outcome]),
      [
        ['succeeded', 1, 'accepted'],
        ['succeeded', 1, 'accepted'],
      ],
    );
    await writer.stop();
    writer = undefined;
    async function receiverCounts() {
      return Promise.all(
        (await readdir(coverage)).sort().map(async (name) => {
          const { result } = JSON.parse(await readFile(join(coverage, name), 'utf8'));
          const module = result.find((r) => r.url.endsWith('/apps/worker/dist/mock-push.js'));
          assert.ok(module, 'writer loaded the isolated receiver');
          return (
            module.functions.find((fn) => fn.functionName === 'receiveMockPush')?.ranges[0].count ??
            0
          );
        }),
      );
    }
    assert.deepEqual(await receiverCounts(), [2]);
    const restartDump = join(b, 'restart.dump');
    pg('pg_dump', ['--format=custom', '--file=' + restartDump], backupConnection(pb));
    await chmod(restartDump, 0o600);
    const restartConfig = await makeConfig(b, pb, restartDump, 'restart-transfer.json');
    const restartCutoff = success(gate('capture', restartConfig));
    assert.notEqual(restartCutoff, token);
    writer = await startPushWriter(restartConfig, restartCutoff);
    await pushSupervisor(restartConfig, restartCutoff, async () =>
      withDb(bJobs.adminUrl, async (db) => {
        const { rows } = await db.query(
          "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND usename=$1 AND state='idle' AND query LIKE '%pa_job_claim%') AS polled",
          [roles.worker],
        );
        return rows[0].polled ? 'done' : 'queued';
      }),
    );
    assert.deepEqual(await readPush(), afterConsumer);
    await writer.stop();
    writer = undefined;
    assert.deepEqual((await receiverCounts()).sort(), [0, 2]);
    writer = await startWriter(b, pb, namespaceId, { pushEnqueue: true });
    instance = await startWeb(b, envB, finalBinding);
    if (process.env.PA_CI_REPORT_BROWSER) {
      const { verifyReportUploadBrowser } = await import('./ci-report-upload-browser.mjs');
      const members = await sessions(privateB);
      await withDb(url(pb), (db) =>
        verifyReportUploadBrowser({
          binary: process.env.PA_CI_REPORT_BROWSER,
          dir: b,
          port: portB,
          ca: caB,
          family: members,
          db,
          worker: { workerUrl: bJobs.workerUrl, schema, socketPath: join(b, 'review.sock') },
        }),
      );
      return;
    }
    await verifyRestoredHost({ ...(await sessions(privateB)), expected });
    await withheld();
    const created = await checkTransferredJobs(bJobs, jobs);
    assert.deepEqual(startConsumer([jobs.queued, created]).sort(), [jobs.queued, created].sort());
    await verifyDestinationResults(bJobs, jobs, created, acceptedOnA);
    ingress.admit(portB);
    const resumedFamily = await sessions(clientFor(ingress.port, caB));
    await writeOnRestoredHost({ ...resumedFamily, expected });
    await withDb(url(pb), async (db) => {
      await verifyReportUploads(
        resumedFamily,
        db,
        () =>
          success(
            nodeTool('scripts/report-object-writer.mjs', ['reclaim-uploads'], {
              PA_REPORT_OBJECT_WRITER_CONFIG: join(b, 'writer.json'),
              PA_REPORT_UPLOAD_CONFIG: upload.path,
            }),
          ),
        { workerUrl: bJobs.workerUrl, schema, socketPath: join(b, 'review.sock') },
        finalPush.active.generation,
      );
    });
    const health = expected.reports[1];
    await checkDeletedSource(bJobs, health, async () => {
      const deletion = { expectedVersion: health.version, confirmPermanentDeletion: true };
      const removed = await resumedFamily.request(
        'DELETE',
        '/v1/health-exams/' + health.id,
        {
          ...resumedFamily.wife,
          'content-length': String(Buffer.byteLength(JSON.stringify(deletion))),
        },
        deletion,
      );
      assert.equal(removed.status, 200, 'synthetic report removed during worker processing');
    });
    await checkRevokedMember(bJobs, jobs.report);
  } finally {
    const services = await Promise.allSettled([
      ingress?.close(),
      instance?.stop(),
      writer?.stop(),
      upload?.listener.stop(),
    ]);
    const clusters = await Promise.allSettled([stopA, stopB].map(async (stop) => stop?.()));
    assert.ok(
      [...services, ...clusters].every((result) => result.status === 'fulfilled'),
      'private fixture shutdown incomplete',
    );
    await rm(root, { recursive: true, force: true });
  }
}

await runner();
if (
  !resourceHoldingsBrowser &&
  !process.argv.includes('--push-subscriptions') &&
  !process.env.PA_CI_REPORT_BROWSER &&
  !process.env.PA_CI_CHAT_BROWSER
)
  process.stdout.write(
    'D2–D4: restored a stopped synthetic household to an independent PostgreSQL 17 cluster and Web service; original passkeys, private history, deleted and cutoff records, attachments and published knowledge citation verified. Incomplete recoveries withheld ingress; only the verified destination consumed new work. F6: old backup blocked, stale lease fenced, ambiguous receipt reconciled once, completed job preserved. F4: both reports resumed review after transfer; encrypted PUT, local processing, concurrent filing, draft reopen, exact original download and cleanup verified. F9: the source mock accepted two operations, one with a lost receipt. Restart and transfer preserved both outcomes. The final destination processed its two queued reminders once and refused the older backup.\n',
  );
