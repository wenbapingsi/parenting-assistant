import { createHash, randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LocalPilotRuntimeDatabaseBundle } from '@parenting-assistant/db';
import { PilotApiError } from '../http/errors.js';
import {
  bindWebSession,
  readSingleCookie,
  setSessionCookie,
  validPrincipal,
} from '../http/session.js';
import { emptyBodySchema, strictObjectSchema } from '../http/schema.js';
import { hasExactSingleRawHeader } from '../http/transport.js';
import type { LocalPilotIssuedSession } from '../session-codec.js';

const challengeTtl = 120_000;
const challengeCookieName = (id: string) => '__Host-pa_passkey_browser_' + id;
const cookieAttributes = '; Path=/; HttpOnly; Secure; SameSite=Strict';
const rpID = 'localhost';
const tokenPattern = /^pk1\.[A-Za-z0-9_-]{43}$/u;
const secret = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const denied = () => new PilotApiError(401, 'unauthenticated', 'Authentication required');
const unavailable = () => new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');

type Database = Pick<LocalPilotRuntimeDatabaseBundle, 'webPasskey'>;
type Action = Parameters<Database['webPasskey']>[0];
type Pending = {
  challenge: string;
  browserDigest: string;
  deadline: number;
  registration?: { claim: string; accountId: string };
};

export function webPasskeyOrigin(audience: string): URL {
  return new URL('https://localhost:' + new URL(audience).port);
}

export function isPasskeyHost(request: FastifyRequest, host: string): boolean {
  return hasExactSingleRawHeader(request, 'host', host);
}

async function lookup(db: Database, action: Action, args: Record<string, unknown>) {
  let row: unknown;
  try {
    row = await db.webPasskey(action, args);
  } catch {
    throw unavailable();
  }
  if (!row) throw denied();
  if (typeof row !== 'object' || Array.isArray(row)) throw unavailable();
  return row as Record<string, unknown>;
}

function field(row: Record<string, unknown>, name: string): string {
  const value = row[name];
  if (typeof value !== 'string' || !value) throw unavailable();
  return value;
}

function accountHandle(accountId: string) {
  return Buffer.from(accountId.replaceAll('-', ''), 'hex');
}

function makeWebSession(
  expiresAt = new Date(Date.now() + 600_000).toISOString(),
): LocalPilotIssuedSession {
  const sessionToken = 'pk1.' + secret();
  return { sessionToken, csrfToken: csrfFor(sessionToken), expiresAt };
}

// Domain separation keeps CSRF stable across server restarts. Only the digest of the bearer is stored.
function csrfFor(token: string) {
  return createHash('sha256').update('web-passkey-csrf\0').update(token).digest('base64url');
}

export async function resolveWebSession(request: FastifyRequest, db: Database): Promise<void> {
  bindWebSession(request, null);
  const token = readSingleCookie(request);
  if (!token || !tokenPattern.test(token)) return;
  const route = request.routeOptions.url;
  if (
    !route?.startsWith('/pilot/v1/') ||
    route === '/pilot/v1/auth/login-options' ||
    route.startsWith('/pilot/v1/auth/passkeys/')
  )
    return;
  let row: Record<string, unknown>;
  try {
    row = await lookup(db, 'session', { session: digest(token) });
  } catch (error) {
    // Invalid cookies share the anonymous rate limit. Protected handlers then return 401.
    if (error instanceof PilotApiError && error.statusCode === 401) return;
    throw error;
  }
  bindWebSession(request, {
    principal: validPrincipal({
      householdId: field(row, 'householdId'),
      memberId: field(row, 'memberId'),
    }),
    sessionId: createHash('sha256')
      .update('web-passkey-id\0')
      .update(token)
      .digest('base64url')
      .slice(0, 22),
    csrfDigest: createHash('sha256').update(csrfFor(token)).digest('base64url'),
    expiresAt: new Date(field(row, 'expiresAt')).toISOString(),
  });
}

export async function rotateWebSession(request: FastifyRequest, db: Database, expiresAt: string) {
  const issued = makeWebSession(expiresAt);
  await lookup(db, 'rotate', {
    session: digest(readSingleCookie(request)!),
    nextSession: digest(issued.sessionToken),
  });
  return issued;
}

export async function revokeWebSession(request: FastifyRequest, db: Database) {
  await lookup(db, 'logout', { session: digest(readSingleCookie(request)!) });
}

function finishCeremony(
  reply: FastifyReply,
  challengeId: string,
  issued: LocalPilotIssuedSession,
  recoveryCode?: string,
) {
  setSessionCookie(reply, issued);
  reply.header('set-cookie', challengeCookieName(challengeId) + '=; Max-Age=0' + cookieAttributes);
  return reply.status(201).send({
    csrfToken: issued.csrfToken,
    expiresAt: issued.expiresAt,
    ...(recoveryCode && { recoveryCode }),
  });
}

