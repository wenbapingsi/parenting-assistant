import { TextDecoder, TextEncoder } from 'node:util';

import { z } from 'zod';

import {
  KIMI_CHAT_COMPLETIONS_ENDPOINT,
  LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
  MAINLAND_MODEL_PROVIDER_CATALOG,
  MainlandOpenAICompatibleGenerationProvider,
  OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
  OPENAI_RESPONSES_ENDPOINT,
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OpenAIResponsesGenerationProvider,
  ProviderOperationError,
  type GenerationProvider,
  type GenerationProviderDescriptor,
  type GenerationRequest,
  type GenerationResult,
} from '@parenting-assistant/providers';

import {
  LOCAL_ALPHA_GENERATION_PROVIDERS,
  type LocalAlphaGenerationProvider,
  type LocalAlphaProviderCredential,
  type LocalAlphaProviderReplacementEntry,
  type LocalAlphaProviderRetention,
  type LocalAlphaProviderVault,
  type LocalAlphaProviderVaultSnapshot,
} from './local-provider-vault.js';

export const LOCAL_ALPHA_PROVIDER_ADMIN_ROUTER_ID = 'local-alpha-provider-admin' as const;
export const LOCAL_ALPHA_OPENAI_REGION = 'openai-default' as const;
export const LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS = 25_000 as const;
export const LOCAL_ALPHA_MINIMAX_MAX_OUTPUT_TOKENS = 4_096 as const;
export const LOCAL_ALPHA_KIMI_MAX_OUTPUT_TOKENS = 4_096 as const;

type ProviderCatalogEntry = Readonly<{
  id: LocalAlphaGenerationProvider;
  label: string;
  endpoint: string;
  defaultModel: string;
  modelEditable: boolean;
  workspaceRequired: boolean;
}>;

export const LOCAL_ALPHA_PROVIDER_CATALOG: Readonly<
  Record<LocalAlphaGenerationProvider, ProviderCatalogEntry>
> = Object.freeze({
  openai: Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    endpoint: OPENAI_RESPONSES_ENDPOINT,
    defaultModel: OPENAI_SYNTHETIC_APPROVED_MODEL,
    modelEditable: false,
    workspaceRequired: false,
  }),
  minimax: catalogEntry('minimax'),
  qwen: Object.freeze({ ...catalogEntry('qwen'), workspaceRequired: true }),
  glm: catalogEntry('glm'),
  kimi: Object.freeze({ ...catalogEntry('kimi'), endpoint: KIMI_CHAT_COMPLETIONS_ENDPOINT }),
});

export type LocalAlphaProviderPublicEntry = Readonly<{
  id: LocalAlphaGenerationProvider;
  label: string;
  configured: boolean;
  selected: boolean;
  model: string;
  defaultModel: string;
  modelEditable: boolean;
  /** Historical API name: true means the optional Qwen workspace field is supported. */
  workspaceRequired: boolean;
  retention: LocalAlphaProviderRetention | null;
  workspaceId: string | null;
}>;

export type LocalAlphaProviderPublicState = Readonly<{
  selectedProvider: LocalAlphaGenerationProvider | null;
  canManage: boolean;
  persistence: 'local_private_file';
  providers: readonly LocalAlphaProviderPublicEntry[];
}>;

export type ConfigureLocalAlphaProviderInput = Readonly<{
  providerId: LocalAlphaGenerationProvider;
  apiKey: string;
  model: string;
  workspaceId?: string;
  retention: LocalAlphaProviderRetention;
  approvedForFamilyData: true;
}>;

const TEST_RESULT_SCHEMA = z
  .object({
    schemaVersion: z.literal('1'),
    intent: z.literal('consultation'),
    riskLevel: z.literal('non_health'),
    answer: z
      .object({
        conclusion: z.string().trim().min(1).max(64),
        explanation: z.null(),
        actions: z.array(z.string()).length(0),
        observe: z.array(z.string()).length(0),
        escalation: z.null(),
      })
      .strict(),
  })
  .strict();
const API_KEY_PATTERN = /^[\x21-\x7E]+$/u;
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;
const WORKSPACE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const PROVIDER_ADMIN_STATES = new WeakSet<LocalAlphaProviderAdmin>();
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const UTF8_ENCODER = new TextEncoder();

/**
 * Runtime-selectable provider and mutation service for the loopback Alpha.
 * The router snapshots one credential before each outbound call; it never
 * retries with, or falls through to, another provider.
 */
