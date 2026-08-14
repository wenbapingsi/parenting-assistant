import { LOCAL_SAFETY_RULE_PACK, SAFETY_POLICY_VERSION, normalizeSafetyText } from './rules.js';
import type {
  ProhibitedCapability,
  RiskLevel,
  SafetyPreCheckResult,
  SafetyRulePack,
  TriggerCode,
} from './types.js';
import { TRIGGER_CODES } from './types.js';

const RISK_PRIORITY: Readonly<Record<RiskLevel, number>> = {
  non_health: 0,
  routine: 1,
  urgent: 2,
  emergency: 3,
};

export interface SafetyPreCheckOptions {
  readonly rulePack?: SafetyRulePack;
}

export function higherRiskLevel(left: RiskLevel, right: RiskLevel): RiskLevel {
  return RISK_PRIORITY[left] >= RISK_PRIORITY[right] ? left : right;
}

export function isAtLeastRiskLevel(value: RiskLevel, minimum: RiskLevel): boolean {
  return RISK_PRIORITY[value] >= RISK_PRIORITY[minimum];
}

export function runSafetyPreCheck(
  text: string,
  options: SafetyPreCheckOptions = {},
): SafetyPreCheckResult {
  const rulePack = options.rulePack ?? LOCAL_SAFETY_RULE_PACK;
  const normalizedText = normalizeSafetyText(text);
  let riskLevel: RiskLevel = 'non_health';
  const triggerCodes: TriggerCode[] = [];
  const matchedRuleIds: string[] = [];
  const prohibitedCapabilities: ProhibitedCapability[] = [];

  for (const rule of rulePack.rules) {
    if (!rule.patterns.some((pattern) => pattern.test(normalizedText))) {
      continue;
    }

    riskLevel = higherRiskLevel(riskLevel, rule.riskLevel);
    triggerCodes.push(rule.triggerCode);
    matchedRuleIds.push(rule.id);
    if (rule.prohibitedCapability !== undefined) {
      prohibitedCapabilities.push(rule.prohibitedCapability);
    }
  }

  const meaningfulTriggerCodes =
    riskLevel === 'urgent' || riskLevel === 'emergency'
      ? triggerCodes.filter((code) => code !== TRIGGER_CODES.routineHealth)
      : triggerCodes;
  const meaningfulRuleIds =
    riskLevel === 'urgent' || riskLevel === 'emergency'
      ? matchedRuleIds.filter((id) => id !== 'routine.health-signal')
      : matchedRuleIds;

  return {
    policyVersion: SAFETY_POLICY_VERSION,
    rulePackVersion: rulePack.version,
    riskLevel,
    isHealthRelated: riskLevel !== 'non_health',
    triggerCodes: [...new Set(meaningfulTriggerCodes)],
    matchedRuleIds: [...new Set(meaningfulRuleIds)],
    prohibitedCapabilities: [...new Set(prohibitedCapabilities)],
  };
}
