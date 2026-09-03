import { createHash } from 'node:crypto';
import type { BigIntStats, Dirent } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const fsMocks = vi.hoisted(() => ({
  lstat: vi.fn(),
  open: vi.fn(),
  readdir: vi.fn(),
  realpath: vi.fn(),
  unlink: vi.fn(),
}));

vi.mock('node:fs/promises', () => fsMocks);

import {
  bootstrapLocalPilotSyntheticDockerSecrets,
  isLocalPilotSyntheticSecretCustody,
  LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT,
  LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  LOCAL_PILOT_SYNTHETIC_TURN_CORPUS,
  LocalPilotSyntheticSecretBootstrapError,
} from './local-pilot-synthetic-https.js';
import { LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC } from './local-real-text-pilot-secret-files.js';

const TEST_UID = BigInt(process.geteuid?.() ?? -1);
const TEST_GID = BigInt(process.getegid?.() ?? -1);

describe('code-owned local-pilot synthetic HTTPS profile', () => {
  it('fixes the only listened profile, deployment boundary and reviewed corpus', () => {
    expect(LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE).toEqual({
      profile: 'local-pilot-synthetic-https-v1',
      audience: 'https://127.0.0.1:3443',
      listen: { host: '0.0.0.0', port: 3443 },
      deployment: {
        host: 'postgresql',
        port: 5432,
        databaseName: 'parenting_pilot_synthetic_v1',
      },
      coordinates: {
        migratorRole: 'parenting_pilot_synthetic_migrator_v1',
        issuerRole: 'parenting_pilot_synthetic_issuer_v1',
        maintenanceRole: 'parenting_pilot_synthetic_maintenance_v1',
        runtimeRole: 'parenting_pilot_synthetic_runtime_v1',
        schemaName: 'local_pilot_synthetic_v1',
      },
      principals: {
        householdId: '00000000-0000-7000-8000-000000000041',
        husbandMemberId: '00000000-0000-7000-8000-000000000042',
        wifeMemberId: '00000000-0000-7000-8000-000000000043',
      },
      secretSourceRoot: '/run/secrets',
      appSecretRoot: '/run/parenting-pilot/secrets',
      readinessPath: '/pilot/v1/synthetic-readiness',
      shutdownDeadlineMs: 8_000,
      acceptsFamilyData: false,
      networkPolicy: 'deny_intent',
      networkEgressApproved: false,
      provider: false,
      channel: false,
      queue: false,
      worker: false,
      outbox: false,
      model: false,
      executableSkills: false,
      corpus: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS,
    });
    expect(createHash('sha256').update(LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text).digest('hex')).toBe(
      LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.sha256,
    );
    expect(LOCAL_PILOT_SYNTHETIC_TURN_CORPUS).toMatchObject({
      id: 'local-pilot-synthetic-turn-v1',
      provenance: 'code_owned_public_synthetic_fixture',
      reviewedAt: '2026-08-28',
    });
  });
});

