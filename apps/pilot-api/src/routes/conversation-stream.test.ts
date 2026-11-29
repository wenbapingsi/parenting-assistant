import { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';
import type { FastifyReply } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { PilotApiError } from '../http/errors.js';
import { ConversationStream } from './conversation-stream.js';

function transport() {
  const socket = Object.assign(new EventEmitter(), {
    writableNeedDrain: false,
    writableEnded: false,
    destroy: vi.fn(),
  });
  let body = '';
  const reply = {
    raw: socket,
    status() {
      return this;
    },
    type() {
      return this;
    },
    header() {
      return this;
    },
    send(source: Readable) {
      source.setEncoding('utf8').on('data', (chunk: string) => {
        body += chunk;
      });
    },
  };
  const assertActive = vi.fn(async () => {});
  const controller = new AbortController();
  const stream = new ConversationStream(
    reply as unknown as FastifyReply,
    { requestId: 'request', conversationId: 'chat' },
    controller.signal,
    assertActive,
  );
  return { stream, socket, assertActive, controller, received: () => body };
}

const fallback = {
  conversationId: 'chat',
  requestId: 'request',
  request: '怎样让亲子共读更有趣？',
  reply: '已保存的本地回复。',
  replySource: 'provider_fallback' as const,
  createdAt: '2026-11-29T00:00:00Z',
  providerFailureCode: 'provider_response_invalid' as const,
  childProfileVersionUsed: null,
  asq3ReportContext: null,
  healthExamContext: null,
  growthJournalContext: null,
  childResourceContext: null,
  replayed: false,
  feedback: null,
  feedbackAt: null,
  feedbackReason: null,
};

describe('private conclusion preview delivery', () => {
  it('rechecks a slow reader before writing any private preview bytes', async () => {
    const { stream, socket, received, assertActive } = transport();
    try {
      await stream.open('preview_allowed');
      socket.writableNeedDrain = true;
      const pending = stream.preview('合成结论', stream.signal);
      await stream.preview('重复候选', stream.signal);
      expect(received()).not.toContain('候选');
      expect(received()).not.toContain('合成结论');
      expect(assertActive).toHaveBeenCalledTimes(1);
      assertActive.mockRejectedValueOnce(new PilotApiError(401, 'unauthenticated', 'expired'));
      socket.writableNeedDrain = false;
      socket.emit('drain');
      await expect(pending).rejects.toMatchObject({ statusCode: 401 });
      expect(stream.signal.aborted).toBe(true);
      expect(received()).toContain('event: error');
      expect(received()).toContain('"recovery":"stop"');
      expect(received()).not.toContain('event: preview');
    } finally {
      stream.dispose();
    }
  });

  it('sends one checked conclusion and replaces it with the exact committed fallback', async () => {
    const { stream, received } = transport();
    try {
      await stream.open('preview_allowed');
      await stream.preview('合成结论', stream.signal);
      await stream.preview('重复候选', stream.signal);
      await stream.complete(async () => fallback);
      const frames = received()
        .trim()
        .split('\n\n')
        .map((frame) => {
          const [event, data] = frame.split('\n');
          return [event, JSON.parse(data!.slice(6)) as unknown];
        });
      expect(frames).toEqual([
        ['event: opened', expect.objectContaining({ v: 1, seq: 1, mode: 'preview_allowed' })],
        [
          'event: preview',
          { v: 1, seq: 2, conversationId: 'chat', requestId: 'request', text: '合成结论' },
        ],
        [
          'event: replace',
          expect.objectContaining({ seq: 3, reason: 'provider_fallback', turn: fallback }),
        ],
      ]);
    } finally {
      stream.dispose();
    }
  });

  it('drops backpressured previews when the model deadline expires and still sends the fallback', async () => {
    const { stream, socket, received } = transport();
    const upstream = new AbortController();
    try {
      await stream.open('preview_allowed');
      socket.writableNeedDrain = true;
      const pending = stream.preview('超时的候选', upstream.signal);
      upstream.abort();
      await pending;
      expect(stream.signal.aborted).toBe(false);
      socket.writableNeedDrain = false;
      socket.emit('drain');
      await stream.complete(async () => fallback);
      expect(received()).not.toContain('event: preview');
      expect(received()).toContain('event: final');
    } finally {
      stream.dispose();
    }
  });

  it('discards any candidate on a final-only stream or replay', async () => {
    for (const mode of ['final_only', 'replay'] as const) {
      const { stream, received } = transport();
      try {
        await stream.open(mode);
        await stream.preview('候选', stream.signal);
        await stream.complete(async () => ({ ...fallback, replayed: mode === 'replay' }));
        expect(received()).not.toContain('event: preview');
        expect(received()).toContain('event: final');
      } finally {
        stream.dispose();
      }
    }
  });
});
