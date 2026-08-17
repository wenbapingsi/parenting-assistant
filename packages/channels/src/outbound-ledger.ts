import { randomUUID } from 'node:crypto';

import {
  AuthenticatedChannelTextSchema,
  ChannelExternalIdSchema,
  ChannelNameSchema,
  ChannelSendResultSchema,
  OutboundMessageRequestedEventSchema,
  OutboundSendRequestSchema,
  type ChannelAdapter,
  type ChannelOutboundKind,
  type ChannelRuntimeEnvironment,
  type ChannelSendResult,
  type OutboundMessageRequestedEvent,
  type OutboundSendRequest,
} from './contracts.js';
import { ChannelError } from './errors.js';
import { assertChannelAdapterAllowed } from './runtime-policy.js';
import { stableDigest, stableId } from './stable-id.js';

export type OutboundDeliveryStatus =
  'pending' | 'leased' | 'retry_scheduled' | 'sent' | 'permanent_failure';

export interface OutboundLedgerRecord {
  readonly id: string;
  readonly adapterId: string;
  readonly sourceInboundEventId: string;
  readonly replyPurpose: string;
  readonly businessKey: string;
  readonly idempotencyKey: string;
  readonly contentSha256: string;
  readonly status: OutboundDeliveryStatus;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly nextAttemptAt?: string;
  readonly leaseOwner?: string;
  readonly leaseToken?: string;
  readonly leaseExpiresAt?: string;
  readonly externalMessageId?: string;
  readonly lastErrorCode?: string;
}

interface MutableOutboundLedgerRecord {
  id: string;
  adapterId: string;
  sourceInboundEventId: string;
  replyPurpose: string;
  businessKey: string;
  idempotencyKey: string;
  contentSha256: string;
  status: OutboundDeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  createdAt: string;
  updatedAt: string;
  nextAttemptAt?: string;
  leaseOwner?: string;
  leaseToken?: string;
  leaseExpiresAt?: string;
  externalMessageId?: string;
  lastErrorCode?: string;
}

interface AuthorizedOutboundMessage {
  readonly outboundMessageId: string;
  readonly adapterId: string;
  readonly accountId: string;
  readonly externalUserId: string;
  readonly kind: ChannelOutboundKind;
  readonly text?: string;
}

export type MinimalOutboundQueueJob = OutboundMessageRequestedEvent;

export interface EnqueueBusinessReplyInput {
  readonly adapterId: string;
  readonly sourceInboundEventId: string;
  readonly replyPurpose: string;
  readonly accountId: string;
  readonly externalUserId: string;
  readonly kind: ChannelOutboundKind;
  readonly text?: string;
  readonly maxAttempts?: number;
}

export interface EnqueueBusinessReplyResult {
  readonly duplicate: boolean;
  readonly record: OutboundLedgerRecord;
  readonly queueJob: MinimalOutboundQueueJob;
}

export interface DeliveryLease {
  readonly outboundMessageId: string;
  readonly workerId: string;
  readonly token: string;
  readonly expiresAt: string;
  readonly idempotencyKey: string;
}

export interface AcquireDeliveryLeaseOptions {
  readonly workerId: string;
  readonly leaseMs: number;
  readonly now?: Date;
}

export interface InMemoryOutboundLedgerOptions {
  readonly now?: () => Date;
  readonly defaultMaxAttempts?: number;
  readonly baseRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
}

export type DeliveryRunResult =
  | { readonly outcome: 'skipped'; readonly record: OutboundLedgerRecord | undefined }
  | {
      readonly outcome: 'sent' | 'retry_scheduled' | 'permanent_failure';
      readonly record: OutboundLedgerRecord;
      readonly sendResult: ChannelSendResult;
    };

export interface DeliverOutboundJobOptions {
  readonly ledger: OutboundLedger;
  readonly adapter: ChannelAdapter;
  readonly environment: ChannelRuntimeEnvironment;
  readonly job: MinimalOutboundQueueJob;
  readonly workerId: string;
  readonly leaseMs: number;
  readonly signal?: AbortSignal;
  readonly now?: () => Date;
}

