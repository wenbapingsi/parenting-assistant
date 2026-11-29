import { createHash } from 'node:crypto';
import { posix } from 'node:path';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

export const LOCAL_PILOT_OFFLINE_INIT_IMAGE =
  'parenting-assistant-local-pilot-init:synthetic-v1' as const;
export const LOCAL_PILOT_OFFLINE_INIT_CONTRACT = 'local-pilot-synthetic-v1' as const;
export const LOCAL_PILOT_OFFLINE_OUTPUT_CONTRACT = 'local-pilot-synthetic-output-v1' as const;
export const LOCAL_PILOT_OFFLINE_RECEIPT_CONTRACT =
  'local-pilot-synthetic-initialization-receipt-v1' as const;
export const LOCAL_PILOT_POSTGRESQL_VOLUME_NAME =
  'parenting-assistant-local-pilot-postgresql-data-v1' as const;
export const LOCAL_PILOT_MIGRATIONS = Object.freeze([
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
    sha256: '6c63f364bef7d01fac39650d0c43b46ed910a71b32c36fac818157778df6d432',
  }),
  Object.freeze({
    name: '0004_local_pilot_child_profiles.up.sql',
    sha256: '886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e',
  }),
  Object.freeze({
    name: '0005_local_pilot_conversations.up.sql',
    sha256: '3a5e6552e35ee9ed90492c1f197b6c999e21dbc13ba5a154d48f42109a641b82',
  }),
  Object.freeze({
    name: '0006_local_pilot_child_profile_lifecycle.up.sql',
    sha256: '57704b9f370eed2e7cc346cf525885851a2ae7825ac995cabeb9dfa36078e477',
  }),
  Object.freeze({
    name: '0007_local_pilot_conversation_row_lock_privilege.up.sql',
    sha256: '745a16e1f442638f7125b8185524a4e9c6fd859e5dbfca73c3add99310736f90',
  }),
  Object.freeze({
    name: '0008_local_pilot_asq3_reports.up.sql',
    sha256: '9b063a519220abf8101d6fc42ce836f0426d74f9ffa85ed3692e3d91e754b7d8',
  }),
  Object.freeze({
    name: '0009_local_pilot_asq3_guided_workflow.up.sql',
    sha256: '250fd7cec19525bd6db3c9a710ff3f4cb02b4fdba4c747c2447a0b8175bd69c0',
  }),
  Object.freeze({
    name: '0010_local_pilot_structured_document_kinds.up.sql',
    sha256: '2da44825a429f45969c16d63310cfa22f4bc650d51085e85f5c764efce0fc633',
  }),
  Object.freeze({
    name: '0011_local_pilot_asq3_report_deletion.up.sql',
    sha256: '2bdf15ae409e6bdbd14a12496425e23e1fc54c9c3605c4360347e7a9e24308a3',
  }),
  Object.freeze({
    name: '0012_local_pilot_child_toys_and_books.up.sql',
    sha256: '09f9df371ac854eb9406744a2129ba72bffdd94e1195c961ccb40c71f4225edb',
  }),
  Object.freeze({
    name: '0013_local_pilot_child_resource_owner_privileges.up.sql',
    sha256: 'f6fecf11c5cb64a776cc239904be295b89e791b3087fb97975a28e6ce0714242',
  }),
  Object.freeze({
    name: '0014_local_pilot_health_exam_deletion.up.sql',
    sha256: '17d3c73080b67e980691887ab89cb52f861f5ae0392ef167bfae6963e9ff0d89',
  }),
  Object.freeze({
    name: '0015_local_pilot_presentation_failure_code.up.sql',
    sha256: '199ccc186cd6bb7920ee819e581cbea8dce03850e99a4ba5f7c20efd2054c6da',
  }),
  Object.freeze({
    name: '0016_local_pilot_child_growth_journals.up.sql',
    sha256: 'd1ad4210d051db9d0f7469b67397f358617969ef6ec9cd2003dca939d5f521c3',
  }),
  Object.freeze({
    name: '0017_local_pilot_structured_document_lineage.up.sql',
    sha256: '3ca14b7cfa9c4fa4eef8c4da4dc1d80d64109e313dc6fe425a67d94ce7805033',
  }),
  Object.freeze({
    name: '0018_local_pilot_review_work_items.up.sql',
    sha256: 'e556de01a918ed67608dad741bf36f7338e4419fd2bf811ea631bb2cd3b15c51',
  }),
  Object.freeze({
    name: '0019_local_pilot_member_authority.up.sql',
    sha256: '7cffebd0ccbe994ba634960ad170d9f5b5f40d89111cd91c8a4661f44787e5b3',
  }),
  Object.freeze({
    name: '0020_local_pilot_report_authority.up.sql',
    sha256: 'd6af9da35dc656c7a0b2d2cc065499d2690da612f1d42a01185248661d29cf2c',
  }),
  Object.freeze({
    name: '0021_local_pilot_growth_authority.up.sql',
    sha256: '37c236aa586703e1f5745719f4bfad5e78f050d8e5c206ee1ebac1a1c9eb18ce',
  }),
  Object.freeze({
    name: '0022_local_pilot_member_governance.up.sql',
    sha256: '29254f4312730ca72249012e97c2a6e34426ebe25aca636ac323c8e9078ba1cb',
  }),
  Object.freeze({
    name: '0023_local_pilot_member_accounts.up.sql',
    sha256: '7c52dc8784c78502d01bbe69298dd685a395a502fff29f00ba22df98b2bb7075',
  }),
  Object.freeze({
    name: '0024_local_pilot_account_claims.up.sql',
    sha256: 'b8e16559aac9b393ab70de85320380a77028d1cbd30f2c9a817f77f8ceec4415',
  }),
  Object.freeze({
    name: '0025_local_pilot_web_passkeys.up.sql',
    sha256: 'ac14d6f18a62ea4c95bb9f994f13b301ee4aa0842ffd39ffebb8ae607b48520f',
  }),
  Object.freeze({
    name: '0026_local_pilot_admin_conversation_review.up.sql',
    sha256: '631b176a133fc3840b26e81acef410df3022b21562f488ff308b56b93ae32653',
  }),
  Object.freeze({
    name: '0027_local_pilot_web_account_recovery.up.sql',
    sha256: '3a57583e4c162fa4fef759e73a4590322e6f7a9316b7a18f3cbd85c677888ff1',
  }),
  Object.freeze({
    name: '0028_local_pilot_report_source_locations.up.sql',
    sha256: '873e91cb81900a7dcb523c83d314a9de7841dbed500bbd5b75fc046d6189393a',
  }),
  Object.freeze({
    name: '0029_local_pilot_report_object_writes.up.sql',
    sha256: '5d271270e21dc4e0d12efb13713f7ef5ac3ac081aef832e82bb1a24c558bcada',
  }),
  Object.freeze({
    name: '0030_local_pilot_knowledge_catalog.up.sql',
    sha256: '3fb380aa3e22aa231d8d9accdaefa95bfee709a608f6fbe1efc45a0d721bd18f',
  }),
  Object.freeze({
    name: '0031_local_pilot_background_jobs.up.sql',
    sha256: '28dda2a36e4c80eff99e20e7eac29af5e629e6de2789866e2d836ee1b491ddb4',
  }),
  Object.freeze({
    name: '0032_local_pilot_report_uploads.up.sql',
    sha256: '031a3e157a24176a94a7de6ab5e20595df7b8c0c2d54555a900162cc7971d5c7',
  }),
  Object.freeze({
    name: '0033_local_pilot_report_review.up.sql',
    sha256: 'c2897cee7f92302c5678a907e83ddc0a5c1857b7c08beafa0934c9c3c990a115',
  }),
  Object.freeze({
    name: '0034_local_pilot_push_subscriptions.up.sql',
    sha256: '163797cb54d1579c551ccd8232161148ca589800cbb7a55ecdf1204a143ea930',
  }),
  Object.freeze({
    name: '0035_local_pilot_push_dispatch.up.sql',
    sha256: 'd3c0d7ee2873bfdd8f49fb3bcc64b5e1d56914f2e2e9ef375922ffb62a8baf77',
  }),
  Object.freeze({
    name: '0036_local_pilot_web_rate_limit.up.sql',
    sha256: 'dcca9d4c4b42bc44b6712cd94ffa6baf409d4f4adf77e68ad54e740a5eed404b',
  }),
] as const);
export const LOCAL_PILOT_PGDATA_COMPLETION_BASENAME = 'PA_LOCAL_PILOT_SYNTHETIC_V1' as const;
export const LOCAL_PILOT_OFFLINE_OUTPUT_COMPLETE_BASENAME = 'COMPLETE' as const;
export const LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES = 76 as const;
export const LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256 =
  'cd13bc626fbd0273256ca91d1f3034ac9b14c35e26f68c9462a732d28ed2bce3' as const;
