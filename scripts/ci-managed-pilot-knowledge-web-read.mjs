import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { Pool } from 'pg';
import { parseSidecarEndpoints } from '@parenting-assistant/config/sidecar-endpoints';
import {
  LOCAL_REAL_TEXT_ALPHA_PRINCIPALS as family,
  parseKnowledgeWebReadDeployment,
} from '@parenting-assistant/config';
import {
  createLocalPilotRuntimeDatabaseBundle,
  NodeAes256GcmKeyringFieldProtector,
  provisionLocalPilotHousehold,
} from '@parenting-assistant/db';
import { LocalRealTextAlphaConversation } from '@parenting-assistant/local-alpha-core';
import { buildLocalPilotRealTextAlphaApp } from '../apps/pilot-api/dist/real-text-alpha-app.js';
import { LocalAlphaProviderAdmin } from '../apps/pilot-api/dist/local-provider-admin.js';
import { openLocalAlphaProviderVault } from '../apps/pilot-api/dist/local-provider-vault.js';
import { openLocalAlphaKnowledgeSourceCatalog } from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';
import { createUnixKnowledgeWebReader } from '../apps/pilot-api/dist/knowledge-web-read-socket.js';
import { createLocalPilotLocalReplyPolicy } from '../apps/pilot-api/dist/local-reply-policy.js';
import { HmacLocalPilotSessionCodec } from '../apps/pilot-api/dist/session-codec.js';
import { HmacLocalPilotRequestIdDeriver } from '../apps/pilot-api/dist/request-id-deriver.js';
import {
  DbBackedLocalPilotProofConsumer,
  HmacLocalPilotLoginProofCodec,
  issueRegisteredLocalPilotLoginProof,
} from '../apps/pilot-api/dist/login-proof.js';

import { verifyKnowledgeWebTurn } from './ci-managed-pilot-knowledge-web-turn.mjs';
import { verifyKnowledgeWebDrafts } from './ci-managed-pilot-knowledge-web-drafts.mjs';
import { verifyKnowledgeWebPublication } from './ci-managed-pilot-knowledge-web-publication.mjs';

const service = fileURLToPath(new URL('./knowledge-web-reader.mjs', import.meta.url));
const host = '127.0.0.1:3443';
const audience = 'https://' + host;
const requestHeaders = {
  host,
  origin: audience,
  'sec-fetch-site': 'same-origin',
  'sec-fetch-mode': 'cors',
  'sec-fetch-dest': 'empty',
};

async function startReader(configPath) {
  const subprocess = spawn(process.execPath, [service, configPath], {
    env: { LC_ALL: 'C', LANG: 'C' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const finished = once(subprocess, 'exit');
  const lines = createInterface({ input: subprocess.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: globalThis.AbortSignal.timeout(15000) }),
      finished.then(() => {
        throw new Error('read service exited before startup');
      }),
    ]);
    assert.deepEqual(JSON.parse(line), { status: 'ready' });
  } catch (error) {
    subprocess.kill();
    await finished;
    throw error;
  } finally {
    lines.close();
  }
  return async () => {
    subprocess.kill();
    await finished;
  };
}

// Keep the reader's query pending on a known relation in this disposable database.
async function interruptCatalogRead(owner, request) {
  await owner.query('BEGIN');
  try {
    await owner.query('LOCK TABLE local_pilot_knowledge_parts IN ACCESS EXCLUSIVE MODE');
    const pending = request().then((response) => response);
    let pid;
    for (let attempt = 0; attempt < 100 && pid === undefined; attempt++) {
      const waiting = await owner.query(`SELECT l.pid FROM pg_locks l
        JOIN pg_database d ON d.oid=l.database AND d.datname=current_database()
        WHERE l.relation='local_pilot_knowledge_parts'::regclass AND NOT l.granted
          AND l.mode='AccessShareLock' AND pg_backend_pid()=ANY(pg_blocking_pids(l.pid))`);
      assert.ok(waiting.rowCount <= 1, 'multiple backends are blocked on the test fixture');
      pid = waiting.rows[0]?.pid;
      if (pid === undefined) await delay(25);
    }
    assert.ok(Number.isInteger(pid), 'reader did not reach the locked relation');
    assert.equal(
      (await owner.query('SELECT pg_terminate_backend($1) AS stopped', [pid])).rows[0].stopped,
      true,
    );
    const interrupted = await pending;
    assert.equal(interrupted.statusCode, 503);
    assert.equal(interrupted.json().code, 'pilot_unavailable');
  } finally {
    await owner.query('ROLLBACK');
  }
}

