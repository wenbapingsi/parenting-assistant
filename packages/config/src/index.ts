import { z } from 'zod';
import { parseKnowledgeWebReadDeployment } from './knowledge-web-read-deployment.js';
import { parseReportBlobReadDeployment } from './report-blob-read-deployment.js';
import { parseWebAuthDeployment } from './web-auth-deployment.js';

export {
  assertKnowledgeWebBinding,
  parseKnowledgeWebReadDeployment,
  type KnowledgeWebReadBinding,
} from './knowledge-web-read-deployment.js';
export { parseReportBlobReadDeployment } from './report-blob-read-deployment.js';
export { parseWebAuthDeployment, type WebAuthDeployment } from './web-auth-deployment.js';

export {
  FileKeyProvider,
  KmsEnvelopeKeyProvider,
  type KeyProvider,
  type KmsUnwrapRequest,
} from './field-key-provider.js';

export {
  LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC,
  LOCAL_REAL_TEXT_PILOT_SECRET_FILES_ERROR_CODE,
  isLocalRealTextPilotSecretFiles,
  loadLocalRealTextPilotSecretFiles,
  parsePaf2Keyring,
  LocalRealTextPilotSecretFilesError,
  type LocalRealTextPilotPaf2Keyring,
  type LocalRealTextPilotPaf2KeyringEntry,
  type LocalRealTextPilotSecretFiles,
} from './local-real-text-pilot-secret-files.js';

export {
  bootstrapLocalPilotSyntheticDockerSecrets,
  isLocalPilotSyntheticSecretCustody,
  LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT,
  LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE_ID,
  LOCAL_PILOT_SYNTHETIC_SECRET_BOOTSTRAP_ERROR_CODE,
  LOCAL_PILOT_SYNTHETIC_TURN_CORPUS,
  LocalPilotSyntheticSecretBootstrapError,
  type LocalPilotSyntheticSecretCustody,
} from './local-pilot-synthetic-https.js';

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const optionalSecret = z.string().trim().min(1).optional();
const optionalIdentifier = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u)
  .optional();
const optionalFieldEncryptionKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/u, 'Expected an unpadded 32-byte base64url key')
  .refine(
    (value) => Buffer.from(value, 'base64url').toString('base64url') === value,
    'Expected a canonical base64url key',
  )
  .optional();

const fieldEncryptionKeyId = z.string().regex(/^[a-z][a-z0-9_-]{0,30}$/u);
const canonicalFieldEncryptionKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/u)
  .refine(
    (value) => Buffer.from(value, 'base64url').toString('base64url') === value,
    'Expected a canonical base64url key',
  );
const fieldEncryptionKeyringObject = z
  .object({
    activeKeyId: fieldEncryptionKeyId,
    fingerprintKeyId: fieldEncryptionKeyId,
    paf1DecryptionKeyId: fieldEncryptionKeyId.optional(),
    keys: z
      .array(
        z
          .object({
            keyId: fieldEncryptionKeyId,
            masterKey: canonicalFieldEncryptionKey,
          })
          .strict(),
      )
      .min(1)
      .max(32),
  })
  .strict()
  .superRefine((value, context) => {
    const keyIds = new Set<string>();
    const masterKeys = new Set<string>();
    for (const key of value.keys) {
      if (keyIds.has(key.keyId) || masterKeys.has(key.masterKey)) {
        context.addIssue({ code: 'custom', message: 'Field encryption keyring is invalid' });
        return;
      }
      keyIds.add(key.keyId);
      masterKeys.add(key.masterKey);
    }
    for (const referencedKeyId of [
      value.activeKeyId,
      value.fingerprintKeyId,
      value.paf1DecryptionKeyId,
    ]) {
      if (referencedKeyId !== undefined && !keyIds.has(referencedKeyId)) {
        context.addIssue({ code: 'custom', message: 'Field encryption keyring is invalid' });
        return;
      }
    }
  });

export type FieldEncryptionKeyringConfig = Readonly<{
  activeKeyId: string;
  fingerprintKeyId: string;
  paf1DecryptionKeyId?: string;
  keys: readonly Readonly<{ keyId: string; masterKey: string }>[];
}>;

const optionalFieldEncryptionKeyring = z
  .string()
  .trim()
  .min(1)
  .transform((value, context): FieldEncryptionKeyringConfig => {
    let decoded: unknown;
    try {
      decoded = JSON.parse(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'Field encryption keyring is invalid' });
      return z.NEVER;
    }
    const parsed = fieldEncryptionKeyringObject.safeParse(decoded);
    if (!parsed.success) {
      context.addIssue({ code: 'custom', message: 'Field encryption keyring is invalid' });
      return z.NEVER;
    }
    return Object.freeze({
      activeKeyId: parsed.data.activeKeyId,
      fingerprintKeyId: parsed.data.fingerprintKeyId,
      ...(parsed.data.paf1DecryptionKeyId === undefined
        ? {}
        : { paf1DecryptionKeyId: parsed.data.paf1DecryptionKeyId }),
      keys: Object.freeze(parsed.data.keys.map((entry) => Object.freeze(entry))),
    });
  })
  .optional();

