'use strict';

// Only the signed PUT uses the independent upload origin. Session and CSRF stay on the family API.
globalThis.createReportUploadClient = function createReportUploadClient({
  requestJson,
  csrf,
  sourceMimeType = (file) => file?.type,
  uploadOrigin = globalThis.document?.querySelector('meta[name="report-upload-origin"]')?.content,
}) {
  const base = '/pilot/v1/report-uploads';
  const uploads = new Map();
  let session = new globalThis.AbortController();
  const available = Boolean(
    uploadOrigin &&
    globalThis.crypto?.subtle &&
    typeof globalThis.crypto.randomUUID === 'function' &&
    typeof globalThis.AbortSignal?.any === 'function' &&
    typeof globalThis.AbortSignal.timeout === 'function',
  );
  const idPath = (id) => {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id))
      throw new Error('收件标识无效。');
    return base + '/' + id;
  };
  function withSession(signal) {
    return signal ? globalThis.AbortSignal.any([session.signal, signal]) : session.signal;
  }
  async function api(method, path, signal, body) {
    signal.throwIfAborted();
    const headers = method === 'GET' ? {} : { 'x-csrf-token': csrf() };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const result = await requestJson(path, {
      method,
      headers,
      signal,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    signal.throwIfAborted();
    return result;
  }
  const b64 = (bytes) => globalThis.btoa(String.fromCharCode(...bytes));
  const b64url = (bytes) =>
    b64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
  async function seal(file, documentType, signal) {
    if (!available) throw new Error('当前环境未启用后台上传。');
    if (!['child_health_exam', 'asq3_report'].includes(documentType))
      throw new Error('请选择支持的报告类型。');
    const mediaType = sourceMimeType(file);
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mediaType))
      throw new Error('请选择 PDF、JPEG 或 PNG 文件。');
    const plainLength = file.size;
    if (!Number.isSafeInteger(plainLength) || plainLength < 1 || plainLength > 8 * 1024 * 1024)
      throw new Error('文件需大于 0 字节且不超过 8 MiB。');
    const plain = new Uint8Array(await file.arrayBuffer());
    const crypto = globalThis.crypto;
    const operationId = crypto.randomUUID();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const raw = crypto.getRandomValues(new Uint8Array(32));
    try {
      signal.throwIfAborted();
      if (plain.byteLength !== plainLength) throw new Error('文件读取不完整，请重新选择。');
      const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [
        'encrypt',
      ]);
      const additionalData = new globalThis.TextEncoder().encode(
        JSON.stringify(['report-upload-v1', operationId, documentType, mediaType, plainLength]),
      );
      const bytes = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv, additionalData, tagLength: 128 },
          key,
          plain,
        ),
      );
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return {
        bytes,
        checksum: b64(digest),
        form: {
          operationId,
          documentType,
          mediaType,
          plainLength,
          cipherSha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
          key: b64url(raw),
          iv: b64url(iv),
          backgroundPrefillConsent: true,
        },
      };
    } finally {
      plain.fill(0);
      raw.fill(0);
    }
  }
  function signedTarget(ticket, checksum) {
    const target = new globalThis.URL(ticket.url);
    const headers = ticket.headers;
    if (
      target.origin !== uploadOrigin ||
      target.origin === globalThis.location.origin ||
      target.username ||
      target.password ||
      target.hash ||
      target.search ||
      !target.pathname.startsWith('/put/') ||
      headers?.['content-type'] !== 'application/octet-stream' ||
      headers['if-none-match'] !== '*' ||
      headers['x-amz-checksum-sha256'] !== checksum
    )
      throw new Error('上传地址或校验信息无效，请重新获取收件。');
    return target.href;
  }
  async function resume(id, callerSignal) {
    const signal = withSession(callerSignal);
    const item = await api('GET', idPath(id), signal);
    if (item.status === 'confirmed' || item.status === 'filed') return item;
    if (!item.uploaded || !['issued', 'planned'].includes(item.status))
      throw Object.assign(new Error('这份收件尚未收到可确认的文件；可以重试上传或取消收件。'), {
        status: 409,
      });
    return api('POST', idPath(id) + '/confirm', signal);
  }
  function discard(attempt) {
    attempt.controller.abort();
    attempt.material?.bytes.fill(0);
    attempt.material = null;
    if (uploads.get(attempt.documentType) === attempt) uploads.delete(attempt.documentType);
  }
  async function transfer(attempt, signal) {
    const { file, documentType } = attempt;
    if (attempt.id) {
      const latest = await api('GET', idPath(attempt.id), signal);
      if (latest.status === 'filed' || latest.status === 'confirmed') return latest;
      if (latest.status === 'expired' || latest.status === 'cancelled') {
        discard(attempt);
        throw new Error('这份收件已结束，可以重新上传。');
      }
      if (latest.uploaded) return api('POST', idPath(attempt.id) + '/confirm', signal);
    }
    if (!attempt.material) {
      const material = await seal(file, documentType, signal);
      if (signal.aborted) {
        material.bytes.fill(0);
        signal.throwIfAborted();
      }
      attempt.material = material;
    }
    signal.throwIfAborted();
    const { form, bytes, checksum } = attempt.material;
    const issued = await api('POST', base, signal, form);
    idPath(issued.id);
    attempt.id = issued.id;
    if (issued.status === 'confirmed' || issued.status === 'filed') return issued;
    if (issued.status === 'planned') return resume(issued.id, signal);
    if (issued.status !== 'issued' || !issued.upload) {
      discard(attempt);
      throw new Error('收件无法继续，请重新上传。');
    }
    const target = signedTarget(issued.upload, checksum);
    let sent = false;
    try {
      const response = await globalThis.fetch(target, {
        method: 'PUT',
        mode: 'cors',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: {
          'content-type': 'application/octet-stream',
          'if-none-match': '*',
          'x-amz-checksum-sha256': checksum,
        },
        body: bytes,
        signal: globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(60_000)]),
      });
      sent = response.status === 201;
    } catch {
      signal.throwIfAborted();
    }
    if (!sent) return resume(issued.id, signal);
    return api('POST', idPath(issued.id) + '/confirm', signal);
  }
  function upload(file, documentType, callerSignal) {
    let attempt = uploads.get(documentType);
    if (attempt?.file !== file || !attempt) {
      if (attempt) discard(attempt);
      attempt = {
        file,
        documentType,
        controller: new globalThis.AbortController(),
        material: null,
        id: null,
        pending: null,
      };
      uploads.set(documentType, attempt);
    }
    if (attempt.pending) return attempt.pending;
    const signal = globalThis.AbortSignal.any([
      withSession(callerSignal),
      attempt.controller.signal,
    ]);
    attempt.pending = transfer(attempt, signal)
      .then((result) => {
        attempt.material?.bytes.fill(0);
        attempt.material = null;
        return result;
      })
      .finally(() => {
        attempt.pending = null;
      });
    return attempt.pending;
  }
  function forgetId(id) {
    for (const attempt of uploads.values()) if (attempt.id === id) discard(attempt);
  }
  return Object.freeze({
    available,
    upload,
    resume,
    ownsReceipt(documentType, file, id) {
      const attempt = uploads.get(documentType);
      return Boolean(attempt?.id && attempt.id === id && attempt.file === file);
    },
    list: async (signal) => (await api('GET', base, withSession(signal))).items,
    get: (id, signal) => api('GET', idPath(id), withSession(signal)),
    review: (id, signal) => api('GET', idPath(id) + '/review', withSession(signal)),
    async save(id, body, signal) {
      const result = await api('POST', idPath(id) + '/draft', withSession(signal), body);
      forgetId(id);
      return result;
    },
    async cancel(id, signal) {
      const result = await api('DELETE', idPath(id), withSession(signal));
      forgetId(id);
      return result;
    },
    forget(documentType) {
      const attempt = uploads.get(documentType);
      if (attempt) discard(attempt);
    },
    reset() {
      session.abort();
      for (const attempt of uploads.values()) discard(attempt);
      session = new globalThis.AbortController();
    },
  });
};
