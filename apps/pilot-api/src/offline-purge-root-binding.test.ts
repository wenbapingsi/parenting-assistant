import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { publishLocalPilotOfflineColdArchive } from './offline-cold-archive.js';
import {
  attestLocalPilotPrimaryPurgeRootBinding,
  createLocalPilotPurgeRootBinding,
  LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED,
  LocalPilotPurgeRootBindingError,
  localPilotPurgeRootBindingSha256,
  localPilotPurgeWatermarkBindingContext,
  normalizeLocalPilotPurgeRootBinding,
  type LocalPilotPurgeRootBinding,
  type LocalPilotPurgeRootBindingInput,
} from './offline-purge-root-binding.js';

const UID = process.geteuid?.() ?? process.getuid?.() ?? 0;
const GID = process.getegid?.() ?? process.getgid?.() ?? 0;
const PLAINTEXT = Buffer.from('synthetic-root-binding-fixture-v1', 'utf8');
const temporaryParents: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryParents.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('offline purge root binding', () => {
  it('binds five independent canonical roots and reattests their parent/dev/inode identities', async () => {
    const fixture = await newLayout();
    const binding = await createLocalPilotPurgeRootBinding(fixture.input);

    expect(binding).toMatchObject({
      contract: 'local-pilot-synthetic-purge-root-binding-v1',
      version: 1,
      profile: 'local-pilot-synthetic-https-v1',
      sourceUid: UID,
      sourceGid: GID,
      artifactUid: UID,
      artifactGid: GID,
      roots: {
        source: { path: fixture.input.sourceRoot, state: 'existing' },
        archive: { path: fixture.input.archiveRoot, state: 'existing' },
        archiveKey: { path: fixture.input.archiveKeyRoot, state: 'existing' },
        watermark: { path: fixture.input.watermarkRoot, state: 'existing' },
        quarantine: { path: fixture.input.quarantineRoot, state: 'absent' },
      },
    });
    expect(Object.isFrozen(binding)).toBe(true);
    expect(Object.isFrozen(binding.roots)).toBe(true);
    expect(binding.artifacts.archive).toMatchObject({
      path: join(fixture.input.archiveRoot, 'archive.aes-256-gcm'),
      uid: UID,
      gid: GID,
      mode: 0o400,
      nlink: '1',
    });
    expect(binding.artifacts.manifest.path).toBe(join(fixture.input.archiveRoot, 'manifest.json'));
    expect(binding.artifacts.completion.path).toBe(join(fixture.input.archiveRoot, 'COMPLETE'));
    expect(binding.artifacts.key.path).toBe(join(fixture.input.archiveKeyRoot, 'archive.key'));
    for (const artifact of Object.values(binding.artifacts)) {
      expect(artifact.device).toMatch(/^(?:0|[1-9][0-9]*)$/u);
      expect(artifact.inode).toMatch(/^(?:0|[1-9][0-9]*)$/u);
      expect(artifact.ctimeNanoseconds).toMatch(/^(?:0|[1-9][0-9]*)$/u);
      expect(artifact.mtimeNanoseconds).toMatch(/^(?:0|[1-9][0-9]*)$/u);
      expect(artifact.sha256).toMatch(/^[a-f0-9]{64}$/u);
    }
    expect(normalizeLocalPilotPurgeRootBinding(binding)).toEqual(binding);
    expect(localPilotPurgeRootBindingSha256(binding)).toMatch(/^[a-f0-9]{64}$/u);
    await expect(attestLocalPilotPrimaryPurgeRootBinding(binding)).resolves.toEqual(binding);

    const context = localPilotPurgeWatermarkBindingContext(
      binding,
      fixture.input.watermarkRoot,
      UID,
      GID,
    );
    expect(context.bindingSha256).toBe(localPilotPurgeRootBindingSha256(binding));
    expect(context.watermark.inode).toBe(
      (await lstat(fixture.input.watermarkRoot, { bigint: true })).ino.toString(),
    );
  });

  it('rejects quarantine creation and bound inode replacement before primary sequence 1', async () => {
    const quarantineFixture = await newLayout();
    const quarantineBinding = await createLocalPilotPurgeRootBinding(quarantineFixture.input);
    await mkdir(quarantineFixture.input.quarantineRoot, { mode: 0o700 });
    await expect(attestLocalPilotPrimaryPurgeRootBinding(quarantineBinding)).rejects.toThrow(
      LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED,
    );

    const inodeFixture = await newLayout();
    const inodeBinding = await createLocalPilotPurgeRootBinding(inodeFixture.input);
    await rename(inodeFixture.input.sourceRoot, join(inodeFixture.parent, 'old-data'));
    await mkdir(inodeFixture.input.sourceRoot, { mode: 0o700 });
    await expect(attestLocalPilotPrimaryPurgeRootBinding(inodeBinding)).rejects.toThrow(
      LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED,
    );
  });

  it('rejects parent-child rollback roots and forged duplicate directory identities', async () => {
    const fixture = await newLayout();
    const binding = await createLocalPilotPurgeRootBinding(fixture.input);
    const duplicateArchive = Object.freeze({
      ...binding,
      roots: Object.freeze({
        ...binding.roots,
        archive: Object.freeze({
          ...binding.roots.archive,
          device: binding.roots.source.device,
          inode: binding.roots.source.inode,
        }),
      }),
    }) as LocalPilotPurgeRootBinding;
    expect(() => normalizeLocalPilotPurgeRootBinding(duplicateArchive)).toThrow(
      LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED,
    );

    const nestedParent = await privateParent();
    const sourceRoot = join(nestedParent, 'data');
    await mkdir(sourceRoot, { mode: 0o700 });
    const watermarkRoot = join(sourceRoot, 'purge-watermark');
    await mkdir(watermarkRoot, { mode: 0o700 });
    const nestedInput: LocalPilotPurgeRootBindingInput = Object.freeze({
      ...fixture.input,
      sourceRoot,
      watermarkRoot,
    });
    await expect(createLocalPilotPurgeRootBinding(nestedInput)).rejects.toThrow(
      LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED,
    );
  });

  it('uses one disclosure-safe fixed error', async () => {
    const fixture = await newLayout();
    let observed: unknown;
    try {
      await createLocalPilotPurgeRootBinding(
        Object.freeze({ ...fixture.input, quarantineRoot: fixture.input.sourceRoot }),
      );
    } catch (error) {
      observed = error;
    }
    expect(observed).toBeInstanceOf(LocalPilotPurgeRootBindingError);
    expect(String(observed)).toBe(
      'LocalPilotPurgeRootBindingError: LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED',
    );
    expect(JSON.stringify(observed)).toBe(
      '{"name":"LocalPilotPurgeRootBindingError","code":"LOCAL_PILOT_PURGE_ROOT_BINDING_FAILED"}',
    );
    expect(inspect(observed)).not.toContain(fixture.parent);
  });
});

