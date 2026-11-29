import type { FieldProtectionContext } from './field-protection.js';

export function reportReviewContext(
  householdId: string,
  memberId: string,
  receiptId: string,
  reviewVersion: number,
): FieldProtectionContext {
  return {
    purpose: 'local-pilot-report-prefill:v1',
    householdId,
    memberId,
    recordId: receiptId,
    fieldName: 'fields-v' + String(reviewVersion),
  };
}
