import { describe, expect, it } from 'vitest';

import {
  ChannelCapabilitiesSchema,
  ChannelMessageReceivedEventSchema,
  ChannelSendResultSchema,
  InboundChannelEventSchema,
  normalizeChannelText,
  OutboundMessageRequestedEventSchema,
  OutboundSendRequestSchema,
  StandardInboundEventSchema,
  StandardTextInboundEventSchema,
} from '../src/index.js';

const textEvent = {
  schemaVersion: '1',
  channel: 'wechat',
  adapterId: 'official-wechat',
  accountId: 'account-1',
  externalEventId: 'event-1',
  externalUserId: 'user-1',
  receivedAt: '2026-08-14T02:00:00.123Z',
  occurredAt: '2026-08-14T01:59:58.000Z',
  kind: 'text',
  text: '  cafe\u0301\r\n宝宝  ',
  normalizedText: 'café\n宝宝',
  authenticatedMetadata: { signatureAlgorithm: 'hmac-sha256' },
} as const;

describe('channel contracts', () => {
  it('uses one versioned parser for normalized and standard text events', () => {
    const parsed = InboundChannelEventSchema.parse(textEvent);

    expect(parsed).toEqual(textEvent);
    expect(StandardInboundEventSchema.parse(textEvent)).toEqual(parsed);
    expect(StandardTextInboundEventSchema.parse(textEvent)).toEqual(parsed);
    expect(normalizeChannelText(textEvent.text)).toBe(textEvent.normalizedText);
    expect(parsed.kind === 'text' && parsed.text).toBe(textEvent.text);
  });

  it('rejects mismatched content, invalid UTC, unknown keys, and contract drift', () => {
    const { text, ...withoutText } = textEvent;
    expect(text).not.toHaveLength(0);
    expect(InboundChannelEventSchema.safeParse(withoutText).success).toBe(false);
    expect(
      InboundChannelEventSchema.safeParse({
        ...textEvent,
        receivedAt: '2026-08-14T10:00:00+08:00',
      }).success,
    ).toBe(false);
    expect(InboundChannelEventSchema.safeParse({ ...textEvent, trusted: true }).success).toBe(
      false,
    );
    expect(
      InboundChannelEventSchema.safeParse({
        ...textEvent,
        normalizedText: '被篡改的规范化正文',
      }).success,
    ).toBe(false);
    expect(
      InboundChannelEventSchema.safeParse({
        ...textEvent,
        schemaVersion: '2',
      }).success,
    ).toBe(false);
    expect(
      InboundChannelEventSchema.safeParse({
        ...textEvent,
        kind: 'voice',
      }).success,
    ).toBe(false);
  });

  it('requires kind-specific content and validates media boundaries', () => {
    const { text, normalizedText, ...base } = textEvent;
    expect(text).not.toHaveLength(0);
    expect(normalizedText).not.toHaveLength(0);
    const voice = {
      ...base,
      kind: 'voice',
      media: {
        externalMediaId: 'media-1',
        mimeType: 'audio/ogg',
        size: 1_024,
      },
    } as const;
    expect(InboundChannelEventSchema.safeParse(voice).success).toBe(true);
    expect(
      InboundChannelEventSchema.safeParse({
        ...voice,
        media: { ...voice.media, size: -1 },
      }).success,
    ).toBe(false);
    expect(InboundChannelEventSchema.safeParse({ ...voice, text: 'unexpected' }).success).toBe(
      false,
    );
    expect(
      InboundChannelEventSchema.safeParse({ ...base, kind: 'link', url: 'https://example.test' })
        .success,
    ).toBe(true);
  });

  it('rejects impossible or ambiguous capability declarations', () => {
    const capabilities = {
      inbound: ['text', 'voice'],
      outbound: ['text'],
      supportsAsyncReply: true,
      supportsDeliveryReceipt: false,
      supportsIdempotentSend: true,
      maxPayloadBytes: 1_000_000,
      activeWindowPolicy: 'reply within 48 hours',
    } as const;
    expect(ChannelCapabilitiesSchema.safeParse(capabilities).success).toBe(true);
    expect(
      ChannelCapabilitiesSchema.safeParse({ ...capabilities, inbound: ['text', 'text'] }).success,
    ).toBe(false);
    expect(
      ChannelCapabilitiesSchema.safeParse({ ...capabilities, outbound: ['file'] }).success,
    ).toBe(false);
    expect(
      ChannelCapabilitiesSchema.safeParse({ ...capabilities, maxPayloadBytes: 0 }).success,
    ).toBe(false);
  });

  it('parses bounded outbound requests and adapter results', () => {
    const request = {
      outboundMessageId: 'outmsg_0123456789abcdef0123456789abcdef',
      idempotencyKey: 'channel.reply.v1.0123456789abcdef',
      accountId: 'account-1',
      externalUserId: 'user-1',
      kind: 'text',
      text: '合成回复',
    } as const;

    expect(OutboundSendRequestSchema.parse(request)).toEqual(request);
    expect(OutboundSendRequestSchema.safeParse({ ...request, text: undefined }).success).toBe(
      false,
    );
    expect(
      ChannelSendResultSchema.safeParse({
        status: 'retryable_failure',
        effect: 'not_accepted',
        errorCode: 'TIMEOUT',
        retryAfterMs: 500,
      }).success,
    ).toBe(true);
    expect(
      ChannelSendResultSchema.safeParse({
        status: 'retryable_failure',
        errorCode: 'TIMEOUT',
      }).success,
    ).toBe(false);
    expect(
      ChannelSendResultSchema.safeParse({
        status: 'retryable_failure',
        effect: 'unknown',
        errorCode: 'TIMEOUT',
      }).success,
    ).toBe(false);
    expect(
      ChannelSendResultSchema.safeParse({ status: 'sent', externalMessageId: '' }).success,
    ).toBe(false);
  });

  it('requires ID-only inbound outbox and outbound queue contracts', () => {
    const inbound = {
      id: 'outbox_0123456789abcdef0123456789abcdef',
      type: 'channel.message.received.v1',
      payload: {
        inboundEventId: 'inevt_0123456789abcdef0123456789abcdef',
        messageId: 'msg_0123456789abcdef0123456789abcdef',
      },
    } as const;
    const outbound = {
      id: 'job_0123456789abcdef0123456789abcdef',
      type: 'outbound.message.requested.v1',
      payload: { outboundMessageId: 'outmsg_0123456789abcdef0123456789abcdef' },
    } as const;

    expect(ChannelMessageReceivedEventSchema.safeParse(inbound).success).toBe(true);
    expect(OutboundMessageRequestedEventSchema.safeParse(outbound).success).toBe(true);
    expect(
      ChannelMessageReceivedEventSchema.safeParse({
        ...inbound,
        id: '01890f3e-6b4a-7cc1-98c8-31a2f48c0123',
        payload: {
          inboundEventId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0456',
          messageId: '01890f3e-6b4a-7cc1-a8c8-31a2f48c0789',
        },
      }).success,
    ).toBe(true);
    expect(
      ChannelMessageReceivedEventSchema.safeParse({
        ...inbound,
        payload: { ...inbound.payload, text: '不得进入队列的原文' },
      }).success,
    ).toBe(false);
    expect(
      OutboundMessageRequestedEventSchema.safeParse({
        ...outbound,
        payload: { ...outbound.payload, text: '不得进入队列的回复' },
      }).success,
    ).toBe(false);
  });
});
