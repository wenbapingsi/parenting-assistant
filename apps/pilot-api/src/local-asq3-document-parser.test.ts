import { describe, expect, it } from 'vitest';

import { LOCAL_PILOT_ASQ3_INTERVAL_MONTHS } from '@parenting-assistant/db';
import {
  ProviderOperationError,
  type DocumentParsingProvider,
  type DocumentParsingRequest,
  type DocumentParsingResult,
  type GenerationProvider,
  type GenerationRequest,
} from '@parenting-assistant/providers';

import {
  LOCAL_ASQ3_DOCUMENT_FIELD_SPECS,
  LOCAL_ASQ3_DOCUMENT_PARSER_TIMEOUT_MS,
  LOCAL_ASQ3_DOCUMENT_TYPE_SPECS,
  parseLocalAsq3Document,
} from './local-asq3-document-parser.js';
import {
  LOCAL_DOCUMENT_ASQ3_FIELD_PATHS,
  LocalDocumentUnderstandingModelOutputSchema,
  type LocalDocumentAsq3FieldPath,
  type LocalDocumentUnderstandingResult,
  type LocalDocumentUnderstandingModelOutput,
} from './local-document-understanding.js';

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const pdf = new Uint8Array(Buffer.from('%PDF-1.7\nsynthetic ASQ-3', 'ascii'));
const recognizedText = [
  '20个月ASQ-3信息汇总',
  '完成问卷日期：2026年6月8日',
  '沟通 60 高于界值',
  '粗大动作 50 高于界值',
  '精细动作 50 高于界值',
  '解决问题 40 高于界值',
  '个人一社会 40 高于界值',
].join('\n');

const scores = Object.freeze({
  communication: 60,
  grossMotor: 50,
  fineMotor: 50,
  problemSolving: 40,
  personalSocial: 40,
});

function evidence(text: string, page: 1 | null = 1) {
  return Object.freeze({ text, page, bbox: null });
}

function validResult(page: 1 | null = 1): DocumentParsingResult {
  const fields: Record<string, DocumentParsingResult['fields'][string]> = {
    questionnaireIntervalMonths: Object.freeze({
      value: 20,
      evidence: Object.freeze([evidence('20个月ASQ-3信息汇总', page)]),
    }),
    assessmentDate: Object.freeze({
      value: '2026-06-08',
      evidence: Object.freeze([evidence('完成问卷日期：2026年6月8日', page)]),
    }),
  };
  for (const [domain, score] of Object.entries(scores)) {
    const sourceText = `${domainLabel(domain)} ${String(score)} 高于界值`;
    fields[`domains.${domain}.score`] = Object.freeze({
      value: score,
      evidence: Object.freeze([evidence(sourceText, page)]),
    });
    fields[`domains.${domain}.result`] = Object.freeze({
      value: 'above_cutoff',
      evidence: Object.freeze([evidence(sourceText, page)]),
    });
  }
  return Object.freeze({
    documentType: Object.freeze({
      value: 'asq3_report',
      evidence: Object.freeze([evidence('20个月ASQ-3信息汇总', page)]),
    }),
    recognizedText,
    fields: Object.freeze(fields),
    metadata: Object.freeze({
      provider: 'qwen-document-ocr',
      model: 'qwen3.5-ocr',
      version: 'qwen3.5-ocr',
      region: 'cn-beijing',
      retention: 'contractual',
      latencyMs: 37,
      inputUnits: 321,
      outputUnits: 123,
      correlationId: 'cor_asq3_document_1',
      upstreamRequestId: 'private-upstream-id',
    }),
  });
}

function domainLabel(domain: string): string {
  const labels: Readonly<Record<string, string>> = {
    communication: '沟通',
    grossMotor: '粗大动作',
    fineMotor: '精细动作',
    problemSolving: '解决问题',
    personalSocial: '个人一社会',
  };
  return labels[domain] ?? '未知';
}