export const RuntimeConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    PA_LOCAL_DEMO: booleanString,
    PA_LOCAL_DURABLE: booleanString,
    PA_LOCAL_REAL_TEXT_PILOT: booleanString,
    PA_LOCAL_REAL_TEXT_ALPHA: booleanString,
    PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: booleanString,
    PA_KNOWLEDGE_READ_MODE: z.enum(['file', 'postgres-test']).optional(),
    PA_KNOWLEDGE_READ_SOCKET: z.string().optional(),
    PA_KNOWLEDGE_READ_CATALOG_ID: z.string().optional(),
    PA_KNOWLEDGE_READ_REVISION: z.string().optional(),
    PA_REPORT_BLOB_READ_ROOT: z.string().optional(),
    PA_REPORT_BLOB_WRITE_SOCKET: z.string().optional(),
    PA_REPORT_BLOB_BACKEND_ID: z.string().optional(),
    PA_REPORT_BLOB_NAMESPACE_ID: z.string().optional(),
    PA_WEB_AUTH_ORIGIN: z.string().optional(),
    PA_WEB_AUTH_RP_ID: z.string().optional(),
    PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: booleanString,
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: z.string().trim().min(1).max(1_024).optional(),
    PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID: optionalIdentifier,
    PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: z.string().trim().min(1).max(128).optional(),
    PA_OPENAI_SYNTHETIC_SMOKE: booleanString,
    PA_OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID: optionalIdentifier,
    PA_OPENAI_SYNTHETIC_SMOKE_KILL_SWITCH: z.enum(['armed', 'off']).optional(),
    PA_OPENAI_SYNTHETIC_SMOKE_KILL_EPOCH: optionalIdentifier,
    PA_OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID: optionalIdentifier,
    PA_LOCAL_DURABLE_DEPLOYMENT: z.enum(['host', 'compose']).default('host'),
    PA_LOCAL_DURABLE_WORKER_PORT: z.coerce.number().int().min(1).max(65_535).default(3212),
    PA_LOCAL_DURABLE_SINK_URL: z.string().url().optional(),
    PA_LOCAL_DURABLE_SINK_TOKEN: optionalSecret,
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
    FIELD_ENCRYPTION_KEYRING: optionalFieldEncryptionKeyring,
    MOCK_CHANNEL_SECRET: z.string().min(16).default('local-synthetic-secret-change-me'),
    WECHAT_ADAPTER: z.enum(['mock', 'official']).default('mock'),
    WECHAT_PRODUCTION_VERIFIED: booleanString,
    WECHAT_OUTBOUND_ENABLED: booleanString,
    HEALTH_ANSWERS_ENABLED: booleanString,
    PROACTIVE_MESSAGES_ENABLED: booleanString,
    VOICE_ENABLED: booleanString,
    OCR_ENABLED: booleanString,
    WEB_RETRIEVAL_ENABLED: booleanString,
    GENERATION_PROVIDER: z
      .enum(['mock', 'openai', 'minimax', 'qwen', 'glm', 'kimi', 'local_admin'])
      .default('mock'),
    GENERATION_PROVIDER_RETENTION: z
      .enum(['unreviewed', 'none', 'contractual'])
      .default('unreviewed'),
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: booleanString,
    OPENAI_API_KEY: optionalSecret,
    OPENAI_MODEL: z.string().min(1).optional(),
    ASR_PROVIDER: z.enum(['mock', 'aliyun']).default('mock'),
    OCR_PROVIDER: z.enum(['mock', 'local', 'aliyun']).default('mock'),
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
  .superRefine((config, context) => {
    try {
      if (
        parseKnowledgeWebReadDeployment(config) &&
        (!config.PA_LOCAL_REAL_TEXT_ALPHA ||
          config.NODE_ENV !== 'development' ||
          config.GENERATION_PROVIDER !== 'local_admin')
      ) {
        context.addIssue({
          code: 'custom',
          path: ['PA_KNOWLEDGE_READ_MODE'],
          message:
            'The PostgreSQL knowledge reader requires the local administrator Web test profile',
        });
      }
    } catch {
      context.addIssue({
        code: 'custom',
        path: ['PA_KNOWLEDGE_READ_MODE'],
        message: 'Supply postgres-test with a private socket, catalog UUID and expected revision',
      });
    }
    try {
      if (parseReportBlobReadDeployment(config) && !config.PA_LOCAL_REAL_TEXT_ALPHA) {
        context.addIssue({
          code: 'custom',
          path: ['PA_REPORT_BLOB_READ_ROOT'],
          message: 'Local report object storage requires the local real-text Alpha profile',
        });
      }
    } catch {
      context.addIssue({
        code: 'custom',
        path: [
          config.PA_REPORT_BLOB_WRITE_SOCKET === undefined
            ? 'PA_REPORT_BLOB_READ_ROOT'
            : 'PA_REPORT_BLOB_WRITE_SOCKET',
        ],
        message:
          'Supply a canonical report directory, backend ID and namespace UUID together, with an optional private write socket',
      });
    }

    try {
      const deployment = parseWebAuthDeployment(
        config.PA_WEB_AUTH_ORIGIN,
        config.PA_WEB_AUTH_RP_ID,
      );
      if (
        deployment &&
        (!config.PA_LOCAL_REAL_TEXT_ALPHA || config.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['PA_WEB_AUTH_ORIGIN'],
          message:
            'Configured Web authentication requires the Alpha profile with quick login disabled',
        });
      }
    } catch {
      context.addIssue({
        code: 'custom',
        path: ['PA_WEB_AUTH_ORIGIN'],
        message: 'Supply PA_WEB_AUTH_ORIGIN and its exact hostname in PA_WEB_AUTH_RP_ID together',
      });
    }
    if (config.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN && !config.PA_LOCAL_REAL_TEXT_ALPHA) {
      context.addIssue({
        code: 'custom',
        path: ['PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN'],
        message: 'Quick login is available only inside the local real-text Alpha profile',
      });
    }
    if (
      config.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED &&
      !config.PA_LOCAL_REAL_TEXT_ALPHA
    ) {
      context.addIssue({
        code: 'custom',
        path: ['PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED'],
        message:
          'Local Alpha health answers are available only inside the local real-text Alpha profile',
      });
    }
    if (
      config.PA_LOCAL_REAL_TEXT_PILOT &&
      [
        config.PA_LOCAL_DEMO,
        config.PA_LOCAL_DURABLE,
        config.PA_LOCAL_REAL_TEXT_ALPHA,
        config.PA_PERSISTENT_SYNTHETIC,
        config.PA_OPENAI_SYNTHETIC_SMOKE,
      ].some(Boolean)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['PA_LOCAL_REAL_TEXT_PILOT'],
        message: 'The local real-text pilot preflight cannot be combined with a runtime profile',
      });
    }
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
  const localDurableReady = !production || !config.PA_LOCAL_DURABLE;
  // There is deliberately no runnable real-data profile yet. Setting the
  // planning flag can only make every existing application less ready.
  const localRealTextPilotReady = !config.PA_LOCAL_REAL_TEXT_PILOT;
  const openAISyntheticSmokeReady = !production || !config.PA_OPENAI_SYNTHETIC_SMOKE;
  const persistentSyntheticReady = !production || !config.PA_PERSISTENT_SYNTHETIC;
  const officialChannelReady =
    !production || (config.WECHAT_ADAPTER === 'official' && config.WECHAT_PRODUCTION_VERIFIED);
  const outboundReady =
    !config.WECHAT_OUTBOUND_ENABLED ||
    (config.WECHAT_ADAPTER === 'official' && config.WECHAT_PRODUCTION_VERIFIED);
  // The separate cloud-smoke entry point never composes the product runtime.
  // A successful fixed-fixture smoke therefore cannot make the default API or
  // worker ready for OpenAI, family data, or production traffic.
  const modelReady = config.GENERATION_PROVIDER === 'mock' && !production;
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
    (config.OCR_PROVIDER === 'local' && !production) ||
    (config.OCR_PROVIDER === 'aliyun' &&
      aliyunCredentialsReady &&
      (!production ||
        (config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA &&
          config.ALIYUN_OCR_RETENTION !== 'unreviewed')));
  const versionedFieldEncryptionReady =
    !production ||
    (config.FIELD_ENCRYPTION_KEYRING !== undefined && config.FIELD_ENCRYPTION_KEY === undefined);
  const fieldEncryptionFailureCode =
    config.FIELD_ENCRYPTION_KEYRING === undefined
      ? 'FIELD_ENCRYPTION_KEYRING_MISSING'
      : 'FIELD_ENCRYPTION_CONFIGURATION_AMBIGUOUS';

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
      name: 'local_durable_disabled',
      ready: localDurableReady,
      ...(localDurableReady ? {} : { code: 'LOCAL_DURABLE_FORBIDDEN_IN_PRODUCTION' }),
    },
    {
      name: 'local_real_text_pilot_unreleased',
      ready: localRealTextPilotReady,
      ...(localRealTextPilotReady ? {} : { code: 'LOCAL_REAL_TEXT_PILOT_NOT_RELEASED' }),
    },
    {
      name: 'openai_synthetic_smoke_disabled',
      ready: openAISyntheticSmokeReady,
      ...(openAISyntheticSmokeReady
        ? {}
        : { code: 'OPENAI_SYNTHETIC_SMOKE_FORBIDDEN_IN_PRODUCTION' }),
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
      ready: versionedFieldEncryptionReady,
      ...(versionedFieldEncryptionReady ? {} : { code: fieldEncryptionFailureCode }),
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

export class LocalDurableConfigurationError extends Error {
  readonly code: 'LOCAL_DURABLE_DISABLED' | 'LOCAL_DURABLE_UNSAFE_CONFIGURATION';

  constructor(code: 'LOCAL_DURABLE_DISABLED' | 'LOCAL_DURABLE_UNSAFE_CONFIGURATION') {
    super(code);
    this.name = 'LocalDurableConfigurationError';
    this.code = code;
  }
}

export class LocalRealTextAlphaConfigurationError extends Error {
  readonly code: 'LOCAL_REAL_TEXT_ALPHA_DISABLED' | 'LOCAL_REAL_TEXT_ALPHA_UNSAFE_CONFIGURATION';

  constructor(
    code: 'LOCAL_REAL_TEXT_ALPHA_DISABLED' | 'LOCAL_REAL_TEXT_ALPHA_UNSAFE_CONFIGURATION',
  ) {
    super(code);
    this.name = 'LocalRealTextAlphaConfigurationError';
    this.code = code;
  }
}

export class OpenAISyntheticSmokeConfigurationError extends Error {
  readonly code: 'OPENAI_SYNTHETIC_SMOKE_DISABLED' | 'OPENAI_SYNTHETIC_SMOKE_UNSAFE_CONFIGURATION';

  constructor(
    code: 'OPENAI_SYNTHETIC_SMOKE_DISABLED' | 'OPENAI_SYNTHETIC_SMOKE_UNSAFE_CONFIGURATION',
  ) {
    super(code);
    this.name = 'OpenAISyntheticSmokeConfigurationError';
    this.code = code;
  }
}

export const LOCAL_DURABLE_API_PORT = 3000 as const;
export const LOCAL_DURABLE_WORKER_PORT = 3212 as const;
export const LOCAL_DURABLE_QUEUE_NAMESPACE = 'local-durable' as const;
export const LOCAL_DURABLE_MAINTENANCE_MODE = 'running' as const;
export const LOCAL_REAL_TEXT_PILOT_PROFILE = 'local-real-text-pilot-v1' as const;
export const LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID =
  'openai-responses-family-sensitive-alpha-reviewed-v1' as const;
export const LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL = 'gpt-5.4-mini-2026-03-17' as const;
export const LOCAL_REAL_TEXT_ALPHA_PRINCIPALS = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000061',
  husbandMemberId: '00000000-0000-7000-8000-000000000062',
  wifeMemberId: '00000000-0000-7000-8000-000000000063',
});

