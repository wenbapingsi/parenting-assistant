import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL, URL } from 'node:url';
import ts from 'typescript';
import { collectOpenApiRoutes } from '../apps/pilot-api/dist/openapi-routes.js';
import { asq3DomainResultSchema } from '../apps/pilot-api/dist/routes/asq3-reports.js';
import { createBusinessSchemaRegistry } from './openapi-business-schemas.mjs';
import { buildDocument, generateFiles, syncFiles } from './openapi.mjs';

// Inline only references introduced by factoring. Original references, including error
// responses and security headers, must still compare exactly as published before.
function expandNewSchemas(value, definitions) {
  if (Array.isArray(value)) return value.map((entry) => expandNewSchemas(entry, definitions));
  if (value === null || typeof value !== 'object') return value;
  if (definitions.has(value.$ref)) {
    assert.deepEqual(Object.keys(value), ['$ref']);
    return expandNewSchemas(definitions.get(value.$ref), definitions);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, expandNewSchemas(entry, definitions)]),
  );
}

test('independent schemas with the same fields can evolve separately', () => {
  const registry = createBusinessSchemaRegistry();
  const otherSource = globalThis.structuredClone(asq3DomainResultSchema);
  const declared = registry.copyWithReferences({
    asqDomain: asq3DomainResultSchema,
    otherDomain: otherSource,
  });
  assert.ok(declared.asqDomain.$ref);
  assert.deepEqual(declared.otherDomain, asq3DomainResultSchema);
  otherSource.properties.score.maximum = 100;
  assert.equal(declared.otherDomain.properties.score.maximum, 60);

  // A generator may normalize its copy without touching another export or a live route.
  registry.definitions.get('Asq3DomainResult').properties.score.maximum = 80;
  const next = createBusinessSchemaRegistry();
  assert.equal(next.definitions.size, 0);
  next.copyWithReferences(asq3DomainResultSchema);
  assert.equal(next.definitions.get('Asq3DomainResult').properties.score.maximum, 60);
  assert.equal(asq3DomainResultSchema.properties.score.maximum, 60);
});

