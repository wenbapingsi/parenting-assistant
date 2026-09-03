import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, posix, relative } from 'node:path';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

import {
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME,
  readLocalPilotOfflineColdArchive,
} from './offline-cold-archive.js';
import {
  attestLocalPilotPrimaryPurgeRootBinding,
  createLocalPilotPurgeRootBinding,
  type LocalPilotPurgeRootBinding,
} from './offline-purge-root-binding.js';
import { LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME } from './offline-purge-watermark.js';
import {
  LOCAL_PILOT_MIGRATIONS,
  LOCAL_PILOT_OFFLINE_INIT_CONTRACT,
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
  LOCAL_PILOT_POSTGRESQL_VOLUME_NAME,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
  localPilotReceiptSha256,
  parseLocalPilotOfflineReceipt,
  renderLocalPilotPgdataCompletionMarker,
} from './offline-synthetic-contract.js';

export const LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT =
  'local-pilot-synthetic-cold-backup-plaintext-v1' as const;
export const LOCAL_PILOT_OFFLINE_COLD_BACKUP_STOP_EVIDENCE_CONTRACT =
  'local-pilot-synthetic-serving-stop-evidence-v1' as const;
export const LOCAL_PILOT_OFFLINE_COLD_BACKUP_QUARANTINE_ROOT_BASENAME = 'quarantine' as const;
export const LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED =
  'LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED' as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const PROJECT_NAME = 'parenting-assistant-local-pilot-v1' as const;
const VERSION = 1 as const;
const POSTGRESQL_MAJOR = 17 as const;
const DIRECTORY_MODE = 0o700n;
const FILE_MODE = 0o600n;
const MARKER_MODE = 0o400n;
const MAX_STOP_EVIDENCE_BYTES = 16 * 1024;
const MAX_RECEIPT_BYTES = 16 * 1024;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_SOURCE_BYTES = 47 * 1024 * 1024;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_ENTRY_COUNT = 16_384;
const MAX_PATH_BYTES = 512;
const MAX_PATH_DEPTH = 32;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const IMAGE_ID_PATTERN = /^sha256:[a-f0-9]{64}$/u;
const NONCE_PATTERN = /^[a-f0-9]{64}$/u;
const DECIMAL_IDENTITY_PATTERN = /^(?:0|[1-9][0-9]*)$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const ENTRY_NAME_PATTERN = /^[A-Za-z0-9._-]+$/u;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');

const STOP_EVIDENCE_KEYS = [
  'contract',
  'version',
  'profile',
  'project_name',
  'source_volume_name',
  'initializer_image_id',
  'initialization_nonce',
  'source_volume_receipt_sha256',
  'migrations',
  'source_uid',
  'source_gid',
  'artifact_uid',
  'artifact_gid',
  'stopped_at',
  'status',
  'serving_container_count',
  'postgresql_control_state',
  'backup_network_mode',
  'source_volume_access',
  'runtime_secrets_mounted',
  'recovery_secrets_mounted',
  'source_root',
  'archive_root',
  'archive_key_root',
  'watermark_root',
  'quarantine_root',
] as const;
const EXISTING_ROOT_KEYS = ['path', 'device', 'inode'] as const;
const ABSENT_ROOT_KEYS = ['path', 'parent_path', 'parent_device', 'parent_inode', 'state'] as const;
const MIGRATION_KEYS = ['name', 'sha256'] as const;
const INPUT_KEYS = ['stopEvidence', 'volumeReceipt'] as const;
const ARCHIVE_KEYS = [
  'contract',
  'version',
  'profile',
  'source_volume_receipt_sha256',
  'stop_evidence_sha256',
  'migrations',
  'pg_major',
  'entries',
] as const;
const DIRECTORY_ENTRY_KEYS = ['path', 'type', 'mode', 'uid', 'gid'] as const;
const FILE_ENTRY_KEYS = [
  'path',
  'type',
  'mode',
  'uid',
  'gid',
  'size',
  'sha256',
  'data_base64url',
] as const;

const ALLOWED_TOP_LEVEL_DIRECTORIES = new Set([
  'base',
  'global',
  'pg_commit_ts',
  'pg_dynshmem',
  'pg_logical',
  'pg_multixact',
  'pg_notify',
  'pg_replslot',
  'pg_serial',
  'pg_snapshots',
  'pg_stat',
  'pg_stat_tmp',
  'pg_subtrans',
  'pg_tblspc',
  'pg_twophase',
  'pg_wal',
  'pg_xact',
]);
const REQUIRED_TOP_LEVEL_DIRECTORIES = ['base', 'global', 'pg_wal'] as const;
const ALLOWED_TOP_LEVEL_FILES = new Set([
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
  'PG_VERSION',
  'pg_hba.conf',
  'pg_ident.conf',
  'postgresql.auto.conf',
  'postgresql.conf',
  'postmaster.opts',
]);
const REQUIRED_TOP_LEVEL_FILES = [
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
  'PG_VERSION',
  'pg_hba.conf',
  'postgresql.auto.conf',
  'postgresql.conf',
] as const;
const FORBIDDEN_ENTRY_NAMES = new Set([
  'archive-key',
  'cold-archive',
  'cold-archive-key',
  'purge-watermark',
  'quarantine',
  'recovery-secrets',
  'runtime-secrets',
]);
const FORBIDDEN_NAME_FRAGMENTS = [
  'cookie-hmac',
  'csrf-hmac',
  'database-url',
  'paf2-master',
  'proof-fingerprint',
  'recovery-password',
  'runtime-secret',
] as const;

