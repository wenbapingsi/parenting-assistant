import { TextDecoder, TextEncoder } from 'node:util';

import { z } from 'zod';
import {
  DEFAULT_SIDECAR_ENDPOINTS,
  parseSidecarEndpoints,
  type SidecarEndpoints,
} from '@parenting-assistant/config/sidecar-endpoints';
import { ReadOnlyGenerationOutputSchema } from '@parenting-assistant/contracts';
import type { createKnowledgeReadView } from './knowledge-catalog-read-view.js';

import {
  AnythingLlmKnowledgeDocumentManager,
  AnythingLlmManagedDocumentAmbiguousError,
  AnythingLlmKnowledgeProvider,
  DEFAULT_QWEN_WEB_CATALOG_MODEL,
  GOOGLE_BOOKS_CATALOG_PROVIDER_ID,
  GoogleBooksBookCatalogLookupProvider,
  OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID,
  OpenLibraryBookCatalogLookupProvider,
  QWEN_WEB_BOOK_ENRICHMENT_PROVIDER_ID,
  QWEN_WEB_TOY_CATALOG_PROVIDER_ID,
  QwenWebBookEnrichmentProvider,
  QwenWebToyCatalogLookupProvider,
  DOCLING_RAW_DOCUMENT_MODEL,
  KIMI_CHAT_COMPLETIONS_ENDPOINT,
  LOCAL_ALPHA_MAINLAND_PROVIDER_ADMIN_APPROVAL_ID,
  MAINLAND_MODEL_PROVIDER_CATALOG,
  MainlandOpenAICompatibleGenerationProvider,
  OPENAI_FAMILY_SENSITIVE_ALPHA_REVIEWED_APPROVAL_ID,
  OPENAI_RESPONSES_ENDPOINT,
  OPENAI_SYNTHETIC_APPROVED_MODEL,
  OpenAIResponsesGenerationProvider,
  ProviderOperationError,
  LOCAL_ALPHA_QWEN_RESOURCE_PHOTO_ADMIN_APPROVAL_ID,
  MAX_RESOURCE_PHOTO_BYTES,
  MAX_RESOURCE_PHOTO_TOTAL_BYTES,
  MAX_RESOURCE_PHOTOS,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_PROVIDER_ID,
  QWEN_RESOURCE_PHOTO_UNDERSTANDING_REGION,
  RESOURCE_PHOTO_MIME_TYPES,
  QwenResourcePhotoUnderstandingProvider,
  RagflowKnowledgeProvider,
  LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID,
  QwenDocumentParsingProvider,
  type DocumentParsingProvider,
  type BookCatalogLookupRequest,
  type BookCatalogLookupResult,
  type AnythingLlmManagedDocumentInspection,
  type GenerationProvider,
  type GenerationProviderDescriptor,
  type GenerationRequest,
  type GenerationResult,
  type KnowledgeRetrievalRequest,
  type KnowledgeRetrievalResult,
  type KnowledgeRetrievalProvider,
  type ResourcePhotoUnderstandingRequest,
  type ResourcePhotoUnderstandingResult,
  type ToyCatalogLookupRequest,
  type ToyCatalogLookupResult,
} from '@parenting-assistant/providers';

import {
  knowledgeBindingOrigin,
  type LocalAlphaKnowledgeEngineBinding,
  type CreateLocalAlphaKnowledgeSourceDraftInput,
  type LocalAlphaKnowledgeSourceCatalog,
  LocalAlphaKnowledgeSourceCatalogError,
  type LocalAlphaKnowledgeSourceMaterial,
  type LocalAlphaKnowledgeSourcePublicVersion,
  type LocalAlphaKnowledgeWithdrawalMaterial,
} from './local-knowledge-source-catalog.js';

import {
  LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
  LOCAL_ALPHA_DOCUMENT_PARSERS,
  LOCAL_ALPHA_GENERATION_PROVIDERS,
  LOCAL_ALPHA_DEFAULT_KNOWLEDGE_ENGINE,
  LOCAL_ALPHA_KNOWLEDGE_ENGINES,
  type LocalAlphaDocumentParser,
  type LocalAlphaGenerationProvider,
  type LocalAlphaKnowledgeEngine,
  type LocalAlphaKnowledgeEngineCredential,
  type LocalAlphaGoogleBooksCredential,
  type LocalAlphaGoogleBooksReplacementEntry,
  type LocalAlphaKnowledgeEngineReplacementEntry,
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
export const LOCAL_ALPHA_QWEN_OCR_MODEL = 'qwen3.5-ocr' as const;
export const LOCAL_ALPHA_DOCLING_MODEL = DOCLING_RAW_DOCUMENT_MODEL;
export const LOCAL_ALPHA_ANYTHINGLLM_ENDPOINT = DEFAULT_SIDECAR_ENDPOINTS.anythingllm;
export const LOCAL_ALPHA_RAGFLOW_ENDPOINT = DEFAULT_SIDECAR_ENDPOINTS.ragflow;
export const LOCAL_ALPHA_KNOWLEDGE_REQUEST_TIMEOUT_MS = 15_000 as const;
export const LOCAL_ALPHA_KNOWLEDGE_PUBLISH_TIMEOUT_MS = 120_000 as const;
export const LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS = 120_000 as const;
export const LOCAL_ALPHA_CATALOG_LOOKUP_TIMEOUT_MS = 30_000 as const;
export const LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_TIMEOUT_MS = 90_000 as const;
export const LOCAL_ALPHA_RESOURCE_PHOTO_UNDERSTANDING_OPERATION_TIMEOUT_MS = 95_000 as const;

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
  selectedDocumentParser: LocalAlphaDocumentParser;
  canManage: boolean;
  persistence: 'local_private_file';
  providers: readonly LocalAlphaProviderPublicEntry[];
  documentParsers: readonly LocalAlphaDocumentParserPublicEntry[];
}>;

export type LocalAlphaToyCatalogLookupProvider = typeof QWEN_WEB_TOY_CATALOG_PROVIDER_ID;
export type LocalAlphaBookCatalogLookupProvider =
  | typeof OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID
  | typeof GOOGLE_BOOKS_CATALOG_PROVIDER_ID
  | typeof QWEN_WEB_BOOK_ENRICHMENT_PROVIDER_ID;

export type LocalAlphaCatalogLookupPublicState = Readonly<{
  canManage: boolean;
  persistence: 'local_private_file';
  toyProviders: readonly Readonly<{
    id: LocalAlphaToyCatalogLookupProvider;
    label: string;
    available: boolean;
    configured: boolean;
    model: string | null;
    region: string;
    retention: string | null;
    sendsProductTermsToProvider: true;
  }>[];
  bookProviders: readonly Readonly<{
    id: LocalAlphaBookCatalogLookupProvider;
    label: string;
    available: boolean;
    configured: boolean;
    model: string | null;
    region: string;
    retention: string | null;
    sendsProductTermsToProvider: true;
  }>[];
}>;

export type LocalAlphaResourcePhotoUnderstandingPublicState = Readonly<{
  capability: 'resource_photo_understanding';
  available: boolean;
  configured: boolean;
  providerId: typeof QWEN_RESOURCE_PHOTO_UNDERSTANDING_PROVIDER_ID;
  label: string;
  model: typeof QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL;
  region: typeof QWEN_RESOURCE_PHOTO_UNDERSTANDING_REGION;
  retention: LocalAlphaProviderRetention | null;
  execution: 'cloud';
  sourceLeavesDevice: true;
  supportedMimeTypes: typeof RESOURCE_PHOTO_MIME_TYPES;
  maxImages: typeof MAX_RESOURCE_PHOTOS;
  maxImageBytes: typeof MAX_RESOURCE_PHOTO_BYTES;
  maxTotalBytes: typeof MAX_RESOURCE_PHOTO_TOTAL_BYTES;
  requiresExplicitConsent: true;
  usage: 'preview_only';
}>;

export type ConfigureLocalAlphaGoogleBooksInput = Readonly<{
  apiKey: string;
  approvedForCatalogLookup: true;
}>;

type KnowledgeEngineCatalogEntry = Readonly<{
  id: LocalAlphaKnowledgeEngine;
  label: string;
  endpoint: string;
  targetLabel: string;
}>;

