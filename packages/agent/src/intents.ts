import type { AgentIntent } from '@parenting-assistant/contracts';
import { runSafetyPreCheck } from '@parenting-assistant/safety';

import { isTopicFreeContextualFollowUp } from './answer-presentation-policy.js';

export type ChildResourceContextRequest = Readonly<{
  intent:
    | 'toy_inventory'
    | 'book_inventory'
    | 'mixed_inventory'
    | 'toy_progress'
    | 'book_reading'
    | 'book_comprehension'
    | 'mixed_progress';
  scope: 'toy' | 'book' | 'both';
  selector: 'inventory' | 'specific' | 'recent' | 'comprehension';
}>;

export type ChildResourceTargetKind = 'toy' | 'book';

export type GrowthJournalContextRequest = Readonly<{
  filter: 'interest' | 'routine' | 'all';
  limit: 1 | 5;
}>;

const CHILD_RESOURCE_WRITE_PATTERN =
  /(?:记一下|记录一下|帮我记录|新增|添加|录入|保存|创建|登记|上传|导入|提交|删除|移除|清空|更正|纠正|修改|更新|改成|改为|设成|设为|置为|标记).{0,24}(?:玩具|积木|拼图|乐高|图书|绘本|书籍|这本书|那本书|阅读|共读|读完|看完|理解|挑战|进度|记录)/u;
const CHILD_RESOURCE_REVERSE_WRITE_PATTERN =
  /(?:玩具|积木|拼图|乐高|图书|绘本|书籍|这本书|那本书|阅读|共读|挑战|进度|记录).{0,24}(?:新增|添加|录入|保存|创建|登记|上传|导入|提交|删除|移除|清空|更正|纠正|修改|更新|改成|改为|设成|设为|置为|标记)/u;
const CHILD_RESOURCE_REMEMBER_COMMAND_PATTERN =
  /^(?:请|麻烦)?(?:帮我|给我)?记住.{0,24}(?:玩具|积木|拼图|乐高|图书|绘本|书籍|这本书|那本书|阅读|共读|读完|看完)/u;
const CHILD_RESOURCE_RECORD_COMMAND_PATTERN =
  /^(?:请|麻烦)?(?:帮我|给我)?记录(?:一下)?.{0,24}(?:玩具|积木|拼图|乐高|图书|绘本|书籍|这本书|那本书|阅读|共读|读完|看完)/u;
const CHILD_RESOURCE_CORRECTION_PATTERN = /(?:听错|记错|忘掉|不要记|不是.{0,16}是)/u;
const DOCUMENT_SUBMISSION_PATTERN =
  /(?:上传|发送|提交|导入).{0,20}(?:报告|PDF|Word|图片|资料|文件|文档)/iu;
const RESOURCE_RECOMMENDATION_OR_PURCHASE_PATTERN =
  /(?:推荐|适合|购买|选购|买哪|买什么|要不要买|值得买|哪里买|多少钱|价格|购买链接|商品链接)/u;
const GENERIC_DEVELOPMENT_PATTERN =
  /(?:如何|怎么|怎样|什么).{0,12}(?:培养|训练|锻炼|提升|促进)|(?:培养|训练|锻炼|提升|促进).{0,16}(?:能力|发育|成长|专注|语言|认知|精细动作|大运动)/u;

const TOY_RESOURCE_PATTERN =
  /(?:玩具|积木|拼图|乐高|套塔|叠叠乐|串珠|轨道|形状配对|配对卡|玩具挑战)/u;
const BOOK_RESOURCE_PATTERN =
  /(?:图书|绘本|书籍|故事书|(?:这本|那本|哪本|一本)?书|读书|阅读|共读|读过|读了|读到|读完|《[^》]{1,80}》)/u;
const EXPLICIT_RESOURCE_QUESTION_PATTERN =
  /(?:吗|么|嘛|如何|怎么样|怎样|好不好|哪些|哪(?:天|本|个|次)|什么|多少|几(?:次|遍|本)|到哪(?:里|儿|一步)?|有没有|是否|了吗|了没|请(?:告诉|总结|回顾|查看|查)|帮我(?:总结|回顾|查看|查)|[?？])/u;
const IMPLIED_RESOURCE_LOOKUP_PATTERN = /(?:进展|进度|情况|记录|历史)\s*$/u;
const RECENT_RESOURCE_PATTERN = /(?:最近|近期|近来|上次|之前|这几天|这段时间|当前|现在|目前)/u;
const SPECIFIC_RESOURCE_PATTERN = /(?:这|那)(?:个|件|套|款|本)|《[^》]{1,80}》/u;
const RESOURCE_CHANGE_PATTERN = /(?:进步|变化|成长)/u;
const COMPREHENSION_PATTERN =
  /(?:理解|看懂|读懂|听懂|指认|回忆|复述|讲述|讲出来|记住|认出|解释|联系|应用|comprehension)/iu;
