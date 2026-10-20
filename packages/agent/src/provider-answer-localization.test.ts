import { describe, expect, it } from 'vitest';

import { localizeProviderAnswerText } from './provider-answer-localization.js';

describe('provider answer localization', () => {
  it('localizes a controlled value next to its field while preserving the same literal as a title', () => {
    const localized = localizeProviderAnswerText(
      '《listening》的 readingMode 为 listening；「exploring」的 observationStage 为 exploring。',
      ['listening', 'exploring'],
    );

    expect(localized).toBe('《listening》的阅读方式为听读；「exploring」的观察阶段为正在探索。');
  });

  it('does not rewrite ordinary English prose, Unicode words, or URL path segments', () => {
    const original =
      'shared reading remains active; see https://example.test/book/status and keep ébook 与中文book unchanged.';

    expect(localizeProviderAnswerText(original, [])).toBe(original);
  });

  it('localizes ordinary enum words only inside their registered field context', () => {
    const localized = localizeProviderAnswerText(
      'answerStyle 为 short，status 为 active，comprehensionSignals 为 [recognition, explanation]。',
      ['short', 'active'],
    );

    expect(localized).toBe('回答风格为简短，状态为当前使用，理解表现为 [指认表现, 解释表现]。');
  });

  it('preserves a technical-looking title while localizing the adjacent implementation expression', () => {
    const localized = localizeProviderAnswerText(
      '《readingMode 为 listening》的 readingMode 为 listening。',
      ['readingMode 为 listening'],
    );

    expect(localized).toBe('《readingMode 为 listening》的阅读方式为听读。');
  });

  it('turns internal object paths into a readable Chinese phrase without upgrading evidence', () => {
    const localized = localizeProviderAnswerText(
      'domains.grossMotor.score 是 30；challengeEvidence 和 goalEvidence 只是证据。',
      [],
    );

    expect(localized).toContain('评测领域中的大动作中的分数是 30');
    expect(localized).toContain('与挑战相关的观察记录');
    expect(localized).toContain('与阅读目标相关的观察记录');
    expect(localized).not.toContain('完成情况');
  });

  it('is idempotent after internal terms have been localized', () => {
    const once = localizeProviderAnswerText(
      'confirmedChildFacts 的 ageMonths 是 22，childResourceContext 的 events 有一条。',
      [],
    );

    expect(localizeProviderAnswerText(once, [])).toBe(once);
    expect(once).toBe('已确认的宝宝资料的月龄是 22，家庭玩具和图书记录的成长记录有一条。');
  });

  it('registers an everyday Chinese label for every current model-visible field and enum', () => {
    const currentModelVocabulary = [
      'confirmedChildFacts',
      'recentSharedEvents',
      'memberPrivatePreferences',
      'allowedSourceIds',
      'recentMemberTurns',
      'knowledgeSources',
      'nickname',
      'ageMonths',
      'observationDate',
      'observationAgeMonths',
      'interests',
      'routineNotes',
      'answerStyle',
      'request',
      'reply',
      'documentId',
      'documentName',
      'content',
      'similarity',
      'selectedAsq3Report',
      'questionnaireIntervalMonths',
      'assessmentDate',
      'domains',
      'communication',
      'grossMotor',
      'fineMotor',
      'problemSolving',
      'personalSocial',
      'score',
      'result',
      'latestConfirmedHealthExam',
      'growthJournalContext',
      'observedAt',
      'examDate',
      'measurements',
      'heightCm',
      'weightKg',
      'headCircumferenceCm',
      'teethCount',
      'childResourceContext',
      'status',
      'selection',
      'resources',
      'kind',
      'name',
      'title',
      'authors',
      'toyType',
      'updatedAt',
      'potentialAbilities',
      'dimension',
      'summary',
      'evidenceLevel',
      'challenges',
      'goals',
      'type',
      'successCriteria',
      'events',
      'occurredOn',
      'playMode',
      'readingMode',
      'observationStage',
      'comprehensionSignals',
      'challengeTitle',
      'goalTitle',
      'progressSummary',
      'includedEventWindow',
      'eventLimit',
      'eventCount',
      'earliestObservedOn',
      'latestObservedOn',
      'earliestObservationStage',
      'latestObservationStage',
      'stageChanged',
      'stageObservations',
      'challengeEvidence',
      'goalEvidence',
      'challengesWithoutObservation',
      'goalsWithoutObservation',
      'comprehensionEvidence',
      'signal',
      'short',
      'on_schedule',
      'above_cutoff',
      'monitoring',
      'below_cutoff',
      'fine_motor',
      'gross_motor_coordination',
      'visual_spatial',
      'cognitive_problem_solving',
      'language_communication',
      'attention_executive_function',
      'social_emotional_cooperation',
      'imagination_creativity',
      'sensory_exploration',
      'professional',
      'manufacturer',
      'general_web',
      'inference_only',
      'introduced',
      'exploring',
      'completed_with_support',
      'completed_independently',
      'repeated_independently',
      'guided',
      'independent',
      'shared',
      'other',
      'co_reading',
      'listening',
      'independent_browsing',
      'independent_reading',
      'discussion',
      'recognition',
      'recall',
      'retell',
      'explanation',
      'connection_application',
      'retrieved',
      'no_match',
      'unavailable',
      'explicit_target',
      'active',
      'archived',
      'toy',
      'book',
      'reading',
      'comprehension',
      'schemaVersion',
      'intent',
      'riskLevel',
      'answer',
      'conclusion',
      'actions',
      'observe',
      'escalation',
      'clarification',
      'citations',
      'proposedRecords',
      'proposedPlan',
      'proposedReviewItems',
      'consultation',
      'health_description',
      'document_submission',
      'record',
      'query_memory',
      'create_plan',
      'set_reminder',
      'correction',
      'privacy_request',
      'emotional_support',
      'unknown',
      'emergency',
      'urgent',
      'routine',
      'non_health',
    ] as const;

    for (const term of currentModelVocabulary) {
      expect(localizeProviderAnswerText(term, []), term).not.toBe(term);
    }
  });
});