export const LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES = 496 as const;
export const LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256 =
  'efe1c866a207e1279c6daa2281913504ce03c66856c7df13776d9f3242f7fef0' as const;

export const LOCAL_PILOT_OFFLINE_INIT_OK = 'LOCAL_PILOT_OFFLINE_INIT_OK' as const;
export const LOCAL_PILOT_OFFLINE_MARKER_OK = 'LOCAL_PILOT_OFFLINE_MARKER_OK' as const;
export const LOCAL_PILOT_OFFLINE_INIT_FAILED = 'LOCAL_PILOT_OFFLINE_INIT_FAILED' as const;

const NONCE_PATTERN = /^[a-f0-9]{64}$/u;
const IMAGE_ID_PATTERN = /^sha256:[a-f0-9]{64}$/u;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const RECEIPT_KEYS = [
  'contract',
  'profile',
  'initializerImageId',
  'initializationNonce',
  'volumeName',
  'migrations',
  'principals',
  'proofs',
] as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;

export type LocalPilotOfflineReceipt = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_RECEIPT_CONTRACT;
  profile: typeof PROFILE.profile;
  initializerImageId: string;
  initializationNonce: string;
  volumeName: typeof LOCAL_PILOT_POSTGRESQL_VOLUME_NAME;
  migrations: typeof LOCAL_PILOT_MIGRATIONS;
  principals: Readonly<{
    householdId: typeof PROFILE.principals.householdId;
    husbandMemberId: typeof PROFILE.principals.husbandMemberId;
    wifeMemberId: typeof PROFILE.principals.wifeMemberId;
  }>;
  proofs: Readonly<{
    husband: Readonly<{ expiresAt: string }>;
    husbandUnused: Readonly<{ expiresAt: string }>;
    wife: Readonly<{ expiresAt: string }>;
  }>;
}>;

