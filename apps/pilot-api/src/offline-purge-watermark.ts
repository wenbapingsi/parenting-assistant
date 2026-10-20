import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, link, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize } from 'node:path';
import { TextDecoder } from 'node:util';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

import {
  localPilotPurgeWatermarkBindingContext,
  type LocalPilotPurgeExistingRootIdentity,
  type LocalPilotPurgeRootBinding,
} from './offline-purge-root-binding.js';
import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';

export const LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_CONTRACT =
  'local-pilot-synthetic-purge-watermark-v1' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME = 'purge-watermark' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME =
  '0000000000000001.json' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME = '0000000000000002.json' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS = 'active_payload_purged' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED =
  'LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED' as const;
export const LOCAL_PILOT_PURGE_WATERMARK_MIGRATION_NAME =
  '0003_local_pilot_purge_restore.up.sql' as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const VERSION = 1 as const;
const STOP_USE_EPOCH = 1 as const;
const PURGE_EPOCH = 1 as const;
const PURGE_WATERMARK_SEQUENCE = 2 as const;
const GENESIS_DIGEST = '0'.repeat(64);
const DIRECTORY_MODE = 0o700n;
const FILE_MODE = 0o400n;
const KEY_BYTES = 32;
const MAX_RECORD_BYTES = 8_192;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const UUID_V7_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const HMAC_DOMAIN = Buffer.from('parenting-assistant/local-pilot/purge-watermark/v1\0', 'utf8');
const ROOT_BINDING_HMAC_DOMAIN = Buffer.from(
  'parenting-assistant/local-pilot/purge-watermark/root-binding/v1\0',
  'utf8',
);
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const MIGRATION_KEYS = ['name', 'sha256'] as const;
const DELETION_RECEIPT_INPUT_KEYS = [
  'deletionRequestId',
  'householdId',
  'requestedByMemberId',
  'stopUseEpoch',
  'stoppedAt',
] as const;
const PURGE_RECEIPT_INPUT_KEYS = [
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
const DELETION_INPUT_KEYS = [
  'migrations',
  'deletionReceipt',
  'purgeRequestId',
  'purgedAt',
] as const;
const COMPLETED_INPUT_KEYS = ['migrations', 'deletionReceipt', 'purgeReceipt'] as const;
const DELETION_UNSIGNED_KEYS = [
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
] as const;
const DELETION_RECORD_KEYS = [...DELETION_UNSIGNED_KEYS, 'chain_hmac_sha256'] as const;
const PURGE_UNSIGNED_KEYS = [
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
] as const;
const PURGE_RECORD_KEYS = [...PURGE_UNSIGNED_KEYS, 'chain_hmac_sha256'] as const;

export type LocalPilotPurgeWatermarkMigration = Readonly<{
  name: string;
  sha256: string;
}>;

export type LocalPilotPurgeWatermarkMigrations = readonly [
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
  LocalPilotPurgeWatermarkMigration,
];

export type LocalPilotDeletionWatermarkReceipt = Readonly<{
  deletionRequestId: string;
  householdId: typeof PROFILE.principals.householdId;
  requestedByMemberId: typeof PROFILE.principals.husbandMemberId;
  stopUseEpoch: 1;
  stoppedAt: string;
}>;

export type LocalPilotPurgeWatermarkReceipt = Readonly<{
  purgeRequestId: string;
  householdId: typeof PROFILE.principals.householdId;
  deletionRequestId: string;
  requestedByMemberId: typeof PROFILE.principals.husbandMemberId;
  stopUseEpoch: 1;
  purgeEpoch: 1;
  watermarkSequence: 2;
  status: typeof LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS;
  stoppedAt: string;
  purgedAt: string;
}>;

export type LocalPilotDeletionWatermarkInput = Readonly<{
  migrations: LocalPilotPurgeWatermarkMigrations;
  deletionReceipt: LocalPilotDeletionWatermarkReceipt;
  purgeRequestId: string;
  purgedAt: string;
}>;

export type LocalPilotCompletedPurgeWatermarkInput = Readonly<{
  migrations: LocalPilotPurgeWatermarkMigrations;
  deletionReceipt: LocalPilotDeletionWatermarkReceipt;
  purgeReceipt: LocalPilotPurgeWatermarkReceipt;
}>;

export type LocalPilotDeletionWatermarkRecord = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_CONTRACT;
  version: 1;
  record_type: 'deletion';
  profile: typeof PROFILE.profile;
  schema_name: typeof PROFILE.coordinates.schemaName;
  migrations: LocalPilotPurgeWatermarkMigrations;
  predecessor_sha256: string;
  purge_request_id: string;
  household_id: typeof PROFILE.principals.householdId;
  deletion_request_id: string;
  requested_by_member_id: typeof PROFILE.principals.husbandMemberId;
  stop_use_epoch: 1;
  watermark_sequence: 1;
  stopped_at: string;
  purged_at: string;
  chain_hmac_sha256: string;
}>;

export type LocalPilotPurgeWatermarkRecord = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_CONTRACT;
  version: 1;
  record_type: 'purge';
  profile: typeof PROFILE.profile;
  schema_name: typeof PROFILE.coordinates.schemaName;
  migrations: LocalPilotPurgeWatermarkMigrations;
  predecessor_sha256: string;
  purge_request_id: string;
  household_id: typeof PROFILE.principals.householdId;
  deletion_request_id: string;
  requested_by_member_id: typeof PROFILE.principals.husbandMemberId;
  stop_use_epoch: 1;
  purge_epoch: 1;
  watermark_sequence: 2;
  status: typeof LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS;
  stopped_at: string;
  purged_at: string;
  chain_hmac_sha256: string;
}>;

