import { constants } from 'node:fs';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { inspect } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createLocalPilotOfflinePurgeFence,
  LOCAL_PILOT_OFFLINE_PURGE_FENCE_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
  LocalPilotOfflinePurgeFenceError,
  type LocalPilotOfflinePurgeFenceInput,
  type LocalPilotPurgeFenceMigrations,
  parseLocalPilotOfflinePurgeFence,
  publishLocalPilotOfflinePurgeFence,
  readLocalPilotOfflinePurgeFence,
  renderLocalPilotOfflinePurgeFence,
} from './offline-purge-fence.js';

const IMAGE_ID = `sha256:${'c'.repeat(64)}`;
const NONCE = 'a'.repeat(64);
const RECEIPT_SHA256 = 'b'.repeat(64);
const MIGRATION_3_SHA256 = '6c63f364bef7d01fac39650d0c43b46ed910a71b32c36fac818157778df6d432';
const MIGRATION_4_SHA256 = '886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e';
const MIGRATION_5_SHA256 = '3a5e6552e35ee9ed90492c1f197b6c999e21dbc13ba5a154d48f42109a641b82';
const MIGRATION_6_SHA256 = '57704b9f370eed2e7cc346cf525885851a2ae7825ac995cabeb9dfa36078e477';
const MIGRATION_7_SHA256 = '745a16e1f442638f7125b8185524a4e9c6fd859e5dbfca73c3add99310736f90';
const MIGRATION_8_SHA256 = '9b063a519220abf8101d6fc42ce836f0426d74f9ffa85ed3692e3d91e754b7d8';
const MIGRATION_9_SHA256 = '250fd7cec19525bd6db3c9a710ff3f4cb02b4fdba4c747c2447a0b8175bd69c0';
const MIGRATION_10_SHA256 = '2da44825a429f45969c16d63310cfa22f4bc650d51085e85f5c764efce0fc633';
const MIGRATION_11_SHA256 = '2bdf15ae409e6bdbd14a12496425e23e1fc54c9c3605c4360347e7a9e24308a3';
const MIGRATION_12_SHA256 = '09f9df371ac854eb9406744a2129ba72bffdd94e1195c961ccb40c71f4225edb';
const MIGRATION_13_SHA256 = 'f6fecf11c5cb64a776cc239904be295b89e791b3087fb97975a28e6ce0714242';
const MIGRATION_14_SHA256 = '17d3c73080b67e980691887ab89cb52f861f5ae0392ef167bfae6963e9ff0d89';
const MIGRATION_15_SHA256 = '199ccc186cd6bb7920ee819e581cbea8dce03850e99a4ba5f7c20efd2054c6da';
const MIGRATION_16_SHA256 = 'd1ad4210d051db9d0f7469b67397f358617969ef6ec9cd2003dca939d5f521c3';
const MIGRATION_17_SHA256 = '3ca14b7cfa9c4fa4eef8c4da4dc1d80d64109e313dc6fe425a67d94ce7805033';
const MIGRATION_23_SHA256 = '7c52dc8784c78502d01bbe69298dd685a395a502fff29f00ba22df98b2bb7075';
const MIGRATION_24_SHA256 = 'b8e16559aac9b393ab70de85320380a77028d1cbd30f2c9a817f77f8ceec4415';
const MIGRATION_25_SHA256 = 'ac14d6f18a62ea4c95bb9f994f13b301ee4aa0842ffd39ffebb8ae607b48520f';
const MIGRATION_26_SHA256 = '631b176a133fc3840b26e81acef410df3022b21562f488ff308b56b93ae32653';
const MIGRATION_27_SHA256 = '3a57583e4c162fa4fef759e73a4590322e6f7a9316b7a18f3cbd85c677888ff1';
const MIGRATION_28_SHA256 = '873e91cb81900a7dcb523c83d314a9de7841dbed500bbd5b75fc046d6189393a';
const MIGRATION_29_SHA256 = '5d271270e21dc4e0d12efb13713f7ef5ac3ac081aef832e82bb1a24c558bcada';
const MIGRATION_30_SHA256 = '3fb380aa3e22aa231d8d9accdaefa95bfee709a608f6fbe1efc45a0d721bd18f';
const MIGRATION_31_SHA256 = '28dda2a36e4c80eff99e20e7eac29af5e629e6de2789866e2d836ee1b491ddb4';
const MIGRATION_32_SHA256 = '031a3e157a24176a94a7de6ab5e20595df7b8c0c2d54555a900162cc7971d5c7';
const MIGRATION_33_SHA256 = 'c2897cee7f92302c5678a907e83ddc0a5c1857b7c08beafa0934c9c3c990a115';
const MIGRATION_34_SHA256 = '163797cb54d1579c551ccd8232161148ca589800cbb7a55ecdf1204a143ea930';
const MIGRATION_35_SHA256 = 'd3c0d7ee2873bfdd8f49fb3bcc64b5e1d56914f2e2e9ef375922ffb62a8baf77';
const MIGRATION_36_SHA256 = 'dcca9d4c4b42bc44b6712cd94ffa6baf409d4f4adf77e68ad54e740a5eed404b';
const MIGRATION_22_SHA256 = '29254f4312730ca72249012e97c2a6e34426ebe25aca636ac323c8e9078ba1cb';
const MIGRATION_21_SHA256 = '37c236aa586703e1f5745719f4bfad5e78f050d8e5c206ee1ebac1a1c9eb18ce';
const MIGRATION_20_SHA256 = 'd6af9da35dc656c7a0b2d2cc065499d2690da612f1d42a01185248661d29cf2c';
const MIGRATION_19_SHA256 = '7cffebd0ccbe994ba634960ad170d9f5b5f40d89111cd91c8a4661f44787e5b3';
const MIGRATION_18_SHA256 = 'e556de01a918ed67608dad741bf36f7338e4419fd2bf811ea631bb2cd3b15c51';
const REQUEST_ID = '00000000-0000-7000-8000-000000000099';
const STOPPED_AT = '2026-09-01T01:02:03.004Z';
const UID = process.geteuid?.() ?? process.getuid?.() ?? 0;
const GID = process.getegid?.() ?? process.getgid?.() ?? 0;
const MIGRATIONS: LocalPilotPurgeFenceMigrations = Object.freeze([
  Object.freeze({
    name: '0001_local_pilot_rls_contract.up.sql',
    sha256: '645e538a7ea6356b3283ac2d1e6421722a9a6b98befc324f050c157b58958fd7',
  }),
  Object.freeze({
    name: '0002_local_pilot_deletion_stop_use.up.sql',
    sha256: 'c40e9f5e091bedeed9a722e32ab48b8b7d9c941e7662217c5ef2985532b7d3ae',
  }),
  Object.freeze({
    name: '0003_local_pilot_purge_restore.up.sql',
    sha256: MIGRATION_3_SHA256,
  }),
  Object.freeze({
    name: '0004_local_pilot_child_profiles.up.sql',
    sha256: MIGRATION_4_SHA256,
  }),
  Object.freeze({
    name: '0005_local_pilot_conversations.up.sql',
    sha256: MIGRATION_5_SHA256,
  }),
  Object.freeze({
    name: '0006_local_pilot_child_profile_lifecycle.up.sql',
    sha256: MIGRATION_6_SHA256,
  }),
  Object.freeze({
    name: '0007_local_pilot_conversation_row_lock_privilege.up.sql',
    sha256: MIGRATION_7_SHA256,
  }),
  Object.freeze({
    name: '0008_local_pilot_asq3_reports.up.sql',
    sha256: MIGRATION_8_SHA256,
  }),
  Object.freeze({
    name: '0009_local_pilot_asq3_guided_workflow.up.sql',
    sha256: MIGRATION_9_SHA256,
  }),
  Object.freeze({
    name: '0010_local_pilot_structured_document_kinds.up.sql',
    sha256: MIGRATION_10_SHA256,
  }),
  Object.freeze({
    name: '0011_local_pilot_asq3_report_deletion.up.sql',
    sha256: MIGRATION_11_SHA256,
  }),
  Object.freeze({
    name: '0012_local_pilot_child_toys_and_books.up.sql',
    sha256: MIGRATION_12_SHA256,
  }),
  Object.freeze({
    name: '0013_local_pilot_child_resource_owner_privileges.up.sql',
    sha256: MIGRATION_13_SHA256,
  }),
  Object.freeze({
    name: '0014_local_pilot_health_exam_deletion.up.sql',
    sha256: MIGRATION_14_SHA256,
  }),
  Object.freeze({
    name: '0015_local_pilot_presentation_failure_code.up.sql',
    sha256: MIGRATION_15_SHA256,
  }),
  Object.freeze({
    name: '0016_local_pilot_child_growth_journals.up.sql',
    sha256: MIGRATION_16_SHA256,
  }),
  Object.freeze({
    name: '0017_local_pilot_structured_document_lineage.up.sql',
    sha256: MIGRATION_17_SHA256,
  }),
  Object.freeze({
    name: '0018_local_pilot_review_work_items.up.sql',
    sha256: MIGRATION_18_SHA256,
  }),
  Object.freeze({
    name: '0019_local_pilot_member_authority.up.sql',
    sha256: MIGRATION_19_SHA256,
  }),
  Object.freeze({
    name: '0020_local_pilot_report_authority.up.sql',
    sha256: MIGRATION_20_SHA256,
  }),
  Object.freeze({
    name: '0021_local_pilot_growth_authority.up.sql',
    sha256: MIGRATION_21_SHA256,
  }),
  Object.freeze({
    name: '0022_local_pilot_member_governance.up.sql',
    sha256: MIGRATION_22_SHA256,
  }),
  Object.freeze({
    name: '0023_local_pilot_member_accounts.up.sql',
    sha256: MIGRATION_23_SHA256,
  }),
  Object.freeze({
    name: '0024_local_pilot_account_claims.up.sql',
    sha256: MIGRATION_24_SHA256,
  }),
  Object.freeze({
    name: '0025_local_pilot_web_passkeys.up.sql',
    sha256: MIGRATION_25_SHA256,
  }),
  Object.freeze({
    name: '0026_local_pilot_admin_conversation_review.up.sql',
    sha256: MIGRATION_26_SHA256,
  }),
  Object.freeze({
    name: '0027_local_pilot_web_account_recovery.up.sql',
    sha256: MIGRATION_27_SHA256,
  }),
  Object.freeze({
    name: '0028_local_pilot_report_source_locations.up.sql',
    sha256: MIGRATION_28_SHA256,
  }),
  Object.freeze({
    name: '0029_local_pilot_report_object_writes.up.sql',
    sha256: MIGRATION_29_SHA256,
  }),
  Object.freeze({
    name: '0030_local_pilot_knowledge_catalog.up.sql',
    sha256: MIGRATION_30_SHA256,
  }),
  Object.freeze({
    name: '0031_local_pilot_background_jobs.up.sql',
    sha256: MIGRATION_31_SHA256,
  }),
  Object.freeze({
    name: '0032_local_pilot_report_uploads.up.sql',
    sha256: MIGRATION_32_SHA256,
  }),
  Object.freeze({
    name: '0033_local_pilot_report_review.up.sql',
    sha256: MIGRATION_33_SHA256,
  }),
  Object.freeze({
    name: '0034_local_pilot_push_subscriptions.up.sql',
    sha256: MIGRATION_34_SHA256,
  }),
  Object.freeze({
    name: '0035_local_pilot_push_dispatch.up.sql',
    sha256: MIGRATION_35_SHA256,
  }),
  Object.freeze({
    name: '0036_local_pilot_web_rate_limit.up.sql',
    sha256: MIGRATION_36_SHA256,
  }),
]);
const INPUT: LocalPilotOfflinePurgeFenceInput = Object.freeze({
  initializerImageId: IMAGE_ID,
  initializationNonce: NONCE,
  receiptSha256: RECEIPT_SHA256,
  migrations: MIGRATIONS,
  requestId: REQUEST_ID,
  stoppedAt: STOPPED_AT,
});
const CANONICAL =
  '{"contract":"local-pilot-synthetic-purge-fence-v1",' +
  '"profile":"local-pilot-synthetic-https-v1",' +
  `"initializerImageId":"${IMAGE_ID}",` +
  `"initializationNonce":"${NONCE}",` +
  `"receiptSha256":"${RECEIPT_SHA256}",` +
  '"migrations":[{"name":"0001_local_pilot_rls_contract.up.sql",' +
  '"sha256":"645e538a7ea6356b3283ac2d1e6421722a9a6b98befc324f050c157b58958fd7"},' +
  '{"name":"0002_local_pilot_deletion_stop_use.up.sql",' +
  '"sha256":"c40e9f5e091bedeed9a722e32ab48b8b7d9c941e7662217c5ef2985532b7d3ae"},' +
  '{"name":"0003_local_pilot_purge_restore.up.sql",' +
  `"sha256":"${MIGRATION_3_SHA256}"},` +
  '{"name":"0004_local_pilot_child_profiles.up.sql",' +
  `"sha256":"${MIGRATION_4_SHA256}"},` +
  '{"name":"0005_local_pilot_conversations.up.sql",' +
  `"sha256":"${MIGRATION_5_SHA256}"},` +
  '{"name":"0006_local_pilot_child_profile_lifecycle.up.sql",' +
  `"sha256":"${MIGRATION_6_SHA256}"},` +
  '{"name":"0007_local_pilot_conversation_row_lock_privilege.up.sql",' +
  `"sha256":"${MIGRATION_7_SHA256}"},` +
  '{"name":"0008_local_pilot_asq3_reports.up.sql",' +
  `"sha256":"${MIGRATION_8_SHA256}"},` +
  '{"name":"0009_local_pilot_asq3_guided_workflow.up.sql",' +
  `"sha256":"${MIGRATION_9_SHA256}"},` +
  '{"name":"0010_local_pilot_structured_document_kinds.up.sql",' +
  `"sha256":"${MIGRATION_10_SHA256}"},` +
  '{"name":"0011_local_pilot_asq3_report_deletion.up.sql",' +
  `"sha256":"${MIGRATION_11_SHA256}"},` +
  '{"name":"0012_local_pilot_child_toys_and_books.up.sql",' +
  `"sha256":"${MIGRATION_12_SHA256}"},` +
  '{"name":"0013_local_pilot_child_resource_owner_privileges.up.sql",' +
  `"sha256":"${MIGRATION_13_SHA256}"},` +
  '{"name":"0014_local_pilot_health_exam_deletion.up.sql",' +
  `"sha256":"${MIGRATION_14_SHA256}"},` +
  '{"name":"0015_local_pilot_presentation_failure_code.up.sql",' +
  `"sha256":"${MIGRATION_15_SHA256}"},` +
  '{"name":"0016_local_pilot_child_growth_journals.up.sql",' +
  `"sha256":"${MIGRATION_16_SHA256}"},` +
  '{"name":"0017_local_pilot_structured_document_lineage.up.sql",' +
  `"sha256":"${MIGRATION_17_SHA256}"},` +
  '{"name":"0018_local_pilot_review_work_items.up.sql",' +
  `"sha256":"${MIGRATION_18_SHA256}"},` +
  '{"name":"0019_local_pilot_member_authority.up.sql",' +
  `"sha256":"${MIGRATION_19_SHA256}"},` +
  '{"name":"0020_local_pilot_report_authority.up.sql",' +
  `"sha256":"${MIGRATION_20_SHA256}"},` +
  '{"name":"0021_local_pilot_growth_authority.up.sql",' +
  `"sha256":"${MIGRATION_21_SHA256}"},` +
  '{"name":"0022_local_pilot_member_governance.up.sql",' +
  `"sha256":"${MIGRATION_22_SHA256}"},` +
  '{"name":"0023_local_pilot_member_accounts.up.sql",' +
  `"sha256":"${MIGRATION_23_SHA256}"},` +
  '{"name":"0024_local_pilot_account_claims.up.sql",' +
  `"sha256":"${MIGRATION_24_SHA256}"},` +
  '{"name":"0025_local_pilot_web_passkeys.up.sql",' +
  `"sha256":"${MIGRATION_25_SHA256}"},` +
  '{"name":"0026_local_pilot_admin_conversation_review.up.sql",' +
  `"sha256":"${MIGRATION_26_SHA256}"},` +
  '{"name":"0027_local_pilot_web_account_recovery.up.sql",' +
  `"sha256":"${MIGRATION_27_SHA256}"},` +
  '{"name":"0028_local_pilot_report_source_locations.up.sql",' +
  `"sha256":"${MIGRATION_28_SHA256}"},` +
  '{"name":"0029_local_pilot_report_object_writes.up.sql",' +
  `"sha256":"${MIGRATION_29_SHA256}"},` +
  '{"name":"0030_local_pilot_knowledge_catalog.up.sql",' +
  `"sha256":"${MIGRATION_30_SHA256}"},` +
  '{"name":"0031_local_pilot_background_jobs.up.sql",' +
  `"sha256":"${MIGRATION_31_SHA256}"},` +
  '{"name":"0032_local_pilot_report_uploads.up.sql",' +
  `"sha256":"${MIGRATION_32_SHA256}"},` +
  '{"name":"0033_local_pilot_report_review.up.sql",' +
  `"sha256":"${MIGRATION_33_SHA256}"},` +
  '{"name":"0034_local_pilot_push_subscriptions.up.sql",' +
  `"sha256":"${MIGRATION_34_SHA256}"},` +
  '{"name":"0035_local_pilot_push_dispatch.up.sql",' +
  `"sha256":"${MIGRATION_35_SHA256}"},` +
  '{"name":"0036_local_pilot_web_rate_limit.up.sql",' +
  `"sha256":"${MIGRATION_36_SHA256}"}],` +
  '"principals":{"householdId":"00000000-0000-7000-8000-000000000041",' +
  '"husbandMemberId":"00000000-0000-7000-8000-000000000042",' +
  '"wifeMemberId":"00000000-0000-7000-8000-000000000043"},' +
  `"requestId":"${REQUEST_ID}",` +
  '"stopUseEpoch":1,' +
  `"stoppedAt":"${STOPPED_AT}",` +
  '"targetStatus":"active_payload_purged"}';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('offline purge target-state fence contract', () => {
  it('renders and parses one exact immutable canonical shape', () => {
    expect(renderLocalPilotOfflinePurgeFence(INPUT)).toBe(CANONICAL);
    expect(createLocalPilotOfflinePurgeFence(INPUT)).toEqual(JSON.parse(CANONICAL));
    expect(parseLocalPilotOfflinePurgeFence(CANONICAL, INPUT)).toEqual(JSON.parse(CANONICAL));
    expect(Object.isFrozen(createLocalPilotOfflinePurgeFence(INPUT))).toBe(true);
    expect(Object.isFrozen(createLocalPilotOfflinePurgeFence(INPUT).migrations)).toBe(true);
    expect(Object.isFrozen(createLocalPilotOfflinePurgeFence(INPUT).principals)).toBe(true);
  });

  it('requires exact 0001 through 0036 evidence', () => {
    for (const migrations of [
      INPUT.migrations.slice(0, 3),
      [...INPUT.migrations, INPUT.migrations[3]],
      INPUT.migrations.toReversed(),
      INPUT.migrations.map((entry, index) =>
        index === 3 ? { ...entry, name: '0004_unknown.up.sql' } : entry,
      ),
      INPUT.migrations.map((entry, index) =>
        index === 3 ? { ...entry, sha256: 'not-ready' } : entry,
      ),
      INPUT.migrations.map((entry, index) =>
        index === 1 ? { ...entry, sha256: 'e'.repeat(64) } : entry,
      ),
    ]) {
      expect(() =>
        renderLocalPilotOfflinePurgeFence({
          ...INPUT,
          migrations,
        } as unknown as LocalPilotOfflinePurgeFenceInput),
      ).toThrow(LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED);
    }
  });

  it('rejects noncanonical JSON, identity, epoch, status, timestamp and UUIDv7 input', () => {
    const parsed = JSON.parse(CANONICAL) as Record<string, unknown>;
    const reordered = JSON.stringify(Object.fromEntries(Object.entries(parsed).toReversed()));
    for (const malformed of [
      `${CANONICAL}\n`,
      `${CANONICAL}\r`,
      CANONICAL.replace('{"contract":', '{"extra":true,"contract":'),
      CANONICAL.replace('"stopUseEpoch":1', '"stopUseEpoch":2'),
      CANONICAL.replace('active_payload_purged', 'deleting'),
      CANONICAL.replace(REQUEST_ID, '00000000-0000-6000-8000-000000000099'),
      CANONICAL.replace(STOPPED_AT, '2026-09-01T01:02:03Z'),
      CANONICAL.replace(
        '00000000-0000-7000-8000-000000000041',
        '00000000-0000-7000-8000-000000000044',
      ),
      reordered,
    ]) {
      expect(() => parseLocalPilotOfflinePurgeFence(malformed, INPUT)).toThrow(
        LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
      );
    }
    for (const changed of [
      { ...INPUT, initializerImageId: `sha256:${'C'.repeat(64)}` },
      { ...INPUT, initializationNonce: `${NONCE}\n` },
      { ...INPUT, receiptSha256: 'f'.repeat(63) },
      { ...INPUT, requestId: '00000000-0000-6000-8000-000000000099' },
      { ...INPUT, stoppedAt: '2026-09-01T01:02:03Z' },
    ]) {
      expect(() => renderLocalPilotOfflinePurgeFence(changed)).toThrow(
        LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
      );
    }
  });

  it('publishes one no-replace 0400 file and reads it through stable metadata', async () => {
    const { root, path } = await privateRoot();
    const published = await publishLocalPilotOfflinePurgeFence(path, INPUT, UID, GID);
    const stats = await lstat(path, { bigint: true });

    expect(published).toEqual(JSON.parse(CANONICAL));
    expect(await readFile(path, 'utf8')).toBe(CANONICAL);
    expect(stats.isFile()).toBe(true);
    expect(stats.isSymbolicLink()).toBe(false);
    expect(stats.uid).toBe(BigInt(UID));
    expect(stats.gid).toBe(BigInt(GID));
    expect(stats.nlink).toBe(1n);
    expect(stats.mode & 0o7777n).toBe(0o400n);
    expect(await readLocalPilotOfflinePurgeFence(path, INPUT, UID, GID)).toEqual(
      JSON.parse(CANONICAL),
    );
    expect((await lstat(root, { bigint: true })).mode & 0o7777n).toBe(0o700n);
  });

  it('never overwrites an existing file or symbolic link', async () => {
    const first = await privateRoot();
    await publishLocalPilotOfflinePurgeFence(first.path, INPUT, UID, GID);
    await expect(
      publishLocalPilotOfflinePurgeFence(
        first.path,
        { ...INPUT, stoppedAt: '2026-09-02T00:00:00.000Z' },
        UID,
        GID,
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED);
    expect(await readFile(first.path, 'utf8')).toBe(CANONICAL);

    const second = await privateRoot();
    const other = join(second.root, 'other');
    await writeFile(other, 'do-not-follow', { mode: 0o400 });
    await symlink(other, second.path);
    await expect(publishLocalPilotOfflinePurgeFence(second.path, INPUT, UID, GID)).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
    );
    expect(await readFile(other, 'utf8')).toBe('do-not-follow');
  });

  it('fails stable reads for tampering, links, broad modes and owner mismatch', async () => {
    const tampered = await privateRoot();
    await publishLocalPilotOfflinePurgeFence(tampered.path, INPUT, UID, GID);
    await chmod(tampered.path, 0o600);
    await writeFile(tampered.path, `${CANONICAL}\n`);
    await chmod(tampered.path, 0o400);
    await expect(readLocalPilotOfflinePurgeFence(tampered.path, INPUT, UID, GID)).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
    );

    const linked = await privateRoot();
    await publishLocalPilotOfflinePurgeFence(linked.path, INPUT, UID, GID);
    await link(linked.path, join(linked.root, 'second-link'));
    await expect(readLocalPilotOfflinePurgeFence(linked.path, INPUT, UID, GID)).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
    );

    const broad = await privateRoot();
    await publishLocalPilotOfflinePurgeFence(broad.path, INPUT, UID, GID);
    await chmod(broad.path, 0o600);
    await expect(readLocalPilotOfflinePurgeFence(broad.path, INPUT, UID, GID)).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
    );

    const wrongOwner = await privateRoot();
    await expect(
      publishLocalPilotOfflinePurgeFence(wrongOwner.path, INPUT, UID + 1, GID),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED);
  });

  it('rejects noncanonical paths, broad parent permissions and symlinked parents', async () => {
    const invalid = await privateRoot();
    await chmod(invalid.root, 0o750);
    await expect(publishLocalPilotOfflinePurgeFence(invalid.path, INPUT, UID, GID)).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED,
    );

    const parent = await privateRoot();
    const realDirectory = join(parent.root, 'real');
    const linkedDirectory = join(parent.root, 'linked');
    await mkdir(realDirectory, { mode: 0o700 });
    await symlink(realDirectory, linkedDirectory);
    await expect(
      publishLocalPilotOfflinePurgeFence(
        join(linkedDirectory, LOCAL_PILOT_OFFLINE_PURGE_FENCE_BASENAME),
        INPUT,
        UID,
        GID,
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED);
    await expect(
      publishLocalPilotOfflinePurgeFence(join(parent.root, 'other-name.json'), INPUT, UID, GID),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED);
  });

  it('uses fixed disclosure-safe public errors and explicit no-follow/fsync primitives', async () => {
    const { path } = await privateRoot();
    let observed: unknown;
    try {
      await readLocalPilotOfflinePurgeFence(path, INPUT, UID, GID);
    } catch (error) {
      observed = error;
    }
    expect(observed).toBeInstanceOf(LocalPilotOfflinePurgeFenceError);
    expect(String(observed)).toBe(
      'LocalPilotOfflinePurgeFenceError: LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED',
    );
    expect(JSON.stringify(observed)).toBe(
      '{"name":"LocalPilotOfflinePurgeFenceError","code":"LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED"}',
    );
    expect(inspect(observed)).not.toContain(path);
    expect(inspect(observed)).not.toContain(REQUEST_ID);

    const source = await readFile(new URL('./offline-purge-fence.ts', import.meta.url), 'utf8');
    expect(source).toContain('constants.O_EXCL | constants.O_NOFOLLOW');
    expect(source).toContain('constants.O_RDONLY | constants.O_NOFOLLOW');
    expect(source).toContain('await handle.sync()');
    expect(source).toContain('await directory.handle.sync()');
    expect(constants.O_NOFOLLOW).toBeTypeOf('number');
  });
});

async function privateRoot(): Promise<Readonly<{ root: string; path: string }>> {
  const canonicalTemporaryRoot = await realpath(tmpdir());
  const root = await mkdtemp(join(canonicalTemporaryRoot, 'parenting-pilot-purge-fence-'));
  roots.push(root);
  await chmod(root, 0o700);
  return Object.freeze({ root, path: join(root, LOCAL_PILOT_OFFLINE_PURGE_FENCE_BASENAME) });
}
