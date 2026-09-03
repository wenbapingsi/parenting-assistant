import { describe, expect, it, vi } from 'vitest';

import type { Queryable } from '@parenting-assistant/db';

import {
  PgSyntheticGenerationSchedulingProcessor,
  SYNTHETIC_ADVISORY_FIXTURE_TEXT,
  SYNTHETIC_ADVISORY_GENERATION_PURPOSE,
} from './persistent-synthetic-generation-processor.js';
import { SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE } from './persistent-conversation-processor.js';
import type { DeterministicReplyWriterPort } from './persistent-conversation-processor.js';

const householdId = '01890f3e-6b4a-7cc1-88c8-31a2f48c0456';
const inboundEventId = '01890f3e-6b4a-7cc1-98c8-31a2f48c0123';
const messageId = '01890f3e-6b4a-7cc1-a8c8-31a2f48c0789';
const runId = '01890f3e-6b4a-7cc1-b8c8-31a2f48c0999';
const requestedOutboxEventId = '01890f3e-6b4a-7cc1-88c8-31a2f48c0998';

function harness(text: string, channel = 'mock') {
  const writeReplyInTransaction = vi.fn(
    async (
      _transaction: Queryable,
      input: Parameters<DeterministicReplyWriterPort['writeReplyInTransaction']>[1],
    ) => ({
      deduplicated: false,
      inboundEventId: input.inboundEventId,
      responseMessageId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0103',
      outboundMessageId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0104',
      deliveryOutboxEventId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0105',
      status: 'pending',
    }),
  );
  const writer = {
    loadAuthorizedInboundInTransaction: vi.fn(async () => ({
      householdId,
      inboundEventId,
      messageId,
      conversationId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0100',
      memberId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0101',
      bindingId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0102',
      membershipVersion: 1,
      bindingVersion: 1,
      channel,
      adapterId: 'mock-wechat',
      adapterVersion: '1',
      body: text,
      normalizedBody: text,
    })),
    writeReplyInTransaction,
  };
  const generation = {
    prepareRunInTransaction: vi.fn(async () => ({
      deduplicated: false,
      householdId,
      runId,
      requestedOutboxEventId,
      status: 'queued',
    })),
  };
  const processor = new PgSyntheticGenerationSchedulingProcessor({
    writer,
    generation,
    syntheticHouseholdId: householdId,
    maxGenerationAttempts: 1,
    maxDeliveryAttempts: 5,
  });
  const signal = new AbortController().signal;
  const transaction = { query: vi.fn() } as unknown as Queryable;
  return {
    writer,
    generation,
    processor,
    input: {
      householdId,
      outboxEventId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0106',
      inboundEventId,
      messageId,
      transaction,
      signal,
    },
  };
}

describe('synthetic durable generation scheduling processor', () => {
  it('persists one encrypted generation run instead of calling a provider in the conversation transaction', async () => {
    const context = harness(SYNTHETIC_ADVISORY_FIXTURE_TEXT);

    await expect(context.processor.process(context.input)).resolves.toBeUndefined();

    expect(context.generation.prepareRunInTransaction).toHaveBeenCalledWith(
      context.input.transaction,
      {
        householdId,
        inboundEventId,
        request: SYNTHETIC_ADVISORY_FIXTURE_TEXT,
        purpose: SYNTHETIC_ADVISORY_GENERATION_PURPOSE,
        maxAttempts: 1,
      },
    );
    expect(context.writer.writeReplyInTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['宝宝今天咳嗽怎么办？', 'health_disabled'],
    ['宝宝呼吸明显费力，嘴唇发青', 'emergency'],
    ['记一下宝宝昨晚夜醒三次', 'unavailable'],
    ['宝宝多大可以开始刷牙？', 'unapproved synthetic text'],
  ])('keeps %s on a deterministic local path (%s)', async (text) => {
    const context = harness(text);

    await context.processor.process(context.input);

    expect(context.generation.prepareRunInTransaction).not.toHaveBeenCalled();
    expect(context.writer.writeReplyInTransaction).toHaveBeenCalledOnce();
    const persisted = context.writer.writeReplyInTransaction.mock.calls[0]?.[1];
    expect(persisted?.householdId).toBe(householdId);
    expect(persisted?.inboundEventId).toBe(inboundEventId);
    if (text.startsWith('记一下')) {
      expect(persisted?.body).toBe(SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text);
    }
  });

  it('fails closed for a non-mock channel or household outside the explicit fixture', async () => {
    const wrongChannel = harness(SYNTHETIC_ADVISORY_FIXTURE_TEXT, 'wechat');
    await wrongChannel.processor.process(wrongChannel.input);
    expect(wrongChannel.generation.prepareRunInTransaction).not.toHaveBeenCalled();

    const wrongHousehold = harness(SYNTHETIC_ADVISORY_FIXTURE_TEXT);
    await expect(
      wrongHousehold.processor.process({
        ...wrongHousehold.input,
        householdId: '01890f3e-6b4a-7cc1-98c8-31a2f48c0997',
      }),
    ).rejects.toThrow('Synthetic generation scope');
    expect(wrongHousehold.writer.loadAuthorizedInboundInTransaction).not.toHaveBeenCalled();
  });

  it('rolls back scheduling when the consumer signal aborts before the run is prepared', async () => {
    const context = harness(SYNTHETIC_ADVISORY_FIXTURE_TEXT);
    const controller = new AbortController();
    controller.abort();

    await expect(
      context.processor.process({ ...context.input, signal: controller.signal }),
    ).rejects.toThrow('aborted');
    expect(context.generation.prepareRunInTransaction).not.toHaveBeenCalled();
  });
});
