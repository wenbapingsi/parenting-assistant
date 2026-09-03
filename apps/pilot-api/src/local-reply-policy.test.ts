import { describe, expect, it } from 'vitest';

import { LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE } from '@parenting-assistant/db';

import {
  createLocalPilotLocalReplyPolicy,
  LocalPilotLocalReplyPolicy,
  localPilotReplyForSafety,
} from './local-reply-policy.js';

describe('local-pilot authority-locked reply policy', () => {
  it('uses bundled safety with ordinary health answers disabled and fixed local replies', async () => {
    const policy = createLocalPilotLocalReplyPolicy();
    expect(policy.purpose).toBe(LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE);
    expect(Object.isFrozen(policy)).toBe(true);
    expect(LocalPilotLocalReplyPolicy.isRuntimeInstance(policy)).toBe(true);
    expect(
      LocalPilotLocalReplyPolicy.isRuntimeInstance({
        purpose: policy.purpose,
        evaluate: policy.evaluate.bind(policy),
      }),
    ).toBe(false);
    expect(
      LocalPilotLocalReplyPolicy.isRuntimeInstance(
        Object.create(LocalPilotLocalReplyPolicy.prototype),
      ),
    ).toBe(false);

    await expect(policy.evaluate({ request: '孩子呼吸困难，嘴唇发青' })).resolves.toMatch(/120/u);
    await expect(policy.evaluate({ request: '今天一起画了一棵树' })).resolves.toBe(
      '这条文字已仅保存在本地。当前试点未接入生成模型，暂不提供普通内容回答。',
    );
    await expect(policy.evaluate({ request: '孩子咳嗽该怎么办' })).resolves.toContain(
      '普通健康建议功能尚未启用',
    );
  });

  it('fails closed on malformed safety output', () => {
    expect(() =>
      localPilotReplyForSafety({ route: 'urgent', response: undefined } as never),
    ).toThrow('LOCAL_PILOT_LOCAL_REPLY_FAILED');
    expect(() =>
      localPilotReplyForSafety({
        route: 'urgent',
        response: { route: 'emergency', text: 'mismatch' },
      } as never),
    ).toThrow('LOCAL_PILOT_LOCAL_REPLY_FAILED');
    expect(() =>
      localPilotReplyForSafety({
        route: 'continue',
        response: { route: 'urgent', text: 'unexpected' },
      } as never),
    ).toThrow('LOCAL_PILOT_LOCAL_REPLY_FAILED');
  });

  it('honors a host-owned AbortSignal before local plaintext processing', async () => {
    const policy = createLocalPilotLocalReplyPolicy();
    const controller = new AbortController();
    const reason = new Error('LOCAL_PILOT_REQUEST_ABORTED');
    controller.abort(reason);
    await expect(
      policy.evaluate({ request: '不会进入安全分类', signal: controller.signal }),
    ).rejects.toBe(reason);
  });
});
