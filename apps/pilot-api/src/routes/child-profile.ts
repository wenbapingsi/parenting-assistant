import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT,
  LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS,
  LocalPilotChildProfilePersistenceError,
  LocalPilotChildProfileVersionConflictError,
  type LocalPilotChildProfile as LocalPilotChildProfileSnapshot,
  type LocalPilotChildProfileCompleteData,
  type LocalPilotChildProfileData,
  type LocalPilotChildProfileRetirementReason,
  type LocalPilotChildProfileState,
} from '@parenting-assistant/db';
import { beginLocalPilotOperation } from '../operation-signal.js';
import { can, type FamilyMemberAuthority } from '@parenting-assistant/domain';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import {
  exactPlainDataRecord,
  isCanonicalIsoInstant,
  requiredBodyInteger,
} from '../http/request.js';
import { requireCsrf, requireSession } from '../http/session.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { requireFamilyMemberAction } from './member-access.js';

export function registerLocalAlphaChildProfileRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  app.get(
    '/pilot/v1/child-profile',
    {
      schema: {
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'child_profile:read',
          operation.signal,
        );
        const state = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        return publicChildProfileState(state, member);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/child-profile/draft',
    {
      schema: {
        body: childProfileDraftBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'child_profile:edit_identity',
          operation.signal,
        );
        const input = requiredChildProfileDraft(request);
        const current = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        if (current.version !== input.expectedVersion) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        if (current.draft !== undefined || current.confirmed !== undefined) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
        const state = await composition.runtimeDatabase.childProfiles.saveDraft(
          { principal: session.principal, ...input },
          operation.signal,
        );
        return publicChildProfileState(state, member);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/child-profile/identity-draft',
    {
      schema: {
        body: childProfileIdentityDraftBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'child_profile:edit_identity',
          operation.signal,
        );
        const input = requiredChildProfileIdentityDraft(request);
        const current = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        if (current.version !== input.expectedVersion) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        const state = await composition.runtimeDatabase.childProfiles.saveDraft(
          {
            principal: session.principal,
            expectedVersion: input.expectedVersion,
            profile: input.identity,
          },
          operation.signal,
        );
        return publicChildProfileState(state, member);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/child-profile/observation-draft',
    {
      schema: {
        body: childProfileObservationDraftBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'child_profile:edit_observations',
          operation.signal,
        );
        const input = requiredChildProfileObservationDraft(request);
        const current = await composition.runtimeDatabase.childProfiles.getState(
          { principal: session.principal },
          operation.signal,
        );
        const source = current.draft?.profile ?? current.confirmed?.profile;
        if (
          current.version !== input.expectedVersion ||
          source === undefined ||
          !Object.hasOwn(source, 'observedAt')
        ) {
          throw new LocalPilotChildProfileVersionConflictError();
        }
        const state = await composition.runtimeDatabase.childProfiles.saveDraft(
          {
            principal: session.principal,
            expectedVersion: input.expectedVersion,
            action: 'edit_observations',
            profile: Object.freeze({ ...source, ...input.observation }),
          },
          operation.signal,
        );
        return publicChildProfileState(state, member);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/child-profile/draft',
    {
      schema: {
        body: childProfileVersionBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'child_profile:discard_draft',
          operation.signal,
        );
        const state = await composition.runtimeDatabase.childProfiles.discardDraft(
          {
            principal: session.principal,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return publicChildProfileState(state, member);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/child-profile/confirm',
    {
      schema: {
        body: childProfileVersionBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'child_profile:confirm',
          operation.signal,
        );
        const state = await composition.runtimeDatabase.childProfiles.confirmDraft(
          {
            principal: session.principal,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return publicChildProfileState(state, member);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/child-profile/deactivate',
    {
      schema: {
        body: childProfileVersionBodySchema,
        response: { 200: childProfileStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'child_profile:deactivate',
          operation.signal,
        );
        const state = await composition.runtimeDatabase.childProfiles.deactivateConfirmed(
          {
            principal: session.principal,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return publicChildProfileState(state, member);
      } finally {
        operation.dispose();
      }
    },
  );
}

function requiredChildProfileDraft(
  request: FastifyRequest,
): Readonly<{ expectedVersion: number; profile: LocalPilotChildProfileCompleteData }> {
  const expectedVersion = requiredBodyInteger(request, 'expectedVersion', 0, 2_147_483_647);
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const profile = (request.body as Record<string, unknown>)['profile'];
  const candidate = exactPlainDataRecord(profile, [
    'nickname',
    'birthDate',
    'observedAt',
    'interests',
    'routineNotes',
  ]);
  const nickname = candidate['nickname'];
  const birthDate = candidate['birthDate'];
  const observedAt = candidate['observedAt'];
  const interests = candidate['interests'];
  const routineNotes = candidate['routineNotes'];
  const normalizedInterests = Array.isArray(interests)
    ? interests.filter((value): value is string => typeof value === 'string')
    : [];
  if (
    typeof nickname !== 'string' ||
    typeof birthDate !== 'string' ||
    typeof observedAt !== 'string' ||
    !Array.isArray(interests) ||
    normalizedInterests.length !== interests.length ||
    typeof routineNotes !== 'string'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    expectedVersion,
    profile: Object.freeze({
      nickname,
      birthDate,
      observedAt,
      interests: Object.freeze(normalizedInterests),
      routineNotes,
    }),
  });
}

function requiredChildProfileIdentityDraft(request: FastifyRequest): Readonly<{
  expectedVersion: number;
  identity: Readonly<{ nickname: string; birthDate: string }>;
}> {
  const expectedVersion = requiredBodyInteger(request, 'expectedVersion', 0, 2_147_483_647);
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  let identity: Record<string, unknown>;
  try {
    identity = exactPlainDataRecord((request.body as Record<string, unknown>)['identity'], [
      'nickname',
      'birthDate',
    ]);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if (typeof identity['nickname'] !== 'string' || typeof identity['birthDate'] !== 'string') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    expectedVersion,
    identity: Object.freeze({
      nickname: identity['nickname'],
      birthDate: identity['birthDate'],
    }),
  });
}

function requiredChildProfileObservationDraft(request: FastifyRequest): Readonly<{
  expectedVersion: number;
  observation: Readonly<{
    observedAt: string;
    interests: readonly string[];
    routineNotes: string;
  }>;
}> {
  const expectedVersion = requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647);
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  let observation: Record<string, unknown>;
  try {
    observation = exactPlainDataRecord((request.body as Record<string, unknown>)['observation'], [
      'observedAt',
      'interests',
      'routineNotes',
    ]);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const interests = observation['interests'];
  const normalizedInterests = Array.isArray(interests)
    ? interests.filter((value): value is string => typeof value === 'string')
    : [];
  if (
    typeof observation['observedAt'] !== 'string' ||
    !Array.isArray(interests) ||
    normalizedInterests.length !== interests.length ||
    typeof observation['routineNotes'] !== 'string'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    expectedVersion,
    observation: Object.freeze({
      observedAt: observation['observedAt'],
      interests: Object.freeze(normalizedInterests),
      routineNotes: observation['routineNotes'],
    }),
  });
}

function publicChildProfileState(
  state: LocalPilotChildProfileState,
  member: FamilyMemberAuthority,
): Readonly<{
  version: number;
  canEdit: boolean;
  canEditIdentity: boolean;
  canConfirm: boolean;
  canDiscardDraft: boolean;
  canDeactivateConfirmed: boolean;
  draft: ReturnType<typeof publicChildProfileSnapshot> | null;
  confirmed: ReturnType<typeof publicChildProfileSnapshot> | null;
  history: readonly ReturnType<typeof publicChildProfileHistoryEntry>[];
}> {
  if (!Number.isSafeInteger(state.version) || state.version < 0 || state.version > 2_147_483_647) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const historyValue: unknown = (
    state as LocalPilotChildProfileState & Readonly<{ history?: unknown }>
  ).history;
  if (
    !Array.isArray(historyValue) ||
    historyValue.length > LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const history = historyValue.map((entry) => publicChildProfileHistoryEntry(entry));
  const draft = state.draft === undefined ? null : publicChildProfileSnapshot(state.draft);
  const confirmed =
    state.confirmed === undefined ? null : publicChildProfileSnapshot(state.confirmed);
  if (
    history.some((entry) => entry.version > state.version) ||
    new Set(history.map((entry) => entry.version)).size !== history.length ||
    history.some((entry, index) => index > 0 && history[index - 1]!.version <= entry.version) ||
    (state.version === 0 ? history.length !== 0 : history[0]?.version !== state.version) ||
    (draft !== null && draft.version > state.version) ||
    (confirmed !== null && confirmed.version > state.version)
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: state.version,
    canEdit: can(member, 'child_profile:edit_observations', member),
    canEditIdentity: can(member, 'child_profile:edit_identity', member),
    canConfirm: can(member, 'child_profile:confirm', member),
    canDiscardDraft:
      state.draft !== undefined && can(member, 'child_profile:discard_draft', member),
    canDeactivateConfirmed:
      state.confirmed !== undefined && can(member, 'child_profile:deactivate', member),
    draft,
    confirmed,
    history: Object.freeze(history),
  });
}

function publicChildProfileSnapshot(snapshot: LocalPilotChildProfileSnapshot): Readonly<{
  version: number;
  status: 'draft' | 'confirmed';
  profile: LocalPilotChildProfileData;
  updatedAt: string;
  confirmedAt: string | null;
}> {
  const confirmedAt = snapshot.confirmedAt ?? null;
  if (
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 1 ||
    snapshot.version > 2_147_483_647 ||
    (snapshot.status !== 'draft' && snapshot.status !== 'confirmed') ||
    typeof snapshot.updatedAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.updatedAt) ||
    (confirmedAt !== null &&
      (typeof confirmedAt !== 'string' || !isCanonicalIsoInstant(confirmedAt))) ||
    (snapshot.status === 'draft' && confirmedAt !== null) ||
    (snapshot.status === 'confirmed' && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt > snapshot.updatedAt) ||
    snapshot.retirementReason !== undefined ||
    snapshot.retiredAt !== undefined
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: snapshot.version,
    status: snapshot.status,
    profile: publicChildProfileData(snapshot.profile),
    updatedAt: snapshot.updatedAt,
    confirmedAt,
  });
}

function publicChildProfileHistoryEntry(snapshot: unknown): Readonly<{
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  profile: LocalPilotChildProfileData;
  updatedAt: string;
  confirmedAt: string | null;
  retiredAt: string | null;
  retirementReason: LocalPilotChildProfileRetirementReason | null;
}> {
  if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const candidate = snapshot as Record<string, unknown>;
  const version = candidate['version'];
  const status = candidate['status'];
  const updatedAt = candidate['updatedAt'];
  const confirmedAt = candidate['confirmedAt'] ?? null;
  const retiredAt = candidate['retiredAt'] ?? null;
  const retirementReason = candidate['retirementReason'] ?? null;
  const active = status === 'draft' || status === 'confirmed';
  const supersededDraft =
    retirementReason === 'replaced_draft' || retirementReason === 'discarded_draft';
  const supersededConfirmed =
    retirementReason === 'replaced_confirmed' || retirementReason === 'deactivated_confirmed';
  if (
    !Number.isSafeInteger(version) ||
    (version as number) < 1 ||
    (status !== 'draft' && status !== 'confirmed' && status !== 'superseded') ||
    typeof updatedAt !== 'string' ||
    !isCanonicalIsoInstant(updatedAt) ||
    (confirmedAt !== null &&
      (typeof confirmedAt !== 'string' || !isCanonicalIsoInstant(confirmedAt))) ||
    (retiredAt !== null && (typeof retiredAt !== 'string' || !isCanonicalIsoInstant(retiredAt))) ||
    (retirementReason !== null &&
      !LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS.includes(
        retirementReason as LocalPilotChildProfileRetirementReason,
      )) ||
    (active && (retiredAt !== null || retirementReason !== null)) ||
    (status === 'draft' && confirmedAt !== null) ||
    (status === 'confirmed' && confirmedAt === null) ||
    (status === 'superseded' && (retiredAt === null || retirementReason === null)) ||
    (supersededDraft && confirmedAt !== null) ||
    (supersededConfirmed && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt > updatedAt) ||
    (retiredAt !== null && retiredAt > updatedAt) ||
    (confirmedAt !== null && retiredAt !== null && confirmedAt > retiredAt)
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    version: version as number,
    status,
    profile: publicChildProfileData(candidate['profile']),
    updatedAt,
    confirmedAt,
    retiredAt,
    retirementReason: retirementReason as LocalPilotChildProfileRetirementReason | null,
  });
}

function publicChildProfileData(value: unknown): LocalPilotChildProfileData {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  const profile = value as Record<string, unknown>;
  if (
    Object.keys(profile).length === 2 &&
    Object.hasOwn(profile, 'nickname') &&
    Object.hasOwn(profile, 'birthDate') &&
    typeof profile['nickname'] === 'string' &&
    typeof profile['birthDate'] === 'string'
  ) {
    return Object.freeze({
      nickname: profile['nickname'],
      birthDate: profile['birthDate'],
    });
  }
  const interests = profile['interests'];
  const normalizedInterests = Array.isArray(interests)
    ? interests.filter((entry): entry is string => typeof entry === 'string')
    : [];
  if (
    typeof profile['nickname'] !== 'string' ||
    typeof profile['birthDate'] !== 'string' ||
    typeof profile['observedAt'] !== 'string' ||
    !Array.isArray(interests) ||
    normalizedInterests.length !== interests.length ||
    typeof profile['routineNotes'] !== 'string'
  ) {
    throw new LocalPilotChildProfilePersistenceError();
  }
  return Object.freeze({
    nickname: profile['nickname'],
    birthDate: profile['birthDate'],
    observedAt: profile['observedAt'],
    interests: Object.freeze(normalizedInterests),
    routineNotes: profile['routineNotes'],
  });
}

const childProfileIdentityDataSchema = strictObjectSchema(['nickname', 'birthDate'], {
  nickname: { type: 'string', minLength: 1, maxLength: 64 },
  birthDate: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
});

const childProfileCompleteDataSchema = strictObjectSchema(
  ['nickname', 'birthDate', 'observedAt', 'interests', 'routineNotes'],
  {
    nickname: { type: 'string', minLength: 1, maxLength: 64 },
    birthDate: { type: 'string', minLength: 10, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    observedAt: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    interests: {
      type: 'array',
      maxItems: 12,
      uniqueItems: true,
      items: { type: 'string', minLength: 1, maxLength: 80 },
    },
    routineNotes: { type: 'string', maxLength: 2_000 },
  },
);

export const childProfileDataSchema = {
  anyOf: [childProfileIdentityDataSchema, childProfileCompleteDataSchema],
} as const;

const childProfileDraftBodySchema = strictObjectSchema(['expectedVersion', 'profile'], {
  expectedVersion: { type: 'integer', minimum: 0, maximum: 2_147_483_647 },
  profile: childProfileCompleteDataSchema,
});

const childProfileIdentityDraftBodySchema = strictObjectSchema(['expectedVersion', 'identity'], {
  expectedVersion: { type: 'integer', minimum: 0, maximum: 2_147_483_647 },
  identity: childProfileIdentityDataSchema,
});

const childProfileObservationDraftBodySchema = strictObjectSchema(
  ['expectedVersion', 'observation'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    observation: strictObjectSchema(['observedAt', 'interests', 'routineNotes'], {
      observedAt: {
        type: 'string',
        minLength: 10,
        maxLength: 10,
        pattern: '^\\d{4}-\\d{2}-\\d{2}$',
      },
      interests: {
        type: 'array',
        maxItems: 12,
        uniqueItems: true,
        items: { type: 'string', minLength: 1, maxLength: 80 },
      },
      routineNotes: { type: 'string', maxLength: 2_000 },
    }),
  },
);

const childProfileVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

export const childProfileSnapshotResponseSchema = strictObjectSchema(
  ['version', 'status', 'profile', 'updatedAt', 'confirmedAt'],
  {
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['draft', 'confirmed'] },
    profile: childProfileDataSchema,
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
);

const childProfileHistoryEntryResponseSchema = strictObjectSchema(
  ['version', 'status', 'profile', 'updatedAt', 'confirmedAt', 'retiredAt', 'retirementReason'],
  {
    version: { type: 'integer', minimum: 1 },
    status: { type: 'string', enum: ['draft', 'confirmed', 'superseded'] },
    profile: childProfileDataSchema,
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    retiredAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    retirementReason: {
      anyOf: [
        { type: 'string', enum: [...LOCAL_PILOT_CHILD_PROFILE_RETIREMENT_REASONS] },
        { type: 'null' },
      ],
    },
  },
);

export const childProfileStateResponseSchema = strictObjectSchema(
  [
    'version',
    'canEdit',
    'canEditIdentity',
    'canConfirm',
    'canDiscardDraft',
    'canDeactivateConfirmed',
    'draft',
    'confirmed',
    'history',
  ],
  {
    version: { type: 'integer', minimum: 0 },
    canEdit: { type: 'boolean' },
    canEditIdentity: { type: 'boolean' },
    canConfirm: { type: 'boolean' },
    canDiscardDraft: { type: 'boolean' },
    canDeactivateConfirmed: { type: 'boolean' },
    draft: { anyOf: [childProfileSnapshotResponseSchema, { type: 'null' }] },
    confirmed: { anyOf: [childProfileSnapshotResponseSchema, { type: 'null' }] },
    history: {
      type: 'array',
      maxItems: LOCAL_PILOT_CHILD_PROFILE_HISTORY_LIMIT,
      items: childProfileHistoryEntryResponseSchema,
    },
  },
);
