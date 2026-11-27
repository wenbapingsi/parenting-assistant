import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { runAccountClaim } from './account-claim.mjs';
import { readManagedPilotIssuerSettings } from './managed-pilot-postgres.mjs';

const household = '00000000-0000-7000-8000-000000000041';
const member = '00000000-0000-7000-8000-000000000042';
const env = {
  PA_MANAGED_PG_HOST: '127.0.0.1',
  PA_MANAGED_PG_PORT: '5432',
  PA_MANAGED_PG_DATABASE: 'pilot',
  PA_MANAGED_PG_SCHEMA: 'pilot_schema',
  PA_MANAGED_PG_ISSUER_ROLE: 'pilot_issuer',
  PA_MANAGED_PG_ISSUER_PASSWORD: 'only-test-issuer',
  PA_MANAGED_PG_TLS: 'loopback-test',
};
const expiry = new Date('2030-01-01T00:15:00.000Z');

function fakeDatabase(mode) {
  const calls = [];
  const client = {
    on() {},
    async connect() {},
    async end() {},
    async query(sql, values) {
      calls.push([sql, values]);
      if (sql.includes('current_database')) return { rows: [{ ok: mode !== 'wrong-role' }] };
      if (sql.includes('pa_local_pilot_manage_account_claim')) {
        if (mode === 'ineligible') throw new Error('internal-sensitive-canary');
        return { rows: [{ expiry: values[2] === 'issue' ? expiry : null }] };
      }
      if (sql === 'COMMIT' && mode === 'lost-response')
        throw new Error('internal-sensitive-canary');
      return { rows: [] };
    },
  };
  return { calls, connect: () => client };
}

async function directory(t) {
  const path = await mkdtemp(join(await realpath(tmpdir()), 'pa-account-claim-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('issuance uses only the dedicated login and binds a private file to its SHA-256 digest', async (t) => {
  const output = join(await directory(t), 'code');
  const db = fakeDatabase();
  const result = await runAccountClaim(['issue', household, member, output], env, db.connect);
  const code = await readFile(output, 'ascii');
  assert.match(code, /^[A-Za-z0-9_-]{43}\n$/u);
  assert.equal((await lstat(output)).mode & 0o777, 0o600);
  assert.deepEqual(result, { status: 'issued', expiresAt: expiry.toISOString() });
  const [sql, values] = db.calls.find(([query]) =>
    query.includes('pa_local_pilot_manage_account_claim'),
  );
  assert.match(sql, /"pilot_schema"\.pa_local_pilot_manage_account_claim/u);
  assert.deepEqual(values, [
    household,
    member,
    'issue',
    createHash('sha256').update(code.trimEnd(), 'ascii').digest(),
  ]);
  assert.deepEqual(
    db.calls.slice(-3).map(([query]) => (query === sql ? 'issue' : query)),
    ['BEGIN', 'issue', 'COMMIT'],
  );
  assert.deepEqual(Object.keys((await readManagedPilotIssuerSettings(env)).users), ['issuer']);
  await assert.rejects(
    readManagedPilotIssuerSettings({ ...env, PA_MANAGED_PG_HOST: 'remote.invalid' }),
  );
});

test('an occupied path, symlink, repository or nonprivate directory never replaces another delivery or signs', async (t) => {
  const parent = await directory(t);
  const occupied = join(parent, 'occupied');
  await writeFile(occupied, 'prior-private-file');
  const link = join(parent, 'redirect');
  await symlink(occupied, link);
  const publicDir = join(parent, 'not-private');
  await mkdir(publicDir);
  await chmod(publicDir, 0o755);
  const repository = join(parent, 'repository');
  await mkdir(repository, { mode: 0o700 });
  await writeFile(join(repository, '.git'), 'gitdir: synthetic');
  for (const path of [occupied, link, join(publicDir, 'code'), join(repository, 'code')]) {
    const db = fakeDatabase();
    await assert.rejects(runAccountClaim(['issue', household, member, path], env, db.connect));
    assert.ok(!db.calls.some(([sql]) => sql.includes('pa_local_pilot_manage_account_claim')));
  }
  assert.equal(await readFile(occupied, 'ascii'), 'prior-private-file');
});

test('a failed file stat closes the handle and removes only the original delivery file', async (t) => {
  const parent = await directory(t);
  const probe = await open(join(parent, 'probe'), 'wx', 0o600);
  const prototype = Object.getPrototypeOf(probe);
  const originalStat = prototype.stat;
  await probe.close();
  for (const replaced of [false, true]) {
    const output = join(parent, 'candidate');
    let handle;
    const failure = t.mock.method(prototype, 'stat', async function (...args) {
      if (handle) return originalStat.apply(this, args);
      handle = this;
      if (replaced) {
        await unlink(output);
        await writeFile(output, 'replacement', { flag: 'wx', mode: 0o600 });
      }
      throw new Error('injected stat failure');
    });
    const db = fakeDatabase();
    try {
      await assert.rejects(
        runAccountClaim(['issue', household, member, output], env, db.connect),
        /交付文件/u,
      );
      assert.equal(handle.fd, -1);
      assert.ok(!db.calls.some(([sql]) => sql === 'BEGIN'));
      if (replaced) assert.equal(await readFile(output, 'ascii'), 'replacement');
      else await assert.rejects(lstat(output), { code: 'ENOENT' });
    } finally {
      failure.mock.restore();
    }
  }
});

test('confirmed failures discard the local code; uncertain commits retain the private file for reconciliation', async (t) => {
  const output = join(await directory(t), 'code');
  for (const mode of ['wrong-role', 'ineligible']) {
    const db = fakeDatabase(mode);
    await assert.rejects(
      runAccountClaim(['issue', household, member, output], env, db.connect),
      /操作未完成/u,
    );
    await assert.rejects(lstat(output), { code: 'ENOENT' });
    if (mode === 'ineligible') assert.equal(db.calls.at(-1)[0], 'ROLLBACK');
  }
  const db = fakeDatabase('lost-response');
  await assert.rejects(
    runAccountClaim(['issue', household, member, output], env, db.connect),
    /暂缓交付/u,
  );
  assert.equal(db.calls.at(-1)[0], 'COMMIT');
  assert.equal((await lstat(output)).mode & 0o777, 0o600);
});

test('revocation accepts only member coordinates and sends a null digest', async () => {
  const db = fakeDatabase();
  const { status } = await runAccountClaim(['revoke', household, member], env, db.connect);
  assert.equal(status, 'revoked');
  assert.deepEqual(db.calls.at(-2)[1], [household, member, 'revoke', null]);
  const script = fileURLToPath(new URL('./account-claim.mjs', import.meta.url));
  const result = spawnSync(
    process.execPath,
    [script, 'revoke', household, member, 'sensitive-input-canary'],
    { encoding: 'utf8', env },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stderr, /sensitive-input-canary|only-test-issuer/u);
});
