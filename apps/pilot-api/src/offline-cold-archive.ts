import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats, Dirent } from 'node:fs';
import { link, lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative } from 'node:path';
import { TextDecoder } from 'node:util';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';

export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_CONTRACT =
  'local-pilot-synthetic-cold-archive-v1' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_CONTRACT =
  'local-pilot-synthetic-cold-archive-completion-v1' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME = 'cold-archive' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME = 'cold-archive-key' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME = 'archive.aes-256-gcm' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME = 'manifest.json' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME = 'COMPLETE' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME = 'archive.key' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ALGORITHM = 'AES-256-GCM' as const;
export const LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED =
  'LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED' as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const VERSION = 1 as const;
const DIRECTORY_MODE = 0o700n;
const FILE_MODE = 0o400n;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MAX_PLAINTEXT_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8_192;
const MAX_COMPLETION_BYTES = 4_096;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]{16}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const EXACT_MIGRATION_NAMES = [
  '0001_local_pilot_rls_contract.up.sql',
  '0002_local_pilot_deletion_stop_use.up.sql',
  '0003_local_pilot_purge_restore.up.sql',
  '0004_local_pilot_child_profiles.up.sql',
  '0005_local_pilot_conversations.up.sql',
  '0006_local_pilot_child_profile_lifecycle.up.sql',
  '0007_local_pilot_conversation_row_lock_privilege.up.sql',
  '0008_local_pilot_asq3_reports.up.sql',
  '0009_local_pilot_asq3_guided_workflow.up.sql',
  '0010_local_pilot_structured_document_kinds.up.sql',
  '0011_local_pilot_asq3_report_deletion.up.sql',
  '0012_local_pilot_child_toys_and_books.up.sql',
  '0013_local_pilot_child_resource_owner_privileges.up.sql',
  '0014_local_pilot_health_exam_deletion.up.sql',
  '0015_local_pilot_presentation_failure_code.up.sql',
  '0016_local_pilot_child_growth_journals.up.sql',
  '0017_local_pilot_structured_document_lineage.up.sql',
  '0018_local_pilot_review_work_items.up.sql',
] as const;
const MIGRATION_KEYS = ['name', 'sha256'] as const;
const MANIFEST_KEYS = [
  'contract',
  'version',
  'profile',
  'source_volume_receipt_sha256',
  'migrations',
  'created_at',
  'algorithm',
  'nonce_base64url',
  'encrypted_byte_count',
  'ciphertext_body_sha256',
] as const;
const COMPLETION_KEYS = [
  'contract',
  'version',
  'status',
  'manifest_sha256',
  'archive_sha256',
  'manifest_byte_count',
  'archive_byte_count',
] as const;
const PUBLISH_INPUT_KEYS = [
  'archiveRoot',
  'keyRoot',
  'sourceVolumeReceiptSha256',
  'createdAt',
  'plaintextArchive',
  'uid',
  'gid',
] as const;
const READ_INPUT_KEYS = [
  'archiveRoot',
  'keyRoot',
  'sourceVolumeReceiptSha256',
  'uid',
  'gid',
] as const;
const ARCHIVE_ENTRY_NAMES = [
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
] as const;
const KEY_ENTRY_NAMES = [LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME] as const;

export type LocalPilotColdArchiveMigration = Readonly<{
  name: string;
  sha256: string;
}>;

export type LocalPilotColdArchiveMigrations = readonly [
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
  LocalPilotColdArchiveMigration,
];

export type LocalPilotColdArchiveManifest = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_CONTRACT;
  version: 1;
  profile: typeof PROFILE.profile;
  source_volume_receipt_sha256: string;
  migrations: LocalPilotColdArchiveMigrations;
  created_at: string;
  algorithm: typeof LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ALGORITHM;
  nonce_base64url: string;
  encrypted_byte_count: number;
  ciphertext_body_sha256: string;
}>;

export type LocalPilotColdArchiveCompletion = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_CONTRACT;
  version: 1;
  status: 'complete';
  manifest_sha256: string;
  archive_sha256: string;
  manifest_byte_count: number;
  archive_byte_count: number;
}>;

export type LocalPilotColdArchivePublishInput = Readonly<{
  archiveRoot: string;
  keyRoot: string;
  sourceVolumeReceiptSha256: string;
  createdAt: string;
  /** A bounded (1..64 MiB) synthetic cold-archive byte buffer. It is copied and cleared internally. */
  plaintextArchive: Buffer;
  uid: number;
  gid: number;
}>;

export type LocalPilotColdArchiveReadInput = Readonly<{
  archiveRoot: string;
  keyRoot: string;
  sourceVolumeReceiptSha256: string;
  uid: number;
  gid: number;
}>;

export type LocalPilotColdArchivePublication = Readonly<{
  manifest: LocalPilotColdArchiveManifest;
  completion: LocalPilotColdArchiveCompletion;
}>;

export type LocalPilotColdArchiveDecryption = Readonly<{
  manifest: LocalPilotColdArchiveManifest;
  completion: LocalPilotColdArchiveCompletion;
  /** The caller owns this copy and should clear it immediately after the quarantine write. */
  plaintextArchive: Buffer;
}>;

export type LocalPilotColdArchiveArtifactIdentity = Readonly<{
  path: string;
  device: string;
  inode: string;
  uid: number;
  gid: number;
  mode: number;
  nlink: string;
  size: number;
  ctimeNanoseconds: string;
  mtimeNanoseconds: string;
  sha256: string;
}>;

export type LocalPilotColdArchiveAttestation = Readonly<{
  manifest: LocalPilotColdArchiveManifest;
  completion: LocalPilotColdArchiveCompletion;
  plaintextArchiveSha256: string;
  artifacts: Readonly<{
    archive: LocalPilotColdArchiveArtifactIdentity;
    manifest: LocalPilotColdArchiveArtifactIdentity;
    completion: LocalPilotColdArchiveArtifactIdentity;
    key: LocalPilotColdArchiveArtifactIdentity;
  }>;
}>;

