import type { QueryResult, QueryResultRow } from 'pg';

const EXPECTED_INPUT_KEYS = ['expectedRole', 'schemaName'] as const;
const EXPECTED_ROW_KEYS = [
  'can_create_in_schema',
  'current_role',
  'database_owner_or_member',
  'has_additional_role_membership',
  'has_database_create',
  'has_database_temp',
  'has_parameter_acl',
  'has_predefined_role_membership',
  'has_role_admin_option',
  'is_bypassrls',
  'is_createdb',
  'is_createrole',
  'is_replication',
  'is_superuser',
  'schema_name',
  'schema_object_owner_or_member',
  'schema_owner_or_member',
] as const;
const CANONICAL_DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;

export const DATABASE_RUNTIME_ROLES = Object.freeze([
  'tenant_runtime',
  'ingress_runtime',
  'worker_runtime',
  'security_recorder',
  'operator',
] as const);

export type DatabaseRuntimeRole = (typeof DATABASE_RUNTIME_ROLES)[number];

const DATABASE_RUNTIME_ROLE_SET: ReadonlySet<string> = new Set(DATABASE_RUNTIME_ROLES);

export type DatabaseRuntimeRolePreflightInput = Readonly<{
  expectedRole: DatabaseRuntimeRole;
  schemaName: string;
}>;

export interface RuntimeRolePreflightQueryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
}

interface RuntimeRolePreflightRow extends QueryResultRow {
  current_role: string;
  schema_name: string;
  database_owner_or_member: boolean;
  has_additional_role_membership: boolean;
  has_database_create: boolean;
  has_database_temp: boolean;
  has_parameter_acl: boolean;
  has_predefined_role_membership: boolean;
  has_role_admin_option: boolean;
  is_superuser: boolean;
  is_bypassrls: boolean;
  is_createrole: boolean;
  is_createdb: boolean;
  is_replication: boolean;
  schema_owner_or_member: boolean;
  schema_object_owner_or_member: boolean;
  can_create_in_schema: boolean;
}

/**
 * Safe readiness failure. Catalog details and configured identifiers are never
 * attached because startup/readiness errors can cross an operator boundary.
 */
export class DatabaseRuntimeRolePreflightError extends Error {
  readonly code = 'DATABASE_RUNTIME_ROLE_PREFLIGHT_FAILED';

  constructor() {
    super('Database runtime role preflight failed');
    this.name = 'DatabaseRuntimeRolePreflightError';
  }
}

/**
 * Proves only the least-privilege prerequisites that must be true before the
 * future role grants and RLS migration are enabled. It neither creates roles
 * nor inspects/approves the future table grants and policies.
 */
export async function assertDatabaseRuntimeRoleBaseline(
  database: RuntimeRolePreflightQueryable,
  input: DatabaseRuntimeRolePreflightInput,
): Promise<void> {
  try {
    const normalized = normalizeInput(input);
    const result = await database.query<RuntimeRolePreflightRow>(runtimeRolePreflightSql(), [
      normalized.expectedRole,
      normalized.schemaName,
    ]);
    validateResult(result.rows, normalized);
  } catch {
    throw new DatabaseRuntimeRolePreflightError();
  }
}

function runtimeRolePreflightSql(): string {
  return `WITH active_role AS (
            SELECT role.oid, role.rolname, role.rolsuper, role.rolbypassrls,
                   role.rolcreaterole, role.rolcreatedb, role.rolreplication
            FROM pg_catalog.pg_roles AS role
            WHERE role.oid = current_user::pg_catalog.regrole
              AND role.rolname = $1
              AND current_user = session_user
          ),
          target_schema AS (
            SELECT namespace.oid, namespace.nspname, namespace.nspowner
            FROM pg_catalog.pg_namespace AS namespace
            WHERE namespace.nspname = $2
          ),
          target_database AS (
            SELECT database.oid, database.datdba
            FROM pg_catalog.pg_database AS database
            WHERE database.datname = pg_catalog.current_database()
          )
          SELECT active_role.rolname AS current_role,
                 target_schema.nspname AS schema_name,
                 active_role.rolsuper AS is_superuser,
                 active_role.rolbypassrls AS is_bypassrls,
                 active_role.rolcreaterole AS is_createrole,
                 active_role.rolcreatedb AS is_createdb,
                 active_role.rolreplication AS is_replication,
                 pg_catalog.pg_has_role(
                   active_role.oid,
                   target_database.datdba,
                   'MEMBER'
                 ) AS database_owner_or_member,
                 pg_catalog.has_database_privilege(
                   active_role.oid,
                   target_database.oid,
                   'CREATE'
                 ) AS has_database_create,
                 pg_catalog.has_database_privilege(
                   active_role.oid,
                   target_database.oid,
                   'TEMP'
                 ) AS has_database_temp,
                 EXISTS (
                   SELECT 1
                   FROM pg_catalog.pg_roles AS candidate
                   WHERE candidate.oid <> active_role.oid
                     AND (
                       pg_catalog.pg_has_role(active_role.oid, candidate.oid, 'MEMBER')
                       OR pg_catalog.pg_has_role(active_role.oid, candidate.oid, 'SET')
                     )
                 ) AS has_additional_role_membership,
                 EXISTS (
                   SELECT 1
                   FROM pg_catalog.pg_roles AS candidate
                   WHERE candidate.rolname LIKE 'pg\\_%' ESCAPE '\\'
                     AND (
                       pg_catalog.pg_has_role(active_role.oid, candidate.oid, 'MEMBER')
                       OR pg_catalog.pg_has_role(active_role.oid, candidate.oid, 'SET')
                     )
                 ) AS has_predefined_role_membership,
                 EXISTS (
                   SELECT 1
                   FROM pg_catalog.pg_auth_members AS membership
                   WHERE membership.member = active_role.oid
                     AND membership.admin_option
                 ) AS has_role_admin_option,
                 EXISTS (
                   SELECT 1
                   FROM pg_catalog.pg_parameter_acl AS parameter_acl
                   WHERE pg_catalog.has_parameter_privilege(
                           active_role.oid,
                           parameter_acl.parname,
                           'SET'
                         )
                      OR pg_catalog.has_parameter_privilege(
                           active_role.oid,
                           parameter_acl.parname,
                           'ALTER SYSTEM'
                         )
                 ) AS has_parameter_acl,
                 pg_catalog.pg_has_role(
                   active_role.oid,
                   target_schema.nspowner,
                   'MEMBER'
                 ) AS schema_owner_or_member,
                 (
                   EXISTS (
                     SELECT 1
                     FROM pg_catalog.pg_class AS schema_relation
                     WHERE schema_relation.relnamespace = target_schema.oid
                       AND pg_catalog.pg_has_role(
                         active_role.oid,
                         schema_relation.relowner,
                         'MEMBER'
                       )
                   )
                   OR EXISTS (
                     SELECT 1
                     FROM pg_catalog.pg_proc AS schema_routine
                     WHERE schema_routine.pronamespace = target_schema.oid
                       AND pg_catalog.pg_has_role(
                         active_role.oid,
                         schema_routine.proowner,
                         'MEMBER'
                       )
                   )
                 ) AS schema_object_owner_or_member,
                 pg_catalog.has_schema_privilege(
                   active_role.oid,
                   target_schema.oid,
                   'CREATE'
                 ) AS can_create_in_schema
          FROM active_role
          CROSS JOIN target_database
          CROSS JOIN target_schema
          `;
}

