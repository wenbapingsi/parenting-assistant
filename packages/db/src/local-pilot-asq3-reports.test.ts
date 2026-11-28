import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';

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
  LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS,
  LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
  LocalPilotAsq3ReportAuthorityError,
  LocalPilotAsq3ReportCapacityError,
  LocalPilotAsq3ReportLineageError,
  LocalPilotAsq3ReportNotFoundError,
  LocalPilotAsq3ReportPersistenceError,
  LocalPilotAsq3ReportValidationError,
  LocalPilotAsq3ReportVersionConflictError,
  PgLocalPilotAsq3ReportRepository,
  type LocalPilotAsq3ReportData,
  type UpdateLocalPilotAsq3ReportDraftInput,
} from './local-pilot-asq3-reports.js';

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
const memberAuthority = new Map<string, { role: string; system_admin: boolean }>([
  [WIFE.memberId, { role: 'primary_guardian', system_admin: false }],
  [HUSBAND.memberId, { role: 'co_guardian', system_admin: true }],
  [CAREGIVER.memberId, { role: 'caregiver', system_admin: false }],
]);

const REPORT_ID = '00000000-0000-7000-8000-000000000101';
const SECOND_REPORT_ID = '00000000-0000-7000-8000-000000000102';
const THIRD_REPORT_ID = '00000000-0000-7000-8000-000000000103';
const REPORT = Object.freeze({
  questionnaireIntervalMonths: 12,
  assessmentDate: '2025-05-20',
  domains: Object.freeze({
    communication: Object.freeze({ score: 47.5, result: 'on_schedule' as const }),
    grossMotor: Object.freeze({ score: 35, result: 'monitoring' as const }),
    fineMotor: Object.freeze({ score: 25, result: 'below_cutoff' as const }),
    problemSolving: Object.freeze({ score: 42.25, result: 'on_schedule' as const }),
    personalSocial: Object.freeze({ score: 40, result: 'monitoring' as const }),
  }),
  notes: ' 已与原报告逐项核对 ',
}) satisfies LocalPilotAsq3ReportData;

