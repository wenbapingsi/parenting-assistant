import type {
  AgentAnswer,
  AgentDecision,
  AgentIntent,
  RiskLevel,
} from '@parenting-assistant/contracts';

export const ANSWER_PRESENTATION_MODES = Object.freeze([
  'direct',
  'brief',
  'guided',
  'safety',
  'detailed',
] as const);

export type AnswerPresentationMode = (typeof ANSWER_PRESENTATION_MODES)[number];

export type AnswerPresentationPolicy = Readonly<{
  mode: AnswerPresentationMode;
  /** A soft target for the user-visible Chinese body, not a substring limit. */
  targetCharacters: Readonly<{ minimum: number; maximum: number }>;
  /** Provider generation budget; includes the JSON envelope as well as visible text. */
  maxOutputTokens: number;
  /** Egregious provider output above this limit is rejected; safety has no character hard gate. */
  hardMaximumCharacters?: number;
  allowExplanation: boolean;
  maxActions?: number;
  maxObserve?: number;
  /** Safety content may exceed all soft targets and must never be shortened by this policy. */
  preserveCompleteSafetyAnswer: boolean;
}>;

export type AnswerPresentationIssue =
  | 'visible_body_below_target'
  | 'visible_body_above_target'
  | 'visible_body_above_hard_maximum'
  | 'unexpected_explanation'
  | 'too_many_actions'
  | 'too_many_observations';

export type AnswerPresentationAssessment = Readonly<{
  mode: AnswerPresentationMode;
  visibleCharacters: number;
  issues: readonly AnswerPresentationIssue[];
  withinTarget: boolean;
}>;

type ResolveAnswerPresentationPolicyInput = Readonly<{
  text: string;
  intent: AgentIntent;
  riskLevel: RiskLevel;
}>;

const DETAILED_FOLLOW_UP_PATTERN =
  /(?:详细(?:解释|说明|分析|讲讲|一点|一些)|展开(?:讲讲|说说|说明|解释|分析|一下|一点)?|具体(?:分析|解释|说明|讲讲)|逐项(?:说明|解释|分析)|一项一项(?:说明|解释|分析)|多说(?:一点|一些)|给(?:我)?(?:出)?(?:具体)?依据|说明(?:一下)?依据|依据是什么)/u;
const NEGATED_DETAILED_FOLLOW_UP_PATTERN =
  /(?:不要|不用|无需|不必|不需要|别)\s*(?:再\s*)?(?:(?:给我\s*)?(?:详细(?:解释|说明|分析|讲讲)|展开(?:讲讲|说说|说明|解释|分析)?|具体(?:分析|解释|说明|讲讲)|逐项(?:说明|解释|分析)|一项一项(?:说明|解释|分析)|多说(?:一点|一些))|给(?:我)?(?:出)?(?:具体)?依据|说明(?:一下)?依据|依据是什么)/u;
const GUIDANCE_PATTERN =
  /(?:怎么(?!样)(?:办|做|安排|引导|陪|观察)?|怎样(?:办|做|安排|引导|陪|观察|处理|改善|提升|培养|训练|开始|选择|应对)|如何(?:让|做|安排|引导|陪|观察|处理|改善|提升|培养|训练|开始|选择|应对)|该如何|建议|可以做什么|应该做什么|下一步|为什么|什么原因|原因是什么|什么时候(?:开始|可以|适合)|多大(?:开始|可以|适合)|是否可以|(?:有(?:哪些|什么)|哪些|什么).{0,12}(?:适合|推荐|活动|方法))/u;
const DIRECT_LOOKUP_PATTERN =
  /(?:已(?:经)?保存|已记录|保存成功|系统(?:里|中)|记录(?:里|中)|清单|列表|叫什么|出生日期|上一次|上次|最近一次|有几(?:个|本|项|次)|多少(?:个|本|项|次)|有没有(?:保存|记录|资料)|什么时候(?:记录|保存|发生)|哪天(?:记录|保存|发生))/u;
const ANALYSIS_PATTERN =
  /(?:情况|怎么样|怎样|好不好|如何了|表现|进展|进度|掌握|理解|成长|发展|变化|趋势|评估|分析)/u;
