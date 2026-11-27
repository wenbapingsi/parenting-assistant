import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { mapError } from '../http/errors.js';
import { registerWebPasskeys } from './web-passkeys.js';

const origin = new URL('https://localhost:3444');
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest();
const b64 = (data: Uint8Array) => Buffer.from(data).toString('base64url');

function testPasskey() {
  const credentialId = randomBytes(32);
  const id = b64(credentialId);
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x!, 'base64url')],
      [-3, Buffer.from(jwk.y!, 'base64url')],
    ]),
  );
  function registrationResponse(
    challenge: string,
    clientOrigin = origin.origin,
    rp = 'localhost',
    flags = 0x45,
  ) {
    const length = Buffer.alloc(2);
    length.writeUInt16BE(credentialId.length);
    const authData = Buffer.concat([
      hash(rp),
      Buffer.from([flags, 0, 0, 0, 0]),
      Buffer.alloc(16),
      length,
      credentialId,
      cose,
    ]);
    const attestation = isoCBOR.encode(
      new Map<string, string | Map<never, never> | Uint8Array>([
        ['fmt', 'none'],
        ['attStmt', new Map<never, never>()],
        ['authData', authData],
      ]),
    );
    const common = { id, rawId: id, type: 'public-key', clientExtensionResults: {} };
    return {
      ...common,
      response: {
        attestationObject: b64(attestation),
        clientDataJSON: b64(
          Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: clientOrigin })),
        ),
      },
    };
  }
  function assertionResponse(
    challenge: string,
    userHandle?: string,
    clientOrigin = origin.origin,
    rp = 'localhost',
    flags = 5,
  ) {
    const clientData = Buffer.from(
      JSON.stringify({ type: 'webauthn.get', challenge, origin: clientOrigin }),
    );
    const authenticatorData = Buffer.concat([hash(rp), Buffer.from([flags, 0, 0, 0, 1])]);
    const signature = sign(
      'sha256',
      Buffer.concat([authenticatorData, hash(clientData)]),
      privateKey,
    );
    return {
      id,
      rawId: id,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        authenticatorData: b64(authenticatorData),
        clientDataJSON: b64(clientData),
        signature: b64(signature),
        ...(userHandle && { userHandle }),
      },
    };
  }
  return { id, cose, assertionResponse, registrationResponse };
}

