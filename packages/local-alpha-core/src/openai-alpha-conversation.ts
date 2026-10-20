import {
  OpenAIResponsesGenerationProvider,
  type OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
  type OPENAI_SYNTHETIC_APPROVED_MODEL,
  type OpenAIResponsesFetch,
} from '@parenting-assistant/providers';
import {
  assertLocalRealTextAlphaConfiguration,
  type RuntimeConfig,
} from '@parenting-assistant/config';

import {
  LocalRealTextAlphaConversation,
  type LocalRealTextAlphaAsq3ReportStore,
  type LocalRealTextAlphaBookContextStore,
  type LocalRealTextAlphaChildProfileStore,
  type LocalRealTextAlphaHealthExamStore,
  type LocalRealTextAlphaGrowthJournalStore,
  type LocalRealTextAlphaToyContextStore,
  type LocalRealTextAlphaTurnStore,
} from './real-text-alpha-conversation.js';

export type CreateOpenAIAlphaConversationOptions = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  childProfiles: LocalRealTextAlphaChildProfileStore;
  asq3Reports: LocalRealTextAlphaAsq3ReportStore;
  healthExams?: LocalRealTextAlphaHealthExamStore;
  toys?: LocalRealTextAlphaToyContextStore;
  books?: LocalRealTextAlphaBookContextStore;
  growthJournals?: LocalRealTextAlphaGrowthJournalStore;
  healthAnswersEnabled?: boolean;
  apiKey: string;
  model: typeof OPENAI_SYNTHETIC_APPROVED_MODEL;
  region: string;
  retention: 'none' | 'contractual';
  reviewedApprovalId: typeof OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID;
  /** Test seam only; runnable Alpha composition must omit it. */
  testOnlyFetch?: OpenAIResponsesFetch;
  /** Test seam only; runnable Alpha composition must omit it. */
  testOnlyNow?: () => number;
}>;

export type CreateOpenAIAlphaConversationFromConfigOptions = Readonly<{
  turns: LocalRealTextAlphaTurnStore;
  childProfiles: LocalRealTextAlphaChildProfileStore;
  asq3Reports: LocalRealTextAlphaAsq3ReportStore;
  healthExams?: LocalRealTextAlphaHealthExamStore;
  toys?: LocalRealTextAlphaToyContextStore;
  books?: LocalRealTextAlphaBookContextStore;
  growthJournals?: LocalRealTextAlphaGrowthJournalStore;
  config: RuntimeConfig;
  /** Test seam only; runnable Alpha composition must omit it. */
  testOnlyFetch?: OpenAIResponsesFetch;
  /** Test seam only; runnable Alpha composition must omit it. */
  testOnlyNow?: () => number;
}>;

/**
 * Wires the reviewed family-sensitive OpenAI adapter to the reusable product-first
 * conversation service. It does not read environment variables, open a
 * listener, or turn the unreleased Alpha profile on.
 */
export function createOpenAIAlphaConversation(
  options: CreateOpenAIAlphaConversationOptions,
): LocalRealTextAlphaConversation {
  const provider = new OpenAIResponsesGenerationProvider({
    apiKey: options.apiKey,
    model: options.model,
    dataHandling: {
      mode: 'family_sensitive_alpha',
      reviewedApprovalId: options.reviewedApprovalId,
      region: options.region,
      retention: options.retention,
    },
    ...(options.testOnlyFetch === undefined ? {} : { testOnlyFetch: options.testOnlyFetch }),
    ...(options.testOnlyNow === undefined ? {} : { testOnlyNow: options.testOnlyNow }),
  });
  return new LocalRealTextAlphaConversation({
    turns: options.turns,
    childProfiles: options.childProfiles,
    asq3Reports: options.asq3Reports,
    ...(options.healthExams === undefined ? {} : { healthExams: options.healthExams }),
    ...(options.toys === undefined ? {} : { toys: options.toys }),
    ...(options.books === undefined ? {} : { books: options.books }),
    ...(options.growthJournals === undefined ? {} : { growthJournals: options.growthJournals }),
    healthAnswersEnabled: options.healthAnswersEnabled ?? false,
    generationProvider: provider,
  });
}

/**
 * Applies the Alpha fail-closed environment gate and then wires only the
 * reviewed values that gate narrowed. Environment values never select a
 * second provider, model, capability, or data classification.
 */
export function createOpenAIAlphaConversationFromConfig(
  options: CreateOpenAIAlphaConversationFromConfigOptions,
): LocalRealTextAlphaConversation {
  assertLocalRealTextAlphaConfiguration(options.config);
  if (options.config.GENERATION_PROVIDER !== 'openai') {
    throw new TypeError('OpenAI Alpha composition requires the legacy OpenAI profile');
  }
  return createOpenAIAlphaConversation({
    turns: options.turns,
    childProfiles: options.childProfiles,
    asq3Reports: options.asq3Reports,
    ...(options.healthExams === undefined ? {} : { healthExams: options.healthExams }),
    ...(options.toys === undefined ? {} : { toys: options.toys }),
    ...(options.books === undefined ? {} : { books: options.books }),
    ...(options.growthJournals === undefined ? {} : { growthJournals: options.growthJournals }),
    healthAnswersEnabled: options.config.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED,
    apiKey: options.config.OPENAI_API_KEY,
    model: options.config.OPENAI_MODEL,
    region: options.config.PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION,
    retention: options.config.GENERATION_PROVIDER_RETENTION,
    reviewedApprovalId: options.config.PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
    ...(options.testOnlyFetch === undefined ? {} : { testOnlyFetch: options.testOnlyFetch }),
    ...(options.testOnlyNow === undefined ? {} : { testOnlyNow: options.testOnlyNow }),
  });
}
