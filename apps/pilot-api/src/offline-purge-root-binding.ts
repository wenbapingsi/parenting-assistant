import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative } from 'node:path';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

import {
  attestLocalPilotOfflineColdArchive,
  type LocalPilotColdArchiveArtifactIdentity,
} from './offline-cold-archive.js';
import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';

export const LOCAL_PILOT_PURGE_ROOT_BINDING_CONTRACT =
  'local-pilot-synthetic-purge-root-binding-v1' as const;
export const LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED =
  'LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED' as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const DIRECTORY_MODE = 0o700n;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const DECIMAL_IDENTITY_PATTERN = /^(?:0|[1-9][0-9]*)$/u;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const ROOT_BASENAMES = Object.freeze({
  source: 'data',
  archive: 'cold-archive',
  archiveKey: 'cold-archive-key',
  watermark: 'purge-watermark',
  quarantine: 'quarantine',
} as const);
const INPUT_KEYS = [
  'sourceRoot',
  'archiveRoot',
  'archiveKeyRoot',
  'watermarkRoot',
  'quarantineRoot',
  'sourceUid',
  'sourceGid',
  'artifactUid',
  'artifactGid',
  'sourceVolumeReceiptSha256',
  'stopEvidenceSha256',
  'plaintextArchiveSha256',
] as const;
const BINDING_KEYS = [
  'contract',
  'version',
  'profile',
  'migrations',
  'sourceVolumeReceiptSha256',
  'stopEvidenceSha256',
  'plaintextArchiveSha256',
  'sourceUid',
  'sourceGid',
  'artifactUid',
  'artifactGid',
  'roots',
  'artifacts',
] as const;
const ROOTS_KEYS = ['source', 'archive', 'archiveKey', 'watermark', 'quarantine'] as const;
const EXISTING_ROOT_KEYS = [
  'path',
  'parentPath',
  'parentDevice',
  'parentInode',
  'device',
  'inode',
  'state',
] as const;
const ABSENT_ROOT_KEYS = ['path', 'parentPath', 'parentDevice', 'parentInode', 'state'] as const;
const MIGRATION_KEYS = ['name', 'sha256'] as const;
const ARTIFACTS_KEYS = ['archive', 'manifest', 'completion', 'key'] as const;
const ARTIFACT_IDENTITY_KEYS = [
  'path',
  'device',
  'inode',
  'uid',
  'gid',
  'mode',
  'nlink',
  'size',
  'ctimeNanoseconds',
  'mtimeNanoseconds',
  'sha256',
] as const;

export type LocalPilotPurgeExistingRootIdentity = Readonly<{
  path: string;
  parentPath: string;
  parentDevice: string;
  parentInode: string;
  device: string;
  inode: string;
  state: 'existing';
}>;

export type LocalPilotPurgeAbsentRootIdentity = Readonly<{
  path: string;
  parentPath: string;
  parentDevice: string;
  parentInode: string;
  state: 'absent';
}>;

export type LocalPilotPurgeRootBinding = Readonly<{
  contract: typeof LOCAL_PILOT_PURGE_ROOT_BINDING_CONTRACT;
  version: 1;
  profile: typeof PROFILE.profile;
  migrations: typeof LOCAL_PILOT_MIGRATIONS;
  sourceVolumeReceiptSha256: string;
  stopEvidenceSha256: string;
  plaintextArchiveSha256: string;
  sourceUid: number;
  sourceGid: number;
  artifactUid: number;
  artifactGid: number;
  roots: Readonly<{
    source: LocalPilotPurgeExistingRootIdentity;
    archive: LocalPilotPurgeExistingRootIdentity;
    archiveKey: LocalPilotPurgeExistingRootIdentity;
    watermark: LocalPilotPurgeExistingRootIdentity;
    quarantine: LocalPilotPurgeAbsentRootIdentity;
  }>;
  artifacts: Readonly<{
    archive: LocalPilotColdArchiveArtifactIdentity;
    manifest: LocalPilotColdArchiveArtifactIdentity;
    completion: LocalPilotColdArchiveArtifactIdentity;
    key: LocalPilotColdArchiveArtifactIdentity;
  }>;
}>;

