// Real Chrome, HTTPS Web processes and PostgreSQL. Only the synthetic provider is substituted.
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withFixtureBrowser } from './ci-report-upload-browser.mjs';
import { chatBrowserProxy } from './fixtures/chat-browser-proxy.mjs';

const question = '怎样让亲子共读更有趣？';
const conclusion = '先让孩子选一页喜欢的图。';
const pending = '#chat-feed .message--assistant.is-pending';
const saved = '#chat-feed .message--assistant[data-request-id]';

export async function verifyChatBrowser(context) {
  const { dir, family, streamPort, jsonPort, db, ca } = context;
  const engine = join(dir, 'engine');
  const proxy = await chatBrowserProxy({
    ca,
    streamPort,
    key: await readFile(join(dir, 'keys', 'tls-private-key.pem')),
  });
  const release = () => writeFile(join(engine, 'preview.release'), '');
  const introducePreview = () => rm(join(engine, 'preview.release'), { force: true });
  const upstreamCalls = async () => (await readFile(join(engine, 'preview.called'))).length;
  const rows = async (id) =>
    Number(
      (await db.query('SELECT count(*) FROM local_pilot_turns WHERE conversation_id=$1', [id]))
        .rows[0].count,
    );
  try {
    await withFixtureBrowser({ ...context, port: proxy.port }, async (ui) => {
      const { login, wait, change, click, evaluate, node, send } = ui;
      const assistant = 'a[data-admin-route="assistant"]';
      const history = (id) => '#conversation-list [data-conversation-id="' + id + '"]';
      const byId = (id) => saved + '[data-request-id="' + id + '"]';
      const bubble = (selector) => node(selector + ' .message__bubble') + '?.textContent';
      const submit = async (text) => {
        await change('#message-input', text);
        await click('#send-button');
      };
      const assertCommitted = async (entry, { timeout = 10_000, turns = 1, attempts = 1 } = {}) => {
        const id = entry.opened.requestId;
        const selector = byId(id);
        await wait(
          node(selector + ' [data-feedback-control]'),
          'committed answer with feedback',
          timeout,
        );
        assert.equal(await evaluate(bubble(selector)), entry.terminal.turn.reply);
        assert.equal(await rows(entry.opened.conversationId), turns, 'expected durable turn count');
        assert.equal(
          proxy.submissions.filter((r) => r.id === entry.id).length,
          attempts,
          'one generation POST per deliberate submission',
        );
        return selector;
      };
      const beginPreview = async (fault) => {
        await click('#new-conversation-button');
        await introducePreview();
        proxy.next(fault);
        await submit(question);
        await wait(
          bubble(pending) + ' === ' + JSON.stringify(conclusion),
          'candidate before release',
          5500,
        );
        const entry = proxy.submissions.at(-1);
        assert.equal(entry.opened.mode, 'preview_allowed');
        assert.equal(entry.terminal, undefined);
        assert.equal(await rows(entry.opened.conversationId), 0);
        assert.equal(
          await evaluate(node(pending + ' [data-feedback-control]') + ' === null'),
          true,
        );
        assert.match(
          await evaluate(node(pending + ' [data-stream-status]') + '.textContent'),
          /生成中/u,
        );
        return entry;
      };
      const waitForReceipt = (entry) => {
        const hits = proxy.receipts.filter((r) => r.id === entry.id);
        assert.equal(hits.length, 1, 'one read-only lookup with the original request key');
        assert.equal(hits[0].status, 200);
      };

      const previewTest = '[data-provider-action="preview-test"]';
      const probeResult = '[data-provider-result="qwen"]';
      const releaseGovernance = proxy.holdNextResponse('/v1/member-governance');
      const releaseProbe = proxy.holdNextResponse('/v1/admin/generation-providers/qwen/test');
      try {
        await login(family.husband, '/settings');
        await wait(node(previewTest), 'configured Qwen preview test button');
        assert.equal(
          proxy.probes.length,
          0,
          'loading settings never contacts the provider automatically',
        );
        await click(previewTest);
        await wait(
          node(probeResult) + '.textContent.includes("正在发送")',
          'preview probe in progress',
        );
        // Permissions finish loading while the synthetic probe is in flight.
        releaseGovernance();
        await wait(node('#member-governance-body h3'), 'initial administrator permissions');
        releaseProbe();
        await wait(
          node(probeResult) + '?.classList.contains("is-success")',
          'Qwen preview verification result',
        );
        assert.match(await evaluate(node(probeResult) + '.textContent'), /验证成功/u);
      } catch (error) {
        const statuses = proxy.probes.map((p) => p.status ?? 'pending');
        throw new Error('Preview verification HTTP statuses: ' + JSON.stringify(statuses), {
          cause: error,
        });
      } finally {
        releaseGovernance();
        releaseProbe();
      }
      const knowledgeEndpoint = node('#knowledge-endpoint') + '.textContent';
      await wait(
        knowledgeEndpoint + ' === "http://127.0.0.1:23001"',
        'configured AnythingLLM address',
      );
      await change('#knowledge-engine', 'ragflow');
      assert.equal(await evaluate(knowledgeEndpoint), 'http://[::1]:29380');
      await change('#knowledge-engine', 'anythingllm');
      await click('a[data-admin-route="lab"]');
      await click('#refresh-runtime-dependencies-button');
      await wait(
        node('#runtime-dependency-list') + '.textContent.includes("http://127.0.0.1:25982")',
        'configured Docling readiness address',
      );
      assert.ok(
        (await evaluate(node('#runtime-dependency-list') + '.textContent')).includes(
          'http://127.0.0.1:23001',
        ),
      );
      await click(assistant);
      const ordinary = await beginPreview('slow');
      assert.equal(proxy.probes.length, 1, 'one explicit probe');
      assert.equal(proxy.probes[0].status, 200, 'admin verified synthetic Qwen preview');
      await release();
      const first = await assertCommitted(ordinary);
      assert.equal(ordinary.terminal.name, 'final');
      assert.equal(await upstreamCalls(), 1);
      await click(first + ' [data-feedback-control]');
      await wait(node(first + ' [aria-pressed="true"]'), 'feedback saved');
      process.stdout.write(
        'F5 browser: split UTF-8 preview visible before commit; saved answer and feedback verified.\n',
      );

      await writeFile(join(engine, 'preview.invalid'), '');
      const replaced = await beginPreview();
      await release();
      await assertCommitted(replaced);
      assert.equal(replaced.terminal.name, 'replace');
      assert.ok(!replaced.terminal.turn.reply.includes(conclusion));
      await rm(join(engine, 'preview.invalid'));

      for (const fault of ['lose-terminal', 'stall']) {
        const entry = await beginPreview(fault);
        const start = Date.now();
        await release();
        await assertCommitted(entry, { timeout: fault === 'stall' ? 34_000 : 10_000 });
        waitForReceipt(entry);
        if (fault === 'stall') assert.ok(Date.now() - start >= 24_000, 'real silent-body deadline');
      }
      assert.equal(
        await upstreamCalls(),
        4,
        'no implicit retry after replacement, loss or silence',
      );
      process.stdout.write(
        'F5 browser: authoritative replacement, lost terminal and real idle timeout reconciled.\n',
      );

      const interrupted = await beginPreview();
      proxy.disconnect();
      await wait(
        node(pending + ' [data-stream-status]') +
          '?.textContent.includes("核对") && ' +
          bubble(pending) +
          ' === ""',
        'preview cleared while checking the original receipt',
      );
      await wait(
        node('#toast') +
          '.textContent.includes("手动重新发送") && ' +
          node('#chat-feed .message') +
          ' === null',
        'unconfirmed turn after receipt lookups',
      );
      assert.equal(await evaluate(node('#message-input') + '.value'), question);
      assert.ok(!(await evaluate(node('#chat-feed') + '.textContent')).includes(conclusion));
      const missing = proxy.receipts.filter((r) => r.id === interrupted.id);
      assert.ok(
        missing.length > 0 && missing.length <= 3 && missing.every((r) => r.status === 404),
      );
      assert.equal(await rows(interrupted.opened.conversationId), 0);
      assert.equal(proxy.submissions.filter((r) => r.id === interrupted.id).length, 1);
      await release();
      await click('#send-button'); // explicit user retry after a confirmed missing receipt
      await wait(
        node(byId(interrupted.opened.requestId)),
        'deliberate retry kept the request identity',
      );
      const retried = proxy.submissions.at(-1);
      assert.equal(retried.id, interrupted.id);
      await assertCommitted(retried, { attempts: 2 });
      assert.equal(await upstreamCalls(), 6);

      const leftChat = await beginPreview();
      await click('a[data-admin-route="settings"]');
      await wait(
        'location.hash === "#/settings" && ' + node(pending) + ' === null',
        'leaving the chat clears the pending answer',
      );
      await release();
      await click(assistant);
      await wait('location.hash === "#/assistant"', 'return from provider settings');
      assert.equal(await evaluate(node(pending) + ' === null'), true);
      assert.equal(await evaluate(node(byId(leftChat.opened.requestId)) + ' === null'), true);
      assert.equal(proxy.receipts.filter((r) => r.id === leftChat.id).length, 0);
      assert.equal(proxy.submissions.filter((r) => r.id === leftChat.id).length, 1);

      // Switching chats while the original provider is still held must abandon its DOM and lookup.
      const switched = await beginPreview();
      await click(history(ordinary.opened.conversationId));
      await release();
      await wait(
        node(first + ' [aria-pressed="true"]'),
        'previous conversation and saved feedback',
      );
      assert.equal(await evaluate(node(pending) + ' === null'), true);
      assert.equal(proxy.receipts.filter((r) => r.id === switched.id).length, 0);

      const beforeFollowup = proxy.submissions.length;
      await submit('还有什么活动可以一起试试？');
      await wait(
        'document.querySelectorAll(' + JSON.stringify(saved) + ').length === 2',
        'follow-up in the same chat',
      );
      const followup = proxy.submissions.at(-1);
      assert.equal(proxy.submissions.length, beforeFollowup + 1);
      assert.equal(
        followup.path,
        '/v1/private-conversations/' + ordinary.opened.conversationId + '/turns',
      );
      assert.equal(followup.opened.mode, 'final_only');
      assert.notEqual(followup.opened.requestId, ordinary.opened.requestId);
      await assertCommitted(followup, { turns: 2 });

      const refreshed = await beginPreview();
      await send('Page.reload', { ignoreCache: true });
      await wait(
        "document.querySelector('#connection-state')?.textContent === '会话已连接'",
        'restore after refresh',
      );
      await release();
      assert.equal(await evaluate(node(pending) + ' === null'), true);
      assert.equal(proxy.receipts.filter((r) => r.id === refreshed.id).length, 0);
      assert.equal(proxy.submissions.filter((r) => r.id === refreshed.id).length, 1);

      const loggedOut = await beginPreview();
      await click('#logout-button');
      await wait(node('#connection-state') + '.textContent === "等待登录"', 'member logout');
      await release();
      proxy.use(jsonPort);
      await send('Page.navigate', { url: 'about:blank' });
      await login(family.wife, '/assistant');
      await wait(
        node('#conversation-list-state') + '.textContent.includes("个已保存对话")',
        'new member private history',
      );
      assert.equal(
        await evaluate(node(first) + ' === null && ' + node(pending) + ' === null'),
        true,
      );
      assert.equal(
        await evaluate(node(history(ordinary.opened.conversationId)) + ' === null'),
        true,
      );
      assert.equal(proxy.receipts.filter((r) => r.id === loggedOut.id).length, 0);
      assert.equal(await upstreamCalls(), 10);

      await click('#new-conversation-button');
      const submitted = proxy.submissions.length;
      await submit('周末可以做哪些亲子阅读活动？');
      await wait(node(saved + ' [data-feedback-control]'), 'JSON answer with flag disabled');
      assert.equal(proxy.submissions.length, submitted + 1);
      const json = proxy.submissions.at(-1);
      assert.doesNotMatch(json.accept, /text\/event-stream/iu);
      assert.equal(json.status, 201);
      const finalId = await evaluate(node(saved) + '.dataset.conversationId');
      assert.equal(await rows(finalId), 1);
      await click(saved + ' [data-feedback-control]');
      await wait(node(saved + ' [aria-pressed="true"]'), 'JSON answer feedback');
      await submit('说说还有哪些方法。');
      await wait(
        'document.querySelectorAll(' + JSON.stringify(saved) + ').length === 2',
        'JSON follow-up',
      );
      assert.equal(
        proxy.submissions.at(-1).path,
        '/v1/private-conversations/' + finalId + '/turns',
      );
      assert.doesNotMatch(proxy.submissions.at(-1).accept, /text\/event-stream/iu);
      assert.equal(await rows(finalId), 2);
      assert.equal(await upstreamCalls(), 10);
      process.stdout.write(
        'F5 browser: conversation switch, refresh and member logout clear the preview; disabled flag uses JSON with feedback.\n',
      );
    });
  } finally {
    await release();
    await proxy.close();
  }
}
