import { randomUUID } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { NodeAes256GcmKeyringFieldProtector } from '@parenting-assistant/db';
import { pushTokenContext } from '@parenting-assistant/db/push-subscriptions';
import { describe, expect, it, vi } from 'vitest';
import type { ApnsSender, PushSendResult } from './mock-push.js';
import {
  deliverPrivatePush,
  type PrivatePushAttemptStore,
  type PrivatePushRoute,
  type PushAttempt,
} from './private-push-delivery.js';

const channel = { environment: 'sandbox', topic: 'test.private.reminder' } as const;
const token = '7a'.repeat(32);
const installation = {
  householdId: randomUUID(),
  memberId: randomUUID(),
  accountId: randomUUID(),
  installationId: randomUUID(),
};
const attempt: PushAttempt = {
  jobId: randomUUID(),
  attempt: 1,
  leaseToken: randomUUID(),
  operationId: randomUUID(),
  targetId: randomUUID(),
  sourceVersion: 2,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function fixture() {
  const abort = new AbortController();
  const keys = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'test',
    fingerprintKeyId: 'test',
    keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 3) }],
  });
  const route: PrivatePushRoute = {
    channel,
    installation,
    generation: attempt.targetId,
    ciphertext: await keys.protectString(
      token,
      pushTokenContext(installation, channel, attempt.targetId),
    ),
  };
  const protector = { revealString: vi.fn(keys.revealString.bind(keys)) };
  const sender = vi.fn<ApnsSender>().mockResolvedValue('accepted');
  let started = false;
  const store = {
    begin: vi.fn<PrivatePushAttemptStore['begin']>(async (candidate) => {
      if (started || candidate.leaseToken !== attempt.leaseToken) return null;
      started = true;
      return route;
    }),
    authorizeSend: vi.fn<PrivatePushAttemptStore['authorizeSend']>().mockResolvedValue(true),
    settle: vi.fn<PrivatePushAttemptStore['settle']>().mockResolvedValue(undefined),
  };
  const invoke = (request: PushAttempt = attempt) =>
    deliverPrivatePush({ store, protector, sender, channel }, request, abort.signal);
  return { route, store, sender, protector, abort, invoke };
}

