import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { runLocalSidecarCompose } from './local-sidecar-compose.mjs';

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

test('default sidecar probes and the web listener preserve their historical addresses', async () => {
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

test('stack startup and diagnostics use the same configured loopback endpoints', async () => {
  const environment = {
    PA_DOCLING_ORIGIN: 'http://[::1]:6502',
    PA_ANYTHINGLLM_ORIGIN: 'http://127.0.0.1:6301',
  };
  const probes = [];
  const starts = [];
  const output = outputBuffer();
  const deps = dependencies({
    anythingllm: async (command, env) => starts.push([command, env.PA_ANYTHINGLLM_ORIGIN]),
    docling: async (command, env) => starts.push([command, env.PA_DOCLING_ORIGIN]),
    probe: async (server) =>
      probeLocalAlphaStackServices(
        {
          probeTcp: async () => 'ready',
          probeHttp: async (url) => {
            probes.push(url);
            return 'ready';
          },
        },
        server,
      ),
  });
  for (const command of ['up', 'status', 'doctor']) {
    await runLocalAlphaStackCommand(command, [], deps, output.output, environment);
  }
  assert.deepEqual(starts, [
    ['up', environment.PA_ANYTHINGLLM_ORIGIN],
    ['up', environment.PA_DOCLING_ORIGIN],
  ]);
  assert.deepEqual(
    probes,
    Array(3).fill(['http://127.0.0.1:6301/api/ping', 'http://[::1]:6502/ready']).flat(),
  );
  assert.ok(output.value().includes('已就绪 · Docling · http://[::1]:6502'));
  assert.ok(output.value().includes('已就绪 · AnythingLLM · http://127.0.0.1:6301'));
  await assert.rejects(
    runLocalAlphaStackCommand('up', [], deps, output.output, {
      ...environment,
      PA_DOCLING_ORIGIN: 'http://0.0.0.0:6502',
    }),
  );
  assert.equal(starts.length, 2);
});

test('Compose replaces only the managed project port with the validated loopback binding', async () => {
  const invocations = [];
  const spawnDocker = (binary, args, options) => {
    const invocation = { binary, args, options, input: '' };
    invocations.push(invocation);
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdin.on('data', (data) => {
      invocation.input += data.toString();
    });
    globalThis.queueMicrotask(() => child.emit('close', 0, null));
    return child;
  };
  for (const [service, origin, binding] of [
    ['docling', 'http://[::1]:6512', '[::1]:6512:5001'],
    ['anythingllm', 'http://127.0.0.1:6311', '127.0.0.1:6311:3001'],
  ]) {
    await runLocalSidecarCompose(service, ['up', service], origin, spawnDocker);
    const invocation = invocations.at(-1);
    assert.equal(invocation.binary, 'docker');
    assert.deepEqual(invocation.args.slice(0, 4), [
      'compose',
      '--project-name',
      `parenting-assistant-local-${service}-v1`,
      '--file',
    ]);
    assert.ok(invocation.args[4].endsWith(`/infra/compose/docker-compose.local-${service}.yml`));
    assert.deepEqual(invocation.args.slice(5), ['--file', '-', 'up', service]);
    assert.equal(
      invocation.input,
      `services:\n  ${service}:\n    ports: !override\n      - '${binding}'\n`,
    );
    assert.equal(invocation.options.shell, false);
    await runLocalSidecarCompose(service, ['down', '--remove-orphans'], origin, spawnDocker);
    assert.deepEqual(invocations.at(-1).args.slice(5), ['down', '--remove-orphans']);
  }
  await runLocalSidecarCompose('docling', ['up', 'docling'], 'http://127.0.0.1:5002', spawnDocker);
  assert.deepEqual(invocations.at(-1).args.slice(5), ['up', 'docling']);
  await assert.rejects(
    runLocalSidecarCompose('docling', ['up'], 'http://0.0.0.0:6512', spawnDocker),
  );
  assert.equal(invocations.length, 5);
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
