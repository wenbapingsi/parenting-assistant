import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { LocalAnythingLlmCommandError, runLocalAnythingLlmCommand } from './local-anythingllm.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const COMPOSE_PATH = 'infra/compose/docker-compose.local-anythingllm.yml';
const PINNED_IMAGE =
  'mintplexlabs/anythingllm@sha256:7c55ad7d9e99ab763e0792d8f38a593f34eb6b0b453134395e4e3417696ae485';

function outputBuffer() {
  let value = '';
  return Object.freeze({
    output: { write: (chunk) => void (value += chunk) },
    value: () => value,
  });
}

function dependencies(overrides = {}) {
  return {
    fetch: async () => new globalThis.Response('{}', { status: 200 }),
    ensureState: async () => undefined,
    runCompose: async () => undefined,
    ...overrides,
  };
}

test('up prepares state, starts only the dedicated service, and checks loopback readiness', async () => {
  const calls = [];
  let prepared = false;
  let readyRequest;
  const output = outputBuffer();
  await runLocalAnythingLlmCommand(
    'up',
    [],
    dependencies({
      ensureState: async () => void (prepared = true),
      runCompose: async (args, origin) => void calls.push([args, origin]),
      fetch: async (url, init) => {
        readyRequest = { url, init };
        return new globalThis.Response('{}', { status: 200 });
      },
    }),
    output.output,
    { PA_ANYTHINGLLM_ORIGIN: 'http://[::1]:6301' },
  );

  assert.equal(prepared, true);
  assert.deepEqual(calls, [
    [['up', '--detach', '--wait', '--wait-timeout', '300', 'anythingllm'], 'http://[::1]:6301'],
  ]);
  assert.equal(readyRequest.url, 'http://[::1]:6301/api/ping');
  assert.equal(readyRequest.init.method, 'GET');
  assert.equal(readyRequest.init.redirect, 'error');
  assert.ok(output.value().includes('http://[::1]:6301'));
});

test('down preserves local data and never requests volume deletion', async () => {
  const calls = [];
  const output = outputBuffer();
  await runLocalAnythingLlmCommand(
    'down',
    [],
    dependencies({ runCompose: async (arguments_) => void calls.push(arguments_) }),
    output.output,
  );
  assert.deepEqual(calls, [['down', '--remove-orphans']]);
  assert.doesNotMatch(calls.flat().join(' '), /(?:--volumes|-v)(?:\s|$)/u);
  assert.match(output.value(), /均已保留/u);
});

test('status and logs remain scoped to the dedicated compose project', async () => {
  const calls = [];
  for (const command of ['status', 'logs']) {
    await runLocalAnythingLlmCommand(
      command,
      [],
      dependencies({ runCompose: async (arguments_) => void calls.push(arguments_) }),
      outputBuffer().output,
    );
  }
  assert.deepEqual(calls, [['ps'], ['logs', '--tail', '200', 'anythingllm']]);
});

test('doctor fails closed when the fixed readiness endpoint is unavailable', async () => {
  await assert.rejects(
    runLocalAnythingLlmCommand(
      'doctor',
      [],
      dependencies({ fetch: async () => new globalThis.Response('{}', { status: 503 }) }),
      outputBuffer().output,
    ),
    (error) =>
      error instanceof LocalAnythingLlmCommandError &&
      error.code === 'LOCAL_ANYTHINGLLM_UNAVAILABLE',
  );
});

test('dedicated compose profile pins the official multi-architecture image and loopback port', async () => {
  const compose = await readFile(resolve(REPOSITORY_ROOT, COMPOSE_PATH), 'utf8');
  assert.match(compose, /^name: parenting-assistant-local-anythingllm-v1$/mu);
  assert.match(compose, new RegExp(`^    image: ${escapeRegExp(PINNED_IMAGE)}$`, 'mu'));
  assert.match(compose, /^ {6}- '127\.0\.0\.1:3001:3001'$/mu);
  assert.match(compose, /^ {6}STORAGE_DIR: \/app\/server\/storage$/mu);
  assert.match(compose, /^ {6}DISABLE_TELEMETRY: 'true'$/mu);
  assert.match(compose, /^ {6}- no-new-privileges:true$/mu);
  assert.match(compose, /^ {6}- ALL$/mu);
  assert.match(compose, /^ {4}restart: 'no'$/mu);
  assert.match(compose, /^ {2}anythingllm-loopback:\n {4}driver: bridge$/mu);
  assert.doesNotMatch(compose, /(?:^|\s)(?:extends|include):/mu);
  assert.doesNotMatch(compose, /(?:^|\s)cap_add:/mu);
  assert.doesNotMatch(compose, /(?:^|\s)(?:API_KEY|TOKEN|PASSWORD|SECRET)(?:\s|:|=)/iu);
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
