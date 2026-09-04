import { createHash } from 'node:crypto';

export const OFFLINE_INIT_IMAGE = 'parenting-assistant-local-pilot-init:synthetic-v1';
export const OFFLINE_INIT_CONTRACT = 'local-pilot-synthetic-v1';
export const OFFLINE_OUTPUT_CONTRACT = 'local-pilot-synthetic-output-v1';
export const OFFLINE_RECEIPT_CONTRACT = 'local-pilot-synthetic-initialization-receipt-v1';
export const POSTGRESQL_VOLUME_NAME = 'parenting-assistant-local-pilot-postgresql-data-v1';
export const MIGRATIONS = Object.freeze([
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
]);
export const PGDATA_COMPLETION_BASENAME = 'PA_LOCAL_PILOT_SYNTHETIC_V1';
export const OUTPUT_COMPLETE_BASENAME = 'COMPLETE';
export const SEALED_PGDATA_HBA_BYTES = 76;
export const SEALED_PGDATA_HBA_SHA256 =
  'cd13bc626fbd0273256ca91d1f3034ac9b14c35e26f68c9462a732d28ed2bce3';
export const SEALED_PGDATA_CONFIG_BYTES = 496;
export const SEALED_PGDATA_CONFIG_SHA256 =
  'efe1c866a207e1279c6daa2281913504ce03c66856c7df13776d9f3242f7fef0';

export const PROFILE = Object.freeze({
  id: 'local-pilot-synthetic-https-v1',
  principals: Object.freeze({
    householdId: '00000000-0000-7000-8000-000000000041',
    husbandMemberId: '00000000-0000-7000-8000-000000000042',
    wifeMemberId: '00000000-0000-7000-8000-000000000043',
  }),
});

const NONCE = /^[a-f0-9]{64}$/u;
const IMAGE_ID = /^sha256:[a-f0-9]{64}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

export function renderReceipt(
  initializerImageId,
  initializationNonce,
  husbandExpiresAt,
  husbandUnusedExpiresAt,
  wifeExpiresAt,
) {
  assertImageId(initializerImageId);
  assertNonce(initializationNonce);
  assertInstant(husbandExpiresAt);
  assertInstant(husbandUnusedExpiresAt);
  assertInstant(wifeExpiresAt);
  return JSON.stringify({
    contract: OFFLINE_RECEIPT_CONTRACT,
    profile: PROFILE.id,
    initializerImageId,
    initializationNonce,
    volumeName: POSTGRESQL_VOLUME_NAME,
    migrations: MIGRATIONS,
    principals: { ...PROFILE.principals },
    proofs: {
      husband: { expiresAt: husbandExpiresAt },
      husbandUnused: { expiresAt: husbandUnusedExpiresAt },
      wife: { expiresAt: wifeExpiresAt },
    },
  });
}

export function receiptSha256(source) {
  return createHash('sha256').update(source, 'utf8').digest('hex');
}

export function renderOutputComplete(initializerImageId, initializationNonce, digest) {
  assertImageId(initializerImageId);
  assertNonce(initializationNonce);
  assertDigest(digest);
  return JSON.stringify({
    contract: OFFLINE_OUTPUT_CONTRACT,
    initializerImageId,
    initializationNonce,
    receiptSha256: digest,
  });
}

export function renderPgdataCompletionMarker(initializerImageId, initializationNonce, digest) {
  assertImageId(initializerImageId);
  assertNonce(initializationNonce);
  assertDigest(digest);
  return JSON.stringify({
    contract: OFFLINE_INIT_CONTRACT,
    initializerImageId,
    initializationNonce,
    migrations: MIGRATIONS,
    receiptSha256: digest,
    principals: { ...PROFILE.principals },
  });
}

export function parseExactReceipt(source, expectedImageId, expectedNonce) {
  assertImageId(expectedImageId);
  assertNonce(expectedNonce);
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    fail();
  }
  const husband = parsed?.proofs?.husband?.expiresAt;
  const husbandUnused = parsed?.proofs?.husbandUnused?.expiresAt;
  const wife = parsed?.proofs?.wife?.expiresAt;
  if (source !== renderReceipt(expectedImageId, expectedNonce, husband, husbandUnused, wife))
    fail();
  return Object.freeze(parsed);
}

function assertNonce(value) {
  if (typeof value !== 'string' || !matchesEntirePattern(NONCE, value)) fail();
}

function assertImageId(value) {
  if (typeof value !== 'string' || !matchesEntirePattern(IMAGE_ID, value)) fail();
}

function assertDigest(value) {
  if (typeof value !== 'string' || !matchesEntirePattern(SHA256, value)) fail();
}

function assertInstant(value) {
  if (typeof value !== 'string' || !matchesEntirePattern(INSTANT, value)) fail();
  const timestamp = Date.parse(value);
  if (
    !Number.isSafeInteger(timestamp) ||
    new Date(timestamp).toISOString() !== value ||
    timestamp <= Date.now()
  ) {
    fail();
  }
}

function matchesEntirePattern(pattern, value) {
  return pattern.exec(value)?.[0] === value;
}

function fail() {
  throw new Error('LOCAL_PILOT_OFFLINE_CONTRACT_INVALID');
}
