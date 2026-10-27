import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME,
  publishLocalPilotOfflineColdArchive,
  readLocalPilotOfflineColdArchive,
} from './offline-cold-archive.js';
import {
  createLocalPilotOfflineColdBackup,
  createLocalPilotPurgeRootBindingFromColdBackup,
  LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED,
  LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT,
  LOCAL_PILOT_OFFLINE_COLD_BACKUP_QUARANTINE_ROOT_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_BACKUP_STOP_EVIDENCE_CONTRACT,
  LocalPilotOfflineColdBackupError,
  type LocalPilotOfflineColdBackupInput,
  type LocalPilotOfflineColdBackup,
} from './offline-cold-backup.js';
import { LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME } from './offline-purge-watermark.js';
import {
  createLocalPilotOfflineReceipt,
  LOCAL_PILOT_MIGRATIONS,
  LOCAL_PILOT_PGDATA_COMPLETION_BASENAME,
  LOCAL_PILOT_POSTGRESQL_VOLUME_NAME,
  localPilotReceiptSha256,
  renderLocalPilotPgdataCompletionMarker,
} from './offline-synthetic-contract.js';

const UID = process.geteuid?.() ?? process.getuid?.() ?? 0;
const GID = process.getegid?.() ?? process.getgid?.() ?? 0;
const IMAGE_ID = `sha256:${'a1'.repeat(32)}`;
const NONCE = 'b2'.repeat(32);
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

type Fixture = Readonly<{
  parent: string;
  pgdataRoot: string;
  archiveRoot: string;
  archiveKeyRoot: string;
  watermarkRoot: string;
  quarantineRoot: string;
  volumeReceipt: string;
}>;

