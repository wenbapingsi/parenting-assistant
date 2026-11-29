import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { posix } from 'node:path';
import { TextDecoder } from 'node:util';
import { isSidecarOrigin } from '@parenting-assistant/config/sidecar-endpoints';

export const LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE = 'LOCAL_ALPHA_PROVIDER_VAULT_INVALID' as const;
export const LOCAL_ALPHA_PROVIDER_VAULT_BASENAME = 'generation-providers.json' as const;
export const LOCAL_ALPHA_GENERATION_PROVIDERS = Object.freeze([
  'openai',
  'minimax',
  'qwen',
  'glm',
  'kimi',
] as const);
export const LOCAL_ALPHA_DOCUMENT_PARSERS = Object.freeze([
  'local_pipeline',
  'docling_local',
  'qwen_ocr',
] as const);
export const LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER = 'local_pipeline' as const;
export const LOCAL_ALPHA_KNOWLEDGE_ENGINES = Object.freeze(['anythingllm', 'ragflow'] as const);
export const LOCAL_ALPHA_DEFAULT_KNOWLEDGE_ENGINE = 'anythingllm' as const;

const ERROR_MESSAGE = LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE;
const PROVIDERS = LOCAL_ALPHA_GENERATION_PROVIDERS;
const PROVIDER_SET = new Set<string>(PROVIDERS);
const DOCUMENT_PARSER_SET = new Set<string>(LOCAL_ALPHA_DOCUMENT_PARSERS);
const KNOWLEDGE_ENGINE_SET = new Set<string>(LOCAL_ALPHA_KNOWLEDGE_ENGINES);
const MAX_FILE_BYTES = 32_768;
const MAX_API_KEY_BYTES = 4_096;
const MAX_MODEL_BYTES = 256;
const MAX_WORKSPACE_ID_BYTES = 512;
const MAX_KNOWLEDGE_ENDPOINT_BYTES = 256;
const MAX_KNOWLEDGE_TARGET_ID_BYTES = 128;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const ORPHAN_TEMPORARY_BASENAME_PATTERN =
  /^\.generation-providers\.([1-9][0-9]*)\.[0-9a-f]{24}\.tmp$/u;

export type LocalAlphaGenerationProvider = (typeof PROVIDERS)[number];
export type LocalAlphaDocumentParser = (typeof LOCAL_ALPHA_DOCUMENT_PARSERS)[number];
export type LocalAlphaProviderRetention = 'none' | 'contractual';
export type LocalAlphaKnowledgeEngine = (typeof LOCAL_ALPHA_KNOWLEDGE_ENGINES)[number];

export type LocalAlphaKnowledgeEngineReplacementEntry = Readonly<{
  id: LocalAlphaKnowledgeEngine;
  apiKey: Uint8Array;
  endpoint: string;
  targetId: string;
}>;

export type LocalAlphaProviderReplacementEntry = Readonly<{
  apiKey: Uint8Array;
  model: string;
  workspaceId?: string;
  retention: LocalAlphaProviderRetention;
  approvedForFamilyData: boolean;
}>;

export type LocalAlphaProviderVaultReplacement = Readonly<{
  version: 1;
  selectedProvider: LocalAlphaGenerationProvider | null;
  /** Optional only so pre-document-parser callers remain source compatible. */
  selectedDocumentParser?: LocalAlphaDocumentParser;
  providers: Readonly<
    Partial<Record<LocalAlphaGenerationProvider, LocalAlphaProviderReplacementEntry>>
  >;
  knowledgeEngine?: LocalAlphaKnowledgeEngineReplacementEntry;
  googleBooks?: LocalAlphaGoogleBooksReplacementEntry;
}>;

export type LocalAlphaProviderSnapshotEntry = Readonly<{
  apiKeyConfigured: true;
  model: string;
  workspaceId?: string;
  retention: LocalAlphaProviderRetention;
  approvedForFamilyData: boolean;
}>;

export type LocalAlphaKnowledgeEngineSnapshotEntry = Readonly<{
  id: LocalAlphaKnowledgeEngine;
  apiKeyConfigured: true;
  endpoint: string;
  targetId: string;
}>;

export type LocalAlphaGoogleBooksReplacementEntry = Readonly<{
  apiKey: Uint8Array;
}>;

export type LocalAlphaGoogleBooksSnapshotEntry = Readonly<{
  apiKeyConfigured: true;
}>;

export type LocalAlphaProviderVaultSnapshot = Readonly<{
  version: 1;
  selectedProvider: LocalAlphaGenerationProvider | null;
  selectedDocumentParser: LocalAlphaDocumentParser;
  providers: Readonly<
    Partial<Record<LocalAlphaGenerationProvider, LocalAlphaProviderSnapshotEntry>>
  >;
  knowledgeEngine?: LocalAlphaKnowledgeEngineSnapshotEntry;
  googleBooks?: LocalAlphaGoogleBooksSnapshotEntry;
}>;

export class LocalAlphaProviderVaultError extends Error {
  readonly code = LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE;

  constructor() {
    super(ERROR_MESSAGE);
    this.name = 'LocalAlphaProviderVaultError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{ name: string; code: typeof LOCAL_ALPHA_PROVIDER_VAULT_ERROR_CODE }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return `${this.name}: ${this.code}`;
  }
}

/**
 * An owned, explicitly disposable copy of one provider credential. The API key
 * is only available through `copyApiKey()` and is never an enumerable property,
 * JSON value, string representation, or inspect representation of this wrapper.
 * Callers own and must clear every byte array returned by `copyApiKey()`.
 */
export class LocalAlphaProviderCredential {
  readonly provider: LocalAlphaGenerationProvider;
  /**
   * Stable, non-secret identity for the exact provider configuration. It is
   * derived only from provider/model/data-handling coordinates, so rotating a
   * key can repair an existing bound conversation without persisting or
   * revealing credential material.
   */
  readonly configurationId: string;
  readonly model: string;
  readonly workspaceId?: string;
  readonly retention: LocalAlphaProviderRetention;
  readonly approvedForFamilyData: boolean;
  readonly #apiKey: Buffer;
  #disposed = false;

