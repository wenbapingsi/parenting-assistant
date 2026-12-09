import { MissingFieldProtectorError, type FieldProtector } from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { createFamilyRecordAuthorityGuard } from './local-pilot-family-record-authority.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';
import {
  decodeCursor,
  decodeEventCursor,
  exactRecord,
  nullableDate,
  nullableHttpsUrl,
  nullableInteger,
  nullableText,
  normalizedStringArray,
  normalizedText,
  pageRows,
  pageEventRows,
  postgresErrorCode,
  protectPayload,
  protectVersionedPayload,
  requireOccurredOnWithinConfirmedProfile,
  revealPayload,
  revealVersionedPayload,
  strictRepositoryOptions,
  validDate,
  validExpectedVersion,
  validIdempotencyKey,
  validInteger,
  validLimit,
  validOpaqueId,
  validPrincipal,
  validProtectedRow,
  type ProtectedRow,
  type ResourceErrors,
  type ValidProtectedRow,
} from './local-pilot-child-resource-support.js';
import {
  compatibleHoldingRecord,
  defaultHoldingFields,
  LOCAL_PILOT_HOLDING_FIELD_KEYS,
  normalizeHoldingFields,
  normalizeHoldingStatus,
  normalizeResourceDuplicateConfirmation,
  normalizedResourceIdentityText,
  normalizedResourceSearchText,
  normalizeResourceQuery,
  resourceDuplicateConfirmation,
  type LocalPilotDuplicateMatchReason,
  type LocalPilotDuplicateMatchStrength,
  type LocalPilotHoldingFields,
  type LocalPilotHoldingStatus,
} from './local-pilot-resource-holdings.js';

const TOY_SCHEMA_ID_V1 = 'child-toy/v1';
const TOY_SCHEMA_ID_V2 = 'child-toy/v2';
const ABILITY_SCHEMA_ID = 'child-toy-ability-link/v1';
const CHALLENGE_SCHEMA_ID = 'child-toy-challenge/v1';
const EVENT_SCHEMA_ID = 'child-toy-play-event/v1';
const TOY_PURPOSE = 'local-pilot-child-toy:v1';
const ABILITY_PURPOSE = 'local-pilot-child-toy-ability-link:v1';
const CHALLENGE_PURPOSE = 'local-pilot-child-toy-challenge:v1';
const EVENT_PURPOSE = 'local-pilot-child-toy-play-event:v1';
const MAX_VERSION = 2_147_483_647;
const ASSISTANT_CONTEXT_MAX_TERMS = 8;
const ASSISTANT_CONTEXT_TERM_MAX_BYTES = 160;
const ASSISTANT_CONTEXT_NOTE_MAX_CHARACTERS = 300;
const TOY_LEGACY_FIELD_KEYS = Object.freeze([
  'acquiredOn',
  'acquisitionMethod',
  'barcode',
  'brand',
  'catalogSource',
  'fieldSources',
  'imageUrl',
  'manufacturer',
  'material',
  'model',
  'name',
  'notes',
  'playDescription',
  'recommendedAge',
  'safetyNotes',
  'series',
  'tags',
  'toyType',
] as const);

export const LOCAL_PILOT_TOY_MAX_RETAINED = 256;
export const LOCAL_PILOT_TOY_MAX_ABILITY_LINKS = 9;
export const LOCAL_PILOT_TOY_MAX_CHALLENGES = 32;
export const LOCAL_PILOT_TOY_MAX_PLAY_EVENTS = 5_000;
export const LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES = 5;
export const LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_EVENTS = 5;
export const LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_POTENTIAL_ABILITY_LINKS = 9;
export const LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_CHALLENGES = 8;

export const LOCAL_PILOT_TOY_ABILITY_DIMENSIONS = Object.freeze([
  'fine_motor',
  'gross_motor_coordination',
  'visual_spatial',
  'cognitive_problem_solving',
  'language_communication',
  'attention_executive_function',
  'social_emotional_cooperation',
  'imagination_creativity',
  'sensory_exploration',
] as const);
export const LOCAL_PILOT_TOY_OBSERVATION_STAGES = Object.freeze([
  'introduced',
  'exploring',
  'completed_with_support',
  'completed_independently',
  'repeated_independently',
] as const);

export type LocalPilotToyStatus = 'active' | 'archived';
export type LocalPilotToyAbilityDimension = (typeof LOCAL_PILOT_TOY_ABILITY_DIMENSIONS)[number];
export type LocalPilotToyObservationStage = (typeof LOCAL_PILOT_TOY_OBSERVATION_STAGES)[number];
export type LocalPilotToySourceType =
  'professional_standard' | 'manufacturer' | 'retailer' | 'general_web' | 'model_inference';
export type LocalPilotToyDerivation = 'source_statement' | 'model_inference';
export type LocalPilotToyEvidenceLevel =
  'professional' | 'manufacturer' | 'general_web' | 'inference_only';

export type LocalPilotCatalogSource = Readonly<{
  providerId: string;
  candidateId: string;
  retrievedAt: string;
}>;

export type LocalPilotFieldSource = Readonly<{
  field: string;
  origin: 'user' | 'catalog';
  providerId: string | null;
  sourceUrl: string | null;
}>;

type LocalPilotToyLegacyData = Readonly<{
  name: string;
  brand: string | null;
  series: string | null;
  model: string | null;
  barcode: string | null;
  manufacturer: string | null;
  toyType: string | null;
  playDescription: string | null;
  material: string | null;
  recommendedAge: Readonly<{ minimumMonths: number | null; maximumMonths: number | null }>;
  safetyNotes: string | null;
  acquiredOn: string | null;
  acquisitionMethod: string | null;
  tags: readonly string[];
  notes: string | null;
  imageUrl: string | null;
  catalogSource: LocalPilotCatalogSource | null;
  fieldSources: readonly LocalPilotFieldSource[];
}>;

/** Backward-compatible write shape. Holdings fields are optional for v1 callers. */
export type LocalPilotToyData = LocalPilotToyLegacyData & Partial<LocalPilotHoldingFields>;
/** Canonical v2 shape returned by the repository. */
export type LocalPilotToyPayload = LocalPilotToyLegacyData & LocalPilotHoldingFields;
export type LocalPilotToyMutationData = LocalPilotToyData;

export type LocalPilotToyDuplicateMatch = Readonly<{
  toyId: string;
  version: number;
  status: LocalPilotToyStatus;
  holdingStatus: LocalPilotHoldingStatus;
  strength: LocalPilotDuplicateMatchStrength;
  reason: LocalPilotDuplicateMatchReason;
  name: string;
  updatedAt: string;
}>;

export type LocalPilotToyPreflight = Readonly<{
  existingAttempt?: LocalPilotToy;
  matches: readonly LocalPilotToyDuplicateMatch[];
  duplicateConfirmation?: string;
}>;

export type LocalPilotToy = Readonly<{
  toyId: string;
  version: number;
  status: LocalPilotToyStatus;
  toy: LocalPilotToyPayload;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
}>;

export type LocalPilotToyAbilityLinkData = Readonly<{
  dimension: LocalPilotToyAbilityDimension;
  summary: string;
  sourceType: LocalPilotToySourceType;
  derivation: LocalPilotToyDerivation;
  evidenceLevel: LocalPilotToyEvidenceLevel;
  sourceUrls: readonly string[];
  notes: string | null;
}>;

export type LocalPilotToyAbilityLink = Readonly<{
  abilityLinkId: string;
  toyId: string;
  version: number;
  link: LocalPilotToyAbilityLinkData;
  createdAt: string;
  updatedAt: string;
}>;

export type LocalPilotToyChallengeData = Readonly<{
  title: string;
  successCriteria: string | null;
  sortOrder: number;
}>;

export type LocalPilotToyChallenge = Readonly<{
  challengeId: string;
  toyId: string;
  version: number;
  status: 'active' | 'retired';
  challenge: LocalPilotToyChallengeData;
  createdAt: string;
  updatedAt: string;
  retiredAt?: string;
}>;

export type LocalPilotToyPlayEventData = Readonly<{
  occurredOn: string;
  challengeId: string | null;
  playMode: 'guided' | 'independent' | 'shared' | 'other';
  observationStage: LocalPilotToyObservationStage;
  notes: string | null;
}>;

export type LocalPilotToyPlayEvent = Readonly<{
  eventId: string;
  toyId: string;
  version: number;
  event: LocalPilotToyPlayEventData;
  createdAt: string;
  updatedAt: string;
}>;

export type LocalPilotToyDetail = LocalPilotToy &
  Readonly<{
    abilityLinks: readonly LocalPilotToyAbilityLink[];
    challenges: readonly LocalPilotToyChallenge[];
  }>;

export type LocalPilotToyPage = Readonly<{
  items: readonly LocalPilotToy[];
  nextCursor?: string;
}>;
export type LocalPilotToyPlayEventPage = Readonly<{
  items: readonly LocalPilotToyPlayEvent[];
  nextCursor?: string;
}>;

export type LocalPilotToyAssistantContextSelector = 'specific' | 'recent' | 'inventory';
export type ReadLocalPilotToyAssistantContextInput = Readonly<{
  principal: PrincipalTransactionScope;
  selector: LocalPilotToyAssistantContextSelector;
  /** Code-owned, bounded identity terms. Empty when an exact resource is selected. */
  terms: readonly string[];
  /** Exact UI-selected target, including the version the user actually selected. */
  target?: Readonly<{ resourceId: string; version: number }>;
}>;
export type LocalPilotToyAssistantResource = Readonly<{
  toyId: string;
  version: number;
  name: string;
  toyType: string | null;
  updatedAt: string;
}>;
export type LocalPilotToyAssistantPlayEvent = Readonly<{
  eventId: string;
  toyId: string;
  version: number;
  occurredOn: string;
  challengeId: string | null;
  playMode: LocalPilotToyPlayEventData['playMode'];
  observationStage: LocalPilotToyObservationStage;
  notes: string | null;
  updatedAt: string;
}>;
/** Resource-design metadata only. It is not evidence of this child's demonstrated ability. */
export type LocalPilotToyAssistantPotentialAbilityLink = Readonly<{
  abilityLinkId: string;
  toyId: string;
  version: number;
  dimension: LocalPilotToyAbilityDimension;
  summary: string;
  sourceType: LocalPilotToySourceType;
  derivation: LocalPilotToyDerivation;
  evidenceLevel: LocalPilotToyEvidenceLevel;
  updatedAt: string;
}>;
export type LocalPilotToyAssistantChallenge = Readonly<{
  challengeId: string;
  toyId: string;
  version: number;
  status: 'active' | 'retired';
  title: string;
  successCriteria: string | null;
  sortOrder: number;
  updatedAt: string;
}>;
export type LocalPilotToyAssistantContext = Readonly<{
  selector: LocalPilotToyAssistantContextSelector;
  resources: readonly LocalPilotToyAssistantResource[];
  events: readonly LocalPilotToyAssistantPlayEvent[];
  potentialAbilityLinks: readonly LocalPilotToyAssistantPotentialAbilityLink[];
  challenges: readonly LocalPilotToyAssistantChallenge[];
}>;

export type ListLocalPilotToysInput = Readonly<{
  principal: PrincipalTransactionScope;
  status?: LocalPilotToyStatus;
  holdingStatus?: LocalPilotHoldingStatus;
  query?: string;
  cursor?: string;
  limit?: number;
}>;
export type GetLocalPilotToyInput = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
}>;
export type CreateLocalPilotToyInput = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  idempotencyKey: string;
  toy: LocalPilotToyMutationData;
  createAnyway?: true;
  duplicateConfirmation?: string;
}>;
export type UpdateLocalPilotToyInput = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  expectedVersion: number;
  toy: LocalPilotToyMutationData;
}>;
export type PreflightLocalPilotToyInput = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  toy: LocalPilotToyMutationData;
}>;
export type LocalPilotToyLifecycleInput = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  expectedVersion: number;
}>;
export type DeleteLocalPilotToyInput = LocalPilotToyLifecycleInput &
  Readonly<{ confirmCascade: true }>;

