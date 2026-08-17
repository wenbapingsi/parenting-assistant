import { z } from 'zod';

import { OpaqueIdSchema, UtcTimestampSchema } from './primitives.js';

export const CHANNEL_CONTRACT_SCHEMA_VERSION = '1' as const;

export const CHANNEL_INBOUND_KINDS = ['text', 'voice', 'image', 'file', 'link', 'event'] as const;
export const CHANNEL_OUTBOUND_KINDS = ['text', 'voice', 'image', 'link'] as const;

export const ChannelInboundKindSchema = z.enum(CHANNEL_INBOUND_KINDS);
export const ChannelOutboundKindSchema = z.enum(CHANNEL_OUTBOUND_KINDS);
export type ChannelInboundKind = z.infer<typeof ChannelInboundKindSchema>;
export type ChannelOutboundKind = z.infer<typeof ChannelOutboundKindSchema>;

export const ChannelNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/, 'Expected a lowercase channel identifier');

export const ChannelExternalIdSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value === value.trim(), 'External IDs must not have surrounding whitespace')
  .refine(
    (value) =>
      [...value].every((character) => {
        const codePoint = character.codePointAt(0);
        return codePoint !== undefined && codePoint > 31 && codePoint !== 127;
      }),
    'External IDs must not contain control characters',
  );

const StableChannelInternalIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z][a-z0-9]*_[a-f0-9]{32}$/, 'Expected a stable internal channel ID');

/** Persistent adapters use UUIDv7; the deterministic in-memory reference uses stable digest IDs. */
export const ChannelInternalIdSchema = z.union([OpaqueIdSchema, StableChannelInternalIdSchema]);

const uniqueKinds = <Value extends string>(values: readonly Value[]): boolean =>
  new Set(values).size === values.length;

export const ChannelCapabilitiesSchema = z
  .object({
    inbound: z
      .array(ChannelInboundKindSchema)
      .min(1)
      .max(CHANNEL_INBOUND_KINDS.length)
      .refine(uniqueKinds, 'Inbound capabilities must not contain duplicates'),
    outbound: z
      .array(ChannelOutboundKindSchema)
      .min(1)
      .max(CHANNEL_OUTBOUND_KINDS.length)
      .refine(uniqueKinds, 'Outbound capabilities must not contain duplicates'),
    supportsAsyncReply: z.boolean(),
    supportsDeliveryReceipt: z.boolean(),
    supportsIdempotentSend: z.boolean(),
    maxPayloadBytes: z
      .number()
      .int()
      .min(1)
      .max(100 * 1024 * 1024),
    activeWindowPolicy: z.string().trim().min(1).max(500),
  })
  .strict();

export type ChannelCapabilities = z.infer<typeof ChannelCapabilitiesSchema>;

export const AuthenticatedMetadataSchema = z
  .record(z.string().min(1).max(128), z.string().max(2_048))
  .superRefine((metadata, context) => {
    if (Object.keys(metadata).length > 64) {
      context.addIssue({
        code: 'too_big',
        origin: 'object',
        maximum: 64,
        inclusive: true,
        message: 'Authenticated metadata may contain at most 64 entries',
      });
    }
  });

export const InboundMediaSchema = z
  .object({
    externalMediaId: ChannelExternalIdSchema,
    mimeType: z
      .string()
      .max(255)
      .regex(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/)
      .optional(),
    size: z
      .number()
      .int()
      .min(0)
      .max(1024 * 1024 * 1024)
      .optional(),
  })
  .strict();

/** Preserve the authenticated body separately; this function defines downstream text identity. */
export function normalizeChannelText(text: string): string {
  return text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
}

export const AuthenticatedChannelTextSchema = z
  .string()
  .min(1)
  .max(100_000)
  .refine((value) => value.trim().length > 0, 'Authenticated text must not be blank')
  .refine((value) => !value.includes('\u0000'), 'Authenticated text must not contain NUL');

export const NormalizedChannelTextSchema = z
  .string()
  .min(1)
  .max(100_000)
  .refine((value) => value === normalizeChannelText(value), 'Text is not canonically normalized');

const inboundBaseShape = {
  schemaVersion: z.literal(CHANNEL_CONTRACT_SCHEMA_VERSION),
  channel: ChannelNameSchema,
  adapterId: ChannelNameSchema,
  accountId: ChannelExternalIdSchema,
  externalEventId: ChannelExternalIdSchema,
  externalUserId: ChannelExternalIdSchema,
  receivedAt: UtcTimestampSchema,
  occurredAt: UtcTimestampSchema.optional(),
  authenticatedMetadata: AuthenticatedMetadataSchema,
};

const TextInboundChannelEventSchema = z
  .object({
    ...inboundBaseShape,
    kind: z.literal('text'),
    text: AuthenticatedChannelTextSchema,
    normalizedText: NormalizedChannelTextSchema,
  })
  .strict();

const LinkInboundChannelEventSchema = z
  .object({
    ...inboundBaseShape,
    kind: z.literal('link'),
    url: z.url().max(4_096),
  })
  .strict();

