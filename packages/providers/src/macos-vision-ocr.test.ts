import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { spawn as nodeSpawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

import {
  LOCAL_VISION_PDF_RASTER_DPI,
  MACOS_VISION_OCR_CAPABILITIES,
  MAX_LOCAL_VISION_PDF_PAGES,
  MAX_OCR_CONTENT_CHARACTERS,
  MAX_OCR_IMAGE_BYTES,
  MacOsVisionOcrProvider,
  SwiftMacOsVisionOcrClient,
  type MacOsVisionOcrClient,
  type OcrRequest,
} from './index.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

const request: OcrRequest = {
  image: JPEG,
  mimeType: 'image/jpeg',
  classification: 'family_sensitive',
  correlationId: 'cor_local_ocr_1',
  timeoutMs: 100,
};

function provider(client: MacOsVisionOcrClient): MacOsVisionOcrProvider {
  return new MacOsVisionOcrProvider({ client, now: () => 2_000 });
}

describe('macOS Vision OCR provider', () => {
  it('advertises an on-device, credential-free JPEG/PNG/PDF contract', () => {
    expect(MACOS_VISION_OCR_CAPABILITIES).toEqual({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      maxInputBytes: MAX_OCR_IMAGE_BYTES,
      maxPages: MAX_LOCAL_VISION_PDF_PAGES,
      pdfRasterDpi: LOCAL_VISION_PDF_RASTER_DPI,
      coordinateSpace: 'normalized-top-left',
      requiresCredentials: false,
      sourceLeavesDevice: false,
    });
    expect(Object.isFrozen(MACOS_VISION_OCR_CAPABILITIES)).toBe(true);
    expect(Object.isFrozen(MACOS_VISION_OCR_CAPABILITIES.supportedMimeTypes)).toBe(true);
  });

  it('maps bounded Vision observations, page locations, confidence, and local metadata', async () => {
    const client: MacOsVisionOcrClient = {
      recognizeText: vi.fn(async () => ({
        ok: true,
        revision: 3,
        observations: [
          {
            text: '沟通 45',
            confidence: 0.975,
            page: 2,
            boundingBox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
          },
        ],
      })),
    };

    await expect(provider(client).recognize(request)).resolves.toEqual({
      text: '沟通 45',
      words: [
        {
          text: '沟通 45',
          confidence: 97.5,
          page: 2,
          polygon: [
            { x: 0.1, y: 0.4 },
            { x: 0.4, y: 0.4 },
            { x: 0.4, y: 0.8 },
            { x: 0.1, y: 0.8 },
          ],
        },
      ],
      metadata: {
        provider: 'macos-vision-ocr',
        model: 'vision-recognize-text',
        version: '3',
        region: 'local-device',
        retention: 'none',
        latencyMs: 0,
        inputUnits: JPEG.byteLength,
        correlationId: 'cor_local_ocr_1',
      },
    });
    const clientRequest = vi.mocked(client.recognizeText).mock.calls[0]?.[0];
    expect(clientRequest).toMatchObject({ image: JPEG, mimeType: 'image/jpeg' });
    expect(clientRequest?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['JPEG', JPEG, 'image/jpeg'],
    ['PNG', PNG, 'image/png'],
    ['PDF', PDF, 'application/pdf'],
  ] as const)('admits valid %s magic before local execution', async (_name, image, mimeType) => {
    const client: MacOsVisionOcrClient = {
      recognizeText: vi.fn(async () => ({ ok: true, revision: 3, observations: [] })),
    };

    await expect(
      provider(client).recognize({ ...request, image, mimeType }),
    ).resolves.toMatchObject({ text: '' });
    expect(client.recognizeText).toHaveBeenCalledOnce();
  });

  it('rejects unsupported BMP, mismatched magic, and oversized input before execution', async () => {
    const client: MacOsVisionOcrClient = { recognizeText: vi.fn() };
    const local = provider(client);

    await expect(
      local.recognize({
        ...request,
        image: new Uint8Array([0x42, 0x4d]),
        mimeType: 'image/bmp',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_CAPABILITY_UNAVAILABLE', retryable: false });
    await expect(local.recognize({ ...request, image: PNG })).rejects.toMatchObject({
      code: 'PROVIDER_INPUT_INVALID',
      retryable: false,
    });
    await expect(
      local.recognize({ ...request, image: new Uint8Array(MAX_OCR_IMAGE_BYTES + 1) }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE', retryable: false });
    expect(client.recognizeText).not.toHaveBeenCalled();
  });

  it.each([
    [{ ok: false, error: 'page_limit_exceeded' }, 'PROVIDER_PAGE_LIMIT_EXCEEDED', false],
    [{ ok: false, error: 'invalid_pdf' }, 'PROVIDER_INPUT_INVALID', false],
    [{ ok: false, error: 'page_geometry_unsupported' }, 'PROVIDER_INPUT_INVALID', false],
    [{ ok: false, error: 'recognition_failed' }, 'PROVIDER_LOCAL_EXECUTION_FAILED', true],
    [
      { ok: true, revision: 3, observations: [{ private: 'source-text' }] },
      'PROVIDER_INVALID_OUTPUT',
      true,
    ],
  ] as const)(
    'classifies a bounded local result without exposing it',
    async (raw, code, retryable) => {
      const client: MacOsVisionOcrClient = { recognizeText: vi.fn(async () => raw) };
      const error = await provider(client)
        .recognize({ ...request, image: PDF, mimeType: 'application/pdf' })
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ code, retryable });
      expect(String(error)).not.toContain('source-text');
    },
  );

  it('rejects aggregate text beyond the hard limit', async () => {
    const client: MacOsVisionOcrClient = {
      recognizeText: vi.fn(async () => ({
        ok: true,
        revision: 3,
        observations: Array.from(
          { length: Math.ceil(MAX_OCR_CONTENT_CHARACTERS / 10_000) + 1 },
          (_, index) => ({
            text: `${index}`.padEnd(10_000, '字'),
            confidence: 1,
            page: 1,
            boundingBox: { x: 0, y: 0, width: 1, height: 1 },
          }),
        ),
      })),
    };

    await expect(provider(client).recognize(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
  });

  it('bounds timeout and caller cancellation while propagating one cancellation signal', async () => {
    const signals: AbortSignal[] = [];
    const client: MacOsVisionOcrClient = {
      recognizeText: ({ signal }) =>
        new Promise((_resolve, reject) => {
          signals.push(signal);
          signal.addEventListener('abort', () => reject(new Error('private OCR content')), {
            once: true,
          });
        }),
    };
    const local = provider(client);

    await expect(local.recognize({ ...request, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
      retryable: true,
    });
    const controller = new AbortController();
    const pending = local.recognize({ ...request, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'PROVIDER_ABORTED', retryable: false });
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('sanitizes unexpected local client failures', async () => {
    const client: MacOsVisionOcrClient = {
      recognizeText: vi.fn(async () => {
        throw new Error('private family content');
      }),
    };
    const error = await provider(client)
      .recognize(request)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_LOCAL_EXECUTION_FAILED', retryable: true });
    expect(String(error)).not.toContain('private family content');
  });
});

describe('Swift macOS Vision client', () => {
  it('fails closed without spawning on non-macOS runtimes', async () => {
    const spawnProcess = vi.fn();
    const client = new SwiftMacOsVisionOcrClient({
      platform: 'linux',
      spawnProcess: spawnProcess as unknown as typeof nodeSpawn,
    });

    await expect(
      client.recognizeText({
        image: PNG,
        mimeType: 'image/png',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_CAPABILITY_UNAVAILABLE', retryable: false });
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it('passes source only through stdin to the fixed Swift helper and parses bounded JSON', async () => {
    const child = fakeChild();
    const spawnProcess = vi.fn(() => child);
    const client = new SwiftMacOsVisionOcrClient({
      platform: 'darwin',
      spawnProcess: spawnProcess as unknown as typeof nodeSpawn,
    });
    const consumed: Buffer[] = [];
    child.stdin.on('data', (chunk: Buffer) => consumed.push(chunk));

    const pending = client.recognizeText({
      image: PNG,
      mimeType: 'image/png',
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledOnce());
    child.stdout.write(JSON.stringify({ ok: true, revision: 3, observations: [] }));
    child.emit('close', 0, null);

    await expect(pending).resolves.toEqual({ ok: true, revision: 3, observations: [] });
    const [command, arguments_, options] = (spawnProcess.mock.calls[0] ?? []) as unknown as [
      string,
      string[],
      object,
    ];
    expect(command).toBe('/usr/bin/xcrun');
    expect(arguments_?.slice(0, 4)).toEqual([
      'swift',
      '-module-cache-path',
      expect.any(String),
      '-e',
    ]);
    expect(arguments_).not.toContain(Buffer.from(PNG).toString('base64'));
    expect(options).toMatchObject({ shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    expect(Buffer.concat(consumed)).toEqual(Buffer.from(PNG));
  });

  it('kills the helper on cancellation and caps stdout before parsing', async () => {
    const abortedChild = fakeChild();
    const oversizedChild = fakeChild();
    const spawnProcess = vi
      .fn()
      .mockReturnValueOnce(abortedChild)
      .mockReturnValueOnce(oversizedChild);
    const client = new SwiftMacOsVisionOcrClient({
      platform: 'darwin',
      spawnProcess: spawnProcess as unknown as typeof nodeSpawn,
    });

    const controller = new AbortController();
    const aborted = client.recognizeText({
      image: PNG,
      mimeType: 'image/png',
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ code: 'PROVIDER_ABORTED' });
    expect(abortedChild.kill).toHaveBeenCalledWith('SIGKILL');

    const oversized = client.recognizeText({
      image: PNG,
      mimeType: 'image/png',
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledTimes(2));
    oversizedChild.stdout.write(Buffer.alloc(8 * 1024 * 1024 + 1));
    await expect(oversized).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
    expect(oversizedChild.kill).toHaveBeenCalledWith('SIGKILL');
  });
});

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough;
    stdout: PassThrough;
    stderr: PassThrough;
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = vi.fn(() => true);
  return child;
}