// Synthetic discoverable ES256 authenticator. Both ceremonies use the production WebAuthn verifier.
const sites = [origin, new URL('https://members.example.test:8443')];
it.each(sites)('registers and authenticates only at %s', async (site) => {
  const accountId = '018f2b6c-7a00-7000-8000-222222222222';
  const claimCode = randomBytes(32).toString('base64url');
  const { id, assertionResponse, cose, registrationResponse } = testPasskey();
  const app = Fastify();
  app.setErrorHandler((error, _request, reply) => {
    const { statusCode, payload } = mapError(error);
    return reply.code(statusCode).send(payload);
  });
  let registration: Record<string, unknown> | undefined;
  let login: Record<string, unknown> | undefined;
  registerWebPasskeys(
    app,
    {
      webPasskey: async (action, args) => {
        switch (action) {
          case 'claim':
            return !registration && args['claim'] === hash(claimCode).toString('hex')
              ? { accountId }
              : null;
          case 'register':
            registration = args;
            return { accountId };
          case 'credential':
            return registration?.['credentialId'] === args['credentialId']
              ? { ...registration, accountId }
              : null;
          case 'login':
            login = args;
            return { accountId };
          default:
            throw new Error('Unexpected operation');
        }
      },
    },
    site,
    site.hostname,
  );
  const post = (path: string, payload: Record<string, unknown>, cookie = '') =>
    app.inject({
      method: 'POST',
      url: '/pilot/v1/auth/passkeys/' + path,
      headers: { host: site.host, cookie },
      payload,
    });
  const start = async (path: string, payload: Record<string, unknown>) => {
    const res = await post(path + '/options', payload);
    expect(res.statusCode).toBe(200);
    const { options, challengeId } = res.json<{
      options: { challenge: string; user?: { id: string } };
      challengeId: string;
    }>();
    return { options, challengeId, cookie: String(res.headers['set-cookie']).split(';')[0]! };
  };
  try {
    const ceremony = await start('registration', { claimCode });
    const receipt = await post(
      'registration/verify',
      {
        challengeId: ceremony.challengeId,
        credential: registrationResponse(ceremony.options.challenge, site.origin, site.hostname),
      },
      ceremony.cookie,
    );
    expect(receipt.statusCode).toBe(201);
    const { recoveryCode } = receipt.json<{ recoveryCode: string }>();
    const sessionToken = receipt.cookies.find(
      (cookie) => cookie.name === '__Host-pa_pilot_session',
    )?.value;
    expect(sessionToken).toMatch(/^pk1\./u);
    expect(registration).toMatchObject({
      credentialId: id,
      recovery: hash(recoveryCode).toString('hex'),
      session: hash(
        site.hostname === 'localhost'
          ? sessionToken!
          : 'web-passkey-session\0' + site.origin + '\0' + sessionToken,
      ).toString('hex'),
      claim: hash(claimCode).toString('hex'),
      publicKey: b64(cose),
      counter: 0,
    });
    expect((await post('registration/options', { claimCode })).statusCode).toBe(401);
    for (const [clientOrigin, rp, flags, status] of [
      ['https://localhost:1234', site.hostname, 5, 401],
      [site.origin, 'another.invalid', 5, 401],
      [site.origin, site.hostname, 1, 401],
      [site.origin, site.hostname, 5, 201],
    ] as const) {
      const next = await start('authentication', {});
      const response = await post(
        'authentication/verify',
        {
          challengeId: next.challengeId,
          credential: assertionResponse(
            next.options.challenge,
            ceremony.options.user!.id,
            clientOrigin,
            rp,
            flags,
          ),
        },
        next.cookie,
      );
      expect(response.statusCode).toBe(status);
      if (status === 401) expect(login).toBeUndefined();
      else expect(response.json()).not.toHaveProperty('recoveryCode');
    }
    expect(login).toMatchObject({ credentialId: id, previousCounter: 0, counter: 1 });
  } finally {
    await app.close();
  }
});

