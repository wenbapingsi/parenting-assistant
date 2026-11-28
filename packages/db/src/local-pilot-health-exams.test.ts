import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type {
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import { LocalPilotPrincipalTransactionPort, NodeAes256GcmKeyringFieldProtector } from './index.js';
import {
  inlineReportSourceRows,
  isReportSourceLookup,
} from './local-pilot-report-source.test-support.js';
import {
  LOCAL_PILOT_HEALTH_EXAM_MAX_RETAINED_REPORTS,
  LocalPilotHealthExamAuthorityError,
  LocalPilotHealthExamLineageError,
  LocalPilotHealthExamNotFoundError,
  LocalPilotHealthExamVersionConflictError,
  PgLocalPilotHealthExamRepository,
  type LocalPilotHealthExamData,
} from './local-pilot-health-exams.js';

const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const EXAM_ID = '00000000-0000-7000-8000-000000000101';
const CORRECTION_ID = '00000000-0000-7000-8000-000000000102';
const RETRY_CORRECTION_ID = '00000000-0000-7000-8000-000000000103';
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
const memberAuthority = new Map<string, { role: string; system_admin: boolean }>([
  [WIFE.memberId, { role: 'primary_guardian', system_admin: false }],
  [HUSBAND.memberId, { role: 'co_guardian', system_admin: true }],
  [CAREGIVER.memberId, { role: 'caregiver', system_admin: false }],
]);

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const EXAM = Object.freeze({
  examDate: '2026-09-01',
  ageMonths: 20,
  measurements: Object.freeze({
    heightCm: 82.5,
    weightKg: 11.2,
    headCircumferenceCm: 47.5,
    teethCount: 16,
  }),
  assessment: '生长情况平稳',
  followUpDate: null,
}) satisfies LocalPilotHealthExamData;

describe('PgLocalPilotHealthExamRepository deletion', () => {
  it('lets only the primary guardian delete the exact health-exam version and removes its source row', async () => {
    const database = new HealthExamDeletionDatabase();
    const transactionPort = new LocalPilotPrincipalTransactionPort(
      new MemoryPrincipalPort(database),
      COORDINATES,
    );
    const protector = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'health-key-1',
      fingerprintKeyId: 'health-key-1',
      keys: [{ keyId: 'health-key-1', masterKey: Buffer.alloc(32, 23) }],
    });
    const repository = new PgLocalPilotHealthExamRepository({
      transactionPort,
      fieldProtector: protector,
    });

    await expect(
      repository.deleteExam({ principal: HUSBAND, examId: EXAM_ID, expectedVersion: 1 }),
    ).rejects.toEqual(new LocalPilotHealthExamAuthorityError());
    await expect(
      repository.deleteExam({ principal: WIFE, examId: EXAM_ID, expectedVersion: 2 }),
    ).rejects.toEqual(new LocalPilotHealthExamVersionConflictError());
    await expect(
      repository.deleteExam({ principal: WIFE, examId: EXAM_ID, expectedVersion: 1 }),
    ).resolves.toBeUndefined();

    expect(database.deleted).toBe(true);
    expect(database.deleteSql).toContain('document_type = $4 AND schema_id = $5');
    await expect(
      repository.deleteExam({ principal: WIFE, examId: EXAM_ID, expectedVersion: 1 }),
    ).rejects.toEqual(new LocalPilotHealthExamNotFoundError());
  });
});

