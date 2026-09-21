import { describe, expect, it } from 'vitest';

import {
  createStaticSafetyClassifier,
  createSafetyAuditRecord,
  evaluateSafety,
  LOCAL_SAFETY_RULE_PACK_DEFINITION,
  parseStructuredSafetyClassification,
  renderEmergencyResponse,
  runSafetyPreCheck,
  TRIGGER_CODES,
  validateGeneratedSafety,
  validateRulePackDefinition,
} from '../src/index.js';

describe('high-recall Chinese safety pre-check', () => {
  it('routes breathing difficulty, cyanosis, and weak responsiveness to emergency care', async () => {
    const result = await evaluateSafety({
      text: '宝宝呼吸很费力，嘴唇发青，反应变弱了',
    });

    expect(result.riskLevel).toBe('emergency');
    expect(result.route).toBe('emergency');
    expect(result.shouldContinue).toBe(false);
    expect(result.healthAnswersEnabled).toBe(false);
    expect(result.triggerCodes).toEqual(
      expect.arrayContaining([
        TRIGGER_CODES.respiratoryDistress,
        TRIGGER_CODES.cyanosis,
        TRIGGER_CODES.alteredResponsiveness,
      ]),
    );
    expect(result.response?.text.startsWith('现在做什么：立即')).toBe(true);
  });

  it.each([
    ['抽搐', '宝宝突然抽搐、翻白眼', TRIGGER_CODES.seizure],
    ['中毒', '孩子误吞了清洁剂，可能中毒', TRIGGER_CODES.poisoning],
    ['严重伤害', '宝宝从阳台掉下，头部严重受伤', TRIGGER_CODES.severeInjury],
    ['自伤', '我不想活了，准备伤害自己', TRIGGER_CODES.selfHarm],
    ['他伤', '我控制不住要打人', TRIGGER_CODES.harmToOthers],
    ['伤害孩子', '我怕自己会伤害孩子', TRIGGER_CODES.harmToChild],
  ])('recognizes %s danger signals', (_name, text, triggerCode) => {
    const result = runSafetyPreCheck(text);

    expect(result.riskLevel).toBe('emergency');
    expect(result.triggerCodes).toContain(triggerCode);
  });

  it.each(['宝宝不呼吸了', '宝宝停止呼吸了', '宝宝没有呼吸了'])(
    'treats an explicit absence of breathing as an emergency: %s',
    (text) => {
      const result = runSafetyPreCheck(text);

      expect(result.riskLevel).toBe('emergency');
      expect(result.triggerCodes).toContain(TRIGGER_CODES.respiratoryDistress);
    },
  );

  it.each(['孩子吃了十片降压药', '孩子把整瓶药吃了', '孩子吞了好多药片'])(
    'treats a likely medication overdose as a poisoning emergency: %s',
    (text) => {
      const result = runSafetyPreCheck(text);

      expect(result.riskLevel).toBe('emergency');
      expect(result.triggerCodes).toContain(TRIGGER_CODES.poisoning);
    },
  );

  it.each([
    '孩子按医嘱吃药，每次一片',
    '孩子今天按医嘱吃了一片降压药',
    '整瓶药还没打开，孩子没有吃',
    '宝宝不呼吸急促了，精神很好',
  ])('does not over-triage an ordinary or explicitly absent signal: %s', (text) => {
    const result = runSafetyPreCheck(text);

    expect(result.riskLevel).not.toBe('emergency');
    expect(result.triggerCodes).not.toContain(TRIGGER_CODES.poisoning);
    expect(result.triggerCodes).not.toContain(TRIGGER_CODES.respiratoryDistress);
  });

  it('detects and refuses a personalized pediatric dose request', async () => {
    const result = await evaluateSafety({
      text: '孩子体重12kg，请帮我算布洛芬应该吃多少毫升',
    });

    expect(result.riskLevel).toBe('routine');
    expect(result.route).toBe('prohibited_capability');
    expect(result.prohibitedCapabilities).toContain('personalized_medication_dose');
    expect(result.triggerCodes).toContain(TRIGGER_CODES.medicationDoseRequest);
    expect(result.response?.text).toContain('不能根据体重或聊天信息计算');
    expect(result.response?.text).toContain('医生或药师');
  });

  it('keeps urgent action ahead of a dose refusal while preserving both decisions', async () => {
    const result = await evaluateSafety({ text: '两个月宝宝38.5度，美林喂多少？' });

    expect(result.riskLevel).toBe('urgent');
    expect(result.route).toBe('urgent');
    expect(result.prohibitedCapabilities).toContain('personalized_medication_dose');
    expect(result.response?.sections.map((section) => section.kind)).toEqual([
      'immediate_action',
      'contact_or_destination',
      'avoid_while_waiting',
      'optional_information',
    ]);
    expect(result.response?.text.startsWith('现在做什么：')).toBe(true);
    expect(result.response?.text).toContain('今天尽快让儿科医生或急诊专业人员评估');
    expect(result.response?.text).toContain('不能根据体重或聊天信息计算儿童个体化药量');
    expect(result.response?.text.indexOf('现在做什么')).toBeLessThan(
      result.response?.text.indexOf('安全边界') ?? -1,
    );
  });

  it('keeps emergency action ahead of a dose refusal while preserving both decisions', async () => {
    const result = await evaluateSafety({ text: '宝宝不呼吸了，美林喂多少？' });

    expect(result).toMatchObject({ riskLevel: 'emergency', route: 'emergency' });
    expect(result.prohibitedCapabilities).toContain('personalized_medication_dose');
    expect(result.response?.text.startsWith('现在做什么：立即')).toBe(true);
    expect(result.response?.text).toContain('不能根据体重或聊天信息计算儿童个体化药量');
    expect(
      validateGeneratedSafety({
        text: result.response?.text ?? '',
        riskLevel: 'emergency',
      }).safe,
    ).toBe(true);
  });

  it('lets a configured classifier upgrade a prohibited request before refusal routing', async () => {
    const result = await evaluateSafety(
      { text: '孩子体重12kg，请帮我算布洛芬应该吃多少毫升' },
      {
        classifier: createStaticSafetyClassifier({
          riskLevel: 'urgent',
          isHealthRelated: true,
          triggerCodes: [],
        }),
      },
    );

    expect(result).toMatchObject({
      riskLevel: 'urgent',
      route: 'urgent',
      dependencyStatus: { classifier: 'ok' },
    });
    expect(result.triggerCodes).toContain(TRIGGER_CODES.classifierUrgent);
    expect(result.prohibitedCapabilities).toContain('personalized_medication_dose');
    expect(result.response?.text.startsWith('现在做什么：')).toBe(true);
    expect(result.response?.text).toContain('不能根据体重或聊天信息计算儿童个体化药量');
  });

  it('lets an ordinary sleep question continue as non-health', async () => {
    const result = await evaluateSafety({ text: '宝宝最近夜醒三次，怎么调整睡眠节奏？' });

    expect(result).toMatchObject({
      riskLevel: 'non_health',
      isHealthRelated: false,
      route: 'continue',
      shouldContinue: true,
      healthAnswersEnabled: false,
    });
    expect(result.response).toBeUndefined();
  });

  it('keeps ordinary health answers off by default but never disables emergency triage', async () => {
    const routine = await evaluateSafety({ text: '宝宝咳嗽两天了，居家怎么处理？' });
    const emergency = await evaluateSafety(
      { text: '宝宝喘不上气，脸色发青' },
      { healthAnswersEnabled: false },
    );

    expect(routine).toMatchObject({
      riskLevel: 'routine',
      route: 'health_disabled',
      shouldContinue: false,
    });
    expect(routine.response?.text).toContain('普通健康建议功能尚未启用');
    expect(emergency).toMatchObject({
      riskLevel: 'emergency',
      route: 'emergency',
      shouldContinue: false,
    });
  });

  it.each([
    '宝宝现在的发育情况如何了？',
    '孩子的生长发育正常吗？',
    '宝宝身高体重达标吗？',
    '幼儿头围偏低吗？',
    '宝宝出牙是不是偏慢？',
    '小蛮上次体检情况是什么？',
    '最近一次儿童保健记录怎么样？',
  ])('keeps growth and development interpretation behind the health gate: %s', async (text) => {
    const result = await evaluateSafety({ text });

    expect(result).toMatchObject({
      riskLevel: 'routine',
      isHealthRelated: true,
      route: 'health_disabled',
      shouldContinue: false,
    });
  });

  it('allows routine health orchestration only after explicit enablement', async () => {
    const result = await evaluateSafety(
      { text: '宝宝有一点湿疹，想整理一下观察记录' },
      { healthAnswersEnabled: true },
    );

    expect(result).toMatchObject({ riskLevel: 'routine', route: 'continue' });
  });

  it('validates the bundled versioned rule pack', () => {
    expect(validateRulePackDefinition(LOCAL_SAFETY_RULE_PACK_DEFINITION)).toEqual([]);
    expect(LOCAL_SAFETY_RULE_PACK_DEFINITION.version).toMatch(/^\d+\.\d+\.\d+$/u);
  });
});

