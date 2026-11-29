import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { LOCAL_ALPHA_PROVIDER_CATALOG } from '../apps/pilot-api/dist/local-provider-admin.js';

const base = '/v1';
const chats = base + '/private-conversations';
const journals = base + '/child-growth-journals';
const sources = base + '/admin/knowledge-sources';
const providers = base + '/admin/generation-providers';
const workspace = 'family-reference';
const question = '18～24 月龄适合什么亲子活动？';
const reference = {
  title: '合成亲子游戏指南',
  versionLabel: '合成版 V3',
  text: '可以轮流在纸上印三片树叶。',
};
const sourceLabel = reference.title + '（' + reference.versionLabel + '）';
const common = {
  recommendedAge: { minimumMonths: null, maximumMonths: null },
  acquiredOn: null,
  acquisitionMethod: null,
  tags: [],
  notes: null,
  catalogSource: null,
  fieldSources: [],
};
const toy = {
  ...common,
  name: '合成木块',
  brand: null,
  series: null,
  model: null,
  barcode: null,
  manufacturer: null,
  toyType: null,
  playDescription: null,
  material: null,
  safetyNotes: null,
  imageUrl: null,
};
const book = {
  ...common,
  title: '合成纸船绘本',
  subtitle: null,
  authors: [],
  translators: [],
  illustrators: [],
  publisher: null,
  publishedOn: null,
  edition: null,
  binding: null,
  pageCount: null,
  language: 'zh-CN',
  isbn10: null,
  isbn13: null,
  series: null,
  volumeNumber: null,
  subjects: [],
  bookType: null,
  description: null,
  coverUrl: null,
};

const score = { score: 45, result: 'on_schedule' };
export const reportInputs = [
  {
    path: base + '/asq3-reports',
    data: {
      report: {
        questionnaireIntervalMonths: 12,
        assessmentDate: '2025-05-01',
        domains: {
          communication: score,
          grossMotor: score,
          fineMotor: score,
          problemSolving: score,
          personalSocial: score,
        },
        notes: 'Synthetic screening',
      },
    },
    bytes: Buffer.from('%PDF-1.4\nSynthetic ASQ original\n%%EOF'),
  },
  {
    path: base + '/health-exams',
    data: {
      exam: {
        examDate: '2025-06-01',
        ageMonths: 13,
        measurements: { heightCm: 76, weightKg: 10, headCircumferenceCm: null, teethCount: null },
        assessment: 'Synthetic observation',
        followUpDate: null,
      },
    },
    bytes: Buffer.from('%PDF-1.4\nSynthetic physical exam original\n%%EOF'),
  },
];
const key = () => randomBytes(32).toString('base64url');
const source = (name, mimeType, bytes) => ({
  fileName: name,
  mimeType,
  dataBase64: bytes.toString('base64'),
});

function api(request) {
  async function json(method, path, headers, payload, status = 200) {
    const transportHeaders =
      payload === undefined
        ? headers
        : {
            ...headers,
            'content-length': String(Buffer.byteLength(JSON.stringify(payload))),
          };
    const result = await request(method, path, transportHeaders, payload);
    assert.equal(result.status, status, method + ' ' + path + ' returned ' + result.status);
    return JSON.parse(result.body);
  }
  async function create(path, headers, payload) {
    const idempotencyKey = key();
    return json(
      'POST',
      path,
      { ...headers, 'idempotency-key': idempotencyKey },
      { idempotencyKey, ...payload },
      201,
    );
  }
  async function download(path, headers, expected) {
    const result = await request('GET', path, headers);
    assert.equal(result.status, 200, 'download ' + path);
    assert.deepEqual(result.body, expected);
  }
  return { json, create, download };
}

async function journal(request, headers, note) {
  const result = await api(request).create(journals, headers, {
    journal: { observedAt: '2025-06-01', interests: ['积木'], routineNotes: note },
  });
  return result.journal;
}

async function ask(request, headers, text) {
  const result = await api(request).json(
    'POST',
    chats,
    { ...headers, 'idempotency-key': key() },
    { text },
    201,
  );
  assert.equal(result.replySource, 'provider');
  return result;
}

