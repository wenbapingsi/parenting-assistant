export type ChannelErrorCode =
  | 'INVALID_SIGNATURE'
  | 'REPLAY_WINDOW_EXCEEDED'
  | 'INVALID_INBOUND_PAYLOAD'
  | 'INVALID_OUTBOUND_PAYLOAD'
  | 'UNSUPPORTED_INBOUND_EVENT'
  | 'MOCK_ADAPTER_FORBIDDEN'
  | 'UNVERIFIED_PRODUCTION_ADAPTER'
  | 'CHANNEL_ADAPTER_ROUTE_MISMATCH'
  | 'CHANNEL_CAPABILITY_UNSUPPORTED'
  | 'CHANNEL_SEND_IDEMPOTENCY_UNAVAILABLE'
  | 'INBOUND_EVENT_CONFLICT'
  | 'OUTBOUND_MESSAGE_CONFLICT'
  | 'INVALID_DELIVERY_LEASE'
  | 'CHANNEL_SEND_ABORTED';

export class ChannelError extends Error {
  readonly code: ChannelErrorCode;

  constructor(code: ChannelErrorCode, message: string) {
    super(message);
    this.name = 'ChannelError';
    this.code = code;
  }
}
