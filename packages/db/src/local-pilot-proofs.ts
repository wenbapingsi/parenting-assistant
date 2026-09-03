import type { QueryResult, QueryResultRow } from 'pg';

import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  assertLocalPilotIssuerContract,
  assertLocalPilotRuntimeContract,
  type LocalPilotDatabaseCoordinates,
} from './local-pilot-database.js';
import type { MigrationClient, MigrationConnectionProvider } from './sql-migrations.js';

const RECORD_KEYS = [
  'jtiFingerprint',
  'householdId',
  'memberId',
  'memberVersion',
  'purpose',
  'audience',
  'issuedAt',
  'notBefore',
  'expiresAt',
] as const;
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const LOOPBACK_AUDIENCE_PATTERN = /^https:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/u;
const MAX_PROOF_LIFETIME_MS = 15 * 60 * 1_000;
const MAX_MEMBER_VERSION = 2_147_483_647;
const ONE_SHOT_PROOF_CONNECTION = new Error('Local pilot proof connection is one-shot');
const ABORTED_PROOF_CONNECTION = new Error('Local pilot proof connection was aborted');

export const LOCAL_PILOT_LOGIN_PROOF_PURPOSE = 'local_pilot_login' as const;
export const LOCAL_PILOT_LOGIN_PROOF_ISSUANCE_CLOCK_SKEW_MS = 30_000 as const;

export type LocalPilotLoginProofRecord = Readonly<{
  jtiFingerprint: string;
  householdId: string;
  memberId: string;
  memberVersion: number;
  purpose: typeof LOCAL_PILOT_LOGIN_PROOF_PURPOSE;
  audience: string;
  issuedAt: string;
  notBefore: string;
  expiresAt: string;
}>;

export type LocalPilotConsumedProofPrincipal = Readonly<{
  householdId: string;
  memberId: string;
  memberVersion: number;
}>;

export class LocalPilotLoginProofValidationError extends Error {
  readonly code = 'LOCAL_PILOT_LOGIN_PROOF_INVALID';

  constructor() {
    super('Local pilot login proof record is invalid');
    this.name = 'LocalPilotLoginProofValidationError';
  }
}

export class LocalPilotLoginProofPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_LOGIN_PROOF_PERSISTENCE_FAILED';

  constructor() {
    super('Local pilot login proof persistence failed');
    this.name = 'LocalPilotLoginProofPersistenceError';
  }
}

/**
 * Registers public signed-claim metadata through the direct offline issuer.
 * The bearer proof, signature, raw JTI, signing key, credentials, and family
 * text are neither accepted nor persisted. Duplicate or inactive authority is
 * an ordinary false result and never overwrites a durable record.
 */
export async function issueLocalPilotLoginProof(
  provider: MigrationConnectionProvider,
  coordinates: LocalPilotDatabaseCoordinates,
  input: LocalPilotLoginProofRecord,
  signal?: AbortSignal,
): Promise<boolean> {
  const record = normalizeRecord(input);
  return await withOneShotProofConnection(
    provider,
    async (client) => {
      await assertLocalPilotIssuerContract(client, coordinates);
      signal?.throwIfAborted();
      const result = await client.query<{ issued: unknown } & QueryResultRow>(
        `SELECT pa_local_pilot_issue_login_proof(
           $1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9::timestamptz
         ) AS issued`,
        recordValues(record),
      );
      if (result.rows.length !== 1 || typeof result.rows[0]?.issued !== 'boolean') {
        throw new LocalPilotLoginProofPersistenceError();
      }
      return result.rows[0].issued;
    },
    signal,
  );
}

/**
 * Atomically consumes one exact, already signature-validated claim set through
 * the direct runtime role. Absence, mismatch, expiry, revocation, version
 * drift, and replay are intentionally indistinguishable.
 */
