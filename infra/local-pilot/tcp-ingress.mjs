import { createServer, connect } from 'node:net';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

const LISTEN_HOST = '172.30.251.2';
const LISTEN_PORT = 3443;
const UPSTREAM_HOST = '172.30.252.2';
const UPSTREAM_PORT = 3443;
const MAX_CONNECTIONS = 64;
const IDLE_TIMEOUT_MS = 30_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;

if (process.argv.length !== 2 || process.execArgv.length !== 0) {
  process.exitCode = 64;
} else {
  const pairs = new Set();
  let shuttingDown = false;
  let shutdownTimer;

  function releasePair(pair) {
    pairs.delete(pair);

    if (shuttingDown && pairs.size === 0 && shutdownTimer !== undefined) {
      clearTimeout(shutdownTimer);
      shutdownTimer = undefined;
    }
  }

  function abortPair(pair) {
    if (pair.aborted) return;
    pair.aborted = true;
    pair.client.destroy();
    pair.upstream.destroy();
  }

  function recordClose(pair, side) {
    pair[side] = true;
    if (pair.clientClosed && pair.upstreamClosed) releasePair(pair);
  }

  const server = createServer(
    {
      allowHalfOpen: true,
      pauseOnConnect: true,
    },
    (client) => {
      if (shuttingDown) {
        client.destroy();
        return;
      }

      const upstream = connect({
        host: UPSTREAM_HOST,
        port: UPSTREAM_PORT,
        allowHalfOpen: true,
      });
      const pair = {
        client,
        upstream,
        aborted: false,
        clientClosed: false,
        upstreamClosed: false,
      };
      pairs.add(pair);

      client.setNoDelay(true);
      client.setTimeout(IDLE_TIMEOUT_MS);
      upstream.setNoDelay(true);
      upstream.setTimeout(IDLE_TIMEOUT_MS);

      client.once('error', () => abortPair(pair));
      client.once('timeout', () => abortPair(pair));
      client.once('close', () => {
        recordClose(pair, 'clientClosed');
        if (!upstream.destroyed) upstream.destroy();
      });
      upstream.once('error', () => abortPair(pair));
      upstream.once('timeout', () => abortPair(pair));
      upstream.once('close', () => {
        recordClose(pair, 'upstreamClosed');
        if (!client.destroyed) client.end();
      });
      upstream.once('connect', () => {
        if (shuttingDown || client.destroyed || upstream.destroyed) {
          abortPair(pair);
          return;
        }

        client.pipe(upstream);
        upstream.pipe(client);
        client.resume();
      });
    },
  );

  server.maxConnections = MAX_CONNECTIONS;

  function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close((error) => {
      if (error !== undefined) process.exitCode = 1;
      if (pairs.size === 0 && shutdownTimer !== undefined) {
        clearTimeout(shutdownTimer);
        shutdownTimer = undefined;
      }
    });
    shutdownTimer = setTimeout(() => {
      for (const pair of pairs) abortPair(pair);
    }, SHUTDOWN_TIMEOUT_MS);
  }

  server.once('error', () => {
    process.exitCode = 1;
    shutdown();
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  server.listen({ host: LISTEN_HOST, port: LISTEN_PORT, exclusive: true });
}