export type LocalPilotPurgeRootBindingInput = Readonly<{
  sourceRoot: string;
  archiveRoot: string;
  archiveKeyRoot: string;
  watermarkRoot: string;
  quarantineRoot: string;
  sourceUid: number;
  sourceGid: number;
  artifactUid: number;
  artifactGid: number;
  sourceVolumeReceiptSha256: string;
  stopEvidenceSha256: string;
  plaintextArchiveSha256: string;
}>;

export type LocalPilotPurgeWatermarkBindingContext = Readonly<{
  binding: LocalPilotPurgeRootBinding;
  bindingSha256: string;
  watermark: LocalPilotPurgeExistingRootIdentity;
}>;

export class LocalPilotPurgeRootBindingError extends Error {
  readonly code = LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED;

  constructor() {
    super(LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED);
    this.name = 'LocalPilotPurgeRootBindingError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{ name: string; code: typeof LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

/**
 * Captures the exact post-publication rollback-set identities. The quarantine target must still be
 * absent, so this is suitable only before primary purge sequence 1 is allowed to publish.
 */
export async function createLocalPilotPurgeRootBinding(
  value: LocalPilotPurgeRootBindingInput,
): Promise<LocalPilotPurgeRootBinding> {
  try {
    const input = normalizeBindingInput(value);
    const rootsBefore = await attestLayout(input);
    const archive = await attestLocalPilotOfflineColdArchive({
      archiveRoot: input.archiveRoot,
      keyRoot: input.archiveKeyRoot,
      sourceVolumeReceiptSha256: input.sourceVolumeReceiptSha256,
      uid: input.artifactUid,
      gid: input.artifactGid,
    });
    if (archive.plaintextArchiveSha256 !== input.plaintextArchiveSha256) return fail();
    const rootsAfter = await attestLayout(input);
    if (JSON.stringify(rootsBefore) !== JSON.stringify(rootsAfter)) return fail();
    return normalizedBinding(input, rootsAfter, archive.artifacts);
  } catch {
    return fail();
  }
}

/** Revalidates every bound path and inode immediately before primary purge sequence 1. */
export async function attestLocalPilotPrimaryPurgeRootBinding(
  value: LocalPilotPurgeRootBinding,
): Promise<LocalPilotPurgeRootBinding> {
  try {
    const expected = normalizeLocalPilotPurgeRootBinding(value);
    const observed = await createLocalPilotPurgeRootBinding({
      sourceRoot: expected.roots.source.path,
      archiveRoot: expected.roots.archive.path,
      archiveKeyRoot: expected.roots.archiveKey.path,
      watermarkRoot: expected.roots.watermark.path,
      quarantineRoot: expected.roots.quarantine.path,
      sourceUid: expected.sourceUid,
      sourceGid: expected.sourceGid,
      artifactUid: expected.artifactUid,
      artifactGid: expected.artifactGid,
      sourceVolumeReceiptSha256: expected.sourceVolumeReceiptSha256,
      stopEvidenceSha256: expected.stopEvidenceSha256,
      plaintextArchiveSha256: expected.plaintextArchiveSha256,
    });
    if (JSON.stringify(observed) !== JSON.stringify(expected)) return fail();
    return expected;
  } catch {
    return fail();
  }
}

/** Normalizes a caller-held historical binding without touching rollback-set paths. */
export function normalizeLocalPilotPurgeRootBinding(value: unknown): LocalPilotPurgeRootBinding {
  try {
    const record = exactRecord(value, BINDING_KEYS);
    if (
      record['contract'] !== LOCAL_PILOT_PURGE_ROOT_BINDING_CONTRACT ||
      record['version'] !== 1 ||
      record['profile'] !== PROFILE.profile
    ) {
      return fail();
    }
    const sourceUid = exactOwner(record['sourceUid']);
    const sourceGid = exactOwner(record['sourceGid']);
    const artifactUid = exactOwner(record['artifactUid']);
    const artifactGid = exactOwner(record['artifactGid']);
    const rootsRecord = exactRecord(record['roots'], ROOTS_KEYS);
    const roots = Object.freeze({
      source: normalizeExistingRoot(rootsRecord['source'], ROOT_BASENAMES.source),
      archive: normalizeExistingRoot(rootsRecord['archive'], ROOT_BASENAMES.archive),
      archiveKey: normalizeExistingRoot(rootsRecord['archiveKey'], ROOT_BASENAMES.archiveKey),
      watermark: normalizeExistingRoot(rootsRecord['watermark'], ROOT_BASENAMES.watermark),
      quarantine: normalizeAbsentRoot(rootsRecord['quarantine'], ROOT_BASENAMES.quarantine),
    });
    const artifactsRecord = exactRecord(record['artifacts'], ARTIFACTS_KEYS);
    const artifacts = Object.freeze({
      archive: normalizeArtifactIdentity(artifactsRecord['archive']),
      manifest: normalizeArtifactIdentity(artifactsRecord['manifest']),
      completion: normalizeArtifactIdentity(artifactsRecord['completion']),
      key: normalizeArtifactIdentity(artifactsRecord['key']),
    });
    assertIndependentRoots(roots);
    assertArtifactPaths(roots, artifacts, artifactUid, artifactGid);
    return Object.freeze({
      contract: LOCAL_PILOT_PURGE_ROOT_BINDING_CONTRACT,
      version: 1 as const,
      profile: PROFILE.profile,
      migrations: exactMigrations(record['migrations']),
      sourceVolumeReceiptSha256: exactSha256(record['sourceVolumeReceiptSha256']),
      stopEvidenceSha256: exactSha256(record['stopEvidenceSha256']),
      plaintextArchiveSha256: exactSha256(record['plaintextArchiveSha256']),
      sourceUid,
      sourceGid,
      artifactUid,
      artifactGid,
      roots,
      artifacts,
    });
  } catch {
    return fail();
  }
}

export function localPilotPurgeRootBindingSha256(value: unknown): string {
  const binding = normalizeLocalPilotPurgeRootBinding(value);
  const bytes = Buffer.from(JSON.stringify(binding), 'utf8');
  try {
    return createHash('sha256').update(bytes).digest('hex');
  } finally {
    bytes.fill(0);
  }
}

/** Checks the private binding supplied to every watermark open/read/publish/recover call. */
export function localPilotPurgeWatermarkBindingContext(
  value: unknown,
  root: string,
  uid: number,
  gid: number,
): LocalPilotPurgeWatermarkBindingContext {
  try {
    const binding = normalizeLocalPilotPurgeRootBinding(value);
    if (
      binding.roots.watermark.path !== root ||
      binding.artifactUid !== uid ||
      binding.artifactGid !== gid
    ) {
      return fail();
    }
    return Object.freeze({
      binding,
      bindingSha256: localPilotPurgeRootBindingSha256(binding),
      watermark: binding.roots.watermark,
    });
  } catch {
    return fail();
  }
}

type NormalizedBindingInput = Readonly<{
  sourceRoot: string;
  archiveRoot: string;
  archiveKeyRoot: string;
  watermarkRoot: string;
  quarantineRoot: string;
  sourceUid: number;
  sourceGid: number;
  artifactUid: number;
  artifactGid: number;
  sourceVolumeReceiptSha256: string;
  stopEvidenceSha256: string;
  plaintextArchiveSha256: string;
}>;

type ExactDirectory = Readonly<{
  path: string;
  handle: FileHandle;
  identity: BigIntStats;
}>;

function normalizeBindingInput(value: unknown): NormalizedBindingInput {
  const input = exactRecord(value, INPUT_KEYS);
  const normalized = Object.freeze({
    sourceRoot: exactRootPath(input['sourceRoot'], ROOT_BASENAMES.source),
    archiveRoot: exactRootPath(input['archiveRoot'], ROOT_BASENAMES.archive),
    archiveKeyRoot: exactRootPath(input['archiveKeyRoot'], ROOT_BASENAMES.archiveKey),
    watermarkRoot: exactRootPath(input['watermarkRoot'], ROOT_BASENAMES.watermark),
    quarantineRoot: exactRootPath(input['quarantineRoot'], ROOT_BASENAMES.quarantine),
    sourceUid: exactOwner(input['sourceUid']),
    sourceGid: exactOwner(input['sourceGid']),
    artifactUid: exactOwner(input['artifactUid']),
    artifactGid: exactOwner(input['artifactGid']),
    sourceVolumeReceiptSha256: exactSha256(input['sourceVolumeReceiptSha256']),
    stopEvidenceSha256: exactSha256(input['stopEvidenceSha256']),
    plaintextArchiveSha256: exactSha256(input['plaintextArchiveSha256']),
  });
  assertIndependentPaths([
    normalized.sourceRoot,
    normalized.archiveRoot,
    normalized.archiveKeyRoot,
    normalized.watermarkRoot,
    normalized.quarantineRoot,
  ]);
  return normalized;
}

async function attestLayout(
  input: NormalizedBindingInput,
): Promise<LocalPilotPurgeRootBinding['roots']> {
  const source = await attestExistingRoot(input.sourceRoot, input.sourceUid, input.sourceGid);
  const archive = await attestExistingRoot(input.archiveRoot, input.artifactUid, input.artifactGid);
  const archiveKey = await attestExistingRoot(
    input.archiveKeyRoot,
    input.artifactUid,
    input.artifactGid,
  );
  const watermark = await attestExistingRoot(
    input.watermarkRoot,
    input.artifactUid,
    input.artifactGid,
  );
  const quarantine = await attestAbsentRoot(input.quarantineRoot);
  const roots = Object.freeze({ source, archive, archiveKey, watermark, quarantine });
  assertIndependentRoots(roots);
  return roots;
}

async function attestExistingRoot(
  path: string,
  uid: number,
  gid: number,
): Promise<LocalPilotPurgeExistingRootIdentity> {
  let parent: ExactDirectory | undefined;
  let directory: ExactDirectory | undefined;
  try {
    parent = await openCanonicalDirectory(dirname(path));
    directory = await openCanonicalDirectory(path, uid, gid);
    await assertSameDirectory(parent);
    await assertSameDirectory(directory);
    return Object.freeze({
      path,
      parentPath: parent.path,
      parentDevice: parent.identity.dev.toString(),
      parentInode: parent.identity.ino.toString(),
      device: directory.identity.dev.toString(),
      inode: directory.identity.ino.toString(),
      state: 'existing' as const,
    });
  } finally {
    await directory?.handle.close().catch(() => undefined);
    await parent?.handle.close().catch(() => undefined);
  }
}

async function attestAbsentRoot(path: string): Promise<LocalPilotPurgeAbsentRootIdentity> {
  let parent: ExactDirectory | undefined;
  try {
    parent = await openCanonicalDirectory(dirname(path));
    await assertPathAbsent(path);
    await assertSameDirectory(parent);
    await assertPathAbsent(path);
    return Object.freeze({
      path,
      parentPath: parent.path,
      parentDevice: parent.identity.dev.toString(),
      parentInode: parent.identity.ino.toString(),
      state: 'absent' as const,
    });
  } finally {
    await parent?.handle.close().catch(() => undefined);
  }
}

async function openCanonicalDirectory(
  path: string,
  uid?: number,
  gid?: number,
): Promise<ExactDirectory> {
  if (
    process.platform === 'win32' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0 ||
    typeof constants.O_DIRECTORY !== 'number' ||
    constants.O_DIRECTORY === 0 ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    (await realpath(path)) !== path
  ) {
    return fail();
  }
  const linked = await lstat(path, { bigint: true });
  assertDirectory(linked, uid, gid);
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameDirectoryIdentity(linked, opened);
    assertDirectory(opened, uid, gid);
    return Object.freeze({ path, handle, identity: opened });
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

async function assertSameDirectory(directory: ExactDirectory): Promise<void> {
  if ((await realpath(directory.path)) !== directory.path) return fail();
  const linked = await lstat(directory.path, { bigint: true });
  const opened = await directory.handle.stat({ bigint: true });
  assertSameDirectoryIdentity(directory.identity, linked);
  assertSameDirectoryIdentity(directory.identity, opened);
}

function normalizedBinding(
  input: NormalizedBindingInput,
  roots: LocalPilotPurgeRootBinding['roots'],
  artifacts: LocalPilotPurgeRootBinding['artifacts'],
): LocalPilotPurgeRootBinding {
  return Object.freeze({
    contract: LOCAL_PILOT_PURGE_ROOT_BINDING_CONTRACT,
    version: 1 as const,
    profile: PROFILE.profile,
    migrations: LOCAL_PILOT_MIGRATIONS,
    sourceVolumeReceiptSha256: input.sourceVolumeReceiptSha256,
    stopEvidenceSha256: input.stopEvidenceSha256,
    plaintextArchiveSha256: input.plaintextArchiveSha256,
    sourceUid: input.sourceUid,
    sourceGid: input.sourceGid,
    artifactUid: input.artifactUid,
    artifactGid: input.artifactGid,
    roots,
    artifacts,
  });
}

function normalizeExistingRoot(
  value: unknown,
  expectedBasename: string,
): LocalPilotPurgeExistingRootIdentity {
  const root = exactRecord(value, EXISTING_ROOT_KEYS);
  if (root['state'] !== 'existing') return fail();
  const path = exactRootPath(root['path'], expectedBasename);
  const parentPath = exactParentPath(root['parentPath'], path);
  return Object.freeze({
    path,
    parentPath,
    parentDevice: exactIdentity(root['parentDevice']),
    parentInode: exactIdentity(root['parentInode']),
    device: exactIdentity(root['device']),
    inode: exactIdentity(root['inode']),
    state: 'existing' as const,
  });
}

function normalizeAbsentRoot(
  value: unknown,
  expectedBasename: string,
): LocalPilotPurgeAbsentRootIdentity {
  const root = exactRecord(value, ABSENT_ROOT_KEYS);
  if (root['state'] !== 'absent') return fail();
  const path = exactRootPath(root['path'], expectedBasename);
  const parentPath = exactParentPath(root['parentPath'], path);
  return Object.freeze({
    path,
    parentPath,
    parentDevice: exactIdentity(root['parentDevice']),
    parentInode: exactIdentity(root['parentInode']),
    state: 'absent' as const,
  });
}

function normalizeArtifactIdentity(value: unknown): LocalPilotColdArchiveArtifactIdentity {
  const identity = exactRecord(value, ARTIFACT_IDENTITY_KEYS);
  const path = exactAbsolutePath(identity['path']);
  const mode = exactBoundedInteger(identity['mode'], 0, 0o7777);
  const nlink = exactIdentity(identity['nlink']);
  if (mode !== 0o400 || nlink !== '1') return fail();
  return Object.freeze({
    path,
    device: exactIdentity(identity['device']),
    inode: exactIdentity(identity['inode']),
    uid: exactOwner(identity['uid']),
    gid: exactOwner(identity['gid']),
    mode,
    nlink,
    size: exactBoundedInteger(identity['size'], 1, 64 * 1024 * 1024 + 16),
    ctimeNanoseconds: exactIdentity(identity['ctimeNanoseconds']),
    mtimeNanoseconds: exactIdentity(identity['mtimeNanoseconds']),
    sha256: exactSha256(identity['sha256']),
  });
}

function assertArtifactPaths(
  roots: LocalPilotPurgeRootBinding['roots'],
  artifacts: LocalPilotPurgeRootBinding['artifacts'],
  artifactUid: number,
  artifactGid: number,
): void {
  const expected = Object.freeze({
    archive: join(roots.archive.path, 'archive.aes-256-gcm'),
    manifest: join(roots.archive.path, 'manifest.json'),
    completion: join(roots.archive.path, 'COMPLETE'),
    key: join(roots.archiveKey.path, 'archive.key'),
  });
  for (const name of ARTIFACTS_KEYS) {
    const artifact = artifacts[name];
    if (
      artifact.path !== expected[name] ||
      artifact.uid !== artifactUid ||
      artifact.gid !== artifactGid
    ) {
      return fail();
    }
  }
  const identities = ARTIFACTS_KEYS.map(
    (name) => `${artifacts[name].device}:${artifacts[name].inode}`,
  );
  const rootIdentities = [roots.archive, roots.archiveKey].map(
    (root) => `${root.device}:${root.inode}`,
  );
  if (
    new Set(identities).size !== identities.length ||
    identities.some((identity) => rootIdentities.includes(identity))
  ) {
    return fail();
  }
}

function assertIndependentRoots(roots: LocalPilotPurgeRootBinding['roots']): void {
  const all = [roots.source, roots.archive, roots.archiveKey, roots.watermark, roots.quarantine];
  assertIndependentPaths(all.map((root) => root.path));
  const existing = [roots.source, roots.archive, roots.archiveKey, roots.watermark];
  const identities = existing.map((root) => `${root.device}:${root.inode}`);
  if (new Set(identities).size !== identities.length) return fail();
  const parentIdentities = all.map((root) => `${root.parentDevice}:${root.parentInode}`);
  if (identities.some((identity) => parentIdentities.includes(identity))) return fail();
}

function assertIndependentPaths(paths: readonly string[]): void {
  for (const [index, left] of paths.entries()) {
    for (const right of paths.slice(index + 1)) {
      if (left === right || isAncestor(left, right) || isAncestor(right, left)) return fail();
    }
  }
}

function isAncestor(parent: string, child: string): boolean {
  const candidate = relative(parent, child);
  return candidate.length > 0 && !candidate.startsWith('..') && !isAbsolute(candidate);
}

function assertDirectory(stats: BigIntStats, uid?: number, gid?: number): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    (uid !== undefined && stats.uid !== BigInt(uid)) ||
    (gid !== undefined && stats.gid !== BigInt(gid)) ||
    (uid !== undefined && gid !== undefined && (stats.mode & 0o7777n) !== DIRECTORY_MODE)
  ) {
    return fail();
  }
}

function assertSameDirectoryIdentity(left: BigIntStats, right: BigIntStats): void {
  if (
    !right.isDirectory() ||
    right.isSymbolicLink() ||
    left.dev !== right.dev ||
    left.ino !== right.ino ||
    left.uid !== right.uid ||
    left.gid !== right.gid ||
    left.mode !== right.mode
  ) {
    return fail();
  }
}

async function assertPathAbsent(path: string): Promise<void> {
  try {
    await lstat(path);
  } catch (error) {
    if (isMissingPathError(error)) return;
    throw error;
  }
  return fail();
}

function exactMigrations(value: unknown): typeof LOCAL_PILOT_MIGRATIONS {
  if (!Array.isArray(value) || value.length !== LOCAL_PILOT_MIGRATIONS.length) return fail();
  for (const [index, candidate] of value.entries()) {
    const migration = exactRecord(candidate, MIGRATION_KEYS);
    const expected = LOCAL_PILOT_MIGRATIONS[index];
    if (
      expected === undefined ||
      migration['name'] !== expected.name ||
      migration['sha256'] !== expected.sha256
    ) {
      return fail();
    }
  }
  return LOCAL_PILOT_MIGRATIONS;
}

function exactRootPath(value: unknown, expectedBasename: string): string {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    !isAbsolute(value) ||
    value.endsWith('/') ||
    normalize(value) !== value ||
    basename(value) !== expectedBasename
  ) {
    return fail();
  }
  return value;
}

