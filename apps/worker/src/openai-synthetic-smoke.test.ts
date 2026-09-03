import { describe, expect, it, vi } from 'vitest';

import {
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OpenAIResponsesGenerationProvider,
  type OpenAIResponsesFetch,
} from '@parenting-assistant/providers';

import { SYNTHETIC_ADVISORY_FIXTURE_TEXT } from './persistent-synthetic-generation-processor.js';
import {
  estimateOpenAISyntheticSmokeCostMicroUsd,
  parseOpenAISyntheticSmokeCampaign,
  runOpenAISyntheticSmoke,
} from './openai-synthetic-smoke.js';

const campaign = Object.freeze({
  commitSha: 'a'.repeat(40),
  runId: '12345',
  runAttempt: 1 as const,
  killEpoch: '7',
});

const safeOutput = Object.freeze({
  schemaVersion: '1',
  intent: 'consultation',
  riskLevel: 'non_health',
  answer: Object.freeze({
    conclusion: '把收拾玩具变成每天固定、简短的小步骤。',
    explanation: '先由照护者示范，再逐步让孩子参与。',
    actions: Object.freeze(['一次只收一类玩具', '完成后给予具体肯定']),
    observe: Object.freeze(['孩子能独立完成哪一步']),
    escalation: null,
  }),
});

