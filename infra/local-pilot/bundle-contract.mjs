import { createHash } from 'node:crypto';

import {
  LOCAL_PILOT_INITIALIZATION_NONCE_PATTERN,
  LOCAL_PILOT_IMAGE_ID_PATTERN,
  LOCAL_PILOT_MIGRATIONS,
  LOCAL_PILOT_PRINCIPALS,
  LOCAL_PILOT_SHA256_PATTERN,
  LOCAL_PILOT_VOLUME_NAME,
} from './volume-contract.mjs';

// Exact canonical ASCII receipt for the current migration manifest and fixed-width identities.
export const LOCAL_PILOT_RECEIPT_BYTES = 5_407;
export const LOCAL_PILOT_OUTPUT_CONTRACT = 'local-pilot-synthetic-output-v1';
export const LOCAL_PILOT_RECEIPT_CONTRACT = 'local-pilot-synthetic-initialization-receipt-v1';
export const LOCAL_PILOT_SYNTHETIC_PROFILE = 'local-pilot-synthetic-https-v1';
export const LOCAL_PILOT_BUNDLE_ENTRIES = Object.freeze([
  'COMPLETE',
  'one-time-proofs',
  'receipt.json',
  'recovery-secrets',
  'runtime-secrets',
]);
export const LOCAL_PILOT_PROOF_BASENAMES = Object.freeze([
  'husband-unused.proof',
  'husband.proof',
  'wife.proof',
]);
export const LOCAL_PILOT_SECRET_FILES = Object.freeze([
  Object.freeze({ basename: 'database-url', maxBytes: 2_048 }),
  Object.freeze({ basename: 'paf2-keyring.json', maxBytes: 16_384 }),
  Object.freeze({ basename: 'proof-signing-key', maxBytes: 128 }),
  Object.freeze({ basename: 'request-id-key', maxBytes: 128 }),
  Object.freeze({ basename: 'session-signing-key', maxBytes: 128 }),
  Object.freeze({ basename: 'tls-certificate.pem', maxBytes: 131_072 }),
  Object.freeze({ basename: 'tls-private-key.pem', maxBytes: 65_536 }),
]);
export const LOCAL_PILOT_RECOVERY_SECRET_FILES = Object.freeze([
  Object.freeze({ basename: 'database-url', maxBytes: 2_048 }),
]);
export const LOCAL_PILOT_RECOVERY_SOCKET_DIRECTORY = '/run/parenting-pilot-recovery/postgresql';

const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

export function localPilotInitializationReceipt(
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
    contract: LOCAL_PILOT_RECEIPT_CONTRACT,
    profile: LOCAL_PILOT_SYNTHETIC_PROFILE,
    initializerImageId,
    initializationNonce,
    volumeName: LOCAL_PILOT_VOLUME_NAME,
    migrations: LOCAL_PILOT_MIGRATIONS,
    principals: LOCAL_PILOT_PRINCIPALS,
    proofs: {
      husband: { expiresAt: husbandExpiresAt },
      husbandUnused: { expiresAt: husbandUnusedExpiresAt },
      wife: { expiresAt: wifeExpiresAt },
    },
  });
}

export function parseLocalPilotInitializationReceipt(value) {
  if (
    typeof value !== 'string' ||
    value.length !== LOCAL_PILOT_RECEIPT_BYTES ||
    value.includes('\n')
  )
    invalid();
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    invalid();
  }
  const initializerImageId = parsed?.initializerImageId;
  const nonce = parsed?.initializationNonce;
  const husbandExpiresAt = parsed?.proofs?.husband?.expiresAt;
  const husbandUnusedExpiresAt = parsed?.proofs?.husbandUnused?.expiresAt;
  const wifeExpiresAt = parsed?.proofs?.wife?.expiresAt;
  if (
    typeof initializerImageId !== 'string' ||
    typeof nonce !== 'string' ||
    typeof husbandExpiresAt !== 'string' ||
    typeof husbandUnusedExpiresAt !== 'string' ||
    typeof wifeExpiresAt !== 'string' ||
    value !==
      localPilotInitializationReceipt(
        initializerImageId,
        nonce,
        husbandExpiresAt,
        husbandUnusedExpiresAt,
        wifeExpiresAt,
      )
  ) {
    invalid();
  }
  return Object.freeze({
    initializerImageId,
    initializationNonce: nonce,
    husbandExpiresAt,
    husbandUnusedExpiresAt,
    wifeExpiresAt,
    receiptSha256: createHash('sha256').update(value, 'utf8').digest('hex'),
  });
}

export function localPilotCompleteMarker(initializerImageId, initializationNonce, receiptSha256) {
  assertImageId(initializerImageId);
  assertNonce(initializationNonce);
  if (!LOCAL_PILOT_SHA256_PATTERN.test(receiptSha256)) invalid();
  return JSON.stringify({
    contract: LOCAL_PILOT_OUTPUT_CONTRACT,
    initializerImageId,
    initializationNonce,
    receiptSha256,
  });
}

export function parseLocalPilotCompleteMarker(value) {
  if (typeof value !== 'string' || value.length > 512 || value.includes('\n')) invalid();
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    invalid();
  }
  const initializerImageId = parsed?.initializerImageId;
  const nonce = parsed?.initializationNonce;
  const receiptSha256 = parsed?.receiptSha256;
  if (
    typeof initializerImageId !== 'string' ||
    typeof nonce !== 'string' ||
    typeof receiptSha256 !== 'string' ||
    value !== localPilotCompleteMarker(initializerImageId, nonce, receiptSha256)
  ) {
    invalid();
  }
  return Object.freeze({ initializerImageId, initializationNonce: nonce, receiptSha256 });
}

function assertImageId(value) {
  if (!LOCAL_PILOT_IMAGE_ID_PATTERN.test(value)) invalid();
}

function assertNonce(value) {
  if (!LOCAL_PILOT_INITIALIZATION_NONCE_PATTERN.test(value)) invalid();
}

function assertInstant(value) {
  if (
    typeof value !== 'string' ||
    !CANONICAL_INSTANT.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  ) {
    invalid();
  }
}

function invalid() {
  throw new TypeError('Local pilot published bundle is invalid');
}
