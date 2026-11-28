import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  LocalAlphaStackCommandError,
  probeLocalAlphaStackServices,
  runLocalAlphaStackCommand,
} from './local-alpha-stack.mjs';
import {
  LocalRealTextAlphaRunnerError,
  resolveOperatorServerConfig,
} from './local-real-text-alpha.mjs';

function outputBuffer() {
  let value = '';
  return Object.freeze({
    output: { write: (chunk) => void (value += chunk) },
    value: () => value,
  });
}

function services(status = 'ready') {
  return [
    { id: 'alpha_web', label: 'Alpha Web', endpoint: 'https://127.0.0.1:3444', status },
    { id: 'anythingllm', label: 'AnythingLLM', endpoint: 'http://127.0.0.1:3001', status },
    { id: 'docling', label: 'Docling', endpoint: 'http://127.0.0.1:5002', status },
  ];
}

function dependencies(overrides = {}) {
  return {
    anythingllm: async () => undefined,
    docling: async () => undefined,
    alpha: async () => undefined,
    probe: async () => services(),
    ...overrides,
  };
}

test('up starts dependencies before the managed Alpha service and verifies readiness', async () => {
  const calls = [];
  const output = outputBuffer();
  await runLocalAlphaStackCommand(
    'up',
    [],
    dependencies({
      anythingllm: async (command) => void calls.push(`anythingllm:${command}`),
      docling: async (command) => void calls.push(`docling:${command}`),
      alpha: async (command) => void calls.push(`alpha:${command}`),
    }),
    output.output,
  );

  assert.deepEqual(calls, ['anythingllm:up', 'docling:up', 'alpha:up']);
  assert.match(output.value(), /本地真实数据测试栈已就绪/u);
});

test('restart keeps dependencies idempotent and restarts only managed Alpha', async () => {
  const calls = [];
  await runLocalAlphaStackCommand(
    'restart',
    [],
    dependencies({
      anythingllm: async (command) => void calls.push(`anythingllm:${command}`),
      docling: async (command) => void calls.push(`docling:${command}`),
      alpha: async (command) => void calls.push(`alpha:${command}`),
    }),
    outputBuffer().output,
  );
  assert.deepEqual(calls, ['anythingllm:up', 'docling:up', 'alpha:restart']);
});

test('start failure identifies the component and forwards only its fixed safe error', async () => {
  await assert.rejects(
    runLocalAlphaStackCommand(
      'up',
      [],
      dependencies({
        alpha: async () => {
          throw new LocalRealTextAlphaRunnerError(
            'ALPHA_TLS_CERTIFICATE_INVALID',
            '请运行 npm run alpha:tls:renew。',
          );
        },
      }),
      outputBuffer().output,
    ),
    (error) =>
      error instanceof LocalAlphaStackCommandError &&
      error.code === 'LOCAL_ALPHA_STACK_START_INCOMPLETE' &&
      /Alpha Web.*ALPHA_TLS_CERTIFICATE_INVALID.*alpha:tls:renew/u.test(error.message),
  );
});

test('reports the configured browser origin separately from fixed probes and validates before starting', async () => {
  const environment = {
    PA_WEB_AUTH_ORIGIN: 'https://family.example.test:9443',
    PA_WEB_AUTH_RP_ID: 'family.example.test',
  };
  for (const command of ['up', 'status', 'doctor']) {
    const output = outputBuffer();
    await runLocalAlphaStackCommand(command, [], dependencies(), output.output, environment);
    assert.ok(output.value().includes(environment.PA_WEB_AUTH_ORIGIN));
    assert.ok(!output.value().includes('https://localhost:3444'));
  }
  const incomplete = { PA_WEB_AUTH_ORIGIN: environment.PA_WEB_AUTH_ORIGIN };
  let attemptedStart = false;
  await assert.rejects(
    runLocalAlphaStackCommand(
      'up',
      [],
      dependencies({
        anythingllm: async () => {
          attemptedStart = true;
        },
      }),
      outputBuffer().output,
      incomplete,
    ),
    { code: 'ALPHA_WEB_AUTH_CONFIGURATION_INVALID' },
  );
  assert.equal(attemptedStart, false);
  await runLocalAlphaStackCommand('stop', [], dependencies(), outputBuffer().output, incomplete);
});

