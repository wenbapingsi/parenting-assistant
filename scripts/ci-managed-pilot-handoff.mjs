import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import { Client } from 'pg';

const port = process.env.PA_J1_PG_PORT;
assert.match(port ?? '', /^[1-9][0-9]{0,4}$/u);
assert.ok(Number(port) <= 65535);
const database = 'j1h_pilot';
const schema = 'j1h_schema';
const roles = {
  MIGRATOR: 'j1h_migrator',
  RUNTIME: 'j1h_runtime',
  ISSUER: 'j1h_issuer',
  MAINTENANCE: 'j1h_maintenance',
};
const cli = fileURLToPath(new URL('./managed-pilot-postgres.mjs', import.meta.url));

function client(role, target = database) {
  return new Client({
    host: '127.0.0.1',
    port: Number(port),
    user: role,
    password: role + '-ci-only',
    database: target,
    ssl: false,
    options: '-c search_path=' + schema,
  });
}

function runCli({ target = database, logins = roles, preflight = false, rejection } = {}) {
  const env = {
    PA_MANAGED_PG_HOST: '127.0.0.1',
    PA_MANAGED_PG_PORT: port,
    PA_MANAGED_PG_DATABASE: target,
    PA_MANAGED_PG_SCHEMA: schema,
    PA_MANAGED_PG_TLS: 'loopback-test',
  };
  for (const [kind, login] of Object.entries(logins)) {
    env[`PA_MANAGED_PG_${kind}_ROLE`] = login;
    env[`PA_MANAGED_PG_${kind}_PASSWORD`] = login + '-ci-only';
  }

  // Do not forward the workflow's environment or any platform credentials.
  const child = spawnSync(process.execPath, [cli, ...(preflight ? ['--preflight'] : [])], {
    env,
    encoding: 'utf8',
    timeout: 90_000,
  });
  if (child.error) throw child.error;
  for (const login of Object.values(logins)) {
    assert.ok(!(child.stdout + child.stderr).includes(login + '-ci-only'), 'credential in output');
  }
  if (rejection) {
    assert.equal(child.status, 1);
    assert.equal(child.stdout, '');
    assert.deepEqual(JSON.parse(child.stderr), {
      status: 'failed',
      stage: 'preflight',
      code: rejection,
    });
    return;
  }
  assert.equal(child.status, 0, 'Expected successful CLI; diagnostics: ' + child.stderr);
  return JSON.parse(child.stdout);
}

