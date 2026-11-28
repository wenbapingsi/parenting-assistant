import { PassThrough, Writable } from 'node:stream';

import { LocalPilotRuntimeDatabaseBundle } from '@parenting-assistant/db';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';

import { buildLocalPilotApp } from './app.js';
import { PilotApiError } from './http/errors.js';
import * as requestLogging from './http/request-logging.js';
import { DbBackedLocalPilotProofConsumer, HmacLocalPilotLoginProofCodec } from './login-proof.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';

it('applies the selected log level while preserving the request-summary allowlist', async () => {
  const sink = new PassThrough({ encoding: 'utf8' });
  const app = Fastify(requestLogging.createRequestLoggingOptions(sink, 'warn'));
  app.get('/ok', async () => ({ value: 'private-test-only' }));
  app.get('/denied', async (_request, reply) => reply.status(403).send({}));
  app.get('/failed', async () => {
    throw new Error('private-test-only');
  });
  try {
    for (const url of ['/ok', '/denied', '/failed']) await app.inject({ url });
    const output = sink.read() as string;
    expect(
      output
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { route: string }).route),
    ).toEqual(['/denied', '/failed']);
    expect(output).not.toContain('private-test-only');
  } finally {
    await app.close();
  }
});

it('identifies framework failures before route dispatch in the response and the access log', async () => {
  const sink = new PassThrough({ encoding: 'utf8' });
  const app = Fastify(requestLogging.createRequestLoggingOptions(sink));
  app.addConstraintStrategy({
    name: 'unavailable',
    storage: () => ({ get: () => null, set: () => undefined }),
    deriveConstraint(_req, _context, done?: (error: Error) => void) {
      done?.(new Error('private-constraint-canary'));
    },
  });
  app.get('/constrained', { constraints: { unavailable: 'yes' } }, () => ({ ok: true }));
  try {
    const response = await app.inject({
      method: 'GET',
      url: '/constrained',
      headers: { 'request-id': 'private-client-canary' },
    });
    expect(response.statusCode).toBe(500);
    const body = response.json<{ requestId: string }>();
    expect(body).toEqual({
      error: 'Internal Server Error',
      code: 'internal_error',
      message: 'Unexpected error from async constraint',
      statusCode: 500,
      requestId: expect.stringMatching(/\S/u) as unknown,
    });
    expect(body.requestId).not.toBe('private-client-canary');
    const log = sink.read() as string;
    expect(JSON.parse(log)).toEqual({
      method: 'GET',
      route: 'unmatched',
      statusCode: 500,
      requestId: body.requestId,
      errorCode: 'internal_error',
      responseTime: expect.any(Number) as unknown,
    });
  } finally {
    await app.close();
  }
});