export class LocalPilotOfflineColdArchiveError extends Error {
  readonly code = LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED;

  constructor() {
    super(LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED);
    this.name = 'LocalPilotOfflineColdArchiveError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{
    name: string;
    code: typeof LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED;
  }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

/**
 * Creates two initially absent private roots and publishes key/archive/manifest followed by COMPLETE.
 * Plaintext is never written to the filesystem and no key bytes are returned.
 */
export async function publishLocalPilotOfflineColdArchive(
  value: LocalPilotColdArchivePublishInput,
): Promise<LocalPilotColdArchivePublication> {
  let plaintext: Buffer | undefined;
  let key: Buffer | undefined;
  let nonce: Buffer | undefined;
  let predictedBody: Buffer | undefined;
  let encryptedBody: Buffer | undefined;
  let authenticationTag: Buffer | undefined;
  let encryptedArchive: Buffer | undefined;
  let manifestBytes: Buffer | undefined;
  let completionBytes: Buffer | undefined;
  try {
    const input = normalizePublishInput(value);
    plaintext = input.plaintextArchive;
    key = randomBytes(KEY_BYTES);
    nonce = randomBytes(NONCE_BYTES);

    // For a 96-bit GCM nonce, payload encryption is CTR from nonce||00000002 and is
    // independent of AAD. Predict the body once with CTR, then perform exactly one GCM
    // encryption with the final manifest as AAD. Never run GCM twice with this nonce.
    predictedBody = predictGcmCiphertextBody(plaintext, key, nonce);
    const manifest = createManifest(
      input,
      nonce,
      plaintext.byteLength + AUTH_TAG_BYTES,
      sha256(predictedBody),
    );
    manifestBytes = canonicalBytes(manifest, MAX_MANIFEST_BYTES);
    const encrypted = encryptArchiveOnce(plaintext, key, nonce, manifestBytes);
    encryptedBody = encrypted.body;
    authenticationTag = encrypted.tag;
    if (!equalBuffers(predictedBody, encryptedBody)) return coldFail();
    encryptedArchive = Buffer.concat([encryptedBody, authenticationTag]);
    if (encryptedArchive.byteLength !== manifest.encrypted_byte_count) return coldFail();
    const completion = createCompletion(manifestBytes, encryptedArchive);
    completionBytes = canonicalBytes(completion, MAX_COMPLETION_BYTES);

    await publishArtifactSet(input, key, manifestBytes, encryptedArchive, completionBytes);

    const attested = await attestAndDecrypt(input);
    try {
      if (!equalBuffers(plaintext, attested.plaintextArchive)) return coldFail();
      return Object.freeze({
        manifest: attested.manifest,
        completion: attested.completion,
      });
    } finally {
      attested.plaintextArchive.fill(0);
    }
  } catch {
    return coldFail();
  } finally {
    plaintext?.fill(0);
    key?.fill(0);
    nonce?.fill(0);
    predictedBody?.fill(0);
    encryptedBody?.fill(0);
    authenticationTag?.fill(0);
    encryptedArchive?.fill(0);
    manifestBytes?.fill(0);
    completionBytes?.fill(0);
  }
}

/** Fully authenticates both private roots and returns one caller-owned plaintext Buffer. */
export async function readLocalPilotOfflineColdArchive(
  value: LocalPilotColdArchiveReadInput,
): Promise<LocalPilotColdArchiveDecryption> {
  try {
    const input = normalizeReadInput(value);
    const attested = await attestAndDecrypt(input);
    return Object.freeze({
      manifest: attested.manifest,
      completion: attested.completion,
      plaintextArchive: attested.plaintextArchive,
    });
  } catch {
    return coldFail();
  }
}

/**
 * Authenticates and decrypts the publication without returning plaintext, while exposing the exact
 * file identities needed to bind a subsequent destructive purge to this publication.
 */
export async function attestLocalPilotOfflineColdArchive(
  value: LocalPilotColdArchiveReadInput,
): Promise<LocalPilotColdArchiveAttestation> {
  let plaintextArchive: Buffer | undefined;
  try {
    const input = normalizeReadInput(value);
    const attested = await attestAndDecrypt(input);
    plaintextArchive = attested.plaintextArchive;
    return Object.freeze({
      manifest: attested.manifest,
      completion: attested.completion,
      plaintextArchiveSha256: sha256(plaintextArchive),
      artifacts: Object.freeze({
        archive: artifactIdentity(
          join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME),
          attested.identities.archive,
          attested.artifactSha256.archive,
        ),
        manifest: artifactIdentity(
          join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME),
          attested.identities.manifest,
          attested.artifactSha256.manifest,
        ),
        completion: artifactIdentity(
          join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME),
          attested.identities.completion,
          attested.artifactSha256.completion,
        ),
        key: artifactIdentity(
          join(input.keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME),
          attested.identities.key,
          attested.artifactSha256.key,
        ),
      }),
    });
  } catch {
    return coldFail();
  } finally {
    plaintextArchive?.fill(0);
  }
}

type NormalizedPaths = Readonly<{
  archiveRoot: string;
  keyRoot: string;
  sourceVolumeReceiptSha256: string;
  uid: number;
  gid: number;
}>;

type NormalizedPublishInput = NormalizedPaths &
  Readonly<{
    createdAt: string;
    plaintextArchive: Buffer;
  }>;

type ExactDirectory = Readonly<{
  path: string;
  handle: FileHandle;
  identity: BigIntStats;
}>;

type ArtifactDirectories = Readonly<{
  archiveParent: ExactDirectory;
  keyParent: ExactDirectory;
  archive: ExactDirectory;
  key: ExactDirectory;
}>;

type TemporaryFile = Readonly<{
  path: string;
  identity: BigIntStats;
}>;

