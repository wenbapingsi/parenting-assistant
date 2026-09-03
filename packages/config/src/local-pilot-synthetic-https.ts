import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises';
import { posix } from 'node:path';

import { LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC } from './local-real-text-pilot-secret-files.js';

export const LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE_ID = 'local-pilot-synthetic-https-v1' as const;
export const LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT = '/run/secrets' as const;
export const LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT = '/run/parenting-pilot/secrets' as const;

export const LOCAL_PILOT_SYNTHETIC_TURN_CORPUS = Object.freeze({
  id: 'local-pilot-synthetic-turn-v1' as const,
  provenance: 'code_owned_public_synthetic_fixture' as const,
  reviewedAt: '2026-08-28' as const,
  sha256: 'dd61763e985e2aaffff6cab4526319639aabad39e4a653dbfc78dfa7e41c06ff' as const,
  text: '这是固定公开合成语料，仅用于本地 HTTPS 试点验证。' as const,
});

export const LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE = Object.freeze({
  profile: LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE_ID,
  audience: 'https://127.0.0.1:3443' as const,
  listen: Object.freeze({ host: '0.0.0.0' as const, port: 3443 as const }),
  deployment: Object.freeze({
    host: 'postgresql' as const,
    port: 5432 as const,
    databaseName: 'parenting_pilot_synthetic_v1' as const,
  }),
  coordinates: Object.freeze({
    migratorRole: 'parenting_pilot_synthetic_migrator_v1' as const,
    issuerRole: 'parenting_pilot_synthetic_issuer_v1' as const,
    maintenanceRole: 'parenting_pilot_synthetic_maintenance_v1' as const,
    runtimeRole: 'parenting_pilot_synthetic_runtime_v1' as const,
    schemaName: 'local_pilot_synthetic_v1' as const,
  }),
  principals: Object.freeze({
    householdId: '00000000-0000-7000-8000-000000000041' as const,
    husbandMemberId: '00000000-0000-7000-8000-000000000042' as const,
    wifeMemberId: '00000000-0000-7000-8000-000000000043' as const,
  }),
  secretSourceRoot: LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT,
  appSecretRoot: LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT,
  readinessPath: '/pilot/v1/synthetic-readiness' as const,
  shutdownDeadlineMs: 8_000 as const,
  acceptsFamilyData: false as const,
  networkPolicy: 'deny_intent' as const,
  networkEgressApproved: false as const,
  provider: false as const,
  channel: false as const,
  queue: false as const,
  worker: false as const,
  outbox: false as const,
  model: false as const,
  executableSkills: false as const,
  corpus: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS,
});

export const LOCAL_PILOT_SYNTHETIC_SECRET_BOOTSTRAP_ERROR_CODE =
  'LOCAL_PILOT_SYNTHETIC_SECRET_BOOTSTRAP_FAILED' as const;

const ERROR_MESSAGE = LOCAL_PILOT_SYNTHETIC_SECRET_BOOTSTRAP_ERROR_CODE;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

type SecretBasename = (typeof LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC)[number]['basename'];

type FileIdentity = Readonly<{
  basename: SecretBasename;
  dev: bigint;
  ino: bigint;
}>;

type SourceSecret = Readonly<{
  bytes: Buffer;
  basename: SecretBasename;
  snapshot: BigIntStats;
  maxBytes: number;
}>;

type CustodyState = {
  active: boolean;
  closePromise: Promise<void> | undefined;
  readonly rootIdentity: Readonly<{ dev: bigint; ino: bigint; uid: bigint; gid: bigint }>;
  readonly files: readonly FileIdentity[];
};

const CUSTODY_STATES = new WeakMap<LocalPilotSyntheticSecretCustody, CustodyState>();

export class LocalPilotSyntheticSecretBootstrapError extends Error {
  readonly code = LOCAL_PILOT_SYNTHETIC_SECRET_BOOTSTRAP_ERROR_CODE;

  constructor() {
    super(ERROR_MESSAGE);
    this.name = 'LocalPilotSyntheticSecretBootstrapError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{
    name: string;
    code: typeof LOCAL_PILOT_SYNTHETIC_SECRET_BOOTSTRAP_ERROR_CODE;
  }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return `${this.name}: ${this.code}`;
  }
}

/**
 * Owns only the app-private tmpfs copies. Docker's app-readable source mount
 * files remain readable until the container is destroyed and are deliberately
 * not represented as disposable or atomically rotatable by this handle.
 */
export type LocalPilotSyntheticSecretCustody = Readonly<{
  readonly secretRoot: typeof LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT;
  dispose(): Promise<void>;
}>;

