import {
  JsonValueSchema,
  type JsonValue,
  type OpaqueId,
  type UtcTimestamp,
} from '@parenting-assistant/contracts';

import { authorizeHouseholdAction, type AuthorizationDeniedReason } from './authorization.js';
import {
  isActiveMembership,
  membershipHasRole,
  type HouseholdMembership,
  type HouseholdRole,
} from './membership.js';
import type { FamilyStewardReviewCategory } from './review-policy.js';

export const REVIEW_ITEM_STATUSES = [
  'pending',
  'approved',
  'edited',
  'rejected',
  'expired',
] as const;

export type ReviewItemStatus = (typeof REVIEW_ITEM_STATUSES)[number];
export type ReviewItemPriority = 'low' | 'normal' | 'high' | 'critical';

const noTransitions = Object.freeze([]) as readonly ReviewItemStatus[];

export const REVIEW_ITEM_TRANSITIONS: Readonly<
  Record<ReviewItemStatus, readonly ReviewItemStatus[]>
> = Object.freeze({
  pending: Object.freeze(['approved', 'edited', 'rejected', 'expired'] as const),
  approved: noTransitions,
  edited: noTransitions,
  rejected: noTransitions,
  expired: noTransitions,
});

interface ActorReviewDecision {
  readonly actorMemberId: OpaqueId;
  readonly decidedAt: UtcTimestamp;
  readonly reason?: string;
  readonly resultingVersionId?: OpaqueId;
}

export type ReviewItemDecision =
  | ({ readonly type: 'approved' } & ActorReviewDecision)
  | ({ readonly type: 'edited'; readonly editedValue: JsonValue } & ActorReviewDecision)
  | ({ readonly type: 'rejected' } & ActorReviewDecision)
  | {
      readonly type: 'expired';
      readonly decidedAt: UtcTimestamp;
      readonly systemActor: 'review_expiry_worker';
    };

export interface ReviewItem {
  readonly id: OpaqueId;
  readonly householdId: OpaqueId;
  readonly category: FamilyStewardReviewCategory;
  readonly priority: ReviewItemPriority;
  readonly proposedValue: JsonValue;
  readonly currentValue?: JsonValue;
  readonly sourceId?: OpaqueId;
  readonly evidenceLocator?: string;
  readonly confidence?: number;
  readonly conflictGroupId?: OpaqueId;
  readonly requiredRole: 'family_steward';
  readonly status: ReviewItemStatus;
  readonly version: number;
  readonly createdByMemberId: OpaqueId;
  readonly createdAt: UtcTimestamp;
  readonly decision?: ReviewItemDecision;
}

export interface CreateReviewItemInput {
  readonly id: OpaqueId;
  readonly householdId: OpaqueId;
  readonly category: FamilyStewardReviewCategory;
  readonly priority: ReviewItemPriority;
  readonly proposedValue: JsonValue;
  readonly currentValue?: JsonValue;
  readonly sourceId?: OpaqueId;
  readonly evidenceLocator?: string;
  readonly confidence?: number;
  readonly conflictGroupId?: OpaqueId;
  readonly createdByMemberId: OpaqueId;
  readonly createdAt: UtcTimestamp;
}

export function createPendingReviewItem(input: CreateReviewItemInput): ReviewItem {
  return {
    ...input,
    requiredRole: 'family_steward',
    status: 'pending',
    version: 1,
  };
}

interface ActorCommandBase {
  readonly expectedVersion: number;
  readonly actorMembership: HouseholdMembership | null | undefined;
  readonly decidedAt: UtcTimestamp;
  readonly resultingVersionId?: OpaqueId;
}

export type ReviewItemCommand =
  | (ActorCommandBase & {
      readonly type: 'approve';
      readonly reason?: string;
    })
  | (ActorCommandBase & {
      readonly type: 'edit';
      readonly editedValue: JsonValue;
      readonly reason: string;
    })
  | (ActorCommandBase & {
      readonly type: 'reject';
      readonly reason: string;
    })
  | {
      readonly type: 'expire';
      readonly expectedVersion: number;
      readonly decidedAt: UtcTimestamp;
      readonly systemActor: 'review_expiry_worker';
    };

export interface ReviewItemAuditRecord {
  readonly reviewItemId: OpaqueId;
  readonly householdId: OpaqueId;
  readonly fromStatus: ReviewItemStatus;
  readonly toStatus: ReviewItemStatus;
  readonly versionBefore: number;
  readonly versionAfter: number;
  readonly actorMemberId: OpaqueId | null;
  readonly occurredAt: UtcTimestamp;
  readonly reason: string | null;
}

export type ReviewItemTransitionFailureCode =
  'stale_version' | 'invalid_transition' | 'forbidden' | 'invalid_command';

export type ReviewItemTransitionResult =
  | {
      readonly ok: true;
      readonly item: ReviewItem;
      readonly audit: ReviewItemAuditRecord;
    }
  | {
      readonly ok: false;
      readonly code: ReviewItemTransitionFailureCode;
      readonly currentVersion: number;
      readonly authorizationReason?: AuthorizationDeniedReason;
    };

