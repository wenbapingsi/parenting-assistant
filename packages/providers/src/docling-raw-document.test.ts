import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_DOCLING_SERVE_ENDPOINT,
  DOCLING_RAW_DOCUMENT_CAPABILITIES,
  DOCLING_RAW_DOCUMENT_MODEL,
  DOCLING_RAW_DOCUMENT_PROVIDER_ID,
  DoclingRawDocumentProvider,
  MAX_DOCLING_INPUT_BYTES,
  MAX_DOCLING_RESPONSE_BYTES,
  MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS,
  ProviderOperationError,
  type DoclingRawDocumentFetch,
  type RawDocumentRequest,
} from './index.js';

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const pdf = new TextEncoder().encode('%PDF-1.7\nsynthetic fixture\n%%EOF');

const request: RawDocumentRequest = {
  source: { kind: 'inline_image', bytes: jpeg, mimeType: 'image/jpeg' },
  classification: 'family_sensitive',
  correlationId: 'cor_docling_1',
  timeoutMs: 100,
};

function doclingDocument(): Readonly<Record<string, unknown>> {
  return {
    schema_name: 'DoclingDocument',
    version: '1.8.0',
    name: 'ignored-provider-name',
    origin: { filename: 'private-name.pdf', mimetype: 'application/pdf' },
    body: {
      self_ref: '#/body',
      children: [{ $ref: '#/texts/0' }, { $ref: '#/groups/0' }],
    },
    furniture: { self_ref: '#/furniture', children: [] },
    groups: [
      {
        self_ref: '#/groups/0',
        children: [{ $ref: '#/texts/1' }, { $ref: '#/tables/0' }],
      },
    ],
    texts: [
      {
        self_ref: '#/texts/0',
        label: 'title',
        orig: '20个月ASQ-3信息汇总',
        text: '20个月ASQ-3信息汇总',
        prov: [
          {
            page_no: 1,
            bbox: { l: 100, t: 50, r: 900, b: 100, coord_origin: 'TOPLEFT' },
            charspan: [0, 15],
          },
        ],
      },
      {
        self_ref: '#/texts/1',
        label: 'caption',
        text: '评分结果',
        prov: [
          {
            page_no: 1,
            bbox: { l: 100, t: 250, r: 300, b: 280, coord_origin: 'TOPLEFT' },
          },
        ],
      },
    ],
    pictures: [],
    tables: [
      {
        self_ref: '#/tables/0',
        label: 'table',
        captions: [{ $ref: '#/texts/1' }],
        prov: [
          {
            page_no: 1,
            bbox: { l: 100, t: 800, r: 900, b: 300, coord_origin: 'BOTTOMLEFT' },
          },
        ],
        data: {
          num_rows: 2,
          num_cols: 2,
          table_cells: [
            {
              bbox: { l: 100, t: 700, r: 500, b: 650, coord_origin: 'BOTTOMLEFT' },
              row_span: 1,
              col_span: 1,
              start_row_offset_idx: 0,
              end_row_offset_idx: 1,
              start_col_offset_idx: 0,
              end_col_offset_idx: 1,
              text: '能区',
              column_header: true,
              row_header: false,
              row_section: false,
              fillable: false,
            },
            {
              bbox: { l: 500, t: 700, r: 900, b: 650, coord_origin: 'BOTTOMLEFT' },
              row_span: 1,
              col_span: 1,
              start_row_offset_idx: 0,
              end_row_offset_idx: 1,
              start_col_offset_idx: 1,
              end_col_offset_idx: 2,
              text: '得分',
              column_header: true,
              row_header: false,
              row_section: false,
              fillable: false,
            },
            {
              bbox: { l: 100, t: 650, r: 500, b: 600, coord_origin: 'BOTTOMLEFT' },
              row_span: 1,
              col_span: 1,
              start_row_offset_idx: 1,
              end_row_offset_idx: 2,
              start_col_offset_idx: 0,
              end_col_offset_idx: 1,
              text: '沟通',
              column_header: false,
              row_header: true,
              row_section: false,
              fillable: false,
            },
            {
              bbox: { l: 500, t: 650, r: 900, b: 600, coord_origin: 'BOTTOMLEFT' },
              row_span: 1,
              col_span: 1,
              start_row_offset_idx: 1,
              end_row_offset_idx: 2,
              start_col_offset_idx: 1,
              end_col_offset_idx: 2,
              text: '60',
              column_header: false,
              row_header: false,
              row_section: false,
              fillable: false,
            },
          ],
          grid: [],
        },
      },
    ],
    key_value_items: [],
    form_items: [],
    pages: {
      '1': { page_no: 1, size: { width: 1000, height: 1000 }, image: null },
    },
  };
}