class TestDocumentParsingProvider implements DocumentParsingProvider {
  readonly provider = 'test-document-parser';
  readonly approvedForSensitiveData = true;
  readonly descriptor = Object.freeze({
    provider: this.provider,
    model: 'test-document-model',
    modelVersion: 'test-document-model-v1',
    region: 'local-test',
    retention: 'none',
    approvalPolicyId: 'test-only',
  });
  readonly capabilities = Object.freeze({
    execution: 'cloud' as const,
    inlineMimeTypes: Object.freeze(['image/jpeg', 'image/png', 'application/pdf'] as const),
    remoteMimeTypes: Object.freeze([]),
    maxInlineBytes: 8 * 1_024 * 1_024,
    maxRemoteBytes: 0,
    maxPages: 10,
    coordinateSpace: 'unavailable' as const,
    requiresCredentials: true as const,
    sourceLeavesDevice: true as const,
  });
  readonly calls: DocumentParsingRequest[] = [];
  failure: Error | undefined;

  constructor(readonly result: DocumentParsingResult) {}

  async parse(request: DocumentParsingRequest): Promise<DocumentParsingResult> {
    this.calls.push(request);
    if (this.failure !== undefined) throw this.failure;
    return this.result;
  }
}

class TestGenerationProvider implements GenerationProvider {
  readonly provider = 'test-generation';
  readonly approvedForSensitiveData = true;
  readonly descriptor = Object.freeze({
    provider: this.provider,
    model: 'test-generation-model',
    modelVersion: 'test-generation-model-v1',
    region: 'local-test',
    retention: 'none',
    approvalPolicyId: 'test-only',
  });
  readonly calls: GenerationRequest<unknown>[] = [];
  failure: Error | undefined;

  constructor(readonly output: LocalDocumentUnderstandingModelOutput) {}

  async generateStructured<T>(request: GenerationRequest<T>) {
    this.calls.push(request);
    if (this.failure !== undefined) throw this.failure;
    return Object.freeze({
      value: request.schema.parse(this.output),
      metadata: Object.freeze({
        provider: this.provider,
        model: 'test-generation-model',
        version: 'test-generation-model-v1',
        region: 'local-test',
        retention: 'none',
        latencyMs: 11,
        inputUnits: 100,
        outputUnits: 20,
        correlationId: request.correlationId,
      }),
    });
  }
}