export function assertLocalPilotInitializationNonce(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !matchesEntirePattern(NONCE_PATTERN, value)) fail();
}

export function assertLocalPilotInitializerImageId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !matchesEntirePattern(IMAGE_ID_PATTERN, value)) fail();
}

export function isExactLocalPilotRootBindOwnership(
  observedUid: unknown,
  observedGid: unknown,
  requestedUid: unknown,
  requestedGid: unknown,
): boolean {
  if (
    typeof observedUid !== 'bigint' ||
    typeof observedGid !== 'bigint' ||
    typeof requestedUid !== 'number' ||
    typeof requestedGid !== 'number' ||
    !Number.isSafeInteger(requestedUid) ||
    !Number.isSafeInteger(requestedGid) ||
    requestedUid < 1 ||
    requestedGid < 1
  ) {
    return false;
  }
  return (
    (observedUid === BigInt(requestedUid) && observedGid === BigInt(requestedGid)) ||
    (observedUid === 0n && observedGid === 0n)
  );
}

export function isExactLocalPilotRootBindPath(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    value.endsWith('/') ||
    posix.normalize(value) !== value
  ) {
    return false;
  }
  return (
    value === '/output' ||
    value.startsWith('/output/') ||
    value === '/published' ||
    value.startsWith('/published/')
  );
}

export function createLocalPilotOfflineReceipt(
  initializerImageId: string,
  initializationNonce: string,
  husbandExpiresAt: string,
  husbandUnusedExpiresAt: string,
  wifeExpiresAt: string,
): LocalPilotOfflineReceipt {
  assertLocalPilotInitializerImageId(initializerImageId);
  assertLocalPilotInitializationNonce(initializationNonce);
  assertCanonicalFutureProofInstant(husbandExpiresAt);
  assertCanonicalFutureProofInstant(husbandUnusedExpiresAt);
  assertCanonicalFutureProofInstant(wifeExpiresAt);
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_RECEIPT_CONTRACT,
    profile: PROFILE.profile,
    initializerImageId,
    initializationNonce,
    volumeName: LOCAL_PILOT_POSTGRESQL_VOLUME_NAME,
    migrations: LOCAL_PILOT_MIGRATIONS,
    principals: Object.freeze({
      householdId: PROFILE.principals.householdId,
      husbandMemberId: PROFILE.principals.husbandMemberId,
      wifeMemberId: PROFILE.principals.wifeMemberId,
    }),
    proofs: Object.freeze({
      husband: Object.freeze({ expiresAt: husbandExpiresAt }),
      husbandUnused: Object.freeze({ expiresAt: husbandUnusedExpiresAt }),
      wife: Object.freeze({ expiresAt: wifeExpiresAt }),
    }),
  });
}

