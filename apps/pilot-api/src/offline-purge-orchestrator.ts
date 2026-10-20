import { Buffer } from 'node:buffer';
import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, isAbsolute, normalize } from 'node:path';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';
import type { MigrationConnectionProvider } from '@parenting-assistant/db';
import {
  applyLocalPilotPurgeWatermark,
  LocalPilotPurgeAttestationError,
  LocalPilotPurgeCommitOutcomeUnknownError,
  type LocalPilotMaintenanceCoordinates,
  type LocalPilotPurgeResult,
  type LocalPilotPurgeWatermark,
  LocalPilotPurgeValidationError,
} from '@parenting-assistant/db/local-pilot-purge';

import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';
import {
  attestLocalPilotPrimaryPurgeRootBinding,
  localPilotPurgeWatermarkBindingContext,
  type LocalPilotPurgeRootBinding,
} from './offline-purge-root-binding.js';
import {
  type LocalPilotCompletedPurgeWatermarkInput,
  type LocalPilotDeletionWatermarkInput,
  type LocalPilotDeletionWatermarkReceipt,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS,
  type LocalPilotPurgeWatermarkMigrations,
  publishLocalPilotOfflineDeletionWatermark,
  publishLocalPilotOfflinePurgeWatermark,
  readLocalPilotOfflineDeletionWatermark,
  readLocalPilotOfflinePurgeWatermark,
  recoverLocalPilotOfflinePurgeWatermarkPublication,
} from './offline-purge-watermark.js';

export const LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED =
  'LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED' as const;
export const LOCAL_PILOT_OFFLINE_PURGE_MAX_DATABASE_ATTEMPTS = 2 as const;
export const LOCAL_PILOT_OFFLINE_PURGE_PHASE = Object.freeze({
  primary: 'primary_purge',
  quarantineReplay: 'quarantine_replay',
} as const);
export const LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE = Object.freeze({
  none: 'none',
  afterDeletionWatermark: 'after_deletion_watermark',
  beforeDatabase: 'before_database',
  afterDatabaseResult: 'after_database_result',
  beforeFinalWatermark: 'before_final_watermark',
} as const);

export type LocalPilotOfflinePurgeFailureStage =
  (typeof LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE)[keyof typeof LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE];

export type LocalPilotOfflinePurgePhase =
  (typeof LOCAL_PILOT_OFFLINE_PURGE_PHASE)[keyof typeof LOCAL_PILOT_OFFLINE_PURGE_PHASE];

export type LocalPilotOfflinePurgeOrchestrationInput = Readonly<{
  deletionReceipt: LocalPilotDeletionWatermarkReceipt;
  purgeRequestId: string;
  purgedAt: string;
  migrations: LocalPilotPurgeWatermarkMigrations;
  phase: LocalPilotOfflinePurgePhase;
  rootBinding: LocalPilotPurgeRootBinding;
  watermarkRoot: string;
  watermarkKey: Buffer;
  watermarkUid: number;
  watermarkGid: number;
  maintenanceProvider: MigrationConnectionProvider;
  maintenanceCoordinates: LocalPilotMaintenanceCoordinates;
  failureStage: LocalPilotOfflinePurgeFailureStage;
}>;

const INPUT_KEYS = [
  'deletionReceipt',
  'failureStage',
  'maintenanceCoordinates',
  'maintenanceProvider',
  'migrations',
  'phase',
  'purgedAt',
  'purgeRequestId',
  'rootBinding',
  'watermarkGid',
  'watermarkKey',
  'watermarkRoot',
  'watermarkUid',
] as const;
const DELETION_RECEIPT_KEYS = [
  'deletionRequestId',
  'householdId',
  'requestedByMemberId',
  'stopUseEpoch',
  'stoppedAt',
] as const;
const COORDINATE_KEYS = ['issuerRole', 'maintenanceRole', 'runtimeRole', 'schemaName'] as const;
const RESULT_KEYS = [
  'deletionRequestId',
  'householdId',
  'purgeEpoch',
  'purgedAt',
  'purgeRequestId',
  'requestedByMemberId',
  'status',
  'stoppedAt',
  'stopUseEpoch',
  'watermarkSequence',
] as const;
const MIGRATION_KEYS = ['name', 'sha256'] as const;
const UUID_V7_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const WATERMARK_KEY_BYTES = 32;
const DIRECTORY_MODE = 0o700n;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const FAILURE_STAGES = new Set<unknown>(Object.values(LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE));
const PHASES = new Set<unknown>(Object.values(LOCAL_PILOT_OFFLINE_PURGE_PHASE));

