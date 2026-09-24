import { spawn } from 'node:child_process';
import { chmod, mkdir, open } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const COMPOSE_FILE = resolve(REPOSITORY_ROOT, 'infra/compose/docker-compose.local-anythingllm.yml');
const COMPOSE_PROJECT = 'parenting-assistant-local-anythingllm-v1';
const LOCAL_STATE_ROOT = resolve(REPOSITORY_ROOT, '.local/anythingllm');
const LOCAL_STORAGE_ROOT = resolve(LOCAL_STATE_ROOT, 'storage');
const LOCAL_ENV_FILE = resolve(LOCAL_STATE_ROOT, '.env');
const READY_ENDPOINT = 'http://127.0.0.1:3001/api/ping';
const READY_TIMEOUT_MS = 5_000;

export class LocalAnythingLlmCommandError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LocalAnythingLlmCommandError';
    this.code = code;
  }
}

export async function runLocalAnythingLlmCommand(
  command,
  arguments_ = [],
  dependencies = defaultDependencies(),
  output = process.stdout,
) {
  if (command === 'up') {
    if (arguments_.length !== 0) invalidUsage();
    await dependencies.ensureState();
    await runCompose(
      dependencies.runCompose,
      ['up', '--detach', '--wait', '--wait-timeout', '300', 'anythingllm'],
      'LOCAL_ANYTHINGLLM_START_FAILED',
      'AnythingLLM 启动失败；请确认 Docker Desktop 已启动且官方 ARM64 镜像可下载。',
    );
    await checkReady(dependencies.fetch);
    output.write(
      'AnythingLLM 已就绪：http://127.0.0.1:3001。首次使用请在该页面完成初始化、创建 Workspace 并生成 Developer API Key。\n',
    );
    return 0;
  }
  if (command === 'down') {
    if (arguments_.length !== 0) invalidUsage();
    await runCompose(
      dependencies.runCompose,
      ['down', '--remove-orphans'],
      'LOCAL_ANYTHINGLLM_STOP_FAILED',
      'AnythingLLM 停止失败；请确认 Docker Desktop 可用。',
    );
    output.write('AnythingLLM 已停止；本地知识资料和配置均已保留。\n');
    return 0;
  }
  if (command === 'doctor') {
    if (arguments_.length !== 0) invalidUsage();
    await checkReady(dependencies.fetch);
    output.write('AnythingLLM 已就绪：固定本地地址 127.0.0.1:3001。\n');
    return 0;
  }
  if (command === 'status') {
    if (arguments_.length !== 0) invalidUsage();
    await runCompose(
      dependencies.runCompose,
      ['ps'],
      'LOCAL_ANYTHINGLLM_STATUS_FAILED',
      '无法读取 AnythingLLM 状态；请确认 Docker Desktop 可用。',
    );
    return 0;
  }
  if (command === 'logs') {
    if (arguments_.length !== 0) invalidUsage();
    await runCompose(
      dependencies.runCompose,
      ['logs', '--tail', '200', 'anythingllm'],
      'LOCAL_ANYTHINGLLM_LOGS_FAILED',
      '无法读取 AnythingLLM 日志；请确认 Docker Desktop 可用。',
    );
    return 0;
  }
  invalidUsage();
}

function defaultDependencies() {
  return Object.freeze({
    fetch: globalThis.fetch,
    ensureState: ensureLocalState,
    runCompose: runAnythingLlmCompose,
  });
}

export async function ensureLocalState() {
  await mkdir(LOCAL_STORAGE_ROOT, { recursive: true, mode: 0o700 });
  await chmod(LOCAL_STATE_ROOT, 0o700);
  await chmod(LOCAL_STORAGE_ROOT, 0o700);
  const handle = await open(LOCAL_ENV_FILE, 'a', 0o600);
  await handle.close();
  await chmod(LOCAL_ENV_FILE, 0o600);
}

async function runCompose(runCompose_, arguments_, code, message) {
  try {
    await runCompose_(arguments_);
  } catch {
    throw new LocalAnythingLlmCommandError(code, message);
  }
}

async function runAnythingLlmCompose(arguments_) {
  await runProcess('docker', [
    'compose',
    '--project-name',
    COMPOSE_PROJECT,
    '--file',
    COMPOSE_FILE,
    ...arguments_,
  ]);
}

async function runProcess(command, arguments_) {
  await new Promise((resolve_, reject) => {
    const child = spawn(command, arguments_, {
      cwd: REPOSITORY_ROOT,
      env: process.env,
      shell: false,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0 && signal === null) resolve_();
      else reject(new Error('Local AnythingLLM process failed'));
    });
  });
}

async function checkReady(fetch_) {
  const controller = new globalThis.AbortController();
  const timer = setTimeout(() => controller.abort(), READY_TIMEOUT_MS);
  let response;
  try {
    response = await fetch_(READY_ENDPOINT, {
      method: 'GET',
      headers: Object.freeze({ accept: 'application/json' }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) throw new TypeError('AnythingLLM is not ready');
  } catch {
    throw new LocalAnythingLlmCommandError(
      'LOCAL_ANYTHINGLLM_UNAVAILABLE',
      'AnythingLLM 未就绪；请先运行 alpha:anythingllm:up 并检查容器日志。',
    );
  } finally {
    clearTimeout(timer);
    await response?.body?.cancel().catch(() => undefined);
  }
}

function invalidUsage() {
  throw new LocalAnythingLlmCommandError(
    'LOCAL_ANYTHINGLLM_COMMAND_INVALID',
    '用法：node scripts/local-anythingllm.mjs up | down | doctor | status | logs',
  );
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = await runLocalAnythingLlmCommand(process.argv[2], process.argv.slice(3));
  } catch (error) {
    const normalized =
      error instanceof LocalAnythingLlmCommandError
        ? error
        : new LocalAnythingLlmCommandError(
            'LOCAL_ANYTHINGLLM_COMMAND_FAILED',
            'AnythingLLM 本地命令执行失败。',
          );
    process.stderr.write(`${normalized.code}\n${normalized.message}\n`);
    process.exitCode = 1;
  }
}
