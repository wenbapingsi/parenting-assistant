import { TextDecoder } from 'node:util';

import { z } from 'zod';

import { ProviderOperationError, classifyUpstreamError, runAbortable } from './provider-errors.js';
import { DEFAULT_ANYTHINGLLM_ENDPOINT } from './anythingllm-knowledge.js';

export const MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES = 8 * 1_024 * 1_024;
export const MAX_ANYTHINGLLM_DOCUMENT_RESPONSE_BYTES = 512 * 1_024;

const API_KEY_PATTERN = /^[\x21-\x7e]+$/u;
const WORKSPACE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const FILE_NAME_PATTERN = /^[^/\\\0]{1,255}$/u;
const STORED_DOCUMENT_NAME_PATTERN = /^[^/\\\0]{1,512}$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const workspaceListResponseSchema = z
  .object({
    workspaces: z
      .array(
        z
          .object({
            slug: z.string().regex(WORKSPACE_SLUG_PATTERN),
          })
          .passthrough(),
      )
      .max(256),
  })
  .passthrough();

const documentListResponseSchema = z
  .object({
    folder: z.literal('custom-documents'),
    documents: z
      .array(
        z
          .object({
            name: z.string().refine(validStoredDocumentName),
            title: z.string().trim().min(1).max(1_024),
          })
          .passthrough(),
      )
      .max(1_000),
    totalCount: z.number().int().nonnegative(),
    hasMore: z.boolean(),
    error: z.null(),
  })
  .passthrough()
  .refine(({ documents, totalCount }) => documents.length === totalCount);

const workspaceDocumentSchema = z
  .object({
    docpath: z.string().trim().min(1).max(2_048),
  })
  .passthrough();

const workspaceDetailSchema = z
  .object({
    slug: z.string().regex(WORKSPACE_SLUG_PATTERN),
    documents: z.array(workspaceDocumentSchema).max(5_000),
  })
  .passthrough();

const workspaceDetailResponseSchema = z
  .object({
    workspace: z.union([workspaceDetailSchema, z.array(workspaceDetailSchema).max(1)]),
  })
  .passthrough();

const workspaceUpdateResponseSchema = z
  .object({
    workspace: z
      .object({
        slug: z.string().regex(WORKSPACE_SLUG_PATTERN),
      })
      .passthrough(),
  })
  .passthrough();

const documentRemovalResponseSchema = z
  .object({
    success: z.literal(true),
    message: z.string().trim().min(1).max(1_024).optional(),
  })
  .passthrough();

const uploadResponseSchema = z
  .object({
    success: z.literal(true),
    error: z.null().optional(),
    documents: z
      .array(
        z
          .object({
            location: z.string().trim().min(1).max(2_048),
            name: z.string().trim().min(1).max(2_048).optional(),
            title: z.string().trim().min(1).max(1_024),
          })
          .passthrough(),
      )
      .length(1),
  })
  .passthrough();

export type AnythingLlmKnowledgeDocumentUploadInput = Readonly<{
  bytes: Uint8Array;
  fileName: string;
  mimeType: 'application/pdf' | 'text/markdown' | 'text/plain';
  title: string;
  author: string;
  description: string;
  source: string;
  timeoutMs: number;
  signal?: AbortSignal;
}>;

export type AnythingLlmKnowledgeDocumentUploadResult = Readonly<{
  location: string;
  name: string;
  title: string;
}>;

export type AnythingLlmManagedDocumentInput = Readonly<{
  location: string;
  name: string;
  title: string;
  fileName: string;
  timeoutMs: number;
  signal?: AbortSignal;
}>;

export type AnythingLlmKnowledgeWorkspaceVerificationInput = Readonly<{
  timeoutMs: number;
  signal?: AbortSignal;
}>;

export type AnythingLlmManagedDocumentIdentity = Readonly<{
  location: string;
  name: string;
  title: string;
}>;

