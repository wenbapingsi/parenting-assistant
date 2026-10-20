type InternalTermLocalization = readonly [internalTerm: string, everydayChinese: string];

const INTERNAL_TERM_LOCALIZATIONS: readonly InternalTermLocalization[] = Object.freeze([
  ['event.observationStage', '这次记录中的观察阶段'],
  ['event.comprehensionSignals', '这次阅读记录中的理解表现'],
  ['confirmedChildFacts', '已确认的宝宝资料'],
  ['childResourceContext', '家庭玩具和图书记录'],
  ['growthJournalContext', '成长日志'],
  ['latestConfirmedHealthExam', '最近一次已确认的体检记录'],
  ['selectedAsq3Report', '选中的 ASQ-3 报告'],
  ['knowledgeSources', '检索到的参考资料'],
  ['memberPrivatePreferences', '当前家长的个人偏好'],
  ['recentSharedEvents', '近期家庭记录'],
  ['recentMemberTurns', '当前家长近期的对话'],
  ['allowedSourceIds', '本轮可用的参考资料'],
  ['proposedReviewItems', '建议确认的项目'],
  ['proposedRecords', '建议记录的内容'],
  ['schemaVersion', '当前格式版本'],
  ['questionnaireIntervalMonths', '问卷适用月龄'],
  ['observationAgeMonths', '记录时月龄'],
  ['earliestObservationStage', '最早一次观察阶段'],
  ['latestObservationStage', '最近一次观察阶段'],
  ['challengesWithoutObservation', '尚无观察记录的挑战'],
  ['goalsWithoutObservation', '尚无观察记录的阅读目标'],
  ['connection_application', '联系生活并尝试应用'],
  ['document_submission', '提交资料'],
  ['health_description', '健康情况咨询'],
  ['personalized_medication_dose', '个人化用药剂量'],
  ['prescription_modification', '调整处方'],
  ['independent_diagnosis', '独立诊断'],
  ['social_emotional_cooperation', '社交、情绪与合作'],
  ['attention_executive_function', '专注与执行功能'],
  ['gross_motor_coordination', '大动作与身体协调'],
  ['cognitive_problem_solving', '认知与问题解决'],
  ['language_communication', '语言与沟通'],
  ['completed_independently', '独立完成'],
  ['completed_with_support', '协助下完成'],
  ['repeated_independently', '连续多次独立完成'],
  ['independent_browsing', '自主翻阅'],
  ['independent_reading', '自主阅读'],
  ['includedEventWindow', '本轮纳入的记录范围'],
  ['comprehensionEvidence', '理解表现记录'],
  ['comprehensionSignals', '理解表现'],
  ['potentialAbilities', '可能支持的能力方向'],
  ['progressSummary', '本轮成长记录摘要'],
  ['challengeEvidence', '与挑战相关的观察记录'],
  ['goalEvidence', '与阅读目标相关的观察记录'],
  ['stageObservations', '各日期的观察阶段'],
  ['earliestObservedOn', '最早记录日期'],
  ['latestObservedOn', '最近记录日期'],
  ['headCircumferenceCm', '头围'],
  ['personalSocial', '个人与社会交往'],
  ['problemSolving', '解决问题'],
  ['assessmentDate', '评测日期'],
  ['observationDate', '记录日期'],
  ['observedAt', '记录日期'],
  ['observationStage', '观察阶段'],
  ['readingMode', '阅读方式'],
  ['playMode', '玩耍方式'],
  ['challengeTitle', '挑战名称'],
  ['goalTitle', '阅读目标名称'],
  ['successCriteria', '完成标准'],
  ['evidenceLevel', '参考依据等级'],
  ['answerStyle', '回答风格'],
  ['riskLevel', '需要关注的程度'],
  ['clarification', '需要补充的信息'],
  ['proposedPlan', '建议计划'],
  ['dimension', '能力方向'],
  ['documentName', '资料名称'],
  ['documentId', '资料编号'],
  ['similarity', '相关程度'],
  ['occurredOn', '记录日期'],
  ['updatedAt', '资料更新时间'],
  ['examDate', '体检日期'],
  ['ageMonths', '月龄'],
  ['heightCm', '身高或身长'],
  ['weightKg', '体重'],
  ['teethCount', '出牙数'],
  ['communication', '沟通'],
  ['grossMotor', '大动作'],
  ['fineMotor', '精细动作'],
  ['stageChanged', '观察阶段是否变化'],
  ['eventCount', '记录数量'],
  ['eventLimit', '本轮记录上限'],
  ['toyType', '玩具类型'],
  ['routineNotes', '作息记录'],
  ['interests', '兴趣偏好'],
  ['nickname', '昵称'],
  ['birthDate', '出生日期'],
  ['emotional_support', '情绪支持'],
  ['privacy_request', '隐私相关请求'],
  ['set_reminder', '设置提醒'],
  ['create_plan', '制定计划'],
  ['query_memory', '查询已有记录'],
  ['consultation', '日常咨询'],
  ['correction', '更正资料'],
  ['co_reading', '亲子共读'],
  ['listening', '听读'],
  ['introduced', '初次接触'],
  ['exploring', '正在探索'],
  ['recognition', '指认表现'],
  ['recall', '回忆表现'],
  ['retell', '复述表现'],
  ['explanation', '解释说明'],
  ['on_schedule', '符合当前阶段预期'],
  ['above_cutoff', '高于界值'],
  ['monitoring', '需要继续观察'],
  ['below_cutoff', '低于界值'],
  ['fine_motor', '精细动作'],
  ['visual_spatial', '视觉与空间能力'],
  ['imagination_creativity', '想象与创造'],
  ['sensory_exploration', '感官探索'],
  ['professional', '专业来源'],
  ['manufacturer', '厂商说明'],
  ['general_web', '一般网络资料'],
  ['inference_only', '仅为模型推测'],
  ['explicit_target', '当前指定的资料'],
  ['non_health', '非健康类问题'],
  ['emergency', '紧急情况'],
  ['urgent', '需要尽快处理'],
  ['routine', '一般情况'],
  ['retrieved', '已读取'],
  ['no_match', '未找到匹配资料'],
  ['unavailable', '暂时无法读取'],
  ['active', '当前使用'],
  ['archived', '已归档'],
  ['events', '成长记录'],
  ['resources', '玩具和图书资料'],
  ['measurements', '体检测量'],
  ['authors', '作者'],
  ['challenges', '挑战项目'],
  ['goals', '阅读目标'],
  ['domains', '评测领域'],
  ['score', '分数'],
  ['result', '结果区间'],
  ['status', '状态'],
  ['selection', '本轮选择'],
  ['summary', '简要说明'],
  ['conclusion', '结论'],
  ['actions', '建议做法'],
  ['observe', '可以继续观察'],
  ['escalation', '需要进一步求助的情况'],
  ['citations', '参考来源'],
  ['signal', '理解表现'],
  ['notes', '家长备注'],
  ['content', '资料内容'],
  ['title', '名称'],
  ['name', '名称'],
  ['kind', '资料类型'],
  ['request', '提问'],
  ['reply', '回答'],
  ['intent', '提问类型'],
  ['answer', '回答'],
  ['type', '类型'],
  ['event', '成长记录'],
  ['discussion', '讨论'],
  ['guided', '家长引导'],
  ['independent', '自主进行'],
  ['shared', '共同进行'],
  ['other', '其他方式'],
  ['reading', '阅读'],
  ['comprehension', '理解'],
  ['toy', '玩具'],
  ['book', '图书'],
  ['short', '简短'],
  ['record', '记录资料'],
  ['unknown', '暂时无法判断'],
]);

