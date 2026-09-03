export const LOCAL_PILOT_OPERATION_TIMEOUT_MS = 10_000 as const;

export class LocalPilotOperationCancelledError extends Error {
  readonly code = 'LOCAL_PILOT_OPERATION_CANCELLED';

  constructor() {
    super('Local pilot operation was cancelled');
    this.name = 'LocalPilotOperationCancelledError';
  }
}

type AbortEventSource = Readonly<{
  once(event: 'aborted', listener: () => void): unknown;
  off(event: 'aborted', listener: () => void): unknown;
}>;

type CloseEventSource = Readonly<{
  once(event: 'close', listener: () => void): unknown;
  off(event: 'close', listener: () => void): unknown;
}>;

export type LocalPilotOperationScope = Readonly<{
  signal: AbortSignal;
  dispose(): void;
}>;

/**
 * One fixed, host-owned cancellation scope per HTTP operation.
 *
 * No caller-controlled text becomes an AbortSignal reason. Consumers must
 * cooperatively observe the signal; this helper deliberately does not use a
 * detached Promise.race that could let plaintext work escape its authority
 * transaction.
 */
export function beginLocalPilotOperation(
  request: AbortEventSource,
  response: CloseEventSource,
): LocalPilotOperationScope {
  const controller = new AbortController();
  let disposed = false;
  const cancel = () => {
    if (!controller.signal.aborted) {
      controller.abort(new LocalPilotOperationCancelledError());
    }
  };
  request.once('aborted', cancel);
  response.once('close', cancel);
  const timer = setTimeout(cancel, LOCAL_PILOT_OPERATION_TIMEOUT_MS);
  timer.unref();

  return Object.freeze({
    signal: controller.signal,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      request.off('aborted', cancel);
      response.off('close', cancel);
    },
  });
}
