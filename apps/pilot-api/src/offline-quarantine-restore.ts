import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, link, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, posix, relative } from 'node:path';
import { TextDecoder } from 'node:util';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';
import type { MigrationConnectionProvider } from '@parenting-assistant/db';
import type {
  LocalPilotMaintenanceCoordinates,
  LocalPilotPurgeResult,
} from '@parenting-assistant/db/local-pilot-purge';

import {
  readLocalPilotOfflineColdArchive,
  type LocalPilotColdArchiveMigrations,
} from './offline-cold-archive.js';
import {
  LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT,
  LOCAL_PILOT_OFFLINE_COLD_BACKUP_QUARANTINE_ROOT_BASENAME,
  type LocalPilotColdBackupPlaintextArchive,
  type LocalPilotColdBackupPlaintextDirectoryEntry,
  type LocalPilotColdBackupPlaintextEntry,
  type LocalPilotColdBackupPlaintextFileEntry,
} from './offline-cold-backup.js';
import {
  LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE,
  LOCAL_PILOT_OFFLINE_PURGE_PHASE,
  orchestrateLocalPilotOfflinePurge,
} from './offline-purge-orchestrator.js';
import {
  localPilotPurgeRootBindingSha256,
  normalizeLocalPilotPurgeRootBinding,
  type LocalPilotPurgeRootBinding,
} from './offline-purge-root-binding.js';
import {
  type LocalPilotCompletedPurgeWatermarkInput,
  type LocalPilotDeletionWatermarkReceipt,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME,
  type LocalPilotPurgeWatermarkReceipt,
  readLocalPilotOfflinePurgeWatermark,
} from './offline-purge-watermark.js';
import {
  LOCAL_PILOT_MIGRATIONS,
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
  LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
  LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
} from './offline-synthetic-contract.js';

export const LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED =
  'LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED' as const;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_ROOT_BASENAME =
  LOCAL_PILOT_OFFLINE_COLD_BACKUP_QUARANTINE_ROOT_BASENAME;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME = 'QUARANTINE-IDENTITY' as const;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME = 'QUARANTINE-COMPLETE' as const;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_CONTRACT =
  'local-pilot-synthetic-quarantine-identity-v1' as const;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_CONTRACT =
  'local-pilot-synthetic-quarantine-complete-v1' as const;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_PRESTOP_ATTESTATION_CONTRACT =
  'local-pilot-synthetic-quarantine-pre-stop-attestation-v1' as const;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_FINAL_ATTESTATION_CONTRACT =
  'local-pilot-synthetic-quarantine-final-attestation-v1' as const;
export const LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT =
  'local-pilot-synthetic-quarantine-process-v1' as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const VERSION = 1 as const;
const POSTGRES_MAJOR = 17 as const;
const DIRECTORY_MODE = 0o700n;
const WRITABLE_FILE_MODE = 0o600n;
const READ_ONLY_FILE_MODE = 0o400n;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_ENTRY_COUNT = 16_384;
const MAX_PATH_BYTES = 1_024;
const MAX_PATH_DEPTH = 32;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_RESTORED_FILE_BYTES = 47 * 1024 * 1024;
const MAX_MARKER_BYTES = 16_384;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const UUID_V7_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const PATH_SEGMENT_PATTERN = /^[A-Za-z0-9._-]{1,128}$/u;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/u;
const DECIMAL_IDENTITY_PATTERN = /^(?:0|[1-9][0-9]*)$/u;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');

const MIGRATION_KEYS = ['name', 'sha256'] as const;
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
const RESTORE_INPUT_KEYS = [
  'archiveGid',
  'archiveRoot',
  'archiveUid',
  'keyRoot',
  'quarantineGid',
  'quarantineLabel',
  'quarantineParentDevice',
  'quarantineParentGid',
  'quarantineParentInode',
  'quarantineParentUid',
  'quarantineRoot',
  'quarantineUid',
  'rootBinding',
  'sourceVolumeReceiptSha256',
  'stopEvidenceSha256',
] as const;
const RESTORE_RECEIPT_KEYS = [
  'contract',
  'version',
  'status',
  'profile',
  'quarantineLabel',
  'quarantineParentDevice',
  'quarantineParentInode',
  'quarantineDevice',
  'quarantineInode',
  'sourceVolumeReceiptSha256',
  'stopEvidenceSha256',
  'archiveManifestSha256',
  'archiveSha256',
  'archivePlaintextSha256',
  'rootBindingSha256',
  'migrations',
  'restoredEntryCount',
  'restoredFileByteCount',
] as const;
const COMPLETE_INPUT_KEYS = [
  ...RESTORE_INPUT_KEYS,
  'restoreReceipt',
  'authority',
  'watermarkRoot',
  'watermarkKey',
  'watermarkUid',
  'watermarkGid',
  'maintenanceProvider',
  'maintenanceCoordinates',
  'expectedCatalogSha256',
  'expectedAclSha256',
  'socketDirectory',
  'recoveryPort',
] as const;
const AUTHORITY_KEYS = ['migrations', 'deletionReceipt', 'purgeReceipt'] as const;
const COORDINATE_KEYS = ['issuerRole', 'maintenanceRole', 'runtimeRole', 'schemaName'] as const;
const START_ATTESTATION_KEYS = [
  'contract',
  'status',
  'networkNamespace',
  'listenAddresses',
  'tcpListenerCount',
  'socketDirectory',
] as const;
const STOP_ATTESTATION_KEYS = [
  ...START_ATTESTATION_KEYS,
  'socketPresent',
  'hbaPresent',
  'temporarySecretPresent',
  'recoveryProcessPresent',
] as const;
const PRESTOP_ATTESTATION_KEYS = [
  'contract',
  'status',
  'profile',
  'schemaName',
  'migrations',
  'catalogSha256',
  'aclSha256',
  'householdId',
  'householdStatus',
  'stopUseEpoch',
  'husbandMemberId',
  'husbandStatus',
  'husbandVersion',
  'wifeMemberId',
  'wifeStatus',
  'wifeVersion',
  'deletionReceiptCount',
  'purgeReceiptCount',
  'proofRowCount',
  'turnRowCount',
  'unexpectedHouseholdCount',
] as const;
const FINAL_ATTESTATION_KEYS = [
  'contract',
  'status',
  'profile',
  'schemaName',
  'migrations',
  'catalogSha256',
  'aclSha256',
  'householdId',
  'householdStatus',
  'stopUseEpoch',
  'husbandMemberId',
  'husbandStatus',
  'husbandVersion',
  'wifeMemberId',
  'wifeStatus',
  'wifeVersion',
  'deletionReceipt',
  'purgeReceipt',
  'proofRowCount',
  'turnRowCount',
  'unexpectedHouseholdCount',
] as const;
const DELETION_RECEIPT_KEYS = [
  'deletionRequestId',
  'householdId',
  'requestedByMemberId',
  'stopUseEpoch',
  'stoppedAt',
] as const;
const PURGE_RECEIPT_KEYS = [
  'purgeRequestId',
  'householdId',
  'deletionRequestId',
  'requestedByMemberId',
  'stopUseEpoch',
  'purgeEpoch',
  'watermarkSequence',
  'status',
  'stoppedAt',
  'purgedAt',
] as const;
const IDENTITY_MARKER_KEYS = [
  'contract',
  'version',
  'status',
  'profile',
  'quarantine_label',
  'quarantine_parent_device',
  'quarantine_parent_inode',
  'quarantine_device',
  'quarantine_inode',
  'source_volume_receipt_sha256',
  'stop_evidence_sha256',
  'archive_manifest_sha256',
  'archive_sha256',
  'archive_plaintext_sha256',
  'root_binding_sha256',
  'migrations',
  'restored_entry_count',
  'restored_file_byte_count',
] as const;
const COMPLETE_MARKER_KEYS = [
  'contract',
  'version',
  'status',
  'profile',
  'quarantine_label',
  'quarantine_parent_device',
  'quarantine_parent_inode',
  'quarantine_device',
  'quarantine_inode',
  'source_volume_receipt_sha256',
  'stop_evidence_sha256',
  'archive_manifest_sha256',
  'archive_sha256',
  'archive_plaintext_sha256',
  'root_binding_sha256',
  'migrations',
  'deletion_chain_hmac_sha256',
  'purge_chain_hmac_sha256',
  'purge_receipt',
  'catalog_sha256',
  'acl_sha256',
  'database_attestation_sha256',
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
const ALLOWED_TOP_LEVEL_FILES = new Set([
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
  'PG_VERSION',
  'pg_hba.conf',
  'pg_ident.conf',
  'postgresql.auto.conf',
  'postgresql.conf',
  'postmaster.opts',
]);
const FORBIDDEN_ENTRY_NAMES = new Set([
  LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME,
  LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME,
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

export type LocalPilotQuarantineRestoreInput = Readonly<{
  archiveRoot: string;
  keyRoot: string;
  sourceVolumeReceiptSha256: string;
  stopEvidenceSha256: string;
  archiveUid: number;
  archiveGid: number;
  quarantineRoot: string;
  quarantineLabel: string;
  quarantineParentDevice: string;
  quarantineParentInode: string;
  quarantineParentUid: number;
  quarantineParentGid: number;
  quarantineUid: number;
  quarantineGid: number;
  rootBinding: LocalPilotPurgeRootBinding;
}>;

export type LocalPilotQuarantineRestoreReceipt = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_CONTRACT;
  version: 1;
  status: 'restored_unattested';
  profile: typeof PROFILE.profile;
  quarantineLabel: string;
  quarantineParentDevice: string;
  quarantineParentInode: string;
  quarantineDevice: string;
  quarantineInode: string;
  sourceVolumeReceiptSha256: string;
  stopEvidenceSha256: string;
  archiveManifestSha256: string;
  archiveSha256: string;
  archivePlaintextSha256: string;
  rootBindingSha256: string;
  migrations: LocalPilotColdArchiveMigrations;
  restoredEntryCount: number;
  restoredFileByteCount: number;
}>;

export type LocalPilotQuarantineAuthority = LocalPilotCompletedPurgeWatermarkInput;

export type LocalPilotQuarantineProcessStartAttestation = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT;
  status: 'started_no_listener';
  networkNamespace: 'none';
  listenAddresses: '';
  tcpListenerCount: 0;
  socketDirectory: string;
}>;

export type LocalPilotQuarantineProcessStopAttestation = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT;
  status: 'stopped';
  networkNamespace: 'none';
  listenAddresses: '';
  tcpListenerCount: 0;
  socketDirectory: string;
  socketPresent: false;
  hbaPresent: false;
  temporarySecretPresent: false;
  recoveryProcessPresent: false;
}>;

