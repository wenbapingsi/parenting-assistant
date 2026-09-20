import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { lstat, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TextDecoder } from 'node:util';
import { z } from 'zod';

import {
  MAX_OCR_CONTENT_CHARACTERS,
  MAX_OCR_IMAGE_BYTES,
  MAX_OCR_WORD_CHARACTERS,
  MAX_OCR_WORDS,
  ocrRequestSchema,
  type OcrMimeType,
  type OcrProvider,
  type OcrProviderCapabilities,
  type OcrRequest,
  type OcrResult,
} from './media.js';
import {
  ProviderOperationError,
  assertSensitiveDataApproved,
  parseProviderInput,
  runAbortable,
} from './provider-errors.js';

const LOCAL_VISION_SUPPORTED_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const MAX_LOCAL_VISION_PDF_PAGES = 20;
export const LOCAL_VISION_PDF_RASTER_DPI = 200;
const MAX_LOCAL_VISION_HELPER_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_LOCAL_VISION_HELPER_DIAGNOSTIC_BYTES = 64 * 1024;
const LOCAL_VISION_SWIFT_MODULE_CACHE = join(
  tmpdir(),
  'parenting-assistant-macos-vision-swift-modules-v1',
);

export const MACOS_VISION_OCR_CAPABILITIES: OcrProviderCapabilities = Object.freeze({
  execution: 'local',
  supportedMimeTypes: Object.freeze([...LOCAL_VISION_SUPPORTED_MIME_TYPES]),
  maxInputBytes: MAX_OCR_IMAGE_BYTES,
  maxPages: MAX_LOCAL_VISION_PDF_PAGES,
  pdfRasterDpi: LOCAL_VISION_PDF_RASTER_DPI,
  coordinateSpace: 'normalized-top-left',
  requiresCredentials: false,
  sourceLeavesDevice: false,
});

const visionBoundingBoxSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().min(0).max(1),
    height: z.number().min(0).max(1),
  })
  .strict()
  .refine((box) => box.x + box.width <= 1.000_001 && box.y + box.height <= 1.000_001);

const visionHelperResultSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      revision: z.number().int().min(1).max(1_000),
      observations: z
        .array(
          z
            .object({
              text: z.string().min(1).max(MAX_OCR_WORD_CHARACTERS),
              confidence: z.number().min(0).max(1),
              page: z.number().int().min(1).max(MAX_LOCAL_VISION_PDF_PAGES),
              boundingBox: visionBoundingBoxSchema,
            })
            .strict(),
        )
        .max(MAX_OCR_WORDS),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      error: z.enum([
        'invalid_image',
        'invalid_pdf',
        'page_limit_exceeded',
        'page_geometry_unsupported',
        'recognition_failed',
      ]),
      diagnosticCode: z.number().int().optional(),
      diagnosticDomain: z.string().max(128).optional(),
    })
    .strict(),
]);

export interface MacOsVisionOcrClient {
  readonly recognizeText: (
    request: Readonly<{
      image: Uint8Array;
      mimeType: (typeof LOCAL_VISION_SUPPORTED_MIME_TYPES)[number];
      signal: AbortSignal;
    }>,
  ) => Promise<unknown>;
}

export type SwiftMacOsVisionOcrClientOptions = Readonly<{
  platform?: NodeJS.Platform;
  spawnProcess?: typeof spawn;
}>;

/**
 * Executes Apple's on-device Vision text recognizer. Image bytes travel only through stdin to the
 * fixed, code-owned Swift helper; no temporary source file or network client is used.
 */
export class SwiftMacOsVisionOcrClient implements MacOsVisionOcrClient {
  readonly #platform: NodeJS.Platform;
  readonly #spawnProcess: typeof spawn;

  constructor(options: SwiftMacOsVisionOcrClientOptions = {}) {
    this.#platform = options.platform ?? process.platform;
    this.#spawnProcess = options.spawnProcess ?? spawn;
  }

  async recognizeText(
    request: Readonly<{
      image: Uint8Array;
      mimeType: (typeof LOCAL_VISION_SUPPORTED_MIME_TYPES)[number];
      signal: AbortSignal;
    }>,
  ): Promise<unknown> {
    if (this.#platform !== 'darwin') {
      throw capabilityUnavailable();
    }
    if (request.signal.aborted) throw operationAborted();
    await prepareSwiftModuleCache();
    if (request.signal.aborted) throw operationAborted();

    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.#spawnProcess(
        '/usr/bin/xcrun',
        [
          'swift',
          '-module-cache-path',
          LOCAL_VISION_SWIFT_MODULE_CACHE,
          '-e',
          MACOS_VISION_SWIFT_HELPER_SOURCE,
        ],
        {
          cwd: tmpdir(),
          env: {
            LANG: 'en_US.UTF-8',
            LC_ALL: 'en_US.UTF-8',
            PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
            TMPDIR: tmpdir(),
          },
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        },
      );
    } catch {
      throw capabilityUnavailable();
    }

    return executeVisionChild(child, request.image, request.signal);
  }
}