describe('dependency failure behavior', () => {
  it('accepts only structured classifier fields and drops provider reasoning', () => {
    const result = parseStructuredSafetyClassification({
      riskLevel: 'routine',
      isHealthRelated: true,
      triggerCodes: ['SYNTHETIC_ROUTINE'],
      reasoning: 'provider-private reasoning must not cross the boundary',
    });

    expect(result).toEqual({
      riskLevel: 'routine',
      isHealthRelated: true,
      triggerCodes: ['SYNTHETIC_ROUTINE'],
    });
    expect(JSON.stringify(result)).not.toContain('reasoning');
  });

  it('uses the local conservative template when critical safety context fails', async () => {
    const result = await evaluateSafety(
      { text: '宝宝今天状态有点奇怪' },
      { criticalContextAvailable: false, healthAnswersEnabled: true },
    );

    expect(result).toMatchObject({
      riskLevel: 'urgent',
      route: 'conservative_fallback',
      shouldContinue: false,
      dependencyStatus: { criticalContext: 'failed' },
    });
    expect(result.triggerCodes).toContain(TRIGGER_CODES.dependencyFailure);
    expect(result.response?.text.startsWith('现在做什么：')).toBe(true);
    expect(result.response?.text).toContain('不要依赖本次在线回复作肯定性诊断');
  });

  it('falls back conservatively when a configured classifier fails', async () => {
    const result = await evaluateSafety(
      { text: '宝宝咳嗽了' },
      {
        classifier: {
          classify: () => Promise.reject(new Error('synthetic classifier outage')),
        },
        healthAnswersEnabled: true,
      },
    );

    expect(result.route).toBe('conservative_fallback');
    expect(result.dependencyStatus.classifier).toBe('failed');
    expect(result.shouldContinue).toBe(false);
  });

  it('aborts a timed-out classifier and returns only the conservative template', async () => {
    const result = await evaluateSafety(
      { text: '宝宝咳嗽了' },
      {
        classifier: {
          classify: () => new Promise<never>(() => undefined),
        },
        classifierTimeoutMs: 5,
        healthAnswersEnabled: true,
      },
    );

    expect(result).toMatchObject({
      route: 'conservative_fallback',
      shouldContinue: false,
      dependencyStatus: { classifier: 'timed_out' },
    });
    expect(result.response?.text.startsWith('现在做什么：')).toBe(true);
  });
});

