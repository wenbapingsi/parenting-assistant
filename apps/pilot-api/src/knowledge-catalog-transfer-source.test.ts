import { createHash } from 'node:crypto';
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import type * as FsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  decodeTransferCatalog,
  openKnowledgeParitySource,
  openTransferSource,
} from './knowledge-catalog-transfer-source.js';

import { createKnowledgeReadView, knowledgeCitationProbes } from './knowledge-catalog-read-view.js';

const race = vi.hoisted(() => ({
  afterStat: undefined as ((path: unknown) => Promise<void>) | undefined,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>();
  return {
    ...fs,
    lstat: async (...args: Parameters<typeof fs.lstat>) => {
      const observed = await fs.lstat(...args);
      await race.afterStat?.(args[0]);
      return observed;
    },
  };
});

const roots: string[] = [];
const text = Buffer.from('synthetic standard');
const digest = createHash('sha256').update(text).digest('hex');
const entry = {
  versionId: '00000000-0000-4000-8000-000000000001',
  sourceKey: 'standard',
  sourceType: 'official_standard',
  versionLabel: 'v1',
  title: 'Synthetic standard',
  publisher: 'Synthetic publisher',
  documentNumber: null,
  publishedOn: null,
  effectiveOn: null,
  sourceUrl: null,
  status: 'draft',
  contentSha256: digest,
  objectName: digest + '.txt',
  fileName: 'source.txt',
  mimeType: 'text/plain',
  sizeBytes: text.byteLength,
  createdAt: '2026-11-27T00:00:00.000Z',
  engine: null,
};
const raw = (sources: unknown[]) => Buffer.from(JSON.stringify({ version: 1, sources }));
const duplicate = {
  ...entry,
  versionId: '00000000-0000-4000-8000-000000000002',
  versionLabel: 'v2',
};
const objectPath = (root: string) => join(root, 'objects', entry.objectName);

async function fixture(catalog = raw([entry])) {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'pa-transfer-source-')));
  roots.push(temp);
  const root = join(temp, 'catalog');
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, 'objects'), { mode: 0o700 });
  await writeFile(join(root, 'catalog.json'), catalog, { mode: 0o600 });
  await writeFile(objectPath(root), text, { mode: 0o600 });
  return root;
}