export async function consumeLocalPilotLoginProof(
  provider: MigrationConnectionProvider,
  coordinates: LocalPilotDatabaseCoordinates,
  input: LocalPilotLoginProofRecord,
  signal?: AbortSignal,
): Promise<LocalPilotConsumedProofPrincipal | undefined> {
  const record = normalizeRecord(input);
  return await withOneShotProofConnection(
    provider,
    async (client) => {
      await assertLocalPilotRuntimeContract(client, coordinates);
      signal?.throwIfAborted();
      const result = await client.query<
        {
          principal_household_id: unknown;
          principal_member_id: unknown;
          principal_member_version: unknown;
        } & QueryResultRow
      >(
        `SELECT principal_household_id, principal_member_id, principal_member_version
         FROM pa_local_pilot_consume_login_proof(
           $1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9::timestamptz
         )`,
        recordValues(record),
      );
      if (result.rows.length === 0 && result.rowCount === 0) return undefined;
      if (result.rows.length !== 1 || result.rowCount !== 1) {
        throw new LocalPilotLoginProofPersistenceError();
      }
      const row = result.rows[0];
      if (
        row?.principal_household_id !== record.householdId ||
        row.principal_member_id !== record.memberId ||
        row.principal_member_version !== record.memberVersion
      ) {
        throw new LocalPilotLoginProofPersistenceError();
      }
      return Object.freeze({
        householdId: record.householdId,
        memberId: record.memberId,
        memberVersion: record.memberVersion,
      });
    },
    signal,
  );
}

async function withOneShotProofConnection<T>(
  provider: MigrationConnectionProvider,
  operation: (client: MigrationClient) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let client: MigrationClient | undefined;
  let session: AbortIsolatedProofClient | undefined;
  let transactionOpen = false;
  let commitStarted = false;
  let outcome: Readonly<{ value: T }> | undefined;
  let succeeded = false;
  try {
    if (
      typeof provider !== 'object' ||
      provider === null ||
      typeof provider.connect !== 'function'
    ) {
      throw new LocalPilotLoginProofPersistenceError();
    }
    client = await connectProofClient(provider, signal);
    if (
      typeof client !== 'object' ||
      client === null ||
      typeof client.query !== 'function' ||
      typeof client.release !== 'function'
    ) {
      throw new LocalPilotLoginProofPersistenceError();
    }
    session = new AbortIsolatedProofClient(client, signal);
    session.throwIfAborted();
    const begun = await session.query('BEGIN');
    if (begun.command !== 'BEGIN') throw new LocalPilotLoginProofPersistenceError();
    transactionOpen = true;
    const value = await operation(session);
    session.throwIfAborted();
    commitStarted = true;
    const committed = await session.query('COMMIT');
    if (committed.command !== 'COMMIT') throw new LocalPilotLoginProofPersistenceError();
    transactionOpen = false;
    outcome = { value };
    succeeded = true;
  } catch {
    if (session !== undefined && transactionOpen && !commitStarted && !session.destroyed) {
      try {
        await session.query('ROLLBACK');
      } catch {
        // The fixed error and destructive release below remain authoritative.
      }
    }
  }

  if (session !== undefined) {
    if (!(await session.close())) succeeded = false;
  } else if (client !== undefined) {
    destroyProofClient(client, ONE_SHOT_PROOF_CONNECTION);
    succeeded = false;
  }
  if (!succeeded || outcome === undefined) throw new LocalPilotLoginProofPersistenceError();
  return outcome.value;
}

class AbortIsolatedProofClient implements MigrationClient {
  #closed = false;
  #destroyed = false;

  constructor(
    private readonly client: MigrationClient,
    private readonly signal?: AbortSignal,
  ) {
    if (signal?.aborted) this.destroy(ABORTED_PROOF_CONNECTION);
  }

  get destroyed(): boolean {
    return this.#destroyed;
  }

  throwIfAborted(): void {
    if (this.#closed || this.#destroyed || this.signal?.aborted) {
      this.destroy(ABORTED_PROOF_CONNECTION);
      throw ABORTED_PROOF_CONNECTION;
    }
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.throwIfAborted();
    const pending = this.client.query<R>(text, values);
    return await raceProofOperation(pending, this.signal, () => {
      this.destroy(ABORTED_PROOF_CONNECTION);
    });
  }

  release(): never {
    throw new LocalPilotLoginProofPersistenceError();
  }

