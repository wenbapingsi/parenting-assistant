import assert from 'node:assert/strict';
import { cp, link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { treeDigest } from './planned-host-transfer.mjs';

async function roots(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-transfer-tree-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const a = join(root, 'source');
  const b = join(root, 'candidate');
  await mkdir(a, { mode: 0o700 });
  return { a, b };
}

test('copy preserves portable inventory including hidden engine settings, records and empty directories', async (t) => {
  const { a, b } = await roots(t);
  await mkdir(join(a, 'workspace'), { mode: 0o700 });
  await writeFile(join(a, '.env'), 'synthetic');
  await cp(a, b, { recursive: true });
  const expected = await treeDigest(a, { requiredFile: '.env' });
  assert.equal(await treeDigest(b), expected);
  await writeFile(join(b, '.env'), 'different');
  assert.notEqual(await treeDigest(b), expected);
  await rm(join(b, '.env'));
  await assert.rejects(treeDigest(b, { requiredFile: '.env' }), /missing-material/);
});

test('registered report must be present at its exact version, with matching length and digest', async (t) => {
  const { a } = await roots(t);
  await mkdir(join(a, 'object'));
  const path = join(a, 'object', 'version');
  const references = new Map([
    ['object/version', { sha256: createHash('sha256').update('abc').digest('hex'), length: '3' }],
  ]);
  await assert.rejects(treeDigest(a, { references }), /missing-material/);
  await writeFile(path, 'abc');
  await treeDigest(a, { references });
  await writeFile(path, 'cab');
  await assert.rejects(treeDigest(a, { references }), /report-original/);
});

test('source registration rejects extra report files, including stale versions and empty-ledger leftovers', async (t) => {
  const { a } = await roots(t);
  const object = join(a, 'object');
  await mkdir(object);
  await writeFile(join(object, 'current'), 'abc');
  const references = new Map([
    ['object/current', { sha256: createHash('sha256').update('abc').digest('hex'), length: '3' }],
  ]);
  await treeDigest(a, { references });
  await writeFile(join(object, 'previous'), 'old');
  await assert.rejects(treeDigest(a, { references }), /unregistered-report-object/);
  await assert.rejects(treeDigest(a, { references: new Map() }), /unregistered-report-object/);
});

test('storage containing an external link cannot attest as an independent copy', async (t) => {
  const { a, b } = await roots(t);
  await writeFile(b, 'synthetic');
  await symlink(b, join(a, 'link'));
  await assert.rejects(treeDigest(a));
  await rm(join(a, 'link'));
  await link(b, join(a, 'link'));
  await assert.rejects(treeDigest(a), /regular-file/);
});