export function parseLocalPilotOfflineReceipt(
  source: string,
  expectedImageId: string,
  expectedNonce: string,
): LocalPilotOfflineReceipt {
  assertLocalPilotInitializerImageId(expectedImageId);
  assertLocalPilotInitializationNonce(expectedNonce);
  let parsed: unknown;
  try {
    parsed = JSON.parse(source) as unknown;
  } catch {
    return fail();
  }
  if (!isExactRecord(parsed, RECEIPT_KEYS) || JSON.stringify(parsed) !== source) fail();
  const migrations = parsed['migrations'];
  const principals = parsed['principals'];
  const proofs = parsed['proofs'];
  if (
    parsed['contract'] !== LOCAL_PILOT_OFFLINE_RECEIPT_CONTRACT ||
    parsed['profile'] !== PROFILE.profile ||
    parsed['initializerImageId'] !== expectedImageId ||
    parsed['initializationNonce'] !== expectedNonce ||
    parsed['volumeName'] !== LOCAL_PILOT_POSTGRESQL_VOLUME_NAME ||
    !isExactMigrationLedger(migrations) ||
    !isExactRecord(principals, ['householdId', 'husbandMemberId', 'wifeMemberId']) ||
    principals['householdId'] !== PROFILE.principals.householdId ||
    principals['husbandMemberId'] !== PROFILE.principals.husbandMemberId ||
    principals['wifeMemberId'] !== PROFILE.principals.wifeMemberId ||
    !isExactRecord(proofs, ['husband', 'husbandUnused', 'wife']) ||
    !isExactRecord(proofs['husband'], ['expiresAt']) ||
    !isExactRecord(proofs['husbandUnused'], ['expiresAt']) ||
    !isExactRecord(proofs['wife'], ['expiresAt'])
  ) {
    fail();
  }
  const husbandExpiresAt = proofs['husband']['expiresAt'];
  const husbandUnusedExpiresAt = proofs['husbandUnused']['expiresAt'];
  const wifeExpiresAt = proofs['wife']['expiresAt'];
  assertCanonicalFutureProofInstant(husbandExpiresAt);
  assertCanonicalFutureProofInstant(husbandUnusedExpiresAt);
  assertCanonicalFutureProofInstant(wifeExpiresAt);
  return createLocalPilotOfflineReceipt(
    expectedImageId,
    expectedNonce,
    husbandExpiresAt,
    husbandUnusedExpiresAt,
    wifeExpiresAt,
  );
}

export function localPilotReceiptSha256(source: string): string {
  return createHash('sha256').update(source, 'utf8').digest('hex');
}

export function renderLocalPilotOutputComplete(
  initializerImageId: string,
  initializationNonce: string,
  receiptSha256: string,
): string {
  assertLocalPilotInitializerImageId(initializerImageId);
  assertLocalPilotInitializationNonce(initializationNonce);
  if (!matchesEntirePattern(SHA256_PATTERN, receiptSha256)) fail();
  return JSON.stringify({
    contract: LOCAL_PILOT_OFFLINE_OUTPUT_CONTRACT,
    initializerImageId,
    initializationNonce,
    receiptSha256,
  });
}

export function renderLocalPilotPgdataCompletionMarker(
  initializerImageId: string,
  initializationNonce: string,
  receiptSha256: string,
): string {
  assertLocalPilotInitializerImageId(initializerImageId);
  assertLocalPilotInitializationNonce(initializationNonce);
  if (!matchesEntirePattern(SHA256_PATTERN, receiptSha256)) fail();
  return JSON.stringify({
    contract: LOCAL_PILOT_OFFLINE_INIT_CONTRACT,
    initializerImageId,
    initializationNonce,
    migrations: LOCAL_PILOT_MIGRATIONS,
    receiptSha256,
    principals: {
      householdId: PROFILE.principals.householdId,
      husbandMemberId: PROFILE.principals.husbandMemberId,
      wifeMemberId: PROFILE.principals.wifeMemberId,
    },
  });
}

function assertCanonicalFutureProofInstant(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !matchesEntirePattern(ISO_INSTANT_PATTERN, value)) fail();
  const timestamp = Date.parse(value);
  if (
    !Number.isSafeInteger(timestamp) ||
    new Date(timestamp).toISOString() !== value ||
    timestamp <= Date.now()
  ) {
    fail();
  }
}

function matchesEntirePattern(pattern: RegExp, value: string): boolean {
  return pattern.exec(value)?.[0] === value;
}

function isExactMigrationLedger(value: unknown): value is typeof LOCAL_PILOT_MIGRATIONS {
  return (
    Array.isArray(value) &&
    value.length === LOCAL_PILOT_MIGRATIONS.length &&
    value.every((entry, index) => {
      const expected = LOCAL_PILOT_MIGRATIONS[index];
      return (
        expected !== undefined &&
        isExactRecord(entry, ['name', 'sha256']) &&
        entry['name'] === expected.name &&
        entry['sha256'] === expected.sha256
      );
    })
  );
}

function isExactRecord<const Keys extends readonly string[]>(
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
      (key) =>
        typeof key === 'string' &&
        keys.includes(key) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  );
}

function fail(): never {
  throw new Error(LOCAL_PILOT_OFFLINE_INIT_FAILED);
}
