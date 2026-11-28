import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ReportSourceBlobReader, resolveReportSourceCiphertext } from './report-source-reader.js';
import { S3BlobStore } from './s3-blob-store.js';
import { MemoryVersionedS3Client } from './s3-blob-store.test-support.js';

const householdId = '00000000-0000-7000-8000-000000000011';
const otherHouseholdId = '00000000-0000-7000-8000-000000000012';
const source = {
  documentType: 'asq3_report',
  householdId,
  reportId: '00000000-0000-7000-8000-000000000013',
  version: 3,
  sourceFingerprint: 'a'.repeat(64),
  sourceByteSize: 12,
} as const;
const inline = {
  source_kind: 'postgres',
  source_generation: 0,
  source_ciphertext: Buffer.from('synthetic'),
  backend_id: null,
  namespace_id: null,
  object_key: null,
  object_version: null,
  object_format: null,
  ciphertext_byte_length: null,
  ciphertext_sha256: null,
};

function transactionReturning(...rows: unknown[]) {
  return { query: vi.fn().mockResolvedValue({ rows }) };
}

describe('report source resolution', () => {
  it('reads inline bytes at the exact version without a storage binding', async () => {
    const transaction = transactionReturning(inline);
    await expect(resolveReportSourceCiphertext({ transaction, source })).resolves.toEqual(
      inline.source_ciphertext,
    );
    expect(transaction.query).toHaveBeenCalledWith(
      expect.stringContaining('pa_local_pilot_resolve_report_source'),
      [source.reportId, source.documentType, 3],
    );
  });

  it.each([
    [],
    [inline, inline],
    [{ ...inline, source_generation: 1 }],
    [{ ...inline, object_version: 'unexpected' }],
    [{ ...inline, source_kind: 'blob', source_generation: 1 }],
  ])('rejects an absent, ambiguous or mixed source', async (...rows) => {
    await expect(
      resolveReportSourceCiphertext({ transaction: transactionReturning(...rows), source }),
    ).rejects.toMatchObject({ code: 'FIELD_PROTECTION_INTEGRITY_FAILED' });
  });

  it('uses only the namespace owned by the household and fails on an unknown store', async () => {
    const store = new S3BlobStore(
      { backendId: 'test', namespaceId: randomUUID() },
      new MemoryVersionedS3Client(),
    );
    const read = vi
      .spyOn(store, 'read')
      .mockResolvedValue(Buffer.from('synthetic encrypted bytes'));
    const ref = {
      backendId: store.binding.backendId,
      namespaceId: store.binding.namespaceId,
      key: randomUUID(),
      version: 'exact-v3',
      format: 'PASQ1' as const,
      byteLength: 60,
      sha256: 'b'.repeat(64),
    };
    const row = {
      source_kind: 'blob',
      source_generation: 2,
      source_ciphertext: null,
      backend_id: ref.backendId,
      namespace_id: ref.namespaceId,
      object_key: ref.key,
      object_version: ref.version,
      object_format: ref.format,
      ciphertext_byte_length: ref.byteLength,
      ciphertext_sha256: ref.sha256,
    };
    const reader = new ReportSourceBlobReader([{ householdId, store }]);
    const transaction = transactionReturning(row);
    await expect(
      resolveReportSourceCiphertext({
        transaction,
        source: { ...source, householdId: otherHouseholdId },
        reader,
      }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    await expect(
      resolveReportSourceCiphertext({
        transaction: transactionReturning({ ...row, backend_id: 'unknown' }),
        source,
        reader,
      }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    await expect(resolveReportSourceCiphertext({ transaction, source })).rejects.toMatchObject({
      code: 'FIELD_PROTECTION_INTEGRITY_FAILED',
    });
    await expect(
      resolveReportSourceCiphertext({
        transaction: transactionReturning({ ...row, source_ciphertext: inline.source_ciphertext }),
        source,
        reader,
      }),
    ).rejects.toMatchObject({ code: 'FIELD_PROTECTION_INTEGRITY_FAILED' });
    expect(read).not.toHaveBeenCalled();
    await expect(resolveReportSourceCiphertext({ transaction, source, reader })).resolves.toEqual(
      Buffer.from('synthetic encrypted bytes'),
    );
    expect(read).toHaveBeenCalledExactlyOnceWith(ref);
    expect(
      () =>
        new ReportSourceBlobReader([
          { householdId, store },
          { householdId: otherHouseholdId, store },
        ]),
    ).toThrow();
  });
});
