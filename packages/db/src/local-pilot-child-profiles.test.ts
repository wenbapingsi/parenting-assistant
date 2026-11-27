import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';

import type {
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import {
  LocalPilotChildProfileAuthorityError,
  LocalPilotChildProfilePersistenceError,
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
const CAREGIVER = Object.freeze({
  householdId: HOUSEHOLD_ID,
  memberId: '00000000-0000-7000-8000-000000000013',
});
const PROFILE = Object.freeze({
  nickname: ' 小满 ',
  birthDate: '2024-05-20',
  observedAt: '2026-09-01',
  interests: Object.freeze([' 音乐 ', '积木']),
  routineNotes: ' 午睡后喝水 ',
});

describe('PgLocalPilotChildProfileRepository', () => {
  it('locks identity edits and draft discard to the primary guardian while permitting observation updates', async () => {
    const { repository } = repositoryHarness();
    await expect(
      repository.saveDraft({ principal: HUSBAND, expectedVersion: 0, profile: PROFILE }),
    ).rejects.toBeInstanceOf(LocalPilotChildProfileAuthorityError);
    await repository.saveDraft({ principal: WIFE, expectedVersion: 0, profile: PROFILE });
    await expect(
      repository.saveDraft({
        principal: CAREGIVER,
        action: 'edit_observations',
        expectedVersion: 1,
        profile: { ...PROFILE, birthDate: '2024-05-21' },
      }),
    ).rejects.toBeInstanceOf(LocalPilotChildProfileAuthorityError);
    await expect(
      repository.saveDraft({
        principal: HUSBAND,
        action: 'edit_observations',
        expectedVersion: 1,
        profile: { ...PROFILE, nickname: '改变' },
      }),
    ).rejects.toBeInstanceOf(LocalPilotChildProfileAuthorityError);
    await expect(
      repository.saveDraft({
        principal: CAREGIVER,
        action: 'edit_observations',
        expectedVersion: 1,
        profile: { ...PROFILE, interests: ['积木'] },
      }),
    ).resolves.toMatchObject({ version: 2 });
    await expect(
      repository.discardDraft({ principal: HUSBAND, expectedVersion: 2 }),
    ).rejects.toBeInstanceOf(LocalPilotChildProfileAuthorityError);
  });

  it('writes and confirms an identity-only v3 envelope without manufacturing an observation', async () => {
    const harness = repositoryHarness();
    const saved = await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 0,
      profile: { nickname: ' 小满 ', birthDate: '2024-05-20' },
    });

    expect(saved).toMatchObject({
      version: 1,
      draft: {
        profile: { nickname: '小满', birthDate: '2024-05-20' },
      },
    });
    expect(saved.draft?.profile).not.toHaveProperty('observedAt');
    const stored = harness.database.rows[0];
    if (stored === undefined) throw new Error('expected identity-only profile row');
    await expect(
      harness.protector.revealString(stored.profile_ciphertext, {
        purpose: 'local-pilot-child-profile:v1',
        householdId: HOUSEHOLD_ID,
        recordId: `${HOUSEHOLD_ID}:1`,
        fieldName: 'profile',
      }),
    ).resolves.toBe(JSON.stringify([3, { birthDate: '2024-05-20', nickname: '小满' }]));

    const confirmed = await harness.repository.confirmDraft({
      principal: HUSBAND,
      expectedVersion: 1,
    });
    expect(confirmed.confirmed?.profile).toEqual({ nickname: '小满', birthDate: '2024-05-20' });
  });

  it('saves one encrypted shared draft and reveals normalized data to either active parent', async () => {
    const harness = repositoryHarness();
    const saved = await harness.repository.saveDraft({
      principal: WIFE,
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
          observedAt: '2026-09-01',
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

  it('reads legacy four-field revisions as observations made on their persisted date', async () => {
    const harness = repositoryHarness();
    const legacyEnvelope = JSON.stringify([
      1,
      {
        birthDate: '2024-05-20',
        interests: ['音乐'],
        nickname: '小满',
        routineNotes: '午睡后喝水',
      },
    ]);
    const ciphertext = await harness.protector.protectString(legacyEnvelope, {
      purpose: 'local-pilot-child-profile:v1',
      householdId: HOUSEHOLD_ID,
      recordId: `${HOUSEHOLD_ID}:1`,
      fieldName: 'profile',
    });
    harness.database.rows.push({
      household_id: HOUSEHOLD_ID,
      version: 1,
      status: 'confirmed',
      profile_ciphertext: Buffer.from(ciphertext),
      created_by_member_id: HUSBAND.memberId,
      confirmed_by_member_id: WIFE.memberId,
      updated_at: new Date(harness.database.now),
      confirmed_at: new Date(harness.database.now),
      retirement_reason: null,
      retired_at: null,
      retired_by_member_id: null,
    });

    await expect(harness.repository.getConfirmed(HUSBAND)).resolves.toMatchObject({
      profile: { observedAt: '2026-09-04' },
    });
  });

  it('fails closed when a protected envelope mixes identity and legacy observation shapes', async () => {
    for (const envelope of [
      JSON.stringify([
        3,
        {
          birthDate: '2024-05-20',
          nickname: '小满',
          observedAt: '2026-09-01',
          interests: ['音乐'],
          routineNotes: '',
        },
      ]),
      JSON.stringify([2, { birthDate: '2024-05-20', nickname: '小满' }]),
    ]) {
      const harness = repositoryHarness();
      const ciphertext = await harness.protector.protectString(envelope, {
        purpose: 'local-pilot-child-profile:v1',
        householdId: HOUSEHOLD_ID,
        recordId: `${HOUSEHOLD_ID}:1`,
        fieldName: 'profile',
      });
      harness.database.rows.push({
        household_id: HOUSEHOLD_ID,
        version: 1,
        status: 'confirmed',
        profile_ciphertext: Buffer.from(ciphertext),
        created_by_member_id: HUSBAND.memberId,
        confirmed_by_member_id: WIFE.memberId,
        updated_at: new Date(harness.database.now),
        confirmed_at: new Date(harness.database.now),
        retirement_reason: null,
        retired_at: null,
        retired_by_member_id: null,
      });

      await expect(harness.repository.getConfirmed(HUSBAND)).rejects.toEqual(
        new LocalPilotChildProfilePersistenceError(),
      );
    }
  });

  it('uses expectedVersion as a household-scoped compare-and-swap boundary', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 0,
      profile: PROFILE,
    });

    await expect(
      harness.repository.saveDraft({ principal: WIFE, expectedVersion: 0, profile: PROFILE }),
    ).rejects.toEqual(new LocalPilotChildProfileVersionConflictError());
    expect(harness.database.rows).toHaveLength(1);
  });

  it('allows either guardian to confirm and makes a lost-response retry idempotent', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 0,
      profile: PROFILE,
    });

    await expect(
      harness.repository.confirmDraft({ principal: CAREGIVER, expectedVersion: 1 }),
    ).rejects.toEqual(new LocalPilotChildProfileAuthorityError());

    const confirmed = await harness.repository.confirmDraft({
      principal: HUSBAND,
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
      principal: WIFE,
      expectedVersion: 0,
      profile: PROFILE,
    });
    const first = await harness.repository.confirmDraft({ principal: WIFE, expectedVersion: 1 });
    const next = await harness.repository.saveDraft({
      principal: WIFE,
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
    expect(second.history).toMatchObject([
      { version: 2, status: 'confirmed' },
      {
        version: 1,
        status: 'superseded',
        retirementReason: 'replaced_confirmed',
      },
    ]);
    expect(second.history[1]?.confirmedAt).toBe(first.confirmed?.confirmedAt);
  });

  it('discards a draft with global high-water CAS and continues version allocation monotonically', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 0,
      profile: PROFILE,
    });

    const discarded = await harness.repository.discardDraft({
      principal: WIFE,
      expectedVersion: 1,
    });
    expect(discarded).toMatchObject({
      version: 1,
      history: [{ version: 1, status: 'superseded', retirementReason: 'discarded_draft' }],
    });
    expect(discarded).not.toHaveProperty('draft');
    await expect(
      harness.repository.discardDraft({ principal: WIFE, expectedVersion: 1 }),
    ).resolves.toEqual(discarded);

    const next = await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 1,
      profile: { ...PROFILE, nickname: '豆豆' },
    });
    expect(next).toMatchObject({ version: 2, draft: { version: 2 } });
  });

  it('allocates the next version after the only confirmed profile is deactivated', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 0,
      profile: PROFILE,
    });
    await harness.repository.confirmDraft({ principal: WIFE, expectedVersion: 1 });
    const empty = await harness.repository.deactivateConfirmed({
      principal: WIFE,
      expectedVersion: 1,
    });
    expect(empty).toMatchObject({ version: 1 });
    expect(empty).not.toHaveProperty('draft');
    expect(empty).not.toHaveProperty('confirmed');

    const recreated = await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 1,
      profile: { ...PROFILE, nickname: '重新建档' },
    });
    expect(recreated).toMatchObject({
      version: 2,
      draft: { version: 2, profile: { nickname: '重新建档' } },
    });
  });

  it('deactivates the exact confirmed revision while preserving a newer draft and retries precisely', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 0,
      profile: PROFILE,
    });
    await harness.repository.confirmDraft({ principal: WIFE, expectedVersion: 1 });
    await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 1,
      profile: { ...PROFILE, nickname: '豆豆' },
    });

    await expect(
      harness.repository.deactivateConfirmed({ principal: CAREGIVER, expectedVersion: 1 }),
    ).rejects.toEqual(new LocalPilotChildProfileAuthorityError());
    const deactivated = await harness.repository.deactivateConfirmed({
      principal: HUSBAND,
      expectedVersion: 1,
    });
    expect(deactivated).toMatchObject({
      version: 2,
      draft: { version: 2, status: 'draft' },
      history: [
        { version: 2, status: 'draft' },
        {
          version: 1,
          status: 'superseded',
          retirementReason: 'deactivated_confirmed',
        },
      ],
    });
    expect(deactivated).not.toHaveProperty('confirmed');
    await expect(
      harness.repository.deactivateConfirmed({ principal: WIFE, expectedVersion: 1 }),
    ).resolves.toEqual(deactivated);

    await harness.repository.discardDraft({ principal: WIFE, expectedVersion: 2 });
    await expect(
      harness.repository.deactivateConfirmed({ principal: WIFE, expectedVersion: 2 }),
    ).rejects.toEqual(new LocalPilotChildProfileVersionConflictError());
  });

  it('returns only the newest ten history revisions while retaining the global high-water version', async () => {
    const harness = repositoryHarness();
    for (let version = 0; version < 12; version += 1) {
      await harness.repository.saveDraft({
        principal: WIFE,
        expectedVersion: version,
        profile: { ...PROFILE, nickname: `宝宝${String(version + 1)}` },
      });
    }

    const state = await harness.repository.getState({ principal: WIFE });
    expect(state.version).toBe(12);
    expect(state.history).toHaveLength(10);
    expect(state.history.map(({ version }) => version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  });

  it('retries an exact deactivation after its target ages out of the ten-row history window', async () => {
    const harness = repositoryHarness();
    await harness.repository.saveDraft({
      principal: WIFE,
      expectedVersion: 0,
      profile: PROFILE,
    });
    await harness.repository.confirmDraft({ principal: WIFE, expectedVersion: 1 });
    for (let version = 1; version < 12; version += 1) {
      await harness.repository.saveDraft({
        principal: WIFE,
        expectedVersion: version,
        profile: { ...PROFILE, nickname: `宝宝${String(version + 1)}` },
      });
    }

    const deactivated = await harness.repository.deactivateConfirmed({
      principal: HUSBAND,
      expectedVersion: 1,
    });
    expect(deactivated.version).toBe(12);
    expect(deactivated.history).toHaveLength(10);
    expect(deactivated.history.some(({ version }) => version === 1)).toBe(false);
    await expect(
      harness.repository.deactivateConfirmed({ principal: WIFE, expectedVersion: 1 }),
    ).resolves.toEqual(deactivated);
    await expect(
      harness.repository.deactivateConfirmed({ principal: WIFE, expectedVersion: 2 }),
    ).rejects.toEqual(new LocalPilotChildProfileVersionConflictError());
  });

  it('rejects malformed, future-dated, or duplicate-interest profiles before DB access', async () => {
    const harness = repositoryHarness();
    const futureYear = new Date().getFullYear() + 1;
    await expect(
      harness.repository.saveDraft({
        principal: WIFE,
        expectedVersion: 0,
        profile: { ...PROFILE, birthDate: `${futureYear}-01-01` },
      }),
    ).rejects.toEqual(new LocalPilotChildProfileValidationError());
    await expect(
      harness.repository.saveDraft({
        principal: WIFE,
        expectedVersion: 0,
        profile: { ...PROFILE, interests: ['积木', ' 积木 '] },
      }),
    ).rejects.toEqual(new LocalPilotChildProfileValidationError());
    await expect(
      harness.repository.saveDraft({
        principal: WIFE,
        expectedVersion: 0,
        profile: { ...PROFILE, observedAt: '2024-05-19' },
      }),
    ).rejects.toEqual(new LocalPilotChildProfileValidationError());
    await expect(
      harness.repository.saveDraft({
        principal: WIFE,
        expectedVersion: 0,
        profile: { ...PROFILE, observedAt: `${futureYear}-01-01` },
      }),
    ).rejects.toEqual(new LocalPilotChildProfileValidationError());
    expect(harness.port.scopes).toHaveLength(0);
  });

  it('accepts birth and observation dates on the Node process local day before UTC catches up', async () => {
    const originalTimezone = process.env['TZ'];
    try {
      process.env['TZ'] = 'Asia/Shanghai';
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-09-07T16:30:00.000Z'));
      const harness = repositoryHarness();

      const saved = await harness.repository.saveDraft({
        principal: WIFE,
        expectedVersion: 0,
        profile: {
          ...PROFILE,
          birthDate: '2026-09-08',
          observedAt: '2026-09-08',
        },
      });

      expect(saved.draft?.profile).toMatchObject({
        birthDate: '2026-09-08',
        observedAt: '2026-09-08',
      });
    } finally {
      vi.useRealTimers();
      if (originalTimezone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = originalTimezone;
    }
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
  return { database, port, protector, repository };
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
  retirement_reason:
    | 'replaced_draft'
    | 'replaced_confirmed'
    | 'discarded_draft'
    | 'deactivated_confirmed'
    | 'legacy_superseded'
    | null;
  retired_at: Date | null;
  retired_by_member_id: string | null;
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
        {
          role:
            values?.[1] === WIFE.memberId
              ? 'primary_guardian'
              : values?.[1] === HUSBAND.memberId
                ? 'co_guardian'
                : 'caregiver',
        },
      ]) as unknown as QueryResult<R>;
    }
    if (text.includes('WITH revisions AS')) {
      const householdId = String(values?.[0]);
      const all = this.rows
        .filter(({ household_id }) => household_id === householdId)
        .sort((left, right) => right.version - left.version);
      const latestVersion = all[0]?.version;
      const selected = all
        .map((row, index) => ({
          ...row,
          latest_version: latestVersion,
          history_rank: index + 1,
        }))
        .filter(
          ({ history_rank, status }) =>
            history_rank <= 10 || status === 'draft' || status === 'confirmed',
        );
      return result(selected) as unknown as QueryResult<R>;
    }
    if (
      text.trimStart().startsWith('SELECT household_id') &&
      text.includes("retirement_reason = 'deactivated_confirmed'") &&
      text.includes("status = 'superseded'")
    ) {
      const row = this.rows.find(
        ({ household_id, version, status, retirement_reason }) =>
          household_id === String(values?.[0]) &&
          version === Number(values?.[1]) &&
          status === 'superseded' &&
          retirement_reason === 'deactivated_confirmed',
      );
      return result(row === undefined ? [] : [row]) as unknown as QueryResult<R>;
    }
    if (text.includes("SET status = 'superseded'")) {
      const householdId = String(values?.[0]);
      const priorStatus = text.includes("status = 'confirmed'") ? 'confirmed' : 'draft';
      const matched = this.rows.filter(
        ({ household_id, status }) => household_id === householdId && status === priorStatus,
      );
      const reason = text.includes("'replaced_confirmed'")
        ? 'replaced_confirmed'
        : text.includes("'discarded_draft'")
          ? 'discarded_draft'
          : text.includes("'deactivated_confirmed'")
            ? 'deactivated_confirmed'
            : 'replaced_draft';
      const actor = String(values?.[reason.startsWith('replaced_') ? 1 : 2]);
      for (const row of matched) {
        row.status = 'superseded';
        row.retirement_reason = reason;
        row.retired_at = new Date(this.now);
        row.retired_by_member_id = actor;
        row.updated_at = new Date(this.now);
      }
      return {
        ...result<R>([]),
        command: 'UPDATE',
        rowCount: matched.length,
      };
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
        retirement_reason: null,
        retired_at: null,
        retired_by_member_id: null,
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
