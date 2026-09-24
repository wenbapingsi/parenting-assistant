import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  KIMI_CHAT_COMPLETIONS_ENDPOINT,
  MINIMAX_CHAT_COMPLETIONS_ENDPOINT,
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  ProviderOperationError,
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
        available: true,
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

  it('serves the previous immutable public state while an atomic save is in flight', async () => {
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

    const saving = admin.configure(configuration('minimax'));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    expect(admin.publicState(false).providers.find(({ id }) => id === 'minimax')).toMatchObject({
      configured: false,
      retention: null,
    });

    publish?.();
    await saving;
    expect(admin.publicState(false).providers.find(({ id }) => id === 'minimax')).toMatchObject({
      configured: true,
      retention: 'none',
    });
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

  it('gives always-thinking Kimi a usable default output budget and bounded deadline', async () => {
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

  it('gives MiniMax enough output budget for the full Alpha response contract', async () => {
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
          choices: [{ message: { content: JSON.stringify({ answer: 'ok' }) } }],
        }),
        { status: 200 },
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
    });

    const requestBody = fetcher.mock.calls[0]?.[1].body;
    if (typeof requestBody !== 'string') throw new Error('Expected one JSON request body');
    const body = JSON.parse(requestBody) as Record<string, unknown>;
    expect(body['max_completion_tokens']).toBe(LOCAL_ALPHA_MINIMAX_MAX_OUTPUT_TOKENS);
    expect(body['thinking']).toEqual({ type: 'disabled' });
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
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 'minimax_connection_test_response',
            model: LOCAL_ALPHA_PROVIDER_CATALOG.minimax.defaultModel,
            choices: [{ finish_reason: 'stop', message: { content } }],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetcher);

    await expect(admin.test('minimax')).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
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
}> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'parenting-provider-admin-')));
  roots.push(parent);
  const vault = await openLocalAlphaProviderVault({ root: join(parent, 'vault') });
  const admin = new LocalAlphaProviderAdmin(vault);
  admins.push(admin);
  return { admin, vault };
}