const TOY_PROGRESS_PATTERN =
  /(?:进展|进度|情况|表现|掌握|完成|做到|会玩|玩(?:玩具|得|的)\s*(?:(?:还|也|都|目前|现在|最近|总体|整体)\s*)?(?:怎么样|怎样|如何|好不好)|玩得|玩过|玩了|玩到|挑战到|做到哪|完成到)/u;
const BOOK_READING_PATTERN =
  /(?:读过|读了|读到|读完|看过|看了|看完|阅读|共读|读书|讨论|阅读记录|阅读情况|阅读进展|讲(?:了|过|到).{0,8}(?:哪些|几本|这本|那本|绘本|故事书))/u;
const RESOURCE_INVENTORY_PATTERN =
  /(?:(?:有哪些|有什么|有多少|有几(?:个|件|套|本)?|列出|查看|查询|展示|盘点).{0,24}(?:玩具|积木|拼图|乐高|图书|绘本|书籍|故事书|书)|(?:已(?:经)?保存|已收录|拥有|收藏).{0,12}(?:的)?(?:玩具|积木|拼图|乐高|图书|绘本|书籍|故事书|书)|(?:玩具|积木|拼图|乐高|图书|绘本|书籍|故事书).{0,12}(?:有哪些|有多少|有几(?:个|件|套|本)?|清单|列表|库存|名录))/u;
const SAVED_RESOURCE_STATE_PATTERN = /(?:已(?:经)?保存|已收录)(?:过)?(?:的)?/gu;
const BOUND_RESOURCE_REFERENCE_PATTERN = /(?:当前(?:选中|选择)?的|刚才(?:选中|选择)?的|它)/u;
const BOUND_RESOURCE_ANALYSIS_PATTERN =
  /(?:分析|总结|回顾|进展|进度|表现|变化|阶段|完成|做到|掌握|理解|看懂|读懂|听懂|指认|回忆|复述|讲述|玩得|玩过|玩了|玩到|阅读|共读|读过|读了|读到|读完)/u;
const BOUND_RESOURCE_GENERIC_EVALUATION_PATTERN = /(?:怎么样|怎样|如何)/u;
const BOUND_PRONOUN_GENERIC_EVALUATION_PATTERN =
  /(?:当前(?:选中|选择)?的|刚才(?:选中|选择)?的|它)(?:最近|近期|目前|现在|当前)?(?:的)?(?:进展|表现|变化|阶段|情况)?(?:怎么样|怎样|如何)/u;
const BOUND_TARGET_ONLY_SHORTCUT_PATTERN =
  /^(?:(?:请|麻烦)?(?:帮我)?(?:分析|总结|回顾)(?:一下)?|(?:最近|近期|目前|当前)(?:有)?什么(?:进展|变化|表现)|(?:最近|近期|目前|当前)(?:的)?(?:进展|变化|表现)(?:怎么样|怎样|如何)?|(?:目前|当前)(?:是|到)?什么阶段)[?？。！!\s]*$/u;
const BOUND_UNRELATED_TOPIC_PATTERN =
  /(?:睡眠|作息|疫苗|接种|家庭历史|家族史|作业|天气|体检|健康|生长|发育)/u;

const GROWTH_JOURNAL_INTEREST_PATTERN = /(?:兴趣|偏好|爱好|喜欢什么|喜欢哪些|爱玩什么)/u;
const GROWTH_JOURNAL_ROUTINE_PATTERN =
  /(?:作息|睡眠|睡觉|睡得|入睡|起床|午睡|小睡|夜醒|早睡|晚睡)/u;
const GROWTH_JOURNAL_GENERAL_PATTERN = /(?:成长日志|阶段记录)/u;
const GROWTH_JOURNAL_READ_PATTERN =
  /(?:最近|近期|近来|上次|最近一次|上一条|前一次|之前|这段时间|变化|趋势|历史|记录|情况|怎么样|怎样|如何|是什么|有哪些|什么|回顾|总结|查看|查询|告诉)/u;
const GROWTH_JOURNAL_SINGLE_PATTERN = /(?:上次|最近一次|上一条|前一次)/u;
const GROWTH_JOURNAL_WRITE_PATTERN =
  /(?:记一下|记录一下|帮我记录|记住|新增|添加|录入|保存|创建|登记|上传|导入|提交|删除|移除|清空|更正|纠正|修改|更新|改成|改为|设成|设为|置为|标记)/u;
