// The supervisor retains the transfer cutoff and backup settings. The child gets a queue login only.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, URL } from 'node:url';
import { verifyWorkerTransferCutoff } from './planned-host-transfer.mjs';

async function main([mode, target, schema, config, ...extra]) {
  const env = Object.fromEntries(
    [
      'PA_WORKER_ENABLED',
      'PA_WORKER_DATABASE',
      'PA_WORKER_DATABASE_URL',
      'PA_WORKER_SCHEMA',
      'PA_WORKER_ROLE',
      'PA_REPORT_REVIEW_SOCKET',
    ]
      .filter((k) => process.env[k] !== undefined)
      .map((k) => [k, process.env[k]]),
  );
  if (env.PA_WORKER_ENABLED !== 'true' || !env.PA_REPORT_REVIEW_SOCKET) {
    process.stdout.write(
      env.PA_WORKER_ENABLED === 'true' ? 'worker no_handlers\n' : 'worker disabled\n',
    );
    return;
  }
  const actual = new URL(env.PA_WORKER_DATABASE_URL);
  actual.password = '';
  if (
    actual.href !== target ||
    schema !== env.PA_WORKER_SCHEMA ||
    extra.length ||
    !['deployment', 'transfer'].includes(mode) ||
    (mode === 'transfer') !== Boolean(config)
  )
    throw new Error('worker target mismatch');
  const push = process.env.NODE_ENV === 'test' && process.env.PA_REPORT_REVIEW_PUSH_MOCK === 'true';
  if (push && mode !== 'transfer') throw new Error('push needs an independently verified cutoff');
  let pushCutoffFingerprint;
  if (mode === 'transfer') {
    pushCutoffFingerprint = await verifyWorkerTransferCutoff(
      config,
      process.env.PA_HOST_TRANSFER_CUTOFF,
      {
        databaseUrl: env.PA_WORKER_DATABASE_URL,
        schema,
      },
    ).catch(() => {
      process.stderr.write('worker cutoff unavailable\n');
      process.exitCode = 1;
    });
    if (!pushCutoffFingerprint) return;
  }
  if (push) {
    env.NODE_ENV = 'test';
    env.PA_REPORT_REVIEW_PUSH_MOCK = 'true';
  }
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../apps/worker/dist/index.js', import.meta.url))],
    { env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] },
  );
  const stop = () => child.kill('SIGTERM');
  child.once('message', (request) => {
    if (request === 'authorize')
      child.send(push ? [target, schema, pushCutoffFingerprint] : [target, schema], (err) => {
        if (err) stop();
      });
    else stop();
  });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    const [code] = await once(child, 'exit');
    process.exitCode = code ?? 1;
  } finally {
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
  }
}
main(process.argv.slice(2)).catch(() => {
  process.stderr.write('worker unavailable\n');
  process.exitCode = 1;
});
