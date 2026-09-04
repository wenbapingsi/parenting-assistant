import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';

import type {
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import {
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfileValidationError,
  LocalPilotChildProfileVersionConflictError,
  LocalPilotPrincipalTransactionPort,
  NodeAes256GcmKeyringFieldProtector,
  PgLocalPilotChildProfileRepository,
} from './index.js';

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const HUSBAND = Object.freeze({
  householdId: HOUSEHOLD_ID,
  memberId: '00000000-0000-7000-8000-000000000011',
});
const WIFE = Object.freeze({
  householdId: HOUSEHOLD_ID,
  memberId: '00000000-0000-7000-8000-000000000012',
});
const PROFILE = Object.freeze({
  nickname: ' 小满 ',
  birthDate: '2024-05-20',
  interests: Object.freeze([' 音乐 ', '积木']),
  routineNotes: ' 午睡后喝水 ',
});

describe('PgLocalPilotChildProfileRepository', () => {
  it('saves one encrypted shared draft and reveals normalized data to either active parent', async () => {
    const harness = repositoryHarness();
    const saved = await harness.repository.saveDraft({
      principal: HUSBAND,
      expectedVersion: 0,
      profile: PROFILE,
    });

    expect(saved).toMatchObject({
      version: 1,
      draft: {
        version: 1,
        status: 'draft',
        profile: {
          nickname: '小满',
          birthDate: '2024-05-20',
          interests: ['音乐', '积木'],
          routineNotes: '午睡后喝水',
        },
      },
    });
    const stored = harness.database.rows[0];
    expect(stored?.profile_ciphertext.subarray(0, 4).toString('ascii')).toBe('PAF2');
    expect(stored?.profile_ciphertext.includes(Buffer.from('小满'))).toBe(false);

    await expect(harness.repository.getState({ principal: WIFE })).resolves.toEqual(saved);
    await expect(harness.repository.getConfirmed(WIFE)).resolves.toBeUndefined();
  });

  it('uses expectedVersion as a household-scoped compare-and-swap boundary', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: HUSBAND,
      expectedVersion: 0,
      profile: PROFILE,
    });

    await expect(
      harness.repository.saveDraft({ principal: WIFE, expectedVersion: 0, profile: PROFILE }),
    ).rejects.toEqual(new LocalPilotChildProfileVersionConflictError());
    expect(harness.database.rows).toHaveLength(1);
  });

  it('allows only the active wife to confirm and makes a lost-response retry idempotent', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: HUSBAND,
      expectedVersion: 0,
      profile: PROFILE,
    });

    await expect(
      harness.repository.confirmDraft({ principal: HUSBAND, expectedVersion: 1 }),
    ).rejects.toEqual(new LocalPilotChildProfileAuthorityError());

    const confirmed = await harness.repository.confirmDraft({
      principal: WIFE,
      expectedVersion: 1,
    });
    expect(confirmed).toMatchObject({ version: 1, confirmed: { version: 1, status: 'confirmed' } });
    expect(confirmed).not.toHaveProperty('draft');
    await expect(
      harness.repository.confirmDraft({ principal: WIFE, expectedVersion: 1 }),
    ).resolves.toEqual(confirmed);
    await expect(harness.repository.getConfirmed(HUSBAND)).resolves.toEqual(confirmed.confirmed);
  });

  it('keeps the prior confirmation active while a newer draft awaits confirmation', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: HUSBAND,
      expectedVersion: 0,
      profile: PROFILE,
    });
    const first = await harness.repository.confirmDraft({ principal: WIFE, expectedVersion: 1 });
    const next = await harness.repository.saveDraft({
      principal: HUSBAND,
      expectedVersion: 1,
      profile: { ...PROFILE, nickname: '豆豆' },
    });

    expect(next.version).toBe(2);
    expect(next.draft?.profile.nickname).toBe('豆豆');
    expect(next.confirmed).toEqual(first.confirmed);
    await expect(harness.repository.getConfirmed(WIFE)).resolves.toEqual(first.confirmed);

    const second = await harness.repository.confirmDraft({ principal: WIFE, expectedVersion: 2 });
    expect(second.confirmed?.profile.nickname).toBe('豆豆');
    expect(harness.database.rows.map(({ status }) => status)).toEqual(['superseded', 'confirmed']);
  });

  it('rejects malformed, future-dated, or duplicate-interest profiles before DB access', async () => {
    const harness = repositoryHarness();
    const futureYear = new Date().getUTCFullYear() + 1;
    await expect(
      harness.repository.saveDraft({
        principal: HUSBAND,
        expectedVersion: 0,
        profile: { ...PROFILE, birthDate: `${futureYear}-01-01` },
      }),
    ).rejects.toEqual(new LocalPilotChildProfileValidationError());
    await expect(
      harness.repository.saveDraft({
        principal: HUSBAND,
        expectedVersion: 0,
        profile: { ...PROFILE, interests: ['积木', ' 积木 '] },
      }),
    ).rejects.toEqual(new LocalPilotChildProfileValidationError());
    expect(harness.port.scopes).toHaveLength(0);
  });
});

