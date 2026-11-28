import assert from 'node:assert/strict';
import test from 'node:test';
import { URL } from 'node:url';

import Fastify from 'fastify';
import { createRequestLoggingOptions } from '../apps/pilot-api/dist/http/request-logging.js';
import { registerWebPasskeys } from '../apps/pilot-api/dist/routes/web-passkeys.js';
import { applyHttpContract, httpComponents } from './openapi-http.mjs';

function operation(method, path) {
  const requestBody = path.endsWith('/verify')
    ? {
        content: {
          'application/json': { schema: { properties: { credential: { type: 'object' } } } },
        },
      }
    : undefined;
  return applyHttpContract({ responses: {}, requestBody }, method, '/v1/' + path);
}

function headers(operation) {
  return (operation.parameters ?? []).map(
    (param) => httpComponents.parameters[param.$ref.split('/').at(-1)].name,
  );
}

test('WebAuthn registration options describe the actual HTTP response and browser cookie', async () => {
  const app = Fastify();
  const origin = new URL('https://family.invalid');
  registerWebPasskeys(
    app,
    {
      webPasskey: async (action) => {
        assert.equal(action, 'claim');
        return { accountId: '01877777-7777-7777-8777-777777777777' };
      },
    },
    origin,
  );
  try {
    const path = 'auth/passkeys/registration/options';
    const declared = operation('POST', path);
    const result = await app.inject({
      method: 'POST',
      url: '/pilot/v1/' + path,
      headers: { host: origin.host },
      payload: { claimCode: 'A'.repeat(43) },
    });
    const body = result.json();
    assert.equal(result.statusCode, 200);
    const success = declared.responses[result.statusCode];
    const schema = success.content['application/json'].schema;
    assert.deepEqual(Object.keys(body).sort(), [...schema.required].sort());
    for (const key of schema.properties.options.required)
      assert.ok(Object.hasOwn(body.options, key));
    assert.ok(success.headers['Set-Cookie']);
    assert.match(result.headers['set-cookie'], /__Host-pa_passkey_browser_/u);
    assert.deepEqual(declared.security, []);
    const registration = operation('POST', 'auth/passkeys/registration/verify');
    const reissue = operation('POST', 'auth/passkeys/reissue/verify');
    assert.ok(
      registration.responses[201].content['application/json'].schema.required.includes(
        'recoveryCode',
      ),
    );
    assert.deepEqual(reissue.responses[200].content['application/json'].schema.required, [
      'recoveryCode',
    ]);
    const responseFields = (operation) =>
      operation.requestBody.content['application/json'].schema.properties.credential.allOf[1]
        .properties.response.required;
    assert.ok(
      responseFields(operation('POST', 'auth/passkeys/authentication/verify')).includes(
        'userHandle',
      ),
    );
    assert.ok(!responseFields(reissue).includes('userHandle'));
    assert.deepEqual(reissue.security, [{ webSession: [] }]);
    assert.deepEqual(headers(reissue), ['X-CSRF-Token']);
  } finally {
    await app.close();
  }
});

test('resource reads, updates and idempotent creation expose their distinct request headers', () => {
  const get = operation('GET', 'books');
  assert.deepEqual(get.security, [{ webSession: [] }]);
  assert.deepEqual(headers(get), []);
  assert.deepEqual(headers(operation('POST', 'books/{bookId}/goals')), [
    'X-CSRF-Token',
    'Idempotency-Key',
  ]);
  assert.deepEqual(headers(operation('PATCH', 'books/{bookId}')), ['X-CSRF-Token']);
  assert.deepEqual(headers(operation('POST', 'auth/passkeys/authentication/options')), []);
  assert.match(operation('POST', 'books').parameters.at(-1).$ref, /MatchingIdempotencyKey$/u);
  assert.match(operation('POST', 'asq3-reports').parameters.at(-1).$ref, /\/IdempotencyKey$/u);
});

test('originals are downloads with exact media types while validation errors remain JSON', () => {
  for (const [path, mediaTypes] of [
    ['asq3-reports/{id}/source', ['application/pdf', 'image/jpeg', 'image/png']],
    ['health-exams/{id}/source', ['application/pdf', 'image/jpeg', 'image/png']],
    [
      'admin/knowledge-sources/{versionId}/source',
      ['application/pdf', 'text/markdown', 'text/plain'],
    ],
  ]) {
    const notFound = { $ref: '#/components/responses/PilotError' };
    const result = applyHttpContract({ responses: { 404: notFound } }, 'GET', '/v1/' + path);
    assert.deepEqual(Object.keys(result.responses[200].content).sort(), mediaTypes);
    assert.equal(result.responses[200].content['application/pdf'].schema.format, 'binary');
    assert.equal(result.responses[404], notFound);
  }
});

test('declares both business and pre-routing errors, including the router-only 414', async () => {
  const constraint = {
    name: 'profile',
    storage: () => new Map(),
    deriveConstraint(request, _ctx, done) {
      if (request.headers['x-simulate-routing-failure']) done(new Error('Test router failure'));
      else done(null, 'test');
    },
  };
  const app = Fastify({
    ...createRequestLoggingOptions(undefined, 'silent'),
    routerOptions: { constraints: { profile: constraint } },
  });
  app.get('/v1/books/:id', { constraints: { profile: 'test' } }, async () => 'ok');
  try {
    const declared = operation('GET', 'books/{id}').responses;
    assert.equal(operation('GET', 'books').responses[414], undefined);
    for (const [url, status, routerSchema] of [
      ['/v1/books/%ZZ', 400, 'RouterBadUrl'],
      ['/v1/books/' + 'a'.repeat(101), 414, 'RouterParamTooLong'],
      ['/v1/books/example', 500, 'RouterInternalError'],
    ]) {
      const result = await app.inject({
        url,
        headers: status === 500 ? { 'x-simulate-routing-failure': '1' } : {},
      });
      assert.equal(result.statusCode, status);
      const response = httpComponents.responses[declared[status].$ref.split('/').at(-1)];
      const schema = response.content['application/json'].schema;
      const routerRef = { $ref: '#/components/schemas/' + routerSchema };
      if (status === 414) assert.deepEqual(schema, routerRef);
      else assert.deepEqual(schema.oneOf, [{ $ref: '#/components/schemas/PilotError' }, routerRef]);
      const match = httpComponents.schemas[routerSchema];
      const body = result.json();
      assert.deepEqual(Object.keys(body).sort(), [...match.required].sort());
      assert.equal(body.code, match.properties.code.const);
      assert.equal(body.statusCode, match.properties.statusCode.const);
      assert.equal(body.error, match.properties.error.const);
      assert.ok(body.requestId);
    }
  } finally {
    await app.close();
  }
});
