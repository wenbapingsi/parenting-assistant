// Runs only on a disposable PG17 family with a new browser profile and reserved loopback ports.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { origin } from './ci-managed-pilot-redeployment.mjs';
import { processReview } from './ci-report-uploads.mjs';

export async function withFixtureBrowser({ binary, dir, port, ca }, test) {
  const host = new URL(origin).hostname;
  const key = new X509Certificate(ca).publicKey.export({ type: 'spki', format: 'der' });
  const child = spawn(
    binary,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--no-proxy-server',
      '--disable-background-networking',
      '--user-data-dir=' + join(dir, 'chrome'),
      '--remote-debugging-pipe',
      '--host-resolver-rules=MAP ' +
        host +
        ' 127.0.0.1:' +
        port +
        ', EXCLUDE 127.0.0.1, EXCLUDE localhost, MAP * ~NOTFOUND',
      '--ignore-certificate-errors-spki-list=' + createHash('sha256').update(key).digest('base64'),
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const exited = once(child, 'exit');
  let next = 0,
    input = '';
  const pending = new Map();
  const events = new EventEmitter();
  const errors = [];
  child.stdio[4].setEncoding('utf8').on('data', (part) => {
    input += part;
    let boundary;
    while ((boundary = input.indexOf('\0')) !== -1) {
      const event = JSON.parse(input.slice(0, boundary));
      input = input.slice(boundary + 1);
      if (event.method === 'Network.responseReceived' && event.params.response.status >= 400)
        errors.push(
          event.params.response.status +
            ' ' +
            new URL(event.params.response.url).pathname.replace(/\/put\/.*/u, '/put/…'),
        );
      if (event.method === 'Runtime.exceptionThrown')
        errors.push(event.params.exceptionDetails.text);
      if (event.method === 'Network.loadingFailed')
        errors.push(event.params.blockedReason || event.params.errorText);
      if (event.method) events.emit(event.method, event.params);
      const reply = pending.get(event.id);
      if (!reply) continue;
      pending.delete(event.id);
      event.error ? reply.reject(new Error(event.error.message)) : reply.resolve(event.result);
    }
  });
  const command = async (method, params = {}, sessionId) => {
    const id = ++next;
    const reply = Promise.withResolvers();
    pending.set(id, reply);
    const timeout = setTimeout(
      () => reply.reject(new Error('Chrome timed out during ' + method)),
      20_000,
    );
    try {
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
      return await Promise.race([
        reply.promise,
        exited.then(() => {
          throw new Error('Chrome exited during ' + method);
        }),
      ]);
    } finally {
      pending.delete(id);
      clearTimeout(timeout);
    }
  };
  try {
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => command(method, params, sessionId);
    await send('Page.enable');
    await send('DOM.enable');
    await send('Network.enable');
    await send('Runtime.enable');
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (exceptionDetails)
        throw new Error(
          'Browser expression failed: ' + (result?.description ?? exceptionDetails.text),
        );
      return result.value;
    };
    const wait = async (expression, description, timeout = 20_000) => {
      const deadline = Date.now() + timeout;
      do {
        const value = await evaluate(expression);
        if (value) return value;
        await delay(100);
      } while (Date.now() < deadline);
      const status = await evaluate(
        `[...document.querySelectorAll('#connection-state,#provider-access-state,#member-governance-status,[data-provider-result="qwen"],#conversation-list-state,[data-stream-status],#chat-feed .is-error .message__bubble,#asq-access-state,#health-exam-access-state,#asq-background-status,#health-exam-background-status,#asq-form-status,#health-exam-form-status')].map(e=>e.id+'='+e.textContent).join(' / ')`,
      );
      assert.fail(
        'Browser timed out waiting for ' +
          description +
          '; ' +
          status +
          '; ' +
          errors.slice(-3).join(', '),
      );
    };
    const node = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
    const enabled = (selector) =>
      `((e)=>e && e.offsetWidth && !e.matches(':disabled'))(${node(selector)})`;
    const click = (selector, twice = false) =>
      wait(
        `((e)=>{if(!e || !e.offsetWidth || e.matches(':disabled')) return false;
          e.click(); ${twice ? 'e.click();' : ''} return true; })(${node(selector)})`,
        selector,
      );
    const change = async (selector, value) => {
      await wait(enabled(selector), selector);
      await evaluate(
        `((e,v)=>{e.value=v; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true}));})(${node(selector)},${JSON.stringify(value)})`,
      );
    };
    const file = async (selector, path) => {
      await wait(enabled(selector), selector);
      const { root } = await send('DOM.getDocument');
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      await send('DOM.setFileInputFiles', { nodeId, files: [path] });
    };
    const login = async (headers, route) => {
      const [name, value] = headers.cookie.split('=');
      const { success } = await send('Network.setCookie', {
        url: origin,
        name,
        value,
        secure: true,
        httpOnly: true,
        path: '/',
        sameSite: 'Strict',
      });
      assert.ok(success);
      await send('Page.navigate', { url: origin + '/#' + route });
      await wait(
        "document.querySelector('#connection-state')?.textContent === '会话已连接'",
        'restore session',
      );
    };
    const fixturePostResponse = async (
      pathname,
      submit,
      { status, drop = false, capturePostData = false, captureResponseBody = false } = {},
    ) => {
      await send('Fetch.enable', {
        patterns: [{ urlPattern: origin + pathname, requestStage: 'Response' }],
      });
      try {
        const pending = once(events, 'Fetch.requestPaused', {
          signal: globalThis.AbortSignal.timeout(20_000),
        });
        const [[response]] = await Promise.all([pending, submit()]);
        assert.equal(response.request.method, 'POST');
        if (status === undefined)
          assert.ok(response.responseStatusCode >= 200 && response.responseStatusCode < 300);
        else assert.equal(response.responseStatusCode, status);
        const postData = capturePostData
          ? (response.request.postData ??
            (await send('Network.getRequestPostData', { requestId: response.networkId })).postData)
          : undefined;
        const requestId = response.requestId;
        const captured = captureResponseBody
          ? await send('Fetch.getResponseBody', { requestId })
          : undefined;
        const responseBody = captured?.base64Encoded
          ? Buffer.from(captured.body, 'base64').toString('utf8')
          : captured?.body;
        if (drop) await send('Fetch.failRequest', { requestId, errorReason: 'ConnectionClosed' });
        else await send('Fetch.continueResponse', { requestId });
        return { postData, responseBody };
      } finally {
        await send('Fetch.disable');
      }
    };
    const dropConfirmResponse = (submit) =>
      fixturePostResponse('/pilot/v1/report-uploads/*/confirm', submit, { drop: true });
    await test({
      send,
      evaluate,
      wait,
      node,
      click,
      change,
      file,
      login,
      dropConfirmResponse,
      fixturePostResponse,
    });
  } finally {
    child.kill('SIGTERM');
    await exited;
  }
}

