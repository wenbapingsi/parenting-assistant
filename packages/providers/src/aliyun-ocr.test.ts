import { describe, expect, it, vi } from 'vitest';

import {
  ALIYUN_OCR_CAPABILITIES,
  AliyunOcrProvider,
  AliyunOcrSdkClient,
  DEFAULT_ALIYUN_OCR_ENDPOINT,
  MAX_OCR_CONTENT_CHARACTERS,
  MAX_OCR_COORDINATE_MAGNITUDE,
  MAX_OCR_DATA_CHARACTERS,
  MAX_OCR_IMAGE_BYTES,
  MAX_OCR_POLYGON_POINTS,
  MAX_OCR_WORD_CHARACTERS,
  MAX_OCR_WORDS,
  type AliyunOcrClient,
  type OcrRequest,
} from './index.js';

const ocrRequest: OcrRequest = {
  image: new Uint8Array([0xff, 0xd8, 0xff]),
  mimeType: 'image/jpeg',
  classification: 'synthetic',
  correlationId: 'cor_ocr_1',
  timeoutMs: 100,
};

function ocrProvider(client: AliyunOcrClient, approvedForSensitiveData = true): AliyunOcrProvider {
  return new AliyunOcrProvider({
    retention: 'zero-retention-contract',
    approvedForSensitiveData,
    client,
    now: () => 2_000,
  });
}

