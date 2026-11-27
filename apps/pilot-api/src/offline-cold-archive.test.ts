import { createHash, randomBytes } from 'node:crypto';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';
import {
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME,
  LocalPilotOfflineColdArchiveError,
  publishLocalPilotOfflineColdArchive,
  readLocalPilotOfflineColdArchive,
  type LocalPilotColdArchivePublishInput,
  type LocalPilotColdArchiveReadInput,
} from './offline-cold-archive.js';

const UID = process.geteuid?.() ?? process.getuid?.() ?? 0;
const GID = process.getegid?.() ?? process.getgid?.() ?? 0;
const SOURCE_RECEIPT_SHA256 = 'ab'.repeat(32);
const OTHER_SOURCE_RECEIPT_SHA256 = 'cd'.repeat(32);
const CREATED_AT = '2026-09-01T02:03:04.005Z';
const PAYLOAD = Buffer.from(
  'synthetic pgdata bytes\0SYNTHETIC_PRIVATE_ARCHIVE_CANARY\nproof-and-turn-rows',
  'utf8',
);
const ARCHIVE_NAMES = [
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
] as const;

type ArtifactPaths = Readonly<{
  parent: string;
  archiveRoot: string;
  keyRoot: string;
}>;

const temporaryParents: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryParents.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('offline synthetic cold archive', () => {
  it('keeps expiry unavailable until it is bound to exact quarantine completion evidence', async () => {
    const exportedNames = Object.keys(await import('./offline-cold-archive.js'));
    expect(exportedNames).not.toContain('expireLocalPilotOfflineColdArchive');
    expect(exportedNames).not.toContain('LOCAL_PILOT_QUARANTINE_RESTORE_ATTESTED');
  });

  it('publishes canonical private artifacts with a fresh separate key and round-trips bytes', async () => {
    const first = await newArtifactPaths();
    const callerPayload = Buffer.from(PAYLOAD);
    const publication = await publish(first, callerPayload);
    const callerPayloadBeforeClear = Buffer.from(callerPayload);
    const manifestPath = join(
      first.archiveRoot,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
    );
    const archivePath = join(first.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME);
    const completionPath = join(
      first.archiveRoot,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
    );
    const keyPath = join(first.keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME);
    const manifestSource = await readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(manifestSource) as Record<string, unknown>;
    const archive = await readFile(archivePath);
    const key = await readFile(keyPath);

    expect(callerPayload).toEqual(callerPayloadBeforeClear);
    expect(publication.manifest).toEqual(manifest);
    expect(Object.isFrozen(publication)).toBe(true);
    expect(Object.isFrozen(publication.manifest)).toBe(true);
    expect(Object.isFrozen(publication.manifest.migrations)).toBe(true);
    expect(publication.manifest.migrations).toHaveLength(21);
    expect(publication.manifest.migrations[18]).toEqual(LOCAL_PILOT_MIGRATIONS[18]);
    expect(Object.isFrozen(publication.completion)).toBe(true);
    expect(manifestSource).toBe(JSON.stringify(manifest));
    expect(manifestSource).not.toMatch(/[\r\n]/u);
    expect(Object.keys(manifest)).toEqual([
      'contract',
      'version',
      'profile',
      'source_volume_receipt_sha256',
      'migrations',
      'created_at',
      'algorithm',
      'nonce_base64url',
      'encrypted_byte_count',
      'ciphertext_body_sha256',
    ]);
    expect(manifest).toMatchObject({
      contract: 'local-pilot-synthetic-cold-archive-v1',
      version: 1,
      profile: 'local-pilot-synthetic-https-v1',
      source_volume_receipt_sha256: SOURCE_RECEIPT_SHA256,
      migrations: LOCAL_PILOT_MIGRATIONS,
      created_at: CREATED_AT,
      algorithm: 'AES-256-GCM',
      encrypted_byte_count: PAYLOAD.byteLength + 16,
      ciphertext_body_sha256: sha256(archive.subarray(0, -16)),
    });
    expect(typeof manifest['nonce_base64url']).toBe('string');
    expect(Buffer.from(String(manifest['nonce_base64url']), 'base64url')).toHaveLength(12);
    for (const prohibited of [
      PAYLOAD.toString('utf8'),
      'SYNTHETIC_PRIVATE_ARCHIVE_CANARY',
      key.toString('hex'),
      key.toString('base64url'),
      'password',
      'proof-and-turn-rows',
    ]) {
      expect(manifestSource).not.toContain(prohibited);
    }

    expect((await readdir(first.archiveRoot)).toSorted()).toEqual([...ARCHIVE_NAMES].toSorted());
    expect(await readdir(first.keyRoot)).toEqual([LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME]);
    await expectPrivateDirectory(first.archiveRoot);
    await expectPrivateDirectory(first.keyRoot);
    for (const path of [manifestPath, archivePath, completionPath, keyPath]) {
      await expectPrivateFile(path);
    }
    expect(key).toHaveLength(32);
    expect(archive).not.toContain(PAYLOAD);

    const decrypted = await readLocalPilotOfflineColdArchive(readInput(first));
    try {
      expect(decrypted.plaintextArchive).toEqual(PAYLOAD);
      expect(decrypted.manifest).toEqual(publication.manifest);
      expect(decrypted.completion).toEqual(publication.completion);
    } finally {
      decrypted.plaintextArchive.fill(0);
      callerPayload.fill(0);
      callerPayloadBeforeClear.fill(0);
      archive.fill(0);
      key.fill(0);
    }

    const second = await newArtifactPaths();
    await publish(second);
    const secondKey = await readFile(
      join(second.keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME),
    );
    const firstKeyAgain = await readFile(keyPath);
    try {
      expect(secondKey).not.toEqual(firstKeyAgain);
    } finally {
      secondKey.fill(0);
      firstKeyAgain.fill(0);
    }
  });

  it('rejects a wrong key with one fixed non-disclosing error', async () => {
    const paths = await newArtifactPaths();
    await publish(paths);
    const keyPath = join(paths.keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME);
    const wrongKey = randomBytes(32);
    await replacePrivateFile(keyPath, wrongKey);

    let observed: unknown;
    try {
      await readLocalPilotOfflineColdArchive(readInput(paths));
    } catch (error) {
      observed = error;
    } finally {
      wrongKey.fill(0);
    }

    expect(observed).toBeInstanceOf(LocalPilotOfflineColdArchiveError);
    expect(observed).toMatchObject({ code: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED });
    expect(String(observed)).toBe(
      'LocalPilotOfflineColdArchiveError: LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED',
    );
    const rendered = inspect(observed);
    expect(rendered).not.toContain(paths.archiveRoot);
    expect(rendered).not.toContain(paths.keyRoot);
    expect(rendered).not.toContain(PAYLOAD.toString('utf8'));
  });

  it('rejects authenticated-manifest drift, body/tag tamper, truncation and incomplete publication', async () => {
    const aadDrift = await publishedArtifact();
    const aadManifestPath = join(
      aadDrift.archiveRoot,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
    );
    const aadCompletionPath = join(
      aadDrift.archiveRoot,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
    );
    const changedManifest = JSON.parse(await readFile(aadManifestPath, 'utf8')) as Record<
      string,
      unknown
    >;
    changedManifest['created_at'] = '2026-09-01T02:03:04.006Z';
    const changedManifestBytes = Buffer.from(JSON.stringify(changedManifest));
    const changedCompletion = JSON.parse(await readFile(aadCompletionPath, 'utf8')) as Record<
      string,
      unknown
    >;
    changedCompletion['manifest_sha256'] = sha256(changedManifestBytes);
    changedCompletion['manifest_byte_count'] = changedManifestBytes.byteLength;
    await replacePrivateFile(aadManifestPath, changedManifestBytes);
    await replacePrivateFile(aadCompletionPath, Buffer.from(JSON.stringify(changedCompletion)));
    await expectReadFailure(aadDrift);

    const bodyTamper = await publishedArtifact();
    const bodyPath = join(bodyTamper.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME);
    const changedBody = await readFile(bodyPath);
    changedBody[0] = (changedBody[0] ?? 0) ^ 0x80;
    await replacePrivateFile(bodyPath, changedBody);
    changedBody.fill(0);
    await expectReadFailure(bodyTamper);

    const tagTamper = await publishedArtifact();
    const tagPath = join(tagTamper.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME);
    const changedTag = await readFile(tagPath);
    changedTag[changedTag.byteLength - 1] = (changedTag[changedTag.byteLength - 1] ?? 0) ^ 0x01;
    await replacePrivateFile(tagPath, changedTag);
    changedTag.fill(0);
    await expectReadFailure(tagTamper);

    const truncated = await publishedArtifact();
    const truncatedPath = join(truncated.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME);
    const completeArchive = await readFile(truncatedPath);
    await replacePrivateFile(truncatedPath, completeArchive.subarray(0, -1));
    completeArchive.fill(0);
    await expectReadFailure(truncated);

    const incomplete = await publishedArtifact();
    await unlink(
      join(incomplete.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME),
    );
    await expectReadFailure(incomplete);

    changedManifestBytes.fill(0);
  });

  it('rejects noncanonical manifest bytes and source-receipt drift', async () => {
    const noncanonical = await publishedArtifact();
    const manifestPath = join(
      noncanonical.archiveRoot,
      LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
    );
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    const reordered = Buffer.from(
      JSON.stringify(Object.fromEntries(Object.entries(manifest).toReversed())),
    );
    await replacePrivateFile(manifestPath, reordered);
    reordered.fill(0);
    await expectReadFailure(noncanonical);

    const sourceDrift = await publishedArtifact();
    await expect(
      readLocalPilotOfflineColdArchive({
        ...readInput(sourceDrift),
        sourceVolumeReceiptSha256: OTHER_SOURCE_RECEIPT_SHA256,
      }),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED);
  });

  it('rejects extra entries, symlinks, hard links and broadened metadata', async () => {
    const archiveExtra = await publishedArtifact();
    await writeFile(join(archiveExtra.archiveRoot, 'unexpected'), 'x', { mode: 0o400 });
    await expectReadFailure(archiveExtra);

    const keyExtra = await publishedArtifact();
    await writeFile(join(keyExtra.keyRoot, 'unexpected'), 'x', { mode: 0o400 });
    await expectReadFailure(keyExtra);

    const hardLinked = await publishedArtifact();
    await link(
      join(hardLinked.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME),
      join(hardLinked.parent, 'external-hard-link'),
    );
    await expectReadFailure(hardLinked);

    const symlinked = await publishedArtifact();
    const keyPath = join(symlinked.keyRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME);
    const externalKey = join(symlinked.parent, 'external-key');
    await writeFile(externalKey, randomBytes(32), { mode: 0o400 });
    await unlink(keyPath);
    await symlink(externalKey, keyPath);
    await expectReadFailure(symlinked);

    const broadMode = await publishedArtifact();
    await chmod(
      join(broadMode.archiveRoot, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME),
      0o600,
    );
    await expectReadFailure(broadMode);
  });

  it('requires both canonical targets to be initially absent', async () => {
    const paths = await newArtifactPaths();
    await mkdir(paths.archiveRoot, { mode: 0o700 });
    await expect(publish(paths)).rejects.toThrow(LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED);
    await expect(lstat(paths.keyRoot)).rejects.toMatchObject({ code: 'ENOENT' });

    const aliased = await newArtifactPaths();
    await expect(
      publishLocalPilotOfflineColdArchive({
        ...publishInput(aliased),
        archiveRoot: join(aliased.parent, 'not-the-contract-root'),
      }),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED);
  });

  it('rejects a canonical future creation timestamp before publishing either root', async () => {
    const paths = await newArtifactPaths();
    const callerPayload = Buffer.from(PAYLOAD);
    const futureCreatedAt = new Date(Date.now() + 86_400_000).toISOString();
    await expect(
      publishLocalPilotOfflineColdArchive({
        ...publishInput(paths, callerPayload),
        createdAt: futureCreatedAt,
      }),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED);
    expect(callerPayload).toEqual(PAYLOAD);
    await expect(lstat(paths.archiveRoot)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(lstat(paths.keyRoot)).rejects.toMatchObject({ code: 'ENOENT' });
    callerPayload.fill(0);
  });

  it('removes its exact unpublished temp inode when final chmod fails', async () => {
    const paths = await newArtifactPaths();
    const probePath = join(paths.parent, 'file-handle-prototype-probe');
    const probe = await open(probePath, 'wx', 0o600);
    type MutableFileHandlePrototype = {
      chmod: (mode: number) => Promise<void>;
    };
    const fileHandlePrototype = Object.getPrototypeOf(probe) as MutableFileHandlePrototype;
    const originalChmod = fileHandlePrototype.chmod;
    await probe.close();
    await unlink(probePath);
    fileHandlePrototype.chmod = () => Promise.reject(new Error('injected chmod failure'));
    try {
      await expect(publish(paths)).rejects.toThrow(LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED);
    } finally {
      fileHandlePrototype.chmod = originalChmod;
    }

    expect(await readdir(paths.archiveRoot)).toEqual([]);
    expect(await readdir(paths.keyRoot)).toEqual([]);
    await expectPrivateDirectory(paths.archiveRoot);
    await expectPrivateDirectory(paths.keyRoot);
  });
});

async function newArtifactPaths(): Promise<ArtifactPaths> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'pa-cold-archive-')));
  temporaryParents.push(parent);
  const archiveParent = join(parent, 'archive-parent');
  const keyParent = join(parent, 'key-parent');
  await mkdir(archiveParent, { mode: 0o700 });
  await mkdir(keyParent, { mode: 0o700 });
  return Object.freeze({
    parent,
    archiveRoot: join(archiveParent, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_ROOT_BASENAME),
    keyRoot: join(keyParent, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_ROOT_BASENAME),
  });
}