describe('PgLocalPilotAsq3ReportRepository', () => {
  it('stores a protected report and multi-chunk PASQ1 source, then reveals the exact bytes', async () => {
    const harness = repositoryHarness();
    const source = pdfSource(512 * 1024 + 37);
    const created = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: ' 宝宝 ASQ-3 12月龄.pdf ', mediaType: 'application/pdf', bytes: source },
    });

    expect(created).toMatchObject({
      reportId: REPORT_ID,
      version: 1,
      status: 'draft',
      report: {
        questionnaireIntervalMonths: 12,
        notes: '已与原报告逐项核对',
      },
      source: {
        filename: '宝宝 ASQ-3 12月龄.pdf',
        mediaType: 'application/pdf',
        byteSize: source.byteLength,
      },
    });
    const stored = harness.database.rows[0];
    expect(stored?.report_ciphertext.subarray(0, 4).toString('ascii')).toBe('PAF2');
    expect(stored?.report_ciphertext.includes(Buffer.from('逐项核对'))).toBe(false);
    expect(stored?.source_ciphertext.subarray(0, 5).toString('ascii')).toBe('PASQ1');
    expect(stored?.source_ciphertext[5]).toBe(2);
    expect(stored?.source_ciphertext.includes(Buffer.from('%PDF-'))).toBe(false);

    await expect(harness.repository.list({ principal: WIFE })).resolves.toEqual([created]);
    const revealed = await harness.repository.getSource({
      principal: WIFE,
      reportId: REPORT_ID,
    });
    expect(revealed).toMatchObject({
      reportId: REPORT_ID,
      version: 1,
      filename: '宝宝 ASQ-3 12月龄.pdf',
      mediaType: 'application/pdf',
      byteSize: source.byteLength,
    });
    expect(Buffer.from(revealed.bytes)).toEqual(source);
  });

  it('keeps same-stage reassessments as independent reports and permits an exact create replay', async () => {
    const harness = repositoryHarness();
    const source = pngSource();
    const firstInput = {
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'first.png', mediaType: 'image/png' as const, bytes: source },
    };
    const first = await harness.repository.createDraft(firstInput);
    await expect(harness.repository.createDraft(firstInput)).resolves.toEqual(first);
    await harness.repository.createDraft({
      ...firstInput,
      reportId: SECOND_REPORT_ID,
      report: { ...REPORT, assessmentDate: '2025-05-27' },
      source: { ...firstInput.source, filename: 'retest.png' },
    });

    const listed = await harness.repository.list({ principal: WIFE });
    expect(listed).toHaveLength(2);
    expect(listed.map(({ report }) => report.questionnaireIntervalMonths)).toEqual([12, 12]);
    expect(new Set(listed.map(({ reportId }) => reportId))).toEqual(
      new Set([REPORT_ID, SECOND_REPORT_ID]),
    );

    await expect(
      harness.repository.createDraft({
        ...firstInput,
        report: { ...REPORT, assessmentDate: '2025-05-21' },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());
  });

  it('caps retained reports while allowing an exact existing-ID replay at capacity', async () => {
    const harness = repositoryHarness();
    const source = pngSource();
    const firstInput = {
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'first.png', mediaType: 'image/png' as const, bytes: source },
    };
    const first = await harness.repository.createDraft(firstInput);
    const householdLockIndex = harness.database.queries.findIndex((sql) =>
      sql.includes('FOR UPDATE OF household'),
    );
    const firstCountIndex = harness.database.queries.findIndex((sql) =>
      sql.includes('count(*)::integer AS retained_count'),
    );
    expect(householdLockIndex).toBeGreaterThan(-1);
    expect(firstCountIndex).toBeGreaterThan(householdLockIndex);

    harness.database.retainedCountOverride = LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS;
    await expect(
      harness.repository.createDraft({
        ...firstInput,
        reportId: SECOND_REPORT_ID,
        source: { ...firstInput.source, filename: 'new.png' },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportCapacityError());
    const countCallsAtCapacity = harness.database.queries.filter((sql) =>
      sql.includes('count(*)::integer AS retained_count'),
    ).length;

    await expect(harness.repository.createDraft(firstInput)).resolves.toEqual(first);
    expect(
      harness.database.queries.filter((sql) => sql.includes('count(*)::integer AS retained_count')),
    ).toHaveLength(countCallsAtCapacity);
    await expect(
      harness.repository.createDraft({
        ...firstInput,
        report: { ...REPORT, assessmentDate: '2025-05-21' },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());
    expect(harness.database.rows).toHaveLength(1);
  });

  it('atomically replaces a draft report and source without consuming retained capacity', async () => {
    const harness = repositoryHarness();
    const originalSource = pngSource();
    const created = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: originalSource },
    });
    const storedBefore = harness.database.rows[0];
    if (storedBefore === undefined) throw new Error('expected stored ASQ-3 report');
    const originalReportCiphertext = Buffer.from(storedBefore.report_ciphertext);
    const originalSourceCiphertext = Buffer.from(storedBefore.source_ciphertext);
    const countCallsBefore = harness.database.queries.filter((sql) =>
      sql.includes('count(*)::integer AS retained_count'),
    ).length;
    harness.database.retainedCountOverride = LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS;

    const replacementSource = pdfSource(512 * 1024 + 19);
    const updateInput = {
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: created.version,
      report: {
        ...REPORT,
        assessmentDate: '2025-05-27',
        notes: ' 已重新对照原件核对 ',
      },
      source: {
        filename: ' replacement.pdf ',
        mediaType: 'application/pdf' as const,
        bytes: replacementSource,
      },
    };
    const updated = await harness.repository.updateDraft(updateInput);

    expect(updated).toMatchObject({
      reportId: REPORT_ID,
      version: 2,
      status: 'draft',
      report: { assessmentDate: '2025-05-27', notes: '已重新对照原件核对' },
      source: {
        filename: 'replacement.pdf',
        mediaType: 'application/pdf',
        byteSize: replacementSource.byteLength,
      },
      createdAt: created.createdAt,
    });
    expect(harness.database.rows).toHaveLength(1);
    expect(
      harness.database.queries.filter((sql) => sql.includes('count(*)::integer AS retained_count')),
    ).toHaveLength(countCallsBefore);
    expect(storedBefore.report_ciphertext).not.toEqual(originalReportCiphertext);
    expect(storedBefore.source_ciphertext).not.toEqual(originalSourceCiphertext);
    expect(storedBefore.report_ciphertext.includes(Buffer.from('重新对照'))).toBe(false);
    expect(storedBefore.source_ciphertext.includes(Buffer.from('%PDF-'))).toBe(false);

    const revealed = await harness.repository.getSource({
      principal: HUSBAND,
      reportId: REPORT_ID,
    });
    expect(revealed).toMatchObject({
      reportId: REPORT_ID,
      version: 2,
      filename: 'replacement.pdf',
      mediaType: 'application/pdf',
      byteSize: replacementSource.byteLength,
    });
    expect(Buffer.from(revealed.bytes)).toEqual(replacementSource);
  });

  it('updates a draft report while preserving the exact retained source when source is omitted', async () => {
    const harness = repositoryHarness();
    const originalSource = pngSource(512 * 1024 + 13);
    const created = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: originalSource },
    });
    const stored = harness.database.rows[0];
    if (stored === undefined) throw new Error('expected stored ASQ-3 report');
    const sourceCiphertext = stored.source_ciphertext;
    const sourceFingerprint = stored.source_fingerprint;
    const reportCiphertext = Buffer.from(stored.report_ciphertext);
    const updateInput = {
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: created.version,
      report: { ...REPORT, assessmentDate: '2025-05-27', notes: '仅修正结构化字段' },
    };

    const updated = await harness.repository.updateDraft(updateInput);

    expect(updated).toMatchObject({
      version: 2,
      status: 'draft',
      report: { assessmentDate: '2025-05-27', notes: '仅修正结构化字段' },
      source: {
        filename: 'original.png',
        mediaType: 'image/png',
        byteSize: originalSource.byteLength,
      },
    });
    expect(stored.report_ciphertext).not.toEqual(reportCiphertext);
    expect(stored.source_ciphertext).toBe(sourceCiphertext);
    expect(stored.source_fingerprint).toBe(sourceFingerprint);
    expect(stored.source_media_type).toBe('image/png');
    expect(stored.source_byte_size).toBe(originalSource.byteLength);
    const reportOnlyUpdates = () =>
      harness.database.queries.filter(
        (sql) =>
          sql.includes('SET version = version + 1, report_ciphertext = $4') &&
          !sql.includes('source_media_type = $5'),
      ).length;
    expect(reportOnlyUpdates()).toBe(1);

    await expect(harness.repository.updateDraft(updateInput)).rejects.toEqual(
      new LocalPilotAsq3ReportVersionConflictError(),
    );
    expect(reportOnlyUpdates()).toBe(1);
    await expect(
      harness.repository.updateDraft({
        ...updateInput,
        report: { ...updateInput.report, notes: '冲突的重试' },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());

    const revealed = await harness.repository.getSource({
      principal: HUSBAND,
      reportId: REPORT_ID,
    });
    expect(revealed.filename).toBe('original.png');
    expect(Buffer.from(revealed.bytes)).toEqual(originalSource);

    const scopesBeforeInvalid = harness.port.scopes.length;
    await expect(
      harness.repository.updateDraft({
        ...updateInput,
        source: undefined,
      } as unknown as UpdateLocalPilotAsq3ReportDraftInput),
    ).rejects.toEqual(new LocalPilotAsq3ReportValidationError());
    expect(harness.port.scopes).toHaveLength(scopesBeforeInvalid);
  });

  it('creates and confirms a linear correction while retaining exact historical reads', async () => {
    const harness = repositoryHarness();
    const source = pngSource(512 * 1024 + 13);
    const rootDraft = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: source },
    });
    const root = await harness.repository.confirmDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: rootDraft.version,
    });
    expect(root).toMatchObject({
      lineageRootId: REPORT_ID,
      revisionNumber: 1,
      isCurrent: true,
      changedFields: [],
      sourceChanged: false,
    });
    const rootSourceCiphertext = Buffer.from(harness.database.rows[0]?.source_ciphertext ?? []);

    const correctionInput = {
      principal: HUSBAND,
      reportId: SECOND_REPORT_ID,
      correctsReportId: REPORT_ID,
      expectedVersion: root.version,
      report: {
        ...REPORT,
        domains: {
          ...REPORT.domains,
          communication: { score: 50, result: 'above_cutoff' },
        },
        notes: '复核后修正',
      },
    } as const;
    const firstCorrectionQuery = harness.database.queries.length;
    const correction = await harness.repository.createCorrectionDraft(correctionInput);
    expect(correction).toMatchObject({
      reportId: SECOND_REPORT_ID,
      lineageRootId: REPORT_ID,
      correctsId: REPORT_ID,
      revisionNumber: 2,
      isCurrent: false,
      version: 1,
      status: 'draft',
      changedFields: ['domains.communication.score', 'domains.communication.result', 'notes'],
      sourceChanged: false,
    });
    harness.database.retainedCountOverride = LOCAL_PILOT_ASQ3_MAX_RETAINED_REPORTS;
    await expect(harness.repository.createCorrectionDraft(correctionInput)).resolves.toEqual(
      correction,
    );
    const correctionQueries = harness.database.queries.slice(firstCorrectionQuery);
    const lock = correctionQueries.findIndex((sql) => sql.includes('FOR UPDATE'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(correctionQueries.findIndex(isReportSourceLookup)).toBeGreaterThan(lock);
    expect(correctionQueries.filter(isReportSourceLookup)).toHaveLength(1);
    await expect(
      harness.repository.createCorrectionDraft({
        ...correctionInput,
        report: { ...correctionInput.report, notes: '同一键但不同内容' },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());
    harness.database.retainedCountOverride = undefined;
    expect(harness.database.rows[1]?.source_ciphertext).not.toEqual(rootSourceCiphertext);
    const inherited = await harness.repository.getSource({
      principal: WIFE,
      reportId: SECOND_REPORT_ID,
    });
    expect(Buffer.from(inherited.bytes)).toEqual(source);
    await expect(harness.repository.listCurrentConfirmed({ principal: WIFE })).resolves.toEqual([
      root,
    ]);

    const confirmedCorrection = await harness.repository.confirmDraft({
      principal: WIFE,
      reportId: SECOND_REPORT_ID,
      expectedVersion: correction.version,
    });
    expect(confirmedCorrection).toMatchObject({
      reportId: SECOND_REPORT_ID,
      lineageRootId: REPORT_ID,
      correctsId: REPORT_ID,
      revisionNumber: 2,
      isCurrent: true,
      version: 2,
      status: 'confirmed',
    });
    expect(harness.database.rows[0]).toMatchObject({
      id: REPORT_ID,
      status: 'confirmed',
      version: 2,
      is_current: false,
    });
    await expect(
      harness.repository.getConfirmedExact({
        principal: HUSBAND,
        reportId: REPORT_ID,
        version: root.version,
      }),
    ).resolves.toMatchObject({ reportId: REPORT_ID, isCurrent: false, status: 'confirmed' });
    await expect(harness.repository.listCurrentConfirmed({ principal: HUSBAND })).resolves.toEqual([
      confirmedCorrection,
    ]);
    await expect(
      harness.repository.deleteReport({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: root.version,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportLineageError());
    await expect(
      harness.repository.deleteReport({
        principal: WIFE,
        reportId: SECOND_REPORT_ID,
        expectedVersion: confirmedCorrection.version,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportLineageError());
  });

  it('rejects semantically empty correction creation, update, and confirmation', async () => {
    const harness = repositoryHarness();
    const source = pngSource();
    const rootDraft = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: source },
    });
    const root = await harness.repository.confirmDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: rootDraft.version,
    });
    await expect(
      harness.repository.createCorrectionDraft({
        principal: HUSBAND,
        reportId: SECOND_REPORT_ID,
        correctsReportId: REPORT_ID,
        expectedVersion: root.version,
        report: REPORT,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportLineageError());

    const correction = await harness.repository.createCorrectionDraft({
      principal: HUSBAND,
      reportId: SECOND_REPORT_ID,
      correctsReportId: REPORT_ID,
      expectedVersion: root.version,
      report: { ...REPORT, notes: '有效修正' },
    });
    await expect(
      harness.repository.updateDraft({
        principal: HUSBAND,
        reportId: SECOND_REPORT_ID,
        expectedVersion: correction.version,
        report: REPORT,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportLineageError());

    const correctionRow = harness.database.rows.find(({ id }) => id === SECOND_REPORT_ID);
    const rootRow = harness.database.rows.find(({ id }) => id === REPORT_ID);
    if (correctionRow === undefined || rootRow === undefined)
      throw new Error('expected lineage rows');
    correctionRow.report_ciphertext = Buffer.from(
      await harness.protector.protectString(
        await harness.protector.revealString(rootRow.report_ciphertext, {
          purpose: 'local-pilot-asq3-report:v1',
          householdId: HOUSEHOLD_ID,
          recordId: REPORT_ID,
          fieldName: 'report',
        }),
        {
          purpose: 'local-pilot-asq3-report:v1',
          householdId: HOUSEHOLD_ID,
          recordId: SECOND_REPORT_ID,
          fieldName: 'report',
        },
      ),
    );
    correctionRow.source_fingerprint = rootRow.source_fingerprint;
    await expect(
      harness.repository.confirmDraft({
        principal: WIFE,
        reportId: SECOND_REPORT_ID,
        expectedVersion: correction.version,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportLineageError());
    expect(rootRow).toMatchObject({ status: 'confirmed', is_current: true, version: 2 });
  });

  it('retains a discarded correction attempt and allocates the next lineage revision', async () => {
    const harness = repositoryHarness();
    const rootDraft = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: pngSource() },
    });
    const root = await harness.repository.confirmDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: rootDraft.version,
    });
    const abandoned = await harness.repository.createCorrectionDraft({
      principal: HUSBAND,
      reportId: SECOND_REPORT_ID,
      correctsReportId: REPORT_ID,
      expectedVersion: root.version,
      report: { ...REPORT, notes: '第一次修正尝试' },
    });
    await expect(
      harness.repository.deleteReport({
        principal: WIFE,
        reportId: SECOND_REPORT_ID,
        expectedVersion: abandoned.version,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportLineageError());
    await expect(
      harness.repository.discardDraft({
        principal: WIFE,
        reportId: SECOND_REPORT_ID,
        expectedVersion: abandoned.version,
      }),
    ).resolves.toMatchObject({ status: 'superseded', revisionNumber: 2, isCurrent: false });

    const retry = await harness.repository.createCorrectionDraft({
      principal: WIFE,
      reportId: THIRD_REPORT_ID,
      correctsReportId: REPORT_ID,
      expectedVersion: root.version,
      report: { ...REPORT, notes: '第二次修正尝试' },
    });
    expect(retry).toMatchObject({
      lineageRootId: REPORT_ID,
      correctsId: REPORT_ID,
      revisionNumber: 3,
      status: 'draft',
      isCurrent: false,
    });
    await expect(
      harness.repository.confirmDraft({
        principal: WIFE,
        reportId: THIRD_REPORT_ID,
        expectedVersion: retry.version,
      }),
    ).resolves.toMatchObject({ revisionNumber: 3, status: 'confirmed', isCurrent: true });
    expect(harness.database.rows.find(({ id }) => id === SECOND_REPORT_ID)).toMatchObject({
      status: 'superseded',
      revision_number: 2,
      retirement_reason: 'discarded_draft',
    });
    await expect(
      harness.repository.deleteReport({
        principal: WIFE,
        reportId: SECOND_REPORT_ID,
        expectedVersion: abandoned.version + 1,
      }),
    ).resolves.toBeUndefined();
    expect(harness.database.rows.some(({ id }) => id === SECOND_REPORT_ID)).toBe(false);
  });

  it('may reuse a trailing abandoned revision after its explicit permanent deletion', async () => {
    const harness = repositoryHarness();
    const rootDraft = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: pngSource() },
    });
    const root = await harness.repository.confirmDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: rootDraft.version,
    });
    const abandoned = await harness.repository.createCorrectionDraft({
      principal: HUSBAND,
      reportId: SECOND_REPORT_ID,
      correctsReportId: REPORT_ID,
      expectedVersion: root.version,
      report: { ...REPORT, notes: '将被永久删除的修正尝试' },
    });
    const discarded = await harness.repository.discardDraft({
      principal: WIFE,
      reportId: SECOND_REPORT_ID,
      expectedVersion: abandoned.version,
    });
    await harness.repository.deleteReport({
      principal: WIFE,
      reportId: SECOND_REPORT_ID,
      expectedVersion: discarded.version,
    });

    await expect(
      harness.repository.createCorrectionDraft({
        principal: WIFE,
        reportId: THIRD_REPORT_ID,
        correctsReportId: REPORT_ID,
        expectedVersion: root.version,
        report: { ...REPORT, notes: '删除尾部尝试后的新修正' },
      }),
    ).resolves.toMatchObject({ revisionNumber: 2, status: 'draft', isCurrent: false });
  });

  it('makes an exact draft update retry idempotent and rejects changed, stale, or non-draft targets', async () => {
    const harness = repositoryHarness();
    await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: pngSource() },
    });
    const replacementSource = jpegSource();
    const updateInput = {
      principal: HUSBAND,
      reportId: REPORT_ID,
      expectedVersion: 1,
      report: { ...REPORT, assessmentDate: '2025-05-27' },
      source: {
        filename: 'replacement.jpg',
        mediaType: 'image/jpeg' as const,
        bytes: replacementSource,
      },
    };
    const updated = await harness.repository.updateDraft(updateInput);
    const updateCount = () =>
      harness.database.queries.filter((sql) =>
        sql.includes('SET version = version + 1, report_ciphertext = $4'),
      ).length;
    expect(updateCount()).toBe(1);
    await expect(harness.repository.updateDraft(updateInput)).resolves.toEqual(updated);
    expect(updateCount()).toBe(1);

    await expect(
      harness.repository.updateDraft({
        ...updateInput,
        report: { ...updateInput.report, notes: 'changed retry' },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());

    const updatedAgain = await harness.repository.updateDraft({
      ...updateInput,
      expectedVersion: updated.version,
      report: { ...updateInput.report, notes: 'second edit' },
    });
    expect(updatedAgain).toMatchObject({ version: 3, status: 'draft' });
    await expect(harness.repository.updateDraft(updateInput)).rejects.toEqual(
      new LocalPilotAsq3ReportVersionConflictError(),
    );
    await expect(
      harness.repository.updateDraft({ ...updateInput, reportId: SECOND_REPORT_ID }),
    ).rejects.toEqual(new LocalPilotAsq3ReportNotFoundError());

    const confirmed = await harness.repository.confirmDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: updatedAgain.version,
    });
    expect(confirmed).toMatchObject({ version: 4, status: 'confirmed' });
    await expect(
      harness.repository.updateDraft({ ...updateInput, expectedVersion: confirmed.version }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());
    expect(updateCount()).toBe(2);
  });

  it('rejects an invalid draft replacement source before opening a transaction', async () => {
    const harness = repositoryHarness();
    await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: pngSource() },
    });
    const scopesBefore = harness.port.scopes.length;
    const rowBefore = harness.database.rows[0];
    if (rowBefore === undefined) throw new Error('expected stored ASQ-3 report');
    const sourceBefore = Buffer.from(rowBefore.source_ciphertext);

    await expect(
      harness.repository.updateDraft({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 1,
        report: REPORT,
        source: { filename: 'replacement.pdf', mediaType: 'application/pdf', bytes: pngSource() },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportValidationError());
    expect(harness.port.scopes).toHaveLength(scopesBefore);
    expect(rowBefore.version).toBe(1);
    expect(rowBefore.source_ciphertext).toEqual(sourceBefore);
  });

  it('allows both guardians to confirm or deactivate and makes exact retries idempotent', async () => {
    const harness = repositoryHarness();
    await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'report.jpg', mediaType: 'image/jpeg', bytes: jpegSource() },
    });

    await expect(
      harness.repository.confirmDraft({
        principal: CAREGIVER,
        reportId: REPORT_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportAuthorityError());
    const confirmed = await harness.repository.confirmDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      expectedVersion: 1,
    });
    expect(confirmed).toMatchObject({ status: 'confirmed', version: 2 });
    await expect(
      harness.repository.confirmDraft({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 1,
      }),
    ).resolves.toEqual(confirmed);

    await expect(
      harness.repository.deactivateConfirmed({
        principal: CAREGIVER,
        reportId: REPORT_ID,
        expectedVersion: 2,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportAuthorityError());
    const retired = await harness.repository.deactivateConfirmed({
      principal: HUSBAND,
      reportId: REPORT_ID,
      expectedVersion: 2,
    });
    expect(retired).toMatchObject({
      status: 'superseded',
      version: 3,
      retirementReason: 'deactivated_confirmed',
    });
    await expect(
      harness.repository.deactivateConfirmed({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 2,
      }),
    ).resolves.toEqual(retired);
  });

  it('allows caregiver corrections with an uploaded file and keeps retained sources behind the guardian grant', async () => {
    const { repository, database } = repositoryHarness();
    await repository.createDraft({
      principal: CAREGIVER,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'original.png', mediaType: 'image/png', bytes: pngSource() },
    });
    const draft = { reportId: REPORT_ID, expectedVersion: 1 };
    for (const principal of [HUSBAND, CAREGIVER]) {
      await expect(repository.discardDraft({ ...draft, principal })).rejects.toEqual(
        new LocalPilotAsq3ReportAuthorityError(),
      );
      await expect(repository.deleteReport({ ...draft, principal })).rejects.toEqual(
        new LocalPilotAsq3ReportAuthorityError(),
      );
    }
    const confirmed = await repository.confirmDraft({ ...draft, principal: HUSBAND });
    await expect(repository.listCurrentConfirmed({ principal: CAREGIVER })).resolves.toEqual([
      confirmed,
    ]);
    await expect(
      repository.getSource({ reportId: REPORT_ID, principal: CAREGIVER }),
    ).rejects.toEqual(new LocalPilotAsq3ReportAuthorityError());
    const correction = {
      principal: CAREGIVER,
      reportId: SECOND_REPORT_ID,
      correctsReportId: REPORT_ID,
      expectedVersion: confirmed.version,
      report: { ...REPORT, notes: '已依据新原件核对' },
    };
    await expect(repository.createCorrectionDraft(correction)).rejects.toEqual(
      new LocalPilotAsq3ReportAuthorityError(),
    );
    await expect(
      repository.createCorrectionDraft({
        ...correction,
        source: { filename: 'replacement.jpg', mediaType: 'image/jpeg', bytes: jpegSource() },
      }),
    ).resolves.toMatchObject({ status: 'draft', sourceChanged: true });
    expect(database.queries.some(isReportSourceLookup)).toBe(false);
    const retained = await repository.getSource({ principal: HUSBAND, reportId: SECOND_REPORT_ID });
    expect(Buffer.from(retained.bytes)).toEqual(jpegSource());
  });

  it('returns only the exact currently confirmed report for model-context binding', async () => {
    const harness = repositoryHarness();
    await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'report.png', mediaType: 'image/png', bytes: pngSource() },
    });
    await expect(
      harness.repository.getConfirmedExact({ principal: HUSBAND, reportId: REPORT_ID, version: 1 }),
    ).resolves.toBeUndefined();

    const confirmed = await harness.repository.confirmDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: 1,
    });
    await expect(
      harness.repository.getConfirmedExact({
        principal: HUSBAND,
        reportId: REPORT_ID,
        version: confirmed.version,
      }),
    ).resolves.toEqual(confirmed);
    await expect(
      harness.repository.getConfirmedExact({
        principal: WIFE,
        reportId: REPORT_ID,
        version: confirmed.version + 1,
      }),
    ).resolves.toBeUndefined();
    await expect(
      harness.repository.getConfirmedExact({
        principal: WIFE,
        reportId: SECOND_REPORT_ID,
        version: 1,
      }),
    ).resolves.toBeUndefined();

    await harness.repository.deactivateConfirmed({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: confirmed.version,
    });
    await expect(
      harness.repository.getConfirmedExact({
        principal: HUSBAND,
        reportId: REPORT_ID,
        version: confirmed.version,
      }),
    ).resolves.toBeUndefined();
  });

  it('lets only the primary guardian permanently delete an exact report version and removes its source', async () => {
    const harness = repositoryHarness();
    await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'duplicate.png', mediaType: 'image/png', bytes: pngSource() },
    });

    await expect(
      harness.repository.deleteReport({
        principal: HUSBAND,
        reportId: REPORT_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportAuthorityError());
    await expect(
      harness.repository.deleteReport({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 2,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());

    await expect(
      harness.repository.deleteReport({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 1,
      }),
    ).resolves.toBeUndefined();
    await expect(harness.repository.list({ principal: WIFE })).resolves.toEqual([]);
    await expect(
      harness.repository.getSource({ principal: WIFE, reportId: REPORT_ID }),
    ).rejects.toEqual(new LocalPilotAsq3ReportNotFoundError());
    expect(
      harness.database.queries.find((sql) => sql.includes('DELETE FROM local_pilot_asq3_reports')),
    ).not.toContain('status =');
  });

  it('lets the primary guardian discard a draft while rejecting stale, absent, and wrong-state targets', async () => {
    const harness = repositoryHarness();
    await harness.repository.createDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'report.png', mediaType: 'image/png', bytes: pngSource() },
    });

    await expect(
      harness.repository.discardDraft({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 2,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());
    const discarded = await harness.repository.discardDraft({
      principal: WIFE,
      reportId: REPORT_ID,
      expectedVersion: 1,
    });
    expect(discarded).toMatchObject({
      status: 'superseded',
      version: 2,
      retirementReason: 'discarded_draft',
    });
    await expect(
      harness.repository.discardDraft({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 1,
      }),
    ).resolves.toEqual(discarded);
    await expect(
      harness.repository.confirmDraft({
        principal: WIFE,
        reportId: REPORT_ID,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportVersionConflictError());
    await expect(
      harness.repository.getSource({ principal: WIFE, reportId: SECOND_REPORT_ID }),
    ).rejects.toEqual(new LocalPilotAsq3ReportNotFoundError());
  });

  it('rejects unsupported intervals, incomplete domains, mismatched signatures, and oversized files', async () => {
    const harness = repositoryHarness();
    await expect(
      harness.repository.createDraft({
        principal: HUSBAND,
        reportId: REPORT_ID,
        report: {
          ...REPORT,
          questionnaireIntervalMonths: 11,
        } as unknown as LocalPilotAsq3ReportData,
        source: { filename: 'report.pdf', mediaType: 'application/pdf', bytes: pdfSource(16) },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportValidationError());
    await expect(
      harness.repository.createDraft({
        principal: HUSBAND,
        reportId: REPORT_ID,
        report: {
          ...REPORT,
          domains: { communication: REPORT.domains.communication },
        } as unknown as LocalPilotAsq3ReportData,
        source: { filename: 'report.pdf', mediaType: 'application/pdf', bytes: pdfSource(16) },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportValidationError());
    await expect(
      harness.repository.createDraft({
        principal: HUSBAND,
        reportId: REPORT_ID,
        report: REPORT,
        source: { filename: 'report.pdf', mediaType: 'application/pdf', bytes: pngSource() },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportValidationError());
    await expect(
      harness.repository.createDraft({
        principal: HUSBAND,
        reportId: REPORT_ID,
        report: REPORT,
        source: {
          filename: 'report.png',
          mediaType: 'image/png',
          bytes: pngSource(LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES + 1),
        },
      }),
    ).rejects.toEqual(new LocalPilotAsq3ReportValidationError());
    expect(harness.port.scopes).toHaveLength(0);
  });

  it('preserves internal LF notes but rejects every other Unicode control character before DB access', async () => {
    const harness = repositoryHarness();
    const created = await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: { ...REPORT, notes: ' \n第一行\n第二行\n ' },
      source: { filename: 'report.png', mediaType: 'image/png', bytes: pngSource() },
    });
    expect(created.report.notes).toBe('第一行\n第二行');
    const scopesAfterValidCreate = harness.port.scopes.length;

    for (const notes of [
      '第一行\t第二行',
      '第一行\r\n第二行',
      '第一行\0第二行',
      '第一行\u0085第二行',
    ]) {
      await expect(
        harness.repository.createDraft({
          principal: HUSBAND,
          reportId: SECOND_REPORT_ID,
          report: { ...REPORT, notes },
          source: { filename: 'report.png', mediaType: 'image/png', bytes: pngSource() },
        }),
      ).rejects.toEqual(new LocalPilotAsq3ReportValidationError());
    }
    expect(harness.port.scopes).toHaveLength(scopesAfterValidCreate);
    expect(harness.database.rows).toHaveLength(1);
  });

  it('accepts the Node process local calendar day before the matching UTC day begins', async () => {
    const originalTimezone = process.env['TZ'];
    try {
      process.env['TZ'] = 'Asia/Shanghai';
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-09-07T16:30:00.000Z'));
      const harness = repositoryHarness();

      const created = await harness.repository.createDraft({
        principal: HUSBAND,
        reportId: REPORT_ID,
        report: { ...REPORT, assessmentDate: '2026-09-08' },
        source: { filename: 'report.png', mediaType: 'image/png', bytes: pngSource() },
      });

      expect(created.report.assessmentDate).toBe('2026-09-08');
    } finally {
      vi.useRealTimers();
      if (originalTimezone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = originalTimezone;
    }
  });

  it('rejects a report version change between reading metadata and resolving the original', async () => {
    const { database, repository } = repositoryHarness();
    const created = await repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'report.png', mediaType: 'image/png', bytes: pngSource() },
    });
    const stored = database.rows[0]!;
    database.beforeSourceLookup = () => {
      stored.version = created.version + 1;
    };

    await expect(repository.getSource({ principal: WIFE, reportId: REPORT_ID })).rejects.toEqual(
      new LocalPilotAsq3ReportPersistenceError(),
    );
  });

  it('fails closed when PASQ1 framing or its keyed source fingerprint is altered', async () => {
    const harness = repositoryHarness();
    await harness.repository.createDraft({
      principal: HUSBAND,
      reportId: REPORT_ID,
      report: REPORT,
      source: { filename: 'report.png', mediaType: 'image/png', bytes: pngSource() },
    });
    const stored = harness.database.rows[0];
    if (stored === undefined) throw new Error('expected stored ASQ-3 report');
    stored.source_fingerprint = 'f'.repeat(64);
    await expect(
      harness.repository.getSource({ principal: WIFE, reportId: REPORT_ID }),
    ).rejects.toEqual(new LocalPilotAsq3ReportPersistenceError());

    stored.source_ciphertext[0] = 0;
    await expect(
      harness.repository.getSource({ principal: WIFE, reportId: REPORT_ID }),
    ).rejects.toEqual(new LocalPilotAsq3ReportPersistenceError());
  });
});

function repositoryHarness() {
  const database = new MemoryAsq3Database();
  const port = new MemoryPrincipalPort(database);
  const transactionPort = new LocalPilotPrincipalTransactionPort(port, COORDINATES);
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'asq3-key-1',
    fingerprintKeyId: 'asq3-key-1',
    keys: [{ keyId: 'asq3-key-1', masterKey: Buffer.alloc(32, 23) }],
  });
  const repository = new PgLocalPilotAsq3ReportRepository({
    transactionPort,
    fieldProtector: protector,
  });
  return { database, port, protector, repository };
}

type MemoryRow = {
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
  created_by_member_id: string;
  confirmed_by_member_id: string | null;
  retirement_reason: 'discarded_draft' | 'deactivated_confirmed' | null;
  retired_by_member_id: string | null;
  created_at: Date;
  updated_at: Date;
  confirmed_at: Date | null;
  retired_at: Date | null;
};

class MemoryAsq3Database implements Queryable {
  beforeSourceLookup?: () => void;
  readonly rows: MemoryRow[] = [];
  readonly now = new Date('2026-09-08T03:00:00.000Z');
  readonly queries: string[] = [];
  retainedCountOverride: number | undefined;

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.queries.push(text);
    if (text.includes('current_user = session_user')) {
      return result([{ contract_ok: true }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_households')) {
      return result([{ id: values?.[0] }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_members')) {
      const member = memberAuthority.get(String(values?.[1]));
      return result(member ? [member] : []) as unknown as QueryResult<R>;
    }
    if (isReportSourceLookup(text)) {
      this.beforeSourceLookup?.();
      return result(
        inlineReportSourceRows(this.rows, 'asq3_report', values),
      ) as unknown as QueryResult<R>;
    }
    if (text.includes('count(*)::integer AS retained_count')) {
      const householdId = String(values?.[0]);
      const retainedCount =
        this.retainedCountOverride ??
        this.rows.filter((row) => row.household_id === householdId).length;
      return result([{ retained_count: retainedCount }]) as unknown as QueryResult<R>;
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
      const householdId = String(values?.[0]);
      const id = String(values?.[1]);
      if (this.rows.some((row) => row.household_id === householdId && row.id === id)) {
        return result<R>([]);
      }
      const correction = text.includes('VALUES ($1, $2, $3, $4, $5');
      const row: MemoryRow = {
        household_id: householdId,
        id,
        lineage_root_id: correction ? String(values?.[2]) : id,
        corrects_id: correction ? String(values?.[3]) : null,
        revision_number: correction ? Number(values?.[4]) : 1,
        is_current: false,
        version: 1,
        status: 'draft',
        report_ciphertext: Buffer.from(values?.[correction ? 5 : 2] as Uint8Array),
        source_media_type: values?.[correction ? 6 : 3] as MemoryRow['source_media_type'],
        source_byte_size: Number(values?.[correction ? 7 : 4]),
        source_fingerprint: String(values?.[correction ? 8 : 5]),
        source_ciphertext: Buffer.from(values?.[correction ? 9 : 6] as Uint8Array),
        created_by_member_id: String(values?.[correction ? 10 : 7]),
        confirmed_by_member_id: null,
        retirement_reason: null,
        retired_by_member_id: null,
        created_at: new Date(this.now),
        updated_at: new Date(this.now),
        confirmed_at: null,
        retired_at: null,
      };
      this.rows.push(row);
      return result([withoutSource(row)]) as unknown as QueryResult<R>;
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
    if (text.includes('SET version = version + 1, report_ciphertext = $4')) {
      const row = this.mutableTarget(values, 'draft');
      if (row === undefined) return result<R>([]);
      row.version += 1;
      row.report_ciphertext = Buffer.from(values?.[3] as Uint8Array);
      if (text.includes('source_media_type = $5')) {
        row.source_media_type = values?.[4] as MemoryRow['source_media_type'];
        row.source_byte_size = Number(values?.[5]);
        row.source_fingerprint = String(values?.[6]);
        row.source_ciphertext = Buffer.from(values?.[7] as Uint8Array);
      }
      row.updated_at = new Date(this.now);
      return result([withoutSource(row)]) as unknown as QueryResult<R>;
    }
    if (text.includes("status = 'confirmed', confirmed_by_member_id")) {
      const row = this.mutableTarget(values, 'draft');
      if (row === undefined) return result<R>([]);
      row.version += 1;
      row.status = 'confirmed';
      row.is_current = true;
      row.confirmed_by_member_id = String(values?.[3]);
      row.confirmed_at = new Date(this.now);
      row.updated_at = new Date(this.now);
      return result([withoutSource(row)]) as unknown as QueryResult<R>;
    }
    if (text.includes("retirement_reason = 'discarded_draft'")) {
      const row = this.mutableTarget(values, 'draft');
      if (row === undefined) return result<R>([]);
      row.version += 1;
      row.status = 'superseded';
      row.is_current = false;
      row.retirement_reason = 'discarded_draft';
      row.retired_by_member_id = String(values?.[3]);
      row.retired_at = new Date(this.now);
      row.updated_at = new Date(this.now);
      return result([withoutSource(row)]) as unknown as QueryResult<R>;
    }
    if (text.includes("retirement_reason = 'deactivated_confirmed'")) {
      const row = this.mutableTarget(values, 'confirmed');
      if (row === undefined) return result<R>([]);
      row.version += 1;
      row.status = 'superseded';
      row.is_current = false;
      row.retirement_reason = 'deactivated_confirmed';
      row.retired_by_member_id = String(values?.[3]);
      row.retired_at = new Date(this.now);
      row.updated_at = new Date(this.now);
      return result([withoutSource(row)]) as unknown as QueryResult<R>;
    }
    if (text.includes('DELETE FROM local_pilot_asq3_reports')) {
      const index = this.rows.findIndex(
        (row) =>
          row.household_id === String(values?.[0]) &&
          row.id === String(values?.[1]) &&
          row.version === Number(values?.[2]),
      );
      if (index < 0) return result<R>([]);
      const [target] = this.rows.splice(index, 1);
      if (target === undefined) return result<R>([]);
      return result([{ id: target.id, version: target.version }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_asq3_reports')) {
      const householdId = String(values?.[0]);
      const idValue = values?.[1];
      const id = typeof idValue === 'string' ? idValue : undefined;
      const selected = this.rows
        .filter(
          (row) =>
            row.household_id === householdId &&
            (id === undefined || row.id === id) &&
            (!text.includes("status = 'confirmed' AND is_current = true") ||
              (row.status === 'confirmed' && row.is_current)),
        )
        .sort((left, right) => right.id.localeCompare(left.id))
        .map(withoutSource);
      return result(selected) as unknown as QueryResult<R>;
    }
    throw new Error('Unexpected ASQ-3 test SQL');
  }

  private mutableTarget(
    values: readonly unknown[] | undefined,
    status: MemoryRow['status'],
  ): MemoryRow | undefined {
    return this.rows.find(
      (row) =>
        row.household_id === String(values?.[0]) &&
        row.id === String(values?.[1]) &&
        row.version === Number(values?.[2]) &&
        row.status === status,
    );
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

function withoutSource(row: MemoryRow): Omit<MemoryRow, 'source_ciphertext'> {
  const metadata = { ...row };
  Reflect.deleteProperty(metadata, 'source_ciphertext');
  return metadata;
}

function pdfSource(byteLength = 64): Buffer {
  const value = Buffer.alloc(byteLength, 0x41);
  value.write('%PDF-', 0, 'ascii');
  return value;
}

function jpegSource(byteLength = 64): Buffer {
  const value = Buffer.alloc(byteLength, 0x41);
  value.set([0xff, 0xd8, 0xff], 0);
  return value;
}

function pngSource(byteLength = 64): Buffer {
  const value = Buffer.alloc(byteLength, 0x41);
  value.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return value;
}

function result<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
  return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
}