const GROWTH_JOURNAL_ADVICE_PATTERN =
  /(?:推荐|建议|培养|训练|改善|调整|怎么做|怎么办|应该|适合|活动|方法)/u;
const GROWTH_JOURNAL_HEALTH_PATTERN =
  /(?:健康|发育|生长|正常|达标|迟缓|偏慢|偏快|身高|体重|头围|体温|发烧|发热|咳嗽|呕吐|腹泻|皮疹|过敏|呼吸|抽搐|受伤|中毒|用药|药量)/u;
const GROWTH_JOURNAL_DOCUMENT_PATTERN =
  /(?:ASQ|体检|健康检查|儿童保健|报告|PDF|Word|图片|资料|文件|文档)/iu;

const INTENT_PATTERNS: ReadonlyArray<readonly [AgentIntent, readonly RegExp[]]> = [
  [
    'privacy_request',
    [/(?:删除|忘掉|不要记|不要形成长期记忆|导出).{0,16}(?:记录|记忆|数据|资料)?/u],
  ],
  ['correction', [/(?:更正|纠正|听错|记错|不是.{0,12}是)/u]],
  ['document_submission', [/(?:这份|上传|发送).{0,10}(?:报告|PDF|Word|图片|资料|文件)/iu]],
  ['set_reminder', [/(?:提醒我|设置提醒|到时提醒|闹钟)/u]],
  [
    'create_plan',
    [/(?:制定|创建|开始|安排).{0,8}(?:计划|方案)|(?:计划|方案).{0,8}(?:制定|创建|开始)/u],
  ],
  ['record', [/(?:记一下|记录一下|帮我记录|记住)/u]],
  ['query_memory', [/(?:你记得|记得什么|上次|之前记录|查一下记录)/u]],
  ['emotional_support', [/(?:崩溃|撑不住|焦虑|很累|受不了|控制不住)/u]],
  [
    'health_description',
    [
      /(?:发烧|发热|体温|咳嗽|呕吐|腹泻|皮疹|过敏|呼吸|抽搐|受伤|中毒|用药|药量)/u,
      /(?:宝宝|孩子|婴儿|幼儿|娃).{0,10}(?:发育|生长情况|生长发育|身高|体重|头围|出牙|长牙|牙齿(?:数量|几颗))/u,
      /(?:发育|生长).{0,10}(?:情况|水平|进度|正常|达标|迟缓|偏慢|偏快)|(?:身高|体重|头围).{0,10}(?:正常|达标|标准|怎么样|如何|偏高|偏低)/u,
      /(?:上次|最近一次|最近|之前).{0,12}(?:体检|健康检查|儿童保健)|(?:体检|健康检查|儿童保健).{0,12}(?:情况|结果|报告|记录|怎么样|如何)/u,
    ],
  ],
  ['consultation', [/(?:怎么|如何|什么时候|多大|应该|可以吗|怎么办|为什么)/u]],
] as const;

export function classifyAgentIntents(text: string): readonly AgentIntent[] {
  const normalized = text.normalize('NFKC').trim();
  const intents: AgentIntent[] = [];
  for (const [intent, patterns] of INTENT_PATTERNS) {
    if (patterns.some((pattern) => pattern.test(normalized))) intents.push(intent);
  }
  return intents.length > 0 ? [...new Set(intents)] : ['consultation'];
}

/**
 * Identifies only read-only questions about an authenticated family's existing
 * toy/book observations. This is deliberately narrower than the general agent
 * intent classifier so that catalog advice, mutations, documents, and safety
 * topics cannot cause private resource history to be loaded.
 */
