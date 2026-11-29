import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReportSourceBlobReader } from '@parenting-assistant/db/blob-store';
import type { RawDocumentProvider } from '@parenting-assistant/providers';
import { syntheticDoclingReport } from './test-support/report-review-docling.js';
import type { WebRateLimitCounter } from './http/shared-rate-limit.js';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  loadConfig,
  LOCAL_REAL_TEXT_ALPHA_PRINCIPALS,
  type LocalRealTextPilotSecretFiles,
  type RuntimeConfig,
} from '@parenting-assistant/config';

const compositionMocks = vi.hoisted(() => {
  type Disposable = { dispose: ReturnType<typeof vi.fn> };

  const activeSecrets = new WeakSet<object>();
  const appCloses: ReturnType<typeof vi.fn>[] = [];
  const conversations: TestConversation[] = [];
  const databases: TestRuntimeDatabase[] = [];
  const hosts: TestHost[] = [];
  const providerAdmins: TestProviderAdmin[] = [];
  const vaults: TestVault[] = [];
  const catalogs: TestCatalog[] = [];
  const ocrProvider = Object.freeze({
    provider: 'test-local-ocr',
    capabilities: Object.freeze({ execution: 'local' as const }),
  });
  let conversationFailure: Error | undefined;

  class TestFieldProtector {
    readonly keyedFingerprint = vi.fn(async () => 'c'.repeat(64));
    readonly dispose = vi.fn();

    static isRuntimeInstance(value: unknown): boolean {
      return value instanceof TestFieldProtector;
    }
  }

  class TestRuntimeDatabase {
    readonly consumeWebRateLimit = vi.fn(async () => ({ current: 2, ttl: 56_000 }));
    readonly dispose: ReturnType<typeof vi.fn<() => Promise<void>>>;
    readonly turns = Object.freeze({
      findExact: vi.fn(),
      hasActiveAuthority: vi.fn(),
      listRecent: vi.fn(),
      storeResolved: vi.fn(),
    });
    readonly childProfiles = Object.freeze({
      getConfirmed: vi.fn(async () => undefined),
      getState: vi.fn(async () => Object.freeze({ version: 0 })),
      saveDraft: vi.fn(),
      confirmDraft: vi.fn(),
    });
    readonly asq3Reports = Object.freeze({
      getConfirmedExact: vi.fn(async () => undefined),
    });
    readonly healthExams = Object.freeze({
      getLatestConfirmed: vi.fn(async () => undefined),
    });
    readonly toys = Object.freeze({ readAssistantContext: vi.fn() });
    readonly books = Object.freeze({ readAssistantContext: vi.fn() });
    readonly childGrowthJournals = Object.freeze({
      readAssistantContext: vi.fn(),
      getActiveExact: vi.fn(),
    });

    constructor(readonly protector: TestFieldProtector) {
      this.dispose = vi.fn(async () => {
        this.protector.dispose();
      });
      databases.push(this);
    }

    static isRuntimeInstance(value: unknown): boolean {
      return value instanceof TestRuntimeDatabase;
    }
  }

  class TestProofCodec implements Disposable {
    readonly dispose = vi.fn();

    static isRuntimeInstance(value: unknown): boolean {
      return value instanceof TestProofCodec;
    }
  }

  class TestProofConsumer implements Disposable {
    readonly dispose: ReturnType<typeof vi.fn>;

    constructor(readonly input: { codec: TestProofCodec; runtimeDatabase: TestRuntimeDatabase }) {
      this.dispose = vi.fn(() => {
        this.input.codec.dispose();
      });
    }

    static isRuntimeInstance(value: unknown): boolean {
      return value instanceof TestProofConsumer;
    }
  }

  class TestSessionCodec implements Disposable {
    readonly dispose = vi.fn();

    static isRuntimeInstance(value: unknown): boolean {
      return value instanceof TestSessionCodec;
    }
  }

  class TestRequestIdDeriver implements Disposable {
    readonly dispose = vi.fn();

    static isRuntimeInstance(value: unknown): boolean {
      return value instanceof TestRequestIdDeriver;
    }
  }

  class TestHost {
    readonly dispose = vi.fn(async () => undefined);

    constructor() {
      hosts.push(this);
    }
  }

  class TestVault {
    readonly dispose = vi.fn();

    constructor() {
      vaults.push(this);
    }
  }

  class TestCatalog {
    readonly dispose = vi.fn();

    constructor() {
      catalogs.push(this);
    }
  }

  class TestProviderAdmin {
    readonly close: ReturnType<typeof vi.fn<() => Promise<void>>>;
    #closed = false;

    constructor(
      readonly vault: TestVault,
      readonly catalog?: TestCatalog,
      readonly reader?: unknown,
      readonly baseOcrExecution?: 'local' | 'cloud' | null,
    ) {
      this.close = vi.fn(async () => {
        if (this.#closed) return;
        this.#closed = true;
        this.vault.dispose();
        this.catalog?.dispose();
      });
      providerAdmins.push(this);
    }

    static isRuntimeInstance(value: unknown): boolean {
      return value instanceof TestProviderAdmin;
    }
  }

  class TestConversation {
    constructor(
      readonly options: {
        turns: unknown;
        childProfiles: unknown;
        asq3Reports: unknown;
        healthExams: unknown;
        toys: unknown;
        books: unknown;
        growthJournals: unknown;
        generationProvider: TestProviderAdmin;
        healthAnswersEnabled: boolean;
        includeRecentProviderContext: boolean;
      },
    ) {
      if (conversationFailure !== undefined) throw conversationFailure;
      conversations.push(this);
    }
  }

  const createDatabase = vi.fn(
    async (input: {
      fieldProtector: TestFieldProtector;
      reportSourceBlobReader?: ReportSourceBlobReader;
      reportSourceObjectWriter?: unknown;
    }) => Promise.resolve(new TestRuntimeDatabase(input.fieldProtector)),
  );
  const connectWriter = vi.fn(async () => Object.freeze({ stage: vi.fn() }));
  const createHost = vi.fn(() => new TestHost());
  const createLegacyConversation = vi.fn();
  const openVault = vi.fn(async () => Promise.resolve(new TestVault()));
  const createReader = vi.fn(() => ({ snapshot: vi.fn() }));
  const openCatalog = vi.fn(async () => Promise.resolve(new TestCatalog()));
  const buildApp = vi.fn(
    async (
      host: TestHost,
      input: { runtimeDatabase: TestRuntimeDatabase; webRateLimitCounter?: WebRateLimitCounter },
      _conversation: TestConversation,
      providerAdmin?: TestProviderAdmin,
      _quickLoginEnabled?: boolean,
      _ocrProvider?: unknown,
      _localOcrFallbackProvider?: unknown,
      _rawDocumentProvider?: RawDocumentProvider,
    ) => {
      void _rawDocumentProvider;
      let closed = false;
      const close = vi.fn(async () => {
        if (closed) return;
        closed = true;
        await providerAdmin?.close();
        await host.dispose();
        await input.runtimeDatabase.dispose();
      });
      appCloses.push(close);
      return { close } as unknown as FastifyInstance;
    },
  );

  return {
    TestConversation,
    TestFieldProtector,
    TestProofCodec,
    TestProofConsumer,
    TestProviderAdmin,
    TestRequestIdDeriver,
    TestRuntimeDatabase,
    TestSessionCodec,
    activeSecrets,
    appCloses,
    buildApp,
    catalogs,
    conversations,
    createDatabase,
    connectWriter,
    createHost,
    createLegacyConversation,
    databases,
    hosts,
    openVault,
    openCatalog,
    createReader,
    ocrProvider,
    providerAdmins,
    setConversationFailure(error?: Error) {
      conversationFailure = error;
    },
    vaults,
  };
});

vi.mock('@parenting-assistant/db/report-object-socket', () => ({
  UnixReportObjectWriter: { connect: compositionMocks.connectWriter },
}));

vi.mock('@parenting-assistant/config', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    isLocalRealTextPilotSecretFiles: (value: unknown) =>
      typeof value === 'object' && value !== null && compositionMocks.activeSecrets.has(value),
  };
});