export async function seedHost({ request, wife, husband }) {
  const { json, create } = api(request);
  const model = LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel;
  await json('PUT', providers + '/qwen', husband, {
    model,
    apiKey: 'ci-transfer-model',
    retention: 'none',
    approvedForFamilyData: true,
  });
  await json('POST', base + '/admin/generation-provider-selection', husband, {
    providerId: 'qwen',
  });
  await json('PUT', base + '/admin/knowledge-engine', husband, {
    engineId: 'anythingllm',
    apiKey: 'ci-transfer-knowledge',
    targetId: workspace,
    approvedForLocalKnowledge: true,
  });
  const knowledge = await json('GET', base + '/admin/knowledge-engine', husband);
  assert.equal(knowledge.endpoint, 'http://127.0.0.1:23001');
  const status = await json('GET', base + '/admin/local-runtime-status', husband);
  assert.deepEqual(
    status.services
      .filter((service) => service.optional)
      .map(({ endpoint, status }) => [endpoint, status]),
    [
      ['http://127.0.0.1:23001', 'ready'],
      ['http://127.0.0.1:25982', 'ready'],
    ],
  );
  const draft = (
    await json('POST', sources, husband, {
      sourceKey: 'host-transfer-guide',
      title: reference.title,
      versionLabel: reference.versionLabel,
      sourceType: 'official_standard',
      publisher: 'Synthetic',
      approvedForKnowledge: true,
      source: source('guide.txt', 'text/plain', Buffer.from(reference.text)),
    })
  ).sources[0];
  const published = (
    await json('POST', sources + '/' + draft.versionId + '/publish', husband, {
      expectedRevision: draft.recordRevision,
      approvedForPublication: true,
    })
  ).sources[0];
  assert.equal(published.status, 'published');
  assert.equal(published.syncState, 'indexed');

  const profile = base + '/child-profile';
  const identity = await json('PUT', profile + '/identity-draft', wife, {
    expectedVersion: 0,
    identity: { nickname: '合成宝宝', birthDate: '2024-05-01' },
  });
  await json('POST', profile + '/confirm', wife, { expectedVersion: identity.version });
  const profileState = await json('GET', profile, wife);
  assert.equal(profileState.canEditIdentity, true);
  assert.equal(profileState.confirmed.profile.nickname, '合成宝宝');
  const createdToy = (await create(base + '/toys', wife, { toy })).toy;
  const createdBook = (await create(base + '/books', husband, { book })).book;
  const toyPath = base + '/toys/' + createdToy.toyId,
    bookPath = base + '/books/' + createdBook.bookId;
  await create(toyPath + '/play-events', husband, {
    event: {
      occurredOn: '2025-06-02',
      challengeId: null,
      playMode: 'guided',
      observationStage: 'exploring',
      notes: '合成玩耍事件',
    },
  });
  await create(bookPath + '/reading-events', wife, {
    event: {
      occurredOn: '2025-06-03',
      goalId: null,
      readingMode: 'co_reading',
      observationStage: 'exploring',
      comprehensionSignals: ['recognition'],
      notes: '合成阅读事件',
    },
  });
  const toyState = await json('GET', toyPath, wife),
    bookState = await json('GET', bookPath, husband);
  assert.equal(toyState.playEvents.length, 1);
  assert.equal(bookState.readingEvents.length, 1);

  const reports = [];
  for (const { path, data, bytes } of reportInputs) {
    const draftCollection = await json(
      'POST',
      path,
      { ...wife, 'idempotency-key': key() },
      {
        ...data,
        source: source('report.pdf', 'application/pdf', bytes),
        reviewedAgainstSource: true,
      },
      201,
    );
    const record = draftCollection.reports[0];
    const confirmed = await json('POST', path + '/' + record.id + '/confirm', wife, {
      expectedVersion: record.version,
    });
    assert.equal(confirmed.reports[0].status, 'confirmed');
    reports.push(confirmed.reports[0]);
  }

  const wifeTurn = await ask(request, wife, question);
  const husbandTurn = await ask(request, husband, '19 月龄可以安排什么家庭活动？');
  const removed = await journal(request, wife, '截止前删除的合成记录');
  assert.deepEqual(
    await json('DELETE', journals + '/' + removed.journalId, husband, {
      expectedVersion: removed.version,
      confirmPermanentDeletion: true,
    }),
    { deleted: true },
  );
  // No subsequent application writes on A: this committed journal is the cutover boundary.
  const last = await journal(request, husband, 'A 停写前最后保存的合成日志');
  return {
    profileState,
    toyPath,
    toyState,
    bookPath,
    bookState,
    reports,
    versionId: published.versionId,
    wifeTurn,
    husbandTurn,
    removedId: removed.journalId,
    last,
  };
}

