import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createMockApnsSender, sendReportReviewReminder, type ApnsSender } from './mock-push.js';

const enabled = { NODE_ENV: 'test', PA_REPORT_REVIEW_PUSH_MOCK: 'true' };
const route = {
  operationId: randomUUID(),
  deviceToken: 'ab'.repeat(32),
  environment: 'sandbox' as const,
  topic: 'test.family',
};

describe('report-ready reminders', () => {
  it('constructs a fixed lock-screen payload without forwarding other record fields', async () => {
    const send = vi.fn<ApnsSender>().mockResolvedValue('accepted');
    const source = { ...route, title: 'synthetic report', payload: { aps: { alert: 'score' } } };
    await expect(sendReportReviewReminder(send, source)).resolves.toBe('accepted');
    expect(send).toHaveBeenCalledExactlyOnceWith({
      ...route,
      payload: { aps: { alert: '有一项待办，请登录查看。' } },
    });
  });

  it('enables the local receiver only in an explicitly selected test environment', () => {
    for (const env of [
      {},
      { NODE_ENV: 'test' },
      { ...enabled, PA_REPORT_REVIEW_PUSH_MOCK: 'false' },
      { ...enabled, NODE_ENV: 'production' },
    ])
      expect(createMockApnsSender(env)).toBeNull();
  });

  it('separates receiver evidence from lost receipts and exposes no address to observation', async () => {
    const observe = vi.fn();
    for (const response of [
      'accepted',
      'invalid_address',
      'not_performed',
      'receipt_lost',
    ] as const) {
      const send = createMockApnsSender(enabled, () => response, observe)!;
      const operationId = randomUUID();
      const lost = response === 'receipt_lost';
      await expect(sendReportReviewReminder(send, { ...route, operationId })).resolves.toBe(
        lost ? 'unknown' : response,
      );
      expect(observe).toHaveBeenLastCalledWith({
        operationId,
        outcome: lost ? 'accepted' : response,
      });
    }
    expect(observe).toHaveBeenCalledTimes(4);
  });

  it('preserves uncertainty when the transport returns no receipt', async () => {
    const send = vi.fn<ApnsSender>().mockRejectedValue(new Error('connection closed'));
    await expect(sendReportReviewReminder(send, route)).resolves.toBe('unknown');
    expect(send).toHaveBeenCalledOnce();
  });
});
