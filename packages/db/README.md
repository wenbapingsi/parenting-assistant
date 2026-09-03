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

Household isolation currently has three pre-enforcement layers:

1. repositories require an explicit `household_id` scope;
2. composite foreign keys prevent a row scoped to household A from referencing household B's
   conversations, messages, outbound records, or memberships;
3. expand-only migration `0010` validates the two historical message/member foreign keys and
   installs a default-deny household helper plus 30 duty-bound policies covering 22 tenant and three
   service/global tables.

`0010` deliberately does **not** execute `ENABLE ROW LEVEL SECURITY` or `FORCE ROW LEVEL SECURITY`,
create roles, or grant privileges. Every policy is therefore inactive until a later reviewed enforce
checkpoint. Installing this expand migration is **not active PostgreSQL row-level security (RLS)**
and must not be treated as production role separation.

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

`PgTransactionPort.withPrincipalTransaction({ householdId, memberId }, operation, { signal })`
is the narrower context-propagation foundation for a future local-real API. It validates and copies
both IDs before pool acquisition, then sets transaction-local `app.household_id` and `app.member_id`
through two parameterized `set_config(..., true)` queries before invoking any caller business SQL.
It inherits the same cancellation, indeterminate-commit, pooled-connection destruction, and revoked
callback-capability lifecycle as `withTransaction`. Commit and rollback clear both settings before a
connection can be reused. This API is **not** an authentication or authorization boundary: the
caller must derive both IDs from an authenticated principal, and the business repository must lock
and revalidate its command-specific active household/member authority as the callback's first
business step. The settings neither prove membership nor activate RLS. No default composition uses
this API yet.

The idempotent outbox consumer, durable consumer-failure repository, governance transaction,
authenticated bound ingress path, deterministic reply writer, and bound delivery repository now
establish or inherit this household scope before tenant business SQL. Mixed governance and ingress
paths still perform a minimal global locator read before setting scope and authoritatively re-reading
the tenant row. Those locators work in the current owner/synthetic environment but are not an RLS
bypass: they must move behind separately credentialed, minimum-projection service locators before
enforcement.

This API and `0010` do not grant production roles, make remaining unscoped repositories safe, or
complete household isolation. Externally managed roles, exact table/function ACLs, role-separated
connection pools, service-wide worker procedures, remaining repository migration, and live negative
tests under non-owner roles must land and pass before RLS is enabled.

The enforce checkpoint must also prove PostgreSQL command semantics, not merely table visibility.
`SELECT ... FOR UPDATE` needs an UPDATE privilege even though SELECT policy controls row visibility;
granting that privilege beside a broad `FOR ALL` policy can accidentally authorize a real mutation.
The final matrix must therefore use command-specific policies/column ACLs or a narrowly owned lock
procedure, and negative-test direct UPDATE. A `SECURITY DEFINER` function does not automatically
bypass `FORCE ROW LEVEL SECURITY`; its owner/policy model must be explicit and tested rather than
assuming table-owner bypass.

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

This baseline does not create cloud roles, grant or revoke application-table privileges,
enable/force application RLS, or prove that a duty has only its intended statements. Migration
`0010` supplies a statically tested **inactive** policy matrix plus an optional live PostgreSQL
install/down/`55000` suite; that live suite passed locally on 2026-08-24. The isolated
[`RLS_ENFORCEMENT_CHECKPOINT.md`](RLS_ENFORCEMENT_CHECKPOINT.md) proof now exercises one canonical
direct-`household_id` table under a real non-owner session identity with `FORCE RLS`, including
missing-scope and cross-household CRUD denial. It is deliberately not the application-wide grant
matrix, role-separated pool, member-private policy, or enforce migration. Role bootstrap remains an
explicitly managed infrastructure operation because
many hosted PostgreSQL environments do not grant application migrations `CREATEROLE`.

## Standalone local-pilot database primitive

`packages/db/pilot-migrations` is a sibling of the default migration directory. Only
`applyLocalPilotSqlMigrations` can discover it; the ordinary API/worker/local-durable runner remains
unchanged. The wrapper binds the exact pilot schema, separate issuer/runtime roles and quoted
`search_path` on the same one-shot migrator connection before any advisory-lock or ledger SQL. Its
pre-ledger proof requires one safe direct migrator that is both schema and database owner, two
distinct safe non-owner direct-login service roles, no inbound or outbound membership edge touching
any of those three identities, exact database/schema privileges, and exactly one of three states:
empty schema, exact ledger-only bootstrap, or the fully installed exact contract. Every other
partial or extra-object state fails before the ledger can be created or changed.

