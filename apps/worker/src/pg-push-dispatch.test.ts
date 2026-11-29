import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { PgPushAttemptStore } from './pg-push-dispatch.js';

const installation = {
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000002',
  accountId: randomUUID(),
  installationId: randomUUID(),
};
const attempt = {
  jobId: randomUUID(),
  sourceVersion: 2,
  leaseToken: randomUUID(),
  targetId: randomUUID(),
  attempt: 1,
  operationId: randomUUID(),
};
const route = {
  installation,
  generation: attempt.targetId,
  channel: { environment: 'sandbox', topic: 'test.reminder' },
  ciphertext: Buffer.from('synthetic').toString('hex'),
};

it('binds the push route to the configured household and target generation before returning ciphertext', async () => {
  const query = vi.fn();
  const store = new PgPushAttemptStore({ query }, installation.householdId);
  const args = [
    attempt.jobId,
    attempt.attempt,
    attempt.leaseToken,
    attempt.operationId,
    attempt.sourceVersion,
    attempt.targetId,
  ];
  query.mockResolvedValueOnce({ rows: [{ value: route }] });
  await expect(store.begin(attempt)).resolves.toEqual({
    ...route,
    ciphertext: Buffer.from('synthetic'),
  });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('pa_push_begin('), args);
  for (const changed of [
    { installation: { ...installation, householdId: installation.memberId } },
    { generation: randomUUID() },
    { ciphertext: 'aabbNOT-HEX' },
  ]) {
    query.mockResolvedValueOnce({ rows: [{ value: { ...route, ...changed } }] });
    await expect(store.begin(attempt)).rejects.toThrow('PUSH_ROUTE_INVALID');
  }
  query.mockResolvedValueOnce({ rows: [{ value: null }] });
  await expect(store.begin(attempt)).resolves.toBeNull();
  query.mockResolvedValueOnce({ rows: [{ value: false }] });
  await expect(store.authorizeSend(attempt)).resolves.toBe(false);
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('pa_push_authorize_send('), args);
  query.mockResolvedValueOnce({ rows: [{ value: false }] });
  await expect(store.settle(attempt, 'accepted')).rejects.toThrow('PUSH_SETTLEMENT_UNAVAILABLE');
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('pa_push_settle('), [
    ...args,
    'accepted',
  ]);
});
