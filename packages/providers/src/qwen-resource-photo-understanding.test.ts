import { describe, expect, it, vi } from 'vitest';

import {
  LOCAL_ALPHA_QWEN_RESOURCE_PHOTO_ADMIN_APPROVAL_ID,
  MAX_RESOURCE_PHOTO_BYTES,
  MAX_RESOURCE_PHOTO_TOTAL_BYTES,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_CAPABILITIES,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_ENDPOINT,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
  QwenResourcePhotoUnderstandingProvider,
  type QwenResourcePhotoUnderstandingFetch,
  type ResourcePhotoUnderstandingRequest,
} from './index.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const toyRequest: ResourcePhotoUnderstandingRequest = {
  resourceKind: 'toy',
  photos: [
    { bytes: JPEG, mimeType: 'image/jpeg' },
    { bytes: PNG, mimeType: 'image/png' },
  ],
  locale: 'zh-CN',
  region: 'CN',
  classification: 'synthetic',
  correlationId: 'resource-photo-1',
  timeoutMs: 100,
};

function visible(sourceIndex: number, evidenceText: string) {
  return { sourceIndex, evidenceKind: 'visible_text' as const, confidence: 0.96, evidenceText };
}

function inferred(sourceIndex: number) {
  return {
    sourceIndex,
    evidenceKind: 'visual_inference' as const,
    confidence: 0.72,
    evidenceText: null,
  };
}

function toyCandidate() {
  return {
    data: {
      name: '示例磁力片套装',
      brand: '示例品牌',
      series: null,
      model: 'M100',
      barcode: '6901234567892',
      manufacturer: null,
    },
    fieldEvidence: [
      { field: 'name', evidence: [visible(0, '示例磁力片套装')] },
      { field: 'brand', evidence: [visible(0, '示例品牌')] },
      { field: 'model', evidence: [visible(1, 'M100')] },
      { field: 'barcode', evidence: [visible(1, '6901234567892')] },
    ],
  };
}

function bookCandidate() {
  return {
    data: {
      title: '示例图书',
      subtitle: null,
      authors: ['示例作者'],
      publishers: ['示例出版社'],
      isbn10: null,
      isbn13: '9780306406157',
      series: null,
      volume: null,
    },
    fieldEvidence: [
      { field: 'title', evidence: [visible(0, '示例图书')] },
      { field: 'authors', evidence: [visible(1, '示例作者 著')] },
      { field: 'publishers', evidence: [visible(1, '示例出版社')] },
      { field: 'isbn13', evidence: [visible(1, 'ISBN 978-0-306-40615-7')] },
    ],
  };
}

function response(
  value: unknown,
  options: Readonly<{
    status?: number;
    finishReason?: string;
    extra?: Readonly<Record<string, unknown>>;
  }> = {},
): Response {
  return new Response(
    JSON.stringify({
      id: 'qwen-request-1',
      model: QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
      choices: [
        {
          finish_reason: options.finishReason ?? 'stop',
          message: { role: 'assistant', content: JSON.stringify(value) },
        },
      ],
      usage: { prompt_tokens: 321, completion_tokens: 123 },
      ...options.extra,
    }),
    {
      status: options.status ?? 200,
      headers: { 'content-type': 'application/json' },
    },
  );
}

function toyOutput(candidate: unknown = toyCandidate()) {
  return {
    classification: { value: 'toy', confidence: 0.99 },
    insufficient: false,
    candidates: [candidate],
  };
}