function repositoryHarness() {
  const database = new MemoryProfileDatabase();
  const port = new MemoryPrincipalPort(database);
  const transactionPort = new LocalPilotPrincipalTransactionPort(port, COORDINATES);
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'profile-key-1',
    fingerprintKeyId: 'profile-key-1',
    keys: [{ keyId: 'profile-key-1', masterKey: Buffer.alloc(32, 13) }],
  });
  const repository = new PgLocalPilotChildProfileRepository({
    transactionPort,
    fieldProtector: protector,
  });
  return { database, port, repository };
}

type MemoryRow = {
  household_id: string;
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  profile_ciphertext: Buffer;
  created_by_member_id: string;
  confirmed_by_member_id: string | null;
  updated_at: Date;
  confirmed_at: Date | null;
};

class MemoryProfileDatabase implements Queryable {
  readonly rows: MemoryRow[] = [];
  readonly now = new Date('2026-09-04T03:00:00.000Z');

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    if (text.includes('current_user = session_user')) {
      return result([{ contract_ok: true }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_households')) {
      return result([{ id: values?.[0] }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_members')) {
      return result([
        { relationship: values?.[1] === WIFE.memberId ? 'wife' : 'husband' },
      ]) as unknown as QueryResult<R>;
    }
    if (text.includes('SELECT DISTINCT ON (status)')) {
      const householdId = String(values?.[0]);
      const live = this.rows
        .filter(
          ({ household_id, status }) =>
            household_id === householdId && (status === 'draft' || status === 'confirmed'),
        )
        .sort((left, right) => right.version - left.version);
      const selected = [...new Map(live.map((row) => [row.status, row])).values()];
      return result(selected) as unknown as QueryResult<R>;
    }
    if (text.includes("SET status = 'superseded'")) {
      const householdId = String(values?.[0]);
      const priorStatus = text.includes("status = 'confirmed'") ? 'confirmed' : 'draft';
      const matched = this.rows.filter(
        ({ household_id, status }) => household_id === householdId && status === priorStatus,
      );
      for (const row of matched) {
        row.status = 'superseded';
        row.confirmed_by_member_id = null;
        row.confirmed_at = null;
        row.updated_at = new Date(this.now);
      }
      return result(matched) as unknown as QueryResult<R>;
    }
    if (text.includes('INSERT INTO local_pilot_child_profile_revisions')) {
      const row: MemoryRow = {
        household_id: String(values?.[0]),
        version: Number(values?.[1]),
        status: 'draft',
        profile_ciphertext: Buffer.from(values?.[2] as Uint8Array),
        created_by_member_id: String(values?.[3]),
        confirmed_by_member_id: null,
        updated_at: new Date(this.now),
        confirmed_at: null,
      };
      this.rows.push(row);
      return result([row]) as unknown as QueryResult<R>;
    }
    if (text.includes("SET status = 'confirmed'")) {
      const row = this.rows.find(
        ({ household_id, version, status }) =>
          household_id === String(values?.[0]) &&
          version === Number(values?.[1]) &&
          status === 'draft',
      );
      if (row === undefined) return result<R>([]);
      row.status = 'confirmed';
      row.confirmed_by_member_id = String(values?.[2]);
      row.confirmed_at = new Date(this.now);
      row.updated_at = new Date(this.now);
      return result([row]) as unknown as QueryResult<R>;
    }
    throw new Error('Unexpected child-profile test SQL');
  }
}

class MemoryPrincipalPort implements IsolatedPrincipalTransactionPort {
  readonly connectionDisposition = 'destroy' as const;
  readonly scopes: PrincipalTransactionScope[] = [];

  constructor(private readonly database: Queryable) {}

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
  ): Promise<T> {
    this.scopes.push(scope);
    return await operation(this.database);
  }
}

function result<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
  return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
}