it('binds recovery to its browser, purpose, deadline and original account before issuing a replacement', async () => {
  const accountId = '018f2b6c-7a00-7000-8000-222222222222';
  const recoveryCode = randomBytes(32).toString('base64url');
  let activeDigest = hash(recoveryCode).toString('hex');
  const app = Fastify();
  app.setErrorHandler((error, _request, reply) => {
    const { statusCode, payload } = mapError(error);
    return reply.code(statusCode).send(payload);
  });
  const commit = vi.fn((args: Record<string, unknown>) => {
    if (args['previousRecovery'] !== activeDigest || args['accountId'] !== accountId) return null;
    activeDigest = String(args['recovery']);
    return { accountId };
  });
  registerWebPasskeys(
    app,
    {
      webPasskey: async (action, args) => {
        if (action === 'recovery') return args['recovery'] === activeDigest ? { accountId } : null;
        if (action === 'recover') return commit(args);
        throw Error('Unexpected operation');
      },
    },
    origin,
  );
  const post = (path: string, payload: Record<string, unknown>, cookie = '') =>
    app.inject({
      method: 'POST',
      url: '/pilot/v1/auth/passkeys/' + path,
      headers: { host: origin.host, cookie },
      payload,
    });
  const begin = async () => {
    const res = await post('recovery/options', { recoveryCode });
    expect(res.statusCode).toBe(200);
    const { challengeId, options } = res.json<{
      challengeId: string;
      options: { challenge: string; user: { id: string } };
    }>();
    expect(options.user.id).toBe(b64(Buffer.from(accountId.replaceAll('-', ''), 'hex')));
    expect(res.json()).not.toHaveProperty('csrfToken');
    const cookie = String(res.headers['set-cookie']).split(';')[0]!;
    return { challengeId, challenge: options.challenge, cookie };
  };
  const { registrationResponse, id, cose } = testPasskey();
  try {
    const expired = await begin();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_001);
    try {
      expect(
        (
          await post(
            'recovery/verify',
            { challengeId: expired.challengeId, credential: {} },
            expired.cookie,
          )
        ).statusCode,
      ).toBe(401);
    } finally {
      clock.mockRestore();
    }
    for (const [clientOrigin, rp, flags] of [
      ['https://localhost:4555', 'localhost', 0x45],
      [origin.origin, 'another.invalid', 0x45],
      [origin.origin, 'localhost', 0x41],
    ] as const) {
      const attempt = await begin();
      const payload = {
        challengeId: attempt.challengeId,
        credential: registrationResponse(attempt.challenge, clientOrigin, rp, flags),
      };
      expect((await post('recovery/verify', payload, attempt.cookie)).statusCode).toBe(401);
      expect((await post('recovery/verify', payload, attempt.cookie)).statusCode).toBe(401);
    }
    const first = await begin();
    const parallel = await begin();
    const verified = {
      challengeId: first.challengeId,
      credential: registrationResponse(first.challenge),
    };
    expect((await post('recovery/verify', verified, parallel.cookie)).statusCode).toBe(401);
    expect((await post('registration/verify', verified, first.cookie)).statusCode).toBe(401);
    expect(commit).not.toHaveBeenCalled();
    const res = await post('recovery/verify', verified, first.cookie);
    expect(res.statusCode).toBe(201);
    const fresh = res.json<{ recoveryCode: string; csrfToken: string; expiresAt: string }>();
    expect(fresh.recoveryCode).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(fresh.recoveryCode).not.toBe(recoveryCode);
    expect(fresh.csrfToken).toBeTruthy();
    expect(commit).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId,
        credentialId: id,
        publicKey: b64(cose),
        previousRecovery: hash(recoveryCode).toString('hex'),
        recovery: hash(fresh.recoveryCode).toString('hex'),
      }),
    );
    expect(
      (
        await post(
          'recovery/verify',
          {
            challengeId: parallel.challengeId,
            credential: registrationResponse(parallel.challenge),
          },
          parallel.cookie,
        )
      ).statusCode,
    ).toBe(401);
    const rejected = await post('recovery/options', { recoveryCode });
    const unknown = await post('recovery/options', {
      recoveryCode: randomBytes(32).toString('base64url'),
    });
    expect(rejected.statusCode).toBe(401);
    expect(rejected.json()).toEqual(unknown.json());
    expect((await post('recovery/options', { recoveryCode: fresh.recoveryCode })).statusCode).toBe(
      200,
    );
    expect(commit).toHaveBeenCalledTimes(1);
    const deadline = Date.parse(String(commit.mock.calls[0]![0]['recoveryExpiresAt']));
    expect(deadline).toBeGreaterThan(Date.now());
    expect(deadline).toBeLessThanOrEqual(Date.now() + 120_000);
  } finally {
    await app.close();
  }
});

