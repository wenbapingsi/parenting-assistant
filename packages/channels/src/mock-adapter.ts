import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { TextDecoder } from 'node:util';

import {
  AuthenticatedChannelTextSchema,
  ChannelCapabilitiesSchema,
  ChannelExternalIdSchema,
  ChannelSendResultSchema,
  normalizeChannelText,
  OutboundSendRequestSchema,
  StandardTextInboundEventSchema,
  UtcTimestampSchema,
  type ChannelAdapter,
  type ChannelCapabilities,
  type ChannelSendResult,
  type OutboundSendRequest,
  type RawInboundRequest,
  type StandardInboundEvent,
} from './contracts.js';
import { ChannelError } from './errors.js';

export const MOCK_SIGNATURE_HEADERS = {
  timestamp: 'x-mock-timestamp',
  nonce: 'x-mock-nonce',
  signature: 'x-mock-signature',
} as const;

export interface MockChannelAdapterOptions {
  readonly secret: string;
  readonly accountId?: string;
  readonly adapterId?: string;
  readonly channel?: string;
  readonly replayWindowSeconds?: number;
  readonly maxPayloadBytes?: number;
  readonly now?: () => Date;
  readonly transport?: MockChannelTransport;
}

export interface MockChannelTransport {
  send(
    request: OutboundSendRequest,
    options: Readonly<{ signal: AbortSignal }>,
  ): Promise<ChannelSendResult>;
}

interface MockTextWebhookBody {
  readonly event_id: string;
  readonly account_id: string;
  readonly user_id: string;
  readonly type: 'text';
  readonly text: string;
  readonly sent_at?: string;
}

const MOCK_TEXT_WEBHOOK_KEYS = new Set([
  'event_id',
  'account_id',
  'user_id',
  'type',
  'text',
  'sent_at',
]);

export class MockChannelAdapter implements ChannelAdapter {
  readonly id: string;
  readonly channel: string;
  readonly deployment = { kind: 'mock' } as const;
  readonly capabilities: ChannelCapabilities;

  readonly #secret: string;
  readonly #accountId: string | undefined;
  readonly #replayWindowSeconds: number;
  readonly #now: () => Date;
  readonly #transport: MockChannelTransport;

  constructor(options: MockChannelAdapterOptions) {
    if (options.secret.length < 16) {
      throw new TypeError('Mock webhook secret must contain at least 16 characters');
    }

    const replayWindowSeconds = options.replayWindowSeconds ?? 300;
    if (!Number.isInteger(replayWindowSeconds) || replayWindowSeconds <= 0) {
      throw new TypeError('replayWindowSeconds must be a positive integer');
    }

    const maxPayloadBytes = options.maxPayloadBytes ?? 256 * 1024;
    if (!Number.isInteger(maxPayloadBytes) || maxPayloadBytes <= 0) {
      throw new TypeError('maxPayloadBytes must be a positive integer');
    }

    this.id = options.adapterId ?? 'mock-wechat';
    this.channel = options.channel ?? 'mock-wechat';
    this.#secret = options.secret;
    this.#accountId = options.accountId;
    this.#replayWindowSeconds = replayWindowSeconds;
    this.#now = options.now ?? (() => new Date());
    this.#transport = options.transport ?? new InMemoryMockTransport();
    const capabilities = ChannelCapabilitiesSchema.parse({
      inbound: ['text'],
      outbound: ['text'],
      supportsAsyncReply: true,
      supportsDeliveryReceipt: true,
      supportsIdempotentSend: true,
      maxPayloadBytes,
      activeWindowPolicy: 'mock-always-open',
    });
    Object.freeze(capabilities.inbound);
    Object.freeze(capabilities.outbound);
    this.capabilities = Object.freeze(capabilities);
  }

