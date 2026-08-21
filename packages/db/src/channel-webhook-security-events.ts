import { randomBytes } from 'node:crypto';

import { ChannelNameSchema, OpaqueIdSchema } from '@parenting-assistant/contracts';

import type { TransactionPort } from './index.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const EXPECTED_INPUT_KEYS = ['adapterId', 'channel', 'reasonCode'] as const;
const MAX_UUID_V7_TIMESTAMP = 0xffffffffffff;
const MAX_SIGNED_BIGINT = 9223372036854775807n;
const MINUTE_MS = 60_000;

export type ChannelWebhookSecurityReason =
  'INVALID_SIGNATURE' | 'REPLAY_WINDOW_EXCEEDED' | 'INBOUND_EVENT_CONFLICT';

const SECURITY_REASONS: ReadonlySet<ChannelWebhookSecurityReason> = new Set([
  'INVALID_SIGNATURE',
  'REPLAY_WINDOW_EXCEEDED',
  'INBOUND_EVENT_CONFLICT',
]);

/**
 * The caller supplies only route coordinates read from trusted configuration
 * and an allowlisted reason. Callback-derived material is deliberately absent.
 */
export interface ChannelWebhookSecurityEventInput {
  readonly channel: string;
  readonly adapterId: string;
  readonly reasonCode: ChannelWebhookSecurityReason;
}

export interface ChannelWebhookSecurityEventRecorder {
  recordRejected(input: ChannelWebhookSecurityEventInput, signal?: AbortSignal): Promise<void>;
}

export interface PgChannelWebhookSecurityEventRecorderOptions {
  readonly transactionPort: TransactionPort;
  readonly idGenerator?: (now: Date) => string;
}

export class ChannelWebhookSecurityEventValidationError extends Error {
  readonly code = 'INVALID_CHANNEL_WEBHOOK_SECURITY_EVENT';

  constructor() {
    super('Channel webhook security event is invalid');
    this.name = 'ChannelWebhookSecurityEventValidationError';
  }
}

export class ChannelWebhookSecurityEventPersistenceError extends Error {
  readonly code = 'CHANNEL_WEBHOOK_SECURITY_EVENT_PERSISTENCE_FAILED';

  constructor() {
    super('Channel webhook security event could not be recorded');
    this.name = 'ChannelWebhookSecurityEventPersistenceError';
  }
}

interface SecurityAggregateRow {
  readonly id: string;
  readonly channel: string;
  readonly adapter_id: string;
  readonly reason_code: string;
  readonly bucket_started_at: Date;
  readonly occurrence_count: string;
  readonly first_seen_at: Date;
  readonly last_seen_at: Date;
}

/**
 * Records one service-only aggregate per trusted route, reason, and UTC minute.
 * Each call owns a short transaction containing exactly one atomic SQL statement.
 */
export class PgChannelWebhookSecurityEventRecorder implements ChannelWebhookSecurityEventRecorder {
  readonly #transactionPort: TransactionPort;
  readonly #idGenerator: (now: Date) => string;

  constructor(options: PgChannelWebhookSecurityEventRecorderOptions) {
    this.#transactionPort = options.transactionPort;
    this.#idGenerator = options.idGenerator ?? createUuidV7;
  }

  async recordRejected(
    input: ChannelWebhookSecurityEventInput,
    signal?: AbortSignal,
  ): Promise<void> {
    const normalized = normalizeInput(input);
    const generatedId = this.#nextId();

    try {
      await this.#transactionPort.withTransaction(async (transaction) => {
        const result = await transaction.query<SecurityAggregateRow>(recordRejectedSql(), [
          generatedId,
          normalized.channel,
          normalized.adapterId,
          normalized.reasonCode,
        ]);
        validateRecordedAggregate(result.rowCount, result.rows[0], normalized);
      }, signal);
    } catch (error) {
      if (error instanceof ChannelWebhookSecurityEventPersistenceError) throw error;
      throw new ChannelWebhookSecurityEventPersistenceError();
    }
  }

  #nextId(): string {
    try {
      const now = validClock(new Date());
      const id = this.#idGenerator(new Date(now));
      if (!UUID_V7_PATTERN.test(id) || !OpaqueIdSchema.safeParse(id).success) {
        throw new ChannelWebhookSecurityEventPersistenceError();
      }
      return id;
    } catch (error) {
      if (error instanceof ChannelWebhookSecurityEventPersistenceError) throw error;
      throw new ChannelWebhookSecurityEventPersistenceError();
    }
  }
}

