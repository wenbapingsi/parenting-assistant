import { OpaqueIdSchema, type OpaqueId } from '@parenting-assistant/contracts';
import { HouseholdGovernanceRepositoryConflictError } from '@parenting-assistant/domain';
import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  HouseholdDeletionPersistenceError,
  HouseholdDeletionRequestValidationError,
  HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE,
  requestHouseholdDeletionInTransaction,
  type Queryable,
} from './index.js';

const REQUEST_ID = opaqueId('00000000-0000-7000-8000-000000000001');
const HOUSEHOLD_ID = opaqueId('00000000-0000-7000-8000-000000000002');
const ACTOR_ID = opaqueId('00000000-0000-7000-8000-000000000003');
const OTHER_HOUSEHOLD_ID = opaqueId('00000000-0000-7000-8000-000000000004');
const STOPPED_AT = '2026-08-25 12:34:56.123456+00';
const INPUT = Object.freeze({
  requestId: REQUEST_ID,
  householdId: HOUSEHOLD_ID,
  requestedByMemberId: ACTOR_ID,
});

describe('household deletion stop-use persistence', () => {
  it('linearizes active authority, revokes access, and inserts only fixed evidence', async () => {
    const db = new ScriptedQueryable([
      emptyStep('WHERE request.request_id = $1'),
      rowStep('FROM household_memberships AS membership', { user_id: ACTOR_ID }),
      emptyStep('WHERE request.household_id = $1'),
      rowsStep('ORDER BY membership.user_id', [{ user_id: ACTOR_ID }, { user_id: 'member-2' }]),
      rowsStep('FROM channel_identities AS identity', [
        { channel: 'mock_z', address_fingerprint: 'z'.repeat(64) },
        { channel: 'mock_a', address_fingerprint: 'a'.repeat(64) },
      ]),
      rowStep('pg_advisory_xact_lock', {}),
      rowStep('pg_advisory_xact_lock', {}),
      rowStep('AS outbound_sending', inFlightRow()),
      rowStep('UPDATE households AS household', {
        stop_use_epoch: '1',
        stopped_at: STOPPED_AT,
      }),
      countStep('INSERT INTO household_deletion_requests', 1),
      countStep('UPDATE household_memberships', 2),
      countStep('UPDATE household_invitations', 1),
      countStep('INSERT INTO audit_events', 1),
    ]);

    await expect(requestHouseholdDeletionInTransaction(db, INPUT)).resolves.toEqual({
      ...INPUT,
      status: 'stop_use_committed',
      stopUseEpoch: 1,
      stoppedAt: new Date(STOPPED_AT),
      replayed: false,
    });
    db.assertConsumed();

    const authority = db.one('AND membership.user_id = $2');
    expect(authority.text).toContain('JOIN households AS household');
    expect(authority.text).toContain("membership.status = 'active'");
    expect(authority.text).toContain("household.status = 'active'");
    expect(authority.text).toContain('household.stop_use_epoch = 0');
    expect(authority.text).toContain('FOR UPDATE OF membership, household');

    const transition = db.one('UPDATE households AS household');
    expect(transition.text).toContain('statement_timestamp()');
    expect(transition.text).toContain("status = 'deleting'");
    expect(transition.values).toEqual([HOUSEHOLD_ID]);

    const membershipFence = db.one('ORDER BY membership.user_id');
    expect(membershipFence.text).toContain('FOR UPDATE OF membership');
    expect(membershipFence.values).toEqual([HOUSEHOLD_ID]);
    const addressInventory = db.one('FROM channel_identities AS identity');
    expect(addressInventory.text).toContain(
      'ORDER BY identity.channel, identity.address_fingerprint',
    );
    const addressLocks = db.calls.filter(({ text }) => text.includes('pg_advisory_xact_lock'));
    expect(addressLocks.map(({ values }) => values)).toEqual([
      [`channel-identity-address:mock_a:${'a'.repeat(64)}`],
      [`channel-identity-address:mock_z:${'z'.repeat(64)}`],
    ]);
    const membershipUpdateIndex = db.calls.findIndex(({ text }) =>
      text.includes('UPDATE household_memberships'),
    );
    const transitionIndex = db.calls.findIndex(({ text }) =>
      text.includes('UPDATE households AS household'),
    );
    const lastAddressLockIndex = db.calls.findLastIndex(({ text }) =>
      text.includes('pg_advisory_xact_lock'),
    );
    const inFlightCheckIndex = db.calls.findIndex(({ text }) =>
      text.includes('AS outbound_sending'),
    );
    expect(lastAddressLockIndex).toBeLessThan(inFlightCheckIndex);
    expect(inFlightCheckIndex).toBeLessThan(transitionIndex);
    expect(transitionIndex).toBeLessThan(membershipUpdateIndex);

    const inFlightCheck = db.one('AS outbound_sending');
    expect(inFlightCheck.text).toContain("outbound.status = 'sending'");
    expect(inFlightCheck.text).toContain("generation.status = 'calling'");
    expect(inFlightCheck.text).toContain("onboarding.status = 'sending'");
    expect(inFlightCheck.text).toContain("event.status = 'publishing'");
    expect(inFlightCheck.text).toContain("repair.status = 'prepared'");
    expect(inFlightCheck.text).toContain(
      'identity.address_fingerprint = onboarding.address_fingerprint',
    );

    const requestInsert = db.one('INSERT INTO household_deletion_requests');
    expect(requestInsert.values).toEqual([REQUEST_ID, HOUSEHOLD_ID, ACTOR_ID, 1, STOPPED_AT]);
    const serializedParameters = JSON.stringify(db.calls.map(({ values }) => values));
    expect(serializedParameters).not.toContain('reason');
    expect(serializedParameters).not.toContain('body');

    const audit = db.one('INSERT INTO audit_events');
    expect(audit.text).toContain("'household_deletion_requested'");
    expect(audit.text).toContain("'household_deletion_request'");
    expect(audit.text).toContain("'stop_use_committed'");
    expect(audit.text).toContain("'{}'::jsonb");
    expect(audit.values).toEqual([REQUEST_ID, HOUSEHOLD_ID, ACTOR_ID, STOPPED_AT]);
  });

  it.each([
    'outbound_sending',
    'generation_calling',
    'onboarding_sending',
    'outbox_publishing',
    'outbox_repair_prepared',
  ] as const)('fails closed while %s external work is in flight', async (field) => {
    const db = new ScriptedQueryable(deletionAttemptSteps(inFlightRow({ [field]: true })));

    await expect(requestHouseholdDeletionInTransaction(db, INPUT)).rejects.toEqual(
      new HouseholdGovernanceRepositoryConflictError(HOUSEHOLD_DELETION_IN_FLIGHT_CONFLICT_MESSAGE),
    );
    db.assertConsumed();
    expect(db.calls.some(({ text }) => text.includes('INSERT INTO audit_events'))).toBe(false);
    expect(db.calls.some(({ text }) => text.includes('UPDATE households AS household'))).toBe(
      false,
    );
    expect(
      db.calls.some(({ text }) => text.includes('INSERT INTO household_deletion_requests')),
    ).toBe(false);
    expect(db.calls.some(({ text }) => text.includes('UPDATE household_memberships'))).toBe(false);
  });

  it('replays exact immutable evidence without requiring already-revoked authority', async () => {
    const db = new ScriptedQueryable([rowStep('WHERE request.request_id = $1', evidenceRow())]);

    await expect(requestHouseholdDeletionInTransaction(db, INPUT)).resolves.toMatchObject({
      ...INPUT,
      stopUseEpoch: 1,
      replayed: true,
    });
    db.assertConsumed();
    expect(db.calls).toHaveLength(1);
  });

  it('rejects request-ID or household re-use with different coordinates', async () => {
    const db = new ScriptedQueryable([
      rowStep('WHERE request.request_id = $1', evidenceRow({ household_id: OTHER_HOUSEHOLD_ID })),
    ]);

    await expect(requestHouseholdDeletionInTransaction(db, INPUT)).rejects.toEqual(
      new HouseholdGovernanceRepositoryConflictError(
        'Household deletion request coordinates conflict',
      ),
    );
    db.assertConsumed();
  });

  it('fails closed if a replay is missing its exact fixed audit receipt', async () => {
    const db = new ScriptedQueryable([
      rowStep('WHERE request.request_id = $1', evidenceRow({ audit_id: null })),
    ]);

    await expect(requestHouseholdDeletionInTransaction(db, INPUT)).rejects.toEqual(
      new HouseholdDeletionPersistenceError(),
    );
    db.assertConsumed();
  });

  it('detects a racing committed request after active authority disappears', async () => {
    const db = new ScriptedQueryable([
      emptyStep('WHERE request.request_id = $1'),
      emptyStep('FROM household_memberships AS membership'),
      rowStep('WHERE request.household_id = $1', evidenceRow()),
    ]);

    await expect(requestHouseholdDeletionInTransaction(db, INPUT)).resolves.toMatchObject({
      replayed: true,
      status: 'stop_use_committed',
    });
    db.assertConsumed();
  });

  it('validates an exact three-ID DTO before issuing SQL', async () => {
    const db = new ScriptedQueryable([]);
    const invalid = { ...INPUT, reason: 'free form must never enter persistence' };

    await expect(
      requestHouseholdDeletionInTransaction(db, invalid as typeof INPUT),
    ).rejects.toEqual(new HouseholdDeletionRequestValidationError());
    expect(db.calls).toEqual([]);
  });

  it('sanitizes unexpected database failures', async () => {
    const db = new ScriptedQueryable([
      {
        contains: 'WHERE request.request_id = $1',
        error: new Error('password and sensitive SQL detail'),
      },
    ]);

    const error = await requestHouseholdDeletionInTransaction(db, INPUT).catch(
      (caught: unknown) => caught,
    );
    expect(error).toEqual(new HouseholdDeletionPersistenceError());
    expect(String(error)).not.toContain('password');
    db.assertConsumed();
  });
});

