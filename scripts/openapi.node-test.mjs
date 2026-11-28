import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL, URL } from 'node:url';
import ts from 'typescript';
import { generateFiles, syncFiles } from './openapi.mjs';

test('the same offline export covers the kernels and type-checks representative client calls', async (t) => {
  const files = await generateFiles();
  const draft = JSON.parse(files['openapi.json']);
  const snapshot = JSON.parse(
    await readFile(
      new URL('../apps/pilot-api/src/fixtures/pilot-kernel-routes.json', import.meta.url),
      'utf8',
    ),
  );
  const expected = [
    ...new Set([
      ...snapshot.alpha.map(([route]) => route),
      ...snapshot.syntheticHttps,
      ...snapshot.pilot,
    ]),
  ]
    .map((route) => route.replace(' /pilot/', ' /').replace(/\/:([\w]+)/gu, '/{$1}'))
    .sort();
  const actual = Object.entries(draft.paths)
    .flatMap(([path, ops]) => Object.keys(ops).map((method) => method.toUpperCase() + ' ' + path))
    .sort();
  assert.deepEqual(actual, expected);
  const lookup = draft.paths['/v1/book-catalog:lookup'].post;
  assert.deepEqual(lookup['x-required-features'], ['admin']);
  assert.equal(lookup.requestBody.required, true);
  assert.ok(!lookup.parameters.some((parameter) => parameter.in === 'path'));
  const ageRange =
    draft.paths['/v1/books'].post.requestBody.content['application/json'].schema.properties.book
      .properties.recommendedAge;
  assert.deepEqual(ageRange.properties.minimumMonths.type, ['integer', 'null']);
  assert.deepEqual(
    draft.paths['/v1/private-turns'].post.responses[201].content['application/json'].schema.anyOf
      .length,
    2,
  );

  const dir = await mkdtemp(join(tmpdir(), 'pa-openapi-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const directory = pathToFileURL(dir + '/');
  await syncFiles(directory, files, 'generate');
  await syncFiles(directory, files, 'check');
  const sample = join(dir, 'client-check.ts');
  await writeFile(
    sample,
    `
    import type { components, paths } from './client.js';
    type Session = paths['/v1/auth/session']['get']['responses'][200]['content']['application/json'];
    type Pdf = paths['/v1/asq3-reports/{id}/source']['get']['responses'][200]['content']['application/pdf'];
    type Lookup = paths['/v1/book-catalog:lookup']['post']['requestBody']['content']['application/json']['query'];
    export const byTitle: Lookup = { title: 'example', locale: 'zh' };
    // @ts-expect-error An identifier or title is required for lookup.
    export const emptyLookup: Lookup = { locale: 'zh' };
    type WriteHeaders = paths['/v1/books']['post']['parameters']['header'];
    export const csrf = (session: Session): string => session.csrfToken;
    export const readPdf = (file: Pdf): Promise<ArrayBuffer> => file.arrayBuffer();
    export const headers: WriteHeaders = { 'X-CSRF-Token': 'value', 'Idempotency-Key': 'value' };
    // @ts-expect-error A write needs the CSRF token.
    export const missingCsrf: WriteHeaders = { 'Idempotency-Key': 'value' };
    // @ts-expect-error Unknown server codes must not become accepted client enum values.
    export const wrongCode: components['schemas']['PilotErrorCode'] = 'made_up_error';
    // @ts-expect-error An error has a different shape from a successful response.
    export const invalidStatus = (session: Session): string => session.code;
  `,
  );
  const program = ts.createProgram([sample], {
    strict: true,
    noEmit: true,
    types: [],
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
  });
  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  assert.deepEqual(diagnostics, []);

  await writeFile(new URL('client.d.ts', directory), 'stale');
  await assert.rejects(syncFiles(directory, files, 'check'), /client\.d\.ts/u);
  assert.equal(await readFile(new URL('client.d.ts', directory), 'utf8'), 'stale');
  await rm(new URL('openapi.json', directory));
  await rm(new URL('client.d.ts', directory));
  await syncFiles(directory, files, 'check');
  for (const name of Object.keys(files)) {
    await assert.rejects(
      syncFiles(directory, { ...files, [name]: 'changed' }, 'check'),
      /contract changed/u,
    );
  }
});
