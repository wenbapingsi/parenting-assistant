import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Buffer } from 'node:buffer';
import { URL, fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client, Pool } from 'pg';
import { loadConfig } from '@parenting-assistant/config';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import { assertReportWriterCatalog } from '@parenting-assistant/db/report-object-writes';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotRuntimeContract,
} from '@parenting-assistant/db';

import {
  readBackupOrigin,
  validateBackupOrigin,
  captureDeletionCheckpoint,
  validateDeletionCheckpoint,
} from './report-deletion-checkpoint.mjs';
import { replayReportDeletions } from './report-deletion-replay.mjs';
import { verifyRestoredReportOriginals } from './report-recovery-key-check.mjs';
import {
  compareRecoveryCutoff,
  readRecoveryReportState,
  requireMatchingReportState,
} from './report-recovery-parity.mjs';

const run = promisify(execFile);
const hex = /^[a-f0-9]{64}$/u;
const uuid4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const uuid7 = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const identifier = /^[a-z][a-z_0-9]{0,62}$/u;
const format = 'pa-report-object-backup/v2';
const oldFormat = 'pa-report-object-backup/v1';
const checkpointName = 'deletion-checkpoint.json';
const dumpName = 'database.dump';
const migrations = new URL('../packages/db/pilot-migrations/', import.meta.url);
const roleKeys = ['migrator', 'runtime', 'issuer', 'maintenance'];
const bindingKeys = ['database', 'schema', 'roles', 'householdId', 'backendId', 'namespaceId'];
const createKeys = [...bindingKeys, 'pgBin', 'host', 'port', 'backupUser', 'objectRoot', 'output'];
class BackupError extends Error {}
const fail = (code) => {
  throw new BackupError(code);
};
const requireThat = (condition, code) => {
  if (!condition) fail(code);
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const canonical = (path) =>
  typeof path === 'string' && isAbsolute(path) && resolve(path) === path && path !== '/';
const schemaIdent = (name) =>
  typeof name === 'string' &&
  identifier.test(name) &&
  !name.startsWith('pg_') &&
  !['postgres', 'public', 'information_schema', 'template0', 'template1'].includes(name);

function exact(obj, keys) {
  requireThat(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).length === keys.length &&
      keys.every((k) => Object.hasOwn(obj, k)),
    'invalid-config',
  );
}
function validateBinding(c) {
  const expected = Object.hasOwn(c.roles ?? {}, 'worker') ? [...roleKeys, 'worker'] : roleKeys;
  exact(c.roles, expected);
  requireThat(
    schemaIdent(c.database) &&
      schemaIdent(c.schema) &&
      Object.values(c.roles).every(schemaIdent) &&
      new Set(Object.values(c.roles)).size === expected.length &&
      uuid7.test(c.householdId) &&
      uuid4.test(c.namespaceId) &&
      typeof c.backendId === 'string' &&
      /^[a-z][a-z0-9_-]{0,62}$/u.test(c.backendId),
    'invalid-binding',
  );
}
function overlaps(a, b) {
  const nested = (x, y) =>
    x === y ||
    (!relative(x, y).startsWith('..' + sep) &&
      relative(x, y) !== '..' &&
      !isAbsolute(relative(x, y)));
  return nested(a, b) || nested(b, a);
}
async function privateDir(path) {
  requireThat(canonical(path) && (await realpath(path)) === path, 'private-directory');
  const st = await lstat(path);
  requireThat(
    st.isDirectory() && st.uid === process.geteuid() && (st.mode & 0o7777) === 0o700,
    'private-directory',
  );
}
async function fileHandle(path) {
  requireThat(canonical(path) && (await realpath(dirname(path))) === dirname(path), 'private-file');
  const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await h.stat();
    requireThat(
      st.isFile() && st.uid === process.geteuid() && st.nlink === 1 && (st.mode & 0o7777) === 0o600,
      'private-file',
    );
    return h;
  } catch (e) {
    await h.close();
    throw e;
  }
}
async function privateBytes(path, limit) {
  const h = await fileHandle(path);
  try {
    requireThat((await h.stat()).size <= limit, 'oversize');
    const bytes = await h.readFile();
    requireThat(bytes.length <= limit, 'oversize');
    return bytes;
  } finally {
    await h.close();
  }
}
async function hashDump(path, output) {
  const h = await fileHandle(path);
  let dest;
  try {
    if (output) dest = await open(output, 'wx', 0o600);
    const digest = createHash('sha256');
    for await (const bytes of h.createReadStream({ autoClose: false })) {
      digest.update(bytes);
      if (dest) await dest.writeFile(bytes);
    }
    if (dest) await dest.sync();
    return digest.digest('hex');
  } finally {
    await dest?.close();
    await h.close();
  }
}
async function destination(path, operation) {
  requireThat(canonical(path), 'invalid-output');
  await privateDir(dirname(path));
  await mkdir(path, { mode: 0o700 }); // Exclusive reservation; never reuse an existing restore target.
  try {
    return await operation();
  } catch (e) {
    if (!(await exists(join(path, 'pgdata', 'postmaster.pid'))))
      await rm(path, { recursive: true, force: true });
    throw e;
  }
}
async function pgTool(dir, command, args, password) {
  requireThat(canonical(dir), 'postgres-bin');
  const env = {
    PATH: dir,
    LC_ALL: 'C',
    PGCONNECT_TIMEOUT: '8',
    PGSSLMODE: 'disable',
    PGPASSFILE: '/dev/null',
  };
  if (password) env.PGPASSWORD = password;
  try {
    return (await run(join(dir, command), args, { env, maxBuffer: 4 * 1024 * 1024 })).stdout;
  } catch {
    fail('postgres-' + command);
  }
}
async function version17(dir, tool) {
  requireThat(
    /\(PostgreSQL\) 17\./u.test(await pgTool(dir, tool, ['--version'])),
    'postgres-version',
  );
}
async function dbClient(c, user, database, password) {
  const db = new Client({
    host: c.host,
    port: c.port,
    user,
    password: password || 'private-socket',
    database,
    ssl: false,
    options: '-c search_path=' + c.schema,
    connectionTimeoutMillis: 8000,
  });
  await db.connect();
  return db;
}
const dbFlags = (c, user) => [
  '--no-password',
  '--host',
  c.host,
  '--port',
  String(c.port),
  '--username',
  user,
];

