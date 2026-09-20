import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const UP = new URL(
  '../pilot-migrations/0006_local_pilot_child_profile_lifecycle.up.sql',
  import.meta.url,
);
const DOWN = new URL(
  '../pilot-migrations/0006_local_pilot_child_profile_lifecycle.down.sql',
  import.meta.url,
);

describe('exact local-pilot child-profile lifecycle migration', () => {
  it('backfills only legacy retirement metadata and preserves confirmation evidence', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('ADD COLUMN retirement_reason text');
    expect(sql).toContain('ADD COLUMN retired_at timestamptz');
    expect(sql).toContain('ADD COLUMN retired_by_member_id uuid');
    expect(sql).toContain(
      "SET retirement_reason = 'legacy_superseded',\n    retired_at = updated_at",
    );
    expect(sql).toContain("WHERE status = 'superseded'");
    expect(sql).toContain('local_pilot_child_profile_revisions_retired_by_fk');
    expect(sql).toContain("retirement_reason IN ('replaced_confirmed', 'deactivated_confirmed')");
    expect(sql).toContain('NEW.confirmed_by_member_id IS DISTINCT FROM OLD.confirmed_by_member_id');
    expect(sql).toContain('NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at');
  });

  it('guards each mutable lifecycle transition in addition to spouse-scoped RLS', async () => {
    const sql = await readFile(UP, 'utf8');
    const trigger = sql.slice(
      sql.indexOf('CREATE FUNCTION pa_local_pilot_child_profile_transition_guard()'),
      sql.indexOf('DO $lifecycle_policies$'),
    );
    expect(trigger).toContain("OLD.status = 'draft' AND NEW.status = 'confirmed'");
    expect(trigger).toContain("OLD.status = 'draft' AND NEW.status = 'superseded'");
    expect(trigger).toContain("OLD.status = 'confirmed' AND NEW.status = 'superseded'");
    expect(trigger).toContain('actor_is_wife IS DISTINCT FROM true');
    expect(trigger).toContain('NEW.retired_by_member_id IS DISTINCT FROM actor_member_id');
    expect(trigger).toContain("retirement_reason NOT IN ('replaced_draft', 'discarded_draft')");
    expect(trigger).toContain(
      "retirement_reason NOT IN ('replaced_confirmed', 'deactivated_confirmed')",
    );
    expect(trigger).toContain("RAISE EXCEPTION USING ERRCODE = '23514'");
    expect(sql).toContain('GRANT UPDATE(retirement_reason, retired_at, retired_by_member_id)');
  });

  it('adds bounded per-turn profile provenance for provider attempts only', async () => {
    const sql = await readFile(UP, 'utf8');
    expect(sql).toContain('ADD COLUMN child_profile_version_used integer');
    expect(sql).toContain('local_pilot_turns_child_profile_version_check');
    expect(sql).toContain('child_profile_version_used BETWEEN 1 AND 2147483647');
    expect(sql).toContain('local_pilot_turns_child_profile_provenance_check');
    expect(sql).toContain("reply_source IN ('provider', 'provider_fallback')");
    expect(sql).toContain('GRANT INSERT(child_profile_version_used)');
  });

  it('refuses lossy downgrade before removing lifecycle or turn provenance columns', async () => {
    const sql = await readFile(DOWN, 'utf8');
    const lock = sql.indexOf('IN ACCESS EXCLUSIVE MODE');
    const turnNoForce = sql.indexOf('ALTER TABLE local_pilot_turns NO FORCE ROW LEVEL SECURITY');
    const profileNoForce = sql.indexOf(
      'ALTER TABLE local_pilot_child_profile_revisions NO FORCE ROW LEVEL SECURITY',
    );
    const guard = sql.indexOf('DO $lifecycle_downgrade_guard$');
    const turnDrop = sql.indexOf('DROP COLUMN child_profile_version_used');
    const profileDrop = sql.indexOf('DROP COLUMN retirement_reason');
    expect(lock).toBeGreaterThan(-1);
    expect(turnNoForce).toBeGreaterThan(lock);
    expect(profileNoForce).toBeGreaterThan(turnNoForce);
    expect(guard).toBeGreaterThan(profileNoForce);
    expect(turnDrop).toBeGreaterThan(guard);
    expect(profileDrop).toBeGreaterThan(guard);
    expect(sql).toContain('turn.child_profile_version_used IS NOT NULL');
    expect(sql).toContain("profile.retirement_reason IS DISTINCT FROM 'legacy_superseded'");
    expect(sql).toContain('profile.retired_at IS DISTINCT FROM profile.updated_at');
    expect(sql).toContain('profile.confirmed_by_member_id IS NOT NULL');
    expect(sql).toContain(
      'local pilot child profile lifecycle teardown refuses post-lifecycle data',
    );
    expect(sql).not.toContain('CASCADE');
  });

  it('moves the purge migration ledger forward and backward by exactly one entry', async () => {
    const [up, down] = await Promise.all([readFile(UP, 'utf8'), readFile(DOWN, 'utf8')]);
    expect(up).toContain("'SELECT count(*) = 5', 'SELECT count(*) = 6'");
    expect(up).toContain("'0006_local_pilot_child_profile_lifecycle.up.sql'");
    expect(down).toContain("'SELECT count(*) = 6', 'SELECT count(*) = 5'");
    expect(down).toContain("'0006_local_pilot_child_profile_lifecycle.up.sql'");
  });
});
