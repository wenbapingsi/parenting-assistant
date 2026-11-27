import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  LocalPilotPrincipalTransactionPort,
  PgIsolatedPrincipalTransactionPort,
  NodeAes256GcmKeyringFieldProtector,
  PgLocalPilotTurnRepository,
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
} from '@parenting-assistant/db';

export async function verifyPrivateReview({ owner, runtimePool, coordinates, downgrade }) {
  const id = (n) => '00000000-0000-7000-8000-' + String(n).padStart(12, '0');
  const [home, wife, admin, otherHome, otherWife, otherAdmin] = [901, 902, 903, 904, 905, 906].map(
    id,
  );
  for (const [household, primary, secondary] of [
    [home, wife, admin],
    [otherHome, otherWife, otherAdmin],
  ]) {
    await owner.query('INSERT INTO local_pilot_households(id) VALUES ($1)', [household]);
    await owner.query(
      `INSERT INTO local_pilot_members(household_id,id,relationship,role,system_admin)
       VALUES ($1,$2,'wife','primary_guardian',false),($1,$3,'husband','co_guardian',true)`,
      [household, primary, secondary],
    );
  }
  const port = new LocalPilotPrincipalTransactionPort(
    new PgIsolatedPrincipalTransactionPort(runtimePool),
    coordinates,
  );
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'review-fixture',
    fingerprintKeyId: 'review-fixture',
    keys: [{ keyId: 'review-fixture', masterKey: Buffer.alloc(32, 52) }],
  });
  const turns = new PgLocalPilotTurnRepository({
    transactionPort: port,
    fieldProtector: protector,
    replyPolicy: {
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async () => 'Synthetic response',
    },
  });
  const person = (householdId, memberId) => ({ householdId, memberId });
  const actor = person(home, admin),
    subject = person(home, wife),
    outside = person(otherHome, otherWife);
  const marked = 'Synthetic private review question';
  const seed = async (principal, n) =>
    turns.store({ principal, requestId: id(n), request: marked + ' ' + n });
  for (let n = 920; n < 934; n++) await seed(subject, n);
  await seed(outside, 934);
  await seed(actor, 935);
  const query = (principal, sql, args = []) =>
    port.withPrincipalTransaction(principal, (tx) => tx.query(sql, args));
  const read = async (principal, action, target, conversation = null, cursor = null) =>
    (
      await query(
        principal,
        'SELECT pa_local_pilot_admin_conversation_review($1,$2,$3,$4) AS page',
        [action, target, conversation, cursor],
      )
    ).rows[0].page;
  try {
    assert.ok(
      (await turns.listConversations({ principal: actor, limit: 10 })).every(
        (c) => c.memberId === admin,
      ),
    );
    const page = await read(actor, 'list', wife);
    assert.equal(page.status, 'ok');
    assert.equal(page.rows.length, 12);
    assert.equal(page.more, true);
    assert.ok(page.rows.every((r) => r.turn.member_id === wife && r.turn.household_id === home));
    assert.ok(!JSON.stringify(page).includes(marked));
    const last = page.rows.at(-1).id;
    const rest = await read(actor, 'list', wife, null, last);
    assert.equal(rest.rows.length, 2);
    assert.equal(rest.more, false);
    assert.ok(rest.rows.every((r) => !page.rows.some((x) => x.id === r.id)));
    const conversationId = page.rows[0].turn.conversation_id;
    assert.equal((await read(actor, 'detail', wife, conversationId)).rows[0].turn.member_id, wife);
    assert.equal((await read(subject, 'search', admin)).status, 'denied');
    assert.equal((await read(actor, 'detail', otherWife, conversationId)).status, 'not_found');
    const foreign = (await turns.listConversations({ principal: outside, limit: 1 }))[0]
      .conversationId;
    assert.equal((await read(actor, 'detail', wife, foreign)).status, 'not_found');
    assert.deepEqual(
      (await read(actor, 'search', null)).rows.every((r) => r.turn.member_id === wife),
      true,
    );
    for (const sql of [
      'SELECT * FROM local_pilot_private_review_audit',
      'DELETE FROM local_pilot_private_review_audit',
    ])
      await assert.rejects(query(actor, sql), { code: '42501' });
    const governance = 'SELECT pa_local_pilot_apply_member_governance($1,$2,$3)';
    await query(actor, governance, ['grant_admin', wife, 0]);
    await query(subject, governance, ['remove_admin', admin, 1]);
    assert.deepEqual(await read(actor, 'list', wife, null, last), {
      status: 'denied',
      rows: [],
      more: false,
    });
    // Test fixture inspection runs as the isolated migrator and rolls back its RLS change.
    await owner.query('BEGIN');
    try {
      await owner.query('ALTER TABLE local_pilot_private_review_audit NO FORCE ROW LEVEL SECURITY');
      const audit = await owner.query(
        'SELECT * FROM local_pilot_private_review_audit WHERE household_id=$1',
        [home],
      );
      assert.deepEqual(
        audit.fields.map((f) => f.name).sort(),
        [
          'household_id',
          'actor_member_id',
          'target_member_id',
          'conversation_id',
          'action',
          'outcome',
          'occurred_at',
        ].sort(),
      );
      assert.ok(
        audit.rows.some(
          (row) =>
            row.action === 'search' && row.actor_member_id === wife && row.outcome === 'denied',
        ),
      );
      assert.ok(
        audit.rows.some(
          (row) => row.action === 'detail' && row.actor_member_id === admin && row.outcome === 'ok',
        ),
      );
      assert.ok(
        audit.rows.some(
          (row) =>
            row.action === 'list' && row.actor_member_id === admin && row.outcome === 'denied',
        ),
      );
    } finally {
      await owner.query('ROLLBACK');
    }
    await assert.rejects(downgrade(), { code: '55000' });
    await owner.query('ROLLBACK');
  } finally {
    protector.dispose();
  }
}
