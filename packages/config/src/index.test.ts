import { describe, expect, it } from 'vitest';

import {
  assertLocalDurableConfiguration,
  assertLocalRealTextAlphaConfiguration,
  assertOpenAISyntheticSmokeConfiguration,
  assertPersistentSyntheticConfiguration,
  evaluateLocalRealTextPilotPreflight,
  evaluateStaticReadiness,
  LOCAL_DURABLE_MAINTENANCE_MODE,
  LOCAL_DURABLE_QUEUE_NAMESPACE,
  LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
  LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE,
  LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
  LOCAL_REAL_TEXT_PILOT_MANIFEST,
  LOCAL_REAL_TEXT_PILOT_PROFILE,
  LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES,
  loadConfig,
  OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID,
  OPENAI_SYNTHETIC_SMOKE_MAX_CALLS,
  OPENAI_SYNTHETIC_SMOKE_MAX_ESTIMATED_COST_MICRO_USD,
  OPENAI_SYNTHETIC_SMOKE_MAX_INPUT_TOKENS,
  OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS,
  OPENAI_SYNTHETIC_SMOKE_MAX_REQUEST_BYTES,
  OPENAI_SYNTHETIC_SMOKE_MODEL,
  OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID,
  OPENAI_SYNTHETIC_SMOKE_PROFILE,
  publicFeatureFlags,
  parseKnowledgeWebReadDeployment,
} from './index.js';

