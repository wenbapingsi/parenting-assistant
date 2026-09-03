import { createHash } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MigrationClient, MigrationConnectionProvider } from '@parenting-assistant/db';

import {
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME,
  publishLocalPilotOfflineColdArchive,
} from './offline-cold-archive.js';
import { LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT } from './offline-cold-backup.js';
import {
  createLocalPilotPurgeRootBinding,
  localPilotPurgeRootBindingSha256,
  type LocalPilotPurgeRootBinding,
} from './offline-purge-root-binding.js';
import {
  initializeLocalPilotOfflinePurgeWatermarkRoot,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME,
  type LocalPilotCompletedPurgeWatermarkInput,
  type LocalPilotPurgeWatermarkMigrations,
  publishLocalPilotOfflineDeletionWatermark,
  publishLocalPilotOfflinePurgeWatermark,
} from './offline-purge-watermark.js';
import {
  completeLocalPilotOfflineQuarantineRestore,
  LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME,
  LOCAL_PILOT_OFFLINE_QUARANTINE_FINAL_ATTESTATION_CONTRACT,
  LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME,
  LOCAL_PILOT_OFFLINE_QUARANTINE_PRESTOP_ATTESTATION_CONTRACT,
  LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT,
  LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED,
  LOCAL_PILOT_OFFLINE_QUARANTINE_ROOT_BASENAME,
  LocalPilotOfflineQuarantineRestoreError,
  type LocalPilotQuarantineCompleteInput,
  type LocalPilotQuarantineRecoveryPort,
  type LocalPilotQuarantineRestoreInput,
  restoreLocalPilotOfflineColdArchiveToQuarantine,
} from './offline-quarantine-restore.js';
import {
  LOCAL_PILOT_MIGRATIONS,
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
} from './offline-synthetic-contract.js';

const UID = process.geteuid?.() ?? process.getuid?.() ?? 0;
const GID = process.getegid?.() ?? process.getgid?.() ?? 0;
const SOURCE_RECEIPT_SHA256 = 'ab'.repeat(32);
const STOP_EVIDENCE_SHA256 = 'cd'.repeat(32);
const CATALOG_SHA256 = 'de'.repeat(32);
const ACL_SHA256 = 'ef'.repeat(32);
const CREATED_AT = '2025-09-01T00:00:00.000Z';
const STOPPED_AT = '2025-09-01T01:02:03.004Z';
const PURGED_AT = '2025-09-01T01:03:04.005Z';
const QUARANTINE_LABEL = '00000000-0000-7000-8000-000000000090';
const DELETION_REQUEST_ID = '00000000-0000-7000-8000-000000000098';
const PURGE_REQUEST_ID = '00000000-0000-7000-8000-000000000099';
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000041';
const HUSBAND_ID = '00000000-0000-7000-8000-000000000042';
const WIFE_ID = '00000000-0000-7000-8000-000000000043';
const WATERMARK_KEY = Buffer.from('11'.repeat(32), 'hex');
const SEALED_HBA =
  'local all all reject\n' + 'host all all 0.0.0.0/0 reject\n' + 'host all all ::/0 reject\n';
const SEALED_CONFIG =
  "data_directory = '/var/lib/postgresql/data'\n" +
  "hba_file = '/var/lib/postgresql/data/pg_hba.conf'\n" +
  "listen_addresses = ''\n" +
  'port = 5432\n' +
  'max_connections = 4\n' +
  "password_encryption = 'scram-sha-256'\n" +
  'ssl = off\n' +
  "shared_preload_libraries = ''\n" +
  "unix_socket_directories = '/run/parenting-pilot-sealed-disabled'\n" +
  "unix_socket_group = ''\n" +
  'unix_socket_permissions = 0700\n' +
  'logging_collector = off\n' +
  'log_connections = off\n' +
  'log_disconnections = off\n' +
  "log_statement = 'none'\n" +
  'log_min_error_statement = panic\n' +
  'log_min_messages = panic\n';
