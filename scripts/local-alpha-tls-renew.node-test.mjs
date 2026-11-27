import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { LocalAlphaTlsRenewError, runLocalAlphaTlsRenewCommand } from './local-alpha-tls-renew.mjs';

function outputBuffer() {
  let value = '';
  return Object.freeze({ output: { write: (chunk) => void (value += chunk) }, value: () => value });
}

test('package exposes the explicit renewal command and includes its tests in the full check', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(
    packageJson.scripts['alpha:tls:renew'],
    'fnm exec --using=24.18.0 node scripts/local-alpha-tls-renew.mjs',
  );
  assert.equal(
    packageJson.scripts['check:alpha-tls'],
    'node --test scripts/local-alpha-tls-renew.node-test.mjs',
  );
  assert.match(packageJson.scripts.check, /npm run check:alpha-tls/u);
});

test('keeps a certificate with at least seven days remaining without touching the port or files', async () => {
  const calls = [];
  const now = new Date('2026-10-09T00:00:00.000Z');
  const output = outputBuffer();
  await runLocalAlphaTlsRenewCommand(
    [],
    {},
    {
      now: () => now,
      inspect: async () => ({ validToMs: now.getTime() + 8 * 24 * 60 * 60 * 1_000 }),
      assertPortFree: async () => void calls.push('port'),
      renew: async () => {
        calls.push('renew');
        return { validToMs: 0 };
      },
    },
    output.output,
  );
  assert.deepEqual(calls, []);
  assert.match(output.value(), /无需续签/u);
});

test('upgrades a current IP-only certificate for passkey sign-in on localhost', async () => {
  const calls = [];
  const now = new Date('2026-10-09T00:00:00.000Z');
  await runLocalAlphaTlsRenewCommand(
    [],
    {},
    {
      now: () => now,
      inspect: async () => ({ validToMs: now.getTime() + 30 * 86_400_000, coversLocalhost: false }),
      assertPortFree: async () => void calls.push('port'),
      renew: async () => {
        calls.push('renew');
        return { validToMs: now.getTime() + 365 * 86_400_000 };
      },
    },
    outputBuffer().output,
  );
  assert.deepEqual(calls, ['port', 'renew']);
});

test('renews an expired certificate only after confirming the Alpha port is free', async () => {
  const calls = [];
  const now = new Date('2026-10-09T00:00:00.000Z');
  const output = outputBuffer();
  await runLocalAlphaTlsRenewCommand(
    [],
    { PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/alpha-secrets' },
    {
      now: () => now,
      inspect: async (root) => {
        calls.push(`inspect:${root}`);
        return { validToMs: now.getTime() - 1 };
      },
      assertPortFree: async () => void calls.push('port'),
      renew: async (root) => {
        calls.push(`renew:${root}`);
        return { validToMs: Date.parse('2027-10-09T00:00:00.000Z') };
      },
    },
    output.output,
  );
  assert.deepEqual(calls, [
    'inspect:/private/alpha-secrets',
    'port',
    'renew:/private/alpha-secrets',
  ]);
  assert.match(output.value(), /数据库、proof、provider 配置和家庭资料均未改变/u);
});

test('does not renew while the Alpha service is using the certificate', async () => {
  const now = new Date('2026-10-09T00:00:00.000Z');
  let renewed = false;
  await assert.rejects(
    runLocalAlphaTlsRenewCommand(
      [],
      {},
      {
        now: () => now,
        inspect: async () => ({ validToMs: now.getTime() - 1 }),
        assertPortFree: async () => {
          throw new LocalAlphaTlsRenewError('ALPHA_TLS_RENEW_SERVICE_RUNNING', 'service running');
        },
        renew: async () => {
          renewed = true;
          return { validToMs: 0 };
        },
      },
      outputBuffer().output,
    ),
    (error) =>
      error instanceof LocalAlphaTlsRenewError && error.code === 'ALPHA_TLS_RENEW_SERVICE_RUNNING',
  );
  assert.equal(renewed, false);
});

test('implementation generates a bounded loopback certificate and keeps explicit rollback copies', async () => {
  const source = await readFile('scripts/local-alpha-tls-renew.mjs', 'utf8');
  assert.match(source, /'-days',\s*'365'/u);
  assert.match(source, /'subjectAltName=IP:127\.0\.0\.1,DNS:localhost'/u);
  assert.match(source, /'basicConstraints=critical,CA:FALSE'/u);
  assert.match(source, /copyFile\(certificatePath, backupCertificate/u);
  assert.match(source, /restoreTlsPair/u);
  assert.doesNotMatch(source, /rm\(|--volumes|database-url/u);
});
