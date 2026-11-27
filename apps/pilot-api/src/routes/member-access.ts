import {
  can,
  type FamilyMemberAction,
  type FamilyMemberAuthority,
} from '@parenting-assistant/domain';
import { LOCAL_REAL_TEXT_ALPHA_PRINCIPALS } from '../real-text-alpha-bootstrap.js';
import type { LocalPilotAuthenticatedSession, LocalPilotPrincipal } from '../session-codec.js';
import { isAccountSession } from '../http/session.js';
import { PilotApiError } from '../http/errors.js';

import type { ValidLocalPilotAppComposition } from './composition.js';

export async function requireActiveAlphaMember(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  if (!isAccountSession(session)) requireLocalAlphaPrincipal(session.principal);
  await requireActiveAlphaPrincipal(composition, session.principal, signal);
}

export async function requireActiveAlphaPrincipal(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  signal: AbortSignal,
): Promise<void> {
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

function requireLocalAlphaPrincipal(principal: LocalPilotPrincipal): void {
  if (
    principal.householdId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId ||
    (principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.husbandMemberId &&
      principal.memberId !== LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.wifeMemberId)
  ) {
    throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
  }
}

export async function requireFamilyMemberAuthority(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<FamilyMemberAuthority> {
  const principal = session.principal;
  if (!isAccountSession(session)) requireLocalAlphaPrincipal(principal);
  try {
    signal.throwIfAborted();
    const authority = await composition.runtimeDatabase.turns.getActiveMemberAuthority(
      principal,
      signal,
    );
    signal.throwIfAborted();
    if (authority === undefined)
      throw new PilotApiError(401, 'unauthenticated', 'Authentication required');
    const member = { ...principal, role: authority.role, systemAdmin: authority.systemAdmin };
    return member;
  } catch (error) {
    if (error instanceof PilotApiError) throw error;
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
}

export async function requireFamilyMemberAction(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  action: FamilyMemberAction,
  signal: AbortSignal,
): Promise<FamilyMemberAuthority> {
  const member = await requireFamilyMemberAuthority(composition, session, signal);
  if (!can(member, action, member)) throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  return member;
}

export async function requireProviderAdministrator(
  composition: ValidLocalPilotAppComposition,
  session: LocalPilotAuthenticatedSession,
  signal: AbortSignal,
): Promise<void> {
  await requireFamilyMemberAction(composition, session, 'provider:configure', signal);
}
