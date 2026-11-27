import assert from 'node:assert/strict';
import {
  LocalPilotPrincipalTransactionPort,
  PgIsolatedPrincipalTransactionPort,
} from '@parenting-assistant/db';

// Run after J1 upgrades the populated household. Its third member is an active
// co-guardian after the growth-record test and has no spouse relationship.
export async function verifyMemberGovernance({ runtimePool, active, coordinates }) {
  const { household, husband, wife } = active;
  const other = '00000000-0000-7000-8000-000000000051';
  const outside = '00000000-0000-7000-8000-000000000021';
  const port = new LocalPilotPrincipalTransactionPort(
    new PgIsolatedPrincipalTransactionPort(runtimePool),
    coordinates,
  );
  const sql = (memberId, query, args = []) =>
    port.withPrincipalTransaction({ householdId: household, memberId }, (tx) =>
      tx.query(query, args),
    );
  const state = async (actor, before = null) =>
    (await sql(actor, 'SELECT pa_local_pilot_member_governance_state($1) AS s', [before])).rows[0]
      .s;
  const apply = async (actor, action, target, revision) =>
    (
      await sql(actor, 'SELECT pa_local_pilot_apply_member_governance($1,$2,$3) AS r', [
        action,
        target,
        revision,
      ])
    ).rows[0].r;
  const denied = (p) => assert.rejects(p, { code: '42501' });
  const conflict = (p) => assert.rejects(p, { code: '40001' });

  const initial = await state(husband);
  assert.equal(initial.revision, 0);
  assert.equal(initial.members.length, 3);
  assert.ok(initial.members.every((m) => m.status === 'active'));
  assert.deepEqual(initial.audit, []);
  assert.deepEqual((await state(wife)).members, []);
  await denied(state(other));
  await denied(state(outside));
  await denied(apply(husband, 'revoke', wife, 0));
  await denied(apply(husband, 'remove_admin', husband, 0));
  await denied(apply(husband, 'grant_admin', outside, 0));
  await denied(
    sql(husband, "UPDATE local_pilot_members SET role='primary_guardian' WHERE id=$1", [husband]),
  );
  await denied(sql(husband, 'SELECT * FROM local_pilot_member_role_events'));
  await denied(sql(husband, 'DELETE FROM local_pilot_member_role_events'));
  const races = await Promise.allSettled([
    apply(husband, 'set_caregiver', other, 0),
    apply(husband, 'set_caregiver', other, 0),
  ]);
  assert.deepEqual(races.map((r) => (r.status === 'fulfilled' ? r.value : r.reason.code)).sort(), [
    1,
    '40001',
  ]);
  await denied(apply(husband, 'grant_admin', other, 1));

  let revision = 1;
  const write = async (actor, action, target) => {
    assert.equal(await apply(actor, action, target, revision), revision + 1);
    revision++;
  };
  await write(husband, 'propose_primary', husband);
  assert.deepEqual((await state(wife)).pendingHandoff, {
    revision,
    targetMemberId: husband,
    relationship: 'husband',
    role: 'co_guardian',
  });
  await denied(apply(husband, 'confirm_primary', husband, revision));
  await conflict(apply(wife, 'confirm_primary', other, revision));
  await write(husband, 'set_co_guardian', other);
  assert.equal((await state(wife)).pendingHandoff, null);
  await conflict(apply(wife, 'confirm_primary', husband, revision - 1));
  await conflict(apply(wife, 'confirm_primary', husband, revision));
  await write(husband, 'propose_primary', husband);
  await write(wife, 'confirm_primary', husband);
  assert.equal((await state(husband)).role, 'primary_guardian');
  await denied(state(wife));
  await denied(apply(wife, 'confirm_primary', husband, revision));
  assert.deepEqual(
    (await sql(wife, 'SELECT role,version FROM local_pilot_members WHERE id=$1', [wife])).rows,
    [{ role: 'co_guardian', version: 1 }],
  );

  await write(husband, 'grant_admin', wife);
  await write(wife, 'remove_admin', husband);
  const downgraded = await state(husband);
  assert.deepEqual(downgraded.members, []);
  assert.deepEqual(downgraded.audit, []);
  await denied(apply(husband, 'grant_admin', other, revision));
  await denied(apply(wife, 'remove_admin', wife, revision));
  await write(wife, 'grant_admin', husband);

  // Enough actual changes to cross the audit cursor. No simulated entries.
  for (let n = 0; n < 12; n++) {
    await write(husband, 'grant_admin', other);
    await write(husband, 'remove_admin', other);
  }
  await write(wife, 'revoke', other);
  await denied(state(other));
  const newest = await state(wife),
    older = await state(wife, newest.nextBeforeRevision);
  assert.equal(newest.audit.length, 30);
  assert.equal(older.nextBeforeRevision, null);
  assert.deepEqual(
    [...newest.audit, ...older.audit].map((event) => event.revision),
    Array.from({ length: revision }, (_, i) => revision - i),
  );
  assert.equal(newest.members.find((member) => member.memberId === other).status, 'revoked');

  // This household has two active spouses and a revoked third member. The fixed-pair
  // offline purge contract cannot restore this set, so stop-use must decline before writing.
  const result = await sql(husband, 'SELECT * FROM pa_local_pilot_request_household_deletion($1)', [
    '00000000-0000-7000-8000-000000000099',
  ]);
  assert.equal(result.rowCount, 0);
  assert.equal((await state(wife)).revision, revision);
}
