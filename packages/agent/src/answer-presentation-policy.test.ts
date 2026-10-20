import type { AgentDecision, AgentIntent, RiskLevel } from '@parenting-assistant/contracts';
import { describe, expect, it } from 'vitest';

import {
  answerPresentationInstructions,
  applyAnswerPresentationPolicy,
  assessAnswerPresentation,
  isExplicitDetailedFollowUp,
  isTopicFreeContextualFollowUp,
  resolveAnswerPresentationPolicy,
  type AnswerPresentationMode,
} from './answer-presentation-policy.js';

function policy(
  text: string,
  intent: AgentIntent = 'consultation',
  riskLevel: RiskLevel = 'non_health',
) {
  return resolveAnswerPresentationPolicy({ text, intent, riskLevel });
}

function fixtureDecision(riskLevel: RiskLevel = 'non_health'): AgentDecision {
  return {
    schemaVersion: '1',
    intent: 'consultation',
    riskLevel,
    answer: {
      conclusion: '这是结论，不应该按字符生硬截断。',
      explanation: '这里是补充解释。',
      actions: ['行动一', '行动二', '行动三', '行动四', '行动五', '行动六'],
      observe: ['观察一', '观察二', '观察三', '观察四'],
      escalation: '必要时寻求专业帮助。',
    },
    citations: [],
    proposedRecords: [],
    proposedReviewItems: [],
  };
}

