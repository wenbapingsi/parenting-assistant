import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';

import {
  MAX_CATALOG_BYTES,
  assertSourceBytes,
  decodeStoredKnowledgeCatalog,
  extensionFor,
} from './local-knowledge-source-catalog.js';

type Catalog = ReturnType<typeof decodeStoredKnowledgeCatalog>['catalog'];
type Source = Catalog['sources'][number];
const statOptions = { bigint: true } as const;
const stableFields = ['dev', 'ino', 'mode', 'uid', 'nlink', 'size', 'ctimeNs', 'mtimeNs'] as const;

function invalid(): never {
  throw new Error('invalid-knowledge-transfer-source');
}

class KnowledgeParitySourceChanged extends Error {
  readonly code = 'KNOWLEDGE_PARITY_SOURCE_CHANGED';

  constructor() {
    super('knowledge-parity-source-changed');
  }
}

function owner(): bigint {
  const uid = process.geteuid?.();
  if (uid === undefined || process.getuid?.() !== uid) invalid();
  return BigInt(uid);
}

function assertSame(original: BigIntStats, current: BigIntStats, changed = invalid): void {
  if (!stableFields.every((key) => original[key] === current[key])) changed();
}

function checkCatalogReferences(catalog: Catalog): void {
  const ids = new Set<string>();
  const versions = new Set<string>();
  const published = new Set<string>();
  const sizes = new Map<string, number>();
  for (const source of catalog.sources) {
    const key = JSON.stringify([source.sourceKey, source.versionLabel]);
    const extension = extensionFor(source.mimeType);
    if (
      ids.has(source.versionId) ||
      versions.has(key) ||
      (source.status === 'published' && published.has(source.sourceKey)) ||
      extname(source.fileName).slice(1).toLowerCase() !== extension ||
      (source.objectName !== null &&
        source.objectName !== source.contentSha256 + '.' + extension) ||
      (sizes.has(source.contentSha256) && sizes.get(source.contentSha256) !== source.sizeBytes)
    )
      invalid();
    ids.add(source.versionId);
    versions.add(key);
    if (source.status === 'published') published.add(source.sourceKey);
    sizes.set(source.contentSha256, source.sizeBytes);
  }
}

export function decodeTransferCatalog(bytes: Uint8Array): Catalog {
  try {
    const { catalog } = decodeStoredKnowledgeCatalog(bytes);
    checkCatalogReferences(catalog);
    return catalog;
  } catch {
    return invalid();
  }
}

async function privateDirectory(path: string): Promise<BigIntStats> {
  const stats = await lstat(path, statOptions);
  if (
    !isAbsolute(path) ||
    resolve(path) !== path ||
    path === '/' ||
    (await realpath(path)) !== path ||
    !stats.isDirectory() ||
    stats.uid !== owner() ||
    (stats.mode & 0o7777n) !== 0o700n
  )
    invalid();
  return stats;
}

function isPrivateFile(stats: BigIntStats, maxBytes: number): boolean {
  return (
    stats.isFile() &&
    stats.uid === owner() &&
    stats.nlink === 1n &&
    (stats.mode & 0o7777n) === 0o600n &&
    stats.size >= 1n &&
    stats.size <= BigInt(maxBytes)
  );
}

async function privateFile(path: string, maxBytes: number): Promise<BigIntStats> {
  const stats = await lstat(path, statOptions);
  if (!isPrivateFile(stats, maxBytes)) invalid();
  return stats;
}

async function statOriginal(path: string): Promise<BigIntStats | undefined> {
  try {
    return await lstat(path, statOptions);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function readPinned(path: string, original: BigIntStats, changed = invalid): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const bytes = Buffer.alloc(Number(original.size));
  try {
    assertSame(original, await handle.stat(statOptions), changed);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) invalid();
      offset += bytesRead;
    }
    assertSame(original, await handle.stat(statOptions), changed);
    assertSame(original, await lstat(path, statOptions), changed);
    return bytes;
  } catch (error) {
    bytes.fill(0);
    throw error;
  } finally {
    await handle.close();
  }
}

