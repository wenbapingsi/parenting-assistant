import { describe, expect, it } from 'vitest';

import { HmacLocalPilotSessionCodec } from './session-codec.js';

const AUDIENCE = 'https://127.0.0.1:3443';
const PRINCIPAL = Object.freeze({
  householdId: '018f2b6c-7a00-7000-8000-111111111111',
  memberId: '018f2b6c-7a00-7000-8000-222222222222',
});

describe('HmacLocalPilotSessionCodec', () => {
  it('issues a short audience-bound session and verifies its CSRF token', () => {
    const codec = codecAt('2026-08-28T00:00:00.000Z');
    const issued = codec.issue(PRINCIPAL);
    const authenticated = codec.authenticate(issued.sessionToken);

    expect(authenticated?.principal).toEqual(PRINCIPAL);
    expect(authenticated?.expiresAt).toBe('2026-08-28T00:10:00.000Z');
    expect(authenticated && codec.matchesCsrf(authenticated, issued.csrfToken)).toBe(true);
    expect(authenticated && codec.matchesCsrf(authenticated, 'A'.repeat(43))).toBe(false);
    expect(issued.sessionToken).not.toContain(PRINCIPAL.householdId);
    expect(issued.sessionToken).not.toContain(issued.csrfToken);
    codec.dispose();
  });

  it('rejects tampering, a different audience, expiry, noncanonical tokens and long TTLs', () => {
    const first = codecAt('2026-08-28T00:00:00.000Z');
    const issued = first.issue(PRINCIPAL);
    const parts = issued.sessionToken.split('.');
    const signature = parts[2] ?? '';
    const tampered = `${parts[0]}.${parts[1]}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;

    expect(first.authenticate(tampered)).toBeUndefined();
    expect(first.authenticate(`${issued.sessionToken}.extra`)).toBeUndefined();
    expect(
      codecAt('2026-08-28T00:00:00.000Z', 'https://127.0.0.1:3444').authenticate(
        issued.sessionToken,
      ),
    ).toBeUndefined();
    expect(codecAt('2026-08-28T00:10:00.000Z').authenticate(issued.sessionToken)).toBeUndefined();
    expect(
      () =>
        new HmacLocalPilotSessionCodec({
          signingKey: new Uint8Array(32),
          audience: AUDIENCE,
          ttlMs: 15 * 60 * 1_000 + 1,
        }),
    ).toThrow('TTL');
    first.dispose();
  });

  it('rotates session and CSRF secrets without extending the proof-authorized expiry', () => {
    let now = new Date('2026-08-28T00:00:00.000Z');
    let entropyByte = 1;
    const codec = new HmacLocalPilotSessionCodec({
      signingKey: new Uint8Array(32).fill(7),
      audience: AUDIENCE,
      now: () => now,
      entropy: (bytes) => new Uint8Array(bytes).fill(entropyByte++),
    });
    const issued = codec.issue(PRINCIPAL);
    const authenticated = codec.authenticate(issued.sessionToken);
    if (authenticated === undefined) throw new Error('Expected an authenticated session');

    now = new Date('2026-08-28T00:03:00.000Z');
    const rotated = codec.rotate(authenticated);
    const rotatedClaims = codec.authenticate(rotated.sessionToken);

    expect(rotated.sessionToken).not.toBe(issued.sessionToken);
    expect(rotated.csrfToken).not.toBe(issued.csrfToken);
    expect(rotated.expiresAt).toBe(issued.expiresAt);
    expect(rotatedClaims?.principal).toEqual(PRINCIPAL);
    expect(rotatedClaims && codec.matchesCsrf(rotatedClaims, rotated.csrfToken)).toBe(true);
    expect(rotatedClaims && codec.matchesCsrf(rotatedClaims, issued.csrfToken)).toBe(false);

    now = new Date(issued.expiresAt);
    expect(() => codec.rotate(authenticated)).toThrow('authenticated session is invalid');
    expect(() => codec.rotate({ ...authenticated, extra: true } as never)).toThrow(
      'session input is invalid',
    );
    codec.dispose();
  });

  it('copies and clears its owned signing key and fails closed after disposal', () => {
    const sourceKey = new Uint8Array(32).fill(9);
    const codec = new HmacLocalPilotSessionCodec({
      signingKey: sourceKey,
      audience: AUDIENCE,
      entropy,
    });
    sourceKey.fill(0);
    const issued = codec.issue(PRINCIPAL);
    expect(HmacLocalPilotSessionCodec.isRuntimeInstance(codec)).toBe(true);
    expect(
      HmacLocalPilotSessionCodec.isRuntimeInstance({
        issue: codec.issue.bind(codec),
        authenticate: codec.authenticate.bind(codec),
        matchesCsrf: codec.matchesCsrf.bind(codec),
      }),
    ).toBe(false);
    expect(
      HmacLocalPilotSessionCodec.isRuntimeInstance(
        Object.create(HmacLocalPilotSessionCodec.prototype),
      ),
    ).toBe(false);
    expect(codec.authenticate(issued.sessionToken)?.principal).toEqual(PRINCIPAL);

    codec.dispose();
    codec.dispose();
    expect(HmacLocalPilotSessionCodec.isRuntimeInstance(codec)).toBe(false);
    expect(() => codec.authenticate(issued.sessionToken)).toThrow('closed');
    expect(() => codec.issue(PRINCIPAL)).toThrow('closed');
    expect(() =>
      codec.rotate({
        principal: PRINCIPAL,
        sessionId: 'A'.repeat(22),
        csrfDigest: 'A'.repeat(43),
        expiresAt: '2026-08-28T00:10:00.000Z',
      }),
    ).toThrow('closed');
  });

  it('rejects option getters, extra keys and non-plain principal claims', () => {
    const getterOptions = Object.defineProperty({}, 'signingKey', {
      enumerable: true,
      get: () => new Uint8Array(32),
    });
    expect(() => new HmacLocalPilotSessionCodec(getterOptions as never)).toThrow(
      'input is invalid',
    );
    expect(
      () =>
        new HmacLocalPilotSessionCodec({
          signingKey: new Uint8Array(32),
          audience: AUDIENCE,
          extraCapability: true,
        } as never),
    ).toThrow('input is invalid');

    const codec = codecAt('2026-08-28T00:00:00.000Z');
    expect(() => codec.issue({ ...PRINCIPAL, unexpected: true } as never)).toThrow(
      'input is invalid',
    );
    codec.dispose();
  });
});

function codecAt(now: string, audience = AUDIENCE): HmacLocalPilotSessionCodec {
  return new HmacLocalPilotSessionCodec({
    signingKey: new Uint8Array(32).fill(7),
    audience,
    now: () => new Date(now),
    entropy,
  });
}

function entropy(bytes: number): Uint8Array {
  return new Uint8Array(bytes).fill(bytes);
}
