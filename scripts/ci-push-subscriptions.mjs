// Synthetic account/installation enrollments in their own, freshly migrated PostgreSQL 17 database.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  NodeAes256GcmKeyringFieldProtector,
  PgTransactionPort,
  withPrincipalTransaction,
} from '@parenting-assistant/db';
import { PgBackgroundJobQueue } from '@parenting-assistant/db/background-jobs';
import { parsePaf2Keyring } from '@parenting-assistant/config';
import { applyLocalPilotPurgeWatermark } from '@parenting-assistant/db/local-pilot-purge';
import { PushSubscriptions, pushTokenContext } from '@parenting-assistant/db/push-subscriptions';
import { makeConfirmedUpload, one, seal, version7 } from './fixtures/confirmed-review-upload.mjs';

import { verifyUpgradeDispatch, verifyPushDelivery } from './ci-push-delivery.mjs';
import { assertDispatchDowngradeRefused } from './fixtures/rewind-push-subscriptions.mjs';

const kind = 'report_review_push';
const channel = { environment: 'sandbox', topic: 'test.family.reminder' };
const hex = () => randomBytes(32).toString('hex');
const credential = () => randomBytes(20).toString('base64url');
const expiry = (ms) => new Date(Date.now() + ms).toISOString();
const jobs = (db, id) =>
  db
    .query(
      'SELECT household_id,member_id,source_version,target_id,status,attempt FROM local_pilot_jobs WHERE kind=$1 AND source_id=$2 ORDER BY target_id',
      [kind, id],
    )
    .then((r) => r.rows);

async function registerAccount(runtime, code) {
  const claim = createHash('sha256').update(code).digest('hex');
  const passkey = (op, input) =>
    one(runtime, 'SELECT pa_local_pilot_web_passkey($1,$2) AS value', [op, input]);
  const account = await passkey('claim', { claim });
  const binding = {
    claim,
    accountId: account.accountId,
    credentialId: credential(),
    publicKey: credential(),
    recovery: hex(),
    session: hex(),
    counter: 0,
    expiresAt: expiry(300_000),
  };
  assert.equal((await passkey('register', binding)).accountId, account.accountId);
  return { installation: { ...account, installationId: randomUUID() }, binding };
}

async function verifyAccountRecovery(runtime, service, account, activeBinding) {
  const { installation, binding } = account;
  const replace = await one(
    runtime,
    "SELECT pa_local_pilot_web_recovery('replacement',$1) AS value",
    [{ session: binding.session }],
  );
  const recovery = hex();
  assert.ok(
    await one(runtime, "SELECT pa_local_pilot_web_recovery('replaceRecovery',$1) AS value", [
      {
        ...binding,
        recovery,
        generation: replace.generation,
        previousCounter: replace.counter,
        recoveryExpiresAt: expiry(60_000),
      },
    ]),
  );
  assert.deepEqual(await service.binding(installation), activeBinding);
  assert.ok(
    await one(runtime, "SELECT pa_local_pilot_web_recovery('recover',$1) AS value", [
      {
        ...binding,
        credentialId: credential(),
        publicKey: credential(),
        session: hex(),
        previousRecovery: recovery,
        recovery: hex(),
        recoveryExpiresAt: expiry(60_000),
      },
    ]),
  );
  assert.equal((await service.binding(installation)).active, false);
}

