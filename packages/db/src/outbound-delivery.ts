import { createHash, randomBytes } from 'node:crypto';

import { OpaqueIdSchema } from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import {
  INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE,
  INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE,
  ONBOARDING_ACCOUNT_PROTECTION_PURPOSE,
  ONBOARDING_EXTERNAL_USER_PROTECTION_PURPOSE,
  ONBOARDING_TEMPLATE_KEY,
  ONBOARDING_TEMPLATE_VERSION,
} from './channel-ingress.js';
import { lockChannelIdentityAddress } from './channel-identity-address-lock.js';
import type { HouseholdTransactionPort, Queryable, TransactionPort } from './index.js';
import { OutboxEventLoader } from './outbox.js';
import { requireHouseholdScope } from './scope.js';

export const OUTBOUND_DELIVERY_QUEUE = 'delivery' as const;
export const OUTBOUND_MESSAGE_REQUESTED_EVENT = 'outbound.message.requested.v1' as const;
export const OUTBOUND_REPLY_BODY_PROTECTION_PURPOSE = 'outbound-reply-body:v1' as const;
export const OUTBOUND_TARGET_ACCOUNT_PROTECTION_PURPOSE = 'outbound-target-account-id:v1' as const;
export const OUTBOUND_TARGET_EXTERNAL_USER_PROTECTION_PURPOSE =
  'outbound-target-external-user-id:v1' as const;
export const OUTBOUND_BUSINESS_FINGERPRINT_PURPOSE = 'outbound-delivery-business-key:v1' as const;
export const OUTBOUND_CONTENT_FINGERPRINT_PURPOSE = 'outbound-delivery-content:v1' as const;

const CHANNEL_IDENTITY_ACCOUNT_PROTECTION_PURPOSE = 'channel-identity-account-id:v1';
const CHANNEL_IDENTITY_EXTERNAL_USER_PROTECTION_PURPOSE = 'channel-identity-external-user-id:v1';
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROUTE_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const CHANNEL_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
const VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const PURPOSE_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const CONSUMER_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_CIPHERTEXT_BYTES = MAX_BODY_BYTES + 64;
const MAX_LOCATOR_CIPHERTEXT_BYTES = 4096;
const DEFAULT_MAX_ATTEMPTS = 5;
/**
 * Must remain greater than the default BullMQ delivery lock (45 seconds).
 * Worker composition additionally reserves a shorter transport and durable
 * finalization budget inside this lease.
 */
export const DEFAULT_OUTBOUND_DELIVERY_LEASE_MS = 60_000;
const MAX_LEASE_MS = 15 * 60_000;

const OUTBOUND_FAILURE_SUMMARIES: Readonly<Record<string, string>> = Object.freeze({
  CHANNEL_CONFIGURATION_BLOCKED: 'The authorized channel route failed a local delivery gate',
  CHANNEL_RETRYABLE_FAILURE: 'The channel returned an explicit retryable result',
  CHANNEL_PERMANENT_FAILURE: 'The channel returned an explicit permanent result',
  CHANNEL_SEND_UNCERTAIN: 'The channel send outcome could not be proven',
});

const ONBOARDING_FAILURE_SUMMARIES: Readonly<Record<string, string>> = Object.freeze({
  ONBOARDING_CONFIGURATION_BLOCKED: 'The onboarding route failed a local delivery gate',
  ONBOARDING_RETRYABLE_FAILURE: 'The channel returned an explicit retryable onboarding result',
  ONBOARDING_PERMANENT_FAILURE: 'The channel returned an explicit permanent onboarding result',
  ONBOARDING_SEND_UNCERTAIN: 'The onboarding send outcome could not be proven',
});

type DateColumn = Date | string;

export type OutboundDeliveryStatus =
  | 'pending'
  | 'leased'
  | 'sending'
  | 'retry_wait'
  | 'delivered'
  | 'failed_permanent'
  | 'blocked'
  | 'send_uncertain';

export type OutboundDeliveryTerminalStatus = Extract<
  OutboundDeliveryStatus,
  'delivered' | 'failed_permanent' | 'blocked' | 'send_uncertain'
>;

export class OutboundDeliveryValidationError extends Error {
  readonly code = 'OUTBOUND_DELIVERY_VALIDATION_FAILED';

  constructor(message = 'Outbound delivery input is invalid') {
    super(message);
    this.name = 'OutboundDeliveryValidationError';
  }
}

export class OutboundDeliveryPersistenceError extends Error {
  readonly code = 'OUTBOUND_DELIVERY_PERSISTENCE_FAILED';

  constructor(message = 'Outbound delivery state could not be persisted') {
    super(message);
    this.name = 'OutboundDeliveryPersistenceError';
  }
}

export class OutboundDeliveryBusinessConflictError extends Error {
  readonly code = 'OUTBOUND_DELIVERY_BUSINESS_CONFLICT';

  constructor() {
    super('The deterministic reply key already represents different content');
    this.name = 'OutboundDeliveryBusinessConflictError';
  }
}

export class OutboundDeliveryLeaseConflictError extends Error {
  readonly code = 'OUTBOUND_DELIVERY_LEASE_CONFLICT';

  constructor() {
    super('The outbound delivery lease is unavailable or no longer authoritative');
    this.name = 'OutboundDeliveryLeaseConflictError';
  }
}

export interface LoadAuthorizedInboundInput {
  readonly householdId: string;
  readonly inboundEventId: string;
  readonly messageId?: string;
}

export interface AuthorizedInboundText {
  readonly householdId: string;
  readonly inboundEventId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly memberId: string;
  readonly bindingId: string;
  readonly membershipVersion: number;
  readonly bindingVersion: number;
  readonly channel: string;
  readonly adapterId: string;
  readonly adapterVersion: string;
  readonly receivedAt: string;
  readonly body: string;
  readonly normalizedBody: string;
}

export interface DeterministicReplyInput {
  readonly householdId: string;
  readonly inboundEventId: string;
  readonly body: string;
  readonly purpose: string;
  readonly maxDeliveryAttempts?: number;
}

export interface DeterministicReplyResult {
  readonly deduplicated: boolean;
  readonly inboundEventId: string;
  readonly responseMessageId: string;
  readonly outboundMessageId: string;
  readonly deliveryOutboxEventId: string;
  readonly status: OutboundDeliveryStatus;
}

export interface PgDeterministicReplyWriterOptions {
  readonly transactionPort: HouseholdTransactionPort;
  readonly fieldProtector?: FieldProtector;
  readonly now?: () => Date;
  readonly idGenerator?: (now: Date) => string;
}

interface InboundEventRow {
  readonly id: string;
  readonly household_id: string;
  readonly message_id: string | null;
  readonly channel: string;
  readonly adapter_id: string;
  readonly adapter_version: string;
  readonly received_at: DateColumn;
  readonly processing_status: 'accepted' | 'processing' | 'completed' | 'failed';
}

interface SourceMessageRow {
  readonly id: string;
  readonly household_id: string;
  readonly conversation_id: string;
  readonly member_id: string;
  readonly channel_identity_id: string | null;
  readonly direction: string;
  readonly kind: string;
  readonly body_ciphertext: Uint8Array | null;
  readonly normalized_body_ciphertext: Uint8Array | null;
  readonly visibility: string;
}

interface AuthorityMembershipRow {
  readonly user_id: string;
  readonly status: 'pending' | 'active' | 'revoked';
  readonly version: number;
  readonly household_status: 'active' | 'deleting' | 'deleted';
}

interface AuthorityBindingRow {
  readonly id: string;
  readonly user_id: string;
  readonly channel: string;
  readonly status: 'active' | 'revoked';
  readonly version: number;
  readonly account_id_ciphertext: Uint8Array;
  readonly external_user_id_ciphertext: Uint8Array;
}

interface LockedInboundAuthority {
  readonly event: InboundEventRow;
  readonly message: SourceMessageRow;
  readonly membership: AuthorityMembershipRow;
  readonly binding: AuthorityBindingRow;
}

interface ExistingOutboundRow {
  readonly id: string;
  readonly household_id: string;
  readonly member_id: string;
  readonly binding_id: string;
  readonly source_inbound_event_id: string;
  readonly response_message_id: string;
  readonly initial_delivery_outbox_event_id: string;
  readonly purpose: string;
  readonly kind: 'text';
  readonly business_fingerprint: string;
  readonly content_fingerprint: string;
  readonly status: OutboundDeliveryStatus;
}

/**
 * Transactional deterministic reply writer for a bound text callback.
 *
 * `writeReplyInTransaction` is intended for `IdempotentOutboxConsumer` handlers:
 * the consumer receipt, response message, outbound ledger, and delivery outbox
 * then share one caller-owned PostgreSQL transaction.
 */
export class PgDeterministicReplyWriter {
  readonly #transactions: HouseholdTransactionPort;
  readonly #protector: FieldProtector;
  readonly #now: () => Date;
  readonly #idGenerator: (now: Date) => string;

  constructor(options: PgDeterministicReplyWriterOptions) {
    if (options.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = options.transactionPort;
    this.#protector = options.fieldProtector;
    this.#now = options.now ?? (() => new Date());
    this.#idGenerator = options.idGenerator ?? createUuidV7;
  }

  async loadAuthorizedInboundInTransaction(
    transaction: Queryable,
    input: LoadAuthorizedInboundInput,
  ): Promise<AuthorizedInboundText> {
    const normalized = normalizeInboundInput(input);
    const authority = await lockInboundAuthority(transaction, normalized);
    return this.#revealAuthorizedInbound(authority);
  }

  async writeReply(
    input: DeterministicReplyInput,
    signal?: AbortSignal,
  ): Promise<DeterministicReplyResult> {
    const normalized = normalizeReplyInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.householdId,
      (transaction) => this.writeReplyInTransaction(transaction, normalized),
      signal === undefined ? {} : { signal },
    );
  }

