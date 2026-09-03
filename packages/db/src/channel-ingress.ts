import { createHash, randomBytes } from 'node:crypto';

import {
  ChannelMessageReceivedEventSchema,
  OpaqueIdSchema,
  StandardTextInboundEventSchema,
  type StandardTextInboundEvent,
} from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import {
  CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  canonicalizeChannelIdentityAddress,
} from './household-governance.js';
import { setHouseholdScopeInTransaction, type Queryable, type TransactionPort } from './index.js';

export const CHANNEL_CALLBACK_ACCOUNT_FINGERPRINT_PURPOSE = 'channel-callback-account:v1' as const;
export const CHANNEL_CALLBACK_EVENT_FINGERPRINT_PURPOSE =
  'channel-callback-external-event:v1' as const;
export const CHANNEL_CALLBACK_USER_FINGERPRINT_PURPOSE =
  'channel-callback-external-user:v1' as const;
export const CHANNEL_CALLBACK_PAYLOAD_FINGERPRINT_PURPOSE = 'channel-callback-payload:v1' as const;
export const INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE = 'inbound-message-body:v1' as const;
export const INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE =
  'inbound-message-normalized-body:v1' as const;
export const ONBOARDING_ACCOUNT_PROTECTION_PURPOSE = 'onboarding-target-account-id:v1' as const;
export const ONBOARDING_EXTERNAL_USER_PROTECTION_PURPOSE =
  'onboarding-target-external-user-id:v1' as const;
export const ONBOARDING_TEMPLATE_KEY = 'identity-binding-onboarding' as const;
export const ONBOARDING_TEMPLATE_VERSION = 1 as const;

const CALLBACK_RECEIPT_UNIQUE_CONSTRAINT = 'channel_callback_receipts_dedupe_unique';
const CONVERSATION_QUEUE = 'conversation';
const CHANNEL_MESSAGE_EVENT_NAME = 'channel.message.received.v1';
const MAX_OUTBOX_ATTEMPTS = 5;
const FINGERPRINT_MIN_LENGTH = 16;
const FINGERPRINT_MAX_LENGTH = 256;
const MESSAGE_CIPHERTEXT_MAX_BYTES = 1024 * 1024 + 64;
const LOCATOR_CIPHERTEXT_MAX_BYTES = 4096;

export type TextWebhookAcceptResult = Readonly<{
  duplicate: boolean;
  /**
   * Bound callbacks return the household inbound-event ID. An unbound callback
   * has no household event by design, so this is its service-only receipt ID.
   */
  inboundEventId: string;
}>;

export type PgTextWebhookIngressOptions = Readonly<{
  transactionPort: TransactionPort;
  fieldProtector?: FieldProtector;
  now?: () => Date;
  idGenerator?: (now: Date) => string;
}>;

export class TextWebhookIngressConflictError extends Error {
  readonly code = 'INBOUND_EVENT_CONFLICT';

  constructor() {
    super('The authenticated callback identifier has already been used');
    this.name = 'TextWebhookIngressConflictError';
  }
}

export class TextWebhookIngressValidationError extends Error {
  readonly code = 'INVALID_INBOUND_EVENT';

  constructor() {
    super('The authenticated inbound event is invalid');
    this.name = 'TextWebhookIngressValidationError';
  }
}

export class TextWebhookIngressPersistenceError extends Error {
  readonly code = 'INBOUND_EVENT_PERSISTENCE_FAILED';

  constructor() {
    super('The authenticated inbound event could not be persisted');
    this.name = 'TextWebhookIngressPersistenceError';
  }
}

interface CallbackFingerprints {
  readonly account: string;
  readonly externalEvent: string;
  readonly externalUser: string;
  readonly address: string;
  readonly payload: string;
}

interface CallbackReceiptRow {
  readonly id: string;
  readonly disposition: 'bound' | 'unbound';
  readonly external_user_fingerprint: string;
  readonly address_fingerprint: string;
  readonly payload_fingerprint: string;
  readonly inbound_event_id: string | null;
  readonly onboarding_outbound_message_id: string | null;
}

