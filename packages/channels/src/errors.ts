export type ChannelErrorCode =
  | 'INVALID_SIGNATURE'
  | 'REPLAY_WINDOW_EXCEEDED'
  | 'INVALID_INBOUND_PAYLOAD'
  | 'INVALID_OUTBOUND_PAYLOAD'
  | 'UNSUPPORTED_INBOUND_EVENT'
  | 'MOCK_ADAPTER_FORBIDDEN'
  | 'UNVERIFIED_PRODUCTION_ADAPTER'
  | 'INBOUND_EVENT_CONFLICT'
  | 'OUTBOUND_MESSAGE_CONFLICT'
  | 'INVALID_DELIVERY_LEASE';

export class ChannelError extends Error {
  readonly code: ChannelErrorCode;

  constructor(code: ChannelErrorCode, message: string) {
    super(message);
    this.name = 'ChannelError';
    this.code = code;
  }
}