type ExactFile = Readonly<{
  path: string;
  bytes: Buffer;
  identity: BigIntStats;
}>;

type ArtifactIdentities = Readonly<{
  archiveParent: BigIntStats;
  keyParent: BigIntStats;
  archiveDirectory: BigIntStats;
  keyDirectory: BigIntStats;
  archive: BigIntStats;
  manifest: BigIntStats;
  completion: BigIntStats;
  key: BigIntStats;
}>;

type AttestedArchive = Readonly<{
  manifest: LocalPilotColdArchiveManifest;
  completion: LocalPilotColdArchiveCompletion;
  plaintextArchive: Buffer;
  identities: ArtifactIdentities;
  artifactSha256: Readonly<{
    archive: string;
    manifest: string;
    completion: string;
    key: string;
  }>;
}>;

function normalizePublishInput(value: unknown): NormalizedPublishInput {
  const input = exactRecord(value, PUBLISH_INPUT_KEYS);
  const paths = normalizePaths(input);
  const createdAt = exactNotFutureInstant(input['createdAt']);
  if (
    !Buffer.isBuffer(input['plaintextArchive']) ||
    input['plaintextArchive'].byteLength < 1 ||
    input['plaintextArchive'].byteLength > MAX_PLAINTEXT_ARCHIVE_BYTES
  ) {
    return coldFail();
  }
  return Object.freeze({
    ...paths,
    createdAt,
    plaintextArchive: Buffer.from(input['plaintextArchive']),
  });
}

function normalizeReadInput(value: unknown): NormalizedPaths {
  return normalizePaths(exactRecord(value, READ_INPUT_KEYS));
}

function normalizePaths(input: Record<string, unknown>): NormalizedPaths {
  const archiveRoot = exactString(input['archiveRoot']);
  const keyRoot = exactString(input['keyRoot']);
  const sourceVolumeReceiptSha256 = exactSha256(input['sourceVolumeReceiptSha256']);
  assertRootPath(archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME);
  assertRootPath(keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME);
  assertDistinctRoots(archiveRoot, keyRoot);
  const uid = exactOwner(input['uid']);
  const gid = exactOwner(input['gid']);
  return Object.freeze({ archiveRoot, keyRoot, sourceVolumeReceiptSha256, uid, gid });
}

function createManifest(
  input: NormalizedPublishInput,
  nonce: Buffer,
  encryptedByteCount: number,
  ciphertextBodySha256: string,
): LocalPilotColdArchiveManifest {
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_CONTRACT,
    version: VERSION,
    profile: PROFILE.profile,
    source_volume_receipt_sha256: input.sourceVolumeReceiptSha256,
    migrations: exactMigrations(),
    created_at: input.createdAt,
    algorithm: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ALGORITHM,
    nonce_base64url: nonce.toString('base64url'),
    encrypted_byte_count: encryptedByteCount,
    ciphertext_body_sha256: ciphertextBodySha256,
  });
}

function createCompletion(
  manifestBytes: Buffer,
  encryptedArchive: Buffer,
): LocalPilotColdArchiveCompletion {
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_CONTRACT,
    version: VERSION,
    status: 'complete' as const,
    manifest_sha256: sha256(manifestBytes),
    archive_sha256: sha256(encryptedArchive),
    manifest_byte_count: manifestBytes.byteLength,
    archive_byte_count: encryptedArchive.byteLength,
  });
}

function predictGcmCiphertextBody(plaintext: Buffer, key: Buffer, nonce: Buffer): Buffer {
  const counter = Buffer.alloc(16);
  nonce.copy(counter, 0);
  counter.writeUInt32BE(2, 12);
  try {
    const cipher = createCipheriv('aes-256-ctr', key, counter);
    return finishCipherOutput(cipher.update(plaintext), () => cipher.final());
  } finally {
    counter.fill(0);
  }
}

function encryptArchiveOnce(
  plaintext: Buffer,
  key: Buffer,
  nonce: Buffer,
  manifestBytes: Buffer,
): Readonly<{ body: Buffer; tag: Buffer }> {
  let body: Buffer | undefined;
  let tag: Buffer | undefined;
  let success = false;
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: AUTH_TAG_BYTES });
    cipher.setAAD(manifestBytes, { plaintextLength: plaintext.byteLength });
    body = finishCipherOutput(cipher.update(plaintext), () => cipher.final());
    tag = Buffer.from(cipher.getAuthTag());
    if (tag.byteLength !== AUTH_TAG_BYTES) return coldFail();
    success = true;
    return Object.freeze({ body, tag });
  } finally {
    if (!success) {
      body?.fill(0);
      tag?.fill(0);
    }
  }
}

