import { OpaqueIdSchema, type OpaqueId } from '@parenting-assistant/contracts';
import {
  HouseholdGovernanceRepositoryConflictError,
  type HouseholdDeletionRequestResult,
} from '@parenting-assistant/domain';

import { lockChannelIdentityAddress } from './channel-identity-address-lock.js';
import type { Queryable } from './index.js';

export const HOUSEHOLD_DELETION_STATUS = 'stop_use_committed' as const;
export const HOUSEHOLD_DELETION_AUDIT_ACTION = 'household_deletion_requested' as const;
export const HOUSEHOLD_DELETION_AUDIT_OBJECT_TYPE = 'household_deletion_request' as const;
export const HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE =
  'Household deletion is blocked by in-flight external work' as const;

const INPUT_KEYS = ['householdId', 'requestId', 'requestedByMemberId'] as const;

export type RequestHouseholdDeletionPersistenceInput = Readonly<{
  requestId: OpaqueId;
  householdId: OpaqueId;
  requestedByMemberId: OpaqueId;
}>;

type DateColumn = Date | string;

interface DeletionEvidenceRow {
  readonly request_id: string;
  readonly household_id: string;
  readonly requested_by_member_id: string;
  readonly request_status: string;
  readonly request_epoch: string | number;
  readonly stopped_at: DateColumn;
  readonly household_status: string;
  readonly household_epoch: string | number;
  readonly audit_id: string | null;
  readonly audit_actor_user_id: string | null;
  readonly audit_action: string | null;
  readonly audit_object_type: string | null;
  readonly audit_object_id: string | null;
  readonly audit_result: string | null;
  readonly audit_safe_metadata: unknown;
  readonly audit_correlation_id: string | null;
  readonly audit_created_at: DateColumn | null;
}

interface TransitionRow {
  readonly stop_use_epoch: string | number;
  readonly stopped_at: DateColumn;
}

interface ChannelIdentityAddressRow {
  readonly channel: string;
  readonly address_fingerprint: string;
}

interface InFlightExternalWorkRow {
  readonly outbound_sending: boolean;
  readonly generation_calling: boolean;
  readonly onboarding_sending: boolean;
  readonly outbox_publishing: boolean;
  readonly outbox_repair_prepared: boolean;
}

export class HouseholdDeletionRequestValidationError extends Error {
  readonly code = 'HOUSEHOLD_DELETION_REQUEST_INVALID';

  constructor() {
    super('Household deletion request is invalid');
    this.name = 'HouseholdDeletionRequestValidationError';
  }
}

export class HouseholdDeletionPersistenceError extends Error {
  readonly code = 'HOUSEHOLD_DELETION_STOP_USE_FAILED';

  constructor() {
    super('Household deletion stop-use transaction failed');
    this.name = 'HouseholdDeletionPersistenceError';
  }
}

/**
 * Commits the irreversible active -> deleting fence inside an already
 * authenticated household-governance transaction. No reason, free-form body,
 * client timestamp, or client-selected audit metadata is accepted.
 */