type Step = Readonly<{
  contains: string;
  rows?: readonly QueryResultRow[];
  rowCount?: number;
  error?: Error;
}>;

class ScriptedQueryable implements Queryable {
  readonly calls: Array<{ text: string; values: readonly unknown[] }> = [];
  readonly #steps: Step[];

  constructor(steps: readonly Step[]) {
    this.#steps = [...steps];
  }

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ text, values });
    const step = this.#steps.shift();
    if (step === undefined) throw new Error(`Unexpected SQL: ${text}`);
    expect(text).toContain(step.contains);
    if (step.error !== undefined) throw step.error;
    const rows = [...(step.rows ?? [])] as Row[];
    return {
      command: '',
      rowCount: step.rowCount ?? rows.length,
      oid: 0,
      fields: [],
      rows,
    };
  }

  one(fragment: string): { text: string; values: readonly unknown[] } {
    const matches = this.calls.filter(({ text }) => text.includes(fragment));
    if (matches.length !== 1 || matches[0] === undefined) {
      throw new Error(`Expected one SQL call containing ${fragment}`);
    }
    return matches[0];
  }

  assertConsumed(): void {
    expect(this.#steps).toEqual([]);
  }
}

function evidenceRow(overrides: Readonly<Record<string, unknown>> = {}): QueryResultRow {
  return {
    request_id: REQUEST_ID,
    household_id: HOUSEHOLD_ID,
    requested_by_member_id: ACTOR_ID,
    request_status: 'stop_use_committed',
    request_epoch: '1',
    stopped_at: STOPPED_AT,
    household_status: 'deleting',
    household_epoch: '1',
    audit_id: REQUEST_ID,
    audit_actor_user_id: ACTOR_ID,
    audit_action: 'household_deletion_requested',
    audit_object_type: 'household_deletion_request',
    audit_object_id: REQUEST_ID,
    audit_result: 'stop_use_committed',
    audit_safe_metadata: {},
    audit_correlation_id: REQUEST_ID,
    audit_created_at: STOPPED_AT,
    ...overrides,
  };
}

