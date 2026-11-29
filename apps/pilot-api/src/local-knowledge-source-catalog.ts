import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  unlink,
} from 'node:fs/promises';
import { basename, extname, isAbsolute, join, normalize } from 'node:path';
import { TextDecoder } from 'node:util';

import { z } from 'zod';

import {
  DEFAULT_SIDECAR_ENDPOINTS,
  isSidecarOrigin,
} from '@parenting-assistant/config/sidecar-endpoints';
import { MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES } from '@parenting-assistant/providers';

export const LOCAL_ALPHA_KNOWLEDGE_CATALOG_ERROR_CODE =
  'LOCAL_ALPHA_KNOWLEDGE_CATALOG_INVALID' as const;
export type LocalAlphaKnowledgeSourceCatalogErrorReason =
  'invalid' | 'duplicate_version' | 'stale_revision' | 'not_found' | 'not_allowed';
export const LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES = Object.freeze([
  'official_standard',
  'clinical_guideline',
  'parenting_method',
  'research_review',
  'other',
] as const);
export const LOCAL_ALPHA_KNOWLEDGE_SOURCE_STATUSES = Object.freeze([
  'draft',
  'published',
  'superseded',
  'withdrawn',
] as const);
export const LOCAL_ALPHA_KNOWLEDGE_LIVE_SYNC_STATES = Object.freeze([
  'indexed',
  'remote_missing',
  'ambiguous',
  'unavailable',
] as const);
export const LOCAL_ALPHA_KNOWLEDGE_CLEANUP_STATES = Object.freeze([
  'cleanup_pending',
  'cleanup_failed',
  'cleanup_complete',
] as const);
export const LOCAL_ALPHA_KNOWLEDGE_PUBLISH_STATES = Object.freeze(['publish_pending'] as const);
export const LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES = Object.freeze([
  'application/pdf',
  'text/markdown',
  'text/plain',
] as const);

const CATALOG_BASENAME = 'catalog.json';
const OBJECTS_BASENAME = 'objects';
const LEGACY_CATALOG_VERSION = 1 as const;
const CATALOG_VERSION = 2 as const;
const MAX_SOURCE_VERSIONS = 256;
export const MAX_CATALOG_BYTES = 1 * 1_024 * 1_024;
const SOURCE_KEY_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/u;
const WORKSPACE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const VERSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const OBJECT_NAME_PATTERN = /^[0-9a-f]{64}\.(?:pdf|md|txt)$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const MANAGED_TITLE_PREFIX = '[PAKB:';
const UTF8 = new TextDecoder('utf-8', { fatal: true });

// Historical bindings used the fixed AnythingLLM origin. Keep that representation for default deployments.
export function knowledgeBindingOrigin(binding: { origin?: string | undefined }): string {
  return binding.origin ?? DEFAULT_SIDECAR_ENDPOINTS.anythingllm;
}

function nonDefaultOrigin(origin?: string) {
  return origin === undefined || origin === DEFAULT_SIDECAR_ENDPOINTS.anythingllm ? {} : { origin };
}

const engineBindingSchema = z
  .object({
    provider: z.literal('anythingllm'),
    origin: z.string().refine(isSidecarOrigin).optional(),
    workspaceSlug: z.string().trim().regex(WORKSPACE_SLUG_PATTERN),
    documentLocation: z.string().trim().min(1).max(2_048),
    documentName: z.string().trim().min(1).max(2_048),
    managedTitle: z.string().trim().min(1).max(1_024),
    publishedAt: z.string().datetime({ offset: true }),
  })
  .strict();

const publishAttemptSchema = z
  .object({
    provider: z.literal('anythingllm'),
    origin: z.string().refine(isSidecarOrigin).optional(),
    workspaceSlug: z.string().trim().regex(WORKSPACE_SLUG_PATTERN),
    managedFileName: z.string().trim().min(1).max(255),
    managedTitle: z.string().trim().min(1).max(1_024),
    startedAt: z.string().datetime({ offset: true }),
  })
  .strict();

const legacySourceVersionSchema = z
  .object({
    versionId: z.string().regex(VERSION_ID_PATTERN),
    sourceKey: z.string().regex(SOURCE_KEY_PATTERN),
    sourceType: z.enum(LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES),
    title: z.string().trim().min(1).max(512),
    versionLabel: z.string().trim().min(1).max(128),
    publisher: z.string().trim().min(1).max(256),
    documentNumber: z.string().trim().min(1).max(128).nullable(),
    publishedOn: z.string().regex(DATE_PATTERN).nullable(),
    effectiveOn: z.string().regex(DATE_PATTERN).nullable(),
    sourceUrl: z.string().trim().min(1).max(2_048).nullable(),
    status: z.enum(['draft', 'published', 'superseded']),
    contentSha256: z.string().regex(SHA256_PATTERN),
    objectName: z.string().regex(OBJECT_NAME_PATTERN),
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.enum(LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES),
    sizeBytes: z.number().int().min(1).max(MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES),
    createdAt: z.string().datetime({ offset: true }),
    engine: engineBindingSchema.nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if ((value.status === 'draft') !== (value.engine === null)) {
      context.addIssue({ code: 'custom', message: 'Knowledge source state is invalid' });
    }
    if (!value.objectName.startsWith(value.contentSha256)) {
      context.addIssue({ code: 'custom', message: 'Knowledge source object is invalid' });
    }
  });

const legacyCatalogSchema = z
  .object({
    version: z.literal(LEGACY_CATALOG_VERSION),
    sources: z.array(legacySourceVersionSchema).max(MAX_SOURCE_VERSIONS),
  })
  .strict();

const syncStateSchema = z
  .enum([
    ...LOCAL_ALPHA_KNOWLEDGE_PUBLISH_STATES,
    ...LOCAL_ALPHA_KNOWLEDGE_LIVE_SYNC_STATES,
    ...LOCAL_ALPHA_KNOWLEDGE_CLEANUP_STATES,
  ])
  .nullable();

