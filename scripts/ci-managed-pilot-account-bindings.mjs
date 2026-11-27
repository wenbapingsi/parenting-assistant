import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  applyLocalPilotSqlMigrations,
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  LocalPilotMigrationError,
  LocalPilotPrincipalTransactionPort,
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
  PgLocalPilotTurnRepository,
} from '@parenting-assistant/db';

const migrationName = '0023_local_pilot_member_accounts.up.sql';

// Only the platform-handoff CI fixture rewinds the populated schema through prior releases.
// Normal down refuses to discard account identifiers. Remove only this fixture's derived rows.
export async function rewindAccountFixture(owner) {
  await owner.query('BEGIN');
  try {
    const { rows } = await owner.query(
      "SELECT current_database()='j1h_pilot' AND current_user='j1h_migrator' AS fixture",
    );
    assert.equal(rows[0].fixture, true);
    await owner.query('ALTER TABLE local_pilot_accounts NO FORCE ROW LEVEL SECURITY');
    assert.equal(
      (
        await owner.query(
          "SELECT FROM local_pilot_accounts WHERE status NOT IN ('pending','disabled') OR auth_version > 2",
        )
      ).rowCount,
      0,
    );
    await owner.query('DELETE FROM local_pilot_accounts');
    await owner.query('ALTER TABLE local_pilot_accounts FORCE ROW LEVEL SECURITY');
    await owner.query('COMMIT');
  } catch (error) {
    await owner.query('ROLLBACK');
    throw error;
  }
}

async function readBindings(owner) {
  await owner.query('BEGIN');
  try {
    await owner.query('ALTER TABLE local_pilot_accounts NO FORCE ROW LEVEL SECURITY');
    return (
      await owner.query(
        'SELECT account_id, household_id, member_id, status, auth_version FROM local_pilot_accounts ORDER BY household_id, member_id',
      )
    ).rows;
  } finally {
    await owner.query('ROLLBACK');
  }
}

export async function verifyRevocationPreservesBindings(owner, memberId, changeRoles) {
  const before = await readBindings(owner);
  const revoked = before.find((b) => b.member_id === memberId);
  assert.equal(revoked.status, 'pending');
  await changeRoles();
  assert.deepEqual(
    await readBindings(owner),
    before.map((b) =>
      b.member_id === memberId ? { ...b, status: 'disabled', auth_version: b.auth_version + 1 } : b,
    ),
  );
}

// Exercise the actual migration/transaction code, with one database error immediately before
// its ledger INSERT. All preceding DDL, the backfill and changes to FORCE RLS must roll back.
async function interruptLedgerWrite(migrationPool, coordinates) {
  let interrupted = false;
  const failing = {
    async connect() {
      const connection = await migrationPool.connect();
      return {
        async query(sql, args) {
          if (
            sql.trimStart().startsWith('INSERT INTO schema_migrations') &&
            args[0] === migrationName
          ) {
            interrupted = true;
            await connection.query('SELECT 1/0');
          }
          return connection.query(sql, args);
        },
        release: (error) => connection.release(error),
      };
    },
  };
  await assert.rejects(
    applyLocalPilotSqlMigrations(failing, coordinates),
    LocalPilotMigrationError,
  );
  assert.equal(interrupted, true);
}