export type LocalPilotQuarantinePreStopAttestation = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_PRESTOP_ATTESTATION_CONTRACT;
  status: 'pre_stop_attested';
  profile: typeof PROFILE.profile;
  schemaName: typeof PROFILE.coordinates.schemaName;
  migrations: LocalPilotColdArchiveMigrations;
  catalogSha256: string;
  aclSha256: string;
  householdId: typeof PROFILE.principals.householdId;
  householdStatus: 'active';
  stopUseEpoch: 0;
  husbandMemberId: typeof PROFILE.principals.husbandMemberId;
  husbandStatus: 'active';
  husbandVersion: 1;
  wifeMemberId: typeof PROFILE.principals.wifeMemberId;
  wifeStatus: 'active';
  wifeVersion: 1;
  deletionReceiptCount: 0;
  purgeReceiptCount: 0;
  proofRowCount: number;
  turnRowCount: number;
  unexpectedHouseholdCount: 0;
}>;

export type LocalPilotQuarantineFinalAttestation = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_FINAL_ATTESTATION_CONTRACT;
  status: 'purged_attested';
  profile: typeof PROFILE.profile;
  schemaName: typeof PROFILE.coordinates.schemaName;
  migrations: LocalPilotColdArchiveMigrations;
  catalogSha256: string;
  aclSha256: string;
  householdId: typeof PROFILE.principals.householdId;
  householdStatus: 'deleted';
  stopUseEpoch: 1;
  husbandMemberId: typeof PROFILE.principals.husbandMemberId;
  husbandStatus: 'revoked';
  husbandVersion: 2;
  wifeMemberId: typeof PROFILE.principals.wifeMemberId;
  wifeStatus: 'revoked';
  wifeVersion: 2;
  deletionReceipt: LocalPilotDeletionWatermarkReceipt;
  purgeReceipt: LocalPilotPurgeWatermarkReceipt;
  proofRowCount: 0;
  turnRowCount: 0;
  unexpectedHouseholdCount: 0;
}>;

export type LocalPilotQuarantineRecoveryPort = Readonly<{
  startNoListener(
    input: Readonly<{
      quarantineRoot: string;
      socketDirectory: string;
    }>,
  ): Promise<LocalPilotQuarantineProcessStartAttestation>;
  attestPreStop(
    input: Readonly<{
      quarantineRoot: string;
      socketDirectory: string;
      authority: LocalPilotQuarantineAuthority;
      expectedCatalogSha256: string;
      expectedAclSha256: string;
    }>,
  ): Promise<LocalPilotQuarantinePreStopAttestation>;
  attestPurged(
    input: Readonly<{
      quarantineRoot: string;
      socketDirectory: string;
      authority: LocalPilotQuarantineAuthority;
      purgeResult: LocalPilotPurgeResult;
      expectedCatalogSha256: string;
      expectedAclSha256: string;
    }>,
  ): Promise<LocalPilotQuarantineFinalAttestation>;
  stopAndAttest(
    input: Readonly<{
      quarantineRoot: string;
      socketDirectory: string;
    }>,
  ): Promise<LocalPilotQuarantineProcessStopAttestation>;
}>;

export type LocalPilotQuarantineCompleteInput = LocalPilotQuarantineRestoreInput &
  Readonly<{
    restoreReceipt: LocalPilotQuarantineRestoreReceipt;
    authority: LocalPilotQuarantineAuthority;
    watermarkRoot: string;
    watermarkKey: Buffer;
    watermarkUid: number;
    watermarkGid: number;
    maintenanceProvider: MigrationConnectionProvider;
    maintenanceCoordinates: LocalPilotMaintenanceCoordinates;
    expectedCatalogSha256: string;
    expectedAclSha256: string;
    socketDirectory: string;
    recoveryPort: LocalPilotQuarantineRecoveryPort;
  }>;

export type LocalPilotQuarantineCompleteMarker = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_CONTRACT;
  version: 1;
  status: 'quarantine_complete';
  profile: typeof PROFILE.profile;
  quarantine_label: string;
  quarantine_parent_device: string;
  quarantine_parent_inode: string;
  quarantine_device: string;
  quarantine_inode: string;
  source_volume_receipt_sha256: string;
  stop_evidence_sha256: string;
  archive_manifest_sha256: string;
  archive_sha256: string;
  archive_plaintext_sha256: string;
  root_binding_sha256: string;
  migrations: LocalPilotColdArchiveMigrations;
  deletion_chain_hmac_sha256: string;
  purge_chain_hmac_sha256: string;
  purge_receipt: Readonly<{
    purge_request_id: string;
    household_id: string;
    deletion_request_id: string;
    requested_by_member_id: string;
    stop_use_epoch: 1;
    purge_epoch: 1;
    watermark_sequence: 2;
    status: 'active_payload_purged';
    stopped_at: string;
    purged_at: string;
  }>;
  catalog_sha256: string;
  acl_sha256: string;
  database_attestation_sha256: string;
}>;

export class LocalPilotOfflineQuarantineRestoreError extends Error {
  readonly code = LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED;

