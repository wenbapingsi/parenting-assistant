import { startBackgroundWorker } from './start.js';
import type { JobHandler } from './worker.js';

const shutdown = new AbortController();
const stop = () => {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  // A stalled driver/socket can outlive the handler drain. Recovery uses the persisted lease.
  setTimeout(() => process.exit(1), 10000).unref();
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
try {
  // Register each approved business handler here when its workflow is enabled.
  const handlers = new Map<string, JobHandler>();
  const status = await startBackgroundWorker({
    env: process.env,
    handlers,
    signal: shutdown.signal,
  });
  process.stdout.write('worker ' + status + '\n');
} catch {
  process.stderr.write('worker unavailable\n');
  process.exitCode = 1;
} finally {
  process.removeListener('SIGTERM', stop);
  process.removeListener('SIGINT', stop);
}
