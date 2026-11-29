import { createHash, randomUUID } from 'node:crypto';
import { types } from 'node:util';

import { isPaf2Envelope } from './node-field-protector.js';

export type BlobStoreBinding = Readonly<{ backendId: string; namespaceId: string }>;
export type BlobFormat = 'PAF2' | 'PASQ1';
export type BlobDraft = BlobStoreBinding &
  Readonly<{
    key: string;
    format: BlobFormat;
    byteLength: number;
    sha256: string;
  }>;
export type BlobReference = BlobDraft & Readonly<{ version: string }>;
type StoredBlob = { version: string; ciphertext: Uint8Array };
const ERROR_CODES = ['invalid', 'not_found', 'conflict', 'integrity', 'unavailable'] as const;
type ErrorCode = (typeof ERROR_CODES)[number];

export class BlobStoreError extends Error {
  constructor(readonly code: ErrorCode) {
    super(`BLOB_STORE_${code.toUpperCase()}`);
    this.name = 'BlobStoreError';
  }
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const MAX_BYTES = 12 * 1024 * 1024; // Largest existing PASQ1 report container.

export function isBlobVersion(version: unknown): version is string {
  return (
    typeof version === 'string' &&
    version.trim().length > 0 &&
    version !== 'null' &&
    Buffer.byteLength(version) <= 1024 &&
    !/\p{Cc}/u.test(version)
  );
}

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// Check framing to catch accidental plaintext at the storage boundary. The owner
// authenticates AEAD and its record context on decryption; the store has no keys.
function matchesFormat(format: BlobFormat, bytes: Buffer): boolean {
  if (format === 'PAF2') return isPaf2Envelope(bytes);
  if (format !== 'PASQ1' || bytes.length < 10 || !bytes.subarray(0, 5).equals(Buffer.from('PASQ1')))
    return false;
  const count = bytes[5]!;
  const sourceSize = bytes.readUInt32BE(6);
  if (count < 1 || count > 16 || Math.ceil(sourceSize / (512 * 1024)) !== count) return false;
  let offset = 10;
  for (let i = 0; i < count; i++) {
    if (offset + 4 > bytes.length) return false;
    const size = bytes.readUInt32BE(offset);
    offset += 4;
    if (
      size > 700_000 ||
      size > bytes.length - offset ||
      !isPaf2Envelope(bytes.subarray(offset, offset + size))
    )
      return false;
    offset += size;
  }
  return offset === bytes.length;
}

function checkedBytes(format: BlobFormat, input: Uint8Array): Buffer {
  if (!types.isUint8Array(input) || input.byteLength === 0 || input.byteLength > MAX_BYTES) {
    throw new BlobStoreError('invalid');
  }
  // Own the snapshot being hashed and written, including across asynchronous calls.
  const bytes = Buffer.from(input);
  if (!matchesFormat(format, bytes)) throw new BlobStoreError('invalid');
  return bytes;
}

async function backendCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    // An injected client can attach a request, path or credentials to an error.
    const code =
      error instanceof BlobStoreError && ERROR_CODES.includes(error.code)
        ? error.code
        : 'unavailable';
    throw new BlobStoreError(code);
  }
}

/** A server-configured namespace for one family/purpose or deployment/purpose. */
export abstract class BlobStore {
  readonly binding: BlobStoreBinding;

  protected constructor(binding: BlobStoreBinding) {
    if (
      !binding ||
      typeof binding.backendId !== 'string' ||
      !/^[a-z][a-z0-9_-]{0,62}$/u.test(binding.backendId) ||
      typeof binding.namespaceId !== 'string' ||
      !UUID_V4.test(binding.namespaceId)
    )
      throw new BlobStoreError('invalid');
    this.binding = Object.freeze({
      backendId: binding.backendId,
      namespaceId: binding.namespaceId,
    });
  }

  prepare(format: BlobFormat, ciphertext: Uint8Array): BlobDraft {
    const bytes = checkedBytes(format, ciphertext);
    return Object.freeze({
      ...this.binding,
      key: randomUUID(),
      format,
      byteLength: bytes.length,
      sha256: digest(bytes),
    });
  }

