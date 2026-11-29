import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { clientFor, origin, reservePort, startProcess } from './ci-managed-pilot-redeployment.mjs';
import { prepareWebDeployment } from './ci-managed-pilot-web-deployment.mjs';
import { buildLocalRealTextAlphaRuntimeEnvironment } from './local-real-text-alpha.mjs';

const migration = '0036_local_pilot_web_rate_limit';
const entry = fileURLToPath(
  new URL('../apps/pilot-api/dist/real-text-alpha-https-index.js', import.meta.url),
);
const table = 'local_pilot_web_rate_limits';
const routine = 'pa_web_rate_limit_consume(text,integer)';
const loginOptions = '/v1/auth/login-options';
const legacyLoginOptions = '/pilot/v1/auth/login-options';
const clientA = { 'x-forwarded-for': '192.0.2.7' };
const clientB = { 'x-forwarded-for': '192.0.2.8' };

async function assertAccess(owner, roles) {
  for (const role of [roles.RUNTIME, roles.ISSUER, roles.MAINTENANCE, 'j1h_worker']) {
    const { rows } = await owner.query(
      `SELECT has_function_privilege($1, $2, 'EXECUTE') AS execute,
              has_table_privilege($1, $3, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS direct`,
      [role, routine, table],
    );
    assert.deepEqual(rows, [{ execute: role === roles.RUNTIME, direct: false }], role);
  }
}

function rejected(response, status, code) {
  assert.equal(response.status, status);
  const body = JSON.parse(response.body);
  assert.deepEqual(Object.keys(body).sort(), ['code', 'message', 'requestId']);
  assert.equal(body.code, code);
  assert.equal(body.message, status === 429 ? 'Request rejected' : 'Pilot is unavailable');
  assert.ok(body.requestId);
  if (status === 429) {
    const seconds = Number(response.headers['retry-after']);
    assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds <= 60);
    assert.equal(response.headers['x-ratelimit-reset'], String(seconds));
    assert.equal(response.headers['x-ratelimit-remaining'], '0');
  }
}

function allowed(response, remaining) {
  assert.equal(response.status, 200);
  assert.equal(response.headers['x-ratelimit-limit'], '60');
  assert.equal(response.headers['x-ratelimit-remaining'], String(remaining));
}

async function assertStorageFailures({ owner, roles, database }, request) {
  await owner.query(`REVOKE EXECUTE ON FUNCTION ${routine} FROM ${roles.RUNTIME}`);
  try {
    rejected(await request('GET', loginOptions, clientB), 503, 'pilot_unavailable');
    assert.equal((await request('GET', '/readyz')).status, 200);
    assert.equal((await request('GET', '/healthz')).status, 200);
  } finally {
    await owner.query(`GRANT EXECUTE ON FUNCTION ${routine} TO ${roles.RUNTIME}`);
  }
  // The isolated runtime uses one-shot connections. Denying its next connection also fails readiness.
  await owner.query(`REVOKE CONNECT ON DATABASE ${database} FROM ${roles.RUNTIME}`);
  try {
    rejected(await request('GET', loginOptions, clientB), 503, 'pilot_unavailable');
    assert.equal((await request('GET', '/readyz')).status, 503);
    assert.equal((await request('GET', '/healthz')).status, 200);
  } finally {
    await owner.query(`GRANT CONNECT ON DATABASE ${database} TO ${roles.RUNTIME}`);
  }
}

