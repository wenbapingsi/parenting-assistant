import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, link, open, realpath, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, normalize } from 'node:path';
import { TextDecoder } from 'node:util';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';

export const LOCAL_PILOT_OFFLINE_PURGE_FENCE_CONTRACT =
  'local-pilot-synthetic-purge-fence-v1' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_FENCE_BASENAME = 'target-state.json' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_FENCE_TARGET_STATUS = 'active_payload_purged' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED =
  'LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED' as const;
export const LOCAL_PILOT_PURGE_FENCE_MIGRATION_NAME =
  '0003_local_pilot_purge_restore.up.sql' as const;

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const IMAGE_ID_PATTERN = /^sha256:[a-f0-9]{64}$/u;
const UUID_V7_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const MAX_FENCE_BYTES = 4_096;
const FILE_MODE = 0o400n;
const DIRECTORY_MODE = 0o700n;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const FENCE_KEYS = [
  'contract',
  'profile',
  'initializerImageId',
  'initializationNonce',
  'receiptSha256',
  'migrations',
  'principals',
  'requestId',
  'stopUseEpoch',
  'stoppedAt',
  'targetStatus',
] as const;
const INPUT_KEYS = [
  'initializerImageId',
  'initializationNonce',
  'receiptSha256',
  'migrations',
  'requestId',
  'stoppedAt',
] as const;

export type LocalPilotPurgeFenceMigration = Readonly<{
  name: string;
  sha256: string;
}>;

export type LocalPilotPurgeFenceMigrations = readonly [
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
  LocalPilotPurgeFenceMigration,
];

export type LocalPilotOfflinePurgeFenceInput = Readonly<{
  initializerImageId: string;
  initializationNonce: string;
  receiptSha256: string;
  migrations: LocalPilotPurgeFenceMigrations;
  requestId: string;
  stoppedAt: string;
}>;

export type LocalPilotOfflinePurgeFence = Readonly<{
  contract: typeof LOCAL_PILOT_OFFLINE_PURGE_FENCE_CONTRACT;
  profile: typeof PROFILE.profile;
  initializerImageId: string;
  initializationNonce: string;
  receiptSha256: string;
  migrations: LocalPilotPurgeFenceMigrations;
  principals: Readonly<{
    householdId: typeof PROFILE.principals.householdId;
    husbandMemberId: typeof PROFILE.principals.husbandMemberId;
    wifeMemberId: typeof PROFILE.principals.wifeMemberId;
  }>;
  requestId: string;
  stopUseEpoch: 1;
  stoppedAt: string;
  targetStatus: typeof LOCAL_PILOT_OFFLINE_PURGE_FENCE_TARGET_STATUS;
}>;

export class LocalPilotOfflinePurgeFenceError extends Error {
  readonly code = LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED;

