import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openLocalAlphaKnowledgeSourceCatalog } from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('./knowledge-transfer.mjs', import.meta.url));
const workspaceSlug = 'synthetic-standards';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const cas = (version) => ({
  versionId: version.versionId,
  expectedRevision: version.recordRevision,
});
const encoded = (data) => JSON.stringify(data) + '\n';

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-knowledge-transfer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function save(name, bytes) {
    const path = join(root, name);
    await writeFile(path, bytes, { mode: 0o600, flag: 'wx' });
    return path;
  }
  async function keyFile(name, value) {
    const key = { keyId: 'test', masterKey: Buffer.alloc(32, value).toString('base64url') };
    return save(name, encoded({ activeKeyId: 'test', fingerprintKeyId: 'test', keys: [key] }));
  }
  const keyringFile = await keyFile('test-keyring.json', 69);
  const catalogId = randomUUID();
  const sourceRoot = join(root, 'source'),
    bundle = join(root, 'bundle');
  async function command(action, config) {
    const file = await save(randomUUID() + '.json', encoded(config));
    const { stdout } = await run(process.execPath, [cli, action, file], {
      env: { LANG: 'C', LC_ALL: 'C' },
      timeout: 30000,
    });
    return JSON.parse(stdout);
  }
  return {
    root,
    sourceRoot,
    bundle,
    keyFile,
    export: () => command('export', { sourceRoot, output: bundle, keyringFile, catalogId }),
    restore: (output, expectedSha256, overrides = {}) =>
      command('restore', { bundle, output, keyringFile, catalogId, expectedSha256, ...overrides }),
  };
}

function draftInput(sourceKey, versionLabel, mimeType, bytes) {
  const extension = mimeType === 'text/plain' ? 'txt' : 'md';
  return {
    sourceKey,
    versionLabel,
    title: '合成参考资料 ' + sourceKey,
    sourceType: 'official_standard',
    publisher: '测试发布方',
    mimeType,
    bytes,
    fileName: sourceKey + '.' + extension,
    approvedForKnowledge: true,
  };
}
async function publish(catalog, draft, name) {
  const pending = await catalog.beginPublication({ ...cas(draft), workspaceSlug });
  pending.bytes.fill(0);
  return catalog.completePublication({
    ...cas(pending.version),
    workspaceSlug,
    managedTitle: pending.managedTitle,
    documentName: name + '-display',
    documentLocation: 'synthetic/remote/' + name + '.json',
  });
}

async function collectFiles(root) {
  const files = new Map();
  async function walk(dir) {
    for (const ent of await readdir(join(root, dir), { withFileTypes: true })) {
      const name = join(dir, ent.name);
      if (ent.isDirectory()) await walk(name);
      else {
        assert.ok(ent.isFile());
        files.set(name, await readFile(join(root, name)));
      }
    }
  }
  await walk('');
  return files;
}

