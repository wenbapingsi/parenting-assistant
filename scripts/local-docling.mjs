import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { deflateSync } from 'node:zlib';

const DOCLING_SERVE_ENDPOINT = 'http://127.0.0.1:5002/v1/convert/file';
const DOCLING_READY_ENDPOINT = new URL('/ready', DOCLING_SERVE_ENDPOINT).toString();
const MAX_DOCLING_INPUT_BYTES = 20 * 1_024 * 1_024;
const DOCLING_DOCTOR_TIMEOUT_MS = 5_000;
const DOCLING_CANARY_TIMEOUT_MS = 120_000;
const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const DOCLING_COMPOSE_FILE = resolve(
  REPOSITORY_ROOT,
  'infra/compose/docker-compose.local-docling.yml',
);
const DOCLING_COMPOSE_PROJECT = 'parenting-assistant-local-docling-v1';
const DOCLING_START_WAIT_SECONDS = '600';

const CANARY_FONT = Object.freeze({
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
});

export class LocalDoclingCommandError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LocalDoclingCommandError';
    this.code = code;
  }
}

/**
 * Operates only the fixed loopback Docling sidecar. `inspect` intentionally emits
 * content-free counts rather than recognized text or table values. `up` runs the
 * in-memory synthetic PNG canary before reporting that the sidecar is ready.
 */
export async function runLocalDoclingCommand(
  command,
  arguments_ = [],
  dependencies = defaultDependencies(),
  output = process.stdout,
) {
  if (command === 'up') {
    if (arguments_.length !== 0) invalidUsage();
    await runCompose(
      dependencies.runCompose,
      ['up', '--detach', '--wait', '--wait-timeout', DOCLING_START_WAIT_SECONDS, 'docling'],
      'LOCAL_DOCLING_START_FAILED',
      'Docling Serve 启动失败；请确认 Docker Desktop 已启动且镜像可下载。',
    );
    await checkReady(dependencies.fetch);
    const result = await runSyntheticCanary(dependencies.createProvider);
    output.write(
      `${JSON.stringify({ ...result, sidecar: 'started', endpoint: '127.0.0.1:5002' }, null, 2)}\n`,
    );
    return 0;
  }
  if (command === 'down') {
    if (arguments_.length !== 0) invalidUsage();
    await runCompose(
      dependencies.runCompose,
      ['down', '--remove-orphans'],
      'LOCAL_DOCLING_STOP_FAILED',
      'Docling Serve 停止失败；请确认 Docker Desktop 可用。',
    );
    output.write('Docling Serve 本地 sidecar 已停止；未删除任何宿主机文件。\n');
    return 0;
  }
  if (command === 'doctor') {
    if (arguments_.length !== 0) invalidUsage();
    await checkReady(dependencies.fetch);
    output.write('Docling Serve 已就绪：固定本地地址 127.0.0.1:5002。\n');
    return 0;
  }
  if (command === 'canary') {
    if (arguments_.length !== 0) invalidUsage();
    await checkReady(dependencies.fetch);
    const result = await runSyntheticCanary(dependencies.createProvider);
    output.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  if (command !== 'inspect' || arguments_.length !== 1) invalidUsage();

  const sourcePath = arguments_[0];
  if (typeof sourcePath !== 'string' || sourcePath.length === 0 || sourcePath.includes('\0')) {
    invalidUsage();
  }
  const mimeType = mimeTypeForPath(sourcePath);
  let bytes;
  try {
    const sourceStat = await dependencies.stat(sourcePath);
    if (!sourceStat.isFile() || sourceStat.size < 1 || sourceStat.size > MAX_DOCLING_INPUT_BYTES) {
      throw new TypeError('Source is outside the accepted bounds');
    }
    bytes = new Uint8Array(await dependencies.readFile(sourcePath));
    if (bytes.byteLength !== sourceStat.size) throw new TypeError('Source changed while reading');
  } catch {
    throw new LocalDoclingCommandError(
      'LOCAL_DOCLING_SOURCE_INVALID',
      `文件必须是 ${MAX_DOCLING_INPUT_BYTES / 1_024 / 1_024}MB 以内的 PDF、JPG 或 PNG。`,
    );
  }

  try {
    const provider = await dependencies.createProvider();
    const result = await provider.parse({
      source: {
        kind: mimeType === 'application/pdf' ? 'inline_pdf' : 'inline_image',
        bytes,
        mimeType,
      },
      classification: 'family_sensitive',
      correlationId: 'local-docling-supervised-inspect',
      timeoutMs: DOCLING_CANARY_TIMEOUT_MS,
    });
    const summary = summarize(result);
    output.write(`${JSON.stringify(summary, null, 2)}\n`);
    return 0;
  } catch {
    throw new LocalDoclingCommandError(
      'LOCAL_DOCLING_CONVERSION_FAILED',
      'Docling 本地解析失败；请先运行 alpha:docling:doctor，并检查 sidecar 日志。',
    );
  } finally {
    bytes.fill(0);
  }
}

function defaultDependencies() {
  return Object.freeze({
    fetch: globalThis.fetch,
    readFile,
    stat,
    createProvider: async () => {
      const { DoclingRawDocumentProvider } = await import('@parenting-assistant/providers');
      return new DoclingRawDocumentProvider();
    },
    runCompose: runDoclingCompose,
  });
}

async function runCompose(runCompose_, arguments_, code, message) {
  try {
    await runCompose_(arguments_);
  } catch {
    throw new LocalDoclingCommandError(code, message);
  }
}

async function runDoclingCompose(arguments_) {
  await runProcess('docker', [
    'compose',
    '--project-name',
    DOCLING_COMPOSE_PROJECT,
    '--file',
    DOCLING_COMPOSE_FILE,
    ...arguments_,
  ]);
}

async function runProcess(command, arguments_) {
  await new Promise((resolve_, reject) => {
    const child = spawn(command, arguments_, {
      cwd: REPOSITORY_ROOT,
      env: process.env,
      shell: false,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0 && signal === null) resolve_();
      else reject(new Error('Local Docling process failed'));
    });
  });
}

