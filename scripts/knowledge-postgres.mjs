import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Client } from 'pg';
import { BlobStoreError, LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import { assertReportWriterCatalog } from '@parenting-assistant/db/report-object-writes';
import { readPrivateTransferFile } from '../apps/pilot-api/dist/knowledge-catalog-transfer-source.js';
import {
  assertSourceBytes,
  LocalAlphaKnowledgeSourceCatalogError,
  prepareKnowledgeDraft,
  prepareKnowledgePublication,
  completeKnowledgePublication,
} from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';
import { openKnowledgeDraftStage } from './knowledge-draft-stage.mjs';
import { readKnowledgeBytes } from './knowledge-transfer-blobs.mjs';
import { checkDisjoint, pathBoundary } from './private-path-boundary.mjs';
import {
  binding,
  catalogForTransfer,
  check,
  checkEntries,
  diagnostic,
  exact,
  keyProtector,
  materializeKnowledgeDirectory,
  newOutput,
  openKnowledgeBundle,
  privateDir,
  syncDir,
  verifyKnowledgeOriginals,
  writeNew,
} from './knowledge-transfer.mjs';

const migration = '0030_local_pilot_knowledge_catalog.up.sql';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const digest = /^[0-9a-f]{64}$/u;
const identifier = /^[a-z][a-z0-9_]{0,62}$/u;
const jsonFile = async (file) =>
  JSON.parse((await readPrivateTransferFile(file, 16384)).toString('utf8'));

function canSaveDrafts(c) {
  return c.access === 'drafts' || c.access === 'publish';
}

async function checkConfig(action, c, configPath) {
  const importing = action === 'import';
  const comparing = action === 'compare';
  const serving = action === 'serve';
  check(importing || action === 'restore' || comparing || serving, 'invalid-command');
  const otherPath = {
    import: 'bundle',
    restore: 'output',
    compare: 'sourceRoot',
    serve: 'socketPath',
  }[action];
  exact(c, [
    'connection',
    'catalogId',
    'objectRoot',
    'keyringFile',
    'expectedRevision',
    otherPath,
    ...(importing ? ['expectedSha256'] : []),
    ...(serving && canSaveDrafts(c) ? ['access'] : []),
  ]);
  check(
    typeof c.catalogId === 'string' &&
      uuid.test(c.catalogId) &&
      Number.isSafeInteger(c.expectedRevision) &&
      c.expectedRevision >= 0,
    'invalid-config',
  );
  if (importing)
    check(typeof c.expectedSha256 === 'string' && digest.test(c.expectedSha256), 'manifest-digest');
  const conn = c.connection;
  exact(conn, ['host', 'port', 'database', 'schema', 'roles', 'passwordFile']);
  exact(conn.roles, ['migrator', 'runtime', 'issuer', 'maintenance']);
  const names = [conn.database, conn.schema, ...Object.values(conn.roles)];
  check(
    names.every(
      (x) =>
        typeof x === 'string' &&
        identifier.test(x) &&
        !x.startsWith('pg_') &&
        !['public', 'postgres', 'template0', 'template1', 'information_schema'].includes(x),
    ) &&
      new Set(Object.values(conn.roles)).size === 4 &&
      (conn.host === '127.0.0.1' ||
        (typeof conn.host === 'string' &&
          conn.host.startsWith('/') &&
          resolve(conn.host) === conn.host)) &&
      Number.isInteger(conn.port) &&
      conn.port > 0 &&
      conn.port < 65536,
    'invalid-connection',
  );
  const paths = [configPath, conn.passwordFile, c.keyringFile, c.objectRoot, c[otherPath]];
  const previous = [];
  for (const path of paths) {
    const boundary = await pathBoundary(
      path,
      !comparing && path === (importing ? c.objectRoot : c[otherPath]),
    );
    for (const other of previous) checkDisjoint(boundary, other);
    previous.push(boundary);
  }
}

async function connect(c, webReader = false) {
  const raw = await readPrivateTransferFile(c.passwordFile, 8192);
  let client;
  try {
    client = new Client({
      host: c.host,
      port: c.port,
      user: c.roles.migrator,
      password: raw.toString('utf8').replace(/\r?\n$/u, ''),
      database: c.database,
      ssl: false,
      options:
        '-c search_path=' + c.schema + (webReader ? ' -c default_transaction_read_only=on' : ''),
      ...(webReader && {
        statement_timeout: 15_000,
        lock_timeout: 5_000,
        idle_in_transaction_session_timeout: 15_000,
      }),
      connectionTimeoutMillis: 8000,
    });
  } finally {
    raw.fill(0);
  }
  if (webReader) {
    // pg invalidates this client and rejects its queries on transport failure. Handle
    // the additional EventEmitter notification so it cannot terminate the Unix reader.
    client.on('error', () => {});
  }
  await client.connect();
  return client;
}

async function verifyDatabase(db, c) {
  const { roles } = c;
  const { rows } = await db.query(
    `SELECT s.system_identifier::text AS cluster, d.oid::text AS database, n.oid::text AS schema
    FROM pg_catalog.pg_control_system() s,pg_catalog.pg_database d,pg_catalog.pg_namespace n,pg_catalog.pg_roles r
    WHERE NOT pg_is_in_recovery() AND current_setting('server_version_num')::int/10000=17
    AND d.datname=current_database() AND d.datname=$1 AND n.nspname=current_schema() AND n.nspname=$2
    AND r.rolname=current_user AND current_user=session_user AND r.rolname=$3
    AND r.oid=n.nspowner AND r.oid=d.datdba AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolinherit OR r.rolreplication)`,
    [c.database, c.schema, roles.migrator],
  );
  check(rows.length === 1, 'database-binding');
  await assertReportWriterCatalog(db, {
    schemaName: c.schema,
    runtimeRole: roles.runtime,
    issuerRole: roles.issuer,
    maintenanceRole: roles.maintenance,
  });
  const checksum = createHash('sha256')
    .update(
      await readFile(new URL('../packages/db/pilot-migrations/' + migration, import.meta.url)),
    )
    .digest('hex');
  const ledger = await db.query('SELECT 1 FROM schema_migrations WHERE name=$1 AND checksum=$2', [
    migration,
    checksum,
  ]);
  check(ledger.rowCount === 1, 'knowledge-schema-required');
  return rows[0];
}

async function readSnapshot(db, id, head) {
  const v = await db.query(
    'SELECT metadata FROM local_pilot_knowledge_versions WHERE catalog_id=$1 ORDER BY ordinal',
    [id],
  );
  const catalog = {
    version: 2,
    catalogRevision: Number(head.catalog_revision),
    governanceEnabled: head.governance_enabled,
    sources: v.rows.map((row) => row.metadata),
  };
  catalogForTransfer(catalog); // Reuse the same validated v2 contract, including near-limit old v2 catalogs.
  const originals = (
    await db.query(
      `SELECT content_sha256 AS digest,original_id AS id,byte_length AS size
    FROM local_pilot_knowledge_originals WHERE catalog_id=$1 ORDER BY content_sha256 COLLATE "C"`,
      [id],
    )
  ).rows;
  const parts = (
    await db.query(
      `SELECT content_sha256,part_index,backend_id AS "backendId",namespace_id AS "namespaceId",object_key AS key,
    object_version AS version,ciphertext_byte_length AS "byteLength",ciphertext_sha256 AS sha256
    FROM local_pilot_knowledge_parts WHERE catalog_id=$1 ORDER BY content_sha256,part_index`,
      [id],
    )
  ).rows;
  const grouped = new Map(
    originals.map((row) => [
      row.digest,
      { digest: row.digest, id: row.id, blob: { byteLength: row.size, parts: [] } },
    ]),
  );
  for (const { content_sha256, part_index, ...ref } of parts) {
    const item = grouped.get(content_sha256);
    check(item && item.blob.parts.length === part_index, 'original-inventory');
    item.blob.parts.push({ ...ref, format: 'PAF2' });
  }
  return { catalog, originals: [...grouped.values()] };
}

async function insertSnapshot(db, id, { catalog, originals }, sha) {
  await db.query(
    'INSERT INTO local_pilot_knowledge_catalogs(catalog_id,catalog_revision,governance_enabled,manifest_sha256) VALUES ($1,$2,$3,$4)',
    [id, catalog.catalogRevision, catalog.governanceEnabled, sha],
  );
  for (const entry of originals) await insertOriginal(db, id, entry);
  for (const [i, row] of catalog.sources.entries()) await insertVersion(db, id, i, row);
}

async function insertOriginal(db, id, entry) {
  await db.query(
    'INSERT INTO local_pilot_knowledge_originals(catalog_id,content_sha256,original_id,byte_length) VALUES ($1,$2,$3,$4)',
    [id, entry.digest, entry.id, entry.blob.byteLength],
  );
  for (const [index, part] of entry.blob.parts.entries()) {
    await db.query(
      `INSERT INTO local_pilot_knowledge_parts(catalog_id,content_sha256,part_index,backend_id,namespace_id,object_key,object_version,ciphertext_byte_length,ciphertext_sha256)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id,
        entry.digest,
        index,
        part.backendId,
        part.namespaceId,
        part.key,
        part.version,
        part.byteLength,
        part.sha256,
      ],
    );
  }
}

function encodeVersion(row) {
  // Legacy JSON files may contain code units that PostgreSQL cannot represent as text.
  return JSON.stringify(row, (_key, value) => {
    if (typeof value === 'string')
      check(value.isWellFormed() && !value.includes('\0'), 'unsupported-catalog-text');
    return value;
  });
}

async function insertVersion(db, id, i, row) {
  await db.query(
    'INSERT INTO local_pilot_knowledge_versions(catalog_id,ordinal,metadata) VALUES ($1,$2,$3::jsonb)',
    [id, i, encodeVersion(row)],
  );
}

async function copyOriginals(target, source) {
  await mkdir(target, { mode: 0o700 });
  for (const { blob } of source.originals) {
    for (const part of blob.parts) {
      // Both names came from validated LocalFs references. Copy immutable generations byte for byte.
      const bytes = await source.store.read(part);
      check(uuid.test(part.version), 'object-version');
      const dir = join(target, part.namespaceId + '.' + part.key);
      await mkdir(dir, { mode: 0o700 });
      await writeNew(join(dir, part.version), bytes);
      await syncDir(dir);
    }
  }
  await syncDir(target);
}

async function openStore(root, marker) {
  await privateDir(root);
  const entries = new Set(await readdir(root));
  if (entries.delete('.draft-work')) {
    try {
      await privateDir(join(root, '.draft-work'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error; // A parallel writer may have finished cleaning up.
    }
  }
  check(
    entries.size === 2 && entries.has('binding.json') && entries.has('objects'),
    'storage-binding',
  );
  check(isDeepStrictEqual(await jsonFile(join(root, 'binding.json')), marker), 'storage-binding');
  return LocalFsBlobStore.open(join(root, 'objects'), binding(marker.catalogId));
}

async function verifyStore(root, marker, source, protector) {
  const store = await openStore(root, marker);
  const names = await verifyKnowledgeOriginals(
    marker.catalogId,
    { catalog: source.catalog, originals: source.originals, store },
    protector,
  );
  await checkEntries(join(root, 'objects'), names, 'object-inventory');
}

async function present(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

const receipt = (status, { catalog, originals }) => ({
  status,
  catalogRevision: catalog.catalogRevision,
  versions: catalog.sources.length,
  originals: originals.length,
});
const markerFor = (origin, catalogId, manifestSha256) => ({
  format: 'pa-knowledge-db-objects/v1',
  origin,
  catalogId,
  manifestSha256,
});

async function importCatalog(db, c, protector, origin, head) {
  if (head) check(head.manifest_sha256 === c.expectedSha256, 'catalog-import-conflict');
  const source = await openKnowledgeBundle(c, protector);
  check(source.catalog.catalogRevision === c.expectedRevision, 'catalog-revision-conflict');
  if (head)
    check(Number(head.catalog_revision) === c.expectedRevision, 'catalog-revision-conflict');
  const sourceNames = await verifyKnowledgeOriginals(c.catalogId, source, protector);
  await checkEntries(join(c.bundle, 'objects'), sourceNames, 'object-inventory');
  const marker = markerFor(origin, c.catalogId, c.expectedSha256);
  if (!head) await insertSnapshot(db, c.catalogId, source, c.expectedSha256);
  const current = (
    await db.query('SELECT * FROM local_pilot_knowledge_catalogs WHERE catalog_id=$1', [
      c.catalogId,
    ])
  ).rows[0];
  const snapshot = await readSnapshot(db, c.catalogId, current);
  // PostgreSQL returns originals ordered by digest; version order has business meaning.
  const sorted = [...source.originals].sort((a, b) =>
    a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0,
  );
  check(
    isDeepStrictEqual(snapshot.catalog, source.catalog) &&
      isDeepStrictEqual(snapshot.originals, sorted),
    'catalog-import-conflict',
  );
  if (await present(c.objectRoot)) await verifyStore(c.objectRoot, marker, snapshot, protector);
  else {
    check(!head, 'missing-database-objects');
    await newOutput(c.objectRoot, async (stage) => {
      await copyOriginals(join(stage, 'objects'), source);
      await writeNew(join(stage, 'binding.json'), JSON.stringify(marker));
      await verifyStore(stage, marker, snapshot, protector);
    });
  }
  return receipt(head ? 'already-imported' : 'imported', snapshot);
}

// The parity CLI uses the same offline credentials and physical path checks as import and restore.
export async function readKnowledgeParityConfig(path) {
  const c = await jsonFile(path);
  await checkConfig('compare', c, path);
  return c;
}

export async function readKnowledgeWebServiceConfig(path) {
  const c = await jsonFile(path);
  await checkConfig('serve', c, path);
  return c;
}

async function loadKnowledgeReadSnapshot(db, c, previous, current) {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const origin = await verifyDatabase(db, c.connection);
    const {
      rows: [head],
    } = await db.query('SELECT * FROM local_pilot_knowledge_catalogs WHERE catalog_id=$1', [
      c.catalogId,
    ]);
    check(head, previous ? 'catalog-revision-conflict' : 'catalog-missing');
    const revision = Number(head.catalog_revision);
    check(
      current ? revision >= c.expectedRevision : revision === c.expectedRevision,
      'catalog-revision-conflict',
    );
    const marker = markerFor(origin, c.catalogId, head.manifest_sha256);
    if (previous) check(isDeepStrictEqual(previous.marker, marker), 'storage-binding');
    const data = await readSnapshot(db, c.catalogId, head);
    if (previous) check(isDeepStrictEqual(previous.data, data), 'catalog-revision-conflict');
    await db.query('COMMIT');
    return { marker, data };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

// BlobStore checks the exact generation, length and SHA-256 for each read. Observe each unique
// block again after the comparison, including missing or damaged blocks, without retaining bytes.
function observedObjectReads(store) {
  const observed = new Map();
  let changed = false;
  async function observe(ref) {
    try {
      return { outcome: 'ok', bytes: await store.read(ref) };
    } catch (error) {
      if (!(error instanceof BlobStoreError)) throw error;
      return { outcome: error.code, error };
    }
  }
  async function read(ref) {
    const current = await observe(ref);
    const prior = observed.get(ref.key);
    if (prior && prior.outcome !== current.outcome) changed = true;
    observed.set(ref.key, { ref, outcome: current.outcome });
    if (current.error) throw current.error;
    return current.bytes;
  }
  async function confirm() {
    for (const { ref, outcome } of observed.values()) {
      const current = await observe(ref);
      current.bytes?.fill(0);
      check(!changed && current.outcome === outcome, 'catalog-revision-conflict');
    }
  }
  return { binding: store.binding, read, confirm };
}

// The parity CLI and private reader both verify the catalog with two independent
// read-only snapshots and never create a transfer or plaintext directory.
export async function withKnowledgeReadSnapshot(c, compare, { current = false } = {}) {
  check(!current || canSaveDrafts(c), 'invalid-config');
  const protector = await keyProtector(c.keyringFile);
  let db;
  try {
    db = await connect(c.connection, c.socketPath !== undefined);
    const start = await loadKnowledgeReadSnapshot(db, c, undefined, current);
    const { catalog, originals } = start.data;
    const store = observedObjectReads(await openStore(c.objectRoot, start.marker));
    const byVersion = new Map(catalog.sources.map((row) => [row.versionId, row]));
    const byDigest = new Map(originals.map((entry) => [entry.digest, entry]));
    async function readOriginal(version) {
      const row = byVersion.get(version.versionId);
      const entry = row?.sourceAvailable && byDigest.get(row.contentSha256);
      check(entry, 'original-missing');
      let bytes;
      try {
        bytes = await readKnowledgeBytes(
          store,
          protector,
          {
            catalogId: c.catalogId,
            originalId: entry.id,
            kind: 'original',
          },
          entry.blob,
        );
        check(
          bytes.length === row.sizeBytes &&
            createHash('sha256').update(bytes).digest('hex') === row.contentSha256,
          'original-invalid',
        );
        assertSourceBytes(bytes, row.mimeType, row.fileName);
        return bytes;
      } catch (error) {
        bytes?.fill(0);
        check(
          false,
          error instanceof BlobStoreError && error.code === 'not_found'
            ? 'original-missing'
            : 'original-invalid',
        );
      }
    }

    const result = await compare({ catalog, readOriginal });
    await openStore(c.objectRoot, start.marker);
    await store.confirm();
    await loadKnowledgeReadSnapshot(db, c, start, current);
    return result;
  } finally {
    protector.dispose();
    if (db) await db.end();
  }
}

// The Web process never receives this connection or its storage keys. Each write
// uses the revision observed by the caller; the first imported catalog remains a prerequisite.
export async function createKnowledgeWebDraft(c, expectedRevision, input) {
  check(
    canSaveDrafts(c) &&
      Number.isSafeInteger(expectedRevision) &&
      expectedRevision >= c.expectedRevision,
    'invalid-config',
  );
  const protector = await keyProtector(c.keyringFile);
  let db;
  let stage;
  try {
    db = await connect(c.connection, true);
    // This lock lasts through COMMIT acknowledgement and object cleanup. The row
    // lock inside the transaction also serializes with offline catalog operations.
    await db.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [
      'knowledge-web-draft:' + c.catalogId,
    ]);
    await db.query('BEGIN READ WRITE');
    try {
      const origin = await verifyDatabase(db, c.connection);
      const {
        rows: [head],
      } = await db.query(
        'SELECT * FROM local_pilot_knowledge_catalogs WHERE catalog_id=$1 FOR UPDATE',
        [c.catalogId],
      );
      check(head, 'catalog-missing');
      const store = await openStore(
        c.objectRoot,
        markerFor(origin, c.catalogId, head.manifest_sha256),
      );
      stage = await openKnowledgeDraftStage(c.objectRoot, store);
      await stage.recover(db);
      if (Number(head.catalog_revision) !== expectedRevision)
        throw new LocalAlphaKnowledgeSourceCatalogError('stale_revision');
      const snapshot = await readSnapshot(db, c.catalogId, head);
      const { catalog, version } = prepareKnowledgeDraft(snapshot.catalog, input);
      if (
        Object.values(version).some((value) => typeof value === 'string' && !value.isWellFormed())
      )
        throw new LocalAlphaKnowledgeSourceCatalogError('invalid');
      catalogForTransfer(catalog); // Prove that the new revision can be opened by the existing Web reader.
      const existing = snapshot.originals.find((item) => item.digest === version.contentSha256);
      if (existing) {
        const bytes = await readKnowledgeBytes(
          store,
          protector,
          {
            catalogId: c.catalogId,
            originalId: existing.id,
            kind: 'original',
          },
          existing.blob,
        );
        try {
          check(bytes.equals(input.bytes), 'original-invalid');
        } finally {
          bytes.fill(0);
        }
      } else {
        const id = randomUUID();
        const blob = await stage.storeOriginal(
          protector,
          { catalogId: c.catalogId, originalId: id, kind: 'original' },
          input.bytes,
        );
        await insertOriginal(db, c.catalogId, { digest: version.contentSha256, id, blob });
      }
      // Imports preserve ordinal order. Retired versions can leave gaps; append
      // after the last ordinal when possible and reuse a free slot at capacity.
      const {
        rows: [slot],
      } = await db.query(
        `SELECT n FROM generate_series(0,255) n
         WHERE NOT EXISTS(SELECT 1 FROM local_pilot_knowledge_versions WHERE catalog_id=$1 AND ordinal=n)
         ORDER BY n <= (SELECT max(ordinal) FROM local_pilot_knowledge_versions WHERE catalog_id=$1), n
         LIMIT 1`,
        [c.catalogId],
      );
      check(slot, 'invalid-catalog');
      await insertVersion(db, c.catalogId, slot.n, version);
      // Migration 0030 increments revisions on UPDATE/DELETE of a version.
      // Inserts retain imported revisions, so advance the catalog exactly once here.
      await db.query(
        'UPDATE local_pilot_knowledge_catalogs SET catalog_revision=$2 WHERE catalog_id=$1',
        [c.catalogId, catalog.catalogRevision],
      );
      await db.query('COMMIT');
      // A failed cleanup can safely resume on the next write, even after a service restart.
      await stage.clear().catch(() => {});
      return { versionId: version.versionId, catalogRevision: catalog.catalogRevision };
    } catch (error) {
      // If COMMIT's reply was lost, keep the on-disk intent until a verified
      // connection can distinguish referenced generations from an aborted upload.
      await db.query('ROLLBACK');
      if (stage) await stage.recover(db);
      throw error;
    }
  } finally {
    protector.dispose();
    if (db) await db.end();
  }
}

// The remote upload occurs between these short transactions. Its pending record
// survives process loss, and only one transaction can authorize the initial upload.
export async function applyKnowledgeWebPublication(c, action, expectedCatalogRevision, input) {
  check(
    c.access === 'publish' &&
      (action === 'begin' || action === 'complete') &&
      Number.isSafeInteger(expectedCatalogRevision) &&
      expectedCatalogRevision >= c.expectedRevision,
    'invalid-config',
  );
  const db = await connect(c.connection, true);
  try {
    await db.query('BEGIN READ WRITE');
    const origin = await verifyDatabase(db, c.connection);
    const {
      rows: [head],
    } = await db.query(
      'SELECT * FROM local_pilot_knowledge_catalogs WHERE catalog_id=$1 FOR UPDATE',
      [c.catalogId],
    );
    check(head, 'catalog-missing');
    if (Number(head.catalog_revision) !== expectedCatalogRevision)
      throw new LocalAlphaKnowledgeSourceCatalogError('stale_revision');
    await openStore(c.objectRoot, markerFor(origin, c.catalogId, head.manifest_sha256));
    const snapshot = await readSnapshot(db, c.catalogId, head);
    const transition =
      action === 'begin' ? prepareKnowledgePublication : completeKnowledgePublication;
    const { catalog, version } = transition(snapshot.catalog, input, () => new Date(), true);
    catalogForTransfer(catalog);
    const updated = await db.query(
      'UPDATE local_pilot_knowledge_versions SET metadata=$4::jsonb WHERE catalog_id=$1 AND version_id=$2 AND record_revision=$3',
      [c.catalogId, version.versionId, input.expectedRevision, encodeVersion(version)],
    );
    check(updated.rowCount === 1, 'catalog-revision-conflict');
    // The 0030 version-update trigger has already advanced the catalog revision.
    const latched = await db.query(
      'UPDATE local_pilot_knowledge_catalogs SET governance_enabled=true WHERE catalog_id=$1 AND catalog_revision=$2',
      [c.catalogId, catalog.catalogRevision],
    );
    check(latched.rowCount === 1, 'catalog-revision-conflict');
    await db.query('COMMIT');
    return {
      versionId: version.versionId,
      recordRevision: version.recordRevision,
      catalogRevision: catalog.catalogRevision,
    };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await db.end();
  }
}

async function run(action, path) {
  check(action === 'import' || action === 'restore', 'invalid-command');
  const c = await jsonFile(path);
  await checkConfig(action, c, path);
  const protector = await keyProtector(c.keyringFile);
  let db;
  try {
    db = await connect(c.connection);
    const importing = action === 'import';
    await db.query(importing ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      const origin = await verifyDatabase(db, c.connection);
      // Also serialize the initial (absent-row) CAS. The schema's own release logic locks the catalog row.
      if (importing)
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          'knowledge-import:' + c.catalogId,
        ]);
      const head = (
        await db.query(
          'SELECT * FROM local_pilot_knowledge_catalogs WHERE catalog_id=$1' +
            (importing ? ' FOR UPDATE' : ''),
          [c.catalogId],
        )
      ).rows[0];
      let result;
      if (importing) {
        result = await importCatalog(db, c, protector, origin, head);
        await db.query('COMMIT');
      } else {
        check(
          head && Number(head.catalog_revision) === c.expectedRevision,
          'catalog-revision-conflict',
        );
        const snapshot = await readSnapshot(db, c.catalogId, head);
        const store = await openStore(
          c.objectRoot,
          markerFor(origin, c.catalogId, head.manifest_sha256),
        );
        await newOutput(c.output, async (stage) => {
          await materializeKnowledgeDirectory(
            c.catalogId,
            { ...snapshot, store },
            protector,
            stage,
          );
          await db.query('COMMIT');
        });
        result = receipt('restored', snapshot);
      }
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {});
      throw error;
    }
  } finally {
    protector.dispose();
    if (db) await db.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    check(process.argv.length === 4, 'invalid-command');
    process.stdout.write(JSON.stringify(await run(process.argv[2], process.argv[3])) + '\n');
  } catch (error) {
    process.stderr.write(JSON.stringify({ status: 'failed', code: diagnostic(error) }) + '\n');
    process.exitCode = 1;
  }
}
