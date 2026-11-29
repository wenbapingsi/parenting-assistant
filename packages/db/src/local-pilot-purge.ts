import type { QueryResult, QueryResultRow } from 'pg';

import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import { assertLocalPilotMaintenanceCatalogContract } from './local-pilot-database.js';
import type { MigrationClient, MigrationConnectionProvider } from './sql-migrations.js';

const COORDINATE_KEYS = ['issuerRole', 'maintenanceRole', 'runtimeRole', 'schemaName'] as const;
const WATERMARK_KEYS = [
  'deletionRequestId',
  'householdId',
  'purgeEpoch',
  'purgeRequestId',
  'purgedAt',
  'requestedByMemberId',
  'stopUseEpoch',
  'stoppedAt',
  'watermarkSequence',
] as const;
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const PURGE_STATUS = 'active_payload_purged' as const;
const FIXED_HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000041' as const;
const FIXED_HUSBAND_MEMBER_ID = '00000000-0000-7000-8000-000000000042' as const;
const ONE_SHOT_PURGE_CONNECTION = new Error('Local pilot purge connection is one-shot');
const ABORTED_PURGE_CONNECTION = new Error('Local pilot purge connection was aborted');

export type LocalPilotMaintenanceCoordinates = Readonly<{
  issuerRole: string;
  maintenanceRole: string;
  runtimeRole: string;
  schemaName: string;
}>;

export type LocalPilotPurgeWatermark = Readonly<{
  purgeRequestId: string;
  householdId: string;
  deletionRequestId: string;
  requestedByMemberId: string;
  stopUseEpoch: 1;
  purgeEpoch: 1;
  watermarkSequence: 2;
  /** Canonical millisecond-precision public stop-use timestamp. */
  stoppedAt: string;
  /** Canonical millisecond-precision externally frozen payload-purge timestamp. */
  purgedAt: string;
}>;

export type LocalPilotPurgeResult = Readonly<{
  purgeRequestId: string;
  householdId: string;
  deletionRequestId: string;
  requestedByMemberId: string;
  stopUseEpoch: 1;
  purgeEpoch: 1;
  watermarkSequence: 2;
  status: typeof PURGE_STATUS;
  stoppedAt: string;
  purgedAt: string;
}>;

export class LocalPilotPurgeValidationError extends Error {
  readonly code = 'LOCAL_PILOT_PURGE_WATERMARK_INVALID';

  constructor() {
    super('Local pilot purge watermark is invalid');
    this.name = 'LocalPilotPurgeValidationError';
  }
}

export class LocalPilotPurgeAttestationError extends Error {
  readonly code = 'LOCAL_PILOT_PURGE_MAINTENANCE_ATTESTATION_FAILED';

  constructor() {
    super('Local pilot purge maintenance identity is unsafe');
    this.name = 'LocalPilotPurgeAttestationError';
  }
}

export class LocalPilotPurgePersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_PURGE_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot active-content purge failed');
    this.name = 'LocalPilotPurgePersistenceError';
  }
}

export class LocalPilotPurgeCommitOutcomeUnknownError extends Error {
  readonly code = 'LOCAL_PILOT_PURGE_COMMIT_OUTCOME_UNKNOWN';

  constructor() {
    super('Local pilot purge commit outcome is unknown');
    this.name = 'LocalPilotPurgeCommitOutcomeUnknownError';
  }
}

type PurgeRow = QueryResultRow &
  Readonly<{
    purge_request_id: unknown;
    household_id: unknown;
    deletion_request_id: unknown;
    requested_by_member_id: unknown;
    stop_use_epoch: unknown;
    purge_epoch: unknown;
    watermark_sequence: unknown;
    status: unknown;
    stopped_at: unknown;
    purged_at: unknown;
  }>;

/**
 * Applies an exclusive-published deletion watermark through the isolated
 * maintenance principal. The operation accepts no body, reason, row count,
 * fingerprint, token, provider, channel, or free-form audit metadata.
 *
 * The supplied connection is always destroyed. This module is deliberately
 * uncomposed: maintenance credentials belong only to the separately reviewed
 * recovery environment and must never be mounted into API or ordinary worker
 * containers.
 */
