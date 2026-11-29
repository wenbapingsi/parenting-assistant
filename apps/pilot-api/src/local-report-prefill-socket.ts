import { requirePrivateReportDirectory } from '@parenting-assistant/db/report-object-socket';
import { chmod } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { dirname, isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import type { LocalReportReviewJob } from './local-report-prefill-service.js';

const deadlineMs = 115_000;
const reviewJob = z.strictObject({
  jobId: z.uuid(),
  attempt: z.int32().positive(),
  leaseToken: z.uuid(),
  sourceVersion: z.int32().positive(),
});

async function readJob(req: IncomingMessage): Promise<LocalReportReviewJob | null> {
  const length = Number(req.headers['content-length']);
  if (
    req.method !== 'POST' ||
    req.url !== '/process' ||
    req.headers['content-type'] !== 'application/json' ||
    req.headers['transfer-encoding'] !== undefined ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > 512
  )
    return null;
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of req) {
    if (!Buffer.isBuffer(chunk)) return null;
    received += chunk.length;
    if (received > length) return null;
    chunks.push(chunk);
  }
  if (received !== length || !req.complete) return null;
  try {
    const result = reviewJob.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** Worker supplies only the lease. Source bytes and extracted fields stay inside the service. */
export async function serveLocalReportReviewSocket(
  path: string,
  {
    databaseHost,
    databasePort,
    databaseName,
    schemaName,
  }: Readonly<{
    databaseHost: string;
    databasePort: number;
    databaseName: string;
    schemaName: string;
  }>,
  processJob: (job: LocalReportReviewJob, signal: AbortSignal) => Promise<boolean>,
) {
  if (
    !isAbsolute(path) ||
    path !== resolve(path) ||
    /\p{Cc}/u.test(path) ||
    Buffer.byteLength(path) > 103
  )
    throw new Error('REPORT_REVIEW_SOCKET_INVALID');
  await requirePrivateReportDirectory(dirname(path));

  const active = new Set<Promise<void>>();
  const shutdown = new AbortController();
  const binding = JSON.stringify({ databaseHost, databasePort, databaseName, schemaName });
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 10_000, maxHeaderSize: 2048 },
    (req, res) => {
      if (
        req.method === 'GET' &&
        req.url === '/binding' &&
        req.headers['transfer-encoding'] === undefined &&
        (req.headers['content-length'] === undefined || req.headers['content-length'] === '0')
      ) {
        res
          .writeHead(200, {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(binding),
            connection: 'close',
            'cache-control': 'no-store',
          })
          .end(binding);
        return;
      }
      const work = async () => {
        const disconnected = new AbortController();
        res.once('close', () => disconnected.abort());
        const signal = AbortSignal.any([
          disconnected.signal,
          shutdown.signal,
          AbortSignal.timeout(deadlineMs),
        ]);
        let status = 503;
        try {
          if (active.size < 4) {
            const job = await readJob(req);
            status = !job ? 400 : (await processJob(job, signal)) ? 204 : 409;
          }
        } catch {
          // The worker retries through its lease. Do not expose provider or storage errors.
        }
        if (!res.destroyed) {
          res.writeHead(status, {
            'content-length': 0,
            connection: 'close',
            'cache-control': 'no-store',
          });
          res.end();
        }
      };
      const pending = work();
      active.add(pending);
      void pending.finally(() => active.delete(pending));
    },
  );
  server.maxConnections = 8;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(deadlineMs, (socket) => socket.destroy());
  server.on('clientError', (_error, socket) => socket.destroy());
  await new Promise<void>((accept, reject) => {
    server.once('error', reject);
    server.listen(path, accept);
  });
  const close = async () => {
    shutdown.abort();
    const closed = new Promise<void>((accept, reject) =>
      server.close((err) => (err ? reject(err) : accept())),
    );
    server.closeAllConnections();
    await closed;
    await Promise.allSettled(active);
  };
  try {
    await chmod(path, 0o600);
    return { close };
  } catch (error) {
    await close();
    throw error;
  }
}
