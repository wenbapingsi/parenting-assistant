import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type { PrincipalTransactionScope, Queryable } from './index.js';
import {
  LocalPilotChildGrowthJournalAuthorityError,
  LocalPilotChildGrowthJournalCapacityError,
  LocalPilotChildGrowthJournalPersistenceError,
  LocalPilotChildGrowthJournalProfileRequiredError,
  LocalPilotChildGrowthJournalValidationError,
  LocalPilotChildGrowthJournalVersionConflictError,
  LocalPilotPrincipalTransactionPort,
  NodeAes256GcmKeyringFieldProtector,
  PgLocalPilotChildGrowthJournalRepository,
  type LocalPilotChildGrowthJournalData,
} from './index.js';

const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000201',
  memberId: '00000000-0000-7000-8000-000000000202',
});
const JOURNAL_ID = '00000000-0000-7000-8000-000000000211';
const SECOND_JOURNAL_ID = '00000000-0000-7000-8000-000000000212';
const IDEMPOTENCY_KEY = 'growth-journal-idempotency-001';
const NOW = new Date('2026-10-01T03:00:00.000Z');
const JOURNAL: LocalPilotChildGrowthJournalData = Object.freeze({
  observedAt: '2026-09-20',
  interests: Object.freeze(['积木', '绘本']),
  routineNotes: '午睡约一个半小时。',
});