describe('fixed Docker-secret to app-tmpfs bootstrap', () => {
  let fake: FakeSecretFileSystem;

  beforeEach(() => {
    for (const mock of Object.values(fsMocks)) mock.mockReset();
    fake = new FakeSecretFileSystem();
    fsMocks.lstat.mockImplementation(fake.lstat);
    fsMocks.open.mockImplementation(fake.open);
    fsMocks.readdir.mockImplementation(fake.readdir);
    fsMocks.realpath.mockImplementation(fake.realpath);
    fsMocks.unlink.mockImplementation(fake.unlink);
  });

  it('captures all source metadata before reads and removes only exact app copies', async () => {
    const custody = await bootstrapLocalPilotSyntheticDockerSecrets();

    expect(isLocalPilotSyntheticSecretCustody(custody)).toBe(true);
    expect(custody.secretRoot).toBe(LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT);
    expect(fake.targetNames()).toEqual(
      LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.map(({ basename }) => basename).sort(),
    );
    expect(fake.firstSourceReadCall).toBeGreaterThan(fake.lastInitialSourceLstatCall);
    for (const source of fake.sources.values()) {
      expect(source.uid).toBe(TEST_UID);
      expect(source.gid).toBe(TEST_GID);
      expect(source.mode).toBe(0o100400n);
      expect(source.nlink).toBe(1n);
    }
    for (const target of fake.targets.values()) {
      expect(target.mode).toBe(0o100400n);
      expect(target.uid).toBe(TEST_UID);
      expect(target.gid).toBe(TEST_GID);
    }

    await expect(Promise.all([custody.dispose(), custody.dispose()])).resolves.toEqual([
      undefined,
      undefined,
    ]);
    expect(fake.targetNames()).toEqual([]);
    expect(isLocalPilotSyntheticSecretCustody(custody)).toBe(false);
    expect(JSON.stringify(custody)).not.toContain('/run');
  });

  it('accepts Docker Desktop root-owned source views while keeping app copies app-owned', async () => {
    for (const source of fake.sources.values()) Object.assign(source, { uid: 0n, gid: 0n });

    const custody = await bootstrapLocalPilotSyntheticDockerSecrets();

    for (const source of fake.sources.values()) {
      expect(source.uid).toBe(0n);
      expect(source.gid).toBe(0n);
      expect(source.mode).toBe(0o100400n);
    }
    for (const target of fake.targets.values()) {
      expect(target.uid).toBe(TEST_UID);
      expect(target.gid).toBe(TEST_GID);
      expect(target.mode).toBe(0o100400n);
    }

    await custody.dispose();
    expect(fake.targetNames()).toEqual([]);
  });

  it('accepts only complete app or root source owner tuples across the seven files', async () => {
    const sources = [...fake.sources.values()];
    for (let index = 0; index < sources.length; index += 2) {
      Object.assign(sources[index]!, { uid: 0n, gid: 0n });
    }

    const custody = await bootstrapLocalPilotSyntheticDockerSecrets();

    expect(fake.targetNames()).toHaveLength(LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.length);
    await custody.dispose();
    expect(fake.targetNames()).toEqual([]);
  });

  it('rejects a mixed generation when an already-read source is replaced mid-copy', async () => {
    fake.replaceFirstSourceWhenLastIsRead = true;

    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );

    expect(fake.targetNames()).toEqual([]);
  });

  it('rejects a source whose accepted owner tuple changes during bootstrap', async () => {
    fake.changeFirstSourceOwnershipWhenLastIsRead = true;

    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );

    expect(fake.targetNames()).toEqual([]);
  });

  it('unlinks its exact partial target when write fails before outer ownership transfer', async () => {
    fake.failTargetWrite = 'request-id-key';

    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );

    expect(fake.targetNames()).toEqual([]);
  });

  it('unlinks the O_EXCL-created target when its first lstat or fstat fails', async () => {
    fake.failFirstTargetLstat = true;
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);

    fake = new FakeSecretFileSystem();
    fake.failFirstTargetStat = true;
    fsMocks.lstat.mockImplementation(fake.lstat);
    fsMocks.open.mockImplementation(fake.open);
    fsMocks.readdir.mockImplementation(fake.readdir);
    fsMocks.realpath.mockImplementation(fake.realpath);
    fsMocks.unlink.mockImplementation(fake.unlink);
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);
  });

  it('does not unlink an unproven replacement after continuous fd-stat failure', async () => {
    fake.failAllTargetStats = true;
    fake.replaceTargetOnStatFailure = true;

    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );

    expect(fake.targetNames()).toEqual(['database-url']);
    expect(fsMocks.unlink).not.toHaveBeenCalled();
  });

  it('fails closed on a source root with the wrong owner or mode', async () => {
    Object.assign(fake.sourceRoot, { uid: TEST_UID });
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);

    fake = new FakeSecretFileSystem();
    Object.assign(fake.sourceRoot, { mode: 0o040700n });
    fsMocks.lstat.mockImplementation(fake.lstat);
    fsMocks.open.mockImplementation(fake.open);
    fsMocks.readdir.mockImplementation(fake.readdir);
    fsMocks.realpath.mockImplementation(fake.realpath);
    fsMocks.unlink.mockImplementation(fake.unlink);
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);
  });

  it('never applies source owner compatibility to the app tmpfs root', async () => {
    Object.assign(fake.targetRoot, { uid: 0n, gid: 0n });

    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );

    expect(fake.targetNames()).toEqual([]);
  });

  it('fails closed on mixed or unknown source owner tuples and wrong mode', async () => {
    fake.sources.get('database-url')!.uid = 0n;
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);

    fake = new FakeSecretFileSystem();
    fake.sources.get('database-url')!.gid = 0n;
    fsMocks.lstat.mockImplementation(fake.lstat);
    fsMocks.open.mockImplementation(fake.open);
    fsMocks.readdir.mockImplementation(fake.readdir);
    fsMocks.realpath.mockImplementation(fake.realpath);
    fsMocks.unlink.mockImplementation(fake.unlink);
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);

    fake = new FakeSecretFileSystem();
    Object.assign(fake.sources.get('database-url')!, { uid: 123n, gid: 456n });
    fsMocks.lstat.mockImplementation(fake.lstat);
    fsMocks.open.mockImplementation(fake.open);
    fsMocks.readdir.mockImplementation(fake.readdir);
    fsMocks.realpath.mockImplementation(fake.realpath);
    fsMocks.unlink.mockImplementation(fake.unlink);
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);

    fake = new FakeSecretFileSystem();
    fake.sources.get('database-url')!.mode = 0o100444n;
    fsMocks.lstat.mockImplementation(fake.lstat);
    fsMocks.open.mockImplementation(fake.open);
    fsMocks.readdir.mockImplementation(fake.readdir);
    fsMocks.realpath.mockImplementation(fake.realpath);
    fsMocks.unlink.mockImplementation(fake.unlink);
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);
  });

  it('fails closed on extra Docker source state', async () => {
    fake.extraSource = true;
    await expect(bootstrapLocalPilotSyntheticDockerSecrets()).rejects.toEqual(
      new LocalPilotSyntheticSecretBootstrapError(),
    );
    expect(fake.targetNames()).toEqual([]);
  });
});

