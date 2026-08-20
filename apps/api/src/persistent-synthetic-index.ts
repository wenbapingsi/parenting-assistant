import { loadConfig } from '@parenting-assistant/config';
import { createJsonLogger, toSafeLogRecord } from '@parenting-assistant/observability';

import {
  createPersistentSyntheticApiComposition,
  type PersistentSyntheticApiComposition,
} from './persistent-synthetic-composition.js';

const logger = createJsonLogger();
let composition: PersistentSyntheticApiComposition | undefined;
let closePromise: Promise<void> | undefined;
let stopRequested = false;

const stop = (): Promise<void> => {
  stopRequested = true;
  if (composition === undefined) return Promise.resolve();
  closePromise ??= (async () => {
    try {
      await composition?.close();
      logger.info(toSafeLogRecord({ event: 'persistent_synthetic.api.stopped', status: 'ok' }));
    } catch {
      process.exitCode = 1;
      logger.error(
        toSafeLogRecord({
          event: 'persistent_synthetic.api.stop_failed',
          status: 'failed',
          errorCode: 'PERSISTENT_SYNTHETIC_CLOSE_FAILED',
        }),
      );
    }
  })();
  return closePromise;
};

process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());

try {
  const config = loadConfig();
  composition = await createPersistentSyntheticApiComposition({ config });
  if (stopRequested) {
    await stop();
  } else {
    await composition.app.listen({ host: composition.host, port: composition.port });
    if (stopRequested) {
      await stop();
    } else {
      logger.info(toSafeLogRecord({ event: 'persistent_synthetic.api.started', status: 'ready' }));
    }
  }
} catch {
  process.exitCode = 1;
  logger.error(
    toSafeLogRecord({
      event: 'persistent_synthetic.api.start_failed',
      status: 'failed',
      errorCode: 'PERSISTENT_SYNTHETIC_API_START_FAILED',
    }),
  );
  await stop();
}