test('offline round trip preserves versions, shared originals, citation decisions and unfinished publication', async (t) => {
  const f = await fixture(t);
  const source = await openLocalAlphaKnowledgeSourceCatalog({ root: f.sourceRoot });
  t.after(() => source.dispose());
  const originalMarker = 'SYNTHETIC-PRIVATE-KNOWLEDGE-ORIGINAL';
  const bytes = Buffer.from(originalMarker.repeat(16000)); // crosses the 512 KiB chunk boundary
  const first = await publish(
    source,
    await source.createDraft(draftInput('growth-standard', 'v1', 'text/plain', bytes)),
    'first',
  );
  const current = await publish(
    source,
    await source.createDraft(draftInput('growth-standard', 'v2', 'text/plain', bytes)),
    'current',
  );
  // Same bytes also have a distinct legacy filename and MIME type.
  const awaiting = await source.beginPublication({
    ...cas(await source.createDraft(draftInput('methods', 'v1', 'text/markdown', bytes))),
    workspaceSlug,
  });
  awaiting.bytes.fill(0);
  const withdrawn = await publish(
    source,
    await source.createDraft(
      draftInput('retired', 'v1', 'text/plain', Buffer.from('unique withdrawn original')),
    ),
    'retired',
  );
  const cleanup = await source.beginWithdrawal(cas(withdrawn));
  await source.completeWithdrawal(cas(cleanup.version));

  const before = await collectFiles(f.sourceRoot);
  const catalogPath = 'catalog.json';
  const metadata = JSON.parse(before.get(catalogPath));
  const beforeExport = source.list();
  const receipt = await f.export();
  assert.equal(receipt.status, 'exported');
  assert.equal(receipt.versions, 4);
  assert.equal(receipt.originals, 1);
  assert.match(receipt.sha256, /^[0-9a-f]{64}$/u);
  const archive = await collectFiles(f.bundle);
  assert.equal(hash(archive.get('manifest.json')), receipt.sha256);
  // This fixture contains one full-size first chunk across three references. Verify physical deduplication too.
  const fullChunks = [...archive.entries()].filter(
    ([name, data]) => name.startsWith('objects/') && data.length >= 512 * 1024,
  );
  assert.equal(fullChunks.length, 1);
  for (const [name, data] of archive) {
    for (const secret of [
      originalMarker,
      current.title,
      'synthetic/remote/current.json',
      current.versionId,
      current.contentSha256,
    ]) {
      assert.ok(
        !name.includes(secret) && !data.includes(Buffer.from(secret)),
        'private reference material in exported archive',
      );
    }
  }

  const output = join(f.root, 'returned');
  const restored = await f.restore(output, receipt.sha256);
  assert.equal(restored.status, 'restored');
  assert.equal(restored.versions, 4);
  assert.equal(restored.originals, 1);
  const recovered = await collectFiles(output);
  await assert.rejects(f.restore(output, receipt.sha256), { code: 1 });
  assert.deepEqual(await collectFiles(output), recovered);
  assert.deepEqual(JSON.parse(recovered.get(catalogPath)), metadata);
  for (const [name, data] of before) {
    if (name.startsWith('objects/')) assert.deepEqual(recovered.get(name), data);
  }
  const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root: output });
  t.after(() => reopened.dispose());
  assert.deepEqual(reopened.list(), beforeExport);
  assert.equal(reopened.catalogRevision(), source.catalogRevision());
  assert.equal(reopened.governanceEnabled(), true);
  for (const version of [first, current, awaiting.version])
    assert.deepEqual(Buffer.from((await reopened.sourceMaterial(version.versionId)).bytes), bytes);
  await assert.rejects(reopened.sourceMaterial(withdrawn.versionId), { reason: 'not_allowed' });
  for (const alias of ['current-display', 'current.json', 'pakb-' + current.versionId + '.txt']) {
    assert.equal(
      reopened.resolvePublishedDocument(alias, workspaceSlug)?.versionId,
      current.versionId,
    );
    assert.equal(reopened.resolvePublishedDocument(alias, 'elsewhere'), undefined);
  }
  for (const ineligible of ['first-display', 'retired-display', awaiting.managedTitle])
    assert.equal(reopened.resolvePublishedDocument(ineligible, workspaceSlug), undefined);
  const resumed = await reopened.beginPublication({ ...cas(awaiting.version), workspaceSlug });
  assert.equal(resumed.managedFileName, awaiting.managedFileName);
  assert.equal(resumed.managedTitle, awaiting.managedTitle);
  assert.equal(resumed.version.recordRevision, awaiting.version.recordRevision);
  assert.deepEqual(await collectFiles(f.sourceRoot), before);

  async function mustReject(name, overrides) {
    const target = join(f.root, name);
    await assert.rejects(f.restore(target, receipt.sha256, overrides), { code: 1 });
    await assert.rejects(readFile(join(target, 'catalog.json')), { code: 'ENOENT' });
  }
  await mustReject('wrong-key', { keyringFile: await f.keyFile('wrong-keyring.json', 70) });
  await mustReject('wrong-catalog', { catalogId: randomUUID() });
  await mustReject('wrong-receipt', { expectedSha256: '0'.repeat(64) });
  const [objectFile, ciphertext] = [...archive.entries()].find(([name]) =>
    name.startsWith('objects/'),
  );
  ciphertext[ciphertext.length - 1] ^= 1;
  await writeFile(join(f.bundle, objectFile), ciphertext);
  await mustReject('corrupt-copy');
  assert.deepEqual(await collectFiles(f.sourceRoot), before);
});