  constructor() {
    super(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
    this.name = 'LocalPilotOfflineQuarantineRestoreError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{
    name: string;
    code: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED;
  }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

type NormalizedRestoreInput = Readonly<{
  archiveRoot: string;
  keyRoot: string;
  sourceVolumeReceiptSha256: string;
  stopEvidenceSha256: string;
  archiveUid: number;
  archiveGid: number;
  quarantineRoot: string;
  quarantineLabel: string;
  quarantineParentDevice: string;
  quarantineParentInode: string;
  quarantineParentUid: number;
  quarantineParentGid: number;
  quarantineUid: number;
  quarantineGid: number;
  rootBinding: LocalPilotPurgeRootBinding;
}>;

type NormalizedCompleteInput = NormalizedRestoreInput &
  Readonly<{
    restoreReceipt: LocalPilotQuarantineRestoreReceipt;
    authority: LocalPilotQuarantineAuthority;
    watermarkRoot: string;
    watermarkKey: Buffer;
    watermarkUid: number;
    watermarkGid: number;
    maintenanceProvider: MigrationConnectionProvider;
    maintenanceCoordinates: LocalPilotMaintenanceCoordinates;
    expectedCatalogSha256: string;
    expectedAclSha256: string;
    socketDirectory: string;
    recoveryPort: LocalPilotQuarantineRecoveryPort;
  }>;

type DecodedFileEntry = Readonly<{
  entry: LocalPilotColdBackupPlaintextFileEntry;
  bytes: Buffer;
}>;

type ParsedArchive = Readonly<{
  archive: LocalPilotColdBackupPlaintextArchive;
  decodedFiles: ReadonlyMap<string, DecodedFileEntry>;
  plaintextSha256: string;
  restoredFileByteCount: number;
}>;

type ExactDirectory = Readonly<{
  path: string;
  handle: FileHandle;
  identity: BigIntStats;
}>;

type PublishedFile = Readonly<{
  path: string;
  identity: BigIntStats;
}>;

/**
 * Authenticates the encrypted cold archive before creating the initially absent quarantine root.
 * The restored root remains deliberately unpromotable: this function publishes IDENTITY, never
 * QUARANTINE-COMPLETE.
 */
export async function restoreLocalPilotOfflineColdArchiveToQuarantine(
  value: LocalPilotQuarantineRestoreInput,
): Promise<LocalPilotQuarantineRestoreReceipt> {
  let parsed: ParsedArchive | undefined;
  try {
    const input = normalizeRestoreInput(value);
    const decrypted = await readLocalPilotOfflineColdArchive({
      archiveRoot: input.archiveRoot,
      keyRoot: input.keyRoot,
      sourceVolumeReceiptSha256: input.sourceVolumeReceiptSha256,
      uid: input.archiveUid,
      gid: input.archiveGid,
    });
    try {
      parsed = parsePlaintextArchive(decrypted.plaintextArchive, input);
      assertParsedArchiveBinding(input, parsed);
      const publicationIdentity = archivePublicationIdentity(decrypted);
      const root = await createExactQuarantineRoot(input);
      try {
        await restoreArchiveEntries(root, parsed, input);
        await attestRestoredArchiveTree(root, parsed, input, false);
        const receipt = createRestoreReceipt(input, parsed, publicationIdentity, root.identity);
        const identityBytes = canonicalBytes(identityMarker(receipt), MAX_MARKER_BYTES);
        try {
          await publishAtomicPrivateFile(
            root,
            LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME,
            identityBytes,
            input.quarantineUid,
            input.quarantineGid,
          );
        } finally {
          identityBytes.fill(0);
        }
        await attestRestoredArchiveTree(root, parsed, input, true);
        await readAndMatchIdentityMarker(input, receipt, root.identity);
        await assertSameDirectory(root);
        return receipt;
      } finally {
        await root.handle.close().catch(() => undefined);
      }
    } finally {
      decrypted.plaintextArchive.fill(0);
    }
  } catch {
    return restoreFail();
  } finally {
    clearParsedArchive(parsed);
  }
}

/**
 * Replays the already-authenticated external authority in a no-listener quarantine session. The
 * receipt-bound marker is published only after exact pre/post database attestation and an attested
 * process stop. PostgreSQL/socket/container lifecycle is supplied by the recovery boundary port;
 * this module never opens a listener or starts a process itself.
 */
export async function completeLocalPilotOfflineQuarantineRestore(
  value: LocalPilotQuarantineCompleteInput,
): Promise<LocalPilotQuarantineCompleteMarker> {
  let input: NormalizedCompleteInput | undefined;
  let parsed: ParsedArchive | undefined;
  let startAttempted = false;
  let stopAttempts = 0;
  let stoppedExactly = false;
  try {
    input = normalizeCompleteInput(value);
    await assertExactQuarantineParent(input);
    const root = await openExactDirectory(
      input.quarantineRoot,
      input.quarantineUid,
      input.quarantineGid,
      LOCAL_PILOT_OFFLINE_QUARANTINE_ROOT_BASENAME,
    );
    try {
      await assertPathAbsent(
        join(input.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME),
      );
      const decrypted = await readLocalPilotOfflineColdArchive({
        archiveRoot: input.archiveRoot,
        keyRoot: input.keyRoot,
        sourceVolumeReceiptSha256: input.sourceVolumeReceiptSha256,
        uid: input.archiveUid,
        gid: input.archiveGid,
      });
      try {
        parsed = parsePlaintextArchive(decrypted.plaintextArchive, input);
        assertParsedArchiveBinding(input, parsed);
        const recomputed = createRestoreReceipt(
          input,
          parsed,
          archivePublicationIdentity(decrypted),
          root.identity,
        );
        exactRestoreReceipt(input.restoreReceipt, recomputed);
        await attestRestoredArchiveTree(root, parsed, input, true);
        await readAndMatchIdentityMarker(input, recomputed, root.identity);
      } finally {
        decrypted.plaintextArchive.fill(0);
      }

      const chain = await readLocalPilotOfflinePurgeWatermark(
        input.watermarkRoot,
        input.authority,
        input.watermarkKey,
        input.watermarkUid,
        input.watermarkGid,
        input.rootBinding,
      );
      const expectedResult = purgeResultFromAuthority(input.authority);

      startAttempted = true;
      const started = await input.recoveryPort.startNoListener({
        quarantineRoot: input.quarantineRoot,
        socketDirectory: input.socketDirectory,
      });
      exactStartAttestation(started, input.socketDirectory);

      const preStop = await input.recoveryPort.attestPreStop({
        quarantineRoot: input.quarantineRoot,
        socketDirectory: input.socketDirectory,
        authority: input.authority,
        expectedCatalogSha256: input.expectedCatalogSha256,
        expectedAclSha256: input.expectedAclSha256,
      });
      exactPreStopAttestation(preStop, input);

      const purgeResult = await orchestrateLocalPilotOfflinePurge({
        deletionReceipt: input.authority.deletionReceipt,
        purgeRequestId: input.authority.purgeReceipt.purgeRequestId,
        purgedAt: input.authority.purgeReceipt.purgedAt,
        migrations: input.authority.migrations,
        phase: LOCAL_PILOT_OFFLINE_PURGE_PHASE.quarantineReplay,
        rootBinding: input.rootBinding,
        watermarkRoot: input.watermarkRoot,
        watermarkKey: input.watermarkKey,
        watermarkUid: input.watermarkUid,
        watermarkGid: input.watermarkGid,
        maintenanceProvider: input.maintenanceProvider,
        maintenanceCoordinates: input.maintenanceCoordinates,
        failureStage: LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.none,
      });
      exactPurgeResult(purgeResult, expectedResult);

      const finalAttestation = await input.recoveryPort.attestPurged({
        quarantineRoot: input.quarantineRoot,
        socketDirectory: input.socketDirectory,
        authority: input.authority,
        purgeResult,
        expectedCatalogSha256: input.expectedCatalogSha256,
        expectedAclSha256: input.expectedAclSha256,
      });
      exactFinalAttestation(finalAttestation, input);

      stopAttempts += 1;
      const stopped = await input.recoveryPort.stopAndAttest({
        quarantineRoot: input.quarantineRoot,
        socketDirectory: input.socketDirectory,
      });
      exactStopAttestation(stopped, input.socketDirectory);
      stoppedExactly = true;
      await assertSameDirectory(root);

      const marker = createCompleteMarker(input, chain, finalAttestation);
      const markerBytes = canonicalBytes(marker, MAX_MARKER_BYTES);
      let publication: PublishedFile | undefined;
      try {
        publication = await publishAtomicPrivateFile(
          root,
          LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME,
          markerBytes,
          input.quarantineUid,
          input.quarantineGid,
        );
        try {
          await readAndMatchCompleteMarker(input, marker, root.identity);
          await assertSameDirectory(root);
        } catch (error) {
          await unlinkIfExact(publication.path, publication.identity).catch(() => undefined);
          await root.handle.sync().catch(() => undefined);
          throw error;
        }
      } finally {
        markerBytes.fill(0);
      }
      return marker;
    } finally {
      await root.handle.close().catch(() => undefined);
    }
  } catch {
    if (input !== undefined && startAttempted && !stoppedExactly && stopAttempts < 2) {
      stopAttempts += 1;
      try {
        const cleanup = await input.recoveryPort.stopAndAttest({
          quarantineRoot: input.quarantineRoot,
          socketDirectory: input.socketDirectory,
        });
        exactStopAttestation(cleanup, input.socketDirectory);
        stoppedExactly = true;
      } catch {
        // The public result remains fail-closed even when the one bounded cleanup attempt fails.
      }
    }
    return restoreFail();
  } finally {
    input?.watermarkKey.fill(0);
    clearParsedArchive(parsed);
  }
}

function normalizeRestoreInput(value: unknown): NormalizedRestoreInput {
  const input = exactRecord(value, RESTORE_INPUT_KEYS);
  const archiveRoot = exactAbsolutePath(input['archiveRoot']);
  const keyRoot = exactAbsolutePath(input['keyRoot']);
  const quarantineRoot = exactAbsolutePath(input['quarantineRoot']);
  const sourceVolumeReceiptSha256 = exactSha256(input['sourceVolumeReceiptSha256']);
  const stopEvidenceSha256 = exactSha256(input['stopEvidenceSha256']);
  const quarantineLabel = exactUuidV7(input['quarantineLabel']);
  const quarantineParentDevice = exactDecimalIdentity(input['quarantineParentDevice']);
  const quarantineParentInode = exactDecimalIdentity(input['quarantineParentInode']);
  const quarantineParentUid = exactOwner(input['quarantineParentUid']);
  const quarantineParentGid = exactOwner(input['quarantineParentGid']);
  const archiveUid = exactOwner(input['archiveUid']);
  const archiveGid = exactOwner(input['archiveGid']);
  const quarantineUid = exactOwner(input['quarantineUid']);
  const quarantineGid = exactOwner(input['quarantineGid']);
  const rootBinding = normalizeLocalPilotPurgeRootBinding(input['rootBinding']);
  if (
    basename(quarantineRoot) !== LOCAL_PILOT_OFFLINE_QUARANTINE_ROOT_BASENAME ||
    sourceVolumeReceiptSha256 === stopEvidenceSha256 ||
    rootBinding.sourceVolumeReceiptSha256 !== sourceVolumeReceiptSha256 ||
    rootBinding.stopEvidenceSha256 !== stopEvidenceSha256 ||
    rootBinding.roots.archive.path !== archiveRoot ||
    rootBinding.roots.archiveKey.path !== keyRoot ||
    rootBinding.roots.quarantine.path !== quarantineRoot ||
    rootBinding.roots.quarantine.parentPath !== dirname(quarantineRoot) ||
    rootBinding.roots.quarantine.parentDevice !== quarantineParentDevice ||
    rootBinding.roots.quarantine.parentInode !== quarantineParentInode ||
    rootBinding.artifactUid !== archiveUid ||
    rootBinding.artifactGid !== archiveGid ||
    rootBinding.artifactUid !== quarantineUid ||
    rootBinding.artifactGid !== quarantineGid
  ) {
    return restoreFail();
  }
  assertPairwiseIndependentRoots([archiveRoot, keyRoot, quarantineRoot]);
  return Object.freeze({
    archiveRoot,
    keyRoot,
    sourceVolumeReceiptSha256,
    stopEvidenceSha256,
    archiveUid,
    archiveGid,
    quarantineRoot,
    quarantineLabel,
    quarantineParentDevice,
    quarantineParentInode,
    quarantineParentUid,
    quarantineParentGid,
    quarantineUid,
    quarantineGid,
    rootBinding,
  });
}

function normalizeCompleteInput(value: unknown): NormalizedCompleteInput {
  const record = exactRecord(value, COMPLETE_INPUT_KEYS);
  const restore = normalizeRestoreInput(
    Object.fromEntries(RESTORE_INPUT_KEYS.map((key) => [key, record[key]])),
  );
  const restoreReceipt = normalizeRestoreReceipt(record['restoreReceipt']);
  const authority = normalizeAuthority(record['authority']);
  const watermarkRoot = exactAbsolutePath(record['watermarkRoot']);
  const watermarkUid = exactOwner(record['watermarkUid']);
  const watermarkGid = exactOwner(record['watermarkGid']);
  const maintenanceProvider = exactMaintenanceProvider(record['maintenanceProvider']);
  const maintenanceCoordinates = normalizeMaintenanceCoordinates(record['maintenanceCoordinates']);
  const expectedCatalogSha256 = exactSha256(record['expectedCatalogSha256']);
  const expectedAclSha256 = exactSha256(record['expectedAclSha256']);
  const socketDirectory = exactAbsolutePath(record['socketDirectory']);
  const recoveryPort = exactRecoveryPort(record['recoveryPort']);
  if (
    basename(watermarkRoot) !== LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME ||
    basename(socketDirectory) !== 'postgresql' ||
    expectedCatalogSha256 === expectedAclSha256 ||
    restore.rootBinding.roots.watermark.path !== watermarkRoot ||
    restore.rootBinding.artifactUid !== watermarkUid ||
    restore.rootBinding.artifactGid !== watermarkGid ||
    restore.rootBinding.plaintextArchiveSha256 !== restoreReceipt.archivePlaintextSha256
  ) {
    return restoreFail();
  }
  assertPairwiseIndependentRoots([
    restore.archiveRoot,
    restore.keyRoot,
    restore.quarantineRoot,
    watermarkRoot,
    socketDirectory,
  ]);
  exactRestoreReceipt(restoreReceipt, expectedRestoreReceiptShape(restore, restoreReceipt));
  const watermarkKey = copyWatermarkKey(record['watermarkKey']);
  let retained = false;
  try {
    const normalized = Object.freeze({
      ...restore,
      restoreReceipt,
      authority,
      watermarkRoot,
      watermarkKey,
      watermarkUid,
      watermarkGid,
      maintenanceProvider,
      maintenanceCoordinates,
      expectedCatalogSha256,
      expectedAclSha256,
      socketDirectory,
      recoveryPort,
    });
    retained = true;
    return normalized;
  } finally {
    if (!retained) watermarkKey.fill(0);
  }
}

function normalizeRestoreReceipt(value: unknown): LocalPilotQuarantineRestoreReceipt {
  const input = exactRecord(value, RESTORE_RECEIPT_KEYS);
  const migrations = parseMigrations(input['migrations']);
  const restoredEntryCount = exactInteger(input['restoredEntryCount'], 1, MAX_ENTRY_COUNT);
  const restoredFileByteCount = exactInteger(
    input['restoredFileByteCount'],
    1,
    MAX_RESTORED_FILE_BYTES,
  );
  if (
    input['contract'] !== LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_CONTRACT ||
    input['version'] !== VERSION ||
    input['status'] !== 'restored_unattested' ||
    input['profile'] !== PROFILE.profile
  ) {
    return restoreFail();
  }
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_CONTRACT,
    version: VERSION,
    status: 'restored_unattested',
    profile: PROFILE.profile,
    quarantineLabel: exactUuidV7(input['quarantineLabel']),
    quarantineParentDevice: exactDecimalIdentity(input['quarantineParentDevice']),
    quarantineParentInode: exactDecimalIdentity(input['quarantineParentInode']),
    quarantineDevice: exactDecimalIdentity(input['quarantineDevice']),
    quarantineInode: exactDecimalIdentity(input['quarantineInode']),
    sourceVolumeReceiptSha256: exactSha256(input['sourceVolumeReceiptSha256']),
    stopEvidenceSha256: exactSha256(input['stopEvidenceSha256']),
    archiveManifestSha256: exactSha256(input['archiveManifestSha256']),
    archiveSha256: exactSha256(input['archiveSha256']),
    archivePlaintextSha256: exactSha256(input['archivePlaintextSha256']),
    rootBindingSha256: exactSha256(input['rootBindingSha256']),
    migrations,
    restoredEntryCount,
    restoredFileByteCount,
  });
}

