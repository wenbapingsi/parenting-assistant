import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';
import { parsePushChannel, type PushChannel } from './push-subscriptions.js';
import type { Queryable } from './index.js';
import { INVALID_WORKER_PRIVILEGES } from './local-pilot-worker-catalog.js';

export interface BackgroundJob {
  id: string;
  kind: string;
  householdId: string;
  memberId: string;
  sourceId: string;
  sourceVersion: number;
  targetId: string;
  status: 'queued' | 'running' | 'uncertain' | 'succeeded' | 'failed';
  attempt: number;
  resultRef: string | null;
  operationId: string | null;
}

export interface LeasedJob extends BackgroundJob {
  leaseToken: string;
}

interface JobRow {
  id: string;
  kind: string;
  household_id: string;
  member_id: string;
  source_id: string;
  source_version: number;
  target_id: string;
  status: BackgroundJob['status'];
  attempt: number;
  result_ref: string | null;
  operation_id: string | null;
}

function jobFromRow(row: JobRow): BackgroundJob {
  return {
    id: row.id,
    kind: row.kind,
    householdId: row.household_id,
    memberId: row.member_id,
    sourceId: row.source_id,
    sourceVersion: row.source_version,
    targetId: row.target_id,
    status: row.status,
    attempt: row.attempt,
    resultRef: row.result_ref,
    operationId: row.operation_id,
  };
}

function schemaPrefix(name?: string) {
  if (name === undefined) return '';
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) throw new Error('WORKER_SCHEMA_INVALID');
  return '"' + name + '".';
}

async function value<T>(db: Queryable, expression: string, params: readonly unknown[]): Promise<T> {
  const { rows } = await db.query<{ value: T }>('SELECT ' + expression + ' AS value', params);
  const row = rows[0];
  if (!row) throw new Error('BACKGROUND_JOB_QUERY_INCOMPLETE');
  return row.value;
}

export type EnqueueBackgroundJob = Pick<
  BackgroundJob,
  'kind' | 'sourceId' | 'sourceVersion' | 'targetId'
> & { idempotencyKey: string };

// Call with the member-scoped transaction that writes the source record.
export function enqueueBackgroundJob(
  transaction: Queryable,
  job: EnqueueBackgroundJob,
  schema?: string,
) {
  return value<string>(
    transaction,
    schemaPrefix(schema) + 'pa_job_enqueue($1::text,$2::uuid,$3::integer,$4::uuid,$5::uuid)',
    [job.kind, job.sourceId, job.sourceVersion, job.idempotencyKey, job.targetId],
  );
}

export async function getBackgroundJob(transaction: Queryable, id: string, schema?: string) {
  const row = await value<JobRow | null>(
    transaction,
    schemaPrefix(schema) + 'pa_job_get($1::uuid)',
    [id],
  );
  return row ? jobFromRow(row) : null;
}

export type ReconcileBackgroundJob = {
  id: string;
  attempt: number;
  operationId: string;
  targetId: string;
  evidence: string;
} & (
  { outcome: 'succeeded'; fencedProof?: never } | { outcome: 'not_executed'; fencedProof: string }
);

export interface WorkerBinding {
  database: string;
  schema: string;
  role: string;
}

export async function verifyWorkerLogin(db: Queryable, { database, schema, role }: WorkerBinding) {
  const { rows } = await db.query<{ ok: boolean }>(
    `
    SELECT current_user = w.rolname AND session_user = w.rolname
      AND pg_catalog.current_database() = d.datname AND pg_catalog.current_setting('role') = 'none'
      AND pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
      AND w.oid NOT IN (d.datdba,s.nspowner)
      AND pg_catalog.has_database_privilege(w.oid,d.oid,'CONNECT')
      AND NOT pg_catalog.has_database_privilege(w.oid,d.oid,'CREATE,TEMP')
      AND pg_catalog.has_schema_privilege(w.oid,s.oid,'USAGE')
      AND NOT pg_catalog.has_schema_privilege(w.oid,s.oid,'CREATE')
      AND NOT (${INVALID_WORKER_PRIVILEGES})
      AND pg_catalog.has_function_privilege(w.oid,
        pg_catalog.format('%I.pa_job_claim(text[],integer,integer)',s.nspname), 'EXECUTE')
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
          pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE p.pronamespace=s.oid AND p.prosecdef AND a.grantee=0 AND a.privilege_type='EXECUTE')
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_class c WHERE c.relnamespace = s.oid
          AND c.relkind IN ('r','p','v','m','f')
          AND (pg_catalog.has_table_privilege(w.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
            OR pg_catalog.has_any_column_privilege(w.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
      AS ok
      FROM pg_catalog.pg_roles w, pg_catalog.pg_database d, pg_catalog.pg_namespace s
      WHERE w.rolname=$1 AND d.datname=$2 AND s.nspname=$3`,
    [role, database, schema],
  );
  return rows[0]?.ok === true;
}

