import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const optionalSecret = z.string().trim().min(1).optional();
const optionalFieldEncryptionKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/u, 'Expected an unpadded 32-byte base64url key')
  .refine(
    (value) => Buffer.from(value, 'base64url').toString('base64url') === value,
    'Expected a canonical base64url key',
  )
  .optional();

export const RuntimeConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    PA_LOCAL_DEMO: booleanString,
    PA_PERSISTENT_SYNTHETIC: booleanString,
    PA_SYNTHETIC_WORKER_PORT: z.coerce.number().int().min(1).max(65_535).default(3212),
    PA_SYNTHETIC_QUEUE_NAMESPACE: z
      .string()
      .regex(/^[a-z][a-z0-9_.-]{0,47}$/u)
      .default('persistent-synthetic'),
    PA_SYNTHETIC_QUEUE_KEY_PREFIX: z
      .string()
      .regex(/^[a-z][a-z0-9_.-]{0,47}$/u)
      .default('persistent-synthetic'),
    PA_SYNTHETIC_MAINTENANCE_MODE: z.enum(['running', 'paused']).default('running'),
    PA_SYNTHETIC_SINK_URL: z.string().url().optional(),
    PA_SYNTHETIC_SINK_TOKEN: optionalSecret,
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    HOUSEHOLD_TIMEZONE: z.string().min(1).default('Asia/Shanghai'),
    DATABASE_URL: z.string().url().optional(),
    REDIS_URL: z.string().url().optional(),
    OBJECT_STORAGE_ENDPOINT: z.string().url().optional(),
    OBJECT_STORAGE_BUCKET: z.string().min(1).optional(),
    OBJECT_STORAGE_ACCESS_KEY: optionalSecret,
    OBJECT_STORAGE_SECRET_KEY: optionalSecret,
    FIELD_ENCRYPTION_KEY: optionalFieldEncryptionKey,
    MOCK_CHANNEL_SECRET: z.string().min(16).default('local-synthetic-secret-change-me'),
    WECHAT_ADAPTER: z.enum(['mock', 'official']).default('mock'),
    WECHAT_PRODUCTION_VERIFIED: booleanString,
    WECHAT_OUTBOUND_ENABLED: booleanString,
    HEALTH_ANSWERS_ENABLED: booleanString,
    PROACTIVE_MESSAGES_ENABLED: booleanString,
    VOICE_ENABLED: booleanString,
    OCR_ENABLED: booleanString,
    WEB_RETRIEVAL_ENABLED: booleanString,
    GENERATION_PROVIDER: z.enum(['mock', 'openai', 'minimax', 'glm']).default('mock'),
    GENERATION_PROVIDER_RETENTION: z
      .enum(['unreviewed', 'none', 'contractual'])
      .default('unreviewed'),
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: booleanString,
    OPENAI_API_KEY: optionalSecret,
    OPENAI_MODEL: z.string().min(1).optional(),
    ASR_PROVIDER: z.enum(['mock', 'aliyun']).default('mock'),
    OCR_PROVIDER: z.enum(['mock', 'aliyun']).default('mock'),
    ALIBABA_CLOUD_ACCESS_KEY_ID: optionalSecret,
    ALIBABA_CLOUD_ACCESS_KEY_SECRET: optionalSecret,
    ALIBABA_CLOUD_SECURITY_TOKEN: optionalSecret,
    ALIYUN_NLS_APP_KEY: optionalSecret,
    ALIYUN_NLS_REGION: z.enum(['cn-shanghai', 'cn-beijing', 'cn-shenzhen']).default('cn-shanghai'),
    ALIYUN_ASR_RETENTION: z.enum(['unreviewed', 'none', 'contractual']).default('unreviewed'),
    ALIYUN_OCR_ENDPOINT: z
      .enum(['ocr-api.cn-hangzhou.aliyuncs.com', 'ocr-api-vpc.cn-hangzhou.aliyuncs.com'])
      .default('ocr-api.cn-hangzhou.aliyuncs.com'),
    ALIYUN_OCR_RETENTION: z.enum(['unreviewed', 'none', 'contractual']).default('unreviewed'),
    ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA: booleanString,
    ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: booleanString,
  })
  .readonly();

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>;

export type ReadinessCheck = Readonly<{
  name: string;
  ready: boolean;
  code?: string;
}>;

export type ReadinessReport = Readonly<{
  ready: boolean;
  checks: readonly ReadinessCheck[];
}>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  return RuntimeConfigSchema.parse(env);
}

function present(value: string | undefined): boolean {
  return typeof value === 'string' && value.length > 0;
}