export class LocalAlphaProviderAdmin implements GenerationProvider {
  readonly provider = LOCAL_ALPHA_PROVIDER_ADMIN_ROUTER_ID;
  readonly approvedForSensitiveData = true;
  readonly descriptor: GenerationProviderDescriptor = Object.freeze({
    provider: LOCAL_ALPHA_PROVIDER_ADMIN_ROUTER_ID,
    model: 'selected-at-request',
    modelVersion: '1',
    region: 'local-private-vault',
    retention: 'none',
    approvalPolicyId: LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
  });
  readonly #vault: LocalAlphaProviderVault;
  #snapshot: LocalAlphaProviderVaultSnapshot;
  #mutation: Promise<void> = Promise.resolve();
  #disposed = false;

  constructor(vault: LocalAlphaProviderVault) {
    if (!isVault(vault)) throw new TypeError('Local provider administration is invalid');
    this.#vault = vault;
    this.#snapshot = vault.snapshot();
    PROVIDER_ADMIN_STATES.add(this);
    Object.freeze(this);
  }

  publicState(canManage: boolean): LocalAlphaProviderPublicState {
    this.#assertActive();
    if (typeof canManage !== 'boolean') throw new TypeError('Management state is invalid');
    const snapshot = this.#snapshot;
    return Object.freeze({
      selectedProvider: snapshot.selectedProvider,
      canManage,
      persistence: 'local_private_file' as const,
      providers: Object.freeze(
        LOCAL_ALPHA_GENERATION_PROVIDERS.map((id) => {
          const catalog = LOCAL_ALPHA_PROVIDER_CATALOG[id];
          const configured = snapshot.providers[id];
          return Object.freeze({
            id,
            label: catalog.label,
            configured: configured !== undefined,
            selected: snapshot.selectedProvider === id,
            model: configured?.model ?? catalog.defaultModel,
            defaultModel: catalog.defaultModel,
            modelEditable: catalog.modelEditable,
            workspaceRequired: catalog.workspaceRequired,
            retention: configured?.retention ?? null,
            workspaceId: configured?.workspaceId ?? null,
          });
        }),
      ),
    });
  }

  async readyForGeneration(): Promise<boolean> {
    await this.#mutation;
    this.#assertActive();
    const snapshot = this.#snapshot;
    return (
      snapshot.selectedProvider !== null &&
      snapshot.providers[snapshot.selectedProvider]?.approvedForFamilyData === true
    );
  }