  async writeReplyInTransaction(
    transaction: Queryable,
    input: DeterministicReplyInput,
  ): Promise<DeterministicReplyResult> {
    const normalized = normalizeReplyInput(input);
    const createdAt = validNow(this.#now);
    const authority = await lockInboundAuthority(transaction, {
      householdId: normalized.householdId,
      inboundEventId: normalized.inboundEventId,
    });

    // Decrypting the source while the authority rows remain locked proves that
    // this transaction can load the same authorized input used by the processor.
    // It also fails closed on AAD substitution before any response write occurs.
    await this.#revealAuthorizedInbound(authority);

    const businessFingerprint = validFingerprint(
      await this.#protector.keyedFingerprint(
        JSON.stringify([
          normalized.householdId,
          normalized.inboundEventId,
          authority.binding.id,
          normalized.purpose,
          'text',
        ]),
        OUTBOUND_BUSINESS_FINGERPRINT_PURPOSE,
      ),
    );
    const contentFingerprint = validFingerprint(
      await this.#protector.keyedFingerprint(
        JSON.stringify(['text', normalized.body]),
        OUTBOUND_CONTENT_FINGERPRINT_PURPOSE,
      ),
    );

    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `outbound-delivery:${normalized.householdId}:${businessFingerprint}`,
    ]);
    const existing = await findExistingOutbound(
      transaction,
      normalized.householdId,
      businessFingerprint,
    );
    if (existing !== undefined) {
      if (
        existing.content_fingerprint !== contentFingerprint ||
        existing.member_id !== authority.message.member_id ||
        existing.binding_id !== authority.binding.id ||
        existing.source_inbound_event_id !== authority.event.id ||
        existing.purpose !== normalized.purpose ||
        existing.kind !== 'text'
      ) {
        throw new OutboundDeliveryBusinessConflictError();
      }
      return mapReplyResult(existing, true);
    }
    if (authority.event.processing_status === 'completed') {
      throw new OutboundDeliveryPersistenceError(
        'Completed inbound event has no deterministic outbound ledger',
      );
    }
    if (
      authority.event.processing_status !== 'accepted' &&
      authority.event.processing_status !== 'processing'
    ) {
      throw new OutboundDeliveryPersistenceError('Inbound event is not processable');
    }

    const responseMessageId = this.#nextId(createdAt);
    const outboundMessageId = this.#nextId(createdAt);
    const deliveryOutboxEventId = this.#nextId(createdAt);
    const accountId = await this.#protector.revealString(
      validCiphertext(authority.binding.account_id_ciphertext, MAX_LOCATOR_CIPHERTEXT_BYTES),
      channelIdentityContext(CHANNEL_IDENTITY_ACCOUNT_PROTECTION_PURPOSE, authority, 'accountId'),
    );
    const externalUserId = await this.#protector.revealString(
      validCiphertext(authority.binding.external_user_id_ciphertext, MAX_LOCATOR_CIPHERTEXT_BYTES),
      channelIdentityContext(
        CHANNEL_IDENTITY_EXTERNAL_USER_PROTECTION_PURPOSE,
        authority,
        'externalUserId',
      ),
    );
    const responseBody = validCiphertext(
      await this.#protector.protectString(
        normalized.body,
        outboundBodyContext(responseMessageId, outboundMessageId, authority),
      ),
    );
    const accountCiphertext = validCiphertext(
      await this.#protector.protectString(
        accountId,
        outboundTargetContext(
          OUTBOUND_TARGET_ACCOUNT_PROTECTION_PURPOSE,
          outboundMessageId,
          authority,
          'accountId',
        ),
      ),
      MAX_LOCATOR_CIPHERTEXT_BYTES,
    );
    const externalUserCiphertext = validCiphertext(
      await this.#protector.protectString(
        externalUserId,
        outboundTargetContext(
          OUTBOUND_TARGET_EXTERNAL_USER_PROTECTION_PURPOSE,
          outboundMessageId,
          authority,
          'externalUserId',
        ),
      ),
      MAX_LOCATOR_CIPHERTEXT_BYTES,
    );

    await expectOne(
      transaction.query(
        `INSERT INTO messages
          (id, household_id, conversation_id, member_id, channel_identity_id,
           direction, kind, body_ciphertext, normalized_body_ciphertext,
           visibility, created_at)
         VALUES ($1, $2, $3, $4, $5, 'outbound', 'text', $6, NULL,
                 'member_private', $7)`,
        [
          responseMessageId,
          normalized.householdId,
          authority.message.conversation_id,
          authority.message.member_id,
          authority.binding.id,
          Buffer.from(responseBody),
          createdAt,
        ],
      ),
    );

    const outboxPayload = JSON.stringify({ outboundMessageId });
    await expectOne(
      transaction.query(
        `INSERT INTO outbox_events
          (id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
           idempotency_key, payload_fingerprint, payload, status, attempt_count,
           max_attempts, available_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'outbound_message', $5, $6, $7, $8::jsonb,
                 'pending', 0, $9, $10, $10, $10)`,
        [
          deliveryOutboxEventId,
          normalized.householdId,
          OUTBOUND_DELIVERY_QUEUE,
          OUTBOUND_MESSAGE_REQUESTED_EVENT,
          outboundMessageId,
          `outbound.message.requested.v1.${outboundMessageId}.1`,
          createHash('sha256').update(outboxPayload, 'utf8').digest('hex'),
          outboxPayload,
          normalized.maxDeliveryAttempts,
          createdAt,
        ],
      ),
    );

    await expectOne(
      transaction.query(
        `INSERT INTO outbound_messages
          (id, household_id, member_id, binding_id, source_inbound_event_id,
           source_inbound_message_id, response_message_id,
           initial_delivery_outbox_event_id, expected_delivery_outbox_event_id,
           channel, adapter_id, adapter_version,
           membership_version, binding_version, purpose, kind,
           business_fingerprint, content_fingerprint,
           target_account_id_ciphertext, target_external_user_id_ciphertext,
           status, attempt_count, max_attempts, version, available_at,
           created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10, $11,
                 $12, $13, $14, 'text', $15, $16, $17, $18,
                 'pending', 0, $19, 1, $20, $20, $20)`,
        [
          outboundMessageId,
          normalized.householdId,
          authority.message.member_id,
          authority.binding.id,
          authority.event.id,
          authority.message.id,
          responseMessageId,
          deliveryOutboxEventId,
          authority.event.channel,
          authority.event.adapter_id,
          authority.event.adapter_version,
          authority.membership.version,
          authority.binding.version,
          normalized.purpose,
          businessFingerprint,
          contentFingerprint,
          Buffer.from(accountCiphertext),
          Buffer.from(externalUserCiphertext),
          normalized.maxDeliveryAttempts,
          createdAt,
        ],
      ),
    );

    await expectOne(
      transaction.query(
        `UPDATE inbound_events
         SET processing_status = 'completed'
         WHERE household_id = $1
           AND id = $2
           AND processing_status IN ('accepted', 'processing')`,
        [normalized.householdId, normalized.inboundEventId],
      ),
    );

    return Object.freeze({
      deduplicated: false,
      inboundEventId: normalized.inboundEventId,
      responseMessageId,
      outboundMessageId,
      deliveryOutboxEventId,
      status: 'pending',
    });
  }

  async #revealAuthorizedInbound(
    authority: LockedInboundAuthority,
  ): Promise<AuthorizedInboundText> {
    const bodyCiphertext = authority.message.body_ciphertext;
    const normalizedCiphertext = authority.message.normalized_body_ciphertext;
    if (bodyCiphertext === null || normalizedCiphertext === null) {
      throw new OutboundDeliveryPersistenceError('Authorized inbound text is incomplete');
    }
    const body = await this.#protector.revealString(
      validCiphertext(bodyCiphertext),
      inboundBodyContext(INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE, authority, 'body'),
    );
    const normalizedBody = await this.#protector.revealString(
      validCiphertext(normalizedCiphertext),
      inboundBodyContext(
        INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE,
        authority,
        'normalizedBody',
      ),
    );
    return Object.freeze({
      householdId: authority.event.household_id,
      inboundEventId: authority.event.id,
      messageId: authority.message.id,
      conversationId: authority.message.conversation_id,
      memberId: authority.message.member_id,
      bindingId: authority.binding.id,
      membershipVersion: authority.membership.version,
      bindingVersion: authority.binding.version,
      channel: authority.event.channel,
      adapterId: authority.event.adapter_id,
      adapterVersion: authority.event.adapter_version,
      receivedAt: toIsoString(authority.event.received_at),
      body,
      normalizedBody,
    });
  }

  #nextId(now: Date): string {
    return validUuid(this.#idGenerator(new Date(now)), 'generated id');
  }
}

async function lockInboundAuthority(
  transaction: Queryable,
  input: Readonly<{ householdId: string; inboundEventId: string; messageId?: string }>,
): Promise<LockedInboundAuthority> {
  const eventResult = await transaction.query<InboundEventRow>(
    `SELECT id, household_id, message_id, channel, adapter_id, adapter_version,
            received_at, processing_status
     FROM inbound_events
     WHERE household_id = $1 AND id = $2
     FOR UPDATE`,
    [input.householdId, input.inboundEventId],
  );
  const event = eventResult.rows[0];
  if (event === undefined || event.message_id === null) {
    throw new OutboundDeliveryPersistenceError('Inbound event is unavailable in household scope');
  }
  if (input.messageId !== undefined && event.message_id !== input.messageId) {
    throw new OutboundDeliveryPersistenceError('Inbound event message does not match');
  }

  const messageResult = await transaction.query<SourceMessageRow>(
    `SELECT id, household_id, conversation_id, member_id, channel_identity_id,
            direction, kind, body_ciphertext, normalized_body_ciphertext, visibility
     FROM messages
     WHERE household_id = $1 AND id = $2
     FOR UPDATE`,
    [input.householdId, event.message_id],
  );
  const message = messageResult.rows[0];
  if (
    message === undefined ||
    message.channel_identity_id === null ||
    message.direction !== 'inbound' ||
    message.kind !== 'text' ||
    message.visibility !== 'member_private'
  ) {
    throw new OutboundDeliveryPersistenceError('Inbound message authority is invalid');
  }

  const membershipResult = await transaction.query<AuthorityMembershipRow>(
    `SELECT membership.user_id, membership.status, membership.version,
            household.status AS household_status
     FROM household_memberships AS membership
     JOIN households AS household ON household.id = membership.household_id
     WHERE membership.household_id = $1 AND membership.user_id = $2
     FOR UPDATE OF membership`,
    [input.householdId, message.member_id],
  );
  const membership = membershipResult.rows[0];
  if (
    membership === undefined ||
    membership.status !== 'active' ||
    membership.household_status !== 'active'
  ) {
    throw new OutboundDeliveryPersistenceError('Inbound member authority is inactive');
  }

  const bindingResult = await transaction.query<AuthorityBindingRow>(
    `SELECT id, user_id, channel, status, version,
            account_id_ciphertext, external_user_id_ciphertext
     FROM channel_identities
     WHERE household_id = $1 AND id = $2 AND user_id = $3
     FOR UPDATE`,
    [input.householdId, message.channel_identity_id, message.member_id],
  );
  const binding = bindingResult.rows[0];
  if (binding === undefined || binding.status !== 'active' || binding.channel !== event.channel) {
    throw new OutboundDeliveryPersistenceError('Inbound channel authority is inactive');
  }

  return Object.freeze({ event, message, membership, binding });
}

async function findExistingOutbound(
  transaction: Queryable,
  householdId: string,
  businessFingerprint: string,
): Promise<ExistingOutboundRow | undefined> {
  const result = await transaction.query<ExistingOutboundRow>(
    `SELECT id, household_id, member_id, binding_id, source_inbound_event_id,
            response_message_id, initial_delivery_outbox_event_id, purpose, kind,
            business_fingerprint, content_fingerprint, status
     FROM outbound_messages
     WHERE household_id = $1 AND business_fingerprint = $2
     FOR UPDATE`,
    [householdId, businessFingerprint],
  );
  return result.rows[0];
}

function mapReplyResult(row: ExistingOutboundRow, deduplicated: boolean): DeterministicReplyResult {
  return Object.freeze({
    deduplicated,
    inboundEventId: row.source_inbound_event_id,
    responseMessageId: row.response_message_id,
    outboundMessageId: row.id,
    deliveryOutboxEventId: row.initial_delivery_outbox_event_id,
    status: row.status,
  });
}

function normalizeInboundInput(input: LoadAuthorizedInboundInput): LoadAuthorizedInboundInput {
  const householdId = requireHouseholdScope(input.householdId);
  validUuid(householdId, 'householdId');
  validUuid(input.inboundEventId, 'inboundEventId');
  if (input.messageId !== undefined) validUuid(input.messageId, 'messageId');
  return Object.freeze({
    householdId,
    inboundEventId: input.inboundEventId,
    ...(input.messageId === undefined ? {} : { messageId: input.messageId }),
  });
}

function normalizeReplyInput(input: DeterministicReplyInput): Required<DeterministicReplyInput> {
  const householdId = requireHouseholdScope(input.householdId);
  validUuid(householdId, 'householdId');
  validUuid(input.inboundEventId, 'inboundEventId');
  assertPattern(input.purpose, PURPOSE_PATTERN, 'purpose');
  if (typeof input.body !== 'string' || input.body.length < 1) {
    throw new OutboundDeliveryValidationError('Reply body is required');
  }
  if (Buffer.byteLength(input.body, 'utf8') > MAX_BODY_BYTES) {
    throw new OutboundDeliveryValidationError('Reply body exceeds the protected message limit');
  }
  return Object.freeze({
    householdId,
    inboundEventId: input.inboundEventId,
    body: input.body,
    purpose: input.purpose,
    maxDeliveryAttempts: boundedInteger(
      input.maxDeliveryAttempts ?? DEFAULT_MAX_ATTEMPTS,
      1,
      25,
      'maxDeliveryAttempts',
    ),
  });
}

function channelIdentityContext(
  purpose: string,
  authority: LockedInboundAuthority,
  fieldName: string,
): FieldProtectionContext {
  return {
    purpose,
    recordId: authority.binding.id,
    householdId: authority.event.household_id,
    memberId: authority.message.member_id,
    channel: authority.binding.channel,
    fieldName,
  };
}

function inboundBodyContext(
  purpose: string,
  authority: LockedInboundAuthority,
  fieldName: string,
): FieldProtectionContext {
  return {
    purpose,
    recordId: authority.message.id,
    householdId: authority.event.household_id,
    memberId: authority.message.member_id,
    channel: authority.event.channel,
    fieldName,
  };
}

function outboundBodyContext(
  responseMessageId: string,
  outboundMessageId: string,
  authority: LockedInboundAuthority,
): FieldProtectionContext {
  return {
    purpose: OUTBOUND_REPLY_BODY_PROTECTION_PURPOSE,
    recordId: responseMessageId,
    householdId: authority.event.household_id,
    memberId: authority.message.member_id,
    channel: authority.event.channel,
    fieldName: 'body',
    relatedRecordIds: [outboundMessageId, authority.event.id, authority.binding.id],
  };
}

function outboundTargetContext(
  purpose: string,
  outboundMessageId: string,
  authority: LockedInboundAuthority,
  fieldName: string,
): FieldProtectionContext {
  return {
    purpose,
    recordId: outboundMessageId,
    householdId: authority.event.household_id,
    memberId: authority.message.member_id,
    channel: authority.event.channel,
    fieldName,
    relatedRecordIds: [authority.binding.id, authority.event.id],
  };
}

export interface FindOutboundDeliveryLocatorInput {
  readonly householdId: string;
  readonly outboxEventId: string;
  readonly consumerName: string;
}

export interface OutboundDeliveryLocator {
  readonly householdId: string;
  readonly outboundMessageId: string;
  readonly memberId: string;
  readonly bindingId: string;
  readonly triggerOutboxEventId: string;
  readonly consumerName: string;
}

export type OutboundDeliveryLocatorResult =
  | Readonly<{ kind: 'ready'; locator: OutboundDeliveryLocator }>
  | Readonly<{ kind: 'consumed' }>
  | Readonly<{ kind: 'unavailable' }>;

export interface AcquireOutboundDeliveryLeaseInput {
  readonly locator: OutboundDeliveryLocator;
  readonly workerId: string;
  readonly leaseMs?: number;
}

export interface OutboundDeliveryFencing {
  readonly locator: OutboundDeliveryLocator;
  readonly triggerOutboxEventId: string;
  readonly attemptNumber: number;
  readonly leaseOwner: string;
  readonly leaseToken: string;
}

export interface OutboundDeliveryLease extends OutboundDeliveryFencing {
  readonly maxAttempts: number;
  readonly leasedUntil: string;
  readonly rowVersion: number;
}

export interface AuthorizedOutboundSend extends OutboundDeliveryFencing {
  readonly maxAttempts: number;
  readonly leaseExpiresAt: string;
  readonly idempotencyKey: string;
  readonly adapterId: string;
  readonly adapterVersion: string;
  readonly channel: string;
  readonly kind: 'text';
  readonly body: string;
  readonly targetAccountId: string;
  readonly targetExternalUserId: string;
  readonly sourceReceivedAt: string;
}

export interface OutboundDeliveryTerminalState {
  readonly locator: OutboundDeliveryLocator;
  readonly status: OutboundDeliveryTerminalStatus;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly channelMessageId: string | undefined;
  readonly deliveryConfirmed: boolean | undefined;
  readonly errorCode: string | undefined;
  readonly operatorSafeSummary: string | undefined;
  readonly updatedAt: string;
}

export type OutboundDeliveryAuthorizationResult =
  | Readonly<{ kind: 'authorized'; delivery: AuthorizedOutboundSend }>
  | Readonly<{ kind: 'blocked'; terminal: OutboundDeliveryTerminalState }>;

export interface OutboundDeliveryFailureInput extends OutboundDeliveryFencing {
  readonly errorCode: string;
  /** A fixed operator-safe category. Never pass an exception or message excerpt. */
  readonly operatorSafeSummary: string;
  readonly providerCode?: string;
  readonly durationMs?: number;
}