function normalizeAuthority(value: unknown): LocalPilotQuarantineAuthority {
  const input = exactRecord(value, AUTHORITY_KEYS);
  const migrations = parseMigrations(input['migrations']);
  const deletionReceipt = normalizeDeletionReceipt(input['deletionReceipt']);
  const purgeReceipt = normalizePurgeReceipt(input['purgeReceipt']);
  if (
    purgeReceipt.householdId !== deletionReceipt.householdId ||
    purgeReceipt.deletionRequestId !== deletionReceipt.deletionRequestId ||
    purgeReceipt.requestedByMemberId !== deletionReceipt.requestedByMemberId ||
    purgeReceipt.stopUseEpoch !== deletionReceipt.stopUseEpoch ||
    purgeReceipt.stoppedAt !== deletionReceipt.stoppedAt
  ) {
    return restoreFail();
  }
  return Object.freeze({ migrations, deletionReceipt, purgeReceipt });
}

function normalizeDeletionReceipt(value: unknown): LocalPilotDeletionWatermarkReceipt {
  const input = exactRecord(value, DELETION_RECEIPT_KEYS);
  const deletionRequestId = exactUuidV7(input['deletionRequestId']);
  const stoppedAt = exactInstant(input['stoppedAt']);
  if (
    input['householdId'] !== PROFILE.principals.householdId ||
    input['requestedByMemberId'] !== PROFILE.principals.husbandMemberId ||
    input['stopUseEpoch'] !== 1 ||
    deletionRequestId === PROFILE.principals.householdId ||
    deletionRequestId === PROFILE.principals.husbandMemberId
  ) {
    return restoreFail();
  }
  return Object.freeze({
    deletionRequestId,
    householdId: PROFILE.principals.householdId,
    requestedByMemberId: PROFILE.principals.husbandMemberId,
    stopUseEpoch: 1,
    stoppedAt,
  });
}

function normalizePurgeReceipt(value: unknown): LocalPilotPurgeWatermarkReceipt {
  const input = exactRecord(value, PURGE_RECEIPT_KEYS);
  const purgeRequestId = exactUuidV7(input['purgeRequestId']);
  const deletionRequestId = exactUuidV7(input['deletionRequestId']);
  const stoppedAt = exactInstant(input['stoppedAt']);
  const purgedAt = exactInstant(input['purgedAt']);
  if (
    input['householdId'] !== PROFILE.principals.householdId ||
    input['requestedByMemberId'] !== PROFILE.principals.husbandMemberId ||
    input['stopUseEpoch'] !== 1 ||
    input['purgeEpoch'] !== 1 ||
    input['watermarkSequence'] !== 2 ||
    input['status'] !== 'active_payload_purged' ||
    new Set([purgeRequestId, deletionRequestId, input['householdId'], input['requestedByMemberId']])
      .size !== 4 ||
    Date.parse(purgedAt) < Date.parse(stoppedAt) ||
    Date.parse(purgedAt) > Date.now()
  ) {
    return restoreFail();
  }
  return Object.freeze({
    purgeRequestId,
    householdId: PROFILE.principals.householdId,
    deletionRequestId,
    requestedByMemberId: PROFILE.principals.husbandMemberId,
    stopUseEpoch: 1,
    purgeEpoch: 1,
    watermarkSequence: 2,
    status: 'active_payload_purged',
    stoppedAt,
    purgedAt,
  });
}

function normalizeMaintenanceCoordinates(value: unknown): LocalPilotMaintenanceCoordinates {
  const input = exactRecord(value, COORDINATE_KEYS);
  if (
    input['issuerRole'] !== PROFILE.coordinates.issuerRole ||
    input['maintenanceRole'] !== PROFILE.coordinates.maintenanceRole ||
    input['runtimeRole'] !== PROFILE.coordinates.runtimeRole ||
    input['schemaName'] !== PROFILE.coordinates.schemaName
  ) {
    return restoreFail();
  }
  return Object.freeze({
    issuerRole: PROFILE.coordinates.issuerRole,
    maintenanceRole: PROFILE.coordinates.maintenanceRole,
    runtimeRole: PROFILE.coordinates.runtimeRole,
    schemaName: PROFILE.coordinates.schemaName,
  });
}

function exactMaintenanceProvider(value: unknown): MigrationConnectionProvider {
  if (!isObject(value) || typeof value['connect'] !== 'function') {
    return restoreFail();
  }
  return value as unknown as MigrationConnectionProvider;
}

function exactRecoveryPort(value: unknown): LocalPilotQuarantineRecoveryPort {
  if (!isObject(value)) return restoreFail();
  const required = ['startNoListener', 'attestPreStop', 'attestPurged', 'stopAndAttest'] as const;
  if (
    Object.keys(value).toSorted().join('\0') !== [...required].toSorted().join('\0') ||
    required.some((key) => typeof value[key] !== 'function')
  ) {
    return restoreFail();
  }
  return value as unknown as LocalPilotQuarantineRecoveryPort;
}

function parsePlaintextArchive(bytes: Buffer, input: NormalizedRestoreInput): ParsedArchive {
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_ARCHIVE_BYTES) return restoreFail();
  let source: string;
  let parsed: unknown;
  try {
    source = UTF8.decode(bytes);
    parsed = JSON.parse(source) as unknown;
  } catch {
    return restoreFail();
  }
  const top = exactOrderedRecord(parsed, ARCHIVE_KEYS);
  if (JSON.stringify(top) !== source) return restoreFail();
  parseMigrations(top['migrations']);
  if (
    top['contract'] !== LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT ||
    top['version'] !== VERSION ||
    top['profile'] !== PROFILE.profile ||
    top['source_volume_receipt_sha256'] !== input.sourceVolumeReceiptSha256 ||
    top['stop_evidence_sha256'] !== input.stopEvidenceSha256 ||
    top['pg_major'] !== POSTGRES_MAJOR ||
    !Array.isArray(top['entries']) ||
    top['entries'].length < 6 ||
    top['entries'].length > MAX_ENTRY_COUNT
  ) {
    return restoreFail();
  }

  const rawEntries = top['entries'] as unknown[];
  const decodedFiles = new Map<string, DecodedFileEntry>();
  const entries: LocalPilotColdBackupPlaintextEntry[] = [];
  const knownEntries = new Map<string, LocalPilotColdBackupPlaintextEntry>();
  let restoredFileByteCount = 0;
  try {
    for (let index = 0; index < rawEntries.length; index += 1) {
      const candidate: unknown = rawEntries[index];
      const entry = parseArchiveEntry(candidate, input, index);
      if (knownEntries.has(entry.path)) return restoreFail();
      if (index === 0) {
        if (entry.path !== '.' || entry.type !== 'directory') return restoreFail();
      } else {
        const previous = entries[index - 1];
        if (previous === undefined || previous.path >= entry.path) return restoreFail();
      }
      assertParentEntry(knownEntries, entry);
      entries.push(entry);
      knownEntries.set(entry.path, entry);
      if (entry.type === 'file') {
        const data = decodeCanonicalBase64url(entry.data_base64url);
        if (data.byteLength !== entry.size || sha256(data) !== entry.sha256) {
          data.fill(0);
          return restoreFail();
        }
        restoredFileByteCount += data.byteLength;
        if (restoredFileByteCount > MAX_RESTORED_FILE_BYTES) {
          data.fill(0);
          return restoreFail();
        }
        decodedFiles.set(entry.path, Object.freeze({ entry, bytes: data }));
      }
    }
    assertRequiredPostgresEntries(entries, decodedFiles);
    const archive: LocalPilotColdBackupPlaintextArchive = Object.freeze({
      contract: LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT,
      version: VERSION,
      profile: PROFILE.profile,
      source_volume_receipt_sha256: input.sourceVolumeReceiptSha256,
      stop_evidence_sha256: input.stopEvidenceSha256,
      migrations: LOCAL_PILOT_MIGRATIONS,
      pg_major: POSTGRES_MAJOR,
      entries: Object.freeze(entries),
    });
    return Object.freeze({
      archive,
      decodedFiles,
      plaintextSha256: sha256(bytes),
      restoredFileByteCount,
    });
  } catch (error) {
    for (const decoded of decodedFiles.values()) decoded.bytes.fill(0);
    throw error;
  }
}

function assertParsedArchiveBinding(input: NormalizedRestoreInput, parsed: ParsedArchive): void {
  if (
    input.rootBinding.plaintextArchiveSha256 !== parsed.plaintextSha256 ||
    input.rootBinding.sourceVolumeReceiptSha256 !== parsed.archive.source_volume_receipt_sha256 ||
    input.rootBinding.stopEvidenceSha256 !== parsed.archive.stop_evidence_sha256 ||
    !equalCanonical(input.rootBinding.migrations, parsed.archive.migrations)
  ) {
    return restoreFail();
  }
}

