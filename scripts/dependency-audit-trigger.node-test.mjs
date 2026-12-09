import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { URL } from 'node:url';

const workflowPath = '.github/workflows/ci.yml';
const workflow = readFileSync(new URL('../' + workflowPath, import.meta.url), 'utf8');
const verifyJob = workflow.slice(
  workflow.indexOf('  verify:'),
  workflow.indexOf('  managed-postgres:'),
);
const ciGate = verifyJob
  .split('      - name: Classify dependency inputs\n')[1]
  .split('        run: |\n')[1]
  .split('      - name: Audit changed dependencies at high severity')[0]
  .replace(/^ {10}/gmu, '');
const scriptPath = 'scripts/dependency-audit-trigger.mjs';
const script = readFileSync(new URL('./dependency-audit-trigger.mjs', import.meta.url));
const digest = createHash('sha256').update(script).digest('hex');
const triggered = 'TRIGGERED_DEPENDENCY_CHANGE';
const unchanged = 'NOT_TRIGGERED_DEPENDENCY_UNCHANGED';
const blocked = 'INDETERMINATE_BLOCKED';
const controlBlocked = 'CONTROL_CHANGE_BLOCKED';
const canonicalBase = '96779691d4c63368dbd24d99664076da567e8049';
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
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.test');
  write('package.json', root);
  write('package-lock.json', rootLock);
  write('apps/one/package.json', workspace);
  write(workflowPath, 'name: legacy fixture CI\n');
  const base = commit(); // The initial adoption base has no classifier.
  write(scriptPath, script);
  write(workflowPath, workflow);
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

test('distinguishes lock dependency identity from presentation metadata', (t) => {
  const f = fixture(t);
  const entry = {
    version: '1.0.0',
    resolved: 'https://example.test/sample.tgz',
    integrity: 'sha512-YQ==',
    dependencies: { child: '^1.0.0' },
    license: 'MIT',
    funding: { url: 'https://example.test/original' },
  };
  function writeLock(sample) {
    f.write('package-lock.json', {
      ...rootLock,
      packages: { ...rootLock.packages, 'node_modules/sample': sample },
    });
  }
  writeLock(entry);
  const base = f.commit();
  writeLock({ ...entry, license: 'BSD-2-Clause', funding: { url: 'https://example.test/new' } });
  f.classify(base, f.commit(), unchanged);
  for (const change of [
    { dependencies: { child: '^2.0.0' } },
    { version: '1.1.0' },
    { resolved: 'https://example.test/different.tgz' },
    { integrity: 'sha512-Yg==' },
  ]) {
    writeLock({ ...entry, ...change });
    f.classify(base, f.commit(), triggered);
  }
});

test('verify binds audit to the exact checkout and propagates audit failure', () => {
  assert.match(verifyJob, /ref: \$\{\{ github\.sha \}\}/u);
  assert.match(verifyJob, /PR_BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/u);
  assert.match(verifyJob, /PR_HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/u);
  assert.match(verifyJob, /PUSH_BEFORE_SHA: \$\{\{ github\.event\.before \}\}/u);
  assert.match(verifyJob, /PUSH_AFTER_SHA: \$\{\{ github\.event\.after \}\}/u);
  assert.ok(verifyJob.includes('BOOTSTRAP_DETECTOR_SHA256: ' + digest));
  assert.ok(ciGate.includes('canonical_base=' + canonicalBase));
  assert.doesNotMatch(verifyJob, /vars\./u);
  assert.doesNotMatch(verifyJob, /continue-on-error/u);
  assert.match(
    verifyJob,
    /if: steps\.dependency-inputs\.outputs\.decision == 'TRIGGERED_DEPENDENCY_CHANGE'\n\s+run: npm audit --audit-level=high/u,
  );
  assert.deepEqual(
    workflow.match(/- run: npm ci[^\n]*/gu),
    Array(3).fill('- run: npm ci --ignore-scripts --no-audit'),
  );
  assert.equal(workflow.match(/run: npm audit\b/gu)?.length, 1);
});

