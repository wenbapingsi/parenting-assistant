import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, lstat, realpath } from 'node:fs/promises';
import { createServer, request, type IncomingMessage } from 'node:http';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';
import { BlobStoreError, isBlobVersion, type BlobReference } from './blob-store.js';
import type { FieldProtector } from './field-protection.js';
import type { Queryable } from './index.js';
import {
  bindReportObjectIntent,
  prepareReportObjectIntent,
  type PgReportObjectWriter,
  type ReportObjectIntent,
  type ReportObjectWriteRequest,
} from './report-object-writes.js';

type Binding = Readonly<{
  socketPath: string;
  householdId: string;
  backendId: string;
  namespaceId: string;
  databaseHost: string;
  databasePort: number;
  databaseName: string;
  schemaName: string;
  root: string;
  fieldProtector: FieldProtector;
}>;

const MAX_BODY = 12 * 1024 * 1024;
const TIMEOUT = 30_000;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const invalid = () => new BlobStoreError('invalid');
const unavailable = () => new BlobStoreError('unavailable');
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function privateDirectory(path: string) {
  const data = await lstat(path, { bigint: true });
  if (
    !data.isDirectory() ||
    process.geteuid?.() !== Number(data.uid) ||
    (data.mode & 0o7777n) !== 0o700n ||
    (await realpath(path)) !== path
  )
    throw invalid();
  return data;
}
async function socketIdentity(path: string) {
  await privateDirectory(dirname(path));
  const stat = await lstat(path, { bigint: true });
  if (
    !stat.isSocket() ||
    Number(stat.uid) !== process.geteuid?.() ||
    (stat.mode & 0o7777n) !== 0o600n
  )
    throw unavailable();
}

export {
  privateDirectory as requirePrivateReportDirectory,
  socketIdentity as requirePrivateReportSocket,
};

async function bindingId(options: Binding) {
  if (
    !isAbsolute(options.socketPath) ||
    resolve(options.socketPath) !== options.socketPath ||
    Buffer.byteLength(options.socketPath) > 103 ||
    /\p{Cc}/u.test(options.socketPath) ||
    options.socketPath === options.root ||
    options.socketPath.startsWith(options.root + sep) ||
    !OPAQUE_ID_PATTERN.test(options.householdId) ||
    !/^[a-z][a-z0-9_-]{0,62}$/u.test(options.backendId) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      options.namespaceId,
    )
  )
    throw invalid();
  await privateDirectory(dirname(options.socketPath));
  const root = await privateDirectory(options.root);
  return JSON.stringify([
    options.householdId,
    options.backendId,
    options.namespaceId,
    options.root,
    root.dev.toString(),
    root.ino.toString(),
    options.databaseHost,
    options.databasePort,
    options.databaseName,
    options.schemaName,
  ]);
}

function mac(
  protector: FieldProtector,
  binding: string,
  operation: string,
  meta: string,
  bytes: Uint8Array,
) {
  return protector.keyedFingerprint(
    JSON.stringify([binding, operation, meta, sha256(bytes)]),
    'report-writer-socket:v1',
  );
}
function match(left: string, right: unknown) {
  if (typeof right !== 'string') return false;
  const a = Buffer.from(left),
    b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function readBody(message: IncomingMessage, limit: number): Promise<Buffer> {
  const length = message.headers['content-length'];
  if (
    !length ||
    !/^(0|[1-9][0-9]{0,7})$/u.test(length) ||
    Number(length) > limit ||
    message.headers['transfer-encoding'] !== undefined
  )
    throw invalid();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of message) {
    const bytes = Buffer.from(chunk as Uint8Array);
    size += bytes.length;
    if (size > Number(length)) throw invalid();
    chunks.push(bytes);
  }
  if (!message.complete || size !== Number(length)) throw unavailable();
  return Buffer.concat(chunks, size);
}