function createKnowledgeEngineCatalog(
  endpoints: SidecarEndpoints,
): Readonly<Record<LocalAlphaKnowledgeEngine, KnowledgeEngineCatalogEntry>> {
  return Object.freeze({
    anythingllm: Object.freeze({
      id: 'anythingllm',
      label: 'AnythingLLM',
      endpoint: endpoints.anythingllm,
      targetLabel: 'Workspace Slug',
    }),
    ragflow: Object.freeze({
      id: 'ragflow',
      label: 'RAGFlow',
      endpoint: endpoints.ragflow,
      targetLabel: 'Dataset ID',
    }),
  });
}
export const LOCAL_ALPHA_KNOWLEDGE_ENGINE_CATALOG =
  createKnowledgeEngineCatalog(DEFAULT_SIDECAR_ENDPOINTS);

export type LocalAlphaKnowledgeEnginePublicState = Readonly<{
  engineId: LocalAlphaKnowledgeEngine;
  label: string;
  configured: boolean;
  canManage: boolean;
  endpoint: string;
  targetId: string | null;
  targetLabel: string;
  engines: readonly KnowledgeEngineCatalogEntry[];
  persistence: 'local_private_file';
  usage: 'conversation_and_preview';
}>;

export type LocalAlphaDocumentParserPublicEntry = Readonly<{
  id: LocalAlphaDocumentParser;
  label: string;
  selected: boolean;
  available: boolean;
  providerId: 'docling' | 'qwen' | null;
  model: typeof LOCAL_ALPHA_DOCLING_MODEL | typeof LOCAL_ALPHA_QWEN_OCR_MODEL | null;
  execution: 'local' | 'cloud';
  sourceLeavesDevice: boolean;
}>;

export type LocalAlphaProviderBinding = Readonly<{
  providerId: LocalAlphaGenerationProvider;
  /** Stable UUIDv8 for provider/model/data-handling policy; key rotation is intentionally stable. */
  configurationId: string;
  model: string;
}>;

export type BoundLocalAlphaGenerationProvider = Readonly<{
  binding: LocalAlphaProviderBinding;
  generationProvider: GenerationProvider;
}>;

export type BoundLocalAlphaDocumentParser = Readonly<{
  parserId: 'qwen_ocr';
  documentParser: DocumentParsingProvider;
}>;

export type ConfigureLocalAlphaProviderInput = Readonly<{
  providerId: LocalAlphaGenerationProvider;
  apiKey: string;
  model: string;
  workspaceId?: string;
  retention: LocalAlphaProviderRetention;
  approvedForFamilyData: true;
}>;

export type ConfigureLocalAlphaKnowledgeEngineInput = Readonly<{
  engineId: LocalAlphaKnowledgeEngine;
  apiKey: string;
  targetId: string;
  approvedForLocalKnowledge: true;
}>;

