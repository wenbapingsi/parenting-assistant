import { createDecipheriv, createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { BlobStoreError, isBlobVersion } from './blob-store.js';
import type { FieldProtector } from './field-protection.js';
import { LocalFsBlobStore } from './local-fs-blob-store.js';
import { S3BlobStore, type S3BlobClient } from './s3-blob-store.js';
import {
  encodeReportChunks,
  reportSourceContext,
  reportSourceFingerprint,
} from './report-source-codec.js';

const MAX_PLAIN = 8 * 1024 * 1024;
const MAX_TICKET_LIFETIME_MS = 10 * 60 * 1000;
const TAG = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const invalid = () => new BlobStoreError('invalid');
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
type Backend = Awaited<ReturnType<typeof LocalFsBlobStore.openUploadStaging>>;
export type StageTicket = {
  stageKey: string;
  plainLength: number;
  cipherSha256: string;
  ticketExpiresAt: string;
};
type Options = {
  namespaceId: string;
  signingKey: Uint8Array;
  publicOrigin: string;
  webOrigin: string;
  controlOrigin?: string;
};

function validate(ticket: StageTicket) {
  if (
    !UUID.test(ticket.stageKey) ||
    !Number.isInteger(ticket.plainLength) ||
    ticket.plainLength < 1 ||
    ticket.plainLength > MAX_PLAIN ||
    !DIGEST.test(ticket.cipherSha256) ||
    !Number.isFinite(Date.parse(ticket.ticketExpiresAt))
  )
    throw invalid();
}

function checkOrigin(raw: string) {
  const url = new URL(raw);
  if (
    url.origin !== raw ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw invalid();
  return raw;
}

function requiredHeaders(sha256: string) {
  return {
    'content-type': 'application/octet-stream',
    'if-none-match': '*',
    'x-amz-checksum-sha256': Buffer.from(sha256, 'hex').toString('base64'),
  };
}

// A dedicated upload listener. A temporary key remains reserved until expiry and all admitted
// PUTs have drained. Only the internal API can inspect or remove an exact object version.
export class ReportUploadGateway {
  readonly #key: Buffer;
  readonly #origin: string;
  readonly #web: string;
  readonly namespaceId: string;
  readonly backendId = 'report_uploads';
  readonly #control: string;
  readonly #backend: Backend;
  readonly #writing = new Set<string>();
  private constructor(options: Options, backend: Backend) {
    if (options.signingKey.byteLength !== 32 || !UUID.test(options.namespaceId)) throw invalid();
    this.#key = Buffer.from(options.signingKey);
    this.#origin = checkOrigin(options.publicOrigin);
    this.#web = checkOrigin(options.webOrigin);
    if (this.#origin === this.#web) throw invalid();
    this.namespaceId = options.namespaceId;
    this.#control = options.controlOrigin ?? this.#origin;
    if (
      this.#control !== this.#origin &&
      (checkOrigin(this.#control) !== this.#control ||
        new URL(this.#control).hostname !== '127.0.0.1')
    )
      throw invalid();
    this.#backend = backend;
  }
  get publicOrigin() {
    return this.#origin;
  }
  static isInstance(value: unknown): value is ReportUploadGateway {
    return typeof value === 'object' && value !== null && #backend in value;
  }
  static async open(options: Options & { root: string }) {
    return new ReportUploadGateway(
      options,
      await LocalFsBlobStore.openUploadStaging(options.root, options.namespaceId),
    );
  }
  static withS3(options: Options, client: S3BlobClient) {
    return new ReportUploadGateway(options, S3BlobStore.uploadStaging(options.namespaceId, client));
  }

  #path(ticket: StageTicket, expiry = Date.parse(ticket.ticketExpiresAt)) {
    validate(ticket);
    const path =
      '/put/' + [ticket.stageKey, ticket.plainLength, ticket.cipherSha256, expiry].join('/');
    const mac = createHmac('sha256', this.#key)
      .update(
        JSON.stringify(['report-upload-put-v1', this.#origin, this.namespaceId, this.#web, path]),
      )
      .digest('base64url');
    return path + '/' + mac;
  }
  sign(ticket: StageTicket) {
    const now = Date.now();
    const expiry = Math.min(Date.parse(ticket.ticketExpiresAt), now + MAX_TICKET_LIFETIME_MS);
    if (!(expiry > now)) throw invalid();
    return {
      url: this.#origin + this.#path(ticket, expiry),
      headers: requiredHeaders(ticket.cipherSha256),
      expiresAt: new Date(expiry).toISOString(),
    };
  }
  async #load(ticket: StageTicket, version?: string) {
    validate(ticket);
    if (version !== undefined && !isBlobVersion(version)) throw invalid();
    const loaded = await this.#backend.load(ticket.stageKey, version, ticket.plainLength + TAG);
    if (
      loaded &&
      (!isBlobVersion(loaded.version) ||
        (version !== undefined && loaded.version !== version) ||
        loaded.ciphertext.length !== ticket.plainLength + TAG ||
        digest(loaded.ciphertext) !== ticket.cipherSha256)
    )
      throw new BlobStoreError('integrity');
    return loaded;
  }
  async status(ticket: StageTicket) {
    return (await this.#load(ticket))?.version;
  }
  async read(ticket: StageTicket, version: string) {
    const result = await this.#load(ticket, version);
    if (!result) throw new BlobStoreError('not_found');
    return result.ciphertext;
  }
  #receipt(domain: string, encoded: string) {
    return createHmac('sha256', this.#key)
      .update(JSON.stringify([domain, this.namespaceId, this.#origin, encoded]))
      .digest('base64url');
  }
  // Control always goes through the sole writer of this staging namespace. A Web instance
  // cannot clear an object based on the list of in-flight PUTs in its own process.
  async reclaim(
    ticket: StageTicket,
    version?: string,
  ): Promise<{ version: string | null } | false> {
    validate(ticket);
    if (version !== undefined && !isBlobVersion(version)) throw invalid();
    if (Date.parse(ticket.ticketExpiresAt) > Date.now()) return false;
    const encoded = Buffer.from(
      JSON.stringify([
        ticket.stageKey,
        ticket.plainLength,
        ticket.cipherSha256,
        Date.parse(ticket.ticketExpiresAt),
        version ?? null,
        randomUUID(),
      ]),
    ).toString('base64url');
    const response = await fetch(this.#control + '/retire', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'x-stage-request': encoded, 'x-stage-proof': this.#receipt('retire', encoded) },
    });
    if (response.status === 409) return false;
    const retired = response.headers.get('x-stage-version') ?? '';
    if (
      response.status !== 204 ||
      (retired && !isBlobVersion(retired)) ||
      response.headers.get('x-stage-receipt') !== this.#receipt('retired', encoded + ':' + retired)
    )
      throw new BlobStoreError('unavailable');
    return { version: retired || null };
  }
  async #retire(req: IncomingMessage, res: ServerResponse) {
    const encoded = req.headers['x-stage-request'];
    if (
      req.headers.origin ||
      req.headers.cookie ||
      req.headers.authorization ||
      req.headers['transfer-encoding'] ||
      Number(req.headers['content-length'] ?? 0) !== 0 ||
      typeof encoded !== 'string' ||
      encoded.length > 4096
    )
      throw invalid();
    const received = Buffer.from(String(req.headers['x-stage-proof'] ?? ''));
    const expected = Buffer.from(this.#receipt('retire', encoded));
    if (expected.length !== received.length || !timingSafeEqual(expected, received))
      throw invalid();
    const [stageKey, plainLength, cipherSha256, expires, version] = JSON.parse(
      Buffer.from(encoded, 'base64url').toString(),
    ) as [string, number, string, number, string | null, string];
    const ticket = {
      stageKey,
      plainLength,
      cipherSha256,
      ticketExpiresAt: new Date(expires).toISOString(),
    };
    validate(ticket);
    if (expires > Date.now() || this.#writing.has(stageKey)) {
      res.writeHead(409);
      res.end();
      return;
    }
    this.#writing.add(stageKey);
    try {
      await this.#backend.discardInterrupted(stageKey);
      const current = await this.status(ticket);
      if (current !== undefined && version !== null && current !== version) throw invalid();
      const retired = version ?? current;
      if (retired !== undefined) await this.#backend.remove(stageKey, retired);
      if (
        (await this.status(ticket)) !== undefined ||
        (version !== null && (await this.#load(ticket, version)))
      )
        throw new BlobStoreError('integrity');
      res.writeHead(204, {
        'x-stage-version': retired ?? '',
        'x-stage-receipt': this.#receipt('retired', encoded + ':' + (retired ?? '')),
      });
      res.end();
    } finally {
      this.#writing.delete(stageKey);
    }
  }

  readonly handle = (request: IncomingMessage, reply: ServerResponse) => {
    void this.#receive(request, reply).catch(() => {
      if (!reply.headersSent) reply.writeHead(400, { connection: 'close' });
      reply.end();
    });
  };
  async #receive(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('cache-control', 'no-store');
    if (req.method === 'POST' && req.url === '/retire') return this.#retire(req, res);
    const parts = (req.url ?? '').split('/');
    if (
      parts.length !== 7 ||
      parts[0] !== '' ||
      parts[1] !== 'put' ||
      req.headers.origin !== this.#web ||
      req.headers.cookie !== undefined ||
      req.headers.authorization !== undefined
    )
      throw invalid();
    const [, , key, n, hash, expiry, supplied] = parts;
    if (!expiry || !/^\d{13}$/u.test(expiry) || Number(expiry) <= Date.now()) throw invalid();
    const ticket: StageTicket = {
      stageKey: key!,
      plainLength: Number(n),
      cipherSha256: hash!,
      ticketExpiresAt: new Date(Number(expiry)).toISOString(),
    };
    const expected = Buffer.from(this.#path(ticket)),
      actual = Buffer.from(req.url!);
    if (!supplied || expected.length !== actual.length || !timingSafeEqual(expected, actual))
      throw invalid();
    res.setHeader('access-control-allow-origin', this.#web);
    res.setHeader('vary', 'Origin');
    const required = requiredHeaders(ticket.cipherSha256);
    if (req.method === 'OPTIONS') {
      const ask = req.headers['access-control-request-headers'];
      if (
        req.headers['access-control-request-method'] !== 'PUT' ||
        typeof ask !== 'string' ||
        !ask
          .toLowerCase()
          .split(',')
          .every((h) => Object.hasOwn(required, h.trim()))
      )
        throw invalid();
      res.writeHead(204, {
        'access-control-allow-methods': 'PUT',
        'access-control-allow-headers': Object.keys(required).join(', '),
      });
      res.end();
      return;
    }
    const length = ticket.plainLength + TAG;
    if (
      req.method !== 'PUT' ||
      req.headers['content-length'] !== String(length) ||
      req.headers['transfer-encoding'] !== undefined ||
      Object.entries(required).some(([name, value]) => req.headers[name] !== value)
    )
      throw invalid();
    if (this.#writing.size >= 4 || this.#writing.has(ticket.stageKey)) {
      res.writeHead(409, { connection: 'close' });
      res.end();
      return;
    }
    this.#writing.add(ticket.stageKey);
    const timeout = setTimeout(() => req.destroy(), Math.min(30000, Number(expiry) - Date.now()));
    const bytes = Buffer.alloc(length);
    try {
      let offset = 0;
      for await (const chunk of req) {
        if (!Buffer.isBuffer(chunk) || offset + chunk.length > length) throw invalid();
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      if (
        offset !== length ||
        Date.now() >= Number(expiry) ||
        digest(bytes) !== ticket.cipherSha256
      )
        throw invalid();
      const added = await this.#backend.create(ticket.stageKey, bytes);
      res.writeHead(added === undefined ? 412 : 201);
      res.end();
    } finally {
      clearTimeout(timeout);
      this.#writing.delete(ticket.stageKey);
      bytes.fill(0);
    }
  }
}

type Intake = Pick<StageTicket, 'plainLength' | 'cipherSha256'> & {
  householdId: string;
  reportId: string;
  operationId: string;
  documentType: 'child_health_exam' | 'asq3_report';
  mediaType: 'application/pdf' | 'image/jpeg' | 'image/png';
  iv: string;
};

function decodeCanonical(value: string, length: number) {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== length || bytes.toString('base64url') !== value) throw invalid();
  return bytes;
}
const magic = {
  'application/pdf': Buffer.from('%PDF-'),
  'image/jpeg': Buffer.from('ffd8ff', 'hex'),
  'image/png': Buffer.from('89504e470d0a1a0a', 'hex'),
};

export async function prepareReportUpload(
  protector: FieldProtector,
  intake: Intake,
  keyBase64url: string,
  bytes: Uint8Array,
) {
  const { operationId, documentType, mediaType, plainLength, householdId, reportId } = intake;
  if (
    !Object.hasOwn(magic, mediaType) ||
    !Number.isInteger(plainLength) ||
    plainLength < 1 ||
    plainLength > MAX_PLAIN ||
    bytes.byteLength !== plainLength + TAG ||
    digest(bytes) !== intake.cipherSha256
  )
    throw invalid();
  const iv = decodeCanonical(intake.iv, 12),
    key = decodeCanonical(keyBase64url, 32);
  let plain: Buffer | undefined;
  try {
    const gcm = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
    gcm.setAAD(
      Buffer.from(
        JSON.stringify(['report-upload-v1', operationId, documentType, mediaType, plainLength]),
      ),
    );
    gcm.setAuthTag(bytes.subarray(plainLength));
    plain = gcm.update(bytes.subarray(0, plainLength));
    gcm.final();
    if (!plain.subarray(0, magic[mediaType].length).equals(magic[mediaType])) throw invalid();
    const sourceFingerprint = await reportSourceFingerprint(protector, documentType, plain);
    const CHUNK = 512 * 1024;
    const count = Math.ceil(plainLength / CHUNK);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < count; i++) {
      const protectedChunk = await protector.protectString(
        plain.subarray(i * CHUNK, (i + 1) * CHUNK).toString('base64url'),
        reportSourceContext(documentType, householdId, reportId, i),
      );
      chunks.push(protectedChunk);
    }
    return { plannedCiphertext: encodeReportChunks(chunks, plainLength), sourceFingerprint };
  } catch {
    throw invalid();
  } finally {
    key.fill(0);
    plain?.fill(0);
  }
}