export function evaluateStaticReadiness(config: RuntimeConfig): ReadinessReport {
  const production = config.NODE_ENV === 'production';
  const localDemoReady = !production || !config.PA_LOCAL_DEMO;
  const persistentSyntheticReady = !production || !config.PA_PERSISTENT_SYNTHETIC;
  const officialChannelReady =
    !production || (config.WECHAT_ADAPTER === 'official' && config.WECHAT_PRODUCTION_VERIFIED);
  const outboundReady =
    !config.WECHAT_OUTBOUND_ENABLED ||
    (config.WECHAT_ADAPTER === 'official' && config.WECHAT_PRODUCTION_VERIFIED);
  const modelReady =
    (config.GENERATION_PROVIDER === 'mock' && !production) ||
    (config.GENERATION_PROVIDER === 'openai' &&
      present(config.OPENAI_API_KEY) &&
      present(config.OPENAI_MODEL) &&
      (!production ||
        (config.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA &&
          config.GENERATION_PROVIDER_RETENTION !== 'unreviewed')));
  const objectStorageReady =
    !production ||
    (present(config.OBJECT_STORAGE_ENDPOINT) &&
      present(config.OBJECT_STORAGE_BUCKET) &&
      present(config.OBJECT_STORAGE_ACCESS_KEY) &&
      present(config.OBJECT_STORAGE_SECRET_KEY));
  const aliyunCredentialsReady =
    present(config.ALIBABA_CLOUD_ACCESS_KEY_ID) && present(config.ALIBABA_CLOUD_ACCESS_KEY_SECRET);
  const speechProviderReady =
    !config.VOICE_ENABLED ||
    (config.ASR_PROVIDER === 'mock' && !production) ||
    (config.ASR_PROVIDER === 'aliyun' &&
      aliyunCredentialsReady &&
      present(config.ALIYUN_NLS_APP_KEY) &&
      (!production ||
        (config.ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA &&
          config.ALIYUN_ASR_RETENTION !== 'unreviewed')));
  const ocrProviderReady =
    !config.OCR_ENABLED ||
    (config.OCR_PROVIDER === 'mock' && !production) ||
    (config.OCR_PROVIDER === 'aliyun' &&
      aliyunCredentialsReady &&
      (!production ||
        (config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA &&
          config.ALIYUN_OCR_RETENTION !== 'unreviewed')));

  const checks: ReadinessCheck[] = [
    {
      name: 'local_demo_disabled',
      ready: localDemoReady,
      ...(localDemoReady ? {} : { code: 'LOCAL_DEMO_FORBIDDEN_IN_PRODUCTION' }),
    },
    {
      name: 'persistent_synthetic_disabled',
      ready: persistentSyntheticReady,
      ...(persistentSyntheticReady ? {} : { code: 'PERSISTENT_SYNTHETIC_FORBIDDEN_IN_PRODUCTION' }),
    },
    {
      name: 'database_configuration',
      ready: !production || present(config.DATABASE_URL),
      ...(!production || present(config.DATABASE_URL) ? {} : { code: 'DATABASE_URL_MISSING' }),
    },
    {
      name: 'redis_configuration',
      ready: !production || present(config.REDIS_URL),
      ...(!production || present(config.REDIS_URL) ? {} : { code: 'REDIS_URL_MISSING' }),
    },
    {
      name: 'field_encryption',
      ready: !production || present(config.FIELD_ENCRYPTION_KEY),
      ...(!production || present(config.FIELD_ENCRYPTION_KEY)
        ? {}
        : { code: 'FIELD_ENCRYPTION_KEY_MISSING' }),
    },
    {
      name: 'object_storage_configuration',
      ready: objectStorageReady,
      ...(objectStorageReady ? {} : { code: 'OBJECT_STORAGE_CONFIGURATION_MISSING' }),
    },
    {
      name: 'official_wechat_verification',
      ready: officialChannelReady,
      ...(officialChannelReady ? {} : { code: 'WECHAT_PRODUCTION_NOT_VERIFIED' }),
    },
    {
      name: 'wechat_outbound_gate',
      ready: outboundReady,
      ...(outboundReady ? {} : { code: 'WECHAT_OUTBOUND_UNSAFE' }),
    },
    {
      name: 'generation_provider',
      ready: modelReady,
      ...(modelReady ? {} : { code: 'GENERATION_PROVIDER_INCOMPLETE' }),
    },
    {
      name: 'speech_provider',
      ready: speechProviderReady,
      ...(speechProviderReady ? {} : { code: 'ASR_PROVIDER_INCOMPLETE_OR_UNAPPROVED' }),
    },
    {
      name: 'ocr_provider',
      ready: ocrProviderReady,
      ...(ocrProviderReady ? {} : { code: 'OCR_PROVIDER_INCOMPLETE_OR_UNAPPROVED' }),
    },
  ];

  return { ready: checks.every((check) => check.ready), checks };
}

export class PersistentSyntheticConfigurationError extends Error {
  readonly code: 'PERSISTENT_SYNTHETIC_DISABLED' | 'PERSISTENT_SYNTHETIC_UNSAFE_CONFIGURATION';

  constructor(code: 'PERSISTENT_SYNTHETIC_DISABLED' | 'PERSISTENT_SYNTHETIC_UNSAFE_CONFIGURATION') {
    super(code);
    this.name = 'PersistentSyntheticConfigurationError';
    this.code = code;
  }
}

