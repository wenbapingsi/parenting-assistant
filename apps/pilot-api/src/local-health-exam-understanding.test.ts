import { describe, expect, it } from 'vitest';

import { MockGenerationProvider, type OcrResult } from '@parenting-assistant/providers';

import {
  LOCAL_DOCUMENT_BUSINESS_SCHEMAS,
  localDocumentBusinessSchema,
} from './local-document-schema-registry.js';
import {
  LocalHealthExamModelOutputSchema,
  analyzeLocalHealthExamOcr,
} from './local-health-exam-understanding.js';

const polygon = Object.freeze([
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.2 },
  { x: 0.1, y: 0.2 },
]);

describe('local health-exam business schema', () => {
  it('registers ASQ-3 and child health exams without provider-specific fields', () => {
    expect(LOCAL_DOCUMENT_BUSINESS_SCHEMAS.map(({ documentType }) => documentType)).toEqual([
      'asq3_report',
      'child_health_exam',
    ]);
    const schema = localDocumentBusinessSchema('child_health_exam');
    expect(schema).toMatchObject({
      id: 'child-health-exam/v1',
      storageTarget: 'child_health_exam_draft',
    });
    expect(schema.fields.map(({ path }) => path)).toContain('measurements.heightCm');
    expect(JSON.stringify(schema)).not.toContain('docling');
    expect(JSON.stringify(schema)).not.toContain('qwen');
  });

  it('classifies and deterministically extracts a real-testable health exam shape', async () => {
    const result = await analyzeLocalHealthExamOcr({
      ocrResult: fixture([
        '儿童健康检查记录',
        '记录日期 2026-09-10',
        '年龄 2岁3个月',
        '卧位身长 86.5 cm',
        '裸重 12400g',
        '头围 47.2 cm',
        '乳牙数 16',
        '综合意见：发育良好，继续观察',
        '复查日期 2027年01月06日',
      ]),
      semanticAnalysisConsent: false,
      correlationId: 'health-deterministic-test',
    });

    expect(result.routing).toEqual({
      documentType: 'child_health_exam',
      confidence: 85,
      storageTarget: 'child_health_exam_draft',
      targetAvailable: true,
    });
    expect(result.model.status).toBe('not_configured');
    expect(result.suggestions.examDate.value).toBe('2026-09-10');
    expect(result.suggestions.ageMonths.value).toBe(27);
    expect(result.suggestions.measurements.heightCm.value).toBe(86.5);
    expect(result.suggestions.measurements.weightKg.value).toBe(12.4);
    expect(result.suggestions.measurements.headCircumferenceCm.value).toBe(47.2);
    expect(result.suggestions.measurements.teethCount.value).toBe(16);
    expect(result.suggestions.assessment.value).toBe('发育良好,继续观察');
    expect(result.suggestions.followUpDate.value).toBe('2027-01-06');
    expect(result.candidateCount).toBe(8);
  });

  it('uses grounded semantic aliases while rejecting invented values', async () => {
    const provider = new MockGenerationProvider(() =>
      modelOutput({
        documentType: 'child_health_exam',
        documentEvidenceLineIds: ['H0001'],
        heightCm: { value: 88.2, evidenceLineIds: ['H0003'] },
        weightKg: { value: 99, evidenceLineIds: ['H0004'] },
        assessment: { value: '营养状况良好', evidenceLineIds: ['H0005'] },
      }),
    );
    const result = await analyzeLocalHealthExamOcr({
      ocrResult: fixture([
        '儿童保健随访记录',
        '随访时间 2026-09-11',
        '站测长度 88.2 cm',
        '秤示重量 12.8 kg',
        '总体评语 营养状况良好',
      ]),
      generationProvider: provider,
      semanticAnalysisConsent: true,
      correlationId: 'health-semantic-test',
    });

    expect(result.model.status).toBe('applied');
    expect(result.routing.documentType).toBe('child_health_exam');
    expect(result.suggestions.measurements.heightCm).toMatchObject({
      value: 88.2,
      source: 'semantic',
      status: 'suggested',
    });
    expect(result.suggestions.measurements.weightKg.status).toBe('missing');
    expect(result.suggestions.assessment.value).toBe('营养状况良好');
  });

  it('keeps unrelated documents unknown with no prefill candidates', async () => {
    const result = await analyzeLocalHealthExamOcr({
      ocrResult: fixture(['ASQ-3 20月龄问卷', '沟通 45 分', '精细动作 50 分']),
      semanticAnalysisConsent: false,
      correlationId: 'health-negative-test',
    });
    expect(result.routing.documentType).toBe('unknown');
    expect(result.candidateCount).toBe(0);
    expect(result.missingFields).toHaveLength(8);
  });
});

function fixture(lines: readonly string[]): OcrResult {
  return {
    text: lines.join('\n'),
    words: lines.map((text, index) => ({ text, polygon, page: 1, confidence: 95 - index })),
    metadata: {
      provider: 'fixture-ocr',
      model: 'fixture',
      version: '1',
      region: 'local',
      retention: 'none',
      latencyMs: 1,
      correlationId: 'fixture-ocr',
    },
  };
}

type ModelCandidate = Readonly<{
  value: string | number | null;
  evidenceLineIds: readonly string[];
}>;

function modelOutput(
  input: Readonly<{
    documentType: 'child_health_exam' | 'unknown';
    documentEvidenceLineIds: readonly string[];
    heightCm?: ModelCandidate;
    weightKg?: ModelCandidate;
    assessment?: ModelCandidate;
  }>,
) {
  const empty = Object.freeze({ value: null, evidenceLineIds: Object.freeze([]) });
  return LocalHealthExamModelOutputSchema.parse({
    schemaVersion: '1',
    documentType: input.documentType,
    documentEvidenceLineIds: input.documentEvidenceLineIds,
    healthExam: {
      examDate: empty,
      ageMonths: empty,
      heightCm: input.heightCm ?? empty,
      weightKg: input.weightKg ?? empty,
      headCircumferenceCm: empty,
      teethCount: empty,
      assessment: input.assessment ?? empty,
      followUpDate: empty,
    },
  });
}
