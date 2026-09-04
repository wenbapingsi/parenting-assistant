import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const REQUIRED_NODE_MAJOR = 24;
const REQUIRED_NPM_MAJOR = 11;
const ALPHA_AUDIENCE = 'https://127.0.0.1:3444';
const ALPHA_HOST = '127.0.0.1';
const ALPHA_PORT = 3444;
const ALPHA_DATABASE_NAME = 'parenting_alpha_v1';
const ALPHA_SCHEMA_NAME = 'local_real_text_alpha_v1';
const ALPHA_ISSUER_ROLE = 'parenting_alpha_issuer_v1';
const ALPHA_MAINTENANCE_ROLE = 'parenting_alpha_maintenance_v1';
const ALPHA_RUNTIME_ROLE = 'parenting_alpha_runtime_v1';

const INERT_RUNTIME_ENVIRONMENT = Object.freeze({
  NODE_ENV: 'development',
  PORT: String(ALPHA_PORT),
  PA_LOCAL_DEMO: 'false',
  PA_LOCAL_DURABLE: 'false',
  PA_LOCAL_REAL_TEXT_PILOT: 'false',
  PA_PERSISTENT_SYNTHETIC: 'false',
  PA_OPENAI_SYNTHETIC_SMOKE: 'false',
  PA_LOCAL_REAL_TEXT_ALPHA: 'true',
  PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true',
  LOG_LEVEL: 'silent',
  WECHAT_ADAPTER: 'mock',
  WECHAT_PRODUCTION_VERIFIED: 'false',
  WECHAT_OUTBOUND_ENABLED: 'false',
  GENERATION_PROVIDER: 'local_admin',
  GENERATION_PROVIDER_RETENTION: 'unreviewed',
  GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
  ASR_PROVIDER: 'mock',
  OCR_PROVIDER: 'mock',
  ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA: 'false',
  ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'false',
  HEALTH_ANSWERS_ENABLED: 'false',
  PROACTIVE_MESSAGES_ENABLED: 'false',
  VOICE_ENABLED: 'false',
  OCR_ENABLED: 'false',
  WEB_RETRIEVAL_ENABLED: 'false',
});

const OFFLINE_ADMIN_ENVIRONMENT = Object.freeze(['PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL']);

const UNUSED_SECRET_ENVIRONMENT = Object.freeze([
  'PA_LOCAL_DURABLE_SINK_TOKEN',
  'PA_MOCK_CHANNEL_OPERATOR_TOKEN',
  'PA_SYNTHETIC_SINK_TOKEN',
  'PA_LOCAL_REAL_TEXT_ALPHA_PROOF_FILE',
  'FIELD_ENCRYPTION_KEY',
  'FIELD_ENCRYPTION_KEYRING',
  'MOCK_CHANNEL_SECRET',
  'OBJECT_STORAGE_ACCESS_KEY',
  'OBJECT_STORAGE_SECRET_KEY',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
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
  'PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID',
  'PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION',
  'ALIBABA_CLOUD_ACCESS_KEY_ID',
  'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
  'ALIBABA_CLOUD_SECURITY_TOKEN',
  'ALIYUN_NLS_APP_KEY',
]);

export class LocalRealTextAlphaRunnerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LocalRealTextAlphaRunnerError';
    this.code = code;
  }
}

/**
 * Builds the one exact child-process environment without inheriting provider
 * credentials or printing the bootstrap-generated runtime DSN. Provider setup
 * happens after login through the loopback-only browser administration flow.
 */
export function buildLocalRealTextAlphaRuntimeEnvironment(
  sourceEnvironment,
  databaseUrl,
  versions,
) {
  assertToolchain(versions);
  const input = requiredOperatorInput(sourceEnvironment);
  assertRuntimeDatabaseUrl(databaseUrl);

  const runtimeEnvironment = {
    ...sourceEnvironment,
    ...INERT_RUNTIME_ENVIRONMENT,
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: input.secretRoot,
    DATABASE_URL: databaseUrl,
  };
  for (const name of [...OFFLINE_ADMIN_ENVIRONMENT, ...UNUSED_SECRET_ENVIRONMENT]) {
    delete runtimeEnvironment[name];
  }
  return runtimeEnvironment;
}