export type RetargetLocalAlphaKnowledgeEngineInput = Readonly<{
  engineId: LocalAlphaKnowledgeEngine;
  targetId: string;
  approvedForLocalKnowledge: true;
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

export const LOCAL_ALPHA_KNOWLEDGE_SOURCE_EXTERNAL_INCOMPLETE =
  'LOCAL_ALPHA_KNOWLEDGE_SOURCE_EXTERNAL_INCOMPLETE' as const;

export class LocalAlphaKnowledgeSourceExternalIncompleteError extends Error {
  readonly code = LOCAL_ALPHA_KNOWLEDGE_SOURCE_EXTERNAL_INCOMPLETE;

  constructor() {
    super(LOCAL_ALPHA_KNOWLEDGE_SOURCE_EXTERNAL_INCOMPLETE);
    this.name = 'LocalAlphaKnowledgeSourceExternalIncompleteError';
  }
}

export class LocalAlphaKnowledgeSourceRemoteAmbiguousError extends Error {
  readonly code = 'LOCAL_ALPHA_KNOWLEDGE_SOURCE_REMOTE_AMBIGUOUS' as const;

  constructor() {
    super('LOCAL_ALPHA_KNOWLEDGE_SOURCE_REMOTE_AMBIGUOUS');
    this.name = 'LocalAlphaKnowledgeSourceRemoteAmbiguousError';
  }
}

export class LocalAlphaKnowledgeTargetInUseError extends Error {
  readonly code = 'LOCAL_ALPHA_KNOWLEDGE_TARGET_IN_USE' as const;

  constructor() {
    super('LOCAL_ALPHA_KNOWLEDGE_TARGET_IN_USE');
    this.name = 'LocalAlphaKnowledgeTargetInUseError';
  }
}

type KnowledgeReadView = ReturnType<typeof createKnowledgeReadView>;
export interface LocalKnowledgeReadPort {
  snapshot(signal?: AbortSignal): Promise<KnowledgeReadView>;
  publication?(
    signal?: AbortSignal,
  ): Pick<
    LocalAlphaKnowledgeSourceCatalog,
    'publicationPreflight' | 'beginPublication' | 'completePublication'
  >;
  createDraft?(
    input: CreateLocalAlphaKnowledgeSourceDraftInput,
    signal?: AbortSignal,
  ): Promise<string>;
}

export class LocalKnowledgeReadUnavailableError extends Error {
  constructor() {
    super('Knowledge catalog read unavailable');
  }
}

/**
 * Runtime-selectable provider and mutation service for the loopback Alpha.
 * The router snapshots one credential before each outbound call; it never
 * retries with, or falls through to, another provider.
 */
export class LocalAlphaProviderAdmin implements GenerationProvider, KnowledgeRetrievalProvider {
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
  readonly sidecarEndpoints: SidecarEndpoints;
  readonly #engineCatalog: Readonly<Record<LocalAlphaKnowledgeEngine, KnowledgeEngineCatalogEntry>>;
  readonly #vault: LocalAlphaProviderVault;
  readonly #knowledgeCatalog: LocalAlphaKnowledgeSourceCatalog | undefined;
  readonly #knowledgeReader: LocalKnowledgeReadPort | undefined;
  readonly #baseOcrExecution: 'local' | 'cloud' | null;
  #snapshot: LocalAlphaProviderVaultSnapshot;
  #mutation: Promise<void> = Promise.resolve();
  #disposed = false;
  #previewCheck: { configurationId: string; verified: boolean } | undefined;

  constructor(
    vault: LocalAlphaProviderVault,
    knowledgeCatalog?: LocalAlphaKnowledgeSourceCatalog,
    knowledgeReader?: LocalKnowledgeReadPort,
    baseOcrExecution: 'local' | 'cloud' | null = null,
    sidecarEndpoints: SidecarEndpoints = DEFAULT_SIDECAR_ENDPOINTS,
  ) {
    if (!isVault(vault)) throw new TypeError('Local provider administration is invalid');
    if (knowledgeCatalog !== undefined && !isKnowledgeCatalog(knowledgeCatalog)) {
      throw new TypeError('Local knowledge source catalog is invalid');
    }
    if (
      knowledgeReader !== undefined &&
      (knowledgeCatalog !== undefined || typeof knowledgeReader?.snapshot !== 'function')
    ) {
      throw new TypeError('Local knowledge reader is invalid');
    }
    this.sidecarEndpoints = parseSidecarEndpoints({
      PA_DOCLING_ORIGIN: sidecarEndpoints.docling,
      PA_ANYTHINGLLM_ORIGIN: sidecarEndpoints.anythingllm,
      PA_RAGFLOW_ORIGIN: sidecarEndpoints.ragflow,
    });
    this.#engineCatalog = createKnowledgeEngineCatalog(this.sidecarEndpoints);
    this.#baseOcrExecution = baseOcrExecution;
    this.#knowledgeReader = knowledgeReader;
    this.#vault = vault;
    this.#knowledgeCatalog = knowledgeCatalog;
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
      selectedDocumentParser: snapshot.selectedDocumentParser,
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
      documentParsers: Object.freeze(
        LOCAL_ALPHA_DOCUMENT_PARSERS.map((id) => {
          const qwenAvailable = snapshot.providers.qwen?.approvedForFamilyData === true;
          if (id === LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER) {
            return Object.freeze({
              id,
              label: this.#baseOcrExecution === 'cloud' ? '阿里云 OCR' : '本地 OCR + 语义理解',
              selected: snapshot.selectedDocumentParser === id,
              available: this.#baseOcrExecution !== null,
              providerId: null,
              model: null,
              execution: this.#baseOcrExecution ?? ('local' as const),
              sourceLeavesDevice: this.#baseOcrExecution === 'cloud',
            });
          }
          if (id === 'docling_local') {
            return Object.freeze({
              id,
              label: '本地 Docling 文档解析',
              selected: snapshot.selectedDocumentParser === id,
              available: true,
              providerId: 'docling' as const,
              model: LOCAL_ALPHA_DOCLING_MODEL,
              execution: 'local' as const,
              sourceLeavesDevice: false,
            });
          }
          return Object.freeze({
            id,
            label: 'Qwen OCR 文档解析',
            selected: snapshot.selectedDocumentParser === id,
            available: qwenAvailable,
            providerId: 'qwen' as const,
            model: LOCAL_ALPHA_QWEN_OCR_MODEL,
            execution: 'cloud' as const,
            sourceLeavesDevice: true,
          });
        }),
      ),
    });
  }

  publicCatalogLookupState(canManage: boolean): LocalAlphaCatalogLookupPublicState {
    this.#assertActive();
    if (typeof canManage !== 'boolean') throw new TypeError('Management state is invalid');
    const qwenAvailable = this.#snapshot.providers.qwen?.approvedForFamilyData === true;
    const googleConfigured = this.#snapshot.googleBooks?.apiKeyConfigured === true;
    return Object.freeze({
      canManage,
      persistence: 'local_private_file' as const,
      toyProviders: Object.freeze([
        Object.freeze({
          id: QWEN_WEB_TOY_CATALOG_PROVIDER_ID,
          label: 'Qwen 联网玩具资料',
          available: qwenAvailable,
          configured: qwenAvailable,
          model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
          region: 'cn-beijing',
          retention: this.#snapshot.providers.qwen?.retention ?? null,
          sendsProductTermsToProvider: true as const,
        }),
      ]),
      bookProviders: Object.freeze([
        Object.freeze({
          id: OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID,
          label: 'Open Library 书目',
          available: true,
          configured: true,
          model: null,
          region: 'public-global',
          retention: 'provider_default',
          sendsProductTermsToProvider: true as const,
        }),
        Object.freeze({
          id: GOOGLE_BOOKS_CATALOG_PROVIDER_ID,
          label: 'Google Books 书目',
          available: googleConfigured,
          configured: googleConfigured,
          model: null,
          region: 'public-global',
          retention: 'provider_default',
          sendsProductTermsToProvider: true as const,
        }),
        Object.freeze({
          id: QWEN_WEB_BOOK_ENRICHMENT_PROVIDER_ID,
          label: 'Qwen 联网图书补全',
          available: qwenAvailable,
          configured: qwenAvailable,
          model: DEFAULT_QWEN_WEB_CATALOG_MODEL,
          region: 'cn-beijing',
          retention: this.#snapshot.providers.qwen?.retention ?? null,
          sendsProductTermsToProvider: true as const,
        }),
      ]),
    });
  }

  /**
   * Reports the independently usable photo-understanding capability. It is
   * backed by the approved Qwen credential but does not follow the currently
   * selected conversation model or document parser.
   */
  publicResourcePhotoUnderstandingState(): LocalAlphaResourcePhotoUnderstandingPublicState {
    this.#assertActive();
    const qwen = this.#snapshot.providers.qwen;
    const available = qwen?.approvedForFamilyData === true;
    return Object.freeze({
      capability: 'resource_photo_understanding' as const,
      available,
      configured: qwen !== undefined,
      providerId: QWEN_RESOURCE_PHOTO_UNDERSTANDING_PROVIDER_ID,
      label: 'Qwen 玩具/图书关键线索识别',
      model: QWEN_RESOURCE_PHOTO_UNDERSTANDING_MODEL,
      region: QWEN_RESOURCE_PHOTO_UNDERSTANDING_REGION,
      retention: qwen?.retention ?? null,
      execution: 'cloud' as const,
      sourceLeavesDevice: true as const,
      supportedMimeTypes: RESOURCE_PHOTO_MIME_TYPES,
      maxImages: MAX_RESOURCE_PHOTOS,
      maxImageBytes: MAX_RESOURCE_PHOTO_BYTES,
      maxTotalBytes: MAX_RESOURCE_PHOTO_TOTAL_BYTES,
      requiresExplicitConsent: true as const,
      usage: 'preview_only' as const,
    });
  }

  publicKnowledgeState(canManage: boolean): LocalAlphaKnowledgeEnginePublicState {
    this.#assertActive();
    if (typeof canManage !== 'boolean') throw new TypeError('Management state is invalid');
    const stored = this.#snapshot.knowledgeEngine;
    const engineId = stored?.id ?? LOCAL_ALPHA_DEFAULT_KNOWLEDGE_ENGINE;
    const catalog = this.#engineCatalog[engineId];
    const configured = stored?.endpoint === catalog.endpoint;
    return Object.freeze({
      engineId,
      label: catalog.label,
      configured,
      canManage,
      endpoint: catalog.endpoint,
      targetId: configured ? stored.targetId : null,
      targetLabel: catalog.targetLabel,
      engines: Object.freeze(LOCAL_ALPHA_KNOWLEDGE_ENGINES.map((id) => this.#engineCatalog[id])),
      persistence: 'local_private_file' as const,
      usage: 'conversation_and_preview' as const,
    });
  }

  get knowledgeCatalogAccess(): 'full' | 'publish' | 'drafts' | 'read' {
    if (!this.#knowledgeReader) return 'full';
    if (this.#knowledgeReader.publication) return 'publish';
    return this.#knowledgeReader.createDraft ? 'drafts' : 'read';
  }

  async readKnowledgeCollection(signal?: AbortSignal) {
    const view = await this.#readKnowledgeView(signal);
    if (view === undefined) return invalidConfiguration();
    return { sources: view.list(), managedRetrievalEnforced: view.governanceEnabled() };
  }

  publicKnowledgeSources(): readonly LocalAlphaKnowledgeSourcePublicVersion[] {
    this.#assertActive();
    if (this.#knowledgeCatalog === undefined) return invalidConfiguration();
    return this.#knowledgeCatalog.list();
  }

  managedKnowledgeRetrievalEnforced(): boolean {
    this.#assertActive();
    if (this.#knowledgeReader) throw new LocalKnowledgeReadUnavailableError();
    if (this.#knowledgeCatalog === undefined) return false;
    return this.#knowledgeCatalog.governanceEnabled();
  }

  async createKnowledgeSourceDraft(
    input: CreateLocalAlphaKnowledgeSourceDraftInput,
    signal?: AbortSignal,
  ): Promise<string> {
    this.#assertActive();
    if (this.#knowledgeReader?.createDraft) {
      return await this.#knowledgeReader.createDraft(input, signal);
    }
    return (await this.#knowledgeWriter().createDraft(input)).versionId;
  }

  async publishKnowledgeSource(
    versionId: string,
    expectedRevision: number,
    signal?: AbortSignal,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    const publication = this.#knowledgeReader?.publication?.(signal);
    const catalog = publication ?? this.#knowledgeWriter();
    return await this.#serializeMutation(async () => {
      const preflight = await catalog.publicationPreflight({
        versionId,
        expectedRevision,
      });
      const credential = this.#loadBoundKnowledgeCredential();
      let material:
        Awaited<ReturnType<LocalAlphaKnowledgeSourceCatalog['beginPublication']>> | undefined;
      let keyBytes: Uint8Array | undefined;
      try {
        const workspaceSlug = credential.targetId;
        if (
          credential.id !== 'anythingllm' ||
          (preflight.workspaceSlug !== null &&
            (preflight.workspaceSlug !== workspaceSlug ||
              knowledgeBindingOrigin(preflight) !== credential.endpoint))
        ) {
          return invalidConfiguration();
        }
        await this.#assertKnowledgeTargetCompatible(credential.id, workspaceSlug, signal);
        keyBytes = credential.copyApiKey();
        const manager = new AnythingLlmKnowledgeDocumentManager({
          apiKey: UTF8.decode(keyBytes),
          endpoint: credential.endpoint,
          workspaceSlug,
        });
        await manager.verifyWorkspace({
          timeoutMs: LOCAL_ALPHA_KNOWLEDGE_PUBLISH_TIMEOUT_MS,
          ...(signal === undefined ? {} : { signal }),
        });
        material = await catalog.beginPublication({
          origin: credential.endpoint,
          versionId,
          expectedRevision,
          workspaceSlug,
        });
        let uploaded: Awaited<ReturnType<AnythingLlmKnowledgeDocumentManager['uploadAndEmbed']>>;
        try {
          const identity = {
            fileName: material.managedFileName,
            title: material.managedTitle,
            timeoutMs: LOCAL_ALPHA_KNOWLEDGE_PUBLISH_TIMEOUT_MS,
            ...(signal === undefined ? {} : { signal }),
          };
          uploaded =
            publication && preflight.workspaceSlug !== null
              ? await manager.confirmAttachedPublication(identity)
              : await manager.uploadAndEmbed({
                  ...identity,
                  bytes: material.bytes,
                  mimeType: material.version.mimeType,
                  author: material.version.publisher,
                  description: material.description,
                  source: material.source,
                });
        } catch (error) {
          if (error instanceof AnythingLlmManagedDocumentAmbiguousError) {
            throw new LocalAlphaKnowledgeSourceRemoteAmbiguousError();
          }
          throw error;
        }
        return await catalog.completePublication({
          origin: credential.endpoint,
          versionId: material.version.versionId,
          expectedRevision: material.version.recordRevision,
          workspaceSlug: material.workspaceSlug,
          documentLocation: uploaded.location,
          documentName: uploaded.name,
          managedTitle: material.managedTitle,
        });
      } finally {
        material?.bytes.fill(0);
        keyBytes?.fill(0);
        credential.dispose();
      }
    });
  }

  async deleteKnowledgeSourceDraft(versionId: string, expectedRevision: number): Promise<void> {
    const catalog = this.#knowledgeWriter();
    await this.#serializeMutation(async () => {
      await catalog.deleteDraft({ versionId, expectedRevision });
    });
  }

  async knowledgeSourceMaterial(
    versionId: string,
    signal?: AbortSignal,
  ): Promise<LocalAlphaKnowledgeSourceMaterial> {
    await waitForMutationBarrier(this.#mutation, signal);
    const view = await this.#readKnowledgeView(signal);
    if (view === undefined) return invalidConfiguration();
    const source = await view.sourceMaterial(versionId);
    try {
      this.#assertActive();
      signal?.throwIfAborted();
      return source;
    } catch (error) {
      source.bytes.fill(0);
      throw error;
    }
  }

  async withdrawKnowledgeSource(
    versionId: string,
    expectedRevision: number,
    signal?: AbortSignal,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    const catalog = this.#knowledgeWriter();
    return await this.#serializeMutation(async () => {
      const material = await catalog.beginWithdrawal({
        versionId,
        expectedRevision,
      });
      return await this.#completeKnowledgeSourceCleanup(material, signal);
    });
  }

  async retryKnowledgeSourceCleanup(
    versionId: string,
    expectedRevision: number,
    signal?: AbortSignal,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    const catalog = this.#knowledgeWriter();
    return await this.#serializeMutation(async () => {
      const material = await catalog.withdrawalMaterial({
        versionId,
        expectedRevision,
      });
      if (
        material.version.syncState !== 'cleanup_pending' &&
        material.version.syncState !== 'cleanup_failed'
      ) {
        throw new LocalAlphaKnowledgeSourceCatalogError('not_allowed');
      }
      return await this.#completeKnowledgeSourceCleanup(material, signal);
    });
  }

  async checkKnowledgeSourceSync(
    versionId: string,
    expectedRevision: number,
    signal?: AbortSignal,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    const catalog = this.#knowledgeWriter();
    return await this.#serializeMutation(async () => {
      const material = await catalog.syncCheckMaterial({
        versionId,
        expectedRevision,
      });
      let inspection: AnythingLlmManagedDocumentInspection;
      try {
        inspection = await this.#inspectKnowledgeSource(material, signal);
      } catch {
        try {
          await this.#recordKnowledgeSourceUnavailable(versionId, expectedRevision);
        } catch {
          // A concurrent local mutation remains visible through a fresh list.
        }
        throw new LocalAlphaKnowledgeSourceExternalIncompleteError();
      }
      const syncState =
        inspection.status === 'present'
          ? inspection.attached
            ? ('indexed' as const)
            : ('remote_missing' as const)
          : inspection.status === 'missing' || inspection.status === 'recoverable'
            ? ('remote_missing' as const)
            : ('ambiguous' as const);
      return await catalog.recordSyncCheck({
        versionId,
        expectedRevision,
        syncState,
      });
    });
  }

  async rebuildKnowledgeSource(
    versionId: string,
    expectedRevision: number,
    signal?: AbortSignal,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    const catalog = this.#knowledgeWriter();
    return await this.#serializeMutation(async () => {
      const material = await catalog.rebuildMaterial({
        versionId,
        expectedRevision,
      });
      try {
        let inspection: AnythingLlmManagedDocumentInspection;
        try {
          inspection = await this.#inspectKnowledgeSource(material, signal);
        } catch (error) {
          if (error instanceof AnythingLlmManagedDocumentAmbiguousError) {
            await catalog.recordSyncCheck({
              versionId,
              expectedRevision,
              syncState: 'ambiguous',
            });
            throw new LocalAlphaKnowledgeSourceRemoteAmbiguousError();
          }
          try {
            await this.#recordKnowledgeSourceUnavailable(versionId, expectedRevision);
          } catch {
            // A fresh list remains authoritative if the local revision changed.
          }
          throw new LocalAlphaKnowledgeSourceExternalIncompleteError();
        }
        if (inspection.status === 'ambiguous' || inspection.status === 'mismatch') {
          await catalog.recordSyncCheck({
            versionId,
            expectedRevision,
            syncState: 'ambiguous',
          });
          throw new LocalAlphaKnowledgeSourceRemoteAmbiguousError();
        }
        let uploaded: Awaited<ReturnType<AnythingLlmKnowledgeDocumentManager['uploadAndEmbed']>>;
        try {
          uploaded = await this.#withAnythingLlmDocumentManager(
            material.engine,
            async (manager) =>
              await manager.uploadAndEmbed({
                bytes: material.bytes,
                fileName: material.managedFileName,
                mimeType: material.version.mimeType,
                title: material.managedTitle,
                author: material.version.publisher,
                description: material.description,
                source: material.source,
                timeoutMs: LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS,
                ...(signal === undefined ? {} : { signal }),
              }),
          );
        } catch (error) {
          if (error instanceof AnythingLlmManagedDocumentAmbiguousError) {
            await catalog.recordSyncCheck({
              versionId,
              expectedRevision,
              syncState: 'ambiguous',
            });
            throw new LocalAlphaKnowledgeSourceRemoteAmbiguousError();
          }
          try {
            await this.#recordKnowledgeSourceUnavailable(versionId, expectedRevision);
          } catch {
            // A fresh list remains authoritative if the local revision changed.
          }
          throw new LocalAlphaKnowledgeSourceExternalIncompleteError();
        }
        try {
          return await catalog.completeRebuild({
            origin: knowledgeBindingOrigin(material.engine),
            versionId,
            expectedRevision,
            workspaceSlug: material.engine.workspaceSlug,
            documentLocation: uploaded.location,
            documentName: uploaded.name,
            managedTitle: material.managedTitle,
          });
        } catch {
          // The remote upload or reattachment may already have committed.
          throw new LocalAlphaKnowledgeSourceExternalIncompleteError();
        }
      } finally {
        material.bytes.fill(0);
      }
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

  /**
   * Captures both provider identity and an independent provider instance from
   * one credential snapshot. Later admin selection changes cannot redirect an
   * in-flight conversation turn to another vendor.
   */
  async bindSelectedGenerationProvider(
    signal?: AbortSignal,
  ): Promise<BoundLocalAlphaGenerationProvider> {
    await waitForMutationBarrier(this.#mutation, signal);
    if (signal?.aborted) throw providerOperationAborted();
    this.#assertActive();
    let credential: LocalAlphaProviderCredential;
    try {
      credential = this.#vault.load();
    } catch {
      credential = invalidConfiguration();
    }
    return boundProviderFromCredential(
      credential,
      this.#previewCheck?.verified === true &&
        this.#previewCheck.configurationId === credential.configurationId,
    );
  }

  /** Resolves a stored conversation binding without consulting current selection. */
  async bindGenerationProvider(
    expectedBinding: LocalAlphaProviderBinding,
    signal?: AbortSignal,
  ): Promise<BoundLocalAlphaGenerationProvider> {
    const expected = validBinding(expectedBinding);
    await waitForMutationBarrier(this.#mutation, signal);
    if (signal?.aborted) throw providerOperationAborted();
    this.#assertActive();
    let credential: LocalAlphaProviderCredential;
    try {
      credential = this.#vault.load(expected.providerId);
    } catch {
      credential = invalidConfiguration();
    }
    if (
      credential.configurationId !== expected.configurationId ||
      credential.model !== expected.model
    ) {
      credential.dispose();
      return invalidConfiguration();
    }
    return boundProviderFromCredential(
      credential,
      this.#previewCheck?.verified === true &&
        this.#previewCheck.configurationId === credential.configurationId,
    );
  }

  async configure(input: ConfigureLocalAlphaProviderInput): Promise<void> {
    const normalized = normalizeConfiguration(input);
    await this.#serializeMutation(async () => {
      await this.#replaceState({
        selectedProvider: this.#snapshot.selectedProvider,
        selectedDocumentParser: this.#snapshot.selectedDocumentParser,
        replacement: normalized,
      });
      // The existing conversation binding survives API key rotation, compatibility evidence does not.
      if (normalized.providerId === 'qwen') this.#previewCheck = undefined;
    });
  }

  async configureGoogleBooks(input: ConfigureLocalAlphaGoogleBooksInput): Promise<void> {
    const normalized = normalizeGoogleBooksConfiguration(input);
    await this.#serializeMutation(async () => {
      await this.#replaceState({
        selectedProvider: this.#snapshot.selectedProvider,
        selectedDocumentParser: this.#snapshot.selectedDocumentParser,
        googleBooksReplacement: normalized,
      });
    });
  }

  async lookupToyCatalog(request: ToyCatalogLookupRequest): Promise<ToyCatalogLookupResult> {
    await waitForMutationBarrier(this.#mutation, request.signal);
    this.#assertActive();
    let credential: LocalAlphaProviderCredential;
    try {
      credential = this.#vault.load('qwen');
    } catch {
      return invalidConfiguration();
    }
    let keyBytes: Uint8Array | undefined;
    try {
      if (!credential.approvedForFamilyData) return invalidConfiguration();
      keyBytes = credential.copyApiKey();
      const provider = new QwenWebToyCatalogLookupProvider({
        apiKey: UTF8.decode(keyBytes),
        ...(credential.workspaceId === undefined ? {} : { workspaceId: credential.workspaceId }),
        retention: credential.retention,
      });
      return await provider.lookup(request);
    } finally {
      keyBytes?.fill(0);
      credential.dispose();
    }
  }

  async lookupBookCatalog(
    providerIdInput: LocalAlphaBookCatalogLookupProvider,
    request: BookCatalogLookupRequest,
  ): Promise<BookCatalogLookupResult> {
    const providerId = validBookCatalogProvider(providerIdInput);
    await waitForMutationBarrier(this.#mutation, request.signal);
    this.#assertActive();
    if (providerId === OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID) {
      return await new OpenLibraryBookCatalogLookupProvider().lookup(request);
    }
    if (providerId === GOOGLE_BOOKS_CATALOG_PROVIDER_ID) {
      let credential: LocalAlphaGoogleBooksCredential;
      try {
        credential = this.#vault.loadGoogleBooks();
      } catch {
        return invalidConfiguration();
      }
      let keyBytes: Uint8Array | undefined;
      try {
        keyBytes = credential.copyApiKey();
        return await new GoogleBooksBookCatalogLookupProvider({
          apiKey: UTF8.decode(keyBytes),
        }).lookup(request);
      } finally {
        keyBytes?.fill(0);
        credential.dispose();
      }
    }

    let credential: LocalAlphaProviderCredential;
    try {
      credential = this.#vault.load('qwen');
    } catch {
      return invalidConfiguration();
    }
    let keyBytes: Uint8Array | undefined;
    try {
      if (!credential.approvedForFamilyData) return invalidConfiguration();
      keyBytes = credential.copyApiKey();
      return await new QwenWebBookEnrichmentProvider({
        apiKey: UTF8.decode(keyBytes),
        ...(credential.workspaceId === undefined ? {} : { workspaceId: credential.workspaceId }),
        retention: credential.retention,
      }).lookup(request);
    } finally {
      keyBytes?.fill(0);
      credential.dispose();
    }
  }

  async understandResourcePhotos(
    request: ResourcePhotoUnderstandingRequest,
  ): Promise<ResourcePhotoUnderstandingResult> {
    await waitForMutationBarrier(this.#mutation, request.signal);
    this.#assertActive();
    let credential: LocalAlphaProviderCredential;
    try {
      credential = this.#vault.load('qwen');
    } catch {
      return invalidConfiguration();
    }
    let keyBytes: Uint8Array | undefined;
    try {
      if (!credential.approvedForFamilyData) return invalidConfiguration();
      keyBytes = credential.copyApiKey();
      const provider = new QwenResourcePhotoUnderstandingProvider({
        apiKey: UTF8.decode(keyBytes),
        ...(credential.workspaceId === undefined ? {} : { workspaceId: credential.workspaceId }),
        dataHandling: {
          mode: 'family_sensitive_alpha',
          reviewedApprovalId: LOCAL_ALPHA_QWEN_RESOURCE_PHOTO_ADMIN_APPROVAL_ID,
          region: QWEN_RESOURCE_PHOTO_UNDERSTANDING_REGION,
          retention: credential.retention,
        },
      });
      return await provider.understand(request);
    } finally {
      keyBytes?.fill(0);
      credential.dispose();
    }
  }

  async configureKnowledgeEngine(
    input: ConfigureLocalAlphaKnowledgeEngineInput,
    signal?: AbortSignal,
  ): Promise<void> {
    const normalized = normalizeKnowledgeConfiguration(input);
    await this.#serializeMutation(async () => {
      await this.#assertKnowledgeTargetCompatible(normalized.engineId, normalized.targetId, signal);
      await this.#replaceState({
        selectedProvider: this.#snapshot.selectedProvider,
        selectedDocumentParser: this.#snapshot.selectedDocumentParser,
        knowledgeReplacement: normalized,
      });
    });
  }

  async retargetKnowledgeEngine(
    input: RetargetLocalAlphaKnowledgeEngineInput,
    signal?: AbortSignal,
  ): Promise<void> {
    const normalized = normalizeKnowledgeRetarget(input);
    await this.#serializeMutation(async () => {
      await this.#assertKnowledgeTargetCompatible(normalized.engineId, normalized.targetId, signal);
      await this.#replaceState({
        selectedProvider: this.#snapshot.selectedProvider,
        selectedDocumentParser: this.#snapshot.selectedDocumentParser,
        knowledgeTargetReplacement: normalized,
      });
    });
  }

  async testKnowledgeEngine(signal?: AbortSignal): Promise<void> {
    const provider = await this.#knowledgeProvider(signal);
    await provider.retrieve({
      query: 'parenting-assistant synthetic knowledge connection test',
      limit: 1,
      classification: 'synthetic',
      correlationId: 'local-alpha-knowledge-test-v1',
      timeoutMs: LOCAL_ALPHA_KNOWLEDGE_REQUEST_TIMEOUT_MS,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async previewKnowledge(query: string, signal?: AbortSignal): Promise<KnowledgeRetrievalResult> {
    if (
      typeof query !== 'string' ||
      query.trim() !== query ||
      query.length < 1 ||
      query.length > 4_000
    ) {
      invalidConfiguration();
    }
    return await this.retrieve({
      query,
      limit: 6,
      classification: 'family_sensitive',
      correlationId: `local-alpha-knowledge-preview-${Date.now()}`,
      timeoutMs: LOCAL_ALPHA_KNOWLEDGE_REQUEST_TIMEOUT_MS,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  /** Preview and conversation use the same current governance rules and engine. */
  async retrieve(request: KnowledgeRetrievalRequest): Promise<KnowledgeRetrievalResult> {
    const before = await this.#readKnowledgeView(request.signal);
    const revision = this.#knowledgeReader ? before?.catalogRevision() : undefined;
    const provider = await this.#knowledgeProvider(request.signal);
    const result = await provider.retrieve({
      ...request,
      limit: before?.governanceEnabled() ? Math.max(request.limit, 12) : request.limit,
    });
    // A withdrawal during an engine call must take effect before its chunks reach the caller.
    const after = await this.#readKnowledgeView(request.signal);
    if (revision !== undefined && after?.catalogRevision() !== revision) {
      throw new LocalKnowledgeReadUnavailableError();
    }
    return this.#governKnowledgeResult(after, result, request.limit);
  }

  async select(providerIdInput: LocalAlphaGenerationProvider): Promise<void> {
    const providerId = validProviderId(providerIdInput);
    await this.#serializeMutation(async () => {
      const snapshot = this.#snapshot;
      const configured = snapshot.providers[providerId];
      if (configured === undefined || !configured.approvedForFamilyData) invalidConfiguration();
      await this.#replaceState({
        selectedProvider: providerId,
        selectedDocumentParser: snapshot.selectedDocumentParser,
      });
    });
  }

  async selectDocumentParser(parserIdInput: LocalAlphaDocumentParser): Promise<void> {
    const parserId = validDocumentParserId(parserIdInput);
    await this.#serializeMutation(async () => {
      const snapshot = this.#snapshot;
      if (parserId === 'qwen_ocr' && snapshot.providers.qwen?.approvedForFamilyData !== true) {
        invalidConfiguration();
      }
      await this.#replaceState({
        selectedProvider: snapshot.selectedProvider,
        selectedDocumentParser: parserId,
      });
    });
  }

  /** Captures the independently selected cloud parser and its Qwen credential. */
  async bindSelectedDocumentParser(): Promise<BoundLocalAlphaDocumentParser | null> {
    await this.#mutation;
    this.#assertActive();
    if (this.#snapshot.selectedDocumentParser !== 'qwen_ocr') return null;

    let credential: LocalAlphaProviderCredential;
    try {
      credential = this.#vault.load('qwen');
    } catch {
      return invalidConfiguration();
    }
    return boundDocumentParserFromCredential(credential);
  }

  async test(providerIdInput: LocalAlphaGenerationProvider, signal?: AbortSignal): Promise<void> {
    const providerId = validProviderId(providerIdInput);
    await waitForMutationBarrier(this.#mutation, signal);
    this.#assertActive();
    const provider = providerWithLocalRequestPolicy(
      providerId,
      providerFromCredential(this.#vault.load(providerId)),
    );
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

  /** One explicitly requested synthetic call. Household questions never establish capability. */
  async testConclusionPreview(signal?: AbortSignal): Promise<void> {
    await waitForMutationBarrier(this.#mutation, signal);
    signal?.throwIfAborted();
    this.#assertActive();
    const credential = this.#vault.load('qwen');
    const check = { configurationId: credential.configurationId, verified: false };
    this.#previewCheck = check;
    const { binding, generationProvider } = boundProviderFromCredential(credential, true);
    const expected = '一起挑一本绘本。';
    let earlyConclusion: string | undefined;
    const result = await generationProvider.generateStructured({
      schema: ReadOnlyGenerationOutputSchema,
      schemaName: 'read_only_generation_output',
      schemaVersion: '1',
      promptTemplateVersion: '32',
      classification: 'synthetic',
      correlationId: 'qwen-conclusion-probe-v1',
      systemInstructions:
        'Return a consultation with riskLevel non_health. Emit schemaVersion, intent, riskLevel, then answer. Start answer with conclusion, followed by explanation, actions, observe and escalation.',
      userInput: '合成兼容性测试。结论逐字填写“一起挑一本绘本。”，随后用两句话解释共同阅读。',
      context: {},
      timeoutMs: 8_000,
      maxOutputTokens: 512,
      onConclusionCandidate: async (text) => {
        earlyConclusion = text;
      },
      ...(signal && { signal }),
    });
    signal?.throwIfAborted();
    this.#assertActive();
    if (
      this.#previewCheck !== check ||
      earlyConclusion !== expected ||
      result.value.answer.conclusion !== expected ||
      result.value.intent !== 'consultation' ||
      result.value.riskLevel !== 'non_health' ||
      result.metadata.version !== binding.model
    ) {
      throw new ProviderOperationError(
        'PROVIDER_INVALID_OUTPUT',
        'Preview verification failed',
        false,
      );
    }
    check.verified = true;
  }

  async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
    const bound = await this.bindSelectedGenerationProvider(request.signal);
    return await bound.generationProvider.generateStructured(request);
  }

  async close(): Promise<void> {
    if (this.#disposed) return;
    await this.#mutation.catch(() => undefined);
    if (this.#disposed) return;
    this.#vault.dispose();
    this.#knowledgeCatalog?.dispose();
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

  async #serializeMutation<T>(operation: () => Promise<T>): Promise<T> {
    this.#assertActive();
    const result = this.#mutation.then(async () => {
      this.#assertActive();
      return await operation();
    });
    this.#mutation = result.then(
      () => undefined,
      () => undefined,
    );
    return await result;
  }

  async #completeKnowledgeSourceCleanup(
    material: LocalAlphaKnowledgeWithdrawalMaterial,
    signal?: AbortSignal,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    try {
      const inspection = await this.#inspectKnowledgeSource(material, signal);
      if (inspection.status !== 'present' && inspection.status !== 'missing') {
        throw new TypeError('Managed knowledge document identity is not exact');
      }
      if (inspection.status === 'present') {
        await this.#withAnythingLlmDocumentManager(material.engine, async (manager) => {
          const input = {
            location: material.engine.documentLocation,
            name: material.engine.documentName,
            title: material.engine.managedTitle,
            fileName: managedKnowledgeSourceFileName(material.version),
            timeoutMs: LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS,
            ...(signal === undefined ? {} : { signal }),
          };
          await manager.detachManagedDocument(input);
          await manager.permanentlyDeleteManagedDocument(input);
        });
      }
      return await this.#knowledgeCatalog!.completeWithdrawal({
        versionId: material.version.versionId,
        expectedRevision: material.version.recordRevision,
      });
    } catch {
      try {
        await this.#knowledgeCatalog!.failWithdrawal({
          versionId: material.version.versionId,
          expectedRevision: material.version.recordRevision,
        });
      } catch {
        // A fresh catalog read reveals whether completion committed before an
        // error; never replace the stable partial-failure result here.
      }
      throw new LocalAlphaKnowledgeSourceExternalIncompleteError();
    }
  }

  async #inspectKnowledgeSource(
    material: LocalAlphaKnowledgeWithdrawalMaterial,
    signal?: AbortSignal,
  ): Promise<AnythingLlmManagedDocumentInspection> {
    return await this.#withAnythingLlmDocumentManager(
      material.engine,
      async (manager) =>
        await manager.inspectManagedDocument({
          location: material.engine.documentLocation,
          name: material.engine.documentName,
          title: material.engine.managedTitle,
          fileName: managedKnowledgeSourceFileName(material.version),
          timeoutMs: LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS,
          ...(signal === undefined ? {} : { signal }),
        }),
    );
  }

  async #recordKnowledgeSourceUnavailable(
    versionId: string,
    expectedRevision: number,
  ): Promise<void> {
    await this.#knowledgeCatalog!.recordSyncCheck({
      versionId,
      expectedRevision,
      syncState: 'unavailable',
    });
  }

  async #withAnythingLlmDocumentManager<T>(
    binding: LocalAlphaKnowledgeEngineBinding,
    operation: (manager: AnythingLlmKnowledgeDocumentManager) => Promise<T>,
  ): Promise<T> {
    const credential = this.#loadBoundKnowledgeCredential();
    let keyBytes: Uint8Array | undefined;
    try {
      if (
        credential.id !== 'anythingllm' ||
        credential.endpoint !== knowledgeBindingOrigin(binding) ||
        credential.targetId !== binding.workspaceSlug
      )
        return invalidConfiguration();
      keyBytes = credential.copyApiKey();
      const manager = new AnythingLlmKnowledgeDocumentManager({
        apiKey: UTF8.decode(keyBytes),
        endpoint: credential.endpoint,
        workspaceSlug: binding.workspaceSlug,
      });
      return await operation(manager);
    } finally {
      keyBytes?.fill(0);
      credential.dispose();
    }
  }

  async #readKnowledgeView(signal?: AbortSignal): Promise<KnowledgeReadView | undefined> {
    this.#assertActive();
    signal?.throwIfAborted();
    if (!this.#knowledgeReader) return this.#knowledgeCatalog;
    try {
      const view = await this.#knowledgeReader.snapshot(signal);
      if (!view) throw new LocalKnowledgeReadUnavailableError();
      this.#assertActive();
      signal?.throwIfAborted();
      return view;
    } catch {
      throw new LocalKnowledgeReadUnavailableError();
    }
  }

  #knowledgeWriter(): LocalAlphaKnowledgeSourceCatalog {
    if (this.#knowledgeReader) throw new LocalAlphaKnowledgeSourceCatalogError('not_allowed');
    if (this.#knowledgeCatalog === undefined) return invalidConfiguration();
    return this.#knowledgeCatalog;
  }

  async #assertKnowledgeTargetCompatible(
    engineId: LocalAlphaKnowledgeEngine,
    targetId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const catalog = await this.#readKnowledgeView(signal);
    if (
      catalog?.allowsKnowledgeEngineTarget(engineId, targetId, this.sidecarEndpoints[engineId]) ===
      false
    ) {
      throw new LocalAlphaKnowledgeTargetInUseError();
    }
  }

  #governKnowledgeResult(
    catalog: KnowledgeReadView | undefined,
    result: KnowledgeRetrievalResult,
    limit: number,
  ): KnowledgeRetrievalResult {
    if (catalog === undefined || !catalog.governanceEnabled()) return result;
    const chunks = result.chunks
      .flatMap((chunk) => {
        if (result.provider !== 'anythingllm') return [];
        const source = catalog.resolvePublishedDocument(
          chunk.documentName,
          result.scopeId,
          this.sidecarEndpoints.anythingllm,
        );
        if (source === undefined) return [];
        return [
          Object.freeze({
            ...chunk,
            documentId: source.versionId,
            documentName: `${source.title}（${source.versionLabel}）`,
          }),
        ];
      })
      .slice(0, limit);
    return Object.freeze({ ...result, total: chunks.length, chunks: Object.freeze(chunks) });
  }

  async #replaceState(
    input: Readonly<{
      selectedProvider: LocalAlphaGenerationProvider | null;
      selectedDocumentParser: LocalAlphaDocumentParser;
      replacement?: NormalizedProviderConfiguration;
      knowledgeReplacement?: NormalizedKnowledgeConfiguration;
      knowledgeTargetReplacement?: NormalizedKnowledgeTarget;
      googleBooksReplacement?: NormalizedGoogleBooksConfiguration;
    }>,
  ): Promise<void> {
    const credentials: LocalAlphaProviderCredential[] = [];
    let knowledgeCredential: LocalAlphaKnowledgeEngineCredential | undefined;
    let googleBooksCredential: LocalAlphaGoogleBooksCredential | undefined;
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
      let knowledgeEngine: LocalAlphaKnowledgeEngineReplacementEntry | undefined;
      if (input.knowledgeReplacement !== undefined) {
        const apiKey = UTF8_ENCODER.encode(input.knowledgeReplacement.apiKey);
        keyCopies.push(apiKey);
        knowledgeEngine = Object.freeze({
          id: input.knowledgeReplacement.engineId,
          apiKey,
          endpoint: this.sidecarEndpoints[input.knowledgeReplacement.engineId],
          targetId: input.knowledgeReplacement.targetId,
        });
      } else if (input.knowledgeTargetReplacement !== undefined) {
        knowledgeCredential = this.#loadBoundKnowledgeCredential();
        if (knowledgeCredential.id !== input.knowledgeTargetReplacement.engineId) {
          return invalidConfiguration();
        }
        const apiKey = knowledgeCredential.copyApiKey();
        keyCopies.push(apiKey);
        knowledgeEngine = Object.freeze({
          id: knowledgeCredential.id,
          apiKey,
          endpoint: knowledgeCredential.endpoint,
          targetId: input.knowledgeTargetReplacement.targetId,
        });
      } else if (snapshot.knowledgeEngine !== undefined) {
        knowledgeCredential = this.#vault.loadKnowledgeEngine();
        const apiKey = knowledgeCredential.copyApiKey();
        keyCopies.push(apiKey);
        knowledgeEngine = Object.freeze({
          id: knowledgeCredential.id,
          apiKey,
          endpoint: knowledgeCredential.endpoint,
          targetId: knowledgeCredential.targetId,
        });
      }
      let googleBooks: LocalAlphaGoogleBooksReplacementEntry | undefined;
      if (input.googleBooksReplacement !== undefined) {
        const apiKey = UTF8_ENCODER.encode(input.googleBooksReplacement.apiKey);
        keyCopies.push(apiKey);
        googleBooks = Object.freeze({ apiKey });
      } else if (snapshot.googleBooks !== undefined) {
        googleBooksCredential = this.#vault.loadGoogleBooks();
        const apiKey = googleBooksCredential.copyApiKey();
        keyCopies.push(apiKey);
        googleBooks = Object.freeze({ apiKey });
      }
      this.#snapshot = await this.#vault.replace(
        Object.freeze({
          version: 1 as const,
          selectedProvider: input.selectedProvider,
          selectedDocumentParser: input.selectedDocumentParser,
          providers,
          ...(knowledgeEngine === undefined ? {} : { knowledgeEngine }),
          ...(googleBooks === undefined ? {} : { googleBooks }),
        }),
      );
    } finally {
      for (const key of keyCopies) key.fill(0);
      for (const credential of credentials) credential.dispose();
      knowledgeCredential?.dispose();
      googleBooksCredential?.dispose();
    }
  }

  #loadBoundKnowledgeCredential(): LocalAlphaKnowledgeEngineCredential {
    let credential: LocalAlphaKnowledgeEngineCredential;
    try {
      credential = this.#vault.loadKnowledgeEngine();
    } catch {
      return invalidConfiguration();
    }
    if (credential.endpoint !== this.sidecarEndpoints[credential.id]) {
      credential.dispose();
      return invalidConfiguration();
    }
    return credential;
  }

  async #knowledgeProvider(signal?: AbortSignal): Promise<KnowledgeRetrievalProvider> {
    await waitForMutationBarrier(this.#mutation, signal);
    this.#assertActive();
    const credential = this.#loadBoundKnowledgeCredential();
    let keyBytes: Uint8Array | undefined;
    try {
      keyBytes = credential.copyApiKey();
      if (credential.id === 'anythingllm') {
        return new AnythingLlmKnowledgeProvider({
          apiKey: UTF8.decode(keyBytes),
          endpoint: credential.endpoint,
          workspaceSlug: credential.targetId,
          approvedForSensitiveData: true,
        });
      }
      return new RagflowKnowledgeProvider({
        apiKey: UTF8.decode(keyBytes),
        endpoint: credential.endpoint,
        datasetId: credential.targetId,
        approvedForSensitiveData: true,
      });
    } finally {
      keyBytes?.fill(0);
      credential.dispose();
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

type NormalizedKnowledgeConfiguration = Readonly<{
  engineId: LocalAlphaKnowledgeEngine;
  apiKey: string;
  targetId: string;
}>;

type NormalizedKnowledgeTarget = Readonly<{
  engineId: LocalAlphaKnowledgeEngine;
  targetId: string;
}>;

type NormalizedGoogleBooksConfiguration = Readonly<{
  apiKey: string;
}>;

function normalizeGoogleBooksConfiguration(
  input: ConfigureLocalAlphaGoogleBooksInput,
): NormalizedGoogleBooksConfiguration {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input) ||
    Reflect.ownKeys(input).length !== 2 ||
    !Object.hasOwn(input, 'apiKey') ||
    !Object.hasOwn(input, 'approvedForCatalogLookup') ||
    typeof input.apiKey !== 'string' ||
    input.apiKey.length < 1 ||
    Buffer.byteLength(input.apiKey, 'utf8') > 4_096 ||
    !API_KEY_PATTERN.test(input.apiKey) ||
    input.approvedForCatalogLookup !== true
  ) {
    invalidConfiguration();
  }
  return Object.freeze({ apiKey: input.apiKey });
}