export interface PushClaimScope extends PushChannel {
  readonly householdId: string;
}

export function parsePushClaimScope(value: unknown): PushClaimScope {
  if (
    !value ||
    typeof value !== 'object' ||
    !('householdId' in value) ||
    typeof value.householdId !== 'string' ||
    !OPAQUE_ID_PATTERN.test(value.householdId) ||
    !('environment' in value) ||
    !('topic' in value)
  )
    throw new Error('PUSH_CLAIM_SCOPE_INVALID');
  return { householdId: value.householdId, ...parsePushChannel(value.environment, value.topic) };
}

export class PgBackgroundJobQueue {
  private readonly prefix: string;
  private readonly pushSelector?: string;
  constructor(
    private readonly db: Queryable,
    schema?: string,
    pushClaimScope?: PushClaimScope,
  ) {
    this.prefix = schemaPrefix(schema) + 'pa_job_';
    if (pushClaimScope !== undefined) {
      const { householdId, environment, topic } = parsePushClaimScope(pushClaimScope);
      this.pushSelector = ['report_review_push', householdId, environment, topic].join(':');
    }
  }
  // Only the private writer binding can qualify a push kind. Other job kinds retain their names.
  private selectors(kinds: readonly string[]) {
    if (kinds.some((kind) => kind.startsWith('report_review_push:')))
      throw new Error('WORKER_JOB_KIND_INVALID');
    return kinds.map((kind) =>
      kind === 'report_review_push' && this.pushSelector ? this.pushSelector : kind,
    );
  }
  recover(kinds: readonly string[]) {
    return value<number>(this.db, this.prefix + 'recover($1::text[])', [this.selectors(kinds)]);
  }
  async claim(
    kinds: readonly string[],
    leaseMs: number,
    timeoutMs: number,
  ): Promise<LeasedJob | null> {
    const row = await value<(JobRow & { lease_token: string }) | null>(
      this.db,
      this.prefix + 'claim($1::text[],$2::integer,$3::integer)',
      [this.selectors(kinds), leaseMs, timeoutMs],
    );
    return row ? { ...jobFromRow(row), leaseToken: row.lease_token } : null;
  }
  renew(job: LeasedJob, leaseMs: number) {
    return value<boolean>(
      this.db,
      this.prefix + 'renew($1::uuid,$2::integer,$3::uuid,$4::integer)',
      [job.id, job.attempt, job.leaseToken, leaseMs],
    );
  }
  intent(job: LeasedJob) {
    return value<string | null>(this.db, this.prefix + 'intent($1::uuid,$2::integer,$3::uuid)', [
      job.id,
      job.attempt,
      job.leaseToken,
    ]);
  }
  finish(job: LeasedJob, resultRef: string) {
    return value<boolean>(this.db, this.prefix + 'finish($1::uuid,$2::integer,$3::uuid,$4::uuid)', [
      job.id,
      job.attempt,
      job.leaseToken,
      resultRef,
    ]);
  }
  fail(job: LeasedJob, retryable: boolean) {
    return value<boolean>(
      this.db,
      this.prefix + 'fail($1::uuid,$2::integer,$3::uuid,$4::boolean)',
      [job.id, job.attempt, job.leaseToken, retryable],
    );
  }
  // Invoke only with an authoritative receipt or proof that the old caller cannot still dispatch.
  reconcile({
    id,
    attempt,
    operationId,
    targetId,
    outcome,
    evidence,
    fencedProof,
  }: ReconcileBackgroundJob) {
    return value<boolean>(
      this.db,
      this.prefix + 'reconcile($1::uuid,$2::integer,$3::uuid,$4::uuid,$5::text,$6::uuid,$7::uuid)',
      [id, attempt, operationId, targetId, outcome, evidence, fencedProof ?? null],
    );
  }
}
