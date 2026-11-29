import { createHash, createHmac } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inspect } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';
import { publishLocalPilotOfflineColdArchive } from './offline-cold-archive.js';
import {
  createLocalPilotPurgeRootBinding,
  localPilotPurgeRootBindingSha256,
  type LocalPilotPurgeRootBinding,
} from './offline-purge-root-binding.js';
import {
  initializeLocalPilotOfflinePurgeWatermarkRoot,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME,
  LocalPilotOfflinePurgeWatermarkError,
  recoverLocalPilotOfflinePurgeWatermarkPublication,
  type LocalPilotCompletedPurgeWatermarkInput,
  type LocalPilotDeletionWatermarkInput,
  type LocalPilotPurgeWatermarkMigrations,
  publishLocalPilotOfflineDeletionWatermark,
  publishLocalPilotOfflinePurgeWatermark,
  readLocalPilotOfflineDeletionWatermark,
  readLocalPilotOfflinePurgeWatermark,
} from './offline-purge-watermark.js';

const UID = process.geteuid?.() ?? process.getuid?.() ?? 0;
const GID = process.getegid?.() ?? process.getgid?.() ?? 0;
const DELETION_REQUEST_ID = '00000000-0000-7000-8000-000000000098';
const PURGE_REQUEST_ID = '00000000-0000-7000-8000-000000000099';
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000041';
const HUSBAND_ID = '00000000-0000-7000-8000-000000000042';
const STOPPED_AT = '2026-09-01T01:02:03.004Z';
const PURGED_AT = '2026-09-01T01:03:04.005Z';
const KEY = Buffer.from('11'.repeat(32), 'hex');
const WRONG_KEY = Buffer.from('22'.repeat(32), 'hex');
const HMAC_DOMAIN = Buffer.from('parenting-assistant/local-pilot/purge-watermark/v1\0', 'utf8');
const ROOT_BINDING_HMAC_DOMAIN = Buffer.from(
  'parenting-assistant/local-pilot/purge-watermark/root-binding/v1\0',
  'utf8',
);
const ROOT_BINDING_PLAINTEXT = Buffer.from('synthetic-root-binding-fixture-v1', 'utf8');
const MIGRATIONS: LocalPilotPurgeWatermarkMigrations = LOCAL_PILOT_MIGRATIONS;
const DELETION_INPUT: LocalPilotDeletionWatermarkInput = Object.freeze({
  migrations: MIGRATIONS,
  deletionReceipt: Object.freeze({
    deletionRequestId: DELETION_REQUEST_ID,
    householdId: HOUSEHOLD_ID,
    requestedByMemberId: HUSBAND_ID,
    stopUseEpoch: 1,
    stoppedAt: STOPPED_AT,
  }),
  purgeRequestId: PURGE_REQUEST_ID,
  purgedAt: PURGED_AT,
});
const COMPLETED_INPUT: LocalPilotCompletedPurgeWatermarkInput = Object.freeze({
  migrations: MIGRATIONS,
  deletionReceipt: DELETION_INPUT.deletionReceipt,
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

const temporaryParents: string[] = [];
const rootBindings = new Map<string, LocalPilotPurgeRootBinding>();

afterEach(async () => {
  rootBindings.clear();
  await Promise.all(
    temporaryParents.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('offline purge rollback-independent watermark chain', () => {
  it('creates a canonical private root and publishes an authenticated two-record chain', async () => {
    const root = await newWatermarkRoot();
    const deletion = await publishLocalPilotOfflineDeletionWatermark(
      root,
      DELETION_INPUT,
      KEY,
      UID,
      GID,
      bindingFor(root),
    );
    const completed = await publishLocalPilotOfflinePurgeWatermark(
      root,
      COMPLETED_INPUT,
      KEY,
      UID,
      GID,
      bindingFor(root),
    );
    const firstSource = await readFile(
      join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME),
      'utf8',
    );
    const secondSource = await readFile(
      join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME),
      'utf8',
    );
    const first = JSON.parse(firstSource) as Record<string, unknown>;
    const second = JSON.parse(secondSource) as Record<string, unknown>;

    expect(deletion.deletion).toEqual(first);
    expect(completed).toEqual({ deletion: first, purge: second });
    expect(Object.isFrozen(completed)).toBe(true);
    expect(Object.isFrozen(completed.deletion)).toBe(true);
    expect(Object.isFrozen(completed.deletion.migrations)).toBe(true);
    expect(Object.isFrozen(completed.purge)).toBe(true);
    expect(firstSource).toBe(JSON.stringify(first));
    expect(secondSource).toBe(JSON.stringify(second));
    expect(firstSource).not.toMatch(/[\r\n]/u);
    expect(secondSource).not.toMatch(/[\r\n]/u);
    expect(first).toMatchObject({
      contract: 'local-pilot-synthetic-purge-watermark-v1',
      version: 1,
      record_type: 'deletion',
      profile: 'local-pilot-synthetic-https-v1',
      schema_name: 'local_pilot_synthetic_v1',
      predecessor_sha256: '0'.repeat(64),
      purge_request_id: PURGE_REQUEST_ID,
      household_id: HOUSEHOLD_ID,
      deletion_request_id: DELETION_REQUEST_ID,
      requested_by_member_id: HUSBAND_ID,
      stop_use_epoch: 1,
      watermark_sequence: 1,
      stopped_at: STOPPED_AT,
      purged_at: PURGED_AT,
    });
    expect(second).toMatchObject({
      contract: 'local-pilot-synthetic-purge-watermark-v1',
      version: 1,
      record_type: 'purge',
      profile: 'local-pilot-synthetic-https-v1',
      schema_name: 'local_pilot_synthetic_v1',
      predecessor_sha256: createHash('sha256').update(firstSource).digest('hex'),
      purge_request_id: PURGE_REQUEST_ID,
      household_id: HOUSEHOLD_ID,
      deletion_request_id: DELETION_REQUEST_ID,
      requested_by_member_id: HUSBAND_ID,
      stop_use_epoch: 1,
      purge_epoch: 1,
      watermark_sequence: 2,
      status: 'active_payload_purged',
      stopped_at: STOPPED_AT,
      purged_at: PURGED_AT,
    });
    expect(first['chain_hmac_sha256']).toBe(expectedHmac(first, bindingFor(root)));
    expect(second['chain_hmac_sha256']).toBe(expectedHmac(second, bindingFor(root)));
    expect(Object.keys(first)).toEqual([
      'contract',
      'version',
      'record_type',
      'profile',
      'schema_name',
      'migrations',
      'predecessor_sha256',
      'purge_request_id',
      'household_id',
      'deletion_request_id',
      'requested_by_member_id',
      'stop_use_epoch',
      'watermark_sequence',
      'stopped_at',
      'purged_at',
      'chain_hmac_sha256',
    ]);
    expect(Object.keys(second)).toEqual([
      'contract',
      'version',
      'record_type',
      'profile',
      'schema_name',
      'migrations',
      'predecessor_sha256',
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
      'chain_hmac_sha256',
    ]);
    for (const source of [firstSource, secondSource]) {
      for (const prohibited of [
        'body',
        'ciphertext',
        'fingerprint',
        'session',
        'password',
        'archive',
        'reason',
        'provider',
        'header',
      ]) {
        expect(source).not.toContain(prohibited);
      }
    }
  });

  it('reads the exact same deletion and completed chains without mutation', async () => {
    const root = await completedWatermarkRoot();
    const firstBefore = await readFile(
      join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME),
    );
    const secondBefore = await readFile(
      join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME),
    );
    const completed = await readLocalPilotOfflinePurgeWatermark(
      root,
      COMPLETED_INPUT,
      KEY,
      UID,
      GID,
      bindingFor(root),
    );

    expect(completed.deletion.deletion_request_id).toBe(DELETION_REQUEST_ID);
    expect(completed.purge.purge_request_id).toBe(PURGE_REQUEST_ID);
    expect(
      await readFile(join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME)),
    ).toEqual(firstBefore);
    expect(await readFile(join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME))).toEqual(
      secondBefore,
    );

    const deletionOnlyRoot = await deletionWatermarkRoot();
    expect(
      await readLocalPilotOfflineDeletionWatermark(
        deletionOnlyRoot,
        DELETION_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(deletionOnlyRoot),
      ),
    ).toHaveProperty('deletion.watermark_sequence', 1);
  });

  it('uses the full root binding only as private HMAC context', async () => {
    const root = await completedWatermarkRoot();
    const binding = bindingFor(root);
    const forged = Object.freeze({
      ...binding,
      plaintextArchiveSha256: '4'.repeat(64),
    }) as LocalPilotPurgeRootBinding;

    await expect(
      readLocalPilotOfflinePurgeWatermark(root, COMPLETED_INPUT, KEY, UID, GID, forged),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);

    const sources = await Promise.all(
      [
        LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
        LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
      ].map((name) => readFile(join(root, name), 'utf8')),
    );
    for (const source of sources) {
      expect(source).not.toContain(binding.roots.watermark.path);
      expect(source).not.toContain(binding.roots.watermark.inode);
      expect(source).not.toContain(localPilotPurgeRootBindingSha256(binding));
    }

    const emptyRoot = await newWatermarkRoot();
    const emptyBinding = bindingFor(emptyRoot);
    const wrongParent = Object.freeze({
      ...emptyBinding,
      roots: Object.freeze({
        ...emptyBinding.roots,
        watermark: Object.freeze({
          ...emptyBinding.roots.watermark,
          parentInode: (BigInt(emptyBinding.roots.watermark.parentInode) + 1n).toString(),
        }),
      }),
    }) as LocalPilotPurgeRootBinding;
    await expect(
      publishLocalPilotOfflineDeletionWatermark(
        emptyRoot,
        DELETION_INPUT,
        KEY,
        UID,
        GID,
        wrongParent,
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    expect(await readdir(emptyRoot)).toEqual([]);
  });

  it('recovers only exact link-publication crash residues without replacing records', async () => {
    const linkedDeletion = await deletionWatermarkRoot();
    const deletionTarget = join(
      linkedDeletion,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
    );
    const deletionTemporary = join(
      linkedDeletion,
      `.${LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME}.${'a'.repeat(32)}.tmp`,
    );
    const deletionBefore = await readFile(deletionTarget);
    await link(deletionTarget, deletionTemporary);

    await recoverLocalPilotOfflinePurgeWatermarkPublication(
      linkedDeletion,
      COMPLETED_INPUT,
      KEY,
      UID,
      GID,
      bindingFor(linkedDeletion),
    );

    expect(await readdir(linkedDeletion)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
    ]);
    expect(await readFile(deletionTarget)).toEqual(deletionBefore);
    expect((await lstat(deletionTarget, { bigint: true })).nlink).toBe(1n);

    const unpublishedDeletion = await deletionWatermarkRoot();
    const unpublishedTarget = join(
      unpublishedDeletion,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
    );
    const unpublishedTemporary = join(
      unpublishedDeletion,
      `.${LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME}.${'b'.repeat(32)}.tmp`,
    );
    await link(unpublishedTarget, unpublishedTemporary);
    await unlink(unpublishedTarget);

    await recoverLocalPilotOfflinePurgeWatermarkPublication(
      unpublishedDeletion,
      COMPLETED_INPUT,
      KEY,
      UID,
      GID,
      bindingFor(unpublishedDeletion),
    );

    expect(await readdir(unpublishedDeletion)).toEqual([]);
    await expect(
      publishLocalPilotOfflineDeletionWatermark(
        unpublishedDeletion,
        DELETION_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(unpublishedDeletion),
      ),
    ).resolves.toHaveProperty('deletion.watermark_sequence', 1);

    const linkedPurge = await completedWatermarkRoot();
    const purgeTarget = join(linkedPurge, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME);
    const purgeTemporary = join(
      linkedPurge,
      `.${LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME}.${'c'.repeat(32)}.tmp`,
    );
    const purgeBefore = await readFile(purgeTarget);
    await link(purgeTarget, purgeTemporary);

    await recoverLocalPilotOfflinePurgeWatermarkPublication(
      linkedPurge,
      COMPLETED_INPUT,
      KEY,
      UID,
      GID,
      bindingFor(linkedPurge),
    );

    expect(await readdir(linkedPurge)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
    ]);
    expect(await readFile(purgeTarget)).toEqual(purgeBefore);
    expect((await lstat(purgeTarget, { bigint: true })).nlink).toBe(1n);
  });

  it('rejects gaps, rollback to sequence 1, reorder, deletion-reader extras and unknown versions', async () => {
    const rollback = await completedWatermarkRoot();
    await unlink(join(rollback, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME));
    await expectCompletedReadFailure(rollback);

    const gap = await newWatermarkRoot();
    await writeFile(join(gap, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME), '{}', {
      mode: 0o400,
    });
    await expectCompletedReadFailure(gap);

    const extraSequence = await completedWatermarkRoot();
    await writeFile(join(extraSequence, '0000000000000003.json'), '{}', { mode: 0o400 });
    await expectCompletedReadFailure(extraSequence);

    const deletionReader = await completedWatermarkRoot();
    await expect(
      readLocalPilotOfflineDeletionWatermark(
        deletionReader,
        DELETION_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(deletionReader),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);

    const reordered = await completedWatermarkRoot();
    const firstPath = join(reordered, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME);
    const secondPath = join(reordered, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME);
    const firstSource = await readFile(firstPath);
    const secondSource = await readFile(secondPath);
    await replacePrivateFile(firstPath, secondSource);
    await replacePrivateFile(secondPath, firstSource);
    await expectCompletedReadFailure(reordered);

    const unknownVersion = await completedWatermarkRoot();
    await mutateRecord(
      join(unknownVersion, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME),
      (record) => ({ ...record, version: 2 }),
    );
    await expectCompletedReadFailure(unknownVersion);
  });

  it('rejects canonical-byte tampering, an invalid MAC, a wrong key and a noncanonical encoding', async () => {
    const tampered = await completedWatermarkRoot();
    await mutateRecord(
      join(tampered, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME),
      (record) => ({ ...record, stopped_at: '2026-09-01T01:02:03.005Z' }),
    );
    await expectCompletedReadFailure(tampered);

    const invalidMac = await completedWatermarkRoot();
    await mutateRecord(
      join(invalidMac, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME),
      (record) => ({ ...record, chain_hmac_sha256: 'f'.repeat(64) }),
    );
    await expectCompletedReadFailure(invalidMac);

    const wrongKey = await completedWatermarkRoot();
    await expect(
      readLocalPilotOfflinePurgeWatermark(
        wrongKey,
        COMPLETED_INPUT,
        WRONG_KEY,
        UID,
        GID,
        bindingFor(wrongKey),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);

    const noncanonical = await completedWatermarkRoot();
    const noncanonicalPath = join(
      noncanonical,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
    );
    const parsed = JSON.parse(await readFile(noncanonicalPath, 'utf8')) as Record<string, unknown>;
    const reversed = JSON.stringify(Object.fromEntries(Object.entries(parsed).toReversed()));
    await replacePrivateFile(noncanonicalPath, Buffer.from(reversed));
    await expectCompletedReadFailure(noncanonical);
  });

  it('rejects extra entries, partial temporary files, symlinks, hard links and broad modes', async () => {
    const extra = await completedWatermarkRoot();
    await writeFile(join(extra, 'unexpected'), 'x', { mode: 0o400 });
    await expectCompletedReadFailure(extra);

    const partial = await deletionWatermarkRoot();
    await writeFile(join(partial, '.0000000000000002.json.partial.tmp'), '{', { mode: 0o400 });
    await expect(
      publishLocalPilotOfflinePurgeWatermark(
        partial,
        COMPLETED_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(partial),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);

    const hardLinked = await completedWatermarkRoot();
    await link(
      join(hardLinked, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME),
      join(hardLinked, 'unexpected-link'),
    );
    await expectCompletedReadFailure(hardLinked);

    const linkedRecord = await newWatermarkRoot();
    const linkedRecordTarget = join(dirname(linkedRecord), 'outside-record');
    await writeFile(linkedRecordTarget, '{}', { mode: 0o400 });
    await symlink(
      linkedRecordTarget,
      join(linkedRecord, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME),
    );
    await expect(
      publishLocalPilotOfflineDeletionWatermark(
        linkedRecord,
        DELETION_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(linkedRecord),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    expect(await readFile(linkedRecordTarget, 'utf8')).toBe('{}');

    const broadFile = await completedWatermarkRoot();
    await chmod(join(broadFile, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME), 0o600);
    await expectCompletedReadFailure(broadFile);

    const broadRoot = await completedWatermarkRoot();
    await chmod(broadRoot, 0o750);
    await expectCompletedReadFailure(broadRoot);

    const { parent, root: symlinkRoot } = await uninitializedWatermarkRoot();
    const realRoot = join(parent, 'real-root');
    await initializeLocalPilotOfflinePurgeWatermarkRoot(
      realRoot.replace('real-root', 'purge-watermark'),
      UID,
      GID,
    );
    const target = join(parent, 'purge-watermark');
    await registerBinding(target);
    const aliasParent = await newPrivateParent();
    const alias = join(aliasParent, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME);
    await symlink(target, alias);
    await expect(
      publishLocalPilotOfflineDeletionWatermark(
        alias,
        DELETION_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(target),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    expect(symlinkRoot).toBe(target);
  });

  it('uses exact 0700/0400 owner/type/link metadata and rejects owner/path drift', async () => {
    const root = await completedWatermarkRoot();
    const rootStats = await lstat(root, { bigint: true });
    expect(rootStats.isDirectory()).toBe(true);
    expect(rootStats.isSymbolicLink()).toBe(false);
    expect(rootStats.uid).toBe(BigInt(UID));
    expect(rootStats.gid).toBe(BigInt(GID));
    expect(rootStats.mode & 0o7777n).toBe(0o700n);
    expect(await readdir(root)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
    ]);
    for (const name of await readdir(root)) {
      const stats = await lstat(join(root, name), { bigint: true });
      expect(stats.isFile()).toBe(true);
      expect(stats.isSymbolicLink()).toBe(false);
      expect(stats.uid).toBe(BigInt(UID));
      expect(stats.gid).toBe(BigInt(GID));
      expect(stats.mode & 0o7777n).toBe(0o400n);
      expect(stats.nlink).toBe(1n);
    }
    await expect(
      readLocalPilotOfflinePurgeWatermark(
        root,
        COMPLETED_INPUT,
        KEY,
        UID + 1,
        GID,
        bindingFor(root),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);

    const parent = await newPrivateParent();
    await expect(
      initializeLocalPilotOfflinePurgeWatermarkRoot(join(parent, 'other-name'), UID, GID),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
  });

  it('never replaces a published record and binds the finalized purge receipt', async () => {
    const deletionRoot = await deletionWatermarkRoot();
    const firstPath = join(deletionRoot, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME);
    const before = await readFile(firstPath);
    await expect(
      publishLocalPilotOfflineDeletionWatermark(
        deletionRoot,
        DELETION_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(deletionRoot),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    expect(await readFile(firstPath)).toEqual(before);

    await expect(
      publishLocalPilotOfflinePurgeWatermark(
        deletionRoot,
        {
          ...COMPLETED_INPUT,
          purgeReceipt: { ...COMPLETED_INPUT.purgeReceipt, purgedAt: '2026-09-01T01:03:04.006Z' },
        },
        KEY,
        UID,
        GID,
        bindingFor(deletionRoot),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    expect(await readdir(deletionRoot)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
    ]);

    await expect(
      publishLocalPilotOfflinePurgeWatermark(
        deletionRoot,
        COMPLETED_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(deletionRoot),
      ),
    ).resolves.toHaveProperty('purge.purged_at', PURGED_AT);

    const completedBefore = await readFile(
      join(deletionRoot, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME),
    );
    await expect(
      publishLocalPilotOfflinePurgeWatermark(
        deletionRoot,
        COMPLETED_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(deletionRoot),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    expect(
      await readFile(join(deletionRoot, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME)),
    ).toEqual(completedBefore);
  });

  it('rejects non-exact migrations, receipt keys, IDs, epochs, statuses, timestamps and key sizes', async () => {
    expect(LOCAL_PILOT_MIGRATIONS).toHaveLength(36);
    const invalidInputs: unknown[] = [
      { ...DELETION_INPUT, extra: true },
      { ...DELETION_INPUT, migrations: DELETION_INPUT.migrations.slice(0, 3) },
      { ...DELETION_INPUT, migrations: DELETION_INPUT.migrations.slice(0, 29) },
      ...[{ name: '0030_unknown.up.sql' }, { sha256: 'f'.repeat(64) }].map((corrupt) => ({
        ...DELETION_INPUT,
        migrations: DELETION_INPUT.migrations.map((entry, index) =>
          index === 29 ? { ...entry, ...corrupt } : entry,
        ),
      })),
      {
        ...DELETION_INPUT,
        migrations: DELETION_INPUT.migrations.map((entry, index) =>
          index === 3 ? { ...entry, sha256: 'f'.repeat(64) } : entry,
        ),
      },
      {
        ...DELETION_INPUT,
        deletionReceipt: { ...DELETION_INPUT.deletionReceipt, extra: true },
      },
      {
        ...DELETION_INPUT,
        deletionReceipt: {
          ...DELETION_INPUT.deletionReceipt,
          deletionRequestId: '00000000-0000-6000-8000-000000000098',
        },
      },
      {
        ...DELETION_INPUT,
        deletionReceipt: { ...DELETION_INPUT.deletionReceipt, householdId: HUSBAND_ID },
      },
      {
        ...DELETION_INPUT,
        deletionReceipt: { ...DELETION_INPUT.deletionReceipt, stopUseEpoch: 2 },
      },
      {
        ...DELETION_INPUT,
        deletionReceipt: { ...DELETION_INPUT.deletionReceipt, stoppedAt: '2026-09-01T01:02:03Z' },
      },
      { ...DELETION_INPUT, purgeRequestId: DELETION_REQUEST_ID },
      { ...DELETION_INPUT, purgedAt: '2026-09-01T01:02:03.003Z' },
      { ...DELETION_INPUT, purgedAt: '2999-09-01T01:03:04.005Z' },
      {
        ...COMPLETED_INPUT,
        purgeReceipt: { ...COMPLETED_INPUT.purgeReceipt, extra: true },
      },
      {
        ...COMPLETED_INPUT,
        purgeReceipt: { ...COMPLETED_INPUT.purgeReceipt, purgeEpoch: 2 },
      },
      {
        ...COMPLETED_INPUT,
        purgeReceipt: { ...COMPLETED_INPUT.purgeReceipt, watermarkSequence: 1 },
      },
      {
        ...COMPLETED_INPUT,
        purgeReceipt: { ...COMPLETED_INPUT.purgeReceipt, status: 'deleting' },
      },
      {
        ...COMPLETED_INPUT,
        purgeReceipt: { ...COMPLETED_INPUT.purgeReceipt, stoppedAt: '2026-09-01T01:02:03.005Z' },
      },
      {
        ...COMPLETED_INPUT,
        purgeReceipt: { ...COMPLETED_INPUT.purgeReceipt, purgedAt: '2026-09-01T01:02:03.003Z' },
      },
    ];
    for (const input of invalidInputs) {
      const root = await newWatermarkRoot();
      const operation = Object.hasOwn(input as object, 'purgeReceipt')
        ? publishLocalPilotOfflinePurgeWatermark(
            root,
            input as LocalPilotCompletedPurgeWatermarkInput,
            KEY,
            UID,
            GID,
            bindingFor(root),
          )
        : publishLocalPilotOfflineDeletionWatermark(
            root,
            input as LocalPilotDeletionWatermarkInput,
            KEY,
            UID,
            GID,
            bindingFor(root),
          );
      await expect(operation).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    }

    for (const key of [Buffer.alloc(0), Buffer.alloc(31), Buffer.alloc(33)]) {
      const root = await newWatermarkRoot();
      await expect(
        publishLocalPilotOfflineDeletionWatermark(
          root,
          DELETION_INPUT,
          key,
          UID,
          GID,
          bindingFor(root),
        ),
      ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    }
  });

  it('uses disclosure-safe fixed errors and explicit exclusive no-follow/fsync primitives', async () => {
    const root = await newWatermarkRoot();
    let observed: unknown;
    try {
      await readLocalPilotOfflinePurgeWatermark(
        root,
        COMPLETED_INPUT,
        KEY,
        UID,
        GID,
        bindingFor(root),
      );
    } catch (error) {
      observed = error;
    }
    expect(observed).toBeInstanceOf(LocalPilotOfflinePurgeWatermarkError);
    expect(String(observed)).toBe(
      'LocalPilotOfflinePurgeWatermarkError: LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED',
    );
    expect(JSON.stringify(observed)).toBe(
      '{"name":"LocalPilotOfflinePurgeWatermarkError","code":"LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED"}',
    );
    expect(inspect(observed)).not.toContain(root);
    expect(inspect(observed)).not.toContain(DELETION_REQUEST_ID);
    expect(inspect(observed)).not.toContain(KEY.toString('hex'));

    const source = await readFile(new URL('./offline-purge-watermark.ts', import.meta.url), 'utf8');
    expect(source).toContain('constants.O_EXCL | constants.O_NOFOLLOW');
    expect(source).toContain('constants.O_RDONLY | constants.O_NOFOLLOW');
    expect(source).toContain('await handle.sync()');
    expect(source).toContain('await directory.handle.sync()');
    expect(source).toContain("createHmac('sha256', key)");
    expect(source).toContain('timingSafeEqual');
    expect(constants.O_NOFOLLOW).toBeTypeOf('number');
  });
});

async function newPrivateParent(): Promise<string> {
  const canonicalTemporaryRoot = await realpath(tmpdir());
  const parent = await mkdtemp(join(canonicalTemporaryRoot, 'parenting-pilot-watermark-'));
  temporaryParents.push(parent);
  await chmod(parent, 0o700);
  return parent;
}

async function uninitializedWatermarkRoot(): Promise<Readonly<{ parent: string; root: string }>> {
  const parent = await newPrivateParent();
  return Object.freeze({
    parent,
    root: join(parent, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME),
  });
}

async function newWatermarkRoot(): Promise<string> {
  const { parent, root } = await uninitializedWatermarkRoot();
  await mkdir(join(parent, 'data'), { mode: 0o700 });
  await initializeLocalPilotOfflinePurgeWatermarkRoot(root, UID, GID);
  await registerBinding(root);
  return root;
}

async function registerBinding(root: string): Promise<LocalPilotPurgeRootBinding> {
  const parent = dirname(root);
  for (const name of ['data'] as const) {
    try {
      await mkdir(join(parent, name), { mode: 0o700 });
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        Object.getOwnPropertyDescriptor(error, 'code')?.value !== 'EEXIST'
      ) {
        throw error;
      }
    }
  }
  await publishLocalPilotOfflineColdArchive({
    archiveRoot: join(parent, 'cold-archive'),
    keyRoot: join(parent, 'cold-archive-key'),
    sourceVolumeReceiptSha256: '1'.repeat(64),
    createdAt: new Date(Date.now() - 1).toISOString(),
    plaintextArchive: ROOT_BINDING_PLAINTEXT,
    uid: UID,
    gid: GID,
  });
  const binding = await createLocalPilotPurgeRootBinding({
    sourceRoot: join(parent, 'data'),
    archiveRoot: join(parent, 'cold-archive'),
    archiveKeyRoot: join(parent, 'cold-archive-key'),
    watermarkRoot: root,
    quarantineRoot: join(parent, 'quarantine'),
    sourceUid: UID,
    sourceGid: GID,
    artifactUid: UID,
    artifactGid: GID,
    sourceVolumeReceiptSha256: '1'.repeat(64),
    stopEvidenceSha256: '2'.repeat(64),
    plaintextArchiveSha256: createHash('sha256').update(ROOT_BINDING_PLAINTEXT).digest('hex'),
  });
  rootBindings.set(root, binding);
  return binding;
}

function bindingFor(root: string): LocalPilotPurgeRootBinding {
  const binding = rootBindings.get(root);
  if (binding === undefined) throw new Error('missing test root binding');
  return binding;
}

async function deletionWatermarkRoot(): Promise<string> {
  const root = await newWatermarkRoot();
  await publishLocalPilotOfflineDeletionWatermark(
    root,
    DELETION_INPUT,
    KEY,
    UID,
    GID,
    bindingFor(root),
  );
  return root;
}

async function completedWatermarkRoot(): Promise<string> {
  const root = await deletionWatermarkRoot();
  await publishLocalPilotOfflinePurgeWatermark(
    root,
    COMPLETED_INPUT,
    KEY,
    UID,
    GID,
    bindingFor(root),
  );
  return root;
}

async function expectCompletedReadFailure(root: string): Promise<void> {
  await expect(
    readLocalPilotOfflinePurgeWatermark(root, COMPLETED_INPUT, KEY, UID, GID, bindingFor(root)),
  ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
}

async function mutateRecord(
  path: string,
  mutate: (record: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await replacePrivateFile(path, Buffer.from(JSON.stringify(mutate(parsed))));
}

async function replacePrivateFile(path: string, bytes: Buffer): Promise<void> {
  await chmod(path, 0o600);
  await writeFile(path, bytes);
  await chmod(path, 0o400);
}

function expectedHmac(
  record: Record<string, unknown>,
  rootBinding: LocalPilotPurgeRootBinding,
): string {
  const unsigned = Object.fromEntries(
    Object.entries(record).filter(([name]) => name !== 'chain_hmac_sha256'),
  );
  return createHmac('sha256', KEY)
    .update(HMAC_DOMAIN)
    .update(ROOT_BINDING_HMAC_DOMAIN)
    .update(Buffer.from(localPilotPurgeRootBindingSha256(rootBinding), 'hex'))
    .update(JSON.stringify(unsigned))
    .digest('hex');
}
