import { text as readText } from 'node:stream/consumers';
import { syntheticDoclingReport } from './test-support/report-review-docling.js';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeAes256GcmKeyringFieldProtector, type Queryable } from '@parenting-assistant/db';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import { reportReviewContext } from '@parenting-assistant/db/report-review-context';
import {
  encodeReportChunks,
  reportSourceContext,
  reportSourceFingerprint,
} from '@parenting-assistant/db/report-source-codec';
import { DoclingRawDocumentProvider } from '@parenting-assistant/providers';
import { describe, expect, it, vi } from 'vitest';
import { type LocalReportPrefillInput, parseLocalReportPrefill } from './local-report-prefill.js';
import { processLocalReportReview } from './local-report-prefill-service.js';
import { serveLocalReportReviewSocket } from './local-report-prefill-socket.js';

const input: LocalReportPrefillInput = {
  documentType: 'asq3_report',
  bytes: new TextEncoder().encode('%PDF-1.7\nsynthetic\n%%EOF'),
  mimeType: 'application/pdf',
  correlationId: 'test-local-prefill',
  signal: new AbortController().signal,
};
const unrelatedText = '无关的合成备注不应出现在候选中';
const asq = ['ASQ-3 20月龄信息汇总', '沟通 50 高于界值', unrelatedText];
const health = ['儿童健康检查记录', '身长 88.5 cm', unrelatedText];

const docling = (lines: readonly string[]) =>
  new DoclingRawDocumentProvider({ testOnlyFetch: async () => syntheticDoclingReport(lines) });