function recordRejectedSql(): string {
  return `WITH observed AS (
            SELECT statement_timestamp() AS observed_at
          )
          INSERT INTO channel_webhook_security_events
            (id, channel, adapter_id, reason_code, bucket_started_at,
             occurrence_count, first_seen_at, last_seen_at)
          SELECT $1, $2, $3, $4,
                 date_bin(
                   interval '1 minute',
                   observed_at,
                   timestamptz '2000-01-01 00:00:00+00'
                 ),
                 1, observed_at, observed_at
          FROM observed
          ON CONFLICT (channel, adapter_id, reason_code, bucket_started_at) DO UPDATE
          SET occurrence_count = channel_webhook_security_events.occurrence_count + 1,
              first_seen_at = LEAST(
                channel_webhook_security_events.first_seen_at,
                EXCLUDED.first_seen_at
              ),
              last_seen_at = GREATEST(
                channel_webhook_security_events.last_seen_at,
                EXCLUDED.last_seen_at
              )
          RETURNING id, channel, adapter_id, reason_code, bucket_started_at,
                    occurrence_count::text AS occurrence_count,
                    first_seen_at, last_seen_at`;
}

function normalizeInput(input: ChannelWebhookSecurityEventInput): ChannelWebhookSecurityEventInput {
  try {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new ChannelWebhookSecurityEventValidationError();
    }
    const prototype = Object.getPrototypeOf(input) as unknown;
    if (prototype !== Object.prototype && prototype !== null) {
      throw new ChannelWebhookSecurityEventValidationError();
    }
    const keys = Reflect.ownKeys(input).toSorted(comparePropertyKeys);
    if (
      keys.length !== EXPECTED_INPUT_KEYS.length ||
      keys.some((key, index) => key !== EXPECTED_INPUT_KEYS[index])
    ) {
      throw new ChannelWebhookSecurityEventValidationError();
    }
    if (
      !ChannelNameSchema.safeParse(input.channel).success ||
      !ChannelNameSchema.safeParse(input.adapterId).success ||
      !isSecurityReason(input.reasonCode)
    ) {
      throw new ChannelWebhookSecurityEventValidationError();
    }
    return Object.freeze({
      channel: input.channel,
      adapterId: input.adapterId,
      reasonCode: input.reasonCode,
    });
  } catch (error) {
    if (error instanceof ChannelWebhookSecurityEventValidationError) throw error;
    throw new ChannelWebhookSecurityEventValidationError();
  }
}

function comparePropertyKeys(left: PropertyKey, right: PropertyKey): number {
  return String(left).localeCompare(String(right));
}

function isSecurityReason(value: unknown): value is ChannelWebhookSecurityReason {
  return typeof value === 'string' && SECURITY_REASONS.has(value as ChannelWebhookSecurityReason);
}

function validateRecordedAggregate(
  rowCount: number | null,
  row: SecurityAggregateRow | undefined,
  expected: ChannelWebhookSecurityEventInput,
): void {
  if (
    rowCount !== 1 ||
    row === undefined ||
    !UUID_V7_PATTERN.test(row.id) ||
    !OpaqueIdSchema.safeParse(row.id).success ||
    row.channel !== expected.channel ||
    row.adapter_id !== expected.adapterId ||
    row.reason_code !== expected.reasonCode ||
    !isPositiveBigint(row.occurrence_count)
  ) {
    throw new ChannelWebhookSecurityEventPersistenceError();
  }

  const bucketStartedAt = validDatabaseDate(row.bucket_started_at);
  const firstSeenAt = validDatabaseDate(row.first_seen_at);
  const lastSeenAt = validDatabaseDate(row.last_seen_at);
  const bucketMillis = bucketStartedAt.valueOf();
  if (
    bucketMillis % MINUTE_MS !== 0 ||
    firstSeenAt < bucketStartedAt ||
    firstSeenAt > lastSeenAt ||
    lastSeenAt.valueOf() >= bucketMillis + MINUTE_MS
  ) {
    throw new ChannelWebhookSecurityEventPersistenceError();
  }
}

function isPositiveBigint(value: string): boolean {
  if (typeof value !== 'string' || value.length > 19 || !/^[1-9][0-9]*$/u.test(value)) {
    return false;
  }
  try {
    return BigInt(value) <= MAX_SIGNED_BIGINT;
  } catch {
    return false;
  }
}

function validDatabaseDate(value: unknown): Date {
  if (!(value instanceof Date)) throw new ChannelWebhookSecurityEventPersistenceError();
  return validClock(value);
}

function validClock(value: Date): Date {
  const timestamp = value.valueOf();
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > MAX_UUID_V7_TIMESTAMP) {
    throw new ChannelWebhookSecurityEventPersistenceError();
  }
  return new Date(timestamp);
}

function createUuidV7(now: Date): string {
  const timestamp = validClock(now).valueOf();
  const timeHex = timestamp.toString(16).padStart(12, '0');
  const randomHex = randomBytes(9).toString('hex');
  const variant = ((Number.parseInt(randomHex[3] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${timeHex.slice(0, 8)}-${timeHex.slice(8)}-7${randomHex.slice(0, 3)}-${variant}${randomHex.slice(3, 6)}-${randomHex.slice(6, 18)}`;
}