  async close(): Promise<boolean> {
    if (this.#closed || this.#destroyed) return false;
    this.#closed = true;
    try {
      await this.client.release(ONE_SHOT_PROOF_CONNECTION);
      return true;
    } catch {
      return false;
    }
  }

  private destroy(reason: Error): void {
    if (this.#closed || this.#destroyed) return;
    this.#destroyed = true;
    destroyProofClient(this.client, reason);
  }
}

async function connectProofClient(
  provider: MigrationConnectionProvider,
  signal?: AbortSignal,
): Promise<MigrationClient> {
  if (signal?.aborted) throw ABORTED_PROOF_CONNECTION;
  const connecting = Promise.resolve().then(() => provider.connect());
  return await raceProofOperation(connecting, signal, () => {
    void connecting.then(
      (lateClient) => destroyProofClient(lateClient, ABORTED_PROOF_CONNECTION),
      () => undefined,
    );
  });
}

function raceProofOperation<T>(
  operation: Promise<T>,
  signal: AbortSignal | undefined,
  onAbort: () => void,
): Promise<T> {
  if (signal === undefined) return operation;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (): void => {
      signal.removeEventListener('abort', abort);
    };
    const abort = (): void => {
      if (settled) return;
      settled = true;
      finish();
      onAbort();
      reject(ABORTED_PROOF_CONNECTION);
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
        reject(error instanceof Error ? error : ONE_SHOT_PROOF_CONNECTION);
      },
    );
    if (signal.aborted) abort();
  });
}

function destroyProofClient(client: MigrationClient, reason: Error): void {
  try {
    const released = client.release(reason);
    if (released !== undefined) void released.catch(() => undefined);
  } catch {
    // The public operation has already failed closed. Never reuse this client.
  }
}

function normalizeRecord(input: LocalPilotLoginProofRecord): LocalPilotLoginProofRecord {
  if (!isExactRecord(input, RECORD_KEYS)) throw new LocalPilotLoginProofValidationError();
  const {
    jtiFingerprint,
    householdId,
    memberId,
    memberVersion,
    purpose,
    audience,
    issuedAt,
    notBefore,
    expiresAt,
  } = input;
  const audienceMatch =
    typeof audience === 'string' ? LOOPBACK_AUDIENCE_PATTERN.exec(audience) : null;
  const port = Number(audienceMatch?.[1]);
  const issuedAtMs = canonicalInstant(issuedAt);
  const notBeforeMs = canonicalInstant(notBefore);
  const expiresAtMs = canonicalInstant(expiresAt);
  if (
    typeof jtiFingerprint !== 'string' ||
    !FINGERPRINT_PATTERN.test(jtiFingerprint) ||
    typeof householdId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(householdId) ||
    typeof memberId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(memberId) ||
    householdId === memberId ||
    !Number.isSafeInteger(memberVersion) ||
    memberVersion < 1 ||
    memberVersion > MAX_MEMBER_VERSION ||
    purpose !== LOCAL_PILOT_LOGIN_PROOF_PURPOSE ||
    audienceMatch === null ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    issuedAtMs === undefined ||
    notBeforeMs === undefined ||
    expiresAtMs === undefined ||
    issuedAtMs > notBeforeMs ||
    notBeforeMs >= expiresAtMs ||
    expiresAtMs - issuedAtMs > MAX_PROOF_LIFETIME_MS
  ) {
    throw new LocalPilotLoginProofValidationError();
  }
  return Object.freeze({
    jtiFingerprint,
    householdId,
    memberId,
    memberVersion,
    purpose,
    audience,
    issuedAt,
    notBefore,
    expiresAt,
  });
}

function canonicalInstant(value: unknown): number | undefined {
  if (typeof value !== 'string' || !ISO_INSTANT_PATTERN.test(value)) return undefined;
  const milliseconds = Date.parse(value);
  if (!Number.isSafeInteger(milliseconds) || new Date(milliseconds).toISOString() !== value) {
    return undefined;
  }
  return milliseconds;
}

function recordValues(record: LocalPilotLoginProofRecord): readonly unknown[] {
  return [
    record.jtiFingerprint,
    record.householdId,
    record.memberId,
    record.memberVersion,
    record.purpose,
    record.audience,
    record.issuedAt,
    record.notBefore,
    record.expiresAt,
  ];
}

function isExactRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): value is Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const actualKeys = Reflect.ownKeys(value);
  return (
    actualKeys.length === keys.length &&
    actualKeys.every(
      (key) =>
        typeof key === 'string' &&
        keys.includes(key) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  );
}
