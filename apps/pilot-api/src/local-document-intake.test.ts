import { describe, expect, it } from 'vitest';

import type { DocumentParsingResult, OcrResult } from '@parenting-assistant/providers';

import {
  LOCAL_DOCUMENT_INTAKE_STAGES,
  LOCAL_DOCUMENT_INTAKE_VERSION,
  analyzeLocalDocumentIntake,
  analyzeLocalParsedDocumentIntake,
} from './local-document-intake.js';

const polygon = Object.freeze([
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.2 },
  { x: 0.1, y: 0.2 },
]);

describe('local unified document intake', () => {
  it('routes one ASQ extraction through the registered schema and keeps field evidence', async () => {
    const result = await analyzeLocalDocumentIntake({
      ocrResult: fixture([
        'ASQ-3 20月龄信息汇总',
        '完成日期 2026-09-20',
        '沟通 50 高于界值',
        '粗大动作 45 符合阶段预期',
        '精细动作 40 监测区',
        '解决问题 35 符合阶段预期',
        '个人社会 30 低于界值',
      ]),
      targetDocumentType: 'auto',
      semanticAnalysisConsent: false,
      correlationId: 'unified-asq-test',
    });

    expect(result).toMatchObject({
      intakeVersion: LOCAL_DOCUMENT_INTAKE_VERSION,
      stages: LOCAL_DOCUMENT_INTAKE_STAGES,
      routing: {
        documentType: 'asq3_report',
        source: 'deterministic',
        schemaId: 'asq3-report/v1',
        storageTarget: 'asq3_report_draft',
      },
    });
    expect(result.fields).toHaveLength(12);
    expect(result.fields.find(({ path }) => path === 'domains.communication.score')).toMatchObject({
      value: 50,
      status: 'suggested',
      evidence: [{ text: '沟通 50 高于界值', page: 1 }],
    });
  });

  it('routes one health extraction without sending it through an ASQ persistence target', async () => {
    const result = await analyzeLocalDocumentIntake({
      ocrResult: fixture([
        '儿童健康检查记录',
        '检查日期 2026-09-19',
        '月龄 27个月',
        '身长 88.5 cm',
        '体重 12.6 kg',
        '头围 47.3 cm',
      ]),
      targetDocumentType: 'auto',
      semanticAnalysisConsent: false,
      correlationId: 'unified-health-test',
    });

    expect(result.routing).toMatchObject({
      documentType: 'child_health_exam',
      source: 'deterministic',
      schemaId: 'child-health-exam/v1',
      storageTarget: 'child_health_exam_draft',
    });
    expect(result.fields.find(({ path }) => path === 'measurements.heightCm')).toMatchObject({
      value: 88.5,
      evidence: [{ text: '身长 88.5 cm', page: 1 }],
    });
    expect(result.fields.some(({ path }) => path.startsWith('domains.'))).toBe(false);
  });

  it('keeps unknown documents unwritten and supports an explicit manual schema choice', async () => {
    const source = fixture(['幼儿园缴费通知', '本月费用 1200 元']);
    const unknown = await analyzeLocalDocumentIntake({
      ocrResult: source,
      targetDocumentType: 'auto',
      semanticAnalysisConsent: false,
      correlationId: 'unified-unknown-test',
    });
    expect(unknown.routing).toEqual({
      documentType: 'unknown',
      confidence: 0,
      source: 'unknown',
      schemaId: null,
      storageTarget: null,
      targetAvailable: false,
    });
    expect(unknown.fields).toEqual([]);

    const manual = await analyzeLocalDocumentIntake({
      ocrResult: source,
      targetDocumentType: 'child_health_exam',
      semanticAnalysisConsent: false,
      correlationId: 'unified-manual-test',
    });
    expect(manual.routing).toMatchObject({
      documentType: 'child_health_exam',
      confidence: 100,
      source: 'manual',
      targetAvailable: true,
    });
    expect(manual.fields).toHaveLength(8);
    expect(manual.candidateCount).toBe(0);
  });

  it('accepts a grounded parser classification while retaining review-only mapping', async () => {
    const parsed: DocumentParsingResult = {
      documentType: {
        value: 'child_health_exam',
        evidence: [{ text: '儿童保健随访记录', page: 1, bbox: null }],
      },
      recognizedText: '儿童保健随访记录\n体检日期 2026-09-18\n身高 87.2 cm',
      fields: {},
      metadata: metadata('qwen-document-ocr'),
    };
    const result = await analyzeLocalParsedDocumentIntake({
      result: parsed,
      targetDocumentType: 'auto',
      semanticAnalysisConsent: false,
      correlationId: 'unified-parser-hint-test',
    });
    expect(result.routing).toMatchObject({
      documentType: 'child_health_exam',
      source: 'document_parser',
      schemaId: 'child-health-exam/v1',
    });
    expect(result.fields.find(({ path }) => path === 'examDate')?.value).toBe('2026-09-18');
  });
});

function fixture(lines: readonly string[]): OcrResult {
  return {
    text: lines.join('\n'),
    words: lines.map((text, index) => ({
      text,
      polygon,
      page: 1,
      confidence: 99 - index,
    })),
    metadata: metadata('fixture-ocr'),
  };
}

function metadata(provider: string) {
  return {
    provider,
    model: 'fixture',
    version: '1',
    region: 'local',
    retention: 'none',
    latencyMs: 1,
    correlationId: 'fixture-correlation',
  } as const;
}