vi.mock('@parenting-assistant/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLocalPilotRuntimeDatabaseBundle: compositionMocks.createDatabase,
    LocalPilotRuntimeDatabaseBundle: compositionMocks.TestRuntimeDatabase,
    NodeAes256GcmKeyringFieldProtector: compositionMocks.TestFieldProtector,
  };
});

vi.mock('@parenting-assistant/local-alpha-core', () => ({
  createOpenAIAlphaConversationFromConfig: compositionMocks.createLegacyConversation,
  LocalRealTextAlphaConversation: compositionMocks.TestConversation,
}));

vi.mock('./login-proof.js', () => ({
  DbBackedLocalPilotProofConsumer: compositionMocks.TestProofConsumer,
  HmacLocalPilotLoginProofCodec: compositionMocks.TestProofCodec,
}));

vi.mock('./local-provider-admin.js', () => ({
  LocalAlphaProviderAdmin: compositionMocks.TestProviderAdmin,
}));

vi.mock('./local-provider-vault.js', () => ({
  openLocalAlphaProviderVault: compositionMocks.openVault,
}));

vi.mock('./knowledge-web-read-socket.js', () => ({
  createUnixKnowledgeWebReader: compositionMocks.createReader,
}));

vi.mock('./local-knowledge-source-catalog.js', () => ({
  openLocalAlphaKnowledgeSourceCatalog: compositionMocks.openCatalog,
}));

