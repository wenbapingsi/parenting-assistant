import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdir, open, opendir, realpath, rename, rmdir, unlink } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import { BlobStore, BlobStoreError, type BlobStoreBinding } from './blob-store.js';

const VERSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const READ_FILE = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const READ_DIR = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const CREATE_FILE =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function privateDirectory(stats: BigIntStats, uid: bigint): void {
  if (!stats.isDirectory() || stats.uid !== uid || (stats.mode & 0o7777n) !== 0o700n) {
    throw new BlobStoreError('unavailable');
  }
}

function privateFile(stats: BigIntStats, uid: bigint): void {
  if (
    !stats.isFile() ||
    stats.nlink !== 1n ||
    stats.uid !== uid ||
    (stats.mode & 0o7777n) !== 0o600n
  ) {
    throw new BlobStoreError('integrity');
  }
}

async function syncDirectory(path: string, expectedRoot?: BigIntStats): Promise<void> {
  const handle = await open(path, READ_DIR);
  try {
    if (expectedRoot !== undefined) {
      const stats = await handle.stat({ bigint: true });
      privateDirectory(stats, expectedRoot.uid);
      if (stats.dev !== expectedRoot.dev || stats.ino !== expectedRoot.ino) {
        throw new BlobStoreError('unavailable');
      }
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Each live key is a non-empty directory. Its sole filename identifies that exact generation. */
export class LocalFsBlobStore extends BlobStore {
  readonly #root: string;
  readonly #uid: bigint;
  readonly #identity: BigIntStats;

  private constructor(binding: BlobStoreBinding, root: string, uid: bigint, identity: BigIntStats) {
    super(binding);
    this.#root = root;
    this.#uid = uid;
    this.#identity = identity;
  }

  static async open(root: string, binding: BlobStoreBinding): Promise<LocalFsBlobStore> {
    try {
      if (typeof root !== 'string' || !isAbsolute(root) || resolve(root) !== root || root === '/') {
        throw new BlobStoreError('invalid');
      }
      const uid = process.geteuid?.();
      if (
        uid === undefined ||
        !constants.O_NOFOLLOW ||
        !constants.O_DIRECTORY ||
        (await realpath(root)) !== root
      ) {
        throw new BlobStoreError('unavailable');
      }
      const stats = await lstat(root, { bigint: true });
      privateDirectory(stats, BigInt(uid));
      return new LocalFsBlobStore(binding, root, BigInt(uid), stats);
    } catch (error) {
      if (error instanceof BlobStoreError) throw error;
      throw new BlobStoreError('unavailable');
    }
  }

  static async openUploadStaging(root: string, namespaceId: string) {
    return (
      await LocalFsBlobStore.open(root, { backendId: 'report_uploads', namespaceId })
    ).uploadBackend();
  }

  async #checkRoot(): Promise<void> {
    const stats = await lstat(this.#root, { bigint: true });
    privateDirectory(stats, this.#uid);
    if (
      stats.dev !== this.#identity.dev ||
      stats.ino !== this.#identity.ino ||
      (await realpath(this.#root)) !== this.#root
    ) {
      throw new BlobStoreError('unavailable');
    }
  }

  #objectPath(key: string): string {
    if (!VERSION_ID.test(key) || !VERSION_ID.test(this.binding.namespaceId))
      throw new BlobStoreError('invalid');
    return join(this.#root, `${this.binding.namespaceId}.${key}`);
  }

  async #versionAt(directory: string): Promise<string | undefined> {
    try {
      privateDirectory(await lstat(directory, { bigint: true }), this.#uid);
      if ((await realpath(directory)) !== directory) throw new BlobStoreError('unavailable');
      const entries = await opendir(directory);
      try {
        const first = await entries.read();
        if (!first) return undefined; // The last version was unlinked.
        if (!VERSION_ID.test(first.name) || (await entries.read()) !== null) {
          throw new BlobStoreError('integrity');
        }
        return first.name;
      } finally {
        await entries.close();
      }
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return undefined;
      throw error;
    }
  }

  /** The caller has permanently closed this key and drained its sole writer. */
  override async discardInterruptedWrite(key: string): Promise<void> {
    this.#objectPath(key);
    await this.#checkRoot();
    const prefix = `.pending-${this.binding.namespaceId}.${key}.`;
    for await (const entry of await opendir(this.#root)) {
      if (!entry.name.startsWith(prefix) || !VERSION_ID.test(entry.name.slice(prefix.length)))
        continue;
      const path = join(this.#root, entry.name);
      const file = await this.#versionAt(path);
      if (file) {
        privateFile(await lstat(join(path, file), { bigint: true }), this.#uid);
        await unlink(join(path, file));
      }
      await rmdir(path);
    }
    await syncDirectory(this.#root, this.#identity);
  }

  protected async createObject(key: string, ciphertext: Uint8Array): Promise<string | undefined> {
    await this.#checkRoot();
    const directory = this.#objectPath(key);
    if ((await this.#versionAt(directory)) !== undefined) return undefined;
    const stage = join(this.#root, `.pending-${this.binding.namespaceId}.${key}.${randomUUID()}`);
    const version = randomUUID();
    const file = join(stage, version);
    await mkdir(stage, { mode: 0o700 });
    let published = false;
    try {
      const handle = await open(file, CREATE_FILE, 0o600);
      try {
        privateFile(await handle.stat({ bigint: true }), this.#uid);
        await handle.writeFile(ciphertext);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await syncDirectory(stage);
      await this.#checkRoot();
      try {
        // POSIX permits replacing an empty directory, but never an existing non-empty one.
        await rename(stage, directory);
      } catch (error) {
        if (hasCode(error, 'EEXIST') || hasCode(error, 'ENOTEMPTY')) return undefined;
        throw error;
      }
      published = true;
      await syncDirectory(this.#root, this.#identity);
      return version;
    } finally {
      if (!published) {
        await this.#checkRoot();
        await unlink(file).catch((error: unknown) => {
          if (!hasCode(error, 'ENOENT')) throw error;
        });
        await rmdir(stage);
      }
    }
  }

  protected async loadObject(
    key: string,
    version: string | undefined,
    expectedLength: number,
  ): Promise<{ version: string; ciphertext: Uint8Array } | undefined> {
    await this.#checkRoot();
    const directory = this.#objectPath(key);
    const current = await this.#versionAt(directory);
    if (current === undefined || (version !== undefined && current !== version)) return undefined;
    const handle = await open(join(directory, current), READ_FILE).catch((error: unknown) => {
      if (hasCode(error, 'ENOENT')) return undefined;
      throw error;
    });
    if (!handle) return undefined;
    try {
      const stats = await handle.stat({ bigint: true });
      if (stats.nlink === 0n) return undefined; // A concurrent remove won after open.
      privateFile(stats, this.#uid);
      if (stats.size !== BigInt(expectedLength)) throw new BlobStoreError('integrity');
      const bytes = Buffer.alloc(expectedLength);
      let offset = 0;
      while (offset < expectedLength) {
        const { bytesRead } = await handle.read(bytes, offset, expectedLength - offset, offset);
        if (bytesRead === 0) throw new BlobStoreError('integrity');
        offset += bytesRead;
      }
      if ((await handle.stat({ bigint: true })).size !== BigInt(expectedLength)) {
        throw new BlobStoreError('integrity');
      }
      // Lookup of the current version confirms a PUT whose publisher may have stopped after rename.
      if (version === undefined) await syncDirectory(this.#root, this.#identity);
      return { version: current, ciphertext: bytes };
    } finally {
      await handle.close();
    }
  }

  protected async removeObject(key: string, version: string): Promise<void> {
    await this.#checkRoot();
    const directory = this.#objectPath(key);
    const current = await this.#versionAt(directory);
    if (current === version) {
      // Only a validated on-disk UUID enters the path; a caller-supplied version is never a path.
      const file = join(directory, current);
      try {
        privateFile(await lstat(file, { bigint: true }), this.#uid);
        await unlink(file);
      } catch (error) {
        if (!hasCode(error, 'ENOENT')) throw error;
      }
    }
    if (current === undefined || current === version) {
      // A retry can find an empty directory left after unlink. A newer, non-empty one stays intact.
      await rmdir(directory).catch((error: unknown) => {
        if (
          !hasCode(error, 'ENOENT') &&
          !hasCode(error, 'ENOTEMPTY') &&
          !hasCode(error, 'EEXIST')
        ) {
          throw error;
        }
      });
    }
    // Even an observed absence may be the result of a peer's as-yet unflushed rmdir or rename.
    await syncDirectory(this.#root, this.#identity);
  }
}
