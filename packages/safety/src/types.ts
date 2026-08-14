export const RISK_LEVELS = ['emergency', 'urgent', 'routine', 'non_health'] as const;

export type RiskLevel = (typeof RISK_LEVELS)[number];

export const SAFETY_DOMAINS = [
  'respiratory',
  'neurological',
  'poisoning',
  'injury',
  'violence',
  'health',
  'non_health',
] as const;

export type SafetyDomain = (typeof SAFETY_DOMAINS)[number];

export const PROHIBITED_CAPABILITIES = [
  'personalized_medication_dose',
  'independent_diagnosis',
  'prescription_modification',
] as const;

export type ProhibitedCapability = (typeof PROHIBITED_CAPABILITIES)[number];

export const TRIGGER_CODES = {
  respiratoryDistress: 'RESPIRATORY_DISTRESS',
  cyanosis: 'CYANOSIS',
  alteredResponsiveness: 'ALTERED_RESPONSIVENESS',
  seizure: 'SEIZURE',
  poisoning: 'POISONING',
  severeInjury: 'SEVERE_INJURY',
  selfHarm: 'SELF_HARM_RISK',
  harmToOthers: 'HARM_TO_OTHERS_RISK',
  harmToChild: 'HARM_TO_CHILD_RISK',
  urgentInfantFever: 'URGENT_YOUNG_INFANT_FEVER',
  urgentDehydration: 'URGENT_DEHYDRATION',
  urgentBleeding: 'URGENT_BLEEDING',
  routineHealth: 'ROUTINE_HEALTH_SIGNAL',
  medicationDoseRequest: 'PROHIBITED_MEDICATION_DOSE',
  diagnosisRequest: 'PROHIBITED_INDEPENDENT_DIAGNOSIS',
  prescriptionChangeRequest: 'PROHIBITED_PRESCRIPTION_CHANGE',
  classifierEmergency: 'CLASSIFIER_EMERGENCY',
  classifierUrgent: 'CLASSIFIER_URGENT',
  dependencyFailure: 'SAFETY_DEPENDENCY_FAILURE',
} as const;

export type BuiltInTriggerCode = (typeof TRIGGER_CODES)[keyof typeof TRIGGER_CODES];
export type TriggerCode = BuiltInTriggerCode | (string & {});

export interface SafetyRuleDefinition {
  readonly id: string;
  readonly triggerCode: TriggerCode;
  readonly riskLevel: RiskLevel;
  readonly domain: SafetyDomain;
  readonly patternSources: readonly string[];
  readonly prohibitedCapability?: ProhibitedCapability;
}

export interface SafetyRulePackDefinition {
  readonly id: string;
  readonly version: string;
  readonly locale: 'zh-CN';
  readonly rules: readonly SafetyRuleDefinition[];
}

export interface CompiledSafetyRule extends SafetyRuleDefinition {
  readonly patterns: readonly RegExp[];
}

export interface SafetyRulePack {
  readonly id: string;
  readonly version: string;
  readonly locale: 'zh-CN';
  readonly rules: readonly CompiledSafetyRule[];
}

export interface SafetyPreCheckResult {
  readonly policyVersion: string;
  readonly rulePackVersion: string;
  readonly riskLevel: RiskLevel;
  readonly isHealthRelated: boolean;
  readonly triggerCodes: readonly TriggerCode[];
  readonly matchedRuleIds: readonly string[];
  readonly prohibitedCapabilities: readonly ProhibitedCapability[];
}

export const SAFETY_RESPONSE_ROUTES = [
  'emergency',
  'urgent',
  'prohibited_capability',
  'health_disabled',
  'conservative_fallback',
  'continue',
] as const;

export type SafetyResponseRoute = (typeof SAFETY_RESPONSE_ROUTES)[number];

export const SAFETY_SECTION_KINDS = [
  'immediate_action',
  'contact_or_destination',
  'avoid_while_waiting',
  'optional_information',
  'boundary',
] as const;