const MIGRATIONS = LOCAL_PILOT_MIGRATIONS as LocalPilotPurgeWatermarkMigrations;
const MAINTENANCE_COORDINATES = Object.freeze({
  issuerRole: 'parenting_pilot_synthetic_issuer_v1',
  maintenanceRole: 'parenting_pilot_synthetic_maintenance_v1',
  runtimeRole: 'parenting_pilot_synthetic_runtime_v1',
  schemaName: 'local_pilot_synthetic_v1',
});
const AUTHORITY: LocalPilotCompletedPurgeWatermarkInput = Object.freeze({
  migrations: MIGRATIONS,
  deletionReceipt: Object.freeze({
    deletionRequestId: DELETION_REQUEST_ID,
    householdId: HOUSEHOLD_ID,
    requestedByMemberId: HUSBAND_ID,
    stopUseEpoch: 1,
    stoppedAt: STOPPED_AT,
  }),
  purgeReceipt: Object.freeze({
    purgeRequestId: PURGE_REQUEST_ID,
    householdId: HOUSEHOLD_ID,
    deletionRequestId: DELETION_REQUEST_ID,
    requestedByMemberId: HUSBAND_ID,
    stopUseEpoch: 1,
    purgeEpoch: 1,
    watermarkSequence: 2,
    status: 'active_payload_purged',
    stoppedAt: STOPPED_AT,
    purgedAt: PURGED_AT,
  }),
});

type ArtifactPaths = Readonly<{
  parent: string;
  parentDevice: string;
  parentInode: string;
  sourceRoot: string;
  archiveRoot: string;
  keyRoot: string;
  quarantineRoot: string;
  watermarkRoot: string;
  socketDirectory: string;
}>;

