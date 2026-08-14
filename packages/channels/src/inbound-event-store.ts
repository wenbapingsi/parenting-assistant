import {
  ChannelMessageReceivedEventSchema,
  StandardTextInboundEventSchema,
  type ChannelMessageReceivedEvent,
  type StandardTextInboundEvent,
} from './contracts.js';
import { ChannelError } from './errors.js';
import { stableDigest, stableId } from './stable-id.js';

export interface StoredInboundEvent {
  readonly id: string;
  readonly schemaVersion: '1';
  readonly channel: string;
  readonly adapterId: string;
  readonly accountId: string;
  readonly externalEventId: string;
  readonly externalUserId: string;
  readonly kind: 'text';
  readonly receivedAt: string;
  readonly occurredAt?: string;
  readonly messageId: string;
  readonly contentSha256: string;
  readonly persistedAt: string;
}

/** Message content is intentionally separate from event and queue records. */
export interface AuthorizedInboundMessage {
  readonly id: string;
  readonly inboundEventId: string;
  readonly channel: string;
  readonly accountId: string;
  readonly externalUserId: string;
  readonly kind: 'text';
  readonly text: string;
  readonly normalizedText: string;
  readonly createdAt: string;
}

export interface InboundMessageAccessScope {
  readonly channel: string;
  readonly accountId: string;
  readonly externalUserId: string;
}

export type MinimalInboundOutboxJob = ChannelMessageReceivedEvent;

export interface PersistInboundResult {
  readonly duplicate: boolean;
  readonly inboundEventId: string;
  readonly messageId: string;
  readonly outboxJob: MinimalInboundOutboxJob;
}

interface StoredInboundState {
  readonly fingerprint: string;
  readonly event: StoredInboundEvent;
  readonly message: AuthorizedInboundMessage;
  readonly outboxJob: MinimalInboundOutboxJob;
}

export interface InMemoryInboundEventStoreOptions {
  readonly now?: () => Date;
}

export interface InboundEventStore {
  persistTextEvent(event: StandardTextInboundEvent): PersistInboundResult;
  getEvent(inboundEventId: string): StoredInboundEvent | undefined;
  readAuthorizedMessage(
    messageId: string,
    scope: InboundMessageAccessScope,
  ): AuthorizedInboundMessage | undefined;
  getOutboxJob(jobId: string): MinimalInboundOutboxJob | undefined;
  listOutboxJobs(): readonly MinimalInboundOutboxJob[];
  readonly eventCount: number;
  readonly messageCount: number;
  readonly outboxJobCount: number;
}

/**
 * Synchronous map updates model the unique constraints of a transactional repository:
 * one external event, one authorized message, and one outbox job commit together.
 */
export class InMemoryInboundEventStore implements InboundEventStore {
  readonly #byDedupeKey = new Map<string, StoredInboundState>();
  readonly #events = new Map<string, StoredInboundEvent>();
  readonly #messages = new Map<string, AuthorizedInboundMessage>();
  readonly #outboxJobs = new Map<string, MinimalInboundOutboxJob>();
  readonly #now: () => Date;

  constructor(options: InMemoryInboundEventStoreOptions = {}) {
    this.#now = options.now ?? (() => new Date());
  }