type FakeFile = {
  content: Buffer;
  dev: bigint;
  ino: bigint;
  uid: bigint;
  gid: bigint;
  mode: bigint;
  nlink: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
};

class FakeSecretFileSystem {
  readonly sources = new Map<string, FakeFile>();
  readonly targets = new Map<string, FakeFile>();
  readonly sourceRoot = directoryStats(1n, 10n, 0n, 0n, 0o040755n);
  readonly targetRoot = directoryStats(2n, 20n, TEST_UID, TEST_GID, 0o040700n);
  callIndex = 0;
  lastInitialSourceLstatCall = 0;
  sourceLstatCount = 0;
  firstSourceReadCall = Number.POSITIVE_INFINITY;
  failTargetWrite: string | undefined;
  failFirstTargetLstat = false;
  failFirstTargetStat = false;
  failAllTargetStats = false;
  replaceTargetOnStatFailure = false;
  targetLstatFailed = false;
  targetStatFailed = false;
  replaceFirstSourceWhenLastIsRead = false;
  changeFirstSourceOwnershipWhenLastIsRead = false;
  extraSource = false;

  constructor() {
    let ino = 100n;
    for (const { basename } of LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC) {
      this.sources.set(basename, {
        content: Buffer.from(`fixed-${basename}`, 'utf8'),
        dev: 1n,
        ino,
        uid: TEST_UID,
        gid: TEST_GID,
        mode: 0o100400n,
        nlink: 1n,
        mtimeNs: 1_000n,
        ctimeNs: 1_000n,
      });
      ino += 1n;
    }
  }

  readonly realpath = vi.fn(async (path: string) => path);

  readonly lstat = vi.fn(async (path: string): Promise<BigIntStats> => {
    this.callIndex += 1;
    if (path === LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT) return this.sourceRoot;
    if (path === LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT) return this.targetRoot;
    const sourceName = basenameAt(path, LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT);
    if (sourceName !== undefined) {
      this.sourceLstatCount += 1;
      if (this.sourceLstatCount <= LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.length) {
        this.lastInitialSourceLstatCall = Math.max(this.lastInitialSourceLstatCall, this.callIndex);
      }
      return stats(this.required(this.sources, sourceName));
    }
    const targetName = basenameAt(path, LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT);
    if (targetName !== undefined) {
      if (this.failFirstTargetLstat && !this.targetLstatFailed) {
        this.targetLstatFailed = true;
        throw new Error('injected first target lstat failure');
      }
      return stats(this.required(this.targets, targetName));
    }
    throw fileError('ENOENT');
  });

  readonly readdir = vi.fn(
    async (path: string, options?: { withFileTypes?: boolean }): Promise<unknown> => {
      const names =
        path === LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT
          ? [...this.sources.keys(), ...(this.extraSource ? ['unexpected'] : [])]
          : path === LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT
            ? [...this.targets.keys()]
            : [];
      return options?.withFileTypes
        ? names.map((name) => fakeDirent(name, !this.extraSource || name !== 'unexpected'))
        : names;
    },
  );

  readonly open = vi.fn(async (path: string, flags: number, mode?: number) => {
    const sourceName = basenameAt(path, LOCAL_PILOT_SYNTHETIC_DOCKER_SECRET_SOURCE_ROOT);
    if (sourceName !== undefined) return this.sourceHandle(sourceName);
    const targetName = basenameAt(path, LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT);
    if (targetName === undefined || this.targets.has(targetName)) throw fileError('EEXIST');
    const target: FakeFile = {
      content: Buffer.alloc(0),
      dev: 2n,
      ino: 500n + BigInt(this.targets.size),
      uid: TEST_UID,
      gid: TEST_GID,
      mode: 0o100000n | BigInt(mode ?? 0),
      nlink: 1n,
      mtimeNs: 2_000n,
      ctimeNs: 2_000n,
    };
    this.targets.set(targetName, target);
    void flags;
    return this.targetHandle(targetName, target);
  });