export type LocalPilotDeletionWatermarkChain = Readonly<{
  deletion: LocalPilotDeletionWatermarkRecord;
}>;

export type LocalPilotCompletedPurgeWatermarkChain = Readonly<{
  deletion: LocalPilotDeletionWatermarkRecord;
  purge: LocalPilotPurgeWatermarkRecord;
}>;

export class LocalPilotOfflinePurgeWatermarkError extends Error {
  readonly code = LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED;

  constructor() {
    super(LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED);
    this.name = 'LocalPilotOfflinePurgeWatermarkError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{
    name: string;
    code: typeof LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_FAILED;
  }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

/** Creates the exact, initially empty 0700 watermark root and syncs both directories. */
export async function initializeLocalPilotOfflinePurgeWatermarkRoot(
  root: string,
  uid: number,
  gid: number,
): Promise<void> {
  let parent: ExactDirectory | undefined;
  let created: ExactDirectory | undefined;
  try {
    assertOwner(uid, gid);
    assertRootPath(root);
    parent = await openExactDirectory(dirname(root), uid, gid, false);
    await assertPathAbsent(root);
    await mkdir(root, { mode: Number(DIRECTORY_MODE) });
    created = await openExactDirectory(root, uid, gid, true);
    await assertExactEntries(root, []);
    await created.handle.sync();
    await parent.handle.sync();
    await assertSameDirectory(parent);
    await assertSameDirectory(created);
  } catch {
    return fail();
  } finally {
    await created?.handle.close().catch(() => undefined);
    await parent?.handle.close().catch(() => undefined);
  }
}

/** Publishes sequence 1. Existing records, gaps, and partial files fail closed. */
export async function publishLocalPilotOfflineDeletionWatermark(
  root: string,
  input: LocalPilotDeletionWatermarkInput,
  key: Buffer,
  uid: number,
  gid: number,
  rootBinding: LocalPilotPurgeRootBinding,
): Promise<LocalPilotDeletionWatermarkChain> {
  let directory: ExactDirectory | undefined;
  try {
    const normalized = normalizeDeletionInput(input);
    const bindingContext = localPilotPurgeWatermarkBindingContext(rootBinding, root, uid, gid);
    const keyCopy = copyKey(key);
    try {
      assertOwner(uid, gid);
      assertRootPath(root);
      directory = await openExactDirectory(root, uid, gid, true, bindingContext.watermark);
      await assertExactEntries(root, []);
      const expected = createDeletionRecord(normalized, keyCopy, bindingContext.bindingSha256);
      await publishRecord(directory, expected.source, expected.record, [], uid, gid);
      return await readDeletionChain(
        directory,
        normalized,
        keyCopy,
        bindingContext.bindingSha256,
        uid,
        gid,
      );
    } finally {
      keyCopy.fill(0);
    }
  } catch {
    return fail();
  } finally {
    await directory?.handle.close().catch(() => undefined);
  }
}

/** Publishes sequence 2 only after authenticating the exact sequence-1 predecessor. */
export async function publishLocalPilotOfflinePurgeWatermark(
  root: string,
  input: LocalPilotCompletedPurgeWatermarkInput,
  key: Buffer,
  uid: number,
  gid: number,
  rootBinding: LocalPilotPurgeRootBinding,
): Promise<LocalPilotCompletedPurgeWatermarkChain> {
  let directory: ExactDirectory | undefined;
  try {
    const normalized = normalizeCompletedInput(input);
    const bindingContext = localPilotPurgeWatermarkBindingContext(rootBinding, root, uid, gid);
    const keyCopy = copyKey(key);
    try {
      assertOwner(uid, gid);
      assertRootPath(root);
      directory = await openExactDirectory(root, uid, gid, true, bindingContext.watermark);
      await assertExactEntries(root, [LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME]);
      const deletion = await readExpectedDeletionRecord(
        directory,
        normalized,
        keyCopy,
        bindingContext.bindingSha256,
        uid,
        gid,
      );
      const expected = createPurgeRecord(
        normalized,
        sha256(deletion.source),
        keyCopy,
        bindingContext.bindingSha256,
      );
      await publishRecord(
        directory,
        expected.source,
        expected.record,
        [LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME],
        uid,
        gid,
      );
      return await readCompletedChain(
        directory,
        normalized,
        keyCopy,
        bindingContext.bindingSha256,
        uid,
        gid,
      );
    } finally {
      keyCopy.fill(0);
    }
  } catch {
    return fail();
  } finally {
    await directory?.handle.close().catch(() => undefined);
  }
}

/** Reads exactly sequence 1; a missing record, sequence 2, or any extra entry is rejected. */
export async function readLocalPilotOfflineDeletionWatermark(
  root: string,
  input: LocalPilotDeletionWatermarkInput,
  key: Buffer,
  uid: number,
  gid: number,
  rootBinding: LocalPilotPurgeRootBinding,
): Promise<LocalPilotDeletionWatermarkChain> {
  let directory: ExactDirectory | undefined;
  try {
    const normalized = normalizeDeletionInput(input);
    const bindingContext = localPilotPurgeWatermarkBindingContext(rootBinding, root, uid, gid);
    const keyCopy = copyKey(key);
    try {
      assertOwner(uid, gid);
      assertRootPath(root);
      directory = await openExactDirectory(root, uid, gid, true, bindingContext.watermark);
      return await readDeletionChain(
        directory,
        normalized,
        keyCopy,
        bindingContext.bindingSha256,
        uid,
        gid,
      );
    } finally {
      keyCopy.fill(0);
    }
  } catch {
    return fail();
  } finally {
    await directory?.handle.close().catch(() => undefined);
  }
}

/** Reads exactly the completed two-record chain and therefore detects rollback to sequence 1. */
export async function readLocalPilotOfflinePurgeWatermark(
  root: string,
  input: LocalPilotCompletedPurgeWatermarkInput,
  key: Buffer,
  uid: number,
  gid: number,
  rootBinding: LocalPilotPurgeRootBinding,
): Promise<LocalPilotCompletedPurgeWatermarkChain> {
  let directory: ExactDirectory | undefined;
  try {
    const normalized = normalizeCompletedInput(input);
    const bindingContext = localPilotPurgeWatermarkBindingContext(rootBinding, root, uid, gid);
    const keyCopy = copyKey(key);
    try {
      assertOwner(uid, gid);
      assertRootPath(root);
      directory = await openExactDirectory(root, uid, gid, true, bindingContext.watermark);
      return await readCompletedChain(
        directory,
        normalized,
        keyCopy,
        bindingContext.bindingSha256,
        uid,
        gid,
      );
    } finally {
      keyCopy.fill(0);
    }
  } catch {
    return fail();
  } finally {
    await directory?.handle.close().catch(() => undefined);
  }
}

/**
 * Reconciles only a verifiable crash residue from the module's own
 * link-then-unlink publication protocol. Unknown or mismatched entries remain
 * a fixed failure; this never rewrites an already published record.
 */
export async function recoverLocalPilotOfflinePurgeWatermarkPublication(
  root: string,
  input: LocalPilotCompletedPurgeWatermarkInput,
  key: Buffer,
  uid: number,
  gid: number,
  rootBinding: LocalPilotPurgeRootBinding,
): Promise<void> {
  let directory: ExactDirectory | undefined;
  try {
    const normalized = normalizeCompletedInput(input);
    const bindingContext = localPilotPurgeWatermarkBindingContext(rootBinding, root, uid, gid);
    const keyCopy = copyKey(key);
    try {
      assertOwner(uid, gid);
      assertRootPath(root);
      directory = await openExactDirectory(root, uid, gid, true, bindingContext.watermark);
      await recoverInterruptedPublication(
        directory,
        normalized,
        keyCopy,
        bindingContext.bindingSha256,
        uid,
        gid,
      );
    } finally {
      keyCopy.fill(0);
    }
  } catch {
    return fail();
  } finally {
    await directory?.handle.close().catch(() => undefined);
  }
}

type NormalizedDeletionInput = Readonly<{
  migrations: LocalPilotPurgeWatermarkMigrations;
  deletionReceipt: LocalPilotDeletionWatermarkReceipt;
  purgeRequestId: string;
  purgedAt: string;
}>;

type NormalizedCompletedInput = Readonly<{
  migrations: LocalPilotPurgeWatermarkMigrations;
  deletionReceipt: LocalPilotDeletionWatermarkReceipt;
  purgeReceipt: LocalPilotPurgeWatermarkReceipt;
  purgeRequestId: string;
  purgedAt: string;
}>;

type ExactDirectory = Readonly<{
  path: string;
  handle: FileHandle;
  identity: BigIntStats;
  boundIdentity?: LocalPilotPurgeExistingRootIdentity;
}>;

type TemporaryFile = Readonly<{
  path: string;
  identity: BigIntStats;
}>;

type RenderedDeletionRecord = Readonly<{
  record: LocalPilotDeletionWatermarkRecord;
  source: string;
}>;

type RenderedPurgeRecord = Readonly<{
  record: LocalPilotPurgeWatermarkRecord;
  source: string;
}>;

function normalizeDeletionInput(value: unknown): NormalizedDeletionInput {
  const input = exactRecord(value, DELETION_INPUT_KEYS);
  const deletionReceipt = normalizeDeletionReceipt(input['deletionReceipt']);
  const purgeRequestId = exactUuidV7(input['purgeRequestId']);
  const purgedAt = exactInstant(input['purgedAt']);
  if (
    purgeRequestId === deletionReceipt.deletionRequestId ||
    purgeRequestId === deletionReceipt.householdId ||
    purgeRequestId === deletionReceipt.requestedByMemberId ||
    Date.parse(purgedAt) < Date.parse(deletionReceipt.stoppedAt) ||
    Date.parse(purgedAt) > Date.now()
  ) {
    return fail();
  }
  return Object.freeze({
    migrations: normalizeMigrations(input['migrations']),
    deletionReceipt,
    purgeRequestId,
    purgedAt,
  });
}

function normalizeCompletedInput(value: unknown): NormalizedCompletedInput {
  const input = exactRecord(value, COMPLETED_INPUT_KEYS);
  const migrations = normalizeMigrations(input['migrations']);
  const deletionReceipt = normalizeDeletionReceipt(input['deletionReceipt']);
  const purgeReceipt = normalizePurgeReceipt(input['purgeReceipt']);
  if (
    purgeReceipt.householdId !== deletionReceipt.householdId ||
    purgeReceipt.deletionRequestId !== deletionReceipt.deletionRequestId ||
    purgeReceipt.requestedByMemberId !== deletionReceipt.requestedByMemberId ||
    purgeReceipt.stopUseEpoch !== deletionReceipt.stopUseEpoch ||
    purgeReceipt.stoppedAt !== deletionReceipt.stoppedAt ||
    purgeReceipt.purgeRequestId === deletionReceipt.deletionRequestId ||
    Date.parse(purgeReceipt.purgedAt) < Date.parse(deletionReceipt.stoppedAt)
  ) {
    return fail();
  }
  return Object.freeze({
    migrations,
    deletionReceipt,
    purgeReceipt,
    purgeRequestId: purgeReceipt.purgeRequestId,
    purgedAt: purgeReceipt.purgedAt,
  });
}

function normalizeDeletionReceipt(value: unknown): LocalPilotDeletionWatermarkReceipt {
  const receipt = exactRecord(value, DELETION_RECEIPT_INPUT_KEYS);
  const deletionRequestId = exactUuidV7(receipt['deletionRequestId']);
  const stoppedAt = exactInstant(receipt['stoppedAt']);
  if (
    receipt['householdId'] !== PROFILE.principals.householdId ||
    receipt['requestedByMemberId'] !== PROFILE.principals.husbandMemberId ||
    receipt['stopUseEpoch'] !== STOP_USE_EPOCH
  ) {
    return fail();
  }
  return Object.freeze({
    deletionRequestId,
    householdId: PROFILE.principals.householdId,
    requestedByMemberId: PROFILE.principals.husbandMemberId,
    stopUseEpoch: STOP_USE_EPOCH,
    stoppedAt,
  });
}

function normalizePurgeReceipt(value: unknown): LocalPilotPurgeWatermarkReceipt {
  const receipt = exactRecord(value, PURGE_RECEIPT_INPUT_KEYS);
  const purgeRequestId = exactUuidV7(receipt['purgeRequestId']);
  const deletionRequestId = exactUuidV7(receipt['deletionRequestId']);
  const stoppedAt = exactInstant(receipt['stoppedAt']);
  const purgedAt = exactInstant(receipt['purgedAt']);
  if (
    receipt['householdId'] !== PROFILE.principals.householdId ||
    receipt['requestedByMemberId'] !== PROFILE.principals.husbandMemberId ||
    receipt['stopUseEpoch'] !== STOP_USE_EPOCH ||
    receipt['purgeEpoch'] !== PURGE_EPOCH ||
    receipt['watermarkSequence'] !== PURGE_WATERMARK_SEQUENCE ||
    receipt['status'] !== LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS ||
    Date.parse(purgedAt) > Date.now()
  ) {
    return fail();
  }
  return Object.freeze({
    purgeRequestId,
    householdId: PROFILE.principals.householdId,
    deletionRequestId,
    requestedByMemberId: PROFILE.principals.husbandMemberId,
    stopUseEpoch: STOP_USE_EPOCH,
    purgeEpoch: PURGE_EPOCH,
    watermarkSequence: PURGE_WATERMARK_SEQUENCE,
    status: LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS,
    stoppedAt,
    purgedAt,
  });
}

function normalizeMigrations(value: unknown): LocalPilotPurgeWatermarkMigrations {
  if (!Array.isArray(value) || value.length !== 18) return fail();
  const normalized = value.map((candidate) => {
    const migration = exactRecord(candidate, MIGRATION_KEYS);
    const name = exactString(migration['name']);
    const digest = exactString(migration['sha256']);
    if (!matchesEntire(SHA256_PATTERN, digest)) return fail();
    return Object.freeze({ name, sha256: digest });
  });
  const expected = LOCAL_PILOT_MIGRATIONS as readonly Readonly<{
    name: string;
    sha256: string;
  }>[];
  const first = normalized[0];
  const second = normalized[1];
  const third = normalized[2];
  const fourth = normalized[3];
  const fifth = normalized[4];
  const sixth = normalized[5];
  const seventh = normalized[6];
  const eighth = normalized[7];
  const ninth = normalized[8];
  const tenth = normalized[9];
  const eleventh = normalized[10];
  const twelfth = normalized[11];
  const thirteenth = normalized[12];
  const fourteenth = normalized[13];
  const fifteenth = normalized[14];
  const sixteenth = normalized[15];
  const seventeenth = normalized[16];
  const eighteenth = normalized[17];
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
    eighteenth === undefined ||
    expected.length !== 18 ||
    first.name !== expected[0]?.name ||
    first.sha256 !== expected[0]?.sha256 ||
    second.name !== expected[1]?.name ||
    second.sha256 !== expected[1]?.sha256 ||
    third.name !== LOCAL_PILOT_PURGE_WATERMARK_MIGRATION_NAME ||
    third.name !== expected[2]?.name ||
    third.sha256 !== expected[2]?.sha256 ||
    fourth.name !== expected[3]?.name ||
    fourth.sha256 !== expected[3]?.sha256 ||
    fifth.name !== expected[4]?.name ||
    fifth.sha256 !== expected[4]?.sha256 ||
    sixth.name !== expected[5]?.name ||
    sixth.sha256 !== expected[5]?.sha256 ||
    seventh.name !== expected[6]?.name ||
    seventh.sha256 !== expected[6]?.sha256 ||
    eighth.name !== expected[7]?.name ||
    eighth.sha256 !== expected[7]?.sha256 ||
    ninth.name !== expected[8]?.name ||
    ninth.sha256 !== expected[8]?.sha256 ||
    tenth.name !== expected[9]?.name ||
    tenth.sha256 !== expected[9]?.sha256 ||
    eleventh.name !== expected[10]?.name ||
    eleventh.sha256 !== expected[10]?.sha256 ||
    twelfth.name !== expected[11]?.name ||
    twelfth.sha256 !== expected[11]?.sha256 ||
    thirteenth.name !== expected[12]?.name ||
    thirteenth.sha256 !== expected[12]?.sha256 ||
    fourteenth.name !== expected[13]?.name ||
    fourteenth.sha256 !== expected[13]?.sha256 ||
    fifteenth.name !== expected[14]?.name ||
    fifteenth.sha256 !== expected[14]?.sha256 ||
    sixteenth.name !== expected[15]?.name ||
    sixteenth.sha256 !== expected[15]?.sha256 ||
    seventeenth.name !== expected[16]?.name ||
    seventeenth.sha256 !== expected[16]?.sha256 ||
    eighteenth.name !== expected[17]?.name ||
    eighteenth.sha256 !== expected[17]?.sha256
  ) {
    return fail();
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

function createDeletionRecord(
  input: NormalizedDeletionInput,
  key: Buffer,
  rootBindingSha256: string,
): RenderedDeletionRecord {
  const receipt = input.deletionReceipt;
  const unsigned = Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_CONTRACT,
    version: VERSION,
    record_type: 'deletion' as const,
    profile: PROFILE.profile,
    schema_name: PROFILE.coordinates.schemaName,
    migrations: input.migrations,
    predecessor_sha256: GENESIS_DIGEST,
    purge_request_id: input.purgeRequestId,
    household_id: receipt.householdId,
    deletion_request_id: receipt.deletionRequestId,
    requested_by_member_id: receipt.requestedByMemberId,
    stop_use_epoch: receipt.stopUseEpoch,
    watermark_sequence: 1 as const,
    stopped_at: receipt.stoppedAt,
    purged_at: input.purgedAt,
  });
  const chain_hmac_sha256 = hmacCanonical(unsigned, key, rootBindingSha256);
  const record = Object.freeze({ ...unsigned, chain_hmac_sha256 });
  return Object.freeze({ record, source: JSON.stringify(record) });
}