  persistTextEvent(event: StandardTextInboundEvent): PersistInboundResult {
    const parsed = StandardTextInboundEventSchema.safeParse(event);
    if (!parsed.success) {
      throw new ChannelError(
        'INVALID_INBOUND_PAYLOAD',
        'Inbound event does not satisfy the shared channel contract',
      );
    }
    const canonicalEvent = parsed.data;
    const dedupeKey = stableDigest(
      'channel-inbound-event-dedupe-v1',
      canonicalEvent.channel,
      canonicalEvent.accountId,
      canonicalEvent.externalEventId,
    );
    const fingerprint = inboundFingerprint(canonicalEvent);
    const prior = this.#byDedupeKey.get(dedupeKey);

    if (prior !== undefined) {
      if (prior.fingerprint !== fingerprint) {
        throw new ChannelError(
          'INBOUND_EVENT_CONFLICT',
          'The external event identifier was reused with different authenticated content',
        );
      }
      return freezePersistResult(true, prior.event.id, prior.message.id, prior.outboxJob);
    }

    const persistedAt = validNow(this.#now).toISOString();
    const eventId = stableId('inevt', 'channel-inbound-event-id-v1', dedupeKey);
    const messageId = stableId('msg', 'channel-inbound-message-id-v1', dedupeKey);
    const outboxJobId = stableId('outbox', 'channel-inbound-outbox-id-v1', dedupeKey);

    const storedEvent: StoredInboundEvent = Object.freeze({
      id: eventId,
      schemaVersion: '1',
      channel: canonicalEvent.channel,
      adapterId: canonicalEvent.adapterId,
      accountId: canonicalEvent.accountId,
      externalEventId: canonicalEvent.externalEventId,
      externalUserId: canonicalEvent.externalUserId,
      kind: 'text',
      receivedAt: canonicalEvent.receivedAt,
      ...(canonicalEvent.occurredAt === undefined ? {} : { occurredAt: canonicalEvent.occurredAt }),
      messageId,
      contentSha256: stableDigest('channel-inbound-content-v1', canonicalEvent.text),
      persistedAt,
    });
    const message: AuthorizedInboundMessage = Object.freeze({
      id: messageId,
      inboundEventId: eventId,
      channel: canonicalEvent.channel,
      accountId: canonicalEvent.accountId,
      externalUserId: canonicalEvent.externalUserId,
      kind: 'text',
      text: canonicalEvent.text,
      normalizedText: canonicalEvent.normalizedText,
      createdAt: persistedAt,
    });
    const outboxJob = ChannelMessageReceivedEventSchema.parse({
      id: outboxJobId,
      type: 'channel.message.received.v1',
      payload: { inboundEventId: eventId, messageId },
    });
    Object.freeze(outboxJob.payload);
    Object.freeze(outboxJob);

    const state: StoredInboundState = Object.freeze({
      fingerprint,
      event: storedEvent,
      message,
      outboxJob,
    });
    this.#byDedupeKey.set(dedupeKey, state);
    this.#events.set(eventId, storedEvent);
    this.#messages.set(messageId, message);
    this.#outboxJobs.set(outboxJobId, outboxJob);

    return freezePersistResult(false, eventId, messageId, outboxJob);
  }

  getEvent(inboundEventId: string): StoredInboundEvent | undefined {
    const event = this.#events.get(inboundEventId);
    return event === undefined ? undefined : { ...event };
  }

  /** Returns no value when the caller's channel-identity scope does not match. */
  readAuthorizedMessage(
    messageId: string,
    scope: InboundMessageAccessScope,
  ): AuthorizedInboundMessage | undefined {
    const message = this.#messages.get(messageId);
    if (
      message === undefined ||
      message.channel !== scope.channel ||
      message.accountId !== scope.accountId ||
      message.externalUserId !== scope.externalUserId
    ) {
      return undefined;
    }
    return { ...message };
  }

  getOutboxJob(jobId: string): MinimalInboundOutboxJob | undefined {
    const job = this.#outboxJobs.get(jobId);
    return job === undefined ? undefined : cloneInboundJob(job);
  }

  listOutboxJobs(): readonly MinimalInboundOutboxJob[] {
    return [...this.#outboxJobs.values()].map(cloneInboundJob);
  }

  get eventCount(): number {
    return this.#events.size;
  }

  get messageCount(): number {
    return this.#messages.size;
  }

  get outboxJobCount(): number {
    return this.#outboxJobs.size;
  }
}

function inboundFingerprint(event: StandardTextInboundEvent): string {
  return stableDigest(
    'channel-inbound-fingerprint-v1',
    event.channel,
    event.accountId,
    event.externalEventId,
    event.externalUserId,
    event.kind,
    event.text,
    event.occurredAt ?? '',
  );
}

function freezePersistResult(
  duplicate: boolean,
  inboundEventId: string,
  messageId: string,
  outboxJob: MinimalInboundOutboxJob,
): PersistInboundResult {
  return Object.freeze({
    duplicate,
    inboundEventId,
    messageId,
    outboxJob: cloneInboundJob(outboxJob),
  });
}

function cloneInboundJob(job: MinimalInboundOutboxJob): MinimalInboundOutboxJob {
  return {
    ...job,
    payload: { ...job.payload },
  };
}

function validNow(now: () => Date): Date {
  const value = now();
  if (Number.isNaN(value.valueOf())) {
    throw new TypeError('Clock returned an invalid date');
  }
  return value;
}