export const LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE = Object.freeze({
  profile: 'local-real-text-alpha-v1' as const,
  audience: 'https://127.0.0.1:3444' as const,
  listen: Object.freeze({ host: '127.0.0.1' as const, port: 3444 as const }),
  deployment: Object.freeze({
    host: '127.0.0.1' as const,
    port: 5432 as const,
    databaseName: 'parenting_alpha_v1' as const,
  }),
  coordinates: Object.freeze({
    issuerRole: 'parenting_alpha_issuer_v1' as const,
    maintenanceRole: 'parenting_alpha_maintenance_v1' as const,
    runtimeRole: 'parenting_alpha_runtime_v1' as const,
    schemaName: 'local_real_text_alpha_v1' as const,
  }),
  shutdownDeadlineMs: 35_000 as const,
  productionReady: false as const,
});

/**
 * Code-owned target boundary for a future local real-data pilot.
 *
 * This is a planning manifest, not runtime authority. In this checkpoint it
 * deliberately advertises no entrypoint and accepts no family data. Keeping
 * the target scope here makes later composition work prove that it did not
 * silently add a provider, channel, member, input kind, or high-risk feature.
 */
export const LOCAL_REAL_TEXT_PILOT_MANIFEST = Object.freeze({
  profile: LOCAL_REAL_TEXT_PILOT_PROFILE,
  currentMode: 'preflight_only' as const,
  runnable: false as const,
  acceptsFamilyData: false as const,
  entrypoints: Object.freeze([] as const),
  targetScope: Object.freeze({
    householdLimit: 1 as const,
    members: Object.freeze({
      husband: Object.freeze(['system_admin', 'co_guardian'] as const),
      wife: Object.freeze(['family_steward', 'co_guardian'] as const),
    }),
    inputKinds: Object.freeze(['text'] as const),
    interactionSurface: 'local_authenticated_pull' as const,
    runtimeServices: Object.freeze(['pilot-api', 'postgresql'] as const),
    apiTransport: 'loopback_https' as const,
    replyMode: 'local_deterministic_pull' as const,
    queue: false as const,
    worker: false as const,
    objectStorage: false as const,
    networkEgress: false as const,
    providerDataHandling: 'zero_providers_scope_attestation_required' as const,
    officialChannel: false as const,
    externalOutbound: false as const,
    generation: false as const,
    voice: false as const,
    asr: false as const,
    ocr: false as const,
    webRetrieval: false as const,
    proactiveMessages: false as const,
    ordinaryHealthAnswers: false as const,
  }),
});