type NormalizedInput = Readonly<{
  deletionReceipt: LocalPilotDeletionWatermarkReceipt;
  purgeRequestId: string;
  purgedAt: string;
  migrations: LocalPilotPurgeWatermarkMigrations;
  phase: LocalPilotOfflinePurgePhase;
  rootBinding: LocalPilotPurgeRootBinding;
  watermarkRoot: string;
  watermarkKey: Buffer;
  watermarkUid: number;
  watermarkGid: number;
  maintenanceProvider: MigrationConnectionProvider;
  maintenanceCoordinates: LocalPilotMaintenanceCoordinates;
  failureStage: LocalPilotOfflinePurgeFailureStage;
}>;

type WatermarkChainState = 'empty' | 'deletion_only' | 'completed';

export class LocalPilotOfflinePurgeOrchestrationError extends Error {
  readonly code = LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED;

  constructor() {
    super(LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED);
    this.name = 'LocalPilotOfflinePurgeOrchestrationError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{
    name: string;
    code: typeof LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED;
  }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return this.toString();
  }
}

/**
 * Publishes stop-use authority before invoking the one-shot maintenance
 * capability and reports success only after the exact final chain is durable.
 */
export async function orchestrateLocalPilotOfflinePurge(
  rawInput: LocalPilotOfflinePurgeOrchestrationInput,
): Promise<LocalPilotPurgeResult> {
  let input: NormalizedInput | undefined;
  try {
    input = normalizeInput(rawInput);
    const deletionInput = deletionWatermarkInput(input);
    const expectedResult = expectedPurgeResult(input);
    const completedInput = completedWatermarkInput(input, expectedResult);
    let chainState = await classifyWatermarkChain(input, deletionInput, completedInput);
    if (
      input.phase === LOCAL_PILOT_OFFLINE_PURGE_PHASE.quarantineReplay &&
      chainState !== 'completed'
    ) {
      return fail();
    }

    if (chainState === 'empty') {
      // Keep the authenticated publication check adjacent to sequence 1 so classification cannot
      // create a window in which rollback artifacts drift before authority advances.
      await attestLocalPilotPrimaryPurgeRootBinding(input.rootBinding);
      await publishLocalPilotOfflineDeletionWatermark(
        input.watermarkRoot,
        deletionInput,
        input.watermarkKey,
        input.watermarkUid,
        input.watermarkGid,
        input.rootBinding,
      );
      chainState = 'deletion_only';
    }

    injectFailure(input.failureStage, 'after_deletion_watermark');
    if (chainState === 'deletion_only') {
      await readLocalPilotOfflineDeletionWatermark(
        input.watermarkRoot,
        deletionInput,
        input.watermarkKey,
        input.watermarkUid,
        input.watermarkGid,
        input.rootBinding,
      );
    }
    injectFailure(input.failureStage, 'before_database');

    if (input.phase === LOCAL_PILOT_OFFLINE_PURGE_PHASE.primary && chainState === 'deletion_only') {
      // Sequence 1 is durable but the database purge has not yet been proven. Reauthenticate the
      // exact rollback set adjacent to the destructive database call, covering post-sequence drift.
      await attestLocalPilotPrimaryPurgeRootBinding(input.rootBinding);
    }

    const result = await applyDatabaseWithOneBoundedReattestation(input, expectedResult);
    injectFailure(input.failureStage, 'after_database_result');

    const exactCompletedInput = completedWatermarkInput(input, result);
    injectFailure(input.failureStage, 'before_final_watermark');
    if (chainState !== 'completed') {
      await publishLocalPilotOfflinePurgeWatermark(
        input.watermarkRoot,
        exactCompletedInput,
        input.watermarkKey,
        input.watermarkUid,
        input.watermarkGid,
        input.rootBinding,
      );
    }
    await readLocalPilotOfflinePurgeWatermark(
      input.watermarkRoot,
      exactCompletedInput,
      input.watermarkKey,
      input.watermarkUid,
      input.watermarkGid,
      input.rootBinding,
    );
    return result;
  } catch {
    throw new LocalPilotOfflinePurgeOrchestrationError();
  } finally {
    input?.watermarkKey.fill(0);
  }
}

