import { describe, expect, it } from 'vitest';

import { createJsonLogger, stableOpaqueHash, toSafeLogRecord } from './index.js';

describe('privacy-safe observability', () => {
  it('drops sensitive bodies and unknown fields', () => {
    expect(
      toSafeLogRecord({
        event: 'provider.failed',
        correlationId: 'cor_12345678',
        messageText: '宝宝真实私聊',
        prompt: '完整提示',
        fileName: '体检报告.pdf',
        arbitrary: 'not allowlisted',
      }),
    ).toEqual({ event: 'provider.failed', correlationId: 'cor_12345678' });
  });

  it('writes structured safe JSON only', () => {
    const lines: string[] = [];
    const logger = createJsonLogger((line) => lines.push(line));

    logger.error(
      toSafeLogRecord({
        event: 'provider.failed',
        errorCode: 'TIMEOUT',
        message: 'sensitive content',
      }),
    );

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('provider.failed');
    expect(lines[0]).not.toContain('sensitive content');
  });

  it('drops non-machine values even when a third party places them in an allowed field', () => {
    expect(
      toSafeLogRecord({
        event: 'provider.failed',
        errorCode: '宝宝真实私聊',
        status: 'failed\n完整消息',
        triggerCodes: ['SAFE_CODE', '孩子姓名'],
      }),
    ).toEqual({ event: 'provider.failed' });
  });

  it('uses stable non-reversible display identifiers', () => {
    expect(stableOpaqueHash('external-user-1')).toBe(stableOpaqueHash('external-user-1'));
    expect(stableOpaqueHash('external-user-1')).not.toBe(stableOpaqueHash('external-user-2'));
  });
});
