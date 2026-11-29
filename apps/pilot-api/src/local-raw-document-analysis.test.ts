import { describe, expect, it } from 'vitest';

import {
  rawDocumentSchema,
  type RawDocument,
  type RawDocumentLocation,
  type RawDocumentResult,
  type RawDocumentTableCell,
  type RawDocumentTableElement,
} from '@parenting-assistant/providers';

import {
  LOCAL_RAW_DOCUMENT_ANALYSIS_VERSION,
  LocalRawDocumentAnalysisError,
  analyzeLocalRawDocumentAsq3,
  localRawDocumentEvidenceLines,
  mapRawDocumentToLocalAsq3,
  projectClientOcrDocument,
  projectRawDocumentToTransientOcrResult,
} from './local-raw-document-analysis.js';
import { localAsq3OcrEvidenceLines } from './local-asq3-ocr.js';
import { analyzeLocalHealthExamRawDocument } from './local-health-exam-understanding.js';

describe('local RawDocument analysis bridge', () => {
  it('bounds the combined text of expanded table rows across the document', () => {
    const table = (id: string) =>
      tableElement(id, 600, [
        {
          ...tableCell({
            id: id + '-cell',
            row: 0,
            column: 0,
            text: 'a'.repeat(1000),
            bbox: [0, 0, 1, 1],
          }),
          rowSpan: 600,
        },
      ]);
    const document = rawDocument({ text: '', elements: [table('first'), table('second')] });
    expect(() => projectClientOcrDocument(document, 'bounded-table')).toThrow(
      LocalRawDocumentAnalysisError,
    );
  });

  it('keeps unlocated client text alongside the located part of a document', () => {
    const document = rawDocument({
      text: '儿童健康检查记录\n体重 12.4 kg',
      elements: [
        textElement('title', 'title', '儿童健康检查记录', [0.1, 0.1, 0.5, 0.2]),
        textElement('height', 'key_value', '身高 86.5 cm', [0.1, 0.2, 0.5, 0.3]),
      ],
    });
    const projection = projectClientOcrDocument(document, 'mixed-client-test');
    expect(projection.text.split('\n')).toEqual([
      '儿童健康检查记录',
      '身高 86.5 cm',
      '体重 12.4 kg',
    ]);
    expect(localAsq3OcrEvidenceLines(projection).map(({ text, page }) => [text, page])).toEqual([
      ['儿童健康检查记录', 1],
      ['身高 86.5 cm', 1],
      ['体重 12.4 kg', null],
    ]);
  });

  it('keeps all five ASQ-3 score cells associated with their declared rows', async () => {
    const source = asq3RawDocumentResult();
    const evidence = localRawDocumentEvidenceLines(source.document);
    const rows = evidence.filter(({ origin }) => origin === 'table_row');

    expect(rows.slice(1).map(({ text }) => text)).toEqual([
      '沟通 60 高于界值',
      '粗大动作 50 高于界值',
      '精细动作 50 高于界值',
      '解决问题 40 高于界值',
      '个人一社会 40 高于界值',
    ]);
    expect(rows[1]).toMatchObject({
      row: 1,
      sourceCellIds: ['cell-asq-04', 'cell-asq-05', 'cell-asq-06'],
      confidence: null,
    });
    expect(rows[5]).toMatchObject({
      text: '个人一社会 40 高于界值',
      locations: [],
    });

    const projection = projectRawDocumentToTransientOcrResult(source);
    const score = projection.words.find(({ text }) => text === '60');
    const [left, top, right, bottom] = tableCellBox(1, 1, 0.36);
    expect(score).toMatchObject({ text: '60', page: 1 });
    expect(score?.polygon).toEqual([
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ]);
    expect(score === undefined ? true : Object.hasOwn(score, 'confidence')).toBe(false);

    const analyzed = await mapRawDocumentToLocalAsq3(source);

    expect(analyzed.analysisVersion).toBe(LOCAL_RAW_DOCUMENT_ANALYSIS_VERSION);
    expect(analyzed.understanding.routing).toEqual({
      documentType: 'asq3_report',
      confidence: 80,
      storageTarget: 'asq3_report_draft',
      targetAvailable: true,
    });
    expect(
      Object.values(analyzed.mapping.suggestions.domains).map(
        ({ score: candidate }) => candidate.value,
      ),
    ).toEqual([60, 50, 50, 40, 40]);
    expect(
      Object.values(analyzed.mapping.suggestions.domains).every(
        ({ score: candidate }) => candidate.status === 'uncertain' && candidate.confidence === null,
      ),
    ).toBe(true);
    expect(analyzed.mapping.suggestions.questionnaireIntervalMonths).toMatchObject({
      status: 'uncertain',
      value: 20,
      confidence: null,
    });
    expect(analyzed.mapping.suggestions.assessmentDate).toMatchObject({
      status: 'uncertain',
      value: '2026-06-08',
      confidence: null,
    });
    expect(analyzed.understanding.model.status).toBe('not_configured');

    const parserAnalysis = await analyzeLocalRawDocumentAsq3({
      result: source,
      semanticAnalysisConsent: false,
      correlationId: 'docling-parser-asq-test',
    });
    expect(
      Object.values(parserAnalysis.understanding.suggestions.domains).every(
        ({ score: candidate }) => candidate.status === 'suggested' && candidate.confidence === null,
      ),
    ).toBe(true);
    expect(parserAnalysis.understanding.suggestions.questionnaireIntervalMonths).toMatchObject({
      status: 'suggested',
      value: 20,
      confidence: null,
    });
    expect(parserAnalysis.understanding.fieldMappings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'domains.communication.score',
          source: 'document_parser',
          literalVerified: true,
        }),
      ]),
    );
  });

  it('preserves health-exam table rows but leaves the document outside the ASQ-3 boundary', async () => {
    const source = healthExamRawDocumentResult();
    const rows = localRawDocumentEvidenceLines(source.document).filter(
      ({ origin }) => origin === 'table_row',
    );

    expect(rows.map(({ text }) => text)).toEqual([
      '项目 数值 单位',
      '记录日期 2026-09-10 -',
      '身高 86.5 cm',
      '体重 12.4 kg',
      '头围 47.2 cm',
    ]);
    expect(rows[3]).toMatchObject({
      row: 3,
      sourceCellIds: ['cell-health-10', 'cell-health-11', 'cell-health-12'],
      confidence: null,
      locations: [
        { page: 1, bbox: [0.16, 0.5, 0.38, 0.54] },
        { page: 1, bbox: [0.4, 0.5, 0.58, 0.54] },
        { page: 1, bbox: [0.6, 0.5, 0.76, 0.54] },
      ],
    });

    const analyzed = await mapRawDocumentToLocalAsq3(source);

    expect(analyzed.mapping.candidateCount).toBe(0);
    expect(analyzed.mapping.suggestions.questionnaireIntervalMonths.status).toBe('missing');
    expect(analyzed.mapping.suggestions.assessmentDate.status).toBe('missing');
    expect(
      Object.values(analyzed.mapping.suggestions.domains).every(
        ({ score, result }) => score.status === 'missing' && result.status === 'missing',
      ),
    ).toBe(true);
    expect(analyzed.understanding.routing).toEqual({
      documentType: 'unknown',
      confidence: 0,
      storageTarget: null,
      targetAvailable: false,
    });
    expect(analyzed.understanding.candidateCount).toBe(0);

    const parserAnalysis = await analyzeLocalRawDocumentAsq3({
      result: source,
      semanticAnalysisConsent: false,
      correlationId: 'docling-parser-health-test',
    });
    expect(parserAnalysis.understanding.routing.documentType).toBe('unknown');
    expect(parserAnalysis.understanding.candidateCount).toBe(0);

    const healthAnalysis = await analyzeLocalHealthExamRawDocument({
      result: source,
      semanticAnalysisConsent: false,
      correlationId: 'docling-parser-health-schema-test',
    });
    expect(healthAnalysis.routing).toEqual({
      documentType: 'child_health_exam',
      confidence: 85,
      storageTarget: 'child_health_exam_draft',
      targetAvailable: true,
    });
    expect(healthAnalysis.suggestions.examDate.value).toBe('2026-09-10');
    expect(healthAnalysis.suggestions.measurements.heightCm.value).toBe(86.5);
    expect(healthAnalysis.suggestions.measurements.weightKg.value).toBe(12.4);
    expect(healthAnalysis.suggestions.measurements.headCircumferenceCm.value).toBe(47.2);
  });
});