export async function verifyKnowledgeWebRead({
  root,
  owner,
  file,
  readerConfig,
  expected,
  bytes,
  workspace,
  alias,
  restoreCatalog,
  publicationConfig,
}) {
  const { catalogId, expectedRevision, connection } = readerConfig;
  const { schema, roles, database, port } = connection;
  const deployment = { host: '127.0.0.1', port, databaseName: database };
  const coordinates = {
    schemaName: schema,
    runtimeRole: roles.runtime,
    issuerRole: roles.issuer,
    maintenanceRole: roles.maintenance,
  };
  const url = (role) =>
    'postgresql://' + role + ':' + role + '-ci-only@127.0.0.1:' + port + '/' + database;
  const provisioning = new Pool({ connectionString: url(roles.migrator) });
  try {
    await provisionLocalPilotHousehold(provisioning, coordinates, family);
  } finally {
    await provisioning.end();
  }
  const sockDir = join(root, 'sock');
  await mkdir(sockDir, { mode: 0o700 });
  const binding = { catalogId, expectedRevision, socketPath: join(sockDir, 'r.sock') };
  const cfg = await file(
    'web-reader.json',
    JSON.stringify({ ...readerConfig, socketPath: binding.socketPath }),
  );
  let stopReader;
  const vaultRoot = join(root, 'web-vault');
  const fileRoot = join(root, 'web-file');
  const fallback = await openLocalAlphaKnowledgeSourceCatalog({ root: fileRoot });
  const fileBytes = Buffer.from('fallback file only');
  const fileOnly = await fallback.createDraft({
    sourceKey: 'file-reader-example',
    versionLabel: 'v1',
    title: 'File-only draft',
    publisher: 'Synthetic',
    sourceType: 'other',
    fileName: 'file.txt',
    mimeType: 'text/plain',
    bytes: fileBytes,
    approvedForKnowledge: true,
  });
  fallback.dispose();

  const configure = new LocalAlphaProviderAdmin(
    await openLocalAlphaProviderVault({ root: vaultRoot }),
  );
  try {
    await configure.configureKnowledgeEngine({
      engineId: 'anythingllm',
      apiKey: 'synthetic-j1-only',
      targetId: workspace,
      approvedForLocalKnowledge: true,
    });
  } finally {
    await configure.close();
  }

  const issuer = new Pool({
    connectionString: url(roles.issuer),
    options: '-c search_path=' + schema,
  });
  let web;
  async function openWeb(environment) {
    const selected = parseKnowledgeWebReadDeployment(environment);
    const key = randomBytes(32);
    const protector = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'fixture',
      fingerprintKeyId: 'fixture',
      keys: [{ keyId: 'fixture', masterKey: key }],
    });
    const runtimeDatabase = await createLocalPilotRuntimeDatabaseBundle({
      databaseUrl: url(roles.runtime),
      coordinates,
      deployment,
      fieldProtector: protector,
      replyPolicy: createLocalPilotLocalReplyPolicy(),
    });
    const sessionCodec = new HmacLocalPilotSessionCodec({ audience, signingKey: randomBytes(32) });
    const proofKey = randomBytes(32);
    const codec = new HmacLocalPilotLoginProofCodec({ signingKey: proofKey });
    const proofConsumer = new DbBackedLocalPilotProofConsumer({ codec, runtimeDatabase });
    const vault = await openLocalAlphaProviderVault({ root: vaultRoot });
    const admin = new LocalAlphaProviderAdmin(
      vault,
      selected ? undefined : await openLocalAlphaKnowledgeSourceCatalog({ root: fileRoot }),
      selected ? createUnixKnowledgeWebReader(selected) : undefined,
      null,
      parseSidecarEndpoints(environment),
    );
    const conversation = new LocalRealTextAlphaConversation({
      turns: runtimeDatabase.turns,
      childProfiles: runtimeDatabase.childProfiles,
      asq3Reports: runtimeDatabase.asq3Reports,
      healthExams: runtimeDatabase.healthExams,
      growthJournals: runtimeDatabase.childGrowthJournals,
      toys: runtimeDatabase.toys,
      books: runtimeDatabase.books,
      generationProvider: admin,
      knowledgeProvider: admin,
      includeRecentProviderContext: false,
    });
    const app = await buildLocalPilotRealTextAlphaApp(
      {
        audience,
        runtimeDatabase,
        proofConsumer,
        sessionCodec,
        requestIdDeriver: new HmacLocalPilotRequestIdDeriver({ derivationKey: randomBytes(32) }),
      },
      conversation,
      admin,
    );
    async function login(memberId) {
      const signing = new HmacLocalPilotLoginProofCodec({ signingKey: proofKey });
      const issued = await issueRegisteredLocalPilotLoginProof({
        codec: signing,
        provider: issuer,
        coordinates,
        principal: { householdId: family.householdId, memberId },
        memberVersion: 1,
        audience,
      }).finally(() => signing.dispose());
      assert.ok(issued);
      const r = await app.inject({
        method: 'POST',
        url: '/v1/auth/sessions',
        headers: requestHeaders,
        payload: { proof: issued.proof },
      });
      assert.equal(r.statusCode, 201);
      return {
        ...requestHeaders,
        cookie: r.headers['set-cookie'].split(';')[0],
        'x-csrf-token': r.json().csrfToken,
      };
    }
    return { app, admin, login };
  }
  const list = '/v1/admin/knowledge-sources';
  const original = (id) => list + '/' + id + '/source';
  const preview = '/v1/admin/knowledge-retrieval-preview';
  const req = (method, url, headers, payload) => web.app.inject({ method, url, headers, payload });
  const inbox = (headers) => req('GET', '/v1/review-inbox', headers);
  async function verifyPublishTask(headers, versionId, canAct) {
    const response = await inbox(headers);
    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.deepEqual(body.incompleteSources, []);
    const task = body.items.find(
      (item) =>
        item.subjectKind === 'knowledge_source' &&
        item.subjectId === versionId &&
        item.action === 'publish_knowledge_source',
    );
    assert.ok(task, 'missing publish task for the selected catalog draft');
    assert.equal(task.canAct, canAct);
  }
  const fetchBefore = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (address, init) => {
    fetches++;
    assert.equal(
      String(address),
      'http://127.0.0.1:3001/api/v1/workspace/' + workspace + '/vector-search',
    );
    assert.equal(init.method, 'POST');
    return Promise.resolve(
      globalThis.Response.json({
        results: [
          alias,
          'pakb-' + expected.other + '.txt',
          'synthetic-old-alias',
          'withdrawn-synthetic-alias',
          'unmanaged',
        ].map((name, i) => ({
          id: 'hit-' + i,
          text: 'Synthetic reference',
          metadata: { title: name },
          score: 0.9,
        })),
      }),
    );
  };
  try {
    stopReader = await startReader(cfg);
    const selected = {
      PA_KNOWLEDGE_READ_MODE: 'postgres-test',
      PA_KNOWLEDGE_READ_SOCKET: binding.socketPath,
      PA_KNOWLEDGE_READ_CATALOG_ID: catalogId,
      PA_KNOWLEDGE_READ_REVISION: String(expectedRevision),
    };
    web = await openWeb(selected);
    const member = await web.login(family.wifeMemberId),
      admin = await web.login(family.husbandMemberId);
    assert.equal((await req('GET', list, requestHeaders)).statusCode, 401);
    for (const headers of [member, admin]) {
      const r = await req('GET', list, headers);
      assert.equal(r.statusCode, 200);
      const body = r.json();
      assert.equal(body.readOnly, true);
      assert.equal(body.canManage, false);
      assert.equal(body.publishSupported, false);
      assert.ok(body.sources.some((x) => x.versionId === expected.current));
      assert.ok(!body.sources.some((x) => x.versionId === fileOnly.versionId));
      const source = await req('GET', original(expected.current), headers);
      assert.equal(source.statusCode, 200);
      assert.deepEqual(source.rawPayload, bytes);
    }
    await verifyPublishTask(admin, expected.draft, false);
    const readCatalog = () => req('GET', list, member);
    await interruptCatalogRead(owner, readCatalog);
    const recovered = await readCatalog();
    assert.equal(recovered.statusCode, 200);
    assert.ok(recovered.json().sources.some((row) => row.versionId === expected.current));
    const withdrawn = await req('GET', original(expected.withdrawn), member);
    assert.equal(withdrawn.statusCode, 409);
    assert.equal(withdrawn.json().code, 'knowledge_source_source_unavailable');
    const result = await req('POST', preview, member, { query: 'synthetic query' });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(
      result.json().chunks.map((x) => x.documentId),
      [expected.current],
    );
    const answer = await web.admin.retrieve({
      query: 'synthetic query',
      limit: 3,
      classification: 'family_sensitive',
      correlationId: 'web-read-ci',
      timeoutMs: 5000,
    });
    assert.deepEqual(
      answer.chunks.map((x) => x.documentId),
      [expected.current],
    );
    await verifyKnowledgeWebTurn({
      app: web.app,
      admin: web.admin,
      member,
      expectedVersionId: expected.current,
      workspace,
    });
    const before = fetches;
    for (const [headers, status] of [
      [member, 403],
      [admin, 409],
    ]) {
      const r = await req('POST', list + '/' + expected.earlier + '/publish', headers, {
        expectedRevision: 1,
        approvedForPublication: true,
      });
      assert.equal(r.statusCode, status);
      if (status === 409) assert.equal(r.json().code, 'knowledge_source_action_invalid');
    }
    const retarget = (headers) =>
      req('PATCH', '/v1/admin/knowledge-engine/target', headers, {
        engineId: 'anythingllm',
        targetId: 'unrelated-workspace',
        approvedForLocalKnowledge: true,
      });
    const conflict = await retarget(admin);
    assert.equal(conflict.statusCode, 409);
    assert.equal(conflict.json().code, 'knowledge_source_target_in_use');
    assert.equal(fetches, before);
    await owner.query(
      'UPDATE local_pilot_knowledge_catalogs SET catalog_revision=catalog_revision+1 WHERE catalog_id=$1',
      [catalogId],
    );
    assert.equal((await req('GET', list, admin)).statusCode, 503);
    assert.equal((await req('GET', original(expected.current), member)).statusCode, 503);
    const stale = await req('POST', preview, member, { query: 'stale' });
    assert.equal(stale.statusCode, 503);
    assert.equal(stale.json().code, 'pilot_unavailable');
    assert.equal(fetches, before);
    // Closing the old server must preserve a replacement at the public endpoint.
    await rename(binding.socketPath, join(sockDir, 'detached'));
    await writeFile(binding.socketPath, 'synthetic replacement', { mode: 0o600, flag: 'wx' });
    await stopReader();
    stopReader = undefined;
    assert.equal(await readFile(binding.socketPath, 'utf8'), 'synthetic replacement');
    assert.equal((await retarget(admin)).statusCode, 503);
    const degraded = await inbox(admin);
    assert.equal(degraded.statusCode, 200);
    assert.deepEqual(degraded.json().incompleteSources, ['knowledge_source']);
    assert.equal((await req('GET', list, requestHeaders)).statusCode, 401);
    assert.equal((await req('GET', list, member)).statusCode, 503);
    assert.equal((await req('GET', original(fileOnly.versionId), member)).statusCode, 503);
    await web.app.close();
    web = undefined;

    for (const environment of [{ ...selected, PA_KNOWLEDGE_READ_MODE: 'file' }, {}]) {
      web = await openWeb(environment);
      const restored = await web.login(family.husbandMemberId);
      await verifyPublishTask(restored, fileOnly.versionId, true);
      const back = await req('GET', list, restored);
      assert.equal(back.statusCode, 200);
      assert.equal(back.json().canManage, true);
      const engine = await req('GET', '/v1/admin/knowledge-engine', restored);
      assert.equal(engine.statusCode, 200);
      assert.equal(engine.json().targetId, workspace);
      assert.deepEqual(
        back.json().sources.map((x) => x.versionId),
        [fileOnly.versionId],
      );
      assert.deepEqual(
        (await req('GET', original(fileOnly.versionId), restored)).rawPayload,
        fileBytes,
      );
      assert.equal((await req('GET', original(expected.current), restored)).statusCode, 404);
      await web.app.close();
      web = undefined;
    }
    process.stdout.write(
      'J1: authenticated Web routes read PostgreSQL versions, original bytes and scoped citations via a private reader, refused writes before engine calls, recovered after an interrupted PostgreSQL connection, failed closed on stale or stopped readers, and reopened the default file catalog.\n',
    );
    await verifyKnowledgeWebDrafts({
      owner,
      file,
      readerConfig: { ...readerConfig, expectedRevision: expectedRevision + 1 },
      socketDirectory: sockDir,
      startReader,
      openWeb,
      publicHeaders: requestHeaders,
      restoreCatalog,
    });
    assert.equal(fetches, before);
    await verifyKnowledgeWebPublication({
      config: await publicationConfig(fileRoot),
      owner,
      file,
      sockDir,
      workspace,
      startReader,
      openWeb,
    });
  } finally {
    globalThis.fetch = fetchBefore;
    await web?.app.close();
    await stopReader?.();
    await issuer.end();
  }
}
