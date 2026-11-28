import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { NodeAes256GcmKeyringFieldProtector } from './node-field-protector.js';
import { MemoryVersionedS3Client } from './s3-blob-store.test-support.js';
import { S3BlobStore } from './s3-blob-store.js';

const binding = { backendId: 's3-test', namespaceId: '0d59c734-905b-42ee-9e7a-aa9bea9836b7' };

async function fixture() {
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'synthetic',
    fingerprintKeyId: 'synthetic',
    keys: [{ keyId: 'synthetic', masterKey: Buffer.alloc(32, 67) }],
  });
  try {
    const bytes = await protector.protectString('synthetic S3 fixture', {
      purpose: 'blob-test:v1',
    });
    const client = new MemoryVersionedS3Client();
    const store = new S3BlobStore(binding, client);
    const draft = store.prepare('PAF2', bytes);
    return { store, client, draft, bytes, key: `${binding.namespaceId}/${draft.key}` };
  } finally {
    protector.dispose();
  }
}

describe('versioned S3 ciphertext storage', () => {
  it.each(['Suspended', undefined] as const)(
    'refuses to write when versioning is %s',
    async (status) => {
      const { store, client, draft, bytes } = await fixture();
      client.versioning = status;
      const put = vi.spyOn(client, 'putObject');
      await expect(store.put(draft, bytes)).rejects.toMatchObject({ code: 'unavailable' });
      expect(put).not.toHaveBeenCalled();
    },
  );

  it('requires a pinned version even if versioning was enabled at preflight', async () => {
    const { store, client, draft, bytes } = await fixture();
    vi.spyOn(client, 'putObject').mockResolvedValueOnce({ created: true, versionId: 'null' });
    await expect(store.put(draft, bytes)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('recovers a stored version after a lost write response and never creates it twice', async () => {
    const { store, client, draft, bytes } = await fixture();
    const versions = vi.spyOn(client, 'addVersion');
    client.failAfterNextPut = true;
    await expect(store.put(draft, bytes)).rejects.toMatchObject({
      code: 'unavailable',
      message: 'BLOB_STORE_UNAVAILABLE',
    });
    const committed = await store.reconcile(draft);
    expect(committed).toBeDefined();
    expect(await store.put(draft, bytes)).toEqual(committed);
    expect(versions).toHaveBeenCalledTimes(1);
  });

  it('treats a malformed write receipt as unknown even if matching bytes already exist', async () => {
    const { store, client, draft, bytes } = await fixture();
    const reference = await store.put(draft, bytes);
    const malformed = {} as Awaited<ReturnType<typeof client.putObject>>;
    vi.spyOn(client, 'putObject').mockResolvedValueOnce(malformed);
    await expect(store.put(draft, bytes)).rejects.toMatchObject({ code: 'unavailable' });
    expect(await store.reconcile(draft)).toEqual(reference);
  });

  it('reads and deletes the requested version even after the object has a newer version', async () => {
    const { store, client, draft, key, bytes } = await fixture();
    const put = vi.spyOn(client, 'putObject');
    const ref = await store.put(draft, bytes);
    expect(put).toHaveBeenCalledWith({ key, ifNoneMatch: '*', body: Buffer.from(bytes) });
    const newer = client.addVersion(key, (await fixture()).bytes);
    expect(Buffer.from(await store.read(ref))).toEqual(Buffer.from(bytes));
    await store.remove(ref);
    await store.remove(ref);
    expect(await client.headObject({ key, versionId: newer })).toEqual({ versionId: newer });
    await expect(store.read(ref)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('does not report an exact-version deletion when only a delete marker was written', async () => {
    const { store, client, draft, bytes } = await fixture();
    const ref = await store.put(draft, bytes);
    vi.spyOn(client, 'deleteObject').mockImplementationOnce(async ({ key }) => {
      client.addVersion(key, null);
    });
    await expect(store.remove(ref)).rejects.toMatchObject({ code: 'unavailable' });
    expect(Buffer.from(await store.read(ref))).toEqual(Buffer.from(bytes));
  });

  it.each(['wrong-version', 'wrong-length', 'truncated-stream', 'oversized-stream'])(
    'rejects %s and closes the body',
    async (fault) => {
      const { store, client, draft, bytes } = await fixture();
      const ref = await store.put(draft, bytes);
      const chunk = fault === 'truncated-stream' ? bytes.subarray(1) : bytes;
      const body = Readable.from(fault === 'oversized-stream' ? [chunk, Buffer.alloc(1)] : [chunk]);
      vi.spyOn(client, 'getObject').mockResolvedValueOnce({
        versionId: fault === 'wrong-version' ? 'unexpected' : ref.version,
        contentLength: fault === 'wrong-length' ? bytes.byteLength - 1 : bytes.byteLength,
        body,
      });
      await expect(store.read(ref)).rejects.toMatchObject({ code: 'integrity' });
      expect(body.destroyed).toBe(true);
    },
  );
});