export type MacOsVisionOcrProviderOptions = Readonly<{
  client?: MacOsVisionOcrClient;
  now?: () => number;
}>;

export class MacOsVisionOcrProvider implements OcrProvider {
  readonly provider = 'macos-vision-ocr';
  readonly approvedForSensitiveData = true;
  readonly capabilities = MACOS_VISION_OCR_CAPABILITIES;
  readonly #client: MacOsVisionOcrClient;
  readonly #now: () => number;

  constructor(options: MacOsVisionOcrProviderOptions = {}) {
    this.#client = options.client ?? new SwiftMacOsVisionOcrClient();
    this.#now = options.now ?? Date.now;
  }

  async recognize(request: OcrRequest): Promise<OcrResult> {
    const parsed = parseProviderInput(ocrRequestSchema, request);
    assertSensitiveDataApproved(parsed.classification, this.approvedForSensitiveData);
    if (parsed.image.byteLength > this.capabilities.maxInputBytes) {
      throw new ProviderOperationError(
        'PROVIDER_PAYLOAD_TOO_LARGE',
        'OCR payload exceeds the provider limit',
        false,
      );
    }
    const mimeType = parsed.mimeType;
    if (!isLocalVisionMimeType(mimeType)) {
      throw new ProviderOperationError(
        'PROVIDER_CAPABILITY_UNAVAILABLE',
        'Selected OCR provider does not support this media type',
        false,
      );
    }
    assertImageMagic(parsed.image, mimeType);

    const startedAt = this.#now();
    return runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        let raw: unknown;
        try {
          raw = await this.#client.recognizeText({
            image: parsed.image,
            mimeType,
            signal,
          });
        } catch (error) {
          if (signal.aborted) throw operationAborted();
          if (error instanceof ProviderOperationError) throw error;
          throw localExecutionFailed();
        }

        const result = visionHelperResultSchema.safeParse(raw);
        if (!result.success) {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Local OCR returned an invalid response',
            true,
          );
        }
        if (!result.data.ok) throw classifyVisionFailure(result.data.error);

        const text = result.data.observations.map((observation) => observation.text).join('\n');
        if (text.length > MAX_OCR_CONTENT_CHARACTERS) {
          throw new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Local OCR returned an invalid response',
            true,
          );
        }

        return {
          text,
          words: result.data.observations.map((observation) => ({
            text: observation.text,
            confidence: observation.confidence * 100,
            polygon: normalizedTopLeftPolygon(observation.boundingBox),
            page: observation.page,
          })),
          metadata: {
            provider: this.provider,
            model: 'vision-recognize-text',
            version: String(result.data.revision),
            region: 'local-device',
            retention: 'none',
            latencyMs: Math.max(0, this.#now() - startedAt),
            inputUnits: parsed.image.byteLength,
            correlationId: parsed.correlationId,
          },
        };
      },
      parsed.signal,
    );
  }
}

async function prepareSwiftModuleCache(): Promise<void> {
  try {
    await mkdir(LOCAL_VISION_SWIFT_MODULE_CACHE, { recursive: true, mode: 0o700 });
    const details = await lstat(LOCAL_VISION_SWIFT_MODULE_CACHE);
    const currentUid = process.getuid?.();
    if (
      !details.isDirectory() ||
      details.isSymbolicLink() ||
      (details.mode & 0o077) !== 0 ||
      (currentUid !== undefined && details.uid !== currentUid)
    ) {
      throw capabilityUnavailable();
    }
  } catch (error) {
    if (error instanceof ProviderOperationError) throw error;
    throw capabilityUnavailable();
  }
}

