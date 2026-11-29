import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  MainlandOpenAICompatibleGenerationProvider,
  type GenerationRequest,
  type MainlandOpenAICompatibleFetch,
} from './index.js';

function latch<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const model = 'qwen3.7-plus';
const prefix =
  '{"schemaVersion":"1","intent":"consultation","riskLevel":"non_health","answer":{"conclusion":';
const rest = ',"explanation":null,"actions":[],"observe":[],"escalation":null}}';
const schema = z
  .object({
    schemaVersion: z.literal('1'),
    intent: z.string(),
    riskLevel: z.string(),
    answer: z
      .object({
        conclusion: z.string(),
        explanation: z.string().nullable(),
        actions: z.array(z.string()),
        observe: z.array(z.string()),
        escalation: z.string().nullable(),
      })
      .strict(),
  })
  .strict();
const request: GenerationRequest<z.infer<typeof schema>> = {
  schema,
  schemaName: 'read_only_generation_output',
  schemaVersion: '1',
  systemInstructions: 'Use the test schema.',
  userInput: '合成问题',
  context: {},
  classification: 'synthetic',
  correlationId: 'test_stream',
  timeoutMs: 2000,
};
function frame(content: string, finish_reason: string | null = null, modelName = model) {
  return (
    'data: ' +
    JSON.stringify({
      model: modelName,
      id: 'chat_test',
      choices: [{ index: 0, delta: { content }, finish_reason }],
    }) +
    '\r\n\r\n'
  );
}
const done = 'data: [DONE]\r\n\r\n';
const usage =
  'data: ' +
  JSON.stringify({
    model,
    id: 'chat_test',
    choices: [],
    usage: { prompt_tokens: 20, completion_tokens: 10 },
  }) +
  '\r\n\r\n';
const streamHeaders = { 'content-type': 'text/event-stream; charset=utf-8' };
function adapter(fetcher: MainlandOpenAICompatibleFetch, enable = true) {
  return new MainlandOpenAICompatibleGenerationProvider({
    providerId: 'qwen',
    apiKey: 'synthetic',
    testOnlyFetch: fetcher,
    ...(enable && { qwenConclusionPreview: true }),
  });
}

