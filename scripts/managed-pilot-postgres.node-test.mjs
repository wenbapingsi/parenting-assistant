import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { readManagedPilotSettings } from './managed-pilot-postgres.mjs';

function settings() {
  const env = {
    PA_MANAGED_PG_HOST: 'db.managed.invalid',
    PA_MANAGED_PG_PORT: '5432',
    PA_MANAGED_PG_DATABASE: 'pilot',
    PA_MANAGED_PG_SCHEMA: 'pilot_schema',
  };
  for (const account of ['MIGRATOR', 'RUNTIME', 'ISSUER', 'MAINTENANCE']) {
    env[`PA_MANAGED_PG_${account}_ROLE`] = 'pilot_' + account.toLowerCase();
    env[`PA_MANAGED_PG_${account}_PASSWORD`] = 'test-only-value-' + account;
  }
  return env;
}

test('managed connections pin the target and verify the certificate against its host', async () => {
  const env = {
    ...settings(),
    PA_MANAGED_PG_DATABASE: 'managed-pilot',
    PGHOST: 'other.invalid',
    PGSSLMODE: 'no-verify',
  };
  const { host, port, users, ssl } = await readManagedPilotSettings(env);
  assert.equal(host, 'db.managed.invalid');
  assert.equal(port, 5432);
  assert.equal(users.runtime.user, 'pilot_runtime');
  assert.equal(ssl.rejectUnauthorized, true);
  const certificate = { subjectaltname: 'DNS:db.managed.invalid' };
  assert.equal(ssl.checkServerIdentity('irrelevant.invalid', certificate), undefined);
  const other = { subjectaltname: 'DNS:other.invalid' };
  assert.equal(
    ssl.checkServerIdentity('other.invalid', other).code,
    'ERR_TLS_CERT_ALTNAME_INVALID',
  );
});

test('plaintext requires an explicit loopback test and credentials cannot alias another role', async () => {
  const env = { ...settings(), PA_MANAGED_PG_TLS: 'loopback-test' };
  await assert.rejects(readManagedPilotSettings(env), {
    code: 'MANAGED_PILOT_INVALID_CONFIGURATION',
  });
  const local = { ...env, PA_MANAGED_PG_HOST: '127.0.0.1' };
  assert.equal((await readManagedPilotSettings(local)).ssl, false);
  for (const invalid of [
    { ...local, PA_MANAGED_PG_TLS: 'disable' },
    { ...local, PA_MANAGED_PG_WORKER_ROLE: 'pilot_worker' },
    { ...local, PA_MANAGED_PG_WORKER_PASSWORD: 'test-worker-only' },
    {
      ...local,
      PA_MANAGED_PG_WORKER_ROLE: local.PA_MANAGED_PG_RUNTIME_ROLE,
      PA_MANAGED_PG_WORKER_PASSWORD: 'test-worker-only',
    },
    { ...local, PA_MANAGED_PG_ISSUER_ROLE: local.PA_MANAGED_PG_MIGRATOR_ROLE },
    { ...local, PA_MANAGED_PG_RUNTIME_PASSWORD: '' },
    { ...local, PA_MANAGED_PG_SCHEMA: 'public' },
    { ...local, PA_MANAGED_PG_PORT: '5432junk' },
    { ...settings(), PA_MANAGED_PG_HOST: '/tmp/pg' },
  ]) {
    await assert.rejects(readManagedPilotSettings(invalid), {
      code: 'MANAGED_PILOT_INVALID_CONFIGURATION',
    });
  }
});

test('the command rejects positional targets before connecting and redacts its errors', () => {
  const script = fileURLToPath(new URL('./managed-pilot-postgres.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [script, 'postgresql://secret.invalid/data'], {
    env: settings(),
    encoding: 'utf8',
  });
  assert.equal(child.status, 1);
  assert.equal(child.stdout, '');
  assert.deepEqual(JSON.parse(child.stderr), {
    status: 'failed',
    stage: 'configuration',
    code: 'MANAGED_PILOT_INVALID_CONFIGURATION',
  });
});
