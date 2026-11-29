import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { openLocalAlphaKnowledgeSourceCatalog } from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';

import { rewindPushSubscriptions } from './fixtures/rewind-push-subscriptions.mjs';
import { verifyKnowledgeReadParity } from './ci-managed-pilot-knowledge-read-parity.mjs';

const run = promisify(execFile);
const transfer = fileURLToPath(new URL('./knowledge-transfer.mjs', import.meta.url));
const postgres = fileURLToPath(new URL('./knowledge-postgres.mjs', import.meta.url));
const cas = (row) => ({ versionId: row.versionId, expectedRevision: row.recordRevision });

export async function verifyKnowledgeCatalog({ owner, peer, schema, roles, port, database }) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-j1-knowledge-'));
  const catalogId = randomUUID(),
    workspaceSlug = 'synthetic-standards';
  const sourceRoot = join(root, 'source'),
    objectRoot = join(root, 'active-objects'),
    output = join(root, 'returned');
  async function file(name, content) {
    const path = join(root, name);
    await writeFile(path, content, { mode: 0o600, flag: 'wx' });
    return path;
  }
  async function command(cli, action, input, nodeArgs = []) {
    const cfg = await file(randomUUID() + '.json', JSON.stringify(input));
    const { stdout } = await run(process.execPath, [...nodeArgs, cli, action, cfg], {
      env: { LC_ALL: 'C', LANG: 'C' },
      timeout: 30000,
    });
    return JSON.parse(stdout);
  }
  const version = (status, catalogRevision, versions, originals) => ({
    status,
    catalogRevision,
    versions,
    originals,
  });
  const fail = (code) => (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '');
    if (code) assert.equal(JSON.parse(error.stderr).code, code);
    return true;
  };
  let source, restored;
  try {
    const keyringFile = await file(
      'keyring',
      JSON.stringify({
        activeKeyId: 'test',
        fingerprintKeyId: 'test',
        keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 7).toString('base64url') }],
      }),
    );
    const connection = {
      host: '127.0.0.1',
      port,
      database,
      schema,
      roles: Object.fromEntries(Object.entries(roles).map(([k, v]) => [k.toLowerCase(), v])),
      passwordFile: await file('password', roles.MIGRATOR + '-ci-only'),
    };
    await owner.connect();
    const counts = async () =>
      (
        await owner.query(`SELECT (SELECT count(*)::int FROM local_pilot_knowledge_catalogs) AS catalogs,
       (SELECT count(*)::int FROM local_pilot_knowledge_versions) AS versions,
       (SELECT count(*)::int FROM local_pilot_knowledge_originals) AS originals,
       (SELECT count(*)::int FROM local_pilot_knowledge_cleanup) AS cleanup`)
      ).rows[0];
    for (const role of [roles.RUNTIME, roles.ISSUER, roles.MAINTENANCE]) {
      const tables = (
        await owner.query(
          `SELECT c.relname, has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS allowed
        FROM pg_catalog.pg_class c WHERE c.relnamespace=$2::regnamespace AND c.relkind='r' AND starts_with(c.relname,'local_pilot_knowledge_')`,
          [role, schema],
        )
      ).rows;
      assert.equal(tables.length, 5);
      assert.ok(tables.every((t) => !t.allowed));
      const functions = (
        await owner.query(
          `SELECT has_function_privilege($1,p.oid,'EXECUTE') AS allowed
        FROM pg_catalog.pg_proc p WHERE p.pronamespace=$2::regnamespace AND starts_with(p.proname,'pa_local_pilot_knowledge_')`,
          [role, schema],
        )
      ).rows;
      assert.equal(functions.length, 3);
      assert.ok(functions.every((fn) => !fn.allowed));
    }
    source = await openLocalAlphaKnowledgeSourceCatalog({ root: sourceRoot });
    const draft = (sourceKey, bytes) =>
      source.createDraft({
        sourceKey,
        bytes,
        sourceType: 'official_standard',
        versionLabel: '1',
        title: sourceKey,
        publisher: 'synthetic publisher',
        mimeType: 'text/plain',
        fileName: sourceKey + '.txt',
        approvedForKnowledge: true,
      });
    const shared = Buffer.from('Synthetic knowledge original for J1.');
    const one = await draft('reference', shared);
    const pending = await source.beginPublication({ ...cas(one), workspaceSlug });
    const published = await source.completePublication({
      ...cas(pending.version),
      workspaceSlug,
      managedTitle: pending.managedTitle,
      documentName: 'reference-display',
      documentLocation: 'synthetic/reference.remote',
    });
    const unfinished = await source.beginPublication({
      ...cas(await draft('unfinished', shared)),
      workspaceSlug,
    });
    const multipart = Buffer.alloc(512 * 1024 + 7, 65);
    const first = await draft('discard-a', multipart),
      second = await draft('discard-b', multipart);
    const expectedRevision = source.catalogRevision();
    const bundle = join(root, 'archive');
    const cfg = { catalogId, keyringFile };
    const pg = { ...cfg, objectRoot, connection, expectedRevision };
    const snapshot = await command(transfer, 'export', { ...cfg, sourceRoot, output: bundle });
    const input = { ...pg, bundle, expectedSha256: snapshot.sha256 };
    const importSnapshot = (overrides) => command(postgres, 'import', { ...input, ...overrides });
    const restore = (overrides = {}) =>
      command(postgres, 'restore', { ...pg, output, ...overrides });
    assert.deepEqual(await counts(), { catalogs: 0, versions: 0, originals: 0, cleanup: 0 });
    await assert.rejects(
      importSnapshot({ expectedRevision: expectedRevision + 1 }),
      fail('catalog-revision-conflict'),
    );
    assert.deepEqual(await counts(), { catalogs: 0, versions: 0, originals: 0, cleanup: 0 });
    const legacy = join(root, 'legacy');
    await cp(sourceRoot, legacy, { recursive: true });
    const legacyCatalog = join(legacy, 'catalog.json');
    const legacyState = JSON.parse(await readFile(legacyCatalog, 'utf8'));
    legacyState.sources[0].title += '\ud800';
    await writeFile(legacyCatalog, JSON.stringify(legacyState));
    const legacyBundle = join(root, 'legacy-bundle');
    const legacyExport = await command(transfer, 'export', {
      ...cfg,
      sourceRoot: legacy,
      output: legacyBundle,
    });
    await assert.rejects(
      importSnapshot({ bundle: legacyBundle, expectedSha256: legacyExport.sha256 }),
      fail('unsupported-catalog-text'),
    );
    assert.deepEqual(await counts(), { catalogs: 0, versions: 0, originals: 0, cleanup: 0 });
    // Interrupt the real CLI after it inserted the catalog and parts, before its first version.
    await owner.query('BEGIN');
    await owner.query('LOCK TABLE local_pilot_knowledge_versions IN SHARE MODE');
    const interrupted = importSnapshot().then(
      () => null,
      (error) => error,
    );
    try {
      let blocked;
      for (let attempt = 0; !blocked && attempt < 100; attempt++) {
        const { rows } = await owner.query(`SELECT waiting.pid FROM pg_catalog.pg_locks waiting
          JOIN pg_catalog.pg_locks inserted USING(pid)
          WHERE NOT waiting.granted AND waiting.relation='local_pilot_knowledge_versions'::regclass
          AND waiting.mode='RowExclusiveLock' AND inserted.granted AND inserted.mode='RowExclusiveLock'
          AND inserted.relation='local_pilot_knowledge_parts'::regclass`);
        blocked = rows[0]?.pid;
        if (!blocked) await delay(100);
      }
      assert.ok(blocked, 'import must reach the versions insert after writing parts');
      assert.equal(
        (await owner.query('SELECT pg_cancel_backend($1) AS cancelled', [blocked])).rows[0]
          .cancelled,
        true,
      );
      assert.ok(fail()(await interrupted));
    } finally {
      await owner.query('ROLLBACK');
    }
    assert.deepEqual(await counts(), { catalogs: 0, versions: 0, originals: 0, cleanup: 0 });
    // Simulate the process exiting after publishing the object directory and before committing DB metadata.
    const pgModule = createRequire(import.meta.url).resolve('pg');
    const stopBeforeCommit = await file(
      'interrupt.cjs',
      `
      const { Client } = require(${JSON.stringify(pgModule)});
      const original = Client.prototype.query;
      Client.prototype.query = function (sql, ...args) {
        if (sql === 'COMMIT') process.exit(86);
        return original.call(this, sql, ...args);
      };
    `,
    );
    await assert.rejects(command(postgres, 'import', input, ['--require', stopBeforeCommit]), {
      code: 86,
    });
    assert.ok((await readFile(join(objectRoot, 'binding.json'))).length > 0);
    assert.deepEqual(await counts(), { catalogs: 0, versions: 0, originals: 0, cleanup: 0 });
    assert.deepEqual(await importSnapshot(), version('imported', expectedRevision, 4, 2));
    assert.deepEqual(await importSnapshot(), version('already-imported', expectedRevision, 4, 2));
    const object = (
      await owner.query(
        'SELECT namespace_id,object_key,object_version FROM local_pilot_knowledge_parts LIMIT 1',
      )
    ).rows[0];
    const objectPath = join(
      objectRoot,
      'objects',
      object.namespace_id + '.' + object.object_key,
      object.object_version,
    );
    const held = join(root, 'held-ciphertext');
    await rename(objectPath, held);
    try {
      await assert.rejects(importSnapshot(), fail());
    } finally {
      await rename(held, objectPath);
    }
    const intact = await readFile(objectPath);
    const damaged = Buffer.from(intact);
    damaged[0] ^= 0xff;
    await writeFile(objectPath, damaged);
    try {
      await assert.rejects(importSnapshot(), fail());
    } finally {
      await writeFile(objectPath, intact);
    }
    assert.deepEqual(await importSnapshot(), version('already-imported', expectedRevision, 4, 2));
    const alternate = join(root, 'alternate');
    const another = await command(transfer, 'export', { ...cfg, sourceRoot, output: alternate });
    assert.notEqual(another.sha256, snapshot.sha256);
    await assert.rejects(
      importSnapshot({ bundle: alternate, expectedSha256: another.sha256 }),
      fail('catalog-import-conflict'),
    );
    assert.deepEqual(await counts(), { catalogs: 1, versions: 4, originals: 2, cleanup: 0 });
    const down = await readFile(
      new URL(
        '../packages/db/pilot-migrations/0030_local_pilot_knowledge_catalog.down.sql',
        import.meta.url,
      ),
      'utf8',
    );
    await owner.query(
      `SELECT set_config('app.local_pilot_schema',$1,false),set_config('app.local_pilot_runtime_role',$2,false),
      set_config('app.local_pilot_issuer_role',$3,false),set_config('app.local_pilot_maintenance_role',$4,false)`,
      [schema, roles.RUNTIME, roles.ISSUER, roles.MAINTENANCE],
    );
    try {
      await rewindPushSubscriptions(owner, { keepTransactionOpen: true });
      const reviewDown = await readFile(
        new URL(
          '../packages/db/pilot-migrations/0033_local_pilot_report_review.down.sql',
          import.meta.url,
        ),
        'utf8',
      );
      await owner.query(reviewDown.replace(/^BEGIN;|COMMIT;\s*$/gu, ''));
      await owner.query(
        "DELETE FROM schema_migrations WHERE name='0033_local_pilot_report_review.up.sql'",
      );
      const uploadsDown = await readFile(
        new URL(
          '../packages/db/pilot-migrations/0032_local_pilot_report_uploads.down.sql',
          import.meta.url,
        ),
        'utf8',
      );
      await owner.query(uploadsDown.replace(/COMMIT;\s*$/u, ''));
      await owner.query(
        "DELETE FROM schema_migrations WHERE name='0032_local_pilot_report_uploads.up.sql'",
      );
      const jobsDown = await readFile(
        new URL(
          '../packages/db/pilot-migrations/0031_local_pilot_background_jobs.down.sql',
          import.meta.url,
        ),
        'utf8',
      );
      await owner.query(jobsDown.replace(/COMMIT;\s*$/u, ''));
      await owner.query(
        "DELETE FROM schema_migrations WHERE name='0031_local_pilot_background_jobs.up.sql'",
      );
      await assert.rejects(owner.query(down.replace(/^BEGIN;/u, '')), {
        code: '55000',
        message: /preserve knowledge catalogs/u,
      });
    } finally {
      await owner.query('ROLLBACK');
    }
    assert.deepEqual(await counts(), { catalogs: 1, versions: 4, originals: 2, cleanup: 0 });
    await rename(bundle, join(root, 'archived-elsewhere'));
    assert.deepEqual(await restore(), version('restored', expectedRevision, 4, 2));
    assert.deepEqual(
      JSON.parse(await readFile(join(output, 'catalog.json'), 'utf8')),
      JSON.parse(await readFile(join(sourceRoot, 'catalog.json'), 'utf8')),
    );
    restored = await openLocalAlphaKnowledgeSourceCatalog({ root: output });
    assert.deepEqual(restored.list(), source.list());
    assert.deepEqual(Buffer.from((await restored.sourceMaterial(one.versionId)).bytes), shared);
    assert.equal(
      restored.resolvePublishedDocument('reference-display', workspaceSlug)?.versionId,
      published.versionId,
    );
    assert.equal(restored.resolvePublishedDocument('reference-display', 'other'), undefined);
    assert.equal(
      (await restored.sourceMaterial(unfinished.version.versionId)).version.syncState,
      'publish_pending',
    );
    const parts = (
      await owner.query(
        'SELECT object_key, object_version FROM local_pilot_knowledge_parts WHERE content_sha256=$1 ORDER BY part_index',
        [first.contentSha256],
      )
    ).rows;
    assert.equal(parts.length, 2);
    const remove = async (db, id) =>
      assert.equal(
        (
          await db.query(
            'DELETE FROM local_pilot_knowledge_versions WHERE catalog_id=$1 AND version_id=$2',
            [catalogId, id],
          )
        ).rowCount,
        1,
      );
    await owner.query('BEGIN');
    await remove(owner, first.versionId);
    assert.deepEqual(await counts(), { catalogs: 1, versions: 3, originals: 2, cleanup: 0 });
    await remove(owner, second.versionId);
    assert.deepEqual(await counts(), { catalogs: 1, versions: 2, originals: 1, cleanup: 2 });
    await owner.query('ROLLBACK');
    assert.deepEqual(await counts(), { catalogs: 1, versions: 4, originals: 2, cleanup: 0 });
    // Both writers release different references to the same original at the same time.
    await peer.connect();
    await owner.query('BEGIN');
    await remove(owner, first.versionId);
    const finalRelease = remove(peer, second.versionId).then(
      () => null,
      (error) => error,
    );
    try {
      let blocked = false;
      for (let attempt = 0; !blocked && attempt < 100; attempt++) {
        blocked = (
          await owner.query('SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS blocked', [
            peer.processID,
          ])
        ).rows[0].blocked;
        if (!blocked) await delay(25);
      }
      assert.ok(blocked, 'second writer must serialize on the catalog revision');
      await owner.query('COMMIT');
    } finally {
      await owner.query('ROLLBACK');
      assert.equal(await finalRelease, null);
    }
    assert.deepEqual(
      (
        await owner.query(
          'SELECT object_key,object_version FROM local_pilot_knowledge_cleanup ORDER BY object_key',
        )
      ).rows,
      parts.sort((a, b) => a.object_key.localeCompare(b.object_key)),
    );
    await assert.rejects(
      restore({ output: join(root, 'stale') }),
      fail('catalog-revision-conflict'),
    );
    assert.deepEqual(
      await restore({ output: join(root, 'current'), expectedRevision: expectedRevision + 2 }),
      version('restored', expectedRevision + 2, 2, 1),
    );
    await verifyKnowledgeReadParity({
      root,
      owner,
      keyringFile,
      connection,
      file,
      command,
      transfer,
      postgres,
    });
    process.stdout.write(
      'J1: knowledge bundle imported, retried and independently restored with the original publication and citation state; stale snapshots, populated downgrade and application access refused; concurrent last-reference retirement and exact-part cleanup committed or rolled back together.\n',
    );
  } finally {
    restored?.dispose();
    source?.dispose();
    await Promise.all([owner.end(), peer.end()]);
    await rm(root, { recursive: true, force: true });
  }
}
