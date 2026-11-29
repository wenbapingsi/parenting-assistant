import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL } from 'node:url';

import {
  buildLocalRealTextAlphaRuntimeEnvironment,
  LocalRealTextAlphaRunnerError,
  prepareLocalRealTextAlphaRuntime,
  runLocalRealTextAlphaCommand,
  runLocalRealTextAlphaManagedCommand,
} from './local-real-text-alpha.mjs';

const DATABASE_URL =
  'postgresql://parenting_alpha_runtime_v1:runtime-password@127.0.0.1:5432/parenting_alpha_v1';
const SECRET_ROOT = '/private/tmp/parenting-alpha-private/alpha-secrets';
const DEFAULT_SECRET_ROOT = join(homedir(), '.parenting-assistant-alpha-private', 'alpha-secrets');
const OPENAI_KEY = 'test-only-openai-key-that-must-not-be-printed';
const VERSIONS = Object.freeze({ node: '24.18.0', npm: '11.12.1' });
const ALPHA_WEB_ROOT = new URL('../apps/pilot-api/public/real-text-alpha/', import.meta.url);

test('repository exposes build-gated doctor and one-command web entrypoints', async () => {
  const repositoryPackage = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(
    repositoryPackage.scripts['alpha:doctor'],
    'npm run build && node scripts/local-real-text-alpha.mjs doctor',
  );
  assert.equal(
    repositoryPackage.scripts['alpha:proof:reissue'],
    'npm run build && node apps/pilot-api/dist/real-text-alpha-proof-reissue-index.js',
  );
  assert.equal(
    repositoryPackage.scripts['alpha:web'],
    'npm run build && node scripts/local-real-text-alpha.mjs web',
  );
  assert.equal(
    repositoryPackage.scripts['alpha:web:up'],
    'npm run build && node scripts/local-real-text-alpha.mjs up',
  );
  assert.equal(
    repositoryPackage.scripts['alpha:web:status'],
    'node scripts/local-real-text-alpha.mjs status',
  );
  assert.equal(
    repositoryPackage.scripts['alpha:web:restart'],
    'npm run build && node scripts/local-real-text-alpha.mjs restart',
  );
  assert.equal(
    repositoryPackage.scripts['alpha:web:stop'],
    'node scripts/local-real-text-alpha.mjs stop',
  );
  assert.equal(
    repositoryPackage.scripts['alpha:web:logs'],
    'node scripts/local-real-text-alpha.mjs logs',
  );
  assert.equal(
    repositoryPackage.scripts['check:alpha-web'],
    'node --test scripts/local-real-text-alpha.node-test.mjs',
  );
  assert.match(repositoryPackage.scripts.check, /npm run check:alpha-web/u);
});