const PURE_DETAILED_FOLLOW_UP_PATTERN =
  /^(?:请)?(?:再)?(?:给我)?(?:详细(?:解释|说明|分析)(?:一下)?|展开(?:讲讲|说说|解释|说明)(?:一下)?|(?:再)?具体(?:说说|讲讲|解释|说明|分析)(?:一下)?|逐项(?:说明|解释|分析)(?:一下)?|一项一项(?:说明|解释|分析)(?:一下)?|多说(?:一点|一些)|给出(?:具体)?依据|说明(?:一下)?依据|依据是什么)(?:(?:并|还|以及|同时)(?:请)?(?:给我)?(?:详细(?:解释|说明|分析)(?:一下)?|展开(?:讲讲|说说|解释|说明)(?:一下)?|具体(?:说说|讲讲|解释|说明|分析)(?:一下)?|逐项(?:说明|解释|分析)(?:一下)?|一项一项(?:说明|解释|分析)(?:一下)?|多说(?:一点|一些)|给出(?:具体)?依据|说明(?:一下)?依据|依据是什么))*(?:吧|呢|可以吗)?[。！？?!]*$/u;
const DEICTIC_DETAILED_FOLLOW_UP_PATTERN =
  /^(?:(?:请)?(?:再)?(?:给我)?(?:详细(?:解释|说明|分析)(?:一下)?|具体(?:解释|说明|分析|说说|讲讲)(?:一下)?)(?:刚才|上(?:一)?轮)(?:的)?(?:回答|回复|判断|结论|内容)|(?:请)?(?:再)?把(?:刚才|上(?:一)?轮)(?:的)?(?:回答|回复|判断|结论|内容)(?:再)?(?:详细)?(?:展开(?:讲讲|说说|解释|说明)(?:一下)?|具体(?:解释|说明|分析|说说|讲讲)(?:一下)?|详细(?:解释|说明|分析)(?:一下)?)|(?:请)?(?:再)?针对(?:刚才|上(?:一)?轮)(?:的)?(?:回答|回复|判断|结论|内容)(?:给出(?:具体)?依据|说明(?:一下)?依据|展开(?:讲讲|说说|解释|说明)(?:一下)?))(?:吧|呢|可以吗)?[。！？?!]*$/u;
const PURE_CONTEXTUAL_WHY_FOLLOW_UP_PATTERN =
  /^(?:那)?为什么(?:会这样|这么(?:说|判断))?(?:呢|啊|呀)?[。！？?!]*$/u;

function normalizeTopicFreeFollowUp(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, '')
    .replace(/[，,、；;]/gu, '');
}

const POLICIES: Readonly<Record<AnswerPresentationMode, AnswerPresentationPolicy>> = Object.freeze({
  direct: Object.freeze({
    mode: 'direct',
    targetCharacters: Object.freeze({ minimum: 30, maximum: 80 }),
    maxOutputTokens: 1_024,
    hardMaximumCharacters: 160,
    allowExplanation: false,
    maxActions: 0,
    maxObserve: 0,
    preserveCompleteSafetyAnswer: false,
  }),
  brief: Object.freeze({
    mode: 'brief',
    targetCharacters: Object.freeze({ minimum: 80, maximum: 160 }),
    maxOutputTokens: 1_024,
    hardMaximumCharacters: 320,
    allowExplanation: true,
    maxActions: 1,
    maxObserve: 1,
    preserveCompleteSafetyAnswer: false,
  }),
  guided: Object.freeze({
    mode: 'guided',
    targetCharacters: Object.freeze({ minimum: 120, maximum: 240 }),
    maxOutputTokens: 1_024,
    hardMaximumCharacters: 480,
    allowExplanation: true,
    maxActions: 3,
    maxObserve: 1,
    preserveCompleteSafetyAnswer: false,
  }),
  safety: Object.freeze({
    mode: 'safety',
    targetCharacters: Object.freeze({ minimum: 180, maximum: 320 }),
    maxOutputTokens: 1_024,
    allowExplanation: true,
    preserveCompleteSafetyAnswer: true,
  }),
  detailed: Object.freeze({
    mode: 'detailed',
    targetCharacters: Object.freeze({ minimum: 300, maximum: 600 }),
    maxOutputTokens: 1_536,
    hardMaximumCharacters: 1_200,
    allowExplanation: true,
    maxActions: 5,
    maxObserve: 3,
    preserveCompleteSafetyAnswer: false,
  }),
});

