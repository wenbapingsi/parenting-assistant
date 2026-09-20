import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0010_local_pilot_structured_document_kinds.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0010_local_pilot_structured_document_kinds.down.sql',
  import.meta.url,
);

describe('exact local-pilot structured-document migration', () => {
  it('pins the reviewed asset and advances only from the exact 0009 contract', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(createHash('sha256').update(sql, 'utf8').digest('hex')).toBe(
      '2da44825a429f45969c16d63310cfa22f4bc650d51085e85f5c764efce0fc633',
    );
    expect(sql).toContain("'0009_local_pilot_asq3_guided_workflow.up.sql'");
    expect(sql).not.toContain("'0010_local_pilot_structured_document_kinds.up.sql',");
    expect(sql).toContain('LOCK TABLE local_pilot_asq3_reports IN ACCESS EXCLUSIVE MODE');
  });

  it('adds immutable schema discriminators and only their narrow insert grants', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain("ADD COLUMN document_type text NOT NULL DEFAULT 'asq3_report'");
    expect(sql).toContain("ADD COLUMN schema_id text NOT NULL DEFAULT 'asq3-report/v1'");
    expect(sql).toContain("document_type IN ('asq3_report', 'child_health_exam')");
    expect(sql).toContain("schema_id = 'child-health-exam/v1'");
    expect(sql).toContain('NEW.document_type IS DISTINCT FROM OLD.document_type');
    expect(sql).toContain('NEW.schema_id IS DISTINCT FROM OLD.schema_id');
    expect(sql).toContain('GRANT INSERT(document_type, schema_id)');
    expect(sql).not.toMatch(/GRANT (?:UPDATE|DELETE)\([^)]*(?:document_type|schema_id)/iu);
  });

  it('extends and restores the purge ledger by exactly the 0010 entry', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(up).toContain("'SELECT count(*) = 9', 'SELECT count(*) = 10'");
    expect(down).toContain("'SELECT count(*) = 10', 'SELECT count(*) = 9'");
    for (const sql of [up, down]) {
      expect(sql).toContain("'0010_local_pilot_structured_document_kinds.up.sql'");
      expect(sql).toContain("'0009_local_pilot_asq3_guided_workflow.up.sql'");
    }
  });

  it('refuses downgrade while child-health-exam documents remain', async () => {
    const sql = await readFile(DOWN, 'utf8');
    expect(sql).toContain("document_type <> 'asq3_report'");
    expect(sql).toContain("schema_id <> 'asq3-report/v1'");
    expect(sql).toContain('DROP COLUMN schema_id');
    expect(sql).toContain('DROP COLUMN document_type');
    expect(sql).not.toMatch(/DELETE FROM|DROP TABLE|CASCADE/iu);
  });
});
