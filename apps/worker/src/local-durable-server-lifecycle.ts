export interface LocalDurableClosableServer {
  readonly listening: boolean;
  close(callback: (error?: Error) => void): void;
}

/**
 * Linearizes shutdown with an in-flight `listen()` call. Waiting for the
 * listen promise prevents a signal received during bind from being followed by
 * a newly listening server after shutdown has already completed.
 */
export async function settleAndCloseLocalDurableServer(
  server: LocalDurableClosableServer,
  listenPromise: Promise<void> | undefined,
): Promise<void> {
  if (listenPromise !== undefined) await listenPromise.catch(() => undefined);
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}
