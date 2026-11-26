import process from 'node:process';

import { runLocalRealTextPilotPreflight } from './pilot-preflight.js';

try {
  const [operation, ...extra] = process.argv.slice(2);
  if (operation !== 'pilot-preflight' || extra.length > 0) {
    throw new Error('LOCAL_DURABLE_COMMAND_INVALID');
  }
  const report = runLocalRealTextPilotPreflight();
  process.stdout.write(`${JSON.stringify({ operation, ...report })}\n`);
} catch {
  process.exitCode = 1;
  process.stderr.write('LOCAL_DURABLE_OPERATION_FAILED\n');
}
