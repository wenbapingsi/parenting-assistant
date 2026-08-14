import { describe, expect, it } from 'vitest';

import { acceptTextWebhook } from '../src/inbound-webhook.js';
import { InMemoryInboundEventStore } from '../src/inbound-event-store.js';
import {
  createMockWebhookSignature,
  MOCK_SIGNATURE_HEADERS,
  MockChannelAdapter,
} from '../src/mock-adapter.js';

const SECRET = 'test-only-secret-at-least-16-bytes';
const NOW = new Date('2026-08-14T02:00:00.000Z');
const TIMESTAMP = String(Math.floor(NOW.valueOf() / 1_000));

describe('acceptTextWebhook', () => {
  it('acknowledges duplicate authenticated callbacks with one ID-only outbox job', async () => {
    const adapter = new MockChannelAdapter({ secret: SECRET, now: () => NOW });
    const store = new InMemoryInboundEventStore({ now: () => NOW });
    const sensitiveText = '重复回调中的合成敏感原文';
    const request = signedRequest(webhookBody(sensitiveText));

    const first = await acceptTextWebhook({ adapter, store, request });
    const duplicate = await acceptTextWebhook({ adapter, store, request });

    expect(first.duplicate).toBe(false);
    expect(duplicate).toEqual({ ...first, duplicate: true });
    expect(store.eventCount).toBe(1);
    expect(store.messageCount).toBe(1);
    expect(store.outboxJobCount).toBe(1);
    expect(JSON.stringify([first, duplicate, store.listOutboxJobs()])).not.toContain(sensitiveText);
    expect(Object.keys(first.outboxJob.payload).sort()).toEqual(['inboundEventId', 'messageId']);
  });

  it('does not write an event, message, or queue job for invalid or oversized callbacks', async () => {
    const sensitiveText = '拒绝回调中的合成敏感原文';
    const body = webhookBody(sensitiveText.repeat(30));
    const cases = [
      {
        adapter: new MockChannelAdapter({ secret: SECRET, now: () => NOW }),
        request: signedRequest(body, '0'.repeat(64)),
      },
      {
        adapter: new MockChannelAdapter({ secret: SECRET, now: () => NOW, maxPayloadBytes: 128 }),
        request: signedRequest(body),
      },
    ];

    for (const testCase of cases) {
      const store = new InMemoryInboundEventStore({ now: () => NOW });
      let rejection: unknown;
      try {
        await acceptTextWebhook({ ...testCase, store });
      } catch (error: unknown) {
        rejection = error;
      }

      expect(rejection).toBeDefined();
      expect(JSON.stringify(rejection)).not.toContain(sensitiveText);
      expect(store.eventCount).toBe(0);
      expect(store.messageCount).toBe(0);
      expect(store.outboxJobCount).toBe(0);
      expect(store.listOutboxJobs()).toEqual([]);
    }
  });
});

function webhookBody(text: string): string {
  return JSON.stringify({
    event_id: 'evt-001',
    account_id: 'family-test-account',
    user_id: 'member-001',
    type: 'text',
    text,
    sent_at: '2026-08-14T01:59:58.000Z',
  });
}

function signedRequest(rawBody: string, signatureOverride?: string) {
  const nonce = 'nonce-001';
  return {
    rawBody,
    receivedAt: NOW,
    headers: {
      [MOCK_SIGNATURE_HEADERS.timestamp]: TIMESTAMP,
      [MOCK_SIGNATURE_HEADERS.nonce]: nonce,
      [MOCK_SIGNATURE_HEADERS.signature]:
        signatureOverride ?? createMockWebhookSignature(SECRET, TIMESTAMP, nonce, rawBody),
    },
  };
}
