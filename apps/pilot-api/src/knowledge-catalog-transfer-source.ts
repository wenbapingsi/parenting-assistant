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

function owner(): bigint {
  const uid = process.geteuid?.();
  if (uid === undefined || process.getuid?.() !== uid) invalid();
  return BigInt(uid);
}

function assertSame(original: BigIntStats, current: BigIntStats): void {
  if (!stableFields.every((key) => original[key] === current[key])) invalid();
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

async function privateFile(path: string, maxBytes: number): Promise<BigIntStats> {
  const stats = await lstat(path, statOptions);
  if (
    !stats.isFile() ||
    stats.uid !== owner() ||
    stats.nlink !== 1n ||
    (stats.mode & 0o7777n) !== 0o600n ||
    stats.size < 1n ||
    stats.size > BigInt(maxBytes)
  )
    invalid();
  return stats;
}

async function readPinned(path: string, original: BigIntStats): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const bytes = Buffer.alloc(Number(original.size));
  try {
    assertSame(original, await handle.stat(statOptions));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) invalid();
      offset += bytesRead;
    }
    assertSame(original, await handle.stat(statOptions));
    assertSame(original, await lstat(path, statOptions));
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
export async function openTransferSource(root: string) {
  try {
    const rootIdentity = await privateDirectory(root);
    const objects = join(root, 'objects');
    const objectRootIdentity = await privateDirectory(objects);
    const catalogPath = join(root, 'catalog.json');
    const catalogIdentity = await privateFile(catalogPath, MAX_CATALOG_BYTES);
    const bytes = await readPinned(catalogPath, catalogIdentity);
    let catalog: Catalog;
    try {
      catalog = decodeTransferCatalog(bytes);
    } finally {
      bytes.fill(0);
    }
    const pins = new Map<string, BigIntStats>();
    const entries = new Map<string, Source>();
    for (const source of catalog.sources) {
      if (source.objectName === null) continue;
      entries.set(source.versionId, { ...source });
      if (pins.has(source.objectName)) continue;
      const pin = await privateFile(join(objects, source.objectName), source.sizeBytes);
      if (pin.size !== BigInt(source.sizeBytes)) invalid();
      pins.set(source.objectName, pin);
    }

    async function confirmUnchanged(): Promise<void> {
      try {
        assertSame(rootIdentity, await privateDirectory(root));
        assertSame(objectRootIdentity, await privateDirectory(objects));
        assertSame(catalogIdentity, await lstat(catalogPath, statOptions));
        for (const [name, pin] of pins)
          assertSame(pin, await lstat(join(objects, name), statOptions));
      } catch {
        invalid();
      }
    }
    await confirmUnchanged();
    return {
      catalog,
      confirmUnchanged,
      async readOriginal(source: Source): Promise<Uint8Array> {
        let raw: Buffer | undefined;
        try {
          const entry = entries.get(source.versionId);
          if (!entry?.objectName || source.objectName !== entry.objectName) invalid();
          const pin = pins.get(entry.objectName);
          if (!pin) invalid();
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
  } catch {
    return invalid();
  }
}
