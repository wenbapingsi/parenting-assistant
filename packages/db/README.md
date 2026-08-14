# Database package

The first migration establishes the trusted-text persistence boundary. Every public/internal opaque
identifier is supplied by application code as a canonical UUIDv7. PostgreSQL has no UUID default in
the schema and validates the UUID version and RFC 9562 variant bits with `pa_is_uuid_v7`.

The second migration hardens `outbox_events` into the PostgreSQL transactional-outbox source of
truth. It provides:

- household-scoped idempotency keys and canonical SHA-256 payload fingerprints;
- household- and queue-class-specific claiming with `FOR UPDATE SKIP LOCKED`;
- fenced, expiring worker leases and crash recovery;
- a per-row attempt budget, exponential retry scheduling, separate `dead` and
  `failed_permanent` states, and payload-free operator summaries;
- household-bound consumer receipts that commit in the same transaction as consumer database
  effects.

Queue jobs contain only `householdId` and `outboxEventId`; the JSON event payload never enters the
queue. The outbox ID is also the queue job ID. If a worker publishes successfully and crashes before
the database acknowledgement, lease recovery publishes that same ID again and the queue adapter
must report it as a duplicate.

Domain writes and event insertion are atomic only when the repository is bound to the transaction
client:

```ts
await transactions.withTransaction(async (transaction) => {
  await domainRepository.write(transaction, command);
  await new OutboxRepository(transaction).enqueue(event);
});
```

`IdempotentOutboxConsumer` similarly inserts its receipt before invoking the handler, in one
transaction. Its handler must use the supplied SQL client and must not perform a non-idempotent
external effect. Such effects must create another outbox event. Migration `0006` adds a separate
household/event/consumer-scoped failure state. It stores only an allowlisted machine code, bounded
attempt counters, terminal state, and timestamps. The recorder locks the outbox row, then checks the
receipt in a later READ COMMITTED statement before writing; a committed receipt wins and stale
failure state is removed. Successful and duplicate consumption remove the same failure row inside
the receipt transaction.

Terminal consumer failures do not change an outbox event into an unconsumable publication state.
The published-row reconciler excludes the terminal consumer/route, while operator inspection uses
`OutboxConsumerFailureRepository.listOperatorFailures(householdId)`. Repair keeps the stable outbox
ID: fix the dependency or event-specific cause, clear the terminal state under the outbox-row lock,
and retry/remove-and-recreate the retained BullMQ job with that same ID. If Redis no longer retains
the job, the published-but-unconsumed reconciler can recreate it. Downgrade from `0006` refuses to
drop a non-empty failure table under an access-exclusive lock.

Downgrade from `0005` is likewise an offline/operator operation, not a rolling downgrade. It takes
an access-exclusive outbox lock and refuses with SQLSTATE `55000` while any acknowledgement-uncertain
row, used reconciliation budget/timestamp, or missing-receipt marker remains; the older schema has
no lossless representation for that operator state.

The third migration persists the household-governance domain port: one-time initialization,
memberships and channel bindings, invitations and redemption receipts, login handoffs, management
sessions, and minimal audit records. Membership revocation triggers binding, handoff, and session
revocation inside the same PostgreSQL transaction. Repository updates retain explicit household
scope and optimistic version predicates. Authorization reads take row locks in a consistent
membership, binding, credential order so invitation/handoff consumption and session logout/revocation
are linearized.

`PgHouseholdGovernanceRepository` requires an injected `FieldProtector`. The port requires
context-bound field protection and a deterministic keyed fingerprint; an ordinary unkeyed digest is
not conforming, and injection alone is not production approval. Construction without a protector
fails closed. Account IDs, external user IDs, and the household-initialization payload fingerprint
are stored only as ciphertext. Binding ciphertext AAD includes the household, member, channel,
record, and field name; address lookups send only the non-sensitive channel plus a keyed fingerprint
to PostgreSQL.

`NodeAes256GcmFieldProtector` is a prototype single-key profile. Its envelope has no key ID or key
ring, and the class provides no online rotation or historical-key decryption path. A production
deployment therefore still needs separate security approval, managed key lifecycle/rotation design,
and a passing field-protection runtime readiness probe; merely configuring this class is insufficient.

Migration `0003` is bootstrap-only. Because `0001` lacks reliable relationship provenance and permits
legacy membership states that cannot be repaired without guessing, `0003` refuses every non-empty
household governance foundation. Existing installations must stage, validate, and explicitly protect
their data through a separately reviewed migration path.

Household isolation currently has two layers:

1. repositories require an explicit `household_id` scope;
2. composite foreign keys prevent a row scoped to household A from referencing household B's
   conversations, messages, outbound records, or memberships.

This is **not PostgreSQL row-level security (RLS)**. RLS policies and production role separation are
still a separate hardening milestone and must not be inferred from these constraints.

## Migration verification

`npm test --workspace @parenting-assistant/db` always runs repository/unit tests and static migration
contract checks. They verify the transaction envelope, UUIDv7 policy, required composite keys,
outbox schema/state constraints, claim fencing, bounded retry classification, crash recovery queries,
ID-only queue jobs, consumer rollback, durable consumer failure fencing, and fail-closed downgrade.
Static checks do not constitute PostgreSQL parsing or execution.

For real syntax and constraint execution, point the optional integration test at a disposable
PostgreSQL database:

```sh
PA_DB_MIGRATION_TEST_URL=postgresql://... npm test --workspace @parenting-assistant/db
```

The tests create cryptographically random isolated schemas. They execute the migrations, prove UUIDv4
and cross-household references are rejected, and exercise transaction rollback, enqueue deduplication,
queue isolation, expired-lease recovery, retry exhaustion, permanent failure, idempotent consumption,
consumer rollback, household initialization, invitation redemption, session creation, and immediate
credential invalidation after membership revocation. They then apply down migrations, verify no
migrated objects remain, and remove only those isolated schemas.

This package does not provide a Redis/BullMQ adapter, production database role/RLS policy, queue
metrics/dashboard, or the remaining plan/reminder/consent schema. Those are separate implementation
gaps and must not be inferred from the outbox foundation.