type NestedCreateInput<T, K extends string> = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  idempotencyKey: string;
}> &
  Readonly<Record<K, string>> &
  Readonly<{ data: T }>;
type NestedUpdateInput<T, K extends string> = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  expectedVersion: number;
}> &
  Readonly<Record<K, string>> &
  Readonly<{ data: T }>;
type NestedLifecycleInput<K extends string> = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  expectedVersion: number;
}> &
  Readonly<Record<K, string>>;

export type CreateLocalPilotToyAbilityLinkInput = NestedCreateInput<
  LocalPilotToyAbilityLinkData,
  'abilityLinkId'
>;
export type UpdateLocalPilotToyAbilityLinkInput = NestedUpdateInput<
  LocalPilotToyAbilityLinkData,
  'abilityLinkId'
>;
export type LocalPilotToyAbilityLinkLifecycleInput = NestedLifecycleInput<'abilityLinkId'>;
export type CreateLocalPilotToyChallengeInput = NestedCreateInput<
  LocalPilotToyChallengeData,
  'challengeId'
>;
export type UpdateLocalPilotToyChallengeInput = NestedUpdateInput<
  LocalPilotToyChallengeData,
  'challengeId'
>;
export type LocalPilotToyChallengeLifecycleInput = NestedLifecycleInput<'challengeId'>;
export type CreateLocalPilotToyPlayEventInput = NestedCreateInput<
  LocalPilotToyPlayEventData,
  'eventId'
>;
export type UpdateLocalPilotToyPlayEventInput = NestedUpdateInput<
  LocalPilotToyPlayEventData,
  'eventId'
>;
export type LocalPilotToyPlayEventLifecycleInput = NestedLifecycleInput<'eventId'>;
export type ListLocalPilotToyNestedInput = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
}>;
export type ListLocalPilotToyPlayEventsInput = ListLocalPilotToyNestedInput &
  Readonly<{ cursor?: string; limit?: number }>;

export type PgLocalPilotToyRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
  fieldProtector?: FieldProtector;
}>;

export class LocalPilotToyValidationError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_INVALID';
  constructor() {
    super('Local pilot toy input is invalid');
    this.name = 'LocalPilotToyValidationError';
  }
}
export class LocalPilotToyAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_AUTHORITY_UNAVAILABLE';
  constructor() {
    super('Local pilot toy authority is unavailable');
    this.name = 'LocalPilotToyAuthorityError';
  }
}
export class LocalPilotToyNotFoundError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_NOT_FOUND';
  constructor() {
    super('Local pilot toy record was not found');
    this.name = 'LocalPilotToyNotFoundError';
  }
}
export class LocalPilotToyVersionConflictError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_VERSION_CONFLICT';
  constructor() {
    super('Local pilot toy version conflicts with current state');
    this.name = 'LocalPilotToyVersionConflictError';
  }
}
export class LocalPilotToyDuplicateConfirmationError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_DUPLICATE_CONFIRMATION_REQUIRED';
  constructor() {
    super('Local pilot toy duplicate confirmation is required');
    this.name = 'LocalPilotToyDuplicateConfirmationError';
  }
}
export class LocalPilotToyCapacityError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_CAPACITY_REACHED';
  constructor() {
    super('Local pilot toy capacity has been reached');
    this.name = 'LocalPilotToyCapacityError';
  }
}
export class LocalPilotToyReferencedError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_RECORD_REFERENCED';
  constructor() {
    super('Local pilot toy challenge is referenced by an event');
    this.name = 'LocalPilotToyReferencedError';
  }
}
export class LocalPilotToyProfileRequiredError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_PROFILE_REQUIRED';
  constructor() {
    super('A confirmed child profile is required for toy events');
    this.name = 'LocalPilotToyProfileRequiredError';
  }
}
export class LocalPilotToyPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_TOY_PERSISTENCE_FAILED';
  constructor() {
    super('Local pilot toy persistence failed');
    this.name = 'LocalPilotToyPersistenceError';
  }
}

const requireAuthority = createFamilyRecordAuthorityGuard(
  LocalPilotToyAuthorityError,
  LocalPilotToyPersistenceError,
);

const ERRORS: ResourceErrors = Object.freeze({
  persistence: () => new LocalPilotToyPersistenceError(),
  profileRequired: () => new LocalPilotToyProfileRequiredError(),
  validation: () => new LocalPilotToyValidationError(),
});

type NestedConfig<T> = Readonly<{
  editAction: 'child_resource:edit' | 'activity_event:edit';
  deleteAction: 'child_resource:delete' | 'activity_event:delete' | 'toy_ability_link:delete';
  table: string;
  idName: string;
  schemaId: string;
  purpose: string;
  normalize: (value: unknown) => T;
  status: boolean;
  maximum: number;
}>;

const ABILITY_CONFIG: NestedConfig<LocalPilotToyAbilityLinkData> = Object.freeze({
  editAction: 'child_resource:edit',
  deleteAction: 'toy_ability_link:delete',
  table: 'local_pilot_child_toy_ability_links',
  idName: 'abilityLinkId',
  schemaId: ABILITY_SCHEMA_ID,
  purpose: ABILITY_PURPOSE,
  normalize: normalizeAbilityLink,
  status: false,
  maximum: LOCAL_PILOT_TOY_MAX_ABILITY_LINKS,
});
const CHALLENGE_CONFIG: NestedConfig<LocalPilotToyChallengeData> = Object.freeze({
  editAction: 'child_resource:edit',
  deleteAction: 'child_resource:delete',
  table: 'local_pilot_child_toy_challenges',
  idName: 'challengeId',
  schemaId: CHALLENGE_SCHEMA_ID,
  purpose: CHALLENGE_PURPOSE,
  normalize: normalizeChallenge,
  status: true,
  maximum: LOCAL_PILOT_TOY_MAX_CHALLENGES,
});
const EVENT_CONFIG: NestedConfig<LocalPilotToyPlayEventData> = Object.freeze({
  editAction: 'activity_event:edit',
  deleteAction: 'activity_event:delete',
  table: 'local_pilot_child_toy_play_events',
  idName: 'eventId',
  schemaId: EVENT_SCHEMA_ID,
  purpose: EVENT_PURPOSE,
  normalize: normalizePlayEvent,
  status: false,
  maximum: LOCAL_PILOT_TOY_MAX_PLAY_EVENTS,
});

