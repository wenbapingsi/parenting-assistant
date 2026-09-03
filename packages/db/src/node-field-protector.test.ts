import { describe, expect, it, vi } from 'vitest';

import {
  FieldProtectionIntegrityError,
  InvalidFieldProtectionKeyError,
  NodeAes256GcmFieldProtector,
  NodeAes256GcmKeyringFieldProtector,
  fieldProtectorFromBase64Url,
  fieldProtectorKeyringFromBase64Url,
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

  it('preserves the pre-keyring PAF1 and fingerprint compatibility vector', async () => {
    const protector = new NodeAes256GcmFieldProtector(key);
    const historicalPaf1 = Buffer.from(
      'UEFGMQABAgMEBQYHCAkKC5FsruGBVMDZUC9cSCf_HDZS7CASf7-TXAeVayXbEGd_LaHoBF49-jIvM7k',
      'base64url',
    );

    await expect(protector.revealString(historicalPaf1, context)).resolves.toBe(
      '宝宝今天睡了 2 小时',
    );
    await expect(protector.keyedFingerprint('external-user', 'channel-address:v1')).resolves.toBe(
      'cadc793b792cf0415c04704657c648fd9f22ca215cd551f4ff8137ecb782be3b',
    );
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

describe('Node AES-GCM keyring field protector', () => {
  const legacyKey = Uint8Array.from({ length: 32 }, (_value, index) => index + 11);
  const activeKey = Uint8Array.from({ length: 32 }, (_value, index) => 255 - index);

  it('is exact-branded, clears every derived key once, and fails closed after disposal', async () => {
    const protector = keyringProtector();
    const ciphertext = await protector.protectString('disposal fixture', context);
    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(protector)).toBe(true);
    expect(
      NodeAes256GcmKeyringFieldProtector.isRuntimeInstance({
        activeKeyId: protector.activeKeyId,
        fingerprintKeyId: protector.fingerprintKeyId,
        protectString: protector.protectString.bind(protector),
        revealString: protector.revealString.bind(protector),
        keyedFingerprint: protector.keyedFingerprint.bind(protector),
        dispose: protector.dispose.bind(protector),
      }),
    ).toBe(false);
    expect(
      NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(
        Object.create(NodeAes256GcmKeyringFieldProtector.prototype),
      ),
    ).toBe(false);

    const fill = vi.spyOn(Buffer.prototype, 'fill');
    protector.dispose();
    expect(fill).toHaveBeenCalledTimes(4);
    expect(fill.mock.calls.every(([value]) => value === 0)).toBe(true);
    fill.mockClear();
    protector.dispose();
    expect(fill).not.toHaveBeenCalled();
    fill.mockRestore();

    expect(NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(protector)).toBe(false);
    await expect(protector.protectString('private', context)).rejects.toEqual(
      new InvalidFieldProtectionKeyError(),
    );
    await expect(protector.revealString(ciphertext, context)).rejects.toEqual(
      new InvalidFieldProtectionKeyError(),
    );
    await expect(protector.keyedFingerprint('private', 'purpose:v1')).rejects.toEqual(
      new InvalidFieldProtectionKeyError(),
    );
  });

  it('clears partially derived material when key derivation fails during construction', () => {
    const originalFrom = Buffer.from.bind(Buffer);
    const fill = vi.spyOn(Buffer.prototype, 'fill');
    const from = vi.spyOn(Buffer, 'from');
    from.mockImplementation(((value: Parameters<typeof Buffer.from>[0], ...args: unknown[]) => {
      if (value === 'hmac-sha256') throw new Error('injected HKDF preparation failure');
      return Reflect.apply(originalFrom, Buffer, [value, ...args]) as Buffer;
    }) as typeof Buffer.from);

    expect(
      () =>
        new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'enc-2026-01',
          fingerprintKeyId: 'enc-2026-01',
          keys: [{ keyId: 'enc-2026-01', masterKey: legacyKey }],
        }),
    ).toThrow(new InvalidFieldProtectionKeyError());
    expect(fill.mock.calls.filter(([value]) => value === 0)).toHaveLength(2);
    expect(JSON.stringify(fill.mock.calls)).not.toContain('injected HKDF preparation failure');

    from.mockRestore();
    fill.mockRestore();
  });

  it('writes PAF2 with the active key ID and authenticates the serialized header and context', async () => {
    const protector = keyringProtector({ activeKeyId: 'enc-2026-02' });
    const ciphertext = await protector.protectString('合成宝宝资料', context);
    const envelope = Buffer.from(ciphertext);
    const keyIdLength = envelope[4];

    expect(envelope.subarray(0, 4).toString('ascii')).toBe('PAF2');
    expect(keyIdLength).toBe('enc-2026-02'.length);
    expect(envelope.subarray(5, 5 + (keyIdLength ?? 0)).toString('ascii')).toBe('enc-2026-02');
    await expect(protector.revealString(ciphertext, context)).resolves.toBe('合成宝宝资料');
    await expect(
      protector.revealString(ciphertext, { ...context, fieldName: 'differentField' }),
    ).rejects.toBeInstanceOf(FieldProtectionIntegrityError);

    const changedHeader = Uint8Array.from(ciphertext);
    changedHeader[5] = 'x'.charCodeAt(0);
    await expect(protector.revealString(changedHeader, context)).rejects.toBeInstanceOf(
      FieldProtectionIntegrityError,
    );
  });

  it('decrypts PAF2 by exact key ID across active-key rotation and fails after key removal', async () => {
    const beforeRotation = keyringProtector({ activeKeyId: 'enc-2026-01' });
    const oldCiphertext = await beforeRotation.protectString('rotation fixture', context);
    const afterRotation = keyringProtector({ activeKeyId: 'enc-2026-02' });
    const newCiphertext = await afterRotation.protectString('new fixture', context);

    await expect(afterRotation.revealString(oldCiphertext, context)).resolves.toBe(
      'rotation fixture',
    );
    expect(Buffer.from(newCiphertext).subarray(5, 16).toString('ascii')).toBe('enc-2026-02');

    const withoutLegacyKey = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'enc-2026-02',
      fingerprintKeyId: 'enc-2026-02',
      keys: [{ keyId: 'enc-2026-02', masterKey: activeKey }],
    });
    await expect(withoutLegacyKey.revealString(oldCiphertext, context)).rejects.toBeInstanceOf(
      FieldProtectionIntegrityError,
    );
  });

  it('rejects a substituted PAF2 key ID even when the replacement uses identical key material', async () => {
    const original = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'enc-a',
      fingerprintKeyId: 'enc-a',
      keys: [{ keyId: 'enc-a', masterKey: activeKey }],
    });
    const replacement = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'enc-b',
      fingerprintKeyId: 'enc-b',
      keys: [{ keyId: 'enc-b', masterKey: activeKey }],
    });
    const substituted = Buffer.from(await original.protectString('authenticated header', context));
    Buffer.from('enc-b', 'ascii').copy(substituted, 5);

    await expect(replacement.revealString(substituted, context)).rejects.toBeInstanceOf(
      FieldProtectionIntegrityError,
    );
  });

  it('reads PAF1 only through the one explicit legacy key without AAD or key fallback', async () => {
    const legacyProtector = new NodeAes256GcmFieldProtector(legacyKey);
    const paf1 = await legacyProtector.protectString('legacy fixture', context);
    expect(Buffer.from(paf1).subarray(0, 4).toString('ascii')).toBe('PAF1');

    const selectedLegacy = keyringProtector({
      activeKeyId: 'enc-2026-02',
      paf1DecryptionKeyId: 'enc-2026-01',
    });
    await expect(selectedLegacy.revealString(paf1, context)).resolves.toBe('legacy fixture');
    await expect(
      selectedLegacy.revealString(paf1, { ...context, purpose: 'other-purpose:v1' }),
    ).rejects.toBeInstanceOf(FieldProtectionIntegrityError);

    const noLegacySelection = keyringProtector({ activeKeyId: 'enc-2026-02' });
    await expect(noLegacySelection.revealString(paf1, context)).rejects.toBeInstanceOf(
      FieldProtectionIntegrityError,
    );

    const wrongLegacySelection = keyringProtector({
      activeKeyId: 'enc-2026-02',
      paf1DecryptionKeyId: 'enc-2026-02',
    });
    await expect(wrongLegacySelection.revealString(paf1, context)).rejects.toBeInstanceOf(
      FieldProtectionIntegrityError,
    );
  });

  it('keeps fingerprints stable across encryption rotation only when the fingerprint key stays fixed', async () => {
    const legacyProtector = new NodeAes256GcmFieldProtector(legacyKey);
    const rotatedEncryption = keyringProtector({
      activeKeyId: 'enc-2026-02',
      fingerprintKeyId: 'enc-2026-01',
    });
    const switchedFingerprint = keyringProtector({
      activeKeyId: 'enc-2026-02',
      fingerprintKeyId: 'enc-2026-02',
    });
    const plaintext = 'synthetic-external-user';
    const purpose = 'channel-address:v1';

    const legacy = await legacyProtector.keyedFingerprint(plaintext, purpose);
    await expect(rotatedEncryption.keyedFingerprint(plaintext, purpose)).resolves.toBe(legacy);
    await expect(switchedFingerprint.keyedFingerprint(plaintext, purpose)).resolves.not.toBe(
      legacy,
    );
  });

  it('rejects non-canonical IDs, unknown references, duplicate IDs and duplicate key material', () => {
    for (const keyId of ['', 'Enc-2026', 'enc.2026', `k${'a'.repeat(31)}`]) {
      expect(
        () =>
          new NodeAes256GcmKeyringFieldProtector({
            activeKeyId: keyId,
            fingerprintKeyId: 'enc-2026-01',
            keys: [{ keyId: 'enc-2026-01', masterKey: legacyKey }],
          }),
      ).toThrow(InvalidFieldProtectionKeyError);
    }
    expect(
      () =>
        new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'missing',
          fingerprintKeyId: 'enc-2026-01',
          keys: [{ keyId: 'enc-2026-01', masterKey: legacyKey }],
        }),
    ).toThrow(InvalidFieldProtectionKeyError);
    expect(
      () =>
        new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'enc-2026-01',
          fingerprintKeyId: 'enc-2026-01',
          keys: [
            { keyId: 'enc-2026-01', masterKey: legacyKey },
            { keyId: 'enc-2026-01', masterKey: activeKey },
          ],
        }),
    ).toThrow(InvalidFieldProtectionKeyError);
    expect(
      () =>
        new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'enc-2026-01',
          fingerprintKeyId: 'enc-2026-01',
          keys: [
            { keyId: 'enc-2026-01', masterKey: legacyKey },
            { keyId: 'enc-2026-02', masterKey: Uint8Array.from(legacyKey) },
          ],
        }),
    ).toThrow(InvalidFieldProtectionKeyError);
  });

  it('rejects additional constructor and factory fields and non-canonical base64url keys', () => {
    expect(
      () =>
        new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'enc-2026-01',
          fingerprintKeyId: 'enc-2026-01',
          keys: [{ keyId: 'enc-2026-01', masterKey: legacyKey }],
          unexpected: true,
        } as never),
    ).toThrow(InvalidFieldProtectionKeyError);
    expect(
      () =>
        new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'enc-2026-01',
          fingerprintKeyId: 'enc-2026-01',
          keys: [{ keyId: 'enc-2026-01', masterKey: legacyKey, unexpected: true }],
        } as never),
    ).toThrow(InvalidFieldProtectionKeyError);
    const keysWithAdditionalField = [{ keyId: 'enc-2026-01', masterKey: legacyKey }];
    Object.defineProperty(keysWithAdditionalField, 'unexpected', { value: true });
    expect(
      () =>
        new NodeAes256GcmKeyringFieldProtector({
          activeKeyId: 'enc-2026-01',
          fingerprintKeyId: 'enc-2026-01',
          keys: keysWithAdditionalField,
        }),
    ).toThrow(InvalidFieldProtectionKeyError);

    const encodedLegacy = Buffer.from(legacyKey).toString('base64url');
    const fromFactory = fieldProtectorKeyringFromBase64Url({
      activeKeyId: 'enc-2026-01',
      fingerprintKeyId: 'enc-2026-01',
      paf1DecryptionKeyId: 'enc-2026-01',
      keys: [{ keyId: 'enc-2026-01', masterKey: encodedLegacy }],
    });
    expect(fromFactory).toBeInstanceOf(NodeAes256GcmKeyringFieldProtector);
    expect(() =>
      fieldProtectorKeyringFromBase64Url({
        activeKeyId: 'enc-2026-01',
        fingerprintKeyId: 'enc-2026-01',
        keys: [{ keyId: 'enc-2026-01', masterKey: `${encodedLegacy}=` }],
      }),
    ).toThrow(InvalidFieldProtectionKeyError);
    expect(() =>
      fieldProtectorKeyringFromBase64Url({
        activeKeyId: 'enc-2026-01',
        fingerprintKeyId: 'enc-2026-01',
        keys: [{ keyId: 'enc-2026-01', masterKey: encodedLegacy }],
        unexpected: true,
      } as never),
    ).toThrow(InvalidFieldProtectionKeyError);
  });

  function keyringProtector(
    overrides: Readonly<{
      activeKeyId?: string;
      fingerprintKeyId?: string;
      paf1DecryptionKeyId?: string;
    }> = {},
  ): NodeAes256GcmKeyringFieldProtector {
    return new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: overrides.activeKeyId ?? 'enc-2026-01',
      fingerprintKeyId: overrides.fingerprintKeyId ?? 'enc-2026-01',
      ...(overrides.paf1DecryptionKeyId === undefined
        ? {}
        : { paf1DecryptionKeyId: overrides.paf1DecryptionKeyId }),
      keys: [
        { keyId: 'enc-2026-01', masterKey: legacyKey },
        { keyId: 'enc-2026-02', masterKey: activeKey },
      ],
    });
  }
});
