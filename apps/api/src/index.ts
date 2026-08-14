import { loadConfig } from '@parenting-assistant/config';

import { buildApp } from './app.js';

const config = loadConfig();
const app = await buildApp({ config });

const stop = async (): Promise<void> => {
  await app.close();
};

process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());

try {
  await app.listen({ host: '0.0.0.0', port: config.PORT });
} catch {
  process.exitCode = 1;
  await stop();
}