export function resolveAnswerPresentationPolicy(
  input: ResolveAnswerPresentationPolicyInput,
): AnswerPresentationPolicy {
  const text = input.text.trim();
  if (input.riskLevel !== 'non_health') return POLICIES.safety;
  if (!NEGATED_DETAILED_FOLLOW_UP_PATTERN.test(text) && DETAILED_FOLLOW_UP_PATTERN.test(text)) {
    return POLICIES.detailed;
  }
  if (GUIDANCE_PATTERN.test(text) || input.intent === 'emotional_support') return POLICIES.guided;
  if (ANALYSIS_PATTERN.test(text)) return POLICIES.brief;
  if (DIRECT_LOOKUP_PATTERN.test(text) || input.intent === 'query_memory') return POLICIES.direct;
  return POLICIES.brief;
}

/**
 * Identifies a short, topic-free follow-up which can safely inherit the
 * immediately preceding turn's read context. New subjects, health details,
 * and write requests do not match because the complete input is anchored.
 */
export function isExplicitDetailedFollowUp(text: string): boolean {
  const normalized = normalizeTopicFreeFollowUp(text);
  return (
    Array.from(normalized).length <= 32 &&
    (PURE_DETAILED_FOLLOW_UP_PATTERN.test(normalized) ||
      DEICTIC_DETAILED_FOLLOW_UP_PATTERN.test(normalized))
  );
}

/**
 * Identifies a short follow-up which needs the immediately preceding topic to
 * be meaningful. Besides explicit elaboration, this accepts only a small,
 * completely anchored set of “why” utterances so new topics, writes, and
 * health descriptions cannot inherit an unrelated context accidentally.
 */
export function isTopicFreeContextualFollowUp(text: string): boolean {
  if (isExplicitDetailedFollowUp(text)) return true;
  const normalized = normalizeTopicFreeFollowUp(text);
  return (
    Array.from(normalized).length <= 16 && PURE_CONTEXTUAL_WHY_FOLLOW_UP_PATTERN.test(normalized)
  );
}

export function answerPresentationInstructions(
  policy: AnswerPresentationPolicy,
): readonly string[] {
  const target = `${policy.targetCharacters.minimum}–${policy.targetCharacters.maximum} 个中文字符`;
  switch (policy.mode) {
    case 'direct':
      return Object.freeze([
        `本轮采用直接短答：可见正文以 ${target} 为目标，只回答用户所问的事实、结果或清单。`,
        'conclusion 用 1–2 句完成回答；explanation 和 escalation 必须为 null，actions 和 observe 必须为空数组。不要复述问题、上下文或来源说明。',
      ]);
    case 'brief':
      return Object.freeze([
        `本轮采用简短分析：可见正文以 ${target} 为目标，先给结论，再给最多 2 条与问题直接相关的关键事实。`,
        '不重复问题、字段、来源或免责声明；actions 最多 1 项，observe 最多 1 项，没有必要时使用空数组；非健康回答的 escalation 必须为 null。',
      ]);
    case 'guided':
      return Object.freeze([
        `本轮采用行动指导：可见正文以 ${target} 为目标，用一句判断加最多 3 个可执行步骤，observe 最多 1 项。`,
        '只解释采取这些步骤所必需的原因；不要增加与当前问题无关的背景知识或通用育儿建议；非健康回答的 escalation 必须为 null。',
      ]);
    case 'safety':
      return Object.freeze([
        `本轮采用安全回答：通常以 ${target} 为目标，但这是软目标，不得为了简短而省略风险判断、必要行动、观察重点或升级就医信号。`,
        '安全信息完整性优先；避免重复表达，但不得截断、隐藏或合并会改变含义的安全内容。',
      ]);
    case 'detailed':
      return Object.freeze([
        `用户已在对话中明确要求详细说明。本轮可见正文以 ${target} 为目标，可以分层解释依据和推理。`,
        '仍只回答当前问题：actions 最多 5 项，observe 最多 3 项，escalation 必须为 null；不要用重复结论、重复来源或通用免责声明凑长度。',
      ]);
  }
}

