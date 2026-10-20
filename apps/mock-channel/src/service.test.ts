import { createHash } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import type { MockChannelConfig } from './config.js';
import { LocalMockChannelService } from './service.js';

const SEND_TOKEN = 'local_sink_token_0123456789abcdef0123456789';
const OPERATOR_TOKEN = 'local_operator_token_0123456789abcdef012345';
const services: LocalMockChannelService[] = [];

afterEach(async () => {
  await Promise.all(services.splice(0).map(async (service) => service.close()));
});

describe('local mock channel HTTP boundary', { concurrent: false }, () => {
  it('provides only exact-host readiness and protects operator state separately', async () => {
    const runtime = await startService();

    const ready = await call(runtime, {
      method: 'GET',
      path: '/ready',
      authorization: `Bearer ${SEND_TOKEN}`,
    });
    expect(ready.status).toBe(204);
    expect(ready.body).toBe('');
    expect(ready.headers['cache-control']).toBe('no-store');
    expect(ready.headers['content-security-policy']).toContain("default-src 'none'");

    const unauthenticatedReady = await call(runtime, { method: 'GET', path: '/ready' });
    expect(unauthenticatedReady).toMatchObject({
      status: 401,
      body: '{"code":"unauthorized"}',
    });

    const wrongHost = await call(runtime, {
      method: 'GET',
      path: '/ready',
      host: `localhost:${runtime.port}`,
    });
    expect(wrongHost).toMatchObject({ status: 400, body: '{"code":"invalid_host"}' });

    const noToken = await call(runtime, { method: 'GET', path: '/state' });
    expect(noToken).toMatchObject({ status: 401, body: '{"code":"unauthorized"}' });

    const sendTokenCannotOperate = await call(runtime, {
      method: 'GET',
      path: '/state',
      authorization: `Bearer ${SEND_TOKEN}`,
    });
    expect(sendTokenCannotOperate.status).toBe(401);

    const state = await operatorState(runtime);
    expect(state).toEqual({
      schemaVersion: '1',
      deliveryAttempts: 0,
      businessDeliveries: 0,
      idempotencyKeys: 0,
      bodyDigests: [],
    });
  });

  it('retains only digests and counters while enforcing remote idempotency', async () => {
    const runtime = await startService();
    const firstBody = JSON.stringify(outboundRequest('合成消息一'));
    const first = await send(runtime, firstBody);
    expect(first.status).toBe(200);
    expect(JSON.parse(first.body)).toEqual({
      status: 'sent',
      externalMessageId: `mock_local_${sha256('local.durable.delivery:0001').slice(0, 24)}`,
      delivered: true,
    });

    const duplicate = await send(runtime, firstBody);
    expect(duplicate).toEqual(expect.objectContaining({ status: 200, body: first.body }));

    const conflictingBody = JSON.stringify(outboundRequest('不同的合成消息'));
    const conflict = await send(runtime, conflictingBody);
    expect(conflict).toMatchObject({
      status: 409,
      body: '{"code":"idempotency_content_conflict"}',
    });

    const state = await operatorState(runtime);
    expect(state).toEqual({
      schemaVersion: '1',
      deliveryAttempts: 3,
      businessDeliveries: 1,
      idempotencyKeys: 1,
      bodyDigests: [sha256(firstBody)],
    });
    const serializedState = JSON.stringify(state);
    for (const forbidden of [
      '合成消息一',
      '不同的合成消息',
      'synthetic-account',
      'synthetic-user',
      'local.durable.delivery:0001',
      SEND_TOKEN,
      OPERATOR_TOKEN,
    ]) {
      expect(serializedState).not.toContain(forbidden);
    }
  });

  it('rejects malformed, unknown-field, unauthenticated, encoded, and oversized bodies', async () => {
    const runtime = await startService();
    const validBody = JSON.stringify(outboundRequest('合成消息'));

    const unauthenticated = await call(runtime, {
      method: 'POST',
      path: '/send',
      contentType: 'application/json',
      body: validBody,
    });
    expect(unauthenticated.status).toBe(401);

    const wrongContentType = await call(runtime, {
      method: 'POST',
      path: '/send',
      authorization: `Bearer ${SEND_TOKEN}`,
      contentType: 'application/json; charset=utf-8',
      body: validBody,
    });
    expect(wrongContentType.status).toBe(400);

    const encoded = await call(runtime, {
      method: 'POST',
      path: '/send',
      authorization: `Bearer ${SEND_TOKEN}`,
      contentType: 'application/json',
      contentEncoding: 'gzip',
      body: validBody,
    });
    expect(encoded.status).toBe(400);

    const unknownField = await send(
      runtime,
      JSON.stringify({ ...outboundRequest('合成消息'), credential: 'must-not-be-accepted' }),
    );
    expect(unknownField.status).toBe(400);

    const malformed = await send(runtime, '{');
    expect(malformed.status).toBe(400);

    const oversized = await send(runtime, 'x'.repeat(16 * 1024 + 1));
    expect(oversized.status).toBe(413);
    expect(await operatorState(runtime)).toMatchObject({
      deliveryAttempts: 0,
      businessDeliveries: 0,
      idempotencyKeys: 0,
    });
  });

  it('does not record a cancelled streaming request and closes gracefully', async () => {
    const runtime = await startService();
    await cancelPartialSend(runtime);
    expect(await operatorState(runtime)).toMatchObject({
      deliveryAttempts: 0,
      businessDeliveries: 0,
      idempotencyKeys: 0,
    });

    await runtime.service.close();
    expect(runtime.service.stopping).toBe(true);
    await expect(call(runtime, { method: 'GET', path: '/ready' })).rejects.toThrow();
  });

  it('waits for a pending bind before closing so startup cannot outlive shutdown', async () => {
    const port = await availablePort();
    const service = new LocalMockChannelService(
      Object.freeze({
        deployment: 'host',
        listenHost: '127.0.0.1',
        port,
        allowedHosts: Object.freeze([`127.0.0.1:${port}`]),
        sendToken: SEND_TOKEN,
        operatorToken: OPERATOR_TOKEN,
      }),
    );

    const startPromise = service.start();
    const closePromise = service.close();
    await Promise.all([startPromise, closePromise]);

    expect(service.stopping).toBe(true);
    await expect(call({ service, port }, { method: 'GET', path: '/ready' })).rejects.toThrow();
  });
});

