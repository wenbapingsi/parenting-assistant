// Both commands inspect an installation during an operator-enforced write stop.
// A checkpoint is compared out of band. Neither command starts a service or mutates a store.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { Client } from 'pg';
import { buildPilotDatabaseConnectionOptions } from '@parenting-assistant/db';
import { loadLocalRealTextPilotSecretFiles } from '@parenting-assistant/config';

const format = 'pa-transfer-v1';
const cutoffPattern = /^pa-transfer-v1\.[a-f0-9]{64}$/u;
const identifier = /^[a-z][a-z0-9_]{0,62}$/u;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

class TransferError extends Error {}
function requireState(valid, code) {
  if (!valid) throw new TransferError(code);
}

async function privateRoot(path) {
  requireState(
    typeof path === 'string' && isAbsolute(path) && resolve(path) === path && path !== '/',
    'private-root',
  );
  const st = await lstat(path);
  requireState(
    st.isDirectory() &&
      st.uid === process.geteuid() &&
      (st.mode & 0o777) === 0o700 &&
      (await realpath(path)) === path,
    'private-root',
  );
}

async function stableFile(path, inspect) {
  requireState((await realpath(dirname(path))) === dirname(path), 'file-path');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    requireState(
      before.isFile() && before.nlink === 1n && before.uid === BigInt(process.geteuid()),
      'regular-file',
    );
    const result = await inspect(handle, before);
    const after = await handle.stat({ bigint: true });
    const named = await lstat(path, { bigint: true });
    requireState(
      after.ctimeNs === before.ctimeNs &&
        after.size === before.size &&
        named.dev === before.dev &&
        named.ino === before.ino,
      'file-changed',
    );
    return result;
  } finally {
    await handle.close();
  }
}

async function hashFile(path, dump = false) {
  return stableFile(path, async (handle, stat) => {
    if (dump) {
      requireState((stat.mode & 0o077n) === 0n, 'private-dump');
      const magic = Buffer.alloc(5);
      await handle.read(magic, 0, 5, 0);
      requireState(magic.toString('ascii') === 'PGDMP', 'dump-format');
    }
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ start: 0, autoClose: false }))
      hash.update(chunk);
    return { sha256: hash.digest('hex'), length: String(stat.size) };
  });
}

// Relative names and bytes survive a copy to another disk. Directory inodes and paths do not.
export async function treeDigest(root, { requiredFile, references, requireFiles = false } = {}) {
  await privateRoot(root);
  const hash = createHash('sha256');
  const missing = new Set(references?.keys());
  // Only the active ledger may name directories and object versions in a report store.
  const reportDirectories = references && new Set([...missing].map((ref) => ref.split('/')[0]));
  let files = 0;
  let requiredSeen = requiredFile === undefined;
  async function visit(dir, prefix) {
    const before = await lstat(dir, { bigint: true });
    requireState(before.isDirectory() && (await realpath(dir)) === dir, 'directory');
    const names = (await readdir(dir)).sort();
    for (const name of names) {
      const relative = prefix + name;
      const path = join(dir, name);
      const st = await lstat(path);
      if (st.isDirectory()) {
        requireState(
          !reportDirectories || reportDirectories.has(relative),
          'unregistered-report-object',
        );
        hash.update(JSON.stringify(['dir', relative]) + '\n');
        await visit(path, relative + '/');
      } else {
        const ref = references?.get(relative);
        requireState(!references || ref, 'unregistered-report-object');
        const file = await hashFile(path);
        if (ref) {
          requireState(ref.sha256 === file.sha256 && ref.length === file.length, 'report-original');
          missing.delete(relative);
        }
        hash.update(JSON.stringify(['file', relative, file.sha256, file.length]) + '\n');
        if (relative === requiredFile && file.length !== '0') requiredSeen = true;
        files++;
      }
    }
    const after = await lstat(dir, { bigint: true });
    requireState(
      after.ino === before.ino && after.dev === before.dev && after.ctimeNs === before.ctimeNs,
      'directory-changed',
    );
  }
  await visit(root, '');
  requireState(requiredSeen && (!requireFiles || files > 0) && !missing.size, 'missing-material');
  return hash.digest('hex');
}