export async function readPrivateTransferFile(path: string, limit: number): Promise<Buffer> {
  if (
    !isAbsolute(path) ||
    path === '/' ||
    resolve(path) !== path ||
    (await realpath(dirname(path))) !== dirname(path)
  )
    invalid();
  return readPinned(path, await privateFile(path, limit));
}

// The source writer must be stopped. Only explicitly referenced originals are opened.
// Ordinary catalog open can upgrade v1 and collect orphan files, so never use it here.
export function openTransferSource(root: string) {
  return openFrozenSource(root, false);
}

// A stable broken original is a per-version comparison result. Only an actual change
// since the initial observation invalidates the whole snapshot.
export function openKnowledgeParitySource(root: string) {
  return openFrozenSource(root, true);
}

async function openFrozenSource(root: string, allowUnavailableOriginals: boolean) {
  if (typeof root !== 'string') invalid();
  const objects = join(root, 'objects');
  const pins = new Map<string, BigIntStats | undefined>();

  function changed(): never {
    if (allowUnavailableOriginals) throw new KnowledgeParitySourceChanged();
    return invalid();
  }

  async function confirmUnchanged(): Promise<void> {
    try {
      for (const [path, pin] of pins) {
        const current =
          path === root || path === objects
            ? await privateDirectory(path)
            : await statOriginal(path);
        if (pin && current) assertSame(pin, current);
        else if (pin !== current) invalid();
      }
    } catch {
      changed();
    }
  }

  try {
    pins.set(root, await privateDirectory(root));
    const objectRootIdentity = await privateDirectory(objects);
    pins.set(objects, objectRootIdentity);
    const catalogPath = join(root, 'catalog.json');
    const catalogIdentity = await privateFile(catalogPath, MAX_CATALOG_BYTES);
    pins.set(catalogPath, catalogIdentity);
    const bytes = await readPinned(catalogPath, catalogIdentity, changed);
    let catalog: Catalog;
    try {
      catalog = decodeTransferCatalog(bytes);
    } finally {
      bytes.fill(0);
    }
    const entries = new Map<string, Source>();
    for (const source of catalog.sources) {
      if (source.objectName === null) continue;
      entries.set(source.versionId, { ...source });
      const path = join(objects, source.objectName);
      if (pins.has(path)) continue;
      const pin = await statOriginal(path);
      if (
        !allowUnavailableOriginals &&
        (!pin || !isPrivateFile(pin, source.sizeBytes) || pin.size !== BigInt(source.sizeBytes))
      )
        invalid();
      pins.set(path, pin);
    }

    await confirmUnchanged();
    return {
      catalog,
      confirmUnchanged,
      async readOriginal(this: void, source: Source): Promise<Uint8Array> {
        let raw: Buffer | undefined;
        try {
          const entry = entries.get(source.versionId);
          if (!entry?.objectName || source.objectName !== entry.objectName) invalid();
          const pin = pins.get(join(objects, entry.objectName));
          if (!pin || !isPrivateFile(pin, entry.sizeBytes) || pin.size !== BigInt(entry.sizeBytes))
            invalid();
          assertSame(objectRootIdentity, await privateDirectory(objects));
          raw = await readPinned(join(objects, entry.objectName), pin);
          if (createHash('sha256').update(raw).digest('hex') !== entry.contentSha256) invalid();
          assertSourceBytes(raw, entry.mimeType, entry.fileName);
          return raw;
        } catch {
          raw?.fill(0);
          return invalid();
        }
      },
    };
  } catch (error) {
    if (allowUnavailableOriginals) {
      if (error instanceof KnowledgeParitySourceChanged) throw error;
      // A later pin or read can fail after an earlier path was observed. Its
      // replacement is stale even if the failure occurred before the first full check.
      await confirmUnchanged();
    }
    return invalid();
  }
}
