import { loadConfig, parseServerConfig } from '@parenting-assistant/config';

import { SameHostRedeploymentError } from './same-host-redeployment.js';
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
  const config = loadConfig();
  service = await startLocalPilotRealTextAlphaHttpsService({ config });
  const { publicOrigin } = parseServerConfig(config);
  process.stdout.write(`Web UI: ${publicOrigin}\n`);
} catch (error) {
  const code =
    error instanceof SameHostRedeploymentError
      ? error.code
      : 'LOCAL_REAL_TEXT_ALPHA_STARTUP_FAILED';
  process.stderr.write(code + '\n');
  process.exitCode = 1;
}
