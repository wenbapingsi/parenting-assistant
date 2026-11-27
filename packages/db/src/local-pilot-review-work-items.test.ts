import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type { PrincipalTransactionScope, Queryable } from './index.js';
import {
  LocalPilotPrincipalTransactionPort,
  LocalPilotReviewWorkItemNotFoundError,
  LocalPilotReviewWorkItemPersistenceError,
  LocalPilotReviewWorkItemValidationError,
  PgLocalPilotReviewWorkItemRepository,
} from './index.js';

const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000201',
  memberId: '00000000-0000-7000-8000-000000000202',
});
const ITEM_ID = '00000000-0000-7000-8000-000000000211';
const SECOND_ITEM_ID = '00000000-0000-7000-8000-000000000212';
const REPORT_ID = '00000000-0000-7000-8000-000000000221';
const KNOWLEDGE_VERSION_ID = '00000000-0000-4000-8000-000000000222';

describe('local-pilot review work-item repository', () => {
  it('lets an active caregiver claim a bounded household snapshot before enumeration', async () => {
    const repository = reviewHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        expect(text).toContain('member.role, member.system_admin');
        return rows([{ role: 'caregiver', system_admin: false }]);
      }
      if (text.includes('INSERT INTO local_pilot_review_reconcile_leases')) {
        expect(values).toEqual([PRINCIPAL.householdId]);
        expect(text).toContain('generation = local_pilot_review_reconcile_leases.generation + 1');
        expect(text).toContain('generation < 2147483647');
        return rows([{ generation: 8 }]);
      }
      return failUnexpectedQuery(text);
    });
    await expect(repository.claimSnapshot({ principal: PRINCIPAL })).resolves.toEqual({
      leaseId: 8,
    });
  });

  it('returns applied false when the snapshot lease is superseded', async () => {
    const repository = reviewHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('WITH current_lease AS MATERIALIZED')) {
        return rows([{ applied: false, changed_count: 0, closed_count: 0 }]);
      }
      if (text.includes('count(*)::integer AS open_count')) return rows([{ open_count: 3 }]);
      return failUnexpectedQuery(text);
    });
    await expect(
      repository.reconcile({
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [],
        completeSubjectKinds: ['health_exam'],
      }),
    ).resolves.toEqual({ applied: false, changedCount: 0, closedCount: 0, openCount: 3 });
  });

  it('rejects malformed, duplicate, incomplete-kind, and expanded reconcile inputs', async () => {
    const repository = reviewHarness(async (text) => failUnexpectedQuery(text));
    const validCandidate = {
      subjectKind: 'asq3_report' as const,
      subjectId: REPORT_ID,
      subjectVersion: 1,
      action: 'review_asq3_report' as const,
      requiredRole: 'family_steward' as const,
    };

    const invalidInputs: unknown[] = [
      ...[undefined, 0, -1, 1.5, 2_147_483_648, '1'].map((leaseId) => ({
        principal: PRINCIPAL,
        leaseId,
        candidates: [validCandidate],
        completeSubjectKinds: ['asq3_report'],
      })),
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [validCandidate, validCandidate],
        completeSubjectKinds: ['asq3_report'],
      },
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [validCandidate],
        completeSubjectKinds: ['health_exam'],
      },
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [{ ...validCandidate, subjectId: 'not-a-uuid' }],
        completeSubjectKinds: ['asq3_report'],
      },
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [{ ...validCandidate, action: 'delete_everything' }],
        completeSubjectKinds: ['asq3_report'],
      },
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [{ ...validCandidate, requiredRole: 'system_admin' }],
        completeSubjectKinds: ['asq3_report'],
      },
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [{ ...validCandidate, subjectKind: 'health_exam' }],
        completeSubjectKinds: ['health_exam'],
      },
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [validCandidate],
        completeSubjectKinds: [],
      },
      {
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [validCandidate],
        completeSubjectKinds: ['asq3_report'],
        body: 'must never be accepted',
      },
    ];
    for (const input of invalidInputs) {
      await expect(repository.reconcile(input as never)).rejects.toEqual(
        new LocalPilotReviewWorkItemValidationError(),
      );
    }
  });

  it('reconciles a canonical candidate set and closes only complete disappeared kinds', async () => {
    let reconcileSql = '';
    let reconcileValues: readonly unknown[] | undefined;
    const repository = reviewHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('WITH current_lease AS MATERIALIZED')) {
        reconcileSql = text;
        reconcileValues = values;
        return rows([{ applied: true, changed_count: 2, closed_count: 1 }]);
      }
      if (text.includes('count(*)::integer AS open_count')) {
        return rows([{ open_count: 2 }]);
      }
      return failUnexpectedQuery(text);
    });

    await expect(
      repository.reconcile({
        principal: PRINCIPAL,
        leaseId: 7,
        candidates: [
          {
            subjectKind: 'knowledge_source',
            subjectId: KNOWLEDGE_VERSION_ID,
            subjectVersion: 3,
            action: 'retry_knowledge_cleanup',
            requiredRole: 'system_admin',
          },
          {
            subjectKind: 'asq3_report',
            subjectId: REPORT_ID,
            subjectVersion: 2,
            action: 'review_asq3_report',
            requiredRole: 'family_steward',
          },
        ],
        completeSubjectKinds: ['knowledge_source', 'asq3_report'],
      }),
    ).resolves.toEqual({ applied: true, changedCount: 2, closedCount: 1, openCount: 2 });

    expect(reconcileSql).toContain(
      'ON CONFLICT (household_id, subject_kind, subject_id, subject_version, action)',
    );
    expect(reconcileSql).toContain('item.subject_kind = ANY($3::text[])');
    expect(reconcileSql).toContain('NOT EXISTS');
    expect(reconcileSql).not.toMatch(/body|ocr|ciphertext|file|location|workspace/iu);
    expect(reconcileValues?.[0]).toBe(PRINCIPAL.householdId);
    expect(reconcileValues?.[2]).toEqual(['asq3_report', 'knowledge_source']);
    expect(reconcileValues?.[3]).toBe(7);
    expect(reconcileSql).toContain('FOR UPDATE OF lease');
    expect(reconcileSql).toContain('CROSS JOIN current_lease');
    expect(reconcileSql).toContain('AND EXISTS (SELECT 1 FROM current_lease)');
    const payload = JSON.parse(String(reconcileValues?.[1])) as Array<Record<string, unknown>>;
    expect(payload.map(({ subject_kind }) => subject_kind)).toEqual([
      'asq3_report',
      'knowledge_source',
    ]);
    expect(payload.every(({ item_id }) => typeof item_id === 'string')).toBe(true);
    expect(payload.some((candidate) => Object.hasOwn(candidate, 'body'))).toBe(false);
  });

  it('keeps an unchanged identity as a no-op and accepts a fully enumerated empty kind', async () => {
    let payload: unknown;
    const repository = reviewHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('WITH current_lease AS MATERIALIZED')) {
        payload = JSON.parse(String(values?.[1]));
        return rows([{ applied: true, changed_count: 0, closed_count: 0 }]);
      }
      if (text.includes('count(*)::integer AS open_count')) {
        return rows([{ open_count: 4 }]);
      }
      return failUnexpectedQuery(text);
    });

    await expect(
      repository.reconcile({
        principal: PRINCIPAL,
        leaseId: 1,
        candidates: [],
        completeSubjectKinds: ['health_exam'],
      }),
    ).resolves.toEqual({ applied: true, changedCount: 0, closedCount: 0, openCount: 4 });
    expect(payload).toEqual([]);
  });

  it('lists a stable page with member-local read state and an opaque cursor', async () => {
    const newest = workItemRow({ item_id: ITEM_ID });
    const older = workItemRow({
      item_id: SECOND_ITEM_ID,
      subject_kind: 'knowledge_source',
      subject_id: KNOWLEDGE_VERSION_ID,
      subject_version: 3,
      action: 'repair_knowledge_index',
      required_role: 'system_admin',
      updated_at: new Date('2026-10-18T03:00:00.000Z'),
      cursor_updated_at: '2026-10-18T03:00:00.000000Z',
      read_at: new Date('2026-10-18T03:00:00.000Z'),
      is_read: true,
    });
    let listValues: readonly unknown[] | undefined;
    const repository = reviewHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_review_work_items AS item')) {
        listValues = values;
        expect(text).toContain('marker.member_id = $2');
        expect(text).toContain('ORDER BY item.updated_at DESC, item.item_id DESC');
        return rows([newest, older]);
      }
      return failUnexpectedQuery(text);
    });

    const page = await repository.list({
      principal: PRINCIPAL,
      status: 'open',
      unreadOnly: true,
      limit: 1,
    });
    expect(page.items).toEqual([
      {
        itemId: ITEM_ID,
        subjectKind: 'asq3_report',
        subjectId: REPORT_ID,
        subjectVersion: 2,
        action: 'review_asq3_report',
        requiredRole: 'family_steward',
        status: 'open',
        isRead: false,
        createdAt: '2026-10-18T02:00:00.000Z',
        updatedAt: '2026-10-18T04:00:00.000Z',
      },
    ]);
    expect(decodeCursor(page.nextCursor)).toEqual([1, '2026-10-18T04:00:00.000000Z', ITEM_ID]);
    expect(listValues).toEqual([
      PRINCIPAL.householdId,
      PRINCIPAL.memberId,
      'open',
      true,
      null,
      null,
      2,
    ]);
  });

  it('preserves PostgreSQL microseconds so a same-statement page cannot skip remaining items', async () => {
    const exactBatchInstant = '2026-10-18T04:00:00.123456Z';
    const first = workItemRow({
      item_id: SECOND_ITEM_ID,
      updated_at: new Date('2026-10-18T04:00:00.123Z'),
      cursor_updated_at: exactBatchInstant,
    });
    const remaining = workItemRow({
      item_id: ITEM_ID,
      updated_at: new Date('2026-10-18T04:00:00.123Z'),
      cursor_updated_at: exactBatchInstant,
    });
    const listValues: (readonly unknown[])[] = [];
    const repository = reviewHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_review_work_items AS item')) {
        listValues.push(values ?? []);
        expect(text).toContain(
          "to_char(\n                      item.updated_at AT TIME ZONE 'UTC'",
        );
        expect(text).toContain('(item.updated_at, item.item_id) <');
        return listValues.length === 1 ? rows([first, remaining]) : rows([remaining]);
      }
      return failUnexpectedQuery(text);
    });

    const firstPage = await repository.list({ principal: PRINCIPAL, limit: 1 });
    expect(firstPage.items.map(({ itemId }) => itemId)).toEqual([SECOND_ITEM_ID]);
    expect(decodeCursor(firstPage.nextCursor)).toEqual([1, exactBatchInstant, SECOND_ITEM_ID]);
    if (firstPage.nextCursor === undefined) throw new Error('expected first-page cursor');

    const secondPage = await repository.list({
      principal: PRINCIPAL,
      limit: 1,
      cursor: firstPage.nextCursor,
    });
    expect(secondPage.items.map(({ itemId }) => itemId)).toEqual([ITEM_ID]);
    expect(listValues[1]?.[4]).toBe(exactBatchInstant);
    expect(listValues[1]?.[5]).toBe(SECOND_ITEM_ID);
  });

  it('rejects malformed cursors and row-state contradictions behind stable errors', async () => {
    const repository = reviewHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_review_work_items AS item')) {
        return rows([workItemRow({ read_at: null, is_read: true })]);
      }
      return failUnexpectedQuery(text);
    });

    await expect(repository.list({ principal: PRINCIPAL, cursor: 'not_json!' })).rejects.toEqual(
      new LocalPilotReviewWorkItemValidationError(),
    );
    for (const cursor of [
      encodeTestCursor([1, '2026-99-99T04:00:00.000000Z', ITEM_ID]),
      `${encodeTestCursor([1, '2026-10-18T04:00:00.000000Z', ITEM_ID])}=`,
    ]) {
      await expect(repository.list({ principal: PRINCIPAL, cursor })).rejects.toEqual(
        new LocalPilotReviewWorkItemValidationError(),
      );
    }
    await expect(repository.list({ principal: PRINCIPAL })).rejects.toEqual(
      new LocalPilotReviewWorkItemPersistenceError(),
    );
  });

  it('retains the database unread comparison when pg truncates both instants to one millisecond', async () => {
    const repository = reviewHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_review_work_items AS item')) {
        return rows([
          workItemRow({
            updated_at: new Date('2026-10-18T04:00:00.123Z'),
            cursor_updated_at: '2026-10-18T04:00:00.123456Z',
            read_at: new Date('2026-10-18T04:00:00.123Z'),
            is_read: false,
          }),
        ]);
      }
      return failUnexpectedQuery(text);
    });
    const page = await repository.list({ principal: PRINCIPAL });
    expect(page.items[0]?.isRead).toBe(false);
  });

  it('rejects persisted rows whose subject, action, and role routing do not match', async () => {
    for (const corrupt of [
      { subject_kind: 'health_exam' },
      { required_role: 'system_admin' },
      {
        subject_kind: 'knowledge_source',
        subject_id: KNOWLEDGE_VERSION_ID,
        action: 'review_asq3_report',
        required_role: 'family_steward',
      },
    ]) {
      const repository = reviewHarness(async (text) => {
        if (text.includes('FROM local_pilot_households')) {
          return rows([{ id: PRINCIPAL.householdId }]);
        }
        if (text.includes('FROM local_pilot_members'))
          return rows([{ role: 'primary_guardian', system_admin: false }]);
        if (text.includes('FROM local_pilot_review_work_items AS item')) {
          return rows([workItemRow(corrupt)]);
        }
        return failUnexpectedQuery(text);
      });

      await expect(repository.list({ principal: PRINCIPAL })).rejects.toEqual(
        new LocalPilotReviewWorkItemPersistenceError(),
      );
    }
  });

  it('upserts one member-local read marker and distinguishes a missing work item', async () => {
    let markValues: readonly unknown[] | undefined;
    const found = reviewHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'caregiver', system_admin: false }]);
      if (text.includes('INSERT INTO local_pilot_review_work_item_reads')) {
        markValues = values;
        expect(text).toContain('ON CONFLICT (household_id, item_id, member_id)');
        expect(text).toContain("item.status = 'open'");
        return mutation('INSERT', 1, [{ item_id: ITEM_ID }]);
      }
      return failUnexpectedQuery(text);
    });
    await expect(
      found.markRead({ principal: PRINCIPAL, itemId: ITEM_ID }),
    ).resolves.toBeUndefined();
    expect(markValues).toEqual([PRINCIPAL.householdId, ITEM_ID, PRINCIPAL.memberId]);

    const missing = reviewHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('INSERT INTO local_pilot_review_work_item_reads')) {
        return mutation('INSERT', 0, []);
      }
      return failUnexpectedQuery(text);
    });
    await expect(missing.markRead({ principal: PRINCIPAL, itemId: ITEM_ID })).rejects.toEqual(
      new LocalPilotReviewWorkItemNotFoundError(),
    );
  });
});