it('logs one allowlisted summary per request without exposing private turn data or diagnostics', async () => {
  const createLoggingOptions = requestLogging.createRequestLoggingOptions;
  let output = '';
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      output += chunk.toString('utf8');
      done();
    },
  });
  const optionsSpy = vi
    .spyOn(requestLogging, 'createRequestLoggingOptions')
    .mockImplementation(() => createLoggingOptions(sink));
  const principal = {
    householdId: '018f2b6c-7a00-7000-8000-111111111111',
    memberId: '018f2b6c-7a00-7000-8000-222222222222',
  };
  const turnId = '018f2b6c-7a00-7000-8000-444444444444';
  const findExact = vi
    .fn()
    .mockResolvedValueOnce({
      ...principal,
      requestId: turnId,
      visibility: 'member_private',
      createdAt: '2026-01-02T03:04:05.000Z',
      request: 'private-question-canary',
      reply: 'private-answer-canary',
    })
    .mockRejectedValueOnce(new Error('private-database-error-canary'))
    .mockRejectedValueOnce(
      // @ts-expect-error Simulate a JavaScript caller supplying an unregistered diagnostic code.
      new PilotApiError(503, 'private_diagnostic_canary', 'private-provider-error-canary'),
    );
  const database = {
    turns: { findExact, store: vi.fn() },
    checkReadiness: vi.fn().mockRejectedValue(new Error('private-probe-canary')),
    dispose: vi.fn(),
  } as unknown as LocalPilotRuntimeDatabaseBundle;
  const brand = vi
    .spyOn(LocalPilotRuntimeDatabaseBundle, 'isRuntimeInstance')
    .mockImplementation((value): value is LocalPilotRuntimeDatabaseBundle => value === database);
  const audience = 'https://127.0.0.1:3443';
  const sessionCodec = new HmacLocalPilotSessionCodec({
    audience,
    signingKey: new Uint8Array(32).fill(1),
  });
  const { sessionToken } = sessionCodec.issue(principal);
  const headers = {
    host: '127.0.0.1:3443',
    origin: audience,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
    'x-request-id': 'private-id-canary',
    'request-id': 'private-id-canary',
    authorization: 'Bearer private-header-canary',
    cookie: `__Host-pa_pilot_session=${sessionToken}; extra=private-cookie-canary`,
  };
  let app: Awaited<ReturnType<typeof buildLocalPilotApp>> | undefined;
  try {
    app = await buildLocalPilotApp({
      audience,
      runtimeDatabase: database,
      sessionCodec,
      requestIdDeriver: new HmacLocalPilotRequestIdDeriver({
        derivationKey: new Uint8Array(32).fill(2),
      }),
      proofConsumer: new DbBackedLocalPilotProofConsumer({
        runtimeDatabase: database,
        codec: new HmacLocalPilotLoginProofCodec({ signingKey: new Uint8Array(32).fill(3) }),
      }),
    });

    const url = `/pilot/v1/private-turns/${turnId}?note=private-query-canary`;
    const success = await app.inject({ method: 'GET', url, headers });
    expect(success.statusCode).toBe(200);
    expect(success.json()).toMatchObject({ reply: 'private-answer-canary' });
    const failed = await app.inject({
      method: 'GET',
      url: url.replace('/pilot/v1/', '/v1/'),
      headers,
    });
    expect(failed.statusCode).toBe(500);
    const unavailable = await app.inject({ method: 'GET', url, headers });
    expect(unavailable.statusCode).toBe(503);
    const denied = await app.inject({
      method: 'POST',
      url: '/pilot/v1/private-turns',
      headers,
      payload: { text: 'private-body-canary' },
    });
    expect(denied.statusCode).toBe(403);
    const missing = await app.inject({ method: 'GET', url: '/v1/private-path-canary', headers });
    expect(missing.statusCode).toBe(404);

    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/auth/sessions',
      headers,
      payload: { extra: 'private-body-canary' },
    });
    expect(invalid.statusCode).toBe(400);
    const errorIds: string[] = [];
    for (const [response, code, message] of [
      [failed, 'internal_error', 'Request failed'],
      [unavailable, 'internal_error', 'Request failed'],
      [denied, 'forbidden', 'Request forbidden'],
      [missing, 'not_found', 'Resource not found'],
      [invalid, 'invalid_request', 'Request rejected'],
    ] as const) {
      const body = response.json<{ requestId: string }>();
      expect(body).toEqual({ code, message, requestId: expect.stringMatching(/\S/u) as unknown });
      errorIds.push(body.requestId);
    }

    const malformedPath = '/pilot/v1/private-turns/%zzprivate-bad-path-canary';
    const tooLongPath = '/pilot/v1/private-turns/' + 'x'.repeat(101) + 'private-long-param-canary';
    for (const [path, statusCode, code, reason] of [
      [malformedPath, 400, 'FST_ERR_BAD_URL', 'is not a valid url component'],
      [tooLongPath, 414, 'FST_ERR_MAX_PARAM_LENGTH', 'is exceeding the max param length'],
    ] as const) {
      const rejected = await app.inject({ method: 'GET', url: path, headers });
      expect(rejected.statusCode).toBe(statusCode);
      expect(rejected.headers['content-type']).toBe('application/json');
      expect(rejected.json()).toEqual({
        error: 'Bad Request',
        code,
        message: `'${path}' ${reason}`,
        statusCode,
        requestId: expect.stringMatching(/\S/u) as unknown,
      });
      errorIds.push(rejected.json<{ requestId: string }>().requestId);
    }

    const probe = await app.inject({
      method: 'GET',
      url: '/readyz',
      headers: { host: headers.host },
    });
    expect(probe.statusCode).toBe(503);
    expect(probe.json()).toEqual({ status: 'unavailable' });

    // Framework lifecycle and plugin diagnostics can bypass route error mapping.
    // Neither a free-form message nor a child logger binding is an access record.
    app.log.info('private-listener-canary');
    app.log
      .child({ member: 'private-child-binding-canary' })
      .error(
        { err: new Error('private-plugin-error-canary'), headers },
        'private-plugin-message-canary',
      );

    const rows = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const template = '/pilot/v1/private-turns/:requestId';
    expect(rows.map(({ method, route, statusCode }) => [method, route, statusCode])).toEqual([
      ['GET', template, 200],
      ['GET', template, 500],
      ['GET', template, 503],
      ['POST', '/pilot/v1/private-turns', 403],
      ['GET', 'unmatched', 404],
      ['POST', '/pilot/v1/auth/sessions', 400],
      ['GET', 'unmatched', 400],
      ['GET', 'unmatched', 414],
      ['GET', '/readyz', 503],
    ]);
    expect(errorIds).toEqual(rows.slice(1, -1).map((row) => row['requestId']));
    const fields = ['method', 'requestId', 'responseTime', 'route', 'statusCode'];
    for (const row of rows) {
      const allowed = row['statusCode'] === 200 ? fields : ['errorCode', ...fields];
      expect(Object.keys(row).sort()).toEqual(allowed);
      expect(row['requestId']).toEqual(expect.any(String));
      expect(row['responseTime']).toEqual(expect.any(Number));
      expect(Number(row['responseTime'])).toBeGreaterThanOrEqual(0);
    }
    expect(new Set(rows.map((row) => row['requestId'])).size).toBe(rows.length);
    expect(rows.map((row) => row['errorCode'])).toEqual([
      undefined,
      'internal_error',
      'internal_error',
      'forbidden',
      'not_found',
      'invalid_request',
      'invalid_request',
      'invalid_request',
      'pilot_unavailable',
    ]);
    expect(output).not.toMatch(/canary/i);
    for (const value of [turnId, principal.memberId, principal.householdId, sessionToken]) {
      expect(output).not.toContain(value);
    }
  } finally {
    await app?.close();
    optionsSpy.mockRestore();
    brand.mockRestore();
  }
});
