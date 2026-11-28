import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { S3BlobStore } from './s3-blob-store.js';
import { MemoryVersionedS3Client } from './s3-blob-store.test-support.js';
import { NodeAes256GcmKeyringFieldProtector } from './node-field-protector.js';
import { reportSourceContext, reportSourceFingerprint } from './report-source-codec.js';
import {
  prepareReportSourceCopy,
  copyReportSourceToBlob,
  readReportSourceForRestore,
  type ReportSourceRevision,
} from './report-source-transfer.js';

const householdId = '00000000-0000-7000-8000-000000000001';
const reportId = '00000000-0000-7000-8000-000000000002';

describe('offline report source transfer', () => {
  let fieldProtector: NodeAes256GcmKeyringFieldProtector;
  let store: S3BlobStore;
  let client: MemoryVersionedS3Client;
  beforeEach(() => {
    fieldProtector = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'test',
      fingerprintKeyId: 'test',
      keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 5) }],
    });
    client = new MemoryVersionedS3Client();
    store = new S3BlobStore({ backendId: 'synthetic', namespaceId: randomUUID() }, client);
  });
  afterEach(() => fieldProtector.dispose());

  async function fixture(documentType: ReportSourceRevision['documentType'], size = 64) {
    const original = Buffer.alloc(size, 75);
    const source = {
      householdId,
      reportId,
      documentType,
      sourceByteSize: size,
      sourceFingerprint: await reportSourceFingerprint(fieldProtector, documentType, original),
      version: 2,
    };
    const chunks: Buffer[] = [];
    for (let offset = 0, i = 0; offset < size; offset += 512 * 1024, i++) {
      const chunk = await fieldProtector.protectString(
        original.subarray(offset, offset + 512 * 1024).toString('base64url'),
        reportSourceContext(documentType, householdId, reportId, i),
      );
      const length = Buffer.alloc(4);
      length.writeUInt32BE(chunk.byteLength);
      chunks.push(length, Buffer.from(chunk));
    }
    const header = Buffer.alloc(10);
    header.write('PASQ1');
    header[5] = chunks.length / 2;
    header.writeUInt32BE(size, 6);
    const ciphertext = Buffer.concat([header, ...chunks]);
    return {
      source,
      ciphertext,
      plan: prepareReportSourceCopy(store, source, ciphertext),
      store,
      fieldProtector,
    };
  }

  it.each(['asq3_report', 'child_health_exam'] as const)(
    'restores identical multichunk %s ciphertext after resuming the saved plan',
    async (type) => {
      const input = await fixture(type, 512 * 1024 + 1);
      client.failAfterNextPut = true;
      await expect(copyReportSourceToBlob(input)).rejects.toMatchObject({ code: 'unavailable' });
      const recovered = await store.reconcile(input.plan.blob);
      const receipt = await copyReportSourceToBlob({
        ...input,
        plan: JSON.parse(JSON.stringify(input.plan)) as typeof input.plan,
      });
      expect(receipt.blob).toEqual(recovered);
      const restored = await readReportSourceForRestore({ ...input, receipt });
      expect(Buffer.compare(Buffer.from(restored), input.ciphertext)).toBe(0);
    },
  );

  it('rejects stale, cross-record or unauthenticated source bytes before publication', async () => {
    const input = await fixture('asq3_report');
    for (const change of [{ version: 3 }, { reportId: householdId }]) {
      await expect(
        copyReportSourceToBlob({ ...input, source: { ...input.source, ...change } }),
      ).rejects.toMatchObject({ code: 'FIELD_PROTECTION_INTEGRITY_FAILED' });
    }
    const last = input.ciphertext.length - 1;
    input.ciphertext[last] = input.ciphertext[last]! ^ 1;
    const plan = prepareReportSourceCopy(store, input.source, input.ciphertext);
    await expect(copyReportSourceToBlob({ ...input, plan })).rejects.toMatchObject({
      code: 'FIELD_PROTECTION_INTEGRITY_FAILED',
    });
    expect(await store.reconcile(plan.blob)).toBeUndefined();
    expect(await store.reconcile(input.plan.blob)).toBeUndefined();
  });

  it('refuses to restore a receipt to a newer revision or to a different report and checks the persisted blob', async () => {
    const input = await fixture('child_health_exam');
    const receipt = await copyReportSourceToBlob(input);
    await expect(
      readReportSourceForRestore({ ...input, receipt, source: { ...input.source, version: 3 } }),
    ).rejects.toMatchObject({ code: 'FIELD_PROTECTION_INTEGRITY_FAILED' });
    const wrong = { ...input.source, reportId: householdId };
    await expect(
      readReportSourceForRestore({
        ...input,
        receipt: { ...receipt, source: wrong },
        source: wrong,
      }),
    ).rejects.toMatchObject({ code: 'FIELD_PROTECTION_INTEGRITY_FAILED' });
    await store.remove(receipt.blob);
    await expect(readReportSourceForRestore({ ...input, receipt })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