describe('Qwen read-only conclusion stream', () => {
  it('decodes fragmented UTF-8 and JSON escapes, emits only the closed conclusion before completion and validates the same response', async () => {
    const channel = new TransformStream<Uint8Array, Uint8Array>();
    const writer = channel.writable.getWriter();
    const fetcher = vi.fn<MainlandOpenAICompatibleFetch>(
      async () => new Response(channel.readable, { headers: streamHeaders }),
    );
    const notify = latch<string>();
    const candidate = vi.fn(async (text: string) => {
      notify.resolve(text);
    });
    const pending = adapter(fetcher).generateStructured({
      ...request,
      onConclusionCandidate: candidate,
    });
    const encoder = new TextEncoder();
    for (const byte of encoder.encode(
      ': comment\r\n\r\n' + frame(prefix + '"一起读\\u') + frame('4e66，看看图上的\\'),
    )) {
      await writer.write(Uint8Array.of(byte));
    }
    expect(candidate).not.toHaveBeenCalled();
    await writer.write(encoder.encode(frame('"小猫\\"。"')));
    expect(await notify.promise).toBe('一起读书，看看图上的"小猫"。');
    await writer.write(encoder.encode(frame(rest, 'stop') + usage + done));
    const result = await pending;
    expect(result.value.answer.conclusion).toBe('一起读书，看看图上的"小猫"。');
    expect(result.metadata).toMatchObject({
      provider: 'qwen',
      version: model,
      inputUnits: 20,
      outputUnits: 10,
      upstreamRequestId: 'chat_test',
    });
    expect(candidate).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const init = fetcher.mock.calls[0]![1];
    expect(JSON.parse(init.body)).toMatchObject({
      model,
      stream: true,
      enable_thinking: false,
      stream_options: { include_usage: true },
      response_format: {
        type: 'json_schema',
        json_schema: { name: request.schemaName, strict: true },
      },
    });
  });

  it('verifies declaration, exact binding and model metadata before passing text', async () => {
    const candidate = vi.fn(async () => {});
    const valid = prefix + '"读书"' + rest;
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ choices: [{ message: { content: valid } }] })),
    );
    expect(adapter(fetcher, false).supportsConclusionPreview).toBe(false);
    await adapter(fetcher, false).generateStructured({
      ...request,
      onConclusionCandidate: candidate,
    });
    await adapter(fetcher).generateStructured({
      ...request,
      schemaName: 'an_unrelated_schema',
      onConclusionCandidate: candidate,
    });
    await adapter(fetcher).generateStructured(request);
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const call of vi.mocked(fetcher as MainlandOpenAICompatibleFetch).mock.calls) {
      expect(JSON.parse(call[1].body)).toHaveProperty('stream', false);
    }
    expect(candidate).not.toHaveBeenCalled();
    const unknown =
      frame(prefix + '"不要暴露"', null, 'qwen-different-version') + frame(rest, 'stop') + done;
    await expect(
      adapter(async () => new Response(unknown, { headers: streamHeaders })).generateStructured({
        ...request,
        onConclusionCandidate: candidate,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
    expect(candidate).not.toHaveBeenCalled();
  });

  it.each([
    ['unfinished string', frame(prefix + '"未闭合') + done],
    ['invalid grammar', frame(prefix.replace(',"intent"', '"intent"') + '"读书"') + done],
    [
      'duplicate header',
      frame(prefix.replace('"intent":', '"intent":"health_description","intent":') + '"读书"') +
        done,
    ],
    ['duplicate conclusion', frame(prefix + '"正文","conclusion":"重复"') + done],
    [
      'nested supplier data',
      frame(prefix.replace('"conclusion":', '"reasoning":') + '"内部"') + done,
    ],
    ['truncated finish', frame(prefix + '"截断"', 'length') + done],
    [
      'malformed metadata',
      frame(prefix + '"读书"').replace('"model":', '"model":"another","model":') + done,
    ],
    [
      'unexpected reasoning',
      frame(prefix + '"读书"').replace('"delta":{', '"delta":{"reasoning_content":"private",') +
        done,
    ],
  ])('rejects %s before preview without another generation', async (_title, wire) => {
    const fetcher = vi.fn(async () => new Response(wire, { headers: streamHeaders }));
    const candidate = vi.fn(async () => {});
    await expect(
      adapter(fetcher).generateStructured({ ...request, onConclusionCandidate: candidate }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
    expect(candidate).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('withholds ineligible or already complete conclusions and rejects late corruption after one candidate', async () => {
    const candidate = vi.fn(async () => {});
    for (const wire of [
      frame(prefix.replace('non_health', 'urgent') + '"仅最终校验"') + frame(rest, 'stop') + done,
      frame(prefix + '"没有提前量"' + rest, 'stop') + done,
    ]) {
      await adapter(async () => new Response(wire, { headers: streamHeaders })).generateStructured({
        ...request,
        onConclusionCandidate: candidate,
      });
    }
    expect(candidate).not.toHaveBeenCalled();
    for (const tail of [
      frame(',"conclusion":"重复"' + rest, 'stop') + done,
      frame(rest, 'stop'),
      frame(rest, 'stop', 'wrong') + done,
    ]) {
      const provider = adapter(
        async () => new Response(frame(prefix + '"先显示"') + tail, { headers: streamHeaders }),
      );
      await expect(
        provider.generateStructured({ ...request, onConclusionCandidate: candidate }),
      ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
    }
    expect(candidate).toHaveBeenCalledTimes(3);
  });

  it('rejects invalid UTF-8 and oversized frames', async () => {
    const candidate = vi.fn(async () => {});
    for (const wire of [Uint8Array.of(0xff), new Uint8Array(256 * 1024 + 1)]) {
      await expect(
        adapter(async () => new Response(wire, { headers: streamHeaders })).generateStructured({
          ...request,
          onConclusionCandidate: candidate,
        }),
      ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT' });
    }
    expect(candidate).not.toHaveBeenCalled();
  });

  it('cancels the reader and in-flight candidate when the caller disconnects', async () => {
    const cancel = vi.fn();
    const started = latch<AbortSignal>();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frame(prefix + '"读书"')));
      },
      cancel,
    });
    const abort = new AbortController();
    const pending = adapter(
      async () => new Response(stream, { headers: streamHeaders }),
    ).generateStructured({
      ...request,
      signal: abort.signal,
      onConclusionCandidate: async (_text, signal) => {
        started.resolve(signal);
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    });
    const signal = await started.promise;
    abort.abort();
    await expect(pending).rejects.toMatchObject({ code: 'PROVIDER_ABORTED' });
    expect(signal.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
