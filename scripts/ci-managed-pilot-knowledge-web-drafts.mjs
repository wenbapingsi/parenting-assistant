import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family } from '@parenting-assistant/config';

export async function verifyKnowledgeWebDrafts({
  owner,
  file,
  readerConfig,
  socketDirectory,
  startReader,
  openWeb,
  publicHeaders,
  restoreCatalog,
}) {
  const socketPath = join(socketDirectory, 'draft.sock');
  const { catalogId, expectedRevision } = readerConfig;
  const config = await file(
    'web-drafts.json',
    JSON.stringify({ ...readerConfig, socketPath, access: 'drafts' }),
  );
  const environment = {
    PA_KNOWLEDGE_READ_MODE: 'postgres-draft-test',
    PA_KNOWLEDGE_READ_SOCKET: socketPath,
    PA_KNOWLEDGE_READ_CATALOG_ID: catalogId,
    PA_KNOWLEDGE_READ_REVISION: String(expectedRevision),
  };
  const collection = '/v1/admin/knowledge-sources';
  const state = async () =>
    (
      await owner.query(
        `SELECT catalog_revision::int AS revision,
      (SELECT count(*)::int FROM local_pilot_knowledge_versions WHERE catalog_id=$1) AS versions,
      (SELECT count(*)::int FROM local_pilot_knowledge_originals WHERE catalog_id=$1) AS originals,
      (SELECT count(*)::int FROM local_pilot_knowledge_parts WHERE catalog_id=$1) AS parts
      FROM local_pilot_knowledge_catalogs WHERE catalog_id=$1`,
        [catalogId],
      )
    ).rows[0];
  const before = await state();
  const objectFiles = async () =>
    (
      await readdir(join(readerConfig.objectRoot, 'objects'), {
        recursive: true,
        withFileTypes: true,
      })
    )
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort();
  const objectsBefore = await objectFiles();
  const bytes = Buffer.alloc(512 * 1024 + 23, 70);
  bytes.write('%PDF-1.7 synthetic draft upload');
  const fields = {
    sourceKey: 'j1-web-draft',
    sourceType: 'official_standard',
    title: '合成参考资料',
    versionLabel: 'test-1',
    publisher: 'Synthetic Publisher',
    documentNumber: 'J1-1',
    publishedOn: '2025-01-01',
    effectiveOn: '2025-02-01',
    sourceUrl: 'https://example.test/synthetic',
  };
  const payload = {
    ...fields,
    source: {
      fileName: '合成参考资料.pdf',
      mimeType: 'application/pdf',
      dataBase64: bytes.toString('base64'),
    },
    approvedForKnowledge: true,
  };
  let stop, web;
  const request = (method, url, headers, body) =>
    web.app.inject({ method, url, headers, payload: body });
  try {
    stop = await startReader(config);
    web = await openWeb(environment);
    const admin = await web.login(family.husbandMemberId);
    const member = await web.login(family.wifeMemberId);
    const save = (headers, body = payload) => request('POST', collection, headers, body);
    const missingCsrf = { ...admin };
    delete missingCsrf['x-csrf-token'];
    assert.equal((await save(publicHeaders)).statusCode, 401);
    assert.equal((await save(missingCsrf)).statusCode, 403);
    assert.equal((await save(member)).statusCode, 403);
    assert.equal((await request('GET', collection, member)).json().canCreateDraft, false);
    assert.deepEqual(await state(), before);

    // A constraint failure at the final version insert must roll back the original and its parts.
    await owner.query(
      "ALTER TABLE local_pilot_knowledge_versions ADD CONSTRAINT j1_reject_web_draft CHECK (source_key <> 'j1-web-draft')",
    );
    try {
      const failed = await save(admin);
      assert.equal(failed.statusCode, 503);
      assert.deepEqual(await state(), before);
      assert.deepEqual(await objectFiles(), objectsBefore);
    } finally {
      await owner.query(
        'ALTER TABLE local_pilot_knowledge_versions DROP CONSTRAINT j1_reject_web_draft',
      );
    }
    const simultaneously = await Promise.all([save(admin), save(admin)]);
    assert.deepEqual(simultaneously.map((r) => r.statusCode).sort(), [200, 409]);
    const saved = simultaneously.find((r) => r.statusCode === 200).json();
    assert.equal(saved.canCreateDraft, true);
    assert.equal(saved.canManage, false);
    assert.equal(saved.publishSupported, false);
    const rows = saved.sources.filter((row) => row.sourceKey === fields.sourceKey);
    assert.equal(rows.length, 1);
    const [draft] = rows;
    for (const [k, v] of Object.entries(fields)) assert.equal(draft[k], v, k);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.fileName, payload.source.fileName);
    assert.equal(draft.mimeType, payload.source.mimeType);
    assert.equal(draft.contentSha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(draft.sourceAvailable, true);
    const retry = await save(admin, { ...payload, title: 'Unexpected replacement' });
    assert.equal(retry.statusCode, 409);
    assert.equal(retry.json().code, 'knowledge_source_version_exists');
    const publish = await request('POST', collection + '/' + draft.versionId + '/publish', admin, {
      expectedRevision: draft.recordRevision,
      approvedForPublication: true,
    });
    assert.equal(publish.statusCode, 409);
    assert.deepEqual(await state(), {
      revision: before.revision + 1,
      versions: before.versions + 1,
      originals: before.originals + 1,
      parts: before.parts + 2,
    });

    // Restart both processes with the original configuration and a freshly issued session.
    await web.app.close();
    web = undefined;
    await stop();
    stop = await startReader(config);
    web = await openWeb(environment);
    const reopened = await web.login(family.husbandMemberId);
    const read = await request('GET', collection, reopened);
    assert.equal(read.statusCode, 200);
    assert.deepEqual(
      read.json().sources.find((row) => row.versionId === draft.versionId),
      draft,
    );
    const original = collection + '/' + draft.versionId + '/source';
    const download = await request('GET', original, reopened);
    assert.equal(download.statusCode, 200);
    assert.equal(download.headers['content-type'], 'application/pdf');
    assert.deepEqual(download.rawPayload, bytes);
    const restored = await restoreCatalog(before.revision + 1);
    try {
      const row = restored.list().find((item) => item.versionId === draft.versionId);
      assert.deepEqual(row, draft);
      assert.deepEqual(Buffer.from((await restored.sourceMaterial(row.versionId)).bytes), bytes);
    } finally {
      restored.dispose();
    }

    await web.app.close();
    web = await openWeb({});
    const fileAdmin = await web.login(family.husbandMemberId);
    assert.equal((await request('GET', original, fileAdmin)).statusCode, 404);
    process.stdout.write(
      'D3: authenticated PostgreSQL draft upload, rollback, concurrent duplicate, restart, metadata and exact multi-part original download passed.\n',
    );
  } finally {
    await web?.app.close();
    await stop?.();
  }
}
