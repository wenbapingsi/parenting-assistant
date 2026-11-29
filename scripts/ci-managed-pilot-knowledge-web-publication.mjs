import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { join } from 'node:path';
import { URL } from 'node:url';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family } from '@parenting-assistant/config';
import { verifyKnowledgeWebTurn } from './ci-managed-pilot-knowledge-web-turn.mjs';

export async function verifyKnowledgeWebPublication({
  config,
  owner,
  file,
  sockDir,
  workspace,
  startReader,
  openWeb,
}) {
  const socketPath = join(sockDir, 'pub.sock');
  const path = await file(
    'publish.json',
    JSON.stringify({ ...config, socketPath, access: 'publish' }),
  );
  const env = {
    PA_ANYTHINGLLM_ORIGIN: 'http://[::1]:23021',
    PA_KNOWLEDGE_READ_MODE: 'postgres-publish-test',
    PA_KNOWLEDGE_READ_SOCKET: socketPath,
    PA_KNOWLEDGE_READ_CATALOG_ID: config.catalogId,
    PA_KNOWLEDGE_READ_REVISION: String(config.expectedRevision),
  };
  const versions = '/v1/admin/knowledge-sources';
  const bytes = Buffer.from('Synthetic reference');
  const documents = [];
  const mutations = [];
  const previousFetch = globalThis.fetch;
  let uploads = 0,
    loseReceipt = false,
    stop,
    web,
    admin,
    member,
    hits = [];
  globalThis.fetch = async (url, init) => {
    const target = new URL(url);
    assert.equal(target.origin, env.PA_ANYTHINGLLM_ORIGIN);
    assert.equal(
      new globalThis.Headers(init.headers).get('authorization'),
      'Bearer ci-alternate-key',
    );
    const request = init.method + ' ' + target.pathname;
    if (request === 'GET /api/v1/workspaces')
      return globalThis.Response.json({ workspaces: [{ slug: workspace }] });
    if (request === 'GET /api/v1/documents/folder/custom-documents')
      return globalThis.Response.json({
        folder: 'custom-documents',
        hasMore: false,
        error: null,
        documents: documents.map(({ name, title }) => ({ name, title })),
        totalCount: documents.length,
      });
    if (request === 'GET /api/v1/workspace/' + workspace)
      return globalThis.Response.json({
        workspace: {
          slug: workspace,
          documents: documents.filter((d) => d.attached).map((d) => ({ docpath: d.location })),
        },
      });
    if (request === 'POST /api/v1/workspace/' + workspace + '/vector-search')
      return globalThis.Response.json({
        results: hits.map((title, i) => ({
          id: 'hit-' + i,
          text: bytes.toString(),
          metadata: { title },
          score: 0.9,
        })),
      });
    if (init.method !== 'GET') mutations.push(request);
    assert.equal(request, 'POST /api/v1/document/upload');
    const raw = init.body.get('file');
    assert.deepEqual(Buffer.from(await raw.arrayBuffer()), bytes);
    assert.equal(init.body.get('addToWorkspaces'), workspace);
    const versionId = /^pakb-([a-f0-9-]{36})\.txt$/u.exec(raw.name)?.[1];
    const { rows } = await owner.query(
      'SELECT metadata FROM local_pilot_knowledge_versions WHERE catalog_id=$1 AND version_id=$2',
      [config.catalogId, versionId],
    );
    const [row] = rows;
    assert.equal(row.metadata.syncState, 'publish_pending');
    assert.equal(
      row.metadata.publishAttempt.managedTitle,
      JSON.parse(init.body.get('metadata')).title,
    );
    assert.equal(row.metadata.publishAttempt.workspaceSlug, workspace);
    assert.equal(row.metadata.publishAttempt.origin, env.PA_ANYTHINGLLM_ORIGIN);
    uploads++;
    const name = raw.name + '-fixture.json';
    const document = {
      name,
      location: 'custom-documents/' + name,
      title: row.metadata.publishAttempt.managedTitle,
      attached: !loseReceipt,
    };
    documents.push(document);
    if (loseReceipt) return new globalThis.Response(null, { status: 503 });
    return globalThis.Response.json({ success: true, documents: [document] });
  };

  async function open(knowledgeOrigin = env.PA_ANYTHINGLLM_ORIGIN) {
    stop = await startReader(path);
    web = await openWeb({ ...env, PA_ANYTHINGLLM_ORIGIN: knowledgeOrigin });
    admin = await web.login(family.husbandMemberId);
    member = await web.login(family.wifeMemberId);
  }
  async function close() {
    await web?.app.close();
    web = undefined;
    await stop?.();
    stop = undefined;
  }
  const req = (method, url, headers, payload) => web.app.inject({ method, url, headers, payload });
  const create = async (sourceKey, versionLabel) => {
    const r = await req('POST', versions, admin, {
      title: '合成参考资料',
      sourceKey,
      sourceType: 'official_standard',
      publisher: 'J1',
      versionLabel,
      source: {
        fileName: 'guide.txt',
        mimeType: 'text/plain',
        dataBase64: bytes.toString('base64'),
      },
      approvedForKnowledge: true,
    });
    assert.equal(r.statusCode, 200, r.body);
    return r
      .json()
      .sources.find((row) => row.sourceKey === sourceKey && row.versionLabel === versionLabel);
  };
  const publish = (draft, headers = admin, approved = true) =>
    req('POST', versions + '/' + draft.versionId + '/publish', headers, {
      approvedForPublication: approved,
      expectedRevision: draft.recordRevision,
    });
  const read = async (versionId) => {
    const r = await req('GET', versions, member);
    assert.equal(r.statusCode, 200, r.body);
    return r.json().sources.find((row) => row.versionId === versionId);
  };
  try {
    await open();
    const settingsPath = '/v1/admin/knowledge-engine';
    const credential = {
      engineId: 'anythingllm',
      apiKey: 'ci-alternate-key',
      targetId: workspace,
      approvedForLocalKnowledge: true,
    };
    const settings = await req('GET', settingsPath, admin);
    assert.equal(settings.statusCode, 200);
    assert.equal(settings.json().configured, false);
    assert.equal(settings.json().endpoint, env.PA_ANYTHINGLLM_ORIGIN);
    const saved = await req('PUT', settingsPath, admin, credential);
    assert.equal(saved.statusCode, 200, saved.body);
    const draft = await create('j1-guide', 'v1');
    const noCsrf = { ...admin };
    delete noCsrf['x-csrf-token'];
    assert.equal((await publish(draft, member)).statusCode, 403);
    assert.equal((await publish(draft, noCsrf)).statusCode, 403);
    assert.equal((await publish(draft, admin, false)).statusCode, 400);
    assert.equal(uploads, 0);
    const success = await publish(draft);
    assert.equal(success.statusCode, 200, success.body);
    assert.equal(uploads, 1);
    const current = await read(draft.versionId);
    assert.equal(current.status, 'published');
    assert.equal(current.syncState, 'indexed');
    assert.equal((await publish(draft)).statusCode, 409);
    const replacement = await create('j1-guide', 'v2');
    assert.equal((await publish(replacement)).statusCode, 409);
    assert.deepEqual(await read(draft.versionId), current);
    assert.equal(uploads, 1);

    const interrupted = await create('j1-reconcile', 'v1');
    loseReceipt = true;
    const failed = await publish(interrupted);
    assert.ok(failed.statusCode >= 400);
    assert.equal(uploads, 2);
    const pending = await read(interrupted.versionId);
    assert.equal(pending.status, 'draft');
    assert.equal(pending.syncState, 'publish_pending');
    await close();
    await open();
    assert.deepEqual(await read(interrupted.versionId), pending);
    assert.deepEqual(await read(draft.versionId), current);
    // Search returns both the published document and ineligible matches; only the
    // currently published binding may reach the generator and the persisted reply.
    hits = [
      documents[0].name,
      documents[1].title,
      'pakb-' + replacement.versionId + '.txt',
      'unmanaged',
    ];
    await verifyKnowledgeWebTurn({
      app: web.app,
      admin: web.admin,
      member,
      expectedVersionId: draft.versionId,
      knowledgeOrigin: env.PA_ANYTHINGLLM_ORIGIN,
      workspace,
    });
    // Listing a document without a matching workspace attachment cannot complete it.
    assert.ok((await publish(pending)).statusCode >= 400);
    assert.deepEqual(await read(interrupted.versionId), pending);
    documents[1].attached = true;
    const reconciled = await publish(pending);
    assert.equal(reconciled.statusCode, 200, reconciled.body);
    assert.equal((await read(interrupted.versionId)).status, 'published');
    assert.equal(uploads, 2);
    await close();
    await open('http://127.0.0.1:23022');
    const wrongInstance = await req('PUT', settingsPath, admin, credential);
    assert.equal(wrongInstance.statusCode, 409, wrongInstance.body);
    assert.equal((await req('GET', settingsPath, admin)).json().configured, false);
    assert.deepEqual(mutations, ['POST /api/v1/document/upload', 'POST /api/v1/document/upload']);
    process.stdout.write(
      'D3: Web publication persisted before upload, refused replacement, reconciled a lost receipt without another upload, and cited only the exact published version in an authenticated conversation after restart.\n',
    );
  } finally {
    globalThis.fetch = previousFetch;
    await close();
  }
}