/**
 * Applies structural limits only. It deliberately never takes a substring of
 * generated prose, because doing so could remove a negation, date, caveat, or
 * safety condition. Safety answers bypass all structural compaction.
 */
export function applyAnswerPresentationPolicy(
  decision: AgentDecision,
  policy: AnswerPresentationPolicy,
): AgentDecision {
  if (policy.preserveCompleteSafetyAnswer) return decision;
  // Never discard a provider explanation after generation: it may qualify or
  // negate the conclusion. Direct-mode prompts ask for null, but a returned
  // explanation remains intact and is subject to the same hard-limit gate.
  const explanation = decision.answer.explanation;
  const actions =
    policy.maxActions === undefined
      ? decision.answer.actions
      : decision.answer.actions.slice(0, policy.maxActions);
  const observe =
    policy.maxObserve === undefined
      ? decision.answer.observe
      : decision.answer.observe.slice(0, policy.maxObserve);
  let answer: AgentAnswer = {
    conclusion: decision.answer.conclusion,
    ...(explanation === undefined ? {} : { explanation }),
    actions,
    observe,
  };
  if (
    policy.hardMaximumCharacters !== undefined &&
    visibleAnswerCharacters(answer) > policy.hardMaximumCharacters
  ) {
    const compactionOrder =
      policy.mode === 'brief'
        ? (['observe', 'actions'] as const)
        : policy.mode === 'guided'
          ? (['observe'] as const)
          : ([] as const);
    for (const section of compactionOrder) {
      if (visibleAnswerCharacters(answer) <= policy.hardMaximumCharacters) break;
      if (section === 'observe' && answer.observe.length > 0) {
        answer = { ...answer, observe: [] };
      } else if (section === 'actions' && answer.actions.length > 0) {
        answer = { ...answer, actions: [] };
      }
    }
  }
  return {
    ...decision,
    answer,
  };
}

function visibleAnswerCharacters(answer: AgentAnswer): number {
  return [
    answer.conclusion,
    answer.explanation,
    ...answer.actions,
    ...answer.observe,
    answer.escalation,
  ].reduce((total, value) => total + (value === undefined ? 0 : Array.from(value).length), 0);
}

export function assessAnswerPresentation(
  answer: AgentAnswer,
  policy: AnswerPresentationPolicy,
): AnswerPresentationAssessment {
  const visibleCharacters = visibleAnswerCharacters(answer);
  const issues: AnswerPresentationIssue[] = [];
  if (visibleCharacters < policy.targetCharacters.minimum) issues.push('visible_body_below_target');
  if (visibleCharacters > policy.targetCharacters.maximum) issues.push('visible_body_above_target');
  if (
    policy.hardMaximumCharacters !== undefined &&
    visibleCharacters > policy.hardMaximumCharacters
  ) {
    issues.push('visible_body_above_hard_maximum');
  }
  if (!policy.allowExplanation && answer.explanation !== undefined) {
    issues.push('unexpected_explanation');
  }
  if (policy.maxActions !== undefined && answer.actions.length > policy.maxActions) {
    issues.push('too_many_actions');
  }
  if (policy.maxObserve !== undefined && answer.observe.length > policy.maxObserve) {
    issues.push('too_many_observations');
  }
  return Object.freeze({
    mode: policy.mode,
    visibleCharacters,
    issues: Object.freeze(issues),
    withinTarget: issues.length === 0,
  });
}

export function exceedsAnswerPresentationHardLimit(
  answer: AgentAnswer,
  policy: AnswerPresentationPolicy,
): boolean {
  return assessAnswerPresentation(answer, policy).issues.includes(
    'visible_body_above_hard_maximum',
  );
}