export async function applyLocalPilotPurgeWatermark(
  provider: MigrationConnectionProvider,
  rawCoordinates: LocalPilotMaintenanceCoordinates,
  rawWatermark: LocalPilotPurgeWatermark,
  signal?: AbortSignal,
): Promise<LocalPilotPurgeResult> {
  const coordinates = normalizeCoordinates(rawCoordinates);
  const watermark = normalizeWatermark(rawWatermark);
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new LocalPilotPurgeValidationError();
  }

  return await withOneShotPurgeConnection(
    provider,
    async (client) => {
      await assertMaintenanceSession(client, coordinates);
      signal?.throwIfAborted();
      const result = await callPurgeRoutine(client, coordinates, watermark);
      signal?.throwIfAborted();
      return validResult(result, watermark);
    },
    signal,
  );
}

async function assertMaintenanceSession(
  client: MigrationClient,
  coordinates: LocalPilotMaintenanceCoordinates,
): Promise<void> {
  let result: QueryResult<{ identity_ok: unknown } & QueryResultRow>;
  try {
    await assertLocalPilotMaintenanceCatalogContract(client, coordinates);
    result = await client.query<{ identity_ok: unknown } & QueryResultRow>(
      `SELECT (
         current_user = $1
         AND session_user = $1
         AND pg_catalog.current_setting('role') = 'none'
         AND pg_catalog.current_schema() = $2
         AND pg_catalog.current_schemas(false)::text[] = ARRAY[$2]::text[]
         AND role.rolcanlogin
         AND NOT role.rolsuper
         AND NOT role.rolbypassrls
         AND NOT role.rolcreatedb
         AND NOT role.rolcreaterole
         AND NOT role.rolinherit
         AND NOT role.rolreplication
         AND pg_catalog.has_database_privilege(role.oid, pg_catalog.current_database(), 'CONNECT')
         AND NOT pg_catalog.has_database_privilege(role.oid, pg_catalog.current_database(), 'CREATE')
         AND NOT pg_catalog.has_database_privilege(role.oid, pg_catalog.current_database(), 'TEMP')
         AND pg_catalog.has_schema_privilege(role.oid, $2, 'USAGE')
         AND NOT pg_catalog.has_schema_privilege(role.oid, $2, 'CREATE')
         AND NOT EXISTS (
           SELECT 1
           FROM pg_catalog.pg_auth_members AS membership
           WHERE membership.member = role.oid OR membership.roleid = role.oid
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_db_role_setting AS role_setting
           WHERE role_setting.setrole = role.oid
         )
         AND routine.prosecdef
         AND routine.provolatile = 'v'
         AND routine.proisstrict
         AND routine.proparallel = 'u'
         AND routine.proconfig = ARRAY['search_path=pg_catalog']::text[]
         AND routine.prokind = 'f'
         AND routine.proretset
         AND routine.prorettype = 'record'::pg_catalog.regtype
         AND pg_catalog.pg_get_function_identity_arguments(routine.oid) =
           'p_purge_request_id uuid, p_household_id uuid, p_deletion_request_id uuid, p_requested_by_member_id uuid, p_stop_use_epoch bigint, p_purge_epoch bigint, p_watermark_sequence bigint, p_stopped_at timestamp with time zone, p_purged_at timestamp with time zone'
         AND pg_catalog.pg_get_function_result(routine.oid) =
           'TABLE(result_purge_request_id uuid, result_household_id uuid, result_deletion_request_id uuid, result_requested_by_member_id uuid, result_stop_use_epoch bigint, result_purge_epoch bigint, result_watermark_sequence bigint, result_status text, result_stopped_at timestamp with time zone, result_purged_at timestamp with time zone)'
         AND routine.proowner = namespace.nspowner
         AND routine.proowner <> role.oid
         AND pg_catalog.has_function_privilege(role.oid, routine.oid, 'EXECUTE')
         AND (
           SELECT pg_catalog.count(*)
           FROM pg_catalog.aclexplode(
             COALESCE(
               routine.proacl,
               pg_catalog.acldefault('f', routine.proowner)
             )
           ) AS privilege
           WHERE privilege.privilege_type = 'EXECUTE'
             AND privilege.grantee = role.oid
             AND NOT privilege.is_grantable
         ) = 1
         AND NOT EXISTS (
           SELECT 1
           FROM pg_catalog.aclexplode(
             COALESCE(
               routine.proacl,
               pg_catalog.acldefault('f', routine.proowner)
             )
           ) AS privilege
           WHERE privilege.privilege_type = 'EXECUTE'
             AND privilege.grantee <> role.oid
         )
         AND NOT EXISTS (
           SELECT 1
           FROM pg_catalog.pg_proc AS other_routine
           WHERE other_routine.pronamespace = namespace.oid
             AND other_routine.oid <> routine.oid
             AND other_routine.proname NOT IN ('pa_upload_expire','pa_upload_cleanup_due','pa_upload_cleanup_done')
             AND pg_catalog.has_function_privilege(role.oid, other_routine.oid, 'EXECUTE')
         )
         AND NOT EXISTS (
           SELECT 1
           FROM pg_catalog.pg_class AS sequence
           WHERE sequence.relnamespace = namespace.oid
             AND sequence.relkind = 'S'
             AND (
               pg_catalog.has_sequence_privilege(role.oid, sequence.oid, 'USAGE')
               OR pg_catalog.has_sequence_privilege(role.oid, sequence.oid, 'SELECT')
               OR pg_catalog.has_sequence_privilege(role.oid, sequence.oid, 'UPDATE')
             )
         )
         AND NOT EXISTS (
           SELECT 1
           FROM pg_catalog.pg_class AS relation
           WHERE relation.relnamespace = namespace.oid
             AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
             AND (
               pg_catalog.has_table_privilege(role.oid, relation.oid, 'SELECT')
               OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'INSERT')
               OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'UPDATE')
               OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'DELETE')
               OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'TRUNCATE')
               OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'REFERENCES')
               OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'TRIGGER')
               OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'MAINTAIN')
               OR pg_catalog.has_any_column_privilege(role.oid, relation.oid, 'SELECT')
               OR pg_catalog.has_any_column_privilege(role.oid, relation.oid, 'INSERT')
               OR pg_catalog.has_any_column_privilege(role.oid, relation.oid, 'UPDATE')
               OR pg_catalog.has_any_column_privilege(role.oid, relation.oid, 'REFERENCES')
             )
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_namespace AS owned_namespace
           WHERE owned_namespace.nspowner = role.oid
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_class AS owned_relation
           WHERE owned_relation.relowner = role.oid
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_proc AS owned_routine
           WHERE owned_routine.proowner = role.oid
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_type AS owned_type
           WHERE owned_type.typowner = role.oid
         )
         AND NOT EXISTS (
           SELECT 1
           FROM pg_catalog.pg_parameter_acl AS parameter_acl
           WHERE pg_catalog.has_parameter_privilege(role.oid, parameter_acl.parname, 'SET')
              OR pg_catalog.has_parameter_privilege(
                   role.oid,
                   parameter_acl.parname,
                   'ALTER SYSTEM'
                 )
         )
       ) AS identity_ok
       FROM pg_catalog.pg_roles AS role
       JOIN pg_catalog.pg_namespace AS namespace ON namespace.nspname = $2
       JOIN pg_catalog.pg_proc AS routine
         ON routine.oid = (
           pg_catalog.quote_ident($2) ||
           '.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'
         )::pg_catalog.regprocedure
       WHERE role.rolname = $1`,
      [coordinates.maintenanceRole, coordinates.schemaName],
    );
  } catch {
    throw new LocalPilotPurgeAttestationError();
  }
  if (result.rowCount !== 1 || result.rows.length !== 1 || result.rows[0]?.identity_ok !== true) {
    throw new LocalPilotPurgeAttestationError();
  }
}