type QueryHandler = (
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResult<QueryResultRow>>;

function reviewHarness(handler: QueryHandler): PgLocalPilotReviewWorkItemRepository {
  const database: Queryable = {
    query: async <R extends QueryResultRow = QueryResultRow>(
      text: string,
      values?: readonly unknown[],
    ): Promise<QueryResult<R>> => (await handler(text, values)) as QueryResult<R>,
  };
  const transactionPort = Object.create(
    LocalPilotPrincipalTransactionPort.prototype,
  ) as LocalPilotPrincipalTransactionPort;
  Object.defineProperty(transactionPort, 'withPrincipalTransaction', {
    value: async <T>(
      _principal: PrincipalTransactionScope,
      operation: (queryable: Queryable) => Promise<T>,
    ): Promise<T> => await operation(database),
  });
  return new PgLocalPilotReviewWorkItemRepository({ transactionPort });
}

function workItemRow(extra: Readonly<Record<string, unknown>> = {}): QueryResultRow {
  return {
    household_id: PRINCIPAL.householdId,
    item_id: ITEM_ID,
    subject_kind: 'asq3_report',
    subject_id: REPORT_ID,
    subject_version: 2,
    action: 'review_asq3_report',
    required_role: 'family_steward',
    status: 'open',
    created_at: new Date('2026-10-18T02:00:00.000Z'),
    updated_at: new Date('2026-10-18T04:00:00.000Z'),
    cursor_updated_at: '2026-10-18T04:00:00.000000Z',
    closed_at: null,
    read_at: null,
    is_read: false,
    ...extra,
  };
}

function rows<R extends QueryResultRow>(value: R[]): QueryResult<R> {
  return { command: 'SELECT', rowCount: value.length, oid: 0, fields: [], rows: value };
}

function mutation<R extends QueryResultRow>(
  command: string,
  rowCount: number,
  value: R[],
): QueryResult<R> {
  return { command, rowCount, oid: 0, fields: [], rows: value };
}

function decodeCursor(value: string | undefined): unknown {
  if (value === undefined) throw new Error('expected review cursor');
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
}

function encodeTestCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function failUnexpectedQuery(text: string): never {
  throw new Error(`unexpected query: ${text}`);
}