function createPurgeRecord(
  input: NormalizedCompletedInput,
  predecessorDigest: string,
  key: Buffer,
  rootBindingSha256: string,
): RenderedPurgeRecord {
  const receipt = input.purgeReceipt;
  const unsigned = Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_CONTRACT,
    version: VERSION,
    record_type: 'purge' as const,
    profile: PROFILE.profile,
    schema_name: PROFILE.coordinates.schemaName,
    migrations: input.migrations,
    predecessor_sha256: predecessorDigest,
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
  const chain_hmac_sha256 = hmacCanonical(unsigned, key, rootBindingSha256);
  const record = Object.freeze({ ...unsigned, chain_hmac_sha256 });
  return Object.freeze({ record, source: JSON.stringify(record) });
}

async function readDeletionChain(
  directory: ExactDirectory,
  expected: NormalizedDeletionInput,
  key: Buffer,
  rootBindingSha256: string,
  uid: number,
  gid: number,
): Promise<LocalPilotDeletionWatermarkChain> {
  await assertExactEntries(directory.path, [LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME]);
  const deletion = await readExpectedDeletionRecord(
    directory,
    expected,
    key,
    rootBindingSha256,
    uid,
    gid,
  );
  await assertSameDirectory(directory);
  await assertExactEntries(directory.path, [LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME]);
  return Object.freeze({ deletion: deletion.record });
}