export async function verifyRestoredKnowledge({ request, wife, expected }) {
  const { json, download } = api(request);
  const record = (await json('GET', sources, wife)).sources.find(
    (entry) => entry.versionId === expected.versionId,
  );
  assert.ok(record);
  assert.equal(record.status, 'published');
  assert.equal(record.syncState, 'indexed');
  await download(sources + '/' + record.versionId + '/source', wife, Buffer.from(reference.text));
  const preview = await json('POST', base + '/admin/knowledge-retrieval-preview', wife, {
    query: question,
  });
  assert.deepEqual(
    preview.chunks.map(({ documentId, documentName, content }) => ({
      documentId,
      documentName,
      content,
    })),
    [{ documentId: expected.versionId, documentName: sourceLabel, content: reference.text }],
    'restored workspace must retrieve the published version and its original content',
  );
}

export async function verifyRestoredHost({ request, wife, husband, expected }) {
  const { json, download } = api(request);
  const profile = base + '/child-profile';
  assert.deepEqual(await json('GET', profile, wife), expected.profileState);
  assert.equal((await json('GET', profile, husband)).canEditIdentity, false);
  await json(
    'PUT',
    profile + '/identity-draft',
    husband,
    {
      expectedVersion: expected.profileState.version,
      identity: { nickname: '权限检查', birthDate: '2024-05-01' },
    },
    403,
  );
  assert.deepEqual(await json('GET', expected.toyPath, wife), expected.toyState);
  assert.deepEqual(await json('GET', expected.bookPath, husband), expected.bookState);
  assert.deepEqual(
    (await json('GET', journals + '/' + expected.last.journalId, wife)).journal,
    expected.last,
  );
  await json('GET', journals + '/' + expected.removedId, wife, undefined, 404);
  for (const [i, { path, bytes }] of reportInputs.entries()) {
    const record = expected.reports[i];
    assert.deepEqual((await json('GET', path, wife)).reports, [record]);
    await download(path + '/' + record.id + '/source', wife, bytes);
  }
  for (const [headers, own, other] of [
    [wife, expected.wifeTurn, expected.husbandTurn],
    [husband, expected.husbandTurn, expected.wifeTurn],
  ]) {
    const list = (await json('GET', chats, headers)).conversations;
    assert.ok(list.some((item) => item.conversationId === own.conversationId));
    assert.ok(list.every((item) => item.conversationId !== other.conversationId));
    const detail = await json('GET', chats + '/' + own.conversationId, headers);
    assert.equal(detail.turns[0].reply, own.reply);
    await json('GET', chats + '/' + other.conversationId, headers, undefined, 404);
  }
  const state = await json('GET', providers, husband);
  assert.equal(state.selectedProvider, 'qwen');
  assert.deepEqual(await json('POST', providers + '/qwen/test', husband, {}), { status: 'ok' });
  await verifyRestoredKnowledge({ request, wife, expected });
  const after = await ask(request, wife, question);
  assert.ok(after.reply.includes(reference.text));
  assert.deepEqual(after.reply.split('\n\n参考知识库：\n').slice(1), [
    '- ' + sourceLabel + '（匹配度 90%）',
  ]);
  const stored = await json('GET', chats + '/' + after.conversationId, wife);
  assert.equal(stored.turns[0].reply, after.reply);
}

export async function writeOnRestoredHost({ request, wife, husband }) {
  const latest = await journal(request, wife, 'B 开放写入后的第一条合成日志');
  const reopened = await api(request).json('GET', journals + '/' + latest.journalId, husband);
  assert.deepEqual(reopened.journal, latest);
}
