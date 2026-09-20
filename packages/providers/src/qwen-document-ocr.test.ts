import { describe, expect, it, vi } from 'vitest';

import {
  LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID,
  MAX_QWEN_DOCUMENT_INLINE_BYTES,
  MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES,
  MAX_QWEN_DOCUMENT_PAGES,
  MAX_QWEN_DOCUMENT_REMOTE_BYTES,
  MAX_QWEN_DOCUMENT_RESPONSE_BYTES,
  MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS,
  QWEN_DOCUMENT_OCR_CAPABILITIES,
  QWEN_DOCUMENT_OCR_ENDPOINT,
  QWEN_DOCUMENT_OCR_INLINE_PDF_FILENAME,
  QWEN_DOCUMENT_OCR_MODEL,
  QWEN_DOCUMENT_OCR_PROVIDER_ID,
  QWEN_DOCUMENT_OCR_RESPONSES_ENDPOINT,
  QWEN_DOCUMENT_OCR_WORKSPACE_ENDPOINT_TEMPLATE,
  QWEN_DOCUMENT_OCR_WORKSPACE_RESPONSES_ENDPOINT_TEMPLATE,
  QwenDocumentParsingProvider,
  type DocumentParsingRequest,
  type QwenDocumentOcrFetch,
} from './index.js';

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const pdf = new TextEncoder().encode('%PDF-1.7\nsynthetic test fixture\n%%EOF');
const recognizedText = ['20个月ASQ-3信息汇总', '20个月', '2026年6月8日', '60', '高于界值'].join(
  '\n',
);

const request: DocumentParsingRequest = {
  source: { kind: 'inline_image', bytes: jpeg, mimeType: 'image/jpeg' },
  documentTypes: [
    {
      id: 'asq3_report',
      description: 'ASQ-3 年龄与发育进程问卷的信息汇总或评分报告',
    },
  ],
  fields: [
    {
      key: 'questionnaireIntervalMonths',
      description: '报告标题中明确印刷的问卷月龄数字',
      value: { type: 'integer', minimum: 2, maximum: 60, allowedValues: [12, 20, 24] },
    },
    {
      key: 'assessmentDate',
      description: '报告中明确印刷的完成问卷日期',
      value: { type: 'string', maxLength: 10 },
    },
    {
      key: 'domains.communication.score',
      description: '沟通能区对应行明确印刷的得分',
      value: { type: 'integer', minimum: 0, maximum: 60 },
    },
    {
      key: 'domains.communication.result',
      description: '沟通能区对应行明确印刷的结果原文；不得根据分数推导',
      value: {
        type: 'string',
        maxLength: 32,
        allowedValues: ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'],
      },
    },
  ],
  classification: 'synthetic',
  correlationId: 'cor_qwen_document_1',
  timeoutMs: 100,
};

const pdfRequest: DocumentParsingRequest = {
  ...request,
  source: { kind: 'inline_pdf', bytes: pdf, mimeType: 'application/pdf' },
};

function evidence(text: string): string {
  return text;
}

function validExtraction(): Readonly<Record<string, unknown>> {
  return {
    document_type: 'asq3_report',
    document_title: evidence('20个月ASQ-3信息汇总'),
    questionnaire_interval_months: '20个月',
    assessment_date: '2026年6月8日',
    communication_score: '60',
    communication_result: '高于界值',
  };
}

function readResultSchema(
  body: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return readObjectProperty(
    readObjectProperty(
      readObjectProperty(readObjectProperty(body, 'parameters'), 'ocr_options'),
      'task_config',
    ),
    'result_schema',
  );
}

function readObjectProperty(
  value: Readonly<Record<string, unknown>>,
  key: string,
): Readonly<Record<string, unknown>> {
  const property = value[key];
  if (property === null || typeof property !== 'object' || Array.isArray(property)) {
    throw new Error(`Expected ${key} to be an object`);
  }
  return property as Readonly<Record<string, unknown>>;
}

function completedResponse(
  extraction: unknown = validExtraction(),
  options: Readonly<{
    id?: string;
    statusCode?: number | string;
    code?: string;
    finishReason?: string;
    choices?: unknown[];
    contentText?: unknown;
    processedText?: unknown;
    headers?: Readonly<Record<string, string>>;
  }> = {},
): Response {
  return new Response(
    JSON.stringify({
      ...(options.statusCode === undefined ? {} : { status_code: options.statusCode }),
      request_id: options.id ?? 'resp_qwen_document_1',
      ...(options.code === undefined ? {} : { code: options.code }),
      output: {
        choices: options.choices ?? [
          {
            finish_reason: options.finishReason ?? 'stop',
            message: {
              role: 'assistant',
              content: [
                {
                  ...(options.contentText === undefined ? {} : { text: options.contentText }),
                  ocr_result: {
                    kv_result: extraction,
                    ...(options.processedText === undefined
                      ? {}
                      : { processed_text: options.processedText }),
                  },
                },
              ],
            },
          },
        ],
      },
      usage: { input_tokens: 321, output_tokens: 123, total_tokens: 444 },
    }),
    { status: 200, ...(options.headers === undefined ? {} : { headers: options.headers }) },
  );
}

