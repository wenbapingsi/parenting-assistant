import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../pilot-migrations/0018_local_pilot_review_work_items.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../pilot-migrations/0018_local_pilot_review_work_items.down.sql', import.meta.url),
  'utf8',
);

describe('local-pilot review work-item migration contract', () => {
  it('is transaction-bounded and advances only the exact 0017 ledger prefix', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(up).toContain("'0017_local_pilot_structured_document_lineage.up.sql'");
    expect(up).not.toContain("'0018_local_pilot_review_work_items.up.sql',");
    expect(down).toContain("'0018_local_pilot_review_work_items.up.sql'");
  });

  it('stores only bounded routing coordinates and no copied family or provider content', () => {
    expect(up).toContain('CREATE TABLE local_pilot_review_work_items');
    expect(up).toContain('CREATE TABLE local_pilot_review_work_item_reads');
    expect(up).toContain('CREATE TABLE local_pilot_review_reconcile_leases');
    for (const column of [
      'subject_kind',
      'subject_id',
      'subject_version',
      'action',
      'required_role',
      'status',
      'created_at',
      'updated_at',
      'closed_at',
      'read_at',
    ]) {
      expect(up).toContain(column);
    }
    expect(up).not.toMatch(
      /payload|ciphertext|ocr|document_location|workspace_slug|original_file/iu,
    );
    expect(up).toContain(
      'UNIQUE (household_id, subject_kind, subject_id, subject_version, action)',
    );
    expect(up).toContain('local_pilot_review_work_items_action_role_check');
    expect(up).toContain('local_pilot_review_work_items_subject_action_check');
    expect(up).toContain("subject_kind = 'asq3_report' AND action = 'review_asq3_report'");
    expect(up).toContain("subject_kind = 'knowledge_source'\n        AND action IN (");
  });

  it('forces household RLS and gives runtime no table-level destructive privilege', () => {
    expect(up.match(/FORCE ROW LEVEL SECURITY;/gu)).toHaveLength(3);
    expect(up).toContain('local_pilot_review_work_items_runtime_select');
    expect(up).toContain('local_pilot_review_work_items_runtime_insert');
    expect(up).toContain('local_pilot_review_work_items_runtime_update');
    expect(up).toContain('local_pilot_review_work_item_reads_runtime_select');
    expect(up).toContain('member_id = %1$I.pa_local_pilot_current_member_id()');
    expect(up).toContain(
      "'GRANT SELECT ON TABLE %1$I.local_pilot_review_work_items, %1$I.local_pilot_review_work_item_reads, %1$I.local_pilot_review_reconcile_leases TO %2$I'",
    );
    expect(up).toContain('local_pilot_review_reconcile_leases_runtime_insert');
    expect(up).toContain('INSERT(household_id,generation), UPDATE(generation,updated_at)');
    expect(
      up.match(/AND item\.item_id = local_pilot_review_work_item_reads\.item_id/gu),
    ).toHaveLength(3);
    expect(up.match(/AND item\.status = 'open'/gu)).toHaveLength(3);
    expect(up).not.toContain('runtime_delete');
  });

  it('extends purge coordinates, delete order, completion proof, and ledger symmetrically', () => {
    for (const sql of [up, down]) {
      expect(sql).toContain('local_pilot_review_work_item_reads AS read_marker');
      expect(sql).toContain('local_pilot_review_work_items AS review_item');
      expect(sql).toContain('local_pilot_review_reconcile_leases AS review_lease');
      expect(sql).toContain("'0018_local_pilot_review_work_items.up.sql'");
      expect(sql).toContain("MESSAGE = 'local pilot purge coordinate source drift'");
      expect(sql).toContain("MESSAGE = 'local pilot purge delete source drift'");
      expect(sql).toContain("MESSAGE = 'local pilot purge completion source drift'");
    }
    expect(up.indexOf('DELETE FROM %1$I.local_pilot_review_work_item_reads')).toBeLessThan(
      up.indexOf('DELETE FROM %1$I.local_pilot_review_work_items'),
    );
    expect(down.indexOf('DROP TABLE local_pilot_review_work_item_reads')).toBeLessThan(
      down.indexOf('DROP TABLE local_pilot_review_work_items'),
    );
  });
});
