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
  it('constructs a fixed alert despite extra record fields and preserves uncertainty on transport loss', async () => {
    const send = vi.fn<ApnsSender>().mockRejectedValue(new Error('connection closed'));
    const source = { ...route, title: 'synthetic report', payload: { aps: { alert: 'score' } } };
    await expect(sendReportReviewReminder(send, source)).resolves.toBe('unknown');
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

  it.each(['accepted', 'invalid_address', 'not_performed', 'receipt_lost'] as const)(
    'separates the receiver observation from the %s receipt and excludes its address',
    async (response) => {
      const observe = vi.fn();
      const send = createMockApnsSender(enabled, () => response, observe)!;
      const lost = response === 'receipt_lost';
      await expect(sendReportReviewReminder(send, route)).resolves.toBe(
        lost ? 'unknown' : response,
      );
      expect(observe).toHaveBeenCalledExactlyOnceWith({
        operationId: route.operationId,
        outcome: lost ? 'accepted' : response,
      });
    },
  );
});