function validBookCatalogProvider(input: unknown): LocalAlphaBookCatalogLookupProvider {
  if (
    input !== OPEN_LIBRARY_BOOK_CATALOG_PROVIDER_ID &&
    input !== GOOGLE_BOOKS_CATALOG_PROVIDER_ID &&
    input !== QWEN_WEB_BOOK_ENRICHMENT_PROVIDER_ID
  ) {
    invalidConfiguration();
  }
  return input;
}

function normalizeKnowledgeRetarget(
  input: RetargetLocalAlphaKnowledgeEngineInput,
): NormalizedKnowledgeTarget {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input) ||
    Reflect.ownKeys(input).length !== 3 ||
    !Object.hasOwn(input, 'engineId') ||
    !Object.hasOwn(input, 'targetId') ||
    !Object.hasOwn(input, 'approvedForLocalKnowledge') ||
    typeof input.engineId !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_ENGINES.includes(input.engineId) ||
    typeof input.targetId !== 'string' ||
    !validKnowledgeTarget(input.engineId, input.targetId) ||
    input.approvedForLocalKnowledge !== true
  ) {
    invalidConfiguration();
  }
  return Object.freeze({ engineId: input.engineId, targetId: input.targetId });
}

function normalizeKnowledgeConfiguration(
  input: ConfigureLocalAlphaKnowledgeEngineInput,
): NormalizedKnowledgeConfiguration {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input) ||
    Reflect.ownKeys(input).length !== 4 ||
    !Object.hasOwn(input, 'engineId') ||
    !Object.hasOwn(input, 'apiKey') ||
    !Object.hasOwn(input, 'targetId') ||
    !Object.hasOwn(input, 'approvedForLocalKnowledge') ||
    typeof input.engineId !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_ENGINES.includes(input.engineId) ||
    typeof input.apiKey !== 'string' ||
    input.apiKey.length < 1 ||
    Buffer.byteLength(input.apiKey, 'utf8') > 4_096 ||
    !API_KEY_PATTERN.test(input.apiKey) ||
    typeof input.targetId !== 'string' ||
    !validKnowledgeTarget(input.engineId, input.targetId) ||
    input.approvedForLocalKnowledge !== true
  ) {
    invalidConfiguration();
  }
  return Object.freeze({
    engineId: input.engineId,
    apiKey: input.apiKey,
    targetId: input.targetId,
  });
}

