import { describe, expect, it } from 'vitest';

import {
  assertPersistentSyntheticConfiguration,
  evaluateStaticReadiness,
  loadConfig,
  publicFeatureFlags,
} from './index.js';

describe('runtime config', () => {
  it('keeps high-risk capabilities off by default', () => {
    const config = loadConfig({ NODE_ENV: 'test' });

    expect(config.PA_LOCAL_DEMO).toBe(false);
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
      { PA_SYNTHETIC_QUEUE_NAMESPACE: 'persistent-synthetic' },
      { PA_SYNTHETIC_QUEUE_KEY_PREFIX: 'p13_ffffffffffffffff' },
      { PA_SYNTHETIC_SINK_URL: 'http://localhost:3213/send' },
      { PA_SYNTHETIC_SINK_URL: 'http://127.0.0.1:3213/send?target=elsewhere' },
      { PA_SYNTHETIC_SINK_TOKEN: 'too-short' },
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
        'FIELD_ENCRYPTION_KEY_MISSING',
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
    const flags = publicFeatureFlags(
      loadConfig({ NODE_ENV: 'test', OPENAI_API_KEY: secret, FIELD_ENCRYPTION_KEY: secret }),
    );

    expect(JSON.stringify(flags)).not.toContain(secret);
  });

  it('rejects optional secrets containing only whitespace', () => {
    const optionalSecretNames = [
      'OBJECT_STORAGE_ACCESS_KEY',
      'OBJECT_STORAGE_SECRET_KEY',
      'FIELD_ENCRYPTION_KEY',
      'OPENAI_API_KEY',
      'ALIBABA_CLOUD_ACCESS_KEY_ID',
      'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
      'ALIBABA_CLOUD_SECURITY_TOKEN',
      'ALIYUN_NLS_APP_KEY',
      'PA_SYNTHETIC_SINK_TOKEN',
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