/**
 * Hard gate for the cross-process PostgreSQL/Redis synthetic acceptance runtime.
 * It is intentionally distinct from both the process-local demo and every
 * production composition. No external provider credential is accepted.
 */
export function assertPersistentSyntheticConfiguration(config: RuntimeConfig): void {
  if (!config.PA_PERSISTENT_SYNTHETIC) {
    throw new PersistentSyntheticConfigurationError('PERSISTENT_SYNTHETIC_DISABLED');
  }
  const highRiskFeatureEnabled = Object.values(publicFeatureFlags(config)).some(Boolean);
  const externalCredentialPresent = [
    config.OBJECT_STORAGE_ACCESS_KEY,
    config.OBJECT_STORAGE_SECRET_KEY,
    config.OPENAI_API_KEY,
    config.OPENAI_MODEL,
    config.ALIBABA_CLOUD_ACCESS_KEY_ID,
    config.ALIBABA_CLOUD_ACCESS_KEY_SECRET,
    config.ALIBABA_CLOUD_SECURITY_TOKEN,
    config.ALIYUN_NLS_APP_KEY,
  ].some(present);
  const isolatedQueueNamespace =
    /^p13_[0-9a-f]{16}$/u.test(config.PA_SYNTHETIC_QUEUE_NAMESPACE) &&
    config.PA_SYNTHETIC_QUEUE_KEY_PREFIX === config.PA_SYNTHETIC_QUEUE_NAMESPACE;
  const isolatedSink =
    isExactLoopbackSyntheticSinkUrl(config.PA_SYNTHETIC_SINK_URL) &&
    config.PA_SYNTHETIC_SINK_TOKEN !== undefined &&
    /^[A-Za-z0-9_-]{32,128}$/u.test(config.PA_SYNTHETIC_SINK_TOKEN);
  if (
    config.NODE_ENV !== 'development' ||
    config.PA_LOCAL_DEMO ||
    config.DATABASE_URL === undefined ||
    config.REDIS_URL === undefined ||
    !isLiteralLoopbackPostgresUrl(config.DATABASE_URL) ||
    !isLiteralLoopbackRedisUrl(config.REDIS_URL) ||
    config.FIELD_ENCRYPTION_KEY === undefined ||
    !isolatedQueueNamespace ||
    !isolatedSink ||
    config.WECHAT_ADAPTER !== 'mock' ||
    config.WECHAT_PRODUCTION_VERIFIED ||
    config.GENERATION_PROVIDER !== 'mock' ||
    config.ASR_PROVIDER !== 'mock' ||
    config.OCR_PROVIDER !== 'mock' ||
    config.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA ||
    config.ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA ||
    config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA ||
    highRiskFeatureEnabled ||
    externalCredentialPresent
  ) {
    throw new PersistentSyntheticConfigurationError('PERSISTENT_SYNTHETIC_UNSAFE_CONFIGURATION');
  }
}

function parseLiteralLoopbackDependencyUrl(
  value: string | undefined,
  protocols: readonly string[],
): URL | undefined {
  if (value === undefined) return undefined;
  try {
    const parsed = new URL(value);
    return protocols.includes(parsed.protocol) &&
      parsed.hostname === '127.0.0.1' &&
      parsed.port.length > 0 &&
      parsed.hash.length === 0
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

function isLiteralLoopbackPostgresUrl(value: string | undefined): boolean {
  const parsed = parseLiteralLoopbackDependencyUrl(value, ['postgres:', 'postgresql:']);
  if (parsed === undefined) return false;
  const parameters = [...parsed.searchParams.entries()];
  return (
    parameters.length === 0 ||
    (parameters.length === 1 &&
      parameters[0]?.[0] === 'options' &&
      /^-csearch_path=pa_service_[0-9a-f]{16}$/u.test(parameters[0][1]))
  );
}

function isLiteralLoopbackRedisUrl(value: string | undefined): boolean {
  const parsed = parseLiteralLoopbackDependencyUrl(value, ['redis:']);
  return parsed !== undefined && parsed.search.length === 0;
}

function isExactLoopbackSyntheticSinkUrl(value: string | undefined): boolean {
  if (value === undefined) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'http:' &&
      parsed.hostname === '127.0.0.1' &&
      parsed.port.length > 0 &&
      parsed.pathname === '/send' &&
      parsed.username.length === 0 &&
      parsed.password.length === 0 &&
      parsed.search.length === 0 &&
      parsed.hash.length === 0
    );
  } catch {
    return false;
  }
}

export function publicFeatureFlags(config: RuntimeConfig): Readonly<Record<string, boolean>> {
  return {
    healthAnswers: config.HEALTH_ANSWERS_ENABLED,
    proactiveMessages: config.PROACTIVE_MESSAGES_ENABLED,
    voice: config.VOICE_ENABLED,
    ocr: config.OCR_ENABLED,
    webRetrieval: config.WEB_RETRIEVAL_ENABLED,
    wechatOutbound: config.WECHAT_OUTBOUND_ENABLED,
  };
}
