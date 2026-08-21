import process from 'node:process';

import { loadMockChannelConfig } from './config.js';
import { LocalMockChannelService } from './service.js';

let stopping = false;

try {
  const config = loadMockChannelConfig();
  const service = new LocalMockChannelService(config);

  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    process.stdout.write('LOCAL_MOCK_CHANNEL_STOPPING\n');
    void service.close().then(
      () => {
        process.stdout.write('LOCAL_MOCK_CHANNEL_STOPPED\n');
      },
      () => {
        process.exitCode = 1;
        process.stderr.write('LOCAL_MOCK_CHANNEL_STOP_FAILED\n');
      },
    );
  };

  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await service.start();
  if (stopping) {
    await service.close();
  } else {
    process.stdout.write('LOCAL_MOCK_CHANNEL_READY\n');
  }
} catch {
  if (!stopping) {
    process.exitCode = 1;
    process.stderr.write('LOCAL_MOCK_CHANNEL_START_FAILED\n');
  }
}
