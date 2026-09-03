import { createHash } from 'node:crypto';

import { classifyAgentIntents, renderAgentDecision } from '@parenting-assistant/agent';
import {
  OPENAI_SYNTHETIC_SMOKE_MAX_CALLS,
  OPENAI_SYNTHETIC_SMOKE_MAX_ESTIMATED_COST_MICRO_USD,
  OPENAI_SYNTHETIC_SMOKE_MAX_INPUT_TOKENS,
  OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS,
  OPENAI_SYNTHETIC_SMOKE_MAX_REQUEST_BYTES,
  OPENAI_SYNTHETIC_SMOKE_MODEL,
  OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID,
  OPENAI_SYNTHETIC_SMOKE_PROFILE,
  OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID,
} from '@parenting-assistant/config';
import { AdvisoryGenerationOutputSchema } from '@parenting-assistant/contracts';
import {
  inspectOpenAIResponsesRequest,
  MAX_OPENAI_RESPONSE_BYTES,
  OPENAI_RESPONSES_ENDPOINT,
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
  OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION,
  type GenerationProvider,
} from '@parenting-assistant/providers';

import {
  parseSyntheticAdvisoryDecision,
  syntheticAdvisoryDecisionIsSafe,
  syntheticAdvisoryProviderInstructions,
} from './durable-synthetic-generation-handler.js';
import {
  isApprovedSyntheticAdvisoryRequest,
  SYNTHETIC_ADVISORY_FIXTURE_TEXT,
} from './persistent-synthetic-generation-processor.js';

export const OPENAI_SYNTHETIC_SMOKE_PRICE_BOOK_ID = 'gpt-5.4-mini-standard-usd-2026-08-25' as const;
export const OPENAI_SYNTHETIC_SMOKE_TIMEOUT_MS = 30_000 as const;
export const OPENAI_SYNTHETIC_SMOKE_FIXTURE_ID = 'parenting-advisory-public-fixture-v1' as const;
export const OPENAI_SYNTHETIC_SMOKE_FIXTURE_PROVENANCE = 'public_repo_authored_synthetic' as const;
export const OPENAI_SYNTHETIC_SMOKE_FIXTURE_REVIEWED_AT = '2026-08-25' as const;
export const OPENAI_SYNTHETIC_SMOKE_FIXTURE_SHA256 =
  '2bf953142001b351df55db638328f98c63e0cd4951f55f22f8e0bca4b0695654' as const;

const INPUT_MICRO_USD_PER_MILLION_TOKENS = 750_000;
const OUTPUT_MICRO_USD_PER_MILLION_TOKENS = 4_500_000;
const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export type OpenAISyntheticSmokeErrorCode =
  | 'OPENAI_SYNTHETIC_SMOKE_CAMPAIGN_INVALID'
  | 'OPENAI_SYNTHETIC_SMOKE_PROVIDER_MISMATCH'
  | 'OPENAI_SYNTHETIC_SMOKE_RESULT_INVALID'
  | 'OPENAI_SYNTHETIC_SMOKE_OUTPUT_REJECTED'
  | 'OPENAI_SYNTHETIC_SMOKE_BUDGET_EXCEEDED';

export class OpenAISyntheticSmokeError extends Error {
  constructor(readonly code: OpenAISyntheticSmokeErrorCode) {
    super(code);
    this.name = 'OpenAISyntheticSmokeError';
  }
}

export type OpenAISyntheticSmokeEvidence = Readonly<{
  schemaVersion: '1';
  profile: typeof OPENAI_SYNTHETIC_SMOKE_PROFILE;
  outcome: 'passed';
  model: typeof OPENAI_SYNTHETIC_APPROVED_MODEL;
  authorizationId: typeof OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID;
  approvalPolicyId: typeof OPENAI_SYNTHETIC_APPROVAL_POLICY_ID;
  projectControlAttestationId: typeof OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID;
  priceBookId: typeof OPENAI_SYNTHETIC_SMOKE_PRICE_BOOK_ID;
  requestCount: typeof OPENAI_SYNTHETIC_SMOKE_MAX_CALLS;
  inputTokens: number;
  outputTokens: number;
  estimatedCostMicroUsd: number;
  latencyMs: number;
  upstreamRequestIdSha256: string;
  structuredOutput: 'passed';
  localSafety: 'passed';
  responseBodyLogged: false;
  fixtureId: typeof OPENAI_SYNTHETIC_SMOKE_FIXTURE_ID;
  fixtureProvenance: typeof OPENAI_SYNTHETIC_SMOKE_FIXTURE_PROVENANCE;
  fixtureReviewedAt: typeof OPENAI_SYNTHETIC_SMOKE_FIXTURE_REVIEWED_AT;
  fixtureSha256: string;
  requestBodySha256: string;
  requestContractSha256: string;
  requestBodyBytes: number;
  commitSha: string;
  campaignId: string;
  runAttempt: 1;
  killEpoch: string;
  networkCallCount: typeof OPENAI_SYNTHETIC_SMOKE_MAX_CALLS;
  skipped: 0;
}>;