function coordinates(c) {
  return {
    schemaName: c.schema,
    runtimeRole: c.roles.runtime,
    issuerRole: c.roles.issuer,
    maintenanceRole: c.roles.maintenance,
  };
}
async function syncDir(path) {
  const h = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    await h.sync();
  } finally {
    await h.close();
  }
}
// Publish the completion record last. Interrupted captures and restores cannot be consumed as finished.
async function publishRecord(root, name, data) {
  const stage = join(root, '.incomplete');
  const handle = await open(stage, 'wx', 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(stage, join(root, name));
  await syncDir(root);
  await syncDir(dirname(root));
}
async function inventory(db, c, { requireKnowledgeEmpty = true, formalReportsOnly = false } = {}) {
  // Determine the catalog generation using only pg_catalog before reading any application relation.
  const {
    rows: [{ generation }],
  } = await db.query(
    "SELECT CASE WHEN pg_catalog.to_regprocedure(pg_catalog.format('%I.pa_web_rate_limit_consume(text,integer)',$1::text)) IS NOT NULL THEN 36 WHEN pg_catalog.to_regprocedure(pg_catalog.format('%I.pa_push_begin(uuid,integer,uuid,uuid,integer,uuid)',$1::text)) IS NOT NULL THEN 35 WHEN pg_catalog.to_regclass(pg_catalog.format('%I.local_pilot_push_subscriptions',$1::text)) IS NOT NULL THEN 34 WHEN pg_catalog.to_regprocedure(pg_catalog.format('%I.pa_review_read(uuid,text)',$1::text)) IS NOT NULL THEN 33 WHEN pg_catalog.to_regclass(pg_catalog.format('%I.local_pilot_report_uploads',$1::text)) IS NOT NULL THEN 32 WHEN pg_catalog.to_regclass(pg_catalog.format('%I.local_pilot_jobs',$1::text)) IS NOT NULL THEN 31 WHEN pg_catalog.to_regclass(pg_catalog.format('%I.local_pilot_knowledge_catalogs',$1::text)) IS NOT NULL THEN 30 ELSE 29 END AS generation",
    [c.schema],
  );
  await assertReportWriterCatalog(
    db,
    coordinates(c),
    {
      29: 'report-object-writes',
      30: 'knowledge-catalog',
      31: 'background-jobs',
      32: 'report-uploads',
      33: 'report-review',
      34: 'push-subscriptions',
      35: 'push-dispatch',
      36: 'web-rate-limit',
    }[generation],
  );
  const names = (await readdir(migrations)).filter((n) => n.endsWith('.up.sql')).sort();
  requireThat(names.length === 36, 'schema-version');
  const expected = await Promise.all(
    names.slice(0, generation).map(async (name) => ({
      name,
      checksum: hash(await readFile(new URL(name, migrations))),
    })),
  );
  const ledger = (await db.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
  requireThat(JSON.stringify(ledger) === JSON.stringify(expected), 'schema-version');
  if (generation >= 30 && requireKnowledgeEmpty) {
    // pg_dump includes this database, but a report archive carries only the report object namespace.
    // A catalog covers every registered version and original. Check the cleanup journal explicitly.
    const { rows } = await db.query(`SELECT NOT EXISTS(SELECT FROM local_pilot_knowledge_catalogs)
      AND NOT EXISTS(SELECT FROM local_pilot_knowledge_cleanup) AS empty`);
    requireThat(rows[0]?.empty === true, 'knowledge-storage-not-in-report-backup');
  }
  const {
    rows: [identity],
  } = await db.query(
    `SELECT current_database() AS db,current_schema() AS schema,
    current_setting('server_version_num')::int / 10000 AS major,
    pg_get_userbyid(d.datdba) AS owner,pg_get_userbyid(n.nspowner) AS schema_owner,
    (SELECT array_agg(id::text) FROM local_pilot_households) AS households,
    NOT EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public',$1))
    AND NOT EXISTS (SELECT FROM pg_depend WHERE refclassid='pg_namespace'::regclass AND refobjid='public'::regnamespace)
    AND NOT EXISTS (SELECT FROM pg_extension WHERE extname<>'plpgsql')
    AND NOT EXISTS (SELECT FROM pg_publication) AND NOT EXISTS (SELECT FROM pg_subscription WHERE subdbid=d.oid)
    AND NOT EXISTS (SELECT FROM pg_foreign_server) AND NOT EXISTS (SELECT FROM pg_event_trigger)
    AND NOT EXISTS (SELECT FROM pg_largeobject_metadata) AS dedicated
    FROM pg_database d,pg_namespace n WHERE d.datname=current_database() AND n.nspname=$1`,
    [c.schema],
  );
  requireThat(
    identity?.db === c.database &&
      identity.schema === c.schema &&
      identity.major === 17 &&
      identity.owner === c.roles.migrator &&
      identity.schema_owner === c.roles.migrator &&
      identity.dedicated &&
      identity.households?.length === 1 &&
      identity.households[0] === c.householdId,
    'database-binding',
  );
  const roles = (
    await db.query(
      `SELECT rolname FROM pg_roles WHERE rolname=ANY($1) AND rolcanlogin AND
    NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls)
    AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=pg_roles.oid OR roleid=pg_roles.oid)`,
      [Object.values(c.roles)],
    )
  ).rows;
  requireThat(roles.length === Object.keys(c.roles).length, 'database-roles');
  if (generation >= 31) {
    const { rows: grants } = await db.query(
      `SELECT pg_get_userbyid(a.grantee) AS worker FROM pg_database d
        CROSS JOIN LATERAL aclexplode(d.datacl) a WHERE d.datname=current_database()
        AND NOT pg_get_userbyid(a.grantee)=ANY($1::text[])`,
      [[c.roles.migrator, c.roles.runtime, c.roles.issuer, c.roles.maintenance]],
    );
    requireThat(
      grants.length === (c.roles.worker ? 1 : 0) &&
        (!c.roles.worker || grants[0].worker === c.roles.worker),
      'database-roles',
    );
  }
  if (generation >= 32) {
    const {
      rows: [state],
    } = await db.query(`SELECT
      EXISTS (SELECT FROM local_pilot_report_uploads WHERE status IN ('issued','planned'))
      OR EXISTS (TABLE local_pilot_report_upload_cleanup) AS pending,
      EXISTS (SELECT FROM local_pilot_report_uploads WHERE status='confirmed') AS has_intakes`);
    requireThat(!state.pending, 'upload-reconciliation-required');
    requireThat(!formalReportsOnly || !state.has_intakes, 'unfiled-intake-needs-host-transfer');
  }
  const records = (
    await db.query(`
    SELECT household_id,backend_id,namespace_id,object_key,object_version,ciphertext_byte_length,ciphertext_sha256,'required' AS need
    FROM local_pilot_report_blob_sources UNION ALL
    SELECT household_id,backend_id,namespace_id,object_key,object_version,ciphertext_byte_length,ciphertext_sha256,
      CASE WHEN state IN ('verified','committed') THEN 'required' ELSE 'optional' END FROM local_pilot_report_object_writes UNION ALL
    SELECT NULL,backend_id,namespace_id,object_key,object_version,ciphertext_byte_length,ciphertext_sha256,
      CASE WHEN completed_at IS NULL THEN 'optional' ELSE 'absent' END FROM local_pilot_report_object_cleanup
      ${
        generation >= 32
          ? `UNION ALL SELECT household_id,backend_id,namespace_id,final_key,final_version,final_length,final_sha256,'required'
        FROM local_pilot_report_uploads WHERE status='confirmed'`
          : ''
      }`)
  ).rows;
  const refs = new Map();
  for (const r of records) {
    requireThat(
      (r.household_id === null || r.household_id === c.householdId) &&
        r.backend_id === c.backendId &&
        r.namespace_id === c.namespaceId &&
        uuid4.test(r.object_key) &&
        (!r.object_version || uuid4.test(r.object_version)) &&
        hex.test(r.ciphertext_sha256),
      'object-binding',
    );
    const prev = refs.get(r.object_key);
    if (prev)
      requireThat(
        prev.sha256 === r.ciphertext_sha256 &&
          prev.byteLength === r.ciphertext_byte_length &&
          (!prev.version || !r.object_version || prev.version === r.object_version) &&
          (prev.need === r.need || prev.need === 'optional' || r.need === 'optional'),
        'conflicting-object',
      );
    refs.set(r.object_key, {
      backendId: c.backendId,
      namespaceId: c.namespaceId,
      key: r.object_key,
      format: 'PASQ1',
      byteLength: r.ciphertext_byte_length,
      sha256: r.ciphertext_sha256,
      version: r.object_version ?? prev?.version,
      need: r.need === 'optional' && prev ? prev.need : r.need,
    });
  }
  return refs;
}

// LocalFsBlobStore checks the immutable version, private ownership and ciphertext framing.
async function copyObjects(c, refs, root, target) {
  await privateDir(root);
  const store = await LocalFsBlobStore.open(root, {
    backendId: c.backendId,
    namespaceId: c.namespaceId,
  });
  const entries = [];
  for (const name of (await readdir(root)).sort()) {
    const key = name.slice(c.namespaceId.length + 1);
    const ref = refs.get(key);
    requireThat(name === c.namespaceId + '.' + key && ref, 'unbound-object');
    const dir = join(root, name);
    await privateDir(dir);
    const versions = await readdir(dir);
    if (!versions.length) {
      requireThat(ref.need !== 'required', 'missing-object');
      continue;
    }
    const version = versions[0];
    requireThat(
      ref.need !== 'absent' &&
        versions.length === 1 &&
        uuid4.test(version) &&
        (!ref.version || ref.version === version),
      'object-version',
    );
    const bytes = await store.read({ ...ref, version });
    if (target) {
      await mkdir(join(target, name), { mode: 0o700 });
      await writeFile(join(target, name, version), bytes, { flag: 'wx', mode: 0o600, flush: true });
      await syncDir(join(target, name));
    }
    entries.push({ key, version, byteLength: ref.byteLength, sha256: ref.sha256 });
  }
  if (target) await syncDir(target);
  const present = new Set(entries.map((e) => e.key));
  for (const r of refs.values())
    requireThat(r.need !== 'required' || present.has(r.key), 'missing-object');
  return entries;
}
function validateConnection(c) {
  validateBinding(c);
  requireThat(
    (c.host === '127.0.0.1' || canonical(c.host)) &&
      Number.isInteger(c.port) &&
      c.port > 0 &&
      c.port <= 65535 &&
      typeof c.backupUser === 'string' &&
      identifier.test(c.backupUser),
    'invalid-config',
  );
}
async function loginPassword(c) {
  return c.passwordFile
    ? (await privateBytes(c.passwordFile, 8192)).toString('utf8').replace(/\r?\n$/u, '')
    : undefined;
}
async function lockReportInputs(db, base, mode) {
  await db.query('LOCK TABLE schema_migrations,' + base + ' IN ' + mode + ' MODE');
  await db.query('SAVEPOINT optional_upload_tables');
  try {
    await db.query(
      'LOCK TABLE local_pilot_report_uploads,local_pilot_report_upload_cleanup IN ' +
        mode +
        ' MODE',
    );
  } catch (error) {
    if (error.code !== '42P01') throw error;
    await db.query('ROLLBACK TO SAVEPOINT optional_upload_tables');
  }
  await db.query('RELEASE SAVEPOINT optional_upload_tables');
}
async function create(c) {
  exact(c, Object.hasOwn(c, 'passwordFile') ? [...createKeys, 'passwordFile'] : createKeys);
  validateConnection(c);
  requireThat(
    canonical(c.output) && canonical(c.objectRoot) && !overlaps(c.output, c.objectRoot),
    'invalid-config',
  );
  const password = await loginPassword(c);
  await version17(c.pgBin, 'pg_dump');
  return destination(c.output, async () => {
    const db = await dbClient(c, c.backupUser, c.database, password);
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await db.query("SET LOCAL lock_timeout='5s'");
      await db.query('SET LOCAL row_security=off');
      // EXCLUSIVE conflicts with SELECT FOR UPDATE used around PUT and DELETE.
      // The first snapshot-taking SELECT follows these locks. pg_dump retains ACCESS SHARE.
      await lockReportInputs(
        db,
        'local_pilot_report_object_writes, local_pilot_report_object_cleanup, local_pilot_report_blob_sources',
        'EXCLUSIVE',
      );
      const refs = await inventory(db, c);
      const origin = await readBackupOrigin(db);
      const {
        rows: [{ snapshot }],
      } = await db.query('SELECT pg_export_snapshot() AS snapshot');
      const objects = join(c.output, 'objects');
      await mkdir(objects, { mode: 0o700 });
      const entries = await copyObjects(c, refs, c.objectRoot, objects);
      await pgTool(
        c.pgBin,
        'pg_dump',
        [
          ...dbFlags(c, c.backupUser),
          '--create',
          '--format=custom',
          '--no-tablespaces',
          '--lock-wait-timeout=5s',
          '--snapshot',
          snapshot,
          '--file',
          join(c.output, dumpName),
          '--dbname',
          c.database,
        ],
        password,
      );
      const binding = Object.fromEntries(bindingKeys.map((k) => [k, c[k]]));
      const manifest = {
        format,
        binding,
        origin,
        dumpSha256: await hashDump(join(c.output, dumpName)),
        objects: entries,
      };
      const data = Buffer.from(JSON.stringify(manifest) + '\n');
      await db.query('COMMIT');
      await publishRecord(c.output, 'manifest.json', data);
      return { status: 'created', sha256: hash(data), objects: entries.length };
    } finally {
      await db.end();
    }
  });
}

async function readManifest(c) {
  requireThat(canonical(c.bundle) && hex.test(c.expectedSha256), 'invalid-config');
  await privateDir(c.bundle);
  requireThat(
    (await readdir(c.bundle)).sort().join(',') === [dumpName, 'manifest.json', 'objects'].join(','),
    'archive-layout',
  );
  const source = await privateBytes(join(c.bundle, 'manifest.json'), 32 * 1024 * 1024);
  requireThat(hash(source) === c.expectedSha256, 'manifest-digest');
  const m = JSON.parse(source.toString('utf8'));
  requireThat(m && (m.format === format || m.format === oldFormat), 'archive-format');
  const keys = ['format', 'binding', 'dumpSha256', 'objects'];
  exact(m, m.format === format ? [...keys, 'origin'] : keys);
  if (m.format === format) validateBackupOrigin(m.origin);
  requireThat(hex.test(m.dumpSha256) && Array.isArray(m.objects), 'archive-format');
  exact(m.binding, bindingKeys);
  validateBinding(m.binding);
  return m;
}
function sameBinding(a, b) {
  return bindingKeys.every((k) =>
    k === 'roles' ? [...roleKeys, 'worker'].every((r) => a.roles[r] === b.roles[r]) : a[k] === b[k],
  );
}
async function checkpoint(c) {
  const keys = [...bindingKeys, 'bundle', 'expectedSha256', 'host', 'port', 'backupUser', 'output'];
  exact(c, Object.hasOwn(c, 'passwordFile') ? [...keys, 'passwordFile'] : keys);
  validateConnection(c);
  const m = await readManifest(c);
  requireThat(m.format === format, 'backup-lacks-origin');
  requireThat(sameBinding(m.binding, c), 'database-binding');
  requireThat(canonical(c.output) && !overlaps(c.output, c.bundle), 'invalid-output');
  return destination(c.output, async () => {
    const evidence = await withReportSnapshot(c, (db) =>
      captureDeletionCheckpoint(db, m, c.expectedSha256),
    );
    const data = Buffer.from(JSON.stringify(evidence) + '\n');
    requireThat(data.length <= 32 * 1024 * 1024, 'oversize');
    await publishRecord(c.output, checkpointName, data);
    return {
      status: 'checkpointed',
      sha256: hash(data),
      backupSha256: c.expectedSha256,
      cutoff: evidence.cutoff.capturedAt,
    };
  });
}

// Take relation locks before the first snapshot-taking SELECT. No source data is modified.
async function withReportSnapshot(connection, inspect) {
  const db = await dbClient(
    connection,
    connection.backupUser,
    connection.database,
    await loginPassword(connection),
  );
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await db.query("SET LOCAL lock_timeout='5s'");
    await db.query('SET LOCAL row_security=off');
    await lockReportInputs(
      db,
      'local_pilot_households,local_pilot_asq3_reports,local_pilot_deletion_requests,local_pilot_purge_receipts',
      'SHARE',
    );
    await inventory(db, connection, { requireKnowledgeEmpty: false, formalReportsOnly: true });
    const result = await inspect(db);
    await db.query('COMMIT');
    return result;
  } finally {
    await db.end();
  }
}
async function loadCheckpoint(c, m) {
  requireThat(m.format === format, 'backup-lacks-origin');
  requireThat(
    canonical(c.checkpoint) &&
      hex.test(c.expectedCheckpointSha256) &&
      !overlaps(c.checkpoint, c.bundle) &&
      !overlaps(c.checkpoint, c.output),
    'invalid-checkpoint',
  );
  await privateDir(c.checkpoint);
  const bytes = await privateBytes(join(c.checkpoint, checkpointName), 32 * 1024 * 1024);
  requireThat(hash(bytes) === c.expectedCheckpointSha256, 'checkpoint-digest');
  const record = JSON.parse(bytes.toString('utf8'));
  validateDeletionCheckpoint(record, m, c.expectedSha256);
  return record;
}
// Inspect only the planned provider environment, never the invoking shell or the secret root.
async function checkProviderEnvironment(path, candidateRoot) {
  const bytes = await privateBytes(path, 16384);
  try {
    const env = JSON.parse(bytes.toString('utf8'));
    const fields = ['GENERATION_PROVIDER', 'OCR_PROVIDER', 'PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT'];
    requireThat(
      env &&
        typeof env === 'object' &&
        Object.keys(env).length === fields.length &&
        fields.every((field) => Object.hasOwn(env, field)),
      'recovery-provider-environment',
    );
    const parsed = loadConfig(env);
    const prefix = parsed.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT;
    requireThat(
      parsed.GENERATION_PROVIDER === 'local_admin' &&
        ['client', 'local'].includes(parsed.OCR_PROVIDER) &&
        canonical(prefix) &&
        !prefix.includes('\0') &&
        prefix === env.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT &&
        prefix + '-provider-vault' === candidateRoot,
      'recovery-provider-environment',
    );
    return hash(bytes);
  } catch {
    fail('recovery-provider-environment');
  } finally {
    bytes.fill(0);
  }
}