function asq3RawDocumentResult(): RawDocumentResult {
  const rows = [
    ['能区', '得分', '结果'],
    ['沟通', '60', '高于界值'],
    ['粗大动作', '50', '高于界值'],
    ['精细动作', '50', '高于界值'],
    ['解决问题', '40', '高于界值'],
    ['个人一社会', '40', '高于界值'],
  ] as const;
  const cells = rows.flatMap((row, rowIndex) =>
    row.map((text, column) =>
      tableCell({
        id: `cell-asq-${String(rowIndex * 3 + column + 1).padStart(2, '0')}`,
        row: rowIndex,
        column,
        text,
        bbox: tableCellBox(rowIndex, column, 0.36),
        omitLocation: rowIndex === 5,
      }),
    ),
  );
  const table = tableElement('table-asq', rows.length, cells);
  const document = rawDocument({
    text: [
      '20个月ASQ-3信息汇总',
      '完成问卷日期：2026年6月8日',
      ...rows.map((row) => row.join('\t')),
    ].join('\n'),
    elements: [
      textElement('text-asq-title', 'title', '20个月ASQ-3信息汇总', [0.2, 0.08, 0.72, 0.14]),
      textElement(
        'text-asq-date',
        'key_value',
        '完成问卷日期：2026年6月8日',
        [0.42, 0.2, 0.8, 0.24],
      ),
      table,
    ],
  });
  return result(document, 'asq-raw-fixture');
}