const sourceVersionSchema = z
  .object({
    versionId: z.string().regex(VERSION_ID_PATTERN),
    sourceKey: z.string().regex(SOURCE_KEY_PATTERN),
    sourceType: z.enum(LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES),
    title: z.string().trim().min(1).max(512),
    versionLabel: z.string().trim().min(1).max(128),
    publisher: z.string().trim().min(1).max(256),
    documentNumber: z.string().trim().min(1).max(128).nullable(),
    publishedOn: z.string().regex(DATE_PATTERN).nullable(),
    effectiveOn: z.string().regex(DATE_PATTERN).nullable(),
    sourceUrl: z.string().trim().min(1).max(2_048).nullable(),
    status: z.enum(LOCAL_ALPHA_KNOWLEDGE_SOURCE_STATUSES),
    recordRevision: z.number().int().min(1),
    sourceAvailable: z.boolean(),
    syncState: syncStateSchema,
    lastSyncAt: z.string().datetime({ offset: true }).nullable(),
    contentSha256: z.string().regex(SHA256_PATTERN),
    objectName: z.string().regex(OBJECT_NAME_PATTERN).nullable(),
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.enum(LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES),
    sizeBytes: z.number().int().min(1).max(MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES),
    createdAt: z.string().datetime({ offset: true }),
    engine: engineBindingSchema.nullable(),
    publishAttempt: publishAttemptSchema.nullable().default(null),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.objectName !== null && !value.objectName.startsWith(value.contentSha256)) {
      context.addIssue({ code: 'custom', message: 'Knowledge source object is invalid' });
    }
    if (value.status === 'draft') {
      const ordinaryDraft =
        value.publishAttempt === null && value.syncState === null && value.lastSyncAt === null;
      const pendingPublication =
        value.publishAttempt !== null &&
        value.syncState === 'publish_pending' &&
        value.lastSyncAt === value.publishAttempt.startedAt &&
        value.publishAttempt.managedFileName === managedFileNameFor(value) &&
        value.publishAttempt.managedTitle === managedTitleFor(value);
      if (
        value.engine !== null ||
        (!ordinaryDraft && !pendingPublication) ||
        !value.sourceAvailable ||
        value.objectName === null
      ) {
        context.addIssue({ code: 'custom', message: 'Knowledge draft state is invalid' });
      }
      return;
    }
    if (value.engine === null || value.publishAttempt !== null) {
      context.addIssue({ code: 'custom', message: 'Knowledge source engine is missing' });
      return;
    }
    if (value.status === 'published' || value.status === 'superseded') {
      if (
        value.syncState === null ||
        !LOCAL_ALPHA_KNOWLEDGE_LIVE_SYNC_STATES.includes(
          value.syncState as LocalAlphaKnowledgeLiveSyncState,
        ) ||
        !value.sourceAvailable ||
        value.objectName === null
      ) {
        context.addIssue({ code: 'custom', message: 'Published knowledge state is invalid' });
      }
      return;
    }
    if (
      value.syncState === null ||
      !LOCAL_ALPHA_KNOWLEDGE_CLEANUP_STATES.includes(
        value.syncState as LocalAlphaKnowledgeCleanupState,
      )
    ) {
      context.addIssue({ code: 'custom', message: 'Knowledge cleanup state is invalid' });
      return;
    }
    if (value.syncState === 'cleanup_complete') {
      if (value.sourceAvailable || value.objectName !== null) {
        context.addIssue({ code: 'custom', message: 'Knowledge tombstone state is invalid' });
      }
    } else if (!value.sourceAvailable || value.objectName === null) {
      context.addIssue({ code: 'custom', message: 'Knowledge withdrawal state is invalid' });
    }
  });

const catalogSchema = z
  .object({
    version: z.literal(CATALOG_VERSION),
    catalogRevision: z.number().int().min(0),
    governanceEnabled: z.boolean(),
    sources: z.array(sourceVersionSchema).max(MAX_SOURCE_VERSIONS),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      !value.governanceEnabled &&
      value.sources.some(
        (source) => source.status !== 'draft' || source.syncState === 'publish_pending',
      )
    ) {
      context.addIssue({ code: 'custom', message: 'Knowledge governance latch is invalid' });
    }
  });

type LegacyCatalog = z.infer<typeof legacyCatalogSchema>;
type StoredEngineBinding = z.infer<typeof engineBindingSchema>;
export type StoredSourceVersion = z.infer<typeof sourceVersionSchema>;
export type StoredCatalog = z.infer<typeof catalogSchema>;

export type LocalAlphaKnowledgeSourceType = (typeof LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES)[number];
export type LocalAlphaKnowledgeSourceStatus =
  (typeof LOCAL_ALPHA_KNOWLEDGE_SOURCE_STATUSES)[number];
export type LocalAlphaKnowledgeMimeType = (typeof LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES)[number];
export type LocalAlphaKnowledgeLiveSyncState =
  (typeof LOCAL_ALPHA_KNOWLEDGE_LIVE_SYNC_STATES)[number];
export type LocalAlphaKnowledgeCleanupState = (typeof LOCAL_ALPHA_KNOWLEDGE_CLEANUP_STATES)[number];
export type LocalAlphaKnowledgePublishState = (typeof LOCAL_ALPHA_KNOWLEDGE_PUBLISH_STATES)[number];
export type LocalAlphaKnowledgeSyncState =
  | LocalAlphaKnowledgePublishState
  | LocalAlphaKnowledgeLiveSyncState
  | LocalAlphaKnowledgeCleanupState;

export type LocalAlphaKnowledgeSourcePublicVersion = Readonly<{
  versionId: string;
  sourceKey: string;
  sourceType: LocalAlphaKnowledgeSourceType;
  title: string;
  versionLabel: string;
  publisher: string;
  documentNumber: string | null;
  publishedOn: string | null;
  effectiveOn: string | null;
  sourceUrl: string | null;
  status: LocalAlphaKnowledgeSourceStatus;
  recordRevision: number;
  sourceAvailable: boolean;
  syncState: LocalAlphaKnowledgeSyncState | null;
  lastSyncAt: string | null;
  contentSha256: string;
  fileName: string;
  mimeType: LocalAlphaKnowledgeMimeType;
  sizeBytes: number;
  createdAt: string;
  engine: Readonly<{
    provider: 'anythingllm';
    workspaceSlug: string;
    publishedAt: string;
  }> | null;
}>;

export type LocalAlphaKnowledgeEngineBinding = Readonly<{
  origin?: string | undefined;
  provider: 'anythingllm';
  workspaceSlug: string;
  documentLocation: string;
  documentName: string;
  managedTitle: string;
  publishedAt: string;
}>;

export type CreateLocalAlphaKnowledgeSourceDraftInput = Readonly<{
  sourceKey: string;
  sourceType: LocalAlphaKnowledgeSourceType;
  title: string;
  versionLabel: string;
  publisher: string;
  documentNumber?: string;
  publishedOn?: string;
  effectiveOn?: string;
  sourceUrl?: string;
  fileName: string;
  mimeType: LocalAlphaKnowledgeMimeType;
  bytes: Uint8Array;
  approvedForKnowledge: true;
}>;

export type LocalAlphaKnowledgeSourceMaterial = Readonly<{
  version: LocalAlphaKnowledgeSourcePublicVersion;
  fileName: string;
  mimeType: LocalAlphaKnowledgeMimeType;
  bytes: Uint8Array;
}>;

export type LocalAlphaKnowledgePublicationMaterial = Readonly<{
  version: LocalAlphaKnowledgeSourcePublicVersion;
  bytes: Uint8Array;
  managedFileName: string;
  managedTitle: string;
  description: string;
  source: string;
  workspaceSlug: string;
}>;

export type LocalAlphaKnowledgePublicationPreflight = Readonly<{
  origin?: string | undefined;
  version: LocalAlphaKnowledgeSourcePublicVersion;
  workspaceSlug: string | null;
}>;

export type LocalAlphaKnowledgeRebuildMaterial = LocalAlphaKnowledgePublicationMaterial &
  Readonly<{ engine: LocalAlphaKnowledgeEngineBinding }>;

export type LocalAlphaKnowledgeWithdrawalMaterial = Readonly<{
  version: LocalAlphaKnowledgeSourcePublicVersion;
  engine: LocalAlphaKnowledgeEngineBinding;
}>;

export type LocalAlphaKnowledgeSyncCheckMaterial = LocalAlphaKnowledgeWithdrawalMaterial;

