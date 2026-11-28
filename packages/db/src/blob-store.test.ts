import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  type BlobReference,
  type BlobStore,
  LocalFsBlobStore,
  S3BlobStore,
} from './ciphertext-blob-store.js';
import { NodeAes256GcmKeyringFieldProtector } from './node-field-protector.js';
import { MemoryVersionedS3Client } from './s3-blob-store.test-support.js';

let field: Uint8Array;
let otherField: Uint8Array;
let report: Uint8Array;
beforeAll(async () => {
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'test',
    fingerprintKeyId: 'test',
    keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 49) }],
  });
  try {
    const sample = Buffer.from('only synthetic report content');
    const context = { purpose: 'synthetic-report:v1', recordId: 'fixture', fieldName: 'source:0' };
    field = await protector.protectString(sample.toString('base64url'), context);
    otherField = await protector.protectString(sample.toString('base64url'), context);
    const header = Buffer.alloc(14);
    header.write('PASQ1', 0);
    header[5] = 1;
    header.writeUInt32BE(sample.length, 6);
    header.writeUInt32BE(field.byteLength, 10);
    report = Buffer.concat([header, field]);
  } finally {
    protector.dispose();
  }
});

describe.each(['local-fs', 's3'] as const)('%s immutable ciphertext store', (backendId) => {
  let store: BlobStore;
  let corrupt: (ref: BlobReference, bytes: Uint8Array) => Promise<void>;
  let root: string | undefined;
  beforeEach(async () => {
    const binding = { backendId, namespaceId: randomUUID() };
    if (backendId === 'local-fs') {
      const path = await realpath(await mkdtemp(join(tmpdir(), 'pa-blob-contract-')));
      root = path;
      await chmod(path, 0o700);
      store = await LocalFsBlobStore.open(path, binding);
      corrupt = (ref, bytes) =>
        writeFile(join(path, `${ref.namespaceId}.${ref.key}`, ref.version), bytes);
    } else {
      const client = new MemoryVersionedS3Client();
      store = new S3BlobStore(binding, client);
      corrupt = async (ref, bytes) => client.corruptCurrent(`${ref.namespaceId}/${ref.key}`, bytes);
    }
  });
  afterEach(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it('resolves a lost receipt and reads the original PASQ1 bytes after reconstruction of its reference', async () => {
    const draft = store.prepare('PASQ1', report);
    expect(draft.sha256).toBe(createHash('sha256').update(report).digest('hex'));
    expect(store.prepare('PASQ1', report).key).not.toEqual(draft.key);
    expect(await store.reconcile(draft)).toBeUndefined();
    await store.put(draft, report); // Simulate a caller that did not persist the receipt.
    const ref = await store.reconcile(draft);
    expect(ref?.key).toBe(draft.key);
    const retry = await store.put(draft, report);
    expect(retry).toEqual(ref);
    const recovered = await store.read(JSON.parse(JSON.stringify(retry)) as BlobReference);
    expect(Buffer.from(recovered)).toEqual(Buffer.from(report));
    await store.remove(retry);
    await store.remove(retry);
    await expect(store.read(retry)).rejects.toMatchObject({ code: 'not_found' });
    expect(await store.reconcile(draft)).toBeUndefined();
  });

  it('retains the first immutable version when simultaneous writers submit conflicting ciphertext', async () => {
    const first = store.prepare('PAF2', field);
    const other = { ...store.prepare('PAF2', otherField), key: first.key };
    const results = await Promise.allSettled([
      store.put(first, field),
      store.put(other, otherField),
    ]);
    const win = results.findIndex((result) => result.status === 'fulfilled');
    expect(win).toBeGreaterThanOrEqual(0);
    expect(results[1 - win]).toMatchObject({ status: 'rejected', reason: { code: 'conflict' } });
    const ref = await store.reconcile(win === 0 ? first : other);
    expect(ref).toBeDefined();
    expect(Buffer.from(await store.read(ref!))).toEqual(
      Buffer.from(win === 0 ? field : otherField),
    );
  });

  it('pins both location and version, including across deletion and reuse of the same key', async () => {
    const draft = store.prepare('PAF2', field);
    const original = await store.put(draft, field);
    for (const misplaced of [
      { ...original, key: '../another-key' },
      { ...original, backendId: 'other-store' },
      { ...original, namespaceId: randomUUID() },
    ]) {
      await expect(store.read(misplaced)).rejects.toMatchObject({ code: 'invalid' });
      await expect(store.remove(misplaced)).rejects.toMatchObject({ code: 'invalid' });
      await expect(store.reconcile(misplaced)).rejects.toMatchObject({ code: 'invalid' });
    }
    await store.remove(original);
    const replacement = await store.put(draft, field);
    expect(replacement.version).not.toBe(original.version);
    await store.remove(original);
    await expect(store.read(original)).rejects.toMatchObject({ code: 'not_found' });
    expect(Buffer.from(await store.read(replacement))).toEqual(Buffer.from(field));
  });

  it('checks the ciphertext digest even on a same-length read and rejects accidental plaintext', async () => {
    const plaintext = Buffer.from('%PDF-1.7 synthetic fixture');
    expect(() => store.prepare('PAF2', plaintext)).toThrow('BLOB_STORE_INVALID');
    expect(() => store.prepare('PASQ1', report.subarray(0, report.length - 1))).toThrow(
      'BLOB_STORE_INVALID',
    );
    const ref = await store.put(store.prepare('PAF2', field), field);
    const changed = Uint8Array.from(field);
    changed[changed.length - 1] = changed[changed.length - 1]! ^ 1;
    await corrupt(ref, changed);
    await expect(store.read(ref)).rejects.toMatchObject({ code: 'integrity' });
    await expect(store.reconcile(ref)).rejects.toMatchObject({ code: 'integrity' });
    await store.remove(ref); // Cleanup still targets that version even if its contents are damaged.
  });

  it('owns immutable snapshots of input across asynchronous publication', async () => {
    const bytes = Uint8Array.from(field);
    const draft = { ...store.prepare('PAF2', bytes) };
    const originalKey = draft.key;
    const pending = store.put(draft, bytes);
    bytes.fill(0);
    draft.key = randomUUID();
    const ref = await pending;
    expect(ref.key).toBe(originalKey);
    expect(Buffer.from(await store.read(ref))).toEqual(Buffer.from(field));
  });
});
