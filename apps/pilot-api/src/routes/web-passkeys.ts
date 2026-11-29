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
import type { LocalPilotAuthenticatedSession, LocalPilotIssuedSession } from '../session-codec.js';

const challengeTtl = 120_000;
const challengeCookieName = (id: string) => '__Host-pa_passkey_browser_' + id;
const cookieAttributes = '; Path=/; HttpOnly; Secure; SameSite=Strict';
const tokenPattern = /^pk1\.[A-Za-z0-9_-]{43}$/u;
const secret = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const denied = () => new PilotApiError(401, 'unauthenticated', 'Authentication required');
const unavailable = () => new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');

const webSessionDigests = new WeakMap<LocalPilotAuthenticatedSession, string>();

type Database = Pick<LocalPilotRuntimeDatabaseBundle, 'webPasskey'>;
type Action = Parameters<Database['webPasskey']>[0];
type RegistrationPurpose = 'registration' | 'recovery';
type Replacement = {
  accountId: string;
  credentialId: string;
  publicKey: string;
  counter: number;
  generation: number;
  session: string;
};
type Pending = {
  replacement?: Replacement;
  challenge: string;
  browserDigest: string;
  deadline: number;
  registration?: { purpose: RegistrationPurpose; codeDigest: string; accountId: string };
};