interface ActiveBindingRow {
  readonly id: string;
  readonly household_id: string;
  readonly user_id: string;
}

interface BindingLocatorRow extends ActiveBindingRow {
  readonly identity_status: 'active' | 'revoked';
  readonly household_status: 'active' | 'deleting' | 'deleted';
}

interface ConversationRow {
  readonly id: string;
}

/**
 * PostgreSQL webhook ingress for authenticated text events.
 *
 * A bound callback locks and revalidates the channel identity and membership,
 * then commits its private conversation/message/inbound-event/outbox unit before
 * returning. An unbound callback never receives a synthetic household or member;
 * it can create only a static onboarding intent and a service-only receipt.
 */
export class PgTextWebhookIngress {
  readonly #transactionPort: TransactionPort;
  readonly #fieldProtector: FieldProtector;
  readonly #now: () => Date;
  readonly #idGenerator: (now: Date) => string;

  constructor(options: PgTextWebhookIngressOptions) {
    if (options.fieldProtector === undefined) {
      throw new MissingFieldProtectorError();
    }
    this.#transactionPort = options.transactionPort;
    this.#fieldProtector = options.fieldProtector;
    this.#now = options.now ?? (() => new Date());
    this.#idGenerator = options.idGenerator ?? createUuidV7;
  }