async function newLayout(): Promise<
  Readonly<{
    parent: string;
    input: LocalPilotPurgeRootBindingInput;
  }>
> {
  const parent = await privateParent();
  const input = Object.freeze({
    sourceRoot: join(parent, 'data'),
    archiveRoot: join(parent, 'cold-archive'),
    archiveKeyRoot: join(parent, 'cold-archive-key'),
    watermarkRoot: join(parent, 'purge-watermark'),
    quarantineRoot: join(parent, 'quarantine'),
    sourceUid: UID,
    sourceGid: GID,
    artifactUid: UID,
    artifactGid: GID,
    sourceVolumeReceiptSha256: '1'.repeat(64),
    stopEvidenceSha256: '2'.repeat(64),
    plaintextArchiveSha256: createHash('sha256').update(PLAINTEXT).digest('hex'),
  });
  await Promise.all(
    [input.sourceRoot, input.watermarkRoot].map(async (root) => {
      await mkdir(root, { mode: 0o700 });
    }),
  );
  await publishLocalPilotOfflineColdArchive({
    archiveRoot: input.archiveRoot,
    keyRoot: input.archiveKeyRoot,
    sourceVolumeReceiptSha256: input.sourceVolumeReceiptSha256,
    createdAt: new Date(Date.now() - 1).toISOString(),
    plaintextArchive: PLAINTEXT,
    uid: UID,
    gid: GID,
  });
  return Object.freeze({ parent, input });
}

async function privateParent(): Promise<string> {
  const canonicalTemporaryRoot = await realpath(tmpdir());
  const parent = await mkdtemp(join(canonicalTemporaryRoot, 'parenting-purge-root-binding-'));
  temporaryParents.push(parent);
  await chmod(parent, 0o700);
  return parent;
}
