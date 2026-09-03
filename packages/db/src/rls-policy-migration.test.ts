import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../migrations/0010_runtime_roles_and_rls_expand.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../migrations/0010_runtime_roles_and_rls_expand.down.sql', import.meta.url),
  'utf8',
);

const HOUSEHOLD_POLICY_DUTIES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  households: ['ingress_runtime', 'tenant_runtime', 'worker_runtime'],
  household_memberships: ['ingress_runtime', 'tenant_runtime', 'worker_runtime'],
  channel_identities: ['ingress_runtime', 'tenant_runtime', 'worker_runtime'],
  children: ['tenant_runtime', 'worker_runtime'],
  conversations: ['ingress_runtime', 'tenant_runtime', 'worker_runtime'],
  messages: ['ingress_runtime', 'tenant_runtime', 'worker_runtime'],
  inbound_events: ['ingress_runtime', 'tenant_runtime', 'worker_runtime'],
  outbox_events: ['ingress_runtime', 'operator', 'tenant_runtime', 'worker_runtime'],
  outbound_messages: ['operator', 'tenant_runtime', 'worker_runtime'],
  delivery_attempts: ['operator', 'tenant_runtime', 'worker_runtime'],
  review_items: ['tenant_runtime', 'worker_runtime'],
  safety_events: ['operator', 'tenant_runtime', 'worker_runtime'],
  audit_events: ['operator', 'tenant_runtime', 'worker_runtime'],
  outbox_consumptions: ['operator', 'worker_runtime'],
  household_initializations: ['tenant_runtime'],
  household_invitations: ['tenant_runtime'],
  invitation_redemptions: ['tenant_runtime'],
  login_handoffs: ['tenant_runtime'],
  management_sessions: ['tenant_runtime'],
  outbox_consumer_failures: ['operator', 'worker_runtime'],
  outbox_operator_repairs: ['operator', 'worker_runtime'],
});

const TENANT_TABLES = Object.freeze([
  'households',
  'users',
  ...Object.keys(HOUSEHOLD_POLICY_DUTIES).filter((table) => table !== 'households'),
]);

const SERVICE_TABLES = Object.freeze([
  'channel_callback_receipts',
  'onboarding_outbound_messages',
  'channel_webhook_security_events',
]);

const ALL_POLICY_TABLES = Object.freeze([...TENANT_TABLES, ...SERVICE_TABLES]);
const DUTY_PATTERN =
  /'(tenant_runtime|ingress_runtime|worker_runtime|security_recorder|operator)'/gu;

type Policy = Readonly<{
  name: string;
  table: string;
  command: 'ALL' | 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';
  body: string;
}>;

const upPolicies = parsePolicies(up);

