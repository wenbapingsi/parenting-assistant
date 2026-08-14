import type { ChannelAdapter, RawInboundRequest } from './contracts.js';
import { ChannelError } from './errors.js';
import type { InboundEventStore, PersistInboundResult } from './inbound-event-store.js';

export interface AcceptTextWebhookOptions {
  readonly adapter: ChannelAdapter;
  readonly store: InboundEventStore;
  readonly request: RawInboundRequest;
}

/**
 * Bounded webhook transaction: authenticate, parse the shared event contract, commit
 * the event/message/outbox unit, then return. It never performs model or delivery work.
 */
export async function acceptTextWebhook(
  options: AcceptTextWebhookOptions,
): Promise<PersistInboundResult> {
  const event = await options.adapter.verifyAndNormalizeInbound(options.request);
  if (event.kind !== 'text') {
    throw new ChannelError(
      'UNSUPPORTED_INBOUND_EVENT',
      'This webhook ingress accepts text events only',
    );
  }
  return options.store.persistTextEvent(event);
}