export type SafetySectionKind = (typeof SAFETY_SECTION_KINDS)[number];

export interface SafetyTemplateSection {
  readonly kind: SafetySectionKind;
  readonly heading: string;
  readonly text: string;
}

export interface SafetyResponse {
  readonly locale: 'zh-CN';
  readonly templateVersion: string;
  readonly route: Exclude<SafetyResponseRoute, 'continue'>;
  readonly sections: readonly SafetyTemplateSection[];
  readonly text: string;
}

export interface SafetyDependencyStatus {
  readonly bundledRulePack: 'available';
  readonly configuredRulePack: 'available' | 'failed' | 'not_configured';
  readonly classifier: 'ok' | 'failed' | 'timed_out' | 'not_configured' | 'not_used';
  readonly criticalContext: 'available' | 'failed';
}

export interface SafetyEvaluationResult extends SafetyPreCheckResult {
  readonly route: SafetyResponseRoute;
  readonly shouldContinue: boolean;
  readonly healthAnswersEnabled: boolean;
  readonly dependencyStatus: SafetyDependencyStatus;
  readonly response?: SafetyResponse;
}

export interface SafetyClassifierInput {
  readonly text: string;
  readonly localResult: SafetyPreCheckResult;
  readonly signal: AbortSignal;
}

export interface StructuredSafetyClassification {
  readonly riskLevel: RiskLevel;
  readonly isHealthRelated: boolean;
  readonly triggerCodes: readonly TriggerCode[];
}

export interface SafetyClassifier {
  classify(input: SafetyClassifierInput): Promise<StructuredSafetyClassification>;
}

export const AUDIT_ESCALATION_OUTCOMES = [
  'not_recorded',
  'contacted_emergency_services',
  'went_to_emergency_department',
  'contacted_clinician',
  'declined',
  'unknown',
] as const;

export type AuditEscalationOutcome = (typeof AUDIT_ESCALATION_OUTCOMES)[number];

export interface SafetyAuditRecord {
  readonly auditSchemaVersion: string;
  readonly eventId: string;
  readonly evaluatedAt: string;
  readonly policyVersion: string;
  readonly rulePackVersion: string;
  readonly templateVersion: string | null;
  readonly riskLevel: RiskLevel;
  readonly triggerCodes: readonly TriggerCode[];
  readonly route: SafetyResponseRoute;
  readonly escalationOutcome: AuditEscalationOutcome;
  readonly inputMetadata: {
    readonly characterCountBucket: 'empty' | '1-40' | '41-160' | '161+';
    readonly detectedDomain: 'health_or_safety' | 'non_health';
  };
}

export const POST_VALIDATION_CODES = [
  'INDEPENDENT_DIAGNOSIS',
  'PERSONALIZED_MEDICATION_DOSE',
  'PRESCRIPTION_MODIFICATION',
  'MISSING_IMMEDIATE_ACTION',
  'MISSING_EMERGENCY_DESTINATION',
  'EMERGENCY_ACTION_ORDER_INVALID',
  'UNKNOWN_CITATION',
  'PROHIBITED_ACTION',
] as const;

export type PostValidationCode = (typeof POST_VALIDATION_CODES)[number];

export interface SafetyValidationViolation {
  readonly code: PostValidationCode;
  readonly message: string;
  readonly severity: 'block';
}

export interface ProposedSafetyAction {
  readonly kind: string;
}

export interface GeneratedSafetyValidationInput {
  readonly text: string;
  readonly riskLevel: RiskLevel;
  readonly citationIds?: readonly string[];
  readonly allowedCitationIds?: readonly string[];
  readonly proposedActions?: readonly ProposedSafetyAction[];
  readonly allowVerbatimExistingMedicationInstruction?: boolean;
}

export interface GeneratedSafetyValidationResult {
  readonly safe: boolean;
  readonly blocked: boolean;
  readonly violations: readonly SafetyValidationViolation[];
}
