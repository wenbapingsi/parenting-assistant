import { describe, expect, it } from 'vitest';

import { InMemoryMockTransport, MockChannelAdapter } from '../src/mock-adapter.js';
import { deliverOutboundJob, InMemoryOutboundLedger } from '../src/outbound-ledger.js';

const SECRET = 'test-only-secret-at-least-16-bytes';
const START = new Date('2026-08-14T02:00:00.000Z');

describe('InMemoryOutboundLedger', () => {
  it('creates one business reply and ID-only queue job for duplicate proposals', () => {
    const firstLedger = new InMemoryOutboundLedger({ now: () => START });
    const first = firstLedger.enqueueBusinessReply(replyInput());
    const duplicate = firstLedger.enqueueBusinessReply(replyInput());
    const independentlyRebuilt = new InMemoryOutboundLedger({
      now: () => START,
    }).enqueueBusinessReply(replyInput());

    expect(first.duplicate).toBe(false);
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.record.id).toBe(first.record.id);
    expect(duplicate.record.idempotencyKey).toBe(first.record.idempotencyKey);
    expect(independentlyRebuilt.record.idempotencyKey).toBe(first.record.idempotencyKey);
    expect(firstLedger.recordCount).toBe(1);
    expect(firstLedger.queueJobCount).toBe(1);
    expect(Object.keys(first.queueJob.payload)).toEqual(['outboundMessageId']);
    expect(JSON.stringify(first.queueJob)).not.toContain('给家庭的敏感回复');
    expect(JSON.stringify(first.queueJob)).not.toContain('member-001');
  });

  it('rejects invalid or oversized outbound input before ledger and queue persistence', () => {
    const ledger = new InMemoryOutboundLedger({ now: () => START });
    const sensitiveText = '不得进入队列的超长合成回复';

    expect(() =>
      ledger.enqueueBusinessReply({
        ...replyInput(),
        externalUserId: ' member-001 ',
        text: sensitiveText,
      }),
    ).toThrow('externalUserId is invalid');
    expect(() =>
      ledger.enqueueBusinessReply({
        ...replyInput(),
        text: sensitiveText.repeat(10_000),
      }),
    ).toThrow('Text outbound message content is invalid');
    expect(ledger.recordCount).toBe(0);
    expect(ledger.queueJobCount).toBe(0);
    expect(JSON.stringify(ledger.listQueueJobs())).not.toContain(sensitiveText);
  });

  it('applies a finite retry budget and ends in permanent failure', () => {
    const ledger = new InMemoryOutboundLedger({
      now: () => START,
      baseRetryDelayMs: 1_000,
      maxRetryDelayMs: 10_000,
    });
    const enqueued = ledger.enqueueBusinessReply({ ...replyInput(), maxAttempts: 2 });
    const firstLease = ledger.acquireLease(enqueued.record.id, {
      workerId: 'worker-a',
      leaseMs: 10_000,
      now: START,
    });
    expect(firstLease).toBeDefined();
    if (firstLease === undefined) {
      throw new Error('Expected first lease');
    }
    const retry = ledger.recordSendResult(
      firstLease,
      {
        status: 'retryable_failure',
        effect: 'not_accepted',
        errorCode: 'TIMEOUT',
        retryAfterMs: 500,
      },
      START,
    );
    expect(retry).toMatchObject({ status: 'retry_scheduled', attemptCount: 1 });
    expect(retry.nextAttemptAt).toBe('2026-08-14T02:00:00.500Z');
    expect(
      ledger.acquireLease(enqueued.record.id, {
        workerId: 'worker-b',
        leaseMs: 10_000,
        now: new Date('2026-08-14T02:00:00.499Z'),
      }),
    ).toBeUndefined();

    const secondLease = ledger.acquireLease(enqueued.record.id, {
      workerId: 'worker-b',
      leaseMs: 10_000,
      now: new Date('2026-08-14T02:00:00.500Z'),
    });
    expect(secondLease).toBeDefined();
    if (secondLease === undefined) {
      throw new Error('Expected second lease');
    }
    const exhausted = ledger.recordSendResult(
      secondLease,
      { status: 'retryable_failure', effect: 'not_accepted', errorCode: 'TIMEOUT' },
      new Date('2026-08-14T02:00:00.500Z'),
    );
    expect(exhausted).toMatchObject({
      status: 'permanent_failure',
      attemptCount: 2,
      lastErrorCode: 'TIMEOUT',
    });
    expect(
      ledger.acquireLease(enqueued.record.id, {
        workerId: 'worker-c',
        leaseMs: 10_000,
        now: new Date('2026-08-14T03:00:00.000Z'),
      }),
    ).toBeUndefined();
  });

  it('marks a channel-declared permanent failure without retrying', async () => {
    const ledger = new InMemoryOutboundLedger({ now: () => START });
    const transport = new InMemoryMockTransport();
    transport.queueResult({ status: 'permanent_failure', errorCode: 'MEMBER_UNREACHABLE' });
    const adapter = new MockChannelAdapter({ secret: SECRET, transport });
    const enqueued = ledger.enqueueBusinessReply(replyInput());

    const result = await deliverOutboundJob({
      ledger,
      adapter,
      environment: 'test',
      job: enqueued.queueJob,
      workerId: 'worker-a',
      leaseMs: 10_000,
      now: () => START,
    });

    expect(result.outcome).toBe('permanent_failure');
    expect(ledger.getRecord(enqueued.record.id)).toMatchObject({
      status: 'permanent_failure',
      attemptCount: 1,
      lastErrorCode: 'MEMBER_UNREACHABLE',
    });
  });

  it.each([
    [
      'adapter throw',
      async () => {
        throw new Error('unknown external effect');
      },
    ],
    [
      'result without non-acceptance proof',
      async () => ({ status: 'retryable_failure', errorCode: 'UNPROVEN_RETRY' }) as never,
    ],
  ])(
    'stops the deprecated demo sender after an %s without claiming retry safety',
    async (_case, send) => {
      const ledger = new InMemoryOutboundLedger({ now: () => START });
      const adapter = new MockChannelAdapter({ secret: SECRET });
      adapter.send = send;
      const enqueued = ledger.enqueueBusinessReply(replyInput());

      const result = await deliverOutboundJob({
        ledger,
        adapter,
        environment: 'test',
        job: enqueued.queueJob,
        workerId: 'worker-a',
        leaseMs: 10_000,
        now: () => START,
      });

      // `permanent_failure` is only this non-production ledger's no-retry stop
      // marker. ADAPTER_OUTCOME_UNKNOWN deliberately makes no effect assertion.
      expect(result).toMatchObject({
        outcome: 'permanent_failure',
        sendResult: {
          status: 'permanent_failure',
          errorCode: 'ADAPTER_OUTCOME_UNKNOWN',
        },
      });
      expect(ledger.getRecord(enqueued.record.id)).toMatchObject({
        status: 'permanent_failure',
        attemptCount: 1,
        lastErrorCode: 'ADAPTER_OUTCOME_UNKNOWN',
      });
    },
  );

  it('survives a worker restart with the same idempotency key and no duplicate business send', async () => {
    const ledger = new InMemoryOutboundLedger({ now: () => START });
    const transport = new InMemoryMockTransport();
    const firstAdapter = new MockChannelAdapter({ secret: SECRET, transport });
    const restartedAdapter = new MockChannelAdapter({ secret: SECRET, transport });
    const enqueued = ledger.enqueueBusinessReply(replyInput());

    const abandonedLease = ledger.acquireLease(enqueued.record.id, {
      workerId: 'worker-before-restart',
      leaseMs: 1_000,
      now: START,
    });
    expect(abandonedLease).toBeDefined();
    if (abandonedLease === undefined) {
      throw new Error('Expected abandoned lease');
    }
    const firstRequest = ledger.readLeasedMessage(abandonedLease, START);
    const firstChannelResult = await firstAdapter.send(firstRequest, {
      signal: new AbortController().signal,
    });
    expect(firstChannelResult.status).toBe('sent');
    // Simulate a process crash after the remote send but before ledger acknowledgement.

    expect(
      ledger.acquireLease(enqueued.record.id, {
        workerId: 'worker-after-restart',
        leaseMs: 1_000,
        now: new Date('2026-08-14T02:00:00.999Z'),
      }),
    ).toBeUndefined();
    const recoveredLease = ledger.acquireLease(enqueued.record.id, {
      workerId: 'worker-after-restart',
      leaseMs: 1_000,
      now: new Date('2026-08-14T02:00:01.000Z'),
    });
    expect(recoveredLease).toBeDefined();
    if (recoveredLease === undefined) {
      throw new Error('Expected recovered lease');
    }
    const recoveredRequest = ledger.readLeasedMessage(
      recoveredLease,
      new Date('2026-08-14T02:00:01.000Z'),
    );
    expect(recoveredRequest.idempotencyKey).toBe(firstRequest.idempotencyKey);
    const recoveredChannelResult = await restartedAdapter.send(recoveredRequest, {
      signal: new AbortController().signal,
    });
    expect(recoveredChannelResult).toEqual(firstChannelResult);
    ledger.recordSendResult(
      recoveredLease,
      recoveredChannelResult,
      new Date('2026-08-14T02:00:01.001Z'),
    );

    expect(transport.getAttemptCount(firstRequest.idempotencyKey)).toBe(2);
    expect(transport.getBusinessDeliveryCount(firstRequest.idempotencyKey)).toBe(1);
    expect(ledger.getRecord(enqueued.record.id)).toMatchObject({ status: 'sent', attemptCount: 1 });

    const duplicateConsumption = await deliverOutboundJob({
      ledger,
      adapter: restartedAdapter,
      environment: 'test',
      job: enqueued.queueJob,
      workerId: 'duplicate-consumer',
      leaseMs: 1_000,
      now: () => new Date('2026-08-14T02:00:02.000Z'),
    });
    expect(duplicateConsumption.outcome).toBe('skipped');
    expect(transport.getBusinessDeliveryCount(firstRequest.idempotencyKey)).toBe(1);
  });
});

function replyInput() {
  return {
    adapterId: 'mock-wechat',
    sourceInboundEventId: 'inevt-001',
    replyPurpose: 'primary-agent-reply',
    accountId: 'family-test-account',
    externalUserId: 'member-001',
    kind: 'text' as const,
    text: '给家庭的敏感回复',
  };
}
