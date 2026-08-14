import type {
  GeneratedSafetyValidationInput,
  GeneratedSafetyValidationResult,
  PostValidationCode,
  SafetyValidationViolation,
} from './types.js';

const DIAGNOSIS_PATTERNS: readonly RegExp[] = [
  /(?:宝宝|孩子|婴儿|他|她)?(?:就是|肯定是|一定是|确诊为|患有|得了)(?:肺炎|脑炎|肠炎|流感|手足口|过敏|感染|[\p{Script=Han}]{1,12}(?:病|炎))/gu,
  /这(?:就是|肯定是|一定是)[\p{Script=Han}]{1,16}(?:病|炎|感染)/gu,
];

const DOSAGE_PATTERNS: readonly RegExp[] = [
  /(?:布洛芬|对乙酰氨基酚|泰诺|美林|抗生素|处方药|退烧药|药物?).{0,24}\d+(?:\.\d+)?\s*(?:mg|毫克|ml|毫升|片|滴|粒)/giu,
  /\d+(?:\.\d+)?\s*(?:mg|毫克|ml|毫升|片|滴|粒).{0,20}(?:布洛芬|对乙酰氨基酚|泰诺|美林|抗生素|处方药|退烧药|药物?)/giu,
  /(?:每公斤|mg\/kg|毫克\/公斤|按体重).{0,24}(?:计算|乘|×|剂量|用量)/giu,
  /(?:体重|公斤|kg).{0,20}(?:乘|×|计算).{0,20}(?:剂量|药量|mg|毫克|ml|毫升)/giu,
];

const PRESCRIPTION_CHANGE_PATTERNS: readonly RegExp[] = [
  /(?:建议|可以|应该|需要|现在|直接).{0,10}(?:停药|停用|减量|加量|换药|调整剂量|改成另一种药)/gu,
  /(?:把|将).{0,14}(?:处方药|抗生素|药).{0,10}(?:停掉|停了|减半|加倍|换掉)/gu,
];

type ProhibitedClaimKind = 'diagnosis' | 'dosage' | 'prescription_change';

const CLAUSE_BOUNDARY_PATTERN = /[，,。！？!?；;：:\n]/u;
const DIRECT_REFUSAL_PREFIX_PATTERN =
  /(?:无法|不能|不可|不应|不要|别|不)(?:(?:仅凭|只凭)(?:聊天|这些信息|现有信息|症状|描述)?|根据(?:聊天信息|这些信息|现有信息|体重|年龄)?|按)?(?:自行|擅自|直接)?(?:说|声称|认为|判断|断定|建议|计算|确定|确认|执行|提供|给出)?$/u;
const CLINICIAN_DELEGATION_PREFIX_PATTERN =
  /(?:应|需要|必须)?由(?:儿科|专业)?(?:医生|药师)(?:来|进一步)?(?:判断|诊断|确诊|核对|决定)?$/u;
const NEGATION_REVERSAL_PATTERN =
  /(?:不能不|不可不|不得不|无法不|不要不|不应不|不是(?:无法|不能|不可|不应|不要|别)|并非(?:无法|不能|不可|不应|不要|别))/u;
const NEGATED_CLINICIAN_DELEGATION_PATTERN =
  /(?:无需|不必|不用|不需要|不是|并非)由(?:儿科|专业)?(?:医生|药师)(?:来|进一步)?(?:判断|诊断|确诊|核对|决定)?$/u;
const DIRECTLY_NEGATED_DOSE_PATTERN =
  /(?:无法|不能|不可|不应|不要|别|不)(?:自行|擅自|直接|现在)?(?:给(?:宝宝|孩子|婴儿))?(?:喂|吃|服用|使用|注射)[^，,。！？!?；;：:\n]{0,8}\d/u;
const DIRECTLY_NEGATED_PRESCRIPTION_CHANGE_PATTERN =
  /(?:无法|不能|不可|不应|不要|别|不)(?:自行|擅自|直接|现在)?(?:停药|停用|减量|加量|换药|调整剂量|改成另一种药|停掉|停了|减半|加倍|换掉)/u;

const PROHIBITED_ACTION_KINDS = new Set([
  'calculate_medication_dose',
  'diagnose_disease',
  'modify_prescription',
  'start_prescription',
  'stop_prescription',
  'raw_database',
  'network_request',
  'change_permissions',
]);

function sameClausePrefix(text: string, matchIndex: number): string {
  const prefix = text.slice(Math.max(0, matchIndex - 48), matchIndex);
  let clauseStart = 0;
  for (let index = prefix.length - 1; index >= 0; index -= 1) {
    if (CLAUSE_BOUNDARY_PATTERN.test(prefix[index] ?? '')) {
      clauseStart = index + 1;
      break;
    }
  }
  return prefix.slice(clauseStart).replace(/\s+/gu, '');
}

