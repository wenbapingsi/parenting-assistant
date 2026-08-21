import { describe, expect, it, vi } from 'vitest';

import {
  LoopbackSyntheticChannelTransport,
  validatedSinkEndpoint,
} from './persistent-synthetic-transport.js';

const TOKEN = 'synthetic_sink_token_1234567890_abcd';
const REQUEST = {
  outboundMessageId: '018f2b6c-7a00-7000-8000-000000000010',
  idempotencyKey: 'synthetic-idempotency-key',
  accountId: 'synthetic-account',
  externalUserId: 'synthetic-user',
  kind: 'text' as const,
  text: '合成消息',
};

describe('loopback persistent synthetic channel transport', () => {
  it('accepts only an exact loopback send endpoint', () => {
    expect(validatedSinkEndpoint('http://127.0.0.1:3213/send')).toBe('http://127.0.0.1:3213/send');
    for (const endpoint of [
      'https://127.0.0.1:3213/send',
      'http://localhost:3213/send',
      'http://127.0.0.1:3213/other',
      'http://user:pass@127.0.0.1:3213/send',
      'http://127.0.0.1:3213/send?target=elsewhere',
      'http://127.0.0.1/send',
    ]) {
      expect(() => validatedSinkEndpoint(endpoint)).toThrow(
        'Persistent synthetic sink endpoint is invalid',
      );
    }
  });

  it('accepts the one exact compose service only when explicitly selected', async () => {
    expect(validatedSinkEndpoint('http://mock-channel:3213/send', 'mock-channel')).toBe(
      'http://mock-channel:3213/send',
    );
    expect(() => validatedSinkEndpoint('http://mock-channel:3213/send')).toThrow();
    expect(() => validatedSinkEndpoint('http://other:3213/send', 'mock-channel')).toThrow();

    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      expect(input).toBe('http://mock-channel:3213/ready');
      return new Response(null, { status: 204 });
    });
    const transport = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://mock-channel:3213/send',
      token: TOKEN,
      allowedHostname: 'mock-channel',
      readinessPath: '/ready',
      fetchImplementation,
    });

    await expect(transport.readiness(new AbortController().signal)).resolves.toBe(true);
  });

  it('runtime-validates the hostname and readiness path instead of trusting TypeScript literals', () => {
    expect(() =>
      validatedSinkEndpoint('http://evil.example:3213/send', 'evil.example' as '127.0.0.1'),
    ).toThrow('Persistent synthetic sink endpoint is invalid');
    expect(
      () =>
        new LoopbackSyntheticChannelTransport({
          endpoint: 'http://127.0.0.1:3213/send',
          token: TOKEN,
          readinessPath: '//evil.example/ready' as '/ready',
        }),
    ).toThrow('Persistent synthetic sink endpoint is invalid');
  });

  it('sends the canonical request with the private synthetic capability', async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async (_input, init) => {
      expect(init?.redirect).toBe('error');
      expect(init?.headers).toMatchObject({
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
      });
      if (typeof init?.body !== 'string') throw new Error('Expected a string request body');
      expect(JSON.parse(init.body)).toEqual(REQUEST);
      return new Response(
        JSON.stringify({
          status: 'sent',
          externalMessageId: 'synthetic-remote-message',
          delivered: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const transport = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://127.0.0.1:3213/send',
      token: TOKEN,
      fetchImplementation,
    });

    await expect(
      transport.send(REQUEST, { signal: new AbortController().signal }),
    ).resolves.toEqual({
      status: 'sent',
      externalMessageId: 'synthetic-remote-message',
      delivered: true,
    });
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });

  it('probes only the matching loopback sink health endpoint', async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async (input, init) => {
      if (typeof input !== 'string') throw new Error('Expected a string request URL');
      expect(input).toBe('http://127.0.0.1:3213/health');
      expect(init?.method).toBe('GET');
      expect(init?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` });
      return new Response(null, { status: 204 });
    });
    const transport = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://127.0.0.1:3213/send',
      token: TOKEN,
      fetchImplementation,
    });

    await expect(transport.readiness(new AbortController().signal)).resolves.toBe(true);
  });

  it('cancels rejected response bodies instead of retaining loopback connections', async () => {
    let healthCancelled = false;
    let sendCancelled = false;
    const health = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://127.0.0.1:3213/send',
      token: TOKEN,
      fetchImplementation: async () =>
        new Response(
          new ReadableStream({
            cancel() {
              healthCancelled = true;
            },
          }),
          { status: 503 },
        ),
    });
    const send = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://127.0.0.1:3213/send',
      token: TOKEN,
      fetchImplementation: async () =>
        new Response(
          new ReadableStream({
            cancel() {
              sendCancelled = true;
            },
          }),
          { status: 413 },
        ),
    });

    await expect(health.readiness(new AbortController().signal)).resolves.toBe(false);
    await expect(send.send(REQUEST, { signal: new AbortController().signal })).rejects.toThrow(
      'PERSISTENT_SYNTHETIC_SINK_UNAVAILABLE',
    );
    expect(healthCancelled).toBe(true);
    expect(sendCancelled).toBe(true);
  });

  it('maps invalid, oversized, and aborted sink outcomes to one safe failure', async () => {
    const invalid = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://127.0.0.1:3213/send',
      token: TOKEN,
      fetchImplementation: async () => new Response('{"status":"unknown"}', { status: 200 }),
    });
    const oversized = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://127.0.0.1:3213/send',
      token: TOKEN,
      fetchImplementation: async () =>
        new Response('x', { status: 200, headers: { 'content-length': '99999999' } }),
    });
    const oversizedChunked = new LoopbackSyntheticChannelTransport({
      endpoint: 'http://127.0.0.1:3213/send',
      token: TOKEN,
      fetchImplementation: async () => new Response('x'.repeat(16 * 1024 + 1), { status: 200 }),
    });
    const aborted = new AbortController();
    aborted.abort();

    await expect(invalid.send(REQUEST, { signal: new AbortController().signal })).rejects.toThrow(
      'PERSISTENT_SYNTHETIC_SINK_UNAVAILABLE',
    );
    await expect(oversized.send(REQUEST, { signal: new AbortController().signal })).rejects.toThrow(
      'PERSISTENT_SYNTHETIC_SINK_UNAVAILABLE',
    );
    await expect(
      oversizedChunked.send(REQUEST, { signal: new AbortController().signal }),
    ).rejects.toThrow('PERSISTENT_SYNTHETIC_SINK_UNAVAILABLE');
    await expect(abortedTransport().send(REQUEST, { signal: aborted.signal })).rejects.toThrow(
      'PERSISTENT_SYNTHETIC_SINK_UNAVAILABLE',
    );
  });
});

function abortedTransport(): LoopbackSyntheticChannelTransport {
  return new LoopbackSyntheticChannelTransport({
    endpoint: 'http://127.0.0.1:3213/send',
    token: TOKEN,
    fetchImplementation: async () => new Response('{}', { status: 200 }),
  });
}
