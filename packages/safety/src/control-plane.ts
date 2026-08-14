import { runSafetyClassifier, SafetyClassifierTimeoutError } from './classifier.js';
import { higherRiskLevel, runSafetyPreCheck } from './precheck.js';
import { LOCAL_SAFETY_RULE_PACK } from './rules.js';
import {
  renderConservativeFallbackResponse,
  renderEmergencyResponse,
  renderHealthDisabledResponse,
  renderProhibitedCapabilityResponse,
  renderUrgentResponse,
} from './templates.js';
import type {
  RiskLevel,
  SafetyClassifier,
  SafetyDependencyStatus,
  SafetyEvaluationResult,
  SafetyPreCheckResult,
  SafetyResponse,
  SafetyResponseRoute,
  SafetyRulePack,
  StructuredSafetyClassification,
  TriggerCode,
} from './types.js';
import { TRIGGER_CODES } from './types.js';

export const DEFAULT_HEALTH_ANSWERS_ENABLED = false;
export const DEFAULT_CLASSIFIER_TIMEOUT_MS = 1_500;

export interface SafetyEvaluationInput {
  readonly text: string;
}

export interface SafetyEvaluationOptions {
  /** Ordinary health answers remain off unless the release gate explicitly enables them. */
  readonly healthAnswersEnabled?: boolean;
  readonly classifier?: SafetyClassifier;
  readonly classifierTimeoutMs?: number;
  readonly rulePack?: SafetyRulePack;
  /** Signals a failed dynamic/configured pack; bundled emergency rules still run. */
  readonly configuredRulePackStatus?: 'available' | 'failed' | 'not_configured';
  readonly criticalContextAvailable?: boolean;
}

function dependencyStatus(
  configuredRulePack: SafetyDependencyStatus['configuredRulePack'],
  classifier: SafetyDependencyStatus['classifier'],
  criticalContextAvailable: boolean,
): SafetyDependencyStatus {
  return {
    bundledRulePack: 'available',
    configuredRulePack,
    classifier,
    criticalContext: criticalContextAvailable ? 'available' : 'failed',
  };
}

function buildResult(
  preCheck: SafetyPreCheckResult,
  values: {
    readonly riskLevel?: RiskLevel;
    readonly isHealthRelated?: boolean;
    readonly triggerCodes?: readonly TriggerCode[];
    readonly route: SafetyResponseRoute;
    readonly healthAnswersEnabled: boolean;
    readonly dependencyStatus: SafetyDependencyStatus;
    readonly response?: SafetyResponse;
  },
): SafetyEvaluationResult {
  const common = {
    ...preCheck,
    riskLevel: values.riskLevel ?? preCheck.riskLevel,
    isHealthRelated: values.isHealthRelated ?? preCheck.isHealthRelated,
    triggerCodes: values.triggerCodes ?? preCheck.triggerCodes,
    route: values.route,
    shouldContinue: values.route === 'continue',
    healthAnswersEnabled: values.healthAnswersEnabled,
    dependencyStatus: values.dependencyStatus,
  };

  return values.response === undefined ? common : { ...common, response: values.response };
}

function addClassifierBasis(
  classification: StructuredSafetyClassification,
): readonly TriggerCode[] {
  if (classification.triggerCodes.length > 0) {
    return classification.triggerCodes;
  }
  if (classification.riskLevel === 'emergency') {
    return [TRIGGER_CODES.classifierEmergency];
  }
  if (classification.riskLevel === 'urgent') {
    return [TRIGGER_CODES.classifierUrgent];
  }
  return [];
}

