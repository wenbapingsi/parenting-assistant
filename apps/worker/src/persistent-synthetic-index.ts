import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { loadConfig } from '@parenting-assistant/config';

import { PersistentSyntheticWorkerRuntime } from './persistent-synthetic-runtime.js';

const LOOPBACK_HOST = '127.0.0.1';

async function run(): Promise<void> {
  const config = loadConfig();
  const runtime = await PersistentSyntheticWorkerRuntime.create(config);
  let server: Server | undefined;
  let stopping = false;
  try {
    server = createServer((request, response) => {
      void handleRequest(
        request,
        response,
        runtime,
        config.PA_SYNTHETIC_WORKER_PORT,
        stopping,
      ).catch(() => {
        response.statusCode = 503;
        response.end('{"code":"worker_not_ready"}');
      });
    });
    server.requestTimeout = 5_000;
    server.headersTimeout = 5_000;
    await listen(server, config.PA_SYNTHETIC_WORKER_PORT);
    const readiness = await runtime.readiness();
    if (config.PA_SYNTHETIC_MAINTENANCE_MODE === 'running' && !readiness.ready) {
      throw new Error('PERSISTENT_SYNTHETIC_WORKER_NOT_READY');
    }
    process.stdout.write(
      readiness.ready
        ? 'PERSISTENT_SYNTHETIC_WORKER_READY\n'
        : 'PERSISTENT_SYNTHETIC_WORKER_PAUSED\n',
    );

    const stop = async (): Promise<void> => {
      if (stopping) return;
      stopping = true;
      const failures: unknown[] = [];
      if (server !== undefined) {
        try {
          await closeServer(server);
        } catch (error) {
          failures.push(error);
        }
      }
      try {
        await runtime.close();
      } catch (error) {
        failures.push(error);
      }
      if (failures.length > 0) {
        process.exitCode = 1;
        process.stderr.write('PERSISTENT_SYNTHETIC_WORKER_STOP_FAILED\n');
      }
    };
    process.once('SIGINT', () => void stop());
    process.once('SIGTERM', () => void stop());
  } catch (error) {
    await Promise.allSettled([
      server === undefined ? undefined : closeServer(server),
      runtime.close(),
    ]);
    throw error;
  }
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  runtime: PersistentSyntheticWorkerRuntime,
  port: number,
  stopping: boolean,
): Promise<void> {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('x-content-type-options', 'nosniff');
  if (request.headers.host !== `${LOOPBACK_HOST}:${port}`) {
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
    const readiness = await runtime.readiness();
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

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(port, LOOPBACK_HOST, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

try {
  await run();
} catch {
  process.exitCode = 1;
  process.stderr.write('PERSISTENT_SYNTHETIC_WORKER_START_FAILED\n');
}