describe('local-pilot child growth journal repository', () => {
  it('rejects malformed inputs before database access', async () => {
    const harness = journalHarness(async (text) => failUnexpectedQuery(text));

    await expect(
      harness.repository.create({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        journal: { ...JOURNAL, interests: ['重复', '重复'] },
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());
    await expect(
      harness.repository.create({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        journal: { ...JOURNAL, routineNotes: '不允许\u0000控制符' },
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());
    await expect(
      harness.repository.list({
        principal: PRINCIPAL,
        from: '2026-09-21',
        to: '2026-09-20',
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());
    await expect(
      harness.repository.deleteJournal({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        expectedVersion: 1,
        confirmPermanentDeletion: false as true,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());
    await expect(
      harness.repository.readAssistantContext({
        principal: PRINCIPAL,
        filter: 'all',
        limit: 6,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());
    await expect(
      harness.repository.readAssistantContext({
        principal: PRINCIPAL,
        filter: 'unsupported' as 'all',
        limit: 1,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());
    await expect(
      harness.repository.getActiveExact({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        version: 0,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());
  });

  it('lists encrypted entries with inclusive filters and a stable event cursor', async () => {
    const protector = protectorForTest();
    const newest = await protectedJournalRow(protector, JOURNAL_ID, JOURNAL, {
      created_at: new Date('2026-10-01T03:00:02.000Z'),
      updated_at: new Date('2026-10-01T03:00:02.000Z'),
    });
    const olderJournal = Object.freeze({
      observedAt: '2026-09-19',
      interests: Object.freeze(['音乐']),
      routineNotes: '',
    });
    const older = await protectedJournalRow(protector, SECOND_JOURNAL_ID, olderJournal, {
      created_at: new Date('2026-10-01T03:00:01.000Z'),
      updated_at: new Date('2026-10-01T03:00:01.000Z'),
    });
    let listValues: readonly unknown[] | undefined;
    const harness = journalHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) {
        listValues = values;
        return rows([newest, older]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    const page = await harness.repository.list({
      principal: PRINCIPAL,
      status: 'active',
      from: '2026-09-01',
      to: '2026-09-30',
      limit: 1,
    });

    expect(page.items).toEqual([
      expect.objectContaining({ journalId: JOURNAL_ID, status: 'active', journal: JOURNAL }),
    ]);
    expect(decodeCursor(page.nextCursor)).toEqual([
      JOURNAL.observedAt,
      '2026-10-01T03:00:02.000Z',
      JOURNAL_ID,
    ]);
    expect(listValues).toEqual([
      PRINCIPAL.householdId,
      'active',
      '2026-09-01',
      '2026-09-30',
      null,
      null,
      null,
      2,
    ]);
  });

  it('returns only the newest active entry and rejects ciphertext/date disagreement', async () => {
    const protector = protectorForTest();
    const active = await protectedJournalRow(protector, JOURNAL_ID, JOURNAL);
    const harness = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) {
        expect(text).toContain("status = 'active'");
        expect(text).toContain('ORDER BY observed_on DESC, created_at DESC, id DESC');
        return rows([active]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(harness.repository.getLatestActive(PRINCIPAL)).resolves.toMatchObject({
      journalId: JOURNAL_ID,
      journal: JOURNAL,
    });

    const inconsistent = { ...active, occurred_on: '2026-09-19' };
    const corrupted = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) return rows([inconsistent]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(corrupted.repository.getLatestActive(PRINCIPAL)).rejects.toMatchObject({
      code: 'LOCAL_PILOT_CHILD_GROWTH_JOURNAL_PERSISTENCE_FAILED',
    });
  });

  it('reads a bounded active-only assistant window with stable ordering and content filters', async () => {
    const protector = protectorForTest();
    const routineOnly = Object.freeze({
      observedAt: '2026-09-22',
      interests: Object.freeze([] as string[]),
      routineNotes: '午睡时间提前了。',
    });
    const interestOnly = Object.freeze({
      observedAt: '2026-09-21',
      interests: Object.freeze(['拼图']),
      routineNotes: '',
    });
    const assistantRows = await Promise.all([
      protectedJournalRow(protector, JOURNAL_ID, routineOnly),
      protectedJournalRow(protector, SECOND_JOURNAL_ID, interestOnly),
    ]);
    let queryValues: readonly unknown[] | undefined;
    const harness = journalHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) {
        expect(text).toContain("status = 'active'");
        expect(text).toContain('ORDER BY observed_on DESC, created_at DESC, id DESC');
        queryValues = values;
        return rows(assistantRows);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      harness.repository.readAssistantContext({
        principal: PRINCIPAL,
        filter: 'routine',
        limit: 2,
      }),
    ).resolves.toEqual({
      filter: 'routine',
      journals: [
        {
          journalId: JOURNAL_ID,
          version: 1,
          observedOn: '2026-09-22',
          interests: [],
          routineNotes: '午睡时间提前了。',
        },
      ],
    });
    expect(queryValues).toEqual([PRINCIPAL.householdId, null, null, null, 20]);

    await expect(
      harness.repository.readAssistantContext({
        principal: PRINCIPAL,
        filter: 'interest',
        limit: 1,
      }),
    ).resolves.toMatchObject({
      filter: 'interest',
      journals: [{ journalId: SECOND_JOURNAL_ID, interests: ['拼图'], routineNotes: '' }],
    });
  });

  it('scans past newer nonmatching journals before concluding an assistant filter has no match', async () => {
    const protector = protectorForTest();
    const candidates = await Promise.all(
      Array.from({ length: 6 }, async (_, index) => {
        const journalId = `00000000-0000-7000-8000-00000000022${index}`;
        return await protectedJournalRow(
          protector,
          journalId,
          Object.freeze({
            observedAt: `2026-09-${String(26 - index).padStart(2, '0')}`,
            interests: Object.freeze(index === 5 ? ['积木'] : []),
            routineNotes: '作息记录',
          }),
          {
            created_at: new Date(`2026-10-01T03:00:0${6 - index}.000Z`),
            updated_at: new Date(`2026-10-01T03:00:0${6 - index}.000Z`),
          },
        );
      }),
    );
    const harness = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) return rows(candidates);
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      harness.repository.readAssistantContext({
        principal: PRINCIPAL,
        filter: 'interest',
        limit: 1,
      }),
    ).resolves.toMatchObject({
      filter: 'interest',
      journals: [{ journalId: '00000000-0000-7000-8000-000000000225', interests: ['积木'] }],
    });
  });

  it('rereads only an exact active journal version without substituting another revision', async () => {
    const protector = protectorForTest();
    const active = await protectedJournalRow(protector, JOURNAL_ID, JOURNAL, { version: 3 });
    let exactValues: readonly unknown[] | undefined;
    const found = journalHarness(async (text, values) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) {
        expect(text).toContain('id = $2 AND version = $3');
        expect(text).toContain("status = 'active'");
        exactValues = values;
        return rows([active]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      found.repository.getActiveExact({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        version: 3,
      }),
    ).resolves.toMatchObject({ journalId: JOURNAL_ID, version: 3, status: 'active' });
    expect(exactValues).toEqual([PRINCIPAL.householdId, JOURNAL_ID, 3]);

    const unavailable = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) return rows([]);
      return failUnexpectedQuery(text);
    }, protector);
    await expect(
      unavailable.repository.getActiveExact({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        version: 2,
      }),
    ).resolves.toBeUndefined();
  });

  it('requires a confirmed profile before creating an entry', async () => {
    const harness = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'co_guardian', system_admin: true }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) return rows([]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) return rows([]);
      return failUnexpectedQuery(text);
    });

    await expect(
      harness.repository.create({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        journal: JOURNAL,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalProfileRequiredError());
  });

  it('binds the observation date and retained capacity to confirmed identity', async () => {
    const protector = protectorForTest();
    const beforeBirth = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) return rows([]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          {
            household_id: PRINCIPAL.householdId,
            version: 1,
            profile_ciphertext: await profileCiphertext(protector),
          },
        ]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      beforeBirth.repository.create({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        journal: { ...JOURNAL, observedAt: '2024-05-19' },
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalValidationError());

    const malformedProfile = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) return rows([]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          {
            household_id: PRINCIPAL.householdId,
            version: 1,
            profile_ciphertext: await profileCiphertext(
              protector,
              JSON.stringify([
                3,
                {
                  birthDate: '2024-05-20',
                  nickname: 123,
                  routineNotes: '不得出现在 v3',
                },
              ]),
            ),
          },
        ]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      malformedProfile.repository.create({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        journal: JOURNAL,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalPersistenceError());

    const atCapacity = journalHarness(async (text) => {
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members'))
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      if (text.includes('count(*)::text')) return rows([{ count: '5000' }]);
      if (text.includes('FROM local_pilot_child_growth_journals')) return rows([]);
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          {
            household_id: PRINCIPAL.householdId,
            version: 1,
            profile_ciphertext: await profileCiphertext(protector),
          },
        ]);
      }
      return failUnexpectedQuery(text);
    }, protector);

    await expect(
      atCapacity.repository.create({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        idempotencyKey: IDEMPOTENCY_KEY,
        journal: JOURNAL,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalCapacityError());
  });

  it('creates, updates, archives, restores, and permanently deletes with exact CAS', async () => {
    const protector = protectorForTest();
    const caregiver = { ...PRINCIPAL, memberId: '00000000-0000-7000-8000-000000000203' };
    const coGuardian = { ...PRINCIPAL, memberId: '00000000-0000-7000-8000-000000000204' };
    let stored: QueryResultRow | undefined;
    const seenSql: string[] = [];
    const harness = journalHarness(async (text, values) => {
      seenSql.push(text);
      if (text.includes('FROM local_pilot_households'))
        return rows([{ id: PRINCIPAL.householdId }]);
      if (text.includes('FROM local_pilot_members')) {
        if (values?.[1] === caregiver.memberId)
          return rows([{ role: 'caregiver', system_admin: false }]);
        if (values?.[1] === coGuardian.memberId)
          return rows([{ role: 'co_guardian', system_admin: true }]);
        return rows([{ role: 'primary_guardian', system_admin: false }]);
      }
      if (text.includes('FROM local_pilot_child_profile_revisions')) {
        return rows([
          {
            household_id: PRINCIPAL.householdId,
            version: 1,
            profile_ciphertext: await profileCiphertext(protector),
          },
        ]);
      }
      if (
        text.includes('SELECT household_id') &&
        text.includes('FROM local_pilot_child_growth_journals') &&
        text.includes('id = $2')
      ) {
        return rows(stored === undefined ? [] : [stored]);
      }
      if (text.includes('count(*)::text'))
        return rows([{ count: stored === undefined ? '0' : '1' }]);
      if (text.includes('INSERT INTO local_pilot_child_growth_journals')) {
        expect(values?.[5]).toBe(PRINCIPAL.memberId);
        stored = storedRow(values, 1, 'active', null);
        return rows([stored]);
      }
      if (text.includes('SET observed_on = $4')) {
        if (
          stored === undefined ||
          stored['version'] !== values?.[2] ||
          stored['status'] !== 'active'
        ) {
          return rows([]);
        }
        stored = {
          ...stored,
          occurred_on: values?.[3],
          version: Number(stored['version']) + 1,
          payload_ciphertext: values?.[4],
          updated_at: new Date(NOW),
        };
        return rows([stored]);
      }
      if (text.includes('archived_at = CASE')) {
        if (
          stored === undefined ||
          stored['version'] !== values?.[2] ||
          stored['status'] !== values?.[4]
        ) {
          return rows([]);
        }
        const status = values?.[3];
        stored = {
          ...stored,
          version: Number(stored['version']) + 1,
          status,
          archived_at: status === 'archived' ? new Date(NOW) : null,
          updated_at: new Date(NOW),
        };
        return rows([stored]);
      }
      if (text.includes('DELETE FROM local_pilot_child_growth_journals')) {
        if (stored === undefined || stored['version'] !== values?.[2]) return mutation(0);
        stored = undefined;
        return mutation(1);
      }
      return failUnexpectedQuery(text);
    }, protector);

    const created = await harness.repository.create({
      principal: PRINCIPAL,
      journalId: JOURNAL_ID,
      idempotencyKey: IDEMPOTENCY_KEY,
      journal: JOURNAL,
    });
    expect(created).toMatchObject({ journalId: JOURNAL_ID, version: 1, status: 'active' });

    const replayed = await harness.repository.create({
      principal: PRINCIPAL,
      journalId: JOURNAL_ID,
      idempotencyKey: IDEMPOTENCY_KEY,
      journal: JOURNAL,
    });
    expect(replayed).toEqual(created);
    expect(
      seenSql.filter((text) => text.includes('INSERT INTO local_pilot_child_growth_journals')),
    ).toHaveLength(1);

    const changed = Object.freeze({
      observedAt: '2026-09-21',
      interests: Object.freeze(['音乐']),
      routineNotes: '晚上八点半入睡。',
    });
    const updated = await harness.repository.update({
      principal: caregiver,
      journalId: JOURNAL_ID,
      expectedVersion: 1,
      journal: changed,
    });
    expect(updated).toMatchObject({ version: 2, status: 'active', journal: changed });

    await expect(
      harness.repository.update({
        principal: PRINCIPAL,
        journalId: JOURNAL_ID,
        expectedVersion: 1,
        journal: changed,
      }),
    ).rejects.toEqual(new LocalPilotChildGrowthJournalVersionConflictError());

    await expect(
      harness.repository.archive({
        principal: coGuardian,
        journalId: JOURNAL_ID,
        expectedVersion: 2,
      }),
    ).rejects.toBeInstanceOf(LocalPilotChildGrowthJournalAuthorityError);
    await expect(
      harness.repository.deleteJournal({
        principal: caregiver,
        journalId: JOURNAL_ID,
        expectedVersion: 2,
        confirmPermanentDeletion: true,
      }),
    ).rejects.toBeInstanceOf(LocalPilotChildGrowthJournalAuthorityError);
    const archived = await harness.repository.archive({
      principal: PRINCIPAL,
      journalId: JOURNAL_ID,
      expectedVersion: 2,
    });
    expect(archived).toMatchObject({ version: 3, status: 'archived' });
    const restored = await harness.repository.restore({
      principal: PRINCIPAL,
      journalId: JOURNAL_ID,
      expectedVersion: 3,
    });
    expect(restored).toMatchObject({ version: 4, status: 'active' });

    await expect(
      harness.repository.deleteJournal({
        principal: coGuardian,
        journalId: JOURNAL_ID,
        expectedVersion: 4,
        confirmPermanentDeletion: true,
      }),
    ).resolves.toBeUndefined();
    await expect(
      harness.repository.get({ principal: PRINCIPAL, journalId: JOURNAL_ID }),
    ).resolves.toBeUndefined();
    expect(seenSql.some((text) => text.includes('FOR UPDATE'))).toBe(true);
  });
});

type QueryHandler = (
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResult<QueryResultRow>>;

function journalHarness(handler: QueryHandler, protector = protectorForTest()) {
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
  return Object.freeze({
    repository: new PgLocalPilotChildGrowthJournalRepository({
      transactionPort,
      fieldProtector: protector,
    }),
  });
}

function protectorForTest(): NodeAes256GcmKeyringFieldProtector {
  return new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'journal-key-1',
    fingerprintKeyId: 'journal-key-1',
    keys: [{ keyId: 'journal-key-1', masterKey: Buffer.alloc(32, 52) }],
  });
}

async function protectedJournalRow(
  protector: NodeAes256GcmKeyringFieldProtector,
  journalId: string,
  journal: LocalPilotChildGrowthJournalData,
  extra: Readonly<Record<string, unknown>> = {},
): Promise<QueryResultRow> {
  return {
    household_id: PRINCIPAL.householdId,
    id: journalId,
    occurred_on: journal.observedAt,
    version: 1,
    status: 'active',
    payload_ciphertext: Buffer.from(
      await protector.protectString(JSON.stringify([1, 'child-growth-journal-entry/v1', journal]), {
        purpose: 'local-pilot-child-growth-journal-entry:v1',
        householdId: PRINCIPAL.householdId,
        recordId: journalId,
        fieldName: 'payload',
      }),
    ),
    created_at: new Date(NOW),
    updated_at: new Date(NOW),
    archived_at: null,
    ...extra,
  };
}

async function profileCiphertext(
  protector: NodeAes256GcmKeyringFieldProtector,
  envelope = JSON.stringify([
    3,
    {
      birthDate: '2024-05-20',
      nickname: '小满',
    },
  ]),
): Promise<Buffer> {
  return Buffer.from(
    await protector.protectString(envelope, {
      purpose: 'local-pilot-child-profile:v1',
      householdId: PRINCIPAL.householdId,
      recordId: `${PRINCIPAL.householdId}:1`,
      fieldName: 'profile',
    }),
  );
}

function storedRow(
  values: readonly unknown[] | undefined,
  version: number,
  status: 'active' | 'archived',
  archivedAt: Date | null,
): QueryResultRow {
  return {
    household_id: values?.[0],
    id: values?.[1],
    occurred_on: values?.[2],
    version,
    status,
    payload_ciphertext: values?.[3],
    created_at: new Date(NOW),
    updated_at: new Date(NOW),
    archived_at: archivedAt,
  };
}

function rows<R extends QueryResultRow>(value: R[]): QueryResult<R> {
  return { command: 'SELECT', rowCount: value.length, oid: 0, fields: [], rows: value };
}

function mutation(rowCount: number): QueryResult<QueryResultRow> {
  return { command: 'DELETE', rowCount, oid: 0, fields: [], rows: [] };
}

function decodeCursor(value: string | undefined): unknown {
  if (value === undefined) throw new Error('expected pagination cursor');
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
}

function failUnexpectedQuery(text: string): never {
  throw new Error(`unexpected query: ${text}`);
}