export const LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES = Object.freeze([
  'field_inventory',
  'retention_approval',
  'deletion_stop_use',
  'physical_purge',
  'backup_restore',
  'active_rls_roles',
  'keyring_secret_files',
  'negative_isolation',
  'full_log_scan',
  'provider_data_handling',
  'family_consent',
  'pediatric_safety_review',
  'zero_egress_composition',
  'pilot_release_review',
] as const);

export type LocalRealTextPilotGateId = (typeof LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES)[number];

export type LocalRealTextPilotPreflightCheck = Readonly<{
  id: 'activation_flag_disabled' | LocalRealTextPilotGateId;
  ready: boolean;
  code: string;
}>;

export type LocalRealTextPilotPreflightReport = Readonly<{
  profile: typeof LOCAL_REAL_TEXT_PILOT_PROFILE;
  ready: false;
  runnable: false;
  acceptsFamilyData: false;
  code: 'LOCAL_REAL_TEXT_PILOT_GATES_INCOMPLETE';
  checks: readonly LocalRealTextPilotPreflightCheck[];
}>;

/**
 * Returns a disclosure-safe, read-only inventory of the unopened pilot gates.
 * No environment attestation can turn a gate green in this checkpoint.
 */
export function evaluateLocalRealTextPilotPreflight(
  config: RuntimeConfig,
): LocalRealTextPilotPreflightReport {
  const checks: LocalRealTextPilotPreflightCheck[] = [
    Object.freeze({
      id: 'activation_flag_disabled',
      ready: !config.PA_LOCAL_REAL_TEXT_PILOT,
      code: config.PA_LOCAL_REAL_TEXT_PILOT
        ? 'LOCAL_REAL_TEXT_PILOT_FLAG_MUST_REMAIN_DISABLED'
        : 'LOCAL_REAL_TEXT_PILOT_FLAG_DISABLED',
    }),
    ...LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES.map((id) =>
      Object.freeze({
        id,
        ready: false,
        code: `LOCAL_REAL_TEXT_PILOT_${id.toUpperCase()}_PENDING`,
      }),
    ),
  ];
  return Object.freeze({
    profile: LOCAL_REAL_TEXT_PILOT_PROFILE,
    ready: false,
    runnable: false,
    acceptsFamilyData: false,
    code: 'LOCAL_REAL_TEXT_PILOT_GATES_INCOMPLETE',
    checks: Object.freeze(checks),
  });
}