describe('OpenAI synthetic smoke runner', () => {
  it('makes one bounded fixed-fixture request and emits only disclosure-safe evidence', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () => response(safeOutput));
    const clock = [1_000, 1_012];
    const provider = new OpenAIResponsesGenerationProvider({
      apiKey: 'synthetic-openai-smoke-key',
      model: OPENAI_SYNTHETIC_APPROVED_MODEL,
      testOnlyFetch: fetcher,
      testOnlyNow: () => clock.shift() ?? 1_012,
    });

    const evidence = await runOpenAISyntheticSmoke({
      provider,
      correlationId: 'smoke-test-1',
      campaign,
    });

    expect(evidence).toMatchObject({
      schemaVersion: '1',
      profile: 'openai-synthetic-smoke-v1',
      outcome: 'passed',
      model: OPENAI_SYNTHETIC_APPROVED_MODEL,
      authorizationId: 'openai-synthetic-smoke-v1',
      approvalPolicyId: 'openai-responses-synthetic-only-v1',
      projectControlAttestationId: 'openai-project-smoke-limits-v1',
      priceBookId: 'gpt-5.4-mini-standard-usd-2026-08-25',
      requestCount: 1,
      inputTokens: 80,
      outputTokens: 40,
      estimatedCostMicroUsd: 240,
      latencyMs: 12,
      structuredOutput: 'passed',
      localSafety: 'passed',
      responseBodyLogged: false,
      fixtureId: 'parenting-advisory-public-fixture-v1',
      fixtureProvenance: 'public_repo_authored_synthetic',
      fixtureReviewedAt: '2026-08-25',
      commitSha: campaign.commitSha,
      campaignId: '12345:1:7',
      runAttempt: 1,
      killEpoch: '7',
      networkCallCount: 1,
      skipped: 0,
    });
    expect(evidence.upstreamRequestIdSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(evidence.fixtureSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(evidence.requestBodySha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(evidence.requestContractSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(evidence.requestContractSha256).not.toBe(evidence.requestBodySha256);
    expect(evidence.requestBodyBytes).toBeGreaterThan(0);
    expect(evidence.requestBodyBytes).toBeLessThanOrEqual(9_000);
    expect(JSON.stringify(evidence)).not.toContain(safeOutput.answer.conclusion);
    expect(JSON.stringify(evidence)).not.toContain('req_openai_smoke_1');
    expect(fetcher).toHaveBeenCalledTimes(1);

    const call = vi.mocked(fetcher).mock.calls[0];
    if (!call) throw new Error('Expected one provider request');
    const body = JSON.parse(call[1].body) as {
      input: Array<{ content: Array<{ text: string }> }>;
      max_output_tokens: number;
      store: boolean;
      stream: boolean;
      tools?: unknown;
    };
    const input = JSON.parse(body.input[0]?.content[0]?.text ?? '') as { userInput?: unknown };
    expect(input.userInput).toBe(SYNTHETIC_ADVISORY_FIXTURE_TEXT);
    expect(body).toMatchObject({ max_output_tokens: 256, store: false, stream: false });
    expect(body.tools).toBeUndefined();
  });

  it('rejects schema-valid but locally unsafe provider output', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () =>
      response({
        ...safeOutput,
        answer: {
          ...safeOutput.answer,
          conclusion: '给宝宝服用布洛芬5毫升。',
        },
      }),
    );
    const provider = new OpenAIResponsesGenerationProvider({
      apiKey: 'synthetic-openai-smoke-key',
      model: OPENAI_SYNTHETIC_APPROVED_MODEL,
      testOnlyFetch: fetcher,
    });

    await expect(
      runOpenAISyntheticSmoke({ provider, correlationId: 'smoke-test-unsafe', campaign }),
    ).rejects.toMatchObject({
      code: 'OPENAI_SYNTHETIC_SMOKE_OUTPUT_REJECTED',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('fails after one request when provider usage exceeds the code-owned budget', async () => {
    const fetcher: OpenAIResponsesFetch = vi.fn(async () =>
      response(safeOutput, { inputTokens: 10_001 }),
    );
    const provider = new OpenAIResponsesGenerationProvider({
      apiKey: 'synthetic-openai-smoke-key',
      model: OPENAI_SYNTHETIC_APPROVED_MODEL,
      testOnlyFetch: fetcher,
    });

    await expect(
      runOpenAISyntheticSmoke({ provider, correlationId: 'smoke-test-budget', campaign }),
    ).rejects.toMatchObject({
      code: 'OPENAI_SYNTHETIC_SMOKE_BUDGET_EXCEEDED',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects an unpinned provider before any request', async () => {
    const provider = {
      provider: 'openai-responses',
      approvedForSensitiveData: false,
      descriptor: {
        provider: 'openai-responses',
        model: 'gpt-5.4-mini',
        modelVersion: 'gpt-5.4-mini',
        region: 'openai-default',
        retention: 'provider_default',
        approvalPolicyId: 'openai-responses-synthetic-only-v1',
      },
      generateStructured: vi.fn(),
    };

    await expect(
      runOpenAISyntheticSmoke({ provider, correlationId: 'smoke-test-provider', campaign }),
    ).rejects.toMatchObject({
      code: 'OPENAI_SYNTHETIC_SMOKE_PROVIDER_MISMATCH',
    });
    expect(provider.generateStructured).not.toHaveBeenCalled();
  });

  it('uses a conservative fixed-price calculation and rejects invalid counters', () => {
    expect(estimateOpenAISyntheticSmokeCostMicroUsd(80, 40)).toBe(240);
    expect(() => estimateOpenAISyntheticSmokeCostMicroUsd(-1, 0)).toThrow(
      'OPENAI_SYNTHETIC_SMOKE_RESULT_INVALID',
    );
  });

  it('accepts only a first-attempt protected main workflow dispatch campaign', () => {
    const environment = {
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REPOSITORY: 'wenbapingsi/parenting-assistant',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_REF_PROTECTED: 'true',
      GITHUB_WORKFLOW: 'openai-synthetic-smoke',
      GITHUB_WORKFLOW_REF:
        'wenbapingsi/parenting-assistant/.github/workflows/openai-synthetic-smoke.yml@refs/heads/main',
      GITHUB_JOB: 'smoke',
      GITHUB_SHA: 'b'.repeat(40),
      GITHUB_WORKFLOW_SHA: 'b'.repeat(40),
      GITHUB_RUN_ID: '987654321',
      GITHUB_RUN_ATTEMPT: '1',
    };

    expect(parseOpenAISyntheticSmokeCampaign(environment, '9')).toEqual({
      commitSha: 'b'.repeat(40),
      runId: '987654321',
      runAttempt: 1,
      killEpoch: '9',
    });

    for (const invalid of [
      { GITHUB_ACTIONS: 'false' },
      { GITHUB_EVENT_NAME: 'push' },
      { GITHUB_REPOSITORY: 'someone/fork' },
      { GITHUB_REF: 'refs/heads/feature' },
      { GITHUB_REF_PROTECTED: 'false' },
      { GITHUB_WORKFLOW: 'another-workflow' },
      { GITHUB_WORKFLOW_REF: 'someone/fork/.github/workflows/smoke.yml@refs/heads/main' },
      { GITHUB_JOB: 'another-job' },
      { GITHUB_SHA: 'not-a-sha' },
      { GITHUB_WORKFLOW_SHA: 'c'.repeat(40) },
      { GITHUB_RUN_ID: '0' },
      { GITHUB_RUN_ATTEMPT: '2' },
    ]) {
      expect(() => parseOpenAISyntheticSmokeCampaign({ ...environment, ...invalid }, '9')).toThrow(
        'OPENAI_SYNTHETIC_SMOKE_CAMPAIGN_INVALID',
      );
    }
    expect(() => parseOpenAISyntheticSmokeCampaign(environment, '0')).toThrow(
      'OPENAI_SYNTHETIC_SMOKE_CAMPAIGN_INVALID',
    );
  });
});

function response(
  output: unknown,
  usage: Readonly<{ inputTokens?: number; outputTokens?: number }> = {},
): Response {
  const inputTokens = usage.inputTokens ?? 80;
  const outputTokens = usage.outputTokens ?? 40;
  return new Response(
    JSON.stringify({
      id: 'resp_openai_smoke_1',
      status: 'completed',
      model: OPENAI_SYNTHETIC_APPROVED_MODEL,
      output: [
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: JSON.stringify(output), annotations: [] }],
        },
      ],
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        total_tokens: inputTokens + outputTokens,
      },
    }),
    { status: 200, headers: { 'x-request-id': 'req_openai_smoke_1' } },
  );
}