async function readCompletedChain(
  directory: ExactDirectory,
  expected: NormalizedCompletedInput,
  key: Buffer,
  rootBindingSha256: string,
  uid: number,
  gid: number,
): Promise<LocalPilotCompletedPurgeWatermarkChain> {
  const names = [
    LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
    LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
  ] as const;
  await assertExactEntries(directory.path, names);
  const deletion = await readExpectedDeletionRecord(
    directory,
    expected,
    key,
    rootBindingSha256,
    uid,
    gid,
  );
  const expectedPurge = createPurgeRecord(
    expected,
    sha256(deletion.source),
    key,
    rootBindingSha256,
  );
  const purge = await readRecordFile<LocalPilotPurgeWatermarkRecord>(
    join(directory.path, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME),
    expectedPurge.source,
    PURGE_RECORD_KEYS,
    uid,
    gid,
  );
  verifyRecordHmac(purge.record, PURGE_UNSIGNED_KEYS, key, rootBindingSha256);
  await assertSameDirectory(directory);
  await assertExactEntries(directory.path, names);
  return Object.freeze({ deletion: deletion.record, purge: purge.record });
}

async function readExpectedDeletionRecord(
  directory: ExactDirectory,
  expected: NormalizedDeletionInput,
  key: Buffer,
  rootBindingSha256: string,
  uid: number,
  gid: number,
): Promise<RenderedDeletionRecord> {
  const exact = createDeletionRecord(expected, key, rootBindingSha256);
  const observed = await readRecordFile<LocalPilotDeletionWatermarkRecord>(
    join(directory.path, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME),
    exact.source,
    DELETION_RECORD_KEYS,
    uid,
    gid,
  );
  verifyRecordHmac(observed.record, DELETION_UNSIGNED_KEYS, key, rootBindingSha256);
  return observed;
}