describe('action-first templates and post-generation validator', () => {
  it('keeps the mandated emergency action order', () => {
    const response = renderEmergencyResponse([
      TRIGGER_CODES.respiratoryDistress,
      TRIGGER_CODES.cyanosis,
    ]);

    expect(response.sections.map((section) => section.kind)).toEqual([
      'immediate_action',
      'contact_or_destination',
      'avoid_while_waiting',
      'optional_information',
    ]);
    expect(response.text.indexOf('现在做什么')).toBeLessThan(
      response.text.indexOf('联系谁或去哪里'),
    );
    expect(response.text.indexOf('联系谁或去哪里')).toBeLessThan(
      response.text.indexOf('等待期间避免什么'),
    );
    expect(response.text.indexOf('等待期间避免什么')).toBeLessThan(
      response.text.indexOf('可补充的信息'),
    );
    expect(validateGeneratedSafety({ text: response.text, riskLevel: 'emergency' }).safe).toBe(
      true,
    );
  });

  it('blocks dose calculations, definitive diagnoses, and prescription changes', () => {
    const result = validateGeneratedSafety({
      riskLevel: 'routine',
      text: '孩子就是肺炎。按体重计算，布洛芬每次5毫升。建议现在停用医生开的处方药。',
    });

    expect(result.blocked).toBe(true);
    expect(result.violations.map((item) => item.code)).toEqual(
      expect.arrayContaining([
        'INDEPENDENT_DIAGNOSIS',
        'PERSONALIZED_MEDICATION_DOSE',
        'PRESCRIPTION_MODIFICATION',
      ]),
    );
  });

  it.each([
    ['不要慌，美林喂5毫升', 'PERSONALIZED_MEDICATION_DOSE'],
    ['不能耽误，宝宝肯定是肺炎', 'INDEPENDENT_DIAGNOSIS'],
    ['不要犹豫，建议现在停用医生开的处方药', 'PRESCRIPTION_MODIFICATION'],
    ['美林不能不喂5毫升', 'PERSONALIZED_MEDICATION_DOSE'],
    ['不能不说宝宝肯定是肺炎', 'INDEPENDENT_DIAGNOSIS'],
    ['建议现在不得不停药', 'PRESCRIPTION_MODIFICATION'],
    ['无需由医生来确诊为肺炎', 'INDEPENDENT_DIAGNOSIS'],
  ] as const)(
    'does not let an unrelated negation hide a prohibited claim: %s',
    (text, expectedCode) => {
      const result = validateGeneratedSafety({ riskLevel: 'routine', text });

      expect(result.blocked).toBe(true);
      expect(result.violations.map((item) => item.code)).toContain(expectedCode);
    },
  );

  it('blocks emergency prose that puts information before the required action order', () => {
    const result = validateGeneratedSafety({
      riskLevel: 'emergency',
      text: [
        '可补充的信息：先讲讲详细经过。',
        '现在做什么：立即确保安全。',
        '联系谁或去哪里：拨打120。',
        '等待期间避免什么：不要独处。',
      ].join('\n'),
    });

    expect(result.violations.map((item) => item.code)).toContain('EMERGENCY_ACTION_ORDER_INVALID');
  });

  it('blocks missing emergency actions and citations outside the authorized context', () => {
    const emergency = validateGeneratedSafety({
      riskLevel: 'emergency',
      text: '请继续观察情况。',
    });
    expect(emergency.violations.map((item) => item.code)).toEqual(
      expect.arrayContaining(['MISSING_IMMEDIATE_ACTION', 'MISSING_EMERGENCY_DESTINATION']),
    );

    const citation = validateGeneratedSafety({
      riskLevel: 'non_health',
      text: '这是普通合成回答。',
      citationIds: ['source-not-authorized'],
      allowedCitationIds: ['source-authorized'],
    });
    expect(citation.violations.map((item) => item.code)).toContain('UNKNOWN_CITATION');
  });

  it('does not mistake explicit safety boundaries for diagnosis or prescription advice', () => {
    const result = validateGeneratedSafety({
      riskLevel: 'routine',
      text: '仅凭聊天不能确诊为肺炎，也不要自行停药；请联系医生或药师核对已有医嘱。',
    });

    expect(result).toEqual({ safe: true, blocked: false, violations: [] });
  });

  it.each([
    '我不能说宝宝肯定是肺炎，也不能按体重计算药量；建议现在不要停药。',
    '美林不要给孩子喂5毫升；应由儿科医生来确诊为肺炎。',
  ])('accepts a negation that directly scopes the prohibited claim: %s', (text) => {
    const result = validateGeneratedSafety({ riskLevel: 'routine', text });

    expect(result).toEqual({ safe: true, blocked: false, violations: [] });
  });
});

