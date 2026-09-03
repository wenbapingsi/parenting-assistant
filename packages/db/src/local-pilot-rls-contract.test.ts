import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../pilot-migrations/0001_local_pilot_rls_contract.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../pilot-migrations/0001_local_pilot_rls_contract.down.sql', import.meta.url),
  'utf8',
);

const PILOT_TABLES = Object.freeze([
  'local_pilot_households',
  'local_pilot_members',
  'local_pilot_login_proofs',
  'local_pilot_turns',
]);

const POLICY_MATRIX = Object.freeze({
  local_pilot_households: Object.freeze(['SELECT', 'UPDATE']),
  local_pilot_members: Object.freeze(['SELECT', 'UPDATE']),
  local_pilot_turns: Object.freeze(['INSERT', 'SELECT']),
});

describe('standalone local-pilot RLS migration contract', () => {
  it('is transaction bounded and cannot create or alter a database identity', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);

    for (const sql of [up, down]) {
      const executable = withoutLineComments(sql);
      expect(executable).not.toMatch(/\b(?:CREATE|ALTER|DROP)\s+ROLE\b/iu);
      expect(executable).not.toMatch(/\bPASSWORD\b/iu);
      expect(executable).not.toMatch(/\bDROP\s+SCHEMA\b/iu);
    }
  });

  it('fails closed on explicit empty-schema and externally bootstrapped role coordinates', () => {
    expect(up).toContain("current_setting('app.local_pilot_schema', true)");
    expect(up).toContain("current_setting('app.local_pilot_runtime_role', true)");
    expect(up).toContain("current_setting('app.local_pilot_issuer_role', true)");
    expect(up).toContain('current_schemas(false)::text[]');
    expect(up).toContain("relation.relname = 'schema_migrations'");
    expect(up).toContain('local pilot migration requires a dedicated empty schema');
    expect(up).toContain('NOT runtime_role.rolcanlogin');

    for (const forbiddenAttribute of [
      'runtime_role.rolsuper',
      'runtime_role.rolbypassrls',
      'runtime_role.rolcreatedb',
      'runtime_role.rolcreaterole',
      'runtime_role.rolinherit',
      'runtime_role.rolreplication',
    ]) {
      expect(up).toContain(forbiddenAttribute);
    }

    expect(up).toContain('FROM pg_catalog.pg_auth_members AS membership');
    expect(compactSql(up)).toMatch(
      /membership\.member IN \( runtime_role\.oid, issuer_role\.oid, current_user::pg_catalog\.regrole \)/u,
    );
    expect(compactSql(up)).toMatch(
      /membership\.roleid IN \( runtime_role\.oid, issuer_role\.oid, current_user::pg_catalog\.regrole \)/u,
    );
    expect(up).toContain('database_owner <> current_user::pg_catalog.regrole');
    expect(up).toContain('NOT migration_role.rolcanlogin');
    expect(up).toContain('migration_role.rolinherit');
    expect(up).toContain('has_database_privilege(');
    expect(up).toContain("'CREATE'");
    expect(up).toContain("'TEMP'");
    expect(up).toContain('FROM pg_catalog.pg_parameter_acl AS parameter_acl');
    expect(up).toContain("has_schema_privilege(runtime_role.oid, pilot_schema_name, 'CREATE')");
    expect(up).toContain('privilege.grantee <> schema_owner');
    expect(up.match(/ERRCODE = '55000'/gu)?.length).toBeGreaterThanOrEqual(6);
  });

  it('creates only the four self-contained pilot relations', () => {
    const tables = [...up.matchAll(/CREATE TABLE\s+([a-z][a-z0-9_]*)/gu)].map((match) => match[1]);
    expect(tables).toEqual(PILOT_TABLES);

    expect(compactSql(up)).toContain(
      "status text NOT NULL DEFAULT 'active' CONSTRAINT local_pilot_households_status_check CHECK (status IN ('active', 'deleting', 'deleted'))",
    );
    expect(up).toContain('stop_use_epoch bigint NOT NULL DEFAULT 0');
    expect(compactSql(up)).toContain(
      "status text NOT NULL DEFAULT 'active' CONSTRAINT local_pilot_members_status_check CHECK (status IN ('active', 'revoked'))",
    );
    expect(up).toContain('version integer NOT NULL DEFAULT 1 CHECK (version > 0)');
    expect(up).toContain("CHECK (relationship IN ('husband', 'wife'))");
    expect(up).toContain("CHECK (visibility = 'member_private')");
    expect(up).toContain("CHECK (request_fingerprint ~ '^[a-f0-9]{64}$')");
    expect(up).toContain('UNIQUE (household_id, member_id, request_fingerprint)');
    expect(up).toContain('request_ciphertext bytea NOT NULL');
    expect(up).toContain('reply_ciphertext bytea NOT NULL');
    expect(up).toContain('CREATE TABLE local_pilot_login_proofs');
    expect(up).toContain("CHECK (jti_fingerprint ~ '^[a-f0-9]{64}$')");
    expect(up).toContain("CHECK (purpose = 'local_pilot_login')");
    expect(up).toContain("audience ~ '^https://127[.]0[.]0[.]1:[1-9][0-9]{0,4}$'");
    expect(up).toContain("substring(audience FROM '[0-9]+$')::integer BETWEEN 1 AND 65535");
    expect(up).not.toMatch(/(?:raw_jti|bearer|signature|proof_ciphertext)\s+(?:text|bytea|uuid)/iu);
    expect(
      up.match(/octet_length\((?:request|reply)_ciphertext\) BETWEEN 1 AND 16384/gu),
    ).toHaveLength(2);
    expect(up).not.toMatch(/\b(?:prompt|provider|channel|outbox|payload)_[a-z]/iu);

    for (const legacyRelation of ['messages', 'conversations', 'household_memberships']) {
      expect(up).not.toMatch(new RegExp(`\\bALTER TABLE ${legacyRelation}\\b`, 'iu'));
    }
  });

  it('enables and forces RLS only on the isolated pilot relations', () => {
    const enabled = captures(up, /ALTER TABLE\s+([a-z][a-z0-9_]*)\s+ENABLE ROW LEVEL SECURITY/gu);
    const forced = captures(up, /ALTER TABLE\s+([a-z][a-z0-9_]*)\s+FORCE ROW LEVEL SECURITY/gu);
    expect(enabled).toEqual(PILOT_TABLES);
    expect(forced).toEqual(PILOT_TABLES);

    const policies = [
      ...up.matchAll(
        /CREATE POLICY\s+([a-z][a-z0-9_]*)\s+ON %1\$I\.([a-z][a-z0-9_]*)\s+FOR (SELECT|INSERT|UPDATE)\s+TO %2\$I([\s\S]*?)\$policy\$/gu,
      ),
    ].map((match) => ({
      name: match[1],
      table: match[2],
      command: match[3],
      body: match[4] ?? '',
    }));
    expect(policies).toHaveLength(15);

    const migratorPolicies = policies.filter((policy) =>
      (policy.name ?? '').endsWith('_migrator_provision_insert'),
    );
    expect(migratorPolicies).toMatchObject([
      { table: 'local_pilot_households', command: 'INSERT' },
      { table: 'local_pilot_members', command: 'INSERT' },
    ]);
    for (const policy of migratorPolicies) {
      expect(policy.body).toContain('current_user = session_user');
      expect(policy.body).not.toContain('pa_local_pilot_current_');
      expect(policy.body).not.toMatch(/\b(?:SELECT|UPDATE|DELETE|TRUNCATE)\b/iu);
    }

    for (const [table, expectedCommands] of Object.entries(POLICY_MATRIX)) {
      expect(
        policies
          .filter(
            (policy) =>
              policy.table === table &&
              !(policy.name ?? '').endsWith('_migrator_provision_insert') &&
              !(policy.name ?? '').includes('_proof_authority_'),
          )
          .map((policy) => policy.command)
          .toSorted(),
      ).toEqual([...expectedCommands].toSorted());
    }

    for (const policy of policies.filter((candidate) =>
      (candidate.name ?? '').match(/_(?:self|active_member)_(?:select|insert|lock)$/u),
    )) {
      expect(policy.body).toContain('current_user = %3$L');
      expect(policy.body).not.toMatch(/\bTO\s+PUBLIC\b/iu);
      if (policy.command === 'UPDATE') expect(policy.body).toContain('WITH CHECK (false)');
    }

    const turnPolicies = policies.filter((policy) => policy.table === 'local_pilot_turns');
    for (const policy of turnPolicies) {
      expect(policy.body).toContain('pa_local_pilot_current_household_id()');
      expect(policy.body).toContain('pa_local_pilot_current_member_id()');
      expect(policy.body).toContain("visibility = 'member_private'");
      expect(policy.body).toContain("household.status = 'active'");
      expect(policy.body).toContain("member.status = 'active'");
    }

    expect(
      policies
        .filter((policy) => policy.table === 'local_pilot_login_proofs')
        .map(({ command, name }) => ({ command, name })),
    ).toEqual([
      { command: 'INSERT', name: 'local_pilot_login_proofs_issue' },
      { command: 'SELECT', name: 'local_pilot_login_proofs_consume_select' },
      { command: 'UPDATE', name: 'local_pilot_login_proofs_consume_update' },
    ]);
    const proofFunctions = compactSql(up.slice(up.indexOf('DO $proof_functions$')));
    expect(proofFunctions).toContain('SECURITY DEFINER SET search_path = pg_catalog');
    expect(proofFunctions).toContain('current_user <> pg_catalog.pg_get_userbyid');
    expect(proofFunctions).toContain('session_user <> %2$L');
    expect(proofFunctions).toContain("p_issued_at < issuance_time_value - interval '30 seconds'");
    expect(proofFunctions).toContain("p_not_before > issuance_time_value + interval '30 seconds'");
    expect(proofFunctions).toContain('p_expires_at <= issuance_time_value');
    expect(proofFunctions).toContain('FOR UPDATE; IF NOT FOUND THEN RETURN false;');
    expect(proofFunctions).toContain('FOR UPDATE; IF NOT FOUND THEN RETURN;');
  });

  it('grants only reads, inserts, and non-mutating row-lock capability', () => {
    const executable = withoutLineComments(up);
    expect(executable).toContain("'GRANT USAGE ON SCHEMA %I TO %I, %I'");
    expect(executable).toContain(
      "'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_current_household_id(), %1$I.pa_local_pilot_current_member_id() TO %2$I'",
    );
    expect(executable).toContain(
      "'GRANT SELECT ON TABLE %1$I.local_pilot_households, %1$I.local_pilot_members TO %2$I'",
    );
    expect(executable).toContain(
      "'GRANT UPDATE(id) ON TABLE %1$I.local_pilot_households, %1$I.local_pilot_members TO %2$I'",
    );
    expect(executable).toContain("'GRANT SELECT ON TABLE %I.local_pilot_turns TO %I'");
    expect(executable).toContain(
      "'GRANT INSERT(id, household_id, member_id, request_fingerprint, request_ciphertext, reply_ciphertext) ON TABLE %I.local_pilot_turns TO %I'",
    );
    expect(executable).toContain('pa_local_pilot_consume_login_proof');
    expect(executable).toContain('pa_local_pilot_issue_login_proof');
    expect(executable).toContain(
      "'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_consume_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) TO %2$I'",
    );
    expect(executable).toContain(
      "'GRANT EXECUTE ON FUNCTION %1$I.pa_local_pilot_issue_login_proof(text, uuid, uuid, integer, text, text, timestamptz, timestamptz, timestamptz) TO %2$I'",
    );
    expect(executable).not.toMatch(
      /GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE)[^;]*local_pilot_login_proofs/iu,
    );
    expect(executable).not.toMatch(/\bGRANT\s+(?:DELETE|TRUNCATE|REFERENCES|TRIGGER)\b/iu);
    expect(executable).not.toMatch(/\bGRANT\s+UPDATE\s+ON\b/iu);
  });

  it('refuses to tear down data and removes only an empty pilot contract', () => {
    const emptyCheck = down.indexOf('local pilot data must be explicitly purged');
    const firstDrop = down.indexOf('DROP POLICY');
    expect(emptyCheck).toBeGreaterThan(0);
    expect(emptyCheck).toBeLessThan(firstDrop);
    expect(
      down.match(/ALTER TABLE\s+local_pilot_[a-z_]+\s+NO FORCE ROW LEVEL SECURITY/gu),
    ).toHaveLength(4);
    expect(down.indexOf('NO FORCE ROW LEVEL SECURITY')).toBeLessThan(emptyCheck);
    expect(down).toContain('relation.relowner = current_user::pg_catalog.regrole');
    expect(down).toContain('proof_consume_update_check_expression');
    expect(down).toContain('expected.using_expression');
    expect(down).toContain('count(*) = 15');
    expect(down).toContain('count(*) = 8');
    expect(down).toContain('local pilot teardown role graph is unsafe');
    expect(down).toContain('database_owner <> current_user::pg_catalog.regrole');
    expect(compactSql(down)).toMatch(
      /membership\.member IN \( runtime_role_oid, issuer_role_oid, current_user::pg_catalog\.regrole, schema_owner, database_owner \)/u,
    );

    for (const table of PILOT_TABLES) {
      expect(down).toContain(`EXISTS (SELECT 1 FROM ${table} LIMIT 1)`);
      expect(down).toContain(`DROP TABLE ${table};`);
    }
    expect(down).not.toMatch(/\bCASCADE\b/iu);
    expect(down).not.toMatch(/\bDISABLE ROW LEVEL SECURITY\b/iu);
  });
});

function captures(sql: string, pattern: RegExp): string[] {
  return [...sql.matchAll(pattern)].map((match) => match[1] ?? '');
}

function compactSql(sql: string): string {
  return sql.replaceAll(/\s+/gu, ' ').trim();
}

function withoutLineComments(sql: string): string {
  return sql.replaceAll(/^\s*--.*$/gmu, '');
}
