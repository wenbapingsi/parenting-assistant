import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { chmod, lstat, mkdir, open, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { createConnection, createServer, isIP } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { parseKnowledgeWebReadDeployment } from '../packages/config/src/knowledge-web-read-deployment.ts';
import { parseReportBlobReadDeployment } from '../packages/config/src/report-blob-read-deployment.ts';
import {
  parseServerConfig,
  assertServerDatabaseUrl,
} from '../packages/config/src/server-config.ts';

const REQUIRED_NODE_MAJOR = 24;
const REQUIRED_NPM_MAJOR = 11;
const DEFAULT_SERVER = parseServerConfig({});
const ALPHA_MANAGED_ENTRYPOINT = 'apps/pilot-api/dist/real-text-alpha-https-index.js';
const ALPHA_MANAGED_STATE_SCHEMA = 'local-alpha-web-process-v2';
const ALPHA_MANAGED_STATE_FILE = 'web-process.json';
const ALPHA_MANAGED_LOG_FILE = 'web.log';
const ALPHA_MANAGED_START_TIMEOUT_MS = 10_000;
const ALPHA_MANAGED_STOP_TIMEOUT_MS = 10_000;
const ALPHA_MANAGED_POLL_MS = 100;
const ALPHA_MANAGED_LOG_TAIL_BYTES = 64 * 1024;
const DEFAULT_ALPHA_SECRET_ROOT = join(
  homedir(),
  '.parenting-assistant-alpha-private',
  'alpha-secrets',
);

const INERT_RUNTIME_ENVIRONMENT = Object.freeze({
  NODE_ENV: 'development',
  PA_LOCAL_DEMO: 'false',
  PA_LOCAL_DURABLE: 'false',
  PA_LOCAL_REAL_TEXT_PILOT: 'false',
  PA_PERSISTENT_SYNTHETIC: 'false',
  PA_OPENAI_SYNTHETIC_SMOKE: 'false',
  PA_LOCAL_REAL_TEXT_ALPHA: 'true',
  PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true',
  PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: 'true',
  LOG_LEVEL: 'silent',
  WECHAT_ADAPTER: 'mock',
  WECHAT_PRODUCTION_VERIFIED: 'false',
  WECHAT_OUTBOUND_ENABLED: 'false',
  GENERATION_PROVIDER: 'local_admin',
  GENERATION_PROVIDER_RETENTION: 'unreviewed',
  GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
  ASR_PROVIDER: 'mock',
  ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA: 'false',
  ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'false',
  HEALTH_ANSWERS_ENABLED: 'false',
  PROACTIVE_MESSAGES_ENABLED: 'false',
  VOICE_ENABLED: 'false',
  OCR_ENABLED: 'true',
  WEB_RETRIEVAL_ENABLED: 'false',
});

const OFFLINE_ADMIN_ENVIRONMENT = Object.freeze(['PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL']);

const OCR_CLOUD_ENVIRONMENT = Object.freeze([
  'ALIBABA_CLOUD_ACCESS_KEY_ID',
  'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
  'ALIBABA_CLOUD_SECURITY_TOKEN',
  'ALIYUN_OCR_ENDPOINT',
  'ALIYUN_OCR_RETENTION',
  'ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA',
]);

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
  const effectiveDatabaseUrl = sourceEnvironment.PA_DATABASE_URL ?? databaseUrl;
  try {
    assertServerDatabaseUrl(effectiveDatabaseUrl, input.server);
  } catch {
    fail('ALPHA_DATABASE_URL_INVALID', '运行账号的数据库连接与本次部署配置不一致。');
  }

  const runtimeEnvironment = {
    ...sourceEnvironment,
    ...INERT_RUNTIME_ENVIRONMENT,
    PORT: String(input.server.listen.port),
    PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: input.server.webAuthDeployment ? 'false' : 'true',
    OCR_PROVIDER: input.ocrProvider,
    PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: input.healthAnswersEnabled ? 'true' : 'false',
    ...(input.ocrProvider === 'aliyun'
      ? Object.fromEntries(
          OCR_CLOUD_ENVIRONMENT.flatMap((name) =>
            sourceEnvironment[name] === undefined ? [] : [[name, sourceEnvironment[name]]],
          ),
        )
      : {}),
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: input.secretRoot,
    DATABASE_URL: effectiveDatabaseUrl,
  };
  const unusedSecrets =
    input.ocrProvider !== 'aliyun'
      ? UNUSED_SECRET_ENVIRONMENT
      : UNUSED_SECRET_ENVIRONMENT.filter((name) => !OCR_CLOUD_ENVIRONMENT.includes(name));
  const localOcrEnvironment = input.ocrProvider === 'aliyun' ? [] : OCR_CLOUD_ENVIRONMENT;
  for (const name of [...OFFLINE_ADMIN_ENVIRONMENT, ...unusedSecrets, ...localOcrEnvironment]) {
    delete runtimeEnvironment[name];
  }
  for (const name of Object.keys(runtimeEnvironment)) {
    if (name.startsWith('PA_MANAGED_PG_') || name.startsWith('PA_REPORT_OBJECT_WRITER_'))
      delete runtimeEnvironment[name];
  }
  delete runtimeEnvironment.PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER;
  return runtimeEnvironment;
}

