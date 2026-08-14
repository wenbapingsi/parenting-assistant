import type { ConfirmationPolicy } from '@parenting-assistant/contracts';

import type { HouseholdRole } from './membership.js';

export const CONTENT_CATEGORIES = [
  'routine_record',
  'critical_health_fact',
  'knowledge_conflict',
  'core_parenting_principle',
  'important_care_plan',
  'administrator_repair',
  'emergency_response',
] as const;

export type ContentCategory = (typeof CONTENT_CATEGORIES)[number];

export const FAMILY_STEWARD_REVIEW_CATEGORIES = [
  'critical_health_fact',
  'knowledge_conflict',
  'core_parenting_principle',
  'important_care_plan',
  'administrator_repair',
] as const satisfies readonly ContentCategory[];

export type FamilyStewardReviewCategory = (typeof FAMILY_STEWARD_REVIEW_CATEGORIES)[number];

export interface ContentReviewPolicy {
  readonly confirmationPolicy: ConfirmationPolicy;
  readonly requiredRole: HouseholdRole | null;
  readonly blocksActivation: boolean;
}

const AUTO_APPLY_POLICY: ContentReviewPolicy = Object.freeze({
  confirmationPolicy: 'auto_apply',
  requiredRole: null,
  blocksActivation: false,
});

const FAMILY_STEWARD_REVIEW_POLICY: ContentReviewPolicy = Object.freeze({
  confirmationPolicy: 'family_steward_review',
  requiredRole: 'family_steward',
  blocksActivation: true,
});

const IMMEDIATE_SAFETY_POLICY: ContentReviewPolicy = Object.freeze({
  confirmationPolicy: 'immediate_safety',
  requiredRole: null,
  blocksActivation: false,
});

export function reviewPolicyFor(category: string): ContentReviewPolicy {
  if (category === 'emergency_response') {
    return IMMEDIATE_SAFETY_POLICY;
  }
  if (category === 'routine_record') {
    return AUTO_APPLY_POLICY;
  }
  if (FAMILY_STEWARD_REVIEW_CATEGORIES.includes(category as FamilyStewardReviewCategory)) {
    return FAMILY_STEWARD_REVIEW_POLICY;
  }

  // New or malformed categories cannot silently become auto-approved.
  return FAMILY_STEWARD_REVIEW_POLICY;
}

export function requiresFamilyStewardReview(category: string): boolean {
  return reviewPolicyFor(category).confirmationPolicy === 'family_steward_review';
}

export function canActivateWithoutReview(category: string): boolean {
  return !reviewPolicyFor(category).blocksActivation;
}

export function isImmediateEmergencyPolicy(category: string): boolean {
  return reviewPolicyFor(category).confirmationPolicy === 'immediate_safety';
}