async function classifyWatermarkChain(
  input: NormalizedInput,
  deletionInput: LocalPilotDeletionWatermarkInput,
  completedInput: LocalPilotCompletedPurgeWatermarkInput,
): Promise<WatermarkChainState> {
  if (input.phase === LOCAL_PILOT_OFFLINE_PURGE_PHASE.primary) {
    await recoverLocalPilotOfflinePurgeWatermarkPublication(
      input.watermarkRoot,
      completedInput,
      input.watermarkKey,
      input.watermarkUid,
      input.watermarkGid,
      input.rootBinding,
    );
  }
  const stats = await lstat(input.watermarkRoot, { bigint: true });
  assertExactWatermarkRoot(stats, input);
  if ((await realpath(input.watermarkRoot)) !== input.watermarkRoot) fail();
  const entries = await readdir(input.watermarkRoot, { withFileTypes: true });
  if (entries.length === 0) return 'empty';
  if (exactEntries(entries, [LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME])) {
    await readLocalPilotOfflineDeletionWatermark(
      input.watermarkRoot,
      deletionInput,
      input.watermarkKey,
      input.watermarkUid,
      input.watermarkGid,
      input.rootBinding,
    );
    return 'deletion_only';
  }
  if (
    exactEntries(entries, [
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
    ])
  ) {
    await readLocalPilotOfflinePurgeWatermark(
      input.watermarkRoot,
      completedInput,
      input.watermarkKey,
      input.watermarkUid,
      input.watermarkGid,
      input.rootBinding,
    );
    return 'completed';
  }
  return fail();
}

async function applyDatabaseWithOneBoundedReattestation(
  input: NormalizedInput,
  expected: LocalPilotPurgeResult,
): Promise<LocalPilotPurgeResult> {
  const watermark = databaseWatermark(input);
  for (let attempt = 1; attempt <= LOCAL_PILOT_OFFLINE_PURGE_MAX_DATABASE_ATTEMPTS; attempt += 1) {
    try {
      const result = await applyLocalPilotPurgeWatermark(
        input.maintenanceProvider,
        input.maintenanceCoordinates,
        watermark,
      );
      return exactPurgeResult(result, expected);
    } catch (error) {
      if (
        error instanceof LocalPilotPurgeValidationError ||
        error instanceof LocalPilotPurgeAttestationError ||
        !(error instanceof LocalPilotPurgeCommitOutcomeUnknownError) ||
        attempt === LOCAL_PILOT_OFFLINE_PURGE_MAX_DATABASE_ATTEMPTS
      ) {
        return fail();
      }
      // A second apply uses a fresh one-shot connection and the same frozen
      // fields to re-attest an indeterminate first COMMIT outcome.
    }
  }
  return fail();
}

function normalizeInput(value: unknown): NormalizedInput {
  const input = exactRecord(value, INPUT_KEYS);
  const deletionReceipt = normalizeDeletionReceipt(input['deletionReceipt']);
  const purgeRequestId = exactUuid(input['purgeRequestId']);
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
  const migrations = normalizeMigrations(input['migrations']);
  const watermarkRoot = exactWatermarkRootPath(input['watermarkRoot']);
  const watermarkKey = copyKey(input['watermarkKey']);
  try {
    const watermarkUid = exactOwner(input['watermarkUid']);
    const watermarkGid = exactOwner(input['watermarkGid']);
    const rootBinding = localPilotPurgeWatermarkBindingContext(
      input['rootBinding'],
      watermarkRoot,
      watermarkUid,
      watermarkGid,
    ).binding;
    const phase = exactPhase(input['phase']);
    const maintenanceProvider = exactProvider(input['maintenanceProvider']);
    const maintenanceCoordinates = normalizeCoordinates(input['maintenanceCoordinates']);
    const failureStage = exactFailureStage(input['failureStage']);
    return Object.freeze({
      deletionReceipt,
      purgeRequestId,
      purgedAt,
      migrations,
      phase,
      rootBinding,
      watermarkRoot,
      watermarkKey,
      watermarkUid,
      watermarkGid,
      maintenanceProvider,
      maintenanceCoordinates,
      failureStage,
    });
  } catch {
    watermarkKey.fill(0);
    return fail();
  }
}

