import { loadConfig } from '@parenting-assistant/config';
import { createJsonLogger, toSafeLogRecord } from '@parenting-assistant/observability';

import {
  createLocalDurableApiComposition,
  type LocalDurableApiComposition,
} from './local-durable-composition.js';

const logger = createJsonLogger();
let composition: LocalDurableApiComposition | undefined;
let closePromise: Promise<void> | undefined;
let stopRequested = false;
const listenController = new AbortController();

const stop = (): Promise<void> => {
  stopRequested = true;
  listenController.abort();
  if (composition === undefined) return Promise.resolve();
  closePromise ??= (async () => {
    try {
      await composition?.close();
      logger.info(toSafeLogRecord({ event: 'local_durable.api.stopped', status: 'ok' }));
    } catch {
      process.exitCode = 1;
      logger.error(
        toSafeLogRecord({
          event: 'local_durable.api.stop_failed',
          status: 'failed',
          errorCode: 'LOCAL_DURABLE_CLOSE_FAILED',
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
  composition = await createLocalDurableApiComposition({ config });
  if (stopRequested) await stop();
  else {
    await composition.app.listen({
      host: composition.host,
      port: composition.port,
      signal: listenController.signal,
    });
    if (stopRequested) await stop();
    else logger.info(toSafeLogRecord({ event: 'local_durable.api.started', status: 'ready' }));
  }
} catch {
  if (!stopRequested) {
    process.exitCode = 1;
    logger.error(
      toSafeLogRecord({
        event: 'local_durable.api.start_failed',
        status: 'failed',
        errorCode: 'LOCAL_DURABLE_API_START_FAILED',
      }),
    );
  }
  await stop();
}
