import process from 'node:process';

import {
  assertOpenAISyntheticSmokeConfiguration,
  loadConfig,
  OpenAISyntheticSmokeConfigurationError,
  OPENAI_SYNTHETIC_SMOKE_PROFILE,
} from '@parenting-assistant/config';
import {
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OpenAIResponsesGenerationProvider,
  ProviderOperationError,
} from '@parenting-assistant/providers';

import {
  OpenAISyntheticSmokeError,
  parseOpenAISyntheticSmokeCampaign,
  runOpenAISyntheticSmoke,
} from './openai-synthetic-smoke.js';

type SafeFailureCode =
  | 'OPENAI_SYNTHETIC_SMOKE_CONFIGURATION_INVALID'
  | 'OPENAI_SYNTHETIC_SMOKE_FAILED'
  | OpenAISyntheticSmokeConfigurationError['code']
  | OpenAISyntheticSmokeError['code']
  | ProviderOperationError['code'];

const controller = new AbortController();
const abort = (): void => controller.abort();
process.once('SIGINT', abort);
process.once('SIGTERM', abort);

try {
  const config = loadConfig(process.env);
  assertOpenAISyntheticSmokeConfiguration(config);
  if (
    config.OPENAI_API_KEY === undefined ||
    config.OPENAI_MODEL !== OPENAI_SYNTHETIC_APPROVED_MODEL
  ) {
    throw new OpenAISyntheticSmokeConfigurationError('OPENAI_SYNTHETIC_SMOKE_UNSAFE_CONFIGURATION');
  }
  const provider = new OpenAIResponsesGenerationProvider({
    apiKey: config.OPENAI_API_KEY,
    model: OPENAI_SYNTHETIC_APPROVED_MODEL,
  });
  const campaign = parseOpenAISyntheticSmokeCampaign(
    process.env,
    config.PA_OPENAI_SYNTHETIC_SMOKE_KILL_EPOCH,
  );
  const evidence = await runOpenAISyntheticSmoke({
    provider,
    correlationId: `smoke-${campaign.runId}-${campaign.runAttempt}`,
    campaign,
    signal: controller.signal,
  });
  process.stdout.write(`${JSON.stringify(evidence)}\n`);
} catch (error) {
  process.stderr.write(
    `${JSON.stringify({
      schemaVersion: '1',
      profile: OPENAI_SYNTHETIC_SMOKE_PROFILE,
      outcome: 'failed',
      code: safeFailureCode(error),
    })}\n`,
  );
  process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', abort);
  process.removeListener('SIGTERM', abort);
}

function safeFailureCode(error: unknown): SafeFailureCode {
  if (error instanceof OpenAISyntheticSmokeConfigurationError) return error.code;
  if (error instanceof OpenAISyntheticSmokeError) return error.code;
  if (error instanceof ProviderOperationError) return error.code;
  if (error instanceof Error && error.name === 'ZodError') {
    return 'OPENAI_SYNTHETIC_SMOKE_CONFIGURATION_INVALID';
  }
  return 'OPENAI_SYNTHETIC_SMOKE_FAILED';
}