function parseArchiveEntry(
  value: unknown,
  input: NormalizedRestoreInput,
  index: number,
): LocalPilotColdBackupPlaintextEntry {
  if (!isObject(value) || (value['type'] !== 'directory' && value['type'] !== 'file')) {
    return restoreFail();
  }
  const path = exactArchivePath(value['path'], index === 0);
  const uid = exactOwner(value['uid']);
  const gid = exactOwner(value['gid']);
  if (uid !== input.quarantineUid || gid !== input.quarantineGid) return restoreFail();
  if (value['type'] === 'directory') {
    const record = exactOrderedRecord(value, DIRECTORY_ENTRY_KEYS);
    if (record['mode'] !== Number(DIRECTORY_MODE)) return restoreFail();
    assertArchivePathInventory(path, 'directory');
    return Object.freeze({ path, type: 'directory', mode: 448, uid, gid });
  }
  const record = exactOrderedRecord(value, FILE_ENTRY_KEYS);
  if (
    record['mode'] !== Number(WRITABLE_FILE_MODE) &&
    record['mode'] !== Number(READ_ONLY_FILE_MODE)
  ) {
    return restoreFail();
  }
  const mode = record['mode'] === Number(WRITABLE_FILE_MODE) ? 384 : 256;
  const size = exactInteger(record['size'], 0, MAX_FILE_BYTES);
  assertArchivePathInventory(path, 'file');
  return Object.freeze({
    path,
    type: 'file',
    mode,
    uid,
    gid,
    size,
    sha256: exactSha256(record['sha256']),
    data_base64url: exactBase64url(record['data_base64url']),
  });
}

function assertParentEntry(
  priorEntries: ReadonlyMap<string, LocalPilotColdBackupPlaintextEntry>,
  entry: LocalPilotColdBackupPlaintextEntry,
): void {
  if (entry.path === '.') return;
  const parentPath = posix.dirname(entry.path);
  if (parentPath === '.') return;
  const parent = priorEntries.get(parentPath);
  if (parent?.type !== 'directory') return restoreFail();
}

function assertRequiredPostgresEntries(
  entries: readonly LocalPilotColdBackupPlaintextEntry[],
  files: ReadonlyMap<string, DecodedFileEntry>,
): void {
  for (const directory of ['base', 'global', 'pg_wal']) {
    if (!entries.some((entry) => entry.path === directory && entry.type === 'directory')) {
      return restoreFail();
    }
  }
  const version = files.get('PG_VERSION');
  const autoConfig = files.get('postgresql.auto.conf');
  const hba = files.get('pg_hba.conf');
  const config = files.get('postgresql.conf');
  const completion = files.get(LOCAL_PILOT_PGDATA_COMPLETION_BASENAME);
  if (
    version === undefined ||
    version.entry.mode !== Number(WRITABLE_FILE_MODE) ||
    (version.bytes.toString('utf8') !== '17' && version.bytes.toString('utf8') !== '17\n') ||
    autoConfig === undefined ||
    autoConfig.entry.mode !== Number(WRITABLE_FILE_MODE) ||
    autoConfig.bytes.byteLength !== 0 ||
    hba === undefined ||
    hba.entry.mode !== Number(WRITABLE_FILE_MODE) ||
    hba.bytes.byteLength !== LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES ||
    sha256(hba.bytes) !== LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256 ||
    config === undefined ||
    config.entry.mode !== Number(WRITABLE_FILE_MODE) ||
    config.bytes.byteLength !== LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES ||
    sha256(config.bytes) !== LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256 ||
    completion === undefined ||
    completion.entry.mode !== Number(READ_ONLY_FILE_MODE) ||
    completion.bytes.byteLength < 1 ||
    completion.bytes.byteLength > MAX_MARKER_BYTES
  ) {
    return restoreFail();
  }
}

function assertArchivePathInventory(path: string, type: 'directory' | 'file'): void {
  if (path === '.') return;
  const segments = path.split('/');
  const top = segments[0];
  if (
    top === undefined ||
    segments.some(
      (segment) =>
        FORBIDDEN_ENTRY_NAMES.has(segment) ||
        FORBIDDEN_NAME_FRAGMENTS.some((fragment) => segment.includes(fragment)),
    )
  ) {
    return restoreFail();
  }
  if (segments.length === 1) {
    if (
      (type === 'directory' && !ALLOWED_TOP_LEVEL_DIRECTORIES.has(top)) ||
      (type === 'file' && !ALLOWED_TOP_LEVEL_FILES.has(top))
    ) {
      return restoreFail();
    }
    return;
  }
  if (!ALLOWED_TOP_LEVEL_DIRECTORIES.has(top)) return restoreFail();
}