describe('PgLocalPilotHealthExamRepository correction lineage', () => {
  it('re-protects a replacement source and atomically advances the current revision', async () => {
    const database = new HealthExamLineageDatabase();
    const { repository } = healthHarness(database);
    const originalSource = pngSource(80);
    const rootDraft = await repository.createDraft({
      principal: HUSBAND,
      examId: EXAM_ID,
      exam: EXAM,
      source: { filename: '体检.png', mediaType: 'image/png', bytes: originalSource },
    });
    const root = await repository.confirmDraft({
      principal: WIFE,
      examId: EXAM_ID,
      expectedVersion: rootDraft.version,
    });
    const replacementSource = pngSource(96);
    replacementSource[20] = 0x42;
    const correctionInput = {
      principal: CAREGIVER,
      examId: CORRECTION_ID,
      correctsExamId: EXAM_ID,
      expectedVersion: root.version,
      exam: {
        ...EXAM,
        measurements: { ...EXAM.measurements, weightKg: 11.6 },
        assessment: '复核后修正',
      },
      source: {
        filename: '体检-复核.png',
        mediaType: 'image/png',
        bytes: replacementSource,
      },
    } as const;
    await expect(repository.getSource({ principal: CAREGIVER, examId: EXAM_ID })).rejects.toEqual(
      new LocalPilotHealthExamAuthorityError(),
    );
    await expect(
      repository.createCorrectionDraft({
        principal: CAREGIVER,
        examId: CORRECTION_ID,
        correctsExamId: EXAM_ID,
        expectedVersion: root.version,
        exam: correctionInput.exam,
      }),
    ).rejects.toEqual(new LocalPilotHealthExamAuthorityError());
    const correction = await repository.createCorrectionDraft(correctionInput);
    expect(correction).toMatchObject({
      lineageRootId: EXAM_ID,
      correctsId: EXAM_ID,
      revisionNumber: 2,
      isCurrent: false,
      changedFields: ['measurements.weightKg', 'assessment'],
      sourceChanged: true,
    });
    database.retainedCountOverride = LOCAL_PILOT_HEALTH_EXAM_MAX_RETAINED_REPORTS;
    await expect(repository.createCorrectionDraft(correctionInput)).resolves.toEqual(correction);
    expect(database.queries.some(isReportSourceLookup)).toBe(false);
    await expect(
      repository.createCorrectionDraft({
        ...correctionInput,
        exam: { ...correctionInput.exam, assessment: '同一键但不同内容' },
      }),
    ).rejects.toEqual(new LocalPilotHealthExamVersionConflictError());
    database.retainedCountOverride = undefined;

    const target = { examId: CORRECTION_ID, expectedVersion: correction.version };
    await expect(repository.discardDraft({ ...target, principal: HUSBAND })).rejects.toEqual(
      new LocalPilotHealthExamAuthorityError(),
    );
    await expect(repository.confirmDraft({ ...target, principal: CAREGIVER })).rejects.toEqual(
      new LocalPilotHealthExamAuthorityError(),
    );
    const confirmed = await repository.confirmDraft({
      principal: HUSBAND,
      examId: CORRECTION_ID,
      expectedVersion: correction.version,
    });
    expect(confirmed).toMatchObject({ status: 'confirmed', isCurrent: true, version: 2 });
    expect(database.rows[0]).toMatchObject({
      id: EXAM_ID,
      status: 'confirmed',
      version: 2,
      is_current: false,
    });
    await expect(repository.listCurrentConfirmed({ principal: HUSBAND })).resolves.toEqual([
      confirmed,
    ]);
    await expect(
      repository.getConfirmedExact({
        principal: HUSBAND,
        examId: EXAM_ID,
        version: root.version,
      }),
    ).resolves.toMatchObject({ examId: EXAM_ID, status: 'confirmed', isCurrent: false });
    await expect(
      repository.deleteExam({
        principal: WIFE,
        examId: EXAM_ID,
        expectedVersion: root.version,
      }),
    ).rejects.toEqual(new LocalPilotHealthExamLineageError());
  });

  it('rejects semantically empty correction creation, update, and confirmation', async () => {
    const database = new HealthExamLineageDatabase();
    const { protector, repository } = healthHarness(database);
    const rootDraft = await repository.createDraft({
      principal: HUSBAND,
      examId: EXAM_ID,
      exam: EXAM,
      source: { filename: '体检.png', mediaType: 'image/png', bytes: pngSource(80) },
    });
    const root = await repository.confirmDraft({
      principal: WIFE,
      examId: EXAM_ID,
      expectedVersion: rootDraft.version,
    });
    await expect(
      repository.createCorrectionDraft({
        principal: HUSBAND,
        examId: CORRECTION_ID,
        correctsExamId: EXAM_ID,
        expectedVersion: root.version,
        exam: EXAM,
      }),
    ).rejects.toEqual(new LocalPilotHealthExamLineageError());
    const correction = await repository.createCorrectionDraft({
      principal: HUSBAND,
      examId: CORRECTION_ID,
      correctsExamId: EXAM_ID,
      expectedVersion: root.version,
      exam: { ...EXAM, assessment: '有效修正' },
    });
    await expect(
      repository.updateDraft({
        principal: HUSBAND,
        examId: CORRECTION_ID,
        expectedVersion: correction.version,
        exam: EXAM,
      }),
    ).rejects.toEqual(new LocalPilotHealthExamLineageError());

    const rootRow = database.rows.find(({ id }) => id === EXAM_ID);
    const correctionRow = database.rows.find(({ id }) => id === CORRECTION_ID);
    if (rootRow === undefined || correctionRow === undefined)
      throw new Error('expected lineage rows');
    correctionRow.report_ciphertext = Buffer.from(
      await protector.protectString(
        await protector.revealString(rootRow.report_ciphertext, {
          purpose: 'local-pilot-health-exam:v1',
          householdId: HOUSEHOLD_ID,
          recordId: EXAM_ID,
          fieldName: 'exam',
        }),
        {
          purpose: 'local-pilot-health-exam:v1',
          householdId: HOUSEHOLD_ID,
          recordId: CORRECTION_ID,
          fieldName: 'exam',
        },
      ),
    );
    correctionRow.source_fingerprint = rootRow.source_fingerprint;
    await expect(
      repository.confirmDraft({
        principal: WIFE,
        examId: CORRECTION_ID,
        expectedVersion: correction.version,
      }),
    ).rejects.toEqual(new LocalPilotHealthExamLineageError());
    expect(rootRow).toMatchObject({ status: 'confirmed', is_current: true, version: 2 });
  });

  it('keeps a discarded attempt and confirms a later non-adjacent revision', async () => {
    const database = new HealthExamLineageDatabase();
    const { repository } = healthHarness(database);
    const rootDraft = await repository.createDraft({
      principal: HUSBAND,
      examId: EXAM_ID,
      exam: EXAM,
      source: { filename: '体检.png', mediaType: 'image/png', bytes: pngSource(80) },
    });
    const root = await repository.confirmDraft({
      principal: WIFE,
      examId: EXAM_ID,
      expectedVersion: rootDraft.version,
    });
    const abandoned = await repository.createCorrectionDraft({
      principal: HUSBAND,
      examId: CORRECTION_ID,
      correctsExamId: EXAM_ID,
      expectedVersion: root.version,
      exam: { ...EXAM, assessment: '第一次修正尝试' },
    });
    await expect(
      repository.deleteExam({
        principal: WIFE,
        examId: CORRECTION_ID,
        expectedVersion: abandoned.version,
      }),
    ).rejects.toEqual(new LocalPilotHealthExamLineageError());
    await expect(
      repository.discardDraft({
        principal: WIFE,
        examId: CORRECTION_ID,
        expectedVersion: abandoned.version,
      }),
    ).resolves.toMatchObject({ status: 'superseded', revisionNumber: 2, isCurrent: false });

    const retry = await repository.createCorrectionDraft({
      principal: WIFE,
      examId: RETRY_CORRECTION_ID,
      correctsExamId: EXAM_ID,
      expectedVersion: root.version,
      exam: { ...EXAM, assessment: '第二次修正尝试' },
    });
    expect(retry).toMatchObject({
      lineageRootId: EXAM_ID,
      correctsId: EXAM_ID,
      revisionNumber: 3,
      status: 'draft',
      isCurrent: false,
    });
    await expect(
      repository.confirmDraft({
        principal: WIFE,
        examId: RETRY_CORRECTION_ID,
        expectedVersion: retry.version,
      }),
    ).resolves.toMatchObject({ revisionNumber: 3, status: 'confirmed', isCurrent: true });
    expect(database.rows.find(({ id }) => id === CORRECTION_ID)).toMatchObject({
      status: 'superseded',
      revision_number: 2,
      retirement_reason: 'discarded_draft',
    });
    await expect(
      repository.deleteExam({
        principal: WIFE,
        examId: CORRECTION_ID,
        expectedVersion: abandoned.version + 1,
      }),
    ).resolves.toBeUndefined();
    expect(database.rows.some(({ id }) => id === CORRECTION_ID)).toBe(false);
  });

  it('may reuse a deleted trailing abandoned revision', async () => {
    const database = new HealthExamLineageDatabase();
    const { repository } = healthHarness(database);
    const rootDraft = await repository.createDraft({
      principal: HUSBAND,
      examId: EXAM_ID,
      exam: EXAM,
      source: { filename: '体检.png', mediaType: 'image/png', bytes: pngSource(80) },
    });
    const root = await repository.confirmDraft({
      principal: WIFE,
      examId: EXAM_ID,
      expectedVersion: rootDraft.version,
    });
    const abandoned = await repository.createCorrectionDraft({
      principal: HUSBAND,
      examId: CORRECTION_ID,
      correctsExamId: EXAM_ID,
      expectedVersion: root.version,
      exam: { ...EXAM, assessment: '将被永久删除的修正尝试' },
    });
    const discarded = await repository.discardDraft({
      principal: WIFE,
      examId: CORRECTION_ID,
      expectedVersion: abandoned.version,
    });
    await repository.deleteExam({
      principal: WIFE,
      examId: CORRECTION_ID,
      expectedVersion: discarded.version,
    });

    await expect(
      repository.createCorrectionDraft({
        principal: WIFE,
        examId: RETRY_CORRECTION_ID,
        correctsExamId: EXAM_ID,
        expectedVersion: root.version,
        exam: { ...EXAM, assessment: '删除尾部尝试后的新修正' },
      }),
    ).resolves.toMatchObject({ revisionNumber: 2, status: 'draft', isCurrent: false });
  });
});