/** Rejects copies, lookalikes and custody handles whose cleanup has begun. */
export function isLocalPilotSyntheticSecretCustody(
  value: unknown,
): value is LocalPilotSyntheticSecretCustody {
  try {
    if (typeof value !== 'object' || value === null || !Object.isFrozen(value)) return false;
    const state = CUSTODY_STATES.get(value as LocalPilotSyntheticSecretCustody);
    if (state?.active !== true) return false;
    return ['secretRoot', 'dispose'].every(
      (property) => Object.getOwnPropertyDescriptor(value, property)?.enumerable === false,
    );
  } catch {
    return false;
  }
}

/**
 * Copies exactly seven 0400 Docker secret mounts from the fixed root:root 0755
 * source directory into the app-owned tmpfs root. Source files must expose
 * either the complete app uid/gid tuple or Docker Desktop's complete root/root
 * bind-mount tuple. This function has no input, environment switch or alternate
 * path.
 */
export async function bootstrapLocalPilotSyntheticDockerSecrets(): Promise<LocalPilotSyntheticSecretCustody> {
  const createdFiles: FileIdentity[] = [];
  const sourceSnapshots: SourceSecret[] = [];
  let targetRootIdentity: CustodyState['rootIdentity'] | undefined;
  try {
    attestCodeOwnedCorpus();
    assertSupportedPosixIdentity();
    const effectiveUserId = process.geteuid?.();
    const effectiveGroupId = process.getegid?.();
    if (effectiveUserId === undefined || effectiveGroupId === undefined) invalid();
    if (effectiveUserId === 0 || effectiveGroupId === 0) invalid();

    const sourceBefore = await lstat(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT, {
      bigint: true,
    });
    assertSourceRoot(sourceBefore);
    if (
      (await realpath(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT)) !==
      LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT
    ) {
      invalid();
    }
    assertExactSourceDirectory(
      await readdir(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT, {
        withFileTypes: true,
      }),
    );
    sourceSnapshots.push(...(await captureSourceFiles(effectiveUserId, effectiveGroupId)));

    const targetBefore = await lstat(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, { bigint: true });
    assertTargetRoot(targetBefore, effectiveUserId, effectiveGroupId);
    if (
      (await realpath(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT)) !==
      LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT
    ) {
      invalid();
    }
    if ((await readdir(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT)).length !== 0) invalid();
    targetRootIdentity = Object.freeze({
      dev: targetBefore.dev,
      ino: targetBefore.ino,
      uid: targetBefore.uid,
      gid: targetBefore.gid,
    });

    for (const spec of LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC) {
      const snapshot = sourceSnapshots.find(({ basename }) => basename === spec.basename);
      if (snapshot === undefined) invalid();
      const source = await readStableDockerSecret(snapshot, effectiveUserId, effectiveGroupId);
      try {
        createdFiles.push(
          await createPrivateTargetCopy(
            spec.basename,
            source.bytes,
            effectiveUserId,
            effectiveGroupId,
          ),
        );
      } finally {
        source.bytes.fill(0);
      }
    }

    await revalidateSourceFiles(sourceSnapshots, effectiveUserId, effectiveGroupId);

    const sourceAfter = await lstat(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT, {
      bigint: true,
    });
    assertSourceRoot(sourceAfter);
    assertStableFile(sourceBefore, sourceAfter);
    assertExactSourceDirectory(
      await readdir(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT, {
        withFileTypes: true,
      }),
    );

    const targetAfter = await lstat(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, { bigint: true });
    assertTargetRoot(targetAfter, effectiveUserId, effectiveGroupId);
    assertSameIdentity(targetBefore, targetAfter);
    await assertExactTargetCopies(createdFiles, effectiveUserId, effectiveGroupId);

    return exposeCustody(targetRootIdentity, Object.freeze([...createdFiles]));
  } catch {
    if (targetRootIdentity !== undefined) {
      await removeOwnedCopies(targetRootIdentity, createdFiles).catch(() => undefined);
    }
    throw new LocalPilotSyntheticSecretBootstrapError();
  }
}

async function captureSourceFiles(
  effectiveUserId: number,
  effectiveGroupId: number,
): Promise<SourceSecret[]> {
  const captured: SourceSecret[] = [];
  for (const spec of LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC) {
    const sourcePath = posix.join(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT, spec.basename);
    const snapshot = await lstat(sourcePath, { bigint: true });
    assertSourceFile(snapshot, spec.maxBytes, effectiveUserId, effectiveGroupId);
    captured.push(
      Object.freeze({
        bytes: Buffer.alloc(0),
        basename: spec.basename,
        snapshot,
        maxBytes: spec.maxBytes,
      }),
    );
  }
  return captured;
}