export type LocalPilotColdBackupExistingRootIdentity = Readonly<{
  path: string;
  device: string;
  inode: string;
}>;

export type LocalPilotColdBackupAbsentRootIdentity = Readonly<{
  path: string;
  parentPath: string;
  parentDevice: string;
  parentInode: string;
  state: 'absent';
}>;

export type LocalPilotColdBackupRootIdentities = Readonly<{
  source: LocalPilotColdBackupExistingRootIdentity;
  archive: LocalPilotColdBackupAbsentRootIdentity;
  archiveKey: LocalPilotColdBackupAbsentRootIdentity;
  watermark: LocalPilotColdBackupExistingRootIdentity;
  quarantine: LocalPilotColdBackupAbsentRootIdentity;
}>;

export type LocalPilotColdBackupPlaintextDirectoryEntry = Readonly<{
  path: string;
  type: 'directory';
  mode: number;
  uid: number;
  gid: number;
}>;

export type LocalPilotColdBackupPlaintextFileEntry = Readonly<{
  path: string;
  type: 'file';
  mode: number;
  uid: number;
  gid: number;
  size: number;
  sha256: string;
  data_base64url: string;
}>;

export type LocalPilotColdBackupPlaintextEntry =
  LocalPilotColdBackupPlaintextDirectoryEntry | LocalPilotColdBackupPlaintextFileEntry;

export type LocalPilotColdBackupPlaintextArchive = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT;
  version: 1;
  profile: typeof PROFILE.profile;
  source_volume_receipt_sha256: string;
  stop_evidence_sha256: string;
  migrations: typeof LOCAL_PILOT_MIGRATIONS;
  pg_major: 17;
  entries: readonly LocalPilotColdBackupPlaintextEntry[];
}>;

export type LocalPilotOfflineColdBackupInput = Readonly<{
  /** Canonical receipt-bound launcher evidence; this module does not itself inspect Docker. */
  stopEvidence: string;
  volumeReceipt: string;
}>;

export type LocalPilotOfflineColdBackup = Readonly<{
  /** Caller-owned bounded plaintext. Pass directly to the AEAD publisher, then clear it. */
  plaintextArchive: Buffer;
  plaintextArchiveSha256: string;
  sourceVolumeReceiptSha256: string;
  stopEvidenceSha256: string;
  sourceByteCount: number;
  fileCount: number;
  directoryCount: number;
  sourceUid: number;
  sourceGid: number;
  artifactUid: number;
  artifactGid: number;
  roots: LocalPilotColdBackupRootIdentities;
}>;

export type LocalPilotOfflineColdBackupBindingEvidence = Pick<
  LocalPilotOfflineColdBackup,
  | 'plaintextArchiveSha256'
  | 'sourceVolumeReceiptSha256'
  | 'stopEvidenceSha256'
  | 'sourceUid'
  | 'sourceGid'
  | 'artifactUid'
  | 'artifactGid'
  | 'roots'
>;

export class LocalPilotOfflineColdBackupError extends Error {
  readonly code = LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED;