export const OPENAI_SYNTHETIC_SMOKE_PROFILE = 'openai-synthetic-smoke-v1' as const;
export const OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID = 'openai-synthetic-smoke-v1' as const;
export const OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID =
  'openai-project-smoke-limits-v1' as const;
export const OPENAI_SYNTHETIC_SMOKE_MODEL = 'gpt-5.4-mini-2026-03-17' as const;
export const OPENAI_SYNTHETIC_SMOKE_MAX_CALLS = 1 as const;
export const OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS = 256 as const;
export const OPENAI_SYNTHETIC_SMOKE_MAX_INPUT_TOKENS = 10_000 as const;
export const OPENAI_SYNTHETIC_SMOKE_MAX_REQUEST_BYTES = 9_000 as const;
export const OPENAI_SYNTHETIC_SMOKE_MAX_ESTIMATED_COST_MICRO_USD = 10_000 as const;

const LOCAL_DURABLE_DEPENDENCIES = Object.freeze({
  host: Object.freeze({
    databaseUrl: 'postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting',
    redisUrl: 'redis://127.0.0.1:6379',
    sinkUrl: 'http://127.0.0.1:3213/send',
  }),
  compose: Object.freeze({
    databaseUrl: 'postgresql://parenting:parenting-local-only@postgres:5432/parenting',
    redisUrl: 'redis://redis:6379',
    sinkUrl: 'http://mock-channel:3213/send',
  }),
});