function failed(
  item: ReviewItem,
  code: ReviewItemTransitionFailureCode,
  authorizationReason?: AuthorizationDeniedReason,
): ReviewItemTransitionResult {
  return authorizationReason === undefined
    ? { ok: false, code, currentVersion: item.version }
    : { ok: false, code, currentVersion: item.version, authorizationReason };
}

function isValidExpectedVersion(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

function isNonBlankReason(value: string | undefined): boolean {
  return value !== undefined && value.trim().length > 0 && value.length <= 2_000;
}

function authorizeReviewer(
  item: ReviewItem,
  membership: HouseholdMembership | null | undefined,
  requiredRole: HouseholdRole,
): AuthorizationDeniedReason | null {
  const authorization = authorizeHouseholdAction({
    householdId: item.householdId,
    membership,
    permission: 'review_item:resolve',
  });
  if (!authorization.allowed) {
    return authorization.reason;
  }
  if (!isActiveMembership(membership) || !membershipHasRole(membership, requiredRole)) {
    return 'role_not_granted';
  }
  return null;
}

function actorDecision(
  command: Exclude<ReviewItemCommand, { readonly type: 'expire' }>,
  actorMemberId: OpaqueId,
): ReviewItemDecision {
  const optionalFields = {
    ...(command.reason === undefined ? {} : { reason: command.reason.trim() }),
    ...(command.resultingVersionId === undefined
      ? {}
      : { resultingVersionId: command.resultingVersionId }),
  };

  if (command.type === 'edit') {
    return {
      type: 'edited',
      actorMemberId,
      decidedAt: command.decidedAt,
      editedValue: command.editedValue,
      ...optionalFields,
    };
  }
  return {
    type: command.type === 'approve' ? 'approved' : 'rejected',
    actorMemberId,
    decidedAt: command.decidedAt,
    ...optionalFields,
  };
}

/**
 * Pure compare-and-swap transition. Repositories must use item.version in the SQL
 * update predicate and persist the returned audit record in the same transaction.
 */
export function transitionReviewItemCas(
  item: ReviewItem,
  command: ReviewItemCommand,
): ReviewItemTransitionResult {
  if (!isValidExpectedVersion(command.expectedVersion) || item.version >= Number.MAX_SAFE_INTEGER) {
    return failed(item, 'invalid_command');
  }
  if (command.expectedVersion !== item.version) {
    return failed(item, 'stale_version');
  }
  if (
    !REVIEW_ITEM_TRANSITIONS[item.status].includes(
      command.type === 'expire'
        ? 'expired'
        : command.type === 'approve'
          ? 'approved'
          : command.type === 'edit'
            ? 'edited'
            : 'rejected',
    )
  ) {
    return failed(item, 'invalid_transition');
  }

  let nextStatus: ReviewItemStatus;
  let decision: ReviewItemDecision;
  let actorMemberId: OpaqueId | null;
  let reason: string | null;

  if (command.type === 'expire') {
    nextStatus = 'expired';
    actorMemberId = null;
    reason = null;
    decision = {
      type: 'expired',
      decidedAt: command.decidedAt,
      systemActor: command.systemActor,
    };
  } else {
    const authorizationReason = authorizeReviewer(item, command.actorMembership, item.requiredRole);
    if (authorizationReason !== null) {
      return failed(item, 'forbidden', authorizationReason);
    }
    if (!isActiveMembership(command.actorMembership)) {
      return failed(item, 'forbidden', 'invalid_membership');
    }
    if (
      (command.type === 'edit' || command.type === 'reject') &&
      !isNonBlankReason(command.reason)
    ) {
      return failed(item, 'invalid_command');
    }
    if (
      command.type === 'approve' &&
      command.reason !== undefined &&
      !isNonBlankReason(command.reason)
    ) {
      return failed(item, 'invalid_command');
    }
    if (command.type === 'edit' && !JsonValueSchema.safeParse(command.editedValue).success) {
      return failed(item, 'invalid_command');
    }

    nextStatus =
      command.type === 'approve' ? 'approved' : command.type === 'edit' ? 'edited' : 'rejected';
    actorMemberId = command.actorMembership.memberId;
    reason = command.reason?.trim() ?? null;
    decision = actorDecision(command, actorMemberId);
  }

  const nextVersion = item.version + 1;
  const updatedItem: ReviewItem = {
    ...item,
    status: nextStatus,
    version: nextVersion,
    decision,
  };

  return {
    ok: true,
    item: updatedItem,
    audit: {
      reviewItemId: item.id,
      householdId: item.householdId,
      fromStatus: item.status,
      toStatus: nextStatus,
      versionBefore: item.version,
      versionAfter: nextVersion,
      actorMemberId,
      occurredAt: command.decidedAt,
      reason,
    },
  };
}

export const resolveReviewItemCas = transitionReviewItemCas;