function hierarchicalDoclingDocument(): Readonly<Record<string, unknown>> {
  return {
    schema_name: 'DoclingDocument',
    version: '1.8.0',
    body: {
      self_ref: '#/body',
      children: [{ $ref: '#/texts/0' }],
    },
    furniture: { self_ref: '#/furniture', children: [] },
    groups: [],
    texts: [
      {
        self_ref: '#/texts/0',
        label: 'section_header',
        text: '宝宝能力评估',
        children: [{ $ref: '#/texts/2' }, { $ref: '#/texts/1' }],
        prov: [
          {
            page_no: 1,
            bbox: { l: 100, t: 100, r: 900, b: 150, coord_origin: 'TOPLEFT' },
          },
        ],
      },
      {
        self_ref: '#/texts/1',
        label: 'text',
        text: '层级中的第二项',
        prov: [
          {
            page_no: 1,
            bbox: { l: 100, t: 200, r: 900, b: 250, coord_origin: 'TOPLEFT' },
          },
        ],
      },
      {
        self_ref: '#/texts/2',
        label: 'text',
        text: '层级中的第一项',
        prov: [
          {
            page_no: 1,
            bbox: { l: 100, t: 800, r: 900, b: 850, coord_origin: 'TOPLEFT' },
          },
        ],
      },
    ],
    pictures: [],
    tables: [],
    pages: {
      '1': { page_no: 1, size: { width: 1000, height: 1000 } },
    },
  };
}

function singleResponse(
  document: unknown = doclingDocument(),
  status: 'success' | 'partial_success' | 'skipped' | 'failure' = 'success',
): Response {
  return jsonResponse(singleResponsePayload(document, status));
}

function singleResponsePayload(
  document: unknown = doclingDocument(),
  status: 'success' | 'partial_success' | 'skipped' | 'failure' = 'success',
): Readonly<Record<string, unknown>> {
  return {
    document: {
      filename: 'ignored.pdf',
      md_content: null,
      json_content: document,
    },
    status,
    processing_time: 0.05,
    timings: {},
    errors: [],
  };
}

function batchResponse(document: unknown = doclingDocument()): Response {
  return jsonResponse({
    documents: [
      {
        kind: 'ExportResult',
        content: { filename: 'ignored.pdf', json_content: document },
        status: 'success',
        errors: [],
        timings: {},
      },
    ],
  });
}

