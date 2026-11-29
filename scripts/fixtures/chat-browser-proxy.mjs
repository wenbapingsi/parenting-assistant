// Disposable, loopback-only TLS ingress. Faults affect only the next submitted synthetic turn.
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import https from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';

export async function chatBrowserProxy({ ca, key, streamPort }) {
  let backend = streamPort;
  let nextFault;
  let activeResponse;
  const holds = new Map();
  const submissions = [],
    receipts = [],
    probes = [];
  const server = https.createServer({ cert: ca, key }, (req, client) => {
    const path = req.url.replace(/^\/pilot/u, '');
    const post = req.method === 'POST';
    const id = req.headers['idempotency-key'];
    const generation = post && /^\/v1\/private-conversations(?:\/[^/]+\/turns)?$/u.test(path);
    const record = { id, accept: req.headers.accept, path };
    const fault = generation ? nextFault : undefined;
    if (generation) {
      submissions.push(record);
      activeResponse = client;
      nextFault = undefined;
    }
    if (post && path === '/v1/private-conversations/turn-receipt') receipts.push(record);
    if (post && path === '/v1/admin/generation-providers/qwen/test') probes.push(record);
    const upstream = https.request(
      {
        method: req.method,
        path: req.url,
        headers: req.headers,
        hostname: '127.0.0.1',
        port: backend,
        servername: 'localhost',
        ca,
        agent: false,
      },
      async (res) => {
        record.status = res.statusCode;
        const hold = holds.get(path);
        if (hold) {
          holds.delete(path);
          await hold.promise;
        }
        client.writeHead(res.statusCode, res.headers);
        if (!generation || !res.headers['content-type']?.startsWith('text/event-stream')) {
          res.pipe(client);
          return;
        }
        client.flushHeaders();
        let buffer = '';
        res.setEncoding('utf8');
        try {
          for await (const chunk of res) {
            buffer += chunk;
            let boundary;
            while ((boundary = buffer.indexOf('\n\n')) !== -1) {
              const frame = buffer.slice(0, boundary + 2);
              buffer = buffer.slice(boundary + 2);
              const name = frame.match(/^event: (\w+)/mu)?.[1];
              const data = frame.match(/^data: (.+)$/mu)?.[1];
              if (name === 'opened') record.opened = JSON.parse(data);
              if (name === 'final' || name === 'replace') {
                record.terminal = { name, ...JSON.parse(data) };
                if (fault === 'lose-terminal') return client.destroy();
                if (fault === 'stall') return; // keep this downstream response open until Chrome aborts
              }
              if (name === 'preview' && fault === 'slow') {
                const bytes = Buffer.from(frame);
                const split = bytes.findIndex((byte) => byte >= 0x80) + 1;
                client.write(bytes.subarray(0, split));
                await delay(150);
                client.write(bytes.subarray(split));
              } else client.write(frame);
            }
          }
          client.end(buffer);
        } catch {
          client.destroy();
        }
      },
    );
    upstream.on('error', () => client.destroy());
    client.once('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    submissions,
    receipts,
    probes,
    holdNextResponse(path) {
      const hold = Promise.withResolvers();
      holds.set(path, hold);
      return () => hold.resolve();
    },
    disconnect() {
      activeResponse.destroy();
    },
    next(fault) {
      nextFault = fault;
    },
    use(port) {
      backend = port;
    },
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
