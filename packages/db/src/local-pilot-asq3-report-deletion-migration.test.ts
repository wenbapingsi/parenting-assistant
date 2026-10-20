import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0011_local_pilot_asq3_report_deletion.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0011_local_pilot_asq3_report_deletion.down.sql',
  import.meta.url,
);

describe('exact local-pilot ASQ-3 report-deletion migration', () => {
  it('pins the reviewed asset and advances only from the exact 0010 contract', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(createHash('sha256').update(sql, 'utf8').digest('hex')).toBe(
      '2bdf15ae409e6bdbd14a12496425e23e1fc54c9c3605c4360347e7a9e24308a3',
    );
    expect(sql).toContain("'0010_local_pilot_structured_document_kinds.up.sql'");
    expect(sql).not.toContain("'0011_local_pilot_asq3_report_deletion.up.sql',");
    expect(sql).toContain('LOCK TABLE local_pilot_asq3_reports IN ACCESS EXCLUSIVE MODE');
  });

  it('grants only wife-scoped deletion for exact ASQ-3 rows', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_wife_delete');
    expect(sql).toContain('FOR DELETE TO %2$I');
    expect(sql).toContain("member.relationship = 'wife'");
    expect(sql).toContain("document_type = 'asq3_report'");
    expect(sql).toContain("schema_id = 'asq3-report/v1'");
    expect(sql).toContain('GRANT DELETE ON TABLE %1$I.local_pilot_asq3_reports TO %2$I');
    expect(sql).not.toMatch(/TO PUBLIC|CASCADE/iu);
  });

  it('extends and restores the purge ledger by exactly the 0011 entry', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(up).toContain("'SELECT count(*) = 10', 'SELECT count(*) = 11'");
    expect(down).toContain("'SELECT count(*) = 11', 'SELECT count(*) = 10'");
    for (const sql of [up, down]) {
      expect(sql).toContain("'0011_local_pilot_asq3_report_deletion.up.sql'");
      expect(sql).toContain("'0010_local_pilot_structured_document_kinds.up.sql'");
    }
  });

  it('down removes only the runtime deletion authority and preserves report data', async () => {
    const sql = await readFile(DOWN, 'utf8');
    expect(sql).toContain('REVOKE DELETE ON TABLE %1$I.local_pilot_asq3_reports FROM %2$I');
    expect(sql).toContain('DROP POLICY local_pilot_asq3_reports_wife_delete');
    expect(sql).not.toMatch(/DELETE FROM|DROP TABLE|DROP COLUMN|CASCADE/iu);
  });
});
