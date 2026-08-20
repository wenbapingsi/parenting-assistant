import { loadConfig } from '@parenting-assistant/config';

import { buildDemoApp, DEMO_HOST } from './app.js';

try {
  const config = loadConfig();
  const app = await buildDemoApp({ config });
  const stop = async (): Promise<void> => {
    try {
      await app.close();
    } catch {
      process.stderr.write('Local synthetic demo shutdown failed\n');
      process.exitCode = 1;
    }
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
  await app.listen({ host: DEMO_HOST, port: config.PORT });
  process.stdout.write(`本地合成体验台：http://${DEMO_HOST}:${config.PORT}\n`);
  process.stdout.write('仅限合成数据，请勿输入真实家庭资料\n');
} catch {
  process.stderr.write('Local synthetic demo failed to start\n');
  process.exitCode = 1;
}
