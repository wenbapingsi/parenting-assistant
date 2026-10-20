import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0017_local_pilot_structured_document_lineage.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0017_local_pilot_structured_document_lineage.down.sql',
  import.meta.url,
);

describe('exact local-pilot structured-document lineage migration', () => {
  it('pins the reviewed assets and advances only from the exact 0016 contract', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);

    expect(createHash('sha256').update(up, 'utf8').digest('hex')).toBe(
      '3ca14b7cfa9c4fa4eef8c4da4dc1d80d64109e313dc6fe425a67d94ce7805033',
    );
    expect(createHash('sha256').update(down, 'utf8').digest('hex')).toBe(
      '8c3f007994c323a2597f2765c0f7e4cfc7fd3fecc4dc1f3cf260e82098cfcf63',
    );
    expect(up).toContain("'0016_local_pilot_child_growth_journals.up.sql'");
    expect(up).not.toContain("'0017_local_pilot_structured_document_lineage.up.sql',");
    expect(down).toContain("'0017_local_pilot_structured_document_lineage.up.sql'");
    expect(up).toContain(
      "MESSAGE = 'local pilot structured-document lineage migration requires the exact prior contract'",
    );
  });

  it('backfills every retained document as an explicit revision-one root', async () => {
    const up = await readFile(UP, 'utf8');
    const backfill = up.slice(
      up.indexOf('ADD COLUMN lineage_root_id uuid'),
      up.indexOf('CREATE FUNCTION pa_local_pilot_structured_document_lineage_guard()'),
    );

    for (const column of [
      'lineage_root_id uuid',
      'corrects_id uuid',
      'revision_number integer',
      'is_current boolean',
    ]) {
      expect(backfill).toContain(`ADD COLUMN ${column}`);
    }
    expect(backfill).toContain('DISABLE TRIGGER local_pilot_asq3_report_transition_guard');
    expect(backfill).toContain('lineage_root_id = id');
    expect(backfill).toContain('corrects_id = NULL');
    expect(backfill).toContain('revision_number = 1');
    expect(backfill).toContain("is_current = (status = 'confirmed')");
    expect(backfill).toContain('ALTER COLUMN lineage_root_id SET NOT NULL');
    expect(backfill).toContain('ALTER COLUMN revision_number SET NOT NULL');
    expect(backfill).toContain('ALTER COLUMN is_current SET NOT NULL');
    expect(backfill).not.toMatch(
      /ADD COLUMN (?:lineage_root_id|revision_number|is_current)[^,;]*DEFAULT/u,
    );
  });

  it('enforces one same-household monotonic revision lineage and one current revision', async () => {
    const up = await readFile(UP, 'utf8');

    expect(up).toContain('FOREIGN KEY (household_id, lineage_root_id)');
    expect(up).toContain('FOREIGN KEY (household_id, corrects_id)');
    expect(up).toContain('UNIQUE (household_id, lineage_root_id, revision_number)');
    expect(up).toContain('local_pilot_asq3_reports_corrects_unique');
    expect(up).toContain('WHERE corrects_id IS NOT NULL');
    expect(up).toContain("AND status IN ('draft', 'confirmed')");
    expect(up).toContain('local_pilot_asq3_reports_current_unique');
    expect(up).toContain('ON local_pilot_asq3_reports (household_id, lineage_root_id)');
    expect(up).toContain('WHERE is_current');
    expect(up).toContain("CHECK (NOT is_current OR status = 'confirmed')");
  });

  it('accepts corrections only from the current confirmed parent using the next lineage revision', async () => {
    const up = await readFile(UP, 'utf8');
    const guard = up.slice(
      up.indexOf('CREATE FUNCTION pa_local_pilot_structured_document_lineage_guard()'),
      up.indexOf('CREATE OR REPLACE FUNCTION pa_local_pilot_asq3_report_transition_guard()'),
    );

    expect(guard).toContain("parent_report.status IS DISTINCT FROM 'confirmed'");
    expect(guard).toContain('parent_report.is_current IS DISTINCT FROM true');
    expect(guard).toContain('parent_report.document_type IS DISTINCT FROM NEW.document_type');
    expect(guard).toContain('parent_report.schema_id IS DISTINCT FROM NEW.schema_id');
    expect(guard).toContain('parent_report.lineage_root_id IS DISTINCT FROM NEW.lineage_root_id');
    expect(guard).toContain('FOR UPDATE');
    expect(guard).toContain('ORDER BY report.revision_number DESC');
    expect(guard).toContain('latest_revision >= 2147483647');
    expect(guard).toContain(
      'NEW.revision_number::bigint IS DISTINCT FROM latest_revision::bigint + 1',
    );
    expect(guard).not.toContain('parent_report.revision_number::bigint + 1');
    expect(guard).toContain('structured document lineage metadata is immutable');
    expect(guard).toContain("NEW.status IS DISTINCT FROM 'draft'");
    expect(guard).toContain('NEW.is_current IS DISTINCT FROM false');
  });

  it('requires an atomic current-marker handoff while retaining confirmed parent evidence', async () => {
    const up = await readFile(UP, 'utf8');
    const transition = up.slice(
      up.indexOf('CREATE OR REPLACE FUNCTION pa_local_pilot_asq3_report_transition_guard()'),
      up.indexOf('CREATE FUNCTION pa_local_pilot_structured_document_handoff_guard()'),
    );
    const deferred = up.slice(
      up.indexOf('CREATE FUNCTION pa_local_pilot_structured_document_handoff_guard()'),
      up.indexOf('DO $structured_document_lineage_privileges$'),
    );

    expect(transition).toContain("OLD.status = 'confirmed'");
    expect(transition).toContain("NEW.status = 'confirmed'");
    expect(transition).toContain('OLD.is_current');
    expect(transition).toContain('NOT NEW.is_current');
    expect(transition).toContain('NEW.version IS DISTINCT FROM OLD.version');
    expect(transition).toContain('NEW.updated_at IS DISTINCT FROM OLD.updated_at');
    expect(transition).toContain('OR NOT OLD.is_current');
    expect(transition).toContain("parent.status = 'confirmed'");
    expect(transition).toContain('NOT parent.is_current');
    expect(deferred).toContain('CREATE CONSTRAINT TRIGGER');
    expect(deferred).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(deferred).toContain("correction.status = 'confirmed'");
    expect(deferred).toContain('correction.is_current');
    expect(transition).not.toContain(
      'correction.revision_number::bigint = OLD.revision_number::bigint + 1',
    );
    expect(transition).not.toContain(
      'NEW.revision_number::bigint = parent.revision_number::bigint + 1',
    );
    expect(deferred).not.toContain(
      'correction.revision_number::bigint = OLD.revision_number::bigint + 1',
    );
    expect(deferred).toContain('structured document correction handoff is incomplete');
  });

  it('admits row locks for current parents and discarded lineage tips without admitting writes', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);

    expect(up).toContain('CREATE POLICY local_pilot_asq3_reports_lineage_lock');
    expect(up).toContain("(status = 'confirmed' AND is_current)");
    expect(up).toContain("retirement_reason = 'discarded_draft'");
    expect(up).toContain('WITH CHECK (false)');
    expect(down).toContain('DROP POLICY local_pilot_asq3_reports_lineage_lock');
  });

  it('extends the runtime column grants and purge ledger by exactly one migration', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);

    expect(up).toContain(
      'GRANT INSERT(lineage_root_id,corrects_id,revision_number,is_current), UPDATE(is_current)',
    );
    expect(up).toContain("'SELECT count(*) = 16', 'SELECT count(*) = 17'");
    expect(down).toContain("'SELECT count(*) = 17', 'SELECT count(*) = 16'");
    for (const sql of [up, down]) {
      expect(sql).toContain("'0016_local_pilot_child_growth_journals.up.sql'");
      expect(sql).toContain("'0017_local_pilot_structured_document_lineage.up.sql'");
      expect(sql).toContain("MESSAGE = 'local pilot purge migration source drift'");
    }
  });

  it('refuses a lossy downgrade once correction lineage or a handoff is retained', async () => {
    const down = await readFile(DOWN, 'utf8');
    const noForce = down.indexOf(
      'ALTER TABLE local_pilot_asq3_reports NO FORCE ROW LEVEL SECURITY',
    );
    const guard = down.indexOf('DO $structured_document_lineage_empty$');
    const restore = down.indexOf('DO $restore_structured_document_lineage_purge$');
    const drop = down.indexOf('DROP COLUMN is_current');

    expect(noForce).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(noForce);
    expect(restore).toBeGreaterThan(guard);
    expect(drop).toBeGreaterThan(restore);
    expect(down).toContain('report.corrects_id IS NOT NULL');
    expect(down).toContain('report.lineage_root_id <> report.id');
    expect(down).toContain('report.revision_number <> 1');
    expect(down).toContain("report.is_current IS DISTINCT FROM (report.status = 'confirmed')");
    expect(down).toContain('teardown refuses retained corrections');
    expect(down).not.toContain('CASCADE');
  });
});
