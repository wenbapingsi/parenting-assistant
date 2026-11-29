import { createDecipheriv, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const script = new Script(
  await readFile(new URL('../public/real-text-alpha/report-upload.js', import.meta.url), 'utf8'),
);
const gateway = 'https://upload.example.test';
const receiptId = '00000000-0000-7000-8000-000000000031';
const otherReceiptId = '00000000-0000-7000-8000-000000000032';
const base = '/pilot/v1/report-uploads';
const example = new File(['%PDF-1.4\nSynthetic report'], 'private-name.pdf', {
  type: 'application/pdf',
});

interface Form {
  documentType: string;
  mediaType: string;
  operationId: string;
  plainLength: number;
  key: string;
  iv: string;
  cipherSha256: string;
  backgroundPrefillConsent: boolean;
}
type Api = (
  url: string,
  options: { method: string; signal: AbortSignal; body?: string; headers: Record<string, string> },
) => Promise<object>;
type Put = (
  url: string,
  options: {
    body: Uint8Array;
    signal: AbortSignal;
    headers: Record<string, string>;
    credentials: string;
    redirect: string;
    referrerPolicy: string;
  },
) => Promise<{ status: number }>;
interface Client {
  upload(file: File, type: string): Promise<{ status: string }>;
  resume(id: string): Promise<{ status: string }>;
  cancel(id: string): Promise<{ status: string }>;
  ownsReceipt(type: string, file: File, id: string): boolean;
  reset(): void;
}
function client(requestJson: Api, fetch: Put): Client {
  // Execute the shipped classic script with the browser globals used by the console.
  const context = {
    URL,
    TextEncoder,
    crypto: globalThis.crypto,
    AbortController,
    AbortSignal,
    btoa,
    fetch,
    location: { origin: 'https://family.example.test' },
    createReportUploadClient: undefined as undefined | ((config: object) => Client),
  };
  script.runInNewContext(context);
  return context.createReportUploadClient!({
    requestJson,
    csrf: () => 'family-csrf',
    uploadOrigin: gateway,
  });
}
function issued(form: Form, origin = gateway) {
  return {
    id: receiptId,
    status: 'issued',
    upload: {
      url: origin + '/put/synthetic',
      headers: {
        'content-type': 'application/octet-stream',
        'if-none-match': '*',
        'x-amz-checksum-sha256': Buffer.from(form.cipherSha256, 'hex').toString('base64'),
      },
    },
  };
}
describe('browser report upload transport', () => {
  it('uses one authenticated envelope across retries and keeps family credentials away from the signed PUT', async () => {
    const forms: Form[] = [];
    let uploaded = false,
      confirmed = false;
    const api: Api = async (url, opts) => {
      if (opts.method !== 'GET') expect(opts.headers['x-csrf-token']).toBe('family-csrf');
      if (url === base) {
        forms.push(JSON.parse(opts.body!) as Form);
        if (forms.length === 1) throw new Error('issue receipt lost');
        return issued(forms[1]!);
      }
      if (url === base + '/' + receiptId + '/confirm') {
        confirmed = true;
        throw new Error('confirmation receipt lost');
      }
      expect(url).toBe(base + '/' + receiptId);
      return { id: receiptId, status: confirmed ? 'confirmed' : 'issued', uploaded };
    };
    const put = vi.fn<Put>(async (url, opts) => {
      expect(url).toBe(gateway + '/put/synthetic');
      const form = forms[1]!;
      expect(opts).toMatchObject({
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      expect(opts.headers).toEqual(issued(form).upload.headers);
      expect(form.backgroundPrefillConsent).toBe(true);
      expect(JSON.stringify(form)).not.toContain('private-name');
      const bytes = Buffer.from(opts.body);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(form.cipherSha256);
      const decoder = createDecipheriv(
        'aes-256-gcm',
        Buffer.from(form.key, 'base64url'),
        Buffer.from(form.iv, 'base64url'),
      );
      decoder.setAAD(
        Buffer.from(
          JSON.stringify([
            'report-upload-v1',
            form.operationId,
            form.documentType,
            form.mediaType,
            form.plainLength,
          ]),
        ),
      );
      decoder.setAuthTag(bytes.subarray(-16));
      expect(Buffer.concat([decoder.update(bytes.subarray(0, -16)), decoder.final()])).toEqual(
        Buffer.from(await example.arrayBuffer()),
      );
      uploaded = true;
      throw new Error('PUT receipt lost');
    });
    const c = client(api, put);
    await expect(c.upload(example, 'asq3_report')).rejects.toThrow('issue receipt lost');
    expect(c.ownsReceipt('asq3_report', example, receiptId)).toBe(false);

    await expect(c.upload(example, 'asq3_report')).rejects.toThrow('confirmation receipt lost');
    const sameNameAndBytes = new File([example], example.name, { type: example.type });
    expect(c.ownsReceipt('asq3_report', example, receiptId)).toBe(true);
    expect(c.ownsReceipt('asq3_report', sameNameAndBytes, receiptId)).toBe(false);
    expect(c.ownsReceipt('asq3_report', example, otherReceiptId)).toBe(false);
    expect(c.ownsReceipt('child_health_exam', example, receiptId)).toBe(false);
    await expect(c.upload(example, 'asq3_report')).resolves.toMatchObject({ status: 'confirmed' });
    c.reset();
    expect(c.ownsReceipt('asq3_report', example, receiptId)).toBe(false);
    expect(forms).toHaveLength(2);
    expect(forms[0]).toEqual(forms[1]);
    expect(put).toHaveBeenCalledOnce();
  });

  it('keeps the outstanding file binding until cancellation of its own receipt succeeds', async () => {
    let failCancellation = true;
    const c = client(
      async (url, options) => {
        if (url === base) return issued(JSON.parse(options.body!) as Form);
        if (options.method === 'DELETE') {
          if (url.endsWith(receiptId) && failCancellation) throw new Error('cancel failed');
          return { status: 'cancelled' };
        }
        throw new Error('confirm receipt lost');
      },
      async () => ({ status: 201 }),
    );
    await expect(c.upload(example, 'asq3_report')).rejects.toThrow('confirm receipt lost');
    await c.cancel(otherReceiptId);
    expect(c.ownsReceipt('asq3_report', example, receiptId)).toBe(true);
    await expect(c.cancel(receiptId)).rejects.toThrow('cancel failed');
    expect(c.ownsReceipt('asq3_report', example, receiptId)).toBe(true);
    failCancellation = false;
    await c.cancel(receiptId);
    expect(c.ownsReceipt('asq3_report', example, receiptId)).toBe(false);
  });

  it('can resume after reopening without possessing the file or a signed URL', async () => {
    const api = vi.fn<Api>(async (_url, opts) =>
      opts.method === 'GET' ? { status: 'issued', uploaded: true } : { status: 'confirmed' },
    );
    const put = vi.fn<Put>();
    await expect(client(api, put).resume(receiptId)).resolves.toMatchObject({
      status: 'confirmed',
    });
    expect(api.mock.calls.map(([url, opts]) => [opts.method, url])).toEqual([
      ['GET', base + '/' + receiptId],
      ['POST', base + '/' + receiptId + '/confirm'],
    ]);
    expect(put).not.toHaveBeenCalled();
  });
  it('refuses a ticket for a different origin before sending bytes', async () => {
    const put = vi.fn<Put>();
    const c = client(
      async (_url, opts) => issued(JSON.parse(opts.body!) as Form, 'https://other.example.test'),
      put,
    );
    await expect(c.upload(example, 'child_health_exam')).rejects.toThrow('上传地址');
    expect(put).not.toHaveBeenCalled();
  });
  it('discards an old session even if its in-flight ticket arrives after reset', async () => {
    let release!: () => void, started!: () => void;
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const put = vi.fn<Put>();
    const c = client(async (_url, opts) => {
      started();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return issued(JSON.parse(opts.body!) as Form);
    }, put);
    const sent = c.upload(example, 'child_health_exam');
    await waiting;
    c.reset();
    release();
    await expect(sent).rejects.toThrow();
    expect(put).not.toHaveBeenCalled();
  });
});