/** Household-scoped encrypted toy inventory, goals, ability links, and dated play events. */
export class PgLocalPilotToyRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;
  readonly #protector: FieldProtector;

  constructor(options: PgLocalPilotToyRepositoryOptions) {
    const candidate = strictRepositoryOptions<PgLocalPilotToyRepositoryOptions>(
      options,
      ERRORS.persistence,
    );
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotToyPersistenceError();
    }
    if (candidate.fieldProtector === undefined) throw new MissingFieldProtectorError();
    this.#transactions = candidate.transactionPort;
    this.#protector = candidate.fieldProtector;
  }

  async list(input: ListLocalPilotToysInput, signal?: AbortSignal): Promise<LocalPilotToyPage> {
    const normalized = normalizeToyListInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        const payloadFilter =
          normalized.holdingStatus !== undefined || normalized.query !== undefined;
        const result = await transaction.query<ProtectedRow>(
          `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
                  archived_at
           FROM local_pilot_child_toys
           WHERE household_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
           ORDER BY created_at DESC, id DESC${payloadFilter ? '' : '\n           LIMIT $5'}`,
          payloadFilter
            ? [
                normalized.principal.householdId,
                normalized.status ?? null,
                normalized.cursor?.createdAt ?? null,
                normalized.cursor?.id ?? null,
              ]
            : [
                normalized.principal.householdId,
                normalized.status ?? null,
                normalized.cursor?.createdAt ?? null,
                normalized.cursor?.id ?? null,
                normalized.limit + 1,
              ],
        );
        const rows = result.rows.map((row) =>
          validProtectedRow(row, normalized.principal.householdId, ERRORS.persistence),
        );
        const toys = await Promise.all(rows.map((row) => this.#toyResult(row, signal)));
        signal?.throwIfAborted();
        if (!payloadFilter) return pageRows(rows, normalized.limit, toys);
        const filtered = toys
          .map((toy, index) => Object.freeze({ toy, row: rows[index]! }))
          .filter(({ toy }) => toyMatchesList(toy, normalized.holdingStatus, normalized.query))
          .slice(0, normalized.limit + 1);
        return pageRows(
          filtered.map(({ row }) => row),
          normalized.limit,
          filtered.map(({ toy }) => toy),
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async preflight(
    input: PreflightLocalPilotToyInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyPreflight> {
    const normalized = normalizePreflightToyInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        const rows = await selectAllToys(transaction, normalized.principal.householdId);
        const toys = await Promise.all(rows.map((row) => this.#toyResult(row, signal)));
        const existingAttempt = toys.find(({ toyId }) => toyId === normalized.toyId);
        return Object.freeze({
          ...(existingAttempt === undefined ? {} : { existingAttempt }),
          ...reviewToyDuplicates(normalized, toys),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  async get(
    input: GetLocalPilotToyInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyDetail | undefined> {
    const normalized = normalizeToyIdentityInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        const row = await selectToy(
          transaction,
          normalized.principal.householdId,
          normalized.toyId,
        );
        if (row === undefined) return undefined;
        const [toy, abilityRows, challengeRows] = await Promise.all([
          this.#toyResult(row, signal),
          selectNested(
            transaction,
            ABILITY_CONFIG,
            normalized.principal.householdId,
            normalized.toyId,
          ),
          selectNested(
            transaction,
            CHALLENGE_CONFIG,
            normalized.principal.householdId,
            normalized.toyId,
          ),
        ]);
        const [abilityLinks, challenges] = await Promise.all([
          Promise.all(
            abilityRows.map((item) => this.#abilityResult(item, normalized.toyId, signal)),
          ),
          Promise.all(
            challengeRows.map((item) => this.#challengeResult(item, normalized.toyId, signal)),
          ),
        ]);
        challenges.sort(compareToyChallenges);
        return Object.freeze({
          ...toy,
          abilityLinks: Object.freeze(abilityLinks),
          challenges: Object.freeze(challenges),
        });
      },
      signal === undefined ? {} : { signal },
    );
  }

  /**
   * Builds the narrow, read-only toy projection used by D2 assistant orchestration.
   * All matching, event selection, and decryption happen under one principal
   * transaction; callers must finish this method before invoking a provider.
   */
  async readAssistantContext(
    input: ReadLocalPilotToyAssistantContextInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyAssistantContext> {
    const normalized = normalizeToyAssistantContextInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        signal?.throwIfAborted();

        if (normalized.selector === 'inventory') {
          const toyRows = await selectActiveToyAssistantInventoryRows(
            transaction,
            normalized.principal.householdId,
          );
          const resources = await this.#assistantToyResources(toyRows, signal);
          return freezeToyAssistantContext(normalized.selector, resources, [], [], []);
        }

        if (normalized.resourceId !== undefined) {
          const row = await selectActiveToyAssistantTargetRow(
            transaction,
            normalized.principal.householdId,
            normalized.resourceId,
          );
          if (row === undefined) throw new LocalPilotToyNotFoundError();
          if (row.version !== normalized.expectedVersion) {
            throw new LocalPilotToyVersionConflictError();
          }
          const resources = await this.#assistantToyResources([row], signal);
          const eventRows = await selectToyAssistantEventRowsForParents(
            transaction,
            normalized.principal.householdId,
            [normalized.resourceId],
          );
          const events = await this.#assistantToyEvents(eventRows, signal);
          const abilityRows = await selectNested(
            transaction,
            ABILITY_CONFIG,
            normalized.principal.householdId,
            normalized.resourceId,
          );
          const challengeRows = await selectNested(
            transaction,
            CHALLENGE_CONFIG,
            normalized.principal.householdId,
            normalized.resourceId,
          );
          const potentialAbilityLinks = await this.#assistantToyPotentialAbilityLinks(
            abilityRows,
            normalized.resourceId,
            signal,
          );
          const challenges = await this.#assistantToyChallenges(
            challengeRows,
            normalized.resourceId,
            events,
            signal,
          );
          return freezeToyAssistantContext(
            normalized.selector,
            resources,
            events,
            potentialAbilityLinks,
            challenges,
          );
        }

        if (normalized.selector === 'recent') {
          const eventRows = await selectRecentToyAssistantEventRows(
            transaction,
            normalized.principal.householdId,
          );
          const toyIds = uniqueParentIds(eventRows, ERRORS.persistence);
          const toyRows = await selectActiveToyAssistantRowsById(
            transaction,
            normalized.principal.householdId,
            toyIds,
          );
          const toys = await this.#assistantToyResources(toyRows, signal);
          const resourcesById = new Map(toys.map((toy) => [toy.toyId, toy]));
          const resources = toyIds.map((toyId) => {
            const resource = resourcesById.get(toyId);
            if (resource === undefined) throw new LocalPilotToyPersistenceError();
            return resource;
          });
          const events = await this.#assistantToyEvents(eventRows, signal);
          return freezeToyAssistantContext(normalized.selector, resources, events, [], []);
        }

        const candidateRows = await selectActiveToyAssistantCandidateRows(
          transaction,
          normalized.principal.householdId,
        );
        const resources = await this.#rankedAssistantToyResources(
          candidateRows,
          normalized.terms,
          signal,
        );
        const eventRows = await selectToyAssistantEventRowsForParents(
          transaction,
          normalized.principal.householdId,
          resources.map(({ toyId }) => toyId),
        );
        const events = await this.#assistantToyEvents(eventRows, signal);
        return freezeToyAssistantContext(normalized.selector, resources, events, [], []);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async create(input: CreateLocalPilotToyInput, signal?: AbortSignal): Promise<LocalPilotToy> {
    const normalized = normalizeCreateToyInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:edit');
        const existing = await selectToy(
          transaction,
          normalized.principal.householdId,
          normalized.toyId,
          true,
        );
        if (existing !== undefined) {
          const revealed = await this.#toyResult(existing, signal);
          if (JSON.stringify(revealed.toy) !== JSON.stringify(normalized.toy)) {
            throw new LocalPilotToyVersionConflictError();
          }
          return revealed;
        }
        const duplicateRows = await selectAllToys(transaction, normalized.principal.householdId);
        const duplicateToys = await Promise.all(
          duplicateRows.map((row) => this.#toyResult(row, signal)),
        );
        const { duplicateConfirmation } = reviewToyDuplicates(normalized, duplicateToys);
        if (normalized.duplicateConfirmation !== duplicateConfirmation) {
          throw new LocalPilotToyDuplicateConfirmationError();
        }
        const count = await countRows(
          transaction,
          'local_pilot_child_toys',
          normalized.principal.householdId,
        );
        if (count >= LOCAL_PILOT_TOY_MAX_RETAINED) throw new LocalPilotToyCapacityError();
        const ciphertext = await protectVersionedPayload(
          this.#protector,
          2,
          TOY_SCHEMA_ID_V2,
          TOY_PURPOSE,
          normalized.principal.householdId,
          normalized.toyId,
          normalized.toy,
          ERRORS.persistence,
        );
        let result: { rowCount: number | null; rows: ProtectedRow[] };
        try {
          result = await transaction.query<ProtectedRow>(
            `INSERT INTO local_pilot_child_toys
               (household_id, id, version, status, payload_ciphertext, idempotency_key,
                created_by_member_id)
             VALUES ($1, $2, 1, 'active', $3, $4, $5)
             ON CONFLICT DO NOTHING
             RETURNING household_id, id, version, status, payload_ciphertext, created_at,
                       updated_at, archived_at`,
            [
              normalized.principal.householdId,
              normalized.toyId,
              Buffer.from(ciphertext),
              normalized.idempotencyKey,
              normalized.principal.memberId,
            ],
          );
        } catch (error) {
          if (postgresErrorCode(error) === '23505') {
            throw new LocalPilotToyVersionConflictError();
          }
          throw new LocalPilotToyPersistenceError();
        }
        if (result.rowCount === 0 && result.rows.length === 0) {
          const replay = await selectToy(
            transaction,
            normalized.principal.householdId,
            normalized.toyId,
            true,
          );
          if (replay === undefined) throw new LocalPilotToyVersionConflictError();
          const revealed = await this.#toyResult(replay, signal);
          if (JSON.stringify(revealed.toy) !== JSON.stringify(normalized.toy)) {
            throw new LocalPilotToyVersionConflictError();
          }
          return revealed;
        }
        if (result.rowCount !== 1 || result.rows.length !== 1)
          throw new LocalPilotToyPersistenceError();
        return await this.#toyResult(
          validProtectedRow(result.rows[0], normalized.principal.householdId, ERRORS.persistence),
          signal,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async update(input: UpdateLocalPilotToyInput, signal?: AbortSignal): Promise<LocalPilotToy> {
    const normalized = normalizeUpdateToyInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:edit');
        const current = await requiredToy(
          transaction,
          normalized.principal.householdId,
          normalized.toyId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        requireActiveToy(current);
        const currentToy = await this.#toyPayload(current, signal);
        const toy = normalized.hasHoldingFields
          ? normalized.toy
          : Object.freeze({
              ...normalized.toy,
              holdingStatus: currentToy.holdingStatus,
              purchaseChannel: currentToy.purchaseChannel,
              purchaseAmount: currentToy.purchaseAmount,
              purchaseCurrency: currentToy.purchaseCurrency,
            });
        const ciphertext = await protectVersionedPayload(
          this.#protector,
          2,
          TOY_SCHEMA_ID_V2,
          TOY_PURPOSE,
          normalized.principal.householdId,
          normalized.toyId,
          toy,
          ERRORS.persistence,
        );
        const result = await transaction.query<ProtectedRow>(
          `UPDATE local_pilot_child_toys
           SET version = version + 1, payload_ciphertext = $4, updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2 AND version = $3
           RETURNING household_id, id, version, status, payload_ciphertext, created_at,
                     updated_at, archived_at`,
          [
            normalized.principal.householdId,
            normalized.toyId,
            normalized.expectedVersion,
            Buffer.from(ciphertext),
          ],
        );
        return await this.#exactToyMutation(result, normalized.principal.householdId, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async archive(input: LocalPilotToyLifecycleInput, signal?: AbortSignal): Promise<LocalPilotToy> {
    return await this.#lifecycle(input, 'active', 'archived', signal);
  }

  async restore(input: LocalPilotToyLifecycleInput, signal?: AbortSignal): Promise<LocalPilotToy> {
    return await this.#lifecycle(input, 'archived', 'active', signal);
  }

  async deleteToy(input: DeleteLocalPilotToyInput, signal?: AbortSignal): Promise<void> {
    const normalized = normalizeDeleteToyInput(input);
    await this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:delete');
        const current = await requiredToy(
          transaction,
          normalized.principal.householdId,
          normalized.toyId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        requireActiveToy(current);
        const result = await transaction.query(
          `DELETE FROM local_pilot_child_toys
           WHERE household_id = $1 AND id = $2 AND version = $3`,
          [normalized.principal.householdId, normalized.toyId, normalized.expectedVersion],
        );
        if (result.rowCount !== 1) throw new LocalPilotToyVersionConflictError();
        signal?.throwIfAborted();
      },
      signal === undefined ? {} : { signal },
    );
  }

  async listAbilityLinks(
    input: ListLocalPilotToyNestedInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotToyAbilityLink[]> {
    const { principal, toyId } = normalizeToyIdentityInput(input);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireAuthority(transaction, principal, 'child_resource:read');
        await requiredToy(transaction, principal.householdId, toyId);
        const rows = await selectNested(transaction, ABILITY_CONFIG, principal.householdId, toyId);
        return Object.freeze(
          await Promise.all(rows.map((row) => this.#abilityResult(row, toyId, signal))),
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async createAbilityLink(
    input: CreateLocalPilotToyAbilityLinkInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyAbilityLink> {
    const normalized = normalizeNestedCreate(input, ABILITY_CONFIG);
    const row = await this.#createNested(normalized, ABILITY_CONFIG, signal);
    return await this.#abilityResult(row, normalized.toyId, signal);
  }

  async updateAbilityLink(
    input: UpdateLocalPilotToyAbilityLinkInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyAbilityLink> {
    const normalized = normalizeNestedUpdate(input, ABILITY_CONFIG);
    const row = await this.#updateNested(normalized, ABILITY_CONFIG, false, signal);
    return await this.#abilityResult(row, normalized.toyId, signal);
  }

  async deleteAbilityLink(
    input: LocalPilotToyAbilityLinkLifecycleInput,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.#deleteNested(
      normalizeNestedLifecycle(input, ABILITY_CONFIG),
      ABILITY_CONFIG,
      false,
      signal,
    );
  }

  async listChallenges(
    input: ListLocalPilotToyNestedInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotToyChallenge[]> {
    const { principal, toyId } = normalizeToyIdentityInput(input);
    return this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireAuthority(transaction, principal, 'child_resource:read');
        await requiredToy(transaction, principal.householdId, toyId);
        const rows = await selectNested(
          transaction,
          CHALLENGE_CONFIG,
          principal.householdId,
          toyId,
        );
        const challenges = await Promise.all(
          rows.map((row) => this.#challengeResult(row, toyId, signal)),
        );
        challenges.sort(compareToyChallenges);
        return Object.freeze(challenges);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async createChallenge(
    input: CreateLocalPilotToyChallengeInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyChallenge> {
    const normalized = normalizeNestedCreate(input, CHALLENGE_CONFIG);
    const row = await this.#createNested(normalized, CHALLENGE_CONFIG, signal);
    return await this.#challengeResult(row, normalized.toyId, signal);
  }

  async updateChallenge(
    input: UpdateLocalPilotToyChallengeInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyChallenge> {
    const normalized = normalizeNestedUpdate(input, CHALLENGE_CONFIG);
    const row = await this.#updateNested(normalized, CHALLENGE_CONFIG, true, signal);
    return await this.#challengeResult(row, normalized.toyId, signal);
  }

  async retireChallenge(
    input: LocalPilotToyChallengeLifecycleInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyChallenge> {
    const normalized = normalizeNestedLifecycle(input, CHALLENGE_CONFIG);
    const row = await this.#retireNested(normalized, CHALLENGE_CONFIG, signal);
    return await this.#challengeResult(row, normalized.toyId, signal);
  }

  async deleteChallenge(
    input: LocalPilotToyChallengeLifecycleInput,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.#deleteNested(
      normalizeNestedLifecycle(input, CHALLENGE_CONFIG),
      CHALLENGE_CONFIG,
      true,
      signal,
    );
  }

  async listPlayEvents(
    input: ListLocalPilotToyPlayEventsInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyPlayEventPage> {
    const normalized = normalizeEventList(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:read');
        await requiredToy(transaction, normalized.principal.householdId, normalized.toyId);
        const result = await transaction.query<ProtectedRow>(
          `SELECT household_id, toy_id AS parent_id, id, version, payload_ciphertext,
                  occurred_on, created_at, updated_at
           FROM local_pilot_child_toy_play_events
           WHERE household_id = $1 AND toy_id = $2
             AND ($3::date IS NULL OR (occurred_on, created_at, id) <
                  ($3::date, $4::timestamptz, $5::uuid))
           ORDER BY occurred_on DESC, created_at DESC, id DESC LIMIT $6`,
          [
            normalized.principal.householdId,
            normalized.toyId,
            normalized.cursor?.occurredOn ?? null,
            normalized.cursor?.createdAt ?? null,
            normalized.cursor?.id ?? null,
            normalized.limit + 1,
          ],
        );
        const rows = result.rows.map((row) =>
          validProtectedRow(
            row,
            normalized.principal.householdId,
            ERRORS.persistence,
            normalized.toyId,
          ),
        );
        const events = await Promise.all(
          rows.map((row) => this.#eventResult(row, normalized.toyId, signal)),
        );
        return pageEventRows(rows, normalized.limit, events, ERRORS.persistence);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async createPlayEvent(
    input: CreateLocalPilotToyPlayEventInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyPlayEvent> {
    const normalized = normalizeNestedCreate(input, EVENT_CONFIG);
    const row = await this.#createNested(
      normalized,
      EVENT_CONFIG,
      signal,
      normalized.data.occurredOn,
    );
    return await this.#eventResult(row, normalized.toyId, signal);
  }

  async updatePlayEvent(
    input: UpdateLocalPilotToyPlayEventInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyPlayEvent> {
    const normalized = normalizeNestedUpdate(input, EVENT_CONFIG);
    const row = await this.#updateNested(
      normalized,
      EVENT_CONFIG,
      false,
      signal,
      normalized.data.occurredOn,
    );
    return await this.#eventResult(row, normalized.toyId, signal);
  }

  async deletePlayEvent(
    input: LocalPilotToyPlayEventLifecycleInput,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.#deleteNested(
      normalizeNestedLifecycle(input, EVENT_CONFIG),
      EVENT_CONFIG,
      false,
      signal,
    );
  }

  async #lifecycle(
    input: LocalPilotToyLifecycleInput,
    from: LocalPilotToyStatus,
    to: LocalPilotToyStatus,
    signal?: AbortSignal,
  ): Promise<LocalPilotToy> {
    const normalized = normalizeToyLifecycleInput(input);
    return this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireAuthority(transaction, normalized.principal, 'child_resource:archive_restore');
        const current = await requiredToy(
          transaction,
          normalized.principal.householdId,
          normalized.toyId,
          true,
        );
        requireVersion(current, normalized.expectedVersion);
        if (current.status === to) return await this.#toyResult(current, signal);
        if (current.status !== from || current.version >= MAX_VERSION)
          throw new LocalPilotToyVersionConflictError();
        const result = await transaction.query<ProtectedRow>(
          `UPDATE local_pilot_child_toys
           SET version = version + 1, status = $4,
               archived_at = CASE WHEN $4 = 'archived' THEN statement_timestamp() ELSE NULL END,
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND id = $2 AND version = $3 AND status = $5
           RETURNING household_id, id, version, status, payload_ciphertext, created_at,
                     updated_at, archived_at`,
          [
            normalized.principal.householdId,
            normalized.toyId,
            normalized.expectedVersion,
            to,
            from,
          ],
        );
        return await this.#exactToyMutation(result, normalized.principal.householdId, signal);
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #createNested<T>(
    input: NormalizedNestedCreate<T>,
    config: NestedConfig<T>,
    signal?: AbortSignal,
    occurredOn?: string,
  ): Promise<ValidProtectedRow> {
    return this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(transaction, input.principal, config.editAction);
        const parent = await requiredToy(
          transaction,
          input.principal.householdId,
          input.toyId,
          true,
        );
        const existing = await selectNestedById(
          transaction,
          config,
          input.principal.householdId,
          input.toyId,
          input.id,
          true,
        );
        if (existing !== undefined) {
          const revealed = await revealPayload(
            this.#protector,
            config.schemaId,
            config.purpose,
            existing,
            config.normalize,
            ERRORS.persistence,
            signal,
          );
          if (JSON.stringify(revealed) !== JSON.stringify(input.data)) {
            throw new LocalPilotToyVersionConflictError();
          }
          return existing;
        }
        requireActiveToy(parent);
        if (occurredOn !== undefined) {
          await requireOccurredOnWithinConfirmedProfile(
            transaction,
            this.#protector,
            input.principal,
            occurredOn,
            ERRORS,
            signal,
          );
        }
        if (config === ABILITY_CONFIG) {
          const existingRows = await selectNested(
            transaction,
            ABILITY_CONFIG,
            input.principal.householdId,
            input.toyId,
          );
          const links = await Promise.all(
            existingRows.map((row) =>
              revealPayload(
                this.#protector,
                ABILITY_SCHEMA_ID,
                ABILITY_PURPOSE,
                row,
                normalizeAbilityLink,
                ERRORS.persistence,
                signal,
              ),
            ),
          );
          if (
            links.some(
              ({ dimension }) =>
                dimension === (input.data as LocalPilotToyAbilityLinkData).dimension,
            )
          ) {
            throw new LocalPilotToyVersionConflictError();
          }
        }
        if (
          (await countRows(
            transaction,
            config.table,
            input.principal.householdId,
            ...(config === EVENT_CONFIG ? [] : ['toy_id', input.toyId]),
          )) >= config.maximum
        ) {
          throw new LocalPilotToyCapacityError();
        }
        if (
          config === EVENT_CONFIG &&
          (input.data as LocalPilotToyPlayEventData).challengeId !== null
        ) {
          await requireActiveChallenge(
            transaction,
            input.principal.householdId,
            input.toyId,
            (input.data as LocalPilotToyPlayEventData).challengeId as string,
          );
        }
        const ciphertext = await protectPayload(
          this.#protector,
          config.schemaId,
          config.purpose,
          input.principal.householdId,
          input.id,
          input.data,
          ERRORS.persistence,
        );
        const statusColumns = config.status ? ', status' : '';
        const statusValues = config.status ? ", 'active'" : '';
        const eventColumn = config === EVENT_CONFIG ? ', challenge_id, occurred_on' : '';
        const eventValue = config === EVENT_CONFIG ? ', $7, $8' : '';
        let result;
        try {
          result = await transaction.query<ProtectedRow>(
            `INSERT INTO ${config.table}
               (household_id, toy_id, id, version${statusColumns}, payload_ciphertext,
                idempotency_key, created_by_member_id${eventColumn})
             VALUES ($1, $2, $3, 1${statusValues}, $4, $5, $6${eventValue})
             RETURNING household_id, toy_id AS parent_id, id, version${statusColumns},
                       payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
                       created_at, updated_at${config.status ? ', retired_at' : ''}`,
            [
              input.principal.householdId,
              input.toyId,
              input.id,
              Buffer.from(ciphertext),
              input.idempotencyKey,
              input.principal.memberId,
              ...(config === EVENT_CONFIG
                ? [(input.data as LocalPilotToyPlayEventData).challengeId, occurredOn]
                : []),
            ],
          );
        } catch (error) {
          if (postgresErrorCode(error) === '23505') {
            throw new LocalPilotToyVersionConflictError();
          }
          throw new LocalPilotToyPersistenceError();
        }
        if (result.rowCount !== 1 || result.rows.length !== 1)
          throw new LocalPilotToyPersistenceError();
        return validProtectedRow(
          result.rows[0],
          input.principal.householdId,
          ERRORS.persistence,
          input.toyId,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #updateNested<T>(
    input: NormalizedNestedUpdate<T>,
    config: NestedConfig<T>,
    blockWhenReferenced: boolean,
    signal?: AbortSignal,
    occurredOn?: string,
  ): Promise<ValidProtectedRow> {
    return this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(transaction, input.principal, config.editAction);
        requireActiveToy(
          await requiredToy(transaction, input.principal.householdId, input.toyId, true),
        );
        if (occurredOn !== undefined) {
          await requireOccurredOnWithinConfirmedProfile(
            transaction,
            this.#protector,
            input.principal,
            occurredOn,
            ERRORS,
            signal,
          );
        }
        const current = await requiredNested(
          transaction,
          config,
          input.principal.householdId,
          input.toyId,
          input.id,
          true,
        );
        requireVersion(current, input.expectedVersion);
        if (config === ABILITY_CONFIG) {
          const existingRows = await selectNested(
            transaction,
            ABILITY_CONFIG,
            input.principal.householdId,
            input.toyId,
          );
          const links = await Promise.all(
            existingRows
              .filter(({ id }) => id !== input.id)
              .map((row) =>
                revealPayload(
                  this.#protector,
                  ABILITY_SCHEMA_ID,
                  ABILITY_PURPOSE,
                  row,
                  normalizeAbilityLink,
                  ERRORS.persistence,
                  signal,
                ),
              ),
          );
          if (
            links.some(
              ({ dimension }) =>
                dimension === (input.data as LocalPilotToyAbilityLinkData).dimension,
            )
          ) {
            throw new LocalPilotToyVersionConflictError();
          }
        }
        if (
          blockWhenReferenced &&
          (await challengeReferenceCount(
            transaction,
            input.principal.householdId,
            input.toyId,
            input.id,
          )) > 0
        ) {
          throw new LocalPilotToyReferencedError();
        }
        const challengeId =
          config === EVENT_CONFIG ? (input.data as LocalPilotToyPlayEventData).challengeId : null;
        let previousChallengeId: string | null | undefined;
        if (config === EVENT_CONFIG) {
          previousChallengeId = (
            await revealPayload(
              this.#protector,
              EVENT_SCHEMA_ID,
              EVENT_PURPOSE,
              current,
              normalizePlayEvent,
              ERRORS.persistence,
              signal,
            )
          ).challengeId;
        }
        if (challengeId !== null && challengeId !== previousChallengeId) {
          await requireActiveChallenge(
            transaction,
            input.principal.householdId,
            input.toyId,
            challengeId,
          );
        }
        const ciphertext = await protectPayload(
          this.#protector,
          config.schemaId,
          config.purpose,
          input.principal.householdId,
          input.id,
          input.data,
          ERRORS.persistence,
        );
        const result = await transaction.query<ProtectedRow>(
          `UPDATE ${config.table}
           SET version = version + 1, payload_ciphertext = $5,
               ${config === EVENT_CONFIG ? 'challenge_id = $6, occurred_on = $7,' : ''}
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND toy_id = $2 AND id = $3 AND version = $4
             ${config.status ? "AND status = 'active'" : ''}
           RETURNING household_id, toy_id AS parent_id, id, version${config.status ? ', status' : ''},
                     payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
                     created_at, updated_at${config.status ? ', retired_at' : ''}`,
          [
            input.principal.householdId,
            input.toyId,
            input.id,
            input.expectedVersion,
            Buffer.from(ciphertext),
            ...(config === EVENT_CONFIG
              ? [(input.data as LocalPilotToyPlayEventData).challengeId, occurredOn]
              : []),
          ],
        );
        if (result.rowCount !== 1 || result.rows.length !== 1)
          throw new LocalPilotToyVersionConflictError();
        return validProtectedRow(
          result.rows[0],
          input.principal.householdId,
          ERRORS.persistence,
          input.toyId,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #retireNested<T>(
    input: NormalizedNestedLifecycle,
    config: NestedConfig<T>,
    signal?: AbortSignal,
  ): Promise<ValidProtectedRow> {
    return this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(
          transaction,
          input.principal,
          'child_resource:retire_goal_or_challenge',
        );
        const parent = await requiredToy(
          transaction,
          input.principal.householdId,
          input.toyId,
          true,
        );
        const current = await requiredNested(
          transaction,
          config,
          input.principal.householdId,
          input.toyId,
          input.id,
          true,
        );
        requireVersion(current, input.expectedVersion);
        if (current.status === 'retired') return current;
        requireActiveToy(parent);
        const result = await transaction.query<ProtectedRow>(
          `UPDATE ${config.table}
           SET version = version + 1, status = 'retired', retired_at = statement_timestamp(),
               updated_at = statement_timestamp()
           WHERE household_id = $1 AND toy_id = $2 AND id = $3 AND version = $4 AND status = 'active'
           RETURNING household_id, toy_id AS parent_id, id, version, status, payload_ciphertext,
                     created_at, updated_at, retired_at`,
          [input.principal.householdId, input.toyId, input.id, input.expectedVersion],
        );
        if (result.rowCount !== 1 || result.rows.length !== 1)
          throw new LocalPilotToyVersionConflictError();
        signal?.throwIfAborted();
        return validProtectedRow(
          result.rows[0],
          input.principal.householdId,
          ERRORS.persistence,
          input.toyId,
        );
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #deleteNested<T>(
    input: NormalizedNestedLifecycle,
    config: NestedConfig<T>,
    blockWhenReferenced: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.#transactions.withPrincipalTransaction(
      input.principal,
      async (transaction) => {
        await requireAuthority(transaction, input.principal, config.deleteAction);
        requireActiveToy(
          await requiredToy(transaction, input.principal.householdId, input.toyId, true),
        );
        const current = await requiredNested(
          transaction,
          config,
          input.principal.householdId,
          input.toyId,
          input.id,
          true,
        );
        requireVersion(current, input.expectedVersion);
        if (
          blockWhenReferenced &&
          (await challengeReferenceCount(
            transaction,
            input.principal.householdId,
            input.toyId,
            input.id,
          )) > 0
        ) {
          throw new LocalPilotToyReferencedError();
        }
        const result = await transaction.query(
          `DELETE FROM ${config.table}
           WHERE household_id = $1 AND toy_id = $2 AND id = $3 AND version = $4`,
          [input.principal.householdId, input.toyId, input.id, input.expectedVersion],
        );
        if (result.rowCount !== 1) throw new LocalPilotToyVersionConflictError();
        signal?.throwIfAborted();
      },
      signal === undefined ? {} : { signal },
    );
  }

  async #toyResult(row: ValidProtectedRow, signal?: AbortSignal): Promise<LocalPilotToy> {
    const toy = await this.#toyPayload(row, signal);
    const status = validToyStatus(row.status, ERRORS.persistence);
    return Object.freeze({
      toyId: row.id,
      version: row.version,
      status,
      toy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.archivedAt === undefined ? {} : { archivedAt: row.archivedAt }),
    });
  }

  async #toyPayload(row: ValidProtectedRow, signal?: AbortSignal): Promise<LocalPilotToyPayload> {
    return await revealVersionedPayload(
      this.#protector,
      TOY_PURPOSE,
      row,
      [
        Object.freeze({
          version: 1,
          schemaId: TOY_SCHEMA_ID_V1,
          normalize: normalizeLegacyToy,
          upgrade: (legacy: unknown) =>
            Object.freeze({
              ...(legacy as LocalPilotToyLegacyData),
              ...defaultHoldingFields(),
            }),
        }),
        Object.freeze({
          version: 2,
          schemaId: TOY_SCHEMA_ID_V2,
          normalize: normalizeToy,
          upgrade: (value: unknown) => value as LocalPilotToyPayload,
        }),
      ],
      ERRORS.persistence,
      signal,
    );
  }

  async #abilityResult(
    row: ValidProtectedRow,
    toyId: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyAbilityLink> {
    return Object.freeze({
      abilityLinkId: row.id,
      toyId,
      version: row.version,
      link: await revealPayload(
        this.#protector,
        ABILITY_SCHEMA_ID,
        ABILITY_PURPOSE,
        row,
        normalizeAbilityLink,
        ERRORS.persistence,
        signal,
      ),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  async #challengeResult(
    row: ValidProtectedRow,
    toyId: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyChallenge> {
    const status = row.status;
    if (status !== 'active' && status !== 'retired') throw new LocalPilotToyPersistenceError();
    return Object.freeze({
      challengeId: row.id,
      toyId,
      version: row.version,
      status,
      challenge: await revealPayload(
        this.#protector,
        CHALLENGE_SCHEMA_ID,
        CHALLENGE_PURPOSE,
        row,
        normalizeChallenge,
        ERRORS.persistence,
        signal,
      ),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.retiredAt === undefined ? {} : { retiredAt: row.retiredAt }),
    });
  }

  async #eventResult(
    row: ValidProtectedRow,
    toyId: string,
    signal?: AbortSignal,
  ): Promise<LocalPilotToyPlayEvent> {
    const event = await revealPayload(
      this.#protector,
      EVENT_SCHEMA_ID,
      EVENT_PURPOSE,
      row,
      normalizePlayEvent,
      ERRORS.persistence,
      signal,
    );
    if (row.occurredOn !== event.occurredOn) throw new LocalPilotToyPersistenceError();
    return Object.freeze({
      eventId: row.id,
      toyId,
      version: row.version,
      event,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  async #assistantToyResources(
    rows: readonly ValidProtectedRow[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotToyAssistantResource[]> {
    const resources: LocalPilotToyAssistantResource[] = [];
    for (const row of rows) {
      const toy = await this.#toyResult(row, signal);
      if (toy.status !== 'active') throw new LocalPilotToyPersistenceError();
      resources.push(
        Object.freeze({
          toyId: toy.toyId,
          version: toy.version,
          name: toy.toy.name,
          toyType: toy.toy.toyType,
          updatedAt: toy.updatedAt,
        }),
      );
      signal?.throwIfAborted();
    }
    return Object.freeze(resources);
  }

  async #rankedAssistantToyResources(
    rows: readonly ValidProtectedRow[],
    terms: readonly string[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotToyAssistantResource[]> {
    const candidates: Array<Readonly<{ resource: LocalPilotToyAssistantResource; score: number }>> =
      [];
    for (const row of rows) {
      const toy = await this.#toyResult(row, signal);
      if (toy.status !== 'active') throw new LocalPilotToyPersistenceError();
      const score = toyAssistantMatchScore(toy.toy, terms);
      if (score > 0) {
        candidates.push(
          Object.freeze({
            score,
            resource: Object.freeze({
              toyId: toy.toyId,
              version: toy.version,
              name: toy.toy.name,
              toyType: toy.toy.toyType,
              updatedAt: toy.updatedAt,
            }),
          }),
        );
      }
      signal?.throwIfAborted();
    }
    candidates.sort(compareToyAssistantCandidates);
    return Object.freeze(
      candidates
        .slice(0, LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES)
        .map(({ resource }) => resource),
    );
  }

  async #assistantToyEvents(
    rows: readonly ValidProtectedRow[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotToyAssistantPlayEvent[]> {
    const events: LocalPilotToyAssistantPlayEvent[] = [];
    for (const row of rows) {
      if (row.parentId === undefined) throw new LocalPilotToyPersistenceError();
      const revealed = await this.#eventResult(row, row.parentId, signal);
      events.push(
        Object.freeze({
          eventId: revealed.eventId,
          toyId: revealed.toyId,
          version: revealed.version,
          occurredOn: revealed.event.occurredOn,
          challengeId: revealed.event.challengeId,
          playMode: revealed.event.playMode,
          observationStage: revealed.event.observationStage,
          notes: assistantNote(revealed.event.notes),
          updatedAt: revealed.updatedAt,
        }),
      );
      signal?.throwIfAborted();
    }
    return Object.freeze(events);
  }

  async #assistantToyPotentialAbilityLinks(
    rows: readonly ValidProtectedRow[],
    toyId: string,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotToyAssistantPotentialAbilityLink[]> {
    if (rows.length > LOCAL_PILOT_TOY_MAX_ABILITY_LINKS) {
      throw new LocalPilotToyPersistenceError();
    }
    const links = await Promise.all(
      rows.map(async (row) => await this.#abilityResult(row, toyId, signal)),
    );
    links.sort(
      (left, right) =>
        left.link.dimension.localeCompare(right.link.dimension) ||
        left.abilityLinkId.localeCompare(right.abilityLinkId),
    );
    return Object.freeze(
      links.slice(0, LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_POTENTIAL_ABILITY_LINKS).map((link) =>
        Object.freeze({
          abilityLinkId: link.abilityLinkId,
          toyId: link.toyId,
          version: link.version,
          dimension: link.link.dimension,
          summary: link.link.summary,
          sourceType: link.link.sourceType,
          derivation: link.link.derivation,
          evidenceLevel: link.link.evidenceLevel,
          updatedAt: link.updatedAt,
        }),
      ),
    );
  }

  async #assistantToyChallenges(
    rows: readonly ValidProtectedRow[],
    toyId: string,
    events: readonly LocalPilotToyAssistantPlayEvent[],
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotToyAssistantChallenge[]> {
    if (rows.length > LOCAL_PILOT_TOY_MAX_CHALLENGES) {
      throw new LocalPilotToyPersistenceError();
    }
    const challenges = await Promise.all(
      rows.map(async (row) => await this.#challengeResult(row, toyId, signal)),
    );
    challenges.sort(compareToyChallenges);
    const byId = new Map(challenges.map((challenge) => [challenge.challengeId, challenge]));
    const selected: LocalPilotToyChallenge[] = [];
    for (const event of events) {
      if (
        event.challengeId === null ||
        selected.some(({ challengeId }) => challengeId === event.challengeId)
      ) {
        continue;
      }
      const challenge = byId.get(event.challengeId);
      if (challenge === undefined) throw new LocalPilotToyPersistenceError();
      selected.push(challenge);
    }
    for (const challenge of challenges) {
      if (
        selected.length >= LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_CHALLENGES ||
        challenge.status !== 'active' ||
        selected.some(({ challengeId }) => challengeId === challenge.challengeId)
      ) {
        continue;
      }
      selected.push(challenge);
    }
    return Object.freeze(
      selected.slice(0, LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_CHALLENGES).map((challenge) =>
        Object.freeze({
          challengeId: challenge.challengeId,
          toyId: challenge.toyId,
          version: challenge.version,
          status: challenge.status,
          title: challenge.challenge.title,
          successCriteria: challenge.challenge.successCriteria,
          sortOrder: challenge.challenge.sortOrder,
          updatedAt: challenge.updatedAt,
        }),
      ),
    );
  }

  async #exactToyMutation(
    result: { rowCount: number | null; rows: ProtectedRow[] },
    householdId: string,
    signal?: AbortSignal,
  ) {
    if (result.rowCount !== 1 || result.rows.length !== 1)
      throw new LocalPilotToyVersionConflictError();
    return await this.#toyResult(
      validProtectedRow(result.rows[0], householdId, ERRORS.persistence),
      signal,
    );
  }
}

type NormalizedNestedCreate<T> = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  id: string;
  idempotencyKey: string;
  data: T;
}>;
type NormalizedNestedUpdate<T> = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  id: string;
  expectedVersion: number;
  data: T;
}>;
type NormalizedNestedLifecycle = Readonly<{
  principal: PrincipalTransactionScope;
  toyId: string;
  id: string;
  expectedVersion: number;
}>;

async function selectActiveToyAssistantTargetRow(
  transaction: Queryable,
  householdId: string,
  toyId: string,
): Promise<ValidProtectedRow | undefined> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_toys
     WHERE household_id = $1 AND id = $2 AND status = 'active'
     FOR SHARE`,
    [householdId, toyId],
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) {
    throw new LocalPilotToyPersistenceError();
  }
  const row = validProtectedRow(result.rows[0], householdId, ERRORS.persistence);
  if (row.id !== toyId || row.status !== 'active') throw new LocalPilotToyPersistenceError();
  return row;
}

async function selectActiveToyAssistantCandidateRows(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_toys
     WHERE household_id = $1 AND status = 'active'
     ORDER BY updated_at DESC, id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_TOY_MAX_RETAINED + 1],
  );
  return boundedToyAssistantRows(result, householdId, LOCAL_PILOT_TOY_MAX_RETAINED, undefined);
}

async function selectActiveToyAssistantInventoryRows(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_toys
     WHERE household_id = $1 AND status = 'active'
     ORDER BY updated_at DESC, id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES],
  );
  return boundedToyAssistantRows(
    result,
    householdId,
    LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES,
    undefined,
  );
}

async function selectActiveToyAssistantRowsById(
  transaction: Queryable,
  householdId: string,
  toyIds: readonly string[],
): Promise<readonly ValidProtectedRow[]> {
  if (toyIds.length === 0) return Object.freeze([]);
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_toys
     WHERE household_id = $1 AND status = 'active' AND id = ANY($2::uuid[])
     ORDER BY updated_at DESC, id DESC
     LIMIT $3`,
    [householdId, toyIds, LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES + 1],
  );
  const rows = boundedToyAssistantRows(
    result,
    householdId,
    LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES,
    undefined,
  );
  const expectedIds = new Set(toyIds);
  if (
    expectedIds.size !== toyIds.length ||
    rows.length !== toyIds.length ||
    rows.some((row) => !expectedIds.has(row.id))
  ) {
    throw new LocalPilotToyPersistenceError();
  }
  return rows;
}

async function selectRecentToyAssistantEventRows(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT play_event.household_id, play_event.toy_id AS parent_id, play_event.id,
            play_event.version, play_event.payload_ciphertext, play_event.occurred_on,
            play_event.created_at, play_event.updated_at
     FROM local_pilot_child_toy_play_events AS play_event
     INNER JOIN local_pilot_child_toys AS toy
       ON toy.household_id = play_event.household_id AND toy.id = play_event.toy_id
     WHERE play_event.household_id = $1 AND toy.status = 'active'
     ORDER BY play_event.occurred_on DESC, play_event.created_at DESC, play_event.id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_EVENTS],
  );
  return sortedToyAssistantEventRows(
    boundedToyAssistantRows(
      result,
      householdId,
      LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_EVENTS,
      undefined,
    ),
  );
}

async function selectToyAssistantEventRowsForParents(
  transaction: Queryable,
  householdId: string,
  toyIds: readonly string[],
): Promise<readonly ValidProtectedRow[]> {
  if (toyIds.length === 0) return Object.freeze([]);
  const parentIds = new Set(toyIds);
  if (
    parentIds.size !== toyIds.length ||
    toyIds.length > LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES
  ) {
    throw new LocalPilotToyPersistenceError();
  }
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, toy_id AS parent_id, id, version, payload_ciphertext,
            occurred_on, created_at, updated_at
     FROM local_pilot_child_toy_play_events
     WHERE household_id = $1 AND toy_id = ANY($2::uuid[])
     ORDER BY occurred_on DESC, created_at DESC, id DESC
     LIMIT $3`,
    [householdId, toyIds, LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_EVENTS],
  );
  const rows = boundedToyAssistantRows(
    result,
    householdId,
    LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_EVENTS,
    parentIds,
  );
  return sortedToyAssistantEventRows(rows);
}

function boundedToyAssistantRows(
  result: Readonly<{ rowCount: number | null; rows: readonly ProtectedRow[] }>,
  householdId: string,
  maximum: number,
  allowedParentIds: ReadonlySet<string> | undefined,
): readonly ValidProtectedRow[] {
  if (result.rowCount !== result.rows.length || result.rows.length > maximum) {
    throw new LocalPilotToyPersistenceError();
  }
  const rows = result.rows.map((row) => validProtectedRow(row, householdId, ERRORS.persistence));
  if (
    allowedParentIds !== undefined &&
    rows.some((row) => row.parentId === undefined || !allowedParentIds.has(row.parentId))
  ) {
    throw new LocalPilotToyPersistenceError();
  }
  return Object.freeze(rows);
}

function sortedToyAssistantEventRows(
  rows: readonly ValidProtectedRow[],
): readonly ValidProtectedRow[] {
  const sorted = [...rows];
  sorted.sort((left, right) => {
    if (left.occurredOn === undefined || right.occurredOn === undefined) {
      throw new LocalPilotToyPersistenceError();
    }
    return (
      compareDescendingText(left.occurredOn, right.occurredOn) ||
      compareDescendingText(left.createdAt, right.createdAt) ||
      compareDescendingText(left.id, right.id)
    );
  });
  return Object.freeze(sorted);
}

function uniqueParentIds(
  rows: readonly ValidProtectedRow[],
  persistence: () => Error,
): readonly string[] {
  const parentIds: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.parentId === undefined) throw persistence();
    if (!seen.has(row.parentId)) {
      seen.add(row.parentId);
      parentIds.push(row.parentId);
    }
  }
  if (parentIds.length > LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES) throw persistence();
  return Object.freeze(parentIds);
}

async function selectToy(
  transaction: Queryable,
  householdId: string,
  toyId: string,
  lock = false,
): Promise<ValidProtectedRow | undefined> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_toys
     WHERE household_id = $1 AND id = $2
     ${lock ? 'FOR UPDATE' : ''}`,
    [householdId, toyId],
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) throw new LocalPilotToyPersistenceError();
  return validProtectedRow(result.rows[0], householdId, ERRORS.persistence);
}

async function selectAllToys(
  transaction: Queryable,
  householdId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, id, version, status, payload_ciphertext, created_at, updated_at,
            archived_at
     FROM local_pilot_child_toys
     WHERE household_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [householdId, LOCAL_PILOT_TOY_MAX_RETAINED + 1],
  );
  if (result.rows.length > LOCAL_PILOT_TOY_MAX_RETAINED) {
    throw new LocalPilotToyPersistenceError();
  }
  return Object.freeze(
    result.rows.map((row) => validProtectedRow(row, householdId, ERRORS.persistence)),
  );
}

async function requiredToy(
  transaction: Queryable,
  householdId: string,
  toyId: string,
  lock = false,
) {
  const row = await selectToy(transaction, householdId, toyId, lock);
  if (row === undefined) throw new LocalPilotToyNotFoundError();
  return row;
}

function requireActiveToy(row: ValidProtectedRow): void {
  if (row.status !== 'active') throw new LocalPilotToyVersionConflictError();
}

async function selectNested<T>(
  transaction: Queryable,
  config: NestedConfig<T>,
  householdId: string,
  toyId: string,
): Promise<readonly ValidProtectedRow[]> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, toy_id AS parent_id, id, version${config.status ? ', status' : ''},
            payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
            created_at, updated_at${config.status ? ', retired_at' : ''}
     FROM ${config.table}
     WHERE household_id = $1 AND toy_id = $2
     ORDER BY created_at DESC, id DESC`,
    [householdId, toyId],
  );
  return result.rows.map((row) => validProtectedRow(row, householdId, ERRORS.persistence, toyId));
}

async function selectNestedById<T>(
  transaction: Queryable,
  config: NestedConfig<T>,
  householdId: string,
  toyId: string,
  id: string,
  lock = false,
): Promise<ValidProtectedRow | undefined> {
  const result = await transaction.query<ProtectedRow>(
    `SELECT household_id, toy_id AS parent_id, id, version${config.status ? ', status' : ''},
            payload_ciphertext${config === EVENT_CONFIG ? ', occurred_on' : ''},
            created_at, updated_at${config.status ? ', retired_at' : ''}
     FROM ${config.table}
     WHERE household_id = $1 AND toy_id = $2 AND id = $3
     ${lock ? 'FOR UPDATE' : ''}`,
    [householdId, toyId, id],
  );
  if (result.rowCount === 0 && result.rows.length === 0) return undefined;
  if (result.rowCount !== 1 || result.rows.length !== 1) throw new LocalPilotToyPersistenceError();
  return validProtectedRow(result.rows[0], householdId, ERRORS.persistence, toyId);
}

async function requiredNested<T>(
  transaction: Queryable,
  config: NestedConfig<T>,
  householdId: string,
  toyId: string,
  id: string,
  lock = false,
) {
  const row = await selectNestedById(transaction, config, householdId, toyId, id, lock);
  if (row === undefined) throw new LocalPilotToyNotFoundError();
  return row;
}

async function countRows(
  transaction: Queryable,
  table: string,
  householdId: string,
  parentColumn?: string,
  parentId?: string,
): Promise<number> {
  const result = await transaction.query<{ retained_count: unknown }>(
    `SELECT count(*)::integer AS retained_count FROM ${table}
     WHERE household_id = $1${parentColumn === undefined ? '' : ` AND ${parentColumn} = $2`}`,
    parentColumn === undefined ? [householdId] : [householdId, parentId],
  );
  const value = result.rows[0]?.retained_count;
  if (
    result.rowCount !== 1 ||
    result.rows.length !== 1 ||
    !Number.isSafeInteger(value) ||
    (value as number) < 0
  ) {
    throw new LocalPilotToyPersistenceError();
  }
  return value as number;
}

async function challengeReferenceCount(
  transaction: Queryable,
  householdId: string,
  toyId: string,
  challengeId: string,
): Promise<number> {
  const result = await transaction.query<{ reference_count: unknown }>(
    `SELECT count(*)::integer AS reference_count
     FROM local_pilot_child_toy_play_events
     WHERE household_id = $1 AND toy_id = $2 AND challenge_id = $3`,
    [householdId, toyId, challengeId],
  );
  const count = result.rows[0]?.reference_count;
  if (
    result.rowCount !== 1 ||
    result.rows.length !== 1 ||
    !Number.isSafeInteger(count) ||
    (count as number) < 0
  ) {
    throw new LocalPilotToyPersistenceError();
  }
  return count as number;
}

async function requireActiveChallenge(
  transaction: Queryable,
  householdId: string,
  toyId: string,
  challengeId: string,
) {
  const result = await transaction.query(
    `SELECT 1 FROM local_pilot_child_toy_challenges
     WHERE household_id = $1 AND toy_id = $2 AND id = $3 AND status = 'active'
     FOR SHARE`,
    [householdId, toyId, challengeId],
  );
  if (result.rowCount !== 1 || result.rows.length !== 1) throw new LocalPilotToyNotFoundError();
}

function requireVersion(row: ValidProtectedRow, expectedVersion: number): void {
  if (row.version !== expectedVersion || row.version >= MAX_VERSION)
    throw new LocalPilotToyVersionConflictError();
}

function normalizeToyAssistantContextInput(input: ReadLocalPilotToyAssistantContextInput) {
  const hasTarget = typeof input === 'object' && input !== null && Object.hasOwn(input, 'target');
  const candidate = exactRecord(
    input,
    hasTarget ? ['principal', 'selector', 'target', 'terms'] : ['principal', 'selector', 'terms'],
    ERRORS.validation,
  );
  const selector = candidate['selector'];
  if (selector !== 'specific' && selector !== 'recent' && selector !== 'inventory') {
    throw new LocalPilotToyValidationError();
  }
  const terms = normalizeToyAssistantTerms(candidate['terms']);
  const target = hasTarget
    ? exactRecord(candidate['target'], ['resourceId', 'version'], ERRORS.validation)
    : undefined;
  const resourceId =
    target === undefined ? undefined : validOpaqueId(target['resourceId'], ERRORS.validation);
  const expectedVersion =
    target === undefined ? undefined : validExpectedVersion(target['version'], ERRORS.validation);
  if (
    (resourceId === undefined && selector === 'specific' && terms.length === 0) ||
    (resourceId !== undefined && terms.length > 0) ||
    (selector === 'recent' && terms.length > 0) ||
    (selector === 'inventory' && (resourceId !== undefined || terms.length > 0))
  ) {
    throw new LocalPilotToyValidationError();
  }
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    selector,
    terms,
    resourceId,
    expectedVersion,
  });
}

function normalizeToyAssistantTerms(value: unknown): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length > ASSISTANT_CONTEXT_MAX_TERMS ||
    !hasExactAssistantTermIndexes(value)
  ) {
    throw new LocalPilotToyValidationError();
  }
  const terms = value.map((term) => {
    const normalized = assistantSearchText(
      normalizedText(term, 1, ASSISTANT_CONTEXT_TERM_MAX_BYTES, ERRORS.validation),
    );
    return normalizedText(normalized, 1, ASSISTANT_CONTEXT_TERM_MAX_BYTES, ERRORS.validation);
  });
  if (new Set(terms).size !== terms.length) {
    throw new LocalPilotToyValidationError();
  }
  return Object.freeze(terms);
}

function hasExactAssistantTermIndexes(value: readonly unknown[]): boolean {
  const indexes = Reflect.ownKeys(value).filter((key) => key !== 'length');
  return (
    indexes.length === value.length &&
    indexes.every(
      (key, index) =>
        key === String(index) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  );
}

function normalizeToyListInput(input: ListLocalPilotToysInput) {
  const candidate = flexibleRecord(input, [
    'principal',
    'status',
    'holdingStatus',
    'query',
    'cursor',
    'limit',
  ]);
  const status = candidate['status'];
  if (status !== undefined && status !== 'active' && status !== 'archived')
    throw new LocalPilotToyValidationError();
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    ...(status === undefined ? {} : { status }),
    holdingStatus: normalizeHoldingStatus(candidate['holdingStatus'], ERRORS.validation),
    query: normalizeResourceQuery(candidate['query'], ERRORS.validation),
    cursor: decodeCursor(candidate['cursor'], ERRORS.validation),
    limit:
      candidate['limit'] === undefined ? 20 : validLimit(candidate['limit'], ERRORS.validation),
  });
}

function normalizeToyIdentityInput(input: GetLocalPilotToyInput | ListLocalPilotToyNestedInput) {
  const candidate = exactRecord(input, ['principal', 'toyId'], ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
  });
}

function normalizeCreateToyInput(input: CreateLocalPilotToyInput) {
  const keys = ['idempotencyKey', 'principal', 'toy', 'toyId'];
  if (typeof input === 'object' && input !== null) {
    if (Object.hasOwn(input, 'createAnyway')) keys.push('createAnyway');
    if (Object.hasOwn(input, 'duplicateConfirmation')) keys.push('duplicateConfirmation');
  }
  const candidate = exactRecord(input, keys, ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    idempotencyKey: validIdempotencyKey(candidate['idempotencyKey'], ERRORS.validation),
    toy: normalizeToyMutation(candidate['toy']).toy,
    duplicateConfirmation: normalizeResourceDuplicateConfirmation(candidate, ERRORS.validation),
  });
}

function normalizeUpdateToyInput(input: UpdateLocalPilotToyInput) {
  const candidate = exactRecord(
    input,
    ['expectedVersion', 'principal', 'toy', 'toyId'],
    ERRORS.validation,
  );
  const normalizedToy = normalizeToyMutation(candidate['toy']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
    toy: normalizedToy.toy,
    hasHoldingFields: normalizedToy.hasHoldingFields,
  });
}

function normalizePreflightToyInput(input: PreflightLocalPilotToyInput) {
  const candidate = exactRecord(input, ['principal', 'toy', 'toyId'], ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    toy: normalizeToyMutation(candidate['toy']).toy,
  });
}

function normalizeToyLifecycleInput(input: LocalPilotToyLifecycleInput) {
  const candidate = exactRecord(
    input,
    ['expectedVersion', 'principal', 'toyId'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
  });
}

function normalizeDeleteToyInput(input: DeleteLocalPilotToyInput) {
  const candidate = exactRecord(
    input,
    ['confirmCascade', 'expectedVersion', 'principal', 'toyId'],
    ERRORS.validation,
  );
  if (candidate['confirmCascade'] !== true) throw new LocalPilotToyValidationError();
  return normalizeToyLifecycleInput({
    principal: candidate['principal'] as PrincipalTransactionScope,
    toyId: candidate['toyId'] as string,
    expectedVersion: candidate['expectedVersion'] as number,
  });
}

function normalizeNestedCreate<T>(
  input: unknown,
  config: NestedConfig<T>,
): NormalizedNestedCreate<T> {
  const candidate = exactRecord(
    input,
    ['data', 'idempotencyKey', config.idName, 'principal', 'toyId'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    id: validOpaqueId(candidate[config.idName], ERRORS.validation),
    idempotencyKey: validIdempotencyKey(candidate['idempotencyKey'], ERRORS.validation),
    data: config.normalize(candidate['data']),
  });
}

function normalizeNestedUpdate<T>(
  input: unknown,
  config: NestedConfig<T>,
): NormalizedNestedUpdate<T> {
  const candidate = exactRecord(
    input,
    ['data', 'expectedVersion', config.idName, 'principal', 'toyId'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    id: validOpaqueId(candidate[config.idName], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
    data: config.normalize(candidate['data']),
  });
}

function normalizeNestedLifecycle(
  input: unknown,
  config: NestedConfig<unknown>,
): NormalizedNestedLifecycle {
  const candidate = exactRecord(
    input,
    ['expectedVersion', config.idName, 'principal', 'toyId'],
    ERRORS.validation,
  );
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    id: validOpaqueId(candidate[config.idName], ERRORS.validation),
    expectedVersion: validExpectedVersion(candidate['expectedVersion'], ERRORS.validation),
  });
}

function normalizeEventList(input: ListLocalPilotToyPlayEventsInput) {
  const candidate = flexibleRecord(input, ['principal', 'toyId', 'cursor', 'limit']);
  return Object.freeze({
    principal: validPrincipal(candidate['principal'], ERRORS.validation),
    toyId: validOpaqueId(candidate['toyId'], ERRORS.validation),
    cursor: decodeEventCursor(candidate['cursor'], ERRORS.validation),
    limit:
      candidate['limit'] === undefined ? 20 : validLimit(candidate['limit'], ERRORS.validation),
  });
}

function normalizeLegacyToy(value: unknown): LocalPilotToyLegacyData {
  return normalizeToyCore(exactRecord(value, TOY_LEGACY_FIELD_KEYS, ERRORS.validation));
}

function normalizeToy(value: unknown): LocalPilotToyPayload {
  const candidate = exactRecord(
    value,
    [...TOY_LEGACY_FIELD_KEYS, ...LOCAL_PILOT_HOLDING_FIELD_KEYS],
    ERRORS.validation,
  );
  return Object.freeze({
    ...normalizeToyCore(candidate),
    ...normalizeHoldingFields(candidate, ERRORS.validation),
  });
}

function normalizeToyMutation(
  value: unknown,
): Readonly<{ toy: LocalPilotToyPayload; hasHoldingFields: boolean }> {
  const compatible = compatibleHoldingRecord(value, TOY_LEGACY_FIELD_KEYS, ERRORS.validation);
  return Object.freeze({
    toy: Object.freeze({
      ...normalizeToyCore(compatible.record),
      ...(compatible.hasHoldingFields
        ? normalizeHoldingFields(compatible.record, ERRORS.validation)
        : defaultHoldingFields()),
    }),
    hasHoldingFields: compatible.hasHoldingFields,
  });
}

function normalizeToyCore(candidate: Record<string, unknown>): LocalPilotToyLegacyData {
  const range = exactRecord(
    candidate['recommendedAge'],
    ['maximumMonths', 'minimumMonths'],
    ERRORS.validation,
  );
  const minimumMonths = nullableInteger(range['minimumMonths'], 0, 216, ERRORS.validation);
  const maximumMonths = nullableInteger(range['maximumMonths'], 0, 216, ERRORS.validation);
  if (minimumMonths !== null && maximumMonths !== null && minimumMonths > maximumMonths)
    throw new LocalPilotToyValidationError();
  const fieldSourcesValue = candidate['fieldSources'];
  if (!Array.isArray(fieldSourcesValue) || fieldSourcesValue.length > 32)
    throw new LocalPilotToyValidationError();
  const fieldSources = fieldSourcesValue.map(normalizeFieldSource);
  if (new Set(fieldSources.map(({ field }) => field)).size !== fieldSources.length) {
    throw new LocalPilotToyValidationError();
  }
  return Object.freeze({
    name: normalizedText(candidate['name'], 1, 200, ERRORS.validation),
    brand: nullableText(candidate['brand'], 120, ERRORS.validation),
    series: nullableText(candidate['series'], 120, ERRORS.validation),
    model: nullableText(candidate['model'], 120, ERRORS.validation),
    barcode: normalizeBarcode(candidate['barcode']),
    manufacturer: nullableText(candidate['manufacturer'], 160, ERRORS.validation),
    toyType: nullableText(candidate['toyType'], 100, ERRORS.validation),
    playDescription: nullableText(candidate['playDescription'], 2_000, ERRORS.validation, true),
    material: nullableText(candidate['material'], 500, ERRORS.validation, true),
    recommendedAge: Object.freeze({ minimumMonths, maximumMonths }),
    safetyNotes: nullableText(candidate['safetyNotes'], 2_000, ERRORS.validation, true),
    acquiredOn: nullableDate(candidate['acquiredOn'], ERRORS.validation),
    acquisitionMethod: nullableText(candidate['acquisitionMethod'], 120, ERRORS.validation),
    tags: normalizedStringArray(candidate['tags'], 20, 60, ERRORS.validation),
    notes: nullableText(candidate['notes'], 2_000, ERRORS.validation, true),
    imageUrl: nullableHttpsUrl(candidate['imageUrl'], ERRORS.validation),
    catalogSource: normalizeCatalogSource(candidate['catalogSource']),
    fieldSources: Object.freeze(fieldSources),
  });
}

function normalizeCatalogSource(value: unknown): LocalPilotCatalogSource | null {
  if (value === null) return null;
  const candidate = exactRecord(
    value,
    ['candidateId', 'providerId', 'retrievedAt'],
    ERRORS.validation,
  );
  const retrievedAt = candidate['retrievedAt'];
  if (typeof retrievedAt !== 'string' || Number.isNaN(Date.parse(retrievedAt)))
    throw new LocalPilotToyValidationError();
  return Object.freeze({
    providerId: normalizedText(candidate['providerId'], 1, 80, ERRORS.validation),
    candidateId: normalizedText(candidate['candidateId'], 1, 200, ERRORS.validation),
    retrievedAt: new Date(retrievedAt).toISOString(),
  });
}

function normalizeFieldSource(value: unknown): LocalPilotFieldSource {
  const candidate = exactRecord(
    value,
    ['field', 'origin', 'providerId', 'sourceUrl'],
    ERRORS.validation,
  );
  if (candidate['origin'] !== 'user' && candidate['origin'] !== 'catalog')
    throw new LocalPilotToyValidationError();
  const providerId = nullableText(candidate['providerId'], 80, ERRORS.validation);
  const sourceUrl = nullableHttpsUrl(candidate['sourceUrl'], ERRORS.validation);
  if (
    (candidate['origin'] === 'user' && (providerId !== null || sourceUrl !== null)) ||
    (candidate['origin'] === 'catalog' && (providerId === null || sourceUrl === null))
  ) {
    throw new LocalPilotToyValidationError();
  }
  return Object.freeze({
    field: normalizedText(candidate['field'], 1, 80, ERRORS.validation),
    origin: candidate['origin'],
    providerId,
    sourceUrl,
  });
}

function normalizeAbilityLink(value: unknown): LocalPilotToyAbilityLinkData {
  const candidate = exactRecord(
    value,
    ['derivation', 'dimension', 'evidenceLevel', 'notes', 'sourceType', 'sourceUrls', 'summary'],
    ERRORS.validation,
  );
  if (
    !LOCAL_PILOT_TOY_ABILITY_DIMENSIONS.includes(
      candidate['dimension'] as LocalPilotToyAbilityDimension,
    )
  )
    throw new LocalPilotToyValidationError();
  if (
    ![
      'professional_standard',
      'manufacturer',
      'retailer',
      'general_web',
      'model_inference',
    ].includes(candidate['sourceType'] as string)
  )
    throw new LocalPilotToyValidationError();
  if (
    candidate['derivation'] !== 'source_statement' &&
    candidate['derivation'] !== 'model_inference'
  )
    throw new LocalPilotToyValidationError();
  const evidenceBySource: Readonly<Record<LocalPilotToySourceType, LocalPilotToyEvidenceLevel>> = {
    professional_standard: 'professional',
    manufacturer: 'manufacturer',
    retailer: 'general_web',
    general_web: 'general_web',
    model_inference: 'inference_only',
  };
  if (
    candidate['evidenceLevel'] !==
      evidenceBySource[candidate['sourceType'] as LocalPilotToySourceType] ||
    (candidate['derivation'] === 'model_inference') !==
      (candidate['evidenceLevel'] === 'inference_only')
  ) {
    throw new LocalPilotToyValidationError();
  }
  const sourceUrlsValue = candidate['sourceUrls'];
  if (!Array.isArray(sourceUrlsValue) || sourceUrlsValue.length > 8)
    throw new LocalPilotToyValidationError();
  const sourceUrls = sourceUrlsValue.map((url) => nullableHttpsUrl(url, ERRORS.validation));
  if (sourceUrls.some((url) => url === null)) throw new LocalPilotToyValidationError();
  if (candidate['derivation'] === 'source_statement' && sourceUrls.length === 0)
    throw new LocalPilotToyValidationError();
  return Object.freeze({
    dimension: candidate['dimension'] as LocalPilotToyAbilityDimension,
    summary: normalizedText(candidate['summary'], 1, 1_000, ERRORS.validation, true),
    sourceType: candidate['sourceType'] as LocalPilotToySourceType,
    derivation: candidate['derivation'],
    evidenceLevel: candidate['evidenceLevel'] as LocalPilotToyEvidenceLevel,
    sourceUrls: Object.freeze(sourceUrls as string[]),
    notes: nullableText(candidate['notes'], 1_000, ERRORS.validation, true),
  });
}

function normalizeChallenge(value: unknown): LocalPilotToyChallengeData {
  const candidate = exactRecord(
    value,
    ['sortOrder', 'successCriteria', 'title'],
    ERRORS.validation,
  );
  return Object.freeze({
    title: normalizedText(candidate['title'], 1, 160, ERRORS.validation),
    successCriteria: nullableText(candidate['successCriteria'], 1_000, ERRORS.validation, true),
    sortOrder: validInteger(candidate['sortOrder'], 0, 10_000, ERRORS.validation),
  });
}

function normalizePlayEvent(value: unknown): LocalPilotToyPlayEventData {
  const candidate = exactRecord(
    value,
    ['challengeId', 'notes', 'observationStage', 'occurredOn', 'playMode'],
    ERRORS.validation,
  );
  if (!['guided', 'independent', 'shared', 'other'].includes(candidate['playMode'] as string))
    throw new LocalPilotToyValidationError();
  if (
    !LOCAL_PILOT_TOY_OBSERVATION_STAGES.includes(
      candidate['observationStage'] as LocalPilotToyObservationStage,
    )
  )
    throw new LocalPilotToyValidationError();
  return Object.freeze({
    occurredOn: validDate(candidate['occurredOn'], ERRORS.validation),
    challengeId:
      candidate['challengeId'] === null
        ? null
        : validOpaqueId(candidate['challengeId'], ERRORS.validation),
    playMode: candidate['playMode'] as LocalPilotToyPlayEventData['playMode'],
    observationStage: candidate['observationStage'] as LocalPilotToyObservationStage,
    notes: nullableText(candidate['notes'], 2_000, ERRORS.validation, true),
  });
}

function normalizeBarcode(value: unknown): string | null {
  if (value === null) return null;
  const normalized = normalizedText(value, 4, 64, ERRORS.validation);
  if (!/^[0-9A-Za-z_-]+$/u.test(normalized)) throw new LocalPilotToyValidationError();
  return normalized;
}

function validToyStatus(value: unknown, persistence: () => Error): LocalPilotToyStatus {
  if (value !== 'active' && value !== 'archived') throw persistence();
  return value;
}

function toyMatchesList(
  toy: LocalPilotToy,
  holdingStatus: LocalPilotHoldingStatus | undefined,
  query: string | undefined,
): boolean {
  if (holdingStatus !== undefined && toy.toy.holdingStatus !== holdingStatus) return false;
  if (query === undefined) return true;
  const textQuery = normalizedResourceSearchText(query);
  const identityQuery = normalizedResourceIdentityText(query);
  const textFields = [
    toy.toy.name,
    toy.toy.brand,
    toy.toy.series,
    toy.toy.model,
    toy.toy.manufacturer,
    toy.toy.toyType,
    ...toy.toy.tags,
  ].filter((value): value is string => value !== null);
  if (textFields.some((value) => normalizedResourceSearchText(value).includes(textQuery))) {
    return true;
  }
  return (
    identityQuery.length > 0 &&
    toy.toy.barcode !== null &&
    normalizedResourceIdentityText(toy.toy.barcode).includes(identityQuery)
  );
}

function reviewToyDuplicates(
  input: Readonly<{
    principal: PrincipalTransactionScope;
    toyId: string;
    toy: LocalPilotToyPayload;
  }>,
  records: readonly LocalPilotToy[],
) {
  const matches = records
    .filter(({ toyId }) => toyId !== input.toyId)
    .map((record) => toyDuplicateMatch(record, input.toy))
    .filter((match): match is LocalPilotToyDuplicateMatch => match !== undefined);
  const duplicateConfirmation = resourceDuplicateConfirmation(
    'toy',
    input.principal,
    input.toyId,
    input.toy,
    matches,
    (match) => match.toyId,
  );
  return {
    matches: Object.freeze(matches),
    ...(duplicateConfirmation === undefined ? {} : { duplicateConfirmation }),
  };
}

function toyDuplicateMatch(
  existing: LocalPilotToy,
  candidate: LocalPilotToyPayload,
): LocalPilotToyDuplicateMatch | undefined {
  if (
    existing.toy.barcode !== null &&
    candidate.barcode !== null &&
    normalizedResourceIdentityText(existing.toy.barcode) ===
      normalizedResourceIdentityText(candidate.barcode)
  ) {
    return freezeToyDuplicateMatch(existing, 'strong', 'barcode');
  }
  if (
    existing.toy.brand !== null &&
    existing.toy.model !== null &&
    candidate.brand !== null &&
    candidate.model !== null &&
    normalizedResourceSearchText(existing.toy.brand) ===
      normalizedResourceSearchText(candidate.brand) &&
    normalizedResourceSearchText(existing.toy.model) ===
      normalizedResourceSearchText(candidate.model)
  ) {
    return freezeToyDuplicateMatch(existing, 'strong', 'brand_and_model');
  }
  const normalizedName = normalizedResourceSearchText(candidate.name);
  if (
    !GENERIC_TOY_NAMES.has(normalizedName) &&
    normalizedResourceSearchText(existing.toy.name) === normalizedName
  ) {
    return freezeToyDuplicateMatch(existing, 'weak', 'same_name');
  }
  return undefined;
}

const GENERIC_TOY_NAMES: ReadonlySet<string> = new Set(['toy', 'toys', '玩具']);

function freezeToyDuplicateMatch(
  existing: LocalPilotToy,
  strength: LocalPilotDuplicateMatchStrength,
  reason: LocalPilotDuplicateMatchReason,
): LocalPilotToyDuplicateMatch {
  return Object.freeze({
    toyId: existing.toyId,
    version: existing.version,
    status: existing.status,
    holdingStatus: existing.toy.holdingStatus,
    strength,
    reason,
    name: existing.toy.name,
    updatedAt: existing.updatedAt,
  });
}

function compareToyChallenges(left: LocalPilotToyChallenge, right: LocalPilotToyChallenge): number {
  return (
    left.challenge.sortOrder - right.challenge.sortOrder ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.challengeId.localeCompare(right.challengeId)
  );
}

function toyAssistantMatchScore(toy: LocalPilotToyData, terms: readonly string[]): number {
  const fields = [toy.name, toy.brand, toy.series, toy.model, toy.toyType]
    .filter((value): value is string => value !== null)
    .map(assistantSearchText);
  let total = 0;
  for (const term of terms) {
    let best = 0;
    for (const [index, field] of fields.entries()) {
      const fieldWeight = Math.max(1, 10 - index);
      const strength = assistantMatchStrength(field, term);
      best = Math.max(best, strength * 100 + fieldWeight);
    }
    total += best;
  }
  return total;
}

function assistantMatchStrength(field: string, term: string): number {
  if (field === term) return 4;
  if (field.startsWith(term) || (assistantCharacterLength(field) >= 2 && term.startsWith(field))) {
    return 3;
  }
  if (field.includes(term) || (assistantCharacterLength(field) >= 2 && term.includes(field))) {
    return 2;
  }
  return 0;
}

function assistantSearchText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function assistantCharacterLength(value: string): number {
  return Array.from(value).length;
}

function assistantNote(value: string | null): string | null {
  if (value === null) return null;
  const characters = Array.from(value);
  return characters.length <= ASSISTANT_CONTEXT_NOTE_MAX_CHARACTERS
    ? value
    : characters.slice(0, ASSISTANT_CONTEXT_NOTE_MAX_CHARACTERS).join('');
}

function compareToyAssistantCandidates(
  left: Readonly<{ resource: LocalPilotToyAssistantResource; score: number }>,
  right: Readonly<{ resource: LocalPilotToyAssistantResource; score: number }>,
): number {
  return (
    right.score - left.score ||
    compareDescendingText(left.resource.updatedAt, right.resource.updatedAt) ||
    compareDescendingText(left.resource.toyId, right.resource.toyId)
  );
}

function compareDescendingText(left: string, right: string): number {
  return left === right ? 0 : left > right ? -1 : 1;
}

function freezeToyAssistantContext(
  selector: LocalPilotToyAssistantContextSelector,
  resources: readonly LocalPilotToyAssistantResource[],
  events: readonly LocalPilotToyAssistantPlayEvent[],
  potentialAbilityLinks: readonly LocalPilotToyAssistantPotentialAbilityLink[],
  challenges: readonly LocalPilotToyAssistantChallenge[],
): LocalPilotToyAssistantContext {
  if (
    resources.length > LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_RESOURCES ||
    events.length > LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_EVENTS ||
    potentialAbilityLinks.length > LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_POTENTIAL_ABILITY_LINKS ||
    challenges.length > LOCAL_PILOT_TOY_ASSISTANT_CONTEXT_MAX_CHALLENGES
  ) {
    throw new LocalPilotToyPersistenceError();
  }
  return Object.freeze({
    selector,
    resources: Object.freeze([...resources]),
    events: Object.freeze([...events]),
    potentialAbilityLinks: Object.freeze([...potentialAbilityLinks]),
    challenges: Object.freeze([...challenges]),
  });
}

function flexibleRecord(value: unknown, allowedKeys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new LocalPilotToyValidationError();
  const candidate = value as Record<string, unknown>;
  const keys = Reflect.ownKeys(candidate);
  if (
    keys.some(
      (key) =>
        typeof key !== 'string' ||
        !allowedKeys.includes(key) ||
        (Object.getOwnPropertyDescriptor(candidate, key)?.value === undefined &&
          key === 'principal'),
    ) ||
    !Object.hasOwn(candidate, 'principal')
  ) {
    throw new LocalPilotToyValidationError();
  }
  return candidate;
}