`assertLocalPilotRuntimeContract` and `assertLocalPilotIssuerContract` are the corresponding
read-only startup proofs for direct service-role connections. They re-prove that the safe migrator
still owns both schema and database and that migrator/issuer/runtime still have no membership edge,
then validate service identity/role flags,
database and schema privileges, permanent relation and auto-type inventory, every
column/type/default/null/identity/generated property, constraints, indexes, all 21 forced-RLS policy
definitions, seven helper/proof/turn/deletion functions and their exact
owner/signature/result/body/properties, rewrite-rule absence,
and exact table/column/function/schema/database ACLs. The issuer receives only schema `USAGE` plus
`EXECUTE` on issuance; the runtime receives only `EXECUTE` on consumption in addition to its
reviewed private-turn surface. Neither service role receives a proof-table ACL. Driver/catalog errors
and drift share content-free errors. `LocalPilotPrincipalTransactionPort` accepts only an isolated
one-shot principal transaction port, rechecks the same identity, path and transaction-local
principal before business SQL, and destroys the physical connection after commit or rollback.

`PgLocalPilotTurnRepository` is the uncomposed private-turn data boundary. `requestId` is a
host-generated, never client-selected UUIDv7 idempotency coordinate. A separate purpose-keyed
fingerprint of household, member and request ID supplies the 74 random bits of a scope-specific
internal UUIDv7 turn ID while retaining the request timestamp; cross-principal reuse therefore does
not collide on the global primary key. Both store and exact-self read use the checked one-shot
principal port, then lock an active household and active self-member with two `FOR SHARE` statements
in that fixed order before local reply evaluation, fingerprinting, encryption, decryption, turn
insert, or turn select. Store input contains only principal, trusted request ID and request text; a
caller-supplied or precomputed reply is rejected. While both authority locks remain held, store calls
one exact marked reply-policy port with only a frozen request plus optional `AbortSignal`, validates
its strict bounded UTF-8 output, and immediately protects and persists it. The policy marker records
the composition contract but structural typing does not prove purity: only a reviewed code-owned,
deterministic, cooperative-cancellation, local-only implementation satisfies it. The repository
does not race an uncooperative policy promise outside the transaction; the host owns the fixed
deadline/reason and the policy must observe its signal. It requires PAF2 ciphertext; binds
household, member, derived turn, field, purpose and version into AAD; encrypts a strict canonical
`[1, requestId, request]` envelope whose final UTF-8 size is bounded before protection; and persists a
different purpose-separated keyed fingerprint over the canonical request tuple. Replay uses
`INSERT ... ON CONFLICT DO NOTHING` plus an authoritative same-transaction read: the same request
returns the original stored reply even if the current policy output has changed, while a request
mismatch returns one content-free conflict. Policy exceptions and malformed or oversized policy
output collapse to one content-free persistence error before cryptography or turn SQL.
Inactive/deleting/revoked and spouse reads return no turn without invoking decryption. It has no
provider, channel, queue, outbox, audit-body, or dynamic-Skill port.

