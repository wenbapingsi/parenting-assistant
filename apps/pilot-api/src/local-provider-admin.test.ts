import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createKnowledgeReadView } from './knowledge-catalog-read-view.js';
import { openLocalAlphaKnowledgeSourceCatalog } from './local-knowledge-source-catalog.js';
import { ReadOnlyGenerationOutputSchema } from '@parenting-assistant/contracts';
import {
  DEFAULT_QWEN_WEB_CATALOG_MODEL,
  KIMI_CHAT_COMPLETIONS_ENDPOINT,
  MainlandOpenAICompatibleGenerationProvider,
  MINIMAX_CHAT_COMPLETIONS_ENDPOINT,
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  ProviderOperationError,
  MAX_RESOURCE_PHOTO_BYTES,
  MAX_RESOURCE_PHOTO_TOTAL_BYTES,
  MAX_RESOURCE_PHOTOS,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
  type DocumentParsingRequest,
  type GenerationRequest,
} from '@parenting-assistant/providers';

import {
  LOCAL_ALPHA_DOCLING_MODEL,
  LOCAL_ALPHA_PROVIDER_CATALOG,
  LOCAL_ALPHA_KIMI_MAX_OUTPUT_TOKENS,
  LOCAL_ALPHA_MINIMAX_MAX_OUTPUT_TOKENS,
  LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS,
  LOCAL_ALPHA_QWEN_OCR_MODEL,
  LocalAlphaProviderAdmin,
  type ConfigureLocalAlphaProviderInput,
} from './local-provider-admin.js';
import {
  LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
  LOCAL_ALPHA_DOCUMENT_PARSERS,
  LOCAL_ALPHA_GENERATION_PROVIDERS,
  openLocalAlphaProviderVault,
  type LocalAlphaDocumentParser,
  type LocalAlphaGenerationProvider,
  type LocalAlphaProviderVault,
  type LocalAlphaProviderVaultReplacement,
  type LocalAlphaProviderVaultSnapshot,
} from './local-provider-vault.js';

const API_KEY = 'fixture-local-provider-credential-do-not-echo';
const KNOWLEDGE_API_KEY = 'fixture-anythingllm-key-do-not-echo';
const KNOWLEDGE_WORKSPACE_SLUG = 'parenting-standards';
const GOOGLE_BOOKS_API_KEY = 'fixture-google-books-key-do-not-echo';
const roots: string[] = [];
const admins: LocalAlphaProviderAdmin[] = [];
const responseSchema = z.object({ answer: z.string().min(1) }).strict();

const generationRequest: GenerationRequest<{ answer: string }> = {
  schema: responseSchema,
  systemInstructions: 'Return one bounded answer.',
  userInput: 'A family-sensitive test prompt.',
  context: {},
  classification: 'family_sensitive',
  correlationId: 'local_provider_admin_test',
  requestId: 'local_provider_admin_test_attempt_1',
  schemaName: 'local_provider_admin_test',
  schemaVersion: '1',
  promptTemplateVersion: '1',
  timeoutMs: 100,
  maxOutputTokens: 64,
};

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const admin of admins.splice(0).reverse()) await admin.close();
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true });
});