function executeVisionChild(
  child: ChildProcessWithoutNullStreams,
  image: Uint8Array,
  signal: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const output: Buffer[] = [];
    let outputBytes = 0;
    let diagnosticBytes = 0;
    let settled = false;

    const settle = (operation: () => void): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      operation();
    };
    const fail = (error: ProviderOperationError): void => settle(() => reject(error));
    const terminate = (): void => {
      child.kill('SIGKILL');
    };
    const abort = (): void => {
      terminate();
      fail(operationAborted());
    };

    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
      return;
    }

    child.stdout.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      outputBytes += bytes.byteLength;
      if (outputBytes > MAX_LOCAL_VISION_HELPER_OUTPUT_BYTES) {
        terminate();
        fail(
          new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Local OCR returned an invalid response',
            true,
          ),
        );
        return;
      }
      output.push(bytes);
    });
    child.stderr.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      diagnosticBytes += Buffer.byteLength(chunk);
      if (diagnosticBytes > MAX_LOCAL_VISION_HELPER_DIAGNOSTIC_BYTES) {
        terminate();
        fail(localExecutionFailed());
      }
    });
    child.once('error', () => fail(capabilityUnavailable()));
    child.stdin.once('error', () => {
      if (!signal.aborted) fail(localExecutionFailed());
    });
    child.once('close', (code) => {
      if (settled) return;
      if (signal.aborted) {
        fail(operationAborted());
        return;
      }
      if (code !== 0) {
        fail(localExecutionFailed());
        return;
      }

      let decoded: string;
      try {
        decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(output));
      } catch {
        fail(
          new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Local OCR returned an invalid response',
            true,
          ),
        );
        return;
      }

      try {
        const parsed: unknown = JSON.parse(decoded);
        settle(() => resolve(parsed));
      } catch {
        fail(
          new ProviderOperationError(
            'PROVIDER_INVALID_OUTPUT',
            'Local OCR returned an invalid response',
            true,
          ),
        );
      }
    });

    child.stdin.end(Buffer.from(image));
  });
}

function isLocalVisionMimeType(
  value: OcrMimeType,
): value is (typeof LOCAL_VISION_SUPPORTED_MIME_TYPES)[number] {
  return LOCAL_VISION_SUPPORTED_MIME_TYPES.some((candidate) => candidate === value);
}

function assertImageMagic(
  image: Uint8Array,
  mimeType: (typeof LOCAL_VISION_SUPPORTED_MIME_TYPES)[number],
): void {
  const expected =
    mimeType === 'image/jpeg'
      ? [0xff, 0xd8]
      : mimeType === 'image/png'
        ? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
        : [0x25, 0x50, 0x44, 0x46, 0x2d];
  if (!expected.every((byte, index) => image[index] === byte)) {
    throw new ProviderOperationError(
      'PROVIDER_INPUT_INVALID',
      'OCR payload does not match its declared format',
      false,
    );
  }
}

function normalizedTopLeftPolygon(box: z.infer<typeof visionBoundingBoxSchema>) {
  const left = box.x;
  const right = Math.min(1, box.x + box.width);
  const top = Math.max(0, 1 - box.y - box.height);
  const bottom = Math.min(1, 1 - box.y);
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ] as const;
}

function classifyVisionFailure(
  error:
    | 'invalid_image'
    | 'invalid_pdf'
    | 'page_limit_exceeded'
    | 'page_geometry_unsupported'
    | 'recognition_failed',
): ProviderOperationError {
  if (error === 'recognition_failed') return localExecutionFailed();
  if (error === 'page_limit_exceeded') {
    return new ProviderOperationError(
      'PROVIDER_PAGE_LIMIT_EXCEEDED',
      'PDF exceeds the local OCR page limit',
      false,
    );
  }
  return new ProviderOperationError(
    'PROVIDER_INPUT_INVALID',
    'Local OCR could not decode the submitted document',
    false,
  );
}

function capabilityUnavailable(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CAPABILITY_UNAVAILABLE',
    'Local OCR is unavailable on this runtime',
    false,
  );
}

function localExecutionFailed(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_LOCAL_EXECUTION_FAILED',
    'Local OCR execution failed',
    true,
  );
}

function operationAborted(): ProviderOperationError {
  return new ProviderOperationError('PROVIDER_ABORTED', 'Provider operation was aborted', false);
}