function reportFixture({ owner, inspect, runtime, worker, schema }, installation) {
  const queue = new PgBackgroundJobQueue(worker, schema, {
    householdId: installation.householdId,
    ...channel,
  });
  const as = (op) => withPrincipalTransaction(runtime, installation, op);
  const complete = async (documentType, outcome, targets, options = {}) => {
    const ticket = await makeConfirmedUpload(owner, as, documentType);
    const lease = await queue.claim(['report_upload_parse'], 15_000, 30_000);
    assert.equal(lease.id, ticket.confirmed.jobId);
    const args = [
      lease.id,
      lease.attempt,
      lease.leaseToken,
      lease.sourceVersion,
      1,
      outcome,
      outcome === 'matched' ? seal('PAF2') : null,
    ];
    const commitReview = async (rollback) => {
      const db = await owner.connect();
      try {
        await db.query('BEGIN');
        if (!options.off) await db.query("SET LOCAL app.report_review_push_enqueue = 'on'");
        const accepted = await one(
          db,
          'SELECT pa_review_complete($1,$2,$3,$4,$5,$6,$7) AS value',
          args,
        );
        await db.query(rollback ? 'ROLLBACK' : 'COMMIT');
        return accepted;
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      } finally {
        db.release();
      }
    };
    if (options.rollback) {
      assert.equal(await commitReview(true), true);
      assert.deepEqual(await jobs(inspect, ticket.id), []);
      assert.equal(
        (await as((tx) => one(tx, 'SELECT pa_review_read($1) AS value', [ticket.id]))).outcome,
        null,
      );
    }
    if (options.concurrent) {
      const pair = await Promise.all([commitReview(false), commitReview(false)]);
      assert.deepEqual(pair.sort(), [false, true]);
    } else assert.equal(await commitReview(false), true);
    assert.equal(await commitReview(false), false);
    const view = await as((tx) => one(tx, 'SELECT pa_review_read($1) AS value', [ticket.id]));
    assert.equal(view.outcome, outcome);
    assert.deepEqual(
      await jobs(inspect, ticket.id),
      [...targets].sort().map((target_id) => ({
        household_id: installation.householdId,
        member_id: installation.memberId,
        source_version: view.reviewVersion,
        target_id,
        status: 'queued',
        attempt: 0,
      })),
    );
    return ticket.id;
  };
  return { as, complete, queue };
}

// Two synthetic installations span the old backup and the independently retained final cutoff.
export async function seedTransferSubscriptions(service, inspect, householdId, memberId) {
  const accountId = await one(
    inspect,
    "SELECT account_id AS value FROM local_pilot_accounts WHERE household_id=$1 AND member_id=$2 AND status='active'",
    [householdId, memberId],
  );
  const install = async () => {
    const installation = { householdId, memberId, accountId, installationId: randomUUID() };
    const binding = await service.register(installation, {
      consent: true,
      deviceToken: hex(),
      expectedGeneration: null,
    });
    return { installation, generation: binding.generation };
  };
  return { rotating: await install(), withdrawing: await install() };
}

export async function changeTransferSubscriptions(service, { rotating, withdrawing }) {
  const token = hex();
  const active = await service.register(rotating.installation, {
    consent: true,
    deviceToken: token,
    expectedGeneration: rotating.generation,
  });
  const inactive = await service.withdraw(withdrawing.installation, withdrawing.generation);
  return { active, inactive, tokenDigest: createHash('sha256').update(token).digest('hex') };
}

export async function withTransferSubscriptions(owner, keyring, operation) {
  const protector = new NodeAes256GcmKeyringFieldProtector(parsePaf2Keyring(keyring));
  try {
    return await operation(
      new PushSubscriptions(new PgTransactionPort(owner), protector, channel),
      protector,
    );
  } finally {
    protector.dispose();
  }
}

export async function verifyRestoredSubscriptions(
  db,
  service,
  protector,
  { rotating, withdrawing },
  final,
) {
  assert.deepEqual(await service.binding(rotating.installation), final.active);
  assert.deepEqual(await service.binding(withdrawing.installation), final.inactive);
  const active = await one(
    db,
    'SELECT token_ciphertext AS value FROM local_pilot_push_subscriptions WHERE generation=$1',
    [final.active.generation],
  );
  const recovered = await protector.revealString(
    active,
    pushTokenContext(rotating.installation, channel, final.active.generation),
  );
  assert.equal(createHash('sha256').update(recovered).digest('hex'), final.tokenDigest);
  const erased = await one(
    db,
    `SELECT count(*)::int AS value FROM local_pilot_push_subscriptions
    WHERE generation=ANY($1::uuid[]) AND disabled_at IS NOT NULL AND token_ciphertext IS NULL AND token_fingerprint IS NULL`,
    [[rotating.generation, withdrawing.generation, final.inactive.generation]],
  );
  assert.equal(erased, 3);
}