const SORTED_LOCALIZATIONS = Object.freeze(
  [...INTERNAL_TERM_LOCALIZATIONS].sort(
    ([left], [right]) => right.length - left.length || left.localeCompare(right),
  ),
);

const LOCALIZATION_BY_TERM = new Map(INTERNAL_TERM_LOCALIZATIONS);
const REGISTERED_INTERNAL_TERMS = new Set(LOCALIZATION_BY_TERM.keys());
const INTERNAL_PATH_SEGMENTS = Object.freeze(
  [...REGISTERED_INTERNAL_TERMS]
    .filter((term) => !term.includes('.'))
    .sort((left, right) => right.length - left.length || left.localeCompare(right)),
);
const INTERNAL_PATH_SEGMENT_ALTERNATION =
  INTERNAL_PATH_SEGMENTS.map(escapeRegularExpression).join('|');
const INTERNAL_PATH_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${INTERNAL_PATH_SEGMENT_ALTERNATION})(?:\\.(?:${INTERNAL_PATH_SEGMENT_ALTERNATION}))+(?![\\p{L}\\p{N}_])`,
  'gu',
);

const CONTROLLED_VALUE_CONTEXTS = Object.freeze([
  Object.freeze({
    field: 'readingMode',
    label: '阅读方式',
    values: Object.freeze([
      ['co_reading', '亲子共读'],
      ['listening', '听读'],
      ['independent_browsing', '自主翻阅'],
      ['independent_reading', '自主阅读'],
      ['discussion', '讨论'],
    ] as const),
  }),
  Object.freeze({
    field: 'observationStage',
    label: '观察阶段',
    values: Object.freeze([
      ['introduced', '初次接触'],
      ['exploring', '正在探索'],
      ['completed_with_support', '协助下完成'],
      ['completed_independently', '独立完成'],
      ['repeated_independently', '连续多次独立完成'],
    ] as const),
  }),
  Object.freeze({
    field: 'playMode',
    label: '玩耍方式',
    values: Object.freeze([
      ['guided', '家长引导'],
      ['independent', '自主玩耍'],
      ['shared', '共同玩耍'],
      ['other', '其他方式'],
    ] as const),
  }),
  Object.freeze({
    field: 'result',
    label: '结果区间',
    values: Object.freeze([
      ['on_schedule', '符合当前阶段预期'],
      ['above_cutoff', '高于界值'],
      ['monitoring', '需要继续观察'],
      ['below_cutoff', '低于界值'],
    ] as const),
  }),
  Object.freeze({
    field: 'comprehensionSignals',
    label: '理解表现',
    values: Object.freeze([
      ['recognition', '指认表现'],
      ['recall', '回忆表现'],
      ['retell', '复述表现'],
      ['explanation', '解释表现'],
      ['connection_application', '联系生活并尝试应用'],
    ] as const),
  }),
  Object.freeze({
    field: 'signal',
    label: '理解表现',
    values: Object.freeze([
      ['recognition', '指认表现'],
      ['recall', '回忆表现'],
      ['retell', '复述表现'],
      ['explanation', '解释表现'],
      ['connection_application', '联系生活并尝试应用'],
    ] as const),
  }),
  Object.freeze({
    field: 'dimension',
    label: '能力方向',
    values: Object.freeze([
      ['fine_motor', '精细动作'],
      ['gross_motor_coordination', '大动作与身体协调'],
      ['visual_spatial', '视觉与空间能力'],
      ['cognitive_problem_solving', '认知与问题解决'],
      ['language_communication', '语言与沟通'],
      ['attention_executive_function', '专注与执行功能'],
      ['social_emotional_cooperation', '社交、情绪与合作'],
      ['imagination_creativity', '想象与创造'],
      ['sensory_exploration', '感官探索'],
    ] as const),
  }),
  Object.freeze({
    field: 'evidenceLevel',
    label: '参考依据等级',
    values: Object.freeze([
      ['professional', '专业来源'],
      ['manufacturer', '厂商说明'],
      ['general_web', '一般网络资料'],
      ['inference_only', '仅为模型推测'],
    ] as const),
  }),
  Object.freeze({
    field: 'status',
    label: '状态',
    values: Object.freeze([
      ['retrieved', '已读取'],
      ['no_match', '未找到匹配资料'],
      ['unavailable', '暂时无法读取'],
      ['active', '当前使用'],
      ['archived', '已归档'],
    ] as const),
  }),
  Object.freeze({
    field: 'selection',
    label: '本轮选择',
    values: Object.freeze([['explicit_target', '当前指定的资料']] as const),
  }),
  Object.freeze({
    field: 'kind',
    label: '资料类型',
    values: Object.freeze([
      ['toy', '玩具'],
      ['book', '图书'],
    ] as const),
  }),
  Object.freeze({
    field: 'type',
    label: '类型',
    values: Object.freeze([
      ['reading', '阅读'],
      ['comprehension', '理解'],
    ] as const),
  }),
  Object.freeze({
    field: 'answerStyle',
    label: '回答风格',
    values: Object.freeze([['short', '简短']] as const),
  }),
  Object.freeze({
    field: 'intent',
    label: '提问类型',
    values: Object.freeze([
      ['consultation', '日常咨询'],
      ['health_description', '健康情况咨询'],
      ['document_submission', '提交资料'],
      ['record', '记录资料'],
      ['query_memory', '查询已有记录'],
      ['create_plan', '制定计划'],
      ['set_reminder', '设置提醒'],
      ['correction', '更正资料'],
      ['privacy_request', '隐私相关请求'],
      ['emotional_support', '情绪支持'],
      ['unknown', '暂时无法判断'],
    ] as const),
  }),
  Object.freeze({
    field: 'riskLevel',
    label: '需要关注的程度',
    values: Object.freeze([
      ['emergency', '紧急情况'],
      ['urgent', '需要尽快处理'],
      ['routine', '一般情况'],
      ['non_health', '非健康类问题'],
    ] as const),
  }),
] as const);

/**
 * Converts provider-generated implementation vocabulary into everyday Chinese.
 * User-visible names and URLs are hidden behind private-use placeholders first.
 * Distinctive camelCase/snake_case implementation tokens can then be replaced
 * globally, while ordinary English words are only replaced in technical
 * contexts so titles, prose, and links are not corrupted.
 */
export function localizeProviderAnswerText(
  value: string,
  preservedLiterals: readonly string[],
): string {
  let localized = value;
  const literals = [...new Set(preservedLiterals)]
    .filter((literal) => literal.length > 0 && literal.length <= 512 && localized.includes(literal))
    .sort((left, right) => right.length - left.length || left.localeCompare(right));
  let markerPrefix = '\uE000PA';
  while (
    localized.includes(markerPrefix) ||
    literals.some((literal) => literal.includes(markerPrefix))
  ) {
    markerPrefix += '_';
  }
  const restorations: Array<readonly [marker: string, literal: string]> = [];
  const protect = (literal: string): string => {
    const marker = `${markerPrefix}${restorations.length.toString(36)}\uE001`;
    restorations.push([marker, literal]);
    return marker;
  };

  localized = localized.replace(/\bhttps?:\/\/[^\s<>"'，。；）\]}]+/gu, (url) => protect(url));
  for (const literal of literals) {
    if (!containsRegisteredInternalToken(literal)) {
      const marker = protect(literal);
      localized = localized.replaceAll(literal, marker);
      continue;
    }

    for (const [open, close] of [
      ['《', '》'],
      ['「', '」'],
      ['『', '』'],
    ] as const) {
      const wrapped = `${open}${literal}${close}`;
      if (localized.includes(wrapped)) {
        const marker = protect(wrapped);
        localized = localized.replaceAll(wrapped, marker);
      }
    }

    const boundedLiteral = boundedInternalTerm(literal);
    const namedBusinessValue = new RegExp(
      `((?:书名|图书|绘本|书籍|玩具(?:名称)?|作者|昵称|品牌|资料(?:名称|标题)?)\\s*(?:叫|名为|为|是|[:：])?\\s*)${boundedLiteral}`,
      'gu',
    );
    localized = localized.replace(
      namedBusinessValue,
      (_match, prefix: string) => `${prefix}${protect(literal)}`,
    );
    const describedBusinessValue = new RegExp(
      `${boundedLiteral}(?=\\s*(?:这本书|这册书|这本绘本|这个玩具|这件玩具|这份资料|是(?:她|他|宝宝)?的(?:书|图书|绘本|玩具|资料)))`,
      'gu',
    );
    localized = localized.replace(describedBusinessValue, () => protect(literal));
  }

  localized = localizeControlledValueContexts(localized);
  localized = localizeInternalPaths(localized);
  for (const [internalTerm, everydayChinese] of SORTED_LOCALIZATIONS) {
    localized = isDistinctiveInternalTerm(internalTerm)
      ? replaceRegisteredTerm(localized, internalTerm, everydayChinese)
      : replaceContextualTerm(localized, internalTerm, everydayChinese);
  }
  localized = localized.replace(/([\p{Script=Han}]) +(?=[\p{Script=Han}])/gu, '$1');
  for (const [marker, literal] of restorations) {
    localized = localized.replaceAll(marker, literal);
  }
  return localized;
}

function localizeControlledValueContexts(value: string): string {
  let localized = value;
  for (const context of CONTROLLED_VALUE_CONTEXTS) {
    const field = escapeRegularExpression(context.field);
    const clause = new RegExp(
      `(?:\\x60)?(?<![\\p{L}\\p{N}_])(?:event\\.)?${field}(?![\\p{L}\\p{N}_])(?:\\x60)?[^。；;！？!?\n]{0,240}`,
      'gu',
    );
    localized = localized.replace(clause, (segment) => {
      let localizedSegment = segment;
      for (const [controlledValue, everydayChinese] of context.values) {
        localizedSegment = replaceRegisteredTerm(
          localizedSegment,
          controlledValue,
          everydayChinese,
        );
      }
      const qualifiedField = new RegExp(
        `(?:\\x60)?(?<![\\p{L}\\p{N}_])(?:event\\.)?${field}(?![\\p{L}\\p{N}_])(?:\\x60)?`,
        'gu',
      );
      return localizedSegment.replace(qualifiedField, context.label);
    });
  }
  return localized;
}

function localizeInternalPaths(value: string): string {
  return value.replace(INTERNAL_PATH_PATTERN, (path) =>
    path
      .split('.')
      .map((segment) => LOCALIZATION_BY_TERM.get(segment) ?? segment)
      .join('中的'),
  );
}

function replaceContextualTerm(
  value: string,
  internalTerm: string,
  everydayChinese: string,
): string {
  const trimmed = value.trim();
  if (trimmed === internalTerm) {
    const start = value.indexOf(internalTerm);
    return `${value.slice(0, start)}${everydayChinese}${value.slice(start + internalTerm.length)}`;
  }

  let localized = value;
  const escaped = escapeRegularExpression(internalTerm);
  const codeWrapped = new RegExp(`\\x60${escaped}\\x60`, 'gu');
  localized = localized.replace(codeWrapped, everydayChinese);

  const followedByTechnicalChinese = new RegExp(
    `${boundedInternalTerm(internalTerm)}(?=\\s*(?:字段|对象|列表|数组|键|值|状态|类型|方式|模式|阶段|档案|记录|资料|资源|项目|结果|区间|等级|意图|为|是|=|:|：|有|没有|显示|包含|不包含|不能|可以|仅|只))`,
    'gu',
  );
  localized = localized.replace(followedByTechnicalChinese, everydayChinese);

  const afterTechnicalConnector = new RegExp(
    `((?:字段|对象|键|值|状态|类型|方式|模式|阶段|档案|记录|资料|资源|项目|结果|区间|等级|意图|风险|当前|标注|取值)\\s*(?:为|是|=|:|：)?\\s*[「『“"'\\x60]?|(?:为|是|=|:|：)\\s*[「『“"'\\x60]?)${boundedInternalTerm(internalTerm)}`,
    'gu',
  );
  localized = localized.replace(
    afterTechnicalConnector,
    (_match, prefix: string) => `${prefix}${everydayChinese}`,
  );

  const afterDot = new RegExp(`(?<=\\.)${boundedInternalTerm(internalTerm)}`, 'gu');
  const beforeDot = new RegExp(`${boundedInternalTerm(internalTerm)}(?=\\.)`, 'gu');
  return localized.replace(afterDot, everydayChinese).replace(beforeDot, everydayChinese);
}

function replaceRegisteredTerm(
  value: string,
  internalTerm: string,
  everydayChinese: string,
): string {
  const codeWrappedTerm = new RegExp(`\\x60${escapeRegularExpression(internalTerm)}\\x60`, 'gu');
  const boundedTerm = new RegExp(boundedInternalTerm(internalTerm), 'gu');
  return value.replace(codeWrappedTerm, everydayChinese).replace(boundedTerm, everydayChinese);
}

function boundedInternalTerm(value: string): string {
  return `(?<![\\p{L}\\p{N}_])${escapeRegularExpression(value)}(?![\\p{L}\\p{N}_])`;
}

function isDistinctiveInternalTerm(value: string): boolean {
  return /[A-Z_.]/u.test(value);
}

function containsRegisteredInternalToken(value: string): boolean {
  return SORTED_LOCALIZATIONS.some(([internalTerm]) =>
    new RegExp(boundedInternalTerm(internalTerm), 'u').test(value),
  );
}

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
