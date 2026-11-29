// Web subprocess preload for the synthetic two-host rehearsal. Every allowed request is handled locally.
import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { URL } from 'node:url';
import { LOCAL_ALPHA_PROVIDER_CATALOG } from '../../apps/pilot-api/dist/local-provider-admin.js';

const workspace = 'family-reference';
const folder = process.env.PA_CI_TRANSFER_ENGINE_ROOT;
const index = join(folder, 'workspace.json');

async function documents() {
  try {
    return JSON.parse(await readFile(index, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

globalThis.fetch = async (url, init) => {
  const { origin, pathname } = new URL(url);
  const bearer = new globalThis.Headers(init.headers).get('authorization');
  if (String(url) === LOCAL_ALPHA_PROVIDER_CATALOG.qwen.endpoint) {
    assert.equal(bearer, 'Bearer ci-transfer-model');
    assert.equal(init.method, 'POST');
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel);
    const message = payload.messages.find((item) => item.role === 'user');
    let source;
    try {
      source = JSON.parse(message.content).context?.knowledgeSources?.[0];
    } catch {
      // The admin connection test can use a different prompt than a conversation.
    }
    // Only these three synthetic inputs wait for an explicit release from the HTTPS test.
    if (message.content.includes('ci-f5-')) {
      const input = JSON.parse(message.content).userInput;
      const probe = ['concurrent', 'disconnect', 'logout'].find(
        (name) => input === 'ci-f5-' + name,
      );
      if (probe) {
        await appendFile(join(folder, probe + '.called'), '1');
        const deadline = Date.now() + 6000;
        for (;;) {
          init.signal?.throwIfAborted();
          try {
            await readFile(join(folder, probe + '.release'));
            break;
          } catch (error) {
            if (error.code !== 'ENOENT' || Date.now() >= deadline) throw error;
          }
          await delay(15);
        }
      }
    }
    const answer = {
      schemaVersion: '1',
      intent: 'consultation',
      riskLevel: 'non_health',
      answer: {
        conclusion: source?.content ?? 'ok',
        explanation: null,
        actions: [],
        observe: [],
        escalation: null,
      },
    };
    return globalThis.Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }],
    });
  }
  assert.equal(origin, 'http://127.0.0.1:3001');
  assert.equal(bearer, 'Bearer ci-transfer-knowledge');
  const route = init.method + ' ' + pathname;
  if (route === 'GET /api/v1/workspaces') {
    return globalThis.Response.json({ workspaces: [{ slug: workspace }] });
  }
  const rows = await documents();
  if (route === 'GET /api/v1/documents/folder/custom-documents') {
    return globalThis.Response.json({
      folder: 'custom-documents',
      hasMore: false,
      error: null,
      totalCount: rows.length,
      documents: rows.map(({ name, title }) => ({ name, title })),
    });
  }
  if (route === 'GET /api/v1/workspace/' + workspace) {
    return globalThis.Response.json({
      workspace: {
        slug: workspace,
        documents: rows.map(({ location }) => ({ docpath: location })),
      },
    });
  }
  if (route === 'POST /api/v1/workspace/' + workspace + '/vector-search') {
    if (process.env.PA_CI_TRANSFER_ENGINE_UNAVAILABLE === 'true') {
      return globalThis.Response.json({ results: [] });
    }
    return globalThis.Response.json({
      results: rows.map(({ name, title, text }) => ({
        id: name,
        metadata: { title },
        text,
        score: 0.9,
      })),
    });
  }
  assert.equal(route, 'POST /api/v1/document/upload');
  assert.equal(init.body.get('addToWorkspaces'), workspace);
  const file = init.body.get('file');
  const name = file.name + '-fixture.json';
  const title = JSON.parse(init.body.get('metadata')).title;
  const location = 'custom-documents/' + name;
  const row = { name, title, location, text: await file.text() };
  assert.equal(rows.length, 0, 'the restored workspace must never need a second upload');
  await writeFile(index, JSON.stringify([row]), { flag: 'wx', mode: 0o600 });
  return globalThis.Response.json({ success: true, documents: [{ name, title, location }] });
};