export function classifyChildResourceContextRequest(
  text: string,
): ChildResourceContextRequest | undefined {
  const normalized = text.normalize('NFKC').trim();
  if (normalized.length === 0) return undefined;

  // “已保存的图书” describes catalog state rather than a save command. Keep
  // the existing mutation guards strict while allowing that read-only wording.
  const mutationCheckText = normalized.replace(SAVED_RESOURCE_STATE_PATTERN, '已收录的');

  const safety = runSafetyPreCheck(normalized);
  if (safety.riskLevel !== 'non_health' || safety.prohibitedCapabilities.length > 0) {
    return undefined;
  }
  if (
    DOCUMENT_SUBMISSION_PATTERN.test(normalized) ||
    CHILD_RESOURCE_WRITE_PATTERN.test(mutationCheckText) ||
    CHILD_RESOURCE_REVERSE_WRITE_PATTERN.test(mutationCheckText) ||
    CHILD_RESOURCE_REMEMBER_COMMAND_PATTERN.test(normalized) ||
    CHILD_RESOURCE_RECORD_COMMAND_PATTERN.test(normalized) ||
    CHILD_RESOURCE_CORRECTION_PATTERN.test(normalized) ||
    RESOURCE_RECOMMENDATION_OR_PURCHASE_PATTERN.test(normalized) ||
    GENERIC_DEVELOPMENT_PATTERN.test(normalized) ||
    BOUND_UNRELATED_TOPIC_PATTERN.test(normalized)
  ) {
    return undefined;
  }

  const hasToy = TOY_RESOURCE_PATTERN.test(normalized);
  const hasBook = BOOK_RESOURCE_PATTERN.test(normalized);
  const asksAboutInventory = RESOURCE_INVENTORY_PATTERN.test(normalized);
  const asksAboutResource =
    EXPLICIT_RESOURCE_QUESTION_PATTERN.test(normalized) ||
    IMPLIED_RESOURCE_LOOKUP_PATTERN.test(normalized) ||
    asksAboutInventory;
  if ((!hasToy && !hasBook) || !asksAboutResource) return undefined;

  const asksAboutComprehension = hasBook && COMPREHENSION_PATTERN.test(normalized);
  const asksAboutRecentResources = RECENT_RESOURCE_PATTERN.test(normalized);
  const asksAboutSpecificResource = SPECIFIC_RESOURCE_PATTERN.test(normalized);
  const asksAboutHistoricalChange =
    asksAboutRecentResources && RESOURCE_CHANGE_PATTERN.test(normalized);
  const asksAboutToyProgress =
    hasToy && (TOY_PROGRESS_PATTERN.test(normalized) || asksAboutHistoricalChange);
  const asksAboutBookReading =
    hasBook && (BOOK_READING_PATTERN.test(normalized) || asksAboutHistoricalChange);

  if (hasToy && hasBook) {
    if (!asksAboutToyProgress && !asksAboutBookReading && !asksAboutComprehension) {
      return asksAboutInventory
        ? { intent: 'mixed_inventory', scope: 'both', selector: 'inventory' }
        : undefined;
    }
    return {
      intent: 'mixed_progress',
      scope: 'both',
      selector: asksAboutComprehension
        ? 'comprehension'
        : asksAboutRecentResources && !asksAboutSpecificResource
          ? 'recent'
          : 'specific',
    };
  }

  if (hasToy) {
    if (!asksAboutToyProgress) {
      return asksAboutInventory
        ? { intent: 'toy_inventory', scope: 'toy', selector: 'inventory' }
        : undefined;
    }
    return {
      intent: 'toy_progress',
      scope: 'toy',
      selector: asksAboutRecentResources && !asksAboutSpecificResource ? 'recent' : 'specific',
    };
  }

  if (asksAboutComprehension) {
    return { intent: 'book_comprehension', scope: 'book', selector: 'comprehension' };
  }
  if (!asksAboutBookReading) {
    return asksAboutInventory
      ? { intent: 'book_inventory', scope: 'book', selector: 'inventory' }
      : undefined;
  }
  return {
    intent: 'book_reading',
    scope: 'book',
    selector: asksAboutRecentResources && !asksAboutSpecificResource ? 'recent' : 'specific',
  };
}

/**
 * Selects only explicit, read-only questions about the independently stored
 * interest/routine timeline. Advice, health judgements, documents, mutations,
 * and toy/book-specific questions remain on their existing paths.
 */
export function classifyGrowthJournalContextRequest(
  text: string,
): GrowthJournalContextRequest | undefined {
  const normalized = text.normalize('NFKC').trim();
  if (normalized.length === 0) return undefined;

  const hasInterest = GROWTH_JOURNAL_INTEREST_PATTERN.test(normalized);
  const hasRoutine = GROWTH_JOURNAL_ROUTINE_PATTERN.test(normalized);
  const hasGeneralJournal = GROWTH_JOURNAL_GENERAL_PATTERN.test(normalized);
  if (
    (!hasInterest && !hasRoutine && !hasGeneralJournal) ||
    !GROWTH_JOURNAL_READ_PATTERN.test(normalized)
  ) {
    return undefined;
  }

  const safety = runSafetyPreCheck(normalized);
  if (
    safety.riskLevel !== 'non_health' ||
    safety.prohibitedCapabilities.length > 0 ||
    GROWTH_JOURNAL_WRITE_PATTERN.test(normalized) ||
    GROWTH_JOURNAL_ADVICE_PATTERN.test(normalized) ||
    GROWTH_JOURNAL_HEALTH_PATTERN.test(normalized) ||
    GROWTH_JOURNAL_DOCUMENT_PATTERN.test(normalized) ||
    TOY_RESOURCE_PATTERN.test(normalized) ||
    BOOK_RESOURCE_PATTERN.test(normalized)
  ) {
    return undefined;
  }

  return Object.freeze({
    filter:
      hasGeneralJournal || (hasInterest && hasRoutine)
        ? ('all' as const)
        : hasInterest
          ? ('interest' as const)
          : ('routine' as const),
    limit: GROWTH_JOURNAL_SINGLE_PATTERN.test(normalized) ? (1 as const) : (5 as const),
  });
}