function parseMigrations(value: unknown): LocalPilotColdArchiveMigrations {
  if (!Array.isArray(value) || value.length !== 18 || LOCAL_PILOT_MIGRATIONS.length !== 18) {
    return restoreFail();
  }
  const result = value.map((candidate, index) => {
    const record = exactOrderedRecord(candidate, MIGRATION_KEYS);
    const expected = LOCAL_PILOT_MIGRATIONS[index];
    const name = exactString(record['name']);
    const digest = exactSha256(record['sha256']);
    if (expected === undefined || name !== expected.name || digest !== expected.sha256) {
      return restoreFail();
    }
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
    return restoreFail();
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

function exactArchivePath(value: unknown, root: boolean): string {
  const path = exactString(value);
  if (root) {
    if (path !== '.') return restoreFail();
    return path;
  }
  const bytes = Buffer.byteLength(path, 'utf8');
  const segments = path.split('/');
  if (
    path === '.' ||
    path === '' ||
    posix.isAbsolute(path) ||
    posix.normalize(path) !== path ||
    path.includes('\\') ||
    bytes < 1 ||
    bytes > MAX_PATH_BYTES ||
    segments.length > MAX_PATH_DEPTH ||
    segments.some(
      (segment) =>
        segment === '.' || segment === '..' || !matchesEntire(PATH_SEGMENT_PATTERN, segment),
    ) ||
    path === LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME ||
    path === LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME ||
    path.startsWith(`${LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME}/`) ||
    path.startsWith(`${LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME}/`)
  ) {
    return restoreFail();
  }
  return path;
}

async function createExactQuarantineRoot(input: NormalizedRestoreInput): Promise<ExactDirectory> {
  let parent: ExactDirectory | undefined;
  try {
    parent = await openExactDirectory(
      dirname(input.quarantineRoot),
      input.quarantineParentUid,
      input.quarantineParentGid,
    );
    if (
      parent.identity.dev.toString(10) !== input.quarantineParentDevice ||
      parent.identity.ino.toString(10) !== input.quarantineParentInode
    ) {
      return restoreFail();
    }
    await assertPathAbsent(input.quarantineRoot);
    await mkdir(input.quarantineRoot, { mode: Number(DIRECTORY_MODE) });
    const root = await openMutableDirectory(
      input.quarantineRoot,
      input.quarantineUid,
      input.quarantineGid,
    );
    await root.handle.sync();
    await parent.handle.sync();
    await assertSameDirectory(parent);
    await assertSameDirectory(root);
    return root;
  } finally {
    await parent?.handle.close().catch(() => undefined);
  }
}

async function assertExactQuarantineParent(input: NormalizedRestoreInput): Promise<void> {
  const parent = await openExactDirectory(
    dirname(input.quarantineRoot),
    input.quarantineParentUid,
    input.quarantineParentGid,
  );
  try {
    if (
      parent.identity.dev.toString(10) !== input.quarantineParentDevice ||
      parent.identity.ino.toString(10) !== input.quarantineParentInode
    ) {
      return restoreFail();
    }
    await assertSameDirectory(parent);
  } finally {
    await parent.handle.close().catch(() => undefined);
  }
}

async function restoreArchiveEntries(
  root: ExactDirectory,
  parsed: ParsedArchive,
  input: NormalizedRestoreInput,
): Promise<void> {
  for (const entry of parsed.archive.entries.slice(1)) {
    const destination = joinArchivePath(root.path, entry.path);
    if (entry.type === 'directory') {
      await mkdir(destination, { mode: Number(DIRECTORY_MODE) });
      const directory = await openMutableDirectory(
        destination,
        input.quarantineUid,
        input.quarantineGid,
      );
      try {
        await directory.handle.sync();
        await assertSameDirectory(directory);
      } finally {
        await directory.handle.close().catch(() => undefined);
      }
      continue;
    }
    const decoded = parsed.decodedFiles.get(entry.path);
    if (decoded === undefined || decoded.entry !== entry) return restoreFail();
    await writeExclusivePrivateFile(
      destination,
      decoded.bytes,
      BigInt(entry.mode),
      input.quarantineUid,
      input.quarantineGid,
    );
  }
  await syncArchiveDirectories(root.path, parsed.archive.entries);
  await root.handle.sync();
  await assertSameDirectory(root);
}

async function attestRestoredArchiveTree(
  root: ExactDirectory,
  parsed: ParsedArchive,
  input: NormalizedRestoreInput,
  includeIdentity: boolean,
): Promise<void> {
  await assertSameDirectory(root);
  const observed = await walkPlainTree(root.path);
  const expectedPaths = new Set(parsed.archive.entries.slice(1).map((entry) => entry.path));
  if (includeIdentity) expectedPaths.add(LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME);
  if (
    observed.size !== expectedPaths.size ||
    [...observed.keys()].some((path) => !expectedPaths.has(path))
  ) {
    return restoreFail();
  }
  for (const entry of parsed.archive.entries.slice(1)) {
    const stats = observed.get(entry.path);
    if (stats === undefined) return restoreFail();
    if (entry.type === 'directory') {
      assertDirectoryMetadata(stats, input.quarantineUid, input.quarantineGid);
      continue;
    }
    assertFileMetadata(
      stats,
      input.quarantineUid,
      input.quarantineGid,
      BigInt(entry.size),
      BigInt(entry.mode),
    );
    const expected = parsed.decodedFiles.get(entry.path);
    if (expected === undefined) return restoreFail();
    const file = await readExactFile(
      joinArchivePath(root.path, entry.path),
      input.quarantineUid,
      input.quarantineGid,
      entry.size,
      BigInt(entry.mode),
    );
    try {
      if (!equalBuffers(file.bytes, expected.bytes) || sha256(file.bytes) !== entry.sha256) {
        return restoreFail();
      }
    } finally {
      file.bytes.fill(0);
    }
  }
  if (includeIdentity) {
    const identity = observed.get(LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME);
    if (identity === undefined) return restoreFail();
    assertFileMetadata(
      identity,
      input.quarantineUid,
      input.quarantineGid,
      identity.size,
      READ_ONLY_FILE_MODE,
    );
    if (identity.size < 1n || identity.size > BigInt(MAX_MARKER_BYTES)) return restoreFail();
  }
  await assertSameDirectory(root);
}

async function walkPlainTree(root: string): Promise<Map<string, BigIntStats>> {
  const observed = new Map<string, BigIntStats>();
  const pending = ['.'];
  while (pending.length > 0) {
    const relativeDirectory = pending.pop();
    if (relativeDirectory === undefined) return restoreFail();
    const absoluteDirectory =
      relativeDirectory === '.' ? root : joinArchivePath(root, relativeDirectory);
    const entries = await readdir(absoluteDirectory, { withFileTypes: true });
    for (const entry of entries) {
      if (!isPlainEntry(entry)) return restoreFail();
      const relativePath =
        relativeDirectory === '.' ? entry.name : `${relativeDirectory}/${entry.name}`;
      const isRootMarker =
        relativeDirectory === '.' &&
        (entry.name === LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME ||
          entry.name === LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME);
      if (!isRootMarker) exactArchivePath(relativePath, false);
      if (observed.has(relativePath)) return restoreFail();
      const absolutePath = isRootMarker
        ? join(root, entry.name)
        : joinArchivePath(root, relativePath);
      const stats = await lstat(absolutePath, { bigint: true });
      if ((await realpath(absolutePath)) !== absolutePath) return restoreFail();
      if (entry.isDirectory()) {
        if (!stats.isDirectory() || stats.isSymbolicLink()) return restoreFail();
        pending.push(relativePath);
      } else if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) {
        return restoreFail();
      }
      observed.set(relativePath, stats);
      if (observed.size > MAX_ENTRY_COUNT + 2) return restoreFail();
    }
  }
  return observed;
}

async function syncArchiveDirectories(
  root: string,
  entries: readonly LocalPilotColdBackupPlaintextEntry[],
): Promise<void> {
  const directories = entries
    .filter(
      (entry): entry is LocalPilotColdBackupPlaintextDirectoryEntry => entry.type === 'directory',
    )
    .map((entry) => entry.path)
    .toSorted((left, right) => right.split('/').length - left.split('/').length);
  for (const relativePath of directories) {
    const path = relativePath === '.' ? root : joinArchivePath(root, relativePath);
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      await handle.sync();
    } finally {
      await handle.close().catch(() => undefined);
    }
  }
}

async function writeExclusivePrivateFile(
  path: string,
  bytes: Buffer,
  mode: bigint,
  uid: number,
  gid: number,
): Promise<BigIntStats> {
  let handle: FileHandle | undefined;
  let created: BigIntStats | undefined;
  try {
    handle = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      Number(WRITABLE_FILE_MODE),
    );
    created = await handle.stat({ bigint: true });
    if (!created.isFile() || created.isSymbolicLink() || created.nlink !== 1n) return restoreFail();
    await handle.chown(uid, gid);
    await handle.chmod(Number(mode));
    await writeAll(handle, bytes);
    await handle.sync();
    const completed = await handle.stat({ bigint: true });
    assertFileMetadata(completed, uid, gid, BigInt(bytes.byteLength), mode);
    if (completed.dev !== created.dev || completed.ino !== created.ino) return restoreFail();
    await handle.close();
    handle = undefined;
    const linked = await lstat(path, { bigint: true });
    assertSameStableFile(completed, linked);
    if ((await realpath(path)) !== path) return restoreFail();
    return linked;
  } catch (error) {
    let cleanupFailure: unknown;
    if (handle !== undefined) {
      try {
        await handle.close();
      } catch (closeError) {
        cleanupFailure = closeError;
      } finally {
        handle = undefined;
      }
    }
    if (created !== undefined) {
      try {
        await unlinkUnpublishedExact(path, created);
      } catch (unlinkError) {
        cleanupFailure ??= unlinkError;
      }
    }
    throw cleanupFailure ?? error;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function openMutableDirectory(
  path: string,
  uid: number,
  gid: number,
): Promise<ExactDirectory> {
  if (!supportsSafeFilesystem() || !isAbsolute(path) || normalize(path) !== path) {
    return restoreFail();
  }
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    await handle.chown(uid, gid);
    await handle.chmod(Number(DIRECTORY_MODE));
    const identity = await handle.stat({ bigint: true });
    assertDirectoryMetadata(identity, uid, gid);
    const linked = await lstat(path, { bigint: true });
    assertSameDirectoryIdentity(identity, linked);
    if ((await realpath(path)) !== path) return restoreFail();
    return Object.freeze({ path, handle, identity });
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

async function openExactDirectory(
  path: string,
  uid: number,
  gid: number,
  expectedBasename?: string,
): Promise<ExactDirectory> {
  if (
    !supportsSafeFilesystem() ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    (expectedBasename !== undefined && basename(path) !== expectedBasename) ||
    (await realpath(path)) !== path
  ) {
    return restoreFail();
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
    return Object.freeze({ path, handle, identity: opened });
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

function archivePublicationIdentity(
  value: Readonly<{
    manifest: Readonly<Record<string, unknown>>;
    completion: Readonly<{
      manifest_sha256: string;
      archive_sha256: string;
    }>;
  }>,
): Readonly<{ manifestSha256: string; archiveSha256: string }> {
  const canonicalManifest = canonicalBytes(value.manifest, MAX_MARKER_BYTES);
  try {
    const manifestSha256 = sha256(canonicalManifest);
    const archiveSha256 = exactSha256(value.completion.archive_sha256);
    if (manifestSha256 !== value.completion.manifest_sha256) return restoreFail();
    return Object.freeze({ manifestSha256, archiveSha256 });
  } finally {
    canonicalManifest.fill(0);
  }
}

function createRestoreReceipt(
  input: NormalizedRestoreInput,
  parsed: ParsedArchive,
  publication: Readonly<{ manifestSha256: string; archiveSha256: string }>,
  rootIdentity: BigIntStats,
): LocalPilotQuarantineRestoreReceipt {
  assertDirectoryMetadata(rootIdentity, input.quarantineUid, input.quarantineGid);
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_CONTRACT,
    version: VERSION,
    status: 'restored_unattested',
    profile: PROFILE.profile,
    quarantineLabel: input.quarantineLabel,
    quarantineParentDevice: input.quarantineParentDevice,
    quarantineParentInode: input.quarantineParentInode,
    quarantineDevice: rootIdentity.dev.toString(10),
    quarantineInode: rootIdentity.ino.toString(10),
    sourceVolumeReceiptSha256: input.sourceVolumeReceiptSha256,
    stopEvidenceSha256: input.stopEvidenceSha256,
    archiveManifestSha256: publication.manifestSha256,
    archiveSha256: publication.archiveSha256,
    archivePlaintextSha256: parsed.plaintextSha256,
    rootBindingSha256: localPilotPurgeRootBindingSha256(input.rootBinding),
    migrations: parsed.archive.migrations,
    restoredEntryCount: parsed.archive.entries.length,
    restoredFileByteCount: parsed.restoredFileByteCount,
  });
}

function expectedRestoreReceiptShape(
  input: NormalizedRestoreInput,
  receipt: LocalPilotQuarantineRestoreReceipt,
): LocalPilotQuarantineRestoreReceipt {
  return Object.freeze({
    ...receipt,
    quarantineLabel: input.quarantineLabel,
    quarantineParentDevice: input.quarantineParentDevice,
    quarantineParentInode: input.quarantineParentInode,
    sourceVolumeReceiptSha256: input.sourceVolumeReceiptSha256,
    stopEvidenceSha256: input.stopEvidenceSha256,
    rootBindingSha256: localPilotPurgeRootBindingSha256(input.rootBinding),
    migrations: parseMigrations(receipt.migrations),
  });
}

function exactRestoreReceipt(
  actual: LocalPilotQuarantineRestoreReceipt,
  expected: LocalPilotQuarantineRestoreReceipt,
): void {
  if (!equalCanonical(actual, expected)) return restoreFail();
}

type IdentityMarker = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_CONTRACT;
  version: 1;
  status: 'restored_unattested';
  profile: typeof PROFILE.profile;
  quarantine_label: string;
  quarantine_parent_device: string;
  quarantine_parent_inode: string;
  quarantine_device: string;
  quarantine_inode: string;
  source_volume_receipt_sha256: string;
  stop_evidence_sha256: string;
  archive_manifest_sha256: string;
  archive_sha256: string;
  archive_plaintext_sha256: string;
  root_binding_sha256: string;
  migrations: LocalPilotColdArchiveMigrations;
  restored_entry_count: number;
  restored_file_byte_count: number;
}>;

function identityMarker(receipt: LocalPilotQuarantineRestoreReceipt): IdentityMarker {
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_CONTRACT,
    version: VERSION,
    status: 'restored_unattested',
    profile: PROFILE.profile,
    quarantine_label: receipt.quarantineLabel,
    quarantine_parent_device: receipt.quarantineParentDevice,
    quarantine_parent_inode: receipt.quarantineParentInode,
    quarantine_device: receipt.quarantineDevice,
    quarantine_inode: receipt.quarantineInode,
    source_volume_receipt_sha256: receipt.sourceVolumeReceiptSha256,
    stop_evidence_sha256: receipt.stopEvidenceSha256,
    archive_manifest_sha256: receipt.archiveManifestSha256,
    archive_sha256: receipt.archiveSha256,
    archive_plaintext_sha256: receipt.archivePlaintextSha256,
    root_binding_sha256: receipt.rootBindingSha256,
    migrations: receipt.migrations,
    restored_entry_count: receipt.restoredEntryCount,
    restored_file_byte_count: receipt.restoredFileByteCount,
  });
}

async function readAndMatchIdentityMarker(
  input: NormalizedRestoreInput,
  receipt: LocalPilotQuarantineRestoreReceipt,
  rootIdentity: BigIntStats,
): Promise<void> {
  assertRootIdentity(rootIdentity, receipt);
  const path = join(input.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME);
  const file = await readExactFile(
    path,
    input.quarantineUid,
    input.quarantineGid,
    undefined,
    READ_ONLY_FILE_MODE,
  );
  try {
    const parsed = parseCanonicalRecord(file.bytes, IDENTITY_MARKER_KEYS);
    if (!equalCanonical(parsed, identityMarker(receipt))) return restoreFail();
  } finally {
    file.bytes.fill(0);
  }
}

