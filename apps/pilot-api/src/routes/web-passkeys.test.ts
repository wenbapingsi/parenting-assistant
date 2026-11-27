import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { mapError } from '../http/errors.js';
import { registerWebPasskeys } from './web-passkeys.js';

const origin = new URL('https://localhost:3444');
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest();
const b64 = (data: Uint8Array) => Buffer.from(data).toString('base64url');

// Synthetic discoverable ES256 authenticator. Both ceremonies use the production WebAuthn verifier.
it('registers a verified Passkey, rejects incorrect assertions, and signs in again using the stored public key', async () => {
  const accountId = '018f2b6c-7a00-7000-8000-222222222222';
  const claimCode = randomBytes(32).toString('base64url');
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
    origin,
  );
  const post = (path: string, payload: Record<string, unknown>, cookie = '') =>
    app.inject({
      method: 'POST',
      url: '/pilot/v1/auth/passkeys/' + path,
      headers: { host: origin.host, cookie },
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
    const length = Buffer.alloc(2);
    length.writeUInt16BE(credentialId.length);
    const authData = Buffer.concat([
      hash('localhost'),
      Buffer.from([0x45, 0, 0, 0, 0]),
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
    const receipt = await post(
      'registration/verify',
      {
        challengeId: ceremony.challengeId,
        credential: {
          ...common,
          response: {
            attestationObject: b64(attestation),
            clientDataJSON: b64(
              Buffer.from(
                JSON.stringify({
                  type: 'webauthn.create',
                  challenge: ceremony.options.challenge,
                  origin: origin.origin,
                }),
              ),
            ),
          },
        },
      },
      ceremony.cookie,
    );
    expect(receipt.statusCode).toBe(201);
    const { recoveryCode } = receipt.json<{ recoveryCode: string }>();
    expect(registration).toMatchObject({
      credentialId: id,
      recovery: hash(recoveryCode).toString('hex'),
      claim: hash(claimCode).toString('hex'),
      publicKey: b64(cose),
      counter: 0,
    });
    expect((await post('registration/options', { claimCode })).statusCode).toBe(401);
    for (const [clientOrigin, rp, flags, status] of [
      ['https://localhost:1234', 'localhost', 5, 401],
      [origin.origin, 'another.invalid', 5, 401],
      [origin.origin, 'localhost', 1, 401],
      [origin.origin, 'localhost', 5, 201],
    ] as const) {
      const next = await start('authentication', {});
      const clientData = Buffer.from(
        JSON.stringify({
          type: 'webauthn.get',
          challenge: next.options.challenge,
          origin: clientOrigin,
        }),
      );
      const authenticatorData = Buffer.concat([hash(rp), Buffer.from([flags, 0, 0, 0, 1])]);
      const signature = sign(
        'sha256',
        Buffer.concat([authenticatorData, hash(clientData)]),
        privateKey,
      );
      const response = await post(
        'authentication/verify',
        {
          challengeId: next.challengeId,
          credential: {
            ...common,
            response: {
              authenticatorData: b64(authenticatorData),
              clientDataJSON: b64(clientData),
              signature: b64(signature),
              userHandle: ceremony.options.user!.id,
            },
          },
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