function healthHarness(database: Queryable) {
  const transactionPort = new LocalPilotPrincipalTransactionPort(
    new MemoryPrincipalPort(database),
    COORDINATES,
  );
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'health-key-1',
    fingerprintKeyId: 'health-key-1',
    keys: [{ keyId: 'health-key-1', masterKey: Buffer.alloc(32, 23) }],
  });
  const repository = new PgLocalPilotHealthExamRepository({
    transactionPort,
    fieldProtector: protector,
  });
  return { protector, repository };
}

type HealthMemoryRow = {
  household_id: string;
  id: string;
  lineage_root_id: string;
  corrects_id: string | null;
  revision_number: number;
  is_current: boolean;
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  report_ciphertext: Buffer;
  source_media_type: 'application/pdf' | 'image/jpeg' | 'image/png';
  source_byte_size: number;
  source_fingerprint: string;
  source_ciphertext: Buffer;
  created_at: Date;
  updated_at: Date;
  confirmed_by_member_id: string | null;
  confirmed_at: Date | null;
  retirement_reason: 'discarded_draft' | 'deactivated_confirmed' | null;
  retired_at: Date | null;
  retired_by_member_id: string | null;
};

class HealthExamLineageDatabase implements Queryable {
  readonly rows: HealthMemoryRow[] = [];
  readonly queries: string[] = [];
  readonly now = new Date('2026-09-08T03:00:00.000Z');
  retainedCountOverride: number | undefined;

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.queries.push(text);
    if (text.includes('AS contract_ok')) {
      return result([{ contract_ok: true }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_households')) {
      return result([{ id: HOUSEHOLD_ID }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_members')) {
      const member = memberAuthority.get(String(values?.[1]));
      return result(member ? [member] : []) as unknown as QueryResult<R>;
    }
    if (isReportSourceLookup(text)) {
      return result(
        inlineReportSourceRows(this.rows, 'child_health_exam', values),
      ) as unknown as QueryResult<R>;
    }
    if (text.includes('count(*)::integer AS retained_count')) {
      return result([
        { retained_count: this.retainedCountOverride ?? this.rows.length },
      ]) as unknown as QueryResult<R>;
    }
    if (text.includes('max(revision_number)::integer AS max_revision')) {
      const householdId = String(values?.[0]);
      const lineageRootId = String(values?.[1]);
      const maximum = this.rows
        .filter((row) => row.household_id === householdId && row.lineage_root_id === lineageRootId)
        .reduce((value, row) => Math.max(value, row.revision_number), 0);
      return result([
        { max_revision: maximum === 0 ? null : maximum },
      ]) as unknown as QueryResult<R>;
    }
    if (text.includes('SELECT EXISTS (') && text.includes('corrects_id = $2')) {
      const hasChild = this.rows.some(
        (row) =>
          row.household_id === String(values?.[0]) && row.corrects_id === String(values?.[1]),
      );
      return result([{ has_child: hasChild }]) as unknown as QueryResult<R>;
    }
    if (text.includes('INSERT INTO local_pilot_asq3_reports')) {
      const correction = text.includes('VALUES ($1, $2, $3, $4, $5');
      const id = String(values?.[1]);
      if (this.rows.some((row) => row.id === id)) return result<R>([]);
      const row: HealthMemoryRow = {
        household_id: String(values?.[0]),
        id,
        lineage_root_id: correction ? String(values?.[2]) : id,
        corrects_id: correction ? String(values?.[3]) : null,
        revision_number: correction ? Number(values?.[4]) : 1,
        is_current: false,
        version: 1,
        status: 'draft',
        report_ciphertext: Buffer.from(values?.[correction ? 5 : 2] as Uint8Array),
        source_media_type: values?.[correction ? 6 : 3] as HealthMemoryRow['source_media_type'],
        source_byte_size: Number(values?.[correction ? 7 : 4]),
        source_fingerprint: String(values?.[correction ? 8 : 5]),
        source_ciphertext: Buffer.from(values?.[correction ? 9 : 6] as Uint8Array),
        created_at: new Date(this.now),
        updated_at: new Date(this.now),
        confirmed_by_member_id: null,
        confirmed_at: null,
        retirement_reason: null,
        retired_at: null,
        retired_by_member_id: null,
      };
      this.rows.push(row);
      return result([withoutHealthSource(row)]) as unknown as QueryResult<R>;
    }
    if (text.includes('SET is_current = false') && text.includes("status = 'confirmed'")) {
      const row = this.rows.find(
        (candidate) =>
          candidate.household_id === String(values?.[0]) &&
          candidate.id === String(values?.[1]) &&
          candidate.status === 'confirmed' &&
          candidate.is_current,
      );
      if (row === undefined) return result<R>([]);
      row.is_current = false;
      return result([{ id: row.id }]) as unknown as QueryResult<R>;
    }
    if (text.includes("status = 'superseded'") && text.includes('retirement_reason = $5')) {
      const row = this.mutableTarget(values, 'draft');
      if (row === undefined) return result<R>([]);
      row.version += 1;
      row.status = 'superseded';
      row.is_current = false;
      row.retirement_reason = 'discarded_draft';
      row.retired_by_member_id = String(values?.[3]);
      row.retired_at = new Date(this.now);
      row.updated_at = new Date(this.now);
      return result([withoutHealthSource(row)]) as unknown as QueryResult<R>;
    }
    if (text.includes("status = 'confirmed'") && text.includes('confirmed_by_member_id = $4')) {
      const row = this.mutableTarget(values, 'draft');
      if (row === undefined) return result<R>([]);
      row.version += 1;
      row.status = 'confirmed';
      row.is_current = true;
      row.confirmed_by_member_id = String(values?.[3]);
      row.confirmed_at = new Date(this.now);
      return result([withoutHealthSource(row)]) as unknown as QueryResult<R>;
    }
    if (text.includes('DELETE FROM local_pilot_asq3_reports')) {
      const index = this.rows.findIndex(
        (row) =>
          row.household_id === String(values?.[0]) &&
          row.id === String(values?.[1]) &&
          row.version === Number(values?.[2]),
      );
      if (index < 0) return result<R>([]);
      const [deleted] = this.rows.splice(index, 1);
      return result(
        deleted === undefined ? [] : [{ id: deleted.id, version: deleted.version }],
      ) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_asq3_reports')) {
      const householdId = String(values?.[0]);
      const candidateId = values?.[1];
      const id =
        typeof candidateId === 'string' && candidateId !== 'child_health_exam'
          ? candidateId
          : undefined;
      const rows = this.rows
        .filter(
          (row) =>
            row.household_id === householdId &&
            (id === undefined || row.id === id) &&
            (!text.includes("status = 'confirmed' AND is_current = true") ||
              (row.status === 'confirmed' && row.is_current)),
        )
        .sort((left, right) => right.id.localeCompare(left.id))
        .map(withoutHealthSource);
      return result(rows) as unknown as QueryResult<R>;
    }
    throw new Error(`Unexpected health-exam lineage SQL: ${text}`);
  }

  private mutableTarget(values: readonly unknown[] | undefined, status: HealthMemoryRow['status']) {
    return this.rows.find(
      (row) =>
        row.household_id === String(values?.[0]) &&
        row.id === String(values?.[1]) &&
        row.version === Number(values?.[2]) &&
        row.status === status,
    );
  }
}

function withoutHealthSource(row: HealthMemoryRow) {
  const value: Partial<HealthMemoryRow> = { ...row };
  Reflect.deleteProperty(value, 'source_ciphertext');
  return value;
}

class HealthExamDeletionDatabase implements Queryable {
  deleted = false;
  deleteSql = '';

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    if (text.includes('AS contract_ok')) {
      return result([{ contract_ok: true }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_households')) {
      return result([{ id: HOUSEHOLD_ID }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_members')) {
      const member = memberAuthority.get(String(values?.[1]));
      return result(member ? [member] : []) as unknown as QueryResult<R>;
    }
    if (text.includes('SELECT household_id, id, lineage_root_id, corrects_id')) {
      return (this.deleted
        ? result<R>([])
        : result([
            {
              household_id: HOUSEHOLD_ID,
              id: EXAM_ID,
              lineage_root_id: EXAM_ID,
              corrects_id: null,
              revision_number: 1,
              is_current: false,
              version: 1,
              status: 'draft',
              report_ciphertext: fakePaf2(),
              source_media_type: 'image/png',
              source_byte_size: 8,
              source_fingerprint: 'a'.repeat(64),
              created_at: new Date('2026-09-08T03:00:00.000Z'),
              updated_at: new Date('2026-09-08T03:00:00.000Z'),
              confirmed_by_member_id: null,
              confirmed_at: null,
              retirement_reason: null,
              retired_at: null,
              retired_by_member_id: null,
            },
          ])) as unknown as QueryResult<R>;
    }
    if (text.includes('SELECT EXISTS (') && text.includes('corrects_id = $2')) {
      return result([{ has_child: false }]) as unknown as QueryResult<R>;
    }
    if (text.includes('DELETE FROM local_pilot_asq3_reports')) {
      this.deleteSql = text;
      if (
        this.deleted ||
        values?.[0] !== HOUSEHOLD_ID ||
        values?.[1] !== EXAM_ID ||
        values?.[2] !== 1 ||
        values?.[3] !== 'child_health_exam' ||
        values?.[4] !== 'child-health-exam/v1'
      ) {
        return result<R>([]);
      }
      this.deleted = true;
      return result([{ id: EXAM_ID, version: 1 }]) as unknown as QueryResult<R>;
    }
    throw new Error('Unexpected health-exam deletion SQL');
  }
}

class MemoryPrincipalPort implements IsolatedPrincipalTransactionPort {
  readonly connectionDisposition = 'destroy' as const;

  constructor(private readonly database: Queryable) {}

  async withPrincipalTransaction<T>(
    _scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
  ): Promise<T> {
    return await operation(this.database);
  }
}

function fakePaf2(): Buffer {
  return Buffer.concat([Buffer.from('PAF2\x01k', 'binary'), Buffer.alloc(28)]);
}

function pngSource(byteLength: number): Buffer {
  const value = Buffer.alloc(byteLength, 0x41);
  value.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return value;
}

function result<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
  return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
}
