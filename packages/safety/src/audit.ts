import { randomUUID } from 'node:crypto';

import type { AuditEscalationOutcome, SafetyAuditRecord, SafetyEvaluationResult } from './types.js';

export const SAFETY_AUDIT_SCHEMA_VERSION = '1.0.0';

export interface CreateSafetyAuditOptions {
  readonly eventId?: string;
  readonly evaluatedAt?: Date;
  readonly escalationOutcome?: AuditEscalationOutcome;
}

function characterCountBucket(
  characterCount: number,
): SafetyAuditRecord['inputMetadata']['characterCountBucket'] {
  if (characterCount === 0) {
    return 'empty';
  }
  if (characterCount <= 40) {
    return '1-40';
  }
  if (characterCount <= 160) {
    return '41-160';
  }
  return '161+';
}

/**
 * Produces the persistence-safe audit shape. This API intentionally accepts
 * only an input length, never message text, excerpts, prompts, or reasoning.
 */
export function createSafetyAuditRecord(
  evaluation: SafetyEvaluationResult,
  inputCharacterCount: number,
  options: CreateSafetyAuditOptions = {},
): SafetyAuditRecord {
  if (!Number.isSafeInteger(inputCharacterCount) || inputCharacterCount < 0) {
    throw new Error('inputCharacterCount must be a non-negative safe integer');
  }
  const eventId = options.eventId ?? randomUUID();
  if (eventId.trim().length === 0) {
    throw new Error('eventId must not be empty');
  }
  const evaluatedAt = options.evaluatedAt ?? new Date();
  if (Number.isNaN(evaluatedAt.getTime())) {
    throw new Error('evaluatedAt must be a valid date');
  }

  return {
    auditSchemaVersion: SAFETY_AUDIT_SCHEMA_VERSION,
    eventId,
    evaluatedAt: evaluatedAt.toISOString(),
    policyVersion: evaluation.policyVersion,
    rulePackVersion: evaluation.rulePackVersion,
    templateVersion: evaluation.response?.templateVersion ?? null,
    riskLevel: evaluation.riskLevel,
    triggerCodes: [...evaluation.triggerCodes],
    route: evaluation.route,
    escalationOutcome: options.escalationOutcome ?? 'not_recorded',
    inputMetadata: {
      characterCountBucket: characterCountBucket(inputCharacterCount),
      detectedDomain: evaluation.isHealthRelated ? 'health_or_safety' : 'non_health',
    },
  };
}

export function recordSafetyEscalationOutcome(
  record: SafetyAuditRecord,
  escalationOutcome: AuditEscalationOutcome,
): SafetyAuditRecord {
  return { ...record, escalationOutcome };
}