// Existing localhost sessions use the original digest. Deployed sessions are scoped to one origin.
function sessionDigest(token: string, origin: URL): string {
  return digest(
    origin.hostname === 'localhost'
      ? token
      : 'web-passkey-session\0' + origin.origin + '\0' + token,
  );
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

function integerField(row: Record<string, unknown>, name: string): number {
  const value = row[name];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unavailable();
  return value;
}

function replacementSession(request: FastifyRequest, origin: URL): string {
  const token = readSingleCookie(request);
  if (!token || !tokenPattern.test(token)) throw denied();
  if (!hasExactSingleRawHeader(request, 'x-csrf-token', csrfFor(token))) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  return sessionDigest(token, origin);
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

export async function resolveWebSession(
  request: FastifyRequest,
  db: Database,
  origin: URL,
): Promise<void> {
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
  const digestValue = sessionDigest(token, origin);
  let row: Record<string, unknown>;
  try {
    row = await lookup(db, 'session', { session: digestValue });
  } catch (error) {
    // Invalid cookies share the anonymous rate limit. Protected handlers then return 401.
    if (error instanceof PilotApiError && error.statusCode === 401) return;
    throw error;
  }
  const session = {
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
  };
  webSessionDigests.set(session, digestValue);
  bindWebSession(request, session);
}

/** Only the server-side session lookup can supply this origin-bound digest. */
export function webSessionDigest(session: LocalPilotAuthenticatedSession): string {
  const value = webSessionDigests.get(session);
  if (!value) throw denied();
  return value;
}

export async function recheckWebSession(
  session: LocalPilotAuthenticatedSession,
  db: Database,
): Promise<void> {
  const row = await lookup(db, 'session', { session: webSessionDigest(session) });
  if (
    row['memberId'] !== session.principal.memberId ||
    row['householdId'] !== session.principal.householdId
  )
    throw denied();
}

export async function rotateWebSession(
  request: FastifyRequest,
  db: Database,
  expiresAt: string,
  origin: URL,
) {
  const issued = makeWebSession(expiresAt);
  await lookup(db, 'rotate', {
    session: sessionDigest(readSingleCookie(request)!, origin),
    nextSession: sessionDigest(issued.sessionToken, origin),
  });
  return issued;
}

export async function revokeWebSession(request: FastifyRequest, db: Database, origin: URL) {
  await lookup(db, 'logout', { session: sessionDigest(readSingleCookie(request)!, origin) });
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

export function registerWebPasskeys(
  app: FastifyInstance,
  db: Database,
  expectedOrigin: URL,
  rpID = expectedOrigin.hostname,
) {
  const pending = new Map<string, Pending>();
  function remember(
    reply: FastifyReply,
    challenge: string,
    context: Pick<Pending, 'registration' | 'replacement'> = {},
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
      ...context,
    });
    reply.header(
      'set-cookie',
      challengeCookieName(challengeId) + '=' + browser + '; Max-Age=120' + cookieAttributes,
    );
    return challengeId;
  }
  function consume(
    request: FastifyRequest,
    id: string,
    purpose: RegistrationPurpose | 'authentication' | 'reissue',
  ) {
    const entry = pending.get(id);
    const browser = readSingleCookie(request, challengeCookieName(id));
    if (
      !entry ||
      !browser ||
      entry.browserDigest !== digest(browser) ||
      (entry.registration?.purpose ?? (entry.replacement ? 'reissue' : 'authentication')) !==
        purpose
    )
      throw denied();
    pending.delete(id);
    if (entry.deadline <= Date.now()) throw denied();
    return entry;
  }
  function clearAccountChallenges(accountId: string) {
    // The database also rejects earlier digests and generations across processes.
    for (const [id, { registration, replacement }] of pending) {
      if (registration?.accountId === accountId || replacement?.accountId === accountId)
        pending.delete(id);
    }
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
  // A recovery code authorizes one short registration ceremony, never an ordinary session.
  for (const purpose of ['registration', 'recovery'] as const) {
    const isRecovery = purpose === 'recovery';
    const codeField = isRecovery ? 'recoveryCode' : 'claimCode';
    app.post<{ Body: Record<string, string> }>(
      base + purpose + '/options',
      {
        ...hooks,
        schema: {
          body: strictObjectSchema([codeField], {
            [codeField]: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
          }),
        },
      },
      async (request, reply) => {
        const codeDigest = digest(request.body[codeField]!);
        const target = isRecovery
          ? await lookup(db, 'recovery', { recovery: codeDigest })
          : await lookup(db, 'claim', { claim: codeDigest });
        const accountId = field(target, 'accountId');
        const options = await generateRegistrationOptions({
          rpID,
          rpName: '育儿助手',
          userName: '家庭成员 ' + accountId.slice(-6),
          userID: accountHandle(accountId),
          timeout: challengeTtl,
          attestationType: 'none',
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        });
        return {
          options,
          challengeId: remember(reply, options.challenge, {
            registration: { purpose, codeDigest, accountId },
          }),
        };
      },
    );
    app.post<{ Body: { challengeId: string; credential: RegistrationResponseJSON } }>(
      base + purpose + '/verify',
      { ...hooks, schema: verifySchema },
      async (request, reply) => {
        const { challengeId, credential: response } = request.body;
        const entry = consume(request, challengeId, purpose);
        const result = await verifyRegistrationResponse({
          response,
          expectedChallenge: entry.challenge,
          expectedOrigin: expectedOrigin.origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        }).catch(() => {
          throw denied();
        });
        if (!result.verified || !result.registrationInfo || entry.deadline <= Date.now())
          throw denied();
        const { credential } = result.registrationInfo;
        const { accountId, codeDigest } = entry.registration!;
        const recoveryCode = secret();
        const issued = makeWebSession();
        const binding = {
          accountId,
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString('base64url'),
          counter: credential.counter,
          recovery: digest(recoveryCode),
          session: sessionDigest(issued.sessionToken, expectedOrigin),
          expiresAt: issued.expiresAt,
        };
        if (isRecovery) {
          await lookup(db, 'recover', {
            ...binding,
            previousRecovery: codeDigest,
            recoveryExpiresAt: new Date(entry.deadline).toISOString(),
          });
          clearAccountChallenges(accountId);
        } else {
          await lookup(db, 'register', { ...binding, claim: codeDigest });
        }
        return finishCeremony(reply, challengeId, issued, recoveryCode);
      },
    );
  }
  for (const purpose of ['authentication', 'reissue'] as const) {
    app.post(
      base + purpose + '/options',
      { ...hooks, schema: { body: emptyBodySchema } },
      async (request, reply) => {
        let replacement: Replacement | undefined;
        if (purpose === 'reissue') {
          const session = replacementSession(request, expectedOrigin);
          const row = await lookup(db, 'replacement', { session });
          replacement = {
            session,
            accountId: field(row, 'accountId'),
            credentialId: field(row, 'credentialId'),
            publicKey: field(row, 'publicKey'),
            counter: integerField(row, 'counter'),
            generation: integerField(row, 'generation'),
          };
        }
        const options = await generateAuthenticationOptions({
          rpID,
          userVerification: 'required',
          timeout: challengeTtl,
          ...(replacement && { allowCredentials: [{ id: replacement.credentialId }] }),
        });
        return {
          options,
          challengeId: remember(reply, options.challenge, replacement ? { replacement } : {}),
        };
      },
    );
    app.post<{ Body: { challengeId: string; credential: AuthenticationResponseJSON } }>(
      base + purpose + '/verify',
      { ...hooks, schema: verifySchema },
      async (request, reply) => {
        const { challengeId, credential: response } = request.body;
        const session =
          purpose === 'reissue' ? replacementSession(request, expectedOrigin) : undefined;
        const entry = consume(request, challengeId, purpose);
        const bound = entry.replacement;
        if (bound && (bound.session !== session || bound.credentialId !== response.id))
          throw denied();
        if (typeof response.id !== 'string' || !/^[A-Za-z0-9_-]{1,1366}$/u.test(response.id))
          throw denied();
        const row = bound ?? (await lookup(db, 'credential', { credentialId: response.id }));
        // Selected (allowCredentials) assertions may omit the user handle; discoverable login requires it.
        const handle = response.response?.userHandle;
        if (
          (!bound || handle != null) &&
          handle !== accountHandle(field(row, 'accountId')).toString('base64url')
        )
          throw denied();
        const previousCounter = integerField(row, 'counter');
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
        if (!result.verified || entry.deadline <= Date.now()) throw denied();
        const counter = result.authenticationInfo.newCounter;
        if (bound) {
          const recoveryCode = secret();
          await lookup(db, 'replaceRecovery', {
            session: bound.session,
            accountId: bound.accountId,
            credentialId: bound.credentialId,
            publicKey: bound.publicKey,
            previousCounter,
            counter,
            generation: bound.generation,
            recovery: digest(recoveryCode),
            recoveryExpiresAt: new Date(entry.deadline).toISOString(),
          });
          clearAccountChallenges(bound.accountId);
          reply.header(
            'set-cookie',
            challengeCookieName(challengeId) + '=; Max-Age=0' + cookieAttributes,
          );
          return { recoveryCode };
        }
        const issued = makeWebSession();
        await lookup(db, 'login', {
          credentialId: response.id,
          previousCounter,
          counter,
          session: sessionDigest(issued.sessionToken, expectedOrigin),
          expiresAt: issued.expiresAt,
        });
        return finishCeremony(reply, challengeId, issued);
      },
    );
  }
}