function attestCodeOwnedCorpus(): void {
  if (
    !SHA256_PATTERN.test(LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.sha256) ||
    createHash('sha256').update(LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text, 'utf8').digest('hex') !==
      LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.sha256
  ) {
    invalid();
  }
}

function assertSupportedPosixIdentity(): void {
  if (
    process.platform === 'win32' ||
    typeof process.getuid !== 'function' ||
    typeof process.geteuid !== 'function' ||
    typeof process.getgid !== 'function' ||
    typeof process.getegid !== 'function' ||
    process.getuid() !== process.geteuid() ||
    process.getgid() !== process.getegid() ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    constants.O_NOFOLLOW === 0
  ) {
    invalid();
  }
}

function assertSourceRoot(stats: BigIntStats): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== 0n ||
    stats.gid !== 0n ||
    (stats.mode & 0o7777n) !== 0o755n
  ) {
    invalid();
  }
}

function assertTargetRoot(
  stats: BigIntStats,
  effectiveUserId: number,
  effectiveGroupId: number,
): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(effectiveUserId) ||
    stats.gid !== BigInt(effectiveGroupId) ||
    (stats.mode & 0o7777n) !== 0o700n
  ) {
    invalid();
  }
}

function assertExactSourceDirectory(entries: readonly Dirent[]): void {
  if (entries.length !== LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.length) invalid();
  const expected = new Set<string>(
    LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.map(({ basename }) => basename),
  );
  for (const entry of entries) {
    if (!expected.delete(entry.name) || !entry.isFile() || entry.isSymbolicLink()) invalid();
  }
  if (expected.size !== 0) invalid();
}

function assertSourceFile(
  stats: BigIntStats,
  maxBytes: number,
  effectiveUserId: number,
  effectiveGroupId: number,
): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    !isExactDockerSecretSourceOwnership(stats.uid, stats.gid, effectiveUserId, effectiveGroupId) ||
    (stats.mode & 0o7777n) !== 0o400n ||
    stats.size < 1n ||
    stats.size > BigInt(maxBytes)
  ) {
    invalid();
  }
}

function isExactDockerSecretSourceOwnership(
  observedUserId: bigint,
  observedGroupId: bigint,
  effectiveUserId: number,
  effectiveGroupId: number,
): boolean {
  return (
    (observedUserId === BigInt(effectiveUserId) && observedGroupId === BigInt(effectiveGroupId)) ||
    (observedUserId === 0n && observedGroupId === 0n)
  );
}

function assertTargetFile(
  stats: BigIntStats,
  effectiveUserId: number,
  effectiveGroupId: number,
  size: number,
): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.uid !== BigInt(effectiveUserId) ||
    stats.gid !== BigInt(effectiveGroupId) ||
    (stats.mode & 0o7777n) !== 0o400n ||
    stats.size !== BigInt(size)
  ) {
    invalid();
  }
}