function publishInput(
  paths: ArtifactPaths,
  plaintextArchive: Buffer = Buffer.from(PAYLOAD),
): LocalPilotColdArchivePublishInput {
  return Object.freeze({
    archiveRoot: paths.archiveRoot,
    keyRoot: paths.keyRoot,
    sourceVolumeReceiptSha256: SOURCE_RECEIPT_SHA256,
    createdAt: CREATED_AT,
    plaintextArchive,
    uid: UID,
    gid: GID,
  });
}

function readInput(paths: ArtifactPaths): LocalPilotColdArchiveReadInput {
  return Object.freeze({
    archiveRoot: paths.archiveRoot,
    keyRoot: paths.keyRoot,
    sourceVolumeReceiptSha256: SOURCE_RECEIPT_SHA256,
    uid: UID,
    gid: GID,
  });
}

async function publish(
  paths: ArtifactPaths,
  plaintextArchive?: Buffer,
): Promise<Awaited<ReturnType<typeof publishLocalPilotOfflineColdArchive>>> {
  const archiveBytes = plaintextArchive ?? Buffer.from(PAYLOAD);
  try {
    return await publishLocalPilotOfflineColdArchive(publishInput(paths, archiveBytes));
  } finally {
    if (plaintextArchive === undefined) archiveBytes.fill(0);
  }
}