describe('runtime roles and RLS expand migration', () => {
  it('is an expand-only transaction and validates both historical message boundaries', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(up.match(/VALIDATE CONSTRAINT message_conversation_member_fk/gu)).toHaveLength(1);
    expect(up.match(/VALIDATE CONSTRAINT message_channel_identity_member_fk/gu)).toHaveLength(1);

    const executable = withoutLineComments(up);
    expect(executable).not.toMatch(/\b(?:ENABLE|FORCE)\s+ROW LEVEL SECURITY\b/iu);
    expect(executable).not.toMatch(/\b(?:CREATE|ALTER|DROP)\s+ROLE\b/iu);
    expect(executable).not.toMatch(/\bGRANT\b/iu);
  });

  it('uses one canonical, default-deny transaction-local household helper', () => {
    const helper = up.match(
      /CREATE FUNCTION pa_current_household_id\(\)([\s\S]*?)\$function\$;/u,
    )?.[0];
    expect(helper).toBeDefined();
    expect(helper).toContain("pg_catalog.current_setting('app.household_id', true)");
    expect(helper).toContain(
      "'^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'",
    );
    expect(helper).toContain('THEN configured.scope::uuid');
    expect(helper).toContain('ELSE NULL');
    expect(helper).toContain('STABLE');
    expect(helper).toContain('PARALLEL SAFE');
    expect(helper).toContain('SET search_path = pg_catalog');
    expect(helper).not.toContain('SECURITY DEFINER');
    expect(up).toContain('REVOKE ALL ON FUNCTION pa_current_household_id() FROM PUBLIC');
  });

  it('locks the complete 22-tenant and three-service table inventory', () => {
    expect(TENANT_TABLES).toHaveLength(22);
    expect(SERVICE_TABLES).toHaveLength(3);
    expect(unique(upPolicies.map((policy) => policy.table)).toSorted()).toEqual(
      [...ALL_POLICY_TABLES].toSorted(),
    );
  });

  it('gives every household table a duty-bound USING and WITH CHECK guard', () => {
    for (const [table, expectedDuties] of Object.entries(HOUSEHOLD_POLICY_DUTIES)) {
      const policy = onePolicy(table, 'ALL');
      const compact = compactSql(policy.body);
      const scopeColumn = table === 'households' ? 'id' : 'household_id';
      expect(compact).toContain('USING (');
      expect(compact).toContain('WITH CHECK (');
      expect(
        compact.match(new RegExp(`${scopeColumn} = pa_current_household_id\\(\\)`, 'gu')),
      ).toHaveLength(2);
      expect(policyDuties(policy)).toEqual([...expectedDuties].toSorted());
      expect(compact).not.toMatch(/USING\s*\(\s*(?:true|'t')\s*\)/iu);
      expect(compact).not.toContain("'security_recorder'");
    }
  });

  it('scopes the global users table through membership while allowing scoped first insert', () => {
    const policy = onePolicy('users', 'ALL');
    const compact = compactSql(policy.body);
    expect(policyDuties(policy)).toEqual(['tenant_runtime']);
    expect(compact).toContain('USING (');
    expect(compact).toContain('EXISTS ( SELECT 1 FROM household_memberships AS membership');
    expect(compact).toContain(
      'membership.household_id = pa_current_household_id() AND membership.user_id = users.id',
    );
    expect(compact).toContain('WITH CHECK (');
    expect(compact).toContain('pa_current_household_id() IS NOT NULL');
    expect(compact).not.toMatch(/USING\s*\(\s*(?:true|'t')\s*\)/iu);
  });

  it('keeps the three global tables behind exact command-and-duty exceptions', () => {
    expect(servicePolicyMatrix()).toEqual({
      channel_callback_receipts: {
        INSERT: ['ingress_runtime'],
        SELECT: ['ingress_runtime'],
      },
      channel_webhook_security_events: {
        INSERT: ['security_recorder'],
        SELECT: ['operator', 'security_recorder'],
        UPDATE: ['security_recorder'],
      },
      onboarding_outbound_messages: {
        INSERT: ['ingress_runtime'],
        SELECT: ['worker_runtime'],
        UPDATE: ['worker_runtime'],
      },
    });

    for (const table of SERVICE_TABLES) {
      const policies = upPolicies.filter((policy) => policy.table === table);
      expect(policies).toHaveLength(table === 'channel_callback_receipts' ? 2 : 3);
      for (const policy of policies) {
        expect(policy.body).not.toContain('pa_current_household_id()');
        if (policy.command === 'SELECT' || policy.command === 'UPDATE') {
          expect(policy.body).toContain('USING (');
        }
        if (policy.command === 'INSERT' || policy.command === 'UPDATE') {
          expect(policy.body).toContain('WITH CHECK (');
        }
      }
      expect(policies.some((policy) => policy.command === 'DELETE')).toBe(false);
    }
  });

  it('fails closed before policy teardown when any covered relation has row security active', () => {
    const lock = down.match(/LOCK TABLE([\s\S]*?)IN ACCESS EXCLUSIVE MODE;/u)?.[1];
    expect(lock).toBeDefined();
    const lockedTables = lock
      ?.split(',')
      .map((table) => table.trim())
      .filter((table) => table.length > 0);
    expect(lockedTables?.toSorted()).toEqual([...ALL_POLICY_TABLES].toSorted());

    expect(down).toContain('relation.relrowsecurity OR relation.relforcerowsecurity');
    expect(down).toContain("ERRCODE = '55000'");
    expect(down.indexOf('relrowsecurity')).toBeLessThan(down.indexOf('DROP POLICY'));
    for (const table of ALL_POLICY_TABLES) {
      expect(down).toContain(`'${table}'`);
    }

    const createdPolicies = upPolicies.map((policy) => policy.name).toSorted();
    const droppedPolicies = [...down.matchAll(/DROP POLICY IF EXISTS\s+([a-z][a-z0-9_]*)/gu)]
      .map((match) => match[1] ?? '')
      .toSorted();
    expect(droppedPolicies).toEqual(createdPolicies);
    expect(down).toContain('DROP FUNCTION IF EXISTS pa_current_household_id()');

    const executable = withoutLineComments(down);
    expect(executable).not.toMatch(/\bDISABLE\s+ROW LEVEL SECURITY\b/iu);
    expect(executable).not.toMatch(/\b(?:CREATE|ALTER|DROP)\s+ROLE\b/iu);
    expect(executable).not.toMatch(/\bGRANT\b/iu);
    expect(executable).not.toMatch(/\b(?:DELETE|TRUNCATE|DROP TABLE)\b/iu);
  });
});

function parsePolicies(sql: string): readonly Policy[] {
  return [
    ...sql.matchAll(
      /CREATE POLICY\s+([a-z][a-z0-9_]*)\s+ON\s+([a-z][a-z0-9_]*)\s+FOR\s+(ALL|SELECT|INSERT|UPDATE|DELETE)\s+TO\s+PUBLIC\s+([\s\S]*?);/gu,
    ),
  ].map((match) => {
    const name = match[1];
    const table = match[2];
    const command = match[3];
    const body = match[4];
    if (
      name === undefined ||
      table === undefined ||
      body === undefined ||
      (command !== 'ALL' &&
        command !== 'SELECT' &&
        command !== 'INSERT' &&
        command !== 'UPDATE' &&
        command !== 'DELETE')
    ) {
      throw new Error('Malformed policy migration');
    }
    return Object.freeze({ name, table, command, body });
  });
}

function onePolicy(table: string, command: Policy['command']): Policy {
  const matches = upPolicies.filter(
    (policy) => policy.table === table && policy.command === command,
  );
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error(`Expected one ${command} policy for ${table}`);
  }
  return matches[0];
}

function policyDuties(policy: Policy): string[] {
  return unique([...policy.body.matchAll(DUTY_PATTERN)].map((match) => match[1] ?? '')).toSorted();
}

function servicePolicyMatrix(): Record<string, Record<string, string[]>> {
  const matrix: Record<string, Record<string, string[]>> = {};
  for (const table of SERVICE_TABLES) {
    const commands: Record<string, string[]> = {};
    for (const policy of upPolicies.filter((candidate) => candidate.table === table)) {
      commands[policy.command] = policyDuties(policy);
    }
    matrix[table] = commands;
  }
  return matrix;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function compactSql(sql: string): string {
  return sql.replaceAll(/\s+/gu, ' ').trim();
}

function withoutLineComments(sql: string): string {
  return sql.replaceAll(/^\s*--.*$/gmu, '');
}