const VoiceInboundChannelEventSchema = z
  .object({
    ...inboundBaseShape,
    kind: z.literal('voice'),
    media: InboundMediaSchema,
  })
  .strict();

const ImageInboundChannelEventSchema = z
  .object({
    ...inboundBaseShape,
    kind: z.literal('image'),
    media: InboundMediaSchema,
  })
  .strict();

const FileInboundChannelEventSchema = z
  .object({
    ...inboundBaseShape,
    kind: z.literal('file'),
    media: InboundMediaSchema,
  })
  .strict();

const LifecycleInboundChannelEventSchema = z
  .object({
    ...inboundBaseShape,
    kind: z.literal('event'),
    eventName: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[a-z][a-z0-9._-]*$/),
  })
  .strict();

export const InboundChannelEventSchema = z
  .discriminatedUnion('kind', [
    TextInboundChannelEventSchema,
    VoiceInboundChannelEventSchema,
    ImageInboundChannelEventSchema,
    FileInboundChannelEventSchema,
    LinkInboundChannelEventSchema,
    LifecycleInboundChannelEventSchema,
  ])
  .superRefine((event, context) => {
    if (event.kind === 'text' && event.normalizedText !== normalizeChannelText(event.text)) {
      context.addIssue({
        code: 'custom',
        path: ['normalizedText'],
        message: 'normalizedText must be derived from authenticated text',
      });
    }
  });

export const StandardInboundEventSchema = InboundChannelEventSchema;
export type StandardInboundEvent = z.infer<typeof StandardInboundEventSchema>;
/** Backward-compatible name for the canonical, versioned standard event. */
export type InboundChannelEvent = StandardInboundEvent;
export type StandardTextInboundEvent = Extract<StandardInboundEvent, { readonly kind: 'text' }>;
export type StandardMediaInboundEvent = Extract<
  StandardInboundEvent,
  { readonly kind: 'voice' | 'image' | 'file' }
>;
export type StandardLinkInboundEvent = Extract<StandardInboundEvent, { readonly kind: 'link' }>;
export type StandardChannelLifecycleEvent = Extract<
  StandardInboundEvent,
  { readonly kind: 'event' }
>;

export const StandardTextInboundEventSchema = TextInboundChannelEventSchema.superRefine(
  (event, context) => {
    if (event.normalizedText !== normalizeChannelText(event.text)) {
      context.addIssue({
        code: 'custom',
        path: ['normalizedText'],
        message: 'normalizedText must be derived from authenticated text',
      });
    }
  },
);

const outboundBaseShape = {
  outboundMessageId: ChannelInternalIdSchema,
  idempotencyKey: z
    .string()
    .min(16)
    .max(256)
    .regex(/^[a-zA-Z0-9._:-]+$/),
  accountId: ChannelExternalIdSchema,
  externalUserId: ChannelExternalIdSchema,
  kind: ChannelOutboundKindSchema,
  text: z.string().min(1).max(100_000).optional(),
};

export const OutboundSendRequestSchema = z
  .object(outboundBaseShape)
  .strict()
  .superRefine((request, context) => {
    if (request.kind === 'text' && request.text === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['text'],
        message: 'Text outbound messages require text content',
      });
    }
  });

export type OutboundSendRequest = z.infer<typeof OutboundSendRequestSchema>;

const ChannelErrorCodeSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Z][A-Z0-9_]*$/);

export const ChannelSendResultSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('sent'),
      externalMessageId: ChannelExternalIdSchema,
      delivered: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal('retryable_failure'),
      // A retryable result is an effect claim, not merely an error category.
      // Adapters may emit it only when the mapped channel response proves that
      // the send was not accepted and therefore produced no external effect.
      effect: z.literal('not_accepted'),
      errorCode: ChannelErrorCodeSchema,
      retryAfterMs: z
        .number()
        .int()
        .min(0)
        .max(24 * 60 * 60 * 1_000)
        .optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal('permanent_failure'),
      errorCode: ChannelErrorCodeSchema,
    })
    .strict(),
]);

export type ChannelSendResult = z.infer<typeof ChannelSendResultSchema>;

export const ChannelMessageReceivedEventSchema = z
  .object({
    id: ChannelInternalIdSchema,
    type: z.literal('channel.message.received.v1'),
    payload: z
      .object({
        inboundEventId: ChannelInternalIdSchema,
        messageId: ChannelInternalIdSchema,
      })
      .strict(),
  })
  .strict();

export type ChannelMessageReceivedEvent = z.infer<typeof ChannelMessageReceivedEventSchema>;

export const OutboundMessageRequestedEventSchema = z
  .object({
    id: ChannelInternalIdSchema,
    type: z.literal('outbound.message.requested.v1'),
    payload: z.object({ outboundMessageId: ChannelInternalIdSchema }).strict(),
  })
  .strict();

export type OutboundMessageRequestedEvent = z.infer<typeof OutboundMessageRequestedEventSchema>;