type LocalRealTextAlphaRuntimeConfigBase = RuntimeConfig &
  Readonly<{
    NODE_ENV: 'development';
    PA_LOCAL_REAL_TEXT_ALPHA: true;
    PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: boolean;
    PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: boolean;
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: string;
    DATABASE_URL: string;
    LOG_LEVEL: 'silent';
    PORT: typeof LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.listen.port;
    OCR_ENABLED: true;
    OCR_PROVIDER: 'local' | 'aliyun';
  }>;

export type LocalRealTextAlphaRuntimeConfig = LocalRealTextAlphaRuntimeConfigBase &
  (
    | Readonly<{
        GENERATION_PROVIDER: 'openai';
        GENERATION_PROVIDER_RETENTION: 'none' | 'contractual';
        GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: true;
        OPENAI_API_KEY: string;
        OPENAI_MODEL: typeof LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL;
        PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID: typeof LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID;
        PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: string;
      }>
    | Readonly<{
        GENERATION_PROVIDER: 'local_admin';
        GENERATION_PROVIDER_RETENTION: 'unreviewed';
        GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: false;
        OPENAI_API_KEY?: undefined;
        OPENAI_MODEL?: undefined;
        PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID?: undefined;
        PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION?: undefined;
      }>
  );

/**
 * Hard gate for the deliberately narrow local real-text Alpha. The legacy
 * startup-bound OpenAI profile remains valid, while `local_admin` defers the
 * reviewed provider coordinate to the owner-only runtime vault. Neither mode
 * authorizes production, channel, media, retrieval or proactive capability.
 * Ordinary health answers have a separate local-only experimental switch.
 */
export function assertLocalRealTextAlphaConfiguration(
  config: RuntimeConfig,
): asserts config is LocalRealTextAlphaRuntimeConfig {
  if (!config.PA_LOCAL_REAL_TEXT_ALPHA) {
    throw new LocalRealTextAlphaConfigurationError('LOCAL_REAL_TEXT_ALPHA_DISABLED');
  }
  const highRiskFeatureEnabled = Object.entries(publicFeatureFlags(config)).some(
    ([capability, enabled]) => capability !== 'ocr' && enabled,
  );
  const legacyOpenAIReady =
    config.GENERATION_PROVIDER === 'openai' &&
    config.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA &&
    (config.GENERATION_PROVIDER_RETENTION === 'none' ||
      config.GENERATION_PROVIDER_RETENTION === 'contractual') &&
    config.OPENAI_API_KEY !== undefined &&
    config.OPENAI_API_KEY.length <= 8_192 &&
    config.OPENAI_MODEL === LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL &&
    config.PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID ===
      LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID &&
    isConcreteProviderRegion(config.PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION);
  const localAdminReady =
    config.GENERATION_PROVIDER === 'local_admin' &&
    !config.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA &&
    config.GENERATION_PROVIDER_RETENTION === 'unreviewed' &&
    config.OPENAI_API_KEY === undefined &&
    config.OPENAI_MODEL === undefined &&
    config.PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID === undefined &&
    config.PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION === undefined;
  const localOcrReady =
    config.OCR_ENABLED &&
    config.OCR_PROVIDER === 'local' &&
    config.ALIBABA_CLOUD_ACCESS_KEY_ID === undefined &&
    config.ALIBABA_CLOUD_ACCESS_KEY_SECRET === undefined &&
    config.ALIBABA_CLOUD_SECURITY_TOKEN === undefined &&
    !config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA &&
    config.ALIYUN_OCR_RETENTION === 'unreviewed';
  const aliyunOcrReady =
    config.OCR_ENABLED &&
    config.OCR_PROVIDER === 'aliyun' &&
    config.ALIBABA_CLOUD_ACCESS_KEY_ID !== undefined &&
    config.ALIBABA_CLOUD_ACCESS_KEY_SECRET !== undefined &&
    config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA &&
    (config.ALIYUN_OCR_RETENTION === 'none' || config.ALIYUN_OCR_RETENTION === 'contractual');
  if (
    config.NODE_ENV !== 'development' ||
    config.PA_LOCAL_DEMO ||
    config.PA_LOCAL_DURABLE ||
    config.PA_LOCAL_REAL_TEXT_PILOT ||
    config.PA_OPENAI_SYNTHETIC_SMOKE ||
    config.PA_PERSISTENT_SYNTHETIC ||
    config.PORT !== LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.listen.port ||
    !isLocalRealTextAlphaSecretRoot(config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT) ||
    !isLocalRealTextAlphaDatabaseUrl(config.DATABASE_URL) ||
    config.LOG_LEVEL !== 'silent' ||
    config.WECHAT_ADAPTER !== 'mock' ||
    config.WECHAT_PRODUCTION_VERIFIED ||
    (!legacyOpenAIReady && !localAdminReady) ||
    config.ASR_PROVIDER !== 'mock' ||
    config.ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA ||
    (!localOcrReady && !aliyunOcrReady) ||
    highRiskFeatureEnabled
  ) {
    throw new LocalRealTextAlphaConfigurationError('LOCAL_REAL_TEXT_ALPHA_UNSAFE_CONFIGURATION');
  }
}