async function assessReports(c, m, evidence, restored, originals) {
  const fields = ['host', 'port', 'backupUser'];
  if (c.authority && Object.hasOwn(c.authority, 'passwordFile')) fields.push('passwordFile');
  exact(c.authority, fields);
  const connection = { ...m.binding, ...c.authority };
  validateConnection(connection);
  const exclusions = [c.bundle, c.output, c.checkpoint, c.keyringFile];
  if (fields.includes('passwordFile')) {
    requireThat(
      canonical(connection.passwordFile) &&
        exclusions.every((path) => !overlaps(path, connection.passwordFile)),
      'invalid-config',
    );
    exclusions.push(connection.passwordFile);
  }
  requireThat(
    canonical(c.providerEnvironmentFile) &&
      exclusions.every((path) => !overlaps(path, c.providerEnvironmentFile)),
    'recovery-provider-environment',
  );
  const restoredState = await readRecoveryReportState(restored);
  requireThat(originals?.count === restoredState.count, 'recovery-report-drift');
  return withReportSnapshot(connection, async (authority) => {
    const latest = await captureDeletionCheckpoint(authority, m, c.expectedSha256);
    compareRecoveryCutoff(evidence, latest);
    requireMatchingReportState(await readRecoveryReportState(authority), restoredState);
    const providerEnvironmentSha256 = await checkProviderEnvironment(
      c.providerEnvironmentFile,
      c.credentials?.candidateRoot,
    );
    const { verifyRecoveryCredentials } = await import('./report-recovery-credentials.mjs');
    const credentials = await verifyRecoveryCredentials(c.credentials, [
      ...exclusions,
      c.providerEnvironmentFile,
    ]);
    return {
      status: latest.purgeWatermark ? 'household-purged' : 'report-checks-passed',
      observedAt: latest.cutoff.capturedAt,
      credentials,
      providerEnvironmentSha256,
    };
  });
}

