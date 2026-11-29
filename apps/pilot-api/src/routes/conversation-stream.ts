// Keep private bytes out of the writable queue while waiting for a client to drain.
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import type { FastifyReply } from 'fastify';
import { mapError } from '../http/errors.js';
import type { publicWorkspaceTurn } from './conversation-output.js';

type PublicTurn = ReturnType<typeof publicWorkspaceTurn>;

export class ConversationStream {
  readonly #body = new PassThrough({ highWaterMark: 1 });
  readonly #cancel = new AbortController();
  readonly signal: AbortSignal;
  #seq = 0;
  #heartbeat: NodeJS.Timeout | undefined;
  #checking = false;
  #ended = false;
  #finishing = false;
  #previewAllowed = false;
  #previewing = false;
  #previewed = false;

  constructor(
    readonly reply: FastifyReply,
    readonly coordinates: { conversationId: string; requestId: string },
    private readonly transportSignal: AbortSignal,
    readonly assertActive: () => Promise<void>,
  ) {
    this.signal = AbortSignal.any([transportSignal, this.#cancel.signal]);
  }

  get opened() {
    return this.#seq > 0;
  }

  async open(mode: 'preview_allowed' | 'final_only' | 'replay') {
    if (this.opened) throw new Error('Conversation stream already open');
    await this.assertActive();
    this.signal.throwIfAborted();
    this.reply
      .status(200)
      .type('text/event-stream; charset=utf-8')
      .header('x-accel-buffering', 'no')
      .header('cache-control', 'no-store')
      .send(this.#body);
    this.#previewAllowed = mode === 'preview_allowed';
    this.writeEvent('opened', { mode });
    this.transportSignal.addEventListener('abort', this.abortBody, { once: true });
    this.#heartbeat = setInterval(() => {
      void this.tick();
    }, 10_000);
    this.#heartbeat.unref();
  }

  private readonly abortBody = () => {
    this.#body.destroy();
    // End a stalled transport as well as its upstream operations.
    if (!this.reply.raw.writableEnded) this.reply.raw.destroy();
  };

  private writeEvent(event: string, payload: object) {
    this.signal.throwIfAborted();
    this.#body.write(
      'event: ' +
        event +
        '\ndata: ' +
        JSON.stringify({
          v: 1,
          seq: ++this.#seq,
          ...this.coordinates,
          ...payload,
        }) +
        '\n\n',
    );
  }

  private async tick() {
    if (this.#finishing || this.#ended || this.#checking || this.#previewing || this.signal.aborted)
      return;
    this.#checking = true;
    try {
      await this.assertActive();
      if (
        !this.#finishing &&
        !this.#ended &&
        !this.#previewing &&
        !this.signal.aborted &&
        !this.#body.writableNeedDrain &&
        !this.reply.raw.writableNeedDrain
      ) {
        this.#body.write(': heartbeat\n\n');
      }
    } catch (error) {
      if (!this.#ended) {
        this.fail(error);
        this.#cancel.abort();
      }
    } finally {
      this.#checking = false;
    }
  }

  private async drain(signal = this.signal) {
    for (const writer of [this.#body, this.reply.raw]) {
      if (writer.writableNeedDrain) await once(writer, 'drain', { signal });
    }
  }

  async preview(text: string, candidateSignal: AbortSignal) {
    // This adapter can present one complete conclusion. Never enqueue additional copies
    // behind a slow reader, and never accept candidates on final-only or replay streams.
    if (
      !this.#previewAllowed ||
      this.#finishing ||
      this.#ended ||
      this.#previewing ||
      this.#previewed
    )
      return;
    this.#previewing = true;
    try {
      const signal = AbortSignal.any([this.signal, candidateSignal]);
      signal.throwIfAborted();
      await this.drain(signal);
      await this.assertActive();
      signal.throwIfAborted();
      if (this.#finishing || this.#ended) return;
      this.writeEvent('preview', { text });
      this.#previewed = true;
    } catch (error) {
      // Upstream timeout may still yield a committed local fallback.
      if (candidateSignal.aborted) return;
      if (!this.signal.aborted) {
        this.fail(error);
        this.#cancel.abort(error);
      }
      throw error;
    } finally {
      this.#previewing = false;
    }
  }

  async complete(readCommitted: () => Promise<PublicTurn>) {
    this.#finishing = true;
    // Stop new heartbeats before waiting for the metadata-only writes already in flight.
    clearInterval(this.#heartbeat);
    await this.drain();
    const turn = await readCommitted();
    await this.assertActive();
    this.signal.throwIfAborted();
    if (this.#ended) return;
    if (!turn.replayed && turn.providerFailureCode === 'post_safety_rejected') {
      this.writeEvent('replace', { turn, reason: 'post_safety_rejected' });
    } else if (this.#previewed && turn.replySource === 'provider_fallback') {
      this.writeEvent('replace', { turn, reason: 'provider_fallback' });
    } else {
      this.writeEvent('final', { turn });
    }
    this.end();
  }

  fail(error: unknown) {
    if (this.#ended || this.signal.aborted) return;
    const status = mapError(error).statusCode;
    const code =
      status === 401
        ? 'unauthenticated'
        : status === 403
          ? 'forbidden'
          : status === 404
            ? 'not_found'
            : 'pilot_unavailable';
    this.writeEvent('error', { code, recovery: code === 'pilot_unavailable' ? 'lookup' : 'stop' });
    this.end();
  }

  private end() {
    this.#ended = true;
    clearInterval(this.#heartbeat);
    this.#body.end();
  }

  dispose() {
    clearInterval(this.#heartbeat);
    this.transportSignal.removeEventListener('abort', this.abortBody);
    if (!this.#ended) this.#body.destroy();
  }
}
