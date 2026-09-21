import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';

import {
  GLM_CHAT_COMPLETIONS_ENDPOINT,
  KIMI_CHAT_COMPLETIONS_ENDPOINT,
  LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
  MAINLAND_MODEL_PROVIDER_CATALOG,
  MAX_MAINLAND_CHAT_COMPLETIONS_REQUEST_BYTES,
  MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES,
  MINIMAX_CHAT_COMPLETIONS_ENDPOINT,
  MainlandOpenAICompatibleGenerationProvider,
  QWEN_CHAT_COMPLETIONS_ENDPOINT,
  type GenerationRequest,
  type MainlandModelProviderId,
  type MainlandOpenAICompatibleFetch,
  type MainlandOpenAICompatibleRequestInit,
} from './index.js';

const responseSchema = z.object({ answer: z.string().min(1) }).strict();
const request: GenerationRequest<{ answer: string }> = {
  schema: responseSchema,
  systemInstructions: 'Answer the synthetic request safely.',
  userInput: 'synthetic question',
  context: { childAlias: 'synthetic-child', coarseAgeBand: 'toddler' },
  classification: 'synthetic',
  correlationId: 'cor_mainland_1',
  requestId: 'generation_mainland_1',
  schemaName: 'agent_decision_v1',
  schemaVersion: '2',
  promptTemplateVersion: 'mainland-v3',
  timeoutMs: 100,
  maxOutputTokens: 512,
};

function completedResponse(
  value: unknown = { answer: 'synthetic answer' },
  options: Readonly<{
    model?: string;
    id?: string;
    headers?: Readonly<Record<string, string>>;
    content?: string;
    finishReason?: string;
  }> = {},
): Response {
  return new Response(
    JSON.stringify({
      id: options.id ?? 'chatcmpl_mainland_1',
      model: options.model ?? 'upstream-model-version',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: options.content ?? JSON.stringify(value),
          },
          finish_reason: options.finishReason ?? 'stop',
        },
      ],
      usage: {
        prompt_tokens: 31,
        completion_tokens: 8,
        total_tokens: 39,
      },
    }),
    {
      status: 200,
      ...(options.headers === undefined ? {} : { headers: options.headers }),
    },
  );
}

function provider(
  providerId: MainlandModelProviderId,
  fetcher: MainlandOpenAICompatibleFetch,
  options: Readonly<{ model?: string; qwenWorkspaceId?: string; now?: () => number }> = {},
): MainlandOpenAICompatibleGenerationProvider {
  const commonOptions = {
    apiKey: 'fixture-synthetic-mainland-credential',
    ...(options.model === undefined ? {} : { model: options.model }),
    testOnlyFetch: fetcher,
    testOnlyNow: options.now ?? (() => 1_000),
  };
  if (providerId === 'qwen') {
    return new MainlandOpenAICompatibleGenerationProvider({
      ...commonOptions,
      providerId,
      ...(options.qwenWorkspaceId === undefined
        ? {}
        : { qwenWorkspaceId: options.qwenWorkspaceId }),
    });
  }
  return new MainlandOpenAICompatibleGenerationProvider({
    ...commonOptions,
    providerId,
  });
}

function configurationFailure(options: unknown): unknown {
  try {
    new MainlandOpenAICompatibleGenerationProvider(
      options as ConstructorParameters<typeof MainlandOpenAICompatibleGenerationProvider>[0],
    );
  } catch (error) {
    return error;
  }
  throw new Error('Expected provider configuration to fail');
}

