import { describe, expect, it } from 'vitest';

import { StandardTextInboundEventSchema, type StandardTextInboundEvent } from '../src/contracts.js';
import { ChannelError } from '../src/errors.js';
import { InMemoryInboundEventStore } from '../src/inbound-event-store.js';

const NOW = new Date('2026-08-14T02:00:00.000Z');

describe('InMemoryInboundEventStore', () => {
  it('atomically deduplicates an external event, message, and outbox job', () => {
    const store = new InMemoryInboundEventStore({ now: () => NOW });
    const first = store.persistTextEvent(textEvent());
    const duplicate = store.persistTextEvent(
      StandardTextInboundEventSchema.parse({
        ...textEvent(),
        receivedAt: '2026-08-14T02:00:10.000Z',
      }),
    );

    expect(first.duplicate).toBe(false);
    expect(duplicate).toEqual({ ...first, duplicate: true });
    expect(store.eventCount).toBe(1);
    expect(store.messageCount).toBe(1);
    expect(store.outboxJobCount).toBe(1);
  });

  it('keeps bodies out of event and outbox records and gates the authorized message', () => {
    const store = new InMemoryInboundEventStore({ now: () => NOW });
    const result = store.persistTextEvent(textEvent());
    const storedEvent = store.getEvent(result.inboundEventId);
    const serializedJob = JSON.stringify(result.outboxJob);

    expect(storedEvent).toBeDefined();
    expect(storedEvent).not.toHaveProperty('text');
    expect(storedEvent).not.toHaveProperty('normalizedText');
    expect(serializedJob).not.toContain('这是敏感正文');
    expect(Object.keys(result.outboxJob.payload).sort()).toEqual(['inboundEventId', 'messageId']);

    expect(
      store.readAuthorizedMessage(result.messageId, {
        channel: 'mock-wechat',
        accountId: 'family-test-account',
        externalUserId: 'another-member',
      }),
    ).toBeUndefined();
    expect(
      store.readAuthorizedMessage(result.messageId, {
        channel: 'mock-wechat',
        accountId: 'family-test-account',
        externalUserId: 'member-001',
      }),
    ).toMatchObject({ text: '这是敏感正文', normalizedText: '这是敏感正文' });
  });

  it('rejects reuse of an external event ID with different authenticated content', () => {
    const store = new InMemoryInboundEventStore({ now: () => NOW });
    store.persistTextEvent(textEvent());

    const error = captureChannelError(() =>
      store.persistTextEvent({
        ...textEvent(),
        text: '被替换的正文',
        normalizedText: '被替换的正文',
      }),
    );
    expect(error.code).toBe('INBOUND_EVENT_CONFLICT');
    expect(error.message).not.toContain('被替换的正文');
    expect(store.eventCount).toBe(1);
    expect(store.messageCount).toBe(1);
    expect(store.outboxJobCount).toBe(1);
  });

  it('parses the shared contract before any event, message, or queue write', () => {
    const store = new InMemoryInboundEventStore({ now: () => NOW });
    const sensitiveText = '非法事件中的合成敏感原文';
    const invalid = {
      ...textEvent(),
      text: sensitiveText,
      normalizedText: '不匹配的规范化内容',
      injectedRole: 'administrator',
    } as unknown as StandardTextInboundEvent;

    const error = captureChannelError(() => store.persistTextEvent(invalid));

    expect(error.code).toBe('INVALID_INBOUND_PAYLOAD');
    expect(error.message).not.toContain(sensitiveText);
    expect(JSON.stringify(error)).not.toContain(sensitiveText);
    expect(store.eventCount).toBe(0);
    expect(store.messageCount).toBe(0);
    expect(store.outboxJobCount).toBe(0);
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

function textEvent(): StandardTextInboundEvent {
  return StandardTextInboundEventSchema.parse({
    schemaVersion: '1',
    channel: 'mock-wechat',
    adapterId: 'mock-wechat',
    accountId: 'family-test-account',
    externalEventId: 'evt-001',
    externalUserId: 'member-001',
    receivedAt: NOW.toISOString(),
    occurredAt: '2026-08-14T01:59:58.000Z',
    kind: 'text',
    text: '这是敏感正文',
    normalizedText: '这是敏感正文',
    authenticatedMetadata: { signatureAlgorithm: 'hmac-sha256' },
  });
}