  constructor() {
    super(LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED);
    this.name = 'LocalPilotOfflineColdBackupError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{ name: string; code: typeof LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

/**
 * Reads one stopped synthetic PGDATA tree without following links and returns deterministic archive
 * bytes. The canonical stop evidence must be produced by a launcher after it independently inspects
 * Docker; accepting that evidence is not a claim that this filesystem module stopped containers.
 */
export async function createLocalPilotOfflineColdBackup(
  value: LocalPilotOfflineColdBackupInput,
): Promise<LocalPilotOfflineColdBackup> {
  let openedRoots: OpenedRoots | undefined;
  let collected: CollectedTree | undefined;
  let plaintextArchive: Buffer | undefined;
  let success = false;
  try {
    const input = exactRecord(value, INPUT_KEYS);
    const stopEvidenceSource = exactBoundedCanonicalSource(
      input['stopEvidence'],
      MAX_STOP_EVIDENCE_BYTES,
    );
    const evidence = parseStopEvidence(stopEvidenceSource);
    const volumeReceipt = exactBoundedCanonicalSource(input['volumeReceipt'], MAX_RECEIPT_BYTES);
    parseLocalPilotOfflineReceipt(
      volumeReceipt,
      evidence.initializerImageId,
      evidence.initializationNonce,
    );
    const sourceVolumeReceiptSha256 = localPilotReceiptSha256(volumeReceipt);
    if (sourceVolumeReceiptSha256 !== evidence.sourceVolumeReceiptSha256) {
      return fail();
    }

    openedRoots = await openAndAttestRoots(evidence);
    collected = await collectPgdataTree(openedRoots.source, evidence);
    validateCollectedPgdata(collected, evidence, sourceVolumeReceiptSha256);
    await attestCollectedTree(collected, openedRoots.source, evidence);
    await attestOtherRootsStable(openedRoots, evidence);

    const stopEvidenceSha256 = sha256(stopEvidenceSource);
    const archive = createPlaintextArchive(
      collected,
      sourceVolumeReceiptSha256,
      stopEvidenceSha256,
    );
    plaintextArchive = Buffer.from(JSON.stringify(archive), 'utf8');
    if (plaintextArchive.byteLength < 1 || plaintextArchive.byteLength > MAX_ARCHIVE_BYTES) {
      return fail();
    }
    assertCanonicalPlaintextArchive(plaintextArchive, archive);

    await attestCollectedTree(collected, openedRoots.source, evidence);
    await attestOtherRootsStable(openedRoots, evidence);
    success = true;
    return Object.freeze({
      plaintextArchive,
      plaintextArchiveSha256: sha256(plaintextArchive),
      sourceVolumeReceiptSha256,
      stopEvidenceSha256,
      sourceByteCount: collected.sourceByteCount,
      fileCount: collected.fileCount,
      directoryCount: collected.directoryCount,
      sourceUid: evidence.sourceUid,
      sourceGid: evidence.sourceGid,
      artifactUid: evidence.artifactUid,
      artifactGid: evidence.artifactGid,
      roots: evidence.roots,
    });
  } catch {
    return fail();
  } finally {
    if (!success) plaintextArchive?.fill(0);
    clearCollectedFiles(collected);
    await closeOpenedRoots(openedRoots);
  }
}

/**
 * Promotes the receipt-bound pre-publication identities into the exact post-publication binding
 * consumed by purge. Archive/key must now exist, while source/watermark remain the same inodes and
 * quarantine remains absent under the same parent inode.
 */
export async function createLocalPilotPurgeRootBindingFromColdBackup(
  backup: LocalPilotOfflineColdBackupBindingEvidence,
): Promise<LocalPilotPurgeRootBinding> {
  try {
    await authenticatePublishedArchiveForBinding(backup);
    const binding = await createLocalPilotPurgeRootBinding({
      sourceRoot: backup.roots.source.path,
      archiveRoot: backup.roots.archive.path,
      archiveKeyRoot: backup.roots.archiveKey.path,
      watermarkRoot: backup.roots.watermark.path,
      quarantineRoot: backup.roots.quarantine.path,
      sourceUid: backup.sourceUid,
      sourceGid: backup.sourceGid,
      artifactUid: backup.artifactUid,
      artifactGid: backup.artifactGid,
      sourceVolumeReceiptSha256: backup.sourceVolumeReceiptSha256,
      stopEvidenceSha256: backup.stopEvidenceSha256,
      plaintextArchiveSha256: backup.plaintextArchiveSha256,
    });
    if (
      !matchesExistingPrepublicationIdentity(binding.roots.source, backup.roots.source) ||
      !matchesExistingPrepublicationIdentity(binding.roots.watermark, backup.roots.watermark) ||
      !matchesPublishedPrepublicationIdentity(binding.roots.archive, backup.roots.archive) ||
      !matchesPublishedPrepublicationIdentity(binding.roots.archiveKey, backup.roots.archiveKey) ||
      binding.roots.quarantine.path !== backup.roots.quarantine.path ||
      binding.roots.quarantine.parentPath !== backup.roots.quarantine.parentPath ||
      binding.roots.quarantine.parentDevice !== backup.roots.quarantine.parentDevice ||
      binding.roots.quarantine.parentInode !== backup.roots.quarantine.parentInode
    ) {
      return fail();
    }
    await authenticatePublishedArchiveForBinding(backup);
    return await attestLocalPilotPrimaryPurgeRootBinding(binding);
  } catch {
    return fail();
  }
}

async function authenticatePublishedArchiveForBinding(
  backup: LocalPilotOfflineColdBackupBindingEvidence,
): Promise<void> {
  const decrypted = await readLocalPilotOfflineColdArchive({
    archiveRoot: backup.roots.archive.path,
    keyRoot: backup.roots.archiveKey.path,
    sourceVolumeReceiptSha256: backup.sourceVolumeReceiptSha256,
    uid: backup.artifactUid,
    gid: backup.artifactGid,
  });
  try {
    if (sha256(decrypted.plaintextArchive) !== backup.plaintextArchiveSha256) return fail();
  } finally {
    decrypted.plaintextArchive.fill(0);
  }
}

function matchesExistingPrepublicationIdentity(
  observed: Readonly<{ path: string; device: string; inode: string }>,
  expected: LocalPilotColdBackupExistingRootIdentity,
): boolean {
  return (
    observed.path === expected.path &&
    observed.device === expected.device &&
    observed.inode === expected.inode
  );
}

function matchesPublishedPrepublicationIdentity(
  observed: Readonly<{
    path: string;
    parentPath: string;
    parentDevice: string;
    parentInode: string;
  }>,
  expected: LocalPilotColdBackupAbsentRootIdentity,
): boolean {
  return (
    observed.path === expected.path &&
    observed.parentPath === expected.parentPath &&
    observed.parentDevice === expected.parentDevice &&
    observed.parentInode === expected.parentInode
  );
}

type ParsedStopEvidence = Readonly<{
  initializerImageId: string;
  initializationNonce: string;
  sourceVolumeReceiptSha256: string;
  sourceUid: number;
  sourceGid: number;
  artifactUid: number;
  artifactGid: number;
  stoppedAt: string;
  stoppedAtMilliseconds: number;
  roots: LocalPilotColdBackupRootIdentities;
}>;

type ExactDirectory = Readonly<{
  path: string;
  handle: FileHandle;
  identity: BigIntStats;
}>;

type OpenedAbsentTarget = Readonly<{
  evidence: LocalPilotColdBackupAbsentRootIdentity;
  parent: ExactDirectory;
}>;

type OpenedRoots = Readonly<{
  source: ExactDirectory;
  watermark: ExactDirectory;
  archive: OpenedAbsentTarget;
  archiveKey: OpenedAbsentTarget;
  quarantine: OpenedAbsentTarget;
}>;

type CollectedFile = Readonly<{
  relativePath: string;
  absolutePath: string;
  identity: BigIntStats;
  bytes: Buffer;
}>;

type CollectedDirectory = Readonly<{
  relativePath: string;
  absolutePath: string;
  identity: BigIntStats;
  childNames: readonly string[];
}>;

type CollectedTree = Readonly<{
  files: readonly CollectedFile[];
  directories: readonly CollectedDirectory[];
  sourceByteCount: number;
  fileCount: number;
  directoryCount: number;
}>;

type MutableCollection = {
  files: CollectedFile[];
  directories: CollectedDirectory[];
  sourceByteCount: number;
};

function parseStopEvidence(source: string): ParsedStopEvidence {
  const parsed = parseCanonicalRecord(source, STOP_EVIDENCE_KEYS);
  const initializerImageId = exactMatchingString(parsed['initializer_image_id'], IMAGE_ID_PATTERN);
  const initializationNonce = exactMatchingString(parsed['initialization_nonce'], NONCE_PATTERN);
  const sourceVolumeReceiptSha256 = exactMatchingString(
    parsed['source_volume_receipt_sha256'],
    SHA256_PATTERN,
  );
  const sourceUid = exactOwner(parsed['source_uid']);
  const sourceGid = exactOwner(parsed['source_gid']);
  const artifactUid = exactOwner(parsed['artifact_uid']);
  const artifactGid = exactOwner(parsed['artifact_gid']);
  const stoppedAt = exactNotFutureInstant(parsed['stopped_at']);
  const roots = Object.freeze({
    source: parseExistingRoot(parsed['source_root'], 'data'),
    archive: parseAbsentRoot(
      parsed['archive_root'],
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME,
    ),
    archiveKey: parseAbsentRoot(
      parsed['archive_key_root'],
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME,
    ),
    watermark: parseExistingRoot(
      parsed['watermark_root'],
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME,
    ),
    quarantine: parseAbsentRoot(
      parsed['quarantine_root'],
      LOCAL_PILOT_OFFLINE_COLD_BACKUP_QUARANTINE_ROOT_BASENAME,
    ),
  });
  assertIndependentRoots(roots);
  if (
    parsed['contract'] !== LOCAL_PILOT_OFFLINE_COLD_BACKUP_STOP_EVIDENCE_CONTRACT ||
    parsed['version'] !== VERSION ||
    parsed['profile'] !== PROFILE.profile ||
    parsed['project_name'] !== PROJECT_NAME ||
    parsed['source_volume_name'] !== LOCAL_PILOT_POSTGRESQL_VOLUME_NAME ||
    !isExactMigrations(parsed['migrations']) ||
    parsed['status'] !== 'cleanly_stopped' ||
    parsed['serving_container_count'] !== 0 ||
    parsed['postgresql_control_state'] !== 'shut down' ||
    parsed['backup_network_mode'] !== 'none' ||
    parsed['source_volume_access'] !== 'read_only' ||
    parsed['runtime_secrets_mounted'] !== false ||
    parsed['recovery_secrets_mounted'] !== false
  ) {
    return fail();
  }
  return Object.freeze({
    initializerImageId,
    initializationNonce,
    sourceVolumeReceiptSha256,
    sourceUid,
    sourceGid,
    artifactUid,
    artifactGid,
    stoppedAt,
    stoppedAtMilliseconds: Date.parse(stoppedAt),
    roots,
  });
}

function parseExistingRoot(
  value: unknown,
  expectedBasename: string,
): LocalPilotColdBackupExistingRootIdentity {
  const root = exactRecord(value, EXISTING_ROOT_KEYS);
  return Object.freeze({
    path: exactRootPath(root['path'], expectedBasename),
    device: exactDecimalIdentity(root['device']),
    inode: exactDecimalIdentity(root['inode']),
  });
}

function parseAbsentRoot(
  value: unknown,
  expectedBasename: string,
): LocalPilotColdBackupAbsentRootIdentity {
  const root = exactRecord(value, ABSENT_ROOT_KEYS);
  const path = exactRootPath(root['path'], expectedBasename);
  const parentPath = exactCanonicalPath(root['parent_path']);
  if (dirname(path) !== parentPath || root['state'] !== 'absent') return fail();
  return Object.freeze({
    path,
    parentPath,
    parentDevice: exactDecimalIdentity(root['parent_device']),
    parentInode: exactDecimalIdentity(root['parent_inode']),
    state: 'absent' as const,
  });
}

async function openAndAttestRoots(evidence: ParsedStopEvidence): Promise<OpenedRoots> {
  let source: ExactDirectory | undefined;
  let watermark: ExactDirectory | undefined;
  let archive: OpenedAbsentTarget | undefined;
  let archiveKey: OpenedAbsentTarget | undefined;
  let quarantine: OpenedAbsentTarget | undefined;
  try {
    source = await openExistingRoot(
      evidence.roots.source,
      evidence.sourceUid,
      evidence.sourceGid,
      false,
    );
    watermark = await openExistingRoot(
      evidence.roots.watermark,
      evidence.artifactUid,
      evidence.artifactGid,
      true,
    );
    archive = await openAbsentTarget(
      evidence.roots.archive,
      evidence.artifactUid,
      evidence.artifactGid,
    );
    archiveKey = await openAbsentTarget(
      evidence.roots.archiveKey,
      evidence.artifactUid,
      evidence.artifactGid,
    );
    quarantine = await openAbsentTarget(
      evidence.roots.quarantine,
      evidence.artifactUid,
      evidence.artifactGid,
    );
    return Object.freeze({ source, watermark, archive, archiveKey, quarantine });
  } catch (error) {
    await quarantine?.parent.handle.close().catch(() => undefined);
    await archiveKey?.parent.handle.close().catch(() => undefined);
    await archive?.parent.handle.close().catch(() => undefined);
    await watermark?.handle.close().catch(() => undefined);
    await source?.handle.close().catch(() => undefined);
    throw error;
  }
}

async function openExistingRoot(
  evidence: LocalPilotColdBackupExistingRootIdentity,
  uid: number,
  gid: number,
  requireEmpty: boolean,
): Promise<ExactDirectory> {
  const directory = await openExactDirectory(evidence.path, uid, gid);
  try {
    assertExpectedIdentity(directory.identity, evidence.device, evidence.inode);
    if (requireEmpty && (await readdir(directory.path)).length !== 0) return fail();
    return directory;
  } catch (error) {
    await directory.handle.close().catch(() => undefined);
    throw error;
  }
}

async function openAbsentTarget(
  evidence: LocalPilotColdBackupAbsentRootIdentity,
  uid: number,
  gid: number,
): Promise<OpenedAbsentTarget> {
  const parent = await openExactDirectory(evidence.parentPath, uid, gid);
  try {
    assertExpectedIdentity(parent.identity, evidence.parentDevice, evidence.parentInode);
    await assertPathAbsent(evidence.path);
    return Object.freeze({ evidence, parent });
  } catch (error) {
    await parent.handle.close().catch(() => undefined);
    throw error;
  }
}

async function collectPgdataTree(
  source: ExactDirectory,
  evidence: ParsedStopEvidence,
): Promise<CollectedTree> {
  const collection: MutableCollection = { files: [], directories: [], sourceByteCount: 0 };
  await collectDirectory(source.path, '.', collection, evidence, 0);
  const entryCount = collection.files.length + collection.directories.length;
  if (entryCount < 1 || entryCount > MAX_ENTRY_COUNT) return fail();
  return Object.freeze({
    files: Object.freeze(collection.files),
    directories: Object.freeze(collection.directories),
    sourceByteCount: collection.sourceByteCount,
    fileCount: collection.files.length,
    directoryCount: collection.directories.length,
  });
}

async function collectDirectory(
  absolutePath: string,
  relativePath: string,
  collection: MutableCollection,
  evidence: ParsedStopEvidence,
  depth: number,
): Promise<void> {
  if (depth > MAX_PATH_DEPTH) return fail();
  const directory = await openExactDirectory(absolutePath, evidence.sourceUid, evidence.sourceGid);
  try {
    assertStoppedMetadata(directory.identity, evidence.stoppedAtMilliseconds);
    const names = (await readdir(absolutePath)).toSorted(compareAscii);
    if (relativePath === '.') assertTopLevelNames(names);
    collection.directories.push(
      Object.freeze({
        relativePath,
        absolutePath,
        identity: directory.identity,
        childNames: Object.freeze(names),
      }),
    );
    assertEntryCount(collection);

    for (const name of names) {
      assertEntryName(name);
      const childRelativePath = relativePath === '.' ? name : posix.join(relativePath, name);
      assertRelativePath(childRelativePath);
      const childPath = join(absolutePath, name);
      const linked = await lstat(childPath, { bigint: true });
      assertStoppedMetadata(linked, evidence.stoppedAtMilliseconds);
      if (linked.isDirectory() && !linked.isSymbolicLink()) {
        await collectDirectory(childPath, childRelativePath, collection, evidence, depth + 1);
      } else if (linked.isFile() && !linked.isSymbolicLink()) {
        const file = await readStableFile(
          childPath,
          childRelativePath,
          linked,
          evidence,
          collection.sourceByteCount,
        );
        collection.files.push(file);
        collection.sourceByteCount += file.bytes.byteLength;
        assertEntryCount(collection);
      } else {
        return fail();
      }
    }

    const namesAfter = (await readdir(absolutePath)).toSorted(compareAscii);
    if (!equalStringLists(names, namesAfter)) return fail();
    const linkedAfter = await lstat(absolutePath, { bigint: true });
    const openedAfter = await directory.handle.stat({ bigint: true });
    assertSameStableMetadata(directory.identity, linkedAfter);
    assertSameStableMetadata(directory.identity, openedAfter);
  } finally {
    await directory.handle.close().catch(() => undefined);
  }
}

async function readStableFile(
  path: string,
  relativePath: string,
  linked: BigIntStats,
  evidence: ParsedStopEvidence,
  consumedBytes: number,
): Promise<CollectedFile> {
  const expectedMode =
    relativePath === LOCAL_PILOT_PGDATA_COMPLETION_BASENAME ? MARKER_MODE : FILE_MODE;
  assertFileMetadata(linked, evidence.sourceUid, evidence.sourceGid, expectedMode);
  const size = exactStatsSize(linked, 0, MAX_FILE_BYTES);
  if (consumedBytes + size > MAX_SOURCE_BYTES) return fail();
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes: Buffer | undefined;
  let success = false;
  try {
    const before = await handle.stat({ bigint: true });
    assertSameStableMetadata(linked, before);
    assertFileMetadata(before, evidence.sourceUid, evidence.sourceGid, expectedMode);
    bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    assertSameStableMetadata(before, after);
    if (bytes.byteLength !== size) return fail();
    const pathAfter = await lstat(path, { bigint: true });
    assertSameStableMetadata(after, pathAfter);
    success = true;
    return Object.freeze({ relativePath, absolutePath: path, identity: after, bytes });
  } finally {
    if (!success) bytes?.fill(0);
    await handle.close().catch(() => undefined);
  }
}

function validateCollectedPgdata(
  tree: CollectedTree,
  evidence: ParsedStopEvidence,
  receiptSha256: string,
): void {
  const file = (path: string): CollectedFile => {
    const found = tree.files.find((candidate) => candidate.relativePath === path);
    if (found === undefined) return fail();
    return found;
  };
  for (const name of REQUIRED_TOP_LEVEL_FILES) file(name);
  for (const name of REQUIRED_TOP_LEVEL_DIRECTORIES) {
    if (!tree.directories.some((candidate) => candidate.relativePath === name)) return fail();
  }
  file('global/pg_control');
  if (tree.files.some((candidate) => candidate.relativePath === 'postmaster.pid')) return fail();

  const version = file('PG_VERSION').bytes;
  if (!version.equals(Buffer.from('17\n', 'utf8')) && !version.equals(Buffer.from('17', 'utf8'))) {
    return fail();
  }
  if (file('postgresql.auto.conf').bytes.byteLength !== 0) return fail();
  assertExactDigest(
    file('pg_hba.conf').bytes,
    LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
    LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
  );
  assertExactDigest(
    file('postgresql.conf').bytes,
    LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
    LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  );
  if (file('global/pg_control').bytes.byteLength !== 8_192) return fail();
  const marker = file(LOCAL_PILOT_PGDATA_COMPLETION_BASENAME).bytes.toString('utf8');
  const expectedMarker = renderLocalPilotPgdataCompletionMarker(
    evidence.initializerImageId,
    evidence.initializationNonce,
    receiptSha256,
  );
  if (
    marker !== expectedMarker ||
    !marker.startsWith(`{"contract":"${LOCAL_PILOT_OFFLINE_INIT_CONTRACT}"`)
  ) {
    return fail();
  }
}

async function attestCollectedTree(
  tree: CollectedTree,
  source: ExactDirectory,
  evidence: ParsedStopEvidence,
): Promise<void> {
  const directories = new Map(tree.directories.map((entry) => [entry.relativePath, entry]));
  const files = new Map(tree.files.map((entry) => [entry.relativePath, entry]));
  for (const directory of tree.directories) {
    const names = (await readdir(directory.absolutePath)).toSorted(compareAscii);
    if (!equalStringLists(names, directory.childNames)) return fail();
    const linked = await lstat(directory.absolutePath, { bigint: true });
    assertSameStableMetadata(directory.identity, linked);
    assertDirectoryMetadata(linked, evidence.sourceUid, evidence.sourceGid);
    for (const name of names) {
      const path = directory.relativePath === '.' ? name : posix.join(directory.relativePath, name);
      if (!directories.has(path) && !files.has(path)) return fail();
    }
  }
  for (const file of tree.files) {
    const linked = await lstat(file.absolutePath, { bigint: true });
    assertSameStableMetadata(file.identity, linked);
    const mode =
      file.relativePath === LOCAL_PILOT_PGDATA_COMPLETION_BASENAME ? MARKER_MODE : FILE_MODE;
    assertFileMetadata(linked, evidence.sourceUid, evidence.sourceGid, mode);
  }
  await assertSameDirectory(source);
  assertExpectedIdentity(
    source.identity,
    evidence.roots.source.device,
    evidence.roots.source.inode,
  );
}

async function attestOtherRootsStable(
  roots: OpenedRoots,
  evidence: ParsedStopEvidence,
): Promise<void> {
  await assertSameDirectory(roots.watermark);
  assertExpectedIdentity(
    roots.watermark.identity,
    evidence.roots.watermark.device,
    evidence.roots.watermark.inode,
  );
  if ((await readdir(roots.watermark.path)).length !== 0) return fail();
  for (const target of [roots.archive, roots.archiveKey, roots.quarantine]) {
    await assertSameDirectory(target.parent);
    assertExpectedIdentity(
      target.parent.identity,
      target.evidence.parentDevice,
      target.evidence.parentInode,
    );
    await assertPathAbsent(target.evidence.path);
  }
}

function createPlaintextArchive(
  tree: CollectedTree,
  sourceVolumeReceiptSha256: string,
  stopEvidenceSha256: string,
): LocalPilotColdBackupPlaintextArchive {
  const entries: LocalPilotColdBackupPlaintextEntry[] = [];
  for (const directory of tree.directories) {
    entries.push(
      Object.freeze({
        path: directory.relativePath,
        type: 'directory' as const,
        mode: Number(directory.identity.mode & 0o7777n),
        uid: Number(directory.identity.uid),
        gid: Number(directory.identity.gid),
      }),
    );
  }
  for (const file of tree.files) {
    entries.push(
      Object.freeze({
        path: file.relativePath,
        type: 'file' as const,
        mode: Number(file.identity.mode & 0o7777n),
        uid: Number(file.identity.uid),
        gid: Number(file.identity.gid),
        size: file.bytes.byteLength,
        sha256: sha256(file.bytes),
        data_base64url: file.bytes.toString('base64url'),
      }),
    );
  }
  entries.sort((left, right) => compareArchivePaths(left.path, right.path));
  if (entries[0]?.path !== '.' || entries.length !== tree.fileCount + tree.directoryCount) {
    return fail();
  }
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT,
    version: VERSION,
    profile: PROFILE.profile,
    source_volume_receipt_sha256: sourceVolumeReceiptSha256,
    stop_evidence_sha256: stopEvidenceSha256,
    migrations: LOCAL_PILOT_MIGRATIONS,
    pg_major: POSTGRESQL_MAJOR,
    entries: Object.freeze(entries),
  });
}

