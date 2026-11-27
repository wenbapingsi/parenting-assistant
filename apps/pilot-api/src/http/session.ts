import type { FastifyReply, FastifyRequest } from 'fastify';

import type {
  LocalPilotAuthenticatedSession,
  LocalPilotIssuedSession,
  LocalPilotPrincipal,
  LocalPilotSessionCodec,
} from '../session-codec.js';
import { isExactLocalPilotSyntheticPrincipal } from '../synthetic-admission.js';

import { PilotApiError } from './errors.js';
import { rawHeaderValues } from './transport.js';
import { UUID_V7_PATTERN, exactPlainDataRecord, isCanonicalIsoInstant } from './request.js';

const SESSION_COOKIE_NAME = '__Host-pa_pilot_session';

export function setSessionCookie(reply: FastifyReply, issued: LocalPilotIssuedSession): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE_NAME}=${issued.sessionToken}; Path=/; Expires=${new Date(issued.expiresAt).toUTCString()}; HttpOnly; Secure; SameSite=Strict`,
  );
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
  );
}

const webSessions = new WeakMap<FastifyRequest, LocalPilotAuthenticatedSession | null>();
const accountSessions = new WeakSet<LocalPilotAuthenticatedSession>();

// On the Passkey origin every business route resolves its principal from this request's DB lookup.
export function bindWebSession(
  request: FastifyRequest,
  session: LocalPilotAuthenticatedSession | null,
): void {
  if (session) accountSessions.add(session);
  webSessions.set(request, session);
}

export function webRateLimitKey(request: FastifyRequest): string {
  const session = webSessions.get(request);
  const route = request.routeOptions.url;
  if (session && route?.startsWith('/pilot/v1/') && !route.startsWith('/pilot/v1/auth/')) {
    return 'member:' + session.principal.householdId + ':' + session.principal.memberId;
  }
  return 'ip:' + request.ip;
}

export function isAccountSession(session: LocalPilotAuthenticatedSession): boolean {
  return accountSessions.has(session);
}

export function readSingleCookie(
  request: FastifyRequest,
  name = SESSION_COOKIE_NAME,
): string | undefined {
  const headers = rawHeaderValues(request, 'cookie');
  if (headers.length !== 1 || headers[0]!.length > 8192) return undefined;
  const matches = headers[0]!
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + '='));
  return matches.length === 1 ? matches[0]!.slice(name.length + 1) : undefined;
}

export function requireSession(
  request: FastifyRequest,
  codec: LocalPilotSessionCodec,
): LocalPilotAuthenticatedSession {
  if (webSessions.has(request)) {
    const session = webSessions.get(request);
    if (!session) throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
    return session;
  }
  const token = readSingleCookie(request) ?? '';
  let session: LocalPilotAuthenticatedSession | undefined;
  try {
    session = codec.authenticate(token);
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (session === undefined) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  return validAuthenticatedSession(session);
}

export function requireCsrf(
  request: FastifyRequest,
  codec: LocalPilotSessionCodec,
  session: LocalPilotAuthenticatedSession,
): void {
  const values = rawHeaderValues(request, 'x-csrf-token');
  if (values.length !== 1) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  let valid = false;
  try {
    valid = codec.matchesCsrf(session, values[0] ?? '');
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (!valid) throw new PilotApiError(403, 'forbidden', 'Request forbidden');
}

export function requireSyntheticPrincipal(
  principal: LocalPilotPrincipal,
  syntheticHttps: boolean,
): void {
  if (syntheticHttps && !isExactLocalPilotSyntheticPrincipal(principal)) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
}

export function validPrincipal(value: LocalPilotPrincipal): LocalPilotPrincipal {
  try {
    const candidate = exactPlainDataRecord(value, ['householdId', 'memberId']);
    const householdId = candidate['householdId'];
    const memberId = candidate['memberId'];
    if (
      !Object.hasOwn(candidate, 'householdId') ||
      !Object.hasOwn(candidate, 'memberId') ||
      typeof householdId !== 'string' ||
      typeof memberId !== 'string' ||
      !UUID_V7_PATTERN.test(householdId) ||
      !UUID_V7_PATTERN.test(memberId)
    ) {
      throw new TypeError('invalid principal');
    }
    return Object.freeze({ householdId, memberId });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

export function validIssuedSession(
  value: LocalPilotIssuedSession,
  principal: LocalPilotPrincipal,
  codec: LocalPilotSessionCodec,
): LocalPilotIssuedSession {
  try {
    const candidate = exactPlainDataRecord(value, ['sessionToken', 'csrfToken', 'expiresAt']);
    const sessionToken = candidate['sessionToken'];
    const csrfToken = candidate['csrfToken'];
    const expiresAt = candidate['expiresAt'];
    if (
      !Object.hasOwn(candidate, 'sessionToken') ||
      !Object.hasOwn(candidate, 'csrfToken') ||
      !Object.hasOwn(candidate, 'expiresAt') ||
      typeof sessionToken !== 'string' ||
      !/^pa1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u.test(sessionToken) ||
      sessionToken.length > 768 ||
      typeof csrfToken !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/u.test(csrfToken) ||
      typeof expiresAt !== 'string' ||
      !isCanonicalIsoInstant(expiresAt)
    ) {
      throw new TypeError('invalid issued session');
    }
    const authenticated = codec.authenticate(sessionToken);
    if (authenticated === undefined) throw new TypeError('invalid issued session');
    const normalized = validAuthenticatedSession(authenticated);
    if (
      normalized.principal.householdId !== principal.householdId ||
      normalized.principal.memberId !== principal.memberId ||
      normalized.expiresAt !== expiresAt ||
      !codec.matchesCsrf(normalized, csrfToken)
    ) {
      throw new TypeError('invalid issued session');
    }
    return Object.freeze({ sessionToken, csrfToken, expiresAt });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

function validAuthenticatedSession(
  value: LocalPilotAuthenticatedSession,
): LocalPilotAuthenticatedSession {
  try {
    const candidate = exactPlainDataRecord(value, [
      'principal',
      'sessionId',
      'csrfDigest',
      'expiresAt',
    ]);
    const principal = validPrincipal(candidate['principal'] as LocalPilotPrincipal);
    const sessionId = candidate['sessionId'];
    const csrfDigest = candidate['csrfDigest'];
    const expiresAt = candidate['expiresAt'];
    if (
      !Object.hasOwn(candidate, 'principal') ||
      !Object.hasOwn(candidate, 'sessionId') ||
      !Object.hasOwn(candidate, 'csrfDigest') ||
      !Object.hasOwn(candidate, 'expiresAt') ||
      typeof sessionId !== 'string' ||
      !/^[A-Za-z0-9_-]{22}$/u.test(sessionId) ||
      typeof csrfDigest !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/u.test(csrfDigest) ||
      typeof expiresAt !== 'string' ||
      !isCanonicalIsoInstant(expiresAt)
    ) {
      throw new TypeError('invalid authenticated session');
    }
    return Object.freeze({ principal, sessionId, csrfDigest, expiresAt });
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}