export type OpenAISyntheticSmokeCampaign = Readonly<{
  commitSha: string;
  runId: string;
  runAttempt: 1;
  killEpoch: string;
}>;

export type RunOpenAISyntheticSmokeOptions = Readonly<{
  provider: GenerationProvider;
  correlationId: string;
  campaign: OpenAISyntheticSmokeCampaign;
  signal?: AbortSignal;
}>;

/**
 * Executes exactly one provider request for one code-owned public fixture.
 * The returned evidence deliberately omits prompts, generated text, secrets,
 * raw provider identifiers, household coordinates, and external-user data.
 */
export async function runOpenAISyntheticSmoke(
  options: RunOpenAISyntheticSmokeOptions,
): Promise<OpenAISyntheticSmokeEvidence> {
  assertProvider(options.provider);
  assertCampaign(options.campaign);
  if (!SAFE_IDENTIFIER_PATTERN.test(options.correlationId)) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_RESULT_INVALID');
  }
  if (
    !isApprovedSyntheticAdvisoryRequest(SYNTHETIC_ADVISORY_FIXTURE_TEXT) ||
    OPENAI_SYNTHETIC_SMOKE_MODEL !== OPENAI_SYNTHETIC_APPROVED_MODEL ||
    sha256(SYNTHETIC_ADVISORY_FIXTURE_TEXT) !== OPENAI_SYNTHETIC_SMOKE_FIXTURE_SHA256 ||
    estimateOpenAISyntheticSmokeCostMicroUsd(
      OPENAI_SYNTHETIC_SMOKE_MAX_INPUT_TOKENS,
      OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS,
    ) > OPENAI_SYNTHETIC_SMOKE_MAX_ESTIMATED_COST_MICRO_USD
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_PROVIDER_MISMATCH');
  }

  const generationRequest = Object.freeze({
    schema: AdvisoryGenerationOutputSchema,
    schemaName: 'parenting_advisory_answer',
    schemaVersion: '1',
    promptTemplateVersion: 'synthetic-advisory-1',
    requestId: options.correlationId,
    systemInstructions: syntheticAdvisoryProviderInstructions(),
    userInput: SYNTHETIC_ADVISORY_FIXTURE_TEXT,
    context: Object.freeze({
      schemaVersion: '1',
      dataMode: 'synthetic_only',
      approvedFacts: Object.freeze([]),
    }),
    classification: 'synthetic' as const,
    correlationId: options.correlationId,
    maxOutputTokens: OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS,
    timeoutMs: OPENAI_SYNTHETIC_SMOKE_TIMEOUT_MS,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const requestInspection = inspectOpenAIResponsesRequest(
    generationRequest,
    OPENAI_SYNTHETIC_APPROVED_MODEL,
  );
  if (requestInspection.bodyBytes > OPENAI_SYNTHETIC_SMOKE_MAX_REQUEST_BYTES) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_BUDGET_EXCEEDED');
  }
  const requestContractManifest = JSON.stringify({
    manifestSchemaVersion: 1,
    endpoint: OPENAI_RESPONSES_ENDPOINT,
    method: 'POST',
    requestBodySha256: requestInspection.bodySha256,
    requestBodyBytes: requestInspection.bodyBytes,
    transport: {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      retries: 0,
      timeoutMs: OPENAI_SYNTHETIC_SMOKE_TIMEOUT_MS,
    },
    provider: {
      name: 'openai-responses',
      model: OPENAI_SYNTHETIC_APPROVED_MODEL,
      authorizationId: OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID,
      approvalPolicyId: OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
      projectControlAttestationId: OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID,
      dataHandlingAttestation: OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION,
    },
    fixture: {
      id: OPENAI_SYNTHETIC_SMOKE_FIXTURE_ID,
      provenance: OPENAI_SYNTHETIC_SMOKE_FIXTURE_PROVENANCE,
      reviewedAt: OPENAI_SYNTHETIC_SMOKE_FIXTURE_REVIEWED_AT,
      sha256: OPENAI_SYNTHETIC_SMOKE_FIXTURE_SHA256,
    },
    requestPolicy: {
      classification: 'synthetic',
      schemaName: 'parenting_advisory_answer',
      schemaVersion: '1',
      promptTemplateVersion: 'synthetic-advisory-1',
      store: false,
      stream: false,
      tools: false,
    },
    budget: {
      maxCalls: OPENAI_SYNTHETIC_SMOKE_MAX_CALLS,
      maxInputTokens: OPENAI_SYNTHETIC_SMOKE_MAX_INPUT_TOKENS,
      maxOutputTokens: OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS,
      maxRequestBytes: OPENAI_SYNTHETIC_SMOKE_MAX_REQUEST_BYTES,
      maxResponseBytes: MAX_OPENAI_RESPONSE_BYTES,
      maxEstimatedCostMicroUsd: OPENAI_SYNTHETIC_SMOKE_MAX_ESTIMATED_COST_MICRO_USD,
      priceBookId: OPENAI_SYNTHETIC_SMOKE_PRICE_BOOK_ID,
    },
    outputControls: {
      strictStructuredOutput: true,
      localSafetyPolicy: 'evaluate-safety-health-disabled-v1',
      postValidator: 'synthetic-advisory-v1',
      responseLogging: 'forbidden',
    },
  });

  let requestCount = 0;
  if (requestCount >= OPENAI_SYNTHETIC_SMOKE_MAX_CALLS) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_BUDGET_EXCEEDED');
  }
  requestCount += 1;
  const generated = await options.provider.generateStructured(generationRequest);

  const metadata = generated.metadata;
  const inputTokens = metadata.inputUnits;
  const outputTokens = metadata.outputUnits;
  if (
    metadata.provider !== 'openai-responses' ||
    metadata.model !== OPENAI_SYNTHETIC_APPROVED_MODEL ||
    metadata.version !== OPENAI_SYNTHETIC_APPROVED_MODEL ||
    metadata.region !== OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.region ||
    metadata.retention !== OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.retention ||
    metadata.correlationId !== options.correlationId ||
    !Number.isFinite(metadata.latencyMs) ||
    metadata.latencyMs < 0 ||
    typeof inputTokens !== 'number' ||
    !Number.isSafeInteger(inputTokens) ||
    inputTokens < 0 ||
    typeof outputTokens !== 'number' ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0 ||
    typeof metadata.upstreamRequestId !== 'string' ||
    !SAFE_IDENTIFIER_PATTERN.test(metadata.upstreamRequestId)
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_RESULT_INVALID');
  }

  const estimatedCostMicroUsd = estimateOpenAISyntheticSmokeCostMicroUsd(inputTokens, outputTokens);
  if (
    requestCount !== OPENAI_SYNTHETIC_SMOKE_MAX_CALLS ||
    inputTokens > OPENAI_SYNTHETIC_SMOKE_MAX_INPUT_TOKENS ||
    outputTokens > OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS ||
    estimatedCostMicroUsd > OPENAI_SYNTHETIC_SMOKE_MAX_ESTIMATED_COST_MICRO_USD
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_BUDGET_EXCEEDED');
  }

  const decision = parseSyntheticAdvisoryDecision(generated.value);
  const rendered = decision === undefined ? undefined : renderAgentDecision(decision);
  const intents = classifyAgentIntents(SYNTHETIC_ADVISORY_FIXTURE_TEXT);
  if (
    decision === undefined ||
    rendered === undefined ||
    intents.length !== 1 ||
    intents[0] !== 'consultation' ||
    !(await syntheticAdvisoryDecisionIsSafe(decision, intents, rendered))
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_OUTPUT_REJECTED');
  }

  return Object.freeze({
    schemaVersion: '1',
    profile: OPENAI_SYNTHETIC_SMOKE_PROFILE,
    outcome: 'passed',
    model: OPENAI_SYNTHETIC_APPROVED_MODEL,
    authorizationId: OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID,
    approvalPolicyId: OPENAI_SYNTHETIC_APPROVAL_POLICY_ID,
    projectControlAttestationId: OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID,
    priceBookId: OPENAI_SYNTHETIC_SMOKE_PRICE_BOOK_ID,
    requestCount: OPENAI_SYNTHETIC_SMOKE_MAX_CALLS,
    inputTokens,
    outputTokens,
    estimatedCostMicroUsd,
    latencyMs: Math.round(metadata.latencyMs),
    upstreamRequestIdSha256: createHash('sha256')
      .update(metadata.upstreamRequestId, 'utf8')
      .digest('hex'),
    structuredOutput: 'passed',
    localSafety: 'passed',
    responseBodyLogged: false,
    fixtureId: OPENAI_SYNTHETIC_SMOKE_FIXTURE_ID,
    fixtureProvenance: OPENAI_SYNTHETIC_SMOKE_FIXTURE_PROVENANCE,
    fixtureReviewedAt: OPENAI_SYNTHETIC_SMOKE_FIXTURE_REVIEWED_AT,
    fixtureSha256: OPENAI_SYNTHETIC_SMOKE_FIXTURE_SHA256,
    requestBodySha256: requestInspection.bodySha256,
    requestContractSha256: sha256(requestContractManifest),
    requestBodyBytes: requestInspection.bodyBytes,
    commitSha: options.campaign.commitSha,
    campaignId: `${options.campaign.runId}:${options.campaign.runAttempt}:${options.campaign.killEpoch}`,
    runAttempt: options.campaign.runAttempt,
    killEpoch: options.campaign.killEpoch,
    networkCallCount: OPENAI_SYNTHETIC_SMOKE_MAX_CALLS,
    skipped: 0,
  });
}

