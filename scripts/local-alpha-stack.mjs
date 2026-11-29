import { createConnection } from 'node:net';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';

import { LocalAnythingLlmCommandError, runLocalAnythingLlmCommand } from './local-anythingllm.mjs';
import { LocalDoclingCommandError, runLocalDoclingCommand } from './local-docling.mjs';
import {
  LocalRealTextAlphaRunnerError,
  runLocalRealTextAlphaManagedCommand,
  resolveOperatorServerConfig,
  connectHost,
} from './local-real-text-alpha.mjs';

const PROBE_TIMEOUT_MS = 1_500;

export class LocalAlphaStackCommandError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LocalAlphaStackCommandError';
    this.code = code;
  }
}

export async function runLocalAlphaStackCommand(
  command,
  arguments_ = [],
  dependencies = defaultDependencies(),
  output = process.stdout,
  environment = process.env,
) {
  if (!['up', 'status', 'doctor', 'restart', 'stop'].includes(command) || arguments_.length !== 0) {
    invalidUsage();
  }

  const server = command === 'stop' ? undefined : resolveOperatorServerConfig(environment);
  if (command === 'status' || command === 'doctor') {
    const services = await dependencies.probe(server);
    writeStatus(output, services);
    if (server.webAuthDeployment) output.write(`当前配置的网页入口为 ${server.publicOrigin}。\n`);
    if (command === 'doctor' && services.some(({ status }) => status !== 'ready')) {
      throw new LocalAlphaStackCommandError(
        'LOCAL_ALPHA_STACK_UNAVAILABLE',
        '本地测试栈尚未全部就绪；请运行 npm run alpha:stack:up 后再次检查。',
      );
    }
    return 0;
  }

  if (command === 'stop') {
    const failures = [];
    for (const stop of [
      () => dependencies.alpha('stop', environment),
      () => dependencies.docling('down'),
      () => dependencies.anythingllm('down'),
    ]) {
      try {
        await stop();
      } catch {
        failures.push(true);
      }
    }
    if (failures.length > 0) {
      throw new LocalAlphaStackCommandError(
        'LOCAL_ALPHA_STACK_STOP_INCOMPLETE',
        `本地测试栈有 ${failures.length} 个组件未能停止；其余组件已继续执行停止，请分别检查日志。`,
      );
    }
    output.write('本地测试栈已停止；数据库、知识库资料和本地配置均已保留。\n');
    return 0;
  }

  let starting = 'AnythingLLM';
  try {
    await dependencies.anythingllm('up', environment);
    starting = 'Docling';
    await dependencies.docling('up', environment);
    starting = 'Alpha Web';
    await dependencies.alpha(command === 'restart' ? 'restart' : 'up', environment);
  } catch (error) {
    const detail = safeComponentFailure(error);
    throw new LocalAlphaStackCommandError(
      'LOCAL_ALPHA_STACK_START_INCOMPLETE',
      `${starting} 启动失败${detail === undefined ? '' : `（${detail}）`}；已启动的组件保持运行，请修复后重试或执行 alpha:stack:stop。`,
    );
  }
  const services = await dependencies.probe(server);
  writeStatus(output, services);
  if (services.some(({ status }) => status !== 'ready')) {
    throw new LocalAlphaStackCommandError(
      'LOCAL_ALPHA_STACK_UNAVAILABLE',
      '启动命令已完成，但至少一个本地端点尚未就绪。',
    );
  }
  output.write(
    server.webAuthDeployment
      ? `本地测试栈的服务已就绪。配置的网页入口为 ${server.publicOrigin}。更改入口后请执行 alpha:stack:restart。\n`
      : `本地真实数据测试栈已就绪，请打开 ${server.publicOrigin}。成员通行密钥登录请打开 https://localhost:${server.listen.port}/。\n`,
  );
  return 0;
}

function safeComponentFailure(error) {
  return error instanceof LocalAnythingLlmCommandError ||
    error instanceof LocalDoclingCommandError ||
    error instanceof LocalRealTextAlphaRunnerError
    ? `${error.code}：${error.message}`
    : undefined;
}

export async function probeLocalAlphaStackServices(
  dependencies = defaultProbeDependencies(),
  server = resolveOperatorServerConfig({}),
) {
  const host = connectHost(server.listen.host);
  const webEndpoint = `https://${host.includes(':') ? '[' + host + ']' : host}:${server.listen.port}`;

  const { anythingllm, docling } = server.sidecarEndpoints;
  const [webStatus, anythingStatus, doclingStatus] = await Promise.all([
    dependencies.probeTcp(host, server.listen.port, PROBE_TIMEOUT_MS),
    dependencies.probeHttp(`${anythingllm}/api/ping`, PROBE_TIMEOUT_MS),
    dependencies.probeHttp(`${docling}/ready`, PROBE_TIMEOUT_MS),
  ]);
  return [
    { id: 'alpha_web', label: 'Alpha Web', endpoint: webEndpoint, status: webStatus },
    { id: 'anythingllm', label: 'AnythingLLM', endpoint: anythingllm, status: anythingStatus },
    { id: 'docling', label: 'Docling', endpoint: docling, status: doclingStatus },
  ].map(Object.freeze);
}

function defaultDependencies() {
  return Object.freeze({
    anythingllm: (command, env) =>
      runLocalAnythingLlmCommand(command, [], undefined, process.stdout, env),
    docling: (command, env) => runLocalDoclingCommand(command, [], undefined, process.stdout, env),
    alpha: (command, env) => runLocalRealTextAlphaManagedCommand(command, env),
    probe: (server) => probeLocalAlphaStackServices(defaultProbeDependencies(), server),
  });
}

function defaultProbeDependencies() {
  return Object.freeze({ probeHttp, probeTcp });
}

async function probeHttp(endpoint, timeoutMs) {
  const controller = new globalThis.AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await globalThis.fetch(endpoint, {
      method: 'GET',
      headers: Object.freeze({ accept: 'application/json' }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    return response.ok ? 'ready' : 'unavailable';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
    await response?.body?.cancel().catch(() => undefined);
  }
}

async function probeTcp(host, port, timeoutMs) {
  return await new Promise((resolve) => {
    const socket = createConnection({ host, port });
    let completed = false;
    const finish = (status) => {
      if (completed) return;
      completed = true;
      socket.destroy();
      resolve(status);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish('ready'));
    socket.once('timeout', () => finish('unavailable'));
    socket.once('error', () => finish('unavailable'));
  });
}

function writeStatus(output, services) {
  output.write('本地测试栈状态：\n');
  for (const service of services) {
    output.write(
      `- ${service.status === 'ready' ? '已就绪' : '不可用'} · ${service.label} · ${service.endpoint}\n`,
    );
  }
}

function invalidUsage() {
  throw new LocalAlphaStackCommandError(
    'LOCAL_ALPHA_STACK_COMMAND_INVALID',
    '用法：node scripts/local-alpha-stack.mjs up | status | doctor | restart | stop',
  );
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = await runLocalAlphaStackCommand(process.argv[2], process.argv.slice(3));
  } catch (error) {
    const normalized =
      error instanceof LocalAlphaStackCommandError || error instanceof LocalRealTextAlphaRunnerError
        ? error
        : new LocalAlphaStackCommandError(
            'LOCAL_ALPHA_STACK_COMMAND_FAILED',
            '本地测试栈命令执行失败。',
          );
    process.stderr.write(`${normalized.code}\n${normalized.message}\n`);
    process.exitCode = 1;
  }
}
