import { evaluateStaticReadiness, loadConfig } from '@parenting-assistant/config';
import { createJsonLogger, toSafeLogRecord } from '@parenting-assistant/observability';

const config = loadConfig();
const staticReadiness = evaluateStaticReadiness(config);
const readiness = {
  ready: false,
  checks: [
    ...staticReadiness.checks,
    {
      name: 'worker_runtime_composition',
      ready: false,
      code: 'WORKER_COMPOSITION_MISSING',
    },
  ],
} as const;
const logger = createJsonLogger();

if (!readiness.ready) {
  logger.error(
    toSafeLogRecord({
      event: 'worker.not_ready',
      status: 'failed',
      errorCode: readiness.checks.find((check) => !check.ready)?.code ?? 'READINESS_FAILED',
    }),
  );
  process.exitCode = 1;
} else {
  logger.info(toSafeLogRecord({ event: 'worker.started', status: 'ready' }));
}

const stop = (): void => {
  logger.info(toSafeLogRecord({ event: 'worker.stopped', status: 'ok' }));
};

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
