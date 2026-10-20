import type {
  LocalPilotAsq3Report,
  LocalPilotChildProfileState,
  LocalPilotHealthExam,
} from '@parenting-assistant/db';

import type { LocalAlphaKnowledgeSourcePublicVersion } from './local-knowledge-source-catalog.js';

export const LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS = Object.freeze([
  'child_profile',
  'asq3_report',
  'health_exam',
  'knowledge_source',
] as const);

export const LOCAL_ALPHA_REVIEW_INBOX_ACTIONS = Object.freeze([
  'confirm_child_profile',
  'review_asq3_report',
  'review_health_exam',
  'publish_knowledge_source',
  'resume_knowledge_publication',
  'retry_knowledge_cleanup',
  'repair_knowledge_index',
] as const);

export const LOCAL_ALPHA_REVIEW_INBOX_REQUIRED_ROLES = Object.freeze([
  'family_steward',
  'system_admin',
] as const);

export type LocalAlphaReviewInboxSubjectKind =
  (typeof LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS)[number];
export type LocalAlphaReviewInboxAction = (typeof LOCAL_ALPHA_REVIEW_INBOX_ACTIONS)[number];
export type LocalAlphaReviewInboxRequiredRole =
  (typeof LOCAL_ALPHA_REVIEW_INBOX_REQUIRED_ROLES)[number];

export type LocalAlphaReviewInboxCandidate = Readonly<{
  subjectKind: LocalAlphaReviewInboxSubjectKind;
  subjectId: string;
  subjectVersion: number;
  action: LocalAlphaReviewInboxAction;
  requiredRole: LocalAlphaReviewInboxRequiredRole;
}>;

export type LocalAlphaReviewInboxSnapshot = Readonly<{
  householdId: string;
  childProfile?: LocalPilotChildProfileState;
  asq3Reports?: readonly LocalPilotAsq3Report[];
  healthExams?: readonly LocalPilotHealthExam[];
  knowledgeSources?: readonly LocalAlphaKnowledgeSourcePublicVersion[];
}>;

/**
 * Builds the current review projection without changing any source record.
 * The projection deliberately contains no source content or display summary.
 * The browser renders closed, code-owned labels from subjectKind/action.
 */
export function localAlphaReviewInboxCandidates(
  snapshot: LocalAlphaReviewInboxSnapshot,
): readonly LocalAlphaReviewInboxCandidate[] {
  const candidates: LocalAlphaReviewInboxCandidate[] = [];
  if (snapshot.childProfile?.draft !== undefined) {
    const draft = snapshot.childProfile.draft;
    candidates.push(
      candidate({
        subjectKind: 'child_profile',
        subjectId: snapshot.householdId,
        subjectVersion: draft.version,
        action: 'confirm_child_profile',
        requiredRole: 'family_steward',
      }),
    );
  }

  for (const report of snapshot.asq3Reports ?? []) {
    if (report.status !== 'draft') continue;
    candidates.push(
      candidate({
        subjectKind: 'asq3_report',
        subjectId: report.reportId,
        subjectVersion: report.version,
        action: 'review_asq3_report',
        requiredRole: 'family_steward',
      }),
    );
  }

  for (const exam of snapshot.healthExams ?? []) {
    if (exam.status !== 'draft') continue;
    candidates.push(
      candidate({
        subjectKind: 'health_exam',
        subjectId: exam.examId,
        subjectVersion: exam.version,
        action: 'review_health_exam',
        requiredRole: 'family_steward',
      }),
    );
  }

  for (const source of snapshot.knowledgeSources ?? []) {
    const action = knowledgeAction(source);
    if (action === undefined) continue;
    candidates.push(
      candidate({
        subjectKind: 'knowledge_source',
        subjectId: source.versionId,
        subjectVersion: source.recordRevision,
        action,
        requiredRole: 'system_admin',
      }),
    );
  }
  return Object.freeze(candidates);
}

export function localAlphaReviewInboxCandidateKey(
  candidate: Pick<
    LocalAlphaReviewInboxCandidate,
    'subjectKind' | 'subjectId' | 'subjectVersion' | 'action'
  >,
): string {
  return `${candidate.subjectKind}\0${candidate.subjectId}\0${candidate.subjectVersion}\0${candidate.action}`;
}

function knowledgeAction(
  source: LocalAlphaKnowledgeSourcePublicVersion,
): LocalAlphaReviewInboxAction | undefined {
  if (source.status === 'draft') {
    return source.syncState === 'publish_pending'
      ? 'resume_knowledge_publication'
      : source.syncState === null
        ? 'publish_knowledge_source'
        : undefined;
  }
  if (
    source.status === 'withdrawn' &&
    (source.syncState === 'cleanup_pending' || source.syncState === 'cleanup_failed')
  ) {
    return 'retry_knowledge_cleanup';
  }
  if (
    source.status === 'published' &&
    (source.syncState === 'remote_missing' ||
      source.syncState === 'ambiguous' ||
      source.syncState === 'unavailable')
  ) {
    return 'repair_knowledge_index';
  }
  return undefined;
}

function candidate(input: LocalAlphaReviewInboxCandidate): LocalAlphaReviewInboxCandidate {
  return Object.freeze(input);
}
