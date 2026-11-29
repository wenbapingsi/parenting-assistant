// Two real TLS Web processes share the synthetic PG17 household, with a locally gated provider.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as delay } from 'node:timers/promises';

export async function verifyPrivateConversationStream({ request, disabled, family, dir, db }) {
  const base = '/v1/private-conversations';
  const key = () => randomBytes(32).toString('base64url');
  function post(client, path, member, id, data, sse = false, io) {
    return client(
      'POST',
      path,
      {
        ...member,
        'idempotency-key': id,
        'content-length': String(Buffer.byteLength(JSON.stringify(data))),
        ...(sse && { accept: 'text/event-stream' }),
      },
      data,
      io,
    );
  }
  const receipt = (member, id, scope = {}) =>
    post(request, base + '/turn-receipt', member, id, scope);
  function frames(response) {
    assert.equal(response.status, 200, 'stream HTTP status');
    assert.match(response.headers['content-type'], /^text\/event-stream/iu);
    assert.match(response.headers['cache-control'], /no-store/u);
    return response.body
      .toString()
      .trim()
      .split(/\r?\n\r?\n/u)
      .filter((frame) => !frame.startsWith(':'))
      .map((frame) => {
        const lines = frame.split(/\r?\n/u);
        const name = lines
          .find((line) => line.startsWith('event:'))
          .slice(6)
          .trim();
        const data = JSON.parse(lines.find((line) => line.startsWith('data:')).slice(5));
        return { name, data };
      });
  }
  const stored = (response, mode) => {
    const [open, final, ...rest] = frames(response);
    assert.deepEqual(
      [open.name, open.data.mode, final.name, rest.length],
      ['opened', mode, 'final', 0],
    );
    assert.deepEqual([open.data.v, open.data.seq, final.data.v, final.data.seq], [1, 1, 1, 2]);
    assert.equal(final.data.turn.requestId, open.data.requestId);
    assert.equal(final.data.turn.conversationId, open.data.conversationId);
    return final.data.turn;
  };
  const markers = ['concurrent', 'disconnect', 'logout', 'preview'];
  const release = (label) => writeFile(join(dir, label + '.release'), '');
  async function calls(label) {
    try {
      return (await readFile(join(dir, label + '.called'))).length;
    } catch (error) {
      if (error.code === 'ENOENT') return 0;
      throw error;
    }
  }
  const { wife, husband } = family;
  const id = key();
  const text = { text: 'ci-f5-concurrent' };
  assert.equal((await post(disabled, base, wife, id, text, true)).status, 406);
  assert.equal((await receipt(wife, id)).status, 404);

  // Observe the complete opened frame on the wire while upstream is still blocked.
  async function start(label, id, controller, interruptOnFinal = false) {
    let prefix = '';
    const result = post(request, base, wife, id, { text: 'ci-f5-' + label }, true, {
      signal: controller?.signal,
      onChunk(chunk) {
        prefix += chunk.toString();
        // Drop the committed terminal response at the transport boundary before the caller gets it.
        if (interruptOnFinal && prefix.includes('event: final\n')) {
          controller.abort();
          throw new Error('synthetic loss of final response');
        }
      },
    }).then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    const deadline = Date.now() + 4500;
    while (!(prefix.includes('\n\n') && (await calls(label))) && Date.now() < deadline)
      await delay(20);
    assert.match(prefix, /event:\s*opened/u, 'opened precedes model completion');
    assert.equal(await calls(label), 1);
    const data = prefix.split('\n').find((line) => line.startsWith('data:'));
    return { result, conversationId: JSON.parse(data.slice(5)).conversationId };
  }
  const countConversationTurns = async (conversationId) =>
    (await db.query('SELECT 1 FROM local_pilot_turns WHERE conversation_id=$1', [conversationId]))
      .rowCount;
  async function assertNotStored(conversationId) {
    // Wait for the DB execution lock to disappear before counting committed rows.
    const deadline = Date.now() + 4000;
    while (
      (
        await db.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) LIMIT 1",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, 'aborted execution still owns its database lock');
      await delay(20);
    }
    assert.equal(await countConversationTurns(conversationId), 0);
  }
  async function verifyEarlyPreview() {
    const probe = '/v1/admin/generation-providers/qwen/test';
    const mode = { mode: 'conclusion_preview' };
    assert.equal((await post(request, probe, wife, key(), mode)).status, 403);
    const tested = await post(request, probe, husband, key(), mode);
    assert.equal(tested.status, 200, 'administrator verifies the exact synthetic upstream binding');
    const previewKey = key();
    let bytes = '';
    const decoder = new StringDecoder('utf8');
    const pending = post(
      request,
      base,
      wife,
      previewKey,
      { text: '怎样让亲子共读更有趣？' },
      true,
      {
        onChunk: (chunk) => {
          bytes += decoder.write(chunk);
        },
      },
    );
    // Register the rejection handler before waiting for the withheld tail.
    const finished = pending.then(
      () => {},
      () => {},
    );
    try {
      const deadline = Date.now() + 4500;
      while (!bytes.includes('先让孩子选一页喜欢的图。') && Date.now() < deadline) await delay(15);
      assert.match(bytes, /event: preview\ndata:/u);
      assert.doesNotMatch(bytes, /event: (final|replace)/u);
      assert.equal((await receipt(wife, previewKey)).status, 404, 'preview is not a stored turn');
    } finally {
      await release('preview');
      await finished;
    }
    const sequence = frames(await pending);
    assert.deepEqual(
      sequence.map(({ name, data }) => [name, data.seq]),
      [
        ['opened', 1],
        ['preview', 2],
        ['final', 3],
      ],
    );
    assert.equal(sequence[0].data.mode, 'preview_allowed');
    assert.equal(sequence[1].data.text, '先让孩子选一页喜欢的图。');
    const turn = sequence[2].data.turn;
    assert.equal(JSON.parse((await receipt(wife, previewKey)).body).reply, turn.reply);
    assert.equal(await calls('preview'), 1);
    assert.equal((await request('DELETE', base + '/' + turn.conversationId, wife)).status, 200);
    async function assertFinalOnly() {
      const withoutProof = stored(
        await post(request, base, wife, key(), { text: '怎样让亲子共读更有趣？' }, true),
        'final_only',
      );
      assert.equal(
        (await request('DELETE', base + '/' + withoutProof.conversationId, wife)).status,
        200,
      );
      assert.equal(await calls('preview'), 1);
    }
    await writeFile(join(dir, 'preview.reject'), '');
    try {
      const rejected = await post(request, probe, husband, key(), mode);
      assert.equal(rejected.status, 502, 'a JSON-only response cannot verify streaming');
    } finally {
      await rm(join(dir, 'preview.reject'), { force: true });
    }
    await assertFinalOnly();
    assert.equal((await post(request, probe, husband, key(), mode)).status, 200);
    // Re-saving a key can keep the same historical conversation binding; it must invalidate the probe.
    const config = {
      model: 'qwen3.7-plus',
      apiKey: 'ci-transfer-model',
      approvedForFamilyData: true,
      retention: 'none',
    };
    const reconfigured = await request(
      'PUT',
      '/v1/admin/generation-providers/qwen',
      { ...husband, 'content-length': String(Buffer.byteLength(JSON.stringify(config))) },
      config,
    );
    assert.equal(reconfigured.status, 200);
    await assertFinalOnly();
  }
  try {
    await verifyEarlyPreview();
    const live = await start('concurrent', id, new globalThis.AbortController(), true);
    const busy = await post(disabled, base, wife, id, text);
    assert.equal(busy.status, 409);
    assert.equal(JSON.parse(busy.body).code, 'turn_in_progress');
    const busyDelete = await disabled('DELETE', base + '/' + live.conversationId, wife);
    assert.equal(busyDelete.status, 409);
    assert.equal(JSON.parse(busyDelete.body).code, 'turn_in_progress');
    assert.equal((await receipt(wife, id)).status, 404);
    await release('concurrent');
    assert.ok((await live.result).error);
    assert.equal(await countConversationTurns(live.conversationId), 1);
    const recovered = await post(disabled, base + '/turn-receipt', wife, id, {});
    assert.equal(recovered.status, 200);
    const first = JSON.parse(recovered.body);
    assert.equal(first.conversationId, live.conversationId);
    assert.equal((await receipt(husband, id)).status, 404);
    const replay = stored(await post(request, base, wife, id, text, true), 'replay');
    assert.equal(replay.reply, first.reply);
    assert.equal(replay.requestId, first.requestId);
    assert.equal(await calls('concurrent'), 1);
    assert.equal((await post(request, base, wife, id, { text: 'different' })).status, 409);
    const nextKey = key();
    const next = stored(
      await post(
        request,
        '/pilot' + base + '/' + first.conversationId + '/turns',
        wife,
        nextKey,
        { text: '再举个例子' },
        true,
      ),
      'final_only',
    );
    assert.equal((await receipt(wife, nextKey)).status, 404);
    assert.equal(
      JSON.parse((await receipt(wife, nextKey, { conversationId: first.conversationId })).body)
        .reply,
      next.reply,
    );
    assert.equal((await request('DELETE', base + '/' + first.conversationId, wife)).status, 200);
    assert.equal((await receipt(wife, id)).status, 404);

    const cancelled = key();
    const controller = new globalThis.AbortController();
    const abandoned = await start('disconnect', cancelled, controller);
    controller.abort();
    assert.ok((await abandoned.result).error);
    await release('disconnect');
    await assertNotStored(abandoned.conversationId);
    assert.equal((await receipt(wife, cancelled)).status, 404);

    const revoked = key();
    const active = await start('logout', revoked);
    assert.equal((await request('DELETE', '/v1/auth/session', wife)).status, 200);
    await release('logout');
    const outcome = await active.result;
    if (outcome.value) {
      assert.ok(frames(outcome.value).every((frame) => ['opened', 'error'].includes(frame.name)));
    }
    assert.equal((await receipt(wife, revoked)).status, 401);
    await assertNotStored(active.conversationId);
    process.stdout.write(
      'F5: verified an early Qwen conclusion over HTTPS before upstream completion, stored recovery, configuration invalidation, first/continuation, two-process contention, deletion, disconnect and revoked login.\n',
    );
  } finally {
    for (const name of markers) {
      await release(name);
      for (const suffix of ['called', 'release'])
        await rm(join(dir, name + '.' + suffix), { force: true });
    }
  }
}