/**
 * Hard gate for the durable local product loop. This profile is deliberately
 * synthetic-only: it may persist across restarts, but it can never select a
 * real channel/provider, enable a high-risk capability, or use arbitrary
 * dependency hosts. `compose` changes only the exact internal DNS names.
 */
export function assertLocalDurableConfiguration(config: RuntimeConfig): void {
  if (!config.PA_LOCAL_DURABLE) {
    throw new LocalDurableConfigurationError('LOCAL_DURABLE_DISABLED');
  }
  const dependencies = LOCAL_DURABLE_DEPENDENCIES[config.PA_LOCAL_DURABLE_DEPLOYMENT];
  const highRiskFeatureEnabled = Object.values(publicFeatureFlags(config)).some(Boolean);
  const externalProviderConfigurationPresent = [
    config.OBJECT_STORAGE_ENDPOINT,
    config.OBJECT_STORAGE_BUCKET,
    config.OBJECT_STORAGE_ACCESS_KEY,
    config.OBJECT_STORAGE_SECRET_KEY,
    config.OPENAI_API_KEY,
    config.OPENAI_MODEL,
    config.ALIBABA_CLOUD_ACCESS_KEY_ID,
    config.ALIBABA_CLOUD_ACCESS_KEY_SECRET,
    config.ALIBABA_CLOUD_SECURITY_TOKEN,
    config.ALIYUN_NLS_APP_KEY,
  ].some(present);
  const sinkTokenValid =
    config.PA_LOCAL_DURABLE_SINK_TOKEN !== undefined &&
    /^[A-Za-z0-9_-]{32,128}$/u.test(config.PA_LOCAL_DURABLE_SINK_TOKEN);
  if (
    config.NODE_ENV !== 'development' ||
    config.PA_LOCAL_DEMO ||
    config.PA_LOCAL_REAL_TEXT_ALPHA ||
    config.PA_LOCAL_REAL_TEXT_PILOT ||
    config.PA_PERSISTENT_SYNTHETIC ||
    config.PA_OPENAI_SYNTHETIC_SMOKE ||
    config.PORT !== LOCAL_DURABLE_API_PORT ||
    config.PA_LOCAL_DURABLE_WORKER_PORT !== LOCAL_DURABLE_WORKER_PORT ||
    config.DATABASE_URL !== dependencies.databaseUrl ||
    config.REDIS_URL !== dependencies.redisUrl ||
    config.PA_LOCAL_DURABLE_SINK_URL !== dependencies.sinkUrl ||
    !sinkTokenValid ||
    config.FIELD_ENCRYPTION_KEY === undefined ||
    config.FIELD_ENCRYPTION_KEYRING !== undefined ||
    config.WECHAT_ADAPTER !== 'mock' ||
    config.WECHAT_PRODUCTION_VERIFIED ||
    config.GENERATION_PROVIDER !== 'mock' ||
    config.ASR_PROVIDER !== 'mock' ||
    config.OCR_PROVIDER !== 'mock' ||
    config.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA ||
    config.ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA ||
    config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA ||
    highRiskFeatureEnabled ||
    externalProviderConfigurationPresent
  ) {
    throw new LocalDurableConfigurationError('LOCAL_DURABLE_UNSAFE_CONFIGURATION');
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
    config.PA_LOCAL_DURABLE ||
    config.PA_LOCAL_REAL_TEXT_ALPHA ||
    config.PA_LOCAL_REAL_TEXT_PILOT ||
    config.PA_OPENAI_SYNTHETIC_SMOKE ||
    config.DATABASE_URL === undefined ||
    config.REDIS_URL === undefined ||
    !isLiteralLoopbackPostgresUrl(config.DATABASE_URL) ||
    !isLiteralLoopbackRedisUrl(config.REDIS_URL) ||
    config.FIELD_ENCRYPTION_KEY === undefined ||
    config.FIELD_ENCRYPTION_KEYRING !== undefined ||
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

/**
 * Hard gate for the one-request OpenAI cloud conformance smoke. The runner has
 * no database, queue, channel, user input, or default-service composition. It
 * accepts one code-reviewed public fixture and a dedicated environment secret
 * only; it never authorizes family-sensitive data or production readiness.
 */
export function assertOpenAISyntheticSmokeConfiguration(config: RuntimeConfig): void {
  if (!config.PA_OPENAI_SYNTHETIC_SMOKE) {
    throw new OpenAISyntheticSmokeConfigurationError('OPENAI_SYNTHETIC_SMOKE_DISABLED');
  }
  const highRiskFeatureEnabled = Object.values(publicFeatureFlags(config)).some(Boolean);
  const unrelatedExternalConfigurationPresent = [
    config.DATABASE_URL,
    config.REDIS_URL,
    config.OBJECT_STORAGE_ENDPOINT,
    config.OBJECT_STORAGE_BUCKET,
    config.OBJECT_STORAGE_ACCESS_KEY,
    config.OBJECT_STORAGE_SECRET_KEY,
    config.FIELD_ENCRYPTION_KEY,
    config.PA_LOCAL_DURABLE_SINK_URL,
    config.PA_LOCAL_DURABLE_SINK_TOKEN,
    config.PA_SYNTHETIC_SINK_URL,
    config.PA_SYNTHETIC_SINK_TOKEN,
    config.ALIBABA_CLOUD_ACCESS_KEY_ID,
    config.ALIBABA_CLOUD_ACCESS_KEY_SECRET,
    config.ALIBABA_CLOUD_SECURITY_TOKEN,
    config.ALIYUN_NLS_APP_KEY,
  ].some(present);
  if (
    config.NODE_ENV !== 'test' ||
    config.PA_LOCAL_DEMO ||
    config.PA_LOCAL_DURABLE ||
    config.PA_LOCAL_REAL_TEXT_ALPHA ||
    config.PA_LOCAL_REAL_TEXT_PILOT ||
    config.PA_PERSISTENT_SYNTHETIC ||
    config.PA_OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID !== OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID ||
    config.PA_OPENAI_SYNTHETIC_SMOKE_KILL_SWITCH !== 'armed' ||
    config.PA_OPENAI_SYNTHETIC_SMOKE_KILL_EPOCH === undefined ||
    !/^[1-9][0-9]{0,15}$/u.test(config.PA_OPENAI_SYNTHETIC_SMOKE_KILL_EPOCH) ||
    config.PA_OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID !==
      OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID ||
    config.LOG_LEVEL !== 'silent' ||
    config.WECHAT_ADAPTER !== 'mock' ||
    config.WECHAT_PRODUCTION_VERIFIED ||
    config.GENERATION_PROVIDER !== 'openai' ||
    config.GENERATION_PROVIDER_RETENTION !== 'unreviewed' ||
    config.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA ||
    config.OPENAI_API_KEY === undefined ||
    config.OPENAI_API_KEY.length > 8_192 ||
    config.OPENAI_MODEL !== OPENAI_SYNTHETIC_SMOKE_MODEL ||
    config.FIELD_ENCRYPTION_KEYRING !== undefined ||
    config.ASR_PROVIDER !== 'mock' ||
    config.OCR_PROVIDER !== 'mock' ||
    config.ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA ||
    config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA ||
    highRiskFeatureEnabled ||
    unrelatedExternalConfigurationPresent
  ) {
    throw new OpenAISyntheticSmokeConfigurationError('OPENAI_SYNTHETIC_SMOKE_UNSAFE_CONFIGURATION');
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

function isLocalRealTextAlphaSecretRoot(value: string | undefined): value is string {
  return (
    value !== undefined &&
    value.startsWith('/') &&
    !value.includes('\0') &&
    value !== '/' &&
    !value.endsWith('/') &&
    !value.split('/').some((segment) => segment === '.' || segment === '..')
  );
}

function isLocalRealTextAlphaDatabaseUrl(value: string | undefined): value is string {
  if (value === undefined || !isLiteralLoopbackPostgresUrl(value)) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.hostname === LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.deployment.host &&
      Number(parsed.port) === LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.deployment.port &&
      parsed.pathname === `/${LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.deployment.databaseName}` &&
      decodeURIComponent(parsed.username) ===
        LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.coordinates.runtimeRole &&
      decodeURIComponent(parsed.password).length > 0 &&
      parsed.search.length === 0
    );
  } catch {
    return false;
  }
}

function isLiteralLoopbackRedisUrl(value: string | undefined): boolean {
  const parsed = parseLiteralLoopbackDependencyUrl(value, ['redis:']);
  return parsed !== undefined && parsed.search.length === 0;
}

function isConcreteProviderRegion(value: string | undefined): value is string {
  if (value === undefined || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u.test(value)) return false;
  return !value
    .split('-')
    .some((segment) => ['auto', 'default', 'global', 'unknown', 'unspecified'].includes(segment));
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
