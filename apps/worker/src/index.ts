import type { PushClaimScope } from '@parenting-assistant/db/background-jobs';
import { once } from 'node:events';
import { startBackgroundWorker } from './start.js';
import { reportReminderHandler, reportReviewHandler } from './report-review.js';
import type { JobHandler } from './worker.js';

const shutdown = new AbortController();
const stop = () => {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  setTimeout(() => process.exit(1), 10000).unref();
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
process.once('disconnect', stop);
try {
  const handlers = new Map<string, JobHandler>();
  let target: unknown, schema: unknown;
  let pushClaimScope: PushClaimScope | undefined;
  if (process.env['PA_WORKER_ENABLED'] === 'true' && process.env['PA_REPORT_REVIEW_SOCKET']) {
    if (!process.connected || !process.send) throw new Error('WORKER_AUTHORIZATION_MISSING');
    const authorization = once(process, 'message', {
      signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(10000)]),
    });
    process.send('authorize');
    const [message] = (await authorization) as [unknown];
    const push =
      process.env['NODE_ENV'] === 'test' && process.env['PA_REPORT_REVIEW_PUSH_MOCK'] === 'true';
    if (!Array.isArray(message) || message.length !== (push ? 3 : 2))
      throw new Error('WORKER_AUTHORIZATION_MISSING');
    [target, schema] = message as unknown[];
    if (typeof target !== 'string' || typeof schema !== 'string')
      throw new Error('WORKER_AUTHORIZATION_MISSING');
    const socket = process.env['PA_REPORT_REVIEW_SOCKET'];
    const database = new URL(target);
    handlers.set('report_upload_parse', await reportReviewHandler(socket, database, schema));
    if (push) {
      const fingerprint: unknown = message[2];
      if (typeof fingerprint !== 'string') throw new Error('WORKER_AUTHORIZATION_MISSING');
      const handler = await reportReminderHandler(socket, database, schema, fingerprint);
      pushClaimScope = handler.pushClaimScope;
      handlers.set('report_review_push', handler);
    }
  }
  const status = await startBackgroundWorker({
    env: process.env,
    handlers,
    ...(pushClaimScope && { pushClaimScope }),
    timeoutMs: 120_000,
    signal: shutdown.signal,
    authorizeConsumption: async (binding) => {
      if (!target || !schema) return false;
      const live = new URL(process.env['PA_WORKER_DATABASE_URL'] ?? '');
      live.password = '';
      return (
        live.href === target &&
        binding.schema === schema &&
        live.pathname === '/' + binding.database &&
        decodeURIComponent(live.username) === binding.role
      );
    },
  });
  process.stdout.write('worker ' + status + '\n');
} catch {
  process.stderr.write('worker unavailable\n');
  process.exitCode = 1;
} finally {
  process.removeListener('SIGTERM', stop);
  process.removeListener('SIGINT', stop);
  process.removeListener('disconnect', stop);
  if (process.connected) process.disconnect?.();
}