it('reissues only the signed-in owner’s code after a fresh assertion, preserving the session', async () => {
  const owner = testPasskey();
  const other = testPasskey();
  const accountId = '018f2b6c-7a00-7000-8000-222222222222';
  const token = 'pk1.' + randomBytes(32).toString('base64url');
  const session = hash(token).toString('hex');
  const csrf = (t: string) => b64(hash('web-passkey-csrf\0' + t));
  const app = Fastify();
  app.setErrorHandler((error, _request, reply) => {
    const { statusCode, payload } = mapError(error);
    return reply.code(statusCode).send(payload);
  });
  let generation = 4;
  const mutation = vi.fn((args: Record<string, unknown>) => {
    if (args['session'] !== session || args['generation'] !== generation) return null;
    generation++;
    return { accountId };
  });
  registerWebPasskeys(
    app,
    {
      webPasskey: async (action, args) => {
        if (action === 'replacement')
          return args['session'] === session
            ? {
                accountId,
                credentialId: owner.id,
                publicKey: b64(owner.cose),
                counter: 0,
                generation,
              }
            : null;
        if (action === 'replaceRecovery') return mutation(args);
        throw new Error('Unexpected operation');
      },
    },
    origin,
  );
  const post = (suffix: string, body: Record<string, unknown>, cookie = '', csrfToken = '') =>
    app.inject({
      method: 'POST',
      url: '/pilot/v1/auth/passkeys/' + suffix,
      headers: { host: origin.host, cookie, 'x-csrf-token': csrfToken },
      payload: body,
    });
  const sessionCookie = '__Host-pa_pilot_session=' + token;
  const begin = async () => {
    const start = await post('reissue/options', {}, sessionCookie, csrf(token));
    expect(start.statusCode).toBe(200);
    const { options, challengeId } = start.json<{
      options: { challenge: string; allowCredentials: { id: string }[] };
      challengeId: string;
    }>();
    expect(options.allowCredentials.map((c) => c.id)).toEqual([owner.id]);
    const browser = String(start.headers['set-cookie']).split(';')[0]!;
    return { challenge: options.challenge, challengeId, browser };
  };
  try {
    expect((await post('reissue/options', {})).statusCode).toBe(401);
    expect((await post('reissue/options', {}, sessionCookie)).statusCode).toBe(403);
    const forged = await begin();
    const payload = {
      challengeId: forged.challengeId,
      credential: { ...other.assertionResponse(forged.challenge), id: owner.id, rawId: owner.id },
    };
    expect(
      (await post('reissue/verify', payload, sessionCookie + '; ' + forged.browser, csrf(token)))
        .statusCode,
    ).toBe(401);
    const swapped = await begin();
    const secondToken = 'pk1.' + randomBytes(32).toString('base64url');
    expect(
      (
        await post(
          'reissue/verify',
          {
            challengeId: swapped.challengeId,
            credential: owner.assertionResponse(swapped.challenge),
          },
          '__Host-pa_pilot_session=' + secondToken + '; ' + swapped.browser,
          csrf(secondToken),
        )
      ).statusCode,
    ).toBe(401);
    expect(mutation).not.toHaveBeenCalled();
    const stale = await begin();
    generation++;
    expect(
      (
        await post(
          'reissue/verify',
          { challengeId: stale.challengeId, credential: owner.assertionResponse(stale.challenge) },
          sessionCookie + '; ' + stale.browser,
          csrf(token),
        )
      ).statusCode,
    ).toBe(401);
    const live = await begin();
    const body = {
      challengeId: live.challengeId,
      credential: owner.assertionResponse(live.challenge),
    };
    const cookies = sessionCookie + '; ' + live.browser;
    expect((await post('authentication/verify', body, cookies, csrf(token))).statusCode).toBe(401);
    expect((await post('reissue/verify', body, cookies)).statusCode).toBe(403);
    const result = await post('reissue/verify', body, cookies, csrf(token));
    expect(result.statusCode).toBe(200);
    const { recoveryCode } = result.json<{ recoveryCode: string }>();
    expect(Object.keys(result.json<Record<string, unknown>>())).toEqual(['recoveryCode']);
    expect(recoveryCode).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(mutation.mock.lastCall?.[0]).toMatchObject({
      session,
      accountId,
      credentialId: owner.id,
      publicKey: b64(owner.cose),
      previousCounter: 0,
      counter: 1,
      generation: 5,
      recovery: hash(recoveryCode).toString('hex'),
    });
    expect(result.headers['set-cookie']).not.toContain('__Host-pa_pilot_session');
    expect((await post('reissue/verify', body, cookies, csrf(token))).statusCode).toBe(401);
  } finally {
    await app.close();
  }
});
