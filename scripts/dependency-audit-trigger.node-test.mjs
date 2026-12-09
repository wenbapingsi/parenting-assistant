import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { URL } from 'node:url';

const scriptPath = 'scripts/dependency-audit-trigger.mjs';
const script = readFileSync(new URL('./dependency-audit-trigger.mjs', import.meta.url));
const digest = createHash('sha256').update(script).digest('hex');
const triggered = 'TRIGGERED_DEPENDENCY_CHANGE';
const unchanged = 'NOT_TRIGGERED_DEPENDENCY_UNCHANGED';
const blocked = 'INDETERMINATE_BLOCKED';
const root = { name: 'fixture', workspaces: ['apps/*', 'packages/*'] };
const workspace = { name: 'one', version: '1.0.0' };
const rootLock = {
  lockfileVersion: 3,
  packages: {
    '': root,
    'apps/one': workspace,
    'node_modules/one': { resolved: 'apps/one', link: true },
  },
};

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dependency-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function git(...args) {
    return execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }
  function write(path, data) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data),
    );
  }
  function commit() {
    git('add', '--all');
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.test',
      'commit',
      '-qm',
      'fixture',
    );
    return git('rev-parse', 'HEAD');
  }
  function classify(base, head, result, pin = digest, cwd = dir) {
    const execution = spawnSync(process.execPath, [join(dir, scriptPath), base, head, pin], {
      cwd,
      encoding: 'utf8',
    });
    assert.equal(execution.stderr, '');
    assert.equal(execution.stdout.trim(), result);
    assert.equal(execution.status, result === blocked ? 1 : 0);
  }
  git('init', '-q');
  git('config', 'commit.gpgsign', 'false');
  write('package.json', root);
  write('package-lock.json', rootLock);
  write('apps/one/package.json', workspace);
  const base = commit(); // The initial adoption base has no classifier.
  write(scriptPath, script);
  const start = commit();
  return { dir, git, write, commit, classify, base, start };
}

test('classifies exact Git objects and ignores source, ordinary manifest text and JSON serialization', (t) => {
  const f = fixture(t);
  f.write('src/main.js', 'export default 1;');
  f.write('README.md', 'Synthetic fixture');
  f.write('package.json', { ...root, scripts: { test: 'node --test' }, description: 'Example' });
  f.write('apps/one/package.json', { ...workspace, description: 'Example' });
  f.write(
    'package-lock.json',
    JSON.stringify({ packages: rootLock.packages, lockfileVersion: 3 }, null, 2),
  );
  const head = f.commit();
  f.write('package.json', '{ broken working copy');
  for (const base of [f.base, f.start]) f.classify(base, head, unchanged);
});

const changes = {
  'root dependencies': (f) => f.write('package.json', { ...root, dependencies: { sample: '^1' } }),
  'workspace dependencies': (f) =>
    f.write('apps/one/package.json', { ...workspace, optionalDependencies: { sample: '^1' } }),
  'root overrides': (f) => f.write('package.json', { ...root, overrides: { sample: '1' } }),
  packageManager: (f) => f.write('package.json', { ...root, packageManager: 'npm@11.2.0' }),
  'registry and tree configuration': (f) =>
    f.write('.npmrc', 'legacy-peer-deps=true\n@fixture:registry=https://example.test/\n'),
  'lock-only change': (f) =>
    f.write('package-lock.json', {
      ...rootLock,
      packages: { ...rootLock.packages, 'node_modules/sample': { version: '1.0.0' } },
    }),
  'additional lockfile and shrinkwrap': (f) => {
    f.write('tools/example/package-lock.json', { lockfileVersion: 3, packages: { '': {} } });
    f.write('npm-shrinkwrap.json', rootLock);
  },
  'workspace addition': (f) => {
    f.write('packages/two/package.json', { name: 'two' });
    f.write('package-lock.json', {
      ...rootLock,
      packages: {
        ...rootLock.packages,
        'packages/two': {},
        'node_modules/two': { resolved: 'packages/two', link: true },
      },
    });
  },
  'workspace removal': (f) => {
    rmSync(join(f.dir, 'apps/one/package.json'));
    f.write('package-lock.json', { ...rootLock, packages: { '': root } });
  },
  'workspace rename': (f) => {
    f.write('apps/one/package.json', { name: 'renamed' });
    f.write('package-lock.json', {
      ...rootLock,
      packages: {
        '': root,
        'apps/one': { name: 'renamed' },
        'node_modules/renamed': { resolved: 'apps/one', link: true },
      },
    });
  },
};

for (const [name, change] of Object.entries(changes)) {
  test('triggers for ' + name, (t) => {
    const f = fixture(t);
    change(f);
    f.classify(f.start, f.commit(), triggered);
  });
}

const inconsistent = {
  'malformed manifest': (f) => f.write('apps/one/package.json', '{'),
  'malformed lock': (f) => f.write('package-lock.json', '{"lockfileVersion":3,"packages":[]}'),
  'inconsistent workspace inventory': (f) => rmSync(join(f.dir, 'apps/one/package.json')),
  'escaping workspace pattern': (f) =>
    f.write('package.json', { ...root, workspaces: ['../elsewhere/*'] }),
  'symlinked workspace': (f) => symlinkSync('../../elsewhere', join(f.dir, 'apps', 'escaped')),
  'unreadable configuration': (f) => symlinkSync('/dev/null', join(f.dir, '.npmrc')),
  'malformed configuration': (f) => f.write('.npmrc', '[unexpected section]'),
};

for (const [name, change] of Object.entries(inconsistent)) {
  test('blocks ' + name, (t) => {
    const f = fixture(t);
    change(f);
    f.classify(f.start, f.commit(), blocked);
  });
}

test('blocks missing objects, zero SHA, shallow history and an untrusted classifier', (t) => {
  const f = fixture(t);
  f.classify('0'.repeat(40), f.start, blocked);
  f.classify('a'.repeat(40), f.start, blocked);
  f.classify('HEAD', f.start, blocked);
  f.classify(f.base, f.start, blocked, '0'.repeat(64));
  f.git('clone', '--depth=1', 'file://' + f.dir, join(f.dir, 'shallow'));
  f.classify(f.base, f.start, blocked, digest, join(f.dir, 'shallow'));

  f.write(scriptPath, '// changed candidate classifier');
  const tampered = f.commit();
  f.write(scriptPath, script);
  f.classify(f.base, tampered, blocked);
});

test('CI pins the classifier and gates the separate audit on the exact event head', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const auditJob = workflow.slice(
    workflow.indexOf('      - name: Check out the dependency audit event head'),
    workflow.indexOf('      - name: Check out the CI integration ref'),
  );
  assert.match(
    auditJob,
    /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.event\.after \}\}/u,
  );
  assert.match(
    auditJob,
    /BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \|\| github\.event\.before \}\}/u,
  );
  assert.ok(auditJob.includes('CLASSIFIER_SHA256: ' + digest));
  assert.match(auditJob, /sha256sum[\s\S]+node "\$classifier"/u);
  assert.match(
    auditJob,
    /if: steps\.dependency-inputs\.outputs\.decision == 'TRIGGERED_DEPENDENCY_CHANGE'\n\s+run: npm audit --audit-level=high/u,
  );
  assert.deepEqual(
    workflow.match(/- run: npm ci[^\n]*/gu),
    Array(3).fill('- run: npm ci --ignore-scripts --no-audit'),
  );
  assert.equal(workflow.match(/run: npm audit\b/gu)?.length, 1);
});
