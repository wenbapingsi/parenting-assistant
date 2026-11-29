import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { LOCAL_ALPHA_PROVIDER_CATALOG } from '../apps/pilot-api/dist/local-provider-admin.js';

export async function verifyKnowledgeWebTurn({
  app,
  admin,
  member,
  expectedVersionId,
  workspace,
  knowledgeOrigin = 'http://127.0.0.1:3001',
}) {
  const list = await app.inject({
    method: 'GET',
    url: '/v1/admin/knowledge-sources',
    headers: member,
  });
  assert.equal(list.statusCode, 200);
  const source = list.json().sources.find((entry) => entry.versionId === expectedVersionId);
  assert.ok(source);
  const name = `${source.title}（${source.versionLabel}）`;
  const qwen = LOCAL_ALPHA_PROVIDER_CATALOG.qwen;
  await admin.configure({
    providerId: 'qwen',
    model: qwen.defaultModel,
    apiKey: 'ci-synthetic-model-key',
    retention: 'none',
    approvedForFamilyData: true,
  });
  await admin.select('qwen');

  const syntheticDecision = {
    schemaVersion: '1',
    intent: 'consultation',
    riskLevel: 'non_health',
    answer: {
      conclusion: '可以先安排十分钟共同搭积木。',
      explanation: '短时活动便于观察孩子是否投入。',
      actions: ['让孩子先选一种积木'],
      observe: ['是否愿意轮流搭建'],
      escalation: null,
    },
  };
  const vectorUrl = `${knowledgeOrigin}/api/v1/workspace/${workspace}/vector-search`;
  const vectorFixture = globalThis.fetch;
  const generatedFrom = [];
  let searches = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url) === vectorUrl) {
      searches++;
      return vectorFixture(url, init);
    }
    assert.equal(String(url), qwen.endpoint);
    assert.equal(init.method, 'POST');
    const userMessage = JSON.parse(init.body).messages.find((message) => message.role === 'user');
    generatedFrom.push(JSON.parse(userMessage.content).context.knowledgeSources);
    return globalThis.Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(syntheticDecision) } }],
    });
  };
  try {
    const path = '/pilot/v1/private-conversations';
    const request = '18～24 月龄适合什么亲子活动？';
    const created = await app.inject({
      method: 'POST',
      url: path,
      headers: { ...member, 'idempotency-key': randomBytes(32).toString('base64url') },
      payload: { text: request },
    });
    assert.equal(created.statusCode, 201, created.body);
    const turn = created.json();
    assert.equal(searches, 1);
    assert.deepEqual(generatedFrom, [
      [
        {
          documentId: expectedVersionId,
          documentName: name,
          content: 'Synthetic reference',
          similarity: 0.9,
        },
      ],
    ]);
    assert.equal(turn.replySource, 'provider');
    assert.ok(turn.reply.includes(syntheticDecision.answer.conclusion));
    assert.deepEqual(turn.reply.split('\n\n参考知识库：\n').slice(1), [`- ${name}（匹配度 90%）`]);
    assert.equal(turn.requestId, turn.conversationId);
    const detail = await app.inject({
      method: 'GET',
      url: `${path}/${turn.conversationId}`,
      headers: member,
    });
    assert.equal(detail.statusCode, 200, detail.body);
    const stored = detail.json().turns;
    assert.equal(stored.length, 1);
    assert.equal(stored[0].request, request);
    assert.equal(stored[0].requestId, turn.requestId);
    assert.equal(stored[0].reply, turn.reply);
    assert.equal(searches, 1);
    assert.equal(generatedFrom.length, 1);
  } finally {
    globalThis.fetch = vectorFixture;
  }
}
