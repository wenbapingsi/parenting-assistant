import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';

import {
  MAX_OPENAI_RESPONSE_BYTES,
  OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
  OPENAI_RESPONSES_ENDPOINT,
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
  OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION,
  OpenAIResponsesGenerationProvider,
  type GenerationRequest,
  type OpenAIResponsesFetch,
  type OpenAIResponsesRequestInit,
} from './index.js';

const MODEL = OPENAI_SYNTHETIC_APPROVED_MODEL;
const responseSchema = z.object({ answer: z.string().min(1) }).strict();

const request: GenerationRequest<{ answer: string }> = {
  schema: responseSchema,
  systemInstructions: 'Return one synthetic answer.',
  userInput: 'synthetic question',
  context: { childAlias: 'synthetic-child', coarseAgeBand: 'toddler' },
  classification: 'synthetic',
  correlationId: 'cor_generation_1',
  requestId: 'generation_run_1_attempt_1',
  schemaName: 'agent_decision_v1',
  schemaVersion: '1',
  promptTemplateVersion: 'synthetic-v1',
  timeoutMs: 100,
  maxOutputTokens: 512,
};

function completedResponse(
  value: unknown = { answer: 'synthetic answer' },
  options: Readonly<{
    model?: string;
    upstreamRequestId?: string;
  }> = {},
): Response {
  return new Response(
    JSON.stringify({
      id: 'resp_synthetic_1',
      status: 'completed',
      model: options.model ?? MODEL,
      output: [
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: JSON.stringify(value), annotations: [] }],
        },
      ],
      usage: {
        input_tokens: 41,
        output_tokens: 7,
        total_tokens: 48,
      },
    }),
    {
      status: 200,
      headers: { 'x-request-id': options.upstreamRequestId ?? 'req_openai_synthetic_1' },
    },
  );
}

function provider(
  fetcher: OpenAIResponsesFetch,
  now: () => number = () => 1_000,
): OpenAIResponsesGenerationProvider {
  return new OpenAIResponsesGenerationProvider({
    apiKey: 'synthetic-openai-api-key-fixture',
    model: MODEL,
    testOnlyFetch: fetcher,
    testOnlyNow: now,
  });
}