  async configure(input: ConfigureLocalAlphaProviderInput): Promise<void> {
    const normalized = normalizeConfiguration(input);
    await this.#serializeMutation(async () => {
      await this.#replaceState({
        selectedProvider: this.#snapshot.selectedProvider,
        replacement: normalized,
      });
    });
  }

  async select(providerIdInput: LocalAlphaGenerationProvider): Promise<void> {
    const providerId = validProviderId(providerIdInput);
    await this.#serializeMutation(async () => {
      const snapshot = this.#snapshot;
      const configured = snapshot.providers[providerId];
      if (configured === undefined || !configured.approvedForFamilyData) invalidConfiguration();
      await this.#replaceState({ selectedProvider: providerId });
    });
  }

  async test(providerIdInput: LocalAlphaGenerationProvider, signal?: AbortSignal): Promise<void> {
    const providerId = validProviderId(providerIdInput);
    await this.#mutation;
    this.#assertActive();
    const provider = providerFromCredential(this.#vault.load(providerId));
    await provider.generateStructured({
      schema: TEST_RESULT_SCHEMA,
      systemInstructions: [
        'Return a synthetic connectivity acknowledgement using the complete Alpha response shape.',
        'Return exactly this JSON and no other text:',
        '{"schemaVersion":"1","intent":"consultation","riskLevel":"non_health","answer":{"conclusion":"ok","explanation":null,"actions":[],"observe":[],"escalation":null}}',
      ].join('\n'),
      userInput: 'This is a synthetic connection test and contains no family data.',
      context: Object.freeze({}),
      classification: 'synthetic',
      correlationId: 'local-alpha-provider-test-v1',
      requestId: 'local-alpha-provider-test-v1',
      schemaName: 'provider_connection_test',
      schemaVersion: '1',
      promptTemplateVersion: '1',
      timeoutMs: LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS,
      maxOutputTokens: 1_024,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
    await this.#mutation;
    this.#assertActive();
    let credential: LocalAlphaProviderCredential;
    try {
      credential = this.#vault.load();
    } catch {
      credential = invalidConfiguration();
    }
    const providerId = credential.provider;
    const provider = providerFromCredential(credential);
    return await provider.generateStructured({
      ...request,
      timeoutMs: LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS,
      ...(request.maxOutputTokens === undefined
        ? providerId === 'minimax'
          ? { maxOutputTokens: LOCAL_ALPHA_MINIMAX_MAX_OUTPUT_TOKENS }
          : providerId === 'kimi'
            ? { maxOutputTokens: LOCAL_ALPHA_KIMI_MAX_OUTPUT_TOKENS }
            : {}
        : {}),
    });
  }

  async close(): Promise<void> {
    if (this.#disposed) return;
    await this.#mutation.catch(() => undefined);
    if (this.#disposed) return;
    this.#vault.dispose();
    this.#disposed = true;
  }

  static isRuntimeInstance(value: unknown): value is LocalAlphaProviderAdmin {
    return (
      typeof value === 'object' &&
      value !== null &&
      Object.getPrototypeOf(value) === LocalAlphaProviderAdmin.prototype &&
      Object.isFrozen(value) &&
      PROVIDER_ADMIN_STATES.has(value as LocalAlphaProviderAdmin)
    );
  }

  async #serializeMutation(operation: () => Promise<void>): Promise<void> {
    this.#assertActive();
    const result = this.#mutation.then(async () => {
      this.#assertActive();
      await operation();
    });
    this.#mutation = result.catch(() => undefined);
    return await result;
  }

  async #replaceState(
    input: Readonly<{
      selectedProvider: LocalAlphaGenerationProvider | null;
      replacement?: NormalizedProviderConfiguration;
    }>,
  ): Promise<void> {
    const credentials: LocalAlphaProviderCredential[] = [];
    const keyCopies: Uint8Array[] = [];
    try {
      const snapshot = this.#snapshot;
      const providers: Partial<
        Record<LocalAlphaGenerationProvider, LocalAlphaProviderReplacementEntry>
      > = {};
      for (const providerId of LOCAL_ALPHA_GENERATION_PROVIDERS) {
        if (providerId === input.replacement?.providerId) {
          const apiKey = UTF8_ENCODER.encode(input.replacement.apiKey);
          keyCopies.push(apiKey);
          providers[providerId] = Object.freeze({
            apiKey,
            model: input.replacement.model,
            ...(input.replacement.workspaceId === undefined
              ? {}
              : { workspaceId: input.replacement.workspaceId }),
            retention: input.replacement.retention,
            approvedForFamilyData: true,
          });
          continue;
        }
        if (snapshot.providers[providerId] === undefined) continue;
        const credential = this.#vault.load(providerId);
        credentials.push(credential);
        const apiKey = credential.copyApiKey();
        keyCopies.push(apiKey);
        providers[providerId] = Object.freeze({
          apiKey,
          model: credential.model,
          ...(credential.workspaceId === undefined ? {} : { workspaceId: credential.workspaceId }),
          retention: credential.retention,
          approvedForFamilyData: credential.approvedForFamilyData,
        });
      }
      this.#snapshot = await this.#vault.replace(
        Object.freeze({ version: 1 as const, selectedProvider: input.selectedProvider, providers }),
      );
    } finally {
      for (const key of keyCopies) key.fill(0);
      for (const credential of credentials) credential.dispose();
    }
  }

  #assertActive(): void {
    if (this.#disposed) throw new TypeError('Local provider administration is unavailable');
  }
}

type NormalizedProviderConfiguration = Readonly<{
  providerId: LocalAlphaGenerationProvider;
  apiKey: string;
  model: string;
  workspaceId?: string;
  retention: LocalAlphaProviderRetention;
}>;

