import { Buffer } from 'node:buffer';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { OutboundSendRequestSchema } from '@parenting-assistant/contracts';

import type { MockChannelConfig } from './config.js';

const MAX_BODY_BYTES = 16 * 1024;
const SHUTDOWN_GRACE_MS = 5_000;

type LedgerEntry = {
  readonly bodyDigest: string;
  attempts: number;
};

type BodyReadResult =
  | Readonly<{ status: 'ok'; bytes: Buffer }>
  | Readonly<{ status: 'invalid' }>
  | Readonly<{ status: 'too_large' }>
  | Readonly<{ status: 'cancelled' }>;

export type MockChannelState = Readonly<{
  schemaVersion: '1';
  deliveryAttempts: number;
  businessDeliveries: number;
  idempotencyKeys: number;
  bodyDigests: readonly string[];
}>;

export class LocalMockChannelService {
  readonly #config: MockChannelConfig;
  readonly #ledger = new Map<string, LedgerEntry>();
  readonly #server: Server;
  #businessDeliveries = 0;
  #stopping = false;
  #startPromise: Promise<void> | undefined;
  #closePromise: Promise<void> | undefined;

  constructor(config: MockChannelConfig) {
    this.#config = config;
    this.#server = createServer((request, response) => {
      void this.#handle(request, response).catch(() => response.destroy());
    });
    this.#server.requestTimeout = 5_000;
    this.#server.headersTimeout = 5_000;
    this.#server.keepAliveTimeout = 2_000;
    this.#server.maxRequestsPerSocket = 100;
    this.#server.on('clientError', (_error, socket) => socket.destroy());
  }

  get stopping(): boolean {
    return this.#stopping;
  }

  start(): Promise<void> {
    if (this.#stopping || this.#server.listening || this.#startPromise !== undefined) {
      throw new Error('LOCAL_MOCK_CHANNEL_START_INVALID');
    }
    this.#startPromise = new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error);
      this.#server.once('error', onError);
      this.#server.listen(this.#config.port, this.#config.listenHost, () => {
        this.#server.off('error', onError);
        resolve();
      });
    });
    return this.#startPromise;
  }

  close(): Promise<void> {
    if (this.#closePromise !== undefined) return this.#closePromise;
    this.#stopping = true;
    this.#closePromise = this.#closeAfterPendingStart();
    return this.#closePromise;
  }

  async #closeAfterPendingStart(): Promise<void> {
    try {
      await this.#startPromise;
    } catch {
      // A failed bind owns no listener. The original start promise retains the bind error.
    }
    if (!this.#server.listening) return;
    await new Promise<void>((resolve, reject) => {
      if (!this.#server.listening) {
        resolve();
        return;
      }
      const forceClose = setTimeout(() => this.#server.closeAllConnections(), SHUTDOWN_GRACE_MS);
      forceClose.unref();
      this.#server.close((error) => {
        clearTimeout(forceClose);
        if (error === undefined) resolve();
        else reject(error);
      });
      this.#server.closeIdleConnections();
    });
  }

  snapshot(): MockChannelState {
    let deliveryAttempts = 0;
    const bodyDigests: string[] = [];
    for (const entry of this.#ledger.values()) {
      deliveryAttempts += entry.attempts;
      bodyDigests.push(entry.bodyDigest);
    }
    bodyDigests.sort();
    return Object.freeze({
      schemaVersion: '1',
      deliveryAttempts,
      businessDeliveries: this.#businessDeliveries,
      idempotencyKeys: this.#ledger.size,
      bodyDigests: Object.freeze(bodyDigests),
    });
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    setSecurityHeaders(response);
    if (!this.#validHost(request)) {
      respondJson(response, 400, { code: 'invalid_host' });
      return;
    }

    if (request.method === 'GET' && request.url === '/ready') {
      if (!authorized(request, this.#config.sendToken)) {
        respondJson(response, 401, { code: 'unauthorized' });
        return;
      }
      response.statusCode = this.#stopping ? 503 : 204;
      response.end();
      return;
    }

    if (request.method === 'GET' && request.url === '/state') {
      if (!authorized(request, this.#config.operatorToken)) {
        respondJson(response, 401, { code: 'unauthorized' });
        return;
      }
      respondJson(response, 200, this.snapshot());
      return;
    }

    if (request.method === 'POST' && request.url === '/send') {
      if (this.#stopping) {
        respondJson(response, 503, { code: 'stopping' });
        return;
      }
      if (!authorized(request, this.#config.sendToken)) {
        rejectUnreadBody(request, response, 401, { code: 'unauthorized' });
        return;
      }
      const body = await readBoundedBody(request);
      if (body.status === 'cancelled') return;
      if (body.status === 'too_large') {
        rejectUnreadBody(request, response, 413, { code: 'payload_too_large' });
        return;
      }
      if (body.status === 'invalid') {
        rejectUnreadBody(request, response, 400, { code: 'invalid_request' });
        return;
      }

      const parsed = parseOutboundRequest(body.bytes);
      if (parsed === undefined) {
        respondJson(response, 400, { code: 'invalid_request' });
        return;
      }
      const idempotencyDigest = digest(parsed.idempotencyKey);
      const bodyDigest = digest(body.bytes);
      const previous = this.#ledger.get(idempotencyDigest);
      if (previous !== undefined) {
        previous.attempts += 1;
        if (previous.bodyDigest !== bodyDigest) {
          respondJson(response, 409, { code: 'idempotency_content_conflict' });
          return;
        }
      } else {
        this.#ledger.set(idempotencyDigest, { bodyDigest, attempts: 1 });
        this.#businessDeliveries += 1;
      }

      respondJson(response, 200, {
        status: 'sent',
        externalMessageId: `mock_local_${idempotencyDigest.slice(0, 24)}`,
        delivered: true,
      });
      return;
    }

    respondJson(response, 404, { code: 'not_found' });
  }

  #validHost(request: IncomingMessage): boolean {
    const hosts = rawHeaderValues(request, 'host');
    return hosts.length === 1 && this.#config.allowedHosts.includes(hosts[0] ?? '');
  }
}

function parseOutboundRequest(bytes: Buffer): Readonly<{ idempotencyKey: string }> | undefined {
  try {
    const parsed = OutboundSendRequestSchema.safeParse(
      JSON.parse(bytes.toString('utf8')) as unknown,
    );
    if (!parsed.success || parsed.data.kind !== 'text' || parsed.data.text === undefined) {
      return undefined;
    }
    return Object.freeze({ idempotencyKey: parsed.data.idempotencyKey });
  } catch {
    return undefined;
  }
}

async function readBoundedBody(request: IncomingMessage): Promise<BodyReadResult> {
  const contentTypes = rawHeaderValues(request, 'content-type');
  if (contentTypes.length !== 1 || contentTypes[0] !== 'application/json') {
    return { status: 'invalid' };
  }
  const contentEncodings = rawHeaderValues(request, 'content-encoding');
  if (
    contentEncodings.length > 1 ||
    (contentEncodings.length === 1 && contentEncodings[0] !== 'identity')
  ) {
    return { status: 'invalid' };
  }
  const declaredLengths = rawHeaderValues(request, 'content-length');
  if (declaredLengths.length > 1) return { status: 'invalid' };
  const declaredLength = declaredLengths[0];
  if (declaredLength !== undefined) {
    if (!/^\d{1,8}$/u.test(declaredLength)) return { status: 'invalid' };
    if (Number(declaredLength) > MAX_BODY_BYTES) return { status: 'too_large' };
  }

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of request) {
      const value: unknown = chunk;
      if (typeof value !== 'string' && !(value instanceof Uint8Array)) {
        return { status: 'invalid' };
      }
      const bytes = Buffer.from(value);
      total += bytes.byteLength;
      if (total > MAX_BODY_BYTES) return { status: 'too_large' };
      chunks.push(bytes);
    }
    if (!request.complete) return { status: 'cancelled' };
    return { status: 'ok', bytes: Buffer.concat(chunks, total) };
  } catch {
    return { status: 'cancelled' };
  }
}

function authorized(request: IncomingMessage, expectedToken: string): boolean {
  const values = rawHeaderValues(request, 'authorization');
  const supplied = values.length === 1 ? values[0] : undefined;
  const expected = Buffer.from(`Bearer ${expectedToken}`, 'utf8');
  const suppliedBytes = Buffer.from(supplied ?? '', 'utf8');
  const candidate =
    suppliedBytes.byteLength === expected.byteLength
      ? suppliedBytes
      : Buffer.alloc(expected.length);
  return timingSafeEqual(expected, candidate) && suppliedBytes.byteLength === candidate.byteLength;
}

function rawHeaderValues(request: IncomingMessage, name: string): readonly string[] {
  const values: string[] = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index]?.toLowerCase() === name) {
      const value = request.rawHeaders[index + 1];
      if (value !== undefined) values.push(value);
    }
  }
  return values;
}

function digest(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function rejectUnreadBody(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  body: Readonly<Record<string, string>>,
): void {
  response.setHeader('connection', 'close');
  response.once('finish', () => request.destroy());
  request.resume();
  respondJson(response, status, body);
}

function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  response.setHeader('referrer-policy', 'no-referrer');
  response.setHeader('x-content-type-options', 'nosniff');
}

function respondJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(body));
}