/** Read-only runtime preflight shared by `doctor` and `web`. */
export async function prepareLocalRealTextAlphaRuntime(
  sourceEnvironment = process.env,
  dependencies = defaultDependencies(),
) {
  const versions = await dependencies.versions(sourceEnvironment);
  // Validate the explicit operator inputs before opening any private material.
  assertToolchain(versions);
  const input = requiredOperatorInput(sourceEnvironment);

  let secrets;
  let databaseUrl;
  try {
    try {
      secrets = await dependencies.loadSecrets(input.secretRoot);
    } catch {
      fail(
        'ALPHA_SECRET_BUNDLE_INVALID',
        '私有 runtime bundle 不存在、内容无效或权限不符合要求；请核对 bootstrap 输出路径。',
      );
    }
    databaseUrl = secrets.databaseUrl;
    const runtimeEnvironment = buildLocalRealTextAlphaRuntimeEnvironment(
      sourceEnvironment,
      databaseUrl,
      versions,
    );
    try {
      await dependencies.assertConfiguration(runtimeEnvironment);
    } catch {
      fail(
        'ALPHA_CONFIGURATION_INVALID',
        '固定 Alpha 运行配置未通过校验；请勿使用 alpha:web 以外的宽松启动参数。',
      );
    }
    try {
      await dependencies.checkDatabase(databaseUrl);
    } catch (error) {
      if (
        error instanceof LocalRealTextAlphaRunnerError &&
        error.code === 'ALPHA_DATABASE_CONTRACT_INVALID'
      ) {
        throw error;
      }
      fail(
        'ALPHA_DATABASE_UNAVAILABLE',
        '无法以固定 runtime 身份连接本地 Alpha 数据库；请检查 127.0.0.1:5432 和 bootstrap 状态。',
      );
    }
    try {
      await dependencies.checkPort(ALPHA_HOST, ALPHA_PORT);
    } catch {
      fail(
        'ALPHA_PORT_UNAVAILABLE',
        '127.0.0.1:3444 已被占用或无法绑定；请先停止现有 Alpha 或占用进程。',
      );
    }
    return Object.freeze({
      audience: ALPHA_AUDIENCE,
      environment: runtimeEnvironment,
      versions: Object.freeze({ ...versions }),
    });
  } catch (error) {
    if (error instanceof LocalRealTextAlphaRunnerError) throw error;
    throw new LocalRealTextAlphaRunnerError(
      'ALPHA_RUNTIME_PREFLIGHT_FAILED',
      '运行预检失败；请先运行 alpha:doctor。',
    );
  } finally {
    secrets?.dispose();
    databaseUrl = undefined;
  }
}

export async function runLocalRealTextAlphaCommand(
  command,
  sourceEnvironment = process.env,
  dependencies = defaultDependencies(),
  output = process.stdout,
) {
  if (command !== 'doctor' && command !== 'web') {
    throw new LocalRealTextAlphaRunnerError('ALPHA_COMMAND_INVALID', '仅支持 doctor 或 web。');
  }

  const prepared = await prepareLocalRealTextAlphaRuntime(sourceEnvironment, dependencies);
  writeDoctorSuccess(output, prepared);
  if (command === 'doctor') return 0;

  output.write(`\nWeb UI：${prepared.audience}\n`);
  output.write('首次访问如出现本地证书提示，请只核对并继续到上面的 127.0.0.1 地址。\n');
  output.write('在页面中直接选择丈夫或妻子身份登录；需要验证 proof 时可展开高级登录入口。\n\n');
  return await dependencies.start(prepared.environment);
}

