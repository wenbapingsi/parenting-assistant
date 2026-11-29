import type { Readable } from 'node:stream';
import { isUint8Array } from 'node:util/types';
import { BlobStore, BlobStoreError, isBlobVersion, type BlobStoreBinding } from './blob-store.js';

type PutResult = { created: false } | { created: true; versionId?: string };

/**
 * A client bound to one private bucket. A conditional-create conflict is the
 * only "created: false" result. Only a confirmed missing key/version may
 * return undefined; permission failures and ambiguous responses must reject.
 * Delete uses the supplied versionId even when the current version differs
 * and treats an already missing version as a successful no-op.
 */
export interface S3BlobClient {
  /** F4 cleanup requires proof that even a timed-out conditional PUT cannot arrive later. */
  writesDrained?(input: { key: string }): Promise<boolean>;
  getBucketVersioning(): Promise<'Enabled' | 'Suspended' | undefined>;
  putObject(input: { key: string; body: Uint8Array; ifNoneMatch: '*' }): Promise<PutResult>;
  getObject(input: { key: string; versionId?: string }): Promise<
    | {
        body: Readable;
        contentLength: number;
        versionId?: string;
      }
    | undefined
  >;
  headObject(input: {
    key: string;
    versionId: string;
  }): Promise<{ versionId?: string } | undefined>;
  deleteObject(input: { key: string; versionId: string }): Promise<void>;
}

export class S3BlobStore extends BlobStore {
  readonly #client: S3BlobClient;

  constructor(binding: BlobStoreBinding, client: S3BlobClient) {
    super(binding);
    this.#client = client;
  }

  static uploadStaging(namespaceId: string, client: S3BlobClient) {
    return new S3BlobStore({ backendId: 'report_uploads', namespaceId }, client).uploadBackend();
  }

  override async discardInterruptedWrite(key: string): Promise<void> {
    await super.discardInterruptedWrite(key);
    if (!(await this.#client.writesDrained?.({ key: this.#objectKey(key) }))) {
      throw new BlobStoreError('unavailable');
    }
  }

  protected override async createObject(
    key: string,
    ciphertext: Uint8Array,
  ): Promise<string | undefined> {
    if ((await this.#client.getBucketVersioning()) !== 'Enabled') {
      throw new BlobStoreError('unavailable');
    }
    const result = await this.#client.putObject({
      key: this.#objectKey(key),
      body: ciphertext,
      ifNoneMatch: '*',
    });
    if (result.created === false) return undefined;
    if (result.created !== true || !isBlobVersion(result.versionId)) {
      throw new BlobStoreError('unavailable');
    }
    return result.versionId;
  }

  protected override async loadObject(
    key: string,
    version: string | undefined,
    expectedLength: number,
  ): Promise<{ version: string; ciphertext: Uint8Array } | undefined> {
    const response = await this.#client.getObject({
      key: this.#objectKey(key),
      ...(version === undefined ? {} : { versionId: version }),
    });
    if (response === undefined) return undefined;
    try {
      if (!isBlobVersion(response.versionId)) throw new BlobStoreError('unavailable');
      if (version !== undefined && response.versionId !== version)
        throw new BlobStoreError('integrity');
      if (response.contentLength !== expectedLength) throw new BlobStoreError('integrity');
      const ciphertext = Buffer.alloc(expectedLength);
      let offset = 0;
      for await (const chunk of response.body) {
        if (!isUint8Array(chunk) || chunk.byteLength > ciphertext.byteLength - offset) {
          throw new BlobStoreError('integrity');
        }
        ciphertext.set(chunk, offset);
        offset += chunk.byteLength;
      }
      if (offset !== ciphertext.byteLength) throw new BlobStoreError('integrity');
      return { version: response.versionId, ciphertext };
    } finally {
      response.body.destroy();
    }
  }

  protected override async removeObject(key: string, version: string): Promise<void> {
    const target = { key: this.#objectKey(key), versionId: version };
    await this.#client.deleteObject(target);
    // A delete marker may hide the current key while the exact version survives.
    if ((await this.#client.headObject(target)) !== undefined)
      throw new BlobStoreError('unavailable');
  }

  #objectKey(key: string): string {
    return `${this.binding.namespaceId}/${key}`;
  }
}