async function checkReady(fetch_) {
  const controller = new globalThis.AbortController();
  const timer = setTimeout(() => controller.abort(), DOCLING_DOCTOR_TIMEOUT_MS);
  let response;
  try {
    response = await fetch_(DOCLING_READY_ENDPOINT, {
      method: 'GET',
      headers: Object.freeze({ accept: 'application/json' }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) throw new TypeError('Docling is not ready');
  } catch {
    throw new LocalDoclingCommandError(
      'LOCAL_DOCLING_UNAVAILABLE',
      'Docling Serve 未就绪；请确认固定本地 sidecar 已启动并完成模型加载。',
    );
  } finally {
    clearTimeout(timer);
    await response?.body?.cancel().catch(() => undefined);
  }
}

async function runSyntheticCanary(createProvider) {
  const bytes = createSyntheticCanaryPng();
  try {
    const provider = await createProvider();
    const result = await provider.parse({
      source: {
        kind: 'inline_image',
        bytes,
        mimeType: 'image/png',
      },
      classification: 'synthetic',
      correlationId: 'local-docling-synthetic-canary-v1',
      timeoutMs: DOCLING_CANARY_TIMEOUT_MS,
    });
    const summary = summarize(result);
    if (
      summary.pageCount < 1 ||
      summary.elementCount < 1 ||
      summary.textElementCount < 1 ||
      summary.textCharacterCount < 2
    ) {
      throw new TypeError('Synthetic OCR produced no usable document text');
    }
    return Object.freeze({
      ...summary,
      canary: 'synthetic-png-v1',
    });
  } catch {
    throw new LocalDoclingCommandError(
      'LOCAL_DOCLING_CANARY_FAILED',
      'Docling Serve 已响应，但合成 OCR canary 未通过；请检查 sidecar 日志。',
    );
  } finally {
    bytes.fill(0);
  }
}

export function createSyntheticCanaryPng() {
  const width = 1_100;
  const height = 520;
  const pixels = Buffer.alloc(width * height, 255);
  drawText(pixels, width, height, 78, 58, 8, 'DOCLING OCR CANARY');
  drawText(pixels, width, height, 110, 210, 10, 'ASQ SCORE 42');
  drawText(pixels, width, height, 110, 365, 8, 'COMM 60 MOTOR 50');
  drawRectangle(pixels, width, height, 62, 42, 1_038, 160, 4);
  drawRectangle(pixels, width, height, 62, 185, 1_038, 325, 4);
  drawRectangle(pixels, width, height, 62, 340, 1_038, 480, 4);

  const scanlines = Buffer.alloc((width + 1) * height);
  for (let row = 0; row < height; row += 1) {
    const outputOffset = row * (width + 1);
    scanlines[outputOffset] = 0;
    pixels.copy(scanlines, outputOffset + 1, row * width, (row + 1) * width);
  }
  pixels.fill(0);

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 0;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', header),
      pngChunk('IDAT', deflateSync(scanlines, { level: 9 })),
      pngChunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

function drawText(pixels, width, height, x, y, scale, value) {
  let cursor = x;
  for (const character of value) {
    if (character === ' ') {
      cursor += 4 * scale;
      continue;
    }
    const rows = CANARY_FONT[character];
    if (rows === undefined) throw new TypeError('Unsupported synthetic canary glyph');
    for (const [rowIndex, row] of rows.entries()) {
      for (const [columnIndex, enabled] of [...row].entries()) {
        if (enabled !== '1') continue;
        fillRectangle(
          pixels,
          width,
          height,
          cursor + columnIndex * scale,
          y + rowIndex * scale,
          scale,
          scale,
        );
      }
    }
    cursor += 6 * scale;
  }
}

function drawRectangle(pixels, width, height, left, top, right, bottom, thickness) {
  fillRectangle(pixels, width, height, left, top, right - left, thickness);
  fillRectangle(pixels, width, height, left, bottom - thickness, right - left, thickness);
  fillRectangle(pixels, width, height, left, top, thickness, bottom - top);
  fillRectangle(pixels, width, height, right - thickness, top, thickness, bottom - top);
}

function fillRectangle(pixels, width, height, x, y, rectangleWidth, rectangleHeight) {
  const right = Math.min(width, x + rectangleWidth);
  const bottom = Math.min(height, y + rectangleHeight);
  for (let row = Math.max(0, y); row < bottom; row += 1) {
    pixels.fill(0, row * width + Math.max(0, x), row * width + right);
  }
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const chunk = Buffer.alloc(12 + data.byteLength);
  chunk.writeUInt32BE(data.byteLength, 0);
  typeBytes.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 8 + data.byteLength);
  return chunk;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function summarize(result) {
  const textElements = result.document.elements.filter(({ kind }) => kind === 'text');
  const tables = result.document.elements.filter(({ kind }) => kind === 'table');
  return Object.freeze({
    status: 'ok',
    schemaVersion: result.document.schemaVersion,
    provider: result.metadata.provider,
    model: result.metadata.model,
    providerVersion: result.metadata.version,
    mimeType: result.document.source.mimeType,
    byteLength: result.document.source.byteLength,
    pageCount: result.document.pages.length,
    elementCount: result.document.elements.length,
    textElementCount: textElements.length,
    tableCount: tables.length,
    tableCellCount: tables.reduce((count, table) => count + table.cells.length, 0),
    textCharacterCount: result.document.text.length,
  });
}

function mimeTypeForPath(sourcePath) {
  const normalized = sourcePath.toLowerCase();
  if (normalized.endsWith('.pdf')) return 'application/pdf';
  if (normalized.endsWith('.jpg') || normalized.endsWith('.jpeg')) return 'image/jpeg';
  if (normalized.endsWith('.png')) return 'image/png';
  throw new LocalDoclingCommandError(
    'LOCAL_DOCLING_SOURCE_INVALID',
    '文件扩展名必须是 .pdf、.jpg、.jpeg 或 .png。',
  );
}

function invalidUsage() {
  throw new LocalDoclingCommandError(
    'LOCAL_DOCLING_COMMAND_INVALID',
    '用法：node scripts/local-docling.mjs up | down | doctor | canary | inspect <PDF/JPG/PNG 文件路径>',
  );
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = await runLocalDoclingCommand(process.argv[2], process.argv.slice(3));
  } catch (error) {
    const normalized =
      error instanceof LocalDoclingCommandError
        ? error
        : new LocalDoclingCommandError(
            'LOCAL_DOCLING_COMMAND_FAILED',
            'Docling 本地命令执行失败。',
          );
    process.stderr.write(`${normalized.code}\n${normalized.message}\n`);
    process.exitCode = 1;
  }
}