describe('private report reminder delivery', () => {
  it('only reveals and sends for the winner of the committed start; stale leases cannot consume the attempt', async () => {
    const { invoke, store, sender, protector, abort } = await fixture();
    await invoke({ ...attempt, leaseToken: randomUUID() });
    expect(protector.revealString).not.toHaveBeenCalled();
    await Promise.all([invoke(), invoke()]);
    expect(protector.revealString).toHaveBeenCalledOnce();
    expect(sender).toHaveBeenCalledExactlyOnceWith({
      ...channel,
      operationId: attempt.operationId,
      deviceToken: token,
      payload: { aps: { alert: '有一项待办，请登录查看。' } },
    });
    expect(store.settle).toHaveBeenCalledExactlyOnceWith(attempt, 'accepted');
    expect(getEventListeners(abort.signal, 'abort')).toHaveLength(0);
  });

  it('binds decryption to the configured app, current target and account, and requires PAF2', async () => {
    const { route, invoke, store, sender, protector } = await fixture();
    for (const substitution of [
      { generation: randomUUID() },
      { channel: { ...channel, topic: 'test.other' } },
      { ciphertext: Buffer.from('PAF1') },
      { installation: { ...installation, accountId: randomUUID() } },
    ]) {
      store.begin.mockResolvedValueOnce({ ...route, ...substitution });
      await invoke();
      expect(store.settle).toHaveBeenLastCalledWith(attempt, 'not_performed');
    }
    expect(protector.revealString).toHaveBeenCalledOnce();
    expect(store.authorizeSend).not.toHaveBeenCalled();
    expect(sender).not.toHaveBeenCalled();
  });

  it('checks authority after decryption and honors cancellation until the send boundary', async () => {
    const { route, invoke, store, sender, abort } = await fixture();
    store.authorizeSend.mockResolvedValueOnce(false);
    await invoke();
    expect(store.settle).toHaveBeenLastCalledWith(attempt, 'not_performed');
    store.begin.mockResolvedValueOnce(route);
    store.authorizeSend.mockImplementationOnce(async () => {
      abort.abort();
      return true;
    });
    await invoke();
    await invoke();
    expect(store.begin).toHaveBeenCalledTimes(2);
    expect(store.settle).toHaveBeenCalledTimes(2);
    expect(store.settle).toHaveBeenLastCalledWith(attempt, 'not_performed');
    expect(sender).not.toHaveBeenCalled();
  });

  it.each<PushSendResult>(['accepted', 'invalid_address', 'not_performed', 'unknown'])(
    'settles %s only against its original operation and generation',
    async (result) => {
      const { invoke, store, sender } = await fixture();
      sender.mockResolvedValueOnce(result);
      await invoke();
      expect(store.settle).toHaveBeenCalledExactlyOnceWith(attempt, result);
      await invoke();
      expect(sender).toHaveBeenCalledOnce();
    },
  );

  it.each(['accepted', 'invalid_address', 'not_performed', 'receipt_lost'] as const)(
    'settles a late %s on the same attempt after the caller disconnected',
    async (late) => {
      const { invoke, store, sender, abort } = await fixture();
      const receipt = deferred<PushSendResult>();
      sender.mockReturnValueOnce(receipt.promise);

      const delivery = invoke();
      await vi.waitFor(() => expect(sender).toHaveBeenCalledOnce());
      abort.abort();
      await delivery;
      expect(store.settle).toHaveBeenCalledExactlyOnceWith(attempt, 'unknown');
      expect(getEventListeners(abort.signal, 'abort')).toHaveLength(0);

      if (late === 'receipt_lost') receipt.reject(new Error('late failure'));
      else receipt.resolve(late);
      await setImmediate();
      await invoke();
      if (late === 'receipt_lost') expect(store.settle).toHaveBeenCalledOnce();
      else {
        expect(store.settle).toHaveBeenCalledTimes(2);
        expect(store.settle).toHaveBeenLastCalledWith(attempt, late);
      }
      expect(sender).toHaveBeenCalledOnce();
    },
  );

  it('preserves a definite receipt that arrives during a failed write of the unknown outcome', async () => {
    const { invoke, store, sender, abort } = await fixture();
    const receipt = deferred<PushSendResult>();
    const persistence = deferred<void>();
    sender.mockImplementationOnce(() => {
      abort.abort();
      return receipt.promise;
    });
    store.settle.mockReturnValueOnce(persistence.promise);

    const delivery = invoke();
    await vi.waitFor(() => expect(store.settle).toHaveBeenCalledOnce());
    receipt.resolve('accepted');
    await setImmediate();
    expect(store.settle).toHaveBeenCalledExactlyOnceWith(attempt, 'unknown');
    persistence.reject(new Error('connection lost'));
    await expect(delivery).rejects.toThrow(/^PUSH_ATTEMPT_UNAVAILABLE$/u);
    await setImmediate();
    expect(store.settle).toHaveBeenCalledTimes(2);
    expect(store.settle).toHaveBeenLastCalledWith(attempt, 'accepted');
    expect(sender).toHaveBeenCalledOnce();
  });

  it('quarantines a transport error and never retries a send when persisting its outcome fails', async () => {
    const { invoke, store, sender } = await fixture();
    sender.mockRejectedValueOnce(new Error(token));
    store.settle.mockRejectedValueOnce(new Error(token));
    await expect(invoke()).rejects.toThrow(/^PUSH_ATTEMPT_UNAVAILABLE$/u);
    expect(store.settle).toHaveBeenCalledExactlyOnceWith(attempt, 'unknown');
    await invoke();
    expect(sender).toHaveBeenCalledOnce();
  });

  it('never sends after uncertain authorization and redacts private store errors', async () => {
    const { invoke, store, sender } = await fixture();
    store.authorizeSend.mockRejectedValueOnce(new Error(token));
    await expect(invoke()).rejects.toThrow(/^PUSH_ATTEMPT_UNAVAILABLE$/u);
    await invoke();
    expect(sender).not.toHaveBeenCalled();
    expect(store.settle).not.toHaveBeenCalled();
  });
});