function emptyStep(contains: string): Step {
  return { contains, rows: [], rowCount: 0 };
}

function rowStep(contains: string, row: QueryResultRow): Step {
  return { contains, rows: [row], rowCount: 1 };
}

function countStep(contains: string, rowCount: number): Step {
  return { contains, rows: [], rowCount };
}

function rowsStep(contains: string, rows: readonly QueryResultRow[]): Step {
  return { contains, rows, rowCount: rows.length };
}

function inFlightRow(overrides: Readonly<Record<string, boolean>> = {}): QueryResultRow {
  return {
    outbound_sending: false,
    generation_calling: false,
    onboarding_sending: false,
    outbox_publishing: false,
    outbox_repair_prepared: false,
    ...overrides,
  };
}

function deletionAttemptSteps(inFlight: QueryResultRow): readonly Step[] {
  return [
    emptyStep('WHERE request.request_id = $1'),
    rowStep('JOIN households AS household', { user_id: ACTOR_ID }),
    emptyStep('WHERE request.household_id = $1'),
    rowStep('ORDER BY membership.user_id', { user_id: ACTOR_ID }),
    rowsStep('FROM channel_identities AS identity', []),
    rowStep('AS outbound_sending', inFlight),
  ];
}

function opaqueId(value: string): OpaqueId {
  return OpaqueIdSchema.parse(value);
}
