import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0009_local_pilot_asq3_guided_workflow.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0009_local_pilot_asq3_guided_workflow.down.sql',
  import.meta.url,
);

describe('exact local-pilot ASQ-3 guided-workflow migration', () => {
  it('pins the reviewed forward asset and advances only from the exact 0008 contract', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(createHash('sha256').update(sql, 'utf8').digest('hex')).toBe(
      '250fd7cec19525bd6db3c9a710ff3f4cb02b4fdba4c747c2447a0b8175bd69c0',
    );
    expect(sql).toContain("'0008_local_pilot_asq3_reports.up.sql'");
    expect(sql).not.toContain("'0009_local_pilot_asq3_guided_workflow.up.sql',");
    expect(sql).toContain('LOCK TABLE local_pilot_asq3_reports IN ACCESS EXCLUSIVE MODE');
  });

  it('adds only draft payload editing and preserves lifecycle payload immutability', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('CREATE POLICY local_pilot_asq3_reports_draft_edit');
    expect(sql).toContain('FOR UPDATE TO %2$I');
    expect(sql).toContain("OLD.status = 'draft' AND NEW.status = 'draft'");
    expect(sql).toContain('IF payload_changed THEN');
    expect(sql).toContain(
      'GRANT UPDATE(report_ciphertext, source_media_type, source_byte_size, source_fingerprint, source_ciphertext)',
    );
    expect(sql).not.toMatch(/GRANT UPDATE ON TABLE|GRANT DELETE/iu);
  });

  it('extends and restores the purge ledger by exactly the guided-workflow entry', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(up).toContain("'SELECT count(*) = 8', 'SELECT count(*) = 9'");
    expect(down).toContain("'SELECT count(*) = 9', 'SELECT count(*) = 8'");
    for (const sql of [up, down]) {
      expect(sql).toContain("'0009_local_pilot_asq3_guided_workflow.up.sql'");
      expect(sql).toContain("'0008_local_pilot_asq3_reports.up.sql'");
    }
  });

  it('down restores 0008 without removing any ASQ report data or table', async () => {
    const sql = await readFile(DOWN, 'utf8');
    expect(sql).toContain('DROP POLICY local_pilot_asq3_reports_draft_edit');
    expect(sql).toContain(
      'REVOKE UPDATE(report_ciphertext, source_media_type, source_byte_size, source_fingerprint, source_ciphertext)',
    );
    expect(sql).not.toMatch(/DELETE FROM|DROP TABLE|DROP COLUMN|CASCADE/iu);
    expect(sql.trimStart().startsWith('BEGIN;')).toBe(true);
    expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
  });
});