/** Capture may inspect the known installation while its Web port is in use. */
export async function prepareLocalRealTextAlphaRuntime(
  sourceEnvironment = process.env,
  dependencies = defaultDependencies(),
  { requireFreePort = true } = {},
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
    try {
      await dependencies.checkTls(secrets, input.server);
    } catch {
      fail(
        'ALPHA_TLS_CERTIFICATE_INVALID',
        '请核对部署证书的有效期、主机和密钥；默认本地证书可用 npm run alpha:tls:renew 续签。',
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
      fail('ALPHA_CONFIGURATION_INVALID', 'Web 运行配置未通过校验，请核对这套部署的配置。');
    }
    try {
      await dependencies.checkDatabase(runtimeEnvironment.DATABASE_URL, input.server);
    } catch (error) {
      if (
        error instanceof LocalRealTextAlphaRunnerError &&
        error.code === 'ALPHA_DATABASE_CONTRACT_INVALID'
      ) {
        throw error;
      }
      fail(
        'ALPHA_DATABASE_UNAVAILABLE',
        '无法使用运行账号连接数据库，请检查部署的数据库地址、TLS 与账号权限。',
      );
    }
    if (requireFreePort) {
      try {
        await dependencies.checkPort(input.server.listen.host, input.server.listen.port);
      } catch {
        fail(
          'ALPHA_PORT_UNAVAILABLE',
          '配置的 HTTPS 地址已被占用或无法绑定，请核对监听地址和端口。',
        );
      }
    }
    return Object.freeze({
      audience: input.server.publicOrigin,
      listen: input.server.listen,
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
  if (command === 'web' && prepared.environment.PA_REDEPLOYMENT_BINDING !== undefined) {
    // Only the listening child can confirm the protected installation is ready.
    return await dependencies.start(prepared.environment);
  }
  writeDoctorSuccess(output, prepared);
  if (command === 'doctor') return 0;

  output.write(`\nWeb UI：${prepared.audience}\n`);
  output.write(
    prepared.environment.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN === 'true'
      ? '可在本机页面直接选择丈夫或妻子身份登录。\n'
      : '请在配置的 HTTPS 域名使用通行密钥登录。\n',
  );
  return await dependencies.start(prepared.environment);
}

/**
 * Manages the optional detached local process without changing the historical
 * foreground `alpha:web` command. State contains only process metadata and is
 * kept in a private sibling directory so the exact secret bundle stays sealed.
 */
export async function runLocalRealTextAlphaManagedCommand(
  command,
  sourceEnvironment = process.env,
  dependencies = defaultDependencies(),
  output = process.stdout,
) {
  if (!['up', 'status', 'restart', 'stop', 'logs'].includes(command)) {
    throw new LocalRealTextAlphaRunnerError(
      'ALPHA_COMMAND_INVALID',
      '后台服务仅支持 up、status、restart、stop 或 logs。',
    );
  }

  const input = requiredOperatorInput(sourceEnvironment, {
    validateServer: command !== 'stop' && command !== 'logs',
    validateReadStores: command === 'up' || command === 'restart',
  });
  if (command === 'status') {
    writeManagedStatus(
      output,
      await dependencies.managedStatus(input.secretRoot, input.server.listen),
      input.server,
    );
    return 0;
  }
  if (command === 'logs') {
    const logs = await dependencies.managedLogs(input.secretRoot);
    output.write(logs.length === 0 ? '本地 Alpha 暂无后台日志。\n' : logs);
    if (logs.length > 0 && !logs.endsWith('\n')) output.write('\n');
    return 0;
  }

  let status = await dependencies.managedStatus(input.secretRoot, input.server.listen);
  if (command === 'stop') {
    if (status.state === 'stopped') {
      output.write('本地 Alpha 后台服务已停止。\n');
      return 0;
    }
    if (status.state === 'unmanaged') {
      fail(
        'ALPHA_SERVICE_UNMANAGED',
        '配置的端口正在由非后台管理入口占用；请先在原 alpha:web 终端按 Ctrl+C。',
      );
    }
    if (status.state === 'conflict') {
      fail(
        'ALPHA_SERVICE_STATE_CONFLICT',
        '后台状态对应的进程身份不匹配；为避免终止其他进程，已拒绝停止。',
      );
    }
    await dependencies.stopManaged(input.secretRoot);
    output.write('本地 Alpha 后台服务已停止；数据库和日志均保留。\n');
    return 0;
  }

  if (status.state === 'unmanaged') {
    fail(
      'ALPHA_SERVICE_UNMANAGED',
      '配置的端口正在由非后台管理入口占用；请先在原 alpha:web 终端按 Ctrl+C。',
    );
  }
  if (status.state === 'conflict') {
    fail('ALPHA_SERVICE_STATE_CONFLICT', '后台状态对应的进程身份不匹配；请人工核对进程后再操作。');
  }
  if (command === 'up' && (status.state === 'running' || status.state === 'starting')) {
    if (hasDifferentListener(status, input.server.listen)) {
      fail(
        'ALPHA_SERVICE_RESTART_REQUIRED',
        '后台服务仍在原地址运行，请使用 alpha:web:restart 切换监听地址。',
      );
    }
    writeManagedStatus(output, status, input.server);
    return 0;
  }
  if (command === 'restart' && (status.state === 'running' || status.state === 'starting')) {
    await dependencies.stopManaged(input.secretRoot);
    status = Object.freeze({ state: 'stopped' });
  }
  if (status.state === 'stale') {
    await dependencies.clearManagedState(input.secretRoot);
  }

  const prepared = await prepareLocalRealTextAlphaRuntime(sourceEnvironment, dependencies);
  writeDoctorSuccess(output, prepared);
  const started = await dependencies.startManaged(
    prepared.environment,
    input.secretRoot,
    input.server.listen,
  );
  output.write(`\n本地 Alpha 后台服务已启动（PID ${started.pid}）。\n`);
  output.write(`Web UI：${prepared.audience}\n`);
  output.write(
    '可使用 alpha:web:status、alpha:web:logs、alpha:web:restart 和 alpha:web:stop 管理。\n',
  );
  return 0;
}

export function resolveOperatorServerConfig(environment) {
  try {
    return parseServerConfig(environment);
  } catch {
    if (
      environment.PA_WEB_AUTH_ORIGIN !== undefined ||
      environment.PA_WEB_AUTH_RP_ID !== undefined
    ) {
      fail(
        'ALPHA_WEB_AUTH_CONFIGURATION_INVALID',
        '请核对 HTTPS 网页入口、通行密钥 RP ID 以及部署配置。',
      );
    }
    fail('ALPHA_SERVER_CONFIGURATION_INVALID', '请核对监听地址、网页入口、代理和数据库配置。');
  }
}

function requiredOperatorInput(
  environment,
  { validateServer = true, validateReadStores = true } = {},
) {
  if (typeof environment !== 'object' || environment === null) {
    fail('ALPHA_ENVIRONMENT_INVALID', '运行环境无效。');
  }
  if (validateReadStores) {
    try {
      parseKnowledgeWebReadDeployment(environment);
    } catch {
      fail(
        'ALPHA_KNOWLEDGE_READ_CONFIGURATION_INVALID',
        '请核对知识目录读取模式、私有套接字、目录 UUID 和修订号。',
      );
    }
    try {
      parseReportBlobReadDeployment(environment);
    } catch {
      fail(
        'ALPHA_REPORT_BLOB_CONFIGURATION_INVALID',
        '请核对报告对象目录、后端标识和命名空间 UUID。启用写入服务时还需提供独立私有套接字的规范绝对路径。',
      );
    }
  }
  const secretRoot =
    environment['PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT'] === undefined
      ? DEFAULT_ALPHA_SECRET_ROOT
      : requiredValue(environment, 'PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT');
  const ocrProvider = environment['PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER'] ?? 'client';
  const healthAnswers = environment['PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED'] ?? 'true';
  if (!['client', 'local', 'aliyun'].includes(ocrProvider)) {
    fail(
      'ALPHA_OCR_PROVIDER_INVALID',
      'PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER 仅支持 client、local 或 aliyun。',
    );
  }
  if (
    ocrProvider === 'local' &&
    (process.platform !== 'darwin' ||
      (environment.NODE_ENV !== undefined && environment.NODE_ENV !== 'development'))
  ) {
    fail('ALPHA_OCR_PROVIDER_INVALID', 'macOS Vision 仅可在开发环境中显式启用。');
  }
  if (healthAnswers !== 'true' && healthAnswers !== 'false') {
    fail(
      'ALPHA_HEALTH_ANSWERS_INVALID',
      'PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED 仅支持 true 或 false。',
    );
  }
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

  return Object.freeze({
    secretRoot,
    ocrProvider,
    healthAnswersEnabled: healthAnswers === 'true',
    server: validateServer ? resolveOperatorServerConfig(environment) : DEFAULT_SERVER,
  });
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

function writeDoctorSuccess(output, prepared) {
  output.write('本地真实文字 Alpha 检查通过：\n');
  output.write(`- Node.js ${prepared.versions.node} / npm ${prepared.versions.npm}\n`);
  output.write('- provider 后台已启用；API key 将由登录后的本地 Web UI 写入私有 vault\n');
  output.write(
    prepared.environment.OCR_PROVIDER === 'local'
      ? '- OCR 使用本机 macOS Vision；报告内容不会因 OCR 离开电脑\n'
      : prepared.environment.OCR_PROVIDER === 'aliyun'
        ? '- OCR 使用已显式配置并批准的阿里云服务\n'
        : '- 接受客户端 OCR 结果；报告原件可由已选的文档解析器处理\n',
  );
  output.write(
    prepared.environment.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN === 'false'
      ? `- 网页使用通行密钥登录。配置的网页入口为 ${prepared.audience}\n`
      : '- 本地快速登录已启用；Web UI 可直接选择丈夫或妻子身份\n',
  );
  output.write(
    prepared.environment.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED === 'true'
      ? '- 实验性普通健康回答已开启；急症、诊断、处方和剂量请求仍由本地安全规则拦截\n'
      : '- 实验性普通健康回答已关闭\n',
  );
  output.write('- 私有 runtime bundle 的文件、权限和证书有效\n');
  output.write('- PostgreSQL runtime 身份与当前数据库契约有效\n');
  output.write(`- ${prepared.listen.host}:${prepared.listen.port} 可用于本次 HTTPS 服务\n`);
  output.write('- productionReady=false；仅限受监督的本地 Alpha\n');
}

function defaultDependencies() {
  return Object.freeze({
    versions: detectVersions,
    loadSecrets: loadSecrets,
    assertConfiguration: assertConfiguration,
    checkTls: checkTls,
    checkDatabase: checkDatabase,
    checkPort: checkPort,
    start: startService,
    managedStatus: inspectManagedService,
    managedLogs: readManagedLogs,
    startManaged: startManagedService,
    stopManaged: stopManagedService,
    clearManagedState: clearManagedState,
  });
}

async function checkTls(secrets, server) {
  const { createExactLocalPilotHttpsHost } = await import(
    new URL('../apps/pilot-api/dist/synthetic-https-host.js', import.meta.url).href
  );
  const host = createExactLocalPilotHttpsHost(secrets, server);
  await host.dispose();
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

async function checkDatabase(databaseUrl, server) {
  const { Client } = await import('pg');
  const { assertLocalPilotRuntimeContract, buildPilotDatabaseConnectionOptions } =
    await import('@parenting-assistant/db');
  const client = new Client({
    ...buildPilotDatabaseConnectionOptions(databaseUrl, server.deployment.host),
    options: `-c search_path=${server.coordinates.schemaName}`,
    application_name: 'parenting-assistant-alpha-doctor-v1',
    connectionTimeoutMillis: 3_000,
    query_timeout: 5_000,
    statement_timeout: 5_000,
  });
  try {
    await client.connect();
    const result = await client.query(
      'SELECT current_database() AS database_name, current_user AS role_name',
    );
    const row = result.rows[0];
    if (
      result.rowCount !== 1 ||
      row?.database_name !== server.deployment.databaseName ||
      row?.role_name !== server.coordinates.runtimeRole
    ) {
      throw new Error('Unexpected database identity');
    }
    try {
      await assertLocalPilotRuntimeContract(client, server.coordinates);
    } catch {
      fail(
        'ALPHA_DATABASE_CONTRACT_INVALID',
        '数据库结构或运行权限与部署配置不符。请核对该库的迁移和角色；本地默认环境可按 alpha:upgrade 手册检查。',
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

function managedPaths(secretRoot) {
  const root = `${secretRoot}.runtime`;
  return Object.freeze({
    root,
    state: join(root, ALPHA_MANAGED_STATE_FILE),
    log: join(root, ALPHA_MANAGED_LOG_FILE),
  });
}

async function ensureManagedRoot(secretRoot) {
  const paths = managedPaths(secretRoot);
  try {
    await mkdir(paths.root, { mode: 0o700 });
  } catch (error) {
    if (!isFileError(error, 'EEXIST')) throw safeManagedFilesystemError();
  }
  let metadata;
  try {
    metadata = await lstat(paths.root);
    if (
      !metadata.isDirectory() ||
      metadata.isSymbolicLink() ||
      (metadata.mode & 0o777) !== 0o700 ||
      (typeof process.getuid === 'function' && metadata.uid !== process.getuid()) ||
      (await realpath(paths.root)) !== paths.root
    ) {
      throw new Error('invalid managed root');
    }
  } catch {
    throw safeManagedFilesystemError();
  }
  return paths;
}

async function inspectManagedService(secretRoot, listen) {
  const paths = await ensureManagedRoot(secretRoot);
  const state = await readManagedState(paths.state);
  const target = state?.listen ?? listen;
  const portListening = await canConnect(target.host, target.port);
  if (state === undefined) {
    return Object.freeze({ state: portListening ? 'unmanaged' : 'stopped' });
  }
  if (!isProcessAlive(state.pid)) {
    return Object.freeze({ state: 'stale', pid: state.pid, startedAt: state.startedAt });
  }
  if (!isExpectedManagedProcess(state)) {
    return Object.freeze({ state: 'conflict', pid: state.pid, startedAt: state.startedAt });
  }
  return Object.freeze({
    state: portListening ? 'running' : 'starting',
    listen: state.listen,
    pid: state.pid,
    startedAt: state.startedAt,
  });
}

async function startManagedService(environment, secretRoot, listen) {
  const paths = await ensureManagedRoot(secretRoot);
  const existing = await inspectManagedService(secretRoot, listen);
  if (existing.state === 'running' || existing.state === 'starting') {
    return Object.freeze({ pid: existing.pid });
  }
  if (existing.state === 'unmanaged' || existing.state === 'conflict') {
    fail('ALPHA_SERVICE_STATE_CONFLICT', '无法安全创建后台服务。');
  }
  if (existing.state === 'stale') await removeManagedStateFile(paths.state);

  const projectRoot = await realpath(process.cwd());
  const entrypoint = join(projectRoot, ALPHA_MANAGED_ENTRYPOINT);
  const logHandle = await openManagedLog(paths.log);
  let child;
  let ownsState = false;
  try {
    await logHandle.write(`\n[${new Date().toISOString()}] local Alpha managed start\n`);
    child = spawn(process.execPath, [entrypoint], {
      cwd: projectRoot,
      env: environment,
      detached: true,
      stdio: ['ignore', logHandle.fd, logHandle.fd],
    });
    if (child.pid === undefined || !Number.isSafeInteger(child.pid) || child.pid <= 1) {
      throw new Error('missing managed pid');
    }
    const state = Object.freeze({
      schemaVersion: ALPHA_MANAGED_STATE_SCHEMA,
      listen,
      pid: child.pid,
      startedAt: new Date().toISOString(),
      projectRoot,
      entrypoint,
      nodeExecutable: process.execPath,
    });
    await writeManagedState(paths.state, state);
    ownsState = true;
    child.unref();
    await waitForManagedPort(state, true, ALPHA_MANAGED_START_TIMEOUT_MS);
    return Object.freeze({ pid: state.pid });
  } catch {
    if (child?.pid !== undefined && isProcessAlive(child.pid)) {
      try {
        process.kill(child.pid, 'SIGTERM');
      } catch {
        // The child already exited; cleanup below remains exact and bounded.
      }
    }
    if (ownsState) await removeManagedStateFile(paths.state).catch(() => undefined);
    throw new LocalRealTextAlphaRunnerError(
      'ALPHA_SERVICE_START_FAILED',
      '后台服务未能在配置的端口启动；请运行 alpha:web:logs 查看无密钥日志。',
    );
  } finally {
    await logHandle.close().catch(() => undefined);
  }
}

async function stopManagedService(secretRoot) {
  const paths = await ensureManagedRoot(secretRoot);
  const state = await readManagedState(paths.state);
  if (state === undefined) return;
  if (!isProcessAlive(state.pid)) {
    await removeManagedStateFile(paths.state);
    return;
  }
  if (!isExpectedManagedProcess(state)) {
    fail(
      'ALPHA_SERVICE_STATE_CONFLICT',
      '后台状态对应的进程身份不匹配；为避免终止其他进程，已拒绝停止。',
    );
  }
  try {
    process.kill(state.pid, 'SIGTERM');
  } catch {
    fail('ALPHA_SERVICE_STOP_FAILED', '无法向后台服务发送正常停止信号。');
  }
  try {
    await waitForManagedPort(state, false, ALPHA_MANAGED_STOP_TIMEOUT_MS);
  } catch {
    if (isProcessAlive(state.pid)) {
      fail(
        'ALPHA_SERVICE_STOP_TIMEOUT',
        '后台服务未在超时内正常退出；未使用强制终止，请人工检查。',
      );
    }
    fail('ALPHA_SERVICE_STOP_FAILED', '后台进程已退出，但原监听端口仍被占用；请人工检查。');
  }
  if (isProcessAlive(state.pid)) {
    fail('ALPHA_SERVICE_STOP_TIMEOUT', '后台服务未在超时内正常退出；未使用强制终止，请人工检查。');
  }
  await removeManagedStateFile(paths.state);
}

async function clearManagedState(secretRoot) {
  const paths = await ensureManagedRoot(secretRoot);
  const state = await readManagedState(paths.state);
  if (state === undefined) return;
  if (isProcessAlive(state.pid)) {
    fail('ALPHA_SERVICE_STATE_CONFLICT', '仍有进程使用后台状态，拒绝清理。');
  }
  await removeManagedStateFile(paths.state);
}

async function readManagedLogs(secretRoot) {
  const paths = await ensureManagedRoot(secretRoot);
  let metadata;
  try {
    metadata = await privateRegularFileMetadata(paths.log);
  } catch (error) {
    if (isFileError(error, 'ENOENT')) return '';
    throw error;
  }
  const handle = await open(paths.log, 'r');
  try {
    const length = Math.min(metadata.size, ALPHA_MANAGED_LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, Math.max(0, metadata.size - length));
    const text = buffer.toString('utf8');
    const lines = text.split('\n');
    return lines.slice(-201).join('\n');
  } finally {
    await handle.close();
  }
}

async function openManagedLog(path) {
  try {
    await privateRegularFileMetadata(path);
  } catch (error) {
    if (!isFileError(error, 'ENOENT')) throw error;
  }
  const handle = await open(path, 'a', 0o600);
  await chmod(path, 0o600);
  await privateRegularFileMetadata(path);
  return handle;
}

async function writeManagedState(path, state) {
  try {
    await writeFile(path, `${JSON.stringify(state)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    await chmod(path, 0o600);
    await privateRegularFileMetadata(path);
  } catch {
    throw safeManagedFilesystemError();
  }
}

async function readManagedState(path) {
  let metadata;
  try {
    metadata = await privateRegularFileMetadata(path);
  } catch (error) {
    if (isFileError(error, 'ENOENT')) return undefined;
    throw error;
  }
  if (metadata.size <= 0 || metadata.size > 4_096) throw safeManagedFilesystemError();
  let parsed;
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw safeManagedFilesystemError();
  }
  const legacy = parsed?.schemaVersion === 'local-alpha-web-process-v1';
  const keys = ['entrypoint', 'nodeExecutable', 'pid', 'projectRoot', 'schemaVersion', 'startedAt'];
  if (!legacy) keys.push('listen');
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.keys(parsed).sort().join('\n') !== keys.sort().join('\n') ||
    (!legacy &&
      (parsed.schemaVersion !== ALPHA_MANAGED_STATE_SCHEMA ||
        !parsed.listen ||
        typeof parsed.listen.host !== 'string' ||
        isIP(parsed.listen.host) === 0 ||
        !Number.isInteger(parsed.listen.port) ||
        parsed.listen.port < 1 ||
        parsed.listen.port > 65535)) ||
    !Number.isSafeInteger(parsed.pid) ||
    parsed.pid <= 1 ||
    typeof parsed.startedAt !== 'string' ||
    !Number.isFinite(Date.parse(parsed.startedAt)) ||
    typeof parsed.projectRoot !== 'string' ||
    typeof parsed.entrypoint !== 'string' ||
    parsed.entrypoint !== join(parsed.projectRoot, ALPHA_MANAGED_ENTRYPOINT) ||
    typeof parsed.nodeExecutable !== 'string' ||
    parsed.nodeExecutable.length === 0
  ) {
    throw safeManagedFilesystemError();
  }
  return Object.freeze({ ...parsed, listen: legacy ? DEFAULT_SERVER.listen : parsed.listen });
}

async function privateRegularFileMetadata(path) {
  let metadata;
  try {
    metadata = await lstat(path);
  } catch (error) {
    if (isFileError(error, 'ENOENT')) throw error;
    throw safeManagedFilesystemError();
  }
  if (
    !metadata.isFile() ||
    metadata.isSymbolicLink() ||
    (metadata.mode & 0o777) !== 0o600 ||
    (typeof process.getuid === 'function' && metadata.uid !== process.getuid())
  ) {
    throw safeManagedFilesystemError();
  }
  return metadata;
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isFileError(error, 'EPERM');
  }
}

function isExpectedManagedProcess(state) {
  const result = spawnSync('ps', ['-p', String(state.pid), '-o', 'command='], {
    encoding: 'utf8',
    timeout: 2_000,
  });
  if (result.status !== 0 || typeof result.stdout !== 'string') return false;
  const command = result.stdout.trim();
  return command.includes(state.nodeExecutable) && command.includes(state.entrypoint);
}

async function waitForManagedPort(state, shouldListen, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const alive = isProcessAlive(state.pid);
    const listening = await canConnect(state.listen.host, state.listen.port);
    if (shouldListen && alive && listening && isExpectedManagedProcess(state)) return;
    if (!shouldListen && !alive && !listening) return;
    if (shouldListen && !alive) break;
    await delay(ALPHA_MANAGED_POLL_MS);
  }
  throw new Error('managed service transition timed out');
}

export function connectHost(listenHost) {
  if (listenHost === '0.0.0.0') return '127.0.0.1';
  if (listenHost === '::') return '::1';
  return listenHost;
}

async function canConnect(host, port) {
  return await new Promise((resolve) => {
    const socket = createConnection({ host: connectHost(host), port });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(300, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function removeManagedStateFile(path) {
  await privateRegularFileMetadata(path);
  await unlink(path);
}

function hasDifferentListener(status, listen) {
  return (
    status.listen && (status.listen.port !== listen.port || status.listen.host !== listen.host)
  );
}

function writeManagedStatus(output, status, server) {
  if (hasDifferentListener(status, server.listen)) {
    output.write(
      `后台进程使用 ${status.listen.host}:${status.listen.port}；执行 alpha:web:restart 后新监听地址才会生效。\n`,
    );
    return;
  }
  if (status.state === 'running') {
    output.write(`本地 Alpha 后台服务正在运行（PID ${status.pid}）。\n`);
    output.write(`当前配置的网页入口为 ${server.publicOrigin}。修改域名配置后请重启服务。\n`);
    return;
  }
  if (status.state === 'starting') {
    output.write(`本地 Alpha 后台服务正在启动（PID ${status.pid}）。\n`);
    return;
  }
  if (status.state === 'unmanaged') {
    output.write('配置的端口已被其他进程占用。\n');
    return;
  }
  if (status.state === 'stale') {
    output.write('本地 Alpha 后台状态已过期；下次 up/restart 会安全清理后重新启动。\n');
    return;
  }
  if (status.state === 'conflict') {
    output.write('本地 Alpha 后台状态与现有进程不匹配；不会自动终止任何进程。\n');
    return;
  }
  output.write('本地 Alpha 后台服务已停止。\n');
}

function safeManagedFilesystemError() {
  return new LocalRealTextAlphaRunnerError(
    'ALPHA_SERVICE_STATE_INVALID',
    '后台运行目录或状态文件不符合私有文件要求；未继续操作。',
  );
}

function isFileError(error, code) {
  return typeof error === 'object' && error !== null && error.code === code;
}

function fail(code, message) {
  throw new LocalRealTextAlphaRunnerError(code, message);
}

async function main() {
  try {
    if (process.argv.length !== 3) {
      fail(
        'ALPHA_COMMAND_INVALID',
        '用法：node scripts/local-real-text-alpha.mjs doctor|web|up|status|restart|stop|logs',
      );
    }
    const command = process.argv[2];
    process.exitCode = ['doctor', 'web'].includes(command)
      ? await runLocalRealTextAlphaCommand(command)
      : await runLocalRealTextAlphaManagedCommand(command);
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