export interface RecordOutboundDeliveredInput extends OutboundDeliveryFencing {
  readonly channelMessageId: string;
  readonly delivered?: boolean;
  readonly durationMs?: number;
}

export interface RecordOutboundRetryableFailureInput extends OutboundDeliveryFailureInput {
  readonly retryAt: Date;
}

export type RecordOutboundPermanentFailureInput = OutboundDeliveryFailureInput;
export type RecordOutboundSendUncertainInput = OutboundDeliveryFailureInput;

export interface OutboundDeliveryRecordResult {
  readonly status: OutboundDeliveryStatus;
  readonly terminal: boolean;
  readonly nextOutboxEventId: string | undefined;
}

export interface RecoverOutboundDeliveryLeasesResult {
  readonly retryWait: number;
  readonly failedPermanent: number;
  readonly sendUncertain: number;
}

export interface PgOutboundDeliveryRepositoryOptions {
  readonly transactionPort: HouseholdTransactionPort;
  readonly fieldProtector?: FieldProtector;
  readonly now?: () => Date;
  readonly idGenerator?: (now: Date) => string;
}

interface LocatorRow {
  readonly id: string;
  readonly household_id: string;
  readonly member_id: string;
  readonly binding_id: string;
}

interface ConsumptionRow {
  readonly exists: boolean;
}

interface LockedOutboundRow {
  readonly id: string;
  readonly household_id: string;
  readonly member_id: string;
  readonly binding_id: string;
  readonly source_inbound_event_id: string;
  readonly source_inbound_message_id: string;
  readonly response_message_id: string;
  readonly expected_delivery_outbox_event_id: string;
  readonly channel: string;
  readonly adapter_id: string;
  readonly adapter_version: string;
  readonly membership_version: number;
  readonly binding_version: number;
  readonly kind: 'text';
  readonly business_fingerprint: string;
  readonly target_account_id_ciphertext: Uint8Array;
  readonly target_external_user_id_ciphertext: Uint8Array;
  readonly status: OutboundDeliveryStatus;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly version: number;
  readonly available_at: DateColumn;
  readonly lease_outbox_event_id: string | null;
  readonly lease_consumer_name: string | null;
  readonly lease_owner: string | null;
  readonly lease_token: string | null;
  readonly lease_expires_at: DateColumn | null;
  readonly sending_started_at: DateColumn | null;
  readonly channel_message_id: string | null;
  readonly delivery_confirmed: boolean | null;
  readonly last_error_code: string | null;
  readonly last_error_summary: string | null;
  readonly updated_at: DateColumn;
}

interface DeliveryMembershipRow {
  readonly status: 'pending' | 'active' | 'revoked';
  readonly version: number;
  readonly household_status: 'active' | 'deleting' | 'deleted';
}

interface DeliveryBindingRow {
  readonly status: 'active' | 'revoked';
  readonly version: number;
  readonly channel: string;
}

interface DeliverySourceRow {
  readonly channel: string;
  readonly adapter_id: string;
  readonly adapter_version: string;
  readonly received_at: DateColumn;
}

interface ResponseBodyRow {
  readonly body_ciphertext: Uint8Array | null;
}

interface RecordableOutboundRow extends LockedOutboundRow {
  readonly created_at: DateColumn;
}

interface ExpiredOutboundCandidate {
  readonly household_id: string;
  readonly id: string;
  readonly member_id: string;
  readonly binding_id: string;
  readonly status: 'leased' | 'sending';
  readonly attempt_count: number;
  readonly version: number;
  readonly lease_outbox_event_id: string;
  readonly lease_consumer_name: string;
  readonly lease_owner: string;
  readonly lease_token: string;
  readonly lease_expires_at: DateColumn;
}

/** Durable, fenced sender-side repository for bound household replies. */
export class PgOutboundDeliveryRepository {
  readonly #transactions: HouseholdTransactionPort;
  readonly #protector: FieldProtector;
  readonly #now: () => Date;
  readonly #idGenerator: (now: Date) => string;