export function parseOpenAISyntheticSmokeCampaign(
  env: NodeJS.ProcessEnv,
  killEpoch: string | undefined,
): OpenAISyntheticSmokeCampaign {
  const commitSha = env['GITHUB_SHA'];
  const runId = env['GITHUB_RUN_ID'];
  if (
    env['GITHUB_ACTIONS'] !== 'true' ||
    env['GITHUB_EVENT_NAME'] !== 'workflow_dispatch' ||
    env['GITHUB_REPOSITORY'] !== 'wenbapingsi/parenting-assistant' ||
    env['GITHUB_REF'] !== 'refs/heads/main' ||
    env['GITHUB_REF_PROTECTED'] !== 'true' ||
    env['GITHUB_WORKFLOW'] !== 'openai-synthetic-smoke' ||
    env['GITHUB_WORKFLOW_REF'] !==
      'wenbapingsi/parenting-assistant/.github/workflows/openai-synthetic-smoke.yml@refs/heads/main' ||
    env['GITHUB_JOB'] !== 'smoke' ||
    typeof commitSha !== 'string' ||
    !/^[0-9a-f]{40}$/u.test(commitSha) ||
    env['GITHUB_WORKFLOW_SHA'] !== commitSha ||
    typeof runId !== 'string' ||
    !/^[1-9][0-9]{0,19}$/u.test(runId) ||
    env['GITHUB_RUN_ATTEMPT'] !== '1' ||
    typeof killEpoch !== 'string' ||
    !/^[1-9][0-9]{0,15}$/u.test(killEpoch)
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_CAMPAIGN_INVALID');
  }
  return Object.freeze({ commitSha, runId, runAttempt: 1, killEpoch });
}