describe('mainland OpenAI-compatible generation provider', () => {
  it('exports the fixed four-provider catalog and reviewed defaults', () => {
    expect(MAINLAND_MODEL_PROVIDER_CATALOG).toEqual({
      minimax: {
        providerId: 'minimax',
        displayName: 'MiniMax',
        endpoint: MINIMAX_CHAT_COMPLETIONS_ENDPOINT,
        defaultModel: 'MiniMax-M3',
        region: 'cn-mainland-endpoint',
      },
      qwen: {
        providerId: 'qwen',
        displayName: 'Qwen',
        endpoint: QWEN_CHAT_COMPLETIONS_ENDPOINT,
        workspaceEndpointTemplate:
          'https://{workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
        defaultModel: 'qwen3.7-plus',
        region: 'cn-beijing',
      },
      glm: {
        providerId: 'glm',
        displayName: 'GLM',
        endpoint: GLM_CHAT_COMPLETIONS_ENDPOINT,
        defaultModel: 'glm-5.2',
        region: 'cn-mainland-endpoint',
      },
      kimi: {
        providerId: 'kimi',
        displayName: 'Kimi',
        endpoint: KIMI_CHAT_COMPLETIONS_ENDPOINT,
        defaultModel: 'kimi-k3',
        region: 'cn-mainland-endpoint',
      },
    });
    expect(Object.isFrozen(MAINLAND_MODEL_PROVIDER_CATALOG)).toBe(true);
    expect(Object.values(MAINLAND_MODEL_PROVIDER_CATALOG).every(Object.isFrozen)).toBe(true);
  });

  it.each([
    {
      providerId: 'minimax',
      endpoint: MINIMAX_CHAT_COMPLETIONS_ENDPOINT,
      model: 'MiniMax-M3',
      thinking: {
        thinking: { type: 'disabled' },
        reasoning_split: true,
        temperature: 0.1,
      },
    },
    {
      providerId: 'qwen',
      endpoint: QWEN_CHAT_COMPLETIONS_ENDPOINT,
      model: 'qwen3.7-plus',
      thinking: { enable_thinking: false },
    },
    {
      providerId: 'glm',
      endpoint: GLM_CHAT_COMPLETIONS_ENDPOINT,
      model: 'glm-5.2',
      thinking: { thinking: { type: 'disabled' } },
    },
    {
      providerId: 'kimi',
      endpoint: KIMI_CHAT_COMPLETIONS_ENDPOINT,
      model: 'kimi-k3',
      thinking: { reasoning_effort: 'low' },
    },
  ] as const)(
    'sends the exact common request subset and fixed thinking parameters for $providerId',
    async ({ providerId, endpoint, model, thinking }) => {
      const fetcher: MainlandOpenAICompatibleFetch = vi.fn(async () =>
        completedResponse(undefined, { model }),
      );
      const clockValues = [1_000, 1_037];
      const generationProvider = provider(providerId, fetcher, {
        now: () => clockValues.shift() ?? 1_037,
      });

      await expect(generationProvider.generateStructured(request)).resolves.toEqual({
        value: { answer: 'synthetic answer' },
        metadata: {
          provider: providerId,
          model,
          version: model,
          region: MAINLAND_MODEL_PROVIDER_CATALOG[providerId].region,
          retention: 'provider_default',
          latencyMs: 37,
          inputUnits: 31,
          outputUnits: 8,
          correlationId: 'cor_mainland_1',
          upstreamRequestId: 'chatcmpl_mainland_1',
        },
      });

      expect(generationProvider.provider).toBe(providerId);
      expect(generationProvider.endpoint).toBe(endpoint);
      expect(generationProvider.approvedForSensitiveData).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(1);
      const call = vi.mocked(fetcher).mock.calls[0];
      if (!call) throw new Error('Expected one provider request');
      expect(call[0]).toBe(endpoint);
      expect(call[1]).toMatchObject({
        method: 'POST',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          authorization: 'Bearer fixture-synthetic-mainland-credential',
          'content-type': 'application/json',
        },
      });

      const body = JSON.parse(call[1].body) as Record<string, unknown>;
      expect(body['model']).toBe(model);
      expect(body['stream']).toBe(false);
      const tokenLimitKey = providerId === 'glm' ? 'max_tokens' : 'max_completion_tokens';
      expect(body[tokenLimitKey]).toBe(512);
      expect(body).toMatchObject(thinking);
      const structuredOutputKeys = providerId === 'minimax' ? [] : ['response_format'];
      expect(Object.keys(body).sort()).toEqual(
        [
          'model',
          'messages',
          'stream',
          tokenLimitKey,
          ...structuredOutputKeys,
          ...Object.keys(thinking),
        ].sort(),
      );
      if (providerId === 'qwen' || providerId === 'kimi') {
        expect(body['response_format']).toMatchObject({
          type: 'json_schema',
          json_schema: {
            name: 'agent_decision_v1',
            strict: true,
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['answer'],
            },
          },
        });
      } else if (providerId === 'glm') {
        expect(body['response_format']).toEqual({ type: 'json_object' });
      } else {
        expect(body).not.toHaveProperty('response_format');
      }
      if (providerId === 'minimax') {
        expect(body['temperature']).toBe(0.1);
      } else {
        expect(body).not.toHaveProperty('temperature');
      }
      expect(body).not.toHaveProperty('tools');
      const messages = body['messages'] as Array<{ role: string; content: string }>;
      expect(messages).toHaveLength(2);
      expect(messages[0]?.role).toBe('system');
      expect(messages[0]?.content).toContain('Answer the synthetic request safely.');
      expect(messages[0]?.content).toContain(
        'You must return exactly one JSON value and no other text.',
      );
      expect(messages[0]?.content).toContain('"additionalProperties":false');
      expect(messages[0]?.content).toContain('"answer"');
      expect(messages[1]).toEqual({
        role: 'user',
        content: JSON.stringify({
          schemaName: 'agent_decision_v1',
          schemaVersion: '2',
          promptTemplateVersion: 'mainland-v3',
          userInput: 'synthetic question',
          context: { childAlias: 'synthetic-child', coarseAgeBand: 'toddler' },
        }),
      });
    },
  );

  it('uses the fixed Qwen workspace host when a strictly valid workspace id is present', async () => {
    const fetcher: MainlandOpenAICompatibleFetch = vi.fn(async () => completedResponse());
    const generationProvider = provider('qwen', fetcher, {
      qwenWorkspaceId: 'ws-abc123',
    });

    await generationProvider.generateStructured(request);

    expect(generationProvider.endpoint).toBe(
      'https://ws-abc123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
    );
    const call = vi.mocked(fetcher).mock.calls[0];
    if (!call) throw new Error('Expected one Qwen workspace request');
    expect(call[0]).toBe(generationProvider.endpoint);
  });

  it('accepts only the reviewed default model and no URL or header overrides', () => {
    for (const invalidOptions of [
      { providerId: 'glm', apiKey: 'fixture-credential', model: 'glm-5.2-20260901' },
      { providerId: 'glm', apiKey: 'fixture-credential', model: 'https://private.invalid/model' },
      { providerId: 'glm', apiKey: 'fixture-credential', endpoint: 'https://private.invalid' },
      { providerId: 'glm', apiKey: 'fixture-credential', headers: { 'x-private': 'value' } },
      { providerId: 'glm', apiKey: ' key-with-whitespace ' },
      { providerId: 'glm', apiKey: 'key\nwith-header-injection' },
    ]) {
      expect(configurationFailure(invalidOptions)).toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
      });
    }
  });

  it('rejects invalid workspace placement and hostname input before network access', () => {
    const invalidOptions = [
      { providerId: 'qwen', apiKey: 'fixture-credential', qwenWorkspaceId: 'ws.example.com' },
      { providerId: 'qwen', apiKey: 'fixture-credential', qwenWorkspaceId: '-workspace' },
      { providerId: 'glm', apiKey: 'fixture-credential', qwenWorkspaceId: 'ws-valid' },
    ];
    for (const options of invalidOptions) {
      expect(configurationFailure(options)).toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
      });
    }
  });

  it('allows family-sensitive requests only with the exact admin approval and catalog region', async () => {
    const fetcher: MainlandOpenAICompatibleFetch = vi.fn(async () => completedResponse());
    await expect(
      provider('kimi', fetcher).generateStructured({
        ...request,
        classification: 'family_sensitive',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_REGION_NOT_APPROVED', retryable: false });
    expect(fetcher).not.toHaveBeenCalled();

    const approved = new MainlandOpenAICompatibleGenerationProvider({
      providerId: 'kimi',
      apiKey: 'fixture-family-sensitive-credential',
      dataHandling: {
        mode: 'family_sensitive_alpha',
        reviewedApprovalId: LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
        region: 'cn-mainland-endpoint',
        retention: 'contractual',
      },
      testOnlyFetch: fetcher,
      testOnlyNow: () => 1_000,
    });

    await expect(
      approved.generateStructured({ ...request, classification: 'family_sensitive' }),
    ).resolves.toMatchObject({
      value: { answer: 'synthetic answer' },
      metadata: { region: 'cn-mainland-endpoint', retention: 'contractual' },
    });
    expect(approved.approvedForSensitiveData).toBe(true);
    expect(approved.descriptor.approvalPolicyId).toBe(
      LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
    );

    expect(
      configurationFailure({
        providerId: 'qwen',
        apiKey: 'fixture-credential',
        dataHandling: {
          mode: 'family_sensitive_alpha',
          reviewedApprovalId: LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
          region: 'cn-mainland-endpoint',
          retention: 'none',
        },
      }),
    ).toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID' });
  });

  it.each([
    ['not response JSON', new Response('{private-invalid-json', { status: 200 })],
    [
      'not content JSON',
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'private-invalid-json' } }],
        }),
        { status: 200 },
      ),
    ],
    ['schema-invalid content', completedResponse({ answer: '', privateValue: 'do-not-echo' })],
    ['strict-extra-property content', completedResponse({ answer: 'ok', privateExtra: true })],
    [
      'prose-prefixed content',
      completedResponse(undefined, {
        content: 'Here is the result:\n{"answer":"private answer"}',
      }),
    ],
    [
      'unfinished thinking content',
      completedResponse(undefined, {
        content: '<think>private unfinished reasoning\n{"answer":"private answer"}',
      }),
    ],
  ])(
    'rejects %s with a fixed error and without echoing provider content',
    async (_name, response) => {
      const privateBody = await response.clone().text();
      const error = await provider(
        'minimax',
        vi.fn(async () => response.clone()),
      )
        .generateStructured(request)
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
      expect(String(error)).not.toContain('private');
      expect(String(error)).not.toContain(privateBody);
    },
  );

  it.each([
    ['json fence', ' \n```json\n{"answer":"synthetic fenced answer"}\n```\n '],
    ['uppercase json fence', '```JSON\n{"answer":"synthetic fenced answer"}\n```'],
    ['unlabelled fence', '```\n{"answer":"synthetic fenced answer"}\n```'],
    [
      'leading thinking block',
      '<think>private reasoning that must be discarded</think>\n{"answer":"synthetic fenced answer"}',
    ],
    [
      'leading thinking block plus fence',
      '<think>private reasoning that must be discarded</think>\n```json\n{"answer":"synthetic fenced answer"}\n```',
    ],
  ])('accepts one exact MiniMax %s before strict validation', async (_name, content) => {
    const generationProvider = provider(
      'minimax',
      vi.fn(async () => completedResponse(undefined, { content })),
    );

    await expect(generationProvider.generateStructured(request)).resolves.toMatchObject({
      value: { answer: 'synthetic fenced answer' },
    });
  });

  it('keeps valid content when optional upstream metadata is malformed', async () => {
    const generationProvider = provider(
      'minimax',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: null,
              model: { unexpected: true },
              usage: { prompt_tokens: null, completion_tokens: 'unknown' },
              choices: [
                {
                  finish_reason: null,
                  message: { content: JSON.stringify({ answer: 'synthetic answer' }) },
                },
              ],
            }),
            { status: 200, headers: { 'x-request-id': 'invalid request id' } },
          ),
      ),
    );

    const result = await generationProvider.generateStructured(request);
    expect(result.value).toEqual({ answer: 'synthetic answer' });
    expect(result.metadata).toMatchObject({
      provider: 'minimax',
      model: 'MiniMax-M3',
      version: 'MiniMax-M3',
    });
    expect(result.metadata).not.toHaveProperty('inputUnits');
    expect(result.metadata).not.toHaveProperty('outputUnits');
    expect(result.metadata).not.toHaveProperty('upstreamRequestId');
  });

  it('keeps strict schema validation after MiniMax wrapper normalization', async () => {
    const strictFailure = provider(
      'minimax',
      vi.fn(async () =>
        completedResponse(undefined, {
          content: '```json\n{"answer":"private","extra":"not-allowed"}\n```',
        }),
      ),
    );
    await expect(strictFailure.generateStructured(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
  });

  it('repairs one MiniMax schema-format failure without changing provider or relaxing validation', async () => {
    let attempt = 0;
    const fetcher: MainlandOpenAICompatibleFetch = vi.fn(async () => {
      attempt += 1;
      return attempt === 1
        ? completedResponse({ answer: '', privateExtra: 'must-not-be-accepted' })
        : completedResponse({ answer: 'synthetic repaired answer' });
    });
    const generationProvider = provider('minimax', fetcher);

    await expect(generationProvider.generateStructured(request)).resolves.toMatchObject({
      value: { answer: 'synthetic repaired answer' },
      metadata: { provider: 'minimax', model: 'MiniMax-M3' },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);

    const firstCall = vi.mocked(fetcher).mock.calls[0];
    const secondCall = vi.mocked(fetcher).mock.calls[1];
    if (!firstCall || !secondCall) throw new Error('Expected two MiniMax attempts');
    const firstBody = JSON.parse(firstCall[1].body) as {
      messages: Array<{ role: string; content: string }>;
    };
    const secondBody = JSON.parse(secondCall[1].body) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(secondCall[0]).toBe(MINIMAX_CHAT_COMPLETIONS_ENDPOINT);
    expect(secondBody.messages[0]?.content).toContain(
      'The preceding attempt was rejected by the local JSON parser',
    );
    expect(secondBody.messages[1]).toEqual(firstBody.messages[1]);
    expect(secondBody.messages[0]?.content).not.toContain('must-not-be-accepted');
  });

  it('stops after one MiniMax format repair when strict validation still fails', async () => {
    const fetcher: MainlandOpenAICompatibleFetch = vi.fn(async () =>
      completedResponse({ answer: '', privateExtra: 'still-invalid' }),
    );

    const error = await provider('minimax', fetcher)
      .generateStructured(request)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('still-invalid');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(['qwen', 'glm', 'kimi'] as const)(
    'rejects fenced JSON for non-MiniMax provider %s',
    async (providerId) => {
      const fenced = '```json\n{"answer":"private fenced answer"}\n```';
      const error = await provider(
        providerId,
        vi.fn(async () => completedResponse(undefined, { content: fenced })),
      )
        .generateStructured(request)
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
      expect(String(error)).not.toContain('private fenced answer');
    },
  );

  it.each(['length', 'max_tokens', 'max-completion-tokens', 'max_output_tokens', 'token_limit'])(
    'rejects the truncated finish reason %s without accepting valid partial JSON',
    async (reason) => {
      const generationProvider = provider(
        'minimax',
        vi.fn(async () => completedResponse(undefined, { finishReason: reason })),
      );

      await expect(generationProvider.generateStructured(request)).rejects.toMatchObject({
        code: 'PROVIDER_INVALID_OUTPUT',
        retryable: true,
      });
    },
  );

  it.each([
    [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [403, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [400, 'PROVIDER_UPSTREAM_REJECTED', false],
    [408, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
    [425, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
    [500, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
    [503, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
  ] as const)(
    'classifies HTTP %i without reading or retrying another provider',
    async (status, code, retryable) => {
      const cancel = vi.fn();
      const fetcher: MainlandOpenAICompatibleFetch = vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              cancel,
            }),
            { status },
          ),
      );
      await expect(provider('qwen', fetcher).generateStructured(request)).rejects.toMatchObject({
        code,
        retryable,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cancel).toHaveBeenCalledTimes(1);
    },
  );

  it('enforces request and declared/streamed response byte limits', async () => {
    const fetcher: MainlandOpenAICompatibleFetch = vi.fn(async () => completedResponse());
    await expect(
      provider('glm', fetcher).generateStructured({
        ...request,
        context: { oversized: 'x'.repeat(MAX_MAINLAND_CHAT_COMPLETIONS_REQUEST_BYTES) },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_PAYLOAD_TOO_LARGE', retryable: false });
    expect(fetcher).not.toHaveBeenCalled();

    const declaredCancel = vi.fn();
    const declaredOversize: MainlandOpenAICompatibleFetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            cancel: declaredCancel,
          }),
          {
            status: 200,
            headers: {
              'content-length': String(MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES + 1),
            },
          },
        ),
    );
    await expect(
      provider('glm', declaredOversize).generateStructured(request),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(declaredCancel).toHaveBeenCalledTimes(1);

    const streamedOversize: MainlandOpenAICompatibleFetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(MAX_MAINLAND_CHAT_COMPLETIONS_RESPONSE_BYTES));
              controller.enqueue(new Uint8Array([1]));
              controller.close();
            },
          }),
          { status: 200 },
        ),
    );
    await expect(
      provider('kimi', streamedOversize).generateStructured(request),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
  });

  it('propagates caller abort and applies a single timeout to fetch', async () => {
    let abortSignal: AbortSignal | undefined;
    const abortFetcher: MainlandOpenAICompatibleFetch = vi.fn(
      async (_input: string, init: MainlandOpenAICompatibleRequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          abortSignal = init.signal;
          init.signal.addEventListener('abort', () => reject(new Error('private abort')), {
            once: true,
          });
        }),
    );
    const controller = new AbortController();
    const abortedResult = provider('minimax', abortFetcher).generateStructured({
      ...request,
      signal: controller.signal,
    });
    controller.abort();
    await expect(abortedResult).rejects.toMatchObject({
      code: 'PROVIDER_ABORTED',
      retryable: false,
    });
    expect(abortSignal?.aborted).toBe(true);

    let timeoutSignal: AbortSignal | undefined;
    const timeoutFetcher: MainlandOpenAICompatibleFetch = vi.fn(
      async (_input: string, init: MainlandOpenAICompatibleRequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          timeoutSignal = init.signal;
          init.signal.addEventListener('abort', () => reject(new Error('private timeout')), {
            once: true,
          });
        }),
    );
    await expect(
      provider('kimi', timeoutFetcher).generateStructured({ ...request, timeoutMs: 5 }),
    ).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: true });
    expect(timeoutSignal?.aborted).toBe(true);
  });
});
