import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import { Client, Pool } from 'pg';
import {
  verifyAccountUpgrade,
  rewindAccountFixture,
  verifyRevocationPreservesBindings,
} from './ci-managed-pilot-account-bindings.mjs';
import { verifyReportReviewUpgrade } from './ci-report-review-upgrade.mjs';
import { verifyBackgroundUpgrade } from './ci-background-upgrade.mjs';
import { verifyPrivateReview } from './ci-managed-pilot-private-review.mjs';
import { verifyWebAccountRecovery } from './ci-managed-pilot-web-recovery.mjs';
import { verifyWebDeployment } from './ci-managed-pilot-web-deployment.mjs';
import { verifyWebRateLimit } from './ci-web-rate-limit.mjs';
import { verifySameHostRedeployment } from './ci-managed-pilot-redeployment.mjs';
import { verifyWebPasskeys } from './ci-managed-pilot-web-passkeys.mjs';
import { verifyAccountClaims } from './ci-managed-pilot-account-claims.mjs';
import { verifyMemberGovernance } from './ci-managed-pilot-member-governance.mjs';
import { verifyGrowthUpgrade } from './ci-managed-pilot-growth-records.mjs';
import { verifyKnowledgeCatalog } from './ci-managed-pilot-knowledge-catalog.mjs';
import { verifyReportObjectWrites } from './ci-managed-pilot-report-object-writes.mjs';
import { verifyReportUpgrade } from './ci-managed-pilot-report-upgrade.mjs';

const port = process.env.PA_J1_PG_PORT;
assert.match(port ?? '', /^[1-9][0-9]{0,4}$/u);
assert.ok(Number(port) <= 65535);
const database = 'j1h_pilot';
const latestVersion = 36;
const schema = 'j1h_schema';
const roles = {
  MIGRATOR: 'j1h_migrator',
  RUNTIME: 'j1h_runtime',
  ISSUER: 'j1h_issuer',
  MAINTENANCE: 'j1h_maintenance',
};
const cli = fileURLToPath(new URL('./managed-pilot-postgres.mjs', import.meta.url));

function connectionOptions(role, target = database) {
  return {
    host: '127.0.0.1',
    port: Number(port),
    user: role,
    password: role + '-ci-only',
    database: target,
    ssl: false,
    options: '-c search_path=' + schema,
  };
}

const client = (role, target) => new Client(connectionOptions(role, target));

function runCli({
  target = database,
  logins = roles,
  preflight = false,
  rejection,
  rejectionStage = 'preflight',
} = {}) {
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
      stage: rejectionStage,
      code: rejection,
    });
    return;
  }
  assert.equal(child.status, 0, 'Expected successful CLI; diagnostics: ' + child.stderr);
  return JSON.parse(child.stdout);
}

function migrateFrom(previousVersion) {
  assert.deepEqual(runCli(), {
    status: 'ok',
    mode: 'migrate',
    applied: latestVersion - previousVersion,
    committed: latestVersion,
  });
}