export type AnythingLlmManagedDocumentInspection =
  | Readonly<{
      status: 'present';
      attached: boolean;
      document: AnythingLlmManagedDocumentIdentity;
    }>
  | Readonly<{
      status: 'missing';
      attached: false;
    }>
  | Readonly<{
      status: 'ambiguous';
      attached: boolean;
      matches: number;
    }>
  | Readonly<{
      status: 'mismatch';
      attached: boolean;
    }>
  | Readonly<{
      status: 'recoverable';
      attached: false;
      document: AnythingLlmManagedDocumentIdentity;
    }>;

export type AnythingLlmManagedDocumentDetachResult = Readonly<{
  outcome: 'detached' | 'already_detached' | 'document_missing';
  state: Extract<AnythingLlmManagedDocumentInspection, Readonly<{ status: 'present' | 'missing' }>>;
}>;

export type AnythingLlmManagedDocumentDeleteResult = Readonly<{
  outcome: 'deleted' | 'already_missing';
  state: Extract<AnythingLlmManagedDocumentInspection, Readonly<{ status: 'missing' }>>;
}>;

export type AnythingLlmKnowledgeDocumentRequestInit = Readonly<{
  method: 'DELETE' | 'GET' | 'POST';
  headers: Readonly<Record<string, string>>;
  body?: FormData | string;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

/** Test seam only. Runtime composition should use platform fetch. */
export type AnythingLlmKnowledgeDocumentFetch = (
  input: string,
  init: AnythingLlmKnowledgeDocumentRequestInit,
) => Promise<Response>;

export type AnythingLlmKnowledgeDocumentManagerOptions = Readonly<{
  apiKey: string;
  workspaceSlug: string;
  endpoint?: string;
  testOnlyFetch?: AnythingLlmKnowledgeDocumentFetch;
}>;

export class AnythingLlmManagedDocumentAmbiguousError extends ProviderOperationError {
  constructor() {
    super('PROVIDER_INVALID_OUTPUT', 'AnythingLLM managed document identity is ambiguous', false);
    this.name = 'AnythingLlmManagedDocumentAmbiguousError';
  }
}

/** Strict, loopback-only adapter for AnythingLLM's official document upload API. */
export class AnythingLlmKnowledgeDocumentManager {
  readonly endpoint: string;
  readonly workspaceSlug: string;
  readonly #apiKey: string;
  readonly #fetch: AnythingLlmKnowledgeDocumentFetch;

  constructor(options: AnythingLlmKnowledgeDocumentManagerOptions) {
    const parsed = parseOptions(options);
    this.endpoint = parsed.endpoint;
    this.workspaceSlug = parsed.workspaceSlug;
    this.#apiKey = parsed.apiKey;
    this.#fetch =
      options.testOnlyFetch ??
      (async (input, init) => {
        return await fetch(input, init);
      });
    Object.freeze(this);
  }

  /** Performs a read-only authentication and exact workspace-slug preflight. */
  async verifyWorkspace(input: AnythingLlmKnowledgeWorkspaceVerificationInput): Promise<void> {
    const parsed = parseWorkspaceVerificationInput(input);
    await runAbortable(
      parsed.timeoutMs,
      async (signal) => await this.#assertWorkspaceExists(signal),
      parsed.signal,
    );
  }

  async uploadAndEmbed(
    input: AnythingLlmKnowledgeDocumentUploadInput,
  ): Promise<AnythingLlmKnowledgeDocumentUploadResult> {
    const parsed = parseUploadInput(input);
    return await runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        await this.#assertWorkspaceExists(signal);
        const existing = await this.#findExistingDocument(parsed, signal);
        if (existing !== undefined) {
          const inspection = await this.#inspectManagedDocument(
            { ...existing, fileName: parsed.fileName },
            signal,
          );
          if (inspection.status === 'ambiguous' || inspection.status === 'mismatch') {
            ambiguousManagedDocument();
          }
          if (inspection.status !== 'present') invalidOutput();
          if (inspection.attached) return existing;
          await this.#attachDocument(existing.location, signal);
          await this.#assertManagedDocumentAttached(existing, parsed.fileName, signal);
          return existing;
        }
        const form = new FormData();
        const ownedBytes = Uint8Array.from(parsed.bytes);
        try {
          form.append('file', new Blob([ownedBytes], { type: parsed.mimeType }), parsed.fileName);
          form.append('addToWorkspaces', this.workspaceSlug);
          form.append(
            'metadata',
            JSON.stringify({
              title: parsed.title,
              docAuthor: parsed.author,
              description: parsed.description,
              docSource: parsed.source,
            }),
          );
          let response: Response;
          try {
            response = await this.#fetch(`${this.endpoint}/api/v1/document/upload`, {
              method: 'POST',
              headers: Object.freeze({ authorization: `Bearer ${this.#apiKey}` }),
              body: form,
              cache: 'no-store',
              credentials: 'omit',
              redirect: 'error',
              signal,
            });
          } catch (error) {
            throw classifyUpstreamError(error);
          }
          if (!response.ok) throw classifyUpstreamError({ status: response.status });
          const result = uploadResponseSchema.safeParse(await boundedJson(response));
          if (!result.success) invalidOutput();
          const document = result.data.documents[0]!;
          if (document.title !== parsed.title) invalidOutput();
          const name = storedDocumentName(document.location);
          if (document.name !== undefined && document.name !== name) invalidOutput();
          const uploaded = Object.freeze({
            location: document.location,
            name,
            title: document.title,
          });
          await this.#assertManagedDocumentAttached(uploaded, parsed.fileName, signal);
          return uploaded;
        } finally {
          ownedBytes.fill(0);
        }
      },
      parsed.signal,
    );
  }

  /** Reconcile an uncertain publication using only the previously bound identity and workspace. */
  async confirmAttachedPublication(
    input: Pick<
      AnythingLlmKnowledgeDocumentUploadInput,
      'fileName' | 'title' | 'timeoutMs' | 'signal'
    >,
  ): Promise<AnythingLlmKnowledgeDocumentUploadResult> {
    const { fileName, title, ...options } = input;
    const parsed = parseWorkspaceVerificationInput(options);
    if (
      !validText(title, 1_024) ||
      typeof fileName !== 'string' ||
      !FILE_NAME_PATTERN.test(fileName)
    )
      invalidConfig();
    return runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        const existing = await this.#findExistingDocument(input, signal);
        if (!existing) invalidOutput();
        await this.#assertManagedDocumentAttached(existing, input.fileName, signal);
        return existing;
      },
      parsed.signal,
    );
  }

  /**
   * Inspects one product-managed document by its persisted location/name/title
   * and managed filename. The exact mapping is authoritative for destructive
   * actions; one alternate title/prefix candidate is reported only as a
   * recoverable rebuild state, while multiple candidates are ambiguous.
   */
  async inspectManagedDocument(
    input: AnythingLlmManagedDocumentInput,
  ): Promise<AnythingLlmManagedDocumentInspection> {
    const parsed = parseManagedDocumentInput(input);
    return await runAbortable(
      parsed.timeoutMs,
      async (signal) => await this.#inspectManagedDocument(parsed, signal),
      parsed.signal,
    );
  }

  /** Detaches exactly one verified managed document from this workspace. */
  async detachManagedDocument(
    input: AnythingLlmManagedDocumentInput,
  ): Promise<AnythingLlmManagedDocumentDetachResult> {
    const parsed = parseManagedDocumentInput(input);
    return await runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        const before = await this.#inspectManagedDocument(parsed, signal);
        if (before.status === 'missing') {
          return Object.freeze({ outcome: 'document_missing' as const, state: before });
        }
        assertMutableInspection(before);
        if (!before.attached) {
          return Object.freeze({ outcome: 'already_detached' as const, state: before });
        }

        await this.#updateWorkspace([], [parsed.location], signal);
        const after = await this.#inspectManagedDocument(parsed, signal);
        if (after.status !== 'present' || after.attached) invalidOutput();
        return Object.freeze({ outcome: 'detached' as const, state: after });
      },
      parsed.signal,
    );
  }

  /**
   * Permanently deletes one exact, already-detached managed document from the
   * AnythingLLM global document library and verifies that it is gone.
   */
  async permanentlyDeleteManagedDocument(
    input: AnythingLlmManagedDocumentInput,
  ): Promise<AnythingLlmManagedDocumentDeleteResult> {
    const parsed = parseManagedDocumentInput(input);
    return await runAbortable(
      parsed.timeoutMs,
      async (signal) => {
        const before = await this.#inspectManagedDocument(parsed, signal);
        if (before.status === 'missing') {
          return Object.freeze({ outcome: 'already_missing' as const, state: before });
        }
        assertMutableInspection(before);
        if (before.attached) invalidState();

        const response = await this.#request(
          `${this.endpoint}/api/v1/system/remove-documents`,
          {
            method: 'DELETE',
            headers: Object.freeze({
              authorization: `Bearer ${this.#apiKey}`,
              'content-type': 'application/json',
            }),
            body: JSON.stringify({ names: [parsed.location] }),
            cache: 'no-store',
            credentials: 'omit',
            redirect: 'error',
            signal,
          },
          signal,
        );
        if (!documentRemovalResponseSchema.safeParse(response).success) invalidOutput();

        const after = await this.#inspectManagedDocument(parsed, signal);
        if (after.status !== 'missing') invalidOutput();
        return Object.freeze({ outcome: 'deleted' as const, state: after });
      },
      parsed.signal,
    );
  }

  async #assertWorkspaceExists(signal: AbortSignal): Promise<void> {
    const response = await this.#request(
      `${this.endpoint}/api/v1/workspaces`,
      {
        method: 'GET',
        headers: Object.freeze({ authorization: `Bearer ${this.#apiKey}` }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal,
      },
      signal,
    );
    const parsed = workspaceListResponseSchema.safeParse(response);
    if (!parsed.success) invalidOutput();
    if (!parsed.data.workspaces.some(({ slug }) => slug === this.workspaceSlug)) invalidConfig();
  }

  async #findExistingDocument(
    input: Pick<AnythingLlmKnowledgeDocumentUploadInput, 'title' | 'fileName'>,
    signal: AbortSignal,
  ): Promise<AnythingLlmKnowledgeDocumentUploadResult | undefined> {
    const response = await this.#fetch(
      `${this.endpoint}/api/v1/documents/folder/custom-documents?offset=0&limit=1000`,
      {
        method: 'GET',
        headers: Object.freeze({ authorization: `Bearer ${this.#apiKey}` }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal,
      },
    ).catch((error: unknown) => {
      throw classifyUpstreamError(error);
    });
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    if (!response.ok) throw classifyUpstreamError({ status: response.status });
    const result = documentListResponseSchema.safeParse(await boundedJson(response));
    if (!result.success || result.data.hasMore) invalidOutput();
    const prefix = `${input.fileName}-`;
    const matches = result.data.documents.filter(
      ({ name, title }) => title === input.title && name.startsWith(prefix),
    );
    if (matches.length > 1) ambiguousManagedDocument();
    const document = matches[0];
    if (document === undefined) return undefined;
    return Object.freeze({
      location: `custom-documents/${document.name}`,
      name: document.name,
      title: document.title,
    });
  }

  async #inspectManagedDocument(
    input: AnythingLlmManagedDocumentIdentity & Readonly<{ fileName: string }>,
    signal: AbortSignal,
  ): Promise<AnythingLlmManagedDocumentInspection> {
    const attached = await this.#isAttachedToWorkspace(input.location, signal);
    const documents = await this.#listCustomDocuments(signal);
    const sameName = documents.filter(({ name }) => name === input.name);
    const managedPrefix = `${input.fileName}-`;
    const managedCandidates = documents.filter(
      ({ name, title }) => title === input.title && name.startsWith(managedPrefix),
    );
    const relatedMatches = documents.filter(
      ({ name, title }) =>
        name === input.name || (title === input.title && name.startsWith(managedPrefix)),
    );
    if (relatedMatches.length > 1) {
      return Object.freeze({
        status: 'ambiguous' as const,
        attached,
        matches: relatedMatches.length,
      });
    }
    if (sameName.length === 0) {
      if (!attached && managedCandidates.length === 1) {
        const candidate = managedCandidates[0]!;
        return Object.freeze({
          status: 'recoverable' as const,
          attached: false as const,
          document: Object.freeze({
            location: `custom-documents/${candidate.name}`,
            name: candidate.name,
            title: candidate.title,
          }),
        });
      }
      if (attached || managedCandidates.length > 0) {
        return Object.freeze({ status: 'mismatch' as const, attached });
      }
      return Object.freeze({ status: 'missing' as const, attached: false as const });
    }
    if (sameName.length > 1) {
      return Object.freeze({
        status: 'ambiguous' as const,
        attached,
        matches: sameName.length,
      });
    }
    if (sameName[0]!.title !== input.title || !sameName[0]!.name.startsWith(managedPrefix)) {
      return Object.freeze({ status: 'mismatch' as const, attached });
    }
    return Object.freeze({
      status: 'present' as const,
      attached,
      document: Object.freeze({
        location: input.location,
        name: input.name,
        title: input.title,
      }),
    });
  }

  async #assertManagedDocumentAttached(
    document: AnythingLlmManagedDocumentIdentity,
    fileName: string,
    signal: AbortSignal,
  ): Promise<void> {
    const inspection = await this.#inspectManagedDocument({ ...document, fileName }, signal);
    if (inspection.status === 'ambiguous' || inspection.status === 'mismatch') {
      ambiguousManagedDocument();
    }
    if (inspection.status !== 'present' || !inspection.attached) invalidOutput();
  }

  async #isAttachedToWorkspace(location: string, signal: AbortSignal): Promise<boolean> {
    const response = await this.#request(
      `${this.endpoint}/api/v1/workspace/${this.workspaceSlug}`,
      {
        method: 'GET',
        headers: Object.freeze({ authorization: `Bearer ${this.#apiKey}` }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal,
      },
      signal,
    );
    const parsed = workspaceDetailResponseSchema.safeParse(response);
    if (!parsed.success) invalidOutput();
    const workspace = Array.isArray(parsed.data.workspace)
      ? parsed.data.workspace[0]
      : parsed.data.workspace;
    if (workspace === undefined) invalidConfig();
    if (workspace.slug !== this.workspaceSlug) invalidOutput();
    const matches = workspace.documents.filter(({ docpath }) => docpath === location);
    if (matches.length > 1) invalidOutput();
    return matches.length === 1;
  }

  async #listCustomDocuments(
    signal: AbortSignal,
  ): Promise<readonly Readonly<{ name: string; title: string }>[]> {
    let response: Response;
    try {
      response = await this.#fetch(
        `${this.endpoint}/api/v1/documents/folder/custom-documents?offset=0&limit=1000`,
        {
          method: 'GET',
          headers: Object.freeze({ authorization: `Bearer ${this.#apiKey}` }),
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal,
        },
      );
    } catch (error) {
      throw classifyUpstreamError(error);
    }
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return Object.freeze([]);
    }
    if (!response.ok) throw classifyUpstreamError({ status: response.status });
    if (signal.aborted) throw classifyUpstreamError(signal.reason);
    const parsed = documentListResponseSchema.safeParse(await boundedJson(response));
    if (!parsed.success || parsed.data.hasMore) invalidOutput();
    return Object.freeze(parsed.data.documents);
  }

  async #attachDocument(location: string, signal: AbortSignal): Promise<void> {
    await this.#updateWorkspace([location], [], signal);
  }

  async #updateWorkspace(
    adds: readonly string[],
    deletes: readonly string[],
    signal: AbortSignal,
  ): Promise<void> {
    const response = await this.#request(
      `${this.endpoint}/api/v1/workspace/${this.workspaceSlug}/update-embeddings`,
      {
        method: 'POST',
        headers: Object.freeze({
          authorization: `Bearer ${this.#apiKey}`,
          'content-type': 'application/json',
        }),
        body: JSON.stringify({ adds, deletes }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal,
      },
      signal,
    );
    const parsed = workspaceUpdateResponseSchema.safeParse(response);
    if (!parsed.success || parsed.data.workspace.slug !== this.workspaceSlug) invalidOutput();
  }

  async #request(
    url: string,
    init: AnythingLlmKnowledgeDocumentRequestInit,
    signal: AbortSignal,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.#fetch(url, init);
    } catch (error) {
      throw classifyUpstreamError(error);
    }
    if (!response.ok) throw classifyUpstreamError({ status: response.status });
    if (signal.aborted) throw classifyUpstreamError(signal.reason);
    return await boundedJson(response);
  }
}