function assertCanonicalPlaintextArchive(
  bytes: Buffer,
  expected: LocalPilotColdBackupPlaintextArchive,
): void {
  const source = bytes.toString('utf8');
  const parsed = JSON.parse(source) as unknown;
  if (!isExactOrderedRecord(parsed, ARCHIVE_KEYS) || source !== JSON.stringify(expected)) {
    return fail();
  }
  const entries = parsed['entries'];
  if (!Array.isArray(entries) || entries.length !== expected.entries.length) return fail();
  entries.forEach((entry, index) => {
    const expectedEntry = expected.entries[index];
    if (
      expectedEntry === undefined ||
      (expectedEntry.type === 'directory'
        ? !isExactOrderedRecord(entry, DIRECTORY_ENTRY_KEYS)
        : !isExactOrderedRecord(entry, FILE_ENTRY_KEYS))
    ) {
      return fail();
    }
  });
}

function assertTopLevelNames(names: readonly string[]): void {
  if (names.includes('postmaster.pid')) return fail();
  for (const name of names) {
    if (!ALLOWED_TOP_LEVEL_DIRECTORIES.has(name) && !ALLOWED_TOP_LEVEL_FILES.has(name)) {
      return fail();
    }
  }
  for (const required of [...REQUIRED_TOP_LEVEL_DIRECTORIES, ...REQUIRED_TOP_LEVEL_FILES]) {
    if (!names.includes(required)) return fail();
  }
}

