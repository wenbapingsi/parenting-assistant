import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  assertDatabaseRuntimeRoleBaseline,
  DATABASE_RUNTIME_ROLES,
  DatabaseRuntimeRolePreflightError,
  type DatabaseRuntimeRolePreflightInput,
  type RuntimeRolePreflightQueryable,
} from './runtime-role-preflight.js';

const INPUT: DatabaseRuntimeRolePreflightInput = Object.freeze({
  expectedRole: 'tenant_runtime',
  schemaName: 'parenting_app',
});

const MALFORMED_CATALOG_RESULTS: readonly (readonly [readonly Record<string, unknown>[]])[] = [
  [[]],
  [[safeRow({ current_role: 'worker_runtime' })]],
  [[safeRow({ schema_name: 'other_schema' })]],
  [[safeRow(), safeRow()]],
  [[safeRow({ unexpected_catalog_value: false })]],
  [[safeRow({ is_superuser: 'false' })]],
];

describe('database runtime role baseline preflight', () => {
  it('accepts only the fixed separation-of-duty vocabulary', () => {
    expect(DATABASE_RUNTIME_ROLES).toEqual([
      'tenant_runtime',
      'ingress_runtime',
      'worker_runtime',
      'security_recorder',
      'operator',
    ]);
    expect(Object.isFrozen(DATABASE_RUNTIME_ROLES)).toBe(true);
  });

  it('queries the current role and its transitive SET ROLE closure with parameterized inputs', async () => {
    const database = new FakeDatabase([safeRow()]);

    await expect(assertDatabaseRuntimeRoleBaseline(database, INPUT)).resolves.toBeUndefined();

    expect(database.calls).toHaveLength(1);
    const call = database.calls[0];
    expect(call?.values).toEqual(['tenant_runtime', 'parenting_app']);
    expect(call?.text).toContain('role.rolname = $1');
    expect(call?.text).toContain('current_user = session_user');
    expect(call?.text).toContain('namespace.nspname = $2');
    expect(call?.text).toContain("pg_catalog.pg_has_role(active_role.oid, candidate.oid, 'SET')");
    expect(call?.text).toContain(
      "pg_catalog.pg_has_role(active_role.oid, candidate.oid, 'MEMBER')",
    );
    expect(call?.text).toContain("target_database.datdba,\n                   'MEMBER'");
    expect(call?.text).toContain("target_database.oid,\n                   'CREATE'");
    expect(call?.text).toContain("target_database.oid,\n                   'TEMP'");
    expect(call?.text).toContain('pg_catalog.pg_parameter_acl');
    expect(call?.text).toContain('membership.admin_option');
    expect(call?.text).toContain("target_schema.nspowner,\n                   'MEMBER'");
    expect(call?.text).toContain("schema_relation.relowner,\n                         'MEMBER'");
    expect(call?.text).toContain("schema_routine.proowner,\n                         'MEMBER'");
    expect(call?.text).toContain("target_schema.oid,\n                   'CREATE'");
    expect(call?.text).not.toContain(INPUT.schemaName);
    expect(call?.text).not.toContain(INPUT.expectedRole);
  });

  it('rejects every additional role in the membership or SET ROLE closure', async () => {
    const database = new FakeDatabase([safeRow({ has_additional_role_membership: true })]);
    await expect(assertDatabaseRuntimeRoleBaseline(database, INPUT)).rejects.toEqual(
      new DatabaseRuntimeRolePreflightError(),
    );
  });

  it('rejects membership in PostgreSQL predefined system roles', async () => {
    const database = new FakeDatabase([safeRow({ has_predefined_role_membership: true })]);

    await expect(assertDatabaseRuntimeRoleBaseline(database, INPUT)).rejects.toEqual(
      new DatabaseRuntimeRolePreflightError(),
    );
  });

  it.each([
    { ...INPUT, expectedRole: 'migrator' },
    { ...INPUT, expectedRole: 'Tenant_Runtime' },
    { ...INPUT, schemaName: 'Public' },
    { ...INPUT, schemaName: 'pg_catalog' },
    { ...INPUT, schemaName: 'information_schema' },
    { ...INPUT, schemaName: 'parenting-app' },
    { ...INPUT, schemaName: 'a'.repeat(64) },
  ])('rejects non-canonical or unapproved coordinates before SQL', async (candidate) => {
    const database = new FakeDatabase([safeRow()]);
    await expect(
      assertDatabaseRuntimeRoleBaseline(database, candidate as DatabaseRuntimeRolePreflightInput),
    ).rejects.toEqual(new DatabaseRuntimeRolePreflightError());
    expect(database.calls).toEqual([]);
  });

  it.each([
    { ...INPUT, databaseUrl: 'must-not-cross-the-port' },
    Object.create(INPUT) as DatabaseRuntimeRolePreflightInput,
    Object.assign(Object.create(null) as object, INPUT, { secret: 'not-allowed' }),
  ])('rejects extra fields and non-record DTOs before SQL', async (candidate) => {
    const database = new FakeDatabase([safeRow()]);
    await expect(
      assertDatabaseRuntimeRoleBaseline(database, candidate as DatabaseRuntimeRolePreflightInput),
    ).rejects.toEqual(new DatabaseRuntimeRolePreflightError());
    expect(database.calls).toEqual([]);
  });

  it.each([
    'is_superuser',
    'is_bypassrls',
    'is_createrole',
    'is_createdb',
    'is_replication',
    'database_owner_or_member',
    'has_additional_role_membership',
    'has_database_create',
    'has_database_temp',
    'has_parameter_acl',
    'has_predefined_role_membership',
    'has_role_admin_option',
    'schema_owner_or_member',
    'schema_object_owner_or_member',
    'can_create_in_schema',
  ] as const)('rejects unsafe reachable-role state: %s', async (property) => {
    const database = new FakeDatabase([safeRow({ [property]: true })]);
    await expect(assertDatabaseRuntimeRoleBaseline(database, INPUT)).rejects.toEqual(
      new DatabaseRuntimeRolePreflightError(),
    );
  });

  it.each(MALFORMED_CATALOG_RESULTS)(
    'fails closed on missing, mismatched, duplicated, or malformed catalog state',
    async (rows) => {
      const database = new FakeDatabase(rows);
      await expect(assertDatabaseRuntimeRoleBaseline(database, INPUT)).rejects.toEqual(
        new DatabaseRuntimeRolePreflightError(),
      );
    },
  );

  it('replaces database and accessor details with the fixed safe error', async () => {
    const secret = 'postgres://runtime:plaintext-secret@example.invalid/app';
    const database = new FakeDatabase([], new Error(secret));
    const failure = await assertDatabaseRuntimeRoleBaseline(database, INPUT).catch(
      (error: unknown) => error,
    );

    expect(failure).toEqual(new DatabaseRuntimeRolePreflightError());
    expect(String(failure)).not.toContain(secret);
    expect((failure as Error & { cause?: unknown }).cause).toBeUndefined();

    const accessorInput = Object.defineProperty({ expectedRole: 'tenant_runtime' }, 'schemaName', {
      enumerable: true,
      get: () => {
        throw new Error(secret);
      },
    }) as DatabaseRuntimeRolePreflightInput;
    await expect(
      assertDatabaseRuntimeRoleBaseline(new FakeDatabase([]), accessorInput),
    ).rejects.toEqual(new DatabaseRuntimeRolePreflightError());
  });
});

function safeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    current_role: INPUT.expectedRole,
    schema_name: INPUT.schemaName,
    database_owner_or_member: false,
    has_additional_role_membership: false,
    has_database_create: false,
    has_database_temp: false,
    has_parameter_acl: false,
    has_predefined_role_membership: false,
    has_role_admin_option: false,
    is_superuser: false,
    is_bypassrls: false,
    is_createrole: false,
    is_createdb: false,
    is_replication: false,
    schema_owner_or_member: false,
    schema_object_owner_or_member: false,
    can_create_in_schema: false,
    ...overrides,
  };
}

class FakeDatabase implements RuntimeRolePreflightQueryable {
  readonly calls: { text: string; values: readonly unknown[] | undefined }[] = [];

  constructor(
    private readonly rows: readonly Record<string, unknown>[],
    private readonly queryError?: Error,
  ) {}

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.calls.push({ text, values });
    if (this.queryError !== undefined) throw this.queryError;
    return {
      command: 'SELECT',
      rowCount: this.rows.length,
      oid: 0,
      fields: [],
      rows: this.rows as R[],
    };
  }
}