export async function requestHouseholdDeletionInTransaction(
  transaction: Queryable,
  rawInput: RequestHouseholdDeletionPersistenceInput,
): Promise<HouseholdDeletionRequestResult> {
  const input = validInput(rawInput);
  try {
    const prior = await findDeletionByRequestId(transaction, input.requestId);
    if (prior !== undefined) return replay(prior, input);

    const authority = await transaction.query(
      `SELECT membership.user_id
       FROM household_memberships AS membership
       JOIN households AS household
         ON household.id = membership.household_id
       WHERE membership.household_id = $1
         AND membership.user_id = $2
         AND membership.status = 'active'
         AND household.status = 'active'
         AND household.stop_use_epoch = 0
       FOR UPDATE OF membership, household`,
      [input.householdId, input.requestedByMemberId],
    );
    if (authority.rowCount !== 1) {
      const raced = await findDeletionByHouseholdId(transaction, input.householdId);
      if (raced !== undefined) return replay(raced, input);
      throw conflict('Household deletion authority is inactive');
    }

    const existingHouseholdRequest = await findDeletionByHouseholdId(
      transaction,
      input.householdId,
    );
    if (existingHouseholdRequest !== undefined) return replay(existingHouseholdRequest, input);

    const lockedMemberships = await transaction.query(
      `SELECT membership.user_id
       FROM household_memberships AS membership
       WHERE membership.household_id = $1
       ORDER BY membership.user_id
       FOR UPDATE OF membership`,
      [input.householdId],
    );
    if (lockedMemberships.rowCount === null || lockedMemberships.rowCount < 1) {
      throw new HouseholdDeletionPersistenceError();
    }

    // Binding transitions acquire address advisory locks before touching an
    // identity row. Preserve that global order here: memberships fence new
    // authority, then addresses are locked, then revocation triggers update
    // the identity rows.
    await lockKnownChannelIdentityAddresses(transaction, input.householdId);
    await assertNoInFlightExternalWork(transaction, input.householdId);

    const transitioned = await transaction.query<TransitionRow>(
      `WITH server_clock AS (
         SELECT statement_timestamp() AS stopped_at
       )
       UPDATE households AS household
       SET status = 'deleting',
           stop_use_epoch = household.stop_use_epoch + 1,
           updated_at = server_clock.stopped_at
       FROM server_clock
       WHERE household.id = $1
         AND household.status = 'active'
         AND household.stop_use_epoch = 0
       RETURNING household.stop_use_epoch::text AS stop_use_epoch,
                 household.updated_at::text AS stopped_at`,
      [input.householdId],
    );
    const transition = exactlyOne(transitioned);
    const stopUseEpoch = positiveSafeInteger(transition.stop_use_epoch);
    const stoppedAtSql = validDateText(transition.stopped_at);
    const stoppedAt = validDate(stoppedAtSql);

    await requireOne(
      transaction.query(
        `INSERT INTO household_deletion_requests
          (request_id, household_id, requested_by_member_id, status,
           stop_use_epoch, stopped_at)
         VALUES ($1, $2, $3, 'stop_use_committed', $4, $5::timestamptz)`,
        [input.requestId, input.householdId, input.requestedByMemberId, stopUseEpoch, stoppedAtSql],
      ),
    );

    const revokedMemberships = await transaction.query(
      `UPDATE household_memberships
       SET status = 'revoked',
           version = version + 1,
           revoked_at = $2::timestamptz,
           updated_at = $2::timestamptz
       WHERE household_id = $1
         AND status IN ('pending', 'active')`,
      [input.householdId, stoppedAtSql],
    );
    if (revokedMemberships.rowCount === null || revokedMemberships.rowCount < 1) {
      throw new HouseholdDeletionPersistenceError();
    }

    await transaction.query(
      `UPDATE household_invitations
       SET status = 'revoked',
           version = version + 1,
           revoked_at = $2::timestamptz
       WHERE household_id = $1
         AND status = 'active'`,
      [input.householdId, stoppedAtSql],
    );

    await requireOne(
      transaction.query(
        `INSERT INTO audit_events
          (id, household_id, actor_user_id, action, object_type, object_id,
           result, safe_metadata, correlation_id, created_at)
         VALUES (
           $1, $2, $3,
           'household_deletion_requested',
           'household_deletion_request',
           $1,
           'stop_use_committed',
           '{}'::jsonb,
           $1,
           $4::timestamptz
         )`,
        [input.requestId, input.householdId, input.requestedByMemberId, stoppedAtSql],
      ),
    );

    return Object.freeze({
      ...input,
      status: HOUSEHOLD_DELETION_STATUS,
      stopUseEpoch,
      stoppedAt,
      replayed: false,
    });
  } catch (error) {
    if (
      error instanceof HouseholdGovernanceRepositoryConflictError ||
      error instanceof HouseholdDeletionPersistenceError
    ) {
      throw error;
    }
    if (isPostgresConflict(error)) throw conflict();
    throw new HouseholdDeletionPersistenceError();
  }
}

