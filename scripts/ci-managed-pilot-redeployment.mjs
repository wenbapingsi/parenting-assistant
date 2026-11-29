import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout, clearTimeout } from 'node:timers';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { Pool } from 'pg';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family } from '@parenting-assistant/config';
import { provisionLocalPilotHousehold } from '@parenting-assistant/db';
import { LOCAL_ALPHA_PROVIDER_CATALOG } from '../apps/pilot-api/dist/local-provider-admin.js';
import { buildLocalRealTextAlphaRuntimeEnvironment } from './local-real-text-alpha.mjs';
import { prepareSyntheticBundle } from './ci-managed-pilot-web-deployment.mjs';
import { createFixturePasskey } from './fixtures/redeployment-passkey.mjs';

export const origin = 'https://members.redeployment.test';
const entry = fileURLToPath(
  new URL('../apps/pilot-api/dist/real-text-alpha-https-index.js', import.meta.url),
);
const providerStub = fileURLToPath(
  new URL('./fixtures/redeployment-provider.mjs', import.meta.url),
);

export async function reservePort() {
  const socket = net.createServer();
  socket.listen({ host: '127.0.0.1', port: 0 });
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

export function clientFor(port, ca) {
  return (method, path, headers = {}, payload, { onChunk, signal } = {}) =>
    new Promise((resolve, reject) => {
      const req = https.request(
        {
          method,
          path,
          hostname: '127.0.0.1',
          servername: 'localhost',
          port,
          ca,
          agent: false,
          signal: signal
            ? globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(10000)])
            : globalThis.AbortSignal.timeout(10000),
          headers: {
            host: new URL(origin).host,
            origin,
            'sec-fetch-site': 'same-origin',
            'sec-fetch-mode': 'cors',
            'sec-fetch-dest': 'empty',
            ...(payload && { 'content-type': 'application/json' }),
            ...headers,
          },
        },
        async (res) => {
          try {
            const chunks = [];
            for await (const chunk of res) {
              chunks.push(chunk);
              onChunk?.(chunk);
            }
            resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
          } catch (error) {
            reject(error);
          }
        },
      );
      req.once('error', reject);
      req.end(payload && JSON.stringify(payload));
    });
}

export async function startProcess(args, environment, expectedLine, expectedError) {
  const child = spawn(process.execPath, args, {
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (piece) => {
    stderr = (stderr + piece).slice(-2048);
  });
  const exited = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  const abort = globalThis.AbortSignal.timeout(20000);
  const ready = once(lines, 'line', { signal: abort }).then(([line]) => ({ line }));
  const terminal = exited.then(([code, signal]) => ({ code, signal }));
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 12000);
      try {
        await exited;
      } finally {
        clearTimeout(timer);
      }
    }
  };
  try {
    const observed = await Promise.race([ready, terminal]);
    if (expectedError) {
      assert.deepEqual(
        observed,
        { code: 1, signal: null },
        'incomplete binding must exit before reporting readiness',
      );
      assert.equal(stderr.trim(), expectedError, 'expected a specific operator diagnostic');
      return;
    }
    assert.deepEqual(observed, { line: expectedLine }, 'application failed before readiness');
    return { pid: child.pid, stop };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    lines.close();
  }
}

function startWeb(environment, expectedError) {
  return startProcess(
    ['--import', providerStub, entry],
    environment,
    'Web UI: ' + origin,
    expectedError,
  );
}

