import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';

export async function verifyWebPasskeys({ owner, issuerPool, runtime, downgrade }) {
  const family = '00000000-0000-7000-8000-000000000091';
  const wife = '00000000-0000-7000-8000-000000000092';
  const husband = '00000000-0000-7000-8000-000000000093';
  await owner.query('INSERT INTO local_pilot_households (id) VALUES ($1)', [family]);
  await owner.query(
    `INSERT INTO local_pilot_members (household_id,id,relationship,role,system_admin)
     VALUES ($1,$2,'wife','primary_guardian',false),($1,$3,'husband','co_guardian',true)`,
    [family, wife, husband],
  );
  const digest = () => randomBytes(32).toString('hex');
  const auth = async (action, args) =>
    (await runtime.query('SELECT pa_local_pilot_web_passkey($1,$2) AS result', [action, args]))
      .rows[0].result;
  const claim = digest();
  await issuerPool.query('SELECT pa_local_pilot_manage_account_claim($1,$2,$3,$4)', [
    family,
    wife,
    'issue',
    Buffer.from(claim, 'hex'),
  ]);
  const principal = await auth('claim', { claim });
  assert.equal(principal.householdId, family);
  assert.equal(principal.memberId, wife);
  const enrollment = {
    ...principal,
    claim,
    credentialId: randomBytes(32).toString('base64url'),
    publicKey: 'fixtureKey',
    counter: 0,
    session: digest(),
    recovery: digest(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  };
  assert.deepEqual(await auth('claim', { claim }), principal);
  assert.equal(await auth('register', { ...enrollment, accountId: husband }), null);
  const attempts = await Promise.all([auth('register', enrollment), auth('register', enrollment)]);
  assert.equal(attempts.filter(Boolean).length, 1);
  assert.equal(await auth('claim', { claim }), null);
  const signIn = {
    credentialId: enrollment.credentialId,
    previousCounter: 0,
    counter: 0,
    session: digest(),
    expiresAt: enrollment.expiresAt,
  };
  assert.equal((await auth('login', signIn)).memberId, wife);
  const parallel = await Promise.all(
    [1, 2].map(() => auth('login', { ...signIn, counter: 1, session: digest() })),
  );
  assert.equal(parallel.filter(Boolean).length, 1);
  assert.equal((await auth('credential', signIn)).counter, 1);
  const nextSession = digest();
  assert.equal(
    (await auth('rotate', { session: signIn.session, nextSession })).accountId,
    principal.accountId,
  );
  assert.equal(await auth('session', { session: signIn.session }), null);
  assert.ok(await auth('logout', { session: enrollment.session }));
  assert.equal(await auth('session', { session: enrollment.session }), null);
  assert.equal((await auth('session', { session: nextSession })).memberId, wife);
  await assert.rejects(downgrade(), { code: '55000' });
  await owner.query('ROLLBACK');
  const member = await runtime.connect();
  try {
    await member.query('BEGIN');
    await member.query(
      "SELECT set_config('app.household_id',$1,true),set_config('app.member_id',$2,true)",
      [family, husband],
    );
    await member.query('SELECT pa_local_pilot_request_household_deletion($1)', [
      '00000000-0000-7000-8000-000000000094',
    ]);
    await member.query('COMMIT');
  } finally {
    member.release(true);
  }
  assert.equal(await auth('session', { session: nextSession }), null);
  assert.equal(await auth('credential', signIn), null);
}