function provider(
  fetcher: QwenResourcePhotoUnderstandingFetch,
  options: Readonly<{ workspaceId?: string; approved?: boolean; now?: () => number }> = {},
): QwenResourcePhotoUnderstandingProvider {
  return new QwenResourcePhotoUnderstandingProvider({
    apiKey: 'fixture-secret-key',
    ...(options.workspaceId === undefined ? {} : { workspaceId: options.workspaceId }),
    ...(options.approved
      ? {
          dataHandling: {
            mode: 'family_sensitive_alpha' as const,
            reviewedApprovalId: LOCAL_ALPHA_QWEN_RESOURCE_PHOTO_ADMIN_APPROVAL_ID,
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
    new QwenResourcePhotoUnderstandingProvider(
      options as ConstructorParameters<typeof QwenResourcePhotoUnderstandingProvider>[0],
    );
  } catch (error) {
    return error;
  }
  throw new Error('Expected configuration to fail');
}

describe('Qwen resource photo understanding provider', () => {
  it('advertises a fixed bounded cloud capability and fixed visual model', () => {
    expect(QWEN_RESOURCE_PHOTO_UNDERSTANDING_CAPABILITIES).toEqual({
      execution: 'cloud',
      supportedMimeTypes: ['image/jpeg', 'image/png'],
      maxImages: 3,
      maxImageBytes: 7 * 1_024 * 1_024,
      maxTotalBytes: 12 * 1_024 * 1_024,
      requiresCredentials: true,
      sourceLeavesDevice: true,
    });
    expect(Object.isFrozen(QWEN_RESOURCE_PHOTO_UNDERSTANDING_CAPABILITIES)).toBe(true);

    const adapter = provider(async () => response(toyOutput()));
    expect(adapter.descriptor).toEqual({
      capability: 'resource_photo_understanding',
      provider: 'qwen-resource-photo-understanding',
      model: 'qwen3.5-35b-a3b',
      modelVersion: 'qwen3.5-35b-a3b',
      region: 'cn-beijing',
      retention: 'provider_default',
      approvalPolicyId: 'qwen-resource-photo-synthetic-only-v1',
    });
  });

  it('sends up to three indexed inline photos and returns grounded toy candidates', async () => {
    const fetcher = vi
      .fn<QwenResourcePhotoUnderstandingFetch>()
      .mockResolvedValue(response(toyOutput(), { extra: { raw_private_reasoning: 'discard-me' } }));
    const times = [1_000, 1_037];
    const adapter = provider(fetcher, { now: () => times.shift() ?? 1_037 });

    const result = await adapter.understand(toyRequest);
    expect(result).toMatchObject({
      resourceKind: 'toy',
      classification: { value: 'toy', confidence: 0.99 },
      insufficient: false,
      candidates: [
        {
          data: {
            name: '示例磁力片套装',
            barcode: '6901234567892',
            toyTypes: [],
            playSummary: null,
            materialsSummary: null,
            advertisedAge: null,
            safetyNotice: null,
          },
          lookupQuery: {
            name: '示例磁力片套装',
            brand: '示例品牌',
            model: 'M100',
            barcode: '6901234567892',
            locale: 'zh-CN',
            region: 'CN',
          },
        },
      ],
      metadata: {
        provider: 'qwen-resource-photo-understanding',
        model: 'qwen3.5-35b-a3b',
        latencyMs: 37,
        inputUnits: 321,
        outputUnits: 123,
        correlationId: 'resource-photo-1',
        upstreamRequestId: 'qwen-request-1',
      },
    });
    expect(JSON.stringify(result)).not.toContain('discard-me');
    expect(Object.isFrozen(result.candidates)).toBe(true);

    expect(fetcher).toHaveBeenCalledOnce();
    const [endpoint, init] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe(QWEN_RESOURCE_PHOTO_UNDERSTANDING_ENDPOINT);
    expect(init.headers['authorization']).toBe('Bearer fixture-secret-key');
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(body['model']).toBe(QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL);
    expect(body['enable_thinking']).toBe(false);
    expect(body['vl_high_resolution_images']).toBe(true);
    expect(body).not.toHaveProperty('enable_search');
    const messages = body['messages'] as Array<Record<string, unknown>>;
    const content = messages[1]!['content'] as Array<Record<string, unknown>>;
    expect(content).toHaveLength(3);
    expect(content.map(({ type }) => type)).toEqual(['image_url', 'image_url', 'text']);
    expect(JSON.stringify(content)).toContain('data:image/jpeg;base64,/9j/4A==');
    expect(JSON.stringify(content)).toContain('data:image/png;base64,iVBORw0KGgo=');
    expect(JSON.stringify(content)).toContain('reliable identity anchors');
    expect(JSON.stringify(content)).toContain('Do not complete or enrich');
    expect(JSON.stringify(body)).not.toContain('resource-photo-1');
    const responseFormat = body['response_format'] as Record<string, unknown>;
    expect(responseFormat['type']).toBe('json_schema');
  });

  it('keeps book extraction independent and derives an ISBN-first catalog query', async () => {
    const fetcher = vi.fn<QwenResourcePhotoUnderstandingFetch>().mockResolvedValue(
      response({
        classification: { value: 'book', confidence: 0.98 },
        insufficient: false,
        candidates: [bookCandidate()],
      }),
    );
    const adapter = provider(fetcher, { workspaceId: 'workspace-one' });
    const result = await adapter.understand({
      ...toyRequest,
      resourceKind: 'book',
      photos: toyRequest.photos,
      correlationId: 'book-photo-1',
    });

    expect(adapter.endpoint).toBe(
      'https://workspace-one.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
    );
    expect(result).toMatchObject({
      resourceKind: 'book',
      candidates: [
        {
          data: {
            title: '示例图书',
            isbn13: '9780306406157',
            translators: [],
            illustrators: [],
            publishedDate: null,
            editionStatement: null,
            binding: null,
            pageCount: null,
            languages: [],
            subjects: [],
            audienceAge: null,
          },
          lookupQuery: {
            isbn: '9780306406157',
            title: '示例图书',
            author: '示例作者',
            publisher: '示例出版社',
            locale: 'zh-CN',
          },
        },
      ],
    });
    const body = JSON.parse(fetcher.mock.calls[0]![1].body) as Record<string, unknown>;
    const responseFormat = body['response_format'] as {
      json_schema: { schema: { properties: { candidates: unknown } }; name: string };
    };
    expect(responseFormat.json_schema.name).toBe('book_resource_photo_candidates');
    expect(JSON.stringify(responseFormat.json_schema.schema.properties.candidates)).toContain(
      'isbn13',
    );
    expect(JSON.stringify(responseFormat.json_schema.schema.properties.candidates)).not.toContain(
      'barcode',
    );
    expect(JSON.stringify(responseFormat.json_schema.schema.properties.candidates)).not.toContain(
      'binding',
    );
  });

  it('accepts one title-only cover screenshot and derives sufficiency from its candidate', async () => {
    const fetcher = vi.fn<QwenResourcePhotoUnderstandingFetch>().mockResolvedValue(
      response({
        classification: { value: 'book', confidence: 0.97 },
        // The upstream model can conservatively mark an otherwise usable title-only
        // candidate as insufficient. The adapter owns the final invariant.
        insufficient: true,
        candidates: [
          {
            data: {
              title: '小熊和最好的爸爸',
              subtitle: null,
              authors: [],
              publishers: [],
              isbn10: null,
              isbn13: null,
              series: null,
              volume: null,
            },
            fieldEvidence: [{ field: 'title', evidence: [visible(0, '小熊和最好的爸爸')] }],
          },
        ],
      }),
    );
    const adapter = provider(fetcher);

    await expect(
      adapter.understand({
        ...toyRequest,
        resourceKind: 'book',
        photos: [{ bytes: PNG, mimeType: 'image/png' }],
        correlationId: 'book-cover-screenshot-1',
      }),
    ).resolves.toMatchObject({
      resourceKind: 'book',
      classification: { value: 'book' },
      insufficient: false,
      candidates: [
        {
          data: { title: '小熊和最好的爸爸', authors: [], publishers: [] },
          lookupQuery: {
            isbn: null,
            title: '小熊和最好的爸爸',
            author: null,
            publisher: null,
            locale: 'zh-CN',
          },
        },
      ],
    });

    const body = JSON.parse(fetcher.mock.calls[0]![1].body) as Record<string, unknown>;
    expect(body['vl_high_resolution_images']).toBe(true);
    const messages = body['messages'] as Array<Record<string, unknown>>;
    const content = messages[1]!['content'] as Array<Record<string, unknown>>;
    expect(content.map(({ type }) => type)).toEqual(['image_url', 'text']);
    expect(JSON.stringify(content)).toContain(
      'single cover, cropped cover, or digital cover screenshot',
    );
    expect(JSON.stringify(content)).toContain('do not require an ISBN, author, publisher, edition');
    expect(JSON.stringify(content)).toContain(
      'Whenever you return one or more candidates, set insufficient=false.',
    );
  });

  it('creates a usable toy catalog query from a visible barcode without a name', async () => {
    const fetcher = vi.fn<QwenResourcePhotoUnderstandingFetch>().mockResolvedValue(
      response(
        toyOutput({
          data: {
            name: null,
            brand: null,
            series: null,
            model: null,
            barcode: '6901234567892',
            manufacturer: null,
          },
          fieldEvidence: [{ field: 'barcode', evidence: [visible(0, '6901234567892')] }],
        }),
      ),
    );

    await expect(provider(fetcher).understand(toyRequest)).resolves.toMatchObject({
      candidates: [
        {
          lookupQuery: {
            name: null,
            barcode: '6901234567892',
            locale: 'zh-CN',
            region: 'CN',
          },
        },
      ],
    });
  });

  it('requires explicit reviewed handling before family-sensitive photos leave the device', async () => {
    const fetcher = vi
      .fn<QwenResourcePhotoUnderstandingFetch>()
      .mockResolvedValue(response(toyOutput()));
    await expect(
      provider(fetcher).understand({ ...toyRequest, classification: 'family_sensitive' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_REGION_NOT_APPROVED', retryable: false });
    expect(fetcher).not.toHaveBeenCalled();

    const approved = provider(fetcher, { approved: true });
    await expect(
      approved.understand({ ...toyRequest, classification: 'family_sensitive' }),
    ).resolves.toMatchObject({ resourceKind: 'toy' });
    expect(approved.approvedForSensitiveData).toBe(true);
    expect(approved.descriptor.retention).toBe('contractual');
  });

  it('rejects count, per-photo size, aggregate size, and magic mismatches before fetch', async () => {
    const fetcher = vi
      .fn<QwenResourcePhotoUnderstandingFetch>()
      .mockResolvedValue(response(toyOutput()));
    const adapter = provider(fetcher);

    await expect(adapter.understand({ ...toyRequest, photos: [] })).rejects.toMatchObject({
      code: 'PROVIDER_INPUT_INVALID',
    });
    await expect(
      adapter.understand({
        ...toyRequest,
        photos: [
          { bytes: JPEG, mimeType: 'image/jpeg' },
          { bytes: JPEG, mimeType: 'image/jpeg' },
          { bytes: JPEG, mimeType: 'image/jpeg' },
          { bytes: JPEG, mimeType: 'image/jpeg' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID' });
    await expect(
      adapter.understand({
        ...toyRequest,
        photos: [{ bytes: PNG, mimeType: 'image/jpeg' }],
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID' });

    const oversized = new Uint8Array(MAX_RESOURCE_PHOTO_BYTES + 1);
    oversized.set(JPEG);
    await expect(
      adapter.understand({
        ...toyRequest,
        photos: [{ bytes: oversized, mimeType: 'image/jpeg' }],
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE' });

    const aggregatePart = new Uint8Array(Math.floor(MAX_RESOURCE_PHOTO_TOTAL_BYTES / 2) + 1);
    aggregatePart.set(JPEG);
    await expect(
      adapter.understand({
        ...toyRequest,
        photos: [
          { bytes: aggregatePart, mimeType: 'image/jpeg' },
          { bytes: aggregatePart, mimeType: 'image/jpeg' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects ungrounded, cross-kind, duplicated, and unsafe structured output', async () => {
    const missingEvidence = toyCandidate();
    missingEvidence.fieldEvidence = missingEvidence.fieldEvidence.filter(
      ({ field }) => field !== 'barcode',
    );
    const inferredBarcodeSource = toyCandidate();
    const inferredBarcode = {
      ...inferredBarcodeSource,
      fieldEvidence: inferredBarcodeSource.fieldEvidence.map((entry) =>
        entry.field === 'barcode' ? { ...entry, evidence: [inferred(1)] } : entry,
      ),
    };
    const outOfRange = toyCandidate();
    outOfRange.fieldEvidence = outOfRange.fieldEvidence.map((entry) =>
      entry.field === 'name' ? { ...entry, evidence: [visible(2, '示例磁力片套装')] } : entry,
    );
    const catalogDetailFromPhoto = {
      ...toyCandidate(),
      data: { ...toyCandidate().data, playSummary: '不应由照片阶段补全' },
    };
    const invalidNumericGtin = {
      ...toyCandidate(),
      data: { ...toyCandidate().data, barcode: '6901234567890' },
      fieldEvidence: toyCandidate().fieldEvidence.map((entry) =>
        entry.field === 'barcode' ? { ...entry, evidence: [visible(1, '6901234567890')] } : entry,
      ),
    };
    const brandOnly = {
      data: {
        name: null,
        brand: '示例品牌',
        series: null,
        model: null,
        barcode: null,
        manufacturer: null,
      },
      fieldEvidence: [{ field: 'brand', evidence: [visible(0, '示例品牌')] }],
    };
    const invalidOutputs = [
      toyOutput(missingEvidence),
      toyOutput(inferredBarcode),
      toyOutput(outOfRange),
      toyOutput(catalogDetailFromPhoto),
      toyOutput(invalidNumericGtin),
      toyOutput(brandOnly),
      { ...toyOutput(), candidates: [toyCandidate(), toyCandidate()] },
      { ...toyOutput(), classification: { value: 'book', confidence: 0.9 } },
      { ...toyOutput(), insufficient: false, candidates: [] },
    ];
    const fetcher = vi.fn<QwenResourcePhotoUnderstandingFetch>();
    for (const invalid of invalidOutputs) fetcher.mockResolvedValueOnce(response(invalid));
    const adapter = provider(fetcher);
    for (let index = 0; index < invalidOutputs.length; index += 1) {
      await expect(adapter.understand(toyRequest)).rejects.toMatchObject({
        code: 'PROVIDER_INVALID_OUTPUT',
      });
    }
  });

  it('accepts an explicit insufficient result without inventing candidates', async () => {
    const fetcher = vi.fn<QwenResourcePhotoUnderstandingFetch>().mockResolvedValue(
      response({
        classification: { value: 'unknown', confidence: 0.45 },
        insufficient: true,
        candidates: [],
      }),
    );
    await expect(provider(fetcher).understand(toyRequest)).resolves.toMatchObject({
      classification: { value: 'unknown' },
      insufficient: true,
      candidates: [],
    });
  });

  it('maps authentication, timeout, and caller cancellation without leaking credentials', async () => {
    const denied = provider(
      async () =>
        new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } }),
    );
    const deniedError = await denied.understand(toyRequest).catch((error: unknown) => error);
    expect(deniedError).toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED' });
    expect(String(deniedError)).not.toContain('fixture-secret-key');

    const hanging: QwenResourcePhotoUnderstandingFetch = async (_url, init) =>
      await new Promise<Response>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('private abort detail')), {
          once: true,
        });
      });
    const adapter = provider(hanging);
    await expect(adapter.understand({ ...toyRequest, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
      retryable: true,
    });

    const controller = new AbortController();
    const pending = adapter.understand({ ...toyRequest, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({
      code: 'PROVIDER_ABORTED',
      retryable: false,
    });
  });

  it('rejects invalid configuration, malformed envelopes, and truncated output', async () => {
    expect(configurationFailure({ apiKey: ' key-with-space' })).toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
    });
    expect(
      configurationFailure({ apiKey: 'valid-key', workspaceId: 'INVALID_WORKSPACE' }),
    ).toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID' });

    const fetcher = vi
      .fn<QwenResourcePhotoUnderstandingFetch>()
      .mockResolvedValueOnce(
        new Response('{broken', { headers: { 'content-type': 'application/json' } }),
      )
      .mockResolvedValueOnce(response(toyOutput(), { finishReason: 'length' }));
    const adapter = provider(fetcher);
    await expect(adapter.understand(toyRequest)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
    await expect(adapter.understand(toyRequest)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
  });
});