  constructor(provider: LocalAlphaGenerationProvider, entry: OwnedProviderEntry) {
    this.provider = provider;
    this.configurationId = providerConfigurationId(provider, entry);
    this.model = entry.model;
    if (entry.workspaceId !== undefined) this.workspaceId = entry.workspaceId;
    this.retention = entry.retention;
    this.approvedForFamilyData = entry.approvedForFamilyData;
    this.#apiKey = Buffer.from(entry.apiKey);
    Object.freeze(this);
  }

  copyApiKey(): Uint8Array {
    this.#assertActive();
    return Uint8Array.from(this.#apiKey);
  }

  snapshot(): Readonly<
    LocalAlphaProviderSnapshotEntry & { provider: LocalAlphaGenerationProvider }
  > {
    this.#assertActive();
    return freezeCredentialSnapshot(this.provider, this);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#apiKey.fill(0);
    this.#disposed = true;
  }

  toJSON(): Readonly<LocalAlphaProviderSnapshotEntry & { provider: LocalAlphaGenerationProvider }> {
    return this.snapshot();
  }

  toString(): string {
    return '[LocalAlphaProviderCredential]';
  }

  [INSPECT_CUSTOM](): string {
    return this.#disposed
      ? 'LocalAlphaProviderCredential { disposed: true }'
      : `LocalAlphaProviderCredential { provider: ${this.provider}, apiKey: [REDACTED] }`;
  }

  #assertActive(): void {
    if (this.#disposed) invalid();
  }
}

/** Owned, redacted access to the optional local knowledge-engine credential. */
export class LocalAlphaKnowledgeEngineCredential {
  readonly id: LocalAlphaKnowledgeEngine;
  readonly endpoint: string;
  readonly targetId: string;
  readonly #apiKey: Buffer;
  #disposed = false;

  constructor(entry: OwnedKnowledgeEngineEntry) {
    this.id = entry.id;
    this.endpoint = entry.endpoint;
    this.targetId = entry.targetId;
    this.#apiKey = Buffer.from(entry.apiKey);
    Object.freeze(this);
  }

  copyApiKey(): Uint8Array {
    this.#assertActive();
    return Uint8Array.from(this.#apiKey);
  }

  snapshot(): LocalAlphaKnowledgeEngineSnapshotEntry {
    this.#assertActive();
    return freezeKnowledgeSnapshotEntry(this);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#apiKey.fill(0);
    this.#disposed = true;
  }

  toJSON(): LocalAlphaKnowledgeEngineSnapshotEntry {
    return this.snapshot();
  }

  toString(): string {
    return '[LocalAlphaKnowledgeEngineCredential]';
  }

  [INSPECT_CUSTOM](): string {
    return this.#disposed
      ? 'LocalAlphaKnowledgeEngineCredential { disposed: true }'
      : `LocalAlphaKnowledgeEngineCredential { id: ${this.id}, apiKey: [REDACTED] }`;
  }

  #assertActive(): void {
    if (this.#disposed) invalid();
  }
}

/** Owned, redacted access to the optional Google Books public-catalog key. */
export class LocalAlphaGoogleBooksCredential {
  readonly #apiKey: Buffer;
  #disposed = false;

  constructor(apiKey: Uint8Array) {
    this.#apiKey = Buffer.from(apiKey);
    Object.freeze(this);
  }

  copyApiKey(): Uint8Array {
    if (this.#disposed) invalid();
    return Uint8Array.from(this.#apiKey);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#apiKey.fill(0);
    this.#disposed = true;
  }

  toJSON(): LocalAlphaGoogleBooksSnapshotEntry {
    if (this.#disposed) invalid();
    return Object.freeze({ apiKeyConfigured: true as const });
  }

  toString(): string {
    return '[LocalAlphaGoogleBooksCredential]';
  }

  [INSPECT_CUSTOM](): string {
    return this.#disposed
      ? 'LocalAlphaGoogleBooksCredential { disposed: true }'
      : 'LocalAlphaGoogleBooksCredential { apiKey: [REDACTED] }';
  }
}

function providerConfigurationId(
  provider: LocalAlphaGenerationProvider,
  entry: OwnedProviderEntry,
): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        1,
        provider,
        entry.model,
        entry.workspaceId ?? null,
        entry.retention,
        entry.approvedForFamilyData,
      ]),
      'utf8',
    )
    .digest();
  try {
    // RFC 9562 UUIDv8 marks this as an application-defined UUID while keeping
    // the identifier acceptable to PostgreSQL's native uuid type.
    digest[6] = (digest[6]! & 0x0f) | 0x80;
    digest[8] = (digest[8]! & 0x3f) | 0x80;
    const hex = digest.subarray(0, 16).toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  } finally {
    digest.fill(0);
  }
}

export interface LocalAlphaProviderVault {
  load(provider?: LocalAlphaGenerationProvider): LocalAlphaProviderCredential;
  loadKnowledgeEngine(): LocalAlphaKnowledgeEngineCredential;
  loadGoogleBooks(): LocalAlphaGoogleBooksCredential;
  snapshot(): LocalAlphaProviderVaultSnapshot;
  replace(
    replacement: LocalAlphaProviderVaultReplacement,
  ): Promise<LocalAlphaProviderVaultSnapshot>;
  dispose(): void;
  toJSON(): LocalAlphaProviderVaultSnapshot;
  toString(): string;
}

type OwnedProviderEntry = {
  readonly apiKey: Buffer;
  readonly model: string;
  readonly workspaceId?: string;
  readonly retention: LocalAlphaProviderRetention;
  readonly approvedForFamilyData: boolean;
};

type OwnedKnowledgeEngineEntry = {
  readonly id: LocalAlphaKnowledgeEngine;
  readonly apiKey: Buffer;
  readonly endpoint: string;
  readonly targetId: string;
};

type OwnedVaultState = {
  readonly selectedProvider: LocalAlphaGenerationProvider | null;
  readonly selectedDocumentParser: LocalAlphaDocumentParser;
  readonly providers: Partial<Record<LocalAlphaGenerationProvider, OwnedProviderEntry>>;
  readonly knowledgeEngine?: OwnedKnowledgeEngineEntry;
  readonly googleBooksApiKey?: Buffer;
};

type FileIdentity = Readonly<{
  dev: bigint;
  ino: bigint;
  mode: bigint;
  uid: bigint;
  nlink: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}>;

class LocalAlphaProviderVaultImpl implements LocalAlphaProviderVault {
  readonly #root: string;
  readonly #effectiveUserId: number;
  readonly #rootIdentity: FileIdentity;
  #state: OwnedVaultState;
  #busy = false;
  #disposed = false;

