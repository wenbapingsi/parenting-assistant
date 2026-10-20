import { constants } from 'node:fs';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

import {
  LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
  LOCAL_ALPHA_PROVIDER_VAULT_BASENAME,
  LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
  openLocalAlphaProviderVault,
} from './local-provider-vault.js';
import type { LocalAlphaProviderVaultReplacement } from './local-provider-vault.js';

const API_KEY = 'fixture-alpha-provider-credential-do-not-log';
const KNOWLEDGE_API_KEY = 'fixture-anythingllm-credential-do-not-log';
const KNOWLEDGE_WORKSPACE_SLUG = 'parenting-standards';
const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { force: true, recursive: true });
  }
});

describe('local Alpha provider vault', () => {
  it('creates an independent 0700 root and atomically persists the fixed 0600 file', async () => {
    const { root } = await paths();
    const vault = await openLocalAlphaProviderVault({ root });

    expect(vault.snapshot()).toEqual({
      version: 1,
      selectedProvider: null,
      selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
      providers: {},
    });
    expect((await lstat(root)).mode & 0o7777).toBe(0o700);
    expect(await readdir(root)).toEqual([]);

    await vault.replace(replacement());

    const providerFile = join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME);
    expect(await readdir(root)).toEqual([LOCAL_ALPHA_PROVIDER_VAULT_BASENAME]);
    expect((await lstat(providerFile)).mode & 0o7777).toBe(0o600);
    expect((await lstat(providerFile)).nlink).toBe(1);
    expect(JSON.parse(await readFile(providerFile, 'utf8'))).toMatchObject({
      version: 1,
      selectedProvider: 'qwen',
      selectedDocumentParser: 'qwen_ocr',
      providers: {
        qwen: {
          apiKey: API_KEY,
          model: 'qwen-plus',
          workspaceId: 'workspace-local-alpha',
          retention: 'none',
          approvedForFamilyData: true,
        },
      },
    });
    vault.dispose();
  });

  it('recovers selection, metadata, and credential bytes after restart', async () => {
    const { root } = await paths();
    const first = await openLocalAlphaProviderVault({ root });
    await first.replace(replacement());
    first.dispose();

    const restarted = await openLocalAlphaProviderVault({ root });
    expect(restarted.snapshot()).toEqual({
      version: 1,
      selectedProvider: 'qwen',
      selectedDocumentParser: 'qwen_ocr',
      providers: {
        qwen: {
          apiKeyConfigured: true,
          model: 'qwen-plus',
          workspaceId: 'workspace-local-alpha',
          retention: 'none',
          approvedForFamilyData: true,
        },
      },
    });
    const credential = restarted.load();
    expect(credential.configurationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    const apiKey = credential.copyApiKey();
    expect(Buffer.from(apiKey).toString('utf8')).toBe(API_KEY);
    apiKey.fill(0);
    credential.dispose();
    restarted.dispose();
  });

  it('persists an independent redacted Google Books credential across restart', async () => {
    const { root } = await paths();
    const first = await openLocalAlphaProviderVault({ root });
    const apiKeyInput = Buffer.from('fixture-google-books-key-do-not-echo');
    await first.replace({ ...replacement(), googleBooks: { apiKey: apiKeyInput } });
    apiKeyInput.fill(0);
    expect(first.snapshot().googleBooks).toEqual({ apiKeyConfigured: true });
    expect(JSON.stringify(first.snapshot())).not.toContain('fixture-google-books-key-do-not-echo');
    first.dispose();

    const restarted = await openLocalAlphaProviderVault({ root });
    expect(restarted.snapshot().googleBooks).toEqual({ apiKeyConfigured: true });
    const credential = restarted.loadGoogleBooks();
    const copied = credential.copyApiKey();
    try {
      expect(Buffer.from(copied).toString('utf8')).toBe('fixture-google-books-key-do-not-echo');
    } finally {
      copied.fill(0);
      credential.dispose();
      restarted.dispose();
    }
  });

  it('persists the independent AnythingLLM connection without exposing its API key', async () => {
    const { root } = await paths();
    const first = await openLocalAlphaProviderVault({ root });
    await first.replace({
      ...replacement(),
      knowledgeEngine: {
        id: 'anythingllm',
        apiKey: Buffer.from(KNOWLEDGE_API_KEY),
        endpoint: 'http://127.0.0.1:3001',
        targetId: KNOWLEDGE_WORKSPACE_SLUG,
      },
    });
    expect(first.snapshot().knowledgeEngine).toEqual({
      id: 'anythingllm',
      apiKeyConfigured: true,
      endpoint: 'http://127.0.0.1:3001',
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
    });
    expect(JSON.stringify(first.snapshot())).not.toContain(KNOWLEDGE_API_KEY);
    first.dispose();

    const restarted = await openLocalAlphaProviderVault({ root });
    const credential = restarted.loadKnowledgeEngine();
    const key = credential.copyApiKey();
    expect(Buffer.from(key).toString('utf8')).toBe(KNOWLEDGE_API_KEY);
    expect(credential.snapshot()).toMatchObject({
      id: 'anythingllm',
      targetId: KNOWLEDGE_WORKSPACE_SLUG,
    });
    expect(inspect(credential)).not.toContain(KNOWLEDGE_API_KEY);
    key.fill(0);
    credential.dispose();
    restarted.dispose();
  });

  it('keeps configuration identity across key rotation and changes it with binding policy', async () => {
    const { root } = await paths();
    const first = await openLocalAlphaProviderVault({ root });
    await first.replace(replacement());
    const before = first.load();
    const firstConfigurationId = before.configurationId;
    before.dispose();
    first.dispose();

    const restarted = await openLocalAlphaProviderVault({ root });
    const recovered = restarted.load();
    expect(recovered.configurationId).toBe(firstConfigurationId);
    recovered.dispose();
    await restarted.replace({
      version: 1,
      selectedProvider: 'qwen',
      selectedDocumentParser: 'qwen_ocr',
      providers: {
        qwen: {
          ...replacement().providers.qwen!,
          apiKey: Buffer.from('rotated-local-provider-key'),
        },
      },
    });
    const rotated = restarted.load();
    expect(rotated.configurationId).toBe(firstConfigurationId);
    expect(rotated.configurationId).not.toContain(API_KEY);
    rotated.dispose();
    await restarted.replace({
      version: 1,
      selectedProvider: 'qwen',
      selectedDocumentParser: 'qwen_ocr',
      providers: {
        qwen: {
          ...replacement().providers.qwen!,
          apiKey: Buffer.from('rotated-local-provider-key'),
          retention: 'contractual',
        },
      },
    });
    const changedPolicy = restarted.load();
    expect(changedPolicy.configurationId).not.toBe(firstConfigurationId);
    changedPolicy.dispose();
    restarted.dispose();
  });

  it('removes a secure SIGKILL-like orphan publisher file before recovering state', async () => {
    const { root } = await paths();
    const first = await openLocalAlphaProviderVault({ root });
    await first.replace(replacement());
    first.dispose();
    const orphanName = '.generation-providers.99999999.0123456789abcdef01234567.tmp';
    await writeFile(join(root, orphanName), '{"partial":', { mode: 0o600 });

    const restarted = await openLocalAlphaProviderVault({ root });

    expect(await readdir(root)).toEqual([LOCAL_ALPHA_PROVIDER_VAULT_BASENAME]);
    expect(restarted.snapshot().selectedProvider).toBe('qwen');
    restarted.dispose();
  });

  it('does not remove a matching publisher file owned by a live process', async () => {
    const { root } = await existingRoot();
    const liveName = `.generation-providers.${process.pid}.0123456789abcdef01234567.tmp`;
    await writeFile(join(root, liveName), '{"partial":', { mode: 0o600 });

    await expect(openLocalAlphaProviderVault({ root })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });
    expect(await readdir(root)).toEqual([liveName]);
  });

  it('supports all fixed providers and explicit selection replacement', async () => {
    const { root } = await paths();
    const vault = await openLocalAlphaProviderVault({ root });
    await vault.replace({
      version: 1,
      selectedProvider: 'glm',
      providers: {
        openai: provider('openai-key', 'gpt-5-mini'),
        minimax: provider('minimax-key', 'MiniMax-M2.1'),
        qwen: provider('qwen-key', 'qwen-plus'),
        glm: provider('glm-key', 'glm-4.5'),
        kimi: provider('kimi-key', 'kimi-k3'),
      },
    });

    expect(vault.snapshot().selectedProvider).toBe('glm');
    expect(Object.keys(vault.snapshot().providers)).toEqual([
      'openai',
      'minimax',
      'qwen',
      'glm',
      'kimi',
    ]);
    const selected = vault.load();
    const explicit = vault.load('minimax');
    expect(selected.provider).toBe('glm');
    expect(explicit.provider).toBe('minimax');
    selected.dispose();
    explicit.dispose();
    vault.dispose();
  });

  it('keeps chat and document-parser selections independent across restart', async () => {
    const { root } = await paths();
    const first = await openLocalAlphaProviderVault({ root });
    await first.replace({
      version: 1,
      selectedProvider: 'minimax',
      selectedDocumentParser: 'qwen_ocr',
      providers: {
        minimax: provider('minimax-key', 'MiniMax-M2.1'),
        qwen: {
          ...provider('qwen-ocr-key', 'qwen-plus'),
          approvedForFamilyData: true,
        },
      },
    });
    first.dispose();

    const restarted = await openLocalAlphaProviderVault({ root });
    expect(restarted.snapshot()).toMatchObject({
      selectedProvider: 'minimax',
      selectedDocumentParser: 'qwen_ocr',
    });
    const chatCredential = restarted.load();
    expect(chatCredential.provider).toBe('minimax');
    chatCredential.dispose();
    const qwenCredential = restarted.load('qwen');
    const qwenApiKey = qwenCredential.copyApiKey();
    expect(Buffer.from(qwenApiKey).toString('utf8')).toBe('qwen-ocr-key');
    qwenApiKey.fill(0);
    qwenCredential.dispose();
    restarted.dispose();
  });

  it('treats a canonical legacy version-1 vault as the local document pipeline', async () => {
    const { root } = await existingRoot();
    const providerFile = join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME);
    await writeFile(providerFile, '{"version":1,"selectedProvider":null,"providers":{}}\n', {
      mode: 0o600,
    });

    const vault = await openLocalAlphaProviderVault({ root });
    expect(vault.snapshot()).toEqual({
      version: 1,
      selectedProvider: null,
      selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
      providers: {},
    });

    await vault.replace({ version: 1, selectedProvider: null, providers: {} });
    expect(JSON.parse(await readFile(providerFile, 'utf8'))).toEqual({
      version: 1,
      selectedProvider: null,
      selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
      providers: {},
    });
    vault.dispose();
  });

  it('reads the canonical pre-AnythingLLM RAGFlow entry and migrates it on save', async () => {
    const { root } = await existingRoot();
    const providerFile = join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME);
    const legacy = {
      version: 1,
      selectedProvider: null,
      selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
      providers: {},
      knowledgeEngine: {
        apiKey: 'legacy-ragflow-key-do-not-echo',
        endpoint: 'http://127.0.0.1:9380',
        datasetId: 'c7ee74067a2c11efb21d0242ac120006',
      },
    };
    await writeFile(providerFile, `${JSON.stringify(legacy)}\n`, { mode: 0o600 });

    const vault = await openLocalAlphaProviderVault({ root });
    expect(vault.snapshot().knowledgeEngine).toMatchObject({
      id: 'ragflow',
      targetId: legacy.knowledgeEngine.datasetId,
    });
    const credential = vault.loadKnowledgeEngine();
    const key = credential.copyApiKey();
    expect(Buffer.from(key).toString('utf8')).toBe(legacy.knowledgeEngine.apiKey);
    key.fill(0);
    credential.dispose();

    await vault.replace({
      version: 1,
      selectedProvider: null,
      selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
      providers: {},
      knowledgeEngine: {
        id: 'anythingllm',
        apiKey: Buffer.from(KNOWLEDGE_API_KEY),
        endpoint: 'http://127.0.0.1:3001',
        targetId: KNOWLEDGE_WORKSPACE_SLUG,
      },
    });
    const persisted: unknown = JSON.parse(await readFile(providerFile, 'utf8'));
    expect(persisted).toMatchObject({
      knowledgeEngine: {
        id: 'anythingllm',
        apiKey: KNOWLEDGE_API_KEY,
        endpoint: 'http://127.0.0.1:3001',
        targetId: KNOWLEDGE_WORKSPACE_SLUG,
      },
    });
    vault.dispose();
  });

  it('never exposes API keys through snapshots, JSON, strings, or inspection wrappers', async () => {
    const { root } = await paths();
    const vault = await openLocalAlphaProviderVault({ root });
    await vault.replace(replacement());
    const credential = vault.load();

    for (const rendered of [
      JSON.stringify(vault),
      JSON.stringify(vault.snapshot()),
      String(vault),
      inspect(vault),
      JSON.stringify(credential),
      JSON.stringify(credential.snapshot()),
      String(credential),
      inspect(credential),
    ]) {
      expect(rendered).not.toContain(API_KEY);
    }
    expect(Reflect.ownKeys(credential)).not.toContain('apiKey');

    credential.dispose();
    expect(() => credential.copyApiKey()).toThrowError(LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE);
    vault.dispose();
    expect(() => vault.snapshot()).toThrowError(LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE);
  });

  it('replaces the complete file without leftovers and keeps the old file on validation failure', async () => {
    const { root } = await paths();
    const vault = await openLocalAlphaProviderVault({ root });
    await vault.replace(replacement());
    const providerFile = join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME);
    const before = await readFile(providerFile);

    await expect(
      vault.replace({
        ...replacement(),
        selectedProvider: 'glm',
      }),
    ).rejects.toMatchObject({ code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE });
    expect(await readFile(providerFile)).toEqual(before);

    await chmod(root, 0o755);
    await expect(
      vault.replace({
        version: 1,
        selectedProvider: 'minimax',
        providers: { minimax: provider('not-published-key', 'MiniMax-M2.1') },
      }),
    ).rejects.toMatchObject({ code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE });
    expect(await readFile(providerFile)).toEqual(before);
    await chmod(root, 0o700);

    await vault.replace({
      version: 1,
      selectedProvider: 'minimax',
      providers: { minimax: provider('replacement-key', 'MiniMax-M2.1') },
    });
    expect(await readdir(root)).toEqual([LOCAL_ALPHA_PROVIDER_VAULT_BASENAME]);
    expect((await readFile(providerFile, 'utf8')).includes(API_KEY)).toBe(false);
    expect(vault.snapshot().selectedProvider).toBe('minimax');
    vault.dispose();
  });

  it('fails closed for corrupt, non-canonical, oversized, and extra-file roots', async () => {
    const malformedCases = [
      '{not-json}\n',
      '{"version":2,"selectedProvider":null,"providers":{}}\n',
      '{"providers":{},"selectedProvider":null,"version":1}\n',
      '{"version":1,"selectedProvider":null,"selectedDocumentParser":"unknown","providers":{}}\n',
      '{"version":1,"selectedProvider":null,"selectedDocumentParser":"qwen_ocr","providers":{}}\n',
      '{"selectedDocumentParser":"local_pipeline","version":1,"selectedProvider":null,"providers":{}}\n',
      `${'x'.repeat(32_769)}`,
    ];

    for (const malformed of malformedCases) {
      const { root } = await existingRoot();
      await writeFile(join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME), malformed, { mode: 0o600 });
      await expect(openLocalAlphaProviderVault({ root })).rejects.toMatchObject({
        code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
      });
    }

    const { root } = await existingRoot();
    await writeFile(join(root, 'unexpected'), 'occupied', { mode: 0o600 });
    await expect(openLocalAlphaProviderVault({ root })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });
  });

  it('rejects loose root/file permissions and preserves the provider file', async () => {
    const looseRoot = await existingRoot();
    await chmod(looseRoot.root, 0o755);
    await expect(openLocalAlphaProviderVault({ root: looseRoot.root })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });

    const looseFile = await existingRoot();
    await writeFile(
      join(looseFile.root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME),
      '{"version":1,"selectedProvider":null,"providers":{}}\n',
      { mode: 0o600 },
    );
    await chmod(join(looseFile.root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME), 0o644);
    await expect(openLocalAlphaProviderVault({ root: looseFile.root })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });
  });

  it('rejects symlink roots, symlink provider files, and hard-linked provider files', async () => {
    const rootLink = await paths();
    const actualRoot = join(rootLink.parent, 'actual');
    await mkdir(actualRoot, { mode: 0o700 });
    await symlink(actualRoot, rootLink.root);
    await expect(openLocalAlphaProviderVault({ root: rootLink.root })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });

    const fileLink = await existingRoot();
    const target = join(fileLink.parent, 'target.json');
    await writeFile(target, '{"version":1,"selectedProvider":null,"providers":{}}\n', {
      mode: 0o600,
    });
    await symlink(target, join(fileLink.root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME));
    await expect(openLocalAlphaProviderVault({ root: fileLink.root })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });

    const hardLink = await paths();
    const vault = await openLocalAlphaProviderVault({ root: hardLink.root });
    await vault.replace(replacement());
    vault.dispose();
    await link(
      join(hardLink.root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME),
      join(hardLink.parent, 'provider-hard-link.json'),
    );
    await expect(openLocalAlphaProviderVault({ root: hardLink.root })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });
  });

  it('strictly rejects unknown fields, accessors, invalid key bytes, and unconfigured selection', async () => {
    const { root } = await paths();
    const vault = await openLocalAlphaProviderVault({ root });
    const cases: unknown[] = [
      { ...replacement(), extra: true },
      { version: 1, selectedProvider: 'glm', providers: {} },
      {
        version: 1,
        selectedProvider: null,
        selectedDocumentParser: 'qwen_ocr',
        providers: {},
      },
      {
        version: 1,
        selectedProvider: null,
        selectedDocumentParser: 'qwen_ocr',
        providers: { qwen: provider(API_KEY, 'qwen-plus') },
      },
      {
        version: 1,
        selectedProvider: null,
        selectedDocumentParser: 'unknown',
        providers: {},
      },
      {
        version: 1,
        selectedProvider: null,
        selectedDocumentParser: undefined,
        providers: {},
      },
      {
        version: 1,
        selectedProvider: 'qwen',
        providers: { qwen: { ...provider(API_KEY, 'qwen-plus'), extra: true } },
      },
      {
        version: 1,
        selectedProvider: 'qwen',
        providers: { qwen: provider('key with spaces', 'qwen-plus') },
      },
      {
        version: 1,
        selectedProvider: 'qwen',
        providers: {
          qwen: { ...provider(API_KEY, 'qwen-plus'), workspaceId: undefined },
        },
      },
      {
        version: 1,
        selectedProvider: 'qwen',
        providers: { qwen: provider('x'.repeat(4_097), 'qwen-plus') },
      },
      Object.defineProperty({}, 'version', { get: () => 1, enumerable: true }),
    ];

    for (const input of cases) {
      await expect(
        vault.replace(input as LocalAlphaProviderVaultReplacement),
      ).rejects.toMatchObject({ code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE });
    }
    expect(vault.snapshot()).toEqual({
      version: 1,
      selectedProvider: null,
      selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
      providers: {},
    });
    expect(() => vault.load()).toThrowError(LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE);
    vault.dispose();
  });

  it('requires an exact absolute root input and POSIX no-follow primitives', async () => {
    await expect(openLocalAlphaProviderVault({ root: 'relative' })).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });
    const inheritedInput = { root: '/tmp/vault' };
    Object.setPrototypeOf(inheritedInput, { inherited: true });
    await expect(openLocalAlphaProviderVault(inheritedInput)).rejects.toMatchObject({
      code: LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE,
    });
    expect(constants.O_NOFOLLOW).toBeTypeOf('number');
  });
});

function replacement(): LocalAlphaProviderVaultReplacement {
  return {
    version: 1,
    selectedProvider: 'qwen',
    selectedDocumentParser: 'qwen_ocr',
    providers: {
      qwen: {
        apiKey: Buffer.from(API_KEY),
        model: 'qwen-plus',
        workspaceId: 'workspace-local-alpha',
        retention: 'none',
        approvedForFamilyData: true,
      },
    },
  };
}

function provider(apiKey: string, model: string) {
  return {
    apiKey: Buffer.from(apiKey),
    model,
    retention: 'contractual' as const,
    approvedForFamilyData: false,
  };
}

async function paths(): Promise<{ parent: string; root: string }> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'parenting-provider-vault-')));
  roots.push(parent);
  return { parent, root: join(parent, 'vault') };
}

async function existingRoot(): Promise<{ parent: string; root: string }> {
  const result = await paths();
  await mkdir(result.root, { mode: 0o700 });
  return result;
}
