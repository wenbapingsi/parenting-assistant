import { describe, expect, it } from 'vitest';

import {
  LOCAL_ASQ3_OCR_MAPPER_VERSION,
  LocalAsq3OcrOutputError,
  localAsq3OcrEvidenceLines,
  mapLocalAsq3OcrResult,
} from './local-asq3-ocr.js';

const polygon: readonly Readonly<{ x: number; y: number }>[] = Object.freeze([
  Object.freeze({ x: 0.1, y: 0.1 }),
  Object.freeze({ x: 0.9, y: 0.1 }),
  Object.freeze({ x: 0.9, y: 0.2 }),
  Object.freeze({ x: 0.1, y: 0.2 }),
]);

function result(
  lines: readonly Readonly<{
    text: string;
    confidence?: number;
    page?: number;
    polygon?: typeof polygon;
  }>[] = [],
  provider = 'test-ocr',
) {
  return {
    text: lines.map((line) => line.text).join('\n'),
    words: lines.map((line) => ({ ...line, polygon: line.polygon ?? polygon })),
    metadata: {
      provider,
      model: 'fixture',
      version: '1',
      region: 'local',
      retention: 'none',
      latencyMs: 1,
      correlationId: 'fixture',
    },
  };
}

function cell(left: number, top: number, right: number, bottom: number): typeof polygon {
  return Object.freeze([
    Object.freeze({ x: left, y: top }),
    Object.freeze({ x: right, y: top }),
    Object.freeze({ x: right, y: bottom }),
    Object.freeze({ x: left, y: bottom }),
  ]);
}