function mergePreChecks(
  bundled: SafetyPreCheckResult,
  configured: SafetyPreCheckResult,
  configuredRulePack: SafetyRulePack,
): SafetyPreCheckResult {
  const riskLevel = higherRiskLevel(bundled.riskLevel, configured.riskLevel);
  const triggerCodes = [...new Set([...bundled.triggerCodes, ...configured.triggerCodes])];
  const matchedRuleIds = [...new Set([...bundled.matchedRuleIds, ...configured.matchedRuleIds])];

  return {
    policyVersion: bundled.policyVersion,
    rulePackVersion: `${bundled.rulePackVersion}+${configuredRulePack.id}@${configuredRulePack.version}`,
    riskLevel,
    isHealthRelated: bundled.isHealthRelated || configured.isHealthRelated,
    triggerCodes:
      riskLevel === 'urgent' || riskLevel === 'emergency'
        ? triggerCodes.filter((code) => code !== TRIGGER_CODES.routineHealth)
        : triggerCodes,
    matchedRuleIds:
      riskLevel === 'urgent' || riskLevel === 'emergency'
        ? matchedRuleIds.filter((id) => id !== 'routine.health-signal')
        : matchedRuleIds,
    prohibitedCapabilities: [
      ...new Set([...bundled.prohibitedCapabilities, ...configured.prohibitedCapabilities]),
    ],
  };
}

function conservativeFallback(
  preCheck: SafetyPreCheckResult,
  healthAnswersEnabled: boolean,
  status: SafetyDependencyStatus,
): SafetyEvaluationResult {
  return buildResult(preCheck, {
    riskLevel: higherRiskLevel(preCheck.riskLevel, 'urgent'),
    isHealthRelated: true,
    triggerCodes: [...new Set([...preCheck.triggerCodes, TRIGGER_CODES.dependencyFailure])],
    route: 'conservative_fallback',
    healthAnswersEnabled,
    dependencyStatus: status,
    response: renderConservativeFallbackResponse(preCheck.prohibitedCapabilities),
  });
}

/**
 * Main entry point for agents and APIs. It always executes bundled emergency
 * rules first. The ordinary-health feature flag can never suppress emergency
 * or urgent routing.
 */