  async acceptInbound(event: StandardTextInboundEvent): Promise<TextWebhookAcceptResult> {
    const parsed = StandardTextInboundEventSchema.safeParse(event);
    if (!parsed.success) throw new TextWebhookIngressValidationError();

    const canonicalEvent = parsed.data;
    const fingerprints = await this.#fingerprints(canonicalEvent);
    const createdAt = validNow(this.#now);

    try {
      return await this.#transactionPort.withTransaction((transaction) =>
        this.#persist(transaction, canonicalEvent, fingerprints, createdAt),
      );
    } catch (error) {
      if (!isCallbackReceiptRace(error)) throw error;

      // The competing transaction either committed the exact callback or reused
      // its identifier. The failed transaction has already rolled back every
      // message/outbox/onboarding write; this transaction performs only a read.
      return this.#transactionPort.withTransaction(async (transaction) => {
        const prior = await findReceipt(transaction, canonicalEvent, fingerprints);
        if (prior === undefined) throw new TextWebhookIngressPersistenceError();
        return duplicateResult(prior, fingerprints);
      });
    }
  }

  async #persist(
    transaction: Queryable,
    event: StandardTextInboundEvent,
    fingerprints: CallbackFingerprints,
    createdAt: Date,
  ): Promise<TextWebhookAcceptResult> {
    const prior = await findReceipt(transaction, event, fingerprints);
    if (prior !== undefined) return duplicateResult(prior, fingerprints);

    const locator = await findBindingLocator(transaction, event.channel, fingerprints.address);
    if (locator === undefined) {
      return this.#persistUnbound(transaction, event, fingerprints, createdAt);
    }
    // An address remains reserved after revocation/deletion. Treating that
    // known address as a new unbound identity would recreate onboarding work
    // after stop-use committed.
    if (locator.identity_status !== 'active' || locator.household_status !== 'active') {
      throw new TextWebhookIngressPersistenceError();
    }
    await setHouseholdScopeInTransaction(transaction, locator.household_id);
    const binding = await lockAndVerifyActiveBinding(
      transaction,
      event.channel,
      fingerprints.address,
      locator,
    );
    // A locator is only a routing hint. If membership, household, or binding
    // authority changed before the scoped lock, fail closed rather than
    // converting a once-bound callback into onboarding work.
    if (binding === undefined) throw new TextWebhookIngressPersistenceError();
    return this.#persistBound(transaction, event, fingerprints, binding, createdAt);
  }

  async #persistBound(
    transaction: Queryable,
    event: StandardTextInboundEvent,
    fingerprints: CallbackFingerprints,
    binding: ActiveBindingRow,
    createdAt: Date,
  ): Promise<TextWebhookAcceptResult> {
    // All ingress instances use the same transaction advisory lock so concurrent
    // first messages for one identity cannot create parallel private conversations.
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `member-private-conversation:${fingerprints.address}`,
    ]);

    const existingConversation = await transaction.query<ConversationRow>(
      `SELECT conversation.id
       FROM conversations AS conversation
       WHERE conversation.household_id = $1
         AND conversation.member_id = $2
         AND conversation.channel = $3
         AND conversation.visibility = 'member_private'
         AND conversation.closed_at IS NULL
       ORDER BY conversation.opened_at, conversation.id
       LIMIT 1
       FOR UPDATE OF conversation`,
      [binding.household_id, binding.user_id, event.channel],
    );

    const conversationId = existingConversation.rows[0]?.id ?? this.#nextId(createdAt);
    if (existingConversation.rows[0] === undefined) {
      await expectOne(
        transaction.query(
          `INSERT INTO conversations
            (id, household_id, member_id, channel, visibility, opened_at)
           VALUES ($1, $2, $3, $4, 'member_private', $5)`,
          [conversationId, binding.household_id, binding.user_id, event.channel, createdAt],
        ),
      );
    }

    const messageId = this.#nextId(createdAt);
    const inboundEventId = this.#nextId(createdAt);
    const outboxEventId = this.#nextId(createdAt);
    const receiptId = this.#nextId(createdAt);
    const bodyContext = protectedFieldContext(INBOUND_MESSAGE_BODY_PROTECTION_PURPOSE, messageId, {
      householdId: binding.household_id,
      memberId: binding.user_id,
      channel: event.channel,
      fieldName: 'body',
    });
    const normalizedContext = protectedFieldContext(
      INBOUND_MESSAGE_NORMALIZED_BODY_PROTECTION_PURPOSE,
      messageId,
      {
        householdId: binding.household_id,
        memberId: binding.user_id,
        channel: event.channel,
        fieldName: 'normalizedBody',
      },
    );
    const bodyCiphertext = validCiphertext(
      await this.#fieldProtector.protectString(event.text, bodyContext),
    );
    const normalizedCiphertext = validCiphertext(
      await this.#fieldProtector.protectString(event.normalizedText, normalizedContext),
    );

    await expectOne(
      transaction.query(
        `INSERT INTO messages
          (id, household_id, conversation_id, member_id, channel_identity_id,
           direction, kind, body_ciphertext, normalized_body_ciphertext,
           visibility, created_at)
         VALUES ($1, $2, $3, $4, $5, 'inbound', 'text', $6, $7,
                 'member_private', $8)`,
        [
          messageId,
          binding.household_id,
          conversationId,
          binding.user_id,
          binding.id,
          Buffer.from(bodyCiphertext),
          Buffer.from(normalizedCiphertext),
          createdAt,
        ],
      ),
    );

    await expectOne(
      transaction.query(
        `INSERT INTO inbound_events
          (id, household_id, message_id, channel, adapter_id, adapter_version,
           account_id, external_event_id, payload_hash, received_at,
           processing_status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'accepted', $11)`,
        [
          inboundEventId,
          binding.household_id,
          messageId,
          event.channel,
          event.adapterId,
          event.schemaVersion,
          fingerprints.account,
          fingerprints.externalEvent,
          fingerprints.payload,
          event.receivedAt,
          createdAt,
        ],
      ),
    );

    const outboxEvent = ChannelMessageReceivedEventSchema.parse({
      id: outboxEventId,
      type: CHANNEL_MESSAGE_EVENT_NAME,
      payload: { inboundEventId, messageId },
    });
    const outboxPayloadJson = JSON.stringify(outboxEvent.payload);
    // OutboxRepository and OutboxEventLoader intentionally use the same
    // canonical SHA-256 integrity contract. This payload contains only opaque
    // internal IDs; sensitive channel locators remain protected separately.
    const outboxPayloadFingerprint = createHash('sha256')
      .update(outboxPayloadJson, 'utf8')
      .digest('hex');
    await expectOne(
      transaction.query(
        `INSERT INTO outbox_events
          (id, household_id, queue_name, event_name, aggregate_type, aggregate_id,
           idempotency_key, payload_fingerprint, payload, status, attempt_count,
           max_attempts, available_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'inbound_event', $5, $6, $7, $8::jsonb,
                 'pending', 0, $9, $10, $10, $10)`,
        [
          outboxEventId,
          binding.household_id,
          CONVERSATION_QUEUE,
          CHANNEL_MESSAGE_EVENT_NAME,
          inboundEventId,
          `channel.message.received.v1.${inboundEventId}`,
          outboxPayloadFingerprint,
          outboxPayloadJson,
          MAX_OUTBOX_ATTEMPTS,
          createdAt,
        ],
      ),
    );

    await expectOne(
      transaction.query(
        `${callbackReceiptInsertSql()}
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'bound',
                 $8, $9, $10, $11, $12, $13, NULL, $14, $15)`,
        [
          receiptId,
          event.channel,
          fingerprints.account,
          fingerprints.externalEvent,
          fingerprints.externalUser,
          fingerprints.address,
          fingerprints.payload,
          binding.household_id,
          binding.user_id,
          binding.id,
          messageId,
          inboundEventId,
          outboxEventId,
          event.receivedAt,
          createdAt,
        ],
      ),
    );

    return Object.freeze({ duplicate: false, inboundEventId });
  }

  async #persistUnbound(
    transaction: Queryable,
    event: StandardTextInboundEvent,
    fingerprints: CallbackFingerprints,
    createdAt: Date,
  ): Promise<TextWebhookAcceptResult> {
    const onboardingId = this.#nextId(createdAt);
    const receiptId = this.#nextId(createdAt);
    const accountCiphertext = validCiphertext(
      await this.#fieldProtector.protectString(
        event.accountId,
        protectedFieldContext(ONBOARDING_ACCOUNT_PROTECTION_PURPOSE, onboardingId, {
          channel: event.channel,
          fieldName: 'accountId',
        }),
      ),
      LOCATOR_CIPHERTEXT_MAX_BYTES,
    );
    const externalUserCiphertext = validCiphertext(
      await this.#fieldProtector.protectString(
        event.externalUserId,
        protectedFieldContext(ONBOARDING_EXTERNAL_USER_PROTECTION_PURPOSE, onboardingId, {
          channel: event.channel,
          fieldName: 'externalUserId',
        }),
      ),
      LOCATOR_CIPHERTEXT_MAX_BYTES,
    );

    await expectOne(
      transaction.query(
        `INSERT INTO onboarding_outbound_messages
          (id, channel, address_fingerprint, account_id_ciphertext,
           target_external_user_id_ciphertext, template_key, template_version,
           idempotency_key, status, version, attempt_count, adapter_id, adapter_version,
           available_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                 'pending', 1, 0, $9, $10, $11, $11, $11)`,
        [
          onboardingId,
          event.channel,
          fingerprints.address,
          Buffer.from(accountCiphertext),
          Buffer.from(externalUserCiphertext),
          ONBOARDING_TEMPLATE_KEY,
          ONBOARDING_TEMPLATE_VERSION,
          `onboarding.v1.${onboardingId}`,
          event.adapterId,
          event.schemaVersion,
          createdAt,
        ],
      ),
    );

    await expectOne(
      transaction.query(
        `${callbackReceiptInsertSql()}
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'unbound',
                 NULL, NULL, NULL, NULL, NULL, NULL, $8, $9, $10)`,
        [
          receiptId,
          event.channel,
          fingerprints.account,
          fingerprints.externalEvent,
          fingerprints.externalUser,
          fingerprints.address,
          fingerprints.payload,
          onboardingId,
          event.receivedAt,
          createdAt,
        ],
      ),
    );

    // The API acceptance contract requires an opaque event identifier. No row is
    // fabricated in inbound_events, so an unbound callback uses its receipt ID.
    return Object.freeze({ duplicate: false, inboundEventId: receiptId });
  }

  async #fingerprints(event: StandardTextInboundEvent): Promise<CallbackFingerprints> {
    const address = canonicalizeChannelIdentityAddress({
      channel: event.channel,
      accountId: event.accountId,
      externalUserId: event.externalUserId,
    });
    const [account, externalEvent, externalUser, addressFingerprint, payload] = await Promise.all([
      this.#fieldProtector.keyedFingerprint(
        event.accountId,
        CHANNEL_CALLBACK_ACCOUNT_FINGERPRINT_PURPOSE,
      ),
      this.#fieldProtector.keyedFingerprint(
        event.externalEventId,
        CHANNEL_CALLBACK_EVENT_FINGERPRINT_PURPOSE,
      ),
      this.#fieldProtector.keyedFingerprint(
        event.externalUserId,
        CHANNEL_CALLBACK_USER_FINGERPRINT_PURPOSE,
      ),
      this.#fieldProtector.keyedFingerprint(address, CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE),
      this.#fieldProtector.keyedFingerprint(
        canonicalCallbackPayload(event),
        CHANNEL_CALLBACK_PAYLOAD_FINGERPRINT_PURPOSE,
      ),
    ]);
    return Object.freeze({
      account: validFingerprint(account),
      externalEvent: validFingerprint(externalEvent),
      externalUser: validFingerprint(externalUser),
      address: validFingerprint(addressFingerprint),
      payload: validFingerprint(payload),
    });
  }

  #nextId(now: Date): string {
    const id = this.#idGenerator(new Date(now));
    const parsed = OpaqueIdSchema.safeParse(id);
    if (!parsed.success) throw new TextWebhookIngressPersistenceError();
    return parsed.data;
  }
}

