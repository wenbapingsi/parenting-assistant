import { LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE } from '@parenting-assistant/config';

import { startLocalPilotRealTextAlphaHttpsService } from './real-text-alpha-https-service.js';

let service: Awaited<ReturnType<typeof startLocalPilotRealTextAlphaHttpsService>> | undefined;
let shutdownPromise: Promise<void> | undefined;

const shutdown = (): Promise<void> => {
  shutdownPromise ??= service?.close() ?? Promise.resolve();
  return shutdownPromise;
};

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

try {
  service = await startLocalPilotRealTextAlphaHttpsService();
  process.stdout.write(
    `Local real-text Alpha listening at ${LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE.audience}\n`,
  );
} catch {
  process.stderr.write('LOCAL_REAL_TEXT_ALPHA_STARTUP_FAILED\n');
  process.exitCode = 1;
}