const temporaryParents: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryParents.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('offline synthetic cold backup collector', () => {
  it('creates deterministic bounded canonical bytes and round-trips through the AEAD publisher', async () => {
    const fixture = await createFixture();
    const input = await createInput(fixture);
    const first = await createLocalPilotOfflineColdBackup(input);
    const second = await createLocalPilotOfflineColdBackup(input);
    const parsed = JSON.parse(first.plaintextArchive.toString('utf8')) as Record<string, unknown>;
    const entries = parsed['entries'] as Record<string, unknown>[];
    const paths = entries.map((entry) => String(entry['path']));

    expect(first.plaintextArchive).toEqual(second.plaintextArchive);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.roots)).toBe(true);
    expect(first.plaintextArchiveSha256).toBe(sha256(first.plaintextArchive));
    expect(first.sourceVolumeReceiptSha256).toBe(localPilotReceiptSha256(fixture.volumeReceipt));
    expect(first.stopEvidenceSha256).toBe(sha256(input.stopEvidence));
    expect(first.sourceByteCount).toBeGreaterThan(8_192);
    expect(first.fileCount).toBeGreaterThanOrEqual(7);
    expect(first.directoryCount).toBeGreaterThanOrEqual(4);
    expect(Object.keys(parsed)).toEqual([
      'contract',
      'version',
      'profile',
      'source_volume_receipt_sha256',
      'stop_evidence_sha256',
      'migrations',
      'pg_major',
      'entries',
    ]);
    expect(parsed).toMatchObject({
      contract: LOCAL_PILOT_OFFLINE_COLD_BACKUP_PLAINTEXT_CONTRACT,
      version: 1,
      profile: 'local-pilot-synthetic-https-v1',
      source_volume_receipt_sha256: first.sourceVolumeReceiptSha256,
      stop_evidence_sha256: first.stopEvidenceSha256,
      migrations: LOCAL_PILOT_MIGRATIONS,
      pg_major: 17,
    });
    expect(paths[0]).toBe('.');
    expect(paths.slice(1)).toEqual(paths.slice(1).toSorted());
    expect(new Set(paths).size).toBe(paths.length);
    expect(entries.find((entry) => entry['path'] === '.')?.['type']).toBe('directory');
    expect(entries.find((entry) => entry['path'] === 'PG_VERSION')).toMatchObject({
      type: 'file',
      mode: 0o600,
      uid: UID,
      gid: GID,
      size: 3,
      sha256: sha256(Buffer.from('17\n')),
      data_base64url: Buffer.from('17\n').toString('base64url'),
    });
    expect(first.roots.source).toMatchObject({ path: fixture.pgdataRoot });
    expect(first.roots.archive).toMatchObject({ path: fixture.archiveRoot, state: 'absent' });
    expect(first.roots.watermark).toMatchObject({ path: fixture.watermarkRoot });

    const createdAt = new Date(Date.now() - 1).toISOString();
    const publication = await publishLocalPilotOfflineColdArchive({
      archiveRoot: fixture.archiveRoot,
      keyRoot: fixture.archiveKeyRoot,
      sourceVolumeReceiptSha256: first.sourceVolumeReceiptSha256,
      createdAt,
      plaintextArchive: first.plaintextArchive,
      uid: UID,
      gid: GID,
    });
    expect(publication.manifest.source_volume_receipt_sha256).toBe(first.sourceVolumeReceiptSha256);
    const rootBinding = await createLocalPilotPurgeRootBindingFromColdBackup(first);
    expect(rootBinding.roots.source).toMatchObject(first.roots.source);
    expect(rootBinding.roots.archive).toMatchObject({
      path: first.roots.archive.path,
      parentPath: first.roots.archive.parentPath,
      parentDevice: first.roots.archive.parentDevice,
      parentInode: first.roots.archive.parentInode,
      state: 'existing',
    });
    expect(rootBinding.roots.archiveKey.state).toBe('existing');
    expect(rootBinding.roots.quarantine).toEqual(first.roots.quarantine);
    expect(rootBinding.plaintextArchiveSha256).toBe(first.plaintextArchiveSha256);
    const decrypted = await readLocalPilotOfflineColdArchive({
      archiveRoot: fixture.archiveRoot,
      keyRoot: fixture.archiveKeyRoot,
      sourceVolumeReceiptSha256: first.sourceVolumeReceiptSha256,
      uid: UID,
      gid: GID,
    });
    try {
      expect(decrypted.plaintextArchive).toEqual(first.plaintextArchive);
    } finally {
      decrypted.plaintextArchive.fill(0);
      first.plaintextArchive.fill(0);
      second.plaintextArchive.fill(0);
    }
  });

  it('requires canonical receipt-bound clean-stop and isolation evidence', async () => {
    const fixture = await createFixture();
    const valid = await createInput(fixture);
    const parsed = JSON.parse(valid.stopEvidence) as Record<string, unknown>;

    for (const mutation of [
      { key: 'status', value: 'stopping' },
      { key: 'serving_container_count', value: 1 },
      { key: 'postgresql_control_state', value: 'in production' },
      { key: 'backup_network_mode', value: 'bridge' },
      { key: 'source_volume_access', value: 'read_write' },
      { key: 'runtime_secrets_mounted', value: true },
      { key: 'recovery_secrets_mounted', value: true },
      { key: 'source_volume_receipt_sha256', value: 'ff'.repeat(32) },
    ] as const) {
      await expectFailure({
        ...valid,
        stopEvidence: JSON.stringify({ ...parsed, [mutation.key]: mutation.value }),
      });
    }

    await expectFailure({
      ...valid,
      stopEvidence: JSON.stringify({ ...parsed, stopped_at: '2099-01-01T00:00:00.000Z' }),
    });
    await expectFailure({ ...valid, stopEvidence: `${valid.stopEvidence}\n` });
    await expectFailure({ ...valid, volumeReceipt: `${valid.volumeReceipt} ` });
  });

  it('does not bind a forged plaintext digest or corrupted archive, manifest, or key', async () => {
    const forged = await publishedBackup();
    await expect(
      createLocalPilotPurgeRootBindingFromColdBackup(
        Object.freeze({ ...forged.backup, plaintextArchiveSha256: 'f'.repeat(64) }),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED);
    forged.backup.plaintextArchive.fill(0);

    for (const target of ['archive', 'manifest', 'key'] as const) {
      const candidate = await publishedBackup();
      const path =
        target === 'key'
          ? join(candidate.fixture.archiveKeyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME)
          : join(
              candidate.fixture.archiveRoot,
              target === 'archive'
                ? LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME
                : LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
            );
      const bytes = await readFile(path);
      try {
        bytes[0] = (bytes[0] ?? 0) ^ 1;
        await chmod(path, 0o600);
        await writeFile(path, bytes);
        await chmod(path, 0o400);
      } finally {
        bytes.fill(0);
      }
      await expect(
        createLocalPilotPurgeRootBindingFromColdBackup(candidate.backup),
      ).rejects.toThrow(LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED);
      candidate.backup.plaintextArchive.fill(0);
    }
  });

  it('rejects unclean, wrong-version, marker/catalog, sealed-config, and post-stop source drift', async () => {
    const unclean = await createFixture();
    await writePrivate(join(unclean.pgdataRoot, 'postmaster.pid'), '123\n');
    await expectFailure(await createInput(unclean));

    const wrongVersion = await createFixture();
    await replacePrivate(join(wrongVersion.pgdataRoot, 'PG_VERSION'), '16\n');
    await expectFailure(await createInput(wrongVersion));

    const markerDrift = await createFixture();
    await chmod(join(markerDrift.pgdataRoot, LOCAL_PILOT_PGDATA_COMPLETION_BASENAME), 0o600);
    await replacePrivate(
      join(markerDrift.pgdataRoot, LOCAL_PILOT_PGDATA_COMPLETION_BASENAME),
      '{}',
      0o400,
    );
    await expectFailure(await createInput(markerDrift));

    const configDrift = await createFixture();
    await replacePrivate(join(configDrift.pgdataRoot, 'postgresql.conf'), `${SEALED_CONFIG} `);
    await expectFailure(await createInput(configDrift));

    const afterStop = await createFixture();
    const afterStopInput = await createInput(afterStop);
    const afterStopPath = join(afterStop.pgdataRoot, 'base', '1');
    const stoppedAt = (JSON.parse(afterStopInput.stopEvidence) as { stopped_at: string })
      .stopped_at;
    const driftedAt = new Date(Date.parse(stoppedAt) + 1_000);
    await replacePrivate(afterStopPath, 'changed-after-stop');
    await utimes(afterStopPath, driftedAt, driftedAt);
    const driftedStats = await lstat(afterStopPath, { bigint: true });
    expect(driftedStats.mtimeNs / 1_000_000n).toBeGreaterThan(BigInt(Date.parse(stoppedAt)));
    await expectFailure(afterStopInput);

    const futureMetadata = await createFixture();
    const futureInput = await createInput(futureMetadata);
    const future = new Date(Date.now() + 60_000);
    await utimes(join(futureMetadata.pgdataRoot, 'base', '1'), future, future);
    await expectFailure(futureInput);
  });

  it('rejects extra entries, secret roots, links, special nodes, broad modes, and oversized files', async () => {
    const extra = await createFixture();
    await writePrivate(join(extra.pgdataRoot, 'unexpected'), 'x');
    await expectFailure(await createInput(extra));

    const secret = await createFixture();
    await mkdir(join(secret.pgdataRoot, 'base', 'recovery-secrets'), { mode: 0o700 });
    await writePrivate(join(secret.pgdataRoot, 'base', 'recovery-secrets', 'database-url'), 'x');
    await expectFailure(await createInput(secret));

    const symlinked = await createFixture();
    await symlink(join(symlinked.pgdataRoot, 'base', '1'), join(symlinked.pgdataRoot, 'base', '2'));
    await expectFailure(await createInput(symlinked));

    const hardLinked = await createFixture();
    await link(join(hardLinked.pgdataRoot, 'base', '1'), join(hardLinked.pgdataRoot, 'base', '2'));
    await expectFailure(await createInput(hardLinked));

    const special = await createFixture();
    const fifoPath = join(special.pgdataRoot, 'base', 'fifo');
    execFileSync('/usr/bin/mkfifo', [fifoPath], { stdio: 'ignore' });
    await expectFailure(await createInput(special));

    const broadMode = await createFixture();
    await chmod(join(broadMode.pgdataRoot, 'base', '1'), 0o640);
    await expectFailure(await createInput(broadMode));

    const oversized = await createFixture();
    const oversizedPath = join(oversized.pgdataRoot, 'base', '2');
    const oversizedHandle = await open(oversizedPath, 'wx', 0o600);
    await oversizedHandle.truncate(32 * 1024 * 1024 + 1);
    await oversizedHandle.close();
    await expectFailure(await createInput(oversized));
  });

  it('binds real root identities and rejects parent/child aliases or pre-existing targets', async () => {
    const wrongIdentity = await createFixture();
    const identityInput = await createInput(wrongIdentity);
    const identityEvidence = JSON.parse(identityInput.stopEvidence) as Record<string, unknown>;
    const sourceRoot = identityEvidence['source_root'] as Record<string, unknown>;
    await expectFailure({
      ...identityInput,
      stopEvidence: JSON.stringify({
        ...identityEvidence,
        source_root: {
          ...sourceRoot,
          inode: (BigInt(String(sourceRoot['inode'])) + 1n).toString(),
        },
      }),
    });

    const nested = await createFixture();
    const nestedInput = await createInput(nested);
    const nestedEvidence = JSON.parse(nestedInput.stopEvidence) as Record<string, unknown>;
    const watermarkStats = await lstat(nested.watermarkRoot, { bigint: true });
    await expectFailure({
      ...nestedInput,
      stopEvidence: JSON.stringify({
        ...nestedEvidence,
        archive_root: {
          path: join(nested.watermarkRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME),
          parent_path: nested.watermarkRoot,
          parent_device: watermarkStats.dev.toString(),
          parent_inode: watermarkStats.ino.toString(),
          state: 'absent',
        },
      }),
    });

    const existing = await createFixture();
    await mkdir(existing.archiveRoot, { mode: 0o700 });
    await expectFailure(await createInput(existing));

    const occupiedWatermark = await createFixture();
    await writePrivate(join(occupiedWatermark.watermarkRoot, '0000000000000001.json'), '{}', 0o400);
    await expectFailure(await createInput(occupiedWatermark));
  });

  it('returns one fixed non-disclosing error', async () => {
    const fixture = await createFixture();
    const input = await createInput(fixture);
    await writePrivate(join(fixture.pgdataRoot, 'unexpected'), 'private-canary');

    let observed: unknown;
    try {
      await createLocalPilotOfflineColdBackup(input);
    } catch (error) {
      observed = error;
    }

    expect(observed).toBeInstanceOf(LocalPilotOfflineColdBackupError);
    expect(observed).toMatchObject({ code: LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED });
    expect(String(observed)).toBe(
      'LocalPilotOfflineColdBackupError: LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED',
    );
    expect(inspect(observed)).not.toContain(fixture.parent);
    expect(inspect(observed)).not.toContain('private-canary');
  });
});