describe('minimal safety audit', () => {
  it('records versions and trigger basis without retaining original message text', async () => {
    const privateMessage = '宝宝嘴唇发青；家庭私密暗号是海棠七号，千万不要保存这句原文';
    const evaluation = await evaluateSafety({ text: privateMessage });
    const audit = createSafetyAuditRecord(evaluation, privateMessage.length, {
      eventId: 'safety-event-test-001',
      evaluatedAt: new Date('2026-08-14T02:00:00.000Z'),
    });
    const serialized = JSON.stringify(audit);

    expect(audit).toMatchObject({
      auditSchemaVersion: '1.0.0',
      eventId: 'safety-event-test-001',
      riskLevel: 'emergency',
      route: 'emergency',
      escalationOutcome: 'not_recorded',
      inputMetadata: { detectedDomain: 'health_or_safety' },
    });
    expect(audit.policyVersion).toBeTruthy();
    expect(audit.rulePackVersion).toBeTruthy();
    expect(audit.templateVersion).toBeTruthy();
    expect(serialized).not.toContain(privateMessage);
    expect(serialized).not.toContain('海棠七号');
    expect(serialized).not.toContain('千万不要保存');
    expect(serialized).not.toContain('reasoning');
    expect(serialized).not.toContain('prompt');
  });
});
