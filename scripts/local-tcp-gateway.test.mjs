import { createConnection, createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { LOCAL_TCP_GATEWAY_MAPPINGS, startLocalTcpGateway } from './local-tcp-gateway.mjs';

const cleanup = [];

afterEach(async () => {
  await Promise.all(
    cleanup
      .splice(0)
      .reverse()
      .map((close) => close()),
  );
});

describe('local TCP gateway', () => {
  it('keeps the production destinations fixed', () => {
    expect(LOCAL_TCP_GATEWAY_MAPPINGS).toEqual([
      { name: 'api', listenPort: 3000, targetHost: 'api', targetPort: 3000 },
      { name: 'worker', listenPort: 3212, targetHost: 'worker', targetPort: 3212 },
      {
        name: 'mock-channel',
        listenPort: 3213,
        targetHost: 'mock-channel',
        targetPort: 3213,
      },
      { name: 'postgres', listenPort: 5432, targetHost: 'postgres', targetPort: 5432 },
      { name: 'redis', listenPort: 6379, targetHost: 'redis', targetPort: 6379 },
    ]);
    expect(Object.isFrozen(LOCAL_TCP_GATEWAY_MAPPINGS)).toBe(true);
    expect(LOCAL_TCP_GATEWAY_MAPPINGS.every((mapping) => Object.isFrozen(mapping))).toBe(true);
  });

  it('forwards a TCP stream only to the configured destination', async () => {
    const upstream = createServer((socket) => socket.pipe(socket));
    const upstreamPort = await listenOnLoopback(upstream);
    cleanup.push(() => closeServer(upstream));

    const gateway = await startLocalTcpGateway({
      listenHost: '127.0.0.1',
      mappings: [
        {
          name: 'test-upstream',
          listenPort: 0,
          targetHost: '127.0.0.1',
          targetPort: upstreamPort,
        },
      ],
    });
    cleanup.push(() => gateway.close());

    const reply = await exchange(gateway.bindings[0].port, 'synthetic-ping');
    expect(reply).toBe('synthetic-ping');

    const firstClose = gateway.close();
    expect(gateway.close()).toBe(firstClose);
    await firstClose;
    cleanup.pop();
  });
});

function listenOnLoopback(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      server.off('error', reject);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('TEST_SERVER_ADDRESS_INVALID'));
        return;
      }
      resolve(address.port);
    });
  });
}

function exchange(port, payload) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port }, () => socket.write(payload));
    socket.setEncoding('utf8');
    socket.once('data', (data) => {
      socket.end();
      resolve(data);
    });
    socket.once('error', reject);
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error !== undefined) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