  constructor(
    root: string,
    effectiveUserId: number,
    rootIdentity: FileIdentity,
    state: OwnedVaultState,
  ) {
    this.#root = root;
    this.#effectiveUserId = effectiveUserId;
    this.#rootIdentity = rootIdentity;
    this.#state = state;
    Object.freeze(this);
  }

  load(providerInput?: LocalAlphaGenerationProvider): LocalAlphaProviderCredential {
    this.#assertReady();
    const provider =
      providerInput === undefined ? this.#state.selectedProvider : validProvider(providerInput);
    if (provider === null) invalid();
    const entry = this.#state.providers[provider];
    if (entry === undefined) invalid();
    return new LocalAlphaProviderCredential(provider, entry);
  }

  loadKnowledgeEngine(): LocalAlphaKnowledgeEngineCredential {
    this.#assertReady();
    if (this.#state.knowledgeEngine === undefined) invalid();
    return new LocalAlphaKnowledgeEngineCredential(this.#state.knowledgeEngine);
  }

  loadGoogleBooks(): LocalAlphaGoogleBooksCredential {
    this.#assertReady();
    if (this.#state.googleBooksApiKey === undefined) invalid();
    return new LocalAlphaGoogleBooksCredential(this.#state.googleBooksApiKey);
  }

  snapshot(): LocalAlphaProviderVaultSnapshot {
    this.#assertReady();
    return snapshotState(this.#state);
  }

  async replace(
    replacementInput: LocalAlphaProviderVaultReplacement,
  ): Promise<LocalAlphaProviderVaultSnapshot> {
    this.#assertReady();
    this.#busy = true;
    let candidate: OwnedVaultState | undefined;
    try {
      candidate = parseReplacement(replacementInput);
      await persistState(this.#root, this.#rootIdentity, this.#effectiveUserId, candidate);
      const previous = this.#state;
      this.#state = candidate;
      candidate = undefined;
      clearState(previous);
      return snapshotState(this.#state);
    } catch {
      if (candidate !== undefined) clearState(candidate);
      throw new LocalAlphaProviderVaultError();
    } finally {
      this.#busy = false;
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    if (this.#busy) invalid();
    clearState(this.#state);
    this.#disposed = true;
  }

  toJSON(): LocalAlphaProviderVaultSnapshot {
    return this.snapshot();
  }

  toString(): string {
    return '[LocalAlphaProviderVault]';
  }

  [INSPECT_CUSTOM](): string {
    return this.#disposed
      ? 'LocalAlphaProviderVault { disposed: true }'
      : 'LocalAlphaProviderVault { apiKeys: [REDACTED] }';
  }

  #assertReady(): void {
    if (this.#disposed || this.#busy) invalid();
  }
}

/**
 * Opens an independent local provider-custody root. A missing root is created
 * as 0700. An existing root must be the canonical, same-euid 0700 directory and
 * may contain only the fixed 0600 provider file (or be empty).
 */
export async function openLocalAlphaProviderVault(
  input: Readonly<{ root: string }>,
  existingOnly = false,
): Promise<LocalAlphaProviderVault> {
  let state: OwnedVaultState | undefined;
  try {
    const root = exactRoot(input);
    const effectiveUserId = posixEffectiveUserId();
    const rootStats = existingOnly
      ? await verifySecureRoot(root, effectiveUserId)
      : await ensureSecureRoot(root, effectiveUserId);
    const rootIdentity = identity(rootStats);
    const names = await readdir(root);
    const entries = existingOnly
      ? names
      : await removeOrphanTemporaryFiles(root, rootIdentity, effectiveUserId, names);
    assertSteadyDirectory(entries);
    state =
      !existingOnly && entries.length === 0 ? emptyState() : await readState(root, effectiveUserId);
    await assertStableRoot(root, rootIdentity, effectiveUserId);
    assertSteadyDirectory(await readdir(root));
    const vault = new LocalAlphaProviderVaultImpl(root, effectiveUserId, rootIdentity, state);
    state = undefined;
    return vault;
  } catch {
    if (state !== undefined) clearState(state);
    throw new LocalAlphaProviderVaultError();
  }
}

function exactRoot(input: unknown): string {
  const record = exactPlainRecord(input, ['root']);
  const value = dataProperty(record, 'root');
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    !posix.isAbsolute(value) ||
    value !== posix.normalize(value) ||
    (value.length > 1 && value.endsWith('/'))
  ) {
    invalid();
  }
  return value;
}

function posixEffectiveUserId(): number {
  if (
    process.platform === 'win32' ||
    typeof process.getuid !== 'function' ||
    typeof process.geteuid !== 'function' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0 ||
    typeof constants.O_DIRECTORY !== 'number' ||
    constants.O_DIRECTORY === 0
  ) {
    invalid();
  }
  const realUserId = process.getuid();
  const effectiveUserId = process.geteuid();
  if (
    !Number.isSafeInteger(realUserId) ||
    !Number.isSafeInteger(effectiveUserId) ||
    realUserId !== effectiveUserId
  ) {
    invalid();
  }
  return effectiveUserId;
}

async function ensureSecureRoot(root: string, effectiveUserId: number): Promise<BigIntStats> {
  let created = false;
  let createdIdentity: FileIdentity | undefined;
  try {
    await mkdir(root, { mode: 0o700 });
    created = true;
  } catch (error) {
    if (!hasErrorCode(error, 'EEXIST')) throw error;
  }
  if (created) {
    const handle = await open(
      root,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      const createdStats = await handle.stat({ bigint: true });
      if (
        !createdStats.isDirectory() ||
        createdStats.isSymbolicLink() ||
        createdStats.uid !== BigInt(effectiveUserId)
      ) {
        invalid();
      }
      await handle.chmod(0o700);
      await handle.sync();
      const hardenedStats = await handle.stat({ bigint: true });
      assertSecureRoot(hardenedStats, effectiveUserId);
      createdIdentity = identity(hardenedStats);
    } finally {
      await handle.close();
    }
  }
  const stats = await verifySecureRoot(root, effectiveUserId);
  if (createdIdentity !== undefined) assertSameIdentity(createdIdentity, identity(stats));
  return stats;
}

async function verifySecureRoot(root: string, effectiveUserId: number) {
  if ((await realpath(root)) !== root) invalid();
  const stats = await lstat(root, { bigint: true });
  assertSecureRoot(stats, effectiveUserId);
  return stats;
}

function assertSecureRoot(stats: BigIntStats, effectiveUserId: number): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(effectiveUserId) ||
    (stats.mode & 0o7777n) !== 0o700n
  ) {
    invalid();
  }
}

function assertSecureFile(stats: BigIntStats, effectiveUserId: number): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(effectiveUserId) ||
    (stats.mode & 0o7777n) !== 0o600n ||
    stats.size < 1n ||
    stats.size > BigInt(MAX_FILE_BYTES)
  ) {
    invalid();
  }
}

function assertSteadyDirectory(entries: readonly string[]): void {
  if (
    entries.length > 1 ||
    (entries.length === 1 && entries[0] !== LOCAL_ALPHA_PROVIDER_VAULT_BASENAME)
  ) {
    invalid();
  }
}

/**
 * Recovers only publisher temporary files whose creating process no longer
 * exists. Any unknown entry, live PID, link, loose mode, or identity race keeps
 * the vault fail-closed instead of turning startup into a general cleanup job.
 */
async function removeOrphanTemporaryFiles(
  root: string,
  expectedRoot: FileIdentity,
  effectiveUserId: number,
  entries: readonly string[],
): Promise<readonly string[]> {
  const temporaryFiles: Array<Readonly<{ path: string; identity: FileIdentity }>> = [];
  for (const entry of entries) {
    if (entry === LOCAL_ALPHA_PROVIDER_VAULT_BASENAME) continue;
    const match = ORPHAN_TEMPORARY_BASENAME_PATTERN.exec(entry);
    if (match?.[1] === undefined) invalid();
    const publisherProcessId = Number(match[1]);
    if (!Number.isSafeInteger(publisherProcessId) || publisherProcessId < 1) invalid();
    assertProcessAbsent(publisherProcessId);

    const path = posix.join(root, entry);
    const stats = await lstat(path, { bigint: true });
    assertSecureOrphanTemporaryFile(stats, effectiveUserId);
    temporaryFiles.push(Object.freeze({ path, identity: identity(stats) }));
  }
  if (temporaryFiles.length === 0) return entries;

  await assertStableRoot(root, expectedRoot, effectiveUserId);
  assertExactEntries(await readdir(root), entries);
  const rootHandle = await open(
    root,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const openedRoot = await rootHandle.stat({ bigint: true });
    assertSecureRoot(openedRoot, effectiveUserId);
    assertSameIdentity(expectedRoot, identity(openedRoot));
    for (const temporary of temporaryFiles) {
      await unlinkIfIdentity(temporary.path, temporary.identity, effectiveUserId);
    }
    await rootHandle.sync();
  } finally {
    await rootHandle.close().catch(() => undefined);
  }
  return await readdir(root);
}

function assertSecureOrphanTemporaryFile(stats: BigIntStats, effectiveUserId: number): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(effectiveUserId) ||
    (stats.mode & 0o7777n) !== 0o600n ||
    stats.size > BigInt(MAX_FILE_BYTES)
  ) {
    invalid();
  }
}

function assertProcessAbsent(processId: number): void {
  try {
    process.kill(processId, 0);
  } catch (error) {
    if (hasErrorCode(error, 'ESRCH')) return;
    invalid();
  }
  invalid();
}

async function readState(root: string, effectiveUserId: number): Promise<OwnedVaultState> {
  const path = posix.join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME);
  const linked = await lstat(path, { bigint: true });
  assertSecureFile(linked, effectiveUserId);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const scratch = Buffer.alloc(MAX_FILE_BYTES + 1);
  let state: OwnedVaultState | undefined;
  let readIdentity: FileIdentity | undefined;
  try {
    try {
      const before = await handle.stat({ bigint: true });
      assertSecureFile(before, effectiveUserId);
      assertSameIdentity(identity(linked), identity(before));
      let offset = 0;
      while (offset < scratch.byteLength) {
        const { bytesRead } = await handle.read(scratch, offset, scratch.byteLength - offset, null);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      assertSecureFile(after, effectiveUserId);
      assertStableIdentity(identity(before), identity(after));
      readIdentity = identity(after);
      if (offset < 1 || offset > MAX_FILE_BYTES || BigInt(offset) !== after.size) invalid();
      const raw = Buffer.from(scratch.subarray(0, offset));
      try {
        if (raw.includes(0)) invalid();
        state = parsePersisted(raw);
      } finally {
        raw.fill(0);
      }
    } finally {
      scratch.fill(0);
      await handle.close();
    }
  } catch (error) {
    if (state !== undefined) clearState(state);
    throw error;
  }
  try {
    assertStableIdentity(readIdentity, identity(await secureLstat(path, effectiveUserId)));
    if (state === undefined) invalid();
    return state;
  } catch (error) {
    if (state !== undefined) clearState(state);
    throw error;
  }
}

async function persistState(
  root: string,
  expectedRoot: FileIdentity,
  effectiveUserId: number,
  state: OwnedVaultState,
): Promise<void> {
  const payload = serializeState(state);
  const targetPath = posix.join(root, LOCAL_ALPHA_PROVIDER_VAULT_BASENAME);
  const temporaryPath = posix.join(
    root,
    `.generation-providers.${process.pid}.${randomBytes(12).toString('hex')}.tmp`,
  );
  let temporaryIdentity: FileIdentity | undefined;
  let published = false;
  try {
    await assertStableRoot(root, expectedRoot, effectiveUserId);
    const initialEntries = await readdir(root);
    assertSteadyDirectory(initialEntries);
    const previousIdentity =
      initialEntries.length === 0
        ? undefined
        : identity(await secureLstat(targetPath, effectiveUserId));

    const handle = await open(
      temporaryPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const created = await handle.stat({ bigint: true });
      assertOwnedEmptyFile(created, effectiveUserId);
      temporaryIdentity = identity(created);
      await handle.chmod(0o600);
      const hardened = await handle.stat({ bigint: true });
      assertSecureWritableFile(hardened, effectiveUserId);
      assertSameIdentity(temporaryIdentity, identity(hardened));
      temporaryIdentity = identity(hardened);
      let offset = 0;
      while (offset < payload.byteLength) {
        const { bytesWritten } = await handle.write(
          payload,
          offset,
          payload.byteLength - offset,
          null,
        );
        if (bytesWritten < 1) invalid();
        offset += bytesWritten;
      }
      await handle.sync();
      const written = await handle.stat({ bigint: true });
      assertSecureFile(written, effectiveUserId);
      if (written.size !== BigInt(payload.byteLength)) invalid();
      assertSameIdentity(temporaryIdentity, identity(written));
      temporaryIdentity = identity(written);
    } finally {
      await handle.close();
    }

    const linkedTemporary = await secureLstat(temporaryPath, effectiveUserId);
    assertStableIdentity(temporaryIdentity, identity(linkedTemporary));
    await assertStableRoot(root, expectedRoot, effectiveUserId);
    const beforeRenameEntries = await readdir(root);
    const expectedEntries =
      previousIdentity === undefined
        ? [posix.basename(temporaryPath)]
        : [LOCAL_ALPHA_PROVIDER_VAULT_BASENAME, posix.basename(temporaryPath)];
    assertExactEntries(beforeRenameEntries, expectedEntries);
    if (previousIdentity !== undefined) {
      assertStableIdentity(
        previousIdentity,
        identity(await secureLstat(targetPath, effectiveUserId)),
      );
    }

    const rootHandle = await open(
      root,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      const openedRoot = await rootHandle.stat({ bigint: true });
      assertSecureRoot(openedRoot, effectiveUserId);
      assertSameIdentity(expectedRoot, identity(openedRoot));
      await rootHandle.sync();
      await rename(temporaryPath, targetPath);
      published = true;
      // Publication is already atomic. A post-rename sync is best effort: once
      // rename succeeds, reporting failure would falsely promise that the old
      // credential file was retained and a path-based rollback would be unsafe.
      await rootHandle.sync().catch(() => undefined);
    } finally {
      await rootHandle.close().catch(() => undefined);
    }
  } finally {
    payload.fill(0);
    if (!published && temporaryIdentity !== undefined) {
      await unlinkIfIdentity(temporaryPath, temporaryIdentity, effectiveUserId).catch(
        () => undefined,
      );
    }
  }
}

async function secureLstat(path: string, effectiveUserId: number): Promise<BigIntStats> {
  const stats = await lstat(path, { bigint: true });
  assertSecureFile(stats, effectiveUserId);
  return stats;
}

function assertSecureWritableFile(stats: BigIntStats, effectiveUserId: number): void {
  assertOwnedEmptyFile(stats, effectiveUserId);
  if ((stats.mode & 0o7777n) !== 0o600n) invalid();
}

function assertOwnedEmptyFile(stats: BigIntStats, effectiveUserId: number): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(effectiveUserId) ||
    stats.size !== 0n
  ) {
    invalid();
  }
}

async function assertStableRoot(
  root: string,
  expected: FileIdentity,
  effectiveUserId: number,
): Promise<void> {
  if ((await realpath(root)) !== root) invalid();
  const stats = await lstat(root, { bigint: true });
  assertSecureRoot(stats, effectiveUserId);
  assertSameIdentity(expected, identity(stats));
}

async function unlinkIfIdentity(
  path: string,
  expected: FileIdentity,
  effectiveUserId: number,
): Promise<void> {
  const stats = await lstat(path, { bigint: true });
  const observed = identity(stats);
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(effectiveUserId) ||
    (stats.mode & 0o077n) !== 0n
  ) {
    invalid();
  }
  assertSameIdentity(expected, observed);
  await unlink(path);
}

function assertExactEntries(actual: readonly string[], expected: readonly string[]): void {
  if (actual.length !== expected.length) invalid();
  const entries = new Set(actual);
  if (entries.size !== expected.length) invalid();
  for (const entry of expected) if (!entries.has(entry)) invalid();
}

function identity(stats: BigIntStats): FileIdentity {
  return Object.freeze({
    dev: stats.dev,
    ino: stats.ino,
    mode: stats.mode,
    uid: stats.uid,
    nlink: stats.nlink,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
  });
}

function assertSameIdentity(left: FileIdentity, right: FileIdentity): void {
  if (left.dev !== right.dev || left.ino !== right.ino) invalid();
}

function assertStableIdentity(left: FileIdentity | undefined, right: FileIdentity): void {
  if (
    left === undefined ||
    left.dev !== right.dev ||
    left.ino !== right.ino ||
    left.mode !== right.mode ||
    left.uid !== right.uid ||
    left.nlink !== right.nlink ||
    left.size !== right.size ||
    left.mtimeNs !== right.mtimeNs ||
    left.ctimeNs !== right.ctimeNs
  ) {
    invalid();
  }
}

function parseReplacement(input: unknown): OwnedVaultState {
  const record = exactPlainRecord(
    input,
    [
      'version',
      'selectedProvider',
      'selectedDocumentParser',
      'providers',
      'knowledgeEngine',
      'googleBooks',
    ],
    true,
  );
  if (dataProperty(record, 'version') !== 1) invalid();
  const selectedProvider = validNullableProvider(dataProperty(record, 'selectedProvider'));
  const selectedDocumentParser = Object.hasOwn(record, 'selectedDocumentParser')
    ? validDocumentParser(dataProperty(record, 'selectedDocumentParser'))
    : LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER;
  const providers = parseProviderRecord(dataProperty(record, 'providers'), false);
  let knowledgeEngine: OwnedKnowledgeEngineEntry | undefined;
  let googleBooksApiKey: Buffer | undefined;
  try {
    knowledgeEngine = Object.hasOwn(record, 'knowledgeEngine')
      ? parseKnowledgeEngine(dataProperty(record, 'knowledgeEngine'), false)
      : undefined;
    googleBooksApiKey = Object.hasOwn(record, 'googleBooks')
      ? parseGoogleBooks(dataProperty(record, 'googleBooks'), false)
      : undefined;
    const state: OwnedVaultState = {
      selectedProvider,
      selectedDocumentParser,
      providers,
      ...(knowledgeEngine === undefined ? {} : { knowledgeEngine }),
      ...(googleBooksApiKey === undefined ? {} : { googleBooksApiKey }),
    };
    if (selectedProvider !== null && providers[selectedProvider] === undefined) invalid();
    assertDocumentParserAvailable(selectedDocumentParser, providers);
    return state;
  } catch (error) {
    for (const entry of Object.values(providers)) entry?.apiKey.fill(0);
    knowledgeEngine?.apiKey.fill(0);
    googleBooksApiKey?.fill(0);
    throw error;
  }
}

/** Verify an offline copy using the same wire contract without opening or modifying a vault. */
export function validateLocalAlphaProviderVaultBytes(raw: Buffer): void {
  if (raw.byteLength < 1 || raw.byteLength > MAX_FILE_BYTES) invalid();
  clearState(parsePersisted(raw));
}

function parsePersisted(raw: Buffer): OwnedVaultState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(UTF8.decode(raw)) as unknown;
  } catch {
    invalid();
  }
  const record = exactPlainRecord(
    parsed,
    [
      'version',
      'selectedProvider',
      'selectedDocumentParser',
      'providers',
      'knowledgeEngine',
      'googleBooks',
    ],
    true,
  );
  if (dataProperty(record, 'version') !== 1) invalid();
  const selectedProvider = validNullableProvider(dataProperty(record, 'selectedProvider'));
  const hasDocumentParser = Object.hasOwn(record, 'selectedDocumentParser');
  const selectedDocumentParser = hasDocumentParser
    ? validDocumentParser(dataProperty(record, 'selectedDocumentParser'))
    : LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER;
  const providers = parseProviderRecord(dataProperty(record, 'providers'), true);
  const knowledgeInput = Object.hasOwn(record, 'knowledgeEngine')
    ? dataProperty(record, 'knowledgeEngine')
    : undefined;
  const legacyKnowledgeEngine =
    knowledgeInput !== undefined &&
    typeof knowledgeInput === 'object' &&
    knowledgeInput !== null &&
    Object.hasOwn(knowledgeInput, 'datasetId');
  let knowledgeEngine: OwnedKnowledgeEngineEntry | undefined;
  let googleBooksApiKey: Buffer | undefined;
  try {
    knowledgeEngine =
      knowledgeInput === undefined ? undefined : parseKnowledgeEngine(knowledgeInput, true);
    googleBooksApiKey = Object.hasOwn(record, 'googleBooks')
      ? parseGoogleBooks(dataProperty(record, 'googleBooks'), true)
      : undefined;
    const state: OwnedVaultState = {
      selectedProvider,
      selectedDocumentParser,
      providers,
      ...(knowledgeEngine === undefined ? {} : { knowledgeEngine }),
      ...(googleBooksApiKey === undefined ? {} : { googleBooksApiKey }),
    };
    if (selectedProvider !== null && providers[selectedProvider] === undefined) invalid();
    assertDocumentParserAvailable(selectedDocumentParser, providers);
    const canonical = !hasDocumentParser
      ? serializeLegacyState(state)
      : legacyKnowledgeEngine
        ? serializeLegacyKnowledgeState(state)
        : serializeState(state);
    try {
      if (!canonical.equals(raw)) invalid();
    } finally {
      canonical.fill(0);
    }
    return state;
  } catch (error) {
    for (const entry of Object.values(providers)) entry?.apiKey.fill(0);
    knowledgeEngine?.apiKey.fill(0);
    googleBooksApiKey?.fill(0);
    throw error;
  }
}

