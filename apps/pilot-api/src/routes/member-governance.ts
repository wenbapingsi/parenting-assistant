import {
  LOCAL_PILOT_GOVERNANCE_ACTIONS,
  type LocalPilotGovernanceAction,
} from '@parenting-assistant/db';
import { can, FAMILY_MEMBER_ROLES, type FamilyMemberAction } from '@parenting-assistant/domain';
import type { FastifyInstance } from 'fastify';
import { PilotApiError } from '../http/errors.js';
import { UUID_V7_PATTERN } from '../http/request.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { requireCsrf, requireSession } from '../http/session.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { requireFamilyMemberAuthority } from './member-access.js';

const grants = {
  set_co_guardian: 'members:change_role',
  set_caregiver: 'members:change_role',
  grant_admin: 'members:change_admin',
  remove_admin: 'members:change_admin',
  revoke: 'members:revoke',
  propose_primary: 'members:propose_primary_handoff',
  confirm_primary: 'members:confirm_primary_handoff',
} as const satisfies Record<LocalPilotGovernanceAction, FamilyMemberAction>;

const memberId = { type: 'string', pattern: UUID_V7_PATTERN.source };
const revision = { type: 'integer', minimum: 0, maximum: 2147483647 };
const cursor = { ...revision, minimum: 1 };
const action = { type: 'string', enum: LOCAL_PILOT_GOVERNANCE_ACTIONS };
const role = { type: 'string', enum: FAMILY_MEMBER_ROLES };
const relationship = { enum: ['husband', 'wife', null] };
const bool = { type: 'boolean' };
const member = strictObjectSchema(['memberId', 'relationship', 'role', 'systemAdmin', 'status'], {
  memberId,
  relationship,
  role,
  systemAdmin: bool,
  status: { type: 'string', enum: ['active', 'revoked'] },
});
const audit = strictObjectSchema(
  ['revision', 'actorMemberId', 'targetMemberId', 'action', 'occurredAt'],
  {
    revision,
    actorMemberId: memberId,
    targetMemberId: memberId,
    action,
    occurredAt: { type: 'string' },
  },
);
const pending = strictObjectSchema(['revision', 'targetMemberId', 'relationship', 'role'], {
  revision,
  targetMemberId: memberId,
  relationship,
  role,
});
const state = strictObjectSchema(
  [
    'actorMemberId',
    'canManage',
    'canConfirmHandoff',
    'revision',
    'members',
    'audit',
    'pending',
    'nextBeforeRevision',
  ],
  {
    actorMemberId: memberId,
    canManage: bool,
    canConfirmHandoff: bool,
    revision,
    members: { type: 'array', items: member },
    audit: { type: 'array', items: audit },
    pending: { anyOf: [{ type: 'null' }, pending] },
    nextBeforeRevision: { anyOf: [{ type: 'null' }, cursor] },
  },
);

export function registerMemberGovernanceRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const path = '/pilot/v1/member-governance';
  app.get<{ Querystring: { beforeRevision?: number } }>(
    path,
    {
      schema: {
        querystring: strictObjectSchema([], { beforeRevision: cursor }),
        response: { 200: state, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const actor = await requireFamilyMemberAuthority(composition, session, operation.signal);
        if (!actor.systemAdmin && actor.role !== 'primary_guardian')
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        const result = await composition.runtimeDatabase.memberGovernance.read(
          session.principal,
          request.query.beforeRevision ?? null,
          operation.signal,
        );
        return {
          actorMemberId: result.viewerMemberId,
          canManage: result.systemAdmin,
          canConfirmHandoff: result.role === 'primary_guardian' && result.pendingHandoff !== null,
          revision: result.revision,
          members: result.systemAdmin ? result.members : [],
          audit: result.systemAdmin ? result.audit : [],
          pending: result.pendingHandoff,
          nextBeforeRevision: result.systemAdmin ? result.nextBeforeRevision : null,
        };
      } finally {
        operation.dispose();
      }
    },
  );
  app.post<{
    Body: { action: LocalPilotGovernanceAction; targetMemberId: string; expectedRevision: number };
  }>(
    path + '/actions',
    {
      preValidation: async (request) => {
        if (!Number.isSafeInteger(request.body?.expectedRevision)) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
      },
      schema: {
        body: strictObjectSchema(['action', 'targetMemberId', 'expectedRevision'], {
          action,
          targetMemberId: memberId,
          expectedRevision: revision,
        }),
        response: { 200: strictObjectSchema(['revision'], { revision }), ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        const actor = await requireFamilyMemberAuthority(composition, session, operation.signal);
        const { action, targetMemberId, expectedRevision } = request.body;
        if (!can(actor, grants[action], { householdId: actor.householdId, targetMemberId }))
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        const next = await composition.runtimeDatabase.memberGovernance.apply(
          session.principal,
          action,
          targetMemberId,
          expectedRevision,
          operation.signal,
        );
        return { revision: next };
      } finally {
        operation.dispose();
      }
    },
  );
}