export function registerWebPasskeys(app: FastifyInstance, db: Database, expectedOrigin: URL) {
  const pending = new Map<string, Pending>();
  function remember(
    reply: FastifyReply,
    challenge: string,
    registration?: Pending['registration'],
  ) {
    const now = Date.now();
    for (const [id, entry] of pending) if (entry.deadline <= now) pending.delete(id);
    if (pending.size >= 512) throw new PilotApiError(429, 'rate_limited', 'Request rejected');
    const challengeId = secret();
    const browser = secret();
    pending.set(challengeId, {
      challenge,
      browserDigest: digest(browser),
      deadline: now + challengeTtl,
      ...(registration && { registration }),
    });
    reply.header(
      'set-cookie',
      challengeCookieName(challengeId) + '=' + browser + '; Max-Age=120' + cookieAttributes,
    );
    return challengeId;
  }
  function consume(request: FastifyRequest, id: string, registration: boolean) {
    const entry = pending.get(id);
    const browser = readSingleCookie(request, challengeCookieName(id));
    if (
      !entry ||
      !browser ||
      entry.browserDigest !== digest(browser) ||
      !!entry.registration !== registration
    )
      throw denied();
    pending.delete(id);
    if (entry.deadline <= Date.now()) throw denied();
    return entry;
  }
  const base = '/pilot/v1/auth/passkeys/';
  const hooks = {
    onRequest: async (request: FastifyRequest) => {
      if (!isPasskeyHost(request, expectedOrigin.host))
        throw new PilotApiError(404, 'not_found', 'Resource not found');
    },
  };
  const verifySchema = {
    body: strictObjectSchema(['challengeId', 'credential'], {
      challengeId: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
      credential: { type: 'object', additionalProperties: true },
    }),
  };
  app.post<{ Body: { claimCode: string } }>(
    base + 'registration/options',
    {
      ...hooks,
      schema: {
        body: strictObjectSchema(['claimCode'], {
          claimCode: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
        }),
      },
    },
    async (request, reply) => {
      const claim = digest(request.body.claimCode);
      const accountId = field(await lookup(db, 'claim', { claim }), 'accountId');
      const options = await generateRegistrationOptions({
        rpID,
        rpName: '育儿助手',
        userName: '家庭成员 ' + accountId.slice(-6),
        userID: accountHandle(accountId),
        timeout: challengeTtl,
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      return { options, challengeId: remember(reply, options.challenge, { claim, accountId }) };
    },
  );
  app.post<{ Body: { challengeId: string; credential: RegistrationResponseJSON } }>(
    base + 'registration/verify',
    { ...hooks, schema: verifySchema },
    async (request, reply) => {
      const { challengeId, credential: response } = request.body;
      const entry = consume(request, challengeId, true);
      const result = await verifyRegistrationResponse({
        response,
        expectedChallenge: entry.challenge,
        expectedOrigin: expectedOrigin.origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      }).catch(() => {
        throw denied();
      });
      if (!result.verified || !result.registrationInfo) throw denied();
      const { credential } = result.registrationInfo;
      const recoveryCode = secret();
      const issued = makeWebSession();
      await lookup(db, 'register', {
        ...entry.registration,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        recovery: digest(recoveryCode),
        session: digest(issued.sessionToken),
        expiresAt: issued.expiresAt,
      });
      return finishCeremony(reply, challengeId, issued, recoveryCode);
    },
  );
  app.post(
    base + 'authentication/options',
    { ...hooks, schema: { body: emptyBodySchema } },
    async (_request, reply) => {
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'required',
        timeout: challengeTtl,
      });
      return { options, challengeId: remember(reply, options.challenge) };
    },
  );
  app.post<{ Body: { challengeId: string; credential: AuthenticationResponseJSON } }>(
    base + 'authentication/verify',
    { ...hooks, schema: verifySchema },
    async (request, reply) => {
      const { challengeId, credential: response } = request.body;
      const entry = consume(request, challengeId, false);
      if (typeof response.id !== 'string' || !/^[A-Za-z0-9_-]{1,1366}$/u.test(response.id))
        throw denied();
      const row = await lookup(db, 'credential', { credentialId: response.id });
      if (
        response.response?.userHandle !==
        accountHandle(field(row, 'accountId')).toString('base64url')
      )
        throw denied();
      const previousCounter = row['counter'];
      if (typeof previousCounter !== 'number' || !Number.isSafeInteger(previousCounter))
        throw unavailable();
      const result = await verifyAuthenticationResponse({
        response,
        credential: {
          id: response.id,
          publicKey: Buffer.from(field(row, 'publicKey'), 'base64url'),
          counter: previousCounter,
        },
        expectedChallenge: entry.challenge,
        expectedOrigin: expectedOrigin.origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      }).catch(() => {
        throw denied();
      });
      if (!result.verified) throw denied();
      const issued = makeWebSession();
      await lookup(db, 'login', {
        credentialId: response.id,
        previousCounter,
        counter: result.authenticationInfo.newCounter,
        session: digest(issued.sessionToken),
        expiresAt: issued.expiresAt,
      });
      return finishCeremony(reply, challengeId, issued);
    },
  );
}
