import { describe, expect, it, vi } from 'vitest';

import {
  settleAndCloseLocalDurableServer,
  type LocalDurableClosableServer,
} from './local-durable-server-lifecycle.js';

describe('local durable health server lifecycle', () => {
  it('waits for an in-flight listen before closing the newly listening server', async () => {
    let resolveListen: (() => void) | undefined;
    const listenPromise = new Promise<void>((resolve) => {
      resolveListen = resolve;
    });
    const { server, close } = mutableServer();

    const closing = settleAndCloseLocalDurableServer(server, listenPromise);
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();

    server.listening = true;
    resolveListen?.();
    await closing;
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes nothing when listen failed before the server became active', async () => {
    const { server, close } = mutableServer();
    await expect(
      settleAndCloseLocalDurableServer(server, Promise.reject(new Error('bind failed'))),
    ).resolves.toBeUndefined();
    expect(close).not.toHaveBeenCalled();
  });
});

function mutableServer(): Readonly<{
  server: LocalDurableClosableServer & { listening: boolean };
  close: ReturnType<typeof vi.fn>;
}> {
  const close = vi.fn((callback: (error?: Error) => void) => callback());
  return { server: { listening: false, close }, close };
}
