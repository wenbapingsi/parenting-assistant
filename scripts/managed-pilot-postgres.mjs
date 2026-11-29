import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';

const accounts = ['migrator', 'runtime', 'issuer', 'maintenance'];
const identifier = /^[a-z][a-z0-9_]{0,62}$/u;
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu;

class CommandFailure extends Error {
  constructor(stage, code) {
    super(code);
    this.stage = stage;
    this.code = code;
  }
}

function invalidConfiguration() {
  throw new CommandFailure('configuration', 'MANAGED_PILOT_INVALID_CONFIGURATION');
}

export function readManagedPilotSettings(env) {
  const includeWorker =
    env.PA_MANAGED_PG_WORKER_ROLE !== undefined || env.PA_MANAGED_PG_WORKER_PASSWORD !== undefined;
  return readSettings(env, includeWorker ? [...accounts, 'worker'] : accounts);
}

export function readManagedPilotIssuerSettings(env) {
  return readSettings(env, ['issuer']);
}

async function readSettings(env, requestedAccounts) {
  const host = env.PA_MANAGED_PG_HOST;
  const port = env.PA_MANAGED_PG_PORT;
  const database = env.PA_MANAGED_PG_DATABASE;
  const schemaName = env.PA_MANAGED_PG_SCHEMA;
  const transport = env.PA_MANAGED_PG_TLS ?? 'verify-full';
  if (
    !host ||
    (isIP(host) === 0 && (host.length > 253 || !host.split('.').every((s) => dnsLabel.test(s)))) ||
    !/^[1-9][0-9]{0,4}$/u.test(port ?? '') ||
    Number(port) > 65535 ||
    !database ||
    database.includes('\0') ||
    Buffer.byteLength(database, 'utf8') > 63 ||
    ['postgres', 'template0', 'template1'].includes(database) ||
    !identifier.test(schemaName ?? '') ||
    schemaName === 'public' ||
    schemaName === 'information_schema' ||
    schemaName.startsWith('pg_') ||
    !['verify-full', 'loopback-test'].includes(transport) ||
    (transport === 'loopback-test' && (host !== '127.0.0.1' || env.PA_MANAGED_PG_CA_FILE)) ||
    env.NODE_PG_FORCE_NATIVE ||
    env.PGREPLICATION
  )
    invalidConfiguration();

  const users = {};
  for (const account of requestedAccounts) {
    const prefix = 'PA_MANAGED_PG_' + account.toUpperCase();
    const user = env[prefix + '_ROLE'];
    const password = env[prefix + '_PASSWORD'];
    if (!identifier.test(user ?? '') || user === 'public' || user.startsWith('pg_') || !password)
      invalidConfiguration();
    users[account] = { user, password };
  }
  if (
    new Set(requestedAccounts.map((account) => users[account].user)).size !==
    requestedAccounts.length
  ) {
    invalidConfiguration();
  }

  let ssl = false;
  if (transport === 'verify-full') {
    ssl = {
      rejectUnauthorized: true,
      // pg opens the socket first. Bind verification to the configured endpoint
      // even for an IP address, for which pg deliberately does not send SNI.
      checkServerIdentity: (_servername, certificate) => checkServerIdentity(host, certificate),
    };
    if (env.PA_MANAGED_PG_CA_FILE !== undefined) {
      const ca = await readFile(env.PA_MANAGED_PG_CA_FILE, 'utf8').catch(invalidConfiguration);
      if (!ca.includes('-----BEGIN CERTIFICATE-----')) invalidConfiguration();
      ssl.ca = ca;
    }
  }
  return { host, port: Number(port), database, schemaName, users, ssl };
}

async function verifyLogin(connection, database, role, schema, requireUsage) {
  const result = await connection.query(
    `SELECT current_database() = $1 AND current_user = $2 AND session_user = $2
      AND pg_catalog.current_setting('role') = 'none'
      AND pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
      AND pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($3)
      AND (NOT $4::boolean OR pg_catalog.current_schemas(false)::text[] = ARRAY[$3]::text[]) AS ok`,
    [database, role, schema, requireUsage],
  );
  return result.rows.length === 1 && result.rows[0].ok === true;
}

