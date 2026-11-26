import type { LocalPilotPrincipal } from '../session-codec.js';
import { PilotApiError } from '../http/errors.js';
import { UUID_V7_PATTERN } from '../http/request.js';
import type { ValidLocalPilotAppComposition } from './composition.js';

export async function deriveLocalPilotRequestId(
  composition: ValidLocalPilotAppComposition,
  principal: LocalPilotPrincipal,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<string> {
  let requestId: string;
  try {
    signal.throwIfAborted();
    requestId = await composition.requestIdDeriver.derive(principal, idempotencyKey);
    signal.throwIfAborted();
  } catch {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  if (!UUID_V7_PATTERN.test(requestId) || requestId === idempotencyKey) {
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  return requestId;
}
