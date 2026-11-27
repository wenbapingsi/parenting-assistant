import {
  LocalPilotTurnPersistenceError,
  type LocalPilotConversation,
  type LocalPilotTurn,
  type LocalPilotTurnChildResourceSource,
  type StoredLocalPilotTurn,
} from '@parenting-assistant/db';
import type { LocalRealTextAlphaProviderFallbackFailureCode } from '@parenting-assistant/local-alpha-core';
import { LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY } from '../local-reply-policy.js';
import type { LocalPilotPrincipal } from '../session-codec.js';
import { LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT } from '../synthetic-admission.js';
import { UUID_V7_PATTERN, isCanonicalCalendarDate } from '../http/request.js';

const REAL_TEXT_ALPHA_REPLY_SOURCES = new Set([
  'legacy',
  'legacy_unknown',
  'local_safety',
  'local_policy',
  'provider',
  'provider_fallback',
] as const);

type LocalRealTextAlphaReplySource =
  'legacy' | 'legacy_unknown' | 'local_safety' | 'local_policy' | 'provider' | 'provider_fallback';

export type ConversationChildResourceTargetDisposition = 'none' | 'applied' | 'ignored';

const PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL = Object.freeze({
  authentication_failed: 'provider_authentication_failed',
  rate_limited: 'provider_rate_limited',
  timeout: 'provider_timeout',
  configuration_invalid: 'provider_configuration_invalid',
  upstream_rejected: 'provider_request_rejected',
  invalid_output: 'provider_response_invalid',
  presentation_limit_exceeded: 'provider_response_invalid',
  upstream_unavailable: 'provider_upstream_error',
  intent_mismatch: 'intent_mismatch',
  post_safety_rejected: 'post_safety_rejected',
} as const satisfies Readonly<Record<LocalRealTextAlphaProviderFallbackFailureCode, string>>);

type PublicProviderFailureCode =
  (typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL)[keyof typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL];

export const PROVIDER_FAILURE_PUBLIC_CODES = Object.freeze([
  ...new Set(Object.values(PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL)),
] as PublicProviderFailureCode[]);