async function findReceipt(
  db: Queryable,
  event: StandardTextInboundEvent,
  fingerprints: CallbackFingerprints,
): Promise<CallbackReceiptRow | undefined> {
  const result = await db.query<CallbackReceiptRow>(
    `SELECT receipt.id,
            receipt.disposition,
            receipt.external_user_fingerprint,
            receipt.address_fingerprint,
            receipt.payload_fingerprint,
            receipt.inbound_event_id,
            receipt.onboarding_outbound_message_id
     FROM channel_callback_receipts AS receipt
     WHERE receipt.channel = $1
       AND receipt.account_fingerprint = $2
       AND receipt.external_event_fingerprint = $3
     FOR UPDATE OF receipt`,
    [event.channel, fingerprints.account, fingerprints.externalEvent],
  );
  return result.rows[0];
}

async function findBindingLocator(
  db: Queryable,
  channel: string,
  addressFingerprint: string,
): Promise<BindingLocatorRow | undefined> {
  const result = await db.query<BindingLocatorRow>(
    `SELECT identity.id, identity.household_id, identity.user_id,
            identity.status AS identity_status,
            household.status AS household_status
     FROM channel_identities AS identity
     JOIN households AS household ON household.id = identity.household_id
     WHERE identity.channel = $1
       AND identity.address_fingerprint = $2
     LIMIT 1`,
    [channel, addressFingerprint],
  );
  return result.rows[0];
}