function completedResponsesResponse(
  extraction: unknown = validExtraction(),
  options: Readonly<{
    id?: string;
    status?: string;
    output?: unknown[];
    processedText?: unknown;
    headers?: Readonly<Record<string, string>>;
  }> = {},
): Response {
  return new Response(
    JSON.stringify({
      id: options.id ?? 'resp_qwen_pdf_1',
      status: options.status ?? 'completed',
      error: null,
      output: options.output ?? [
        {
          type: 'message',
          status: 'completed',
          role: 'assistant',
          content: [
            {
              type: 'output_text',
              text: 'provider display text is ignored',
              annotations: [],
              ocr_result: {
                kv_result: extraction,
                ...(options.processedText === undefined
                  ? {}
                  : { processed_text: options.processedText }),
              },
            },
          ],
        },
      ],
      usage: { input_tokens: 654, output_tokens: 210, total_tokens: 864 },
    }),
    { status: 200, ...(options.headers === undefined ? {} : { headers: options.headers }) },
  );
}

function provider(
  fetcher: QwenDocumentOcrFetch,
  options: Readonly<{
    workspaceId?: string;
    approved?: boolean;
    now?: () => number;
  }> = {},
): QwenDocumentParsingProvider {
  return new QwenDocumentParsingProvider({
    apiKey: 'fixture-qwen-document-credential',
    ...(options.workspaceId === undefined ? {} : { workspaceId: options.workspaceId }),
    ...(options.approved
      ? {
          dataHandling: {
            mode: 'family_sensitive_alpha' as const,
            reviewedApprovalId: LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID,
            region: 'cn-beijing' as const,
            retention: 'contractual' as const,
          },
        }
      : {}),
    testOnlyFetch: fetcher,
    testOnlyNow: options.now ?? (() => 1_000),
  });
}

function configurationFailure(options: unknown): unknown {
  try {
    new QwenDocumentParsingProvider(
      options as ConstructorParameters<typeof QwenDocumentParsingProvider>[0],
    );
  } catch (error) {
    return error;
  }
  throw new Error('Expected configuration to fail');
}