async function recoverInterruptedPublication(
  directory: ExactDirectory,
  expected: NormalizedCompletedInput,
  key: Buffer,
  rootBindingSha256: string,
  uid: number,
  gid: number,
): Promise<void> {
  const entries = await readdir(directory.path, { withFileTypes: true });
  if (entries.some((entry) => !isPlainDirectoryEntry(entry))) return fail();
  const names = entries.map((entry) => entry.name);
  const deletionName = LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME;
  const purgeName = LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME;
  if (
    exactNames(names, []) ||
    exactNames(names, [deletionName]) ||
    exactNames(names, [deletionName, purgeName])
  ) {
    return;
  }

  const residues = names.filter((name) => temporaryRecordStage(name) !== undefined);
  if (residues.length !== 1) return fail();
  const temporaryName = residues[0];
  if (temporaryName === undefined) return fail();
  const stage = temporaryRecordStage(temporaryName);
  if (stage === undefined) return fail();
  const targetName = stage === 'deletion' ? deletionName : purgeName;
  const predecessorNames = stage === 'deletion' ? [] : [deletionName];
  const targetPresent = names.includes(targetName);
  const expectedNames = [
    ...predecessorNames,
    temporaryName,
    ...(targetPresent ? [targetName] : []),
  ];
  if (!exactNames(names, expectedNames)) return fail();

  let rendered: RenderedDeletionRecord | RenderedPurgeRecord;
  let keys: readonly string[];
  if (stage === 'deletion') {
    rendered = createDeletionRecord(expected, key, rootBindingSha256);
    keys = DELETION_RECORD_KEYS;
  } else {
    const deletion = await readExpectedDeletionRecord(
      directory,
      expected,
      key,
      rootBindingSha256,
      uid,
      gid,
    );
    rendered = createPurgeRecord(expected, sha256(deletion.source), key, rootBindingSha256);
    keys = PURGE_RECORD_KEYS;
  }

  const temporaryPath = join(directory.path, temporaryName);
  const temporaryStats = await lstat(temporaryPath, { bigint: true });
  if (!targetPresent) {
    assertRecoverableUnpublishedTemporary(temporaryStats, uid, gid);
    await unlink(temporaryPath);
    await directory.handle.sync();
    await assertPathAbsent(temporaryPath);
    await assertSameDirectory(directory);
    await assertExactEntries(directory.path, predecessorNames);
    return;
  }

  const targetPath = join(directory.path, targetName);
  const targetStats = await lstat(targetPath, { bigint: true });
  assertSameIdentity(temporaryStats, targetStats);
  assertFileMetadata(temporaryStats, uid, gid, MAX_RECORD_BYTES, 2n, true);
  await readRecordFile(temporaryPath, rendered.source, keys, uid, gid, 2n);
  await readRecordFile(targetPath, rendered.source, keys, uid, gid, 2n);
  await unlink(temporaryPath);
  await directory.handle.sync();
  await assertPathAbsent(temporaryPath);
  await readRecordFile(targetPath, rendered.source, keys, uid, gid);
  await assertSameDirectory(directory);
  await assertExactEntries(directory.path, [...predecessorNames, targetName]);
}

