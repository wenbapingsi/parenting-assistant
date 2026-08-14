import { describe, expect, it } from 'vitest';

import {
  FieldProtectionIntegrityError,
  InvalidFieldProtectionKeyError,
  NodeAes256GcmFieldProtector,
  fieldProtectorFromBase64Url,
} from './index.js';

const key = Uint8Array.from({ length: 32 }, (_value, index) => index + 1);
const context = {
  purpose: 'channel-message-body:v1',
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000003',
  channel: 'mock_wechat',
  recordId: '00000000-0000-7000-8000-000000000002',
  fieldName: 'body',
  relatedRecordIds: ['00000000-0000-7000-8000-000000000004'],
} as const;

describe('Node AES-GCM field protector', () => {
  it('round-trips UTF-8 with randomized ciphertext and no plaintext bytes', async () => {
    const protector = new NodeAes256GcmFieldProtector(key);
    const plaintext = '宝宝今天睡了 2 小时';

    const first = await protector.protectString(plaintext, context);
    const second = await protector.protectString(plaintext, context);

    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false);
    expect(Buffer.from(first).includes(Buffer.from(plaintext, 'utf8'))).toBe(false);
    await expect(protector.revealString(first, context)).resolves.toBe(plaintext);
  });

  it('rejects ciphertext tampering and AAD substitution with a fixed safe error', async () => {
    const protector = new NodeAes256GcmFieldProtector(key);
    const ciphertext = await protector.protectString('private', context);
    const tampered = Uint8Array.from(ciphertext);
    const finalIndex = tampered.length - 1;
    tampered[finalIndex] = (tampered[finalIndex] ?? 0) ^ 1;

    await expect(protector.revealString(tampered, context)).rejects.toBeInstanceOf(
      FieldProtectionIntegrityError,
    );
    await expect(
      protector.revealString(ciphertext, { ...context, purpose: 'different-purpose:v1' }),
    ).rejects.toBeInstanceOf(FieldProtectionIntegrityError);
    for (const substituted of [
      { ...context, householdId: '00000000-0000-7000-8000-000000000099' },
      { ...context, memberId: '00000000-0000-7000-8000-000000000099' },
      { ...context, channel: 'other_channel' },
      { ...context, recordId: '00000000-0000-7000-8000-000000000099' },
      { ...context, fieldName: 'normalizedBody' },
      { ...context, relatedRecordIds: ['00000000-0000-7000-8000-000000000099'] },
    ]) {
      await expect(protector.revealString(ciphertext, substituted)).rejects.toBeInstanceOf(
        FieldProtectionIntegrityError,
      );
    }
  });

  it('creates deterministic, purpose-separated keyed fingerprints', async () => {
    const protector = new NodeAes256GcmFieldProtector(key);

    const first = await protector.keyedFingerprint('external-user', 'channel-address:v1');
    const duplicate = await protector.keyedFingerprint('external-user', 'channel-address:v1');
    const separated = await protector.keyedFingerprint('external-user', 'payload:v1');

    expect(first).toMatch(/^[0-9a-f]{64}$/u);
    expect(duplicate).toBe(first);
    expect(separated).not.toBe(first);
    expect(first).not.toContain('external-user');
  });

  it('requires exactly one unpadded 32-byte base64url key', () => {
    const encoded = Buffer.from(key).toString('base64url');
    const zeroKey = Buffer.alloc(32).toString('base64url');
    expect(fieldProtectorFromBase64Url(encoded)).toBeInstanceOf(NodeAes256GcmFieldProtector);
    expect(() => fieldProtectorFromBase64Url('short')).toThrow(InvalidFieldProtectionKeyError);
    expect(zeroKey.endsWith('A')).toBe(true);
    for (const nonCanonicalSuffix of ['B', 'C', 'D']) {
      expect(() =>
        fieldProtectorFromBase64Url(`${zeroKey.slice(0, -1)}${nonCanonicalSuffix}`),
      ).toThrow(InvalidFieldProtectionKeyError);
    }
    expect(() => new NodeAes256GcmFieldProtector(new Uint8Array(31))).toThrow(
      InvalidFieldProtectionKeyError,
    );
  });
});