function exactAbsolutePath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    !isAbsolute(value) ||
    value.endsWith('/') ||
    normalize(value) !== value
  ) {
    return fail();
  }
  return value;
}

function exactParentPath(value: unknown, rootPath: string): string {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    !isAbsolute(value) ||
    value.endsWith('/') ||
    normalize(value) !== value ||
    value !== dirname(rootPath)
  ) {
    return fail();
  }
  return value;
}

function exactOwner(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 2_147_483_647
  ) {
    return fail();
  }
  return value;
}

function exactBoundedInteger(value: unknown, minimum: number, maximum: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    return fail();
  }
  return value;
}

function exactIdentity(value: unknown): string {
  if (
    typeof value !== 'string' ||
    DECIMAL_IDENTITY_PATTERN.exec(value)?.[0] !== value ||
    BigInt(value) < 0n
  ) {
    return fail();
  }
  return value;
}

function exactSha256(value: unknown): string {
  if (typeof value !== 'string' || SHA256_PATTERN.exec(value)?.[0] !== value) return fail();
  return value;
}

function exactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail();
  const prototype: unknown = Object.getPrototypeOf(value);
  const actual = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    actual.length !== keys.length ||
    !actual.every(
      (key) =>
        typeof key === 'string' &&
        keys.includes(key) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  ) {
    return fail();
  }
  return value as Record<Keys[number], unknown>;
}

function isMissingPathError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    Object.getOwnPropertyDescriptor(error, 'code')?.value === 'ENOENT'
  );
}

function fail(): never {
  throw new LocalPilotPurgeRootBindingError();
}