async function createFixture(): Promise<Fixture> {
  const temporary = await mkdtemp(join(tmpdir(), 'parenting-pilot-cold-backup-'));
  const parent = await realpath(temporary);
  temporaryParents.push(parent);
  const pgdataRoot = join(parent, 'data');
  const archiveRoot = join(parent, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME);
  const archiveKeyRoot = join(parent, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME);
  const watermarkRoot = join(parent, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME);
  const quarantineRoot = join(parent, LOCAL_PILOT_OFFLINE_COLD_BACKUP_QUARANTINE_ROOT_BASENAME);
  const volumeReceipt = JSON.stringify(
    createLocalPilotOfflineReceipt(
      IMAGE_ID,
      NONCE,
      '2035-01-01T00:00:00.000Z',
      '2035-01-01T00:01:00.000Z',
      '2035-01-01T00:02:00.000Z',
    ),
  );
  const receiptSha256 = localPilotReceiptSha256(volumeReceipt);

  await mkdir(pgdataRoot, { mode: 0o700 });
  await mkdir(watermarkRoot, { mode: 0o700 });
  for (const name of ['base', 'global', 'pg_wal']) {
    await mkdir(join(pgdataRoot, name), { mode: 0o700 });
  }
  await writePrivate(join(pgdataRoot, 'PG_VERSION'), '17\n');
  await writePrivate(join(pgdataRoot, 'postgresql.auto.conf'), '');
  await writePrivate(join(pgdataRoot, 'pg_hba.conf'), SEALED_HBA);
  await writePrivate(join(pgdataRoot, 'postgresql.conf'), SEALED_CONFIG);
  await writePrivate(join(pgdataRoot, 'global', 'pg_control'), Buffer.alloc(8_192, 0x17));
  await writePrivate(join(pgdataRoot, 'base', '1'), Buffer.from('synthetic-catalog-and-rows\0'));
  await writePrivate(
    join(pgdataRoot, 'pg_wal', '000000010000000000000001'),
    Buffer.alloc(1_024, 0xa5),
  );
  await writePrivate(
    join(pgdataRoot, LOCAL_PILOT_PGDATA_COMPLETION_BASENAME),
    renderLocalPilotPgdataCompletionMarker(IMAGE_ID, NONCE, receiptSha256),
    0o400,
  );

  return Object.freeze({
    parent,
    pgdataRoot,
    archiveRoot,
    archiveKeyRoot,
    watermarkRoot,
    quarantineRoot,
    volumeReceipt,
  });
}

