import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';

import {
  LocalPilotAsq3ReportAuthorityError,
  LocalPilotAsq3ReportPersistenceError,
  LocalPilotHealthExamAuthorityError,
  LocalPilotHealthExamPersistenceError,
  LocalPilotPrincipalTransactionPort,
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
  PgLocalPilotAsq3ReportRepository,
  PgLocalPilotHealthExamRepository,
} from '@parenting-assistant/db';

import { verifyReportBlobRehearsal } from './ci-managed-pilot-report-blob-rehearsal.mjs';

// Write V19 fixtures, then verify their behavior on the current disposable J1 schema.
export async function verifyReportUpgrade({
  owner,
  reportPool,
  active,
  coordinates,
  upgrade,
  downgradeSourceSchema,
}) {
  const primary = { householdId: active.household, memberId: active.wife };
  const co = { householdId: active.household, memberId: active.husband };
  const caregiver = {
    householdId: active.household,
    memberId: '00000000-0000-7000-8000-000000000051',
  };
  await owner.query('BEGIN');
  try {
    await owner.query('ALTER TABLE local_pilot_members NO FORCE ROW LEVEL SECURITY');
    await owner.query(
      "INSERT INTO local_pilot_members (household_id, id, role) VALUES ($1,$2,'caregiver')",
      [caregiver.householdId, caregiver.memberId],
    );
    await owner.query('ALTER TABLE local_pilot_members FORCE ROW LEVEL SECURITY');
    await owner.query('COMMIT');
  } catch (error) {
    await owner.query('ROLLBACK');
    throw error;
  }
  const options = {
    transactionPort: new LocalPilotPrincipalTransactionPort(
      new PgIsolatedPrincipalTransactionPort(reportPool),
      coordinates,
    ),
    fieldProtector: new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'j1-synthetic',
      fingerprintKeyId: 'j1-synthetic',
      keys: [{ keyId: 'j1-synthetic', masterKey: Buffer.alloc(32, 46) }],
    }),
  };
  const asq = new PgLocalPilotAsq3ReportRepository(options);
  const health = new PgLocalPilotHealthExamRepository(options);
  const reportId = '00000000-0000-7000-8000-000000000061';
  const examId = '00000000-0000-7000-8000-000000000062';
  const score = { score: 45, result: 'on_schedule' };
  const report = {
    questionnaireIntervalMonths: 12,
    assessmentDate: '2025-06-01',
    domains: {
      communication: score,
      grossMotor: score,
      fineMotor: score,
      problemSolving: score,
      personalSocial: score,
    },
    notes: 'J1 synthetic ASQ',
  };
  const exam = {
    examDate: '2025-06-01',
    ageMonths: 12,
    measurements: { heightCm: 75, weightKg: 9.5, headCircumferenceCm: 45, teethCount: 6 },
    assessment: 'J1 synthetic exam',
    followUpDate: null,
  };
  const source = {
    filename: 'fixture.pdf',
    mediaType: 'application/pdf',
    bytes: Buffer.from('%PDF-1.4\nJ1 synthetic original\n'),
  };
  const beforeAsq = await asq.createDraft({ principal: primary, reportId, report, source });
  const beforeExam = await health.createDraft({ principal: primary, examId, exam, source });
  await upgrade();
  assert.deepEqual(await asq.list({ principal: caregiver }), [beforeAsq]);
  assert.deepEqual(await health.list({ principal: caregiver }), [beforeExam]);
  for (const principal of [primary, co]) {
    assert.deepEqual(
      Buffer.from((await asq.getSource({ principal, reportId })).bytes),
      source.bytes,
    );
    assert.deepEqual(
      Buffer.from((await health.getSource({ principal, examId })).bytes),
      source.bytes,
    );
  }
  await assert.rejects(
    asq.getSource({ principal: caregiver, reportId }),
    LocalPilotAsq3ReportAuthorityError,
  );
  await assert.rejects(
    health.getSource({ principal: caregiver, examId }),
    LocalPilotHealthExamAuthorityError,
  );
  await verifyReportBlobRehearsal({
    owner,
    ...options,
    primary,
    co,
    caregiver,
    fixtures: [
      {
        id: reportId,
        documentType: 'asq3_report',
        download: (principal, reader) => {
          const repository = reader
            ? new PgLocalPilotAsq3ReportRepository({ ...options, reportSourceBlobReader: reader })
            : asq;
          return repository.getSource({ principal, reportId });
        },
        persistenceError: LocalPilotAsq3ReportPersistenceError,
        authorityError: LocalPilotAsq3ReportAuthorityError,
      },
      {
        id: examId,
        documentType: 'child_health_exam',
        download: (principal, reader) => {
          const repository = reader
            ? new PgLocalPilotHealthExamRepository({ ...options, reportSourceBlobReader: reader })
            : health;
          return repository.getSource({ principal, examId });
        },
        persistenceError: LocalPilotHealthExamPersistenceError,
        authorityError: LocalPilotHealthExamAuthorityError,
      },
    ],
    expectedPlaintext: source.bytes,
    downgradeSourceSchema,
    verifyRegisteredCorrections,
  });

  async function verifyRegisteredCorrections(reportSourceBlobReader) {
    const boundAsq = new PgLocalPilotAsq3ReportRepository({ ...options, reportSourceBlobReader });
    const boundHealth = new PgLocalPilotHealthExamRepository({
      ...options,
      reportSourceBlobReader,
    });
    const asqRoot = await asq.confirmDraft({
      principal: co,
      reportId,
      expectedVersion: beforeAsq.version,
    });
    const healthRoot = await health.confirmDraft({
      principal: primary,
      examId,
      expectedVersion: beforeExam.version,
    });
    const revision = {
      principal: caregiver,
      correctsReportId: reportId,
      reportId: '00000000-0000-7000-8000-000000000071',
      expectedVersion: asqRoot.version,
      report: { ...report, notes: 'J1 revised ASQ' },
    };
    await assert.rejects(
      boundAsq.createCorrectionDraft(revision),
      LocalPilotAsq3ReportAuthorityError,
    );
    const inherited = await boundAsq.createCorrectionDraft({
      ...revision,
      principal: co,
      reportId: '00000000-0000-7000-8000-000000000073',
    });
    assert.deepEqual(
      Buffer.from(
        (await asq.getSource({ principal: primary, reportId: inherited.reportId })).bytes,
      ),
      source.bytes,
    );
    const discarded = await asq.discardDraft({
      principal: primary,
      reportId: inherited.reportId,
      expectedVersion: inherited.version,
    });
    await asq.deleteReport({
      principal: primary,
      reportId: inherited.reportId,
      expectedVersion: discarded.version,
    });
    // This repository has no object reader. A caregiver supplying a replacement never needs the parent bytes.
    const asqDraft = await asq.createCorrectionDraft({
      ...revision,
      source: { ...source, bytes: Buffer.from('%PDF-1.4\nJ1 replacement\n') },
    });
    const examDraft = await boundHealth.createCorrectionDraft({
      principal: co,
      correctsExamId: examId,
      examId: '00000000-0000-7000-8000-000000000072',
      expectedVersion: healthRoot.version,
      exam: { ...exam, assessment: 'J1 revised exam' },
    });
    assert.deepEqual(
      Buffer.from((await health.getSource({ principal: primary, examId: examDraft.examId })).bytes),
      source.bytes,
    );
    // The parent was confirmed by the other guardian in both chains.
    const asqCurrent = await asq.confirmDraft({
      principal: primary,
      reportId: asqDraft.reportId,
      expectedVersion: asqDraft.version,
    });
    const examCurrent = await health.confirmDraft({
      principal: co,
      examId: examDraft.examId,
      expectedVersion: examDraft.version,
    });
    assert.deepEqual(await asq.listCurrentConfirmed({ principal: caregiver }), [asqCurrent]);
    assert.deepEqual(await health.listCurrentConfirmed({ principal: caregiver }), [examCurrent]);
  }
}