async function restore(c, assess = false) {
  const keys = ['bundle', 'output', 'expectedSha256', 'pgBin'];
  const withCheckpoint =
    Object.hasOwn(c, 'checkpoint') || Object.hasOwn(c, 'expectedCheckpointSha256');
  if (withCheckpoint) keys.push('checkpoint', 'expectedCheckpointSha256');
  if (Object.hasOwn(c, 'keyringFile')) keys.push('keyringFile');
  if (assess) {
    requireThat(withCheckpoint && Object.hasOwn(c, 'keyringFile'), 'assessment-evidence-required');
    keys.push('authority', 'credentials', 'providerEnvironmentFile');
  }
  exact(c, keys);
  requireThat(
    canonical(c.bundle) && canonical(c.output) && !overlaps(c.bundle, c.output),
    'invalid-config',
  );
  if (Object.hasOwn(c, 'keyringFile'))
    requireThat(
      canonical(c.keyringFile) &&
        !overlaps(c.keyringFile, c.bundle) &&
        !overlaps(c.keyringFile, c.output) &&
        (!withCheckpoint || (canonical(c.checkpoint) && !overlaps(c.keyringFile, c.checkpoint))),
      'invalid-keyring-path',
    );
  const m = await readManifest(c);
  const evidence = withCheckpoint ? await loadCheckpoint(c, m) : undefined;
  const refs = new Map();
  for (const ref of m.objects) {
    exact(ref, ['key', 'version', 'byteLength', 'sha256']);
    requireThat(
      uuid4.test(ref.key) &&
        uuid4.test(ref.version) &&
        Number.isSafeInteger(ref.byteLength) &&
        ref.byteLength > 0 &&
        ref.byteLength <= 12582912 &&
        hex.test(ref.sha256) &&
        !refs.has(ref.key),
      'manifest-object',
    );
    refs.set(ref.key, {
      ...ref,
      format: 'PASQ1',
      backendId: m.binding.backendId,
      namespaceId: m.binding.namespaceId,
      need: 'required',
    });
  }
  for (const tool of ['initdb', 'pg_ctl', 'postgres', 'pg_restore']) await version17(c.pgBin, tool);
  return destination(c.output, async () => {
    const objects = join(c.output, 'objects');
    const data = join(c.output, 'pgdata');
    const dump = join(c.output, dumpName);
    requireThat(
      (await hashDump(join(c.bundle, dumpName), dump)) === m.dumpSha256,
      'database-digest',
    );
    await mkdir(objects, { mode: 0o700 });
    const copied = await copyObjects(m.binding, refs, join(c.bundle, 'objects'), objects);
    requireThat(JSON.stringify(copied) === JSON.stringify(m.objects), 'manifest-object');
    // A socket with a short, generated name avoids Unix path length limits. No TCP listener.
    const socket = await mkdtemp(join(await realpath('/tmp'), 'pa-restore-'));
    const dbOptions = { host: socket, port: 5432, schema: m.binding.schema };
    const hba = join(socket, 'hba');
    let stopped = false;
    try {
      await pgTool(c.pgBin, 'initdb', [
        '-D',
        data,
        '--username=postgres',
        '--encoding=UTF8',
        '--locale=C',
        '--auth=trust',
      ]);
      await writeFile(
        join(data, 'pg_hba.conf'),
        'local all all reject\nhost all all all reject\n',
        { mode: 0o600 },
      );
      await writeFile(
        join(data, 'postgresql.auto.conf'),
        "listen_addresses=''\nunix_socket_directories=''\n",
        { mode: 0o600 },
      );
      await writeFile(hba, 'local all all trust\n', { mode: 0o600, flag: 'wx' });
      await pgTool(c.pgBin, 'pg_ctl', [
        '-D',
        data,
        '-l',
        join(socket, 'restore.log'),
        '-w',
        '-o',
        '-c listen_addresses= -k ' + socket + ' -p 5432 -c hba_file=' + hba,
        'start',
      ]);
      const admin = await dbClient(dbOptions, 'postgres', 'postgres');
      try {
        for (const role of Object.values(m.binding.roles))
          await admin.query(
            'CREATE ROLE "' +
              role +
              '" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
          );
      } finally {
        await admin.end();
      }
      await pgTool(c.pgBin, 'pg_restore', [
        ...dbFlags(dbOptions, 'postgres'),
        '--exit-on-error',
        '--create',
        '--no-tablespaces',
        '--dbname=postgres',
        dump,
      ]);
      let deletionReplay, reportOriginals, recoveryAssessment;
      let remainingObjects = copied.length;
      const restored = await dbClient(dbOptions, 'postgres', m.binding.database);
      try {
        const dbRefs = await inventory(restored, m.binding, { formalReportsOnly: withCheckpoint });
        const verified = await copyObjects(m.binding, dbRefs, objects);
        requireThat(JSON.stringify(verified) === JSON.stringify(copied), 'restored-binding');
        // Only this new, private-socket quarantine can be migrated. The source and archive stay intact.
        const {
          rows: [{ previous }],
        } = await restored.query('SELECT count(*)::int AS previous FROM schema_migrations');
        if (previous < 36) {
          const migrator = new Pool({
            host: socket,
            port: dbOptions.port,
            database: m.binding.database,
            user: m.binding.roles.migrator,
            password: 'private-socket',
            options: '-c search_path=' + m.binding.schema,
            max: 1,
          });
          try {
            const applied = await applyLocalPilotSqlMigrations(migrator, coordinates(m.binding));
            requireThat(
              JSON.stringify(applied) ===
                JSON.stringify(
                  [
                    '0030_local_pilot_knowledge_catalog.up.sql',
                    '0031_local_pilot_background_jobs.up.sql',
                    '0032_local_pilot_report_uploads.up.sql',
                    '0033_local_pilot_report_review.up.sql',
                    '0034_local_pilot_push_subscriptions.up.sql',
                    '0035_local_pilot_push_dispatch.up.sql',
                    '0036_local_pilot_web_rate_limit.up.sql',
                  ].slice(previous - 29),
                ),
              'schema-version',
            );
          } finally {
            await migrator.end();
          }
        }
        if (evidence) {
          const result = await replayReportDeletions({
            db: restored,
            dbOptions,
            binding: m.binding,
            checkpoint: evidence,
            backupSha256: c.expectedSha256,
            objects,
            verifiedObjects: verified,
          });
          const after = await copyObjects(m.binding, await inventory(restored, m.binding), objects);
          requireThat(result.householdState !== 'purged' || after.length === 0, 'purge-incomplete');
          remainingObjects = after.length;
          deletionReplay = {
            ...result,
            checkpointSha256: c.expectedCheckpointSha256,
            cutoff: evidence.cutoff.capturedAt,
          };
        }
        if (c.keyringFile) {
          const raw = await privateBytes(c.keyringFile, 16384);
          try {
            reportOriginals = await verifyRestoredReportOriginals({
              db: restored,
              dbOptions,
              binding: m.binding,
              coordinates: coordinates(m.binding),
              objects,
              keyringBytes: raw,
            });
          } catch {
            fail('report-key-verification');
          } finally {
            raw.fill(0);
          }
        }
        if (assess)
          recoveryAssessment = await assessReports(c, m, evidence, restored, reportOriginals);
      } finally {
        await restored.end();
      }
      const runtime = await dbClient(dbOptions, m.binding.roles.runtime, m.binding.database);
      try {
        await assertLocalPilotRuntimeContract(runtime, coordinates(m.binding));
      } finally {
        await runtime.end();
      }
      await pgTool(c.pgBin, 'pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
      stopped = true;
      await rm(dump);
      const receipt = {
        status: 'quarantined',
        sha256: c.expectedSha256,
        objects: remainingObjects,
        ...(deletionReplay && { deletionReplay }),
        ...(reportOriginals && { reportOriginals }),
        ...(recoveryAssessment && { recoveryAssessment }),
        requires: recoveryAssessment
          ? [
              ...(recoveryAssessment.status === 'household-purged'
                ? ['keep-purged-household-offline']
                : []),
              'maintain-source-and-vault-write-freeze',
              'verify-deployment-environment-and-other-application-state',
              'separate-key-verification',
            ]
          : [
              ...(deletionReplay
                ? ['confirm-authoritative-cutoff']
                : ['post-backup-report-deletions', 'household-purge-watermark']),
              'separate-key-verification',
            ],
      };
      await publishRecord(c.output, 'quarantine.json', JSON.stringify(receipt) + '\n');
      return receipt;
    } finally {
      if (!stopped && (await exists(join(data, 'postmaster.pid')))) {
        await pgTool(c.pgBin, 'pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
      }
      await rm(socket, { recursive: true, force: true });
    }
  });
}
async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}
export async function runReportObjectBackup(action, configPath) {
  if (!['create', 'restore', 'checkpoint', 'assess'].includes(action)) fail('invalid-command');
  const config = JSON.parse((await privateBytes(configPath, 16384)).toString('utf8'));
  if (action === 'checkpoint') return checkpoint(config);
  return action === 'create' ? create(config) : restore(config, action === 'assess');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    requireThat(process.argv.length === 4, 'invalid-command');
    process.stdout.write(
      JSON.stringify(await runReportObjectBackup(process.argv[2], process.argv[3])) + '\n',
    );
  } catch (error) {
    const replayErrors = [
      'invalid-deletion-checkpoint',
      'recovery-cutoff-changed',
      'recovery-report-drift',
      'recovery-credentials-invalid',
      'recovery-credentials-mismatch',
      'replay-target',
      'household-state-conflict',
      'purge-readback',
      'purge-evidence-conflict',
      'report-delete-count',
      'report-delete-readback',
      'object-cleanup-incomplete',
      'restored-object-missing',
      'retired-object-present',
    ];
    const code =
      error instanceof BackupError || replayErrors.includes(error?.message)
        ? error.message
        : 'operation-failed';
    process.stderr.write(JSON.stringify({ status: 'failed', code }) + '\n');
    process.exitCode = 1;
  }
}
