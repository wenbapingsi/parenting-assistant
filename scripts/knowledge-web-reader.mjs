import { Buffer } from 'node:buffer';
import { chmod, link, lstat, mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertKnowledgeWebBinding } from '@parenting-assistant/config';
import { MAX_CATALOG_BYTES } from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';
import { readKnowledgeWebServiceConfig, withKnowledgeReadSnapshot } from './knowledge-postgres.mjs';
import { catalogForTransfer, privateDir } from './knowledge-transfer.mjs';

const originalPath =
  /^\/v1\/original\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/u;
const unavailable = () => new Error('KNOWLEDGE_WEB_READER_UNAVAILABLE');

async function startReader(config) {
  const { catalogId, expectedRevision, socketPath } = config;
  assertKnowledgeWebBinding({ catalogId, expectedRevision, socketPath });
  const parent = dirname(socketPath);
  await privateDir(parent);
  await withKnowledgeReadSnapshot(config, () => undefined);
  const pending = new Set();

  async function handle(req, res) {
    const id = originalPath.exec(req.url ?? '')?.[1];
    if (
      req.method !== 'GET' ||
      (!id && req.url !== '/v1/catalog') ||
      req.headers['x-knowledge-catalog'] !== catalogId ||
      req.headers['x-knowledge-revision'] !== String(expectedRevision) ||
      req.headers['transfer-encoding'] !== undefined ||
      ![undefined, '0'].includes(req.headers['content-length'])
    )
      throw unavailable();
    let body;
    try {
      await withKnowledgeReadSnapshot(config, async ({ catalog, readOriginal }) => {
        if (res.destroyed) throw unavailable();
        if (!id) {
          body = Buffer.from(JSON.stringify(catalogForTransfer(catalog)), 'utf8');
          if (body.length > MAX_CATALOG_BYTES) throw unavailable();
        } else {
          const row = catalog.sources.find((version) => version.versionId === id);
          if (!row?.sourceAvailable || row.objectName === null) throw unavailable();
          body = await readOriginal(row);
        }
      });
      if (!body || res.destroyed) throw unavailable();
      res.writeHead(200, {
        'content-type': id ? 'application/octet-stream' : 'application/json',
        'content-length': body.length,
        'cache-control': 'no-store',
        'x-knowledge-catalog': catalogId,
        'x-knowledge-revision': String(expectedRevision),
        connection: 'close',
      });
      await new Promise((done) => {
        res.once('close', done);
        res.end(body, done);
      });
    } finally {
      body?.fill(0);
    }
  }

  function reject(res) {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    res.writeHead(503, { 'content-length': 0, connection: 'close' });
    res.end();
  }
  const server = createServer(
    { requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 4096 },
    (req, res) => {
      if (pending.size >= 4) return reject(res);
      const job = handle(req, res).catch(() => reject(res));
      pending.add(job);
      void job.finally(() => pending.delete(job));
    },
  );
  server.maxConnections = 8;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(30_000, (socket) => socket.destroy());
  server.on('clientError', (_error, socket) => socket.destroy());

  // libuv unlinks its listening path on close. Publish a hard link from a private
  // random name so that a later replacement at the public name survives shutdown.
  // This standalone process uses an atomically reserved directory and a short relative
  // bind address even when the full public path reaches the Unix socket path limit.
  process.chdir(parent);
  const staging = await mkdtemp(join(parent, '.pa-reader-'));
  const privateSocket = join(basename(staging), 'socket');
  let published;
  async function close() {
    try {
      if (published) {
        const current = await lstat(socketPath, { bigint: true });
        if (current.isSocket() && current.dev === published.dev && current.ino === published.ino)
          await unlink(socketPath);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    } finally {
      const closed = new Promise((done) => server.close(done));
      server.closeAllConnections();
      await closed;
      await Promise.allSettled(pending);
      await rmdir(staging);
    }
  }
  try {
    await new Promise((accept, rejectStart) => {
      server.once('error', rejectStart);
      server.listen(privateSocket, accept);
    });
  } catch (error) {
    await rmdir(staging);
    throw error;
  }
  try {
    await chmod(privateSocket, 0o600);
    const identity = await lstat(privateSocket, { bigint: true });
    await link(privateSocket, socketPath);
    published = identity;
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}

async function run() {
  if (process.argv.length !== 3) throw unavailable();
  const config = await readKnowledgeWebServiceConfig(process.argv[2]);
  // Register before starting the listener so a signal during startup still closes it.
  let stop;
  const stopping = new Promise((done) => {
    stop = done;
  });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const close = await startReader(config);
    try {
      process.stdout.write('{"status":"ready"}\n');
      await stopping;
    } finally {
      await close();
    }
  } finally {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    await run();
  } catch {
    process.stderr.write('{"status":"failed","code":"KNOWLEDGE_WEB_READER_UNAVAILABLE"}\n');
    process.exitCode = 1;
  }
}