function storedDocumentName(location: string): string {
  const parts = location.split('/');
  const name = parts.length === 2 && parts[0] === 'custom-documents' ? parts[1] : undefined;
  if (name === undefined || !validStoredDocumentName(name)) return invalidOutput();
  return name;
}

function parseOptions(options: unknown): Readonly<{
  apiKey: string;
  workspaceSlug: string;
  endpoint: string;
}> {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) invalidConfig();
  const value = options as Partial<AnythingLlmKnowledgeDocumentManagerOptions>;
  if (
    typeof value.apiKey !== 'string' ||
    value.apiKey.length < 1 ||
    Buffer.byteLength(value.apiKey, 'utf8') > 4_096 ||
    !API_KEY_PATTERN.test(value.apiKey) ||
    typeof value.workspaceSlug !== 'string' ||
    !WORKSPACE_SLUG_PATTERN.test(value.workspaceSlug)
  ) {
    invalidConfig();
  }
  return Object.freeze({
    apiKey: value.apiKey,
    workspaceSlug: value.workspaceSlug,
    endpoint: parseLoopbackOrigin(value.endpoint ?? DEFAULT_ANYTHINGLLM_ENDPOINT),
  });
}

function parseUploadInput(
  input: unknown,
): AnythingLlmKnowledgeDocumentUploadInput & Readonly<{ bytes: Uint8Array }> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) invalidConfig();
  const value = input as Partial<AnythingLlmKnowledgeDocumentUploadInput>;
  if (
    !(value.bytes instanceof Uint8Array) ||
    value.bytes.byteLength < 1 ||
    value.bytes.byteLength > MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES ||
    typeof value.fileName !== 'string' ||
    !FILE_NAME_PATTERN.test(value.fileName) ||
    !['application/pdf', 'text/markdown', 'text/plain'].includes(value.mimeType ?? '') ||
    !validText(value.title, 1_024) ||
    !validText(value.author, 512) ||
    !validText(value.description, 2_048) ||
    !validText(value.source, 2_048) ||
    typeof value.timeoutMs !== 'number' ||
    !Number.isSafeInteger(value.timeoutMs) ||
    value.timeoutMs < 1 ||
    value.timeoutMs > 120_000 ||
    (value.signal !== undefined && !(value.signal instanceof AbortSignal))
  ) {
    invalidConfig();
  }
  return value as AnythingLlmKnowledgeDocumentUploadInput & Readonly<{ bytes: Uint8Array }>;
}