function jsonResponse(value: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(value), {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

function provider(
  fetcher: DoclingRawDocumentFetch,
  options: Readonly<{ endpoint?: string; now?: () => number }> = {},
): DoclingRawDocumentProvider {
  return new DoclingRawDocumentProvider({
    ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
    testOnlyFetch: fetcher,
    testOnlyNow: options.now ?? (() => 1_000),
  });
}

describe('Docling raw document provider', () => {
  it('advertises an on-device, credential-free document-layout contract', () => {
    expect(DOCLING_RAW_DOCUMENT_CAPABILITIES).toEqual({
      execution: 'local',
      supportedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
      maxInputBytes: MAX_DOCLING_INPUT_BYTES,
      maxPages: 100,
      coordinateSpace: 'normalized-top-left',
      requiresCredentials: false,
      sourceLeavesDevice: false,
    });
    expect(Object.isFrozen(DOCLING_RAW_DOCUMENT_CAPABILITIES)).toBe(true);
    expect(Object.isFrozen(DOCLING_RAW_DOCUMENT_CAPABILITIES.supportedMimeTypes)).toBe(true);
  });

  it('posts the fixed multipart profile and maps reading order, tables, and both bbox origins', async () => {
    let multipartKeys: string[] = [];
    let uploadedFile:
      Readonly<{ name: string; type: string; bytes: Uint8Array<ArrayBuffer> }> | undefined;
    const inspectRequest: DoclingRawDocumentFetch = async (_input, init) => {
      multipartKeys = [...init.body.keys()];
      const file = init.body.get('files');
      if (!(file instanceof File)) throw new Error('Expected multipart file');
      uploadedFile = {
        name: file.name,
        type: file.type,
        bytes: new Uint8Array(await file.arrayBuffer()),
      };
      return singleResponse();
    };
    const fetcher = vi.fn(inspectRequest);
    const times = [1_000, 1_037];
    const parser = provider(fetcher, { now: () => times.shift() ?? 1_037 });

    const result = await parser.parse(request);

    expect(parser.endpoint).toBe(DEFAULT_DOCLING_SERVE_ENDPOINT);
    expect(parser.provider).toBe(DOCLING_RAW_DOCUMENT_PROVIDER_ID);
    expect(result.metadata).toEqual({
      provider: DOCLING_RAW_DOCUMENT_PROVIDER_ID,
      model: DOCLING_RAW_DOCUMENT_MODEL,
      version: '1.8.0',
      region: 'local-device',
      retention: 'none',
      latencyMs: 37,
      inputUnits: jpeg.byteLength,
      correlationId: 'cor_docling_1',
    });
    expect(result.document).toMatchObject({
      schemaVersion: '1',
      source: { mimeType: 'image/jpeg', byteLength: jpeg.byteLength },
      text: '20个月ASQ-3信息汇总\n评分结果\n能区\t得分\n沟通\t60',
      pages: [{ number: 1, width: 1000, height: 1000, unit: 'pixel' }],
    });
    expect(result.document.elements.map(({ kind }) => kind)).toEqual(['text', 'text', 'table']);
    expect(result.document.elements[0]).toMatchObject({
      id: 'text-000001',
      role: 'title',
      confidence: null,
      locations: [{ page: 1, bbox: [0.1, 0.05, 0.9, 0.1] }],
    });
    const table = result.document.elements[2];
    expect(table).toMatchObject({
      id: 'table-000001',
      kind: 'table',
      rowCount: 2,
      columnCount: 2,
      caption: '评分结果',
      locations: [{ page: 1, bbox: [0.1, 0.2, 0.9, 0.7] }],
    });
    if (table?.kind !== 'table') throw new Error('Expected normalized table');
    expect(table.cells[3]).toMatchObject({
      id: 'cell-000001-000004',
      row: 1,
      column: 1,
      text: '60',
      confidence: null,
      locations: [{ page: 1, bbox: [0.5, 0.35, 0.9, 0.4] }],
    });
    expect(Object.isFrozen(result.document)).toBe(true);
    expect(Object.isFrozen(table.cells)).toBe(true);

    expect(fetcher).toHaveBeenCalledOnce();
    const call = vi.mocked(fetcher).mock.calls[0];
    if (call === undefined) throw new Error('Expected Docling request');
    expect(call[0]).toBe(DEFAULT_DOCLING_SERVE_ENDPOINT);
    expect(call[1]).toMatchObject({
      method: 'POST',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    expect(multipartKeys).toEqual([
      'files',
      'to_formats',
      'do_ocr',
      'force_ocr',
      'ocr_preset',
      'ocr_lang',
      'do_table_structure',
      'table_mode',
      'image_export_mode',
      'abort_on_error',
    ]);
    expect(call[1].body.get('to_formats')).toBe('json');
    expect(call[1].body.get('do_ocr')).toBe('true');
    expect(call[1].body.get('force_ocr')).toBe('false');
    expect(call[1].body.get('ocr_preset')).toBe('rapidocr');
    expect(call[1].body.get('ocr_lang')).toBe('ch');
    expect(call[1].body.get('do_table_structure')).toBe('true');
    expect(call[1].body.get('table_mode')).toBe('accurate');
    expect(call[1].body.get('image_export_mode')).toBe('placeholder');
    expect(call[1].body.get('abort_on_error')).toBe('true');
    expect(uploadedFile).toEqual({ name: 'document.jpg', type: 'image/jpeg', bytes: jpeg });
    expect(call[1].body.has('files')).toBe(false);
    expect(jpeg).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));
  });

  it('uses a bounded page range without the table model for front-matter metadata', async () => {
    let submittedBody: FormData | undefined;
    const inspectRequest: DoclingRawDocumentFetch = async (_input, init) => {
      submittedBody = init.body;
      return singleResponse();
    };
    const fetcher = vi.fn(inspectRequest);

    await provider(fetcher).parse({
      ...request,
      source: { kind: 'inline_pdf', bytes: pdf, mimeType: 'application/pdf' },
      processing: {
        pageRange: [1, 4],
        tableStructure: 'disabled',
      },
    });

    if (submittedBody === undefined) throw new Error('Expected Docling request body');
    expect(submittedBody.getAll('page_range')).toEqual(['1', '4']);
    expect(submittedBody.get('do_table_structure')).toBe('false');
    expect(submittedBody.get('table_mode')).toBe('fast');
    expect(submittedBody.has('files')).toBe(false);
  });

  it('accepts the documented batch documents/content wrapper without broad shape guessing', async () => {
    const result = await provider(vi.fn(async () => batchResponse())).parse({
      ...request,
      source: { kind: 'inline_pdf', bytes: pdf, mimeType: 'application/pdf' },
    });

    expect(result.document.pages[0]).toMatchObject({ unit: 'point' });
    expect(result.document.source).toEqual({
      mimeType: 'application/pdf',
      byteLength: pdf.byteLength,
    });
  });

  it('uses text-node children as canonical reading order before source-array or coordinate order', async () => {
    const result = await provider(
      vi.fn(async () => singleResponse(hierarchicalDoclingDocument())),
    ).parse(request);

    expect(result.document.elements.map(({ id }) => id)).toEqual([
      'text-000001',
      'text-000003',
      'text-000002',
    ]);
    expect(result.document.text).toBe('宝宝能力评估\n层级中的第一项\n层级中的第二项');
  });

  it('rejects every non-success result, missing content, and malformed canonical output', async () => {
    for (const status of ['partial_success', 'skipped', 'failure'] as const) {
      const fetcher = vi.fn(async () => singleResponse(doclingDocument(), status));
      await expect(provider(fetcher).parse(request)).rejects.toMatchObject({
        code: 'PROVIDER_INVALID_OUTPUT',
        retryable: true,
      });
      expect(fetcher).toHaveBeenCalledOnce();
    }

    const missingContent = vi.fn(async () => singleResponse(null));
    await expect(provider(missingContent).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(missingContent).toHaveBeenCalledOnce();

    const ambiguous = {
      document: { json_content: doclingDocument() },
      documents: [
        {
          kind: 'ExportResult',
          content: { json_content: doclingDocument() },
          status: 'success',
        },
      ],
      status: 'success',
    };
    await expect(
      provider(vi.fn(async () => jsonResponse(ambiguous))).parse(request),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });

    const malformed = structuredClone(doclingDocument());
    const pages = malformed['pages'] as Record<string, Record<string, unknown>>;
    const page = pages['1'];
    if (page === undefined) throw new Error('Expected page fixture');
    page['size'] = { width: 0, height: 1000 };
    await expect(
      provider(vi.fn(async () => singleResponse(malformed))).parse(request),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });

    const unknownReference = structuredClone(doclingDocument());
    const body = unknownReference['body'] as Record<string, unknown>;
    body['children'] = [{ $ref: '#/key_value_items/999' }];
    await expect(
      provider(vi.fn(async () => singleResponse(unknownReference))).parse(request),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });

    const excessiveText = structuredClone(doclingDocument());
    const texts = excessiveText['texts'] as Record<string, unknown>[];
    const firstText = texts[0];
    if (firstText === undefined) throw new Error('Expected text fixture');
    firstText['text'] = 'x'.repeat(MAX_RAW_DOCUMENT_ELEMENT_TEXT_CHARACTERS + 1);
    const excessiveOutput = vi.fn(async () => singleResponse(excessiveText));
    await expect(provider(excessiveOutput).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(excessiveOutput).toHaveBeenCalledOnce();
  });

  it('accepts only the fixed Docling route on numeric loopback addresses', () => {
    expect(
      new DoclingRawDocumentProvider({ endpoint: 'http://127.0.0.1:9000/v1/convert/file' })
        .endpoint,
    ).toBe('http://127.0.0.1:9000/v1/convert/file');
    expect(
      new DoclingRawDocumentProvider({ endpoint: 'http://[::1]:9000/v1/convert/file' }).endpoint,
    ).toBe('http://[::1]:9000/v1/convert/file');

    for (const endpoint of [
      'https://docling.example/v1/convert/file',
      'http://localhost:5001/v1/convert/file',
      'http://127.0.0.1:5001/v1/convert/file?target=other',
      'http://127.0.0.1:5001/v1/status',
    ]) {
      const error = captureError(() => new DoclingRawDocumentProvider({ endpoint }));
      expect(error).toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
        retryable: false,
      });
    }
  });

  it('rejects mismatched magic and oversized input before contacting the sidecar', async () => {
    const fetcher: DoclingRawDocumentFetch = vi.fn();
    const parser = provider(fetcher);

    await expect(
      parser.parse({
        ...request,
        source: { kind: 'inline_image', bytes: pdf, mimeType: 'image/jpeg' },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      parser.parse({
        ...request,
        source: {
          kind: 'inline_image',
          bytes: new Uint8Array(MAX_DOCLING_INPUT_BYTES + 1),
          mimeType: 'image/jpeg',
        },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE', retryable: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('bounds response bytes, timeout, and caller cancellation', async () => {
    const declaredBodyCancel = vi.fn();
    const tooLarge = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{}'));
        },
        cancel: declaredBodyCancel,
      }),
      {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'content-length': String(MAX_DOCLING_RESPONSE_BYTES + 1),
        },
      },
    );
    const declaredOversize = vi.fn(async () => tooLarge);
    await expect(provider(declaredOversize).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(declaredOversize).toHaveBeenCalledOnce();
    expect(declaredBodyCancel).toHaveBeenCalledOnce();

    const streamedBodyCancel = vi.fn();
    const streamedTooLarge = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(MAX_DOCLING_RESPONSE_BYTES + 1));
        },
        cancel: streamedBodyCancel,
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
    const streamedOversize = vi.fn(async () => streamedTooLarge);
    await expect(provider(streamedOversize).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(streamedOversize).toHaveBeenCalledOnce();
    expect(streamedBodyCancel).toHaveBeenCalledOnce();

    const stalledBodyCancel = vi.fn();
    const stalledBody = new Response(
      new ReadableStream<Uint8Array>({ cancel: stalledBodyCancel }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
    const stalledBodyFetch = vi.fn(async () => stalledBody);
    await expect(
      provider(stalledBodyFetch).parse({ ...request, timeoutMs: 5 }),
    ).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: true });
    expect(stalledBodyFetch).toHaveBeenCalledOnce();
    expect(stalledBodyCancel).toHaveBeenCalledOnce();

    const signals: AbortSignal[] = [];
    const requestBodies: FormData[] = [];
    const hang: DoclingRawDocumentFetch = async (_input, init) =>
      await new Promise<Response>((_resolve, reject) => {
        signals.push(init.signal);
        requestBodies.push(init.body);
        init.signal.addEventListener('abort', () => reject(new Error('private source text')), {
          once: true,
        });
      });
    const hanging = vi.fn(hang);
    await expect(provider(hanging).parse({ ...request, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
      retryable: true,
    });

    const controller = new AbortController();
    const pending = provider(hanging).parse({ ...request, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'PROVIDER_ABORTED', retryable: false });
    expect(hanging).toHaveBeenCalledTimes(2);
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(requestBodies.every((body) => !body.has('files'))).toBe(true);
  });

  it('rejects unexpected media types and malformed JSON with bounded response cleanup', async () => {
    const nonJsonBodyCancel = vi.fn();
    const nonJson = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('private document output'));
            },
            cancel: nonJsonBodyCancel,
          }),
          {
            status: 200,
            headers: { 'content-type': 'text/plain' },
          },
        ),
    );
    await expect(provider(nonJson).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(nonJson).toHaveBeenCalledOnce();
    expect(nonJsonBodyCancel).toHaveBeenCalledOnce();

    const jsonLike = vi.fn(
      async () =>
        new Response(JSON.stringify({ document: doclingDocument(), status: 'success' }), {
          status: 200,
          headers: { 'content-type': 'application/jsonp' },
        }),
    );
    await expect(provider(jsonLike).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(jsonLike).toHaveBeenCalledOnce();

    const malformed = vi.fn(
      async () =>
        new Response('{"document":', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await expect(provider(malformed).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(malformed).toHaveBeenCalledOnce();

    const invalidUtf8 = vi.fn(
      async () =>
        new Response(new Uint8Array([0xff]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await expect(provider(invalidUtf8).parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(invalidUtf8).toHaveBeenCalledOnce();

    const charsetJson = vi.fn(async () =>
      jsonResponse(singleResponsePayload(), {
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }),
    );
    await expect(provider(charsetJson).parse(request)).resolves.toMatchObject({
      document: { schemaVersion: '1' },
    });
    expect(charsetJson).toHaveBeenCalledOnce();
  });

  it('makes one injected attempt with no retry, repair, or secondary provider', async () => {
    let attempts = 0;
    let submittedBody: FormData | undefined;
    const responseBodyCancel = vi.fn();
    const failOnce: DoclingRawDocumentFetch = async (_input, init) => {
      attempts += 1;
      submittedBody = init.body;
      if (attempts > 1) return singleResponse();
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('private sidecar failure'));
          },
          cancel: responseBodyCancel,
        }),
        { status: 503 },
      );
    };
    const injected = vi.fn(failOnce);
    const secondaryProvider = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => singleResponse());

    try {
      await expect(provider(injected).parse(request)).rejects.toMatchObject({
        code: 'PROVIDER_LOCAL_EXECUTION_FAILED',
        retryable: true,
      });
      expect(injected).toHaveBeenCalledOnce();
      expect(secondaryProvider).not.toHaveBeenCalled();
      expect(responseBodyCancel).toHaveBeenCalledOnce();
      expect(submittedBody?.has('files')).toBe(false);
    } finally {
      secondaryProvider.mockRestore();
    }
  });

  it('sanitizes sidecar failures and maps fixed HTTP categories', async () => {
    const unavailable = vi.fn(async () => {
      throw new Error('private family document contents');
    });
    const error = await provider(unavailable)
      .parse(request)
      .catch((caught: unknown) => caught);
    expect(unavailable).toHaveBeenCalledOnce();
    expect(error).toBeInstanceOf(ProviderOperationError);
    expect(error).toMatchObject({ code: 'PROVIDER_LOCAL_EXECUTION_FAILED', retryable: true });
    expect(String(error)).not.toContain('private family document contents');

    for (const [status, code, retryable] of [
      [413, 'PROVIDER_PAYLOAD_TOO_LARGE', false],
      [422, 'PROVIDER_INPUT_INVALID', false],
      [429, 'PROVIDER_RATE_LIMITED', true],
      [503, 'PROVIDER_LOCAL_EXECUTION_FAILED', true],
    ] as const) {
      const statusFailure = vi.fn(
        async () => new Response('private upstream diagnostic', { status }),
      );
      const statusError = await provider(statusFailure)
        .parse(request)
        .catch((caught: unknown) => caught);
      expect(statusFailure).toHaveBeenCalledOnce();
      expect(statusError).toMatchObject({ code, retryable });
      expect(String(statusError)).not.toContain('private upstream diagnostic');
    }
  });
});

function captureError(operation: () => unknown): unknown {
  try {
    operation();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to fail');
}
