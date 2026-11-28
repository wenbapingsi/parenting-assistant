import { chmod, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  createUnixKnowledgeWebReader,
  KNOWLEDGE_WEB_READER_UNAVAILABLE,
} from './knowledge-web-read-socket.js';
import { openLocalAlphaKnowledgeSourceCatalog } from './local-knowledge-source-catalog.js';

it('binds reads in both directions and protects the original size and digest', async () => {
  const tmp = await mkdtemp(join(await realpath(tmpdir()), 'pkread-'));
  const root = join(tmp, 'catalog');
  const file = await openLocalAlphaKnowledgeSourceCatalog({ root });
  const bytes = Buffer.from('synthetic reading sample');
  const draft = await file.createDraft({
    sourceKey: 'sample',
    title: 'Sample',
    sourceType: 'other',
    versionLabel: '1',
    publisher: 'Example',
    fileName: 'sample.txt',
    mimeType: 'text/plain',
    bytes,
    approvedForKnowledge: true,
  });
  const binding = {
    socketPath: join(tmp, 'reader.sock'),
    catalogId: '11111111-1111-4111-8111-111111111111',
    expectedRevision: file.catalogRevision(),
  };
  const catalogBytes = await readFile(join(root, 'catalog.json'));
  let revision = String(binding.expectedRevision);
  let original = bytes;
  const server = createServer((req, res) => {
    expect(req.method).toBe('GET');
    expect(req.headers['x-knowledge-catalog']).toBe(binding.catalogId);
    expect(req.headers['x-knowledge-revision']).toBe(String(binding.expectedRevision));
    const list = req.url === '/v1/catalog';
    if (!list) expect(req.url).toBe('/v1/original/' + draft.versionId);
    const body = list ? catalogBytes : original;
    res.writeHead(200, {
      'content-type': list ? 'application/json' : 'application/octet-stream',
      'content-length': body.length,
      'x-knowledge-catalog': binding.catalogId,
      'x-knowledge-revision': revision,
    });
    res.end(body);
  });
  const failed = { code: KNOWLEDGE_WEB_READER_UNAVAILABLE };
  try {
    await new Promise<void>((ready, reject) =>
      server.once('error', reject).listen(binding.socketPath, ready),
    );
    await chmod(binding.socketPath, 0o600);
    const reader = createUnixKnowledgeWebReader(binding);
    const snapshot = await reader.snapshot();
    expect(snapshot.list()).toEqual(file.list());
    expect((await snapshot.sourceMaterial(draft.versionId)).bytes).toEqual(bytes);
    original = Buffer.from(bytes);
    original[0] = 0;
    await expect(snapshot.sourceMaterial(draft.versionId)).rejects.toMatchObject(failed);
    original = Buffer.concat([bytes, bytes]);
    await expect(snapshot.sourceMaterial(draft.versionId)).rejects.toMatchObject(failed);
    const cancelled = AbortSignal.abort();
    await expect(reader.snapshot(cancelled)).rejects.toMatchObject(failed);
    revision = '5000';
    await expect(reader.snapshot()).rejects.toMatchObject(failed);
    await expect(snapshot.sourceMaterial(draft.versionId)).rejects.toMatchObject(failed);
    revision = String(binding.expectedRevision);
    await chmod(binding.socketPath, 0o660);
    await expect(reader.snapshot()).rejects.toMatchObject(failed);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    file.dispose();
    await rm(tmp, { recursive: true, force: true });
  }
  await expect(createUnixKnowledgeWebReader(binding).snapshot()).rejects.toMatchObject(failed);
});
