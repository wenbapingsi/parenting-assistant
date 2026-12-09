// dependency-audit protocol 1
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { URL } from 'node:url';
import { TextDecoder } from 'node:util';

const triggered = 'TRIGGERED_DEPENDENCY_CHANGE';
const unchanged = 'NOT_TRIGGERED_DEPENDENCY_UNCHANGED';
const blocked = 'INDETERMINATE_BLOCKED';
const manifestFields = [
  'name',
  'version',
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
  'peerDependenciesMeta',
  'bundleDependencies',
  'bundledDependencies',
  'overrides',
  'workspaces',
  'packageManager',
  'engines',
  'devEngines',
  'os',
  'cpu',
  'libc',
];
const dependencyMaps = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
const utf8 = new TextDecoder('utf-8', { fatal: true });
const lockNames = new Set(['package-lock.json', 'npm-shrinkwrap.json']);
const nonResolutionConfig = new Set([
  'audit',
  'audit-level',
  'color',
  'fund',
  'loglevel',
  'progress',
  'timing',
  'unicode',
]);

function requireInput(condition) {
  if (!condition) throw new Error('Unsupported or inconsistent dependency input');
}

function git(...args) {
  return execFileSync('git', ['--no-replace-objects', '--no-lazy-fetch', ...args], {
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!object(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}

function orderedOverrides(value) {
  if (typeof value === 'string') return value;
  requireInput(object(value));
  return Object.entries(value).map(([key, rule]) => [key, orderedOverrides(rule)]);
}

function readTree(sha) {
  requireInput(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(sha) && /[1-9a-f]/u.test(sha));
  requireInput(utf8.decode(git('cat-file', '-t', sha)).trim() === 'commit');
  const records = utf8
    .decode(git('ls-tree', '-rz', sha))
    .split('\0')
    .slice(0, -1);
  return new Map(
    records.map((record) => {
      const tab = record.indexOf('\t');
      const [mode, type, oid] = record.slice(0, tab).split(' ');
      return [record.slice(tab + 1), { mode, type, oid }];
    }),
  );
}

function readBlob(tree, path) {
  const entry = tree.get(path);
  requireInput(entry?.type === 'blob' && ['100644', '100755'].includes(entry.mode));
  return git('cat-file', 'blob', entry.oid);
}

function readJson(tree, path) {
  const value = JSON.parse(utf8.decode(readBlob(tree, path)));
  requireInput(object(value));
  return value;
}

function manifestInput(manifest) {
  for (const field of dependencyMaps) {
    if (!Object.hasOwn(manifest, field)) continue;
    requireInput(
      object(manifest[field]) &&
        Object.values(manifest[field]).every((value) => typeof value === 'string'),
    );
  }
  for (const field of ['name', 'version', 'packageManager']) {
    if (Object.hasOwn(manifest, field))
      requireInput(typeof manifest[field] === 'string' && manifest[field].length > 0);
  }
  return Object.fromEntries(
    manifestFields
      .filter((field) => Object.hasOwn(manifest, field))
      .map((field) => [
        field,
        field === 'overrides' ? orderedOverrides(manifest[field]) : manifest[field],
      ]),
  );
}

function workspacePatterns(workspaces) {
  if (workspaces === undefined) return [];
  const patterns = Array.isArray(workspaces) ? workspaces : workspaces?.packages;
  requireInput(Array.isArray(patterns));
  return patterns.map((pattern) => {
    requireInput(typeof pattern === 'string');
    const normalized = pattern.replace(/^\.\//u, '').replace(/\/$/u, '');
    requireInput(
      normalized
        .split('/')
        .every(
          (part) =>
            /^[a-zA-Z0-9_@.*?-]+$/u.test(part) &&
            !['.', '..', 'node_modules'].includes(part) &&
            (part === '**' || !part.includes('**')),
        ),
    );
    return normalized;
  });
}

function readWorkspaces(tree, patterns) {
  const workspaces = new Map();
  const names = new Set();
  for (const [path, entry] of tree) {
    const parts = path.split('/');
    if (parts.some((part) => part === 'node_modules')) continue;
    if (entry.mode === '120000' || entry.type === 'commit') {
      // A symlink or gitlink may hide a manifest under a directory matched by a glob.
      requireInput(
        !patterns.some((pattern) => {
          const segments = pattern.split('/');
          const wildcard = segments.findIndex((segment) => /[*?]/u.test(segment));
          const prefix = segments.slice(0, wildcard < 0 ? segments.length : wildcard).join('/');
          return (
            !prefix ||
            prefix === path ||
            prefix.startsWith(path + '/') ||
            path.startsWith(prefix + '/')
          );
        }),
      );
    }
    if (parts.length < 2 || parts.at(-1) !== 'package.json') continue;
    const directory = posix.dirname(path);
    if (!patterns.some((pattern) => posix.matchesGlob(directory, pattern))) continue;
    const manifest = readJson(tree, path);
    requireInput(
      typeof manifest.name === 'string' && manifest.name.length > 0 && !names.has(manifest.name),
    );
    // Root npm workspace discovery is not recursive through nested workspace declarations.
    requireInput(manifest.workspaces === undefined);
    names.add(manifest.name);
    workspaces.set(directory, manifest);
  }
  return workspaces;
}

function lockInput(tree, path) {
  const lock = readJson(tree, path);
  requireInput([1, 2, 3].includes(lock.lockfileVersion));
  if (lock.lockfileVersion >= 2) {
    requireInput(object(lock.packages) && object(lock.packages['']));
    for (const entry of Object.values(lock.packages)) {
      requireInput(object(entry));
      if (Object.hasOwn(entry, 'link')) requireInput(typeof entry.link === 'boolean');
      for (const key of ['name', 'version', 'resolved', 'integrity']) {
        if (Object.hasOwn(entry, key)) requireInput(typeof entry[key] === 'string');
      }
    }
  }
  if (Object.hasOwn(lock, 'dependencies')) requireInput(object(lock.dependencies));
  if (lock.packages) {
    for (const entry of Object.values(lock.packages)) {
      delete entry.license;
      delete entry.funding;
    }
  }
  return lock;
}

function verifyWorkspaceLinks(rootLock, root, workspaces) {
  requireInput(rootLock);
  if (rootLock.lockfileVersion === 1) {
    requireInput(root.workspaces === undefined);
    return;
  }
  const packages = rootLock.packages;
  const lockedPatterns = rootLock.packages[''].workspaces;
  requireInput(
    JSON.stringify(workspacePatterns(lockedPatterns)) ===
      JSON.stringify(workspacePatterns(root.workspaces)),
  );
  const expectedDirectories = new Set();
  for (const [directory, manifest] of workspaces) {
    const link = packages['node_modules/' + manifest.name];
    requireInput(
      object(packages[directory]) &&
        (packages[directory].name ?? posix.basename(directory)) === manifest.name,
    );
    requireInput(link?.link === true && link.resolved === directory);
    expectedDirectories.add(directory);
  }
  // Stale workspace directories are distinguishable from ordinary npm node_modules entries.
  const patterns = workspacePatterns(lockedPatterns);
  for (const path of Object.keys(packages)) {
    if (
      path &&
      !path.split('/').includes('node_modules') &&
      patterns.some((pattern) => posix.matchesGlob(path, pattern))
    ) {
      requireInput(expectedDirectories.has(path));
    }
  }
}

function configInput(tree, path) {
  const values = new Map();
  for (const line of utf8.decode(readBlob(tree, path)).split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || /^[#;]/u.test(trimmed)) continue;
    const assignment = /^([^=\s]+)\s*=\s*(.*)$/u.exec(trimmed);
    requireInput(
      assignment && !trimmed.includes('\0') && !trimmed.includes('\r') && !trimmed.endsWith('\\'),
    );
    const [, key, value] = assignment;
    if (!nonResolutionConfig.has(key)) {
      const entries = values.get(key) ?? [];
      entries.push(value);
      values.set(key, entries);
    }
  }
  return Object.fromEntries(values);
}

function fingerprint(sha) {
  const tree = readTree(sha);
  const root = readJson(tree, 'package.json');
  const workspaces = readWorkspaces(tree, workspacePatterns(root.workspaces));
  const manifests = Object.fromEntries([
    ['', manifestInput(root)],
    ...Array.from(workspaces, ([path, manifest]) => [path, manifestInput(manifest)]),
  ]);
  const locks = new Map();
  const configs = new Map();
  for (const path of tree.keys()) {
    const filename = posix.basename(path);
    if (lockNames.has(filename)) locks.set(path, lockInput(tree, path));
    if (filename === '.npmrc') {
      const config = configInput(tree, path);
      if (Object.keys(config).length > 0) configs.set(path, config);
    }
  }
  verifyWorkspaceLinks(
    locks.get('npm-shrinkwrap.json') ?? locks.get('package-lock.json'),
    root,
    workspaces,
  );
  return JSON.stringify(
    canonical({
      manifests,
      locks: Object.fromEntries(locks),
      configs: Object.fromEntries(configs),
    }),
  );
}

function main([base, head, expectedDigest, mode, ...extra]) {
  try {
    requireInput(extra.length === 0 && /^[0-9a-f]{64}$/u.test(expectedDigest));
    requireInput(mode === undefined || mode === '--base-detector');
    const self = readFileSync(new URL(import.meta.url));
    const digest = createHash('sha256').update(self).digest('hex');
    requireInput(expectedDigest === digest);
    const detectorPath = 'scripts/dependency-audit-trigger.mjs';
    const headTree = readTree(head);
    if (mode === '--base-detector') {
      const baseTree = readTree(base);
      requireInput(readBlob(baseTree, detectorPath).equals(self));
      for (const path of ['.github/workflows/ci.yml', detectorPath]) {
        readBlob(baseTree, path);
        const previous = baseTree.get(path);
        const candidate = headTree.get(path);
        if (previous.mode !== candidate?.mode || previous.oid !== candidate.oid) {
          process.stdout.write('CONTROL_CHANGE_BLOCKED\n');
          process.exitCode = 1;
          return;
        }
      }
    } else {
      requireInput(readBlob(headTree, detectorPath).equals(self));
    }
    process.stdout.write((fingerprint(base) === fingerprint(head) ? unchanged : triggered) + '\n');
  } catch {
    process.stdout.write(blocked + '\n');
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