function assertEntryName(name: string): void {
  const lower = name.toLowerCase();
  if (
    name.length < 1 ||
    Buffer.byteLength(name, 'utf8') > 128 ||
    !matchesEntire(ENTRY_NAME_PATTERN, name) ||
    name === '.' ||
    name === '..' ||
    FORBIDDEN_ENTRY_NAMES.has(lower) ||
    FORBIDDEN_NAME_FRAGMENTS.some((fragment) => lower.includes(fragment)) ||
    lower.endsWith('.pem') ||
    lower.endsWith('.key')
  ) {
    return fail();
  }
}

function assertRelativePath(value: string): void {
  if (
    value.includes('\0') ||
    value.startsWith('/') ||
    posix.normalize(value) !== value ||
    Buffer.byteLength(value, 'utf8') > MAX_PATH_BYTES ||
    value.split('/').length > MAX_PATH_DEPTH
  ) {
    return fail();
  }
}

function assertIndependentRoots(roots: LocalPilotColdBackupRootIdentities): void {
  const paths = [
    roots.source.path,
    roots.archive.path,
    roots.archiveKey.path,
    roots.watermark.path,
    roots.quarantine.path,
  ];
  for (let left = 0; left < paths.length; left += 1) {
    for (let right = left + 1; right < paths.length; right += 1) {
      const leftPath = paths[left];
      const rightPath = paths[right];
      if (
        leftPath === undefined ||
        rightPath === undefined ||
        leftPath === rightPath ||
        isDescendant(leftPath, rightPath) ||
        isDescendant(rightPath, leftPath)
      ) {
        return fail();
      }
    }
  }
}