function requiredOperatorInput(environment) {
  if (typeof environment !== 'object' || environment === null) {
    fail('ALPHA_ENVIRONMENT_INVALID', '运行环境无效。');
  }
  const secretRoot = requiredValue(environment, 'PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT');
  if (
    !secretRoot.startsWith('/') ||
    secretRoot === '/' ||
    secretRoot.endsWith('/') ||
    secretRoot.includes('\0') ||
    secretRoot.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    fail(
      'ALPHA_SECRET_ROOT_INVALID',
      'PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT 必须是 bootstrap 输出的 canonical 绝对路径。',
    );
  }

  return Object.freeze({ secretRoot });
}

function requiredValue(environment, name) {
  const value = environment[name];
  if (typeof value !== 'string' || value.length === 0) {
    fail('ALPHA_REQUIRED_ENVIRONMENT_MISSING', `缺少必填环境变量：${name}`);
  }
  return value;
}

function assertToolchain(versions) {
  const nodeVersion = versions?.node;
  const npmVersion = versions?.npm;
  if (majorVersion(nodeVersion) !== REQUIRED_NODE_MAJOR) {
    fail('ALPHA_NODE_VERSION_INVALID', `需要 Node.js 24，当前检测到 ${safeVersion(nodeVersion)}。`);
  }
  if (majorVersion(npmVersion) !== REQUIRED_NPM_MAJOR) {
    fail('ALPHA_NPM_VERSION_INVALID', `需要 npm 11，当前检测到 ${safeVersion(npmVersion)}。`);
  }
}

function majorVersion(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+){0,2}$/u.test(value)) return undefined;
  return Number(value.split('.')[0]);
}

function safeVersion(value) {
  return typeof value === 'string' && /^\d+(?:\.\d+){0,2}$/u.test(value) ? value : '未知版本';
}

function assertRuntimeDatabaseUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'postgresql:' ||
      url.hostname !== ALPHA_HOST ||
      url.port !== '5432' ||
      url.pathname !== `/${ALPHA_DATABASE_NAME}` ||
      decodeURIComponent(url.username) !== ALPHA_RUNTIME_ROLE ||
      decodeURIComponent(url.password).length === 0 ||
      url.search.length !== 0 ||
      url.hash.length !== 0
    ) {
      throw new Error('invalid');
    }
  } catch {
    fail('ALPHA_DATABASE_URL_INVALID', '私有 runtime database-url 与固定 Alpha 数据库边界不一致。');
  }
}

function writeDoctorSuccess(output, prepared) {
  output.write('本地真实文字 Alpha 检查通过：\n');
  output.write(`- Node.js ${prepared.versions.node} / npm ${prepared.versions.npm}\n`);
  output.write('- provider 后台已启用；API key 将由登录后的本地 Web UI 写入私有 vault\n');
  output.write('- 本地快速登录已启用；Web UI 可直接选择丈夫或妻子身份\n');
  output.write('- 私有 runtime bundle 的文件、权限和证书有效\n');
  output.write('- PostgreSQL runtime 身份与当前数据库契约有效\n');
  output.write('- 127.0.0.1:3444 可用于本次 HTTPS 服务\n');
  output.write('- productionReady=false；仅限受监督的本地 Alpha\n');
}

function defaultDependencies() {
  return Object.freeze({
    versions: detectVersions,
    loadSecrets: loadSecrets,
    assertConfiguration: assertConfiguration,
    checkDatabase: checkDatabase,
    checkPort: checkPort,
    start: startService,
  });
}

async function detectVersions(environment) {
  let npmVersion;
  const userAgent = environment['npm_config_user_agent'];
  const match =
    typeof userAgent === 'string'
      ? /(?:^|\s)npm\/(\d+(?:\.\d+){0,2})(?:\s|$)/u.exec(userAgent)
      : null;
  if (match?.[1] !== undefined) {
    npmVersion = match[1];
  } else {
    const result = spawnSync('npm', ['--version'], {
      encoding: 'utf8',
      env: environment,
      timeout: 5_000,
    });
    npmVersion = result.status === 0 ? result.stdout.trim() : undefined;
  }
  return Object.freeze({ node: process.versions.node, npm: npmVersion });
}