describe('answer presentation policy', () => {
  it.each([
    ['小蛮有哪些玩具？', 'query_memory', 'non_health', 'direct', 1_024, 30, 80],
    ['系统里保存了哪些资料？', 'consultation', 'non_health', 'direct', 1_024, 30, 80],
    ['小蛮最近玩具玩的怎么样？', 'consultation', 'non_health', 'brief', 1_024, 80, 160],
    ['小蛮最近玩具玩的怎样？', 'consultation', 'non_health', 'brief', 1_024, 80, 160],
    ['小蛮最近玩具玩的好不好？', 'consultation', 'non_health', 'brief', 1_024, 80, 160],
    ['我该怎样培养孩子的阅读习惯？', 'consultation', 'non_health', 'guided', 1_024, 120, 240],
    ['我应该怎么陪她玩？', 'consultation', 'non_health', 'guided', 1_024, 120, 240],
    ['什么时候开始亲子阅读？', 'consultation', 'non_health', 'guided', 1_024, 120, 240],
    ['是否可以开始读长一点的绘本？', 'consultation', 'non_health', 'guided', 1_024, 120, 240],
    ['有哪些活动适合两岁宝宝？', 'consultation', 'non_health', 'guided', 1_024, 120, 240],
    ['为什么这么判断？', 'consultation', 'non_health', 'guided', 1_024, 120, 240],
    ['请详细解释一下刚才的判断。', 'consultation', 'non_health', 'detailed', 1_536, 300, 600],
    ['请详细分析这次咳嗽。', 'health_description', 'routine', 'safety', 1_024, 180, 320],
  ] as const satisfies ReadonlyArray<
    readonly [string, AgentIntent, RiskLevel, AnswerPresentationMode, number, number, number]
  >)(
    'selects %s as %s presentation',
    (text, intent, riskLevel, mode, maxOutputTokens, minimum, maximum) => {
      const selected = policy(text, intent, riskLevel);

      expect(selected.mode).toBe(mode);
      expect(selected.maxOutputTokens).toBe(maxOutputTokens);
      expect(selected.targetCharacters).toEqual({ minimum, maximum });
    },
  );

  it.each([
    '详细解释一下',
    '请展开讲讲',
    '再具体说说',
    '逐项说明一下',
    '请展开讲讲，并给出依据',
    '请详细解释一下刚才的回答',
    '请详细解释刚才的判断。',
    '请详细说明上一轮结论',
    '把刚才的内容展开讲讲',
    '请把上一轮回复详细解释一下',
    '针对上一轮回复给出依据',
  ])('recognizes the anchored topic-free follow-up %s', (text) => {
    expect(isExplicitDetailedFollowUp(text)).toBe(true);
  });

  it.each([
    '请详细解释一下宝宝今天咳嗽的问题',
    '展开讲讲并帮我记录下来',
    '逐项说明这份新的体检报告',
    '请删除刚才的记录并详细解释',
    '为什么呢？',
    '请详细解释一下刚才的咳嗽',
    '请详细解释一下刚才的回答并记录下来',
    '把刚才的回答删除',
    '针对上一轮回复分析宝宝今天的咳嗽',
  ])('does not let a new topic or write request inherit prior read context: %s', (text) => {
    expect(isExplicitDetailedFollowUp(text)).toBe(false);
  });

  it.each([
    '为什么',
    '为什么呢？',
    '那为什么',
    '那为什么呢？',
    '为什么这么说？',
    '为什么这么判断',
    '为什么会这样？',
    '为什么啊',
    '为什么这么说呀',
    '请展开讲讲',
  ])('recognizes the strictly anchored contextual follow-up %s', (text) => {
    expect(isTopicFreeContextualFollowUp(text)).toBe(true);
  });

  it.each([
    '为什么宝宝今天咳嗽？',
    '为什么并帮我记录下来',
    '为什么要删除这本书？',
    '那为什么最近睡不好？',
    '为什么这样',
    '为什么是这样',
    '请详细解释一下宝宝今天咳嗽的问题',
  ])('does not inherit a prior topic for a new contextual-looking request: %s', (text) => {
    expect(isTopicFreeContextualFollowUp(text)).toBe(false);
  });

  it('keeps contextual why guided and lets health safety override presentation', () => {
    expect(policy('为什么呢？').mode).toBe('guided');
    expect(policy('为什么宝宝今天咳嗽？', 'health_description', 'routine').mode).toBe('safety');
    expect(isExplicitDetailedFollowUp('为什么呢？')).toBe(false);
  });

  it.each([
    ['不要详细解释，直接说结论。', 'brief'],
    ['不用详细分析，告诉我最近情况。', 'brief'],
    ['无需展开讲讲，给我建议就行。', 'guided'],
    ['我不需要详细解释，给结论就可以。', 'brief'],
    ['不要给出依据，只告诉我有哪些书。', 'brief'],
    ['别详细说明，系统里保存了哪些资料？', 'direct'],
  ] as const)('honors an explicit request not to elaborate: %s', (text, expectedMode) => {
    expect(policy(text).mode).toBe(expectedMode);
    expect(isTopicFreeContextualFollowUp(text)).toBe(false);
  });

  it('still expands when the negation does not govern the detailed request', () => {
    expect(policy('不要只说结论，请详细解释一下。').mode).toBe('detailed');
  });

  it('removes direct-mode advice without discarding a provider explanation', () => {
    const decision = fixtureDecision();
    const presented = applyAnswerPresentationPolicy(
      decision,
      policy('小蛮有多少本书？', 'query_memory'),
    );

    expect(presented.answer).toEqual({
      conclusion: decision.answer.conclusion,
      explanation: decision.answer.explanation,
      actions: [],
      observe: [],
    });
    expect(presented.answer.conclusion).toBe(decision.answer.conclusion);
  });

  it('bounds optional lists structurally for analysis, guidance, and detailed replies', () => {
    const decision = fixtureDecision();

    expect(
      applyAnswerPresentationPolicy(decision, policy('最近表现怎么样？')).answer.actions,
    ).toHaveLength(1);
    expect(
      applyAnswerPresentationPolicy(decision, policy('接下来应该怎么做？')).answer.actions,
    ).toHaveLength(3);
    expect(
      applyAnswerPresentationPolicy(decision, policy('请详细解释一下。')).answer.actions,
    ).toHaveLength(5);
  });

  it('drops complete optional sections before rejecting an otherwise usable brief answer', () => {
    const decision = {
      ...fixtureDecision(),
      answer: {
        conclusion: '结'.repeat(100),
        explanation: '解释'.repeat(90),
        actions: ['行动'.repeat(40)],
        observe: ['观察'.repeat(40)],
      },
    };
    const selected = policy('小满最近玩具玩的怎么样？');
    const presented = applyAnswerPresentationPolicy(decision, selected);

    expect(presented.answer).toEqual({
      conclusion: decision.answer.conclusion,
      explanation: decision.answer.explanation,
      actions: [],
      observe: [],
    });
    expect(assessAnswerPresentation(presented.answer, selected).issues).not.toContain(
      'visible_body_above_hard_maximum',
    );
  });

  it('never slices an overlong conclusion when optional-section compaction is insufficient', () => {
    const conclusion = '结'.repeat(321);
    const selected = policy('小满最近玩具玩的怎么样？');
    const presented = applyAnswerPresentationPolicy(
      {
        ...fixtureDecision(),
        answer: {
          conclusion,
          explanation: '可移除的解释',
          actions: ['可移除的行动'],
          observe: ['可移除的观察'],
        },
      },
      selected,
    );

    expect(presented.answer.conclusion).toBe(conclusion);
    expect(assessAnswerPresentation(presented.answer, selected).issues).toContain(
      'visible_body_above_hard_maximum',
    );
  });

  it('keeps an explanation that can qualify the conclusion and leaves an unsafe-to-compact answer over limit', () => {
    const conclusion = '她已经掌握了这个挑战。';
    const explanation = `但是单次观察不能证明已经掌握。${'这项限制必须保留。'.repeat(35)}`;
    const selected = policy('小满最近玩具玩的怎么样？');
    const presented = applyAnswerPresentationPolicy(
      {
        ...fixtureDecision(),
        answer: {
          conclusion,
          explanation,
          actions: ['可移除的行动'],
          observe: ['可移除的观察'],
        },
      },
      selected,
    );

    expect(presented.answer.explanation).toBe(explanation);
    expect(presented.answer.actions).toEqual([]);
    expect(presented.answer.observe).toEqual([]);
    expect(assessAnswerPresentation(presented.answer, selected).issues).toContain(
      'visible_body_above_hard_maximum',
    );
  });

  it('never compacts a safety answer even when it exceeds the soft target', () => {
    const decision = fixtureDecision('routine');
    const selected = policy('宝宝咳嗽应该怎么办？', 'health_description', 'routine');

    expect(applyAnswerPresentationPolicy(decision, selected)).toBe(decision);
    expect(selected.preserveCompleteSafetyAnswer).toBe(true);
  });

  it('exposes soft-budget assessment for rendering and telemetry without rejecting prose', () => {
    const selected = policy('小蛮有多少本书？', 'query_memory');
    const assessment = assessAnswerPresentation(fixtureDecision().answer, selected);

    expect(assessment.mode).toBe('direct');
    expect(assessment.issues).toEqual(
      expect.arrayContaining([
        'unexpected_explanation',
        'too_many_actions',
        'too_many_observations',
      ]),
    );
    expect(assessment.withinTarget).toBe(false);
  });

  it('counts Unicode code points and exposes the two-times hard ceiling separately', () => {
    const selected = policy('小蛮有多少本书？', 'query_memory');
    const withinHardLimit = assessAnswerPresentation(
      { conclusion: '😀'.repeat(100), actions: [], observe: [] },
      selected,
    );
    const aboveHardLimit = assessAnswerPresentation(
      { conclusion: '😀'.repeat(161), actions: [], observe: [] },
      selected,
    );

    expect(withinHardLimit.visibleCharacters).toBe(100);
    expect(withinHardLimit.issues).not.toContain('visible_body_above_hard_maximum');
    expect(aboveHardLimit.visibleCharacters).toBe(161);
    expect(aboveHardLimit.issues).toContain('visible_body_above_hard_maximum');
  });

  it('gives each mode explicit provider instructions and makes safety limits soft', () => {
    expect(answerPresentationInstructions(policy('最近表现怎么样？')).join('\n')).toContain(
      '80–160 个中文字符',
    );
    const safetyInstructions = answerPresentationInstructions(
      policy('宝宝咳嗽怎么办？', 'health_description', 'routine'),
    ).join('\n');
    expect(safetyInstructions).toContain('软目标');
    expect(safetyInstructions).toContain('不得截断');
  });
});