function parseIntent(encoded: string, binding: Binding): ReportObjectIntent {
  const i = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ReportObjectIntent;
  const expected = [
    'digest',
    'documentType',
    'expectedVersion',
    'householdId',
    'id',
    'memberId',
    'reportId',
    'sourceByteSize',
    'sourceFingerprint',
    'sourceMediaType',
  ];
  if (
    !i ||
    Object.keys(i).sort().join(',') !== expected.join(',') ||
    i.householdId !== binding.householdId ||
    !OPAQUE_ID_PATTERN.test(i.memberId) ||
    !OPAQUE_ID_PATTERN.test(i.reportId) ||
    !uuid.test(i.id) ||
    !/^[0-9a-f]{64}$/u.test(i.digest) ||
    !Number.isSafeInteger(i.expectedVersion) ||
    i.expectedVersion < 0 ||
    !['child_health_exam', 'asq3_report'].includes(i.documentType) ||
    !['application/pdf', 'image/jpeg', 'image/png'].includes(i.sourceMediaType) ||
    !Number.isSafeInteger(i.sourceByteSize) ||
    i.sourceByteSize < 1 ||
    i.sourceByteSize > 8 * 1024 * 1024 ||
    typeof i.sourceFingerprint !== 'string' ||
    Buffer.byteLength(i.sourceFingerprint) > 256
  )
    throw invalid();
  return i;
}

/** Client for authorized repository writes. No owner credentials or administrative methods. */
export class UnixReportObjectWriter {
  readonly #options: Binding;
  readonly #binding: string;
  private constructor(options: Binding, binding: string) {
    this.#options = Object.freeze({ ...options });
    this.#binding = binding;
  }
  static isInstance(value: unknown): value is UnixReportObjectWriter {
    return typeof value === 'object' && value !== null && #binding in value;
  }
  static async connect(options: Binding): Promise<UnixReportObjectWriter> {
    try {
      const client = new UnixReportObjectWriter(options, await bindingId(options));
      const reply = await client.#call('/ready', randomUUID(), Buffer.alloc(0));
      if (reply.length !== 0) throw unavailable();
      return client;
    } catch {
      throw unavailable();
    }
  }

