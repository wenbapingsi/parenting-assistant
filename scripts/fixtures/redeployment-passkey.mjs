// Synthetic discoverable ES256 credential; the Web service verifies both WebAuthn ceremonies.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { URL } from 'node:url';
import { isoCBOR } from '@simplewebauthn/server/helpers';

export function createFixturePasskey(origin) {
  const hash = (data) => createHash('sha256').update(data).digest();
  const idBytes = randomBytes(32);
  const id = idBytes.toString('base64url');
  const rp = hash(new URL(origin).hostname);
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = isoCBOR.encode(
    new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x, 'base64url')],
      [-3, Buffer.from(jwk.y, 'base64url')],
    ]),
  );
  let userHandle;
  let counter = 0;

  return async function signIn(request, claimCode) {
    const create = typeof claimCode === 'string';
    const root = '/v1/auth/passkeys/' + (create ? 'registration' : 'authentication');
    const start = await request('POST', root + '/options', {}, create ? { claimCode } : {});
    assert.equal(start.status, 200);
    const { options, challengeId } = JSON.parse(start.body);
    const type = create ? 'webauthn.create' : 'webauthn.get';
    const clientData = Buffer.from(JSON.stringify({ type, challenge: options.challenge, origin }));
    const response = { clientDataJSON: clientData.toString('base64url') };
    const flags = Buffer.alloc(5);
    flags[0] = create ? 0x45 : 0x05;
    if (create) {
      userHandle = options.user.id;
      const length = Buffer.alloc(2);
      length.writeUInt16BE(idBytes.length);
      const authData = Buffer.concat([rp, flags, Buffer.alloc(16), length, idBytes, cose]);
      response.attestationObject = Buffer.from(
        isoCBOR.encode(
          new Map([
            ['fmt', 'none'],
            ['attStmt', new Map()],
            ['authData', authData],
          ]),
        ),
      ).toString('base64url');
    } else {
      flags.writeUInt32BE(++counter, 1);
      const authData = Buffer.concat([rp, flags]);
      response.authenticatorData = authData.toString('base64url');
      response.signature = sign(
        'sha256',
        Buffer.concat([authData, hash(clientData)]),
        privateKey,
      ).toString('base64url');
      response.userHandle = userHandle;
    }
    const cookie = start.headers['set-cookie'][0].split(';')[0];
    const result = await request(
      'POST',
      root + '/verify',
      { cookie },
      {
        challengeId,
        credential: { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response },
      },
    );
    assert.equal(result.status, 201, root);
    const sessionCookie = result.headers['set-cookie'].find((value) =>
      value.startsWith('__Host-pa_pilot_session=pk1.'),
    );
    assert.ok(sessionCookie);
    return {
      cookie: sessionCookie.split(';')[0],
      'x-csrf-token': JSON.parse(result.body).csrfToken,
    };
  };
}