export interface OutboundLedger {
  enqueueBusinessReply(input: EnqueueBusinessReplyInput): EnqueueBusinessReplyResult;
  acquireLease(
    outboundMessageId: string,
    options: AcquireDeliveryLeaseOptions,
  ): DeliveryLease | undefined;
  readLeasedMessage(lease: DeliveryLease, now?: Date): OutboundSendRequest;
  recordSendResult(
    lease: DeliveryLease,
    result: ChannelSendResult,
    now?: Date,
  ): OutboundLedgerRecord;
  getRecord(outboundMessageId: string): OutboundLedgerRecord | undefined;
  getQueueJob(jobId: string): MinimalOutboundQueueJob | undefined;
  listQueueJobs(): readonly MinimalOutboundQueueJob[];
  readonly recordCount: number;
  readonly queueJobCount: number;
}

/**
 * In-memory reference implementation for outbound uniqueness, leases, retry limits,
 * and guarded access to message content. Queue jobs contain only the outbound ID.
 */
export class InMemoryOutboundLedger implements OutboundLedger {
  readonly #records = new Map<string, MutableOutboundLedgerRecord>();
  readonly #recordIdByBusinessKey = new Map<string, string>();
  readonly #messages = new Map<string, AuthorizedOutboundMessage>();
  readonly #jobs = new Map<string, MinimalOutboundQueueJob>();
  readonly #now: () => Date;
  readonly #defaultMaxAttempts: number;
  readonly #baseRetryDelayMs: number;
  readonly #maxRetryDelayMs: number;