export async function verifyReportUploadBrowser(context) {
  const { family, dir, db, worker } = context;
  assert.equal(
    (
      await family.request('POST', '/v1/admin/document-parser-selection', family.husband, {
        parserId: 'docling_local',
      })
    ).status,
    200,
  );
  await withFixtureBrowser(context, async (ui) => {
    const { login, send, evaluate, wait, node, click, change, file, dropConfirmResponse } = ui;
    await login(family.wife, '/child/asq');
    await click('#asq-import-view-tab');
    assert.equal(
      await evaluate('isSecureContext && typeof crypto.subtle.encrypt === "function"'),
      true,
    );
    const fillAsq = async (stage, date) => {
      await change('#asq-stage', stage);
      await change('#asq-assessment-date', date);
      for (const domain of [
        'communication',
        'gross-motor',
        'fine-motor',
        'problem-solving',
        'personal-social',
      ]) {
        if (domain !== 'communication') await change('#asq-score-' + domain, '40');
        await change('#asq-result-' + domain, 'on_schedule');
      }
    };
    const go = async (route) => evaluate('location.hash=' + JSON.stringify('#/' + route));
    const reopen = async (route) => {
      await send('Page.navigate', { url: 'about:blank' });
      await wait("location.href === 'about:blank'", 'leave report page');
      await send('Page.navigate', { url: origin + '/#/child/' + route });
      await wait(
        "document.querySelector('#connection-state')?.textContent === '会话已连接'",
        'restore session',
      );
    };
    // The fixture parser classifies PDFs as ASQ and PNGs as health exams.
    const fixtures = [
      ['asq', 'pdf', 'matched'],
      ['health', 'png', 'matched'],
      ['asq', 'png', 'type_mismatch'],
    ];
    for (const [route, ext, outcome] of fixtures) {
      const asq = route === 'asq';
      const prefix = asq ? 'asq' : 'health-exam';
      const kind = asq ? 'asq3_report' : 'child_health_exam';
      const tab = asq ? '#asq-import-view-tab' : '#health-import-view-tab';
      const collection = asq ? '/v1/asq3-reports' : '/v1/health-exams';
      const report = (suffix) => '#' + prefix + '-' + suffix;
      const bytes =
        ext === 'pdf'
          ? Buffer.from('%PDF-1.4\n%synthetic browser ASQ\n%%EOF')
          : Buffer.concat([
              Buffer.from('89504e470d0a1a0a', 'hex'),
              Buffer.from('synthetic browser ' + kind),
            ]);
      const path = join(dir, prefix + '.' + ext);
      await writeFile(path, bytes, { mode: 0o600 });
      const field = asq ? '#asq-score-communication' : '#health-exam-height';
      const manual = asq ? '55' : '90';
      if (outcome === 'type_mismatch') {
        // Automated member switches and full page restores share the normal 60-request window.
        await delay(61_000);
        await reopen(route);
      } else await go('child/' + route);
      await click(tab);
      await file(report('source-file'), path);
      const lostConfirm = asq && outcome === 'matched';
      const status = node(report('background-status')) + '.textContent';
      const submit = () => click(report('background-upload'));
      if (lostConfirm) {
        await change('#asq-notes', '模拟回执丢失前的手工备注');
        await change(field, manual);
        await change(field, '');
        await dropConfirmResponse(submit);
        await wait(
          status + '.includes("后台上传未完成")',
          'server confirmation succeeded but response was lost',
        );
        await click(report('background-refresh'));
      } else {
        await submit();
        await wait(status + '.includes("正在等待解析")', 'confirmed receipt, ' + kind);
      }
      const row = (
        await db.query(
          "SELECT id,report_id,job_id FROM local_pilot_report_uploads WHERE document_type=$1 AND status='confirmed' AND plain_length=$2",
          [kind, bytes.length],
        )
      ).rows[0];
      assert.ok(row, 'confirmed receipt missing');
      const list = report('background-list');
      const open = list + ' [data-receipt-action="open"][data-receipt-id="' + row.id + '"]';
      if (lostConfirm) {
        await click(open);
        await wait(
          status + '.includes("正在等待解析")',
          'recover same receipt with no replacement prompt',
        );
        assert.equal(await evaluate(node('#asq-notes') + '.value'), '模拟回执丢失前的手工备注');
      } else await change(field, manual);
      await processReview(
        worker,
        async () =>
          (await db.query('SELECT status FROM local_pilot_jobs WHERE id=$1', [row.job_id])).rows[0]
            .status,
      );
      assert.equal(
        (
          await db.query('SELECT parse_outcome FROM local_pilot_report_uploads WHERE id=$1', [
            row.id,
          ])
        ).rows[0].parse_outcome,
        outcome,
      );
      if (outcome === 'type_mismatch') {
        await wait(status + '.includes("所选报告不符")', 'mismatch offers manual entry');
        assert.equal(await evaluate(node(field) + '.value'), manual);
        assert.equal(await evaluate(node('#asq-stage') + '.value'), '');
        await fillAsq('22', '2025-11-12');
        await click(report('reviewed-against-source'));
        assert.equal(await evaluate(node(report('save-button')) + '.disabled'), false);
        await go('assistant');
        await click('#logout-button');
        await wait(
          node('#connection-state') + '.textContent==="等待登录"',
          'log out with active receipt',
        );
        assert.equal(await evaluate(node(field) + '.value'), '');
        assert.equal(await evaluate('Boolean(' + node(open) + ')'), false);
        await send('Page.navigate', { url: 'about:blank' });
        await login(family.husband, '/child/asq');
        await click(tab);
        await wait(
          node(list) + '.textContent.includes("暂无待处理收件")',
          'second member has a separate inbox',
        );
        assert.equal(await evaluate(node(field) + '.value'), '');
        assert.equal(await evaluate('Boolean(' + node(open) + ')'), false);
        assert.equal(
          (await db.query('SELECT status FROM local_pilot_report_uploads WHERE id=$1', [row.id]))
            .rows[0].status,
          'confirmed',
        );
        // A fresh form still uses the existing synchronous file-and-draft flow.
        await file(report('source-file'), join(dir, 'asq.pdf'));
        await change(field, '45');
        await fillAsq('24', '2026-01-12');
        await change('#asq-notes', '浏览器合成普通录入');
        await click(report('reviewed-against-source'));
        await click(report('save-button'));
        await wait(
          node(report('report-list')) + '.textContent.includes("浏览器合成普通录入")',
          'synchronous ASQ draft in report library',
        );
        continue;
      }
      await wait(status + '.includes("项建议")', 'worker candidates applied');
      assert.equal(await evaluate(node(field) + '.value'), lostConfirm ? '' : manual);
      await reopen(route);
      await click(tab);
      await click(open);
      await wait(
        node(field) + '.value===' + JSON.stringify(asq ? '50' : '88.5'),
        'reopen persisted candidate',
      );
      await change(field, manual);
      if (asq) await fillAsq('20', '2025-09-15');
      else {
        await change('#health-exam-date', '2025-09-16');
        await change('#health-exam-age-months', '20');
        await change('#health-exam-weight', '12.2');
      }
      await change(asq ? '#asq-notes' : '#health-exam-assessment', '浏览器合成 ' + kind);
      await click(report('reviewed-against-source'));
      const draftCount = async () =>
        (await db.query('SELECT count(*)::int AS n FROM local_pilot_asq3_reports')).rows[0].n;
      const initialCount = await draftCount();
      await click(report('save-button'), true);
      const entry = report('report-list') + ' details[data-report-id="' + row.report_id + '"]';
      await wait(node(entry) + '?.open', 'saved draft opens in report library');
      assert.equal(await draftCount(), initialCount + 1);
      assert.equal(
        await evaluate('document.querySelectorAll(' + JSON.stringify(entry) + ').length'),
        1,
      );
      await click(
        entry + (asq ? ' [data-asq-action="edit"]' : ' [data-health-exam-action="edit"]'),
      );
      await wait(
        node(field) + '.offsetWidth && ' + node(field) + '.value===' + JSON.stringify(manual),
        'reopen edited draft',
      );
      const downloaded = await evaluate(
        `(async()=>{const res=await fetch(${JSON.stringify(collection + '/' + row.report_id + '/source')},{credentials:'same-origin'});return {status:res.status,bytes:Array.from(new Uint8Array(await res.arrayBuffer()))}})()`,
      );
      assert.equal(downloaded.status, 200);
      assert.deepEqual(Buffer.from(downloaded.bytes), bytes);
    }
  });
  process.stdout.write(
    'F4 browser: both report types, resume, manual edits, lost confirmation, idempotent drafts, originals, mismatch, account switch and synchronous save verified.\n',
  );
}
