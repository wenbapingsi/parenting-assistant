import { Buffer } from 'node:buffer';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  LOCAL_ALPHA_PROVIDER_VAULT_BASENAME,
  validateLocalAlphaProviderVaultBytes,
} from '../apps/pilot-api/src/local-provider-vault.ts';

const mismatch = Symbol('mismatch');
const invalid = () => {
  throw new Error('recovery-credentials-invalid');
};
const statsOptions = { bigint: true };
const maxBytes = 32_768;
const identity = (st) => st.dev + ':' + st.ino;
const stableFields = ['dev', 'ino', 'mode', 'uid', 'nlink', 'size', 'mtimeNs', 'ctimeNs'];

function unchanged(before, after) {
  if (!stableFields.every((key) => before[key] === after[key])) invalid();
}

async function pathBoundary(path, mayBeNew) {
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path || path === '/')
    invalid();
  let leaf;
  const ancestors = new Set();
  for (let current = path; ; current = dirname(current)) {
    try {
      const st = await lstat(current, statsOptions);
      if (st.isSymbolicLink()) invalid();
      if (current === path) leaf = identity(st);
      ancestors.add(identity(st));
    } catch (error) {
      // The new recovery output may not exist; its parent must already be canonical.
      if (!mayBeNew || current !== path || error.code !== 'ENOENT') throw error;
    }
    if (current === '/') break;
  }
  const existing = leaf ? path : dirname(path);
  if ((await realpath(existing)) !== existing) invalid();
  return { path, leaf, ancestors };
}

function checkDisjoint(a, b) {
  if (
    a.path === b.path ||
    a.path.startsWith(b.path + '/') ||
    b.path.startsWith(a.path + '/') ||
    b.ancestors.has(a.leaf) ||
    a.ancestors.has(b.leaf)
  )
    invalid();
}

async function readRoot(boundary, key, mustBeEmpty) {
  const root = boundary.path;
  const dirStat = await lstat(root, statsOptions);
  const uid = BigInt(process.geteuid());
  if (
    identity(dirStat) !== boundary.leaf ||
    !dirStat.isDirectory() ||
    dirStat.uid !== uid ||
    (dirStat.mode & 0o7777n) !== 0o700n
  )
    invalid();
  const entries = await readdir(root);
  if (!entries.length) return { root, dirStat };
  if (mustBeEmpty || entries.length !== 1 || entries[0] !== LOCAL_ALPHA_PROVIDER_VAULT_BASENAME)
    invalid();
  const path = join(root, entries[0]);
  const fileStat = await lstat(path, statsOptions);
  if (
    !fileStat.isFile() ||
    fileStat.uid !== uid ||
    fileStat.nlink !== 1n ||
    (fileStat.mode & 0o7777n) !== 0o600n ||
    fileStat.size < 1n ||
    fileStat.size > BigInt(maxBytes)
  )
    invalid();
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const raw = Buffer.alloc(Number(fileStat.size));
  try {
    unchanged(fileStat, await handle.stat(statsOptions));
    let offset = 0;
    while (offset < raw.length) {
      const { bytesRead } = await handle.read(raw, offset, raw.length - offset, null);
      if (!bytesRead) invalid();
      offset += bytesRead;
    }
    unchanged(fileStat, await handle.stat(statsOptions));
    validateLocalAlphaProviderVaultBytes(raw);
    return {
      root,
      dirStat,
      path,
      fileStat,
      digest: createHmac('sha256', key).update(raw).digest(),
    };
  } finally {
    raw.fill(0);
    await handle.close();
  }
}

async function verifyUnchanged(observation) {
  const { root, dirStat, path, fileStat } = observation;
  if ((await realpath(root)) !== root) invalid();
  if (path) unchanged(fileStat, await lstat(path, statsOptions));
  unchanged(dirStat, await lstat(root, statsOptions));
}

// Verify the selected provider-custody directories only. The deployment must keep
// them frozen through handover and separately control startup environment credentials.
export async function verifyRecoveryCredentials(config, exclusions) {
  const key = randomBytes(32);
  let candidate, authority;
  try {
    if (
      !config ||
      typeof config !== 'object' ||
      Array.isArray(config) ||
      !Array.isArray(exclusions)
    )
      invalid();
    const empty = config.mode === 'empty';
    if (!empty && config.mode !== 'match-current') invalid();
    const expected = empty ? ['candidateRoot', 'mode'] : ['authorityRoot', 'candidateRoot', 'mode'];
    if (
      Object.keys(config).length !== expected.length ||
      !expected.every((k) => Object.hasOwn(config, k))
    )
      invalid();
    if (process.getuid() !== process.geteuid()) invalid();
    const candidatePath = await pathBoundary(config.candidateRoot, false);
    const authorityPath = empty ? undefined : await pathBoundary(config.authorityRoot, false);
    if (authorityPath) checkDisjoint(candidatePath, authorityPath);
    for (const path of exclusions) {
      const excluded = await pathBoundary(path, true);
      checkDisjoint(candidatePath, excluded);
      if (authorityPath) checkDisjoint(authorityPath, excluded);
    }

    candidate = await readRoot(candidatePath, key, empty);
    if (authorityPath) authority = await readRoot(authorityPath, key, false);
    if (authority) {
      if (
        authority.fileStat &&
        candidate.fileStat &&
        identity(authority.fileStat) === identity(candidate.fileStat)
      )
        invalid();
      await verifyUnchanged(authority);
    }
    await verifyUnchanged(candidate);
    if (Boolean(authority?.digest) !== Boolean(candidate.digest)) throw mismatch;
    if (candidate.digest && !timingSafeEqual(candidate.digest, authority.digest)) throw mismatch;
    return { status: candidate.digest ? 'matches-current-vault' : 'empty-vault' };
  } catch (error) {
    throw new Error(
      error === mismatch ? 'recovery-credentials-mismatch' : 'recovery-credentials-invalid',
    );
  } finally {
    key.fill(0);
    candidate?.digest?.fill(0);
    authority?.digest?.fill(0);
  }
}