test('v1 published catalog is converted in the recovery target without upgrading its source', async (t) => {
  const f = await fixture(t);
  const dir = join(f.sourceRoot, 'objects');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const original = Buffer.from('%PDF-1.7 synthetic legacy reference');
  const contentSha256 = hash(original);
  const versionId = randomUUID();
  const engine = {
    provider: 'anythingllm',
    workspaceSlug,
    documentName: 'legacy-display',
    documentLocation: 'synthetic/legacy.json',
    managedTitle: '[PAKB:' + versionId + '] legacy reference',
    publishedAt: '2026-01-02T00:00:00.000Z',
  };
  const row = {
    versionId,
    sourceKey: 'legacy-standard',
    sourceType: 'official_standard',
    title: '合成旧版参考',
    versionLabel: 'legacy',
    publisher: '测试发布方',
    documentNumber: null,
    publishedOn: null,
    effectiveOn: null,
    sourceUrl: null,
    status: 'published',
    contentSha256,
    objectName: contentSha256 + '.pdf',
    fileName: 'legacy.pdf',
    mimeType: 'application/pdf',
    sizeBytes: original.length,
    createdAt: '2026-01-01T00:00:00.000Z',
    engine,
  };
  const legacy = encoded({ version: 1, sources: [row] });
  await writeFile(join(f.sourceRoot, 'catalog.json'), legacy, { mode: 0o600 });
  await writeFile(join(dir, row.objectName), original, { mode: 0o600 });

  const receipt = await f.export();
  const output = join(f.root, 'returned');
  await f.restore(output, receipt.sha256);
  assert.equal(await readFile(join(f.sourceRoot, 'catalog.json'), 'utf8'), legacy);
  const migrated = JSON.parse(await readFile(join(output, 'catalog.json'), 'utf8'));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.sources.length, 1);
  assert.deepEqual(migrated.sources[0].engine, engine);
  const catalog = await openLocalAlphaKnowledgeSourceCatalog({ root: output });
  t.after(() => catalog.dispose());
  assert.equal(catalog.governanceEnabled(), true);
  const matching = catalog.resolvePublishedDocument('legacy-display', workspaceSlug);
  assert.equal(matching?.versionId, versionId);
  assert.equal(matching.recordRevision, 1);
  assert.equal(matching.syncState, 'indexed');
  assert.deepEqual(Buffer.from((await catalog.sourceMaterial(versionId)).bytes), original);
});

test('withdrawal cleanup resumes from failed and pending states and collects only the last shared file', async (t) => {
  const f = await fixture(t);
  const source = await openLocalAlphaKnowledgeSourceCatalog({ root: f.sourceRoot });
  t.after(() => source.dispose());
  const bytes = Buffer.from('shared synthetic withdrawal source');
  async function withdraw(sourceKey) {
    const version = await publish(
      source,
      await source.createDraft(draftInput(sourceKey, 'v1', 'text/plain', bytes)),
      sourceKey,
    );
    return (await source.beginWithdrawal(cas(version))).version;
  }
  const failed = await source.failWithdrawal(cas(await withdraw('needs-retry')));
  const pending = await withdraw('awaiting-cleanup');
  const before = await collectFiles(f.sourceRoot);
  const receipt = await f.export();
  assert.equal(receipt.versions, 2);
  assert.equal(receipt.originals, 1);
  const output = join(f.root, 'withdrawal-recovery');
  // Independent operators can race to choose the same new directory. The loser must leave the winner intact.
  const attempts = await Promise.allSettled([
    f.restore(output, receipt.sha256),
    f.restore(output, receipt.sha256),
  ]);
  const successes = attempts.filter((result) => result.status === 'fulfilled');
  const refusals = attempts.filter((result) => result.status === 'rejected');
  assert.equal(successes.length, 1);
  assert.equal(refusals.length, 1);
  assert.equal(successes[0].value.status, 'restored');
  assert.equal(refusals[0].reason.code, 1);

  const recovered = await openLocalAlphaKnowledgeSourceCatalog({ root: output });
  t.after(() => recovered.dispose());
  assert.deepEqual(recovered.list(), source.list());
  const first = await recovered.withdrawalMaterial(cas(failed));
  const second = await recovered.withdrawalMaterial(cas(pending));
  assert.equal(first.version.syncState, 'cleanup_failed');
  assert.equal(second.version.syncState, 'cleanup_pending');
  for (const item of [first, second]) {
    assert.equal(
      recovered.resolvePublishedDocument(item.engine.documentName, workspaceSlug),
      undefined,
    );
    assert.deepEqual(
      Buffer.from((await recovered.sourceMaterial(item.version.versionId)).bytes),
      bytes,
    );
  }
  assert.equal(recovered.allowsKnowledgeEngineTarget('anythingllm', 'elsewhere'), false);
  const objectFile = join(output, 'objects', hash(bytes) + '.txt');
  const firstDone = await recovered.completeWithdrawal(cas(first.version));
  assert.equal(firstDone.syncState, 'cleanup_complete');
  assert.deepEqual(await readFile(objectFile), bytes);
  assert.deepEqual(
    Buffer.from((await recovered.sourceMaterial(second.version.versionId)).bytes),
    bytes,
  );
  const lastDone = await recovered.completeWithdrawal(cas(second.version));
  assert.equal(lastDone.syncState, 'cleanup_complete');
  await assert.rejects(readFile(objectFile), { code: 'ENOENT' });
  assert.equal(recovered.allowsKnowledgeEngineTarget('anythingllm', 'elsewhere'), true);
  assert.deepEqual(await collectFiles(f.sourceRoot), before);
});
