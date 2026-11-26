import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from '../real-text-alpha-bootstrap.js';
import type { LocalPilotAuthenticatedSession, LocalPilotPrincipal } from '../session-codec.js';
import { PilotApiError } from '../http/errors.js';

import type { ValidLocalPilotAppComposition } from './composition.js';

export async function requireActiveAlphaMember(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  await requireActiveAlphaPrincipal(composition, session.principal, signal);
}

export async function requireActiveAlphaPrincipal(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  signal: AbortSignal,
): Promise<void> {
  if (
    principal.householdId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId ||
    (principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId &&
      principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId)
  ) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
  try {
    signal.throwIfAborted();
    if (!(await composition.runtimeDatabase.turns.hasActiveAuthority(principal, signal))) {
      throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
    }
    signal.throwIfAborted();
  } catch (error) {
    if (error instanceof PilotApiError) throw error;
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

export async function requireProviderAdministrator(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  await requireActiveAlphaMember(composition, session, signal);
  if (!isProviderAdministrator(session.principal)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

export function isProviderAdministrator(principal: LocalPilotPrincipal): boolean {
  return (
    principal.householdId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId &&
    principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId
  );
}

export function isChildProfileConfirmer(principal: LocalPilotPrincipal): boolean {
  return (
    principal.householdId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId &&
    principal.memberId === LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId
  );
}