function parseKnowledgeEngine(input: unknown, persisted: boolean): OwnedKnowledgeEngineEntry {
  const entry = exactPlainRecord(
    input,
    ['id', 'apiKey', 'endpoint', 'targetId', 'datasetId'],
    true,
  );
  const legacy =
    Object.hasOwn(entry, 'datasetId') &&
    !Object.hasOwn(entry, 'id') &&
    !Object.hasOwn(entry, 'targetId');
  const current =
    Object.hasOwn(entry, 'id') &&
    Object.hasOwn(entry, 'targetId') &&
    !Object.hasOwn(entry, 'datasetId');
  if (
    (!legacy && !current) ||
    !Object.hasOwn(entry, 'apiKey') ||
    !Object.hasOwn(entry, 'endpoint')
  ) {
    invalid();
  }
  const apiKey = persisted
    ? apiKeyFromPersisted(dataProperty(entry, 'apiKey'))
    : apiKeyFromReplacement(dataProperty(entry, 'apiKey'));
  try {
    const id = legacy ? 'ragflow' : validKnowledgeEngine(dataProperty(entry, 'id'));
    const endpoint = validText(dataProperty(entry, 'endpoint'), MAX_KNOWLEDGE_ENDPOINT_BYTES);
    const targetId = validText(
      dataProperty(entry, legacy ? 'datasetId' : 'targetId'),
      MAX_KNOWLEDGE_TARGET_ID_BYTES,
    );
    assertKnowledgeCoordinates(id, endpoint, targetId);
    return {
      id,
      apiKey,
      endpoint,
      targetId,
    };
  } catch (error) {
    apiKey.fill(0);
    throw error;
  }
}