const temporaryParents: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryParents.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('offline quarantine restore', () => {
  it('restores only a canonical private tree into a fresh labeled root without a completion marker', async () => {
    const fixture = await publishedArchive();

    const receipt = await restoreLocalPilotOfflineColdArchiveToQuarantine(
      restoreInput(fixture.paths, fixture.rootBinding),
    );

    expect(receipt).toMatchObject({
      contract: 'local-pilot-synthetic-quarantine-identity-v1',
      status: 'restored_unattested',
      quarantineLabel: QUARANTINE_LABEL,
      sourceVolumeReceiptSha256: SOURCE_RECEIPT_SHA256,
      stopEvidenceSha256: STOP_EVIDENCE_SHA256,
      restoredEntryCount: fixture.archive.entries.length,
      rootBindingSha256: localPilotPurgeRootBindingSha256(fixture.rootBinding),
    });
    expect(Object.isFrozen(receipt)).toBe(true);
    expect(await readFile(join(fixture.paths.quarantineRoot, 'PG_VERSION'), 'utf8')).toBe('17\n');
    expect(await readFile(join(fixture.paths.quarantineRoot, 'base', 'fixture'), 'utf8')).toBe(
      'stale-active-proof-and-turn',
    );
    expect(await readdir(fixture.paths.quarantineRoot)).toEqual([
      LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
      'PG_VERSION',
      LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME,
      'base',
      'global',
      'pg_hba.conf',
      'pg_wal',
      'postgresql.auto.conf',
      'postgresql.conf',
    ]);
    await expectPrivateDirectory(fixture.paths.quarantineRoot);
    await expectPrivateFile(
      join(fixture.paths.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME),
      0o400,
    );
    await expect(
      lstat(join(fixture.paths.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('replays the completed external authority and publishes a ten-field receipt-bound marker only after stop', async () => {
    const fixture = await publishedArchive();
    const receipt = await restoreLocalPilotOfflineColdArchiveToQuarantine(
      restoreInput(fixture.paths, fixture.rootBinding),
    );
    await publishAuthority(fixture.paths.watermarkRoot, fixture.rootBinding);
    const provider = new MockMaintenanceProvider('success');
    const events: string[] = [];
    const marker = await completeLocalPilotOfflineQuarantineRestore(
      completeInput(fixture.paths, fixture.rootBinding, receipt, provider, recoveryPort(events)),
    );

    expect(events).toEqual(['start', 'pre_stop', 'purged', 'stop']);
    expect(provider.routineValues).toEqual([
      [
        PURGE_REQUEST_ID,
        HOUSEHOLD_ID,
        DELETION_REQUEST_ID,
        HUSBAND_ID,
        1,
        1,
        2,
        STOPPED_AT,
        PURGED_AT,
      ],
    ]);
    expect(Object.keys(marker.purge_receipt)).toEqual([
      'purge_request_id',
      'household_id',
      'deletion_request_id',
      'requested_by_member_id',
      'stop_use_epoch',
      'purge_epoch',
      'watermark_sequence',
      'status',
      'stopped_at',
      'purged_at',
    ]);
    expect(marker).toMatchObject({
      contract: 'local-pilot-synthetic-quarantine-complete-v1',
      status: 'quarantine_complete',
      quarantine_label: QUARANTINE_LABEL,
      source_volume_receipt_sha256: SOURCE_RECEIPT_SHA256,
      stop_evidence_sha256: STOP_EVIDENCE_SHA256,
      root_binding_sha256: localPilotPurgeRootBindingSha256(fixture.rootBinding),
      catalog_sha256: CATALOG_SHA256,
      acl_sha256: ACL_SHA256,
      purge_receipt: {
        purge_request_id: PURGE_REQUEST_ID,
        status: 'active_payload_purged',
        purged_at: PURGED_AT,
      },
    });
    expect(marker.deletion_chain_hmac_sha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(marker.purge_chain_hmac_sha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(marker.deletion_chain_hmac_sha256).not.toBe(marker.purge_chain_hmac_sha256);
    const markerPath = join(
      fixture.paths.quarantineRoot,
      LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME,
    );
    await expectPrivateFile(markerPath, 0o400);
    expect(JSON.parse(await readFile(markerPath, 'utf8'))).toEqual(marker);
    expect(
      (await readdir(fixture.paths.quarantineRoot)).some((name) => name.endsWith('.tmp')),
    ).toBe(false);
  });

  it('rejects archive tamper and non-file archive entries before creating quarantine', async () => {
    const tampered = await publishedArchive();
    const archivePath = join(tampered.paths.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME);
    const bytes = await readFile(archivePath);
    bytes[0] = (bytes[0] ?? 0) ^ 0x80;
    await replacePrivateFile(archivePath, bytes, 0o400);
    bytes.fill(0);
    await expect(
      restoreLocalPilotOfflineColdArchiveToQuarantine(
        restoreInput(tampered.paths, tampered.rootBinding),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
    await expect(lstat(tampered.paths.quarantineRoot)).rejects.toMatchObject({ code: 'ENOENT' });

    const malformed = await newArtifactPaths();
    const archive = JSON.parse(JSON.stringify(fixtureArchive())) as Record<string, unknown>;
    const entries = archive['entries'] as Record<string, unknown>[];
    const base = entries.find((entry) => entry['path'] === 'base');
    if (base === undefined) throw new Error('test fixture is incomplete');
    base['type'] = 'symlink';
    const malformedBinding = await publishPlaintext(
      malformed,
      Buffer.from(JSON.stringify(archive)),
    );
    await expect(
      restoreLocalPilotOfflineColdArchiveToQuarantine(restoreInput(malformed, malformedBinding)),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
    await expect(lstat(malformed.quarantineRoot)).rejects.toMatchObject({ code: 'ENOENT' });

    const wrongParent = await publishedArchive();
    await expect(
      restoreLocalPilotOfflineColdArchiveToQuarantine({
        ...restoreInput(wrongParent.paths, wrongParent.rootBinding),
        quarantineParentInode: '0',
      }),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
    await expect(lstat(wrongParent.paths.quarantineRoot)).rejects.toMatchObject({ code: 'ENOENT' });

    const wrongBinding = Object.freeze({
      ...wrongParent.rootBinding,
      plaintextArchiveSha256: '00'.repeat(32),
    });
    await expect(
      restoreLocalPilotOfflineColdArchiveToQuarantine(
        restoreInput(wrongParent.paths, wrongBinding),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
    await expect(lstat(wrongParent.paths.quarantineRoot)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('removes only the created unpublished inode when an archive file write fails', async () => {
    const fixture = await publishedArchive();
    const probe = await open(fixture.paths.sourceRoot, 'r');
    const fileHandlePrototype = Object.getPrototypeOf(probe) as typeof probe;
    await probe.close();
    const writeSpy = vi
      .spyOn(fileHandlePrototype, 'write')
      .mockRejectedValueOnce(new Error('fault detail must not be disclosed'));
    try {
      await expect(
        restoreLocalPilotOfflineColdArchiveToQuarantine(
          restoreInput(fixture.paths, fixture.rootBinding),
        ),
      ).rejects.toThrow(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
    } finally {
      writeSpy.mockRestore();
    }

    expect(await readdir(fixture.paths.quarantineRoot)).toEqual([]);
  });

  it('clears its owned watermark-key copy after an attestation failure', async () => {
    const fixture = await publishedArchive();
    const receipt = await restoreLocalPilotOfflineColdArchiveToQuarantine(
      restoreInput(fixture.paths, fixture.rootBinding),
    );
    await publishAuthority(fixture.paths.watermarkRoot, fixture.rootBinding);
    const fillSpy = vi.spyOn(Buffer.prototype, 'fill');
    try {
      await expect(
        completeLocalPilotOfflineQuarantineRestore(
          completeInput(
            fixture.paths,
            fixture.rootBinding,
            receipt,
            new MockMaintenanceProvider('success'),
            recoveryPort([], 'start'),
          ),
        ),
      ).rejects.toThrow(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
      const clearedOwnedKeys = fillSpy.mock.instances.filter(
        (candidate) =>
          candidate !== WATERMARK_KEY &&
          Buffer.isBuffer(candidate) &&
          candidate.byteLength === WATERMARK_KEY.byteLength &&
          candidate.every((byte) => byte === 0),
      );
      expect(clearedOwnedKeys.length).toBeGreaterThan(0);
      expect(WATERMARK_KEY.equals(Buffer.from('11'.repeat(32), 'hex'))).toBe(true);
    } finally {
      fillSpy.mockRestore();
    }
  });

  it.each(['extra', 'identity', 'marker'] as const)(
    'rejects %s drift before PostgreSQL starts and leaves no accepted new marker',
    async (drift) => {
      const fixture = await publishedArchive();
      const receipt = await restoreLocalPilotOfflineColdArchiveToQuarantine(
        restoreInput(fixture.paths, fixture.rootBinding),
      );
      await publishAuthority(fixture.paths.watermarkRoot, fixture.rootBinding);
      if (drift === 'extra') {
        await writeFile(join(fixture.paths.quarantineRoot, 'unexpected'), 'x', { mode: 0o600 });
      } else if (drift === 'identity') {
        await replacePrivateFile(
          join(fixture.paths.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_IDENTITY_BASENAME),
          Buffer.from('{}'),
          0o400,
        );
      } else {
        await writeFile(
          join(fixture.paths.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME),
          '{}',
          { mode: 0o400 },
        );
      }
      const events: string[] = [];
      await expect(
        completeLocalPilotOfflineQuarantineRestore(
          completeInput(
            fixture.paths,
            fixture.rootBinding,
            receipt,
            new MockMaintenanceProvider('success'),
            recoveryPort(events),
          ),
        ),
      ).rejects.toThrow(LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED);
      expect(events).toEqual([]);
      if (drift !== 'marker') {
        await expect(
          lstat(
            join(fixture.paths.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME),
          ),
        ).rejects.toMatchObject({ code: 'ENOENT' });
      }
    },
  );

  it.each(['start', 'catalog', 'provider', 'final', 'payload', 'stop'] as const)(
    'fails closed on %s attestation failure, stops if started, and publishes no marker',
    async (failure) => {
      const fixture = await publishedArchive();
      const receipt = await restoreLocalPilotOfflineColdArchiveToQuarantine(
        restoreInput(fixture.paths, fixture.rootBinding),
      );
      await publishAuthority(fixture.paths.watermarkRoot, fixture.rootBinding);
      const events: string[] = [];
      const provider = new MockMaintenanceProvider(
        failure === 'provider' ? 'catalog_fail' : 'success',
      );
      const port = recoveryPort(events, failure);
      let observed: unknown;
      try {
        await completeLocalPilotOfflineQuarantineRestore(
          completeInput(fixture.paths, fixture.rootBinding, receipt, provider, port),
        );
      } catch (error) {
        observed = error;
      }
      expect(observed).toBeInstanceOf(LocalPilotOfflineQuarantineRestoreError);
      expect(String(observed)).toBe(
        'LocalPilotOfflineQuarantineRestoreError: LOCAL_PILOT_OFFLINE_QUARANTINE_RESTORE_FAILED',
      );
      expect(inspect(observed)).not.toContain(fixture.paths.quarantineRoot);
      expect(inspect(observed)).not.toContain(WATERMARK_KEY.toString('hex'));
      expect(events[0]).toBe('start');
      expect(events.at(-1)).toBe('stop');
      expect(events.filter((event) => event === 'stop')).toHaveLength(failure === 'stop' ? 2 : 1);
      await expect(
        lstat(join(fixture.paths.quarantineRoot, LOCAL_PILOT_OFFLINE_QUARANTINE_COMPLETE_BASENAME)),
      ).rejects.toMatchObject({ code: 'ENOENT' });
      expect(
        (await readdir(fixture.paths.quarantineRoot)).some((name) => name.endsWith('.tmp')),
      ).toBe(false);
    },
  );
});

async function publishedArchive(): Promise<
  Readonly<{
    paths: ArtifactPaths;
    archive: ReturnType<typeof fixtureArchive>;
    rootBinding: LocalPilotPurgeRootBinding;
  }>
> {
  const paths = await newArtifactPaths();
  const archive = fixtureArchive();
  const rootBinding = await publishPlaintext(paths, Buffer.from(JSON.stringify(archive)));
  return Object.freeze({ paths, archive, rootBinding });
}

async function publishPlaintext(
  paths: ArtifactPaths,
  plaintext: Buffer,
): Promise<LocalPilotPurgeRootBinding> {
  const plaintextArchiveSha256 = sha256(plaintext);
  try {
    await publishLocalPilotOfflineColdArchive({
      archiveRoot: paths.archiveRoot,
      keyRoot: paths.keyRoot,
      sourceVolumeReceiptSha256: SOURCE_RECEIPT_SHA256,
      createdAt: CREATED_AT,
      plaintextArchive: plaintext,
      uid: UID,
      gid: GID,
    });
    await initializeLocalPilotOfflinePurgeWatermarkRoot(paths.watermarkRoot, UID, GID);
    return await createLocalPilotPurgeRootBinding({
      sourceRoot: paths.sourceRoot,
      archiveRoot: paths.archiveRoot,
      archiveKeyRoot: paths.keyRoot,
      watermarkRoot: paths.watermarkRoot,
      quarantineRoot: paths.quarantineRoot,
      sourceUid: UID,
      sourceGid: GID,
      artifactUid: UID,
      artifactGid: GID,
      sourceVolumeReceiptSha256: SOURCE_RECEIPT_SHA256,
      stopEvidenceSha256: STOP_EVIDENCE_SHA256,
      plaintextArchiveSha256,
    });
  } finally {
    plaintext.fill(0);
  }
}

function fixtureArchive() {
  const file = (path: string, source: string | Buffer, mode: 384 | 256 = 384) => {
    const bytes = typeof source === 'string' ? Buffer.from(source, 'utf8') : Buffer.from(source);
    const result = Object.freeze({
      path,
      type: 'file' as const,
      mode,
      uid: UID,
      gid: GID,
      size: bytes.byteLength,
      sha256: sha256(bytes),
      data_base64url: bytes.toString('base64url'),
    });
    bytes.fill(0);
    return result;
  };
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT,
    version: 1 as const,
    profile: 'local-pilot-synthetic-https-v1' as const,
    source_volume_receipt_sha256: SOURCE_RECEIPT_SHA256,
    stop_evidence_sha256: STOP_EVIDENCE_SHA256,
    migrations: LOCAL_PILOT_MIGRATIONS,
    pg_major: 17 as const,
    entries: Object.freeze([
      Object.freeze({ path: '.', type: 'directory' as const, mode: 448, uid: UID, gid: GID }),
      file(LOCAL_PILOT_PGDATA_COMPLETION_BASENAME, '{"synthetic":"receipt-bound-marker"}', 256),
      file('PG_VERSION', '17\n'),
      Object.freeze({ path: 'base', type: 'directory' as const, mode: 448, uid: UID, gid: GID }),
      file('base/fixture', 'stale-active-proof-and-turn'),
      Object.freeze({ path: 'global', type: 'directory' as const, mode: 448, uid: UID, gid: GID }),
      file('global/pg_control', 'clean-shutdown'),
      file('pg_hba.conf', SEALED_HBA),
      Object.freeze({ path: 'pg_wal', type: 'directory' as const, mode: 448, uid: UID, gid: GID }),
      file('postgresql.auto.conf', ''),
      file('postgresql.conf', SEALED_CONFIG),
    ]),
  });
}

function restoreInput(
  paths: ArtifactPaths,
  rootBinding: LocalPilotPurgeRootBinding,
): LocalPilotQuarantineRestoreInput {
  return Object.freeze({
    archiveRoot: paths.archiveRoot,
    keyRoot: paths.keyRoot,
    sourceVolumeReceiptSha256: SOURCE_RECEIPT_SHA256,
    stopEvidenceSha256: STOP_EVIDENCE_SHA256,
    archiveUid: UID,
    archiveGid: GID,
    quarantineRoot: paths.quarantineRoot,
    quarantineLabel: QUARANTINE_LABEL,
    quarantineParentDevice: paths.parentDevice,
    quarantineParentInode: paths.parentInode,
    quarantineParentUid: UID,
    quarantineParentGid: GID,
    quarantineUid: UID,
    quarantineGid: GID,
    rootBinding,
  });
}

function completeInput(
  paths: ArtifactPaths,
  rootBinding: LocalPilotPurgeRootBinding,
  restoreReceipt: Awaited<ReturnType<typeof restoreLocalPilotOfflineColdArchiveToQuarantine>>,
  maintenanceProvider: MigrationConnectionProvider,
  recovery: LocalPilotQuarantineRecoveryPort,
): LocalPilotQuarantineCompleteInput {
  return Object.freeze({
    ...restoreInput(paths, rootBinding),
    restoreReceipt,
    authority: AUTHORITY,
    watermarkRoot: paths.watermarkRoot,
    watermarkKey: WATERMARK_KEY,
    watermarkUid: UID,
    watermarkGid: GID,
    maintenanceProvider,
    maintenanceCoordinates: MAINTENANCE_COORDINATES,
    expectedCatalogSha256: CATALOG_SHA256,
    expectedAclSha256: ACL_SHA256,
    socketDirectory: paths.socketDirectory,
    recoveryPort: recovery,
  });
}

function recoveryPort(
  events: string[],
  failure?: 'start' | 'catalog' | 'provider' | 'final' | 'payload' | 'stop',
): LocalPilotQuarantineRecoveryPort {
  return Object.freeze({
    startNoListener: async ({ socketDirectory }) => {
      events.push('start');
      return Object.freeze({
        contract: LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT,
        status: 'started_no_listener' as const,
        networkNamespace: 'none' as const,
        listenAddresses: '' as const,
        tcpListenerCount: failure === 'start' ? (1 as never) : (0 as const),
        socketDirectory,
      });
    },
    attestPreStop: async () => {
      events.push('pre_stop');
      return Object.freeze({
        contract: LOCAL_PILOT_OFFLINE_QUARANTINE_PRESTOP_ATTESTATION_CONTRACT,
        status: 'pre_stop_attested' as const,
        profile: 'local-pilot-synthetic-https-v1' as const,
        schemaName: 'local_pilot_synthetic_v1' as const,
        migrations: MIGRATIONS,
        catalogSha256: failure === 'catalog' ? '00'.repeat(32) : CATALOG_SHA256,
        aclSha256: ACL_SHA256,
        householdId: HOUSEHOLD_ID,
        householdStatus: 'active' as const,
        stopUseEpoch: 0 as const,
        husbandMemberId: HUSBAND_ID,
        husbandStatus: 'active' as const,
        husbandVersion: 1 as const,
        wifeMemberId: WIFE_ID,
        wifeStatus: 'active' as const,
        wifeVersion: 1 as const,
        deletionReceiptCount: 0 as const,
        purgeReceiptCount: 0 as const,
        proofRowCount: 1,
        turnRowCount: 1,
        unexpectedHouseholdCount: 0 as const,
      });
    },
    attestPurged: async () => {
      events.push('purged');
      return Object.freeze({
        contract: LOCAL_PILOT_OFFLINE_QUARANTINE_FINAL_ATTESTATION_CONTRACT,
        status: 'purged_attested' as const,
        profile: 'local-pilot-synthetic-https-v1' as const,
        schemaName: 'local_pilot_synthetic_v1' as const,
        migrations: MIGRATIONS,
        catalogSha256: CATALOG_SHA256,
        aclSha256: ACL_SHA256,
        householdId: HOUSEHOLD_ID,
        householdStatus: 'deleted' as const,
        stopUseEpoch: 1 as const,
        husbandMemberId: HUSBAND_ID,
        husbandStatus: 'revoked' as const,
        husbandVersion: 2 as const,
        wifeMemberId: WIFE_ID,
        wifeStatus: 'revoked' as const,
        wifeVersion: 2 as const,
        deletionReceipt: AUTHORITY.deletionReceipt,
        purgeReceipt:
          failure === 'final'
            ? Object.freeze({ ...AUTHORITY.purgeReceipt, status: 'wrong' as never })
            : AUTHORITY.purgeReceipt,
        proofRowCount: failure === 'payload' ? (1 as never) : (0 as const),
        turnRowCount: 0 as const,
        unexpectedHouseholdCount: 0 as const,
      });
    },
    stopAndAttest: async ({ socketDirectory }) => {
      events.push('stop');
      return Object.freeze({
        contract: LOCAL_PILOT_OFFLINE_QUARANTINE_PROCESS_CONTRACT,
        status: 'stopped' as const,
        networkNamespace: 'none' as const,
        listenAddresses: '' as const,
        tcpListenerCount: 0 as const,
        socketDirectory,
        socketPresent: failure === 'stop' ? (true as never) : (false as const),
        hbaPresent: false as const,
        temporarySecretPresent: false as const,
        recoveryProcessPresent: false as const,
      });
    },
  });
}

async function publishAuthority(
  root: string,
  rootBinding: LocalPilotPurgeRootBinding,
): Promise<void> {
  await publishLocalPilotOfflineDeletionWatermark(
    root,
    {
      migrations: MIGRATIONS,
      deletionReceipt: AUTHORITY.deletionReceipt,
      purgeRequestId: PURGE_REQUEST_ID,
      purgedAt: PURGED_AT,
    },
    WATERMARK_KEY,
    UID,
    GID,
    rootBinding,
  );
  await publishLocalPilotOfflinePurgeWatermark(
    root,
    AUTHORITY,
    WATERMARK_KEY,
    UID,
    GID,
    rootBinding,
  );
}

type MockProviderOutcome = 'success' | 'catalog_fail';

class MockMaintenanceProvider implements MigrationConnectionProvider {
  readonly routineValues: unknown[][] = [];

  constructor(private readonly outcome: MockProviderOutcome) {}

  connect(): Promise<MigrationClient> {
    return Promise.resolve(new MockMaintenanceClient(this, this.outcome));
  }
}

class MockMaintenanceClient implements MigrationClient {
  constructor(
    private readonly provider: MockMaintenanceProvider,
    private readonly outcome: MockProviderOutcome,
  ) {}

  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<R>> {
    if (text === 'BEGIN ISOLATION LEVEL SERIALIZABLE')
      return Promise.resolve(queryResult('BEGIN', []));
    if (text === 'ROLLBACK') return Promise.resolve(queryResult('ROLLBACK', []));
    if (text === 'COMMIT') return Promise.resolve(queryResult('COMMIT', []));
    if (text.includes('AS contract_ok')) {
      return Promise.resolve(
        queryResult('SELECT', [{ contract_ok: this.outcome !== 'catalog_fail' } as unknown as R]),
      );
    }
    if (text.includes('AS identity_ok')) {
      return Promise.resolve(queryResult('SELECT', [{ identity_ok: true } as unknown as R]));
    }
    if (text.includes('pa_local_pilot_apply_purge_watermark(')) {
      this.provider.routineValues.push([...values]);
      return Promise.resolve(queryResult('SELECT', [databaseRow(values) as unknown as R]));
    }
    return Promise.reject(new Error('unexpected mock query'));
  }

  release(): void {}
}

function databaseRow(values: readonly unknown[]): Record<string, unknown> {
  return {
    purge_request_id: values[0],
    household_id: values[1],
    deletion_request_id: values[2],
    requested_by_member_id: values[3],
    stop_use_epoch: String(values[4]),
    purge_epoch: String(values[5]),
    watermark_sequence: String(values[6]),
    status: 'active_payload_purged',
    stopped_at: values[7],
    purged_at: values[8],
  };
}

function queryResult<R extends QueryResultRow>(command: string, rows: R[]): QueryResult<R> {
  return { command, rowCount: rows.length, oid: 0, fields: [], rows };
}

async function newArtifactPaths(): Promise<ArtifactPaths> {
  const canonicalTemp = await realpath(tmpdir());
  const parent = await mkdtemp(join(canonicalTemp, 'parenting-quarantine-restore-'));
  temporaryParents.push(parent);
  await chmod(parent, 0o700);
  const parentIdentity = await lstat(parent, { bigint: true });
  const sourceRoot = join(parent, 'data');
  await mkdir(sourceRoot, { mode: 0o700 });
  return Object.freeze({
    parent,
    parentDevice: parentIdentity.dev.toString(10),
    parentInode: parentIdentity.ino.toString(10),
    sourceRoot,
    archiveRoot: join(parent, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME),
    keyRoot: join(parent, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME),
    quarantineRoot: join(parent, LOCAL_PILOT_OFFLINE_QUARANTINE_ROOT_BASENAME),
    watermarkRoot: join(parent, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME),
    socketDirectory: join(parent, 'postgresql'),
  });
}

async function replacePrivateFile(path: string, bytes: Buffer, mode: number): Promise<void> {
  await chmod(path, 0o600);
  await writeFile(path, bytes);
  await chmod(path, mode);
}

async function expectPrivateDirectory(path: string): Promise<void> {
  const stats = await lstat(path);
  expect(stats.isDirectory()).toBe(true);
  expect(stats.isSymbolicLink()).toBe(false);
  expect(stats.mode & 0o7777).toBe(0o700);
  expect(stats.uid).toBe(UID);
  expect(stats.gid).toBe(GID);
}

async function expectPrivateFile(path: string, mode: number): Promise<void> {
  const stats = await lstat(path);
  expect(stats.isFile()).toBe(true);
  expect(stats.isSymbolicLink()).toBe(false);
  expect(stats.nlink).toBe(1);
  expect(stats.mode & 0o7777).toBe(mode);
  expect(stats.uid).toBe(UID);
  expect(stats.gid).toBe(GID);
}

function sha256(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}
