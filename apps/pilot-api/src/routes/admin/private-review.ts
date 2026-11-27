import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { LocalPilotPrivateReviewError, type LocalPilotTurn } from '@parenting-assistant/db';
import { can } from '@parenting-assistant/domain';

import { PilotApiError } from '../../http/errors.js';
import { UUID_V7_PATTERN } from '../../http/request.js';
import { errorResponseSchemas, strictObjectSchema } from '../../http/schema.js';
import { requireCsrf, requireSession } from '../../http/session.js';
import {
  buildLocalAlphaQualityRun,
  localAlphaQualityRunResponseSchema,
} from '../../local-quality-diagnostics.js';
import { beginLocalPilotOperation } from '../../operation-signal.js';
import type { ValidLocalPilotAppComposition } from '../composition.js';
import { conversationTitle } from '../conversation-output.js';
import { requireFamilyMemberAuthority } from '../member-access.js';

type ReviewBody = {
  targetMemberId?: string;
  keyword?: string;
  cursor?: string;
  conversationId?: string;
};
const uuid = { type: 'string', pattern: UUID_V7_PATTERN.source };
const cursorField = { type: 'string', minLength: 80, maxLength: 80 };
const nextCursor = { anyOf: [cursorField, { type: 'null' }] };
const text = { type: 'string' };
const optionalText = { anyOf: [text, { type: 'null' }] };
const item = strictObjectSchema(['memberId', 'conversationId', 'title'], {
  memberId: uuid,
  conversationId: uuid,
  title: text,
});
const detailFields = {
  requestId: uuid,
  request: text,
  reply: text,
  createdAt: text,
  feedback: optionalText,
  feedbackReason: optionalText,
  diagnostic: localAlphaQualityRunResponseSchema,
};
const pageSchema = (key: string, entry: object) =>
  strictObjectSchema([key, 'nextCursor'], { [key]: { type: 'array', items: entry }, nextCursor });

function searchable(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

function matchesText(turn: LocalPilotTurn, keyword: string): boolean {
  return (
    !keyword ||
    searchable(turn.request).includes(keyword) ||
    searchable(turn.reply).includes(keyword)
  );
}

function invalidCursor(): never {
  throw new PilotApiError(400, 'invalid_request', 'Request rejected');
}

/** Server-local cursor binding keeps plaintext search terms out of pagination tokens. */
function pageCursors() {
  const key = randomBytes(32);
  const encode = (id: string, scope: string) =>
    id + '.' + createHmac('sha256', key).update(scope).update(id).digest('base64url');
  const decode = (token: string, scope: string) => {
    const id = token.slice(0, 36);
    if (!UUID_V7_PATTERN.test(id)) invalidCursor();
    const expected = Buffer.from(encode(id, scope));
    const received = Buffer.from(token);
    if (expected.length !== received.length || !timingSafeEqual(expected, received))
      invalidCursor();
    return id;
  };
  return { encode, decode };
}

function mapReadError(error: unknown): never {
  if (error instanceof LocalPilotPrivateReviewError) {
    if (error.reason === 'denied') throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    if (error.reason === 'not_found')
      throw new PilotApiError(404, 'not_found', 'Resource not found');
    if (error.reason === 'invalid')
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
  }
  throw error;
}

export function registerAdminPrivateReview(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const cursors = pageCursors();
  const path = '/pilot/v1/admin/private-review';
  async function read(
    request: FastifyRequest<{ Body: ReviewBody }>,
    reply: FastifyReply,
    detail: boolean,
  ) {
    const operation = beginLocalPilotOperation(request.raw, reply.raw);
    try {
      const session = requireSession(request, composition.sessionCodec);
      requireCsrf(request, composition.sessionCodec, session);
      const { targetMemberId = null, conversationId = null, cursor } = request.body;
      const keyword = searchable(request.body.keyword ?? '');
      const action = detail ? 'detail' : keyword ? 'search' : 'list';
      const { householdId, memberId } = session.principal;
      const scope = JSON.stringify([
        householdId,
        memberId,
        action,
        targetMemberId,
        conversationId,
        keyword,
      ]);
      const after = cursor === undefined ? null : cursors.decode(cursor, scope);

      // The SQL entry point rechecks the administrator before reading rows and audits the outcome.
      const page = await composition.runtimeDatabase.privateReview
        .read(
          session.principal,
          { action, targetMemberId, conversationId, cursor: after },
          operation.signal,
        )
        .catch(mapReadError);
      const actor = await requireFamilyMemberAuthority(composition, session, operation.signal);
      if (
        !can(actor, detail ? 'private_chat:admin_read' : 'private_chat:admin_search', {
          householdId,
          accessPath: 'admin_review',
          ...(targetMemberId && { ownerMemberId: targetMemberId }),
        })
      ) {
        throw new PilotApiError(403, 'forbidden', 'Request forbidden');
      }
      for (const { turn } of page.rows) {
        if (
          turn.visibility !== 'member_private' ||
          turn.householdId !== householdId ||
          turn.memberId === memberId ||
          (targetMemberId !== null && turn.memberId !== targetMemberId) ||
          (detail && turn.conversationId !== conversationId)
        ) {
          throw new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
        }
      }
      const continuation = page.nextCursor === null ? null : cursors.encode(page.nextCursor, scope);
      if (detail) {
        return {
          turns: page.rows.map(({ turn, binding }) => ({
            requestId: turn.requestId,
            request: turn.request,
            reply: turn.reply,
            createdAt: turn.createdAt,
            feedback: turn.feedback,
            feedbackReason: turn.feedbackReason,
            diagnostic: buildLocalAlphaQualityRun(turn, binding),
          })),
          nextCursor: continuation,
        };
      }
      const items = new Map<string, { memberId: string; conversationId: string; title: string }>();
      for (const { turn, firstRequest } of page.rows) {
        const title = conversationTitle(firstRequest);
        if (matchesText(turn, keyword) || searchable(title).includes(keyword)) {
          items.set(turn.conversationId, {
            memberId: turn.memberId,
            conversationId: turn.conversationId,
            title,
          });
        }
      }
      return { items: [...items.values()], nextCursor: continuation };
    } finally {
      operation.dispose();
    }
  }
  app.post<{ Body: ReviewBody }>(
    path + '/conversations',
    {
      schema: {
        body: strictObjectSchema([], {
          targetMemberId: uuid,
          keyword: { type: 'string', maxLength: 120 },
          cursor: cursorField,
        }),
        response: { 200: pageSchema('items', item), ...errorResponseSchemas },
      },
    },
    (req, rep) => read(req, rep, false),
  );
  app.post<{ Body: ReviewBody }>(
    path + '/detail',
    {
      schema: {
        body: strictObjectSchema(['targetMemberId', 'conversationId'], {
          targetMemberId: uuid,
          conversationId: uuid,
          cursor: cursorField,
        }),
        response: {
          200: pageSchema('turns', strictObjectSchema(Object.keys(detailFields), detailFields)),
          ...errorResponseSchemas,
        },
      },
    },
    (req, rep) => read(req, rep, true),
  );
}