  async put(draft: BlobDraft, ciphertext: Uint8Array): Promise<BlobReference> {
    const identity = this.checkedDraft(draft);
    const bytes = checkedBytes(identity.format, ciphertext);
    if (bytes.length !== identity.byteLength || digest(bytes) !== identity.sha256)
      throw new BlobStoreError('conflict');
    const version = await backendCall(() => this.createObject(identity.key, bytes));
    if (version !== undefined && !isBlobVersion(version)) throw new BlobStoreError('integrity');
    let stored: StoredBlob | undefined;
    try {
      stored = await this.verifiedObject(identity, version);
    } catch (error) {
      if (version === undefined && error instanceof BlobStoreError && error.code === 'integrity') {
        throw new BlobStoreError('conflict');
      }
      throw error;
    }
    // A successful PUT without a verifiable read-back is an uncertain outcome.
    if (!stored) throw new BlobStoreError('unavailable');
    return Object.freeze({ ...identity, version: stored.version });
  }

  /** Resolve a lost PUT response against the original, persisted ciphertext digest. */
  async reconcile(draft: BlobDraft): Promise<BlobReference | undefined> {
    const identity = this.checkedDraft(draft);
    const stored = await this.verifiedObject(identity, undefined);
    return stored && Object.freeze({ ...identity, version: stored.version });
  }

  async read(ref: BlobReference): Promise<Uint8Array> {
    const identity = this.checkedDraft(ref);
    const version = ref.version;
    if (!isBlobVersion(version)) throw new BlobStoreError('invalid');
    const stored = await this.verifiedObject(identity, version);
    if (!stored) throw new BlobStoreError('not_found');
    return stored.ciphertext;
  }

  async remove(ref: BlobReference): Promise<void> {
    const identity = this.checkedDraft(ref);
    const version = ref.version;
    if (!isBlobVersion(version)) throw new BlobStoreError('invalid');
    await backendCall(() => this.removeObject(identity.key, version));
  }

  private checkedDraft(draft: BlobDraft): BlobDraft {
    if (!draft) throw new BlobStoreError('invalid');
    const { backendId, namespaceId, key, format, sha256, byteLength } = draft;
    if (
      backendId !== this.binding.backendId ||
      namespaceId !== this.binding.namespaceId ||
      typeof key !== 'string' ||
      !UUID_V4.test(key) ||
      (format !== 'PAF2' && format !== 'PASQ1') ||
      !Number.isSafeInteger(byteLength) ||
      byteLength < 1 ||
      byteLength > MAX_BYTES ||
      typeof sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(sha256)
    )
      throw new BlobStoreError('invalid');
    return { backendId, namespaceId, key, format, byteLength, sha256 };
  }

  private async verifiedObject(
    draft: BlobDraft,
    version: string | undefined,
  ): Promise<StoredBlob | undefined> {
    const stored = await backendCall(() => this.loadObject(draft.key, version, draft.byteLength));
    if (stored === undefined) return undefined;
    if (
      !isBlobVersion(stored.version) ||
      (version !== undefined && version !== stored.version) ||
      !types.isUint8Array(stored.ciphertext) ||
      stored.ciphertext.byteLength !== draft.byteLength
    )
      throw new BlobStoreError('integrity');
    const bytes = Buffer.from(stored.ciphertext);
    if (!matchesFormat(draft.format, bytes) || digest(bytes) !== draft.sha256)
      throw new BlobStoreError('integrity');
    return { version: stored.version, ciphertext: bytes };
  }

  /** Remote conditional PUTs do not create local intermediate files. */
  discardInterruptedWrite(key: string): Promise<void> {
    return UUID_V4.test(key) ? Promise.resolve() : Promise.reject(new BlobStoreError('invalid'));
  }

  /** Separate, explicitly configured staging namespace for single-file AEAD envelopes. */
  protected uploadBackend() {
    return {
      discardInterrupted: (key: string) => backendCall(() => this.discardInterruptedWrite(key)),
      create: (key: string, bytes: Uint8Array) => backendCall(() => this.createObject(key, bytes)),
      load: (key: string, version: string | undefined, length: number) =>
        backendCall(() => this.loadObject(key, version, length)),
      remove: (key: string, version: string) => backendCall(() => this.removeObject(key, version)),
    };
  }

  /** Undefined indicates a conditional-create collision, never permission to overwrite. */
  protected abstract createObject(key: string, ciphertext: Uint8Array): Promise<string | undefined>;
  protected abstract loadObject(
    key: string,
    version: string | undefined,
    expectedLength: number,
  ): Promise<StoredBlob | undefined>;
  protected abstract removeObject(key: string, version: string): Promise<void>;
}