function parseManagedDocumentInput(
  input: unknown,
): AnythingLlmManagedDocumentInput & AnythingLlmManagedDocumentIdentity {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) invalidConfig();
  const value = input as Partial<AnythingLlmManagedDocumentInput>;
  if (
    typeof value.name !== 'string' ||
    !validStoredDocumentName(value.name) ||
    typeof value.location !== 'string' ||
    value.location !== `custom-documents/${value.name}` ||
    !validText(value.title, 1_024) ||
    typeof value.fileName !== 'string' ||
    !FILE_NAME_PATTERN.test(value.fileName) ||
    typeof value.timeoutMs !== 'number' ||
    !Number.isSafeInteger(value.timeoutMs) ||
    value.timeoutMs < 1 ||
    value.timeoutMs > 120_000 ||
    (value.signal !== undefined && !(value.signal instanceof AbortSignal))
  ) {
    invalidConfig();
  }
  return value as AnythingLlmManagedDocumentInput & AnythingLlmManagedDocumentIdentity;
}

function parseWorkspaceVerificationInput(
  input: unknown,
): AnythingLlmKnowledgeWorkspaceVerificationInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) invalidConfig();
  const value = input as Partial<AnythingLlmKnowledgeWorkspaceVerificationInput>;
  if (
    Reflect.ownKeys(value).some((key) => key !== 'timeoutMs' && key !== 'signal') ||
    typeof value.timeoutMs !== 'number' ||
    !Number.isSafeInteger(value.timeoutMs) ||
    value.timeoutMs < 1 ||
    value.timeoutMs > 120_000 ||
    (value.signal !== undefined && !(value.signal instanceof AbortSignal))
  ) {
    invalidConfig();
  }
  return value as AnythingLlmKnowledgeWorkspaceVerificationInput;
}