async function publishArtifactSet(
  input: NormalizedPublishInput,
  keyBytes: Buffer,
  manifestBytes: Buffer,
  archiveBytes: Buffer,
  completionBytes: Buffer,
): Promise<void> {
  let archiveParent: ExactDirectory | undefined;
  let keyParent: ExactDirectory | undefined;
  let archiveDirectory: ExactDirectory | undefined;
  let keyDirectory: ExactDirectory | undefined;
  try {
    archiveParent = await openExactDirectory(dirname(input.archiveRoot), input.uid, input.gid);
    keyParent = await openExactDirectory(dirname(input.keyRoot), input.uid, input.gid);
    await assertPathAbsent(input.archiveRoot);
    await assertPathAbsent(input.keyRoot);

    await mkdir(input.archiveRoot, { mode: Number(DIRECTORY_MODE) });
    archiveDirectory = await openExactDirectory(
      input.archiveRoot,
      input.uid,
      input.gid,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME,
    );
    await assertExactEntries(input.archiveRoot, []);
    await archiveDirectory.handle.sync();
    await archiveParent.handle.sync();

    await assertPathAbsent(input.keyRoot);
    await mkdir(input.keyRoot, { mode: Number(DIRECTORY_MODE) });
    keyDirectory = await openExactDirectory(
      input.keyRoot,
      input.uid,
      input.gid,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME,
    );
    await assertExactEntries(input.keyRoot, []);
    await keyDirectory.handle.sync();
    await keyParent.handle.sync();

    await assertSameDirectory(archiveParent);
    await assertSameDirectory(keyParent);
    await assertSameDirectory(archiveDirectory);
    await assertSameDirectory(keyDirectory);

    await publishExactFile(
      keyDirectory,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME,
      keyBytes,
      [],
      input.uid,
      input.gid,
    );
    await publishExactFile(
      archiveDirectory,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
      archiveBytes,
      [],
      input.uid,
      input.gid,
    );
    await publishExactFile(
      archiveDirectory,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
      manifestBytes,
      [LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME],
      input.uid,
      input.gid,
    );
    // COMPLETE is deliberately the last published directory entry.
    await publishExactFile(
      archiveDirectory,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
      completionBytes,
      [
        LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
        LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
      ],
      input.uid,
      input.gid,
    );

    await assertExactEntries(input.archiveRoot, ARCHIVE_ENTRY_NAMES);
    await assertExactEntries(input.keyRoot, KEY_ENTRY_NAMES);
    await archiveDirectory.handle.sync();
    await keyDirectory.handle.sync();
    await archiveParent.handle.sync();
    await keyParent.handle.sync();
    await assertSameDirectory(archiveDirectory);
    await assertSameDirectory(keyDirectory);
  } finally {
    await keyDirectory?.handle.close().catch(() => undefined);
    await archiveDirectory?.handle.close().catch(() => undefined);
    await keyParent?.handle.close().catch(() => undefined);
    await archiveParent?.handle.close().catch(() => undefined);
  }
}

async function publishExactFile(
  directory: ExactDirectory,
  targetBasename: string,
  bytes: Buffer,
  predecessorNames: readonly string[],
  uid: number,
  gid: number,
): Promise<void> {
  const target = join(directory.path, targetBasename);
  const temporaryPath = join(
    directory.path,
    `.${targetBasename}.${randomBytes(16).toString('hex')}.tmp`,
  );
  let temporary: TemporaryFile | undefined;
  let temporaryAttempted = false;
  try {
    await assertSameDirectory(directory);
    await assertExactEntries(directory.path, predecessorNames);
    await assertPathAbsent(target);
    temporaryAttempted = true;
    temporary = await writeTemporaryFile(temporaryPath, bytes, uid, gid);
    await assertSameDirectory(directory);
    await assertExactEntries(directory.path, [...predecessorNames, basename(temporaryPath)]);
    await directory.handle.sync();
    await assertPathAbsent(target);
    await link(temporary.path, target);
    await directory.handle.sync();
    await removeExactTemporary(temporary);
    temporary = undefined;
    await directory.handle.sync();
    await assertSameDirectory(directory);
    await assertExactEntries(directory.path, [...predecessorNames, targetBasename]);
    const published = await lstat(target, { bigint: true });
    assertFileMetadata(published, uid, gid, bytes.byteLength, bytes.byteLength, FILE_MODE);
  } finally {
    try {
      if (temporary !== undefined) await removeExactTemporary(temporary);
    } finally {
      if (temporaryAttempted) await directory.handle.sync();
    }
  }
}

async function writeTemporaryFile(
  path: string,
  bytes: Buffer,
  uid: number,
  gid: number,
): Promise<TemporaryFile> {
  let handle: FileHandle | undefined;
  let initialIdentity: BigIntStats | undefined;
  let completedIdentity: BigIntStats | undefined;
  let failed = false;
  let failure: unknown;
  try {
    handle = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    initialIdentity = await handle.stat({ bigint: true });
    assertUnpublishedTemporaryIdentity(initialIdentity);
    await writeAll(handle, bytes);
    await handle.sync();
    let stats = await handle.stat({ bigint: true });
    if (stats.uid !== BigInt(uid) || stats.gid !== BigInt(gid)) await handle.chown(uid, gid);
    await handle.chmod(Number(FILE_MODE));
    await handle.sync();
    stats = await handle.stat({ bigint: true });
    assertFileMetadata(stats, uid, gid, bytes.byteLength, bytes.byteLength, FILE_MODE);
    completedIdentity = stats;
  } catch (error) {
    failed = true;
    failure = error;
  }
  if (handle !== undefined) {
    try {
      await handle.close();
    } catch (error) {
      failed = true;
      failure = error;
      await handle.close().catch(() => undefined);
    }
  }
  if (failed) {
    if (initialIdentity !== undefined) {
      await removeFailedUnpublishedTemporary(path, initialIdentity);
    }
    if (failure instanceof Error) throw failure;
    return coldFail();
  }
  if (completedIdentity === undefined) return coldFail();
  return Object.freeze({ path, identity: completedIdentity });
}