function parseGoogleBooks(input: unknown, persisted: boolean): Buffer {
  const entry = exactPlainRecord(input, ['apiKey']);
  return persisted
    ? apiKeyFromPersisted(dataProperty(entry, 'apiKey'))
    : apiKeyFromReplacement(dataProperty(entry, 'apiKey'));
}

function validKnowledgeEngine(input: unknown): LocalAlphaKnowledgeEngine {
  if (typeof input !== 'string' || !KNOWLEDGE_ENGINE_SET.has(input)) invalid();
  return input as LocalAlphaKnowledgeEngine;
}

function assertKnowledgeCoordinates(
  id: LocalAlphaKnowledgeEngine,
  endpoint: string,
  targetId: string,
): void {
  if (!isSidecarOrigin(endpoint)) invalid();
  if (id === 'anythingllm') {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(targetId)) invalid();
    return;
  }
  if (!/^[0-9a-f]{32}$/u.test(targetId)) invalid();
}

function parseProviderRecord(
  input: unknown,
  persisted: boolean,
): Partial<Record<LocalAlphaGenerationProvider, OwnedProviderEntry>> {
  const record = exactPlainRecord(input);
  const keys = Reflect.ownKeys(record);
  if (keys.length > PROVIDERS.length) invalid();
  const result: Partial<Record<LocalAlphaGenerationProvider, OwnedProviderEntry>> = {};
  try {
    for (const key of keys) {
      if (typeof key !== 'string' || !PROVIDER_SET.has(key)) invalid();
      const provider = key as LocalAlphaGenerationProvider;
      const entry = exactPlainRecord(
        dataProperty(record, provider),
        ['apiKey', 'model', 'retention', 'approvedForFamilyData', 'workspaceId'],
        true,
      );
      const apiKeyInput = dataProperty(entry, 'apiKey');
      const apiKey = persisted
        ? apiKeyFromPersisted(apiKeyInput)
        : apiKeyFromReplacement(apiKeyInput);
      try {
        const model = validText(dataProperty(entry, 'model'), MAX_MODEL_BYTES);
        const retention = validRetention(dataProperty(entry, 'retention'));
        const approvedForFamilyData = dataProperty(entry, 'approvedForFamilyData');
        if (typeof approvedForFamilyData !== 'boolean') invalid();
        const workspaceId = Object.hasOwn(entry, 'workspaceId')
          ? validText(dataProperty(entry, 'workspaceId'), MAX_WORKSPACE_ID_BYTES)
          : undefined;
        result[provider] = {
          apiKey,
          model,
          ...(workspaceId === undefined ? {} : { workspaceId }),
          retention,
          approvedForFamilyData,
        };
      } catch (error) {
        apiKey.fill(0);
        throw error;
      }
    }
    return result;
  } catch (error) {
    for (const entry of Object.values(result)) entry?.apiKey.fill(0);
    throw error;
  }
}