describe('local Alpha provider administration', () => {
  it('exposes photo understanding as an independent Qwen-backed preview capability', async () => {
    const { admin } = await createAdmin();

    expect(admin.publicResourcePhotoUnderstandingState()).toEqual({
      capability: 'resource_photo_understanding',
      available: false,
      configured: false,
      providerId: 'qwen-resource-photo-understanding',
      label: 'Qwen 玩具/图书关键线索识别',
      model: QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
      region: 'cn-beijing',
      retention: null,
      execution: 'cloud',
      sourceLeavesDevice: true,
      supportedMimeTypes: ['image/jpeg', 'image/png'],
      maxImages: MAX_RESOURCE_PHOTOS,
      maxImageBytes: MAX_RESOURCE_PHOTO_BYTES,
      maxTotalBytes: MAX_RESOURCE_PHOTO_TOTAL_BYTES,
      requiresExplicitConsent: true,
      usage: 'preview_only',
    });

    await admin.configure(configuration('qwen'));
    expect(admin.publicResourcePhotoUnderstandingState()).toMatchObject({
      available: true,
      configured: true,
      model: QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
      retention: 'none',
    });
    expect(admin.publicState(false).selectedProvider).toBeNull();
  });

  it('distinguishes a stored but unapproved Qwen credential from an available photo capability', async () => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), 'parenting-provider-admin-')));
    roots.push(parent);
    const vault = await openLocalAlphaProviderVault({ root: join(parent, 'vault') });
    const key = Buffer.from(API_KEY, 'utf8');
    try {
      await vault.replace({
        version: 1,
        selectedProvider: null,
        selectedDocumentParser: 'local_pipeline',
        providers: {
          qwen: {
            apiKey: key,
            model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
            retention: 'none',
            approvedForFamilyData: false,
          },
        },
      });
    } finally {
      key.fill(0);
    }
    const admin = new LocalAlphaProviderAdmin(vault);
    admins.push(admin);

    expect(admin.publicResourcePhotoUnderstandingState()).toMatchObject({
      configured: true,
      available: false,
      retention: 'none',
    });
  });

  it('exposes independently described catalog lookup readiness and persists Google Books credentials', async () => {
    const { admin, vault } = await createAdmin();

    expect(admin.publicCatalogLookupState(false)).toMatchObject({
      canManage: false,
      persistence: 'local_private_file',
      toyProviders: [
        {
          id: 'qwen_web_toy_lookup',
          available: false,
          configured: false,
          model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
          region: 'cn-beijing',
          retention: null,
        },
      ],
      bookProviders: [
        {
          id: 'open_library_book_lookup',
          available: true,
          model: null,
          region: 'public-global',
          retention: 'provider_default',
        },
        { id: 'google_books_book_lookup', available: false, configured: false },
        { id: 'qwen_web_book_enrichment', available: false, configured: false },
      ],
    });

    await admin.configure(configuration('qwen'));
    await admin.configureGoogleBooks({
      apiKey: GOOGLE_BOOKS_API_KEY,
      approvedForCatalogLookup: true,
    });

    const state = admin.publicCatalogLookupState(true);
    expect(state.toyProviders[0]).toMatchObject({
      available: true,
      configured: true,
      model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
      retention: 'none',
    });
    expect(state.bookProviders[1]).toMatchObject({ available: true, configured: true });
    expect(state.bookProviders[2]).toMatchObject({
      available: true,
      configured: true,
      model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
    });
    expect(JSON.stringify(state)).not.toContain(API_KEY);
    expect(JSON.stringify(state)).not.toContain(GOOGLE_BOOKS_API_KEY);
    expect(vault.snapshot().googleBooks).toEqual({ apiKeyConfigured: true });
    const credential = vault.loadGoogleBooks();
    const copied = credential.copyApiKey();
    try {
      expect(Buffer.from(copied).toString('utf8')).toBe(GOOGLE_BOOKS_API_KEY);
    } finally {
      copied.fill(0);
      credential.dispose();
    }
  });

  it('exposes five unconfigured providers without credential material', async () => {
    const { admin } = await createAdmin();

    const state = admin.publicState(false);

    expect(state).toMatchObject({
      selectedProvider: null,
      selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
      canManage: false,
      persistence: 'local_private_file',
    });
    expect(state.providers.map(({ id }) => id)).toEqual([
      'openai',
      'minimax',
      'qwen',
      'glm',
      'kimi',
    ]);
    expect(state.providers).toHaveLength(5);
    expect(state.providers.every(({ configured, selected }) => !configured && !selected)).toBe(
      true,
    );
    expect(state.providers.map(({ model, defaultModel }) => model === defaultModel)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(state.documentParsers).toEqual([
      {
        id: 'local_pipeline',
        label: '本地 OCR + 语义理解',
        selected: true,
        available: false,
        providerId: null,
        model: null,
        execution: 'local',
        sourceLeavesDevice: false,
      },
      {
        id: 'docling_local',
        label: '本地 Docling 文档解析',
        selected: false,
        available: true,
        providerId: 'docling',
        model: LOCAL_ALPHA_DOCLING_MODEL,
        execution: 'local',
        sourceLeavesDevice: false,
      },
      {
        id: 'qwen_ocr',
        label: 'Qwen OCR 文档解析',
        selected: false,
        available: false,
        providerId: 'qwen',
        model: LOCAL_ALPHA_QWEN_OCR_MODEL,
        execution: 'cloud',
        sourceLeavesDevice: true,
      },
    ]);
    expect(state.documentParsers.map(({ id }) => id)).toEqual(LOCAL_ALPHA_DOCUMENT_PARSERS);
    expect(JSON.stringify(state)).not.toContain('apiKey');
    expect(JSON.stringify(state)).not.toContain(API_KEY);
  });

  it('configures, preserves, tests, and previews the local AnythingLLM engine', async () => {
    const { admin } = await createAdmin();
    expect(admin.publicKnowledgeState(false)).toEqual({
      engineId: 'anythingllm',
      label: 'AnythingLLM',
      configured: false,
      canManage: false,
      endpoint: 'http://127.0.0.1:3001',
      targetId: null,
      targetLabel: 'Workspace Slug',
      engines: [
        {
          id: 'anythingllm',
          label: 'AnythingLLM',
          endpoint: 'http://127.0.0.1:3001',
          targetLabel: 'Workspace Slug',
        },
        {
          id: 'ragflow',
          label: 'RAGFlow',
          endpoint: 'http://127.0.0.1:9380',
          targetLabel: 'Dataset ID',
        },
      ],
      persistence: 'local_private_file',
      usage: 'conversation_and_preview',
    });

    await admin.configureKnowledgeEngine({
      engineId: 'anythingllm',
      apiKey: KNOWLEDGE_API_KEY,
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
      approvedForLocalKnowledge: true,
    });
    await admin.configure(configuration('minimax'));
    const state = admin.publicKnowledgeState(true);
    expect(state).toMatchObject({
      configured: true,
      canManage: true,
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
    });
    expect(JSON.stringify(state)).not.toContain(KNOWLEDGE_API_KEY);

    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    await admin.testKnowledgeEngine();
    const preview = await admin.previewKnowledge('18 月龄发育里程碑');
    const conversationRetrieval = await admin.retrieve({
      query: '小朋友适合什么亲子活动？',
      limit: 4,
      classification: 'family_sensitive',
      correlationId: '018f2b6c-7a00-7000-8000-000000000004',
      timeoutMs: 4_000,
    });

    expect(preview).toMatchObject({
      provider: 'anythingllm',
      scopeId: KNOWLEDGE_WORKSPACE_SLUG,
      total: 0,
      chunks: [],
    });
    expect(conversationRetrieval).toMatchObject({
      provider: 'anythingllm',
      scopeId: KNOWLEDGE_WORKSPACE_SLUG,
      chunks: [],
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    const requestInit = fetcher.mock.calls[0]?.[1];
    expect(requestInit?.headers).toEqual({
      authorization: `Bearer ${KNOWLEDGE_API_KEY}`,
      'content-type': 'application/json',
    });
  });

  it('requires the bound read snapshot before fetching and after retrieval before returning citations', async () => {
    const { admin, vault } = await createAdmin();
    await admin.configureKnowledgeEngine({
      engineId: 'anythingllm',
      apiKey: KNOWLEDGE_API_KEY,
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
      approvedForLocalKnowledge: true,
    });
    const view = (catalogRevision: number) =>
      createKnowledgeReadView(
        {
          version: 2,
          catalogRevision,
          governanceEnabled: true,
          sources: [],
        },
        async () => {
          throw new Error('unexpected original');
        },
      );
    const snapshot = vi.fn(async () => view(5));
    const reader = new LocalAlphaProviderAdmin(vault, undefined, { snapshot });
    admins.push(reader);
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ results: [] }));
    vi.stubGlobal('fetch', fetcher);
    snapshot.mockRejectedValueOnce(new Error('private socket failure'));
    await expect(reader.previewKnowledge('synthetic question')).rejects.toThrow(
      'Knowledge catalog read unavailable',
    );
    expect(fetcher).not.toHaveBeenCalled();
    snapshot.mockResolvedValueOnce(view(5)).mockResolvedValueOnce(view(6));
    await expect(reader.previewKnowledge('synthetic question')).rejects.toThrow(
      'Knowledge catalog read unavailable',
    );
    expect(fetcher).toHaveBeenCalledOnce();
    snapshot
      .mockResolvedValueOnce(view(5))
      .mockRejectedValueOnce(new Error('private socket failure'));
    await expect(reader.previewKnowledge('synthetic question')).rejects.toThrow(
      'Knowledge catalog read unavailable',
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['anythingllm', KNOWLEDGE_WORKSPACE_SLUG, 'http://127.0.0.1:13001'],
    ['ragflow', 'c7ee74067a2c11efb21d0242ac120006', 'http://[::1]:19380'],
  ] as const)(
    'requires a newly supplied key when the %s origin changes',
    async (engineId, targetId, newOrigin) => {
      const { admin, vaultRoot } = await createAdmin();
      const config = { engineId, targetId, approvedForLocalKnowledge: true as const };
      await admin.configureKnowledgeEngine({ ...config, apiKey: KNOWLEDGE_API_KEY });
      const oldState = admin.publicKnowledgeState(true);
      const endpoints = { ...admin.sidecarEndpoints, [engineId]: newOrigin };
      await admin.close();

      const vault = await openLocalAlphaProviderVault({ root: vaultRoot });
      const moved = new LocalAlphaProviderAdmin(vault, undefined, undefined, null, endpoints);
      admins.push(moved);
      expect(moved.publicKnowledgeState(true)).toMatchObject({
        configured: false,
        endpoint: newOrigin,
        targetId: null,
      });
      const fetcher = vi.fn<typeof fetch>(async () =>
        Response.json(
          engineId === 'anythingllm'
            ? { results: [] }
            : { code: 0, data: { total: 0, chunks: [] } },
        ),
      );
      vi.stubGlobal('fetch', fetcher);
      await expect(moved.testKnowledgeEngine()).rejects.toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
      });
      await expect(moved.previewKnowledge('synthetic query')).rejects.toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
      });
      await expect(moved.retargetKnowledgeEngine(config)).rejects.toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
      });
      expect(fetcher).not.toHaveBeenCalled();

      await moved.configure(configuration('minimax'));
      expect(vault.snapshot().knowledgeEngine).toMatchObject({
        endpoint: oldState.endpoint,
        targetId,
      });
      const newKey = 'fixture-explicitly-supplied-replacement';
      await moved.configureKnowledgeEngine({ ...config, apiKey: newKey });
      expect(vault.snapshot().providers.minimax?.apiKeyConfigured).toBe(true);
      await moved.close();

      const restarted = new LocalAlphaProviderAdmin(
        await openLocalAlphaProviderVault({ root: vaultRoot }),
        undefined,
        undefined,
        null,
        endpoints,
      );
      admins.push(restarted);
      expect(restarted.publicKnowledgeState(true)).toMatchObject({
        configured: true,
        endpoint: newOrigin,
        targetId,
      });
      await restarted.testKnowledgeEngine();
      const [url, init] = fetcher.mock.calls[0]!;
      const path =
        engineId === 'anythingllm'
          ? `/api/v1/workspace/${targetId}/vector-search`
          : '/api/v1/retrieval';
      expect(url).toBe(newOrigin + path);
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${newKey}`);
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it('refuses a pending publication in another workspace before contacting the same server', async () => {
    const { admin, vault, vaultRoot } = await createAdmin();
    await admin.configureKnowledgeEngine({
      engineId: 'anythingllm',
      apiKey: KNOWLEDGE_API_KEY,
      targetId: 'other-workspace',
      approvedForLocalKnowledge: true,
    });
    const catalog = await openLocalAlphaKnowledgeSourceCatalog({ root: vaultRoot + '-catalog' });
    const resumed = new LocalAlphaProviderAdmin(vault, catalog);
    admins.push(resumed);
    const draft = await catalog.createDraft({
      sourceKey: 'synthetic',
      sourceType: 'other',
      title: 'Synthetic guide',
      versionLabel: 'v1',
      publisher: 'Fixture',
      fileName: 'guide.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('synthetic guide'),
      approvedForKnowledge: true,
    });
    const pending = await catalog.beginPublication({
      versionId: draft.versionId,
      expectedRevision: draft.recordRevision,
      origin: admin.sidecarEndpoints.anythingllm,
      workspaceSlug: KNOWLEDGE_WORKSPACE_SLUG,
    });
    pending.bytes.fill(0);
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    await expect(
      resumed.publishKnowledgeSource(draft.versionId, pending.version.recordRevision),
    ).rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(catalog.list()).toEqual([pending.version]);
  });

  it('checks the selected read authority before saving knowledge-engine settings', async () => {
    const { vault } = await createAdmin();
    const view = createKnowledgeReadView(
      {
        version: 2,
        catalogRevision: 5,
        governanceEnabled: false,
        sources: [],
      },
      async () => {
        throw new Error('unexpected original');
      },
    );
    const snapshot = vi.fn(async () => view);
    const reader = new LocalAlphaProviderAdmin(vault, undefined, { snapshot });
    admins.push(reader);
    const initial = vault.snapshot();
    const config = {
      engineId: 'anythingllm' as const,
      apiKey: KNOWLEDGE_API_KEY,
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
      approvedForLocalKnowledge: true as const,
    };
    snapshot.mockRejectedValueOnce(new Error('backend unavailable'));
    await expect(reader.configureKnowledgeEngine(config)).rejects.toThrow(
      'Knowledge catalog read unavailable',
    );
    expect(vault.snapshot()).toEqual(initial);
    await reader.configureKnowledgeEngine(config);
    expect(reader.publicKnowledgeState(true)).toMatchObject({
      canManage: true,
      configured: true,
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
    });
    const configured = vault.snapshot();
    const checkTarget = vi.fn(() => false);
    snapshot.mockResolvedValueOnce({ ...view, allowsKnowledgeEngineTarget: checkTarget });
    await expect(
      reader.retargetKnowledgeEngine({
        engineId: 'anythingllm',
        targetId: 'different-workspace',
        approvedForLocalKnowledge: true,
      }),
    ).rejects.toMatchObject({ code: 'LOCAL_ALPHA_KNOWLEDGE_TARGET_IN_USE' });
    expect(checkTarget).toHaveBeenCalledWith(
      'anythingllm',
      'different-workspace',
      reader.sidecarEndpoints.anythingllm,
    );
    expect(vault.snapshot()).toEqual(configured);
    expect(reader.publicKnowledgeState(true).targetId).toBe(KNOWLEDGE_WORKSPACE_SLUG);
  });

  it('retargets the configured knowledge engine without replacing its API key', async () => {
    const { admin, vault } = await createAdmin();
    await admin.configureKnowledgeEngine({
      engineId: 'anythingllm',
      apiKey: KNOWLEDGE_API_KEY,
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
      approvedForLocalKnowledge: true,
    });

    await admin.retargetKnowledgeEngine({
      engineId: 'anythingllm',
      targetId: 'corrected-workspace',
      approvedForLocalKnowledge: true,
    });

    expect(admin.publicKnowledgeState(true)).toMatchObject({
      configured: true,
      targetId: 'corrected-workspace',
    });
    const credential = vault.loadKnowledgeEngine();
    const key = credential.copyApiKey();
    try {
      expect(new TextDecoder().decode(key)).toBe(KNOWLEDGE_API_KEY);
      expect(credential.targetId).toBe('corrected-workspace');
    } finally {
      key.fill(0);
      credential.dispose();
    }

    await expect(
      admin.retargetKnowledgeEngine({
        engineId: 'ragflow',
        targetId: 'c7ee74067a2c11efb21d0242ac120006',
        approvedForLocalKnowledge: true,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID' });
    expect(admin.publicKnowledgeState(true).targetId).toBe('corrected-workspace');
  });

  it('configures and explicitly selects a provider without echoing its API key', async () => {
    const { admin } = await createAdmin();

    await admin.configure(configuration('minimax'));
    expect(admin.publicState(true).selectedProvider).toBeNull();

    await admin.select('minimax');
    const state = admin.publicState(true);

    expect(state.selectedProvider).toBe('minimax');
    expect(state.providers.find(({ id }) => id === 'minimax')).toMatchObject({
      configured: true,
      selected: true,
      model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
    });
    expect(state.providers.filter(({ selected }) => selected)).toHaveLength(1);
    expect(JSON.stringify(state)).not.toContain('apiKey');
    expect(JSON.stringify(state)).not.toContain(API_KEY);
  });

  it('serves prior state and aborts outbound reads while an atomic save is in flight', async () => {
    let publish: (() => void) | undefined;
    const publication = new Promise<void>((resolve) => {
      publish = resolve;
    });
    const replace = vi.fn(
      async (
        replacement: LocalAlphaProviderVaultReplacement,
      ): Promise<LocalAlphaProviderVaultSnapshot> => {
        await publication;
        return {
          version: 1,
          selectedProvider: replacement.selectedProvider,
          selectedDocumentParser:
            replacement.selectedDocumentParser ?? LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
          providers: {
            minimax: {
              apiKeyConfigured: true,
              model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
              retention: 'none',
              approvedForFamilyData: true,
            },
          },
        };
      },
    );
    const vault: LocalAlphaProviderVault = {
      load() {
        throw new Error('No previous credentials');
      },
      loadKnowledgeEngine() {
        throw new Error('No knowledge credentials');
      },
      loadGoogleBooks() {
        throw new Error('No Google Books credentials');
      },
      snapshot: () => ({
        version: 1,
        selectedProvider: null,
        selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
        providers: {},
      }),
      replace,
      dispose: vi.fn(),
      toJSON: () => ({
        version: 1,
        selectedProvider: null,
        selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
        providers: {},
      }),
      toString: () => '[test vault]',
    };
    const admin = new LocalAlphaProviderAdmin(vault);
    admins.push(admin);
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);

    const saving = admin.configure(configuration('minimax'));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    expect(admin.publicState(false).providers.find(({ id }) => id === 'minimax')).toMatchObject({
      configured: false,
      retention: null,
    });

    const controllers = [new AbortController(), new AbortController(), new AbortController()];
    const reads = [
      admin.bindSelectedGenerationProvider(controllers[0]!.signal),
      admin.bindGenerationProvider(
        {
          providerId: 'minimax',
          configurationId: '018f2b6c-7a00-8000-8000-777777777777',
          model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
        },
        controllers[0]!.signal,
      ),
      admin.lookupToyCatalog({
        query: { name: 'Synthetic toy', locale: 'zh-CN', region: 'CN' },
        limit: 1,
        correlationId: 'mutation_barrier_toy',
        timeoutMs: 1_000,
        signal: controllers[0]!.signal,
      }),
      admin.lookupBookCatalog('open_library_book_lookup', {
        query: { title: 'Synthetic book', locale: 'zh-CN' },
        limit: 1,
        correlationId: 'mutation_barrier_book',
        timeoutMs: 1_000,
        signal: controllers[1]!.signal,
      }),
      admin.understandResourcePhotos({
        resourceKind: 'book',
        photos: [{ bytes: new Uint8Array([0xff]), mimeType: 'image/jpeg' }],
        locale: 'zh-CN',
        region: 'CN',
        classification: 'synthetic',
        correlationId: 'mutation_barrier_photo',
        timeoutMs: 1_000,
        signal: controllers[2]!.signal,
      }),
    ];
    const settled = Promise.allSettled(reads);
    for (const controller of controllers) controller.abort();
    const earlyOutcomes = await Promise.race([
      settled,
      new Promise<null>((resolve) => setImmediate(() => resolve(null))),
    ]);

    publish?.();
    await saving;
    const outcomes = await settled;
    expect(earlyOutcomes).not.toBeNull();
    for (const outcome of outcomes) {
      expect(outcome.status).toBe('rejected');
      if (outcome.status !== 'rejected') continue;
      expect(outcome.reason).toBeInstanceOf(ProviderOperationError);
      expect(outcome.reason).toMatchObject({
        code: 'PROVIDER_ABORTED',
        message: 'Provider operation was aborted',
        retryable: false,
      });
    }
    expect(fetcher).not.toHaveBeenCalled();
    expect(admin.publicState(false).providers.find(({ id }) => id === 'minimax')).toMatchObject({
      configured: true,
      retention: 'none',
    });
  });

  it('rejects a pre-aborted catalog request before an already completed barrier', async () => {
    const { admin } = await createAdmin();
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const controller = new AbortController();
    controller.abort();

    await expect(
      admin.lookupBookCatalog('open_library_book_lookup', {
        query: { title: 'Synthetic pre-aborted book', locale: 'zh-CN' },
        limit: 1,
        correlationId: 'resolved_mutation_barrier_pre_aborted_book',
        timeoutMs: 1_000,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      code: 'PROVIDER_ABORTED',
      message: 'Provider operation was aborted',
      retryable: false,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects unknown and unconfigured provider selections', async () => {
    const { admin } = await createAdmin();

    await expect(admin.select('unknown' as LocalAlphaGenerationProvider)).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
    await expect(admin.select('glm')).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
    expect(admin.publicState(true).selectedProvider).toBeNull();
  });

  it('rejects unknown or unavailable document parsers without changing selection', async () => {
    const { admin } = await createAdmin();

    await expect(
      admin.selectDocumentParser('unknown' as LocalAlphaDocumentParser),
    ).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
    await expect(admin.selectDocumentParser('qwen_ocr')).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
    expect(admin.publicState(true).selectedDocumentParser).toBe(
      LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
    );
  });

  it('selects the credential-free local Docling parser independently', async () => {
    const { admin, vault } = await createAdmin();

    await admin.selectDocumentParser('docling_local');

    expect(admin.publicState(true)).toMatchObject({
      selectedProvider: null,
      selectedDocumentParser: 'docling_local',
    });
    expect(vault.snapshot()).toMatchObject({
      selectedProvider: null,
      selectedDocumentParser: 'docling_local',
    });
    await expect(admin.bindSelectedDocumentParser()).resolves.toBeNull();
  });

  it.each(LOCAL_ALPHA_GENERATION_PROVIDERS)(
    'rejects custom $providerId models and leaves the provider unconfigured',
    async (providerId) => {
      const { admin } = await createAdmin();

      await expect(
        admin.configure({
          ...configuration(providerId),
          model: 'custom-local-model',
        }),
      ).rejects.toMatchObject({
        code: 'PROVIDER_CONFIGURATION_INVALID',
        retryable: false,
      });

      if (providerId === 'openai') {
        expect(LOCAL_ALPHA_PROVIDER_CATALOG.openai.defaultModel).toBe(
          OPENAI_SYNTHETIC_APPROVED_MODEL,
        );
      }
      expect(admin.publicState(true).providers.find(({ id }) => id === providerId)).toMatchObject({
        configured: false,
        selected: false,
        modelEditable: false,
      });
    },
  );

  it('accepts Qwen configuration both without and with an optional workspace id', async () => {
    const { admin, vault } = await createAdmin();

    await admin.configure(configuration('qwen'));
    expect(vault.snapshot().providers.qwen).toEqual({
      apiKeyConfigured: true,
      model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
      retention: 'none',
      approvedForFamilyData: true,
    });

    await admin.configure({ ...configuration('qwen'), workspaceId: 'workspace-local-alpha' });
    await admin.select('qwen');

    expect(vault.snapshot().providers.qwen).toEqual({
      apiKeyConfigured: true,
      model: LOCAL_ALPHA_PROVIDER_CATALOG.qwen.defaultModel,
      workspaceId: 'workspace-local-alpha',
      retention: 'none',
      approvedForFamilyData: true,
    });
    expect(admin.publicState(true).providers.find(({ id }) => id === 'qwen')).toMatchObject({
      configured: true,
      selected: true,
      workspaceRequired: true,
      workspaceId: 'workspace-local-alpha',
      retention: 'none',
    });
  });

  it('selects Qwen OCR independently from the chat provider and preserves both choices', async () => {
    const { admin, vault } = await createAdmin();
    await admin.configure(configuration('qwen'));

    expect(admin.publicState(true).documentParsers.find(({ id }) => id === 'qwen_ocr')).toEqual({
      id: 'qwen_ocr',
      label: 'Qwen OCR 文档解析',
      selected: false,
      available: true,
      providerId: 'qwen',
      model: LOCAL_ALPHA_QWEN_OCR_MODEL,
      execution: 'cloud',
      sourceLeavesDevice: true,
    });

    await admin.configure(configuration('minimax'));
    await admin.select('minimax');
    await admin.selectDocumentParser('qwen_ocr');

    expect(admin.publicState(true)).toMatchObject({
      selectedProvider: 'minimax',
      selectedDocumentParser: 'qwen_ocr',
    });
    expect(vault.snapshot()).toMatchObject({
      selectedProvider: 'minimax',
      selectedDocumentParser: 'qwen_ocr',
    });
    expect(admin.publicState(true).providers.find(({ id }) => id === 'qwen')).toMatchObject({
      configured: true,
      selected: false,
    });

    await admin.configure({ ...configuration('qwen'), apiKey: 'rotated-qwen-key' });
    expect(admin.publicState(true)).toMatchObject({
      selectedProvider: 'minimax',
      selectedDocumentParser: 'qwen_ocr',
    });

    await admin.selectDocumentParser('local_pipeline');
    expect(admin.publicState(true)).toMatchObject({
      selectedProvider: 'minimax',
      selectedDocumentParser: 'local_pipeline',
    });
  });

  it('keeps an in-flight Qwen document parse bound to one credential snapshot', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('qwen'));
    await admin.selectDocumentParser('qwen_ocr');
    const fetcher = vi.fn(async (input: string, init: RequestInit) => {
      void input;
      void init;
      return await Promise.resolve(new Response(null, { status: 503 }));
    });
    vi.stubGlobal('fetch', fetcher);

    const bound = await admin.bindSelectedDocumentParser();
    if (bound === null) throw new Error('Expected a bound Qwen document parser');
    await admin.configure({ ...configuration('qwen'), apiKey: 'rotated-qwen-parser-key' });
    await admin.selectDocumentParser('local_pipeline');
    const request: DocumentParsingRequest = {
      source: {
        kind: 'inline_image',
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
        mimeType: 'image/jpeg',
      },
      documentTypes: [{ id: 'asq3_report', description: 'Synthetic ASQ-3 report' }],
      fields: [
        {
          key: 'questionnaireIntervalMonths',
          description: 'Synthetic printed questionnaire interval',
          value: { type: 'integer', minimum: 2, maximum: 60 },
        },
      ],
      classification: 'family_sensitive',
      correlationId: 'local_provider_admin_qwen_parser_snapshot',
      timeoutMs: 100,
    };

    await expect(bound.documentParser.parse(request)).rejects.toMatchObject({
      code: 'PROVIDER_UPSTREAM_UNAVAILABLE',
      retryable: true,
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      headers: { authorization: `Bearer ${API_KEY}` },
    });
    expect(JSON.stringify(fetcher.mock.calls[0])).not.toContain('rotated-qwen-parser-key');
    expect(admin.publicState(true).selectedDocumentParser).toBe('local_pipeline');
  });

  it('rejects generation without a selection before making an outbound request', async () => {
    const { admin } = await createAdmin();
    const fetcher = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetcher);

    await expect(admin.generateStructured(generationRequest)).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('snapshots only the selected provider and never falls through after an upstream failure', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('minimax'));
    await admin.configure(configuration('glm'));
    await admin.select('minimax');
    const fetcher = vi.fn(async (input: string) => {
      void input;
      return new Response(null, { status: 503 });
    });
    vi.stubGlobal('fetch', fetcher);

    await expect(admin.generateStructured(generationRequest)).rejects.toMatchObject({
      code: 'PROVIDER_UPSTREAM_UNAVAILABLE',
      retryable: true,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe(MINIMAX_CHAT_COMPLETIONS_ENDPOINT);
  });

  it('binds provider identity and generation to one immutable credential snapshot', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('minimax'));
    await admin.configure(configuration('glm'));
    await admin.select('minimax');

    const bound = await admin.bindSelectedGenerationProvider();
    expect(bound.binding).toMatchObject({
      providerId: 'minimax',
      model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
    });
    expect(bound.binding.configurationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );

    await admin.select('glm');
    const fetcher = vi.fn(async (input: string) => {
      void input;
      return new Response(null, { status: 503 });
    });
    vi.stubGlobal('fetch', fetcher);
    await expect(
      bound.generationProvider.generateStructured(generationRequest),
    ).rejects.toMatchObject({ code: 'PROVIDER_UPSTREAM_UNAVAILABLE' });
    expect(fetcher.mock.calls[0]?.[0]).toBe(MINIMAX_CHAT_COMPLETIONS_ENDPOINT);
  });

  it('preserves the shorter conclusion-preview deadline while retaining the normal JSON budget', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('qwen'));
    await admin.select('qwen');
    const stopped = new Error('synthetic upstream unavailable');
    const generate = vi
      .spyOn(MainlandOpenAICompatibleGenerationProvider.prototype, 'generateStructured')
      .mockRejectedValue(stopped);
    try {
      await expect(admin.testConclusionPreview()).rejects.toThrow(stopped);
      await expect(admin.generateStructured(generationRequest)).rejects.toThrow(stopped);
      expect(generate.mock.calls[0]?.[0].timeoutMs).toBe(8_000);
      expect(generate.mock.calls[0]?.[0].onConclusionCandidate).toBeTypeOf('function');
      expect(generate.mock.calls[1]?.[0].timeoutMs).toBe(LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS);
    } finally {
      generate.mockRestore();
    }
  });

  it('resolves a stored binding independently of selection and across key rotation', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('minimax'));
    await admin.configure(configuration('glm'));
    await admin.select('minimax');
    const original = await admin.bindSelectedGenerationProvider();

    await admin.select('glm');
    const recovered = await admin.bindGenerationProvider(original.binding);
    expect(recovered.binding).toEqual(original.binding);
    expect(recovered.generationProvider.provider).toBe('minimax');

    await admin.configure({ ...configuration('minimax'), apiKey: 'rotated-minimax-key' });
    await expect(admin.bindGenerationProvider(original.binding)).resolves.toMatchObject({
      binding: original.binding,
      generationProvider: { provider: 'minimax' },
    });
    await admin.configure({ ...configuration('minimax'), retention: 'contractual' });
    await expect(admin.bindGenerationProvider(original.binding)).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
  });

  it('keeps a usable Kimi transport budget when answer presentation requests fewer tokens', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('kimi'));
    await admin.select('kimi');
    const fetcher = vi.fn(async (input: string, init: RequestInit) => {
      void input;
      void init;
      return await Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'kimi_test_response',
            model: LOCAL_ALPHA_PROVIDER_CATALOG.kimi.defaultModel,
            choices: [{ message: { content: JSON.stringify({ answer: 'ok' }) } }],
          }),
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetcher);

    await admin.generateStructured({
      schema: generationRequest.schema,
      systemInstructions: generationRequest.systemInstructions,
      userInput: generationRequest.userInput,
      context: generationRequest.context,
      classification: generationRequest.classification,
      correlationId: generationRequest.correlationId,
      requestId: 'local_provider_admin_test_attempt_1',
      schemaName: 'local_provider_admin_test',
      schemaVersion: '1',
      promptTemplateVersion: '1',
      timeoutMs: generationRequest.timeoutMs,
      maxOutputTokens: 512,
    });

    expect(fetcher).toHaveBeenCalledOnce();
    const call = fetcher.mock.calls[0];
    expect(call?.[0]).toBe(KIMI_CHAT_COMPLETIONS_ENDPOINT);
    const requestBody = call?.[1].body;
    if (typeof requestBody !== 'string') throw new Error('Expected one JSON request body');
    const body = JSON.parse(requestBody) as Record<string, unknown>;
    expect(body['max_completion_tokens']).toBe(LOCAL_ALPHA_KIMI_MAX_OUTPUT_TOKENS);
    expect(body['reasoning_effort']).toBe('low');
    expect(LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS).toBe(25_000);
  });

  it('keeps enough MiniMax transport budget when a brief answer requests 640 tokens', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('minimax'));
    await admin.select('minimax');
    const fetcher = vi.fn(async (input: string, init: RequestInit) => {
      void input;
      void init;
      return new Response(
        JSON.stringify({
          id: 'minimax_test_response',
          model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
          choices: [
            {
              message: {
                content: JSON.stringify({
                  schemaVersion: '1',
                  intent: 'consultation',
                  riskLevel: 'non_health',
                  answer: {
                    conclusion: '最近有一条明确的玩耍记录。',
                    explanation: null,
                    actions: [],
                    observe: [],
                    escalation: null,
                  },
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetcher);

    await admin.generateStructured({
      schema: ReadOnlyGenerationOutputSchema,
      systemInstructions: generationRequest.systemInstructions,
      userInput: generationRequest.userInput,
      context: generationRequest.context,
      classification: generationRequest.classification,
      correlationId: generationRequest.correlationId,
      requestId: 'local_provider_admin_test_attempt_1',
      schemaName: 'local_provider_admin_test',
      schemaVersion: '1',
      promptTemplateVersion: '1',
      timeoutMs: generationRequest.timeoutMs,
      maxOutputTokens: 640,
    });

    const requestBody = fetcher.mock.calls[0]?.[1].body;
    if (typeof requestBody !== 'string') throw new Error('Expected one JSON request body');
    const body = JSON.parse(requestBody) as Record<string, unknown>;
    expect(body['max_completion_tokens']).toBe(LOCAL_ALPHA_MINIMAX_MAX_OUTPUT_TOKENS);
    expect(body['thinking']).toEqual({ type: 'disabled' });
  });

  it('preserves a larger MiniMax budget and leaves malformed budgets for adapter rejection', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('minimax'));
    await admin.select('minimax');
    const fetcher = vi.fn(async (input: string, init: RequestInit) => {
      void input;
      void init;
      return await Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'minimax_large_budget_response',
            model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
            choices: [{ message: { content: JSON.stringify({ answer: 'ok' }) } }],
          }),
          { status: 200 },
        ),
      );
    });
    vi.stubGlobal('fetch', fetcher);

    await admin.generateStructured({
      ...generationRequest,
      requestId: 'local_provider_admin_large_budget',
      maxOutputTokens: 8_192,
    });

    const requestBody = fetcher.mock.calls[0]?.[1].body;
    if (typeof requestBody !== 'string') throw new Error('Expected one JSON request body');
    expect((JSON.parse(requestBody) as Record<string, unknown>)['max_completion_tokens']).toBe(
      8_192,
    );

    await expect(
      admin.generateStructured({
        ...generationRequest,
        requestId: 'local_provider_admin_invalid_budget',
        maxOutputTokens: -1,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_INPUT_INVALID' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('tests MiniMax connectivity with the complete Alpha response shape', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('minimax'));
    const content = [
      '```json',
      JSON.stringify({
        schemaVersion: '1',
        intent: 'consultation',
        riskLevel: 'non_health',
        answer: {
          conclusion: 'ok',
          explanation: null,
          actions: [],
          observe: [],
          escalation: null,
        },
      }),
      '```',
    ].join('\n');
    const fetcher = vi.fn(async (input: string, init: RequestInit) => {
      void input;
      void init;
      return new Response(
        JSON.stringify({
          id: 'minimax_connection_test_response',
          model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
          choices: [{ finish_reason: 'stop', message: { content } }],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetcher);

    await expect(admin.test('minimax')).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
    const requestBody = fetcher.mock.calls[0]?.[1].body;
    if (typeof requestBody !== 'string') throw new Error('Expected one JSON request body');
    expect((JSON.parse(requestBody) as Record<string, unknown>)['max_completion_tokens']).toBe(
      LOCAL_ALPHA_MINIMAX_MAX_OUTPUT_TOKENS,
    );
  });

  it('returns a redacted error when a synthetic connection test fails', async () => {
    const { admin } = await createAdmin();
    await admin.configure(configuration('minimax'));
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: `invalid credential ${API_KEY}` } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetcher);

    let failure: unknown;
    try {
      await admin.test('minimax');
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ProviderOperationError);
    expect(failure).toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
      message: 'Provider authentication failed',
      retryable: false,
    });
    expect([String(failure), JSON.stringify(failure), inspect(failure)].join('\n')).not.toContain(
      API_KEY,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

function configuration(providerId: LocalAlphaGenerationProvider): ConfigureLocalAlphaProviderInput {
  return {
    providerId,
    apiKey: API_KEY,
    model: LOCAL_ALPHA_PROVIDER_CATALOG[providerId].defaultModel,
    retention: 'none',
    approvedForFamilyData: true,
  };
}

async function createAdmin(): Promise<{
  admin: LocalAlphaProviderAdmin;
  vault: LocalAlphaProviderVault;
  vaultRoot: string;
}> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'parenting-provider-admin-')));
  roots.push(parent);
  const vaultRoot = join(parent, 'vault');
  const vault = await openLocalAlphaProviderVault({ root: vaultRoot });
  const admin = new LocalAlphaProviderAdmin(vault);
  admins.push(admin);
  return { admin, vault, vaultRoot };
}