function isDescendant(parent: string, child: string): boolean {
  const candidate = relative(parent, child);
  return (
    candidate.length > 0 &&
    candidate !== '..' &&
    !candidate.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
    !isAbsolute(candidate)
  );
}

async function openExactDirectory(path: string, uid: number, gid: number): Promise<ExactDirectory> {
  if (
    process.platform === 'win32' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0 ||
    typeof constants.O_DIRECTORY !== 'number' ||
    constants.O_DIRECTORY === 0 ||
    exactCanonicalPath(path) !== path ||
    (await realpath(path)) !== path
  ) {
    return fail();
  }
  const linked = await lstat(path, { bigint: true });
  assertDirectoryMetadata(linked, uid, gid);
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameStableMetadata(linked, opened);
    assertDirectoryMetadata(opened, uid, gid);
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
  assertSameStableMetadata(directory.identity, linked);
  assertSameStableMetadata(directory.identity, opened);
}

function assertDirectoryMetadata(stats: BigIntStats, uid: number, gid: number): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== DIRECTORY_MODE
  ) {
    return fail();
  }
}

function assertFileMetadata(stats: BigIntStats, uid: number, gid: number, mode: bigint): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== mode
  ) {
    return fail();
  }
}

function assertStoppedMetadata(stats: BigIntStats, stoppedAtMilliseconds: number): void {
  const stoppedAtNanoseconds = BigInt(stoppedAtMilliseconds) * 1_000_000n;
  if (stats.mtimeNs / 1_000_000n > stoppedAtNanoseconds / 1_000_000n) return fail();
  if (stats.ctimeNs / 1_000_000n > stoppedAtNanoseconds / 1_000_000n) return fail();
}

