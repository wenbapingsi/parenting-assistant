import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

const statsOptions = { bigint: true };
const identity = (st) => st.dev + ':' + st.ino;
function invalid() {
  throw new Error('invalid-private-path-boundary');
}

export async function pathBoundary(path, mayBeNew) {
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

export function checkDisjoint(a, b) {
  if (
    a.path === b.path ||
    a.path.startsWith(b.path + '/') ||
    b.path.startsWith(a.path + '/') ||
    b.ancestors.has(a.leaf) ||
    a.ancestors.has(b.leaf)
  )
    invalid();
}
