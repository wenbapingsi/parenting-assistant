import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  realpath,
  rename,
  rm,
  rmdir,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, TextDecoder } from 'node:util';
import { parsePaf2Keyring } from '@parenting-assistant/config';
import { NodeAes256GcmKeyringFieldProtector } from '@parenting-assistant/db';
import { BlobStoreError, LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import {
  decodeTransferCatalog,
  openTransferSource,
  readPrivateTransferFile,
} from '../apps/pilot-api/dist/knowledge-catalog-transfer-source.js';
import {
  MAX_CATALOG_BYTES,
  assertSourceBytes,
} from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';
import { pathBoundary, checkDisjoint } from './private-path-boundary.mjs';
import { writeKnowledgeBytes, readKnowledgeBytes } from './knowledge-transfer-blobs.mjs';

const format = 'pa-knowledge-transfer/v1';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hex = /^[0-9a-f]{64}$/u;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const encode = (value) => Buffer.from(JSON.stringify(value), 'utf8');
const decode = (bytes) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const manifestName = 'manifest.json';

class TransferError extends Error {}
function check(value, code = 'invalid-transfer') {
  if (!value) throw new TransferError(code);
}
function exact(value, keys) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
  );
}
function canonical(path) {
  return typeof path === 'string' && isAbsolute(path) && path !== '/' && resolve(path) === path;
}
async function privateDir(path) {
  check(canonical(path) && (await realpath(path)) === path, 'private-directory');
  const st = await lstat(path);
  check(
    st.isDirectory() && st.uid === process.geteuid() && (st.mode & 0o7777) === 0o700,
    'private-directory',
  );
}
async function syncDir(path) {
  const handle = await open(path, constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function writeNew(path, bytes) {
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function ensureSeparatePaths(input, output, keyringFile, configPath) {
  const boundaries = [];
  for (const path of [input, output, keyringFile, configPath]) {
    const boundary = await pathBoundary(path, path === output);
    for (const previous of boundaries) checkDisjoint(boundary, previous);
    boundaries.push(boundary);
  }
}

// Build out of view. Only the operation that can reserve a new destination may publish.
async function newOutput(output, build) {
  const parent = dirname(output);
  await privateDir(parent);
  try {
    await lstat(output);
    throw new TransferError('output-exists');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const stage = await mkdtemp(join(parent, '.knowledge-transfer-'));
  try {
    const receipt = await build(stage);
    await syncDir(stage);
    await mkdir(output, { mode: 0o700 });
    try {
      await rename(stage, output);
    } catch (error) {
      await rmdir(output);
      throw error;
    }
    await syncDir(parent);
    return receipt;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function keyProtector(file) {
  const raw = await readPrivateTransferFile(file, 16384);
  try {
    const parsed = parsePaf2Keyring(raw);
    try {
      return new NodeAes256GcmKeyringFieldProtector(parsed);
    } finally {
      for (const key of parsed.keys) key.masterKey.fill(0);
    }
  } finally {
    raw.fill(0);
  }
}

const binding = (catalogId) => ({ backendId: 'knowledge-local', namespaceId: catalogId });
const identity = (catalogId, originalId, kind) => ({ catalogId, originalId, kind });

function originalGroups(catalog) {
  const groups = new Map();
  for (const source of catalog.sources) {
    if (!source.sourceAvailable) continue;
    let names = groups.get(source.contentSha256);
    if (!names) {
      names = new Map();
      groups.set(source.contentSha256, names);
    }
    names.set(source.objectName, source);
  }
  return groups;
}

// Old v2 files could omit a null publishAttempt. Keep that representation when expanding
// all defaults would push an otherwise readable catalog over the Web reader's 1 MiB limit.
function catalogForTransfer(catalog) {
  let data = catalog;
  let bytes = encode(data);
  if (bytes.length > MAX_CATALOG_BYTES) {
    data = {
      ...catalog,
      sources: catalog.sources.map(({ publishAttempt, ...source }) =>
        publishAttempt === null ? source : { ...source, publishAttempt },
      ),
    };
    bytes = encode(data);
  }
  check(isDeepStrictEqual(decodeTransferCatalog(bytes), catalog), 'invalid-catalog');
  return data;
}
async function checkEntries(path, expected, code) {
  for await (const entry of await opendir(path)) check(expected.delete(entry.name), code);
  check(expected.size === 0, code);
}

async function exportCatalog(c, protector, stage) {
  const source = await openTransferSource(c.sourceRoot);
  const { catalog } = source;
  // The current file reader must also be able to open the normalized v2 metadata.
  const diskCatalog = catalogForTransfer(catalog);
  const objects = join(stage, 'objects');
  await mkdir(objects, { mode: 0o700 });
  const store = await LocalFsBlobStore.open(objects, binding(c.catalogId));
  const originals = [];
  for (const [digest, names] of originalGroups(catalog)) {
    let stored;
    for (const document of names.values()) {
      // Check each legacy pathname, including aliases of an already copied digest.
      const bytes = await source.readOriginal(document);
      try {
        if (!stored) {
          const id = randomUUID();
          const blob = await writeKnowledgeBytes(
            store,
            protector,
            identity(c.catalogId, id, 'original'),
            bytes,
          );
          stored = { digest, id, blob };
        }
      } finally {
        bytes.fill(0);
      }
    }
    originals.push(stored);
  }
  const raw = encode({ catalog: diskCatalog, originals });
  let index;
  try {
    index = await writeKnowledgeBytes(
      store,
      protector,
      identity(c.catalogId, c.catalogId, 'catalog'),
      raw,
    );
  } finally {
    raw.fill(0);
  }
  const manifest = encode({ format, catalogId: c.catalogId, index });
  await writeNew(join(stage, manifestName), manifest);
  await source.confirmUnchanged();
  return {
    status: 'exported',
    sha256: sha256(manifest),
    versions: catalog.sources.length,
    originals: originals.length,
  };
}

export async function openKnowledgeBundle(c, protector) {
  await privateDir(c.bundle);
  await checkEntries(c.bundle, new Set([manifestName, 'objects']), 'invalid-bundle');
  const manifestBytes = await readPrivateTransferFile(join(c.bundle, manifestName), 32 * 1024);
  check(sha256(manifestBytes) === c.expectedSha256, 'manifest-digest');
  const manifest = decode(manifestBytes);
  exact(manifest, ['format', 'catalogId', 'index']);
  check(manifest.format === format && manifest.catalogId === c.catalogId, 'catalog-binding');
  const bundleObjects = join(c.bundle, 'objects');
  const store = await LocalFsBlobStore.open(bundleObjects, binding(c.catalogId));
  const raw = await readKnowledgeBytes(
    store,
    protector,
    identity(c.catalogId, c.catalogId, 'catalog'),
    manifest.index,
  );
  let data;
  try {
    data = decode(raw);
  } finally {
    raw.fill(0);
  }
  exact(data, ['catalog', 'originals']);
  const catalogBytes = encode(data.catalog);
  const catalog = decodeTransferCatalog(catalogBytes);
  check(data.catalog.version === 2, 'invalid-catalog');
  return { catalog, originals: data.originals, store, index: manifest.index };
}

// Verify every referenced original even when no plaintext directory is requested.
export async function verifyKnowledgeOriginals(
  catalogId,
  { catalog, originals, store, index },
  protector,
  objects,
) {
  const groups = originalGroups(catalog);
  const objectDirs = new Set();
  const consume = (blob) => {
    for (const part of blob.parts) {
      const name = catalogId + '.' + part.key;
      check(!objectDirs.has(name), 'object-inventory');
      objectDirs.add(name);
    }
  };
  if (index) consume(index);
  check(Array.isArray(originals) && originals.length === groups.size, 'original-inventory');
  const ids = new Set([catalogId]);
  for (const entry of originals) {
    exact(entry, ['digest', 'id', 'blob']);
    const names = groups.get(entry.digest);
    check(names && uuid.test(entry.id) && !ids.has(entry.id), 'original-inventory');
    ids.add(entry.id);
    groups.delete(entry.digest);
    const bytes = await readKnowledgeBytes(
      store,
      protector,
      identity(catalogId, entry.id, 'original'),
      entry.blob,
    );
    try {
      check(sha256(bytes) === entry.digest, 'original-digest');
      consume(entry.blob);
      for (const [name, document] of names) {
        check(bytes.length === document.sizeBytes, 'original-size');
        assertSourceBytes(bytes, document.mimeType, document.fileName);
        if (objects) await writeNew(join(objects, name), bytes);
      }
    } finally {
      bytes.fill(0);
    }
  }
  check(!groups.size, 'original-inventory');
  return objectDirs;
}
export async function materializeKnowledgeDirectory(catalogId, snapshot, protector, stage) {
  const objects = join(stage, 'objects');
  await mkdir(objects, { mode: 0o700 });
  const dirs = await verifyKnowledgeOriginals(catalogId, snapshot, protector, objects);
  const { catalog } = snapshot;
  await syncDir(objects);
  await writeNew(join(stage, 'catalog.json'), encode(catalogForTransfer(catalog)));
  // Re-read the exact files that will be published, checking content and MIME for every alias.
  const restored = await openTransferSource(stage);
  check(isDeepStrictEqual(restored.catalog, catalog), 'catalog-readback');
  for (const names of originalGroups(restored.catalog).values()) {
    for (const document of names.values()) (await restored.readOriginal(document)).fill(0);
  }
  await restored.confirmUnchanged();
  return dirs;
}
async function restoreCatalog(c, protector, stage) {
  const snapshot = await openKnowledgeBundle(c, protector);
  const dirs = await materializeKnowledgeDirectory(c.catalogId, snapshot, protector, stage);
  await checkEntries(join(c.bundle, 'objects'), dirs, 'object-inventory');
  return {
    status: 'restored',
    sha256: c.expectedSha256,
    versions: snapshot.catalog.sources.length,
    originals: snapshot.originals.length,
  };
}

export async function runKnowledgeTransfer(action, configPath) {
  check(action === 'export' || action === 'restore', 'invalid-command');
  const c = decode(await readPrivateTransferFile(configPath, 16384));
  const exporting = action === 'export';
  exact(
    c,
    exporting
      ? ['sourceRoot', 'output', 'keyringFile', 'catalogId']
      : ['bundle', 'output', 'keyringFile', 'catalogId', 'expectedSha256'],
  );
  check(typeof c.catalogId === 'string' && uuid.test(c.catalogId), 'catalog-binding');
  if (!exporting)
    check(typeof c.expectedSha256 === 'string' && hex.test(c.expectedSha256), 'manifest-digest');
  await ensureSeparatePaths(
    exporting ? c.sourceRoot : c.bundle,
    c.output,
    c.keyringFile,
    configPath,
  );
  const protector = await keyProtector(c.keyringFile);
  try {
    return await newOutput(c.output, (stage) =>
      exporting ? exportCatalog(c, protector, stage) : restoreCatalog(c, protector, stage),
    );
  } finally {
    protector.dispose();
  }
}

function diagnostic(error) {
  if (error instanceof TransferError) return error.message;
  if (error instanceof BlobStoreError) return 'object-' + error.code;
  if (error?.code === 'FIELD_PROTECTION_INTEGRITY_FAILED') return 'decryption-or-integrity';
  if (error?.message === 'invalid-private-path-boundary') return 'invalid-path';
  if (error?.message === 'invalid-knowledge-transfer-source') return 'invalid-source';
  if (error?.code === 'ENOENT') return 'missing-input';
  if (error?.code === 'EEXIST') return 'output-exists';
  return 'knowledge-transfer-failed';
}

// Shared by the offline catalog-to-PostgreSQL migration and the file round trip.
export {
  binding,
  catalogForTransfer,
  check,
  checkEntries,
  diagnostic,
  exact,
  keyProtector,
  newOutput,
  privateDir,
  syncDir,
  writeNew,
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    check(process.argv.length === 4, 'invalid-command');
    const receipt = await runKnowledgeTransfer(process.argv[2], process.argv[3]);
    process.stdout.write(JSON.stringify(receipt) + '\n');
  } catch (error) {
    const code = diagnostic(error);
    process.stderr.write(JSON.stringify({ status: 'failed', code }) + '\n');
    process.exitCode = 1;
  }
}