function temporaryRecordStage(name: string): 'deletion' | 'purge' | undefined {
  for (const [stage, target] of [
    ['deletion', LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME],
    ['purge', LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME],
  ] as const) {
    if (
      name.startsWith(`.${target}.`) &&
      name.endsWith('.tmp') &&
      /^[a-f0-9]{32}$/u.test(name.slice(target.length + 2, -4))
    ) {
      return stage;
    }
  }
  return undefined;
}

function exactNames(observed: readonly string[], expected: readonly string[]): boolean {
  return (
    observed.length === expected.length &&
    observed.every((name) => expected.includes(name)) &&
    expected.every((name) => observed.includes(name))
  );
}

async function publishRecord<
  T extends LocalPilotDeletionWatermarkRecord | LocalPilotPurgeWatermarkRecord,
>(
  directory: ExactDirectory,
  source: string,
  record: T,
  predecessorNames: readonly string[],
  uid: number,
  gid: number,
): Promise<void> {
  const basenameForRecord =
    record.record_type === 'deletion'
      ? LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME
      : LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME;
  const target = join(directory.path, basenameForRecord);
  const temporaryPath = join(
    directory.path,
    `.${basenameForRecord}.${randomBytes(16).toString('hex')}.tmp`,
  );
  let temporary: TemporaryFile | undefined;
  let temporaryAttempted = false;
  try {
    await assertSameDirectory(directory);
    await assertExactEntries(directory.path, predecessorNames);
    await assertPathAbsent(target);
    temporaryAttempted = true;
    temporary = await writeTemporaryRecord(temporaryPath, source, uid, gid);
    await assertSameDirectory(directory);
    await assertExactEntries(directory.path, [...predecessorNames, basename(temporaryPath)]);
    const keys = record.record_type === 'deletion' ? DELETION_RECORD_KEYS : PURGE_RECORD_KEYS;
    await readRecordFile(temporaryPath, source, keys, uid, gid);
    await directory.handle.sync();
    await assertPathAbsent(target);
    await link(temporary.path, target);
    await directory.handle.sync();
    await removeExactTemporary(temporary);
    temporary = undefined;
    await directory.handle.sync();
    await assertSameDirectory(directory);
    await assertExactEntries(directory.path, [...predecessorNames, basenameForRecord]);
  } finally {
    try {
      if (temporary !== undefined) await removeExactTemporary(temporary);
    } finally {
      if (temporaryAttempted) await directory.handle.sync();
    }
  }
}

