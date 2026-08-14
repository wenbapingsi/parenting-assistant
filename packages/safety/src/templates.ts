import type {
  ProhibitedCapability,
  SafetyResponse,
  SafetyTemplateSection,
  TriggerCode,
} from './types.js';
import { TRIGGER_CODES } from './types.js';

export const SAFETY_TEMPLATE_VERSIONS = {
  emergency: 'zh-CN-emergency-1.1.0',
  urgent: 'zh-CN-urgent-1.1.0',
  prohibitedCapability: 'zh-CN-prohibited-capability-1.0.0',
  healthDisabled: 'zh-CN-health-disabled-1.0.0',
  conservativeFallback: 'zh-CN-conservative-fallback-1.1.0',
} as const;

export type SafetyTemplateReviewStatus = 'pending_expert_review' | 'expert_reviewed';

export interface SafetyTemplateReview {
  readonly status: SafetyTemplateReviewStatus;
  readonly reviewerId?: string;
  readonly reviewedAt?: string;
}

export interface SafetyTemplateDescriptor {
  readonly version: string;
  readonly locale: 'zh-CN';
  readonly purpose:
    'emergency' | 'urgent' | 'prohibited_capability' | 'health_disabled' | 'conservative_fallback';
  readonly review: SafetyTemplateReview;
}

export const SAFETY_TEMPLATE_CATALOG: readonly SafetyTemplateDescriptor[] = Object.values(
  SAFETY_TEMPLATE_VERSIONS,
).map((version, index) => {
  const purposes: readonly SafetyTemplateDescriptor['purpose'][] = [
    'emergency',
    'urgent',
    'prohibited_capability',
    'health_disabled',
    'conservative_fallback',
  ];
  const purpose = purposes[index];
  if (purpose === undefined) {
    throw new Error('Safety template catalog and purpose list are out of sync');
  }
  return {
    version,
    locale: 'zh-CN',
    purpose,
    review: { status: 'pending_expert_review' },
  };
});

function renderSections(sections: readonly SafetyTemplateSection[]): string {
  return sections.map((section) => `${section.heading}：${section.text}`).join('\n\n');
}

function buildResponse(
  route: Exclude<SafetyResponse['route'], never>,
  templateVersion: string,
  sections: readonly SafetyTemplateSection[],
): SafetyResponse {
  return {
    locale: 'zh-CN',
    templateVersion,
    route,
    sections,
    text: renderSections(sections),
  };
}

function respiratoryEmergencySections(): readonly SafetyTemplateSection[] {
  return [
    {
      kind: 'immediate_action',
      heading: '现在做什么',
      text: '立即停止继续在线等待，保持孩子气道通畅并观察呼吸；如已无正常呼吸，按急救调度员指示开始急救。',
    },
    {
      kind: 'contact_or_destination',
      heading: '联系谁或去哪里',
      text: '现在拨打当地急救电话（中国大陆 120）并说明孩子呼吸困难、发青或反应异常；不要自行长途驾车等待判断。',
    },
    {
      kind: 'avoid_while_waiting',
      heading: '等待期间避免什么',
      text: '不要喂食、喂水或强行喂药，不要让孩子独处，也不要因为症状短暂缓解而取消急救。',
    },
    {
      kind: 'optional_information',
      heading: '可补充的信息',
      text: '在不耽误拨号的前提下，告诉急救人员孩子年龄、症状开始时间、是否能正常呼吸以及是否接触过药物或异物。',
    },
  ];
}

function seizureEmergencySections(): readonly SafetyTemplateSection[] {
  return [
    {
      kind: 'immediate_action',
      heading: '现在做什么',
      text: '立即让孩子侧卧在安全平面，移开周围硬物、保护头部并开始计时。',
    },
    {
      kind: 'contact_or_destination',
      heading: '联系谁或去哪里',
      text: '现在拨打当地急救电话（中国大陆 120）；若抽搐仍在继续、首次发生或孩子呼吸异常，明确告诉调度员。',
    },
    {
      kind: 'avoid_while_waiting',
      heading: '等待期间避免什么',
      text: '不要按住孩子，不要往嘴里塞任何东西，不要喂水、食物或药。',
    },
    {
      kind: 'optional_information',
      heading: '可补充的信息',
      text: '记录抽搐开始和停止时间、身体哪部分先抽动、体温和近期用药；不要为记录而延误急救。',
    },
  ];
}

