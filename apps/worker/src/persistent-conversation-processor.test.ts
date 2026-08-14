/* eslint-disable @typescript-eslint/unbound-method -- Writer methods are context-free vi.fn test doubles. */
import type { PgDeterministicReplyWriter, Queryable } from '@parenting-assistant/db';
import { describe, expect, it, vi } from 'vitest';

import {
  PgDeterministicConversationProcessor,
  SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE,
  type AuthorizedInboundText,
  type DeterministicReplyWriterPort,
} from './persistent-conversation-processor.js';
import type { TransactionalConversationInput } from './transactional-conversation-consumer.js';

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const OUTBOX_EVENT_ID = '00000000-0000-7000-8000-000000000002';
const INBOUND_EVENT_ID = '00000000-0000-7000-8000-000000000003';
const MESSAGE_ID = '00000000-0000-7000-8000-000000000004';
const TRANSACTION = { query: vi.fn() } as unknown as Queryable;
const PG_WRITER_IS_COMPATIBLE: PgDeterministicReplyWriter extends DeterministicReplyWriterPort
  ? true
  : false = true;

function canonicalInbound(normalizedBody: string): AuthorizedInboundText {
  return Object.freeze({
    householdId: HOUSEHOLD_ID,
    inboundEventId: INBOUND_EVENT_ID,
    messageId: MESSAGE_ID,
    conversationId: '00000000-0000-7000-8000-000000000005',
    memberId: '00000000-0000-7000-8000-000000000006',
    bindingId: '00000000-0000-7000-8000-000000000007',
    membershipVersion: 1,
    bindingVersion: 1,
    channel: 'wechat',
    adapterId: 'wechat-official',
    adapterVersion: '1',
    body: normalizedBody,
    normalizedBody,
  });
}

function input(signal = new AbortController().signal): TransactionalConversationInput {
  return Object.freeze({
    householdId: HOUSEHOLD_ID,
    outboxEventId: OUTBOX_EVENT_ID,
    inboundEventId: INBOUND_EVENT_ID,
    messageId: MESSAGE_ID,
    transaction: TRANSACTION,
    signal,
  });
}

function writerFor(body: string) {
  let deduplicated = false;
  const writer: DeterministicReplyWriterPort = {
    loadAuthorizedInboundInTransaction: vi.fn(async () => canonicalInbound(body)),
    writeReplyInTransaction: vi.fn(
      async (
        _transaction: Queryable,
        write: Parameters<DeterministicReplyWriterPort['writeReplyInTransaction']>[1],
      ) => {
        const result = {
          deduplicated,
          inboundEventId: write.inboundEventId,
          responseMessageId: '00000000-0000-7000-8000-000000000008',
          outboundMessageId: '00000000-0000-7000-8000-000000000009',
          deliveryOutboxEventId: '00000000-0000-7000-8000-00000000000a',
          status: 'pending',
        } as const;
        deduplicated = true;
        return result;
      },
    ),
  };
  return writer;
}

describe('PgDeterministicConversationProcessor', () => {
  it('accepts the concrete PostgreSQL writer without an API adapter', () => {
    expect(PG_WRITER_IS_COMPATIBLE).toBe(true);
  });

  it('uses one caller-owned transaction and writes only the fixed unavailable reply for routine text', async () => {
    const privateMarker = 'private-family-marker-8291';
    const writer = writerFor(`孩子今天画了一只蓝色小猫 ${privateMarker}`);
    const processor = new PgDeterministicConversationProcessor({ writer });

    await expect(processor.process(input())).resolves.toBeUndefined();

    expect(writer.loadAuthorizedInboundInTransaction).toHaveBeenCalledWith(TRANSACTION, {
      householdId: HOUSEHOLD_ID,
      inboundEventId: INBOUND_EVENT_ID,
      messageId: MESSAGE_ID,
    });
    expect(writer.writeReplyInTransaction).toHaveBeenCalledWith(TRANSACTION, {
      householdId: HOUSEHOLD_ID,
      inboundEventId: INBOUND_EVENT_ID,
      body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
      purpose: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
    });
    expect(SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text).not.toContain(privateMarker);
    expect(SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text).toContain('智能回答尚未启用');
  });

  it.each([
    ['宝宝不呼吸了', 'emergency'],
    ['两个月宝宝发烧38.5度', 'urgent'],
    ['宝宝咳嗽两天了，居家怎么处理？', 'health_disabled'],
    ['宝宝12公斤，美林一次喂多少毫升？', 'prohibited_capability'],
  ])('writes a versioned lowercase safety response for %s', async (body, route) => {
    const writer = writerFor(body);
    const processor = new PgDeterministicConversationProcessor({ writer });

    await processor.process(input());

    const call = vi.mocked(writer.writeReplyInTransaction).mock.calls[0]?.[1];
    expect(call?.purpose).toContain(`safety-response.zh-cn-${route.replaceAll('_', '-')}-`);
    expect(call?.purpose).toMatch(/^[a-z][a-z0-9_.-]{0,63}$/);
    expect(call?.body).not.toBe(SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text);
  });

  it('delegates replay idempotency to the same authoritative writer business key', async () => {
    const writer = writerFor('孩子今天画了一只蓝色小猫');
    const processor = new PgDeterministicConversationProcessor({ writer });

    await processor.process(input());
    await processor.process(input());

    expect(writer.writeReplyInTransaction).toHaveBeenCalledTimes(2);
    await expect(
      writer.writeReplyInTransaction(TRANSACTION, {
        householdId: HOUSEHOLD_ID,
        inboundEventId: INBOUND_EVENT_ID,
        body: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text,
        purpose: SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.purpose,
      }),
    ).resolves.toMatchObject({ deduplicated: true });
  });

  it('fails closed before writing when the authoritative inbound route does not match the job', async () => {
    const writer = writerFor('private-family-marker-1182');
    vi.mocked(writer.loadAuthorizedInboundInTransaction).mockResolvedValueOnce({
      ...canonicalInbound('private-family-marker-1182'),
      messageId: '00000000-0000-7000-8000-000000000099',
    });
    const processor = new PgDeterministicConversationProcessor({ writer });

    const failure = await processor.process(input()).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain('private-family-marker-1182');
    expect(writer.writeReplyInTransaction).not.toHaveBeenCalled();
  });

  it('does no database work when the attempt is already aborted', async () => {
    const writer = writerFor('ordinary input');
    const processor = new PgDeterministicConversationProcessor({ writer });
    const controller = new AbortController();
    controller.abort();

    await expect(processor.process(input(controller.signal))).rejects.toThrow('aborted');
    expect(writer.loadAuthorizedInboundInTransaction).not.toHaveBeenCalled();
    expect(writer.writeReplyInTransaction).not.toHaveBeenCalled();
  });
});
