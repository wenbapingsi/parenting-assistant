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

`NodeAes256GcmFieldProtector` remains the backward-compatible single-key profile. It writes and reads
the original `PAF1` envelope, whose byte layout, HKDF labels, context AAD, and 64-character keyed
fingerprint are unchanged. `PAF1` has no key ID and the class does not perform rotation.

`NodeAes256GcmKeyringFieldProtector` is the explicit rotation boundary. Its configuration names an
`activeKeyId`, one `fingerprintKeyId`, an optional single `paf1DecryptionKeyId`, and one to 32 distinct
canonical key entries. Key IDs are 1–31 lowercase ASCII characters matching
`[a-z][a-z0-9_-]*`; the 31-byte ceiling keeps every PAF2 envelope within the existing
plaintext-plus-64-byte storage contract. New ciphertext uses `PAF2`: the raw `PAF2` magic, key-ID length, and key-ID
bytes are stored before the nonce and are included verbatim in GCM AAD together with the existing
field context. Decryption resolves a `PAF2` key ID exactly and never tries other keys. A `PAF1`
envelope can be read only with the explicitly named legacy key. Unknown IDs, a missing legacy key,
duplicate IDs, duplicate master material, non-canonical IDs, context substitution, and purpose
substitution all fail closed with the fixed integrity/configuration errors. Base64url factories accept
only canonical unpadded 32-byte values and clear their decoded temporary buffers.

Encryption-key rotation and fingerprint-key migration are deliberately separate:

1. deploy the keyring with the current encryption key as active, the current key as
   `fingerprintKeyId`, and that same key as `paf1DecryptionKeyId`;
2. add a distinct new encryption key and make only it active, while retaining the old encryption key
   for PAF1/older PAF2 reads and keeping `fingerprintKeyId` unchanged;
3. re-encrypt stored fields through a separately reviewed, resumable workflow and prove no envelope
   still references a key before removing it.

Changing `fingerprintKeyId` online is prohibited. Fingerprints are unique locators and idempotency
coordinates across channel identities, callback receipts, invitation redemption, onboarding, and
outbound ledgers. This implementation computes exactly one fingerprint and never searches legacy
keys, so switching the fingerprint key without a coordinated database migration fails lookups closed
and can invalidate deduplication coordinates. A future fingerprint migration must pause or fence
affected writers, recompute every affected column from authorized plaintext, preserve uniqueness and
cross-table consistency, validate counts/collisions and outstanding work, and atomically coordinate
the database and runtime cutover. Multiple-key matching or opportunistic fallback is not an allowed
migration strategy.

Neither implementation is production approval. A deployment still needs managed key custody,
rotation authorization and audit, a passing runtime readiness probe, recovery evidence, and the
separate field inventory/RLS/security gates.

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

`PgTransactionPort.withHouseholdTransaction(householdId, operation, { signal })` is the typed
precondition for that future milestone. Before acquiring a connection it accepts only a canonical
lowercase UUIDv7 household ID. It then starts a transaction, immediately sets `app.household_id`
with the parameterized transaction-local form of `set_config`, and only then invokes `operation`
with the ordinary `Queryable`. Commit and rollback both discard the setting before the pooled
connection can be reused. The callback's `Queryable` capability is revoked as soon as the callback
settles or cancellation wins; retaining or returning it cannot query a later pooled transaction.
Returning while a started query is still unsettled fails the transaction and destroys that pooled
connection rather than racing COMMIT against unawaited work. A query that has already rejected also
prevents commit even if callback code caught or discarded its Promise, and the driver must return an
explicit `COMMIT` command outcome before the caller can observe success.
Callers must derive `householdId` from an authenticated principal or a
validated durable job; the custom setting is context propagation, not authentication. The legacy
`withTransaction(operation, signal)` contract remains unchanged for explicitly service-scoped work.

This API does not enable RLS, grant production roles, make an unscoped repository safe, or complete
household isolation. Policies, role-separated connection pools, global credential/address resolver
boundaries, and live negative tests under non-owner roles must land and pass before RLS is enabled.

`assertDatabaseRuntimeRoleBaseline` is the fail-closed startup prerequisite for those future role
grants and policies. A runtime must declare exactly one fixed duty:
`tenant_runtime`, `ingress_runtime`, `worker_runtime`, `security_recorder`, or `operator`. The check
requires both the session and current PostgreSQL role to match that declaration and rejects every
additional membership or `SET ROLE` target, including PostgreSQL predefined `pg_*` roles. It also
rejects superuser, `BYPASSRLS`, role/database creation, and replication attributes; database,
schema, relation, sequence, view, materialized-view, foreign-table, or routine ownership; database
`CREATE`/`TEMP`, schema `CREATE`, role admin options, and parameter ACLs. Configuration coordinates
are canonical and are sent only as SQL parameters. Catalog, driver, and configuration failures
share one payload-free readiness error.

This baseline does not create cloud roles, grant or revoke table privileges, enable/force RLS, prove
that a duty has only its intended statements, or validate an RLS policy matrix. It is a prerequisite
for migration `0010` and its real non-owner role negative tests, not evidence that either exists or
has passed. Role bootstrap remains an explicitly managed infrastructure operation because many
hosted PostgreSQL environments do not grant application migrations `CREATEROLE`.

## Migration verification

Deployable runtimes use the managed migration API rather than submitting every file on each boot:

```ts
const applied = await applySqlMigrations(pool, migrationDirectory);
const status = await getSqlMigrationStatus(pool, migrationDirectory);
```

Both calls acquire a session-scoped PostgreSQL advisory lock. The runner accepts only a contiguous
`0001_...up.sql` sequence, records the SHA-256 of the complete reviewed file in
`schema_migrations`, requires applied rows to be an exact repository prefix, and rejects removed or
changed applied files. It strips the reviewed outer transaction boundary and commits each migration
body and its ledger row atomically. Additional top-level transaction-control statements in a body
are rejected. There is intentionally no automatic down, drop, or clear operation.

`seedLocalDurableSyntheticProfile` is the separate, versioned local-development seed boundary. A
caller supplies the public descriptor from `@parenting-assistant/testkit`, a transaction port, and a
field protector. The first run requires a fully migrated empty foundation; subsequent runs decrypt
the marker canary and verify the fixed household, father, mother, child, and two mock-channel
bindings. A wrong field key, unknown marker, altered seed row, or extra household fails closed. Its
`local_durable_synthetic_marker` table is runtime seed state and is never represented as a schema
migration. This API is only for the explicit local synthetic profile and is not a production seeder.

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