function normalizeConfiguration(
  input: ConfigureLocalAlphaProviderInput,
): NormalizedProviderConfiguration {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) invalidConfiguration();
  const keys = Reflect.ownKeys(input);
  if (
    keys.some(
      (key) =>
        typeof key !== 'string' ||
        ![
          'providerId',
          'apiKey',
          'model',
          'workspaceId',
          'retention',
          'approvedForFamilyData',
        ].includes(key),
    ) ||
    !Object.hasOwn(input, 'providerId') ||
    !Object.hasOwn(input, 'apiKey') ||
    !Object.hasOwn(input, 'model') ||
    !Object.hasOwn(input, 'retention') ||
    !Object.hasOwn(input, 'approvedForFamilyData')
  ) {
    invalidConfiguration();
  }
  const providerId = validProviderId(input.providerId);
  if (
    typeof input.apiKey !== 'string' ||
    input.apiKey.length < 1 ||
    Buffer.byteLength(input.apiKey, 'utf8') > 4_096 ||
    !API_KEY_PATTERN.test(input.apiKey) ||
    typeof input.model !== 'string' ||
    input.model.length < 1 ||
    input.model.length > 128 ||
    !MODEL_PATTERN.test(input.model) ||
    input.model !== LOCAL_ALPHA_PROVIDER_CATALOG[providerId].defaultModel ||
    (input.retention !== 'none' && input.retention !== 'contractual') ||
    input.approvedForFamilyData !== true
  ) {
    invalidConfiguration();
  }
  if (
    input.workspaceId !== undefined &&
    (providerId !== 'qwen' || !WORKSPACE_PATTERN.test(input.workspaceId))
  ) {
    invalidConfiguration();
  }
  return Object.freeze({
    providerId,
    apiKey: input.apiKey,
    model: input.model,
    ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
    retention: input.retention,
  });
}

function providerFromCredential(credential: LocalAlphaProviderCredential): GenerationProvider {
  let keyBytes: Uint8Array | undefined;
  try {
    const snapshot = credential.snapshot();
    if (!snapshot.approvedForFamilyData) invalidConfiguration();
    keyBytes = credential.copyApiKey();
    const apiKey = UTF8.decode(keyBytes);
    if (credential.provider === 'openai') {
      if (credential.model !== OPENAI_SYNTHETIC_APPROVED_MODEL) invalidConfiguration();
      return new OpenAIResponsesGenerationProvider({
        apiKey,
        model: OPENAI_SYNTHETIC_APPROVED_MODEL,
        dataHandling: {
          mode: 'family_sensitive_alpha',
          reviewedApprovalId: OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
          region: LOCAL_ALPHA_OPENAI_REGION,
          retention: credential.retention,
        },
      });
    }
    const catalog = MAINLAND_MODEL_PROVIDER_CATALOG[credential.provider];
    return new MainlandOpenAICompatibleGenerationProvider({
      providerId: credential.provider,
      apiKey,
      model: credential.model,
      ...(credential.provider === 'qwen' && credential.workspaceId !== undefined
        ? { qwenWorkspaceId: credential.workspaceId }
        : {}),
      dataHandling: {
        mode: 'family_sensitive_alpha',
        reviewedApprovalId: LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
        region: catalog.region,
        retention: credential.retention,
      },
    } as ConstructorParameters<typeof MainlandOpenAICompatibleGenerationProvider>[0]);
  } catch (error) {
    if (error instanceof ProviderOperationError) throw error;
    return invalidConfiguration();
  } finally {
    keyBytes?.fill(0);
    credential.dispose();
  }
}

function catalogEntry(
  providerId: Exclude<LocalAlphaGenerationProvider, 'openai'>,
): ProviderCatalogEntry {
  const source = MAINLAND_MODEL_PROVIDER_CATALOG[providerId];
  return Object.freeze({
    id: providerId,
    label: source.displayName,
    endpoint: source.endpoint,
    defaultModel: source.defaultModel,
    modelEditable: false,
    workspaceRequired: false,
  });
}

function validProviderId(value: unknown): LocalAlphaGenerationProvider {
  if (
    typeof value !== 'string' ||
    !LOCAL_ALPHA_GENERATION_PROVIDERS.includes(value as LocalAlphaGenerationProvider)
  ) {
    invalidConfiguration();
  }
  return value as LocalAlphaGenerationProvider;
}

function isVault(value: unknown): value is LocalAlphaProviderVault {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LocalAlphaProviderVault).load === 'function' &&
    typeof (value as LocalAlphaProviderVault).snapshot === 'function' &&
    typeof (value as LocalAlphaProviderVault).replace === 'function' &&
    typeof (value as LocalAlphaProviderVault).dispose === 'function'
  );
}

function invalidConfiguration(): never {
  throw new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Local provider configuration is invalid',
    false,
  );
}
