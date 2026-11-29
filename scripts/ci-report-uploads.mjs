import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { reportInputs } from './ci-host-transfer-business.mjs';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { origin, reservePort, startProcess } from './ci-managed-pilot-redeployment.mjs';

export async function uploadListener(dir, namespaceId) {
  const root = join(dir, 'upload-stage'),
    configDir = join(dir, 'upload-settings');
  await mkdir(root, { mode: 0o700 });
  await mkdir(configDir, { mode: 0o700 });
  const listenPort = await reservePort();
  const path = join(configDir, 'gateway.json');
  await writeFile(
    path,
    JSON.stringify({
      root,
      namespaceId,
      webOrigin: origin,
      publicOrigin: 'http://127.0.0.1:' + listenPort,
      listenPort,
      signingKey: randomBytes(32).toString('base64url'),
    }),
    { mode: 0o600 },
  );
  return {
    path,
    listener: await startProcess(
      ['scripts/report-upload-gateway.mjs'],
      { PA_REPORT_UPLOAD_CONFIG: path },
      'REPORT_UPLOAD_LISTENER_READY',
    ),
  };
}
function encrypt(documentType, mediaType, plain, corrupt = false) {
  const operationId = randomUUID(),
    key = randomBytes(32),
    iv = randomBytes(12),
    plainLength = plain.length;
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(
    Buffer.from(
      JSON.stringify(['report-upload-v1', operationId, documentType, mediaType, plainLength]),
    ),
  );
  const bytes = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  if (corrupt) bytes[bytes.length - 1] ^= 1;
  const form = {
    operationId,
    documentType,
    mediaType,
    plainLength,
    cipherSha256: createHash('sha256').update(bytes).digest('hex'),
    key: key.toString('base64url'),
    iv: iv.toString('base64url'),
    backgroundPrefillConsent: true,
  };
  return { form, bytes };
}
export async function processReview(worker, readStatus) {
  const target = new URL(worker.workerUrl);
  target.password = '';
  const env = {
    ...(worker.transfer && {
      NODE_ENV: 'test',
      PA_REPORT_REVIEW_PUSH_MOCK: 'true',
      PA_HOST_TRANSFER_CUTOFF: worker.transfer.token,
    }),
    PA_WORKER_ENABLED: 'true',
    PA_WORKER_DATABASE_URL: worker.workerUrl,
    PA_WORKER_SCHEMA: worker.schema,
    PA_WORKER_DATABASE: target.pathname.slice(1),
    PA_WORKER_ROLE: target.username,
    PA_REPORT_REVIEW_SOCKET: worker.socketPath,
  };
  assert.equal(
    spawnSync(process.execPath, ['apps/worker/dist/index.js'], { env, timeout: 5000 }).status,
    1,
  );
  const child = spawn(
    process.execPath,
    [
      'scripts/report-review-worker.mjs',
      worker.transfer ? 'transfer' : 'deployment',
      target.href,
      worker.schema,
      ...(worker.transfer ? [worker.transfer.config] : []),
    ],
    { env, stdio: 'ignore' },
  );
  const exited = once(child, 'exit');
  try {
    const deadline = globalThis.AbortSignal.timeout(15000);
    while (['queued', 'running'].includes(await readStatus())) {
      assert.equal(child.exitCode, null, 'worker must stay running');
      await delay(80, undefined, { signal: deadline });
    }
  } finally {
    child.kill('SIGTERM');
    await exited;
  }
}

