import { describe, expect, it } from 'vitest';

import {
  renderTestOnlyRlsEnforcementCheckpoint,
  RLS_ENFORCEMENT_CHECKPOINT_CONTRACT,
  type RlsEnforcementCheckpointCoordinates,
} from './rls-enforcement-checkpoint.js';

const COORDINATES: RlsEnforcementCheckpointCoordinates = Object.freeze({
  helperName: 'pa_test_household_id',
  policyName: 'pa_test_household_scope',
  runtimeRole: 'pa_test_tenant_runtime',
  schemaName: 'pa_test_rls_checkpoint',
  tableName: 'tenant_records',
});

describe('test-only RLS enforcement checkpoint contract', () => {
  it('fixes the non-owner, non-bypass role and minimum CRUD grants', () => {
    expect(RLS_ENFORCEMENT_CHECKPOINT_CONTRACT).toEqual({
      activation: { enable: true, force: true },
      context: {
        setting: 'app.household_id',
        transactionLocal: true,
        absentOrInvalidBehavior: 'deny',
      },
      grants: {
        function: ['EXECUTE'],
        schema: ['USAGE'],
        table: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      },
      role: {
        bypassRls: false,
        createDatabase: false,
        createRole: false,
        inherit: false,
        login: false,
        ownsSchema: false,
        ownsTable: false,
        replication: false,
        superuser: false,
      },
    });
    expect(Object.isFrozen(RLS_ENFORCEMENT_CHECKPOINT_CONTRACT)).toBe(true);
    expect(Object.isFrozen(RLS_ENFORCEMENT_CHECKPOINT_CONTRACT.role)).toBe(true);
    expect(Object.isFrozen(RLS_ENFORCEMENT_CHECKPOINT_CONTRACT.grants.table)).toBe(true);
  });

  it('renders exact role attributes, grants, policy guards, and FORCE activation', () => {
    const statements = renderTestOnlyRlsEnforcementCheckpoint(COORDINATES);

    expect(statements).toEqual([
      'CREATE ROLE pa_test_tenant_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION',
      'REVOKE ALL ON SCHEMA pa_test_rls_checkpoint FROM PUBLIC',
      'REVOKE ALL ON TABLE pa_test_rls_checkpoint.tenant_records FROM PUBLIC',
      'REVOKE ALL ON FUNCTION pa_test_rls_checkpoint.pa_test_household_id() FROM PUBLIC',
      'GRANT USAGE ON SCHEMA pa_test_rls_checkpoint TO pa_test_tenant_runtime',
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE pa_test_rls_checkpoint.tenant_records TO pa_test_tenant_runtime',
      'GRANT EXECUTE ON FUNCTION pa_test_rls_checkpoint.pa_test_household_id() TO pa_test_tenant_runtime',
      'CREATE POLICY pa_test_household_scope ON pa_test_rls_checkpoint.tenant_records FOR ALL TO pa_test_tenant_runtime USING (household_id = pa_test_rls_checkpoint.pa_test_household_id()) WITH CHECK (household_id = pa_test_rls_checkpoint.pa_test_household_id())',
      'ALTER TABLE pa_test_rls_checkpoint.tenant_records ENABLE ROW LEVEL SECURITY',
      'ALTER TABLE pa_test_rls_checkpoint.tenant_records FORCE ROW LEVEL SECURITY',
    ]);
    expect(Object.isFrozen(statements)).toBe(true);

    const sql = statements.join(';\n');
    expect(sql).not.toMatch(/\b(?:SUPERUSER|BYPASSRLS|CREATEDB|CREATEROLE|REPLICATION)\b/u);
    expect(sql).not.toMatch(/GRANT ALL|GRANT (?:CREATE|TRUNCATE|REFERENCES|TRIGGER)/u);
    expect(sql).not.toContain('TO PUBLIC');
    expect(
      sql.match(/household_id = pa_test_rls_checkpoint\.pa_test_household_id\(\)/gu),
    ).toHaveLength(2);
  });

  it.each([
    { ...COORDINATES, runtimeRole: 'tenant-runtime' },
    { ...COORDINATES, schemaName: 'Public' },
    { ...COORDINATES, tableName: 'pg_shadow' },
    { ...COORDINATES, helperName: 'a'.repeat(64) },
    { ...COORDINATES, policyName: 'scope;drop_table' },
    Object.assign(Object.create(null) as object, COORDINATES, { extra: true }),
  ])('rejects non-canonical or expanded coordinates before rendering', (candidate) => {
    expect(() =>
      renderTestOnlyRlsEnforcementCheckpoint(candidate as RlsEnforcementCheckpointCoordinates),
    ).toThrow('Invalid RLS enforcement checkpoint coordinates');
  });
});