function assertSameStableMetadata(expected: BigIntStats, actual: BigIntStats): void {
  if (
    expected.dev !== actual.dev ||
    expected.ino !== actual.ino ||
    expected.mode !== actual.mode ||
    expected.nlink !== actual.nlink ||
    expected.uid !== actual.uid ||
    expected.gid !== actual.gid ||
    expected.size !== actual.size ||
    expected.mtimeNs !== actual.mtimeNs ||
    expected.ctimeNs !== actual.ctimeNs
  ) {
    return fail();
  }
}

function assertExpectedIdentity(stats: BigIntStats, device: string, inode: string): void {
  if (stats.dev.toString() !== device || stats.ino.toString() !== inode) return fail();
}

function assertExactDigest(bytes: Buffer, expectedBytes: number, expectedSha256: string): void {
  if (bytes.byteLength !== expectedBytes || sha256(bytes) !== expectedSha256) return fail();
}

function exactStatsSize(stats: BigIntStats, minimum: number, maximum: number): number {
  if (stats.size < BigInt(minimum) || stats.size > BigInt(maximum)) return fail();
  const size = Number(stats.size);
  if (!Number.isSafeInteger(size)) return fail();
  return size;
}

function exactBoundedCanonicalSource(value: unknown, maximumBytes: number): string {
  const source = exactString(value);
  if (
    source.length < 1 ||
    Buffer.byteLength(source, 'utf8') > maximumBytes ||
    source.includes('\0') ||
    source.includes('\n') ||
    source.includes('\r')
  ) {
    return fail();
  }
  return source;
}