function assertMutableInspection(
  inspection: AnythingLlmManagedDocumentInspection,
): asserts inspection is Extract<
  AnythingLlmManagedDocumentInspection,
  Readonly<{ status: 'present' }>
> {
  if (inspection.status !== 'present') invalidOutput();
}

function validText(input: unknown, maxBytes: number): input is string {
  return (
    typeof input === 'string' &&
    input.trim() === input &&
    input.length > 0 &&
    Buffer.byteLength(input, 'utf8') <= maxBytes &&
    !hasControlCharacter(input)
  );
}

function validStoredDocumentName(input: string): boolean {
  return (
    STORED_DOCUMENT_NAME_PATTERN.test(input) &&
    Buffer.byteLength(input, 'utf8') <= 2_048 &&
    !hasControlCharacter(input)
  );
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function parseLoopbackOrigin(input: string): string {
  let value: URL;
  try {
    value = new URL(input);
  } catch {
    return invalidConfig();
  }
  if (
    value.protocol !== 'http:' ||
    (value.hostname !== '127.0.0.1' && value.hostname !== '[::1]') ||
    value.username !== '' ||
    value.password !== '' ||
    value.pathname !== '/' ||
    value.search !== '' ||
    value.hash !== '' ||
    value.port === '' ||
    value.origin !== input
  ) {
    invalidConfig();
  }
  return value.origin;
}

async function boundedJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') return invalidOutput();
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return invalidOutput();
  }
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_ANYTHINGLLM_DOCUMENT_RESPONSE_BYTES) {
    return invalidOutput();
  }
  try {
    return JSON.parse(UTF8.decode(bytes)) as unknown;
  } catch {
    return invalidOutput();
  } finally {
    bytes.fill(0);
  }
}

function invalidConfig(): never {
  throw new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'AnythingLLM document configuration is invalid',
    false,
  );
}

function invalidOutput(): never {
  throw new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    'AnythingLLM returned an invalid document response',
    false,
  );
}

function invalidState(): never {
  throw new ProviderOperationError(
    'PROVIDER_UPSTREAM_REJECTED',
    'AnythingLLM managed document state does not permit this operation',
    false,
  );
}

function ambiguousManagedDocument(): never {
  throw new AnythingLlmManagedDocumentAmbiguousError();
}
