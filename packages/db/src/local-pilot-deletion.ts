import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';
import type { QueryResult, QueryResultRow } from 'pg';

import type { PrincipalTransactionScope, Queryable } from './index.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';

const INPUT_KEYS = ['principal', 'requestId'] as const;
const PRINCIPAL_KEYS = ['householdId', 'memberId'] as const;
const STOP_USE_STATUS = 'stop_use_committed' as const;

export type LocalPilotDeletionPrincipal = PrincipalTransactionScope;

export type RequestLocalPilotHouseholdDeletionInput = Readonly<{
  principal: LocalPilotDeletionPrincipal;
  /** Trusted host-generated UUIDv7 idempotency coordinate. */
  requestId: string;
}>;

export type LocalPilotHouseholdDeletionResult = Readonly<{
  requestId: string;
  householdId: string;
  requestedByMemberId: string;
  status: typeof STOP_USE_STATUS;
  stopUseEpoch: number;
  stoppedAt: string;
  replayed: boolean;
}>;

export interface LocalPilotHouseholdDeletionPort {
  requestHouseholdDeletion(
    input: RequestLocalPilotHouseholdDeletionInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHouseholdDeletionResult>;
}

export class LocalPilotDeletionValidationError extends Error {
  readonly code = 'LOCAL_PILOT_DELETION_INVALID';

  constructor() {
    super('Local pilot deletion input is invalid');
    this.name = 'LocalPilotDeletionValidationError';
  }
}

export class LocalPilotDeletionAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_DELETION_AUTHORITY_UNAVAILABLE';

  constructor() {
    super('Local pilot deletion authority is unavailable');
    this.name = 'LocalPilotDeletionAuthorityError';
  }
}

export class LocalPilotDeletionConflictError extends Error {
  readonly code = 'LOCAL_PILOT_DELETION_CONFLICT';

  constructor() {
    super('Local pilot deletion conflicts with committed stop-use');
    this.name = 'LocalPilotDeletionConflictError';
  }
}

export class LocalPilotDeletionPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_DELETION_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot deletion persistence failed');
    this.name = 'LocalPilotDeletionPersistenceError';
  }
}

type LocalPilotDeletionRow = QueryResultRow &
  Readonly<{
    request_id: unknown;
    household_id: unknown;
    requested_by_member_id: unknown;
    request_status: unknown;
    stop_use_epoch: unknown;
    stopped_at: unknown;
    replayed: unknown;
  }>;

/**
 * Narrow runtime adapter for the exact SECURITY DEFINER stop-use routine.
 *
 * The repository accepts no database provider, Pool, household mutation SQL,
 * reason, body, metadata or client timestamp. The principal is bound by the
 * isolated transaction port and the routine independently derives the same
 * coordinates from transaction-local settings.
 */
export class PgLocalPilotHouseholdDeletionRepository implements LocalPilotHouseholdDeletionPort {
  readonly #transactions: LocalPilotPrincipalTransactionPort;

  constructor(transactionPort: LocalPilotPrincipalTransactionPort) {
    if (!(transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotDeletionPersistenceError();
    }
    this.#transactions = transactionPort;
  }

  async requestHouseholdDeletion(
    input: RequestLocalPilotHouseholdDeletionInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHouseholdDeletionResult> {
    const normalized = normalizeInput(input);
    validSignal(signal);
    signal?.throwIfAborted();

    try {
      return await this.#transactions.withPrincipalTransaction(
        normalized.principal,
        async (transaction) => {
          signal?.throwIfAborted();
          const result = await callDeletionRoutine(transaction, normalized.requestId);
          signal?.throwIfAborted();
          if (result.rowCount === 0 && result.rows.length === 0) {
            throw new LocalPilotDeletionAuthorityError();
          }
          if (result.rowCount !== 1 || result.rows.length !== 1) {
            throw new LocalPilotDeletionPersistenceError();
          }
          return validResult(result.rows[0], normalized);
        },
        signal === undefined ? {} : { signal },
      );
    } catch (error) {
      signal?.throwIfAborted();
      if (
        error instanceof LocalPilotDeletionAuthorityError ||
        error instanceof LocalPilotDeletionConflictError ||
        error instanceof LocalPilotDeletionPersistenceError
      ) {
        throw error;
      }
      if (isPostgresConflict(error)) throw new LocalPilotDeletionConflictError();
      throw new LocalPilotDeletionPersistenceError();
    }
  }
}

function callDeletionRoutine(
  transaction: Queryable,
  requestId: string,
): Promise<QueryResult<LocalPilotDeletionRow>> {
  return transaction.query<LocalPilotDeletionRow>(
    `SELECT
       result_request_id AS request_id,
       result_household_id AS household_id,
       result_requested_by_member_id AS requested_by_member_id,
       result_status AS request_status,
       result_stop_use_epoch::text AS stop_use_epoch,
       result_stopped_at AS stopped_at,
       result_replayed AS replayed
     FROM pa_local_pilot_request_household_deletion($1)`,
    [requestId],
  );
}

function normalizeInput(
  value: RequestLocalPilotHouseholdDeletionInput,
): RequestLocalPilotHouseholdDeletionInput {
  const input = exactRecord(value, INPUT_KEYS);
  const principal = exactRecord(input['principal'], PRINCIPAL_KEYS);
  return Object.freeze({
    principal: Object.freeze({
      householdId: validUuid(principal['householdId']),
      memberId: validUuid(principal['memberId']),
    }),
    requestId: validUuid(input['requestId']),
  });
}

function validResult(
  row: LocalPilotDeletionRow | undefined,
  input: RequestLocalPilotHouseholdDeletionInput,
): LocalPilotHouseholdDeletionResult {
  if (
    row === undefined ||
    row.request_id !== input.requestId ||
    row.household_id !== input.principal.householdId ||
    row.requested_by_member_id !== input.principal.memberId ||
    row.request_status !== STOP_USE_STATUS ||
    typeof row.replayed !== 'boolean'
  ) {
    throw new LocalPilotDeletionPersistenceError();
  }
  const stopUseEpoch = positiveSafeInteger(row.stop_use_epoch);
  if (stopUseEpoch !== 1) throw new LocalPilotDeletionPersistenceError();
  return Object.freeze({
    requestId: row.request_id,
    householdId: row.household_id,
    requestedByMemberId: row.requested_by_member_id,
    status: STOP_USE_STATUS,
    stopUseEpoch,
    stoppedAt: canonicalTimestamp(row.stopped_at),
    replayed: row.replayed,
  });
}

function exactRecord(value: unknown, expectedKeys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotDeletionValidationError();
  }
  const keys = Reflect.ownKeys(value);
  const expected = [...expectedKeys].sort();
  if (
    keys.some((key) => typeof key !== 'string') ||
    keys.length !== expected.length ||
    (keys as string[]).toSorted().some((key, index) => key !== expected[index]) ||
    keys.some((key) => !hasOwnDataProperty(value, key))
  ) {
    throw new LocalPilotDeletionValidationError();
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}

function validUuid(value: unknown): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotDeletionValidationError();
  }
  return value;
}

function positiveSafeInteger(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new LocalPilotDeletionPersistenceError();
  }
  return parsed;
}

function canonicalTimestamp(value: unknown): string {
  const parsed = value instanceof Date ? new Date(value.valueOf()) : new Date(String(value));
  if (Number.isNaN(parsed.valueOf())) throw new LocalPilotDeletionPersistenceError();
  return parsed.toISOString();
}

function validSignal(signal: AbortSignal | undefined): void {
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new LocalPilotDeletionValidationError();
  }
}

function isPostgresConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === '23505'
  );
}