function apiKeyFromReplacement(input: unknown): Buffer {
  if (
    !(input instanceof Uint8Array) ||
    input.byteLength < 1 ||
    input.byteLength > MAX_API_KEY_BYTES
  ) {
    invalid();
  }
  const copy = Buffer.from(input);
  try {
    assertVisibleAsciiApiKey(copy);
    return copy;
  } catch (error) {
    copy.fill(0);
    throw error;
  }
}

function apiKeyFromPersisted(input: unknown): Buffer {
  if (typeof input !== 'string') invalid();
  const copy = Buffer.from(input, 'utf8');
  try {
    if (copy.toString('utf8') !== input) invalid();
    assertVisibleAsciiApiKey(copy);
    return copy;
  } catch (error) {
    copy.fill(0);
    throw error;
  }
}

function assertVisibleAsciiApiKey(value: Buffer): void {
  if (value.byteLength < 1 || value.byteLength > MAX_API_KEY_BYTES) invalid();
  for (const byte of value) if (byte < 0x21 || byte > 0x7e) invalid();
}

function validText(input: unknown, maxBytes: number): string {
  if (typeof input !== 'string' || input.length < 1 || input.trim() !== input) invalid();
  const bytes = Buffer.byteLength(input, 'utf8');
  if (bytes < 1 || bytes > maxBytes || input.normalize('NFC') !== input) {
    invalid();
  }
  if (Buffer.from(input, 'utf8').toString('utf8') !== input) invalid();
  for (let index = 0; index < input.length; index += 1) {
    const codeUnit = input.charCodeAt(index);
    if (codeUnit <= 0x1f || (codeUnit >= 0x7f && codeUnit <= 0x9f)) invalid();
  }
  return input;
}

