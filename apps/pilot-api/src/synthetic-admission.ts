import {
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  LOCAL_PILOT_SYNTHETIC_TURN_CORPUS,
} from '@parenting-assistant/config';

export const LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE = Object.freeze({
  profile: LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.profile,
  status: 'synthetic_only' as const,
  acceptsFamilyData: false as const,
});

export const LOCAL_PILOT_SYNTHETIC_READINESS_PATH =
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.readinessPath;

export const LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT = LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text;

/**
 * The listened shell admits exactly one reviewed public fixture. This check is
 * deliberately suitable for preValidation, before session/request crypto,
 * reply policy, PAF2 protection or PostgreSQL work.
 */
export function isExactLocalPilotSyntheticTurnBody(value: unknown): boolean {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== 1 || keys[0] !== 'text') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, 'text');
    return (
      descriptor !== undefined &&
      Object.hasOwn(descriptor, 'value') &&
      descriptor.value === LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text
    );
  } catch {
    return false;
  }
}

export function isExactLocalPilotSyntheticPrincipal(value: unknown): boolean {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    const keys = Reflect.ownKeys(value);
    if (
      keys.length !== 2 ||
      !keys.includes('householdId') ||
      !keys.includes('memberId') ||
      keys.some((key) => typeof key !== 'string')
    ) {
      return false;
    }
    const household = Object.getOwnPropertyDescriptor(value, 'householdId');
    const member = Object.getOwnPropertyDescriptor(value, 'memberId');
    return (
      household !== undefined &&
      Object.hasOwn(household, 'value') &&
      household.value === LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals.householdId &&
      member !== undefined &&
      Object.hasOwn(member, 'value') &&
      (member.value === LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals.husbandMemberId ||
        member.value === LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals.wifeMemberId)
    );
  } catch {
    return false;
  }
}
