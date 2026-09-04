import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { URL } from 'node:url';

import {
  buildLocalRealTextAlphaRuntimeEnvironment,
  LocalRealTextAlphaRunnerError,
  prepareLocalRealTextAlphaRuntime,
  runLocalRealTextAlphaCommand,
} from './local-real-text-alpha.mjs';

const DATABASE_URL =
  'postgresql://parenting_alpha_runtime_v1:runtime-password@127.0.0.1:5432/parenting_alpha_v1';
const SECRET_ROOT = '/private/tmp/parenting-alpha-private/alpha-secrets';
const OPENAI_KEY = 'test-only-openai-key-that-must-not-be-printed';
const VERSIONS = Object.freeze({ node: '24.18.0', npm: '11.12.1' });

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
    repositoryPackage.scripts['check:alpha-web'],
    'node --test scripts/local-real-text-alpha.node-test.mjs',
  );
  assert.match(repositoryPackage.scripts.check, /npm run check:alpha-web/u);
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
  assert.equal(environment.PA_LOCAL_DEMO, 'false');
  assert.equal(environment.PA_LOCAL_DURABLE, 'false');
  assert.equal(environment.GENERATION_PROVIDER, 'local_admin');
  assert.equal(environment.GENERATION_PROVIDER_RETENTION, 'unreviewed');
  assert.equal(environment.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA, 'false');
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

test('runtime environment requires only the private bundle path and pinned tools', () => {
  const cases = [
    {
      override: { PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: undefined },
      versions: VERSIONS,
      code: 'ALPHA_REQUIRED_ENVIRONMENT_MISSING',
    },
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
  assert.deepEqual(calls, ['versions', 'load-secrets', 'configuration', 'database', 'port']);
  assert.match(output.value(), /productionReady=false/u);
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
  assert.equal(startedEnvironment.DATABASE_URL, DATABASE_URL);
  assert.match(output.value(), /Web UI：https:\/\/127\.0\.0\.1:3444/u);
  assert.match(output.value(), /本地快速登录已启用/u);
  assert.match(output.value(), /直接选择丈夫或妻子身份登录/u);
  assert.doesNotMatch(output.value(), new RegExp(escapeRegExp(OPENAI_KEY), 'u'));
  assert.doesNotMatch(output.value(), /runtime-password/u);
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
  assert.match(source, /options: `-c search_path=\$\{ALPHA_SCHEMA_NAME\}`/u);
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