  async verifyAndNormalizeInbound(request: RawInboundRequest): Promise<StandardInboundEvent> {
    const bodyBytes = toBuffer(request.rawBody);
    if (bodyBytes.byteLength > this.capabilities.maxPayloadBytes) {
      throw new ChannelError('INVALID_INBOUND_PAYLOAD', 'Inbound payload exceeds adapter limit');
    }

    const headers = normalizeHeaders(request.headers);
    const timestamp = requiredHeader(headers, MOCK_SIGNATURE_HEADERS.timestamp);
    const nonce = requiredHeader(headers, MOCK_SIGNATURE_HEADERS.nonce);
    const suppliedSignature = requiredHeader(headers, MOCK_SIGNATURE_HEADERS.signature);

    if (!/^\d{1,13}$/.test(timestamp) || !/^[A-Za-z0-9_-]{1,128}$/.test(nonce)) {
      throw new ChannelError('INVALID_SIGNATURE', 'Invalid mock callback authentication fields');
    }

    const expectedSignature = createMockWebhookSignature(this.#secret, timestamp, nonce, bodyBytes);
    if (!constantTimeHexEqual(expectedSignature, suppliedSignature)) {
      throw new ChannelError('INVALID_SIGNATURE', 'Invalid mock callback signature');
    }

    const receivedAt = request.receivedAt ?? this.#now();
    if (Number.isNaN(receivedAt.valueOf())) {
      throw new ChannelError('INVALID_INBOUND_PAYLOAD', 'Invalid callback receive time');
    }

    const callbackSeconds = Number(timestamp);
    const nowSeconds = Math.floor(receivedAt.valueOf() / 1000);
    if (
      !Number.isSafeInteger(callbackSeconds) ||
      callbackSeconds < nowSeconds - this.#replayWindowSeconds ||
      callbackSeconds > nowSeconds + this.#replayWindowSeconds
    ) {
      throw new ChannelError(
        'REPLAY_WINDOW_EXCEEDED',
        'Mock callback is outside the replay window',
      );
    }

    const payload = parseMockTextPayload(bodyBytes);
    if (this.#accountId !== undefined && payload.account_id !== this.#accountId) {
      throw new ChannelError('INVALID_INBOUND_PAYLOAD', 'Callback account does not match adapter');
    }

    const occurredAt = payload.sent_at;
    const event = StandardTextInboundEventSchema.safeParse({
      schemaVersion: '1',
      channel: this.channel,
      adapterId: this.id,
      accountId: payload.account_id,
      externalEventId: payload.event_id,
      externalUserId: payload.user_id,
      receivedAt: receivedAt.toISOString(),
      ...(occurredAt === undefined ? {} : { occurredAt }),
      kind: 'text',
      text: payload.text,
      normalizedText: normalizeChannelText(payload.text),
      authenticatedMetadata: { signatureAlgorithm: 'hmac-sha256' },
    });
    if (!event.success) {
      throw new ChannelError(
        'INVALID_INBOUND_PAYLOAD',
        'Mock callback could not be normalized to the channel contract',
      );
    }

    return Object.freeze(event.data);
  }

  async send(
    request: OutboundSendRequest,
    options: Readonly<{ signal: AbortSignal }>,
  ): Promise<ChannelSendResult> {
    if (options.signal.aborted) {
      throw new ChannelError('CHANNEL_SEND_ABORTED', 'Mock channel send was aborted');
    }
    const parsed = OutboundSendRequestSchema.safeParse(request);
    if (!parsed.success) {
      return { status: 'permanent_failure', errorCode: 'INVALID_OUTBOUND_PAYLOAD' };
    }
    if (!this.capabilities.outbound.includes(parsed.data.kind)) {
      return { status: 'permanent_failure', errorCode: 'UNSUPPORTED_MESSAGE_TYPE' };
    }
    if (
      parsed.data.text !== undefined &&
      Buffer.byteLength(parsed.data.text) > this.capabilities.maxPayloadBytes
    ) {
      return { status: 'permanent_failure', errorCode: 'PAYLOAD_TOO_LARGE' };
    }
    const result = await this.#transport.send(parsed.data, options);
    if (options.signal.aborted) {
      throw new ChannelError('CHANNEL_SEND_ABORTED', 'Mock channel send was aborted');
    }
    return ChannelSendResultSchema.parse(result);
  }
}

export function createMockWebhookSignature(
  secret: string,
  timestamp: string,
  nonce: string,
  rawBody: string | Uint8Array,
): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.`, 'utf8')
    .update(toBuffer(rawBody))
    .digest('hex');
}

/** Always executes timingSafeEqual over two fixed-size SHA-256 buffers. */
export function constantTimeHexEqual(expectedHex: string, suppliedHex: string): boolean {
  const expected = Buffer.from(expectedHex, 'hex');
  const suppliedIsCanonical = /^[a-fA-F0-9]{64}$/.test(suppliedHex);
  const supplied = suppliedIsCanonical
    ? Buffer.from(suppliedHex, 'hex')
    : Buffer.alloc(expected.byteLength);
  const equal = expected.byteLength === 32 && timingSafeEqual(expected, supplied);
  return suppliedIsCanonical && equal;
}

export const normalizeInboundText = normalizeChannelText;

/**
 * Process-local mock transport with channel-side idempotency semantics. Keep the same
 * instance across worker/adapter restarts in tests to emulate a remote channel ledger.
 */
export class InMemoryMockTransport {
  readonly #terminalResults = new Map<string, ChannelSendResult>();
  readonly #queuedResults: ChannelSendResult[] = [];
  readonly #attempts = new Map<string, number>();
  readonly #businessDeliveries = new Map<string, number>();

  queueResult(result: ChannelSendResult): void {
    this.#queuedResults.push(cloneSendResult(result));
  }

  async send(request: OutboundSendRequest): Promise<ChannelSendResult> {
    this.#attempts.set(request.idempotencyKey, this.getAttemptCount(request.idempotencyKey) + 1);

    const prior = this.#terminalResults.get(request.idempotencyKey);
    if (prior !== undefined) {
      return cloneSendResult(prior);
    }

    const queued = this.#queuedResults.shift();
    const result =
      queued ??
      ({
        status: 'sent',
        externalMessageId: `mock_${shortHash(request.idempotencyKey)}`,
        delivered: true,
      } satisfies ChannelSendResult);

    if (result.status !== 'retryable_failure') {
      this.#terminalResults.set(request.idempotencyKey, cloneSendResult(result));
    }
    if (result.status === 'sent') {
      this.#businessDeliveries.set(
        request.idempotencyKey,
        this.getBusinessDeliveryCount(request.idempotencyKey) + 1,
      );
    }

    return cloneSendResult(result);
  }

  getAttemptCount(idempotencyKey: string): number {
    return this.#attempts.get(idempotencyKey) ?? 0;
  }

  getBusinessDeliveryCount(idempotencyKey: string): number {
    return this.#businessDeliveries.get(idempotencyKey) ?? 0;
  }
}

function parseMockTextPayload(bodyBytes: Buffer): MockTextWebhookBody {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bodyBytes));
  } catch {
    throw new ChannelError('INVALID_INBOUND_PAYLOAD', 'Mock callback body is not valid JSON');
  }

  if (!isObject(parsed)) {
    throw new ChannelError('INVALID_INBOUND_PAYLOAD', 'Mock callback body must be an object');
  }
  if (Object.keys(parsed).some((key) => !MOCK_TEXT_WEBHOOK_KEYS.has(key))) {
    throw new ChannelError('INVALID_INBOUND_PAYLOAD', 'Mock callback body has unknown fields');
  }
  if (parsed['type'] !== 'text') {
    throw new ChannelError(
      'UNSUPPORTED_INBOUND_EVENT',
      'Mock adapter currently normalizes text only',
    );
  }

  const eventId = requiredExternalId(parsed, 'event_id');
  const accountId = requiredExternalId(parsed, 'account_id');
  const userId = requiredExternalId(parsed, 'user_id');
  const text = requiredAuthenticatedText(parsed, 'text');
  const sentAt = optionalUtcTimestamp(parsed, 'sent_at');

  return {
    event_id: eventId,
    account_id: accountId,
    user_id: userId,
    type: 'text',
    text,
    ...(sentAt === undefined ? {} : { sent_at: sentAt }),
  };
}

function normalizeHeaders(
  headers: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string | undefined>> {
  const normalized: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(headers)) {
    normalized[name.toLowerCase()] = value;
  }
  return normalized;
}

function requiredHeader(
  headers: Readonly<Record<string, string | undefined>>,
  name: string,
): string {
  const value = headers[name];
  if (value === undefined || value.length === 0) {
    throw new ChannelError('INVALID_SIGNATURE', `Missing authentication header '${name}'`);
  }
  return value;
}

function requiredExternalId(value: Readonly<Record<string, unknown>>, key: string): string {
  const candidate = value[key];
  const parsed = ChannelExternalIdSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ChannelError('INVALID_INBOUND_PAYLOAD', `Invalid '${key}' field`);
  }
  return parsed.data;
}

function requiredAuthenticatedText(value: Readonly<Record<string, unknown>>, key: string): string {
  const candidate = value[key];
  const parsed = AuthenticatedChannelTextSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ChannelError('INVALID_INBOUND_PAYLOAD', `Invalid '${key}' field`);
  }
  return parsed.data;
}

function optionalUtcTimestamp(
  value: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const candidate = value[key];
  if (candidate === undefined) {
    return undefined;
  }
  const parsed = UtcTimestampSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ChannelError('INVALID_INBOUND_PAYLOAD', "Invalid 'sent_at' field");
  }
  return parsed.data;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toBuffer(value: string | Uint8Array): Buffer {
  return typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
}

function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function cloneSendResult(result: ChannelSendResult): ChannelSendResult {
  return { ...result };
}