vi.mock('./local-ocr-provider.js', () => ({
  createLocalRealTextAlphaOcrProvider: vi.fn((config: RuntimeConfig) =>
    config.OCR_PROVIDER === 'client' ? undefined : compositionMocks.ocrProvider,
  ),
}));

vi.mock('./real-text-alpha-app.js', () => ({
  buildLocalPilotRealTextAlphaHttpsApp: compositionMocks.buildApp,
}));

vi.mock('./request-id-deriver.js', () => ({
  HmacLocalPilotRequestIdDeriver: compositionMocks.TestRequestIdDeriver,
}));

vi.mock('./session-codec.js', () => ({
  HmacLocalPilotSessionCodec: compositionMocks.TestSessionCodec,
}));

vi.mock('./synthetic-https-host.js', () => ({
  createExactLocalPilotHttpsHost: compositionMocks.createHost,
}));

import {
  buildExactLocalPilotRealTextAlphaHttpsApp,
  LocalPilotRealTextAlphaHttpsCompositionError,
} from './real-text-alpha-https-composition.js';

describe('exact local real-text Alpha HTTPS composition', () => {
  beforeEach(() => {
    compositionMocks.appCloses.length = 0;
    compositionMocks.conversations.length = 0;
    compositionMocks.databases.length = 0;
    compositionMocks.hosts.length = 0;
    compositionMocks.providerAdmins.length = 0;
    compositionMocks.vaults.length = 0;
    compositionMocks.catalogs.length = 0;
    compositionMocks.setConversationFailure();
    compositionMocks.buildApp.mockClear();
    compositionMocks.createDatabase.mockClear();
    compositionMocks.connectWriter.mockClear();
    compositionMocks.createHost.mockClear();
    compositionMocks.createLegacyConversation.mockReset();
    compositionMocks.openVault.mockClear();
    compositionMocks.openCatalog.mockClear();
    compositionMocks.createReader.mockClear();
  });

  it('uses only the bound reader for the PostgreSQL test profile and reopens files on switchback', async () => {
    const base = managedConfig();
    const env = {
      PA_KNOWLEDGE_READ_SOCKET: '/private/tmp/synthetic-sockets/read.sock',
      PA_KNOWLEDGE_READ_CATALOG_ID: '69ec9b85-d094-43a8-8c14-f578e978bd05',
      PA_KNOWLEDGE_READ_REVISION: '0',
    };
    const app = await buildExactLocalPilotRealTextAlphaHttpsApp({
      config: { ...base, ...env, PA_KNOWLEDGE_READ_MODE: 'postgres-test' },
      secrets: fakeSecrets(base.DATABASE_URL),
    });
    expect(compositionMocks.openCatalog).not.toHaveBeenCalled();
    expect(compositionMocks.createReader).toHaveBeenCalledWith({
      socketPath: env.PA_KNOWLEDGE_READ_SOCKET,
      catalogId: env.PA_KNOWLEDGE_READ_CATALOG_ID,
      expectedRevision: 0,
    });
    expect(compositionMocks.providerAdmins[0]?.reader).toBe(
      compositionMocks.createReader.mock.results[0]?.value,
    );
    await app.close();
    const file = await buildExactLocalPilotRealTextAlphaHttpsApp({
      config: { ...base, ...env, PA_KNOWLEDGE_READ_MODE: 'file' },
      secrets: fakeSecrets(base.DATABASE_URL),
    });
    expect(compositionMocks.openCatalog).toHaveBeenCalledTimes(1);
    expect(compositionMocks.createReader).toHaveBeenCalledTimes(1);
    await file.close();
  });

  it('sends Web report and knowledge PDF parsing to the configured Docling listener', async () => {
    const requests: string[] = [];
    const body = await syntheticDoclingReport(['ASQ-3 20月龄信息汇总', '沟通 50 高于界值']).text();
    await using docling = createServer((request, response) => {
      requests.push(request.method + ' ' + request.url);
      request.resume();
      response.writeHead(200, { 'content-type': 'application/json' }).end(body);
    });
    docling.listen(0, '127.0.0.1');
    await once(docling, 'listening');
    const address = docling.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
    const config = managedConfig({ PA_DOCLING_ORIGIN: 'http://127.0.0.1:' + address.port });
    const app = await buildExactLocalPilotRealTextAlphaHttpsApp({
      config,
      secrets: fakeSecrets(config.DATABASE_URL),
    });
    try {
      const provider = compositionMocks.buildApp.mock.calls[0]?.[7];
      expect(provider).toBeDefined();
      const parsed = await provider?.parse({
        source: {
          kind: 'inline_pdf',
          mimeType: 'application/pdf',
          bytes: new TextEncoder().encode('%PDF-1.7\nsynthetic\n%%EOF'),
        },
        correlationId: 'web-docling-test',
        classification: 'family_sensitive',
        signal: new AbortController().signal,
        timeoutMs: 2_000,
      });
      expect(parsed?.document.elements).toHaveLength(2);
      expect(requests).toEqual(['POST /v1/convert/file']);
    } finally {
      await app.close();
    }
  });

  it('passes the configured browser origin to the HTTPS kernel and keeps its physical listener separate', async () => {
    const config = {
      ...managedConfig(),
      PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: false,
      PA_WEB_AUTH_ORIGIN: 'https://family.example.test:8443',
      PA_WEB_AUTH_RP_ID: 'family.example.test',
    };
    const app = await buildExactLocalPilotRealTextAlphaHttpsApp({
      config,
      secrets: fakeSecrets(config.DATABASE_URL),
    });
    const call = compositionMocks.buildApp.mock.calls[0];
    expect(call?.[1]).toMatchObject({
      audience: 'https://127.0.0.1:3444',
      webAuthDeployment: { origin: config.PA_WEB_AUTH_ORIGIN, rpId: config.PA_WEB_AUTH_RP_ID },
    });
    expect(call?.[1].webRateLimitCounter).toBeUndefined();
    expect(call?.[4]).toBe(false);
    await app.close();
  });

  it('carries the second installation into the TLS host, database and authentication kernels', async () => {
    const databaseUrl = 'postgresql://pa_test_runtime:fixture@127.0.0.1:6432/pa_second';
    const config = managedConfig({
      PA_LISTEN_PORT: '7344',
      PA_PUBLIC_ORIGIN: 'https://members.example.test',
      PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'false',
      PA_DATABASE_URL: databaseUrl,
      PA_DB_SCHEMA: 'pa_second_schema',
      PA_DB_HOST: '127.0.0.1',
      PA_DB_PORT: '6432',
      PA_DB_NAME: 'pa_second',
      PA_DB_RUNTIME_ROLE: 'pa_test_runtime',
      PA_DB_ISSUER_ROLE: 'pa_test_issuer',
      PA_DB_MAINTENANCE_ROLE: 'pa_test_maintenance',
      PA_TRUSTED_PROXIES: '127.0.0.1',
      PA_WEB_RATE_LIMIT_STORE: 'postgres',
      PA_LOG_LEVEL: 'warn',
    });
    const secrets = fakeSecrets(managedConfig().DATABASE_URL);
    const app = await buildExactLocalPilotRealTextAlphaHttpsApp({ config, secrets });
    try {
      expect(compositionMocks.createHost).toHaveBeenCalledWith(
        secrets,
        expect.objectContaining({
          listen: { host: '127.0.0.1', port: 7344 },
          trustedProxies: ['127.0.0.1'],
          logLevel: 'warn',
        }),
      );
      expect(compositionMocks.createDatabase).toHaveBeenCalledWith(
        expect.objectContaining({
          coordinates: {
            schemaName: 'pa_second_schema',
            runtimeRole: 'pa_test_runtime',
            issuerRole: 'pa_test_issuer',
            maintenanceRole: 'pa_test_maintenance',
          },
          databaseUrl,
          deployment: { host: '127.0.0.1', port: 6432, databaseName: 'pa_second' },
        }),
      );
      expect(compositionMocks.buildApp.mock.calls[0]?.[1]).toMatchObject({
        audience: 'https://127.0.0.1:7344',
        webAuthDeployment: { origin: 'https://members.example.test', rpId: 'members.example.test' },
      });
      const input = compositionMocks.buildApp.mock.calls[0]?.[1];
      expect(await input?.webRateLimitCounter?.consume('ip:192.0.2.1', 60_000)).toEqual({
        current: 2,
        ttl: 56_000,
      });
      expect(input?.runtimeDatabase.protector.keyedFingerprint).toHaveBeenCalledWith(
        JSON.stringify(['https://members.example.test', 'ip:192.0.2.1']),
        'web-rate-limit:v1',
      );
      expect(input?.runtimeDatabase.consumeWebRateLimit).toHaveBeenCalledWith(
        'c'.repeat(64),
        60_000,
      );
    } finally {
      await app.close();
    }
  });

  it('opens configured report storage for the Alpha household and rejects a missing directory', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pa-test-report-read-')));
    try {
      const config = {
        ...managedConfig(),
        PA_REPORT_BLOB_READ_ROOT: root,
        PA_REPORT_BLOB_BACKEND_ID: 'reports-test',
        PA_REPORT_BLOB_NAMESPACE_ID: '11111111-1111-4111-8111-111111111111',
      };
      const app = await buildExactLocalPilotRealTextAlphaHttpsApp({
        config,
        secrets: fakeSecrets(config.DATABASE_URL),
      });
      const reader = compositionMocks.createDatabase.mock.calls[0]?.[0].reportSourceBlobReader;
      expect(reader).toBeInstanceOf(ReportSourceBlobReader);
      const missing = {
        backendId: config.PA_REPORT_BLOB_BACKEND_ID,
        namespaceId: config.PA_REPORT_BLOB_NAMESPACE_ID,
        key: '22222222-2222-4222-8222-222222222222',
        format: 'PASQ1' as const,
        version: '33333333-3333-4333-8333-333333333333',
        sha256: '0'.repeat(64),
        byteLength: 64,
      };
      await expect(
        reader?.read(LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId, missing),
      ).rejects.toMatchObject({ code: 'not_found' });
      await expect(
        reader?.read('00000000-0000-7000-8000-000000000099', missing),
      ).rejects.toMatchObject({ code: 'unavailable' });
      await app.close();

      const secrets = fakeSecrets(config.DATABASE_URL);
      await expect(
        buildExactLocalPilotRealTextAlphaHttpsApp({
          config: { ...config, PA_REPORT_BLOB_READ_ROOT: join(root, 'missing') },
          secrets,
        }),
      ).rejects.toEqual(new LocalPilotRealTextAlphaHttpsCompositionError());
      expect(secrets.dispose).toHaveBeenCalledOnce();
      expect(compositionMocks.createDatabase).toHaveBeenCalledOnce();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('connects an explicitly configured writer to the same store and database as the Web repositories', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pa-report-write-')));
    try {
      const config = {
        ...managedConfig(),
        PA_REPORT_BLOB_READ_ROOT: root,
        PA_REPORT_BLOB_BACKEND_ID: 'reports-test',
        PA_REPORT_BLOB_NAMESPACE_ID: '11111111-1111-4111-8111-111111111111',
        PA_REPORT_BLOB_WRITE_SOCKET: '/private/tmp/test-writer/stage.sock',
      };
      const app = await buildExactLocalPilotRealTextAlphaHttpsApp({
        config,
        secrets: fakeSecrets(config.DATABASE_URL),
      });
      const bundle = compositionMocks.createDatabase.mock.calls[0]?.[0];
      expect(compositionMocks.connectWriter).toHaveBeenCalledExactlyOnceWith({
        socketPath: config.PA_REPORT_BLOB_WRITE_SOCKET,
        root,
        householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
        backendId: config.PA_REPORT_BLOB_BACKEND_ID,
        namespaceId: config.PA_REPORT_BLOB_NAMESPACE_ID,
        fieldProtector: bundle?.fieldProtector,
        databaseHost: '127.0.0.1',
        databasePort: 5432,
        databaseName: 'parenting_alpha_v1',
        schemaName: 'local_real_text_alpha_v1',
      });
      expect(bundle?.reportSourceObjectWriter).toBe(
        await compositionMocks.connectWriter.mock.results[0]?.value,
      );
      expect(bundle?.reportSourceBlobReader).toBeInstanceOf(ReportSourceBlobReader);
      await app.close();
      compositionMocks.connectWriter.mockRejectedValueOnce(new Error('test-only binding mismatch'));
      await expect(
        buildExactLocalPilotRealTextAlphaHttpsApp({
          config,
          secrets: fakeSecrets(config.DATABASE_URL),
        }),
      ).rejects.toEqual(new LocalPilotRealTextAlphaHttpsCompositionError());
      expect(compositionMocks.createDatabase).toHaveBeenCalledOnce();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('starts the HTTPS application without a server OCR adapter or implicit fallback in client mode', async () => {
    const config = managedConfig({ OCR_PROVIDER: undefined });
    expect(config.OCR_PROVIDER).toBe('client');
    const app = await buildExactLocalPilotRealTextAlphaHttpsApp({
      config,
      secrets: fakeSecrets(config.DATABASE_URL),
    });
    const admin = compositionMocks.providerAdmins[0];
    expect(admin?.baseOcrExecution).toBeNull();
    expect(compositionMocks.buildApp).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      admin,
      true,
      undefined,
      undefined,
      expect.objectContaining({ provider: 'docling-serve' }),
      true,
    );
    await app.close();
  });

  it('builds the keyless managed conversation from the derived vault and transfers ownership', async () => {
    const config = managedConfig();
    const secrets = fakeSecrets(config.DATABASE_URL);

    const app = await buildExactLocalPilotRealTextAlphaHttpsApp({ config, secrets });

    expect(compositionMocks.createDatabase.mock.calls[0]?.[0]).not.toHaveProperty(
      'reportSourceBlobReader',
    );
    expect(compositionMocks.connectWriter).not.toHaveBeenCalled();
    expect(compositionMocks.createDatabase.mock.calls[0]?.[0]).not.toHaveProperty(
      'reportSourceObjectWriter',
    );
    expect(compositionMocks.createLegacyConversation).not.toHaveBeenCalled();
    expect(compositionMocks.openVault).toHaveBeenCalledTimes(1);
    expect(compositionMocks.openVault).toHaveBeenCalledWith(
      {
        root: '/private/tmp/parenting-alpha-secrets-provider-vault',
      },
      false,
    );
    expect(compositionMocks.openCatalog).toHaveBeenCalledWith(
      {
        root: '/private/tmp/parenting-alpha-secrets-knowledge-catalog',
      },
      false,
    );
    expect(compositionMocks.providerAdmins).toHaveLength(1);
    expect(compositionMocks.conversations).toHaveLength(1);

    const providerAdmin = compositionMocks.providerAdmins[0];
    const conversation = compositionMocks.conversations[0];
    const database = compositionMocks.databases[0];
    const host = compositionMocks.hosts[0];
    const vault = compositionMocks.vaults[0];
    const catalog = compositionMocks.catalogs[0];
    expect(providerAdmin).toBeDefined();
    expect(conversation?.options).toEqual({
      turns: database?.turns,
      childProfiles: database?.childProfiles,
      asq3Reports: database?.asq3Reports,
      healthExams: database?.healthExams,
      toys: database?.toys,
      books: database?.books,
      growthJournals: database?.childGrowthJournals,
      generationProvider: providerAdmin,
      knowledgeProvider: providerAdmin,
      healthAnswersEnabled: true,
      includeRecentProviderContext: false,
    });
    expect(compositionMocks.buildApp).toHaveBeenCalledWith(
      host,
      expect.objectContaining({ runtimeDatabase: database }),
      conversation,
      providerAdmin,
      true,
      compositionMocks.ocrProvider,
      compositionMocks.ocrProvider,
      expect.objectContaining({
        provider: 'docling-serve',
        endpoint: 'http://127.0.0.1:5002/v1/convert/file',
      }),
      true,
    );
    expect(secrets.dispose).toHaveBeenCalledTimes(1);
    expect(providerAdmin?.close).not.toHaveBeenCalled();
    expect(vault?.dispose).not.toHaveBeenCalled();
    expect(catalog?.dispose).not.toHaveBeenCalled();

    await Promise.all([app.close(), app.close()]);

    expect(providerAdmin?.close).toHaveBeenCalledTimes(1);
    expect(vault?.dispose).toHaveBeenCalledTimes(1);
    expect(catalog?.dispose).toHaveBeenCalledTimes(1);
    expect(host?.dispose).toHaveBeenCalledTimes(1);
    expect(database?.dispose).toHaveBeenCalledTimes(1);
  });

  it('closes the managed admin and vault when application composition fails', async () => {
    const config = managedConfig();
    const secrets = fakeSecrets(config.DATABASE_URL);
    compositionMocks.buildApp.mockRejectedValueOnce(new Error('injected app failure'));

    await expect(buildExactLocalPilotRealTextAlphaHttpsApp({ config, secrets })).rejects.toEqual(
      new LocalPilotRealTextAlphaHttpsCompositionError(),
    );

    const providerAdmin = compositionMocks.providerAdmins[0];
    const vault = compositionMocks.vaults[0];
    const host = compositionMocks.hosts[0];
    const database = compositionMocks.databases[0];
    expect(providerAdmin?.close).toHaveBeenCalledTimes(1);
    expect(vault?.dispose).toHaveBeenCalledTimes(1);
    expect(host?.dispose).toHaveBeenCalledTimes(1);
    expect(database?.dispose).toHaveBeenCalledTimes(1);
    expect(secrets.dispose).toHaveBeenCalledTimes(1);
  });

  it('closes the newly created admin when conversation construction fails', async () => {
    const config = managedConfig();
    const secrets = fakeSecrets(config.DATABASE_URL);
    compositionMocks.setConversationFailure(new Error('injected conversation failure'));

    await expect(buildExactLocalPilotRealTextAlphaHttpsApp({ config, secrets })).rejects.toEqual(
      new LocalPilotRealTextAlphaHttpsCompositionError(),
    );

    expect(compositionMocks.buildApp).not.toHaveBeenCalled();
    expect(compositionMocks.providerAdmins[0]?.close).toHaveBeenCalledTimes(1);
    expect(compositionMocks.vaults[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(compositionMocks.hosts[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(compositionMocks.databases[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(secrets.dispose).toHaveBeenCalledTimes(1);
  });
});

function managedConfig(overrides: NodeJS.ProcessEnv = {}): RuntimeConfig {
  return loadConfig({
    NODE_ENV: 'development',
    PORT: '3444',
    PA_LOCAL_REAL_TEXT_ALPHA: 'true',
    PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true',
    PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED: 'true',
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/tmp/parenting-alpha-secrets',
    DATABASE_URL: 'postgresql://parenting_alpha_runtime_v1:alpha@127.0.0.1:5432/parenting_alpha_v1',
    LOG_LEVEL: 'silent',
    GENERATION_PROVIDER: 'local_admin',
    GENERATION_PROVIDER_RETENTION: 'unreviewed',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
    OCR_ENABLED: 'true',
    OCR_PROVIDER: 'local',
    ...overrides,
  });
}

function fakeSecrets(databaseUrl: string | undefined): LocalRealTextPilotSecretFiles {
  if (databaseUrl === undefined) throw new Error('Expected managed Alpha database URL');
  const secrets = {
    databaseUrl,
    paf2Keyring: Object.freeze({
      activeKeyId: 'field-v1',
      fingerprintKeyId: 'field-v1',
      keys: Object.freeze([
        Object.freeze({ keyId: 'field-v1', masterKey: new Uint8Array(32).fill(5) }),
      ]),
    }),
    proofSigningKey: new Uint8Array(32).fill(2),
    sessionSigningKey: new Uint8Array(32).fill(3),
    requestIdDerivationKey: new Uint8Array(32).fill(4),
    tlsCertificate: Buffer.from('unused-certificate'),
    tlsPrivateKey: Buffer.from('unused-private-key'),
    dispose: vi.fn(),
  } as unknown as LocalRealTextPilotSecretFiles;
  compositionMocks.activeSecrets.add(secrets);
  return secrets;
}
