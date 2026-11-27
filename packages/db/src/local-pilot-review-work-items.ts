import { randomBytes } from 'node:crypto';

import type { QueryResultRow } from 'pg';

import type { PrincipalTransactionScope } from './index.js';
import { createFamilyRecordAuthorityGuard } from './local-pilot-family-record-authority.js';
import { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';
import {
  exactRecord,
  validExpectedVersion,
  validLimit,
  validOpaqueId,
  validPrincipal,
  type ResourceErrors,
} from './local-pilot-child-resource-support.js';

export const LOCAL_PILOT_REVIEW_SUBJECT_KINDS = Object.freeze([
  'child_profile',
  'asq3_report',
  'health_exam',
  'knowledge_source',
] as const);
export const LOCAL_PILOT_REVIEW_ACTIONS = Object.freeze([
  'confirm_child_profile',
  'review_asq3_report',
  'review_health_exam',
  'publish_knowledge_source',
  'resume_knowledge_publication',
  'retry_knowledge_cleanup',
  'repair_knowledge_index',
] as const);
export const LOCAL_PILOT_REVIEW_REQUIRED_ROLES = Object.freeze([
  'family_steward',
  'system_admin',
] as const);
export const LOCAL_PILOT_REVIEW_STATUSES = Object.freeze(['open', 'closed'] as const);
export const LOCAL_PILOT_REVIEW_PAGE_LIMIT_MAX = 50 as const;
export const LOCAL_PILOT_REVIEW_RECONCILE_CANDIDATE_LIMIT = 1_000 as const;

export type LocalPilotReviewSubjectKind = (typeof LOCAL_PILOT_REVIEW_SUBJECT_KINDS)[number];
export type LocalPilotReviewAction = (typeof LOCAL_PILOT_REVIEW_ACTIONS)[number];
export type LocalPilotReviewRequiredRole = (typeof LOCAL_PILOT_REVIEW_REQUIRED_ROLES)[number];
export type LocalPilotReviewStatus = (typeof LOCAL_PILOT_REVIEW_STATUSES)[number];

export type LocalPilotReviewCandidate = Readonly<{
  subjectKind: LocalPilotReviewSubjectKind;
  subjectId: string;
  subjectVersion: number;
  action: LocalPilotReviewAction;
  requiredRole: LocalPilotReviewRequiredRole;
}>;

export type LocalPilotReviewWorkItem = LocalPilotReviewCandidate &
  Readonly<{
    itemId: string;
    status: LocalPilotReviewStatus;
    isRead: boolean;
    createdAt: string;
    updatedAt: string;
    closedAt?: string;
    readAt?: string;
  }>;

export type LocalPilotReviewWorkItemPage = Readonly<{
  items: readonly LocalPilotReviewWorkItem[];
  nextCursor?: string;
}>;

export type ReconcileLocalPilotReviewWorkItemsInput = Readonly<{
  principal: PrincipalTransactionScope;
  leaseId: number;
  candidates: readonly LocalPilotReviewCandidate[];
  /** Only these fully enumerated kinds may have disappeared open items closed. */
  completeSubjectKinds: readonly LocalPilotReviewSubjectKind[];
}>;

export type ReconcileLocalPilotReviewWorkItemsResult = Readonly<{
  applied: boolean;
  changedCount: number;
  closedCount: number;
  openCount: number;
}>;

export type ClaimLocalPilotReviewSnapshotInput = Readonly<{
  principal: PrincipalTransactionScope;
}>;

export type ClaimLocalPilotReviewSnapshotResult = Readonly<{
  leaseId: number;
}>;

export type ListLocalPilotReviewWorkItemsInput = Readonly<{
  principal: PrincipalTransactionScope;
  status?: LocalPilotReviewStatus;
  unreadOnly?: boolean;
  limit?: number;
  cursor?: string;
}>;

export type MarkLocalPilotReviewWorkItemReadInput = Readonly<{
  principal: PrincipalTransactionScope;
  itemId: string;
}>;

export type PgLocalPilotReviewWorkItemRepositoryOptions = Readonly<{
  transactionPort: LocalPilotPrincipalTransactionPort;
}>;

export class LocalPilotReviewWorkItemValidationError extends Error {
  readonly code = 'LOCAL_PILOT_REVIEW_WORK_ITEM_INVALID';
  constructor() {
    super('Local pilot review work-item input is invalid');
    this.name = 'LocalPilotReviewWorkItemValidationError';
  }
}

export class LocalPilotReviewWorkItemAuthorityError extends Error {
  readonly code = 'LOCAL_PILOT_REVIEW_WORK_ITEM_AUTHORITY_UNAVAILABLE';
  constructor() {
    super('Local pilot review work-item authority is unavailable');
    this.name = 'LocalPilotReviewWorkItemAuthorityError';
  }
}

export class LocalPilotReviewWorkItemNotFoundError extends Error {
  readonly code = 'LOCAL_PILOT_REVIEW_WORK_ITEM_NOT_FOUND';
  constructor() {
    super('Local pilot review work item was not found');
    this.name = 'LocalPilotReviewWorkItemNotFoundError';
  }
}

export class LocalPilotReviewWorkItemPersistenceError extends Error {
  readonly code = 'LOCAL_PILOT_REVIEW_WORK_ITEM_PERSISTENCE_FAILED';
  constructor() {
    super('Local pilot review work-item persistence failed');
    this.name = 'LocalPilotReviewWorkItemPersistenceError';
  }
}

const requireInboxAuthority = createFamilyRecordAuthorityGuard(
  LocalPilotReviewWorkItemAuthorityError,
  LocalPilotReviewWorkItemPersistenceError,
);

const ERRORS: ResourceErrors = Object.freeze({
  authority: () => new LocalPilotReviewWorkItemAuthorityError(),
  persistence: () => new LocalPilotReviewWorkItemPersistenceError(),
  profileRequired: () => new LocalPilotReviewWorkItemPersistenceError(),
  validation: () => new LocalPilotReviewWorkItemValidationError(),
});
const SUBJECT_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const DEFAULT_PAGE_LIMIT = 20;

type ReviewRow = QueryResultRow & {
  household_id: unknown;
  item_id: unknown;
  subject_kind: unknown;
  subject_id: unknown;
  subject_version: unknown;
  action: unknown;
  required_role: unknown;
  status: unknown;
  created_at: unknown;
  updated_at: unknown;
  cursor_updated_at: unknown;
  closed_at: unknown;
  read_at: unknown;
  is_read: unknown;
};

/** Durable, content-free review inbox projection over authoritative records. */
export class PgLocalPilotReviewWorkItemRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;

  constructor(options: PgLocalPilotReviewWorkItemRepositoryOptions) {
    if (
      typeof options !== 'object' ||
      options === null ||
      Array.isArray(options) ||
      Reflect.ownKeys(options).length !== 1 ||
      !hasOwnDataProperty(options, 'transactionPort')
    ) {
      throw new LocalPilotReviewWorkItemPersistenceError();
    }
    const candidate = options;
    if (!(candidate.transactionPort instanceof LocalPilotPrincipalTransactionPort)) {
      throw new LocalPilotReviewWorkItemPersistenceError();
    }
    this.#transactions = candidate.transactionPort;
  }

  async claimSnapshot(
    input: ClaimLocalPilotReviewSnapshotInput,
    signal?: AbortSignal,
  ): Promise<ClaimLocalPilotReviewSnapshotResult> {
    const value = exactRecord(input, ['principal'], ERRORS.validation);
    const principal = validPrincipal(value['principal'], ERRORS.validation);
    return await this.#transactions.withPrincipalTransaction(
      principal,
      async (transaction) => {
        await requireInboxAuthority(transaction, principal, 'review_inbox:read', true);
        signal?.throwIfAborted();
        try {
          const result = await transaction.query<{ generation: unknown } & QueryResultRow>(
            `INSERT INTO local_pilot_review_reconcile_leases (household_id, generation)
             VALUES ($1, 1)
             ON CONFLICT (household_id)
             DO UPDATE SET
               generation = local_pilot_review_reconcile_leases.generation + 1,
               updated_at = statement_timestamp()
             WHERE local_pilot_review_reconcile_leases.generation < 2147483647
             RETURNING generation`,
            [principal.householdId],
          );
          signal?.throwIfAborted();
          if (result.rowCount !== 1 || result.rows.length !== 1) throw ERRORS.persistence();
          return Object.freeze({ leaseId: validDatabaseVersion(result.rows[0]?.generation) });
        } catch (error) {
          if (error instanceof LocalPilotReviewWorkItemPersistenceError) throw error;
          throw new LocalPilotReviewWorkItemPersistenceError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }

  async reconcile(
    input: ReconcileLocalPilotReviewWorkItemsInput,
    signal?: AbortSignal,
  ): Promise<ReconcileLocalPilotReviewWorkItemsResult> {
    const normalized = normalizeReconcileInput(input);
    return await this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireInboxAuthority(transaction, normalized.principal, 'review_inbox:read', true);
        signal?.throwIfAborted();
        const payload = normalized.candidates.map((candidate) => ({
          item_id: createUuidV7(),
          subject_kind: candidate.subjectKind,
          subject_id: candidate.subjectId,
          subject_version: candidate.subjectVersion,
          action: candidate.action,
          required_role: candidate.requiredRole,
        }));
        try {
          const result = await transaction.query<
            {
              applied: unknown;
              changed_count: unknown;
              closed_count: unknown;
            } & QueryResultRow
          >(
            `WITH current_lease AS MATERIALIZED (
               SELECT lease.generation
               FROM local_pilot_review_reconcile_leases AS lease
               WHERE lease.household_id = $1 AND lease.generation = $4
               FOR UPDATE OF lease
             ), candidates AS MATERIALIZED (
               SELECT candidate.item_id, candidate.subject_kind, candidate.subject_id,
                      candidate.subject_version, candidate.action, candidate.required_role
               FROM jsonb_to_recordset($2::jsonb) AS candidate(
                 item_id uuid, subject_kind text, subject_id uuid,
                 subject_version integer, action text, required_role text
               )
             ), upserted AS (
               INSERT INTO local_pilot_review_work_items (
                 household_id, item_id, subject_kind, subject_id, subject_version,
                 action, required_role, status
               )
               SELECT $1, candidate.item_id, candidate.subject_kind, candidate.subject_id,
                      candidate.subject_version, candidate.action, candidate.required_role, 'open'
               FROM candidates AS candidate
               CROSS JOIN current_lease
               ON CONFLICT (household_id, subject_kind, subject_id, subject_version, action)
               DO UPDATE SET
                 required_role = EXCLUDED.required_role,
                 status = 'open',
                 updated_at = statement_timestamp(),
                 closed_at = NULL
               WHERE local_pilot_review_work_items.status <> 'open'
                  OR local_pilot_review_work_items.required_role <> EXCLUDED.required_role
               RETURNING 1
             ), closed AS (
               UPDATE local_pilot_review_work_items AS item
               SET status = 'closed',
                   updated_at = statement_timestamp(),
                   closed_at = statement_timestamp()
               WHERE item.household_id = $1
                 AND item.status = 'open'
                 AND EXISTS (SELECT 1 FROM current_lease)
                 AND item.subject_kind = ANY($3::text[])
                 AND NOT EXISTS (
                   SELECT 1 FROM candidates AS candidate
                   WHERE candidate.subject_kind = item.subject_kind
                     AND candidate.subject_id = item.subject_id
                     AND candidate.subject_version = item.subject_version
                     AND candidate.action = item.action
                 )
               RETURNING 1
             )
             SELECT
               EXISTS (SELECT 1 FROM current_lease) AS applied,
               (SELECT count(*)::integer FROM upserted) AS changed_count,
               (SELECT count(*)::integer FROM closed) AS closed_count`,
            [
              normalized.principal.householdId,
              JSON.stringify(payload),
              normalized.completeSubjectKinds,
              normalized.leaseId,
            ],
          );
          signal?.throwIfAborted();
          if (result.rowCount !== 1 || result.rows.length !== 1) throw ERRORS.persistence();
          const row = result.rows[0];
          const open = await transaction.query<{ open_count: unknown } & QueryResultRow>(
            `SELECT count(*)::integer AS open_count
             FROM local_pilot_review_work_items AS item
             WHERE item.household_id = $1 AND item.status = 'open'`,
            [normalized.principal.householdId],
          );
          signal?.throwIfAborted();
          if (open.rowCount !== 1 || open.rows.length !== 1) throw ERRORS.persistence();
          return Object.freeze({
            applied: validBoolean(row?.applied),
            changedCount: validCount(row?.changed_count),
            closedCount: validCount(row?.closed_count),
            openCount: validCount(open.rows[0]?.open_count),
          });
        } catch (error) {
          if (error instanceof LocalPilotReviewWorkItemPersistenceError) throw error;
          throw new LocalPilotReviewWorkItemPersistenceError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }

  async list(
    input: ListLocalPilotReviewWorkItemsInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotReviewWorkItemPage> {
    const normalized = normalizeListInput(input);
    return await this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireInboxAuthority(transaction, normalized.principal, 'review_inbox:read');
        try {
          const result = await transaction.query<ReviewRow>(
            `SELECT item.household_id, item.item_id, item.subject_kind, item.subject_id,
                    item.subject_version, item.action, item.required_role, item.status,
                    item.created_at, item.updated_at, item.closed_at, marker.read_at,
                    to_char(
                      item.updated_at AT TIME ZONE 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
                    ) AS cursor_updated_at,
                    (marker.read_at IS NOT NULL AND marker.read_at >= item.updated_at) AS is_read
             FROM local_pilot_review_work_items AS item
             LEFT JOIN local_pilot_review_work_item_reads AS marker
               ON marker.household_id = item.household_id
              AND marker.item_id = item.item_id
              AND marker.member_id = $2
             WHERE item.household_id = $1
               AND ($3::text IS NULL OR item.status = $3)
               AND (NOT $4::boolean OR marker.read_at IS NULL OR marker.read_at < item.updated_at)
               AND (
                 $5::timestamptz IS NULL
                 OR (item.updated_at, item.item_id) < ($5::timestamptz, $6::uuid)
               )
             ORDER BY item.updated_at DESC, item.item_id DESC
             LIMIT $7`,
            [
              normalized.principal.householdId,
              normalized.principal.memberId,
              normalized.status ?? null,
              normalized.unreadOnly,
              normalized.cursor?.updatedAt ?? null,
              normalized.cursor?.itemId ?? null,
              normalized.limit + 1,
            ],
          );
          signal?.throwIfAborted();
          if (result.rowCount !== result.rows.length || result.rows.length > normalized.limit + 1) {
            throw ERRORS.persistence();
          }
          const rows = result.rows.map((row) => validReviewRow(row, normalized.principal));
          const hasMore = rows.length > normalized.limit;
          const visible = rows.slice(0, normalized.limit);
          const next = hasMore ? visible.at(-1) : undefined;
          return Object.freeze({
            items: Object.freeze(visible.map(({ item }) => item)),
            ...(next === undefined
              ? {}
              : { nextCursor: encodeCursor(next.cursorUpdatedAt, next.item.itemId) }),
          });
        } catch (error) {
          if (error instanceof LocalPilotReviewWorkItemPersistenceError) throw error;
          throw new LocalPilotReviewWorkItemPersistenceError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }

  async markRead(
    input: MarkLocalPilotReviewWorkItemReadInput,
    signal?: AbortSignal,
  ): Promise<void> {
    const normalized = normalizeMarkReadInput(input);
    return await this.#transactions.withPrincipalTransaction(
      normalized.principal,
      async (transaction) => {
        await requireInboxAuthority(transaction, normalized.principal, 'review_inbox:mark_read');
        try {
          const result = await transaction.query(
            `INSERT INTO local_pilot_review_work_item_reads (
               household_id, item_id, member_id
             )
             SELECT item.household_id, item.item_id, $3
             FROM local_pilot_review_work_items AS item
             WHERE item.household_id = $1 AND item.item_id = $2 AND item.status = 'open'
             ON CONFLICT (household_id, item_id, member_id)
             DO UPDATE SET read_at = statement_timestamp()
             RETURNING item_id`,
            [normalized.principal.householdId, normalized.itemId, normalized.principal.memberId],
          );
          signal?.throwIfAborted();
          if (result.rowCount === 0 && result.rows.length === 0) {
            throw new LocalPilotReviewWorkItemNotFoundError();
          }
          if (result.rowCount !== 1 || result.rows.length !== 1) throw ERRORS.persistence();
        } catch (error) {
          if (
            error instanceof LocalPilotReviewWorkItemNotFoundError ||
            error instanceof LocalPilotReviewWorkItemPersistenceError
          ) {
            throw error;
          }
          throw new LocalPilotReviewWorkItemPersistenceError();
        }
      },
      signal === undefined ? {} : { signal },
    );
  }
}

function normalizeReconcileInput(input: ReconcileLocalPilotReviewWorkItemsInput) {
  const value = exactRecord(
    input,
    ['principal', 'leaseId', 'candidates', 'completeSubjectKinds'],
    ERRORS.validation,
  );
  const principal = validPrincipal(value['principal'], ERRORS.validation);
  if (
    !Array.isArray(value['candidates']) ||
    value['candidates'].length > LOCAL_PILOT_REVIEW_RECONCILE_CANDIDATE_LIMIT ||
    !Array.isArray(value['completeSubjectKinds']) ||
    value['completeSubjectKinds'].length < 1 ||
    value['completeSubjectKinds'].length > LOCAL_PILOT_REVIEW_SUBJECT_KINDS.length
  ) {
    throw ERRORS.validation();
  }
  const completeSubjectKinds = value['completeSubjectKinds'].map(validSubjectKind);
  if (new Set(completeSubjectKinds).size !== completeSubjectKinds.length) {
    throw ERRORS.validation();
  }
  const candidates = value['candidates'].map(normalizeCandidate);
  const identities = new Set<string>();
  for (const candidate of candidates) {
    if (!completeSubjectKinds.includes(candidate.subjectKind)) throw ERRORS.validation();
    const identity = [
      candidate.subjectKind,
      candidate.subjectId,
      String(candidate.subjectVersion),
      candidate.action,
    ].join(':');
    if (identities.has(identity)) throw ERRORS.validation();
    identities.add(identity);
  }
  candidates.sort(compareCandidate);
  completeSubjectKinds.sort();
  return Object.freeze({
    principal,
    leaseId: validExpectedVersion(value['leaseId'], ERRORS.validation),
    candidates: Object.freeze(candidates),
    completeSubjectKinds: Object.freeze(completeSubjectKinds),
  });
}

function normalizeCandidate(input: unknown): LocalPilotReviewCandidate {
  const value = exactRecord(
    input,
    ['subjectKind', 'subjectId', 'subjectVersion', 'action', 'requiredRole'],
    ERRORS.validation,
  );
  const subjectId = value['subjectId'];
  if (typeof subjectId !== 'string' || !SUBJECT_UUID_PATTERN.test(subjectId)) {
    throw ERRORS.validation();
  }
  const action = enumValue(value['action'], LOCAL_PILOT_REVIEW_ACTIONS);
  const requiredRole = enumValue(value['requiredRole'], LOCAL_PILOT_REVIEW_REQUIRED_ROLES);
  const subjectKind = validSubjectKind(value['subjectKind']);
  if (!hasExactReviewRouting(subjectKind, action, requiredRole)) {
    throw ERRORS.validation();
  }
  return Object.freeze({
    subjectKind,
    subjectId,
    subjectVersion: validExpectedVersion(value['subjectVersion'], ERRORS.validation),
    action,
    requiredRole,
  });
}

function normalizeListInput(input: ListLocalPilotReviewWorkItemsInput) {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw ERRORS.validation();
  const value = input as Record<string, unknown>;
  const allowed = new Set(['principal', 'status', 'unreadOnly', 'limit', 'cursor']);
  if (
    Reflect.ownKeys(value).some(
      (key) => typeof key !== 'string' || !allowed.has(key) || !hasOwnDataProperty(value, key),
    ) ||
    !hasOwnDataProperty(value, 'principal')
  ) {
    throw ERRORS.validation();
  }
  const unreadOnly = value['unreadOnly'] ?? false;
  if (typeof unreadOnly !== 'boolean') throw ERRORS.validation();
  return Object.freeze({
    principal: validPrincipal(value['principal'], ERRORS.validation),
    status:
      value['status'] === undefined
        ? undefined
        : enumValue(value['status'], LOCAL_PILOT_REVIEW_STATUSES),
    unreadOnly,
    limit:
      value['limit'] === undefined
        ? DEFAULT_PAGE_LIMIT
        : validLimit(value['limit'], ERRORS.validation),
    cursor: value['cursor'] === undefined ? undefined : decodeCursor(value['cursor']),
  });
}

function normalizeMarkReadInput(input: MarkLocalPilotReviewWorkItemReadInput) {
  const value = exactRecord(input, ['principal', 'itemId'], ERRORS.validation);
  return Object.freeze({
    principal: validPrincipal(value['principal'], ERRORS.validation),
    itemId: validOpaqueId(value['itemId'], ERRORS.validation),
  });
}

function validReviewRow(
  row: ReviewRow,
  principal: PrincipalTransactionScope,
): Readonly<{ item: LocalPilotReviewWorkItem; cursorUpdatedAt: string }> {
  if (
    row.household_id !== principal.householdId ||
    typeof row.item_id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(row.item_id) ||
    typeof row.subject_id !== 'string' ||
    !SUBJECT_UUID_PATTERN.test(row.subject_id) ||
    typeof row.is_read !== 'boolean'
  ) {
    throw ERRORS.persistence();
  }
  const subjectKind = enumDatabaseValue(row.subject_kind, LOCAL_PILOT_REVIEW_SUBJECT_KINDS);
  const action = enumDatabaseValue(row.action, LOCAL_PILOT_REVIEW_ACTIONS);
  const requiredRole = enumDatabaseValue(row.required_role, LOCAL_PILOT_REVIEW_REQUIRED_ROLES);
  const status = enumDatabaseValue(row.status, LOCAL_PILOT_REVIEW_STATUSES);
  const subjectVersion = validDatabaseVersion(row.subject_version);
  const createdAt = validInstant(row.created_at);
  const updatedAt = validInstant(row.updated_at);
  const cursorUpdatedAt = validCursorInstant(row.cursor_updated_at);
  const closedAt = row.closed_at === null ? undefined : validInstant(row.closed_at);
  const readAt = row.read_at === null ? undefined : validInstant(row.read_at);
  if (
    !hasExactReviewRouting(subjectKind, action, requiredRole) ||
    cursorUpdatedAt.slice(0, 23) + 'Z' !== updatedAt ||
    Date.parse(createdAt) > Date.parse(updatedAt) ||
    (status === 'open') !== (closedAt === undefined) ||
    (closedAt !== undefined && Date.parse(closedAt) > Date.parse(updatedAt)) ||
    // pg's Date parser truncates microseconds. Equal millisecond values cannot
    // re-check PostgreSQL's exact comparison, so retain its authoritative flag.
    (row.is_read && (readAt === undefined || Date.parse(readAt) < Date.parse(updatedAt))) ||
    (!row.is_read && readAt !== undefined && Date.parse(readAt) > Date.parse(updatedAt))
  ) {
    throw ERRORS.persistence();
  }
  return Object.freeze({
    cursorUpdatedAt,
    item: Object.freeze({
      itemId: row.item_id,
      subjectKind,
      subjectId: row.subject_id,
      subjectVersion,
      action,
      requiredRole,
      status,
      isRead: row.is_read,
      createdAt,
      updatedAt,
      ...(closedAt === undefined ? {} : { closedAt }),
      ...(readAt === undefined ? {} : { readAt }),
    }),
  });
}

function hasExactReviewRouting(
  subjectKind: LocalPilotReviewSubjectKind,
  action: LocalPilotReviewAction,
  requiredRole: LocalPilotReviewRequiredRole,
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

function validSubjectKind(value: unknown): LocalPilotReviewSubjectKind {
  return enumValue(value, LOCAL_PILOT_REVIEW_SUBJECT_KINDS);
}

function enumValue<const T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) throw ERRORS.validation();
  return value as T;
}

function enumDatabaseValue<const T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) throw ERRORS.persistence();
  return value as T;
}

function validCount(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 2_147_483_647) {
    throw ERRORS.persistence();
  }
  return value as number;
}

function validBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw ERRORS.persistence();
  return value;
}

function validDatabaseVersion(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 2_147_483_647) {
    throw ERRORS.persistence();
  }
  return value as number;
}

function validInstant(value: unknown): string {
  const instant = value instanceof Date ? value.toISOString() : value;
  if (
    typeof instant !== 'string' ||
    !ISO_INSTANT_PATTERN.test(instant) ||
    !Number.isFinite(Date.parse(instant))
  ) {
    throw ERRORS.persistence();
  }
  return instant;
}

function encodeCursor(cursorUpdatedAt: string, itemId: string): string {
  return Buffer.from(JSON.stringify([1, cursorUpdatedAt, itemId]), 'utf8').toString('base64url');
}

function decodeCursor(value: unknown): Readonly<{ updatedAt: string; itemId: string }> {
  if (typeof value !== 'string' || value.length < 8 || value.length > 512)
    throw ERRORS.validation();
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) throw ERRORS.validation();
    const decoded = JSON.parse(bytes.toString('utf8')) as unknown;
    if (
      !Array.isArray(decoded) ||
      decoded.length !== 3 ||
      decoded[0] !== 1 ||
      typeof decoded[1] !== 'string' ||
      typeof decoded[2] !== 'string'
    ) {
      throw ERRORS.validation();
    }
    return Object.freeze({
      updatedAt: validCursorInstant(decoded[1], ERRORS.validation),
      itemId: validOpaqueId(decoded[2], ERRORS.validation),
    });
  } catch (error) {
    if (error instanceof LocalPilotReviewWorkItemValidationError) throw error;
    throw ERRORS.validation();
  }
}

