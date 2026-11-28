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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { decodeTransferCatalog, openTransferSource } from './knowledge-catalog-transfer-source.js';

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