export type CompleteLocalAlphaKnowledgePublicationInput = Readonly<{
  origin?: string | undefined;
  versionId: string;
  expectedRevision: number;
  workspaceSlug: string;
  documentLocation: string;
  documentName: string;
  managedTitle: string;
}>;

export type BeginLocalAlphaKnowledgePublicationInput = Readonly<{
  origin?: string | undefined;
  versionId: string;
  expectedRevision: number;
  workspaceSlug: string;
}>;

export type LocalAlphaKnowledgeVersionMutationInput = Readonly<{
  versionId: string;
  expectedRevision: number;
}>;

export type CompleteLocalAlphaKnowledgeRebuildInput = Readonly<{
  origin?: string | undefined;
  versionId: string;
  expectedRevision: number;
  workspaceSlug: string;
  documentLocation: string;
  documentName: string;
  managedTitle: string;
}>;

export type RecordLocalAlphaKnowledgeSyncCheckInput = Readonly<{
  versionId: string;
  expectedRevision: number;
  syncState: LocalAlphaKnowledgeLiveSyncState;
}>;

export class LocalAlphaKnowledgeSourceCatalogError extends Error {
  readonly code = LOCAL_ALPHA_KNOWLEDGE_CATALOG_ERROR_CODE;
  readonly reason: LocalAlphaKnowledgeSourceCatalogErrorReason;

  constructor(reason: LocalAlphaKnowledgeSourceCatalogErrorReason = 'invalid') {
    super(LOCAL_ALPHA_KNOWLEDGE_CATALOG_ERROR_CODE);
    this.name = 'LocalAlphaKnowledgeSourceCatalogError';
    this.reason = reason;
  }
}