async function assertNoInFlightExternalWork(
  transaction: Queryable,
  householdId: OpaqueId,
): Promise<void> {
  const inFlight = exactlyOne(
    await transaction.query<InFlightExternalWorkRow>(
      `SELECT
         EXISTS (
           SELECT 1
           FROM outbound_messages AS outbound
           WHERE outbound.household_id = $1
             AND outbound.status = 'sending'
         ) AS outbound_sending,
         EXISTS (
           SELECT 1
           FROM generation_runs AS generation
           WHERE generation.household_id = $1
             AND generation.status = 'calling'
         ) AS generation_calling,
         EXISTS (
           SELECT 1
           FROM onboarding_outbound_messages AS onboarding
           JOIN channel_identities AS identity
             ON identity.channel = onboarding.channel
            AND identity.address_fingerprint = onboarding.address_fingerprint
           WHERE identity.household_id = $1
             AND onboarding.status = 'sending'
         ) AS onboarding_sending,
         EXISTS (
           SELECT 1
           FROM outbox_events AS event
           WHERE event.household_id = $1
             AND event.status = 'publishing'
         ) AS outbox_publishing,
         EXISTS (
           SELECT 1
           FROM outbox_operator_repairs AS repair
           WHERE repair.household_id = $1
             AND repair.status = 'prepared'
         ) AS outbox_repair_prepared`,
      [householdId],
    ),
  );
  if (
    typeof inFlight.outbound_sending !== 'boolean' ||
    typeof inFlight.generation_calling !== 'boolean' ||
    typeof inFlight.onboarding_sending !== 'boolean' ||
    typeof inFlight.outbox_publishing !== 'boolean' ||
    typeof inFlight.outbox_repair_prepared !== 'boolean'
  ) {
    throw new HouseholdDeletionPersistenceError();
  }
  if (
    inFlight.outbound_sending ||
    inFlight.generation_calling ||
    inFlight.onboarding_sending ||
    inFlight.outbox_publishing ||
    inFlight.outbox_repair_prepared
  ) {
    throw conflict(HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE);
  }
}

async function lockKnownChannelIdentityAddresses(
  transaction: Queryable,
  householdId: OpaqueId,
): Promise<void> {
  const storedAddresses = await transaction.query<ChannelIdentityAddressRow>(
    `SELECT identity.channel, identity.address_fingerprint
     FROM channel_identities AS identity
     WHERE identity.household_id = $1
     ORDER BY identity.channel, identity.address_fingerprint`,
    [householdId],
  );
  if (storedAddresses.rowCount !== storedAddresses.rows.length) {
    throw new HouseholdDeletionPersistenceError();
  }
  const addresses = storedAddresses.rows.map(validAddressCoordinates).toSorted(compareAddresses);
  for (const address of addresses) {
    await lockChannelIdentityAddress(transaction, address.channel, address.address_fingerprint);
  }
}

async function findDeletionByRequestId(
  transaction: Queryable,
  requestId: OpaqueId,
): Promise<DeletionEvidenceRow | undefined> {
  const result = await transaction.query<DeletionEvidenceRow>(
    `${deletionEvidenceSelect()}
     WHERE request.request_id = $1
     FOR UPDATE OF request, household`,
    [requestId],
  );
  return atMostOne(result);
}

async function findDeletionByHouseholdId(
  transaction: Queryable,
  householdId: OpaqueId,
): Promise<DeletionEvidenceRow | undefined> {
  const result = await transaction.query<DeletionEvidenceRow>(
    `${deletionEvidenceSelect()}
     WHERE request.household_id = $1
     FOR UPDATE OF request, household`,
    [householdId],
  );
  return atMostOne(result);
}

function deletionEvidenceSelect(): string {
  return `SELECT request.request_id,
                 request.household_id,
                 request.requested_by_member_id,
                 request.status AS request_status,
                 request.stop_use_epoch::text AS request_epoch,
                 request.stopped_at::text AS stopped_at,
                 household.status AS household_status,
                 household.stop_use_epoch::text AS household_epoch,
                 audit.id AS audit_id,
                 audit.actor_user_id AS audit_actor_user_id,
                 audit.action AS audit_action,
                 audit.object_type AS audit_object_type,
                 audit.object_id AS audit_object_id,
                 audit.result AS audit_result,
                 audit.safe_metadata AS audit_safe_metadata,
                 audit.correlation_id AS audit_correlation_id,
                 audit.created_at::text AS audit_created_at
          FROM household_deletion_requests AS request
          JOIN households AS household
            ON household.id = request.household_id
          LEFT JOIN audit_events AS audit
            ON audit.id = request.request_id`;
}