function purgeResultFromAuthority(authority: LocalPilotQuarantineAuthority): LocalPilotPurgeResult {
  const purge = authority.purgeReceipt;
  return Object.freeze({ ...purge });
}

function exactPurgeResult(actual: LocalPilotPurgeResult, expected: LocalPilotPurgeResult): void {
  if (!equalCanonical(actual, expected)) return restoreFail();
}

function createCompleteMarker(
  input: NormalizedCompleteInput,
  chain: Readonly<{
    deletion: Readonly<{ chain_hmac_sha256: string }>;
    purge: Readonly<{ chain_hmac_sha256: string }>;
  }>,
  finalAttestation: LocalPilotQuarantineFinalAttestation,
): LocalPilotQuarantineCompleteMarker {
  const receipt = input.restoreReceipt;
  const attestationBytes = canonicalBytes(finalAttestation, MAX_MARKER_BYTES);
  try {
    return Object.freeze({
      contract: LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_CONTRACT,
      version: VERSION,
      status: 'quarantine_complete',
      profile: PROFILE.profile,
      quarantine_label: receipt.quarantineLabel,
      quarantine_parent_device: receipt.quarantineParentDevice,
      quarantine_parent_inode: receipt.quarantineParentInode,
      quarantine_device: receipt.quarantineDevice,
      quarantine_inode: receipt.quarantineInode,
      source_volume_receipt_sha256: receipt.sourceVolumeReceiptSha256,
      stop_evidence_sha256: receipt.stopEvidenceSha256,
      archive_manifest_sha256: receipt.archiveManifestSha256,
      archive_sha256: receipt.archiveSha256,
      archive_plaintext_sha256: receipt.archivePlaintextSha256,
      root_binding_sha256: receipt.rootBindingSha256,
      migrations: receipt.migrations,
      deletion_chain_hmac_sha256: exactSha256(chain.deletion.chain_hmac_sha256),
      purge_chain_hmac_sha256: exactSha256(chain.purge.chain_hmac_sha256),
      purge_receipt: purgeReceiptMarker(input.authority.purgeReceipt),
      catalog_sha256: input.expectedCatalogSha256,
      acl_sha256: input.expectedAclSha256,
      database_attestation_sha256: sha256(attestationBytes),
    });
  } finally {
    attestationBytes.fill(0);
  }
}

function purgeReceiptMarker(receipt: LocalPilotPurgeWatermarkReceipt) {
  return Object.freeze({
    purge_request_id: receipt.purgeRequestId,
    household_id: receipt.householdId,
    deletion_request_id: receipt.deletionRequestId,
    requested_by_member_id: receipt.requestedByMemberId,
    stop_use_epoch: receipt.stopUseEpoch,
    purge_epoch: receipt.purgeEpoch,
    watermark_sequence: receipt.watermarkSequence,
    status: receipt.status,
    stopped_at: receipt.stoppedAt,
    purged_at: receipt.purgedAt,
  });
}

async function readAndMatchCompleteMarker(
  input: NormalizedCompleteInput,
  expected: LocalPilotQuarantineCompleteMarker,
  rootIdentity: BigIntStats,
): Promise<void> {
  assertRootIdentity(rootIdentity, input.restoreReceipt);
  const file = await readExactFile(
    join(input.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME),
    input.quarantineUid,
    input.quarantineGid,
    undefined,
    READ_ONLY_FILE_MODE,
  );
  try {
    const parsed = parseCanonicalRecord(file.bytes, COMPLETE_MARKER_KEYS);
    if (!equalCanonical(parsed, expected)) return restoreFail();
  } finally {
    file.bytes.fill(0);
  }
}

function exactStartAttestation(
  value: unknown,
  socketDirectory: string,
): asserts value is LocalPilotQuarantineProcessStartAttestation {
  const input = exactRecord(value, START_ATTESTATION_KEYS);
  if (
    input['contract'] !== LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT ||
    input['status'] !== 'started_no_listener' ||
    input['networkNamespace'] !== 'none' ||
    input['listenAddresses'] !== '' ||
    input['tcpListenerCount'] !== 0 ||
    input['socketDirectory'] !== socketDirectory
  ) {
    return restoreFail();
  }
}

function exactStopAttestation(
  value: unknown,
  socketDirectory: string,
): asserts value is LocalPilotQuarantineProcessStopAttestation {
  const input = exactRecord(value, STOP_ATTESTATION_KEYS);
  if (
    input['contract'] !== LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT ||
    input['status'] !== 'stopped' ||
    input['networkNamespace'] !== 'none' ||
    input['listenAddresses'] !== '' ||
    input['tcpListenerCount'] !== 0 ||
    input['socketDirectory'] !== socketDirectory ||
    input['socketPresent'] !== false ||
    input['hbaPresent'] !== false ||
    input['temporarySecretPresent'] !== false ||
    input['recoveryProcessPresent'] !== false
  ) {
    return restoreFail();
  }
}

function exactPreStopAttestation(
  value: unknown,
  input: NormalizedCompleteInput,
): asserts value is LocalPilotQuarantinePreStopAttestation {
  exactRecord(value, PRESTOP_ATTESTATION_KEYS);
  const expected: LocalPilotQuarantinePreStopAttestation = Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_QUARANTINE_PRESTOP_ATTESTATION_CONTRACT,
    status: 'pre_stop_attested',
    profile: PROFILE.profile,
    schemaName: PROFILE.coordinates.schemaName,
    migrations: input.authority.migrations,
    catalogSha256: input.expectedCatalogSha256,
    aclSha256: input.expectedAclSha256,
    householdId: PROFILE.principals.householdId,
    householdStatus: 'active',
    stopUseEpoch: 0,
    husbandMemberId: PROFILE.principals.husbandMemberId,
    husbandStatus: 'active',
    husbandVersion: 1,
    wifeMemberId: PROFILE.principals.wifeMemberId,
    wifeStatus: 'active',
    wifeVersion: 1,
    deletionReceiptCount: 0,
    purgeReceiptCount: 0,
    proofRowCount: exactInteger(
      (value as LocalPilotQuarantinePreStopAttestation).proofRowCount,
      1,
      64,
    ),
    turnRowCount: exactInteger(
      (value as LocalPilotQuarantinePreStopAttestation).turnRowCount,
      1,
      64,
    ),
    unexpectedHouseholdCount: 0,
  });
  if (!equalCanonical(value, expected)) return restoreFail();
}

function exactFinalAttestation(
  value: unknown,
  input: NormalizedCompleteInput,
): asserts value is LocalPilotQuarantineFinalAttestation {
  exactRecord(value, FINAL_ATTESTATION_KEYS);
  const expected: LocalPilotQuarantineFinalAttestation = Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_QUARANTINE_FINAL_ATTESTATION_CONTRACT,
    status: 'purged_attested',
    profile: PROFILE.profile,
    schemaName: PROFILE.coordinates.schemaName,
    migrations: input.authority.migrations,
    catalogSha256: input.expectedCatalogSha256,
    aclSha256: input.expectedAclSha256,
    householdId: PROFILE.principals.householdId,
    householdStatus: 'deleted',
    stopUseEpoch: 1,
    husbandMemberId: PROFILE.principals.husbandMemberId,
    husbandStatus: 'revoked',
    husbandVersion: 2,
    wifeMemberId: PROFILE.principals.wifeMemberId,
    wifeStatus: 'revoked',
    wifeVersion: 2,
    deletionReceipt: input.authority.deletionReceipt,
    purgeReceipt: input.authority.purgeReceipt,
    proofRowCount: 0,
    turnRowCount: 0,
    unexpectedHouseholdCount: 0,
  });
  if (!equalCanonical(value, expected)) return restoreFail();
}

async function publishAtomicPrivateFile(
  directory: ExactDirectory,
  targetBasename: string,
  bytes: Buffer,
  uid: number,
  gid: number,
): Promise<PublishedFile> {
  if (
    targetBasename !== LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME &&
    targetBasename !== LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME
  ) {
    return restoreFail();
  }
  const target = join(directory.path, targetBasename);
  await assertPathAbsent(target);
  const temporaryBasename = `.${targetBasename}.${randomBytes(16).toString('hex')}.tmp`;
  const temporaryPath = join(directory.path, temporaryBasename);
  let temporary: PublishedFile | undefined;
  let targetIdentity: BigIntStats | undefined;
  let targetLinked = false;
  try {
    temporary = Object.freeze({
      path: temporaryPath,
      identity: await writeExclusivePrivateFile(
        temporaryPath,
        bytes,
        READ_ONLY_FILE_MODE,
        uid,
        gid,
      ),
    });
    await link(temporary.path, target);
    targetLinked = true;
    targetIdentity = await lstat(target, { bigint: true });
    assertSameCoreIdentity(temporary.identity, targetIdentity);
    if (targetIdentity.nlink !== 2n) return restoreFail();
    await unlink(temporary.path);
    await assertPathAbsent(temporary.path);
    temporary = undefined;
    const published = await lstat(target, { bigint: true });
    assertFileMetadata(published, uid, gid, BigInt(bytes.byteLength), READ_ONLY_FILE_MODE);
    assertSameCoreIdentity(targetIdentity, published);
    await directory.handle.sync();
    await assertSameDirectory(directory);
    const readBack = await readExactFile(target, uid, gid, bytes.byteLength, READ_ONLY_FILE_MODE);
    try {
      if (!equalBuffers(bytes, readBack.bytes)) return restoreFail();
    } finally {
      readBack.bytes.fill(0);
    }
    return Object.freeze({ path: target, identity: published });
  } catch (error) {
    let cleanupAttempted = false;
    if (temporary !== undefined) {
      cleanupAttempted = true;
      await unlinkIfExact(temporary.path, temporary.identity).catch(() => undefined);
    }
    if (targetLinked) {
      cleanupAttempted = true;
      const expectedTarget = targetIdentity ?? temporary?.identity;
      if (expectedTarget !== undefined) {
        await unlinkIfExact(target, expectedTarget).catch(() => undefined);
      }
    }
    if (cleanupAttempted) await directory.handle.sync().catch(() => undefined);
    throw error;
  }
}

