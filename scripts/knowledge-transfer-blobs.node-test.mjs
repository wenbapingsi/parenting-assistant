import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { NodeAes256GcmKeyringFieldProtector } from '@parenting-assistant/db';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';

import { openKnowledgeDraftStage } from './knowledge-draft-stage.mjs';
import { readKnowledgeBytes, writeKnowledgeBytes } from './knowledge-transfer-blobs.mjs';

function keyring(keyByte) {
  return new NodeAes256GcmKeyringFieldProtector({
    keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, keyByte) }],
    activeKeyId: 'test',
    fingerprintKeyId: 'test',
  });
}

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pa-knowledge-transfer-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  const dir = join(root, 'objects');
  await mkdir(dir, { mode: 0o700 });
  const store = await LocalFsBlobStore.open(dir, {
    backendId: 'knowledge-test',
    namespaceId: randomUUID(),
  });
  const protector = keyring(24);
  t.after(() => protector.dispose());
  return {
    root,
    store,
    protector,
    identity: { catalogId: randomUUID(), originalId: randomUUID(), kind: 'original' },
  };
}

test('originals and encrypted catalogs round-trip at their maximum sizes through exact-version PAF2 objects', async (t) => {
  const { store, protector, identity } = await fixture(t);
  for (const [kind, size] of [
    ['original', 8 * 1024 * 1024],
    ['catalog', 4 * 1024 * 1024],
  ]) {
    const input = Buffer.alloc(size, 111);
    input.write('synthetic reference material');
    input[input.length - 1] = 7;
    const coordinates = { ...identity, kind };
    const ref = await writeKnowledgeBytes(store, protector, coordinates, input);
    assert.equal(ref.byteLength, size);
    assert.equal(ref.parts.length, size / (512 * 1024));
    for (const part of ref.parts) assert.equal(part.format, 'PAF2');
    const encrypted = Buffer.from(await store.read(ref.parts[0]));
    assert.equal(encrypted.includes('synthetic reference material'), false);
    assert.equal(JSON.stringify(ref).includes(identity.catalogId), false);
    const restored = await readKnowledgeBytes(
      store,
      protector,
      coordinates,
      JSON.parse(JSON.stringify(ref)),
    );
    assert.deepEqual(restored, input);
    assert.equal(input[0], 115);
    await assert.rejects(
      writeKnowledgeBytes(store, protector, coordinates, Buffer.alloc(size + 1)),
    );
  }
});

test('reader authenticates catalog, original, purpose, order, total size and exact version', async (t) => {
  const { store, protector, identity } = await fixture(t);
  const input = Buffer.alloc(1024 * 1024, 12);
  const ref = await writeKnowledgeBytes(store, protector, identity, input);
  const read = (coordinates, record) => readKnowledgeBytes(store, protector, coordinates, record);
  for (const changed of [
    { catalogId: randomUUID() },
    { originalId: randomUUID() },
    { kind: 'catalog' },
  ]) {
    await assert.rejects(read({ ...identity, ...changed }, ref));
  }
  for (const changed of [
    { parts: ref.parts.toReversed() },
    { parts: [ref.parts[0], ref.parts[0]] },
    { parts: [ref.parts[0]] },
    { byteLength: ref.byteLength - 1 },
    { byteLength: ref.byteLength / 2, parts: [ref.parts[0]] },
    { parts: [{ ...ref.parts[0], namespaceId: randomUUID() }, ref.parts[1]] },
    { parts: [{ ...ref.parts[0], version: randomUUID() }, ref.parts[1]] },
    { parts: [{ ...ref.parts[0], sha256: 'a'.repeat(64) }, ref.parts[1]] },
    { parts: [{ ...ref.parts[0], unexpected: true }, ref.parts[1]] },
  ]) {
    await assert.rejects(read(identity, { ...ref, ...changed }));
  }
  const wrong = keyring(25);
  try {
    await assert.rejects(readKnowledgeBytes(store, wrong, identity, ref));
  } finally {
    wrong.dispose();
  }
  await assert.rejects(writeKnowledgeBytes(store, protector, identity, Buffer.alloc(0)));
});

test('copies under the same identity cannot be spliced into a different original', async (t) => {
  const { store, protector, identity } = await fixture(t);
  const a = Buffer.alloc(512 * 1024 + 1, 3);
  const b = Buffer.alloc(a.length, 5);
  const first = await writeKnowledgeBytes(store, protector, identity, a);
  const second = await writeKnowledgeBytes(store, protector, identity, b);
  await assert.rejects(
    readKnowledgeBytes(store, protector, identity, {
      byteLength: a.length,
      parts: [first.parts[0], second.parts[1]],
    }),
    /knowledge-transfer-invalid/u,
  );
});

test('forward transfer authenticates the exact-version readback before issuing a receipt', async (t) => {
  const { store, protector, identity } = await fixture(t);
  const original = Buffer.from('ONE');
  const old = await writeKnowledgeBytes(store, protector, identity, original);
  const wrongReadback = {
    binding: store.binding,
    prepare: (...args) => store.prepare(...args),
    put: (...args) => store.put(...args),
    read: () => store.read(old.parts[0]),
  };
  await assert.rejects(
    writeKnowledgeBytes(wrongReadback, protector, identity, Buffer.from('TWO')),
    /knowledge-transfer-invalid/u,
  );
});

test('after a lost draft commit reply the next writer retains registered parts and removes only unregistered parts', async (t) => {
  const { root, store, protector } = await fixture(t);
  const identity = {
    catalogId: store.binding.namespaceId,
    originalId: randomUUID(),
    kind: 'original',
  };
  const content = Buffer.alloc(512 * 1024 + 1, 67);
  const committed = await (
    await openKnowledgeDraftStage(root, store)
  ).storeOriginal(protector, identity, content);
  const live = new Set(committed.parts.map((ref) => ref.key));
  const database = {
    async query(_sql, [catalog, backend, key]) {
      assert.equal(catalog, store.binding.namespaceId);
      assert.equal(backend, store.binding.backendId);
      return { rowCount: Number(live.has(key)) };
    },
  };
  const interrupted = await openKnowledgeDraftStage(root, store);
  await assert.rejects(
    interrupted.recover({
      query: async () => {
        throw new Error('fixture-db-offline');
      },
    }),
  );
  assert.equal((await readdir(join(root, '.draft-work'))).includes('parts.json'), true);
  await interrupted.recover(database);
  assert.deepEqual(await readKnowledgeBytes(store, protector, identity, committed), content);

  const aborted = await interrupted.storeOriginal(
    protector,
    { ...identity, originalId: randomUUID() },
    content,
  );
  const restarted = await openKnowledgeDraftStage(root, store);
  await restarted.recover(database);
  await restarted.recover(database);
  assert.deepEqual(await readdir(root), ['objects']);
  assert.deepEqual(await readKnowledgeBytes(store, protector, identity, committed), content);
  for (const part of aborted.parts) await assert.rejects(store.read(part), { code: 'not_found' });
  assert.equal((await readdir(join(root, 'objects'))).length, committed.parts.length);
});