async function writeTemporaryRecord(
  path: string,
  source: string,
  uid: number,
  gid: number,
): Promise<TemporaryFile> {
  const bytes = Buffer.from(source, 'utf8');
  let handle: FileHandle | undefined;
  let initialIdentity: BigIntStats | undefined;
  let completedIdentity: BigIntStats | undefined;
  let failed = false;
  let failure: unknown;
  try {
    assertRecordBytes(bytes, source);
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
    if (stats.uid !== BigInt(uid) || stats.gid !== BigInt(gid)) {
      await handle.chown(uid, gid);
    }
    await handle.chmod(Number(FILE_MODE));
    await handle.sync();
    stats = await handle.stat({ bigint: true });
    assertFileMetadata(stats, uid, gid, bytes.byteLength, 1n, false);
    completedIdentity = stats;
  } catch (error) {
    failed = true;
    failure = error;
  }
  bytes.fill(0);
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
    return fail();
  }
  if (completedIdentity === undefined) return fail();
  return Object.freeze({ path, identity: completedIdentity });
}

async function readRecordFile<T>(
  path: string,
  exactSource: string,
  keys: readonly string[],
  uid: number,
  gid: number,
  expectedLinks: bigint = 1n,
): Promise<Readonly<{ record: T; source: string }>> {
  const linked = await lstat(path, { bigint: true });
  assertFileMetadata(linked, uid, gid, MAX_RECORD_BYTES, expectedLinks, true);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    assertSameIdentity(linked, before);
    assertFileMetadata(before, uid, gid, MAX_RECORD_BYTES, expectedLinks, true);
    const bytes = await handle.readFile();
    try {
      const after = await handle.stat({ bigint: true });
      assertSameStableFile(before, after);
      assertRecordBytes(bytes);
      const source = UTF8.decode(bytes);
      const parsed = JSON.parse(source) as unknown;
      if (
        !isExactRecord(parsed, keys) ||
        source !== JSON.stringify(parsed) ||
        source !== exactSource
      ) {
        return fail();
      }
      return Object.freeze({ record: deepFreeze(parsed) as T, source });
    } finally {
      bytes.fill(0);
    }
  } finally {
    await handle.close();
  }
}

function verifyRecordHmac(
  record: Record<string, unknown>,
  unsignedKeys: readonly string[],
  key: Buffer,
  rootBindingSha256: string,
): void {
  const observed = record['chain_hmac_sha256'];
  if (typeof observed !== 'string' || !matchesEntire(SHA256_PATTERN, observed)) return fail();
  const unsigned = Object.fromEntries(unsignedKeys.map((name) => [name, record[name]]));
  const expected = hmacCanonical(unsigned, key, rootBindingSha256);
  const observedBytes = Buffer.from(observed, 'hex');
  const expectedBytes = Buffer.from(expected, 'hex');
  try {
    if (
      observedBytes.byteLength !== expectedBytes.byteLength ||
      !timingSafeEqual(observedBytes, expectedBytes)
    ) {
      return fail();
    }
  } finally {
    observedBytes.fill(0);
    expectedBytes.fill(0);
  }
}

function hmacCanonical(value: object, key: Buffer, rootBindingSha256: string): string {
  const bytes = Buffer.from(JSON.stringify(value), 'utf8');
  const bindingBytes = Buffer.from(rootBindingSha256, 'hex');
  try {
    if (bindingBytes.byteLength !== 32) return fail();
    return createHmac('sha256', key)
      .update(HMAC_DOMAIN)
      .update(ROOT_BINDING_HMAC_DOMAIN)
      .update(bindingBytes)
      .update(bytes)
      .digest('hex');
  } finally {
    bytes.fill(0);
    bindingBytes.fill(0);
  }
}

function sha256(source: string): string {
  return createHash('sha256').update(source, 'utf8').digest('hex');
}

function copyKey(value: unknown): Buffer {
  if (!Buffer.isBuffer(value) || value.byteLength !== KEY_BYTES) return fail();
  return Buffer.from(value);
}

async function openExactDirectory(
  path: string,
  uid: number,
  gid: number,
  requireCanonicalRootBasename: boolean,
  expectedIdentity?: LocalPilotPurgeExistingRootIdentity,
): Promise<ExactDirectory> {
  if (expectedIdentity !== undefined) await assertBoundParentIdentity(expectedIdentity);
  if (
    process.platform === 'win32' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0 ||
    typeof constants.O_DIRECTORY !== 'number' ||
    constants.O_DIRECTORY === 0 ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    (requireCanonicalRootBasename &&
      basename(path) !== LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME) ||
    (await realpath(path)) !== path
  ) {
    return fail();
  }
  const linked = await lstat(path, { bigint: true });
  assertDirectoryMetadata(linked, uid, gid);
  assertBoundDirectoryIdentity(path, linked, expectedIdentity);
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameIdentity(linked, opened);
    assertDirectoryMetadata(opened, uid, gid);
    assertBoundDirectoryIdentity(path, opened, expectedIdentity);
    if (expectedIdentity !== undefined) await assertBoundParentIdentity(expectedIdentity);
    return expectedIdentity === undefined
      ? Object.freeze({ path, handle, identity: opened })
      : Object.freeze({ path, handle, identity: opened, boundIdentity: expectedIdentity });
  } catch {
    await handle.close().catch(() => undefined);
    return fail();
  }
}

