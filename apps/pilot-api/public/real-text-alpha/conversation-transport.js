'use strict';

(() => {
  const base = '/pilot/v1/private-conversations';
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
  const maxFrameBytes = 256 * 1024;
  const jsonType = 'application/json';
  const streamType = 'text/event-stream';

  // Distinguish a definite HTTP/authorization decision from an uncertain delivery.
  class Rejected extends Error {
    constructor(status, code) {
      super(code);
      this.status = status;
      this.code = code;
    }
  }

  const stopped = { unauthenticated: 401, forbidden: 403, not_found: 404 };
  const fields = { opened: 5, preview: 5, final: 5, replace: 6, error: 6 };

  function requireValid(condition) {
    if (!condition) throw new Error('Invalid conversation response');
  }

  function budget(parent, absoluteMs, idleMs) {
    const controller = new globalThis.AbortController();
    const abort = () => controller.abort(parent.reason);
    let idle;
    parent.throwIfAborted();
    parent.addEventListener('abort', abort, { once: true });
    const absolute = globalThis.setTimeout(() => controller.abort(), absoluteMs);
    function activity() {
      if (idleMs === undefined) return;
      globalThis.clearTimeout(idle);
      idle = globalThis.setTimeout(() => controller.abort(), idleMs);
    }
    activity();
    return {
      signal: controller.signal,
      activity,
      close() {
        parent.removeEventListener('abort', abort);
        globalThis.clearTimeout(absolute);
        globalThis.clearTimeout(idle);
        controller.abort();
      },
    };
  }

  function pause(ms, signal) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      function abort() {
        globalThis.clearTimeout(timer);
        reject(signal.reason);
      }
      const timer = globalThis.setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  function responseType(response) {
    return response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  }

  function post(path, body, headers, accept, signal) {
    signal.throwIfAborted();
    return globalThis.fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { ...headers, accept },
      body,
      signal,
    });
  }

  // Split on ASCII line endings before decoding, so bytes following a terminal frame
  // can never invalidate a committed answer (even in the very same network chunk).
  async function readEvents(body, deadline, dispatch) {
    const reader = body.getReader();
    const decoder = new globalThis.TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let event, data;
    let fragments = [];
    let frameBytes = 0;
    let afterCR = false;
    const cancel = () => {
      void reader.cancel().catch(() => {});
    };
    deadline.signal.addEventListener('abort', cancel, { once: true });
    function consume(line) {
      if (line === '') {
        const complete = event !== undefined || data !== undefined;
        if (complete) requireValid(event !== undefined && data !== undefined);
        const result = complete ? dispatch(event, JSON.parse(data)) : undefined;
        event = data = undefined;
        frameBytes = 0;
        return result;
      }
      if (line.startsWith(':')) return;
      const colon = line.indexOf(':');
      requireValid(colon >= 0);
      const field = line.slice(0, colon);
      const value = line.slice(line[colon + 1] === ' ' ? colon + 2 : colon + 1);
      if (field === 'event' && event === undefined) event = value;
      else if (field === 'data' && data === undefined) data = value;
      else requireValid(false);
    }
    function append(bytes) {
      frameBytes += bytes.length;
      requireValid(frameBytes <= maxFrameBytes);
      if (bytes.length) fragments.push(decoder.decode(bytes, { stream: true }));
    }
    try {
      for (;;) {
        deadline.signal.throwIfAborted();
        const { value, done } = await reader.read();
        deadline.signal.throwIfAborted();
        requireValid(!done);
        if (value.length) deadline.activity();
        let start = 0;
        for (let i = 0; i < value.length; i++) {
          const byte = value[i];
          if (afterCR && byte === 10) {
            afterCR = false;
            start = i + 1;
            continue;
          }
          afterCR = false;
          if (byte !== 13 && byte !== 10) continue;
          append(value.subarray(start, i));
          frameBytes += 1;
          requireValid(frameBytes <= maxFrameBytes);
          fragments.push(decoder.decode());
          const result = consume(fragments.join(''));
          if (result) return result;
          fragments = [];
          start = i + 1;
          afterCR = byte === 13;
        }
        append(value.subarray(start));
      }
    } finally {
      deadline.signal.removeEventListener('abort', cancel);
      cancel();
      reader.releaseLock();
    }
  }

  globalThis.sendPrivateConversationTurn = async function (options) {
    const { conversationId, signal, validateTurn, makeError } = options;
    const headers = { ...options.headers };
    const question = options.body.text.trim();
    const generationBody = JSON.stringify(options.body);
    const receiptBody = JSON.stringify(conversationId ? { conversationId } : {});
    const path = conversationId ? base + '/' + encodeURIComponent(conversationId) + '/turns' : base;
    let coordinates, mode;
    let seq = 0;
    let previewed = false;

    function checkCoordinates(value) {
      requireValid(
        value &&
          typeof value.requestId === 'string' &&
          uuid.test(value.requestId) &&
          typeof value.conversationId === 'string' &&
          uuid.test(value.conversationId),
      );
      requireValid(
        conversationId
          ? value.conversationId === conversationId && value.requestId !== conversationId
          : value.conversationId === value.requestId,
      );
      if (coordinates)
        requireValid(
          value.requestId === coordinates.requestId &&
            value.conversationId === coordinates.conversationId,
        );
    }
    function committed(raw, event) {
      signal.throwIfAborted();
      checkCoordinates(raw);
      requireValid(raw.request === question);
      const turn = validateTurn(raw, event);
      requireValid(turn);
      return { turn, event };
    }
    function dispatch(event, frame) {
      signal.throwIfAborted();
      checkCoordinates(frame);
      requireValid(
        frame.v === 1 &&
          frame.seq === ++seq &&
          Object.hasOwn(fields, event) &&
          Object.keys(frame).length === fields[event],
      );
      if (seq === 1) {
        requireValid(
          event === 'opened' && ['preview_allowed', 'final_only', 'replay'].includes(frame.mode),
        );
        coordinates = { conversationId: frame.conversationId, requestId: frame.requestId };
        mode = frame.mode;
        options.onOpened(mode);
        return;
      }
      if (event === 'preview') {
        requireValid(
          mode === 'preview_allowed' &&
            typeof frame.text === 'string' &&
            frame.text.length <= 2_000 &&
            frame.text.trim().length > 0,
        );
        previewed = true;
        options.onPreview(frame.text);
        return;
      }
      if (event === 'error') {
        if (
          frame.recovery === 'stop' &&
          typeof frame.code === 'string' &&
          Object.hasOwn(stopped, frame.code)
        )
          throw new Rejected(stopped[frame.code], frame.code);
        throw new Error('Unconfirmed conversation turn');
      }
      requireValid(event === 'final' || event === 'replace');
      requireValid((mode === 'replay') === (frame.turn?.replayed === true));
      const rejection = frame.turn?.providerFailureCode === 'post_safety_rejected';
      const fallback = frame.turn?.replySource === 'provider_fallback';
      const replacement = mode !== 'replay' && (rejection || (previewed && fallback));
      requireValid((event === 'replace') === replacement);
      if (replacement)
        requireValid(
          fallback && frame.reason === (rejection ? 'post_safety_rejected' : 'provider_fallback'),
        );
      return committed(frame.turn, event);
    }

    async function generate(deadline, accept) {
      const response = await post(path, generationBody, headers, accept, deadline.signal);
      deadline.signal.throwIfAborted();
      const type = responseType(response);
      if (!response.ok) {
        for (const [code, status] of Object.entries(stopped)) {
          if (response.status === status) throw new Rejected(status, code);
        }
        let code;
        if (type === jsonType) {
          try {
            code = (await response.json())?.code;
          } catch {
            /* no structured rejection */
          }
        }
        deadline.signal.throwIfAborted();
        // The server emits this precise response before invoking either generation path.
        if (
          accept === streamType &&
          response.status === 406 &&
          code === 'conversation_stream_unavailable'
        ) {
          return generate(deadline, jsonType);
        }
        if (response.status >= 500) throw new Error('Unconfirmed delivery');
        throw new Rejected(response.status, typeof code === 'string' ? code : 'request_failed');
      }
      if (accept === streamType && type === streamType && response.status === 200)
        return readEvents(response.body, deadline, dispatch);
      requireValid(type === jsonType && [200, 201].includes(response.status));
      const raw = await response.json();
      deadline.signal.throwIfAborted();
      return committed(raw, 'json');
    }

    const generation = budget(signal, 65_000, 25_000);
    try {
      return await generate(generation, streamType);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Rejected) throw makeError(error.status, error.code);
    } finally {
      generation.close();
    }

    options.onLookup();
    let lastCode = 'turn_receipt_unavailable';
    for (const delay of [0, 300, 900]) {
      if (delay) await pause(delay, signal);
      const receipt = budget(signal, 2500);
      try {
        const response = await post(
          base + '/turn-receipt',
          receiptBody,
          headers,
          jsonType,
          receipt.signal,
        );
        receipt.signal.throwIfAborted();
        if ([401, 403].includes(response.status)) {
          throw new Rejected(
            response.status,
            response.status === 401 ? 'unauthenticated' : 'forbidden',
          );
        }
        if (response.status === 404) {
          lastCode = 'turn_receipt_missing';
          continue;
        }
        requireValid(response.status === 200 && responseType(response) === jsonType);
        const raw = await response.json();
        receipt.signal.throwIfAborted();
        requireValid(raw?.replayed === true);
        return committed(raw, 'receipt');
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof Rejected) throw makeError(error.status, error.code);
        lastCode = 'turn_receipt_unavailable';
      } finally {
        receipt.close();
      }
    }
    throw makeError(0, lastCode);
  };
})();