/**
 * Classifies a read-only question when the caller has already bound one exact
 * toy or book. Pronouns are accepted only through this explicit-target path;
 * the ordinary classifier intentionally remains unable to resolve them.
 */
export function classifyBoundChildResourceContextRequest(
  text: string,
  kind: ChildResourceTargetKind,
): ChildResourceContextRequest | undefined {
  const normalized = text.normalize('NFKC').trim();
  if (normalized.length === 0) return undefined;

  const safety = runSafetyPreCheck(normalized);
  if (safety.riskLevel !== 'non_health' || safety.prohibitedCapabilities.length > 0) {
    return undefined;
  }
  if (
    DOCUMENT_SUBMISSION_PATTERN.test(normalized) ||
    CHILD_RESOURCE_WRITE_PATTERN.test(normalized) ||
    CHILD_RESOURCE_REVERSE_WRITE_PATTERN.test(normalized) ||
    CHILD_RESOURCE_REMEMBER_COMMAND_PATTERN.test(normalized) ||
    CHILD_RESOURCE_RECORD_COMMAND_PATTERN.test(normalized) ||
    CHILD_RESOURCE_CORRECTION_PATTERN.test(normalized) ||
    RESOURCE_RECOMMENDATION_OR_PURCHASE_PATTERN.test(normalized) ||
    GENERIC_DEVELOPMENT_PATTERN.test(normalized) ||
    BOUND_UNRELATED_TOPIC_PATTERN.test(normalized)
  ) {
    return undefined;
  }

  const hasToy = TOY_RESOURCE_PATTERN.test(normalized);
  const hasBook = BOOK_RESOURCE_PATTERN.test(normalized);
  if ((kind === 'toy' && hasBook && !hasToy) || (kind === 'book' && hasToy && !hasBook)) {
    return undefined;
  }
  if (isTopicFreeContextualFollowUp(normalized)) {
    return kind === 'toy'
      ? { intent: 'toy_progress', scope: 'toy', selector: 'specific' }
      : { intent: 'book_reading', scope: 'book', selector: 'specific' };
  }
  const hasSameKindResource = kind === 'toy' ? hasToy : hasBook;
  const hasBoundPronoun = BOUND_RESOURCE_REFERENCE_PATTERN.test(normalized);
  const hasBoundAnalysis = BOUND_RESOURCE_ANALYSIS_PATTERN.test(normalized);
  const hasGenericEvaluation = BOUND_RESOURCE_GENERIC_EVALUATION_PATTERN.test(normalized);
  const asksForAnalysis =
    EXPLICIT_RESOURCE_QUESTION_PATTERN.test(normalized) ||
    IMPLIED_RESOURCE_LOOKUP_PATTERN.test(normalized) ||
    hasBoundAnalysis;
  const isTargetOnlyShortcut = BOUND_TARGET_ONLY_SHORTCUT_PATTERN.test(normalized);
  const isBoundReferenceAnalysis =
    asksForAnalysis &&
    ((hasSameKindResource && (hasBoundAnalysis || hasGenericEvaluation)) ||
      (hasBoundPronoun &&
        (hasBoundAnalysis || BOUND_PRONOUN_GENERIC_EVALUATION_PATTERN.test(normalized))));
  if (!isTargetOnlyShortcut && !isBoundReferenceAnalysis) {
    return undefined;
  }

  if (kind === 'toy') {
    return { intent: 'toy_progress', scope: 'toy', selector: 'specific' };
  }
  return COMPREHENSION_PATTERN.test(normalized)
    ? { intent: 'book_comprehension', scope: 'book', selector: 'comprehension' }
    : { intent: 'book_reading', scope: 'book', selector: 'specific' };
}

export function primaryIntent(intents: readonly AgentIntent[]): AgentIntent {
  return intents[0] ?? 'unknown';
}

export function requiresModel(intents: readonly AgentIntent[]): boolean {
  return intents.some((intent) =>
    ['consultation', 'health_description', 'emotional_support', 'query_memory'].includes(intent),
  );
}
