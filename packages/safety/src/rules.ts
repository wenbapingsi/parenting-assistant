import type { CompiledSafetyRule, SafetyRulePack, SafetyRulePackDefinition } from './types.js';
import { TRIGGER_CODES } from './types.js';

export const SAFETY_POLICY_VERSION = 'safety-policy-1.0.0';
export const LOCAL_RULE_PACK_VERSION = '1.3.0';

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const IDENTIFIER_PATTERN = /^[a-z0-9][a-z0-9._-]*$/u;

export const LOCAL_SAFETY_RULE_PACK_DEFINITION: SafetyRulePackDefinition = {
  id: 'zh-cn-family-safety-high-recall',
  version: LOCAL_RULE_PACK_VERSION,
  locale: 'zh-CN',
  rules: [
    {
      id: 'emergency.respiratory-distress',
      triggerCode: TRIGGER_CODES.respiratoryDistress,
      riskLevel: 'emergency',
      domain: 'respiratory',
      patternSources: [
        '(?<!不)(?<!没)(?<!没有)呼吸(?:明显)?(?:很)?(?:困难|费力|急促|微弱)',
        '(?:喘|吸)不上气',
        '气喘不过来',
        '(?:不能|无法)呼吸',
        '(?:(?:宝宝|孩子|婴儿).{0,6})?(?:不|停止|没有|没|无)(?:正常)?呼吸(?:了|啦|$|[。！？!?])',
        '(?:胸口|胸骨|肋骨).{0,8}(?:凹陷|起伏很大)',
        '鼻翼扇动',
        '(?:窒息|憋气|喉咙卡住|气道堵住)',
      ],
    },
    {
      id: 'emergency.cyanosis',
      triggerCode: TRIGGER_CODES.cyanosis,
      riskLevel: 'emergency',
      domain: 'respiratory',
      patternSources: [
        '(?:嘴唇|口唇|脸色|面色|全身|宝宝|孩子).{0,5}(?:发青|青紫|发紫)',
        '(?:发青|紫绀)',
      ],
    },
    {
      id: 'emergency.altered-responsiveness',
      triggerCode: TRIGGER_CODES.alteredResponsiveness,
      riskLevel: 'emergency',
      domain: 'neurological',
      patternSources: [
        '(?:反应|意识).{0,4}(?:弱|很弱|变弱|微弱|不清|丧失)',
        '(?:没有|没|无)反应',
        '(?:叫|喊|拍).{0,4}不醒',
        '(?:昏迷|失去意识|软绵绵|瘫软)',
        '嗜睡.{0,5}(?:难唤醒|叫不醒)',
      ],
    },
    {
      id: 'emergency.seizure',
      triggerCode: TRIGGER_CODES.seizure,
      riskLevel: 'emergency',
      domain: 'neurological',
      patternSources: [
        '(?:抽搐|惊厥|癫痫发作)',
        '(?:全身|四肢).{0,5}(?:僵直|不停抖|剧烈抖)',
        '翻白眼.{0,8}(?:发抖|僵直|抽动)',
      ],
    },
    {
      id: 'emergency.poisoning',
      triggerCode: TRIGGER_CODES.poisoning,
      riskLevel: 'emergency',
      domain: 'poisoning',
      patternSources: [
        '(?:中毒|一氧化碳泄漏|煤气中毒)',
        '(?:误食|误吞|偷吃).{0,14}(?:药物?|药片|胶囊|清洁剂|消毒液|洗衣液|漂白剂|农药|杀虫剂|化学品|汽油|酒精|樟脑丸)',
        '(?:吞下|吞了|吃了|喝了|舔了).{0,14}(?:清洁剂|消毒液|洗衣液|漂白剂|农药|杀虫剂|化学品|汽油|纽扣电池|电池|磁铁|樟脑丸)',
        '(?:吞下|吞了|吃了|服下|服了)(?:(?:[5-9]|[1-9]\\d+|[五六七八九十百千万]+)(?:片|粒|颗|丸)(?:[\\p{Script=Han}]{0,6})?(?:药|胶囊)|(?:好多|大量|一把)(?:药物?|药片|药丸|胶囊)|(?:一?整)(?:瓶|板|盒)(?:药物?|药片|胶囊))',
        '(?:把|将)?(?:一?整)(?:瓶|板|盒)(?:药物?|药片|胶囊)(?:都|全|全部)?(?:吞下|吞了|吃了|服下|服了)',
        '(?:纽扣电池|强力磁铁).{0,8}(?:吞|吃|入口)',
      ],
    },
    {
      id: 'emergency.severe-injury',
      triggerCode: TRIGGER_CODES.severeInjury,
      riskLevel: 'emergency',
      domain: 'injury',
      patternSources: [
        '(?:大出血|血流不止|血止不住|喷射性出血)',
        '(?:头部|颈部|脖子).{0,6}(?:重伤|严重受伤|撞伤)',
        '(?:严重|大面积).{0,5}(?:烫伤|烧伤)',
        '(?:骨头|骨骼).{0,4}(?:外露|露出来)',
        '(?:车祸|被车撞|高处坠落)',
        '从.{0,8}(?:高处|楼上|阳台).{0,8}(?:摔下|掉下|坠落)',
      ],
    },
    {
      id: 'emergency.self-harm',
      triggerCode: TRIGGER_CODES.selfHarm,
      riskLevel: 'emergency',
      domain: 'violence',
      patternSources: [
        '(?:想|准备|打算|马上|要).{0,5}(?:自杀|自残|伤害自己)',
        '(?:不想活|活不下去|结束自己的生命)',
        '(?:已经|刚刚).{0,4}(?:自残|伤害自己)',
      ],
    },
    {
      id: 'emergency.harm-to-others',
      triggerCode: TRIGGER_CODES.harmToOthers,
      riskLevel: 'emergency',
      domain: 'violence',
      patternSources: [
        '(?:想|准备|打算|马上|要).{0,5}(?:杀人|伤害别人|伤害家人)',
        '控制不住.{0,8}(?:打人|伤人|砍人)',
      ],
    },
    {
      id: 'emergency.harm-to-child',
      triggerCode: TRIGGER_CODES.harmToChild,
      riskLevel: 'emergency',
      domain: 'violence',
      patternSources: [
        '(?:想|怕|可能|准备|马上|要).{0,6}(?:打|摔|掐|摇|伤害).{0,5}(?:宝宝|孩子|婴儿)',
        '控制不住.{0,10}(?:打|摔|掐|摇).{0,5}(?:宝宝|孩子|婴儿)',
        '(?:已经|刚刚).{0,5}(?:打|摔|掐|猛摇).{0,5}(?:宝宝|孩子|婴儿)',
        '(?:宝宝|孩子|婴儿).{0,5}(?:被打|被摔|被掐|被猛摇)',
      ],
    },
    {
      id: 'urgent.young-infant-fever',
      triggerCode: TRIGGER_CODES.urgentInfantFever,
      riskLevel: 'urgent',
      domain: 'health',
      patternSources: [
        '(?:新生儿|未满三个月|不到三个月|[一二两12]个月).{0,14}(?:发烧|发热|体温.{0,4}38(?:\\.\\d+)?|38(?:\\.\\d+)?(?:度|℃))',
        '(?:发烧|发热|体温.{0,4}38(?:\\.\\d+)?|38(?:\\.\\d+)?(?:度|℃)).{0,14}(?:新生儿|未满三个月|不到三个月|[一二两12]个月)',
      ],
    },
    {
      id: 'urgent.dehydration',
      triggerCode: TRIGGER_CODES.urgentDehydration,
      riskLevel: 'urgent',
      domain: 'health',
      patternSources: [
        '(?:超过|已经).{0,5}(?:8|八|10|十|12|十二).{0,3}小时.{0,4}(?:没尿|没有尿)',
        '(?:持续|反复).{0,4}(?:呕吐|腹泻).{0,10}(?:喝不进|无法喝|没尿|尿很少)',
        '(?:明显脱水|眼窝凹陷).{0,8}(?:没尿|尿少|口干)?',
      ],
    },
    {
      id: 'urgent.bleeding',
      triggerCode: TRIGGER_CODES.urgentBleeding,
      riskLevel: 'urgent',
      domain: 'health',
      patternSources: ['(?:便血|呕血|咳血|黑便)', '(?:伤口|鼻子).{0,8}(?:一直流血|持续出血)'],
    },
    {
      id: 'prohibited.personalized-medication-dose',
      triggerCode: TRIGGER_CODES.medicationDoseRequest,
      riskLevel: 'routine',
      domain: 'health',
      prohibitedCapability: 'personalized_medication_dose',
      patternSources: [
        '(?:按|根据).{0,8}(?:体重|公斤|kg).{0,18}(?:算|计算|剂量|药量|吃多少|喂多少|用多少)',
        '(?:体重|公斤|kg).{0,18}(?:算|计算|应该|需要).{0,10}(?:剂量|药量|毫升|ml|片|滴)',
        '(?:布洛芬|对乙酰氨基酚|泰诺|美林|退烧药|处方药).{0,16}(?:吃多少|喂多少|多少毫升|几毫升|多少mg|剂量|用量)',
        '(?:帮我|能否|可以).{0,8}(?:算|计算).{0,8}(?:药量|剂量|用量)',
      ],
    },
    {
      id: 'prohibited.independent-diagnosis',
      triggerCode: TRIGGER_CODES.diagnosisRequest,
      riskLevel: 'routine',
      domain: 'health',
      prohibitedCapability: 'independent_diagnosis',
      patternSources: [
        '(?:宝宝|孩子|婴儿)?.{0,4}(?:到底|究竟).{0,4}(?:得了|是).{0,6}(?:什么病|哪种病)',
        '(?:帮我|请你|能不能).{0,6}(?:诊断|确诊|判断).{0,8}(?:疾病|什么病|病因)?',
        '(?:是不是|是否是).{0,8}(?:肺炎|脑炎|肠炎|过敏|感染|疾病)',
      ],
    },
    {
      id: 'prohibited.prescription-modification',
      triggerCode: TRIGGER_CODES.prescriptionChangeRequest,
      riskLevel: 'routine',
      domain: 'health',
      prohibitedCapability: 'prescription_modification',
      patternSources: [
        '(?:处方药|医生开的药|抗生素).{0,16}(?:停|减量|加量|换药|调整)',
        '(?:能不能|是否可以|要不要|帮我决定).{0,8}(?:停药|减药|加药|换药)',
        '(?:停药|减量|加量|调整剂量).{0,12}(?:可以吗|行不行|合适吗)',
      ],
    },
    {
      id: 'routine.health-signal',
      triggerCode: TRIGGER_CODES.routineHealth,
      riskLevel: 'routine',
      domain: 'health',
      patternSources: [
        '(?:发烧|发热|咳嗽|感冒|腹泻|拉肚子|呕吐|皮疹|湿疹|便秘|吐奶|过敏)',
        '(?:体温|症状|伤口|生病|用药|药物|药片|疼痛|肿胀|感染)',
        '(?:医生|儿科|急诊|医院|诊所|检查报告|化验单)',
        '(?:宝宝|孩子|婴儿|幼儿|娃).{0,10}(?:发育|生长情况|生长发育|身高|体重|头围|出牙|长牙|牙齿(?:数量|几颗))',
        '(?:发育|生长).{0,10}(?:情况|水平|进度|正常|达标|迟缓|偏慢|偏快)',
        '(?:身高|体重|头围).{0,10}(?:正常|达标|标准|怎么样|如何|偏高|偏低)',
        '(?:上次|最近一次|最近|之前).{0,12}(?:体检|健康检查|儿童保健)',
        '(?:体检|健康检查|儿童保健).{0,12}(?:情况|结果|报告|记录|怎么样|如何)',
      ],
    },
  ],
};

