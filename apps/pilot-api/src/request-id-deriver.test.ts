import { describe, expect, it } from 'vitest';

import {
  HmacLocalPilotRequestIdDeriver,
  LOCAL_PILOT_REQUEST_ID_PURPOSE,
} from './request-id-deriver.js';

const PRINCIPAL = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-111111111111',
  memberId: '018f2b6c-7a00-7000-8000-222222222222',
});
const SPOUSE = Object.freeze({
  householdId: PRINCIPAL.householdId,
  memberId: '018f2b6c-7a00-7000-8000-333333333333',
});
const OTHER_HOUSEHOLD = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-444444444444',
  memberId: '018f2b6c-7a00-7000-8000-555555555555',
});
const IDEMPOTENCY_KEY = Buffer.alloc(32, 4).toString('base64url');
const KNOWN_COORDINATE = '3fb351fc-ee0f-7f97-bd2f-b5ac03c3590d';
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe('HmacLocalPilotRequestIdDeriver', () => {
  it('matches a fixed cross-process vector with canonical UUIDv7 version and variant bits', async () => {
    const first = deriver(8);
    const second = deriver(8);

    await expect(first.derive(PRINCIPAL, IDEMPOTENCY_KEY)).resolves.toBe(KNOWN_COORDINATE);
    await expect(second.derive(PRINCIPAL, IDEMPOTENCY_KEY)).resolves.toBe(KNOWN_COORDINATE);
    expect(KNOWN_COORDINATE).toMatch(UUID_V7_PATTERN);
    expect(KNOWN_COORDINATE[14]).toBe('7');
    expect(['8', '9', 'a', 'b']).toContain(KNOWN_COORDINATE[19]);
    // This stable HMAC field is opaque and deliberately differs from the
    // principal UUID timestamp. It is never evidence of event chronology.
    expect(KNOWN_COORDINATE.slice(0, 13)).not.toBe(PRINCIPAL.householdId.slice(0, 13));

    first.dispose();
    second.dispose();
  });

  it('binds every principal coordinate, client key and dedicated secret without linkable reuse', async () => {
    const first = deriver(8);
    const otherSecret = deriver(9);
    const changedClientKey = Buffer.alloc(32, 5).toString('base64url');
    const [own, replay, spouse, otherHousehold, swappedFrames, otherKey, otherSecretCoordinate] =
      await Promise.all([
        first.derive(PRINCIPAL, IDEMPOTENCY_KEY),
        first.derive({ ...PRINCIPAL }, IDEMPOTENCY_KEY),
        first.derive(SPOUSE, IDEMPOTENCY_KEY),
        first.derive(OTHER_HOUSEHOLD, IDEMPOTENCY_KEY),
        first.derive(
          { householdId: PRINCIPAL.memberId, memberId: PRINCIPAL.householdId },
          IDEMPOTENCY_KEY,
        ),
        first.derive(PRINCIPAL, changedClientKey),
        otherSecret.derive(PRINCIPAL, IDEMPOTENCY_KEY),
      ]);

    expect(replay).toBe(own);
    expect(
      new Set([own, spouse, otherHousehold, swappedFrames, otherKey, otherSecretCoordinate]).size,
    ).toBe(6);
    for (const coordinate of [
      own,
      spouse,
      otherHousehold,
      swappedFrames,
      otherKey,
      otherSecretCoordinate,
    ]) {
      expect(coordinate).toMatch(UUID_V7_PATTERN);
      expect(coordinate).not.toContain(PRINCIPAL.householdId);
      expect(coordinate).not.toContain(PRINCIPAL.memberId);
    }

    first.dispose();
    otherSecret.dispose();
  });

  it('copies its exact 32-byte key, zeroizes owned state on dispose and then fails closed', async () => {
    const source = new Uint8Array(32).fill(8);
    const requestIds = new HmacLocalPilotRequestIdDeriver({ derivationKey: source });
    source.fill(0);

    await expect(requestIds.derive(PRINCIPAL, IDEMPOTENCY_KEY)).resolves.toBe(KNOWN_COORDINATE);
    requestIds.dispose();
    requestIds.dispose();
    await expect(requestIds.derive(PRINCIPAL, IDEMPOTENCY_KEY)).rejects.toThrow('closed');
  });

  it('rejects structural lookalikes, forged prototypes, option accessors and non-exact keys', () => {
    const real = deriver(8);
    expect(real.purpose).toBe(LOCAL_PILOT_REQUEST_ID_PURPOSE);
    expect(Object.isFrozen(real)).toBe(true);
    expect(HmacLocalPilotRequestIdDeriver.isRuntimeInstance(real)).toBe(true);
    expect(
      HmacLocalPilotRequestIdDeriver.isRuntimeInstance({
        purpose: LOCAL_PILOT_REQUEST_ID_PURPOSE,
        derive: async () => KNOWN_COORDINATE,
        dispose: () => undefined,
      }),
    ).toBe(false);
    expect(
      HmacLocalPilotRequestIdDeriver.isRuntimeInstance(
        Object.create(HmacLocalPilotRequestIdDeriver.prototype),
      ),
    ).toBe(false);

    const getterOptions = Object.defineProperty({}, 'derivationKey', {
      enumerable: true,
      get: () => new Uint8Array(32),
    });
    expect(() => new HmacLocalPilotRequestIdDeriver(getterOptions as never)).toThrow(
      'input is invalid',
    );
    for (const options of [
      { derivationKey: new Uint8Array(31) },
      { derivationKey: new Uint8Array(33) },
      { derivationKey: new Uint8Array(32), extra: true },
    ]) {
      expect(() => new HmacLocalPilotRequestIdDeriver(options as never)).toThrow();
    }
    real.dispose();
    expect(HmacLocalPilotRequestIdDeriver.isRuntimeInstance(real)).toBe(false);
  });

  it('rejects noncanonical principals and decoded client keys before deriving', async () => {
    const requestIds = deriver(8);
    const principalGetter = Object.defineProperty({}, 'householdId', {
      enumerable: true,
      get: () => PRINCIPAL.householdId,
    });
    const badPrincipals = [
      { ...PRINCIPAL, extra: true },
      { ...PRINCIPAL, householdId: PRINCIPAL.householdId.toUpperCase() },
      { ...PRINCIPAL, memberId: 'not-a-uuid' },
      principalGetter,
    ];
    for (const principal of badPrincipals) {
      await expect(requestIds.derive(principal as never, IDEMPOTENCY_KEY)).rejects.toThrow();
    }

    for (const key of [
      Buffer.alloc(31).toString('base64url'),
      Buffer.alloc(33).toString('base64url'),
      `${IDEMPOTENCY_KEY.slice(0, -1)}=`,
      'not-canonical',
    ]) {
      await expect(requestIds.derive(PRINCIPAL, key)).rejects.toThrow('idempotency key is invalid');
    }
    await expect(requestIds.derive(PRINCIPAL, 123 as never)).rejects.toThrow(
      'idempotency key is invalid',
    );
    requestIds.dispose();
  });
});

function deriver(fill: number): HmacLocalPilotRequestIdDeriver {
  return new HmacLocalPilotRequestIdDeriver({ derivationKey: new Uint8Array(32).fill(fill) });
}
