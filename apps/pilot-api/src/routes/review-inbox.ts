import { can, type FamilyMemberAuthority } from '@parenting-assistant/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LocalPilotReviewWorkItemAuthorityError,
  LocalPilotReviewWorkItemNotFoundError,
  LocalPilotReviewWorkItemPersistenceError,
  LocalPilotReviewWorkItemValidationError,
} from '@parenting-assistant/db';
import type { LocalAlphaProviderAdmin } from '../local-provider-admin.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import {
  LOCAL_ALPHA_REVIEW_INBOX_ACTIONS,
  LOCAL_ALPHA_REVIEW_INBOX_REQUIRED_ROLES,
  LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS,
  localAlphaReviewInboxCandidates,
  type LocalAlphaReviewInboxAction,
  type LocalAlphaReviewInboxRequiredRole,
  type LocalAlphaReviewInboxSubjectKind,
} from '../local-review-inbox.js';
import { PilotApiError } from '../http/errors.js';
import { emptyBodySchema, errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { requiredExactBody, requiredResourceId } from '../http/request.js';
import { requireCsrf, requireSession } from '../http/session.js';
import { providerTestResponseSchema } from './admin/provider-schemas.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { requireFamilyMemberAction, requireActiveAlphaMember } from './member-access.js';

export function registerLocalAlphaReviewInboxRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin?: LocalAlphaProviderAdmin,
): void {
  app.get(
    '/pilot/v1/review-inbox',
    {
      schema: {
        querystring: reviewInboxQuerySchema,
        response: { 200: reviewInboxResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireFamilyMemberAction(
          composition,
          session,
          'review_inbox:read',
          operation.signal,
        );
        const query = requiredReviewInboxQuery(request);
        let leaseId: number;
        try {
          ({ leaseId } = await composition.runtimeDatabase.reviewWorkItems.claimSnapshot(
            { principal: session.principal },
            operation.signal,
          ));
        } catch (error) {
          throw mapReviewInboxError(error);
        }
        const sourceReads = await Promise.allSettled([
          composition.runtimeDatabase.childProfiles.getState(
            { principal: session.principal },
            operation.signal,
          ),
          composition.runtimeDatabase.asq3Reports.list(
            { principal: session.principal },
            operation.signal,
          ),
          composition.runtimeDatabase.healthExams.list(
            { principal: session.principal },
            operation.signal,
          ),
          Promise.resolve().then(async () => {
            operation.signal.throwIfAborted();
            if (providerAdmin === undefined) throw new Error('Knowledge catalog unavailable');
            return (await providerAdmin.readKnowledgeCollection(operation.signal)).sources;
          }),
        ] as const);
        operation.signal.throwIfAborted();

        const incompleteSources: LocalAlphaReviewInboxSubjectKind[] = [];
        const completeSubjectKinds: LocalAlphaReviewInboxSubjectKind[] = [];
        const [profile, asq3, health, knowledge] = sourceReads;
        if (profile.status === 'fulfilled') {
          completeSubjectKinds.push('child_profile');
        } else {
          incompleteSources.push('child_profile');
        }
        if (asq3.status === 'fulfilled') {
          completeSubjectKinds.push('asq3_report');
        } else {
          incompleteSources.push('asq3_report');
        }
        if (health.status === 'fulfilled') {
          completeSubjectKinds.push('health_exam');
        } else {
          incompleteSources.push('health_exam');
        }
        if (knowledge.status === 'fulfilled') {
          completeSubjectKinds.push('knowledge_source');
        } else {
          incompleteSources.push('knowledge_source');
        }

        const candidates = localAlphaReviewInboxCandidates({
          householdId: session.principal.householdId,
          ...(profile.status === 'fulfilled' ? { childProfile: profile.value } : {}),
          ...(asq3.status === 'fulfilled' ? { asq3Reports: asq3.value } : {}),
          ...(health.status === 'fulfilled' ? { healthExams: health.value } : {}),
          ...(knowledge.status === 'fulfilled' ? { knowledgeSources: knowledge.value } : {}),
        });
        try {
          let reconciliationApplied = true;
          if (completeSubjectKinds.length > 0) {
            const reconciliation = await composition.runtimeDatabase.reviewWorkItems.reconcile(
              {
                principal: session.principal,
                leaseId,
                candidates: candidates.map(
                  ({ subjectKind, subjectId, subjectVersion, action, requiredRole }) => ({
                    subjectKind,
                    subjectId,
                    subjectVersion,
                    action,
                    requiredRole,
                  }),
                ),
                completeSubjectKinds,
              },
              operation.signal,
            );
            reconciliationApplied = reconciliation.applied;
          }
          const page = await composition.runtimeDatabase.reviewWorkItems.list(
            {
              principal: session.principal,
              status: 'open',
              limit: query.limit,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            },
            operation.signal,
          );
          operation.signal.throwIfAborted();
          const reportedIncompleteSources = reconciliationApplied
            ? incompleteSources
            : [...LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS];
          const access = providerAdmin?.knowledgeCatalogAccess;
          const firstPublications = new Set<string>();
          if (access === 'publish' && knowledge.status === 'fulfilled') {
            for (const source of knowledge.value) {
              if (
                source.status === 'draft' &&
                !knowledge.value.some(
                  (other) =>
                    other.sourceKey === source.sourceKey &&
                    other.versionId !== source.versionId &&
                    (other.status === 'published' || other.syncState === 'publish_pending'),
                )
              )
                firstPublications.add(source.versionId);
            }
          }
          return {
            items: page.items.map((item) => {
              if (
                item.status !== 'open' ||
                !hasExactReviewInboxRouting(item.subjectKind, item.action, item.requiredRole)
              ) {
                throw new LocalPilotReviewWorkItemPersistenceError();
              }
              return {
                itemId: item.itemId,
                subjectKind: item.subjectKind,
                subjectId: item.subjectId,
                subjectVersion: item.subjectVersion,
                action: item.action,
                requiredRole: item.requiredRole,
                status: item.status,
                read: item.isRead,
                canAct: canActOnReviewInboxItem(
                  item.subjectKind,
                  member,
                  access !== undefined &&
                    access !== 'full' &&
                    !(
                      firstPublications.has(item.subjectId) &&
                      (item.action === 'publish_knowledge_source' ||
                        item.action === 'resume_knowledge_publication')
                    ),
                ),
                createdAt: item.createdAt,
                updatedAt: item.updatedAt,
              };
            }),
            incompleteSources: reportedIncompleteSources,
            ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
          };
        } catch (error) {
          throw mapReviewInboxError(error);
        }
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/review-inbox/:itemId/read',
    {
      schema: {
        params: reviewInboxItemParamsSchema,
        body: emptyBodySchema,
        response: { 200: providerTestResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        requiredExactBody(request, []);
        try {
          await composition.runtimeDatabase.reviewWorkItems.markRead(
            {
              principal: session.principal,
              itemId: requiredResourceId(request, 'itemId'),
            },
            operation.signal,
          );
        } catch (error) {
          throw mapReviewInboxError(error);
        }
        return { status: 'ok' as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function canActOnReviewInboxItem(
  subjectKind: LocalAlphaReviewInboxSubjectKind,
  member: FamilyMemberAuthority,
  knowledgeReadOnly: boolean,
): boolean {
  switch (subjectKind) {
    case 'child_profile':
      return can(member, 'child_profile:confirm', member);
    case 'asq3_report':
    case 'health_exam':
      return can(member, 'report:confirm', member);
    case 'knowledge_source':
      return !knowledgeReadOnly && can(member, 'reference_knowledge:publish', member);
  }
}

function hasExactReviewInboxRouting(
  subjectKind: LocalAlphaReviewInboxSubjectKind,
  action: LocalAlphaReviewInboxAction,
  requiredRole: LocalAlphaReviewInboxRequiredRole,
): boolean {
  switch (subjectKind) {
    case 'child_profile':
      return action === 'confirm_child_profile' && requiredRole === 'family_steward';
    case 'asq3_report':
      return action === 'review_asq3_report' && requiredRole === 'family_steward';
    case 'health_exam':
      return action === 'review_health_exam' && requiredRole === 'family_steward';
    case 'knowledge_source':
      return (
        requiredRole === 'system_admin' &&
        (action === 'publish_knowledge_source' ||
          action === 'resume_knowledge_publication' ||
          action === 'retry_knowledge_cleanup' ||
          action === 'repair_knowledge_index')
      );
  }
}

function mapReviewInboxError(error: unknown): PilotApiError {
  if (error instanceof LocalPilotReviewWorkItemNotFoundError) {
    return new PilotApiError(404, 'not_found', 'Resource not found');
  }
  if (error instanceof LocalPilotReviewWorkItemValidationError) {
    return new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if (error instanceof LocalPilotReviewWorkItemAuthorityError) {
    return new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  if (error instanceof LocalPilotReviewWorkItemPersistenceError) {
    return new PilotApiError(503, 'review_inbox_unavailable', 'Review inbox unavailable');
  }
  return new PilotApiError(503, 'review_inbox_unavailable', 'Review inbox unavailable');
}

function requiredReviewInboxQuery(
  request: FastifyRequest,
): Readonly<{ cursor?: string; limit: number }> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const query = request.query as Record<string, unknown>;
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(cursor === undefined ? {} : { cursor }),
    limit: limit === undefined ? 50 : (limit as number),
  });
}

const reviewInboxQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cursor: { type: 'string', minLength: 1, maxLength: 512 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
} as const;

const reviewInboxItemIdSchema = {
  type: 'string',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
} as const;

const reviewInboxSubjectIdSchema = {
  type: 'string',
  pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
} as const;

const reviewInboxItemParamsSchema = strictObjectSchema(['itemId'], {
  itemId: reviewInboxItemIdSchema,
});

const reviewInboxItemResponseSchema = strictObjectSchema(
  [
    'itemId',
    'subjectKind',
    'subjectId',
    'subjectVersion',
    'action',
    'requiredRole',
    'status',
    'read',
    'canAct',
    'createdAt',
    'updatedAt',
  ],
  {
    itemId: reviewInboxItemIdSchema,
    subjectKind: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS] },
    subjectId: reviewInboxSubjectIdSchema,
    subjectVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    action: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_ACTIONS] },
    requiredRole: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_REQUIRED_ROLES] },
    status: { type: 'string', const: 'open' },
    read: { type: 'boolean' },
    canAct: { type: 'boolean' },
    createdAt: { type: 'string', minLength: 1, maxLength: 64 },
    updatedAt: { type: 'string', minLength: 1, maxLength: 64 },
  },
);

const reviewInboxResponseSchema = strictObjectSchema(['items', 'incompleteSources'], {
  items: { type: 'array', maxItems: 50, items: reviewInboxItemResponseSchema },
  incompleteSources: {
    type: 'array',
    maxItems: LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS.length,
    uniqueItems: true,
    items: { type: 'string', enum: [...LOCAL_ALPHA_REVIEW_INBOX_SUBJECT_KINDS] },
  },
  nextCursor: { type: 'string', minLength: 1, maxLength: 512 },
});