function replay(
  row: DeletionEvidenceRow,
  input: RequestHouseholdDeletionPersistenceInput,
): HouseholdDeletionRequestResult {
  if (
    row.request_id !== input.requestId ||
    row.household_id !== input.householdId ||
    row.requested_by_member_id !== input.requestedByMemberId
  ) {
    throw conflict('Household deletion request coordinates conflict');
  }
  const requestEpoch = positiveSafeInteger(row.request_epoch);
  const householdEpoch = positiveSafeInteger(row.household_epoch);
  const stoppedAtSql = validDateText(row.stopped_at);
  const auditCreatedAtSql = validDateText(row.audit_created_at);
  if (
    row.request_status !== HOUSEHOLD_DELETION_STATUS ||
    !['deleting', 'deleted'].includes(row.household_status) ||
    requestEpoch !== householdEpoch ||
    row.audit_id !== input.requestId ||
    row.audit_actor_user_id !== input.requestedByMemberId ||
    row.audit_action !== HOUSEHOLD_DELETION_AUDIT_ACTION ||
    row.audit_object_type !== HOUSEHOLD_DELETION_AUDIT_OBJECT_TYPE ||
    row.audit_object_id !== input.requestId ||
    row.audit_result !== HOUSEHOLD_DELETION_STATUS ||
    !isEmptyRecord(row.audit_safe_metadata) ||
    row.audit_correlation_id !== input.requestId ||
    auditCreatedAtSql !== stoppedAtSql
  ) {
    throw new HouseholdDeletionPersistenceError();
  }
  return Object.freeze({
    ...input,
    status: HOUSEHOLD_DELETION_STATUS,
    stopUseEpoch: requestEpoch,
    stoppedAt: validDate(stoppedAtSql),
    replayed: true,
  });
}

function validInput(raw: unknown): RequestHouseholdDeletionPersistenceInput {
  if (!isPlainRecord(raw) || !sameKeys(raw, INPUT_KEYS)) {
    throw new HouseholdDeletionRequestValidationError();
  }
  const requestId = OpaqueIdSchema.safeParse(raw['requestId']);
  const householdId = OpaqueIdSchema.safeParse(raw['householdId']);
  const requestedByMemberId = OpaqueIdSchema.safeParse(raw['requestedByMemberId']);
  if (!requestId.success || !householdId.success || !requestedByMemberId.success) {
    throw new HouseholdDeletionRequestValidationError();
  }
  return Object.freeze({
    requestId: requestId.data,
    householdId: householdId.data,
    requestedByMemberId: requestedByMemberId.data,
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function sameKeys(value: Readonly<Record<string, unknown>>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function exactlyOne<Row>(result: Readonly<{ rows: readonly Row[]; rowCount: number | null }>): Row {
  if (result.rowCount !== 1 || result.rows.length !== 1 || result.rows[0] === undefined) {
    throw new HouseholdDeletionPersistenceError();
  }
  return result.rows[0];
}

function atMostOne<Row>(
  result: Readonly<{ rows: readonly Row[]; rowCount: number | null }>,
): Row | undefined {
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  return exactlyOne(result);
}

async function requireOne(result: Promise<Readonly<{ rowCount: number | null }>>): Promise<void> {
  if ((await result).rowCount !== 1) throw new HouseholdDeletionPersistenceError();
}

function positiveSafeInteger(value: string | number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new HouseholdDeletionPersistenceError();
  return parsed;
}

function validDateText(value: DateColumn | null): string {
  if (typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))) {
    return value;
  }
  if (value instanceof Date && Number.isFinite(value.valueOf())) return value.toISOString();
  throw new HouseholdDeletionPersistenceError();
}

function validDate(value: string): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) throw new HouseholdDeletionPersistenceError();
  return date;
}

function isEmptyRecord(value: unknown): boolean {
  return isPlainRecord(value) && Object.keys(value).length === 0;
}

function validAddressCoordinates(row: ChannelIdentityAddressRow): ChannelIdentityAddressRow {
  if (
    typeof row.channel !== 'string' ||
    !/^[a-z][a-z0-9_-]{0,63}$/u.test(row.channel) ||
    typeof row.address_fingerprint !== 'string' ||
    row.address_fingerprint.length < 16 ||
    row.address_fingerprint.length > 256 ||
    /[\p{Cc}]/u.test(row.address_fingerprint)
  ) {
    throw new HouseholdDeletionPersistenceError();
  }
  return Object.freeze({
    channel: row.channel,
    address_fingerprint: row.address_fingerprint,
  });
}

function compareAddresses(
  left: ChannelIdentityAddressRow,
  right: ChannelIdentityAddressRow,
): number {
  const channel = compareText(left.channel, right.channel);
  return channel === 0 ? compareText(left.address_fingerprint, right.address_fingerprint) : channel;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function conflict(message?: string): HouseholdGovernanceRepositoryConflictError {
  return new HouseholdGovernanceRepositoryConflictError(message);
}

function isPostgresConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const code = (error as { readonly code?: unknown }).code;
  return (
    typeof code === 'string' && (code.startsWith('23') || code === '40001' || code === '40P01')
  );
}