function callPurgeRoutine(
  client: MigrationClient,
  coordinates: LocalPilotMaintenanceCoordinates,
  watermark: LocalPilotPurgeWatermark,
): Promise<QueryResult<PurgeRow>> {
  return client.query<PurgeRow>(
    `SELECT
       result_purge_request_id AS purge_request_id,
       result_household_id AS household_id,
       result_deletion_request_id AS deletion_request_id,
       result_requested_by_member_id AS requested_by_member_id,
       result_stop_use_epoch::text AS stop_use_epoch,
       result_purge_epoch::text AS purge_epoch,
       result_watermark_sequence::text AS watermark_sequence,
       result_status AS status,
       result_stopped_at AS stopped_at,
       result_purged_at AS purged_at
     FROM "${coordinates.schemaName}".pa_local_pilot_apply_purge_watermark(
       $1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz
     )`,
    [
      watermark.purgeRequestId,
      watermark.householdId,
      watermark.deletionRequestId,
      watermark.requestedByMemberId,
      watermark.stopUseEpoch,
      watermark.purgeEpoch,
      watermark.watermarkSequence,
      watermark.stoppedAt,
      watermark.purgedAt,
    ],
  );
}

function validResult(
  result: QueryResult<PurgeRow>,
  watermark: LocalPilotPurgeWatermark,
): LocalPilotPurgeResult {
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotPurgePersistenceError();
  }
  const row = result.rows[0];
  const purgeEpoch = positiveSafeInteger(row?.purge_epoch, LocalPilotPurgePersistenceError);
  const watermarkSequence = positiveSafeInteger(
    row?.watermark_sequence,
    LocalPilotPurgePersistenceError,
  );
  if (
    row === undefined ||
    row.purge_request_id !== watermark.purgeRequestId ||
    row.household_id !== watermark.householdId ||
    row.deletion_request_id !== watermark.deletionRequestId ||
    row.requested_by_member_id !== watermark.requestedByMemberId ||
    Number(row.stop_use_epoch) !== 1 ||
    purgeEpoch !== 1 ||
    watermarkSequence !== 2 ||
    row.status !== PURGE_STATUS
  ) {
    throw new LocalPilotPurgePersistenceError();
  }
  const stoppedAt = canonicalInstant(row.stopped_at, LocalPilotPurgePersistenceError);
  const purgedAt = canonicalInstant(row.purged_at, LocalPilotPurgePersistenceError);
  if (stoppedAt !== watermark.stoppedAt || purgedAt !== watermark.purgedAt) {
    throw new LocalPilotPurgePersistenceError();
  }
  return Object.freeze({
    purgeRequestId: watermark.purgeRequestId,
    householdId: watermark.householdId,
    deletionRequestId: watermark.deletionRequestId,
    requestedByMemberId: watermark.requestedByMemberId,
    stopUseEpoch: 1,
    purgeEpoch,
    watermarkSequence,
    status: PURGE_STATUS,
    stoppedAt,
    purgedAt,
  });
}