async function assertBoundParentIdentity(
  expected: LocalPilotPurgeExistingRootIdentity,
): Promise<void> {
  const parentPath = dirname(expected.path);
  if (expected.parentPath !== parentPath || (await realpath(parentPath)) !== parentPath) {
    return fail();
  }
  const linked = await lstat(parentPath, { bigint: true });
  if (
    !linked.isDirectory() ||
    linked.isSymbolicLink() ||
    linked.dev.toString() !== expected.parentDevice ||
    linked.ino.toString() !== expected.parentInode
  ) {
    return fail();
  }
  const handle = await open(
    parentPath,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameDirectoryIdentity(linked, opened);
    if (
      opened.dev.toString() !== expected.parentDevice ||
      opened.ino.toString() !== expected.parentInode
    ) {
      return fail();
    }
  } finally {
    await handle.close();
  }
}

function assertBoundDirectoryIdentity(
  path: string,
  observed: BigIntStats,
  expected: LocalPilotPurgeExistingRootIdentity | undefined,
): void {
  if (
    expected !== undefined &&
    (expected.path !== path ||
      expected.device !== observed.dev.toString() ||
      expected.inode !== observed.ino.toString())
  ) {
    return fail();
  }
}

async function assertSameDirectory(directory: ExactDirectory): Promise<void> {
  if ((await realpath(directory.path)) !== directory.path) return fail();
  const linked = await lstat(directory.path, { bigint: true });
  const opened = await directory.handle.stat({ bigint: true });
  assertSameDirectoryIdentity(directory.identity, linked);
  assertSameDirectoryIdentity(directory.identity, opened);
  if (directory.boundIdentity !== undefined) {
    await assertBoundParentIdentity(directory.boundIdentity);
  }
}

async function assertExactEntries(root: string, expectedNames: readonly string[]): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true });
  if (
    entries.length !== expectedNames.length ||
    !entries.every((entry) => isPlainDirectoryEntry(entry) && expectedNames.includes(entry.name)) ||
    !expectedNames.every((name) => entries.some((entry) => entry.name === name))
  ) {
    return fail();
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
    return fail();
  }
  await unlink(temporary.path);
}

function assertUnpublishedTemporaryIdentity(stats: BigIntStats): void {
  if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) return fail();
}

function assertRecoverableUnpublishedTemporary(stats: BigIntStats, uid: number, gid: number): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    stats.nlink !== 1n ||
    ![0o600n, FILE_MODE].includes(stats.mode & 0o7777n) ||
    stats.size < 0n ||
    stats.size > BigInt(MAX_RECORD_BYTES)
  ) {
    return fail();
  }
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
    return fail();
  }
  await unlink(path);
  await assertPathAbsent(path);
}

function assertRootPath(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    !isAbsolute(value) ||
    value.endsWith('/') ||
    normalize(value) !== value ||
    basename(value) !== LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME
  ) {
    return fail();
  }
}

function assertOwner(uid: unknown, gid: unknown): void {
  if (
    typeof uid !== 'number' ||
    typeof gid !== 'number' ||
    !Number.isSafeInteger(uid) ||
    !Number.isSafeInteger(gid) ||
    uid < 0 ||
    gid < 0 ||
    uid > 2_147_483_647 ||
    gid > 2_147_483_647
  ) {
    return fail();
  }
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

function assertFileMetadata(
  stats: BigIntStats,
  uid: number,
  gid: number,
  expectedOrMaxBytes: number,
  expectedLinks: bigint,
  maximum: boolean,
): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(uid) ||
    stats.gid !== BigInt(gid) ||
    stats.nlink !== expectedLinks ||
    (stats.mode & 0o7777n) !== FILE_MODE ||
    stats.size < 1n ||
    (maximum ? stats.size > BigInt(expectedOrMaxBytes) : stats.size !== BigInt(expectedOrMaxBytes))
  ) {
    return fail();
  }
}

function assertSameIdentity(left: BigIntStats, right: BigIntStats): void {
  if (
    left.dev !== right.dev ||
    left.ino !== right.ino ||
    left.uid !== right.uid ||
    left.gid !== right.gid ||
    left.mode !== right.mode ||
    left.nlink !== right.nlink ||
    left.size !== right.size
  ) {
    return fail();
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
    return fail();
  }
}

function assertSameStableFile(left: BigIntStats, right: BigIntStats): void {
  assertSameIdentity(left, right);
  if (left.mtimeNs !== right.mtimeNs || left.ctimeNs !== right.ctimeNs) return fail();
}

function assertRecordBytes(bytes: Buffer, source?: string): void {
  if (
    bytes.byteLength < 1 ||
    bytes.byteLength > MAX_RECORD_BYTES ||
    bytes.includes(0) ||
    source?.includes('\n') === true ||
    source?.includes('\r') === true
  ) {
    return fail();
  }
}

async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const result = await handle.write(bytes, offset, bytes.byteLength - offset, offset);
    if (result.bytesWritten < 1) return fail();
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
  return fail();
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
  if (!isExactRecord(value, keys)) return fail();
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

function exactString(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1) return fail();
  return value;
}

function exactUuidV7(value: unknown): string {
  const normalized = exactString(value);
  if (!matchesEntire(UUID_V7_PATTERN, normalized)) return fail();
  return normalized;
}

function exactInstant(value: unknown): string {
  const normalized = exactString(value);
  if (!matchesEntire(ISO_INSTANT_PATTERN, normalized)) return fail();
  const timestamp = Date.parse(normalized);
  if (!Number.isSafeInteger(timestamp) || new Date(timestamp).toISOString() !== normalized) {
    return fail();
  }
  return normalized;
}

function matchesEntire(pattern: RegExp, value: string): boolean {
  return pattern.exec(value)?.[0] === value;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function fail(): never {
  throw new LocalPilotOfflinePurgeWatermarkError();
}
