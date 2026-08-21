import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import {
  LOCAL_DURABLE_WORKER_PORT,
  loadConfig,
  type RuntimeConfig,
} from '@parenting-assistant/config';

import { LocalDurableWorkerRuntime } from './persistent-synthetic-runtime.js';
import { settleAndCloseLocalDurableServer } from './local-durable-server-lifecycle.js';

const LOOPBACK_HOST = '127.0.0.1';
const COMPOSE_HOST = '0.0.0.0';

let runtime: LocalDurableWorkerRuntime | undefined;
let server: Server | undefined;
let serverListenPromise: Promise<void> | undefined;
let stopping = false;
let stopPromise: Promise<void> | undefined;

const stop = (): Promise<void> => {
  stopping = true;
  if (runtime === undefined && server === undefined) return Promise.resolve();
  stopPromise ??= (async () => {
    const failures: unknown[] = [];
    if (server !== undefined) {
      try {
        await settleAndCloseLocalDurableServer(server, serverListenPromise);
      } catch (error) {
        failures.push(error);
      }
    }
    if (runtime !== undefined) {
      try {
        await runtime.close();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      process.exitCode = 1;
      process.stderr.write('LOCAL_DURABLE_WORKER_STOP_FAILED\n');
    }
  })();
  return stopPromise;
};

process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());

try {
  const config = loadConfig();
  runtime = await LocalDurableWorkerRuntime.create(config);
  if (stopping) await stop();
  else await startHealthServer(config, runtime);
} catch {
  process.exitCode = 1;
  process.stderr.write('LOCAL_DURABLE_WORKER_START_FAILED\n');
  await stop();
}

async function startHealthServer(
  config: RuntimeConfig,
  activeRuntime: LocalDurableWorkerRuntime,
): Promise<void> {
  server = createServer((request, response) => {
    void handleRequest(request, response, activeRuntime).catch(() => {
      if (!response.headersSent) {
        response.statusCode = 503;
        response.setHeader('content-type', 'application/json; charset=utf-8');
      }
      response.end('{"code":"worker_not_ready"}');
    });
  });
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  const bindHost = config.PA_LOCAL_DURABLE_DEPLOYMENT === 'compose' ? COMPOSE_HOST : LOOPBACK_HOST;
  if (stopping) {
    await stop();
    return;
  }
  serverListenPromise = listen(server, bindHost, LOCAL_DURABLE_WORKER_PORT);
  await serverListenPromise;
  if (stopping) {
    await stop();
    return;
  }
  const readiness = await activeRuntime.readiness();
  if (!readiness.ready) throw new Error('LOCAL_DURABLE_WORKER_NOT_READY');
  process.stdout.write('LOCAL_DURABLE_WORKER_READY\n');
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  activeRuntime: LocalDurableWorkerRuntime,
): Promise<void> {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('x-content-type-options', 'nosniff');
  if (request.headers.host !== `${LOOPBACK_HOST}:${LOCAL_DURABLE_WORKER_PORT}`) {
    response.statusCode = 400;
    response.end('{"code":"invalid_host"}');
    return;
  }
  if (request.method === 'GET' && request.url === '/health/live') {
    response.statusCode = stopping ? 503 : 200;
    response.end(stopping ? '{"status":"stopping"}' : '{"status":"ok"}');
    return;
  }
  if (request.method === 'GET' && request.url === '/health/ready') {
    if (stopping) {
      response.statusCode = 503;
      response.end('{"status":"not_ready","code":"LOCAL_DURABLE_WORKER_NOT_READY"}');
      return;
    }
    const readiness = await activeRuntime.readiness();
    response.statusCode = readiness.ready ? 200 : 503;
    response.end(
      JSON.stringify(
        readiness.ready ? { status: 'ready' } : { status: 'not_ready', code: readiness.code },
      ),
    );
    return;
  }
  response.statusCode = 404;
  response.end('{"code":"not_found"}');
}

function listen(serverToStart: Server, host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    serverToStart.once('error', onError);
    serverToStart.listen(port, host, () => {
      serverToStart.off('error', onError);
      resolve();
    });
  });
}