export interface LocalAlphaKnowledgeSourceCatalog {
  list(): readonly LocalAlphaKnowledgeSourcePublicVersion[];
  catalogRevision(): number;
  governanceEnabled(): boolean;
  createDraft(
    input: CreateLocalAlphaKnowledgeSourceDraftInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion>;
  deleteDraft(input: LocalAlphaKnowledgeVersionMutationInput): Promise<
    Readonly<{
      versionId: string;
      catalogRevision: number;
    }>
  >;
  sourceMaterial(versionId: string): Promise<LocalAlphaKnowledgeSourceMaterial>;
  publicationPreflight(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgePublicationPreflight>;
  beginPublication(
    input: BeginLocalAlphaKnowledgePublicationInput,
  ): Promise<LocalAlphaKnowledgePublicationMaterial>;
  completePublication(
    input: CompleteLocalAlphaKnowledgePublicationInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion>;
  beginWithdrawal(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeWithdrawalMaterial>;
  withdrawalMaterial(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeWithdrawalMaterial>;
  failWithdrawal(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion>;
  completeWithdrawal(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion>;
  rebuildMaterial(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeRebuildMaterial>;
  completeRebuild(
    input: CompleteLocalAlphaKnowledgeRebuildInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion>;
  syncCheckMaterial(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeSyncCheckMaterial>;
  recordSyncCheck(
    input: RecordLocalAlphaKnowledgeSyncCheckInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion>;
  resolvePublishedDocument(
    documentName: string,
    workspaceSlug: string,
    origin?: string,
  ): LocalAlphaKnowledgeSourcePublicVersion | undefined;
  hasPublishedSources(): boolean;
  allowsKnowledgeEngineTarget(engineId: string, targetId: string, origin?: string): boolean;
  dispose(): void;
}

class FileLocalAlphaKnowledgeSourceCatalog implements LocalAlphaKnowledgeSourceCatalog {
  readonly #root: string;
  readonly #objectsRoot: string;
  readonly #now: () => Date;
  readonly #randomUuid: () => string;
  #state: StoredCatalog;
  #mutation: Promise<void> = Promise.resolve();
  #disposed = false;

  constructor(root: string, state: StoredCatalog, now: () => Date, randomUuidValue: () => string) {
    this.#root = root;
    this.#objectsRoot = join(root, OBJECTS_BASENAME);
    this.#state = state;
    this.#now = now;
    this.#randomUuid = randomUuidValue;
  }

  list(): readonly LocalAlphaKnowledgeSourcePublicVersion[] {
    this.#assertActive();
    return listKnowledgeVersions(this.#state);
  }

  catalogRevision(): number {
    this.#assertActive();
    return this.#state.catalogRevision;
  }

  governanceEnabled(): boolean {
    this.#assertActive();
    return this.#state.governanceEnabled;
  }

  async createDraft(
    input: CreateLocalAlphaKnowledgeSourceDraftInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    return await this.#serialize(async () => {
      const { catalog, version } = prepareKnowledgeDraft(
        this.#state,
        input,
        this.#randomUuid(),
        this.#now(),
      );
      await persistObject(
        this.#objectsRoot,
        version.objectName!,
        input.bytes,
        version.contentSha256,
      );
      await persistCatalog(this.#root, catalog);
      this.#state = catalog;
      return publicVersion(version);
    });
  }

  async deleteDraft(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<Readonly<{ versionId: string; catalogRevision: number }>> {
    return await this.#serialize(async () => {
      const normalized = normalizeVersionMutation(input);
      const target = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(target, normalized.expectedRevision);
      if (
        target.status !== 'draft' ||
        target.objectName === null ||
        target.publishAttempt !== null ||
        target.syncState !== null
      ) {
        invalid('not_allowed');
      }
      const objectName = target.objectName;
      const next = nextCatalog(
        this.#state,
        this.#state.sources.filter((entry) => entry.versionId !== target.versionId),
      );
      await assertGarbageCollectableObject(this.#objectsRoot, objectName, next.sources);
      await persistCatalog(this.#root, next);
      this.#state = next;
      await garbageCollectObject(this.#objectsRoot, objectName, this.#state.sources);
      return Object.freeze({ versionId: target.versionId, catalogRevision: next.catalogRevision });
    });
  }

  async sourceMaterial(versionIdInput: string): Promise<LocalAlphaKnowledgeSourceMaterial> {
    return this.#serialize(() =>
      readKnowledgeSourceMaterial(this.#state, versionIdInput, (source) =>
        readVerifiedObject(this.#objectsRoot, source),
      ),
    );
  }

  async publicationPreflight(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgePublicationPreflight> {
    return await this.#serialize(() =>
      Promise.resolve(publicationPreflightFor(this.#state, input)),
    );
  }

  async beginPublication(
    input: BeginLocalAlphaKnowledgePublicationInput,
  ): Promise<LocalAlphaKnowledgePublicationMaterial> {
    return await this.#serialize(async () => {
      const { catalog, version } = prepareKnowledgePublication(this.#state, input, this.#now);
      const bytes = await readVerifiedObject(this.#objectsRoot, version);
      try {
        if (catalog !== this.#state) {
          await persistCatalog(this.#root, catalog);
          this.#state = catalog;
        }
        return publicationMaterialForPending(version, bytes);
      } catch (error) {
        bytes.fill(0);
        throw error;
      }
    });
  }

  async completePublication(
    input: CompleteLocalAlphaKnowledgePublicationInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    return await this.#serialize(async () => {
      const { catalog, version } = completeKnowledgePublication(this.#state, input, this.#now);
      await persistCatalog(this.#root, catalog);
      this.#state = catalog;
      return publicVersion(version);
    });
  }

  async beginWithdrawal(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeWithdrawalMaterial> {
    return await this.#serialize(async () => {
      const normalized = normalizeVersionMutation(input);
      const target = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(target, normalized.expectedRevision);
      if (
        (target.status !== 'published' && target.status !== 'superseded') ||
        target.engine === null
      ) {
        invalid('not_allowed');
      }
      const withdrawn = sourceVersionSchema.parse({
        ...target,
        status: 'withdrawn',
        recordRevision: target.recordRevision + 1,
        syncState: 'cleanup_pending',
        lastSyncAt: validNow(this.#now()),
      });
      const next = replaceVersion(this.#state, withdrawn);
      await persistCatalog(this.#root, next);
      this.#state = next;
      return withdrawalResult(withdrawn);
    });
  }

  async withdrawalMaterial(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeWithdrawalMaterial> {
    return await this.#serialize(async () => {
      const normalized = normalizeVersionMutation(input);
      const source = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(source, normalized.expectedRevision);
      if (
        source.status !== 'withdrawn' ||
        source.engine === null ||
        (source.syncState !== 'cleanup_pending' && source.syncState !== 'cleanup_failed')
      ) {
        invalid('not_allowed');
      }
      return withdrawalResult(source);
    });
  }

  async failWithdrawal(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    return await this.#serialize(async () => {
      const normalized = normalizeVersionMutation(input);
      const target = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(target, normalized.expectedRevision);
      if (
        target.status !== 'withdrawn' ||
        (target.syncState !== 'cleanup_pending' && target.syncState !== 'cleanup_failed')
      ) {
        invalid('not_allowed');
      }
      const failed = sourceVersionSchema.parse({
        ...target,
        recordRevision: target.recordRevision + 1,
        syncState: 'cleanup_failed',
        lastSyncAt: validNow(this.#now()),
      });
      const next = replaceVersion(this.#state, failed);
      await persistCatalog(this.#root, next);
      this.#state = next;
      return publicVersion(failed);
    });
  }

  async completeWithdrawal(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    return await this.#serialize(async () => {
      const normalized = normalizeVersionMutation(input);
      const target = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(target, normalized.expectedRevision);
      if (
        target.status !== 'withdrawn' ||
        (target.syncState !== 'cleanup_pending' && target.syncState !== 'cleanup_failed') ||
        target.objectName === null
      ) {
        invalid('not_allowed');
      }
      const objectName = target.objectName;
      const completed = sourceVersionSchema.parse({
        ...target,
        recordRevision: target.recordRevision + 1,
        sourceAvailable: false,
        syncState: 'cleanup_complete',
        lastSyncAt: validNow(this.#now()),
        objectName: null,
      });
      const next = replaceVersion(this.#state, completed);
      await assertGarbageCollectableObject(this.#objectsRoot, objectName, next.sources);
      await persistCatalog(this.#root, next);
      this.#state = next;
      await garbageCollectObject(this.#objectsRoot, objectName, this.#state.sources);
      return publicVersion(completed);
    });
  }

  async rebuildMaterial(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeRebuildMaterial> {
    return await this.#serialize(async () => {
      const normalized = normalizeVersionMutation(input);
      const source = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(source, normalized.expectedRevision);
      if (source.status !== 'published' || source.engine === null) invalid('not_allowed');
      const material = publicationMaterialFor(
        source,
        await readVerifiedObject(this.#objectsRoot, source),
      );
      return Object.freeze({ ...material, engine: internalEngine(source.engine) });
    });
  }

  async completeRebuild(
    input: CompleteLocalAlphaKnowledgeRebuildInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    return await this.#serialize(async () => {
      const normalized = normalizePublication(input);
      const target = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(target, normalized.expectedRevision);
      if (
        target.status !== 'published' ||
        target.engine === null ||
        target.engine.workspaceSlug !== normalized.workspaceSlug ||
        knowledgeBindingOrigin(target.engine) !== knowledgeBindingOrigin(normalized)
      )
        invalid('not_allowed');
      const completedAt = validNow(this.#now());
      const rebuilt = sourceVersionSchema.parse({
        ...target,
        recordRevision: target.recordRevision + 1,
        syncState: 'indexed',
        lastSyncAt: completedAt,
        engine: storedEngine(normalized, completedAt),
      });
      const next = replaceVersion(this.#state, rebuilt);
      await persistCatalog(this.#root, next);
      this.#state = next;
      return publicVersion(rebuilt);
    });
  }

  async syncCheckMaterial(
    input: LocalAlphaKnowledgeVersionMutationInput,
  ): Promise<LocalAlphaKnowledgeSyncCheckMaterial> {
    return await this.#serialize(async () => {
      const normalized = normalizeVersionMutation(input);
      const source = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(source, normalized.expectedRevision);
      if (
        (source.status !== 'published' && source.status !== 'superseded') ||
        source.engine === null
      ) {
        invalid('not_allowed');
      }
      return withdrawalResult(source);
    });
  }

  async recordSyncCheck(
    input: RecordLocalAlphaKnowledgeSyncCheckInput,
  ): Promise<LocalAlphaKnowledgeSourcePublicVersion> {
    return await this.#serialize(async () => {
      const normalized = normalizeSyncCheck(input);
      const target = findVersion(this.#state, normalized.versionId);
      assertExpectedRevision(target, normalized.expectedRevision);
      if (target.status !== 'published' && target.status !== 'superseded') {
        invalid('not_allowed');
      }
      const checked = sourceVersionSchema.parse({
        ...target,
        recordRevision: target.recordRevision + 1,
        syncState: normalized.syncState,
        lastSyncAt: validNow(this.#now()),
      });
      const next = replaceVersion(this.#state, checked);
      await persistCatalog(this.#root, next);
      this.#state = next;
      return publicVersion(checked);
    });
  }

  resolvePublishedDocument(
    documentNameInput: string,
    workspaceSlugInput: string,
    origin?: string,
  ): LocalAlphaKnowledgeSourcePublicVersion | undefined {
    this.#assertActive();
    return resolveKnowledgeDocument(this.#state, documentNameInput, workspaceSlugInput, origin);
  }

  hasPublishedSources(): boolean {
    this.#assertActive();
    return this.#state.sources.some((entry) => entry.status === 'published');
  }

  allowsKnowledgeEngineTarget(engineId: string, targetId: string, origin?: string): boolean {
    this.#assertActive();
    return allowsKnowledgeEngineTarget(this.#state, engineId, targetId, origin);
  }

  dispose(): void {
    this.#disposed = true;
  }

  async #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.#mutation;
    let release!: () => void;
    this.#mutation = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      this.#assertActive();
      return await operation();
    } catch (error) {
      if (error instanceof LocalAlphaKnowledgeSourceCatalogError) throw error;
      throw new LocalAlphaKnowledgeSourceCatalogError();
    } finally {
      release();
    }
  }

  #assertActive(): void {
    if (this.#disposed) invalid();
  }
}

export async function openLocalAlphaKnowledgeSourceCatalog(
  input: Readonly<{
    root: string;
    testOnlyNow?: () => Date;
    testOnlyRandomUuid?: () => string;
  }>,
  existingOnly = false,
): Promise<LocalAlphaKnowledgeSourceCatalog> {
  try {
    if (
      !hasOnlyKeys(input, ['root', 'testOnlyNow', 'testOnlyRandomUuid']) ||
      (input.testOnlyNow !== undefined && typeof input.testOnlyNow !== 'function') ||
      (input.testOnlyRandomUuid !== undefined && typeof input.testOnlyRandomUuid !== 'function')
    ) {
      invalid();
    }
    const root = validRoot(input.root);
    if (!existingOnly) await mkdir(root, { mode: 0o700, recursive: true });
    const rootStats = await lstat(root);
    if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) invalid();
    if (!existingOnly) await chmod(root, 0o700);
    if ((await realpath(root)) !== root) invalid();
    const objectsRoot = join(root, OBJECTS_BASENAME);
    if (!existingOnly) await mkdir(objectsRoot, { mode: 0o700, recursive: true });
    const objectStats = await lstat(objectsRoot);
    if (!objectStats.isDirectory() || objectStats.isSymbolicLink()) invalid();
    if (!existingOnly) await chmod(objectsRoot, 0o700);
    const catalogPath = join(root, CATALOG_BASENAME);
    let state: StoredCatalog;
    try {
      const catalogStats = await lstat(catalogPath);
      if (
        !catalogStats.isFile() ||
        catalogStats.isSymbolicLink() ||
        catalogStats.nlink !== 1 ||
        catalogStats.size < 1 ||
        catalogStats.size > MAX_CATALOG_BYTES
      ) {
        invalid();
      }
      const decoded = decodeStoredKnowledgeCatalog(await readFile(catalogPath));
      state = decoded.catalog;
      if (decoded.upgraded && !existingOnly) await persistCatalog(root, state);
    } catch (error) {
      if (existingOnly || !isMissingFile(error)) throw error;
      state = {
        version: CATALOG_VERSION,
        catalogRevision: 0,
        governanceEnabled: false,
        sources: [],
      };
      await persistCatalog(root, state);
    }
    if (existingOnly) await verifyExistingOriginals(objectsRoot, state.sources);
    else await garbageCollectOrphans(objectsRoot, state.sources);
    return new FileLocalAlphaKnowledgeSourceCatalog(
      root,
      state,
      input.testOnlyNow ?? (() => new Date()),
      input.testOnlyRandomUuid ?? randomUUID,
    );
  } catch (error) {
    if (error instanceof LocalAlphaKnowledgeSourceCatalogError) throw error;
    throw new LocalAlphaKnowledgeSourceCatalogError();
  }
}

export function decodeStoredKnowledgeCatalog(bytes: Uint8Array): {
  catalog: StoredCatalog;
  upgraded: boolean;
} {
  if (!bytes.byteLength || bytes.byteLength > MAX_CATALOG_BYTES) invalid();
  const decoded: unknown = JSON.parse(UTF8.decode(bytes));
  if (isVersion(decoded, LEGACY_CATALOG_VERSION)) {
    return { catalog: migrateLegacyCatalog(legacyCatalogSchema.parse(decoded)), upgraded: true };
  }
  return { catalog: catalogSchema.parse(decoded), upgraded: false };
}

function migrateLegacyCatalog(legacy: LegacyCatalog): StoredCatalog {
  const governanceEnabled = legacy.sources.some((source) => source.status !== 'draft');
  return catalogSchema.parse({
    version: CATALOG_VERSION,
    catalogRevision: 1,
    governanceEnabled,
    sources: legacy.sources.map((source) => ({
      ...source,
      recordRevision: 1,
      sourceAvailable: true,
      syncState: source.status === 'draft' ? null : 'indexed',
      lastSyncAt: source.status === 'draft' ? null : source.engine!.publishedAt,
      publishAttempt: null,
    })),
  });
}

function publicationTarget(
  current: StoredCatalog,
  versionId: string,
  expectedRevision: number,
  firstOnly: boolean,
): StoredSourceVersion {
  const source = findVersion(current, versionId);
  assertExpectedRevision(source, expectedRevision);
  if (
    source.status !== 'draft' ||
    source.engine !== null ||
    (source.publishAttempt === null
      ? source.syncState !== null
      : source.syncState !== 'publish_pending')
  )
    invalid('not_allowed');
  if (
    firstOnly &&
    current.sources.some(
      (other) =>
        other.sourceKey === source.sourceKey &&
        other.versionId !== source.versionId &&
        (other.status === 'published' || other.syncState === 'publish_pending'),
    )
  )
    invalid('not_allowed');
  return source;
}

export function publicationPreflightFor(
  current: StoredCatalog,
  input: LocalAlphaKnowledgeVersionMutationInput,
  firstOnly = false,
): LocalAlphaKnowledgePublicationPreflight {
  const { versionId, expectedRevision } = normalizeVersionMutation(input);
  const version = publicationTarget(current, versionId, expectedRevision, firstOnly);
  return Object.freeze({
    version: publicVersion(version),
    ...nonDefaultOrigin(version.publishAttempt?.origin),
    workspaceSlug: version.publishAttempt?.workspaceSlug ?? null,
  });
}

export function prepareKnowledgePublication(
  current: StoredCatalog,
  input: BeginLocalAlphaKnowledgePublicationInput,
  now: () => Date,
  firstOnly = false,
) {
  const { versionId, expectedRevision, workspaceSlug, origin } = normalizeBeginPublication(input);
  const source = publicationTarget(current, versionId, expectedRevision, firstOnly);
  if (source.publishAttempt !== null) {
    // A resumed PostgreSQL request may inspect an existing remote result, but cannot begin a second upload.
    if (
      firstOnly ||
      source.publishAttempt.workspaceSlug !== workspaceSlug ||
      knowledgeBindingOrigin(source.publishAttempt) !== knowledgeBindingOrigin(input)
    )
      invalid('not_allowed');
    return { catalog: current, version: source };
  }
  if (firstOnly && !allowsKnowledgeEngineTarget(current, 'anythingllm', workspaceSlug, origin))
    invalid('not_allowed');
  const startedAt = validNow(now());
  const attempt = publishAttemptSchema.parse({
    provider: 'anythingllm',
    ...nonDefaultOrigin(origin),
    workspaceSlug,
    managedFileName: managedFileNameFor(source),
    managedTitle: managedTitleFor(source),
    startedAt,
  });
  const version = sourceVersionSchema.parse({
    ...source,
    recordRevision: source.recordRevision + 1,
    syncState: 'publish_pending',
    lastSyncAt: startedAt,
    publishAttempt: attempt,
  });
  return { catalog: nextCatalog(current, replaceSource(current.sources, version), true), version };
}

export function publicationMaterialForPending(
  source: StoredSourceVersion,
  bytes: Uint8Array,
): LocalAlphaKnowledgePublicationMaterial {
  if (source.publishAttempt === null || source.syncState !== 'publish_pending')
    invalid('not_allowed');
  return publicationMaterialFor(source, bytes, source.publishAttempt);
}

export function completeKnowledgePublication(
  current: StoredCatalog,
  input: CompleteLocalAlphaKnowledgePublicationInput,
  now: () => Date,
  firstOnly = false,
) {
  const normalized = normalizePublication(input);
  const source = publicationTarget(
    current,
    normalized.versionId,
    normalized.expectedRevision,
    firstOnly,
  );
  if (
    source.publishAttempt === null ||
    source.publishAttempt.workspaceSlug !== normalized.workspaceSlug ||
    knowledgeBindingOrigin(source.publishAttempt) !== knowledgeBindingOrigin(normalized) ||
    source.publishAttempt.managedTitle !== normalized.managedTitle
  )
    invalid('not_allowed');
  const publishedAt = validNow(now());
  const version = sourceVersionSchema.parse({
    ...source,
    status: 'published',
    recordRevision: source.recordRevision + 1,
    syncState: 'indexed',
    lastSyncAt: publishedAt,
    engine: storedEngine(normalized, publishedAt),
    publishAttempt: null,
  });
  const sources = current.sources.map((entry) => {
    if (entry.versionId === version.versionId) return version;
    if (entry.sourceKey === version.sourceKey && entry.status === 'published') {
      return sourceVersionSchema.parse({
        ...entry,
        status: 'superseded',
        recordRevision: entry.recordRevision + 1,
      });
    }
    return entry;
  });
  return { catalog: nextCatalog(current, sources, true), version };
}

export function prepareKnowledgeDraft(
  current: StoredCatalog,
  input: CreateLocalAlphaKnowledgeSourceDraftInput,
  versionId: string = randomUUID(),
  now = new Date(),
) {
  const normalized = normalizeDraftInput(input);
  if (current.sources.length >= MAX_SOURCE_VERSIONS) invalid();
  if (
    current.sources.some(
      (entry) =>
        entry.sourceKey === normalized.sourceKey && entry.versionLabel === normalized.versionLabel,
    )
  ) {
    invalid('duplicate_version');
  }
  const contentSha256 = createHash('sha256').update(normalized.bytes).digest('hex');
  const objectName = `${contentSha256}.${extensionFor(normalized.mimeType)}`;
  if (!VERSION_ID_PATTERN.test(versionId)) invalid();
  const version = sourceVersionSchema.parse({
    versionId,
    sourceKey: normalized.sourceKey,
    sourceType: normalized.sourceType,
    title: normalized.title,
    versionLabel: normalized.versionLabel,
    publisher: normalized.publisher,
    documentNumber: normalized.documentNumber ?? null,
    publishedOn: normalized.publishedOn ?? null,
    effectiveOn: normalized.effectiveOn ?? null,
    sourceUrl: normalized.sourceUrl ?? null,
    status: 'draft',
    recordRevision: 1,
    sourceAvailable: true,
    syncState: null,
    lastSyncAt: null,
    contentSha256,
    objectName,
    fileName: normalized.fileName,
    mimeType: normalized.mimeType,
    sizeBytes: normalized.bytes.byteLength,
    createdAt: validNow(now),
    engine: null,
    publishAttempt: null,
  });
  const catalog = nextCatalog(current, [...current.sources, version]);
  if (Buffer.byteLength(JSON.stringify(catalog)) > MAX_CATALOG_BYTES) invalid();
  return { catalog, version };
}

function normalizeDraftInput(
  input: CreateLocalAlphaKnowledgeSourceDraftInput,
): CreateLocalAlphaKnowledgeSourceDraftInput {
  if (
    !hasOnlyKeys(input, [
      'sourceKey',
      'sourceType',
      'title',
      'versionLabel',
      'publisher',
      'documentNumber',
      'publishedOn',
      'effectiveOn',
      'sourceUrl',
      'fileName',
      'mimeType',
      'bytes',
      'approvedForKnowledge',
    ]) ||
    !SOURCE_KEY_PATTERN.test(input.sourceKey) ||
    !LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES.includes(input.sourceType) ||
    !validHumanText(input.title, 512) ||
    !validHumanText(input.versionLabel, 128) ||
    !validHumanText(input.publisher, 256) ||
    (input.documentNumber !== undefined && !validHumanText(input.documentNumber, 128)) ||
    (input.publishedOn !== undefined && !validDate(input.publishedOn)) ||
    (input.effectiveOn !== undefined && !validDate(input.effectiveOn)) ||
    (input.sourceUrl !== undefined && !validSourceUrl(input.sourceUrl)) ||
    typeof input.fileName !== 'string' ||
    basename(input.fileName) !== input.fileName ||
    input.fileName.length < 1 ||
    input.fileName.length > 255 ||
    hasControlCharacter(input.fileName) ||
    !LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES.includes(input.mimeType) ||
    !(input.bytes instanceof Uint8Array) ||
    input.bytes.byteLength < 1 ||
    input.bytes.byteLength > MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES ||
    input.approvedForKnowledge !== true
  ) {
    invalid();
  }
  assertSourceBytes(input.bytes, input.mimeType, input.fileName);
  return input;
}

function normalizePublication<T extends CompleteLocalAlphaKnowledgePublicationInput>(input: T): T {
  if (
    !hasOnlyKeys(input, [
      'versionId',
      'expectedRevision',
      'workspaceSlug',
      'origin',
      'documentLocation',
      'documentName',
      'managedTitle',
    ]) ||
    !VERSION_ID_PATTERN.test(input.versionId) ||
    !validRevision(input.expectedRevision) ||
    (input.origin !== undefined && !isSidecarOrigin(input.origin)) ||
    !WORKSPACE_SLUG_PATTERN.test(input.workspaceSlug) ||
    !validHumanText(input.documentLocation, 2_048) ||
    !validHumanText(input.documentName, 2_048) ||
    !validHumanText(input.managedTitle, 1_024) ||
    !input.managedTitle.startsWith(`${MANAGED_TITLE_PREFIX}${input.versionId}] `)
  ) {
    invalid();
  }
  return input;
}

function normalizeBeginPublication(
  input: BeginLocalAlphaKnowledgePublicationInput,
): BeginLocalAlphaKnowledgePublicationInput {
  if (
    !hasOnlyKeys(input, ['versionId', 'expectedRevision', 'workspaceSlug', 'origin']) ||
    !VERSION_ID_PATTERN.test(input.versionId) ||
    !validRevision(input.expectedRevision) ||
    (input.origin !== undefined && !isSidecarOrigin(input.origin)) ||
    !WORKSPACE_SLUG_PATTERN.test(input.workspaceSlug)
  ) {
    invalid();
  }
  return input;
}

function normalizeVersionMutation(
  input: LocalAlphaKnowledgeVersionMutationInput,
): LocalAlphaKnowledgeVersionMutationInput {
  if (
    !hasOnlyKeys(input, ['versionId', 'expectedRevision']) ||
    !VERSION_ID_PATTERN.test(input.versionId) ||
    !validRevision(input.expectedRevision)
  ) {
    invalid();
  }
  return input;
}

function normalizeSyncCheck(
  input: RecordLocalAlphaKnowledgeSyncCheckInput,
): RecordLocalAlphaKnowledgeSyncCheckInput {
  if (
    !hasOnlyKeys(input, ['versionId', 'expectedRevision', 'syncState']) ||
    !VERSION_ID_PATTERN.test(input.versionId) ||
    !validRevision(input.expectedRevision) ||
    !LOCAL_ALPHA_KNOWLEDGE_LIVE_SYNC_STATES.includes(input.syncState)
  ) {
    invalid();
  }
  return input;
}

function storedEngine(
  input: CompleteLocalAlphaKnowledgePublicationInput,
  publishedAt: string,
): StoredEngineBinding {
  return engineBindingSchema.parse({
    provider: 'anythingllm',
    ...nonDefaultOrigin(input.origin),
    workspaceSlug: input.workspaceSlug,
    documentLocation: input.documentLocation,
    documentName: input.documentName,
    managedTitle: input.managedTitle,
    publishedAt,
  });
}

function publicationMaterialFor(
  source: StoredSourceVersion,
  bytes: Uint8Array,
  attempt?: z.infer<typeof publishAttemptSchema>,
): LocalAlphaKnowledgePublicationMaterial {
  const managedTitle = attempt?.managedTitle ?? managedTitleFor(source);
  return Object.freeze({
    version: publicVersion(source),
    bytes,
    managedFileName: attempt?.managedFileName ?? managedFileNameFor(source),
    managedTitle,
    description: [source.documentNumber, source.versionLabel, `PAKB ${source.versionId}`]
      .filter((value): value is string => value !== null)
      .join('；'),
    source: source.sourceUrl ?? `${source.publisher}；${source.title}`,
    workspaceSlug: attempt?.workspaceSlug ?? source.engine?.workspaceSlug ?? invalid(),
  });
}

function managedFileNameFor(source: Pick<StoredSourceVersion, 'versionId' | 'mimeType'>): string {
  return `pakb-${source.versionId}.${extensionFor(source.mimeType)}`;
}

function managedTitleFor(
  source: Pick<StoredSourceVersion, 'versionId' | 'title' | 'versionLabel'>,
): string {
  return `${MANAGED_TITLE_PREFIX}${source.versionId}] ${source.title}（${source.versionLabel}）`;
}

function withdrawalResult(source: StoredSourceVersion): LocalAlphaKnowledgeWithdrawalMaterial {
  if (source.engine === null) invalid();
  return Object.freeze({ version: publicVersion(source), engine: internalEngine(source.engine) });
}

function internalEngine(engine: StoredEngineBinding): LocalAlphaKnowledgeEngineBinding {
  return Object.freeze({ ...engine });
}

function nextCatalog(
  current: StoredCatalog,
  sources: readonly StoredSourceVersion[],
  governanceEnabled = current.governanceEnabled,
): StoredCatalog {
  return catalogSchema.parse({
    version: CATALOG_VERSION,
    catalogRevision: current.catalogRevision + 1,
    governanceEnabled: current.governanceEnabled || governanceEnabled,
    sources,
  });
}

function replaceVersion(current: StoredCatalog, replacement: StoredSourceVersion): StoredCatalog {
  return nextCatalog(current, replaceSource(current.sources, replacement));
}

function replaceSource(
  sources: readonly StoredSourceVersion[],
  replacement: StoredSourceVersion,
): readonly StoredSourceVersion[] {
  return sources.map((entry) => (entry.versionId === replacement.versionId ? replacement : entry));
}

function findVersion(state: StoredCatalog, versionId: string): StoredSourceVersion {
  const source = state.sources.find((entry) => entry.versionId === versionId);
  if (source === undefined) invalid('not_found');
  return source;
}

function assertExpectedRevision(source: StoredSourceVersion, expectedRevision: number): void {
  if (source.recordRevision !== expectedRevision) invalid('stale_revision');
}

export function assertSourceBytes(
  bytes: Uint8Array,
  mimeType: LocalAlphaKnowledgeMimeType,
  fileName: string,
): void {
  const expectedExtension = extensionFor(mimeType);
  if (extname(fileName).slice(1).toLowerCase() !== expectedExtension) invalid();
  if (mimeType === 'application/pdf') {
    if (bytes.byteLength < 5 || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
      invalid();
    }
    return;
  }
  try {
    const content = UTF8.decode(bytes);
    if (content.includes('\0')) invalid();
  } catch {
    invalid();
  }
}

function validHumanText(value: unknown, maxBytes: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    Buffer.byteLength(value, 'utf8') <= maxBytes &&
    !hasControlCharacter(value)
  );
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function validDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function validSourceUrl(value: string): boolean {
  if (!validHumanText(value, 2_048)) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

function validRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export function extensionFor(mimeType: LocalAlphaKnowledgeMimeType): 'pdf' | 'md' | 'txt' {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'text/markdown') return 'md';
  return 'txt';
}

// Shared by the live Web catalog and the offline read-parity command.
export function listKnowledgeVersions(
  catalog: StoredCatalog,
): readonly LocalAlphaKnowledgeSourcePublicVersion[] {
  return Object.freeze(
    [...catalog.sources]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map(publicVersion),
  );
}

export async function readKnowledgeSourceMaterial(
  catalog: StoredCatalog,
  versionId: string,
  readOriginal: (source: StoredSourceVersion) => Promise<Uint8Array>,
): Promise<LocalAlphaKnowledgeSourceMaterial> {
  const source = findVersion(catalog, validVersionId(versionId));
  if (!source.sourceAvailable || source.objectName === null) invalid('not_allowed');
  return Object.freeze({
    version: publicVersion(source),
    fileName: source.fileName,
    mimeType: source.mimeType,
    bytes: await readOriginal(source),
  });
}

export function knowledgeDocumentAliases(source: StoredSourceVersion): Record<string, string> {
  const aliases: Record<string, string> = {
    managedFileName: `pakb-${source.versionId}.${extensionFor(source.mimeType)}`,
  };
  if (source.engine !== null) {
    aliases['managedTitle'] = source.engine.managedTitle;
    aliases['documentName'] = source.engine.documentName;
    aliases['documentLocation'] = basename(source.engine.documentLocation);
  } else if (source.publishAttempt !== null) {
    aliases['managedTitle'] = source.publishAttempt.managedTitle;
  }
  return aliases;
}

export function allowsKnowledgeEngineTarget(
  catalog: StoredCatalog,
  engineId: string,
  targetId: string,
  origin = DEFAULT_SIDECAR_ENDPOINTS.anythingllm,
): boolean {
  const protectedBindings = catalog.sources.flatMap<{
    workspaceSlug: string;
    origin?: string | undefined;
  }>((source) => {
    if (
      (source.status === 'published' || source.status === 'superseded') &&
      source.engine !== null
    ) {
      return [source.engine];
    }
    if (
      source.status === 'withdrawn' &&
      (source.syncState === 'cleanup_pending' || source.syncState === 'cleanup_failed') &&
      source.engine !== null
    ) {
      return [source.engine];
    }
    if (
      source.status === 'draft' &&
      source.syncState === 'publish_pending' &&
      source.publishAttempt !== null
    ) {
      return [source.publishAttempt];
    }
    return [];
  });
  return (
    protectedBindings.length === 0 ||
    (engineId === 'anythingllm' &&
      protectedBindings.every(
        (binding) =>
          binding.workspaceSlug === targetId && knowledgeBindingOrigin(binding) === origin,
      ))
  );
}

export function resolveKnowledgeDocument(
  catalog: StoredCatalog,
  documentNameInput: string,
  workspaceSlugInput: string,
  origin = DEFAULT_SIDECAR_ENDPOINTS.anythingllm,
): LocalAlphaKnowledgeSourcePublicVersion | undefined {
  if (
    typeof documentNameInput !== 'string' ||
    documentNameInput.length > 2_048 ||
    typeof workspaceSlugInput !== 'string' ||
    !WORKSPACE_SLUG_PATTERN.test(workspaceSlugInput)
  ) {
    return undefined;
  }
  for (const source of catalog.sources) {
    if (
      source.status !== 'published' ||
      source.syncState !== 'indexed' ||
      !source.sourceAvailable ||
      source.engine === null ||
      knowledgeBindingOrigin(source.engine) !== origin ||
      source.engine.workspaceSlug !== workspaceSlugInput
    ) {
      continue;
    }
    if (Object.values(knowledgeDocumentAliases(source)).includes(documentNameInput)) {
      return publicVersion(source);
    }
  }
  return undefined;
}

function publicVersion(source: StoredSourceVersion): LocalAlphaKnowledgeSourcePublicVersion {
  return Object.freeze({
    versionId: source.versionId,
    sourceKey: source.sourceKey,
    sourceType: source.sourceType,
    title: source.title,
    versionLabel: source.versionLabel,
    publisher: source.publisher,
    documentNumber: source.documentNumber,
    publishedOn: source.publishedOn,
    effectiveOn: source.effectiveOn,
    sourceUrl: source.sourceUrl,
    status: source.status,
    recordRevision: source.recordRevision,
    sourceAvailable: source.sourceAvailable,
    syncState: source.syncState,
    lastSyncAt: source.lastSyncAt,
    contentSha256: source.contentSha256,
    fileName: source.fileName,
    mimeType: source.mimeType,
    sizeBytes: source.sizeBytes,
    createdAt: source.createdAt,
    engine:
      source.engine === null
        ? null
        : Object.freeze({
            provider: source.engine.provider,
            workspaceSlug: source.engine.workspaceSlug,
            publishedAt: source.engine.publishedAt,
          }),
  });
}

async function readVerifiedObject(
  objectsRoot: string,
  source: StoredSourceVersion,
): Promise<Uint8Array> {
  if (!source.sourceAvailable || source.objectName === null) invalid('not_allowed');
  let handle;
  try {
    handle = await open(
      join(objectsRoot, source.objectName),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const stats = await handle.stat();
    if (!stats.isFile() || stats.nlink !== 1 || stats.size !== source.sizeBytes) invalid();
    const bytes = new Uint8Array(await handle.readFile());
    if (createHash('sha256').update(bytes).digest('hex') !== source.contentSha256) {
      bytes.fill(0);
      invalid();
    }
    return bytes;
  } catch (error) {
    if (error instanceof LocalAlphaKnowledgeSourceCatalogError) throw error;
    return invalid();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function persistObject(
  objectsRoot: string,
  objectName: string,
  bytes: Uint8Array,
  expectedSha256: string,
): Promise<void> {
  const target = join(objectsRoot, objectName);
  try {
    const existing = await lstat(target);
    if (
      !existing.isFile() ||
      existing.isSymbolicLink() ||
      existing.nlink !== 1 ||
      existing.size !== bytes.byteLength ||
      createHash('sha256')
        .update(await readFile(target))
        .digest('hex') !== expectedSha256
    ) {
      invalid();
    }
    return;
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }
  const handle = await open(
    target,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await chmod(target, 0o600);
  await syncDirectory(objectsRoot);
}

async function persistCatalog(root: string, state: StoredCatalog): Promise<void> {
  const encoded = Buffer.from(JSON.stringify(state), 'utf8');
  if (encoded.byteLength < 1 || encoded.byteLength > MAX_CATALOG_BYTES) invalid();
  const target = join(root, CATALOG_BASENAME);
  const temporary = join(root, `.catalog.${process.pid}.${randomBytes(12).toString('hex')}.tmp`);
  let created = false;
  try {
    const handle = await open(
      temporary,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
      0o600,
    );
    created = true;
    try {
      await handle.writeFile(encoded);
      await handle.chmod(0o600);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, target);
    created = false;
    await syncDirectory(root);
  } finally {
    encoded.fill(0);
    if (created) await unlink(temporary).catch(() => undefined);
  }
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function garbageCollectObject(
  objectsRoot: string,
  objectName: string,
  sources: readonly StoredSourceVersion[],
): Promise<void> {
  if (sources.some((source) => source.objectName === objectName)) return;
  const target = join(objectsRoot, objectName);
  try {
    const stats = await lstat(target);
    if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) invalid();
    await unlink(target);
    await syncDirectory(objectsRoot);
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }
}

async function assertGarbageCollectableObject(
  objectsRoot: string,
  objectName: string,
  sources: readonly StoredSourceVersion[],
): Promise<void> {
  if (sources.some((source) => source.objectName === objectName)) return;
  try {
    const stats = await lstat(join(objectsRoot, objectName));
    if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) invalid();
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }
}

// An unreferenced file can mean a stale or truncated catalog was mounted. Protected
// startup checks references in both directions and leaves all originals untouched.
async function verifyExistingOriginals(
  objectsRoot: string,
  sources: readonly StoredSourceVersion[],
) {
  const expected = new Map<string, number>();
  for (const { objectName, sizeBytes } of sources) {
    if (objectName === null) continue;
    const previous = expected.get(objectName);
    if (previous !== undefined && previous !== sizeBytes) invalid();
    expected.set(objectName, sizeBytes);
  }
  const names = await readdir(objectsRoot);
  if (names.length !== expected.size) invalid();
  for (const name of names) {
    const size = expected.get(name);
    if (size === undefined) invalid();
    const stats = await lstat(join(objectsRoot, name));
    if (
      !stats.isFile() ||
      stats.nlink !== 1 ||
      stats.size !== size ||
      (stats.mode & 0o7777) !== 0o600 ||
      stats.uid !== process.geteuid?.()
    )
      invalid();
  }
}

async function garbageCollectOrphans(
  objectsRoot: string,
  sources: readonly StoredSourceVersion[],
): Promise<void> {
  const referenced = new Set(
    sources.flatMap((source) => (source.objectName === null ? [] : [source.objectName])),
  );
  for (const name of await readdir(objectsRoot)) {
    if (!OBJECT_NAME_PATTERN.test(name) || referenced.has(name)) continue;
    const candidate = join(objectsRoot, name);
    try {
      const stats = await lstat(candidate);
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) continue;
    } catch (error) {
      if (isMissingFile(error)) continue;
      throw error;
    }
    await garbageCollectObject(objectsRoot, name, sources);
  }
}

function validRoot(root: unknown): string {
  if (
    typeof root !== 'string' ||
    !isAbsolute(root) ||
    root === '/' ||
    root.endsWith('/') ||
    root.includes('\0') ||
    normalize(root) !== root ||
    root.split('/').some((part) => part === '.' || part === '..')
  ) {
    invalid();
  }
  return root;
}

function validVersionId(value: unknown): string {
  if (typeof value !== 'string' || !VERSION_ID_PATTERN.test(value)) invalid();
  return value;
}

function validNow(value: Date): string {
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) invalid();
  return value.toISOString();
}

function hasOnlyKeys(value: unknown, allowed: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))
  );
}

function isVersion(value: unknown, version: number): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'version' in value &&
    value.version === version
  );
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

function invalid(reason: LocalAlphaKnowledgeSourceCatalogErrorReason = 'invalid'): never {
  throw new LocalAlphaKnowledgeSourceCatalogError(reason);
}