function exactPhase(value: unknown): LocalPilotOfflinePurgePhase {
  if (!PHASES.has(value)) return fail();
  return value as LocalPilotOfflinePurgePhase;
}

function normalizeDeletionReceipt(value: unknown): LocalPilotDeletionWatermarkReceipt {
  if (!Object.isFrozen(value)) return fail();
  const receipt = exactRecord(value, DELETION_RECEIPT_KEYS);
  const deletionRequestId = exactUuid(receipt['deletionRequestId']);
  const stoppedAt = exactInstant(receipt['stoppedAt']);
  if (
    receipt['householdId'] !== PROFILE.principals.householdId ||
    receipt['requestedByMemberId'] !== PROFILE.principals.husbandMemberId ||
    receipt['stopUseEpoch'] !== 1 ||
    deletionRequestId === PROFILE.principals.householdId ||
    deletionRequestId === PROFILE.principals.husbandMemberId
  ) {
    return fail();
  }
  return Object.freeze({
    deletionRequestId,
    householdId: PROFILE.principals.householdId,
    requestedByMemberId: PROFILE.principals.husbandMemberId,
    stopUseEpoch: 1,
    stoppedAt,
  });
}

function normalizeMigrations(value: unknown): LocalPilotPurgeWatermarkMigrations {
  if (
    !Array.isArray(value) ||
    !Object.isFrozen(value) ||
    value.length !== LOCAL_PILOT_MIGRATIONS.length
  ) {
    return fail();
  }
  for (const [index, candidate] of value.entries()) {
    if (!Object.isFrozen(candidate)) return fail();
    const migration = exactRecord(candidate, MIGRATION_KEYS);
    const expected = LOCAL_PILOT_MIGRATIONS[index];
    if (
      expected === undefined ||
      migration['name'] !== expected.name ||
      migration['sha256'] !== expected.sha256
    ) {
      fail();
    }
  }
  return LOCAL_PILOT_MIGRATIONS;
}

function normalizeCoordinates(value: unknown): LocalPilotMaintenanceCoordinates {
  const coordinates = exactRecord(value, COORDINATE_KEYS);
  if (
    coordinates['issuerRole'] !== PROFILE.coordinates.issuerRole ||
    coordinates['maintenanceRole'] !== PROFILE.coordinates.maintenanceRole ||
    coordinates['runtimeRole'] !== PROFILE.coordinates.runtimeRole ||
    coordinates['schemaName'] !== PROFILE.coordinates.schemaName
  ) {
    return fail();
  }
  return Object.freeze({
    issuerRole: PROFILE.coordinates.issuerRole,
    maintenanceRole: PROFILE.coordinates.maintenanceRole,
    runtimeRole: PROFILE.coordinates.runtimeRole,
    schemaName: PROFILE.coordinates.schemaName,
  });
}

function exactProvider(value: unknown): MigrationConnectionProvider {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('connect' in value) ||
    typeof value.connect !== 'function'
  ) {
    return fail();
  }
  return value as MigrationConnectionProvider;
}

function exactPurgeResult(value: unknown, expected: LocalPilotPurgeResult): LocalPilotPurgeResult {
  if (!Object.isFrozen(value)) return fail();
  const result = exactRecord(value, RESULT_KEYS);
  for (const key of RESULT_KEYS) {
    if (result[key] !== expected[key]) return fail();
  }
  return expected;
}

function expectedPurgeResult(input: NormalizedInput): LocalPilotPurgeResult {
  return Object.freeze({
    purgeRequestId: input.purgeRequestId,
    householdId: input.deletionReceipt.householdId,
    deletionRequestId: input.deletionReceipt.deletionRequestId,
    requestedByMemberId: input.deletionReceipt.requestedByMemberId,
    stopUseEpoch: 1,
    purgeEpoch: 1,
    watermarkSequence: 2,
    status: LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS,
    stoppedAt: input.deletionReceipt.stoppedAt,
    purgedAt: input.purgedAt,
  });
}

