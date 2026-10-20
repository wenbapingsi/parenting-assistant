import type { ResourcePhotoMimeType } from '@parenting-assistant/providers';

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_TRANSPARENCY_CHUNK = 'tRNS';

export class LocalResourcePhotoSanitizationError extends Error {
  readonly code = 'LOCAL_RESOURCE_PHOTO_SANITIZATION_FAILED';

  constructor() {
    super('Resource photo could not be sanitized');
    this.name = 'LocalResourcePhotoSanitizationError';
  }
}

/**
 * Creates a metadata-minimized image for a single outbound preview. The caller
 * owns and must clear the returned bytes. The input is never returned by
 * reference, including when the image contains no removable chunks.
 */
export function sanitizeLocalResourcePhoto(
  bytes: Uint8Array<ArrayBufferLike>,
  mimeType: ResourcePhotoMimeType,
): Uint8Array<ArrayBuffer> {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1) return invalid();
    return mimeType === 'image/jpeg' ? sanitizeJpeg(bytes) : sanitizePng(bytes);
  } catch (error) {
    if (error instanceof LocalResourcePhotoSanitizationError) throw error;
    return invalid();
  }
}

function sanitizeJpeg(bytes: Uint8Array<ArrayBufferLike>): Uint8Array<ArrayBuffer> {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return invalid();
  const ranges: Array<readonly [number, number]> = [[0, 2]];
  let offset = 2;
  let insideScan = false;
  let scanStart = 0;
  let sawScan = false;

  while (offset < bytes.byteLength) {
    if (insideScan) {
      let cursor = offset;
      while (cursor < bytes.byteLength) {
        if (bytes[cursor] !== 0xff) {
          cursor += 1;
          continue;
        }
        let codeOffset = cursor + 1;
        while (codeOffset < bytes.byteLength && bytes[codeOffset] === 0xff) codeOffset += 1;
        if (codeOffset >= bytes.byteLength) return invalid();
        const code = bytes[codeOffset];
        if (code === 0x00 || (code !== undefined && code >= 0xd0 && code <= 0xd7)) {
          cursor = codeOffset + 1;
          continue;
        }
        ranges.push([scanStart, cursor]);
        offset = cursor;
        insideScan = false;
        break;
      }
      if (insideScan) return invalid();
      continue;
    }

    const markerStart = offset;
    if (bytes[offset] !== 0xff) return invalid();
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.byteLength) return invalid();
    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined || marker === 0x00 || marker === 0xd8) return invalid();
    if (marker === 0xd9) {
      if (!sawScan) return invalid();
      ranges.push([markerStart, offset]);
      return concatenateRanges(bytes, ranges);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      ranges.push([markerStart, offset]);
      continue;
    }
    if (offset + 2 > bytes.byteLength) return invalid();
    const segmentLength = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) return invalid();
    const segmentEnd = offset + segmentLength;
    const removable = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (!removable) ranges.push([markerStart, segmentEnd]);
    offset = segmentEnd;
    if (marker === 0xda) {
      sawScan = true;
      insideScan = true;
      scanStart = offset;
    }
  }
  return invalid();
}

function sanitizePng(bytes: Uint8Array<ArrayBufferLike>): Uint8Array<ArrayBuffer> {
  if (
    bytes.byteLength < PNG_SIGNATURE.byteLength ||
    PNG_SIGNATURE.some((value, index) => bytes[index] !== value)
  ) {
    return invalid();
  }
  const ranges: Array<readonly [number, number]> = [[0, PNG_SIGNATURE.byteLength]];
  let offset = PNG_SIGNATURE.byteLength;
  let sawHeader = false;
  let sawImageData = false;

  while (offset < bytes.byteLength) {
    if (offset + 12 > bytes.byteLength) return invalid();
    const dataLength = readUnsigned32(bytes, offset);
    const chunkEnd = offset + 12 + dataLength;
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > bytes.byteLength) return invalid();
    const type = asciiChunkType(bytes, offset + 4);
    if (type === undefined) return invalid();
    if (!sawHeader && (type !== 'IHDR' || dataLength !== 13)) return invalid();
    if (type === 'IHDR') {
      if (sawHeader) return invalid();
      sawHeader = true;
    }
    if (type === 'IDAT') sawImageData = true;

    // Critical chunks (uppercase first byte) are required for decoding. Keep
    // tRNS as well because it carries image transparency; omit other ancillary
    // chunks from this metadata-minimized outbound preview.
    const critical = (bytes[offset + 4] ?? 0) >= 0x41 && (bytes[offset + 4] ?? 0) <= 0x5a;
    if (critical || type === PNG_TRANSPARENCY_CHUNK) ranges.push([offset, chunkEnd]);
    offset = chunkEnd;

    if (type === 'IEND') {
      if (dataLength !== 0 || !sawHeader || !sawImageData) return invalid();
      return concatenateRanges(bytes, ranges);
    }
  }
  return invalid();
}

function readUnsigned32(bytes: Uint8Array<ArrayBufferLike>, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000 +
      (bytes[offset + 1] ?? 0) * 0x10000 +
      (bytes[offset + 2] ?? 0) * 0x100 +
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function asciiChunkType(bytes: Uint8Array<ArrayBufferLike>, offset: number): string | undefined {
  let type = '';
  for (let index = 0; index < 4; index += 1) {
    const code = bytes[offset + index];
    if (code === undefined || !((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a))) {
      return undefined;
    }
    type += String.fromCharCode(code);
  }
  return type;
}

function concatenateRanges(
  source: Uint8Array<ArrayBufferLike>,
  ranges: readonly (readonly [number, number])[],
): Uint8Array<ArrayBuffer> {
  const length = ranges.reduce((total, [start, end]) => total + end - start, 0);
  if (length < 1 || length > source.byteLength) return invalid();
  const result = new Uint8Array(length);
  let offset = 0;
  for (const [start, end] of ranges) {
    result.set(source.subarray(start, end), offset);
    offset += end - start;
  }
  return result;
}

function invalid(): never {
  throw new LocalResourcePhotoSanitizationError();
}
