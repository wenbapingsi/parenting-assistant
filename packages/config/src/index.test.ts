import { describe, expect, it } from 'vitest';

import {
  assertLocalDurableConfiguration,
  assertPersistentSyntheticConfiguration,
  evaluateStaticReadiness,
  LOCAL_DURABLE_MAINTENANCE_MODE,
  LOCAL_DURABLE_QUEUE_NAMESPACE,
  loadConfig,
  publicFeatureFlags,
} from './index.js';

describe('runtime config', () => {
  it('keeps high-risk capabilities off by default', () => {
    const config = loadConfig({ NODE_ENV: 'test' });

    expect(config.PA_LOCAL_DEMO).toBe(false);
    expect(config.PA_LOCAL_DURABLE).toBe(false);
    expect(config.PA_PERSISTENT_SYNTHETIC).toBe(false);
    expect(publicFeatureFlags(config)).toEqual({
      healthAnswers: false,
      proactiveMessages: false,
      voice: false,
      ocr: false,
      webRetrieval: false,
      wechatOutbound: false,
    });
    expect(evaluateStaticReadiness(config).ready).toBe(true);
  });

  it.each([
    {
      deployment: 'host' as const,
      databaseUrl: 'postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting',
      redisUrl: 'redis://127.0.0.1:6379',
      sinkUrl: 'http://127.0.0.1:3213/send',
    },
    {
      deployment: 'compose' as const,
      databaseUrl: 'postgresql://parenting:parenting-local-only@postgres:5432/parenting',
      redisUrl: 'redis://redis:6379',
      sinkUrl: 'http://mock-channel:3213/send',
    },
  ])('accepts only the exact $deployment local durable dependency set', (profile) => {
    const config = localDurableConfig({
      PA_LOCAL_DURABLE_DEPLOYMENT: profile.deployment,
      DATABASE_URL: profile.databaseUrl,
      REDIS_URL: profile.redisUrl,
      PA_LOCAL_DURABLE_SINK_URL: profile.sinkUrl,
    });

    expect(() => assertLocalDurableConfiguration(config)).not.toThrow();
    expect(config).toMatchObject({
      PORT: 3000,
      PA_LOCAL_DURABLE_WORKER_PORT: 3212,
    });
  });

  it('fails closed for disabled or unsafe local durable configurations', () => {
    expect(() => assertLocalDurableConfiguration(loadConfig({ NODE_ENV: 'development' }))).toThrow(
      'LOCAL_DURABLE_DISABLED',
    );
    for (const unsafe of [
      { NODE_ENV: 'production' },
      { NODE_ENV: 'test' },
      { PA_LOCAL_DEMO: 'true' },
      { PA_PERSISTENT_SYNTHETIC: 'true' },
      { PORT: '3001' },
      { PA_LOCAL_DURABLE_WORKER_PORT: '3211' },
      { DATABASE_URL: 'postgresql://parenting:parenting-local-only@localhost:5432/parenting' },
      { REDIS_URL: 'redis://localhost:6379' },
      { PA_LOCAL_DURABLE_SINK_URL: 'http://localhost:3213/send' },
      { PA_LOCAL_DURABLE_SINK_TOKEN: 'too-short' },
      { FIELD_ENCRYPTION_KEYRING: fieldEncryptionKeyring(14) },
      { WECHAT_OUTBOUND_ENABLED: 'true' },
      { HEALTH_ANSWERS_ENABLED: 'true' },
      { WECHAT_ADAPTER: 'official' },
      { GENERATION_PROVIDER: 'openai' },
      { OPENAI_API_KEY: 'must-not-be-present' },
      { OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9000' },
      { ASR_PROVIDER: 'aliyun' },
    ] as const) {
      expect(() => assertLocalDurableConfiguration(localDurableConfig(unsafe))).toThrow(
        'LOCAL_DURABLE_UNSAFE_CONFIGURATION',
      );
    }
    expect(() =>
      assertLocalDurableConfiguration(
        localDurableConfig({
          PA_LOCAL_DURABLE_DEPLOYMENT: 'compose',
          DATABASE_URL: 'postgresql://parenting:parenting-local-only@postgres:5432/parenting',
          REDIS_URL: 'redis://redis:6379',
          PA_LOCAL_DURABLE_SINK_URL: 'http://127.0.0.1:3213/send',
        }),
      ),
    ).toThrow('LOCAL_DURABLE_UNSAFE_CONFIGURATION');
  });

  it('fails production readiness when local durable mode is enabled', () => {
    const report = evaluateStaticReadiness(
      loadConfig({ NODE_ENV: 'production', PA_LOCAL_DURABLE: 'true' }),
    );

    expect(report.checks.find(({ name }) => name === 'local_durable_disabled')).toEqual({
      name: 'local_durable_disabled',
      ready: false,
      code: 'LOCAL_DURABLE_FORBIDDEN_IN_PRODUCTION',
    });
  });

  it('does not let P1.3 acceptance controls alter the durable local worker profile', () => {
    const config = localDurableConfig({
      PA_SYNTHETIC_MAINTENANCE_MODE: 'paused',
      PA_SYNTHETIC_QUEUE_NAMESPACE: 'acceptance-only',
      PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'acceptance-only',
    });

    expect(() => assertLocalDurableConfiguration(config)).not.toThrow();
    expect(config.PA_SYNTHETIC_MAINTENANCE_MODE).toBe('paused');
    expect(LOCAL_DURABLE_MAINTENANCE_MODE).toBe('running');
    expect(LOCAL_DURABLE_QUEUE_NAMESPACE).toBe('local-durable');
  });

  it('accepts only an explicit local persistent synthetic profile', () => {
    const fieldKey = Buffer.alloc(32, 11).toString('base64url');
    const config = loadConfig({
      NODE_ENV: 'development',
      PA_PERSISTENT_SYNTHETIC: 'true',
      DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic',
      REDIS_URL: 'redis://127.0.0.1:6379',
      FIELD_ENCRYPTION_KEY: fieldKey,
      PA_SYNTHETIC_QUEUE_NAMESPACE: 'p13_0123456789abcdef',
      PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'p13_0123456789abcdef',
      PA_SYNTHETIC_SINK_URL: 'http://127.0.0.1:3213/send',
      PA_SYNTHETIC_SINK_TOKEN: 'synthetic_sink_token_0123456789abcdef',
    });

    expect(() => assertPersistentSyntheticConfiguration(config)).not.toThrow();
    expect(() =>
      assertPersistentSyntheticConfiguration(
        loadConfig({
          NODE_ENV: 'development',
          PA_PERSISTENT_SYNTHETIC: 'true',
          DATABASE_URL:
            'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic' +
            '?options=-csearch_path%3Dpa_service_0123456789abcdef',
          REDIS_URL: 'redis://127.0.0.1:6379',
          FIELD_ENCRYPTION_KEY: fieldKey,
          PA_SYNTHETIC_QUEUE_NAMESPACE: 'p13_0123456789abcdef',
          PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'p13_0123456789abcdef',
          PA_SYNTHETIC_SINK_URL: 'http://127.0.0.1:3213/send',
          PA_SYNTHETIC_SINK_TOKEN: 'synthetic_sink_token_0123456789abcdef',
        }),
      ),
    ).not.toThrow();
    expect(config).toMatchObject({
      PA_SYNTHETIC_WORKER_PORT: 3212,
      PA_SYNTHETIC_MAINTENANCE_MODE: 'running',
    });
    expect(publicFeatureFlags(config)).not.toHaveProperty('persistentSynthetic');
  });

  it('fails closed for a missing or unsafe persistent synthetic profile', () => {
    const fieldKey = Buffer.alloc(32, 12).toString('base64url');
    const base = {
      NODE_ENV: 'development',
      PA_PERSISTENT_SYNTHETIC: 'true',
      DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic',
      REDIS_URL: 'redis://127.0.0.1:6379',
      FIELD_ENCRYPTION_KEY: fieldKey,
      PA_SYNTHETIC_QUEUE_NAMESPACE: 'p13_0123456789abcdef',
      PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'p13_0123456789abcdef',
      PA_SYNTHETIC_SINK_URL: 'http://127.0.0.1:3213/send',
      PA_SYNTHETIC_SINK_TOKEN: 'synthetic_sink_token_0123456789abcdef',
    } as const;

    expect(() => assertPersistentSyntheticConfiguration(loadConfig({ NODE_ENV: 'test' }))).toThrow(
      'PERSISTENT_SYNTHETIC_DISABLED',
    );
    for (const unsafe of [
      { NODE_ENV: 'production' },
      { NODE_ENV: 'test' },
      { PA_LOCAL_DEMO: 'true' },
      { PA_LOCAL_DURABLE: 'true' },
      { PA_SYNTHETIC_QUEUE_NAMESPACE: 'persistent-synthetic' },
      { PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'p13_ffffffffffffffff' },
      { PA_SYNTHETIC_SINK_URL: 'http://localhost:3213/send' },
      { PA_SYNTHETIC_SINK_URL: 'http://127.0.0.1:3213/send?target=elsewhere' },
      { PA_SYNTHETIC_SINK_TOKEN: 'too-short' },
      { FIELD_ENCRYPTION_KEYRING: fieldEncryptionKeyring(15) },
      { WECHAT_OUTBOUND_ENABLED: 'true' },
      { HEALTH_ANSWERS_ENABLED: 'true' },
      { OPENAI_API_KEY: 'must-not-be-present' },
      { WECHAT_ADAPTER: 'official' },
      { ASR_PROVIDER: 'aliyun' },
      { DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5432/synthetic' },
      {
        DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic?host=evil.example',
      },
      {
        DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic?sslkey=/tmp/key',
      },
      {
        DATABASE_URL:
          'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic' +
          '?options=-csearch_path%3Dpublic',
      },
      { REDIS_URL: 'redis://localhost:6379' },
      { REDIS_URL: 'redis://127.0.0.1:6379?host=evil.example' },
    ] as const) {
      expect(() =>
        assertPersistentSyntheticConfiguration(loadConfig({ ...base, ...unsafe })),
      ).toThrow('PERSISTENT_SYNTHETIC_UNSAFE_CONFIGURATION');
    }
  });

  it('fails production readiness when persistent synthetic mode is enabled', () => {
    const report = evaluateStaticReadiness(
      loadConfig({ NODE_ENV: 'production', PA_PERSISTENT_SYNTHETIC: 'true' }),
    );

    expect(report.checks.find(({ name }) => name === 'persistent_synthetic_disabled')).toEqual({
      name: 'persistent_synthetic_disabled',
      ready: false,
      code: 'PERSISTENT_SYNTHETIC_FORBIDDEN_IN_PRODUCTION',
    });
  });

  it('fails production readiness when the local synthetic demo is enabled', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PA_LOCAL_DEMO: 'true',
    });
    const report = evaluateStaticReadiness(config);

    expect(report.ready).toBe(false);
    expect(report.checks.find(({ name }) => name === 'local_demo_disabled')).toEqual({
      name: 'local_demo_disabled',
      ready: false,
      code: 'LOCAL_DEMO_FORBIDDEN_IN_PRODUCTION',
    });
    expect(publicFeatureFlags(config)).not.toHaveProperty('localDemo');
    expect(publicFeatureFlags(config)).not.toHaveProperty('paLocalDemo');
  });

  it('fails production readiness without secrets and verified official WeChat', () => {
    const config = loadConfig({ NODE_ENV: 'production' });
    const report = evaluateStaticReadiness(config);

    expect(report.ready).toBe(false);
    expect(report.checks.filter((check) => !check.ready).map((check) => check.code)).toEqual(
      expect.arrayContaining([
        'DATABASE_URL_MISSING',
        'REDIS_URL_MISSING',
        'FIELD_ENCRYPTION_KEYRING_MISSING',
        'OBJECT_STORAGE_CONFIGURATION_MISSING',
        'WECHAT_PRODUCTION_NOT_VERIFIED',
      ]),
    );
  });

  it('never treats a mock or unapproved generation provider as production-ready', () => {
    const mockReport = evaluateStaticReadiness(
      loadConfig({ NODE_ENV: 'production', GENERATION_PROVIDER: 'mock' }),
    );
    const unapprovedReport = evaluateStaticReadiness(
      loadConfig({
        NODE_ENV: 'production',
        GENERATION_PROVIDER: 'openai',
        OPENAI_API_KEY: 'synthetic-key',
        OPENAI_MODEL: 'synthetic-model',
      }),
    );
    const approvedReport = evaluateStaticReadiness(
      loadConfig({
        NODE_ENV: 'production',
        GENERATION_PROVIDER: 'openai',
        OPENAI_API_KEY: 'synthetic-key',
        OPENAI_MODEL: 'synthetic-model',
        GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true',
        GENERATION_PROVIDER_RETENTION: 'contractual',
      }),
    );

    expect(mockReport.checks.find(({ name }) => name === 'generation_provider')?.ready).toBe(false);
    expect(unapprovedReport.checks.find(({ name }) => name === 'generation_provider')?.ready).toBe(
      false,
    );
    expect(approvedReport.checks.find(({ name }) => name === 'generation_provider')?.ready).toBe(
      true,
    );
  });

  it('never exposes configured secret values through feature flags', () => {
    const secret = Buffer.alloc(32, 7).toString('base64url');
    const keyring = fieldEncryptionKeyring(8);
    const flags = publicFeatureFlags(
      loadConfig({
        NODE_ENV: 'test',
        OPENAI_API_KEY: secret,
        FIELD_ENCRYPTION_KEY: secret,
        FIELD_ENCRYPTION_KEYRING: keyring,
      }),
    );

    expect(JSON.stringify(flags)).not.toContain(secret);
    expect(JSON.stringify(flags)).not.toContain(keyring);
  });

  it('rejects optional secrets containing only whitespace', () => {
    const optionalSecretNames = [
      'OBJECT_STORAGE_ACCESS_KEY',
      'OBJECT_STORAGE_SECRET_KEY',
      'FIELD_ENCRYPTION_KEY',
      'FIELD_ENCRYPTION_KEYRING',
      'OPENAI_API_KEY',
      'ALIBABA_CLOUD_ACCESS_KEY_ID',
      'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
      'ALIBABA_CLOUD_SECURITY_TOKEN',
      'ALIYUN_NLS_APP_KEY',
      'PA_SYNTHETIC_SINK_TOKEN',
      'PA_LOCAL_DURABLE_SINK_TOKEN',
    ] as const;

    for (const name of optionalSecretNames) {
      expect(() => loadConfig({ NODE_ENV: 'test', [name]: ' \t\n ' })).toThrow();
    }
  });

  it('trims surrounding whitespace from optional secrets', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      OPENAI_API_KEY: '  synthetic-api-key  ',
    });

    expect(config.OPENAI_API_KEY).toBe('synthetic-api-key');
  });

  it('requires a canonical 32-byte base64url field protection key', () => {
    const key = Buffer.alloc(32, 9).toString('base64url');
    expect(loadConfig({ NODE_ENV: 'test', FIELD_ENCRYPTION_KEY: `  ${key}  ` })).toMatchObject({
      FIELD_ENCRYPTION_KEY: key,
    });
    const zeroKey = Buffer.alloc(32).toString('base64url');
    for (const invalid of [
      'x',
      `${key}=`,
      Buffer.alloc(31).toString('base64url'),
      `${zeroKey.slice(0, -1)}B`,
    ]) {
      expect(() => loadConfig({ NODE_ENV: 'test', FIELD_ENCRYPTION_KEY: invalid })).toThrow();
    }
  });

  it('strictly parses a versioned field-encryption keyring without legacy-key fallback', () => {
    const firstKey = Buffer.alloc(32, 9).toString('base64url');
    const secondKey = Buffer.alloc(32, 10).toString('base64url');
    const encoded = JSON.stringify({
      activeKeyId: 'enc-2026-02',
      fingerprintKeyId: 'enc-2026-01',
      paf1DecryptionKeyId: 'enc-2026-01',
      keys: [
        { keyId: 'enc-2026-01', masterKey: firstKey },
        { keyId: 'enc-2026-02', masterKey: secondKey },
      ],
    });

    const config = loadConfig({ NODE_ENV: 'test', FIELD_ENCRYPTION_KEYRING: `  ${encoded}  ` });

    expect(config.FIELD_ENCRYPTION_KEYRING).toEqual(JSON.parse(encoded));
    expect(Object.isFrozen(config.FIELD_ENCRYPTION_KEYRING)).toBe(true);
    expect(Object.isFrozen(config.FIELD_ENCRYPTION_KEYRING?.keys)).toBe(true);
    for (const invalid of [
      'not-json',
      JSON.stringify({
        activeKeyId: 'missing',
        fingerprintKeyId: 'enc-2026-01',
        keys: [{ keyId: 'enc-2026-01', masterKey: firstKey }],
      }),
      JSON.stringify({
        activeKeyId: 'enc-2026-01',
        fingerprintKeyId: 'enc-2026-01',
        keys: [
          { keyId: 'enc-2026-01', masterKey: firstKey },
          { keyId: 'enc-2026-02', masterKey: firstKey },
        ],
      }),
      JSON.stringify({
        activeKeyId: 'enc-2026-01',
        fingerprintKeyId: 'enc-2026-01',
        keys: [{ keyId: 'enc-2026-01', masterKey: `${firstKey}=` }],
      }),
      JSON.stringify({
        activeKeyId: 'enc-2026-01',
        fingerprintKeyId: 'enc-2026-01',
        keys: [{ keyId: 'enc-2026-01', masterKey: firstKey }],
        unexpected: true,
      }),
    ]) {
      expect(() => loadConfig({ NODE_ENV: 'test', FIELD_ENCRYPTION_KEYRING: invalid })).toThrow();
    }
  });

  it('requires only the versioned keyring for production field-encryption readiness', () => {
    const legacyKey = Buffer.alloc(32, 11).toString('base64url');
    const keyring = fieldEncryptionKeyring(12);
    const legacyOnly = evaluateStaticReadiness(
      loadConfig({ NODE_ENV: 'production', FIELD_ENCRYPTION_KEY: legacyKey }),
    );
    const versioned = evaluateStaticReadiness(
      loadConfig({ NODE_ENV: 'production', FIELD_ENCRYPTION_KEYRING: keyring }),
    );
    const ambiguous = evaluateStaticReadiness(
      loadConfig({
        NODE_ENV: 'production',
        FIELD_ENCRYPTION_KEY: legacyKey,
        FIELD_ENCRYPTION_KEYRING: keyring,
      }),
    );

    expect(legacyOnly.checks.find(({ name }) => name === 'field_encryption')).toEqual({
      name: 'field_encryption',
      ready: false,
      code: 'FIELD_ENCRYPTION_KEYRING_MISSING',
    });
    expect(versioned.checks.find(({ name }) => name === 'field_encryption')).toEqual({
      name: 'field_encryption',
      ready: true,
    });
    expect(ambiguous.checks.find(({ name }) => name === 'field_encryption')).toEqual({
      name: 'field_encryption',
      ready: false,
      code: 'FIELD_ENCRYPTION_CONFIGURATION_AMBIGUOUS',
    });
  });

  it('keeps enabled cloud media providers unready until configuration is complete', () => {
    const report = evaluateStaticReadiness(
      loadConfig({
        NODE_ENV: 'production',
        VOICE_ENABLED: 'true',
        OCR_ENABLED: 'true',
        ASR_PROVIDER: 'aliyun',
        OCR_PROVIDER: 'aliyun',
      }),
    );

    expect(report.checks.filter((check) => !check.ready).map((check) => check.code)).toEqual(
      expect.arrayContaining([
        'ASR_PROVIDER_INCOMPLETE_OR_UNAPPROVED',
        'OCR_PROVIDER_INCOMPLETE_OR_UNAPPROVED',
      ]),
    );
  });

  it('accepts explicitly approved Alibaba Cloud media configuration', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      VOICE_ENABLED: 'true',
      OCR_ENABLED: 'true',
      ASR_PROVIDER: 'aliyun',
      OCR_PROVIDER: 'aliyun',
      ALIBABA_CLOUD_ACCESS_KEY_ID: 'synthetic-access-key',
      ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'synthetic-access-secret',
      ALIYUN_NLS_APP_KEY: 'synthetic-app-key',
      ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA: 'true',
      ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'true',
      ALIYUN_ASR_RETENTION: 'contractual',
      ALIYUN_OCR_RETENTION: 'contractual',
    });
    const providerChecks = evaluateStaticReadiness(config).checks.filter(({ name }) =>
      ['speech_provider', 'ocr_provider'].includes(name),
    );

    expect(providerChecks).toEqual([
      { name: 'speech_provider', ready: true },
      { name: 'ocr_provider', ready: true },
    ]);
  });

  it('rejects arbitrary OCR endpoints instead of allowing credential exfiltration', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        ALIYUN_OCR_ENDPOINT: 'https://attacker.invalid',
      }),
    ).toThrow();
  });
});

function localDurableConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    NODE_ENV: 'development',
    PA_LOCAL_DURABLE: 'true',
    DATABASE_URL: 'postgresql://parenting:parenting-local-only@127.0.0.1:5432/parenting',
    REDIS_URL: 'redis://127.0.0.1:6379',
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 13).toString('base64url'),
    PA_LOCAL_DURABLE_SINK_URL: 'http://127.0.0.1:3213/send',
    PA_LOCAL_DURABLE_SINK_TOKEN: 'local_durable_sink_token_0123456789abcdef',
    ...overrides,
  });
}

function fieldEncryptionKeyring(seed: number): string {
  return JSON.stringify({
    activeKeyId: 'enc-test',
    fingerprintKeyId: 'enc-test',
    paf1DecryptionKeyId: 'enc-test',
    keys: [{ keyId: 'enc-test', masterKey: Buffer.alloc(32, seed).toString('base64url') }],
  });
}