function validKnowledgeTarget(engineId: LocalAlphaKnowledgeEngine, targetId: string): boolean {
  return engineId === 'anythingllm'
    ? /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(targetId)
    : /^[0-9a-f]{32}$/u.test(targetId);
}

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

function providerFromCredential(
  credential: LocalAlphaProviderCredential,
  preview = false,
): GenerationProvider {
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
      ...(preview && credential.provider === 'qwen' ? { qwenConclusionPreview: true } : {}),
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

function boundProviderFromCredential(
  credential: LocalAlphaProviderCredential,
  preview: boolean,
): BoundLocalAlphaGenerationProvider {
  const binding = Object.freeze({
    providerId: credential.provider,
    configurationId: credential.configurationId,
    model: credential.model,
  });
  const generationProvider = providerWithLocalRequestPolicy(
    credential.provider,
    providerFromCredential(credential, preview),
  );
  return Object.freeze({ binding, generationProvider });
}

function boundDocumentParserFromCredential(
  credential: LocalAlphaProviderCredential,
): BoundLocalAlphaDocumentParser {
  let keyBytes: Uint8Array | undefined;
  try {
    const snapshot = credential.snapshot();
    if (snapshot.provider !== 'qwen' || !snapshot.approvedForFamilyData) invalidConfiguration();
    keyBytes = credential.copyApiKey();
    const apiKey = UTF8.decode(keyBytes);
    const documentParser = new QwenDocumentParsingProvider({
      apiKey,
      ...(credential.workspaceId === undefined ? {} : { workspaceId: credential.workspaceId }),
      dataHandling: {
        mode: 'family_sensitive_alpha',
        reviewedApprovalId: LOCAL_ALPHA_QWEN_DOCUMENT_ADMIN_APPROVAL_ID,
        region: 'cn-beijing',
        retention: credential.retention,
      },
    });
    return Object.freeze({ parserId: 'qwen_ocr' as const, documentParser });
  } catch (error) {
    if (error instanceof ProviderOperationError) throw error;
    return invalidConfiguration();
  } finally {
    keyBytes?.fill(0);
    credential.dispose();
  }
}

function validBinding(value: unknown): LocalAlphaProviderBinding {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalidConfiguration();
  const candidate = value as Partial<Record<keyof LocalAlphaProviderBinding, unknown>>;
  if (
    Reflect.ownKeys(value).length !== 3 ||
    !Object.hasOwn(candidate, 'providerId') ||
    !Object.hasOwn(candidate, 'configurationId') ||
    !Object.hasOwn(candidate, 'model') ||
    typeof candidate.configurationId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      candidate.configurationId,
    ) ||
    typeof candidate.model !== 'string' ||
    !MODEL_PATTERN.test(candidate.model)
  ) {
    invalidConfiguration();
  }
  return Object.freeze({
    providerId: validProviderId(candidate.providerId),
    configurationId: candidate.configurationId,
    model: candidate.model,
  });
}

