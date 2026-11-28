import { chmod, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { expect, it, vi } from 'vitest';
import { NodeAes256GcmKeyringFieldProtector } from './node-field-protector.js';
import { UnixReportObjectWriter, serveReportObjectSocket } from './report-object-socket.js';
import type { Queryable } from './index.js';
import type { ReportObjectIntent } from './report-object-writes.js';

it('authenticates the private stage and its receipt against the same database, namespace, root and keyring', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'pa-w-')));
  const fieldProtector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'test',
    fingerprintKeyId: 'test',
    keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 87) }],
  });
  const options = {
    socketPath: join(dir, 's'),
    root: join(dir, 'objects'),
    databaseHost: '127.0.0.1',
    databasePort: 5432,
    databaseName: 'test_db',
    schemaName: 'test_schema',
    householdId: '01000000-0000-7000-8000-000000000001',
    backendId: 'test',
    namespaceId: '01000000-0000-4000-8000-000000000001',
    fieldProtector,
  };
  let close: (() => Promise<void>) | undefined;
  try {
    await mkdir(options.root, { mode: 0o700 });
    const stored = Buffer.from('synthetic reserved ciphertext');
    const reserve = vi
      .fn<(_intent: ReportObjectIntent, _bytes: Uint8Array) => Promise<Uint8Array>>()
      .mockResolvedValue(stored);
    ({ close } = await serveReportObjectSocket(options, { reserve }));
    const client = await UnixReportObjectWriter.connect(options);
    await expect(
      UnixReportObjectWriter.connect({ ...options, databasePort: 5433 }),
    ).rejects.toThrow('BLOB_STORE_UNAVAILABLE');
    const other = join(dir, 'other');
    await mkdir(other, { mode: 0o700 });
    await expect(UnixReportObjectWriter.connect({ ...options, root: other })).rejects.toThrow(
      'BLOB_STORE_UNAVAILABLE',
    );
    const txn = vi.fn().mockResolvedValue({});
    const transaction = { query: txn } as Queryable;
    const input = {
      householdId: options.householdId,
      reportId: '01000000-0000-7000-8000-000000000002',
      memberId: '01000000-0000-7000-8000-000000000003',
      documentType: 'asq3_report' as const,
      sourceFingerprint: 'synthetic-test-fingerprint',
      sourceByteSize: 2,
      expectedVersion: 0,
      sourceMediaType: 'application/pdf',
      envelope: 'private report notes',
    };
    expect(
      await client.stage(transaction, input, Buffer.from('new synthetic encrypted bytes')),
    ).toEqual(stored);
    const intent = reserve.mock.calls[0]?.[0];
    expect(intent).toBeDefined();
    expect(intent).not.toHaveProperty('envelope');
    expect(txn.mock.calls[0]?.[1]).toEqual([intent?.id, intent?.digest]);
    const rejected = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          socketPath: options.socketPath,
          path: '/stage',
          method: 'POST',
          headers: { 'content-length': '0', 'x-report-meta': 'AA', 'x-report-proof': 'forged' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(rejected).toBe(400);
    expect(reserve).toHaveBeenCalledTimes(1);
    await chmod(options.socketPath, 0o666);
    await expect(client.stage(transaction, input, stored)).rejects.toThrow(
      'BLOB_STORE_UNAVAILABLE',
    );
    expect(txn).toHaveBeenCalledTimes(1);
    await close();
    close = undefined;
    await expect(client.stage(transaction, input, stored)).rejects.toThrow(
      'BLOB_STORE_UNAVAILABLE',
    );
    expect(txn).toHaveBeenCalledTimes(1);
  } finally {
    if (close) await close();
    fieldProtector.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
