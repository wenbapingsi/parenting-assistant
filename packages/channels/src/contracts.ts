import type {
  ChannelCapabilities,
  ChannelSendResult,
  OutboundSendRequest,
  StandardInboundEvent,
} from '@parenting-assistant/contracts';

export {
  AuthenticatedChannelTextSchema,
  CHANNEL_CONTRACT_SCHEMA_VERSION,
  CHANNEL_INBOUND_KINDS,
  CHANNEL_OUTBOUND_KINDS,
  ChannelCapabilitiesSchema,
  ChannelExternalIdSchema,
  ChannelInternalIdSchema,
  ChannelNameSchema,
  ChannelMessageReceivedEventSchema,
  ChannelSendResultSchema,
  InboundChannelEventSchema,
  normalizeChannelText,
  OutboundMessageRequestedEventSchema,
  OutboundSendRequestSchema,
  StandardInboundEventSchema,
  StandardTextInboundEventSchema,
  UtcTimestampSchema,
} from '@parenting-assistant/contracts';

export type {
  ChannelCapabilities,
  ChannelInboundKind,
  ChannelMessageReceivedEvent,
  ChannelOutboundKind,
  ChannelSendResult,
  OutboundMessageRequestedEvent,
  OutboundSendRequest,
  StandardChannelLifecycleEvent,
  StandardInboundEvent,
  StandardLinkInboundEvent,
  StandardMediaInboundEvent,
  StandardTextInboundEvent,
} from '@parenting-assistant/contracts';

export type ProductionVerification =
  | { readonly status: 'unverified' }
  | {
      readonly status: 'verified';
      readonly verificationId: string;
      readonly verifiedAt: string;
    };

export type AdapterDeployment =
  | { readonly kind: 'mock' }
  | {
      readonly kind: 'production';
      readonly verification: ProductionVerification;
    };

/** Raw bytes and selected headers are transport concerns, not the canonical channel event. */
export interface RawInboundRequest {
  readonly rawBody: string | Uint8Array;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly receivedAt?: Date;
}

export interface ChannelAdapter {
  readonly id: string;
  readonly channel: string;
  readonly deployment: AdapterDeployment;
  readonly capabilities: ChannelCapabilities;

  verifyAndNormalizeInbound(request: RawInboundRequest): Promise<StandardInboundEvent>;

  send(request: OutboundSendRequest): Promise<ChannelSendResult>;
}

export type ChannelRuntimeEnvironment = 'development' | 'test' | 'production';