async function withOneShotPurgeConnection<T>(
  provider: MigrationConnectionProvider,
  operation: (client: MigrationClient) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let client: MigrationClient | undefined;
  let session: AbortIsolatedPurgeClient | undefined;
  let transactionOpen = false;
  let commitDispatched = false;
  let outcome: Readonly<{ value: T }> | undefined;
  let succeeded = false;
  let cleanupSucceeded = true;
  let retainedError:
    LocalPilotPurgeAttestationError | LocalPilotPurgeCommitOutcomeUnknownError | undefined;
  try {
    if (
      typeof provider !== 'object' ||
      provider === null ||
      typeof provider.connect !== 'function'
    ) {
      throw new LocalPilotPurgePersistenceError();
    }
    client = await connectPurgeClient(provider, signal);
    if (
      typeof client !== 'object' ||
      client === null ||
      typeof client.query !== 'function' ||
      typeof client.release !== 'function'
    ) {
      throw new LocalPilotPurgePersistenceError();
    }
    session = new AbortIsolatedPurgeClient(client, signal);
    session.throwIfAborted();
    const begun = await session.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    if (begun.command !== 'BEGIN') throw new LocalPilotPurgePersistenceError();
    transactionOpen = true;
    const value = await operation(session);
    session.throwIfAborted();
    const committed = await session.commit(() => {
      commitDispatched = true;
    });
    if (committed.command !== 'COMMIT') throw new LocalPilotPurgePersistenceError();
    transactionOpen = false;
    outcome = { value };
    succeeded = true;
  } catch (caught: unknown) {
    if (commitDispatched && transactionOpen) {
      retainedError = new LocalPilotPurgeCommitOutcomeUnknownError();
    } else if (caught instanceof LocalPilotPurgeAttestationError) {
      retainedError = caught;
    }
    if (session !== undefined && transactionOpen && !commitDispatched && !session.destroyed) {
      try {
        const rolledBack = await session.query('ROLLBACK');
        if (rolledBack.command !== 'ROLLBACK') cleanupSucceeded = false;
      } catch {
        cleanupSucceeded = false;
        // Destructive release and the fixed public error remain authoritative.
      }
    }
  }

  let connectionClosed = false;
  if (session !== undefined) {
    connectionClosed = await session.close();
    if (!connectionClosed) succeeded = false;
  } else if (client !== undefined) {
    destroyPurgeClient(client, ONE_SHOT_PURGE_CONNECTION);
    succeeded = false;
  }
  if (retainedError instanceof LocalPilotPurgeCommitOutcomeUnknownError) throw retainedError;
  if (
    retainedError instanceof LocalPilotPurgeAttestationError &&
    cleanupSucceeded &&
    connectionClosed
  ) {
    throw retainedError;
  }
  if (!succeeded || outcome === undefined) throw new LocalPilotPurgePersistenceError();
  return outcome.value;
}