test('published paths preserve the complete inline contract and share each report collection or profile', async () => {
  const original = JSON.parse(JSON.stringify(await buildDocument(await collectOpenApiRoutes())));
  const { 'openapi.json': json } = await generateFiles();
  const published = JSON.parse(json);
  const definitions = new Map();
  for (const [name, schema] of Object.entries(published.components.schemas)) {
    if (!Object.hasOwn(original.components.schemas, name)) {
      definitions.set('#/components/schemas/' + name, schema);
    }
  }
  const retainedSchemas = Object.fromEntries(
    Object.entries(published.components.schemas).filter(([name]) =>
      Object.hasOwn(original.components.schemas, name),
    ),
  );
  const expanded = expandNewSchemas(
    {
      ...published,
      components: { ...published.components, schemas: retainedSchemas },
    },
    definitions,
  );
  assert.deepEqual(expanded, original);

  for (const path of [
    '/v1/private-conversations',
    '/v1/private-conversations/{conversationId}/turns',
  ]) {
    const post = published.paths[path].post;
    assert.deepEqual(Object.keys(post.responses[200].content).sort(), [
      'application/json',
      'text/event-stream',
    ]);
    assert.deepEqual(Object.keys(post.responses[201].content), ['application/json']);
    const media = post.responses[200].content['text/event-stream'];
    assert.equal(media['x-decoded-event'].$ref, '#/components/schemas/ConversationStreamEvent');
    assert.match(media.example, /^event: opened\ndata: .*\n\n$/u);
  }
  const events = published.components.schemas.ConversationStreamEvent.oneOf;
  const fields = (name) =>
    events.find((item) => item.properties.event.const === name).properties.data.properties;
  assert.ok(fields('opened').mode.enum.includes('preview_allowed'));
  assert.equal(fields('preview').text.type, 'string');
  assert.ok(fields('replace').reason.enum.includes('provider_fallback'));
  const receipt = published.paths['/v1/private-conversations/turn-receipt'].post;
  assert.ok(receipt.parameters.some((param) => param.$ref?.endsWith('/IdempotencyKey')));
  assert.equal(
    receipt.responses[200].content['application/json'].schema.$ref,
    '#/components/schemas/ConversationTurn',
  );
  for (const [family, name] of [
    ['/v1/asq3-reports', 'Asq3ReportCollection'],
    ['/v1/health-exams', 'HealthExamCollection'],
    ['/v1/child-profile', 'ChildProfileState'],
  ]) {
    const response = original.paths[family].get.responses[200].content['application/json'].schema;
    const ref = published.paths[family].get.responses[200].content['application/json'].schema.$ref;
    assert.ok(definitions.has(ref), family + ' has a shared component');
    assert.equal(ref, '#/components/schemas/' + name);
    let count = 0;
    for (const [path, methods] of Object.entries(original.paths)) {
      if (path !== family && !path.startsWith(family + '/')) continue;
      for (const [method, op] of Object.entries(methods)) {
        for (const [status, entry] of Object.entries(op.responses)) {
          if (!isDeepStrictEqual(entry.content?.['application/json']?.schema, response)) continue;
          assert.deepEqual(
            published.paths[path][method].responses[status].content['application/json'].schema,
            { $ref: ref },
            method + ' ' + path + ' ' + status,
          );
          count++;
        }
      }
    }
    assert.ok(count > 1);
  }

  const ageRange =
    expanded.paths['/v1/books'].post.requestBody.content['application/json'].schema.properties.book
      .properties.recommendedAge;
  assert.deepEqual(ageRange.properties.minimumMonths.type, ['integer', 'null']);
  assert.equal(
    expanded.paths['/v1/private-turns'].post.responses[201].content['application/json'].schema.anyOf
      .length,
    2,
  );
});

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
  assert.deepEqual(
    lookup.responses[502].content['application/json'].schema.properties.reason.enum,
    ['unparseable_response', 'missing_title_source'],
  );
  assert.ok(!lookup.parameters.some((parameter) => parameter.in === 'path'));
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
    type ClientOcr = paths['/v1/documents/client-ocr-preview']['post'];
    type PreviewInput = ClientOcr['requestBody']['content']['application/json'];
    type PreviewResult = ClientOcr['responses'][200]['content']['application/json'];
    export const readPage = (input: PreviewInput): number => input.document.pages[0].number;
    export const evidenceSource = (result: PreviewResult): 'client_ocr' => result.source;
    // @ts-expect-error Only registered preview targets and auto are allowed.
    export const unknownTarget: PreviewInput['targetDocumentType'] = 'arbitrary_report';
    type Session = paths['/v1/auth/session']['get']['responses'][200]['content']['application/json'];
    type Asq = paths['/v1/asq3-reports']['post']['responses'][201]['content']['application/json'];
    type Exam = paths['/v1/health-exams/{id}/confirm']['post']['responses'][200]['content']['application/json'];
    type Profile = paths['/v1/child-profile']['get']['responses'][200]['content']['application/json'];
    export const asqCollection = (value: components['schemas']['Asq3ReportCollection']): Asq => value;
    export const interval = (item: Asq['reports'][number]): number => item.report.questionnaireIntervalMonths;
    export const examDate = (item: Exam['reports'][number]): string => item.exam.examDate;
    export const canEditIdentity = (value: Profile): boolean => value.canEditIdentity;
    // @ts-expect-error A health exam does not have ASQ-3 domain scores.
    export const wrongReport = (item: Exam['reports'][number]) => item.report.domains;
    type SaveAsq = paths['/v1/asq3-reports']['post']['requestBody']['content']['application/json'];
    // @ts-expect-error Reading a report collection does not provide an upload request.
    export const upload = (value: Asq): SaveAsq => value;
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
