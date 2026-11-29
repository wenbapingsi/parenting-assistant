import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const script = new Script(
  await readFile(
    new URL('../public/real-text-alpha/conversation-transport.js', import.meta.url),
    'utf8',
  ),
);
const base = '/pilot/v1/private-conversations';
const id = '00000000-0000-7000-8000-000000000001';
const next = '00000000-0000-7000-8000-000000000002';
const turn = {
  conversationId: id,
  requestId: id,
  request: '合成提问',
  reply: '已保存的答复',
  replayed: false,
};
const receipt = { ...turn, replayed: true };
const encoder = new TextEncoder();
const body = { text: ' 合成提问 ', childResourceTarget: { synthetic: true } };
const headers = {
  'content-type': 'application/json',
  'x-csrf-token': 'synthetic-csrf',
  'idempotency-key': 'a'.repeat(43),
};
const sse = { headers: { 'content-type': 'text/event-stream; charset=utf-8' } };
type Fetch = (url: string, options: RequestInit) => Promise<Response>;
type Send = (options: object) => Promise<{ event: string; turn: typeof turn }>;

function client(fetch: Fetch) {
  const context = {
    fetch,
    AbortController,
    TextDecoder,
    setTimeout,
    clearTimeout,
    sendPrivateConversationTurn: undefined as Send | undefined,
  };
  script.runInNewContext(context);
  const session = new AbortController();
  const onPreview = vi.fn(),
    onOpened = vi.fn(),
    onLookup = vi.fn();
  const validateTurn = vi.fn((raw: typeof turn) => (raw.reply ? raw : undefined));
  const send = (override = {}) =>
    context.sendPrivateConversationTurn!({
      conversationId: null,
      headers,
      body,
      signal: session.signal,
      makeError: (status: number, code: string) => Object.assign(new Error(code), { status, code }),
      validateTurn,
      onPreview,
      onOpened,
      onLookup,
      ...override,
    });
  return { send, session, onPreview, onOpened, onLookup, validateTurn };
}

function frame(event: string, seq: number, extra: object) {
  return (
    'event: ' +
    event +
    '\ndata: ' +
    JSON.stringify({ v: 1, seq, conversationId: id, requestId: id, ...extra }) +
    '\n\n'
  );
}
const opened = frame('opened', 1, { mode: 'preview_allowed' });
const preview = frame('preview', 2, { text: '亲子共读“书”📖' });
const final = frame('final', 3, { turn });