const ledgerExists = async (connection) => {
  const { rows } = await connection.query(
    "SELECT pg_catalog.to_regclass('j1h_schema.schema_migrations') IS NOT NULL AS present",
  );
  return rows[0].present;
};
const owner = client(roles.MIGRATOR);
await owner.connect();
try {
  assert.equal(await ledgerExists(owner), false);
  assert.deepEqual(runCli({ preflight: true }), { status: 'ok', mode: 'preflight' });
  assert.equal(await ledgerExists(owner), false);

  const wrong = 'j1h_wrong_owner';
  runCli({ target: wrong, rejection: 'MANAGED_PILOT_OWNER_OR_MEMBERSHIP_INVALID' });
  const wrongOwner = client(roles.MIGRATOR, wrong);
  await wrongOwner.connect();
  try {
    assert.equal(await ledgerExists(wrongOwner), false);
  } finally {
    await wrongOwner.end();
  }
  for (const [kind, linked] of [
    ['RUNTIME', 'j1h_linked_runtime'],
    ['ISSUER', 'j1h_linked_issuer'],
  ]) {
    // Substitute only one role, with its own valid CONNECT privilege.
    await owner.query(`REVOKE CONNECT ON DATABASE j1h_pilot FROM ${roles[kind]}`);
    await owner.query(`GRANT CONNECT ON DATABASE j1h_pilot TO ${linked}`);
    runCli({
      logins: { ...roles, [kind]: linked },
      rejection: 'MANAGED_PILOT_OWNER_OR_MEMBERSHIP_INVALID',
    });
    assert.equal(await ledgerExists(owner), false);
    await owner.query(`REVOKE CONNECT ON DATABASE j1h_pilot FROM ${linked}`);
    await owner.query(`GRANT CONNECT ON DATABASE j1h_pilot TO ${roles[kind]}`);
  }
  await owner.query('GRANT TEMPORARY ON DATABASE j1h_pilot TO PUBLIC');
  runCli({ rejection: 'MANAGED_PILOT_ROLE_OR_ACL_INVALID' });
  assert.equal(await ledgerExists(owner), false);
  await owner.query('REVOKE TEMPORARY ON DATABASE j1h_pilot FROM PUBLIC');
  // Even a schema grant to an unrelated login must not be silently accepted.
  await owner.query('GRANT USAGE ON SCHEMA public TO j1h_group');
  runCli({ rejection: 'MANAGED_PILOT_ROLE_OR_ACL_INVALID' });
  assert.equal(await ledgerExists(owner), false);
  await owner.query('REVOKE USAGE ON SCHEMA public FROM j1h_group');
  await owner.query('ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO j1h_group');
  runCli({ rejection: 'MANAGED_PILOT_ROLE_OR_ACL_INVALID' });
  assert.equal(await ledgerExists(owner), false);
  await owner.query('ALTER DEFAULT PRIVILEGES REVOKE SELECT ON TABLES FROM j1h_group');
  await owner.query('CREATE TABLE j1h_schema.unexpected (id integer)');
  runCli({ rejection: 'MANAGED_PILOT_CATALOG_INVALID' });
  assert.equal(await ledgerExists(owner), false);
  await owner.query('DROP TABLE j1h_schema.unexpected');
  process.stdout.write(
    'J1: wrong owner, both membership directions, database/schema ACLs and unknown object rejected before the ledger.\n',
  );

  assert.deepEqual(runCli(), { status: 'ok', mode: 'migrate', applied: 18, committed: 18 });
  const ledger = 'SELECT name, checksum, applied_at FROM schema_migrations ORDER BY name';
  const first = (await owner.query(ledger)).rows;
  assert.equal(first.length, 18);
  assert.deepEqual(runCli(), { status: 'ok', mode: 'migrate', applied: 0, committed: 18 });
  assert.deepEqual((await owner.query(ledger)).rows, first);
  process.stdout.write('J1: platform handoff, 18 migrations committed; second run applied zero.\n');

  // Recreate the recognized V17 catalog and ledger using the existing V18 down migration.
  await owner.query("SELECT set_config('app.local_pilot_schema', $1, false)", [schema]);
  const down = await readFile(
    new URL(
      '../packages/db/pilot-migrations/0018_local_pilot_review_work_items.down.sql',
      import.meta.url,
    ),
    'utf8',
  );
  await owner.query(down);
  assert.equal(
    (await owner.query('DELETE FROM schema_migrations WHERE name = $1', [first[17].name])).rowCount,
    1,
  );
  assert.deepEqual(runCli(), { status: 'ok', mode: 'migrate', applied: 1, committed: 18 });
  const recovered = (await owner.query(ledger)).rows;
  assert.deepEqual(recovered.slice(0, 17), first.slice(0, 17));
  assert.equal(recovered[17].checksum, first[17].checksum);
  process.stdout.write('J1: checked V17 state resumed with one migration.\n');

  await checkRuntimeVisibility(owner);
  const invalid = '0'.repeat(64);
  await owner.query('UPDATE schema_migrations SET checksum = $1 WHERE name = $2', [
    invalid,
    first[0].name,
  ]);
  runCli({ rejection: 'MANAGED_PILOT_LEDGER_INVALID' });
  const drifted = (await owner.query(ledger)).rows;
  assert.deepEqual(drifted, [{ ...recovered[0], checksum: invalid }, ...recovered.slice(1)]);
  process.stdout.write('J1: checksum drift refused and ledger preserved.\n');
} finally {
  await owner.end();
}

async function checkRuntimeVisibility(migrator) {
  const households = [
    '00000000-0000-7000-8000-000000000001',
    '00000000-0000-7000-8000-000000000002',
  ];
  const members = ['00000000-0000-7000-8000-000000000011', '00000000-0000-7000-8000-000000000012'];
  await migrator.query('INSERT INTO local_pilot_households (id) VALUES ($1), ($2)', households);
  await migrator.query(
    "INSERT INTO local_pilot_members (id, household_id, relationship) VALUES ($1, $2, 'husband'), ($3, $4, 'wife')",
    [members[0], households[0], members[1], households[1]],
  );

  const runtime = client(roles.RUNTIME);
  await runtime.connect();
  try {
    const membersQuery = 'SELECT id FROM local_pilot_members ORDER BY id';
    assert.deepEqual((await runtime.query(membersQuery)).rows, []);
    for (const [index, member] of members.entries()) {
      await runtime.query('BEGIN');
      await runtime.query(
        "SELECT set_config('app.household_id', $1, true), set_config('app.member_id', $2, true)",
        [households[index], member],
      );
      assert.deepEqual((await runtime.query(membersQuery)).rows, [{ id: member }]);
      await runtime.query('ROLLBACK');
    }
    await assert.rejects(runtime.query('SELECT checksum FROM schema_migrations'), {
      code: '42501',
    });
    process.stdout.write(
      'J1: runtime RLS restricted each scoped session to its own records and denied ledger access.\n',
    );
  } finally {
    await runtime.end();
  }
}