export async function verifyReportUploads(
  { request, wife, husband },
  db,
  cleanup,
  worker,
  pushGeneration,
) {
  const base = '/v1/report-uploads';
  async function call(method, path, headers, payload, status = 200) {
    let result = await request(method, path, headers, payload);
    if (result.status === 429 && JSON.parse(result.body).code === 'rate_limited') {
      const seconds = Number(result.headers['retry-after'] ?? 60);
      assert.ok(Number.isInteger(seconds) && seconds >= 0 && seconds <= 60);
      await delay(1000 * seconds + 100);
      result = await request(method, path, headers, payload);
    }
    const data = JSON.parse(result.body);
    assert.equal(result.status, status, method + ' ' + path + ' ' + String(data.code ?? ''));
    return data;
  }
  await call('POST', '/v1/admin/document-parser-selection', husband, { parserId: 'docling_local' });
  for (const [kind, mime, bytes, corrupt] of [
    ['asq3_report', 'application/pdf', Buffer.from('%PDF-1.4\n%synthetic\n%%EOF'), false],
    ['child_health_exam', 'image/png', Buffer.from('89504e470d0a1a0a01', 'hex'), false],
    ['asq3_report', 'application/pdf', Buffer.from('%PDF-1.4\n%%EOF'), true],
    ['asq3_report', 'application/pdf', Buffer.from('%PDF-1.4\n%cancel\n%%EOF'), false],
  ]) {
    const specimen = encrypt(kind, mime, bytes, corrupt);
    if (kind === 'child_health_exam') {
      await call(
        'POST',
        base,
        wife,
        { ...specimen.form, operationId: '00000000-0000-4000-8000-00000000000A' },
        400,
      );
    }
    const { id, upload, reportId, ticketExpiresAt } = await call('POST', base, wife, specimen.form);
    assert.ok(
      Date.now() < Date.parse(upload.expiresAt) &&
        Date.parse(upload.expiresAt) <= Date.parse(ticketExpiresAt),
    );
    const item = base + '/' + id;
    assert.equal((await call('POST', base, wife, specimen.form)).id, id);
    await call('POST', base, wife, { ...specimen.form, plainLength: bytes.length + 1 }, 409);
    await call('GET', item, husband, undefined, 404);
    await call('POST', item + '/confirm', wife, undefined, 409);
    const put = () =>
      globalThis.fetch(upload.url, {
        method: 'PUT',
        headers: { ...upload.headers, origin },
        body: specimen.bytes,
      });
    assert.equal((await put()).status, 201);
    // Ignore the first acknowledgement. Reopen the receipt, then replay the same ciphertext.
    assert.equal((await call('GET', item, wife)).uploaded, true);
    assert.equal((await put()).status, 412);
    if (corrupt) {
      await call('POST', item + '/confirm', wife, undefined, 400);
    } else {
      const confirm = () => call('POST', item + '/confirm', wife);
      const [a, b] = await Promise.all([confirm(), confirm()]);
      assert.equal(a.status, 'confirmed');
      assert.ok(a.jobId && a.jobId === b.jobId);
      assert.equal(a.sourceVersion, 1);
      assert.deepEqual(await confirm(), a);
      const jobs = await db.query(
        'SELECT id FROM local_pilot_jobs WHERE source_id=$1 AND kind=$2',
        [id, 'report_upload_parse'],
      );
      assert.deepEqual(jobs.rows, [{ id: a.jobId }]);
      assert.equal(
        (await call('GET', base, wife)).items.find((entry) => entry.id === id)?.jobStatus,
        'queued',
      );
      assert.ok(!(await call('GET', base, husband)).items.some((entry) => entry.id === id));
      const reports = await db.query(
        'SELECT EXISTS(SELECT FROM local_pilot_asq3_reports WHERE id=$1) AS present',
        [reportId],
      );
      assert.equal(reports.rows[0].present, false);
      if (!bytes.includes(Buffer.from('%cancel'))) {
        const before = await call('GET', item + '/review', wife);
        assert.equal(before.jobStatus, 'queued');
        await call('GET', item + '/review', husband, undefined, 404);
        await processReview(
          worker,
          async () =>
            (await db.query('SELECT status FROM local_pilot_jobs WHERE id=$1', [a.jobId])).rows[0]
              .status,
        );
        const result = await call('GET', item + '/review', wife);
        assert.equal(result.outcome, 'matched');
        assert.equal(result.jobStatus, 'succeeded');
        const reminders = await db.query(
          "SELECT target_id,source_version,status,attempt FROM local_pilot_jobs WHERE kind='report_review_push' AND source_id=$1",
          [id],
        );
        assert.deepEqual(reminders.rows, [
          {
            target_id: pushGeneration,
            source_version: result.reviewVersion,
            status: 'queued',
            attempt: 0,
          },
        ]);
        const summary = (await call('GET', base, wife)).items.find((entry) => entry.id === id);
        assert.deepEqual(summary, { ...a, jobStatus: 'succeeded' });
        assert.deepEqual(result, await call('GET', item + '/review', wife));
        const asq = kind === 'asq3_report';
        assert.ok(
          result.fields.some(
            (f) => f.path === (asq ? 'domains.communication.score' : 'measurements.heightCm'),
          ),
        );
        const fields = asq ? reportInputs[0].data.report : reportInputs[1].data.exam;
        const draft = {
          expectedReviewVersion: result.reviewVersion,
          documentType: kind,
          reviewedAgainstSource: true,
          fields,
        };
        const save = (body = draft) => call('POST', item + '/draft', wife, body);
        await call(
          'POST',
          item + '/draft',
          wife,
          { ...draft, expectedReviewVersion: before.reviewVersion },
          409,
        );
        await call('POST', item + '/draft', husband, draft, 404);
        const saved = await Promise.all([save(), save()]);
        assert.deepEqual(saved, [
          { documentType: kind, reportId },
          { documentType: kind, reportId },
        ]);
        await call(
          'POST',
          item + '/draft',
          wife,
          {
            ...draft,
            fields: { ...fields, ...(asq ? { notes: 'changed' } : { assessment: 'changed' }) },
          },
          409,
        );
        const after = await call('GET', item + '/review', wife);
        assert.equal(after.status, 'filed');
        assert.deepEqual(after.fields, []);
        const collection = '/v1/' + (asq ? 'asq3-reports' : 'health-exams');
        const list = await call('GET', collection, wife);
        const [record, ...duplicates] = list.reports.filter((o) => o.id === reportId);
        assert.deepEqual(duplicates, []);
        assert.equal(record.status, 'draft');
        assert.deepEqual(record[asq ? 'report' : 'exam'], fields);
        const source = await request('GET', collection + '/' + reportId + '/source', wife);
        assert.equal(source.status, 200);
        assert.deepEqual(source.body, bytes);
        continue;
      }
    }
    assert.equal((await call('DELETE', item, wife)).status, 'cancelled');
    assert.equal((await call('DELETE', item, wife)).status, 'cancelled');
    await cleanup();
    assert.equal(
      (
        await db.query(
          'SELECT count(*)::int n FROM local_pilot_report_upload_cleanup c JOIN local_pilot_report_uploads u ON c.object_key=u.final_key WHERE u.id=$1',
          [id],
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (await db.query('SELECT count(*)::int n FROM local_pilot_jobs WHERE source_id=$1', [id]))
        .rows[0].n,
      0,
    );
  }
}
