import { describe, expect, it } from 'vitest';

import {
  localAlphaReviewInboxCandidateKey,
  localAlphaReviewInboxCandidates,
} from './local-review-inbox.js';

describe('localAlphaReviewInboxCandidates', () => {
  it('projects only actionable source revisions without copying report bodies or originals', () => {
    const candidates = localAlphaReviewInboxCandidates({
      householdId: '018f2b6c-7a00-7000-8000-111111111111',
      childProfile: {
        version: 3,
        draft: {
          version: 3,
          status: 'draft',
          profile: { nickname: '小蛮', birthDate: '2024-11-01' },
          updatedAt: '2026-10-19T08:00:00.000Z',
        },
        history: [],
      },
      asq3Reports: [
        {
          reportId: '019a0000-0000-7000-8000-000000000001',
          lineageRootId: '019a0000-0000-7000-8000-000000000001',
          revisionNumber: 1,
          isCurrent: false,
          version: 2,
          status: 'draft',
          report: {
            questionnaireIntervalMonths: 20,
            assessmentDate: '2026-07-01',
            domains: {
              communication: { score: 50, result: 'on_schedule' },
              grossMotor: { score: 50, result: 'on_schedule' },
              fineMotor: { score: 50, result: 'on_schedule' },
              problemSolving: { score: 50, result: 'on_schedule' },
              personalSocial: { score: 50, result: 'on_schedule' },
            },
            notes: '不得进入收件箱任务行',
          },
          source: { filename: 'private.pdf', mediaType: 'application/pdf', byteSize: 10 },
          changedFields: [],
          sourceChanged: false,
          createdAt: '2026-10-19T08:00:00.000Z',
          updatedAt: '2026-10-19T08:00:00.000Z',
        },
      ],
      healthExams: [
        healthExam(),
        healthExam({
          examId: '019a0000-0000-7000-8000-000000000004',
          lineageRootId: '019a0000-0000-7000-8000-000000000004',
          version: 5,
          status: 'draft',
        }),
      ],
      knowledgeSources: [
        knowledgeSource({ status: 'draft', syncState: null }),
        knowledgeSource({
          versionId: '019a0000-0000-4000-8000-000000000004',
          status: 'draft',
          syncState: 'publish_pending',
          recordRevision: 2,
        }),
        knowledgeSource({
          versionId: '019a0000-0000-4000-8000-000000000005',
          status: 'withdrawn',
          syncState: 'cleanup_pending',
          recordRevision: 3,
        }),
        knowledgeSource({
          versionId: '019a0000-0000-4000-8000-000000000006',
          status: 'withdrawn',
          syncState: 'cleanup_failed',
          recordRevision: 4,
        }),
        knowledgeSource({
          versionId: '019a0000-0000-4000-8000-000000000007',
          status: 'published',
          syncState: 'remote_missing',
          recordRevision: 5,
        }),
      ],
    });

    expect(
      candidates.map(({ subjectKind, action, subjectVersion }) => ({
        subjectKind,
        action,
        subjectVersion,
      })),
    ).toEqual([
      { subjectKind: 'child_profile', action: 'confirm_child_profile', subjectVersion: 3 },
      { subjectKind: 'asq3_report', action: 'review_asq3_report', subjectVersion: 2 },
      { subjectKind: 'health_exam', action: 'review_health_exam', subjectVersion: 5 },
      { subjectKind: 'knowledge_source', action: 'publish_knowledge_source', subjectVersion: 1 },
      {
        subjectKind: 'knowledge_source',
        action: 'resume_knowledge_publication',
        subjectVersion: 2,
      },
      {
        subjectKind: 'knowledge_source',
        action: 'retry_knowledge_cleanup',
        subjectVersion: 3,
      },
      {
        subjectKind: 'knowledge_source',
        action: 'retry_knowledge_cleanup',
        subjectVersion: 4,
      },
      { subjectKind: 'knowledge_source', action: 'repair_knowledge_index', subjectVersion: 5 },
    ]);
    expect(JSON.stringify(candidates)).not.toContain('不得进入收件箱任务行');
    expect(JSON.stringify(candidates)).not.toContain('private.pdf');
  });

  it('uses exact revision identity in the stable reconciliation key', () => {
    expect(
      localAlphaReviewInboxCandidateKey({
        subjectKind: 'knowledge_source',
        subjectId: 'source-version',
        subjectVersion: 7,
        action: 'retry_knowledge_cleanup',
      }),
    ).not.toBe(
      localAlphaReviewInboxCandidateKey({
        subjectKind: 'knowledge_source',
        subjectId: 'source-version',
        subjectVersion: 8,
        action: 'retry_knowledge_cleanup',
      }),
    );
  });
});

function knowledgeSource(
  overrides: Readonly<Record<string, unknown>> = {},
): NonNullable<Parameters<typeof localAlphaReviewInboxCandidates>[0]['knowledgeSources']>[number] {
  return {
    versionId: '019a0000-0000-4000-8000-000000000002',
    sourceKey: 'child-growth-standard',
    sourceType: 'official_standard',
    title: '儿童生长标准',
    versionLabel: '2022',
    publisher: '发布机构',
    documentNumber: 'WS/T 423—2022',
    publishedOn: '2022-01-01',
    effectiveOn: '2022-07-01',
    sourceUrl: null,
    status: 'draft',
    recordRevision: 1,
    sourceAvailable: true,
    syncState: null,
    lastSyncAt: null,
    contentSha256: 'a'.repeat(64),
    fileName: 'standard.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    createdAt: '2026-10-19T08:00:00.000Z',
    engine: null,
    ...overrides,
  };
}

function healthExam(
  overrides: Readonly<Record<string, unknown>> = {},
): NonNullable<Parameters<typeof localAlphaReviewInboxCandidates>[0]['healthExams']>[number] {
  return {
    examId: '019a0000-0000-7000-8000-000000000002',
    lineageRootId: '019a0000-0000-7000-8000-000000000002',
    revisionNumber: 1,
    isCurrent: false,
    schemaId: 'child-health-exam/v1',
    version: 1,
    status: 'confirmed',
    exam: {
      examDate: '2026-06-01',
      ageMonths: 19,
      measurements: {
        heightCm: 82,
        weightKg: 11,
        headCircumferenceCm: null,
        teethCount: null,
      },
      assessment: '不应产生任务',
      followUpDate: null,
    },
    source: { filename: 'exam.pdf', mediaType: 'application/pdf', byteSize: 10 },
    changedFields: [],
    sourceChanged: false,
    createdAt: '2026-10-19T08:00:00.000Z',
    updatedAt: '2026-10-19T08:00:00.000Z',
    ...overrides,
  };
}