  async #call(operation: string, meta: string, body: Uint8Array): Promise<Buffer> {
    try {
      const { socketPath, fieldProtector } = this.#options;
      await socketIdentity(socketPath);
      const token = await mac(fieldProtector, this.#binding, operation, meta, body);
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const call = request(
          {
            socketPath,
            path: operation,
            method: 'POST',
            agent: false,
            signal: AbortSignal.timeout(TIMEOUT),
            headers: {
              'content-length': body.byteLength,
              'x-report-meta': meta,
              'x-report-proof': token,
            },
          },
          resolve,
        );
        call.once('error', reject);
        call.end(body);
      });
      if (response.statusCode !== 200) {
        response.destroy();
        throw new BlobStoreError(response.statusCode === 409 ? 'conflict' : 'unavailable');
      }
      const bytes = await readBody(response, operation === '/ready' ? 0 : MAX_BODY);
      if (
        !match(
          await mac(fieldProtector, this.#binding, operation + '/ack', meta, bytes),
          response.headers['x-report-proof'],
        )
      )
        throw unavailable();
      return bytes;
    } catch (error) {
      throw error instanceof BlobStoreError ? error : unavailable();
    }
  }

  get binding() {
    return { backendId: this.#options.backendId, namespaceId: this.#options.namespaceId };
  }

  async publishUpload(id: string): Promise<BlobReference> {
    if (!uuid.test(id)) throw invalid();
    const reply = await this.#call('/publish-upload', id, Buffer.alloc(0));
    const ref = JSON.parse(reply.toString('utf8')) as BlobReference;
    if (
      !ref ||
      !isBlobVersion(ref.version) ||
      !uuid.test(ref.key) ||
      ref.format !== 'PASQ1' ||
      !Number.isSafeInteger(ref.byteLength) ||
      ref.byteLength < 1 ||
      ref.byteLength > MAX_BODY ||
      !/^[a-f0-9]{64}$/u.test(ref.sha256) ||
      ref.backendId !== this.#options.backendId ||
      ref.namespaceId !== this.#options.namespaceId
    )
      throw unavailable();
    return ref;
  }

  async retireUpload(key: string): Promise<boolean> {
    if (!uuid.test(key)) throw invalid();
    return (await this.#call('/retire-upload', key, Buffer.alloc(0))).toString() === '1';
  }

  async stage(
    transaction: Queryable,
    input: ReportObjectWriteRequest,
    encrypted: Uint8Array,
  ): Promise<Uint8Array> {
    if (input.householdId !== this.#options.householdId || encrypted.byteLength > MAX_BODY)
      throw invalid();
    const intent = await prepareReportObjectIntent(this.#options.fieldProtector, input);
    const bytes = await this.#call(
      '/stage',
      Buffer.from(JSON.stringify(intent)).toString('base64url'),
      encrypted,
    );
    if (!bytes.length) throw unavailable();
    await bindReportObjectIntent(transaction, intent);
    return bytes;
  }
}

/** A private same-user channel for authorized writes and readiness. */
export async function serveReportObjectSocket(
  options: Binding,
  writer: Pick<PgReportObjectWriter, 'reserve'> &
    Partial<Pick<PgReportObjectWriter, 'publishUpload' | 'retireUpload'>>,
) {
  const binding = await bindingId(options);
  const active = new Set<Promise<void>>();
  const server = createServer(
    { requestTimeout: TIMEOUT, headersTimeout: TIMEOUT, maxHeaderSize: 8192 },
    (req, res) => {
      const work = async () => {
        try {
          const path = req.url,
            meta = req.headers['x-report-meta'];
          if (
            req.method !== 'POST' ||
            (path !== '/ready' &&
              path !== '/stage' &&
              path !== '/publish-upload' &&
              path !== '/retire-upload') ||
            typeof meta !== 'string' ||
            meta.length > 2048 ||
            active.size >= 4
          )
            throw invalid();
          const body = await readBody(req, path === '/stage' ? MAX_BODY : 0);
          if (
            !match(
              await mac(options.fieldProtector, binding, path, meta, body),
              req.headers['x-report-proof'],
            )
          )
            throw invalid();
          let content: Uint8Array;
          if (path === '/ready') {
            if (!uuid.test(meta)) throw invalid();
            content = Buffer.alloc(0);
          } else if (path === '/retire-upload') {
            if (!uuid.test(meta) || !writer.retireUpload) throw invalid();
            content = Buffer.from((await writer.retireUpload(meta)) ? '1' : '0');
          } else if (path === '/publish-upload') {
            if (!uuid.test(meta) || !writer.publishUpload) throw invalid();
            content = Buffer.from(JSON.stringify(await writer.publishUpload(meta)));
          } else {
            const intent = parseIntent(meta, options);
            content = await writer.reserve(intent, body);
          }
          const proof = await mac(options.fieldProtector, binding, path + '/ack', meta, content);
          res.writeHead(200, {
            'content-length': content.byteLength,
            'x-report-proof': proof,
            connection: 'close',
          });
          res.end(content);
        } catch (error) {
          res.writeHead(error instanceof BlobStoreError && error.code === 'conflict' ? 409 : 400, {
            'content-length': 0,
            connection: 'close',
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
  server.setTimeout(TIMEOUT, (socket) => socket.destroy());
  server.on('clientError', (_error, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.socketPath, resolve);
  });
  const close = async () => {
    const closed = new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    server.closeAllConnections();
    await closed;
    await Promise.allSettled(active);
  };
  try {
    await chmod(options.socketPath, 0o600);
    await socketIdentity(options.socketPath);
    return { close };
  } catch {
    await close();
    throw unavailable();
  }
}