function providerWithLocalRequestPolicy(
  providerId: LocalAlphaGenerationProvider,
  provider: GenerationProvider,
): GenerationProvider {
  const minimumOutputTokens =
    providerId === 'minimax'
      ? LOCAL_ALPHA_MINIMAX_MAX_OUTPUT_TOKENS
      : providerId === 'kimi'
        ? LOCAL_ALPHA_KIMI_MAX_OUTPUT_TOKENS
        : undefined;
  return Object.freeze({
    provider: provider.provider,
    approvedForSensitiveData: provider.approvedForSensitiveData,
    ...(provider.supportsConclusionPreview === true && { supportsConclusionPreview: true }),
    descriptor: provider.descriptor,
    async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
      return await provider.generateStructured({
        ...request,
        timeoutMs: request.onConclusionCandidate
          ? Math.min(request.timeoutMs, LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS)
          : LOCAL_ALPHA_PROVIDER_REQUEST_TIMEOUT_MS,
        // MiniMax and Kimi account for model-side reasoning/protocol overhead in
        // the completion allowance. A smaller answer-presentation budget is a
        // visible-content policy, not permission to truncate the JSON envelope.
        // Preserve larger caller budgets while enforcing the known-safe floor.
        ...(minimumOutputTokens === undefined
          ? {}
          : {
              maxOutputTokens: providerTransportOutputTokens(
                request.maxOutputTokens,
                minimumOutputTokens,
              ),
            }),
      });
    },
  });
}

