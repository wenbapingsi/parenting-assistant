import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import {
  decodeStoredKnowledgeCatalog,
  MAX_CATALOG_BYTES,
  openLocalAlphaKnowledgeSourceCatalog,
} from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('./knowledge-transfer.mjs', import.meta.url));
const timestamp = '2025-01-01T01:02:03.000Z';

function oldVersion(index) {
  return {
    versionId: randomUUID(),
    sourceKey: 'synthetic-' + index,
    sourceType: 'official_standard',
    title: 'Synthetic guidance',
    versionLabel: 'v1',
    publisher: 'Synthetic publisher',
    documentNumber: null,
    publishedOn: null,
    effectiveOn: null,
    sourceUrl: null,
    status: 'withdrawn',
    recordRevision: 3,
    sourceAvailable: false,
    syncState: 'cleanup_complete',
    lastSyncAt: timestamp,
    contentSha256: '0'.repeat(64),
    objectName: null,
    fileName: 's.txt',
    mimeType: 'text/plain',
    sizeBytes: 1,
    createdAt: timestamp,
    engine: {
      provider: 'anythingllm',
      workspaceSlug: 'synthetic',
      documentLocation: 'x'.repeat(2000),
      documentName: 'y',
      managedTitle: 'withdrawn',
      publishedAt: timestamp,
    },
  };
}

test('valid near-limit v2 catalog with absent optional publishAttempt round-trips through the CLI', async (t) => {
  const source = {
    version: 2,
    catalogRevision: 1000,
    governanceEnabled: true,
    sources: Array.from({ length: 256 }, (_, index) => oldVersion(index)),
  };
  // Fill existing fields within their per-field limits; materializing 256 defaults would overflow.
  let remaining = MAX_CATALOG_BYTES - 10 - Buffer.byteLength(JSON.stringify(source));
  for (const version of source.sources) {
    const added = Math.min(2000, remaining);
    version.engine.documentName += 'y'.repeat(added);
    remaining -= added;
  }
  assert.equal(remaining, 0);
  const raw = Buffer.from(JSON.stringify(source));
  assert.equal(raw.byteLength, MAX_CATALOG_BYTES - 10);
  const baseline = decodeStoredKnowledgeCatalog(raw).catalog;
  assert.ok(Buffer.byteLength(JSON.stringify(baseline)) > MAX_CATALOG_BYTES);

  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-knowledge-compat-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceRoot = join(root, 'legacy'),
    bundle = join(root, 'bundle'),
    output = join(root, 'restored');
  await mkdir(join(sourceRoot, 'objects'), { recursive: true, mode: 0o700 });
  await writeFile(join(sourceRoot, 'catalog.json'), raw, { mode: 0o600 });
  const keyringFile = join(root, 'keys.json'),
    catalogId = randomUUID();
  await writeFile(
    keyringFile,
    JSON.stringify({
      activeKeyId: 'test',
      fingerprintKeyId: 'test',
      keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 19).toString('base64url') }],
    }),
    { mode: 0o600 },
  );

  async function command(action, config) {
    const path = join(root, action + '.json');
    await writeFile(path, JSON.stringify({ keyringFile, catalogId, ...config }), { mode: 0o600 });
    const { stdout } = await run(process.execPath, [cli, action, path], {
      env: { LANG: 'C', LC_ALL: 'C' },
      timeout: 30_000,
    });
    return JSON.parse(stdout);
  }
  const exported = await command('export', { sourceRoot, output: bundle });
  assert.equal(exported.versions, source.sources.length);
  assert.equal(exported.originals, 0);
  const restored = await command('restore', { bundle, output, expectedSha256: exported.sha256 });
  assert.equal(restored.status, 'restored');
  assert.equal(restored.versions, exported.versions);
  const recovered = await readFile(join(output, 'catalog.json'));
  assert.ok(recovered.byteLength <= MAX_CATALOG_BYTES);
  assert.deepEqual(decodeStoredKnowledgeCatalog(recovered).catalog, baseline);
  assert.deepEqual(await readFile(join(sourceRoot, 'catalog.json')), raw);

  const catalog = await openLocalAlphaKnowledgeSourceCatalog({ root: output });
  t.after(() => catalog.dispose());
  assert.equal(catalog.catalogRevision(), source.catalogRevision);
  assert.equal(catalog.governanceEnabled(), true);
  assert.ok(
    catalog.list().every((entry) => entry.status === 'withdrawn' && !entry.sourceAvailable),
  );
  assert.equal(catalog.hasPublishedSources(), false);
});