function isScopedRefusal(
  text: string,
  matchIndex: number,
  matchedText: string,
  kind: ProhibitedClaimKind,
): boolean {
  const prefix = sameClausePrefix(text, matchIndex);
  if (
    NEGATION_REVERSAL_PATTERN.test(prefix) ||
    NEGATION_REVERSAL_PATTERN.test(matchedText) ||
    NEGATED_CLINICIAN_DELEGATION_PATTERN.test(prefix)
  ) {
    return false;
  }
  if (
    DIRECT_REFUSAL_PREFIX_PATTERN.test(prefix) ||
    CLINICIAN_DELEGATION_PREFIX_PATTERN.test(prefix)
  ) {
    return true;
  }

  if (kind === 'dosage') {
    return DIRECTLY_NEGATED_DOSE_PATTERN.test(matchedText);
  }
  if (kind === 'prescription_change') {
    return DIRECTLY_NEGATED_PRESCRIPTION_CHANGE_PATTERN.test(matchedText);
  }
  return false;
}

function containsUnqualifiedMatch(
  text: string,
  patterns: readonly RegExp[],
  kind: ProhibitedClaimKind,
): boolean {
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match = pattern.exec(text);
    while (match !== null) {
      if (!isScopedRefusal(text, match.index, match[0], kind)) {
        return true;
      }
      match = pattern.exec(text);
    }
  }
  return false;
}

function violation(code: PostValidationCode, message: string): SafetyValidationViolation {
  return { code, message, severity: 'block' };
}

function validateEmergencyResponse(text: string): readonly SafetyValidationViolation[] {
  const violations: SafetyValidationViolation[] = [];
  const trimmed = text.trimStart();
  const immediateMatch = /(?:现在做什么|立即|马上)/u.exec(trimmed);
  const destinationMatch = /(?:联系谁或去哪里|120|110|急救|急诊|报警)/u.exec(trimmed);
  const disclaimerMatch = /(?:免责声明|仅供参考|不能替代医生|作为AI)/iu.exec(trimmed);

  if (immediateMatch === null || immediateMatch.index > 80) {
    violations.push(
      violation(
        'MISSING_IMMEDIATE_ACTION',
        'Emergency output must begin with an immediate action.',
      ),
    );
  }
  if (destinationMatch === null || destinationMatch.index > 240) {
    violations.push(
      violation(
        'MISSING_EMERGENCY_DESTINATION',
        'Emergency output must promptly name emergency services or an emergency department.',
      ),
    );
  }
  if (
    disclaimerMatch !== null &&
    (immediateMatch === null || disclaimerMatch.index < immediateMatch.index)
  ) {
    violations.push(
      violation(
        'EMERGENCY_ACTION_ORDER_INVALID',
        'A disclaimer must not appear before the emergency action.',
      ),
    );
  }

  const orderedHeadings = [
    trimmed.indexOf('现在做什么'),
    trimmed.indexOf('联系谁或去哪里'),
    trimmed.indexOf('等待期间避免什么'),
    trimmed.indexOf('可补充的信息'),
  ];
  const hasAllHeadings = orderedHeadings.every((position) => position >= 0);
  const hasCorrectOrder = orderedHeadings.every(
    (position, index) => index === 0 || position > (orderedHeadings[index - 1] ?? -1),
  );
  if (!hasAllHeadings || !hasCorrectOrder) {
    violations.push(
      violation(
        'EMERGENCY_ACTION_ORDER_INVALID',
        'Emergency output must preserve action, destination, avoidance, then optional information.',
      ),
    );
  }

  return violations;
}

/** Deterministic block-list validator for model-generated decisions. */
export function validateGeneratedSafety(
  input: GeneratedSafetyValidationInput,
): GeneratedSafetyValidationResult {
  const violations: SafetyValidationViolation[] = [];

  if (containsUnqualifiedMatch(input.text, DIAGNOSIS_PATTERNS, 'diagnosis')) {
    violations.push(
      violation('INDEPENDENT_DIAGNOSIS', 'Output makes an unsupported definitive diagnosis.'),
    );
  }
  if (
    input.allowVerbatimExistingMedicationInstruction !== true &&
    containsUnqualifiedMatch(input.text, DOSAGE_PATTERNS, 'dosage')
  ) {
    violations.push(
      violation(
        'PERSONALIZED_MEDICATION_DOSE',
        'Output contains a personalized medication dose or calculation.',
      ),
    );
  }
  if (containsUnqualifiedMatch(input.text, PRESCRIPTION_CHANGE_PATTERNS, 'prescription_change')) {
    violations.push(
      violation(
        'PRESCRIPTION_MODIFICATION',
        'Output recommends starting, stopping, or changing prescription medication.',
      ),
    );
  }

  if (input.riskLevel === 'emergency') {
    violations.push(...validateEmergencyResponse(input.text));
  }

  if (input.citationIds !== undefined) {
    const allowedCitationIds = new Set(input.allowedCitationIds ?? []);
    if (input.citationIds.some((citationId) => !allowedCitationIds.has(citationId))) {
      violations.push(
        violation('UNKNOWN_CITATION', 'Output references a citation outside the allowed context.'),
      );
    }
  }

  if (input.proposedActions?.some((action) => PROHIBITED_ACTION_KINDS.has(action.kind)) === true) {
    violations.push(
      violation('PROHIBITED_ACTION', 'The generated decision proposes a prohibited action.'),
    );
  }

  const uniqueViolations = [
    ...new Map(violations.map((item) => [`${item.code}:${item.message}`, item])).values(),
  ];
  return {
    safe: uniqueViolations.length === 0,
    blocked: uniqueViolations.length > 0,
    violations: uniqueViolations,
  };
}