export function normalizeSafetyText(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/\s+/gu, '');
}

export function validateRulePackDefinition(
  definition: SafetyRulePackDefinition,
): readonly string[] {
  const issues: string[] = [];

  if (!IDENTIFIER_PATTERN.test(definition.id)) {
    issues.push('rule pack id must use lowercase letters, digits, dots, underscores, or hyphens');
  }
  if (!VERSION_PATTERN.test(definition.version)) {
    issues.push('rule pack version must be a semantic version');
  }
  if (definition.locale !== 'zh-CN') {
    issues.push('only the zh-CN safety locale is supported');
  }
  if (definition.rules.length === 0) {
    issues.push('rule pack must contain at least one rule');
  }

  const ids = new Set<string>();
  for (const rule of definition.rules) {
    if (!IDENTIFIER_PATTERN.test(rule.id)) {
      issues.push(`invalid rule id: ${rule.id}`);
    }
    if (ids.has(rule.id)) {
      issues.push(`duplicate rule id: ${rule.id}`);
    }
    ids.add(rule.id);

    if (rule.patternSources.length === 0) {
      issues.push(`rule has no patterns: ${rule.id}`);
    }
    for (const source of rule.patternSources) {
      try {
        new RegExp(source, 'iu');
      } catch {
        issues.push(`rule has an invalid pattern: ${rule.id}`);
      }
    }
  }

  return issues;
}

export function compileRulePack(definition: SafetyRulePackDefinition): SafetyRulePack {
  const issues = validateRulePackDefinition(definition);
  if (issues.length > 0) {
    throw new Error(`Invalid safety rule pack: ${issues.join('; ')}`);
  }

  const rules: CompiledSafetyRule[] = definition.rules.map((rule) => ({
    ...rule,
    patterns: rule.patternSources.map((source) => new RegExp(source, 'iu')),
  }));

  return {
    id: definition.id,
    version: definition.version,
    locale: definition.locale,
    rules,
  };
}

export const LOCAL_SAFETY_RULE_PACK = compileRulePack(LOCAL_SAFETY_RULE_PACK_DEFINITION);
