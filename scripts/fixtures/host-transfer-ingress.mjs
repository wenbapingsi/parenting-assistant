// The real deployment uses its reverse proxy's maintenance switch. The rehearsal
// uses one loopback TCP endpoint so both hosts serve the same public HTTPS origin.
import { once } from 'node:events';
import net from 'node:net';

export async function createHostTransferIngress() {
  let backend;
  const streams = new Set();
  const listener = net.createServer((client) => {
    if (backend === undefined) {
      client.destroy();
      return;
    }
    const upstream = net.createConnection({ host: '127.0.0.1', port: backend });
    for (const [stream, peer] of [
      [client, upstream],
      [upstream, client],
    ]) {
      streams.add(stream);
      stream.on('error', () => stream.destroy());
      stream.once('close', () => {
        streams.delete(stream);
        peer.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');

  function withhold() {
    backend = undefined;
    for (const stream of streams) stream.destroy();
  }
  return {
    port: listener.address().port,
    withhold,
    admit(port) {
      if (backend !== undefined || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('host transfer requires a closed ingress and a valid destination');
      }
      backend = port;
    },
    async close() {
      withhold();
      await new Promise((resolve, reject) =>
        listener.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