test('web assets expose the server-restored private conversation workspace', async () => {
  const [html, script, styles] = await Promise.all(
    ['index.html', 'app.js', 'styles.css'].map(
      async (name) => await readFile(new URL(name, ALPHA_WEB_ROOT), 'utf8'),
    ),
  );

  for (const id of [
    'conversation-list',
    'conversation-list-state',
    'new-conversation-button',
    'refresh-conversations-button',
    'conversation-binding',
    'delete-conversation-button',
    'child-profile-discard-button',
    'child-profile-deactivate-button',
    'child-profile-test-button',
    'child-profile-history-list',
    'child-profile-tab-journal',
    'child-profile-panel-journal',
    'child-basic-query-tab',
    'child-basic-edit-tab',
    'child-basic-query-view',
    'child-basic-edit-view',
    'child-journal-query-tab',
    'child-journal-create-tab',
    'child-journal-query-view',
    'child-journal-create-view',
    'child-profile-observed-at',
    'child-profile-new-stage-button',
    'child-profile-edit-identity-button',
    'child-profile-save-identity-button',
    'child-profile-cancel-identity-button',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`, 'u'));
  }
  for (const path of [
    "'/pilot/v1/private-conversations'",
    '`/pilot/v1/private-conversations/${encodeURIComponent(conversationId)}`',
    '`/pilot/v1/private-conversations/${encodeURIComponent(targetConversationId)}/turns`',
    '`/pilot/v1/private-conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(requestId)}/feedback`',
  ]) {
    assert.ok(script.includes(path), `missing workspace path: ${path}`);
  }
  for (const reason of ['incorrect', 'not_relevant', 'unclear', 'too_generic', 'unsafe', 'other']) {
    assert.match(script, new RegExp(`${reason}:`, 'u'));
  }
  assert.match(
    script,
    /body: JSON\.stringify\(\{ feedback: requested\.feedback, reason: requested\.feedbackReason \}\)/u,
  );
  assert.match(script, /globalThis\.confirm/u);
  assert.match(script, /payload\.deleted !== true/u);
  assert.match(script, /clientState\.sessionGeneration/u);
  assert.match(script, /clientState\.conversationDetailGeneration/u);
  assert.match(script, /clientState\.turnGeneration/u);
  assert.match(script, /sessionGeneration !== clientState\.sessionGeneration/u);
  assert.match(script, /generation !== clientState\.providerRequestGeneration/u);
  assert.doesNotMatch(script, /clientState\.feedbackBusyRequestIds\.size > 0/u);
  assert.match(script, /clientState\.feedbackBusyRequestIds\.has\(turn\.requestId\)/u);
  assert.match(script, /\(!clientState\.providerBusy \|\| hasPersistedConversation\)/u);
  assert.match(script, /\(!clientState\.conversationListBusy \|\| hasPersistedConversation\)/u);
  assert.match(script, /function invalidateConversationListRefreshForTurn\(\)/u);
  assert.match(script, /clientState\.conversationBindingVerified/u);
  assert.match(script, /if \(turn\.replayed\) meta\.append\(createReplayBadge\(\)\)/u);
  assert.match(script, /source === 'unknown' \|\| source === 'stored_replay'/u);
  assert.match(script, /legacy_unknown/u);
  assert.match(script, /'\/pilot\/v1\/child-profile\/deactivate'/u);
  assert.match(script, /path: '\/pilot\/v1\/child-profile\/draft'/u);
  assert.match(script, /method: 'DELETE'/u);
  assert.match(script, /expectedVersion: clientState\.childProfileVersion/u);
  assert.match(script, /expectedVersion: clientState\.childProfileConfirmed\.version/u);
  assert.match(
    script,
    /function testConfirmedChildProfile\(\)[\s\S]*?clientState\.turnBusy[\s\S]*?startNewConversation\(\)/u,
  );
  assert.match(script, /当前输入框已有未发送内容；请先发送或清空/u);
  assert.match(script, /if \(!startNewConversation\(\)\)/u);
  assert.match(
    script,
    /else if \(conversations\.length === 0 && !clientState\.newConversation\) \{\s*enterNewConversationState\(\);/u,
  );
  assert.match(script, /function validProfileTimestamp\(value\)/u);
  assert.match(script, /history\[history\.length - 1\]\.version <= entry\.version/u);
  assert.match(script, /history\[0\]\?\.version !== payload\.version/u);
  assert.match(script, /value\.status === 'superseded'.*retiredAt === null/su);
  assert.match(script, /childProfileVersionUsed/u);
  assert.match(script, /带入宝宝资料 v\$\{version\}/u);
  assert.match(script, /本轮未带入结构化资料/u);
  assert.match(script, /资料使用情况未知/u);
  assert.match(script, /未记录资料版本/u);
  assert.match(script, /已有对话正文是独立上下文/u);
  assert.match(script, /根据宝宝现在的年龄和兴趣，推荐一个十分钟亲子活动。/u);
  assert.match(script, /childProfileDifferenceSummary/u);
  assert.match(script, /function childAgeMonthsAt\(birthDate, observedAt\)/u);
  assert.match(script, /function startNewChildProfileStage\(focusTab = false\)/u);
  assert.match(script, /\/pilot\/v1\/child-profile\/identity-draft/u);
  assert.doesNotMatch(script, /\/pilot\/v1\/child-profile\/observation-draft/u);
  assert.match(script, /\/pilot\/v1\/child-growth-journals/u);
  assert.match(script, /function beginChildProfileIdentityEdit\(focusTab = false\)/u);
  assert.match(script, /right\.profile\.observedAt\.localeCompare\(left\.profile\.observedAt\)/u);
  assert.match(html, /原生成长日志/u);
  assert.match(html, /旧版阶段记录（只读）/u);
  assert.match(script, /path: 'child\/journal'/u);
  assert.match(script, /selectChildProfileWorkspaceView\('basic', 'query'\)/u);
  assert.match(script, /selectChildProfileWorkspaceView\('journal', 'query'\)/u);
  assert.match(script, /clientState\.childProfileRequestGeneration/u);
  assert.match(script, /function validGrowthJournalContext\(value\)/u);
  assert.match(script, /function createGrowthJournalContextPanel\(context, replySource\)/u);
  assert.match(script, /找到成长日志 · 本轮未使用/u);
  assert.match(script, /回答时采用第 \$\{source\.version\} 版/u);
  assert.match(script, /系统不会用其他记录替代/u);
  assert.match(script, /旧会话中的回答和来源说明不会自动删除/u);
  assert.match(styles, /\.growth-journal-usage-badge\.is-not-used/u);
  assert.doesNotMatch(html, /id="clear-view-button"/u);
  assert.doesNotMatch(script, /localStorage/u);

  const persistenceFunction = script.slice(
    script.indexOf('function persistSession'),
    script.indexOf('function clearStoredSession'),
  );
  assert.doesNotMatch(persistenceFunction, /conversation|request|reply|feedback/iu);
  assert.match(styles, /\.conversation-list-item\[aria-current='true'\]/u);
  assert.match(styles, /\.message-feedback/u);
  assert.match(styles, /\.danger-button/u);
});

test('uses the configured listener, public origin and database in the normal preflight', async () => {
  const target = 'postgresql://family_runtime:fixture@127.0.0.1:5543/family_test';
  const environment = operatorEnvironment({
    PA_PUBLIC_ORIGIN: 'https://family.example.test:9443',
    PA_LISTEN_HOST: '127.0.0.1',
    PA_LISTEN_PORT: '8445',
    PA_DATABASE_URL: target,
    PA_DB_RUNTIME_ROLE: 'family_runtime',
    PA_DB_SCHEMA: 'family_schema',
    PA_TRUSTED_PROXIES: '127.0.0.2',
  });
  const checked = [];
  const deps = {
    ...fakeDependencies(),
    assertConfiguration(runtime) {
      assert.equal(runtime.DATABASE_URL, target);
      assert.equal(runtime.PORT, '8445');
      assert.equal(runtime.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN, 'false');
    },
    checkDatabase(dsn, server) {
      checked.push('db');
      assert.equal(dsn, target);
      assert.equal(server.coordinates.schemaName, 'family_schema');
    },
    checkPort(host, port) {
      checked.push('port');
      assert.deepEqual([host, port], ['127.0.0.1', 8445]);
    },
  };
  const result = await prepareLocalRealTextAlphaRuntime(environment, deps);
  assert.equal(result.audience, environment.PA_PUBLIC_ORIGIN);
  assert.deepEqual(checked, ['db', 'port']);
  checked.length = 0;
  await prepareLocalRealTextAlphaRuntime(environment, deps, { requireFreePort: false });
  assert.deepEqual(checked, ['db']);
});

test('existing deployment commands refuse missing or replaced expectations before reading data', () => {
  const explicit = { PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/synthetic-unused-bundle' };
  for (const [command, env, code] of [
    ['capture', {}, 'PA_REDEPLOYMENT_SECRET_ROOT_REQUIRED'],
    ['start-existing', explicit, 'PA_REDEPLOYMENT_BINDING_REQUIRED'],
    [
      'capture',
      { ...explicit, PA_REDEPLOYMENT_BINDING: 'existing' },
      'PA_REDEPLOYMENT_BINDING_ALREADY_SET',
    ],
  ]) {
    const result = spawnSync(process.execPath, ['scripts/web-redeployment.mjs', command], {
      env,
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stderr.split('\n')[0], code);
    assert.equal(result.stdout, '');
  }
});

test('configured Web origin disables quick login before composing and identifies the browser URL', async () => {
  const site = {
    PA_WEB_AUTH_ORIGIN: 'https://family.example.test:8450',
    PA_WEB_AUTH_RP_ID: 'family.example.test',
  };
  const source = operatorEnvironment({ ...site, PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true' });
  const runtime = buildLocalRealTextAlphaRuntimeEnvironment(source, DATABASE_URL, VERSIONS);
  assert.equal(runtime.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN, 'false');
  assert.equal(runtime.PA_WEB_AUTH_ORIGIN, site.PA_WEB_AUTH_ORIGIN);
  assert.equal(runtime.PA_WEB_AUTH_RP_ID, site.PA_WEB_AUTH_RP_ID);
  const prepared = await prepareLocalRealTextAlphaRuntime(source, {
    ...fakeDependencies(),
    assertConfiguration: async (env) =>
      assert.equal(env.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN, 'false'),
  });
  assert.equal(prepared.audience, site.PA_WEB_AUTH_ORIGIN);

  const calls = [];
  await assert.rejects(
    prepareLocalRealTextAlphaRuntime(
      operatorEnvironment({ PA_WEB_AUTH_RP_ID: 'family.example.test' }),
      fakeDependencies({ calls }),
    ),
    { code: 'ALPHA_WEB_AUTH_CONFIGURATION_INVALID' },
  );
  assert.ok(!calls.includes('load-secrets'));
});

test('forwards the selected quota store and rejects an unknown mode before loading secrets', async () => {
  const source = operatorEnvironment({ PA_WEB_RATE_LIMIT_STORE: 'postgres' });
  assert.equal(
    buildLocalRealTextAlphaRuntimeEnvironment(source, DATABASE_URL, VERSIONS)
      .PA_WEB_RATE_LIMIT_STORE,
    'postgres',
  );
  const calls = [];
  await assert.rejects(
    prepareLocalRealTextAlphaRuntime(
      { ...source, PA_WEB_RATE_LIMIT_STORE: 'invalid' },
      fakeDependencies({ calls }),
    ),
    { code: 'ALPHA_SERVER_CONFIGURATION_INVALID' },
  );
  assert.ok(!calls.includes('load-secrets'));
});

test('passes deployment sidecar origins to Web and rejects an invalid origin before loading secrets', async () => {
  const endpoints = {
    PA_DOCLING_ORIGIN: 'http://[::1]:15002',
    PA_ANYTHINGLLM_ORIGIN: 'http://127.0.0.1:13001',
    PA_RAGFLOW_ORIGIN: 'http://127.0.0.1:19380',
  };
  const source = operatorEnvironment(endpoints);
  const runtime = buildLocalRealTextAlphaRuntimeEnvironment(source, DATABASE_URL, VERSIONS);
  for (const [name, endpoint] of Object.entries(endpoints)) assert.equal(runtime[name], endpoint);
  const calls = [];
  await assert.rejects(
    prepareLocalRealTextAlphaRuntime(
      { ...source, PA_DOCLING_ORIGIN: 'http://0.0.0.0:5002' },
      fakeDependencies({ calls }),
    ),
    { code: 'ALPHA_SERVER_CONFIGURATION_INVALID' },
  );
  assert.ok(!calls.includes('load-secrets'));
});

test('runtime environment enables browser provider setup and removes injected credentials', () => {
  const environment = buildLocalRealTextAlphaRuntimeEnvironment(
    operatorEnvironment({
      PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'false',
      PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL:
        'postgresql://bootstrap-admin:secret@127.0.0.1:5432/postgres',
      FIELD_ENCRYPTION_KEY: 'unrelated-secret',
      MINIMAX_API_KEY: 'unused-minimax-credential',
      MINIMAX_GROUP_ID: 'unused-minimax-group',
      DASHSCOPE_API_KEY: 'unused-dashscope-credential',
      QWEN_API_KEY: 'unused-qwen-credential',
      ALIBABA_CLOUD_API_KEY: 'unused-alibaba-cloud-credential',
      ZAI_API_KEY: 'unused-zai-credential',
      ZHIPUAI_API_KEY: 'unused-zhipuai-credential',
      BIGMODEL_API_KEY: 'unused-bigmodel-credential',
      GLM_API_KEY: 'unused-glm-credential',
      MOONSHOT_API_KEY: 'unused-moonshot-credential',
      KIMI_API_KEY: 'unused-kimi-credential',
    }),
    DATABASE_URL,
    VERSIONS,
  );

  assert.equal(environment.NODE_ENV, 'development');
  assert.equal(environment.PORT, '3444');
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA, 'true');
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN, 'true');
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED, 'true');
  assert.equal(environment.PA_LOCAL_DEMO, 'false');
  assert.equal(environment.PA_LOCAL_DURABLE, 'false');
  assert.equal(environment.GENERATION_PROVIDER, 'local_admin');
  assert.equal(environment.GENERATION_PROVIDER_RETENTION, 'unreviewed');
  assert.equal(environment.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA, 'false');
  assert.equal(environment.OCR_ENABLED, 'true');
  assert.equal(environment.OCR_PROVIDER, 'client');
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER, undefined);
  assert.equal(environment.ALIBABA_CLOUD_ACCESS_KEY_ID, undefined);
  assert.equal(environment.ALIBABA_CLOUD_ACCESS_KEY_SECRET, undefined);
  assert.equal(environment.ALIBABA_CLOUD_SECURITY_TOKEN, undefined);
  assert.equal(environment.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA, undefined);
  assert.equal(environment.OPENAI_MODEL, undefined);
  assert.equal(environment.OPENAI_API_KEY, undefined);
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION, undefined);
  assert.equal(environment.DATABASE_URL, DATABASE_URL);
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT, SECRET_ROOT);
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL, undefined);
  assert.equal(environment.FIELD_ENCRYPTION_KEY, undefined);
  for (const name of [
    'MINIMAX_API_KEY',
    'MINIMAX_GROUP_ID',
    'DASHSCOPE_API_KEY',
    'QWEN_API_KEY',
    'ALIBABA_CLOUD_API_KEY',
    'ZAI_API_KEY',
    'ZHIPUAI_API_KEY',
    'BIGMODEL_API_KEY',
    'GLM_API_KEY',
    'MOONSHOT_API_KEY',
    'KIMI_API_KEY',
  ]) {
    assert.equal(environment[name], undefined);
  }
});

test('selects Vision only for an explicit local development request', () => {
  const operator = operatorEnvironment({
    PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER: 'local',
    NODE_ENV: 'development',
  });
  const selectLocal = () =>
    buildLocalRealTextAlphaRuntimeEnvironment(operator, DATABASE_URL, VERSIONS);
  if (process.platform === 'darwin') assert.equal(selectLocal().OCR_PROVIDER, 'local');
  else assert.throws(selectLocal, { code: 'ALPHA_OCR_PROVIDER_INVALID' });
  assert.throws(
    () =>
      buildLocalRealTextAlphaRuntimeEnvironment(
        { ...operator, NODE_ENV: 'production' },
        DATABASE_URL,
        VERSIONS,
      ),
    { code: 'ALPHA_OCR_PROVIDER_INVALID' },
  );
});

test('runtime environment admits only an explicitly selected and approved cloud OCR setup', () => {
  const environment = buildLocalRealTextAlphaRuntimeEnvironment(
    operatorEnvironment({
      PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER: 'aliyun',
      ALIBABA_CLOUD_ACCESS_KEY_ID: 'test-only-ocr-access-key',
      ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'test-only-ocr-access-secret',
      ALIBABA_CLOUD_SECURITY_TOKEN: 'test-only-ocr-security-token',
      ALIYUN_OCR_ENDPOINT: 'ocr-api.cn-hangzhou.aliyuncs.com',
      ALIYUN_OCR_RETENTION: 'contractual',
      ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'true',
    }),
    DATABASE_URL,
    VERSIONS,
  );

  assert.equal(environment.OCR_PROVIDER, 'aliyun');
  assert.equal(environment.OCR_ENABLED, 'true');
  assert.equal(environment.ALIBABA_CLOUD_ACCESS_KEY_ID, 'test-only-ocr-access-key');
  assert.equal(environment.ALIBABA_CLOUD_ACCESS_KEY_SECRET, 'test-only-ocr-access-secret');
  assert.equal(environment.ALIBABA_CLOUD_SECURITY_TOKEN, 'test-only-ocr-security-token');
  assert.equal(environment.ALIYUN_OCR_RETENTION, 'contractual');
  assert.equal(environment.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA, 'true');
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER, undefined);
});

test('test Web gets the selected knowledge socket binding and rejects incomplete settings', () => {
  const binding = {
    PA_KNOWLEDGE_READ_MODE: 'postgres-test',
    PA_KNOWLEDGE_READ_SOCKET: '/private/tmp/reader/service.sock',
    PA_KNOWLEDGE_READ_CATALOG_ID: '69ec9b85-d094-43a8-8c14-f578e978bd05',
    PA_KNOWLEDGE_READ_REVISION: '7',
  };
  const env = buildLocalRealTextAlphaRuntimeEnvironment(
    operatorEnvironment({ ...binding, PA_MANAGED_PG_MIGRATOR_PASSWORD: 'test-only' }),
    DATABASE_URL,
    VERSIONS,
  );
  for (const [key, value] of Object.entries(binding)) assert.equal(env[key], value);
  assert.equal(env.PA_MANAGED_PG_MIGRATOR_PASSWORD, undefined);
  assert.throws(
    () =>
      buildLocalRealTextAlphaRuntimeEnvironment(
        operatorEnvironment({ PA_KNOWLEDGE_READ_MODE: 'postgres-test' }),
        DATABASE_URL,
        VERSIONS,
      ),
    { code: 'ALPHA_KNOWLEDGE_READ_CONFIGURATION_INVALID' },
  );
});

test('runtime forwards the configured private report namespace and rejects an incomplete binding', () => {
  const binding = {
    PA_REPORT_BLOB_WRITE_SOCKET: '/private/tmp/synthetic-sockets/write.sock',
    PA_REPORT_BLOB_READ_ROOT: '/private/tmp/synthetic-ciphertexts',
    PA_REPORT_BLOB_BACKEND_ID: 'reports-test',
    PA_REPORT_BLOB_NAMESPACE_ID: '11111111-1111-4111-8111-111111111111',
  };
  const environment = buildLocalRealTextAlphaRuntimeEnvironment(
    operatorEnvironment({
      ...binding,
      PA_REPORT_OBJECT_WRITER_CONFIG: '/private/tmp/test-writer-config.json',
      PA_MANAGED_PG_MIGRATOR_PASSWORD: 'test-only',
    }),
    DATABASE_URL,
    VERSIONS,
  );
  for (const [key, value] of Object.entries(binding)) assert.equal(environment[key], value);
  assert.equal(environment.PA_REPORT_OBJECT_WRITER_CONFIG, undefined);
  assert.equal(environment.PA_MANAGED_PG_MIGRATOR_PASSWORD, undefined);
  assert.throws(
    () =>
      buildLocalRealTextAlphaRuntimeEnvironment(
        operatorEnvironment({ PA_REPORT_BLOB_READ_ROOT: binding.PA_REPORT_BLOB_READ_ROOT }),
        DATABASE_URL,
        VERSIONS,
      ),
    { code: 'ALPHA_REPORT_BLOB_CONFIGURATION_INVALID' },
  );
});

test('runtime environment enables local health answers by default and accepts an explicit off switch', () => {
  const enabled = buildLocalRealTextAlphaRuntimeEnvironment(
    operatorEnvironment(),
    DATABASE_URL,
    VERSIONS,
  );
  const disabled = buildLocalRealTextAlphaRuntimeEnvironment(
    operatorEnvironment({ PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: 'false' }),
    DATABASE_URL,
    VERSIONS,
  );

  assert.equal(enabled.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED, 'true');
  assert.equal(disabled.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED, 'false');
});

test('runtime environment requires only the private bundle path and pinned tools', () => {
  const cases = [
    {
      override: {},
      versions: { node: '26.0.0', npm: '11.12.1' },
      code: 'ALPHA_NODE_VERSION_INVALID',
    },
    {
      override: {},
      versions: { node: '24.18.0', npm: '12.0.0' },
      code: 'ALPHA_NPM_VERSION_INVALID',
    },
    {
      override: { PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER: 'automatic' },
      versions: VERSIONS,
      code: 'ALPHA_OCR_PROVIDER_INVALID',
    },
    {
      override: { PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: 'automatic' },
      versions: VERSIONS,
      code: 'ALPHA_HEALTH_ANSWERS_INVALID',
    },
  ];

  for (const entry of cases) {
    assert.throws(
      () =>
        buildLocalRealTextAlphaRuntimeEnvironment(
          operatorEnvironment(entry.override),
          DATABASE_URL,
          entry.versions,
        ),
      (error) => error instanceof LocalRealTextAlphaRunnerError && error.code === entry.code,
    );
  }
});

test('runtime environment uses the conventional private bundle when no override is present', () => {
  const environment = buildLocalRealTextAlphaRuntimeEnvironment(
    operatorEnvironment({ PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: undefined }),
    DATABASE_URL,
    VERSIONS,
  );
  assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT, DEFAULT_SECRET_ROOT);
});

test('doctor validates secret custody, configuration, database and port without disclosing values', async () => {
  const calls = [];
  let disposed = false;
  let started = false;
  const output = captureOutput();
  const dependencies = fakeDependencies({
    calls,
    onDispose: () => {
      disposed = true;
    },
    onStart: async () => {
      started = true;
      return 0;
    },
  });

  const result = await runLocalRealTextAlphaCommand(
    'doctor',
    operatorEnvironment(),
    dependencies,
    output,
  );

  assert.equal(result, 0);
  assert.equal(disposed, true);
  assert.equal(started, false);
  assert.deepEqual(calls, ['versions', 'load-secrets', 'tls', 'configuration', 'database', 'port']);
  assert.match(output.value(), /productionReady=false/u);
  assert.match(output.value(), /接受客户端 OCR 结果/u);
  assert.match(output.value(), /实验性普通健康回答已开启/u);
  for (const secret of [OPENAI_KEY, DATABASE_URL, 'runtime-password', SECRET_ROOT]) {
    assert.doesNotMatch(output.value(), new RegExp(escapeRegExp(secret), 'u'));
  }
});

test('web starts only after the same doctor and passes the normalized environment', async () => {
  const output = captureOutput();
  let startedEnvironment;
  const result = await runLocalRealTextAlphaCommand(
    'web',
    operatorEnvironment(),
    fakeDependencies({
      onStart: async (environment) => {
        startedEnvironment = environment;
        return 17;
      },
    }),
    output,
  );

  assert.equal(result, 17);
  assert.equal(startedEnvironment.OPENAI_API_KEY, undefined);
  assert.equal(startedEnvironment.GENERATION_PROVIDER, 'local_admin');
  assert.equal(startedEnvironment.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN, 'true');
  assert.equal(startedEnvironment.OCR_PROVIDER, 'client');
  assert.equal(startedEnvironment.DATABASE_URL, DATABASE_URL);
  assert.match(output.value(), /Web UI：https:\/\/127\.0\.0\.1:3444/u);
  assert.match(output.value(), /本地快速登录已启用/u);
  assert.match(output.value(), /直接选择丈夫或妻子身份登录/u);
  assert.doesNotMatch(output.value(), new RegExp(escapeRegExp(OPENAI_KEY), 'u'));
  assert.doesNotMatch(output.value(), /runtime-password/u);
});

test('managed up runs the full preflight and starts one detached service', async () => {
  const output = captureOutput();
  const calls = [];
  let startedEnvironment;
  const result = await runLocalRealTextAlphaManagedCommand(
    'up',
    operatorEnvironment(),
    fakeDependencies({
      calls,
      managedStatus: async () => {
        calls.push('managed-status');
        return { state: 'stopped' };
      },
      startManaged: async (environment, secretRoot) => {
        calls.push('managed-start');
        assert.equal(secretRoot, SECRET_ROOT);
        startedEnvironment = environment;
        return { pid: 4242 };
      },
    }),
    output,
  );

  assert.equal(result, 0);
  assert.equal(startedEnvironment.GENERATION_PROVIDER, 'local_admin');
  assert.equal(startedEnvironment.DATABASE_URL, DATABASE_URL);
  assert.deepEqual(calls, [
    'managed-status',
    'versions',
    'load-secrets',
    'tls',
    'configuration',
    'database',
    'port',
    'managed-start',
  ]);
  assert.match(output.value(), /后台服务已启动（PID 4242）/u);
  assert.match(output.value(), /alpha:web:status/u);
  assert.doesNotMatch(output.value(), /runtime-password/u);
});

test('managed status and logs do not open the secret bundle or database', async () => {
  const statusOutput = captureOutput();
  const logOutput = captureOutput();
  let preflightTouched = false;
  const dependencies = fakeDependencies({
    versions: async () => {
      preflightTouched = true;
      throw new Error('must not run');
    },
    managedStatus: async () => ({
      state: 'running',
      pid: 5151,
      startedAt: '2026-09-20T00:00:00.000Z',
    }),
    managedLogs: async () => '[fixed] local Alpha ready\n',
  });

  assert.equal(
    await runLocalRealTextAlphaManagedCommand(
      'status',
      operatorEnvironment(),
      dependencies,
      statusOutput,
    ),
    0,
  );
  assert.equal(
    await runLocalRealTextAlphaManagedCommand(
      'logs',
      operatorEnvironment(),
      dependencies,
      logOutput,
    ),
    0,
  );
  assert.equal(preflightTouched, false);
  assert.match(statusOutput.value(), /正在运行（PID 5151）/u);
  assert.equal(logOutput.value(), '[fixed] local Alpha ready\n');
});

test('managed restart stops the exact managed process before preflight and start', async () => {
  const calls = [];
  const dependencies = fakeDependencies({
    calls,
    managedStatus: async () => ({
      state: 'running',
      pid: 6262,
      startedAt: '2026-09-20T00:00:00.000Z',
    }),
    stopManaged: async (secretRoot) => {
      calls.push('managed-stop');
      assert.equal(secretRoot, SECRET_ROOT);
    },
    startManaged: async () => {
      calls.push('managed-start');
      return { pid: 7373 };
    },
  });

  await runLocalRealTextAlphaManagedCommand(
    'restart',
    operatorEnvironment(),
    dependencies,
    captureOutput(),
  );
  assert.deepEqual(calls, [
    'managed-stop',
    'versions',
    'load-secrets',
    'tls',
    'configuration',
    'database',
    'port',
    'managed-start',
  ]);
});

test('managed commands refuse an unmanaged port and never stop an unknown process', async () => {
  let stopped = false;
  const dependencies = fakeDependencies({
    managedStatus: async () => ({ state: 'unmanaged' }),
    stopManaged: async () => {
      stopped = true;
    },
  });

  for (const command of ['up', 'restart', 'stop']) {
    await assert.rejects(
      runLocalRealTextAlphaManagedCommand(
        command,
        operatorEnvironment(),
        dependencies,
        captureOutput(),
      ),
      (error) =>
        error instanceof LocalRealTextAlphaRunnerError && error.code === 'ALPHA_SERVICE_UNMANAGED',
    );
  }
  assert.equal(stopped, false);
});

test('managed up identifies a running instance on the old port before reporting readiness', async () => {
  const options = operatorEnvironment({ PA_LISTEN_PORT: '8456' });
  const deps = fakeDependencies({
    managedStatus: async () => ({
      state: 'running',
      pid: 4242,
      listen: { host: '127.0.0.1', port: 8455 },
    }),
  });
  const output = captureOutput();
  await runLocalRealTextAlphaManagedCommand('status', options, deps, output);
  assert.match(output.value(), /127\.0\.0\.1:8455/u);
  await assert.rejects(runLocalRealTextAlphaManagedCommand('up', options, deps, output), {
    code: 'ALPHA_SERVICE_RESTART_REQUIRED',
  });
});

test('managed launcher keeps state outside the exact secret bundle and refuses force kill', async () => {
  const source = await readFile(new URL('./local-real-text-alpha.mjs', import.meta.url), 'utf8');
  assert.match(source, /const root = `\$\{secretRoot\}\.runtime`/u);
  assert.match(source, /detached: true/u);
  assert.match(source, /mode: 0o700/u);
  assert.match(source, /mode: 0o600/u);
  assert.match(source, /process\.kill\(state\.pid, 'SIGTERM'\)/u);
  assert.doesNotMatch(source, /process\.kill\([^\n]+SIGKILL/u);
  assert.match(source, /isExpectedManagedProcess\(state\)/u);
});

test('preflight disposes loaded secrets and returns a fixed error after a database failure', async () => {
  let disposed = false;
  const dependencies = fakeDependencies({
    onDispose: () => {
      disposed = true;
    },
    checkDatabase: async () => {
      throw new Error(`connection failed for ${DATABASE_URL}`);
    },
  });

  await assert.rejects(
    prepareLocalRealTextAlphaRuntime(operatorEnvironment(), dependencies),
    (error) =>
      error instanceof LocalRealTextAlphaRunnerError &&
      error.code === 'ALPHA_DATABASE_UNAVAILABLE' &&
      !error.message.includes(DATABASE_URL),
  );
  assert.equal(disposed, true);
});

test('preflight rejects an expired TLS certificate before opening the database', async () => {
  let databaseTouched = false;
  await assert.rejects(
    prepareLocalRealTextAlphaRuntime(
      operatorEnvironment(),
      fakeDependencies({
        checkTls: async () => {
          throw new Error('expired certificate detail');
        },
        checkDatabase: async () => {
          databaseTouched = true;
        },
      }),
    ),
    (error) =>
      error instanceof LocalRealTextAlphaRunnerError &&
      error.code === 'ALPHA_TLS_CERTIFICATE_INVALID' &&
      /alpha:tls:renew/u.test(error.message) &&
      !error.message.includes('expired certificate detail'),
  );
  assert.equal(databaseTouched, false);
});

test('preflight preserves the actionable current-database contract error', async () => {
  const dependencies = fakeDependencies({
    checkDatabase: async () => {
      throw new LocalRealTextAlphaRunnerError(
        'ALPHA_DATABASE_CONTRACT_INVALID',
        '本地 Alpha 数据库尚未升级或契约已漂移；请停止服务后运行 npm run alpha:upgrade，再重新检查。',
      );
    },
  });

  await assert.rejects(
    prepareLocalRealTextAlphaRuntime(operatorEnvironment(), dependencies),
    (error) =>
      error instanceof LocalRealTextAlphaRunnerError &&
      error.code === 'ALPHA_DATABASE_CONTRACT_INVALID' &&
      /alpha:upgrade/u.test(error.message),
  );
});

test('default database check includes the exact runtime contract attestation', async () => {
  const source = await readFile(new URL('./local-real-text-alpha.mjs', import.meta.url), 'utf8');
  assert.match(source, /assertLocalPilotRuntimeContract/u);
  assert.match(source, /ALPHA_DATABASE_CONTRACT_INVALID/u);
  assert.match(source, /options: `-c search_path=\$\{server\.coordinates\.schemaName\}`/u);
});

test('toolchain failure happens before private secret files are opened', async () => {
  let loaded = false;
  const dependencies = fakeDependencies({
    versions: async () => ({ node: '26.0.0', npm: '11.12.1' }),
    loadSecrets: async () => {
      loaded = true;
      throw new Error('must not run');
    },
  });

  await assert.rejects(
    prepareLocalRealTextAlphaRuntime(operatorEnvironment(), dependencies),
    (error) =>
      error instanceof LocalRealTextAlphaRunnerError && error.code === 'ALPHA_NODE_VERSION_INVALID',
  );
  assert.equal(loaded, false);
});

function operatorEnvironment(override = {}) {
  const environment = {
    PATH: '/usr/bin:/bin',
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: SECRET_ROOT,
    // Old provider variables may still be present in a developer's shell;
    // the managed launcher must strip rather than inherit them.
    PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'reviewed-region-1',
    GENERATION_PROVIDER_RETENTION: 'none',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true',
    OPENAI_API_KEY: OPENAI_KEY,
    ...override,
  };
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) delete environment[name];
  }
  return environment;
}

function fakeDependencies(override = {}) {
  const calls = override.calls ?? [];
  return {
    versions:
      override.versions ??
      (async () => {
        calls.push('versions');
        return VERSIONS;
      }),
    loadSecrets:
      override.loadSecrets ??
      (async () => {
        calls.push('load-secrets');
        return {
          databaseUrl: DATABASE_URL,
          dispose() {
            override.onDispose?.();
          },
        };
      }),
    assertConfiguration: async (environment) => {
      calls.push('configuration');
      assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA, 'true');
      assert.equal(environment.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN, 'true');
    },
    checkTls:
      override.checkTls ??
      (async () => {
        calls.push('tls');
      }),
    checkDatabase:
      override.checkDatabase ??
      (async (databaseUrl) => {
        calls.push('database');
        assert.equal(databaseUrl, DATABASE_URL);
      }),
    checkPort: async (host, port) => {
      calls.push('port');
      assert.equal(host, '127.0.0.1');
      assert.equal(port, 3444);
    },
    start: override.onStart ?? (async () => 0),
    managedStatus: override.managedStatus ?? (async () => ({ state: 'stopped' })),
    managedLogs: override.managedLogs ?? (async () => ''),
    startManaged: override.startManaged ?? (async () => ({ pid: 4242 })),
    stopManaged: override.stopManaged ?? (async () => undefined),
    clearManagedState: override.clearManagedState ?? (async () => undefined),
  };
}

function captureOutput() {
  let captured = '';
  return {
    write(value) {
      captured += value;
    },
    value() {
      return captured;
    },
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