describe('runtime config', () => {
  it('selects the complete PostgreSQL knowledge binding only in the local administrator Web profile', () => {
    const env = {
      GENERATION_PROVIDER: 'local_admin',
      PA_KNOWLEDGE_READ_MODE: 'postgres-test',
      PA_KNOWLEDGE_READ_SOCKET: '/private/tmp/synthetic-sockets/read.sock',
      PA_KNOWLEDGE_READ_CATALOG_ID: '69ec9b85-d094-43a8-8c14-f578e978bd05',
      PA_KNOWLEDGE_READ_REVISION: '0',
    };
    expect(localRealTextAlphaConfig(env)).toMatchObject(env);
    const draftEnv = { ...env, PA_KNOWLEDGE_READ_MODE: 'postgres-draft-test' };
    expect(parseKnowledgeWebReadDeployment(localRealTextAlphaConfig(draftEnv))).toEqual({
      access: 'drafts',
      socketPath: env.PA_KNOWLEDGE_READ_SOCKET,
      catalogId: env.PA_KNOWLEDGE_READ_CATALOG_ID,
      expectedRevision: 0,
    });
    expect(() => localRealTextAlphaConfig({ ...draftEnv, NODE_ENV: 'production' })).toThrow();
    const publishEnv = { ...env, PA_KNOWLEDGE_READ_MODE: 'postgres-publish-test' };
    expect(parseKnowledgeWebReadDeployment(localRealTextAlphaConfig(publishEnv))?.access).toBe(
      'publish',
    );
    expect(() => localRealTextAlphaConfig({ ...publishEnv, NODE_ENV: 'production' })).toThrow();
    expect(() => loadConfig(env)).toThrow();
    for (const override of [
      { PA_KNOWLEDGE_READ_MODE: undefined },
      { PA_KNOWLEDGE_READ_MODE: 'postgres' },
      { PA_KNOWLEDGE_READ_SOCKET: undefined },
      { PA_KNOWLEDGE_READ_SOCKET: '../read.sock' },
      { PA_KNOWLEDGE_READ_CATALOG_ID: 'invalid' },
      { PA_KNOWLEDGE_READ_REVISION: '9007199254740992' },
      { PA_KNOWLEDGE_READ_REVISION: '01' },
      { NODE_ENV: 'production' },
      { GENERATION_PROVIDER: 'openai' },
    ]) {
      expect(() => localRealTextAlphaConfig({ ...env, ...override })).toThrow();
    }
    expect(
      localRealTextAlphaConfig({ ...env, PA_KNOWLEDGE_READ_MODE: 'file' }).PA_KNOWLEDGE_READ_MODE,
    ).toBe('file');
  });

  it('accepts a complete report read binding only for the local Alpha deployment', () => {
    const binding = {
      PA_REPORT_BLOB_READ_ROOT: '/private/tmp/synthetic-reports',
      PA_REPORT_BLOB_BACKEND_ID: 'reports-test',
      PA_REPORT_BLOB_NAMESPACE_ID: '11111111-1111-4111-8111-111111111111',
    };
    expect(localRealTextAlphaConfig(binding)).toMatchObject(binding);
    expect(() => loadConfig(binding)).toThrow();
    for (const override of [
      { PA_REPORT_BLOB_READ_ROOT: undefined },
      { PA_REPORT_BLOB_READ_ROOT: '../reports' },
      { PA_REPORT_BLOB_READ_ROOT: '/tmp/reports/../other' },
      { PA_REPORT_BLOB_BACKEND_ID: '/tmp/unexpected' },
      { PA_REPORT_BLOB_NAMESPACE_ID: '11111111-1111-1111-8111-111111111111' },
    ]) {
      expect(() => localRealTextAlphaConfig({ ...binding, ...override })).toThrow();
    }
  });

  it('requires a complete read binding and a separate canonical Unix socket for report writes', () => {
    const binding = {
      PA_REPORT_BLOB_READ_ROOT: '/private/tmp/synthetic-objects',
      PA_REPORT_BLOB_BACKEND_ID: 'reports-test',
      PA_REPORT_BLOB_NAMESPACE_ID: '11111111-1111-4111-8111-111111111111',
      PA_REPORT_BLOB_WRITE_SOCKET: '/private/tmp/synthetic-service/write.sock',
    };
    expect(localRealTextAlphaConfig(binding)).toMatchObject(binding);
    expect(() =>
      localRealTextAlphaConfig({
        PA_REPORT_BLOB_WRITE_SOCKET: binding.PA_REPORT_BLOB_WRITE_SOCKET,
      }),
    ).toThrow();
    expect(() => loadConfig(binding)).toThrow();
    for (const socket of [
      '',
      'relative.sock',
      '/socket/../write.sock',
      '/',
      'https://unexpected.invalid/write',
      '/tmp/control\n.sock',
      '/' + 'x'.repeat(103),
      binding.PA_REPORT_BLOB_READ_ROOT + '/write.sock',
    ]) {
      expect(() =>
        localRealTextAlphaConfig({ ...binding, PA_REPORT_BLOB_WRITE_SOCKET: socket }),
      ).toThrow();
    }
  });

  it('accepts the configured HTTPS origin only with its own DNS hostname', () => {
    for (const origin of ['https://family.example.test', 'https://family.example.test:8443']) {
      const config = localRealTextAlphaConfig({
        PA_WEB_AUTH_ORIGIN: origin,
        PA_WEB_AUTH_RP_ID: 'family.example.test',
      });
      expect(config.PA_WEB_AUTH_ORIGIN).toBe(origin);
      expect(() => assertLocalRealTextAlphaConfiguration(config)).not.toThrow();
    }
    for (const [origin, rpId] of [
      ['https://family.example.test', undefined],
      [undefined, 'family.example.test'],
      ['https://family.example.test', 'example.test'],
      ['http://family.example.test', 'family.example.test'],
      ['https://example.test/path', 'example.test'],
      ['https://example.test?x', 'example.test'],
      ['https://viewer@example.test', 'example.test'],
      ['https://example.test#x', 'example.test'],
      ['https://127.0.0.1:3444', '127.0.0.1'],
      ['https://localhost:3444', 'localhost'],
      ['https://app.localhost:3444', 'app.localhost'],
      ['https://[::1]', '[::1]'],
      ['https://*.example.test', '*.example.test'],
      ['https://example.test:0', 'example.test'],
      ['https://FAMILY.EXAMPLE.TEST', 'family.example.test'],
      ['https://example.test:443', 'example.test'],
      ['https://example.test/', 'example.test'],
    ]) {
      expect(() =>
        localRealTextAlphaConfig({ PA_WEB_AUTH_ORIGIN: origin, PA_WEB_AUTH_RP_ID: rpId }),
      ).toThrow();
    }
    const deployed = {
      PA_WEB_AUTH_ORIGIN: 'https://family.example.test',
      PA_WEB_AUTH_RP_ID: 'family.example.test',
    };
    expect(() =>
      localRealTextAlphaConfig({ ...deployed, PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true' }),
    ).toThrow();
    expect(() => loadConfig(deployed)).toThrow();
  });
  it('applies explicit Alpha deployment settings before validating runtime credentials and listener', () => {
    const databaseUrl = 'postgresql://new_runtime:synthetic@127.0.0.1:5544/newdb';
    const config = localRealTextAlphaConfig({
      PA_LOCAL_REAL_TEXT_ALPHA: 'true',
      PA_DB_RUNTIME_ROLE: 'new_runtime',
      PA_DATABASE_URL: databaseUrl,
      PA_LISTEN_PORT: '9943',
      PA_PUBLIC_ORIGIN: 'https://family.example.test',
    });
    expect(config.PORT).toBe(9943);
    expect(config.DATABASE_URL).toBe(databaseUrl);
    expect(() => assertLocalRealTextAlphaConfiguration(config)).not.toThrow();
    expect(() =>
      localRealTextAlphaConfig({
        PA_PUBLIC_ORIGIN: 'https://family.example.test',
        PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true',
      }),
    ).toThrow();
  });

  it('keeps high-risk capabilities off by default', () => {
    const config = loadConfig({ NODE_ENV: 'test' });

    expect(config.PA_LOCAL_DEMO).toBe(false);
    expect(config.PA_LOCAL_DURABLE).toBe(false);
    expect(config.PA_LOCAL_REAL_TEXT_PILOT).toBe(false);
    expect(config.PA_LOCAL_REAL_TEXT_ALPHA).toBe(false);
    expect(config.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN).toBe(false);
    expect(config.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED).toBe(false);
    expect(config.PA_OPENAI_SYNTHETIC_SMOKE).toBe(false);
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

  it('publishes only a preflight manifest for the future local real-text pilot', () => {
    expect(LOCAL_REAL_TEXT_PILOT_PROFILE).toBe('local-real-text-pilot-v1');
    expect(LOCAL_REAL_TEXT_PILOT_MANIFEST).toEqual({
      profile: 'local-real-text-pilot-v1',
      currentMode: 'preflight_only',
      runnable: false,
      acceptsFamilyData: false,
      entrypoints: [],
      targetScope: {
        householdLimit: 1,
        members: {
          husband: ['system_admin', 'co_guardian'],
          wife: ['family_steward', 'co_guardian'],
        },
        inputKinds: ['text'],
        interactionSurface: 'local_authenticated_pull',
        runtimeServices: ['pilot-api', 'postgresql'],
        apiTransport: 'loopback_https',
        replyMode: 'local_deterministic_pull',
        queue: false,
        worker: false,
        objectStorage: false,
        networkEgress: false,
        providerDataHandling: 'zero_providers_scope_attestation_required',
        officialChannel: false,
        externalOutbound: false,
        generation: false,
        voice: false,
        asr: false,
        ocr: false,
        webRetrieval: false,
        proactiveMessages: false,
        ordinaryHealthAnswers: false,
      },
    });
    expect(Object.isFrozen(LOCAL_REAL_TEXT_PILOT_MANIFEST)).toBe(true);
    expect(Object.isFrozen(LOCAL_REAL_TEXT_PILOT_MANIFEST.targetScope.members.husband)).toBe(true);
    expect(Object.isFrozen(LOCAL_REAL_TEXT_PILOT_MANIFEST.targetScope.runtimeServices)).toBe(true);
  });

  it('keeps every local real-text pilot gate fixed closed', () => {
    const secret = 'must-not-appear-in-preflight';
    const report = evaluateLocalRealTextPilotPreflight(
      loadConfig({ NODE_ENV: 'development', OPENAI_API_KEY: secret }),
    );

    expect(LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES).toEqual([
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
    ]);
    expect(new Set(LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES).size).toBe(
      LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES.length,
    );

    expect(report).toMatchObject({
      profile: 'local-real-text-pilot-v1',
      ready: false,
      runnable: false,
      acceptsFamilyData: false,
      code: 'LOCAL_REAL_TEXT_PILOT_GATES_INCOMPLETE',
    });
    expect(report.checks[0]).toEqual({
      id: 'activation_flag_disabled',
      ready: true,
      code: 'LOCAL_REAL_TEXT_PILOT_FLAG_DISABLED',
    });
    expect(report.checks.slice(1).map(({ id }) => id)).toEqual([
      ...LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES,
    ]);
    expect(report.checks.slice(1).every(({ ready }) => !ready)).toBe(true);
    expect(JSON.stringify(report)).not.toContain(secret);
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.checks)).toBe(true);
  });

  it('makes application readiness fail when the unreleased pilot flag is set', () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      PA_LOCAL_REAL_TEXT_PILOT: 'true',
    });
    const readiness = evaluateStaticReadiness(config);
    const preflight = evaluateLocalRealTextPilotPreflight(config);

    expect(readiness.ready).toBe(false);
    expect(
      readiness.checks.find(({ name }) => name === 'local_real_text_pilot_unreleased'),
    ).toEqual({
      name: 'local_real_text_pilot_unreleased',
      ready: false,
      code: 'LOCAL_REAL_TEXT_PILOT_NOT_RELEASED',
    });
    expect(preflight.checks[0]).toEqual({
      id: 'activation_flag_disabled',
      ready: false,
      code: 'LOCAL_REAL_TEXT_PILOT_FLAG_MUST_REMAIN_DISABLED',
    });
    expect(preflight.ready).toBe(false);
  });

  it('rejects combining the pilot planning flag with every runnable test profile', () => {
    for (const profile of [
      { PA_LOCAL_DEMO: 'true' },
      { PA_LOCAL_DURABLE: 'true' },
      { PA_LOCAL_REAL_TEXT_ALPHA: 'true' },
      { PA_PERSISTENT_SYNTHETIC: 'true' },
      { PA_OPENAI_SYNTHETIC_SMOKE: 'true' },
    ] as const) {
      expect(() =>
        loadConfig({
          NODE_ENV: 'development',
          PA_LOCAL_REAL_TEXT_PILOT: 'true',
          ...profile,
        }),
      ).toThrow('The local real-text pilot preflight cannot be combined with a runtime profile');
    }
  });

  it.each(['none', 'contractual'] as const)(
    'accepts the explicit local real-text Alpha with %s retention',
    (retention) => {
      const config = localRealTextAlphaConfig({ GENERATION_PROVIDER_RETENTION: retention });

      expect(() => assertLocalRealTextAlphaConfiguration(config)).not.toThrow();
      expect(config).toMatchObject({
        PA_LOCAL_REAL_TEXT_ALPHA: true,
        PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID:
          LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
        PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'eu-west-1',
        PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/tmp/parenting-alpha-secrets',
        PORT: LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.listen.port,
        GENERATION_PROVIDER_RETENTION: retention,
        OPENAI_MODEL: LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
      });
    },
  );

  it('allows quick login only inside an explicitly enabled local real-text Alpha', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true',
      }),
    ).toThrow('Quick login is available only inside the local real-text Alpha profile');

    const config = localRealTextAlphaConfig({ PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true' });

    expect(config.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN).toBe(true);
    expect(() => assertLocalRealTextAlphaConfiguration(config)).not.toThrow();
  });

  it('allows the experimental health-answer switch only inside local real-text Alpha', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: 'true',
      }),
    ).toThrow(
      'Local Alpha health answers are available only inside the local real-text Alpha profile',
    );

    const enabled = localRealTextAlphaConfig({
      PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: 'true',
    });
    expect(enabled.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED).toBe(true);
    expect(() => assertLocalRealTextAlphaConfiguration(enabled)).not.toThrow();
  });

  it('accepts keyless local provider administration for the browser Alpha', () => {
    const config = localRealTextAlphaConfig({
      GENERATION_PROVIDER: 'local_admin',
      GENERATION_PROVIDER_RETENTION: 'unreviewed',
      GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
      OPENAI_API_KEY: undefined,
      OPENAI_MODEL: undefined,
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID: undefined,
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: undefined,
    });

    expect(() => assertLocalRealTextAlphaConfiguration(config)).not.toThrow();
    expect(config).toMatchObject({
      PA_LOCAL_REAL_TEXT_ALPHA: true,
      GENERATION_PROVIDER: 'local_admin',
      GENERATION_PROVIDER_RETENTION: 'unreviewed',
      GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: false,
    });
    expect(config.OPENAI_API_KEY).toBeUndefined();
  });

  it('accepts client OCR by default, explicit local OCR or an explicitly approved Aliyun switch', () => {
    const client = localRealTextAlphaConfig({ OCR_PROVIDER: undefined });
    expect(client.OCR_PROVIDER).toBe('client');
    expect(() => assertLocalRealTextAlphaConfiguration(client)).not.toThrow();
    const local = localRealTextAlphaConfig();
    expect(local).toMatchObject({ OCR_ENABLED: true, OCR_PROVIDER: 'local' });
    expect(() => assertLocalRealTextAlphaConfiguration(local)).not.toThrow();

    const aliyun = localRealTextAlphaConfig({
      OCR_PROVIDER: 'aliyun',
      ALIBABA_CLOUD_ACCESS_KEY_ID: 'local-alpha-ocr-access-key',
      ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'local-alpha-ocr-access-secret',
      ALIYUN_OCR_RETENTION: 'none',
      ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'true',
    });
    expect(() => assertLocalRealTextAlphaConfiguration(aliyun)).not.toThrow();

    expect(() =>
      assertLocalRealTextAlphaConfiguration(
        localRealTextAlphaConfig({ ALIBABA_CLOUD_ACCESS_KEY_ID: 'unexpected-cloud-key' }),
      ),
    ).toThrow('LOCAL_REAL_TEXT_ALPHA_UNSAFE_CONFIGURATION');
  });

  it('rejects legacy provider coordinates leaking into local provider administration', () => {
    const managed = {
      GENERATION_PROVIDER: 'local_admin',
      GENERATION_PROVIDER_RETENTION: 'unreviewed',
      GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
      OPENAI_API_KEY: undefined,
      OPENAI_MODEL: undefined,
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID: undefined,
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: undefined,
    } as const;

    for (const contamination of [
      { OPENAI_API_KEY: 'must-not-be-inherited' },
      { OPENAI_MODEL: LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL },
      { PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'eu-west-1' },
      {
        PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID:
          LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
      },
    ]) {
      expect(() =>
        assertLocalRealTextAlphaConfiguration(
          localRealTextAlphaConfig({ ...managed, ...contamination }),
        ),
      ).toThrow('LOCAL_REAL_TEXT_ALPHA_UNSAFE_CONFIGURATION');
    }
  });

  it('fails closed for a disabled local real-text Alpha', () => {
    expect(() =>
      assertLocalRealTextAlphaConfiguration(loadConfig({ NODE_ENV: 'development' })),
    ).toThrow('LOCAL_REAL_TEXT_ALPHA_DISABLED');
  });

  it.each([
    { name: 'test environment', override: { NODE_ENV: 'test' } },
    { name: 'production environment', override: { NODE_ENV: 'production' } },
    { name: 'local demo profile', override: { PA_LOCAL_DEMO: 'true' } },
    { name: 'local durable profile', override: { PA_LOCAL_DURABLE: 'true' } },
    { name: 'persistent synthetic profile', override: { PA_PERSISTENT_SYNTHETIC: 'true' } },
    { name: 'OpenAI smoke profile', override: { PA_OPENAI_SYNTHETIC_SMOKE: 'true' } },
    { name: 'missing database', override: { DATABASE_URL: undefined } },
    { name: 'wrong listener port', override: { PORT: '3443' } },
    { name: 'missing secret root', override: { PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: undefined } },
    { name: 'relative secret root', override: { PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: 'secrets' } },
    {
      name: 'localhost database alias',
      override: { DATABASE_URL: 'postgresql://alpha:alpha@localhost:5432/parenting' },
    },
    {
      name: 'database host override',
      override: {
        DATABASE_URL: 'postgresql://alpha:alpha@127.0.0.1:5432/parenting?host=evil.example',
      },
    },
    {
      name: 'wrong runtime database role',
      override: { DATABASE_URL: 'postgresql://alpha:alpha@127.0.0.1:5432/parenting' },
    },
    {
      name: 'wrong Alpha database name',
      override: {
        DATABASE_URL: 'postgresql://parenting_alpha_runtime_v1:alpha@127.0.0.1:5432/not_parenting',
      },
    },
    { name: 'non-silent logs', override: { LOG_LEVEL: 'info' } },
    { name: 'mock generation', override: { GENERATION_PROVIDER: 'mock' } },
    {
      name: 'unapproved family data',
      override: { GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false' },
    },
    { name: 'unreviewed retention', override: { GENERATION_PROVIDER_RETENTION: 'unreviewed' } },
    { name: 'missing OpenAI key', override: { OPENAI_API_KEY: undefined } },
    { name: 'unpinned OpenAI model', override: { OPENAI_MODEL: 'gpt-5.4-mini' } },
    {
      name: 'missing reviewed approval',
      override: { PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID: undefined },
    },
    {
      name: 'wrong reviewed approval',
      override: { PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID: 'unreviewed-alpha' },
    },
    {
      name: 'missing provider region',
      override: { PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: undefined },
    },
    {
      name: 'default provider region',
      override: { PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'openai-default' },
    },
    {
      name: 'global provider region',
      override: { PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'global' },
    },
    {
      name: 'unknown provider region',
      override: { PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'unknown' },
    },
    { name: 'health answers', override: { HEALTH_ANSWERS_ENABLED: 'true' } },
    { name: 'proactive messages', override: { PROACTIVE_MESSAGES_ENABLED: 'true' } },
    { name: 'voice', override: { VOICE_ENABLED: 'true' } },
    { name: 'OCR disabled', override: { OCR_ENABLED: 'false' } },
    { name: 'web retrieval', override: { WEB_RETRIEVAL_ENABLED: 'true' } },
    { name: 'WeChat outbound', override: { WECHAT_OUTBOUND_ENABLED: 'true' } },
    { name: 'official WeChat adapter', override: { WECHAT_ADAPTER: 'official' } },
    { name: 'verified WeChat state', override: { WECHAT_PRODUCTION_VERIFIED: 'true' } },
    { name: 'Aliyun ASR selection', override: { ASR_PROVIDER: 'aliyun' } },
    { name: 'mock OCR selection', override: { OCR_PROVIDER: 'mock' } },
    { name: 'unconfigured Aliyun OCR selection', override: { OCR_PROVIDER: 'aliyun' } },
  ] as const)('rejects Alpha contamination: $name', ({ override }) => {
    expect(() => assertLocalRealTextAlphaConfiguration(localRealTextAlphaConfig(override))).toThrow(
      'LOCAL_REAL_TEXT_ALPHA_UNSAFE_CONFIGURATION',
    );
  });

  it('does not add local Alpha authority to default production readiness', () => {
    const report = evaluateStaticReadiness(loadConfig({ NODE_ENV: 'production' }));

    expect(report.ready).toBe(false);
    expect(report.checks.map(({ name }) => name)).not.toContain('local_real_text_alpha');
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
      { PA_LOCAL_REAL_TEXT_ALPHA: 'true' },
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

  it('accepts only the explicit one-call OpenAI synthetic smoke profile', () => {
    const config = openAISyntheticSmokeConfig();

    expect(() => assertOpenAISyntheticSmokeConfiguration(config)).not.toThrow();
    expect({
      profile: OPENAI_SYNTHETIC_SMOKE_PROFILE,
      approvalId: OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID,
      model: OPENAI_SYNTHETIC_SMOKE_MODEL,
      projectControlAttestationId: OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID,
      maxCalls: OPENAI_SYNTHETIC_SMOKE_MAX_CALLS,
      maxInputTokens: OPENAI_SYNTHETIC_SMOKE_MAX_INPUT_TOKENS,
      maxOutputTokens: OPENAI_SYNTHETIC_SMOKE_MAX_OUTPUT_TOKENS,
      maxRequestBytes: OPENAI_SYNTHETIC_SMOKE_MAX_REQUEST_BYTES,
      maxEstimatedCostMicroUsd: OPENAI_SYNTHETIC_SMOKE_MAX_ESTIMATED_COST_MICRO_USD,
    }).toEqual({
      profile: 'openai-synthetic-smoke-v1',
      approvalId: 'openai-synthetic-smoke-v1',
      model: 'gpt-5.4-mini-2026-03-17',
      projectControlAttestationId: 'openai-project-smoke-limits-v1',
      maxCalls: 1,
      maxInputTokens: 10_000,
      maxOutputTokens: 256,
      maxRequestBytes: 9_000,
      maxEstimatedCostMicroUsd: 10_000,
    });
  });

  it('fails closed for disabled or contaminated OpenAI smoke configurations', () => {
    expect(() => assertOpenAISyntheticSmokeConfiguration(loadConfig({ NODE_ENV: 'test' }))).toThrow(
      'OPENAI_SYNTHETIC_SMOKE_DISABLED',
    );

    for (const unsafe of [
      { NODE_ENV: 'development' },
      { NODE_ENV: 'production' },
      { PA_LOCAL_DEMO: 'true' },
      { PA_LOCAL_DURABLE: 'true' },
      { PA_LOCAL_REAL_TEXT_ALPHA: 'true' },
      { PA_PERSISTENT_SYNTHETIC: 'true' },
      { PA_OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID: 'wrong-approval' },
      { PA_OPENAI_SYNTHETIC_SMOKE_KILL_SWITCH: 'off' },
      { PA_OPENAI_SYNTHETIC_SMOKE_KILL_EPOCH: '0' },
      {
        PA_OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID: 'unreviewed-project',
      },
      { LOG_LEVEL: 'info' },
      { WECHAT_ADAPTER: 'official' },
      { WECHAT_PRODUCTION_VERIFIED: 'true' },
      { WECHAT_OUTBOUND_ENABLED: 'true' },
      { GENERATION_PROVIDER: 'mock' },
      { GENERATION_PROVIDER_RETENTION: 'contractual' },
      { GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true' },
      { OPENAI_API_KEY: undefined },
      { OPENAI_MODEL: 'gpt-5.4-mini' },
      { DATABASE_URL: 'postgresql://127.0.0.1:5432/synthetic' },
      { REDIS_URL: 'redis://127.0.0.1:6379' },
      { OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9000' },
      { FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 17).toString('base64url') },
      { ASR_PROVIDER: 'aliyun' },
      { OCR_PROVIDER: 'aliyun' },
    ] as const) {
      expect(() =>
        assertOpenAISyntheticSmokeConfiguration(openAISyntheticSmokeConfig(unsafe)),
      ).toThrow('OPENAI_SYNTHETIC_SMOKE_UNSAFE_CONFIGURATION');
    }
  });

  it('fails production readiness whenever the OpenAI smoke gate is enabled', () => {
    const report = evaluateStaticReadiness(
      loadConfig({ NODE_ENV: 'production', PA_OPENAI_SYNTHETIC_SMOKE: 'true' }),
    );

    expect(report.checks.find(({ name }) => name === 'openai_synthetic_smoke_disabled')).toEqual({
      name: 'openai_synthetic_smoke_disabled',
      ready: false,
      code: 'OPENAI_SYNTHETIC_SMOKE_FORBIDDEN_IN_PRODUCTION',
    });
    expect(publicFeatureFlags(openAISyntheticSmokeConfig())).not.toHaveProperty(
      'openaiSyntheticSmoke',
    );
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
      { PA_LOCAL_REAL_TEXT_ALPHA: 'true' },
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

  it('never treats the synthetic-only OpenAI adapter as production-ready', () => {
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
      false,
    );
  });

  it('keeps default application readiness closed despite the separate OpenAI smoke profile', () => {
    const report = evaluateStaticReadiness(
      loadConfig({
        NODE_ENV: 'development',
        GENERATION_PROVIDER: 'openai',
        OPENAI_API_KEY: 'synthetic-key',
        OPENAI_MODEL: 'gpt-5.4-mini-2026-03-17',
      }),
    );

    expect(report.checks.find(({ name }) => name === 'generation_provider')).toEqual({
      name: 'generation_provider',
      ready: false,
      code: 'GENERATION_PROVIDER_INCOMPLETE',
    });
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

function localRealTextAlphaConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    NODE_ENV: 'development',
    PORT: String(LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.listen.port),
    PA_LOCAL_REAL_TEXT_ALPHA: 'true',
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/tmp/parenting-alpha-secrets',
    PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID:
      LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
    PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'eu-west-1',
    DATABASE_URL: 'postgresql://parenting_alpha_runtime_v1:alpha@127.0.0.1:5432/parenting_alpha_v1',
    LOG_LEVEL: 'silent',
    GENERATION_PROVIDER: 'openai',
    GENERATION_PROVIDER_RETENTION: 'contractual',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true',
    OPENAI_API_KEY: 'local-real-text-alpha-openai-key',
    OPENAI_MODEL: LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
    OCR_ENABLED: 'true',
    OCR_PROVIDER: 'local',
    ...overrides,
  });
}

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

function openAISyntheticSmokeConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    PA_OPENAI_SYNTHETIC_SMOKE: 'true',
    PA_OPENAI_SYNTHETIC_SMOKE_APPROVAL_ID: 'openai-synthetic-smoke-v1',
    PA_OPENAI_SYNTHETIC_SMOKE_KILL_SWITCH: 'armed',
    PA_OPENAI_SYNTHETIC_SMOKE_KILL_EPOCH: '1',
    PA_OPENAI_SYNTHETIC_SMOKE_PROJECT_CONTROL_ATTESTATION_ID: 'openai-project-smoke-limits-v1',
    LOG_LEVEL: 'silent',
    GENERATION_PROVIDER: 'openai',
    GENERATION_PROVIDER_RETENTION: 'unreviewed',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
    OPENAI_API_KEY: 'synthetic-openai-smoke-key',
    OPENAI_MODEL: 'gpt-5.4-mini-2026-03-17',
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