  constructor() {
    super(LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED);
    this.name = 'LocalPilotOfflinePurgeFenceError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{ name: string; code: typeof LOCAL_PILOT_OFFLINE_PURGE_FENCE_FAILED }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

export function createLocalPilotOfflinePurgeFence(
  input: LocalPilotOfflinePurgeFenceInput,
): LocalPilotOfflinePurgeFence {
  try {
    return createFence(normalizeInput(input));
  } catch {
    return fail();
  }
}

export function renderLocalPilotOfflinePurgeFence(input: LocalPilotOfflinePurgeFenceInput): string {
  try {
    return JSON.stringify(createFence(normalizeInput(input)));
  } catch {
    return fail();
  }
}

export function parseLocalPilotOfflinePurgeFence(
  source: string,
  expected: LocalPilotOfflinePurgeFenceInput,
): LocalPilotOfflinePurgeFence {
  try {
    const normalized = normalizeInput(expected);
    if (
      typeof source !== 'string' ||
      source.length < 1 ||
      Buffer.byteLength(source, 'utf8') > MAX_FENCE_BYTES ||
      source.includes('\0') ||
      source.includes('\n') ||
      source.includes('\r')
    ) {
      return fail();
    }
    const parsed = JSON.parse(source) as unknown;
    if (!isExactRecord(parsed, FENCE_KEYS)) return fail();
    const exact = createFence(normalized);
    if (source !== JSON.stringify(parsed) || source !== JSON.stringify(exact)) return fail();
    return exact;
  } catch {
    return fail();
  }
}

export async function publishLocalPilotOfflinePurgeFence(
  path: string,
  input: LocalPilotOfflinePurgeFenceInput,
  uid: number,
  gid: number,
): Promise<LocalPilotOfflinePurgeFence> {
  let temporary: TemporaryFileIdentity | undefined;
  let directory: ExactDirectory | undefined;
  let temporaryAttempted = false;
  try {
    const normalized = normalizeInput(input);
    assertOwner(uid, gid);
    assertFencePath(path);
    directory = await openExactParentDirectory(dirname(path), uid, gid);
    await assertPathAbsent(path);

    const source = JSON.stringify(createFence(normalized));
    const temporaryPath = `${path}.${randomBytes(16).toString('hex')}.tmp`;
    temporaryAttempted = true;
    temporary = await writeTemporaryFence(temporaryPath, source, uid, gid);
    await assertSameDirectory(directory);
    await directory.handle.sync();
    await assertPathAbsent(path);
    await link(temporary.path, path);
    await directory.handle.sync();
    await removeExactTemporaryFile(temporary);
    temporary = undefined;
    await directory.handle.sync();
    await assertSameDirectory(directory);

    return await readFenceFile(path, normalized, uid, gid);
  } catch {
    return fail();
  } finally {
    try {
      if (temporary !== undefined) await removeExactTemporaryFile(temporary);
    } finally {
      if (temporaryAttempted) await directory?.handle.sync();
    }
    await directory?.handle.close().catch(() => undefined);
  }
}

export async function readLocalPilotOfflinePurgeFence(
  path: string,
  expected: LocalPilotOfflinePurgeFenceInput,
  uid: number,
  gid: number,
): Promise<LocalPilotOfflinePurgeFence> {
  let directory: ExactDirectory | undefined;
  try {
    const normalized = normalizeInput(expected);
    assertOwner(uid, gid);
    assertFencePath(path);
    directory = await openExactParentDirectory(dirname(path), uid, gid);
    const fence = await readFenceFile(path, normalized, uid, gid);
    await assertSameDirectory(directory);
    return fence;
  } catch {
    return fail();
  } finally {
    await directory?.handle.close().catch(() => undefined);
  }
}

type NormalizedInput = Readonly<{
  initializerImageId: string;
  initializationNonce: string;
  receiptSha256: string;
  migrations: LocalPilotPurgeFenceMigrations;
  requestId: string;
  stoppedAt: string;
}>;

type ExactDirectory = Readonly<{
  path: string;
  handle: FileHandle;
  identity: BigIntStats;
}>;

type TemporaryFileIdentity = Readonly<{
  path: string;
  identity: BigIntStats;
}>;

function normalizeInput(input: unknown): NormalizedInput {
  const candidate = exactRecord(input, INPUT_KEYS);
  const initializerImageId = exactString(candidate['initializerImageId']);
  const initializationNonce = exactString(candidate['initializationNonce']);
  const receiptSha256 = exactString(candidate['receiptSha256']);
  const requestId = exactString(candidate['requestId']);
  const stoppedAt = exactString(candidate['stoppedAt']);
  if (
    !matchesEntire(IMAGE_ID_PATTERN, initializerImageId) ||
    !matchesEntire(SHA256_PATTERN, initializationNonce) ||
    !matchesEntire(SHA256_PATTERN, receiptSha256) ||
    !matchesEntire(UUID_V7_PATTERN, requestId) ||
    !isCanonicalInstant(stoppedAt)
  ) {
    return fail();
  }
  return Object.freeze({
    initializerImageId,
    initializationNonce,
    receiptSha256,
    migrations: normalizeMigrations(candidate['migrations']),
    requestId,
    stoppedAt,
  });
}

function normalizeMigrations(value: unknown): LocalPilotPurgeFenceMigrations {
  if (!Array.isArray(value) || value.length !== 18) return fail();
  const entries = value.map((entry) => {
    const candidate = exactRecord(entry, ['name', 'sha256'] as const);
    return Object.freeze({
      name: exactString(candidate['name']),
      sha256: exactString(candidate['sha256']),
    });
  });
  const first = entries[0];
  const second = entries[1];
  const third = entries[2];
  const fourth = entries[3];
  const fifth = entries[4];
  const sixth = entries[5];
  const seventh = entries[6];
  const eighth = entries[7];
  const ninth = entries[8];
  const tenth = entries[9];
  const eleventh = entries[10];
  const twelfth = entries[11];
  const thirteenth = entries[12];
  const fourteenth = entries[13];
  const fifteenth = entries[14];
  const sixteenth = entries[15];
  const seventeenth = entries[16];
  const eighteenth = entries[17];
  const expectedFirst = LOCAL_PILOT_MIGRATIONS[0];
  const expectedSecond = LOCAL_PILOT_MIGRATIONS[1];
  const expectedThird = LOCAL_PILOT_MIGRATIONS[2];
  const expectedFourth = LOCAL_PILOT_MIGRATIONS[3];
  const expectedFifth = LOCAL_PILOT_MIGRATIONS[4];
  const expectedSixth = LOCAL_PILOT_MIGRATIONS[5];
  const expectedSeventh = LOCAL_PILOT_MIGRATIONS[6];
  const expectedEighth = LOCAL_PILOT_MIGRATIONS[7];
  const expectedNinth = LOCAL_PILOT_MIGRATIONS[8];
  const expectedTenth = LOCAL_PILOT_MIGRATIONS[9];
  const expectedEleventh = LOCAL_PILOT_MIGRATIONS[10];
  const expectedTwelfth = LOCAL_PILOT_MIGRATIONS[11];
  const expectedThirteenth = LOCAL_PILOT_MIGRATIONS[12];
  const expectedFourteenth = LOCAL_PILOT_MIGRATIONS[13];
  const expectedFifteenth = LOCAL_PILOT_MIGRATIONS[14];
  const expectedSixteenth = LOCAL_PILOT_MIGRATIONS[15];
  const expectedSeventeenth = LOCAL_PILOT_MIGRATIONS[16];
  const expectedEighteenth = LOCAL_PILOT_MIGRATIONS[17];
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
    expectedFirst === undefined ||
    expectedSecond === undefined ||
    expectedThird === undefined ||
    expectedFourth === undefined ||
    expectedFifth === undefined ||
    expectedSixth === undefined ||
    expectedSeventh === undefined ||
    expectedEighth === undefined ||
    expectedNinth === undefined ||
    expectedTenth === undefined ||
    expectedEleventh === undefined ||
    expectedTwelfth === undefined ||
    expectedThirteenth === undefined ||
    expectedFourteenth === undefined ||
    expectedFifteenth === undefined ||
    expectedSixteenth === undefined ||
    expectedSeventeenth === undefined ||
    expectedEighteenth === undefined ||
    first.name !== expectedFirst.name ||
    first.sha256 !== expectedFirst.sha256 ||
    second.name !== expectedSecond.name ||
    second.sha256 !== expectedSecond.sha256 ||
    third.name !== LOCAL_PILOT_PURGE_FENCE_MIGRATION_NAME ||
    third.name !== expectedThird.name ||
    third.sha256 !== expectedThird.sha256 ||
    fourth.name !== expectedFourth.name ||
    fourth.sha256 !== expectedFourth.sha256 ||
    fifth.name !== expectedFifth.name ||
    fifth.sha256 !== expectedFifth.sha256 ||
    sixth.name !== expectedSixth.name ||
    sixth.sha256 !== expectedSixth.sha256 ||
    seventh.name !== expectedSeventh.name ||
    seventh.sha256 !== expectedSeventh.sha256 ||
    eighth.name !== expectedEighth.name ||
    eighth.sha256 !== expectedEighth.sha256 ||
    ninth.name !== expectedNinth.name ||
    ninth.sha256 !== expectedNinth.sha256 ||
    tenth.name !== expectedTenth.name ||
    tenth.sha256 !== expectedTenth.sha256 ||
    eleventh.name !== expectedEleventh.name ||
    eleventh.sha256 !== expectedEleventh.sha256 ||
    twelfth.name !== expectedTwelfth.name ||
    twelfth.sha256 !== expectedTwelfth.sha256 ||
    thirteenth.name !== expectedThirteenth.name ||
    thirteenth.sha256 !== expectedThirteenth.sha256 ||
    fourteenth.name !== expectedFourteenth.name ||
    fourteenth.sha256 !== expectedFourteenth.sha256 ||
    fifteenth.name !== expectedFifteenth.name ||
    fifteenth.sha256 !== expectedFifteenth.sha256 ||
    sixteenth.name !== expectedSixteenth.name ||
    sixteenth.sha256 !== expectedSixteenth.sha256 ||
    seventeenth.name !== expectedSeventeenth.name ||
    seventeenth.sha256 !== expectedSeventeenth.sha256 ||
    eighteenth.name !== expectedEighteenth.name ||
    eighteenth.sha256 !== expectedEighteenth.sha256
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

function createFence(input: NormalizedInput): LocalPilotOfflinePurgeFence {
  return Object.freeze({
    contract: LOCAL_PILOT_OFFLINE_PURGE_FENCE_CONTRACT,
    profile: PROFILE.profile,
    initializerImageId: input.initializerImageId,
    initializationNonce: input.initializationNonce,
    receiptSha256: input.receiptSha256,
    migrations: input.migrations,
    principals: Object.freeze({
      householdId: PROFILE.principals.householdId,
      husbandMemberId: PROFILE.principals.husbandMemberId,
      wifeMemberId: PROFILE.principals.wifeMemberId,
    }),
    requestId: input.requestId,
    stopUseEpoch: 1,
    stoppedAt: input.stoppedAt,
    targetStatus: LOCAL_PILOT_OFFLINE_PURGE_FENCE_TARGET_STATUS,
  });
}

async function openExactParentDirectory(
  path: string,
  uid: number,
  gid: number,
): Promise<ExactDirectory> {
  if (
    process.platform === 'win32' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0 ||
    typeof constants.O_DIRECTORY !== 'number' ||
    constants.O_DIRECTORY === 0 ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    (await realpath(path)) !== path
  ) {
    return fail();
  }
  const linked = await lstat(path, { bigint: true });
  assertDirectoryMetadata(linked, uid, gid);
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameIdentity(linked, opened);
    assertDirectoryMetadata(opened, uid, gid);
    return Object.freeze({ path, handle, identity: opened });
  } catch {
    await handle.close().catch(() => undefined);
    return fail();
  }
}

async function assertSameDirectory(directory: ExactDirectory): Promise<void> {
  if ((await realpath(directory.path)) !== directory.path) return fail();
  const linked = await lstat(directory.path, { bigint: true });
  const opened = await directory.handle.stat({ bigint: true });
  assertSameDirectoryIdentity(directory.identity, linked);
  assertSameDirectoryIdentity(directory.identity, opened);
}

async function writeTemporaryFence(
  path: string,
  source: string,
  uid: number,
  gid: number,
): Promise<TemporaryFileIdentity> {
  const bytes = Buffer.from(source, 'utf8');
  let handle: FileHandle | undefined;
  let initialIdentity: BigIntStats | undefined;
  let completedIdentity: BigIntStats | undefined;
  let failed = false;
  let failure: unknown;
  try {
    if (
      bytes.byteLength < 1 ||
      bytes.byteLength > MAX_FENCE_BYTES ||
      bytes.includes(0) ||
      source.includes('\n') ||
      source.includes('\r')
    ) {
      return fail();
    }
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
    assertFileMetadata(stats, uid, gid, bytes.byteLength, 1n);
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

async function removeExactTemporaryFile(temporary: TemporaryFileIdentity): Promise<void> {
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

async function readFenceFile(
  path: string,
  expected: NormalizedInput,
  uid: number,
  gid: number,
): Promise<LocalPilotOfflinePurgeFence> {
  const linked = await lstat(path, { bigint: true });
  assertFileMetadata(linked, uid, gid, MAX_FENCE_BYTES, 1n, true);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    assertSameIdentity(linked, before);
    assertFileMetadata(before, uid, gid, MAX_FENCE_BYTES, 1n, true);
    const bytes = await handle.readFile();
    try {
      const after = await handle.stat({ bigint: true });
      assertSameStableFile(before, after);
      if (bytes.byteLength < 1 || bytes.byteLength > MAX_FENCE_BYTES || bytes.includes(0)) {
        return fail();
      }
      const source = UTF8.decode(bytes);
      return parseLocalPilotOfflinePurgeFence(source, expected);
    } finally {
      bytes.fill(0);
    }
  } finally {
    await handle.close();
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

function assertFencePath(path: unknown): asserts path is string {
  if (
    typeof path !== 'string' ||
    path.includes('\0') ||
    !isAbsolute(path) ||
    path.endsWith('/') ||
    normalize(path) !== path ||
    basename(path) !== LOCAL_PILOT_OFFLINE_PURGE_FENCE_BASENAME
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
  maximum = false,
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

function isCanonicalInstant(value: string): boolean {
  if (!matchesEntire(ISO_INSTANT_PATTERN, value)) return false;
  const timestamp = Date.parse(value);
  return Number.isSafeInteger(timestamp) && new Date(timestamp).toISOString() === value;
}

function matchesEntire(pattern: RegExp, value: string): boolean {
  return pattern.exec(value)?.[0] === value;
}

function fail(): never {
  throw new LocalPilotOfflinePurgeFenceError();
}
