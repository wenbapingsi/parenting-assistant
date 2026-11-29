import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';
import { FieldProtectionIntegrityError, type FieldProtector } from './field-protection.js';
import { isPaf2Envelope } from './node-field-protector.js';

const CHUNK_BYTES = 512 * 1024;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_CONTAINER_BYTES = 12 * 1024 * 1024;
const MAX_ENCRYPTED_CHUNK_BYTES = 700_000;
const MAGIC = Buffer.from('PASQ1');
const HEADER_BYTES = MAGIC.length + 1 + 4;

type DocumentType = 'asq3_report' | 'child_health_exam';
export type ReportSourceIdentity = Readonly<{
  documentType: DocumentType;
  householdId: string;
  reportId: string;
  sourceByteSize: number;
  sourceFingerprint: string;
}>;

const PURPOSES = {
  asq3_report: {
    chunk: 'local-pilot-asq3-source-chunk:v1',
    fingerprint: 'local-pilot-asq3-source-fingerprint:v1',
  },
  child_health_exam: {
    chunk: 'local-pilot-health-exam-source-chunk:v1',
    fingerprint: 'local-pilot-health-exam-source-fingerprint:v1',
  },
} as const;

export function reportSourceContext(
  type: DocumentType,
  householdId: string,
  reportId: string,
  index: number,
) {
  return Object.freeze({
    purpose: PURPOSES[type].chunk,
    householdId,
    recordId: reportId,
    fieldName: `source:${index}`,
  });
}

export function reportSourceFingerprint(
  protector: FieldProtector,
  type: DocumentType,
  bytes: Uint8Array,
): Promise<string> {
  const encoded = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64url',
  );
  return protector.keyedFingerprint(encoded, PURPOSES[type].fingerprint);
}

export function encodeReportChunks(chunks: readonly Uint8Array[], sourceSize: number): Uint8Array {
  if (
    !Number.isSafeInteger(sourceSize) ||
    sourceSize < 1 ||
    sourceSize > MAX_SOURCE_BYTES ||
    chunks.length !== Math.ceil(sourceSize / CHUNK_BYTES) ||
    HEADER_BYTES + chunks.reduce((n, c) => n + 4 + c.length, 0) > MAX_CONTAINER_BYTES
  )
    throw new FieldProtectionIntegrityError();
  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC.copy(header);
  header[MAGIC.length] = chunks.length;
  header.writeUInt32BE(sourceSize, MAGIC.length + 1);
  const frames: Uint8Array[] = [header];
  for (const chunk of chunks) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(chunk.length);
    frames.push(length, chunk);
  }
  return new Uint8Array(Buffer.concat(frames));
}

function parseChunks(ciphertext: Uint8Array, sourceSize: number): Buffer[] {
  if (
    !(ciphertext instanceof Uint8Array) ||
    ciphertext.length < HEADER_BYTES ||
    ciphertext.length > MAX_CONTAINER_BYTES ||
    !Number.isSafeInteger(sourceSize) ||
    sourceSize < 1 ||
    sourceSize > MAX_SOURCE_BYTES
  )
    throw new FieldProtectionIntegrityError();
  // Copy once before the first await; chunks remain views into this snapshot.
  const container = Buffer.from(ciphertext);
  const count = container[MAGIC.length];
  if (
    !container.subarray(0, MAGIC.length).equals(MAGIC) ||
    container.readUInt32BE(MAGIC.length + 1) !== sourceSize ||
    count !== Math.ceil(sourceSize / CHUNK_BYTES)
  )
    throw new FieldProtectionIntegrityError();
  const chunks: Buffer[] = [];
  let offset = HEADER_BYTES;
  for (let index = 0; index < count; index++) {
    if (offset + 4 > container.length) throw new FieldProtectionIntegrityError();
    const size = container.readUInt32BE(offset);
    offset += 4;
    if (size > MAX_ENCRYPTED_CHUNK_BYTES || size > container.length - offset) {
      throw new FieldProtectionIntegrityError();
    }
    const chunk = container.subarray(offset, offset + size);
    if (!isPaf2Envelope(chunk)) throw new FieldProtectionIntegrityError();
    chunks.push(chunk);
    offset += size;
  }
  if (offset !== container.length) throw new FieldProtectionIntegrityError();
  return chunks;
}

/** Authenticate an already-authorized source. The caller owns the returned plaintext. */
export async function decodeReportSource(
  protector: FieldProtector,
  identity: ReportSourceIdentity,
  ciphertext: Uint8Array,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  let plaintext: Uint8Array<ArrayBuffer> | undefined;
  try {
    signal?.throwIfAborted();
    const { documentType, householdId, reportId, sourceByteSize, sourceFingerprint } = identity;
    if (
      !Object.hasOwn(PURPOSES, documentType) ||
      !OPAQUE_ID_PATTERN.test(householdId) ||
      !OPAQUE_ID_PATTERN.test(reportId) ||
      typeof sourceFingerprint !== 'string' ||
      Buffer.byteLength(sourceFingerprint) < 16 ||
      Buffer.byteLength(sourceFingerprint) > 256 ||
      /\p{Cc}/u.test(sourceFingerprint)
    )
      throw new FieldProtectionIntegrityError();
    const chunks = parseChunks(ciphertext, sourceByteSize);
    plaintext = new Uint8Array(sourceByteSize);
    let offset = 0;
    for (const [index, chunk] of chunks.entries()) {
      const encoded = await protector.revealString(
        chunk,
        reportSourceContext(documentType, householdId, reportId, index),
      );
      signal?.throwIfAborted();
      const expected = Math.min(CHUNK_BYTES, sourceByteSize - offset);
      if (encoded.length !== Math.ceil((expected * 4) / 3))
        throw new FieldProtectionIntegrityError();
      const decoded = Buffer.from(encoded, 'base64url');
      try {
        if (decoded.length !== expected || decoded.toString('base64url') !== encoded) {
          throw new FieldProtectionIntegrityError();
        }
        plaintext.set(decoded, offset);
        offset += decoded.length;
      } finally {
        decoded.fill(0);
      }
    }
    const actual = await reportSourceFingerprint(protector, documentType, plaintext);
    signal?.throwIfAborted();
    if (actual !== sourceFingerprint) throw new FieldProtectionIntegrityError();
    return plaintext;
  } catch {
    plaintext?.fill(0);
    signal?.throwIfAborted();
    throw new FieldProtectionIntegrityError();
  }
}