test('stop attempts every component in reverse order and reports partial failure', async () => {
  const calls = [];
  await assert.rejects(
    runLocalAlphaStackCommand(
      'stop',
      [],
      dependencies({
        alpha: async (command) => {
          calls.push(`alpha:${command}`);
          throw new Error('failed');
        },
        docling: async (command) => void calls.push(`docling:${command}`),
        anythingllm: async (command) => void calls.push(`anythingllm:${command}`),
      }),
      outputBuffer().output,
    ),
    (error) =>
      error instanceof LocalAlphaStackCommandError &&
      error.code === 'LOCAL_ALPHA_STACK_STOP_INCOMPLETE',
  );
  assert.deepEqual(calls, ['alpha:stop', 'docling:down', 'anythingllm:down']);
});

test('status is diagnostic while doctor requires all three services', async () => {
  const unavailable = services().map((service, index) =>
    index === 1 ? { ...service, status: 'unavailable' } : service,
  );
  const output = outputBuffer();
  await runLocalAlphaStackCommand(
    'status',
    [],
    dependencies({ probe: async () => unavailable }),
    output.output,
  );
  assert.match(output.value(), /不可用 · AnythingLLM/u);
  await assert.rejects(
    runLocalAlphaStackCommand(
      'doctor',
      [],
      dependencies({ probe: async () => unavailable }),
      outputBuffer().output,
    ),
    (error) =>
      error instanceof LocalAlphaStackCommandError &&
      error.code === 'LOCAL_ALPHA_STACK_UNAVAILABLE',
  );
});

test('probes the configured listener independently of the public browser URL', async () => {
  const calls = [];
  const server = resolveOperatorServerConfig({
    PA_LISTEN_HOST: '127.0.0.1',
    PA_LISTEN_PORT: '8455',
    PA_PUBLIC_ORIGIN: 'https://family.example.test',
  });
  const result = await probeLocalAlphaStackServices(
    {
      probeTcp: async (host, port) => {
        calls.push([host, port]);
        return 'ready';
      },
      probeHttp: async () => 'ready',
    },
    server,
  );
  assert.deepEqual(calls, [['127.0.0.1', 8455]]);
  assert.equal(result[0].endpoint, 'https://127.0.0.1:8455');
});

test('fixed probes cannot be redirected to caller-controlled endpoints', async () => {
  const observed = [];
  const result = await probeLocalAlphaStackServices({
    probeTcp: async (host, port) => {
      observed.push(`${host}:${port}`);
      return 'ready';
    },
    probeHttp: async (endpoint) => {
      observed.push(endpoint);
      return 'ready';
    },
  });
  assert.deepEqual(observed, [
    '127.0.0.1:3444',
    'http://127.0.0.1:3001/api/ping',
    'http://127.0.0.1:5002/ready',
  ]);
  assert.deepEqual(
    result.map(({ status }) => status),
    ['ready', 'ready', 'ready'],
  );
});

test('package scripts expose Node 24 stack lifecycle and include its check', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
  for (const command of ['up', 'status', 'doctor', 'restart', 'stop']) {
    assert.match(packageJson.scripts[`alpha:stack:${command}`], /fnm exec --using=24\.18\.0/u);
    assert.match(packageJson.scripts[`alpha:stack:${command}`], new RegExp(` ${command}$`, 'u'));
  }
  assert.equal(
    packageJson.scripts['check:alpha-stack'],
    'node --test scripts/local-alpha-stack.node-test.mjs',
  );
  assert.match(packageJson.scripts.check, /npm run check:alpha-stack/u);
});