  readonly unlink = vi.fn(async (path: string) => {
    const targetName = basenameAt(path, LOCAL_PILOT_SYNTHETIC_APP_SECRET_ROOT);
    if (targetName === undefined || !this.targets.delete(targetName)) throw fileError('ENOENT');
  });

  targetNames(): string[] {
    return [...this.targets.keys()].sort();
  }

  private sourceHandle(name: string) {
    const opened = this.required(this.sources, name);
    let offset = 0;
    return {
      stat: vi.fn(async () => stats(opened)),
      read: vi.fn(async (buffer: Buffer, bufferOffset: number, length: number) => {
        this.callIndex += 1;
        this.firstSourceReadCall = Math.min(this.firstSourceReadCall, this.callIndex);
        if (
          (this.replaceFirstSourceWhenLastIsRead ||
            this.changeFirstSourceOwnershipWhenLastIsRead) &&
          name === LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC.at(-1)?.basename &&
          offset === 0
        ) {
          const first = LOCAL_REAL_TEXT_PILOT_SECRET_FILE_SPEC[0].basename;
          const previous = this.required(this.sources, first);
          this.sources.set(
            first,
            this.replaceFirstSourceWhenLastIsRead
              ? {
                  ...previous,
                  content: Buffer.from('rotated-generation', 'utf8'),
                  ino: previous.ino + 1_000n,
                  ctimeNs: previous.ctimeNs + 1n,
                }
              : { ...previous, uid: 0n, gid: 0n },
          );
        }
        const bytes = Math.min(length, opened.content.byteLength - offset);
        if (bytes > 0) opened.content.copy(buffer, bufferOffset, offset, offset + bytes);
        offset += bytes;
        return { bytesRead: bytes, buffer };
      }),
      close: vi.fn(async () => undefined),
    };
  }

  private targetHandle(name: string, target: FakeFile) {
    return {
      stat: vi.fn(async () => {
        if (this.failAllTargetStats) {
          if (this.replaceTargetOnStatFailure) {
            this.targets.set(name, {
              ...target,
              content: Buffer.from('same-owner-replacement', 'utf8'),
              ino: target.ino + 10_000n,
            });
          }
          throw new Error('injected persistent target fstat failure');
        }
        if (this.failFirstTargetStat && !this.targetStatFailed) {
          this.targetStatFailed = true;
          throw new Error('injected first target fstat failure');
        }
        return stats(target);
      }),
      write: vi.fn(async (buffer: Buffer, offset: number, length: number, position: number) => {
        if (this.failTargetWrite === name) throw new Error('injected write failure');
        const nextLength = Math.max(target.content.byteLength, position + length);
        const next = Buffer.alloc(nextLength);
        target.content.copy(next);
        buffer.copy(next, position, offset, offset + length);
        target.content = next;
        return { bytesWritten: length, buffer };
      }),
      sync: vi.fn(async () => undefined),
      chmod: vi.fn(async (mode: number) => {
        target.mode = 0o100000n | BigInt(mode);
      }),
      close: vi.fn(async () => undefined),
    };
  }

  private required(map: Map<string, FakeFile>, name: string): FakeFile {
    const value = map.get(name);
    if (value === undefined) throw fileError('ENOENT');
    return value;
  }
}

function basenameAt(path: string, root: string): string | undefined {
  const prefix = `${root}/`;
  return path.startsWith(prefix) && !path.slice(prefix.length).includes('/')
    ? path.slice(prefix.length)
    : undefined;
}

function stats(file: FakeFile): BigIntStats {
  return {
    dev: file.dev,
    ino: file.ino,
    uid: file.uid,
    gid: file.gid,
    mode: file.mode,
    nlink: file.nlink,
    size: BigInt(file.content.byteLength),
    mtimeNs: file.mtimeNs,
    ctimeNs: file.ctimeNs,
    isDirectory: () => false,
    isFile: () => true,
    isSymbolicLink: () => false,
  } as BigIntStats;
}

function directoryStats(
  dev: bigint,
  ino: bigint,
  uid: bigint,
  gid: bigint,
  mode: bigint,
): BigIntStats {
  return {
    dev,
    ino,
    uid,
    gid,
    mode,
    nlink: 2n,
    size: 0n,
    mtimeNs: 1_000n,
    ctimeNs: 1_000n,
    isDirectory: () => true,
    isFile: () => false,
    isSymbolicLink: () => false,
  } as BigIntStats;
}

function fakeDirent(name: string, regular: boolean): Dirent {
  return {
    name,
    isDirectory: () => false,
    isFile: () => regular,
    isSymbolicLink: () => false,
  } as Dirent;
}

function fileError(code: string): Error {
  return Object.assign(new Error(code), { code });
}