function normalizeInput(
  input: DatabaseRuntimeRolePreflightInput,
): DatabaseRuntimeRolePreflightInput {
  if (!isExactRecord(input, EXPECTED_INPUT_KEYS)) fail();
  const { expectedRole, schemaName } = input;
  if (
    typeof expectedRole !== 'string' ||
    !DATABASE_RUNTIME_ROLE_SET.has(expectedRole) ||
    typeof schemaName !== 'string' ||
    !CANONICAL_DATABASE_IDENTIFIER.test(schemaName) ||
    schemaName.startsWith('pg_') ||
    schemaName === 'information_schema'
  ) {
    fail();
  }
  return Object.freeze({ expectedRole, schemaName });
}

function validateResult(rows: unknown, input: DatabaseRuntimeRolePreflightInput): void {
  if (!isUnknownArray(rows) || rows.length !== 1) fail();
  for (const row of rows) {
    if (!isExactRecord(row, EXPECTED_ROW_KEYS)) fail();
    const currentRole = row['current_role'];
    const schemaName = row['schema_name'];
    const databaseOwnerOrMember = row['database_owner_or_member'];
    const hasAdditionalRoleMembership = row['has_additional_role_membership'];
    const hasDatabaseCreate = row['has_database_create'];
    const hasDatabaseTemp = row['has_database_temp'];
    const hasParameterAcl = row['has_parameter_acl'];
    const hasPredefinedRoleMembership = row['has_predefined_role_membership'];
    const hasRoleAdminOption = row['has_role_admin_option'];
    const isSuperuser = row['is_superuser'];
    const isBypassrls = row['is_bypassrls'];
    const isCreaterole = row['is_createrole'];
    const isCreatedb = row['is_createdb'];
    const isReplication = row['is_replication'];
    const schemaOwnerOrMember = row['schema_owner_or_member'];
    const schemaObjectOwnerOrMember = row['schema_object_owner_or_member'];
    const canCreateInSchema = row['can_create_in_schema'];
    if (
      currentRole !== input.expectedRole ||
      schemaName !== input.schemaName ||
      !isBoolean(databaseOwnerOrMember) ||
      !isBoolean(hasAdditionalRoleMembership) ||
      !isBoolean(hasDatabaseCreate) ||
      !isBoolean(hasDatabaseTemp) ||
      !isBoolean(hasParameterAcl) ||
      !isBoolean(hasPredefinedRoleMembership) ||
      !isBoolean(hasRoleAdminOption) ||
      !isBoolean(isSuperuser) ||
      !isBoolean(isBypassrls) ||
      !isBoolean(isCreaterole) ||
      !isBoolean(isCreatedb) ||
      !isBoolean(isReplication) ||
      !isBoolean(schemaOwnerOrMember) ||
      !isBoolean(schemaObjectOwnerOrMember) ||
      !isBoolean(canCreateInSchema)
    ) {
      fail();
    }
    if (
      isSuperuser ||
      isBypassrls ||
      isCreaterole ||
      isCreatedb ||
      isReplication ||
      databaseOwnerOrMember ||
      hasAdditionalRoleMembership ||
      hasDatabaseCreate ||
      hasDatabaseTemp ||
      hasParameterAcl ||
      hasPredefinedRoleMembership ||
      hasRoleAdminOption ||
      schemaOwnerOrMember ||
      schemaObjectOwnerOrMember ||
      canCreateInSchema
    ) {
      fail();
    }
  }
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isExactRecord(
  value: unknown,
  expectedKeys: readonly (string | symbol)[],
): value is Record<PropertyKey, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value).toSorted(comparePropertyKeys);
  if (keys.length !== expectedKeys.length) return false;
  return keys.every((key, index) => key === expectedKeys[index]);
}

function comparePropertyKeys(left: string | symbol, right: string | symbol): number {
  return String(left).localeCompare(String(right), 'en');
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function fail(): never {
  throw new DatabaseRuntimeRolePreflightError();
}
