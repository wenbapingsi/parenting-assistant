import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';

export async function verifyWebAccountRecovery({ owner, issuerPool, runtime, downgrade }) {
  const householdId = '00000000-0000-7000-8000-000000001100';
  const wife = '00000000-0000-7000-8000-000000001101';
  const husband = '00000000-0000-7000-8000-000000001102';
  const digest = () => randomBytes(32).toString('hex');
  const credential = () => randomBytes(32).toString('base64url');
  const future = (ms) => new Date(Date.now() + ms).toISOString();
  const auth = async (action, args) =>
    (await runtime.query('SELECT pa_local_pilot_web_passkey($1,$2) AS result', [action, args]))
      .rows[0].result;
  const recovery = async (action, args) =>
    (await runtime.query('SELECT pa_local_pilot_web_recovery($1,$2) AS result', [action, args]))
      .rows[0].result;
  await owner.query('INSERT INTO local_pilot_households(id) VALUES ($1)', [householdId]);
  await owner.query(
    `INSERT INTO local_pilot_members(household_id,id,relationship,role,system_admin)
     VALUES ($1,$2,'wife','primary_guardian',false),($1,$3,'husband','co_guardian',true)`,
    [householdId, wife, husband],
  );

  async function enroll(memberId) {
    const claim = digest();
    await issuerPool.query('SELECT pa_local_pilot_manage_account_claim($1,$2,$3,$4)', [
      householdId,
      memberId,
      'issue',
      Buffer.from(claim, 'hex'),
    ]);
    const { accountId } = await auth('claim', { claim });
    const args = {
      accountId,
      claim,
      credentialId: credential(),
      publicKey: credential(),
      recovery: digest(),
      counter: 0,
      session: digest(),
      expiresAt: future(600_000),
    };
    assert.equal((await auth('register', args)).memberId, memberId);
    return args;
  }
  const old = await enroll(wife);
  const other = await enroll(husband);
  const session2 = digest();
  assert.equal(
    (await auth('login', { ...old, previousCounter: 0, session: session2 })).memberId,
    wife,
  );
  const next = {
    accountId: old.accountId,
    previousRecovery: old.recovery,
    recovery: digest(),
    session: digest(),
    credentialId: credential(),
    publicKey: credential(),
    counter: 0,
    expiresAt: future(600_000),
    recoveryExpiresAt: future(90_000),
  };
  assert.equal(await recovery('recovery', { recovery: digest() }), null);
  assert.equal((await recovery('recovery', { recovery: old.recovery })).memberId, wife);
  assert.equal(await recovery('recover', { ...next, accountId: other.accountId }), null);
  assert.equal(await recovery('recover', { ...next, recoveryExpiresAt: future(-1000) }), null);
  assert.equal(await recovery('recover', { ...next, credentialId: other.credentialId }), null);
  assert.equal((await auth('session', old)).memberId, wife);

  const requests = [
    next,
    { ...next, recovery: digest(), session: digest(), credentialId: credential() },
  ];
  const results = await Promise.all(requests.map((args) => recovery('recover', args)));
  assert.equal(results.filter(Boolean).length, 1);
  const winner = requests[results.findIndex(Boolean)];
  for (const [field, expected] of Object.entries({
    accountId: old.accountId,
    householdId,
    memberId: wife,
  })) {
    assert.equal(results.find(Boolean)[field], expected);
  }
  assert.equal(await recovery('recovery', { recovery: old.recovery }), null);
  assert.equal(await recovery('recover', next), null);
  assert.equal(await auth('credential', old), null);
  assert.equal(await auth('login', { ...old, previousCounter: 0, session: digest() }), null);
  assert.equal(await auth('session', old), null);
  assert.equal(await auth('rotate', { session: session2, nextSession: digest() }), null);
  assert.equal((await auth('session', winner)).memberId, wife);
  assert.equal((await auth('credential', winner)).accountId, old.accountId);
  assert.equal((await recovery('recovery', { recovery: winner.recovery })).memberId, wife);
  assert.equal((await auth('session', other)).memberId, husband);
  assert.equal((await recovery('recovery', { recovery: other.recovery })).memberId, husband);
  const stillSignedIn = digest();
  assert.equal(
    (await auth('login', { ...winner, previousCounter: 0, session: stillSignedIn })).memberId,
    wife,
  );
  const current = await recovery('replacement', { session: winner.session });
  assert.equal(current.credentialId, winner.credentialId);
  const replacement = {
    ...current,
    session: winner.session,
    previousCounter: current.counter,
    counter: 0,
    recovery: digest(),
    recoveryExpiresAt: future(90_000),
  };
  assert.equal(await recovery('replacement', { session: session2 }), null);
  assert.equal(await recovery('replaceRecovery', { ...replacement, session: other.session }), null);
  assert.equal(
    await recovery('replaceRecovery', { ...replacement, recoveryExpiresAt: future(-1000) }),
    null,
  );
  assert.ok(await recovery('replaceRecovery', replacement));
  assert.equal(await recovery('replaceRecovery', { ...replacement, recovery: digest() }), null);
  assert.equal(await recovery('recover', { ...next, previousRecovery: winner.recovery }), null);
  assert.equal(await recovery('recovery', { recovery: winner.recovery }), null);
  assert.equal(
    (await recovery('recovery', { recovery: replacement.recovery })).accountId,
    old.accountId,
  );
  assert.equal((await auth('session', winner)).memberId, wife);
  assert.equal((await auth('session', { session: stillSignedIn })).memberId, wife);
  assert.equal((await auth('session', other)).memberId, husband);
  await assert.rejects(downgrade(), { code: '55000' });
  await owner.query('ROLLBACK');

  const connection = await runtime.connect();
  try {
    await connection.query('BEGIN');
    await connection.query(
      "SELECT set_config('app.household_id',$1,true),set_config('app.member_id',$2,true)",
      [householdId, husband],
    );
    await connection.query('SELECT pa_local_pilot_request_household_deletion($1)', [
      '00000000-0000-7000-8000-000000001103',
    ]);
    await connection.query('COMMIT');
  } finally {
    connection.release(true);
  }
  assert.equal(await recovery('recovery', { recovery: replacement.recovery }), null);
  assert.equal(
    await recovery('recover', { ...next, previousRecovery: replacement.recovery }),
    null,
  );
}
