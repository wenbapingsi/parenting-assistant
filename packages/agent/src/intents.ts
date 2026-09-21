import type { AgentIntent } from '@parenting-assistant/contracts';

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

export function primaryIntent(intents: readonly AgentIntent[]): AgentIntent {
  return intents[0] ?? 'unknown';
}

export function requiresModel(intents: readonly AgentIntent[]): boolean {
  return intents.some((intent) =>
    ['consultation', 'health_description', 'emotional_support', 'query_memory'].includes(intent),
  );
}