async function publishedArtifact(): Promise<ArtifactPaths> {
  const paths = await newArtifactPaths();
  await publish(paths);
  return paths;
}

async function expectReadFailure(paths: ArtifactPaths): Promise<void> {
  await expect(readLocalPilotOfflineColdArchive(readInput(paths))).rejects.toThrow(
    LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_FAILED,
  );
}

async function replacePrivateFile(path: string, bytes: Buffer): Promise<void> {
  await unlink(path);
  await writeFile(path, bytes, { mode: 0o400, flag: 'wx' });
}

async function expectPrivateDirectory(path: string): Promise<void> {
  const stats = await lstat(path, { bigint: true });
  expect(stats.isDirectory()).toBe(true);
  expect(stats.isSymbolicLink()).toBe(false);
  expect(stats.uid).toBe(BigInt(UID));
  expect(stats.gid).toBe(BigInt(GID));
  expect(stats.mode & 0o7777n).toBe(0o700n);
}

async function expectPrivateFile(path: string): Promise<void> {
  const stats = await lstat(path, { bigint: true });
  expect(stats.isFile()).toBe(true);
  expect(stats.isSymbolicLink()).toBe(false);
  expect(stats.uid).toBe(BigInt(UID));
  expect(stats.gid).toBe(BigInt(GID));
  expect(stats.mode & 0o7777n).toBe(0o400n);
  expect(stats.nlink).toBe(1n);
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