async function publishedBackup(): Promise<
  Readonly<{
    fixture: Fixture;
    backup: LocalPilotOfflineColdBackup;
  }>
> {
  const fixture = await createFixture();
  const backup = await createLocalPilotOfflineColdBackup(await createInput(fixture));
  await publishLocalPilotOfflineColdArchive({
    archiveRoot: fixture.archiveRoot,
    keyRoot: fixture.archiveKeyRoot,
    sourceVolumeReceiptSha256: backup.sourceVolumeReceiptSha256,
    createdAt: new Date(Date.now() - 1).toISOString(),
    plaintextArchive: backup.plaintextArchive,
    uid: UID,
    gid: GID,
  });
  return Object.freeze({ fixture, backup });
}

async function createInput(fixture: Fixture): Promise<LocalPilotOfflineColdBackupInput> {
  const [source, parent, watermark] = await Promise.all([
    lstat(fixture.pgdataRoot, { bigint: true }),
    lstat(fixture.parent, { bigint: true }),
    lstat(fixture.watermarkRoot, { bigint: true }),
  ]);
  const existingRoot = (path: string, stats: typeof source): Record<string, unknown> => ({
    path,
    device: stats.dev.toString(),
    inode: stats.ino.toString(),
  });
  const absentRoot = (path: string): Record<string, unknown> => ({
    path,
    parent_path: fixture.parent,
    parent_device: parent.dev.toString(),
    parent_inode: parent.ino.toString(),
    state: 'absent',
  });
  const stoppedAt = new Date().toISOString();
  const stopEvidence = JSON.stringify({
    contract: LOCAL_PILOT_OFFLINE_COLD_BACKUP_STOP_EVIDENCE_CONTRACT,
    version: 1,
    profile: 'local-pilot-synthetic-https-v1',
    project_name: 'parenting-assistant-local-pilot-v1',
    source_volume_name: LOCAL_PILOT_POSTGRESQL_VOLUME_NAME,
    initializer_image_id: IMAGE_ID,
    initialization_nonce: NONCE,
    source_volume_receipt_sha256: localPilotReceiptSha256(fixture.volumeReceipt),
    migrations: LOCAL_PILOT_MIGRATIONS,
    source_uid: UID,
    source_gid: GID,
    artifact_uid: UID,
    artifact_gid: GID,
    stopped_at: stoppedAt,
    status: 'cleanly_stopped',
    serving_container_count: 0,
    postgresql_control_state: 'shut down',
    backup_network_mode: 'none',
    source_volume_access: 'read_only',
    runtime_secrets_mounted: false,
    recovery_secrets_mounted: false,
    source_root: existingRoot(fixture.pgdataRoot, source),
    archive_root: absentRoot(fixture.archiveRoot),
    archive_key_root: absentRoot(fixture.archiveKeyRoot),
    watermark_root: existingRoot(fixture.watermarkRoot, watermark),
    quarantine_root: absentRoot(fixture.quarantineRoot),
  });
  return Object.freeze({ stopEvidence, volumeReceipt: fixture.volumeReceipt });
}

async function expectFailure(input: LocalPilotOfflineColdBackupInput): Promise<void> {
  await expect(createLocalPilotOfflineColdBackup(input)).rejects.toThrow(
    LOCAL_PILOT_OFFLINE_COLD_BACKUP_FAILED,
  );
}

async function writePrivate(path: string, value: string | Buffer, mode = 0o600): Promise<void> {
  await writeFile(path, value, { mode, flag: 'wx' });
}

async function replacePrivate(path: string, value: string | Buffer, mode = 0o600): Promise<void> {
  await unlink(path);
  await writePrivate(path, value, mode);
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}