`createLocalPilotRuntimeDatabaseBundle` is the exact runtime-only composition boundary above those
primitives. It accepts one canonical direct-runtime PostgreSQL URL plus separate code-owned
`host`/`port`/`databaseName` coordinates and refuses URL parameters, fragments, multi-host syntax,
IPv6, `localhost`, an implicit port, or any URL whose username/host/port/database does not exactly
match the reviewed runtime role and deployment coordinates. The URL host/database allow-list is a
composition/Compose responsibility; this database package does not infer one from the secret. Its
private Pool fixes `max=2`, short connection/query/statement/lock/idle-transaction bounds,
`maxUses=1`, a fixed `application_name`, and a code-derived schema `search_path`. Startup uses a
direct one-shot connection to run the complete runtime catalog attestation and read back the fixed
session settings. It explicitly pins `ssl=false` and PostgreSQL-style SSL negotiation so
`PGSSLMODE`/`PGSSLNEGOTIATION` cannot change the local transport, and startup verifies its own
backend is absent from the active TLS rows. Other node-postgres process-environment inputs remain a
future entrypoint sanitization/dependency-review gate; catalog attestation and the non-replication
runtime role remain the fail-closed backstop. Only then does construction return an unforgeable
branded bundle. The bundle exposes only its exact
`PgLocalPilotTurnRepository`, proof redemption, household stop-use deletion, and async idempotent
disposal—never the Pool, a
structural `{connect}` provider, or a transaction port. Every startup, proof, and turn checkout is
destroyed instead of reused. Disposal rejects new work synchronously, detaches retained repository
capabilities from the Pool, clears every derived PAF2 encryption/fingerprint key, awaits Pool end,
and drops the reachable credential-bearing Pool reference. Bundle construction verifies an active
exact Node PAF2 protector; it does not by itself prove reply-policy purity, so the application
composition must first validate its exact code-owned reply-policy brand. On startup failure the
caller retains and must clear the not-yet-transferred protector.

`local_pilot_login_proofs` is the durable, forced-RLS, single-use authentication ledger. It stores
only a purpose-bound 64-hex keyed JTI fingerprint plus the public `household_id`, `member_id`,
`member_version`, purpose, exact loopback-HTTPS audience, `iat`/`nbf`/`exp`, consumption time and
persistence time. Its schema and TypeScript APIs neither accept nor store the raw JTI, bearer,
signature, signing key, credentials or family text. `issueLocalPilotLoginProof` uses a direct issuer
one-shot transaction, re-attests the full catalog and exact issuer identity, then refuses duplicate,
inactive or version-drifted authority without replacement. Issuance uses its own database
`statement_timestamp()` and accepts `iat` only within a fixed ±30-second clock-skew window, `nbf` at
most 30 seconds ahead, and only an `exp` still in the future; the table's 15-minute claim-window bound
then prevents arbitrary future validity. `consumeLocalPilotLoginProof` uses a direct runtime one-shot
transaction and an exact-claims `UPDATE ... WHERE consumed_at IS NULL` at database
`statement_timestamp()`. Both SECURITY DEFINER routines pin `search_path=pg_catalog`, fully
qualify every target object, require owner `current_user` plus the exact direct `session_user`, and
lock household then member before proof mutation. Concurrent consumers therefore produce exactly
one principal; committed consumption survives connection and process restart. Missing, mismatch,
not-yet-valid, expired, revoked, version-drifted and replayed proofs all return no principal.
Both TypeScript operations race their `AbortSignal` against connection acquisition, attestation,
mutation and commit. Cancellation immediately error-releases an active connection (or a late
connection when acquisition eventually settles), closes the query capability, observes the losing
Promise, and forbids later rollback/query/commit on that wrapper. An abort during `COMMIT` is an
unknown outcome and is likewise destroyed and reported only as the fixed persistence error.

The proof primitive does not sign or parse bearer material. The offline caller must derive the
purpose-separated fingerprint and may return its signed bearer only after issuance commits. The
repository still does not provision roles or secrets, prove a separate database/volume, or compose a
runnable pilot. Expired/consumed-proof retention and purge are deliberately not implemented yet; a
future reviewed purge must lock and delete in dependency order
`local_pilot_deletion_requests -> local_pilot_login_proofs -> local_pilot_turns -> local_pilot_members
-> local_pilot_households`. The `0002` down migration is not purge: before any attestation it joins
the migration runner's exact advisory-lock domain and then takes the fixed five-table
`ACCESS EXCLUSIVE` lock set. It refuses every deletion receipt, non-active household or
stop-use-shaped member revocation, and can return only a pristine synthetic boundary to exact
`0001`. A schema-owner DDL session that deliberately bypasses the advisory-lock contract is not a
supported migration path, so the offline migrator credential must remain exclusive. Exact
unlistened and synthetic HTTPS/Compose compositions now exist above this package, but physical
purge/restore, operator approval and fresh deletion-enhanced release evidence remain absent, so no
real family data is permitted by this checkpoint.