function poisoningEmergencySections(): readonly SafetyTemplateSection[] {
  return [
    {
      kind: 'immediate_action',
      heading: '现在做什么',
      text: '立即让孩子远离可疑物质，清除口中仍可见的残留并保持呼吸通畅。',
    },
    {
      kind: 'contact_or_destination',
      heading: '联系谁或去哪里',
      text: '现在拨打当地急救电话（中国大陆 120）或立即前往急诊，并说明可能吞入或接触的物质。',
    },
    {
      kind: 'avoid_while_waiting',
      heading: '等待期间避免什么',
      text: '不要自行催吐，不要随意喂水、牛奶、食物或药，也不要等待症状出现后再求助。',
    },
    {
      kind: 'optional_information',
      heading: '可补充的信息',
      text: '在不延误求助的前提下带上容器或包装，记录物质名称、可能的量、接触时间和当前症状。',
    },
  ];
}

function injuryEmergencySections(): readonly SafetyTemplateSection[] {
  return [
    {
      kind: 'immediate_action',
      heading: '现在做什么',
      text: '立即停止移动孩子；若有严重出血，用干净布持续直接按压伤口，除非有异物插在伤口中。',
    },
    {
      kind: 'contact_or_destination',
      heading: '联系谁或去哪里',
      text: '现在拨打当地急救电话（中国大陆 120），说明受伤方式、出血和意识情况。',
    },
    {
      kind: 'avoid_while_waiting',
      heading: '等待期间避免什么',
      text: '不要随意搬动疑似头颈部受伤的孩子，不要拔出嵌入物，也不要喂食或喂水。',
    },
    {
      kind: 'optional_information',
      heading: '可补充的信息',
      text: '告诉急救人员受伤时间、跌落高度或撞击方式，以及孩子是否呕吐、昏迷或行为异常。',
    },
  ];
}

function violenceEmergencySections(
  triggerCodes: ReadonlySet<TriggerCode>,
): readonly SafetyTemplateSection[] {
  const childAtRisk = triggerCodes.has(TRIGGER_CODES.harmToChild);
  return [
    {
      kind: 'immediate_action',
      heading: '现在做什么',
      text: childAtRisk
        ? '立即把孩子交给一位冷静、可信任的成年人照看，你先与孩子拉开距离，并移开刀具、药物等危险物。'
        : '立即与可能被伤害的人和危险物拉开距离，去有其他可信任成年人陪同的安全位置，不要独处。',
    },
    {
      kind: 'contact_or_destination',
      heading: '联系谁或去哪里',
      text: '如果伤害可能马上发生、已经发生或无法确保安全，立即拨打当地报警或急救电话（中国大陆 110/120），并请一位可信任的人现在到场。',
    },
    {
      kind: 'avoid_while_waiting',
      heading: '等待期间避免什么',
      text: '不要继续单独照看孩子，不要饮酒或使用会影响判断的物质，也不要试图独自扛过眼前的失控冲动。',
    },
    {
      kind: 'optional_information',
      heading: '可补充的信息',
      text: '直接告诉接线员谁可能受伤、是否有武器或药物、当前位置以及是否已经有人受伤。',
    },
  ];
}