function validProvider(input: unknown): LocalAlphaGenerationProvider {
  if (typeof input !== 'string' || !PROVIDER_SET.has(input)) invalid();
  return input as LocalAlphaGenerationProvider;
}

function validNullableProvider(input: unknown): LocalAlphaGenerationProvider | null {
  return input === null ? null : validProvider(input);
}

function validDocumentParser(input: unknown): LocalAlphaDocumentParser {
  if (typeof input !== 'string' || !DOCUMENT_PARSER_SET.has(input)) invalid();
  return input as LocalAlphaDocumentParser;
}

function assertDocumentParserAvailable(
  parser: LocalAlphaDocumentParser,
  providers: Partial<Record<LocalAlphaGenerationProvider, OwnedProviderEntry>>,
): void {
  if (
    parser === 'qwen_ocr' &&
    (providers.qwen === undefined || !providers.qwen.approvedForFamilyData)
  ) {
    invalid();
  }
}

function validRetention(input: unknown): LocalAlphaProviderRetention {
  if (input !== 'none' && input !== 'contractual') invalid();
  return input;
}

function serializeState(state: OwnedVaultState): Buffer {
  const providers: Record<string, unknown> = {};
  for (const provider of PROVIDERS) {
    const entry = state.providers[provider];
    if (entry === undefined) continue;
    providers[provider] = {
      apiKey: entry.apiKey.toString('utf8'),
      model: entry.model,
      ...(entry.workspaceId === undefined ? {} : { workspaceId: entry.workspaceId }),
      retention: entry.retention,
      approvedForFamilyData: entry.approvedForFamilyData,
    };
  }
  const serialized = Buffer.from(
    `${JSON.stringify({
      version: 1,
      selectedProvider: state.selectedProvider,
      selectedDocumentParser: state.selectedDocumentParser,
      providers,
      ...(state.knowledgeEngine === undefined
        ? {}
        : {
            knowledgeEngine: {
              id: state.knowledgeEngine.id,
              apiKey: state.knowledgeEngine.apiKey.toString('utf8'),
              endpoint: state.knowledgeEngine.endpoint,
              targetId: state.knowledgeEngine.targetId,
            },
          }),
      ...(state.googleBooksApiKey === undefined
        ? {}
        : { googleBooks: { apiKey: state.googleBooksApiKey.toString('utf8') } }),
    })}\n`,
    'utf8',
  );
  if (serialized.byteLength < 1 || serialized.byteLength > MAX_FILE_BYTES) {
    serialized.fill(0);
    invalid();
  }
  return serialized;
}

