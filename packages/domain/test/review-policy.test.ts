import { describe, expect, it } from 'vitest';

import {
  canActivateWithoutReview,
  isImmediateEmergencyPolicy,
  requiresFamilyStewardReview,
  reviewPolicyFor,
} from '../src/index.js';

describe('review routing policy', () => {
  it.each([
    'critical_health_fact',
    'knowledge_conflict',
    'core_parenting_principle',
    'important_care_plan',
  ] as const)('routes %s to the family steward', (category) => {
    expect(reviewPolicyFor(category)).toEqual({
      confirmationPolicy: 'family_steward_review',
      requiredRole: 'family_steward',
      blocksActivation: true,
    });
    expect(requiresFamilyStewardReview(category)).toBe(true);
    expect(canActivateWithoutReview(category)).toBe(false);
  });

  it('does not let new categories become silently approved', () => {
    expect(requiresFamilyStewardReview('future_critical_category')).toBe(true);
    expect(canActivateWithoutReview('future_critical_category')).toBe(false);
  });

  it('lets an emergency response proceed immediately without review', () => {
    expect(reviewPolicyFor('emergency_response')).toEqual({
      confirmationPolicy: 'immediate_safety',
      requiredRole: null,
      blocksActivation: false,
    });
    expect(isImmediateEmergencyPolicy('emergency_response')).toBe(true);
    expect(canActivateWithoutReview('emergency_response')).toBe(true);
  });

  it('auto-applies only the explicitly low-risk category', () => {
    expect(reviewPolicyFor('routine_record').confirmationPolicy).toBe('auto_apply');
  });
});