type Runtime = Readonly<{ service: LocalMockChannelService; port: number }>;

async function startService(): Promise<Runtime> {
  const port = await availablePort();
  const config: MockChannelConfig = Object.freeze({
    deployment: 'host',
    listenHost: '127.0.0.1',
    port,
    allowedHosts: Object.freeze([`127.0.0.1:${port}`]),
    sendToken: SEND_TOKEN,
    operatorToken: OPERATOR_TOKEN,
  });
  const service = new LocalMockChannelService(config);
  await service.start();
  services.push(service);
  return { service, port };
}

function outboundRequest(text: string): Readonly<Record<string, string>> {
  return {
    outboundMessageId: '018f3f2a-7b1c-7abc-8def-0123456789ab',
    idempotencyKey: 'local.durable.delivery:0001',
    accountId: 'synthetic-account',
    externalUserId: 'synthetic-user',
    kind: 'text',
    text,
  };
}

async function send(runtime: Runtime, body: string): Promise<HttpResponse> {
  return call(runtime, {
    method: 'POST',
    path: '/send',
    authorization: `Bearer ${SEND_TOKEN}`,
    contentType: 'application/json',
    body,
  });
}

async function operatorState(runtime: Runtime): Promise<Record<string, unknown>> {
  const response = await call(runtime, {
    method: 'GET',
    path: '/state',
    authorization: `Bearer ${OPERATOR_TOKEN}`,
  });
  expect(response.status).toBe(200);
  return JSON.parse(response.body) as Record<string, unknown>;
}

type CallOptions = Readonly<{
  method: 'GET' | 'POST';
  path: string;
  host?: string;
  authorization?: string;
  contentType?: string;
  contentEncoding?: string;
  body?: string;
}>;

type HttpResponse = Readonly<{
  status: number;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: string;
}>;

async function call(runtime: Runtime, options: CallOptions): Promise<HttpResponse> {
  return new Promise<HttpResponse>((resolve, reject) => {
    const body = options.body ?? '';
    const clientRequest = request(
      {
        hostname: '127.0.0.1',
        port: runtime.port,
        path: options.path,
        method: options.method,
        headers: {
          host: options.host ?? `127.0.0.1:${runtime.port}`,
          ...(options.authorization === undefined ? {} : { authorization: options.authorization }),
          ...(options.contentType === undefined ? {} : { 'content-type': options.contentType }),
          ...(options.contentEncoding === undefined
            ? {}
            : { 'content-encoding': options.contentEncoding }),
          ...(options.method === 'POST' ? { 'content-length': Buffer.byteLength(body) } : {}),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.once('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    clientRequest.once('error', reject);
    clientRequest.end(body);
  });
}

async function cancelPartialSend(runtime: Runtime): Promise<void> {
  await new Promise<void>((resolve) => {
    const clientRequest = request({
      hostname: '127.0.0.1',
      port: runtime.port,
      path: '/send',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${runtime.port}`,
        authorization: `Bearer ${SEND_TOKEN}`,
        'content-type': 'application/json',
        'transfer-encoding': 'chunked',
      },
    });
    clientRequest.once('error', () => resolve());
    clientRequest.once('close', () => resolve());
    clientRequest.write('{"outboundMessageId":"incomplete');
    setImmediate(() => clientRequest.destroy());
  });
}

async function availablePort(): Promise<number> {
  const probe = createServer();
  await listenOnRandomPort(probe);
  const address = probe.address() as AddressInfo;
  await closeServer(probe);
  return address.port;
}

async function listenOnRandomPort(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