`provisionLocalPilotHousehold` is the separate offline authority bootstrap primitive. It accepts only
three distinct canonical UUIDv7 coordinates and fixes their meaning to one household, husband and
wife; it has no name, proof, credential, text, child, channel, provider, session, or third-member
field. A direct migrator one-shot connection must first prove the exact migration checksum/catalog,
an otherwise empty dedicated database, and unchanged issuer/runtime role and ACL contract. One serializable
transaction takes a fixed advisory lock plus exclusive household/member/proof/turn locks, refuses
every pre-existing row, inserts exactly `1/2/0/0` household/member/proof/turn rows through two
owner-only `INSERT` policies, re-attests the complete contract, and destroys the physical
connection. A repeat is a fixed failure rather than adoption or replay. This primitive is not
exported through an application entrypoint and issues no proof or runtime credential; it does not
make the pilot runnable or permit real family data.

The catalog snapshot is intentionally pinned to PostgreSQL 17 deparse/catalog semantics and must be
reviewed again before a database major-version change. Startup attestation is a point-in-time proof;
the released composition must use the same fixed DSN and dedicated runtime pool, keep migrator
credentials offline, and directly construct `PgIsolatedPrincipalTransactionPort` rather than accept
an arbitrary dependency that only claims `connectionDisposition: 'destroy'`.

## Durable generation

Migration `0011` adds `generation_runs`, `generation_attempts`, and
`generation_run_sources`. This brings the expand inventory to 25 tenant tables plus three
service/global tables and 33 inactive policies. Like `0010`, it does not enable or force RLS,
create roles, or grant privileges. Its downgrade locks all three tables and refuses with SQLSTATE
`55000` if any row exists or row security has been enabled/forced on any covered table.

`PgGenerationRunRepository` keeps provider I/O outside PostgreSQL transactions while preserving a
durable, fenced state machine:

1. `prepareRunInTransaction(transaction, input)` re-locks the authoritative inbound event,
   message, membership, and binding. It writes a context-bound encrypted minimum request, a
   payload-free source manifest, and an `agent.generation.requested.v1` outbox event whose only
   payload field is `generationRunId`. A conversation consumer must call this transaction-bound form so the
   generation run and its existing consumer receipt commit atomically.
2. `claimForCall(input, signal)` accepts only the queue's `householdId` and `outboxEventId`. It
   locks and validates the exact PostgreSQL outbox route and payload before deriving `runId`, then
   locks run, membership, and binding in that order. It uses PostgreSQL time for readiness/expiry,
   increments attempt/version, writes one allowlisted provider descriptor, and returns a random
   fenced lease plus the decrypted minimal request. The provider call begins only after this short
   transaction commits.
3. The generated response or fixed local fallback is committed with
   `finalizeSucceededInTransaction`. In a delivery-producing worker this method does not replace
   `PgDeterministicReplyWriter.writeReplyInTransaction`: both must run inside the same
   `IdempotentOutboxConsumer.consumeOnce` handler transaction. That outer consumer owns the
   `agent.generator.v1` receipt; the repository deliberately does not acknowledge its own work.
   Finalization requires the exact outbound-message ID, locks and validates its source/member/route
   plus protected content fingerprint, and persists a composite FK on the run. PostgreSQL requires
   every `succeeded` or `fallback_completed` run to have both protected response bytes and that
   outbound reference.
4. Retryable failures clear the lease and use a PostgreSQL-clock delay without writing a consumer
   receipt. Permanent failures, fixed fallbacks, and `call_uncertain` are terminal and should be
   acknowledged by the outer consumer transaction. An expired `calling` lease always recovers to
   `call_uncertain`; an unknown upstream outcome is never automatically retried.
   `attachTerminalFallbackInTransaction` is the only attachment path for an expired/attempt-exhausted
   terminal replay. It likewise requires the outer receipt and exact pending outbound row in the
   same transaction. `cancelled` work is acknowledged without an outbound reply.

Generation bodies exist only in `request_ciphertext` and `response_ciphertext`. Attempt metadata is
limited to provider/model/version/region/retention coordinates, provider request ID, bounded token
counts, latency, cost, currency, timestamps, and fixed error codes. There is no prompt, response,
exception, stack, or free-text error column. This slice is approved only for synthetic provider
testing; it is not approval to send family or child data to an external provider.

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

This package does not provide a Redis/BullMQ adapter, production database role/active RLS enforcement, queue
metrics/dashboard, or the remaining plan/reminder/consent schema. Those are separate implementation
gaps and must not be inferred from the outbox foundation.