describe('local ASQ-3 document parser bridge', () => {
  it('owns the fixed ASQ-3 extraction contract', () => {
    expect(LOCAL_ASQ3_DOCUMENT_TYPE_SPECS).toEqual([
      expect.objectContaining({ id: 'asq3_report' }),
    ]);
    expect(LOCAL_ASQ3_DOCUMENT_FIELD_SPECS.map(({ key }) => key)).toEqual(
      LOCAL_DOCUMENT_ASQ3_FIELD_PATHS,
    );
    expect(LOCAL_ASQ3_DOCUMENT_FIELD_SPECS).toHaveLength(12);
    expect(fieldSpec('questionnaireIntervalMonths').value).toEqual({
      type: 'integer',
      minimum: 2,
      maximum: 60,
      allowedValues: LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
    });
    for (const field of LOCAL_ASQ3_DOCUMENT_FIELD_SPECS.filter(({ key }) =>
      key.endsWith('.score'),
    )) {
      expect(field.value).toEqual({ type: 'integer', minimum: 0, maximum: 60 });
    }
    for (const field of LOCAL_ASQ3_DOCUMENT_FIELD_SPECS.filter(({ key }) =>
      key.endsWith('.result'),
    )) {
      expect(field.value).toEqual({
        type: 'string',
        maxLength: 32,
        allowedValues: ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'],
      });
    }
  });

  it('converts grounded Qwen fields into suggested ASQ-3 candidates without confidence', async () => {
    const provider = new TestDocumentParsingProvider(validResult());
    const caller = new AbortController();

    const result = await parseLocalAsq3Document({
      provider,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_1',
      signal: caller.signal,
    });

    expect(result.recognizedLineCount).toBe(7);
    expect(result.understanding.routing).toEqual({
      documentType: 'asq3_report',
      confidence: 80,
      storageTarget: 'asq3_report_draft',
      targetAvailable: true,
    });
    expect(result.understanding.model).toEqual({
      status: 'not_configured',
      metadata: null,
      failureCode: null,
    });
    expect(JSON.stringify(result)).not.toContain('private-upstream-id');
    expect(result.understanding.candidateCount).toBe(12);
    expect(result.understanding.missingFields).toEqual([]);
    expect(result.understanding.uncertainFields).toEqual([]);
    expect(result.understanding.suggestions.questionnaireIntervalMonths).toEqual({
      status: 'suggested',
      value: 20,
      confidence: null,
      locations: [{ page: 1 }],
    });
    expect(result.understanding.suggestions.assessmentDate).toEqual({
      status: 'suggested',
      value: '2026-06-08',
      confidence: null,
      locations: [{ page: 1 }],
    });
    expect(result.understanding.suggestions.domains.personalSocial).toEqual({
      score: { status: 'suggested', value: 40, confidence: null, locations: [{ page: 1 }] },
      result: {
        status: 'suggested',
        value: 'above_cutoff',
        confidence: null,
        locations: [{ page: 1 }],
      },
    });
    expect(
      result.understanding.fieldMappings.every(
        ({ source, literalVerified, evidenceLineIds }) =>
          source === 'document_parser' && literalVerified && evidenceLineIds.length === 0,
      ),
    ).toBe(true);

    expect(provider.calls).toHaveLength(1);
    const request = provider.calls[0];
    expect(request).toMatchObject({
      source: { kind: 'inline_image', bytes: jpeg, mimeType: 'image/jpeg' },
      documentTypes: LOCAL_ASQ3_DOCUMENT_TYPE_SPECS,
      fields: LOCAL_ASQ3_DOCUMENT_FIELD_SPECS,
      classification: 'family_sensitive',
      correlationId: 'cor_asq3_document_1',
      timeoutMs: LOCAL_ASQ3_DOCUMENT_PARSER_TIMEOUT_MS,
      signal: caller.signal,
    });
  });

  it('passes a PDF to the provider through the native inline PDF source', async () => {
    const provider = new TestDocumentParsingProvider(validResult(null));

    const result = await parseLocalAsq3Document({
      provider,
      bytes: pdf,
      mimeType: 'application/pdf',
      correlationId: 'cor_asq3_document_pdf',
    });

    expect(result.understanding.routing.documentType).toBe('asq3_report');
    expect(result.understanding.suggestions.questionnaireIntervalMonths.locations).toEqual([
      { page: null },
    ]);
    expect(provider.calls).toEqual([
      expect.objectContaining({
        source: { kind: 'inline_pdf', bytes: pdf, mimeType: 'application/pdf' },
        classification: 'family_sensitive',
        timeoutMs: LOCAL_ASQ3_DOCUMENT_PARSER_TIMEOUT_MS,
      }),
    ]);
  });

  it('uses semantic labels to route Qwen text and unlocks latent validated parser fields', async () => {
    const parsed = validResult();
    const sourceText = [
      '某机构 ASQ 第三版 20月龄发展筛查',
      '语言与表达 45 发展符合预期',
      '身体移动 35 需要关注',
    ].join('\n');
    const parser = new TestDocumentParsingProvider({
      ...parsed,
      documentType: { value: 'unknown', evidence: [] },
      recognizedText: sourceText,
      fields: Object.freeze({
        'domains.grossMotor.score': Object.freeze({
          value: 35,
          evidence: Object.freeze([evidence('身体移动 35 需要关注')]),
        }),
      }),
    });
    const generation = new TestGenerationProvider(
      modelOutput({
        documentType: 'asq3_report',
        documentEvidenceLineIds: ['L0001'],
        fields: {
          questionnaireIntervalMonths: modelField(20, 'L0001'),
          'domains.communication.score': modelField(45, 'L0002'),
          'domains.communication.result': modelField('on_schedule', 'L0002'),
        },
      }),
    );

    const result = await parseLocalAsq3Document({
      provider: parser,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_semantic_route',
      generationProvider: generation,
      semanticAnalysisConsent: true,
    });

    expect(result.understanding.routing).toEqual({
      documentType: 'asq3_report',
      confidence: 80,
      storageTarget: 'asq3_report_draft',
      targetAvailable: true,
    });
    expect(result.understanding.model).toMatchObject({
      status: 'applied',
      metadata: { provider: 'test-generation', model: 'test-generation-model' },
    });
    expect(result.understanding.suggestions).toMatchObject({
      questionnaireIntervalMonths: { status: 'suggested', value: 20 },
      domains: {
        communication: {
          score: { status: 'suggested', value: 45 },
          result: { status: 'suggested', value: 'on_schedule' },
        },
        grossMotor: { score: { status: 'suggested', value: 35 } },
      },
    });
    expect(mapping(result.understanding, 'domains.communication.score')).toMatchObject({
      source: 'semantic',
      literalVerified: true,
      evidenceLineIds: ['L0002'],
    });
    expect(mapping(result.understanding, 'domains.grossMotor.score')).toEqual({
      field: 'domains.grossMotor.score',
      source: 'document_parser',
      literalVerified: true,
      evidenceLineIds: [],
    });
    expect(generation.calls).toHaveLength(1);
    expect(generation.calls[0]?.userInput).toContain('语言与表达 45');
    expect(generation.calls[0]?.userInput).not.toContain('image/jpeg');
  });

  it('marks a parser and grounded semantic disagreement uncertain', async () => {
    const parsed = validResult();
    const parser = new TestDocumentParsingProvider({
      ...parsed,
      recognizedText: [
        '20个月ASQ-3信息汇总',
        '沟通 60 高于界值',
        '语言与表达 45 发展符合预期',
      ].join('\n'),
    });
    const generation = new TestGenerationProvider(
      modelOutput({
        documentType: 'asq3_report',
        documentEvidenceLineIds: ['L0001'],
        fields: { 'domains.communication.score': modelField(45, 'L0003') },
      }),
    );

    const result = await parseLocalAsq3Document({
      provider: parser,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_semantic_conflict',
      generationProvider: generation,
      semanticAnalysisConsent: true,
    });

    expect(result.understanding.suggestions.domains.communication.score).toEqual({
      status: 'uncertain',
      confidence: null,
      locations: [{ page: 1 }, { page: null }],
    });
    expect(mapping(result.understanding, 'domains.communication.score')).toMatchObject({
      source: 'conflict',
      literalVerified: false,
      evidenceLineIds: ['L0003'],
    });
  });

  it('preserves parser candidates when semantic generation fails', async () => {
    const parser = new TestDocumentParsingProvider(validResult());
    const generation = new TestGenerationProvider(
      modelOutput({ documentType: 'unknown', documentEvidenceLineIds: [], fields: {} }),
    );
    generation.failure = new ProviderOperationError(
      'PROVIDER_TIMEOUT',
      'private semantic failure',
      true,
    );

    const result = await parseLocalAsq3Document({
      provider: parser,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_semantic_failure',
      generationProvider: generation,
      semanticAnalysisConsent: true,
    });

    expect(result.understanding.model).toEqual({
      status: 'failed',
      metadata: null,
      failureCode: 'PROVIDER_TIMEOUT',
    });
    expect(result.understanding.candidateCount).toBe(12);
    expect(mapping(result.understanding, 'domains.communication.score').source).toBe(
      'document_parser',
    );
    expect(JSON.stringify(result)).not.toContain('private semantic failure');
  });

  it('preserves a parser candidate when a context-free semantic number is rejected', async () => {
    const parsed = validResult();
    const parser = new TestDocumentParsingProvider({
      ...parsed,
      recognizedText: ['20个月ASQ-3信息汇总', '沟通 60 高于界值', '45'].join('\n'),
    });
    const generation = new TestGenerationProvider(
      modelOutput({
        documentType: 'asq3_report',
        documentEvidenceLineIds: ['L0001'],
        fields: { 'domains.communication.score': modelField(45, 'L0003') },
      }),
    );

    const result = await parseLocalAsq3Document({
      provider: parser,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_semantic_rejected',
      generationProvider: generation,
      semanticAnalysisConsent: true,
    });

    expect(result.understanding.suggestions.domains.communication.score).toMatchObject({
      status: 'suggested',
      value: 60,
    });
    expect(mapping(result.understanding, 'domains.communication.score')).toEqual({
      field: 'domains.communication.score',
      source: 'document_parser',
      literalVerified: true,
      evidenceLineIds: [],
    });
  });

  it('routes unknown documents to no target and ignores all returned ASQ fields', async () => {
    const parsed = validResult();
    const provider = new TestDocumentParsingProvider({
      ...parsed,
      documentType: { value: 'unknown', evidence: [] },
      recognizedText: '普通购物小票\n日期：2026-06-08',
    });

    const result = await parseLocalAsq3Document({
      provider,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_unknown',
    });

    expect(result.understanding.routing).toEqual({
      documentType: 'unknown',
      confidence: 0,
      storageTarget: null,
      targetAvailable: false,
    });
    expect(result.understanding.candidateCount).toBe(0);
    expect(result.understanding.missingFields).toEqual(LOCAL_DOCUMENT_ASQ3_FIELD_PATHS);
    expect(result.understanding.fieldMappings.every(({ source }) => source === 'none')).toBe(true);
  });

  it('uses the code-owned ASQ-3 summary-title rule when KIE cannot emit a canonical type id', async () => {
    const parsed = validResult();
    const provider = new TestDocumentParsingProvider({
      ...parsed,
      documentType: { value: 'unknown', evidence: [] },
    });

    const result = await parseLocalAsq3Document({
      provider,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_title_route',
    });

    expect(result.understanding.routing).toEqual({
      documentType: 'asq3_report',
      confidence: 80,
      storageTarget: 'asq3_report_draft',
      targetAvailable: true,
    });
    expect(result.understanding.candidateCount).toBe(12);
  });

  it('uses a split ASQ-3 summary title with a full-width hyphen even when claimed type evidence is invalid', async () => {
    const parsed = validResult();
    const provider = new TestDocumentParsingProvider({
      ...parsed,
      documentType: {
        value: 'asq3_report',
        evidence: [evidence('private fabricated type evidence')],
      },
      recognizedText: ['20个月', 'ASQ－3', '信息 汇总'].join('\n'),
      fields: Object.freeze({}),
    });

    const result = await parseLocalAsq3Document({
      provider,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_split_title',
    });

    expect(result.understanding.routing).toEqual({
      documentType: 'asq3_report',
      confidence: 80,
      storageTarget: 'asq3_report_draft',
      targetAvailable: true,
    });
    expect(result.understanding.candidateCount).toBe(0);
  });

  it('routes a title-less native PDF from one grounded anchor and five grounded domain scores without deriving results', async () => {
    const parsed = validResult(null);
    const fields = { ...parsed.fields };
    for (const domain of Object.keys(scores)) {
      fields[`domains.${domain}.result`] = Object.freeze({
        value: null,
        evidence: Object.freeze([]),
      });
    }
    const provider = new TestDocumentParsingProvider({
      ...parsed,
      documentType: { value: 'unknown', evidence: [] },
      recognizedText: recognizedText.split('\n').slice(1).join('\n'),
      fields: Object.freeze(fields),
    });

    const result = await parseLocalAsq3Document({
      provider,
      bytes: pdf,
      mimeType: 'application/pdf',
      correlationId: 'cor_asq3_document_pdf_structure',
    });

    expect(result.understanding.routing.documentType).toBe('asq3_report');
    expect(result.understanding.candidateCount).toBe(6);
    expect(result.understanding.suggestions.assessmentDate).toMatchObject({
      status: 'suggested',
      value: '2026-06-08',
      locations: [{ page: null }],
    });
    for (const domain of Object.keys(scores) as (keyof typeof scores)[]) {
      expect(result.understanding.suggestions.domains[domain].score).toMatchObject({
        status: 'suggested',
        value: scores[domain],
        locations: [{ page: null }],
      });
      expect(result.understanding.suggestions.domains[domain].result).toEqual({
        status: 'missing',
        confidence: null,
        locations: [],
      });
    }
  });

  it('does not route an ordinary health exam with a date and only two grounded numeric fields', async () => {
    const parsed = validResult(null);
    const examText = ['儿童保健检查报告', '检查日期：2026年6月8日', '身高 60', '体重 50'].join(
      '\n',
    );
    const provider = new TestDocumentParsingProvider({
      ...parsed,
      documentType: { value: 'unknown', evidence: [] },
      recognizedText: examText,
      fields: Object.freeze({
        assessmentDate: Object.freeze({
          value: '2026-06-08',
          evidence: Object.freeze([evidence('检查日期：2026年6月8日', null)]),
        }),
        'domains.communication.score': Object.freeze({
          value: 60,
          evidence: Object.freeze([evidence('身高 60', null)]),
        }),
        'domains.grossMotor.score': Object.freeze({
          value: 50,
          evidence: Object.freeze([evidence('体重 50', null)]),
        }),
      }),
    });

    const result = await parseLocalAsq3Document({
      provider,
      bytes: pdf,
      mimeType: 'application/pdf',
      correlationId: 'cor_asq3_document_health_exam',
    });

    expect(result.understanding.routing.documentType).toBe('unknown');
    expect(result.understanding.candidateCount).toBe(0);
    expect(result.understanding.missingFields).toEqual(LOCAL_DOCUMENT_ASQ3_FIELD_PATHS);
  });

  it.each([
    ['page', Object.freeze({ text: '精细动作 50', page: 1, bbox: null })],
    ['bbox', Object.freeze({ text: '精细动作 50', page: null, bbox: [0, 0, 10, 10] as const })],
    ['text', Object.freeze({ text: '未出现在识别文字中的精细动作 50', page: null, bbox: null })],
  ] as const)(
    'does not count a PDF score with invalid %s evidence toward structural routing',
    async (_invalidPart, invalidEvidence) => {
      const parsed = validResult(null);
      const structureText = [
        '完成问卷日期：2026年6月8日',
        '沟通 60',
        '粗大动作 50',
        '精细动作 50',
      ].join('\n');
      const provider = new TestDocumentParsingProvider({
        ...parsed,
        documentType: { value: 'unknown', evidence: [] },
        recognizedText: structureText,
        fields: Object.freeze({
          assessmentDate: Object.freeze({
            value: '2026-06-08',
            evidence: Object.freeze([evidence('完成问卷日期：2026年6月8日', null)]),
          }),
          'domains.communication.score': Object.freeze({
            value: 60,
            evidence: Object.freeze([evidence('沟通 60', null)]),
          }),
          'domains.grossMotor.score': Object.freeze({
            value: 50,
            evidence: Object.freeze([evidence('粗大动作 50', null)]),
          }),
          'domains.fineMotor.score': Object.freeze({
            value: 50,
            evidence: Object.freeze([invalidEvidence]),
          }),
        }),
      });

      const result = await parseLocalAsq3Document({
        provider,
        bytes: pdf,
        mimeType: 'application/pdf',
        correlationId: `cor_asq3_document_bad_${_invalidPart}`,
      });

      expect(result.understanding.routing.documentType).toBe('unknown');
      expect(result.understanding.candidateCount).toBe(0);
    },
  );

  it('turns null, invalid, ungrounded, and non-literal parser fields into missing values', async () => {
    const parsed = validResult();
    const fields = { ...parsed.fields } as Record<string, unknown>;
    fields['questionnaireIntervalMonths'] = { value: null, evidence: [] };
    fields['assessmentDate'] = {
      value: '2026-02-30',
      evidence: [evidence('完成问卷日期：2026年6月8日')],
    };
    fields['domains.communication.score'] = {
      value: 61,
      evidence: [evidence('沟通 60 高于界值')],
    };
    fields['domains.grossMotor.score'] = {
      value: 50,
      evidence: [evidence('private fabricated evidence')],
    };
    fields['domains.fineMotor.score'] = {
      value: 45,
      evidence: [evidence('精细动作 50 高于界值')],
    };
    fields['domains.problemSolving.result'] = {
      value: 'monitoring',
      evidence: [evidence('解决问题 40 高于界值')],
    };
    const provider = new TestDocumentParsingProvider({
      ...parsed,
      fields: fields as DocumentParsingResult['fields'],
    });

    const result = await parseLocalAsq3Document({
      provider,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_invalid_fields',
    });

    expect(result.understanding.missingFields).toEqual([
      'questionnaireIntervalMonths',
      'assessmentDate',
      'domains.communication.score',
      'domains.grossMotor.score',
      'domains.fineMotor.score',
      'domains.problemSolving.result',
    ]);
    for (const field of result.understanding.missingFields) {
      const mapping = result.understanding.fieldMappings.find((item) => item.field === field);
      expect(mapping).toMatchObject({ source: 'none', literalVerified: false });
    }
    expect(result.understanding.candidateCount).toBe(6);
  });

  it('keeps a claimed ASQ report unknown when type, title, and structural evidence are insufficient', async () => {
    const parsed = validResult();
    const provider = new TestDocumentParsingProvider({
      ...parsed,
      documentType: {
        value: 'asq3_report',
        evidence: [evidence('private fabricated type evidence')],
      },
      recognizedText: '普通购物小票\n日期：2026-06-08',
      fields: Object.freeze({}),
    });

    const result = await parseLocalAsq3Document({
      provider,
      bytes: jpeg,
      mimeType: 'image/jpeg',
      correlationId: 'cor_asq3_document_bad_route',
    });

    expect(result.understanding.routing.documentType).toBe('unknown');
    expect(result.understanding.candidateCount).toBe(0);
  });

  it('does not swallow provider errors or provide a hidden fallback', async () => {
    const provider = new TestDocumentParsingProvider(validResult());
    const failure = new ProviderOperationError(
      'PROVIDER_UPSTREAM_UNAVAILABLE',
      'fixed provider failure',
      true,
    );
    provider.failure = failure;

    await expect(
      parseLocalAsq3Document({
        provider,
        bytes: jpeg,
        mimeType: 'image/jpeg',
        correlationId: 'cor_asq3_document_failure',
      }),
    ).rejects.toBe(failure);
    expect(provider.calls).toHaveLength(1);
  });

  it('rejects malformed bridge input before invoking the provider', async () => {
    const provider = new TestDocumentParsingProvider(validResult());

    await expect(
      parseLocalAsq3Document({
        provider,
        bytes: new Uint8Array(),
        mimeType: 'image/jpeg',
        correlationId: 'cor_asq3_document_empty',
      }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      parseLocalAsq3Document({
        provider,
        bytes: jpeg,
        mimeType: 'image/gif',
        correlationId: 'cor_asq3_document_gif',
      } as unknown as Parameters<typeof parseLocalAsq3Document>[0]),
    ).rejects.toBeInstanceOf(TypeError);
    expect(provider.calls).toHaveLength(0);
  });
});

function fieldSpec(key: string) {
  const result = LOCAL_ASQ3_DOCUMENT_FIELD_SPECS.find((field) => field.key === key);
  if (result === undefined) throw new Error(`Missing field spec: ${key}`);
  return result;
}

function modelField(value: string | number | null, ...evidenceLineIds: string[]) {
  return Object.freeze({ value, evidenceLineIds: Object.freeze(evidenceLineIds) });
}

function modelOutput(
  input: Readonly<{
    documentType: 'asq3_report' | 'unknown';
    documentEvidenceLineIds: readonly string[];
    fields: Partial<
      Record<
        LocalDocumentAsq3FieldPath,
        Readonly<{ value: string | number | null; evidenceLineIds: readonly string[] }>
      >
    >;
  }>,
): LocalDocumentUnderstandingModelOutput {
  const candidate = (path: LocalDocumentAsq3FieldPath) => input.fields[path] ?? modelField(null);
  return LocalDocumentUnderstandingModelOutputSchema.parse({
    schemaVersion: '1',
    documentType: input.documentType,
    documentEvidenceLineIds: input.documentEvidenceLineIds,
    asq3: {
      questionnaireIntervalMonths: candidate('questionnaireIntervalMonths'),
      assessmentDate: candidate('assessmentDate'),
      domains: {
        communication: {
          score: candidate('domains.communication.score'),
          result: candidate('domains.communication.result'),
        },
        grossMotor: {
          score: candidate('domains.grossMotor.score'),
          result: candidate('domains.grossMotor.result'),
        },
        fineMotor: {
          score: candidate('domains.fineMotor.score'),
          result: candidate('domains.fineMotor.result'),
        },
        problemSolving: {
          score: candidate('domains.problemSolving.score'),
          result: candidate('domains.problemSolving.result'),
        },
        personalSocial: {
          score: candidate('domains.personalSocial.score'),
          result: candidate('domains.personalSocial.result'),
        },
      },
    },
  });
}

function mapping(
  understanding: LocalDocumentUnderstandingResult,
  field: LocalDocumentAsq3FieldPath,
) {
  const result = understanding.fieldMappings.find((candidate) => candidate.field === field);
  if (result === undefined) throw new Error(`Missing mapping: ${field}`);
  return result;
}
