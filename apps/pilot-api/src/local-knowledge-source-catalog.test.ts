import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { createKnowledgeReadView } from './knowledge-catalog-read-view.js';

import { afterEach, describe, expect, it } from 'vitest';

import {
  LocalAlphaKnowledgeSourceCatalogError,
  openLocalAlphaKnowledgeSourceCatalog,
  completeKnowledgePublication,
  prepareKnowledgeDraft,
  prepareKnowledgePublication,
  publicationPreflightFor,
} from './local-knowledge-source-catalog.js';

const roots = new Set<string>();
const publicationOrigins = [undefined, 'http://[::1]:13001'];

afterEach(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
  roots.clear();
});

describe('LocalAlphaKnowledgeSourceCatalog', () => {
  it.each(publicationOrigins)('binds a first publication to its exact target (%s)', (origin) => {
    const now = () => new Date('2026-11-29T10:00:00Z');
    const input = {
      sourceKey: 'synthetic-guide',
      title: '合成指南',
      versionLabel: 'v1',
      publisher: '合成机构',
      sourceType: 'other' as const,
      fileName: 'guide.txt',
      mimeType: 'text/plain' as const,
      bytes: new TextEncoder().encode('test guide'),
      approvedForKnowledge: true as const,
    };
    const a = prepareKnowledgeDraft(
      { version: 2, catalogRevision: 0, governanceEnabled: false, sources: [] },
      input,
    );
    const b = prepareKnowledgeDraft(a.catalog, { ...input, versionLabel: 'v2' });
    const first = {
      origin,
      versionId: a.version.versionId,
      expectedRevision: 1,
      workspaceSlug: 'home',
    };
    const other = {
      origin,
      versionId: b.version.versionId,
      expectedRevision: 1,
      workspaceSlug: 'home',
    };
    const pending = prepareKnowledgePublication(b.catalog, first, now, true);
    const resumed = { ...first, expectedRevision: pending.version.recordRevision };
    expect(
      publicationPreflightFor(
        pending.catalog,
        { versionId: resumed.versionId, expectedRevision: resumed.expectedRevision },
        true,
      ).workspaceSlug,
    ).toBe('home');
    expect(() => prepareKnowledgePublication(pending.catalog, resumed, now, true)).toThrow();
    expect(() => prepareKnowledgePublication(pending.catalog, other, now, true)).toThrow();
    const verified = {
      ...resumed,
      documentName: 'guide.json',
      documentLocation: 'custom-documents/guide.json',
      managedTitle: pending.version.publishAttempt!.managedTitle,
    };
    expect(() =>
      completeKnowledgePublication(
        pending.catalog,
        { ...verified, workspaceSlug: 'other' },
        now,
        true,
      ),
    ).toThrow();
    expect(() =>
      completeKnowledgePublication(
        pending.catalog,
        { ...verified, managedTitle: verified.managedTitle + '?' },
        now,
        true,
      ),
    ).toThrow();
    const published = completeKnowledgePublication(pending.catalog, verified, now, true);
    const wrongOrigin = 'http://127.0.0.1:13002';
    expect(() =>
      completeKnowledgePublication(
        pending.catalog,
        { ...verified, origin: wrongOrigin },
        now,
        true,
      ),
    ).toThrow();
    const view = createKnowledgeReadView(published.catalog, async () => {
      throw new Error('unexpected original read');
    });
    expect(view.allowsKnowledgeEngineTarget('anythingllm', 'home', origin)).toBe(true);
    expect(view.allowsKnowledgeEngineTarget('anythingllm', 'home', wrongOrigin)).toBe(false);
    expect(view.resolvePublishedDocument(verified.documentName, 'home', origin)?.versionId).toBe(
      first.versionId,
    );
    expect(
      view.resolvePublishedDocument(verified.documentName, 'home', wrongOrigin),
    ).toBeUndefined();
    if (origin === undefined) expect(published.version.engine).not.toHaveProperty('origin');
    else expect(published.version.engine?.origin).toBe(origin);
    expect(published.version.status).toBe('published');
    expect(() => prepareKnowledgePublication(published.catalog, other, now, true)).toThrow();
    const independent = prepareKnowledgeDraft(published.catalog, {
      ...input,
      sourceKey: 'other-guide',
    });
    expect(() =>
      prepareKnowledgePublication(
        independent.catalog,
        { ...first, versionId: independent.version.versionId, workspaceSlug: 'other' },
        now,
        true,
      ),
    ).toThrow();
  });

  it('persists a publication fence before remote work and resumes it with one exact identity', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyNow: () => new Date('2026-10-16T08:00:00.000Z'),
      testOnlyRandomUuid: () => '00000000-0000-4000-8000-000000000010',
    });
    const draft = await catalog.createDraft({
      sourceKey: 'publication-fence',
      sourceType: 'official_standard',
      title: '发布围栏测试资料',
      versionLabel: 'v1',
      publisher: '测试发布方',
      fileName: 'fence.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('publication fence content'),
      approvedForKnowledge: true,
    });

    await expect(
      catalog.publicationPreflight({
        versionId: draft.versionId,
        expectedRevision: draft.recordRevision + 1,
      }),
    ).rejects.toMatchObject({ reason: 'stale_revision' });
    await expect(
      catalog.publicationPreflight({
        versionId: draft.versionId,
        expectedRevision: draft.recordRevision,
      }),
    ).resolves.toMatchObject({ version: { recordRevision: 1 }, workspaceSlug: null });

    const pending = await catalog.beginPublication({
      versionId: draft.versionId,
      expectedRevision: draft.recordRevision,
      workspaceSlug: 'parenting-standards',
    });
    expect(pending.version).toMatchObject({
      status: 'draft',
      recordRevision: 2,
      syncState: 'publish_pending',
    });
    expect(catalog.governanceEnabled()).toBe(true);
    expect(catalog.allowsKnowledgeEngineTarget('anythingllm', 'parenting-standards')).toBe(true);
    expect(catalog.allowsKnowledgeEngineTarget('anythingllm', 'other-workspace')).toBe(false);
    expect(catalog.allowsKnowledgeEngineTarget('ragflow', 'c7ee74067a2c11efb21d0242ac120006')).toBe(
      false,
    );
    await expect(
      catalog.deleteDraft({
        versionId: draft.versionId,
        expectedRevision: pending.version.recordRevision,
      }),
    ).rejects.toMatchObject({ reason: 'not_allowed' });
    pending.bytes.fill(0);
    catalog.dispose();

    const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root });
    expect(reopened.governanceEnabled()).toBe(true);
    expect(reopened.list()).toMatchObject([
      { versionId: draft.versionId, recordRevision: 2, syncState: 'publish_pending' },
    ]);
    await expect(
      reopened.beginPublication({
        versionId: draft.versionId,
        expectedRevision: 2,
        workspaceSlug: 'other-workspace',
      }),
    ).rejects.toMatchObject({ reason: 'not_allowed' });
    const resumed = await reopened.beginPublication({
      versionId: draft.versionId,
      expectedRevision: 2,
      workspaceSlug: 'parenting-standards',
    });
    expect(resumed).toMatchObject({
      managedFileName: pending.managedFileName,
      managedTitle: pending.managedTitle,
      workspaceSlug: 'parenting-standards',
      version: { recordRevision: 2, syncState: 'publish_pending' },
    });
    resumed.bytes.fill(0);
    const published = await reopened.completePublication({
      versionId: draft.versionId,
      expectedRevision: 2,
      workspaceSlug: 'parenting-standards',
      documentLocation: 'custom-documents/fence.json',
      documentName: 'fence.json',
      managedTitle: resumed.managedTitle,
    });
    expect(published).toMatchObject({
      status: 'published',
      recordRevision: 3,
      syncState: 'indexed',
    });
    reopened.dispose();
  });

  it('keeps immutable drafts, publishes one version, and supersedes the prior published version', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    const uuids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
    let clock = 0;
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyNow: () => new Date(`2026-10-0${++clock}T00:00:00.000Z`),
      testOnlyRandomUuid: () => uuids.shift()!,
    });

    const first = await catalog.createDraft({
      sourceKey: 'ws-t-423',
      sourceType: 'official_standard',
      title: '7岁以下儿童生长标准',
      versionLabel: '2013',
      publisher: '国家卫生健康委员会',
      documentNumber: 'WS/T 423—2013',
      effectiveOn: '2014-05-01',
      sourceUrl: 'https://example.test/ws-t-423-2013.pdf',
      fileName: 'standard-2013.pdf',
      mimeType: 'application/pdf',
      bytes: new TextEncoder().encode('%PDF-1.7 first'),
      approvedForKnowledge: true,
    });
    expect(first).toMatchObject({ status: 'draft', engine: null });
    const firstMaterial = await catalog.beginPublication({
      versionId: first.versionId,
      expectedRevision: first.recordRevision,
      workspaceSlug: 'parenting-standards',
    });
    expect(firstMaterial.managedTitle).toContain(`[PAKB:${first.versionId}]`);
    firstMaterial.bytes.fill(0);
    await expect(
      catalog.completePublication({
        versionId: first.versionId,
        expectedRevision: firstMaterial.version.recordRevision + 1,
        workspaceSlug: 'parenting-standards',
        documentLocation: 'custom-documents/first.json',
        documentName: 'first.json',
        managedTitle: firstMaterial.managedTitle,
      }),
    ).rejects.toMatchObject({ reason: 'stale_revision' });
    await catalog.completePublication({
      versionId: first.versionId,
      expectedRevision: firstMaterial.version.recordRevision,
      workspaceSlug: 'parenting-standards',
      documentLocation: 'custom-documents/first.json',
      documentName: 'first.json',
      managedTitle: firstMaterial.managedTitle,
    });

    const second = await catalog.createDraft({
      sourceKey: 'ws-t-423',
      sourceType: 'official_standard',
      title: '7岁以下儿童生长标准',
      versionLabel: '2022',
      publisher: '国家卫生健康委员会',
      documentNumber: 'WS/T 423—2022',
      publishedOn: '2022-09-19',
      effectiveOn: '2023-03-01',
      sourceUrl: 'https://example.test/ws-t-423-2022.pdf',
      fileName: 'standard-2022.pdf',
      mimeType: 'application/pdf',
      bytes: new TextEncoder().encode('%PDF-1.7 second'),
      approvedForKnowledge: true,
    });
    const secondMaterial = await catalog.beginPublication({
      versionId: second.versionId,
      expectedRevision: second.recordRevision,
      workspaceSlug: 'parenting-standards',
    });
    secondMaterial.bytes.fill(0);
    await catalog.completePublication({
      versionId: second.versionId,
      expectedRevision: secondMaterial.version.recordRevision,
      workspaceSlug: 'parenting-standards',
      documentLocation: 'custom-documents/second.json',
      documentName: 'second.json',
      managedTitle: secondMaterial.managedTitle,
    });

    expect(catalog.list().map(({ versionLabel, status }) => ({ versionLabel, status }))).toEqual([
      { versionLabel: '2022', status: 'published' },
      { versionLabel: '2013', status: 'superseded' },
    ]);
    expect(
      catalog.resolvePublishedDocument(secondMaterial.managedTitle, 'parenting-standards'),
    ).toMatchObject({
      versionId: second.versionId,
      status: 'published',
    });
    expect(
      catalog.resolvePublishedDocument(secondMaterial.managedTitle, 'different-workspace'),
    ).toBeUndefined();
    expect(
      catalog.resolvePublishedDocument(firstMaterial.managedTitle, 'parenting-standards'),
    ).toBeUndefined();
    catalog.dispose();

    const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root });
    expect(reopened.list()).toHaveLength(2);
    expect((await stat(join(root, 'catalog.json'))).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(join(root, 'catalog.json'), 'utf8'))).not.toHaveProperty(
      'bytes',
    );
    reopened.dispose();
  });

  it('rejects duplicate versions, invalid PDFs, and mutation after disposal', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root: join(temporaryRoot, 'catalog'),
      testOnlyRandomUuid: () => '00000000-0000-4000-8000-000000000003',
    });
    const input = {
      sourceKey: 'ws-t-423',
      sourceType: 'official_standard' as const,
      title: '7岁以下儿童生长标准',
      versionLabel: '2022',
      publisher: '国家卫生健康委员会',
      fileName: 'standard.pdf',
      mimeType: 'application/pdf' as const,
      bytes: new TextEncoder().encode('%PDF-1.7 content'),
      approvedForKnowledge: true as const,
    };
    await catalog.createDraft(input);
    await expect(catalog.createDraft(input)).rejects.toMatchObject({
      code: 'LOCAL_ALPHA_KNOWLEDGE_CATALOG_INVALID',
      reason: 'duplicate_version',
    });
    await expect(
      catalog.createDraft({
        ...input,
        versionLabel: '2023',
        bytes: new TextEncoder().encode('not a pdf'),
      }),
    ).rejects.toBeInstanceOf(LocalAlphaKnowledgeSourceCatalogError);
    catalog.dispose();
    expect(() => catalog.list()).toThrowError(LocalAlphaKnowledgeSourceCatalogError);
  });

  it('atomically upgrades a strict v1 catalog without losing its engine binding', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    const objectsRoot = join(root, 'objects');
    await mkdir(objectsRoot, { recursive: true });
    const bytes = new TextEncoder().encode('%PDF-1.7 legacy');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const objectName = `${sha256}.pdf`;
    await writeFile(join(objectsRoot, objectName), bytes);
    await writeFile(
      join(root, 'catalog.json'),
      JSON.stringify({
        version: 1,
        sources: [
          {
            versionId: '00000000-0000-4000-8000-000000000004',
            sourceKey: 'legacy-standard',
            sourceType: 'official_standard',
            title: '旧版标准',
            versionLabel: '2013',
            publisher: '测试发布方',
            documentNumber: null,
            publishedOn: null,
            effectiveOn: null,
            sourceUrl: null,
            status: 'published',
            contentSha256: sha256,
            objectName,
            fileName: 'legacy.pdf',
            mimeType: 'application/pdf',
            sizeBytes: bytes.byteLength,
            createdAt: '2026-01-01T00:00:00.000Z',
            engine: {
              provider: 'anythingllm',
              workspaceSlug: 'parenting-standards',
              documentLocation: 'custom-documents/legacy.json',
              documentName: 'legacy.json',
              managedTitle: '[PAKB:00000000-0000-4000-8000-000000000004] 旧版标准（2013）',
              publishedAt: '2026-01-02T00:00:00.000Z',
            },
          },
        ],
      }),
    );

    const catalog = await openLocalAlphaKnowledgeSourceCatalog({ root });
    const [source] = catalog.list();
    expect(catalog.catalogRevision()).toBe(1);
    expect(catalog.governanceEnabled()).toBe(true);
    expect(source).toMatchObject({
      recordRevision: 1,
      sourceAvailable: true,
      syncState: 'indexed',
      lastSyncAt: '2026-01-02T00:00:00.000Z',
    });
    const publicJson = JSON.stringify(source);
    expect(publicJson).not.toContain('custom-documents/legacy.json');
    expect(publicJson).not.toContain('legacy.json');
    expect(publicJson).not.toContain('[PAKB:');
    expect(publicJson).not.toContain(objectName);
    expect(new TextDecoder().decode((await catalog.sourceMaterial(source!.versionId)).bytes)).toBe(
      '%PDF-1.7 legacy',
    );
    catalog.dispose();

    const persisted = JSON.parse(await readFile(join(root, 'catalog.json'), 'utf8')) as unknown;
    expect(persisted).toMatchObject({
      version: 2,
      catalogRevision: 1,
      governanceEnabled: true,
      sources: [
        {
          engine: {
            documentLocation: 'custom-documents/legacy.json',
            documentName: 'legacy.json',
          },
        },
      ],
    });

    const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root });
    expect(reopened.list()[0]).toMatchObject({ recordRevision: 1, syncState: 'indexed' });
    reopened.dispose();
  });

  it('rejects a non-strict v1 catalog without partially upgrading it', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    await mkdir(join(root, 'objects'), { recursive: true });
    await writeFile(
      join(root, 'catalog.json'),
      JSON.stringify({ version: 1, sources: [], unexpected: true }),
    );
    await expect(openLocalAlphaKnowledgeSourceCatalog({ root })).rejects.toBeInstanceOf(
      LocalAlphaKnowledgeSourceCatalogError,
    );
    expect(JSON.parse(await readFile(join(root, 'catalog.json'), 'utf8'))).toEqual({
      version: 1,
      sources: [],
      unexpected: true,
    });
  });

  it('opens pre-fence v2 records with a null default while keeping v2 strict', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyRandomUuid: () => '00000000-0000-4000-8000-000000000011',
    });
    await catalog.createDraft({
      sourceKey: 'pre-fence-v2',
      sourceType: 'other',
      title: '旧版 v2 草稿',
      versionLabel: 'v1',
      publisher: '本地测试',
      fileName: 'legacy-v2.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('legacy v2 content'),
      approvedForKnowledge: true,
    });
    catalog.dispose();

    const catalogPath = join(root, 'catalog.json');
    const persisted = JSON.parse(await readFile(catalogPath, 'utf8')) as {
      sources: Array<Record<string, unknown>>;
    };
    delete persisted.sources[0]!['publishAttempt'];
    await writeFile(catalogPath, JSON.stringify(persisted));

    const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root });
    expect(reopened.list()).toMatchObject([{ status: 'draft', syncState: null }]);
    reopened.dispose();

    const nonStrict = JSON.parse(await readFile(catalogPath, 'utf8')) as Record<string, unknown>;
    nonStrict['unexpected'] = true;
    await writeFile(catalogPath, JSON.stringify(nonStrict));
    await expect(openLocalAlphaKnowledgeSourceCatalog({ root })).rejects.toBeInstanceOf(
      LocalAlphaKnowledgeSourceCatalogError,
    );
  });

  it('deletes drafts with CAS, keeps shared objects, and safely collects regular orphans on reopen', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    const uuids = ['00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000006'];
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyRandomUuid: () => uuids.shift()!,
    });
    const bytes = new TextEncoder().encode('shared source');
    const base = {
      sourceType: 'parenting_method' as const,
      title: '共享原件',
      publisher: '测试发布方',
      fileName: 'shared.txt',
      mimeType: 'text/plain' as const,
      bytes,
      approvedForKnowledge: true as const,
    };
    const first = await catalog.createDraft({
      ...base,
      sourceKey: 'shared-first',
      versionLabel: 'v1',
    });
    const second = await catalog.createDraft({
      ...base,
      sourceKey: 'shared-second',
      versionLabel: 'v2',
    });
    const objectName = `${first.contentSha256}.txt`;
    const objectPath = join(root, 'objects', objectName);

    await expect(
      catalog.deleteDraft({ versionId: first.versionId, expectedRevision: 2 }),
    ).rejects.toMatchObject({ reason: 'stale_revision' });
    await catalog.deleteDraft({ versionId: first.versionId, expectedRevision: 1 });
    expect((await stat(objectPath)).isFile()).toBe(true);
    await catalog.deleteDraft({ versionId: second.versionId, expectedRevision: 1 });
    await expect(stat(objectPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
      catalog.deleteDraft({ versionId: second.versionId, expectedRevision: 1 }),
    ).rejects.toMatchObject({ reason: 'not_found' });
    catalog.dispose();

    const orphanName = `${'a'.repeat(64)}.txt`;
    const linkName = `${'b'.repeat(64)}.txt`;
    await writeFile(join(root, 'objects', orphanName), 'orphan');
    await writeFile(join(root, 'outside.txt'), 'must remain');
    await symlink(join(root, 'outside.txt'), join(root, 'objects', linkName));
    const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root });
    await expect(stat(join(root, 'objects', orphanName))).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await lstat(join(root, 'objects', linkName))).isSymbolicLink()).toBe(true);
    expect(await readFile(join(root, 'outside.txt'), 'utf8')).toBe('must remain');
    reopened.dispose();
  });

  it('does not commit draft deletion when the referenced object is no longer a regular file', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyRandomUuid: () => '00000000-0000-4000-8000-000000000009',
    });
    const draft = await catalog.createDraft({
      sourceKey: 'tampered-draft',
      sourceType: 'other',
      title: '被篡改的草稿',
      versionLabel: 'v1',
      publisher: '测试发布方',
      fileName: 'source.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('source'),
      approvedForKnowledge: true,
    });
    const objectPath = join(root, 'objects', `${draft.contentSha256}.txt`);
    const outsidePath = join(root, 'outside.txt');
    await writeFile(outsidePath, 'must remain');
    await rm(objectPath);
    await symlink(outsidePath, objectPath);

    await expect(
      catalog.deleteDraft({ versionId: draft.versionId, expectedRevision: draft.recordRevision }),
    ).rejects.toMatchObject({ reason: 'invalid' });
    expect(catalog.list()).toMatchObject([{ versionId: draft.versionId, status: 'draft' }]);
    expect((await lstat(objectPath)).isSymbolicLink()).toBe(true);
    expect(await readFile(outsidePath, 'utf8')).toBe('must remain');
    catalog.dispose();
  });

  it('does not unlink a draft object before the catalog commit succeeds', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyRandomUuid: () => '00000000-0000-4000-8000-000000000010',
    });
    const draft = await catalog.createDraft({
      sourceKey: 'failed-catalog-commit',
      sourceType: 'other',
      title: '目录提交失败测试',
      versionLabel: 'v1',
      publisher: '测试发布方',
      fileName: 'source.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('source'),
      approvedForKnowledge: true,
    });
    const objectPath = join(root, 'objects', `${draft.contentSha256}.txt`);
    await rm(join(root, 'catalog.json'));
    await mkdir(join(root, 'catalog.json'));

    await expect(
      catalog.deleteDraft({ versionId: draft.versionId, expectedRevision: draft.recordRevision }),
    ).rejects.toBeDefined();
    expect((await stat(objectPath)).isFile()).toBe(true);
    expect(catalog.list()).toMatchObject([{ versionId: draft.versionId, status: 'draft' }]);
    catalog.dispose();
  });

  it('withdraws before remote cleanup, preserves its audit mapping, and keeps governance latched', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    let clock = 0;
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyNow: () => new Date(`2026-02-0${++clock}T00:00:00.000Z`),
      testOnlyRandomUuid: () => '00000000-0000-4000-8000-000000000007',
    });
    const draft = await catalog.createDraft({
      sourceKey: 'withdraw-me',
      sourceType: 'clinical_guideline',
      title: '待撤回指南',
      versionLabel: 'v1',
      publisher: '测试发布方',
      fileName: 'guide.md',
      mimeType: 'text/markdown',
      bytes: new TextEncoder().encode('# guide'),
      approvedForKnowledge: true,
    });
    const material = await catalog.beginPublication({
      versionId: draft.versionId,
      expectedRevision: draft.recordRevision,
      workspaceSlug: 'parenting-standards',
    });
    const published = await catalog.completePublication({
      versionId: draft.versionId,
      expectedRevision: material.version.recordRevision,
      workspaceSlug: 'parenting-standards',
      documentLocation: 'custom-documents/withdraw.json',
      documentName: 'withdraw.json',
      managedTitle: material.managedTitle,
    });
    expect(catalog.hasPublishedSources()).toBe(true);
    expect(catalog.governanceEnabled()).toBe(true);

    const withdrawal = await catalog.beginWithdrawal({
      versionId: published.versionId,
      expectedRevision: published.recordRevision,
    });
    expect(withdrawal.version).toMatchObject({
      status: 'withdrawn',
      syncState: 'cleanup_pending',
      sourceAvailable: true,
    });
    expect(withdrawal.engine).toMatchObject({
      documentLocation: 'custom-documents/withdraw.json',
      documentName: 'withdraw.json',
      managedTitle: material.managedTitle,
    });
    expect(catalog.hasPublishedSources()).toBe(false);
    expect(catalog.governanceEnabled()).toBe(true);
    expect(catalog.allowsKnowledgeEngineTarget('anythingllm', 'different-workspace')).toBe(false);
    expect(
      catalog.resolvePublishedDocument(material.managedTitle, 'parenting-standards'),
    ).toBeUndefined();
    await expect(
      catalog.withdrawalMaterial({
        versionId: draft.versionId,
        expectedRevision: published.recordRevision,
      }),
    ).rejects.toMatchObject({ reason: 'stale_revision' });

    const failed = await catalog.failWithdrawal({
      versionId: draft.versionId,
      expectedRevision: withdrawal.version.recordRevision,
    });
    expect(failed.syncState).toBe('cleanup_failed');
    expect(catalog.allowsKnowledgeEngineTarget('anythingllm', 'different-workspace')).toBe(false);
    expect(
      (
        await catalog.withdrawalMaterial({
          versionId: failed.versionId,
          expectedRevision: failed.recordRevision,
        })
      ).engine.documentName,
    ).toBe('withdraw.json');
    const failedAgain = await catalog.failWithdrawal({
      versionId: failed.versionId,
      expectedRevision: failed.recordRevision,
    });
    const completed = await catalog.completeWithdrawal({
      versionId: failedAgain.versionId,
      expectedRevision: failedAgain.recordRevision,
    });
    expect(completed).toMatchObject({
      status: 'withdrawn',
      syncState: 'cleanup_complete',
      sourceAvailable: false,
    });
    expect(catalog.allowsKnowledgeEngineTarget('anythingllm', 'different-workspace')).toBe(true);
    await expect(catalog.sourceMaterial(completed.versionId)).rejects.toMatchObject({
      reason: 'not_allowed',
    });
    await expect(
      catalog.withdrawalMaterial({
        versionId: completed.versionId,
        expectedRevision: completed.recordRevision,
      }),
    ).rejects.toMatchObject({ reason: 'not_allowed' });
    catalog.dispose();

    const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root });
    expect(reopened.governanceEnabled()).toBe(true);
    expect(reopened.hasPublishedSources()).toBe(false);
    expect(reopened.list()[0]).toMatchObject({
      status: 'withdrawn',
      syncState: 'cleanup_complete',
      sourceAvailable: false,
    });
    await expect(
      reopened.withdrawalMaterial({
        versionId: completed.versionId,
        expectedRevision: completed.recordRevision,
      }),
    ).rejects.toMatchObject({ reason: 'not_allowed' });
    reopened.dispose();
  });

  it('durably records sync checks and completes a current-source rebuild with exact CAS', async () => {
    const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-catalog-')));
    roots.add(temporaryRoot);
    const root = join(temporaryRoot, 'catalog');
    let clock = 0;
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({
      root,
      testOnlyNow: () => new Date(`2026-03-0${++clock}T00:00:00.000Z`),
      testOnlyRandomUuid: () => '00000000-0000-4000-8000-000000000008',
    });
    const draft = await catalog.createDraft({
      sourceKey: 'rebuild-me',
      sourceType: 'research_review',
      title: '待重建资料',
      versionLabel: 'v1',
      publisher: '测试发布方',
      fileName: 'review.txt',
      mimeType: 'text/plain',
      bytes: new TextEncoder().encode('verified content'),
      approvedForKnowledge: true,
    });
    const publication = await catalog.beginPublication({
      versionId: draft.versionId,
      expectedRevision: draft.recordRevision,
      workspaceSlug: 'parenting-standards',
    });
    const published = await catalog.completePublication({
      versionId: draft.versionId,
      expectedRevision: publication.version.recordRevision,
      workspaceSlug: 'parenting-standards',
      documentLocation: 'custom-documents/old.json',
      documentName: 'old.json',
      managedTitle: publication.managedTitle,
    });
    const inspection = await catalog.syncCheckMaterial({
      versionId: published.versionId,
      expectedRevision: published.recordRevision,
    });
    expect(inspection.engine.documentLocation).toBe('custom-documents/old.json');
    const missing = await catalog.recordSyncCheck({
      versionId: published.versionId,
      expectedRevision: published.recordRevision,
      syncState: 'remote_missing',
    });
    expect(missing).toMatchObject({ syncState: 'remote_missing', recordRevision: 4 });
    expect(
      catalog.resolvePublishedDocument(publication.managedTitle, 'parenting-standards'),
    ).toBeUndefined();
    await expect(
      catalog.recordSyncCheck({
        versionId: published.versionId,
        expectedRevision: published.recordRevision,
        syncState: 'indexed',
      }),
    ).rejects.toMatchObject({ reason: 'stale_revision' });

    const rebuild = await catalog.rebuildMaterial({
      versionId: missing.versionId,
      expectedRevision: missing.recordRevision,
    });
    expect(new TextDecoder().decode(rebuild.bytes)).toBe('verified content');
    expect(rebuild.engine.documentName).toBe('old.json');
    rebuild.bytes.fill(0);
    const rebuilt = await catalog.completeRebuild({
      versionId: missing.versionId,
      expectedRevision: missing.recordRevision,
      workspaceSlug: 'parenting-standards',
      documentLocation: 'custom-documents/new.json',
      documentName: 'new.json',
      managedTitle: rebuild.managedTitle,
    });
    expect(rebuilt).toMatchObject({ syncState: 'indexed', recordRevision: 5 });
    expect(catalog.resolvePublishedDocument('new.json', 'parenting-standards')).toMatchObject({
      versionId: rebuilt.versionId,
    });
    catalog.dispose();

    const reopened = await openLocalAlphaKnowledgeSourceCatalog({ root });
    expect(reopened.list()[0]).toMatchObject({ syncState: 'indexed', recordRevision: 5 });
    expect(
      (
        await reopened.syncCheckMaterial({
          versionId: rebuilt.versionId,
          expectedRevision: rebuilt.recordRevision,
        })
      ).engine.documentLocation,
    ).toBe('custom-documents/new.json');
    await writeFile(
      join(root, 'objects', `${rebuilt.contentSha256}.txt`),
      new TextEncoder().encode('tampered content'),
    );
    await expect(
      reopened.rebuildMaterial({
        versionId: rebuilt.versionId,
        expectedRevision: rebuilt.recordRevision,
      }),
    ).rejects.toMatchObject({ reason: 'invalid' });
    await expect(reopened.sourceMaterial(rebuilt.versionId)).rejects.toMatchObject({
      reason: 'invalid',
    });
    reopened.dispose();
  });
});