async function databaseState(c, runtimeDsn) {
  const url = new URL(c.databaseUrl);
  const runtime = new URL(runtimeDsn);
  requireState(
    url.host === runtime.host && url.pathname === runtime.pathname && url.search === runtime.search,
    'database-target',
  );
  requireState(
    url.pathname.length > 1 && url.username && url.protocol === 'postgresql:',
    'database-url',
  );
  const db = new Client({
    ...buildPilotDatabaseConnectionOptions(c.databaseUrl, url.hostname),
    connectionTimeoutMillis: 5000,
    statement_timeout: 120000,
  });
  db.on('error', () => {});
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query(
      "SET LOCAL row_security = off; SET LOCAL timezone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; SET LOCAL bytea_output = hex; SET LOCAL IntervalStyle = iso_8601; SET LOCAL extra_float_digits = 3; SET LOCAL search_path = pg_catalog",
    );
    const version = await db.query(
      "SELECT current_setting('server_version_num')::int / 10000 AS major",
    );
    requireState(version.rows[0].major === 17, 'postgres-version');
    const { rows: tables } = await db.query(
      `SELECT c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
      pg_get_userbyid(c.relowner) AS owner
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=$1 AND c.relkind IN ('r','S','f','p','m') ORDER BY c.relname COLLATE "C"`,
      [c.schema],
    );
    const extra = await db.query(
      `SELECT EXISTS (
      SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname <> $1 AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
        AND c.relkind IN ('r','S','f','p','m')
    ) OR EXISTS (TABLE pg_largeobject_metadata) AS present`,
      [c.schema],
    );
    requireState(!extra.rows[0].present, 'unsupported-database');
    const schema = '"' + c.schema + '"';
    const query = (sql) => db.query(sql.replaceAll('{schema}', schema));
    const household = await query('SELECT id FROM {schema}.local_pilot_households LIMIT 2');
    requireState(household.rows.length === 1, 'dedicated-household');
    const knowledge = await query(
      'SELECT EXISTS (TABLE {schema}.local_pilot_knowledge_catalogs) OR EXISTS (TABLE {schema}.local_pilot_knowledge_cleanup) AS elsewhere',
    );
    requireState(!knowledge.rows[0].elsewhere, 'unsupported-knowledge-store');
    const pendingReports = await query(`SELECT
      EXISTS (SELECT FROM {schema}.local_pilot_report_object_writes WHERE state IN ('planned', 'verified', 'abandoned'))
      OR EXISTS (SELECT FROM {schema}.local_pilot_report_object_cleanup WHERE completed_at IS NULL) AS pending`);
    requireState(!pendingReports.rows[0].pending, 'report-reconciliation-required');
    // A planned move drains the staging service. Only the verified PASQ1 object travels.
    const hasIntakes = tables.some((t) => t.relname === 'local_pilot_report_uploads');
    if (hasIntakes) {
      const {
        rows: [state],
      } = await query(`SELECT
        EXISTS (SELECT FROM {schema}.local_pilot_report_uploads WHERE status IN ('issued','planned'))
        OR EXISTS (TABLE {schema}.local_pilot_report_upload_cleanup) AS pending`);
      requireState(!state.pending, 'upload-reconciliation-required');
    }
    const { rows: refs } =
      await query(`SELECT namespace_id || '.' || object_key || '/' || object_version AS path,
      ciphertext_sha256 AS sha256, ciphertext_byte_length::text AS length FROM {schema}.local_pilot_report_blob_sources
      ${
        hasIntakes
          ? `UNION ALL SELECT namespace_id || '.' || final_key || '/' || final_version,
        final_sha256, final_length::text FROM {schema}.local_pilot_report_uploads WHERE status='confirmed'`
          : ''
      }`);
    const hash = createHash('sha256');
    for (const t of tables) {
      requireState(
        identifier.test(t.relname) && ['r', 'S'].includes(t.relkind),
        'unsupported-relation',
      );
      const relation = schema + '."' + t.relname + '"';
      hash.update(JSON.stringify(t) + '\n');
      if (t.relkind === 'S') {
        const seq = await db.query('SELECT last_value::text, is_called FROM ' + relation);
        hash.update(JSON.stringify(seq.rows) + '\n');
        continue;
      }
      // A paused schema, with an order-independent multiset of row hashes. Transfer only
      // digests to the operator process, in fixed-size batches to bound memory usage.
      await db.query(`DECLARE transfer_rows NO SCROLL CURSOR FOR
        SELECT encode(sha256(convert_to(to_jsonb(r)::text, 'UTF8')), 'hex') COLLATE "C" AS h
        FROM ${relation} r ORDER BY 1`);
      for (;;) {
        const page = await db.query('FETCH 1024 FROM transfer_rows');
        for (const row of page.rows) hash.update(row.h);
        if (page.rows.length < 1024) break;
      }
      await db.query('CLOSE transfer_rows');
      hash.update('\n');
    }
    await db.query('COMMIT');
    return {
      householdId: household.rows[0].id,
      sha256: hash.digest('hex'),
      refs: new Map(refs.map((r) => [r.path, r])),
    };
  } finally {
    await db.end();
  }
}