async function attestAndDecrypt(input: NormalizedPaths): Promise<AttestedArchive> {
  let directories: ArtifactDirectories | undefined;
  let archiveFile: ExactFile | undefined;
  let manifestFile: ExactFile | undefined;
  let completionFile: ExactFile | undefined;
  let keyFile: ExactFile | undefined;
  let nonce: Buffer | undefined;
  let plaintext: Buffer | undefined;
  let success = false;
  try {
    directories = await openArtifactDirectories(input);
    await assertExactEntries(input.archiveRoot, ARCHIVE_ENTRY_NAMES);
    await assertExactEntries(input.keyRoot, KEY_ENTRY_NAMES);

    completionFile = await readExactPrivateFile(
      join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME),
      input.uid,
      input.gid,
      1,
      MAX_COMPLETION_BYTES,
      FILE_MODE,
    );
    manifestFile = await readExactPrivateFile(
      join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME),
      input.uid,
      input.gid,
      1,
      MAX_MANIFEST_BYTES,
      FILE_MODE,
    );
    archiveFile = await readExactPrivateFile(
      join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME),
      input.uid,
      input.gid,
      AUTH_TAG_BYTES + 1,
      MAX_PLAINTEXT_ARCHIVE_BYTES + AUTH_TAG_BYTES,
      FILE_MODE,
    );
    keyFile = await readExactPrivateFile(
      join(input.keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME),
      input.uid,
      input.gid,
      KEY_BYTES,
      KEY_BYTES,
      FILE_MODE,
    );

    const manifest = parseManifest(manifestFile.bytes, input.sourceVolumeReceiptSha256);
    const completion = parseCompletion(completionFile.bytes, manifestFile.bytes, archiveFile.bytes);
    if (manifest.encrypted_byte_count !== archiveFile.bytes.byteLength) return coldFail();
    const body = archiveFile.bytes.subarray(0, archiveFile.bytes.byteLength - AUTH_TAG_BYTES);
    const tag = archiveFile.bytes.subarray(archiveFile.bytes.byteLength - AUTH_TAG_BYTES);
    if (sha256(body) !== manifest.ciphertext_body_sha256) return coldFail();
    nonce = decodeNonce(manifest.nonce_base64url);
    plaintext = decryptArchive(body, tag, keyFile.bytes, nonce, manifestFile.bytes);
    if (plaintext.byteLength < 1 || plaintext.byteLength > MAX_PLAINTEXT_ARCHIVE_BYTES) {
      return coldFail();
    }

    await assertArtifactSetStable(directories, input, {
      archive: archiveFile.identity,
      manifest: manifestFile.identity,
      completion: completionFile.identity,
      key: keyFile.identity,
    });

    success = true;
    return Object.freeze({
      manifest,
      completion,
      plaintextArchive: plaintext,
      identities: Object.freeze({
        archiveParent: directories.archiveParent.identity,
        keyParent: directories.keyParent.identity,
        archiveDirectory: directories.archive.identity,
        keyDirectory: directories.key.identity,
        archive: archiveFile.identity,
        manifest: manifestFile.identity,
        completion: completionFile.identity,
        key: keyFile.identity,
      }),
      artifactSha256: Object.freeze({
        archive: sha256(archiveFile.bytes),
        manifest: sha256(manifestFile.bytes),
        completion: sha256(completionFile.bytes),
        key: sha256(keyFile.bytes),
      }),
    });
  } finally {
    if (!success) plaintext?.fill(0);
    nonce?.fill(0);
    archiveFile?.bytes.fill(0);
    manifestFile?.bytes.fill(0);
    completionFile?.bytes.fill(0);
    keyFile?.bytes.fill(0);
    await closeArtifactDirectories(directories);
  }
}

function artifactIdentity(
  path: string,
  stats: BigIntStats,
  digest: string,
): LocalPilotColdArchiveArtifactIdentity {
  const size = Number(stats.size);
  if (!Number.isSafeInteger(size) || size < 1) return coldFail();
  return Object.freeze({
    path,
    device: stats.dev.toString(),
    inode: stats.ino.toString(),
    uid: Number(stats.uid),
    gid: Number(stats.gid),
    mode: Number(stats.mode & 0o7777n),
    nlink: stats.nlink.toString(),
    size,
    ctimeNanoseconds: stats.ctimeNs.toString(),
    mtimeNanoseconds: stats.mtimeNs.toString(),
    sha256: digest,
  });
}

async function openArtifactDirectories(input: NormalizedPaths): Promise<ArtifactDirectories> {
  let archiveParent: ExactDirectory | undefined;
  let keyParent: ExactDirectory | undefined;
  let archive: ExactDirectory | undefined;
  let key: ExactDirectory | undefined;
  try {
    archiveParent = await openExactDirectory(dirname(input.archiveRoot), input.uid, input.gid);
    keyParent = await openExactDirectory(dirname(input.keyRoot), input.uid, input.gid);
    archive = await openExactDirectory(
      input.archiveRoot,
      input.uid,
      input.gid,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME,
    );
    key = await openExactDirectory(
      input.keyRoot,
      input.uid,
      input.gid,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME,
    );
    return Object.freeze({ archiveParent, keyParent, archive, key });
  } catch (error) {
    await key?.handle.close().catch(() => undefined);
    await archive?.handle.close().catch(() => undefined);
    await keyParent?.handle.close().catch(() => undefined);
    await archiveParent?.handle.close().catch(() => undefined);
    throw error;
  }
}

async function closeArtifactDirectories(
  directories: ArtifactDirectories | undefined,
): Promise<void> {
  await directories?.key.handle.close().catch(() => undefined);
  await directories?.archive.handle.close().catch(() => undefined);
  await directories?.keyParent.handle.close().catch(() => undefined);
  await directories?.archiveParent.handle.close().catch(() => undefined);
}

function parseManifest(
  bytes: Buffer,
  expectedSourceReceipt: string,
): LocalPilotColdArchiveManifest {
  const parsed = parseCanonicalRecord(bytes, MANIFEST_KEYS);
  const migrations = parseExactMigrations(parsed['migrations']);
  const createdAt = exactNotFutureInstant(parsed['created_at']);
  const nonceBase64url = exactString(parsed['nonce_base64url']);
  const encryptedByteCount = exactBoundedInteger(
    parsed['encrypted_byte_count'],
    AUTH_TAG_BYTES + 1,
    MAX_PLAINTEXT_ARCHIVE_BYTES + AUTH_TAG_BYTES,
  );
  if (
    parsed['contract'] !== LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_CONTRACT ||
    parsed['version'] !== VERSION ||
    parsed['profile'] !== PROFILE.profile ||
    parsed['source_volume_receipt_sha256'] !== expectedSourceReceipt ||
    parsed['algorithm'] !== LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ALGORITHM ||
    !matchesEntire(BASE64URL_PATTERN, nonceBase64url)
  ) {
    return coldFail();
  }
  const nonce = decodeNonce(nonceBase64url);
  nonce.fill(0);
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_CONTRACT,
    version: VERSION,
    profile: PROFILE.profile,
    source_volume_receipt_sha256: expectedSourceReceipt,
    migrations,
    created_at: createdAt,
    algorithm: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ALGORITHM,
    nonce_base64url: nonceBase64url,
    encrypted_byte_count: encryptedByteCount,
    ciphertext_body_sha256: exactSha256(parsed['ciphertext_body_sha256']),
  });
}