  constructor(options: PgOutboundDeliveryRepositoryOptions) {
    if (options.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = options.transactionPort;
    this.#protector = options.fieldProtector;
    this.#now = options.now ?? (() => new Date());
    this.#idGenerator = options.idGenerator ?? createUuidV7;
  }

  async findLocator(
    input: FindOutboundDeliveryLocatorInput,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryLocatorResult> {
    const normalized = normalizeFindLocatorInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.householdId,
      async (transaction) => {
        const event = await loadDeliveryTrigger(transaction, normalized);
        if (event === undefined) return Object.freeze({ kind: 'unavailable' as const });
        if (await hasConsumption(transaction, normalized)) {
          return Object.freeze({ kind: 'consumed' as const });
        }
        const result = await transaction.query<LocatorRow>(
          `SELECT id, household_id, member_id, binding_id
         FROM outbound_messages
         WHERE household_id = $1 AND id = $2`,
          [normalized.householdId, event.outboundMessageId],
        );
        const row = result.rows[0];
        if (row === undefined) return Object.freeze({ kind: 'unavailable' as const });
        return Object.freeze({
          kind: 'ready' as const,
          locator: Object.freeze({
            householdId: row.household_id,
            outboundMessageId: row.id,
            memberId: row.member_id,
            bindingId: row.binding_id,
            triggerOutboxEventId: normalized.outboxEventId,
            consumerName: normalized.consumerName,
          }),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async acquireLease(
    input: AcquireOutboundDeliveryLeaseInput,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryLease | undefined> {
    const normalized = normalizeAcquireInput(input);
    const leaseToken = randomBytes(32).toString('hex');
    return this.#transactions.withHouseholdTransaction(
      normalized.locator.householdId,
      async (transaction) => {
        const event = await loadDeliveryTrigger(transaction, {
          householdId: normalized.locator.householdId,
          outboxEventId: normalized.locator.triggerOutboxEventId,
          consumerName: normalized.locator.consumerName,
        });
        if (
          event === undefined ||
          event.outboundMessageId !== normalized.locator.outboundMessageId ||
          (await hasConsumption(transaction, {
            householdId: normalized.locator.householdId,
            outboxEventId: normalized.locator.triggerOutboxEventId,
            consumerName: normalized.locator.consumerName,
          }))
        ) {
          return undefined;
        }

        const locked = await lockDeliveryAuthority(transaction, normalized.locator);
        const outbound = locked.outbound;
        if (
          outbound.expected_delivery_outbox_event_id !== normalized.locator.triggerOutboxEventId ||
          (outbound.status !== 'pending' && outbound.status !== 'retry_wait') ||
          toDate(outbound.available_at).valueOf() > validNow(this.#now).valueOf() ||
          outbound.attempt_count >= outbound.max_attempts
        ) {
          return undefined;
        }

        const claimed = await transaction.query<LockedOutboundRow>(
          `UPDATE outbound_messages
         SET status = 'leased',
             attempt_count = attempt_count + 1,
             lease_outbox_event_id = $5,
             lease_consumer_name = $6,
             lease_owner = $7,
             lease_token = $8,
             lease_expires_at = clock_timestamp() + ($9::integer * interval '1 millisecond'),
             last_error_code = NULL,
             last_error_summary = NULL,
             last_failed_at = NULL,
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE household_id = $1
           AND id = $2
           AND member_id = $3
           AND binding_id = $4
           AND expected_delivery_outbox_event_id = $5
           AND status IN ('pending', 'retry_wait')
           AND available_at <= clock_timestamp()
           AND attempt_count < max_attempts
           AND version = $10
         RETURNING ${outboundReturningColumns()}`,
          [
            normalized.locator.householdId,
            normalized.locator.outboundMessageId,
            normalized.locator.memberId,
            normalized.locator.bindingId,
            normalized.locator.triggerOutboxEventId,
            normalized.locator.consumerName,
            normalized.workerId,
            leaseToken,
            normalized.leaseMs,
            outbound.version,
          ],
        );
        const row = claimed.rows[0];
        if (
          row === undefined ||
          row.lease_owner === null ||
          row.lease_token === null ||
          row.lease_expires_at === null
        ) {
          return undefined;
        }
        return Object.freeze({
          locator: normalized.locator,
          triggerOutboxEventId: normalized.locator.triggerOutboxEventId,
          attemptNumber: row.attempt_count,
          maxAttempts: row.max_attempts,
          leaseOwner: row.lease_owner,
          leaseToken: row.lease_token,
          leasedUntil: toIsoString(row.lease_expires_at),
          rowVersion: row.version,
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async authorizeAndStartSend(
    lease: OutboundDeliveryLease,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryAuthorizationResult> {
    const normalized = normalizeLease(lease);
    return this.#transactions.withHouseholdTransaction(
      normalized.locator.householdId,
      async (transaction) => {
        const locked = await lockDeliveryAuthority(transaction, normalized.locator);
        const outbound = locked.outbound;
        const authorizationNow = validNow(this.#now);
        assertCurrentLease(outbound, normalized, authorizationNow);
        const sourceResult = await transaction.query<DeliverySourceRow>(
          `SELECT channel, adapter_id, adapter_version, received_at
         FROM inbound_events
         WHERE household_id = $1
           AND id = $2
           AND message_id = $3`,
          [
            outbound.household_id,
            outbound.source_inbound_event_id,
            outbound.source_inbound_message_id,
          ],
        );
        const source = sourceResult.rows[0];
        const authorityFailure = deliveryAuthorityFailure(locked, source);
        if (authorityFailure !== undefined) {
          const terminal = await blockLeasedOutbound(
            transaction,
            normalized,
            outbound,
            authorityFailure,
            this.#nextId(authorizationNow),
            authorizationNow,
          );
          return Object.freeze({ kind: 'blocked' as const, terminal });
        }

        const started = await transaction.query<LockedOutboundRow>(
          `UPDATE outbound_messages
         SET status = 'sending',
             sending_started_at = clock_timestamp(),
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE household_id = $1
           AND id = $2
           AND status = 'leased'
           AND attempt_count = $3
           AND lease_owner = $4
           AND lease_token = $5
           AND lease_outbox_event_id = $6
           AND lease_consumer_name = $7
           AND lease_expires_at > clock_timestamp()
           AND version = $8
         RETURNING ${outboundReturningColumns()}`,
          [
            outbound.household_id,
            outbound.id,
            normalized.attemptNumber,
            normalized.leaseOwner,
            normalized.leaseToken,
            normalized.triggerOutboxEventId,
            normalized.locator.consumerName,
            outbound.version,
          ],
        );
        const sending = started.rows[0];
        if (sending === undefined || source === undefined) {
          throw new OutboundDeliveryLeaseConflictError();
        }

        // Body access occurs only after authorization and a successful fenced
        // transition to sending. A decryption failure rolls the transaction back.
        const bodyResult = await transaction.query<ResponseBodyRow>(
          `SELECT body_ciphertext
         FROM messages
         WHERE household_id = $1
           AND id = $2
           AND member_id = $3
           AND channel_identity_id = $4
           AND direction = 'outbound'
           AND kind = 'text'`,
          [
            sending.household_id,
            sending.response_message_id,
            sending.member_id,
            sending.binding_id,
          ],
        );
        const bodyCiphertext = bodyResult.rows[0]?.body_ciphertext;
        if (bodyCiphertext === null || bodyCiphertext === undefined) {
          throw new OutboundDeliveryPersistenceError('Outbound response body is unavailable');
        }
        const coordinates = outboundCoordinates(sending);
        const [body, targetAccountId, targetExternalUserId] = await Promise.all([
          this.#protector.revealString(
            validCiphertext(bodyCiphertext),
            outboundStoredBodyContext(coordinates),
          ),
          this.#protector.revealString(
            validCiphertext(sending.target_account_id_ciphertext, MAX_LOCATOR_CIPHERTEXT_BYTES),
            outboundStoredTargetContext(
              OUTBOUND_TARGET_ACCOUNT_PROTECTION_PURPOSE,
              coordinates,
              'accountId',
            ),
          ),
          this.#protector.revealString(
            validCiphertext(
              sending.target_external_user_id_ciphertext,
              MAX_LOCATOR_CIPHERTEXT_BYTES,
            ),
            outboundStoredTargetContext(
              OUTBOUND_TARGET_EXTERNAL_USER_PROTECTION_PURPOSE,
              coordinates,
              'externalUserId',
            ),
          ),
        ]);
        return Object.freeze({
          kind: 'authorized' as const,
          delivery: Object.freeze({
            locator: normalized.locator,
            triggerOutboxEventId: normalized.triggerOutboxEventId,
            attemptNumber: normalized.attemptNumber,
            maxAttempts: sending.max_attempts,
            leaseOwner: normalized.leaseOwner,
            leaseToken: normalized.leaseToken,
            leaseExpiresAt: toIsoString(
              requiredLeaseExpiry(sending.lease_expires_at, 'Outbound sending lease is incomplete'),
            ),
            idempotencyKey: sending.business_fingerprint,
            adapterId: sending.adapter_id,
            adapterVersion: sending.adapter_version,
            channel: sending.channel,
            kind: 'text' as const,
            body,
            targetAccountId,
            targetExternalUserId,
            sourceReceivedAt: toIsoString(source.received_at),
          }),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async recordDelivered(
    input: RecordOutboundDeliveredInput,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeDeliveredInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.locator.householdId,
      (transaction) => this.recordDeliveredInTransaction(transaction, normalized),
      signal === undefined ? {} : { signal },
    );
  }

  async recordDeliveredInTransaction(
    transaction: Queryable,
    input: RecordOutboundDeliveredInput,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeDeliveredInput(input);
    return this.#recordInTransaction(transaction, normalized, {
      kind: 'delivered',
      channelMessageId: normalized.channelMessageId,
      deliveryConfirmed: normalized.delivered ?? false,
      ...(normalized.durationMs === undefined ? {} : { durationMs: normalized.durationMs }),
    });
  }

  async recordRetryableFailure(
    input: RecordOutboundRetryableFailureInput,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeRetryableInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.locator.householdId,
      (transaction) => this.recordRetryableFailureInTransaction(transaction, normalized),
      signal === undefined ? {} : { signal },
    );
  }

  async recordRetryableFailureInTransaction(
    transaction: Queryable,
    input: RecordOutboundRetryableFailureInput,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeRetryableInput(input);
    return this.#recordInTransaction(transaction, normalized, {
      kind: 'retryable',
      errorCode: normalized.errorCode,
      operatorSafeSummary: normalized.operatorSafeSummary,
      retryAt: normalized.retryAt,
      ...(normalized.providerCode === undefined ? {} : { providerCode: normalized.providerCode }),
      ...(normalized.durationMs === undefined ? {} : { durationMs: normalized.durationMs }),
    });
  }

  async recordPermanentFailure(
    input: RecordOutboundPermanentFailureInput,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeFailureInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.locator.householdId,
      (transaction) => this.recordPermanentFailureInTransaction(transaction, normalized),
      signal === undefined ? {} : { signal },
    );
  }

  async recordPermanentFailureInTransaction(
    transaction: Queryable,
    input: RecordOutboundPermanentFailureInput,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeFailureInput(input);
    return this.#recordInTransaction(transaction, normalized, {
      kind: 'permanent',
      errorCode: normalized.errorCode,
      operatorSafeSummary: normalized.operatorSafeSummary,
      ...(normalized.providerCode === undefined ? {} : { providerCode: normalized.providerCode }),
      ...(normalized.durationMs === undefined ? {} : { durationMs: normalized.durationMs }),
    });
  }

  async recordSendUncertain(
    input: RecordOutboundSendUncertainInput,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeFailureInput(input);
    return this.#transactions.withHouseholdTransaction(
      normalized.locator.householdId,
      (transaction) => this.recordSendUncertainInTransaction(transaction, normalized),
      signal === undefined ? {} : { signal },
    );
  }

  async recordSendUncertainInTransaction(
    transaction: Queryable,
    input: RecordOutboundSendUncertainInput,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const normalized = normalizeFailureInput(input);
    return this.#recordInTransaction(transaction, normalized, {
      kind: 'uncertain',
      errorCode: normalized.errorCode,
      operatorSafeSummary: normalized.operatorSafeSummary,
      ...(normalized.providerCode === undefined ? {} : { providerCode: normalized.providerCode }),
      ...(normalized.durationMs === undefined ? {} : { durationMs: normalized.durationMs }),
    });
  }

  async findTerminalState(
    locator: OutboundDeliveryLocator,
    signal?: AbortSignal,
  ): Promise<OutboundDeliveryTerminalState | undefined> {
    const normalized = normalizeLocator(locator);
    return this.#transactions.withHouseholdTransaction(
      normalized.householdId,
      (transaction) => this.findTerminalStateInTransaction(transaction, normalized),
      signal === undefined ? {} : { signal },
    );
  }

  async findTerminalStateInTransaction(
    transaction: Queryable,
    locator: OutboundDeliveryLocator,
  ): Promise<OutboundDeliveryTerminalState | undefined> {
    const normalized = normalizeLocator(locator);
    const result = await transaction.query<LockedOutboundRow>(
      `SELECT ${outboundSelectColumns()}
       FROM outbound_messages
       WHERE household_id = $1
         AND id = $2
         AND member_id = $3
         AND binding_id = $4
         AND status IN ('delivered', 'failed_permanent', 'blocked', 'send_uncertain')
       FOR UPDATE`,
      [
        normalized.householdId,
        normalized.outboundMessageId,
        normalized.memberId,
        normalized.bindingId,
      ],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : mapTerminal(normalized, row);
  }

  async recoverExpiredLeases(
    householdId: string,
    limit = 100,
    signal?: AbortSignal,
  ): Promise<RecoverOutboundDeliveryLeasesResult> {
    const scope = requireHouseholdScope(householdId);
    validUuid(scope, 'householdId');
    const normalizedLimit = boundedInteger(limit, 1, 500, 'limit');
    return this.#transactions.withHouseholdTransaction(
      scope,
      async (transaction) => {
        // Stop-use owns the same household row with FOR UPDATE. Recovery must
        // linearize here before it may discover an expired delivery or create
        // a replacement outbox event. The remaining lock order is the shared
        // household -> outbox -> membership -> binding -> outbound order.
        const activeHousehold = await transaction.query(
          `SELECT household.id
           FROM households AS household
           WHERE household.id = $1
             AND household.status = 'active'
           FOR UPDATE OF household`,
          [scope],
        );
        const counters = { retryWait: 0, failedPermanent: 0, sendUncertain: 0 };
        if (activeHousehold.rowCount === 0) return Object.freeze(counters);
        if (activeHousehold.rowCount !== 1) throw new OutboundDeliveryPersistenceError();

        // Candidate discovery deliberately takes no outbound row lock. Every
        // recovery below first locks its triggering outbox event, then uses the
        // common membership -> binding -> outbound authority lock order. This
        // matches consumeOnce (outbox -> outbound) and avoids a deadlock cycle.
        const result = await transaction.query<ExpiredOutboundCandidate>(
          `SELECT household_id, id, member_id, binding_id, status, attempt_count,
                version, lease_outbox_event_id, lease_consumer_name, lease_owner,
                lease_token, lease_expires_at
         FROM outbound_messages
         WHERE household_id = $1
           AND status IN ('leased', 'sending')
           AND lease_expires_at <= clock_timestamp()
          ORDER BY lease_expires_at, id
         LIMIT $2`,
          [scope, normalizedLimit],
        );
        for (const candidate of result.rows) {
          const route = {
            householdId: candidate.household_id,
            outboxEventId: candidate.lease_outbox_event_id,
            consumerName: candidate.lease_consumer_name,
          };
          const event = await loadDeliveryTrigger(transaction, route);
          if (event?.outboundMessageId !== candidate.id) {
            throw new OutboundDeliveryPersistenceError('Expired delivery trigger is inconsistent');
          }
          if (await hasConsumption(transaction, route)) continue;

          const locator = Object.freeze({
            householdId: candidate.household_id,
            outboundMessageId: candidate.id,
            memberId: candidate.member_id,
            bindingId: candidate.binding_id,
            triggerOutboxEventId: candidate.lease_outbox_event_id,
            consumerName: candidate.lease_consumer_name,
          });
          const row = (await lockDeliveryAuthority(transaction, locator)).outbound;
          if (!isCurrentExpiredCandidate(row, candidate)) continue;

          await transaction.query(
            `INSERT INTO outbox_consumptions
            (household_id, outbox_event_id, consumer_name)
           VALUES ($1, $2, $3)
           ON CONFLICT (household_id, consumer_name, outbox_event_id) DO NOTHING`,
            [row.household_id, row.lease_outbox_event_id, row.lease_consumer_name],
          );
          await normalizeRecoveredDeliveryTrigger(transaction, route);
          const attemptId = this.#nextId(validNow(this.#now));
          if (row.status === 'sending') {
            await expectOne(
              transaction.query(
                `${terminalUpdateSql('send_uncertain')}
               AND status = 'sending'
               AND attempt_count = $3
               AND lease_token = $4`,
                [
                  row.household_id,
                  row.id,
                  row.attempt_count,
                  row.lease_token,
                  'DELIVERY_SEND_OUTCOME_UNKNOWN',
                  'Sending lease expired before a durable channel result',
                ],
              ),
            );
            await insertDeliveryAttempt(transaction, {
              id: attemptId,
              row,
              triggerOutboxEventId: candidate.lease_outbox_event_id,
              result: 'uncertain',
              errorCode: 'DELIVERY_SEND_OUTCOME_UNKNOWN',
              operatorSafeSummary: 'Sending lease expired before a durable channel result',
              completedAt: validNow(this.#now),
            });
            counters.sendUncertain += 1;
            continue;
          }

          const now = validNow(this.#now);
          if (row.attempt_count >= row.max_attempts) {
            await expectOne(
              transaction.query(
                `${terminalUpdateSql('failed_permanent')}
               AND status = 'leased'
               AND attempt_count = $3
               AND lease_token = $4`,
                [
                  row.household_id,
                  row.id,
                  row.attempt_count,
                  row.lease_token,
                  'DELIVERY_RETRY_BUDGET_EXHAUSTED',
                  'Delivery lease expired after the retry budget was exhausted',
                ],
              ),
            );
            await insertDeliveryAttempt(transaction, {
              id: attemptId,
              row,
              triggerOutboxEventId: candidate.lease_outbox_event_id,
              result: 'permanent_failure',
              errorCode: 'DELIVERY_RETRY_BUDGET_EXHAUSTED',
              operatorSafeSummary: 'Delivery lease expired after the retry budget was exhausted',
              completedAt: now,
            });
            counters.failedPermanent += 1;
            continue;
          }

          const nextOutboxEventId = this.#nextId(now);
          await insertDeliveryOutbox(
            transaction,
            row.household_id,
            row.id,
            nextOutboxEventId,
            row.attempt_count + 1,
            row.max_attempts,
            now,
            now,
          );
          await expectOne(
            transaction.query(
              `UPDATE outbound_messages
             SET status = 'retry_wait',
                 expected_delivery_outbox_event_id = $5,
                 available_at = $6,
                 lease_outbox_event_id = NULL,
                 lease_consumer_name = NULL,
                 lease_owner = NULL,
                 lease_token = NULL,
                 lease_expires_at = NULL,
                 last_error_code = 'DELIVERY_LEASE_EXPIRED',
                 last_error_summary = 'Delivery lease expired before transport started',
                 last_failed_at = $6,
                 version = version + 1,
                 updated_at = $6
             WHERE household_id = $1
               AND id = $2
               AND status = 'leased'
               AND attempt_count = $3
               AND lease_token = $4`,
              [
                row.household_id,
                row.id,
                row.attempt_count,
                row.lease_token,
                nextOutboxEventId,
                now,
              ],
            ),
          );
          await insertDeliveryAttempt(transaction, {
            id: attemptId,
            row,
            triggerOutboxEventId: candidate.lease_outbox_event_id,
            result: 'retryable_failure',
            errorCode: 'DELIVERY_LEASE_EXPIRED',
            operatorSafeSummary: 'Delivery lease expired before transport started',
            completedAt: now,
          });
          counters.retryWait += 1;
        }
        return Object.freeze(counters);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #recordInTransaction(
    transaction: Queryable,
    fencing: OutboundDeliveryFencing,
    outcome: DeliveryRecordOutcome,
  ): Promise<OutboundDeliveryRecordResult | undefined> {
    const row = await lockFencedSending(transaction, fencing);
    if (row === undefined) return undefined;
    const now = validNow(this.#now);
    const attemptId = this.#nextId(now);
    if (outcome.kind === 'delivered') {
      const updated = await transaction.query(
        `UPDATE outbound_messages
         SET status = 'delivered',
             lease_outbox_event_id = NULL,
             lease_consumer_name = NULL,
             lease_owner = NULL,
             lease_token = NULL,
             lease_expires_at = NULL,
             channel_message_id = $5,
             delivery_confirmed = $6,
             delivered_at = $7,
             version = version + 1,
             updated_at = $7
         WHERE household_id = $1
           AND id = $2
           AND status = 'sending'
           AND attempt_count = $3
           AND lease_token = $4`,
        [
          row.household_id,
          row.id,
          fencing.attemptNumber,
          fencing.leaseToken,
          outcome.channelMessageId,
          outcome.deliveryConfirmed,
          now,
        ],
      );
      if (updated.rowCount !== 1) return undefined;
      await insertDeliveryAttempt(transaction, {
        id: attemptId,
        row,
        triggerOutboxEventId: fencing.triggerOutboxEventId,
        result: 'delivered',
        ...(outcome.durationMs === undefined ? {} : { durationMs: outcome.durationMs }),
        completedAt: now,
      });
      return Object.freeze({ status: 'delivered', terminal: true, nextOutboxEventId: undefined });
    }

    if (outcome.kind === 'retryable' && row.attempt_count < row.max_attempts) {
      const nextOutboxEventId = this.#nextId(now);
      await insertDeliveryOutbox(
        transaction,
        row.household_id,
        row.id,
        nextOutboxEventId,
        row.attempt_count + 1,
        row.max_attempts,
        outcome.retryAt,
        now,
      );
      const updated = await transaction.query(
        `UPDATE outbound_messages
         SET status = 'retry_wait',
             expected_delivery_outbox_event_id = $5,
             available_at = $6,
             lease_outbox_event_id = NULL,
             lease_consumer_name = NULL,
             lease_owner = NULL,
             lease_token = NULL,
             lease_expires_at = NULL,
             last_error_code = $7,
             last_error_summary = $8,
             last_failed_at = $9,
             version = version + 1,
             updated_at = $9
         WHERE household_id = $1
           AND id = $2
           AND status = 'sending'
           AND attempt_count = $3
           AND lease_token = $4`,
        [
          row.household_id,
          row.id,
          fencing.attemptNumber,
          fencing.leaseToken,
          nextOutboxEventId,
          outcome.retryAt,
          outcome.errorCode,
          outcome.operatorSafeSummary,
          now,
        ],
      );
      if (updated.rowCount !== 1) return undefined;
      await insertDeliveryAttempt(transaction, {
        id: attemptId,
        row,
        triggerOutboxEventId: fencing.triggerOutboxEventId,
        result: 'retryable_failure',
        errorCode: outcome.errorCode,
        operatorSafeSummary: outcome.operatorSafeSummary,
        ...(outcome.providerCode === undefined ? {} : { providerCode: outcome.providerCode }),
        ...(outcome.durationMs === undefined ? {} : { durationMs: outcome.durationMs }),
        completedAt: now,
      });
      return Object.freeze({ status: 'retry_wait', terminal: false, nextOutboxEventId });
    }

    const terminalStatus = outcome.kind === 'uncertain' ? 'send_uncertain' : 'failed_permanent';
    const errorCode =
      outcome.kind === 'retryable' ? 'DELIVERY_RETRY_BUDGET_EXHAUSTED' : outcome.errorCode;
    const summary =
      outcome.kind === 'retryable'
        ? 'Retryable channel failure exhausted the delivery budget'
        : outcome.operatorSafeSummary;
    const updated = await transaction.query(
      `${terminalUpdateSql(terminalStatus)}
       AND status = 'sending'
       AND attempt_count = $3
       AND lease_token = $4`,
      [row.household_id, row.id, fencing.attemptNumber, fencing.leaseToken, errorCode, summary],
    );
    if (updated.rowCount !== 1) return undefined;
    await insertDeliveryAttempt(transaction, {
      id: attemptId,
      row,
      triggerOutboxEventId: fencing.triggerOutboxEventId,
      result:
        terminalStatus === 'send_uncertain'
          ? 'uncertain'
          : outcome.kind === 'retryable'
            ? 'retryable_failure'
            : 'permanent_failure',
      errorCode,
      operatorSafeSummary: summary,
      ...(outcome.providerCode === undefined ? {} : { providerCode: outcome.providerCode }),
      ...(outcome.durationMs === undefined ? {} : { durationMs: outcome.durationMs }),
      completedAt: now,
    });
    return Object.freeze({ status: terminalStatus, terminal: true, nextOutboxEventId: undefined });
  }

  #nextId(now: Date): string {
    return validUuid(this.#idGenerator(new Date(now)), 'generated id');
  }
}

type DeliveryRecordOutcome =
  | Readonly<{
      kind: 'delivered';
      channelMessageId: string;
      deliveryConfirmed: boolean;
      durationMs?: number;
    }>
  | Readonly<{
      kind: 'retryable';
      errorCode: string;
      operatorSafeSummary: string;
      providerCode?: string;
      durationMs?: number;
      retryAt: Date;
    }>
  | Readonly<{
      kind: 'permanent' | 'uncertain';
      errorCode: string;
      operatorSafeSummary: string;
      providerCode?: string;
      durationMs?: number;
    }>;

interface LoadedDeliveryTrigger {
  readonly outboundMessageId: string;
}

async function loadDeliveryTrigger(
  transaction: Queryable,
  input: FindOutboundDeliveryLocatorInput,
): Promise<LoadedDeliveryTrigger | undefined> {
  const event = await new OutboxEventLoader(transaction).load({
    householdId: input.householdId,
    outboxEventId: input.outboxEventId,
    queueName: OUTBOUND_DELIVERY_QUEUE,
    eventName: OUTBOUND_MESSAGE_REQUESTED_EVENT,
  });
  const keys = Object.keys(event.payload);
  const outboundMessageId = event.payload['outboundMessageId'];
  if (
    event.aggregateType !== 'outbound_message' ||
    typeof outboundMessageId !== 'string' ||
    !UUID_V7_PATTERN.test(outboundMessageId) ||
    event.aggregateId !== outboundMessageId ||
    keys.length !== 1 ||
    keys[0] !== 'outboundMessageId'
  ) {
    throw new OutboundDeliveryValidationError('Delivery outbox route is inconsistent');
  }
  return Object.freeze({ outboundMessageId });
}

async function hasConsumption(
  transaction: Queryable,
  input: FindOutboundDeliveryLocatorInput,
): Promise<boolean> {
  const result = await transaction.query<ConsumptionRow>(
    `SELECT EXISTS (
       SELECT 1
       FROM outbox_consumptions
       WHERE household_id = $1
         AND outbox_event_id = $2
         AND consumer_name = $3
     ) AS exists`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  return result.rows[0]?.exists === true;
}

async function normalizeRecoveredDeliveryTrigger(
  transaction: Queryable,
  input: FindOutboundDeliveryLocatorInput,
): Promise<void> {
  await transaction.query(
    `DELETE FROM outbox_consumer_failures
     WHERE household_id = $1
       AND outbox_event_id = $2
       AND consumer_name = $3`,
    [input.householdId, input.outboxEventId, input.consumerName],
  );
  await expectOne(
    transaction.query(
      `UPDATE outbox_events
       SET status = 'published',
           published_at = COALESCE(published_at, clock_timestamp()),
           lease_owner = NULL,
           lease_token = NULL,
           leased_until = NULL,
           publisher_lease_kind = NULL,
           reconciliation_attempt_count = 0,
           last_reconciled_at = NULL,
           last_error_code = NULL,
           last_error_summary = NULL,
           last_failed_at = NULL,
           updated_at = clock_timestamp()
       WHERE household_id = $1
         AND id = $2
         AND queue_name = 'delivery'
         AND event_name = 'outbound.message.requested.v1'
         AND status IN ('publishing', 'published', 'publish_uncertain')`,
      [input.householdId, input.outboxEventId],
    ),
  );
}

async function lockDeliveryAuthority(
  transaction: Queryable,
  locator: OutboundDeliveryLocator,
): Promise<
  Readonly<{
    membership: DeliveryMembershipRow | undefined;
    binding: DeliveryBindingRow | undefined;
    outbound: LockedOutboundRow;
  }>
> {
  // Every sender path uses this exact authority lock order. Membership
  // revocation locks the same rows before changing the binding version.
  const membershipResult = await transaction.query<DeliveryMembershipRow>(
    `SELECT membership.status, membership.version,
            household.status AS household_status
     FROM household_memberships AS membership
     JOIN households AS household ON household.id = membership.household_id
     WHERE membership.household_id = $1 AND membership.user_id = $2
     FOR UPDATE OF membership`,
    [locator.householdId, locator.memberId],
  );
  const bindingResult = await transaction.query<DeliveryBindingRow>(
    `SELECT status, version, channel
     FROM channel_identities
     WHERE household_id = $1 AND id = $2 AND user_id = $3
     FOR UPDATE`,
    [locator.householdId, locator.bindingId, locator.memberId],
  );
  const outboundResult = await transaction.query<LockedOutboundRow>(
    `SELECT ${outboundSelectColumns()}
     FROM outbound_messages
     WHERE household_id = $1
       AND id = $2
       AND member_id = $3
       AND binding_id = $4
     FOR UPDATE`,
    [locator.householdId, locator.outboundMessageId, locator.memberId, locator.bindingId],
  );
  const outbound = outboundResult.rows[0];
  if (outbound === undefined) {
    throw new OutboundDeliveryPersistenceError('Outbound locator is outside its authority scope');
  }
  return Object.freeze({
    membership: membershipResult.rows[0],
    binding: bindingResult.rows[0],
    outbound,
  });
}

function deliveryAuthorityFailure(
  locked: Readonly<{
    membership: DeliveryMembershipRow | undefined;
    binding: DeliveryBindingRow | undefined;
    outbound: LockedOutboundRow;
  }>,
  source: DeliverySourceRow | undefined,
): Readonly<{ errorCode: string; operatorSafeSummary: string }> | undefined {
  if (
    locked.membership === undefined ||
    locked.membership.status !== 'active' ||
    locked.membership.household_status !== 'active'
  ) {
    return Object.freeze({
      errorCode: 'DELIVERY_MEMBER_INACTIVE',
      operatorSafeSummary: 'Delivery authority is no longer active',
    });
  }
  if (locked.membership.version !== locked.outbound.membership_version) {
    return Object.freeze({
      errorCode: 'DELIVERY_MEMBERSHIP_VERSION_CHANGED',
      operatorSafeSummary: 'Delivery membership version no longer matches its snapshot',
    });
  }
  if (locked.binding === undefined || locked.binding.status !== 'active') {
    return Object.freeze({
      errorCode: 'DELIVERY_BINDING_INACTIVE',
      operatorSafeSummary: 'Delivery binding is no longer active',
    });
  }
  if (
    locked.binding.version !== locked.outbound.binding_version ||
    locked.binding.channel !== locked.outbound.channel
  ) {
    return Object.freeze({
      errorCode: 'DELIVERY_BINDING_ROUTE_CHANGED',
      operatorSafeSummary: 'Delivery binding route no longer matches its snapshot',
    });
  }
  if (
    source === undefined ||
    source.channel !== locked.outbound.channel ||
    source.adapter_id !== locked.outbound.adapter_id ||
    source.adapter_version !== locked.outbound.adapter_version
  ) {
    return Object.freeze({
      errorCode: 'DELIVERY_ADAPTER_ROUTE_CHANGED',
      operatorSafeSummary: 'Delivery adapter route no longer matches its inbound source',
    });
  }
  return undefined;
}

async function blockLeasedOutbound(
  transaction: Queryable,
  lease: OutboundDeliveryLease,
  outbound: LockedOutboundRow,
  failure: Readonly<{ errorCode: string; operatorSafeSummary: string }>,
  attemptId: string,
  completedAt: Date,
): Promise<OutboundDeliveryTerminalState> {
  const updated = await transaction.query(
    `${terminalUpdateSql('blocked')}
     AND status = 'leased'
     AND attempt_count = $3
     AND lease_owner = $4
     AND lease_token = $7
     AND lease_outbox_event_id = $8
     AND lease_consumer_name = $9
     AND lease_expires_at > clock_timestamp()`,
    [
      outbound.household_id,
      outbound.id,
      lease.attemptNumber,
      lease.leaseOwner,
      failure.errorCode,
      failure.operatorSafeSummary,
      lease.leaseToken,
      lease.triggerOutboxEventId,
      lease.locator.consumerName,
    ],
  );
  if (updated.rowCount !== 1) throw new OutboundDeliveryLeaseConflictError();
  await insertDeliveryAttempt(transaction, {
    id: attemptId,
    row: outbound,
    triggerOutboxEventId: lease.triggerOutboxEventId,
    result: 'blocked',
    errorCode: failure.errorCode,
    operatorSafeSummary: failure.operatorSafeSummary,
    completedAt,
  });
  const terminalResult = await transaction.query<LockedOutboundRow>(
    `SELECT ${outboundSelectColumns()}
     FROM outbound_messages
     WHERE household_id = $1 AND id = $2`,
    [outbound.household_id, outbound.id],
  );
  const terminal = terminalResult.rows[0];
  if (terminal === undefined) throw new OutboundDeliveryPersistenceError();
  return mapTerminal(lease.locator, terminal);
}

function assertCurrentLease(row: LockedOutboundRow, lease: OutboundDeliveryLease, now: Date): void {
  if (
    row.status !== 'leased' ||
    row.attempt_count !== lease.attemptNumber ||
    row.max_attempts !== lease.maxAttempts ||
    row.lease_owner !== lease.leaseOwner ||
    row.lease_token !== lease.leaseToken ||
    row.lease_outbox_event_id !== lease.triggerOutboxEventId ||
    row.lease_consumer_name !== lease.locator.consumerName ||
    row.version !== lease.rowVersion ||
    row.lease_expires_at === null ||
    toDate(row.lease_expires_at).valueOf() <= now.valueOf()
  ) {
    throw new OutboundDeliveryLeaseConflictError();
  }
}

function isCurrentExpiredCandidate(
  row: LockedOutboundRow,
  candidate: ExpiredOutboundCandidate,
): boolean {
  return (
    row.status === candidate.status &&
    row.attempt_count === candidate.attempt_count &&
    row.version === candidate.version &&
    row.lease_outbox_event_id === candidate.lease_outbox_event_id &&
    row.lease_consumer_name === candidate.lease_consumer_name &&
    row.lease_owner === candidate.lease_owner &&
    row.lease_token === candidate.lease_token &&
    row.lease_expires_at !== null &&
    toDate(row.lease_expires_at).valueOf() === toDate(candidate.lease_expires_at).valueOf()
  );
}

async function lockFencedSending(
  transaction: Queryable,
  fencing: OutboundDeliveryFencing,
): Promise<RecordableOutboundRow | undefined> {
  const normalized = normalizeFencing(fencing);
  const result = await transaction.query<RecordableOutboundRow>(
    `SELECT ${outboundSelectColumns()}, created_at
     FROM outbound_messages
     WHERE household_id = $1
       AND id = $2
       AND member_id = $3
       AND binding_id = $4
       AND status = 'sending'
       AND attempt_count = $5
       AND lease_owner = $6
       AND lease_token = $7
       AND lease_outbox_event_id = $8
       AND lease_consumer_name = $9
       AND lease_expires_at > clock_timestamp()
     FOR UPDATE`,
    [
      normalized.locator.householdId,
      normalized.locator.outboundMessageId,
      normalized.locator.memberId,
      normalized.locator.bindingId,
      normalized.attemptNumber,
      normalized.leaseOwner,
      normalized.leaseToken,
      normalized.triggerOutboxEventId,
      normalized.locator.consumerName,
    ],
  );
  return result.rows[0];
}

interface InsertAttemptInput {
  readonly id: string;
  readonly row: RecordableOutboundRow | LockedOutboundRow;
  readonly triggerOutboxEventId: string;
  readonly result:
    'delivered' | 'retryable_failure' | 'permanent_failure' | 'uncertain' | 'blocked';
  readonly providerCode?: string;
  readonly errorCode?: string;
  readonly operatorSafeSummary?: string;
  readonly durationMs?: number;
  readonly completedAt: Date;
}

async function insertDeliveryAttempt(
  transaction: Queryable,
  input: InsertAttemptInput,
): Promise<void> {
  if (
    input.row.lease_owner === null ||
    input.row.lease_token === null ||
    input.row.attempt_count < 1
  ) {
    throw new OutboundDeliveryPersistenceError('Delivery attempt is missing fencing metadata');
  }
  await expectOne(
    transaction.query(
      `INSERT INTO delivery_attempts
        (id, household_id, outbound_message_id, trigger_outbox_event_id,
         attempt_number, lease_owner, lease_token, result, provider_code,
         error_code, error_summary, duration_ms, started_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        input.id,
        input.row.household_id,
        input.row.id,
        input.triggerOutboxEventId,
        input.row.attempt_count,
        input.row.lease_owner,
        input.row.lease_token,
        input.result,
        input.providerCode ?? null,
        input.errorCode ?? null,
        input.operatorSafeSummary ?? null,
        input.durationMs ?? null,
        input.row.sending_started_at === null ? null : toDate(input.row.sending_started_at),
        input.completedAt,
      ],
    ),
  );
}

async function insertDeliveryOutbox(
  transaction: Queryable,
  householdId: string,
  outboundMessageId: string,
  outboxEventId: string,
  nextAttemptNumber: number,
  maxAttempts: number,
  availableAt: Date,
  createdAt: Date,
): Promise<void> {
  const payload = JSON.stringify({ outboundMessageId });
  await expectOne(
    transaction.query(
      `INSERT INTO outbox_events
        (id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
         idempotency_key, payload_fingerprint, payload, status, attempt_count,
         max_attempts, available_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'outbound_message', $5, $6, $7, $8::jsonb,
               'pending', 0, $9, $10, $11, $11)`,
      [
        outboxEventId,
        householdId,
        OUTBOUND_DELIVERY_QUEUE,
        OUTBOUND_MESSAGE_REQUESTED_EVENT,
        outboundMessageId,
        `outbound.message.requested.v1.${outboundMessageId}.${nextAttemptNumber}`,
        createHash('sha256').update(payload, 'utf8').digest('hex'),
        payload,
        maxAttempts,
        availableAt,
        createdAt,
      ],
    ),
  );
}

function terminalUpdateSql(status: 'blocked' | 'failed_permanent' | 'send_uncertain'): string {
  const blockedAt = status === 'blocked' ? 'clock_timestamp()' : 'NULL';
  const uncertainAt = status === 'send_uncertain' ? 'clock_timestamp()' : 'NULL';
  return `UPDATE outbound_messages
          SET status = '${status}',
              lease_outbox_event_id = NULL,
              lease_consumer_name = NULL,
              lease_owner = NULL,
              lease_token = NULL,
              lease_expires_at = NULL,
              last_error_code = $5,
              last_error_summary = $6,
              last_failed_at = clock_timestamp(),
              blocked_at = ${blockedAt},
              uncertain_at = ${uncertainAt},
              version = version + 1,
              updated_at = clock_timestamp()
          WHERE household_id = $1
            AND id = $2`;
}

function outboundSelectColumns(): string {
  return `id, household_id, member_id, binding_id, source_inbound_event_id,
          source_inbound_message_id, response_message_id,
          expected_delivery_outbox_event_id, channel, adapter_id, adapter_version,
          membership_version, binding_version, kind, business_fingerprint,
          target_account_id_ciphertext, target_external_user_id_ciphertext,
          status, attempt_count, max_attempts, version, available_at,
          lease_outbox_event_id, lease_consumer_name, lease_owner, lease_token,
          lease_expires_at, sending_started_at, channel_message_id,
          delivery_confirmed, last_error_code, last_error_summary, updated_at`;
}

function outboundReturningColumns(): string {
  return outboundSelectColumns()
    .split(',')
    .map((column) => column.trim())
    .join(', ');
}

function mapTerminal(
  locator: OutboundDeliveryLocator,
  row: LockedOutboundRow,
): OutboundDeliveryTerminalState {
  if (!isTerminalStatus(row.status)) {
    throw new OutboundDeliveryPersistenceError('Outbound row is not terminal');
  }
  return Object.freeze({
    locator,
    status: row.status,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    channelMessageId: row.channel_message_id ?? undefined,
    deliveryConfirmed: row.delivery_confirmed ?? undefined,
    errorCode: row.last_error_code ?? undefined,
    operatorSafeSummary: row.last_error_summary ?? undefined,
    updatedAt: toIsoString(row.updated_at),
  });
}

function isTerminalStatus(
  status: OutboundDeliveryStatus,
): status is OutboundDeliveryTerminalStatus {
  return (
    status === 'delivered' ||
    status === 'failed_permanent' ||
    status === 'blocked' ||
    status === 'send_uncertain'
  );
}

interface OutboundCoordinates {
  readonly outboundMessageId: string;
  readonly responseMessageId: string;
  readonly householdId: string;
  readonly memberId: string;
  readonly bindingId: string;
  readonly sourceInboundEventId: string;
  readonly channel: string;
}

function outboundCoordinates(row: LockedOutboundRow): OutboundCoordinates {
  return Object.freeze({
    outboundMessageId: row.id,
    responseMessageId: row.response_message_id,
    householdId: row.household_id,
    memberId: row.member_id,
    bindingId: row.binding_id,
    sourceInboundEventId: row.source_inbound_event_id,
    channel: row.channel,
  });
}

function outboundStoredBodyContext(coordinates: OutboundCoordinates): FieldProtectionContext {
  return {
    purpose: OUTBOUND_REPLY_BODY_PROTECTION_PURPOSE,
    recordId: coordinates.responseMessageId,
    householdId: coordinates.householdId,
    memberId: coordinates.memberId,
    channel: coordinates.channel,
    fieldName: 'body',
    relatedRecordIds: [
      coordinates.outboundMessageId,
      coordinates.sourceInboundEventId,
      coordinates.bindingId,
    ],
  };
}

function outboundStoredTargetContext(
  purpose: string,
  coordinates: OutboundCoordinates,
  fieldName: string,
): FieldProtectionContext {
  return {
    purpose,
    recordId: coordinates.outboundMessageId,
    householdId: coordinates.householdId,
    memberId: coordinates.memberId,
    channel: coordinates.channel,
    fieldName,
    relatedRecordIds: [coordinates.bindingId, coordinates.sourceInboundEventId],
  };
}

function normalizeFindLocatorInput(
  input: FindOutboundDeliveryLocatorInput,
): FindOutboundDeliveryLocatorInput {
  const householdId = requireHouseholdScope(input.householdId);
  validUuid(householdId, 'householdId');
  validUuid(input.outboxEventId, 'outboxEventId');
  assertPattern(input.consumerName, CONSUMER_PATTERN, 'consumerName');
  return Object.freeze({
    householdId,
    outboxEventId: input.outboxEventId,
    consumerName: input.consumerName,
  });
}

function normalizeLocator(locator: OutboundDeliveryLocator): OutboundDeliveryLocator {
  const householdId = requireHouseholdScope(locator.householdId);
  for (const [value, name] of [
    [householdId, 'householdId'],
    [locator.outboundMessageId, 'outboundMessageId'],
    [locator.memberId, 'memberId'],
    [locator.bindingId, 'bindingId'],
    [locator.triggerOutboxEventId, 'triggerOutboxEventId'],
  ] as const) {
    validUuid(value, name);
  }
  assertPattern(locator.consumerName, CONSUMER_PATTERN, 'consumerName');
  return Object.freeze({ ...locator, householdId });
}

function normalizeAcquireInput(
  input: AcquireOutboundDeliveryLeaseInput,
): Required<AcquireOutboundDeliveryLeaseInput> {
  const locator = normalizeLocator(input.locator);
  validSafeString(input.workerId, 1, 128, 'workerId');
  return Object.freeze({
    locator,
    workerId: input.workerId,
    leaseMs: boundedInteger(
      input.leaseMs ?? DEFAULT_OUTBOUND_DELIVERY_LEASE_MS,
      1,
      MAX_LEASE_MS,
      'leaseMs',
    ),
  });
}

function normalizeLease(lease: OutboundDeliveryLease): OutboundDeliveryLease {
  const fencing = normalizeFencing(lease);
  boundedInteger(lease.maxAttempts, 1, 25, 'maxAttempts');
  boundedInteger(lease.rowVersion, 1, Number.MAX_SAFE_INTEGER, 'rowVersion');
  const leasedUntil = toIsoString(lease.leasedUntil);
  return Object.freeze({
    ...fencing,
    maxAttempts: lease.maxAttempts,
    leasedUntil,
    rowVersion: lease.rowVersion,
  });
}

function normalizeFencing(fencing: OutboundDeliveryFencing): OutboundDeliveryFencing {
  const locator = normalizeLocator(fencing.locator);
  if (fencing.triggerOutboxEventId !== locator.triggerOutboxEventId) {
    throw new OutboundDeliveryValidationError('Fencing outbox does not match locator');
  }
  boundedInteger(fencing.attemptNumber, 1, 25, 'attemptNumber');
  validSafeString(fencing.leaseOwner, 1, 128, 'leaseOwner');
  assertPattern(fencing.leaseToken, TOKEN_PATTERN, 'leaseToken');
  return Object.freeze({
    locator,
    triggerOutboxEventId: fencing.triggerOutboxEventId,
    attemptNumber: fencing.attemptNumber,
    leaseOwner: fencing.leaseOwner,
    leaseToken: fencing.leaseToken,
  });
}

function normalizeDeliveredInput(
  input: RecordOutboundDeliveredInput,
): RecordOutboundDeliveredInput {
  const fencing = normalizeFencing(input);
  validSafeString(input.channelMessageId, 1, 512, 'channelMessageId');
  if (input.delivered !== undefined && typeof input.delivered !== 'boolean') {
    throw new OutboundDeliveryValidationError('delivered must be a boolean');
  }
  if (input.durationMs !== undefined) boundedInteger(input.durationMs, 0, 86_400_000, 'durationMs');
  return Object.freeze({
    ...fencing,
    channelMessageId: input.channelMessageId,
    ...(input.delivered === undefined ? {} : { delivered: input.delivered }),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
  });
}

function normalizeFailureInput<T extends OutboundDeliveryFailureInput>(input: T): T {
  const fencing = normalizeFencing(input);
  assertApprovedFailure(input.errorCode, input.operatorSafeSummary, OUTBOUND_FAILURE_SUMMARIES);
  if (input.providerCode !== undefined) {
    throw new OutboundDeliveryValidationError(
      'providerCode requires a provider-specific persistence allowlist',
    );
  }
  if (input.durationMs !== undefined) boundedInteger(input.durationMs, 0, 86_400_000, 'durationMs');
  return Object.freeze({
    ...fencing,
    errorCode: input.errorCode,
    operatorSafeSummary: input.operatorSafeSummary,
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
  }) as T;
}

function normalizeRetryableInput(
  input: RecordOutboundRetryableFailureInput,
): RecordOutboundRetryableFailureInput {
  const failure = normalizeFailureInput(input);
  const retryAt = validDate(input.retryAt, 'retryAt');
  return Object.freeze({ ...failure, retryAt });
}

export type OnboardingDeliveryStatus = OutboundDeliveryStatus;
export type OnboardingDeliveryTerminalStatus = OutboundDeliveryTerminalStatus;

export interface ClaimOnboardingDeliveryInput {
  readonly adapterId: string;
  readonly adapterVersion: string;
  readonly workerId: string;
  readonly limit?: number;
  readonly leaseMs?: number;
}

export interface OnboardingDeliveryLocator {
  readonly onboardingOutboundMessageId: string;
  readonly adapterId: string;
  readonly adapterVersion: string;
  readonly channel: string;
}

export interface OnboardingDeliveryFencing {
  readonly locator: OnboardingDeliveryLocator;
  readonly attemptNumber: number;
  readonly leaseOwner: string;
  readonly leaseToken: string;
}

export interface OnboardingDeliveryLease extends OnboardingDeliveryFencing {
  readonly maxAttempts: number;
  readonly leasedUntil: string;
  readonly rowVersion: number;
}

export interface AuthorizedOnboardingSend extends OnboardingDeliveryFencing {
  readonly maxAttempts: number;
  readonly leaseExpiresAt: string;
  readonly idempotencyKey: string;
  readonly targetAccountId: string;
  readonly targetExternalUserId: string;
  readonly templateKey: typeof ONBOARDING_TEMPLATE_KEY;
  readonly templateVersion: typeof ONBOARDING_TEMPLATE_VERSION;
  readonly createdAt: string;
  readonly availableAt: string;
}

export interface OnboardingDeliveryTerminalState {
  readonly locator: OnboardingDeliveryLocator;
  readonly status: OnboardingDeliveryTerminalStatus;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly channelMessageId: string | undefined;
  readonly deliveryConfirmed: boolean | undefined;
  readonly errorCode: string | undefined;
  readonly operatorSafeSummary: string | undefined;
  readonly updatedAt: string;
}

export type OnboardingDeliveryAuthorizationResult =
  | Readonly<{ kind: 'authorized'; delivery: AuthorizedOnboardingSend }>
  | Readonly<{ kind: 'blocked'; terminal: OnboardingDeliveryTerminalState }>;

export interface OnboardingDeliveryFailureInput extends OnboardingDeliveryFencing {
  readonly errorCode: string;
  readonly operatorSafeSummary: string;
  readonly providerCode?: string;
  readonly durationMs?: number;
}

export interface RecordOnboardingDeliveredInput extends OnboardingDeliveryFencing {
  readonly channelMessageId: string;
  readonly delivered?: boolean;
  readonly durationMs?: number;
}

export interface RecordOnboardingRetryableFailureInput extends OnboardingDeliveryFailureInput {
  readonly retryAt: Date;
}

export type RecordOnboardingPermanentFailureInput = OnboardingDeliveryFailureInput;
export type RecordOnboardingSendUncertainInput = OnboardingDeliveryFailureInput;

export interface OnboardingDeliveryRecordResult {
  readonly status: OnboardingDeliveryStatus;
  readonly terminal: boolean;
}

export interface RecoverOnboardingDeliveryLeasesResult {
  readonly retryWait: number;
  readonly failedPermanent: number;
  readonly sendUncertain: number;
}

export interface PgOnboardingDeliveryRepositoryOptions {
  readonly transactionPort: TransactionPort;
  readonly fieldProtector?: FieldProtector;
  readonly now?: () => Date;
}

interface OnboardingRow {
  readonly id: string;
  readonly channel: string;
  readonly adapter_id: string;
  readonly adapter_version: string;
  readonly address_fingerprint: string;
  readonly account_id_ciphertext: Uint8Array;
  readonly target_external_user_id_ciphertext: Uint8Array;
  readonly template_key: string;
  readonly template_version: number;
  readonly idempotency_key: string;
  readonly status: OnboardingDeliveryStatus;
  readonly version: number;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly available_at: DateColumn;
  readonly lease_owner: string | null;
  readonly lease_token: string | null;
  readonly lease_expires_at: DateColumn | null;
  readonly sending_started_at: DateColumn | null;
  readonly channel_message_id: string | null;
  readonly delivery_confirmed: boolean | null;
  readonly last_error_code: string | null;
  readonly last_error_summary: string | null;
  readonly created_at: DateColumn;
  readonly updated_at: DateColumn;
}

interface OnboardingIdRow {
  readonly id: string;
}

/** Fenced service-only sender for the immutable unbound onboarding template. */
export class PgOnboardingDeliveryRepository {
  readonly #transactions: TransactionPort;
  readonly #protector: FieldProtector;

  constructor(options: PgOnboardingDeliveryRepositoryOptions) {
    if (options.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = options.transactionPort;
    this.#protector = options.fieldProtector;
  }

  async claimReady(
    input: ClaimOnboardingDeliveryInput,
    signal?: AbortSignal,
  ): Promise<readonly OnboardingDeliveryLease[]> {
    const normalized = normalizeOnboardingClaim(input);
    return this.#transactions.withTransaction(async (transaction) => {
      const candidates = await transaction.query<OnboardingIdRow>(
        `SELECT id
         FROM onboarding_outbound_messages
         WHERE adapter_id = $1
           AND adapter_version = $2
           AND status IN ('pending', 'retry_wait')
           AND available_at <= clock_timestamp()
           AND attempt_count < max_attempts
         ORDER BY available_at, created_at, id
         FOR UPDATE SKIP LOCKED
         LIMIT $3`,
        [normalized.adapterId, normalized.adapterVersion, normalized.limit],
      );
      const leases: OnboardingDeliveryLease[] = [];
      for (const candidate of candidates.rows) {
        const leaseToken = randomBytes(32).toString('hex');
        const claimed = await transaction.query<OnboardingRow>(
          `UPDATE onboarding_outbound_messages
           SET status = 'leased',
               attempt_count = attempt_count + 1,
               lease_owner = $2,
               lease_token = $3,
               lease_expires_at = clock_timestamp() + ($4::integer * interval '1 millisecond'),
               last_error_code = NULL,
               last_error_summary = NULL,
               last_failed_at = NULL,
               version = version + 1,
               updated_at = clock_timestamp()
           WHERE id = $1
             AND adapter_id = $5
             AND adapter_version = $6
             AND status IN ('pending', 'retry_wait')
             AND available_at <= clock_timestamp()
             AND attempt_count < max_attempts
           RETURNING ${onboardingSelectColumns()}`,
          [
            candidate.id,
            normalized.workerId,
            leaseToken,
            normalized.leaseMs,
            normalized.adapterId,
            normalized.adapterVersion,
          ],
        );
        const row = claimed.rows[0];
        if (
          row === undefined ||
          row.lease_owner === null ||
          row.lease_token === null ||
          row.lease_expires_at === null
        ) {
          continue;
        }
        leases.push(
          Object.freeze({
            locator: onboardingLocator(row),
            attemptNumber: row.attempt_count,
            maxAttempts: row.max_attempts,
            leaseOwner: row.lease_owner,
            leaseToken: row.lease_token,
            leasedUntil: toIsoString(row.lease_expires_at),
            rowVersion: row.version,
          }),
        );
      }
      return Object.freeze(leases);
    }, signal);
  }

  async authorizeAndStartSend(
    lease: OnboardingDeliveryLease,
    signal?: AbortSignal,
  ): Promise<OnboardingDeliveryAuthorizationResult> {
    const normalized = normalizeOnboardingLease(lease);
    return this.#transactions.withTransaction(async (transaction) => {
      const row = await lockOnboardingLease(transaction, normalized);
      await lockChannelIdentityAddress(transaction, row.channel, row.address_fingerprint);
      const knownBinding = await transaction.query<ConsumptionRow>(
        `SELECT EXISTS (
           SELECT 1
           FROM channel_identities AS identity
           WHERE identity.channel = $1
             AND identity.address_fingerprint = $2
         ) AS exists`,
        [row.channel, row.address_fingerprint],
      );
      if (knownBinding.rows[0]?.exists === true) {
        const blocked = await transaction.query<OnboardingRow>(
          `UPDATE onboarding_outbound_messages
           SET status = 'blocked',
               lease_owner = NULL,
               lease_token = NULL,
               lease_expires_at = NULL,
               last_error_code = 'ONBOARDING_IDENTITY_ALREADY_KNOWN',
               last_error_summary = 'Onboarding suppressed because the identity is already known',
               last_failed_at = clock_timestamp(),
               blocked_at = clock_timestamp(),
               version = version + 1,
               updated_at = clock_timestamp()
           WHERE id = $1
             AND status = 'leased'
             AND attempt_count = $2
             AND lease_owner = $3
             AND lease_token = $4
             AND lease_expires_at > clock_timestamp()
             AND version = $5
           RETURNING ${onboardingSelectColumns()}`,
          [
            row.id,
            normalized.attemptNumber,
            normalized.leaseOwner,
            normalized.leaseToken,
            row.version,
          ],
        );
        const terminal = blocked.rows[0];
        if (terminal === undefined) throw new OutboundDeliveryLeaseConflictError();
        return Object.freeze({
          kind: 'blocked' as const,
          terminal: mapOnboardingTerminal(terminal),
        });
      }

      const started = await transaction.query<OnboardingRow>(
        `UPDATE onboarding_outbound_messages
         SET status = 'sending',
             sending_started_at = clock_timestamp(),
             version = version + 1,
             updated_at = clock_timestamp()
         WHERE id = $1
           AND status = 'leased'
           AND attempt_count = $2
           AND lease_owner = $3
           AND lease_token = $4
           AND lease_expires_at > clock_timestamp()
           AND version = $5
         RETURNING ${onboardingSelectColumns()}`,
        [
          row.id,
          normalized.attemptNumber,
          normalized.leaseOwner,
          normalized.leaseToken,
          row.version,
        ],
      );
      const sending = started.rows[0];
      if (sending === undefined) throw new OutboundDeliveryLeaseConflictError();
      if (
        sending.template_key !== ONBOARDING_TEMPLATE_KEY ||
        sending.template_version !== ONBOARDING_TEMPLATE_VERSION
      ) {
        throw new OutboundDeliveryPersistenceError('Onboarding template is not approved');
      }
      const [targetAccountId, targetExternalUserId] = await Promise.all([
        this.#protector.revealString(
          validCiphertext(sending.account_id_ciphertext, MAX_LOCATOR_CIPHERTEXT_BYTES),
          onboardingTargetContext(ONBOARDING_ACCOUNT_PROTECTION_PURPOSE, sending, 'accountId'),
        ),
        this.#protector.revealString(
          validCiphertext(sending.target_external_user_id_ciphertext, MAX_LOCATOR_CIPHERTEXT_BYTES),
          onboardingTargetContext(
            ONBOARDING_EXTERNAL_USER_PROTECTION_PURPOSE,
            sending,
            'externalUserId',
          ),
        ),
      ]);
      return Object.freeze({
        kind: 'authorized' as const,
        delivery: Object.freeze({
          locator: onboardingLocator(sending),
          attemptNumber: sending.attempt_count,
          maxAttempts: sending.max_attempts,
          leaseOwner: normalized.leaseOwner,
          leaseToken: normalized.leaseToken,
          leaseExpiresAt: toIsoString(
            requiredLeaseExpiry(sending.lease_expires_at, 'Onboarding sending lease is incomplete'),
          ),
          idempotencyKey: sending.idempotency_key,
          targetAccountId,
          targetExternalUserId,
          templateKey: ONBOARDING_TEMPLATE_KEY,
          templateVersion: ONBOARDING_TEMPLATE_VERSION,
          createdAt: toIsoString(sending.created_at),
          availableAt: toIsoString(sending.available_at),
        }),
      });
    }, signal);
  }

  async recordDelivered(
    input: RecordOnboardingDeliveredInput,
    signal?: AbortSignal,
  ): Promise<OnboardingDeliveryRecordResult | undefined> {
    const normalized = normalizeOnboardingDelivered(input);
    return this.#transactions.withTransaction(
      (transaction) =>
        recordOnboardingOutcome(transaction, normalized, {
          kind: 'delivered',
          channelMessageId: normalized.channelMessageId,
          deliveryConfirmed: normalized.delivered ?? false,
        }),
      signal,
    );
  }

  async recordRetryableFailure(
    input: RecordOnboardingRetryableFailureInput,
    signal?: AbortSignal,
  ): Promise<OnboardingDeliveryRecordResult | undefined> {
    const normalized = normalizeOnboardingRetryable(input);
    return this.#transactions.withTransaction(
      (transaction) =>
        recordOnboardingOutcome(transaction, normalized, {
          kind: 'retryable',
          errorCode: normalized.errorCode,
          operatorSafeSummary: normalized.operatorSafeSummary,
          retryAt: normalized.retryAt,
        }),
      signal,
    );
  }

  async recordPermanentFailure(
    input: RecordOnboardingPermanentFailureInput,
    signal?: AbortSignal,
  ): Promise<OnboardingDeliveryRecordResult | undefined> {
    const normalized = normalizeOnboardingFailure(input);
    return this.#transactions.withTransaction(
      (transaction) =>
        recordOnboardingOutcome(transaction, normalized, {
          kind: 'permanent',
          errorCode: normalized.errorCode,
          operatorSafeSummary: normalized.operatorSafeSummary,
        }),
      signal,
    );
  }

  async recordSendUncertain(
    input: RecordOnboardingSendUncertainInput,
    signal?: AbortSignal,
  ): Promise<OnboardingDeliveryRecordResult | undefined> {
    const normalized = normalizeOnboardingFailure(input);
    return this.#transactions.withTransaction(
      (transaction) =>
        recordOnboardingOutcome(transaction, normalized, {
          kind: 'uncertain',
          errorCode: normalized.errorCode,
          operatorSafeSummary: normalized.operatorSafeSummary,
        }),
      signal,
    );
  }

  async findTerminalState(
    locator: OnboardingDeliveryLocator,
  ): Promise<OnboardingDeliveryTerminalState | undefined> {
    const normalized = normalizeOnboardingLocator(locator);
    return this.#transactions.withTransaction(async (transaction) => {
      const result = await transaction.query<OnboardingRow>(
        `SELECT ${onboardingSelectColumns()}
         FROM onboarding_outbound_messages
         WHERE id = $1
           AND adapter_id = $2
           AND adapter_version = $3
           AND channel = $4
           AND status IN ('delivered', 'failed_permanent', 'blocked', 'send_uncertain')
         FOR UPDATE`,
        [
          normalized.onboardingOutboundMessageId,
          normalized.adapterId,
          normalized.adapterVersion,
          normalized.channel,
        ],
      );
      const row = result.rows[0];
      return row === undefined ? undefined : mapOnboardingTerminal(row);
    });
  }

  async recoverExpiredLeases(
    adapterId: string,
    adapterVersion: string,
    limit = 100,
  ): Promise<RecoverOnboardingDeliveryLeasesResult> {
    assertPattern(adapterId, ROUTE_PATTERN, 'adapterId');
    assertPattern(adapterVersion, VERSION_PATTERN, 'adapterVersion');
    const normalizedLimit = boundedInteger(limit, 1, 500, 'limit');
    return this.#transactions.withTransaction(async (transaction) => {
      const expired = await transaction.query<OnboardingRow>(
        `SELECT ${onboardingSelectColumns()}
         FROM onboarding_outbound_messages
         WHERE adapter_id = $1
           AND adapter_version = $2
           AND status IN ('leased', 'sending')
           AND lease_expires_at <= clock_timestamp()
         ORDER BY lease_expires_at, id
         FOR UPDATE SKIP LOCKED
         LIMIT $3`,
        [adapterId, adapterVersion, normalizedLimit],
      );
      const counters = { retryWait: 0, failedPermanent: 0, sendUncertain: 0 };
      for (const row of expired.rows) {
        if (row.lease_token === null) {
          throw new OutboundDeliveryPersistenceError('Onboarding lease is incomplete');
        }
        if (row.status === 'sending') {
          await updateExpiredOnboarding(
            transaction,
            row,
            'send_uncertain',
            'ONBOARDING_SEND_OUTCOME_UNKNOWN',
            'Onboarding send lease expired before a durable channel result',
          );
          counters.sendUncertain += 1;
        } else if (row.attempt_count >= row.max_attempts) {
          await updateExpiredOnboarding(
            transaction,
            row,
            'failed_permanent',
            'ONBOARDING_RETRY_BUDGET_EXHAUSTED',
            'Onboarding lease expired after the retry budget was exhausted',
          );
          counters.failedPermanent += 1;
        } else {
          await updateExpiredOnboarding(
            transaction,
            row,
            'retry_wait',
            'ONBOARDING_LEASE_EXPIRED',
            'Onboarding lease expired before transport started',
          );
          counters.retryWait += 1;
        }
      }
      return Object.freeze(counters);
    });
  }
}

type OnboardingRecordOutcome =
  | Readonly<{
      kind: 'delivered';
      channelMessageId: string;
      deliveryConfirmed: boolean;
    }>
  | Readonly<{
      kind: 'retryable';
      errorCode: string;
      operatorSafeSummary: string;
      retryAt: Date;
    }>
  | Readonly<{
      kind: 'permanent' | 'uncertain';
      errorCode: string;
      operatorSafeSummary: string;
    }>;

async function lockOnboardingLease(
  transaction: Queryable,
  lease: OnboardingDeliveryLease,
): Promise<OnboardingRow> {
  const result = await transaction.query<OnboardingRow>(
    `SELECT ${onboardingSelectColumns()}
     FROM onboarding_outbound_messages
     WHERE id = $1
       AND adapter_id = $2
       AND adapter_version = $3
       AND channel = $4
       AND status = 'leased'
       AND attempt_count = $5
       AND lease_owner = $6
       AND lease_token = $7
       AND lease_expires_at > clock_timestamp()
       AND version = $8
     FOR UPDATE`,
    [
      lease.locator.onboardingOutboundMessageId,
      lease.locator.adapterId,
      lease.locator.adapterVersion,
      lease.locator.channel,
      lease.attemptNumber,
      lease.leaseOwner,
      lease.leaseToken,
      lease.rowVersion,
    ],
  );
  const row = result.rows[0];
  if (row === undefined) throw new OutboundDeliveryLeaseConflictError();
  return row;
}

async function recordOnboardingOutcome(
  transaction: Queryable,
  fencing: OnboardingDeliveryFencing,
  outcome: OnboardingRecordOutcome,
): Promise<OnboardingDeliveryRecordResult | undefined> {
  const row = await lockFencedOnboardingSending(transaction, fencing);
  if (row === undefined) return undefined;
  if (outcome.kind === 'delivered') {
    const result = await transaction.query(
      `UPDATE onboarding_outbound_messages
       SET status = 'delivered',
           lease_owner = NULL,
           lease_token = NULL,
           lease_expires_at = NULL,
           channel_message_id = $5,
           delivery_confirmed = $6,
           delivered_at = clock_timestamp(),
           version = version + 1,
           updated_at = clock_timestamp()
       WHERE id = $1
         AND status = 'sending'
         AND attempt_count = $2
         AND lease_owner = $3
         AND lease_token = $4`,
      [
        row.id,
        fencing.attemptNumber,
        fencing.leaseOwner,
        fencing.leaseToken,
        outcome.channelMessageId,
        outcome.deliveryConfirmed,
      ],
    );
    return result.rowCount === 1
      ? Object.freeze({ status: 'delivered' as const, terminal: true })
      : undefined;
  }
  const exhausted = row.attempt_count >= row.max_attempts;
  const status: OnboardingDeliveryStatus =
    outcome.kind === 'uncertain'
      ? 'send_uncertain'
      : outcome.kind === 'permanent' || exhausted
        ? 'failed_permanent'
        : 'retry_wait';
  const errorCode =
    outcome.kind === 'retryable' && exhausted
      ? 'ONBOARDING_RETRY_BUDGET_EXHAUSTED'
      : outcome.errorCode;
  const summary =
    outcome.kind === 'retryable' && exhausted
      ? 'Retryable onboarding failure exhausted the delivery budget'
      : outcome.operatorSafeSummary;
  const result = await transaction.query(
    `UPDATE onboarding_outbound_messages
     SET status = $5,
         available_at = $6,
         lease_owner = NULL,
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error_code = $7,
         last_error_summary = $8,
         last_failed_at = clock_timestamp(),
         uncertain_at = CASE WHEN $5 = 'send_uncertain' THEN clock_timestamp() ELSE NULL END,
         version = version + 1,
         updated_at = clock_timestamp()
     WHERE id = $1
       AND status = 'sending'
       AND attempt_count = $2
       AND lease_owner = $3
       AND lease_token = $4`,
    [
      row.id,
      fencing.attemptNumber,
      fencing.leaseOwner,
      fencing.leaseToken,
      status,
      outcome.kind === 'retryable' && !exhausted ? outcome.retryAt : row.available_at,
      errorCode,
      summary,
    ],
  );
  return result.rowCount === 1
    ? Object.freeze({ status, terminal: status !== 'retry_wait' })
    : undefined;
}

async function lockFencedOnboardingSending(
  transaction: Queryable,
  fencing: OnboardingDeliveryFencing,
): Promise<OnboardingRow | undefined> {
  const normalized = normalizeOnboardingFencing(fencing);
  const result = await transaction.query<OnboardingRow>(
    `SELECT ${onboardingSelectColumns()}
     FROM onboarding_outbound_messages
     WHERE id = $1
       AND adapter_id = $2
       AND adapter_version = $3
       AND channel = $4
       AND status = 'sending'
       AND attempt_count = $5
       AND lease_owner = $6
       AND lease_token = $7
       AND lease_expires_at > clock_timestamp()
     FOR UPDATE`,
    [
      normalized.locator.onboardingOutboundMessageId,
      normalized.locator.adapterId,
      normalized.locator.adapterVersion,
      normalized.locator.channel,
      normalized.attemptNumber,
      normalized.leaseOwner,
      normalized.leaseToken,
    ],
  );
  return result.rows[0];
}

async function updateExpiredOnboarding(
  transaction: Queryable,
  row: OnboardingRow,
  status: 'retry_wait' | 'failed_permanent' | 'send_uncertain',
  errorCode: string,
  summary: string,
): Promise<void> {
  const result = await transaction.query(
    `UPDATE onboarding_outbound_messages
     SET status = $4,
         available_at = CASE WHEN $4 = 'retry_wait' THEN clock_timestamp() ELSE available_at END,
         lease_owner = NULL,
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error_code = $5,
         last_error_summary = $6,
         last_failed_at = clock_timestamp(),
         uncertain_at = CASE WHEN $4 = 'send_uncertain' THEN clock_timestamp() ELSE NULL END,
         version = version + 1,
         updated_at = clock_timestamp()
     WHERE id = $1
       AND status = $2
       AND lease_token = $3
       AND lease_expires_at <= clock_timestamp()`,
    [row.id, row.status, row.lease_token, status, errorCode, summary],
  );
  if (result.rowCount !== 1) throw new OutboundDeliveryLeaseConflictError();
}

function onboardingSelectColumns(): string {
  return `id, channel, adapter_id, adapter_version, address_fingerprint,
          account_id_ciphertext, target_external_user_id_ciphertext,
          template_key, template_version, idempotency_key, status, version,
          attempt_count, max_attempts, available_at, lease_owner, lease_token,
          lease_expires_at, sending_started_at, channel_message_id,
          delivery_confirmed, last_error_code, last_error_summary, created_at, updated_at`;
}

function onboardingLocator(row: OnboardingRow): OnboardingDeliveryLocator {
  return Object.freeze({
    onboardingOutboundMessageId: row.id,
    adapterId: row.adapter_id,
    adapterVersion: row.adapter_version,
    channel: row.channel,
  });
}

function mapOnboardingTerminal(row: OnboardingRow): OnboardingDeliveryTerminalState {
  if (!isTerminalStatus(row.status)) {
    throw new OutboundDeliveryPersistenceError('Onboarding row is not terminal');
  }
  return Object.freeze({
    locator: onboardingLocator(row),
    status: row.status,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    channelMessageId: row.channel_message_id ?? undefined,
    deliveryConfirmed: row.delivery_confirmed ?? undefined,
    errorCode: row.last_error_code ?? undefined,
    operatorSafeSummary: row.last_error_summary ?? undefined,
    updatedAt: toIsoString(row.updated_at),
  });
}

function onboardingTargetContext(
  purpose: string,
  row: OnboardingRow,
  fieldName: string,
): FieldProtectionContext {
  return {
    purpose,
    recordId: row.id,
    channel: row.channel,
    fieldName,
  };
}

function normalizeOnboardingClaim(
  input: ClaimOnboardingDeliveryInput,
): Required<ClaimOnboardingDeliveryInput> {
  assertPattern(input.adapterId, ROUTE_PATTERN, 'adapterId');
  assertPattern(input.adapterVersion, VERSION_PATTERN, 'adapterVersion');
  validSafeString(input.workerId, 1, 128, 'workerId');
  return Object.freeze({
    adapterId: input.adapterId,
    adapterVersion: input.adapterVersion,
    workerId: input.workerId,
    limit: boundedInteger(input.limit ?? 25, 1, 100, 'limit'),
    leaseMs: boundedInteger(
      input.leaseMs ?? DEFAULT_OUTBOUND_DELIVERY_LEASE_MS,
      1,
      MAX_LEASE_MS,
      'leaseMs',
    ),
  });
}

function normalizeOnboardingLocator(locator: OnboardingDeliveryLocator): OnboardingDeliveryLocator {
  validUuid(locator.onboardingOutboundMessageId, 'onboardingOutboundMessageId');
  assertPattern(locator.adapterId, ROUTE_PATTERN, 'adapterId');
  assertPattern(locator.adapterVersion, VERSION_PATTERN, 'adapterVersion');
  assertPattern(locator.channel, CHANNEL_PATTERN, 'channel');
  return Object.freeze({ ...locator });
}

function normalizeOnboardingFencing(fencing: OnboardingDeliveryFencing): OnboardingDeliveryFencing {
  const locator = normalizeOnboardingLocator(fencing.locator);
  boundedInteger(fencing.attemptNumber, 1, 25, 'attemptNumber');
  validSafeString(fencing.leaseOwner, 1, 128, 'leaseOwner');
  assertPattern(fencing.leaseToken, TOKEN_PATTERN, 'leaseToken');
  return Object.freeze({ ...fencing, locator });
}

function normalizeOnboardingLease(lease: OnboardingDeliveryLease): OnboardingDeliveryLease {
  const fencing = normalizeOnboardingFencing(lease);
  boundedInteger(lease.maxAttempts, 1, 25, 'maxAttempts');
  boundedInteger(lease.rowVersion, 1, Number.MAX_SAFE_INTEGER, 'rowVersion');
  return Object.freeze({
    ...fencing,
    maxAttempts: lease.maxAttempts,
    leasedUntil: toIsoString(lease.leasedUntil),
    rowVersion: lease.rowVersion,
  });
}

function normalizeOnboardingDelivered(
  input: RecordOnboardingDeliveredInput,
): RecordOnboardingDeliveredInput {
  const fencing = normalizeOnboardingFencing(input);
  validSafeString(input.channelMessageId, 1, 512, 'channelMessageId');
  if (input.delivered !== undefined && typeof input.delivered !== 'boolean') {
    throw new OutboundDeliveryValidationError('delivered must be a boolean');
  }
  return Object.freeze({
    ...fencing,
    channelMessageId: input.channelMessageId,
    ...(input.delivered === undefined ? {} : { delivered: input.delivered }),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
  });
}

function normalizeOnboardingFailure<T extends OnboardingDeliveryFailureInput>(input: T): T {
  normalizeOnboardingFencing(input);
  assertApprovedFailure(input.errorCode, input.operatorSafeSummary, ONBOARDING_FAILURE_SUMMARIES);
  if (input.providerCode !== undefined) {
    throw new OutboundDeliveryValidationError(
      'providerCode requires a provider-specific persistence allowlist',
    );
  }
  if (input.durationMs !== undefined) boundedInteger(input.durationMs, 0, 86_400_000, 'durationMs');
  return input;
}

function normalizeOnboardingRetryable(
  input: RecordOnboardingRetryableFailureInput,
): RecordOnboardingRetryableFailureInput {
  normalizeOnboardingFailure(input);
  return Object.freeze({ ...input, retryAt: validDate(input.retryAt, 'retryAt') });
}

function validUuid(value: string, fieldName: string): string {
  if (!UUID_V7_PATTERN.test(value) || !OpaqueIdSchema.safeParse(value).success) {
    throw new OutboundDeliveryValidationError(`${fieldName} must be a canonical UUIDv7`);
  }
  return value;
}

function assertPattern(value: string, pattern: RegExp, fieldName: string): void {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new OutboundDeliveryValidationError(`${fieldName} has an invalid format`);
  }
}

function assertApprovedFailure(
  errorCode: string,
  operatorSafeSummary: string,
  summaries: Readonly<Record<string, string>>,
): void {
  if (
    typeof errorCode !== 'string' ||
    typeof operatorSafeSummary !== 'string' ||
    summaries[errorCode] !== operatorSafeSummary
  ) {
    throw new OutboundDeliveryValidationError('Failure metadata is not an approved safe category');
  }
}

function boundedInteger(
  value: number,
  minimum: number,
  maximum: number,
  fieldName: string,
): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new OutboundDeliveryValidationError(`${fieldName} is outside its allowed range`);
  }
  return value;
}

function validSafeString(
  value: string,
  minimum: number,
  maximum: number,
  fieldName: string,
): string {
  if (
    typeof value !== 'string' ||
    value.length < minimum ||
    value.length > maximum ||
    containsControlCharacter(value)
  ) {
    throw new OutboundDeliveryValidationError(`${fieldName} is not an operator-safe value`);
  }
  return value;
}

function validFingerprint(value: string): string {
  if (value.length < 16 || value.length > 256 || containsControlCharacter(value)) {
    throw new FieldProtectionIntegrityError();
  }
  return value;
}

function validCiphertext(value: Uint8Array, maximum = MAX_CIPHERTEXT_BYTES): Uint8Array {
  if (!(value instanceof Uint8Array) || value.byteLength < 1 || value.byteLength > maximum) {
    throw new FieldProtectionIntegrityError();
  }
  return new Uint8Array(value);
}

function containsControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint <= 31 || codePoint === 127)) return true;
  }
  return false;
}

function validNow(now: () => Date): Date {
  return validDate(now(), 'clock');
}

function validDate(value: Date, fieldName: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) {
    throw new OutboundDeliveryValidationError(`${fieldName} must be a valid date`);
  }
  return new Date(value);
}

function toDate(value: DateColumn): Date {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(date.valueOf())) {
    throw new OutboundDeliveryPersistenceError('Database timestamp is invalid');
  }
  return date;
}

function requiredLeaseExpiry(value: DateColumn | null, message: string): DateColumn {
  if (value === null) throw new OutboundDeliveryPersistenceError(message);
  return value;
}

function toIsoString(value: DateColumn): string {
  return toDate(value).toISOString();
}

async function expectOne(result: Promise<Readonly<{ rowCount: number | null }>>): Promise<void> {
  if ((await result).rowCount !== 1) throw new OutboundDeliveryPersistenceError();
}

function createUuidV7(now: Date): string {
  const timestamp = now.valueOf();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 0xffffffffffff) {
    throw new OutboundDeliveryValidationError('UUIDv7 clock is invalid');
  }
  const timeHex = timestamp.toString(16).padStart(12, '0');
  const randomHex = randomBytes(9).toString('hex');
  const variant = ((Number.parseInt(randomHex[3] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${timeHex.slice(0, 8)}-${timeHex.slice(8)}-7${randomHex.slice(0, 3)}-${variant}${randomHex.slice(3, 6)}-${randomHex.slice(6, 18)}`;
}