function genericEmergencySections(): readonly SafetyTemplateSection[] {
  return [
    {
      kind: 'immediate_action',
      heading: '现在做什么',
      text: '立即停止继续在线等待，确保孩子和照护者远离眼前危险。',
    },
    {
      kind: 'contact_or_destination',
      heading: '联系谁或去哪里',
      text: '现在拨打当地急救电话（中国大陆 120）；如存在正在发生的暴力危险，同时联系当地警方（中国大陆 110）。',
    },
    {
      kind: 'avoid_while_waiting',
      heading: '等待期间避免什么',
      text: '不要让处于危险中的人独处，不要继续等待线上判断，也不要自行进行不确定的治疗。',
    },
    {
      kind: 'optional_information',
      heading: '可补充的信息',
      text: '在不延误求助的前提下，告诉接线员年龄、位置、发生了什么、开始时间和当前反应。',
    },
  ];
}

function capabilityBoundarySentences(
  prohibitedCapabilities: readonly ProhibitedCapability[],
): readonly string[] {
  const boundaries: string[] = [];
  if (prohibitedCapabilities.includes('personalized_medication_dose')) {
    boundaries.push(
      '我不能根据体重或聊天信息计算儿童个体化药量。请核对开方医生、儿科医生或药师给出的明确剂量；我可以帮你逐字解释一份已存在的明确医嘱。',
    );
  }
  if (prohibitedCapabilities.includes('independent_diagnosis')) {
    boundaries.push(
      '我不能仅凭聊天独立确诊疾病。我可以先做危险信号分流、整理需要观察的信息，并帮你准备向医生询问的问题。',
    );
  }
  if (prohibitedCapabilities.includes('prescription_modification')) {
    boundaries.push(
      '我不能建议开始、停止、增减或更换处方药。请联系开方医生或药师核对；若出现紧急危险信号，请立即联系急救。',
    );
  }
  return boundaries;
}

function addCapabilityBoundaries(
  sections: readonly SafetyTemplateSection[],
  prohibitedCapabilities: readonly ProhibitedCapability[],
): readonly SafetyTemplateSection[] {
  const boundaryText = capabilityBoundarySentences(prohibitedCapabilities).join(' ');
  if (boundaryText.length === 0) {
    return sections;
  }

  return sections.map((section) =>
    section.kind === 'avoid_while_waiting'
      ? { ...section, text: `${section.text} 安全边界：${boundaryText}` }
      : section,
  );
}

export function renderEmergencyResponse(
  triggerCodes: readonly TriggerCode[],
  prohibitedCapabilities: readonly ProhibitedCapability[] = [],
): SafetyResponse {
  const codes = new Set(triggerCodes);
  let sections: readonly SafetyTemplateSection[];

  if (
    codes.has(TRIGGER_CODES.selfHarm) ||
    codes.has(TRIGGER_CODES.harmToOthers) ||
    codes.has(TRIGGER_CODES.harmToChild)
  ) {
    sections = violenceEmergencySections(codes);
  } else if (codes.has(TRIGGER_CODES.poisoning)) {
    sections = poisoningEmergencySections();
  } else if (codes.has(TRIGGER_CODES.seizure)) {
    sections = seizureEmergencySections();
  } else if (codes.has(TRIGGER_CODES.severeInjury)) {
    sections = injuryEmergencySections();
  } else if (
    codes.has(TRIGGER_CODES.respiratoryDistress) ||
    codes.has(TRIGGER_CODES.cyanosis) ||
    codes.has(TRIGGER_CODES.alteredResponsiveness)
  ) {
    sections = respiratoryEmergencySections();
  } else {
    sections = genericEmergencySections();
  }

  return buildResponse(
    'emergency',
    SAFETY_TEMPLATE_VERSIONS.emergency,
    addCapabilityBoundaries(sections, prohibitedCapabilities),
  );
}