export async function verifyPushSubscriptions({
  schema,
  claims,
  coordinates,
  pool,
  dispatchUpgrade,
}) {
  const owner = pool('migrator'),
    issuer = pool('issuer'),
    inspect = pool('inspect'),
    runtime = pool('runtime'),
    worker = pool('worker'),
    maintenance = pool('maintenance');
  const protector = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'sender',
    fingerprintKeyId: 'fingerprint',
    keys: ['sender', 'fingerprint'].map((keyId) => ({ keyId, masterKey: randomBytes(32) })),
  });
  try {
    await dispatchUpgrade.rewind();
    const service = new PushSubscriptions(new PgTransactionPort(owner), protector, channel);
    const register = (identity, deviceToken, expectedGeneration = null) =>
      service.register(identity, { consent: true, deviceToken, expectedGeneration });
    const wife = await registerAccount(runtime, claims.wife);
    const husband = await registerAccount(runtime, claims.husband);
    const primary = wife.installation,
      secondary = { ...primary, installationId: randomUUID() };
    const address = hex();
    const { complete, as, queue } = reportFixture(
      { owner, inspect, runtime, worker, schema },
      primary,
    );
    const legacy = await complete('asq3_report', 'no_fields', []);
    const other = await register(husband.installation, hex());
    await complete('child_health_exam', 'type_mismatch', []);
    const [first, replay] = await Promise.all([
      register(primary, address),
      register(primary, address),
    ]);
    assert.deepEqual(first, replay);
    assert.equal(first.active, true);
    const second = await register(secondary, hex());
    assert.notEqual(first.generation, second.generation);
    assert.deepEqual(await jobs(inspect, legacy), []);
    await assert.rejects(
      register({ ...husband.installation, installationId: randomUUID() }, address),
      /PUSH_SUBSCRIPTION_UNAVAILABLE/u,
    );
    for (const fake of [
      { ...primary, accountId: husband.installation.accountId },
      { ...primary, householdId: version7() },
    ]) {
      assert.equal(await service.binding(fake), null);
      await assert.rejects(register(fake, hex()), /PUSH_SUBSCRIPTION_UNAVAILABLE/u);
    }
    // The real application logins cannot inspect or enroll other people's addresses.
    for (const ordinary of [runtime, worker]) {
      await assert.rejects(
        ordinary.query('SELECT token_ciphertext FROM local_pilot_push_subscriptions'),
        { code: '42501' },
      );
      await assert.rejects(
        ordinary.query('SELECT pa_push_binding($1,$2,$3,$4,$5,$6)', [
          primary.householdId,
          primary.memberId,
          primary.accountId,
          primary.installationId,
          channel.environment,
          channel.topic,
        ]),
        { code: '42501' },
      );
    }
    const ciphertext = await one(
      inspect,
      'SELECT token_ciphertext AS value FROM local_pilot_push_subscriptions WHERE generation=$1',
      [first.generation],
    );
    assert.equal(ciphertext.subarray(0, 4).toString(), 'PAF2');
    assert.equal(
      await protector.revealString(
        ciphertext,
        pushTokenContext(primary, channel, first.generation),
      ),
      address,
    );
    await assert.rejects(
      protector.revealString(ciphertext, pushTokenContext(secondary, channel, first.generation)),
    );

    await complete('asq3_report', 'matched', [], { off: true });
    const receipts = [];
    for (const type of ['asq3_report', 'child_health_exam']) {
      for (const outcome of ['matched', 'no_fields', 'type_mismatch']) {
        receipts.push(
          await complete(type, outcome, [first.generation, second.generation], {
            rollback: !receipts.length,
            concurrent: !receipts.length,
          }),
        );
      }
    }
    await assert.rejects(
      as((tx) =>
        tx.query('SELECT pa_job_enqueue($1,$2,2,$3,$4)', [
          kind,
          receipts[0],
          randomUUID(),
          first.generation,
        ]),
      ),
      { code: '22023' },
    );
    assert.equal(await one(worker, 'SELECT pa_job_claim($1,5000,10000) AS value', [[kind]]), null);
    assert.equal(
      await one(
        inspect,
        'SELECT count(*)::int AS value FROM local_pilot_job_attempts a JOIN local_pilot_jobs j ON j.id=a.job_id WHERE j.kind=$1',
        [kind],
      ),
      0,
    );
    await dispatchUpgrade.upgrade();
    const upgradedReceipt = await verifyUpgradeDispatch(
      owner,
      protector,
      primary.householdId,
      queue,
      receipts,
    );
    // Filing and cancellation cut off their queued reminders, independently of the other receipts.
    const filed = await as((tx) =>
      one(tx, 'SELECT pa_review_file($1,2,true,$2,$3) AS value', [
        receipts[0],
        hex(),
        seal('PAF2'),
      ]),
    );
    assert.equal(filed.status, 'filed');
    await as((tx) => tx.query('SELECT pa_upload_cancel($1)', [receipts[1]]));
    await inspect.query(
      "UPDATE local_pilot_report_uploads SET review_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [receipts[2]],
    );
    await maintenance.query('SELECT pa_upload_expire(128)');
    for (const rid of receipts.slice(0, 3))
      assert.deepEqual(
        (await jobs(inspect, rid)).map((x) => x.status).sort(),
        rid === upgradedReceipt ? ['failed', 'succeeded'] : ['failed', 'failed'],
      );

    const rotated = await register(primary, hex(), first.generation);
    await assert.rejects(
      service.withdraw(primary, first.generation),
      /PUSH_SUBSCRIPTION_UNAVAILABLE/u,
    );
    const revoked = await service.withdraw(secondary, second.generation);
    assert.equal(revoked.active, false);
    await assert.rejects(register(secondary, hex()), /PUSH_SUBSCRIPTION_UNAVAILABLE/u);
    const reenabled = await register(secondary, hex(), revoked.generation);
    assert.deepEqual(
      (await jobs(inspect, receipts[3])).map((x) => x.status),
      ['failed', 'failed'],
    );
    assert.equal(
      await one(
        inspect,
        'SELECT count(*)::int AS value FROM local_pilot_push_subscriptions WHERE generation=ANY($1::uuid[]) AND (token_ciphertext IS NOT NULL OR token_fingerprint IS NOT NULL)',
        [[first.generation, second.generation]],
      ),
      0,
    );
    const fresh = await complete('asq3_report', 'no_fields', [
      rotated.generation,
      reenabled.generation,
    ]);
    await verifyAccountRecovery(runtime, service, wife, rotated);
    await assert.rejects(
      register(primary, hex(), rotated.generation),
      /PUSH_SUBSCRIPTION_UNAVAILABLE/u,
    );
    assert.deepEqual(
      (await jobs(inspect, fresh)).map((x) => x.status),
      ['failed', 'failed'],
    );
    assert.deepEqual(await service.binding(husband.installation), other);

    // Hold the member revocation in one real transaction: observe the trigger's result, then
    // roll it back so the restored-household purge can exercise its original active stop point.
    const stop = await inspect.connect();
    try {
      await stop.query('BEGIN');
      await stop.query(
        "UPDATE local_pilot_members SET status='revoked',revoked_at=clock_timestamp() WHERE id=$1",
        [husband.installation.memberId],
      );
      assert.equal(
        await one(
          stop,
          'SELECT token_ciphertext IS NULL AS value FROM local_pilot_push_subscriptions WHERE generation=$1',
          [other.generation],
        ),
        true,
      );
    } finally {
      await stop.query('ROLLBACK');
      stop.release();
    }
    const now = await one(
      maintenance,
      "SELECT date_trunc('milliseconds',clock_timestamp()) AS value",
    );
    const watermark = {
      householdId: husband.installation.householdId,
      requestedByMemberId: husband.installation.memberId,
      deletionRequestId: version7(),
      purgeRequestId: version7(),
      stopUseEpoch: 1,
      purgeEpoch: 1,
      watermarkSequence: 2,
      stoppedAt: now.toISOString(),
      purgedAt: now.toISOString(),
    };
    const purged = await applyLocalPilotPurgeWatermark(maintenance, coordinates, watermark);
    assert.equal(purged.status, 'active_payload_purged');
    assert.equal(
      await one(inspect, 'SELECT count(*)::int AS value FROM local_pilot_push_subscriptions'),
      0,
    );
    assert.equal(
      await one(inspect, 'SELECT count(*)::int AS value FROM local_pilot_jobs WHERE kind=$1', [
        kind,
      ]),
      0,
    );
    // The purge rehearsal requires one canonical household. Create two independent synthetic
    // households afterwards to verify that a review reaches only its own active installation.
    const households = [];
    for (let i = 0; i < 2; i++) {
      const h = version7(),
        m = version7(),
        code = hex();
      await inspect.query('INSERT INTO local_pilot_households(id) VALUES ($1)', [h]);
      await inspect.query(
        "INSERT INTO local_pilot_members(household_id,id,relationship,role,system_admin) VALUES($1,$2,'wife','primary_guardian',true)",
        [h, m],
      );
      await issuer.query("SELECT pa_local_pilot_manage_account_claim($1,$2,'issue',$3)", [
        h,
        m,
        createHash('sha256').update(code).digest(),
      ]);
      const { installation } = await registerAccount(runtime, code);
      households.push({ installation, subscription: await register(installation, hex()) });
    }
    const [local, foreign] = households;
    const foreignReports = reportFixture(
      { owner, inspect, runtime, worker, schema },
      foreign.installation,
    );
    await foreignReports.complete('child_health_exam', 'matched', [
      foreign.subscription.generation,
    ]);
    assert.equal(
      await service.binding({
        ...local.installation,
        householdId: foreign.installation.householdId,
      }),
      null,
    );
    await verifyPushDelivery({
      owner,
      inspect,
      worker,
      runtime,
      protector,
      service,
      installation: foreign.installation,
      binding: foreign.subscription,
      reports: foreignReports,
      downgrade: async () => {
        const db = await owner.connect();
        try {
          await assertDispatchDowngradeRefused(db, schema);
        } finally {
          db.release();
        }
      },
    });
    const otherChannel = new PushSubscriptions(new PgTransactionPort(owner), protector, {
      ...channel,
      topic: 'test.other.reminder',
    });
    const otherGeneration = (
      await otherChannel.register(foreign.installation, {
        consent: true,
        deviceToken: hex(),
        expectedGeneration: null,
      })
    ).generation;
    const isolated = await foreignReports.complete('child_health_exam', 'matched', [
      otherGeneration,
    ]);
    await foreignReports.queue.recover([kind]);
    assert.equal(await foreignReports.queue.claim([kind], 5000, 10000), null);
    const [untouched] = await jobs(inspect, isolated);
    assert.deepEqual(
      [untouched.status, untouched.attempt, untouched.target_id],
      ['queued', 0, otherGeneration],
    );
    process.stdout.write(
      'F9: historical queue upgrade, subscription authority, private Unix dispatch, mock receipts, retry fencing and ambiguous outcomes verified.\n',
    );
  } finally {
    protector.dispose();
    await Promise.all([owner, issuer, inspect, runtime, worker, maintenance].map((p) => p.end()));
  }
}