async function assertCleanup(owner, request) {
  await owner.query(`INSERT INTO ${table}(bucket_digest, hit_count, expires_at)
    SELECT sha256(convert_to('ci-expired-' || n, 'UTF8')), 1, clock_timestamp() - interval '1 minute'
    FROM generate_series(1,17) AS n`);
  const expired = async () =>
    (
      await owner.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE expires_at <= clock_timestamp()`,
      )
    ).rows[0].n;
  assert.equal(await expired(), 17);
  for (const expected of [9, 1, 0]) {
    assert.equal((await request('GET', loginOptions, clientB)).status, 200);
    assert.equal(await expired(), expected);
  }
}

// Called only on the managed handoff's disposable PostgreSQL fixture, before seeding any household.
export async function verifyWebRateLimit(target) {
  const { owner, schema, roles, upgrade } = target;
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-web-rate-'));
  const processes = [];
  const down = await readFile(
    new URL('../packages/db/pilot-migrations/' + migration + '.down.sql', import.meta.url),
    'utf8',
  );
  try {
    await owner.query("SELECT set_config('app.local_pilot_schema', $1, false)", [schema]);
    await assertAccess(owner, roles);
    assert.equal((await owner.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, 0);
    const { ca, environment, databaseUrl } = await prepareWebDeployment(root, target, origin);
    const ports = [];
    async function start(port) {
      return startProcess(
        [entry],
        buildLocalRealTextAlphaRuntimeEnvironment(
          {
            ...environment,
            PA_LISTEN_PORT: String(port),
            PA_WEB_RATE_LIMIT_STORE: 'postgres',
            PA_TRUSTED_PROXIES: '127.0.0.1',
          },
          databaseUrl,
          { node: process.versions.node, npm: '11' },
        ),
        'Web UI: ' + origin,
      );
    }
    for (let i = 0; i < 2; i++) {
      ports.push(await reservePort());
      processes.push(await start(ports[i]));
    }
    assert.notEqual(processes[0].pid, processes[1].pid);
    const [first, second] = ports.map((port) => clientFor(port, ca));
    for (let i = 0; i < 59; i++) {
      const result =
        i % 2
          ? await first('GET', legacyLoginOptions, clientA)
          : await second('GET', loginOptions, clientA);
      allowed(result, 59 - i);
    }
    const boundary = await Promise.all([
      first('GET', loginOptions, clientA),
      second('GET', legacyLoginOptions, clientA),
    ]);
    assert.deepEqual(boundary.map((r) => r.status).sort(), [200, 429]);
    allowed(
      boundary.find((r) => r.status === 200),
      0,
    );
    rejected(
      boundary.find((r) => r.status === 429),
      429,
      'rate_limited',
    );
    const before = (await owner.query(`SELECT bucket_digest, hit_count, expires_at FROM ${table}`))
      .rows;
    assert.equal(before.length, 1);
    assert.equal(before[0].bucket_digest.length, 32);
    assert.equal(before[0].hit_count, 61);
    const originalPid = processes[0].pid;
    await processes[0].stop();
    processes[0] = await start(ports[0]);
    assert.notEqual(processes[0].pid, originalPid);
    rejected(await first('GET', loginOptions, clientA), 429, 'rate_limited');
    assert.deepEqual((await owner.query(`SELECT expires_at FROM ${table}`)).rows, [
      { expires_at: before[0].expires_at },
    ]);
    allowed(await first('GET', loginOptions, clientB), 59);
    await assert.rejects(owner.query(down), { code: '55000' });
    await owner.query('ROLLBACK');

    // Move the original fixture bucket past its deadline. The next real request opens a new window.
    assert.equal(
      (
        await owner.query(
          `UPDATE ${table} SET expires_at=clock_timestamp() - interval '1 second' WHERE bucket_digest=$1`,
          [before[0].bucket_digest],
        )
      ).rowCount,
      1,
    );
    allowed(await second('GET', legacyLoginOptions, clientA), 59);
    await assertCleanup(owner, first);
    await assertStorageFailures(target, first);
    assert.equal((await first('GET', '/readyz')).status, 200);
    allowed(await second('GET', loginOptions, clientA), 58);
  } finally {
    try {
      await Promise.all(processes.map((child) => child.stop()));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  // Only expired fixture usage remains during downgrade. Reapply 0036 to a real 0035 catalog.
  await owner.query(`UPDATE ${table} SET expires_at=clock_timestamp() - interval '1 second'`);
  await owner.query(down);
  assert.equal(
    (await owner.query('DELETE FROM schema_migrations WHERE name=$1', [migration + '.up.sql']))
      .rowCount,
    1,
  );
  assert.equal(
    (await owner.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,
    35,
  );
  assert.equal((await upgrade()).applied, 1);
  await assertAccess(owner, roles);
  process.stdout.write(
    'B5: Two Web processes shared the 60-request window across prefixes and restart. Verified concurrent boundary, expiry, cleanup, database outages, runtime permissions and upgrade from 0035.\n',
  );
}