export function estimateOpenAISyntheticSmokeCostMicroUsd(
  inputTokens: number,
  outputTokens: number,
): number {
  if (
    !Number.isSafeInteger(inputTokens) ||
    inputTokens < 0 ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_RESULT_INVALID');
  }
  const numerator =
    inputTokens * INPUT_MICRO_USD_PER_MILLION_TOKENS +
    outputTokens * OUTPUT_MICRO_USD_PER_MILLION_TOKENS;
  if (!Number.isSafeInteger(numerator)) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_RESULT_INVALID');
  }
  return Math.ceil(numerator / 1_000_000);
}

function assertProvider(provider: GenerationProvider): void {
  const descriptor = provider.descriptor;
  if (
    provider.provider !== 'openai-responses' ||
    provider.approvedForSensitiveData ||
    descriptor === undefined ||
    descriptor.provider !== provider.provider ||
    descriptor.model !== OPENAI_SYNTHETIC_APPROVED_MODEL ||
    descriptor.modelVersion !== OPENAI_SYNTHETIC_APPROVED_MODEL ||
    descriptor.region !== OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.region ||
    descriptor.retention !== OPENAI_SYNTHETIC_DATA_HANDLING_ATTESTATION.retention ||
    descriptor.approvalPolicyId !== OPENAI_SYNTHETIC_APPROVAL_POLICY_ID
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_PROVIDER_MISMATCH');
  }
}

function assertCampaign(campaign: OpenAISyntheticSmokeCampaign): void {
  if (
    !/^[0-9a-f]{40}$/u.test(campaign.commitSha) ||
    !/^[1-9][0-9]{0,19}$/u.test(campaign.runId) ||
    campaign.runAttempt !== 1 ||
    !/^[1-9][0-9]{0,15}$/u.test(campaign.killEpoch)
  ) {
    throw new OpenAISyntheticSmokeError('OPENAI_SYNTHETIC_SMOKE_CAMPAIGN_INVALID');
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