async function loadSecrets(secretRoot) {
  const { loadLocalRealTextPilotSecretFiles } = await import('@parenting-assistant/config');
  return await loadLocalRealTextPilotSecretFiles({ secretRoot });
}

async function assertConfiguration(environment) {
  const { assertLocalRealTextAlphaConfiguration, loadConfig } =
    await import('@parenting-assistant/config');
  assertLocalRealTextAlphaConfiguration(loadConfig(environment));
}

async function checkDatabase(databaseUrl) {
  const { Client } = await import('pg');
  const { assertLocalPilotRuntimeContract } = await import('@parenting-assistant/db');
  const client = new Client({
    connectionString: databaseUrl,
    options: `-c search_path=${ALPHA_SCHEMA_NAME}`,
    application_name: 'parenting-assistant-alpha-doctor-v1',
    connectionTimeoutMillis: 3_000,
    query_timeout: 5_000,
    statement_timeout: 5_000,
    ssl: false,
  });
  try {
    await client.connect();
    const result = await client.query(
      'SELECT current_database() AS database_name, current_user AS role_name',
    );
    const row = result.rows[0];
    if (
      result.rowCount !== 1 ||
      row?.database_name !== ALPHA_DATABASE_NAME ||
      row?.role_name !== ALPHA_RUNTIME_ROLE
    ) {
      throw new Error('Unexpected database identity');
    }
    try {
      await assertLocalPilotRuntimeContract(client, {
        issuerRole: ALPHA_ISSUER_ROLE,
        maintenanceRole: ALPHA_MAINTENANCE_ROLE,
        runtimeRole: ALPHA_RUNTIME_ROLE,
        schemaName: ALPHA_SCHEMA_NAME,
      });
    } catch {
      fail(
        'ALPHA_DATABASE_CONTRACT_INVALID',
        '本地 Alpha 数据库尚未升级或契约已漂移；请停止服务后运行 npm run alpha:upgrade，再重新检查。',
      );
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function checkPort(host, port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error === undefined) resolve();
      else reject(error);
    };
    server.unref();
    server.once('error', finish);
    server.listen({ host, port, exclusive: true }, () => {
      server.close((error) => finish(error ?? undefined));
    });
  });
}

async function startService(environment) {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['apps/pilot-api/dist/real-text-alpha-https-index.js'], {
      cwd: process.cwd(),
      env: environment,
      stdio: 'inherit',
    });
    const forwardSignal = (signal) => {
      if (!child.killed) child.kill(signal);
    };
    const onSigint = () => forwardSignal('SIGINT');
    const onSigterm = () => forwardSignal('SIGTERM');
    process.once('SIGINT', onSigint);
    process.once('SIGTERM', onSigterm);
    const cleanup = () => {
      process.off('SIGINT', onSigint);
      process.off('SIGTERM', onSigterm);
    };
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('exit', (code, signal) => {
      cleanup();
      if (signal !== null) resolve(128);
      else resolve(code ?? 1);
    });
  });
}

function fail(code, message) {
  throw new LocalRealTextAlphaRunnerError(code, message);
}

async function main() {
  try {
    if (process.argv.length !== 3) {
      fail('ALPHA_COMMAND_INVALID', '用法：node scripts/local-real-text-alpha.mjs doctor|web');
    }
    process.exitCode = await runLocalRealTextAlphaCommand(process.argv[2]);
  } catch (error) {
    const safeError =
      error instanceof LocalRealTextAlphaRunnerError
        ? error
        : new LocalRealTextAlphaRunnerError(
            'ALPHA_RUNNER_FAILED',
            '本地 Alpha 编排失败；未输出任何密钥或家庭数据。',
          );
    process.stderr.write(`${safeError.code}\n${safeError.message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
