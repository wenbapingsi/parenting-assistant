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
external effect. Such effects must create another outbox event.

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
ID-only queue jobs, consumer rollback, and up/down object symmetry. Static checks do not constitute
PostgreSQL parsing or execution.

For real syntax and constraint execution, point the optional integration test at a disposable
PostgreSQL database:

```sh
PA_DB_MIGRATION_TEST_URL=postgresql://... npm test --workspace @parenting-assistant/db
```

The tests create cryptographically random isolated schemas. They execute both migrations, prove UUIDv4
and cross-household references are rejected, and exercise transaction rollback, enqueue deduplication,
queue isolation, expired-lease recovery, retry exhaustion, permanent failure, idempotent consumption,
and consumer rollback. They then apply down migrations, verify no migrated objects remain, and remove
only those isolated schemas.

This package does not provide a Redis/BullMQ adapter, production database role/RLS policy, queue
metrics/dashboard, or the remaining plan/reminder/consent schema. Those are separate implementation
gaps and must not be inferred from the outbox foundation.
