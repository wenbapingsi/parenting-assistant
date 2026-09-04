import { EventEmitter } from 'node:events';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const nodeHttpsMocks = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock('node:https', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, request: nodeHttpsMocks.request };
});

import {
  askLocalRealTextAlpha,
  LocalRealTextAlphaClientError,
  openLocalRealTextAlphaClient,
} from './real-text-alpha-client.js';

const REQUEST_ID = '018f2b6c-7a00-7000-8000-111111111111';
const PROOF = `palp1.${'A'.repeat(64)}`;
type RequestInput = Readonly<{
  path: string;
  headers: Readonly<Record<string, string>>;
  body: string;
  certificate: Buffer;
}>;
type RequestOutput = Readonly<{
  statusCode: number;
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  body: string;
}>;

describe('local real-text Alpha client', () => {
  beforeEach(() => {
    nodeHttpsMocks.request.mockReset();
  });

  it('exchanges a proof and submits one private turn over the exact browser-shaped boundary', async () => {
    const request = vi
      .fn<(input: RequestInput) => Promise<RequestOutput>>()
      .mockResolvedValueOnce({
        statusCode: 201,
        headers: {
          'set-cookie': [
            '__Host-pa_pilot_session=session; Path=/; HttpOnly; Secure; SameSite=Strict',
          ],
        },
        body: JSON.stringify({
          csrfToken: 'B'.repeat(43),
          expiresAt: '2026-09-03T03:10:00.000Z',
        }),
      })
      .mockResolvedValueOnce({
        statusCode: 201,
        headers: {},
        body: JSON.stringify({
          requestId: REQUEST_ID,
          reply: '先描述你观察到的具体行为，再给孩子一个小选择。',
          replySource: 'provider',
          createdAt: '2026-09-03T03:00:01.000Z',
          replayed: false,
        }),
      });

    const result = await askLocalRealTextAlpha({
      proofFile: '/private/tmp/proofs/husband.proof',
      secretRoot: '/private/tmp/secrets',
      text: '孩子最近总是不愿意收玩具，怎么沟通？',
      testOnlyLoadMaterial: async () => ({ proof: PROOF, certificate: Buffer.from('test-ca') }),
      testOnlyRequest: request,
    });

    expect(result).toEqual({
      requestId: REQUEST_ID,
      reply: '先描述你观察到的具体行为，再给孩子一个小选择。',
      replySource: 'provider',
      createdAt: '2026-09-03T03:00:01.000Z',
      replayed: false,
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[0]).toMatchObject({
      path: '/pilot/v1/auth/sessions',
      headers: {
        host: '127.0.0.1:3444',
        origin: 'https://127.0.0.1:3444',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(JSON.parse(request.mock.calls[0]?.[0].body as string)).toEqual({ proof: PROOF });
    expect(request.mock.calls[1]?.[0]).toMatchObject({
      path: '/pilot/v1/private-turns',
      headers: {
        cookie: '__Host-pa_pilot_session=session',
        'x-csrf-token': 'B'.repeat(43),
      },
    });
    expect(request.mock.calls[1]?.[0].headers['idempotency-key']).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(JSON.parse(request.mock.calls[1]?.[0].body as string)).toEqual({
      text: '孩子最近总是不愿意收玩具，怎么沟通？',
    });
  });

  it('accepts a fixed provider failure code only on a newly generated fallback', async () => {
    const request = vi
      .fn<(input: RequestInput) => Promise<RequestOutput>>()
      .mockResolvedValueOnce({
        statusCode: 201,
        headers: {
          'set-cookie': [
            '__Host-pa_pilot_session=session; Path=/; HttpOnly; Secure; SameSite=Strict',
          ],
        },
        body: JSON.stringify({
          csrfToken: 'B'.repeat(43),
          expiresAt: '2026-09-03T03:10:00.000Z',
        }),
      })
      .mockResolvedValueOnce({
        statusCode: 201,
        headers: {},
        body: JSON.stringify({
          requestId: REQUEST_ID,
          reply: '当前智能回答暂时不可用。',
          replySource: 'provider_fallback',
          providerFailureCode: 'provider_response_invalid',
          createdAt: '2026-09-03T03:00:01.000Z',
          replayed: false,
        }),
      });

    await expect(
      askLocalRealTextAlpha({
        proofFile: '/private/tmp/proofs/husband.proof',
        secretRoot: '/private/tmp/secrets',
        text: '测试结构化回复',
        testOnlyLoadMaterial: async () => ({ proof: PROOF, certificate: Buffer.from('test-ca') }),
        testOnlyRequest: request,
      }),
    ).resolves.toMatchObject({
      replySource: 'provider_fallback',
      providerFailureCode: 'provider_response_invalid',
    });
  });

  it.each([
    { name: 'empty text', text: '' },
    { name: 'whitespace-only text', text: ' \t ' },
    { name: 'oversized body', text: '孩'.repeat(6_000) },
  ])('fails locally for $name before consuming the proof', async ({ text }) => {
    const load = vi.fn();
    await expect(
      askLocalRealTextAlpha({
        proofFile: '/private/tmp/proofs/husband.proof',
        secretRoot: '/private/tmp/secrets',
        text,
        testOnlyLoadMaterial: load,
      }),
    ).rejects.toEqual(new LocalRealTextAlphaClientError());
    expect(load).not.toHaveBeenCalled();
  });

  it('returns one fixed error when authentication fails', async () => {
    await expect(
      askLocalRealTextAlpha({
        proofFile: '/private/tmp/proofs/husband.proof',
        secretRoot: '/private/tmp/secrets',
        text: '测试',
        testOnlyLoadMaterial: async () => ({ proof: PROOF, certificate: Buffer.from('test-ca') }),
        testOnlyRequest: async () => ({
          statusCode: 401,
          headers: {},
          body: '{"code":"unauthenticated"}',
        }),
      }),
    ).rejects.toEqual(new LocalRealTextAlphaClientError());
  });

  it('consumes one proof for multiple turns and makes close idempotently revoke the client', async () => {
    const certificate = Buffer.from('test-ca');
    const load = vi.fn(async () => ({ proof: PROOF, certificate }));
    const request = vi
      .fn<(input: RequestInput) => Promise<RequestOutput>>()
      .mockResolvedValueOnce({
        statusCode: 201,
        headers: {
          'set-cookie': [
            '__Host-pa_pilot_session=session; Path=/; HttpOnly; Secure; SameSite=Strict',
          ],
        },
        body: JSON.stringify({
          csrfToken: 'B'.repeat(43),
          expiresAt: '2026-09-03T03:10:00.000Z',
        }),
      })
      .mockResolvedValueOnce({
        statusCode: 201,
        headers: {},
        body: JSON.stringify({
          requestId: REQUEST_ID,
          reply: '第一轮回答',
          replySource: 'provider',
          createdAt: '2026-09-03T03:00:01.000Z',
          replayed: false,
        }),
      })
      .mockResolvedValueOnce({
        statusCode: 201,
        headers: {},
        body: JSON.stringify({
          requestId: '018f2b6c-7a00-7000-8000-222222222222',
          reply: '第二轮回答',
          replySource: 'local_policy',
          createdAt: '2026-09-03T03:00:02.000Z',
          replayed: false,
        }),
      });

    const client = await openLocalRealTextAlphaClient({
      proofFile: '/private/tmp/proofs/husband.proof',
      secretRoot: '/private/tmp/secrets',
      testOnlyLoadMaterial: load,
      testOnlyRequest: request,
    });
    const first = await client.ask('第一轮问题');
    const second = await client.ask('第二轮问题');

    expect(first.reply).toBe('第一轮回答');
    expect(second.reply).toBe('第二轮回答');
    expect(load).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(3);
    expect(
      request.mock.calls.filter(([call]) => call.path === '/pilot/v1/auth/sessions'),
    ).toHaveLength(1);
    expect(request.mock.calls[1]?.[0].headers).toMatchObject({
      cookie: '__Host-pa_pilot_session=session',
      'x-csrf-token': 'B'.repeat(43),
    });
    expect(request.mock.calls[2]?.[0].headers).toMatchObject({
      cookie: '__Host-pa_pilot_session=session',
      'x-csrf-token': 'B'.repeat(43),
    });
    expect(request.mock.calls[1]?.[0].headers['idempotency-key']).not.toBe(
      request.mock.calls[2]?.[0].headers['idempotency-key'],
    );

    client.close();
    client.close();
    expect(certificate.every((byte) => byte === 0)).toBe(true);
    await expect(client.ask('关闭后不应继续请求')).rejects.toEqual(
      new LocalRealTextAlphaClientError(),
    );
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('uses isolated verified TLS requests and clears submitted body buffers', async () => {
    const wire = installNodeHttpsHarness([
      {
        statusCode: 201,
        headers: {
          'set-cookie': [
            '__Host-pa_pilot_session=session; Path=/; HttpOnly; Secure; SameSite=Strict',
          ],
        },
        body: JSON.stringify({
          csrfToken: 'B'.repeat(43),
          expiresAt: '2026-09-03T03:10:00.000Z',
        }),
      },
      {
        statusCode: 201,
        headers: {},
        body: JSON.stringify({
          requestId: REQUEST_ID,
          reply: '本地 TLS 调用成功。',
          replySource: 'provider',
          createdAt: '2026-09-03T03:00:01.000Z',
          replayed: false,
        }),
      },
    ]);

    await expect(
      askLocalRealTextAlpha({
        proofFile: '/private/tmp/proofs/husband.proof',
        secretRoot: '/private/tmp/secrets',
        text: '验证真实 HTTPS 请求',
        testOnlyLoadMaterial: async () => ({
          proof: PROOF,
          certificate: Buffer.from('self-signed-test-certificate'),
        }),
      }),
    ).resolves.toMatchObject({ reply: '本地 TLS 调用成功。' });

    expect(wire.options).toHaveLength(2);
    for (const options of wire.options) {
      expect(options).toMatchObject({
        hostname: '127.0.0.1',
        port: 3444,
        method: 'POST',
        rejectUnauthorized: true,
        minVersion: 'TLSv1.3',
        maxVersion: 'TLSv1.3',
        agent: false,
        timeout: 35_000,
      });
    }
    expect(wire.certificateSnapshots).toEqual([
      'self-signed-test-certificate',
      'self-signed-test-certificate',
    ]);
    expect(wire.bodyBuffers).toHaveLength(2);
    expect(wire.bodyBuffers.every((body) => body.every((byte) => byte === 0))).toBe(true);
  });

  it('aborts an oversized response instead of retaining or parsing it', async () => {
    const wire = installNodeHttpsHarness([
      {
        statusCode: 201,
        headers: {
          'set-cookie': [
            '__Host-pa_pilot_session=session; Path=/; HttpOnly; Secure; SameSite=Strict',
          ],
        },
        body: JSON.stringify({
          csrfToken: 'B'.repeat(43),
          expiresAt: '2026-09-03T03:10:00.000Z',
        }),
      },
      { statusCode: 201, headers: {}, body: 'x'.repeat(64 * 1_024 + 1) },
    ]);

    await expect(
      askLocalRealTextAlpha({
        proofFile: '/private/tmp/proofs/husband.proof',
        secretRoot: '/private/tmp/secrets',
        text: '验证响应上限',
        testOnlyLoadMaterial: async () => ({ proof: PROOF, certificate: Buffer.from('test-ca') }),
      }),
    ).rejects.toEqual(new LocalRealTextAlphaClientError());

    expect(wire.destroyedResponses).toBe(1);
    expect(wire.bodyBuffers.every((body) => body.every((byte) => byte === 0))).toBe(true);
  });
});

function installNodeHttpsHarness(outputs: readonly RequestOutput[]) {
  const options: Array<Record<string, unknown>> = [];
  const certificateSnapshots: string[] = [];
  const bodyBuffers: Buffer[] = [];
  let destroyedResponses = 0;
  nodeHttpsMocks.request.mockReset().mockImplementation((rawOptions, rawCallback) => {
    const requestOptions = rawOptions as Record<string, unknown>;
    const callback = rawCallback as (response: FakeResponse) => void;
    const output = outputs[options.length];
    if (output === undefined) throw new Error('Unexpected HTTPS request');
    options.push(requestOptions);
    const certificate = requestOptions['ca'];
    certificateSnapshots.push(Buffer.isBuffer(certificate) ? certificate.toString('utf8') : '');

    const request = new EventEmitter() as FakeRequest;
    request.destroy = (error?: Error) => {
      if (error !== undefined) queueMicrotask(() => request.emit('error', error));
      return request;
    };
    request.end = (body?: Buffer) => {
      if (!Buffer.isBuffer(body)) throw new Error('Expected one request body buffer');
      bodyBuffers.push(body);
      request.emit('finish');
      queueMicrotask(() => {
        const response = new EventEmitter() as FakeResponse;
        response.statusCode = output.statusCode;
        response.headers = output.headers;
        response.destroy = () => {
          destroyedResponses += 1;
          queueMicrotask(() => response.emit('close'));
          return response;
        };
        callback(response);
        response.emit('data', Buffer.from(output.body, 'utf8'));
        if (output.body.length <= 64 * 1_024) {
          response.emit('end');
          response.emit('close');
        }
      });
    };
    return request;
  });
  return {
    bodyBuffers,
    certificateSnapshots,
    get destroyedResponses() {
      return destroyedResponses;
    },
    options,
  };
}

type FakeRequest = EventEmitter & {
  destroy(error?: Error): FakeRequest;
  end(body?: Buffer): void;
};

type FakeResponse = EventEmitter & {
  statusCode: number;
  headers: RequestOutput['headers'];
  destroy(): FakeResponse;
};
