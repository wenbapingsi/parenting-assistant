import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { S3BlobClient } from './s3-blob-store.js';

/** Synthetic versioned bucket. A delete marker hides only the current view. */
export class MemoryVersionedS3Client implements S3BlobClient {
  readonly #objects = new Map<string, Map<string, Buffer | null>>();
  versioning: 'Enabled' | 'Suspended' | undefined = 'Enabled';
  failAfterNextPut = false;
  hasPendingPut = false;

  async writesDrained() {
    return !this.hasPendingPut;
  }

  async getBucketVersioning() {
    return this.versioning;
  }

  async putObject({ key, body, ifNoneMatch }: Parameters<S3BlobClient['putObject']>[0]) {
    if (ifNoneMatch !== '*') throw new Error('Conditional write required');
    const current = Array.from(this.#objects.get(key)?.values() ?? []).at(-1);
    if (current != null) return { created: false } as const;
    const versionId = this.addVersion(key, body);
    if (this.failAfterNextPut) {
      this.failAfterNextPut = false;
      throw new Error('Synthetic lost write response');
    }
    return { created: true, versionId } as const;
  }

  async getObject({ key, versionId }: Parameters<S3BlobClient['getObject']>[0]) {
    const versions = this.#objects.get(key);
    const id = versionId ?? Array.from(versions?.keys() ?? []).at(-1);
    if (id === undefined) return undefined;
    const body = versions?.get(id);
    if (body == null) return undefined;
    return { body: Readable.from([Buffer.from(body)]), contentLength: body.length, versionId: id };
  }

  async headObject({ key, versionId }: Parameters<S3BlobClient['headObject']>[0]) {
    return this.#objects.get(key)?.get(versionId) == null ? undefined : { versionId };
  }

  async deleteObject({ key, versionId }: Parameters<S3BlobClient['deleteObject']>[0]) {
    this.#objects.get(key)?.delete(versionId);
  }

  addVersion(key: string, body: Uint8Array | null): string {
    const versions = this.#objects.get(key) ?? new Map<string, Buffer | null>();
    const versionId = randomUUID();
    versions.set(versionId, body === null ? null : Buffer.from(body));
    this.#objects.set(key, versions);
    return versionId;
  }

  corruptCurrent(key: string, replacement: Uint8Array): void {
    const versions = this.#objects.get(key);
    const versionId = Array.from(versions?.keys() ?? []).at(-1);
    if (versions === undefined || versionId === undefined)
      throw new Error('Missing fixture object');
    versions.set(versionId, Buffer.from(replacement));
  }
}
