import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';

export async function verifyAccountClaims({
  owner,
  issuerPool,
  runtime,
  active,
  stopped,
  downgrade,
}) {
  const operation = 'SELECT pa_local_pilot_manage_account_claim($1,$2,$3,$4) AS until';
  const issue = (member, digest) =>
    issuerPool.query(operation, [active.household, member, 'issue', digest]);
  const withdraw = () =>
    issuerPool.query(operation, [active.household, active.husband, 'revoke', null]);
  const first = Buffer.alloc(32, 10);
  const successors = [Buffer.alloc(32, 11), Buffer.alloc(32, 12)];
  async function readClaim(member, household = active.household) {
    await owner.query('BEGIN');
    try {
      await owner.query('ALTER TABLE local_pilot_accounts NO FORCE ROW LEVEL SECURITY');
      const result = await owner.query(
        'SELECT claim_generation, claim_digest, claim_expires_at FROM local_pilot_accounts WHERE household_id=$1 AND member_id=$2',
        [household, member],
      );
      return result.rows[0];
    } finally {
      await owner.query('ROLLBACK');
    }
  }
  const dbBefore = (await owner.query('SELECT clock_timestamp() AS now')).rows[0].now;
  const until = (await issue(active.husband, first)).rows[0].until;
  const dbAfter = (await owner.query('SELECT clock_timestamp() AS now')).rows[0].now;
  assert.ok(until >= dbBefore.getTime() + 900_000 && until <= dbAfter.getTime() + 900_000);
  assert.deepEqual(await readClaim(active.husband), {
    claim_digest: first,
    claim_generation: '1',
    claim_expires_at: until,
  });
  await assert.rejects(issue(active.husband, first), { code: '55000' });
  await Promise.all(successors.map((digest) => issue(active.husband, digest)));
  const current = await readClaim(active.husband);
  assert.equal(current.claim_generation, '3');
  assert.ok(successors.some((digest) => digest.equals(current.claim_digest)));
  assert.equal((await readClaim(active.wife)).claim_generation, '0');
  for (const login of [issuerPool, runtime]) {
    await assert.rejects(login.query('SELECT claim_digest FROM local_pilot_accounts'), {
      code: '42501',
    });
  }
  await assert.rejects(runtime.query(operation, [active.household, active.wife, 'issue', first]), {
    code: '42501',
  });
  for (const [household, member] of [
    [stopped.household, active.husband],
    [stopped.household, stopped.wife],
    [active.household, '00000000-0000-7000-8000-000000000051'],
  ]) {
    await assert.rejects(issuerPool.query(operation, [household, member, 'issue', first]), {
      code: '55000',
    });
  }
  await withdraw();
  await withdraw();
  assert.deepEqual(await readClaim(active.husband), {
    claim_digest: null,
    claim_generation: '3',
    claim_expires_at: null,
  });
  // A real stop-use transaction must invalidate an outstanding claim, not just refuse new issuance.
  const family = '00000000-0000-7000-8000-000000000081';
  const husband = '00000000-0000-7000-8000-000000000082';
  const wife = '00000000-0000-7000-8000-000000000083';
  await owner.query('INSERT INTO local_pilot_households (id) VALUES ($1)', [family]);
  await owner.query(
    `INSERT INTO local_pilot_members (household_id,id,relationship,role,system_admin)
     VALUES ($1,$2,'husband','co_guardian',true),($1,$3,'wife','primary_guardian',false)`,
    [family, husband, wife],
  );
  await issuerPool.query(operation, [family, wife, 'issue', first]);
  const actor = await runtime.connect();
  try {
    await actor.query('BEGIN');
    await actor.query(
      "SELECT set_config('app.household_id',$1,true),set_config('app.member_id',$2,true)",
      [family, husband],
    );
    await actor.query(
      "SELECT pa_local_pilot_request_household_deletion('00000000-0000-7000-8000-000000000084')",
    );
    await actor.query('COMMIT');
  } finally {
    actor.release(true);
  }
  assert.deepEqual(await readClaim(wife, family), {
    claim_generation: '1',
    claim_digest: null,
    claim_expires_at: null,
  });
  await assert.rejects(issuerPool.query(operation, [family, wife, 'issue', first]), {
    code: '55000',
  });
  await assert.rejects(downgrade(), { code: '55000' });
  await owner.query('ROLLBACK');
  assert.equal((await readClaim(active.husband)).claim_generation, '3');
}