class AbortIsolatedPurgeClient implements MigrationClient {
  #closed = false;
  #destroyed = false;

  constructor(
    private readonly client: MigrationClient,
    private readonly signal?: AbortSignal,
  ) {
    if (signal?.aborted) this.destroy(ABORTED_PURGE_CONNECTION);
  }

  get destroyed(): boolean {
    return this.#destroyed;
  }

  throwIfAborted(): void {
    if (this.#closed || this.#destroyed || this.signal?.aborted) {
      this.destroy(ABORTED_PURGE_CONNECTION);
      throw ABORTED_PURGE_CONNECTION;
    }
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.throwIfAborted();
    const pending = this.client.query<R>(text, values);
    return await racePurgeOperation(pending, this.signal, () => {
      this.destroy(ABORTED_PURGE_CONNECTION);
    });
  }

  async commit(onDispatched: () => void): Promise<QueryResult<QueryResultRow>> {
    this.throwIfAborted();
    const pending = this.client.query('COMMIT');
    onDispatched();
    return await racePurgeOperation(pending, this.signal, () => {
      this.destroy(ABORTED_PURGE_CONNECTION);
    });
  }

  release(): never {
    throw new LocalPilotPurgePersistenceError();
  }

  async close(): Promise<boolean> {
    if (this.#closed || this.#destroyed) return false;
    this.#closed = true;
    try {
      await this.client.release(ONE_SHOT_PURGE_CONNECTION);
      return true;
    } catch {
      return false;
    }
  }

  private destroy(reason: Error): void {
    if (this.#closed || this.#destroyed) return;
    this.#destroyed = true;
    destroyPurgeClient(this.client, reason);
  }
}

async function connectPurgeClient(
  provider: MigrationConnectionProvider,
  signal?: AbortSignal,
): Promise<MigrationClient> {
  if (signal?.aborted) throw ABORTED_PURGE_CONNECTION;
  const connecting = Promise.resolve().then(() => provider.connect());
  return await racePurgeOperation(connecting, signal, () => {
    void connecting.then(
      (lateClient) => destroyPurgeClient(lateClient, ABORTED_PURGE_CONNECTION),
      () => undefined,
    );
  });
}

function racePurgeOperation<T>(
  operation: Promise<T>,
  signal: AbortSignal | undefined,
  onAbort: () => void,
): Promise<T> {
  if (signal === undefined) return operation;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (): void => signal.removeEventListener('abort', abort);
    const abort = (): void => {
      if (settled) return;
      settled = true;
      finish();
      onAbort();
      reject(ABORTED_PURGE_CONNECTION);
    };
    signal.addEventListener('abort', abort, { once: true });
    operation.then(
      (value) => {
        if (settled) return;
        settled = true;
        finish();
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        finish();
        reject(error instanceof Error ? error : ONE_SHOT_PURGE_CONNECTION);
      },
    );
    if (signal.aborted) abort();
  });
}

function destroyPurgeClient(client: MigrationClient, reason: Error): void {
  try {
    const released = client.release(reason);
    if (released !== undefined) void released.catch(() => undefined);
  } catch {
    // Failure is already fixed and the connection must never be reused.
  }
}