export function publicConversationSummary(
  conversation: LocalPilotConversation,
  first: LocalPilotTurn,
) {
  if (
    first === undefined ||
    first.conversationId !== conversation.conversationId ||
    conversation.turnCount < 1
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const asq3ReportContext = publicAsq3ReportContext(first);
  return {
    conversationId: conversation.conversationId,
    title: conversationTitle(first.request),
    providerId: conversation.providerId,
    model: conversation.model,
    createdAt: conversation.createdAt,
    lastActivityAt: conversation.lastActivityAt,
    turnCount: conversation.turnCount,
    legacy: !conversation.contextEligible,
    asq3Report:
      asq3ReportContext === null
        ? null
        : { id: asq3ReportContext.id, version: asq3ReportContext.version },
    lastReplySource:
      conversation.lastReplySource === null
        ? null
        : publicStoredReplySource(conversation.lastReplySource),
  };
}

export function conversationTitle(requestText: string): string {
  const normalized = requestText.replace(/\s+/gu, ' ').trim();
  const characters = Array.from(normalized);
  return characters.length <= 32 ? normalized : `${characters.slice(0, 32).join('')}…`;
}

export function publicWorkspaceTurn(
  turn: LocalPilotTurn & Readonly<{ replayed: boolean }>,
  childResourceTargetDisposition?: ConversationChildResourceTargetDisposition,
) {
  const replySource = publicStoredReplySource(turn.replySource);
  const publicFailureCode =
    turn.providerFailureCode === undefined
      ? undefined
      : PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL[turn.providerFailureCode];
  return {
    conversationId: turn.conversationId,
    requestId: turn.requestId,
    request: turn.request,
    reply: turn.reply,
    replySource,
    childProfileVersionUsed: publicChildProfileVersionUsed(turn),
    asq3ReportContext: publicAsq3ReportContext(turn),
    healthExamContext: publicHealthExamContext(turn),
    growthJournalContext: publicGrowthJournalContext(turn),
    childResourceContext: publicChildResourceContext(turn),
    ...(childResourceTargetDisposition === undefined ? {} : { childResourceTargetDisposition }),
    ...(publicFailureCode === undefined ? {} : { providerFailureCode: publicFailureCode }),
    createdAt: turn.createdAt,
    replayed: turn.replayed,
    feedback: turn.feedback,
    feedbackReason: turn.feedbackReason,
    feedbackAt: turn.feedbackAt,
  };
}

type PublicGrowthJournalSource = Readonly<{
  journalId: string;
  version: number;
  observedOn: string;
  interestsCount: number;
  hasRoutineNotes: boolean;
}>;

type PublicGrowthJournalContext = Readonly<{
  status: 'retrieved' | 'no_match' | 'unavailable';
  disclosure: 'provider_context' | 'not_disclosed';
  sources: readonly PublicGrowthJournalSource[];
}>;

function publicGrowthJournalContext(turn: LocalPilotTurn): PublicGrowthJournalContext | null {
  const context: unknown = (turn as LocalPilotTurn & Readonly<{ growthJournalContext?: unknown }>)
    .growthJournalContext;
  if (context === undefined || context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    !Object.hasOwn(context, 'status') ||
    !Object.hasOwn(context, 'usedForGeneration') ||
    !Object.hasOwn(context, 'sources')
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const candidate = context as Readonly<Record<string, unknown>>;
  if (
    !['retrieved', 'no_match', 'unavailable'].includes(String(candidate['status'])) ||
    typeof candidate['usedForGeneration'] !== 'boolean' ||
    !Array.isArray(candidate['sources']) ||
    candidate['sources'].length > 5 ||
    (candidate['status'] === 'retrieved'
      ? candidate['sources'].length < 1
      : candidate['sources'].length !== 0 || candidate['usedForGeneration'])
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const journalIds = new Set<string>();
  const sources = candidate['sources'].map((source: unknown): PublicGrowthJournalSource => {
    if (
      typeof source !== 'object' ||
      source === null ||
      !Object.hasOwn(source, 'journalId') ||
      !Object.hasOwn(source, 'version') ||
      !Object.hasOwn(source, 'observedOn') ||
      !Object.hasOwn(source, 'interestsCount') ||
      !Object.hasOwn(source, 'hasRoutineNotes')
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const value = source as Readonly<Record<string, unknown>>;
    if (
      typeof value['journalId'] !== 'string' ||
      !UUID_V7_PATTERN.test(value['journalId']) ||
      journalIds.has(value['journalId']) ||
      !Number.isSafeInteger(value['version']) ||
      (value['version'] as number) < 1 ||
      (value['version'] as number) > 2_147_483_647 ||
      typeof value['observedOn'] !== 'string' ||
      !isCanonicalCalendarDate(value['observedOn']) ||
      !Number.isSafeInteger(value['interestsCount']) ||
      (value['interestsCount'] as number) < 0 ||
      (value['interestsCount'] as number) > 12 ||
      typeof value['hasRoutineNotes'] !== 'boolean'
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    journalIds.add(value['journalId']);
    return Object.freeze({
      journalId: value['journalId'],
      version: value['version'] as number,
      observedOn: value['observedOn'],
      interestsCount: value['interestsCount'] as number,
      hasRoutineNotes: value['hasRoutineNotes'],
    });
  });
  return Object.freeze({
    status: candidate['status'] as PublicGrowthJournalContext['status'],
    disclosure: candidate['usedForGeneration'] ? 'provider_context' : 'not_disclosed',
    sources: Object.freeze(sources),
  });
}

function publicChildResourceContext(turn: LocalPilotTurn): Readonly<{
  intent:
    | 'toy_progress'
    | 'book_reading'
    | 'book_comprehension'
    | 'mixed_progress'
    | 'toy_inventory'
    | 'book_inventory'
    | 'mixed_inventory';
  status: 'retrieved' | 'no_match' | 'unavailable';
  disclosure: 'provider_context' | 'not_disclosed';
  sources: readonly Readonly<{
    kind: 'toy' | 'book';
    resourceId: string;
    version: number;
    label: string;
    events: readonly Readonly<{ eventId: string; version: number; occurredOn: string }>[];
  }>[];
}> | null {
  const context = turn.childResourceContext ?? null;
  if (context === null) return null;
  const inventoryIntent =
    context.intent === 'toy_inventory' ||
    context.intent === 'book_inventory' ||
    context.intent === 'mixed_inventory';
  if (
    ![
      'toy_progress',
      'book_reading',
      'book_comprehension',
      'mixed_progress',
      'toy_inventory',
      'book_inventory',
      'mixed_inventory',
    ].includes(context.intent) ||
    !['retrieved', 'no_match', 'unavailable'].includes(context.status) ||
    typeof context.usedForGeneration !== 'boolean' ||
    (inventoryIntent && context.usedForGeneration) ||
    !Array.isArray(context.sources) ||
    context.sources.length > 5 ||
    (context.status === 'retrieved' ? context.sources.length < 1 : context.sources.length !== 0)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  const resourceIds = new Set<string>();
  const eventIds = new Set<string>();
  let eventCount = 0;
  const sources = context.sources.map((source: LocalPilotTurnChildResourceSource) => {
    if (
      (source.kind !== 'toy' && source.kind !== 'book') ||
      !UUID_V7_PATTERN.test(source.resourceId) ||
      !Number.isSafeInteger(source.version) ||
      source.version < 1 ||
      source.version > 2_147_483_647 ||
      typeof source.label !== 'string' ||
      source.label.length < 1 ||
      Array.from(source.label).length > 512 ||
      !Array.isArray(source.events) ||
      (inventoryIntent && source.events.length !== 0)
    ) {
      throw new LocalPilotTurnPersistenceError();
    }
    const resourceKey = `${source.kind}:${source.resourceId}`;
    if (resourceIds.has(resourceKey)) throw new LocalPilotTurnPersistenceError();
    resourceIds.add(resourceKey);
    const events = source.events.map(
      (event: Readonly<{ eventId: string; version: number; occurredOn: string }>) => {
        eventCount += 1;
        const eventKey = `${source.kind}:${event.eventId}`;
        if (
          eventCount > 5 ||
          eventIds.has(eventKey) ||
          !UUID_V7_PATTERN.test(event.eventId) ||
          !Number.isSafeInteger(event.version) ||
          event.version < 1 ||
          event.version > 2_147_483_647 ||
          !isCanonicalCalendarDate(event.occurredOn)
        ) {
          throw new LocalPilotTurnPersistenceError();
        }
        eventIds.add(eventKey);
        return Object.freeze({
          eventId: event.eventId,
          version: event.version,
          occurredOn: event.occurredOn,
        });
      },
    );
    return Object.freeze({
      kind: source.kind,
      resourceId: source.resourceId,
      version: source.version,
      label: source.label,
      events: Object.freeze(events),
    });
  });
  return Object.freeze({
    intent: context.intent,
    status: context.status,
    disclosure:
      !inventoryIntent && context.usedForGeneration
        ? ('provider_context' as const)
        : ('not_disclosed' as const),
    sources: Object.freeze(sources),
  });
}

function publicAsq3ReportContext(turn: LocalPilotTurn): Readonly<{
  id: string;
  version: number;
  disclosure: 'disclosed' | 'not_disclosed';
}> | null {
  const context = turn.asq3ReportContext;
  if (context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    typeof context.reportId !== 'string' ||
    !UUID_V7_PATTERN.test(context.reportId) ||
    !Number.isSafeInteger(context.version) ||
    context.version < 1 ||
    typeof context.usedForGeneration !== 'boolean'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: context.reportId,
    version: context.version,
    disclosure: context.usedForGeneration ? 'disclosed' : 'not_disclosed',
  });
}

function publicHealthExamContext(turn: LocalPilotTurn): Readonly<{
  id: string;
  version: number;
  disclosure: 'disclosed' | 'not_disclosed';
}> | null {
  const context = turn.healthExamContext;
  if (context === null) return null;
  if (
    typeof context !== 'object' ||
    context === null ||
    typeof context.examId !== 'string' ||
    !UUID_V7_PATTERN.test(context.examId) ||
    !Number.isSafeInteger(context.version) ||
    context.version < 1 ||
    typeof context.usedForGeneration !== 'boolean'
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return Object.freeze({
    id: context.examId,
    version: context.version,
    disclosure: context.usedForGeneration ? 'disclosed' : 'not_disclosed',
  });
}

function publicChildProfileVersionUsed(turn: LocalPilotTurn): number | null {
  const candidate: unknown = (
    turn as LocalPilotTurn & Readonly<{ childProfileVersionUsed?: unknown }>
  ).childProfileVersionUsed;
  if (candidate === null) return null;
  if (Number.isSafeInteger(candidate) && (candidate as number) > 0) return candidate as number;
  throw new LocalPilotTurnPersistenceError();
}

function publicStoredReplySource(
  source: LocalPilotTurn['replySource'],
): LocalRealTextAlphaReplySource {
  return source === 'legacy' ? 'legacy_unknown' : source;
}

export function assertStoredTurn(
  turn: StoredLocalPilotTurn,
  principal: LocalPilotPrincipal,
  requestId: string,
  syntheticHttps = false,
  realTextAlpha = false,
): LocalRealTextAlphaReplySource | undefined {
  const candidateReplySource: unknown = turn.replySource;
  const replySource = isLocalRealTextAlphaReplySource(candidateReplySource)
    ? candidateReplySource
    : undefined;
  if (
    turn.requestId !== requestId ||
    turn.householdId !== principal.householdId ||
    turn.memberId !== principal.memberId ||
    turn.visibility !== 'member_private' ||
    typeof turn.createdAt !== 'string' ||
    typeof turn.replayed !== 'boolean' ||
    (realTextAlpha && (typeof turn.reply !== 'string' || replySource === undefined)) ||
    (syntheticHttps &&
      (turn.request !== LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT ||
        turn.reply !== LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return replySource;
}

function isLocalRealTextAlphaReplySource(value: unknown): value is LocalRealTextAlphaReplySource {
  return (
    typeof value === 'string' &&
    REAL_TEXT_ALPHA_REPLY_SOURCES.has(value as LocalRealTextAlphaReplySource)
  );
}

export function providerFailureCodeForStoredTurn(
  turn: StoredLocalPilotTurn,
  replySource: LocalRealTextAlphaReplySource | undefined,
): PublicProviderFailureCode | undefined {
  const candidate = (turn as StoredLocalPilotTurn & { providerFallbackFailureCode?: unknown })
    .providerFallbackFailureCode;
  if (candidate === undefined) return undefined;
  if (
    replySource !== 'provider_fallback' ||
    typeof candidate !== 'string' ||
    !Object.hasOwn(PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL, candidate)
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
  return PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL[
    candidate as keyof typeof PROVIDER_FAILURE_PUBLIC_CODE_BY_INTERNAL
  ];
}
