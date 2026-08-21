import { createConnection, createServer } from 'node:net';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const LOCAL_TCP_GATEWAY_MAPPINGS = Object.freeze([
  Object.freeze({ name: 'api', listenPort: 3000, targetHost: 'api', targetPort: 3000 }),
  Object.freeze({ name: 'worker', listenPort: 3212, targetHost: 'worker', targetPort: 3212 }),
  Object.freeze({
    name: 'mock-channel',
    listenPort: 3213,
    targetHost: 'mock-channel',
    targetPort: 3213,
  }),
  Object.freeze({ name: 'postgres', listenPort: 5432, targetHost: 'postgres', targetPort: 5432 }),
  Object.freeze({ name: 'redis', listenPort: 6379, targetHost: 'redis', targetPort: 6379 }),
]);

const MAX_CONNECTIONS_PER_SERVICE = 128;

export async function startLocalTcpGateway({
  mappings = LOCAL_TCP_GATEWAY_MAPPINGS,
  listenHost = '0.0.0.0',
} = {}) {
  const sockets = new Set();
  const servers = [];
  const bindings = [];
  let reportFailure;
  const failure = new Promise((resolve) => {
    reportFailure = resolve;
  });

  try {
    for (const mapping of mappings) {
      const server = createProxyServer(mapping, sockets);
      const address = await listen(server, listenHost, mapping.listenPort);
      server.once('error', reportFailure);
      servers.push(server);
      bindings.push(
        Object.freeze({ name: mapping.name, host: address.address, port: address.port }),
      );
    }
  } catch (error) {
    await closeGateway(servers, sockets);
    throw error;
  }

  let closePromise;
  return Object.freeze({
    bindings: Object.freeze(bindings),
    failure,
    close: () => {
      closePromise ??= closeGateway(servers, sockets);
      return closePromise;
    },
  });
}

function createProxyServer(mapping, sockets) {
  const server = createServer((client) => {
    const upstream = createConnection({ host: mapping.targetHost, port: mapping.targetPort });
    trackSocket(client, sockets);
    trackSocket(upstream, sockets);

    client.once('error', () => upstream.destroy());
    upstream.once('error', () => client.destroy());
    client.pipe(upstream);
    upstream.pipe(client);
  });

  server.maxConnections = MAX_CONNECTIONS_PER_SERVICE;
  return server;
}

function trackSocket(socket, sockets) {
  sockets.add(socket);
  socket.once('close', () => sockets.delete(socket));
}

function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen({ host, port }, () => {
      server.off('error', onError);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('LOCAL_TCP_GATEWAY_ADDRESS_INVALID'));
        return;
      }
      resolve(address);
    });
  });
}

async function closeGateway(servers, sockets) {
  for (const socket of sockets) {
    socket.destroy();
  }
  await Promise.all(
    servers.map(
      (server) =>
        new Promise((resolve, reject) => {
          server.close((error) => {
            if (error !== undefined) {
              reject(error);
              return;
            }
            resolve();
          });
        }),
    ),
  );
}

async function main() {
  let gateway;
  try {
    gateway = await startLocalTcpGateway();
  } catch {
    process.stderr.write('LOCAL_TCP_GATEWAY_START_FAILED\n');
    process.exitCode = 1;
    return;
  }

  process.stdout.write('LOCAL_TCP_GATEWAY_READY\n');
  let stopping = false;
  const stop = async (failed) => {
    if (stopping) return;
    stopping = true;
    if (failed) {
      process.stderr.write('LOCAL_TCP_GATEWAY_RUNTIME_FAILED\n');
      process.exitCode = 1;
    }
    try {
      await gateway.close();
    } catch {
      process.exitCode = 1;
    }
  };
  void gateway.failure.then(() => stop(true));
  process.once('SIGINT', () => void stop(false));
  process.once('SIGTERM', () => void stop(false));
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  await main();
}