export async function verifyAccountUpgrade({
  owner,
  runtime,
  runtimePool,
  migrationPool,
  active,
  stopped,
  coordinates,
  snapshotAuthority,
  downgrade,
  migrate,
}) {
  const port = new LocalPilotPrincipalTransactionPort(
    new PgIsolatedPrincipalTransactionPort(runtimePool),
    coordinates,
  );
  const turns = new PgLocalPilotTurnRepository({
    transactionPort: port,
    fieldProtector: new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'j1-account',
      fingerprintKeyId: 'j1-account',
      keys: [{ keyId: 'j1-account', masterKey: Buffer.alloc(32, 52) }],
    }),
    replyPolicy: {
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async () => 'Synthetic J1 reply',
    },
  });
  const people = [
    {
      principal: { householdId: active.household, memberId: active.husband },
      requestId: '00000000-0000-7000-8000-000000000101',
      request: 'Synthetic first private question',
    },
    {
      principal: { householdId: active.household, memberId: active.wife },
      requestId: '00000000-0000-7000-8000-000000000102',
      request: 'Synthetic second private question',
    },
  ];
  for (const person of people) await turns.store(person);
  const privateHistory = async ({ principal }) => {
    const conversations = await turns.listConversations({ principal, limit: 10 });
    assert.equal(conversations.length, 1);
    const conversationId = conversations[0].conversationId;
    return {
      conversations,
      messages: await turns.listConversationTurns({ principal, conversationId, limit: 10 }),
      encrypted: await port.withPrincipalTransaction(
        principal,
        async (tx) =>
          (
            await tx.query(
              'SELECT request_ciphertext, reply_ciphertext FROM local_pilot_turns WHERE conversation_id=$1',
              [conversationId],
            )
          ).rows,
      ),
    };
  };
  const histories = await Promise.all(people.map(privateHistory));
  for (const [index, history] of histories.entries()) {
    assert.deepEqual(
      history.messages.map((m) => [m.requestId, m.memberId, m.request]),
      [[people[index].requestId, people[index].principal.memberId, people[index].request]],
    );
    assert.equal(history.encrypted.length, 1);
  }

  const before = await snapshotAuthority();
  const ledger = 'SELECT name, checksum, applied_at FROM schema_migrations ORDER BY name';
  const previousLedger = (await owner.query(ledger)).rows;
  assert.equal(previousLedger.length, 22);
  await interruptLedgerWrite(migrationPool, coordinates);
  assert.deepEqual((await owner.query(ledger)).rows, previousLedger);
  assert.equal(
    (await owner.query("SELECT to_regclass('local_pilot_accounts') IS NULL AS absent")).rows[0]
      .absent,
    true,
  );
  assert.deepEqual(
    (
      await owner.query(
        "SELECT relforcerowsecurity FROM pg_class WHERE oid IN ('local_pilot_members'::regclass,'local_pilot_households'::regclass)",
      )
    ).rows,
    [{ relforcerowsecurity: true }, { relforcerowsecurity: true }],
  );
  assert.deepEqual(await snapshotAuthority(), before);

  migrate(5);
  const upgradedLedger = (await owner.query(ledger)).rows;
  assert.deepEqual(upgradedLedger.slice(0, 22), previousLedger);
  assert.equal(upgradedLedger[22].name, migrationName);
  const bindings = await readBindings(owner);
  assert.equal(bindings.length, before.members.length);
  assert.equal(new Set(bindings.map((b) => b.account_id)).size, before.members.length);
  const revoked = '00000000-0000-7000-8000-000000000051';
  const expected = [
    [active.household, active.husband, 'pending'],
    [active.household, active.wife, 'pending'],
    [active.household, revoked, 'disabled'],
    [stopped.household, stopped.husband, 'disabled'],
    [stopped.household, stopped.wife, 'disabled'],
  ];
  assert.deepEqual(
    bindings.map((b) => [b.household_id, b.member_id, b.status]),
    expected,
  );
  for (const binding of bindings) {
    assert.match(
      binding.account_id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    assert.equal(binding.auth_version, 1);
  }
  await assert.rejects(runtime.query('SELECT account_id FROM local_pilot_accounts'), {
    code: '42501',
  });
  await assert.rejects(runtime.query("UPDATE local_pilot_accounts SET status='active'"), {
    code: '42501',
  });
  await downgrade(upgradedLedger.at(-1).name);
  await downgrade(upgradedLedger.at(-2).name);
  await downgrade(upgradedLedger.at(-3).name);
  await downgrade(upgradedLedger.at(-4).name);
  try {
    await assert.rejects(downgrade(migrationName), {
      code: '55000',
      message: 'existing account bindings must be preserved',
    });
  } finally {
    await owner.query('ROLLBACK');
  }
  assert.deepEqual(await readBindings(owner), bindings);
  assert.deepEqual((await owner.query(ledger)).rows, upgradedLedger.slice(0, -4));
  migrate(4);
  migrate(0);
  assert.deepEqual(await readBindings(owner), bindings);
  assert.deepEqual(await snapshotAuthority(), before);
  assert.deepEqual(await Promise.all(people.map(privateHistory)), histories);
  for (const [index, { principal }] of people.entries()) {
    const conversationId = histories[1 - index].conversations[0].conversationId;
    const crossed = { householdId: stopped.household, memberId: principal.memberId };
    assert.equal(await turns.getConversation({ principal, conversationId }), undefined);
    assert.deepEqual(
      await turns.listConversationTurns({ principal, conversationId, limit: 10 }),
      [],
    );
    assert.deepEqual(await turns.listConversations({ principal: crossed, limit: 10 }), []);
  }
}