describe('Aliyun OCR provider', () => {
  it('advertises a credentialed, cloud, single-image boundary without PDF support', () => {
    expect(ALIYUN_OCR_CAPABILITIES).toEqual({
      execution: 'cloud',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'image/bmp'],
      maxInputBytes: MAX_OCR_IMAGE_BYTES,
      maxPages: 1,
      coordinateSpace: 'pixel-top-left',
      requiresCredentials: true,
      sourceLeavesDevice: true,
    });
  });

  it('parses content, word coordinates, probability, and request metadata', async () => {
    const client: AliyunOcrClient = {
      recognizeGeneral: vi.fn(async () => ({
        statusCode: 200,
        body: {
          code: '200',
          requestId: 'ocr-request-1',
          data: JSON.stringify({
            content: '体温 37.2℃',
            prism_wordsInfo: [
              {
                word: '体温',
                prob: 99.5,
                pos: [
                  { x: 10, y: 20 },
                  { x: 30, y: 20 },
                  { x: 30, y: 40 },
                  { x: 10, y: 40 },
                ],
              },
            ],
          }),
        },
      })),
    };

    await expect(ocrProvider(client).recognize(ocrRequest)).resolves.toEqual({
      text: '体温 37.2℃',
      words: [
        {
          text: '体温',
          confidence: 99.5,
          polygon: [
            { x: 10, y: 20 },
            { x: 30, y: 20 },
            { x: 30, y: 40 },
            { x: 10, y: 40 },
          ],
        },
      ],
      metadata: {
        provider: 'aliyun-ocr',
        model: 'recognize-general',
        version: '2021-07-07',
        region: 'cn-hangzhou',
        retention: 'zero-retention-contract',
        latencyMs: 0,
        inputUnits: 3,
        correlationId: 'cor_ocr_1',
        upstreamRequestId: 'ocr-request-1',
      },
    });
    expect(client.recognizeGeneral).toHaveBeenCalledWith(
      expect.objectContaining({ image: ocrRequest.image, timeoutMs: 100 }),
    );
  });

  it('fails closed before SDK access when sensitive use is unapproved', async () => {
    const client: AliyunOcrClient = { recognizeGeneral: vi.fn() };

    await expect(
      ocrProvider(client, false).recognize({
        ...ocrRequest,
        classification: 'family_sensitive',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_REGION_NOT_APPROVED', retryable: false });
    expect(client.recognizeGeneral).not.toHaveBeenCalled();
  });

  it('rejects oversized and malformed image requests before SDK access', async () => {
    const client: AliyunOcrClient = { recognizeGeneral: vi.fn() };
    const provider = ocrProvider(client);

    await expect(
      provider.recognize({
        ...ocrRequest,
        image: new Uint8Array(MAX_OCR_IMAGE_BYTES + 1),
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE', retryable: false });
    await expect(
      provider.recognize({
        ...ocrRequest,
        mimeType: 'image/gif',
      } as unknown as OcrRequest),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    expect(client.recognizeGeneral).not.toHaveBeenCalled();
  });

  it('validates JPEG, PNG, and BMP magic bytes before SDK access', async () => {
    const client: AliyunOcrClient = {
      recognizeGeneral: vi.fn(async () => ({
        statusCode: 200,
        body: { code: '200', data: JSON.stringify({ content: 'ok' }) },
      })),
    };
    const provider = ocrProvider(client);

    await expect(
      provider.recognize({ ...ocrRequest, image: new Uint8Array([0x89, 0x50]) }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      provider.recognize({
        ...ocrRequest,
        image: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        mimeType: 'image/png',
      }),
    ).resolves.toMatchObject({ text: 'ok' });
    await expect(
      provider.recognize({
        ...ocrRequest,
        image: new Uint8Array([0x42, 0x4d]),
        mimeType: 'image/bmp',
      }),
    ).resolves.toMatchObject({ text: 'ok' });
    expect(client.recognizeGeneral).toHaveBeenCalledTimes(2);
  });

  it('rejects PDF locally without disclosing bytes to Aliyun', async () => {
    const client: AliyunOcrClient = { recognizeGeneral: vi.fn() };

    await expect(
      ocrProvider(client).recognize({
        ...ocrRequest,
        image: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        mimeType: 'application/pdf',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_CAPABILITY_UNAVAILABLE', retryable: false });
    expect(client.recognizeGeneral).not.toHaveBeenCalled();
  });

  it('bounds timed-out SDK-facing operations and signals cancellation', async () => {
    let observedSignal: AbortSignal | undefined;
    const client: AliyunOcrClient = {
      recognizeGeneral: async ({ signal }) =>
        new Promise((_resolve, reject) => {
          observedSignal = signal;
          signal.addEventListener('abort', () => reject(new Error('private OCR content')), {
            once: true,
          });
        }),
    };

    const error = await ocrProvider(client)
      .recognize({ ...ocrRequest, timeoutMs: 5 })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: true });
    expect(String(error)).not.toContain('private OCR content');
    expect(observedSignal?.aborted).toBe(true);
  });

  it('rejects malformed OCR data without exposing the upstream body', async () => {
    const client: AliyunOcrClient = {
      recognizeGeneral: vi.fn(async () => ({
        statusCode: 200,
        body: { code: '200', data: '{private-invalid-json' },
      })),
    };

    const error = await ocrProvider(client)
      .recognize(ocrRequest)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private-invalid-json');
  });

  it('classifies upstream throttling as retryable and sanitizes errors', async () => {
    const client: AliyunOcrClient = {
      recognizeGeneral: vi.fn(async () => {
        throw Object.assign(new Error('private OCR source text'), {
          statusCode: 429,
          code: 'Throttling.User',
        });
      }),
    };

    const error = await ocrProvider(client)
      .recognize(ocrRequest)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_RATE_LIMITED', retryable: true });
    expect(String(error)).not.toContain('private OCR source text');
  });

  it('classifies credential and signature failures as permanent and sanitized', async () => {
    const client: AliyunOcrClient = {
      recognizeGeneral: vi.fn(async () => {
        throw Object.assign(new Error('private credential material'), {
          statusCode: 403,
          code: 'SignatureDoesNotMatch',
        });
      }),
    };

    const error = await ocrProvider(client)
      .recognize(ocrRequest)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_AUTHENTICATION_FAILED', retryable: false });
    expect(String(error)).not.toContain('private credential material');
  });

  it('rejects oversized raw OCR Data without echoing it', async () => {
    const privateData = `private-${'x'.repeat(MAX_OCR_DATA_CHARACTERS)}`;
    const client: AliyunOcrClient = {
      recognizeGeneral: vi.fn(async () => ({
        statusCode: 200,
        body: { code: '200', data: privateData },
      })),
    };

    const error = await ocrProvider(client)
      .recognize(ocrRequest)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private-');
  });

  it.each([
    {
      name: 'content',
      data: { content: `private-${'字'.repeat(MAX_OCR_CONTENT_CHARACTERS)}` },
    },
    {
      name: 'word text',
      data: {
        content: 'private-content',
        prism_wordsInfo: [
          { word: `private-${'字'.repeat(MAX_OCR_WORD_CHARACTERS)}`, pos: [{ x: 1, y: 1 }] },
        ],
      },
    },
    {
      name: 'word count',
      data: {
        content: 'private-content',
        prism_wordsInfo: Array.from({ length: MAX_OCR_WORDS + 1 }, () => ({ word: 'x' })),
      },
    },
    {
      name: 'polygon coordinates',
      data: {
        content: 'private-content',
        prism_wordsInfo: [
          {
            word: 'private-word',
            pos: Array.from({ length: MAX_OCR_POLYGON_POINTS + 1 }, (_, index) => ({
              x: index,
              y: index,
            })),
          },
        ],
      },
    },
    {
      name: 'coordinate magnitude',
      data: {
        content: 'private-content',
        prism_wordsInfo: [
          {
            word: 'private-word',
            pos: [{ x: MAX_OCR_COORDINATE_MAGNITUDE + 1, y: 0 }],
          },
        ],
      },
    },
  ])('rejects OCR $name beyond its hard limit without echoing content', async ({ data }) => {
    const client: AliyunOcrClient = {
      recognizeGeneral: vi.fn(async () => ({
        statusCode: 200,
        body: { code: '200', data: JSON.stringify(data) },
      })),
    };

    const error = await ocrProvider(client)
      .recognize(ocrRequest)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private-');
  });

  it('defaults to the public Hangzhou endpoint and permits the declared VPC endpoint', () => {
    const publicClient = new AliyunOcrSdkClient({
      accessKeyId: 'fixture-access-key',
      accessKeySecret: 'fixture-access-secret',
    });
    const vpcClient = new AliyunOcrSdkClient({
      accessKeyId: 'fixture-access-key',
      accessKeySecret: 'fixture-access-secret',
      endpoint: 'ocr-api-vpc.cn-hangzhou.aliyuncs.com',
    });

    expect(publicClient.endpoint).toBe(DEFAULT_ALIYUN_OCR_ENDPOINT);
    expect(vpcClient.endpoint).toBe('ocr-api-vpc.cn-hangzhou.aliyuncs.com');
  });

  it('rejects arbitrary or non-HTTPS-derived OCR endpoint values', () => {
    let error: unknown;
    try {
      new AliyunOcrSdkClient({
        accessKeyId: 'fixture-access-key',
        accessKeySecret: 'fixture-access-secret',
        endpoint: 'https://attacker.invalid',
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID', retryable: false });
  });
});