function parseCanonicalRecord<const Keys extends readonly string[]>(
  source: string,
  keys: Keys,
): Record<Keys[number], unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source) as unknown;
  } catch {
    return fail();
  }
  if (!isExactOrderedRecord(parsed, keys) || JSON.stringify(parsed) !== source) return fail();
  return parsed;
}

function isExactMigrations(value: unknown): value is typeof LOCAL_PILOT_MIGRATIONS {
  return (
    Array.isArray(value) &&
    value.length === LOCAL_PILOT_MIGRATIONS.length &&
    value.every((candidate, index) => {
      const expected = LOCAL_PILOT_MIGRATIONS[index];
      return (
        expected !== undefined &&
        isExactOrderedRecord(candidate, MIGRATION_KEYS) &&
        candidate['name'] === expected.name &&
        candidate['sha256'] === expected.sha256
      );
    })
  );
}

function exactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (!isExactOrderedRecord(value, keys)) return fail();
  return value;
}

function isExactOrderedRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): value is Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  const actualKeys = Reflect.ownKeys(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    actualKeys.length === keys.length &&
    actualKeys.every(
      (key, index) =>
        typeof key === 'string' &&
        key === keys[index] &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  );
}

function exactRootPath(value: unknown, expectedBasename: string): string {
  const path = exactCanonicalPath(value);
  if (basename(path) !== expectedBasename) return fail();
  return path;
}

function exactCanonicalPath(value: unknown): string {
  const path = exactString(value);
  if (
    process.platform === 'win32' ||
    path.includes('\0') ||
    !isAbsolute(path) ||
    path.endsWith('/') ||
    normalize(path) !== path
  ) {
    return fail();
  }
  return path;
}

function exactDecimalIdentity(value: unknown): string {
  return exactMatchingString(value, DECIMAL_IDENTITY_PATTERN);
}

function exactMatchingString(value: unknown, pattern: RegExp): string {
  const normalized = exactString(value);
  if (!matchesEntire(pattern, normalized)) return fail();
  return normalized;
}

function exactString(value: unknown): string {
  if (typeof value !== 'string') return fail();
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

function exactNotFutureInstant(value: unknown): string {
  const instant = exactMatchingString(value, ISO_INSTANT_PATTERN);
  const timestamp = Date.parse(instant);
  if (
    !Number.isSafeInteger(timestamp) ||
    new Date(timestamp).toISOString() !== instant ||
    timestamp > Date.now()
  ) {
    return fail();
  }
  return instant;
}

async function assertPathAbsent(path: string): Promise<void> {
  try {
    await lstat(path);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return;
    throw error;
  }
  return fail();
}

function assertEntryCount(collection: MutableCollection): void {
  if (collection.files.length + collection.directories.length > MAX_ENTRY_COUNT) return fail();
}

function clearCollectedFiles(tree: CollectedTree | undefined): void {
  for (const file of tree?.files ?? []) file.bytes.fill(0);
}

async function closeOpenedRoots(roots: OpenedRoots | undefined): Promise<void> {
  await roots?.quarantine.parent.handle.close().catch(() => undefined);
  await roots?.archiveKey.parent.handle.close().catch(() => undefined);
  await roots?.archive.parent.handle.close().catch(() => undefined);
  await roots?.watermark.handle.close().catch(() => undefined);
  await roots?.source.handle.close().catch(() => undefined);
}

function compareAscii(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareArchivePaths(left: string, right: string): number {
  if (left === '.') return right === '.' ? 0 : -1;
  if (right === '.') return 1;
  return compareAscii(left, right);
}

function equalStringLists(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function matchesEntire(pattern: RegExp, value: string): boolean {
  return pattern.exec(value)?.[0] === value;
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function isErrno(value: unknown, code: string): value is NodeJS.ErrnoException {
  return value instanceof Error && 'code' in value && value.code === code;
}

function fail(): never {
  throw new LocalPilotOfflineColdBackupError();
}