function normalizeCoordinates(value: unknown): LocalPilotMaintenanceCoordinates {
  if (!isExactRecord(value, COORDINATE_KEYS)) throw new LocalPilotPurgeValidationError();
  const issuerRole = validIdentifier(value['issuerRole']);
  const maintenanceRole = validIdentifier(value['maintenanceRole']);
  const runtimeRole = validIdentifier(value['runtimeRole']);
  const schemaName = validIdentifier(value['schemaName']);
  if (
    new Set([issuerRole, maintenanceRole, runtimeRole, schemaName]).size !== 4 ||
    issuerRole === 'public' ||
    maintenanceRole === 'public' ||
    runtimeRole === 'public' ||
    schemaName === 'public' ||
    schemaName === 'information_schema'
  ) {
    throw new LocalPilotPurgeValidationError();
  }
  return Object.freeze({ issuerRole, maintenanceRole, runtimeRole, schemaName });
}

function normalizeWatermark(value: unknown): LocalPilotPurgeWatermark {
  if (!isExactRecord(value, WATERMARK_KEYS)) throw new LocalPilotPurgeValidationError();
  const purgeRequestId = validUuid(value['purgeRequestId']);
  const householdId = validUuid(value['householdId']);
  const deletionRequestId = validUuid(value['deletionRequestId']);
  const requestedByMemberId = validUuid(value['requestedByMemberId']);
  const purgeEpoch = positiveSafeInteger(value['purgeEpoch'], LocalPilotPurgeValidationError);
  const watermarkSequence = positiveSafeInteger(
    value['watermarkSequence'],
    LocalPilotPurgeValidationError,
  );
  if (
    purgeRequestId === householdId ||
    purgeRequestId === deletionRequestId ||
    purgeRequestId === requestedByMemberId ||
    deletionRequestId === householdId ||
    deletionRequestId === requestedByMemberId ||
    householdId === requestedByMemberId ||
    householdId !== FIXED_HOUSEHOLD_ID ||
    requestedByMemberId !== FIXED_HUSBAND_MEMBER_ID ||
    value['stopUseEpoch'] !== 1 ||
    purgeEpoch !== 1 ||
    watermarkSequence !== 2
  ) {
    throw new LocalPilotPurgeValidationError();
  }
  const stoppedAt = canonicalInstant(value['stoppedAt'], LocalPilotPurgeValidationError);
  const purgedAt = canonicalInstant(value['purgedAt'], LocalPilotPurgeValidationError);
  if (
    Date.parse(stoppedAt) > Date.now() ||
    Date.parse(purgedAt) > Date.now() ||
    Date.parse(purgedAt) < Date.parse(stoppedAt)
  ) {
    throw new LocalPilotPurgeValidationError();
  }
  return Object.freeze({
    purgeRequestId,
    householdId,
    deletionRequestId,
    requestedByMemberId,
    stopUseEpoch: 1,
    purgeEpoch: 1,
    watermarkSequence: 2,
    stoppedAt,
    purgedAt,
  });
}

function validIdentifier(value: unknown): string {
  if (typeof value !== 'string' || !DATABASE_IDENTIFIER.test(value) || value.startsWith('pg_')) {
    throw new LocalPilotPurgeValidationError();
  }
  return value;
}

function validUuid(value: unknown): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    throw new LocalPilotPurgeValidationError();
  }
  return value;
}

function positiveSafeInteger(
  value: unknown,
  ErrorType: typeof LocalPilotPurgeValidationError | typeof LocalPilotPurgePersistenceError,
): number {
  const normalized =
    typeof value === 'string' && /^[1-9][0-9]*$/u.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(normalized) || Number(normalized) < 1) throw new ErrorType();
  return Number(normalized);
}

function canonicalInstant(
  value: unknown,
  ErrorType: typeof LocalPilotPurgeValidationError | typeof LocalPilotPurgePersistenceError,
): string {
  const parsed = value instanceof Date ? new Date(value.valueOf()) : new Date(String(value));
  if (Number.isNaN(parsed.valueOf())) throw new ErrorType();
  const canonical = parsed.toISOString();
  if (typeof value === 'string' && (!ISO_INSTANT_PATTERN.test(value) || value !== canonical)) {
    throw new ErrorType();
  }
  return canonical;
}

function isExactRecord(
  value: unknown,
  expectedKeys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value);
  const expected = [...expectedKeys].sort();
  return (
    keys.every((key) => typeof key === 'string' && hasOwnDataProperty(value, key)) &&
    keys.length === expected.length &&
    (keys as string[]).toSorted().every((key, index) => key === expected[index])
  );
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}