function databaseWatermark(input: NormalizedInput): LocalPilotPurgeWatermark {
  return Object.freeze({
    purgeRequestId: input.purgeRequestId,
    householdId: input.deletionReceipt.householdId,
    deletionRequestId: input.deletionReceipt.deletionRequestId,
    requestedByMemberId: input.deletionReceipt.requestedByMemberId,
    stopUseEpoch: 1,
    purgeEpoch: 1,
    watermarkSequence: 2,
    stoppedAt: input.deletionReceipt.stoppedAt,
    purgedAt: input.purgedAt,
  });
}

function deletionWatermarkInput(input: NormalizedInput): LocalPilotDeletionWatermarkInput {
  return Object.freeze({
    migrations: input.migrations,
    deletionReceipt: input.deletionReceipt,
    purgeRequestId: input.purgeRequestId,
    purgedAt: input.purgedAt,
  });
}

function completedWatermarkInput(
  input: NormalizedInput,
  result: LocalPilotPurgeResult,
): LocalPilotCompletedPurgeWatermarkInput {
  return Object.freeze({
    migrations: input.migrations,
    deletionReceipt: input.deletionReceipt,
    purgeReceipt: Object.freeze({
      purgeRequestId: result.purgeRequestId,
      householdId: PROFILE.principals.householdId,
      deletionRequestId: result.deletionRequestId,
      requestedByMemberId: PROFILE.principals.husbandMemberId,
      stopUseEpoch: 1,
      purgeEpoch: 1,
      watermarkSequence: 2,
      status: LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_STATUS,
      stoppedAt: result.stoppedAt,
      purgedAt: result.purgedAt,
    }),
  });
}

function injectFailure(
  observed: LocalPilotOfflinePurgeFailureStage,
  expected: Exclude<LocalPilotOfflinePurgeFailureStage, 'none'>,
): void {
  if (observed === expected) fail();
}

function assertExactWatermarkRoot(stats: BigIntStats, input: NormalizedInput): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(input.watermarkUid) ||
    stats.gid !== BigInt(input.watermarkGid) ||
    (stats.mode & 0o7777n) !== DIRECTORY_MODE
  ) {
    fail();
  }
}

function exactEntries(entries: Dirent[], expected: readonly string[]): boolean {
  return (
    entries.length === expected.length &&
    entries.every(
      (entry) => entry.isFile() && !entry.isSymbolicLink() && expected.includes(entry.name),
    ) &&
    expected.every((name) => entries.some((entry) => entry.name === name))
  );
}

function exactWatermarkRootPath(value: unknown): string {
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
  return value;
}

function copyKey(value: unknown): Buffer {
  if (!Buffer.isBuffer(value) || value.byteLength !== WATERMARK_KEY_BYTES) return fail();
  return Buffer.from(value);
}

function exactOwner(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 2_147_483_647
  ) {
    return fail();
  }
  return value;
}

function exactFailureStage(value: unknown): LocalPilotOfflinePurgeFailureStage {
  if (!FAILURE_STAGES.has(value)) return fail();
  return value as LocalPilotOfflinePurgeFailureStage;
}

function exactUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID_V7_PATTERN.test(value)) return fail();
  return value;
}

function exactInstant(value: unknown): string {
  if (typeof value !== 'string' || !ISO_INSTANT_PATTERN.test(value)) return fail();
  const parsed = new Date(value);
  if (
    Number.isNaN(parsed.valueOf()) ||
    parsed.toISOString() !== value ||
    parsed.valueOf() > Date.now()
  ) {
    return fail();
  }
  return value;
}

function exactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail();
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return fail();
  const observed = Reflect.ownKeys(value);
  const expected = [...keys].sort();
  if (
    observed.length !== expected.length ||
    !observed.every((key) => typeof key === 'string' && hasOwnDataProperty(value, key)) ||
    !(observed as string[]).toSorted().every((key, index) => key === expected[index])
  ) {
    return fail();
  }
  return value as Record<Keys[number], unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return (
    descriptor !== undefined &&
    'value' in descriptor &&
    descriptor.get === undefined &&
    descriptor.set === undefined
  );
}

function fail(): never {
  throw new LocalPilotOfflinePurgeOrchestrationError();
}
