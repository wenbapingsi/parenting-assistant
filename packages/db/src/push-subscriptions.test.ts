import { describe, expect, it, vi } from 'vitest';
import type { PrincipalTransactionPort } from './index.js';
import {
  NodeAes256GcmFieldProtector,
  NodeAes256GcmKeyringFieldProtector,
} from './node-field-protector.js';
import { PushSubscriptions, pushTokenContext, type PushChannel } from './push-subscriptions.js';

const identity = {
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000002',
  accountId: '00000000-0000-4000-8000-000000000003',
  installationId: '00000000-0000-4000-8000-000000000004',
};
const another = '00000000-0000-4000-8000-000000000005';
const channel: PushChannel = { environment: 'sandbox', topic: 'test.example.app' };
const input = { expectedGeneration: null, deviceToken: 'aB'.repeat(32), consent: true } as const;
const masterKey = Buffer.alloc(32, 7);

function fixture() {
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'key1',
    fingerprintKeyId: 'key1',
    keys: [{ keyId: 'key1', masterKey }],
  });
  const query = vi.fn();
  const transactions: PrincipalTransactionPort = {
    async withPrincipalTransaction(scope, action) {
      expect(scope).toEqual({ householdId: identity.householdId, memberId: identity.memberId });
      return action({ query });
    },
  };
  const service = new PushSubscriptions(transactions, protector, channel);
  return { protector, service, query, transactions };
}

describe('private push subscriptions', () => {
  it('seals the normalized variable-length token to its exact owner, channel and generation; returns only a receipt', async () => {
    const { protector, service, query } = fixture();
    query.mockImplementation(async (_statement: string, args: unknown[]) => ({
      rows: [{ binding: { generation: args[7], active: true } }],
    }));
    for (const deviceToken of [input.deviceToken, '89'.repeat(141)]) {
      const result = await service.register(identity, { ...input, deviceToken });
      const [statement, args] = query.mock.lastCall as [
        string,
        [string, string, string, string, string, string, null, string, Buffer, Buffer],
      ];
      const [
        household,
        member,
        account,
        installation,
        environment,
        topic,
        expected,
        issued,
        fp,
        ciphertext,
      ] = args;
      expect(statement).toContain('pa_push_register(');
      expect([household, member, account, installation, environment, topic, expected]).toEqual([
        identity.householdId,
        identity.memberId,
        identity.accountId,
        identity.installationId,
        channel.environment,
        channel.topic,
        null,
      ]);
      expect(result).toEqual({ generation: issued, active: true });
      expect(fp).toHaveLength(32);
      expect(args).not.toContain(deviceToken.toLowerCase());
      expect(ciphertext.subarray(0, 4).toString('ascii')).toBe('PAF2');
      expect(ciphertext.includes(Buffer.from(deviceToken.toLowerCase()))).toBe(false);
      const context = pushTokenContext(identity, channel, issued);
      await expect(protector.revealString(ciphertext, context)).resolves.toBe(
        deviceToken.toLowerCase(),
      );
      for (const substitution of [
        { householdId: another },
        { memberId: another },
        { accountId: another },
        { installationId: another },
      ])
        await expect(
          protector.revealString(
            ciphertext,
            pushTokenContext({ ...identity, ...substitution }, channel, issued),
          ),
        ).rejects.toThrow();
      for (const mismatch of [
        pushTokenContext(identity, { ...channel, environment: 'production' }, issued),
        pushTokenContext(identity, { ...channel, topic: 'test.another.app' }, issued),
        pushTokenContext(identity, channel, another),
      ])
        await expect(protector.revealString(ciphertext, mismatch)).rejects.toThrow();
    }
  });

  it('deduplicates addresses across installations in the same channel and separates environment and app', async () => {
    const { protector, transactions, query } = fixture();
    query.mockResolvedValue({ rows: [{ binding: { generation: another, active: true } }] });
    async function fingerprint(route: PushChannel, token: string, id: string) {
      await new PushSubscriptions(transactions, protector, route).register(
        { ...identity, installationId: id },
        { ...input, deviceToken: token },
      );
      return (query.mock.lastCall?.[1] as unknown[])[8];
    }
    const original = await fingerprint(channel, 'abcd', another);
    expect(await fingerprint(channel, 'ABCD', identity.installationId)).toEqual(original);
    expect(
      await fingerprint({ ...channel, environment: 'production' }, 'abcd', another),
    ).not.toEqual(original);
    expect(await fingerprint({ ...channel, topic: 'test.other' }, 'abcd', another)).not.toEqual(
      original,
    );
    expect(await fingerprint(channel, '1234', another)).not.toEqual(original);
  });

  it('forwards the expected generation and withholds stale or inaccessible bindings', async () => {
    const { service, query } = fixture();
    query.mockResolvedValue({ rows: [{ binding: null }] });
    await expect(service.binding(identity)).resolves.toBeNull();
    await expect(
      service.register(identity, { ...input, expectedGeneration: another }),
    ).rejects.toThrow('PUSH_SUBSCRIPTION_UNAVAILABLE');
    expect((query.mock.lastCall?.[1] as readonly unknown[])[6]).toBe(another);
    await expect(service.withdraw(identity, another)).rejects.toThrow(
      'PUSH_SUBSCRIPTION_UNAVAILABLE',
    );
    const revoked = { generation: identity.installationId, active: false };
    query.mockResolvedValue({ rows: [{ binding: revoked }] });
    await expect(service.withdraw(identity, another)).resolves.toEqual(revoked);
    expect(query.mock.lastCall?.[0]).toContain('pa_push_revoke(');
    expect(query.mock.lastCall?.[1]).toEqual([
      identity.householdId,
      identity.memberId,
      identity.accountId,
      identity.installationId,
      channel.environment,
      channel.topic,
      another,
    ]);
    await expect(service.binding(identity)).resolves.toEqual(revoked);
  });

  it('rejects invalid inputs, absent consent or legacy encryption before writing a binding', async () => {
    const { transactions, service, query, protector } = fixture();
    for (const deviceToken of ['', '0', 'xy', '00 ', 'aa'.repeat(1025)]) {
      await expect(service.register(identity, { ...input, deviceToken })).rejects.toThrow(
        'PUSH_REGISTRATION_INVALID',
      );
    }
    await expect(service.register(identity, { ...input, consent: false as true })).rejects.toThrow(
      'PUSH_REGISTRATION_INVALID',
    );
    await expect(
      service.register(identity, { ...input, expectedGeneration: 'invalid' }),
    ).rejects.toThrow('PUSH_REGISTRATION_INVALID');
    await expect(service.withdraw(identity, 'invalid')).rejects.toThrow('PUSH_GENERATION_INVALID');
    await expect(service.binding({ ...identity, accountId: 'invalid' })).rejects.toThrow(
      'PUSH_INSTALLATION_INVALID',
    );
    expect(
      () => new PushSubscriptions(transactions, protector, { ...channel, topic: 'invalid path' }),
    ).toThrow('PUSH_CHANNEL_INVALID');
    await expect(
      new PushSubscriptions(
        transactions,
        new NodeAes256GcmFieldProtector(masterKey),
        channel,
      ).register(identity, input),
    ).rejects.toThrow('PUSH_TOKEN_PROTECTION_INVALID');
    expect(query).not.toHaveBeenCalled();
  });
});