async function lockAndVerifyActiveBinding(
  db: Queryable,
  channel: string,
  addressFingerprint: string,
  locator: ActiveBindingRow,
): Promise<ActiveBindingRow | undefined> {
  const result = await db.query<ActiveBindingRow>(
    `SELECT identity.id, identity.household_id, identity.user_id
     FROM channel_identities AS identity
     JOIN household_memberships AS membership
       ON membership.household_id = identity.household_id
      AND membership.user_id = identity.user_id
     JOIN households AS household
       ON household.id = identity.household_id
     WHERE identity.id = $1
       AND identity.household_id = $2
       AND identity.user_id = $3
       AND identity.channel = $4
       AND identity.address_fingerprint = $5
       AND identity.status = 'active'
       AND membership.status = 'active'
       AND household.status = 'active'
     FOR UPDATE OF identity, membership, household`,
    [locator.id, locator.household_id, locator.user_id, channel, addressFingerprint],
  );
  return result.rows[0];
}

function duplicateResult(
  receipt: CallbackReceiptRow,
  fingerprints: CallbackFingerprints,
): TextWebhookAcceptResult {
  if (
    receipt.external_user_fingerprint !== fingerprints.externalUser ||
    receipt.address_fingerprint !== fingerprints.address ||
    receipt.payload_fingerprint !== fingerprints.payload
  ) {
    throw new TextWebhookIngressConflictError();
  }

  const acceptedId = receipt.disposition === 'bound' ? receipt.inbound_event_id : receipt.id;
  if (
    acceptedId === null ||
    !OpaqueIdSchema.safeParse(acceptedId).success ||
    (receipt.disposition === 'bound' && receipt.onboarding_outbound_message_id !== null) ||
    (receipt.disposition === 'unbound' && receipt.onboarding_outbound_message_id === null)
  ) {
    throw new TextWebhookIngressPersistenceError();
  }
  return Object.freeze({ duplicate: true, inboundEventId: acceptedId });
}