function parseCompletion(
  bytes: Buffer,
  manifestBytes: Buffer,
  archiveBytes: Buffer,
): LocalPilotColdArchiveCompletion {
  const parsed = parseCanonicalRecord(bytes, COMPLETION_KEYS);
  const manifestByteCount = exactBoundedInteger(
    parsed['manifest_byte_count'],
    1,
    MAX_MANIFEST_BYTES,
  );
  const archiveByteCount = exactBoundedInteger(
    parsed['archive_byte_count'],
    AUTH_TAG_BYTES + 1,
    MAX_PLAINTEXT_ARCHIVE_BYTES + AUTH_TAG_BYTES,
  );
  const manifestSha256 = exactSha256(parsed['manifest_sha256']);
  const archiveSha256 = exactSha256(parsed['archive_sha256']);
  if (
    parsed['contract'] !== LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_CONTRACT ||
    parsed['version'] !== VERSION ||
    parsed['status'] !== 'complete' ||
    manifestByteCount !== manifestBytes.byteLength ||
    archiveByteCount !== archiveBytes.byteLength ||
    manifestSha256 !== sha256(manifestBytes) ||
    archiveSha256 !== sha256(archiveBytes)
  ) {
    return coldFail();
  }
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_CONTRACT,
    version: VERSION,
    status: 'complete' as const,
    manifest_sha256: manifestSha256,
    archive_sha256: archiveSha256,
    manifest_byte_count: manifestByteCount,
    archive_byte_count: archiveByteCount,
  });
}

function parseExactMigrations(value: unknown): LocalPilotColdArchiveMigrations {
  if (!Array.isArray(value) || value.length !== 18) return coldFail();
  const expected = exactMigrations();
  const result = value.map((candidate, index) => {
    if (!isExactOrderedRecord(candidate, MIGRATION_KEYS)) return coldFail();
    const name = exactString(candidate['name']);
    const digest = exactSha256(candidate['sha256']);
    if (name !== expected[index]?.name || digest !== expected[index]?.sha256) return coldFail();
    return Object.freeze({ name, sha256: digest });
  });
  const first = result[0];
  const second = result[1];
  const third = result[2];
  const fourth = result[3];
  const fifth = result[4];
  const sixth = result[5];
  const seventh = result[6];
  const eighth = result[7];
  const ninth = result[8];
  const tenth = result[9];
  const eleventh = result[10];
  const twelfth = result[11];
  const thirteenth = result[12];
  const fourteenth = result[13];
  const fifteenth = result[14];
  const sixteenth = result[15];
  const seventeenth = result[16];
  const eighteenth = result[17];
  if (
    first === undefined ||
    second === undefined ||
    third === undefined ||
    fourth === undefined ||
    fifth === undefined ||
    sixth === undefined ||
    seventh === undefined ||
    eighth === undefined ||
    ninth === undefined ||
    tenth === undefined ||
    eleventh === undefined ||
    twelfth === undefined ||
    thirteenth === undefined ||
    fourteenth === undefined ||
    fifteenth === undefined ||
    sixteenth === undefined ||
    seventeenth === undefined ||
    eighteenth === undefined
  ) {
    return coldFail();
  }
  return Object.freeze([
    first,
    second,
    third,
    fourth,
    fifth,
    sixth,
    seventh,
    eighth,
    ninth,
    tenth,
    eleventh,
    twelfth,
    thirteenth,
    fourteenth,
    fifteenth,
    sixteenth,
    seventeenth,
    eighteenth,
  ]);
}

function exactMigrations(): LocalPilotColdArchiveMigrations {
  if (LOCAL_PILOT_MIGRATIONS.length !== 18) return coldFail();
  const result = LOCAL_PILOT_MIGRATIONS.map((migration, index) => {
    if (
      migration.name !== EXACT_MIGRATION_NAMES[index] ||
      !matchesEntire(SHA256_PATTERN, migration.sha256)
    ) {
      return coldFail();
    }
    return Object.freeze({ name: migration.name, sha256: migration.sha256 });
  });
  const first = result[0];
  const second = result[1];
  const third = result[2];
  const fourth = result[3];
  const fifth = result[4];
  const sixth = result[5];
  const seventh = result[6];
  const eighth = result[7];
  const ninth = result[8];
  const tenth = result[9];
  const eleventh = result[10];
  const twelfth = result[11];
  const thirteenth = result[12];
  const fourteenth = result[13];
  const fifteenth = result[14];
  const sixteenth = result[15];
  const seventeenth = result[16];
  const eighteenth = result[17];
  if (
    first === undefined ||
    second === undefined ||
    third === undefined ||
    fourth === undefined ||
    fifth === undefined ||
    sixth === undefined ||
    seventh === undefined ||
    eighth === undefined ||
    ninth === undefined ||
    tenth === undefined ||
    eleventh === undefined ||
    twelfth === undefined ||
    thirteenth === undefined ||
    fourteenth === undefined ||
    fifteenth === undefined ||
    sixteenth === undefined ||
    seventeenth === undefined ||
    eighteenth === undefined
  ) {
    return coldFail();
  }
  return Object.freeze([
    first,
    second,
    third,
    fourth,
    fifth,
    sixth,
    seventh,
    eighth,
    ninth,
    tenth,
    eleventh,
    twelfth,
    thirteenth,
    fourteenth,
    fifteenth,
    sixteenth,
    seventeenth,
    eighteenth,
  ]);
}