export async function verifySameHostRedeployment({ database, emptyDatabase, schema, roles, port }) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-redeploy-'));
  const bundle = join(root, 'bundle');
  const url = (role, target = database) =>
    'postgresql://' + role + ':' + role + '-ci-only@127.0.0.1:' + port + '/' + target;
  const provisioner = new Pool({
    connectionString: url(roles.MIGRATOR),
    options: '-c search_path=' + schema,
  });
  const emptyProvisioner = new Pool({
    connectionString: url(roles.MIGRATOR, emptyDatabase),
  });
  const issuer = new Pool({
    connectionString: url(roles.ISSUER),
    options: '-c search_path=' + schema,
  });
  let instance, writer;
  try {
    for (const target of [provisioner, emptyProvisioner]) {
      await provisionLocalPilotHousehold(
        target,
        {
          schemaName: schema,
          runtimeRole: roles.RUNTIME,
          issuerRole: roles.ISSUER,
          maintenanceRole: roles.MAINTENANCE,
        },
        family,
      );
    }
    const claim = randomBytes(32).toString('base64url');
    await issuer.query('SELECT pa_local_pilot_manage_account_claim($1,$2,$3,$4)', [
      family.householdId,
      family.husbandMemberId,
      'issue',
      createHash('sha256').update(claim).digest(),
    ]);
    const ca = await prepareSyntheticBundle(bundle, url(roles.RUNTIME));
    const originals = join(root, 'originals');
    await mkdir(originals, { mode: 0o700 });
    const backendId = 'ci_report',
      namespaceId = randomUUID(),
      socketPath = join(root, 'write.sock');
    const keyringFile = join(root, 'writer-keyring.json'),
      configFile = join(root, 'writer.json');
    await writeFile(keyringFile, await readFile(join(bundle, 'paf2-keyring.json')), {
      mode: 0o600,
      flag: 'wx',
    });
    await writeFile(
      configFile,
      JSON.stringify({
        socketPath,
        root: originals,
        backendId,
        namespaceId,
        householdId: family.householdId,
        databaseName: database,
        schemaName: schema,
        databaseUrl: url(roles.MIGRATOR),
        keyringFile,
        runtimeRole: roles.RUNTIME,
        issuerRole: roles.ISSUER,
        maintenanceRole: roles.MAINTENANCE,
      }),
      { mode: 0o600, flag: 'wx' },
    );
    const writerEntry = fileURLToPath(new URL('./report-object-writer.mjs', import.meta.url));
    writer = await startProcess(
      [writerEntry, 'serve'],
      { PA_REPORT_OBJECT_WRITER_CONFIG: configFile },
      '{"status":"ready"}',
    );
    const listener = await reservePort();
    const env = buildLocalRealTextAlphaRuntimeEnvironment(
      {
        PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: bundle,
        PA_LISTEN_HOST: '127.0.0.1',
        PA_LISTEN_PORT: String(listener),
        PA_PUBLIC_ORIGIN: origin,
        PA_DB_HOST: '127.0.0.1',
        PA_DB_PORT: String(port),
        PA_DB_NAME: database,
        PA_DB_SCHEMA: schema,
        PA_DB_RUNTIME_ROLE: roles.RUNTIME,
        PA_DB_ISSUER_ROLE: roles.ISSUER,
        PA_DB_MAINTENANCE_ROLE: roles.MAINTENANCE,
        PA_REPORT_BLOB_BACKEND_ID: backendId,
        PA_REPORT_BLOB_NAMESPACE_ID: namespaceId,
        PA_REPORT_BLOB_READ_ROOT: originals,
        PA_REPORT_BLOB_WRITE_SOCKET: socketPath,
        PA_LOG_LEVEL: 'silent',
      },
      url(roles.RUNTIME),
      { node: process.versions.node, npm: '11' },
    );

    const request = clientFor(listener, ca);
    const failIfListening = async () => {
      await assert.rejects(request('GET', '/readyz'), { code: 'ECONNREFUSED' });
    };
    const signIn = createFixturePasskey(origin);
    const reports = '/v1/asq3-reports';
    const providers = '/v1/admin/generation-providers';
    const model = LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel;
    async function json(method, path, headers, body, status = 200) {
      const response = await request(method, path, headers, body);
      assert.equal(response.status, status, method + ' ' + path);
      return JSON.parse(response.body);
    }
    const score = { score: 45, result: 'on_schedule' };
    async function upload(headers, date, bytes) {
      return json(
        'POST',
        reports,
        { ...headers, 'idempotency-key': randomBytes(32).toString('base64url') },
        {
          report: {
            questionnaireIntervalMonths: 12,
            assessmentDate: date,
            domains: {
              communication: score,
              grossMotor: score,
              fineMotor: score,
              problemSolving: score,
              personalSocial: score,
            },
            notes: 'Synthetic fixture',
          },
          source: {
            fileName: 'synthetic.pdf',
            mimeType: 'application/pdf',
            dataBase64: bytes.toString('base64'),
          },
          reviewedAgainstSource: true,
        },
        201,
      );
    }
    async function checkOriginal(headers, id, bytes) {
      const registered = await provisioner.query(
        'SELECT backend_id, namespace_id FROM local_pilot_report_blob_sources WHERE household_id=$1 AND report_id=$2',
        [family.householdId, id],
      );
      assert.deepEqual(registered.rows, [{ backend_id: backendId, namespace_id: namespaceId }]);
      const download = await request('GET', reports + '/' + id + '/source', headers);
      assert.equal(download.status, 200);
      assert.deepEqual(download.body, bytes);
    }

    instance = await startWeb(env);
    const firstPid = instance.pid;
    const admin = await signIn(request, claim);
    const before = await json('GET', providers, admin);
    assert.equal(before.selectedProvider, null);
    assert.equal(before.providers.find((item) => item.id === 'qwen').configured, false);
    assert.deepEqual((await json('GET', reports, admin)).reports, []);
    await json('PUT', providers + '/qwen', admin, {
      model,
      apiKey: 'ci-redeploy-synthetic',
      retention: 'none',
      approvedForFamilyData: true,
    });
    await json('POST', '/v1/admin/generation-provider-selection', admin, { providerId: 'qwen' });
    const test = providers + '/qwen/test';
    assert.deepEqual(await json('POST', test, admin, {}), { status: 'ok' });
    const bytes = Buffer.from('%PDF-1.4\nSynthetic report for same host replacement\n%%EOF');
    const original = (await upload(admin, '2025-06-01', bytes)).reports[0];
    assert.ok(original?.id);
    const cli = fileURLToPath(new URL('./web-redeployment.mjs', import.meta.url));
    const binding = execFileSync(process.execPath, [cli, 'capture'], {
      env: { ...env, npm_config_user_agent: 'npm/11' },
      timeout: 20000,
      encoding: 'utf8',
    }).trim();
    assert.ok(binding);
    await instance.stop();
    instance = undefined;
    await failIfListening();

    const replacement = { ...env, PA_REDEPLOYMENT_BINDING: binding };
    const unbound = spawnSync(process.execPath, [cli, 'start-existing'], {
      env,
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.equal(unbound.status, 1);
    assert.equal(unbound.stdout, '');
    assert.equal(unbound.stderr.split('\n')[0], 'PA_REDEPLOYMENT_BINDING_REQUIRED');
    await failIfListening();

    async function assertRejected(candidate, component) {
      await startWeb(candidate, 'PA_REDEPLOYMENT_' + component + '_MISMATCH');
      await failIfListening();
    }
    // A fully migrated and provisioned second database also has the same household IDs.
    const emptyUrl = url(roles.RUNTIME, emptyDatabase);
    await assertRejected(
      {
        ...replacement,
        PA_DATABASE_URL: emptyUrl,
        DATABASE_URL: emptyUrl,
        PA_DB_NAME: emptyDatabase,
      },
      'DATABASE',
    );
    for (const [component, dir] of [
      ['PROVIDERS', bundle + '-provider-vault'],
      ['ORIGINALS', originals],
      ['KNOWLEDGE', bundle + '-knowledge-catalog'],
    ]) {
      await rename(dir, dir + '-offline');
      try {
        await mkdir(dir, { mode: 0o700 });
        await assertRejected(replacement, component);
        assert.deepEqual(await readdir(dir), []);
      } finally {
        await rm(dir, { recursive: true, force: true });
        await rename(dir + '-offline', dir);
      }
    }
    for (const [name, component] of [
      ['paf2-keyring.json', 'KEYS'],
      ['session-signing-key', 'AUTH'],
    ]) {
      const file = join(bundle, name);
      const saved = join(root, 'saved-' + name);
      await rename(file, saved);
      try {
        const wrong = randomBytes(32).toString('base64url');
        let contents = wrong;
        if (component === 'KEYS') {
          const keyring = JSON.parse(await readFile(saved, 'utf8'));
          keyring.keys[0].masterKey = wrong;
          contents = JSON.stringify(keyring);
        }
        await writeFile(file, contents, { flag: 'wx', mode: 0o400 });
        await assertRejected(replacement, component);
      } finally {
        await rm(file, { force: true });
        await rename(saved, file);
      }
    }

    instance = await startProcess(
      [cli, 'start-existing'],
      {
        ...replacement,
        npm_config_user_agent: 'npm/11',
        NODE_OPTIONS: '--import=' + pathToFileURL(providerStub).href,
      },
      'Web UI: ' + origin,
    );
    assert.notEqual(firstPid, instance.pid);
    const resumed = await signIn(request);
    const state = await json('GET', providers, resumed);
    assert.equal(state.selectedProvider, 'qwen');
    assert.equal(state.providers.find((item) => item.id === 'qwen').model, model);
    assert.deepEqual(await json('POST', test, resumed, {}), { status: 'ok' });
    const oldRows = (await json('GET', reports, resumed)).reports;
    assert.deepEqual(oldRows, [original]);
    await checkOriginal(resumed, original.id, bytes);
    const laterBytes = Buffer.from('%PDF-1.4\nSecond synthetic report after restart\n%%EOF');
    const second = (await upload(resumed, '2025-07-01', laterBytes)).reports.find(
      (item) => item.id !== original.id,
    );
    assert.ok(second);
    const rows = (await json('GET', reports, resumed)).reports;
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.find((item) => item.id === second.id),
      second,
    );
    await checkOriginal(resumed, second.id, laterBytes);
    process.stdout.write(
      'D2–D4: same-host HTTPS process replacement preserved passkey login, configured model use, ASQ-3 metadata and object-backed original bytes; a new report was saved and reopened. Wrong database, report store, data keys, session key, vault and knowledge catalog each refused to listen.\n',
    );
  } finally {
    try {
      await instance?.stop();
    } finally {
      await Promise.all([writer?.stop(), provisioner.end(), emptyProvisioner.end(), issuer.end()]);
      await rm(root, { recursive: true, force: true });
    }
  }
}