function openPipe() {
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  return {
    response: new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          writer = c;
        },
      }),
      sse,
    ),
    writer,
  };
}
function calls(...responses: Array<Response | Error>) {
  return vi.fn<Fetch>(async () => {
    const response = responses.shift();
    if (response instanceof Error) throw response;
    if (!response) throw new Error('Unexpected network call');
    return response;
  });
}
function expectLookup(fetch: ReturnType<typeof calls>, continuation = false) {
  const original = fetch.mock.calls[0]!;
  expect(original[0]).toBe(continuation ? base + '/' + id + '/turns' : base);
  expect(original[1]).toMatchObject({
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    headers: { ...headers, accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  for (const [path, options] of fetch.mock.calls.slice(1)) {
    expect(path).toBe(base + '/turn-receipt');
    expect(options).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      headers: { ...headers, accept: 'application/json' },
      body: continuation ? JSON.stringify({ conversationId: id }) : '{}',
    });
  }
}
afterEach(() => {
  vi.useRealTimers();
});

describe('shipped Web private conversation transport', () => {
  it('renders complete snapshots before final, across arbitrary UTF-8 and line splits, and ignores trailing bytes', async () => {
    const pipe = openPipe();
    const fetch = calls(pipe.response);
    const browser = client(fetch);
    const result = browser.send();
    const mixed = opened.replaceAll('\n', '\r\n') + ': heartbeat\r\r' + preview;
    for (const byte of encoder.encode(mixed)) pipe.writer.enqueue(Uint8Array.of(byte));
    await vi.waitFor(() => expect(browser.onPreview).toHaveBeenCalledWith('亲子共读“书”📖'));
    expect(browser.validateTurn).not.toHaveBeenCalled();
    const second = frame('preview', 3, { text: '整段替换。' });
    pipe.writer.enqueue(
      Uint8Array.from([...encoder.encode(second + frame('final', 4, { turn })), 0xff, 10, 10]),
    );
    await expect(result).resolves.toEqual({ turn, event: 'final' });
    expect(browser.onOpened).toHaveBeenCalledExactlyOnceWith('preview_allowed');
    expect(browser.onPreview).toHaveBeenLastCalledWith('整段替换。');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['provider_fallback', 'post_safety_rejected'])(
    'installs the saved replacement (%s)',
    async (reason) => {
      const stored = {
        ...turn,
        replySource: 'provider_fallback',
        providerFailureCode: reason === 'post_safety_rejected' ? reason : 'provider_timeout',
      };
      const fetch = calls(
        new Response(opened + preview + frame('replace', 3, { turn: stored, reason }), sse),
      );
      const browser = client(fetch);
      await expect(browser.send()).resolves.toEqual({ turn: stored, event: 'replace' });
      expect(browser.validateTurn).toHaveBeenCalledExactlyOnceWith(stored, 'replace');
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['final_only', 'replay'])(
    'accepts an opened/final %s turn without preview',
    async (mode) => {
      const stored = { ...turn, replayed: mode === 'replay' };
      const fetch = calls(
        new Response(frame('opened', 1, { mode }) + frame('final', 2, { turn: stored }), sse),
      );
      const browser = client(fetch);
      await expect(browser.send()).resolves.toEqual({ turn: stored, event: 'final' });
      expect(browser.onPreview).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['EOF before opened', ''],
    ['EOF after preview', opened + preview],
    ['gap', opened + frame('preview', 3, { text: '应忽略' })],
    ['unknown protocol', frame('opened', 1, { v: 2, mode: 'preview_allowed' })],
    ['foreign coordinates', opened + frame('preview', 2, { requestId: next, text: '应忽略' })],
    ['foreign saved turn', opened + frame('final', 2, { turn: { ...turn, conversationId: next } })],
    [
      'different saved question',
      opened + frame('final', 2, { turn: { ...turn, request: '其他提问' } }),
    ],
    ['invalid saved body', opened + frame('final', 2, { turn: { ...turn, reply: '' } })],
    ['extra fields', opened + frame('preview', 2, { text: '应忽略', additional: 'unknown' })],
    ['duplicate data', 'event: opened\ndata: {}\ndata: {}\n\n'],
    ['unknown event', opened + frame('delta', 2, { text: '应忽略' })],
    ['unopened preview', frame('preview', 1, { text: '应忽略' })],
    ['unapproved preview', frame('opened', 1, { mode: 'final_only' }) + preview],
    ['replay candidate', frame('opened', 1, { mode: 'replay' }) + preview],
    ['oversized preview', opened + frame('preview', 2, { text: 'P'.repeat(2001) })],
    ['oversized frame', opened + 'data: ' + 'x'.repeat(256 * 1024)],
    [
      'ordinary answer mislabeled as replacement',
      opened + preview + frame('replace', 3, { turn, reason: 'post_safety_rejected' }),
    ],
    [
      'fallback did not withdraw a preview',
      opened + preview + frame('final', 3, { turn: { ...turn, replySource: 'provider_fallback' } }),
    ],
    ['truncated terminal', opened + preview + final.trimEnd()],
    [
      'unknown result',
      opened + frame('error', 2, { code: 'pilot_unavailable', recovery: 'lookup' }),
    ],
    ['invalid UTF-8', Uint8Array.from([...encoder.encode(opened), 0xff, 10, 10])],
  ])('queries only the original receipt after %s', async (_description, bytes) => {
    const fetch = calls(new Response(bytes, sse), Response.json(receipt));
    const browser = client(fetch);
    await expect(browser.send()).resolves.toEqual({ turn: receipt, event: 'receipt' });
    expect(browser.onLookup).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    expectLookup(fetch);
  });

  it('uses the original continuation and key when headers were lost before opened', async () => {
    const stored = { ...receipt, requestId: next };
    const fetch = calls(new TypeError('network lost'), Response.json(stored));
    const browser = client(fetch);
    await expect(browser.send({ conversationId: id })).resolves.toEqual({
      turn: stored,
      event: 'receipt',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expectLookup(fetch, true);
  });

  it.each([401, 403, 404])(
    'stops on authorization/deletion %i with no subsequent POST',
    async (status) => {
      const code = status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : 'not_found';
      for (const response of [
        new Response(null, { status }),
        new Response(opened + preview + frame('error', 3, { code, recovery: 'stop' }), sse),
      ]) {
        const fetch = calls(response);
        const browser = client(fetch);
        await expect(browser.send()).rejects.toMatchObject({ code, status });
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(browser.onLookup).not.toHaveBeenCalled();
      }
    },
  );

  it.each([200, 201])('consumes legacy JSON status %i exactly once', async (status) => {
    const fetch = calls(Response.json(turn, { status }));
    const browser = client(fetch);
    await expect(browser.send()).resolves.toEqual({ turn, event: 'json' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(browser.onOpened).not.toHaveBeenCalled();
  });

  it('negotiates JSON once only for the explicit, pre-generation deployment rejection', async () => {
    const fetch = calls(
      Response.json({ code: 'conversation_stream_unavailable' }, { status: 406 }),
      Response.json(turn),
    );
    await expect(client(fetch).send()).resolves.toEqual({ turn, event: 'json' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]).toEqual([
      base,
      expect.objectContaining({
        headers: { ...headers, accept: 'application/json' },
        body: fetch.mock.calls[0]![1].body,
      }),
    ]);
    const refused = calls(Response.json({ code: 'not_acceptable' }, { status: 406 }));
    await expect(client(refused).send()).rejects.toMatchObject({
      status: 406,
      code: 'not_acceptable',
    });
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])(
    'immediately stops when receipt access is withdrawn with %i',
    async (status) => {
      const fetch = calls(new Error('network'), new Response(null, { status }));
      await expect(client(fetch).send()).rejects.toMatchObject({ status });
      expect(fetch).toHaveBeenCalledTimes(2);
      expectLookup(fetch);
    },
  );

  it.each([true, false])(
    'bounds read-only recovery and distinguishes absence from an invalid receipt (%s)',
    async (missing) => {
      vi.useFakeTimers();
      const responses = Array.from({ length: 3 }, () =>
        missing
          ? new Response(null, { status: 404 })
          : Response.json({ ...receipt, conversationId: next, requestId: next }),
      );
      const fetch = calls(new Response(opened + preview, sse), ...responses);
      const browser = client(fetch);
      const result = expect(browser.send()).rejects.toMatchObject({
        code: missing ? 'turn_receipt_missing' : 'turn_receipt_unavailable',
      });
      await vi.advanceTimersByTimeAsync(1_200);
      await result;
      expect(fetch).toHaveBeenCalledTimes(4);
      expectLookup(fetch);
      expect(browser.validateTurn).not.toHaveBeenCalled();
    },
  );

  it('stops reads and suppresses recovery when the initiating view leaves', async () => {
    const pipe = openPipe();
    const fetch = calls(pipe.response);
    const browser = client(fetch);
    const result = expect(browser.send()).rejects.toMatchObject({ name: 'AbortError' });
    pipe.writer.enqueue(encoder.encode(opened + preview));
    await vi.waitFor(() => expect(browser.onPreview).toHaveBeenCalledOnce());
    browser.session.abort();
    await result;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(browser.onLookup).not.toHaveBeenCalled();
    expect(browser.validateTurn).not.toHaveBeenCalled();
  });

  it('does not query again if the account changes between receipt attempts', async () => {
    vi.useFakeTimers();
    const fetch = calls(new Error('network'), new Response(null, { status: 404 }));
    const browser = client(fetch);
    const result = expect(browser.send()).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(200);
    browser.session.abort();
    await result;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    'enforces byte silence at 25s and a hard 65s limit even with heartbeats (%s)',
    async (heartbeat) => {
      vi.useFakeTimers();
      const pipe = openPipe();
      const fetch = calls(pipe.response, Response.json(receipt));
      const browser = client(fetch);
      const result = browser.send();
      pipe.writer.enqueue(encoder.encode(opened));
      if (heartbeat) {
        for (let i = 0; i < 6; i++) {
          await vi.advanceTimersByTimeAsync(10_000);
          pipe.writer.enqueue(encoder.encode(': heartbeat\n\n'));
        }
      }
      await vi.advanceTimersByTimeAsync(heartbeat ? 4_999 : 24_999);
      expect(browser.onLookup).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toEqual({ turn: receipt, event: 'receipt' });
      expect(fetch).toHaveBeenCalledTimes(2);
      expectLookup(fetch);
    },
  );
});