async function unlinkUnpublishedExact(path: string, identity: BigIntStats): Promise<void> {
  let observed: BigIntStats;
  try {
    observed = await lstat(path, { bigint: true });
  } catch (error) {
    if (isMissingPathError(error)) {
      await syncParentDirectory(dirname(path));
      return;
    }
    throw error;
  }
  if (
    !observed.isFile() ||
    observed.isSymbolicLink() ||
    observed.dev !== identity.dev ||
    observed.ino !== identity.ino ||
    observed.nlink !== 1n
  ) {
    return restoreFail();
  }
  await unlink(path);
  await assertPathAbsent(path);
  await syncParentDirectory(dirname(path));
}

async function syncParentDirectory(path: string): Promise<void> {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isDirectory() || before.isSymbolicLink() || (await realpath(path)) !== path) {
      return restoreFail();
    }
    await handle.sync();
    const after = await handle.stat({ bigint: true });
    const linked = await lstat(path, { bigint: true });
    assertSameDirectoryIdentity(before, after);
    assertSameDirectoryIdentity(before, linked);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function unlinkIfExact(path: string, identity: BigIntStats): Promise<void> {
  const observed = await lstat(path, { bigint: true });
  assertSameCoreIdentity(identity, observed);
  await unlink(path);
  await assertPathAbsent(path);
}

async function readExactFile(
  path: string,
  uid: number,
  gid: number,
  exactSize: number | undefined,
  mode: bigint,
): Promise<Readonly<{ bytes: Buffer; identity: BigIntStats }>> {
  let handle: FileHandle | undefined;
  let bytes: Buffer | undefined;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await handle.stat({ bigint: true });
    const size = exactSize === undefined ? before.size : BigInt(exactSize);
    if (before.size !== size || before.size < 0n || before.size > BigInt(MAX_FILE_BYTES)) {
      return restoreFail();
    }
    assertFileMetadata(before, uid, gid, size, mode);
    bytes = Buffer.alloc(Number(size));
    const read = await handle.read(bytes, 0, bytes.byteLength, 0);
    if (read.bytesRead !== bytes.byteLength) return restoreFail();
    const after = await handle.stat({ bigint: true });
    assertSameStableFile(before, after);
    const linked = await lstat(path, { bigint: true });
    assertSameStableFile(after, linked);
    if ((await realpath(path)) !== path) return restoreFail();
    const result = Object.freeze({ bytes, identity: after });
    bytes = undefined;
    return result;
  } finally {
    bytes?.fill(0);
    await handle?.close().catch(() => undefined);
  }
}

function parseCanonicalRecord<const Keys extends readonly string[]>(
  bytes: Buffer,
  keys: Keys,
): Record<Keys[number], unknown> {
  let source: string;
  let parsed: unknown;
  try {
    source = UTF8.decode(bytes);
    parsed = JSON.parse(source) as unknown;
  } catch {
    return restoreFail();
  }
  const record = exactOrderedRecord(parsed, keys);
  if (JSON.stringify(record) !== source) return restoreFail();
  return record;
}

function canonicalBytes(value: object, maximumBytes: number): Buffer {
  const bytes = Buffer.from(JSON.stringify(value), 'utf8');
  if (bytes.byteLength < 1 || bytes.byteLength > maximumBytes) {
    bytes.fill(0);
    return restoreFail();
  }
  return bytes;
}

function clearParsedArchive(value: ParsedArchive | undefined): void {
  if (value === undefined) return;
  for (const decoded of value.decodedFiles.values()) decoded.bytes.fill(0);
}

function decodeCanonicalBase64url(value: string): Buffer {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value) {
    bytes.fill(0);
    return restoreFail();
  }
  return bytes;
}

function exactBase64url(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0')) return restoreFail();
  const source = value;
  if (!matchesEntire(BASE64URL_PATTERN, source) || source.includes('=')) return restoreFail();
  return source;
}

function copyWatermarkKey(value: unknown): Buffer {
  if (!Buffer.isBuffer(value) || value.byteLength !== 32) return restoreFail();
  return Buffer.from(value);
}

function exactAbsolutePath(value: unknown): string {
  const path = exactString(value);
  if (
    !supportsSafeFilesystem() ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    path === '/' ||
    path.includes('\0')
  ) {
    return restoreFail();
  }
  return path;
}

function assertPairwiseIndependentRoots(paths: readonly string[]): void {
  if (new Set(paths).size !== paths.length) return restoreFail();
  for (const [index, path] of paths.entries()) {
    for (const other of paths.slice(index + 1)) {
      if (isPathInside(path, other) || isPathInside(other, path)) return restoreFail();
    }
  }
}

function isPathInside(parent: string, child: string): boolean {
  const pathFromParent = relative(parent, child);
  return (
    pathFromParent.length > 0 &&
    pathFromParent !== '..' &&
    !pathFromParent.startsWith('../') &&
    !isAbsolute(pathFromParent)
  );
}

function joinArchivePath(root: string, archivePath: string): string {
  exactArchivePath(archivePath, false);
  const path = join(root, ...archivePath.split('/'));
  if (!isPathInside(root, path)) return restoreFail();
  return path;
}

function exactOwner(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 2_147_483_647
  ) {
    return restoreFail();
  }
  return value;
}

function exactInteger(value: unknown, minimum: number, maximum: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    return restoreFail();
  }
  return value;
}

function exactUuidV7(value: unknown): string {
  const source = exactString(value);
  if (!matchesEntire(UUID_V7_PATTERN, source)) return restoreFail();
  return source;
}

function exactSha256(value: unknown): string {
  const source = exactString(value);
  if (!matchesEntire(SHA256_PATTERN, source)) return restoreFail();
  return source;
}

function exactDecimalIdentity(value: unknown): string {
  const source = exactString(value);
  if (!matchesEntire(DECIMAL_IDENTITY_PATTERN, source)) return restoreFail();
  return source;
}

function exactInstant(value: unknown): string {
  if (typeof value !== 'string') return restoreFail();
  const timestamp = Date.parse(value);
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString() !== value ||
    value.length !== 24
  ) {
    return restoreFail();
  }
  return value;
}

function exactString(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.includes('\0')) return restoreFail();
  return value;
}

function exactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (!isExactRecord(value, keys)) return restoreFail();
  return value;
}

function exactOrderedRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (!isObject(value) || !hasSafePrototype(value)) return restoreFail();
  const actual = Object.keys(value);
  if (actual.length !== keys.length || actual.some((key, index) => key !== keys[index])) {
    return restoreFail();
  }
  return value;
}

function isExactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): value is Record<Keys[number], unknown> {
  if (!isObject(value) || !hasSafePrototype(value)) return false;
  const actual = Object.keys(value).toSorted();
  const expected = [...keys].toSorted();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasSafePrototype(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function equalCanonical(left: unknown, right: unknown): boolean {
  const leftBytes = Buffer.from(JSON.stringify(left), 'utf8');
  const rightBytes = Buffer.from(JSON.stringify(right), 'utf8');
  try {
    return equalBuffers(leftBytes, rightBytes);
  } finally {
    leftBytes.fill(0);
    rightBytes.fill(0);
  }
}

function equalBuffers(left: Buffer, right: Buffer): boolean {
  return left.byteLength === right.byteLength && timingSafeEqual(left, right);
}

function sha256(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function matchesEntire(pattern: RegExp, value: string): boolean {
  const match = pattern.exec(value);
  return match?.[0] === value;
}

function supportsSafeFilesystem(): boolean {
  return (
    process.platform !== 'win32' &&
    typeof constants.O_NOFOLLOW === 'number' &&
    constants.O_NOFOLLOW !== 0 &&
    typeof constants.O_DIRECTORY === 'number' &&
    constants.O_DIRECTORY !== 0
  );
}

function isPlainEntry(entry: Dirent): boolean {
  return (
    !entry.isSymbolicLink() &&
    !entry.isBlockDevice() &&
    !entry.isCharacterDevice() &&
    !entry.isFIFO() &&
    !entry.isSocket() &&
    (entry.isDirectory() || entry.isFile())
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
    return restoreFail();
  }
}

function assertFileMetadata(
  stats: BigIntStats,
  uid: number,
  gid: number,
  exactSize: bigint,
  mode: bigint,
): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    stats.nlink !== 1n ||
    stats.size !== exactSize ||
    (stats.mode & 0o7777n) !== mode
  ) {
    return restoreFail();
  }
}

function assertSameCoreIdentity(left: BigIntStats, right: BigIntStats): void {
  if (
    left.dev !== right.dev ||
    left.ino !== right.ino ||
    left.uid !== right.uid ||
    left.gid !== right.gid ||
    left.mode !== right.mode ||
    left.size !== right.size ||
    !right.isFile() ||
    right.isSymbolicLink()
  ) {
    return restoreFail();
  }
}

function assertSameStableFile(left: BigIntStats, right: BigIntStats): void {
  assertSameCoreIdentity(left, right);
  if (
    left.nlink !== right.nlink ||
    left.mtimeNs !== right.mtimeNs ||
    left.ctimeNs !== right.ctimeNs
  ) {
    return restoreFail();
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
    return restoreFail();
  }
}

async function assertSameDirectory(directory: ExactDirectory): Promise<void> {
  if ((await realpath(directory.path)) !== directory.path) return restoreFail();
  const linked = await lstat(directory.path, { bigint: true });
  const opened = await directory.handle.stat({ bigint: true });
  assertSameDirectoryIdentity(directory.identity, linked);
  assertSameDirectoryIdentity(directory.identity, opened);
}

function assertRootIdentity(
  rootIdentity: BigIntStats,
  receipt: LocalPilotQuarantineRestoreReceipt,
): void {
  if (
    rootIdentity.dev.toString(10) !== receipt.quarantineDevice ||
    rootIdentity.ino.toString(10) !== receipt.quarantineInode
  ) {
    return restoreFail();
  }
}

async function assertPathAbsent(path: string): Promise<void> {
  try {
    await lstat(path);
  } catch (error) {
    if (isMissingPathError(error)) return;
    throw error;
  }
  return restoreFail();
}

function isMissingPathError(error: unknown): boolean {
  return (
    error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = await handle.write(bytes, offset, bytes.byteLength - offset, offset);
    if (written.bytesWritten < 1) return restoreFail();
    offset += written.bytesWritten;
  }
}

function restoreFail(): never {
  throw new LocalPilotOfflineQuarantineRestoreError();
}