const ledgerExists = async (connection) => {
  const { rows } = await connection.query(
    "SELECT pg_catalog.to_regclass('j1h_schema.schema_migrations') IS NOT NULL AS present",
  );
  return rows[0].present;
};
const active = {
  household: '00000000-0000-7000-8000-000000000001',
  husband: '00000000-0000-7000-8000-000000000011',
  wife: '00000000-0000-7000-8000-000000000012',
};
const stopped = {
  household: '00000000-0000-7000-8000-000000000002',
  husband: '00000000-0000-7000-8000-000000000021',
  wife: '00000000-0000-7000-8000-000000000022',
};
const stopRequest = '00000000-0000-7000-8000-000000000030';
const owner = client(roles.MIGRATOR);
await owner.connect();
try {
  assert.equal(await ledgerExists(owner), false);
  assert.deepEqual(runCli({ preflight: true }), { status: 'ok', mode: 'preflight' });
  assert.equal(await ledgerExists(owner), false);

  const jobsTarget = 'j1h_jobs';
  const workerHandoff = { target: jobsTarget, logins: { ...roles, WORKER: 'j1h_worker' } };
  assert.equal(runCli({ target: jobsTarget }).applied, latestVersion);
  const jobsOwner = client(roles.MIGRATOR, jobsTarget);
  await jobsOwner.connect();
  try {
    await jobsOwner.query('GRANT CONNECT ON DATABASE j1h_jobs TO j1h_worker');
    assert.equal(runCli(workerHandoff).applied, 0);
    await jobsOwner.query('GRANT SELECT ON local_pilot_jobs TO j1h_worker');
    runCli({ ...workerHandoff, preflight: true, rejection: 'MANAGED_PILOT_ROLE_OR_ACL_INVALID' });
    await jobsOwner.query('REVOKE SELECT ON local_pilot_jobs FROM j1h_worker');
    assert.equal(runCli(workerHandoff).applied, 0);
    // A worker lease cannot open report contents or release a delivery address.
    for (const routine of [
      'pa_review_read(uuid,text)',
      'pa_push_begin(uuid,integer,uuid,uuid,integer,uuid)',
    ]) {
      await jobsOwner.query(`GRANT EXECUTE ON FUNCTION ${routine} TO j1h_worker`);
      runCli({ ...workerHandoff, preflight: true, rejection: 'MANAGED_PILOT_ROLE_OR_ACL_INVALID' });
      await jobsOwner.query(`REVOKE EXECUTE ON FUNCTION ${routine} FROM j1h_worker`);
    }
    const jobFixture = {
      owner: jobsOwner,
      pool: (role) => new Pool(connectionOptions(role, jobsTarget)),
      schema,
      roles: workerHandoff.logins,
      upgrade: () => runCli(workerHandoff),
    };
    await verifyBackgroundUpgrade(jobFixture);
    await verifyReportReviewUpgrade(jobFixture);
  } finally {
    await jobsOwner.end();
  }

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

  migrateFrom(0);
  await verifyWebDeployment({ database, schema, roles, port });
  await verifyWebRateLimit({ database, schema, roles, port, owner, upgrade: runCli });
  const ledger = 'SELECT name, checksum, applied_at FROM schema_migrations ORDER BY name';
  const first = (await owner.query(ledger)).rows;
  assert.equal(first.length, latestVersion);
  migrateFrom(latestVersion);
  assert.deepEqual((await owner.query(ledger)).rows, first);
  process.stdout.write(
    `J1: platform handoff, ${latestVersion} migrations committed; second run applied zero.\n`,
  );

  await owner.query(
    `SELECT set_config('app.local_pilot_schema', $1, false),
            set_config('app.local_pilot_runtime_role', $2, false),
            set_config('app.local_pilot_issuer_role', $3, false),
            set_config('app.local_pilot_maintenance_role', $4, false)`,
    [schema, roles.RUNTIME, roles.ISSUER, roles.MAINTENANCE],
  );
  const readPolicy = await owner.query(
    `SELECT pg_catalog.pg_get_expr(polqual,polrelid) AS predicate FROM pg_catalog.pg_policy
      WHERE polrelid = 'local_pilot_member_role_events'::regclass AND polname = 'role_events_read'`,
  );
  await owner.query('ALTER POLICY role_events_read ON local_pilot_member_role_events USING (true)');
  runCli({ preflight: true, rejection: 'MANAGED_PILOT_CATALOG_INVALID' });
  assert.deepEqual((await owner.query(ledger)).rows, first);
  await owner.query(
    `ALTER POLICY role_events_read ON local_pilot_member_role_events USING (${readPolicy.rows[0].predicate})`,
  );
  assert.deepEqual(runCli({ preflight: true }), { status: 'ok', mode: 'preflight' });
  await owner.query('GRANT SELECT ON local_pilot_accounts TO j1h_runtime');
  runCli({ preflight: true, rejection: 'MANAGED_PILOT_CATALOG_INVALID' });
  await owner.query('REVOKE SELECT ON local_pilot_accounts FROM j1h_runtime');
  assert.deepEqual(runCli({ preflight: true }), { status: 'ok', mode: 'preflight' });
  await owner.query('GRANT SELECT ON local_pilot_report_blob_sources TO j1h_runtime');
  runCli({ preflight: true, rejection: 'MANAGED_PILOT_CATALOG_INVALID' });
  await owner.query('REVOKE SELECT ON local_pilot_report_blob_sources FROM j1h_runtime');
  assert.deepEqual(runCli({ preflight: true }), { status: 'ok', mode: 'preflight' });
  await owner.query('GRANT SELECT ON local_pilot_report_object_writes TO j1h_runtime');
  runCli({ preflight: true, rejection: 'MANAGED_PILOT_CATALOG_INVALID' });
  await owner.query('REVOKE SELECT ON local_pilot_report_object_writes FROM j1h_runtime');
  await owner.query('GRANT SELECT ON local_pilot_knowledge_versions TO j1h_runtime');
  runCli({ preflight: true, rejection: 'MANAGED_PILOT_CATALOG_INVALID' });
  await owner.query('REVOKE SELECT ON local_pilot_knowledge_versions FROM j1h_runtime');
  await owner.query('GRANT SELECT ON local_pilot_report_uploads TO j1h_runtime');
  runCli({ preflight: true, rejection: 'MANAGED_PILOT_CATALOG_INVALID' });
  await owner.query('REVOKE SELECT ON local_pilot_report_uploads FROM j1h_runtime');
  await rewindFixtureTo(owner, first, 31);
  migrateFrom(31);
  assert.deepEqual((await owner.query(ledger)).rows.slice(0, 31), first.slice(0, 31));
  await rewindFixtureTo(owner, first, 30);
  migrateFrom(30);
  assert.deepEqual((await owner.query(ledger)).rows.slice(0, 30), first.slice(0, 30));
  await rewindFixtureTo(owner, first, 29);
  migrateFrom(29);
  assert.deepEqual((await owner.query(ledger)).rows.slice(0, 29), first.slice(0, 29));
  await rewindFixtureTo(owner, first, 28);
  migrateFrom(28);
  assert.equal((await owner.query(ledger)).rows[28].checksum, first[28].checksum);
  await rewindFixtureTo(owner, first, 27);
  migrateFrom(27);
  assert.equal((await owner.query(ledger)).rows[27].checksum, first[27].checksum);
  await rewindFixtureTo(owner, first, 17);
  migrateFrom(17);
  const fromV17 = (await owner.query(ledger)).rows;
  assert.deepEqual(fromV17.slice(0, 17), first.slice(0, 17));
  assert.deepEqual(
    fromV17.map((row) => row.checksum),
    first.map((row) => row.checksum),
  );
  process.stdout.write('J1: checked V17 state resumed to the current schema.\n');

  await rewindFixtureTo(owner, fromV17, 18);
  await owner.query('INSERT INTO local_pilot_households (id) VALUES ($1), ($2)', [
    active.household,
    stopped.household,
  ]);
  const insertMember =
    'INSERT INTO local_pilot_members (household_id,id,relationship) VALUES ($1,$2,$3)';
  for (const family of [active, stopped]) {
    await owner.query(insertMember, [family.household, family.husband, 'husband']);
  }
  await owner.query(insertMember, [stopped.household, stopped.wife, 'wife']);
  // An incomplete live family cannot map to a valid authority. No partial schema or ledger entry.
  runCli({ rejection: 'MANAGED_PILOT_OPERATION_FAILED', rejectionStage: 'migrate' });
  assert.deepEqual((await owner.query(ledger)).rows, fromV17.slice(0, 18));
  assert.equal(
    (
      await owner.query(
        "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'local_pilot_members' AND column_name IN ('role','system_admin')",
        [schema],
      )
    ).rows[0].n,
    0,
  );
  await owner.query(insertMember, [active.household, active.wife, 'wife']);

  const runtime = client(roles.RUNTIME);
  await runtime.connect();
  try {
    const stopUse = () =>
      withScope(runtime, stopped.household, stopped.husband, () =>
        runtime.query(
          'SELECT result_status, result_replayed FROM pa_local_pilot_request_household_deletion($1)',
          [stopRequest],
        ),
      );
    assert.deepEqual((await stopUse()).rows, [
      { result_status: 'stop_use_committed', result_replayed: false },
    ]);
    const before = await authoritySnapshot(owner);
    assert.equal(before.members.length, 4);
    assert.deepEqual(
      before.members.map((row) => [row.status, row.version]),
      [
        ['active', 1],
        ['active', 1],
        ['revoked', 2],
        ['revoked', 2],
      ],
    );
    migrateFrom(18);
    const after = await authoritySnapshot(owner);
    assert.deepEqual(after.households, before.households);
    assert.deepEqual(
      after.members,
      before.members.map((member) => ({
        ...member,
        role: member.relationship === 'wife' ? 'primary_guardian' : 'co_guardian',
        system_admin: member.relationship === 'husband',
      })),
    );
    assert.deepEqual((await stopUse()).rows, [
      { result_status: 'stop_use_committed', result_replayed: true },
    ]);
    await checkRuntimeVisibility(runtime);
    await rewindAccountFixture(owner);
    await rewindFixtureTo(owner, fromV17, 19);
    const reportPool = new Pool(connectionOptions(roles.RUNTIME));
    try {
      await verifyReportUpgrade({
        owner,
        reportPool,
        active,
        coordinates: {
          schemaName: schema,
          runtimeRole: roles.RUNTIME,
          issuerRole: roles.ISSUER,
          maintenanceRole: roles.MAINTENANCE,
        },
        upgrade: async () => {
          migrateFrom(19);
          await rewindFixtureTo(owner, first, 28);
        },
        downgradeSourceSchema: () => revertFixtureMigration(owner, first[27].name),
      });
      process.stdout.write(
        'J1: existing V19 ASQ-3 and health reports kept their sources and support cross-guardian corrections.\n',
      );
      migrateFrom(28);
      await rewindAccountFixture(owner);
      await rewindFixtureTo(owner, fromV17, 20);
      await verifyGrowthUpgrade({
        owner,
        runtimePool: reportPool,
        active,
        coordinates: {
          schemaName: schema,
          runtimeRole: roles.RUNTIME,
          issuerRole: roles.ISSUER,
          maintenanceRole: roles.MAINTENANCE,
        },
        upgrade: () => migrateFrom(20),
      });
      process.stdout.write(
        'J1: populated V20 growth records retained authors, versions and ciphertext, with guardian and caregiver access verified.\n',
      );
      await verifyRevocationPreservesBindings(owner, '00000000-0000-7000-8000-000000000051', () =>
        verifyMemberGovernance({
          runtimePool: reportPool,
          active,
          coordinates: {
            schemaName: schema,
            runtimeRole: roles.RUNTIME,
            issuerRole: roles.ISSUER,
            maintenanceRole: roles.MAINTENANCE,
          },
        }),
      );
      process.stdout.write(
        'J1: member governance permissions, audit history and concurrent edits verified.\n',
      );
      await rewindAccountFixture(owner);
      await rewindFixtureTo(owner, fromV17, 22);
      const migrationPool = new Pool(connectionOptions(roles.MIGRATOR));
      try {
        await verifyAccountUpgrade({
          owner,
          runtime,
          runtimePool: reportPool,
          migrationPool,
          active,
          stopped,
          coordinates: {
            schemaName: schema,
            runtimeRole: roles.RUNTIME,
            issuerRole: roles.ISSUER,
            maintenanceRole: roles.MAINTENANCE,
          },
          snapshotAuthority: () => authoritySnapshot(owner),
          downgrade: (name) => revertFixtureMigration(owner, name),
          migrateFrom,
        });
      } finally {
        await migrationPool.end();
      }
      process.stdout.write(
        'J1: V22 account backfill preserved private histories, rejected unauthorized access, rejected downgrade of existing bindings, rolled back interrupted writes, and repeated without remapping accounts.\n',
      );
    } finally {
      await reportPool.end();
    }
  } finally {
    await runtime.end();
  }
  const issuerPool = new Pool(connectionOptions(roles.ISSUER));
  const consumerPool = new Pool(connectionOptions(roles.RUNTIME));
  try {
    await rewindFixtureTo(owner, first, 24);
    await verifyAccountClaims({
      owner,
      issuerPool,
      runtime: consumerPool,
      active,
      stopped,
      downgrade: () => revertFixtureMigration(owner, first[23].name),
    });
    migrateFrom(24);
    process.stdout.write('J1: V24 claim reissuance, withdrawal and downgrade verified.\n');
    await rewindFixtureTo(owner, first, 25);
    await verifyWebPasskeys({
      owner,
      issuerPool,
      runtime: consumerPool,
      active,
      stopped,
      downgrade: () => revertFixtureMigration(owner, first[24].name),
    });
    migrateFrom(25);
    process.stdout.write(
      'J1: V25 first enrollment, counters, per-device session rotation, household stop and downgrade verified.\n',
    );
    await rewindFixtureTo(owner, first, 26);
    await verifyPrivateReview({
      owner,
      runtimePool: consumerPool,
      coordinates: {
        schemaName: schema,
        runtimeRole: roles.RUNTIME,
        issuerRole: roles.ISSUER,
        maintenanceRole: roles.MAINTENANCE,
      },
      downgrade: () => revertFixtureMigration(owner, first[25].name),
    });
    process.stdout.write(
      'J1: V26 scoped human review, audit, revocation and pagination verified.\n',
    );
    migrateFrom(26);
    await rewindFixtureTo(owner, first, 27);
    await verifyWebAccountRecovery({
      owner,
      issuerPool,
      runtime: consumerPool,
      downgrade: () => revertFixtureMigration(owner, first[26].name),
    });
    migrateFrom(27);
    process.stdout.write('J1: V27 account recovery, session revocation and retry verified.\n');
  } finally {
    await Promise.all([issuerPool.end(), consumerPool.end()]);
  }
  const recovered = (await owner.query(ledger)).rows;
  assert.deepEqual(recovered.slice(0, 18), fromV17.slice(0, 18));
  assert.equal(recovered[18].checksum, first[18].checksum);
  process.stdout.write(
    'J1: populated V18, including stopped members, migrated without changing prior state.\n',
  );

  const objectDatabase = 'j1h_objects';
  assert.deepEqual(runCli({ target: objectDatabase }), {
    status: 'ok',
    mode: 'migrate',
    applied: latestVersion,
    committed: latestVersion,
  });
  const journalPool = new Pool(connectionOptions(roles.MIGRATOR, objectDatabase));
  const objectRuntime = new Pool(connectionOptions(roles.RUNTIME, objectDatabase));
  const maintenance = new Pool(connectionOptions(roles.MAINTENANCE, objectDatabase));
  try {
    await verifyReportObjectWrites({
      journalPool,
      runtimePool: objectRuntime,
      maintenance,
      downgrade: async (targetVersion = 28) => {
        const conn = await journalPool.connect();
        try {
          await conn.query(
            "SELECT set_config('app.local_pilot_schema',$1,false), set_config('app.local_pilot_runtime_role',$2,false), set_config('app.local_pilot_issuer_role',$3,false), set_config('app.local_pilot_maintenance_role',$4,false)",
            [schema, roles.RUNTIME, roles.ISSUER, roles.MAINTENANCE],
          );
          await conn.query('BEGIN');
          for (const { name } of first.slice(targetVersion).reverse())
            await revertFixtureMigration(conn, name, true);
          await conn.query('COMMIT');
        } finally {
          await conn.query('ROLLBACK');
          conn.release();
        }
      },
      upgradeFrom: (previousVersion = 28) =>
        assert.deepEqual(runCli({ target: objectDatabase }), {
          status: 'ok',
          mode: 'migrate',
          applied: latestVersion - previousVersion,
          committed: latestVersion,
        }),
      coordinates: {
        schemaName: schema,
        runtimeRole: roles.RUNTIME,
        issuerRole: roles.ISSUER,
        maintenanceRole: roles.MAINTENANCE,
      },
    });
  } finally {
    await Promise.all([journalPool.end(), objectRuntime.end(), maintenance.end()]);
  }

  const knowledgeDb = 'j1h_knowledge';
  assert.deepEqual(runCli({ target: knowledgeDb }), {
    status: 'ok',
    mode: 'migrate',
    applied: latestVersion,
    committed: latestVersion,
  });
  await verifyKnowledgeCatalog({
    owner: client(roles.MIGRATOR, knowledgeDb),
    peer: client(roles.MIGRATOR, knowledgeDb),
    schema,
    roles,
    port: Number(port),
    database: knowledgeDb,
  });

  const replacementDb = 'j1h_redeploy',
    emptyDatabase = 'j1h_redeploy_empty';
  for (const target of [replacementDb, emptyDatabase]) {
    assert.deepEqual(runCli({ target }), {
      status: 'ok',
      mode: 'migrate',
      applied: latestVersion,
      committed: latestVersion,
    });
  }
  await verifySameHostRedeployment({
    schema,
    roles,
    port: Number(port),
    database: replacementDb,
    emptyDatabase,
  });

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

// Only on the disposable CI database, reconstruct the exact catalog and matching ledger prefix.
async function rewindFixtureTo(migrator, currentLedger, targetVersion) {
  for (const { name } of currentLedger.slice(targetVersion).reverse()) {
    await revertFixtureMigration(migrator, name);
  }
}

async function revertFixtureMigration(migrator, name, inTransaction = false) {
  assert.match(
    name,
    /^00(?:18|19|20|21|22|23|24|25|26|27|28|29|30|31|32|33|34|35|36)_[a-z_]+\.up\.sql$/u,
  );
  const file = name.replace('.up.sql', '.down.sql');
  const down = await readFile(
    new URL('../packages/db/pilot-migrations/' + file, import.meta.url),
    'utf8',
  );
  await migrator.query(
    inTransaction ? down.replace(/^BEGIN;/u, '').replace(/COMMIT;\s*$/u, '') : down,
  );
  assert.equal(
    (await migrator.query('DELETE FROM schema_migrations WHERE name = $1', [name])).rowCount,
    1,
  );
}

async function withScope(runtime, householdId, memberId, operation) {
  await runtime.query('BEGIN');
  try {
    await runtime.query(
      "SELECT set_config('app.household_id', $1, true), set_config('app.member_id', $2, true)",
      [householdId, memberId],
    );
    const result = await operation();
    await runtime.query('COMMIT');
    return result;
  } catch (error) {
    await runtime.query('ROLLBACK');
    throw error;
  }
}

// Compare all pre-existing columns, including historical timestamps invisible to runtime after stop-use.
async function authoritySnapshot(migrator) {
  await migrator.query('BEGIN');
  try {
    await migrator.query(
      'LOCK TABLE local_pilot_households, local_pilot_members IN ACCESS EXCLUSIVE MODE',
    );
    await migrator.query('ALTER TABLE local_pilot_households NO FORCE ROW LEVEL SECURITY');
    await migrator.query('ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY');
    const households = (
      await migrator.query('SELECT to_jsonb(h) AS row FROM local_pilot_households h ORDER BY h.id')
    ).rows.map((entry) => entry.row);
    const members = (
      await migrator.query('SELECT to_jsonb(m) AS row FROM local_pilot_members m ORDER BY m.id')
    ).rows.map((entry) => entry.row);
    return { households, members };
  } finally {
    await migrator.query('ROLLBACK');
  }
}

async function checkRuntimeVisibility(runtime) {
  const membersQuery = 'SELECT id, role, system_admin FROM local_pilot_members ORDER BY id';
  assert.deepEqual((await runtime.query(membersQuery)).rows, []);
  for (const [member, role, admin] of [
    [active.husband, 'co_guardian', true],
    [active.wife, 'primary_guardian', false],
  ]) {
    const result = await withScope(runtime, active.household, member, () =>
      runtime.query(membersQuery),
    );
    assert.deepEqual(result.rows, [{ id: member, role, system_admin: admin }]);
  }
  for (const [household, member] of [
    [stopped.household, stopped.husband],
    [stopped.household, active.wife],
  ]) {
    assert.deepEqual(
      (await withScope(runtime, household, member, () => runtime.query(membersQuery))).rows,
      [],
    );
  }
  for (const [member, statement] of [
    [active.husband, "UPDATE local_pilot_members SET role = 'primary_guardian' WHERE id = $1"],
    [active.wife, 'UPDATE local_pilot_members SET system_admin = true WHERE id = $1'],
  ]) {
    await assert.rejects(
      withScope(runtime, active.household, member, () => runtime.query(statement, [member])),
      { code: '42501' },
    );
  }
  await assert.rejects(runtime.query('SELECT checksum FROM schema_migrations'), { code: '42501' });
  process.stdout.write(
    'J1: runtime RLS restricted each scope, refused role or admin writes, and denied ledger access.\n',
  );
}