async function readStableDockerSecret(
  source: SourceSecret,
  effectiveUserId: number,
  effectiveGroupId: number,
): Promise<SourceSecret> {
  const { basename, maxBytes, snapshot } = source;
  const sourcePath = posix.join(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT, basename);
  const linkStats = await lstat(sourcePath, { bigint: true });
  assertSourceFile(linkStats, maxBytes, effectiveUserId, effectiveGroupId);
  assertStableFile(snapshot, linkStats);
  const handle = await open(sourcePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  const scratch = Buffer.alloc(maxBytes + 1);
  let result: Buffer | undefined;
  let failure: unknown;
  try {
    const before = await handle.stat({ bigint: true });
    assertSourceFile(before, maxBytes, effectiveUserId, effectiveGroupId);
    assertStableFile(snapshot, before);
    let offset = 0;
    while (offset < scratch.byteLength) {
      const read = await handle.read(scratch, offset, scratch.byteLength - offset, null);
      if (read.bytesRead === 0) break;
      offset += read.bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    assertSourceFile(after, maxBytes, effectiveUserId, effectiveGroupId);
    assertStableFile(before, after);
    if (offset < 1 || offset > maxBytes || BigInt(offset) !== after.size) invalid();
    result = Buffer.from(scratch.subarray(0, offset));
    if (result.includes(0)) invalid();
  } catch (error) {
    failure = error;
    result?.fill(0);
  } finally {
    scratch.fill(0);
    try {
      await handle.close();
    } catch (error) {
      failure ??= error;
      result?.fill(0);
    }
  }
  if (failure !== undefined) throwFailure(failure);
  if (result === undefined) invalid();
  return Object.freeze({ bytes: result, basename, snapshot, maxBytes });
}

async function revalidateSourceFiles(
  sources: readonly SourceSecret[],
  effectiveUserId: number,
  effectiveGroupId: number,
): Promise<void> {
  if (sources.length !== LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.length) invalid();
  for (const source of sources) {
    const sourcePath = posix.join(LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT, source.basename);
    const linked = await lstat(sourcePath, { bigint: true });
    assertSourceFile(linked, source.maxBytes, effectiveUserId, effectiveGroupId);
    assertStableFile(source.snapshot, linked);
    const handle = await open(sourcePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    let failure: unknown;
    try {
      const opened = await handle.stat({ bigint: true });
      assertSourceFile(opened, source.maxBytes, effectiveUserId, effectiveGroupId);
      assertStableFile(source.snapshot, opened);
    } catch (error) {
      failure = error;
    } finally {
      try {
        await handle.close();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) throwFailure(failure);
  }
}

async function createPrivateTargetCopy(
  basename: SecretBasename,
  source: Buffer,
  effectiveUserId: number,
  effectiveGroupId: number,
): Promise<FileIdentity> {
  const targetPath = posix.join(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, basename);
  const handle = await open(
    targetPath,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o600,
  );
  let failure: unknown;
  let identity: FileIdentity | undefined;
  try {
    const created = await handle.stat({ bigint: true });
    if (
      !created.isFile() ||
      created.isSymbolicLink() ||
      created.nlink !== 1n ||
      created.uid !== BigInt(effectiveUserId) ||
      created.gid !== BigInt(effectiveGroupId)
    ) {
      invalid();
    }
    identity = Object.freeze({
      basename,
      dev: created.dev,
      ino: created.ino,
    });
    const linkedCreated = await lstat(targetPath, { bigint: true });
    if (
      !linkedCreated.isFile() ||
      linkedCreated.isSymbolicLink() ||
      linkedCreated.nlink !== 1n ||
      linkedCreated.uid !== BigInt(effectiveUserId) ||
      linkedCreated.gid !== BigInt(effectiveGroupId) ||
      linkedCreated.dev !== identity.dev ||
      linkedCreated.ino !== identity.ino
    ) {
      invalid();
    }
    let offset = 0;
    while (offset < source.byteLength) {
      const written = await handle.write(source, offset, source.byteLength - offset, offset);
      if (written.bytesWritten < 1) invalid();
      offset += written.bytesWritten;
    }
    await handle.sync();
    await handle.chmod(0o400);
    const stats = await handle.stat({ bigint: true });
    assertTargetFile(stats, effectiveUserId, effectiveGroupId, source.byteLength);
    if (stats.dev !== identity.dev || stats.ino !== identity.ino) invalid();
  } catch (error) {
    failure = error;
  } finally {
    if (failure !== undefined && identity === undefined) {
      try {
        // A transient first fstat failure must not orphan the O_EXCL-created
        // path. Retry only on the still-open fd to establish its identity.
        const created = await handle.stat({ bigint: true });
        if (
          !created.isFile() ||
          created.isSymbolicLink() ||
          created.nlink !== 1n ||
          created.uid !== BigInt(effectiveUserId) ||
          created.gid !== BigInt(effectiveGroupId)
        ) {
          invalid();
        }
        identity = Object.freeze({ basename, dev: created.dev, ino: created.ino });
      } catch {
        // Without fd identity, do not unlink a path that could have been
        // replaced. The fixed bootstrap failure terminates the container.
      }
    }
    try {
      await handle.close();
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== undefined) {
    try {
      const linked = await lstat(targetPath, { bigint: true });
      const isOwnedCreatedPath =
        identity !== undefined &&
        linked.isFile() &&
        !linked.isSymbolicLink() &&
        linked.nlink === 1n &&
        linked.uid === BigInt(effectiveUserId) &&
        linked.gid === BigInt(effectiveGroupId) &&
        linked.dev === identity.dev &&
        linked.ino === identity.ino;
      if (isOwnedCreatedPath) await unlink(targetPath);
    } catch {
      // Cleanup never widens beyond the fixed path and proven fd identity.
    }
    throwFailure(failure);
  }
  if (identity === undefined) invalid();
  const linked = await lstat(targetPath, { bigint: true });
  assertTargetFile(linked, effectiveUserId, effectiveGroupId, source.byteLength);
  if (linked.dev !== identity.dev || linked.ino !== identity.ino) invalid();
  return identity;
}

async function assertExactTargetCopies(
  identities: readonly FileIdentity[],
  effectiveUserId: number,
  effectiveGroupId: number,
): Promise<void> {
  const entries = await readdir(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, { withFileTypes: true });
  if (entries.length !== LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.length) invalid();
  const byName = new Map(identities.map((identity) => [identity.basename, identity]));
  for (const entry of entries) {
    const identity = byName.get(entry.name as SecretBasename);
    if (identity === undefined || !entry.isFile() || entry.isSymbolicLink()) invalid();
    const stats = await lstat(posix.join(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, entry.name), {
      bigint: true,
    });
    const spec = LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.find(
      ({ basename }) => basename === entry.name,
    );
    if (spec === undefined || stats.size < 1n || stats.size > BigInt(spec.maxBytes)) invalid();
    assertTargetFile(stats, effectiveUserId, effectiveGroupId, Number(stats.size));
    if (stats.dev !== identity.dev || stats.ino !== identity.ino) invalid();
  }
}

function exposeCustody(
  rootIdentity: CustodyState['rootIdentity'],
  files: readonly FileIdentity[],
): LocalPilotSyntheticSecretCustody {
  const result = {} as LocalPilotSyntheticSecretCustody;
  const state: CustodyState = { active: true, closePromise: undefined, rootIdentity, files };
  Object.defineProperties(result, {
    secretRoot: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT,
    },
    dispose: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: (): Promise<void> => {
        if (state.closePromise !== undefined) return state.closePromise;
        state.active = false;
        state.closePromise = removeOwnedCopies(state.rootIdentity, state.files).catch(() => {
          throw new LocalPilotSyntheticSecretBootstrapError();
        });
        return state.closePromise;
      },
    },
  });
  defineRedactedSerialization(result);
  Object.freeze(result);
  CUSTODY_STATES.set(result, state);
  return result;
}

async function removeOwnedCopies(
  rootIdentity: CustodyState['rootIdentity'],
  files: readonly FileIdentity[],
): Promise<void> {
  const root = await lstat(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, { bigint: true });
  assertTargetRoot(root, Number(rootIdentity.uid), Number(rootIdentity.gid));
  if (root.dev !== rootIdentity.dev || root.ino !== rootIdentity.ino) invalid();
  const entries = await readdir(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, { withFileTypes: true });
  const expected = new Map(files.map((file) => [file.basename, file]));
  if (entries.length !== expected.size) invalid();
  for (const entry of entries) {
    const identity = expected.get(entry.name as SecretBasename);
    if (identity === undefined || !entry.isFile() || entry.isSymbolicLink()) invalid();
    const path = posix.join(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, entry.name);
    const stats = await lstat(path, { bigint: true });
    if (
      !stats.isFile() ||
      stats.isSymbolicLink() ||
      stats.nlink !== 1n ||
      stats.uid !== rootIdentity.uid ||
      stats.gid !== rootIdentity.gid ||
      stats.dev !== identity.dev ||
      stats.ino !== identity.ino
    ) {
      invalid();
    }
  }
  for (const { basename } of files) {
    await unlink(posix.join(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT, basename));
  }
  if ((await readdir(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT)).length !== 0) invalid();
}

function assertSameIdentity(left: BigIntStats, right: BigIntStats): void {
  if (left.dev !== right.dev || left.ino !== right.ino) invalid();
}

function assertStableFile(left: BigIntStats, right: BigIntStats): void {
  assertSameIdentity(left, right);
  if (
    left.size !== right.size ||
    left.mode !== right.mode ||
    left.uid !== right.uid ||
    left.gid !== right.gid ||
    left.nlink !== right.nlink ||
    left.mtimeNs !== right.mtimeNs ||
    left.ctimeNs !== right.ctimeNs
  ) {
    invalid();
  }
}

function defineRedactedSerialization(target: object): void {
  Object.defineProperties(target, {
    toJSON: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: () => Object.freeze({ type: 'LocalPilotSyntheticSecretCustody', redacted: true }),
    },
    toString: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: () => '[LocalPilotSyntheticSecretCustody redacted]',
    },
    [INSPECT_CUSTOM]: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: () => '[LocalPilotSyntheticSecretCustody redacted]',
    },
  });
}

function invalid(): never {
  throw new LocalPilotSyntheticSecretBootstrapError();
}

function throwFailure(failure: unknown): never {
  if (failure instanceof Error) throw failure;
  invalid();
}