function runCiGate(f, event, expected, { cwd = f.dir, bootstrapBase, source } = {}) {
  const output = join(dirname(f.dir), f.dir.split('/').at(-1) + '.output');
  writeFileSync(output, '');
  try {
    // Substitute only the immutable bootstrap constant to test a wholly synthetic graph.
    const gate = bootstrapBase ? ciGate.replace(canonicalBase, bootstrapBase) : ciGate;
    const execution = spawnSync('bash', ['-eo', 'pipefail', '-c', gate], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        EVENT_NAME: '',
        PR_BASE_SHA: '',
        PR_HEAD_SHA: '',
        CANDIDATE_SHA: '',
        PUSH_BEFORE_SHA: '',
        PUSH_AFTER_SHA: '',
        PUSH_DELETED: '',
        BOOTSTRAP_DETECTOR_SHA256: digest,
        GITHUB_OUTPUT: output,
        ...event,
      },
    });
    const lines = execution.stdout.trim().split('\n');
    assert.equal(lines.at(-1), expected, execution.stderr);
    if (source) assert.deepEqual(lines, ['DETECTOR_SOURCE=' + source, expected]);
    const failed = [blocked, controlBlocked].includes(expected);
    assert.equal(execution.status, failed ? 1 : 0);
    assert.equal(readFileSync(output, 'utf8'), failed ? '' : 'decision=' + expected + '\n');
  } finally {
    rmSync(output);
  }
}

function integration(f, changeBase, changePr) {
  changeBase(f);
  const base = f.commit();
  f.git('switch', '-q', '--detach', f.start);
  changePr(f);
  const head = f.commit();
  f.git('switch', '-q', '--detach', base);
  f.git('merge', '--no-ff', '--no-edit', head);
  return {
    EVENT_NAME: 'pull_request',
    PR_BASE_SHA: base,
    PR_HEAD_SHA: head,
    CANDIDATE_SHA: f.git('rev-parse', 'HEAD'),
  };
}

function lockChange(f) {
  f.write('package-lock.json', {
    ...rootLock,
    packages: { ...rootLock.packages, 'node_modules/sample': { version: '1.0.0' } },
  });
}

const baseOnlyCases = [
  ['lock change and PR docs', lockChange, (f) => f.write('README.md', 'docs')],
  [
    'workspace dependency and PR scripts',
    changes['workspace dependencies'],
    (f) => f.write('package.json', { ...root, scripts: { test: 'node --test' } }),
  ],
];
for (const [name, changeBase, changePr] of baseOnlyCases) {
  test('ignores base-only ' + name, (t) => {
    const f = fixture(t);
    const event = integration(f, changeBase, changePr);
    f.classify(event.PR_BASE_SHA, event.PR_HEAD_SHA, triggered);
    runCiGate(f, event, unchanged);
  });
}

const prChanges = [
  'root dependencies',
  'workspace dependencies',
  'lock-only change',
  'root overrides',
  'workspace addition',
];
for (const name of prChanges) {
  test('triggers on integrated PR ' + name, (t) => {
    const f = fixture(t);
    const event = integration(f, (f) => f.write('README.md', 'base docs'), changes[name]);
    runCiGate(f, event, triggered);
  });
}

test('compares only the PR net effect when both sides changed dependencies', (t) => {
  const f = fixture(t);
  const event = integration(f, lockChange, changes['workspace dependencies']);
  runCiGate(f, event, triggered);
});

test('blocks stale, missing, shallow and misidentified PR merge commits', (t) => {
  const f = fixture(t);
  const event = integration(f, lockChange, (f) => f.write('README.md', 'PR docs'));
  runCiGate(f, { ...event, PR_HEAD_SHA: f.start }, blocked);
  runCiGate(f, { ...event, PR_BASE_SHA: f.start }, blocked);
  runCiGate(
    f,
    { ...event, PR_BASE_SHA: event.PR_HEAD_SHA, PR_HEAD_SHA: event.PR_BASE_SHA },
    blocked,
  );
  runCiGate(f, { ...event, PR_HEAD_SHA: 'a'.repeat(40) }, blocked);
  runCiGate(f, { ...event, CANDIDATE_SHA: '' }, blocked);
  runCiGate(f, { ...event, CANDIDATE_SHA: 'a'.repeat(40) }, blocked);
  runCiGate(f, { ...event, CANDIDATE_SHA: f.start }, blocked);

  const shallow = join(f.dir, 'shallow');
  f.git('clone', '--depth=1', 'file://' + f.dir, shallow);
  runCiGate(f, event, blocked, { cwd: shallow });

  const extraParent = f.git(
    'commit-tree',
    'HEAD^{tree}',
    '-p',
    event.PR_BASE_SHA,
    '-p',
    event.PR_HEAD_SHA,
    '-p',
    f.start,
    '-m',
    'extra parent',
  );
  f.git('switch', '-q', '--detach', extraParent);
  runCiGate(f, { ...event, CANDIDATE_SHA: extraParent }, blocked);

  f.git('switch', '-q', '--detach', event.PR_HEAD_SHA);
  runCiGate(f, { ...event, CANDIDATE_SHA: event.PR_HEAD_SHA }, blocked);
});