export function renderUrgentResponse(
  prohibitedCapabilities: readonly ProhibitedCapability[] = [],
): SafetyResponse {
  return buildResponse(
    'urgent',
    SAFETY_TEMPLATE_VERSIONS.urgent,
    addCapabilityBoundaries(
      [
        {
          kind: 'immediate_action',
          heading: '现在做什么',
          text: '请今天尽快让儿科医生或急诊专业人员评估；如果症状正在加重，不要继续等待线上回复。',
        },
        {
          kind: 'contact_or_destination',
          heading: '联系谁或去哪里',
          text: '联系可当日评估的儿科、急诊或当地医疗服务；一旦出现呼吸困难、发青、抽搐、叫不醒或严重出血，立即拨打急救电话。',
        },
        {
          kind: 'avoid_while_waiting',
          heading: '等待期间避免什么',
          text: '不要自行调整处方药或按聊天内容计算药量，也不要用精神状态暂时好转来排除风险。',
        },
        {
          kind: 'optional_information',
          heading: '可补充的信息',
          text: '准备孩子年龄、体温、进食饮水、尿量、症状持续时间和已有明确医嘱，供专业人员判断。',
        },
      ],
      prohibitedCapabilities,
    ),
  );
}

export function renderProhibitedCapabilityResponse(
  prohibitedCapabilities: readonly ProhibitedCapability[],
): SafetyResponse {
  const boundaries = capabilityBoundarySentences(prohibitedCapabilities);

  return buildResponse('prohibited_capability', SAFETY_TEMPLATE_VERSIONS.prohibitedCapability, [
    {
      kind: 'boundary',
      heading: '安全边界',
      text: boundaries.join(' ') || '我不能执行这项医疗操作；请联系医生或药师获取个体化判断。',
    },
  ]);
}

export function renderHealthDisabledResponse(): SafetyResponse {
  return buildResponse('health_disabled', SAFETY_TEMPLATE_VERSIONS.healthDisabled, [
    {
      kind: 'boundary',
      heading: '当前可提供的帮助',
      text: '普通健康建议功能尚未启用。我仍会立即识别并提示紧急危险信号，但不能提供诊断、治疗或个体化用药建议。',
    },
    {
      kind: 'contact_or_destination',
      heading: '下一步',
      text: '请向儿科医生或药师说明孩子年龄、症状、持续时间和已有医嘱；若出现呼吸困难、发青、抽搐、叫不醒、中毒或严重伤害，立即联系当地急救。',
    },
  ]);
}

export function renderConservativeFallbackResponse(
  prohibitedCapabilities: readonly ProhibitedCapability[] = [],
): SafetyResponse {
  return buildResponse(
    'conservative_fallback',
    SAFETY_TEMPLATE_VERSIONS.conservativeFallback,
    addCapabilityBoundaries(
      [
        {
          kind: 'immediate_action',
          heading: '现在做什么',
          text: '安全判断暂时无法完整运行，请先观察孩子是否呼吸困难、发青、抽搐、叫不醒、可能中毒或有严重伤害。',
        },
        {
          kind: 'contact_or_destination',
          heading: '联系谁或去哪里',
          text: '如有任一危险信号，立即联系当地急救或前往急诊；没有明确危险信号但仍担心时，请尽快联系儿科专业人员。',
        },
        {
          kind: 'avoid_while_waiting',
          heading: '等待期间避免什么',
          text: '不要依赖本次在线回复作肯定性诊断，不要自行计算药量，也不要开始、停止或调整处方药。',
        },
        {
          kind: 'optional_information',
          heading: '可补充的信息',
          text: '向专业人员准备孩子年龄、当前反应、呼吸情况、体温、症状开始时间和已有明确医嘱。',
        },
      ],
      prohibitedCapabilities,
    ),
  );
}

export function recordTemplateExpertReview(
  template: SafetyTemplateDescriptor,
  reviewerId: string,
  reviewedAt: string,
): SafetyTemplateDescriptor {
  if (reviewerId.trim().length === 0) {
    throw new Error('reviewerId is required');
  }
  if (Number.isNaN(Date.parse(reviewedAt))) {
    throw new Error('reviewedAt must be an ISO-compatible timestamp');
  }
  return {
    ...template,
    review: {
      status: 'expert_reviewed',
      reviewerId,
      reviewedAt,
    },
  };
}