function healthExamRawDocumentResult(): RawDocumentResult {
  const rows = [
    ['项目', '数值', '单位'],
    ['记录日期', '2026-09-10', '-'],
    ['身高', '86.5', 'cm'],
    ['体重', '12.4', 'kg'],
    ['头围', '47.2', 'cm'],
  ] as const;
  const cells = rows.flatMap((row, rowIndex) =>
    row.map((text, column) =>
      tableCell({
        id: `cell-health-${String(rowIndex * 3 + column + 1).padStart(2, '0')}`,
        row: rowIndex,
        column,
        text,
        bbox: tableCellBox(rowIndex, column, 0.38),
      }),
    ),
  );
  const document = rawDocument({
    text: ['儿童健康检查记录', ...rows.map((row) => row.join('\t'))].join('\n'),
    elements: [
      textElement('text-health-title', 'title', '儿童健康检查记录', [0.2, 0.08, 0.72, 0.14]),
      tableElement('table-health', rows.length, cells),
    ],
  });
  return result(document, 'health-raw-fixture');
}

function rawDocument(
  input: Readonly<{
    text: string;
    elements: RawDocument['elements'];
  }>,
): RawDocument {
  return rawDocumentSchema.parse({
    schemaVersion: '1',
    source: { mimeType: 'image/png', byteLength: 1_024 },
    text: input.text,
    pages: [{ number: 1, width: 1_000, height: 1_000, unit: 'pixel' }],
    elements: input.elements,
  });
}

function result(document: RawDocument, correlationId: string): RawDocumentResult {
  return Object.freeze({
    document,
    metadata: Object.freeze({
      provider: 'docling-serve',
      model: 'synthetic-docling-fixture',
      version: '1.7.0',
      region: 'local-device',
      retention: 'none',
      latencyMs: 1,
      correlationId,
    }),
  });
}

function textElement(
  id: string,
  role: 'title' | 'key_value',
  text: string,
  bbox: readonly [number, number, number, number],
): RawDocument['elements'][number] {
  return Object.freeze({
    id,
    kind: 'text' as const,
    role,
    text,
    confidence: null,
    locations: Object.freeze([location(bbox)]),
  });
}

function tableElement(
  id: string,
  rowCount: number,
  cells: readonly RawDocumentTableCell[],
): RawDocumentTableElement {
  return Object.freeze({
    id,
    kind: 'table' as const,
    rowCount,
    columnCount: 3,
    caption: null,
    locations: Object.freeze([location([0.14, 0.32, 0.8, 0.62])]),
    cells: Object.freeze(cells),
  });
}

function tableCell(
  input: Readonly<{
    id: string;
    row: number;
    column: number;
    text: string;
    bbox: readonly [number, number, number, number];
    omitLocation?: boolean;
  }>,
): RawDocumentTableCell {
  return Object.freeze({
    id: input.id,
    row: input.row,
    column: input.column,
    rowSpan: 1,
    columnSpan: 1,
    text: input.text,
    columnHeader: input.row === 0,
    rowHeader: input.column === 0,
    rowSection: false,
    confidence: null,
    locations: Object.freeze(input.omitLocation === true ? [] : [location(input.bbox)]),
  });
}

function tableCellBox(
  row: number,
  column: number,
  firstRowTop: number,
): readonly [number, number, number, number] {
  const columns = [
    [0.16, 0.38],
    [0.4, 0.58],
    [0.6, 0.76],
  ] as const;
  const horizontal = columns[column]!;
  const top = firstRowTop + row * 0.04;
  return [horizontal[0], top, horizontal[1], top + 0.04];
}

function location(bbox: readonly [number, number, number, number]): RawDocumentLocation {
  return Object.freeze({
    page: 1,
    bbox: Object.freeze([bbox[0], bbox[1], bbox[2], bbox[3]] as const),
  });
}