function ringIdentity(keyring) {
  return [
    keyring.activeKeyId,
    keyring.fingerprintKeyId,
    [...keyring.keys]
      .map((k) => [k.keyId, digest(k.masterKey)])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ];
}

export async function plannedHostCutoff(configPath, workerTarget) {
  await privateRoot(dirname(configPath));
  const c = await stableFile(configPath, async (h, s) => {
    requireState((s.mode & 0o077n) === 0n && s.size < 16384n, 'private-config');
    return JSON.parse(await h.readFile('utf8'));
  });
  const fields = [
    'databaseUrl',
    'schema',
    'secretRoot',
    'reportsRoot',
    'engineRoot',
    'dumpFile',
    'publicOrigin',
  ];
  requireState(
    c &&
      Object.keys(c).sort().join(',') === fields.sort().join(',') &&
      typeof c.schema === 'string' &&
      identifier.test(c.schema),
    'configuration',
  );
  if (workerTarget) {
    const worker = new URL(workerTarget.databaseUrl);
    const inspected = new URL(c.databaseUrl);
    requireState(
      worker.protocol === inspected.protocol &&
        worker.host === inspected.host &&
        worker.pathname === inspected.pathname &&
        worker.search === inspected.search &&
        workerTarget.schema === c.schema,
      'worker-target',
    );
  }
  const origin = new URL(c.publicOrigin);
  requireState(origin.protocol === 'https:' && origin.origin === c.publicOrigin, 'origin');
  const secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: c.secretRoot });
  try {
    const db = await databaseState(c, secrets.databaseUrl);
    const keyring = ringIdentity(secrets.paf2Keyring);
    if (workerTarget?.writer) {
      requireState(
        workerTarget.writer.householdId === db.householdId &&
          workerTarget.writer.reportsRoot === c.reportsRoot &&
          JSON.stringify(ringIdentity(workerTarget.writer.keyring)) === JSON.stringify(keyring),
        'writer-target',
      );
    }
    const keys = [
      ...keyring,
      digest(secrets.proofSigningKey),
      digest(secrets.requestIdDerivationKey),
      digest(secrets.sessionSigningKey),
    ];
    requireState(c.reportsRoot !== null || !db.refs.size, 'missing-report-store');
    const values = [
      format,
      c.schema,
      origin.origin,
      db.sha256,
      keys,
      c.reportsRoot === null ? null : await treeDigest(c.reportsRoot, { references: db.refs }),
      await treeDigest(c.secretRoot + '-provider-vault', {
        requiredFile: 'generation-providers.json',
      }),
      await treeDigest(c.secretRoot + '-knowledge-catalog', { requiredFile: 'catalog.json' }),
      await treeDigest(c.engineRoot, { requireFiles: true }),
      await hashFile(c.dumpFile, true),
    ];
    return format + '.' + digest(JSON.stringify(values));
  } finally {
    secrets.dispose();
  }
}

// Run in the transfer supervisor while writers are stopped. The restricted worker never
// receives database inspection credentials, the secret bundle or an independently stored cutoff.
export async function verifyWorkerTransferCutoff(configPath, expected, workerTarget) {
  requireState(cutoffPattern.test(expected ?? ''), 'cutoff-required');
  requireState(workerTarget?.databaseUrl && workerTarget.schema, 'worker-target');
  requireState((await plannedHostCutoff(configPath, workerTarget)) === expected, 'cutoff-mismatch');
  return digest('report-reminder-binding-v1:' + expected);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [action, path, ...extra] = process.argv.slice(2);
    const expected = process.env.PA_HOST_TRANSFER_CUTOFF;
    requireState(
      !extra.length && ['capture', 'verify'].includes(action) && path && isAbsolute(path),
      'usage',
    );
    requireState(
      action === 'capture' ? expected === undefined : cutoffPattern.test(expected ?? ''),
      'cutoff-required',
    );
    const result = await plannedHostCutoff(path);
    if (action === 'verify') requireState(result === expected, 'cutoff-mismatch');
    process.stdout.write(action === 'capture' ? result + '\n' : 'verified\n');
  } catch (error) {
    process.stderr.write(
      'PA_HOST_TRANSFER_FAILED ' +
        (error instanceof TransferError ? error.message : 'inspection-failed') +
        '\n',
    );
    process.exitCode = 1;
  }
}