describe('Qwen document OCR provider', () => {
  it('advertises inline image and PDF support without claiming remote PDF support', () => {
    expect(QWEN_DOCUMENT_OCR_CAPABILITIES).toEqual({
      execution: 'cloud',
      inlineMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      remoteMimeTypes: [],
      maxInlineBytes: 8 * 1_024 * 1_024,
      maxRemoteBytes: 0,
      maxPages: 10,
      coordinateSpace: 'unavailable',
      requiresCredentials: true,
      sourceLeavesDevice: true,
    });
    expect(Object.isFrozen(QWEN_DOCUMENT_OCR_CAPABILITIES)).toBe(true);
    expect(MAX_QWEN_DOCUMENT_PAGES).toBe(10);
    expect(MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES).toBe(8 * 1_024 * 1_024);
    expect(MAX_QWEN_DOCUMENT_REMOTE_BYTES).toBe(0);
  });

  it('sends one bounded KIE request and returns typed fields with exact-quote evidence', async () => {
    const fetcher: QwenDocumentOcrFetch = vi.fn(async () => completedResponse());
    const times = [1_000, 1_037];
    const parser = provider(fetcher, { now: () => times.shift() ?? 1_037 });

    await expect(parser.parse(request)).resolves.toEqual({
      documentType: {
        value: 'asq3_report',
        evidence: [{ text: '20个月ASQ-3信息汇总', page: 1, bbox: null }],
      },
      recognizedText,
      fields: {
        questionnaireIntervalMonths: {
          value: 20,
          evidence: [{ text: '20个月', page: 1, bbox: null }],
        },
        assessmentDate: {
          value: '2026-06-08',
          evidence: [{ text: '2026年6月8日', page: 1, bbox: null }],
        },
        'domains.communication.score': {
          value: 60,
          evidence: [{ text: '60', page: 1, bbox: null }],
        },
        'domains.communication.result': {
          value: 'above_cutoff',
          evidence: [{ text: '高于界值', page: 1, bbox: null }],
        },
      },
      metadata: {
        provider: QWEN_DOCUMENT_OCR_PROVIDER_ID,
        model: QWEN_DOCUMENT_OCR_MODEL,
        version: QWEN_DOCUMENT_OCR_MODEL,
        region: 'cn-beijing',
        retention: 'provider_default',
        latencyMs: 37,
        inputUnits: 321,
        outputUnits: 123,
        correlationId: 'cor_qwen_document_1',
        upstreamRequestId: 'resp_qwen_document_1',
      },
    });

    expect(parser.endpoint).toBe(QWEN_DOCUMENT_OCR_ENDPOINT);
    expect(parser.provider).toBe(QWEN_DOCUMENT_OCR_PROVIDER_ID);
    expect(parser.approvedForSensitiveData).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const call = vi.mocked(fetcher).mock.calls[0];
    if (!call) throw new Error('Expected one Qwen document request');
    expect(call[0]).toBe(QWEN_DOCUMENT_OCR_ENDPOINT);
    expect(call[1]).toMatchObject({
      method: 'POST',
      headers: {
        accept: 'application/json',
        authorization: 'Bearer fixture-qwen-document-credential',
        'content-type': 'application/json',
      },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    const body = JSON.parse(call[1].body) as Record<string, unknown>;
    expect(body['model']).toBe(QWEN_DOCUMENT_OCR_MODEL);
    expect(body['parameters']).toMatchObject({
      max_tokens: 4_096,
      ocr_options: { task: 'key_information_extraction' },
    });
    const resultSchema = readResultSchema(body);
    expect(Object.keys(resultSchema)).toEqual([
      'document_type',
      'document_title',
      'questionnaire_interval_months',
      'assessment_date',
      'communication_score',
      'communication_result',
    ]);
    expect(
      Object.values(resultSchema).every((description) => typeof description === 'string'),
    ).toBe(true);
    expect(resultSchema['document_type']).toContain(
      `"asq3_report"（${request.documentTypes[0]?.description ?? ''}）`,
    );
    expect(resultSchema['document_type']).toContain('精确值 "unknown"');
    expect(resultSchema['document_title']).toContain('逐字提取');
    expect(resultSchema['document_title']).toContain('返回 null');
    expect(resultSchema['questionnaire_interval_months']).toContain(request.fields[0]?.description);
    expect(resultSchema['questionnaire_interval_months']).toContain('只返回数字本身');
    expect(resultSchema['questionnaire_interval_months']).toContain('只允许 12、20、24');
    expect(resultSchema['communication_score']).toContain('有效范围为 0 至 60');
    expect(resultSchema['communication_result']).toContain(request.fields[3]?.description);
    expect(resultSchema['communication_result']).toContain('不得附带分数');
    expect(resultSchema['communication_result']).toContain('返回 null');
    expect(JSON.stringify(resultSchema)).not.toContain('返回空字符串');
    expect(JSON.stringify(resultSchema)).not.toContain('"fields":[');
    expect(JSON.stringify(resultSchema)).not.toContain('_evidence');
    expect(JSON.stringify(resultSchema)).not.toContain('f000');
    expect(Object.keys(body).sort()).toEqual(['model', 'input', 'parameters'].sort());
    const serialized = call[1].body;
    expect(serialized).toContain('data:image/jpeg;base64,/9j/4A==');
    expect(serialized).toContain('questionnaire_interval_months');
    const input = readObjectProperty(body, 'input');
    const messages = input['messages'];
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          {
            image: 'data:image/jpeg;base64,/9j/4A==',
            min_pixels: 3_072,
            max_pixels: 8_388_608,
            enable_rotate: true,
          },
          {
            text: '逐字转写图片中所有可见文字，包括完整标题、字段标签、表格中的每一行和全部数字；按原件阅读顺序保留换行以及同一表格行中标签与数值的关系。只输出逐字转写文字，不要概括、改写、推断或添加解释。',
          },
        ],
      },
    ]);
    expect(serialized).toContain('完整标题');
    expect(serialized).toContain('同一表格行中标签与数值的关系');
    expect(serialized).toContain('不要概括、改写、推断或添加解释');
    expect(serialized).not.toContain('fixture-qwen-document-credential');
  });

  it('merges image transcription text, processed_text, and KIE evidence without duplicate lines', async () => {
    const contentText = [
      '语言交流能力 60 高于界值',
      '全身运动能力 50 高于界值',
      '手部精细操作 45 高于界值',
    ].join('\n');
    const processedText = contentText;

    const result = await provider(
      vi.fn(async () => completedResponse(validExtraction(), { contentText, processedText })),
    ).parse(request);

    expect(result.recognizedText).toBe(
      [...contentText.split('\n'), ...recognizedText.split('\n')].join('\n'),
    );
    expect(result.recognizedText.match(/全身运动能力/gu)).toHaveLength(1);
    expect(result.recognizedText.match(/20个月ASQ-3信息汇总/gu)).toHaveLength(1);
    expect(result.fields['domains.communication.score']).toMatchObject({ value: 60 });
  });

  it('bounds image transcription text while retaining accepted KIE scalar evidence', async () => {
    const result = await provider(
      vi.fn(async () =>
        completedResponse(validExtraction(), {
          contentText: 'x'.repeat(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS),
          processedText: 'y'.repeat(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS),
        }),
      ),
    ).parse(request);

    expect(result.recognizedText).toHaveLength(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS);
    expect(result.recognizedText.endsWith(recognizedText)).toBe(true);
  });

  it.each([
    ['too long', 'x'.repeat(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS + 1)],
    ['an object', { private: 'image transcription text' }],
  ])('rejects image content text that is %s', async (_name, contentText) => {
    const error = await provider(
      vi.fn(async () => completedResponse(validExtraction(), { contentText })),
    )
      .parse(request)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('image transcription text');
  });

  it('sends inline PDF bytes through Responses KIE with a code-owned filename', async () => {
    const fetcher: QwenDocumentOcrFetch = vi.fn(async () => completedResponsesResponse());
    const times = [2_000, 2_081];
    const parser = provider(fetcher, { now: () => times.shift() ?? 2_081 });

    await expect(parser.parse(pdfRequest)).resolves.toEqual({
      documentType: {
        value: 'asq3_report',
        evidence: [{ text: '20个月ASQ-3信息汇总', page: null, bbox: null }],
      },
      recognizedText,
      fields: {
        questionnaireIntervalMonths: {
          value: 20,
          evidence: [{ text: '20个月', page: null, bbox: null }],
        },
        assessmentDate: {
          value: '2026-06-08',
          evidence: [{ text: '2026年6月8日', page: null, bbox: null }],
        },
        'domains.communication.score': {
          value: 60,
          evidence: [{ text: '60', page: null, bbox: null }],
        },
        'domains.communication.result': {
          value: 'above_cutoff',
          evidence: [{ text: '高于界值', page: null, bbox: null }],
        },
      },
      metadata: {
        provider: QWEN_DOCUMENT_OCR_PROVIDER_ID,
        model: QWEN_DOCUMENT_OCR_MODEL,
        version: QWEN_DOCUMENT_OCR_MODEL,
        region: 'cn-beijing',
        retention: 'provider_default',
        latencyMs: 81,
        inputUnits: 654,
        outputUnits: 210,
        correlationId: 'cor_qwen_document_1',
        upstreamRequestId: 'resp_qwen_pdf_1',
      },
    });

    expect(parser.responsesEndpoint).toBe(QWEN_DOCUMENT_OCR_RESPONSES_ENDPOINT);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const call = vi.mocked(fetcher).mock.calls[0];
    if (!call) throw new Error('Expected one Qwen PDF request');
    expect(call[0]).toBe(QWEN_DOCUMENT_OCR_RESPONSES_ENDPOINT);
    expect(call[1]).toMatchObject({
      method: 'POST',
      headers: {
        accept: 'application/json',
        authorization: 'Bearer fixture-qwen-document-credential',
        'content-type': 'application/json',
      },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });

    const body = JSON.parse(call[1].body) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['input', 'model', 'ocr_options', 'store'].sort());
    expect(body['model']).toBe(QWEN_DOCUMENT_OCR_MODEL);
    expect(body['store']).toBe(false);
    expect(body['input']).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'input_file',
            file_data: `data:application/pdf;base64,${Buffer.from(pdf).toString('base64')}`,
            filename: QWEN_DOCUMENT_OCR_INLINE_PDF_FILENAME,
          },
        ],
      },
    ]);
    const ocrOptions = readObjectProperty(body, 'ocr_options');
    expect(ocrOptions['task']).toBe('key_information_extraction');
    const pdfResultSchema = readObjectProperty(
      readObjectProperty(ocrOptions, 'task_config'),
      'result_schema',
    );
    expect(Object.keys(pdfResultSchema)).toEqual([
      'document_type',
      'document_title',
      'questionnaire_interval_months',
      'assessment_date',
      'communication_score',
      'communication_result',
    ]);
    expect(
      Object.values(pdfResultSchema).every((description) => typeof description === 'string'),
    ).toBe(true);
    expect(call[1].body).not.toContain('fixture-qwen-document-credential');
    expect(call[1].body).not.toContain('private-user-filename.pdf');
  });

  it('merges bounded Responses processed_text with all accepted KIE scalar evidence', async () => {
    const processedText = [
      '20个月ASQ-3信息汇总',
      '这是 Qwen 返回的完整页面转写，但日期和分数使用了不同的版式。',
    ].join('\n');
    const result = await provider(
      vi.fn(async () => completedResponsesResponse(validExtraction(), { processedText })),
    ).parse(pdfRequest);

    expect(result.recognizedText).toBe(`${processedText}\n${recognizedText}`);
    expect(result.recognizedText).toContain('2026年6月8日');
    expect(result.recognizedText).toContain('60');
    expect(result.fields['assessmentDate']).toMatchObject({ value: '2026-06-08' });
    expect(result.fields['domains.communication.score']).toMatchObject({ value: 60 });
  });

  it.each([
    ['non-canonical type', 'ASQ-3 评测报告', '20个月ASQ-3信息汇总'],
    ['missing title', 'asq3_report', undefined],
  ] as const)(
    'preserves processed_text when KIE has a %s instead of claiming a canonical type',
    async (_name, documentType, documentTitle) => {
      const extraction: Record<string, unknown> = {
        ...validExtraction(),
        document_type: documentType,
      };
      if (documentTitle === undefined) delete extraction['document_title'];
      else extraction['document_title'] = documentTitle;
      const processedText = ['20个月ASQ-3信息汇总', '能区 得分 结果', '沟通 60 高于界值'].join(
        '\n',
      );

      const result = await provider(
        vi.fn(async () => completedResponsesResponse(extraction, { processedText })),
      ).parse(pdfRequest);

      expect(result.documentType).toEqual({ value: 'unknown', evidence: [] });
      expect(result.recognizedText.startsWith(processedText)).toBe(true);
      expect(result.fields['domains.communication.score']).toMatchObject({ value: 60 });
    },
  );

  it('keeps ordinary processed_text unknown when KIE contains no matching document data', async () => {
    const processedText = ['购物小票', '苹果 12.00', '合计 12.00'].join('\n');
    const result = await provider(
      vi.fn(async () =>
        completedResponsesResponse(
          { document_type: 'unknown', document_title: '' },
          { processedText },
        ),
      ),
    ).parse(pdfRequest);

    expect(result.documentType).toEqual({ value: 'unknown', evidence: [] });
    expect(result.recognizedText).toBe(processedText);
    expect(
      Object.values(result.fields).every(
        ({ value, evidence: fieldEvidence }) => value === null && fieldEvidence.length === 0,
      ),
    ).toBe(true);
  });

  it('caps merged processed_text while retaining every accepted KIE evidence scalar', async () => {
    const result = await provider(
      vi.fn(async () =>
        completedResponsesResponse(validExtraction(), {
          processedText: 'x'.repeat(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS),
        }),
      ),
    ).parse(pdfRequest);

    expect(result.recognizedText).toHaveLength(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS);
    expect(result.recognizedText.endsWith(recognizedText)).toBe(true);
    expect(result.documentType.value).toBe('asq3_report');
    expect(result.fields['domains.communication.result']).toMatchObject({ value: 'above_cutoff' });
  });

  it.each([
    ['too long', 'x'.repeat(MAX_QWEN_RECOGNIZED_TEXT_CHARACTERS + 1)],
    ['an object', { private: 'processed text' }],
    ['an array', ['private processed text']],
    ['a number', 20],
  ])('rejects Responses processed_text with %s content', async (_name, processedText) => {
    const error = await provider(
      vi.fn(async () => completedResponsesResponse(validExtraction(), { processedText })),
    )
      .parse(pdfRequest)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private processed text');
  });

  it('accepts the official raw HTTP envelope without status_code and reads top-level usage', async () => {
    const rawResponse = completedResponse();
    const rawEnvelope = JSON.parse(await rawResponse.clone().text()) as Record<string, unknown>;
    expect(rawEnvelope).not.toHaveProperty('status_code');
    expect(rawEnvelope['usage']).toEqual({
      input_tokens: 321,
      output_tokens: 123,
      total_tokens: 444,
    });
    const rawOutput = rawEnvelope['output'];
    if (rawOutput === null || typeof rawOutput !== 'object') {
      throw new Error('Expected an official DashScope output object');
    }
    expect(Array.isArray((rawOutput as Record<string, unknown>)['choices'])).toBe(true);

    await expect(provider(vi.fn(async () => rawResponse)).parse(request)).resolves.toMatchObject({
      metadata: { inputUnits: 321, outputUnits: 123 },
    });

    await expect(
      provider(vi.fn(async () => completedResponse(undefined, { statusCode: '200' }))).parse(
        request,
      ),
    ).resolves.toMatchObject({ metadata: { inputUnits: 321, outputUnits: 123 } });
  });

  it('derives readable, stable, and unique aliases when normalized field names collide', async () => {
    const collidingRequest: DocumentParsingRequest = {
      ...request,
      fields: [
        {
          key: 'domains.communication.score',
          description: 'First printed score',
          value: { type: 'integer', minimum: 0, maximum: 60 },
        },
        {
          key: 'communicationScore',
          description: 'Second printed score',
          value: { type: 'number', minimum: 0, maximum: 60 },
        },
      ],
    };
    const fetcher: QwenDocumentOcrFetch = async (_input, init) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      expect(Object.keys(readResultSchema(body))).toEqual([
        'document_type',
        'document_title',
        'communication_score',
        'communication_score_2',
      ]);
      return completedResponse({
        document_type: 'asq3_report',
        document_title: 'ASQ-3 Summary',
        communication_score: '45',
        communication_score_2: '42.5',
      });
    };

    await expect(provider(fetcher).parse(collidingRequest)).resolves.toMatchObject({
      fields: {
        'domains.communication.score': { value: 45 },
        communicationScore: { value: 42.5 },
      },
    });
  });

  it('uses only a validated workspace id to construct the endpoint', async () => {
    const fetcher: QwenDocumentOcrFetch = vi.fn(async (input: string) =>
      input.endsWith('/compatible-mode/v1/responses')
        ? completedResponsesResponse()
        : completedResponse(),
    );
    const parser = provider(fetcher, { workspaceId: 'ws-alpha123' });

    await parser.parse(request);
    await parser.parse(pdfRequest);

    const expected = QWEN_DOCUMENT_OCR_WORKSPACE_ENDPOINT_TEMPLATE.replace(
      '{workspaceId}',
      'ws-alpha123',
    );
    const expectedResponses = QWEN_DOCUMENT_OCR_WORKSPACE_RESPONSES_ENDPOINT_TEMPLATE.replace(
      '{workspaceId}',
      'ws-alpha123',
    );
    expect(parser.endpoint).toBe(expected);
    expect(parser.responsesEndpoint).toBe(expectedResponses);
    expect(fetcher).toHaveBeenCalledWith(expected, expect.any(Object));
    expect(fetcher).toHaveBeenCalledWith(expectedResponses, expect.any(Object));
  });

  it('requires the exact reviewed data handling configuration for family-sensitive images', async () => {
    const fetcher: QwenDocumentOcrFetch = vi.fn(async () => completedResponse());
    await expect(
      provider(fetcher).parse({ ...request, classification: 'family_sensitive' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_REGION_NOT_APPROVED', retryable: false });
    expect(fetcher).not.toHaveBeenCalled();

    const approved = provider(fetcher, { approved: true });
    await expect(
      approved.parse({ ...request, classification: 'family_sensitive' }),
    ).resolves.toMatchObject({
      metadata: { region: 'cn-beijing', retention: 'contractual' },
    });
    expect(approved.approvedForSensitiveData).toBe(true);
    expect(approved.descriptor.approvalPolicyId).toBe(LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID);
  });

  it('accepts no model, endpoint, header, malformed key, workspace, or approval overrides', () => {
    for (const invalidOptions of [
      { apiKey: ' fixture-key ' },
      { apiKey: 'key\nheader-injection' },
      { apiKey: 'fixture-key', model: 'qwen-vl-ocr-latest' },
      { apiKey: 'fixture-key', endpoint: 'https://private.invalid' },
      { apiKey: 'fixture-key', headers: { 'x-private': 'value' } },
      { apiKey: 'fixture-key', workspaceId: 'workspace.example.com' },
      {
        apiKey: 'fixture-key',
        dataHandling: {
          mode: 'family_sensitive_alpha',
          reviewedApprovalId: LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID,
          region: 'cn-mainland-endpoint',
          retention: 'none',
        },
      },
    ]) {
      expect(configurationFailure(invalidOptions)).toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
        retryable: false,
      });
    }
  });

  it('rejects unsupported, oversized, or malformed media before HTTP access', async () => {
    const fetcher: QwenDocumentOcrFetch = vi.fn(async () => completedResponse());
    const parser = provider(fetcher);

    await expect(
      parser.parse({
        ...request,
        source: {
          kind: 'inline_image',
          bytes: new Uint8Array(MAX_QWEN_DOCUMENT_INLINE_BYTES + 1),
          mimeType: 'image/jpeg',
        },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE', retryable: false });
    await expect(
      parser.parse({
        ...request,
        source: {
          kind: 'inline_image',
          bytes: new Uint8Array([0x89, 0x50]),
          mimeType: 'image/png',
        },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      parser.parse({
        ...request,
        source: {
          kind: 'inline_image',
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
          mimeType: 'application/pdf',
        },
      } as unknown as DocumentParsingRequest),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      parser.parse({
        ...pdfRequest,
        source: {
          kind: 'inline_pdf',
          bytes: new Uint8Array(MAX_QWEN_DOCUMENT_INLINE_PDF_BYTES + 1),
          mimeType: 'application/pdf',
        },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE', retryable: false });
    await expect(
      parser.parse({
        ...pdfRequest,
        source: {
          kind: 'inline_pdf',
          bytes: new TextEncoder().encode('not a PDF'),
          mimeType: 'application/pdf',
        },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      parser.parse({
        ...pdfRequest,
        source: {
          kind: 'inline_pdf',
          bytes: pdf,
          mimeType: 'application/pdf',
          filename: 'private-user-filename.pdf',
        },
      } as unknown as DocumentParsingRequest),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      parser.parse({
        ...request,
        source: {
          kind: 'remote_pdf',
          url: 'https://example.com/report.pdf',
          byteLength: 1_024,
          pageCount: 1,
          mimeType: 'application/pdf',
        },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_CAPABILITY_UNAVAILABLE', retryable: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects malformed or ambiguous code-owned extraction specs before HTTP access', async () => {
    const fetcher: QwenDocumentOcrFetch = vi.fn(async () => completedResponse());
    const parser = provider(fetcher);
    const malformedRequests: unknown[] = [
      { ...request, privateExtra: true },
      { ...request, documentTypes: [...request.documentTypes, ...request.documentTypes] },
      { ...request, documentTypes: [{ id: 'unknown', description: 'reserved' }] },
      { ...request, fields: [...request.fields, request.fields[0]] },
      {
        ...request,
        fields: [
          {
            key: 'score',
            description: 'score',
            value: { type: 'integer', minimum: 60, maximum: 0 },
          },
        ],
      },
      {
        ...request,
        fields: [
          {
            key: 'score',
            description: 'score',
            value: { type: 'integer', minimum: 0, maximum: 60, allowedValues: [20, 20] },
          },
        ],
      },
      {
        ...request,
        fields: [
          {
            key: '../score',
            description: 'score',
            value: { type: 'integer', minimum: 0, maximum: 60 },
          },
        ],
      },
    ];

    for (const malformed of malformedRequests) {
      await expect(parser.parse(malformed as DocumentParsingRequest)).rejects.toMatchObject({
        code: 'PROVIDER_INPUT_INVALID',
        retryable: false,
      });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('accepts official empty and partial KIE objects while ignoring unknown keys', async () => {
    await expect(
      provider(vi.fn(async () => completedResponse({}))).parse(request),
    ).resolves.toMatchObject({
      documentType: { value: 'unknown', evidence: [] },
      recognizedText: '',
      fields: {
        questionnaireIntervalMonths: { value: null, evidence: [] },
        assessmentDate: { value: null, evidence: [] },
        'domains.communication.score': { value: null, evidence: [] },
        'domains.communication.result': { value: null, evidence: [] },
      },
    });

    await expect(
      provider(
        vi.fn(async () =>
          completedResponse({
            document_type: 'asq3_report',
            document_title: 'ASQ-3 Summary Report',
            communication_score: 50,
            unknown_provider_metadata: { private: true },
          }),
        ),
      ).parse(request),
    ).resolves.toMatchObject({
      documentType: {
        value: 'asq3_report',
        evidence: [{ text: 'ASQ-3 Summary Report', page: 1, bbox: null }],
      },
      recognizedText: 'ASQ-3 Summary Report\n50',
      fields: {
        questionnaireIntervalMonths: { value: null, evidence: [] },
        'domains.communication.score': {
          value: 50,
          evidence: [{ text: '50', page: 1, bbox: null }],
        },
      },
    });
  });

  it('downgrades a non-canonical document type to unknown without discarding title or fields', async () => {
    await expect(
      provider(
        vi.fn(async () =>
          completedResponse({
            ...validExtraction(),
            document_type: 'ASQ-3 developmental assessment report',
          }),
        ),
      ).parse(request),
    ).resolves.toMatchObject({
      documentType: { value: 'unknown', evidence: [] },
      recognizedText,
      fields: {
        questionnaireIntervalMonths: { value: 20 },
        'domains.communication.score': { value: 60 },
      },
    });

    const noTitle = { ...validExtraction() };
    delete noTitle['document_title'];
    await expect(
      provider(vi.fn(async () => completedResponse(noTitle))).parse(request),
    ).resolves.toMatchObject({ documentType: { value: 'unknown', evidence: [] } });

    await expect(
      provider(
        vi.fn(async () => completedResponse({ ...validExtraction(), document_title: 20 })),
      ).parse(request),
    ).resolves.toMatchObject({ documentType: { value: 'unknown', evidence: [] } });
  });

  it.each([
    ['符合预期', 'on_schedule'],
    ['above cutoff', 'above_cutoff'],
    ['需要关注', 'monitoring'],
    ['monitoring', 'monitoring'],
    ['低于界值', 'below_cutoff'],
    ['below cutoff', 'below_cutoff'],
  ] as const)('normalizes the printed result zone %s to %s', async (raw, expected) => {
    await expect(
      provider(
        vi.fn(async () => completedResponse({ ...validExtraction(), communication_result: raw })),
      ).parse(request),
    ).resolves.toMatchObject({
      fields: {
        'domains.communication.result': {
          value: expected,
          evidence: [{ text: raw, page: 1, bbox: null }],
        },
      },
    });
  });

  it('degrades each missing or invalid field to null without discarding valid siblings', async () => {
    const extraction: Record<string, unknown> = {
      ...validExtraction(),
      questionnaire_interval_months: 18,
      communication_score: '60分（满分60）',
      communication_result: { private: true },
      private_extra: ['ignored'],
    };
    delete extraction['assessment_date'];

    await expect(
      provider(vi.fn(async () => completedResponse(extraction))).parse(request),
    ).resolves.toMatchObject({
      documentType: { value: 'asq3_report' },
      fields: {
        questionnaireIntervalMonths: { value: null, evidence: [] },
        assessmentDate: { value: null, evidence: [] },
        'domains.communication.score': { value: null, evidence: [] },
        'domains.communication.result': { value: null, evidence: [] },
      },
    });
  });

  it('recovers a missing score from one same-domain result scalar with one number and one zone', async () => {
    const combinedResult = '60 Above Cutoff';
    const processedText = [
      '```json',
      '{"document_type":"报告","communication_result":"60 Above Cutoff"}',
      '```',
    ].join('\n');
    const result = await provider(
      vi.fn(async () =>
        completedResponsesResponse(
          {
            ...validExtraction(),
            document_type: '报告',
            communication_score: null,
            communication_result: combinedResult,
          },
          { processedText },
        ),
      ),
    ).parse(pdfRequest);

    expect(result.documentType).toEqual({ value: 'unknown', evidence: [] });
    expect(result.fields['domains.communication.score']).toEqual({
      value: 60,
      evidence: [{ text: combinedResult, page: null, bbox: null }],
    });
    expect(result.fields['domains.communication.result']).toEqual({
      value: 'above_cutoff',
      evidence: [{ text: combinedResult, page: null, bbox: null }],
    });
    expect(result.recognizedText).toContain(processedText);
    expect(result.recognizedText).toContain(combinedResult);
  });

  it.each([
    ['no explicit result zone', '60'],
    ['no numeric token', 'Above Cutoff'],
    ['multiple numeric tokens', '60 Above Cutoff; previous score 50'],
    ['an unbounded numeric token', 'score60 Above Cutoff'],
    ['conflicting result zones', '60 Above Cutoff and Below Cutoff'],
    ['an out-of-range score', '61 Above Cutoff'],
    ['a non-scalar result', ['60 Above Cutoff']],
    ['overlong scalar evidence', `60 Above Cutoff ${'x'.repeat(1_000)}`],
  ])('does not recover a missing score from result content with %s', async (_name, rawResult) => {
    const result = await provider(
      vi.fn(async () =>
        completedResponsesResponse({
          ...validExtraction(),
          communication_score: null,
          communication_result: rawResult,
        }),
      ),
    ).parse(pdfRequest);

    expect(result.fields['domains.communication.score']).toEqual({ value: null, evidence: [] });
  });

  it('grounds PDF score zones in combined score text and an interval in the document title', async () => {
    const title = '20 MONTH ASQ-3 SYNTHETIC SUMMARY';
    const combinedScore = '60 Above Cutoff';
    await expect(
      provider(
        vi.fn(async () =>
          completedResponsesResponse({
            ...validExtraction(),
            document_title: title,
            questionnaire_interval_months: '',
            communication_score: combinedScore,
            communication_result: 'communication result shown in the ASQ-3 document',
          }),
        ),
      ).parse(pdfRequest),
    ).resolves.toMatchObject({
      documentType: {
        value: 'asq3_report',
        evidence: [{ text: title, page: null, bbox: null }],
      },
      recognizedText: [title, '2026年6月8日', combinedScore].join('\n'),
      fields: {
        questionnaireIntervalMonths: {
          value: 20,
          evidence: [{ text: title, page: null, bbox: null }],
        },
        'domains.communication.score': {
          value: 60,
          evidence: [{ text: combinedScore, page: null, bbox: null }],
        },
        'domains.communication.result': {
          value: 'above_cutoff',
          evidence: [{ text: combinedScore, page: null, bbox: null }],
        },
      },
    });
  });

  it('does not infer a result zone from ambiguous score text or an interval from ambiguous title text', async () => {
    await expect(
      provider(
        vi.fn(async () =>
          completedResponse({
            ...validExtraction(),
            document_title: '20 months / 24 months ASQ-3 synthetic summary',
            questionnaire_interval_months: '',
            communication_score: '60 Above Cutoff and Below Cutoff',
            communication_result: 'communication result shown in the ASQ-3 document',
          }),
        ),
      ).parse(request),
    ).resolves.toMatchObject({
      fields: {
        questionnaireIntervalMonths: { value: null, evidence: [] },
        'domains.communication.score': { value: 60 },
        'domains.communication.result': { value: null, evidence: [] },
      },
    });
  });

  it.each([
    ['multiple numeric tokens', '60 Above Cutoff and previous score 50'],
    ['an unbounded numeric substring', 'score60 Above Cutoff'],
  ])('does not accept %s as one numeric field', async (_name, rawScore) => {
    await expect(
      provider(
        vi.fn(async () =>
          completedResponse({
            ...validExtraction(),
            communication_score: rawScore,
            communication_result: 'communication result shown in the ASQ-3 document',
          }),
        ),
      ).parse(request),
    ).resolves.toMatchObject({
      fields: {
        'domains.communication.score': { value: null, evidence: [] },
        'domains.communication.result': { value: null, evidence: [] },
      },
    });
  });

  it.each([
    ['18 MONTH ASQ-3 SUMMARY', 'outside the allowed interval set'],
    ['ASQ-3 SUMMARY FOR AGE 20', 'without an adjacent month unit'],
  ])('does not extract a questionnaire interval %s', async (title) => {
    await expect(
      provider(
        vi.fn(async () =>
          completedResponse({
            ...validExtraction(),
            document_title: title,
            questionnaire_interval_months: '',
          }),
        ),
      ).parse(request),
    ).resolves.toMatchObject({
      fields: { questionnaireIntervalMonths: { value: null, evidence: [] } },
    });
  });

  it('rejects a non-object KIE result with a fixed redacted error', async () => {
    const error = await provider(vi.fn(async () => completedResponse(['private'])))
      .parse(request)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private');
  });

  it.each([
    ['non-JSON', new Response('{private-invalid-json', { status: 200 })],
    [
      'missing OCR result',
      completedResponse(undefined, {
        choices: [
          {
            finish_reason: 'stop',
            message: { content: [{ text: 'private' }] },
          },
        ],
      }),
    ],
    ['wrong native status', completedResponse(undefined, { statusCode: 500 })],
    ['native error code', completedResponse(undefined, { code: 'PrivateInvalidRequest' })],
    ['incomplete response', completedResponse(undefined, { finishReason: 'length' })],
    [
      'multiple OCR results',
      completedResponse(undefined, {
        choices: [
          {
            finish_reason: 'stop',
            message: { content: [{ ocr_result: { kv_result: validExtraction() } }] },
          },
          {
            finish_reason: 'stop',
            message: { content: [{ ocr_result: { kv_result: validExtraction() } }] },
          },
        ],
      }),
    ],
  ])('rejects %s envelopes without exposing the response', async (_name, response) => {
    const responseBody = await response.clone().text();
    const error = await provider(vi.fn(async () => response))
      .parse(request)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private');
    expect(String(error)).not.toContain(responseBody);
  });

  it.each([
    ['non-JSON', new Response('{private-invalid-pdf-json', { status: 200 })],
    ['failed status', completedResponsesResponse(undefined, { status: 'failed' })],
    [
      'missing OCR result',
      completedResponsesResponse(undefined, {
        output: [
          {
            type: 'message',
            status: 'completed',
            content: [{ type: 'output_text', text: 'private' }],
          },
        ],
      }),
    ],
    [
      'multiple OCR results',
      completedResponsesResponse(undefined, {
        output: [
          {
            type: 'message',
            status: 'completed',
            content: [
              { type: 'output_text', ocr_result: { kv_result: validExtraction() } },
              { type: 'output_text', ocr_result: { kv_result: validExtraction() } },
            ],
          },
        ],
      }),
    ],
  ])('rejects PDF Responses %s envelopes without exposing content', async (_name, response) => {
    const responseBody = await response.clone().text();
    const error = await provider(vi.fn(async () => response))
      .parse(pdfRequest)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private');
    expect(String(error)).not.toContain(responseBody);
  });

  it.each([
    [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [403, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [408, 'PROVIDER_TIMEOUT', true],
    [413, 'PROVIDER_PAYLOAD_TOO_LARGE', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [500, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
    [422, 'PROVIDER_UPSTREAM_REJECTED', false],
  ] as const)(
    'classifies HTTP %i for image and PDF without reading its private body',
    async (status, code, retryable) => {
      for (const candidate of [request, pdfRequest]) {
        const response = new Response('private provider body', { status });
        const error = await provider(vi.fn(async () => response))
          .parse(candidate)
          .catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code, retryable });
        expect(String(error)).not.toContain('private provider body');
      }
    },
  );

  it('sanitizes transport failures and bounds declared response sizes', async () => {
    const transportError = await provider(
      vi.fn(async () => {
        throw new Error('private signed URL and source details');
      }),
    )
      .parse(request)
      .catch((caught: unknown) => caught);
    expect(transportError).toMatchObject({
      code: 'PROVIDER_UPSTREAM_UNAVAILABLE',
      retryable: true,
    });
    expect(String(transportError)).not.toContain('private');

    const oversized = completedResponse(undefined, {
      headers: { 'content-length': String(MAX_QWEN_DOCUMENT_RESPONSE_BYTES + 1) },
    });
    await expect(provider(vi.fn(async () => oversized)).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
  });

  it('distinguishes bounded timeout from caller cancellation and signals HTTP abort', async () => {
    let timeoutSignal: AbortSignal | undefined;
    const timeoutFetcher: QwenDocumentOcrFetch = async (_input, init) => {
      timeoutSignal = init.signal;
      return await new Promise<Response>(() => undefined);
    };
    const timeoutError = await provider(timeoutFetcher)
      .parse({ ...pdfRequest, timeoutMs: 5 })
      .catch((caught: unknown) => caught);
    expect(timeoutError).toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: true });
    expect(timeoutSignal?.aborted).toBe(true);

    const caller = new AbortController();
    let callerSignal: AbortSignal | undefined;
    const cancellationFetcher: QwenDocumentOcrFetch = async (_input, init) => {
      callerSignal = init.signal;
      return await new Promise<Response>(() => undefined);
    };
    const pending = provider(cancellationFetcher).parse({ ...pdfRequest, signal: caller.signal });
    caller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'PROVIDER_ABORTED', retryable: false });
    expect(callerSignal?.aborted).toBe(true);
  });
});
