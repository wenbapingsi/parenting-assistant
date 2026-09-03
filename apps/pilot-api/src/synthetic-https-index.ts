import { startLocalPilotSyntheticHttpsService } from './synthetic-https-service.js';

const STARTUP_FAILURE = 'LOCAL_PILOT_SYNTHETIC_HTTPS_STARTUP_FAILED\n';
const SHUTDOWN_FAILURE = 'LOCAL_PILOT_SYNTHETIC_HTTPS_SHUTDOWN_FAILED\n';

let shutdownRequested = false;
let shutdownPromise: Promise<void> | undefined;
let service: Awaited<ReturnType<typeof startLocalPilotSyntheticHttpsService>> | undefined;

const requestShutdown = (): void => {
  shutdownRequested = true;
  if (service !== undefined) void shutdown();
};

process.on('SIGTERM', requestShutdown);
process.on('SIGINT', requestShutdown);

try {
  service = await startLocalPilotSyntheticHttpsService();
  if (shutdownRequested) await shutdown();
} catch {
  process.removeListener('SIGTERM', requestShutdown);
  process.removeListener('SIGINT', requestShutdown);
  process.stderr.write(STARTUP_FAILURE);
  process.exitCode = 1;
}

function shutdown(): Promise<void> {
  if (shutdownPromise !== undefined) return shutdownPromise;
  shutdownPromise = (async () => {
    try {
      await service?.close();
    } catch {
      process.stderr.write(SHUTDOWN_FAILURE);
      process.exitCode = 1;
    } finally {
      process.removeListener('SIGTERM', requestShutdown);
      process.removeListener('SIGINT', requestShutdown);
    }
  })();
  return shutdownPromise;
}
