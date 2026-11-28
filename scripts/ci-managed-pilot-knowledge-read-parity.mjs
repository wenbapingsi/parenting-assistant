import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { URL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openLocalAlphaKnowledgeSourceCatalog } from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';

import { verifyKnowledgeWebRead } from './ci-managed-pilot-knowledge-web-read.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('./knowledge-read-parity.mjs', import.meta.url));
const cas = (version) => ({
  versionId: version.versionId,
  expectedRevision: version.recordRevision,
});
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Compare identities and content across an actual CLI process. Ignore access times from reads.
async function directoryState(root) {
  const result = [];
  async function walk(name) {
    const path = join(root, name);
    const st = await lstat(path, { bigint: true });
    result.push([
      name,
      st.ino,
      st.mode,
      st.mtimeNs,
      st.ctimeNs,
      st.isFile() ? sha(await readFile(path)) : null,
    ]);
    if (st.isDirectory()) {
      for (const entry of (await readdir(path)).sort()) await walk(join(name, entry));
    }
  }
  await walk('.');
  return result;
}

export async function verifyKnowledgeReadParity({
  root,
  owner,
  keyringFile,
  connection,
  file,
  command,
  transfer,
  postgres,
}) {
  const catalogId = randomUUID();
  const sourceRoot = join(root, 'parity-source');
  const objectRoot = join(root, 'parity-objects');
  const bundle = join(root, 'parity-bundle');
  const catalogPath = join(sourceRoot, 'catalog.json');
  const cfg = { keyringFile, catalogId };
  let now = Date.UTC(2024, 0, 1);
  const catalog = await openLocalAlphaKnowledgeSourceCatalog({
    root: sourceRoot,
    testOnlyNow: () => new Date((now += 1000)),
  });
  const bytes = Buffer.from('Private synthetic knowledge bytes for J1 parity.');
  const workspace = 'parity-synthetic';
  const sourceKey = 'private-synthetic-guide';
  const title = 'Synthetic internal title for parity';
  const alias = 'synthetic-private-alias';
  async function draft(key, versionLabel, contents = bytes) {
    return catalog.createDraft({
      sourceKey: key,
      versionLabel,
      title,
      sourceType: 'official_standard',
      publisher: 'Synthetic private publisher',
      mimeType: 'text/plain',
      bytes: contents,
      fileName: key + '.txt',
      approvedForKnowledge: true,
    });
  }
  async function publish(row, target, name) {
    const attempt = await catalog.beginPublication({ ...cas(row), workspaceSlug: target });
    attempt.bytes.fill(0);
    return catalog.completePublication({
      ...cas(attempt.version),
      workspaceSlug: target,
      managedTitle: attempt.managedTitle,
      documentName: name,
      documentLocation: 'private/' + name + '.json',
    });
  }
  let current, earlier, other, withdrawn, unpublished;
  try {
    earlier = await publish(await draft(sourceKey, '1'), workspace, 'synthetic-old-alias');
    current = await publish(await draft(sourceKey, '2'), workspace, alias);
    other = await publish(
      await draft('synthetic-other-workspace', '1'),
      'other-parity-space',
      alias,
    );
    const retired = await publish(
      await draft('synthetic-withdrawn', '1', Buffer.from('retired synthetic source')),
      workspace,
      'withdrawn-synthetic-alias',
    );
    withdrawn = await catalog.completeWithdrawal(
      cas((await catalog.beginWithdrawal(cas(retired))).version),
    );
    unpublished = await draft('synthetic-draft', '1', Buffer.from('unpublished synthetic source'));
  } finally {
    catalog.dispose();
  }
  const originalCatalog = await readFile(catalogPath);
  const state = JSON.parse(originalCatalog);
  const expectedRevision = state.catalogRevision;
  const parity = { ...cfg, expectedRevision, sourceRoot, objectRoot, connection };
  const exported = await command(transfer, 'export', { ...cfg, sourceRoot, output: bundle });
  await command(postgres, 'import', {
    ...cfg,
    expectedRevision,
    objectRoot,
    connection,
    bundle,
    expectedSha256: exported.sha256,
  });
  const cipher = (
    await owner.query(
      'SELECT namespace_id,object_key,object_version FROM local_pilot_knowledge_parts WHERE catalog_id=$1 AND content_sha256=$2',
      [catalogId, current.contentSha256],
    )
  ).rows[0];
  const activeChunk = join(
    objectRoot,
    'objects',
    cipher.namespace_id + '.' + cipher.object_key,
    cipher.object_version,
  );
  const originalPath = join(
    sourceRoot,
    'objects',
    state.sources.find((row) => row.versionId === current.versionId).objectName,
  );
  // The public file catalog deliberately has an unrelated orphan. An ordinary Web open may remove it.
  await writeFile(join(sourceRoot, 'objects', 'unreferenced-test-sentinel'), 'leave this alone', {
    mode: 0o600,
    flag: 'wx',
  });

  async function readState() {
    const tables = [];
    for (const suffix of ['catalogs', 'versions', 'originals', 'parts', 'cleanup']) {
      const { rows } = await owner.query(
        'SELECT xmin::text AS txn,to_jsonb(t) AS data FROM local_pilot_knowledge_' +
          suffix +
          ' t WHERE catalog_id=$1 ORDER BY to_jsonb(t)::text COLLATE "C"',
        [catalogId],
      );
      tables.push(rows);
    }
    return [await directoryState(sourceRoot), await directoryState(objectRoot), tables];
  }
  async function report(status, overrides = {}) {
    const config = { ...parity, ...overrides };
    const path = await file(randomUUID() + '.json', JSON.stringify(config));
    let result;
    try {
      result = await run(process.execPath, [cli, path], {
        env: { LC_ALL: 'C', LANG: 'C' },
        timeout: 30_000,
      });
      assert.equal(status, 'matched');
    } catch (error) {
      assert.equal(error.code, { different: 2, stale: 3 }[status], error.stderr);
      result = error;
    }
    assert.equal(result.stderr, '');
    for (const secret of [
      title,
      alias,
      bytes.toString('utf8'),
      sourceKey,
      current.contentSha256,
      root,
      workspace,
      cipher.object_key,
    ])
      assert.ok(
        !result.stdout.includes(secret),
        'parity output contains source material or storage coordinates',
      );
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.status, status);
    assert.equal(receipt.expectedRevision, config.expectedRevision);
    assert.ok(Array.isArray(receipt.differences));
    if (status !== 'different') assert.deepEqual(receipt.differences, []);
    return receipt.differences;
  }
  async function check(status, overrides = {}) {
    const before = await readState();
    const differences = await report(status, overrides);
    assert.deepEqual(await readState(), before);
    return differences;
  }
  const assertFinding = (items, id, field, kind) =>
    assert.ok(
      items.some((d) => d.versionId === id && d.field === field && (!kind || d.kind === kind)),
      'missing ' + field + ' difference for ' + id,
    );
  const shared = [earlier.versionId, current.versionId, other.versionId];
  await check('matched');
  await check('stale', { expectedRevision: expectedRevision + 1 });
  // A missing row or a newly discovered row does not reorder any common version.
  const addition = {
    ...state.sources.find((row) => row.status === 'draft'),
    sourceKey: 'synthetic-file-only',
    versionId: randomUUID(),
  };
  const partial = state.sources
    .filter((row) => row.versionId !== earlier.versionId)
    .concat(addition);
  await writeFile(catalogPath, JSON.stringify({ ...state, sources: partial }));
  try {
    const differences = await check('different');
    assertFinding(differences, earlier.versionId, 'list.version', 'postgres-only');
    assertFinding(differences, addition.versionId, 'list.version', 'file-only');
    assert.ok(!differences.some((d) => d.field === 'list.order'));
  } finally {
    await writeFile(catalogPath, originalCatalog);
  }

  const sorted = JSON.parse(originalCatalog);
  const first = sorted.sources.find((row) => row.versionId === earlier.versionId);
  const second = sorted.sources.find((row) => row.versionId === current.versionId);
  [first.createdAt, second.createdAt] = [second.createdAt, first.createdAt];
  await writeFile(catalogPath, JSON.stringify(sorted));
  try {
    const differences = await check('different');
    assert.deepEqual(
      differences
        .filter((d) => d.field === 'list.order')
        .map((d) => d.versionId)
        .sort(),
      [first.versionId, second.versionId].sort(),
    );
  } finally {
    await writeFile(catalogPath, originalCatalog);
  }
  const edited = JSON.parse(originalCatalog);
  const editedCurrent = edited.sources.find((row) => row.versionId === current.versionId);
  editedCurrent.title = 'changed synthetic heading';
  const replacement = Buffer.from(bytes);
  replacement[1] ^= 1;
  editedCurrent.contentSha256 = sha(replacement);
  editedCurrent.objectName = editedCurrent.contentSha256 + '.txt';
  const alternatePath = join(sourceRoot, 'objects', editedCurrent.objectName);
  await writeFile(alternatePath, replacement, { mode: 0o600, flag: 'wx' });
  // Two good, same-length downloads can disagree. Both engine workspaces still have a published document.
  editedCurrent.engine.documentName = 'changed-synthetic-alias';
  await writeFile(catalogPath, JSON.stringify(edited));
  try {
    const differences = await check('different');
    assertFinding(differences, current.versionId, 'list.title');
    assertFinding(differences, current.versionId, 'download.bytes', 'mismatch');
    assert.ok(
      differences.some((d) => d.versionId === current.versionId && d.field.startsWith('citation.')),
    );
  } finally {
    await writeFile(catalogPath, originalCatalog);
    await unlink(alternatePath);
  }

  const corrupted = Buffer.from(bytes);
  corrupted[0] ^= 1;
  await writeFile(originalPath, corrupted);
  try {
    const differences = await check('different');
    for (const id of shared) assertFinding(differences, id, 'download.bytes', 'file-unreadable');
  } finally {
    await writeFile(originalPath, bytes);
  }

  const held = join(root, 'parity-held-chunk');
  await rename(activeChunk, held);
  try {
    const differences = await check('different');
    for (const id of shared)
      assertFinding(differences, id, 'download.bytes', 'postgres-unreadable');
    assert.ok(differences.every((d) => d.versionId !== withdrawn.versionId));
    await writeFile(originalPath, corrupted);
    try {
      const both = await check('different');
      for (const id of shared) assertFinding(both, id, 'download.bytes', 'both-unreadable');
    } finally {
      await writeFile(originalPath, bytes);
    }
  } finally {
    await rename(held, activeChunk);
  }
  await check('matched');

  // Pin a read after it took its snapshots and before it can finish listing the parts.
  async function staleDuringRead(change) {
    await owner.query('BEGIN');
    await owner.query('LOCK TABLE local_pilot_knowledge_parts IN ACCESS EXCLUSIVE MODE');
    const checking = report('stale').then(
      () => null,
      (error) => error,
    );
    try {
      let blocked = false;
      for (let n = 0; n < 200 && !blocked; n++) {
        blocked = (
          await owner.query(`SELECT EXISTS(SELECT FROM pg_locks
        WHERE relation='local_pilot_knowledge_parts'::regclass AND NOT granted AND mode='AccessShareLock'
        AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS blocked`)
        ).rows[0].blocked;
        if (!blocked) await delay(50);
      }
      assert.ok(blocked, 'read-only command did not reach the parts lookup');
      await change();
      await owner.query('COMMIT');
    } finally {
      await owner.query('ROLLBACK');
    }
    const failure = await checking;
    if (failure) throw failure;
  }
  try {
    await staleDuringRead(() =>
      writeFile(catalogPath, JSON.stringify({ ...state, catalogRevision: expectedRevision + 1 })),
    );
  } finally {
    await writeFile(catalogPath, originalCatalog);
  }
  await staleDuringRead(() =>
    owner.query(
      'UPDATE local_pilot_knowledge_catalogs SET catalog_revision=catalog_revision+1 WHERE catalog_id=$1',
      [catalogId],
    ),
  );
  await verifyKnowledgeWebRead({
    root,
    owner,
    file,
    readerConfig: { ...cfg, connection, expectedRevision: expectedRevision + 1, objectRoot },
    expected: {
      current: current.versionId,
      earlier: earlier.versionId,
      other: other.versionId,
      draft: unpublished.versionId,
      withdrawn: withdrawn.versionId,
    },
    bytes,
    workspace,
    alias,
    async publicationConfig(sourceRoot) {
      const catalogId = randomUUID();
      const bundle = join(root, 'publication-bundle');
      const objectRoot = join(root, 'publication-objects');
      const cfg = { catalogId, keyringFile, connection, expectedRevision: 1, objectRoot };
      const exported = await command(transfer, 'export', {
        catalogId,
        keyringFile,
        sourceRoot,
        output: bundle,
      });
      await command(postgres, 'import', { ...cfg, bundle, expectedSha256: exported.sha256 });
      return cfg;
    },
    async restoreCatalog(revision) {
      const output = join(root, 'restored-web-drafts');
      await command(postgres, 'restore', {
        ...cfg,
        connection,
        objectRoot,
        expectedRevision: revision,
        output,
      });
      return openLocalAlphaKnowledgeSourceCatalog({ root: output });
    },
  });
  process.stdout.write(
    'J1: file and PostgreSQL Web read projections matched on a synthetic lifecycle; the real read-only CLI reported public-field, citation and original-byte discrepancies, detected file and database changes during a read and preserved both stores.\n',
  );
}
