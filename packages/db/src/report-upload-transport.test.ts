import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import { NodeAes256GcmKeyringFieldProtector } from './node-field-protector.js';
import { decodeReportSource } from './report-source-codec.js';
import { ReportUploadGateway, prepareReportUpload } from './report-upload-transport.js';
import { MemoryVersionedS3Client } from './s3-blob-store.test-support.js';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
it('caps each signed PUT at both the database receipt deadline and ten minutes on the signer clock', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const gateway = ReportUploadGateway.withS3(
      {
        namespaceId: randomUUID(),
        signingKey: randomBytes(32),
        publicOrigin: 'https://uploads.example',
        webOrigin: 'https://family.example',
      },
      new MemoryVersionedS3Client(),
    );
    const ticket = { stageKey: randomUUID(), plainLength: 1, cipherSha256: hash(Buffer.alloc(17)) };
    const sign = (offset: number) =>
      gateway.sign({
        ...ticket,
        ticketExpiresAt: new Date(now + offset).toISOString(),
      });
    const capped = sign(600_250);
    expect(capped.expiresAt).toBe(new Date(now + 600_000).toISOString());
    expect(capped.url).toBe(sign(600_000).url);
    const short = sign(5_000);
    expect(short.expiresAt).toBe(new Date(now + 5_000).toISOString());
    expect(short.url).not.toBe(capped.url);
    expect(() => sign(0)).toThrow();
    expect(() => sign(-1)).toThrow();
  } finally {
    clock.mockRestore();
  }
});

it('honors the browser PUT and exact-version contract and drains the real staging writer before cleanup', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const options = {
    namespaceId: randomUUID(),
    signingKey: randomBytes(32),
    webOrigin: 'https://family.example',
    publicOrigin: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
  };
  const store = new MemoryVersionedS3Client();
  const client = ReportUploadGateway.withS3(options, store);
  server.on('request', ReportUploadGateway.withS3(options, store).handle);
  const body = randomBytes(64),
    expiry = Date.now() + 300_000;
  const ticket = {
    stageKey: randomUUID(),
    plainLength: body.length - 16,
    cipherSha256: hash(body),
    ticketExpiresAt: new Date(expiry).toISOString(),
  };
  const pending = { ...ticket, stageKey: randomUUID() };
  const { url, headers: required } = client.sign(ticket);
  const headers = { ...required, origin: options.webOrigin };
  const put = (extra: Record<string, string> = {}, target = url) =>
    fetch(target, { method: 'PUT', headers: { ...headers, ...extra }, body });
  try {
    const preflight = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        origin: options.webOrigin,
        'access-control-request-method': 'PUT',
        'access-control-request-headers': Object.keys(required).join(','),
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull();
    expect((await put({ cookie: 'fixture=1' })).status).toBe(400);
    expect((await put({ 'if-none-match': 'different' })).status).toBe(400);
    expect((await put({ origin: 'https://wrong.example' })).status).toBe(400);
    expect(await client.status(ticket)).toBeUndefined();
    expect((await put()).status).toBe(201);
    expect((await put()).status).toBe(412);
    const version = await client.status(ticket);
    expect(await client.read(ticket, version!)).toEqual(body);
    expect(await client.reclaim(ticket, version)).toBe(false);
    const pendingUrl = client.sign(pending).url;
    const req = request(pendingUrl, {
      method: 'PUT',
      headers: { ...headers, 'content-length': body.length, expect: '100-continue' },
    });
    const accepted = once(req, 'continue');
    const finished = new Promise<IncomingMessage>((resolve, reject) => {
      req.once('response', resolve);
      req.once('error', reject);
    });
    req.flushHeaders();
    await accepted;
    req.write(body.subarray(0, 1));
    expect((await put({}, pendingUrl)).status).toBe(409);
    vi.spyOn(Date, 'now').mockReturnValue(expiry + 1);
    expect(await client.reclaim(pending)).toBe(false);
    req.end(body.subarray(1));
    const response = await finished;
    expect(response.statusCode).toBe(400);
    response.resume();
    expect(await client.reclaim(pending)).toEqual({ version: null });
    expect((await put({}, pendingUrl)).status).toBe(400);
    store.hasPendingPut = true;
    await expect(client.reclaim(ticket, version)).rejects.toThrow();
    expect(await client.status(ticket)).toBe(version);
    store.hasPendingPut = false;
    expect(await client.reclaim(ticket, version)).toEqual({ version });
    expect(await client.status(ticket)).toBeUndefined();
  } finally {
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('authenticates the full encrypted original, the operation AAD, and the claimed media before sealing a PASQ1 source', async () => {
  const key = randomBytes(32),
    iv = randomBytes(12),
    plain = Buffer.from('%PDF-1.7\nfixture\n');
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'test',
    fingerprintKeyId: 'test',
    keys: [{ keyId: 'test', masterKey: randomBytes(32) }],
  });
  const intake = {
    operationId: randomUUID(),
    documentType: 'child_health_exam' as const,
    mediaType: 'application/pdf' as const,
    plainLength: plain.length,
    householdId: '00000000-0000-7000-8000-000000000001',
    reportId: '00000000-0000-7000-8000-000000000002',
    iv: iv.toString('base64url'),
  };
  const encrypt = (media: string) => {
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(
      Buffer.from(
        JSON.stringify([
          'report-upload-v1',
          intake.operationId,
          intake.documentType,
          media,
          plain.length,
        ]),
      ),
    );
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  };
  try {
    const bytes = encrypt(intake.mediaType);
    const result = await prepareReportUpload(
      protector,
      { ...intake, cipherSha256: hash(bytes) },
      key.toString('base64url'),
      bytes,
    );
    expect(
      Buffer.from(
        await decodeReportSource(
          protector,
          { ...intake, sourceByteSize: plain.length, sourceFingerprint: result.sourceFingerprint },
          result.plannedCiphertext,
        ),
      ),
    ).toEqual(plain);
    await expect(
      prepareReportUpload(
        protector,
        { ...intake, operationId: randomUUID(), cipherSha256: hash(bytes) },
        key.toString('base64url'),
        bytes,
      ),
    ).rejects.toThrow();
    const wrong = encrypt('image/png');
    await expect(
      prepareReportUpload(
        protector,
        { ...intake, mediaType: 'image/png', cipherSha256: hash(wrong) },
        key.toString('base64url'),
        wrong,
      ),
    ).rejects.toThrow();
  } finally {
    protector.dispose();
    key.fill(0);
  }
});
