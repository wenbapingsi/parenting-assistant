import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../migrations/0012_household_deletion_stop_use.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../migrations/0012_household_deletion_stop_use.down.sql', import.meta.url),
  'utf8',
);

describe('household deletion stop-use migration', () => {
  it('adds an immutable body-free request and a monotonic household epoch', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(requestColumns()).toEqual([
      'request_id',
      'household_id',
      'requested_by_member_id',
      'status',
      'stop_use_epoch',
      'stopped_at',
    ]);
    expect(up).toContain('CONSTRAINT household_deletion_requests_household_unique UNIQUE');
    expect(up).toContain("CHECK (status = 'stop_use_committed')");
    expect(up).toContain("status = 'active' AND stop_use_epoch = 0");
    expect(up).toContain("status IN ('deleting', 'deleted')");

    for (const forbidden of [
      'reason',
      'body',
      'message',
      'description',
      'comment',
      'metadata',
      'payload',
    ]) {
      expect(requestColumns()).not.toContain(forbidden);
    }
  });

  it('requires one fixed audit row before the deletion transaction may commit', () => {
    for (const fragment of [
      "action = 'household_deletion_requested'",
      "object_type = 'household_deletion_request'",
      "result = 'stop_use_committed'",
      "safe_metadata = '{}'::jsonb",
      'correlation_id = object_id',
      'id = object_id',
      'audit.created_at = NEW.stopped_at',
    ]) {
      expect(up).toContain(fragment);
    }
    expect(up).toContain('CREATE CONSTRAINT TRIGGER validate_household_stop_use_state');
    expect(up).toContain('CREATE CONSTRAINT TRIGGER validate_household_deletion_evidence');
    expect(up).toContain('CREATE CONSTRAINT TRIGGER validate_household_deletion_audit_evidence');
    expect(up.match(/DEFERRABLE INITIALLY DEFERRED/gu)).toHaveLength(3);
    expect(up).toContain('CREATE TRIGGER reject_household_deletion_request_mutation');
    expect(up).toContain('CREATE TRIGGER reject_household_deletion_audit_mutation');
  });

  it('refuses reversal, epoch jumps, and direct active-to-deleted transitions', () => {
    const transition = functionBody('pa_validate_household_stop_use_transition');
    expect(transition).toContain("OLD.status = 'active'");
    expect(transition).toContain("NEW.status = 'deleting'");
    expect(transition).toContain('NEW.stop_use_epoch = 1');
    expect(transition).toContain("OLD.status = 'deleting'");
    expect(transition).toContain("NEW.status IN ('deleting', 'deleted')");
    expect(transition).toContain('NEW.stop_use_epoch = OLD.stop_use_epoch');
    expect(transition).not.toContain("NEW.status = 'active'\n    AND NEW.stop_use_epoch = OLD");
    expect(up).toContain('BEFORE UPDATE OF status, stop_use_epoch ON households');
  });

  it('adds inactive default-deny policy structure without grants or role mutation', () => {
    const executable = withoutLineComments(up);
    expect(executable).not.toMatch(/\b(?:ENABLE|FORCE)\s+ROW LEVEL SECURITY\b/iu);
    expect(executable).not.toMatch(/\b(?:CREATE|ALTER|DROP)\s+ROLE\b/iu);
    expect(executable).not.toMatch(/\bGRANT\b/iu);
    expect(up.match(/CREATE POLICY pa_household_deletion_requests_[a-z_]+/gu)).toHaveLength(3);
    expect(up).toContain('household_id = pa_current_household_id()');
    expect(up).toContain('REVOKE ALL ON TABLE household_deletion_requests FROM PUBLIC');
  });

  it('fails closed before downgrade if state, evidence, or RLS enforcement exists', () => {
    expect(down).toContain('IN ACCESS EXCLUSIVE MODE');
    expect(down.indexOf('LOCK TABLE')).toBeLessThan(down.indexOf('IF EXISTS'));
    expect(down).toContain('SELECT 1 FROM household_deletion_requests LIMIT 1');
    expect(down).toContain("WHERE action = 'household_deletion_requested'");
    expect(down).toContain("WHERE status <> 'active' OR stop_use_epoch <> 0");
    expect(down).toContain('relation.relrowsecurity OR relation.relforcerowsecurity');
    expect(down).toContain("ERRCODE = '55000'");
    expect(down.indexOf("ERRCODE = '55000'")).toBeLessThan(down.indexOf('DROP TRIGGER'));
    expect(withoutLineComments(down)).not.toMatch(/\bDISABLE\s+ROW LEVEL SECURITY\b/iu);
    expect(withoutLineComments(down)).not.toMatch(/\b(?:DELETE|TRUNCATE)\b/iu);
  });
});

function requestColumns(): string[] {
  const body = up.match(/CREATE TABLE household_deletion_requests \(([\s\S]*?)\n\);/u)?.[1];
  if (body === undefined) throw new Error('household_deletion_requests was not found');
  return [...body.matchAll(/^ {2}([a-z][a-z_]*)\s+(?:uuid|text|bigint|timestamptz)\b/gmu)].map(
    (match) => match[1] ?? '',
  );
}

function functionBody(name: string): string {
  const body = up.match(
    new RegExp(
      `CREATE FUNCTION ${name}\\(\\)[\\s\\S]*?AS \\$function\\$([\\s\\S]*?)\\$function\\$;`,
      'u',
    ),
  )?.[1];
  if (body === undefined) throw new Error(`${name} was not found`);
  return body;
}

function withoutLineComments(sql: string): string {
  return sql.replaceAll(/^\s*--.*$/gmu, '');
}
