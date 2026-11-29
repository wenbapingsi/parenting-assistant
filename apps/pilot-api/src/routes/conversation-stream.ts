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

  async open(mode: 'final_only' | 'replay') {
    if (this.opened) throw new Error('Conversation stream already open');
    await this.assertActive();
    this.signal.throwIfAborted();
    this.reply
      .status(200)
      .type('text/event-stream; charset=utf-8')
      .header('x-accel-buffering', 'no')
      .header('cache-control', 'no-store')
      .send(this.#body);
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
    if (this.#finishing || this.#ended || this.#checking || this.signal.aborted) return;
    this.#checking = true;
    try {
      await this.assertActive();
      if (
        !this.#finishing &&
        !this.#ended &&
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

  private async drain() {
    for (const writer of [this.#body, this.reply.raw]) {
      if (writer.writableNeedDrain) await once(writer, 'drain', { signal: this.signal });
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
