import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type {
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionOptions,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import {
  LocalPilotDeletionAuthorityError,
  LocalPilotDeletionConflictError,
  LocalPilotDeletionPersistenceError,
  LocalPilotDeletionValidationError,
  LocalPilotPrincipalTransactionPort,
  PgLocalPilotHouseholdDeletionRepository,
} from './index.js';

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000011',
});
const REQUEST_ID = '00000000-0000-7000-8000-000000000101';
const STOPPED_AT = '2026-08-31T09:10:11.123Z';

describe('PgLocalPilotHouseholdDeletionRepository', () => {
  it('calls only the narrow routine and returns a frozen canonical receipt', async () => {
    const harness = repositoryHarness();
    const receipt = await harness.repository.requestHouseholdDeletion(input());

    expect(receipt).toEqual({
      requestId: REQUEST_ID,
      householdId: PRINCIPAL.householdId,
      requestedByMemberId: PRINCIPAL.memberId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt: STOPPED_AT,
      replayed: false,
    });
    expect(Object.isFrozen(receipt)).toBe(true);
    expect(harness.transactions.scopes).toEqual([PRINCIPAL]);
    expect(harness.database.commands).toHaveLength(2);
    expect(harness.database.commands[1]).toMatchObject({ values: [REQUEST_ID] });
    expect(harness.database.commands[1]?.text).toContain(
      'FROM pa_local_pilot_request_household_deletion($1)',
    );
    expect(harness.database.commands[1]?.text).not.toMatch(
      /UPDATE|DELETE|reason|body|metadata|provider|channel/iu,
    );
  });

  it('preserves the stored receipt and replay marker', async () => {
    const harness = repositoryHarness({ replayed: true, stopped_at: new Date(STOPPED_AT) });
    await expect(harness.repository.requestHouseholdDeletion(input())).resolves.toEqual({
      requestId: REQUEST_ID,
      householdId: PRINCIPAL.householdId,
      requestedByMemberId: PRINCIPAL.memberId,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt: STOPPED_AT,
      replayed: true,
    });
  });

  it('maps zero rows to authority, exact SQL conflict to conflict, and other failures to persistence', async () => {
    const unavailable = repositoryHarness(undefined, 'empty');
    await expect(unavailable.repository.requestHouseholdDeletion(input())).rejects.toEqual(
      new LocalPilotDeletionAuthorityError(),
    );

    const conflict = repositoryHarness(undefined, new FakePostgresConflict());
    await expect(conflict.repository.requestHouseholdDeletion(input())).rejects.toEqual(
      new LocalPilotDeletionConflictError(),
    );

    const failure = repositoryHarness(undefined, new Error('secret database detail'));
    const error = await failure.repository
      .requestHouseholdDeletion(input())
      .catch((caught: unknown) => caught);
    expect(error).toEqual(new LocalPilotDeletionPersistenceError());
    expect(JSON.stringify(error)).not.toContain('secret database detail');
    expect(failure.transactions.scopes).toEqual([PRINCIPAL]);
    expect(
      failure.database.commands.filter(({ text }) =>
        text.includes('pa_local_pilot_request_household_deletion'),
      ),
    ).toHaveLength(1);
  });

  it('rejects malformed input and extra fields before opening a transaction', async () => {
    const harness = repositoryHarness();
    const invalid: unknown[] = [
      { ...input(), requestId: 'not-a-uuid' },
      { ...input(), reason: 'private free form' },
      { ...input(), principal: { ...PRINCIPAL, relationship: 'husband' } },
      { requestId: REQUEST_ID },
      null,
    ];
    for (const candidate of invalid) {
      await expect(
        harness.repository.requestHouseholdDeletion(
          candidate as Parameters<
            PgLocalPilotHouseholdDeletionRepository['requestHouseholdDeletion']
          >[0],
        ),
      ).rejects.toEqual(new LocalPilotDeletionValidationError());
    }
    expect(harness.transactions.scopes).toHaveLength(0);
  });

  it('rejects malformed routine output and rolls back on cancellation', async () => {
    const malformed = repositoryHarness({ stop_use_epoch: '2' });
    await expect(malformed.repository.requestHouseholdDeletion(input())).rejects.toEqual(
      new LocalPilotDeletionPersistenceError(),
    );

    const controller = new AbortController();
    controller.abort(new Error('caller cancelled deletion'));
    const aborted = repositoryHarness();
    await expect(
      aborted.repository.requestHouseholdDeletion(input(), controller.signal),
    ).rejects.toThrow('caller cancelled deletion');
    expect(aborted.transactions.scopes).toHaveLength(0);
  });
});

function input() {
  return Object.freeze({ principal: PRINCIPAL, requestId: REQUEST_ID });
}

type DeletionRow = Readonly<{
  request_id: unknown;
  household_id: unknown;
  requested_by_member_id: unknown;
  request_status: unknown;
  stop_use_epoch: unknown;
  stopped_at: unknown;
  replayed: unknown;
}>;

function repositoryHarness(
  overrides: Partial<DeletionRow> | undefined = {},
  outcome: 'empty' | Error | undefined = undefined,
) {
  const database = new FakeDatabase(overrides, outcome);
  const transactions = new FakeIsolatedTransactions(database);
  const port = new LocalPilotPrincipalTransactionPort(transactions, COORDINATES);
  return {
    database,
    transactions,
    repository: new PgLocalPilotHouseholdDeletionRepository(port),
  };
}

class FakeIsolatedTransactions implements IsolatedPrincipalTransactionPort {
  readonly connectionDisposition = 'destroy' as const;
  readonly scopes: PrincipalTransactionScope[] = [];

  constructor(private readonly database: FakeDatabase) {}

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
    options: PrincipalTransactionOptions = {},
  ): Promise<T> {
    options.signal?.throwIfAborted();
    this.scopes.push(scope);
    return await operation(this.database);
  }
}

class FakeDatabase implements Queryable {
  readonly commands: Array<Readonly<{ text: string; values?: readonly unknown[] }>> = [];

  constructor(
    private readonly overrides: Partial<DeletionRow> | undefined,
    private readonly outcome: 'empty' | Error | undefined,
  ) {}

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.commands.push({ text, ...(values === undefined ? {} : { values }) });
    if (text.includes('AS contract_ok')) {
      return result([{ contract_ok: true }] as unknown as R[]);
    }
    if (!text.includes('pa_local_pilot_request_household_deletion')) throw new Error('bad SQL');
    if (this.outcome === 'empty') return result<R>([]);
    if (this.outcome !== undefined) throw this.outcome;
    const row: DeletionRow = {
      request_id: REQUEST_ID,
      household_id: PRINCIPAL.householdId,
      requested_by_member_id: PRINCIPAL.memberId,
      request_status: 'stop_use_committed',
      stop_use_epoch: '1',
      stopped_at: STOPPED_AT,
      replayed: false,
      ...this.overrides,
    };
    return result([row as unknown as R]);
  }
}

class FakePostgresConflict extends Error {
  readonly code = '23505';
}

function result<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
  return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
}