function validCursorInstant(value: unknown, error: () => Error = ERRORS.persistence): string {
  if (typeof value !== 'string') throw error();
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{6})Z$/u.exec(value);
  if (match === null) throw error();
  const millisecondInstant = `${match[1]}.${match[2]!.slice(0, 3)}Z`;
  if (
    !Number.isFinite(Date.parse(millisecondInstant)) ||
    new Date(millisecondInstant).toISOString() !== millisecondInstant
  ) {
    throw error();
  }
  return value;
}

function compareCandidate(
  left: LocalPilotReviewCandidate,
  right: LocalPilotReviewCandidate,
): number {
  return (
    left.subjectKind.localeCompare(right.subjectKind) ||
    left.subjectId.localeCompare(right.subjectId) ||
    left.subjectVersion - right.subjectVersion ||
    left.action.localeCompare(right.action)
  );
}

function createUuidV7(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff) throw ERRORS.persistence();
  const timeHex = now.toString(16).padStart(12, '0');
  const randomHex = randomBytes(9).toString('hex');
  const variant = ((Number.parseInt(randomHex[3] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${timeHex.slice(0, 8)}-${timeHex.slice(8)}-7${randomHex.slice(0, 3)}-${variant}${randomHex.slice(3, 6)}-${randomHex.slice(6, 18)}`;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor && descriptor.enumerable === true;
}