describe('local report prefill', () => {
  it.each([
    ['asq3_report', asq, { path: 'domains.communication.score', value: 50, page: 1 }],
    ['child_health_exam', health, { path: 'measurements.heightCm', value: 88.5, page: 1 }],
  ] as const)(
    'extracts only reviewable business values from %s',
    async (documentType, lines, expected) => {
      const result = await parseLocalReportPrefill({ ...input, documentType }, docling(lines));
      expect(result.outcome).toBe('matched');
      expect(result.fields).toContainEqual(expected);
      for (const field of result.fields) {
        expect(Object.keys(field).every((key) => ['path', 'value', 'page'].includes(key))).toBe(
          true,
        );
      }
      for (const line of lines) expect(JSON.stringify(result)).not.toContain(line);
    },
  );

  it.each([
    ['asq3_report', health, 'type_mismatch'],
    ['child_health_exam', asq, 'type_mismatch'],
    ['child_health_exam', ['儿童健康检查记录', '身长 85 cm', '身长 90 cm'], 'no_fields'],
    ['asq3_report', ['幼儿园缴费通知', unrelatedText], 'no_fields'],
  ] as const)(
    'leaves mismatched or unsupported evidence for manual input',
    async (documentType, lines, outcome) => {
      await expect(
        parseLocalReportPrefill({ ...input, documentType }, docling(lines)),
      ).resolves.toEqual({
        outcome,
        fields: [],
      });
    },
  );

  it('propagates local parser failures and honors a cancelled request before parsing', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
    const provider = new DoclingRawDocumentProvider({ testOnlyFetch: fetcher });
    await expect(parseLocalReportPrefill(input, provider)).rejects.toThrow();
    await expect(
      parseLocalReportPrefill({ ...input, signal: AbortSignal.abort() }, provider),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

it('serves only lease coordinates, opens the exact object, and seals the fields for the published review version', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'pa-rv-')));
  const socketPath = join(dir, 's');
  const fieldProtector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'test',
    fingerprintKeyId: 'test',
    keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 47) }],
  });
  let channel: Awaited<ReturnType<typeof serveLocalReportReviewSocket>> | undefined;
  try {
    const root = join(dir, 'objects');
    await mkdir(root, { mode: 0o700 });
    const householdId = '00000000-0000-7000-8000-000000000001',
      reportId = '00000000-0000-7000-8000-000000000002',
      id = randomUUID(),
      memberId = '00000000-0000-7000-8000-000000000003';
    const store = await LocalFsBlobStore.open(root, {
      backendId: 'synthetic',
      namespaceId: randomUUID(),
    });
    const chunk = await fieldProtector.protectString(
      Buffer.from(input.bytes).toString('base64url'),
      reportSourceContext(input.documentType, householdId, reportId, 0),
    );
    const container = encodeReportChunks([chunk], input.bytes.length);
    const ref = await store.put(store.prepare('PASQ1', container), container);
    const source = {
      id,
      reportId,
      householdId,
      memberId,
      documentType: input.documentType,
      plainLength: input.bytes.length,
      mediaType: input.mimeType,
      sourceFingerprint: await reportSourceFingerprint(
        fieldProtector,
        input.documentType,
        input.bytes,
      ),
      ...store.binding,
      finalKey: ref.key,
      finalVersion: ref.version,
      finalLength: ref.byteLength,
      finalSha256: ref.sha256,
      reviewVersion: 1,
    };
    const job = { jobId: randomUUID(), attempt: 1, leaseToken: randomUUID(), sourceVersion: 1 };
    const lease = [job.jobId, 1, job.leaseToken, 1];
    const pgResult = { command: 'SELECT', rowCount: 1, oid: 0, fields: [] };
    const query = vi.fn(async (sql: string, args: unknown[]) => {
      if (sql.includes('pa_review_source'))
        return { ...pgResult, rows: [{ source: args[2] === job.leaseToken ? source : null }] };
      expect(sql).toContain('pa_review_complete');
      expect(args.slice(0, 6)).toEqual([...lease, 1, 'matched']);
      const decoded = await fieldProtector.revealString(
        args[6] as Uint8Array,
        reportReviewContext(householdId, memberId, id, 2),
      );
      expect(JSON.parse(decoded)).toContainEqual({
        path: 'domains.communication.score',
        value: 50,
        page: 1,
      });
      expect(decoded).not.toContain(unrelatedText);
      return { ...pgResult, rows: [{ ok: true }] };
    });
    const service = {
      pool: { query } as Queryable,
      householdId,
      store,
      fieldProtector,
      provider: docling(asq),
    };
    const binding = {
      databaseHost: '127.0.0.1',
      databasePort: 5432,
      databaseName: 'family_test',
      schemaName: 'family_test_schema',
    };
    const pushCutoffFingerprint = 'e'.repeat(64);
    const pushClaimScope = {
      householdId,
      environment: 'sandbox' as const,
      topic: 'test.reminders',
    };
    const writerConfig = {
      ...binding,
      fieldProtector,
      householdId,
      store,
      pushCutoffFingerprint,
      pushClaimScope,
    };
    const dispatch = vi.fn(async () => {});
    channel = await serveLocalReportReviewSocket(
      socketPath,
      writerConfig,
      (inputJob, signal) => processLocalReportReview(service, inputJob, signal),
      dispatch,
    );
    expect((await lstat(socketPath)).mode & 0o7777).toBe(0o600);
    const call = (
      path: string,
      payload?: Record<string, unknown>,
      fingerprint = pushCutoffFingerprint,
    ) =>
      new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
        const body = payload && JSON.stringify(payload);
        const req = request(
          {
            socketPath,
            path,
            method: body ? 'POST' : 'GET',
            ...(body && {
              headers: {
                'content-type': 'application/json',
                'x-pa-push-cutoff': fingerprint,
                'content-length': Buffer.byteLength(body),
              },
            }),
          },
          (res) => {
            readText(res).then((body) => resolve({ status: res.statusCode, body }), reject);
          },
        );
        req.once('error', reject).end(body);
      });
    const identity = await call('/binding');
    expect(identity.status).toBe(200);
    expect(JSON.parse(identity.body)).toEqual({
      ...binding,
      pushCutoffFingerprint,
      pushClaimScope,
    });
    const push = { ...job, operationId: randomUUID(), targetId: randomUUID() };
    expect((await call('/dispatch-reminder', push, 'a'.repeat(64))).status).toBe(400);
    expect((await call('/dispatch-reminder', job)).status).toBe(400);
    expect(
      (await call('/dispatch-reminder', { ...push, deviceToken: 'not accepted' })).status,
    ).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
    expect(await call('/dispatch-reminder', push)).toEqual({ status: 204, body: '' });
    expect(dispatch).toHaveBeenCalledWith(push, expect.any(AbortSignal));
    const post = async (payload: Record<string, unknown>) => {
      const result = await call('/process', payload);
      expect(result.body).toBe('');
      return result.status;
    };
    expect(await post({ ...job, field: 'not allowed' })).toBe(400);
    expect(query).not.toHaveBeenCalled();
    expect(await post({ ...job, leaseToken: randomUUID() })).toBe(409);
    expect(await post(job)).toBe(204);
    source.finalVersion = randomUUID();
    expect(await post(job)).toBe(503);
    expect(query.mock.calls.filter(([sql]) => sql.includes('pa_review_complete'))).toHaveLength(1);
    await channel.close();
    channel = await serveLocalReportReviewSocket(socketPath, writerConfig, async () => false);
    expect(JSON.parse((await call('/binding')).body)).toEqual(binding);
    expect((await call('/dispatch-reminder', push)).status).toBe(400);
  } finally {
    await channel?.close();
    fieldProtector.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