function providerTransportOutputTokens(requested: number | undefined, minimum: number): number {
  if (requested === undefined) return minimum;
  // Leave malformed values untouched so the provider adapter's shared input
  // validation rejects them instead of accidentally laundering them via a floor.
  if (!Number.isInteger(requested) || requested < 1 || requested > 16_384) return requested;
  return Math.max(requested, minimum);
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

function validDocumentParserId(value: unknown): LocalAlphaDocumentParser {
  if (
    typeof value !== 'string' ||
    !LOCAL_ALPHA_DOCUMENT_PARSERS.includes(value as LocalAlphaDocumentParser)
  ) {
    invalidConfiguration();
  }
  return value as LocalAlphaDocumentParser;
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

function isKnowledgeCatalog(value: unknown): value is LocalAlphaKnowledgeSourceCatalog {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).list === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).catalogRevision === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).governanceEnabled === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).createDraft === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).deleteDraft === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).sourceMaterial === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).publicationPreflight === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).beginPublication === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).completePublication === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).beginWithdrawal === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).withdrawalMaterial === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).failWithdrawal === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).completeWithdrawal === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).syncCheckMaterial === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).rebuildMaterial === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).completeRebuild === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).recordSyncCheck === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).resolvePublishedDocument === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).hasPublishedSources === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).allowsKnowledgeEngineTarget === 'function' &&
    typeof (value as LocalAlphaKnowledgeSourceCatalog).dispose === 'function'
  );
}

function managedKnowledgeSourceFileName(
  source: Pick<LocalAlphaKnowledgeSourcePublicVersion, 'versionId' | 'mimeType'>,
): string {
  const extension =
    source.mimeType === 'application/pdf'
      ? 'pdf'
      : source.mimeType === 'text/markdown'
        ? 'md'
        : 'txt';
  return `pakb-${source.versionId}.${extension}`;
}

async function waitForMutationBarrier(
  mutation: Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal === undefined) {
    await mutation;
    return;
  }
  if (signal.aborted) throw providerOperationAborted();

  let rejectForAbort: (error: ProviderOperationError) => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectForAbort = reject;
  });
  const abort = (): void => {
    rejectForAbort(providerOperationAborted());
  };
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    await Promise.race([aborted, mutation]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function providerOperationAborted(): ProviderOperationError {
  return new ProviderOperationError('PROVIDER_ABORTED', 'Provider operation was aborted', false);
}

function invalidConfiguration(): never {
  throw new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'Local provider configuration is invalid',
    false,
  );
}
