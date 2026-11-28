import { Buffer } from 'node:buffer';
import { chmod, link, lstat, mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TextDecoder } from 'node:util';
import { assertKnowledgeWebBinding } from '@parenting-assistant/config';
import { MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES } from '@parenting-assistant/providers';
import {
  LocalAlphaKnowledgeSourceCatalogError,
  MAX_CATALOG_BYTES,
} from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';
import {
  applyKnowledgeWebPublication,
  createKnowledgeWebDraft,
  readKnowledgeWebServiceConfig,
  withKnowledgeReadSnapshot,
} from './knowledge-postgres.mjs';
import { catalogForTransfer, diagnostic, privateDir } from './knowledge-transfer.mjs';

const originalPath =
  /^\/v1\/original\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/u;
const unavailable = () => new Error('KNOWLEDGE_WEB_READER_UNAVAILABLE');
const invalidInput = () => new LocalAlphaKnowledgeSourceCatalogError('invalid');
const maxEncoded = 4 * Math.ceil(MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES / 3);

async function readJsonInput(req, limit) {
  const length = req.headers['content-length'];
  if (
    req.headers['content-type'] !== 'application/json' ||
    !/^[1-9][0-9]{0,7}$/u.test(length ?? '') ||
    Number(length) > limit
  )
    throw invalidInput();
  const buffer = Buffer.alloc(Number(length));
  try {
    let offset = 0;
    for await (const chunk of req) {
      if (offset + chunk.length > buffer.length) throw invalidInput();
      chunk.copy(buffer, offset);
      offset += chunk.length;
    }
    if (!req.complete || offset !== buffer.length) throw invalidInput();
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
    } catch {
      throw invalidInput();
    }
  } finally {
    buffer.fill(0);
  }
}

async function readDraftInput(req) {
  const input = await readJsonInput(req, maxEncoded + 64 * 1024);
  if (
    !input ||
    typeof input.bytesBase64 !== 'string' ||
    input.bytesBase64.length > maxEncoded ||
    Object.hasOwn(input, 'bytes')
  )
    throw invalidInput();
  const { bytesBase64, ...metadata } = input;
  const bytes = Buffer.from(bytesBase64, 'base64');
  if (!bytes.length || bytes.toString('base64') !== bytesBase64) {
    bytes.fill(0);
    throw invalidInput();
  }
  return { ...metadata, bytes };
}

async function startReader(config) {
  const { catalogId, expectedRevision, socketPath, access } = config;
  assertKnowledgeWebBinding(config);
  const writable = access === 'drafts' || access === 'publish';
  const accessHeaders = writable
    ? { 'x-knowledge-access': access, 'x-knowledge-base-revision': String(expectedRevision) }
    : {};
  const parent = dirname(socketPath);
  await privateDir(parent);
  await withKnowledgeReadSnapshot(config, () => undefined, { current: writable });
  const pending = new Set();

  async function handle(req, res) {
    const id = originalPath.exec(req.url ?? '')?.[1];
    const create = writable && req.method === 'POST' && req.url === '/v1/drafts';
    const publication =
      access === 'publish' && req.method === 'POST'
        ? /^\/v1\/publications\/(begin|complete)$/u.exec(req.url ?? '')?.[1]
        : undefined;
    const mutation = create || publication !== undefined;
    const list = req.method === 'GET' && req.url === '/v1/catalog';
    const requested = req.headers['x-knowledge-revision'];
    const current = writable && list && requested === 'current';
    if (
      (!mutation && !list && !(req.method === 'GET' && id)) ||
      req.headers['x-knowledge-catalog'] !== catalogId ||
      req.headers['x-knowledge-access'] !== accessHeaders['x-knowledge-access'] ||
      req.headers['x-knowledge-base-revision'] !== accessHeaders['x-knowledge-base-revision'] ||
      req.headers['transfer-encoding'] !== undefined ||
      (!mutation && ![undefined, '0'].includes(req.headers['content-length']))
    )
      throw unavailable();
    if (
      !current &&
      (typeof requested !== 'string' ||
        !/^(0|[1-9][0-9]*)$/u.test(requested) ||
        !Number.isSafeInteger(Number(requested)) ||
        (writable ? Number(requested) < expectedRevision : Number(requested) !== expectedRevision))
    )
      throw unavailable();

    let body;
    let revision = Number(requested);
    let status = 200;
    try {
      if (mutation) {
        let draft;
        try {
          let result;
          if (create) {
            draft = await readDraftInput(req);
            result = await createKnowledgeWebDraft(config, revision, draft);
          } else {
            const input = await readJsonInput(req, 32 * 1024);
            result = await applyKnowledgeWebPublication(config, publication, revision, input);
          }
          revision = result.catalogRevision;
          body = Buffer.from(JSON.stringify(result));
          status = 201;
        } catch (error) {
          if (
            !(error instanceof LocalAlphaKnowledgeSourceCatalogError) ||
            ![
              'invalid',
              'stale_revision',
              'duplicate_version',
              'not_allowed',
              'not_found',
            ].includes(error.reason)
          )
            throw error;
          status = error.reason === 'invalid' ? 400 : error.reason === 'not_found' ? 404 : 409;
          body = Buffer.from(JSON.stringify({ code: error.reason }));
        } finally {
          draft?.bytes.fill(0);
        }
      } else {
        const read = () =>
          withKnowledgeReadSnapshot(
            current ? config : { ...config, expectedRevision: revision },
            async ({ catalog, readOriginal }) => {
              if (res.destroyed) throw unavailable();
              revision = catalog.catalogRevision;
              if (!id) {
                body = Buffer.from(JSON.stringify(catalogForTransfer(catalog)), 'utf8');
                if (body.length > MAX_CATALOG_BYTES) throw unavailable();
              } else {
                const row = catalog.sources.find((version) => version.versionId === id);
                if (!row?.sourceAvailable || row.objectName === null) throw unavailable();
                body = await readOriginal(row);
              }
            },
            { current },
          );
        try {
          await read();
        } catch (error) {
          // Another writer can advance the head between the two read-only snapshots.
          if (!current || diagnostic(error) !== 'catalog-revision-conflict') throw error;
          body?.fill(0);
          body = undefined;
          await read();
        }
      }
      if (!body || res.destroyed) throw unavailable();
      res.writeHead(status, {
        'content-type': id ? 'application/octet-stream' : 'application/json',
        'content-length': body.length,
        'cache-control': 'no-store',
        'x-knowledge-catalog': catalogId,
        ...accessHeaders,
        'x-knowledge-revision': String(revision),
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