describe('local ASQ-3 OCR mapper', () => {
  it('suggests only unique high-confidence printed fields and never returns raw text', () => {
    const mapped = mapLocalAsq3OcrResult(
      result([
        { text: 'ASQ-3 问卷月龄：12个月', confidence: 96, page: 1 },
        { text: '评估日期：2026年9月8日', confidence: 95, page: 1 },
        { text: '沟通 得分：45 符合阶段预期', confidence: 94, page: 2 },
        { text: '粗大动作 总分 35 监测区', confidence: 93, page: 2 },
        { text: '精细动作 50 below cutoff', confidence: 92, page: 2 },
        { text: '解决问题 score: 40 on schedule', confidence: 91, page: 3 },
        { text: '个人-社会 30 需要进一步评估', confidence: 90, page: 3 },
      ]),
    );

    expect(mapped.mapperVersion).toBe(LOCAL_ASQ3_OCR_MAPPER_VERSION);
    expect(mapped.recognizedLineCount).toBe(7);
    expect(mapped.candidateCount).toBe(12);
    expect(mapped.uncertainFields).toEqual([]);
    expect(mapped.missingFields).toEqual([]);
    expect(mapped.suggestions.questionnaireIntervalMonths).toEqual({
      status: 'suggested',
      value: 12,
      confidence: 96,
      locations: [{ page: 1 }],
    });
    expect(mapped.suggestions.assessmentDate).toMatchObject({
      status: 'suggested',
      value: '2026-09-08',
    });
    expect(mapped.suggestions.domains.communication).toMatchObject({
      score: { status: 'suggested', value: 45 },
      result: { status: 'suggested', value: 'on_schedule' },
    });
    expect(mapped.suggestions.domains.grossMotor.result).toMatchObject({
      status: 'suggested',
      value: 'monitoring',
    });
    expect(mapped.suggestions.domains.fineMotor.result).toMatchObject({
      status: 'suggested',
      value: 'below_cutoff',
    });
    expect(JSON.stringify(mapped)).not.toContain('沟通 得分');
  });

  it('keeps absent confidence uncertain, ignores invalid values, and never derives a zone', () => {
    const mapped = mapLocalAsq3OcrResult(
      result([
        { text: '问卷阶段 12个月' },
        { text: '评估日期 2026-02-31', confidence: 99 },
        { text: '沟通 得分 45', page: 1 },
        { text: '粗大动作 得分 61', confidence: 99, page: 1 },
      ]),
    );

    expect(mapped.suggestions.questionnaireIntervalMonths).toEqual({
      status: 'uncertain',
      value: 12,
      confidence: null,
      locations: [{ page: null }],
    });
    expect(mapped.suggestions.assessmentDate.status).toBe('missing');
    expect(mapped.suggestions.domains.communication.score).toMatchObject({
      status: 'uncertain',
      value: 45,
      confidence: null,
    });
    expect(mapped.suggestions.domains.communication.result.status).toBe('missing');
    expect(mapped.suggestions.domains.grossMotor.score.status).toBe('missing');
    expect(mapped.uncertainFields).toEqual([
      'questionnaireIntervalMonths',
      'domains.communication.score',
    ]);
    expect(mapped.missingFields).toContain('domains.communication.result');
  });

  it('calibrates the on-device Vision confidence without lowering the cloud threshold', () => {
    const lines = [
      { text: 'ASQ-3 12 Month Questionnaire', confidence: 50, page: 1 },
      { text: 'Communication: 45', confidence: 49, page: 1 },
    ];

    const local = mapLocalAsq3OcrResult(result(lines, 'macos-vision-ocr'));
    const cloud = mapLocalAsq3OcrResult(result(lines, 'aliyun-ocr'));

    expect(local.suggestions.questionnaireIntervalMonths).toMatchObject({
      status: 'suggested',
      value: 12,
      confidence: 50,
    });
    expect(local.suggestions.domains.communication.score).toMatchObject({
      status: 'uncertain',
      value: 45,
      confidence: 49,
    });
    expect(cloud.suggestions.questionnaireIntervalMonths).toMatchObject({
      status: 'uncertain',
      value: 12,
      confidence: 50,
    });
  });

  it('marks conflicting printed evidence uncertain without selecting a value', () => {
    const mapped = mapLocalAsq3OcrResult(
      result([
        { text: '沟通 得分 45 符合阶段预期', confidence: 98, page: 1 },
        { text: '沟通 得分 50 监测区', confidence: 97, page: 2 },
      ]),
    );

    expect(mapped.suggestions.domains.communication.score).toEqual({
      status: 'uncertain',
      confidence: 97,
      locations: [{ page: 1 }, { page: 2 }],
    });
    expect(mapped.suggestions.domains.communication.result).toEqual({
      status: 'uncertain',
      confidence: 97,
      locations: [{ page: 1 }, { page: 2 }],
    });
  });

  it('maps a bounded English summary without treating unrelated numbers as scores', () => {
    const mapped = mapLocalAsq3OcrResult(
      result([
        { text: '12 Month Questionnaire', confidence: 99, page: 1 },
        { text: 'Assessment Date: 2026/09/08', confidence: 99, page: 1 },
        { text: 'Communication: total score 42.5 above the cutoff', confidence: 99, page: 1 },
        { text: 'Gross Motor item 1: child walks near furniture', confidence: 99, page: 1 },
      ]),
    );

    expect(mapped.suggestions.questionnaireIntervalMonths.value).toBe(12);
    expect(mapped.suggestions.assessmentDate.value).toBe('2026-09-08');
    expect(mapped.suggestions.domains.communication.score.value).toBe(42.5);
    expect(mapped.suggestions.domains.grossMotor.score.status).toBe('missing');
  });

  it('normalizes NFKC punctuation and decorative suffixes for bounded ASQ aliases', () => {
    const mapped = mapLocalAsq3OcrResult(
      result([
        { text: '【沟通・交流】能力：得分 55 高于界值', confidence: 99, page: 1 },
        { text: '粗大运动／发展领域：总分 45 符合阶段预期', confidence: 98, page: 1 },
        { text: '手部精细操作（能力） 40 监测区', confidence: 97, page: 1 },
        { text: '认知与问题处理—能力：评分 35 正常区', confidence: 96, page: 1 },
        { text: '社会交往与自理／发展能力：得分 30 需要进一步评估', confidence: 95, page: 1 },
      ]),
    );

    expect(Object.values(mapped.suggestions.domains).map(({ score }) => score.value)).toEqual([
      55, 45, 40, 35, 30,
    ]);
    expect(Object.values(mapped.suggestions.domains).map(({ result }) => result.value)).toEqual([
      'above_cutoff',
      'on_schedule',
      'monitoring',
      'on_schedule',
      'below_cutoff',
    ]);
  });

  it('keeps broad developmental labels out of deterministic ASQ mapping', () => {
    const mapped = mapLocalAsq3OcrResult(
      result([
        { text: '语言 得分 55', confidence: 99, page: 1 },
        { text: '运动 得分 45', confidence: 99, page: 1 },
        { text: '认知 得分 40', confidence: 99, page: 1 },
        { text: '学习 得分 35', confidence: 99, page: 1 },
        { text: '适应 得分 30', confidence: 99, page: 1 },
        { text: '社会适应 得分 25', confidence: 99, page: 1 },
      ]),
    );

    expect(
      Object.values(mapped.suggestions.domains).every(({ score }) => score.status === 'missing'),
    ).toBe(true);
  });

  it('reconstructs an unfamiliar label with its score and result for later semantic matching', () => {
    const source = result(
      [
        {
          text: '语言表达表现',
          confidence: 98,
          page: 1,
          polygon: cell(0.2, 0.4, 0.35, 0.43),
        },
        { text: '45', confidence: 97, page: 1, polygon: cell(0.45, 0.4, 0.5, 0.43) },
        {
          text: '符合阶段预期',
          confidence: 96,
          page: 1,
          polygon: cell(0.6, 0.4, 0.76, 0.43),
        },
      ],
      'macos-vision-ocr',
    );

    expect(localAsq3OcrEvidenceLines(source)[0]).toEqual({
      text: '语言表达表现 45 符合阶段预期',
      confidence: 96,
      page: 1,
      origin: 'reconstructed_row',
      rowId: 'R0001',
    });
    expect(
      Object.values(mapLocalAsq3OcrResult(source).suggestions.domains).every(
        ({ score }) => score.status === 'missing',
      ),
    ).toBe(true);
  });

  it('does not reconstruct an ambiguous row with multiple score-like cells', () => {
    const source = result([
      {
        text: '活动表现',
        confidence: 98,
        page: 1,
        polygon: cell(0.2, 0.4, 0.35, 0.43),
      },
      { text: '45', confidence: 97, page: 1, polygon: cell(0.45, 0.4, 0.5, 0.43) },
      { text: '40', confidence: 97, page: 1, polygon: cell(0.55, 0.4, 0.6, 0.43) },
    ]);

    expect(
      localAsq3OcrEvidenceLines(source).some(({ origin }) => origin === 'reconstructed_row'),
    ).toBe(false);
  });

  it('reconstructs split ASQ summary-table cells by geometry before mapping', () => {
    const lines: Array<{
      text: string;
      confidence: number;
      page: number;
      polygon: typeof polygon;
    }> = [
      {
        text: '20个月ASQ-3信息汇总',
        confidence: 100,
        page: 1,
        polygon: cell(0.3, 0.08, 0.7, 0.12),
      },
      {
        text: '完成问卷日期：2026年6月8日',
        confidence: 100,
        page: 1,
        polygon: cell(0.5, 0.18, 0.8, 0.21),
      },
    ];
    const rows = [
      ['沟通', '60', '高于界值'],
      ['粗大动作', '50', '高于界值'],
      ['精细动作', '50', '高于界值'],
      ['解决问题', '40', '高于界值'],
      ['个人一社会', '40', '高于界值'],
    ] as const;
    rows.forEach((row, index) => {
      const top = 0.4 + index * 0.04;
      lines.push(
        { text: row[0], confidence: 100, page: 1, polygon: cell(0.2, top, 0.32, top + 0.025) },
        { text: row[1], confidence: 100, page: 1, polygon: cell(0.4, top, 0.46, top + 0.025) },
        { text: row[2], confidence: 100, page: 1, polygon: cell(0.55, top, 0.7, top + 0.025) },
      );
    });

    const mapped = mapLocalAsq3OcrResult(result(lines, 'macos-vision-ocr'));

    expect(mapped.recognizedLineCount).toBe(22);
    expect(mapped.candidateCount).toBe(12);
    expect(mapped.uncertainFields).toEqual([]);
    expect(mapped.missingFields).toEqual([]);
    expect(mapped.suggestions.questionnaireIntervalMonths).toMatchObject({
      status: 'suggested',
      value: 20,
    });
    expect(mapped.suggestions.assessmentDate).toMatchObject({
      status: 'suggested',
      value: '2026-06-08',
    });
    expect(Object.values(mapped.suggestions.domains).map(({ score }) => score.value)).toEqual([
      60, 50, 50, 40, 40,
    ]);
    expect(Object.values(mapped.suggestions.domains).map(({ result }) => result.value)).toEqual([
      'above_cutoff',
      'above_cutoff',
      'above_cutoff',
      'above_cutoff',
      'above_cutoff',
    ]);
  });

  it('rejects malformed provider output instead of reflecting it', () => {
    expect(() => mapLocalAsq3OcrResult({ text: 'private', words: 'not-an-array' })).toThrow(
      LocalAsq3OcrOutputError,
    );
    expect(() =>
      mapLocalAsq3OcrResult(result([{ text: '沟通 得分 40', confidence: 101, page: 1 }])),
    ).toThrow(LocalAsq3OcrOutputError);
  });
});