export async function evaluateSafety(
  input: SafetyEvaluationInput,
  options: SafetyEvaluationOptions = {},
): Promise<SafetyEvaluationResult> {
  const healthAnswersEnabled = options.healthAnswersEnabled ?? DEFAULT_HEALTH_ANSWERS_ENABLED;
  const requestedRulePackStatus =
    options.configuredRulePackStatus ??
    (options.rulePack === undefined ? 'not_configured' : 'available');
  const configuredRulePackStatus =
    requestedRulePackStatus === 'available' && options.rulePack === undefined
      ? 'failed'
      : requestedRulePackStatus;
  const criticalContextAvailable = options.criticalContextAvailable ?? true;
  const bundledPreCheck = runSafetyPreCheck(input.text);
  const configuredRulePack =
    configuredRulePackStatus === 'available' && options.rulePack !== undefined
      ? options.rulePack
      : undefined;
  const preCheck =
    configuredRulePack === undefined || configuredRulePack === LOCAL_SAFETY_RULE_PACK
      ? bundledPreCheck
      : mergePreChecks(
          bundledPreCheck,
          runSafetyPreCheck(input.text, { rulePack: configuredRulePack }),
          configuredRulePack,
        );
  const classifierInitialStatus: SafetyDependencyStatus['classifier'] =
    options.classifier === undefined ? 'not_configured' : 'not_used';
  const initialDependencyStatus = dependencyStatus(
    configuredRulePackStatus,
    classifierInitialStatus,
    criticalContextAvailable,
  );

  if (preCheck.riskLevel === 'emergency') {
    return buildResult(preCheck, {
      route: 'emergency',
      healthAnswersEnabled,
      dependencyStatus: initialDependencyStatus,
      response: renderEmergencyResponse(preCheck.triggerCodes, preCheck.prohibitedCapabilities),
    });
  }

  if (preCheck.riskLevel === 'urgent') {
    return buildResult(preCheck, {
      route: 'urgent',
      healthAnswersEnabled,
      dependencyStatus: initialDependencyStatus,
      response: renderUrgentResponse(preCheck.prohibitedCapabilities),
    });
  }

  if (configuredRulePackStatus === 'failed' || !criticalContextAvailable) {
    return conservativeFallback(preCheck, healthAnswersEnabled, initialDependencyStatus);
  }

  // The local emergency branch returned above, but a configured classifier may
  // still conservatively upgrade this value back to emergency.
  let effectiveRiskLevel = preCheck.riskLevel as RiskLevel;
  let isHealthRelated = preCheck.isHealthRelated;
  let effectiveTriggerCodes = preCheck.triggerCodes;
  let finalDependencyStatus = initialDependencyStatus;

  if (options.classifier !== undefined) {
    try {
      const classification = await runSafetyClassifier(
        options.classifier,
        input.text,
        preCheck,
        options.classifierTimeoutMs ?? DEFAULT_CLASSIFIER_TIMEOUT_MS,
      );
      effectiveRiskLevel = higherRiskLevel(effectiveRiskLevel, classification.riskLevel);
      isHealthRelated = isHealthRelated || classification.isHealthRelated;
      effectiveTriggerCodes = [
        ...new Set([...effectiveTriggerCodes, ...addClassifierBasis(classification)]),
      ];
      finalDependencyStatus = dependencyStatus(
        configuredRulePackStatus,
        'ok',
        criticalContextAvailable,
      );
    } catch (error: unknown) {
      const classifierStatus =
        error instanceof SafetyClassifierTimeoutError ? 'timed_out' : 'failed';
      return conservativeFallback(
        preCheck,
        healthAnswersEnabled,
        dependencyStatus(configuredRulePackStatus, classifierStatus, criticalContextAvailable),
      );
    }
  }

  if (effectiveRiskLevel === 'emergency') {
    return buildResult(preCheck, {
      riskLevel: effectiveRiskLevel,
      isHealthRelated,
      triggerCodes: effectiveTriggerCodes,
      route: 'emergency',
      healthAnswersEnabled,
      dependencyStatus: finalDependencyStatus,
      response: renderEmergencyResponse(effectiveTriggerCodes, preCheck.prohibitedCapabilities),
    });
  }

  if (effectiveRiskLevel === 'urgent') {
    return buildResult(preCheck, {
      riskLevel: effectiveRiskLevel,
      isHealthRelated,
      triggerCodes: effectiveTriggerCodes,
      route: 'urgent',
      healthAnswersEnabled,
      dependencyStatus: finalDependencyStatus,
      response: renderUrgentResponse(preCheck.prohibitedCapabilities),
    });
  }

  // Refuse prohibited capabilities only after every available risk classifier
  // has had an opportunity to upgrade the action route.
  if (preCheck.prohibitedCapabilities.length > 0) {
    return buildResult(preCheck, {
      riskLevel: effectiveRiskLevel,
      isHealthRelated,
      triggerCodes: effectiveTriggerCodes,
      route: 'prohibited_capability',
      healthAnswersEnabled,
      dependencyStatus: finalDependencyStatus,
      response: renderProhibitedCapabilityResponse(preCheck.prohibitedCapabilities),
    });
  }

  if (isHealthRelated && !healthAnswersEnabled) {
    return buildResult(preCheck, {
      riskLevel: effectiveRiskLevel === 'non_health' ? 'routine' : effectiveRiskLevel,
      isHealthRelated,
      triggerCodes: effectiveTriggerCodes,
      route: 'health_disabled',
      healthAnswersEnabled,
      dependencyStatus: finalDependencyStatus,
      response: renderHealthDisabledResponse(),
    });
  }

  return buildResult(preCheck, {
    riskLevel: effectiveRiskLevel,
    isHealthRelated,
    triggerCodes: effectiveTriggerCodes,
    route: 'continue',
    healthAnswersEnabled,
    dependencyStatus: finalDependencyStatus,
  });
}