const MACOS_VISION_SWIFT_HELPER_SOURCE = String.raw`
import Foundation
import CoreGraphics
import ImageIO
import Vision

func emit(_ value: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(value),
          let data = try? JSONSerialization.data(withJSONObject: value) else {
        FileHandle.standardOutput.write(Data("{\"ok\":false,\"error\":\"recognition_failed\"}".utf8))
        return
    }
    FileHandle.standardOutput.write(data)
}

func fail(_ code: String) -> Never {
    emit(["ok": false, "error": code])
    exit(0)
}

func failRecognition(_ error: Error) -> Never {
    let diagnostic = error as NSError
    emit([
        "ok": false,
        "error": "recognition_failed",
        "diagnosticCode": diagnostic.code,
        "diagnosticDomain": diagnostic.domain
    ])
    exit(0)
}

let input = FileHandle.standardInput.readDataToEndOfFile()
guard !input.isEmpty,
      input.count <= ${MAX_OCR_IMAGE_BYTES} else {
    fail("invalid_image")
}

func recognize(_ image: CGImage, page: Int) throws -> (Int, [[String: Any]]) {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])

    let observations = (request.results ?? []).sorted { first, second in
        let verticalDistance = abs(first.boundingBox.midY - second.boundingBox.midY)
        if verticalDistance > 0.01 {
            return first.boundingBox.midY > second.boundingBox.midY
        }
        return first.boundingBox.minX < second.boundingBox.minX
    }
    let values: [[String: Any]] = observations.prefix(${MAX_OCR_WORDS}).compactMap { observation in
        guard let candidate = observation.topCandidates(1).first,
              !candidate.string.isEmpty else {
            return nil
        }
        let box = observation.boundingBox
        let left = min(1.0, max(0.0, Double(box.minX)))
        let right = min(1.0, max(left, Double(box.maxX)))
        let bottom = min(1.0, max(0.0, Double(box.minY)))
        let top = min(1.0, max(bottom, Double(box.maxY)))
        return [
            "text": candidate.string,
            "confidence": Double(candidate.confidence),
            "page": page,
            "boundingBox": [
                "x": left,
                "y": bottom,
                "width": right - left,
                "height": top - bottom
            ]
        ]
    }
    return (request.revision, values)
}

func rasterize(_ page: CGPDFPage) -> CGImage? {
    let mediaBox = page.getBoxRect(.mediaBox)
    guard mediaBox.width.isFinite, mediaBox.height.isFinite,
          mediaBox.width > 0, mediaBox.height > 0 else {
        return nil
    }

    let scale = Double(${LOCAL_VISION_PDF_RASTER_DPI}) / 72.0
    let quarterTurns = ((page.rotationAngle % 360) + 360) % 360
    let swapsAxes = quarterTurns == 90 || quarterTurns == 270
    let widthPoints = swapsAxes ? mediaBox.height : mediaBox.width
    let heightPoints = swapsAxes ? mediaBox.width : mediaBox.height
    let width = Int(ceil(widthPoints * scale))
    let height = Int(ceil(heightPoints * scale))
    let maxDimension = 12_000
    let maxPixels = 40_000_000
    guard width > 0, height > 0,
          width <= maxDimension, height <= maxDimension,
          width <= maxPixels / height else {
        return nil
    }

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let context = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        return nil
    }
    let target = CGRect(x: 0, y: 0, width: width, height: height)
    context.setFillColor(CGColor(gray: 1, alpha: 1))
    context.fill(target)
    context.concatenate(page.getDrawingTransform(
        .mediaBox,
        rect: target,
        rotate: 0,
        preserveAspectRatio: true
    ))
    context.drawPDFPage(page)
    return context.makeImage()
}

var revision = 0
var values: [[String: Any]] = []
let isPdf = input.count >= 5 && input.prefix(5).elementsEqual([0x25, 0x50, 0x44, 0x46, 0x2D])

if isPdf {
    guard let provider = CGDataProvider(data: input as CFData),
          let document = CGPDFDocument(provider),
          document.numberOfPages > 0 else {
        fail("invalid_pdf")
    }
    guard document.numberOfPages <= ${MAX_LOCAL_VISION_PDF_PAGES} else {
        fail("page_limit_exceeded")
    }
    for pageNumber in 1...document.numberOfPages {
        guard let page = document.page(at: pageNumber),
              let image = rasterize(page) else {
            fail("page_geometry_unsupported")
        }
        do {
            let result = try recognize(image, page: pageNumber)
            revision = max(revision, result.0)
            values.append(contentsOf: result.1)
            guard values.count <= ${MAX_OCR_WORDS} else {
                fail("recognition_failed")
            }
        } catch {
            failRecognition(error)
        }
    }
} else {
    guard let source = CGImageSourceCreateWithData(input as CFData, nil),
          CGImageSourceGetCount(source) == 1,
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        fail("invalid_image")
    }
    do {
        let result = try recognize(image, page: 1)
        revision = result.0
        values = result.1
    } catch {
        failRecognition(error)
    }
}

emit(["ok": true, "revision": revision, "observations": values])
`;