function decryptArchive(
  ciphertextBody: Buffer,
  authenticationTag: Buffer,
  key: Buffer,
  nonce: Buffer,
  manifestBytes: Buffer,
): Buffer {
  if (key.byteLength !== KEY_BYTES || authenticationTag.byteLength !== AUTH_TAG_BYTES) {
    return coldFail();
  }
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAAD(manifestBytes, { plaintextLength: ciphertextBody.byteLength });
  decipher.setAuthTag(authenticationTag);
  return finishCipherOutput(decipher.update(ciphertextBody), () => decipher.final());
}

async function assertArtifactSetStable(
  directories: ArtifactDirectories,
  input: NormalizedPaths,
  files: Readonly<{
    archive: BigIntStats;
    manifest: BigIntStats;
    completion: BigIntStats;
    key: BigIntStats;
  }>,
): Promise<void> {
  await assertSameDirectory(directories.archiveParent);
  await assertSameDirectory(directories.keyParent);
  await assertSameDirectory(directories.archive);
  await assertSameDirectory(directories.key);
  await assertExactEntries(input.archiveRoot, ARCHIVE_ENTRY_NAMES);
  await assertExactEntries(input.keyRoot, KEY_ENTRY_NAMES);
  await assertStablePath(
    join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME),
    files.archive,
  );
  await assertStablePath(
    join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME),
    files.manifest,
  );
  await assertStablePath(
    join(input.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME),
    files.completion,
  );
  await assertStablePath(
    join(input.keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME),
    files.key,
  );
}

async function readExactPrivateFile(
  path: string,
  uid: number,
  gid: number,
  minimumBytes: number,
  maximumBytes: number,
  mode: bigint,
): Promise<ExactFile> {
  const linked = await lstat(path, { bigint: true });
  assertFileMetadata(linked, uid, gid, minimumBytes, maximumBytes, mode);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes: Buffer | undefined;
  let identity: BigIntStats | undefined;
  try {
    const before = await handle.stat({ bigint: true });
    assertSameStableFile(linked, before);
    assertFileMetadata(before, uid, gid, minimumBytes, maximumBytes, mode);
    bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    assertSameStableFile(before, after);
    if (bytes.byteLength !== Number(after.size)) {
      bytes.fill(0);
      return coldFail();
    }
    identity = after;
  } catch (error) {
    bytes?.fill(0);
    await handle.close().catch(() => undefined);
    throw error;
  }
  try {
    await handle.close();
  } catch (error) {
    bytes?.fill(0);
    throw error;
  }
  if (bytes === undefined || identity === undefined) return coldFail();
  return Object.freeze({ path, bytes, identity });
}

async function assertStablePath(path: string, expected: BigIntStats): Promise<void> {
  const linked = await lstat(path, { bigint: true });
  assertSameStableFile(expected, linked);
}

async function openExactDirectory(
  path: string,
  uid: number,
  gid: number,
  expectedBasename?: string,
): Promise<ExactDirectory> {
  if (
    process.platform === 'win32' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0 ||
    typeof constants.O_DIRECTORY !== 'number' ||
    constants.O_DIRECTORY === 0 ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    (expectedBasename !== undefined && basename(path) !== expectedBasename) ||
    (await realpath(path)) !== path
  ) {
    return coldFail();
  }
  const linked = await lstat(path, { bigint: true });
  assertDirectoryMetadata(linked, uid, gid);
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameDirectoryIdentity(linked, opened);
    assertDirectoryMetadata(opened, uid, gid);
    return Object.freeze({ path, handle, identity: opened });
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

async function assertSameDirectory(directory: ExactDirectory): Promise<void> {
  if ((await realpath(directory.path)) !== directory.path) return coldFail();
  const linked = await lstat(directory.path, { bigint: true });
  const opened = await directory.handle.stat({ bigint: true });
  assertSameDirectoryIdentity(directory.identity, linked);
  assertSameDirectoryIdentity(directory.identity, opened);
}

async function assertExactEntries(root: string, expectedNames: readonly string[]): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true });
  if (
    entries.length !== expectedNames.length ||
    !entries.every((entry) => isPlainDirectoryEntry(entry) && expectedNames.includes(entry.name)) ||
    !expectedNames.every((name) => entries.some((entry) => entry.name === name))
  ) {
    return coldFail();
  }
}

function isPlainDirectoryEntry(entry: Dirent): boolean {
  return entry.isFile() && !entry.isSymbolicLink();
}

async function removeExactTemporary(temporary: TemporaryFile): Promise<void> {
  const linked = await lstat(temporary.path, { bigint: true });
  if (
    !linked.isFile() ||
    linked.isSymbolicLink() ||
    linked.dev !== temporary.identity.dev ||
    linked.ino !== temporary.identity.ino ||
    linked.uid !== temporary.identity.uid ||
    linked.gid !== temporary.identity.gid ||
    (linked.mode & 0o7777n) !== FILE_MODE ||
    ![1n, 2n].includes(linked.nlink)
  ) {
    return coldFail();
  }
  await unlink(temporary.path);
}

function assertUnpublishedTemporaryIdentity(stats: BigIntStats): void {
  if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) return coldFail();
}

async function removeFailedUnpublishedTemporary(
  path: string,
  openedIdentity: BigIntStats,
): Promise<void> {
  const linked = await lstat(path, { bigint: true });
  if (
    !linked.isFile() ||
    linked.isSymbolicLink() ||
    linked.dev !== openedIdentity.dev ||
    linked.ino !== openedIdentity.ino ||
    linked.nlink !== 1n
  ) {
    return coldFail();
  }
  await unlink(path);
  await assertPathAbsent(path);
}

function assertRootPath(value: string, expectedBasename: string): void {
  if (
    value.includes('\0') ||
    !isAbsolute(value) ||
    value.endsWith('/') ||
    normalize(value) !== value ||
    basename(value) !== expectedBasename
  ) {
    return coldFail();
  }
}