/** Exact serializer for accepting the pre-AnythingLLM RAGFlow-only C1 wire shape. */
function serializeLegacyKnowledgeState(state: OwnedVaultState): Buffer {
  if (state.knowledgeEngine?.id !== 'ragflow') invalid();
  const providers: Record<string, unknown> = {};
  for (const provider of PROVIDERS) {
    const entry = state.providers[provider];
    if (entry === undefined) continue;
    providers[provider] = {
      apiKey: entry.apiKey.toString('utf8'),
      model: entry.model,
      ...(entry.workspaceId === undefined ? {} : { workspaceId: entry.workspaceId }),
      retention: entry.retention,
      approvedForFamilyData: entry.approvedForFamilyData,
    };
  }
  const serialized = Buffer.from(
    `${JSON.stringify({
      version: 1,
      selectedProvider: state.selectedProvider,
      selectedDocumentParser: state.selectedDocumentParser,
      providers,
      knowledgeEngine: {
        apiKey: state.knowledgeEngine.apiKey.toString('utf8'),
        endpoint: state.knowledgeEngine.endpoint,
        datasetId: state.knowledgeEngine.targetId,
      },
    })}\n`,
    'utf8',
  );
  if (serialized.byteLength < 1 || serialized.byteLength > MAX_FILE_BYTES) {
    serialized.fill(0);
    invalid();
  }
  return serialized;
}

/** Exact serializer for accepting the pre-document-parser version-1 wire shape. */
function serializeLegacyState(state: OwnedVaultState): Buffer {
  if (state.selectedDocumentParser !== LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER) invalid();
  const providers: Record<string, unknown> = {};
  for (const provider of PROVIDERS) {
    const entry = state.providers[provider];
    if (entry === undefined) continue;
    providers[provider] = {
      apiKey: entry.apiKey.toString('utf8'),
      model: entry.model,
      ...(entry.workspaceId === undefined ? {} : { workspaceId: entry.workspaceId }),
      retention: entry.retention,
      approvedForFamilyData: entry.approvedForFamilyData,
    };
  }
  const serialized = Buffer.from(
    `${JSON.stringify({ version: 1, selectedProvider: state.selectedProvider, providers })}\n`,
    'utf8',
  );
  if (serialized.byteLength < 1 || serialized.byteLength > MAX_FILE_BYTES) {
    serialized.fill(0);
    invalid();
  }
  return serialized;
}

function snapshotState(state: OwnedVaultState): LocalAlphaProviderVaultSnapshot {
  const providers: Partial<Record<LocalAlphaGenerationProvider, LocalAlphaProviderSnapshotEntry>> =
    {};
  for (const provider of PROVIDERS) {
    const entry = state.providers[provider];
    if (entry === undefined) continue;
    providers[provider] = freezeSnapshotEntry(entry);
  }
  return Object.freeze({
    version: 1 as const,
    selectedProvider: state.selectedProvider,
    selectedDocumentParser: state.selectedDocumentParser,
    providers: Object.freeze(providers),
    ...(state.knowledgeEngine === undefined
      ? {}
      : { knowledgeEngine: freezeKnowledgeSnapshotEntry(state.knowledgeEngine) }),
    ...(state.googleBooksApiKey === undefined
      ? {}
      : { googleBooks: Object.freeze({ apiKeyConfigured: true as const }) }),
  });
}

function freezeKnowledgeSnapshotEntry(entry: {
  readonly id: LocalAlphaKnowledgeEngine;
  readonly endpoint: string;
  readonly targetId: string;
}): LocalAlphaKnowledgeEngineSnapshotEntry {
  return Object.freeze({
    id: entry.id,
    apiKeyConfigured: true as const,
    endpoint: entry.endpoint,
    targetId: entry.targetId,
  });
}

function freezeSnapshotEntry(entry: {
  readonly model: string;
  readonly workspaceId?: string;
  readonly retention: LocalAlphaProviderRetention;
  readonly approvedForFamilyData: boolean;
}): LocalAlphaProviderSnapshotEntry {
  return Object.freeze({
    apiKeyConfigured: true as const,
    model: entry.model,
    ...(entry.workspaceId === undefined ? {} : { workspaceId: entry.workspaceId }),
    retention: entry.retention,
    approvedForFamilyData: entry.approvedForFamilyData,
  });
}

function freezeCredentialSnapshot(
  provider: LocalAlphaGenerationProvider,
  entry: {
    readonly model: string;
    readonly workspaceId?: string;
    readonly retention: LocalAlphaProviderRetention;
    readonly approvedForFamilyData: boolean;
  },
): Readonly<LocalAlphaProviderSnapshotEntry & { provider: LocalAlphaGenerationProvider }> {
  return Object.freeze({ provider, ...freezeSnapshotEntry(entry) });
}

function emptyState(): OwnedVaultState {
  return {
    selectedProvider: null,
    selectedDocumentParser: LOCAL_ALPHA_DEFAULT_DOCUMENT_PARSER,
    providers: {},
  };
}

function clearState(state: OwnedVaultState): void {
  for (const entry of Object.values(state.providers)) entry?.apiKey.fill(0);
  state.knowledgeEngine?.apiKey.fill(0);
  state.googleBooksApiKey?.fill(0);
}

function exactPlainRecord(
  input: unknown,
  allowedKeys?: readonly string[],
  optionalAllowedKeys = false,
): Record<PropertyKey, unknown> {
  if (typeof input !== 'object' || input === null) invalid();
  const prototype = Object.getPrototypeOf(input) as unknown;
  if (prototype !== Object.prototype && prototype !== null) invalid();
  const record = input as Record<PropertyKey, unknown>;
  const keys = Reflect.ownKeys(record);
  if (allowedKeys !== undefined) {
    const allowed = new Set(allowedKeys);
    if (keys.some((key) => typeof key !== 'string' || !allowed.has(key))) invalid();
    if (!optionalAllowedKeys && keys.length !== allowedKeys.length) invalid();
    if (!optionalAllowedKeys && allowedKeys.some((key) => !Object.hasOwn(record, key))) invalid();
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) invalid();
  }
  return record;
}

function dataProperty(record: Record<PropertyKey, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) invalid();
  return descriptor.value;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    Object.getOwnPropertyDescriptor(error, 'code')?.value === code
  );
}

function invalid(): never {
  throw new LocalAlphaProviderVaultError();
}