afterEach(async () => {
  race.afterStat = undefined;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it('normalizes a legacy snapshot in memory, preserving shared references, source files and orphans', async () => {
  const markdown = {
    ...duplicate,
    versionId: '00000000-0000-4000-8000-000000000003',
    versionLabel: 'v3',
    mimeType: 'text/markdown',
    objectName: digest + '.md',
    fileName: 'source.md',
  };
  const bytes = raw([entry, duplicate, markdown]);
  const root = await fixture(bytes);
  const orphan = '0'.repeat(64) + '.txt';
  await writeFile(join(root, 'objects', orphan), 'orphan', { mode: 0o600 });
  await writeFile(join(root, 'objects', markdown.objectName), text, { mode: 0o600 });
  const source = await openTransferSource(root);
  expect(source.catalog).toMatchObject({
    version: 2,
    catalogRevision: 1,
    governanceEnabled: false,
  });
  for (const item of source.catalog.sources) {
    expect(item.publishAttempt).toBeNull();
    expect(await source.readOriginal(item)).toEqual(text);
  }
  await source.confirmUnchanged();
  expect(await readFile(join(root, 'catalog.json'))).toEqual(bytes);
  expect(await readdir(join(root, 'objects'))).toContain(orphan);
});

it('refuses ambiguous identities, conflicting shared references and cross-MIME object names', () => {
  for (const bad of [
    { ...duplicate, versionId: entry.versionId },
    { ...duplicate, versionLabel: entry.versionLabel },
    { ...duplicate, sizeBytes: text.length + 1 },
    { ...duplicate, objectName: digest + '.md' },
    { ...duplicate, fileName: 'other.pdf' },
  ])
    expect(() => decodeTransferCatalog(raw([entry, bad]))).toThrow(
      'invalid-knowledge-transfer-source',
    );
});

it('rejects missing, non-private and linked inputs before they can enter a transfer', async () => {
  const root = await fixture();
  const path = objectPath(root);
  const missing = join(root, 'missing');
  await expect(openTransferSource(missing)).rejects.toThrow('invalid-knowledge-transfer-source');
  await chmod(path, 0o644);
  await expect(openTransferSource(root)).rejects.toThrow('invalid-knowledge-transfer-source');
  await chmod(path, 0o600);
  await link(path, missing);
  await expect(openTransferSource(root)).rejects.toThrow('invalid-knowledge-transfer-source');
  await rm(path);
  await symlink(missing, path);
  await expect(openTransferSource(root)).rejects.toThrow('invalid-knowledge-transfer-source');
  await rm(path);
  await expect(openTransferSource(root)).rejects.toThrow('invalid-knowledge-transfer-source');
});

it('detects corrupted bytes and catalog replacement even with identical contents', async () => {
  const root = await fixture();
  await writeFile(objectPath(root), Buffer.alloc(text.length, 65));
  const source = await openTransferSource(root);
  await expect(source.readOriginal(source.catalog.sources[0]!)).rejects.toThrow(
    'invalid-knowledge-transfer-source',
  );
  const path = join(root, 'catalog.json');
  await writeFile(join(root, 'replacement'), await readFile(path), { mode: 0o600 });
  await rename(join(root, 'replacement'), path);
  await expect(source.confirmUnchanged()).rejects.toThrow('invalid-knowledge-transfer-source');
});

it('keeps stable missing and damaged originals local to their version and invalidates a changed file snapshot', async () => {
  const bytes = raw([entry, duplicate]);
  const root = await fixture(bytes);
  const path = objectPath(root);
  await rm(path);
  const missing = await openKnowledgeParitySource(root);
  const view = createKnowledgeReadView(missing.catalog, missing.readOriginal);
  expect(view.list().map((row) => row.versionId)).toEqual([entry.versionId, duplicate.versionId]);
  for (const row of view.list())
    await expect(view.sourceMaterial(row.versionId)).rejects.toThrow(
      'invalid-knowledge-transfer-source',
    );
  await missing.confirmUnchanged();
  await writeFile(path, Buffer.alloc(text.length, 65), { mode: 0o600 });
  await expect(missing.confirmUnchanged()).rejects.toMatchObject({
    code: 'KNOWLEDGE_PARITY_SOURCE_CHANGED',
  });
  const damaged = await openKnowledgeParitySource(root);
  await expect(damaged.readOriginal(damaged.catalog.sources[0]!)).rejects.toThrow(
    'invalid-knowledge-transfer-source',
  );
  await damaged.confirmUnchanged();
  await writeFile(path, text);
  await expect(damaged.confirmUnchanged()).rejects.toMatchObject({
    code: 'KNOWLEDGE_PARITY_SOURCE_CHANGED',
  });
  expect(await readFile(join(root, 'catalog.json'))).toEqual(bytes);
});

it('reports stale when the catalog is replaced during an original pin, but rejects a previously invalid catalog', async () => {
  const root = await fixture();
  const catalogPath = join(root, 'catalog.json');
  const replacement = join(root, 'next.json');
  await writeFile(replacement, raw([entry]), { mode: 0o600 });
  race.afterStat = async (path) => {
    if (path === objectPath(root)) {
      race.afterStat = undefined;
      await rename(replacement, catalogPath);
    }
  };
  await expect(openKnowledgeParitySource(root)).rejects.toMatchObject({
    code: 'KNOWLEDGE_PARITY_SOURCE_CHANGED',
  });
  expect(race.afterStat).toBeUndefined();
  await writeFile(catalogPath, 'invalid JSON');
  await expect(openKnowledgeParitySource(root)).rejects.toThrow(
    'invalid-knowledge-transfer-source',
  );
});

it('preserves Web list order, released-original denial and citation eligibility across aliases and workspaces', async () => {
  const engine = {
    provider: 'anythingllm',
    managedTitle: 'Synthetic managed title',
    documentName: 'display.json',
    documentLocation: 'external/location.json',
    workspaceSlug: 'a',
    publishedAt: entry.createdAt,
  };
  const file = decodeTransferCatalog(
    raw([
      { ...entry, status: 'published', engine },
      { ...duplicate, status: 'superseded', engine, createdAt: '2026-11-28T00:00:00.000Z' },
    ]),
  );
  const changed = structuredClone(file);
  changed.sources[0]!.engine!.workspaceSlug = 'b';
  changed.sources[0]!.engine!.documentName = 'new-display.json';
  const tombstone = changed.sources[1]!;
  tombstone.status = 'withdrawn';
  tombstone.syncState = 'cleanup_complete';
  tombstone.sourceAvailable = false;
  tombstone.objectName = null;
  const db = decodeTransferCatalog(Buffer.from(JSON.stringify(changed)));
  const a = createKnowledgeReadView(file, async () => text);
  const b = createKnowledgeReadView(db, async () => {
    throw new Error('unexpected-backend-read');
  });
  expect(a.list().map((row) => row.versionId)).toEqual([duplicate.versionId, entry.versionId]);
  expect(a.governanceEnabled()).toBe(true);
  expect(a.catalogRevision()).toBe(1);
  expect(await a.sourceMaterial(duplicate.versionId)).toMatchObject({
    bytes: text,
    fileName: 'source.txt',
    mimeType: 'text/plain',
  });
  await expect(b.sourceMaterial(duplicate.versionId)).rejects.toMatchObject({
    reason: 'not_allowed',
  });
  const probes = [...knowledgeCitationProbes(file, db)];
  expect(new Set(probes.map((p) => JSON.stringify(p))).size).toBe(probes.length);
  for (const [workspace, reader, name] of [
    ['a', a, 'display.json'],
    ['b', b, 'new-display.json'],
  ] as const) {
    for (const alias of [
      name,
      engine.managedTitle,
      'location.json',
      `pakb-${entry.versionId}.txt`,
    ]) {
      expect(probes).toContainEqual(
        expect.objectContaining({
          versionId: entry.versionId,
          documentName: alias,
          workspaceSlug: workspace,
        }),
      );
      expect(reader.resolvePublishedDocument(alias, workspace)?.versionId).toBe(entry.versionId);
    }
    expect(reader.resolvePublishedDocument(name, workspace === 'a' ? 'b' : 'a')).toBeUndefined();
    expect(
      reader.resolvePublishedDocument(`pakb-${duplicate.versionId}.txt`, workspace),
    ).toBeUndefined();
  }
  expect(probes.some((p) => p.field.startsWith('citation.outsideWorkspace.'))).toBe(true);
  expect(probes.some((p) => p.field === 'citation.unknownDocument')).toBe(true);
});
