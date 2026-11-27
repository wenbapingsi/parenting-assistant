import assert from 'node:assert/strict';

import {
  applyLocalPilotSqlMigrations,
  assertManagedPilotMigrationPreflight,
  LocalPilotMigrationError,
  ManagedPilotPreflightError,
} from '@parenting-assistant/db';
import { Pool } from 'pg';

const coordinates = {
  schemaName: 'j1_pilot_schema',
  runtimeRole: 'j1_runtime',
  issuerRole: 'j1_issuer',
  maintenanceRole: 'j1_maintenance',
};
const migratorRole = 'j1_migrator';
const roles = [
  migratorRole,
  coordinates.runtimeRole,
  coordinates.issuerRole,
  coordinates.maintenanceRole,
];
const password = 'j1-synthetic-only';
const createDatabase = 'CREATE DATABASE j1_pilot OWNER j1_migrator TEMPLATE template0';
const port = Number(process.env.PA_J1_PG_PORT);
let stage = 'validate CI port';
let bootstrap;
let migrator;

try {
  assert.match(process.env.PA_J1_PG_PORT ?? '', /^[1-9][0-9]{0,4}$/u);
  assert.ok(port <= 65535);
  bootstrap = connectAs('j1_bootstrap', 'postgres');
  stage = 'attest managed bootstrap login';
  const identity = await bootstrap.query(`
    SELECT current_user = 'j1_bootstrap' AND current_user = session_user
      AND current_database() = 'postgres' AND current_setting('role') = 'none'
      AND current_setting('server_version_num')::int / 10000 = 17
      AND rolcanlogin AND rolcreaterole AND rolcreatedb AND NOT rolsuper
      AND NOT rolbypassrls AND NOT rolreplication AND NOT rolinherit
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_parameter_acl
                      WHERE has_parameter_privilege(current_user, parname, 'ALTER SYSTEM')) AS ok
    FROM pg_catalog.pg_roles WHERE rolname = current_user`);
  assert.equal(identity.rows[0]?.ok, true);
  process.stdout.write(
    'J1 bootstrap: direct PG17 login, CREATEROLE and CREATEDB, no SUPERUSER, BYPASSRLS or ALTER SYSTEM.\n',
  );

  stage = 'create four application login roles';
  for (const role of roles) {
    await bootstrap.query(`CREATE ROLE ${role} WITH LOGIN PASSWORD '${password}'
      NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`);
  }
  stage = 'create dedicated database with migrator ownership';
  await assert.rejects(bootstrap.query(createDatabase), { code: '42501' });
  process.stdout.write('J1 counterexample: CREATE DATABASE ... OWNER denied (42501).\n');

  // Isolate the later checks while preserving the four automatic ADMIN grants.
  stage = 'prepare diagnostic database with temporary SET membership';
  await bootstrap.query('GRANT j1_migrator TO j1_bootstrap WITH SET TRUE');
  try {
    await bootstrap.query(createDatabase);
  } finally {
    await bootstrap.query('REVOKE j1_migrator FROM j1_bootstrap GRANTED BY j1_bootstrap');
  }

  // The local installer applies the database ACL as the bootstrap login.
  // PostgreSQL can warn without raising an error when a grant has no effect.
  stage = 'configure database privileges as the bootstrap login';
  const revokePublic = 'REVOKE CONNECT, TEMPORARY ON DATABASE j1_pilot FROM PUBLIC';
  const grantConnect = `GRANT CONNECT ON DATABASE j1_pilot TO ${roles.join(', ')}`;
  try {
    await bootstrap.query(revokePublic);
    await bootstrap.query(grantConnect);
  } catch (error) {
    if (error.code !== '42501') throw error;
  }
  const permissions = await bootstrap.query(`
    SELECT EXISTS (
      SELECT FROM aclexplode(COALESCE(datacl, acldefault('d', datdba))) AS acl
      WHERE acl.grantee = 0 AND acl.privilege_type IN ('CONNECT', 'TEMPORARY')
    ) AS public_access FROM pg_database WHERE datname = 'j1_pilot'`);
  assert.equal(permissions.rows[0]?.public_access, true);
  process.stdout.write('J1 counterexample: bootstrap ACL did not take effect.\n');

  stage = 'inspect automatic creator memberships';
  const memberships = await bootstrap.query(
    `SELECT role.rolname FROM pg_catalog.pg_auth_members AS edge
     JOIN pg_catalog.pg_roles AS role ON role.oid = edge.roleid
     JOIN pg_catalog.pg_roles AS creator ON creator.oid = edge.member
     JOIN pg_catalog.pg_roles AS grantor ON grantor.oid = edge.grantor
     WHERE creator.rolname = current_user AND grantor.rolsuper
       AND edge.admin_option AND NOT edge.inherit_option AND NOT edge.set_option
       AND role.rolname = ANY($1::text[]) ORDER BY role.rolname`,
    [roles],
  );
  assert.deepEqual(
    memberships.rows.map((row) => row.rolname),
    [...roles].sort(),
  );
  process.stdout.write(
    'J1 role catalog: all four roles grant the creator ADMIN (INHERIT false, SET false).\n',
  );

  migrator = connectAs(migratorRole, 'j1_pilot');
  stage = 'attest direct ordinary migrator login and prepare schema';
  const owner = await migrator.query(`
    SELECT current_user = 'j1_migrator' AND current_user = session_user
      AND current_setting('role') = 'none' AND current_database() = 'j1_pilot'
      AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb
      AND NOT rolbypassrls AND NOT rolreplication AND NOT rolinherit
      AND oid = (SELECT datdba FROM pg_database WHERE datname = current_database()) AS ok
    FROM pg_catalog.pg_roles WHERE rolname = current_user`);
  assert.equal(owner.rows[0]?.ok, true);
  await migrator.query(revokePublic);
  await migrator.query(grantConnect);
  process.stdout.write('J1 migration fixture: database owner applied the required ACL.\n');
  await migrator.query('CREATE SCHEMA j1_pilot_schema AUTHORIZATION j1_migrator');
  await migrator.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');

  stage = 'reject non-isolated role memberships before the ledger';
  await assert.rejects(
    assertManagedPilotMigrationPreflight(migrator, coordinates),
    (error) =>
      error instanceof ManagedPilotPreflightError &&
      error.code === 'MANAGED_PILOT_OWNER_OR_MEMBERSHIP_INVALID',
  );
  await assert.rejects(
    applyLocalPilotSqlMigrations(migrator, coordinates),
    LocalPilotMigrationError,
  );
  const ledger = await migrator.query(
    "SELECT pg_catalog.to_regclass('j1_pilot_schema.schema_migrations') IS NULL AS absent",
  );
  assert.equal(ledger.rows[0]?.absent, true);
  process.stdout.write(
    'J1 counterexample: unsafe handoff rejected; ledger=absent; committed=0/27.\n',
  );
} catch (error) {
  const sqlstate = /^[0-9A-Z]{5}$/u.test(error.code ?? '') ? ` SQLSTATE=${error.code}` : '';
  process.stderr.write(`J1 failed at "${stage}".${sqlstate}\n`);
  process.exitCode = 1;
} finally {
  await migrator?.end();
  await bootstrap?.end();
}

function connectAs(user, database) {
  return new Pool({
    host: '127.0.0.1',
    port,
    user,
    database,
    password,
    options: '-c search_path=pg_catalog',
    ssl: false,
    max: 1,
    connectionTimeoutMillis: 5_000,
  });
}