describe('OpenAI Responses generation provider', () => {
  it('sends the fixed synthetic structured-output contract and records bounded metadata', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () =>
      completedResponse({ answer: 'synthetic answer' }),
    );
    const clockValues = [1_000, 1_025];
    const generationProvider = provider(fetcher, () => clockValues.shift() ?? 1_025);

    await expect(generationProvider.generateStructured(request)).resolves.toEqual({
      value: { answer: 'synthetic answer' },
      metadata: {
        provider: 'openai-responses',
        model: MODEL,
        version: MODEL,
        region: OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.region,
        retention: OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.retention,
        latencyMs: 25,
        inputUnits: 41,
        outputUnits: 7,
        correlationId: 'cor_generation_1',
        upstreamRequestId: 'req_openai_synthetic_1',
      },
    });

    expect(generationProvider.approvedForSensitiveData).toBe(false);
    expect(generationProvider.descriptor).toEqual({
      provider: 'openai-responses',
      model: MODEL,
      modelVersion: MODEL,
      region: OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.region,
      retention: OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.retention,
      approvalPolicyId: OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    const call = vi.mocked(fetcher).mock.calls[0];
    if (!call) throw new Error('Expected one synthetic fetch call');
    expect(call[0]).toBe(OPENAI_RESPONSES_ENDPOINT);
    const init = call[1];
    expect(init).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    const headers = init.headers;
    expect(headers['x-client-request-id']).toBe('generation_run_1_attempt_1');
    expect(headers['authorization']).toBe('Bearer synthetic-openai-api-key-fixture');

    const body = JSON.parse(init.body) as {
      model: string;
      store: boolean;
      stream: boolean;
      tools?: unknown;
      max_output_tokens: number;
      text: {
        format: {
          type: string;
          name: string;
          strict: boolean;
          schema: {
            type: string;
            properties: Record<string, unknown>;
            required: string[];
            additionalProperties: boolean;
            $schema?: unknown;
          };
        };
      };
      metadata: Record<string, string>;
      input: Array<{ content: Array<{ text: string }> }>;
    };
    expect(body.model).toBe(MODEL);
    expect(body.store).toBe(false);
    expect(body.stream).toBe(false);
    expect(body.tools).toBeUndefined();
    expect(body.max_output_tokens).toBe(512);
    expect(body.text.format).toMatchObject({
      type: 'json_schema',
      name: 'agent_decision_v1',
      strict: true,
      schema: {
        type: 'object',
        required: ['answer'],
        additionalProperties: false,
      },
    });
    expect(body.text.format.schema.$schema).toBeUndefined();
    expect(body.metadata).toEqual({
      request_id: 'generation_run_1_attempt_1',
      schema_version: '1',
      prompt_template_version: 'synthetic-v1',
    });
    expect(JSON.parse(body.input[0]?.content[0]?.text ?? '')).toEqual({
      schemaVersion: '1',
      promptTemplateVersion: 'synthetic-v1',
      userInput: 'synthetic question',
      context: { childAlias: 'synthetic-child', coarseAgeBand: 'toddler' },
    });
  });

  it('fails closed for family-sensitive data before schema conversion or network access', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () => completedResponse());
    const generationProvider = provider(fetcher);

    await expect(
      generationProvider.generateStructured({
        ...request,
        classification: 'family_sensitive',
        schema: z.date(),
      }),
    ).rejects.toMatchObject({
      code: 'PROVIDER_REGION_NOT_APPROVED',
      retryable: false,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['none', 'contractual'] as const)(
    'allows family-sensitive Alpha traffic with reviewed %s retention handling',
    async (retention) => {
      const fetcher: OpenAIResponsesFetch = vi.fn(async () =>
        completedResponse({ answer: 'family-sensitive answer' }),
      );
      const generationProvider = new OpenAIResponsesGenerationProvider({
        apiKey: 'synthetic-openai-api-key-fixture',
        model: MODEL,
        dataHandling: {
          mode: 'family_sensitive_alpha',
          reviewedApprovalId: OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
          region: 'eu-west-1',
          retention,
        },
        testOnlyFetch: fetcher,
        testOnlyNow: () => 1_000,
      });

      await expect(
        generationProvider.generateStructured({
          ...request,
          userInput: 'family-sensitive question',
          context: { childAlias: 'family-child', coarseAgeBand: 'toddler' },
          classification: 'family_sensitive',
        }),
      ).resolves.toMatchObject({
        value: { answer: 'family-sensitive answer' },
        metadata: {
          region: 'eu-west-1',
          retention,
        },
      });

      expect(generationProvider.approvedForSensitiveData).toBe(true);
      expect(generationProvider.descriptor).toEqual({
        provider: 'openai-responses',
        model: MODEL,
        modelVersion: MODEL,
        region: 'eu-west-1',
        retention,
        approvalPolicyId: OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
      const call = vi.mocked(fetcher).mock.calls[0];
      if (!call) throw new Error('Expected one family-sensitive fetch call');
      const body = JSON.parse(call[1].body) as {
        input: Array<{ content: Array<{ text: string }> }>;
      };
      expect(JSON.parse(body.input[0]?.content[0]?.text ?? '')).toMatchObject({
        userInput: 'family-sensitive question',
        context: { childAlias: 'family-child', coarseAgeBand: 'toddler' },
      });
    },
  );

  it.each([
    {
      name: 'unreviewed approval id',
      dataHandling: {
        mode: 'family_sensitive_alpha',
        reviewedApprovalId: 'unreviewed-alpha-id',
        region: 'eu-west-1',
        retention: 'none',
      },
    },
    {
      name: 'provider-default region',
      dataHandling: {
        mode: 'family_sensitive_alpha',
        reviewedApprovalId: OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
        region: 'openai-default',
        retention: 'none',
      },
    },
    {
      name: 'global region',
      dataHandling: {
        mode: 'family_sensitive_alpha',
        reviewedApprovalId: OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
        region: 'global',
        retention: 'none',
      },
    },
    {
      name: 'provider-default retention',
      dataHandling: {
        mode: 'family_sensitive_alpha',
        reviewedApprovalId: OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
        region: 'eu-west-1',
        retention: 'provider_default',
      },
    },
  ])('rejects $name instead of enabling sensitive-data approval', ({ dataHandling }) => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () => completedResponse());
    let error: unknown;
    try {
      new OpenAIResponsesGenerationProvider({
        apiKey: 'synthetic-openai-api-key-fixture',
        model: MODEL,
        dataHandling,
        testOnlyFetch: fetcher,
      } as unknown as ConstructorParameters<typeof OpenAIResponsesGenerationProvider>[0]);
    } catch (caught) {
      error = caught;
    }

    expect(error).toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps the original GenerationRequest shape compatible through safe defaults', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () => completedResponse());
    await expect(
      provider(fetcher).generateStructured({
        schema: responseSchema,
        systemInstructions: 'Return a synthetic answer.',
        userInput: 'synthetic input',
        context: {},
        classification: 'synthetic',
        correlationId: 'cor_legacy_request_1',
        timeoutMs: 100,
      }),
    ).resolves.toMatchObject({ value: { answer: 'synthetic answer' } });

    const call = vi.mocked(fetcher).mock.calls[0];
    if (!call) throw new Error('Expected one synthetic fetch call');
    expect(call[1].headers['x-client-request-id']).toBe('cor_legacy_request_1');
    const body = JSON.parse(call[1].body) as {
      max_output_tokens: number;
      text: { format: { name: string } };
      metadata: Record<string, string>;
    };
    expect(body).toMatchObject({
      max_output_tokens: 1_024,
      text: { format: { name: 'structured_response' } },
      metadata: {
        request_id: 'cor_legacy_request_1',
        schema_version: '1',
        prompt_template_version: '1',
      },
    });
  });

  it('rejects a model that is not in the code-reviewed synthetic approval snapshot', () => {
    let error: unknown;
    try {
      new OpenAIResponsesGenerationProvider({
        apiKey: 'synthetic-openai-api-key-fixture',
        model: 'gpt-4.1-mini-2025-04-14',
        testOnlyFetch: vi.fn(async () => completedResponse()),
      } as unknown as ConstructorParameters<typeof OpenAIResponsesGenerationProvider>[0]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
  });

  it('rejects schemas outside the OpenAI strict subset before network access', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () => completedResponse());
    const generationProvider = provider(fetcher);

    await expect(
      generationProvider.generateStructured({
        ...request,
        schema: z.object({ answer: z.string(), optional: z.string().optional() }).strict(),
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    await expect(
      generationProvider.generateStructured({ ...request, schema: z.string() }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID', retryable: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'invalid response JSON',
      response: new Response('{private-invalid-json', { status: 200 }),
    },
    {
      name: 'invalid structured output JSON',
      response: new Response(
        JSON.stringify({
          id: 'resp_invalid_json',
          status: 'completed',
          model: MODEL,
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: '{private-output-json' }],
            },
          ],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        }),
        { status: 200 },
      ),
    },
    {
      name: 'schema-invalid structured output',
      response: completedResponse({ answer: '' }),
    },
    {
      name: 'unexpected response model',
      response: completedResponse({ answer: 'synthetic' }, { model: 'gpt-unapproved' }),
    },
  ])('rejects $name without disclosing the upstream body', async ({ response }) => {
    const privateBody = await response.clone().text();
    const fetcher: OpenAIResponsesFetch = vi.fn(async () => response);
    const error = await provider(fetcher)
      .generateStructured(request)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: true });
    expect(String(error)).not.toContain('private-');
    expect(String(error)).not.toContain(privateBody);
  });

  it('rejects declared and streamed response bodies above the hard byte limit', async () => {
    const declaredCancel = vi.fn();
    const declaredOversize: OpenAIResponsesFetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            cancel: declaredCancel,
          }),
          {
            status: 200,
            headers: { 'content-length': String(MAX_OPENAI_RESPONSE_BYTES + 1) },
          },
        ),
    );
    await expect(provider(declaredOversize).generateStructured(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
    expect(declaredCancel).toHaveBeenCalledTimes(1);

    const streamedOversize: OpenAIResponsesFetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(MAX_OPENAI_RESPONSE_BYTES));
              controller.enqueue(new Uint8Array([1]));
              controller.close();
            },
          }),
          { status: 200 },
        ),
    );
    await expect(provider(streamedOversize).generateStructured(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
      retryable: true,
    });
  });

  it('parses refusals and incomplete responses into fixed sanitized classifications', async () => {
    const refusalBody = JSON.stringify({
      id: 'resp_refusal',
      status: 'completed',
      model: MODEL,
      output: [
        {
          type: 'message',
          content: [{ type: 'refusal', refusal: 'private refusal explanation' }],
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    });
    const refusal = await provider(vi.fn(async () => new Response(refusalBody, { status: 200 })))
      .generateStructured(request)
      .catch((caught: unknown) => caught);
    expect(refusal).toMatchObject({ code: 'PROVIDER_UPSTREAM_REJECTED', retryable: false });
    expect(String(refusal)).not.toContain('private refusal');

    const incompleteBody = JSON.stringify({
      id: 'resp_incomplete',
      status: 'incomplete',
      model: MODEL,
      output: [],
      incomplete_details: { reason: 'max_output_tokens' },
      usage: { input_tokens: 1, output_tokens: 512, total_tokens: 513 },
    });
    await expect(
      provider(vi.fn(async () => new Response(incompleteBody, { status: 200 }))).generateStructured(
        request,
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_INVALID_OUTPUT', retryable: false });
  });

  it.each([
    [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [403, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [400, 'PROVIDER_UPSTREAM_REJECTED', false],
    [408, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
    [500, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
    [503, 'PROVIDER_UPSTREAM_UNAVAILABLE', true],
  ] as const)(
    'classifies HTTP %i without reading or echoing its body',
    async (status, code, retryable) => {
      const privateBody = 'private upstream error with prompt material';
      const fetcher: OpenAIResponsesFetch = vi.fn(
        async () => new Response(privateBody, { status }),
      );
      const error = await provider(fetcher)
        .generateStructured(request)
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ code, retryable });
      expect(String(error)).not.toContain(privateBody);
    },
  );

  it('cancels unread error bodies before returning a fixed HTTP classification', async () => {
    const cancel = vi.fn();
    const fetcher: OpenAIResponsesFetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            cancel,
          }),
          { status: 429 },
        ),
    );

    await expect(provider(fetcher).generateStructured(request)).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      retryable: true,
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('propagates caller cancellation to the actual fetch signal', async () => {
    let observedSignal: AbortSignal | undefined;
    const fetcher: OpenAIResponsesFetch = vi.fn(
      async (_input: typeof OPENAI_RESPONSES_ENDPOINT, init: OpenAIResponsesRequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          observedSignal = init.signal;
          init.signal.addEventListener(
            'abort',
            () => reject(new Error('private aborted upstream detail')),
            { once: true },
          );
        }),
    );
    const controller = new AbortController();
    const result = provider(fetcher).generateStructured({ ...request, signal: controller.signal });
    controller.abort();

    const error = await result.catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_ABORTED', retryable: false });
    expect(String(error)).not.toContain('private aborted upstream detail');
    expect(observedSignal?.aborted).toBe(true);
  });

  it('applies one deadline to fetch and signals upstream cancellation', async () => {
    let observedSignal: AbortSignal | undefined;
    const fetcher: OpenAIResponsesFetch = vi.fn(
      async (_input: typeof OPENAI_RESPONSES_ENDPOINT, init: OpenAIResponsesRequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          observedSignal = init.signal;
          init.signal.addEventListener('abort', () => reject(new Error('private timeout detail')), {
            once: true,
          });
        }),
    );

    const error = await provider(fetcher)
      .generateStructured({ ...request, timeoutMs: 5 })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: true });
    expect(String(error)).not.toContain('private timeout detail');
    expect(observedSignal?.aborted).toBe(true);
  });

  it('ignores a response that arrives after the deadline', async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    let observedSignal: AbortSignal | undefined;
    const cancel = vi.fn();
    const fetcher: OpenAIResponsesFetch = vi.fn(
      async (_input: typeof OPENAI_RESPONSES_ENDPOINT, init: OpenAIResponsesRequestInit) =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
          observedSignal = init.signal;
        }),
    );
    const result = provider(fetcher).generateStructured({ ...request, timeoutMs: 5 });

    await expect(result).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT', retryable: true });
    expect(observedSignal?.aborted).toBe(true);
    resolveFetch?.(
      new Response(
        new ReadableStream<Uint8Array>({
          cancel,
        }),
        { status: 200 },
      ),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('sanitizes transport failures', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () => {
      throw new Error('private prompt and credential detail');
    });
    const error = await provider(fetcher)
      .generateStructured(request)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'PROVIDER_UPSTREAM_UNAVAILABLE', retryable: true });
    expect(String(error)).not.toContain('private prompt');
  });
});