function assertDistinctRoots(archiveRoot: string, keyRoot: string): void {
  if (
    archiveRoot === keyRoot ||
    isPathInside(archiveRoot, keyRoot) ||
    isPathInside(keyRoot, archiveRoot)
  ) {
    return coldFail();
  }
}

function isPathInside(parent: string, child: string): boolean {
  const pathFromParent = relative(parent, child);
  return (
    pathFromParent.length > 0 &&
    pathFromParent !== '..' &&
    !pathFromParent.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
    !isAbsolute(pathFromParent)
  );
}

function assertDirectoryMetadata(stats: BigIntStats, uid: number, gid: number): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    (stats.mode & 0o7777n) !== DIRECTORY_MODE
  ) {
    return coldFail();
  }
}

function assertFileMetadata(
  stats: BigIntStats,
  uid: number,
  gid: number,
  minimumBytes: number,
  maximumBytes: number,
  mode: bigint,
): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    stats.nlink !== 1n ||
    (stats.mode & 0o7777n) !== mode ||
    stats.size < BigInt(minimumBytes) ||
    stats.size > BigInt(maximumBytes)
  ) {
    return coldFail();
  }
}

function assertSameCoreIdentity(left: BigIntStats, right: BigIntStats): void {
  if (
    !right.isFile() ||
    right.isSymbolicLink() ||
    left.dev !== right.dev ||
    left.ino !== right.ino ||
    left.uid !== right.uid ||
    left.gid !== right.gid ||
    left.nlink !== right.nlink ||
    left.size !== right.size
  ) {
    return coldFail();
  }
}

function assertSameStableFile(left: BigIntStats, right: BigIntStats): void {
  assertSameCoreIdentity(left, right);
  if (
    left.mode !== right.mode ||
    left.mtimeNs !== right.mtimeNs ||
    left.ctimeNs !== right.ctimeNs
  ) {
    return coldFail();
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
    return coldFail();
  }
}

function parseCanonicalRecord<const Keys extends readonly string[]>(
  bytes: Buffer,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (bytes.byteLength < 1 || bytes.includes(0) || bytes.includes(0x0a) || bytes.includes(0x0d)) {
    return coldFail();
  }
  const source = UTF8.decode(bytes);
  const parsed = JSON.parse(source) as unknown;
  if (!isExactOrderedRecord(parsed, keys) || source !== JSON.stringify(parsed)) return coldFail();
  return parsed;
}

function canonicalBytes(value: object, maximumBytes: number): Buffer {
  const source = JSON.stringify(value);
  const bytes = Buffer.from(source, 'utf8');
  if (
    bytes.byteLength < 1 ||
    bytes.byteLength > maximumBytes ||
    bytes.includes(0) ||
    source.includes('\n') ||
    source.includes('\r')
  ) {
    bytes.fill(0);
    return coldFail();
  }
  return bytes;
}

function decodeNonce(value: string): Buffer {
  if (!matchesEntire(BASE64URL_PATTERN, value)) return coldFail();
  const nonce = Buffer.from(value, 'base64url');
  if (nonce.byteLength !== NONCE_BYTES || nonce.toString('base64url') !== value) {
    nonce.fill(0);
    return coldFail();
  }
  return nonce;
}

function finishCipherOutput(first: Buffer, finalizer: () => Buffer): Buffer {
  let final: Buffer | undefined;
  try {
    final = finalizer();
    return Buffer.concat([first, final]);
  } finally {
    first.fill(0);
    final?.fill(0);
  }
}

function equalBuffers(left: Buffer, right: Buffer): boolean {
  return left.byteLength === right.byteLength && timingSafeEqual(left, right);
}

function sha256(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const result = await handle.write(bytes, offset, bytes.byteLength - offset, offset);
    if (result.bytesWritten < 1) return coldFail();
    offset += result.bytesWritten;
  }
}

async function assertPathAbsent(path: string): Promise<void> {
  try {
    await lstat(path);
  } catch (error) {
    if (isMissingPathError(error)) return;
    throw error;
  }
  return coldFail();
}

function isMissingPathError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    Object.getOwnPropertyDescriptor(error, 'code')?.value === 'ENOENT'
  );
}

function exactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (!isExactRecord(value, keys)) return coldFail();
  return value;
}

function isExactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): value is Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  const actual = Reflect.ownKeys(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    actual.length === keys.length &&
    actual.every(
      (key) =>
        typeof key === 'string' &&
        keys.includes(key) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  );
}

function isExactOrderedRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): value is Record<Keys[number], unknown> {
  if (!isExactRecord(value, keys)) return false;
  const actual = Reflect.ownKeys(value);
  return actual.every((key, index) => key === keys[index]);
}

function exactString(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1) return coldFail();
  return value;
}

function exactSha256(value: unknown): string {
  const normalized = exactString(value);
  if (!matchesEntire(SHA256_PATTERN, normalized)) return coldFail();
  return normalized;
}

function exactInstant(value: unknown): string {
  const normalized = exactString(value);
  if (!matchesEntire(ISO_INSTANT_PATTERN, normalized)) return coldFail();
  const timestamp = Date.parse(normalized);
  if (!Number.isSafeInteger(timestamp) || new Date(timestamp).toISOString() !== normalized) {
    return coldFail();
  }
  return normalized;
}

function exactNotFutureInstant(value: unknown): string {
  const normalized = exactInstant(value);
  if (Date.parse(normalized) > Date.now()) return coldFail();
  return normalized;
}

function exactOwner(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 2_147_483_647
  ) {
    return coldFail();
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
    return coldFail();
  }
  return value;
}

function matchesEntire(pattern: RegExp, value: string): boolean {
  return pattern.exec(value)?.[0] === value;
}

function coldFail(): never {
  throw new LocalPilotOfflineColdArchiveError();
}