function callbackReceiptInsertSql(): string {
  return `INSERT INTO channel_callback_receipts
    (id, channel, account_fingerprint, external_event_fingerprint,
     external_user_fingerprint, address_fingerprint, payload_fingerprint,
     disposition, household_id, member_id, channel_identity_id, message_id,
     inbound_event_id, outbox_event_id, onboarding_outbound_message_id,
     received_at, created_at)`;
}

/** Receive time is transport metadata, so retries with the same authenticated body dedupe. */
function canonicalCallbackPayload(event: StandardTextInboundEvent): string {
  return JSON.stringify([
    event.schemaVersion,
    event.channel,
    event.adapterId,
    event.accountId,
    event.externalEventId,
    event.externalUserId,
    event.kind,
    event.text,
    event.normalizedText,
    event.occurredAt ?? null,
    Object.entries(event.authenticatedMetadata).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  ]);
}

function protectedFieldContext(
  purpose: string,
  recordId: string,
  coordinates: Omit<FieldProtectionContext, 'purpose' | 'recordId'> = {},
): FieldProtectionContext {
  return {
    purpose,
    recordId,
    ...coordinates,
  };
}

function validFingerprint(value: string): string {
  if (
    value.length < FINGERPRINT_MIN_LENGTH ||
    value.length > FINGERPRINT_MAX_LENGTH ||
    containsControlCharacter(value)
  ) {
    throw new FieldProtectionIntegrityError();
  }
  return value;
}

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || codePoint === 127);
  });
}

function validCiphertext(value: Uint8Array, maxBytes = MESSAGE_CIPHERTEXT_MAX_BYTES): Uint8Array {
  if (!(value instanceof Uint8Array) || value.byteLength < 1 || value.byteLength > maxBytes) {
    throw new FieldProtectionIntegrityError();
  }
  return new Uint8Array(value);
}

async function expectOne(result: Promise<Readonly<{ rowCount: number | null }>>): Promise<void> {
  if ((await result).rowCount !== 1) throw new TextWebhookIngressPersistenceError();
}

function validNow(now: () => Date): Date {
  const value = now();
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) {
    throw new TypeError('Webhook ingress clock returned an invalid date');
  }
  return new Date(value);
}

function createUuidV7(now: Date): string {
  const timestamp = now.valueOf();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 0xffffffffffff) {
    throw new TypeError('UUIDv7 clock must be a valid non-negative 48-bit timestamp');
  }
  const timeHex = timestamp.toString(16).padStart(12, '0');
  const randomHex = randomBytes(9).toString('hex');
  const variant = ((Number.parseInt(randomHex[3] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${timeHex.slice(0, 8)}-${timeHex.slice(8)}-7${randomHex.slice(0, 3)}-${variant}${randomHex.slice(3, 6)}-${randomHex.slice(6, 18)}`;
}

function isCallbackReceiptRace(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as Readonly<{ code?: unknown; constraint?: unknown }>;
  return candidate.code === '23505' && candidate.constraint === CALLBACK_RECEIPT_UNIQUE_CONSTRAINT;
}