test('blocks a PR without a test merge when synthetic branches conflict', (t) => {
  const f = fixture(t);
  f.write('README.md', 'base');
  const base = f.commit();
  f.git('switch', '-q', '--detach', f.start);
  f.write('README.md', 'PR');
  const head = f.commit();
  f.git('switch', '-q', '--detach', base);
  assert.throws(() => f.git('merge', '--no-ff', '--no-edit', head));
  runCiGate(f, { EVENT_NAME: 'pull_request', PR_BASE_SHA: base, PR_HEAD_SHA: head }, blocked);
});

test('push classifies exact event trees, including diverged force pushes', (t) => {
  const f = fixture(t);
  const event = { EVENT_NAME: 'push', PUSH_BEFORE_SHA: f.start, PUSH_DELETED: 'false' };
  function push(after, expected, options = {}) {
    runCiGate(f, { ...event, CANDIDATE_SHA: after, PUSH_AFTER_SHA: after, ...options }, expected);
  }
  f.write('README.md', 'docs');
  const docs = f.commit();
  push(docs, unchanged);
  push(docs, blocked, { PUSH_BEFORE_SHA: '0'.repeat(40) });
  push(docs, blocked, { PUSH_BEFORE_SHA: 'a'.repeat(40) });
  push(docs, blocked, { PUSH_DELETED: 'true' });
  push(docs, blocked, { PUSH_AFTER_SHA: '' });
  lockChange(f);
  const dependency = f.commit();
  push(dependency, triggered);
  f.git('switch', '-q', '--detach', f.start);
  f.write('README.md', 'rewritten branch');
  const rewritten = f.commit();
  push(rewritten, triggered, { PUSH_BEFORE_SHA: dependency });
});

function pushEvent(before, after) {
  return {
    EVENT_NAME: 'push',
    PUSH_BEFORE_SHA: before,
    PUSH_AFTER_SHA: after,
    CANDIDATE_SHA: after,
    PUSH_DELETED: 'false',
  };
}

test('first push and first PR use the pinned bootstrap detector without repository variables', (t) => {
  const f = fixture(t);
  const push = pushEvent(f.base, f.start);
  runCiGate(f, push, blocked); // Synthetic base cannot match the production bootstrap SHA.
  runCiGate(f, push, unchanged, { bootstrapBase: f.base, source: 'BOOTSTRAP' });

  lockChange(f);
  const rawHead = f.commit();
  f.git('switch', '-q', '--detach', f.base);
  f.git('merge', '--no-ff', '--no-edit', rawHead);
  runCiGate(
    f,
    {
      EVENT_NAME: 'pull_request',
      PR_BASE_SHA: f.base,
      PR_HEAD_SHA: rawHead,
      CANDIDATE_SHA: f.git('rev-parse', 'HEAD'),
    },
    triggered,
    { bootstrapBase: f.base, source: 'BOOTSTRAP' },
  );
});

test('bootstrap blocks an incorrect detector blob, worktree mismatch or incompatible protocol', (t) => {
  const f = fixture(t);
  f.write(scriptPath, script.toString('utf8') + '// dirty worktree\n');
  runCiGate(f, pushEvent(f.base, f.start), blocked, { bootstrapBase: f.base });
  const different = f.commit();
  runCiGate(f, pushEvent(f.base, different), blocked, { bootstrapBase: f.base });

  const incompatible = script.toString('utf8').replace('protocol 1', 'protocol 2');
  f.write(scriptPath, incompatible);
  const invalid = f.commit();
  const incompatibleDigest = createHash('sha256').update(incompatible).digest('hex');
  runCiGate(
    f,
    { ...pushEvent(f.base, invalid), BOOTSTRAP_DETECTOR_SHA256: incompatibleDigest },
    blocked,
    { bootstrapBase: f.base },
  );
  runCiGate(f, pushEvent(invalid, invalid), blocked);
});

test('subsequent push and PR execute the detector from BASE and flag control changes', (t) => {
  const f = fixture(t);
  const event = integration(f, lockChange, (f) => f.write('README.md', 'PR docs'));
  f.write(scriptPath, 'throw new Error("candidate worktree detector must not run");');
  runCiGate(f, event, unchanged, { source: 'BASE' });
  runCiGate(f, pushEvent(event.PR_BASE_SHA, event.CANDIDATE_SHA), unchanged, { source: 'BASE' });

  const changedDetector = f.commit();
  runCiGate(f, pushEvent(event.CANDIDATE_SHA, changedDetector), controlBlocked, { source: 'BASE' });

  f.write(scriptPath, script);
  f.write(workflowPath, workflow + '# control change\n');
  const changedWorkflow = f.commit();
  runCiGate(f, pushEvent(event.CANDIDATE_SHA, changedWorkflow), controlBlocked, { source: 'BASE' });
});
