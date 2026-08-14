import { describe, expect, it } from 'vitest';

import { StandardInboundEventSchema, type RawInboundRequest } from '../src/contracts.js';
import { ChannelError } from '../src/errors.js';
import {
  createMockWebhookSignature,
  InMemoryMockTransport,
  MOCK_SIGNATURE_HEADERS,
  MockChannelAdapter,
} from '../src/mock-adapter.js';
import {
  assertChannelAdapterAllowed,
  assertChannelAdapterRouteAllowed,
} from '../src/runtime-policy.js';

const SECRET = 'test-only-secret-at-least-16-bytes';
const NOW = new Date('2026-08-14T02:00:00.000Z');
const NOW_SECONDS = Math.floor(NOW.valueOf() / 1_000);

describe('MockChannelAdapter', () => {
  it('authenticates and normalizes a standard text event while retaining exact text', async () => {
    const adapter = new MockChannelAdapter({
      secret: SECRET,
      accountId: 'family-test-account',
      now: () => NOW,
    });
    const text = '  cafe\u0301\r\n宝宝  ';
    const request = signedRequest({ text });

    const event = await adapter.verifyAndNormalizeInbound(request);

    expect(event).toMatchObject({
      schemaVersion: '1',
      channel: 'mock-wechat',
      adapterId: 'mock-wechat',
      accountId: 'family-test-account',
      externalEventId: 'evt-001',
      externalUserId: 'member-001',
      receivedAt: NOW.toISOString(),
      kind: 'text',
      authenticatedMetadata: { signatureAlgorithm: 'hmac-sha256' },
    });
    expect(event.kind).toBe('text');
    if (event.kind !== 'text') {
      throw new Error('Expected a text event');
    }
    expect(event.text).toBe(text);
    expect(event.normalizedText).toBe('café\n宝宝');
    expect(StandardInboundEventSchema.parse(event)).toEqual(event);
  });

  it('rejects an invalid signature before creating an event', async () => {
    const adapter = new MockChannelAdapter({ secret: SECRET, now: () => NOW });
    const valid = signedRequest();
    const invalid: RawInboundRequest = {
      ...valid,
      headers: {
        ...valid.headers,
        [MOCK_SIGNATURE_HEADERS.signature]: '0'.repeat(64),
      },
    };

    await expect(adapter.verifyAndNormalizeInbound(invalid)).rejects.toMatchObject({
      code: 'INVALID_SIGNATURE',
    });
  });

  it.each([
    ['expired', NOW_SECONDS - 301],
    ['too far in the future', NOW_SECONDS + 301],
  ])('rejects a signed callback that is %s', async (_label, timestamp) => {
    const adapter = new MockChannelAdapter({
      secret: SECRET,
      now: () => NOW,
      replayWindowSeconds: 300,
    });

    await expect(
      adapter.verifyAndNormalizeInbound(signedRequest({ timestamp })),
    ).rejects.toMatchObject({ code: 'REPLAY_WINDOW_EXCEEDED' });
  });

  it.each([
    ['past', NOW_SECONDS - 300],
    ['future', NOW_SECONDS + 300],
  ])(
    'accepts a signed callback exactly at the %s replay-window boundary',
    async (_label, timestamp) => {
      const adapter = new MockChannelAdapter({
        secret: SECRET,
        now: () => NOW,
        replayWindowSeconds: 300,
      });

      await expect(
        adapter.verifyAndNormalizeInbound(signedRequest({ timestamp })),
      ).resolves.toMatchObject({ externalEventId: 'evt-001' });
    },
  );

  it('rejects text or identity fields that exceed the downstream contract before persistence', async () => {
    const adapter = new MockChannelAdapter({ secret: SECRET, now: () => NOW });

    await expect(
      adapter.verifyAndNormalizeInbound(signedRequest({ text: 'a'.repeat(100_001) })),
    ).rejects.toMatchObject({ code: 'INVALID_INBOUND_PAYLOAD' });
    await expect(
      adapter.verifyAndNormalizeInbound(signedRequest({ eventId: 'e'.repeat(257) })),
    ).rejects.toMatchObject({ code: 'INVALID_INBOUND_PAYLOAD' });
  });

  it('rejects unknown fields and non-canonical IDs without echoing authenticated text', async () => {
    const adapter = new MockChannelAdapter({ secret: SECRET, now: () => NOW });
    const sensitiveText = '不得进入错误或日志的合成原文';
    const unknownFieldBody = JSON.stringify({
      ...mockTextBody({ text: sensitiveText }),
      injected_role: 'administrator',
    });
    const whitespaceIdBody = JSON.stringify({
      ...mockTextBody({ text: sensitiveText }),
      event_id: ' evt-001 ',
    });

    for (const body of [unknownFieldBody, whitespaceIdBody]) {
      const error = await captureAsyncChannelError(() =>
        adapter.verifyAndNormalizeInbound(signedRawRequest(body)),
      );
      expect(error.code).toBe('INVALID_INBOUND_PAYLOAD');
      expect(error.message).not.toContain(sensitiveText);
      expect(JSON.stringify(error)).not.toContain(sensitiveText);
    }
  });

  it('rejects oversized and malformed UTF-8 bodies before exposing content', async () => {
    const adapter = new MockChannelAdapter({
      secret: SECRET,
      now: () => NOW,
      maxPayloadBytes: 128,
    });
    const sensitiveText = '不得进入错误或队列的超长原文';
    const oversized = JSON.stringify(mockTextBody({ text: sensitiveText.repeat(20) }));
    const malformedUtf8 = new Uint8Array([0x7b, 0x22, 0x78, 0x22, 0x3a, 0xff, 0x7d]);

    for (const rawBody of [oversized, malformedUtf8]) {
      const error = await captureAsyncChannelError(() =>
        adapter.verifyAndNormalizeInbound(signedRawRequest(rawBody)),
      );
      expect(error.code).toBe('INVALID_INBOUND_PAYLOAD');
      expect(error.message).not.toContain(sensitiveText);
      expect(JSON.stringify(error)).not.toContain(sensitiveText);
    }
  });

  it('does not enter the transport when the required send signal is already aborted', async () => {
    const transport = new InMemoryMockTransport();
    const adapter = new MockChannelAdapter({ secret: SECRET, transport });
    const controller = new AbortController();
    controller.abort();

    await expect(
      adapter.send(
        {
          outboundMessageId: 'outmsg_0123456789abcdef0123456789abcdef',
          idempotencyKey: 'channel.reply.v1.0123456789abcdef',
          accountId: 'family-test-account',
          externalUserId: 'member-001',
          kind: 'text',
          text: '合成回复',
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ code: 'CHANNEL_SEND_ABORTED' });
    expect(transport.getAttemptCount('channel.reply.v1.0123456789abcdef')).toBe(0);
  });
});

describe('production adapter policy', () => {
  it('always rejects mock adapters in production', () => {
    const mock = new MockChannelAdapter({ secret: SECRET });

    const error = captureChannelError(() => assertChannelAdapterAllowed(mock, 'production'));
    expect(error.code).toBe('MOCK_ADAPTER_FORBIDDEN');
  });

  it('rejects an unverified production adapter', () => {
    const error = captureChannelError(() =>
      assertChannelAdapterAllowed(
        {
          id: 'official-wechat',
          deployment: { kind: 'production', verification: { status: 'unverified' } },
        },
        'production',
      ),
    );
    expect(error.code).toBe('UNVERIFIED_PRODUCTION_ADAPTER');
  });

  it('allows only a production adapter with dated verification evidence', () => {
    expect(() =>
      assertChannelAdapterAllowed(
        {
          id: 'official-wechat',
          deployment: {
            kind: 'production',
            verification: {
              status: 'verified',
              verificationId: 'adr-wechat-001',
              verifiedAt: '2026-08-14T01:00:00.000Z',
            },
          },
        },
        'production',
      ),
    ).not.toThrow();
  });

  it('binds delivery to the persisted adapter route and declared capability', () => {
    const mock = new MockChannelAdapter({ secret: SECRET });

    expect(() =>
      assertChannelAdapterRouteAllowed(mock, {
        adapterId: mock.id,
        channel: mock.channel,
        kind: 'text',
        environment: 'test',
        requireIdempotentSend: true,
      }),
    ).not.toThrow();
    const routeMismatch = captureChannelError(() =>
      assertChannelAdapterRouteAllowed(mock, {
        adapterId: 'another-adapter',
        channel: mock.channel,
        kind: 'text',
        environment: 'test',
      }),
    );
    expect(routeMismatch.code).toBe('CHANNEL_ADAPTER_ROUTE_MISMATCH');
    const unsupported = captureChannelError(() =>
      assertChannelAdapterRouteAllowed(mock, {
        adapterId: mock.id,
        channel: mock.channel,
        kind: 'voice',
        environment: 'test',
      }),
    );
    expect(unsupported.code).toBe('CHANNEL_CAPABILITY_UNSUPPORTED');
  });
});

function captureChannelError(action: () => unknown): ChannelError {
  try {
    action();
  } catch (error: unknown) {
    if (error instanceof ChannelError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected ChannelError');
}

async function captureAsyncChannelError(action: () => Promise<unknown>): Promise<ChannelError> {
  try {
    await action();
  } catch (error: unknown) {
    if (error instanceof ChannelError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected ChannelError');
}

interface SignedRequestOptions {
  readonly eventId?: string;
  readonly text?: string;
  readonly timestamp?: number;
}

function signedRequest(options: SignedRequestOptions = {}): RawInboundRequest {
  return signedRawRequest(JSON.stringify(mockTextBody(options)), options.timestamp);
}

function mockTextBody(options: SignedRequestOptions = {}) {
  return {
    event_id: options.eventId ?? 'evt-001',
    account_id: 'family-test-account',
    user_id: 'member-001',
    type: 'text',
    text: options.text ?? '宝宝今天睡得很好',
    sent_at: '2026-08-14T01:59:58.000Z',
  };
}

function signedRawRequest(
  rawBody: string | Uint8Array,
  timestampValue: number = NOW_SECONDS,
): RawInboundRequest {
  const timestamp = String(timestampValue);
  const nonce = 'nonce-001';
  return {
    rawBody,
    receivedAt: NOW,
    headers: {
      [MOCK_SIGNATURE_HEADERS.timestamp]: timestamp,
      [MOCK_SIGNATURE_HEADERS.nonce]: nonce,
      [MOCK_SIGNATURE_HEADERS.signature]: createMockWebhookSignature(
        SECRET,
        timestamp,
        nonce,
        rawBody,
      ),
    },
  };
}
