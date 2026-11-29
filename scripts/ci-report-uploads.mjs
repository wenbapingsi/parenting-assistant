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
export async function verifyReportUploads({ request, wife, husband }, db, cleanup) {
  const base = '/v1/report-uploads';
  async function call(method, path, headers, payload, status = 200) {
    const result = await request(method, path, headers, payload);
    const data = JSON.parse(result.body);
    assert.equal(result.status, status, method + ' ' + path + ' ' + String(data.code ?? ''));
    return data;
  }
  await call('POST', '/v1/admin/document-parser-selection', husband, { parserId: 'docling_local' });
  for (const [kind, mime, bytes, corrupt] of [
    ['asq3_report', 'application/pdf', Buffer.from('%PDF-1.4\n%synthetic\n%%EOF'), false],
    ['child_health_exam', 'image/png', Buffer.from('89504e470d0a1a0a01', 'hex'), false],
    ['asq3_report', 'application/pdf', Buffer.from('%PDF-1.4\n%%EOF'), true],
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
      assert.ok((await call('GET', base, wife)).items.some((entry) => entry.id === id));
      assert.ok(!(await call('GET', base, husband)).items.some((entry) => entry.id === id));
      const reports = await db.query(
        'SELECT EXISTS(SELECT FROM local_pilot_asq3_reports WHERE id=$1) AS present',
        [reportId],
      );
      assert.equal(reports.rows[0].present, false);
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