async function run(args, env) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--preflight')) invalidConfiguration();
  const settings = await readManagedPilotSettings(env);
  const { host, port, database, schemaName, users, ssl } = settings;
  const { Pool } = await import('pg');
  const db = await import('@parenting-assistant/db');
  const coordinates = {
    schemaName,
    runtimeRole: users.runtime.user,
    issuerRole: users.issuer.user,
    maintenanceRole: users.maintenance.user,
  };
  const pools = {};
  let stage = 'connections';
  let connectionLost = false;
  try {
    for (const account of Object.keys(users)) {
      stage = 'authenticate-' + account;
      const pool = new Pool({
        ...users[account],
        host,
        port,
        database,
        ssl,
        sslnegotiation: 'postgres',
        options: '-c search_path=pg_catalog',
        async onConnect(client) {
          await client.query(
            "SELECT pg_catalog.set_config('search_path', pg_catalog.quote_ident($1), false)",
            [schemaName],
          );
          if (account === 'migrator' && users.worker) {
            await client.query(
              "SELECT pg_catalog.set_config('app.local_pilot_worker_role',$1,false)",
              [users.worker.user],
            );
          }
          // Recheck every replacement connection. Fresh service roles can
          // authenticate before migration 0001 grants them schema usage.
          if (!(await verifyLogin(client, database, users[account].user, schemaName, false))) {
            throw new CommandFailure('authenticate-' + account, 'MANAGED_PILOT_LOGIN_MISMATCH');
          }
        },
        application_name: 'managed-pilot-migration',
        client_encoding: 'UTF8',
        connectionTimeoutMillis: 10_000,
        max: 1,
      });
      pool.on('error', () => {
        connectionLost = true;
      });
      pools[account] = pool;
      // Authenticate all configured credentials before opening the migration transaction.
      const client = await pool.connect();
      client.release();
    }

    stage = 'preflight';
    await db.assertManagedPilotMigrationPreflight(pools.migrator, coordinates);
    if (connectionLost) throw new CommandFailure(stage, 'MANAGED_PILOT_CONNECTION_LOST');
    if (args[0] === '--preflight') return { status: 'ok', mode: 'preflight' };

    stage = 'migrate';
    const applied = await db.applyLocalPilotSqlMigrations(pools.migrator, coordinates);
    if (users.worker) {
      stage = 'handoff-worker';
      // Also supports opting in after a four-role installation. The catalog preflight
      // above attests the allowed routines and rejects stray or partial grants.
      const owner = await pools.migrator.connect();
      try {
        await owner.query('BEGIN');
        const routines = await owner.query(
          `SELECT p.oid::regprocedure::text AS signature FROM pg_catalog.pg_proc p
            JOIN pg_catalog.pg_namespace s ON s.oid=p.pronamespace
            WHERE s.nspname=$1 AND p.proname=ANY($2::text[]) ORDER BY p.proname`,
          [
            schemaName,
            [
              'pa_job_claim',
              'pa_job_recover',
              'pa_job_renew',
              'pa_job_intent',
              'pa_job_finish',
              'pa_job_fail',
              'pa_job_reconcile',
            ],
          ],
        );
        if (routines.rowCount !== 7)
          throw new CommandFailure(stage, 'MANAGED_PILOT_CATALOG_INVALID');
        await owner.query(`GRANT USAGE ON SCHEMA "${schemaName}" TO "${users.worker.user}"`);
        for (const { signature } of routines.rows) {
          await owner.query(`GRANT EXECUTE ON FUNCTION ${signature} TO "${users.worker.user}"`);
        }
        await owner.query('COMMIT');
      } catch (error) {
        await owner.query('ROLLBACK');
        throw error;
      } finally {
        owner.release();
      }
      if (!(await verifyLogin(pools.worker, database, users.worker.user, schemaName, true))) {
        throw new CommandFailure(stage, 'MANAGED_PILOT_LOGIN_MISMATCH');
      }
    }
    stage = 'verify-ledger';
    // The installed-state preflight also verifies the ledger's names, order
    // and on-disk checksums using the same contract as the migration runner.
    await db.assertManagedPilotMigrationPreflight(pools.migrator, coordinates);
    const ledger = await pools.migrator.query(
      `SELECT count(*)::integer AS committed FROM "${schemaName}".schema_migrations`,
    );
    const committed = ledger.rows[0].committed;
    if (committed !== 36) throw new CommandFailure(stage, 'MANAGED_PILOT_LEDGER_INVALID');

    stage = 'verify-runtime';
    await db.assertLocalPilotRuntimeContract(pools.runtime, coordinates);
    stage = 'verify-issuer';
    await db.assertLocalPilotIssuerContract(pools.issuer, coordinates);
    stage = 'verify-maintenance';
    const maintenance = await pools.maintenance.connect();
    try {
      if (!(await verifyLogin(maintenance, database, users.maintenance.user, schemaName, true))) {
        throw new CommandFailure(stage, 'MANAGED_PILOT_LOGIN_MISMATCH');
      }
      await db.assertLocalPilotMaintenanceCatalogContract(maintenance, coordinates);
    } finally {
      maintenance.release();
    }
    if (connectionLost) throw new CommandFailure(stage, 'MANAGED_PILOT_CONNECTION_LOST');
    return { status: 'ok', mode: 'migrate', applied: applied.length, committed };
  } catch (error) {
    if (error instanceof CommandFailure) throw error;
    if (error instanceof db.ManagedPilotPreflightError) throw new CommandFailure(stage, error.code);
    throw new CommandFailure(stage, 'MANAGED_PILOT_OPERATION_FAILED');
  } finally {
    await Promise.all(Object.values(pools).map((pool) => pool.end()));
  }
}

if (import.meta.main) {
  try {
    const result = await run(process.argv.slice(2), process.env);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    const failure =
      error instanceof CommandFailure
        ? error
        : new CommandFailure('startup', 'MANAGED_PILOT_OPERATION_FAILED');
    process.stderr.write(
      JSON.stringify({ status: 'failed', stage: failure.stage, code: failure.code }) + '\n',
    );
    process.exitCode = 1;
  }
}