  constructor(options: InMemoryOutboundLedgerOptions = {}) {
    this.#now = options.now ?? (() => new Date());
    this.#defaultMaxAttempts = positiveInteger(
      options.defaultMaxAttempts ?? 3,
      'defaultMaxAttempts',
    );
    this.#baseRetryDelayMs = positiveInteger(options.baseRetryDelayMs ?? 1_000, 'baseRetryDelayMs');
    this.#maxRetryDelayMs = positiveInteger(options.maxRetryDelayMs ?? 60_000, 'maxRetryDelayMs');
    if (this.#maxRetryDelayMs < this.#baseRetryDelayMs) {
      throw new TypeError('maxRetryDelayMs must be greater than or equal to baseRetryDelayMs');
    }
  }

  enqueueBusinessReply(input: EnqueueBusinessReplyInput): EnqueueBusinessReplyResult {
    validateReplyInput(input);
    const maxAttempts = positiveInteger(
      input.maxAttempts ?? this.#defaultMaxAttempts,
      'maxAttempts',
    );
    const businessKey = stableDigest(
      'channel-outbound-business-key-v1',
      input.adapterId,
      input.sourceInboundEventId,
      input.replyPurpose,
      input.accountId,
      input.externalUserId,
      input.kind,
    );
    const contentSha256 = stableDigest('channel-outbound-content-v1', input.kind, input.text ?? '');
    const existingRecordId = this.#recordIdByBusinessKey.get(businessKey);

    if (existingRecordId !== undefined) {
      const prior = requiredRecord(this.#records, existingRecordId);
      if (prior.contentSha256 !== contentSha256) {
        throw new ChannelError(
          'OUTBOUND_MESSAGE_CONFLICT',
          'The same business reply was proposed with different content',
        );
      }
      return freezeEnqueueResult(true, prior, requiredJobForRecord(this.#jobs, prior.id));
    }

    const createdAt = validDate(this.#now()).toISOString();
    const outboundMessageId = stableId('outmsg', 'channel-outbound-message-id-v1', businessKey);
    const idempotencyKey = `channel.reply.v1.${stableDigest(
      'channel-outbound-idempotency-v1',
      businessKey,
    )}`;
    const jobId = stableId('job', 'channel-outbound-job-id-v1', outboundMessageId);
    const record: MutableOutboundLedgerRecord = {
      id: outboundMessageId,
      adapterId: input.adapterId,
      sourceInboundEventId: input.sourceInboundEventId,
      replyPurpose: input.replyPurpose,
      businessKey,
      idempotencyKey,
      contentSha256,
      status: 'pending',
      attemptCount: 0,
      maxAttempts,
      createdAt,
      updatedAt: createdAt,
    };
    const message: AuthorizedOutboundMessage = Object.freeze({
      outboundMessageId,
      adapterId: input.adapterId,
      accountId: input.accountId,
      externalUserId: input.externalUserId,
      kind: input.kind,
      ...(input.text === undefined ? {} : { text: input.text }),
    });
    const queueJob = OutboundMessageRequestedEventSchema.parse({
      id: jobId,
      type: 'outbound.message.requested.v1',
      payload: { outboundMessageId },
    });
    Object.freeze(queueJob.payload);
    Object.freeze(queueJob);

    this.#records.set(outboundMessageId, record);
    this.#recordIdByBusinessKey.set(businessKey, outboundMessageId);
    this.#messages.set(outboundMessageId, message);
    this.#jobs.set(jobId, queueJob);

    return freezeEnqueueResult(false, record, queueJob);
  }

  acquireLease(
    outboundMessageId: string,
    options: AcquireDeliveryLeaseOptions,
  ): DeliveryLease | undefined {
    if (options.workerId.trim().length === 0) {
      throw new TypeError('workerId is required');
    }
    positiveInteger(options.leaseMs, 'leaseMs');
    const now = validDate(options.now ?? this.#now());
    const record = this.#records.get(outboundMessageId);
    if (record === undefined || record.status === 'sent' || record.status === 'permanent_failure') {
      return undefined;
    }

    if (record.status === 'leased') {
      const leaseExpiresAt = requireDate(record.leaseExpiresAt, 'leaseExpiresAt');
      if (leaseExpiresAt.valueOf() > now.valueOf()) {
        return undefined;
      }
    }
    if (record.status === 'retry_scheduled') {
      const nextAttemptAt = requireDate(record.nextAttemptAt, 'nextAttemptAt');
      if (nextAttemptAt.valueOf() > now.valueOf()) {
        return undefined;
      }
    }

    const token = randomUUID();
    const expiresAt = new Date(now.valueOf() + options.leaseMs).toISOString();
    record.status = 'leased';
    record.leaseOwner = options.workerId;
    record.leaseToken = token;
    record.leaseExpiresAt = expiresAt;
    record.updatedAt = now.toISOString();
    delete record.nextAttemptAt;

    return Object.freeze({
      outboundMessageId,
      workerId: options.workerId,
      token,
      expiresAt,
      idempotencyKey: record.idempotencyKey,
    });
  }

  /** Message body becomes readable only while the caller owns a current send lease. */
  readLeasedMessage(lease: DeliveryLease, now: Date = this.#now()): OutboundSendRequest {
    const currentTime = validDate(now);
    const record = this.#assertCurrentLease(lease);
    const leaseExpiresAt = requireDate(record.leaseExpiresAt, 'leaseExpiresAt');
    if (leaseExpiresAt.valueOf() <= currentTime.valueOf()) {
      throw new ChannelError('INVALID_DELIVERY_LEASE', 'Delivery lease has expired');
    }
    const message = this.#messages.get(record.id);
    if (message === undefined) {
      throw new Error(`Missing authorized outbound message '${record.id}'`);
    }

    const sendRequest = OutboundSendRequestSchema.safeParse({
      outboundMessageId: record.id,
      idempotencyKey: record.idempotencyKey,
      accountId: message.accountId,
      externalUserId: message.externalUserId,
      kind: message.kind,
      ...(message.text === undefined ? {} : { text: message.text }),
    });
    if (!sendRequest.success) {
      throw new ChannelError(
        'INVALID_OUTBOUND_PAYLOAD',
        'Stored outbound message does not satisfy the shared channel contract',
      );
    }
    return Object.freeze(sendRequest.data);
  }

  recordSendResult(
    lease: DeliveryLease,
    result: ChannelSendResult,
    now: Date = this.#now(),
  ): OutboundLedgerRecord {
    const completedAt = validDate(now);
    const record = this.#assertCurrentLease(lease);
    const parsedResult = ChannelSendResultSchema.safeParse(result);
    if (!parsedResult.success) {
      throw new TypeError('Adapter returned an invalid channel send result');
    }
    const canonicalResult = parsedResult.data;
    record.attemptCount += 1;
    record.updatedAt = completedAt.toISOString();
    delete record.leaseOwner;
    delete record.leaseToken;
    delete record.leaseExpiresAt;
    delete record.nextAttemptAt;

    if (canonicalResult.status === 'sent') {
      record.status = 'sent';
      record.externalMessageId = canonicalResult.externalMessageId;
      delete record.lastErrorCode;
      return cloneRecord(record);
    }

    record.lastErrorCode = canonicalResult.errorCode;
    if (
      canonicalResult.status === 'permanent_failure' ||
      record.attemptCount >= record.maxAttempts
    ) {
      record.status = 'permanent_failure';
      return cloneRecord(record);
    }

    const requestedDelay = canonicalResult.retryAfterMs;
    const exponentialDelay = Math.min(
      this.#maxRetryDelayMs,
      this.#baseRetryDelayMs * 2 ** Math.max(0, record.attemptCount - 1),
    );
    const retryDelay =
      requestedDelay === undefined || !Number.isFinite(requestedDelay) || requestedDelay < 0
        ? exponentialDelay
        : Math.min(this.#maxRetryDelayMs, Math.floor(requestedDelay));
    record.status = 'retry_scheduled';
    record.nextAttemptAt = new Date(completedAt.valueOf() + retryDelay).toISOString();
    return cloneRecord(record);
  }

  getRecord(outboundMessageId: string): OutboundLedgerRecord | undefined {
    const record = this.#records.get(outboundMessageId);
    return record === undefined ? undefined : cloneRecord(record);
  }

  getQueueJob(jobId: string): MinimalOutboundQueueJob | undefined {
    const job = this.#jobs.get(jobId);
    return job === undefined ? undefined : cloneOutboundJob(job);
  }

  listQueueJobs(): readonly MinimalOutboundQueueJob[] {
    return [...this.#jobs.values()].map(cloneOutboundJob);
  }

  get recordCount(): number {
    return this.#records.size;
  }

  get queueJobCount(): number {
    return this.#jobs.size;
  }

  #assertCurrentLease(lease: DeliveryLease): MutableOutboundLedgerRecord {
    const record = this.#records.get(lease.outboundMessageId);
    if (
      record === undefined ||
      record.status !== 'leased' ||
      record.leaseOwner !== lease.workerId ||
      record.leaseToken !== lease.token ||
      record.idempotencyKey !== lease.idempotencyKey
    ) {
      throw new ChannelError('INVALID_DELIVERY_LEASE', 'Delivery lease is no longer current');
    }
    return record;
  }
}

export async function deliverOutboundJob(
  options: DeliverOutboundJobOptions,
): Promise<DeliveryRunResult> {
  assertChannelAdapterAllowed(options.adapter, options.environment);
  const recordBefore = options.ledger.getRecord(options.job.payload.outboundMessageId);
  if (recordBefore !== undefined && recordBefore.adapterId !== options.adapter.id) {
    throw new TypeError(
      `Outbound message belongs to adapter '${recordBefore.adapterId}', not '${options.adapter.id}'`,
    );
  }

  const clock = options.now ?? (() => new Date());
  const lease = options.ledger.acquireLease(options.job.payload.outboundMessageId, {
    workerId: options.workerId,
    leaseMs: options.leaseMs,
    now: clock(),
  });
  if (lease === undefined) {
    return Object.freeze({
      outcome: 'skipped',
      record: options.ledger.getRecord(options.job.payload.outboundMessageId),
    });
  }

  const sendRequest = options.ledger.readLeasedMessage(lease, clock());
  let sendResult: ChannelSendResult;
  // This deprecated demo ledger has no `send_uncertain` state. Its terminal
  // marker only prevents an automatic retry; it proves neither delivery nor
  // non-acceptance and must not be used as a production recovery decision.
  const unknownOutcome = Object.freeze({
    status: 'permanent_failure' as const,
    errorCode: 'ADAPTER_OUTCOME_UNKNOWN',
  });
  try {
    const candidate = ChannelSendResultSchema.safeParse(
      await options.adapter.send(sendRequest, {
        signal: options.signal ?? new AbortController().signal,
      }),
    );
    sendResult = candidate.success ? candidate.data : unknownOutcome;
  } catch {
    sendResult = unknownOutcome;
  }
  const updated = options.ledger.recordSendResult(lease, sendResult, clock());
  const outcome =
    updated.status === 'sent'
      ? 'sent'
      : updated.status === 'retry_scheduled'
        ? 'retry_scheduled'
        : 'permanent_failure';
  return Object.freeze({ outcome, record: updated, sendResult });
}

function validateReplyInput(input: EnqueueBusinessReplyInput): void {
  if (!ChannelNameSchema.safeParse(input.adapterId).success) {
    throw new TypeError('adapterId is invalid');
  }
  for (const [name, value] of [
    ['sourceInboundEventId', input.sourceInboundEventId],
    ['replyPurpose', input.replyPurpose],
  ] as const) {
    if (
      value.length === 0 ||
      value.length > 256 ||
      value !== value.trim() ||
      value.includes('\u0000')
    ) {
      throw new TypeError(`${name} is invalid`);
    }
  }
  for (const [name, value] of [
    ['accountId', input.accountId],
    ['externalUserId', input.externalUserId],
  ] as const) {
    if (!ChannelExternalIdSchema.safeParse(value).success) {
      throw new TypeError(`${name} is invalid`);
    }
  }
  if (input.kind === 'text' && !AuthenticatedChannelTextSchema.safeParse(input.text).success) {
    throw new TypeError('Text outbound message content is invalid');
  }
}

function freezeEnqueueResult(
  duplicate: boolean,
  record: MutableOutboundLedgerRecord,
  queueJob: MinimalOutboundQueueJob,
): EnqueueBusinessReplyResult {
  return Object.freeze({
    duplicate,
    record: cloneRecord(record),
    queueJob: cloneOutboundJob(queueJob),
  });
}

function requiredRecord(
  records: ReadonlyMap<string, MutableOutboundLedgerRecord>,
  id: string,
): MutableOutboundLedgerRecord {
  const record = records.get(id);
  if (record === undefined) {
    throw new Error(`Missing outbound ledger record '${id}'`);
  }
  return record;
}

function requiredJobForRecord(
  jobs: ReadonlyMap<string, MinimalOutboundQueueJob>,
  outboundMessageId: string,
): MinimalOutboundQueueJob {
  for (const job of jobs.values()) {
    if (job.payload.outboundMessageId === outboundMessageId) {
      return job;
    }
  }
  throw new Error(`Missing outbound queue job for '${outboundMessageId}'`);
}

function cloneRecord(record: MutableOutboundLedgerRecord): OutboundLedgerRecord {
  return { ...record };
}

function cloneOutboundJob(job: MinimalOutboundQueueJob): MinimalOutboundQueueJob {
  return { ...job, payload: { ...job.payload } };
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
}

function validDate(value: Date): Date {
  if (Number.isNaN(value.valueOf())) {
    throw new TypeError('Clock returned an invalid date');
  }
  return value;
}

function requireDate(value: string | undefined, name: string): Date {
  if (value === undefined) {
    throw new Error(`Missing ${name} on outbound ledger record`);
  }
  return validDate(new Date(value));
}
